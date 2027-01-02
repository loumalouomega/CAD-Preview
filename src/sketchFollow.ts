/**
 * Sketches that follow the model: they are solved again when a variable that
 * drives one of their constraints changes, or when a model edge that they refer
 * to has moved. Pure; the caller hands in the solver and the kernel.
 *
 * The stored numbers are always those of the last good solution. A sketch that
 * cannot follow keeps them, and is reported again at every reading until it can.
 */
import type { EditOp, Vec3 } from "./editOps";
import { edgeReferenceOf, modelBefore } from "./edgeReference";
import type { LocatedReference } from "./edgeReferenceHost";
import { evalExpr } from "./paramExpr";
import { describeSketchConstraint, sketchConstraintOps, type SketchConstraint } from "./sketchConstraints";
import { referenceOp, type FaceCurve } from "./sketchFromFace";
import { sketchPointPosition, SUB3 } from "./sketchGeometry";
import { separateSketches, type SketchSolveInput, type SketchSolveResult } from "./sketchSolver";

export interface SketchState {
  ops: EditOp[];
  constraints: SketchConstraint[];
  /** The values of the variables, by name. */
  values: Record<string, number>;
  /** Ops that are already part of the file. Their sketches stay as they are. */
  bakedThrough: number;
}

export interface SketchFollowDeps {
  solve(input: SketchSolveInput): Promise<SketchSolveResult>;
  /** Where the referenced edges are. Given the whole list; `index` counts in it. */
  locate?(ops: EditOp[]): Promise<LocatedReference[]>;
}

export interface SketchFollowResult {
  ops: EditOp[];
  constraints: SketchConstraint[];
  changed: boolean;
  /** Sketches that could not follow, in plain words. */
  issues: string[];
  /** References whose edge is gone. They keep their last position. */
  lost: Array<{ op: number; edge: string; reason: string }>;
}

/** Whether a solved sketch can be kept. */
export const isSolved = (r: SketchSolveResult): boolean => r.supported && (r.report.status === 0 || r.report.status === 1) && r.report.conflicts.length === 0;

/** The value that drives a constraint now, when it differs from the one it was solved with. */
function newValue(c: SketchConstraint, values: Record<string, number>): number | undefined {
  if (!("value" in c) || !c.expr) return undefined;
  const r = evalExpr(c.expr, values);
  return r.ok && Math.abs(r.value - c.value) > 1e-12 * (1 + Math.abs(c.value)) ? r.value : undefined;
}

/** The constraints with the values that drive them now. */
export const withValues = (constraints: readonly SketchConstraint[], values: Record<string, number>): SketchConstraint[] =>
  constraints.map((c) => { const v = newValue(c, values); return v === undefined ? c : ({ ...c, value: v } as SketchConstraint); });

const hasReference = (s: SketchState): boolean => s.ops.some((o, i) => i >= s.bakedThrough && !o.suppressed && edgeReferenceOf(o));

/** Whether {@link followSketches} has anything to look at. Costs nothing for a model without live sketches. */
export const mayNeedFollowing = (s: SketchState): boolean => hasReference(s) || s.constraints.some((c) => newValue(c, s.values) !== undefined);

/** `a` on its way to `b`, for the numbers that a reference has. */
function between(a: EditOp, b: EditOp, t: number): EditOp {
  const mix = (x: unknown, y: unknown): unknown => (typeof x === "number" && typeof y === "number" ? x + (y - x) * t : Array.isArray(x) && Array.isArray(y) ? x.map((n, i) => mix(n, y[i])) : y);
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, k === "edgeRef" ? v : mix((a as unknown as Record<string, unknown>)[k], v)])) as unknown as EditOp;
}

const samePlace = (a: EditOp, b: EditOp): boolean => {
  const numbers = (o: EditOp): number[] => Object.entries(o).filter(([k]) => k !== "edgeRef").flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v): v is number => typeof v === "number");
  const x = numbers(a), y = numbers(b);
  return x.length === y.length && x.every((n, i) => Math.abs(n - y[i]!) <= 1e-9 * (1 + Math.abs(n)));
};

