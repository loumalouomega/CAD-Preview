import { getOcct, wrapOcctFault, readShape } from "./occtService";
import { applyEditsBRep, collectFaces } from "./occtOperations";
import { tessellationParamsFor } from "./tessellationQuality";
import { flatPatternDxf } from "./dxfSilhouette";
import type { EditOp, OpOutcome } from "./editOps";
import type { CadFormat } from "./fileRouter";

type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;
type Cleanup = Array<{ delete(): void }>;
export type V3 = [number, number, number];

export interface SheetFaceFact {
  faceId: string;
  kind: "plane" | "cylinder" | "sphere" | "cone" | "torus" | "other";
  normal?: V3;
  origin?: V3;
  radius?: number;
  axisLoc?: V3;
  axisDir?: V3;
  /** Cylinder angular span (U-parameter range, radians). */
  thetaRad?: number;
  nodes: V3[];
}

export interface BendFact {
  innerRadiusMm: number;
  outerRadiusMm: number;
  angleDeg: number;
  axisPoint: V3;
  axisDirection: V3;
}

export interface SheetUnfoldFacts {
  thicknessMm: number;
  bends: BendFact[];
  flangeCount: number;
  flatLengthMm: number;
  flatWidthMm: number;
}

export type SheetAnalysis =
  | {
      supported: true;
      facts: SheetUnfoldFacts;
      outline: Array<[number, number]>;
      bendLines: Array<[[number, number], [number, number]]>;
    }
  | { supported: false; reason: string };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const AXIS_TOL = 1e-6;

function canonicalDir(d: V3): V3 {
  const n = norm(d);
  for (const v of n) {
    if (v > 1e-12) return n;
    if (v < -1e-12) return [-n[0], -n[1], -n[2]];
  }
  return n;
}

/**
 * Pure sheet-metal detection + unfold over classified faces (roadmap
 * "Sheet-metal flat pattern of an imported part", probe-passed): bend pairs
 * are coaxial cylinders whose radii differ by exactly the wall thickness,
 * flanked by tangent plane pairs; flanges form a single chain through the
 * bends. All bends must share one axis direction (linear profile chain);
 * anything else refuses by name. `kFactor` (0..1, caller-supplied) sets the
 * bend allowance (r + K·t)·θ — the flat length is exact for that K, never
 * a detected truth.
 */
