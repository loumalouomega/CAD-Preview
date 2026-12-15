import * as THREE from "three";

/**
 * On-canvas parameter handles (roadmap "On-canvas parameter handles", 5.5):
 * pure drag math for a one-dimensional handle — a knob on an axis line
 * through the profile anchor. The pointer ray's closest point on the axis
 * gives the parameter value directly (the extrude length); the gizmo-style
 * proxy preview in `main.ts`/`viewer.ts` moves the knob with it, so a drag
 * step costs no kernel round trip (the 5.5 probe's ~100 ms was the hosted
 * replay preview; the value only reaches the kernel at Apply).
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
