/**
 * Mid-surface pairing (roadmap "Mid-surface extraction", probe 3.21): the
 * pure half of the `midSurface` op — classify already done kernel-side,
 * this module pairs opposite faces analytically so the kernel builder,
 * tests and any future panel preview agree.
 *
 * Rules (probe-verified):
 * - Plane pairs: same canonical normal, single-wire faces only, offset t
 *   accepted only under the thin rule t < 0.25 · min(in-plane extents)
 *   (rejects the block's 3-vs-4 pair and the L-bracket end faces at t=20).
 *   Greedy smallest-t matching.
 * - Cylinder pairs: coaxial (parallel axes, axis-line distance < 1e-6),
 *   Δr = t > 0; axis lines carrying ≠2 cylinders are ignored (holes).
 * - The INNER face of a pair is the one whose centre lies strictly inside
 *   the solid bbox (plate: neither — either face works as the offset
 *   source, the kernel offsets the OUTER face inward for both kinds).
 */

export type V3 = [number, number, number];

export interface MidFaceFact {
  faceId: string;
  kind: "plane" | "cylinder" | "other";
  normal?: V3;
  origin?: V3;
  radius?: number;
  axisLoc?: V3;
  axisDir?: V3;
  thetaRad?: number;
  nodes: V3[];
  /** Boundary wire count (multi-wire faces are end annuli/caps, never walls). */
  wires: number;
}

export interface MidPair {
  a: string;
  b: string;
  /** Outer face chosen as the offset source (kernel offsets it inward by t/2). */
  outer: string;
  inner: string;
  thicknessMm: number;
  kind: "plane" | "cylinder";
}

/** The mid-surface faces produced by one `midSurface` op, grouped by their wall thickness. */
export interface MidSurfaceFaceGroup {
  thicknessMm: number;
  faces: string[];
}

/** Per-op mid-surface facts (roadmap "Mid-surface extraction"): one group per
 * distinct thickness with the produced `face-N` ids valid at that op's step, plus
 * the per-face thickness map. */
export interface MidSurfaceOpFact {
  op: number;
  groups: MidSurfaceFaceGroup[];
  faceThickness: Record<string, number>;
}

/** One auto-created Part per distinct wall thickness for the mid-surface sheet. */
export interface MidSurfacePartSpec {
  name: string;
  surfaces: string[];
  thicknessMm: number;
}

export function midSurfacePartsFromFact(fact: MidSurfaceOpFact): MidSurfacePartSpec[] {
  return fact.groups
    .filter((g) => g.faces.length > 0)
    .map((g) => {
      const t = String(Number(g.thicknessMm.toFixed(4)));
      return { name: `Mid-surface ${t} mm`, surfaces: [...g.faces], thicknessMm: g.thicknessMm };
    });
}

export function midSurfacePartsNote(count: number): string {
  return `Auto-created ${count} mid-surface Part(s) (one per distinct wall thickness, thicknessMm stored for the handoff manifest) — see get_state.`;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

function canon(n: V3): V3 {
  const c = norm(n);
  for (const v of c) {
    if (v > 1e-12) return c;
    if (v < -1e-12) return [-c[0], -c[1], -c[2]];
  }
  return c;
}

export function faceCenter(nodes: V3[]): V3 {
  if (!nodes.length) return [0, 0, 0];
  const s = nodes.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]] as V3, [0, 0, 0]);
  return mul(s, 1 / nodes.length);
}

/** In-plane extents (min of the two) of a planar face over its nodes. */
export function planeMinExtent(f: MidFaceFact): number {
  if (!f.normal || !f.nodes.length) return 0;
  const n = f.normal;
  const seed: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(sub(seed, mul(n, dot(seed, n))));
  const e2 = norm(cross(n, e1));
  const span = (e: V3) => {
    const s = f.nodes.map((p) => dot(p, e));
    return Math.max(...s) - Math.min(...s);
  };
  return Math.min(span(e1), span(e2));
}

function overlaps(a: MidFaceFact, b: MidFaceFact, e1: V3, e2: V3): boolean {
  const span = (f: MidFaceFact, e: V3): [number, number] => {
    const s = f.nodes.map((p) => dot(p, e));
    return [Math.min(...s), Math.max(...s)];
  };
  for (const e of [e1, e2]) {
    const [a0, a1] = span(a, e), [b0, b1] = span(b, e);
    if (Math.min(a1, b1) - Math.max(a0, b0) <= 0) return false;
  }
  return true;
}

