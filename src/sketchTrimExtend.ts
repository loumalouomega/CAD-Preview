/**
 * Sketch trim/extend (roadmap "Constrained 2D sketches", Phase 2): pure 2D/3D
 * intersection maths over the existing sketch ops. Trimming shortens an
 * `addLine`/`addArc` target from the chosen end (explicit `end`, else nearest
 * `pick`, else the start side) to the first intersection with a cutter
 * (`addLine`/`addArc`/`addCircleProfile`); extending lengthens the chosen end
 * along the target's own line/circle to the nearest cutter intersection beyond
 * it. Only the target op's numeric fields change
 * (other ops, guide flags and constraint indices are untouched), so the
 * replay/export path sees the same op list and no sidecar indices shift.
 *
 * Conservative scope, stated plainly: one curve stays one curve (trimming the
 * middle of a line between two cutters is refused rather than splitting the
 * op); targets must be `addLine`/`addArc` with no expression-bound or
 * pointRef-bound fields; cutters may be lines, arcs or full circle profiles.
 * All referenced curves must be coplanar (a tilted sketch is solved in its
 * plane-local frame), and the target must have at least one valid
 * intersection with a cutter — otherwise the result is `{ok:false, reason}`.
 */
import { edgeReferenceOf } from "./edgeReference";
import type { AddArcOp, AddLineOp, EditOp, Vec3 } from "./editOps";
import { gpAx2Basis } from "./sketchSolver";

type Pt = [number, number];

interface Frame2 {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
}

interface LineGeom {
  kind: "line";
  opIndex: number;
  a: Pt;
  b: Pt;
}
interface ArcGeom {
  kind: "arc";
  opIndex: number;
  center: Pt;
  radius: number;
  /** Angle in degrees of the arc's parameterisation, measured in its own xAxis/yAxis basis projected into the frame. */
  startDeg: number;
  /** Sweep in degrees, positive; full circles use 360. */
  sweepDeg: number;
  xAxis: Pt;
  yAxis: Pt;
  full: boolean;
}
type CurveGeom = LineGeom | ArcGeom;

interface Intersection {
  opIndex: number;
  /** Target parameter: 0..1 along a line (or along the arc sweep). */
  targetParam: number;
  point3: Vec3;
  point2: Pt;
}

export interface SketchTrimExtendChange {
  field: "start" | "end" | "startAngleDeg" | "endAngleDeg";
  from: unknown;
  to: unknown;
}

export type SketchTrimExtendResult =
  | {
      ok: true;
      /** Full op list with only `targetOp` replaced (all other ops are unchanged references). */
      ops: EditOp[];
      targetOp: number;
      changed: SketchTrimExtendChange[];
      intersection: { op: number; point: Vec3 };
      message: string;
    }
  | { ok: false; reason: string };

const EPS = 1e-9;
const SUB3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const DOT3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const CROSS3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const LEN3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const SCALE3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const ADD3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const NORM3 = (a: Vec3): Vec3 => {
  const l = LEN3(a);
  return l > 0 ? SCALE3(a, 1 / l) : [0, 0, 0];
};
const finiteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const normDeg = (deg: number): number => {
  const r = ((deg % 360) + 360) % 360;
  return Math.abs(r) < 1e-9 || Math.abs(r - 360) < 1e-9 ? 0 : r;
};
const cloneOp = <T extends EditOp>(op: T): T => JSON.parse(JSON.stringify(op)) as T;

function to2(frame: Frame2, p: Vec3): Pt {
  const d = SUB3(p, frame.origin);
  return [DOT3(d, frame.u), DOT3(d, frame.v)];
}
function from2(frame: Frame2, p: Pt): Vec3 {
  return ADD3(frame.origin, ADD3(SCALE3(frame.u, p[0]), SCALE3(frame.v, p[1])));
}

