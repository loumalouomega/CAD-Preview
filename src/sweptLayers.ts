import type { Vec3 } from "./editOps";
import type { SweptSolid, SweptWall } from "./sweepLayout";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmshApi = any;

/** `Mesh.Algorithm` 8. */
const FRONTAL_FOR_QUADS = 8;
/** Gmsh element type numbers. */
const LINE = 1, TRIANGLE = 2, QUAD = 3, HEXAHEDRON = 5, PRISM = 6;

interface Elements { type: number; nodes: number[] }

const add = (a: Vec3, d: Vec3, t: number): Vec3 => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * Fills the swept solids with layers of hexahedra inside Gmsh's own model:
 * the start face is meshed once, and its nodes are carried up through every
 * solid stacked on it. Nodes on edges and faces that touch something else
 * belong to those edges and faces, so neighbours, swept or not, use the same
 * ones.
 *
 * `solids` come from `layoutSweeps`, each after the one it starts from. It runs
 * once every size and option is set, and leaves `Mesh.MeshOnlyEmpty` on, so
 * that the last generate fills only what is still empty.
 */
export function buildSweptLayers(gmsh: GmshApi, solids: readonly SweptSolid[]): void {
  const mesh = gmsh.model.mesh;
  const position = new Map<number, Vec3>();
  const remember = (tags: number[], coord: number[]): void => tags.forEach((t, i) => position.set(t, [coord[3 * i], coord[3 * i + 1], coord[3 * i + 2]]));
  const nodesOn = (dim: number, tag: number, withBoundary: boolean): number[] => {
    const n = mesh.getNodes(dim, tag, withBoundary, false) as { nodeTags: number[]; coord: number[] };
    remember(n.nodeTags, n.coord);
    return [...new Set(n.nodeTags)];
  };
  const elementsOn = (dim: number, tag: number): Elements[] => {
    const e = mesh.getElements(dim, tag) as { elementTypes: number[]; nodeTags: number[][] };
    const corners: Record<number, number> = { [LINE]: 2, [TRIANGLE]: 3, [QUAD]: 4 };
    return e.elementTypes.flatMap((type, i) => {
      const n = corners[type];
      if (!n) throw new Error(`unexpected element type ${type} on a swept face`);
      const nodes = e.nodeTags[i];
      return Array.from({ length: nodes.length / n }, (_, k) => ({ type, nodes: nodes.slice(k * n, k * n + n) }));
    });
  };
  /** An edge's segments, and the nodes inside it. */
  const edge = (curve: number): { inner: number[]; lines: Elements[] } => {
    nodesOn(1, curve, true);
    return { inner: nodesOn(1, curve, false), lines: elementsOn(1, curve) };
  };
  const addNodes = (dim: number, tag: number, coords: Vec3[]): number[] => {
    if (coords.length === 0) return [];
    const first = (mesh.getMaxNodeTag() as { maxTag: number }).maxTag + 1;
    const tags = coords.map((_, i) => first + i);
    const flat = coords.flat();
    const params = dim === 3 ? [] : (gmsh.model.getParametrization(dim, tag, flat) as { parametricCoord: number[] }).parametricCoord;
    mesh.addNodes(dim, tag, tags, flat, params);
    remember(tags, flat);
    return tags;
  };
  const addElements = (tag: number, type: number, elements: number[][]): void => {
    if (elements.length > 0) mesh.addElementsByType(tag, type, [], elements.flat());
  };
  const normalOf = (nodes: number[]): Vec3 => {
    const [a, b, c] = nodes.map((n) => position.get(n)!);
    const d = nodes.length > 3 ? position.get(nodes[3])! : a;
    return cross(sub(c, a), nodes.length > 3 ? sub(d, b) : sub(c, b));
  };
  /** Whether an element on `face` runs with the surface's own normal. */
  const withSurface = (face: number, nodes: number[]): boolean => {
    const centre = nodes.map((n) => position.get(n)!).reduce((s, p) => add(s, p, 1 / nodes.length), [0, 0, 0] as Vec3);
    const { parametricCoord } = gmsh.model.getParametrization(2, face, [...centre]) as { parametricCoord: number[] };
    const { normals } = gmsh.model.getNormal(face, parametricCoord) as { normals: number[] };
    return dot(normalOf(nodes), normals as unknown as Vec3) > 0;
  };
  /** Replaces a face's mesh, keeping the orientation Gmsh had given it. */
  const replaceFace = (face: number, build: () => number[][], type?: number): void => {
    const before = elementsOn(2, face)[0];
    nodesOn(2, face, true);
    const outward = before ? withSurface(face, before.nodes) : true;
    mesh.clear([2, face]);
    const elements = build();
    if (elements.length === 0) return;
    const flip = withSurface(face, elements[0]) !== outward;
    const oriented = flip ? elements.map((e) => [...e].reverse()) : elements;
    for (const t of type ? [type] : [TRIANGLE, QUAD]) addElements(face, t, oriented.filter((e) => e.length === (t === TRIANGLE ? 3 : 4)));
  };
  const nearest = (among: readonly number[], p: Vec3, tol: number, what: string): number => {
    let best = -1;
    let bestD = Infinity;
    for (const n of among) {
      const q = position.get(n)!;
      const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (d < bestD) { bestD = d; best = n; }
    }
    if (bestD > tol) throw new Error(`the mesh of ${what} does not line up with its start face`);
    return best;
  };

  for (const s of solids) {
    mesh.setRecombine(2, s.base);
    mesh.setAlgorithm(2, s.base, FRONTAL_FOR_QUADS);
  }

  // 1. Edges. The uprights get one segment per layer; each edge of an end face
  //    gets the same nodes as the matching edge of the start face. Gmsh may
  //    change a requested edge division to keep quadrilateral faces even, so
  //    the uprights are placed here, not requested.
  //    An even division all round is what lets a start face be all quadrilaterals.
  gmsh.option.setNumber("Mesh.RecombineAll", 1);
  mesh.generate(1);
  gmsh.option.setNumber("Mesh.RecombineAll", 0);
  for (const s of solids) {
    for (const c of new Set(s.walls.flatMap((w) => w.uprights))) {
      const { inner } = edge(c);
      const innerSet = new Set(inner);
      const ends = nodesOn(1, c, true).filter((n) => !innerSet.has(n));
      const [from, to] = ends.sort((a, b) => dot(position.get(a)!, s.dir) - dot(position.get(b)!, s.dir));
      mesh.clear([1, c]);
      const start = position.get(from)!;
      const between = addNodes(1, c, Array.from({ length: s.layers - 1 }, (_, k) => add(start, s.dir, ((k + 1) * s.length) / s.layers)));
      const line = [from, ...between, to];
      addElements(c, LINE, line.slice(1).map((n, k) => [line[k], n]));
    }
  }
  const copiedEdges = new Set<number>();
  for (const s of solids) {
    for (const w of s.walls) {
      if (copiedEdges.has(w.top)) continue;
      copiedEdges.add(w.top);
      const { inner, lines } = edge(w.bottom);
      const topInner = new Set(nodesOn(1, w.top, false));
      const ends = nodesOn(1, w.top, true).filter((n) => !topInner.has(n));
      mesh.clear([1, w.top]);
      const up = addNodes(1, w.top, inner.map((n) => add(position.get(n)!, s.dir, s.length)));
      const map = new Map(inner.map((n, i) => [n, up[i]]));
      const lift = (n: number): number => {
        if (!map.has(n)) map.set(n, nearest(ends, add(position.get(n)!, s.dir, s.length), 1e-4 * s.length, s.solid));
        return map.get(n)!;
      };
      addElements(w.top, LINE, lines.map((l) => l.nodes.map(lift)));
    }
  }

  // 2. Faces. Gmsh meshes them all; the end faces and walls are then replaced.
  mesh.generate(2);
  /** Node of the start face -> its node on every level, the start included. */
  const columns = new Map<number, number[]>();
  const builtWalls = new Set<number>();
  for (const s of solids) {
    const step = s.length / s.layers;
    const tol = Math.min(1e-4 * s.length, 1e-2 * step);
    const levels = Array.from({ length: s.layers - 1 }, (_, k) => k + 1);

    const wallColumns = (w: SweptWall): void => {
      const { inner, lines } = edge(w.bottom);
      const isInner = new Set(inner);
      const topNodes = nodesOn(1, w.top, true);
      const uprightNodes = w.uprights.flatMap((c) => nodesOn(1, c, true));
      for (const n of new Set(lines.flatMap((l) => l.nodes))) {
        if (columns.has(n) || isInner.has(n)) continue;
        columns.set(n, [n, ...levels.map((k) => nearest(uprightNodes, add(position.get(n)!, s.dir, k * step), tol, s.solid)), nearest(topNodes, add(position.get(n)!, s.dir, s.length), tol, s.solid)]);
      }
      if (builtWalls.has(w.face)) return;
      builtWalls.add(w.face);
      replaceFace(w.face, () => {
        const rows = levels.map((k) => addNodes(2, w.face, inner.map((n) => add(position.get(n)!, s.dir, k * step))));
        inner.forEach((n, i) => columns.set(n, [n, ...rows.map((r) => r[i]), nearest(topNodes, add(position.get(n)!, s.dir, s.length), tol, s.solid)]));
        return lines.flatMap(({ nodes: [a, b] }) => {
          const [ca, cb] = [columns.get(a)!, columns.get(b)!];
          return Array.from({ length: s.layers }, (_, k) => [ca[k], cb[k], cb[k + 1], ca[k + 1]]);
        });
      }, QUAD);
    };
    s.walls.forEach(wallColumns);

    const faces = elementsOn(2, s.base);
    const inner = nodesOn(2, s.base, false);
    const rows = levels.map((k) => addNodes(3, s.volume, inner.map((n) => add(position.get(n)!, s.dir, k * step))));
    replaceFace(s.top, () => {
      const last = addNodes(2, s.top, inner.map((n) => add(position.get(n)!, s.dir, s.length)));
      inner.forEach((n, i) => columns.set(n, [n, ...rows.map((r) => r[i]), last[i]]));
      return faces.map((f) => f.nodes.map((n) => columns.get(n)![s.layers]));
    });

    const solidsOf = (type: number): number[][] =>
      faces.filter((f) => f.type === type).flatMap(({ nodes }) => {
        const ring = dot(normalOf(nodes), s.dir) > 0 ? nodes : [...nodes].reverse();
        const cols = ring.map((n) => columns.get(n)!);
        return Array.from({ length: s.layers }, (_, k) => [...cols.map((c) => c[k]), ...cols.map((c) => c[k + 1])]);
      });
    // Gmsh puts transition pyramids on both sides of a quadrilateral face,
    // except inside a transfinite volume. This one is full, so nothing remeshes it.
    mesh.setTransfiniteVolume(s.volume);
    addElements(s.volume, HEXAHEDRON, solidsOf(QUAD));
    addElements(s.volume, PRISM, solidsOf(TRIANGLE));
  }

  gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 1);
}
