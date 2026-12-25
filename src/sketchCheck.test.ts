import { describe, expect, it } from "vitest";
import { checkSketch } from "./sketchCheck";
import type { EditOp, Vec3 } from "./editOps";

const line = (start: Vec3, end: Vec3): EditOp => ({ op: "addLine", start, end });
// A 10 x 5 outline with a 0.01 mm gap at the origin.
const outline = [line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [10, 5, 0]), line([10, 5, 0], [0, 5, 0]), line([0, 5, 0], [0, 0.01, 0])];

describe("checkSketch", () => {
  it("reports exactly the gap, with the constraint that closes it", () => {
    const { findings } = checkSketch(outline, [], 0.05);
    const gaps = findings.filter((f) => f.kind === "gap");
    expect(gaps).toHaveLength(1);
    expect(gaps[0].suggestion).toEqual({ kind: "coincident", a: { op: 0, at: "start" }, b: { op: 3, at: "end" } });
    expect(gaps[0].deviation).toBeCloseTo(0.01, 9);
    expect(checkSketch(outline, [gaps[0].suggestion!], 0.05).findings.filter((f) => f.kind === "gap")).toEqual([]);
  });

  it("finds near-axis lines, near-equal sizes and degenerate curves", () => {
    const { findings } = checkSketch(
      [line([0, 0, 0], [10, 0.02, 0]), line([0, 3, 0], [0.01, 8, 0]), line([20, 0, 0], [20.001, 0, 0]),
        { op: "addCircleProfile", center: [30, 0, 0], normal: [0, 0, 1], radius: 2 }, { op: "addCircleProfile", center: [40, 0, 0], normal: [0, 0, 1], radius: 2.01 }],
      [], 0.05
    );
    expect(findings.map((f) => f.kind).sort()).toEqual(["degenerate", "equalRadius", "nearHorizontal", "nearVertical"]);
  });

  it("says nothing about an exact sketch, and skips axis checks off a plane", () => {
    expect(checkSketch([line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [10, 5, 0])], [], 0.05).findings).toEqual([]);
    const bent = checkSketch([line([0, 0, 0], [1, 0, 0]), line([0, 1, 0], [0, 2, 5]), line([3, 3, 1], [4, 9, 7])], [], 0.05);
    expect(bent.warnings[0]).toMatch("Axis checks skipped");
  });
});
