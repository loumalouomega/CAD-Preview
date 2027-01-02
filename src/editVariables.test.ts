import { describe, it, expect } from "vitest";
import {
  validateVariables, evaluateVariables, resolveEditOps, ParamVariable,
  applyVariableImport, canMoveVariable, describeVariableImport, parseVariablesCsv, parseVariablesJson, serializeVariablesCsv,
  withExprUnit, exprUnit, enumerateNumericFields, promoteField,
} from "./editVariables";
import { EditOp, validateEditOp } from "./editOps";

describe("validateVariables", () => {
  it("keeps well-formed entries in order", () => {
    expect(validateVariables([
      { name: "L", expr: "20", value: 20 },
      { name: "W", expr: "L/2", value: 10 },
    ])).toEqual([
      { name: "L", expr: "20", value: 20 },
      { name: "W", expr: "L/2", value: 10 },
    ]);
  });

  it("drops invalid names, duplicates (first wins), and non-string exprs", () => {
    expect(validateVariables([
      { name: "2L", expr: "1", value: 1 },       // bad name
      { name: "pi", expr: "1", value: 1 },        // reserved
      { name: "L", expr: "20", value: 20 },
      { name: "L", expr: "99", value: 99 },       // duplicate
      { name: "W", expr: 5, value: 5 },           // non-string expr
      { name: "H", expr: "3", value: NaN },       // non-finite cache -> 0
    ])).toEqual([
      { name: "L", expr: "20", value: 20 },
      { name: "H", expr: "3", value: 0 },
    ]);
  });

  it("returns [] for non-arrays", () => {
    expect(validateVariables(undefined)).toEqual([]);
    expect(validateVariables({})).toEqual([]);
  });
});

describe("evaluateVariables", () => {
  it("evaluates in order with derived variables", () => {
    const vars: ParamVariable[] = [
      { name: "L", expr: "20", value: 0 },
      { name: "W", expr: "L/2", value: 0 },
    ];
    const { values, errors } = evaluateVariables(vars);
    expect(values).toEqual({ L: 20, W: 10 });
    expect(errors.size).toBe(0);
    expect(vars[1].value).toBe(10); // cache updated in place
  });

  it("forward/self references fail and keep the cached value", () => {
    const vars: ParamVariable[] = [
      { name: "A", expr: "B+1", value: 7 }, // forward ref -> error, cache kept
      { name: "B", expr: "2", value: 0 },
    ];
    const { values, errors } = evaluateVariables(vars);
    expect(values.A).toBe(7);
    expect(values.B).toBe(2);
    expect(errors.get("A")).toContain("unknown variable");
  });

  it("a failing variable still feeds dependents via its cache", () => {
    const vars: ParamVariable[] = [
      { name: "L", expr: "1/0", value: 20 },
      { name: "W", expr: "L/2", value: 0 },
    ];
    const { values, errors } = evaluateVariables(vars);
    expect(values.L).toBe(20);
    expect(values.W).toBe(10);
    expect(errors.has("L")).toBe(true);
  });
});

describe("unit-suffixed variables", () => {
  it("W = 2[in] resolves to 50.8 and drives an op field", () => {
    const vars = validateVariables([{ name: "W", expr: "2[in]", value: 0 }]);
    const { values, errors } = evaluateVariables(vars);
    expect(errors.size).toBe(0);
    expect(values.W).toBeCloseTo(50.8, 12);
    const ops: EditOp[] = [{ op: "addBox", center: [0, 0, 0], size: [1, 2, 3], exprs: { "size[0]": "W" } }];
    const { ops: resolved, issues } = resolveEditOps(ops, values);
    expect(issues).toEqual([]);
    expect(resolved[0]).toMatchObject({ size: [50.8, 2, 3] });
  });
  it("a unit-free variables array round-trips unchanged", () => {
    const raw = [{ name: "L", expr: "20", value: 20 }, { name: "W", expr: "L/2", value: 10 }];
    expect(validateVariables(raw)).toEqual(raw);
  });
});

