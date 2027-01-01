/**
 * Section geometry for drawing sheets — pure, vscode/OCCT/THREE-free.
 *
 * A section is the intersection of the source triangle mesh with a plane. The
 * sheet needs three things from that cut, and this module computes all three
 * from the SAME triangles the view already draws:
 *
 * 1. the retained half-space (`clipTrianglesToPlane`), so the section view is a
 *    real view of the model behind the cut, not a separate silhouette;
 * 2. the cut boundary (`buildCutLoops`), the line where triangles cross the
 *    plane, chained into closed loops; and
 * 3. 45° hatching inside those loops (`hatchLoops`).
 *
 * Everything is in the source's own millimetres. The sheet layout scales these
 * rows with the view exactly like its visible/hidden runs, and the hatch
 * spacing is applied in SHEET millimetres by `drawingSheet.ts` after the scale
 * is known — a hatch that grew with the model would stop looking like a
 * drafting hatch on a large part.
 */

import type { Vec3 } from "./svgSilhouette";
import { cadCoreFor, freeQuietly, wasmOrFallback, type CadCoreModule, type WasmHandle } from "./cadCoreWasm";

export type Pt2 = [number, number];
export type Segment2 = [Pt2, Pt2];

export interface SectionPlane {
  /** A point on the cutting plane. */
  origin: Vec3;
  /** Plane normal. Normalized internally. */
  normal: Vec3;
  /**
   * Keep the positive-normal side and look from -normal instead of the
   * default (keep the negative side, look from +normal).
   */
  flip?: boolean;
}

/** One caller-named section, before the host resolves its view direction. */
export interface SectionSpec extends Partial<SectionPlane> {
  /**
   * A stepped cutting line in place of a plane: model points, joined by cutting
   * segments and by steps at right angles to them, as seen in the parent view.
   */
  points?: Vec3[];
  /** Stable id used in SVG ids, DXF text and the report. */
  id: string;
  /** Drawn label, e.g. `A—A`; defaults to `id`. */
  label?: string;
  /**
   * Parent view: the existing sheet view the cutting line is drawn in.
   * The section itself is drawn looking along the plane normal (face-on to
   * the cut) — `flip` chooses which side is kept and viewed — not in the
   * parent's direction.
   */
  view: string;
}

export interface ClippedSectionMesh {
  /** Welded positions, including intersection vertices. */
  positions: Float32Array;
  indices: Uint32Array;
  /** Per-triangle source face id, carried through clipping. */
  triangleFace?: Uint32Array;
  /** Cut segments in 3D (the triangle/plane intersection). */
  cutSegments: Array<[Vec3, Vec3]>;
  /** True when the plane crossed at least one triangle. */
  crossed: boolean;
}

