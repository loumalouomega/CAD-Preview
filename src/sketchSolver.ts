import type { EditOp, Vec3 } from "./editOps";
import type { SketchConstraint, SketchPointRef } from "./sketchConstraints";
import { edgeReferenceOf } from "./edgeReference";
import { pointSlotOf, sketchConstraintOps } from "./sketchConstraints";
import { importRuntimePackage } from "./runtimePackage";
import { evalExpr } from "./paramExpr";

/**
 * Sketch solver service (roadmap "Constrained 2D sketches", Phase 1 + Phase 2):
 * wraps FreeCAD's PlaneGCS (via @salusoft89/planegcs, LGPL-2.0-or-later) in the
 * kernel worker. Geometry comes from existing ops (`addLine`/`addPoint`, plus
 * `addArc` and `addCircleProfile` for the Phase 2 arc/circle increment);
 * constraints come from the edits sidecar. Solving reads the ops' CURRENT
 * resolved numbers, treats an expression-bound component as fixed (framing
 * rule), and writes solved coordinates/radii/angles back into the ops' own
 * numeric fields — but only on a clean solve (status Success/Converged and no
 * named conflicts): a conflicting sketch keeps its numbers untouched and
 * reports the conflict instead.
 *
 * Plane-local scope: points that all share one Z solve in the world XY frame,
 * any other coplanar point/curve set derives a plane-local frame (u = world
 * +X projected onto the fitted plane — world +Y when the plane normal is
 * parallel to +X; v = n × u) and solves there, so horizontal/vertical/
 * distanceX/distanceY/angle and curve tangency/radius are interpreted in that
 * local frame and the solved values are written back in 3-D on the plane.
 * Arc angles are converted through the same gp_Ax2 default basis OCCT's
 * `addArc` uses (projected X direction from the normal). Non-coplanar or
 * collinear sets report `supported: false` with a reason instead of guessing
 * a projection.
 *
 * Phase 2 adds parallel/perpendicular/angle/pointOnLine, radius/equalRadius/
 * tangent/pointOnCircle over lines, arcs and circle profiles, and an optional
 * `drag` target (a temporary fixed point that lets a caller solve a dragged
 * point without rewriting the op list); direct click-to-place creation, trim/
 * extend and the viewer-level drag interaction remain later increments.
 */

export interface SketchSolveReport {
  /** PlaneGCS SolveStatus: 0 Success, 1 Converged, 2 Failed, 3 Invalid. */
  status: number;
  dof: number | null;
  fullyConstrained: boolean;
  /** "xy" keeps the world-XY frame (shared Z); "plane" is a derived plane-local frame for a tilted coplanar sketch. */
  planeMode?: "xy" | "plane";
  /** Constraint indices (into the input list) the solver names as conflicting. */
  conflicts: number[];
  redundant: number[];
  partiallyRedundant: number[];
  solveMs: number;
}

export interface SketchDragRequest {
  at: SketchPointRef;
  target: Vec3;
}

export interface SketchSolveResult {
  supported: boolean;
  reason?: string;
  /** Ops with solved coordinates written back (clones; unchanged unless the solve was clean). */
  ops: EditOp[];
  report: SketchSolveReport;
  /** Constraints skipped because their op/slot is unsupported in this build. */
  skipped: Array<{ index: number; reason: string }>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = any;

let _wrapperPromise: Promise<AnyObj> | null = null;

async function getWrapper(): Promise<AnyObj> {
  if (!_wrapperPromise) {
    _wrapperPromise = (async () => {
      const pkg = await importRuntimePackage("@salusoft89/planegcs", "planegcs", "dist/index.js");
      return pkg.make_gcs_wrapper();
    })().catch((err) => {
      _wrapperPromise = null;
      throw err;
    });
  }
  return _wrapperPromise;
}

/** Test seam: drop the cached wrapper (fault recovery / fresh instance). */
export function resetSketchSolver(): void {
  _wrapperPromise = null;
}

interface PointBuild {
  id: string;
  x: number;
  y: number;
  z: number;
  fixed: boolean;
  opIndex: number;
  field: "start" | "end" | "position" | "center";
  /** Synthetic arc/ellipse endpoints/focus are written through the curve op, not a point field. */
  synthetic?: { arcOp: number; which: "start" | "end" | "focus" };
}

interface EllipseArcBuild {
  opIndex: number;
  centerKey: string;
  focusKey: string;
  startKey: string;
  endKey: string;
  radiusX: number;
  radiusY: number;
  swap: boolean;
  normal: Vec3;
  startAngleDeg: number;
  endAngleDeg: number;
}

interface ArcBuild {
  opIndex: number;
  centerKey: string;
  startKey: string;
  endKey: string;
  radius: number;
  radiusFixed: boolean;
  normal: Vec3;
  xAxis: Vec3;
  yAxis: Vec3;
  startAngleDeg: number;
  endAngleDeg: number;
}

interface CircleBuild {
  opIndex: number;
  centerKey: string;
  radius: number;
  radiusFixed: boolean;
}

interface PlaneFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
  mode: "xy" | "plane";
}

type CurveKind = "line" | "circle" | "arc" | "ellipseArc";
interface ResolvedCurve {
  op: number;
  kind: CurveKind;
}

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const scale3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const norm3 = (a: Vec3): Vec3 => {
  const l = len3(a);
  return l > 0 ? scale3(a, 1 / l) : [0, 0, 0];
};
const finiteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const to2 = (frame: PlaneFrame, p: Vec3): { x: number; y: number } => {
  const d = sub3(p, frame.origin);
  return { x: dot3(d, frame.u), y: dot3(d, frame.v) };
};
const from2 = (frame: PlaneFrame, x: number, y: number): Vec3 =>
  add3(frame.origin, add3(scale3(frame.u, x), scale3(frame.v, y)));

/** Exact port of OCCT gp_Ax2(P, N)'s default XDirection (gp_Ax2.cxx V7_4_0), so addArc's angle conventions round-trip. */
export function gpAx2Basis(normalRaw: Vec3): { normal: Vec3; xAxis: Vec3; yAxis: Vec3 } {
  const normal = norm3(normalRaw);
  const A = normal[0], B = normal[1], C = normal[2];
  const Aabs = Math.abs(A), Babs = Math.abs(B), Cabs = Math.abs(C);
  let d: Vec3;
  if (Babs <= Aabs && Babs <= Cabs) {
    d = Aabs > Cabs ? [-C, 0, A] : [C, 0, -A];
  } else if (Aabs <= Babs && Aabs <= Cabs) {
    d = Babs > Cabs ? [0, -C, B] : [0, C, -B];
  } else {
    d = Aabs > Babs ? [-B, A, 0] : [B, -A, 0];
  }
  const xAxis = norm3(d);
  const yAxis = norm3(cross3(normal, xAxis));
  return { normal, xAxis, yAxis };
}

