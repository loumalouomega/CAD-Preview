/* tslint:disable */
/* eslint-disable */

/**
 * `connectedComponents(indices)`, flattened.
 */
export class WasmComponents {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    offsets(): Uint32Array;
    order(): Uint32Array;
}

/**
 * `buildTriangleGrid3D` held on the wasm side for batched `nearestOnGrid`.
 */
export class WasmTriangleGrid {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Distances from each xyz triple in `points` (Infinity for an empty grid).
     */
    nearestDistances(points: Float64Array | number[]): Float64Array;
    constructor(positions: Float64Array | number[], indices: Uint32Array | number[], max_cells: number);
    triangleCount(): number;
}

/**
 * `weldTriangleSoup(soup, epsilon)`; `inv` is the caller's `1 / epsilon`.
 */
export class WasmWelded {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    indices(): Uint32Array;
    positions(): Float32Array;
}

export function connectedComponents(indices: Uint32Array | number[]): WasmComponents;

/**
 * `[free, manifold, nonManifold]` edge counts of `analyzeMeshTopology`.
 */
export function edgeCensus(indices: Uint32Array | number[], triangles: Uint32Array | number[]): Uint32Array;

/**
 * ASCII branch of `parseStl`: 9 floats per triangle, in file order.
 */
export function parseStlAscii(bytes: Uint8Array | number[]): Float32Array;

export function weldSoup(soup: Float32Array | number[], inv: number): WasmWelded;
