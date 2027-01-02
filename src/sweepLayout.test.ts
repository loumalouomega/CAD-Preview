import { describe, expect, it } from "vitest";
import { layoutSweeps, type ModelTopology, type SolidTopology, type SweptSolid } from "./sweepLayout";
import type { Vec3 } from "./editOps";

const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
type Box = { id: string; part?: string; layers: number; min: Vec3; max: Vec3; directions?: Vec3[] };

/** Axis-aligned boxes on a shared grid: every box is cut at each grid line, as a conformal fragment leaves it. */
function model(boxes: Box[]): { solids: SolidTopology[]; model: ModelTopology } {
  const points = new Map<number, Vec3>();
  const curves = new Map<number, number[]>();
  const ids = new Map<string, number>();
  const idOf = (key: string): number => {
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    return ids.get(key)!;
  };
  const grid = [0, 1, 2].map((a) => [...new Set(boxes.flatMap((b) => [b.min[a], b.max[a]]))].sort((p, q) => p - q));
  const point = (p: Vec3): number => {
    const id = idOf(`p${p.join()}`);
    points.set(id, p);
    return id;
  };
  const curve = (p: Vec3, q: Vec3): number => {
    const id = idOf(`c${[p.join(), q.join()].sort().join("|")}`);
    curves.set(id, [point(p), point(q)]);
    return id;
  };
  const within = (lines: number[], lo: number, hi: number): Array<[number, number]> =>
    lines.filter((v) => v >= lo && v <= hi).slice(1).map((v, i, all) => [i === 0 ? lo : all[i - 1], v]);
  // A face is divided only where another box's own face ends on it.
  const cutsOf = (box: Box, axis: number, level: number, along: number): number[] => {
    const other = 3 - axis - along;
    return grid[along].filter((v) => v === box.min[along] || v === box.max[along] || boxes.some((b) =>
      b !== box && (b.min[axis] === level || b.max[axis] === level) && (b.min[along] === v || b.max[along] === v)
      && b.min[other] < box.max[other] && b.max[other] > box.min[other] && b.min[along] < box.max[along] && b.max[along] > box.min[along]));
  };
  const solids = boxes.map((box, volume): SolidTopology => {
    const faces = [0, 1, 2].flatMap((axis) => [box.min[axis], box.max[axis]].flatMap((level) => {
      const [u, v] = [0, 1, 2].filter((a) => a !== axis);
      const at = (a: number, b: number): Vec3 => { const p: Vec3 = [0, 0, 0]; p[axis] = level; p[u] = a; p[v] = b; return p; };
      return within(cutsOf(box, axis, level, u), box.min[u], box.max[u]).flatMap(([u0, u1]) =>
        within(cutsOf(box, axis, level, v), box.min[v], box.max[v]).map(([v0, v1]) => ({
          tag: idOf(`f${axis}@${level}:${u0},${u1},${v0},${v1}`),
          curves: [curve(at(u0, v0), at(u1, v0)), curve(at(u1, v0), at(u1, v1)), curve(at(u0, v1), at(u1, v1)), curve(at(u0, v0), at(u0, v1))],
        })));
    }));
    return { solid: box.id, part: box.part ?? box.id, layers: box.layers, volume, directions: box.directions ?? [X, Y, Z], faces };
  });
  return { solids, model: { curves, points } };
}
const lay = (boxes: Box[]) => { const m = model(boxes); return layoutSweeps(m.solids, m.model); };
const solidsOf = (boxes: Box[]): SweptSolid[] => { const r = lay(boxes); if (!Array.isArray(r)) throw new Error(JSON.stringify(r)); return r; };

describe("layoutSweeps", () => {
  it("runs through a stack from one end to the other, whatever the listing order", () => {
    const r = solidsOf([
      { id: "top", layers: 4, min: [0, 0, 5], max: [3, 4, 9] },
      { id: "bottom", layers: 2, min: [0, 0, 0], max: [3, 4, 2] },
      { id: "middle", layers: 3, min: [0, 0, 2], max: [3, 4, 5] },
    ]);
    expect(r.map((s) => [s.solid, s.layers, s.length])).toEqual([["bottom", 2, 2], ["middle", 3, 3], ["top", 4, 4]]);
    expect(r.every((s) => s.dir === Z)).toBe(true);
    expect(r[0].top).toBe(r[1].base);
    expect(r[1].top).toBe(r[2].base);
    expect(r[0].walls.map((w) => w.uprights.length)).toEqual([2, 2, 2, 2]);
  });

  it("keeps a lone solid's first direction", () => {
    expect(solidsOf([{ id: "a", layers: 1, min: [0, 0, 0], max: [3, 4, 5] }])[0].dir).toBe(X);
  });

  it("accepts a side wall split lengthways and refuses the end face it divides", () => {
    const plate: Box = { id: "plate", layers: 2, min: [0, 0, 0], max: [4, 4, 1] };
    const pad: Box = { id: "pad", layers: 2, min: [0, 0, 1], max: [4, 2, 2] };
    // Along x the pad only divides walls lengthways; along z it covers half of the plate's end.
    expect(solidsOf([plate, pad]).every((s) => s.dir === X)).toBe(true);
    expect(lay([{ ...plate, directions: [Z] }, pad])).toMatchObject({ kind: "divided", solid: "plate" });
  });

  it("refuses a smaller pad on a plate, which divides an end face in every direction", () => {
    const r = lay([
      { id: "plate", layers: 2, min: [0, 0, 0], max: [4, 4, 1], directions: [Z] },
      { id: "pad", layers: 2, min: [0, 0, 1], max: [2, 2, 2], directions: [Z] },
    ]);
    expect(r).toMatchObject({ kind: "divided", solid: "plate" });
  });

  it("needs equal layers where two Parts share a side wall, and not where they share an end", () => {
    const a: Box = { id: "a", part: "A", layers: 2, min: [0, 0, 0], max: [1, 1, 1], directions: [Z] };
    const b: Box = { id: "b", part: "B", layers: 3, min: [1, 0, 0], max: [2, 1, 1], directions: [Z] };
    expect(lay([a, b])).toEqual({ kind: "layers", a: { part: "A", layers: 2 }, b: { part: "B", layers: 3 } });
    expect(solidsOf([a, { ...b, layers: 2 }])).toHaveLength(2);
    expect(solidsOf([{ ...a, directions: [Z, X] }, { ...b, directions: [X] }]).every((s) => s.dir === X)).toBe(true);
  });

  it("refuses touching solids with no common direction, and leaves separate ones alone", () => {
    const a: Box = { id: "a", layers: 2, min: [0, 0, 0], max: [1, 1, 1], directions: [Z] };
    expect(lay([a, { id: "b", layers: 2, min: [1, 0, 0], max: [2, 1, 1], directions: [X] }])).toEqual({ kind: "directions", solids: ["a", "b"] });
    expect(solidsOf([a, { id: "b", layers: 2, min: [5, 0, 0], max: [6, 1, 1], directions: [X] }]).map((s) => s.dir)).toEqual([Z, X]);
  });
});