export function analyzeSheetMetal(faces: SheetFaceFact[], kFactor: number): SheetAnalysis {
  if (!Number.isFinite(kFactor) || kFactor < 0 || kFactor > 1) {
    throw new Error(`kFactor must be between 0 and 1 (got ${kFactor}).`);
  }
  const exotic = faces.find((f) => f.kind === "sphere" || f.kind === "cone" || f.kind === "torus");
  if (exotic) {
    return {
      supported: false,
      reason: `${exotic.faceId} is a ${exotic.kind} face — sheet-metal unfolding needs planar flanges joined by cylindrical bends (a non-cylindrical bend cannot be developed by this tool).`,
    };
  }

  // Group cylinders by axis line.
  interface AxisGroup { dir: V3; point: V3; cyls: SheetFaceFact[] }
  const groups: AxisGroup[] = [];
  for (const f of faces.filter((x) => x.kind === "cylinder")) {
    const dir = canonicalDir(f.axisDir!);
    const loc = f.axisLoc!;
    const point: V3 = sub(loc, dir.map((v) => v * dot(loc, dir)) as V3);
    let g = groups.find((gr) => Math.abs(dot(gr.dir, dir)) > 1 - 1e-9 && vlen(sub(gr.point, point)) < AXIS_TOL);
    if (!g) { g = { dir, point, cyls: [] }; groups.push(g); }
    g.cyls.push(f);
  }

  interface BendInternal extends BendFact { inner: SheetFaceFact; outer: SheetFaceFact; axialSpan: [number, number] }
  const bends: BendInternal[] = [];
  for (const g of groups) {
    if (g.cyls.length === 1) continue; // a hole/boss — not a bend
    if (g.cyls.length !== 2) {
      return { supported: false, reason: `axis line through ${g.cyls.map((c) => c.faceId).join(", ")} carries ${g.cyls.length} cylinders — ambiguous bends, refusing.` };
    }
    const [a, b] = g.cyls;
    const inner = a.radius! <= b.radius! ? a : b;
    const outer = inner === a ? b : a;
    bends.push({
      innerRadiusMm: inner.radius!,
      outerRadiusMm: outer.radius!,
      angleDeg: (outer.thetaRad ?? 0) * (180 / Math.PI),
      axisPoint: outer.axisLoc!,
      axisDirection: outer.axisDir!,
      inner, outer,
      axialSpan: [0, 0],
    });
  }
  if (bends.length === 0) {
    return { supported: false, reason: "no sheet-metal bends detected (no coaxial cylinder pairs) — this does not look like a constant-thickness folded part." };
  }
  const t = bends[0].outerRadiusMm - bends[0].innerRadiusMm;
  if (!(t > 0)) {
    return { supported: false, reason: "coaxial cylinder pair has no radius difference — no wall thickness to unfold." };
  }
  for (const b of bends) {
    const d = b.outerRadiusMm - b.innerRadiusMm;
    if (Math.abs(d - t) > 1e-6) {
      return { supported: false, reason: `inconsistent bend radii differences (${b.innerRadiusMm}→${b.outerRadiusMm} differs by ${d}, expected ${t}) — variable thickness cannot be unfolded with one K-factor.` };
    }
  }
  const axisDir = canonicalDir(bends[0].axisDirection);
  for (const b of bends) {
    if (Math.abs(dot(canonicalDir(b.axisDirection), axisDir)) < 1 - 1e-9) {
      return { supported: false, reason: "bend axes are not all parallel — branching/non-profile bends are out of scope for this tool." };
    }
  }

  // Flange groups: outer-skin plane faces grouped by plane equation.
  interface FlangeGroup { key: string; normal: V3; origin: V3; faces: SheetFaceFact[] }
  const flangeGroups = new Map<string, FlangeGroup>();
  const keyOf = (n: V3, o: V3): string => {
    const cn = canonicalDir(n);
    const off = dot(o, cn);
    return `${cn.map((v) => v.toFixed(6)).join(",")}|${off.toFixed(6)}`;
  };
  const tangentGroups = (bend: BendInternal, radius: number): FlangeGroup[] => {
    const keys = new Set<string>();
    for (const f of faces) {
      if (f.kind !== "plane") continue;
      if (Math.abs(dot(f.normal!, bend.axisDirection)) > 1e-9) continue;
      const dist = Math.abs(dot(sub(bend.axisPoint, f.origin!), f.normal!));
      if (Math.abs(dist - radius) > 1e-6) continue;
      keys.add(keyOf(f.normal!, f.origin!));
    }
    return [...keys].map((k) => flangeGroups.get(k)!).filter(Boolean);
  };
  // Register every plane face into its group first.
  for (const f of faces) {
    if (f.kind !== "plane") continue;
    const k = keyOf(f.normal!, f.origin!);
    let g = flangeGroups.get(k);
    if (!g) {
      const cn = canonicalDir(f.normal!);
      g = { key: k, normal: cn, origin: f.origin!, faces: [] };
      flangeGroups.set(k, g);
    }
    g.faces.push(f);
  }

  // Bend strips' axial spans.
  const spanOf = (fs: SheetFaceFact[]): [number, number] => {
    let mn = Infinity, mx = -Infinity;
    for (const f of fs) for (const n of f.nodes) {
      const s = dot(n, axisDir);
      mn = Math.min(mn, s); mx = Math.max(mx, s);
    }
    return [mn, mx];
  };
  for (const b of bends) b.axialSpan = spanOf([b.inner, b.outer]);

  // Chain: flange groups joined by bends.
  const adjacency = new Map<string, Array<{ bend: BendInternal; to: string }>>();
  const addEdge = (from: string, bend: BendInternal, to: string) => {
    const list = adjacency.get(from) ?? [];
    list.push({ bend, to });
    adjacency.set(from, list);
  };
  for (let i = 0; i < bends.length; i++) {
    const b = bends[i];
    const outerGroups = tangentGroups(b, b.outerRadiusMm);
    if (outerGroups.length !== 2) {
      return { supported: false, reason: `bend ${i + 1} (r${b.innerRadiusMm}) is tangent to ${outerGroups.length} flange plane(s), expected 2.` };
    }
    if (tangentGroups(b, b.innerRadiusMm).length === 0) {
      return { supported: false, reason: `bend ${i + 1} (r${b.innerRadiusMm}) has no inner-skin plane tangent to its inner cylinder.` };
    }
    addEdge(outerGroups[0].key, b, outerGroups[1].key);
    addEdge(outerGroups[1].key, b, outerGroups[0].key);
  }
  {
    const nodes = [...adjacency.keys()];
    for (const [k, list] of adjacency) {
      if (list.length > 2) {
        return { supported: false, reason: `flange group at ${k.split("|")[0]} joins ${list.length} bends — branching sheet geometry is out of scope.` };
      }
    }
    const endpoints = nodes.filter((k) => adjacency.get(k)!.length === 1);
    if (endpoints.length === 0) {
      return { supported: false, reason: "the flange/bend chain closes on itself (closed profile) — a closed section has no flat pattern." };
    }
    if (endpoints.length !== 2) {
      return { supported: false, reason: "the flange/bend graph is not a single chain — refusing." };
    }
    // One connected component?
    const seen = new Set<string>();
    const stack = [endpoints[0]];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const e of adjacency.get(cur) ?? []) stack.push(e.to);
    }
    if (seen.size !== nodes.length) {
      return { supported: false, reason: "the flange/bend graph has disconnected components — refusing." };
    }
  }

  // Walk the chain from one endpoint.
  const startKey = [...adjacency.keys()].find((k) => adjacency.get(k)!.length === 1)!;
  const chainGroups: FlangeGroup[] = [];
  const chainBends: BendInternal[] = [];
  {
    let cur = startKey;
    let prevBend: BendInternal | null = null;
    for (;;) {
      chainGroups.push(flangeGroups.get(cur)!);
      const next = (adjacency.get(cur) ?? []).find((e) => e.bend !== prevBend);
      if (!next) break;
      chainBends.push(next.bend);
      prevBend = next.bend;
      cur = next.to;
    }
  }
  if (chainBends.length !== bends.length) {
    return { supported: false, reason: "the flange/bend graph is not a single chain — refusing." };
  }

  // Developed layout.
  interface Strip { x0: number; x1: number; a0: number; a1: number }
  const strips: Strip[] = [];
  const bendFactList: BendFact[] = [];
  const bendLines: Array<[[number, number], [number, number]]> = [];
  let x = 0;
  let minA = Infinity;
  for (let i = 0; i < chainGroups.length; i++) {
    const g = chainGroups[i];
    const prof = norm(cross(axisDir, g.normal));
    let mn = Infinity, mx = -Infinity;
    for (const f of g.faces) for (const n of f.nodes) {
      const s = dot(n, prof);
      mn = Math.min(mn, s); mx = Math.max(mx, s);
    }
    const straight = mx - mn;
    const [a0, a1] = spanOf(g.faces);
    minA = Math.min(minA, a0);
    strips.push({ x0: x, x1: x + straight, a0, a1 });
    x += straight;
    if (i < chainBends.length) {
      const b = chainBends[i];
      const theta = b.outer.thetaRad ?? 0;
      const ba = (b.innerRadiusMm + kFactor * t) * theta;
      const [ba0, ba1] = b.axialSpan;
      minA = Math.min(minA, ba0);
      strips.push({ x0: x, x1: x + ba, a0: ba0, a1: ba1 });
      bendLines.push([[x, ba0], [x, ba1]], [[x + ba, ba0], [x + ba, ba1]]);
      x += ba;
      bendFactList.push({
        innerRadiusMm: b.innerRadiusMm,
        outerRadiusMm: b.outerRadiusMm,
        angleDeg: b.angleDeg,
        axisPoint: b.axisPoint,
        axisDirection: b.axisDirection,
      });
    }
  }
  const flatLengthMm = x;
  let maxA = -Infinity;
  for (const s of strips) maxA = Math.max(maxA, s.a1);
  const shift = -minA;
  for (const s of strips) { s.a0 += shift; s.a1 += shift; }
  const shiftedBendLines = bendLines.map((seg) => seg.map(([px, py]) => [px, py + shift] as [number, number]) as [[number, number], [number, number]]);

  // Row-of-rectangles union outline (bottom edge L→R, top edge R→L).
  const outline: Array<[number, number]> = [];
  const push = (p: [number, number]) => {
    const last = outline[outline.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) outline.push(p);
  };
  for (const s of strips) { push([s.x0, s.a0]); push([s.x1, s.a0]); }
  for (let i = strips.length - 1; i >= 0; i--) { const s = strips[i]; push([s.x1, s.a1]); push([s.x0, s.a1]); }

  return {
    supported: true,
    facts: {
      thicknessMm: t,
      bends: bendFactList,
      flangeCount: chainGroups.length,
      flatLengthMm,
      flatWidthMm: maxA - minA,
    },
    outline,
    bendLines: shiftedBendLines,
  };
}