/**
 * Pair opposite faces for mid-surface extraction. `bbox` is the solid's
 * bounding box (for the inner/outer determination). Returns pairs in
 * discovery order; faces that pair with nothing are simply absent.
 */
export function pairMidFaces(faces: MidFaceFact[], bbox: { min: V3; max: V3 }): MidPair[] {
  const centerOf = new Map(faces.map((f) => [f.faceId, faceCenter(f.nodes)]));
  const extentOf = new Map(faces.map((f) => [f.faceId, f.kind === "plane" ? planeMinExtent(f) : Infinity]));
  const strictlyInside = (c: V3): boolean =>
    c.every((v, i) => v > bbox.min[i] + 1e-6 && v < bbox.max[i] - 1e-6);
  const outerOf = (a: MidFaceFact, b: MidFaceFact): { outer: MidFaceFact; inner: MidFaceFact } => {
    const ca = centerOf.get(a.faceId)!, cb = centerOf.get(b.faceId)!;
    const aIn = strictlyInside(ca), bIn = strictlyInside(cb);
    if (aIn && !bIn) return { outer: b, inner: a };
    if (bIn && !aIn) return { outer: a, inner: b };
    return { outer: a, inner: b };
  };

  const pairs: MidPair[] = [];
  const used = new Set<string>();

  // Plane pairs (greedy smallest-t).
  const planes = faces.filter((f) => f.kind === "plane" && f.wires === 1 && f.normal && f.origin);
  for (const a of planes) {
    if (used.has(a.faceId)) continue;
    const na = canon(a.normal!);
    const seed: V3 = Math.abs(na[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = norm(sub(seed, mul(na, dot(seed, na))));
    const e2 = norm(cross(na, e1));
    let best: MidFaceFact | null = null;
    let bestT = Infinity;
    for (const b of planes) {
      if (b.faceId === a.faceId || used.has(b.faceId)) continue;
      if (vlen(sub(canon(b.normal!), na)) > 1e-9) continue;
      const t = Math.abs(dot(sub(b.origin!, a.origin!), na));
      if (t <= 0 || t >= bestT) continue;
      if (!(t < 0.25 * Math.min(extentOf.get(a.faceId)!, extentOf.get(b.faceId)!))) continue;
      if (!overlaps(a, b, e1, e2)) continue;
      best = b; bestT = t;
    }
    if (best) {
      used.add(a.faceId); used.add(best.faceId);
      const { outer, inner } = outerOf(a, best);
      pairs.push({ a: a.faceId, b: best.faceId, outer: outer.faceId, inner: inner.faceId, thicknessMm: bestT, kind: "plane" });
    }
  }

  // Cylinder pairs by axis line (exactly two per line).
  const cylGroups: Array<{ dir: V3; point: V3; members: MidFaceFact[] }> = [];
  for (const f of faces.filter((x) => x.kind === "cylinder" && x.radius !== undefined && x.axisLoc && x.axisDir)) {
    const dir = canon(f.axisDir!);
    const point = sub(f.axisLoc!, mul(dir, dot(f.axisLoc!, dir)));
    let g = cylGroups.find((gr) => Math.abs(dot(gr.dir, dir)) > 1 - 1e-9 && vlen(sub(gr.point, point)) < 1e-6);
    if (!g) { g = { dir, point, members: [] }; cylGroups.push(g); }
    g.members.push(f);
  }
  for (const g of cylGroups) {
    if (g.members.length !== 2) continue;
    const [a, b] = g.members;
    if (used.has(a.faceId) || used.has(b.faceId)) continue;
    const t = Math.abs(a.radius! - b.radius!);
    if (!(t > 0)) continue;
    used.add(a.faceId); used.add(b.faceId);
    const outer = a.radius! > b.radius! ? a : b;
    const inner = outer === a ? b : a;
    pairs.push({ a: a.faceId, b: b.faceId, outer: outer.faceId, inner: inner.faceId, thicknessMm: t, kind: "cylinder" });
  }

  return pairs;
}
