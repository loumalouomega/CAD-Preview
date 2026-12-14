/**
 * Wing-from-sections assembly (roadmap "NACA four-digit sections and lofted
 * wings", 2.4) — the pure half of the wing flow. Section geometry comes from
 * `nacaSection.ts`; this module validates the station list, places each
 * section (twist about the quarter chord, absolute vertical dihedral offset
 * — a sheared wing line, no sweep or true rotation this increment), and
 * assembles ONE batch: section ops plus a single `loft { profileEdgeSets }`.
 * Nothing new is stored — a wing replays, undoes and exports like any
 * hand-built sketch + loft.
 *
 * Edge-id prediction (shared with the `import_svg` precedent): every section
 * contributes a contiguous run of new edges (2 closed, 3 blunt) appended in
 * station order, so with the model's current `edgeCount` as `startEdge` the
 * loft's `profileEdgeSets` are known without a second kernel round trip.
 * The caller MUST check the edge growth afterwards — but as a FLOOR, never
 * an equality: the loft adds its own seam edges on top (a 3-station closed
 * wing gains 12 edges for 6 section edges), so growth below
 * `edgesPerSection` per station means the enumeration is not the append-order
 * the prediction assumes and the ids must be withheld.
 *
 * Parts classification ({@link classifyWingFaces}) is pure over face
 * centres + averaged tessellation normals: exactly 4 produced faces (closed
 * TE) or 5 (blunt). Root/tip caps have |n·Y| ≈ 1 and sit at the span ends
 * (every section lives in its own span plane, so caps stay exact under
 * twist/dihedral); the blunt trailing-edge strip is the non-cap face with
 * the largest |n·X| (twist shears it off ⊥ X — measured (0.86, 0.51, 0.03)
 * on a washout wing — so no fixed gate); the rest split by the sign of
 * n·Z (upper +, lower −). Anything else is a named warning, never a guess.
 */
import type { EditOp, Vec3 } from "./editOps";
import { nacaSectionOps, parseNacaCode } from "./nacaSection";

/** One wing station: where a section sits and which section it is. */
export interface WingStation {
  /** Span position in mm (along +Y); strictly increasing across stations. */
  span: number;
  /** Local chord in mm (> 0). */
  chord: number;
  /** Twist about the local quarter chord in degrees (+ = LE up). */
  twist: number;
  /** Absolute vertical offset in mm (sheared wing line — dihedral). */
  dihedral: number;
  /** Four-digit section code, e.g. "2412". */
  code: string;
}

/** Wing-wide emission options (uniform across stations, this increment). */
export interface WingEmissionOptions {
  /**
   * Cosine-spaced stations per surface per section, 10–30. The 30 cap is a
   * MEASURED kernel limit, not a UI preference: above ~30 stations per
   * surface `BRepOffsetAPI_ThruSections` silently drops the loft's end caps
   * (a closed-but-wrong 2-face solid at ~63 % of the true volume, then a
   * refused loft at 120 — probed live at 20/30/32/34/36/38/40/60/120).
   * Standalone sections (`nacaSectionOps`, never lofted) are unaffected and
   * keep the full 10–500 range.
   */
  points: number;
  /** Trailing-edge opening as a fraction of chord (0 = closed, ≤ 0.05). */
  teGap?: number;
  /** Loft smoothing (`ThruSections.SetSmoothing` passthrough). */
  smoothing?: boolean;
}

export type WingStationsError =
  | "need at least 2 stations"
  | "station spans must be strictly increasing"
  | "station chord must be a positive number"
  | "station twist/dihedral must be finite numbers"
  | "station code must be a four-digit NACA section with nonzero thickness";

/** Validates station geometry (not the emission options). */
export function validateWingStations(stations: WingStation[]): WingStationsError | null {
  if (!Array.isArray(stations) || stations.length < 2) return "need at least 2 stations";
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (!Number.isFinite(s.span)) return "station spans must be strictly increasing";
    if (i > 0 && !(s.span > stations[i - 1].span)) return "station spans must be strictly increasing";
    if (!(s.chord > 0) || !Number.isFinite(s.chord)) return "station chord must be a positive number";
    if (!Number.isFinite(s.twist) || !Number.isFinite(s.dihedral)) return "station twist/dihedral must be finite numbers";
    if (!parseNacaCode(s.code)) return "station code must be a four-digit NACA section with nonzero thickness";
  }
  return null;
}

