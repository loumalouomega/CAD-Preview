import { describe, expect, it } from "vitest";
import { block } from "./disassemblyFixtures";
import { explodedMesh, trailsOf, visibleStretches, type ExplodedSheetView } from "./explodedDrawing";
import { solidOf } from "./partRemoval";
import type { Vec3 } from "./editOps";

const low = block("a", [0, 0, 0], [10, 10, 10]), high = block("b", [0, 0, 10], [10, 10, 14]);
const joined = (() => {
  const positions = new Float32Array([...low.positions, ...high.positions]), first = low.positions.length / 3;
  return { positions, indices: new Uint32Array([...low.indices, ...[...high.indices].map((i) => i + first)]), solidOf: [...Array(low.indices.length / 3).fill("solid-0"), ...Array(high.indices.length / 3).fill("solid-1")] as string[] };
})();
const view: ExplodedSheetView = { label: "Service", moves: [{ solid: "solid-1", by: [[0, 0, 20], [30, 0, 0]] }], groups: [{ name: "Lid", solids: ["solid-1"] }] };

describe("exploded drawing", () => {
  it("moves one body and leaves the model and the other body alone", () => {
    const before = [...joined.positions], moved = explodedMesh(joined.positions, joined.indices, joined.solidOf, view);
    expect([...joined.positions]).toEqual(before);
    const half = low.indices.length, body = (from: number, to: number) => solidOf({ id: "x", positions: moved.positions, indices: moved.indices.slice(from, to) });
    expect(body(0, half).centre.map((x) => Math.round(x * 1e4) / 1e4)).toEqual([5, 5, 5]);
    expect(body(half, moved.indices.length).centre.map((x) => Math.round(x * 1e4) / 1e4)).toEqual([35, 5, 32]);
    expect(body(half, moved.indices.length).volume).toBeCloseTo(400, 3);
  });

  it("gives each body its own copy of a corner that both use", () => {
    // Two triangles on a shared edge, one in each body.
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), indices = new Uint32Array([0, 1, 2, 1, 3, 2]);
    const moved = explodedMesh(positions, indices, ["solid-0", "solid-1"], view);
    expect(moved.positions).toHaveLength(18);
    expect([...moved.positions.slice(moved.indices[0]! * 3, moved.indices[0]! * 3 + 3)]).toEqual([0, 0, 0]);
  });

  it("ends each trail where the part belongs, with a corner for each step", () => {
    const [trail] = trailsOf(joined.positions, joined.indices, joined.solidOf, view);
    expect(trail!.name).toBe("Lid");
    expect(trail!.points.map((p) => p.map((x) => Math.round(x * 1e4) / 1e4))).toEqual([[35, 5, 32], [5, 5, 32], [5, 5, 12]]);
    expect(trailsOf(joined.positions, joined.indices, joined.solidOf, { ...view, moves: [] })).toEqual([]);
  });

  it("draws one trail for each loose piece of a part, and one for pieces that touch", () => {
    const bodies = [block("a", [0, 0, 0], [1, 1, 9]), block("b", [5, 0, 0], [6, 1, 9]), block("c", [5, 0, 9], [6, 1, 10])];
    const positions: number[] = [], indices: number[] = [], solids: string[] = [];
    bodies.forEach((b, n) => { const first = positions.length / 3; positions.push(...b.positions); for (const i of b.indices) indices.push(first + i); for (let t = 0; t < b.indices.length / 3; t++) solids.push(`solid-${n}`); });
    const up: Vec3[] = [[0, 0, 20]], ids = ["solid-0", "solid-1", "solid-2"];
    const trails = trailsOf(new Float32Array(positions), new Uint32Array(indices), solids, { label: "x", moves: ids.map((solid) => ({ solid, by: up })), groups: [{ name: "Bolts", solids: ids }] });
    expect(trails.map((t) => t.points[1]!.map((x) => Math.round(x * 1e4) / 1e4))).toEqual([[0.5, 0.5, 4.5], [5.5, 0.5, 5]]);
  });

  it("leaves out the stretches that something hides", () => {
    const line: Vec3[] = [[0, 0, 0], [10, 0, 0]], parts = visibleStretches(line, (p) => p[0] > 3 && p[0] < 6);
    expect(parts.map((s) => s.map((p) => Number(p[0].toFixed(2))))).toEqual([[0, 3], [6, 10]]);
    expect(visibleStretches(line, () => true)).toEqual([]);
    expect(visibleStretches(line, () => false)).toEqual([line]);
  });
});
