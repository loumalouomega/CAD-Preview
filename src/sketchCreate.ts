import type { EditOp, Vec3 } from "./editOps";
import {
  MAX_SKETCH_CONSTRAINTS,
  describeSketchConstraint,
  type SketchConstraint,
  type SketchPointRef,
} from "./sketchConstraints";
import {
  ADD3,
  DOT3,
  LEN3,
  NORM3,
  SCALE3,
  SUB3,
  collectSketchPoints,
  finiteVec3,
  fromPlaneLocal,
  gpAx2Basis,
  sketchPlaneFrame,
  toPlaneLocal,
  type SketchPlaneFrame,
} from "./sketchGeometry";

/**
 * Click-to-place sketch creation (roadmap "Constrained 2D sketches", Phase 2):
 * pure op/constraint synthesis from pointer clicks on a sketch plane, with
 * inferred constraints (coincident to snapped existing points, horizontal /
 * vertical lines, point-on-line / point-on-circle for a point near existing
 * curves, pointOnCircle for a circle's radius point). No DOM/kernel dependency;
 * the host appends the returned ops and solves the updated constraint list.
 */

export type SketchCreateTool = "point" | "line" | "circle" | "rectangle";

export interface SketchCreatePlane {
  origin: Vec3;
  normal: Vec3;
}

export interface SketchCreateRequest {
  tool: SketchCreateTool;
  /** World/model-space clicks, in order: Point 1; Line 2; Circle center+rim; Rectangle opposite corners. */
  points: Vec3[];
  plane: SketchCreatePlane;
  /** Snap / axis-inference tolerance in model units (webview passes ~1% of model diagonal). */
  tolerance?: number;
}

export interface SketchCreateResult {
  ok: boolean;
  reason?: string;
  /** Full new op list (existing ops untouched + appended ops). */
  ops: EditOp[];
  /** Full new constraint list (existing constraints untouched + inferred constraints). */
  constraints: SketchConstraint[];
  addedOps: number;
  inferred: string[];
}

interface LocalSnap {
  x: number;
  y: number;
  ref?: SketchPointRef;
}

function pointDistance(a: Vec3, b: Vec3): number {
  return LEN3(SUB3(a, b));
}

function nearestPointSnap(
  frame: SketchPlaneFrame,
  local: [number, number],
  tolerance: number,
  existing: ReturnType<typeof collectSketchPoints>
): LocalSnap {
  if (!(tolerance > 0) || existing.length === 0) return { x: local[0], y: local[1] };
  let best: { d: number; snap: LocalSnap } | null = null;
  for (const hit of existing) {
    const offPlane = Math.abs(DOT3(SUB3(hit.position, frame.origin), frame.normal));
    if (offPlane > tolerance * 2) continue;
    const [x, y] = toPlaneLocal(frame, hit.position);
    const d = Math.hypot(x - local[0], y - local[1]);
    if (d <= tolerance && (!best || d < best.d)) best = { d, snap: { x, y, ref: hit.ref } };
  }
  return best ? best.snap : { x: local[0], y: local[1] };
}

function nearExistingLine(
  frame: SketchPlaneFrame,
  local: [number, number],
  tolerance: number,
  ops: readonly EditOp[]
): number | null {
  if (!(tolerance > 0)) return null;
  let bestD = Infinity;
  let bestOp: number | null = null;
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    if (op.op !== "addLine" || !finiteVec3(op.start) || !finiteVec3(op.end)) continue;
    const a = toPlaneLocal(frame, op.start), b = toPlaneLocal(frame, op.end);
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const len2 = vx * vx + vy * vy;
    if (len2 <= 1e-18) continue;
    let t = ((local[0] - a[0]) * vx + (local[1] - a[1]) * vy) / len2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(local[0] - (a[0] + vx * t), local[1] - (a[1] + vy * t));
    if (d <= tolerance && d < bestD) { bestD = d; bestOp = index; }
  }
  return bestOp;
}

