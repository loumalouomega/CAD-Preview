/* tslint:disable */
/* eslint-disable */

/**
 * `clipTrianglesToPlane` result (`src/drawingSection.ts`).
 */
export class WasmClippedMesh {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    crossed(): boolean;
    cutSegments(): Float64Array;
    indices(): Uint32Array;
    positions(): Float32Array;
    triangleFace(): Uint32Array;
}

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
 * `crossedTetFaces` result (`src/crinkleCut.ts`).
 */
export class WasmCrinkleSoup {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    crossed(): number;
    soup(): Float32Array;
    values(): Float32Array;
}

/**
 * `planFacetMerge` result (`src/meshFacetMerge.ts`), flattened with offsets.
 */
export class WasmFacetMergePlan {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    mergedHoleCounts(): Uint32Array;
    mergedHoleLoopOffsets(): Uint32Array;
    mergedHoles(): Uint32Array;
    mergedNormals(): Float64Array;
    mergedOuterOffsets(): Uint32Array;
    mergedOuter(): Uint32Array;
    mergedTriangleOffsets(): Uint32Array;
    mergedTriangles(): Uint32Array;
    rejected(): number;
    singles(): Uint32Array;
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
 * `hiddenLineDrawing` result (`hiddenLineRemoval.ts`): flat `x0 y0 x1 y1` runs.
 */
export class WasmHiddenLines {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * `[feature edges, interior edges, crease edges, skipped triangles]`.
     */
    counts(): Uint32Array;
    hidden(): Float64Array;
    visible(): Float64Array;
}

/**
 * `triangleMassProperties` result (`src/triangleMassProperties.ts`).
 */
export class WasmMassProps {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    areaCentroid(): Float64Array;
    area(): number;
    volumeCentroid(): Float64Array;
    volume(): number;
    watertight(): boolean;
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
 * `buildTriangleGrid` held on the wasm side for `castRay` (`src/triangleRay.ts`).
 */
export class WasmRayGrid {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Distance along the ray to the nearest triangle, or NaN for a miss.
     */
    castRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number;
    cell(): Float64Array;
    dims(): Int32Array;
    min(): Float64Array;
    constructor(positions: Float32Array | number[], indices: Uint32Array | number[]);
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
 * `sampleSurface` result (`src/meshDeviation.ts`): flat xyz points and triangle ids.
 */
export class WasmSamples {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    points(): Float64Array;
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

/**
 * `clipTrianglesToPlane`; undefined when the plane normal normalises to zero.
 */
export function clipTrianglesToPlane(positions: Float32Array | number[], indices: Uint32Array | number[], triangle_face: Uint32Array | number[], has_face: boolean, ox: number, oy: number, oz: number, nx: number, ny: number, nz: number, flip: boolean): WasmClippedMesh | undefined;

export function connectedComponents(indices: Uint32Array | number[]): WasmComponents;

/**
 * `coplanarFacets` (`draftAnalysis.ts`): facet id per triangle, -1 where `valid` is 0.
 */
export function coplanarFacets(indices: Uint32Array | number[], normals: Float64Array | number[], valid: Uint8Array | number[], cos_tol: number): Int32Array;

/**
 * `crossedTetFaces`; undefined when a tet references a vertex outside `positions`.
 */
export function crossedTetFaces(positions: Float32Array | number[], tet_indices: Uint32Array | number[], tet_qualities: Float32Array | number[], has_qualities: boolean, px: number, py: number, pz: number, nx: number, ny: number, nz: number): WasmCrinkleSoup | undefined;

export function growRegion(indices: Uint32Array | number[], normals: Float32Array | number[], seed: number, cos_tol: number, max_triangles: number): WasmRegion;

/**
 * `hiddenLineDrawing`; `basis` is right, up, forward (nine numbers). Draws only
 * slice `part` of `parts` of the feature edges; the counts cover all of them.
 */
export function hiddenLineDrawing(positions: Float32Array | number[], indices: Uint32Array | number[], triangle_face: Uint32Array | number[], has_face: boolean, basis: Float64Array | number[], crease_cos: number, tangent_cos: number, depth_epsilon: number | null | undefined, part: number, parts: number): WasmHiddenLines;

/**
 * `triangleMassProperties` over a `Float32Array` soup; undefined for non-finite coordinates.
 */
export function massPropertiesF32(soup: Float32Array | number[], inv: number): WasmMassProps | undefined;

/**
 * `triangleMassProperties` over a `Float64Array`/plain array soup; undefined for non-finite coordinates.
 */
export function massPropertiesF64(soup: Float64Array | number[], inv: number): WasmMassProps | undefined;

/**
 * `triangleMassProperties` over indexed triangles (`all` = every triangle, otherwise the list);
 * undefined for a malformed index or non-finite coordinate.
 */
export function massPropertiesIndexed(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[], all: boolean, inv: number): WasmMassProps | undefined;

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

/**
 * `planFacetMerge` (`src/meshFacetMerge.ts`); undefined for malformed ids.
 */
export function planFacetMerge(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[], cos_tol: number, planarity_tolerance: number): WasmFacetMergePlan | undefined;

/**
 * `sampleSurface` over Float32 positions; undefined when an index is out of range.
 */
export function sampleSurfaceF32(positions: Float32Array | number[], indices: Uint32Array | number[], count: number, a1: number, a2: number): WasmSamples | undefined;

/**
 * `sampleSurface` over Float64 positions; undefined when an index is out of range.
 */
export function sampleSurfaceF64(positions: Float64Array | number[], indices: Uint32Array | number[], count: number, a1: number, a2: number): WasmSamples | undefined;

/**
 * `scaleStlBytes` over parseStl's flat triangle soup (`src/stlParser.ts`).
 */
export function scaleStlBytes(soup: Float32Array | number[], factor: number): Uint8Array;

export function segmentFacets(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[], cos_tol: number): WasmGroups;

/**
 * `silhouetteEdges` (`silhouetteEdges.ts`): flat `[a, b, a, b, ...]`.
 */
export function silhouetteEdges(positions: Float32Array | number[], indices: Uint32Array | number[], dx: number, dy: number, dz: number): Uint32Array;

/**
 * `[free, manifold, nonManifold, degenerate]` counts of `analyzeMeshTopology`.
 */
export function topologyCounts(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[]): Uint32Array;

/**
 * `areaOfTriangles`.
 */
export function triangleArea(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[]): number;

/**
 * `boundsOfTriangles`: `[minX, minY, minZ, maxX, maxY, maxZ]`, empty for no triangles.
 */
export function triangleBounds(positions: Float32Array | number[], indices: Uint32Array | number[], triangles: Uint32Array | number[]): Float64Array;

export function weldSoup(soup: Float32Array | number[], inv: number): WasmWelded;

/**
 * `weldedMeshToStlBytes` (`src/meshComponents.ts`); undefined for an out-of-range vertex id.
 */
export function weldedMeshToStlBytes(positions: Float32Array | number[], indices: Uint32Array | number[]): Uint8Array | undefined;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmclippedmesh_free: (a: number, b: number) => void;
    readonly __wbg_wasmcomponents_free: (a: number, b: number) => void;
    readonly __wbg_wasmcrinklesoup_free: (a: number, b: number) => void;
    readonly __wbg_wasmfacetmergeplan_free: (a: number, b: number) => void;
    readonly __wbg_wasmgroups_free: (a: number, b: number) => void;
    readonly __wbg_wasmhiddenlines_free: (a: number, b: number) => void;
    readonly __wbg_wasmmassprops_free: (a: number, b: number) => void;
    readonly __wbg_wasmparsedmesh_free: (a: number, b: number) => void;
    readonly __wbg_wasmraygrid_free: (a: number, b: number) => void;
    readonly __wbg_wasmregion_free: (a: number, b: number) => void;
    readonly __wbg_wasmsamples_free: (a: number, b: number) => void;
    readonly __wbg_wasmtrianglegrid_free: (a: number, b: number) => void;
    readonly __wbg_wasmwelded_free: (a: number, b: number) => void;
    readonly canonFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly clipTrianglesToPlane: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => number;
    readonly connectedComponents: (a: number, b: number) => number;
    readonly coplanarFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly crossedTetFaces: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => number;
    readonly growRegion: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly hiddenLineDrawing: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => number;
    readonly massPropertiesF32: (a: number, b: number, c: number) => number;
    readonly massPropertiesF64: (a: number, b: number, c: number) => number;
    readonly massPropertiesIndexed: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly parseObjBytes: (a: number, b: number) => number;
    readonly parsePlyBody: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly parseStlAscii: (a: number, b: number) => [number, number];
    readonly planFacetMerge: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly sampleSurfaceF32: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly sampleSurfaceF64: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly scaleStlBytes: (a: number, b: number, c: number) => [number, number];
    readonly segmentFacets: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly silhouetteEdges: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly topologyCounts: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly triangleArea: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly triangleBounds: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly wasmclippedmesh_crossed: (a: number) => number;
    readonly wasmclippedmesh_cutSegments: (a: number) => [number, number];
    readonly wasmclippedmesh_indices: (a: number) => [number, number];
    readonly wasmclippedmesh_positions: (a: number) => [number, number];
    readonly wasmclippedmesh_triangleFace: (a: number) => [number, number];
    readonly wasmcomponents_offsets: (a: number) => [number, number];
    readonly wasmcomponents_order: (a: number) => [number, number];
    readonly wasmcrinklesoup_crossed: (a: number) => number;
    readonly wasmcrinklesoup_soup: (a: number) => [number, number];
    readonly wasmcrinklesoup_values: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedHoleCounts: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedHoleLoopOffsets: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedHoles: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedNormals: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedOuter: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedOuterOffsets: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedTriangleOffsets: (a: number) => [number, number];
    readonly wasmfacetmergeplan_mergedTriangles: (a: number) => [number, number];
    readonly wasmfacetmergeplan_rejected: (a: number) => number;
    readonly wasmfacetmergeplan_singles: (a: number) => [number, number];
    readonly wasmgroups_offsets: (a: number) => [number, number];
    readonly wasmgroups_order: (a: number) => [number, number];
    readonly wasmhiddenlines_counts: (a: number) => [number, number];
    readonly wasmhiddenlines_hidden: (a: number) => [number, number];
    readonly wasmhiddenlines_visible: (a: number) => [number, number];
    readonly wasmmassprops_area: (a: number) => number;
    readonly wasmmassprops_areaCentroid: (a: number) => [number, number];
    readonly wasmmassprops_volume: (a: number) => number;
    readonly wasmmassprops_volumeCentroid: (a: number) => [number, number];
    readonly wasmmassprops_watertight: (a: number) => number;
    readonly wasmparsedmesh_indices: (a: number) => [number, number];
    readonly wasmparsedmesh_positions: (a: number) => [number, number];
    readonly wasmraygrid_castRay: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly wasmraygrid_cell: (a: number) => [number, number];
    readonly wasmraygrid_dims: (a: number) => [number, number];
    readonly wasmraygrid_min: (a: number) => [number, number];
    readonly wasmraygrid_new: (a: number, b: number, c: number, d: number) => number;
    readonly wasmregion_capped: (a: number) => number;
    readonly wasmregion_triangles: (a: number) => [number, number];
    readonly wasmsamples_points: (a: number) => [number, number];
    readonly wasmsamples_triangles: (a: number) => [number, number];
    readonly wasmtrianglegrid_nearestDistances: (a: number, b: number, c: number) => [number, number];
    readonly wasmtrianglegrid_new: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly wasmtrianglegrid_triangleCount: (a: number) => number;
    readonly wasmwelded_indices: (a: number) => [number, number];
    readonly wasmwelded_positions: (a: number) => [number, number];
    readonly weldSoup: (a: number, b: number, c: number) => number;
    readonly weldedMeshToStlBytes: (a: number, b: number, c: number, d: number) => [number, number];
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
