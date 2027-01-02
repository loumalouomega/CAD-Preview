/** Small closed bodies for the assembly tests. Not shipped: only tests import it. */
import type { Vec3 } from "./editOps";
import type { PlanUnit } from "./disassembly";

/** A body turned from a closed profile of (radius, height) points, counter-clockwise. */
export function turned(name: string, profile: Array<[number, number]>, at: Vec3 = [0, 0, 0], n = 48, turn = 0): PlanUnit {
  const p: number[] = [], idx: number[] = [], m = profile.length;
  for (let k = 0; k < n; k++) for (const [r, z] of profile) {
    const a = (2 * Math.PI * k) / n + turn;
    p.push(at[0] + r * Math.cos(a), at[1] + r * Math.sin(a), at[2] + z);
  }
  for (let k = 0; k < n; k++) for (let i = 0; i < m; i++) {
    const j = (i + 1) % m, next = (k + 1) % n, a = k * m + i, b = k * m + j, c = next * m + j, d = next * m + i;
    if (profile[i]![0] > 0) idx.push(a, d, c);
    if (profile[j]![0] > 0) idx.push(a, c, b);
  }
  return { id: name, name, positions: new Float32Array(p), indices: new Uint32Array(idx), hints: [[0, 0, 1]] };
}

/** A prism along X from a closed outline of (y, z) points, counter-clockwise, cut into convex pieces by the caller. */
export function prism(name: string, pieces: Array<Array<[number, number]>>, x0: number, x1: number, hints: Vec3[] = []): PlanUnit {
  const p: number[] = [], idx: number[] = [];
  for (const outline of pieces) {
    const first = p.length / 3, n = outline.length;
    for (const x of [x0, x1]) for (const [y, z] of outline) p.push(x, y, z);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(first + i, first + j, first + n + j, first + i, first + n + j, first + n + i); }
    for (let i = 2; i < n; i++) idx.push(first, first + i, first + i - 1, first + n, first + n + i - 1, first + n + i);
  }
  return { id: name, name, positions: new Float32Array(p), indices: new Uint32Array(idx), hints };
}

export const block = (name: string, min: Vec3, max: Vec3): PlanUnit =>
  prism(name, [[[min[1], min[2]], [max[1], min[2]], [max[1], max[2]], [min[1], max[2]]]], min[0], max[0]);
