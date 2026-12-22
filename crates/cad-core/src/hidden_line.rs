//! `hiddenLineDrawing` (`src/hiddenLineRemoval.ts`): feature edges of a mesh
//! split into visible and occluded 2D runs by an exact depth test against the
//! projected triangles. The TS documents the geometry; this file keeps its
//! operation order and candidate order (grid cells row by row, then oversized
//! triangles), so every coordinate is bit-identical.
//!
//! The caller guarantees in-range indices and one face id per triangle.

use crate::edges::EdgeIds;
use crate::jsmath::{hypot2, hypot3, js_max, js_min, round};
use crate::walks::normal_cos;

const DEPTH_EPSILON_FRACTION: f64 = 1e-6;
const DEGENERATE_FRACTION: f64 = 1e-9;
const MIN_RUN_FRACTION: f64 = 1e-6;

pub struct Basis {
    right: [f64; 3],
    up: [f64; 3],
    forward: [f64; 3],
}

impl Basis {
    pub fn from_flat(b: &[f64]) -> Basis {
        Basis { right: [b[0], b[1], b[2]], up: [b[3], b[4], b[5]], forward: [b[6], b[7], b[8]] }
    }

    /// `screenToWorld`: `sy` is stored negated (SVG Y-down).
    #[inline]
    fn to_world(&self, sx: f64, sy: f64, sd: f64) -> [f64; 3] {
        let uy = -sy;
        let (r, u, f) = (&self.right, &self.up, &self.forward);
        [
            sx * r[0] + uy * u[0] + sd * f[0],
            sx * r[1] + uy * u[1] + sd * f[1],
            sx * r[2] + uy * u[2] + sd * f[2],
        ]
    }
}

pub struct HiddenLines {
    pub visible: Vec<f64>,
    pub hidden: Vec<f64>,
    /// Feature edges, interior edges, crease edges, skipped triangles.
    pub counts: [u32; 4],
}

/// Screen coordinates `[x, y, depth]` relative to the model's bbox centre.
struct Projected {
    points: Vec<[f64; 3]>,
    span_xy: f64,
    span_depth: f64,
    origin: [f64; 2],
}