/** All key points/normals of a curve op, for plane derivation. */
function curveReferencePoints(op: EditOp): { points: Vec3[]; normals: Vec3[] } {
  if (op.op === "addLine") return { points: [op.start, op.end], normals: [] };
  if (op.op === "addArc") {
    const b = gpAx2Basis(op.normal);
    const at = (deg: number): Vec3 => {
      const a = (deg * Math.PI) / 180;
      return ADD3(op.center, ADD3(SCALE3(b.xAxis, op.radius * Math.cos(a)), SCALE3(b.yAxis, op.radius * Math.sin(a))));
    };
    return { points: [op.center, at(op.startAngleDeg), at(op.endAngleDeg)], normals: [b.normal] };
  }
  if (op.op === "addCircleProfile") {
    const center = op.center!;
    const normal = op.normal!;
    const b = gpAx2Basis(normal);
    const pts: Vec3[] = [center];
    for (const deg of [0, 90, 180, 270]) {
      const a = (deg * Math.PI) / 180;
      pts.push(ADD3(center, ADD3(SCALE3(b.xAxis, op.radius * Math.cos(a)), SCALE3(b.yAxis, op.radius * Math.sin(a)))));
    }
    return { points: pts, normals: [b.normal] };
  }
  return { points: [], normals: [] };
}

/** Derives a consistent plane frame for the referenced curves, or a refusal reason. */
function deriveFrame(ops: readonly EditOp[], indices: readonly number[]): { frame: Frame2 } | { reason: string } {
  const points: Vec3[] = [];
  const normals: Vec3[] = [];
  for (const idx of indices) {
    const op = ops[idx];
    if (!op) return { reason: `op${idx} does not exist` };
    if (op.op === "addLine") {
      if (!finiteVec3(op.start) || !finiteVec3(op.end)) return { reason: `op${idx} addLine has non-finite start/end coordinates` };
    } else if (op.op === "addArc") {
      if (!finiteVec3(op.center) || !finiteVec3(op.normal) || LEN3(op.normal) <= 1e-12) return { reason: `op${idx} addArc has an unresolved center or normal` };
      if (!(typeof op.radius === "number" && Number.isFinite(op.radius) && op.radius > 0)) return { reason: `op${idx} addArc has no positive finite radius` };
      if (!Number.isFinite(op.startAngleDeg) || !Number.isFinite(op.endAngleDeg)) return { reason: `op${idx} addArc has non-finite angles` };
    } else if (op.op === "addCircleProfile") {
      if (!finiteVec3(op.center) || !finiteVec3(op.normal) || LEN3(op.normal) <= 1e-12) return { reason: `op${idx} addCircleProfile has an unresolved center or normal — resolve its placement first` };
      if (!(typeof op.radius === "number" && Number.isFinite(op.radius) && op.radius > 0)) return { reason: `op${idx} addCircleProfile has no positive finite radius` };
    } else {
      return { reason: `op${idx} (${op.op}) is not a line, arc or circle — trim/extend supports addLine/addArc/addCircleProfile` };
    }
    const ref = curveReferencePoints(op);
    points.push(...ref.points);
    normals.push(...ref.normals);
  }
  if (points.length === 0) return { reason: "no sketch geometry to intersect" };
  const first = points[0];
  let maxDist = 0;
  for (const p of points) maxDist = Math.max(maxDist, LEN3(SUB3(p, first)));
  const tol = 1e-6 * Math.max(1, maxDist);
  let normal: Vec3 = [0, 0, 1];
  if (normals.length > 0) {
    normal = NORM3(normals[0]);
    if (LEN3(normal) <= 1e-12) return { reason: "sketch curve has a zero normal" };
    for (const n of normals.slice(1)) {
      if (Math.abs(DOT3(normal, NORM3(n))) < 1 - 1e-6) {
        return { reason: "referenced sketch curves do not share one plane (their normals differ)" };
      }
    }
    for (const p of points) {
      if (Math.abs(DOT3(SUB3(p, first), normal)) > tol) {
        return { reason: "referenced sketch curves are not coplanar" };
      }
    }
  } else {
    const sameZ = points.every((p) => Math.abs(p[2] - first[2]) <= tol);
    if (sameZ) {
      normal = [0, 0, 1];
    } else {
      let p1: Vec3 | null = null;
      let best = 0;
      for (const p of points.slice(1)) {
        const d = LEN3(SUB3(p, first));
        if (d > best) { best = d; p1 = p; }
      }
      if (!p1 || best <= EPS) return { reason: "sketch points are coincident — cannot determine a sketch plane" };
      const dir1 = NORM3(SUB3(p1, first));
      let bestOff = 0;
      for (const p of points.slice(1)) {
        const d = SUB3(p, first);
        const off = SUB3(d, SCALE3(dir1, DOT3(d, dir1)));
        const l = LEN3(off);
        if (l > bestOff) {
          bestOff = l;
          normal = NORM3(CROSS3(dir1, d));
        }
      }
      if (bestOff <= EPS) return { reason: "sketch points are collinear — cannot determine a sketch plane" };
      for (const p of points) {
        if (Math.abs(DOT3(SUB3(p, first), normal)) > tol) {
          return { reason: "referenced sketch curves are not coplanar" };
        }
      }
    }
  }
  let u = SUB3([1, 0, 0], SCALE3(normal, DOT3([1, 0, 0], normal)));
  if (LEN3(u) < 1e-6) u = SUB3([0, 1, 0], SCALE3(normal, DOT3([0, 1, 0], normal)));
  u = NORM3(u);
  const v = NORM3(CROSS3(normal, u));
  return { frame: { origin: [0, 0, 0], u, v, normal } };
}

