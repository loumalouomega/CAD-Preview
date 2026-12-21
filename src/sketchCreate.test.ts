import { describe, expect, it } from "vitest";
import type { EditOp } from "./editOps";
import type { SketchConstraint } from "./sketchConstraints";
import { createSketchEntities, previewSketchCreate, validateSketchCreateRequest, type SketchCreateRequest } from "./sketchCreate";

const xyPlane = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
const make = (tool: SketchCreateRequest["tool"], points: SketchCreateRequest["points"], opts: Partial<SketchCreateRequest> = {}): SketchCreateRequest => ({
  tool,
  points,
  plane: xyPlane,
  tolerance: 0.25,
  ...opts,
});

describe("validateSketchCreateRequest", () => {
  it("accepts well-formed point/line/circle/rectangle requests and drops bad shapes", () => {
    expect(validateSketchCreateRequest(make("point", [[1, 1, 0]]))).toEqual(make("point", [[1, 1, 0]]));
    expect(validateSketchCreateRequest(make("line", [[0, 0, 0], [5, 0, 0]]))?.tool).toBe("line");
    expect(validateSketchCreateRequest(make("circle", [[0, 0, 0], [3, 0, 0]]))).not.toBeNull();
    expect(validateSketchCreateRequest(make("rectangle", [[0, 0, 0], [4, 3, 0]]))).not.toBeNull();
    expect(validateSketchCreateRequest(make("line", [[0, 0, 0]]))).toBeNull();
    expect(validateSketchCreateRequest(make("point", [[0, 0, 0]], { plane: { origin: [0, 0, 0], normal: [0, 0, 0] } }))).toBeNull();
    expect(validateSketchCreateRequest({ tool: "nope", points: [], plane: xyPlane })).toBeNull();
    expect(validateSketchCreateRequest(null)).toBeNull();
  });
});

