import { describe, expect, it, vi } from "vitest";
import { planeOfSketch } from "./edgeReference";
import type { LocatedReference } from "./edgeReferenceHost";
import type { EditOp, Vec3 } from "./editOps";
import type { SketchConstraint } from "./sketchConstraints";
import { rememberLocated } from "./sketchFollow";
import { addReferences, referenceOp, type FaceCurve } from "./sketchFromFace";
import { LiveSketches, type LiveSketchDeps } from "./sketchHost";
import { solveSketch } from "./sketchSolver";

vi.mock("./runtimePackage", () => ({ importRuntimePackage: (name: string) => import(name) }));

const top = { origin: [0, 0, 10] as Vec3, normal: [0, 0, 1] as Vec3 };
const right = (x: number): FaceCurve => ({ edge: "edge-5", kind: "line", start: [x, 0, 10], end: [x, 60, 10] });
const box = (L: number): EditOp => ({ op: "addBox", center: [L / 2, 30, 5], size: [L, 60, 10], exprs: { "center[0]": "L/2", "size[0]": "L" } }) as EditOp;
const ops: EditOp[] = [box(100), referenceOp(right(100), top, "m") as EditOp, { op: "addCircleProfile", center: [90, 30, 10], normal: [0, 0, 1], radius: 5 }];
const constraints: SketchConstraint[] = [
  { kind: "pointLineDistance", point: { op: 2, at: "center" }, line: { op: 1 }, value: 10, expr: "gap" },
  { kind: "distanceY", a: { op: 1, at: "start" }, b: { op: 2, at: "center" }, value: 30 },
  { kind: "radius", entity: { op: 2 }, value: 5 },
];
/** A kernel for a block of this width, as its op has it. */
const kernel = async (list: EditOp[]): Promise<LocatedReference[]> => [{ index: 1, edge: "edge-5", of: "m", curve: right((list[0] as { size: Vec3 }).size[0]) }];
const centre = (list: EditOp[]): number => (list[2] as { center: Vec3 }).center[0];

function host(values: Record<string, number>, more: Partial<LiveSketchDeps> = {}) {
  const doc = { ops, constraints, values, bakedThrough: 0 }, seen = { stored: 0, reports: [] as string[][], asked: 0, rebound: [] as Array<[EditOp[], EditOp[]]> };
  const live = new LiveSketches({
    state: () => ({ ...doc }),
    replayed: (list) => list,
    solve: solveSketch,
    locate: (list) => { seen.asked++; return kernel(list); },
    stamp: async () => "1",
    store: (o, c) => { doc.ops = o; doc.constraints = c; seen.stored++; },
    report: (lines) => { seen.reports.push(lines); },
    rebind: async (from, to) => { seen.rebound.push([from, to]); },
    ...more,
  });
  return { doc, live, seen };
}

