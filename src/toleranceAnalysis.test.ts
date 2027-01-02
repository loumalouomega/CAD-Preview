import { describe, expect, it } from "vitest";
import type { ParamVariable } from "./editVariables";
import { analyseTolerances, pointOf, type TolerancePoint } from "./toleranceAnalysis";

const v = (name: string, expr: string, t?: number): ParamVariable => ({ name, expr, value: Number(expr) || 0, ...(t ? { tol: { plus: t, minus: t } } : {}) });
const ok = (value: number): TolerancePoint => ({ value, shape: "1/6/12" });
const of = (f: (x: Record<string, number>) => number, seen: Array<Record<string, number>> = []) => async (values: Array<Record<string, number>>) => values.map((x) => { seen.push(x); return ok(f(x)); });

describe("tolerance analysis", () => {
  it("rebuilds the nominal model, two per variable and two corners", async () => {
    const seen: Array<Record<string, number>> = [];
    const r = await analyseTolerances([v("D", "30.2", 0.1), v("A", "10", 0.05), v("free", "3")], of((x) => x.D! - x.A! - 20, seen), { min: 0 });
    expect(r.rebuilds).toBe(7);
    expect(seen[0]).toEqual({ D: 30.2, A: 10 });
    expect(r.worst.min).toBeCloseTo(0.05, 9);
    expect(r.worst.max).toBeCloseTo(0.35, 9);
    expect(r.coupled).toBeUndefined();
    expect(r.outside).toBeCloseTo(0, 6);
    expect(r.dimensions[0]).toEqual({ name: "D", nominal: 30.2, tolerance: "±0.1", lower: -0.1, upper: 0.1 });
  });
  it("leaves out the share outside the limits when there are none", async () =>
    expect(await analyseTolerances([v("A", "1", 0.1)], of((x) => x.A!))).not.toHaveProperty("outside"));
  it("says when dimensions act on each other, and covers both answers", async () => {
    const r = await analyseTolerances([v("A", "10", 2), v("B", "10", 2)], of((x) => x.A! * x.B!));
    expect(r.rebuilt).toEqual({ min: 64, max: 144 });
    expect(r.coupled).toBeCloseTo(4, 9);
    expect(r.worst).toEqual({ min: 60, max: 144 });
  });
  it("moves variables computed from a toleranced one, units and tiny deviations included", async () => {
    const seen: Array<Record<string, number>> = [];
    await analyseTolerances([v("A", "2[in]", 0.1), v("B", "A / 2", 1e-7)], of((x) => x.B!, seen));
    expect(seen[0]!.A).toBeCloseTo(50.8, 9);
    expect(seen[1]!.A).toBeCloseTo(50.7, 9);
    expect(seen[1]!.B).toBeCloseTo(25.35, 9);
    expect(seen[4]!.B! - 25.4).toBeCloseTo(1e-7, 12);
  });
  it("refuses without tolerances, with too many, and with a class that has no limits at this size", async () => {
    await expect(analyseTolerances([v("A", "1")], of(() => 0))).rejects.toThrow("No variable has a tolerance");
    await expect(analyseTolerances(Array.from({ length: 13 }, (_, i) => v(`A${i}`, "1", 0.1)), of(() => 0))).rejects.toThrow("13 variables have a tolerance. At most 12");
    await expect(analyseTolerances([{ name: "A", expr: "0", value: 0, tol: { fit: "H7" } }], of(() => 0))).rejects.toThrow(/^A: /);
  });
  it("names the rebuild that cannot be measured", async () => {
    const at = (bad: TolerancePoint) => analyseTolerances([v("A", "1", 0.1)], async (values) => values.map((x) => (x.A! > 1 ? bad : ok(1))));
    await expect(at({ reason: "face-3 is no longer in the model.", shape: "" })).rejects.toThrow("With A +0.1: face-3 is no longer");
    await expect(at({ value: 0, closed: true, shape: "1/6/12" })).rejects.toThrow("With A +0.1: the two touch or overlap");
    await expect(at({ value: 1, shape: "1/7/15" })).rejects.toThrow("With A +0.1: the model has other faces");
  });
  it("does not measure a model in which an edit did not apply", () =>
    expect(pointOf({ readings: [{ value: 3 }], skipped: ["2 (fillet): too large"], counts: { solids: 1, faces: 6, edges: 12 }, ms: 1 })).toEqual({ reason: "edit 2 (fillet): too large", shape: "" }));
});