describe("createSketchEntities", () => {
  it("places a lone point, then infers pointOnLine / pointOnCircle near existing curves", () => {
    const p = createSketchEntities([], [], make("point", [[1, 2, 0]]));
    expect(p.ok && p.addedOps === 1 && p.ops[0]).toEqual({ op: "addPoint", position: [1, 2, 0] });
    expect(p.constraints).toEqual([]);

    const base: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
      { op: "addCircleProfile", center: [20, 0, 0], normal: [0, 0, 1], radius: 5 },
    ];
    const onLine = createSketchEntities(base, [], make("point", [[4, 0.1, 0]]));
    expect(onLine.ok).toBe(true);
    expect(onLine.constraints).toContainEqual({ kind: "pointOnLine", point: { op: 2, at: "position" }, line: { op: 0 } });
    expect(onLine.inferred).toContain("point op2.position on op0");
    const onCircle = createSketchEntities(base, [], make("point", [[25, 0.1, 0]]));
    expect(onCircle.constraints).toContainEqual({ kind: "pointOnCircle", point: { op: 2, at: "position" }, curve: { op: 1 } });
  });

  it("snaps a line endpoint to an existing point and infers coincident + horizontal", () => {
    const base: EditOp[] = [{ op: "addPoint", position: [0, 0, 0] }];
    const res = createSketchEntities(base, [], make("line", [[0.1, -0.1, 0], [8, 0.05, 0]]));
    expect(res.ok).toBe(true);
    expect(res.ops[1]).toEqual({ op: "addLine", start: [0, 0, 0], end: [8, 0, 0] });
    expect(res.constraints).toEqual([
      { kind: "coincident", a: { op: 1, at: "start" }, b: { op: 0, at: "position" } },
      { kind: "horizontal", line: { op: 1 } },
    ]);
    expect(res.inferred.join(" ")).toMatch(/coincident op1\.start = op0\.position/);
  });

  it("infers vertical for a near-vertical free line and refuses coincident endpoints", () => {
    const res = createSketchEntities([], [], make("line", [[2, 0, 0], [2.05, 6, 0]]));
    expect(res.ok).toBe(true);
    expect(res.ops[0]).toEqual({ op: "addLine", start: [2, 0, 0], end: [2, 6, 0] });
    expect(res.constraints).toEqual([{ kind: "vertical", line: { op: 0 } }]);
    expect(createSketchEntities([], [], make("line", [[2, 2, 0], [2.02, 2.02, 0]]))).toMatchObject({ ok: false, reason: /endpoints coincide/ });
  });

  it("creates a circle snapped at the center and constrains a snapped rim point", () => {
    const base: EditOp[] = [
      { op: "addPoint", position: [0, 0, 0] },
      { op: "addPoint", position: [3, 0, 0] },
    ];
    const res = createSketchEntities(base, [], make("circle", [[0.05, 0, 0], [3, 0.1, 0]]));
    expect(res.ok).toBe(true);
    expect(res.ops[2]).toMatchObject({ op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1] });
    expect(Math.abs(((res.ops[2] as { radius: number }).radius) - 3)).toBeLessThan(1e-6);
    expect(res.constraints).toEqual([
      { kind: "coincident", a: { op: 2, at: "center" }, b: { op: 0, at: "position" } },
      { kind: "pointOnCircle", point: { op: 1, at: "position" }, curve: { op: 2 } },
    ]);
    expect(createSketchEntities([], [], make("circle", [[0, 0, 0], [0.01, 0, 0]]))).toMatchObject({ ok: false, reason: /radius must be positive/ });
  });

  it("builds an axis-aligned rectangle as 4 lines with coincident/horizontal/vertical constraints", () => {
    const res = createSketchEntities([], [], make("rectangle", [[0, 0, 0], [6, 4, 0]]));
    expect(res.ok).toBe(true);
    expect(res.addedOps).toBe(4);
    expect(res.ops).toEqual([
      { op: "addLine", start: [0, 0, 0], end: [6, 0, 0] },
      { op: "addLine", start: [6, 0, 0], end: [6, 4, 0] },
      { op: "addLine", start: [6, 4, 0], end: [0, 4, 0] },
      { op: "addLine", start: [0, 4, 0], end: [0, 0, 0] },
    ]);
    expect(res.constraints).toEqual([
      { kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } },
      { kind: "coincident", a: { op: 1, at: "end" }, b: { op: 2, at: "start" } },
      { kind: "coincident", a: { op: 2, at: "end" }, b: { op: 3, at: "start" } },
      { kind: "coincident", a: { op: 3, at: "end" }, b: { op: 0, at: "start" } },
      { kind: "horizontal", line: { op: 0 } },
      { kind: "vertical", line: { op: 1 } },
      { kind: "horizontal", line: { op: 2 } },
      { kind: "vertical", line: { op: 3 } },
    ]);
    expect(createSketchEntities([], [], make("rectangle", [[0, 0, 0], [0.05, 4, 0]]))).toMatchObject({ ok: false, reason: /differ in both axes/ });
  });

  it("works on a tilted construction plane using the canonical solver frame", () => {
    // 45-degree plane z = x, normal (1,0,-1) normalised (canonicalised to (-1,0,1) or similar); create a line along U.
    const plane = { origin: [0, 0, 0] as [number, number, number], normal: [1, 0, -1] as [number, number, number] };
    const first = createSketchEntities([], [], make("point", [[0, 0, 0]], { plane }));
    expect(first.ok).toBe(true);
    // A point at (1, 0, 1) lies on the plane z = x; horizontal line along local U is world (1,0,1) direction.
    const res = createSketchEntities([], [], make("line", [[0, 0, 0], [3, 0, 3]], { plane, tolerance: 0.05 }));
    expect(res.ok).toBe(true);
    const out = res.ops[0] as { op: string; start: [number, number, number]; end: [number, number, number] };
    expect(out.op).toBe("addLine");
    [out.start, out.end].forEach((p, i) => {
      const expected = i === 0 ? [0, 0, 0] : [3, 0, 3];
      p.forEach((n, k) => expect(n).toBeCloseTo(expected[k], 8));
    });
    expect(res.constraints).toContainEqual({ kind: "horizontal", line: { op: 0 } });
  });

  it("creates three-point arcs, center-start-end arcs, and splines with analytic checks", () => {
    expect(validateSketchCreateRequest(make("threePointArc", [[0, 0, 0], [5, 5, 0], [10, 0, 0]]))?.tool).toBe("threePointArc");
    expect(validateSketchCreateRequest(make("threePointArc", [[0, 0, 0], [5, 5, 0]]))).toBeNull();
    expect(validateSketchCreateRequest(make("arc", [[0, 0, 0], [5, 0, 0], [0, 5, 0]]))?.tool).toBe("arc");
    expect(validateSketchCreateRequest(make("spline", [[0, 0, 0], [3, 4, 0], [6, 0, 0]]))?.tool).toBe("spline");
    expect(validateSketchCreateRequest(make("spline", [[0, 0, 0]]))).toBeNull();

    const tp = createSketchEntities([], [], make("threePointArc", [[0, 0, 0], [5, 5, 0], [10, 0, 0]]));
    expect(tp.ok && tp.addedOps === 1 && tp.ops[0]).toEqual({
      op: "addThreePointArc",
      p1: [0, 0, 0],
      p2: [5, 5, 0],
      p3: [10, 0, 0],
    });
    expect(createSketchEntities([], [], make("threePointArc", [[0, 0, 0], [5, 0, 0], [10, 0, 0]]))).toMatchObject({ ok: false, reason: /collinear/ });

    const arc = createSketchEntities([], [], make("arc", [[0, 0, 0], [5, 0, 0], [0, 5, 0]]));
    expect(arc.ok).toBe(true);
    expect(arc.ops[0]).toMatchObject({
      op: "addArc",
      center: [0, 0, 0],
      normal: [0, 0, 1],
      radius: 5,
      startAngleDeg: 0,
      endAngleDeg: 90,
    });
    expect(createSketchEntities([], [], make("arc", [[0, 0, 0], [0, 0, 0], [0, 5, 0]]))).toMatchObject({ ok: false, reason: /radius must be positive/ });

    const sp = createSketchEntities([], [], make("spline", [[0, 0, 0], [2, 3, 0], [5, 1, 0]]));
    expect(sp.ok && sp.addedOps === 1 && sp.ops[0]).toEqual({
      op: "addSpline",
      points: [[0, 0, 0], [2, 3, 0], [5, 1, 0]],
    });
  });

  it("preserves existing constraints/ops and refuses at the constraint cap", () => {
    const existing: SketchConstraint[] = [{ kind: "fixed", at: { op: 0, at: "start" } }];
    const base: EditOp[] = [{ op: "addLine", start: [0, 0, 0], end: [1, 0, 0] }];
    const res = createSketchEntities(base, existing, make("point", [[2, 2, 0]]));
    expect(res.ok).toBe(true);
    expect(res.constraints[0]).toEqual(existing[0]);
    const many: SketchConstraint[] = Array.from({ length: 512 }, () => ({ kind: "fixed" as const, at: { op: 0, at: "start" as const } }));
    expect(createSketchEntities(base, many, make("rectangle", [[0, 0, 0], [2, 2, 0]]))).toMatchObject({ ok: false, reason: /limit 512/ });
  });
});

