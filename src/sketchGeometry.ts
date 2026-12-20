import type { EditOp, Vec3 } from "./editOps";
import type { SketchPointRef } from "./sketchConstraints";

/**
 * Pure sketch 2-D geometry helpers (roadmap "Constrained 2D sketches", Phase 2/3):
 * the shared plane frame, point-slot positions and curve tessellation used by
 * click-to-place creation, viewer-level dragging, reference-image underlay and
 * their tests. No DOM, THREE, vscode or WASM dependency.
 */

export interface SketchPlaneFrame {
  origin: Vec3;
  /** Canonical in-plane U axis (world +X projected onto the plane, else +Y). */
  u: Vec3;
  /** Canonical in-plane V axis (normal × U, sign chosen toward world +Z where possible). */
  v: Vec3;
  /** Canonical plane normal (matches `sketchSolver`'s derived frame sign). */
  normal: Vec3;
  mode: "xy" | "plane";
}

export const SUB3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const ADD3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const SCALE3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const DOT3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const CROSS3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const LEN3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const NORM3 = (a: Vec3): Vec3 => {
  const l = LEN3(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
export const finiteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/** Exact port of OCCT gp_Ax2(P, N)'s default XDirection (matches sketchSolver/sketchTrimExtend). */
export function gpAx2Basis(normalRaw: Vec3): { normal: Vec3; xAxis: Vec3; yAxis: Vec3 } {
  const normal = NORM3(normalRaw);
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
  const xAxis = NORM3(d);
  const yAxis = NORM3(CROSS3(normal, xAxis));
  return { normal, xAxis, yAxis };
}

/**
 * Canonical sketch plane frame from a plane origin+normal. Mirrors the
 * frame `sketchSolver.derivePlaneFrame` chooses for a tilted coplanar sketch
 * (shared-Z sketches use world XY): U = world +X projected onto the plane
 * (world +Y when normal ∥ X), V = normal × U with the normal sign flipped so V
 * points toward world +Z where possible. Horizontal/vertical constraints and
 * rectangle creation therefore mean the same axes the solver uses.
 */
export function sketchPlaneFrame(origin: Vec3 = [0, 0, 0], normalRaw: Vec3 = [0, 0, 1]): SketchPlaneFrame {
  let normal = NORM3(normalRaw);
  if (LEN3(normal) < 0.5) normal = [0, 0, 1];
  if (Math.abs(normal[2]) > 1 - 1e-9) {
    // Shared-Z sketch: the solver keeps the world XY frame and +Z normal.
    return {
      origin: [0, 0, origin[2]],
      u: [1, 0, 0],
      v: [0, 1, 0],
      normal: [0, 0, 1],
      mode: "xy",
    };
  }
  let u = SUB3([1, 0, 0], SCALE3(normal, DOT3([1, 0, 0], normal)));
  if (LEN3(u) < 1e-6) u = SUB3([0, 1, 0], SCALE3(normal, DOT3([0, 1, 0], normal)));
  u = NORM3(u);
  let v = NORM3(CROSS3(normal, u));
  if (v[2] < -1e-9 || (Math.abs(v[2]) <= 1e-9 && normal[2] < 0)) {
    normal = SCALE3(normal, -1);
    v = SCALE3(v, -1);
  }
  return { origin: [...origin] as Vec3, u, v, normal, mode: "plane" };
}

export function toPlaneLocal(frame: SketchPlaneFrame, p: Vec3): [number, number] {
  const d = SUB3(p, frame.origin);
  return [DOT3(d, frame.u), DOT3(d, frame.v)];
}

export function fromPlaneLocal(frame: SketchPlaneFrame, x: number, y: number): Vec3 {
  return ADD3(frame.origin, ADD3(SCALE3(frame.u, x), SCALE3(frame.v, y)));
}

/** Project an arbitrary point onto the frame's plane (along the plane normal). */
export function projectOntoSketchPlane(frame: SketchPlaneFrame, p: Vec3): Vec3 {
  const [x, y] = toPlaneLocal(frame, p);
  return fromPlaneLocal(frame, x, y);
}

function pointOnCircle(center: Vec3, normal: Vec3, radius: number, angleDeg: number): Vec3 {
  const b = gpAx2Basis(normal);
  const a = (angleDeg * Math.PI) / 180;
  return ADD3(center, ADD3(SCALE3(b.xAxis, radius * Math.cos(a)), SCALE3(b.yAxis, radius * Math.sin(a))));
}

/** Model-space position of one sketch point slot, or null when the op/slot does not expose it. */
export function sketchPointPosition(op: EditOp, at: SketchPointRef["at"]): Vec3 | null {
  if (op.op === "addLine") {
    if (at === "start" && finiteVec3(op.start)) return [...op.start] as Vec3;
    if (at === "end" && finiteVec3(op.end)) return [...op.end] as Vec3;
    return null;
  }
  if (op.op === "addPoint") {
    return at === "position" && finiteVec3(op.position) ? [...op.position] as Vec3 : null;
  }
  if (op.op === "addCircleProfile") {
    return at === "center" && finiteVec3(op.center) ? [...op.center] as Vec3 : null;
  }
  if (op.op === "addArc") {
    if (!finiteVec3(op.center) || !finiteVec3(op.normal) || LEN3(op.normal) <= 1e-12 || !(op.radius > 0)) return null;
    if (at === "center") return [...op.center] as Vec3;
    if (at === "start") return pointOnCircle(op.center, op.normal, op.radius, op.startAngleDeg);
    if (at === "end") return pointOnCircle(op.center, op.normal, op.radius, op.endAngleDeg);
    return null;
  }
  if (op.op === "addEllipseArc") {
    if (!finiteVec3(op.center) || !finiteVec3(op.normal) || !finiteVec3(op.up) || !(op.radiusX > 0) || !(op.radiusY > 0)) return null;
    if (at === "center") return [...op.center] as Vec3;
    const normal = NORM3(op.normal);
    const uRaw = SUB3(op.up, SCALE3(normal, DOT3(op.up, normal)));
    if (LEN3(uRaw) <= 1e-12) return null;
    const u = NORM3(uRaw);
    const v = NORM3(CROSS3(normal, u));
    if (at === "focus") {
      const swap = op.radiusY > op.radiusX;
      const major = Math.max(op.radiusX, op.radiusY);
      const minor = Math.min(op.radiusX, op.radiusY);
      const c = Math.sqrt(Math.max(0, major * major - minor * minor));
      return ADD3(op.center, SCALE3(swap ? v : u, c));
    }
    if (at === "start" || at === "end") {
      const deg = at === "start" ? op.startAngleDeg : op.endAngleDeg;
      const a = (deg * Math.PI) / 180;
      return ADD3(op.center, ADD3(SCALE3(u, op.radiusX * Math.cos(a)), SCALE3(v, op.radiusY * Math.sin(a))));
    }
    return null;
  }
  return null;
}

export interface SketchPointHit {
  ref: SketchPointRef;
  position: Vec3;
}

/** Every solvable point slot across `ops`, with model-space positions. */
export function collectSketchPoints(ops: readonly EditOp[]): SketchPointHit[] {
  const out: SketchPointHit[] = [];
  const slots: SketchPointRef["at"][] = ["start", "end", "position", "center", "focus"];
  ops.forEach((op, index) => {
    const relevant =
      op.op === "addLine" ? (["start", "end"] as const)
      : op.op === "addPoint" ? (["position"] as const)
      : op.op === "addCircleProfile" ? (["center"] as const)
      : op.op === "addArc" ? (["center", "start", "end"] as const)
      : op.op === "addEllipseArc" ? (["center", "start", "end", "focus"] as const)
      : [];
    for (const at of relevant) {
      const position = sketchPointPosition(op, at);
      if (position) out.push({ ref: { op: index, at }, position });
    }
  });
  void slots;
  return out;
}

function arcSegments(center: Vec3, normal: Vec3, radius: number, startDeg: number, endDeg: number, samples = 48): Array<[Vec3, Vec3]> {
  let sweep = endDeg - startDeg;
  while (sweep <= 0) sweep += 360;
  const n = Math.max(4, Math.min(256, Math.ceil((samples * sweep) / 360)));
  const segs: Array<[Vec3, Vec3]> = [];
  let prev = pointOnCircle(center, normal, radius, startDeg);
  for (let i = 1; i <= n; i++) {
    const next = pointOnCircle(center, normal, radius, startDeg + (sweep * i) / n);
    segs.push([prev, next]);
    prev = next;
  }
  return segs;
}

export interface SketchCurvePreviewOptions {
  /** Replace one point slot's position (drag preview). */
  override?: { ref: SketchPointRef; position: Vec3 };
  /** Restrict to one op index (dragged curve only); omit for every sketch curve. */
  onlyOp?: number;
  samples?: number;
}

/**
 * Tessellated line segments + point markers for sketch curves, optionally with
 * one dragged point slot overridden. Used for the viewer drag/click preview.
 */
export function sketchCurveSegments(
  ops: readonly EditOp[],
  options: SketchCurvePreviewOptions = {}
): { segments: Array<[Vec3, Vec3]>; points: Vec3[] } {
  const segments: Array<[Vec3, Vec3]> = [];
  const points: Vec3[] = [];
  const override = options.override;
  const overrideFor = (opIndex: number, at: SketchPointRef["at"], fallback: Vec3): Vec3 =>
    override && override.ref.op === opIndex && override.ref.at === at ? [...override.position] as Vec3 : fallback;
  const samples = options.samples ?? 48;
  ops.forEach((op, index) => {
    if (options.onlyOp !== undefined && index !== options.onlyOp) return;
    if (op.op === "addPoint") {
      const p = sketchPointPosition(op, "position");
      if (p) points.push(overrideFor(index, "position", p));
      return;
    }
    if (op.op === "addLine") {
      const s = sketchPointPosition(op, "start"), e = sketchPointPosition(op, "end");
      if (!s || !e) return;
      const start = overrideFor(index, "start", s), end = overrideFor(index, "end", e);
      segments.push([start, end]);
      points.push(start, end);
      return;
    }
    if (op.op === "addCircleProfile") {
      const c = sketchPointPosition(op, "center");
      if (!c || !finiteVec3(op.normal) || !(op.radius > 0)) return;
      const center = overrideFor(index, "center", c);
      const n = Math.max(12, Math.min(256, samples));
      let prev = pointOnCircle(center, op.normal, op.radius, 0);
      for (let i = 1; i <= n; i++) {
        const next = pointOnCircle(center, op.normal, op.radius, (360 * i) / n);
        segments.push([prev, next]);
        prev = next;
      }
      points.push(center);
      return;
    }
    if (op.op === "addArc") {
      const c = sketchPointPosition(op, "center");
      if (!c || !finiteVec3(op.normal) || !(op.radius > 0)) return;
      const center = overrideFor(index, "center", c);
      let radius = op.radius;
      let startDeg = op.startAngleDeg;
      let endDeg = op.endAngleDeg;
      if (override && override.ref.op === index && (override.ref.at === "start" || override.ref.at === "end")) {
        const b = gpAx2Basis(op.normal);
        const d = SUB3(override.position, center);
        const x = DOT3(d, b.xAxis), y = DOT3(d, b.yAxis);
        const deg = (Math.atan2(y, x) * 180) / Math.PI;
        if (override.ref.at === "start") startDeg = deg; else endDeg = deg;
      }
      segments.push(...arcSegments(center, op.normal, radius, startDeg, endDeg, samples));
      points.push(center);
      return;
    }
    if (op.op === "addEllipseArc") {
      const c = sketchPointPosition(op, "center");
      if (!c || !finiteVec3(op.normal) || !finiteVec3(op.up) || !(op.radiusX > 0) || !(op.radiusY > 0)) return;
      const center = overrideFor(index, "center", c);
      const normal = NORM3(op.normal);
      const uRaw = SUB3(op.up, SCALE3(normal, DOT3(op.up, normal)));
      if (LEN3(uRaw) <= 1e-12) return;
      const u = NORM3(uRaw), v = NORM3(CROSS3(normal, u));
      let sweep = op.endAngleDeg - op.startAngleDeg;
      while (sweep <= 0) sweep += 360;
      const n = Math.max(8, Math.min(256, Math.ceil((samples * sweep) / 360)));
      const at = (deg: number): Vec3 => {
        const a = (deg * Math.PI) / 180;
        return ADD3(center, ADD3(SCALE3(u, op.radiusX * Math.cos(a)), SCALE3(v, op.radiusY * Math.sin(a))));
      };
      let prev = at(op.startAngleDeg);
      for (let i = 1; i <= n; i++) {
        const next = at(op.startAngleDeg + (sweep * i) / n);
        segments.push([prev, next]);
        prev = next;
      }
      points.push(center);
    }
  });
  return { segments, points };
}

/**
 * Canonical frame from the existing sketch ops (shared-Z -> XY; otherwise
 * first non-collinear triple / curve normals), falling back to the given plane
 * when there is not enough geometry. Used by viewer-level dragging to project
 * the pointer onto the sketch's own plane.
 */
export function sketchFrameFromOps(ops: readonly EditOp[], fallback?: { origin: Vec3; normal: Vec3 }): SketchPlaneFrame {
  const pts: Vec3[] = [];
  let normal: Vec3 | null = null;
  for (const op of ops) {
    if (op.op === "addLine") { if (finiteVec3(op.start)) pts.push(op.start); if (finiteVec3(op.end)) pts.push(op.end); }
    else if (op.op === "addPoint" && finiteVec3(op.position)) pts.push(op.position);
    else if (op.op === "addCircleProfile" && finiteVec3(op.center)) {
      pts.push(op.center);
      if (finiteVec3(op.normal) && LEN3(op.normal) > 1e-12) normal ??= NORM3(op.normal);
    } else if (op.op === "addArc" && finiteVec3(op.center)) {
      pts.push(op.center);
      if (finiteVec3(op.normal) && LEN3(op.normal) > 1e-12) normal ??= NORM3(op.normal);
    } else if (op.op === "addEllipseArc" && finiteVec3(op.center)) {
      pts.push(op.center);
      if (finiteVec3(op.normal) && LEN3(op.normal) > 1e-12) normal ??= NORM3(op.normal);
    }
  }
  if (pts.length >= 1) {
    const p0 = pts[0];
    const sameZ = pts.every((p) => Math.abs(p[2] - p0[2]) <= 1e-6);
    if (normal && !(sameZ && Math.abs(normal[2]) > 1 - 1e-9)) return sketchPlaneFrame(p0, normal);
    if (sameZ) return sketchPlaneFrame([0, 0, p0[2]], [0, 0, 1]);
    if (normal) return sketchPlaneFrame(p0, normal);
  }
  if (pts.length >= 2) {
    const p0 = pts[0];
    let p1: Vec3 | null = null; let maxD = 0;
    for (const p of pts.slice(1)) {
      const d = LEN3(SUB3(p, p0));
      if (d > maxD) { maxD = d; p1 = p; }
    }
    if (p1 && maxD > 1e-9) {
      const dir1 = NORM3(SUB3(p1, p0));
      let n: Vec3 | null = null; let best = 0;
      for (const p of pts.slice(1)) {
        const d = SUB3(p, p0);
        const off = SUB3(d, SCALE3(dir1, DOT3(d, dir1)));
        const l = LEN3(off);
        if (l > best) { best = l; n = NORM3(CROSS3(dir1, d)); }
      }
      if (n && best > 1e-9) return sketchPlaneFrame(p0, n);
    }
    if (fallback) return sketchPlaneFrame(fallback.origin, fallback.normal);
    // Two points on a tilted plane with no normal: any plane through them is
    // ambiguous; drag still needs a projection plane — the caller's fallback
    // (screen-facing plane) is handled there.
    return sketchPlaneFrame(p0, [0, 0, 1]);
  }
  if (fallback) return sketchPlaneFrame(fallback.origin, fallback.normal);
  return sketchPlaneFrame([0, 0, 0], [0, 0, 1]);
}
