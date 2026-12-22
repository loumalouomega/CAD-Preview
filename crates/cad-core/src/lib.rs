//! CAD-Preview's Rust/WASM compute core (roadmap 6.5). Each export is a twin
//! of a pure TypeScript function that stays in `src/` as the oracle and the
//! fallback; `src/cadCoreWasm.ts` loads the `wasm-bindgen --target nodejs`
//! build and the TS callers dispatch when an export exists. Bulk data crosses
//! as typed arrays only.
//!
//! **Array getters on the result handles are read-once:** they move the buffer
//! out (`std::mem::take`) rather than clone it, because wasm-bindgen copies it
//! into JS anyway. A second call returns an empty array.

pub mod clip;
pub mod crinkle;
pub mod edges;
pub mod facet_merge;
pub mod fxhash;
pub mod hidden_line;
pub mod jsmath;
pub mod jsnum;
pub mod mass;
pub mod obj;
pub mod ply;
pub mod ray_grid;
pub mod sample;
pub mod stats;
pub mod stl_write;
pub mod stl_ascii;
pub mod tri_grid;
pub mod walks;
pub mod weld;

use wasm_bindgen::prelude::*;

/// `weldTriangleSoup(soup, epsilon)`; `inv` is the caller's `1 / epsilon`.
#[wasm_bindgen]
pub struct WasmWelded {
    inner: weld::Welded,
}

#[wasm_bindgen]
impl WasmWelded {
    pub fn positions(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.inner.positions)
    }
    pub fn indices(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.indices)
    }
}

#[wasm_bindgen(js_name = weldSoup)]
pub fn weld_soup(soup: &[f32], inv: f64) -> WasmWelded {
    WasmWelded { inner: weld::weld(soup, inv) }
}

/// ASCII branch of `parseStl`: 9 floats per triangle, in file order.
#[wasm_bindgen(js_name = parseStlAscii)]
pub fn parse_stl_ascii(bytes: &[u8]) -> Vec<f32> {
    stl_ascii::parse(bytes)
}

/// `connectedComponents(indices)`, flattened.
#[wasm_bindgen]
pub struct WasmComponents {
    inner: edges::Components,
}

#[wasm_bindgen]
impl WasmComponents {
    pub fn order(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.order)
    }
    pub fn offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.offsets)
    }
}

#[wasm_bindgen(js_name = connectedComponents)]
pub fn connected_components(indices: &[u32]) -> WasmComponents {
    WasmComponents { inner: edges::components(indices) }
}

/// `[free, manifold, nonManifold, degenerate]` counts of `analyzeMeshTopology`.
#[wasm_bindgen(js_name = topologyCounts)]
pub fn topology_counts(positions: &[f32], indices: &[u32], triangles: &[u32]) -> Vec<u32> {
    edges::topology_counts(positions, indices, triangles).to_vec()
}

/// `triangleMassProperties` result (`src/triangleMassProperties.ts`).
#[wasm_bindgen]
pub struct WasmMassProps {
    inner: mass::TriangleMassProps,
}

#[wasm_bindgen]
impl WasmMassProps {
    pub fn volume(&self) -> f64 {
        self.inner.volume
    }
    pub fn area(&self) -> f64 {
        self.inner.area
    }
    #[wasm_bindgen(js_name = volumeCentroid)]
    pub fn volume_centroid(&self) -> Vec<f64> {
        self.inner.volume_centroid.to_vec()
    }
    #[wasm_bindgen(js_name = areaCentroid)]
    pub fn area_centroid(&self) -> Vec<f64> {
        self.inner.area_centroid.to_vec()
    }
    pub fn watertight(&self) -> bool {
        self.inner.watertight
    }
}

/// `triangleMassProperties` over a `Float32Array` soup; undefined for non-finite coordinates.
#[wasm_bindgen(js_name = massPropertiesF32)]
pub fn mass_properties_f32(soup: &[f32], inv: f64) -> Option<WasmMassProps> {
    mass::from_soup_f32(soup, inv).map(|inner| WasmMassProps { inner })
}

