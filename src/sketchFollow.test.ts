import { describe, expect, it, vi } from "vitest";
import { validateEditOp, type EditOp, type Vec3 } from "./editOps";
import { edgeReferenceOf, isWhereItWas, modelBefore, modelMark, structureOf, validateEdgeReference } from "./edgeReference";
import type { LocatedReference } from "./edgeReferenceHost";
import type { SketchConstraint } from "./sketchConstraints";
import { referenceOp, type FaceCurve } from "./sketchFromFace";
import { describeLost, followSketches, mayNeedFollowing, type SketchFollowDeps } from "./sketchFollow";
import { solveSketch } from "./sketchSolver";

// The loader of the app hides its import from bundlers, and the test runner cannot follow it.
vi.mock("./runtimePackage", () => ({ importRuntimePackage: (name: string) => import(name) }));

const top = { origin: [0, 0, 10] as Vec3, normal: [0, 0, 1] as Vec3 };
const right = (x: number): FaceCurve => ({ edge: "edge-5", kind: "line", start: [x, 0, 10], end: [x, 60, 10] });
const reference = (c: FaceCurve, of = "m"): EditOp => referenceOp(c, top, of) as EditOp;
const hole = (x: number, y = 30): EditOp => ({ op: "addCircleProfile", center: [x, y, 10], normal: [0, 0, 1], radius: 5 });
/** A block, its right edge, and a hole 10 from that edge. */
const ops: EditOp[] = [{ op: "addBox", center: [50, 30, 5], size: [100, 60, 10] }, reference(right(100)), hole(90)];
const constraints: SketchConstraint[] = [
  { kind: "pointLineDistance", point: { op: 2, at: "center" }, line: { op: 1 }, value: 10 },
  { kind: "distanceY", a: { op: 1, at: "start" }, b: { op: 2, at: "center" }, value: 30 },
  { kind: "radius", entity: { op: 2 }, value: 5 },
];
const state = { ops, constraints, values: {}, bakedThrough: 0 };
const found = (...list: LocatedReference[]): SketchFollowDeps => ({ solve: solveSketch, locate: async () => list });
const at = (op: EditOp | undefined): Vec3 => (op as { center: Vec3 }).center;

describe("the curve that stands for an edge", () => {
  it("lies on the sketch plane and is never built", () => {
    const below = reference({ ...right(100), start: [100, 0, 0], end: [100, 60, 0] });
    expect(below).toMatchObject({ op: "addLine", guide: true, start: [100, 0, 10], end: [100, 60, 10], edgeRef: { edge: "edge-5", at: [[100, 0, 0], [100, 60, 0]] } });
    expect(validateEditOp(JSON.parse(JSON.stringify(below)))).toEqual(below);
  });

  it("takes circles and arcs that are parallel to the plane", () => {
    const rim: FaceCurve = { edge: "edge-9", kind: "circle", center: [20, 30, 0], radius: 6, start: [26, 30, 0], mid: [14, 30, 0], end: [26, 30, 0] };
    expect(reference(rim)).toMatchObject({ op: "addCircleProfile", guide: true, center: [20, 30, 10], radius: 6 });
    expect(reference({ ...rim, mid: [20, 36, 0], end: [14, 30, 0] })).toMatchObject({ op: "addArc", guide: true, center: [20, 30, 10], startAngleDeg: 0, endAngleDeg: 180 });
  });

  it("says why an edge cannot be used", () => {
    expect(referenceOp({ edge: "edge-1", kind: "line", start: [0, 0, 0], end: [0, 0, 10] }, top, "m")).toMatch(/edge-1 stands upright on the sketch plane/);
    expect(referenceOp({ edge: "edge-2", kind: "circle", center: [0, 0, 0], radius: 5, start: [5, 0, 0], mid: [0, 0, 5], end: [-5, 0, 0] }, top, "m")).toMatch(/edge-2 is round but tilted/);
    expect(referenceOp({ edge: "edge-3", kind: "other", type: "B-spline", start: [0, 0, 0], end: [1, 0, 0] }, top, "m")).toBe("edge-3 is neither straight nor round (B-spline)");
  });

  it("is rejected when the stored link is malformed", () => {
    const ref = edgeReferenceOf(ops[1])!;
    expect(validateEdgeReference(ref, "addLine")).toEqual(ref);
    for (const bad of [{ ...ref, edge: "face-1" }, { ...ref, at: [ref.at[0]] }, { ...ref, normal: [0, 0, 0] }, { ...ref, of: 3 }, null]) expect(validateEdgeReference(bad, "addLine")).toBeNull();
    expect(validateEdgeReference(ref, "addSpline")).toBeNull();
    expect(validateEditOp({ ...ops[1], guide: false })).toBeNull();
    // An expression could never win over the edge, so it is not kept.
    expect(validateEditOp({ ...ops[1], exprs: { "start[0]": "L" } })).toEqual(ops[1]);
  });
});

