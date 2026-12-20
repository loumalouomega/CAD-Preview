//! Indexed-triangle loops shared by `meshComponents.ts` (`boundsOfTriangles`,
//! `areaOfTriangles`). Every accessor mirrors JS reading past the end
//! (`undefined`): out-of-range vertex ids become NaN, and bounds comparisons
//! simply skip NaN while the arithmetic sums propagate it.

use crate::jsmath::hypot3;

#[inline]
fn pos_at(positions: &[f32], id: u32, axis: u32) -> f64 {
    let idx = id as u64 * 3 + axis as u64;
    if idx < positions.len() as u64 {
        positions[idx as usize] as f64
    } else {
        f64::NAN
    }
}

#[inline]
fn index_at(indices: &[u32], idx: u64) -> Option<u32> {
    if idx < indices.len() as u64 {
        indices.get(idx as usize).copied()
    } else {
        None
    }
}

#[inline]
fn coord(positions: &[f32], id: Option<u32>, axis: u32) -> f64 {
    match id {
        Some(id) => pos_at(positions, id, axis),
        None => f64::NAN,
    }
}

/// `[minX, minY, minZ, maxX, maxY, maxZ]`, or an empty vector when
/// `triangles` is empty (the TS function returns `undefined` there).
pub fn bounds_of_triangles(positions: &[f32], indices: &[u32], triangles: &[u32]) -> Vec<f64> {
    if triangles.is_empty() {
        return Vec::new();
    }
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for &t in triangles {
        let base = t as u64 * 3;
        for c in 0..3u64 {
            let Some(id) = index_at(indices, base + c) else {
                continue;
            };
            for axis in 0..3u32 {
                let v = pos_at(positions, id, axis);
                if v < min[axis as usize] {
                    min[axis as usize] = v;
                }
                if v > max[axis as usize] {
                    max[axis as usize] = v;
                }
            }
        }
    }
    vec![min[0], min[1], min[2], max[0], max[1], max[2]]
}

pub fn area_of_triangles(positions: &[f32], indices: &[u32], triangles: &[u32]) -> f64 {
    let mut sum = 0.0f64;
    for &t in triangles {
        let base = t as u64 * 3;
        let i0 = index_at(indices, base);
        let i1 = index_at(indices, base + 1);
        let i2 = index_at(indices, base + 2);
        let ax = coord(positions, i0, 0);
        let ay = coord(positions, i0, 1);
        let az = coord(positions, i0, 2);
        let bx = coord(positions, i1, 0);
        let by = coord(positions, i1, 1);
        let bz = coord(positions, i1, 2);
        let cx = coord(positions, i2, 0);
        let cy = coord(positions, i2, 1);
        let cz = coord(positions, i2, 2);
        let ux = bx - ax;
        let uy = by - ay;
        let uz = bz - az;
        let vx = cx - ax;
        let vy = cy - ay;
        let vz = cz - az;
        let cxp = uy * vz - uz * vy;
        let cyp = uz * vx - ux * vz;
        let czp = ux * vy - uy * vx;
        sum += hypot3(cxp, cyp, czp) / 2.0;
    }
    sum
}
