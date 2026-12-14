/**
 * Frame members along wireframe edges (roadmap "Frame members along
 * wireframe edges", probe 3.20): the pure profile table + joint planner
 * shared by the panel form, the headless op consumer and the kernel op.
 * The kernel (`occtOperations.ts`'s `frameMembers` case) executes the plan
 * this module computes — spine endpoints, per-end cut planes and cut
 * lengths — so panel, tool and replay cannot disagree.
 *
 * Joint rules (probe-verified): a vertex of degree ≥3 has no planar mitre
 * and is refused by name. Degree-2 joints are mitred (bisector plane,
 * incoming/outgoing keep opposite sides) or butted (the straighter
 * continuation — on a tie, the longer member — runs through, the other
 * terminates at its face). Free ends are cut square at the endpoint.
 */

export type V3 = [number, number, number];

export type FrameSectionKind = "tube" | "bar" | "angle";

export interface FrameProfile {
  name: string;
  section: FrameSectionKind;
  /** Profile width (e1 extent) in mm. */
  widthMm: number;
  /** Profile height (e2 extent) in mm. */
  heightMm: number;
  /** Wall thickness in mm (tube/angle); 0 for bar. */
  wallMm: number;
  description?: string;
}

/** The bundled starter table — compiled in so panel, host and kernel agree without file plumbing. */
export const STARTER_FRAME_PROFILES: FrameProfile[] = [
  { name: "tube-20x20x2", section: "tube", widthMm: 20, heightMm: 20, wallMm: 2, description: "Square tube 20×20, 2 mm wall" },
  { name: "tube-40x40x3", section: "tube", widthMm: 40, heightMm: 40, wallMm: 3, description: "Square tube 40×40, 3 mm wall" },
  { name: "tube-30x20x2", section: "tube", widthMm: 30, heightMm: 20, wallMm: 2, description: "Rectangular tube 30×20, 2 mm wall" },
  { name: "bar-20x20", section: "bar", widthMm: 20, heightMm: 20, wallMm: 0, description: "Solid square bar 20×20" },
  { name: "angle-20x20x2", section: "angle", widthMm: 20, heightMm: 20, wallMm: 2, description: "Angle iron 20×20 legs, 2 mm thick" },
];

export function validateFrameProfile(raw: unknown): FrameProfile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const section = r.section;
  const w = r.widthMm, h = r.heightMm, t = r.wallMm;
  if (!name || name.length > 120) return null;
  if (section !== "tube" && section !== "bar" && section !== "angle") return null;
  if (typeof w !== "number" || !Number.isFinite(w) || w <= 0) return null;
  if (typeof h !== "number" || !Number.isFinite(h) || h <= 0) return null;
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0) return null;
  if (section === "tube" && !(t > 0 && 2 * t < Math.min(w, h))) return null;
  if (section === "angle" && !(t > 0 && t < Math.min(w, h))) return null;
  if (section === "bar" && t !== 0) return null;
  return {
    name, section: section as FrameSectionKind, widthMm: w, heightMm: h, wallMm: t,
    ...(typeof r.description === "string" && r.description ? { description: r.description } : {}),
  };
}

/** Tolerant parse of a caller profile library JSON (`{version, profiles: {name: profile}}` or an array). */
export function parseFrameProfilesJson(text: string): FrameProfile[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return []; }
  const entries: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === "object" && (data as { profiles?: unknown }).profiles && typeof (data as { profiles: unknown }).profiles === "object"
      ? Object.entries((data as { profiles: Record<string, unknown> }).profiles).map(([name, v]) =>
          v && typeof v === "object" ? { name, ...(v as object) } : null)
      : [];
  const out: FrameProfile[] = [];
  for (const e of entries) {
    const p = validateFrameProfile(e);
    if (p && !out.some((x) => x.name === p.name)) out.push(p);
  }
  return out;
}

/** Caller profiles win name collisions over the bundled starter table. */
export function mergeFrameProfiles(caller: FrameProfile[]): FrameProfile[] {
  const byName = new Map(STARTER_FRAME_PROFILES.map((p) => [p.name, p]));
  for (const p of caller) byName.set(p.name, p);
  return [...byName.values()];
}

/** Section cross-area (mm²): tube annulus, bar rectangle, angle L. */
export function frameProfileSectionArea(p: FrameProfile): number {
  if (p.section === "bar") return p.widthMm * p.heightMm;
  if (p.section === "tube") return p.widthMm * p.heightMm - (p.widthMm - 2 * p.wallMm) * (p.heightMm - 2 * p.wallMm);
  return p.wallMm * p.widthMm + (p.heightMm - p.wallMm) * p.wallMm;
}

/**
 * Section polygons in profile-local (e1, e2) coordinates, CCW around the
 * member axis (e1 × e2 = dir). `inner` is the tube void (null for solid
 * sections). Angle: legs along −e1 bottom and −e2 side, centred on the
 * section bbox.
 */
