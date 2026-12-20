import { describe, it, expect } from "vitest";
import { prepareSketchDimension } from "./sketchDimension";
import { describeSketchConstraint, validateSketchConstraints } from "./sketchConstraints";
import type { ParamVariable } from "./editVariables";

const vars: ParamVariable[] = [{ name: "L", expr: "10", value: 10 }];
const line = { op: 0 };

describe("prepareSketchDimension", () => {
  it("creates an auto-named variable and a driven constraint with expression bound to it", () => {
    const r = prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "2*L" }, vars);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.variableName).toBe("D1");
    expect(r.numericValue).toBe(20);
    expect(r.variables.find((v) => v.name === "D1")).toMatchObject({ expr: "2*L", value: 20 });
    expect(r.constraint).toEqual({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 20, expr: "D1" });
    expect(describeSketchConstraint(r.constraint)).toBe("dist op0.start–op0.end = D1 (20)");
    // Round-trips through the tolerant validator with the expression intact.
    expect(validateSketchConstraints([r.constraint])).toEqual([r.constraint]);
  });

  it("updates an existing named variable and supports radius / angle / distanceX kinds", () => {
    const updated = prepareSketchDimension({ kind: "radius", entity: line, value: 7.5, variable: "L" }, vars);
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.variables).toHaveLength(1);
    expect(updated.variables[0]).toMatchObject({ name: "L", expr: "7.5", value: 7.5 });
    expect(updated.constraint).toEqual({ kind: "radius", entity: { op: 0 }, value: 7.5, expr: "L" });

    const angle = prepareSketchDimension({ kind: "angle", lineA: { op: 0 }, lineB: { op: 1 }, value: 45 }, []);
    expect(angle.ok && angle.constraint).toEqual({ kind: "angle", a: { op: 0 }, b: { op: 1 }, value: 45, expr: "D1" });
    const dx = prepareSketchDimension({ kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: -4 }, []);
    expect(dx.ok && dx.constraint).toMatchObject({ kind: "distanceX", value: -4, expr: "D1" });

    const dia = prepareSketchDimension({ kind: "diameter", entity: line, value: "2*L*0.5" }, vars);
    expect(dia.ok && dia.constraint).toEqual({ kind: "diameter", entity: { op: 0 }, value: 10, expr: "D1" });
    expect(dia.ok && describeSketchConstraint(dia.constraint)).toBe("diameter op0 = D1 (10)");
    const pld = prepareSketchDimension({ kind: "pointLineDistance", a: { op: 1, at: "position" }, line, value: 4 }, vars);
    expect(pld.ok && pld.constraint).toEqual({ kind: "pointLineDistance", point: { op: 1, at: "position" }, line: { op: 0 }, value: 4, expr: "D1" });
    expect(pld.ok && validateSketchConstraints([pld.constraint])).toEqual([pld.ok ? pld.constraint : null]);
    const arcLen = prepareSketchDimension({ kind: "arcLength", entity: { op: 2 }, value: "2*L*0.5" }, vars);
    expect(arcLen.ok && arcLen.constraint).toEqual({ kind: "arcLength", entity: { op: 2 }, value: 10, expr: "D1" });
    expect(arcLen.ok && describeSketchConstraint(arcLen.constraint)).toBe("arc length op2 = D1 (10)");
    expect(arcLen.ok && validateSketchConstraints([arcLen.constraint])).toEqual([arcLen.ok ? arcLen.constraint : null]);
  });

  it("refuses invalid names, failing expressions and non-positive dimensions without changing variables", () => {
    expect(prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 0 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "radius", entity: line, value: -2 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "diameter", entity: line, value: 0 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "arcLength", entity: line, value: 0 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "pointLineDistance", a: { op: 1, at: "position" }, value: 4 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "pointLineDistance", a: { op: 1, at: "position" }, line, value: -4 }, [])).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "Nope*2" }, vars)).toMatchObject({ ok: false });
    expect(prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 5, variable: "1bad" }, vars)).toMatchObject({ ok: false });
    // A variable may not reference itself (define-above rule).
    expect(prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "L+1", variable: "L" }, vars)).toMatchObject({ ok: false });
  });
});