export interface CutLoopChain {
  points: Vec3[];
  closed: boolean;
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function keyFor(p: Vec3, scale: number): string {
  const f = (n: number): string => String(Math.round(n * scale));
  return `${f(p[0])},${f(p[1])},${f(p[2])}`;
}

/**
 * Clips a triangle mesh to one side of a plane and returns the cut segments.
 *
 * **Why not split every triangle with a generic polygon clipper and be done?**
 * The retained half-space must remain a welded indexed mesh: the hidden-line
 * engine's edge adjacency is what makes crease selection and occlusion work.
 * New intersection vertices are therefore deduplicated by position (the same
 * shared edge produces the same point in both adjacent triangles), and each
 * clipped triangle keeps its source face id. A plane that misses the mesh
 * returns the original triangles untouched with `crossed: false`; callers
 * refuse that section by name rather than drawing an unexplained empty view.
 */
export function clipTrianglesToPlane(
  positions: Float32Array,
  indices: Uint32Array,
  triangleFace: Uint32Array | undefined,
  plane: SectionPlane
): ClippedSectionMesh {
  const mod = cadCoreFor(Math.floor(indices.length / 3));
  const clipped = mod?.clipTrianglesToPlane
    ? wasmOrFallback(
        () => clipTrianglesToPlaneWasm(mod, positions, indices, triangleFace, plane),
        () => clipTrianglesToPlaneTs(positions, indices, triangleFace, plane)
      )
    : clipTrianglesToPlaneTs(positions, indices, triangleFace, plane);
  const along = cutThroughVertices(positions, indices, plane);
  return along.length ? { ...clipped, cutSegments: [...clipped.cutSegments, ...along], crossed: true } : clipped;
}

/**
 * The parts of the cut the clippers leave out, which report a segment only for
 * a triangle with two edge crossings. A triangle with one corner on the plane
 * and the others on opposite sides gives the segment from that corner. An edge
 * lying in the plane belongs to the cut when the surface continues to one side
 * of it and to the other.
 */
function cutThroughVertices(positions: Float32Array, indices: Uint32Array, plane: SectionPlane): Array<[Vec3, Vec3]> {
  const n = normalize(plane.normal);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  const diag = positions.length ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
  const eps = Math.max(1e-9, diag * 1e-7);
  const weld = 1 / eps;
  const vertex = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const distance = (p: Vec3): number => dot([p[0] - plane.origin[0], p[1] - plane.origin[1], p[2] - plane.origin[2]], n);

  const through: Array<[Vec3, Vec3]> = [];
  const edges = new Map<string, { a: Vec3; b: Vec3; above: boolean; below: boolean }>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ps = [vertex(indices[t]), vertex(indices[t + 1]), vertex(indices[t + 2])];
    const ds = ps.map(distance);
    const off = [0, 1, 2].filter((i) => Math.abs(ds[i]) > eps);
    if (off.length === 2) {
      const [i, j] = off;
      if (ds[i] > 0 !== ds[j] > 0) through.push([ps[3 - i - j], lerp(ps[i], ps[j], ds[i] / (ds[i] - ds[j]))]);
      continue;
    }
    if (off.length !== 1) continue;
    const a = ps[(off[0] + 1) % 3], b = ps[(off[0] + 2) % 3];
    const ka = keyFor(a, weld), kb = keyFor(b, weld);
    if (ka === kb) continue;
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    let edge = edges.get(key);
    if (!edge) edges.set(key, (edge = { a, b, above: false, below: false }));
    if (ds[off[0]] > 0) edge.above = true;
    else edge.below = true;
  }
  for (const e of edges.values()) if (e.above && e.below) through.push([e.a, e.b]);
  return through;
}

type ClippedHandle = WasmHandle & {
  positions(): Float32Array;
  indices(): Uint32Array;
  triangleFace(): Uint32Array;
  cutSegments(): Float64Array;
  crossed(): boolean;
};

/** `clipTrianglesToPlane` through `cad-core` (roadmap 6.5); identical clipped mesh and cut segments. */
export function clipTrianglesToPlaneWasm(
  mod: CadCoreModule,
  positions: Float32Array,
  indices: Uint32Array,
  triangleFace: Uint32Array | undefined,
  plane: SectionPlane
): ClippedSectionMesh {
  const handle = mod.clipTrianglesToPlane!(
    positions,
    indices,
    triangleFace ?? new Uint32Array(0),
    triangleFace !== undefined,
    plane.origin[0], plane.origin[1], plane.origin[2],
    plane.normal[0], plane.normal[1], plane.normal[2],
    Boolean(plane.flip)
  ) as ClippedHandle | undefined;
  if (!handle) return clipTrianglesToPlaneTs(positions, indices, triangleFace, plane);
  try {
    const flat = handle.cutSegments();
    const cutSegments: Array<[Vec3, Vec3]> = new Array(Math.floor(flat.length / 6));
    for (let i = 0, j = 0; j < cutSegments.length; i += 6, j++) {
      cutSegments[j] = [[flat[i], flat[i + 1], flat[i + 2]], [flat[i + 3], flat[i + 4], flat[i + 5]]];
    }
    return {
      positions: handle.positions(),
      indices: handle.indices(),
      ...(triangleFace ? { triangleFace: handle.triangleFace() } : {}),
      cutSegments,
      crossed: handle.crossed(),
    };
  } finally {
    freeQuietly(handle);
  }
}