/// `triangleMassProperties` over a `Float64Array`/plain array soup; undefined for non-finite coordinates.
#[wasm_bindgen(js_name = massPropertiesF64)]
pub fn mass_properties_f64(soup: &[f64], inv: f64) -> Option<WasmMassProps> {
    mass::from_soup_f64(soup, inv).map(|inner| WasmMassProps { inner })
}

/// `triangleMassProperties` over indexed triangles (`all` = every triangle, otherwise the list);
/// undefined for a malformed index or non-finite coordinate.
#[wasm_bindgen(js_name = massPropertiesIndexed)]
pub fn mass_properties_indexed(
    positions: &[f32],
    indices: &[u32],
    triangles: &[u32],
    all: bool,
    inv: f64,
) -> Option<WasmMassProps> {
    mass::from_indexed(positions, indices, triangles, all, inv).map(|inner| WasmMassProps { inner })
}

/// `crossedTetFaces` result (`src/crinkleCut.ts`).
#[wasm_bindgen]
pub struct WasmCrinkleSoup {
    inner: crinkle::CrinkleSoup,
}

#[wasm_bindgen]
impl WasmCrinkleSoup {
    pub fn soup(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.inner.soup)
    }
    pub fn values(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.inner.values)
    }
    pub fn crossed(&self) -> u32 {
        self.inner.crossed
    }
}

/// `crossedTetFaces`; undefined when a tet references a vertex outside `positions`.
#[wasm_bindgen(js_name = crossedTetFaces)]
#[allow(clippy::too_many_arguments)]
pub fn crossed_tet_faces(
    positions: &[f32],
    tet_indices: &[u32],
    tet_qualities: &[f32],
    has_qualities: bool,
    px: f64,
    py: f64,
    pz: f64,
    nx: f64,
    ny: f64,
    nz: f64,
) -> Option<WasmCrinkleSoup> {
    crinkle::crossed_tet_faces(positions, tet_indices, tet_qualities, has_qualities, [px, py, pz], [nx, ny, nz])
        .map(|inner| WasmCrinkleSoup { inner })
}

/// `clipTrianglesToPlane` result (`src/drawingSection.ts`).
#[wasm_bindgen]
pub struct WasmClippedMesh {
    inner: clip::ClippedMesh,
}

#[wasm_bindgen]
impl WasmClippedMesh {
    pub fn positions(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.inner.positions)
    }
    pub fn indices(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.indices)
    }
    #[wasm_bindgen(js_name = triangleFace)]
    pub fn triangle_face(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.triangle_face)
    }
    #[wasm_bindgen(js_name = cutSegments)]
    pub fn cut_segments(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.inner.cut_segments)
    }
    pub fn crossed(&self) -> bool {
        self.inner.crossed
    }
}

/// `clipTrianglesToPlane`; undefined when the plane normal normalises to zero.
#[wasm_bindgen(js_name = clipTrianglesToPlane)]
#[allow(clippy::too_many_arguments)]
pub fn clip_triangles_to_plane(
    positions: &[f32],
    indices: &[u32],
    triangle_face: &[u32],
    has_face: bool,
    ox: f64,
    oy: f64,
    oz: f64,
    nx: f64,
    ny: f64,
    nz: f64,
    flip: bool,
) -> Option<WasmClippedMesh> {
    clip::clip_triangles_to_plane(positions, indices, triangle_face, has_face, [ox, oy, oz], [nx, ny, nz], flip)
        .map(|inner| WasmClippedMesh { inner })
}

/// `boundsOfTriangles`: `[minX, minY, minZ, maxX, maxY, maxZ]`, empty for no triangles.
#[wasm_bindgen(js_name = triangleBounds)]
pub fn triangle_bounds(positions: &[f32], indices: &[u32], triangles: &[u32]) -> Vec<f64> {
    stats::bounds_of_triangles(positions, indices, triangles)
}