export interface WingBatch {
  /** Section ops followed by the single loft — push as ONE batch. */
  ops: EditOp[];
  /** Loft `profileEdgeSets`, predicted from `startEdge`. */
  edgeSets: string[][];
  /** New edges each section contributes (2 closed, 3 blunt). */
  edgesPerSection: number;
  /** First predicted section edge id (`startEdge` echoed for the guard). */
  startEdge: number;
}

/**
 * Assembles the wing batch. `startEdge` is the model's current edge count
 * (edge ids are positional: the next new edge is `edge-${startEdge}`).
 * Returns `{ error }` for bad stations/options — never throws.
 */
export function wingFromSectionsBatch(
  stations: WingStation[],
  options: WingEmissionOptions,
  startEdge: number
): { batch: WingBatch } | { error: string } {
  const bad = validateWingStations(stations);
  if (bad) return { error: bad };
  const points = options.points;
  if (!Number.isInteger(points) || points < 10 || points > 30) return { error: "points must be an integer in [10, 30] (denser sections lose their end caps in the loft — see WingEmissionOptions)" };
  const teGap = options.teGap ?? 0;
  if (!(teGap >= 0) || teGap > 0.05 || !Number.isFinite(teGap)) return { error: "teGap must be in [0, 0.05]" };
  if (!Number.isInteger(startEdge) || startEdge < 0) return { error: "startEdge must be a non-negative integer" };
  const smoothing = options.smoothing ?? true;
  if (typeof smoothing !== "boolean") return { error: "smoothing must be a boolean" };
  const edgesPerSection = teGap > 0 ? 3 : 2;
  const ops: EditOp[] = [];
  const edgeSets: string[][] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    // A section lies in the XZ plane at y = 0 with LE at the origin; twist
    // about the quarter chord happens inside `nacaSectionOps`. Span and
    // dihedral are rigid offsets applied here (no rotation about Y/Z).
    const section = nacaSectionOps({
      code: st.code,
      chord: st.chord,
      points,
      teGap,
      twistDeg: st.twist,
      position: [0, 0, 0],
    });
    if ("error" in section) return { error: section.error };
    const base = startEdge + i * edgesPerSection;
    const ids: string[] = [];
    for (let k = 0; k < edgesPerSection; k++) ids.push(`edge-${base + k}`);
    // Offset every emitted point: span along +Y, dihedral along +Z.
    const placed = section.ops.map((op) => {
      if (op.op === "addSpline") {
        return {
          ...op,
          points: op.points.map((pt) => [pt[0], pt[1] + st.span, pt[2] + st.dihedral] as Vec3),
        };
      }
      if (op.op === "addLine") {
        return {
          ...op,
          start: [op.start[0], op.start[1] + st.span, op.start[2] + st.dihedral] as Vec3,
          end: [op.end[0], op.end[1] + st.span, op.end[2] + st.dihedral] as Vec3,
        };
      }
      return op;
    });
    ops.push(...placed);
    edgeSets.push(ids);
  }
  ops.push({ op: "loft", profileEdgeSets: edgeSets, ...(smoothing ? { smoothing: true as const } : {}) });
  return { batch: { ops, edgeSets, edgesPerSection, startEdge } };
}

/** One loft produced face for classification (centre + averaged normal). */
export interface WingFaceFact {
  id: string;
  center: Vec3;
  /** Averaged (area-weighted) tessellation normal — need not be unit. */
  normal: Vec3;
  area: number;
}

export interface WingPartsResult {
  /** Face ids per Part name (only for confidently classified faces). */
  parts: { name: string; surfaces: string[] }[];
  /** Faces that could not be classified — reported, never guessed. */
  unclassified: string[];
  warnings: string[];
}

/**
 * Averages indexed triangle normals (area-weighted Newell-style sum) into
 * one face normal. Pure over arrays — the caller reads buffers from the
 * tessellation; the math stays unit-testable here.
 */
