/**
 * Pure read-only check for missing sketch constraints (roadmap 2.8).
 *
 * Inspects existing sketch ops (`addLine`, `addArc`, `addCircleProfile`,
 * `addPoint`) and the stored `SketchConstraint[]` within a tolerance and
 * suggests constraints that would close near-gaps, snap near-axis lines,
 * equalize near-equal lengths/radii, or flag zero-length curves.
 *
 * Never modifies ops or constraints and never invokes PlaneGCS. Suggestions
 * that directly contradict an existing constraint are flagged with
 * `wouldConflict: true` and `conflictReason`.
 */

import type { EditOp, Vec3 } from "./editOps";
import type { SketchConstraint, SketchPointRef } from "./sketchConstraints";

export type MissingConstraintKind =
  | "coincident"
  | "horizontal"
  | "vertical"
  | "equalLength"
  | "equalRadius"
  | "degenerate";

export interface MissingConstraintSuggestion {
  kind: MissingConstraintKind;
  /** Human-readable explanation of the detected near-condition or defect. */
  description: string;
  /** Measured gap / angle error / length difference / radius in mm or degrees. */
  measure: number;
  unit: "mm" | "deg";
  /** Op indices involved (full op list indices). */
  ops: number[];
  /** Proposed constraint to add; absent for `degenerate` curves. */
  constraint?: SketchConstraint;
  /** True when adding `constraint` directly conflicts with an existing constraint. */
  wouldConflict: boolean;
  conflictReason?: string;
}

export interface MissingConstraintReport {
  tolerance: number;
  angleToleranceDeg: number;
  suggestions: MissingConstraintSuggestion[];
  counts: Record<MissingConstraintKind, number>;
}

export interface AnalyzeMissingOptions {
  /** Linear tolerance in mm (default 0.05 mm). Must be finite and > 0. */
  tolerance?: number;
  /** Angle tolerance in degrees for horizontal/vertical detection (default 1°). Must be finite and > 0. */
  angleToleranceDeg?: number;
}

interface EndpointEntry {
  ref: SketchPointRef;
  pos: Vec3;
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function arcPoint(center: Vec3, normal: Vec3, radius: number, angleDeg: number): Vec3 | null {
  const nLen = Math.hypot(normal[0], normal[1], normal[2]);
  if (nLen <= 1e-12) return null;
  const n: Vec3 = [normal[0] / nLen, normal[1] / nLen, normal[2] / nLen];
  const ref: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  // u = normalize(ref - (ref·n)n)
  const dot = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
  const ux = ref[0] - dot * n[0], uy = ref[1] - dot * n[1], uz = ref[2] - dot * n[2];
  const uLen = Math.hypot(ux, uy, uz);
  if (uLen <= 1e-12) return null;
  const u: Vec3 = [ux / uLen, uy / uLen, uz / uLen];
  // v = n × u
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad) * radius;
  const s = Math.sin(rad) * radius;
  return [center[0] + u[0] * c + v[0] * s, center[1] + u[1] * c + v[1] * s, center[2] + u[2] * c + v[2] * s];
}

