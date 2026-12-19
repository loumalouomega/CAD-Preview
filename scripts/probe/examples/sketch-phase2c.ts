/** Constrained 2D sketches — Phase 2 ellipse-arc + variable-driven dimension slice.
 * Run: npm run probe -- scripts/probe/examples/sketch-phase2c.ts --run */
import { solveSketch } from "../../../src/sketchSolver";
import type { EditOp } from "../../../src/editOps";
import type { SketchConstraint } from "../../../src/sketchConstraints";
import { prepareSketchDimension } from "../../../src/sketchDimension";
import { describeSketchConstraint } from "../../../src/sketchConstraints";

console.log = console.error.bind(console);
const show = (label: string, r: Awaited<ReturnType<typeof solveSketch>>) =>
  console.error(label, JSON.stringify({ supported: r.supported, reason: r.reason, report: r.report, skipped: r.skipped, ops: r.ops }, null, 1));

async function main(): Promise<void> {
  // 1) Variable-driven dimension: D1 drives the line's length; changing the value re-solves to 20.
  const lineOps: EditOp[] = [{ op: "addLine", start: [0, 0, 0], end: [5, 1, 0] }];
  const con: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "horizontal", line: { op: 0 } },
    { kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10, expr: "D1" },
  ];
  show("dim10", await solveSketch({ ops: lineOps, constraints: con, values: { D1: 10 } }));
  show("dim20", await solveSketch({ ops: lineOps, constraints: con, values: { D1: 20 } }));

  const prep = prepareSketchDimension({ kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: "2*L", variable: "Len" }, [{ name: "L", expr: "10", value: 10 }]);
  console.error("prepare", JSON.stringify(prep.ok ? { var: prep.variableName, value: prep.numericValue, desc: describeSketchConstraint(prep.constraint) } : prep));

  // 2) Ellipse arc: fixed center, focus, start and end determine the ellipse (a=10,b=5); q is placed on it at x=4.
  const ellipseOps: EditOp[] = [
    { op: "addEllipseArc", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radiusX: 10, radiusY: 5, startAngleDeg: 0, endAngleDeg: 90 },
    { op: "addPoint", position: [3, 1, 0] },
  ];
  const ellipseCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "center" } },
    { kind: "fixed", at: { op: 0, at: "focus" } },
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "fixed", at: { op: 0, at: "end" } },
    { kind: "pointOnEllipse", point: { op: 1, at: "position" }, curve: { op: 0 } },
    { kind: "distanceX", a: { op: 0, at: "center" }, b: { op: 1, at: "position" }, value: 4 },
  ];
  show("ellipsePoint", await solveSketch({ ops: ellipseOps, constraints: ellipseCons }));
  // 3) Swapped radii (radiusY > radiusX): major axis along v; point on ellipse at x=2.
  const swappedOps: EditOp[] = [
    { op: "addEllipseArc", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radiusX: 5, radiusY: 10, startAngleDeg: 0, endAngleDeg: 90 },
    { op: "addPoint", position: [2, 3, 0] },
  ];
  show("ellipseSwapped", await solveSketch({ ops: swappedOps, constraints: ellipseCons }));
  process.exit(0);
}
main().catch((e) => { console.error("FAIL", e?.stack ?? e); process.exit(1); });
