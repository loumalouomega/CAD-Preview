import { describe, it, expect } from "vitest";
import { validateSketchConstraints, describeSketchConstraint, indicesWithout, remapSketchConstraints, sameIndices, MAX_SKETCH_CONSTRAINTS, type SketchConstraint } from "./sketchConstraints";

describe("validateSketchConstraints", () => {
  it("keeps well-formed entries of every kind", () => {
    const raw = [
      { kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } },
      { kind: "horizontal", line: { op: 0 } },
      { kind: "vertical", line: { op: 1 } },
      { kind: "horizontalPoints", a: { op: 0, at: "start" }, b: { op: 2, at: "end" } },
      { kind: "verticalPoints", a: { op: 0, at: "start" }, b: { op: 2, at: "end" } },
      { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
      { kind: "distanceY", a: { op: 1, at: "start" }, b: { op: 1, at: "end" }, value: -6 },
      { kind: "distance", a: { op: 0, at: "start" }, b: { op: 1, at: "start" }, value: 3.5 },
      { kind: "equalLength", a: { op: 0 }, b: { op: 2 } },
      { kind: "parallel", a: { op: 0 }, b: { op: 2 } },
      { kind: "perpendicular", a: { op: 0 }, b: { op: 3 } },
      { kind: "angle", a: { op: 0 }, b: { op: 2 }, value: 45 },
      { kind: "pointOnLine", point: { op: 1, at: "position" }, line: { op: 0 } },
      { kind: "radius", entity: { op: 4 }, value: 2.5 },
      { kind: "equalRadius", a: { op: 4 }, b: { op: 5 } },
      { kind: "tangent", a: { op: 0 }, b: { op: 4 } },
      { kind: "pointOnCircle", point: { op: 1, at: "position" }, curve: { op: 4 } },
      { kind: "pointLineDistance", point: { op: 1, at: "position" }, line: { op: 0 }, value: 4 },
      { kind: "symmetric", a: { op: 2, at: "position" }, b: { op: 6, at: "position" }, line: { op: 0 } },
      { kind: "diameter", entity: { op: 7 }, value: 12, expr: "D1" },
      { kind: "pointSymmetric", a: { op: 2, at: "position" }, b: { op: 6, at: "position" }, about: { op: 1, at: "position" } },
      { kind: "pointOnPerpBisector", point: { op: 1, at: "position" }, line: { op: 0 } },
      { kind: "arcLength", entity: { op: 8 }, value: 10, expr: "L" },
      { kind: "midpoint", point: { op: 1, at: "position" }, line: { op: 0 } },
      { kind: "collinear", point: { op: 2, at: "position" }, a: { op: 0, at: "start" }, b: { op: 0, at: "end" } },
      { kind: "concentric", a: { op: 4 }, b: { op: 5 } },
      { kind: "fixed", at: { op: 0, at: "position" } },
    ];
    const out = validateSketchConstraints(raw)!;
    expect(out).toHaveLength(27);
    expect(out[0]).toEqual({ kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } });
    expect(out[7]).toEqual({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 1, at: "start" }, value: 3.5 });
  });

  it("drops malformed entries individually, never the whole list", () => {
    const raw = [
      { kind: "midpoint", point: { op: 0, at: "middle" }, line: { op: 0 } },
      { kind: "collinear", point: { op: 0, at: "start" }, a: { op: 1, at: "start" }, b: { op: 2, at: "nope" } },
      { kind: "concentric", a: { op: 0 }, b: { op: -1 } },
      { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "10" },
      { kind: "coincident", a: { op: -1, at: "end" }, b: { op: 1, at: "start" } },
      { kind: "coincident", a: { op: 0, at: "middle" }, b: { op: 1, at: "start" } },
      { kind: "radius", entity: { op: 0 }, value: 0 },
      { kind: "pointOnCircle", point: { op: 0, at: "middle" }, curve: { op: 1 } },
      "nope",
      null,
      { kind: "fixed", at: { op: 2, at: "start" } },
    ];
    expect(validateSketchConstraints(raw)).toEqual([{ kind: "fixed", at: { op: 2, at: "start" } }]);
  });

  it("returns undefined for absent/empty/all-malformed (byte-stable sidecars)", () => {
    expect(validateSketchConstraints(undefined)).toBeUndefined();
    expect(validateSketchConstraints([])).toBeUndefined();
    expect(validateSketchConstraints([{ kind: "bogus" }])).toBeUndefined();
    expect(validateSketchConstraints("x")).toBeUndefined();
  });

  it("caps at MAX_SKETCH_CONSTRAINTS", () => {
    const raw = Array.from({ length: MAX_SKETCH_CONSTRAINTS + 50 }, () => ({ kind: "fixed", at: { op: 0, at: "start" } }));
    expect(validateSketchConstraints(raw)).toHaveLength(MAX_SKETCH_CONSTRAINTS);
  });
});