describe("telling models apart", () => {
  it("a sketch sees the model before its first curve", () => {
    expect([modelBefore(ops, 1), modelBefore(ops, 2), modelBefore(ops, 3)]).toEqual([1, 1, 1]);
    expect(modelBefore([...ops, { op: "extrude", profileEdges: ["edge-13"], dir: [0, 0, 1], length: 5 }], 4)).toBe(4);
  });

  it("sizes and names do not count, operands do", () => {
    const fillet = (edge: string, radius: number): EditOp[] => [{ op: "fillet", edges: [edge], radius, exprs: { radius: "R" }, label: "Round" } as EditOp];
    expect(structureOf(fillet("edge-1", 2))).toBe(structureOf(fillet("edge-1", 5)));
    expect(structureOf(fillet("edge-1", 2))).not.toBe(structureOf(fillet("edge-2", 2)));
    expect(modelMark(["ab", "c"])).not.toBe(modelMark(["a", "bc"]));
  });

  it("an edge is where it was in either direction", () => {
    const ref = edgeReferenceOf(ops[1])!, c = right(100);
    expect(isWhereItWas(ref.at, { ...c, start: c.end, end: c.start }, 1e-6)).toBe(true);
    expect(isWhereItWas(ref.at, right(100.01), 1e-6)).toBe(false);
  });
});

