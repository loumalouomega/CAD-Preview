import { describe, expect, it, vi } from "vitest";
import type { EditOp, Vec3 } from "./editOps";
import { describeSketchConstraint, type SketchConstraint } from "./sketchConstraints";
import { describeFaceSketch, planFaceSketch, sketchOfFace, type FaceCurve, type FaceOutline } from "./sketchFromFace";
import { solveSketch } from "./sketchSolver";

// The loader of the app hides its import from bundlers, and the test runner cannot follow it.
vi.mock("./runtimePackage", () => ({ importRuntimePackage: (name: string) => import(name) }));

const line = (edge: string, start: Vec3, end: Vec3): FaceCurve => ({ edge, kind: "line", start, end });
const circle = (edge: string, center: Vec3, radius: number): FaceCurve => {
  const at = (x: number): Vec3 => [center[0] + x, center[1], center[2]];
  return { edge, kind: "circle", center, radius, start: at(radius), end: at(radius), mid: at(-radius) };
};
const arc = (edge: string, center: Vec3, start: Vec3, mid: Vec3, end: Vec3): FaceCurve =>
  ({ edge, kind: "circle", center, radius: Math.hypot(...start.map((x, i) => x - center[i]!)), start, mid, end });

/** 100 x 60 with two holes of 12, its edges in no order and in both directions. */
const plate = (holes: FaceCurve[][] = [[circle("edge-4", [20, 30, 10], 6)], [circle("edge-5", [70, 30, 10], 6)]]): FaceOutline => ({
  face: "face-5", origin: [50, 30, 10], normal: [0, 0, 1],
  wires: [[line("edge-0", [0, 0, 10], [100, 0, 10]), line("edge-2", [0, 60, 10], [100, 60, 10]), line("edge-1", [0, 0, 10], [0, 60, 10]), line("edge-3", [100, 60, 10], [100, 0, 10])], ...holes],
});
const said = (list: readonly SketchConstraint[]): string[] => list.map(describeSketchConstraint);
const kinds = (list: readonly SketchConstraint[]): Record<string, number> => list.reduce<Record<string, number>>((n, c) => ({ ...n, [c.kind]: (n[c.kind] ?? 0) + 1 }), {});
const empty = { ops: [], constraints: [], variables: [] };
const values = (plan: { variables: Array<{ name: string; value: number | null }> }): Record<string, number> => Object.fromEntries(plan.variables.map((v) => [v.name, v.value!]));

