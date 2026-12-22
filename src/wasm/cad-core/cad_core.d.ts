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
