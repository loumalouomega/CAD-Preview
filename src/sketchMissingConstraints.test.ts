import { describe, expect, it } from "vitest";
import type { EditOp } from "./editOps";
import type { SketchConstraint } from "./sketchConstraints";
import { analyzeMissingSketchConstraints } from "./sketchMissingConstraints";

describe("analyzeMissingSketchConstraints (roadmap 2.8)", () => {
  it("reports a 0.01 mm gap as a coincident suggestion", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
      { op: "addLine", start: [10.01, 0, 0], end: [10.01, 10, 0] },
    ];
    const report = analyzeMissingSketchConstraints(ops, [], { tolerance: 0.05 });
    const coinc = report.suggestions.filter((s) => s.kind === "coincident");
    expect(coinc).toHaveLength(1);
    expect(coinc[0].measure).toBeCloseTo(0.01, 6);
    expect(coinc[0].constraint).toEqual({
      kind: "coincident",
      a: { op: 0, at: "end" },
      b: { op: 1, at: "start" },
    });
    expect(coinc[0].wouldConflict).toBe(false);
  });

  it("reports nearly horizontal and vertical lines and flags conflicts", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [100, 0.5, 0] }, // ~0.286 deg
      { op: "addLine", start: [0, 0, 0], end: [0.5, 100, 0] }, // ~0.286 deg from vertical
    ];
    const existing: SketchConstraint[] = [{ kind: "vertical", line: { op: 0 } }];
    const report = analyzeMissingSketchConstraints(ops, existing, { angleToleranceDeg: 1 });
    const h = report.suggestions.find((s) => s.kind === "horizontal");
    const v = report.suggestions.find((s) => s.kind === "vertical");
    expect(h?.ops).toEqual([0]);
    expect(h?.wouldConflict).toBe(true);
    expect(h?.conflictReason).toMatch(/already constrained vertical/i);
    expect(v?.ops).toEqual([1]);
    expect(v?.wouldConflict).toBe(false);
  });

  it("reports nearly equal line lengths and circle radii", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
      { op: "addLine", start: [0, 5, 0], end: [10.02, 5, 0] },
      { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 5 },
      { op: "addCircleProfile", center: [20, 0, 0], normal: [0, 0, 1], radius: 5.01 },
    ];
    const report = analyzeMissingSketchConstraints(ops, [], { tolerance: 0.05 });
    expect(report.counts.equalLength).toBe(1);
    expect(report.counts.equalRadius).toBe(1);
  });

  it("reports zero-length / degenerate curves without proposing a constraint", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [1, 2, 0], end: [1.001, 2, 0] },
      { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 0.001 },
    ];
    const report = analyzeMissingSketchConstraints(ops, [], { tolerance: 0.05 });
    expect(report.counts.degenerate).toBe(2);
    for (const s of report.suggestions.filter((x) => x.kind === "degenerate")) {
      expect(s.constraint).toBeUndefined();
    }
  });

  it("flags coincident suggestion that contradicts an existing distance constraint", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
      { op: "addLine", start: [10.01, 0, 0], end: [20, 0, 0] },
    ];
    const existing: SketchConstraint[] = [
      { kind: "distance", a: { op: 0, at: "end" }, b: { op: 1, at: "start" }, value: 2 },
    ];
    const report = analyzeMissingSketchConstraints(ops, existing, { tolerance: 0.05 });
    const coinc = report.suggestions.find((s) => s.kind === "coincident");
    expect(coinc?.wouldConflict).toBe(true);
    expect(coinc?.conflictReason).toMatch(/2 mm/);
  });
});