describe("the sketch of a face", () => {
  it("draws each loop end to end, the outline first, after the ops that are there", () => {
    const s = sketchOfFace(plate(), 7);
    expect(s.loops).toEqual([{ ops: [7, 8, 9, 10], outer: true, closed: true }, { ops: [11], outer: false, closed: true }, { ops: [12], outer: false, closed: true }]);
    expect(s.ops.map((o) => o.op)).toEqual(["addLine", "addLine", "addLine", "addLine", "addCircleProfile", "addCircleProfile"]);
    const ends = s.ops.slice(0, 4) as Array<{ start: Vec3; end: Vec3 }>;
    ends.forEach((o, i) => expect(o.end).toEqual(ends[(i + 1) % 4]!.start));
    expect(kinds(s.constraints)).toEqual({ coincident: 4, horizontal: 2, vertical: 2, equalRadius: 1, horizontalPoints: 1, fixed: 1 });
  });

  it("makes one curve of edges that carry on from each other", () => {
    const halves: FaceCurve[] = [arc("edge-4", [20, 30, 10], [26, 30, 10], [20, 36, 10], [14, 30, 10]), arc("edge-5", [20, 30, 10], [14, 30, 10], [20, 24, 10], [26, 30, 10])];
    const split = plate([halves]);
    // The lower side comes in two edges, and the wire starts in the middle of it.
    split.wires[0]!.splice(0, 1, line("edge-7", [40, 0, 10], [100, 0, 10]));
    split.wires[0]!.push(line("edge-8", [0, 0, 10], [40, 0, 10]));
    const s = sketchOfFace(split, 0);
    expect(s.ops).toHaveLength(5);
    expect(s.ops[4]).toMatchObject({ op: "addCircleProfile", radius: 6, center: [20, 30, 10] });
  });

  it("keeps the side on which an arc runs, and says where curves are tangent", () => {
    // A slot: two sides and two half circles, one of them given the other way round.
    const slot: FaceOutline = { face: "face-0", origin: [0, 0, 0], normal: [0, 0, 1], wires: [[
      line("edge-0", [0, 0, 0], [30, 0, 0]), arc("edge-1", [30, 5, 0], [30, 0, 0], [35, 5, 0], [30, 10, 0]),
      line("edge-2", [0, 10, 0], [30, 10, 0]), arc("edge-3", [0, 5, 0], [0, 0, 0], [-5, 5, 0], [0, 10, 0]),
    ]] };
    const s = sketchOfFace(slot, 0), arcs = s.ops.filter((o) => o.op === "addArc") as Array<{ startAngleDeg: number; endAngleDeg: number; center: Vec3 }>;
    expect(arcs).toHaveLength(2);
    for (const a of arcs) {
      const mid = (((a.startAngleDeg + a.endAngleDeg) / 2) * Math.PI) / 180, x = a.center[0] + 5 * Math.cos(mid);
      expect(x).toBeCloseTo(a.center[0] === 0 ? -5 : 35, 9);
    }
    expect(kinds(s.constraints)).toMatchObject({ coincident: 4, tangent: 4, horizontal: 2, equalRadius: 1 });
    expect(s.loops[0]!.closed).toBe(true);
  });

  it("names a curve it cannot hold and leaves the loop open there", () => {
    const face = plate([]);
    face.wires[0]![1] = { edge: "edge-2", kind: "other", type: "B-spline", start: [0, 60, 10], end: [100, 60, 10] };
    const s = sketchOfFace(face, 0);
    expect(s.left).toEqual([{ edge: "edge-2", type: "B-spline" }]);
    expect(s.loops).toEqual([{ ops: [0, 1, 2], outer: true, closed: false }]);
    // The run starts and ends at the gap.
    const ends = s.ops as Array<{ start: Vec3; end: Vec3 }>;
    expect([ends[0]!.start[1], ends[2]!.end[1]]).toEqual([60, 60]);
  });

  it("finds slanted sides that are parallel or square to each other", () => {
    const c = Math.cos(0.4), s = Math.sin(0.4), at = (x: number, y: number): Vec3 => [x * c - y * s, x * s + y * c, 0];
    const turned: FaceOutline = { face: "face-0", origin: [0, 0, 0], normal: [0, 0, 1], wires: [[line("a", at(0, 0), at(40, 0)), line("b", at(40, 0), at(40, 20)), line("c", at(40, 20), at(0, 20)), line("d", at(0, 20), at(0, 0))]] };
    expect(kinds(sketchOfFace(turned, 0).constraints)).toMatchObject({ perpendicular: 1, parallel: 2 });
  });
});

