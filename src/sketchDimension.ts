/**
 * Sketch dimension tool (roadmap "Constrained 2D sketches", Phase 2 follow-up):
 * turns a requested dimension (length, Δx/Δy, radius, angle) plus a value into
 * a document variable and a value-bearing constraint driven by that variable.
 * The constraint stores `expr: <variable name>` and a numeric `value` cache;
 * `solveSketch` re-evaluates `expr` against the document variables before
 * PlaneGCS runs, so changing the variable and re-solving moves the geometry.
 *
 * Pure, vscode/DOM/THREE-free: shared by the MCP `sketch_dimension` tool and
 * the host-side path behind the Sketch panel's Dimension control.
 */
import { evaluateVariables, type ParamVariable } from "./editVariables";
import { isValidVariableName } from "./paramExpr";
import type { SketchConstraint, SketchLineRef, SketchPointRef } from "./sketchConstraints";

export type SketchDimensionKind = "distance" | "distanceX" | "distanceY" | "radius" | "diameter" | "arcLength" | "pointLineDistance" | "angle";

export interface SketchDimensionRequest {
  kind: SketchDimensionKind;
  a?: SketchPointRef;
  b?: SketchPointRef;
  /** Radius/diameter (`addArc` / `addCircleProfile`) or arcLength (`addArc`) target. */
  entity?: { op: number };
  /** Point-to-line distance target line (`addLine` op index). */
  line?: { op: number };
  /** Angle operands (two `addLine` op indices). */
  lineA?: { op: number };
  lineB?: { op: number };
  /** Numeric value or expression over the document's variables (and the new variable). */
  value: number | string;
  /** Variable name to create or update; omitted = next free `D1`, `D2`, … */
  variable?: string;
}

export type SketchDimensionPrepared =
  | {
      ok: true;
      constraint: SketchConstraint;
      variables: ParamVariable[];
      values: Record<string, number>;
      variableName: string;
      numericValue: number;
    }
  | { ok: false; reason: string };

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function validPoint(p: unknown): p is SketchPointRef {
  if (!p || typeof p !== "object") return false;
  const r = p as { op?: unknown; at?: unknown };
  return isInt(r.op) && (r.at === "start" || r.at === "end" || r.at === "position" || r.at === "center");
}
function validRef(r: unknown): r is { op: number } {
  return !!r && typeof r === "object" && isInt((r as { op?: unknown }).op);
}

function nextVariableName(vars: ParamVariable[]): string {
  for (let n = 1; ; n++) {
    const name = `D${n}`;
    if (!vars.some((v) => v.name === name)) return name;
  }
}

/**
 * Creates/updates the variable, evaluates it against the current variables and
 * returns the new variable list + the driven constraint (numeric cache +
 * `expr: variableName`). Refuses invalid operands, invalid variable names,
 * failing expressions and non-positive length/radius dimensions.
 */
export function prepareSketchDimension(
  request: SketchDimensionRequest,
  existingVariables: readonly ParamVariable[]
): SketchDimensionPrepared {
  const raw = request?.value;
  const exprText =
    typeof raw === "number"
      ? Number.isFinite(raw)
        ? String(raw)
        : ""
      : typeof raw === "string"
        ? raw.trim()
        : "";
  if (!exprText) return { ok: false, reason: "value must be a finite number or a non-empty expression" };

  const requestedName = typeof request.variable === "string" ? request.variable.trim() : "";
  if (requestedName && !isValidVariableName(requestedName)) {
    return { ok: false, reason: `"${requestedName}" is not a valid variable name (letters, digits, _; must not start with a digit)` };
  }
  const baseVars = existingVariables.map((v) => ({ ...v }));
  const existingIndex = requestedName ? baseVars.findIndex((v) => v.name === requestedName) : -1;
  const variableName = requestedName || nextVariableName(baseVars);
  if (existingIndex === -1 && !baseVars.some((v) => v.name === variableName)) {
    if (baseVars.length >= 256) return { ok: false, reason: "too many document variables (256 max)" };
  }
  const candidate = baseVars.map((v) => ({ ...v }));
  if (existingIndex >= 0) {
    candidate[existingIndex] = { ...candidate[existingIndex], expr: exprText };
  } else {
    candidate.push({ name: variableName, expr: exprText, value: 0 });
  }
  const { values, errors } = evaluateVariables(candidate);
  const target = candidate.find((v) => v.name === variableName);
  if (!target) return { ok: false, reason: `could not evaluate variable "${variableName}"` };
  if (errors.has(variableName)) {
    return { ok: false, reason: `variable "${variableName}" = "${exprText}" failed: ${errors.get(variableName)}` };
  }
  const numericValue = target.value;
  if (!Number.isFinite(numericValue)) {
    return { ok: false, reason: `variable "${variableName}" did not evaluate to a finite number` };
  }

  let constraint: SketchConstraint;
  switch (request.kind) {
    case "distance":
      if (!validPoint(request.a) || !validPoint(request.b)) return { ok: false, reason: "distance needs point refs a and b" };
      if (!(numericValue > 0)) return { ok: false, reason: "distance must be positive" };
      constraint = { kind: "distance", a: request.a, b: request.b, value: numericValue, expr: variableName };
      break;
    case "distanceX":
    case "distanceY":
      if (!validPoint(request.a) || !validPoint(request.b)) return { ok: false, reason: `${request.kind} needs point refs a and b` };
      constraint = { kind: request.kind, a: request.a, b: request.b, value: numericValue, expr: variableName };
      break;
    case "radius":
      if (!validRef(request.entity)) return { ok: false, reason: "radius needs entity {op}" };
      if (!(numericValue > 0)) return { ok: false, reason: "radius must be positive" };
      constraint = { kind: "radius", entity: { op: request.entity.op }, value: numericValue, expr: variableName };
      break;
    case "diameter":
      if (!validRef(request.entity)) return { ok: false, reason: "diameter needs entity {op}" };
      if (!(numericValue > 0)) return { ok: false, reason: "diameter must be positive" };
      constraint = { kind: "diameter", entity: { op: request.entity.op }, value: numericValue, expr: variableName };
      break;
    case "arcLength":
      if (!validRef(request.entity)) return { ok: false, reason: "arcLength needs entity {op}" };
      if (!(numericValue > 0)) return { ok: false, reason: "arcLength must be positive" };
      constraint = { kind: "arcLength", entity: { op: request.entity.op }, value: numericValue, expr: variableName };
      break;
    case "pointLineDistance":
      if (!validPoint(request.a) || !validRef(request.line)) return { ok: false, reason: "pointLineDistance needs point ref a and line {op}" };
      if (!(numericValue > 0)) return { ok: false, reason: "pointLineDistance must be positive" };
      constraint = { kind: "pointLineDistance", point: request.a, line: { op: request.line.op }, value: numericValue, expr: variableName };
      break;
    case "angle":
      if (!validRef(request.lineA) || !validRef(request.lineB)) return { ok: false, reason: "angle needs lineA and lineB {op}" };
      constraint = { kind: "angle", a: { op: request.lineA.op }, b: { op: request.lineB.op }, value: numericValue, expr: variableName };
      break;
    default:
      return { ok: false, reason: `unknown dimension kind "${String((request as { kind?: unknown }).kind)}"` };
  }
  return { ok: true, constraint, variables: candidate, values, variableName, numericValue };
}
