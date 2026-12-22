//! Edge adjacency over a welded triangle mesh: `connectedComponents`
//! (`src/meshComponents.ts`) and the edge census of `analyzeMeshTopology`
//! (`src/meshTopology.ts`). Edges are interned by sorted vertex pair
//! (`EdgeIds`); the TS's `edgeKey` is injective on the same pair, so the edge
//! sets agree. Per-edge triangle lists are built in triangle order, so the
//! depth-first walk visits neighbours in exactly the TS order and every
//! component lists its triangles in the same order.

use crate::fxhash::FxMixHashMap;

const NONE: u32 = u32::MAX;
/// `head` marker of a vertex whose edges live in the hash map.
const HASHED: u32 = u32::MAX - 1;
/// Longest chain before a vertex moves to the hash map (an ordinary vertex has ~3).
const MAX_CHAIN: u32 = 32;

#[derive(Clone, Copy)]
struct EdgeNode {
    hi: u32,
    /// Next edge with the same lower vertex.
    next: u32,
}

/// Interns undirected vertex pairs as edge ids in first-seen order, exactly the
/// numbering a `Map<edgeKey, id>` gives.
///
/// Edges are chained per lower vertex, so a lookup is one array read plus a walk
/// of ~3 nodes on an ordinary mesh, with no hashing. Two inputs would break that
/// and use a hash map instead: a vertex of very high valence (a fan or a pole
/// makes the walks quadratic) moves there once its chain is `MAX_CHAIN` long,
/// and vertex ids far beyond the triangle count (which would size `head` by a
/// stray id) go there from the start.
pub struct EdgeIds {
    nodes: Vec<EdgeNode>,
    head: Vec<u32>,
    map: FxMixHashMap<u64, u32>,
}

impl EdgeIds {
    /// `max_vertex` is the largest id that will be passed; `sides` the number of lookups to expect.
    pub fn new(max_vertex: u32, sides: usize) -> EdgeIds {
        let nodes = Vec::with_capacity(sides / 2 + 16);
        let mut map: FxMixHashMap<u64, u32> = FxMixHashMap::default();
        let mut head = Vec::new();
        if max_vertex as u64 > sides as u64 * 4 + 1024 {
            map.reserve(sides / 2 + 16);
        } else {
            head = vec![NONE; max_vertex as usize + 1];
        }
        EdgeIds { nodes, head, map }
    }

    /// The largest vertex id of the listed triangles (0 for none).
    pub fn max_vertex(indices: &[u32], tris: impl Iterator<Item = usize>) -> u32 {
        let mut m = 0;
        for t in tris {
            m = m.max(indices[t * 3]).max(indices[t * 3 + 1]).max(indices[t * 3 + 2]);
        }
        m
    }

    #[inline]
    pub fn id(&mut self, a: u32, b: u32) -> u32 {
        let (lo, hi) = if a < b { (a, b) } else { (b, a) };
        let first = self.head.get(lo as usize).copied().unwrap_or(HASHED);
        if first == HASHED {
            return self.id_hashed(lo, hi);
        }
        let mut e = first;
        let mut steps = 0u32;
        while e != NONE {
            let node = self.nodes[e as usize];
            if node.hi == hi {
                return e;
            }
            e = node.next;
            steps += 1;
        }
        if steps >= MAX_CHAIN {
            self.move_to_hash(lo);
            return self.id_hashed(lo, hi);
        }
        let new = self.nodes.len() as u32;
        self.nodes.push(EdgeNode { hi, next: first });
        self.head[lo as usize] = new;
        new
    }

    #[cold]
    #[inline(never)]
    fn move_to_hash(&mut self, lo: u32) {
        let mut e = self.head[lo as usize];
        while e != NONE {
            let node = self.nodes[e as usize];
            self.map.insert(key(lo, node.hi), e);
            e = node.next;
        }
        self.head[lo as usize] = HASHED;
    }

    #[inline(never)]
    fn id_hashed(&mut self, lo: u32, hi: u32) -> u32 {
        let new = self.nodes.len() as u32;
        let e = *self.map.entry(key(lo, hi)).or_insert(new);
        if e == new {
            self.nodes.push(EdgeNode { hi, next: NONE });
        }
        e
    }
}

#[inline]
pub fn key(a: u32, b: u32) -> u64 {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    ((lo as u64) << 32) | hi as u64
}

pub struct Components {
    /// Triangle ids, component after component, in the TS visit order.
    pub order: Vec<u32>,
    /// `offsets[c]..offsets[c+1]` is component c in `order`.
    pub offsets: Vec<u32>,
}

/// Edge -> triangles CSR over a list of triangles, reproducing the TS
/// `Map<edgeKey, number[]>`: edges are numbered in first-seen order, and each
/// edge's triangle list is in insertion order with duplicates kept (a triangle
/// that uses an edge twice is listed twice, as the TS pushes it twice).
/// Triangle slots are positions in `tri_ids`, so a subset of the mesh works.
pub struct EdgeTable {
    /// Triangle id per slot.
    pub tri_ids: Vec<u32>,
    /// Edge id per side, `slot * 3 + k`, sides in the TS order 0-1, 1-2, 2-0.
    pub side_edge: Vec<u32>,
    /// `start[e]..start[e+1]` indexes `tris`.
    pub start: Vec<u32>,
    /// Triangle ids (not slots), in insertion order per edge.
    pub tris: Vec<u32>,
}

