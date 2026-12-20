//! `weldedMeshToStlBytes` (`src/meshComponents.ts`): serialize an indexed
//! triangle mesh to the same ASCII STL bytes as the TypeScript writer, with
//! ECMAScript `Number::toString` formatting for the 12 numbers per triangle
//! (exact shortest round-trip decimal digits, JS's fixed/exponential style
//! thresholds, `-0` → `"0"`). Each vertex's coordinates are formatted once and
//! reused by every triangle that references it.

use crate::jsmath::hypot3;

/// Appends `String(value)` (ECMAScript `Number::toString`) for finite values,
/// `Infinity`/`-Infinity` and `NaN`. The shortest round-trip digits come from
/// Ryu (which picks the even last digit on a tie, matching ECMAScript); this
/// rewrites its presentation into JS's fixed/exponential thresholds.
fn write_js_number(out: &mut Vec<u8>, value: f64, ryu: &mut ryu::Buffer) {
    if value.is_nan() {
        out.extend_from_slice(b"NaN");
        return;
    }
    if value == f64::INFINITY {
        out.extend_from_slice(b"Infinity");
        return;
    }
    if value == f64::NEG_INFINITY {
        out.extend_from_slice(b"-Infinity");
        return;
    }
    // `String(-0)` is "0" in JS.
    if value == 0.0 {
        out.push(b'0');
        return;
    }
    let mag = value.abs();
    if value.is_sign_negative() {
        out.push(b'-');
    }
    let text = ryu.format_finite(mag).as_bytes();
    let mut digits = [0u8; 32];
    let mut k = 0usize;
    let exp: i32;
    if let Some(epos) = text.iter().position(|&b| b == b'e') {
        for &b in &text[..epos] {
            if b != b'.' {
                digits[k] = b;
                k += 1;
            }
        }
        while k > 1 && digits[k - 1] == b'0' {
            k -= 1;
        }
        exp = std::str::from_utf8(&text[epos + 1..]).ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    } else {
        let bytes = text;
        let dot = bytes.iter().position(|&b| b == b'.').unwrap_or(bytes.len());
        let int_len = dot as i32;
        let mut first = 0usize;
        let mut values = [0u8; 32];
        for &b in bytes {
            if b != b'.' {
                values[first] = b;
                first += 1;
            }
        }
        let mut f = 0usize;
        while f < first && values[f] == b'0' {
            f += 1;
        }
        let mut end = first;
        while end > f && values[end - 1] == b'0' {
            end -= 1;
        }
        k = end - f;
        digits[..k].copy_from_slice(&values[f..end]);
        exp = int_len - 1 - f as i32;
    }
    let n = exp + 1;
    let d = &digits[..k];
    if n >= 0 && k as i32 <= n && n <= 21 {
        out.extend_from_slice(d);
        for _ in 0..(n - k as i32) {
            out.push(b'0');
        }
    } else if 0 < n && n <= 21 {
        let n = n as usize;
        out.extend_from_slice(&d[..n]);
        out.push(b'.');
        out.extend_from_slice(&d[n..]);
    } else if -6 < n && n <= 0 {
        out.extend_from_slice(b"0.");
        for _ in 0..(-n) {
            out.push(b'0');
        }
        out.extend_from_slice(d);
    } else {
        out.push(d[0]);
        if k > 1 {
            out.push(b'.');
            out.extend_from_slice(&d[1..]);
        }
        out.push(b'e');
        if n - 1 >= 0 {
            out.push(b'+');
            write_js_uint(out, (n - 1) as u32);
        } else {
            out.push(b'-');
            write_js_uint(out, (-(n - 1)) as u32);
        }
    }
}

fn write_js_uint(out: &mut Vec<u8>, mut v: u32) {
    let mut buf = [0u8; 10];
    let mut n = 0usize;
    if v == 0 {
        out.push(b'0');
        return;
    }
    while v > 0 {
        buf[n] = b'0' + (v % 10) as u8;
        v /= 10;
        n += 1;
    }
    while n > 0 {
        n -= 1;
        out.push(buf[n]);
    }
}

#[inline]
fn pos_at(positions: &[f32], id: u32, axis: u32) -> Option<f64> {
    let idx = id as u64 * 3 + axis as u64;
    if idx < positions.len() as u64 {
        Some(positions[idx as usize] as f64)
    } else {
        None
    }
}

