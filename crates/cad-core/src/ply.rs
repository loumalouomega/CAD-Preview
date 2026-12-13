//! `parsePly` (`src/plyParser.ts`) body readers. The TS parses the header; this
//! reads the body for layouts it can prove it reproduces: the first `vertex`
//! element has scalar `x`, `y`, `z` once each, the first `face` element has
//! exactly one `vertex_indices` (else `vertex_index`) list. Anything else, a
//! non-ASCII or `0x` ASCII body, an unknown binary type, or an ASCII file cut
//! mid-record returns None and the TS parser runs.
//!
//! Layout (Int32Array): per element `[role, propCount]` then per property
//! `[isList, typeCode, countTypeCode, role]`; counts come as f64 (NaN allowed).
//! element role: 0 other, 1 vertex, 2 face. property role: 1 x, 2 y, 3 z, 4 face indices.
//! type codes: 0 i8, 1 u8, 2 i16, 3 u16, 4 i32, 5 u32, 6 f32, 7 f64, -1 unknown.

use crate::jsnum::{is_js_space, number, parse_int, Num};

pub struct PlyMesh {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
}

struct Prop {
    is_list: bool,
    ty: i32,
    count_ty: i32,
    role: i32,
}

struct Element {
    role: i32,
    count: f64,
    props: Vec<Prop>,
}

fn decode(layout: &[i32], counts: &[f64]) -> Vec<Element> {
    let mut out = Vec::new();
    let mut i = 0;
    for &count in counts {
        let role = layout[i];
        let n = layout[i + 1] as usize;
        i += 2;
        let mut props = Vec::with_capacity(n);
        for _ in 0..n {
            props.push(Prop { is_list: layout[i] != 0, ty: layout[i + 1], count_ty: layout[i + 2], role: layout[i + 3] });
            i += 4;
        }
        out.push(Element { role, count, props });
    }
    out
}

fn size_of(ty: i32) -> usize {
    match ty {
        0 | 1 => 1,
        2 | 3 => 2,
        4 | 5 | 6 => 4,
        _ => 8,
    }
}

#[inline]
fn finish(positions: Vec<f32>, indices: Vec<u32>) -> Option<PlyMesh> {
    Some(PlyMesh { positions, indices })
}

/// `Number(record.x) || 0`, as float32.
#[inline]
fn coord(v: f64) -> f32 {
    if v == 0.0 || v.is_nan() {
        0.0
    } else {
        v as f32
    }
}

/// `emitFace`: skip when fewer than 3 or any index is out of range (NaN passes, as in the TS); fan-triangulate.
fn emit_face(raw: &[f64], vertex_count: usize, indices: &mut Vec<u32>) {
    if raw.len() < 3 {
        return;
    }
    let vc = vertex_count as f64;
    if raw.iter().any(|&i| i < 0.0 || i >= vc) {
        return;
    }
    for k in 1..raw.len() - 1 {
        indices.push(raw[0] as u32);
        indices.push(raw[k] as u32);
        indices.push(raw[k + 1] as u32);
    }
}