impl EdgeTable {
    pub fn build(indices: &[u32], tri_ids: Vec<u32>) -> EdgeTable {
        let n = tri_ids.len();
        let mut side_edge: Vec<u32> = Vec::with_capacity(n * 3);
        let mut ids = EdgeIds::new(EdgeIds::max_vertex(indices, tri_ids.iter().map(|&t| t as usize)), n * 3);
        let mut count: Vec<u32> = Vec::with_capacity(n * 3 / 2 + 16);
        for &t in &tri_ids {
            let t = t as usize;
            let i0 = indices[t * 3];
            let i1 = indices[t * 3 + 1];
            let i2 = indices[t * 3 + 2];
            for (a, b) in [(i0, i1), (i1, i2), (i2, i0)] {
                let next = count.len() as u32;
                let e = ids.id(a, b);
                if e == next {
                    count.push(0);
                }
                count[e as usize] += 1;
                side_edge.push(e);
            }
        }
        drop(ids);
        let m = count.len();
        let mut start: Vec<u32> = Vec::with_capacity(m + 1);
        let mut acc = 0u32;
        start.push(0);
        for c in &count {
            acc += c;
            start.push(acc);
        }
        let mut fill: Vec<u32> = start[..m].to_vec();
        let mut tris = vec![0u32; acc as usize];
        for (s, &e) in side_edge.iter().enumerate() {
            let f = &mut fill[e as usize];
            tris[*f as usize] = tri_ids[s / 3];
            *f += 1;
        }
        EdgeTable { tri_ids, side_edge, start, tris }
    }

    /// The table over every triangle of `indices`.
    pub fn full(indices: &[u32]) -> EdgeTable {
        EdgeTable::build(indices, (0..(indices.len() / 3) as u32).collect())
    }

    #[inline]
    pub fn edge_tris(&self, e: u32) -> &[u32] {
        &self.tris[self.start[e as usize] as usize..self.start[e as usize + 1] as usize]
    }
}

pub fn components(indices: &[u32]) -> Components {
    let n = indices.len() / 3;
    let table = EdgeTable::full(indices);
    let mut visited = vec![false; n];
    let mut order: Vec<u32> = Vec::with_capacity(n);
    let mut offsets: Vec<u32> = vec![0];
    let mut stack: Vec<u32> = Vec::new();
    for s in 0..n {
        if visited[s] {
            continue;
        }
        visited[s] = true;
        stack.push(s as u32);
        while let Some(t) = stack.pop() {
            order.push(t);
            for k in 0..3 {
                for &nb in table.edge_tris(table.side_edge[t as usize * 3 + k]) {
                    if !visited[nb as usize] {
                        visited[nb as usize] = true;
                        stack.push(nb);
                    }
                }
            }
        }
        offsets.push(order.len() as u32);
    }
    Components { order, offsets }
}

/// `[free, manifold, nonManifold]` edge counts over the triangles `tris` yields.
fn census(indices: &[u32], tris: impl Iterator<Item = usize> + Clone, n: usize) -> [u32; 3] {
    let mut ids = EdgeIds::new(EdgeIds::max_vertex(indices, tris.clone()), n * 3);
    let mut counts: Vec<u32> = Vec::with_capacity(n * 3 / 2 + 16);
    for t in tris {
        let (i0, i1, i2) = (indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
        for (a, b) in [(i0, i1), (i1, i2), (i2, i0)] {
            let e = ids.id(a, b) as usize;
            if e == counts.len() {
                counts.push(1);
            } else {
                counts[e] += 1;
            }
        }
    }
    let mut out = [0u32; 3];
    for c in counts {
        out[(c.min(3) - 1) as usize] += 1;
    }
    out
}

/// The census over the listed triangles.
pub fn edge_census(indices: &[u32], triangles: &[u32]) -> [u32; 3] {
    census(indices, triangles.iter().map(|&t| t as usize), triangles.len())
}

/// The census over every triangle of `indices` (used by the mass properties
/// watertight check, which does not materialize an all-triangle id list).
pub fn edge_census_all(indices: &[u32]) -> [u32; 3] {
    let n = indices.len() / 3;
    census(indices, 0..n, n)
}

/// `[free, manifold, nonManifold, degenerate]` for `analyzeMeshTopology`
/// (`src/meshTopology.ts`): the edge census plus the per-triangle area check
/// (`Math.hypot(...) / 2 <= 1e-9`). Reading past the end of `positions` yields
/// NaN, matching JS's `undefined` arithmetic, so malformed vertex ids count
/// as non-degenerate rather than trapping.
pub fn topology_counts(positions: &[f32], indices: &[u32], triangles: &[u32]) -> [u32; 4] {
    let [free, manifold, non_manifold] = edge_census(indices, triangles);
    let mut degenerate = 0u32;
    for &t in triangles {
        let t = t as usize;
        let i0 = indices[t * 3];
        let i1 = indices[t * 3 + 1];
        let i2 = indices[t * 3 + 2];
        let pos = |id: u32, axis: u32| -> f64 {
            let idx = id as u64 * 3 + axis as u64;
            if idx < positions.len() as u64 {
                positions[idx as usize] as f64
            } else {
                f64::NAN
            }
        };
        let ax = pos(i0, 0);
        let ay = pos(i0, 1);
        let az = pos(i0, 2);
        let bx = pos(i1, 0);
        let by = pos(i1, 1);
        let bz = pos(i1, 2);
        let cx = pos(i2, 0);
        let cy = pos(i2, 1);
        let cz = pos(i2, 2);
        let ux = bx - ax;
        let uy = by - ay;
        let uz = bz - az;
        let vx = cx - ax;
        let vy = cy - ay;
        let vz = cz - az;
        let cxp = uy * vz - uz * vy;
        let cyp = uz * vx - ux * vz;
        let czp = ux * vy - uy * vx;
        let area = crate::jsmath::hypot3(cxp, cyp, czp) / 2.0;
        if area <= 1e-9 {
            degenerate += 1;
        }
    }
    [free, manifold, non_manifold, degenerate]
}