fn dot(a: [f64; 3], b: &[f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn project(positions: &[f32], basis: &Basis) -> Projected {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for p in positions.chunks_exact(3) {
        if !(p[0].is_finite() && p[1].is_finite() && p[2].is_finite()) {
            continue;
        }
        for a in 0..3 {
            let v = p[a] as f64;
            if v < min[a] {
                min[a] = v;
            }
            if v > max[a] {
                max[a] = v;
            }
        }
    }
    let mut c = [0.0f64; 3];
    for a in 0..3 {
        if min[a].is_finite() {
            c[a] = (min[a] + max[a]) / 2.0;
        }
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut points = Vec::with_capacity(positions.len() / 3);
    for p in positions.chunks_exact(3) {
        let q = [p[0] as f64 - c[0], p[1] as f64 - c[1], p[2] as f64 - c[2]];
        let s = [dot(q, &basis.right), -dot(q, &basis.up), dot(q, &basis.forward)];
        for a in 0..3 {
            if s[a].is_finite() {
                if s[a] < lo[a] {
                    lo[a] = s[a];
                }
                if s[a] > hi[a] {
                    hi[a] = s[a];
                }
            }
        }
        points.push(s);
    }
    Projected {
        points,
        span_xy: if lo[0].is_finite() { hypot2(hi[0] - lo[0], hi[1] - lo[1]) } else { 0.0 },
        span_depth: if lo[2].is_finite() { hi[2] - lo[2] } else { 0.0 },
        origin: [dot(c, &basis.right), -dot(c, &basis.up)],
    }
}

/// `triangleNormals`: unnormalized, stored as float32 like the TS.
fn triangle_normals(positions: &[f32], indices: &[u32]) -> Vec<f32> {
    let mut out = Vec::with_capacity(indices.len());
    let p = |v: u32| {
        let v = v as usize * 3;
        [positions[v] as f64, positions[v + 1] as f64, positions[v + 2] as f64]
    };
    for t in indices.chunks_exact(3) {
        let (a, b, c) = (p(t[0]), p(t[1]), p(t[2]));
        let (ux, uy, uz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        let (vx, vy, vz) = (c[0] - a[0], c[1] - a[1], c[2] - a[2]);
        out.push((uy * vz - uz * vy) as f32);
        out.push((uz * vx - ux * vz) as f32);
        out.push((ux * vy - uy * vx) as f32);
    }
    out
}

struct FeatureEdges {
    ends: Vec<(u32, u32)>,
    interior: u32,
    crease: u32,
}

/// `buildEdgeAdjacency` + `selectFeatureEdges`: open, non-manifold and crease
/// edges in first-seen order and orientation.
fn feature_edges(indices: &[u32], normals: &[f32], faces: Option<&[u32]>, crease_cos: f64, tangent_cos: f64) -> FeatureEdges {
    struct Edge {
        ends: (u32, u32),
        first: u32,
        second: u32,
        count: u32,
    }
    let n = indices.len() / 3;
    let mut ids = EdgeIds::new(EdgeIds::max_vertex(indices, 0..n), n * 3);
    let mut edges: Vec<Edge> = Vec::with_capacity(n * 3 / 2 + 16);
    for t in 0..n {
        let (i0, i1, i2) = (indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
        for (a, b) in [(i0, i1), (i1, i2), (i2, i0)] {
            if a == b {
                continue;
            }
            let e = ids.id(a, b) as usize;
            if e == edges.len() {
                edges.push(Edge { ends: (a, b), first: t as u32, second: 0, count: 1 });
            } else {
                let edge = &mut edges[e];
                if edge.count == 1 {
                    edge.second = t as u32;
                }
                edge.count += 1;
            }
        }
    }
    let mut out = FeatureEdges { ends: Vec::new(), interior: 0, crease: 0 };
    for e in &edges {
        if e.count == 2 {
            out.interior += 1;
            let (t0, t1) = (e.first as usize, e.second as usize);
            let cos = normal_cos(normals, t0, t1);
            // A NaN cosine (degenerate triangle) keeps the edge, as in the TS.
            let is_crease = match faces {
                Some(f) => f[t0] != f[t1] && !(cos > tangent_cos),
                None => !(cos > crease_cos),
            };
            if !is_crease {
                continue;
            }
            out.crease += 1;
        }
        out.ends.push(e.ends);
    }
    out
}

/// `clampInt`.
fn clamp_int(v: f64, lo: f64, hi: f64) -> i32 {
    if !v.is_finite() {
        return lo as i32;
    }
    v.trunc().max(lo).min(hi) as i32
}

/// The 2D bucket grid; `starts`/`tris` hold each cell's triangles in triangle order.
struct Grid {
    cols: i32,
    rows: i32,
    min: [f64; 2],
    cell: [f64; 2],
    starts: Vec<u32>,
    tris: Vec<u32>,
    oversized: Vec<u32>,
    skipped: u32,
}

/// Inclusive cell range `[lo col, hi col, lo row, hi row]`.
type CellRange = [i32; 4];
const NO_CELLS: CellRange = [0, -1, 0, -1];

impl Grid {
    fn build(indices: &[u32], points: &[[f64; 3]]) -> Grid {
        let n = indices.len() / 3;
        let mut min = [f64::INFINITY; 2];
        let mut max = [f64::NEG_INFINITY; 2];
        for p in points {
            if !p[0].is_finite() || !p[1].is_finite() {
                continue;
            }
            for a in 0..2 {
                if p[a] < min[a] {
                    min[a] = p[a];
                }
                if p[a] > max[a] {
                    max[a] = p[a];
                }
            }
        }
        let width = if min[0].is_finite() { max[0] - min[0] } else { 0.0 };
        let height = if min[1].is_finite() { max[1] - min[1] } else { 0.0 };
        let (mut cols, mut rows) = (1i32, 1i32);
        if width > 0.0 && height > 0.0 {
            let target = (n as f64 / 2.0).max(1.0);
            cols = clamp_int(round(((target * width) / height).sqrt()), 1.0, 512.0);
            rows = clamp_int(round(((target * height) / width).sqrt()), 1.0, 512.0);
        }
        let cell = [
            if width > 0.0 { width / cols as f64 } else { 1.0 },
            if height > 0.0 { height / rows as f64 } else { 1.0 },
        ];
        let cell_count = (cols * rows) as usize;
        let oversized_limit = ((cell_count as f64 * 0.005).floor() as i32).max(64);
        let mut grid = Grid { cols, rows, min, cell, starts: vec![0; cell_count + 1], tris: Vec::new(), oversized: Vec::new(), skipped: 0 };

        let mut ranges: Vec<CellRange> = Vec::with_capacity(n);
        for (t, tri) in indices.chunks_exact(3).enumerate() {
            let (a, b, c) = (points[tri[0] as usize], points[tri[1] as usize], points[tri[2] as usize]);
            if ![a[0], b[0], c[0], a[1], b[1], c[1]].iter().all(|v| v.is_finite()) {
                grid.skipped += 1;
                ranges.push(NO_CELLS);
                continue;
            }
            let r = grid.range(
                a[0].min(b[0]).min(c[0]),
                a[1].min(b[1]).min(c[1]),
                a[0].max(b[0]).max(c[0]),
                a[1].max(b[1]).max(c[1]),
            );
            if (r[1] - r[0] + 1) * (r[3] - r[2] + 1) > oversized_limit {
                grid.oversized.push(t as u32);
                ranges.push(NO_CELLS);
                continue;
            }
            for row in r[2]..=r[3] {
                for col in r[0]..=r[1] {
                    grid.starts[(row * cols + col) as usize + 1] += 1;
                }
            }
            ranges.push(r);
        }
        for c in 1..=cell_count {
            grid.starts[c] += grid.starts[c - 1];
        }
        let mut fill = grid.starts[..cell_count].to_vec();
        grid.tris = vec![0; grid.starts[cell_count] as usize];
        for (t, r) in ranges.iter().enumerate() {
            for row in r[2]..=r[3] {
                for col in r[0]..=r[1] {
                    let f = &mut fill[(row * cols + col) as usize];
                    grid.tris[*f as usize] = t as u32;
                    *f += 1;
                }
            }
        }
        grid
    }

    /// The cells a finite box touches.
    fn range(&self, min_x: f64, min_y: f64, max_x: f64, max_y: f64) -> CellRange {
        let index = |v: f64, a: usize, count: i32| -> i32 {
            #[allow(clippy::neg_cmp_op_on_partial_ord)]
            if !(self.cell[a] > 0.0) {
                return 0;
            }
            clamp_int(((v - self.min[a]) / self.cell[a]).floor(), 0.0, (count - 1) as f64)
        };
        [index(min_x, 0, self.cols), index(max_x, 0, self.cols), index(min_y, 1, self.rows), index(max_y, 1, self.rows)]
    }
}

/// `clipToTriangle`: the parameter span of the segment `a`-`b` inside the projected triangle.
#[inline]
fn clip_to_triangle(p: [&[f64; 3]; 3], a: &[f64; 3], b: &[f64; 3]) -> Option<(f64, f64)> {
    let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
    #[allow(clippy::neg_cmp_op_on_partial_ord)]
    if !(area.abs() > 0.0) {
        return None;
    }
    let s = if area > 0.0 { 1.0 } else { -1.0 };
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for e in 0..3 {
        let (p0, p1) = (p[e], p[(e + 1) % 3]);
        let (ex, ey) = (p1[0] - p0[0], p1[1] - p0[1]);
        let f0 = s * (ex * (a[1] - p0[1]) - ey * (a[0] - p0[0]));
        let f1 = s * (ex * (b[1] - p0[1]) - ey * (b[0] - p0[0]));
        let df = f1 - f0;
        if df.abs() < 1e-300 {
            if f0 < 0.0 {
                return None;
            }
            continue;
        }
        let cross = -f0 / df;
        if df > 0.0 {
            if cross > lo {
                lo = cross;
            }
        } else if cross < hi {
            hi = cross;
        }
        if lo >= hi {
            return None;
        }
    }
    if lo < hi {
        Some((lo, hi))
    } else {
        None
    }
}

struct Scene<'a> {
    indices: &'a [u32],
    normals: &'a [f32],
    points: &'a [[f64; 3]],
    basis: &'a Basis,
    epsilon: f64,
}

impl Scene<'_> {
    /// The part of edge `ia`-`ib` that triangle `t` hides, if any.
    #[inline]
    fn occlusion(&self, t: usize, ia: u32, ib: u32) -> Option<(f64, f64)> {
        let tri = &self.indices[t * 3..t * 3 + 3];
        // The edge's own triangles (`edge.triangles` in the TS) are those with both its ends.
        if tri.contains(&ia) && tri.contains(&ib) {
            return None;
        }
        let (a, b) = (&self.points[ia as usize], &self.points[ib as usize]);
        let v = [&self.points[tri[0] as usize], &self.points[tri[1] as usize], &self.points[tri[2] as usize]];
        let (t0, t1) = clip_to_triangle(v, a, b)?;

        let n = [self.normals[t * 3] as f64, self.normals[t * 3 + 1] as f64, self.normals[t * 3 + 2] as f64];
        let n_dot_f = dot(n, &self.basis.forward);
        let n_len = hypot3(n[0], n[1], n[2]);
        #[allow(clippy::neg_cmp_op_on_partial_ord)]
        if !(n_len > 0.0) || n_dot_f.abs() < 1e-9 * n_len {
            return None;
        }
        let c = dot(n, &self.basis.to_world(v[0][0], v[0][1], v[0][2]));
        // `depthMargin`: edge depth minus the triangle plane's depth at parameter `t`.
        let margin = |t: f64| -> f64 {
            let q = self.basis.to_world(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0.0);
            (a[2] + (b[2] - a[2]) * t) - (c - dot(n, &q)) / n_dot_f
        };
        let (g0, g1) = (margin(t0), margin(t1));
        let (hid0, hid1) = (g0 < -self.epsilon, g1 < -self.epsilon);
        if hid0 && hid1 {
            return Some((t0, t1));
        }
        if hid0 == hid1 {
            return None;
        }
        let root = t0 + ((g0 + self.epsilon) / (g0 - g1)) * (t1 - t0);
        let r = js_min(t1, js_max(t0, root));
        Some(if hid0 { (t0, r) } else { (r, t1) })
    }
}

/// `mergeIntervals`, in place. The sort is stable, as `Array.prototype.sort` is,
/// and no bound is NaN: a normal that overflowed float32 makes the margins NaN,
/// and a NaN margin never hides anything.
fn merge_intervals(intervals: &mut Vec<(f64, f64)>) {
    if intervals.len() <= 1 {
        return;
    }
    intervals.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut last = 0;
    for i in 1..intervals.len() {
        let next = intervals[i];
        if next.0 <= intervals[last].1 {
            if next.1 > intervals[last].1 {
                intervals[last].1 = next.1;
            }
        } else {
            last += 1;
            intervals[last] = next;
        }
    }
    intervals.truncate(last + 1);
}

#[allow(clippy::too_many_arguments)]
pub fn hidden_line_drawing(
    positions: &[f32],
    indices: &[u32],
    faces: Option<&[u32]>,
    basis: &Basis,
    crease_cos: f64,
    tangent_cos: f64,
    depth_epsilon: Option<f64>,
    (part, parts): (u32, u32),
) -> HiddenLines {
    let projected = project(positions, basis);
    let points = &projected.points;
    let epsilon = depth_epsilon.unwrap_or(DEPTH_EPSILON_FRACTION * js_max(projected.span_depth, projected.span_xy));
    let degenerate_tol = DEGENERATE_FRACTION * js_max(projected.span_xy, 1.0);
    let min_run = MIN_RUN_FRACTION * js_max(projected.span_xy, 1.0);

    let normals = triangle_normals(positions, indices);
    let feature = feature_edges(indices, &normals, faces, crease_cos, tangent_cos);
    let grid = Grid::build(indices, points);
    let scene = Scene { indices, normals: &normals, points, basis, epsilon };

    let mut visible: Vec<f64> = Vec::new();
    let mut hidden: Vec<f64> = Vec::new();
    let mut seen = vec![0u32; indices.len() / 3];
    let mut intervals: Vec<(f64, f64)> = Vec::new();
    // `edgeSlice`: contiguous slices, so joining them in order gives the whole drawing.
    let bound = |k: u32| (feature.ends.len() as u64 * k as u64 / parts as u64) as usize;
    for (i, &(ia, ib)) in feature.ends[bound(part)..bound(part + 1)].iter().enumerate() {
        let (a, b) = (points[ia as usize], points[ib as usize]);
        let length = hypot2(b[0] - a[0], b[1] - a[1]);
        if length <= degenerate_tol || !(a[0].is_finite() && a[1].is_finite() && b[0].is_finite() && b[1].is_finite()) {
            continue;
        }
        let stamp = i as u32 + 1;
        intervals.clear();
        let r = grid.range(a[0].min(b[0]), a[1].min(b[1]), a[0].max(b[0]), a[1].max(b[1]));
        for row in r[2]..=r[3] {
            for col in r[0]..=r[1] {
                let c = (row * grid.cols + col) as usize;
                for &t in &grid.tris[grid.starts[c] as usize..grid.starts[c + 1] as usize] {
                    let t = t as usize;
                    if seen[t] == stamp {
                        continue;
                    }
                    seen[t] = stamp;
                    intervals.extend(scene.occlusion(t, ia, ib));
                }
            }
        }
        for &t in &grid.oversized {
            intervals.extend(scene.occlusion(t as usize, ia, ib));
        }
        merge_intervals(&mut intervals);

        // `emitRuns`: back to world-projected coordinates only here.
        let [ox, oy] = projected.origin;
        let push = |list: &mut Vec<f64>, t0: f64, t1: f64| {
            if (t1 - t0) * length <= min_run {
                return;
            }
            for t in [t0, t1] {
                list.push(ox + a[0] + (b[0] - a[0]) * t);
                list.push(oy + a[1] + (b[1] - a[1]) * t);
            }
        };
        let mut cursor = 0.0f64;
        for &(t0, t1) in &intervals {
            push(&mut visible, cursor, js_min(t0, 1.0));
            push(&mut hidden, js_max(t0, 0.0), js_min(t1, 1.0));
            cursor = js_max(cursor, t1);
        }
        push(&mut visible, cursor, 1.0);
    }
    HiddenLines {
        visible,
        hidden,
        counts: [feature.ends.len() as u32, feature.interior, feature.crease, grid.skipped],
    }
}