/** The TypeScript clipper: the oracle and the fallback for `clipTrianglesToPlaneWasm`. */
export function clipTrianglesToPlaneTs(
  positions: Float32Array,
  indices: Uint32Array,
  triangleFace: Uint32Array | undefined,
  plane: SectionPlane
): ClippedSectionMesh {
  const n = normalize(plane.normal);
  if (n.every((v) => v === 0)) throw new Error("A section plane needs a non-zero normal.");
  const sign = plane.flip ? 1 : -1;
  const signed = (p: Vec3): number => sign * dot([p[0] - plane.origin[0], p[1] - plane.origin[1], p[2] - plane.origin[2]], n);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]); maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]); maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const diag = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) : 0;
  const eps = Math.max(1e-9, diag * 1e-9);
  const weldScale = 1 / Math.max(1e-9, diag * 1e-7);
  const sourceVertex = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];

  const out: number[] = [];
  const outIndices: number[] = [];
  const outFace: number[] = [];
  const vertexIndex = new Map<string, number>();
  const addVertex = (p: Vec3): number => {
    const key = keyFor(p, weldScale);
    const existing = vertexIndex.get(key);
    if (existing !== undefined) return existing;
    const idx = out.length / 3;
    out.push(p[0], p[1], p[2]);
    vertexIndex.set(key, idx);
    return idx;
  };

  const cutSegments: Array<[Vec3, Vec3]> = [];
  const cutSeen = new Set<string>();
  const triangleCount = Math.floor(indices.length / 3);
  let crossed = false;

  for (let t = 0; t < triangleCount; t++) {
    const ids = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
    const ps = ids.map(sourceVertex);
    const ds = ps.map(signed);
    // Whole triangle on the kept side (including coplanar): retain it as-is.
    if (ds.every((d) => d >= -eps)) {
      outIndices.push(addVertex(ps[0]), addVertex(ps[1]), addVertex(ps[2]));
      if (triangleFace) outFace.push(triangleFace[t] ?? 0);
      continue;
    }
    // Whole triangle on the dropped side.
    if (ds.every((d) => d <= eps)) continue;

    // Sutherland–Hodgman against the kept half-space. Intersections along a
    // shared edge are the same 3D point in both adjacent triangles, and
    // `addVertex`'s spatial key welds them.
    const poly: Vec3[] = [];
    let crossings = 0;
    for (let i = 0; i < 3; i++) {
      const a = ps[i], b = ps[(i + 1) % 3];
      const da = ds[i], db = ds[(i + 1) % 3];
      if (da >= -eps) poly.push(a);
      if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
        const tt = da / (da - db);
        const p = lerp(a, b, tt);
        poly.push(p);
        crossings++;
      }
    }
    if (crossings > 0) crossed = true;
    if (poly.length < 3) continue;
    // Intersections for the cut line are the crossing points only, not every
    // polygon vertex that happens to lie on the plane.
    const intersections: Vec3[] = [];
    for (let i = 0; i < 3; i++) {
      const a = ps[i], b = ps[(i + 1) % 3];
      const da = ds[i], db = ds[(i + 1) % 3];
      if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
        intersections.push(lerp(a, b, da / (da - db)));
      }
    }
    if (intersections.length === 2) {
      const [a, b] = intersections;
      const ka = keyFor(a, weldScale), kb = keyFor(b, weldScale);
      const sk = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (ka !== kb && !cutSeen.has(sk)) {
        cutSeen.add(sk);
        cutSegments.push([a, b]);
      }
    }
    const face = triangleFace?.[t] ?? 0;
    for (let i = 1; i + 1 < poly.length; i++) {
      outIndices.push(addVertex(poly[0]), addVertex(poly[i]), addVertex(poly[i + 1]));
      if (triangleFace) outFace.push(face);
    }
  }

  return {
    positions: new Float32Array(out),
    indices: new Uint32Array(outIndices),
    ...(triangleFace ? { triangleFace: new Uint32Array(outFace) } : {}),
    cutSegments,
    crossed,
  };
}

