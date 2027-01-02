/**
 * How the tolerances of several dimensions add up in one measurement. Each
 * dimension is moved to both of its limits on its own; the changes are added,
 * and the caller rebuilds the two worst corners to check that adding was right.
 * Pure.
 */
import { isoFitLimits } from "./isoFits";

/** A ± band in model units, or an ISO 286 class whose limits follow the value (a diameter). */
export type VariableTolerance = { plus: number; minus: number } | { fit: string };

/** More dimensions than this need too many rebuilds to wait for. */
export const MAX_TOLERANCED = 12;

/** Lower and upper deviation from `value`. Throws when the class has no limits at this size. */
export function toleranceLimits(value: number, t: VariableTolerance): { lower: number; upper: number } {
  if ("fit" in t) { const { lower, upper } = isoFitLimits(value, t.fit); return { lower, upper }; }
  return { lower: 0 - t.minus, upper: t.plus };
}

/** Reads a stored tolerance; `undefined` for anything that is not one. */
export function validateTolerance(raw: unknown): VariableTolerance | undefined {
  const r = raw as { plus?: unknown; minus?: unknown; fit?: unknown } | null;
  if (typeof r !== "object" || r === null) return undefined;
  if (typeof r.fit === "string") {
    try { return { fit: isoFitLimits(10, r.fit).fit }; } catch { return undefined; }
  }
  const { plus, minus } = r;
  return typeof plus === "number" && typeof minus === "number" && Number.isFinite(plus) && Number.isFinite(minus) && plus + minus > 0 ? { plus, minus } : undefined;
}

/** "±0.1", "0.1", "+0.2/-0.1", "+0.2 0" or "H7". `null` removes the tolerance, a string says what is wrong. */
export function parseTolerance(text: string): VariableTolerance | null | string {
  const t = text.trim().replace(/[−–]/g, "-").replace(/,/g, ".").replace(/\+\/-/g, "±");
  if (t === "") return null;
  if (/^[A-Za-z]/.test(t)) {
    try { return { fit: isoFitLimits(10, t).fit }; } catch (e) { return (e as Error).message; }
  }
  const one = /^±?\s*(\d*\.?\d+)$/.exec(t);
  const two = /^([+-]?\d*\.?\d+)\s*[/;\s]\s*([+-]?\d*\.?\d+)$/.exec(t);
  const limits = one ? [Number(one[1]), -Number(one[1])] : two ? [Number(two[1]), Number(two[2])].sort((a, b) => b - a) : undefined;
  if (!limits || !(limits[0]! > limits[1]!)) return 'Write a tolerance as ±0.1, as +0.2/-0.1, or as an ISO 286 class such as H7.';
  return { plus: limits[0]!, minus: 0 - limits[1]! };
}

const plain = (v: number): string => String(Number(v.toPrecision(6)));
export function formatTolerance(t: VariableTolerance): string {
  if ("fit" in t) return t.fit;
  const signed = (v: number): string => (v > 0 ? "+" : "") + plain(v);
  return t.plus === t.minus ? `±${plain(t.plus)}` : `${signed(t.plus)}/${signed(0 - t.minus)}`;
}

export interface StackInput {
  name: string;
  lower: number;
  upper: number;
  /** The measurement with this dimension alone at its lower and upper limit. */
  atLower: number;
  atUpper: number;
}

export interface StackShare {
  name: string;
  /** Change of the measurement at the two limits of this dimension. */
  atLower: number;
  atUpper: number;
  /** Share of the likely spread, 0 to 1. */
  share: number;
}

export interface Stack {
  nominal: number;
  worst: { min: number; max: number };
  /** Holds 99.7% of the parts, if each dimension is normally distributed about the middle of its tolerance and the tolerance spans ±3 standard deviations. */
  likely: { min: number; max: number };
  shares: StackShare[];
  /** How far each dimension is off its nominal value where the measurement is smallest and largest. */
  corners: { min: Record<string, number>; max: Record<string, number> };
}

export function stackTolerances(nominal: number, inputs: readonly StackInput[]): Stack {
  const sum = (f: (i: StackInput) => number): number => inputs.reduce((s, i) => s + f(i), 0);
  // A class such as g6 leaves the nominal size out, so it counts only where the tolerance holds it.
  const reach = (i: StackInput): Array<[change: number, off: number]> => [[i.atLower - nominal, i.lower], [i.atUpper - nominal, i.upper], ...(i.lower < 0 && i.upper > 0 ? [[0, 0] as [number, number]] : [])];
  const extreme = (i: StackInput, smallest: boolean): [number, number] => reach(i).reduce((best, r) => ((smallest ? r[0] < best[0] : r[0] > best[0]) ? r : best));
  const half = (i: StackInput): number => (i.atUpper - i.atLower) / 2;
  const middle = nominal + sum((i) => (i.atLower + i.atUpper) / 2 - nominal), variance = sum((i) => half(i) ** 2), spread = Math.sqrt(variance);
  const corner = (smallest: boolean): Record<string, number> => Object.fromEntries(inputs.map((i) => [i.name, extreme(i, smallest)[1]]));
  return {
    nominal,
    worst: { min: nominal + sum((i) => extreme(i, true)[0]), max: nominal + sum((i) => extreme(i, false)[0]) },
    likely: { min: middle - spread, max: middle + spread },
    shares: inputs.map((i) => ({ name: i.name, atLower: i.atLower - nominal, atUpper: i.atUpper - nominal, share: variance > 0 ? half(i) ** 2 / variance : 0 })).sort((a, b) => b.share - a.share),
    corners: { min: corner(true), max: corner(false) },
  };
}

/** Share of the parts expected outside the limits, for the same spread as `likely`. */
export function expectedOutside(stack: Pick<Stack, "likely">, min?: number, max?: number): number {
  const mean = (stack.likely.min + stack.likely.max) / 2, sigma = (stack.likely.max - stack.likely.min) / 6;
  if (!(sigma > 0)) return (min !== undefined && mean < min) || (max !== undefined && mean > max) ? 1 : 0;
  return (min === undefined ? 0 : tail((mean - min) / sigma)) + (max === undefined ? 0 : tail((max - mean) / sigma));
}

/** P(Z > z) for a normal variable, by the error function of Abramowitz and Stegun 7.1.26 (error below 1.5e-7). */
function tail(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const q = (t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x)) / 2;
  return z >= 0 ? Math.max(0, q) : Math.min(1, 1 - q);
}
