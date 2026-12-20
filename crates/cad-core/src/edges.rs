//! Edge adjacency over a welded triangle mesh: `connectedComponents`
//! (`src/meshComponents.ts`) and the edge census of `analyzeMeshTopology`
//! (`src/meshTopology.ts`). Edges are keyed by the sorted vertex pair packed
//! into a u64; the TS's `edgeKey` is injective on the same pair, so the edge
//! sets agree. Per-edge triangle lists are built in triangle order, so the
//! depth-first walk visits neighbours in exactly the TS order and every
//! component lists its triangles in the same order.

use crate::fxhash::FxHashMap;

#[inline]
pub fn key(a: u32, b: u32) -> u64 {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    ((lo as u64) << 32) | hi as u64
}

pub struct Components {
    /// Triangle ids, component after component, in the TS visit order.
    pub order: Vec<u32>,
    /// `offsets[c]..offsets[c+1]` is component c in `order`.
    pub offsets: Vec<u32>,
}

/// Edge -> triangles CSR over a list of triangles, reproducing the TS
/// `Map<edgeKey, number[]>`: edges are numbered in first-seen order, and each
/// edge's triangle list is in insertion order with duplicates kept (a triangle
/// that uses an edge twice is listed twice, as the TS pushes it twice).
/// Triangle slots are positions in `tri_ids`, so a subset of the mesh works.
pub struct EdgeTable {
    /// Triangle id per slot.
    pub tri_ids: Vec<u32>,
    /// Edge id per side, `slot * 3 + k`, sides in the TS order 0-1, 1-2, 2-0.
    pub side_edge: Vec<u32>,
    /// `start[e]..start[e+1]` indexes `tris`.
    pub start: Vec<u32>,
    /// Triangle ids (not slots), in insertion order per edge.
    pub tris: Vec<u32>,
    /// First-seen endpoints per edge (a, b), in the orientation of the first side.
    pub ends: Vec<(u32, u32)>,
}

impl EdgeTable {
    pub fn build(indices: &[u32], tri_ids: Vec<u32>) -> EdgeTable {
        let n = tri_ids.len();
        let mut side_edge: Vec<u32> = Vec::with_capacity(n * 3);
        let mut ids: FxHashMap<u64, u32> = FxHashMap::default();
        ids.reserve(n * 3 / 2 + 16);
        let mut count: Vec<u32> = Vec::with_capacity(n * 3 / 2 + 16);
        let mut ends: Vec<(u32, u32)> = Vec::with_capacity(n * 3 / 2 + 16);
        for &t in &tri_ids {
            let t = t as usize;
            let i0 = indices[t * 3];
            let i1 = indices[t * 3 + 1];
            let i2 = indices[t * 3 + 2];
            for (a, b) in [(i0, i1), (i1, i2), (i2, i0)] {
                let next = count.len() as u32;
                let e = *ids.entry(key(a, b)).or_insert(next);
                if e == next {
                    count.push(0);
                    ends.push((a, b));
                }
                count[e as usize] += 1;
                side_edge.push(e);
            }
        }
        drop(ids);
        let m = count.len();
        let mut start: Vec<u32> = Vec::with_capacity(m + 1);
        let mut acc = 0u32;
        start.push(0);
        for c in &count {
            acc += c;
            start.push(acc);
        }
        let mut fill: Vec<u32> = start[..m].to_vec();
        let mut tris = vec![0u32; acc as usize];
        for (s, &e) in side_edge.iter().enumerate() {
            let f = &mut fill[e as usize];
            tris[*f as usize] = tri_ids[s / 3];
            *f += 1;
        }
        EdgeTable { tri_ids, side_edge, start, tris, ends }
    }

    /// The table over every triangle of `indices`.
    pub fn full(indices: &[u32]) -> EdgeTable {
        EdgeTable::build(indices, (0..(indices.len() / 3) as u32).collect())
    }

    #[inline]
    pub fn edge_tris(&self, e: u32) -> &[u32] {
        &self.tris[self.start[e as usize] as usize..self.start[e as usize + 1] as usize]
    }
}

pub fn components(indices: &[u32]) -> Components {
    let n = indices.len() / 3;
    let table = EdgeTable::full(indices);
    let mut visited = vec![false; n];
    let mut order: Vec<u32> = Vec::with_capacity(n);
    let mut offsets: Vec<u32> = vec![0];
    let mut stack: Vec<u32> = Vec::new();
    for s in 0..n {
        if visited[s] {
            continue;
        }
        visited[s] = true;
        stack.push(s as u32);
        while let Some(t) = stack.pop() {
            order.push(t);
            for k in 0..3 {
                for &nb in table.edge_tris(table.side_edge[t as usize * 3 + k]) {
                    if !visited[nb as usize] {
                        visited[nb as usize] = true;
                        stack.push(nb);
                    }
                }
            }
        }
        offsets.push(order.len() as u32);
    }
    Components { order, offsets }
}

