//! `sampleSurface` (`src/meshDeviation.ts`): the area-weighted stratified
//! deterministic point sampler. Accumulates per-triangle areas over the full
//! triangle list, then walks the cumulative-area targets with the R2
//! low-discrepancy sequence. Keeps the TS operation order (including the
//! `0.5 * Math.hypot(...)` area and the point interpolation) so sample points
//! and triangle ids are bit-identical.

use crate::jsmath::hypot3;

pub struct Samples {
    pub points: Vec<f64>,
    pub triangles: Vec<u32>,
}

macro_rules! sample_impl {
    ($name:ident, $ty:ty) => {
        pub fn $name(positions: &[$ty], indices: &[u32], count: u32, a1: f64, a2: f64) -> Option<Samples> {
            let n = indices.len() / 3;
            if n == 0 || count == 0 {
                return Some(Samples { points: Vec::new(), triangles: Vec::new() });
            }
            let pos_len = positions.len() as u64;
            for &id in indices.iter().take(n * 3) {
                if id as u64 * 3 + 2 >= pos_len {
                    return None;
                }
            }
            let mut cum: Vec<f64> = Vec::with_capacity(n);
            let mut total = 0.0f64;
            // Every id used below was range-checked above, so the unchecked reads cannot be out of bounds.
            for t in 0..n {
                let base = t * 3;
                let (a, b, c) = unsafe {
                    (
                        *indices.get_unchecked(base) as usize * 3,
                        *indices.get_unchecked(base + 1) as usize * 3,
                        *indices.get_unchecked(base + 2) as usize * 3,
                    )
                };
                let ax = unsafe { *positions.get_unchecked(a) } as f64;
                let ay = unsafe { *positions.get_unchecked(a + 1) } as f64;
                let az = unsafe { *positions.get_unchecked(a + 2) } as f64;
                let bx = unsafe { *positions.get_unchecked(b) } as f64;
                let by = unsafe { *positions.get_unchecked(b + 1) } as f64;
                let bz = unsafe { *positions.get_unchecked(b + 2) } as f64;
                let cx = unsafe { *positions.get_unchecked(c) } as f64;
                let cy = unsafe { *positions.get_unchecked(c + 1) } as f64;
                let cz = unsafe { *positions.get_unchecked(c + 2) } as f64;
                let ux = bx - ax;
                let uy = by - ay;
                let uz = bz - az;
                let vx = cx - ax;
                let vy = cy - ay;
                let vz = cz - az;
                let area = 0.5 * hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
                total += area;
                cum.push(total);
            }
            if !(total > 0.0) {
                return Some(Samples { points: Vec::new(), triangles: Vec::new() });
            }
            let cnt = count as usize;
            let mut points: Vec<f64> = vec![0.0; cnt * 3];
            let mut triangles: Vec<u32> = vec![0; cnt];
            let mut t = 0usize;
            for k in 0..cnt {
                let target = ((k as f64 + 0.5) / count as f64) * total;
                while t < n - 1 && cum[t] < target {
                    t += 1;
                }
                let kf = k as f64 + 1.0;
                let mut r1 = (0.5 + a1 * kf) % 1.0;
                let mut r2 = (0.5 + a2 * kf) % 1.0;
                if r1 + r2 > 1.0 {
                    r1 = 1.0 - r1;
                    r2 = 1.0 - r2;
                }
                let base = t * 3;
                let (a, b, c) = unsafe {
                    (
                        *indices.get_unchecked(base) as usize * 3,
                        *indices.get_unchecked(base + 1) as usize * 3,
                        *indices.get_unchecked(base + 2) as usize * 3,
                    )
                };
                let w0 = 1.0 - r1 - r2;
                points[k * 3] = w0 * unsafe { *positions.get_unchecked(a) } as f64
                    + r1 * unsafe { *positions.get_unchecked(b) } as f64
                    + r2 * unsafe { *positions.get_unchecked(c) } as f64;
                points[k * 3 + 1] = w0 * unsafe { *positions.get_unchecked(a + 1) } as f64
                    + r1 * unsafe { *positions.get_unchecked(b + 1) } as f64
                    + r2 * unsafe { *positions.get_unchecked(c + 1) } as f64;
                points[k * 3 + 2] = w0 * unsafe { *positions.get_unchecked(a + 2) } as f64
                    + r1 * unsafe { *positions.get_unchecked(b + 2) } as f64
                    + r2 * unsafe { *positions.get_unchecked(c + 2) } as f64;
                triangles[k] = t as u32;
            }
            Some(Samples { points, triangles })
        }
    };
}

sample_impl!(sample_surface_f32, f32);
sample_impl!(sample_surface_f64, f64);
