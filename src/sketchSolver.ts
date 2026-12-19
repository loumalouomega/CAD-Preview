import type { EditOp, Vec3 } from "./editOps";
import type { SketchConstraint, SketchPointRef, SketchLineRef } from "./sketchConstraints";
import { pointSlotOf } from "./sketchConstraints";
import { importRuntimePackage } from "./runtimePackage";

/**
 * Sketch solver service (roadmap "Constrained 2D sketches", Phase 1): wraps
 * FreeCAD's PlaneGCS (via @salusoft89/planegcs, LGPL-2.0-or-later) in the
 * kernel worker. Geometry comes from existing ops (`addLine`/`addPoint` —
 * the Phase-1 sketched entities); constraints come from the edits sidecar.
 * Solving reads the ops' CURRENT resolved numbers, treats an
 * expression-bound component as fixed (framing rule), and writes solved
 * coordinates back into the ops' own numeric fields — but only on a clean
 * solve (status Success/Converged and no named conflicts): a conflicting
 * sketch keeps its numbers untouched and reports the conflict instead.
 *
 * Phase-2 planar scope: points that all share one Z solve in the world XY
 * frame exactly as Phase 1 did; any other coplanar point set derives a
 * plane-local frame (u = world +X projected onto the fitted plane — world +Y
 * when the plane normal is parallel to +X; v = n × u) and solves there, so
 * horizontal/vertical/distanceX/distanceY/angle are interpreted in that
 * local frame and the solved points are written back in 3-D on the plane.
 * Non-coplanar or collinear point sets report `supported: false` with a
 * reason instead of guessing a projection. Phase 2 adds parallel,
 * perpendicular, angle and pointOnLine kinds; arcs/circles, tangency/radius
 * and dragging remain later increments.
 */

export interface SketchSolveReport {
  /** PlaneGCS SolveStatus: 0 Success, 1 Converged, 2 Failed, 3 Invalid. */
  status: number;
  dof: number | null;
  fullyConstrained: boolean;
  /** "xy" keeps the world-XY frame (shared Z, Phase 1 behaviour); "plane" is a derived plane-local frame for a tilted coplanar sketch. */
  planeMode?: "xy" | "plane";
  /** Constraint indices (into the input list) the solver names as conflicting. */
  conflicts: number[];
  redundant: number[];
  partiallyRedundant: number[];
  solveMs: number;
}

export interface SketchSolveResult {
  supported: boolean;
  reason?: string;
  /** Ops with solved coordinates written back (clones; unchanged unless the solve was clean). */
  ops: EditOp[];
  report: SketchSolveReport;
  /** Constraints skipped because their op/slot is outside Phase-1 geometry. */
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
}

interface PlaneFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
  mode: "xy" | "plane";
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
const to2 = (frame: PlaneFrame, p: Vec3): { x: number; y: number } => {
  const d = sub3(p, frame.origin);
  return { x: dot3(d, frame.u), y: dot3(d, frame.v) };
};
const from2 = (frame: PlaneFrame, x: number, y: number): Vec3 =>
  add3(frame.origin, add3(scale3(frame.u, x), scale3(frame.v, y)));

