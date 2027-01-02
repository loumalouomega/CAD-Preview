import type { EditOp } from "./editOps";

/**
 * Sketch constraints (roadmap "Constrained 2D sketches", Phase 1 + Phase 2):
 * a list stored additively in the edits sidecar, referencing the sketched ops
 * by index + point slot. Phase 2 adds parallel/perpendicular/angle/pointOnLine,
 * plane-local solving, arcs/circles through `radius`/`equalRadius`/`tangent`/
 * `pointOnCircle`, and point dragging via `solve_sketch`'s `drag` argument;
 * the follow-up constraint slice adds point-to-line distance, line symmetry
 * and circle/arc diameter.
 * The replay kernel never sees these constraints — they only steer the solver
 * (`solve_sketch`), which writes numbers back into the ops' own fields. A
 * document with constraints opens identically in a build without the solver;
 * a constraint whose op index no longer resolves is dropped at parse
 * (tolerant, like ops), never fatal.
 */
export interface SketchPointRef {
  /** Index into the FULL op list (the persisted list, not a replay tail). */
  op: number;
  /** `start`/`end` for addLine (and the arc endpoints for addArc/addEllipseArc); `center` for addArc/addCircleProfile/addEllipseArc; `focus` for addEllipseArc's focal point; `position` for addPoint. */
  at: "start" | "end" | "position" | "center" | "focus";
}

export interface SketchLineRef {
  op: number;
}

/** A line, arc or circle op referenced by index (`addLine`/`addArc`/`addCircleProfile`). */
export interface SketchCurveRef {
  op: number;
}

export type SketchConstraint =
  | { kind: "coincident"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "horizontal"; line: SketchLineRef }
  | { kind: "vertical"; line: SketchLineRef }
  | { kind: "horizontalPoints"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "verticalPoints"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "distanceX"; a: SketchPointRef; b: SketchPointRef; value: number; /** Optional driving variable/expression: evaluated against document variables before solving; `value` is the last-good numeric cache. */ expr?: string }
  | { kind: "distanceY"; a: SketchPointRef; b: SketchPointRef; value: number; expr?: string }
  | { kind: "distance"; a: SketchPointRef; b: SketchPointRef; value: number; expr?: string }
  | { kind: "equalLength"; a: SketchLineRef; b: SketchLineRef }
  | { kind: "parallel"; a: SketchLineRef; b: SketchLineRef }
  | { kind: "perpendicular"; a: SketchLineRef; b: SketchLineRef }
  /** Signed angle between the two line directions in degrees (PlaneGCS l2l_angle_ll). */
  | { kind: "angle"; a: SketchLineRef; b: SketchLineRef; value: number; expr?: string }
  | { kind: "pointOnLine"; point: SketchPointRef; line: SketchLineRef }
  | { kind: "radius"; entity: SketchCurveRef; value: number; expr?: string }
  | { kind: "equalRadius"; a: SketchCurveRef; b: SketchCurveRef }
  | { kind: "tangent"; a: SketchCurveRef; b: SketchCurveRef }
  | { kind: "pointOnCircle"; point: SketchPointRef; curve: SketchCurveRef }
  /** Point lies on an elliptical arc's underlying ellipse (addEllipseArc; the full ellipse in PlaneGCS). */
  | { kind: "pointOnEllipse"; point: SketchPointRef; curve: SketchCurveRef }
  /** Point-to-line distance (PlaneGCS p2l_distance); `value` is the signed/magnitude distance in the sketch frame. */
  | { kind: "pointLineDistance"; point: SketchPointRef; line: SketchLineRef; value: number; expr?: string }
  /** Two points symmetric about a line (PlaneGCS p2p_symmetric_ppl). */
  | { kind: "symmetric"; a: SketchPointRef; b: SketchPointRef; line: SketchLineRef }
  /** Diameter driving constraint for a circle profile or arc (PlaneGCS circle_diameter / arc_diameter). */
  | { kind: "diameter"; entity: SketchCurveRef; value: number; expr?: string }
  /** Two points symmetric about a centre point (PlaneGCS p2p_symmetric_ppp). */
  | { kind: "pointSymmetric"; a: SketchPointRef; b: SketchPointRef; about: SketchPointRef }
  /** A point lies on the perpendicular bisector of a line (PlaneGCS point_on_perp_bisector_pl). */
  | { kind: "pointOnPerpBisector"; point: SketchPointRef; line: SketchLineRef }
  /** Driving arc length for an addArc (PlaneGCS arc_length); value is in sketch length units. */
  | { kind: "arcLength"; entity: SketchCurveRef; value: number; expr?: string }
  /** A point is the midpoint of a line segment (PlaneGCS p2p_symmetric_ppp on the line's endpoints about the point). */
  | { kind: "midpoint"; point: SketchPointRef; line: SketchLineRef }
  /** Three points are collinear: `point` lies on the line through `a` and `b` (PlaneGCS point_on_line_ppp). */
  | { kind: "collinear"; point: SketchPointRef; a: SketchPointRef; b: SketchPointRef }
  /** Two circles/arcs/ellipses share a centre (PlaneGCS p2p_coincident on their centre points). */
  | { kind: "concentric"; a: SketchCurveRef; b: SketchCurveRef }
  | { kind: "fixed"; at: SketchPointRef };