/** Classify a B-rep shape's faces for {@link analyzeSheetMetal}. */
function classifyShapeFaces(oc: any, shape: any, cleanup: Cleanup): SheetFaceFact[] {
  const faces = collectFaces(oc, shape, cleanup);
  const E = oc.GeomAbs_SurfaceType;
  return faces.map((face, idx) => {
    const faceId = `face-${idx}`;
    const ad = new oc.BRepAdaptor_Surface_2(face, true);
    cleanup.push(ad);
    const t = ad.GetType().value;
    const loc = new oc.TopLoc_Location_1();
    cleanup.push(loc);
    const handle = oc.BRep_Tool.Triangulation(face, loc);
    const nodes: V3[] = [];
    if (handle && !handle.IsNull()) {
      const tri = handle.get();
      const trsf = loc.IsIdentity() ? null : loc.Transformation();
      if (trsf) cleanup.push(trsf);
      const m = trsf
        ? [
            trsf.Value(1, 1), trsf.Value(1, 2), trsf.Value(1, 3), trsf.Value(1, 4),
            trsf.Value(2, 1), trsf.Value(2, 2), trsf.Value(2, 3), trsf.Value(2, 4),
            trsf.Value(3, 1), trsf.Value(3, 2), trsf.Value(3, 3), trsf.Value(3, 4),
          ]
        : null;
      for (let i = 1; i <= tri.NbNodes(); i++) {
        const p = tri.Node(i);
        let px = p.X(), py = p.Y(), pz = p.Z();
        p.delete();
        if (m) {
          const nx = m[0] * px + m[1] * py + m[2] * pz + m[3];
          const ny = m[4] * px + m[5] * py + m[6] * pz + m[7];
          const nz = m[8] * px + m[9] * py + m[10] * pz + m[11];
          px = nx; py = ny; pz = nz;
        }
        nodes.push([px, py, pz]);
      }
    }
    const ptOf = (h: any): V3 => [h.X(), h.Y(), h.Z()];
    const axisOf = (g: any): { loc: V3; dir: V3 } => {
      const ax = g.Axis(); const l = ax.Location(); const d = ax.Direction();
      const out = { loc: ptOf(l), dir: norm(ptOf(d)) };
      cleanup.push(ax, l, d);
      return out;
    };
    if (t === E.GeomAbs_Plane.value) {
      const pl = ad.Plane(); cleanup.push(pl);
      const o = pl.Location(); cleanup.push(o);
      const a = axisOf(pl);
      return { faceId, kind: "plane", normal: a.dir, origin: ptOf(o), nodes };
    }
    if (t === E.GeomAbs_Cylinder.value) {
      const cy = ad.Cylinder(); cleanup.push(cy);
      const a = axisOf(cy);
      return {
        faceId, kind: "cylinder", radius: cy.Radius(),
        axisLoc: a.loc, axisDir: a.dir,
        thetaRad: Math.abs(ad.LastUParameter() - ad.FirstUParameter()),
        nodes,
      };
    }
    if (t === E.GeomAbs_Sphere.value) {
      const sp = ad.Sphere(); cleanup.push(sp);
      return { faceId, kind: "sphere", radius: sp.Radius(), nodes };
    }
    if (t === E.GeomAbs_Cone.value) return { faceId, kind: "cone", nodes };
    if (t === E.GeomAbs_Torus.value) return { faceId, kind: "torus", nodes };
    return { faceId, kind: "other", nodes };
  });
}

