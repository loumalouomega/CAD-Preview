import * as THREE from "three";
import { evalExpr, extractIdentifiers } from "../paramExpr";
import { normalizeDecimalComma } from "../localeNumber";

/**
 * On-canvas parameter handles (roadmap "On-canvas parameter handles", 5.5):
 * pure drag math and binding inspection for a one-dimensional handle — a knob
 * on an axis line through the form's anchor. The pointer ray's closest point on
 * the axis gives the parameter value directly (extrude length, hole depth,
 * linear-pattern spacing); the gizmo-style proxy preview in `main.ts`/`viewer.ts`
 * moves the knob with it, so a drag step costs no kernel round trip (the probe's
 * ~100 ms was the hosted replay preview; the value only reaches the kernel at
 * Apply). A variable-bound field is inspected here so a drag proposes a
 * variable change and asks for confirmation instead of overwriting the
 * expression silently.
 */

/**
 * Parameter `t` of the point on `anchor + axisUnit * t` closest to the ray
 * `origin + rayDir * s`, or `null` when ray and axis are (near-)parallel —
 * the drag then has no stable answer and the caller keeps the last value.
 * `axisUnit` and `rayDir` need not be normalized.
 */
export function axisParamForRay(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  anchor: THREE.Vector3,
  axisUnit: THREE.Vector3
): number | null {
  const a = axisUnit.clone().normalize();
  const d = rayDir.clone();
  const dLen = d.length();
  if (dLen < 1e-12) return null;
  d.divideScalar(dLen);
  const w0 = rayOrigin.clone().sub(anchor);
  // Closest points of two lines: t = ( (a·d)(d·w0) - (w0·a) ) / ( (a·d)^2 - 1 )... solved
  // via the standard 2x2 normal equations with |a| = |d| = 1.
  const b = a.dot(d);
  const denom = 1 - b * b;
  if (Math.abs(denom) < 1e-9) return null;
  return (a.dot(w0) - b * d.dot(w0)) / denom;
}

/** Grid-snap a handle value (step <= 0 disables), rounding ties toward +inf like the grid snap. */
export function snapHandleLength(value: number, step: number): number {
  if (!Number.isFinite(value)) return value;
  if (!(step > 0)) return value;
  return Math.floor(value / step + 0.5) * step;
}

/** Value-box text: trimmed fixed precision (no float tail). */
export function formatHandleValue(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

export type NumericFieldBindingKind = "literal" | "variable" | "expression";

/**
 * How a rendered numeric field's text is bound: a literal number, a single
 * document variable (a drag edits that variable after confirmation), or a
 * compound expression (a drag asks before replacing it with a literal).
 * Pure and side-effect free so tests can pin the classification.
 */
export interface NumericFieldBinding {
  rawText: string;
  value: number | null;
  kind: NumericFieldBindingKind;
  /** Set when `kind === "variable"`. */
  variable?: string;
  /** Normalized expression text when `kind === "expression"`. */
  expression?: string;
}

/** Classify one numeric form field's current text against the variable table. */
export function inspectNumericField(rawText: string, variables: Record<string, number>): NumericFieldBinding {
  const raw = rawText.trim();
  if (raw === "") return { rawText: raw, value: null, kind: "literal" };
  const comma = normalizeDecimalComma(raw);
  if (!comma.ok) return { rawText: raw, value: null, kind: "expression", expression: raw };
  const trimmed = comma.text;
  const literal = Number(trimmed);
  if (Number.isFinite(literal)) return { rawText: raw, value: literal, kind: "literal" };
  const result = evalExpr(trimmed, variables);
  if (!result.ok) return { rawText: raw, value: null, kind: "expression", expression: trimmed };
  const identifiers = extractIdentifiers(trimmed);
  if (identifiers.length === 1 && trimmed === identifiers[0] && Object.prototype.hasOwnProperty.call(variables, identifiers[0])) {
    return { rawText: raw, value: result.value, kind: "variable", variable: identifiers[0], expression: trimmed };
  }
  return { rawText: raw, value: result.value, kind: "expression", expression: trimmed };
}

/** Value-box text for a drag: field label, proposed value with units, and the
 * binding being proposed when the field is variable-/expression-bound. */
export function formatHandleBox(label: string, value: number, unit: string, binding?: Pick<NumericFieldBinding, "rawText" | "kind"> | null): string {
  const base = `${label ? `${label} ` : ""}${formatHandleValue(value)}${unit ? ` ${unit}` : ""}`;
  if (binding && (binding.kind === "variable" || binding.kind === "expression") && binding.rawText.trim() !== "") {
    return `${base} (${binding.rawText.trim()} → apply to confirm)`;
  }
  return base;
}