pub fn parse_ascii(bytes: &[u8], body_start: usize, layout: &[i32], counts: &[f64]) -> Option<PlyMesh> {
    if bytes.iter().any(|&c| c >= 0x80) || body_start > bytes.len() {
        return None;
    }
    let elements = decode(layout, counts);
    let body = &bytes[body_start..];
    let mut pos = 0usize;
    // Next token, or None at the end of the body.
    let next = |pos: &mut usize| -> Option<&[u8]> {
        while *pos < body.len() && is_js_space(body[*pos]) {
            *pos += 1;
        }
        if *pos >= body.len() {
            return None;
        }
        let s = *pos;
        while *pos < body.len() && !is_js_space(body[*pos]) {
            *pos += 1;
        }
        Some(&body[s..*pos])
    };
    let has_more = |pos: usize| -> bool { body[pos..].iter().any(|&c| !is_js_space(c)) };
    let mut positions: Vec<f32> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut raw: Vec<f64> = Vec::new();
    for el in &elements {
        let mut i = 0.0f64;
        while i < el.count && has_more(pos) {
            let mut xyz = [0f64; 3];
            let mut have_face = false;
            raw.clear();
            for p in &el.props {
                if p.is_list {
                    let tok = next(&mut pos)?;
                    if !tok.iter().all(|c| c.is_ascii_digit()) {
                        return None; // parseInt prefix / NaN counts are the TS parser's
                    }
                    let n = parse_int(tok);
                    let mut k = 0.0f64;
                    while k < n {
                        let t = next(&mut pos)?;
                        if el.role == 2 && p.role == 4 {
                            match number(t) {
                                Num::Value(v) => raw.push(v),
                                Num::NaN => raw.push(f64::NAN),
                                Num::Unsupported => return None,
                            }
                        } else {
                            let _ = t; // skipped values are never read
                        }
                        k += 1.0;
                    }
                    if el.role == 2 && p.role == 4 {
                        have_face = true;
                    }
                } else {
                    let tok = next(&mut pos)?;
                    if el.role == 1 && p.role >= 1 && p.role <= 3 {
                        match number(tok) {
                            Num::Value(v) => xyz[(p.role - 1) as usize] = v,
                            Num::NaN => xyz[(p.role - 1) as usize] = f64::NAN,
                            Num::Unsupported => return None,
                        }
                    }
                }
            }
            if el.role == 1 {
                positions.extend_from_slice(&[coord(xyz[0]), coord(xyz[1]), coord(xyz[2])]);
            } else if el.role == 2 && have_face {
                emit_face(&raw, positions.len() / 3, &mut indices);
            }
            i += 1.0;
        }
    }
    finish(positions, indices)
}

#[inline]
fn read(bytes: &[u8], off: usize, ty: i32, little: bool) -> f64 {
    macro_rules! rd {
        ($t:ty, $n:expr) => {{
            let mut a = [0u8; $n];
            a.copy_from_slice(&bytes[off..off + $n]);
            if little { <$t>::from_le_bytes(a) } else { <$t>::from_be_bytes(a) }
        }};
    }
    match ty {
        0 => bytes[off] as i8 as f64,
        1 => bytes[off] as f64,
        2 => rd!(i16, 2) as f64,
        3 => rd!(u16, 2) as f64,
        4 => rd!(i32, 4) as f64,
        5 => rd!(u32, 4) as f64,
        6 => rd!(f32, 4) as f64,
        _ => rd!(f64, 8),
    }
}

pub fn parse_binary(bytes: &[u8], body_start: usize, little: bool, layout: &[i32], counts: &[f64]) -> Option<PlyMesh> {
    let elements = decode(layout, counts);
    if elements.iter().any(|e| e.props.iter().any(|p| p.ty < 0 || (p.is_list && p.count_ty < 0))) {
        return None; // the TS throws on an unknown scalar type; let it
    }
    let len = bytes.len();
    let mut off = body_start;
    let mut positions: Vec<f32> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut raw: Vec<f64> = Vec::new();
    for el in &elements {
        let mut i = 0.0f64;
        while i < el.count {
            let mut xyz = [0f64; 3];
            let mut have_face = false;
            raw.clear();
            for p in &el.props {
                if p.is_list {
                    let cs = size_of(p.count_ty);
                    if off + cs > len {
                        return finish(positions, indices);
                    }
                    let n = read(bytes, off, p.count_ty, little);
                    off += cs;
                    let vs = size_of(p.ty);
                    let face = el.role == 2 && p.role == 4;
                    let mut k = 0.0f64;
                    while k < n {
                        if off + vs > len {
                            return finish(positions, indices);
                        }
                        if face {
                            raw.push(read(bytes, off, p.ty, little));
                        }
                        off += vs;
                        k += 1.0;
                    }
                    if face {
                        have_face = true;
                    }
                } else {
                    let s = size_of(p.ty);
                    if off + s > len {
                        return finish(positions, indices);
                    }
                    if el.role == 1 && p.role >= 1 && p.role <= 3 {
                        xyz[(p.role - 1) as usize] = read(bytes, off, p.ty, little);
                    }
                    off += s;
                }
            }
            if el.role == 1 {
                positions.extend_from_slice(&[coord(xyz[0]), coord(xyz[1]), coord(xyz[2])]);
            } else if el.role == 2 && have_face {
                emit_face(&raw, positions.len() / 3, &mut indices);
            }
            i += 1.0;
        }
    }
    finish(positions, indices)
}