pub fn welded_mesh_to_stl_bytes(positions: &[f32], indices: &[u32]) -> Option<Vec<u8>> {
    let mut ryu_buf = ryu::Buffer::new();
    let triangle_count = indices.len() / 3;
    let vertex_count = positions.len() / 3;
    if positions.len() % 3 != 0 {
        // The TS writer reads trailing coordinates if referred to; a malformed
        // positions buffer goes to the TS fallback.
        // (A trailing partial vertex is never referenced by a valid mesh.)
        if indices.iter().any(|&i| i as usize >= vertex_count) {
            return None;
        }
    }
    for &i in indices.iter().take(triangle_count * 3) {
        if i as usize >= vertex_count {
            return None;
        }
    }

    // Pre-format each vertex's "x y z" once; a welded vertex is normally
    // written by several triangles.
    let mut vertex_text: Vec<u8> = Vec::with_capacity(vertex_count * 40);
    let mut vertex_offsets: Vec<u32> = Vec::with_capacity(vertex_count + 1);
    vertex_offsets.push(0);
    for v in 0..vertex_count {
        let x = pos_at(positions, v as u32, 0)?;
        let y = pos_at(positions, v as u32, 1)?;
        let z = pos_at(positions, v as u32, 2)?;
        write_js_number(&mut vertex_text, x, &mut ryu_buf);
        vertex_text.push(b' ');
        write_js_number(&mut vertex_text, y, &mut ryu_buf);
        vertex_text.push(b' ');
        write_js_number(&mut vertex_text, z, &mut ryu_buf);
        vertex_offsets.push(vertex_text.len() as u32);
    }

    let mut out: Vec<u8> = Vec::with_capacity(triangle_count * 190 + 32);
    out.extend_from_slice(b"solid mesh");
    for t in 0..triangle_count {
        let i0 = indices[t * 3] as usize;
        let i1 = indices[t * 3 + 1] as usize;
        let i2 = indices[t * 3 + 2] as usize;
        let v = |i: usize, a: u32| pos_at(positions, i as u32, a);
        let v0 = [v(i0, 0)?, v(i0, 1)?, v(i0, 2)?];
        let v1 = [v(i1, 0)?, v(i1, 1)?, v(i1, 2)?];
        let v2 = [v(i2, 0)?, v(i2, 1)?, v(i2, 2)?];
        let ux = v1[0] - v0[0];
        let uy = v1[1] - v0[1];
        let uz = v1[2] - v0[2];
        let wx = v2[0] - v0[0];
        let wy = v2[1] - v0[1];
        let wz = v2[2] - v0[2];
        let mut nx = uy * wz - uz * wy;
        let mut ny = uz * wx - ux * wz;
        let mut nz = ux * wy - uy * wx;
        let len = {
            let l = hypot3(nx, ny, nz);
            // JS `Math.hypot(...) || 1`: NaN and 0 fall through to 1.
            if l == 0.0 || l.is_nan() { 1.0 } else { l }
        };
        nx /= len;
        ny /= len;
        nz /= len;
        out.extend_from_slice(b"\nfacet normal ");
        write_js_number(&mut out, nx, &mut ryu_buf);
        out.push(b' ');
        write_js_number(&mut out, ny, &mut ryu_buf);
        out.push(b' ');
        write_js_number(&mut out, nz, &mut ryu_buf);
        out.extend_from_slice(b"\nouter loop\nvertex ");
        let (s0, e0) = (vertex_offsets[i0] as usize, vertex_offsets[i0 + 1] as usize);
        out.extend_from_slice(&vertex_text[s0..e0]);
        out.extend_from_slice(b"\nvertex ");
        let (s1, e1) = (vertex_offsets[i1] as usize, vertex_offsets[i1 + 1] as usize);
        out.extend_from_slice(&vertex_text[s1..e1]);
        out.extend_from_slice(b"\nvertex ");
        let (s2, e2) = (vertex_offsets[i2] as usize, vertex_offsets[i2 + 1] as usize);
        out.extend_from_slice(&vertex_text[s2..e2]);
        out.extend_from_slice(b"\nendloop\nendfacet");
    }
    out.extend_from_slice(b"\nendsolid mesh");
    Some(out)
}

