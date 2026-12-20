import { describe, expect, it } from "vitest";
import type { EditOp, Vec3 } from "./editOps";
import {
  collectSketchPoints,
  fromPlaneLocal,
  sketchCurveSegments,
  sketchFrameFromOps,
  sketchPlaneFrame,
  sketchPointPosition,
  toPlaneLocal,
} from "./sketchGeometry";

const close = (a: Vec3, b: Vec3, digits = 8): void => {
  a.forEach((n, i) => expect(n).toBeCloseTo(b[i], digits));
};

describe("sketchPlaneFrame", () => {
  it("keeps world XY for shared-Z planes and canonicalises tilted normals", () => {
    const xy = sketchPlaneFrame([0, 0, 3], [0, 0, 1]);
    expect(xy.mode).toBe("xy");
    expect(xy.u).toEqual([1, 0, 0]);
    expect(xy.v).toEqual([0, 1, 0]);
    const tilted = sketchPlaneFrame([0, 0, 0], [0, 1, 1]);
    expect(tilted.mode).toBe("plane");
    expect(Math.abs(tilted.u[1])).toBeLessThan(1e-9); // U = +X projected onto y+z=0
    expect(Math.abs(tilted.u[2])).toBeLessThan(1e-9);
    expect(tilted.v[2]).toBeGreaterThan(0); // V points toward +Z
    expect(toPlaneLocal(tilted, fromPlaneLocal(tilted, 2, -3))[0]).toBeCloseTo(2, 10);
    expect(toPlaneLocal(tilted, fromPlaneLocal(tilted, 2, -3))[1]).toBeCloseTo(-3, 10);
  });
});

describe("sketchPointPosition / collectSketchPoints", () => {
  it("computes line, point, circle, arc and ellipse point slots", () => {
    const ops: EditOp[] = [
      { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
      { op: "addPoint", position: [1, 2, 0] },
      { op: "addCircleProfile", center: [5, 5, 0], normal: [0, 0, 1], radius: 2 },
      { op: "addArc", center: [0, 0, 0], normal: [0, 0, 1], radius: 4, startAngleDeg: 0, endAngleDeg: 90 },
      { op: "addEllipseArc", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radiusX: 8, radiusY: 4, startAngleDeg: 0, endAngleDeg: 90 },
    ];
    close(sketchPointPosition(ops[0], "end")!, [10, 0, 0]);
    close(sketchPointPosition(ops[2], "center")!, [5, 5, 0]);
    close(sketchPointPosition(ops[3], "start")!, [4, 0, 0]);
    close(sketchPointPosition(ops[3], "end")!, [0, 4, 0]);
    close(sketchPointPosition(ops[4], "start")!, [8, 0, 0]);
    close(sketchPointPosition(ops[4], "end")!, [0, 4, 0]);
    const focus = sketchPointPosition(ops[4], "focus")!;
    expect(Math.hypot(focus[0], focus[1])).toBeCloseTo(Math.sqrt(64 - 16), 8);
    const all = collectSketchPoints(ops);
    expect(all.length).toBe(2 + 1 + 1 + 3 + 4);
    expect(all.some((h) => h.ref.op === 1 && h.ref.at === "position")).toBe(true);
  });
});

describe("sketchCurveSegments", () => {
  const ops: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [5, 0, 0] },
    { op: "addPoint", position: [1, 1, 0] },
    { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 2 },
  ];

  it("tessellates lines/circles and applies a drag override before solving", () => {
    const preview = sketchCurveSegments(ops, { override: { ref: { op: 0, at: "end" }, position: [8, 3, 0] }, onlyOp: 0 });
    expect(preview.segments).toEqual([[[0, 0, 0], [8, 3, 0]]]);
    expect(preview.points).toEqual([[0, 0, 0], [8, 3, 0]]);
    const circle = sketchCurveSegments([ops[2]], { samples: 24 });
    expect(circle.segments.length).toBe(24);
    close(circle.segments[0][0], [2, 0, 0]);
  });

  it("fits a sketch plane from existing ops (shared-Z, tilted triple, circle normal)", () => {
    expect(sketchFrameFromOps([ops[0]]).mode).toBe("xy");
    const tilted: EditOp[] = [
      { op: "addPoint", position: [0, 0, 0] },
      { op: "addPoint", position: [1, 0, 1] },
      { op: "addPoint", position: [0, 1, 1] },
    ];
    const frame = sketchFrameFromOps(tilted);
    expect(frame.mode).toBe("plane");
    expect(Math.abs(frame.v[2])).toBeGreaterThan(0.1);
    const circleOnly: EditOp[] = [{ op: "addCircleProfile", center: [0, 0, 0], normal: [0, 1, 1], radius: 2 }];
    expect(sketchFrameFromOps(circleOnly).mode).toBe("plane");
  });
});