describe("remapSketchConstraints", () => {
  const list: SketchConstraint[] = [
    { kind: "symmetric", a: { op: 1, at: "start" }, b: { op: 2, at: "end" }, line: { op: 3 } },
    { kind: "pointSymmetric", a: { op: 2, at: "start" }, b: { op: 2, at: "end" }, about: { op: 1, at: "position" } },
    { kind: "diameter", entity: { op: 3 }, value: 2, expr: "D" },
    { kind: "fixed", at: { op: 0, at: "position" } },
  ];

  it("rewrites every reference, whatever the constraint calls it", () => {
    expect(remapSketchConstraints(list, [3, 0, 1, 2])).toEqual([
      { kind: "symmetric", a: { op: 0, at: "start" }, b: { op: 1, at: "end" }, line: { op: 2 } },
      { kind: "pointSymmetric", a: { op: 1, at: "start" }, b: { op: 1, at: "end" }, about: { op: 0, at: "position" } },
      { kind: "diameter", entity: { op: 2 }, value: 2, expr: "D" },
      { kind: "fixed", at: { op: 3, at: "position" } },
    ]);
  });

  it("drops a constraint with any op it used, and keeps the given list as it was", () => {
    const before = JSON.stringify(list);
    expect(remapSketchConstraints(list, indicesWithout(4, 1))).toEqual([
      { kind: "diameter", entity: { op: 2 }, value: 2, expr: "D" },
      { kind: "fixed", at: { op: 0, at: "position" } },
    ]);
    expect(remapSketchConstraints(list, sameIndices(1))).toEqual([{ kind: "fixed", at: { op: 0, at: "position" } }]);
    expect(remapSketchConstraints(list, sameIndices(4))).toEqual(list);
    expect(JSON.stringify(list)).toBe(before);
  });
});

