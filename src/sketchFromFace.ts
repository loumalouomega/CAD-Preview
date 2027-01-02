/**
 * "Sketch from face": the outline of a flat face as lines, arcs and circles,
 * with the constraints that already hold on it. Pure; `faceOutlineHost.ts`
 * reads the edges, and the caller hands in the solver.
 *
 * The result is an ordinary sketch. It keeps no link to the face, so it
 * rebuilds without the model it came from.
 */
import type { EditOp, Vec3 } from "./editOps";
import { edgeReferenceOf, modelBefore, pointsOf, type EdgeReference } from "./edgeReference";
import type { ParamVariable } from "./editVariables";
import { MAX_SKETCH_CONSTRAINTS, describeSketchConstraint, sketchConstraintOps, type SketchConstraint, type SketchPointRef } from "./sketchConstraints";
import { collectSketchPoints, gpAx2Basis, sketchPlaneFrame, sketchPointPosition, toPlaneLocal, fromPlaneLocal, SUB3, DOT3, LEN3, type SketchPlaneFrame } from "./sketchGeometry";
import type { SketchSolveResult } from "./sketchSolver";

/** One edge of a face, with its exact ends. `other` is a curve that a sketch here cannot hold exactly. */
export interface FaceCurve {
  edge: string;
  kind: "line" | "circle" | "other";
  /** What an `other` curve is, for the message. */
  type?: string;
  start: Vec3;
  end: Vec3;
  center?: Vec3;
  radius?: number;
  /** A point between the ends, which says on which side an arc runs. */
  mid?: Vec3;
}

export interface FaceOutline {
  face: string;
  origin: Vec3;
  normal: Vec3;
  /** The edges of each wire, the outer wire first. Not in order. */
  wires: FaceCurve[][];
}

type P2 = [number, number];
/** A curve in the plane of the face, running from `a` to `b`. An arc turns by `sweep` (radians, positive counter-clockwise). */
interface Piece { edges: string[]; kind: "line" | "arc" | "circle"; a: P2; b: P2; center: P2; radius: number; sweep: number }

export interface SketchLoop {
  /** Positions in the op list. */
  ops: number[];
  outer: boolean;
  closed: boolean;
}

export interface FaceSketch {
  /** The new ops, to be appended. */
  ops: EditOp[];
  /** Constraints on them, by position in the whole list. */
  constraints: SketchConstraint[];
  loops: SketchLoop[];
  /** Edges that no sketch curve here can hold exactly. Their loop is open where they were. */
  left: Array<{ edge: string; type: string }>;
  /** The dimensions, in the order they are tried. One with a `prefix` adds a variable. */
  dimensions: Array<{ constraint: SketchConstraint; prefix: string }>;
  /** The longer side of the outline. */
  size: number;
  /** The axes that horizontal and vertical are read in. */
  frame: SketchPlaneFrame;
}

const TURN = 2 * Math.PI;
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angleAt = (c: P2, p: P2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);
const mod = (x: number): number => ((x % TURN) + TURN) % TURN;

/** Puts the curves of one wire end to end. Gaps stay where an edge was left out. */
function chained(pieces: Piece[], tol: number): Piece[] {
  const rest = [...pieces], out: Piece[] = [];
  const flip = (p: Piece): Piece => ({ ...p, a: p.b, b: p.a, sweep: -p.sweep });
  while (rest.length) {
    // Start behind a gap, if there is one, so that an open run is not cut in two.
    const free = rest.findIndex((p) => !rest.some((o) => o !== p && (dist(o.a, p.a) <= tol || dist(o.b, p.a) <= tol)));
    let piece = rest.splice(Math.max(0, free), 1)[0]!;
    for (;;) {
      out.push(piece);
      const at = rest.findIndex((o) => dist(o.a, piece.b) <= tol || dist(o.b, piece.b) <= tol);
      if (at < 0) break;
      const next = rest.splice(at, 1)[0]!;
      piece = dist(next.a, piece.b) <= tol ? next : flip(next);
    }
  }
  return out;
}