function nearExistingCircle(
  frame: SketchPlaneFrame,
  local: [number, number],
  tolerance: number,
  ops: readonly EditOp[]
): number | null {
  if (!(tolerance > 0)) return null;
  let bestD = Infinity;
  let bestOp: number | null = null;
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    if (op.op !== "addCircleProfile" || !finiteVec3(op.center) || !(op.radius > 0) || !finiteVec3(op.normal)) continue;
    if (Math.abs(DOT3(NORM3(op.normal), frame.normal)) < 1 - 1e-6) continue;
    const [cx, cy] = toPlaneLocal(frame, op.center);
    const d = Math.abs(Math.hypot(local[0] - cx, local[1] - cy) - op.radius);
    if (d <= tolerance && d < bestD) { bestD = d; bestOp = index; }
  }
  return bestOp;
}

function pointOnPlane(frame: SketchPlaneFrame, p: Vec3): Vec3 {
  const [x, y] = toPlaneLocal(frame, p);
  return fromPlaneLocal(frame, x, y);
}

/** Pure validation of the untrusted request envelope (before touching ops). */
export function validateSketchCreateRequest(raw: unknown): SketchCreateRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.tool !== "point" && r.tool !== "line" && r.tool !== "circle" && r.tool !== "rectangle") return null;
  if (!Array.isArray(r.points) || !r.points.every(finiteVec3)) return null;
  const plane = r.plane;
  if (!plane || typeof plane !== "object" || Array.isArray(plane)) return null;
  const p = plane as Record<string, unknown>;
  if (!finiteVec3(p.origin) || !finiteVec3(p.normal) || LEN3(p.normal) <= 1e-12) return null;
  const needed = r.tool === "point" ? 1 : 2;
  if (r.points.length !== needed) return null;
  const tolerance = typeof r.tolerance === "number" && Number.isFinite(r.tolerance) && r.tolerance >= 0 ? r.tolerance : 0;
  return {
    tool: r.tool,
    points: r.points as Vec3[],
    plane: { origin: p.origin as Vec3, normal: p.normal as Vec3 },
    ...(tolerance > 0 ? { tolerance } : {}),
  };
}

/**
 * Creates ops + inferred constraints for one click-to-place gesture. Refusals
 * (degenerate line/circle/rectangle, constraint cap) return `ok:false` with a
 * reason and leave the existing lists untouched in `ops`/`constraints`.
 */
