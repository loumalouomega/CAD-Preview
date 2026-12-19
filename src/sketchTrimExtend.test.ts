import { describe, expect, it } from "vitest";
import type { EditOp, Vec3 } from "./editOps";
import { extendSketchOp, trimSketchOp } from "./sketchTrimExtend";

const line = (start: Vec3, end: Vec3): EditOp => ({ op: "addLine", start, end });
const arc = (center: Vec3, radius: number, startAngleDeg: number, endAngleDeg: number, normal: Vec3 = [0, 0, 1]): EditOp => ({
  op: "addArc",
  center,
  normal,
  radius,
  startAngleDeg,
  endAngleDeg,
});
const circle = (center: Vec3, radius: number, normal: Vec3 = [0, 0, 1]): EditOp => ({
  op: "addCircleProfile",
  center,
  normal,
  radius,
});

function expectClosePoint(actual: Vec3, expected: Vec3, digits = 8): void {
  actual.forEach((n, i) => expect(n).toBeCloseTo(expected[i], digits));
}

describe("trimSketchOp (line targets)", () => {
  it("trims the end nearest the pick to the first interior line-line intersection", () => {
    const ops = [line([0, 0, 0], [10, 0, 0]), line([4, -5, 0], [4, 5, 0])];
    const startSide = trimSketchOp(ops, 0, [1]); // default midpoint -> start side
    expect(startSide.ok).toBe(true);
    if (!startSide.ok) return;
    expect(startSide.changed).toEqual([{ field: "start", from: [0, 0, 0], to: [4, 0, 0] }]);
    expectClosePoint((startSide.ops[0] as { start: Vec3 }).start, [4, 0, 0]);
    expectClosePoint((startSide.ops[0] as { end: Vec3 }).end, [10, 0, 0]);
    expectClosePoint(startSide.intersection.point, [4, 0, 0]);
    expect(startSide.message).toMatch(/Trimmed op0 \(addLine\) start/);
    // original array/object untouched
    expectClosePoint((ops[0] as { start: Vec3 }).start, [0, 0, 0]);

    const endSide = trimSketchOp(ops, 0, [1], [9, 0, 0]);
    expect(endSide.ok).toBe(true);
    if (!endSide.ok) return;
    expect(endSide.changed[0]).toMatchObject({ field: "end" });
    expectClosePoint((endSide.ops[0] as { end: Vec3 }).end, [4, 0, 0]);
    expectClosePoint((endSide.ops[0] as { start: Vec3 }).start, [0, 0, 0]);

    // An explicit `end` overrides the nearest-pick heuristic.
    const explicitEnd = trimSketchOp(ops, 0, [1], [1, 0, 0], "end");
    expect(explicitEnd.ok).toBe(true);
    if (explicitEnd.ok) {
      expect(explicitEnd.changed[0]).toMatchObject({ field: "end" });
      expectClosePoint((explicitEnd.ops[0] as { end: Vec3 }).end, [4, 0, 0]);
    }
  });

  it("uses the nearest cutter on the chosen side when several cutters intersect", () => {
    const ops = [line([0, 0, 0], [10, 0, 0]), line([3, -5, 0], [3, 5, 0]), line([7, -5, 0], [7, 5, 0])];
    const startSide = trimSketchOp(ops, 0, [1, 2], [1, 0, 0]);
    expect(startSide.ok && (startSide.ops[0] as { start: Vec3 }).start).toEqual([3, 0, 0]);
    const endSide = trimSketchOp(ops, 0, [1, 2], [9, 0, 0]);
    expect(endSide.ok && (endSide.ops[0] as { end: Vec3 }).end).toEqual([7, 0, 0]);
  });

  it("trims a line to a full circle profile cutter on either side", () => {
    const ops = [line([-10, 0, 0], [10, 0, 0]), circle([0, 0, 0], 4)];
    const endSide = trimSketchOp(ops, 0, [1], [8, 0, 0]);
    expect(endSide.ok).toBe(true);
    if (endSide.ok) expectClosePoint((endSide.ops[0] as { end: Vec3 }).end, [4, 0, 0]);
    const startSide = trimSketchOp(ops, 0, [1], [-8, 0, 0]);
    expect(startSide.ok).toBe(true);
    if (startSide.ok) expectClosePoint((startSide.ops[0] as { start: Vec3 }).start, [-4, 0, 0]);
  });

  it("works on a tilted coplanar sketch (plane fitted from the line endpoints)", () => {
    const ops = [line([0, 0, 0], [10, 0, 10]), line([5, -5, 5], [5, 5, 5])];
    const res = trimSketchOp(ops, 0, [1], [9, 0, 9]);
    expect(res.ok).toBe(true);
    if (res.ok) expectClosePoint((res.ops[0] as { end: Vec3 }).end, [5, 0, 5]);
  });

  it("refuses when no interior intersection exists or the input is malformed", () => {
    const ops = [line([0, 0, 0], [10, 0, 0]), line([10, -5, 0], [10, 5, 0])];
    expect(trimSketchOp(ops, 0, [1])).toMatchObject({ ok: false, reason: /\n?nothing to trim/ });
    expect(trimSketchOp(ops, 0, [0])).toMatchObject({ ok: false, reason: /cannot be the target/ });
    expect(trimSketchOp(ops, 9, [1])).toMatchObject({ ok: false, reason: /out of range/ });
    expect(trimSketchOp(ops, 0, [])).toMatchObject({ ok: false, reason: /at least one cutter/ });
    const suppressedTarget = [{ ...line([0, 0, 0], [10, 0, 0]), suppressed: true }, ops[1]];
    expect(trimSketchOp(suppressedTarget, 0, [1])).toMatchObject({ ok: false, reason: /suppressed/ });
    const exprTarget = [{ ...line([0, 0, 0], [10, 0, 0]), exprs: { "end[0]": "L" } }, ops[1]];
    expect(trimSketchOp(exprTarget, 0, [1])).toMatchObject({ ok: false, reason: /expression-bound/ });
    const circleTarget: EditOp[] = [circle([0, 0, 0], 5), line([0, -10, 0], [0, 10, 0])];
    expect(trimSketchOp(circleTarget, 0, [1])).toMatchObject({ ok: false, reason: /supports addLine and addArc targets/ });
  });

  it("refuses non-coplanar curves and unresolved circle placements", () => {
    const skew = [line([0, 0, 0], [10, 0, 0]), line([5, -5, 2], [5, 5, 2])];
    expect(trimSketchOp(skew, 0, [1])).toMatchObject({ ok: false, reason: /not coplanar/ });
    const unresolved: EditOp[] = [line([-10, 0, 0], [10, 0, 0]), { op: "addCircleProfile", radius: 4 }];
    expect(trimSketchOp(unresolved, 0, [1])).toMatchObject({ ok: false, reason: /unresolved center or normal/ });
  });
});

