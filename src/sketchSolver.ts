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
 * Phase-1 planar scope: all referenced points must share one Z (within
 * 1e-6) — sketches authored on XY. Plane-local (construction-plane)
 * solving is a later increment; unsupported input reports `supported:
 * false` with a reason instead of guessing a projection.
 */

export interface SketchSolveReport {
  /** PlaneGCS SolveStatus: 0 Success, 1 Converged, 2 Failed, 3 Invalid. */
  status: number;
  dof: number | null;
  fullyConstrained: boolean;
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
        fixed: bound[0] || bound[1],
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
      case "equalLength": {
        const la = lineEntryFor(c.a, i);
        const lb = lineEntryFor(c.b, i);
        return { line: la ? c.a.op : undefined, lineB: lb ? c.b.op : undefined };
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

  // Planarity gate (Phase 1: XY sketches only).
  let z0: number | null = null;
  for (const p of points.values()) {
    if (z0 === null) z0 = p.z;
    else if (Math.abs(p.z - z0) > 1e-6) {
      return {
        supported: false,
        reason: `referenced points are not coplanar in XY (z ${z0} vs ${p.z}) — plane-local sketch solving is not in Phase 1`,
        ops: ops.map((o) => ({ ...o })),
        report: emptyReport(2),
        skipped,
      };
    }
  }

  // Pass 2 — primitives, then constraints (ids `c<index>` map back to list indices).
  const prims: AnyObj[] = [];
  for (const [key, p] of points) {
    prims.push({ id: p.id, type: "point", x: p.x, y: p.y, fixed: p.fixed || fixedKeys.has(key) });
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
      const solved = byId.get(p.id) ?? solvedById.get(p.id);
      if (!solved) continue;
      const field = key.split(":")[1] as SketchPointRef["at"];
      const op = outOps[p.opIndex] as AnyObj;
      const bound = exprBound(ops[p.opIndex], field);
      const cur = [...op[field]] as Vec3;
      if (!bound[0]) cur[0] = solved.x;
      if (!bound[1]) cur[1] = solved.y;
      op[field] = cur;
    }
  }

  return { supported: true, ops: outOps, report, skipped };
}