export function createSketchEntities(
  existingOps: readonly EditOp[],
  existingConstraints: readonly SketchConstraint[],
  request: SketchCreateRequest
): SketchCreateResult {
  const frame = sketchPlaneFrame(request.plane.origin, request.plane.normal);
  const tolerance = request.tolerance ?? 0;
  const axisTol = Math.max(tolerance, 1e-6);
  const existingHits = collectSketchPoints(existingOps);
  const ops = existingOps.map((o) => o) as EditOp[];
  const newConstraints: SketchConstraint[] = [];
  const inferred: string[] = [];
  const baseIndex = existingOps.length;
  const addConstraint = (c: SketchConstraint): void => {
    newConstraints.push(c);
    inferred.push(describeSketchConstraint(c));
  };
  const fail = (reason: string): SketchCreateResult => ({
    ok: false,
    reason,
    ops: existingOps.map((o) => o) as EditOp[],
    constraints: [...existingConstraints],
    addedOps: 0,
    inferred: [],
  });
  if (existingConstraints.length + 10 > MAX_SKETCH_CONSTRAINTS) {
    return fail(`the sketch already has ${existingConstraints.length} constraints (limit ${MAX_SKETCH_CONSTRAINTS})`);
  }

  const snaps = request.points.map((p) => {
    const local = toPlaneLocal(frame, p);
    return nearestPointSnap(frame, local, tolerance, existingHits);
  });

  if (request.tool === "point") {
    const s = snaps[0];
    const position = fromPlaneLocal(frame, s.x, s.y);
    ops.push({ op: "addPoint", position });
    if (s.ref) addConstraint({ kind: "coincident", a: { op: baseIndex, at: "position" }, b: s.ref });
    else {
      const lineOp = nearExistingLine(frame, [s.x, s.y], tolerance, existingOps);
      if (lineOp !== null) addConstraint({ kind: "pointOnLine", point: { op: baseIndex, at: "position" }, line: { op: lineOp } });
      else {
        const circleOp = nearExistingCircle(frame, [s.x, s.y], tolerance, existingOps);
        if (circleOp !== null) addConstraint({ kind: "pointOnCircle", point: { op: baseIndex, at: "position" }, curve: { op: circleOp } });
      }
    }
    return { ok: true, ops, constraints: [...existingConstraints, ...newConstraints], addedOps: 1, inferred };
  }

  if (request.tool === "line") {
    const a = snaps[0], b = snaps[1];
    let dx = b.x - a.x, dy = b.y - a.y;
    if (Math.hypot(dx, dy) <= Math.max(axisTol * 0.25, 1e-9)) return fail("line endpoints coincide — click two distinct points");
    let horizontal = false, vertical = false;
    if (Math.abs(dy) <= axisTol) horizontal = true;
    else if (Math.abs(dx) <= axisTol) vertical = true;
    if (horizontal) {
      if (!b.ref) snaps[1].y = a.y;
      else if (!a.ref) snaps[0].y = b.y;
    } else if (vertical) {
      if (!b.ref) snaps[1].x = a.x;
      else if (!a.ref) snaps[0].x = b.x;
    }
    const start = fromPlaneLocal(frame, snaps[0].x, snaps[0].y);
    const end = fromPlaneLocal(frame, snaps[1].x, snaps[1].y);
    if (pointDistance(start, end) <= Math.max(axisTol * 0.25, 1e-9)) return fail("line endpoints coincide — click two distinct points");
    ops.push({ op: "addLine", start, end });
    if (snaps[0].ref) addConstraint({ kind: "coincident", a: { op: baseIndex, at: "start" }, b: snaps[0].ref });
    if (snaps[1].ref) addConstraint({ kind: "coincident", a: { op: baseIndex, at: "end" }, b: snaps[1].ref });
    // Only infer H/V when the geometry is near-axis-aligned AND at least one
    // endpoint was free to move onto the axis (or already exactly aligned).
    const exactH = Math.abs(end[1] - start[1]) <= 1e-9;
    const exactV = Math.abs(end[0] - start[0]) <= 1e-9;
    if ((horizontal && (!snaps[0].ref || !snaps[1].ref || exactH)) && exactH) addConstraint({ kind: "horizontal", line: { op: baseIndex } });
    else if ((vertical && (!snaps[0].ref || !snaps[1].ref || exactV)) && exactV) addConstraint({ kind: "vertical", line: { op: baseIndex } });
    return { ok: true, ops, constraints: [...existingConstraints, ...newConstraints], addedOps: 1, inferred };
  }

  if (request.tool === "circle") {
    const c = snaps[0], rim = snaps[1];
    const radius = Math.hypot(rim.x - c.x, rim.y - c.y);
    if (!(radius > Math.max(axisTol * 0.25, 1e-9))) return fail("circle radius must be positive — click a rim point away from the center");
    const center = fromPlaneLocal(frame, c.x, c.y);
    ops.push({ op: "addCircleProfile", center, normal: frame.normal, radius });
    if (c.ref) addConstraint({ kind: "coincident", a: { op: baseIndex, at: "center" }, b: c.ref });
    if (rim.ref) {
      const sameAsCenter = c.ref && rim.ref.op === c.ref.op && rim.ref.at === c.ref.at;
      if (sameAsCenter) return fail("circle center and rim point snapped to the same existing point");
      addConstraint({ kind: "pointOnCircle", point: rim.ref, curve: { op: baseIndex } });
    }
    return { ok: true, ops, constraints: [...existingConstraints, ...newConstraints], addedOps: 1, inferred };
  }

  // rectangle: click 1 = corner A, click 2 = opposite corner B
  const a = snaps[0], b = snaps[1];
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) <= Math.max(axisTol * 0.25, 1e-9) || Math.abs(dy) <= Math.max(axisTol * 0.25, 1e-9)) {
    return fail("rectangle needs two corners that differ in both axes");
  }
  const A: [number, number] = [a.x, a.y];
  const C: [number, number] = [b.x, a.y];
  const B: [number, number] = [b.x, b.y];
  const D: [number, number] = [a.x, b.y];
  const corners = [A, C, B, D, A].map(([x, y]) => fromPlaneLocal(frame, x, y));
  for (let i = 0; i < 4; i++) ops.push({ op: "addLine", start: corners[i], end: corners[i + 1] });
  if (a.ref) addConstraint({ kind: "coincident", a: { op: baseIndex, at: "start" }, b: a.ref });
  if (b.ref) addConstraint({ kind: "coincident", a: { op: baseIndex + 2, at: "end" }, b: b.ref });
  for (let i = 0; i < 4; i++) {
    addConstraint({
      kind: "coincident",
      a: { op: baseIndex + i, at: "end" },
      b: { op: baseIndex + ((i + 1) % 4), at: "start" },
    });
  }
  addConstraint({ kind: "horizontal", line: { op: baseIndex } });
  addConstraint({ kind: "vertical", line: { op: baseIndex + 1 } });
  addConstraint({ kind: "horizontal", line: { op: baseIndex + 2 } });
  addConstraint({ kind: "vertical", line: { op: baseIndex + 3 } });
  return { ok: true, ops, constraints: [...existingConstraints, ...newConstraints], addedOps: 4, inferred };
}