export function averageFaceNormal(positions: ArrayLike<number>, indices: ArrayLike<number>): Vec3 {  let nx = 0;
  let ny = 0;
  let nz = 0;
  const ntri = Math.floor(indices.length / 3);
  for (let i = 0; i < ntri; i++) {
    const a = indices[3 * i] * 3;
    const b = indices[3 * i + 1] * 3;
    const c = indices[3 * i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    nx += uy * vz - uz * vy;
    ny += uz * vx - ux * vz;
    nz += ux * vy - uy * vx;
  }
  return [nx, ny, nz];
}

/**
 * Classifies the loft bucket's produced faces into wing Parts. Requires
 * exactly 4 faces (closed TE: root, tip, upper, lower) or 5 (blunt: plus
 * the trailing-edge strip); anything else — or a face matching no role —
 * is a warning with the face left unassigned.
 *
 * Gates are chosen for twisted/dihedralled wings, not just planar ones:
 * caps stay exactly ⊥ Y (every section lives in its own span plane), but a
 * twisted trailing-edge strip is NOT ⊥ X (measured (0.86, 0.51, 0.03) on a
 * washout wing), so the strip is the non-cap face with the LARGEST |n·X|,
 * never an |n·X| > 0.9 gate that would let it fall through into the skins
 * and break their count.
 */
export function classifyWingFaces(faces: WingFaceFact[], blunt: boolean): WingPartsResult {
  const warnings: string[] = [];
  const unclassified: string[] = [];
  const expected = blunt ? 5 : 4;
  if (faces.length !== expected) {
    return {
      parts: [],
      unclassified: faces.map((f) => f.id),
      warnings: [`expected ${expected} loft faces (${blunt ? "blunt" : "closed"} trailing edge) but found ${faces.length} — leaving Parts unassigned`],
    };
  }
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const approx = faces.map((f) => ({ face: f, n: norm(f.normal) }));
  const caps = approx.filter((f) => Math.abs(f.n[1]) > 0.9);
  const rest = approx.filter((f) => !caps.includes(f));
  const parts: { name: string; surfaces: string[] }[] = [];
  const byY = [...caps].sort((a, b) => a.face.center[1] - b.face.center[1]);
  if (byY.length === 2) {
    parts.push({ name: "Root", surfaces: [byY[0].face.id] });
    parts.push({ name: "Tip", surfaces: [byY[1].face.id] });
  } else {
    for (const c of caps) unclassified.push(c.face.id);
    warnings.push(`expected 2 span caps but found ${caps.length} — leaving them unassigned`);
  }
  let skins = rest;
  if (blunt) {
    if (rest.length === 3) {
      const strip = rest.reduce((a, b) => (Math.abs(b.n[0]) > Math.abs(a.n[0]) ? b : a));
      parts.push({ name: "Trailing edge", surfaces: [strip.face.id] });
      skins = rest.filter((f) => f !== strip);
    } else {
      for (const s of rest) unclassified.push(s.face.id);
      warnings.push(`expected 3 non-cap faces (upper, lower, trailing edge) but found ${rest.length} — leaving them unassigned`);
      skins = [];
    }
  } else if (rest.length !== 2) {
    for (const s of rest) unclassified.push(s.face.id);
    warnings.push(`expected 2 non-cap faces (upper, lower) but found ${rest.length} — leaving them unassigned`);
    skins = [];
  }
  if (skins.length === 2) {
    const upper = skins.filter((f) => f.n[2] > 0);
    const lower = skins.filter((f) => f.n[2] < 0);
    if (upper.length === 1 && lower.length === 1) {
      parts.push({ name: "Upper skin", surfaces: [upper[0].face.id] });
      parts.push({ name: "Lower skin", surfaces: [lower[0].face.id] });
    } else {
      for (const s of skins) unclassified.push(s.face.id);
      warnings.push(`expected 1 upper and 1 lower skin but found ${upper.length} upper / ${lower.length} lower — leaving them unassigned`);
    }
  } else if (skins.length > 0) {
    for (const s of skins) unclassified.push(s.face.id);
    warnings.push(`expected 2 skins but found ${skins.length} — leaving them unassigned`);
  }
  return { parts, unclassified, warnings };
}
