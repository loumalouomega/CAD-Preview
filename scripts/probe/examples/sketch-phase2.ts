/** Constrained 2D sketches — Phase 2 slice: parallel/perpendicular/angle/pointOnLine and
 * plane-local (tilted) solving. Run: npm run probe -- scripts/probe/examples/sketch-phase2.ts --run */
import { solveSketch } from "../../../src/sketchSolver";
import type { EditOp } from "../../../src/editOps";
import type { SketchConstraint } from "../../../src/sketchConstraints";

console.log = console.error.bind(console);
const show = (label: string, r: Awaited<ReturnType<typeof solveSketch>>) =>
  console.error(label, JSON.stringify({ supported: r.supported, reason: r.reason, report: r.report, skipped: r.skipped, ops: r.ops }, null, 1));

async function main(): Promise<void> {
  // 1) Parallel + perpendicular + pointOnLine: L-shape with a line parallel to the horizontal arm.
  const ops: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0.2, 0] },
    { op: "addLine", start: [10, 0.2, 0], end: [9.8, 8, 0] },
    { op: "addLine", start: [2, 1, 0], end: [8, 1.4, 0] },
    { op: "addPoint", position: [5, 2, 0] },
  ];
  const cons: SketchConstraint[] = [
    { kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } },
    { kind: "horizontal", line: { op: 0 } },
    { kind: "vertical", line: { op: 1 } },
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
    { kind: "distanceY", a: { op: 1, at: "start" }, b: { op: 1, at: "end" }, value: 8 },
    { kind: "parallel", a: { op: 2 }, b: { op: 0 } },
    { kind: "distance", a: { op: 2, at: "start" }, b: { op: 2, at: "end" }, value: 6 },
    { kind: "pointOnLine", point: { op: 3, at: "position" }, line: { op: 2 } },
    { kind: "distance", a: { op: 2, at: "start" }, b: { op: 3, at: "position" }, value: 2 },
  ];
  show("parallelPointOnLine", await solveSketch({ ops, constraints: cons }));

  // 2) Angle: line1 at 45° from a horizontal line0, length 5 from the shared fixed origin.
  const opsAng: EditOp[] = [
    { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
    { op: "addLine", start: [0, 0, 0], end: [5, 2, 0] },
  ];
  const consAng: SketchConstraint[] = [
    { kind: "horizontal", line: { op: 0 } },
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "distance", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
    { kind: "coincident", a: { op: 1, at: "start" }, b: { op: 0, at: "start" } },
    { kind: "angle", a: { op: 0 }, b: { op: 1 }, value: 45 },
    { kind: "distance", a: { op: 1, at: "start" }, b: { op: 1, at: "end" }, value: 5 },
  ];
  show("angle45", await solveSketch({ ops: opsAng, constraints: consAng }));

  // 3) Tilted plane z = x (normal [-1,0,1]/sqrt2): local u runs along (1,0,1)/sqrt2, v is +Y.
  const s = Math.SQRT1_2;
  const P = (u: number, v: number, n = 0): [number, number, number] => [u * s + n * -s, v, u * s + n * s];
  const opsPlane: EditOp[] = [
    { op: "addLine", start: P(0.3, 0.2), end: P(10.1, -0.2) },
    { op: "addLine", start: P(10.1, -0.2), end: P(9.8, 6.1) },
    { op: "addLine", start: P(9.8, 6.1), end: P(-0.2, 5.8) },
    { op: "addLine", start: P(-0.2, 5.8), end: P(0.3, 0.2) },
  ];
  const consPlane: SketchConstraint[] = [
    { kind: "coincident", a: { op: 0, at: "end" }, b: { op: 1, at: "start" } },
    { kind: "coincident", a: { op: 1, at: "end" }, b: { op: 2, at: "start" } },
    { kind: "coincident", a: { op: 2, at: "end" }, b: { op: 3, at: "start" } },
    { kind: "coincident", a: { op: 3, at: "end" }, b: { op: 0, at: "start" } },
    { kind: "horizontal", line: { op: 0 } },
    { kind: "horizontal", line: { op: 2 } },
    { kind: "vertical", line: { op: 1 } },
    { kind: "vertical", line: { op: 3 } },
    { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
    { kind: "distanceY", a: { op: 1, at: "start" }, b: { op: 1, at: "end" }, value: 6 },
    { kind: "fixed", at: { op: 0, at: "start" } },
  ];
  show("tiltedPlane", await solveSketch({ ops: opsPlane, constraints: consPlane }));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