/** On which side of its line each point lies that has to keep a distance from it. The distance itself does not tell. */
function sides(ops: readonly EditOp[], constraints: readonly SketchConstraint[]): number[] {
  const turns: Vec3[] = [];
  for (const c of constraints) {
    const line = c.kind === "pointLineDistance" ? ops[c.line.op] : undefined, p = c.kind === "pointLineDistance" ? sketchPointPosition(ops[c.point.op]!, c.point.at) : undefined;
    if (line?.op !== "addLine" || !p) continue;
    const d = SUB3(line.end, line.start), q = SUB3(p, line.start);
    turns.push([d[1] * q[2] - d[2] * q[1], d[2] * q[0] - d[0] * q[2], d[0] * q[1] - d[1] * q[0]]);
  }
  // All of them lie along the normal of the sketch. Its first large part gives the sign.
  const axis = [0, 1, 2].sort((i, j) => Math.max(...turns.map((t) => Math.abs(t[j]!))) - Math.max(...turns.map((t) => Math.abs(t[i]!))))[0]!;
  return turns.map((t) => Math.sign(t[axis]!));
}

/**
 * Solves one sketch for the new values. A step that the solver cannot make, or
 * that puts a point on the other side of a line, is made in shorter ones.
 */
async function solveTowards(from: EditOp[], to: EditOp[], constraints: SketchConstraint[], values: Record<string, number>, solve: SketchFollowDeps["solve"]): Promise<SketchSolveResult> {
  const goal = constraints.map((c) => newValue(c, values)), was = sides(from, constraints);
  const fits = (r: SketchSolveResult): boolean => isSolved(r) && sides(r.ops, constraints).every((s, i) => s === was[i] || !was[i]);
  const direct = await solve({ ops: to, constraints, values });
  if (fits(direct)) return direct;
  let ops = from, done = 0, step = 0.5;
  for (let tries = 0; tries < 200 && step > 1 / 512; tries++) {
    const t = Math.min(1, done + step);
    const at = constraints.map((c, i): SketchConstraint => {
      if (goal[i] === undefined || !("value" in c)) return c;
      const { expr, ...rest } = c;
      void expr;
      return { ...rest, value: c.value + (goal[i]! - c.value) * t } as SketchConstraint;
    });
    const r = await solve({ ops: ops.map((o, i) => (to[i] === from[i] ? o : between(from[i]!, to[i]!, t))), constraints: at, values });
    if (!fits(r)) { step /= 2; continue; }
    ops = r.ops;
    done = t;
    step *= 1.5;
    if (done === 1) {
      const last = await solve({ ops: ops.map((o, i) => (to[i] === from[i] ? o : to[i]!)), constraints, values });
      return fits(last) ? last : direct;
    }
  }
  return isSolved(direct) ? { ...direct, supported: false, reason: "a point would have to change to the other side of its line" } : direct;
}

/** A line keeps its direction where its edge has got another number and now runs the other way. */
function sameWay(c: FaceCurve, old: EditOp): FaceCurve {
  if (c.kind !== "line" || old.op !== "addLine") return c;
  const a = SUB3(c.end, c.start), b = SUB3(old.end, old.start);
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0 ? { ...c, start: c.end, end: c.start } : c;
}