/** One curve for two that follow each other on the same line or circle, as holes in two halves do. */
function joined(a: Piece, b: Piece, tol: number): Piece | undefined {
  if (dist(a.b, b.a) > tol) return undefined;
  const edges = [...a.edges, ...b.edges];
  if (a.kind === "line" && b.kind === "line") {
    const off = Math.abs((a.b[0] - a.a[0]) * (b.b[1] - a.a[1]) - (a.b[1] - a.a[1]) * (b.b[0] - a.a[0])) / Math.max(dist(a.a, a.b), 1e-12);
    const ahead = (a.b[0] - a.a[0]) * (b.b[0] - b.a[0]) + (a.b[1] - a.a[1]) * (b.b[1] - b.a[1]) > 0;
    return off <= tol && ahead ? { ...a, edges, b: b.b } : undefined;
  }
  if (a.kind === "arc" && b.kind === "arc" && dist(a.center, b.center) <= tol && Math.abs(a.radius - b.radius) <= tol && a.sweep * b.sweep > 0) {
    const sweep = a.sweep + b.sweep;
    return { ...a, edges, b: b.b, sweep, kind: Math.abs(sweep) > TURN - 1e-6 ? "circle" : "arc" };
  }
  return undefined;
}

function simplified(pieces: Piece[], tol: number): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    const one = out.length ? joined(out[out.length - 1]!, p, tol) : undefined;
    if (one) out[out.length - 1] = one;
    else out.push(p);
  }
  // The wire may start in the middle of a side.
  const round = out.length > 1 ? joined(out[out.length - 1]!, out[0]!, tol) : undefined;
  return round ? [round, ...out.slice(1, -1)] : out;
}

/**
 * The sketch of a face: the curves of each loop in order, and what holds on
 * them. `first` is the length of the op list they are appended to.
 */
export function sketchOfFace(outline: FaceOutline, first: number): FaceSketch {
  const frame = sketchPlaneFrame(outline.origin, outline.normal), flat = (p: Vec3): P2 => toPlaneLocal(frame, p);
  const ends = outline.wires.flat().flatMap((c) => [c.start, c.end, c.mid ?? c.start]).map(flat);
  const size = Math.max(1e-9, ...[0, 1].map((k) => Math.max(...ends.map((p) => p[k]!)) - Math.min(...ends.map((p) => p[k]!))));
  const tol = Math.max(1e-7, size * 1e-7), left: FaceSketch["left"] = [], ops: EditOp[] = [], loops: SketchLoop[] = [];
  const basis = gpAx2Basis(frame.normal), drawn: Array<Piece & { op: number }> = [];
  const degrees = (center: Vec3, at: P2): number => {
    const d = SUB3(fromPlaneLocal(frame, ...at), center), deg = (Math.atan2(DOT3(d, basis.yAxis), DOT3(d, basis.xAxis)) * 180) / Math.PI;
    return deg < 0 ? deg + 360 : deg;
  };
  outline.wires.forEach((wire, w) => {
    const pieces: Piece[] = [];
    for (const c of wire) {
      const a = flat(c.start), b = flat(c.end);
      if (c.kind === "line") {
        if (dist(a, b) > tol) pieces.push({ edges: [c.edge], kind: "line", a, b, center: [0, 0], radius: 0, sweep: 0 });
      } else if (c.kind === "circle" && c.center && c.mid && c.radius! > tol) {
        const center = flat(c.center), from = angleAt(center, a), whole = dist(a, b) <= tol;
        const toMid = mod(angleAt(center, flat(c.mid)) - from), toEnd = whole ? TURN : mod(angleAt(center, b) - from);
        pieces.push({ edges: [c.edge], kind: whole ? "circle" : "arc", a, b, center, radius: c.radius!, sweep: whole || toMid < toEnd ? toEnd : toEnd - TURN });
      } else left.push({ edge: c.edge, type: c.type ?? "free-form curve" });
    }
    const loop = simplified(chained(pieces, tol), tol), own: number[] = [];
    for (const p of loop) {
      const op = first + ops.length, center = fromPlaneLocal(frame, ...p.center);
      own.push(op);
      drawn.push({ ...p, op });
      if (p.kind === "line") ops.push({ op: "addLine", start: fromPlaneLocal(frame, ...p.a), end: fromPlaneLocal(frame, ...p.b) });
      else if (p.kind === "circle") ops.push({ op: "addCircleProfile", center, normal: frame.normal, radius: p.radius });
      else {
        // An arc op runs counter-clockwise about its normal.
        const from = degrees(center, p.sweep > 0 ? p.a : p.b), to = degrees(center, p.sweep > 0 ? p.b : p.a);
        ops.push({ op: "addArc", center, normal: frame.normal, radius: p.radius, startAngleDeg: from, endAngleDeg: to <= from ? to + 360 : to });
      }
    }
    if (loop.length) loops.push({ ops: own, outer: w === 0, closed: loop.length === 1 ? loop[0]!.kind === "circle" : loop.every((p, i) => dist(p.b, loop[(i + 1) % loop.length]!.a) <= tol) });
  });
  return { ops, loops, left, size, frame, ...constraintsOn(drawn, loops, tol) };
}