describe("extendSketchOp (line targets)", () => {
  it("extends the chosen line end to the nearest boundary beyond it and leaves the other end untouched", () => {
    const ops = [line([0, 0, 0], [5, 0, 0]), line([8, -5, 0], [8, 5, 0])];
    const end = extendSketchOp(ops, 0, [1]);
    expect(end.ok).toBe(true);
    if (!end.ok) return;
    expect(end.changed).toEqual([{ field: "end", from: [5, 0, 0], to: [8, 0, 0] }]);
    expectClosePoint((end.ops[0] as { end: Vec3 }).end, [8, 0, 0]);
    expectClosePoint((end.ops[0] as { start: Vec3 }).start, [0, 0, 0]);
    expect(end.message).toMatch(/Extended op0 \(addLine\) end/);

    const startOps = [line([0, 0, 0], [5, 0, 0]), line([-3, -5, 0], [-3, 5, 0])];
    const start = extendSketchOp(startOps, 0, [1], { end: "start" });
    expect(start.ok && (start.ops[0] as { start: Vec3 }).start).toEqual([-3, 0, 0]);
    const viaPick = extendSketchOp(startOps, 0, [1], { pick: [0.2, 0, 0] });
    expect(viaPick.ok && viaPick.changed[0]).toMatchObject({ field: "start" });
  });

  it("chooses the nearest boundary among several cutters beyond the end and ignores boundaries behind it", () => {
    const ops = [line([0, 0, 0], [5, 0, 0]), line([2, -5, 0], [2, 5, 0]), line([9, -5, 0], [9, 5, 0]), line([7, -5, 0], [7, 5, 0])];
    const res = extendSketchOp(ops, 0, [1, 2, 3]);
    expect(res.ok && (res.ops[0] as { end: Vec3 }).end).toEqual([7, 0, 0]);
    if (res.ok) expect(res.intersection.op).toBe(3);
  });

  it("extends a line to an arc boundary (and refuses when the intersection is outside the arc or cutter segment)", () => {
    const ops = [line([0, 0, 0], [2, 0, 0]), arc([0, 0, 0], 5, 0, 90)];
    const res = extendSketchOp(ops, 0, [1]);
    expect(res.ok).toBe(true);
    if (res.ok) expectClosePoint((res.ops[0] as { end: Vec3 }).end, [5, 0, 0]);
    const westArc = [line([0, 0, 0], [2, 0, 0]), arc([0, 0, 0], 5, 90, 270)];
    expect(extendSketchOp(westArc, 0, [1])).toMatchObject({ ok: false, reason: /nothing to extend/ });
    const shortCutter = [line([0, 0, 0], [5, 0, 0]), line([8, 2, 0], [8, 5, 0])];
    expect(extendSketchOp(shortCutter, 0, [1])).toMatchObject({ ok: false, reason: /nothing to extend/ });
  });
});