/// `scaleStlBytes` (`src/stlParser.ts`): parseStl's flat triangle soup scaled by
/// `factor` and re-emitted as "solid scaled" ASCII STL with recomputed normals.
/// Vertices in the soup repeat heavily (STL has no shared indexing), so each
/// distinct f32 vertex triple's scaled coordinate text is formatted once and
/// reused by every triangle that names it.
pub fn scale_stl_bytes(soup: &[f32], factor: f64) -> Vec<u8> {
    use crate::fxhash::FxMixHashMap;
    let triangle_count = soup.len() / 9;
    let mut vertex_text: Vec<u8> = Vec::with_capacity(triangle_count * 16);
    let mut vertex_offsets: Vec<u32> = Vec::with_capacity(triangle_count / 2 + 1);
    vertex_offsets.push(0);
    let mut cache: FxMixHashMap<[u32; 3], u32> = FxMixHashMap::default();
    cache.reserve(triangle_count / 2 + 16);
    let mut out: Vec<u8> = Vec::with_capacity(triangle_count * 190 + 32);
    let mut ryu_buf = ryu::Buffer::new();
    out.extend_from_slice(b"solid scaled");
    fn vertex_id(
        x: f32,
        y: f32,
        z: f32,
        factor: f64,
        text: &mut Vec<u8>,
        offsets: &mut Vec<u32>,
        cache: &mut FxMixHashMap<[u32; 3], u32>,
        ryu_buf: &mut ryu::Buffer,
    ) -> u32 {
        let key = [x.to_bits(), y.to_bits(), z.to_bits()];
        if let Some(&id) = cache.get(&key) {
            return id;
        }
        let id = (offsets.len() - 1) as u32;
        write_js_number(text, x as f64 * factor, ryu_buf);
        text.push(b' ');
        write_js_number(text, y as f64 * factor, ryu_buf);
        text.push(b' ');
        write_js_number(text, z as f64 * factor, ryu_buf);
        offsets.push(text.len() as u32);
        cache.insert(key, id);
        id
    }
    for t in 0..triangle_count {
        let o = t * 9;
        let x0 = soup[o];
        let y0 = soup[o + 1];
        let z0 = soup[o + 2];
        let x1 = soup[o + 3];
        let y1 = soup[o + 4];
        let z1 = soup[o + 5];
        let x2 = soup[o + 6];
        let y2 = soup[o + 7];
        let z2 = soup[o + 8];
        let i0 = vertex_id(x0, y0, z0, factor, &mut vertex_text, &mut vertex_offsets, &mut cache, &mut ryu_buf);
        let i1 = vertex_id(x1, y1, z1, factor, &mut vertex_text, &mut vertex_offsets, &mut cache, &mut ryu_buf);
        let i2 = vertex_id(x2, y2, z2, factor, &mut vertex_text, &mut vertex_offsets, &mut cache, &mut ryu_buf);
        let v0 = [x0 as f64 * factor, y0 as f64 * factor, z0 as f64 * factor];
        let v1 = [x1 as f64 * factor, y1 as f64 * factor, z1 as f64 * factor];
        let v2 = [x2 as f64 * factor, y2 as f64 * factor, z2 as f64 * factor];
        let ux = v1[0] - v0[0];
        let uy = v1[1] - v0[1];
        let uz = v1[2] - v0[2];
        let wx = v2[0] - v0[0];
        let wy = v2[1] - v0[1];
        let wz = v2[2] - v0[2];
        let mut nx = uy * wz - uz * wy;
        let mut ny = uz * wx - ux * wz;
        let mut nz = ux * wy - uy * wx;
        let l = hypot3(nx, ny, nz);
        let len = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        nx /= len;
        ny /= len;
        nz /= len;
        out.extend_from_slice(b"\nfacet normal ");
        write_js_number(&mut out, nx, &mut ryu_buf);
        out.push(b' ');
        write_js_number(&mut out, ny, &mut ryu_buf);
        out.push(b' ');
        write_js_number(&mut out, nz, &mut ryu_buf);
        out.extend_from_slice(b"\nouter loop\nvertex ");
        for id in [i0, i1, i2] {
            let s = vertex_offsets[id as usize] as usize;
            let e = vertex_offsets[id as usize + 1] as usize;
            out.extend_from_slice(&vertex_text[s..e]);
            out.extend_from_slice(if id == i2 { b"\nendloop\nendfacet" } else { b"\nvertex " });
        }
    }
    out.extend_from_slice(b"\nendsolid scaled");
    out
}
