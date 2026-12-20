//! `triangleMassProperties` (`src/triangleMassProperties.ts`) and its indexed
//! sibling used by `meshInspection.mass`: signed-tetrahedra volume, surface
//! area and both centroids over a triangle soup (or an indexed triangle
//! subset), plus the `watertight` flag from welding the soup and checking
//! that no boundary edge remains. Arithmetic keeps the TS operation order and
//! uses `jsmath::hypot3` so every field is bit-identical. The weld tolerance
//! arrives as `inv` computed by the caller (`1 / epsilon`), matching
//! `weldTriangleSoup(Float32Array.from(soup))` exactly.

use crate::edges;
use crate::jsmath::hypot3;
use crate::weld;

pub struct TriangleMassProps {
    pub volume: f64,
    pub area: f64,
    pub volume_centroid: [f64; 3],
    pub area_centroid: [f64; 3],
    pub watertight: bool,
}

struct Integration {
    volume_sum: f64,
    area: f64,
    vc: [f64; 3],
    ac: [f64; 3],
}

/// The per-triangle integration pass over `len` values (trailing values that
/// do not fill a triangle are ignored, as the TS loop's `i + 8 < soup.length`).
fn integrate_values<F: Fn(usize) -> f64>(len: usize, get: F) -> Option<Integration> {
    let full = len - (len % 9);
    let mut volume_sum = 0.0f64;
    let mut area = 0.0f64;
    let mut vc = [0.0f64; 3];
    let mut ac = [0.0f64; 3];
    let mut i = 0usize;
    while i < full {
        let ax = get(i);
        let ay = get(i + 1);
        let az = get(i + 2);
        let bx = get(i + 3);
        let by = get(i + 4);
        let bz = get(i + 5);
        let cx = get(i + 6);
        let cy = get(i + 7);
        let cz = get(i + 8);
        if !(ax.is_finite() && ay.is_finite() && az.is_finite()
            && bx.is_finite() && by.is_finite() && bz.is_finite()
            && cx.is_finite() && cy.is_finite() && cz.is_finite())
        {
            return None;
        }
        let vol = (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6.0;
        let abx = bx - ax;
        let aby = by - ay;
        let abz = bz - az;
        let adx = cx - ax;
        let ady = cy - ay;
        let adz = cz - az;
        let ar = hypot3(aby * adz - abz * ady, abz * adx - abx * adz, abx * ady - aby * adx) / 2.0;
        volume_sum += vol;
        area += ar;
        let s0 = ax + bx + cx;
        let s1 = ay + by + cy;
        let s2 = az + bz + cz;
        vc[0] += vol * s0 / 4.0;
        vc[1] += vol * s1 / 4.0;
        vc[2] += vol * s2 / 4.0;
        ac[0] += ar * s0 / 3.0;
        ac[1] += ar * s1 / 3.0;
        ac[2] += ar * s2 / 3.0;
        i += 9;
    }
    Some(Integration { volume_sum, area, vc, ac })
}

fn finish(integ: Integration, welded_soup: &[f32], inv: f64) -> TriangleMassProps {
    let area_centroid = [
        if integ.area > 0.0 { integ.ac[0] / integ.area } else { 0.0 },
        if integ.area > 0.0 { integ.ac[1] / integ.area } else { 0.0 },
        if integ.area > 0.0 { integ.ac[2] / integ.area } else { 0.0 },
    ];
    let volume_centroid = if integ.volume_sum.abs() > 1e-12 {
        [
            integ.vc[0] / integ.volume_sum,
            integ.vc[1] / integ.volume_sum,
            integ.vc[2] / integ.volume_sum,
        ]
    } else {
        area_centroid
    };
    let welded = weld::weld(welded_soup, inv);
    let census = edges::edge_census_all(&welded.indices);
    TriangleMassProps {
        volume: integ.volume_sum.abs(),
        area: integ.area,
        volume_centroid,
        area_centroid,
        watertight: census[0] == 0,
    }
}

/// `triangleMassProperties(soup)` when the caller already holds a `Float32Array`.
pub fn from_soup_f32(soup: &[f32], inv: f64) -> Option<TriangleMassProps> {
    let integ = integrate_values(soup.len(), |i| soup[i] as f64)?;
    Some(finish(integ, soup, inv))
}

/// `triangleMassProperties(soup)` from a flat f64 slice; the weld still uses
/// the `Float32Array.from(soup)` rounding for its copy.
pub fn from_soup_f64(soup: &[f64], inv: f64) -> Option<TriangleMassProps> {
    let integ = integrate_values(soup.len(), |i| soup[i])?;
    let full = soup.len() - (soup.len() % 9);
    let welded_soup: Vec<f32> = soup[..full].iter().map(|&v| v as f32).collect();
    Some(finish(integ, &welded_soup, inv))
}

/// `triangleMassProperties` over the triangles of an indexed mesh: `all`
/// selects every triangle in index order, otherwise `triangles` lists them
/// explicitly (an empty list means empty geometry). Returns `None` for a
/// malformed index or non-finite coordinate so the TS path can take over.
pub fn from_indexed(
    positions: &[f32],
    indices: &[u32],
    triangles: &[u32],
    all: bool,
    inv: f64,
) -> Option<TriangleMassProps> {
    let tri_count = indices.len() / 3;
    let vertex_count = positions.len() / 3;
    let selected = if all { tri_count } else { triangles.len() };
    let mut soup: Vec<f32> = Vec::with_capacity(selected * 9);
    let mut push_tri = |t: u32| -> Option<()> {
        let t = t as usize;
        if t >= tri_count {
            return None;
        }
        let base = t * 3;
        for k in 0..3 {
            let v = *indices.get(base + k)? as usize;
            if v >= vertex_count {
                return None;
            }
            let p = v * 3;
            if p + 2 >= positions.len() {
                return None;
            }
            soup.push(positions[p]);
            soup.push(positions[p + 1]);
            soup.push(positions[p + 2]);
        }
        Some(())
    };
    if all {
        for t in 0..tri_count as u32 {
            push_tri(t)?;
        }
    } else {
        for &t in triangles {
            push_tri(t)?;
        }
    }
    let integ = integrate_values(soup.len(), |i| soup[i] as f64)?;
    Some(finish(integ, &soup, inv))
}
