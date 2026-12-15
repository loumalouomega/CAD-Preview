/** Roadmap 6.4 Phase 1: live solveSketch check (rectangle fully constrained +
 *  over-constrained conflict). Run: npm run probe -- scripts/probe/examples/sketch-solve64.ts --run */
import { solveSketch } from "../../../src/sketchSolver";
import type { EditOp } from "../../../src/editOps";
import type { SketchConstraint } from "../../../src/sketchConstraints";

const ops: EditOp[] = [
  { op: "addLine", start: [0.4, 0.3, 0], end: [10.2, -0.2, 0] },
  { op: "addLine", start: [10.2, -0.2, 0], end: [9.8, 6.1, 0] },
  { op: "addLine", start: [9.8, 6.1, 0], end: [-0.3, 5.8, 0] },
  { op: "addLine", start: [-0.3, 5.8, 0], end: [0.4, 0.3, 0] },
];
// Shared-corner rectangle: coincident joins + H/V + 10 x 6 dims + fixed origin corner.
const cons: SketchConstraint[] = [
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

async function main(): Promise<void> {
const r1 = await solveSketch({ ops, constraints: cons });
console.error("RECT", JSON.stringify({ supported: r1.supported, report: r1.report, skipped: r1.skipped }));
console.error("RECT-OP0", JSON.stringify((r1.ops[0] as { start: unknown; end: unknown })));
console.error("RECT-OP2", JSON.stringify((r1.ops[2] as { start: unknown; end: unknown })));

const consBad: SketchConstraint[] = [
  ...cons.slice(0, 8),
  { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
  { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 12 },
  { kind: "fixed", at: { op: 0, at: "start" } },
];
const r2 = await solveSketch({ ops, constraints: consBad });
console.error("CONFLICT", JSON.stringify({ supported: r2.supported, report: r2.report, skipped: r2.skipped }));
console.error("CONFLICT-OP0", JSON.stringify((r2.ops[0] as { start: unknown; end: unknown })));
}
main().then(() => process.exit(0), (e) => { console.error("FAIL", String(e)); process.exit(1); });
