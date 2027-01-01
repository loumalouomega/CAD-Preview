import type { EditOp } from "./editOps";

/** A fillet or chamfer that did not build, and the size that does. */
export interface BlendSize {
  /** The largest size seen to work with every picked edge; absent when none did. */
  size?: number;
  /** `radius2` or `distance2` at that size, when the operation has one. */
  size2?: number;
  /** The edges that fail at the asked size on their own; empty when they only fail together. */
  failingEdges: string[];
  trials: number;
  /** True when the time ran out first, so a larger size may work too. */
  stopped?: boolean;
}

export type BlendOp = Extract<EditOp, { op: "fillet" | "chamfer" }>;

export const isBlendOp = (op: EditOp | undefined): op is BlendOp => op?.op === "fillet" || op?.op === "chamfer";
export const blendSizeOf = (op: BlendOp): number => (op.op === "fillet" ? op.radius : op.distance);
const secondOf = (op: BlendOp): number | undefined => (op.op === "fillet" ? op.radius2 : op.distance2);

/** Three significant digits, never above `value`. */
export function roundDown(value: number): number {
  const unit = 10 ** (Math.floor(Math.log10(value)) - 2);
  return Number((Math.floor(value / unit + 1e-9) * unit).toPrecision(3));
}

/** `op` at the size a search offered; a formula gives way to the number. */
export function takeBlendSize(op: BlendOp, found: BlendSize): BlendOp {
  const next = withBlendSize(op, found.size!);
  if (found.size2 !== undefined) Object.assign(next, op.op === "fillet" ? { radius2: found.size2 } : { distance2: found.size2 });
  return next;
}

/** The operation at another size. A second size keeps its proportion, and a formula gives way to the number. */
export function withBlendSize(op: BlendOp, size: number, edges: string[] = op.edges): BlendOp {
  const second = secondOf(op);
  const size2 = second === undefined ? undefined : size === blendSizeOf(op) ? second : roundDown((second * size) / blendSizeOf(op));
  const [first, other] = op.op === "fillet" ? ["radius", "radius2"] : ["distance", "distance2"];
  const next = { ...op, edges, [first!]: size, ...(size2 === undefined ? {} : { [other!]: size2 }) } as BlendOp;
  if (op.exprs) {
    const exprs = Object.fromEntries(Object.entries(op.exprs).filter(([field]) => field !== first && field !== other));
    if (Object.keys(exprs).length) next.exprs = exprs;
    else delete next.exprs;
  }
  return next;
}

/** Sizes closer than this fraction are taken for the same. */
const RESOLUTION = 0.005;
const SMALLEST_FRACTION = 1 / 256;

/**
 * Looks for the largest smaller size that builds. `works` tries one operation
 * on a copy; `timeLeft` is asked before each trial. Only sizes that were tried
 * are ever offered.
 */
export async function searchBlendSize(op: BlendOp, works: (op: BlendOp) => Promise<boolean>, timeLeft: () => boolean): Promise<BlendSize> {
  const asked = blendSizeOf(op);
  const result: BlendSize = { failingEdges: [], trials: 0 };
  const attempt = (trial: BlendOp): Promise<boolean> => {
    result.trials++;
    return works(trial);
  };
  let good = 0, bad = asked;
  for (let size = roundDown(asked / 2); size >= asked * SMALLEST_FRACTION; size = roundDown(size / 2)) {
    if (!timeLeft()) break;
    if (await attempt(withBlendSize(op, size))) {
      good = size;
      break;
    }
    bad = size;
  }
  while (good > 0 && bad - good > RESOLUTION * bad) {
    const size = roundDown((good + bad) / 2);
    if (size <= good || !timeLeft()) break;
    if (await attempt(withBlendSize(op, size))) good = size;
    else bad = size;
  }
  for (const edge of op.edges.length > 1 ? op.edges : []) {
    if (!timeLeft()) break;
    if (!(await attempt(withBlendSize(op, asked, [edge])))) result.failingEdges.push(edge);
  }
  if (op.edges.length === 1) result.failingEdges = [...op.edges];
  if (good > 0) {
    result.size = good;
    const second = secondOf(withBlendSize(op, good));
    if (second !== undefined) result.size2 = second;
  }
  if (!timeLeft()) result.stopped = true;
  return result;
}
