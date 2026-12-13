//! ASCII branch of `parseStl` (`src/stlParser.ts`). The TS decodes the bytes
//! as latin1 and runs `/vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g`
//! with `Number()` on each capture, then stores the doubles in a
//! `Float32Array`. Reproduced exactly:
//! - latin1 maps byte b to U+00bb, so JS `\s` covers the bytes 09-0D, 20 and
//!   A0 (NBSP) and nothing else in that range;
//! - the token charset has no letters but e/E, so `Number()` reduces to the
//!   decimal grammar `[+-]? (D+ | D+ '.' D* | D* '.' D+) ([eE] [+-]? D+)?`,
//!   which is exactly what Rust's `f64::from_str` accepts for these bytes;
//!   anything else is NaN; both round correctly;
//! - a failed match resumes the search one byte after the `vertex` it tried;
//!   a successful one resumes after the third number.

#[inline]
fn is_space(b: u8) -> bool {
    matches!(b, 0x09..=0x0d | 0x20 | 0xa0)
}

#[inline]
fn is_tok(b: u8) -> bool {
    matches!(b, b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9')
}

fn number(tok: &[u8]) -> f64 {
    // Token bytes are ASCII by construction.
    match std::str::from_utf8(tok) {
        Ok(s) => s.parse::<f64>().unwrap_or(f64::NAN),
        Err(_) => f64::NAN,
    }
}

/// Tries one match at `at` (where "vertex" starts); returns the three token
/// ranges and the end offset.
fn match_at(b: &[u8], at: usize) -> Option<([(usize, usize); 3], usize)> {
    let mut i = at + 6;
    let mut toks = [(0usize, 0usize); 3];
    for tok in toks.iter_mut() {
        let s = i;
        while i < b.len() && is_space(b[i]) {
            i += 1;
        }
        if i == s {
            return None;
        }
        let t = i;
        while i < b.len() && is_tok(b[i]) {
            i += 1;
        }
        if i == t {
            return None;
        }
        *tok = (t, i);
    }
    Some((toks, i))
}

pub fn parse(b: &[u8]) -> Vec<f32> {
    let mut out: Vec<f32> = Vec::new();
    let mut i = 0usize;
    while i + 6 <= b.len() {
        // Find the next "vertex".
        let Some(off) = b[i..b.len() - 5].iter().position(|&c| c == b'v') else { break };
        let at = i + off;
        if &b[at..at + 6] != b"vertex" {
            i = at + 1;
            continue;
        }
        match match_at(b, at) {
            Some((toks, end)) => {
                for (s, e) in toks {
                    out.push(number(&b[s..e]) as f32);
                }
                i = end;
            }
            None => i = at + 1,
        }
    }
    out
}