describe("previewSketchCreate", () => {
  it("returns line/circle/rectangle/arc/spline geometry for the in-progress gesture", () => {
    expect(previewSketchCreate("point", [], xyPlane, [1, 2, 0])).toEqual({ segments: [], points: [[1, 2, 0]] });
    const line = previewSketchCreate("line", [[0, 0, 0]], xyPlane, [4, 0, 0]);
    expect(line.segments).toEqual([[[0, 0, 0], [4, 0, 0]]]);
    expect(line.points).toEqual([[0, 0, 0], [4, 0, 0]]);
    const circle = previewSketchCreate("circle", [[0, 0, 0]], xyPlane, [2, 0, 0]);
    expect(circle.segments.length).toBe(48);
    expect(circle.segments[0][0]).toEqual([2, 0, 0]);
    const rect = previewSketchCreate("rectangle", [[0, 0, 0]], xyPlane, [4, 3, 0]);
    expect(rect.segments).toEqual([
      [[0, 0, 0], [4, 0, 0]],
      [[4, 0, 0], [4, 3, 0]],
      [[4, 3, 0], [0, 3, 0]],
      [[0, 3, 0], [0, 0, 0]],
    ]);
    const tpArc = previewSketchCreate("threePointArc", [[0, 0, 0], [5, 5, 0]], xyPlane, [10, 0, 0]);
    expect(tpArc.segments.length).toBe(24);
    const arc = previewSketchCreate("arc", [[0, 0, 0], [5, 0, 0]], xyPlane, [0, 5, 0]);
    expect(arc.segments.length).toBe(24);
    const spline = previewSketchCreate("spline", [[0, 0, 0], [2, 3, 0]], xyPlane, [5, 1, 0]);
    expect(spline.segments.length).toBe(2);
  });
});