function curveGeom(ops: readonly EditOp[], idx: number, frame: Frame2): CurveGeom | string {
  const op = ops[idx];
  if (!op) return `op${idx} does not exist`;
  if (op.op === "addLine") {
    return { kind: "line", opIndex: idx, a: to2(frame, op.start), b: to2(frame, op.end) };
  }
  if (op.op === "addArc") {
    const b = gpAx2Basis(op.normal);
    const xAxis: Pt = [DOT3(b.xAxis, frame.u), DOT3(b.xAxis, frame.v)];
    const yAxis: Pt = [DOT3(b.yAxis, frame.u), DOT3(b.yAxis, frame.v)];
    const center = to2(frame, op.center);
    const rawSweep = op.endAngleDeg > op.startAngleDeg ? op.endAngleDeg - op.startAngleDeg : op.endAngleDeg < op.startAngleDeg ? op.endAngleDeg + 360 - op.startAngleDeg : 360;
    return {
      kind: "arc",
      opIndex: idx,
      center,
      radius: op.radius,
      startDeg: op.startAngleDeg,
      sweepDeg: rawSweep,
      xAxis,
      yAxis,
      full: Math.abs(rawSweep - 360) < 1e-9,
    };
  }
  if (op.op === "addCircleProfile") {
    const b = gpAx2Basis(op.normal!);
    const xAxis: Pt = [DOT3(b.xAxis, frame.u), DOT3(b.xAxis, frame.v)];
    const yAxis: Pt = [DOT3(b.yAxis, frame.u), DOT3(b.yAxis, frame.v)];
    return {
      kind: "arc",
      opIndex: idx,
      center: to2(frame, op.center!),
      radius: op.radius,
      startDeg: 0,
      sweepDeg: 360,
      xAxis,
      yAxis,
      full: true,
    };
  }
  return `op${idx} (${op.op}) is not a line, arc or circle — trim/extend supports addLine/addArc/addCircleProfile`;
}

