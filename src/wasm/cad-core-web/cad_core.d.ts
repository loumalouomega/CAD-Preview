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

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmcomponents_free: (a: number, b: number) => void;
    readonly __wbg_wasmgroups_free: (a: number, b: number) => void;
    readonly __wbg_wasmparsedmesh_free: (a: number, b: number) => void;
    readonly __wbg_wasmregion_free: (a: number, b: number) => void;
    readonly __wbg_wasmtrianglegrid_free: (a: number, b: number) => void;
    readonly __wbg_wasmwelded_free: (a: number, b: number) => void;
    readonly canonFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly connectedComponents: (a: number, b: number) => number;
    readonly coplanarFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly edgeCensus: (a: number, b: number, c: number, d: number) => [number, number];
    readonly growRegion: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly parseObjBytes: (a: number, b: number) => number;
    readonly parsePlyBody: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly parseStlAscii: (a: number, b: number) => [number, number];
    readonly segmentFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly silhouetteEdges: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly wasmcomponents_offsets: (a: number) => [number, number];
    readonly wasmcomponents_order: (a: number) => [number, number];
    readonly wasmgroups_offsets: (a: number) => [number, number];
    readonly wasmgroups_order: (a: number) => [number, number];
    readonly wasmparsedmesh_indices: (a: number) => [number, number];
    readonly wasmparsedmesh_positions: (a: number) => [number, number];
    readonly wasmregion_capped: (a: number) => number;
    readonly wasmregion_triangles: (a: number) => [number, number];
    readonly wasmtrianglegrid_nearestDistances: (a: number, b: number, c: number) => [number, number];
    readonly wasmtrianglegrid_new: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly wasmtrianglegrid_triangleCount: (a: number) => number;
    readonly wasmwelded_indices: (a: number) => [number, number];
    readonly wasmwelded_positions: (a: number) => [number, number];
    readonly weldSoup: (a: number, b: number, c: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
