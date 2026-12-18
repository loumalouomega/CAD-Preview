import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { axisParamForRay, snapHandleLength, formatHandleValue, formatHandleBox, inspectNumericField } from "./handleDrag";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe("axisParamForRay", () => {
  const anchor = V(0, 0, 0);
  const axis = V(0, 0, 1);

  it("returns the exact parameter for a ray through a point on the axis", () => {
    // Ray from (5, 5, 25) toward the axis point (0, 0, 25): t = 25 exactly.
    expect(axisParamForRay(V(5, 5, 25), V(-5, -5, 0), anchor, axis)).toBeCloseTo(25, 9);
    // Ray aimed at (0,0,-7) from off-axis: t = -7.
    expect(axisParamForRay(V(3, 0, -7), V(-3, 4, 0), anchor, axis)).toBeCloseTo(-7, 9);
  });

  it("is invariant to perpendicular distance and to axis scale", () => {
    const t1 = axisParamForRay(V(100, 50, 12), V(-100, -50, 0), anchor, axis);
    const t2 = axisParamForRay(V(100, 50, 12), V(-100, -50, 0), anchor, V(0, 0, 40));
    expect(t1).toBeCloseTo(12, 9);
    expect(t2).toBeCloseTo(12, 9);
  });

  it("handles a diagonal axis and a translated anchor", () => {
    const a = V(10, 0, 0);
    const axisD = V(1, 1, 0);
    // Point on axis at t=8: (10+8/√2, 8/√2, 0). Ray from above it downward in z.
    const p = a.clone().addScaledVector(axisD.clone().normalize(), 8);
    expect(axisParamForRay(V(p.x, p.y, 30), V(0, 0, -1), a, axisD)).toBeCloseTo(8, 9);
  });

  it("returns null for a ray parallel to the axis", () => {
    expect(axisParamForRay(V(5, 5, 0), V(0, 0, 3), anchor, axis)).toBeNull();
    expect(axisParamForRay(V(0, 0, 0), V(0, 0, 0), anchor, axis)).toBeNull();
  });
});

describe("snapHandleLength", () => {
  it("snaps to the step, ties toward +inf", () => {
    expect(snapHandleLength(12.4, 1)).toBe(12);
    expect(snapHandleLength(12.5, 1)).toBe(13);
    expect(snapHandleLength(-2.5, 1)).toBe(-2);
    expect(snapHandleLength(7.3, 2.5)).toBe(7.5);
  });

  it("passes through when there is no step or the value is not finite", () => {
    expect(snapHandleLength(12.345, 0)).toBe(12.345);
    expect(snapHandleLength(12.345, -1)).toBe(12.345);
    expect(snapHandleLength(NaN, 1)).toBeNaN();
  });
});

describe("formatHandleValue", () => {
  it("trims float tails", () => {
    expect(formatHandleValue(12.0000001)).toBe("12");
    expect(formatHandleValue(12.34567)).toBe("12.346");
    expect(formatHandleValue(-4)).toBe("-4");
    expect(formatHandleValue(Infinity)).toBe("—");
  });
});

describe("inspectNumericField", () => {
  const vars = { depth: 12, width: 4 };
  it("classifies literals, including decimal comma normalization", () => {
    expect(inspectNumericField("10", vars)).toEqual({ rawText: "10", value: 10, kind: "literal" });
    expect(inspectNumericField("1,5", vars)).toEqual({ rawText: "1,5", value: 1.5, kind: "literal" });
    expect(inspectNumericField("", vars)).toEqual({ rawText: "", value: null, kind: "literal" });
  });
  it("recognizes a single variable reference as variable-bound", () => {
    expect(inspectNumericField("depth", vars)).toEqual({
      rawText: "depth", value: 12, kind: "variable", variable: "depth", expression: "depth",
    });
    // Whitespace is trimmed for the rawText snapshot and classification.
    expect(inspectNumericField("  depth ", vars).variable).toBe("depth");
  });
  it("keeps compound expressions as expression-bound and reports invalid ones with a null value", () => {
    expect(inspectNumericField("2*depth", vars)).toMatchObject({
      value: 24, kind: "expression", expression: "2*depth",
    });
    expect(inspectNumericField("unknownVar", vars)).toMatchObject({ value: null, kind: "expression" });
    expect(inspectNumericField("1,5+2", vars)).toMatchObject({ value: null, kind: "expression" });
  });
});

describe("formatHandleBox", () => {
  it("shows label, value, unit and a pending binding proposal", () => {
    expect(formatHandleBox("Depth", 12.5, "mm")).toBe("Depth 12.5 mm");
    expect(formatHandleBox("Depth", 12, "mm", { rawText: "d", kind: "variable" })).toBe("Depth 12 mm (d → apply to confirm)");
    expect(formatHandleBox("", 3, "")).toBe("3");
  });
});
