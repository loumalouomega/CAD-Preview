import type { Vec3 } from "./editOps";

/**
 * Where quadrilateral faces meet tetrahedra, Gmsh adds pyramids and then moves
 * the interior nodes around them to make room. It does not always check the
 * tetrahedra on the far side of a move, so a few can end up inside out and
 * folded over their neighbours. Gmsh then reverses their node order, so their
 * volume reads positive and nothing reports them.
 *
 * `unfoldTets` finds them from their neighbours, which must lie on opposite
 * sides of the face they share, and moves interior nodes until none is left.
 */

export interface TetMesh {
  nodes: ReadonlyMap<number, Vec3>;
  tets: ReadonlyArray<readonly number[]>;
  /** Four base corners in order, then the tip. */
  pyramids: ReadonlyArray<readonly number[]>;
  /** Nodes that may move: inside a volume, and not part of a hexahedron or prism. */
  free: ReadonlySet<number>;
}

export interface UnfoldResult {
  moved: Map<number, Vec3>;
  /** Tetrahedra that were inside out, and those that still are. */
  folded: number;
  remaining: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Mean-ratio quality with the sign of the volume: 1 for a regular tetrahedron, negative when inside out. */
function quality(a: Vec3, b: Vec3, c: Vec3, d: Vec3): number {
  const [u, v, w] = [sub(b, a), sub(c, a), sub(d, a)];
  const volume = dot(cross(u, v), w) / 6;
  const edges = [u, v, w, sub(c, b), sub(d, b), sub(d, c)].reduce((s, e) => s + dot(e, e), 0);
  return edges === 0 ? 0 : (12 * Math.sign(volume) * Math.cbrt(3 * volume) ** 2) / edges;
}

/** The face opposite each corner, all four seen the same way round from outside. */
const FACES = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];

/** Whether each tetrahedron must be reversed to run the same way round as its neighbours. */
function reversals(tets: TetMesh["tets"], at: ReadonlyMap<number, Vec3>): Uint8Array {
  const around = new Map<number, number[]>();
  tets.forEach((t, i) => t.forEach((n) => {
    const list = around.get(n);
    if (list) list.push(i);
    else around.set(n, [i]);
  }));
  const reversed = new Uint8Array(tets.length);
  const seen = new Uint8Array(tets.length);
  for (let first = 0; first < tets.length; first++) {
    if (seen[first]) continue;
    seen[first] = 1;
    const group = [first];
    let volume = 0;
    for (let g = 0; g < group.length; g++) {
      const i = group[g];
      const t = tets[i];
      const [a, b, c, d] = t.map((n) => at.get(n)!);
      volume += dot(cross(sub(b, a), sub(c, a)), sub(d, a)) * (reversed[i] ? -1 : 1);
      for (const face of FACES) {
        const [p, q, r] = face.map((k) => t[k]);
        const j = around.get(p)!.find((k) => k !== i && tets[k].includes(q) && tets[k].includes(r));
        if (j === undefined || seen[j]) continue;
        const other = FACES.find((f) => f.every((k) => tets[j][k] === p || tets[j][k] === q || tets[j][k] === r))!.map((k) => tets[j][k]);
        const sameTurn = other[(other.indexOf(p) + 1) % 3] === q;
        reversed[j] = sameTurn ? 1 - reversed[i] : reversed[i];
        seen[j] = 1;
        group.push(j);
      }
    }
    if (volume < 0) for (const i of group) reversed[i] = 1 - reversed[i];
  }
  return reversed;
}

const PASSES = 12;

export function unfoldTets(mesh: TetMesh): UnfoldResult {
  const at = new Map(mesh.nodes);
  const reversed = reversals(mesh.tets, at);
  const tets = mesh.tets.map(([a, b, c, d], i) => (reversed[i] ? [b, a, c, d] : [a, b, c, d]));
  const ofTet = (t: number[]): number => quality(at.get(t[0])!, at.get(t[1])!, at.get(t[2])!, at.get(t[3])!);
  let bad = tets.filter((t) => ofTet(t) <= 0);
  const folded = bad.length;
  const moved = new Map<number, Vec3>();
  if (folded === 0) return { moved, folded, remaining: 0 };

  /** Node -> the tetrahedra to keep valid around it; a pyramid counts as the four at its base corners. */
  const around = new Map<number, number[][]>([...mesh.free].map((n) => [n, []]));
  for (const t of tets) for (const n of t) around.get(n)?.push(t);
  for (const [a, b, c, d, tip] of mesh.pyramids) {
    const [pa, pb, pc, pd, pt] = [a, b, c, d, tip].map((n) => at.get(n)!);
    const ring = dot(cross(sub(pc, pa), sub(pd, pb)), sub(pt, pa)) > 0 ? [a, b, c, d] : [d, c, b, a];
    ring.forEach((n, i) => around.get(tip)?.push([n, ring[(i + 1) % 4], ring[(i + 3) % 4], tip]));
  }

  const improve = (node: number): void => {
    const star = around.get(node)!;
    const start = at.get(node)!;
    const others = [...new Set(star.flat())].filter((n) => n !== node).map((n) => at.get(n)!);
    const size = others.reduce((s, p) => s + Math.hypot(...sub(p, start)), 0) / others.length;
    let best = start;
    const worst = (p: Vec3): number => {
      at.set(node, p);
      return star.reduce((min, t) => Math.min(min, ofTet(t)), Infinity);
    };
    let value = worst(start);
    const consider = (p: Vec3): void => {
      const q = worst(p);
      if (q > value) { value = q; best = p; }
    };
    consider([0, 1, 2].map((i) => others.reduce((s, p) => s + p[i], 0) / others.length) as Vec3);
    for (let step = size / 4; step > size / 500; step /= 2) {
      for (let tries = 0; tries < 8; tries++) {
        const from = best;
        for (const i of [0, 1, 2]) for (const s of [step, -step]) { const p: Vec3 = [...from]; p[i] += s; consider(p); }
        if (best === from) break;
      }
    }
    at.set(node, best);
    if (best !== start) moved.set(node, best);
  };
  for (let pass = 0; pass < PASSES && bad.length > 0; pass++) {
    const nodes = new Set(bad.flat());
    // Neighbours help only once the corners alone have not been enough.
    if (pass >= 3) for (const n of [...nodes]) for (const t of around.get(n) ?? []) for (const m of t) nodes.add(m);
    for (const n of nodes) if (around.has(n)) improve(n);
    bad = tets.filter((t) => ofTet(t) <= 0);
  }
  return { moved, folded, remaining: bad.length };
}