function linePoint(g: LineGeom, t: number): Pt {
  return [g.a[0] + (g.b[0] - g.a[0]) * t, g.a[1] + (g.b[1] - g.a[1]) * t];
}
/** Param 0..1 along an arc's stored start→end sweep, or null when the point/angle lies outside it. */
function arcParamOfAngle(g: ArcGeom, angleDeg: number): number | null {
  if (g.full || g.sweepDeg >= 360 - 1e-9) return normDeg(angleDeg - g.startDeg) / 360;
  const rel = normDeg(angleDeg - g.startDeg);
  const sweep = g.sweepDeg;
  const tol = 1e-7;
  if (rel <= sweep + tol) return Math.min(1, Math.max(0, rel / sweep));
  if (rel >= 360 - tol) return 0;
  return null;
}
function angleOnArc(g: ArcGeom, p: Pt): number {
  const dx = p[0] - g.center[0];
  const dy = p[1] - g.center[1];
  return (Math.atan2(dx * g.yAxis[0] + dy * g.yAxis[1], dx * g.xAxis[0] + dy * g.xAxis[1]) * 180) / Math.PI;
}
function paramOnTarget(g: CurveGeom, p: Pt): number {
  if (g.kind === "line") {
    const dx = g.b[0] - g.a[0];
    const dy = g.b[1] - g.a[1];
    const l2 = dx * dx + dy * dy;
    return l2 > 0 ? ((p[0] - g.a[0]) * dx + (p[1] - g.a[1]) * dy) / l2 : 0;
  }
  const angle = angleOnArc(g, p);
  return arcParamOfAngle(g, angle) ?? 0;
}
function pointOnTarget(g: CurveGeom, param: number): Pt {
  if (g.kind === "line") return linePoint(g, param);
  const angle = (g.startDeg + g.sweepDeg * param) * (Math.PI / 180);
  return [
    g.center[0] + g.radius * (Math.cos(angle) * g.xAxis[0] + Math.sin(angle) * g.yAxis[0]),
    g.center[1] + g.radius * (Math.cos(angle) * g.xAxis[1] + Math.sin(angle) * g.yAxis[1]),
  ];
}

function lineLineIntersect(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; s: number } | null {
  const r: Pt = [b[0] - a[0], b[1] - a[1]];
  const s: Pt = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) <= 1e-12) return null;
  const qp: Pt = [c[0] - a[0], c[1] - a[1]];
  return { t: (qp[0] * s[1] - qp[1] * s[0]) / den, s: (qp[0] * r[1] - qp[1] * r[0]) / den };
}
function lineCircleIntersect(a: Pt, b: Pt, center: Pt, radius: number): Array<{ t: number; p: Pt }> {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const fx = a[0] - center[0];
  const fy = a[1] - center[1];
  const A = dx * dx + dy * dy;
  if (A <= 1e-18) return [];
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - radius * radius;
  const disc = B * B - 4 * A * C;
  if (disc < -1e-12) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  const roots = sq <= 1e-12 ? [-B / (2 * A)] : [(-B - sq) / (2 * A), (-B + sq) / (2 * A)];
  return roots.map((t) => ({ t, p: [a[0] + dx * t, a[1] + dy * t] as Pt }));
}
function circleCircleIntersect(c1: Pt, r1: number, c2: Pt, r2: number): Pt[] {
  const dx = c2[0] - c1[0];
  const dy = c2[1] - c1[1];
  const d = Math.hypot(dx, dy);
  if (d <= 1e-12) return [];
  if (d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h2 = r1 * r1 - a * a;
  const h = Math.sqrt(Math.max(0, h2));
  const xm = c1[0] + (a * dx) / d;
  const ym = c1[1] + (a * dy) / d;
  if (h <= 1e-10) return [[xm, ym]];
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  return [[xm + rx, ym + ry], [xm - rx, ym - ry]];
}
function pointOnSegment(a: Pt, b: Pt, p: Pt, tol = 1e-7): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len <= 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]) <= tol;
  const cross = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
  const dot = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len;
  return cross <= tol && dot >= -tol && dot <= len + tol;
}
function pointOnArc(g: ArcGeom, p: Pt, tol = 1e-7): boolean {
  const angle = angleOnArc(g, p);
  return arcParamOfAngle(g, angle) !== null && Math.abs(Math.hypot(p[0] - g.center[0], p[1] - g.center[1]) - g.radius) <= Math.max(tol, g.radius * 1e-6);
}

