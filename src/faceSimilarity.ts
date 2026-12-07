/**
 * Pure face-selection helpers for grow face selection across tangent
 * faces, and pick similar faces:
 *  - `growFaceIds`: BFS over a face-adjacency graph keeping edges whose
 *    dihedral angle is `<= maxAngleDeg` (0° selects only the seed).
 *  - `findSimilarFaces`: matches B-rep faces of the same surface type and
 *    analytic parameters (cylinder/sphere radius, cone angle+radius, torus
 *    radii, plane normal+offset) within tolerance.
 */
import type { EntityFacts, SurfaceParams } from "./entityFacts";
import type { Vec3 } from "./editOps";

export interface FaceAdjacencyNeighbor {
  neighbor: string;
  angleDeg: number;
}

/**
 * BFS from `seedId` across `adjacency`, crossing only edges with
 * `angleDeg <= maxAngleDeg` (with `1e-6` float tolerance when `maxAngleDeg > 0`;
 * `maxAngleDeg <= 0` returns only `[seedId]` if present).
 */
export function growFaceIds(
  adjacency: ReadonlyMap<string, ReadonlyArray<FaceAdjacencyNeighbor>>,
  seedId: string,
  maxAngleDeg: number
): string[] {
  if (!adjacency.has(seedId)) return [];
  if (!Number.isFinite(maxAngleDeg) || maxAngleDeg <= 0) return [seedId];
  const limit = maxAngleDeg + 1e-6;
  const visited = new Set<string>([seedId]);
  const queue: string[] = [seedId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const edge of adjacency.get(cur) ?? []) {
      if (visited.has(edge.neighbor)) continue;
      if (edge.angleDeg <= limit) {
        visited.add(edge.neighbor);
        queue.push(edge.neighbor);
      }
    }
  }
  return [...visited].sort((a, b) => {
    const na = Number(a.replace(/^face-/, ""));
    const nb = Number(b.replace(/^face-/, ""));
    return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a.localeCompare(b);
  });
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function unit(v: Vec3): Vec3 | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-12 ? [v[0] / len, v[1] / len, v[2] / len] : null;
}

export function sameSurfaceParams(
  a: SurfaceParams,
  b: SurfaceParams,
  tol = 1e-3,
  angleTolDeg = 1
): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "cylinder":
      return b.kind === "cylinder" && Math.abs(a.radius - b.radius) <= tol;
    case "sphere":
      return b.kind === "sphere" && Math.abs(a.radius - b.radius) <= tol;
    case "cone":
      return (
        b.kind === "cone" &&
        Math.abs(a.refRadius - b.refRadius) <= tol &&
        Math.abs(a.semiAngleDeg - b.semiAngleDeg) <= angleTolDeg
      );
    case "torus":
      return (
        b.kind === "torus" &&
        Math.abs(a.majorRadius - b.majorRadius) <= tol &&
        Math.abs(a.minorRadius - b.minorRadius) <= tol
      );
    case "plane": {
      if (b.kind !== "plane") return false;
      const na = unit(a.normal);
      const nb = unit(b.normal);
      if (!na || !nb) return false;
      const cosTol = Math.cos((angleTolDeg * Math.PI) / 180) - 1e-9;
      if (dot(na, nb) < cosTol) return false;
      const offsetDiff = Math.abs(
        (b.origin[0] - a.origin[0]) * na[0] +
          (b.origin[1] - a.origin[1]) * na[1] +
          (b.origin[2] - a.origin[2]) * na[2]
      );
      return offsetDiff <= tol;
    }
  }
}

export interface FaceSurfaceEntry {
  id: string;
  surfaceParams?: SurfaceParams | null;
}

/**
 * Returns every face id in `faces` whose `surfaceParams` match `seedId`'s
 * `surfaceParams` within `tol` (model units) and `angleTolDeg`.
 */
export function findSimilarFaces(
  faces: readonly FaceSurfaceEntry[],
  seedId: string,
  tol = 1e-3,
  angleTolDeg = 1
): string[] {
  const seed = faces.find((f) => f.id === seedId);
  if (!seed?.surfaceParams) return seed ? [seed.id] : [];
  const out: string[] = [];
  for (const f of faces) {
    if (f.surfaceParams && sameSurfaceParams(seed.surfaceParams, f.surfaceParams, tol, angleTolDeg)) {
      out.push(f.id);
    }
  }
  return out;
}
