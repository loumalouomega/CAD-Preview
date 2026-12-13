//! CAD-Preview's Rust/WASM compute core (roadmap 6.5). Each export is a twin
//! of a pure TypeScript function that stays in `src/` as the oracle and the
//! fallback; `src/cadCoreWasm.ts` loads the `wasm-bindgen --target nodejs`
//! build and the TS callers dispatch when an export exists. Bulk data crosses
//! as typed arrays only.

pub mod edges;
pub mod fxhash;
pub mod jsmath;
pub mod jsnum;
pub mod obj;
pub mod ply;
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
    pub fn positions(&self) -> Vec<f32> {
        self.inner.positions.clone()
    }
    pub fn indices(&self) -> Vec<u32> {
        self.inner.indices.clone()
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
    pub fn order(&self) -> Vec<u32> {
        self.inner.order.clone()
    }
    pub fn offsets(&self) -> Vec<u32> {
        self.inner.offsets.clone()
    }
}

#[wasm_bindgen(js_name = connectedComponents)]
pub fn connected_components(indices: &[u32]) -> WasmComponents {
    WasmComponents { inner: edges::components(indices) }
}

/// `[free, manifold, nonManifold]` edge counts of `analyzeMeshTopology`.
#[wasm_bindgen(js_name = edgeCensus)]
pub fn edge_census(indices: &[u32], triangles: &[u32]) -> Vec<u32> {
    edges::edge_census(indices, triangles).to_vec()
}

/// `buildTriangleGrid3D` held on the wasm side for batched `nearestOnGrid`.
#[wasm_bindgen]
pub struct WasmTriangleGrid {
    inner: tri_grid::TriGrid,
}

#[wasm_bindgen]
impl WasmTriangleGrid {
    #[wasm_bindgen(constructor)]
    pub fn new(positions: &[f64], indices: &[u32], max_cells: f64) -> WasmTriangleGrid {
        WasmTriangleGrid { inner: tri_grid::TriGrid::build(positions.to_vec(), indices.to_vec(), max_cells) }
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
    pub fn triangles(&self) -> Vec<u32> {
        self.triangles.clone()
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
    pub fn order(&self) -> Vec<u32> {
        self.order.clone()
    }
    pub fn offsets(&self) -> Vec<u32> {
        self.offsets.clone()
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
    pub fn positions(&self) -> Vec<f32> {
        self.positions.clone()
    }
    pub fn indices(&self) -> Vec<u32> {
        self.indices.clone()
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