/// `areaOfTriangles`.
#[wasm_bindgen(js_name = triangleArea)]
pub fn triangle_area(positions: &[f32], indices: &[u32], triangles: &[u32]) -> f64 {
    stats::area_of_triangles(positions, indices, triangles)
}


/// `weldedMeshToStlBytes` (`src/meshComponents.ts`); undefined for an out-of-range vertex id.
#[wasm_bindgen(js_name = weldedMeshToStlBytes)]
pub fn welded_mesh_to_stl_bytes(positions: &[f32], indices: &[u32]) -> Option<Vec<u8>> {
    stl_write::welded_mesh_to_stl_bytes(positions, indices)
}

/// `planFacetMerge` result (`src/meshFacetMerge.ts`), flattened with offsets.
#[wasm_bindgen]
pub struct WasmFacetMergePlan {
    inner: facet_merge::FacetMergePlan,
}

#[wasm_bindgen]
impl WasmFacetMergePlan {
    #[wasm_bindgen(js_name = mergedTriangles)]
    pub fn merged_triangles(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_triangles)
    }
    #[wasm_bindgen(js_name = mergedTriangleOffsets)]
    pub fn merged_triangle_offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_triangle_offsets)
    }
    #[wasm_bindgen(js_name = mergedNormals)]
    pub fn merged_normals(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.inner.merged_normals)
    }
    #[wasm_bindgen(js_name = mergedOuter)]
    pub fn merged_outer(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_outer)
    }
    #[wasm_bindgen(js_name = mergedOuterOffsets)]
    pub fn merged_outer_offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_outer_offsets)
    }
    #[wasm_bindgen(js_name = mergedHoles)]
    pub fn merged_holes(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_holes)
    }
    #[wasm_bindgen(js_name = mergedHoleLoopOffsets)]
    pub fn merged_hole_loop_offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_hole_loop_offsets)
    }
    #[wasm_bindgen(js_name = mergedHoleCounts)]
    pub fn merged_hole_counts(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.merged_hole_counts)
    }
    pub fn singles(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.singles)
    }
    pub fn rejected(&self) -> u32 {
        self.inner.rejected
    }
}

/// `planFacetMerge` (`src/meshFacetMerge.ts`); undefined for malformed ids.
#[wasm_bindgen(js_name = planFacetMerge)]
pub fn plan_facet_merge(positions: &[f32], indices: &[u32], triangles: &[u32], cos_tol: f64, planarity_tolerance: f64) -> Option<WasmFacetMergePlan> {
    facet_merge::plan_facet_merge(positions, indices, triangles, cos_tol, planarity_tolerance)
        .map(|inner| WasmFacetMergePlan { inner })
}

/// `buildTriangleGrid` held on the wasm side for `castRay` (`src/triangleRay.ts`).
#[wasm_bindgen]
pub struct WasmRayGrid {
    inner: ray_grid::RayGrid,
}

#[wasm_bindgen]
impl WasmRayGrid {
    #[wasm_bindgen(constructor)]
    pub fn new(positions: Vec<f32>, indices: Vec<u32>) -> WasmRayGrid {
        WasmRayGrid { inner: ray_grid::RayGrid::build(positions, indices) }
    }
    pub fn min(&self) -> Vec<f64> {
        self.inner.min()
    }
    pub fn cell(&self) -> Vec<f64> {
        self.inner.cell()
    }
    pub fn dims(&self) -> Vec<i32> {
        self.inner.dims()
    }
    /// Distance along the ray to the nearest triangle, or NaN for a miss.
    #[wasm_bindgen(js_name = castRay)]
    pub fn cast_ray(&self, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64) -> f64 {
        self.inner.cast_ray(ox, oy, oz, dx, dy, dz)
    }
}

/// `sampleSurface` result (`src/meshDeviation.ts`): flat xyz points and triangle ids.
#[wasm_bindgen]
pub struct WasmSamples {
    inner: sample::Samples,
}