/** Which slot of its op a piece has at its start (`a`) or its end (`b`). */
function slot(p: Piece & { op: number }, end: "a" | "b"): SketchPointRef {
  const ahead = p.kind === "line" || p.sweep > 0;
  return { op: p.op, at: (end === "a") === ahead ? "start" : "end" };
}

function constraintsOn(drawn: Array<Piece & { op: number }>, loops: SketchLoop[], tol: number): Pick<FaceSketch, "constraints" | "dimensions"> {
  const constraints: SketchConstraint[] = [], dimensions: FaceSketch["dimensions"] = [], byOp = new Map(drawn.map((p) => [p.op, p]));
  const way = (p: Piece): P2 => { const n = dist(p.a, p.b); return [(p.b[0] - p.a[0]) / n, (p.b[1] - p.a[1]) / n]; };
  /** The direction in which a piece leaves its start or reaches its end. */
  const heading = (p: Piece, end: "a" | "b"): P2 => {
    if (p.kind === "line") return way(p);
    const r: P2 = [(p[end][0] - p.center[0]) / p.radius, (p[end][1] - p.center[1]) / p.radius], s = Math.sign(p.sweep);
    return [-r[1] * s, r[0] * s];
  };
  const cross = (u: P2, v: P2): number => u[0] * v[1] - u[1] * v[0], dot = (u: P2, v: P2): number => u[0] * v[0] + u[1] * v[1];
  // Directions are compared over the length of the line, so a long line that is off by a little is not called straight.
  const level = (p: Piece, k: 0 | 1): boolean => Math.abs(p.b[k] - p.a[k]) <= tol;

  for (const loop of loops) {
    const own = loop.ops.map((i) => byOp.get(i)!);
    own.forEach((p, i) => {
      const next = own[(i + 1) % own.length]!;
      if (own.length < 2 || dist(p.b, next.a) > tol) return;
      constraints.push({ kind: "coincident", a: slot(p, "b"), b: slot(next, "a") });
      if ((p.kind === "arc" || next.kind === "arc") && Math.abs(cross(heading(p, "b"), heading(next, "a"))) < 1e-6 && dot(heading(p, "b"), heading(next, "a")) > 0) constraints.push({ kind: "tangent", a: { op: p.op }, b: { op: next.op } });
    });
  }
  const lines = drawn.filter((p) => p.kind === "line"), slanted: typeof lines = [];
  for (const p of lines) {
    if (level(p, 1)) constraints.push({ kind: "horizontal", line: { op: p.op } });
    else if (level(p, 0)) constraints.push({ kind: "vertical", line: { op: p.op } });
    else {
      const slack = tol / dist(p.a, p.b), along = slanted.find((o) => Math.abs(cross(way(o), way(p))) <= slack), across = slanted.find((o) => Math.abs(dot(way(o), way(p))) <= slack);
      if (along) constraints.push({ kind: "parallel", a: { op: along.op }, b: { op: p.op } });
      else if (across) constraints.push({ kind: "perpendicular", a: { op: across.op }, b: { op: p.op } });
      slanted.push(p);
    }
  }
  const round = drawn.filter((p) => p.kind !== "line"), sizes: typeof round = [], centres: typeof round = [];
  const centre = (p: { op: number }): SketchPointRef => ({ op: p.op, at: "center" });
  for (const p of round) {
    const same = sizes.find((o) => Math.abs(o.radius - p.radius) <= tol), on = centres.find((o) => dist(o.center, p.center) <= tol);
    if (same) constraints.push({ kind: "equalRadius", a: { op: same.op }, b: { op: p.op } });
    else sizes.push(p);
    if (on) { constraints.push({ kind: "concentric", a: { op: on.op }, b: { op: p.op } }); continue; }
    if (p.kind === "circle") {
      const row = centres.find((o) => o.kind === "circle" && Math.abs(o.center[1] - p.center[1]) <= tol), column = centres.find((o) => o.kind === "circle" && Math.abs(o.center[0] - p.center[0]) <= tol);
      if (row) constraints.push({ kind: "horizontalPoints", a: centre(row), b: centre(p) });
      if (column) constraints.push({ kind: "verticalPoints", a: centre(column), b: centre(p) });
    }
    centres.push(p);
  }

  // Dimensions: the anchor stays where it is, and sizes and distances are read from it.
  const anchor = lines[0];
  const from: { ref: SketchPointRef; at: P2 } | undefined = anchor ? { ref: slot(anchor, "a"), at: anchor.a } : round[0] && { ref: centre(round[0]), at: round[0].center };
  if (from) constraints.push({ kind: "fixed", at: from.ref });
  for (const p of lines) dimensions.push({ constraint: { kind: "distance", a: slot(p, "a"), b: slot(p, "b"), value: dist(p.a, p.b) }, prefix: "length" });
  for (const p of sizes) dimensions.push({ constraint: { kind: p.kind === "circle" ? "diameter" : "radius", entity: { op: p.op }, value: p.kind === "circle" ? 2 * p.radius : p.radius } as SketchConstraint, prefix: p.kind === "circle" ? "diameter" : "radius" });
  if (from) {
    const away = (ref: SketchPointRef, at: P2): void => {
      for (const [k, kind, prefix] of [[0, "distanceX", "x"], [1, "distanceY", "y"]] as const) {
        const value = at[k] - from.at[k];
        if (Math.abs(value) > tol) dimensions.push({ constraint: { kind, a: from.ref, b: ref, value }, prefix });
        else if (ref.op !== from.ref.op) dimensions.push({ constraint: { kind: k === 0 ? "verticalPoints" : "horizontalPoints", a: from.ref, b: ref }, prefix: "" });
      }
    };
    for (const p of centres) if (!(from.ref.op === p.op && from.ref.at === "center")) away(centre(p), p.center);
    // An end that the next curve starts from is one point, and is tried once.
    for (const p of drawn) if (p.kind !== "circle") { away(slot(p, "a"), p.a); if (!drawn.some((o) => o !== p && dist(o.a, p.b) <= tol)) away(slot(p, "b"), p.b); }
  }
  return { constraints, dimensions };
}

