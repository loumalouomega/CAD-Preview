//! CAD-Preview's Rust/WASM compute core (roadmap 6.5). Each export is a twin
//! of a pure TypeScript function that stays in `src/` as the oracle and the
//! fallback; `src/cadCoreWasm.ts` loads the `wasm-bindgen --target nodejs`
//! build and the TS callers dispatch when an export exists. Bulk data crosses
//! as typed arrays only.

pub mod edges;
pub mod fxhash;
pub mod jsmath;
pub mod stl_ascii;
pub mod tri_grid;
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