/** Preview segments/markers for an in-progress click-to-place gesture (raw cursor point, no snapping). */
export function previewSketchCreate(
  tool: SketchCreateTool,
  points: readonly Vec3[],
  plane: SketchCreatePlane,
  cursor: Vec3 | null
): { segments: Array<[Vec3, Vec3]>; points: Vec3[] } {
  const frame = sketchPlaneFrame(plane.origin, plane.normal);
  const p = (q: Vec3): Vec3 => pointOnPlane(frame, q);
  const pts = points.map(p);
  const cur = cursor ? p(cursor) : null;
  const outPoints: Vec3[] = [];
  if (tool === "point") {
    const at = pts[0] ?? cur;
    return at ? { segments: [], points: [at] } : { segments: [], points: [] };
  }
  if (tool === "line") {
    const start = pts[0] ?? cur;
    const end = pts[1] ?? (pts[0] && cur ? cur : null);
    if (!start) return { segments: [], points: [] };
    outPoints.push(start);
    if (end) {
      outPoints.push(end);
      return { segments: [[start, end]], points: outPoints };
    }
    return { segments: [], points: outPoints };
  }
  if (tool === "circle") {
    const center = pts[0] ?? cur;
    if (!center) return { segments: [], points: [] };
    outPoints.push(center);
    const rim = pts[1] ?? cur;
    if (!rim || rim === center) return { segments: [], points: outPoints };
    const radius = Math.hypot(...SUB3(rim, center));
    if (!(radius > 1e-9)) return { segments: [], points: outPoints };
    const b = gpAx2Basis(frame.normal);
    const segs: Array<[Vec3, Vec3]> = [];
    let prev = ADD3(center, SCALE3(b.xAxis, radius));
    for (let i = 1; i <= 48; i++) {
      const ang = (Math.PI * 2 * i) / 48;
      const next = ADD3(center, ADD3(SCALE3(b.xAxis, radius * Math.cos(ang)), SCALE3(b.yAxis, radius * Math.sin(ang))));
      segs.push([prev, next]);
      prev = next;
    }
    return { segments: segs, points: outPoints };
  }
  const a = pts[0] ?? cur;
  if (!a) return { segments: [], points: [] };
  outPoints.push(a);
  const b = pts[1] ?? (pts[0] && cur ? cur : null);
  if (!b) return { segments: [], points: outPoints };
  const [ax, ay] = toPlaneLocal(frame, a), [bx, by] = toPlaneLocal(frame, b);
  const A = fromPlaneLocal(frame, ax, ay), C = fromPlaneLocal(frame, bx, ay), B = fromPlaneLocal(frame, bx, by), D = fromPlaneLocal(frame, ax, by);
  outPoints.push(B, C, D);
  return { segments: [[A, C], [C, B], [B, D], [D, A]], points: [A, B, C, D] };
}