function pointKey(r: SketchPointRef): string {
  return `${r.op}:${r.at}`;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function hasCoincident(constraints: readonly SketchConstraint[], a: SketchPointRef, b: SketchPointRef): boolean {
  const target = pairKey(pointKey(a), pointKey(b));
  return constraints.some((c) => c.kind === "coincident" && pairKey(pointKey(c.a), pointKey(c.b)) === target);
}

function findPointDistanceConflict(constraints: readonly SketchConstraint[], a: SketchPointRef, b: SketchPointRef, tol: number): string | undefined {
  const target = pairKey(pointKey(a), pointKey(b));
  for (const c of constraints) {
    if (
      (c.kind === "distance" || c.kind === "distanceX" || c.kind === "distanceY") &&
      pairKey(pointKey(c.a), pointKey(c.b)) === target &&
      Math.abs(c.value) > tol
    ) {
      return `Existing ${c.kind} constraint requires ${c.value} mm between those points.`;
    }
  }
  return undefined;
}

function hasLineConstraint(constraints: readonly SketchConstraint[], op: number, kind: "horizontal" | "vertical"): boolean {
  return constraints.some((c) => c.kind === kind && c.line.op === op);
}

function hasPairOpConstraint(constraints: readonly SketchConstraint[], opA: number, opB: number, kind: "equalLength" | "equalRadius"): boolean {
  const target = pairKey(String(opA), String(opB));
  return constraints.some((c) => c.kind === kind && pairKey(String(c.a.op), String(c.b.op)) === target);
}

/**
 * Analyzes sketch ops and returns read-only missing-constraint suggestions.
 * Pure, deterministic, and safe to run on both host and webview.
 */
export function analyzeMissingSketchConstraints(
  ops: readonly EditOp[],
  constraints: readonly SketchConstraint[] = [],
  options: AnalyzeMissingOptions = {}
): MissingConstraintReport {
  const tolerance = options.tolerance ?? 0.05;
  const angleToleranceDeg = options.angleToleranceDeg ?? 1;
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error(`tolerance must be a finite number > 0 (mm), got ${String(tolerance)}.`);
  }
  if (!Number.isFinite(angleToleranceDeg) || angleToleranceDeg <= 0 || angleToleranceDeg >= 45) {
    throw new Error(`angleToleranceDeg must be a finite number in (0, 45), got ${String(angleToleranceDeg)}.`);
  }

  const suggestions: MissingConstraintSuggestion[] = [];
  const endpoints: EndpointEntry[] = [];
  const lines: Array<{ op: number; start: Vec3; end: Vec3; length: number }> = [];
  const radial: Array<{ op: number; radius: number }> = [];

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.op === "addLine") {
      const len = dist3(op.start, op.end);
      if (len <= tolerance) {
        suggestions.push({
          kind: "degenerate",
          description: `Line op ${i} has length ${Number(len.toPrecision(4))} mm (≤ ${tolerance} mm).`,
          measure: len,
          unit: "mm",
          ops: [i],
          wouldConflict: false,
        });
      } else {
        lines.push({ op: i, start: op.start, end: op.end, length: len });
        endpoints.push({ ref: { op: i, at: "start" }, pos: op.start });
        endpoints.push({ ref: { op: i, at: "end" }, pos: op.end });
      }
    } else if (op.op === "addArc") {
      const r = op.radius;
      const sweepRad = Math.abs(op.endAngleDeg - op.startAngleDeg) * (Math.PI / 180);
      const arcLen = r * sweepRad;
      if (r <= tolerance || arcLen <= tolerance) {
        const m = Math.min(r, arcLen);
        suggestions.push({
          kind: "degenerate",
          description: `Arc op ${i} is degenerate (radius ${Number(r.toPrecision(4))} mm, length ${Number(arcLen.toPrecision(4))} mm).`,
          measure: m,
          unit: "mm",
          ops: [i],
          wouldConflict: false,
        });
      } else {
        radial.push({ op: i, radius: r });
        const startPt = arcPoint(op.center, op.normal, r, op.startAngleDeg);
        const endPt = arcPoint(op.center, op.normal, r, op.endAngleDeg);
        if (startPt) endpoints.push({ ref: { op: i, at: "start" }, pos: startPt });
        if (endPt) endpoints.push({ ref: { op: i, at: "end" }, pos: endPt });
      }
    } else if (op.op === "addCircleProfile") {
      if (op.radius <= tolerance) {
        suggestions.push({
          kind: "degenerate",
          description: `Circle op ${i} has radius ${Number(op.radius.toPrecision(4))} mm (≤ ${tolerance} mm).`,
          measure: op.radius,
          unit: "mm",
          ops: [i],
          wouldConflict: false,
        });
      } else {
        radial.push({ op: i, radius: op.radius });
      }
    } else if (op.op === "addPoint") {
      endpoints.push({ ref: { op: i, at: "position" }, pos: op.position });
    }
  }

  // 1. Nearly touching endpoint pairs (coincident)
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const ea = endpoints[i];
      const eb = endpoints[j];
      if (ea.ref.op === eb.ref.op) continue;
      const gap = dist3(ea.pos, eb.pos);
      if (gap > tolerance) continue;
      if (hasCoincident(constraints, ea.ref, eb.ref)) continue;
      const conflictReason = findPointDistanceConflict(constraints, ea.ref, eb.ref, tolerance);
      suggestions.push({
        kind: "coincident",
        description: `Endpoints ${ea.ref.op}.${ea.ref.at} and ${eb.ref.op}.${eb.ref.at} are ${Number(gap.toPrecision(4))} mm apart.`,
        measure: gap,
        unit: "mm",
        ops: [ea.ref.op, eb.ref.op],
        constraint: { kind: "coincident", a: ea.ref, b: eb.ref },
        wouldConflict: conflictReason !== undefined,
        ...(conflictReason ? { conflictReason } : {}),
      });
    }
  }

  // 2. Lines nearly horizontal or vertical (in XY plane)
  for (const line of lines) {
    const dx = Math.abs(line.end[0] - line.start[0]);
    const dy = Math.abs(line.end[1] - line.start[1]);
    const dz = Math.abs(line.end[2] - line.start[2]);
    if (dz > tolerance && Math.hypot(dx, dy) <= tolerance) continue;
    const angleFromX = (Math.atan2(dy, dx) * 180) / Math.PI;
    const angleFromY = 90 - angleFromX;
    if (angleFromX <= angleToleranceDeg && !hasLineConstraint(constraints, line.op, "horizontal")) {
      const alreadyVert = hasLineConstraint(constraints, line.op, "vertical");
      suggestions.push({
        kind: "horizontal",
        description: `Line op ${line.op} is ${Number(angleFromX.toPrecision(4))}° from horizontal.`,
        measure: angleFromX,
        unit: "deg",
        ops: [line.op],
        constraint: { kind: "horizontal", line: { op: line.op } },
        wouldConflict: alreadyVert,
        ...(alreadyVert ? { conflictReason: `Line op ${line.op} is already constrained vertical.` } : {}),
      });
    } else if (angleFromY <= angleToleranceDeg && !hasLineConstraint(constraints, line.op, "vertical")) {
      const alreadyHoriz = hasLineConstraint(constraints, line.op, "horizontal");
      suggestions.push({
        kind: "vertical",
        description: `Line op ${line.op} is ${Number(angleFromY.toPrecision(4))}° from vertical.`,
        measure: angleFromY,
        unit: "deg",
        ops: [line.op],
        constraint: { kind: "vertical", line: { op: line.op } },
        wouldConflict: alreadyHoriz,
        ...(alreadyHoriz ? { conflictReason: `Line op ${line.op} is already constrained horizontal.` } : {}),
      });
    }
  }

  // 3. Nearly equal line lengths
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const la = lines[i];
      const lb = lines[j];
      const diff = Math.abs(la.length - lb.length);
      if (diff > tolerance) continue;
      if (hasPairOpConstraint(constraints, la.op, lb.op, "equalLength")) continue;
      suggestions.push({
        kind: "equalLength",
        description: `Lines op ${la.op} and op ${lb.op} differ in length by ${Number(diff.toPrecision(4))} mm.`,
        measure: diff,
        unit: "mm",
        ops: [la.op, lb.op],
        constraint: { kind: "equalLength", a: { op: la.op }, b: { op: lb.op } },
        wouldConflict: false,
      });
    }
  }

  // 4. Nearly equal arc/circle radii
  for (let i = 0; i < radial.length; i++) {
    for (let j = i + 1; j < radial.length; j++) {
      const ra = radial[i];
      const rb = radial[j];
      const diff = Math.abs(ra.radius - rb.radius);
      if (diff > tolerance) continue;
      if (hasPairOpConstraint(constraints, ra.op, rb.op, "equalRadius")) continue;
      suggestions.push({
        kind: "equalRadius",
        description: `Curves op ${ra.op} and op ${rb.op} differ in radius by ${Number(diff.toPrecision(4))} mm.`,
        measure: diff,
        unit: "mm",
        ops: [ra.op, rb.op],
        constraint: { kind: "equalRadius", a: { op: ra.op }, b: { op: rb.op } },
        wouldConflict: false,
      });
    }
  }

  const counts: Record<MissingConstraintKind, number> = {
    coincident: 0,
    horizontal: 0,
    vertical: 0,
    equalLength: 0,
    equalRadius: 0,
    degenerate: 0,
  };
  for (const s of suggestions) counts[s.kind]++;

  return { tolerance, angleToleranceDeg, suggestions, counts };
}
