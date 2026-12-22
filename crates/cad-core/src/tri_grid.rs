//! `buildTriangleGrid3D` + `nearestOnGrid` + `closestPointOnTriangle`
//! (`src/triangleDistance.ts`), batched over many query points. The caller
//! (`meshDeviation.ts`) only sends finite positions and in-range indices, so
//! `Math.min/max` need no NaN handling; the arithmetic keeps the TS operation
//! order (wasm has no implicit FMA), so every distance is bit-identical.

use crate::jsmath::{hypot3, max, min};

pub struct TriGrid {
    positions: Vec<f64>,
    indices: Vec<u32>,
    tri_count: usize,
    min: [f64; 3],
    cell: f64,
    dims: [i64; 3],
    cell_start: Vec<u32>,
    cell_tris: Vec<u32>,
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn closest_d2(
    px: f64, py: f64, pz: f64,
    ax: f64, ay: f64, az: f64,
    bx: f64, by: f64, bz: f64,
    cx: f64, cy: f64, cz: f64,
) -> f64 {
    let (abx, aby, abz) = (bx - ax, by - ay, bz - az);
    let (acx, acy, acz) = (cx - ax, cy - ay, cz - az);
    let (apx, apy, apz) = (px - ax, py - ay, pz - az);
    let d1 = abx * apx + aby * apy + abz * apz;
    let d2 = acx * apx + acy * apy + acz * apz;
    let (qx, qy, qz);
    if d1 <= 0.0 && d2 <= 0.0 {
        qx = ax; qy = ay; qz = az;
    } else {
        let (bpx, bpy, bpz) = (px - bx, py - by, pz - bz);
        let d3 = abx * bpx + aby * bpy + abz * bpz;
        let d4 = acx * bpx + acy * bpy + acz * bpz;
        if d3 >= 0.0 && d4 <= d3 {
            qx = bx; qy = by; qz = bz;
        } else {
            let vc = d1 * d4 - d3 * d2;
            if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
                let v = d1 / (d1 - d3);
                qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz;
            } else {
                let (cpx, cpy, cpz) = (px - cx, py - cy, pz - cz);
                let d5 = abx * cpx + aby * cpy + abz * cpz;
                let d6 = acx * cpx + acy * cpy + acz * cpz;
                if d6 >= 0.0 && d5 <= d6 {
                    qx = cx; qy = cy; qz = cz;
                } else {
                    let vb = d5 * d2 - d1 * d6;
                    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
                        let w = d2 / (d2 - d6);
                        qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz;
                    } else {
                        let va = d3 * d6 - d5 * d4;
                        if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
                            let w = (d4 - d3) / (d4 - d3 + (d5 - d6));
                            qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz);
                        } else {
                            let denom = va + vb + vc;
                            #[allow(clippy::neg_cmp_op_on_partial_ord)]
                            if !(denom.abs() > 0.0) {
                                qx = ax; qy = ay; qz = az;
                            } else {
                                let v = vb / denom;
                                let w = vc / denom;
                                qx = ax + abx * v + acx * w;
                                qy = ay + aby * v + acy * w;
                                qz = az + abz * v + acz * w;
                            }
                        }
                    }
                }
            }
        }
    }
    let (dx, dy, dz) = (px - qx, py - qy, pz - qz);
    dx * dx + dy * dy + dz * dz
}

