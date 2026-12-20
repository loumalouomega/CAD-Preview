//! `weldTriangleSoup` (`src/meshComponents.ts`): merge soup corners whose
//! coordinates round to the same integer at `1/epsilon`. The TS key is the
//! string `${round(x*inv)}_${round(y*inv)}_${round(z*inv)}`; two keys are equal
//! exactly when the three rounded doubles print the same, i.e. are equal as
//! numbers with -0 == 0 and every NaN alike. That is the key here, as bits.

use crate::fxhash::FxMixHashMap;
use crate::jsmath::round;

#[inline]
pub(crate) fn key_bits(v: f64) -> u64 {
    if v.is_nan() {
        0x7ff8_0000_0000_0000
    } else if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

pub struct Welded {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
}

pub fn weld(soup: &[f32], inv: f64) -> Welded {
    let corners = (soup.len() / 9) * 3;
    let mut indices = Vec::with_capacity(corners);
    let mut positions: Vec<f32> = Vec::with_capacity(corners * 3 / 2);
    let mut seen: FxMixHashMap<[u64; 3], u32> = FxMixHashMap::default();
    seen.reserve(corners / 2 + 16);
    for c in 0..corners {
        let x = soup[c * 3];
        let y = soup[c * 3 + 1];
        let z = soup[c * 3 + 2];
        let key = [
            key_bits(round(x as f64 * inv)),
            key_bits(round(y as f64 * inv)),
            key_bits(round(z as f64 * inv)),
        ];
        let next = (positions.len() / 3) as u32;
        let idx = *seen.entry(key).or_insert_with(|| {
            positions.extend_from_slice(&[x, y, z]);
            next
        });
        indices.push(idx);
    }
    Welded { positions, indices }
}