describe("LiveSketches", () => {
  it("brings a sketch up to date once, and then asks the kernel no more", async () => {
    const { doc, live, seen } = host({ L: 140, gap: 10 });
    doc.ops = [box(140), ...ops.slice(1)];
    expect(live.pending()).toBe(true);
    expect(await live.settle()).toBe(true);
    expect(centre(doc.ops)).toBeCloseTo(130, 9);
    expect([seen.stored, seen.asked, seen.reports]).toEqual([1, 1, []]);
    // A later edit changes nothing before the sketch.
    doc.ops = [...doc.ops, { op: "addSphere", center: [0, 0, 0], radius: 1 }];
    expect(await live.settle()).toBe(true);
    expect([seen.stored, seen.asked]).toEqual([1, 1]);
    await live.idle();
    expect(live.idle()).toBeUndefined();
  });

  it("leaves the last word to the newest call", async () => {
    const { doc, live, seen } = host({ L: 100, gap: 20 }), first = live.settle();
    doc.values = { L: 100, gap: 30 };
    expect(await Promise.all([first, live.settle()])).toEqual([false, true]);
    expect([centre(doc.ops), seen.stored]).toEqual([expect.closeTo(70, 9), 1]);
  });

  it("starts again when the document has changed without a call", async () => {
    let change = (): void => {};
    const h = host({ L: 100, gap: 20 }, { locate: async (list) => { change(); return kernel(list); } });
    change = () => { h.doc.values = { L: 100, gap: 40 }; change = () => {}; };
    expect(await h.live.settle()).toBe(true);
    expect([centre(h.doc.ops), h.seen.stored]).toEqual([expect.closeTo(60, 9), 1]);
  });

  it("reports what cannot follow once, and when it can again", async () => {
    const { doc, live, seen } = host({ L: 100, gap: 20 });
    doc.constraints = [...constraints, { kind: "fixed", at: { op: 2, at: "center" } }];
    await live.settle();
    await live.settle();
    expect(seen.reports).toEqual([[expect.stringMatching(/^The sketch of edit 2 could not follow/)]]);
    expect(live.notes).toHaveLength(1);
    expect(doc.ops).toBe(ops);
    doc.values = { L: 100, gap: 10 };
    await live.settle();
    expect([seen.reports[1], live.notes]).toEqual([[], []]);
  });

  it("goes on without the edges when the kernel fails, and says so", async () => {
    const { doc, live, seen } = host({ L: 100, gap: 20 }, { locate: async () => { throw new Error("no such file"); } });
    expect(await live.settle()).toBe(true);
    expect(centre(doc.ops)).toBeCloseTo(80, 9);
    expect(seen.reports).toEqual([["The model edges that sketches follow could not be looked up: no such file. They keep their last position."]]);
  });

  it("shows the model once for two quick changes, and carries the ids over from before the first", async () => {
    const { doc, live, seen } = host({ L: 100, gap: 10 }), shown: EditOp[][] = [], show = () => { shown.push(doc.ops); };
    const change = (gap: number): Promise<void> => {
      const previous = doc.ops;
      doc.ops = [...doc.ops, { op: "addSphere", center: [0, 0, gap], radius: 1 }];
      doc.values = { L: 100, gap };
      return live.load(show, previous);
    };
    await Promise.all([change(20), change(30)]);
    expect(shown).toHaveLength(1);
    expect(centre(shown[0]!)).toBeCloseTo(70, 9);
    expect(seen.rebound).toEqual([[ops, shown[0]]]);
    // A load without an edit has nothing to carry over.
    await live.load(show);
    expect([shown.length, seen.rebound.length]).toEqual([2, 1]);
  });

  it("drops what is under way when the document is closed", async () => {
    const { live, seen } = host({ L: 100, gap: 20 }), shown = vi.fn(), load = live.load(shown);
    live.stop();
    await load;
    expect([shown.mock.calls.length, seen.stored]).toEqual([0, 0]);
  });

  it("gives the sketches for other values without touching the document", async () => {
    const { doc, live, seen } = host({ L: 100, gap: 10 }), r = await live.replayedFor({ L: 200, gap: 10 });
    expect(centre(r.ops)).toBeCloseTo(190, 9);
    expect(r.issues).toEqual([]);
    expect([doc.ops, seen.stored]).toEqual([ops, 0]);
    doc.constraints = [...constraints, { kind: "fixed", at: { op: 2, at: "center" } }];
    // A number for a sketch that could not follow would be a wrong one.
    await expect(live.replayedFor({ L: 200, gap: 10 })).rejects.toThrow(/could not follow/);
  });
});

describe("rememberLocated", () => {
  it("asks again when an edit before the sketch, the file or the picked edge has changed", async () => {
    let file = "1";
    const ask = vi.fn(kernel), located = rememberLocated(ask, async () => file);
    for (const [list, calls] of [
      [ops, 1], [ops, 1],
      [[...ops, { op: "addSphere", center: [0, 0, 0], radius: 1 }], 1],
      [[box(120), ...ops.slice(1)], 2],
      [[box(120), { ...ops[1], edgeRef: { ...(ops[1] as { edgeRef: object }).edgeRef, edge: "edge-7" } }, ops[2]], 3],
    ] as Array<[EditOp[], number]>) {
      await located(list);
      expect(ask).toHaveBeenCalledTimes(calls);
    }
    await located(ops);
    file = "2";
    await located(ops);
    expect(ask).toHaveBeenCalledTimes(5);
  });
});

describe("where new references go", () => {
  const line = (start: Vec3, end: Vec3): EditOp => ({ op: "addLine", start, end });

  it("takes the plane of the sketch at the end of the list", () => {
    expect(planeOfSketch(ops)).toEqual(top);
    expect(planeOfSketch([box(1), line([0, 5, 0], [0, 5, 4]), line([0, 5, 4], [3, 5, 4])])).toEqual({ origin: [0, 5, 4], normal: [0, 1, 0] });
    // One line lies in many planes, and a sketch that something was made from is done.
    expect(planeOfSketch([line([0, 0, 0], [1, 0, 0])])).toBeUndefined();
    expect(planeOfSketch([...ops, box(1)])).toBeUndefined();
  });

  it("does not draw an edge twice, and names what it cannot draw", () => {
    const plan = addReferences(ops, [right(100), { ...right(0), edge: "edge-1" }, { edge: "edge-6", kind: "line", start: [0, 0, 0], end: [0, 0, 10] }], top, "m");
    expect(plan).toMatchObject({ added: 1, references: [{ edge: "edge-5", op: 1 }, { edge: "edge-1", op: 3 }], refused: ["edge-6 stands upright on the sketch plane, where it is only a point"] });
  });
});