/** The document with the sketch added. */
export interface FaceSketchPlan {
  ops: EditOp[];
  constraints: SketchConstraint[];
  variables: ParamVariable[];
  /** Positions of the new ops, loop by loop. */
  loops: SketchLoop[];
  left: FaceSketch["left"];
  /** Constraints that hold on the face but contradict the others, by description. */
  dropped: string[];
  /** Why the curves came without constraints: one straight line has no plane of its own. */
  unsolved?: string;
  /** Ways in which the sketch can still move. */
  freedom: number | null;
  /** Names of the variables made for the dimensions. */
  dimensions: string[];
}

type Solve = (input: { ops: readonly EditOp[]; constraints: readonly SketchConstraint[]; maxIterations?: number }) => Promise<SketchSolveResult>;

/** The ends and centres of the curves, in order. */
function slotsOf(ops: readonly EditOp[]): Vec3[] {
  return collectSketchPoints(ops).map((h) => h.position);
}

/** Time for choosing dimensions. What is still loose then stays loose, and the message says so. */
const DIMENSION_MS = 4000;
const SIZE_KINDS: ReadonlySet<SketchConstraint["kind"]> = new Set(["distance", "radius", "diameter"]);

/** What a dimension reads on the curves as they are. */
function measured(c: SketchConstraint, ops: readonly EditOp[], frame: SketchPlaneFrame): number {
  const at = (r: SketchPointRef): Vec3 => sketchPointPosition(ops[r.op]!, r.at)!;
  if (c.kind === "radius" || c.kind === "diameter") return (ops[c.entity.op] as { radius: number }).radius * (c.kind === "diameter" ? 2 : 1);
  if (c.kind !== "distance" && c.kind !== "distanceX" && c.kind !== "distanceY") return 0;
  const a = at(c.a), b = at(c.b);
  if (c.kind === "distance") return LEN3(SUB3(b, a));
  const k = c.kind === "distanceX" ? 0 : 1;
  return toPlaneLocal(frame, b)[k] - toPlaneLocal(frame, a)[k];
}

