import { weldTriangleSoup, trianglesInRange } from "./meshComponents";
import { analyzeMeshTopology } from "./meshTopology";
import { cadCoreFor, freeQuietly, wasmOrFallback, type CadCoreModule, type WasmHandle } from "./cadCoreWasm";
import type { Vec3 } from "./editOps";

export interface MeshMassProperties {
  volume: number;
  area: number;
  volumeCentroid: Vec3;
  areaCentroid: Vec3;
  /** No boundary edges after position welding; not a validity verdict. */
  watertight: boolean;
}

/** Default weld epsilon of `weldTriangleSoup`; the reciprocal is computed once the way the TS wrapper does. */
const MASS_WELD_INV = 1 / 1e-5;
const NON_FINITE_ERROR = "Mesh contains non-finite coordinates";

type MassHandle = WasmHandle & {
  volume(): number;
  area(): number;
  volumeCentroid(): Float64Array;
  areaCentroid(): Float64Array;
  watertight(): boolean;
};

function readMass(handle: MassHandle): MeshMassProperties {
  return {
    volume: handle.volume(),
    area: handle.area(),
    volumeCentroid: Array.from(handle.volumeCentroid()) as Vec3,
    areaCentroid: Array.from(handle.areaCentroid()) as Vec3,
    watertight: handle.watertight(),
  };
}

/** Signed tetrahedra and surface centroids over world-space triangle soup.
 * Volume is meaningful only for a closed, consistently oriented boundary.
 * Empty geometry retains the webview's zero-property convention. */
export function triangleMassProperties(soup: ArrayLike<number>): MeshMassProperties {
  const mod = cadCoreFor(Math.floor(soup.length / 9));
  if (mod?.massPropertiesF32 && mod.massPropertiesF64) {
    return wasmOrFallback(() => triangleMassPropertiesWasm(mod, soup), () => triangleMassPropertiesTs(soup));
  }
  return triangleMassPropertiesTs(soup);
}

/** `triangleMassProperties` through `cad-core` (roadmap 6.5); identical properties. */
export function triangleMassPropertiesWasm(mod: CadCoreModule, soup: ArrayLike<number>): MeshMassProperties {
  let handle: MassHandle | undefined;
  if (soup instanceof Float32Array) handle = mod.massPropertiesF32!(soup, MASS_WELD_INV) as MassHandle | undefined;
  else if (soup instanceof Float64Array) handle = mod.massPropertiesF64!(soup, MASS_WELD_INV) as MassHandle | undefined;
  else handle = mod.massPropertiesF64!(Float64Array.from(soup), MASS_WELD_INV) as MassHandle | undefined;
  if (!handle) throw new Error(NON_FINITE_ERROR);
  try {
    return readMass(handle);
  } finally {
    freeQuietly(handle);
  }
}

/** The TypeScript integration: the oracle and the fallback for `triangleMassPropertiesWasm`. */
export function triangleMassPropertiesTs(soup: ArrayLike<number>): MeshMassProperties {
  let volumeSum = 0, area = 0;
  const vc: Vec3 = [0, 0, 0], ac: Vec3 = [0, 0, 0];
  for (let i = 0; i + 8 < soup.length; i += 9) {
    const a = [soup[i], soup[i+1], soup[i+2]];
    const b = [soup[i+3], soup[i+4], soup[i+5]];
    const c = [soup[i+6], soup[i+7], soup[i+8]];
    if (![...a, ...b, ...c].every(Number.isFinite)) throw new Error(NON_FINITE_ERROR);
    const v = (a[0]*(b[1]*c[2]-b[2]*c[1]) + a[1]*(b[2]*c[0]-b[0]*c[2]) + a[2]*(b[0]*c[1]-b[1]*c[0])) / 6;
    const ab = b.map((n, k) => n-a[k]), ad = c.map((n, k) => n-a[k]);
    const ar = Math.hypot(ab[1]*ad[2]-ab[2]*ad[1], ab[2]*ad[0]-ab[0]*ad[2], ab[0]*ad[1]-ab[1]*ad[0]) / 2;
    volumeSum += v;
    area += ar;
    for (let k = 0; k < 3; k++) {
      vc[k] += v * (a[k]+b[k]+c[k]) / 4;
      ac[k] += ar * (a[k]+b[k]+c[k]) / 3;
    }
  }
  const areaCentroid = ac.map(n => area > 0 ? n / area : 0) as Vec3;
  const volumeCentroid = Math.abs(volumeSum) > 1e-12 ? vc.map(n => n / volumeSum) as Vec3 : areaCentroid;
  const mesh = weldTriangleSoup(Float32Array.from(soup));
  const triangles = Array.from({length: mesh.indices.length / 3}, (_, i) => i);
  const watertight = analyzeMeshTopology(mesh.positions, mesh.indices, triangles).freeEdgeCount === 0;
  return { volume: Math.abs(volumeSum), area, volumeCentroid, areaCentroid, watertight };
}

/** Mass properties of an indexed mesh subset (`triangles` undefined = every triangle, `[]` = none). */
export function indexedTriangleMassProperties(positions: Float32Array, indices: Uint32Array, triangles: number[] | undefined): MeshMassProperties {
  const count = triangles ? triangles.length : Math.floor(indices.length / 3);
  const mod = cadCoreFor(count);
  if (mod?.massPropertiesIndexed && (triangles === undefined || trianglesInRange(indices, triangles))) {
    return wasmOrFallback(
      () => indexedTriangleMassPropertiesWasm(mod, positions, indices, triangles),
      () => indexedTriangleMassPropertiesTs(positions, indices, triangles)
    );
  }
  return indexedTriangleMassPropertiesTs(positions, indices, triangles);
}

/** `indexedTriangleMassProperties` through `cad-core` (roadmap 6.5); identical properties. */
export function indexedTriangleMassPropertiesWasm(
  mod: CadCoreModule,
  positions: Float32Array,
  indices: Uint32Array,
  triangles: number[] | undefined
): MeshMassProperties {
  const handle = mod.massPropertiesIndexed!(positions, indices, triangles ?? [], triangles === undefined, MASS_WELD_INV) as MassHandle | undefined;
  if (!handle) return indexedTriangleMassPropertiesTs(positions, indices, triangles);
  try {
    return readMass(handle);
  } finally {
    freeQuietly(handle);
  }
}

/** The TypeScript indexed path: gather the same soup and integrate it. */
export function indexedTriangleMassPropertiesTs(positions: Float32Array, indices: Uint32Array, triangles: number[] | undefined): MeshMassProperties {
  const list = triangles ?? Array.from({ length: Math.floor(indices.length / 3) }, (_, i) => i);
  const soup: number[] = [];
  for (const t of list) for (let c = 0; c < 3; c++) {
    const i = indices[t * 3 + c] * 3;
    soup.push(positions[i], positions[i + 1], positions[i + 2]);
  }
  return triangleMassPropertiesTs(soup);
}