/// `[free, manifold, nonManifold]` edge counts over the listed triangles.
pub fn edge_census(indices: &[u32], triangles: &[u32]) -> [u32; 3] {
    let mut counts: FxHashMap<u64, u32> = FxHashMap::default();
    counts.reserve(triangles.len() * 3 / 2 + 16);
    for &t in triangles {
        let t = t as usize;
        let i0 = indices[t * 3];
        let i1 = indices[t * 3 + 1];
        let i2 = indices[t * 3 + 2];
        for k in [key(i0, i1), key(i1, i2), key(i2, i0)] {
            *counts.entry(k).or_insert(0) += 1;
        }
    }
    let mut out = [0u32; 3];
    for &c in counts.values() {
        if c == 1 {
            out[0] += 1;
        } else if c == 2 {
            out[1] += 1;
        } else {
            out[2] += 1;
        }
    }
    out
}

/// `edge_census` over every triangle of `indices` (used by the mass properties
/// watertight check, which does not materialize an all-triangle id list).
pub fn edge_census_all(indices: &[u32]) -> [u32; 3] {
    let n = indices.len() / 3;
    let mut counts: FxHashMap<u64, u32> = FxHashMap::default();
    counts.reserve(n * 3 / 2 + 16);
    for t in 0..n {
        let i0 = indices[t * 3];
        let i1 = indices[t * 3 + 1];
        let i2 = indices[t * 3 + 2];
        for k in [key(i0, i1), key(i1, i2), key(i2, i0)] {
            *counts.entry(k).or_insert(0) += 1;
        }
    }
    let mut out = [0u32; 3];
    for &c in counts.values() {
        if c == 1 {
            out[0] += 1;
        } else if c == 2 {
            out[1] += 1;
        } else {
            out[2] += 1;
        }
    }
    out
}

/// `[free, manifold, nonManifold, degenerate]` for `analyzeMeshTopology`
/// (`src/meshTopology.ts`): the edge census plus the per-triangle area check
/// (`Math.hypot(...) / 2 <= 1e-9`). Reading past the end of `positions` yields
/// NaN, matching JS's `undefined` arithmetic, so malformed vertex ids count
/// as non-degenerate rather than trapping.
pub fn topology_counts(positions: &[f32], indices: &[u32], triangles: &[u32]) -> [u32; 4] {
    let mut counts: FxHashMap<u64, u32> = FxHashMap::default();
    counts.reserve(triangles.len() * 3 / 2 + 16);
    let mut degenerate = 0u32;
    for &t in triangles {
        let t = t as usize;
        let i0 = indices[t * 3];
        let i1 = indices[t * 3 + 1];
        let i2 = indices[t * 3 + 2];
        for k in [key(i0, i1), key(i1, i2), key(i2, i0)] {
            *counts.entry(k).or_insert(0) += 1;
        }
        let pos = |id: u32, axis: u32| -> f64 {
            let idx = id as u64 * 3 + axis as u64;
            if idx < positions.len() as u64 {
                positions[idx as usize] as f64
            } else {
                f64::NAN
            }
        };
        let ax = pos(i0, 0);
        let ay = pos(i0, 1);
        let az = pos(i0, 2);
        let bx = pos(i1, 0);
        let by = pos(i1, 1);
        let bz = pos(i1, 2);
        let cx = pos(i2, 0);
        let cy = pos(i2, 1);
        let cz = pos(i2, 2);
        let ux = bx - ax;
        let uy = by - ay;
        let uz = bz - az;
        let vx = cx - ax;
        let vy = cy - ay;
        let vz = cz - az;
        let cxp = uy * vz - uz * vy;
        let cyp = uz * vx - ux * vz;
        let czp = ux * vy - uy * vx;
        let area = crate::jsmath::hypot3(cxp, cyp, czp) / 2.0;
        if area <= 1e-9 {
            degenerate += 1;
        }
    }
    let mut out = [0u32; 4];
    for &c in counts.values() {
        if c == 1 {
            out[0] += 1;
        } else if c == 2 {
            out[1] += 1;
        } else {
            out[2] += 1;
        }
    }
    out[3] = degenerate;
    out
}