/** `v` without the digits that are too small to see on a sketch of this size, so that 14.0000000945 reads 14. */
function tidied(v: number, size: number): number {
  const digits = Math.min(12, Math.max(0, 8 - Math.ceil(Math.log10(size))));
  return Number(v.toFixed(digits)) || v;
}

/**
 * Appends the sketch of a face to a document. Constraints that repeat what the
 * others already say are left out; one that contradicts them is left out and
 * named. With `dimensions`, each size gets a variable until nothing can move.
 */
export async function planFaceSketch(
  doc: { ops: readonly EditOp[]; constraints: readonly SketchConstraint[]; variables: readonly ParamVariable[] },
  outline: FaceOutline,
  options: { dimensions?: boolean },
  solve: Solve
): Promise<FaceSketchPlan> {
  const first = doc.ops.length, sketch = sketchOfFace(outline, first);
  if (sketch.ops.length === 0) throw new Error(`${outline.face} has no straight or round edge, so there is nothing to sketch (${sketch.left.map((l) => `${l.edge}: ${l.type}`).join(", ")}).`);
  // Only the new curves are solved here; the sketches that are there stay as they are.
  const local = (c: SketchConstraint): SketchConstraint => shifted(c, -first), slots = slotsOf(sketch.ops), slack = sketch.size * 3e-7;
  const variables = [...doc.variables], names: string[] = [];
  let only = sketch.ops, kept = sketch.constraints, dropped: string[] = [], freedom: number | null = null, unsolved: string | undefined;
  const check = (list: readonly SketchConstraint[], maxIterations = 100): Promise<SketchSolveResult> => solve({ ops: only, constraints: list.map(local), maxIterations });
  /** The solver counts only the curves that a constraint names. A hole with none can still move and grow. */
  const freedomOf = (r: SketchSolveResult, list: readonly SketchConstraint[]): number | null => {
    const named = new Set(list.flatMap(sketchConstraintOps));
    return r.report.dof === null ? null : sketch.ops.reduce((n, o, i) => (named.has(first + i) ? n : n + (o.op === "addCircleProfile" ? 3 : o.op === "addArc" ? 5 : 4)), r.report.dof);
  };
  /** A solved sketch counts when nothing in it has moved away from the face. */
  const holds = (r: SketchSolveResult): boolean =>
    r.supported && r.report.status <= 1 && !r.report.conflicts.length && !r.report.redundant.length && slotsOf(r.ops).every((p, i) => LEN3(SUB3(p, slots[i]!)) <= slack);
  // A file holds its numbers to a few digits, and that noise hides which constraints repeat each other.
  // They show once the sketch has been solved exactly, so it is solved until nothing more comes up.
  for (let round = 0, settled = false; round < 12 && !settled; round++) {
    const r = await check(kept);
    if (!r.supported) { kept = []; unsolved = r.reason ?? "the solver refused it"; break; }
    freedom = freedomOf(r, kept);
    const clash = new Set(r.report.conflicts), spare = new Set(r.report.redundant);
    if (holds(r)) { settled = only === sketch.ops ? false : true; only = r.ops; continue; }
    if (!clash.size && !spare.size) break;
    dropped = [...dropped, ...kept.filter((_, i) => clash.has(i)).map(describeSketchConstraint)];
    kept = kept.filter((_, i) => !clash.has(i) && !spare.has(i));
  }
  if (options.dimensions && freedom) {
    // With the values they read now, every dimension fits. One that frees nothing repeats the others and is left out.
    const room = Math.min(MAX_SKETCH_CONSTRAINTS - doc.constraints.length - kept.length, 256 - variables.length);
    let taken: Array<{ constraint: SketchConstraint; prefix: string }> = [];
    const all = sketch.dimensions.map((d) => ({ ...d, constraint: { ...d.constraint, ...(d.prefix ? { value: measured(local(d.constraint), only, sketch.frame) } : {}) } as SketchConstraint }));
    const end = Date.now() + DIMENSION_MS;
    const take = async (more: typeof taken): Promise<boolean> => {
      if (taken.length + more.length > room || Date.now() > end) return false;
      const list = [...kept, ...[...taken, ...more].map((d) => d.constraint)], r = await check(list), left = freedomOf(r, list);
      if (!holds(r) || left === null || left !== freedom! - more.length) return false;
      // It must also give way: a length that the rest all but fixes would refuse any other value.
      const nudged = more.filter((d) => d.prefix).map((d, i) => ({ ...d.constraint, value: (d.constraint as { value: number }).value + (i % 2 ? -1 : 1) * sketch.size * 1e-3 }) as SketchConstraint);
      if (nudged.length) {
        const moved = await check([...kept, ...taken.map((d) => d.constraint), ...nudged], 20);
        if (moved.report.status !== 0 || slotsOf(moved.ops).some((p, i) => LEN3(SUB3(p, slots[i]!)) > sketch.size * 0.1)) return false;
      }
      freedom = left;
      taken = [...taken, ...more];
      return true;
    };
    const sizes = all.filter((d) => SIZE_KINDS.has(d.constraint.kind)), places = all.filter((d) => !SIZE_KINDS.has(d.constraint.kind));
    if (!(await take(sizes))) for (const d of sizes) if (freedom) await take([d]);
    for (const d of places) if (freedom) await take([d]);
    // Short numbers where they leave the outline where it is: 14 for 14.0000000945.
    const short = (d: (typeof taken)[number]): number => { const c = d.constraint as { value: number }; return d.prefix ? tidied(c.value, sketch.size) : c.value; };
    let tries = 24;
    const shorten = async (from: number, to: number): Promise<void> => {
      const next = taken.map((d, i) => (i >= from && i < to && d.prefix ? { ...d, constraint: { ...d.constraint, value: short(d) } as SketchConstraint } : d));
      if (tries-- <= 0 || Date.now() > end + 1000 || next.slice(from, to).every((d, i) => (d.constraint as { value?: number }).value === (taken[from + i]!.constraint as { value?: number }).value)) return;
      const r = await check([...kept, ...next.map((d) => d.constraint)]);
      if (holds(r)) { taken = next; only = r.ops; return; }
      if (to - from < 2) return;
      const mid = (from + to) >> 1;
      await shorten(from, mid);
      await shorten(mid, to);
    };
    await shorten(0, taken.length);
    for (const d of taken) {
      if (!d.prefix) { kept = [...kept, d.constraint]; continue; }
      let n = 1;
      while (variables.some((v) => v.name === `${d.prefix}_${n}`)) n++;
      const name = `${d.prefix}_${n}`, { value } = d.constraint as { value: number };
      variables.push({ name, expr: String(value), value });
      names.push(name);
      kept = [...kept, { ...d.constraint, expr: name } as SketchConstraint];
    }
  }
  if (doc.constraints.length + kept.length > MAX_SKETCH_CONSTRAINTS) throw new Error(`The face needs ${kept.length} constraints, and a model holds at most ${MAX_SKETCH_CONSTRAINTS}.`);
  return { ops: [...doc.ops, ...only], constraints: [...doc.constraints, ...kept], variables, loops: sketch.loops, left: sketch.left, dropped, ...(unsolved ? { unsolved } : {}), freedom, dimensions: names };
}