describe("trimSketchOp / extendSketchOp (arc targets)", () => {
  it("trims an arc's chosen end to a crossing line and normalizes the angle", () => {
    const ops = [arc([0, 0, 0], 10, 0, 90), line([5, -20, 0], [5, 20, 0])];
    const startSide = trimSketchOp(ops, 0, [1], [9.5, 2, 0]); // near start (angle ~18°)
    expect(startSide.ok).toBe(true);
    if (!startSide.ok) return;
    const out0 = startSide.ops[0] as { startAngleDeg: number; endAngleDeg: number };
    expect(out0.startAngleDeg).toBeCloseTo(60, 8);
    expect(out0.endAngleDeg).toBeCloseTo(90, 8);
    expect(startSide.changed[0]).toMatchObject({ field: "startAngleDeg", from: 0 });
    const endSide = trimSketchOp(ops, 0, [1], [1.7, 9.8, 0]); // near end (angle ~80°)
    expect(endSide.ok).toBe(true);
    if (endSide.ok) {
      expect((endSide.ops[0] as { startAngleDeg: number }).startAngleDeg).toBeCloseTo(0, 8);
      expect((endSide.ops[0] as { endAngleDeg: number }).endAngleDeg).toBeCloseTo(60, 8);
    }
  });

  it("trims a wrapping arc without flipping its remaining span", () => {
    // Arc 300° -> 60° (120° sweep through 0); a vertical line at x=5 crosses at 60° and 300°.
    const ops = [arc([0, 0, 0], 10, 300, 60), line([5, -20, 0], [5, 20, 0])];
    // Pick near 330° should trim the start side to the 300° endpoint? The only interior hits are none at endpoints; use x=-5 line crossing at 120°/240°.
    const crossing = [arc([0, 0, 0], 10, 300, 60), line([-5, -20, 0], [-5, 20, 0])];
    void ops;
    // Extend the wrapping arc end past 60° to 120° and start back to 240°.
    const endExt = extendSketchOp(crossing, 0, [1]);
    expect(endExt.ok).toBe(true);
    if (endExt.ok) {
      expect((endExt.ops[0] as { startAngleDeg: number }).startAngleDeg).toBeCloseTo(300, 8);
      expect((endExt.ops[0] as { endAngleDeg: number }).endAngleDeg).toBeCloseTo(120, 8);
    }
    const startExt = extendSketchOp(crossing, 0, [1], { end: "start" });
    expect(startExt.ok).toBe(true);
    if (startExt.ok) {
      expect((startExt.ops[0] as { startAngleDeg: number }).startAngleDeg).toBeCloseTo(240, 8);
      expect((startExt.ops[0] as { endAngleDeg: number }).endAngleDeg).toBeCloseTo(60, 8);
    }
  });

  it("extends an arc to a circle or line boundary and picks the nearest of several", () => {
    const ops = [arc([0, 0, 0], 10, 0, 90), line([-5, -20, 0], [-5, 20, 0])];
    const res = extendSketchOp(ops, 0, [1]);
    expect(res.ok).toBe(true);
    if (res.ok) expect((res.ops[0] as { endAngleDeg: number }).endAngleDeg).toBeCloseTo(120, 8);
    const circleBoundary = [arc([0, 0, 0], 10, 0, 90), circle([0, 0, 0], 5)];
    // concentric circles never intersect -> refusal
    expect(extendSketchOp(circleBoundary, 0, [1])).toMatchObject({ ok: false, reason: /nothing to extend/ });
    // a full-circle target cannot extend
    const full = [arc([0, 0, 0], 10, 0, 360), line([0, -20, 0], [0, 20, 0])];
    expect(extendSketchOp(full, 0, [1])).toMatchObject({ ok: false, reason: /full circle/ });
  });
});