/**
 * Chains cut segments into loops. Endpoints are welded first (the same
 * relative tolerance the clipper uses), because adjacent triangles compute
 * their shared intersection from opposite edge directions and can differ in
 * the last few bits.
 *
 * Closed loops are what hatching needs; open chains are still returned so a
 * section through an open shell draws its boundary instead of pretending the
 * cut failed.
 */
export function buildCutLoops(segments: ReadonlyArray<readonly [Vec3, Vec3]>, tolerance: number): CutLoopChain[] {
  if (segments.length === 0) return [];
  const scale = 1 / Math.max(1e-9, tolerance);
  type Edge = { a: string; b: string; pa: Vec3; pb: Vec3; used: boolean };
  const edges: Edge[] = [];
  const byPoint = new Map<string, number[]>();
  const add = (key: string, index: number): void => {
    const arr = byPoint.get(key);
    if (arr) arr.push(index);
    else byPoint.set(key, [index]);
  };
  for (const [a, b] of segments) {
    const ka = keyFor(a, scale), kb = keyFor(b, scale);
    if (ka === kb) continue;
    const idx = edges.length;
    edges.push({ a: ka, b: kb, pa: a, pb: b, used: false });
    add(ka, idx);
    add(kb, idx);
  }
  const chains: CutLoopChain[] = [];
  for (let start = 0; start < edges.length; start++) {
    if (edges[start].used) continue;
    const first = edges[start];
    first.used = true;
    const points: Vec3[] = [first.pa, first.pb];
    let tailKey = first.b;
    let closed = tailKey === first.a;
    // Extend at the tail. A cut through a manifold surface has degree two at
    // every interior point, so this greedy walk is unambiguous in practice.
    for (let guard = 0; guard < edges.length + 1 && !closed; guard++) {
      const next = (byPoint.get(tailKey) ?? []).find((i) => !edges[i].used);
      if (next === undefined) break;
      const e = edges[next];
      e.used = true;
      if (e.a === tailKey) {
        points.push(e.pb);
        tailKey = e.b;
      } else {
        points.push(e.pa);
        tailKey = e.a;
      }
      closed = tailKey === first.a;
    }
    if (closed && points.length > 3) points.pop(); // the repeated start is implicit
    chains.push({ points, closed });
  }
  return chains;
}