describe("resolveEditOps", () => {
  it("patches scalar, vec-component, and point-list fields", () => {
    const ops: EditOp[] = [
      { op: "extrude", profile: "face-1", dir: [0, 0, 1], length: 5, exprs: { "length": "L*2" } },
      { op: "addBox", center: [0, 0, 0], size: [1, 2, 3], exprs: { "size[0]": "L", "size[2]": "L/4" } },
      { op: "addPolyline", points: [[0, 0, 0], [1, 0, 0]], closed: false, exprs: { "points[1][0]": "L" } },
    ];
    const { ops: resolved, issues } = resolveEditOps(ops, { L: 20 });
    expect(issues).toEqual([]);
    expect(resolved[0]).toMatchObject({ length: 40 });
    expect(resolved[1]).toMatchObject({ size: [20, 2, 5] });
    expect(resolved[2]).toMatchObject({ points: [[0, 0, 0], [20, 0, 0]] });
    // originals untouched
    expect(ops[0]).toMatchObject({ length: 5 });
    // exprs survive resolution (they ride on the resolved ops back to the sidecar)
    expect(resolved[0].exprs).toEqual({ "length": "L*2" });
  });

  it("keeps the cached number for a field whose expr fails, applies the rest", () => {
    const ops: EditOp[] = [
      { op: "addBox", center: [0, 0, 0], size: [1, 2, 3], exprs: { "size[0]": "GONE", "size[1]": "L" } },
    ];
    const { ops: resolved, issues } = resolveEditOps(ops, { L: 9 });
    expect(resolved[0]).toMatchObject({ size: [1, 9, 3] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("GONE");
  });

  it("freezes the whole op when resolved values violate a cross-field invariant", () => {
    const ops: EditOp[] = [
      { op: "addTorus", center: [0, 0, 0], axis: [0, 0, 1], majorRadius: 10, minorRadius: 2, exprs: { "minorRadius": "R" } },
    ];
    const { ops: resolved, issues } = resolveEditOps(ops, { R: 50 }); // minor >= major -> invalid
    expect(resolved[0]).toBe(ops[0]); // original by reference, untouched
    expect(resolved[0]).toMatchObject({ minorRadius: 2 });
    expect(issues).toHaveLength(1);
  });

  it("passes ops without exprs through by reference, preserving order", () => {
    const ops: EditOp[] = [
      { op: "translate", targets: ["solid-0"], vec: [1, 2, 3] },
      { op: "addSphere", center: [0, 0, 0], radius: 5, exprs: { "radius": "R" } },
    ];
    const { ops: resolved } = resolveEditOps(ops, { R: 7 });
    expect(resolved[0]).toBe(ops[0]);
    expect(resolved[1]).toMatchObject({ op: "addSphere", radius: 7 });
    expect(resolved.map((o) => o.op)).toEqual(["translate", "addSphere"]);
  });
});

describe("Parameters table helpers", () => {
  const vars = (): ParamVariable[] => [
    { name: "L", expr: "10", value: 10 },
    { name: "W", expr: "L/2", value: 5 },
    { name: "H", expr: "3", value: 3 },
  ];

  it("round-trips comment and favourite, omitting them when empty", () => {
    const out = validateVariables([
      { name: "a", expr: "1", value: 1, comment: "  ", favourite: false },
      { name: "b", expr: "2", value: 2, comment: "note", favourite: true },
    ]);
    expect(out[0]).toEqual({ name: "a", expr: "1", value: 1 });
    expect(out[1]).toEqual({ name: "b", expr: "2", value: 2, comment: "note", favourite: true });
  });

  it("refuses a reorder across a dependency, naming the variable", () => {
    const r = canMoveVariable(vars(), 1, 0);
    expect(r.ok).toBe(false);
    expect((r as { reason: string }).reason).toContain('"W"');
    const r2 = canMoveVariable(vars(), 0, 2);
    expect(r2.ok).toBe(false);
    expect(canMoveVariable(vars(), 2, 0).ok).toBe(true);
    expect(canMoveVariable(vars(), 0, 1).ok).toBe(false);
  });

  it("imports a five-row CSV, rejecting the bad row and keeping the rest", () => {
    const csv = 'Name,Expression,Comment\nA,5,"five, mm"\nB,A*2,\n1bad,3,\nC,D+1,\nA,9,dup\n';
    const res = parseVariablesCsv(csv, []);
    expect(res.added.map((v) => v.name)).toEqual(["A", "B"]);
    expect(res.added[0].comment).toBe("five, mm");
    expect(res.rejected.map((r) => r.row)).toEqual([3, 4, 5]);
    expect(res.rejected[1].reason).toContain("not defined above");
    expect(res.rejected[2].reason).toContain("duplicate");
  });

  it("serialises CSV that parses back identically", () => {
    const v: ParamVariable[] = [{ name: "A", expr: "max(1,2)", value: 2, comment: 'say "hi", ok' }];
    const back = parseVariablesCsv(serializeVariablesCsv(v), []);
    expect(back.rejected).toEqual([]);
    expect(back.added[0]).toMatchObject({ name: "A", expr: "max(1,2)", comment: 'say "hi", ok' });
  });

  it("rejects non-array JSON and malformed rows", () => {
    expect(parseVariablesJson("{}").rejected).toHaveLength(1);
    const res = parseVariablesJson('[{"name":"A","expr":"1"},{"name":3}]');
    expect(res.added.map((v) => v.name)).toEqual(["A"]);
    expect(res.rejected[0].row).toBe(2);
  });

  it("converts a unit column and reports what an import changes", () => {
    const existing: ParamVariable[] = [
      { name: "width", expr: "20", value: 20 },
      { name: "h", expr: "width/2", value: 10 },
    ];
    const plan = parseVariablesCsv("name,value,unit\nwidth,2,in\nh,width/2,\nt,3,furlong\nd,h+1,\n", existing);
    expect(plan.updated).toEqual([{ name: "width", from: "20", to: "2[in]", comment: undefined }]);
    expect(plan.unchanged).toEqual(["h"]);
    expect(plan.added.map((v) => v.name)).toEqual(["d"]);
    expect(plan.rejected.map((r) => r.row)).toEqual([3]);
    const merged = applyVariableImport(existing, plan);
    expect(evaluateVariables(merged).values).toMatchObject({ width: 50.8, h: 25.4, d: 26.4 });
    expect(existing[0].expr).toBe("20");
    expect(describeVariableImport(plan)).toContain("change width: 20 → 2[in]");
    expect(parseVariablesCsv("width, 2, in\n", existing).updated[0].to).toBe("2[in]");
    // An existing variable may not come to reference one defined below it.
    expect(parseVariablesCsv("width,h*2,\n", existing).rejected).toHaveLength(1);
  });

  it("rewrites the bracket unit only on plain numbers", () => {
    expect(withExprUnit("2", "in")).toBe("2[in]");
    expect(withExprUnit("2[in]", "mm")).toBe("2[mm]");
    expect(withExprUnit("2[in]", null)).toBe("2");
    expect(withExprUnit("L*2", "in")).toBeNull();
    expect(exprUnit("2[in]")).toBe("in");
  });

  it("enumerates numeric fields and promotes one onto a variable", () => {
    const op = validateEditOp({ op: "addBox", size: [4, 5, 6], center: [0, 0, 0] })!;
    const fields = enumerateNumericFields(op);
    expect(fields.map((f) => f.path)).toContain("size[1]");
    expect(fields.find((f) => f.path === "size[1]")!.value).toBe(5);
    const promoted = promoteField(op, "size[1]", "W")!;
    expect(promoted.exprs).toEqual({ "size[1]": "W" });
    expect((promoted as { size: number[] }).size[1]).toBe(5);
    const { ops } = resolveEditOps([promoted], { W: 9 });
    expect((ops[0] as { size: number[] }).size).toEqual([4, 9, 6]);
    expect(promoteField(op, "nope", "W")).toBeNull();
    // A curve that follows a model edge takes its numbers from there.
    const edgeRef = { edge: "edge-5", origin: [0, 0, 0], normal: [0, 0, 1], at: [[0, 0, 0], [9, 0, 0]], of: "m" };
    const reference = validateEditOp({ op: "addLine", start: [0, 0, 0], end: [9, 0, 0], guide: true, edgeRef })!;
    expect(reference.edgeRef).toEqual(edgeRef);
    expect(enumerateNumericFields(reference)).toEqual([]);
  });
});