/** A constraint with every op moved along the list by `by`. */
function shifted(c: SketchConstraint, by: number): SketchConstraint {
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v && typeof v === "object" ? { ...v, op: (v as { op: number }).op + by } : v])) as unknown as SketchConstraint;
}

/** One line about the result, for the status bar and the tool. */
export function describeFaceSketch(plan: FaceSketchPlan): string {
  const inner = plan.loops.filter((l) => !l.outer).length, open = plan.loops.filter((l) => !l.closed).length;
  const curves = plan.loops.reduce((n, l) => n + l.ops.length, 0), parts = [`${curves} curve${curves === 1 ? "" : "s"} in ${plan.loops.length} loop${plan.loops.length === 1 ? "" : "s"}${inner ? ` (${inner} inside)` : ""}`];
  if (plan.dimensions.length) parts.push(`${plan.dimensions.length} dimensions`);
  if (open) parts.push(`${open} open where ${plan.left.map((l) => `${l.edge} (${l.type})`).join(", ")} ${plan.left.length === 1 ? "was" : "were"} left out`);
  if (plan.unsolved) parts.push(`no constraints (${plan.unsolved})`);
  if (plan.dropped.length) parts.push(`left out because it contradicts the rest: ${plan.dropped.join("; ")}`);
  return parts.join(", ");
}