/** Shoelace area of a closed 2D loop (absolute). */
export function loopArea(loop: ReadonlyArray<Pt2>): number {
  let sum = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export interface HatchOptions {
  /** Hatch line angle in the SHEET's Y-down frame. */
  angleDeg?: number;
  /** Distance between hatch lines in SHEET millimetres. */
  spacing?: number;
  /** Safety cap; a degenerate loop must not emit millions of lines. */
  maxLines?: number;
  /** A point of the first line, from the lower left corner of the loops. Default: half a spacing inside them. */
  from?: Pt2;
  /** How far each next line lies further along its own direction; moves the dashes only. */
  shift?: number;
  /** Lengths along a line, starting at `from`: drawn when positive, left out when negative, a dot when zero. */
  dashes?: readonly number[];
}

/** Length of a dot in a hatch, in sheet millimetres. */
const HATCH_DOT = 0.2;

/**
 * Hatching clipped to one or more closed loops.
 *
 * The loops are treated as one even-odd region (outer boundary plus holes):
 * a hatch line's intersections with every loop are sorted together and paired,
 * so a pocket cut out of a wall leaves an unhatched island. No clipping path
 * or CAD HATCH entity is needed in either writer — every emitted segment is
 * already inside the material.
 */
export function hatchLoops(loops: ReadonlyArray<ReadonlyArray<Pt2>>, options: HatchOptions = {}): Segment2[] {
  const valid = loops.filter((l) => l.length >= 3);
  if (valid.length === 0) return [];
  const angle = ((options.angleDeg ?? 45) * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const spacing = options.spacing ?? 1.5;
  if (!(spacing > 0)) return [];
  const maxLines = options.maxLines ?? 4000;

  let minV = Infinity, maxV = -Infinity;
  let left = Infinity, bottom = -Infinity;
  for (const loop of valid) {
    for (const [x, y] of loop) {
      left = Math.min(left, x);
      bottom = Math.max(bottom, y);
      const v = -x * sin + y * cos;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) return [];
  const out: Segment2[] = [];
  let emitted = 0;
  const draw = (u0: number, u1: number, v: number): void => {
    if (u1 - u0 <= 1e-9 || emitted >= maxLines) return;
    out.push([
      [u0 * cos - v * sin, u0 * sin + v * cos],
      [u1 * cos - v * sin, u1 * sin + v * cos],
    ]);
    emitted++;
  };
  const { from, shift = 0, dashes } = options;
  const period = dashes?.reduce((n, d) => n + Math.abs(d), 0) ?? 0;
  const first = from ? -(left + from[0]) * sin + (bottom + from[1]) * cos : 0;
  const start = from ? (left + from[0]) * cos + (bottom + from[1]) * sin : 0;
  // Offset by half a spacing so a symmetric part does not get a hatch line
  // exactly on its symmetry boundary.
  let v = from ? first + Math.ceil((minV - first) / spacing) * spacing : minV + spacing / 2;
  for (; v <= maxV && emitted < maxLines; v += spacing) {
    const us: number[] = [];
    for (const loop of valid) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i], b = loop[(i + 1) % loop.length];
        const va = -a[0] * sin + a[1] * cos;
        const vb = -b[0] * sin + b[1] * cos;
        if ((va <= v && vb > v) || (vb <= v && va > v)) {
          const t = (v - va) / (vb - va);
          const x = a[0] + (b[0] - a[0]) * t;
          const y = a[1] + (b[1] - a[1]) * t;
          us.push(x * cos + y * sin);
        }
      }
    }
    us.sort((a, b) => a - b);
    for (let i = 0; i + 1 < us.length; i += 2) {
      const u0 = us[i], u1 = us[i + 1];
      if (!dashes || !(period > 0)) {
        draw(u0, u1, v);
        continue;
      }
      const phase = start + Math.round((v - first) / spacing) * shift;
      let u = phase + Math.floor((u0 - phase) / period) * period;
      while (u < u1 && emitted < maxLines) {
        for (const d of dashes) {
          if (d > 0) draw(Math.max(u, u0), Math.min(u + d, u1), v);
          else if (d === 0 && u >= u0 && u <= u1) draw(Math.max(u - HATCH_DOT / 2, u0), Math.min(u + HATCH_DOT / 2, u1), v);
          u += Math.abs(d);
        }
      }
    }
  }
  return out;
}

/** Section labels use the same ISO 3098 series as view labels. */
export const SECTION_LABEL_HEIGHT = 3.5;

export interface SectionMark {
  label: string;
  segments: Segment2[];
  arrows: Segment2[];
  labelAt: Pt2;
  /** Set when `labelAt` is an arrow's tail: the label then goes beyond it, this way. */
  labelTowards?: Pt2;
}

/**
 * The cutting-plane line and arrowheads drawn in a PARENT view.
 *
 * The line is the section plane intersected with a plane parallel to the
 * parent's projection plane. It is extended to the parent drawing's bounds so
 * it visibly crosses the whole view; if the section plane is face-on to the
 * parent (no edge-on line exists), this returns `null` and the caller warns
 * rather than drawing a misleading mark.
 */