#[wasm_bindgen]
impl WasmSamples {
    pub fn points(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.inner.points)
    }
    pub fn triangles(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.inner.triangles)
    }
}

/// `sampleSurface` over Float32 positions; undefined when an index is out of range.
#[wasm_bindgen(js_name = sampleSurfaceF32)]
pub fn sample_surface_f32(positions: &[f32], indices: &[u32], count: u32, a1: f64, a2: f64) -> Option<WasmSamples> {
    sample::sample_surface_f32(positions, indices, count, a1, a2).map(|inner| WasmSamples { inner })
}

/// `sampleSurface` over Float64 positions; undefined when an index is out of range.
#[wasm_bindgen(js_name = sampleSurfaceF64)]
pub fn sample_surface_f64(positions: &[f64], indices: &[u32], count: u32, a1: f64, a2: f64) -> Option<WasmSamples> {
    sample::sample_surface_f64(positions, indices, count, a1, a2).map(|inner| WasmSamples { inner })
}

/// `scaleStlBytes` over parseStl's flat triangle soup (`src/stlParser.ts`).
#[wasm_bindgen(js_name = scaleStlBytes)]
pub fn scale_stl_bytes(soup: &[f32], factor: f64) -> Vec<u8> {
    stl_write::scale_stl_bytes(soup, factor)
}

/// `buildTriangleGrid3D` held on the wasm side for batched `nearestOnGrid`.
#[wasm_bindgen]
pub struct WasmTriangleGrid {
    inner: tri_grid::TriGrid,
}

#[wasm_bindgen]
impl WasmTriangleGrid {
    #[wasm_bindgen(constructor)]
    pub fn new(positions: Vec<f64>, indices: Vec<u32>, max_cells: f64) -> WasmTriangleGrid {
        WasmTriangleGrid { inner: tri_grid::TriGrid::build(positions, indices, max_cells) }
    }

    #[wasm_bindgen(js_name = triangleCount)]
    pub fn triangle_count(&self) -> usize {
        self.inner.triangle_count()
    }

    /// Distances from each xyz triple in `points` (Infinity for an empty grid).
    #[wasm_bindgen(js_name = nearestDistances)]
    pub fn nearest_distances(&self, points: &[f64]) -> Vec<f64> {
        points
            .chunks_exact(3)
            .map(|p| self.inner.nearest([p[0], p[1], p[2]]).unwrap_or(f64::INFINITY))
            .collect()
    }
}

/// `coplanarFacets` (`draftAnalysis.ts`): facet id per triangle, -1 where `valid` is 0.
#[wasm_bindgen(js_name = coplanarFacets)]
pub fn coplanar_facets(indices: &[u32], normals: &[f64], valid: &[u8], cos_tol: f64) -> Vec<i32> {
    walks::coplanar_facets(indices, normals, valid, cos_tol)
}

/// `growRegion` (`meshRegionGrow.ts`).
#[wasm_bindgen]
pub struct WasmRegion {
    triangles: Vec<u32>,
    capped: bool,
}

#[wasm_bindgen]
impl WasmRegion {
    pub fn triangles(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.triangles)
    }
    pub fn capped(&self) -> bool {
        self.capped
    }
}

#[wasm_bindgen(js_name = growRegion)]
pub fn grow_region(indices: &[u32], normals: &[f32], seed: usize, cos_tol: f64, max_triangles: f64) -> WasmRegion {
    let (triangles, capped) = walks::grow_region(indices, normals, seed, cos_tol, max_triangles);
    WasmRegion { triangles, capped }
}

/// `segmentFacets` (`meshFacetMerge.ts`), groups flattened with offsets.
#[wasm_bindgen]
pub struct WasmGroups {
    order: Vec<u32>,
    offsets: Vec<u32>,
}

#[wasm_bindgen]
impl WasmGroups {
    pub fn order(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.order)
    }
    pub fn offsets(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.offsets)
    }
}