/** Fits a plane through the referenced points, or returns an error reason. */
function derivePlaneFrame(points: readonly PointBuild[]): { frame: PlaneFrame } | { error: string } {
  const first = points[0];
  const sameZ = points.every((p) => Math.abs(p.z - first.z) <= 1e-6);
  if (sameZ) {
    return { frame: { origin: [0, 0, first.z], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1], mode: "xy" } };
  }
  const p0: Vec3 = [first.x, first.y, first.z];
  // Farthest point from p0 gives a stable baseline; a third point farthest from that line gives the normal.
  let p1: Vec3 | null = null;
  let maxD = 0;
  for (const p of points.slice(1)) {
    const q: Vec3 = [p.x, p.y, p.z];
    const d = len3(sub3(q, p0));
    if (d > maxD) {
      maxD = d;
      p1 = q;
    }
  }
  if (!p1 || maxD <= 1e-9) return { error: "referenced points are coincident — cannot determine a sketch plane" };
  const dir1 = norm3(sub3(p1, p0));
  let normal = [0, 0, 0] as Vec3;
  let bestDist = 0;
  for (const p of points.slice(1)) {
    const q: Vec3 = [p.x, p.y, p.z];
    const d = sub3(q, p0);
    const off = sub3(d, scale3(dir1, dot3(d, dir1)));
    const l = len3(off);
    if (l > bestDist) {
      bestDist = l;
      normal = norm3(cross3(dir1, d));
    }
  }
  if (!(bestDist > 1e-9)) return { error: "referenced points are collinear — cannot determine a sketch plane" };
  const planeTol = 1e-6 * Math.max(1, maxD);
  for (const p of points) {
    const q: Vec3 = [p.x, p.y, p.z];
    if (Math.abs(dot3(sub3(q, p0), normal)) > planeTol) {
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
  return { frame: { origin: p0, u, v, normal, mode: "plane" } };
}

function exprBound(op: EditOp, field: string): boolean[] {
  const e = (op as { exprs?: Record<string, string> }).exprs;
  if (!e) return [false, false, false];
  return [0, 1, 2].map((i) => e[`${field}[${i}]`] !== undefined);
}

const emptyReport = (status: number, solveMs = 0): SketchSolveReport => ({
  status, dof: null, fullyConstrained: false, conflicts: [], redundant: [], partiallyRedundant: [], solveMs,
});

export async function solveSketch(input: {
  ops: readonly EditOp[];
  constraints: readonly SketchConstraint[];
}): Promise<SketchSolveResult> {
  const { ops, constraints } = input;
  const skipped: Array<{ index: number; reason: string }> = [];
  const points = new Map<string, PointBuild>();
  const lines = new Map<number, { a: string; b: string }>();
  const fixedKeys = new Set<string>();

  const pointKeyFor = (ref: SketchPointRef, constraintIndex: number): string | null => {
    const op = ops[ref.op];
    if (!op || !pointSlotOf(op, ref.at)) {
      skipped.push({ index: constraintIndex, reason: `op${ref.op} (${op?.op ?? "missing"}) has no "${ref.at}" point` });
      return null;
    }
    const key = `${ref.op}:${ref.at}`;
    if (!points.has(key)) {
      const vec: Vec3 = ref.at === "position" ? (op as { position: Vec3 }).position
        : ref.at === "start" ? (op as { start: Vec3 }).start
        : (op as { end: Vec3 }).end;
      const bound = exprBound(op, ref.at);
      points.set(key, {
        id: `p${points.size}`,
        x: vec[0], y: vec[1], z: vec[2],
        fixed: bound[0] || bound[1] || bound[2],
        opIndex: ref.op,
      });
    }
    return key;
  };
  const lineEntryFor = (ref: SketchLineRef, constraintIndex: number): { a: string; b: string } | null => {
    if (lines.has(ref.op)) return lines.get(ref.op)!;
    const op = ops[ref.op];
    if (!op || op.op !== "addLine") {
      skipped.push({ index: constraintIndex, reason: `op${ref.op} (${op?.op ?? "missing"}) is not an addLine` });
      return null;
    }
    const a = pointKeyFor({ op: ref.op, at: "start" }, constraintIndex);
    const b = pointKeyFor({ op: ref.op, at: "end" }, constraintIndex);
    if (!a || !b) return null;
    const entry = { a, b };
    lines.set(ref.op, entry);
    return entry;
  };

  // Pass 1 — collect every referenced point/line (and `fixed` marks) BEFORE
  // pushing primitives: constraint building must not discover new points.
  interface Resolved {
    a?: string; b?: string; line?: number; lineB?: number; value?: number;
  }
  const resolved: Resolved[] = constraints.map((c, i): Resolved => {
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
    }
  });

  if (points.size === 0) {
    return {
      supported: false,
      reason: "no sketched geometry: constraints reference no addLine/addPoint point",
      ops: ops.map((o) => ({ ...o })),
      report: emptyReport(3),
      skipped,
    };
  }

  // Planarity gate: shared-Z sketches keep the world XY frame; tilted
  // coplanar sketches get a derived plane-local frame; non-coplanar or
  // collinear points are refused with a reason.
  const solved = derivePlaneFrame([...points.values()]);
  if ("error" in solved) {
    return {
      supported: false,
      reason: solved.error,
      ops: ops.map((o) => ({ ...o })),
      report: emptyReport(2),
      skipped,
    };
  }
  const frame = solved.frame;

  // Pass 2 — primitives, then constraints (ids `c<index>` map back to list indices).
  const prims: AnyObj[] = [];
  for (const [key, p] of points) {
    const local = to2(frame, [p.x, p.y, p.z]);
    prims.push({ id: p.id, type: "point", x: local.x, y: local.y, fixed: p.fixed || fixedKeys.has(key) });
  }
  for (const [opIndex, l] of lines) {
    prims.push({ id: `l${opIndex}`, type: "line", p1_id: points.get(l.a)!.id, p2_id: points.get(l.b)!.id });
  }
  const constraintIdToIndex = new Map<string, number>();
  const pid = (key: string | undefined): string => points.get(key!)!.id;
  constraints.forEach((c, i) => {
    if (c.kind === "fixed") return;
    const r = resolved[i];
    const id = `c${i}`;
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
    }
    if (prim) {
      prims.push(prim);
      constraintIdToIndex.set(id, i);
    }
  });

  const wrapper = await getWrapper();
  wrapper.clear_data();
  wrapper.push_primitives_and_params(prims);
  const t0 = Date.now();
  const status: number = wrapper.solve();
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
  const report: SketchSolveReport = {
    status: Number(status),
    dof,
    fullyConstrained: dof === 0,
    planeMode: frame.mode,
    conflicts: mapIds(wrapper.get_gcs_conflicting_constraints() ?? []),
    redundant: mapIds(wrapper.get_gcs_redundant_constraints() ?? []),
    partiallyRedundant: mapIds(wrapper.get_gcs_partially_redundant_constraints() ?? []),
    solveMs,
  };

  const outOps = ops.map((o) => ({ ...o })) as EditOp[];
  // Write back only on a clean solve; a conflict/failure leaves numbers as-is.
  if ((report.status === 0 || report.status === 1) && report.conflicts.length === 0) {
    wrapper.apply_solution();
    const solvedAfter = wrapper.sketch_index.get_primitives() as AnyObj[];
    const byId = new Map<string, AnyObj>(solvedAfter.filter((p) => p.type === "point").map((p) => [p.id, p]));
    for (const [key, p] of points) {
      const s = byId.get(p.id) ?? solvedById.get(p.id);
      if (!s) continue;
      const field = key.split(":")[1] as SketchPointRef["at"];
      const op = outOps[p.opIndex] as AnyObj;
      const bound = exprBound(ops[p.opIndex], field);
      const cur = [...op[field]] as Vec3;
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
  }

  return { supported: true, ops: outOps, report, skipped };
}
