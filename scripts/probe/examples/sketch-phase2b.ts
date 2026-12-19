/** Constrained 2D sketches — Phase 2 arc/circle/tangent/radius/drag slice.
 * Run: npm run probe -- scripts/probe/examples/sketch-phase2b.ts --run */
import { solveSketch } from "../../../src/sketchSolver";
import type { EditOp } from "../../../src/editOps";
import type { SketchConstraint } from "../../../src/sketchConstraints";

console.log = console.error.bind(console);
const show = (label: string, r: Awaited<ReturnType<typeof solveSketch>>) =>
  console.error(label, JSON.stringify({ supported: r.supported, reason: r.reason, report: r.report, skipped: r.skipped, ops: r.ops }, null, 1));

async function main(): Promise<void> {
  // 1) Line tangent to a circle, radius constrained, center x anchored.
  const circleOps: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
    { op: "addCircleProfile", center: [4, 7, 0], normal: [0, 0, 1], radius: 1.5 },
  ];
  const circleCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "fixed", at: { op: 0, at: "end" } },
    { kind: "verticalPoints", a: { op: 0, at: "start" }, b: { op: 1, at: "center" } },
    { kind: "radius", entity: { op: 1 }, value: 3 },
    { kind: "tangent", a: { op: 0 }, b: { op: 1 } },
  ];
  show("lineTangentCircle", await solveSketch({ ops: circleOps, constraints: circleCons }));

  // 2) Arc radius + tangent to a horizontal line; center x anchored.
  const arcOps: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
    { op: "addArc", center: [5, 6, 0], normal: [0, 0, 1], radius: 1.2, startAngleDeg: 200, endAngleDeg: 340 },
  ];
  const arcCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "fixed", at: { op: 0, at: "end" } },
    { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 1, at: "center" }, value: 5 },
    { kind: "radius", entity: { op: 1 }, value: 2.5 },
    { kind: "tangent", a: { op: 0 }, b: { op: 1 } },
  ];
  show("lineTangentArc", await solveSketch({ ops: arcOps, constraints: arcCons }));

  // 3) Two circle profiles equal radius, fixed centers.
  const eqOps: EditOp[] = [
    { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 2 },
    { op: "addCircleProfile", center: [10, 0, 0], normal: [0, 0, 1], radius: 5 },
  ];
  const eqCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "center" } },
    { kind: "fixed", at: { op: 1, at: "center" } },
    { kind: "radius", entity: { op: 0 }, value: 3 },
    { kind: "equalRadius", a: { op: 0 }, b: { op: 1 } },
  ];
  show("equalRadius", await solveSketch({ ops: eqOps, constraints: eqCons }));

  // 4) Point on a circle + equal radius circle/arc.
  const pointOps: EditOp[] = [
    { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 2 },
    { op: "addPoint", position: [0, 5, 0] },
    { op: "addArc", center: [10, 0, 0], normal: [0, 0, 1], radius: 4, startAngleDeg: 0, endAngleDeg: 90 },
  ];
  const pointCons2: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "center" } },
    { kind: "radius", entity: { op: 0 }, value: 5 },
    { kind: "pointOnCircle", point: { op: 1, at: "position" }, curve: { op: 0 } },
    { kind: "equalRadius", a: { op: 0 }, b: { op: 2 } },
    { kind: "fixed", at: { op: 1, at: "position" } },
    { kind: "fixed", at: { op: 2, at: "center" } },
  ];
  show("pointOnCircleEqualArc", await solveSketch({ ops: pointOps, constraints: pointCons2 }));

  // 5) Drag an under-constrained line endpoint: horizontal + fixed start, drag end to [10, 2].
  const dragOps: EditOp[] = [{ op: "addLine", start: [0, 0, 0], end: [5, 1, 0] }];
  const dragCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "horizontal", line: { op: 0 } },
  ];
  show("dragEnd", await solveSketch({
    ops: dragOps,
    constraints: dragCons,
    drag: { at: { op: 0, at: "end" }, target: [10, 0, 0] },
  }));
  show("dragConflict", await solveSketch({
    ops: dragOps,
    constraints: dragCons,
    drag: { at: { op: 0, at: "end" }, target: [10, 2, 0] },
  }));

  // 6) Drag an arc endpoint: fixes the start endpoint target and lets arc_rules move the angle/radius.
  show("dragArcStart", await solveSketch({
    ops: [
      { op: "addArc", center: [0, 0, 0], normal: [0, 0, 1], radius: 5, startAngleDeg: 0, endAngleDeg: 90 },
    ],
    constraints: [
      { kind: "fixed", at: { op: 0, at: "center" } },
      { kind: "radius", entity: { op: 0 }, value: 5 },
    ],
    drag: { at: { op: 0, at: "start" }, target: [3, 4, 0] },
  }));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