export type SheetUnfoldResult = SheetAnalysis & { dxf?: string; warnings: string[] };

/**
 * Unfold a constant-thickness folded B-rep part (roadmap "Sheet-metal flat
 * pattern of an imported part"): replays `ops`, classifies faces, detects
 * coaxial bend pairs and develops the flat pattern for the caller's
 * K-factor. Refusals are returned, not thrown.
 */
export async function unfoldSheetMetal(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  opts: { kFactor?: number } = {}
): Promise<SheetUnfoldResult> {
  const kFactor = opts.kFactor ?? 0.5;
  if (!Number.isFinite(kFactor) || kFactor < 0 || kFactor > 1) {
    throw new Error(`kFactor must be between 0 and 1 (got ${kFactor}).`);
  }
  const oc: any = await getOcct(extensionPath);
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const tmp = `/sm.${format === "step" ? "step" : format}`;
  try {
    oc.FS.writeFile(tmp, bytes.slice());
    const base = keep(readShape(oc, tmp, format, cleanup));
    const outcomes: OpOutcome[] = [];
    const shape = keep(applyEditsBRep(oc, base, ops, cleanup, outcomes));
    const warnings: string[] = [];
    for (const o of outcomes) {
      if (!o.applied && !o.suppressed) warnings.push(`op ${o.index} (${(ops[o.index] as { op?: string })?.op}) did not apply: ${o.diagnostic ?? "no reason"}`);
    }
    const params = tessellationParamsFor("standard");
    keep(new oc.BRepMesh_IncrementalMesh_2(shape, params.linearDeflection, false, params.angularDeflectionRad, true));
    const faces = classifyShapeFaces(oc, shape, cleanup);
    const analysis = analyzeSheetMetal(faces, kFactor);
    if (!analysis.supported) return { ...analysis, warnings };
    const dxf = flatPatternDxf(analysis.outline, analysis.bendLines.map((seg) => [seg[0][0], seg[0][1], seg[1][0], seg[1][1]] as const), {
      width: analysis.facts.flatLengthMm,
      height: analysis.facts.flatWidthMm,
      title: `Sheet-metal flat pattern (K=${kFactor})`,
    });
    return { ...analysis, dxf, warnings };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* already freed with its owner */ }
    }
    try { oc.FS.unlink(tmp); } catch { /* not written */ }
  }
}