describe("the sketch with its dimensions", () => {
  it("has a variable for every size and place, and nothing left to move", async () => {
    const plan = await planFaceSketch(empty, plate(), { dimensions: true }, solveSketch);
    expect(plan.freedom).toBe(0);
    expect(plan.dropped).toEqual([]);
    expect(values(plan)).toEqual({ length_1: 100, length_2: 60, diameter_1: 12, x_1: 20, x_2: 70, y_1: 30 });
    expect(describeFaceSketch(plan)).toBe("6 curves in 3 loops (2 inside), 6 dimensions");
  });

  it("follows a changed variable, and the other sizes stay", async () => {
    const plan = await planFaceSketch(empty, plate(), { dimensions: true }, solveSketch);
    const wider = await solveSketch({ ops: plan.ops, constraints: plan.constraints, values: { ...values(plan), length_1: 140, diameter_1: 16 } });
    expect(wider.report).toMatchObject({ status: 0, dof: 0, conflicts: [], redundant: [] });
    const xs = (wider.ops.slice(0, 4) as Array<{ start: Vec3 }>).map((o) => o.start[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(140, 9);
    expect((wider.ops.slice(4) as Array<{ radius: number }>).map((o) => o.radius)).toEqual([expect.closeTo(8, 9), expect.closeTo(8, 9)]);
  });

  it("writes short numbers for what a file holds with noise", async () => {
    const noisy = plate([[circle("edge-4", [20.00000012, 29.99999991, 10], 6.00000008)]]);
    expect(values(await planFaceSketch(empty, noisy, { dimensions: true }, solveSketch))).toEqual({ length_1: 100, length_2: 60, diameter_1: 12, x_1: 20, y_1: 30 });
  });

  it("adds to a document without touching its sketches, variables and names", async () => {
    const there: EditOp[] = [{ op: "addLine", start: [0, 0, 0], end: [5, 1, 0] }];
    const doc = { ops: there, constraints: [{ kind: "horizontal", line: { op: 0 } }] as SketchConstraint[], variables: [{ name: "length_1", expr: "3", value: 3 }] };
    const plan = await planFaceSketch(doc, plate([]), { dimensions: true }, solveSketch);
    expect(plan.loops[0]!.ops).toEqual([1, 2, 3, 4]);
    expect(plan.variables.map((v) => v.name)).toEqual(["length_1", "length_2", "length_3"]);
    expect(said(plan.constraints).filter((t) => /\bop0\b/.test(t))).toEqual(["horizontal op0"]);
    expect(plan.ops[0]).toBe(there[0]);
  });

  it("leaves the sizes out when they are not wanted", async () => {
    const plan = await planFaceSketch(empty, plate(), {}, solveSketch);
    expect(plan.variables).toEqual([]);
    expect(plan.freedom).toBe(6);
  });

  it("keeps what holds when a file's constraints contradict each other", async () => {
    // A solver that calls the last constraint a contradiction until it is gone.
    const plan = await planFaceSketch(empty, plate([]), {}, async ({ ops, constraints }) => {
      const clash = constraints.findIndex((c) => c.kind === "vertical");
      return { supported: true, ops: [...ops], skipped: [], report: { status: clash < 0 ? 0 : 2, dof: 2, fullyConstrained: false, conflicts: clash < 0 ? [] : [clash], redundant: [], partiallyRedundant: [], solveMs: 0 } };
    });
    expect(plan.dropped).toHaveLength(2);
    expect(plan.constraints.some((c) => c.kind === "vertical")).toBe(false);
    expect(describeFaceSketch(plan)).toMatch(/left out because it contradicts the rest: vertical/);
  });

  it("draws one straight line without constraints, for it has no plane of its own", async () => {
    const edge: FaceOutline = { face: "face-3", origin: [0, 0, 0], normal: [1, 0, 0], wires: [[line("edge-1", [0, 0, 0], [0, 7, 3]), { edge: "edge-9", kind: "other", type: "ellipse", start: [0, 7, 3], end: [0, 0, 0] }]] };
    const plan = await planFaceSketch(empty, edge, { dimensions: true }, solveSketch);
    expect(plan).toMatchObject({ constraints: [], variables: [], freedom: null, dropped: [] });
    expect(describeFaceSketch(plan)).toMatch(/^1 curves? in 1 loop, 1 open where edge-9 \(ellipse\) was left out, no constraints \(.*collinear/);
  });

  it("refuses a face without a straight or round edge", async () => {
    const wavy: FaceOutline = { face: "face-3", origin: [0, 0, 0], normal: [0, 0, 1], wires: [[{ edge: "edge-9", kind: "other", type: "ellipse", start: [5, 0, 0], end: [5, 0, 0] }]] };
    await expect(planFaceSketch(empty, wavy, {}, solveSketch)).rejects.toThrow("face-3 has no straight or round edge, so there is nothing to sketch (edge-9: ellipse).");
  });
});

describe("the solver on redrawn outlines", () => {
  const slot: FaceOutline = { face: "face-0", origin: [0, 0, 0], normal: [0, 0, 1], wires: [[
    line("edge-0", [0, 0, 0], [30, 0, 0]), arc("edge-1", [30, 5, 0], [30, 0, 0], [35, 5, 0], [30, 10, 0]),
    line("edge-2", [30, 10, 0], [0, 10, 0]), arc("edge-3", [0, 5, 0], [0, 10, 0], [-5, 5, 0], [0, 0, 0]),
  ]] };

  it("does not call a tangent at a shared end redundant, and the slot stays round when it grows", async () => {
    const plan = await planFaceSketch(empty, slot, { dimensions: true }, solveSketch);
    expect([plan.dropped, plan.freedom]).toEqual([[], 0]);
    expect(kinds(plan.constraints).tangent).toBeGreaterThanOrEqual(2);
    const r = await solveSketch({ ops: plan.ops, constraints: plan.constraints, values: { ...values(plan), radius_1: 8, length_1: 50 } });
    expect(r.report).toMatchObject({ status: 0, conflicts: [], redundant: [] });
    const [low, right, high] = r.ops as unknown as [{ start: Vec3; end: Vec3 }, { radius: number }, { start: Vec3; end: Vec3 }];
    expect(right.radius).toBeCloseTo(8, 9);
    expect([high.start[1] - low.end[1], Math.abs(low.end[0] - low.start[0])]).toEqual([expect.closeTo(16, 9), expect.closeTo(50, 9)]);
  });
});

describe("sketches in different planes", () => {
  it("are solved each in its own plane", async () => {
    const top = await planFaceSketch(empty, plate([]), { dimensions: true }, solveSketch);
    const side: FaceOutline = { face: "face-0", origin: [0, 0, 0], normal: [1, 0, 0], wires: [[line("a", [0, 0, 0], [0, 60, 0]), line("b", [0, 60, 0], [0, 60, 10]), line("c", [0, 60, 10], [0, 0, 10]), line("d", [0, 0, 10], [0, 0, 0])]] };
    const both = await planFaceSketch(top, side, { dimensions: true }, solveSketch);
    expect(both.loops[0]!.ops).toEqual([4, 5, 6, 7]);
    const all = { ops: both.ops, constraints: both.constraints };
    const r = await solveSketch({ ...all, values: { ...values(both), length_1: 120, length_4: 25 } });
    expect(r.supported).toBe(true);
    expect(r.report).toMatchObject({ status: 0, dof: 0, fullyConstrained: true, conflicts: [], redundant: [] });
    expect(r.skipped).toEqual([]);
    const reach = (ops: EditOp[], k: number): number => { const x = (ops as Array<{ start: Vec3 }>).map((o) => o.start[k]!); return Math.max(...x) - Math.min(...x); };
    expect(reach(r.ops.slice(0, 4), 0)).toBeCloseTo(120, 9);
    expect([reach(r.ops.slice(4), 0), reach(r.ops.slice(4), 2)]).toEqual([expect.closeTo(0, 9), expect.closeTo(25, 9)]);
  });

  it("name the constraints of a sketch that has no plane, by their place in the list", async () => {
    const top = await planFaceSketch(empty, plate([]), { dimensions: true }, solveSketch);
    const ops: EditOp[] = [...top.ops, { op: "addLine", start: [0, 0, 0], end: [0, 7, 3] }];
    const r = await solveSketch({ ops, constraints: [{ kind: "distance", a: { op: 4, at: "start" }, b: { op: 4, at: "end" }, value: 9 }, ...top.constraints], values: values(top) });
    expect(r.supported).toBe(true);
    expect(r.skipped).toEqual([{ index: 0, reason: expect.stringMatching(/collinear/) }]);
    expect(r.ops[4]).toEqual(ops[4]);
  });
});