describe("a sketch that follows the model", () => {
  it("keeps a hole 10 from an edge that has moved", async () => {
    const r = await followSketches(state, found({ index: 1, edge: "edge-5", of: "m", curve: right(140) }));
    expect(r).toMatchObject({ changed: true, issues: [], lost: [] });
    expect((r.ops[1] as { start: Vec3 }).start).toEqual([140, 0, 10]);
    expect(at(r.ops[2])).toEqual([expect.closeTo(130, 9), expect.closeTo(30, 9), 10]);
    // The block is not the sketch's to change.
    expect(r.ops[0]).toBe(ops[0]);
    // Nothing more to do with the result.
    expect((await followSketches({ ...state, ...r }, found({ index: 1, edge: "edge-5", of: "m", curve: right(140) }))).changed).toBe(false);
  });

  it("keeps the hole on its side of the edge when the block gets narrower than the hole's place", async () => {
    for (const x of [88, 60, 21]) {
      const r = await followSketches(state, found({ index: 1, edge: "edge-5", of: "m", curve: right(x) }));
      expect(r.issues).toEqual([]);
      expect(at(r.ops[2])[0]).toBeCloseTo(x - 10, 9);
    }
  });

  it("does not take an edge that now runs the other way for one on the other side", async () => {
    const back: FaceCurve = { ...right(100), edge: "edge-7", start: [100, 60, 10], end: [100, 0, 10] };
    const r = await followSketches(state, found({ index: 1, edge: "edge-7", of: "n", curve: back }));
    expect(r.ops[1]).toMatchObject({ start: [100, 0, 10], end: [100, 60, 10], edgeRef: { edge: "edge-7", at: [[100, 0, 10], [100, 60, 10]] } });
    expect(r.ops[2]).toBe(ops[2]);
  });

  it("keeps everything where an edge is gone, and says so", async () => {
    const r = await followSketches(state, found({ index: 1, edge: "edge-5", of: "n", lost: "edge-5 is gone: the model was changed" }));
    expect(r).toMatchObject({ changed: false, issues: [], lost: [{ op: 1, edge: "edge-5" }] });
    expect(r.ops).toBe(ops);
    expect(describeLost(r.lost)).toEqual(["Edit 2: edge-5 is gone: the model was changed. The sketch keeps its last position. Pick the edge again or delete the reference."]);
  });

  it("takes the new number of an edge that stayed in its place", async () => {
    const solve = vi.fn(solveSketch), r = await followSketches(state, { solve, locate: async () => [{ index: 1, edge: "edge-8", of: "n", curve: { ...right(100), edge: "edge-8" } }] });
    expect(edgeReferenceOf(r.ops[1])).toMatchObject({ edge: "edge-8", of: "n" });
    expect([r.changed, solve.mock.calls.length]).toEqual([true, 0]);
  });

  it("solves for a new value of a variable, and keeps the value it solved with", async () => {
    const driven = constraints.map((c, i) => (i === 0 ? { ...c, expr: "gap" } : c)) as SketchConstraint[];
    const s = { ...state, ops: ops.map((o, i) => (i === 1 ? ({ op: "addLine", start: [100, 0, 10], end: [100, 60, 10], exprs: { "start[0]": "100", "end[0]": "100" } } as EditOp) : o)), constraints: [...driven, { kind: "fixed", at: { op: 1, at: "start" } }, { kind: "fixed", at: { op: 1, at: "end" } }] as SketchConstraint[] };
    expect(mayNeedFollowing({ ...s, values: { gap: 10 } })).toBe(false);
    expect(mayNeedFollowing({ ...s, values: { gap: 25 } })).toBe(true);
    const r = await followSketches({ ...s, values: { gap: 25 } }, { solve: solveSketch });
    expect(at(r.ops[2])[0]).toBeCloseTo(75, 9);
    expect(r.constraints[0]).toMatchObject({ value: 25, expr: "gap" });
    expect(mayNeedFollowing({ ops: r.ops, constraints: r.constraints, values: { gap: 25 }, bakedThrough: 0 })).toBe(false);
  });

  it("leaves a sketch as it was when its constraints contradict each other now", async () => {
    const both = [...constraints, { kind: "fixed", at: { op: 2, at: "center" } }] as SketchConstraint[];
    const r = await followSketches({ ...state, constraints: both }, found({ index: 1, edge: "edge-5", of: "m", curve: right(140) }));
    expect(r.ops).toBe(ops);
    expect(r.changed).toBe(false);
    expect(r.issues).toEqual([expect.stringMatching(/^The sketch of edit 2 could not follow and keeps its last shape: /)]);
  });

  it("goes in small steps where one is too long for the solver", async () => {
    const seen: number[] = [], start = at(ops[2])[0];
    // A solver that loses its way after more than 10.
    const short: SketchFollowDeps["solve"] = async (input) => {
      const r = await solveSketch(input), jump = Math.abs(at(r.ops[2])[0] - at(input.ops[2])[0]);
      seen.push(Math.round(jump));
      return jump > 10 ? { ...r, ops: [...input.ops], report: { ...r.report, status: 2 } } : r;
    };
    const r = await followSketches(state, { solve: short, locate: async () => [{ index: 1, edge: "edge-5", of: "m", curve: right(160) }] });
    expect(start).toBe(90);
    expect(at(r.ops[2])[0]).toBeCloseTo(150, 9);
    expect(seen[0]).toBe(60);
  });

  it("does not touch sketches that are already in the file, or curves of another sketch", async () => {
    const solve = vi.fn(solveSketch);
    expect((await followSketches({ ...state, bakedThrough: 3 }, { solve, locate: async () => { throw new Error("not asked"); } })).changed).toBe(false);
    const other = { op: "addLine", start: [0, 0, 0], end: [3, 1, 0] } as EditOp;
    const r = await followSketches({ ...state, ops: [...ops, other], constraints: [...constraints, { kind: "horizontal", line: { op: 3 } }] }, found({ index: 1, edge: "edge-5", of: "m", curve: right(140) }));
    expect(r.ops[3]).toBe(other);
  });

  it("looks again after a move, for a later sketch may refer to what the first one made", async () => {
    const chain: EditOp[] = [...ops, { op: "extrude", profileEdges: ["edge-13"], dir: [0, 0, 1], length: 5 }, reference({ edge: "edge-20", kind: "line", start: [95, 0, 10], end: [95, 60, 10] }, "k")];
    const r = await followSketches({ ...state, ops: chain }, { solve: solveSketch, locate: async (now) => [
      { index: 1, edge: "edge-5", of: "m", curve: right(140) },
      { index: 4, edge: "edge-20", of: "k", curve: { edge: "edge-20", kind: "line", start: [at(now[2])[0] + 5, 0, 10], end: [at(now[2])[0] + 5, 60, 10] } },
    ] });
    expect((r.ops[4] as { start: Vec3 }).start[0]).toBeCloseTo(135, 9);
  });
});