/** Fits a plane through the referenced points / curve normals, or returns an error reason. */
export function derivePlaneFrame(points: ReadonlyArray<{ x: number; y: number; z: number }>, normals: readonly Vec3[]): { frame: PlaneFrame } | { error: string } {
  const first = points[0];
  const firstPt: Vec3 = [first.x, first.y, first.z];
  let maxPointDist = 0;
  for (const p of points) maxPointDist = Math.max(maxPointDist, len3(sub3([p.x, p.y, p.z], firstPt)));
  const planeTol = 1e-6 * Math.max(1, maxPointDist);

  if (normals.length > 0) {
    const n0 = norm3(normals[0]);
    for (const n of normals.slice(1)) {
      if (Math.abs(dot3(n0, norm3(n))) < 1 - 1e-6) {
        return { error: "referenced circles/arcs do not share one sketch plane (their normals differ)" };
      }
    }
    const zParallel = Math.abs(n0[2]) > 1 - 1e-9;
    if (zParallel) {
      for (const p of points) {
        if (Math.abs(p.z - first.z) > planeTol) {
          return { error: "referenced points are not coplanar with the sketch plane" };
        }
      }
      return { frame: { origin: [0, 0, first.z], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1], mode: "xy" } };
    }
    // Canonical plane-local axes: u = world +X projected onto the plane (world +Y when normal ∥ X), v = n × u.
    let u = sub3([1, 0, 0], scale3(n0, dot3([1, 0, 0], n0)));
    if (len3(u) < 1e-6) u = sub3([0, 1, 0], scale3(n0, dot3([0, 1, 0], n0)));
    u = norm3(u);
    let v = norm3(cross3(n0, u));
    let normal = n0;
    if (v[2] < -1e-9 || (Math.abs(v[2]) <= 1e-9 && normal[2] < 0)) {
      normal = scale3(normal, -1);
      v = scale3(v, -1);
    }
    for (const p of points) {
      if (Math.abs(dot3(sub3([p.x, p.y, p.z], firstPt), normal)) > planeTol) {
        return { error: "referenced points are not coplanar — plane-local solving needs one flat sketch plane" };
      }
    }
    return { frame: { origin: firstPt, u, v, normal, mode: "plane" } };
  }

  const sameZ = points.every((p) => Math.abs(p.z - first.z) <= 1e-6);
  if (sameZ) {
    return { frame: { origin: [0, 0, first.z], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1], mode: "xy" } };
  }
  // Farthest point from p0 gives a stable baseline; a third point farthest from that line gives the normal.
  let p1: Vec3 | null = null;
  let maxD = 0;
  for (const p of points.slice(1)) {
    const q: Vec3 = [p.x, p.y, p.z];
    const d = len3(sub3(q, firstPt));
    if (d > maxD) {
      maxD = d;
      p1 = q;
    }
  }
  if (!p1 || maxD <= 1e-9) return { error: "referenced points are coincident — cannot determine a sketch plane" };
  const dir1 = norm3(sub3(p1, firstPt));
  let normal = [0, 0, 0] as Vec3;
  let bestDist = 0;
  for (const p of points.slice(1)) {
    const q: Vec3 = [p.x, p.y, p.z];
    const d = sub3(q, firstPt);
    const off = sub3(d, scale3(dir1, dot3(d, dir1)));
    const l = len3(off);
    if (l > bestDist) {
      bestDist = l;
      normal = norm3(cross3(dir1, d));
    }
  }
  if (!(bestDist > 1e-9)) return { error: "referenced points are collinear — cannot determine a sketch plane" };
  for (const p of points) {
    const q: Vec3 = [p.x, p.y, p.z];
    if (Math.abs(dot3(sub3(q, firstPt), normal)) > planeTol) {
      return { error: "referenced points are not coplanar — plane-local solving needs one flat sketch plane" };
    }
  }
  // Local u is world +X projected onto the plane (world +Y when the plane is
  // normal to X); v = n x u. Canonicalise the normal's sign from the point
  // order so v points toward world +Z where possible, giving one stable
  // plane-local horizontal/vertical frame for a sketch rather than one that
  // flips with the first three points' winding.
  let u = sub3([1, 0, 0], scale3(normal, dot3([1, 0, 0], normal)));
  if (len3(u) < 1e-6) u = sub3([0, 1, 0], scale3(normal, dot3([0, 1, 0], normal)));
  u = norm3(u);
  let v = norm3(cross3(normal, u));
  if (v[2] < -1e-9 || (Math.abs(v[2]) <= 1e-9 && normal[2] < 0)) {
    normal = scale3(normal, -1);
    v = scale3(v, -1);
  }
  return { frame: { origin: firstPt, u, v, normal, mode: "plane" } };
}

/** A curve that stands for a model edge stays where the model has it. */
const isReference = (op: EditOp): boolean => edgeReferenceOf(op) !== undefined;

function exprBound(op: EditOp, field: string): boolean[] {
  if (isReference(op)) return [true, true, true];
  const e = (op as { exprs?: Record<string, string> }).exprs;
  if (!e) return [false, false, false];
  return [0, 1, 2].map((i) => e[`${field}[${i}]`] !== undefined);
}
function scalarExprBound(op: EditOp, field: string): boolean {
  if (isReference(op) && field === "radius") return true;
  const e = (op as { exprs?: Record<string, string> }).exprs;
  return !!e && e[field] !== undefined;
}

const emptyReport = (status: number, solveMs = 0): SketchSolveReport => ({
  status, dof: null, fullyConstrained: false, conflicts: [], redundant: [], partiallyRedundant: [], solveMs,
});

export interface SketchSolveInput {
  ops: readonly EditOp[];
  constraints: readonly SketchConstraint[];
  drag?: SketchDragRequest;
  /** Document variable values used to resolve constraint `expr` bindings (a failing expression skips that constraint, never crashes). */
  values?: Record<string, number>;
  /** Steps before the solver gives up. Fewer make an answer of "no" quick. */
  maxIterations?: number;
}

/** The constraints in sets that share no curve. */
export function separateSketches(constraints: readonly SketchConstraint[]): number[][] {
  const sets: Array<{ ops: Set<number>; list: number[] }> = [];
  constraints.forEach((c, i) => {
    const ops = sketchConstraintOps(c), joined = sets.filter((s) => ops.some((op) => s.ops.has(op)));
    const one = { ops: new Set([...ops, ...joined.flatMap((s) => [...s.ops])]), list: [...joined.flatMap((s) => s.list), i] };
    sets.splice(0, sets.length, ...sets.filter((s) => !joined.includes(s)), one);
  });
  return sets.map((s) => s.list.sort((a, b) => a - b)).sort((a, b) => a[0]! - b[0]!);
}

/**
 * Solves the sketches of a document. They are solved together when they lie in
 * one plane; otherwise each set of connected curves is solved in its own plane.
 * A set that has no plane leaves its constraints in `skipped`.
 */
export async function solveSketch(input: SketchSolveInput): Promise<SketchSolveResult> {
  const together = await solveOneSketch(input);
  if (together.supported) return together;
  const sets = separateSketches(input.constraints);
  if (sets.length < 2) return together;
  const results: Array<{ list: number[]; r: SketchSolveResult }> = [], dragged = input.drag?.at.op;
  let ops = input.ops;
  for (const list of sets) {
    const constraints = list.map((i) => input.constraints[i]!), { drag, ...rest } = input;
    const holdsDrag = dragged !== undefined && constraints.some((c) => sketchConstraintOps(c).includes(dragged));
    const r = await solveOneSketch({ ...rest, ops, constraints, ...(holdsDrag ? { drag } : {}) });
    if (r.supported) ops = r.ops;
    results.push({ list, r });
  }
  const done = results.filter((x) => x.r.supported);
  if (!done.length) return together;
  const all = (of: (r: SketchSolveReport) => number[]): number[] => done.flatMap((x) => of(x.r.report).map((i) => x.list[i]!)).sort((a, b) => a - b);
  const dof = done.reduce<number | null>((n, x) => (n === null || x.r.report.dof === null ? null : n + x.r.report.dof), 0);
  return {
    supported: true,
    ops: ops as EditOp[],
    report: {
      status: Math.max(...done.map((x) => x.r.report.status)), dof, fullyConstrained: dof === 0,
      conflicts: all((r) => r.conflicts), redundant: all((r) => r.redundant), partiallyRedundant: all((r) => r.partiallyRedundant),
      solveMs: done.reduce((n, x) => n + x.r.report.solveMs, 0),
    },
    skipped: results.flatMap(({ list, r }) => (r.supported ? r.skipped.map((s) => ({ ...s, index: list[s.index]! })) : list.map((index) => ({ index, reason: r.reason ?? "its plane could not be found" })))).sort((a, b) => a.index - b.index),
  };
}

