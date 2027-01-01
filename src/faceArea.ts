/**
 * Load areas: a circle, rectangle or polygon drawn on a flat face, which
 * becomes a face of its own. This file places the outline and tells where the
 * area is; `occtOperations.ts` cuts it.
 */
import type { AddFaceAreaOp, EditOp } from "./editOps";
import { loopSelfIntersects } from "./parametricCurve";
import { planeBasis, type Vec3 } from "./planeFrame";

export interface FacePlane {
  origin: Vec3;
  normal: Vec3;
}
export interface FaceAreaOutline {
  /** Corners in order; for a circle, its centre alone. */
  points: Vec3[];
  radius?: number;
  area: number;
  /** Centre of the area, on the plane. */
  centroid: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (p: Vec3, d: Vec3, t: number): Vec3 => [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** The outline on the face's plane, or the reason there is none. Points off the plane are moved onto it at right angles. */
export function faceAreaOutline(op: AddFaceAreaOp, plane: FacePlane): FaceAreaOutline | string {
  const n = unit(plane.normal);
  const onPlane = (p: Vec3): Vec3 => along(p, n, -dot(sub(p, plane.origin), n));
  if (op.shape === "circle") {
    const centre = onPlane(op.center!);
    return { points: [centre], radius: op.radius!, area: Math.PI * op.radius! ** 2, centroid: centre };
  }
  if (op.shape === "rectangle") {
    const centre = onPlane(op.center!);
    // Along X, or along Y on a face that looks along X.
    const wanted: Vec3 = op.direction ?? (Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]);
    const d = along(wanted, n, -dot(wanted, n));
    if (Math.hypot(...d) < 1e-9 * Math.hypot(...wanted)) return "the direction is at right angles to the face, so it does not turn the rectangle";
    const u = unit(d), v = cross(n, u), w = op.width! / 2, h = op.height! / 2;
    const corner = (a: number, b: number): Vec3 => along(along(centre, u, a), v, b);
    return { points: [corner(-w, -h), corner(w, -h), corner(w, h), corner(-w, h)], area: op.width! * op.height!, centroid: centre };
  }
  const points = op.points!.map(onPlane);
  const [u, v] = planeBasis(n)!;
  const flat = points.map((p) => { const d = sub(p, points[0]!); return [dot(d, u), dot(d, v)] as [number, number]; });
  const size = Math.max(...flat.map((p) => Math.hypot(...p)));
  if (flat.some((p, i) => { const q = flat[(i + 1) % flat.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) <= 1e-9 * size; })) return "two neighbouring points of the polygon coincide on the face";
  if (loopSelfIntersects(flat.map(([x, y]) => [x, y, 0]))) return "the sides of the polygon cross each other";
  let twice = 0, cx = 0, cy = 0;
  flat.forEach(([x, y], i) => {
    const [a, b] = flat[(i + 1) % flat.length]!, c = x * b - a * y;
    twice += c; cx += (x + a) * c; cy += (y + b) * c;
  });
  if (Math.abs(twice) <= 1e-9 * size * size) return "the points of the polygon lie on one line";
  return { points, area: Math.abs(twice) / 2, centroid: along(along(points[0]!, u, cx / (3 * twice)), v, cy / (3 * twice)) };
}

export const faceAreaOps = (ops: readonly EditOp[]): AddFaceAreaOp[] => ops.filter((op): op is AddFaceAreaOp => op.op === "addFaceArea" && !op.suppressed);

/**
 * The load areas that are the same one before and after a change of the edits,
 * as index pairs into the two lists: unchanged ones first, then those with
 * another size or place, in order.
 */
export function pairFaceAreas(before: readonly AddFaceAreaOp[], after: readonly AddFaceAreaOp[]): [number, number][] {
  const pairs: [number, number][] = [];
  const left = new Set(before.keys()), right = new Set(after.keys());
  const pass = (same: (a: AddFaceAreaOp, b: AddFaceAreaOp) => boolean): void => {
    for (const i of left) for (const j of right) {
      if (!same(before[i]!, after[j]!)) continue;
      pairs.push([i, j]); left.delete(i); right.delete(j);
      break;
    }
  };
  pass((a, b) => JSON.stringify(a) === JSON.stringify(b));
  // One added and one removed are two different areas, not one that moved.
  if (left.size === right.size) { pass((a, b) => a.shape === b.shape); pass(() => true); }
  return pairs;
}
