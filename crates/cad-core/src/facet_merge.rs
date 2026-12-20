//! `planFacetMerge` (`src/meshFacetMerge.ts`): angle-gated facets, the
//! flatness check and boundary-loop tracing, producing one merged planar face
//! per accepted facet and per-triangle singles for the rest. Every pass keeps
//! the TS insertion/iteration order and float operation order so the returned
//! plan (triangles, normals, outer loops, hole loops, singles, rejection
//! count) is bit-identical.

use crate::fxhash::{FxHashMap, FxHashSet};
use crate::jsmath::hypot3;
use crate::walks;

pub struct FacetMergePlan {
    pub merged_triangles: Vec<u32>,
    pub merged_triangle_offsets: Vec<u32>,
    pub merged_normals: Vec<f64>,
    pub merged_outer: Vec<u32>,
    pub merged_outer_offsets: Vec<u32>,
    pub merged_holes: Vec<u32>,
    pub merged_hole_loop_offsets: Vec<u32>,
    pub merged_hole_counts: Vec<u32>,
    pub singles: Vec<u32>,
    pub rejected: u32,
}

#[inline]
fn unit(v: [f64; 3]) -> [f64; 3] {
    let l = hypot3(v[0], v[1], v[2]);
    if l > 0.0 {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

struct PlannedFacet {
    triangles: Vec<u32>,
    normal: [f64; 3],
    outer: Vec<u32>,
    holes: Vec<Vec<u32>>,
}

fn boundary_loops(indices: &[u32], facet: &[u32]) -> Option<Vec<Vec<u32>>> {
    let mut directed_pairs: Vec<(u32, u32)> = Vec::with_capacity(facet.len() * 3);
    let mut directed_set: FxHashSet<(u32, u32)> = FxHashSet::default();
    directed_set.reserve(facet.len() * 3);
    for &t in facet {
        let base = t as usize * 3;
        let v = [indices[base], indices[base + 1], indices[base + 2]];
        for k in 0..3usize {
            let e = (v[k], v[(k + 1) % 3]);
            if directed_set.insert(e) {
                directed_pairs.push(e);
            }
        }
    }
    let mut next_order: Vec<u32> = Vec::new();
    let mut next_map: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
    for &(a, b) in &directed_pairs {
        if directed_set.contains(&(b, a)) {
            continue;
        }
        match next_map.get_mut(&a) {
            Some(list) => list.push(b),
            None => {
                next_order.push(a);
                next_map.insert(a, vec![b]);
            }
        }
    }
    let mut used: FxHashSet<(u32, u32)> = FxHashSet::default();
    let mut loops: Vec<Vec<u32>> = Vec::new();
    for &start in &next_order {
        let firsts = next_map.get(&start).map(|v| v.clone()).unwrap_or_default();
        for first in firsts {
            if used.contains(&(start, first)) {
                continue;
            }
            let mut loop_vertices = vec![start];
            let mut from = start;
            let mut to = first;
            loop {
                used.insert((from, to));
                if to == start {
                    break;
                }
                loop_vertices.push(to);
                let mut candidate = None;
                if let Some(list) = next_map.get(&to) {
                    for &c in list {
                        if !used.contains(&(to, c)) {
                            candidate = Some(c);
                            break;
                        }
                    }
                }
                let c = candidate?;
                from = to;
                to = c;
            }
            if loop_vertices.len() < 3 {
                return None;
            }
            loops.push(loop_vertices);
        }
    }
    Some(loops)
}

fn loop_area(positions: &[f32], loop_vertices: &[u32], normal: [f64; 3]) -> f64 {
    let mut sx = 0.0f64;
    let mut sy = 0.0f64;
    let mut sz = 0.0f64;
    let p = |v: u32, a: usize| positions[v as usize * 3 + a] as f64;
    let len = loop_vertices.len();
    for i in 0..len {
        let a = loop_vertices[i];
        let b = loop_vertices[(i + 1) % len];
        sx += p(a, 1) * p(b, 2) - p(a, 2) * p(b, 1);
        sy += p(a, 2) * p(b, 0) - p(a, 0) * p(b, 2);
        sz += p(a, 0) * p(b, 1) - p(a, 1) * p(b, 0);
    }
    0.5 * (sx * normal[0] + sy * normal[1] + sz * normal[2])
}

fn is_simple(loop_vertices: &[u32]) -> bool {
    let mut seen: FxHashSet<u32> = FxHashSet::default();
    seen.reserve(loop_vertices.len());
    loop_vertices.iter().all(|&v| seen.insert(v))
}

fn plan_one_facet(
    positions: &[f32],
    indices: &[u32],
    facet: &[u32],
    normals: &[[f64; 3]],
    planarity_tolerance: f64,
) -> Option<PlannedFacet> {
    let mut nx = 0.0f64;
    let mut ny = 0.0f64;
    let mut nz = 0.0f64;
    for &t in facet {
        let n = normals[t as usize];
        nx += n[0];
        ny += n[1];
        nz += n[2];
    }
    let normal = unit([nx, ny, nz]);
    if normal[0] == 0.0 && normal[1] == 0.0 && normal[2] == 0.0 {
        return None;
    }
    let mut verts: Vec<u32> = Vec::new();
    let mut vert_set: FxHashSet<u32> = FxHashSet::default();
    for &t in facet {
        let base = t as usize * 3;
        for k in 0..3usize {
            let v = indices[base + k];
            if vert_set.insert(v) {
                verts.push(v);
            }
        }
    }
    let p = |v: u32, a: usize| positions[v as usize * 3 + a] as f64;
    let mut cx = 0.0f64;
    let mut cy = 0.0f64;
    let mut cz = 0.0f64;
    for &v in &verts {
        cx += p(v, 0);
        cy += p(v, 1);
        cz += p(v, 2);
    }
    let count = verts.len() as f64;
    cx /= count;
    cy /= count;
    cz /= count;
    for &v in &verts {
        let d = (p(v, 0) - cx) * normal[0] + (p(v, 1) - cy) * normal[1] + (p(v, 2) - cz) * normal[2];
        if d.abs() > planarity_tolerance {
            return None;
        }
    }
    let raw = boundary_loops(indices, facet)?;
    if raw.is_empty() || !raw.iter().all(|l| is_simple(l)) {
        return None;
    }
    let with_area: Vec<(&Vec<u32>, f64)> = raw.iter().map(|l| (l, loop_area(positions, l, normal))).collect();
    let mut outers: Vec<(&Vec<u32>, f64)> = with_area.iter().copied().filter(|(_, area)| *area > 0.0).collect();
    outers.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let holes: Vec<&Vec<u32>> = with_area.iter().filter(|(_, area)| *area < 0.0).map(|(l, _)| *l).collect();
    if outers.len() != 1 || with_area.len() != 1 + holes.len() {
        return None;
    }
    Some(PlannedFacet {
        triangles: facet.to_vec(),
        normal,
        outer: outers[0].0.clone(),
        holes: holes.into_iter().map(|l| l.clone()).collect(),
    })
}

pub fn plan_facet_merge(
    positions: &[f32],
    indices: &[u32],
    triangles: &[u32],
    cos_tol: f64,
    planarity_tolerance: f64,
) -> Option<FacetMergePlan> {
    let n_tri = indices.len() / 3;
    let vertex_count = positions.len() / 3;
    for &t in triangles {
        if t as usize >= n_tri {
            return None;
        }
    }
    for &i in indices.iter().take(n_tri * 3) {
        if i as usize >= vertex_count {
            return None;
        }
    }
    let mut normals: Vec<[f64; 3]> = vec![[0.0; 3]; n_tri];
    let p = |v: u32, a: usize| positions[v as usize * 3 + a] as f64;
    for &t in triangles {
        let base = t as usize * 3;
        let a = indices[base];
        let b = indices[base + 1];
        let c = indices[base + 2];
        let (ux, uy, uz) = (p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2));
        let (vx, vy, vz) = (p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2));
        normals[t as usize] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    }
    let (order, offsets) = walks::segment_facets(positions, indices, triangles, cos_tol);
    let mut out = FacetMergePlan {
        merged_triangles: Vec::new(),
        merged_triangle_offsets: vec![0],
        merged_normals: Vec::new(),
        merged_outer: Vec::new(),
        merged_outer_offsets: vec![0],
        merged_holes: Vec::new(),
        merged_hole_loop_offsets: vec![0],
        merged_hole_counts: Vec::new(),
        singles: Vec::new(),
        rejected: 0,
    };
    for g in 0..offsets.len().saturating_sub(1) {
        let start = offsets[g] as usize;
        let end = offsets[g + 1] as usize;
        let facet = &order[start..end];
        if facet.len() == 1 {
            out.singles.push(facet[0]);
            continue;
        }
        match plan_one_facet(positions, indices, facet, &normals, planarity_tolerance) {
            Some(plan) => {
                out.merged_triangles.extend_from_slice(&plan.triangles);
                out.merged_triangle_offsets.push(out.merged_triangles.len() as u32);
                out.merged_normals.extend_from_slice(&plan.normal);
                out.merged_outer.extend_from_slice(&plan.outer);
                out.merged_outer_offsets.push(out.merged_outer.len() as u32);
                out.merged_hole_counts.push(plan.holes.len() as u32);
                for hole in plan.holes {
                    out.merged_holes.extend_from_slice(&hole);
                    out.merged_hole_loop_offsets.push(out.merged_holes.len() as u32);
                }
            }
            None => {
                out.rejected += 1;
                out.singles.extend_from_slice(facet);
            }
        }
    }
    Some(out)
}
