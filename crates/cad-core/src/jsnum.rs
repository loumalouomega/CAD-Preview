//! JavaScript `Number(string)` and `parseInt(string, 10)` for the tokens the
//! text parsers read. Anything this module cannot prove it reads the way V8
//! does returns `Unsupported`, and the whole file then goes to the TypeScript
//! parser (`src/plyParser.ts`, `src/objParser.ts`).

pub enum Num {
    Value(f64),
    /// `Number(token)` is NaN.
    NaN,
    /// A form whose JS reading this crate does not reproduce (`0x10`, `0b1`, `0o7`).
    Unsupported,
}

#[inline]
pub fn is_js_space(b: u8) -> bool {
    matches!(b, 0x09..=0x0d | 0x20)
}

/// `Number(tok)` for a token with no whitespace and only ASCII bytes.
pub fn number(tok: &[u8]) -> Num {
    let n = tok.len();
    if n == 0 {
        return Num::Value(0.0); // Number("") === 0 (callers never pass an empty token)
    }
    if n >= 2 && tok[0] == b'0' && matches!(tok[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
        return Num::Unsupported;
    }
    let (neg, body) = match tok[0] {
        b'+' => (false, &tok[1..]),
        b'-' => (true, &tok[1..]),
        _ => (false, tok),
    };
    if body == b"Infinity" {
        return Num::Value(if neg { f64::NEG_INFINITY } else { f64::INFINITY });
    }
    // [digits] [. [digits]] [e|E [+-] digits], at least one digit before or after the point.
    let mut i = 0;
    let int_start = i;
    while i < body.len() && body[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0;
    if i < body.len() && body[i] == b'.' {
        i += 1;
        let f = i;
        while i < body.len() && body[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - f;
    }
    if int_digits + frac_digits == 0 {
        return Num::NaN;
    }
    if i < body.len() && (body[i] == b'e' || body[i] == b'E') {
        i += 1;
        if i < body.len() && (body[i] == b'+' || body[i] == b'-') {
            i += 1;
        }
        let e = i;
        while i < body.len() && body[i].is_ascii_digit() {
            i += 1;
        }
        if i == e {
            return Num::NaN;
        }
    }
    if i != body.len() {
        return Num::NaN;
    }
    // Validated ASCII: Rust's parser is correctly rounded, like V8's.
    match std::str::from_utf8(body).ok().and_then(|s| s.parse::<f64>().ok()) {
        Some(v) => Num::Value(if neg { -v } else { v }),
        None => Num::Unsupported,
    }
}

/// `parseInt(tok, 10)` as an f64 (NaN when there are no leading digits). Digit
/// strings past 15 digits saturate to a huge value; every caller range-checks.
pub fn parse_int(tok: &[u8]) -> f64 {
    let (neg, body) = match tok.first() {
        Some(b'+') => (false, &tok[1..]),
        Some(b'-') => (true, &tok[1..]),
        _ => (false, tok),
    };
    let mut v = 0.0f64;
    let mut any = false;
    for &b in body {
        if !b.is_ascii_digit() {
            break;
        }
        any = true;
        v = v * 10.0 + (b - b'0') as f64;
    }
    if !any {
        return f64::NAN;
    }
    if neg {
        -v
    } else {
        v
    }
}
