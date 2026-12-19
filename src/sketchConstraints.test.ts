import { describe, it, expect } from "vitest";
import { validateSketchConstraints, describeSketchConstraint, MAX_SKETCH_CONSTRAINTS } from "./sketchConstraints";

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
      { kind: "fixed", at: { op: 0, at: "position" } },
    ];
    const out = validateSketchConstraints(raw)!;
    expect(out).toHaveLength(14);
    expect(out[0]).toEqual({ kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } });
    expect(out[7]).toEqual({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 1, at: "start" }, value: 3.5 });
  });

  it("drops malformed entries individually, never the whole list", () => {
    const raw = [
      { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "10" },
      { kind: "coincident", a: { op: -1, at: "end" }, b: { op: 1, at: "start" } },
      { kind: "coincident", a: { op: 0, at: "middle" }, b: { op: 1, at: "start" } },
      { kind: "tangent", a: { op: 0 }, b: { op: 1 } },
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
  });

  it("drops a malformed angle or pointOnLine individually", () => {
    const out = validateSketchConstraints([
      { kind: "angle", a: { op: 0 }, b: { op: 1 }, value: "45" },
      { kind: "pointOnLine", point: { op: 0, at: "middle" }, line: { op: 1 } },
      { kind: "parallel", a: { op: 0 }, b: { op: 1 } },
    ]);
    expect(out).toEqual([{ kind: "parallel", a: { op: 0 }, b: { op: 1 } }]);
  });
});