/** All intersection points between target curve and one cutter curve, with target parameters. */
function intersectCurves(target: CurveGeom, cutter: CurveGeom, frame: Frame2, includeExtendedTarget = false): Intersection[] {
  const out: Intersection[] = [];
  const push = (targetParam: number, p: Pt): void => {
    if (!Number.isFinite(targetParam)) return;
    out.push({ opIndex: cutter.opIndex, targetParam, point3: from2(frame, p), point2: p });
  };
  if (target.kind === "line" && cutter.kind === "line") {
    const hit = lineLineIntersect(target.a, target.b, cutter.a, cutter.b);
    if (hit && hit.s >= -1e-7 && hit.s <= 1 + 1e-7) push(hit.t, linePoint(target, hit.t));
    return out;
  }
  if (target.kind === "line" && cutter.kind === "arc") {
    for (const hit of lineCircleIntersect(target.a, target.b, cutter.center, cutter.radius)) {
      if (pointOnArc(cutter, hit.p)) push(hit.t, hit.p);
    }
    return out;
  }
  if (target.kind === "arc" && cutter.kind === "line") {
    for (const hit of lineCircleIntersect(cutter.a, cutter.b, target.center, target.radius)) {
      if (hit.t < -1e-7 || hit.t > 1 + 1e-7) continue;
      if (!includeExtendedTarget && !pointOnArc(target, hit.p)) continue;
      push(includeExtendedTarget ? 0 : paramOnTarget(target, hit.p), hit.p);
    }
    return out;
  }
  if (target.kind === "arc" && cutter.kind === "arc") {
    for (const p of circleCircleIntersect(target.center, target.radius, cutter.center, cutter.radius)) {
      if (!includeExtendedTarget && !pointOnArc(target, p)) continue;
      if (!pointOnArc(cutter, p)) continue;
      push(includeExtendedTarget ? 0 : paramOnTarget(target, p), p);
    }
  }
  return out;
}

function assertTargetEditable(ops: readonly EditOp[], targetIdx: number): string | null {
  const op = ops[targetIdx] as (EditOp & { exprs?: Record<string, string>; pointRefs?: unknown; suppressed?: boolean }) | undefined;
  if (!op) return `target op${targetIdx} does not exist`;
  if (op.op !== "addLine" && op.op !== "addArc") {
    return `target op${targetIdx} is ${op.op}; trim/extend supports addLine and addArc targets`;
  }
  if (edgeReferenceOf(op)) return `target op${targetIdx} follows ${edgeReferenceOf(op)!.edge} of the model — draw a line of your own to trim or extend`;
  if (op.exprs && Object.keys(op.exprs).length > 0) {
    return `target op${targetIdx} has expression-bound fields — change the variable/expression instead of trimming it numerically`;
  }
  if (op.pointRefs && Object.keys(op.pointRefs as object).length > 0) {
    return `target op${targetIdx} uses point references — trim/extend needs free numeric line/arc fields`;
  }
  if (op.suppressed) return `target op${targetIdx} is suppressed — unsuppress it before editing`;
  return null;
}

function validateIndices(ops: readonly EditOp[], targetOp: number, cutterOps: readonly number[]): string | null {
  if (!Number.isInteger(targetOp) || targetOp < 0 || targetOp >= ops.length) return `targetOp ${targetOp} is out of range (0..${ops.length - 1})`;
  if (!Array.isArray(cutterOps) || cutterOps.length === 0) return "cutterOps must list at least one cutter op index";
  for (const idx of cutterOps) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= ops.length) return `cutter op ${idx} is out of range (0..${ops.length - 1})`;
    if (idx === targetOp) return `cutter op ${idx} cannot be the target op itself`;
    if (ops[idx].suppressed) return `cutter op${idx} is suppressed — unsuppress it before using it as a cutter`;
  }
  return null;
}

function pickParamOnTarget(ops: readonly EditOp[], targetIdx: number, frame: Frame2, target: CurveGeom, pick?: Vec3): number {
  if (pick && finiteVec3(pick)) {
    const p2 = to2(frame, pick);
    if (target.kind === "line") {
      const dx = target.b[0] - target.a[0];
      const dy = target.b[1] - target.a[1];
      const l2 = dx * dx + dy * dy;
      if (l2 > 0) return ((p2[0] - target.a[0]) * dx + (p2[1] - target.a[1]) * dy) / l2;
    } else {
      const angle = angleOnArc(target, p2);
      const u = arcParamOfAngle(target, angle);
      if (u !== null) return u;
    }
  }
  return 0.5;
}

