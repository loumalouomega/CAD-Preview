import { describe, expect, it } from "vitest";
import { unfoldTets, type TetMesh } from "./foldedTets";
import type { Vec3 } from "./editOps";

const volume = (at: ReadonlyMap<number, Vec3>, [a, b, c, d]: readonly number[]): number => {
  const [p, q, r, s] = [a, b, c, d].map((n) => at.get(n)!);
  const e = (x: Vec3): Vec3 => [x[0] - p[0], x[1] - p[1], x[2] - p[2]];
  const [u, v, w] = [e(q), e(r), e(s)];
  return (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
};
/** As Gmsh writes them: every tetrahedron with a positive volume, folded or not. */
const positive = (at: ReadonlyMap<number, Vec3>, tets: number[][]): number[][] =>
  tets.map((t) => (volume(at, t) < 0 ? [t[1], t[0], t[2], t[3]] : t));

/** The unit cube, twelve boundary triangles joined to one interior node (9). */
function cube(centre: Vec3): TetMesh {
  const nodes = new Map<number, Vec3>([...Array(8)].map((_, i) => [i + 1, [i & 1, (i >> 1) & 1, i >> 2] as Vec3]));
  nodes.set(9, centre);
  const quads = [[1, 2, 4, 3], [5, 6, 8, 7], [1, 2, 6, 5], [3, 4, 8, 7], [1, 3, 7, 5], [2, 4, 8, 6]];
  const tets = quads.flatMap(([a, b, c, d]) => [[a, b, c, 9], [a, c, d, 9]]);
  return { nodes, tets: positive(nodes, tets), pyramids: [], free: new Set([9]) };
}
const total = (m: TetMesh, moved: Map<number, Vec3> = new Map()): number => {
  const at = new Map([...m.nodes, ...moved]);
  return m.tets.reduce((s, t) => s + Math.abs(volume(at, t)), 0);
};

describe("unfoldTets", () => {
  it("leaves a valid mesh alone", () => {
    expect(unfoldTets(cube([0.5, 0.5, 0.5]))).toEqual({ moved: new Map(), folded: 0, remaining: 0 });
  });

  it("finds tetrahedra folded over their neighbours and moves the node back inside", () => {
    const mesh = cube([0.5, 0.5, 1.3]);
    expect(total(mesh)).toBeGreaterThan(1.1);
    const r = unfoldTets(mesh);
    expect(r).toMatchObject({ folded: 2, remaining: 0 });
    expect(total(mesh, r.moved)).toBeCloseTo(1, 9);
    for (const x of r.moved.get(9)!) { expect(x).toBeGreaterThan(0.2); expect(x).toBeLessThan(0.8); }
  });

  it("keeps a pyramid's tip on its own side", () => {
    const mesh = cube([0.5, 0.5, 1.3]);
    const at = mesh.nodes;
    // The face z = 0 belongs to a hexahedron, so a pyramid stands on it instead of two tetrahedra.
    const r = unfoldTets({ ...mesh, tets: mesh.tets.filter((t) => t.some((n) => n !== 9 && at.get(n)![2] > 0)), pyramids: [[1, 2, 4, 3, 9]] });
    expect(r.remaining).toBe(0);
    expect(r.moved.get(9)![2]).toBeGreaterThan(0);
    expect(r.moved.get(9)![2]).toBeLessThan(1);
  });

  it("reports what it cannot repair", () => {
    const r = unfoldTets({ ...cube([0.5, 0.5, 1.3]), free: new Set() });
    expect(r).toEqual({ moved: new Map(), folded: 2, remaining: 2 });
  });
});
