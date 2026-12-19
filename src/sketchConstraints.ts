import type { EditOp } from "./editOps";

/**
 * Sketch constraints (roadmap "Constrained 2D sketches", Phase 1 + Phase 2
 * line/point kinds): a list stored additively in the edits sidecar,
 * referencing the sketched ops by index + point slot. Phase 2 adds parallel,
 * perpendicular, angle and pointOnLine; arcs/circles, tangency/radius and
 * click-to-place/dragging remain later increments. The replay kernel never sees them — they only steer
 * the solver (`solve_sketch`), which writes numbers back into the ops' own
 * fields. A document with constraints opens identically in a build without
 * the solver; a constraint whose op index no longer resolves is dropped at
 * parse (tolerant, like ops), never fatal.
 */
export interface SketchPointRef {
  /** Index into the FULL op list (the persisted list, not a replay tail). */
  op: number;
  /** `start`/`end` for addLine; `position` for addPoint. */
  at: "start" | "end" | "position";
}

export interface SketchLineRef {
  op: number;
}

export type SketchConstraint =
  | { kind: "coincident"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "horizontal"; line: SketchLineRef }
  | { kind: "vertical"; line: SketchLineRef }
  | { kind: "horizontalPoints"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "verticalPoints"; a: SketchPointRef; b: SketchPointRef }
  | { kind: "distanceX"; a: SketchPointRef; b: SketchPointRef; value: number }
  | { kind: "distanceY"; a: SketchPointRef; b: SketchPointRef; value: number }
  | { kind: "distance"; a: SketchPointRef; b: SketchPointRef; value: number }
  | { kind: "equalLength"; a: SketchLineRef; b: SketchLineRef }
  | { kind: "parallel"; a: SketchLineRef; b: SketchLineRef }
  | { kind: "perpendicular"; a: SketchLineRef; b: SketchLineRef }
  /** Signed angle between the two line directions in degrees (PlaneGCS l2l_angle_ll). */
  | { kind: "angle"; a: SketchLineRef; b: SketchLineRef; value: number }
  | { kind: "pointOnLine"; point: SketchPointRef; line: SketchLineRef }
  | { kind: "fixed"; at: SketchPointRef };

/** Hard cap per document (each becomes a solver primitive set). */
export const MAX_SKETCH_CONSTRAINTS = 512;

const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function pointRef(raw: unknown): SketchPointRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as { op?: unknown; at?: unknown };
  if (typeof r.op !== "number" || !Number.isInteger(r.op) || r.op < 0) return null;
  if (r.at !== "start" && r.at !== "end" && r.at !== "position") return null;
  return { op: r.op, at: r.at };
}
function lineRef(raw: unknown): SketchLineRef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as { op?: unknown };
  if (typeof r.op !== "number" || !Number.isInteger(r.op) || r.op < 0) return null;
  return { op: r.op };
}

/** Which point slots an op kinds exposes to the solver (Phase 1 geometry). */
export function pointSlotOf(op: EditOp, at: SketchPointRef["at"]): boolean {
  if (op.op === "addLine") return at === "start" || at === "end";
  if (op.op === "addPoint") return at === "position";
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
      case "distance":
        if (a && b && isFiniteNum(e.value)) out.push({ kind: e.kind, a, b, value: e.value });
        break;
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
        if (la && lb && isFiniteNum(e.value)) out.push({ kind: "angle", a: la, b: lb, value: e.value });
        break;
      }
      case "pointOnLine": {
        const at = pointRef(e.point);
        const l = lineRef(e.line);
        if (at && l) out.push({ kind: "pointOnLine", point: at, line: l });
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
    case "distanceX": return `Δx ${P(c.a)}→${P(c.b)} = ${c.value}`;
    case "distanceY": return `Δy ${P(c.a)}→${P(c.b)} = ${c.value}`;
    case "distance": return `dist ${P(c.a)}–${P(c.b)} = ${c.value}`;
    case "equalLength": return `length ${L(c.a)} = ${L(c.b)}`;
    case "parallel": return `parallel ${L(c.a)} ∥ ${L(c.b)}`;
    case "perpendicular": return `perpendicular ${L(c.a)} ⊥ ${L(c.b)}`;
    case "angle": return `angle ${L(c.a)}–${L(c.b)} = ${c.value}°`;
    case "pointOnLine": return `point ${P(c.point)} on ${L(c.line)}`;
    case "fixed": return `fixed ${P(c.at)}`;
  }
}
