/**
 * Balloons and the parts list of a drawing sheet (roadmap "Balloons and parts
 * list on drawing sheets"). Pure: where the numbered circles go, so that no two
 * leaders cross, and where on each Part a leader may start.
 */

import { nearestOnPolyline } from "./drawingSymbols";

type Vec3 = readonly [number, number, number];

export type Pt = [number, number];

export const BALLOON = { radius: 3.5, spacing: 9, band: 16, textHeight: 3 } as const;

export interface PlacedBalloon {
  number: number;
  anchor: Pt;
  centre: Pt;
}

const side = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** True when the two segments cross at a point inside both. */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  return side(a, b, c) * side(a, b, d) < -1e-9 && side(c, d, a) * side(c, d, b) < -1e-9;
}

/**
 * A row of balloons at height `y`, centred on `centreX`, in the order of their
 * anchors. Two leaders that still cross swap balloons: each swap shortens the
 * leaders' total length, so this ends.
 */
export function placeBalloons(anchors: ReadonlyArray<{ number: number; anchor: Pt }>, centreX: number, y: number): PlacedBalloon[] {
  const sorted = [...anchors].sort((a, b) => a.anchor[0] - b.anchor[0] || a.number - b.number);
  const x0 = centreX - ((sorted.length - 1) * BALLOON.spacing) / 2;
  const placed = sorted.map((a, i): PlacedBalloon => ({ number: a.number, anchor: a.anchor, centre: [x0 + i * BALLOON.spacing, y] }));
  for (let swapped = true, rounds = 0; swapped && rounds < placed.length * placed.length; rounds++) {
    swapped = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const p = placed[i];
        const q = placed[j];
        if (!segmentsCross(p.anchor, p.centre, q.anchor, q.centre)) continue;
        [p.centre, q.centre] = [q.centre, p.centre];
        swapped = true;
      }
    }
  }
  return placed;
}

/** The circle of a balloon and its leader, which stops at the circle. */
export function balloonSegments(b: PlacedBalloon): Array<[Pt, Pt]> {
  const [cx, cy] = b.centre;
  const n = 24;
  const at = (i: number): Pt => [cx + BALLOON.radius * Math.cos((2 * Math.PI * i) / n), cy + BALLOON.radius * Math.sin((2 * Math.PI * i) / n)];
  const out: Array<[Pt, Pt]> = [];
  for (let i = 0; i < n; i++) out.push([at(i), at(i + 1)]);
  const dx = b.anchor[0] - cx;
  const dy = b.anchor[1] - cy;
  const length = Math.hypot(dx, dy);
  if (length > BALLOON.radius) out.push([b.anchor, [cx + (dx / length) * BALLOON.radius, cy + (dy / length) * BALLOON.radius]]);
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How many of a Part's triangles are tried before it counts as hidden. */
const MAX_SAMPLES = 64;

/**
 * A point of the Part that can be seen from the direction `toCamera`, or
 * undefined when every sampled triangle of it is behind something. The point
 * returned is the visible one nearest the middle of the visible samples, or
 * nearest to `near` when that is given.
 */
export function visiblePoint(positions: Float32Array, all: Uint32Array, part: Uint32Array, toCamera: Vec3, near?: Vec3): Vec3 | undefined {
  const { dir, blocked } = lineOfSight(positions, all, toCamera);
  const vertex = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const facing: Vec3[] = [];
  const closest: Vec3[] = [];
  for (let t = 0; t + 2 < part.length; t += 3) {
    const a = vertex(part[t]);
    const b = vertex(part[t + 1]);
    const c = vertex(part[t + 2]);
    if (dot(cross(sub(b, a), sub(c, a)), dir) <= 0) continue;
    facing.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
    if (near) closest.push(nearestInTriangle(near, a, b, c));
  }
  const step = Math.max(1, Math.ceil(facing.length / MAX_SAMPLES));
  const seen = facing.filter((_, i) => i % step === 0).filter((p) => !blocked(p));
  const from = (o: Vec3) => (p: Vec3) => Math.hypot(...sub(p, o));
  const nearest = (list: Vec3[], o: Vec3): Vec3 => list.reduce((best, p) => (from(o)(p) < from(o)(best) ? p : best));
  if (near && closest.length > 0) {
    const wanted = nearest(closest, near);
    if (!blocked(wanted)) return wanted;
  }
  if (seen.length === 0) return undefined;
  const average = (d: 0 | 1 | 2) => seen.reduce((s, p) => s + p[d], 0) / seen.length;
  return nearest(seen, near ?? [average(0), average(1), average(2)]);
}

/** The point of a triangle nearest to another point. */
function nearestInTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const n = cross(sub(b, a), sub(c, a));
  const n2 = dot(n, n);
  if (n2 > 0) {
    const d = dot(sub(p, a), n) / n2;
    const q: Vec3 = [p[0] - n[0] * d, p[1] - n[1] * d, p[2] - n[2] * d];
    const inside = [[a, b], [b, c], [c, a]].every(([s, e]) => dot(cross(sub(e, s), sub(q, s)), n) >= 0);
    if (inside) return q;
  }
  return nearestOnPolyline([...a, ...b, ...c, ...a], [...p]);
}

/** Whether something of the model stands between a point and the viewer. */
export function lineOfSight(positions: Float32Array, all: Uint32Array, toCamera: Vec3): { dir: Vec3; blocked(from: Vec3): boolean } {
  const vertex = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const length = Math.hypot(...toCamera) || 1;
  const dir: Vec3 = [toCamera[0] / length, toCamera[1] / length, toCamera[2] / length];
  let size = 0;
  for (let i = 0; i < positions.length; i++) size = Math.max(size, Math.abs(positions[i]));
  const eps = size * 1e-5 + 1e-9;
  const blocked = (from: Vec3): boolean => {
    for (let t = 0; t + 2 < all.length; t += 3) {
      const a = vertex(all[t]);
      const e1 = sub(vertex(all[t + 1]), a);
      const e2 = sub(vertex(all[t + 2]), a);
      const p = cross(dir, e2);
      const det = dot(e1, p);
      if (Math.abs(det) < 1e-12) continue;
      const s = sub(from, a);
      const u = dot(s, p) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1);
      const v = dot(dir, q) / det;
      if (v < 0 || u + v > 1) continue;
      if (dot(e2, q) / det > eps) return true;
    }
    return false;
  };
  return { dir, blocked };
}
