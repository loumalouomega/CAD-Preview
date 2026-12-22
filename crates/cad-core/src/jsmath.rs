//! JavaScript `Math` semantics where they differ from Rust's `f64` methods.
//! Every kernel here must reproduce its TypeScript twin bit for bit, so these
//! are used wherever the TS calls `Math.round` or `Math.hypot`.

/// `Math.round`: nearest integer, ties toward +infinity; keeps -0 for inputs
/// in [-0.5, -0]; NaN and infinities pass through. (Not `f64::round`, which
/// rounds ties away from zero.)
#[inline]
pub fn round(x: f64) -> f64 {
    let r = x.ceil();
    if r - 0.5 > x {
        r - 1.0
    } else {
        r
    }
}

/// V8's `Math.hypot` (`builtins/math.tq`) over `N` operands: any infinity wins,
/// then NaN, then a max-scaled Kahan-compensated sum of squares. `f64::hypot`
/// rounds differently in the last place.
#[inline]
fn hypot_n<const N: usize>(values: [f64; N]) -> f64 {
    let mut max = 0.0f64;
    let mut nan = false;
    for v in values {
        let v = v.abs();
        if v == f64::INFINITY {
            return f64::INFINITY;
        }
        nan |= v.is_nan();
        if v > max {
            max = v;
        }
    }
    if nan {
        return f64::NAN;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut compensation = 0.0f64;
    for v in values {
        let n = v.abs() / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// `Math.hypot(a, b)`.
#[inline]
pub fn hypot2(a: f64, b: f64) -> f64 {
    hypot_n([a, b])
}

/// `Math.hypot(a, b, c)`.
#[inline]
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    hypot_n([a, b, c])
}

/// `Math.max(a, b)` for operands the callers guarantee are not NaN.
#[inline]
pub fn max(a: f64, b: f64) -> f64 {
    if a > b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)` for operands the callers guarantee are not NaN.
#[inline]
pub fn min(a: f64, b: f64) -> f64 {
    if a < b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)` with NaN and signed zeros handled as JavaScript does.
#[inline]
pub fn js_min(a: f64, b: f64) -> f64 {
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

/// `Math.max(a, b)` with NaN and signed zeros handled as JavaScript does.
#[inline]
pub fn js_max(a: f64, b: f64) -> f64 {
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
