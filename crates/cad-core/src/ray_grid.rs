//! `buildTriangleGrid` + `castRay` (`src/triangleRay.ts`): uniform-grid ray
//! casting over a welded mesh (DDA cell walk, Möller–Trumbore double-sided).
//! Builds the same grid bounds/dims/cell and per-cell triangle lists in the
//! same insertion order, and the ray walk keeps the TS operation order.

use crate::jsmath::round;
use std::cell::{Cell, RefCell};
const MAX_DIM: i32 = 64;

pub struct RayGrid {
    positions: Vec<f32>,
    indices: Vec<u32>,
    min: [f64; 3],
    cell: [f64; 3],
    dims: [i32; 3],
    cell_start: Vec<u32>,
    cell_tris: Vec<u32>,
    visited: RefCell<Vec<u32>>,
    stamp: Cell<u32>,
}

#[inline]
fn pos_at(positions: &[f32], idx: u64) -> f64 {
    if idx < positions.len() as u64 {
        positions[idx as usize] as f64
    } else {
        f64::NAN
    }
}

#[inline]
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 && (a.is_sign_negative() || b.is_sign_negative()) {
        -0.0
    } else if b < a {
        b
    } else {
        a
    }
}

#[inline]
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) {
        0.0
    } else if b > a {
        b
    } else {
        a
    }
}

impl RayGrid {
    pub fn build(positions: Vec<f32>, indices: Vec<u32>) -> RayGrid {
        let n_tri = indices.len() / 3;
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        let mut i = 0usize;
        while i < positions.len() {
            for a in 0..3usize {
                let v = pos_at(&positions, (i + a) as u64);
                if v < min[a] {
                    min[a] = v;
                }
                if v > max[a] {
                    max[a] = v;
                }
            }
            i += 3;
        }
        if n_tri == 0 || !min[0].is_finite() {
            return RayGrid {
                positions,
                indices,
                min: [0.0, 0.0, 0.0],
                cell: [1.0, 1.0, 1.0],
                dims: [1, 1, 1],
                cell_start: vec![0, 0],
                cell_tris: Vec::new(),
                visited: RefCell::new(Vec::new()),
                stamp: Cell::new(0),
            };
        }
        let per_axis = js_max(1.0, js_min(MAX_DIM as f64, round((n_tri as f64 / 2.0).cbrt()))) as i32;
        let mut dims = [per_axis, per_axis, per_axis];
        let mut cell = [1.0f64, 1.0, 1.0];
        for a in 0..3usize {
            let extent = max[a] - min[a];
            if extent <= 1e-12 {
                dims[a] = 1;
                cell[a] = 1.0;
            } else {
                cell[a] = extent / dims[a] as f64;
            }
        }
        let cell_count = dims[0] as usize * dims[1] as usize * dims[2] as usize;
        let mut counts = vec![0u32; cell_count + 1];
        let mut tri_ranges = vec![0u8; n_tri * 6];
        let clamp_cell = |v: f64, a: usize| -> f64 {
            let q = ((v - min[a]) / cell[a]).floor();
            if q < 0.0 {
                0.0
            } else if q > (dims[a] - 1) as f64 {
                (dims[a] - 1) as f64
            } else {
                q
            }
        };
        for t in 0..n_tri {
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for k in 0..3usize {
                let id = indices.get(t * 3 + k).copied().unwrap_or(u32::MAX);
                let base = id as u64 * 3;
                for a in 0..3usize {
                    let p = if id == u32::MAX { f64::NAN } else { pos_at(&positions, base + a as u64) };
                    if p < lo[a] {
                        lo[a] = p;
                    }
                    if p > hi[a] {
                        hi[a] = p;
                    }
                }
            }
            let c0 = [clamp_cell(lo[0], 0), clamp_cell(lo[1], 1), clamp_cell(lo[2], 2)];
            let c1 = [clamp_cell(hi[0], 0), clamp_cell(hi[1], 1), clamp_cell(hi[2], 2)];
            if c0.iter().any(|x| x.is_nan()) || c1.iter().any(|x| x.is_nan()) {
                // Not counted, so the fill pass must skip it too: an empty range
                // (lo > hi). The zeroed default 0..=0 would write into cell 0.
                tri_ranges[t * 6] = 1;
                continue;
            }
            let (x0, y0, z0) = (c0[0] as i32, c0[1] as i32, c0[2] as i32);
            let (x1, y1, z1) = (c1[0] as i32, c1[1] as i32, c1[2] as i32);
            tri_ranges[t * 6] = x0 as u8;
            tri_ranges[t * 6 + 1] = y0 as u8;
            tri_ranges[t * 6 + 2] = z0 as u8;
            tri_ranges[t * 6 + 3] = x1 as u8;
            tri_ranges[t * 6 + 4] = y1 as u8;
            tri_ranges[t * 6 + 5] = z1 as u8;
            for z in z0..=z1 {
                let zbase = dims[0] * dims[1] * z;
                for y in y0..=y1 {
                    let base_i = zbase + dims[0] * y;
                    for x in x0..=x1 {
                        counts[(base_i + x) as usize + 1] += 1;
                    }
                }
            }
        }
        for c in 1..=cell_count {
            counts[c] += counts[c - 1];
        }
        let cell_start = counts;
        let counts = &cell_start;
        let mut fill = counts[..cell_count].to_vec();
        let mut cell_tris = vec![0u32; counts[cell_count] as usize];
        for t in 0..n_tri {
            let x0 = tri_ranges[t * 6] as i32;
            let y0 = tri_ranges[t * 6 + 1] as i32;
            let z0 = tri_ranges[t * 6 + 2] as i32;
            let x1 = tri_ranges[t * 6 + 3] as i32;
            let y1 = tri_ranges[t * 6 + 4] as i32;
            let z1 = tri_ranges[t * 6 + 5] as i32;
            if x0 > x1 || y0 > y1 || z0 > z1 {
                continue;
            }
            for z in z0..=z1 {
                let zbase = dims[0] * dims[1] * z;
                for y in y0..=y1 {
                    let base_i = zbase + dims[0] * y;
                    for x in x0..=x1 {
                        let ci = (base_i + x) as usize;
                        let f = fill[ci] as usize;
                        cell_tris[f] = t as u32;
                        fill[ci] += 1;
                    }
                }
            }
        }
        RayGrid {
            positions,
            indices,
            min,
            cell,
            dims,
            cell_start,
            cell_tris,
            visited: RefCell::new(vec![0u32; n_tri]),
            stamp: Cell::new(0),
        }
    }

