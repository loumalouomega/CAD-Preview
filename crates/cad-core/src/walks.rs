//! Angle-gated flood fills over the edge table: the walks behind
//! `coplanarFacets` (`draftAnalysis.ts`), `growRegion` (`meshRegionGrow.ts`),
//! `segmentFacets` (`meshFacetMerge.ts`), `silhouetteEdges`
//! (`silhouetteEdges.ts`) and the webview's `segmentCoplanarFacets`
//! (`webview/meshFacets.ts`). Each reproduces its TS twin's visit order
//! (stack pop order, side order 0-1/1-2/2-0, insertion-ordered edge lists), so
//! ids and groups come out identical. Normals are either handed in by the
//! caller or recomputed here with the TS operation order; wasm has no implicit
//! FMA, so every dot product matches bit for bit.

use crate::edges::EdgeTable;
use crate::fxhash::FxMixHashMap;
use crate::jsmath::{hypot3, round};

#[inline]
fn dot3(a: &[f64], b: &[f64]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `coplanarFacets`: facet id per triangle (`-1` where `valid` is 0).
pub fn coplanar_facets(indices: &[u32], normals: &[f64], valid: &[u8], cos_tol: f64) -> Vec<i32> {
    let n = indices.len() / 3;
    let table = EdgeTable::full(indices);
    let mut ids = vec![-1i32; n];
    let mut next = 0i32;
    let mut stack: Vec<u32> = Vec::new();
    for s in 0..n {
        if ids[s] >= 0 || valid[s] == 0 {
            continue;
        }
        let id = next;
        next += 1;
        ids[s] = id;
        stack.push(s as u32);
        while let Some(t) = stack.pop() {
            let t = t as usize;
            let nt = &normals[t * 3..t * 3 + 3];
            for k in 0..3 {
                for &o in table.edge_tris(table.side_edge[t * 3 + k]) {
                    let o = o as usize;
                    if ids[o] >= 0 || valid[o] == 0 {
                        continue;
                    }
                    if dot3(nt, &normals[o * 3..o * 3 + 3]) >= cos_tol {
                        ids[o] = id;
                        stack.push(o as u32);
                    }
                }
            }
        }
    }
    ids
}

/// `normalCos` over float32 normals (`hiddenLineRemoval.ts`): NaN for a zero normal.
#[inline]
fn normal_cos(normals: &[f32], t0: usize, t1: usize) -> f64 {
    let (ax, ay, az) = (normals[t0 * 3] as f64, normals[t0 * 3 + 1] as f64, normals[t0 * 3 + 2] as f64);
    let (bx, by, bz) = (normals[t1 * 3] as f64, normals[t1 * 3 + 1] as f64, normals[t1 * 3 + 2] as f64);
    let la = hypot3(ax, ay, az);
    let lb = hypot3(bx, by, bz);
    if la == 0.0 || lb == 0.0 {
        return f64::NAN;
    }
    (ax * bx + ay * by + az * bz) / (la * lb)
}

/// `growRegion`: triangles in visit order, and whether `max_triangles` cut it short.
pub fn grow_region(indices: &[u32], normals: &[f32], seed: usize, cos_tol: f64, max_triangles: f64) -> (Vec<u32>, bool) {
    let n = indices.len() / 3;
    let table = EdgeTable::full(indices);
    let mut visited = vec![false; n];
    let mut out: Vec<u32> = Vec::new();
    let mut stack = vec![seed as u32];
    visited[seed] = true;
    let mut capped = false;
    while !stack.is_empty() {
        if out.len() as f64 >= max_triangles {
            capped = true;
            break;
        }
        let t = stack.pop().unwrap() as usize;
        out.push(t as u32);
        for k in 0..3 {
            for &nb in table.edge_tris(table.side_edge[t * 3 + k]) {
                let nb = nb as usize;
                if visited[nb] {
                    continue;
                }
                // NaN fails the comparison, which stops the walk (deliberate in the TS).
                if !(normal_cos(normals, t, nb) >= cos_tol) {
                    continue;
                }
                visited[nb] = true;
                stack.push(nb as u32);
            }
        }
    }
    (out, capped)
}

/// The unit normal of `meshFacetMerge.ts` (`unit(triangleNormals)`), zeros when not > 0.
fn unit_normal(positions: &[f32], indices: &[u32], t: usize) -> [f64; 3] {
    let p = |v: u32, a: usize| positions[v as usize * 3 + a] as f64;
    let (a, b, c) = (indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
    let (ux, uy, uz) = (p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2));
    let (vx, vy, vz) = (p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2));
    let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    let l = hypot3(nx, ny, nz);
    if l > 0.0 {
        [nx / l, ny / l, nz / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// `segmentFacets`: groups of `triangles` (flattened with `offsets`), each within `cos_tol` of its seed.
pub fn segment_facets(positions: &[f32], indices: &[u32], triangles: &[u32], cos_tol: f64) -> (Vec<u32>, Vec<u32>) {
    let table = EdgeTable::build(indices, triangles.to_vec());
    // Unit normal by slot is not enough: the walk visits triangle ids, so index by id.
    let mut unit = vec![[0.0f64; 3]; indices.len() / 3];
    let mut slot_of = vec![u32::MAX; indices.len() / 3];
    for (s, &t) in triangles.iter().enumerate() {
        unit[t as usize] = unit_normal(positions, indices, t as usize);
        slot_of[t as usize] = s as u32;
    }
    let mut seen = vec![false; indices.len() / 3];
    let mut order: Vec<u32> = Vec::with_capacity(triangles.len());
    let mut offsets: Vec<u32> = vec![0];
    let mut stack: Vec<u32> = Vec::new();
    for &seed in triangles {
        if seen[seed as usize] {
            continue;
        }
        seen[seed as usize] = true;
        let seed_normal = unit[seed as usize];
        order.push(seed);
        stack.push(seed);
        while let Some(t) = stack.pop() {
            let slot = slot_of[t as usize] as usize;
            for k in 0..3 {
                for &u in table.edge_tris(table.side_edge[slot * 3 + k]) {
                    let u = u as usize;
                    if seen[u] || dot3(&unit[u], &seed_normal) < cos_tol {
                        continue;
                    }
                    seen[u] = true;
                    order.push(u as u32);
                    stack.push(u as u32);
                }
            }
        }
        offsets.push(order.len() as u32);
    }
    (order, offsets)
}

/// `silhouetteEdges`: endpoint pairs of the edges with one face, three or more, or two faces on opposite sides of `dir`.
pub fn silhouette_edges(positions: &[f32], indices: &[u32], dir: [f64; 3]) -> Vec<u32> {
    let n = indices.len() / 3;
    // Normals are stored as float32 in the TS (`Float32Array`), then read back.
    let p = |v: u32, a: usize| positions[v as usize * 3 + a] as f64;
    let mut front = vec![0u8; n];
    for t in 0..n {
        let (a, b, c) = (indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
        let (ux, uy, uz) = (p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2));
        let (vx, vy, vz) = (p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2));
        let nx = (uy * vz - uz * vy) as f32 as f64;
        let ny = (uz * vx - ux * vz) as f32 as f64;
        let nz = (ux * vy - uy * vx) as f32 as f64;
        front[t] = (nx * dir[0] + ny * dir[1] + nz * dir[2] > 0.0) as u8;
    }
    // buildEdgeAdjacency skips a degenerate side (a === b) before keying, so the table must too.
    let mut ids: FxMixHashMap<u64, u32> = FxMixHashMap::default();
    ids.reserve(n * 3 / 2 + 16);
    let mut ends: Vec<(u32, u32)> = Vec::new();
    let mut first: Vec<u32> = Vec::new();
    let mut count: Vec<u32> = Vec::new();
    let mut second: Vec<u32> = Vec::new();
    for t in 0..n {
        let (i0, i1, i2) = (indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
        for (a, b) in [(i0, i1), (i1, i2), (i2, i0)] {
            if a == b {
                continue;
            }
            let next = ends.len() as u32;
            let e = *ids.entry(crate::edges::key(a, b)) .or_insert(next);
            if e == next {
                ends.push((a, b));
                first.push(t as u32);
                second.push(u32::MAX);
                count.push(0);
            }
            if count[e as usize] == 1 {
                second[e as usize] = t as u32;
            }
            count[e as usize] += 1;
        }
    }
    let mut out: Vec<u32> = Vec::new();
    for e in 0..ends.len() {
        let keep = count[e] == 1 || count[e] > 2 || (count[e] == 2 && front[first[e] as usize] != front[second[e] as usize]);
        if keep {
            out.push(ends[e].0);
            out.push(ends[e].1);
        }
    }
    out
}

/// The webview's `segmentCoplanarFacets`: weld corners by `round(v / eps)`,
/// THREE-style normals, flood across shared canonical edges.
/// `corners` are vertex indices (3 per triangle); `pos` is xyz doubles per vertex.
pub fn canon_facets(pos: &[f64], corners: &[u32], eps: f64, cos_tol: f64, region: Option<&[f64]>) -> Vec<i32> {
    let n = corners.len() / 3;
    let bits = |v: f64| -> u64 {
        if v.is_nan() {
            0x7ff8_0000_0000_0000
        } else if v == 0.0 {
            0
        } else {
            v.to_bits()
        }
    };
    let mut canon: FxMixHashMap<[u64; 3], u32> = FxMixHashMap::default();
    canon.reserve(pos.len() / 3 + 16);
    let mut tri_canon: Vec<u32> = Vec::with_capacity(n * 3);
    let mut normals: Vec<f64> = Vec::with_capacity(n * 3);
    let mut next = 0u32;
    for t in 0..n {
        for k in 0..3 {
            let v = corners[t * 3 + k] as usize;
            let key = [bits(round(pos[v * 3] / eps)), bits(round(pos[v * 3 + 1] / eps)), bits(round(pos[v * 3 + 2] / eps))];
            let id = *canon.entry(key).or_insert_with(|| {
                next += 1;
                next - 1
            });
            tri_canon.push(id);
        }
        let g = |k: usize, a: usize| pos[corners[t * 3 + k] as usize * 3 + a];
        // cb = C - B, ab = A - B, cb.cross(ab), then normalize when lengthSq > 0 (THREE's operation order).
        let (cbx, cby, cbz) = (g(2, 0) - g(1, 0), g(2, 1) - g(1, 1), g(2, 2) - g(1, 2));
        let (abx, aby, abz) = (g(0, 0) - g(1, 0), g(0, 1) - g(1, 1), g(0, 2) - g(1, 2));
        let (mut x, mut y, mut z) = (cby * abz - cbz * aby, cbz * abx - cbx * abz, cbx * aby - cby * abx);
        let len_sq = x * x + y * y + z * z;
        if len_sq > 0.0 {
            let mut len = len_sq.sqrt();
            if len == 0.0 || len.is_nan() {
                len = 1.0;
            }
            let inv = 1.0 / len;
            x *= inv;
            y *= inv;
            z *= inv;
        }
        normals.extend_from_slice(&[x, y, z]);
    }
    // Edge table over canonical vertex ids (the TS keys by canonical pair).
    let table = EdgeTable::full(&tri_canon);
    let mut facet = vec![-1i32; n];
    let mut id = 0i32;
    let mut stack: Vec<u32> = Vec::new();
    for start in 0..n {
        if facet[start] != -1 {
            continue;
        }
        facet[start] = id;
        stack.push(start as u32);
        while let Some(t) = stack.pop() {
            let t = t as usize;
            for k in 0..3 {
                for &nt in table.edge_tris(table.side_edge[t * 3 + k]) {
                    let nt = nt as usize;
                    if nt == t || facet[nt] != -1 {
                        continue;
                    }
                    if let Some(r) = region {
                        if r[t] != r[nt] {
                            continue;
                        }
                    }
                    if dot3(&normals[t * 3..t * 3 + 3], &normals[nt * 3..nt * 3 + 3]) >= cos_tol {
                        facet[nt] = id;
                        stack.push(nt as u32);
                    }
                }
            }
        }
        id += 1;
    }
    facet
}
