//! `clipTrianglesToPlane` (`src/drawingSection.ts`): clip a welded triangle
//! mesh to one side of a plane, welding retained/intersection vertices by the
//! same rounded spatial key as the TS `Map<string, number>`, and collect the
//! unique cut segments. All arithmetic keeps the TS operation order so the
//! output mesh, face ids, cut points and `crossed` flag are bit-identical.

use crate::fxhash::{FxHashSet, FxMixHashMap};
use crate::jsmath::{hypot3, round};
use crate::weld::key_bits;

pub struct ClippedMesh {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub triangle_face: Vec<u32>,
    pub cut_segments: Vec<f64>,
    pub crossed: bool,
    pub has_face: bool,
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

#[inline]
fn pos_at(positions: &[f32], idx: u64) -> f64 {
    match usize::try_from(idx) {
        Ok(i) if i < positions.len() => positions[i] as f64,
        _ => f64::NAN,
    }
}

#[inline]
fn source_vertex(positions: &[f32], id: u32) -> [f64; 3] {
    let base = id as u64 * 3;
    [pos_at(positions, base), pos_at(positions, base + 1), pos_at(positions, base + 2)]
}

#[inline]
fn lerp(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

#[inline]
fn key_for(p: [f64; 3], scale: f64) -> [u64; 3] {
    [
        key_bits(round(p[0] * scale)),
        key_bits(round(p[1] * scale)),
        key_bits(round(p[2] * scale)),
    ]
}

fn add_vertex(
    out: &mut Vec<f32>,
    map: &mut FxMixHashMap<[u64; 3], u32>,
    p: [f64; 3],
    weld_scale: f64,
) -> u32 {
    let key = key_for(p, weld_scale);
    if let Some(&idx) = map.get(&key) {
        return idx;
    }
    let idx = (out.len() / 3) as u32;
    out.push(p[0] as f32);
    out.push(p[1] as f32);
    out.push(p[2] as f32);
    map.insert(key, idx);
    idx
}

pub fn clip_triangles_to_plane(
    positions: &[f32],
    indices: &[u32],
    triangle_face: &[u32],
    has_face: bool,
    origin: [f64; 3],
    normal: [f64; 3],
    flip: bool,
) -> Option<ClippedMesh> {
    let len = hypot3(normal[0], normal[1], normal[2]);
    let n = if len > 0.0 {
        [normal[0] / len, normal[1] / len, normal[2] / len]
    } else {
        [0.0, 0.0, 0.0]
    };
    if n[0] == 0.0 && n[1] == 0.0 && n[2] == 0.0 {
        return None;
    }
    let sign = if flip { 1.0 } else { -1.0 };
    let signed = |p: [f64; 3]| -> f64 {
        let dot = (p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1] + (p[2] - origin[2]) * n[2];
        sign * dot
    };

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut min_z = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut max_z = f64::NEG_INFINITY;
    let mut i = 0usize;
    while i + 2 < positions.len() {
        let x = positions[i] as f64;
        let y = positions[i + 1] as f64;
        let z = positions[i + 2] as f64;
        min_x = js_min(min_x, x);
        max_x = js_max(max_x, x);
        min_y = js_min(min_y, y);
        max_y = js_max(max_y, y);
        min_z = js_min(min_z, z);
        max_z = js_max(max_z, z);
        i += 3;
    }
    let diag = if min_x.is_finite() {
        hypot3(max_x - min_x, max_y - min_y, max_z - min_z)
    } else {
        0.0
    };
    let eps = js_max(1e-9, diag * 1e-9);
    let weld_scale = 1.0 / js_max(1e-9, diag * 1e-7);

    let mut out_positions: Vec<f32> = Vec::new();
    let mut out_indices: Vec<u32> = Vec::new();
    let mut out_face: Vec<u32> = Vec::new();
    let mut vertex_index: FxMixHashMap<[u64; 3], u32> = FxMixHashMap::default();
    vertex_index.reserve(positions.len() / 3 + 16);

    let mut cut_segments: Vec<f64> = Vec::new();
    let mut cut_seen: FxHashSet<([u64; 3], [u64; 3])> = FxHashSet::default();
    let triangle_count = indices.len() / 3;
    let mut crossed = false;

    for t in 0..triangle_count {
        let ids = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
        let ps = [
            source_vertex(positions, ids[0]),
            source_vertex(positions, ids[1]),
            source_vertex(positions, ids[2]),
        ];
        let ds = [signed(ps[0]), signed(ps[1]), signed(ps[2])];
        let all_kept = ds[0] >= -eps && ds[1] >= -eps && ds[2] >= -eps;
        if all_kept {
            let v0 = add_vertex(&mut out_positions, &mut vertex_index, ps[0], weld_scale);
            let v1 = add_vertex(&mut out_positions, &mut vertex_index, ps[1], weld_scale);
            let v2 = add_vertex(&mut out_positions, &mut vertex_index, ps[2], weld_scale);
            out_indices.push(v0);
            out_indices.push(v1);
            out_indices.push(v2);
            if has_face {
                out_face.push(triangle_face.get(t).copied().unwrap_or(0));
            }
            continue;
        }
        let all_dropped = ds[0] <= eps && ds[1] <= eps && ds[2] <= eps;
        if all_dropped {
            continue;
        }

        let mut poly: [[f64; 3]; 4] = [[0.0; 3]; 4];
        let mut poly_len = 0usize;
        let mut crossings = 0u32;
        for k in 0..3 {
            let a = ps[k];
            let b = ps[(k + 1) % 3];
            let da = ds[k];
            let db = ds[(k + 1) % 3];
            if da >= -eps {
                poly[poly_len] = a;
                poly_len += 1;
            }
            if (da > eps && db < -eps) || (da < -eps && db > eps) {
                let tt = da / (da - db);
                poly[poly_len] = lerp(a, b, tt);
                poly_len += 1;
                crossings += 1;
            }
        }
        if crossings > 0 {
            crossed = true;
        }
        if poly_len < 3 {
            continue;
        }

        let mut inter = [[0.0f64; 3]; 2];
        let mut inter_count = 0usize;
        for k in 0..3 {
            let a = ps[k];
            let b = ps[(k + 1) % 3];
            let da = ds[k];
            let db = ds[(k + 1) % 3];
            if (da > eps && db < -eps) || (da < -eps && db > eps) {
                let tt = da / (da - db);
                if inter_count < 2 {
                    inter[inter_count] = lerp(a, b, tt);
                }
                inter_count += 1;
            }
        }
        if inter_count == 2 {
            let a = inter[0];
            let b = inter[1];
            let ka = key_for(a, weld_scale);
            let kb = key_for(b, weld_scale);
            let sk = if ka < kb { (ka, kb) } else { (kb, ka) };
            if ka != kb && cut_seen.insert(sk) {
                cut_segments.extend_from_slice(&[a[0], a[1], a[2], b[0], b[1], b[2]]);
            }
        }
        let face = if has_face { triangle_face.get(t).copied().unwrap_or(0) } else { 0 };
        let mut k = 1usize;
        while k + 1 < poly_len {
            let v0 = add_vertex(&mut out_positions, &mut vertex_index, poly[0], weld_scale);
            let v1 = add_vertex(&mut out_positions, &mut vertex_index, poly[k], weld_scale);
            let v2 = add_vertex(&mut out_positions, &mut vertex_index, poly[k + 1], weld_scale);
            out_indices.push(v0);
            out_indices.push(v1);
            out_indices.push(v2);
            if has_face {
                out_face.push(face);
            }
            k += 1;
        }
    }
    Some(ClippedMesh { positions: out_positions, indices: out_indices, triangle_face: out_face, cut_segments, crossed, has_face })
}