    pub fn min(&self) -> Vec<f64> {
        self.min.to_vec()
    }
    pub fn cell(&self) -> Vec<f64> {
        self.cell.to_vec()
    }
    pub fn dims(&self) -> Vec<i32> {
        self.dims.to_vec()
    }

    pub fn cast_ray(&self, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64) -> f64 {
        let o = [ox, oy, oz];
        let d = [dx, dy, dz];
        let mut t_enter = 0.0f64;
        let mut t_exit = f64::INFINITY;
        for a in 0..3usize {
            let lo = self.min[a];
            let hi = self.min[a] + self.cell[a] * self.dims[a] as f64;
            if d[a].abs() < 1e-15 {
                if o[a] < lo - 1e-9 || o[a] > hi + 1e-9 {
                    return f64::NAN;
                }
            } else {
                let mut t0 = (lo - o[a]) / d[a];
                let mut t1 = (hi - o[a]) / d[a];
                if t0 > t1 {
                    std::mem::swap(&mut t0, &mut t1);
                }
                t_enter = js_max(t_enter, t0);
                t_exit = js_min(t_exit, t1);
                if t_enter > t_exit {
                    return f64::NAN;
                }
            }
        }
        let start = [o[0] + d[0] * t_enter, o[1] + d[1] * t_enter, o[2] + d[2] * t_enter];
        let mut c = [0i32; 3];
        let mut step = [0i32; 3];
        let mut t_max = [f64::INFINITY; 3];
        let mut t_delta = [f64::INFINITY; 3];
        for a in 0..3usize {
            let cv = js_max(0.0, js_min((self.dims[a] - 1) as f64, ((start[a] - self.min[a]) / self.cell[a]).floor()));
            c[a] = cv as i32;
            if d[a].abs() < 1e-15 {
                continue;
            }
            step[a] = if d[a] > 0.0 { 1 } else { -1 };
            let next = self.min[a] + (c[a] as f64 + if step[a] > 0 { 1.0 } else { 0.0 }) * self.cell[a];
            t_max[a] = t_enter + (next - start[a]) / d[a];
            t_delta[a] = (self.cell[a] / d[a]).abs();
        }
        let mut best: Option<f64> = None;
        let mut visited = self.visited.borrow_mut();
        let mut stamp = self.stamp.get().wrapping_add(1);
        if stamp == 0 {
            visited.fill(0);
            stamp = 1;
        }
        self.stamp.set(stamp);
        loop {
            let ci = c[0] + self.dims[0] * (c[1] + self.dims[1] * c[2]);
            let start_i = self.cell_start[ci as usize] as usize;
            let end_i = self.cell_start[ci as usize + 1] as usize;
            for &tri in &self.cell_tris[start_i..end_i] {
                let slot = &mut visited[tri as usize];
                if *slot == stamp {
                    continue;
                }
                *slot = stamp;
                let t = self.intersect_triangle_idx(tri as usize, o, d);
                if let Some(t) = t {
                    if best.map_or(true, |b| t < b) {
                        best = Some(t);
                    }
                }
            }
            let a = if t_max[0] < t_max[1] {
                if t_max[0] < t_max[2] { 0 } else { 2 }
            } else if t_max[1] < t_max[2] {
                1
            } else {
                2
            };
            if let Some(b) = best {
                if b <= t_max[a] + 1e-9 {
                    return b;
                }
            }
            if step[a] == 0 || t_max[a] > t_exit {
                return best.unwrap_or(f64::NAN);
            }
            c[a] += step[a];
            if c[a] < 0 || c[a] >= self.dims[a] {
                return best.unwrap_or(f64::NAN);
            }
            t_max[a] += t_delta[a];
        }
    }