export function cuttingPlaneMark(
  plane: SectionPlane,
  parentBasis: { right: Vec3; up: Vec3; forward: Vec3 },
  bounds: Bounds,
  label: string,
  /** What arrows are sized by, when the view is drawn smaller than `bounds`. */
  size = sizeOf(bounds)
): SectionMark | null {
  const n = normalize(plane.normal);
  const dir = cross(n, parentBasis.forward);
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 1e-9)) return null;
  const unit: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const project = (p: Vec3): Pt2 => [
    dot(p, parentBasis.right),
    -dot(p, parentBasis.up),
  ];
  const a = project(plane.origin);
  const b = project([plane.origin[0] + unit[0], plane.origin[1] + unit[1], plane.origin[2] + unit[2]]);
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const dl = Math.hypot(dx, dy);
  if (!(dl > 1e-9)) return null;

  // Extend the infinite line through a/b to the parent bounds, with a small
  // overrun so the arrowheads sit outside the drawn outline.
  const pad = size * 0.03;
  const minX = bounds.minX - pad, maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad, maxY = bounds.maxY + pad;
  const ts: number[] = [];
  const tx = (x: number): number => (x - a[0]) / (dx / dl);
  const ty = (y: number): number => (y - a[1]) / (dy / dl);
  if (Math.abs(dx) > 1e-12) {
    for (const x of [minX, maxX]) {
      const t = tx(x);
      const y = a[1] + (dy / dl) * t;
      if (t >= -1e6 && t <= 1e6 && y >= minY && y <= maxY) ts.push(t);
    }
  }
  if (Math.abs(dy) > 1e-12) {
    for (const y of [minY, maxY]) {
      const t = ty(y);
      const x = a[0] + (dx / dl) * t;
      if (t >= -1e6 && t <= 1e6 && x >= minX && x <= maxX) ts.push(t);
    }
  }
  if (ts.length < 2) return null;
  ts.sort((p, q) => p - q);
  const t0 = ts[0], t1 = ts[ts.length - 1];
  const p0: Pt2 = [a[0] + (dx / dl) * t0, a[1] + (dy / dl) * t0];
  const p1: Pt2 = [a[0] + (dx / dl) * t1, a[1] + (dy / dl) * t1];

  // The arrows point the way the section is looked at, onto the line (ISO 128).
  // Fall back to the line normal when that direction is edge-on.
  const viewDir: Vec3 = plane.flip ? n : [-n[0], -n[1], -n[2]];
  const projectedView: Pt2 = [dot(viewDir, parentBasis.right), -dot(viewDir, parentBasis.up)];
  const pv = Math.hypot(projectedView[0], projectedView[1]);
  const arrow: Pt2 = pv > 1e-9
    ? [projectedView[0] / pv, projectedView[1] / pv]
    : [-dy / dl, dx / dl];
  return markAlong([p0, p1], arrow, size, label);
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const sizeOf = (b: Bounds): number => Math.max(b.maxX - b.minX, b.maxY - b.minY);

/** A cutting line through `line`, with an arrowhead on each end and the label behind the first one. */
function markAlong(line: readonly Pt2[], arrow: Pt2, size: number, label: string): SectionMark {
  const arrowSize = size * 0.04;
  const wing = 0.45;
  const head = (tip: Pt2): Segment2[] =>
    [1, -1].map((side): Segment2 => [
      tip,
      [tip[0] - (arrow[0] + side * arrow[1] * wing) * arrowSize, tip[1] - (arrow[1] - side * arrow[0] * wing) * arrowSize],
    ]);
  const start = line[0];
  return {
    label,
    segments: line.slice(1).map((q, i): Segment2 => [line[i], q]),
    arrows: [...head(start), ...head(line[line.length - 1])],
    labelAt: [start[0] - arrow[0] * arrowSize, start[1] - arrow[1] * arrowSize],
    labelTowards: [-arrow[0], -arrow[1]],
  };
}

/** The part of a section that one cutting segment of a stepped line gives. */
export interface SectionStep {
  plane: SectionPlane;
  /** Keep what lies at `from` to `to` along `axis` (`p · axis`). */
  band: { axis: Vec3; from: number; to: number };
}

export interface SteppedSection {
  /** Points at the viewer of the section. */
  normal: Vec3;
  steps: SectionStep[];
  /** The cutting line in the parent view. */
  line: Pt2[];
}

/**
 * Splits a stepped cutting line into planar cuts side by side. They are seen
 * along one direction, so together they project onto one plane, and a step,
 * which is parallel to that direction, leaves no line.
 *
 * The section is seen from the right-hand side of the line, or from its left
 * with `flip`: a line drawn from left to right is looked at from below. Throws
 * with the reason for a line that cannot be drawn this way.
 */