/** The construction curve for an edge, or the reason why the plane cannot hold one. */
export function referenceOp(curve: FaceCurve, plane: { origin: Vec3; normal: Vec3 }, of: string): EditOp | string {
  const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; }, normal = unit(plane.normal);
  if (curve.kind === "other") return `${curve.edge} is neither straight nor round (${curve.type ?? "free-form curve"})`;
  const height = (p: Vec3): number => p.reduce((n, x, k) => n + (x - curve.center![k]!) * normal[k]!, 0);
  if (curve.kind === "circle" && pointsOf(curve).some((p) => Math.abs(height(p)) > 1e-6 * curve.radius!)) return `${curve.edge} is round but tilted against the sketch plane, where it would be an ellipse`;
  const [op] = sketchOfFace({ face: "", origin: plane.origin, normal, wires: [[curve]] }, 0).ops;
  if (!op) return `${curve.edge} stands upright on the sketch plane, where it is only a point`;
  const edgeRef: EdgeReference = { edge: curve.edge, origin: [...plane.origin], normal, at: pointsOf(curve), of };
  return { ...op, guide: true, edgeRef } as unknown as EditOp;
}

export interface ReferencePlan {
  /** The whole list, with the new curves at its end. */
  ops: EditOp[];
  added: number;
  references: Array<{ edge: string; op: number }>;
  refused: string[];
}

/** Adds the curves for `edges` to the sketch at the end of the list. An edge that the sketch has on this plane already is not drawn twice. */
export function addReferences(ops: readonly EditOp[], edges: readonly FaceCurve[], plane: { origin: Vec3; normal: Vec3 }, of: string): ReferencePlan {
  const out = [...ops], references: ReferencePlan["references"] = [], refused: string[] = [], first = modelBefore(ops, ops.length);
  const numbers = (o: EditOp): string => JSON.stringify(o, (key, v: unknown) => (key === "edgeRef" ? undefined : typeof v === "number" ? Number(v.toFixed(6)) + 0 : v));
  for (const edge of edges) {
    const made = referenceOp(edge, plane, of);
    if (typeof made === "string") { refused.push(made); continue; }
    const same = out.findIndex((o, i) => i >= first && edgeReferenceOf(o)?.edge === edge.edge && numbers(o) === numbers(made));
    references.push({ edge: edge.edge, op: same >= 0 ? same : out.push(made) - 1 });
  }
  return { ops: out, added: out.length - ops.length, references, refused };
}