export interface TrimExtendOptions {
  /** Pick point near the end/segment to act on (model coordinates); defaults to the target midpoint. */
  pick?: Vec3;
  /** Explicit end for extend (`start`/`end`); defaults to the end nearest `pick` (end when no pick). */
  end?: "start" | "end";
}

/** Trims the target line/arc from the chosen end (explicit `end`, else the end nearest `pick`; midpoint default = start). */
export function trimSketchOp(
  ops: readonly EditOp[],
  targetOp: number,
  cutterOps: readonly number[],
  pick?: Vec3,
  end?: "start" | "end"
): SketchTrimExtendResult {
  const bad = validateIndices(ops, targetOp, cutterOps) ?? assertTargetEditable(ops, targetOp);
  if (bad) return { ok: false, reason: bad };
  const allIndices = [targetOp, ...cutterOps];
  const frameResult = deriveFrame(ops, allIndices);
  if ("reason" in frameResult) return { ok: false, reason: frameResult.reason };
  const frame = frameResult.frame;
  const target = curveGeom(ops, targetOp, frame);
  if (typeof target === "string") return { ok: false, reason: target };
  const hits: Intersection[] = [];
  for (const idx of cutterOps) {
    const cutter = curveGeom(ops, idx, frame);
    if (typeof cutter === "string") return { ok: false, reason: cutter };
    hits.push(...intersectCurves(target, cutter, frame));
  }
  // Interior target intersections only (an intersection at the existing end cannot shorten anything).
  const interior = hits
    .filter((h) => h.targetParam > 1e-7 && h.targetParam < 1 - 1e-7)
    .sort((a, b) => a.targetParam - b.targetParam);
  if (interior.length === 0) return { ok: false, reason: `no cutter intersection lies on op${targetOp} — nothing to trim` };
  const trimStart = end !== undefined ? end === "start" : pickParamOnTarget(ops, targetOp, frame, target, pick) <= 0.5;
  const chosen = trimStart ? interior[0] : interior[interior.length - 1];
  const out = [...ops];
  const next = cloneOp(ops[targetOp]) as AddLineOp | AddArcOp;
  const changed: SketchTrimExtendChange[] = [];
  if (target.kind === "line" && next.op === "addLine") {
    const field = trimStart ? "start" : "end";
    changed.push({ field, from: [...next[field]], to: [...chosen.point3] });
    next[field] = [...chosen.point3] as Vec3;
    out[targetOp] = next;
  } else if (target.kind === "arc" && next.op === "addArc") {
    const field = trimStart ? "startAngleDeg" : "endAngleDeg";
    const angle = normDeg(angleOnArc(target, chosen.point2));
    changed.push({ field, from: next[field], to: angle });
    next[field] = angle;
    out[targetOp] = next;
  } else {
    return { ok: false, reason: `target op${targetOp} changed shape unexpectedly` };
  }
  const which = trimStart ? "start" : "end";
  return {
    ok: true,
    ops: out,
    targetOp,
    changed,
    intersection: { op: chosen.opIndex, point: chosen.point3 },
    message: `Trimmed op${targetOp} (${ops[targetOp].op}) ${which} to the intersection with op${chosen.opIndex} at [${chosen.point3.map((n) => Number(n.toPrecision(8))).join(", ")}].`,
  };
}