/**
 * The constraints after the op list changed: `indexMap[old]` is an op's new
 * index, or -1 when it is gone. An index the map does not cover is gone too. A
 * constraint goes with any op it used.
 */
export function remapSketchConstraints(constraints: readonly SketchConstraint[], indexMap: readonly number[]): SketchConstraint[] {
  const out: SketchConstraint[] = [];
  for (const c of constraints) {
    const next: Record<string, unknown> = { ...c };
    let kept = true;
    for (const [key, ref] of Object.entries(c)) {
      if (!ref || typeof ref !== "object") continue;
      const op = indexMap[(ref as SketchLineRef).op] ?? -1;
      if (op < 0) kept = false;
      next[key] = { ...ref, op };
    }
    if (kept) out.push(next as unknown as SketchConstraint);
  }
  return out;
}

/** The ops that a constraint holds on to. */
export const sketchConstraintOps = (c: SketchConstraint): number[] =>
  Object.values(c).flatMap((ref: unknown) => (ref && typeof ref === "object" ? [(ref as SketchLineRef).op] : []));

/** The index map of an unchanged list of `length` ops: constraints on anything past its end go. */
export const sameIndices = (length: number): number[] => Array.from({ length }, (_, i) => i);

/** The index map after the op at `index` was taken out of a list of `length`. */
export const indicesWithout = (length: number, index: number): number[] => sameIndices(length).map((i) => (i === index ? -1 : i > index ? i - 1 : i));

/** Hard cap per document (each becomes a solver primitive set). */
export const MAX_SKETCH_CONSTRAINTS = 512;

const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function pointRef(raw: unknown): SketchPointRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as { op?: unknown; at?: unknown };
  if (typeof r.op !== "number" || !Number.isInteger(r.op) || r.op < 0) return null;
  if (r.at !== "start" && r.at !== "end" && r.at !== "position" && r.at !== "center" && r.at !== "focus") return null;
  return { op: r.op, at: r.at };
}
function lineRef(raw: unknown): SketchLineRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as { op?: unknown };
  if (typeof r.op !== "number" || !Number.isInteger(r.op) || r.op < 0) return null;
  return { op: r.op };
}
const curveRef = lineRef;

/** Which point slots an op exposes to the solver (lines/points plus arc endpoints/centres and circle centres). */
export function pointSlotOf(op: EditOp, at: SketchPointRef["at"]): boolean {
  if (op.op === "addLine") return at === "start" || at === "end";
  if (op.op === "addPoint") return at === "position";
  if (op.op === "addArc") return at === "center" || at === "start" || at === "end";
  if (op.op === "addCircleProfile") return at === "center";
  if (op.op === "addEllipseArc") return at === "center" || at === "start" || at === "end" || at === "focus";
  return false;
}

