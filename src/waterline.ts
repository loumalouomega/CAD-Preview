/**
 * Where a body floats upright: the horizontal plane below which the enclosed
 * volume equals the displaced volume. Pure, over a closed welded triangle mesh
 * (millimetres). Tilt and stability are not considered.
 *
 * The volume under the plane is the sum of signed tetrahedra from a point on
 * the plane to the parts of the triangles below it: the missing cap lies in a
 * plane through that point, so it contributes nothing and is never built.
 */
import type { WeldedMesh } from "./meshComponents";

export type UpAxis = "x" | "y" | "z";
type Point = [number, number, number];

export interface Submerged {
  volume: number;
  /** Centroid of the volume below the plane; absent when there is none. */
  centroid?: Point;
}

/** The volume of `mesh` below the plane `axis = height`, and its centroid. */
export function volumeBelow(mesh: WeldedMesh, axis: UpAxis, height: number): Submerged {
  const up = "xyz".indexOf(axis);
  const P = mesh.positions;
  const apex: Point = [0, 0, 0];
  apex[up] = height;
  let volume = 0;
  const moment: Point = [0, 0, 0];
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const corners: Point[] = [0, 1, 2].map((k) => {
      const i = mesh.indices[t + k] * 3;
      return [P[i], P[i + 1], P[i + 2]];
    });
    // Clip the triangle to the half-space below the plane.
    const kept: Point[] = [];
    for (let k = 0; k < 3; k++) {
      const a = corners[k];
      const b = corners[(k + 1) % 3];
      const da = a[up] - height;
      const db = b[up] - height;
      if (da <= 0) kept.push(a);
      if (da < 0 !== db < 0 && da !== db && da !== 0 && db !== 0) {
        const s = da / (da - db);
        kept.push([a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2])]);
      }
    }
    for (let k = 1; k + 1 < kept.length; k++) {
      const [a, b, c] = [kept[0], kept[k], kept[k + 1]].map((p) => [p[0] - apex[0], p[1] - apex[1], p[2] - apex[2]]);
      const v =
        (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      volume += v;
      for (let d = 0; d < 3; d++) moment[d] += (v * (a[d] + b[d] + c[d])) / 4;
    }
  }
  if (!(Math.abs(volume) > 0)) return { volume: 0 };
  return { volume, centroid: [apex[0] + moment[0] / volume, apex[1] + moment[1] / volume, apex[2] + moment[2] / volume] };
}

/** Signed volume of each connected piece; a negative one is the wall of an inner void. */
export function shellVolumes(mesh: WeldedMesh): number[] {
  const parent = new Int32Array(mesh.positions.length / 3).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = find(mesh.indices[t]);
    parent[find(mesh.indices[t + 1])] = a;
    parent[find(mesh.indices[t + 2])] = a;
  }
  const volumes = new Map<number, number>();
  const P = mesh.positions;
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const [i, j, k] = [mesh.indices[t] * 3, mesh.indices[t + 1] * 3, mesh.indices[t + 2] * 3];
    const v =
      (P[i] * (P[j + 1] * P[k + 2] - P[j + 2] * P[k + 1]) -
        P[i + 1] * (P[j] * P[k + 2] - P[j + 2] * P[k]) +
        P[i + 2] * (P[j] * P[k + 1] - P[j + 1] * P[k])) /
      6;
    const root = find(mesh.indices[t]);
    volumes.set(root, (volumes.get(root) ?? 0) + v);
  }
  return [...volumes.values()];
}

export interface FloatResult {
  floats: boolean;
  /** Volume of the body itself, mm³. */
  bodyVolume: number;
  /** Volume of water the weight needs, mm³. */
  requiredVolume: number;
  /** When it sinks: how much more volume it would need, mm³. */
  missingVolume?: number;
  /** Depth of the lowest point below the waterline, mm. */
  draught?: number;
  /** Height of the waterline along the up axis, model coordinates. */
  waterlineHeight?: number;
  displacedVolume?: number;
  centreOfBuoyancy?: Point;
}

/** Bisects for the waterline. `requiredVolume` must be positive. */
export function findWaterline(mesh: WeldedMesh, axis: UpAxis, requiredVolume: number): FloatResult {
  if (!(requiredVolume > 0) || !Number.isFinite(requiredVolume)) throw new Error("The weight must be a positive number.");
  const up = "xyz".indexOf(axis);
  let low = Infinity;
  let high = -Infinity;
  for (let i = up; i < mesh.positions.length; i += 3) {
    low = Math.min(low, mesh.positions[i]);
    high = Math.max(high, mesh.positions[i]);
  }
  const bodyVolume = volumeBelow(mesh, axis, high).volume;
  if (requiredVolume > bodyVolume) return { floats: false, bodyVolume, requiredVolume, missingVolume: requiredVolume - bodyVolume };
  let [a, b] = [low, high];
  for (let i = 0; i < 60 && b - a > 1e-9 * Math.max(1, high - low); i++) {
    const middle = (a + b) / 2;
    if (volumeBelow(mesh, axis, middle).volume < requiredVolume) a = middle;
    else b = middle;
  }
  const height = (a + b) / 2;
  const under = volumeBelow(mesh, axis, height);
  return {
    floats: true,
    bodyVolume,
    requiredVolume,
    draught: height - low,
    waterlineHeight: height,
    displacedVolume: under.volume,
    centreOfBuoyancy: under.centroid,
  };
}
