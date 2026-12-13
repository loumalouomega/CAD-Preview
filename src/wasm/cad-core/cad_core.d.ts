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
 * `segmentFacets` (`meshFacetMerge.ts`), groups flattened with offsets.
 */
export class WasmGroups {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    offsets(): Uint32Array;
    order(): Uint32Array;
}

/**
 * A parsed mesh (`parseObj` / `parsePly`): float32 positions and uint32 triangle indices.
 */
export class WasmParsedMesh {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    indices(): Uint32Array;
    positions(): Float32Array;
}

/**
 * `growRegion` (`meshRegionGrow.ts`).
 */
export class WasmRegion {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    capped(): boolean;
    triangles(): Uint32Array;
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

/**
 * The webview's `segmentCoplanarFacets`; `region` is empty when the caller has no `triangleRegion`.
 */
export function canonFacets(pos: Float64Array | number[], corners: Uint32Array | number[], eps: number, cos_tol: number, region: Float64Array | number[]): Int32Array;

export function connectedComponents(indices: Uint32Array | number[]): WasmComponents;

/**
 * `coplanarFacets` (`draftAnalysis.ts`): facet id per triangle, -1 where `valid` is 0.
 */
export function coplanarFacets(indices: Uint32Array | number[], normals: Float64Array | number[], valid: Uint8Array | number[], cos_tol: number): Int32Array;

/**
 * `[free, manifold, nonManifold]` edge counts of `analyzeMeshTopology`.
 */
export function edgeCensus(indices: Uint32Array | number[], triangles: Uint32Array | number[]): Uint32Array;

export function growRegion(indices: Uint32Array | number[], normals: Float32Array | number[], seed: number, cos_tol: number, max_triangles: number): WasmRegion;

/**
 * `parseObj`; undefined when the input needs the TypeScript parser.
 */
export function parseObjBytes(bytes: Uint8Array | number[]): WasmParsedMesh | undefined;

/**
 * `parsePly` body; `format` is 0 ascii, 1 little endian, 2 big endian. Undefined means "use the TypeScript parser".
 */
export function parsePlyBody(bytes: Uint8Array | number[], body_start: number, format: number, layout: Int32Array | number[], counts: Float64Array | number[]): WasmParsedMesh | undefined;

/**
 * ASCII branch of `parseStl`: 9 floats per triangle, in file order.
 */
export function parseStlAscii(bytes: Uint8Array | number[]): Float32Array;

export function segmentFacets(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[], cos_tol: number): WasmGroups;

/**
 * `silhouetteEdges` (`silhouetteEdges.ts`): flat `[a, b, a, b, ...]`.
 */
export function silhouetteEdges(positions: Float32Array | number[], indices: Uint32Array | number[], dx: number, dy: number, dz: number): Uint32Array;

export function weldSoup(soup: Float32Array | number[], inv: number): WasmWelded;