export function frameSectionPolygons(p: FrameProfile): { outer: Array<[number, number]>; inner: Array<[number, number]> | null } {
  const hw = p.widthMm / 2, hh = p.heightMm / 2;
  if (p.section === "angle") {
    const t = p.wallMm;
    return {
      outer: [[-hw, -hh], [hw, -hh], [hw, -hh + t], [-hw + t, -hh + t], [-hw + t, hh], [-hw, hh]],
      inner: null,
    };
  }
  const rect = (a: number, b: number): Array<[number, number]> => [[-a, -b], [a, -b], [a, b], [-a, b]];
  return {
    outer: rect(hw, hh),
    inner: p.section === "tube" ? rect(hw - p.wallMm, hh - p.wallMm) : null,
  };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/**
 * Profile basis for a member along `dir`: e1 from the global-Z projection
 * (global-X fallback for near-vertical members), e2 = dir × e1 so
 * e1 × e2 = dir, both rotated about `dir` by `angleDeg`. The kernel op
 * builds profile faces in exactly this basis.
 */
export function frameProfileBasis(dir: V3, angleDeg: number): { e1: V3; e2: V3 } {
  const d = norm(dir);
  let e1 = norm(cross(d, [0, 0, 1]));
  if (vlen(e1) < 1e-9) e1 = norm(cross(d, [1, 0, 0]));
  let e2 = norm(cross(d, e1));
  const th = (angleDeg * Math.PI) / 180;
  if (th !== 0) {
    const cos = Math.cos(th), sin = Math.sin(th);
    const rot = (v: V3): V3 => {
      const term1 = mul(v, cos);
      const term2 = mul(cross(d, v), sin);
      const term3 = mul(d, dot(d, v) * (1 - cos));
      return norm(add(add(term1, term2), term3));
    };
    const r1 = rot(e1), r2 = rot(e2);
    e1 = r1; e2 = r2;
  }
  return { e1, e2 };
}

/** Farthest profile-corner offset along `dir` (mm) — how far a section reaches that way from its centreline. */
export function frameProfileExtent(p: FrameProfile, basis: { e1: V3; e2: V3 }, dir: V3): number {
  const { outer } = frameSectionPolygons(p);
  let mx = -Infinity;
  for (const [a, b] of outer) {
    const corner = add(mul(basis.e1, a), mul(basis.e2, b));
    mx = Math.max(mx, dot(corner, dir));
  }
  return mx;
}

export interface FrameEdgeInput { id: string; start: V3; end: V3 }

export interface FrameEndCut {
  /** A point on the cut plane (the skeleton vertex, or the abutting offset point). */
  point: V3;
  /** Plane normal; the kept side is `keepSign * dot(p - point, normal) >= 0`. */
  normal: V3;
  keepSign: 1 | -1;
}

export interface FrameMemberPlan {
  edgeId: string;
  /** Final spine endpoints of the built member (after butt extensions/insets). */
  from: V3;
  to: V3;
  /** Manufactured centreline length (mm) — the cut-list figure. */
  cutLengthMm: number;
  endCuts: FrameEndCut[];
}

export type FramePlan =
  | { ok: true; members: FrameMemberPlan[] }
  | { ok: false; reason: string };

const keyOf = (p: V3): string => `${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`;

/**
 * Plan frame members over skeleton edges: classify joints by endpoint
 * degree, choose through/abutting at butt joints, and compute final spine
 * endpoints + end cut planes per member. Pure — endpoints in, plan out.
 */
export function planFrameMembers(
  edges: FrameEdgeInput[],
  profile: FrameProfile,
  opts: { angleDeg?: number; corner?: "mitre" | "butt" } = {}
): FramePlan {
  const angleDeg = opts.angleDeg ?? 0;
  const corner = opts.corner ?? "mitre";
  if (edges.length === 0) return { ok: false, reason: "frameMembers needs at least one skeleton edge." };
  const seen = new Set<string>();
  for (const e of edges) {
    if (seen.has(e.id)) return { ok: false, reason: `duplicate skeleton edge id ${e.id}.` };
    seen.add(e.id);
    if (vlen(sub(e.end, e.start)) < 1e-9) return { ok: false, reason: `skeleton edge ${e.id} has zero length.` };
    if (keyOf(e.start) === keyOf(e.end)) return { ok: false, reason: `skeleton edge ${e.id} is a closed loop — a frame member needs two distinct ends.` };
  }

  interface EndRef { edgeIdx: number; atStart: boolean; point: V3 }
  const byVertex = new Map<string, EndRef[]>();
  edges.forEach((e, edgeIdx) => {
    for (const [atStart, point] of [[true, e.start], [false, e.end]] as Array<[boolean, V3]>) {
      const k = keyOf(point);
      const list = byVertex.get(k) ?? [];
      list.push({ edgeIdx, atStart, point });
      byVertex.set(k, list);
    }
  });
  for (const [k, list] of byVertex) {
    if (list.length > 2) {
      const [x, y, z] = k.split(",").map(Number);
      return { ok: false, reason: `vertex (${x}, ${y}, ${z}) joins ${list.length} members — three-member joints have no planar mitre and are refused.` };
    }
  }

  const dirOf = (e: FrameEdgeInput): V3 => norm(sub(e.end, e.start));
  interface MemberState {
    edge: FrameEdgeInput;
    from: V3;
    to: V3;
    endCuts: FrameEndCut[];
    /** Explicit manufactured length when it differs from the final spine span (mitred ends). */
    cutLengthMm?: number;
  }
  const members: MemberState[] = edges.map((e) => ({ edge: e, from: [...e.start] as V3, to: [...e.end] as V3, endCuts: [] }));

  const extentAlong = (e: FrameEdgeInput, dir: V3): number =>
    frameProfileExtent(profile, frameProfileBasis(dirOf(e), angleDeg), dir);

  for (const [, list] of byVertex) {
    if (list.length !== 2) continue;
    const [ra, rb] = list;
    const V = ra.point;
    // Incoming = the member whose spine END is at V; outgoing = the one whose
    // spine START is at V.
    const inRef = ra.atStart ? rb : ra;
    const outRef = ra.atStart ? ra : rb;
    const inEdge = edges[inRef.edgeIdx], outEdge = edges[outRef.edgeIdx];
    const din = dirOf(inEdge); // travel into V
    const dout = dirOf(outEdge); // travel out of V
    const straightness = dot(din, dout); // 1 = straight through, 0 = right angle

    if (straightness > 1 - 1e-9) {
      // Colinear continuation: both members end flush at V; nothing to cut.
      continue;
    }
    if (straightness < -1 + 1e-9) {
      return { ok: false, reason: `vertex (${V.map((v) => +v.toFixed(3)).join(", ")}) folds back on itself (180°) — cannot be jointed.` };
    }

    if (corner === "mitre") {
      const n = norm(add(din, dout));
      // Incoming keeps dot<0, outgoing keeps dot>0 (probe-verified).
      members[inRef.edgeIdx].endCuts.push({ point: [...V] as V3, normal: n, keepSign: -1 });
      members[outRef.edgeIdx].endCuts.push({ point: [...V] as V3, normal: n, keepSign: 1 });
      // Extend both spines past V so the plane slices a full profile.
      const ext = Math.hypot(profile.widthMm, profile.heightMm) / 2 + 2;
      const mi = members[inRef.edgeIdx];
      if (inRef.atStart) mi.from = sub(mi.from, mul(din, ext)); else mi.to = add(mi.to, mul(din, ext));
      const mo = members[outRef.edgeIdx];
      if (outRef.atStart) mo.from = sub(mo.from, mul(dout, ext)); else mo.to = add(mo.to, mul(dout, ext));
      // Mitred cut length is the centreline length (the mitre plane passes
      // through the skeleton vertex on the centreline), not the extended spine.
      members[inRef.edgeIdx].cutLengthMm = vlen(sub(inEdge.end, inEdge.start));
      members[outRef.edgeIdx].cutLengthMm = vlen(sub(outEdge.end, outEdge.start));
      continue;
    }

    // Butt: the longer member runs through (deterministic on ties, which is
    // every right-angle corner); the other terminates at its side face.
    const lenIn = vlen(sub(inEdge.end, inEdge.start));
    const lenOut = vlen(sub(outEdge.end, outEdge.start));
    const throughRef = lenIn >= lenOut ? inRef : outRef;
    const throughEdge = edges[throughRef.edgeIdx];
    const abutRef = throughRef === inRef ? outRef : inRef;
    const abutEdge = edges[abutRef.edgeIdx];
    // Direction from V into the abutting member:
    const abutOutDir = abutRef.atStart ? dirOf(abutEdge) : mul(dirOf(abutEdge), -1);
    // Through member extends beyond V by the abutting profile's reach along through travel.
    const throughTravel = throughRef === inRef ? din : mul(dout, -1);
    const ext = extentAlong(abutEdge, throughTravel);
    const tm = members[throughRef.edgeIdx];
    if (throughRef.atStart) tm.from = sub(tm.from, mul(dirOf(throughEdge), ext));
    else tm.to = add(tm.to, mul(dirOf(throughEdge), ext));
    // Abutting member terminates at the through member's side plane:
    // point offset from V by the through profile's reach toward the abutter.
    const inset = extentAlong(throughEdge, abutOutDir);
    const cutPoint = add(V, mul(abutOutDir, inset));
    members[abutRef.edgeIdx].endCuts.push({ point: cutPoint, normal: [...abutOutDir] as V3, keepSign: 1 });
    const am = members[abutRef.edgeIdx];
    if (abutRef.atStart) am.from = cutPoint; else am.to = cutPoint;
  }

  return {
    ok: true,
    members: members.map((m) => ({
      edgeId: m.edge.id,
      from: m.from,
      to: m.to,
      cutLengthMm: m.cutLengthMm ?? vlen(sub(m.to, m.from)),
      endCuts: m.endCuts,
    })),
  };
}