    #[inline]
    fn intersect_triangle_idx(&self, tri: usize, o: [f64; 3], d: [f64; 3]) -> Option<f64> {
        let p = &self.positions;
        let ix = &self.indices;
        let id = |k: usize| -> u32 { ix.get(tri * 3 + k).copied().unwrap_or(u32::MAX) };
        let i0 = id(0);
        let i1 = id(1);
        let i2 = id(2);
        let base = |v: u32| -> u64 { v as u64 * 3 };
        let pa = |v: u32, a: usize| -> f64 {
            if v == u32::MAX { f64::NAN } else { pos_at(p, base(v) + a as u64) }
        };
        let ax = pa(i0, 0);
        let ay = pa(i0, 1);
        let az = pa(i0, 2);
        let bx = pa(i1, 0);
        let by = pa(i1, 1);
        let bz = pa(i1, 2);
        let cx = pa(i2, 0);
        let cy = pa(i2, 1);
        let cz = pa(i2, 2);
        let e1x = bx - ax;
        let e1y = by - ay;
        let e1z = bz - az;
        let e2x = cx - ax;
        let e2y = cy - ay;
        let e2z = cz - az;
        let px = d[1] * e2z - d[2] * e2y;
        let py = d[2] * e2x - d[0] * e2z;
        let pz = d[0] * e2y - d[1] * e2x;
        let det = e1x * px + e1y * py + e1z * pz;
        if det.abs() < 1e-14 {
            return None;
        }
        let inv = 1.0 / det;
        let tx = o[0] - ax;
        let ty = o[1] - ay;
        let tz = o[2] - az;
        let u = (tx * px + ty * py + tz * pz) * inv;
        if u < -1e-9 || u > 1.0 + 1e-9 {
            return None;
        }
        let qx = ty * e1z - tz * e1y;
        let qy = tz * e1x - tx * e1z;
        let qz = tx * e1y - ty * e1x;
        let v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if v < -1e-9 || u + v > 1.0 + 1e-9 {
            return None;
        }
        let t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if t > 1e-9 {
            Some(t)
        } else {
            None
        }
    }
}
