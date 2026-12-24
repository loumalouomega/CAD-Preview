/** The pipe tee's layout and limits, pure so the refusals are unit-tested. */
import type { Vec3 } from "./editOps";
import type { AddPipeTeeOp } from "./editOps";

export interface PipeTeePlan {
  /** Unit direction of the run, from `start` to `end`. */
  u: Vec3;
  /** Unit direction of the branch, from the run's axis to `branchEnd`. */
  v: Vec3;
  /** Where the branch's axis meets the run's. */
  foot: Vec3;
  runLength: number;
  branchLength: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function distanceToLine(p: Vec3, origin: Vec3, unit: Vec3): number {
  const d = sub(p, origin);
  const along = dot(d, unit);
  return Math.hypot(d[0] - along * unit[0], d[1] - along * unit[1], d[2] - along * unit[2]);
}

/** The layout, or why the tee cannot be built, with the limiting size. */
export function planPipeTee(op: AddPipeTeeOp): PipeTeePlan | string {
  const run = sub(op.end, op.start);
  const runLength = Math.hypot(...run);
  if (!(runLength > 0)) return "the run's two ends are the same point";
  const u: Vec3 = [run[0] / runLength, run[1] / runLength, run[2] / runLength];
  const along = dot(sub(op.branchEnd, op.start), u);
  const foot: Vec3 = [op.start[0] + along * u[0], op.start[1] + along * u[1], op.start[2] + along * u[2]];
  const out = sub(op.branchEnd, foot);
  const branchLength = Math.hypot(...out);
  const round = (n: number) => Number(n.toFixed(4));
  if (!(op.branchRadius < op.radius)) return `the branch is as wide as the main pipe: its radius must be below ${round(op.radius)}`;
  if (!(branchLength > op.radius)) return `the branch does not leave the main pipe: its end must be more than ${round(op.radius)} from the run's axis`;
  const side = Math.min(along, runLength - along) - op.branchRadius;
  if (!(side > 0)) return `the branch is too close to an end of the run: its axis must be more than ${round(op.branchRadius)} from both ends`;
  const space = Math.min(side, branchLength - op.radius);
  if (op.junction !== "sharp" && !((op.junctionSize ?? 0) < space)) return `the junction ${op.junction} does not fit: it must be below ${round(space)}`;
  const thinned = op.endThickness !== undefined || op.branchEndThickness !== undefined;
  if (thinned) {
    if (op.endLength === undefined) return "a thinner end needs endLength, the length of the taper";
    if (op.endThickness !== undefined && !(op.endThickness < op.thickness)) return `endThickness must be below the wall thickness ${round(op.thickness)}`;
    if (op.branchEndThickness !== undefined && !(op.branchEndThickness < op.branchThickness)) return `branchEndThickness must be below the branch wall thickness ${round(op.branchThickness)}`;
    const blend = op.junction === "sharp" ? 0 : (op.junctionSize ?? 0);
    const room = Math.min(op.endThickness !== undefined ? side - blend : Infinity, op.branchEndThickness !== undefined ? branchLength - op.radius - blend : Infinity);
    if (!(op.endLength < room)) return `the taper reaches the junction: endLength must be below ${round(room)}`;
  }
  return { u, v: [out[0] / branchLength, out[1] / branchLength, out[2] / branchLength], foot, runLength, branchLength };
}