#[wasm_bindgen(js_name = segmentFacets)]
pub fn segment_facets(positions: &[f32], indices: &[u32], triangles: &[u32], cos_tol: f64) -> WasmGroups {
    let (order, offsets) = walks::segment_facets(positions, indices, triangles, cos_tol);
    WasmGroups { order, offsets }
}

/// `silhouetteEdges` (`silhouetteEdges.ts`): flat `[a, b, a, b, ...]`.
#[wasm_bindgen(js_name = silhouetteEdges)]
pub fn silhouette_edges(positions: &[f32], indices: &[u32], dx: f64, dy: f64, dz: f64) -> Vec<u32> {
    walks::silhouette_edges(positions, indices, [dx, dy, dz])
}

/// `hiddenLineDrawing` result (`hiddenLineRemoval.ts`): flat `x0 y0 x1 y1` runs.
#[wasm_bindgen]
pub struct WasmHiddenLines {
    inner: hidden_line::HiddenLines,
}

#[wasm_bindgen]
impl WasmHiddenLines {
    pub fn visible(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.inner.visible)
    }
    pub fn hidden(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.inner.hidden)
    }
    /// `[feature edges, interior edges, crease edges, skipped triangles]`.
    pub fn counts(&self) -> Vec<u32> {
        self.inner.counts.to_vec()
    }
}

/// `hiddenLineDrawing`; `basis` is right, up, forward (nine numbers). Draws only
/// slice `part` of `parts` of the feature edges; the counts cover all of them.
#[wasm_bindgen(js_name = hiddenLineDrawing)]
#[allow(clippy::too_many_arguments)]
pub fn hidden_line_drawing(
    positions: &[f32],
    indices: &[u32],
    triangle_face: &[u32],
    has_face: bool,
    basis: &[f64],
    crease_cos: f64,
    tangent_cos: f64,
    depth_epsilon: Option<f64>,
    part: u32,
    parts: u32,
) -> WasmHiddenLines {
    let basis = hidden_line::Basis::from_flat(basis);
    let faces = if has_face { Some(triangle_face) } else { None };
    WasmHiddenLines {
        inner: hidden_line::hidden_line_drawing(positions, indices, faces, &basis, crease_cos, tangent_cos, depth_epsilon, (part, parts)),
    }
}

/// The webview's `segmentCoplanarFacets`; `region` is empty when the caller has no `triangleRegion`.
#[wasm_bindgen(js_name = canonFacets)]
pub fn canon_facets(pos: &[f64], corners: &[u32], eps: f64, cos_tol: f64, region: &[f64]) -> Vec<i32> {
    walks::canon_facets(pos, corners, eps, cos_tol, if region.is_empty() { None } else { Some(region) })
}

/// A parsed mesh (`parseObj` / `parsePly`): float32 positions and uint32 triangle indices.
#[wasm_bindgen]
pub struct WasmParsedMesh {
    positions: Vec<f32>,
    indices: Vec<u32>,
}

#[wasm_bindgen]
impl WasmParsedMesh {
    pub fn positions(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.positions)
    }
    pub fn indices(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.indices)
    }
}

/// `parseObj`; undefined when the input needs the TypeScript parser.
#[wasm_bindgen(js_name = parseObjBytes)]
pub fn parse_obj_bytes(bytes: &[u8]) -> Option<WasmParsedMesh> {
    obj::parse(bytes).map(|m| WasmParsedMesh { positions: m.positions, indices: m.indices })
}

/// `parsePly` body; `format` is 0 ascii, 1 little endian, 2 big endian. Undefined means "use the TypeScript parser".
#[wasm_bindgen(js_name = parsePlyBody)]
pub fn parse_ply_body(bytes: &[u8], body_start: usize, format: u32, layout: &[i32], counts: &[f64]) -> Option<WasmParsedMesh> {
    let m = if format == 0 {
        ply::parse_ascii(bytes, body_start, layout, counts)
    } else {
        ply::parse_binary(bytes, body_start, format == 1, layout, counts)
    };
    m.map(|m| WasmParsedMesh { positions: m.positions, indices: m.indices })
}
