/* @ts-self-types="./cad_core.d.ts" */

/**
 * `clipTrianglesToPlane` result (`src/drawingSection.ts`).
 */
export class WasmClippedMesh {
    static __wrap(ptr) {
        const obj = Object.create(WasmClippedMesh.prototype);
        obj.__wbg_ptr = ptr;
        WasmClippedMeshFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmClippedMeshFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmclippedmesh_free(ptr, 0);
    }
    /**
     * @returns {boolean}
     */
    crossed() {
        const ret = wasm.wasmclippedmesh_crossed(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {Float64Array}
     */
    cutSegments() {
        const ret = wasm.wasmclippedmesh_cutSegments(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    indices() {
        const ret = wasm.wasmclippedmesh_indices(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float32Array}
     */
    positions() {
        const ret = wasm.wasmclippedmesh_positions(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    triangleFace() {
        const ret = wasm.wasmclippedmesh_triangleFace(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmClippedMesh.prototype[Symbol.dispose] = WasmClippedMesh.prototype.free;

/**
 * `connectedComponents(indices)`, flattened.
 */
export class WasmComponents {
    static __wrap(ptr) {
        const obj = Object.create(WasmComponents.prototype);
        obj.__wbg_ptr = ptr;
        WasmComponentsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmComponentsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmcomponents_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    offsets() {
        const ret = wasm.wasmcomponents_offsets(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    order() {
        const ret = wasm.wasmcomponents_order(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmComponents.prototype[Symbol.dispose] = WasmComponents.prototype.free;

/**
 * `crossedTetFaces` result (`src/crinkleCut.ts`).
 */
export class WasmCrinkleSoup {
    static __wrap(ptr) {
        const obj = Object.create(WasmCrinkleSoup.prototype);
        obj.__wbg_ptr = ptr;
        WasmCrinkleSoupFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmCrinkleSoupFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmcrinklesoup_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    crossed() {
        const ret = wasm.wasmcrinklesoup_crossed(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {Float32Array}
     */
    soup() {
        const ret = wasm.wasmcrinklesoup_soup(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float32Array}
     */
    values() {
        const ret = wasm.wasmcrinklesoup_values(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmCrinkleSoup.prototype[Symbol.dispose] = WasmCrinkleSoup.prototype.free;

/**
 * `planFacetMerge` result (`src/meshFacetMerge.ts`), flattened with offsets.
 */
export class WasmFacetMergePlan {
    static __wrap(ptr) {
        const obj = Object.create(WasmFacetMergePlan.prototype);
        obj.__wbg_ptr = ptr;
        WasmFacetMergePlanFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmFacetMergePlanFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmfacetmergeplan_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    mergedHoleCounts() {
        const ret = wasm.wasmfacetmergeplan_mergedHoleCounts(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedHoleLoopOffsets() {
        const ret = wasm.wasmfacetmergeplan_mergedHoleLoopOffsets(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedHoles() {
        const ret = wasm.wasmfacetmergeplan_mergedHoles(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float64Array}
     */
    mergedNormals() {
        const ret = wasm.wasmfacetmergeplan_mergedNormals(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedOuterOffsets() {
        const ret = wasm.wasmfacetmergeplan_mergedOuterOffsets(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedOuter() {
        const ret = wasm.wasmfacetmergeplan_mergedOuter(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedTriangleOffsets() {
        const ret = wasm.wasmfacetmergeplan_mergedTriangleOffsets(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    mergedTriangles() {
        const ret = wasm.wasmfacetmergeplan_mergedTriangles(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {number}
     */
    rejected() {
        const ret = wasm.wasmfacetmergeplan_rejected(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {Uint32Array}
     */
    singles() {
        const ret = wasm.wasmfacetmergeplan_singles(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmFacetMergePlan.prototype[Symbol.dispose] = WasmFacetMergePlan.prototype.free;

/**
 * `segmentFacets` (`meshFacetMerge.ts`), groups flattened with offsets.
 */
export class WasmGroups {
    static __wrap(ptr) {
        const obj = Object.create(WasmGroups.prototype);
        obj.__wbg_ptr = ptr;
        WasmGroupsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmGroupsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmgroups_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    offsets() {
        const ret = wasm.wasmgroups_offsets(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    order() {
        const ret = wasm.wasmgroups_order(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmGroups.prototype[Symbol.dispose] = WasmGroups.prototype.free;

/**
 * `hiddenLineDrawing` result (`hiddenLineRemoval.ts`): flat `x0 y0 x1 y1` runs.
 */
export class WasmHiddenLines {
    static __wrap(ptr) {
        const obj = Object.create(WasmHiddenLines.prototype);
        obj.__wbg_ptr = ptr;
        WasmHiddenLinesFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmHiddenLinesFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmhiddenlines_free(ptr, 0);
    }
    /**
     * `[feature edges, interior edges, crease edges, skipped triangles]`.
     * @returns {Uint32Array}
     */
    counts() {
        const ret = wasm.wasmhiddenlines_counts(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float64Array}
     */
    hidden() {
        const ret = wasm.wasmhiddenlines_hidden(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {Float64Array}
     */
    visible() {
        const ret = wasm.wasmhiddenlines_visible(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
}
if (Symbol.dispose) WasmHiddenLines.prototype[Symbol.dispose] = WasmHiddenLines.prototype.free;

/**
 * `triangleMassProperties` result (`src/triangleMassProperties.ts`).
 */
export class WasmMassProps {
    static __wrap(ptr) {
        const obj = Object.create(WasmMassProps.prototype);
        obj.__wbg_ptr = ptr;
        WasmMassPropsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmMassPropsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmmassprops_free(ptr, 0);
    }
    /**
     * @returns {Float64Array}
     */
    areaCentroid() {
        const ret = wasm.wasmmassprops_areaCentroid(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {number}
     */
    area() {
        const ret = wasm.wasmmassprops_area(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {Float64Array}
     */
    volumeCentroid() {
        const ret = wasm.wasmmassprops_volumeCentroid(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {number}
     */
    volume() {
        const ret = wasm.wasmmassprops_volume(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {boolean}
     */
    watertight() {
        const ret = wasm.wasmmassprops_watertight(this.__wbg_ptr);
        return ret !== 0;
    }
}
if (Symbol.dispose) WasmMassProps.prototype[Symbol.dispose] = WasmMassProps.prototype.free;

/**
 * A parsed mesh (`parseObj` / `parsePly`): float32 positions and uint32 triangle indices.
 */
export class WasmParsedMesh {
    static __wrap(ptr) {
        const obj = Object.create(WasmParsedMesh.prototype);
        obj.__wbg_ptr = ptr;
        WasmParsedMeshFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmParsedMeshFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmparsedmesh_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    indices() {
        const ret = wasm.wasmparsedmesh_indices(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float32Array}
     */
    positions() {
        const ret = wasm.wasmparsedmesh_positions(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmParsedMesh.prototype[Symbol.dispose] = WasmParsedMesh.prototype.free;

/**
 * `buildTriangleGrid` held on the wasm side for `castRay` (`src/triangleRay.ts`).
 */
export class WasmRayGrid {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmRayGridFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmraygrid_free(ptr, 0);
    }
    /**
     * Distance along the ray to the nearest triangle, or NaN for a miss.
     * @param {number} ox
     * @param {number} oy
     * @param {number} oz
     * @param {number} dx
     * @param {number} dy
     * @param {number} dz
     * @returns {number}
     */
    castRay(ox, oy, oz, dx, dy, dz) {
        const ret = wasm.wasmraygrid_castRay(this.__wbg_ptr, ox, oy, oz, dx, dy, dz);
        return ret;
    }
    /**
     * @returns {Float64Array}
     */
    cell() {
        const ret = wasm.wasmraygrid_cell(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {Int32Array}
     */
    dims() {
        const ret = wasm.wasmraygrid_dims(this.__wbg_ptr);
        var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float64Array}
     */
    min() {
        const ret = wasm.wasmraygrid_min(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @param {Float32Array | number[]} positions
     * @param {Uint32Array | number[]} indices
     */
    constructor(positions, indices) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
            throw e;
        }
        const ret = wasm.wasmraygrid_new(ptr0, len0, ptr1, len1);
        this.__wbg_ptr = ret;
        WasmRayGridFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
}
if (Symbol.dispose) WasmRayGrid.prototype[Symbol.dispose] = WasmRayGrid.prototype.free;

/**
 * `growRegion` (`meshRegionGrow.ts`).
 */
export class WasmRegion {
    static __wrap(ptr) {
        const obj = Object.create(WasmRegion.prototype);
        obj.__wbg_ptr = ptr;
        WasmRegionFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmRegionFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmregion_free(ptr, 0);
    }
    /**
     * @returns {boolean}
     */
    capped() {
        const ret = wasm.wasmregion_capped(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {Uint32Array}
     */
    triangles() {
        const ret = wasm.wasmregion_triangles(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmRegion.prototype[Symbol.dispose] = WasmRegion.prototype.free;

/**
 * `sampleSurface` result (`src/meshDeviation.ts`): flat xyz points and triangle ids.
 */
export class WasmSamples {
    static __wrap(ptr) {
        const obj = Object.create(WasmSamples.prototype);
        obj.__wbg_ptr = ptr;
        WasmSamplesFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmSamplesFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmsamples_free(ptr, 0);
    }
    /**
     * @returns {Float64Array}
     */
    points() {
        const ret = wasm.wasmsamples_points(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {Uint32Array}
     */
    triangles() {
        const ret = wasm.wasmsamples_triangles(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmSamples.prototype[Symbol.dispose] = WasmSamples.prototype.free;

/**
 * `buildTriangleGrid3D` held on the wasm side for batched `nearestOnGrid`.
 */
export class WasmTriangleGrid {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmTriangleGridFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmtrianglegrid_free(ptr, 0);
    }
    /**
     * Distances from each xyz triple in `points` (Infinity for an empty grid).
     * @param {Float64Array | number[]} points
     * @returns {Float64Array}
     */
    nearestDistances(points) {
        const ptr0 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmtrianglegrid_nearestDistances(this.__wbg_ptr, ptr0, len0);
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * @param {Float64Array | number[]} positions
     * @param {Uint32Array | number[]} indices
     * @param {number} max_cells
     */
    constructor(positions, indices, max_cells) {
        const val3 = +max_cells;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArrayF64ToWasm0(positions, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.wasmtrianglegrid_new(ptr0, len0, ptr1, len1, val3);
        this.__wbg_ptr = ret;
        WasmTriangleGridFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @returns {number}
     */
    triangleCount() {
        const ret = wasm.wasmtrianglegrid_triangleCount(this.__wbg_ptr);
        return ret >>> 0;
    }
}
if (Symbol.dispose) WasmTriangleGrid.prototype[Symbol.dispose] = WasmTriangleGrid.prototype.free;

/**
 * `weldTriangleSoup(soup, epsilon)`; `inv` is the caller's `1 / epsilon`.
 */
export class WasmWelded {
    static __wrap(ptr) {
        const obj = Object.create(WasmWelded.prototype);
        obj.__wbg_ptr = ptr;
        WasmWeldedFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmWeldedFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmwelded_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    indices() {
        const ret = wasm.wasmwelded_indices(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float32Array}
     */
    positions() {
        const ret = wasm.wasmwelded_positions(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) WasmWelded.prototype[Symbol.dispose] = WasmWelded.prototype.free;

/**
 * The webview's `segmentCoplanarFacets`; `region` is empty when the caller has no `triangleRegion`.
 * @param {Float64Array | number[]} pos
 * @param {Uint32Array | number[]} corners
 * @param {number} eps
 * @param {number} cos_tol
 * @param {Float64Array | number[]} region
 * @returns {Int32Array}
 */
export function canonFacets(pos, corners, eps, cos_tol, region) {
    const val4 = +eps;
    const val5 = +cos_tol;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF64ToWasm0(pos, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(corners, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF64ToWasm0(region, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.canonFacets(ptr0, len0, ptr1, len1, val4, val5, ptr2, len2);
    var v6 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v6;
}

/**
 * `clipTrianglesToPlane`; undefined when the plane normal normalises to zero.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangle_face
 * @param {boolean} has_face
 * @param {number} ox
 * @param {number} oy
 * @param {number} oz
 * @param {number} nx
 * @param {number} ny
 * @param {number} nz
 * @param {boolean} flip
 * @returns {WasmClippedMesh | undefined}
 */
export function clipTrianglesToPlane(positions, indices, triangle_face, has_face, ox, oy, oz, nx, ny, nz, flip) {
    const val4 = +has_face;
    const val5 = +ox;
    const val6 = +oy;
    const val7 = +oz;
    const val8 = +nx;
    const val9 = +ny;
    const val10 = +nz;
    const val11 = +flip;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangle_face, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.clipTrianglesToPlane(ptr0, len0, ptr1, len1, ptr2, len2, val4, val5, val6, val7, val8, val9, val10, val11);
    return ret === 0 ? undefined : WasmClippedMesh.__wrap(ret);
}

/**
 * @param {Uint32Array | number[]} indices
 * @returns {WasmComponents}
 */
export function connectedComponents(indices) {
    const ptr0 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.connectedComponents(ptr0, len0);
    return WasmComponents.__wrap(ret);
}

/**
 * `coplanarFacets` (`draftAnalysis.ts`): facet id per triangle, -1 where `valid` is 0.
 * @param {Uint32Array | number[]} indices
 * @param {Float64Array | number[]} normals
 * @param {Uint8Array | number[]} valid
 * @param {number} cos_tol
 * @returns {Int32Array}
 */
export function coplanarFacets(indices, normals, valid, cos_tol) {
    const val4 = +cos_tol;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(normals, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray8ToWasm0(valid, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 1, 1); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.coplanarFacets(ptr0, len0, ptr1, len1, ptr2, len2, val4);
    var v5 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v5;
}

/**
 * `crossedTetFaces`; undefined when a tet references a vertex outside `positions`.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} tet_indices
 * @param {Float32Array | number[]} tet_qualities
 * @param {boolean} has_qualities
 * @param {number} px
 * @param {number} py
 * @param {number} pz
 * @param {number} nx
 * @param {number} ny
 * @param {number} nz
 * @returns {WasmCrinkleSoup | undefined}
 */
export function crossedTetFaces(positions, tet_indices, tet_qualities, has_qualities, px, py, pz, nx, ny, nz) {
    const val4 = +has_qualities;
    const val5 = +px;
    const val6 = +py;
    const val7 = +pz;
    const val8 = +nx;
    const val9 = +ny;
    const val10 = +nz;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(tet_indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF32ToWasm0(tet_qualities, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.crossedTetFaces(ptr0, len0, ptr1, len1, ptr2, len2, val4, val5, val6, val7, val8, val9, val10);
    return ret === 0 ? undefined : WasmCrinkleSoup.__wrap(ret);
}

/**
 * @param {Uint32Array | number[]} indices
 * @param {Float32Array | number[]} normals
 * @param {number} seed
 * @param {number} cos_tol
 * @param {number} max_triangles
 * @returns {WasmRegion}
 */
export function growRegion(indices, normals, seed, cos_tol, max_triangles) {
    const val3 = +seed;
    const val4 = +cos_tol;
    const val5 = +max_triangles;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(normals, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.growRegion(ptr0, len0, ptr1, len1, val3, val4, val5);
    return WasmRegion.__wrap(ret);
}

/**
 * `hiddenLineDrawing`; `basis` is right, up, forward (nine numbers). Draws only
 * slice `part` of `parts` of the feature edges; the counts cover all of them.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangle_face
 * @param {boolean} has_face
 * @param {Float64Array | number[]} basis
 * @param {number} crease_cos
 * @param {number} tangent_cos
 * @param {number | null | undefined} depth_epsilon
 * @param {number} part
 * @param {number} parts
 * @returns {WasmHiddenLines}
 */
export function hiddenLineDrawing(positions, indices, triangle_face, has_face, basis, crease_cos, tangent_cos, depth_epsilon, part, parts) {
    const val5 = +has_face;
    const val6 = +crease_cos;
    const val7 = +tangent_cos;
    const val8 = +(isLikeNone(depth_epsilon) ? 0 : depth_epsilon);
    const val9 = +part;
    const val10 = +parts;
    let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangle_face, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
        ptr3 = passArrayF64ToWasm0(basis, wasm.__wbindgen_malloc);
        len3 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 8, 8); }
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.hiddenLineDrawing(ptr0, len0, ptr1, len1, ptr2, len2, val5, ptr3, len3, val6, val7, !isLikeNone(depth_epsilon), val8, val9, val10);
    return WasmHiddenLines.__wrap(ret);
}

/**
 * `triangleMassProperties` over a `Float32Array` soup; undefined for non-finite coordinates.
 * @param {Float32Array | number[]} soup
 * @param {number} inv
 * @returns {WasmMassProps | undefined}
 */
export function massPropertiesF32(soup, inv) {
    const val2 = +inv;
    const ptr0 = passArrayF32ToWasm0(soup, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.massPropertiesF32(ptr0, len0, val2);
    return ret === 0 ? undefined : WasmMassProps.__wrap(ret);
}

/**
 * `triangleMassProperties` over a `Float64Array`/plain array soup; undefined for non-finite coordinates.
 * @param {Float64Array | number[]} soup
 * @param {number} inv
 * @returns {WasmMassProps | undefined}
 */
export function massPropertiesF64(soup, inv) {
    const val2 = +inv;
    const ptr0 = passArrayF64ToWasm0(soup, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.massPropertiesF64(ptr0, len0, val2);
    return ret === 0 ? undefined : WasmMassProps.__wrap(ret);
}

/**
 * `triangleMassProperties` over indexed triangles (`all` = every triangle, otherwise the list);
 * undefined for a malformed index or non-finite coordinate.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @param {boolean} all
 * @param {number} inv
 * @returns {WasmMassProps | undefined}
 */
export function massPropertiesIndexed(positions, indices, triangles, all, inv) {
    const val4 = +all;
    const val5 = +inv;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.massPropertiesIndexed(ptr0, len0, ptr1, len1, ptr2, len2, val4, val5);
    return ret === 0 ? undefined : WasmMassProps.__wrap(ret);
}

/**
 * `parseObj`; undefined when the input needs the TypeScript parser.
 * @param {Uint8Array | number[]} bytes
 * @returns {WasmParsedMesh | undefined}
 */
export function parseObjBytes(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parseObjBytes(ptr0, len0);
    return ret === 0 ? undefined : WasmParsedMesh.__wrap(ret);
}

/**
 * `parsePly` body; `format` is 0 ascii, 1 little endian, 2 big endian. Undefined means "use the TypeScript parser".
 * @param {Uint8Array | number[]} bytes
 * @param {number} body_start
 * @param {number} format
 * @param {Int32Array | number[]} layout
 * @param {Float64Array | number[]} counts
 * @returns {WasmParsedMesh | undefined}
 */
export function parsePlyBody(bytes, body_start, format, layout, counts) {
    const val4 = +body_start;
    const val5 = +format;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(layout, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF64ToWasm0(counts, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.parsePlyBody(ptr0, len0, val4, val5, ptr1, len1, ptr2, len2);
    return ret === 0 ? undefined : WasmParsedMesh.__wrap(ret);
}

/**
 * ASCII branch of `parseStl`: 9 floats per triangle, in file order.
 * @param {Uint8Array | number[]} bytes
 * @returns {Float32Array}
 */
export function parseStlAscii(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.parseStlAscii(ptr0, len0);
    var v2 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v2;
}

/**
 * `planFacetMerge` (`src/meshFacetMerge.ts`); undefined for malformed ids.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @param {number} cos_tol
 * @param {number} planarity_tolerance
 * @returns {WasmFacetMergePlan | undefined}
 */
export function planFacetMerge(positions, indices, triangles, cos_tol, planarity_tolerance) {
    const val4 = +cos_tol;
    const val5 = +planarity_tolerance;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.planFacetMerge(ptr0, len0, ptr1, len1, ptr2, len2, val4, val5);
    return ret === 0 ? undefined : WasmFacetMergePlan.__wrap(ret);
}

/**
 * `sampleSurface` over Float32 positions; undefined when an index is out of range.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {number} count
 * @param {number} a1
 * @param {number} a2
 * @returns {WasmSamples | undefined}
 */
export function sampleSurfaceF32(positions, indices, count, a1, a2) {
    const val3 = +count;
    const val4 = +a1;
    const val5 = +a2;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.sampleSurfaceF32(ptr0, len0, ptr1, len1, val3, val4, val5);
    return ret === 0 ? undefined : WasmSamples.__wrap(ret);
}

/**
 * `sampleSurface` over Float64 positions; undefined when an index is out of range.
 * @param {Float64Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {number} count
 * @param {number} a1
 * @param {number} a2
 * @returns {WasmSamples | undefined}
 */
export function sampleSurfaceF64(positions, indices, count, a1, a2) {
    const val3 = +count;
    const val4 = +a1;
    const val5 = +a2;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.sampleSurfaceF64(ptr0, len0, ptr1, len1, val3, val4, val5);
    return ret === 0 ? undefined : WasmSamples.__wrap(ret);
}

/**
 * `scaleStlBytes` over parseStl's flat triangle soup (`src/stlParser.ts`).
 * @param {Float32Array | number[]} soup
 * @param {number} factor
 * @returns {Uint8Array}
 */
export function scaleStlBytes(soup, factor) {
    const val2 = +factor;
    const ptr0 = passArrayF32ToWasm0(soup, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.scaleStlBytes(ptr0, len0, val2);
    var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v3;
}

/**
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @param {number} cos_tol
 * @returns {WasmGroups}
 */
export function segmentFacets(positions, indices, triangles, cos_tol) {
    const val4 = +cos_tol;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.segmentFacets(ptr0, len0, ptr1, len1, ptr2, len2, val4);
    return WasmGroups.__wrap(ret);
}

/**
 * `silhouetteEdges` (`silhouetteEdges.ts`): flat `[a, b, a, b, ...]`.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {number} dx
 * @param {number} dy
 * @param {number} dz
 * @returns {Uint32Array}
 */
export function silhouetteEdges(positions, indices, dx, dy, dz) {
    const val3 = +dx;
    const val4 = +dy;
    const val5 = +dz;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.silhouetteEdges(ptr0, len0, ptr1, len1, val3, val4, val5);
    var v6 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v6;
}

/**
 * `[free, manifold, nonManifold, degenerate]` counts of `analyzeMeshTopology`.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @returns {Uint32Array}
 */
export function topologyCounts(positions, indices, triangles) {
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.topologyCounts(ptr0, len0, ptr1, len1, ptr2, len2);
    var v4 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v4;
}

/**
 * `areaOfTriangles`.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @returns {number}
 */
export function triangleArea(positions, indices, triangles) {
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.triangleArea(ptr0, len0, ptr1, len1, ptr2, len2);
    return ret;
}

/**
 * `boundsOfTriangles`: `[minX, minY, minZ, maxX, maxY, maxZ]`, empty for no triangles.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @param {Uint32Array | number[]} triangles
 * @returns {Float64Array}
 */
export function triangleBounds(positions, indices, triangles) {
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArray32ToWasm0(triangles, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.triangleBounds(ptr0, len0, ptr1, len1, ptr2, len2);
    var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v4;
}

/**
 * @param {Float32Array | number[]} soup
 * @param {number} inv
 * @returns {WasmWelded}
 */
export function weldSoup(soup, inv) {
    const val2 = +inv;
    const ptr0 = passArrayF32ToWasm0(soup, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.weldSoup(ptr0, len0, val2);
    return WasmWelded.__wrap(ret);
}

/**
 * `weldedMeshToStlBytes` (`src/meshComponents.ts`); undefined for an out-of-range vertex id.
 * @param {Float32Array | number[]} positions
 * @param {Uint32Array | number[]} indices
 * @returns {Uint8Array | undefined}
 */
export function weldedMeshToStlBytes(positions, indices) {
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF32ToWasm0(positions, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray32ToWasm0(indices, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.weldedMeshToStlBytes(ptr0, len0, ptr1, len1);
    let v3;
    if (ret[0] !== 0) {
        v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    }
    return v3;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./cad_core_bg.js": import0,
    };
}

const WasmClippedMeshFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmclippedmesh_free(ptr, 1));
const WasmComponentsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmcomponents_free(ptr, 1));
const WasmCrinkleSoupFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmcrinklesoup_free(ptr, 1));
const WasmFacetMergePlanFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmfacetmergeplan_free(ptr, 1));
const WasmGroupsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmgroups_free(ptr, 1));
const WasmHiddenLinesFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmhiddenlines_free(ptr, 1));
const WasmMassPropsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmmassprops_free(ptr, 1));
const WasmParsedMeshFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmparsedmesh_free(ptr, 1));
const WasmRayGridFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmraygrid_free(ptr, 1));
const WasmRegionFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmregion_free(ptr, 1));
const WasmSamplesFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmsamples_free(ptr, 1));
const WasmTriangleGridFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmtrianglegrid_free(ptr, 1));
const WasmWeldedFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmwelded_free(ptr, 1));

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayI32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getInt32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

let cachedInt32ArrayMemory0 = null;
function getInt32ArrayMemory0() {
    if (cachedInt32ArrayMemory0 === null || cachedInt32ArrayMemory0.byteLength === 0) {
        cachedInt32ArrayMemory0 = new Int32Array(wasm.memory.buffer);
    }
    return cachedInt32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedFloat32ArrayMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedInt32ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('cad_core_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