impl TriGrid {
    pub fn build(positions: Vec<f64>, indices: Vec<u32>, max_cells: f64) -> TriGrid {
        let tri_count = indices.len() / 3;
        let mut mn = [f64::INFINITY; 3];
        let mut mx = [f64::NEG_INFINITY; 3];
        let mut extent_sum = 0.0f64;
        for t in 0..tri_count {
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for k in 0..3 {
                let v = indices[t * 3 + k] as usize * 3;
                for a in 0..3 {
                    let c = positions[v + a];
                    if c < lo[a] { lo[a] = c; }
                    if c > hi[a] { hi[a] = c; }
                }
            }
            extent_sum += max(max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]);
            for a in 0..3 {
                if lo[a] < mn[a] { mn[a] = lo[a]; }
                if hi[a] > mx[a] { mx[a] = hi[a]; }
            }
        }
        if tri_count == 0 {
            return TriGrid { positions, indices, tri_count, min: [0.0; 3], cell: 1.0, dims: [1, 1, 1], cell_start: vec![0, 0], cell_tris: Vec::new() };
        }
        let size = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
        let mut diag = hypot3(size[0], size[1], size[2]);
        if diag == 0.0 || diag.is_nan() { diag = 1.0; }
        let mut cell = max(extent_sum / tri_count as f64, diag * 1e-6);
        let dims: [i64; 3];
        loop {
            let mut df = [0f64; 3];
            for a in 0..3 {
                let mut c = (size[a] / cell).ceil();
                if c == 0.0 || c.is_nan() { c = 1.0; }
                df[a] = max(1.0, c);
            }
            if df[0] * df[1] * df[2] <= max_cells {
                dims = [df[0] as i64, df[1] as i64, df[2] as i64];
                break;
            }
            cell *= 1.5;
        }
        let cell_count = (dims[0] * dims[1] * dims[2]) as usize;
        let clamp_idx = |v: f64, a: usize| -> i64 { min((dims[a] - 1) as f64, max(0.0, ((v - mn[a]) / cell).floor())) as i64 };
        let mut counts = vec![0u32; cell_count + 1];
        let mut range = vec![0i64; tri_count * 6];
        for t in 0..tri_count {
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for k in 0..3 {
                let v = indices[t * 3 + k] as usize * 3;
                for a in 0..3 {
                    let c = positions[v + a];
                    if c < lo[a] { lo[a] = c; }
                    if c > hi[a] { hi[a] = c; }
                }
            }
            for a in 0..3 {
                range[t * 6 + a] = clamp_idx(lo[a], a);
                range[t * 6 + 3 + a] = clamp_idx(hi[a], a);
            }
            let r = &range[t * 6..t * 6 + 6];
            for i in r[0]..=r[3] {
                for j in r[1]..=r[4] {
                    for k in r[2]..=r[5] {
                        counts[((i * dims[1] + j) * dims[2] + k + 1) as usize] += 1;
                    }
                }
            }
        }
        for c in 1..=cell_count {
            counts[c] += counts[c - 1];
        }
        let mut fill: Vec<u32> = counts[..cell_count].to_vec();
        let mut cell_tris = vec![0u32; counts[cell_count] as usize];
        for t in 0..tri_count {
            let r = &range[t * 6..t * 6 + 6];
            for i in r[0]..=r[3] {
                for j in r[1]..=r[4] {
                    for k in r[2]..=r[5] {
                        let f = &mut fill[((i * dims[1] + j) * dims[2] + k) as usize];
                        cell_tris[*f as usize] = t as u32;
                        *f += 1;
                    }
                }
            }
        }
        TriGrid { positions, indices, tri_count, min: mn, cell, dims, cell_start: counts, cell_tris }
    }

    pub fn triangle_count(&self) -> usize {
        self.tri_count
    }

    #[inline]
    fn scan_cell(&self, c: usize, p: [f64; 3], best_d2: &mut f64) {
        let pos = &self.positions;
        let idx = &self.indices;
        for &t in &self.cell_tris[self.cell_start[c] as usize..self.cell_start[c + 1] as usize] {
            let t = t as usize;
            let a = idx[t * 3] as usize * 3;
            let b = idx[t * 3 + 1] as usize * 3;
            let cc = idx[t * 3 + 2] as usize * 3;
            let d2 = closest_d2(
                p[0], p[1], p[2],
                pos[a], pos[a + 1], pos[a + 2],
                pos[b], pos[b + 1], pos[b + 2],
                pos[cc], pos[cc + 1], pos[cc + 2],
            );
            if d2 < *best_d2 {
                *best_d2 = d2;
            }
        }
    }

    /// `nearestOnGrid(grid, p).distance`; `None` for an empty grid.
    pub fn nearest(&self, p: [f64; 3]) -> Option<f64> {
        if self.tri_count == 0 {
            return None;
        }
        let dims = self.dims;
        let cell = self.cell;
        let mn = self.min;
        let mut ci = [0i64; 3];
        for a in 0..3 {
            ci[a] = min((dims[a] - 1) as f64, max(0.0, ((p[a] - mn[a]) / cell).floor())) as i64;
        }
        let max_r = dims[0].max(dims[1]).max(dims[2]);
        let mut best_d2 = f64::INFINITY;
        for r in 0..=max_r {
            // Any hit makes this finite: positions are finite, and a NaN distance never wins.
            if best_d2 < f64::INFINITY {
                let s = r - 1;
                let mut bound = f64::INFINITY;
                for a in 0..3 {
                    if ci[a] - s > 0 {
                        bound = min(bound, p[a] - (mn[a] + (ci[a] - s) as f64 * cell));
                    }
                    if ci[a] + s < dims[a] - 1 {
                        bound = min(bound, mn[a] + (ci[a] + s + 1) as f64 * cell - p[a]);
                    }
                }
                if bound == f64::INFINITY || best_d2.sqrt() <= bound {
                    break;
                }
            }
            // Only the shell cells at Chebyshev radius r, in ascending (i, j, k): a
            // row on an i or j face of the box is walked whole, any other row holds
            // just its two end cells.
            for i in (ci[0] - r).max(0)..=(ci[0] + r).min(dims[0] - 1) {
                let on_i = (i - ci[0]).abs() == r;
                for j in (ci[1] - r).max(0)..=(ci[1] + r).min(dims[1] - 1) {
                    let row = (i * dims[1] + j) * dims[2];
                    if on_i || (j - ci[1]).abs() == r {
                        for k in (ci[2] - r).max(0)..=(ci[2] + r).min(dims[2] - 1) {
                            self.scan_cell((row + k) as usize, p, &mut best_d2);
                        }
                    } else {
                        if ci[2] - r >= 0 {
                            self.scan_cell((row + ci[2] - r) as usize, p, &mut best_d2);
                        }
                        if ci[2] + r < dims[2] {
                            self.scan_cell((row + ci[2] + r) as usize, p, &mut best_d2);
                        }
                    }
                }
            }
        }
        Some(best_d2.sqrt())
    }
}