/**
 * Tolerant parse: malformed entries are dropped, valid ones kept (same
 * contract as `validateEditOp`). Returns `undefined` when nothing survives,
 * so absent/empty stays byte-stable in the sidecar.
 */
export function validateSketchConstraints(raw: unknown): SketchConstraint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SketchConstraint[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_SKETCH_CONSTRAINTS) break;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const a = pointRef(e.a);
    const b = pointRef(e.b);
    const line = lineRef(e.line);
    switch (e.kind) {
      case "coincident":
        if (a && b) out.push({ kind: "coincident", a, b });
        break;
      case "horizontal":
        if (line) out.push({ kind: "horizontal", line });
        break;
      case "vertical":
        if (line) out.push({ kind: "vertical", line });
        break;
      case "horizontalPoints":
        if (a && b) out.push({ kind: "horizontalPoints", a, b });
        break;
      case "verticalPoints":
        if (a && b) out.push({ kind: "verticalPoints", a, b });
        break;
      case "distanceX":
      case "distanceY":
      case "distance": {
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (a && b && isFiniteNum(e.value)) out.push({ kind: e.kind, a, b, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "equalLength":
      case "parallel":
      case "perpendicular": {
        const la = lineRef(e.a);
        const lb = lineRef(e.b);
        if (la && lb) out.push({ kind: e.kind, a: la, b: lb });
        break;
      }
      case "angle": {
        const la = lineRef(e.a);
        const lb = lineRef(e.b);
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (la && lb && isFiniteNum(e.value)) out.push({ kind: "angle", a: la, b: lb, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "pointOnLine": {
        const at = pointRef(e.point);
        const l = lineRef(e.line);
        if (at && l) out.push({ kind: "pointOnLine", point: at, line: l });
        break;
      }
      case "radius": {
        const entity = curveRef(e.entity);
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (entity && isFiniteNum(e.value) && e.value > 0) out.push({ kind: "radius", entity, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "equalRadius":
      case "tangent": {
        const ca = curveRef(e.a);
        const cb = curveRef(e.b);
        if (ca && cb) out.push({ kind: e.kind, a: ca, b: cb });
        break;
      }
      case "pointOnCircle": {
        const at = pointRef(e.point);
        const c = curveRef(e.curve);
        if (at && c) out.push({ kind: "pointOnCircle", point: at, curve: c });
        break;
      }
      case "pointOnEllipse": {
        const at = pointRef(e.point);
        const c = curveRef(e.curve);
        if (at && c) out.push({ kind: "pointOnEllipse", point: at, curve: c });
        break;
      }
      case "pointLineDistance": {
        const at = pointRef(e.point);
        const l = lineRef(e.line);
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (at && l && isFiniteNum(e.value)) out.push({ kind: "pointLineDistance", point: at, line: l, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "symmetric": {
        const sa = pointRef(e.a);
        const sb = pointRef(e.b);
        const l = lineRef(e.line);
        if (sa && sb && l) out.push({ kind: "symmetric", a: sa, b: sb, line: l });
        break;
      }
      case "diameter": {
        const entity = curveRef(e.entity);
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (entity && isFiniteNum(e.value) && e.value > 0) out.push({ kind: "diameter", entity, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "pointSymmetric": {
        const sa = pointRef(e.a);
        const sb = pointRef(e.b);
        const about = pointRef(e.about);
        if (sa && sb && about) out.push({ kind: "pointSymmetric", a: sa, b: sb, about });
        break;
      }
      case "pointOnPerpBisector": {
        const at = pointRef(e.point);
        const l = lineRef(e.line);
        if (at && l) out.push({ kind: "pointOnPerpBisector", point: at, line: l });
        break;
      }
      case "arcLength": {
        const entity = curveRef(e.entity);
        const expr = typeof e.expr === "string" && e.expr.trim() !== "" ? e.expr.trim().slice(0, 256) : undefined;
        if (entity && isFiniteNum(e.value) && e.value > 0) out.push({ kind: "arcLength", entity, value: e.value, ...(expr ? { expr } : {}) });
        break;
      }
      case "midpoint": {
        const at = pointRef(e.point);
        const l = lineRef(e.line);
        if (at && l) out.push({ kind: "midpoint", point: at, line: l });
        break;
      }
      case "collinear": {
        const at = pointRef(e.point);
        const pa = pointRef(e.a);
        const pb = pointRef(e.b);
        if (at && pa && pb) out.push({ kind: "collinear", point: at, a: pa, b: pb });
        break;
      }
      case "concentric": {
        const ca = curveRef(e.a);
        const cb = curveRef(e.b);
        if (ca && cb) out.push({ kind: "concentric", a: ca, b: cb });
        break;
      }
      case "fixed": {
        const at = pointRef(e.at);
        if (at) out.push({ kind: "fixed", at });
        break;
      }
      default:
        break;
    }
  }
  return out.length > 0 ? out : undefined;
}

/** Human-readable one-liner for the panel table + tool reports. */
export function describeSketchConstraint(c: SketchConstraint): string {
  const P = (r: SketchPointRef): string => `op${r.op}.${r.at}`;
  const L = (r: SketchLineRef): string => `op${r.op}`;
  switch (c.kind) {
    case "coincident": return `coincident ${P(c.a)} = ${P(c.b)}`;
    case "horizontal": return `horizontal ${L(c.line)}`;
    case "vertical": return `vertical ${L(c.line)}`;
    case "horizontalPoints": return `horizontal ${P(c.a)}–${P(c.b)}`;
    case "verticalPoints": return `vertical ${P(c.a)}–${P(c.b)}`;
    case "distanceX": return `Δx ${P(c.a)}→${P(c.b)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "distanceY": return `Δy ${P(c.a)}→${P(c.b)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "distance": return `dist ${P(c.a)}–${P(c.b)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "equalLength": return `length ${L(c.a)} = ${L(c.b)}`;
    case "parallel": return `parallel ${L(c.a)} ∥ ${L(c.b)}`;
    case "perpendicular": return `perpendicular ${L(c.a)} ⊥ ${L(c.b)}`;
    case "angle": return `angle ${L(c.a)}–${L(c.b)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}°`;
    case "pointOnLine": return `point ${P(c.point)} on ${L(c.line)}`;
    case "radius": return `radius ${L(c.entity)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "equalRadius": return `radius ${L(c.a)} = ${L(c.b)}`;
    case "tangent": return `tangent ${L(c.a)}–${L(c.b)}`;
    case "pointOnCircle": return `point ${P(c.point)} on circle ${L(c.curve)}`;
    case "pointOnEllipse": return `point ${P(c.point)} on ellipse ${L(c.curve)}`;
    case "pointLineDistance": return `dist ${P(c.point)}–${L(c.line)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "symmetric": return `symmetric ${P(c.a)} = ${P(c.b)} about ${L(c.line)}`;
    case "diameter": return `diameter ${L(c.entity)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "pointSymmetric": return `symmetric ${P(c.a)} = ${P(c.b)} about point ${P(c.about)}`;
    case "pointOnPerpBisector": return `point ${P(c.point)} on perpendicular bisector of ${L(c.line)}`;
    case "arcLength": return `arc length ${L(c.entity)} = ${c.expr ? `${c.expr} (${c.value})` : c.value}`;
    case "midpoint": return `midpoint ${P(c.point)} of ${L(c.line)}`;
    case "collinear": return `collinear ${P(c.point)} on ${P(c.a)}–${P(c.b)}`;
    case "concentric": return `concentric ${L(c.a)} = ${L(c.b)}`;
    case "fixed": return `fixed ${P(c.at)}`;
  }
}