export function planSteppedSection(points: readonly Vec3[], parent: { right: Vec3; up: Vec3 }, flip = false): SteppedSection {
  const at = points.map((p): Pt2 => [dot(p, parent.right), -dot(p, parent.up)]);
  const line = at.filter((p, i) => i === 0 || Math.hypot(p[0] - at[i - 1][0], p[1] - at[i - 1][1]) > 1e-9);
  if (line.length < 2) throw new Error("its points are one point in the parent view");
  const legs = line.slice(1).map((q, i): Pt2 => [q[0] - line[i][0], q[1] - line[i][1]]);
  const first = Math.hypot(legs[0][0], legs[0][1]);
  const e: Pt2 = [legs[0][0] / first, legs[0][1] / first];
  const world = ([x, y]: Pt2): Vec3 => [0, 1, 2].map((k) => x * parent.right[k] - y * parent.up[k]) as unknown as Vec3;
  const axis = world(e);
  const side = flip ? -1 : 1;
  const normal = world([-e[1] * side, e[0] * side]);
  const steps: SectionStep[] = [];
  legs.forEach((leg, i) => {
    const length = Math.hypot(leg[0], leg[1]);
    const along = (leg[0] * e[0] + leg[1] * e[1]) / length;
    const across = (leg[0] * e[1] - leg[1] * e[0]) / length;
    if (Math.abs(along) < 1e-3) {
      if (i === legs.length - 1) throw new Error("it ends on a step; end it with a cutting segment");
      return;
    }
    if (Math.abs(across) > 1e-3) {
      const degrees = Math.round((Math.atan2(Math.abs(across), Math.abs(along)) * 180) / Math.PI);
      throw new Error(`segment ${i + 1} turns by ${degrees}°; only steps at right angles can be drawn, not aligned sections`);
    }
    if (along < 0) throw new Error(`segment ${i + 1} runs back over the line; every cutting segment must go the same way`);
    const from = line[i][0] * e[0] + line[i][1] * e[1];
    const last = steps[steps.length - 1];
    if (i > 0 && Math.abs((legs[i - 1][0] * e[0] + legs[i - 1][1] * e[1])) > 1e-3 * Math.hypot(...legs[i - 1])) return; // straight on
    if (last) last.band.to = from;
    steps.push({ plane: { origin: world(line[i]), normal }, band: { axis, from: last ? from : -Infinity, to: Infinity } });
  });
  return { normal, steps, line };
}

/** The mark of a stepped section: its line, run out to the edge of the parent view. */
export function steppedSectionMark(section: SteppedSection, parent: { right: Vec3; up: Vec3 }, bounds: Bounds, label: string, size = sizeOf(bounds)): SectionMark {
  const { line, normal, steps } = section;
  const pad = size * 0.03;
  const { axis } = steps[0].band;
  const e: Pt2 = [dot(axis, parent.right), -dot(axis, parent.up)];
  const corners = [bounds.minX, bounds.maxX].flatMap((x) => [bounds.minY, bounds.maxY].map((y) => x * e[0] + y * e[1]));
  const runOut = (p: Pt2, to: number, sign: 1 | -1): Pt2 => {
    const move = Math.max(0, (to - (p[0] * e[0] + p[1] * e[1])) * sign) * sign;
    return [p[0] + e[0] * move, p[1] + e[1] * move];
  };
  const out = [
    runOut(line[0], Math.min(...corners) - pad, -1),
    ...line.slice(1, -1),
    runOut(line[line.length - 1], Math.max(...corners) + pad, 1),
  ];
  return markAlong(out, [-dot(normal, parent.right), dot(normal, parent.up)], size, label);
}

/** The parts of 2D segments from `from` to `to` along a direction. */
export function clipToBand(segments: readonly Segment2[], axis: Pt2, from: number, to: number): Segment2[] {
  return segments.flatMap(([p, q]) => {
    const sp = p[0] * axis[0] + p[1] * axis[1];
    const sq = q[0] * axis[0] + q[1] * axis[1];
    if (Math.min(sp, sq) >= to || Math.max(sp, sq) <= from) {
      // A line along the edge of a band is drawn with the band it ends.
      return sp === sq && sp === to ? [[p, q] as Segment2] : [];
    }
    const at = (s: number): Pt2 => [p[0] + ((q[0] - p[0]) * (s - sp)) / (sq - sp), p[1] + ((q[1] - p[1]) * (s - sp)) / (sq - sp)];
    const end = (v: Pt2, s: number): Pt2 => (s < from ? at(from) : s > to ? at(to) : v);
    return [[end(p, sp), end(q, sq)] as Segment2];
  });
}