/** Brings every sketch up to date with the variables and the model. */
export async function followSketches(state: SketchState, deps: SketchFollowDeps): Promise<SketchFollowResult> {
  const { values, bakedThrough } = state, locate = hasReference(state) ? deps.locate : undefined;
  let { ops, constraints } = state, issues: string[] = [], lost: SketchFollowResult["lost"] = [];
  // A sketch can move an edge that a later one refers to, so this is done until nothing moves.
  for (let pass = 0; pass < 10; pass++) {
    const before = ops, moved = new Map<number, EditOp>();
    issues = [];
    lost = [];
    let found: LocatedReference[] = [];
    try {
      if (locate) found = await locate(ops);
    } catch (err) {
      issues.push(`The model edges that sketches follow could not be looked up: ${err instanceof Error ? err.message : String(err)}. They keep their last position.`);
    }
    for (const at of found) {
      const op = at.index, ref = edgeReferenceOf(ops[op])!;
      const fresh = at.curve ? referenceOp(ref.of === at.of ? at.curve : sameWay(at.curve, ops[op]!), ref, at.of) : at.lost ?? "";
      if (typeof fresh === "string") lost.push({ op, edge: ref.edge, reason: fresh });
      else if (!samePlace(ops[op]!, fresh)) moved.set(op, { ...ops[op], ...fresh } as EditOp);
      else if (ref.of !== at.of || ref.edge !== at.edge) ops = ops.map((o, i) => (i === op ? ({ ...o, edgeRef: edgeReferenceOf(fresh) } as unknown as EditOp) : o));
    }
    const live = constraints.map((_, i) => i).filter((i) => sketchConstraintOps(constraints[i]!).every((op) => op >= bakedThrough));
    for (const set of separateSketches(live.map((i) => constraints[i]!))) {
      const list = set.map((i) => live[i]!), own = new Set(list.flatMap((i) => sketchConstraintOps(constraints[i]!)));
      const target = ops.map((o, i) => (own.has(i) ? moved.get(i) ?? o : o));
      if (!list.some((i) => newValue(constraints[i]!, values) !== undefined) && target.every((o, i) => o === ops[i])) continue;
      const r = await solveTowards(ops, target, list.map((i) => constraints[i]!), values, deps.solve);
      for (const i of own) moved.delete(i);
      if (!isSolved(r)) {
        const clash = r.report.conflicts.map((i) => describeSketchConstraint(withValues([constraints[list[i]!]!], values)[0]!));
        issues.push(`The sketch of edit ${Math.min(...own) + 1} could not follow and keeps its last shape: ${clash.length ? `${clash.slice(0, 4).join("; ")} contradict each other now` : r.reason ?? "the solver found no solution for the new sizes"}.`);
        continue;
      }
      ops = ops.map((o, i) => (own.has(i) ? r.ops[i]! : o));
      constraints = constraints.map((c, i) => (list.includes(i) ? withValues([c], values)[0]! : c));
    }
    if (moved.size) ops = ops.map((o, i) => moved.get(i) ?? o);
    if (ops === before || !locate) break;
  }
  return { ops, constraints, changed: ops !== state.ops || constraints !== state.constraints, issues, lost };
}

/** One line for each lost reference. */
export const describeLost = (lost: SketchFollowResult["lost"]): string[] => lost.map((l) => `Edit ${l.op + 1}: ${l.reason}. The sketch keeps its last position. Pick the edge again or delete the reference.`);

/**
 * Asks the kernel for the edges only when something before their sketch has
 * changed. `stamp` tells one state of the source file from another.
 */
export function rememberLocated(locate: (ops: EditOp[]) => Promise<LocatedReference[]>, stamp: () => Promise<string>): (ops: EditOp[]) => Promise<LocatedReference[]> {
  let known = new Map<number, { before: string; asked: string; found: LocatedReference }>();
  return async (ops) => {
    const file = await stamp();
    const asked = ops.flatMap((op, index) => {
      const ref = op.suppressed ? undefined : edgeReferenceOf(op);
      return ref ? [{ index, ref, text: JSON.stringify([op.op, ref]), before: file + JSON.stringify(ops.slice(0, modelBefore(ops, index))) }] : [];
    });
    // A reference that took up what was found last time would find the same again.
    const still = asked.flatMap((a) => { const k = known.get(a.index); return k && k.before === a.before && (k.asked === a.text || (k.found.curve && k.found.edge === a.ref.edge && k.found.of === a.ref.of)) ? [k.found] : []; });
    if (still.length === asked.length) return still;
    const found = await locate(ops);
    known = new Map(asked.flatMap((a) => { const f = found.find((x) => x.index === a.index); return f ? [[a.index, { before: a.before, asked: a.text, found: f }] as const] : []; }));
    return found;
  };
}