describe("describeSketchConstraint", () => {
  it("names each kind", () => {
    expect(describeSketchConstraint({ kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } })).toBe("coincident op0.end = op1.start");
    expect(describeSketchConstraint({ kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 })).toBe("Δx op0.start→op0.end = 10");
    expect(describeSketchConstraint({ kind: "fixed", at: { op: 3, at: "position" } })).toBe("fixed op3.position");
    expect(describeSketchConstraint({ kind: "equalLength", a: { op: 0 }, b: { op: 2 } })).toBe("length op0 = op2");
    expect(describeSketchConstraint({ kind: "parallel", a: { op: 0 }, b: { op: 2 } })).toBe("parallel op0 ∥ op2");
    expect(describeSketchConstraint({ kind: "perpendicular", a: { op: 0 }, b: { op: 2 } })).toBe("perpendicular op0 ⊥ op2");
    expect(describeSketchConstraint({ kind: "angle", a: { op: 0 }, b: { op: 2 }, value: 45 })).toBe("angle op0–op2 = 45°");
    expect(describeSketchConstraint({ kind: "pointOnLine", point: { op: 1, at: "position" }, line: { op: 0 } })).toBe("point op1.position on op0");
    expect(describeSketchConstraint({ kind: "radius", entity: { op: 4 }, value: 2.5 })).toBe("radius op4 = 2.5");
    expect(describeSketchConstraint({ kind: "equalRadius", a: { op: 4 }, b: { op: 5 } })).toBe("radius op4 = op5");
    expect(describeSketchConstraint({ kind: "tangent", a: { op: 0 }, b: { op: 4 } })).toBe("tangent op0–op4");
    expect(describeSketchConstraint({ kind: "pointOnCircle", point: { op: 1, at: "position" }, curve: { op: 4 } })).toBe("point op1.position on circle op4");
    expect(describeSketchConstraint({ kind: "pointLineDistance", point: { op: 1, at: "position" }, line: { op: 0 }, value: 4 })).toBe("dist op1.position–op0 = 4");
    expect(describeSketchConstraint({ kind: "symmetric", a: { op: 2, at: "position" }, b: { op: 6, at: "position" }, line: { op: 0 } })).toBe("symmetric op2.position = op6.position about op0");
    expect(describeSketchConstraint({ kind: "diameter", entity: { op: 7 }, value: 12, expr: "D1" })).toBe("diameter op7 = D1 (12)");
    expect(describeSketchConstraint({ kind: "pointSymmetric", a: { op: 2, at: "position" }, b: { op: 6, at: "position" }, about: { op: 1, at: "position" } })).toBe("symmetric op2.position = op6.position about point op1.position");
    expect(describeSketchConstraint({ kind: "pointOnPerpBisector", point: { op: 1, at: "position" }, line: { op: 0 } })).toBe("point op1.position on perpendicular bisector of op0");
    expect(describeSketchConstraint({ kind: "arcLength", entity: { op: 8 }, value: 10, expr: "L" })).toBe("arc length op8 = L (10)");
    expect(describeSketchConstraint({ kind: "midpoint", point: { op: 1, at: "position" }, line: { op: 0 } })).toBe("midpoint op1.position of op0");
    expect(describeSketchConstraint({ kind: "collinear", point: { op: 2, at: "position" }, a: { op: 0, at: "start" }, b: { op: 0, at: "end" } })).toBe("collinear op2.position on op0.start–op0.end");
    expect(describeSketchConstraint({ kind: "concentric", a: { op: 4 }, b: { op: 5 } })).toBe("concentric op4 = op5");
  });

  it("validates pointOnEllipse, focus slots and dimension exprs; describes expression-bound dims", () => {
    const out = validateSketchConstraints([
      { kind: "pointOnEllipse", point: { op: 2, at: "position" }, curve: { op: 0 } },
      { kind: "fixed", at: { op: 0, at: "focus" } },
      { kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10, expr: "D1" },
      { kind: "radius", entity: { op: 0 }, value: 5, expr: "R" },
      { kind: "pointOnEllipse", point: { op: 0, at: "nope" }, curve: { op: 0 } },
    ])!;
    expect(out).toHaveLength(4);
    expect(out[2]).toEqual({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10, expr: "D1" });
    expect(describeSketchConstraint({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10, expr: "D1" })).toBe("dist op0.start–op0.end = D1 (10)");
    expect(describeSketchConstraint({ kind: "radius", entity: { op: 0 }, value: 5, expr: "R" })).toBe("radius op0 = R (5)");
    expect(describeSketchConstraint({ kind: "pointOnEllipse", point: { op: 2, at: "position" }, curve: { op: 0 } })).toBe("point op2.position on ellipse op0");
  });

  it("drops a malformed angle or pointOnLine individually", () => {
    const out = validateSketchConstraints([
      { kind: "angle", a: { op: 0 }, b: { op: 1 }, value: "45" },
      { kind: "pointOnLine", point: { op: 0, at: "middle" }, line: { op: 1 } },
      { kind: "radius", entity: { op: 0 }, value: -1 },
      { kind: "pointLineDistance", point: { op: 0, at: "position" }, line: { op: 1 }, value: "4" },
      { kind: "symmetric", a: { op: 0, at: "position" }, b: { op: 1, at: "position" }, line: { op: -1 } },
      { kind: "diameter", entity: { op: 0 }, value: 0 },
      { kind: "pointSymmetric", a: { op: 0, at: "position" }, b: { op: 1, at: "position" }, about: { op: 2, at: "middle" } },
      { kind: "pointOnPerpBisector", point: { op: 0, at: "middle" }, line: { op: 1 } },
      { kind: "arcLength", entity: { op: 0 }, value: 0 },
      { kind: "parallel", a: { op: 0 }, b: { op: 1 } },
    ]);
    expect(out).toEqual([{ kind: "parallel", a: { op: 0 }, b: { op: 1 } }]);
  });
});
