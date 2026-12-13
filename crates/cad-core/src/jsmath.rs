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

/// V8's `Math.hypot(a, b, c)` (`builtins/math.tq`): any infinity wins, then
/// NaN, then a max-scaled Kahan-compensated sum of squares. `f64::hypot`
/// rounds differently in the last place.
#[inline]
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    let (a, b, c) = (a.abs(), b.abs(), c.abs());
    if a == f64::INFINITY || b == f64::INFINITY || c == f64::INFINITY {
        return f64::INFINITY;
    }
    if a.is_nan() || b.is_nan() || c.is_nan() {
        return f64::NAN;
    }
    let mut max = a;
    if b > max {
        max = b;
    }
    if c > max {
        max = c;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut compensation = 0.0f64;
    for v in [a, b, c] {
        let n = v / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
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