/** A closed loop cut off at the edges of a band, closed again along them. */
export function clipLoopToBand(loop: readonly Pt2[], axis: Pt2, from: number, to: number): Pt2[] {
  let out: Pt2[] = [...loop];
  for (const [limit, sign] of [[from, 1], [to, -1]] as const) {
    if (!Number.isFinite(limit)) continue;
    const inside = (p: Pt2): number => (p[0] * axis[0] + p[1] * axis[1] - limit) * sign;
    out = out.flatMap((p, i) => {
      const q = out[(i + 1) % out.length];
      const a = inside(p), b = inside(q);
      const cut: Pt2[] = a > 0 !== b > 0 ? [[p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)]] : [];
      return a > 0 ? [p, ...cut] : cut;
    });
  }
  return out;
}

/**
 * Splits the runs that a cut leaves visible into those seen beside the cut
 * material and those behind it. All that is kept lies behind the cutting plane,
 * so a run inside the cut loops is hidden. The mesh itself is open there, which
 * is why the hidden-line engine cannot tell.
 */
export function hideBehindCut(segments: readonly Segment2[], loops: ReadonlyArray<readonly Pt2[]>): { visible: Segment2[]; hidden: Segment2[] } {
  const edges = loops.filter((l) => l.length >= 3).flatMap((l) => l.map((p, i): Segment2 => [p, l[(i + 1) % l.length]]));
  if (edges.length === 0) return { visible: [...segments], hidden: [] };
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const [p] of edges) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  const eps = 1e-6 * Math.max(Math.hypot(maxX - minX, maxY - minY), 1e-9);
  // Edges by the horizontal strips they pass, so a run meets only those near it.
  const count = Math.min(1024, Math.ceil(edges.length / 4));
  const stripOf = (y: number): number => Math.max(0, Math.min(count - 1, Math.floor(((y - minY) / (maxY - minY || 1)) * count)));
  const strips: number[][] = Array.from({ length: count }, () => []);
  edges.forEach(([p, q], i) => {
    for (let k = stripOf(Math.min(p[1], q[1]) - eps); k <= stripOf(Math.max(p[1], q[1]) + eps); k++) strips[k].push(i);
  });
  const behind = (x: number, y: number): boolean => {
    let odd = false;
    for (const i of strips[stripOf(y)]) {
      const [p, q] = edges[i];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) <= eps) return false;
      if (p[1] > y !== q[1] > y && x < p[0] + (dx * (y - p[1])) / dy) odd = !odd;
    }
    return odd;
  };
  const visible: Segment2[] = [];
  const hidden: Segment2[] = [];
  for (const segment of segments) {
    const [a, b] = segment;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const cuts = new Set([0, 1]);
    for (let k = stripOf(Math.min(a[1], b[1])); k <= stripOf(Math.max(a[1], b[1])); k++) {
      for (const i of strips[k]) {
        const [p, q] = edges[i];
        const ex = q[0] - p[0], ey = q[1] - p[1];
        const det = dx * ey - dy * ex;
        if (det === 0) continue;
        const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / det;
        const u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / det;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.add(t);
      }
    }
    const at = (t: number): Pt2 => (t === 0 ? a : t === 1 ? b : [a[0] + dx * t, a[1] + dy * t]);
    const ts = [...cuts].sort((m, n) => m - n);
    let start = 0;
    let was: boolean | undefined;
    for (let i = 1; i < ts.length; i++) {
      const mid = (ts[i - 1] + ts[i]) / 2;
      const now = behind(a[0] + dx * mid, a[1] + dy * mid);
      if (was !== undefined && now !== was) {
        (was ? hidden : visible).push([at(start), at(ts[i - 1])]);
        start = ts[i - 1];
      }
      was = now;
    }
    (was ? hidden : visible).push([at(start), b]);
  }
  return { visible, hidden };
}