/** Extends the chosen end of the target line/arc to the nearest cutter intersection beyond that end. */
export function extendSketchOp(
  ops: readonly EditOp[],
  targetOp: number,
  cutterOps: readonly number[],
  options: TrimExtendOptions = {}
): SketchTrimExtendResult {
  const bad = validateIndices(ops, targetOp, cutterOps) ?? assertTargetEditable(ops, targetOp);
  if (bad) return { ok: false, reason: bad };
  const allIndices = [targetOp, ...cutterOps];
  const frameResult = deriveFrame(ops, allIndices);
  if ("reason" in frameResult) return { ok: false, reason: frameResult.reason };
  const frame = frameResult.frame;
  const target = curveGeom(ops, targetOp, frame);
  if (typeof target === "string") return { ok: false, reason: target };
  if (target.kind === "arc" && target.full) {
    return { ok: false, reason: `op${targetOp} is already a full circle — it cannot be extended` };
  }
  const extendEnd: "start" | "end" = options.end ?? (options.pick ? (pickParamOnTarget(ops, targetOp, frame, target, options.pick) <= 0.5 ? "start" : "end") : "end");
  const hits: Intersection[] = [];
  for (const idx of cutterOps) {
    const cutter = curveGeom(ops, idx, frame);
    if (typeof cutter === "string") return { ok: false, reason: cutter };
    hits.push(...intersectCurves(target, cutter, frame, true));
  }
  interface Candidate extends Intersection { extension: number; angleDeg?: number; }
  const candidates: Candidate[] = [];
  if (target.kind === "line") {
    const dx = target.b[0] - target.a[0];
    const dy = target.b[1] - target.a[1];
    const len = Math.hypot(dx, dy);
    if (len <= EPS) return { ok: false, reason: `op${targetOp} has zero length — it cannot be extended` };
    for (const h of hits) {
      // hits from lineLine/lineCircle already carry their target-line parameter; recover by projection
      const t = ((h.point2[0] - target.a[0]) * dx + (h.point2[1] - target.a[1]) * dy) / (len * len);
      if (extendEnd === "end") {
        if (t <= 1 + 1e-7) continue;
        candidates.push({ ...h, targetParam: t, extension: t - 1 });
      } else {
        if (t >= -1e-7) continue;
        candidates.push({ ...h, targetParam: t, extension: -t });
      }
    }
  } else {
    for (const h of hits) {
      const angle = normDeg(angleOnArc(target, h.point2));
      const rel = normDeg(angle - target.startDeg);
      // Beyond the arc on the circle: relative position in (sweep, 360).
      if (rel <= target.sweepDeg + 1e-7) continue;
      if (rel >= 360 - 1e-7) continue;
      if (extendEnd === "end") {
        const extension = rel - target.sweepDeg;
        candidates.push({ ...h, targetParam: rel / 360, angleDeg: angle, extension });
      } else {
        // Walking backwards past start visits rel = 360 - ε, 359, …; the nearest is the largest rel (smallest 360 - rel).
        const extension = 360 - rel;
        candidates.push({ ...h, targetParam: rel / 360, angleDeg: angle, extension });
      }
    }
  }
  if (candidates.length === 0) return { ok: false, reason: `no cutter intersection lies beyond the ${extendEnd} of op${targetOp} — nothing to extend` };
  candidates.sort((a, b) => a.extension - b.extension);
  const chosen = candidates[0];
  const out = [...ops];
  const next = cloneOp(ops[targetOp]) as AddLineOp | AddArcOp;
  const changed: SketchTrimExtendChange[] = [];
  if (target.kind === "line" && next.op === "addLine") {
    const field = extendEnd === "end" ? "end" : "start";
    changed.push({ field, from: [...next[field]], to: [...chosen.point3] });
    next[field] = [...chosen.point3] as Vec3;
    out[targetOp] = next;
  } else if (target.kind === "arc" && next.op === "addArc") {
    const field = extendEnd === "end" ? "endAngleDeg" : "startAngleDeg";
    const angle = normDeg(angleOnArc(target, chosen.point2));
    changed.push({ field, from: next[field], to: angle });
    next[field] = angle;
    out[targetOp] = next;
  } else {
    return { ok: false, reason: `target op${targetOp} changed shape unexpectedly` };
  }
  return {
    ok: true,
    ops: out,
    targetOp,
    changed,
    intersection: { op: chosen.opIndex, point: chosen.point3 },
    message: `Extended op${targetOp} (${ops[targetOp].op}) ${extendEnd} to the intersection with op${chosen.opIndex} at [${chosen.point3.map((n) => Number(n.toPrecision(8))).join(", ")}].`,
  };
}
