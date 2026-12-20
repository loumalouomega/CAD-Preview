//! `crossedTetFaces` (`src/crinkleCut.ts`): the whole tetrahedra a clipping
//! plane crosses, as a deduplicated boundary-face soup plus per-corner
//! quality values. Face order and dedup follow the TS exactly (tet order,
//! FACES order, numeric-sorted node triple as the key), so the viewer sees
//! identical geometry and colours.

use crate::fxhash::FxHashSet;

pub struct CrinkleSoup {
    pub soup: Vec<f32>,
    pub values: Vec<f32>,
    pub crossed: u32,
}

const FACES: [[usize; 3]; 4] = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];

pub fn crossed_tet_faces(
    positions: &[f32],
    tet_indices: &[u32],
    tet_qualities: &[f32],
    has_qualities: bool,
    plane_point: [f64; 3],
    plane_normal: [f64; 3],
) -> Option<CrinkleSoup> {
    let mut out = CrinkleSoup { soup: Vec::new(), values: Vec::new(), crossed: 0 };
    let mut seen: FxHashSet<(u32, u32, u32)> = FxHashSet::default();
    let tets = tet_indices.len() / 4;
    let vertex_count = positions.len() / 3;
    seen.reserve(tets * 2 + 16);
    for t in 0..tets {
        let base = t * 4;
        let nodes = [tet_indices[base], tet_indices[base + 1], tet_indices[base + 2], tet_indices[base + 3]];
        if nodes.iter().any(|&n| n as usize >= vertex_count) {
            return None;
        }
        let mut mn = f64::INFINITY;
        let mut mx = f64::NEG_INFINITY;
        for &n in &nodes {
            let idx = n as usize * 3;
            let d = (positions[idx] as f64 - plane_point[0]) * plane_normal[0]
                + (positions[idx + 1] as f64 - plane_point[1]) * plane_normal[1]
                + (positions[idx + 2] as f64 - plane_point[2]) * plane_normal[2];
            if d < mn { mn = d; }
            if d > mx { mx = d; }
        }
        if !(mn <= 0.0 && mx >= 0.0) {
            continue;
        }
        out.crossed += 1;
        let q = if has_qualities { tet_qualities.get(t).copied().unwrap_or(0.0) } else { 0.0 };
        for face in FACES {
            let a = nodes[face[0]];
            let b = nodes[face[1]];
            let c = nodes[face[2]];
            let mut key = [a, b, c];
            key.sort_unstable();
            if !seen.insert((key[0], key[1], key[2])) {
                continue;
            }
            for n in [a, b, c] {
                let idx = n as usize * 3;
                out.soup.push(positions[idx]);
                out.soup.push(positions[idx + 1]);
                out.soup.push(positions[idx + 2]);
                out.values.push(q);
            }
        }
    }
    Some(out)
}
