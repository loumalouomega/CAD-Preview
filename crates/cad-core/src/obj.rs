//! `parseObj` (`src/objParser.ts`): `v` and `f` lines only, fan-triangulated
//! faces, negative indices relative to the vertices declared so far. The TS
//! splits on `/\r\n|\r|\n/`, `trim()`s, takes the tag up to the FIRST SPACE
//! (so `v\t1\t2\t3` is not a vertex), and reads numbers with `Number()` and
//! `parseInt`. ASCII-only input is handled here; any byte >= 0x80 (where
//! `trim` and `\s` widen to Unicode) or a `0x`/`0o`/`0b` number returns None.

use crate::jsnum::{is_js_space, number, parse_int, Num};

pub struct ObjMesh {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
}

fn trim(b: &[u8]) -> &[u8] {
    let mut s = 0;
    let mut e = b.len();
    while s < e && is_js_space(b[s]) {
        s += 1;
    }
    while e > s && is_js_space(b[e - 1]) {
        e -= 1;
    }
    &b[s..e]
}

fn tokens(b: &[u8]) -> impl Iterator<Item = &[u8]> {
    b.split(|&c| is_js_space(c)).filter(|t| !t.is_empty())
}

pub fn parse(bytes: &[u8]) -> Option<ObjMesh> {
    if bytes.iter().any(|&c| c >= 0x80) {
        return None;
    }
    let mut positions: Vec<f32> = Vec::with_capacity(bytes.len() / 24);
    let mut indices: Vec<u32> = Vec::with_capacity(bytes.len() / 8);
    let mut resolved: Vec<f64> = Vec::new();
    let mut i = 0;
    while i <= bytes.len() {
        // Next line, split on \r\n | \r | \n.
        let start = i;
        while i < bytes.len() && bytes[i] != b'\n' && bytes[i] != b'\r' {
            i += 1;
        }
        let raw = &bytes[start..i];
        if i < bytes.len() {
            i += if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' { 2 } else { 1 };
        } else {
            i += 1;
        }
        let line = trim(raw);
        if line.is_empty() {
            continue;
        }
        let sp = line.iter().position(|&c| c == b' ');
        let tag = match sp {
            Some(p) => &line[..p],
            None => line,
        };
        // `line.slice(sp + 1)` with sp === -1 is the whole line.
        let rest = match sp {
            Some(p) => &line[p + 1..],
            None => line,
        };
        if tag == b"v" {
            let mut vals = [f64::NAN; 3];
            let mut count = 0;
            for (k, tok) in tokens(trim(rest)).enumerate() {
                if k >= 3 {
                    break;
                }
                match number(tok) {
                    Num::Value(v) => vals[k] = v,
                    Num::NaN => vals[k] = f64::NAN,
                    Num::Unsupported => return None,
                }
                count = k + 1;
            }
            // A missing coordinate is `Number(undefined)`, NaN.
            let _ = count;
            if vals.iter().all(|v| v.is_finite()) {
                positions.extend_from_slice(&[vals[0] as f32, vals[1] as f32, vals[2] as f32]);
            }
        } else if tag == b"f" {
            let mut n = 0usize;
            resolved.clear();
            let vertex_count = (positions.len() / 3) as f64;
            let mut ok = true;
            for tok in tokens(trim(rest)) {
                n += 1;
                let head = tok.split(|&c| c == b'/').next().unwrap_or(&[]);
                let raw = parse_int(head);
                let idx = if !raw.is_finite() {
                    -1.0
                } else if raw > 0.0 {
                    raw - 1.0
                } else {
                    vertex_count + raw
                };
                if idx < 0.0 || idx >= vertex_count {
                    ok = false;
                }
                resolved.push(idx);
            }
            if n < 3 || !ok {
                continue;
            }
            for k in 1..resolved.len() - 1 {
                indices.push(resolved[0] as u32);
                indices.push(resolved[k] as u32);
                indices.push(resolved[k + 1] as u32);
            }
        }
    }
    Some(ObjMesh { positions, indices })
}