async function solveOneSketch(input: SketchSolveInput): Promise<SketchSolveResult> {
  const { ops, constraints, drag, values } = input;
  const skipMap = new Map<number, string>();
  const skip = (index: number, reason: string): void => {
    if (index >= 0 && !skipMap.has(index)) skipMap.set(index, reason);
  };
  const skippedList = (): Array<{ index: number; reason: string }> =>
    [...skipMap.entries()].sort((a, b) => a[0] - b[0]).map(([index, reason]) => ({ index, reason }));
  // Resolve value-bearing dimension expressions against the document variables
  // BEFORE PlaneGCS runs; `value` remains the last-good numeric cache. An
  // invalid expression skips exactly that constraint.
  const prepared: SketchConstraint[] = constraints.map((c, i) => {
    if ("value" in c && c.expr) {
      const r = evalExpr(c.expr, values ?? {});
      if (!r.ok) {
        skip(i, `constraint expression "${c.expr}" failed: ${r.error}`);
        return { kind: "fixed", at: { op: -1, at: "position" } };
      }
      return { ...c, value: r.value } as SketchConstraint;
    }
    return c;
  });

  const points = new Map<string, PointBuild>();
  const lines = new Map<number, { a: string; b: string }>();
  const circles = new Map<number, CircleBuild>();
  const arcs = new Map<number, ArcBuild>();
  const ellipseArcs = new Map<number, EllipseArcBuild>();
  const normals: Vec3[] = [];
  const fixedKeys = new Set<string>();

  const cloneOps = (): EditOp[] => ops.map((o) => ({ ...o })) as EditOp[];

  const createPoint = (
    opIndex: number,
    field: PointBuild["field"],
    key: string,
    vec: Vec3,
    frozen: boolean,
    synthetic?: PointBuild["synthetic"]
  ): string => {
    if (!points.has(key)) {
      points.set(key, {
        id: `p${points.size}`,
        x: vec[0], y: vec[1], z: vec[2],
        fixed: frozen,
        opIndex,
        field,
        ...(synthetic ? { synthetic } : {}),
      });
    }
    return key;
  };

  const ensureLine = (opIndex: number, constraintIndex: number): { a: string; b: string } | null => {
    if (lines.has(opIndex)) return lines.get(opIndex)!;
    const op = ops[opIndex] as AnyObj;
    if (!op || op.op !== "addLine") {
      skip(constraintIndex, `op${opIndex} (${op?.op ?? "missing"}) is not an addLine`);
      return null;
    }
    const startVec = op.start as Vec3;
    const endVec = op.end as Vec3;
    if (!finiteVec3(startVec) || !finiteVec3(endVec)) {
      skip(constraintIndex, `op${opIndex} addLine has no finite start/end coordinates`);
      return null;
    }
    const bStart = exprBound(op, "start");
    const bEnd = exprBound(op, "end");
    const a = createPoint(opIndex, "start", `${opIndex}:start`, startVec, bStart[0] || bStart[1] || bStart[2]);
    const b = createPoint(opIndex, "end", `${opIndex}:end`, endVec, bEnd[0] || bEnd[1] || bEnd[2]);
    const entry = { a, b };
    lines.set(opIndex, entry);
    return entry;
  };

  const ensureCenter = (opIndex: number, op: AnyObj, constraintIndex: number, label: string): string | null => {
    const center = op.center as Vec3;
    if (!finiteVec3(center)) {
      skip(constraintIndex, `op${opIndex} ${label} has no resolved finite center`);
      return null;
    }
    const b = exprBound(op, "center");
    return createPoint(opIndex, "center", `${opIndex}:center`, center, b[0] || b[1] || b[2]);
  };

  const ensureCircle = (opIndex: number, constraintIndex: number): boolean => {
    if (circles.has(opIndex)) return true;
    const op = ops[opIndex] as AnyObj;
    if (!op || op.op !== "addCircleProfile") {
      skip(constraintIndex, `op${opIndex} (${op?.op ?? "missing"}) is not an addCircleProfile`);
      return false;
    }
    const radius = op.radius;
    if (typeof radius !== "number" || !Number.isFinite(radius) || radius <= 0) {
      skip(constraintIndex, `op${opIndex} addCircleProfile has no positive finite radius`);
      return false;
    }
    const centerKey = ensureCenter(opIndex, op, constraintIndex, "addCircleProfile");
    if (!centerKey) return false;
    if (finiteVec3(op.normal) && len3(op.normal) > 1e-12) normals.push(norm3(op.normal));
    circles.set(opIndex, { opIndex, centerKey, radius, radiusFixed: scalarExprBound(op, "radius") });
    return true;
  };

  const ensureArc = (opIndex: number, constraintIndex: number): boolean => {
    if (arcs.has(opIndex)) return true;
    const op = ops[opIndex] as AnyObj;
    if (!op || op.op !== "addArc") {
      skip(constraintIndex, `op${opIndex} (${op?.op ?? "missing"}) is not an addArc`);
      return false;
    }
    const radius = op.radius;
    const startDeg = op.startAngleDeg;
    const endDeg = op.endAngleDeg;
    if (typeof radius !== "number" || !Number.isFinite(radius) || radius <= 0) {
      skip(constraintIndex, `op${opIndex} addArc has no positive finite radius`);
      return false;
    }
    if (typeof startDeg !== "number" || !Number.isFinite(startDeg) || typeof endDeg !== "number" || !Number.isFinite(endDeg)) {
      skip(constraintIndex, `op${opIndex} addArc has no finite startAngleDeg/endAngleDeg`);
      return false;
    }
    if (!finiteVec3(op.normal) || len3(op.normal) <= 1e-12) {
      skip(constraintIndex, `op${opIndex} addArc has no finite non-zero normal`);
      return false;
    }
    if (scalarExprBound(op, "startAngleDeg") || scalarExprBound(op, "endAngleDeg")) {
      skip(constraintIndex, `op${opIndex} addArc angle expressions are not supported by the sketch solver`);
      return false;
    }
    const centerKey = ensureCenter(opIndex, op, constraintIndex, "addArc");
    if (!centerKey) return false;
    const center = (op.center as Vec3);
    const basis = gpAx2Basis(op.normal as Vec3);
    const pointAt = (deg: number): Vec3 => {
      const a = (deg * Math.PI) / 180;
      return add3(center, add3(scale3(basis.xAxis, radius * Math.cos(a)), scale3(basis.yAxis, radius * Math.sin(a))));
    };
    const startKey = createPoint(opIndex, "start", `${opIndex}:start`, pointAt(startDeg), isReference(op as EditOp), { arcOp: opIndex, which: "start" });
    const endKey = createPoint(opIndex, "end", `${opIndex}:end`, pointAt(endDeg), isReference(op as EditOp), { arcOp: opIndex, which: "end" });
    normals.push(basis.normal);
    arcs.set(opIndex, {
      opIndex,
      centerKey,
      startKey,
      endKey,
      radius,
      radiusFixed: scalarExprBound(op, "radius"),
      normal: basis.normal,
      xAxis: basis.xAxis,
      yAxis: basis.yAxis,
      startAngleDeg: startDeg,
      endAngleDeg: endDeg,
    });
    return true;
  };

  const ensureEllipseArc = (opIndex: number, constraintIndex: number): boolean => {
    if (ellipseArcs.has(opIndex)) return true;
    const op = ops[opIndex] as AnyObj;
    if (!op || op.op !== "addEllipseArc") {
      skip(constraintIndex, `op${opIndex} (${op?.op ?? "missing"}) is not an addEllipseArc`);
      return false;
    }
    const rx = op.radiusX, ry = op.radiusY;
    const startDeg = op.startAngleDeg, endDeg = op.endAngleDeg;
    if (typeof rx !== "number" || !Number.isFinite(rx) || rx <= 0 || typeof ry !== "number" || !Number.isFinite(ry) || ry <= 0) {
      skip(constraintIndex, `op${opIndex} addEllipseArc has no positive finite radiusX/radiusY`);
      return false;
    }
    if (typeof startDeg !== "number" || !Number.isFinite(startDeg) || typeof endDeg !== "number" || !Number.isFinite(endDeg)) {
      skip(constraintIndex, `op${opIndex} addEllipseArc has no finite startAngleDeg/endAngleDeg`);
      return false;
    }
    if (!finiteVec3(op.center) || !finiteVec3(op.normal) || !finiteVec3(op.up) || len3(op.normal) <= 1e-12 || len3(op.up) <= 1e-12) {
      skip(constraintIndex, `op${opIndex} addEllipseArc has no finite center/normal/up`);
      return false;
    }
    if (
      scalarExprBound(op, "radiusX") || scalarExprBound(op, "radiusY") ||
      scalarExprBound(op, "startAngleDeg") || scalarExprBound(op, "endAngleDeg")
    ) {
      skip(constraintIndex, `op${opIndex} addEllipseArc expression-bound radii/angles are not supported by the sketch solver`);
      return false;
    }
    const centerKey = ensureCenter(opIndex, op, constraintIndex, "addEllipseArc");
    if (!centerKey) return false;
    const center = op.center as Vec3;
    const normal = norm3(op.normal as Vec3);
    const uRaw = sub3(op.up as Vec3, scale3(normal, dot3(op.up as Vec3, normal)));
    if (len3(uRaw) <= 1e-12) {
      skip(constraintIndex, `op${opIndex} addEllipseArc up is parallel to normal`);
      return false;
    }
    const u = norm3(uRaw);
    const v = norm3(cross3(normal, u));
    const swap = ry > rx;
    const majorDir = swap ? v : u;
    const c = Math.sqrt(Math.max(0, Math.max(rx, ry) ** 2 - Math.min(rx, ry) ** 2));
    const focusWorld = add3(center, scale3(majorDir, c));
    const pointAt = (deg: number): Vec3 => {
      const a = (deg * Math.PI) / 180;
      return add3(center, add3(scale3(u, rx * Math.cos(a)), scale3(v, ry * Math.sin(a))));
    };
    const focusKey = createPoint(opIndex, "center", `${opIndex}:focus`, focusWorld, false, { arcOp: opIndex, which: "focus" });
    const startKey = createPoint(opIndex, "start", `${opIndex}:start`, pointAt(startDeg), false, { arcOp: opIndex, which: "start" });
    const endKey = createPoint(opIndex, "end", `${opIndex}:end`, pointAt(endDeg), false, { arcOp: opIndex, which: "end" });
    normals.push(normal);
    ellipseArcs.set(opIndex, {
      opIndex,
      centerKey,
      focusKey,
      startKey,
      endKey,
      radiusX: rx,
      radiusY: ry,
      swap,
      normal,
      startAngleDeg: startDeg,
      endAngleDeg: endDeg,
    });
    return true;
  };

  const pointKeyFor = (ref: SketchPointRef, constraintIndex: number): string | null => {
    const op = ops[ref.op] as AnyObj;
    if (!op || !pointSlotOf(op as EditOp, ref.at)) {
      skip(constraintIndex, `op${ref.op} (${op?.op ?? "missing"}) has no "${ref.at}" point`);
      return null;
    }
    const key = `${ref.op}:${ref.at}`;
    if (op.op === "addLine") {
      return ensureLine(ref.op, constraintIndex) ? key : null;
    }
    if (op.op === "addPoint") {
      const vec = op.position as Vec3;
      if (!finiteVec3(vec)) {
        skip(constraintIndex, `op${ref.op} addPoint has no finite position`);
        return null;
      }
      const b = exprBound(op, "position");
      return createPoint(ref.op, "position", key, vec, b[0] || b[1] || b[2]);
    }
    if (op.op === "addCircleProfile") {
      if (!ensureCircle(ref.op, constraintIndex)) return null;
      return points.has(key) ? key : null;
    }
    if (op.op === "addArc") {
      if (!ensureArc(ref.op, constraintIndex)) return null;
      return points.has(key) ? key : null;
    }
    if (op.op === "addEllipseArc") {
      if (!ensureEllipseArc(ref.op, constraintIndex)) return null;
      if (ref.at === "center" || ref.at === "start" || ref.at === "end" || ref.at === "focus") return points.has(key) ? key : null;
      skip(constraintIndex, `op${ref.op} addEllipseArc has no "${ref.at}" point`);
      return null;
    }
    return null;
  };

  const resolveCurve = (ref: { op: number }, constraintIndex: number): ResolvedCurve | null => {
    const op = ops[ref.op] as AnyObj;
    if (!op) {
      skip(constraintIndex, `op${ref.op} (missing) is not a line, arc or circle`);
      return null;
    }
    if (op.op === "addLine") {
      return ensureLine(ref.op, constraintIndex) ? { op: ref.op, kind: "line" } : null;
    }
    if (op.op === "addCircleProfile") {
      return ensureCircle(ref.op, constraintIndex) ? { op: ref.op, kind: "circle" } : null;
    }
    if (op.op === "addArc") {
      return ensureArc(ref.op, constraintIndex) ? { op: ref.op, kind: "arc" } : null;
    }
    if (op.op === "addEllipseArc") {
      return ensureEllipseArc(ref.op, constraintIndex) ? { op: ref.op, kind: "ellipseArc" } : null;
    }
    skip(constraintIndex, `op${ref.op} (${op.op}) is not a line, arc, circle or ellipse arc`);
    return null;
  };

  const lineEntryFor = (ref: { op: number }, constraintIndex: number): { a: string; b: string } | null => {
    const op = ops[ref.op] as AnyObj;
    if (!op || op.op !== "addLine") {
      skip(constraintIndex, `op${ref.op} (${op?.op ?? "missing"}) is not an addLine`);
      return null;
    }
    return ensureLine(ref.op, constraintIndex);
  };

  // Pass 1 — collect every referenced point/line/curve (and `fixed` marks)
  // BEFORE pushing primitives: constraint building must not discover new points.
  interface Resolved {
    a?: string; b?: string; about?: string; line?: number; lineB?: number; value?: number;
    lp1?: string; lp2?: string;
    curve?: ResolvedCurve; curveA?: ResolvedCurve; curveB?: ResolvedCurve;
  }
  const resolved: Resolved[] = prepared.map((c, i): Resolved => {
    switch (c.kind) {
      case "fixed": {
        const key = pointKeyFor(c.at, i);
        if (key) fixedKeys.add(key);
        return key ? { a: key } : {};
      }
      case "coincident":
      case "horizontalPoints":
      case "verticalPoints":
      case "distanceX":
      case "distanceY":
      case "distance": {
        const a = pointKeyFor(c.a, i) ?? undefined;
        const b = pointKeyFor(c.b, i) ?? undefined;
        return { a, b, value: "value" in c ? c.value : undefined };
      }
      case "horizontal":
      case "vertical": {
        const l = lineEntryFor(c.line, i);
        return l ? { line: c.line.op } : {};
      }
      case "equalLength":
      case "parallel":
      case "perpendicular":
      case "angle": {
        const la = lineEntryFor(c.a, i);
        const lb = lineEntryFor(c.b, i);
        return {
          line: la ? c.a.op : undefined,
          lineB: lb ? c.b.op : undefined,
          value: "value" in c ? c.value : undefined,
        };
      }
      case "pointOnLine": {
        const a = pointKeyFor(c.point, i) ?? undefined;
        const l = lineEntryFor(c.line, i);
        return { a, line: l ? c.line.op : undefined };
      }
      case "radius": {
        const curve = resolveCurve(c.entity, i) ?? undefined;
        return { curve, value: c.value };
      }
      case "equalRadius":
      case "tangent": {
        const curveA = resolveCurve(c.a, i) ?? undefined;
        const curveB = resolveCurve(c.b, i) ?? undefined;
        return { curveA, curveB };
      }
      case "pointOnCircle":
      case "pointOnEllipse": {
        const a = pointKeyFor(c.point, i) ?? undefined;
        const curve = resolveCurve(c.curve, i) ?? undefined;
        return { a, curve };
      }
      case "pointLineDistance": {
        const a = pointKeyFor(c.point, i) ?? undefined;
        const l = lineEntryFor(c.line, i);
        return { a, line: l ? c.line.op : undefined, value: c.value };
      }
      case "symmetric": {
        const a = pointKeyFor(c.a, i) ?? undefined;
        const b = pointKeyFor(c.b, i) ?? undefined;
        const l = lineEntryFor(c.line, i);
        return { a, b, line: l ? c.line.op : undefined };
      }
      case "pointSymmetric": {
        const a = pointKeyFor(c.a, i) ?? undefined;
        const b = pointKeyFor(c.b, i) ?? undefined;
        const about = pointKeyFor(c.about, i) ?? undefined;
        return { a, b, about };
      }
      case "pointOnPerpBisector": {
        const a = pointKeyFor(c.point, i) ?? undefined;
        const l = lineEntryFor(c.line, i);
        return { a, line: l ? c.line.op : undefined };
      }
      case "diameter": {
        const curve = resolveCurve(c.entity, i) ?? undefined;
        return { curve, value: c.value };
      }
      case "arcLength": {
        const curve = resolveCurve(c.entity, i) ?? undefined;
        return { curve, value: c.value };
      }
      case "midpoint": {
        const p = pointKeyFor(c.point, i) ?? undefined;
        const l = lineEntryFor(c.line, i);
        return p && l ? { a: l.a, b: l.b, about: p } : {};
      }
      case "collinear": {
        const p = pointKeyFor(c.point, i) ?? undefined;
        const pa = pointKeyFor(c.a, i) ?? undefined;
        const pb = pointKeyFor(c.b, i) ?? undefined;
        return { a: p, lp1: pa, lp2: pb };
      }
      case "concentric": {
        const curveA = resolveCurve(c.a, i) ?? undefined;
        const curveB = resolveCurve(c.b, i) ?? undefined;
        return { curveA, curveB };
      }
    }
  });

  if (points.size === 0) {
    return {
      supported: false,
      reason: "no sketched geometry: constraints reference no addLine/addPoint/addArc/addCircleProfile point",
      ops: cloneOps(),
      report: emptyReport(3),
      skipped: skippedList(),
    };
  }

  let dragKey: string | null = null;
  let dragLocal: { x: number; y: number } | null = null;

  // Planarity gate: shared-Z sketches keep the world XY frame; tilted
  // coplanar sketches get a derived plane-local frame; non-coplanar or
  // collinear points/curves are refused with a reason.
  const solved = derivePlaneFrame([...points.values()], normals);
  if ("error" in solved) {
    return {
      supported: false,
      reason: solved.error,
      ops: cloneOps(),
      report: emptyReport(2),
      skipped: skippedList(),
    };
  }
  const frame = solved.frame;

  if (drag) {
    if (!drag.at || typeof drag.at.op !== "number" || !Number.isInteger(drag.at.op) || drag.at.op < 0 || !finiteVec3(drag.target)) {
      return {
        supported: false,
        reason: "drag must be {at: {op, at}, target: [x,y,z]} with a finite target vector",
        ops: cloneOps(),
        report: emptyReport(3),
        skipped: skippedList(),
      };
    }
    const key = pointKeyFor(drag.at, -1);
    if (!key) {
      return {
        supported: false,
        reason: `drag point op${drag.at.op}.${drag.at.at} does not resolve to a sketch point`,
        ops: cloneOps(),
        report: emptyReport(3),
        skipped: skippedList(),
      };
    }
    const point = points.get(key)!;
    if (fixedKeys.has(key)) {
      return {
        supported: false,
        reason: `drag point op${drag.at.op}.${drag.at.at} is marked fixed; remove the fixed constraint first`,
        ops: cloneOps(),
        report: emptyReport(3),
        skipped: skippedList(),
      };
    }
    if (!point.synthetic) {
      const bound = exprBound(ops[point.opIndex], point.field);
      if (bound[0] || bound[1] || bound[2]) {
        return {
          supported: false,
          reason: `drag point op${drag.at.op}.${drag.at.at} is expression-bound; change the expression/variable instead`,
          ops: cloneOps(),
          report: emptyReport(3),
          skipped: skippedList(),
        };
      }
    }
    dragKey = key;
    dragLocal = to2(frame, drag.target);
  }

  // Pass 2 — primitives, then constraints (ids `c<index>` map back to list indices).
  const prims: AnyObj[] = [];
  const localPoint = (p: PointBuild): { x: number; y: number } => {
    const l = to2(frame, [p.x, p.y, p.z]);
    return l;
  };
  for (const [key, p] of points) {
    const local = localPoint(p);
    prims.push({
      id: p.id,
      type: "point",
      x: local.x,
      y: local.y,
      fixed: p.fixed || fixedKeys.has(key),
    });
  }
  for (const [opIndex, l] of lines) {
    prims.push({ id: `l${opIndex}`, type: "line", p1_id: points.get(l.a)!.id, p2_id: points.get(l.b)!.id });
  }
  for (const [opIndex, c] of circles) {
    prims.push({ id: `c${opIndex}`, type: "circle", c_id: points.get(c.centerKey)!.id, radius: c.radius });
    if (c.radiusFixed) {
      prims.push({ id: `fix_r${opIndex}`, type: "circle_radius", c_id: `c${opIndex}`, radius: c.radius });
    }
  }
  for (const [opIndex, a] of arcs) {
    const centerP = points.get(a.centerKey)!;
    const startP = points.get(a.startKey)!;
    const endP = points.get(a.endKey)!;
    const c2 = to2(frame, [centerP.x, centerP.y, centerP.z]);
    const s2 = to2(frame, [startP.x, startP.y, startP.z]);
    const e2 = to2(frame, [endP.x, endP.y, endP.z]);
    const startAngle = Math.atan2(s2.y - c2.y, s2.x - c2.x);
    const endAngle = Math.atan2(e2.y - c2.y, e2.x - c2.x);
    prims.push({
      id: `a${opIndex}`,
      type: "arc",
      c_id: centerP.id,
      start_id: startP.id,
      end_id: endP.id,
      radius: a.radius,
      start_angle: startAngle,
      end_angle: endAngle,
    });
    prims.push({ id: `rules_a${opIndex}`, type: "arc_rules", a_id: `a${opIndex}` });
    if (a.radiusFixed) {
      prims.push({ id: `fix_r${opIndex}`, type: "arc_radius", a_id: `a${opIndex}`, radius: a.radius });
    }
  }
  for (const [opIndex, e] of ellipseArcs) {
    const centerP = points.get(e.centerKey)!;
    const focusP = points.get(e.focusKey)!;
    const startP = points.get(e.startKey)!;
    const endP = points.get(e.endKey)!;
    const c2 = to2(frame, [centerP.x, centerP.y, centerP.z]);
    const f2 = to2(frame, [focusP.x, focusP.y, focusP.z]);
    const s2 = to2(frame, [startP.x, startP.y, startP.z]);
    const en2 = to2(frame, [endP.x, endP.y, endP.z]);
    const major = Math.max(e.radiusX, e.radiusY);
    const minor = Math.min(e.radiusX, e.radiusY);
    const fdx = f2.x - c2.x, fdy = f2.y - c2.y;
    const fLen = Math.hypot(fdx, fdy);
    // PlaneGCS parameterises the ellipse from center->focus1 as its major +X
    // axis; derive each endpoint's parameter in the solver-local coords from its
    // actual position so frame/op-normal sign flips stay consistent.
    const paramAngle = (p: { x: number; y: number }): number => {
      const dx = p.x - c2.x, dy = p.y - c2.y;
      if (fLen < 1e-12) return Math.atan2(dy, dx);
      const mx = fdx / fLen, my = fdy / fLen;
      const cosT = (dx * mx + dy * my) / Math.max(1e-12, major);
      const sinT = (dx * -my + dy * mx) / Math.max(1e-12, minor);
      return Math.atan2(sinT, cosT);
    };
    prims.push({
      id: `el${opIndex}`,
      type: "arc_of_ellipse",
      c_id: centerP.id,
      focus1_id: focusP.id,
      start_id: startP.id,
      end_id: endP.id,
      radmin: minor,
      start_angle: paramAngle(s2),
      end_angle: paramAngle(en2),
    });
    prims.push({ id: `rules_el${opIndex}`, type: "arc_of_ellipse_rules", a_id: `el${opIndex}` });
  }

  const constraintIdToIndex = new Map<string, number>();
  const pid = (key: string | undefined): string => points.get(key!)!.id;
  const tangentPrim = (id: string, ca: ResolvedCurve, cb: ResolvedCurve): AnyObj | null => {
    const a = ca.kind, b = cb.kind;
    if (a === "line" && b === "circle") return { id, type: "tangent_lc", l_id: `l${ca.op}`, c_id: `c${cb.op}` };
    if (a === "circle" && b === "line") return { id, type: "tangent_lc", l_id: `l${cb.op}`, c_id: `c${ca.op}` };
    if (a === "line" && b === "arc") return { id, type: "tangent_la", l_id: `l${ca.op}`, a_id: `a${cb.op}` };
    if (a === "arc" && b === "line") return { id, type: "tangent_la", l_id: `l${cb.op}`, a_id: `a${ca.op}` };
    if (a === "circle" && b === "circle") return { id, type: "tangent_cc", c1_id: `c${ca.op}`, c2_id: `c${cb.op}` };
    if (a === "circle" && b === "arc") return { id, type: "tangent_ca", c_id: `c${ca.op}`, a_id: `a${cb.op}` };
    if (a === "arc" && b === "circle") return { id, type: "tangent_ca", c_id: `c${cb.op}`, a_id: `a${ca.op}` };
    if (a === "arc" && b === "arc") return { id, type: "tangent_aa", a1_id: `a${ca.op}`, a2_id: `a${cb.op}` };
    return null;
  };
  const equalRadiusPrim = (id: string, ca: ResolvedCurve, cb: ResolvedCurve): AnyObj | null => {
    const a = ca.kind, b = cb.kind;
    if (a === "circle" && b === "circle") return { id, type: "equal_radius_cc", c1_id: `c${ca.op}`, c2_id: `c${cb.op}` };
    if (a === "arc" && b === "arc") return { id, type: "equal_radius_aa", a1_id: `a${ca.op}`, a2_id: `a${cb.op}` };
    if (a === "circle" && b === "arc") return { id, type: "equal_radius_ca", c1_id: `c${ca.op}`, a2_id: `a${cb.op}` };
    if (a === "arc" && b === "circle") return { id, type: "equal_radius_ca", c1_id: `c${cb.op}`, a2_id: `a${ca.op}` };
    return null;
  };

  // Two curves that meet at a shared end are held tangent by their directions
  // there. The distance form (`tangent_aa` and its kin) says nothing new to
  // first order once the ends meet, so the solver calls it redundant.
  const isEnd = (r: SketchPointRef): boolean => r.at === "start" || r.at === "end";
  const sharedEnd = (a: number, b: number): SketchPointRef[] | null => {
    for (const c of prepared) {
      if (c.kind !== "coincident" || !isEnd(c.a) || !isEnd(c.b)) continue;
      if (c.a.op === a && c.b.op === b) return [c.a, c.b];
      if (c.b.op === a && c.a.op === b) return [c.b, c.a];
    }
    return null;
  };
  const smoothPrim = (id: string, ca: ResolvedCurve, cb: ResolvedCurve): AnyObj | null => {
    const at = sharedEnd(ca.op, cb.op);
    if (!at || [ca, cb].some((c) => c.kind !== "line" && c.kind !== "arc")) return null;
    const along = (c: ResolvedCurve, ref: SketchPointRef): [number, number] => {
      const line = lines.get(c.op), arc = arcs.get(c.op);
      const local = (key: string): [number, number] => { const p = localPoint(points.get(key)!); return [p.x, p.y]; };
      if (line) { const p = local(line.a), q = local(line.b); return [q[0] - p[0], q[1] - p[1]]; }
      const m = local(arc!.centerKey), p = local(ref.at === "start" ? arc!.startKey : arc!.endKey);
      return [m[1] - p[1], p[0] - m[0]];
    };
    const u = along(ca, at[0]), v = along(cb, at[1]);
    return { id, type: "angle_via_point", crv1_id: `${ca.kind === "line" ? "l" : "a"}${ca.op}`, crv2_id: `${cb.kind === "line" ? "l" : "a"}${cb.op}`, p_id: pid(`${at[0].op}:${at[0].at}`), angle: u[0] * v[0] + u[1] * v[1] >= 0 ? 0 : Math.PI };
  };

  prepared.forEach((c, i) => {
    if (c.kind === "fixed") return;
    const r = resolved[i];
    // Constraint primitive ids must not reuse a geometry primitive's namespace
    // (`c${op}` is a circle, `l${op}` a line, `a${op}` an arc, `el${op}` an
    // ellipse); a `c${i}` id collided with the circle at op index i.
    const id = `k${i}`;
    let prim: AnyObj = null;
    switch (c.kind) {
      case "coincident":
        if (r.a && r.b) prim = { id, type: "p2p_coincident", p1_id: pid(r.a), p2_id: pid(r.b) };
        break;
      case "horizontal":
        if (r.line !== undefined) prim = { id, type: "horizontal_l", l_id: `l${r.line}` };
        break;
      case "vertical":
        if (r.line !== undefined) prim = { id, type: "vertical_l", l_id: `l${r.line}` };
        break;
      case "horizontalPoints":
        if (r.a && r.b) prim = { id, type: "horizontal_pp", p1_id: pid(r.a), p2_id: pid(r.b) };
        break;
      case "verticalPoints":
        if (r.a && r.b) prim = { id, type: "vertical_pp", p1_id: pid(r.a), p2_id: pid(r.b) };
        break;
      case "distanceX":
        if (r.a && r.b) prim = { id, type: "difference", param2: { o_id: pid(r.b), prop: "x" }, param1: { o_id: pid(r.a), prop: "x" }, difference: r.value };
        break;
      case "distanceY":
        if (r.a && r.b) prim = { id, type: "difference", param2: { o_id: pid(r.b), prop: "y" }, param1: { o_id: pid(r.a), prop: "y" }, difference: r.value };
        break;
      case "distance":
        if (r.a && r.b) prim = { id, type: "p2p_distance", p1_id: pid(r.a), p2_id: pid(r.b), distance: r.value };
        break;
      case "equalLength":
        if (r.line !== undefined && r.lineB !== undefined) prim = { id, type: "equal_length", l1_id: `l${r.line}`, l2_id: `l${r.lineB}` };
        break;
      case "parallel":
        if (r.line !== undefined && r.lineB !== undefined) prim = { id, type: "parallel", l1_id: `l${r.line}`, l2_id: `l${r.lineB}` };
        break;
      case "perpendicular":
        if (r.line !== undefined && r.lineB !== undefined) prim = { id, type: "perpendicular_ll", l1_id: `l${r.line}`, l2_id: `l${r.lineB}` };
        break;
      case "angle":
        if (r.line !== undefined && r.lineB !== undefined) prim = { id, type: "l2l_angle_ll", l1_id: `l${r.line}`, l2_id: `l${r.lineB}`, angle: (r.value ?? 0) * Math.PI / 180 };
        break;
      case "pointOnLine":
        if (r.a && r.line !== undefined) prim = { id, type: "point_on_line_pl", p_id: pid(r.a), l_id: `l${r.line}` };
        break;
      case "radius":
        if (r.curve?.kind === "circle") prim = { id, type: "circle_radius", c_id: `c${r.curve.op}`, radius: r.value };
        else if (r.curve?.kind === "arc") prim = { id, type: "arc_radius", a_id: `a${r.curve.op}`, radius: r.value };
        else if (r.curve) skip(i, `radius needs an arc or circle, got addLine op${r.curve.op}`);
        break;
      case "equalRadius":
        if (r.curveA && r.curveB) {
          prim = equalRadiusPrim(id, r.curveA, r.curveB);
          if (!prim) skip(i, "equalRadius needs two arcs/circles");
        }
        break;
      case "tangent":
        if (r.curveA && r.curveB) {
          prim = smoothPrim(id, r.curveA, r.curveB) ?? tangentPrim(id, r.curveA, r.curveB);
          if (!prim) skip(i, "tangent needs at least one arc or circle");
        }
        break;
      case "pointOnCircle":
        if (r.a && r.curve?.kind === "circle") prim = { id, type: "point_on_circle", p_id: pid(r.a), c_id: `c${r.curve.op}` };
        else if (r.a && r.curve?.kind === "arc") prim = { id, type: "point_on_arc", p_id: pid(r.a), a_id: `a${r.curve.op}` };
        else if (r.curve) skip(i, `pointOnCircle needs an arc or circle, got op${r.curve.op}`);
        break;
      case "pointOnEllipse":
        if (r.a && r.curve?.kind === "ellipseArc") prim = { id, type: "point_on_ellipse", p_id: pid(r.a), e_id: `el${r.curve.op}` };
        else if (r.curve) skip(i, `pointOnEllipse needs an addEllipseArc, got op${r.curve.op}`);
        break;
      case "pointLineDistance":
        if (r.a && r.line !== undefined) prim = { id, type: "p2l_distance", p_id: pid(r.a), l_id: `l${r.line}`, distance: r.value };
        break;
      case "symmetric":
        if (r.a && r.b && r.line !== undefined) prim = { id, type: "p2p_symmetric_ppl", p1_id: pid(r.a), p2_id: pid(r.b), l_id: `l${r.line}` };
        break;
      case "pointSymmetric":
        if (r.a && r.b && r.about !== undefined) prim = { id, type: "p2p_symmetric_ppp", p1_id: pid(r.a), p2_id: pid(r.b), p_id: pid(r.about) };
        break;
      case "pointOnPerpBisector":
        if (r.a && r.line !== undefined) prim = { id, type: "point_on_perp_bisector_pl", p_id: pid(r.a), l_id: `l${r.line}` };
        break;
      case "arcLength":
        if (r.curve?.kind === "arc") prim = { id, type: "arc_length", a_id: `a${r.curve.op}`, dist: r.value };
        else if (r.curve) skip(i, `arcLength needs an addArc, got ${r.curve.kind} (op${r.curve.op})`);
        break;
      case "diameter":
        if (r.curve?.kind === "circle") prim = { id, type: "circle_diameter", c_id: `c${r.curve.op}`, diameter: r.value };
        else if (r.curve?.kind === "arc") prim = { id, type: "arc_diameter", a_id: `a${r.curve.op}`, diameter: r.value };
        else if (r.curve) skip(i, `diameter needs an arc or circle, got addLine op${r.curve.op}`);
        break;
      case "midpoint":
        if (r.a && r.b && r.about) prim = { id, type: "p2p_symmetric_ppp", p1_id: pid(r.a), p2_id: pid(r.b), p_id: pid(r.about) };
        break;
      case "collinear":
        if (r.a && r.lp1 && r.lp2) prim = { id, type: "point_on_line_ppp", p_id: pid(r.a), lp1_id: pid(r.lp1), lp2_id: pid(r.lp2) };
        break;
      case "concentric": {
        if (r.curveA && r.curveB) {
          const center = (curve: ResolvedCurve): string | null => {
            if (curve.kind === "circle" || curve.kind === "arc" || curve.kind === "ellipseArc") return `${curve.op}:center`;
            return null;
          };
          const ca = center(r.curveA), cb = center(r.curveB);
          if (ca && cb) prim = { id, type: "p2p_coincident", p1_id: pid(ca), p2_id: pid(cb) };
          else skip(i, "concentric needs two arcs, circles or ellipse arcs");
        }
        break;
      }
    }
    if (prim) {
      prims.push(prim);
      constraintIdToIndex.set(id, i);
    }
  });

  if (dragKey && dragLocal) {
    const p = points.get(dragKey)!;
    prims.push({ id: "drag_x", type: "coordinate_x", p_id: p.id, x: dragLocal.x });
    prims.push({ id: "drag_y", type: "coordinate_y", p_id: p.id, y: dragLocal.y });
  }

  const wrapper = await getWrapper();
  wrapper.clear_data();
  wrapper.push_primitives_and_params(prims);
  const t0 = Date.now();
  wrapper.set_max_iterations(input.maxIterations ?? 100);
  let status: number = wrapper.solve();
  // The default method (DogLeg, 2) stalls on some sketches that do have a solution, such as an outline of near-tangent
  // arcs. BFGS (0) needs more steps but gets there, so it has a go before the answer is "no".
  if (status === 2 && input.maxIterations === undefined && !wrapper.has_gcs_conflicting_constraints()) {
    wrapper.set_max_iterations(1000);
    if (wrapper.solve(0) === 0) status = 0;
  }
  const solveMs = Date.now() - t0;
  const solvedPrims = wrapper.sketch_index.get_primitives() as AnyObj[];
  const solvedById = new Map<string, AnyObj>(solvedPrims.filter((p) => p.type === "point").map((p) => [p.id, p]));

  let dof: number | null = null;
  try {
    dof = wrapper.gcs.dof();
  } catch {
    dof = null;
  }
  const mapIds = (ids: string[]): number[] =>
    ids.map((cid) => constraintIdToIndex.get(cid)).filter((v): v is number => v !== undefined).sort((x, y) => x - y);
  const rawConflicts = (wrapper.get_gcs_conflicting_constraints() ?? []) as string[];
  const dragConflict = !!dragKey && rawConflicts.some((cid) => cid === "drag_x" || cid === "drag_y");
  const rawStatus = Number(status);
  const report: SketchSolveReport = {
    status: dragConflict && (rawStatus === 0 || rawStatus === 1) ? 2 : rawStatus,
    dof,
    fullyConstrained: dof === 0,
    planeMode: frame.mode,
    conflicts: mapIds(rawConflicts),
    redundant: mapIds(wrapper.get_gcs_redundant_constraints() ?? []),
    partiallyRedundant: mapIds(wrapper.get_gcs_partially_redundant_constraints() ?? []),
    solveMs,
  };

  const outOps = cloneOps();
  // Write back only on a clean solve; a conflict/failure leaves numbers as-is.
  if ((report.status === 0 || report.status === 1) && report.conflicts.length === 0) {
    wrapper.apply_solution();
    const solvedAfter = wrapper.sketch_index.get_primitives() as AnyObj[];
    const solvedPoints = new Map<string, AnyObj>(solvedAfter.filter((p) => p.type === "point").map((p) => [p.id, p]));
    const solvedCircles = new Map<string, AnyObj>(solvedAfter.filter((p) => p.type === "circle").map((p) => [p.id, p]));
    const solvedArcs = new Map<string, AnyObj>(solvedAfter.filter((p) => p.type === "arc").map((p) => [p.id, p]));
    const solvedEllipses = new Map<string, AnyObj>(solvedAfter.filter((p) => p.type === "arc_of_ellipse").map((p) => [p.id, p]));

    for (const p of points.values()) {
      if (p.synthetic) continue;
      const s = solvedPoints.get(p.id) ?? solvedById.get(p.id);
      if (!s) continue;
      const field = p.field;
      const op = outOps[p.opIndex] as AnyObj;
      const bound = exprBound(ops[p.opIndex], field);
      const cur = [...(op[field] as Vec3)] as Vec3;
      if (frame.mode === "xy") {
        if (!bound[0]) cur[0] = s.x;
        if (!bound[1]) cur[1] = s.y;
      } else {
        const world = from2(frame, s.x, s.y);
        if (!bound[0]) cur[0] = world[0];
        if (!bound[1]) cur[1] = world[1];
        if (!bound[2]) cur[2] = world[2];
      }
      op[field] = cur;
    }
    for (const c of circles.values()) {
      const sc = solvedCircles.get(`c${c.opIndex}`);
      if (!sc || c.radiusFixed) continue;
      const op = outOps[c.opIndex] as AnyObj;
      op.radius = Math.abs(sc.radius);
    }
    const normalizeDeg = (deg: number): number => ((deg % 360) + 360) % 360;
    for (const a of arcs.values()) {
      const op = outOps[a.opIndex] as AnyObj;
      const centerP = points.get(a.centerKey)!;
      const startP = points.get(a.startKey)!;
      const endP = points.get(a.endKey)!;
      const sc = solvedPoints.get(centerP.id);
      const ss = solvedPoints.get(startP.id);
      const se = solvedPoints.get(endP.id);
      const solvedArc = solvedArcs.get(`a${a.opIndex}`);
      if (!sc || !ss || !se) continue;
      if (!a.radiusFixed && solvedArc) op.radius = Math.abs(solvedArc.radius);
      const angleOf = (s: AnyObj): number => {
        const dx = s.x - sc.x;
        const dy = s.y - sc.y;
        const worldVec = add3(scale3(frame.u, dx), scale3(frame.v, dy));
        return (Math.atan2(dot3(worldVec, a.yAxis), dot3(worldVec, a.xAxis)) * 180) / Math.PI;
      };
      op.startAngleDeg = normalizeDeg(angleOf(ss));
      op.endAngleDeg = normalizeDeg(angleOf(se));
    }
    for (const e of ellipseArcs.values()) {
      const op = outOps[e.opIndex] as AnyObj;
      const sc = solvedPoints.get(points.get(e.centerKey)!.id);
      const sf = solvedPoints.get(points.get(e.focusKey)!.id);
      const ss = solvedPoints.get(points.get(e.startKey)!.id);
      const se = solvedPoints.get(points.get(e.endKey)!.id);
      const solvedEl = solvedEllipses.get(`el${e.opIndex}`);
      if (!sc || !sf || !ss || !se) continue;
      const radmin = solvedEl && Number.isFinite(solvedEl.radmin) ? Math.abs(solvedEl.radmin) : Math.min(e.radiusX, e.radiusY);
      const cdx = sf.x - sc.x, cdy = sf.y - sc.y;
      const cLen = Math.hypot(cdx, cdy);
      const centerWorld = from2(frame, sc.x, sc.y);
      if (cLen < 1e-12) {
        // Degenerate circle-like ellipse: keep orientation, both radii = radmin.
        op.center = centerWorld;
        op.radiusX = radmin;
        op.radiusY = radmin;
        op.startAngleDeg = normalizeDeg(e.startAngleDeg);
        op.endAngleDeg = normalizeDeg(e.endAngleDeg);
        continue;
      }
      const majorWorld = norm3(add3(scale3(frame.u, cdx), scale3(frame.v, cdy)));
      // For the swapped case (radiusY is the major axis) choose the `up` sign
      // so normal × up = +majorWorld: up = majorWorld × normal.
      const minorWorld = norm3(cross3(majorWorld, e.normal));
      const majorRadius = Math.sqrt(cLen * cLen + radmin * radmin);
      const minorRadius = radmin;
      const up = e.swap ? minorWorld : majorWorld;
      const vDir = norm3(cross3(e.normal, up));
      const radiusX = e.swap ? minorRadius : majorRadius;
      const radiusY = e.swap ? majorRadius : minorRadius;
      const vecWorld = (s: AnyObj): Vec3 => sub3(from2(frame, s.x, s.y), centerWorld);
      const angleOfPoint = (s: AnyObj): number => {
        const d = vecWorld(s);
        const cosT = dot3(d, up) / Math.max(1e-12, radiusX);
        const sinT = dot3(d, vDir) / Math.max(1e-12, radiusY);
        return normalizeDeg((Math.atan2(sinT, cosT) * 180) / Math.PI);
      };
      op.center = centerWorld;
      op.up = up;
      op.radiusX = radiusX;
      op.radiusY = radiusY;
      op.startAngleDeg = angleOfPoint(ss);
      op.endAngleDeg = angleOfPoint(se);
    }
  }

  return { supported: true, ops: outOps, report, skipped: skippedList() };
}
