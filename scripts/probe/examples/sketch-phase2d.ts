/** Constrained 2D sketches — Phase 2 remaining constraints + click-to-place/pattern check.
 * Run: npm run probe -- scripts/probe/examples/sketch-phase2d.ts --run */
import { solveSketch } from "../../../src/sketchSolver";
import type { EditOp } from "../../../src/editOps";
import type { SketchConstraint } from "../../../src/sketchConstraints";
import { createSketchEntities } from "../../../src/sketchCreate";

console.log = console.error.bind(console);

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${message}`);
  console.error(`PASS: ${message}`);
}

async function main(): Promise<void> {
  // midpoint: op1 is the midpoint of op0's endpoints (fixed at (0,0)-(10,0)).
  const midpointOps: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
    { op: "addPoint", position: [5, 2, 0] },
  ];
  const midpointCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "fixed", at: { op: 0, at: "end" } },
    { kind: "midpoint", point: { op: 1, at: "position" }, line: { op: 0 } },
  ];
  const mid = await solveSketch({ ops: midpointOps, constraints: midpointCons });
  assert(mid.supported && mid.report.conflicts.length === 0 && mid.skipped.length === 0, "midpoint solves cleanly");
  const midPos = (mid.ops[1] as { position: number[] }).position;
  assert(Math.abs(midPos[0] - 5) < 1e-6 && Math.abs(midPos[1]) < 1e-6 && Math.abs(midPos[2]) < 1e-6, `midpoint lands at [5,0,0] (got ${JSON.stringify(midPos)})`);

  // collinear: op1 lies on the infinite line through op0's endpoints.
  const collinearOps: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
    { op: "addPoint", position: [7, 3, 0] },
  ];
  const collinearCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "fixed", at: { op: 0, at: "end" } },
    { kind: "collinear", point: { op: 1, at: "position" }, a: { op: 0, at: "start" }, b: { op: 0, at: "end" } },
  ];
  const col = await solveSketch({ ops: collinearOps, constraints: collinearCons });
  assert(col.supported && col.report.conflicts.length === 0 && col.skipped.length === 0, "collinear solves cleanly");
  const colPos = (col.ops[1] as { position: number[] }).position;
  assert(Math.abs(colPos[1]) < 1e-6 && Math.abs(colPos[2]) < 1e-6, `collinear puts the point on y=0 (got ${JSON.stringify(colPos)})`);

  // concentric: two circles share a centre; the first centre is fixed at the origin.
  const concentricOps: EditOp[] = [
    { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 4 },
    { op: "addCircleProfile", center: [3, 1, 0], normal: [0, 0, 1], radius: 2 },
  ];
  const concentricCons: SketchConstraint[] = [
    { kind: "fixed", at: { op: 0, at: "center" } },
    { kind: "concentric", a: { op: 0 }, b: { op: 1 } },
  ];
  const con = await solveSketch({ ops: concentricOps, constraints: concentricCons });
  assert(con.supported && con.report.conflicts.length === 0 && con.skipped.length === 0, "concentric solves cleanly");
  const conCenter = (con.ops[1] as { center: number[] }).center;
  assert(Math.abs(conCenter[0]) < 1e-6 && Math.abs(conCenter[1]) < 1e-6 && Math.abs(conCenter[2]) < 1e-6, `concentric moves the second centre to the origin (got ${JSON.stringify(conCenter)})`);

  // Click-to-place rectangle synthesis solves cleanly through the same solver.
  const rect = createSketchEntities([], [], {
    tool: "rectangle",
    points: [[0, 0, 0], [6, 4, 0]],
    plane: { origin: [0, 0, 0], normal: [0, 0, 1] },
    tolerance: 0.1,
  });
  assert(rect.ok && rect.ops.length === 4 && rect.constraints.length === 8, `rectangle synthesis emits 4 lines + 8 inferred constraints (got ${rect.ops.length}/${rect.constraints.length})`);
  const rectSolved = await solveSketch({ ops: rect.ops, constraints: rect.constraints });
  assert(rectSolved.supported && rectSolved.report.conflicts.length === 0 && rectSolved.skipped.length === 0, "rectangle inferred constraints solve cleanly");

  // Viewer drag path: one dragged corner follows its target while constraints keep the rectangle closed.
  const drag = await solveSketch({
    ops: rect.ops,
    constraints: rect.constraints,
    drag: { at: { op: 2, at: "end" }, target: [7, 5, 0] },
  });
  assert(drag.supported && drag.report.conflicts.length === 0, "dragging a rectangle corner solves cleanly");
  const draggedEnd = (drag.ops[2] as { end: number[] }).end;
  assert(Math.hypot(draggedEnd[0] - 7, draggedEnd[1] - 5) < 1e-5, `dragged corner approaches the target (got ${JSON.stringify(draggedEnd)})`);
  process.exit(0);
}

main().catch((e) => {
  console.error("FAIL", e?.stack ?? e);
  process.exit(1);
});
