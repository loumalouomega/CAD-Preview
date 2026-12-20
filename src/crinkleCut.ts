import type { Vec3 } from "./editOps";
import { cadCoreFor, freeQuietly, wasmOrFallback, type CadCoreModule, type WasmHandle } from "./cadCoreWasm";

/**
 * Crinkle-cut selection (roadmap "Looking inside a volume mesh"): the whole
 * tetrahedra a clipping plane crosses, as a deduplicated soup of their
 * boundary faces with a per-tet quality value per corner — the geometry the
 * viewer draws coloured by element quality while the cut plane moves.
 *
 * A tet is crossed when its four signed distances straddle the plane
 * (min <= 0 <= max). Faces are deduplicated across crossed neighbours by
 * sorted node-index triple. Measured at 381k tets: ~20 ms per full
 * recompute in Node (probe `gmsh-crinkle416.ts`) — live dragging is viable.
 */
export interface CrinkleSoup {
  /** Triangle soup positions (9 numbers per face). */
  soup: Float32Array;
  /** Per-corner quality values aligned with `soup` (tet minSICN, 0 when unknown). */
  values: Float32Array;
  crossed: number;
}

const FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 2, 3],
  [1, 2, 3],
];

export function crossedTetFaces(
  positions: Float32Array,
  tetIndices: Uint32Array,
  tetQualities: Float32Array | undefined,
  planePoint: Vec3,
  planeNormal: Vec3
): CrinkleSoup {
  const mod = cadCoreFor(Math.floor(tetIndices.length / 4));
  if (mod?.crossedTetFaces) {
    return wasmOrFallback(
      () => crossedTetFacesWasm(mod, positions, tetIndices, tetQualities, planePoint, planeNormal),
      () => crossedTetFacesTs(positions, tetIndices, tetQualities, planePoint, planeNormal)
    );
  }
  return crossedTetFacesTs(positions, tetIndices, tetQualities, planePoint, planeNormal);
}

type CrinkleHandle = WasmHandle & { soup(): Float32Array; values(): Float32Array; crossed(): number };

/** `crossedTetFaces` through `cad-core` (roadmap 6.5); identical soup, values and count. */
export function crossedTetFacesWasm(
  mod: CadCoreModule,
  positions: Float32Array,
  tetIndices: Uint32Array,
  tetQualities: Float32Array | undefined,
  planePoint: Vec3,
  planeNormal: Vec3
): CrinkleSoup {
  const hasQualities = tetQualities != null;
  const handle = mod.crossedTetFaces!(
    positions,
    tetIndices,
    tetQualities ?? new Float32Array(0),
    hasQualities,
    planePoint[0], planePoint[1], planePoint[2],
    planeNormal[0], planeNormal[1], planeNormal[2]
  ) as CrinkleHandle | undefined;
  if (!handle) return crossedTetFacesTs(positions, tetIndices, tetQualities, planePoint, planeNormal);
  try {
    return { soup: handle.soup(), values: handle.values(), crossed: handle.crossed() };
  } finally {
    freeQuietly(handle);
  }
}

/** The TypeScript crinkle soup builder: the oracle and the fallback for `crossedTetFacesWasm`. */
export function crossedTetFacesTs(
  positions: Float32Array,
  tetIndices: Uint32Array,
  tetQualities: Float32Array | undefined,
  planePoint: Vec3,
  planeNormal: Vec3
): CrinkleSoup {
  const soup: number[] = [];
  const values: number[] = [];
  const seen = new Set<string>();
  let crossed = 0;
  const tets = Math.floor(tetIndices.length / 4);
  for (let t = 0; t < tets; t++) {
    const base = t * 4;
    const nodes = [tetIndices[base], tetIndices[base + 1], tetIndices[base + 2], tetIndices[base + 3]];
    let mn = Infinity;
    let mx = -Infinity;
    for (const n of nodes) {
      const d =
        (positions[n * 3] - planePoint[0]) * planeNormal[0] +
        (positions[n * 3 + 1] - planePoint[1]) * planeNormal[1] +
        (positions[n * 3 + 2] - planePoint[2]) * planeNormal[2];
      if (d < mn) mn = d;
      if (d > mx) mx = d;
    }
    if (!(mn <= 0 && mx >= 0)) continue;
    crossed++;
    const q = tetQualities ? (tetQualities[t] ?? 0) : 0;
    for (const f of FACES) {
      const a = nodes[f[0]], b = nodes[f[1]], c = nodes[f[2]];
      const sortedKey = [a, b, c].sort((x, y) => x - y).join(",");
      if (seen.has(sortedKey)) continue;
      seen.add(sortedKey);
      for (const n of [a, b, c]) {
        soup.push(positions[n * 3], positions[n * 3 + 1], positions[n * 3 + 2]);
        values.push(q);
      }
    }
  }
  return { soup: Float32Array.from(soup), values: Float32Array.from(values), crossed };
}
