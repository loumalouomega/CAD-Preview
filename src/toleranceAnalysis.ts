/**
 * The tolerance analysis itself: which variables take part, which models are
 * rebuilt, and what their measurements add up to. The caller supplies the
 * rebuild. Pure.
 */
import { evaluateVariables, type ParamVariable } from "./editVariables";
import type { RuleReadings } from "./ruleMeasure";
import { expectedOutside, formatTolerance, MAX_TOLERANCED, stackTolerances, toleranceLimits, type Stack } from "./toleranceStack";

/** One rebuilt model: its measurement, or why it has none. `shape` tells models with the same ids apart from others. */
export interface TolerancePoint { value?: number; reason?: string; closed?: boolean; shape: string }

/** The first rule's reading of a rebuilt model. An edit that did not apply leaves another part than the one meant. */
export function pointOf({ readings, skipped, counts }: RuleReadings): TolerancePoint {
  return skipped.length ? { reason: `edit ${skipped[0]}`, shape: "" } : { ...readings[0], shape: Object.values(counts).join("/") };
}

export interface ToleranceReport extends Stack {
  /** Each toleranced variable: its nominal value, its tolerance as written, and its two deviations. */
  dimensions: Array<{ name: string; nominal: number; tolerance: string; lower: number; upper: number }>;
  /** The measurement in the two models rebuilt at the worst corners. */
  rebuilt: { min: number; max: number };
  /** The dimensions act on each other, so the sum of their single effects is off by this much. */
  coupled?: number;
  /** Share of the parts expected outside the limits, when there are limits. */
  outside?: number;
  rebuilds: number;
}

/** Values of every toleranced variable when some are off their nominal. Variables computed from them move along. */
function valuesAt(vars: readonly ParamVariable[], names: readonly string[], off: Record<string, number>): Record<string, number> {
  const moved = vars.map((v) => (off[v.name] ? { ...v, expr: `(${v.expr}) + (${off[v.name]})` } : { ...v }));
  const { values } = evaluateVariables(moved);
  return Object.fromEntries(names.map((n) => [n, values[n]!]));
}

/**
 * `vars` are the variables in effect (a configuration already applied).
 * `measure` rebuilds the model once per entry, with the toleranced variables
 * held at the given values. It may run the rebuilds side by side.
 */
export async function analyseTolerances(
  vars: readonly ParamVariable[],
  measure: (values: Array<Record<string, number>>) => Promise<TolerancePoint[]>,
  limits: { min?: number; max?: number } = {}
): Promise<ToleranceReport> {
  const toleranced = vars.filter((v) => v.tol);
  if (!toleranced.length) throw new Error("No variable has a tolerance. Give one to the dimensions that vary, for example ±0.1 or H7.");
  if (toleranced.length > MAX_TOLERANCED) throw new Error(`${toleranced.length} variables have a tolerance. At most ${MAX_TOLERANCED} can be analysed together.`);
  const names = toleranced.map((v) => v.name);
  const { values, errors } = evaluateVariables(vars.map((v) => ({ ...v })));
  const dimensions = toleranced.map((v) => {
    const error = errors.get(v.name);
    if (error) throw new Error(`${v.name}: ${error}`);
    try {
      return { name: v.name, nominal: values[v.name]!, tolerance: formatTolerance(v.tol!), ...toleranceLimits(values[v.name]!, v.tol!) };
    } catch (e) { throw new Error(`${v.name}: ${(e as Error).message}`); }
  });

  let rebuilds = 0, shape: string | undefined;
  const at = async (offs: Array<Record<string, number>>, what: string[]): Promise<number[]> => {
    const points = await measure(offs.map((off) => valuesAt(vars, names, off)));
    rebuilds += offs.length;
    return points.map((p, i) => {
      shape ??= p.shape;
      if (p.value === undefined) throw new Error(`${what[i]}: ${p.reason ?? "no measurement"}`);
      if (p.closed) throw new Error(`${what[i]}: the two touch or overlap, and by how much cannot be read from these. Measure between two flat faces, or a hole and its shaft.`);
      if (p.shape !== shape) throw new Error(`${what[i]}: the model has other faces than at its nominal size, so the measurement may be of something else.`);
      return p.value;
    });
  };
  const sized = (off: Record<string, number>): string => "With " + Object.entries(off).filter(([, d]) => d).map(([n, d]) => `${n} ${d > 0 ? "+" : ""}${Number(d.toPrecision(6))}`).join(", ");

  const [nominal] = await at([{}], ["At nominal size"]);
  const singles = dimensions.flatMap((d) => [{ [d.name]: d.lower }, { [d.name]: d.upper }]);
  const moved = await at(singles, singles.map(sized));
  const stack = stackTolerances(nominal!, dimensions.map((d, i) => ({ name: d.name, lower: d.lower, upper: d.upper, atLower: moved[2 * i]!, atUpper: moved[2 * i + 1]! })));
  const [min, max] = await at([stack.corners.min, stack.corners.max], [sized(stack.corners.min), sized(stack.corners.max)]);

  const gap = Math.max(Math.abs(min! - stack.worst.min), Math.abs(max! - stack.worst.max));
  const coupled = gap > 1e-6 + 0.01 * (stack.worst.max - stack.worst.min) ? gap : undefined;
  // The rebuilt corners are measured, so they replace the sums. What lies outside them stays covered.
  const worst = coupled === undefined ? { min: min!, max: max! } : { min: Math.min(min!, stack.worst.min), max: Math.max(max!, stack.worst.max) };
  return {
    ...stack, worst, dimensions, rebuilt: { min: min!, max: max! }, rebuilds,
    ...(coupled === undefined ? {} : { coupled }),
    ...(limits.min === undefined && limits.max === undefined ? {} : { outside: expectedOutside(stack, limits.min, limits.max) }),
  };
}
