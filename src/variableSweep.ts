/**
 * Pure parametric variable sweep grid validation, expansion and table formatting.
 * Shared by the headless `sweep_variables` MCP tool and the Variables panel's
 * interactive Sweep runner (roadmap "Parametric variable sweep and sensitivity table").
 *
 * Strictly vscode/DOM-free so it unit-tests headless and bundles cleanly into
 * both the extension host and the webview.
 */

export const MAX_SWEEP_POINTS = 32;
export const MAX_SWEEP_AXES = 2;

export const SWEEP_METRICS = [
  "mass",
  "volume",
  "bbox",
  "minClearance",
  "estimatedElements",
] as const;
export type SweepMetric = (typeof SWEEP_METRICS)[number];

export interface SweepAxisInput {
  name: string;
  values?: number[];
  min?: number;
  max?: number;
  steps?: number;
}

export interface SweepAxisSpec {
  name: string;
  values: number[];
}

export interface SweepPoint {
  index: number;
  overrides: Record<string, number>;
}

export interface SweepGridResult {
  ok: true;
  axes: SweepAxisSpec[];
  points: SweepPoint[];
}

export interface SweepGridError {
  ok: false;
  error: string;
}

export interface SweepRow {
  index: number;
  overrides: Record<string, number>;
  volume?: number | null;
  mass?: number | null;
  bbox?: { x: number; y: number; z: number } | null;
  minClearance?: number | null;
  estimatedElements?: number | null;
  /** Operations that did not apply at this point, so the numbers describe a different model. */
  skipped?: string[];
  error?: string;
}

/** Validates and expands 1–2 sweep axes into a Cartesian list of evaluation points (capped at MAX_SWEEP_POINTS). */
export function buildSweepGrid(
  axesInput: unknown,
  knownVariableNames?: readonly string[],
): SweepGridResult | SweepGridError {
  if (!Array.isArray(axesInput) || axesInput.length === 0) {
    return { ok: false, error: "Provide 1 or 2 variables to sweep." };
  }
  if (axesInput.length > MAX_SWEEP_AXES) {
    return { ok: false, error: `At most ${MAX_SWEEP_AXES} variables can be swept at once.` };
  }

  const seen = new Set<string>();
  const known = knownVariableNames ? new Set(knownVariableNames) : null;
  const axes: SweepAxisSpec[] = [];

  for (const raw of axesInput) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "Each sweep axis must be an object with name and values or min/max/steps." };
    }
    const axis = raw as SweepAxisInput;
    if (typeof axis.name !== "string" || !axis.name.trim()) {
      return { ok: false, error: "Each sweep axis requires a non-empty variable name." };
    }
    const name = axis.name.trim();
    if (seen.has(name)) {
      return { ok: false, error: `Duplicate sweep variable '${name}'.` };
    }
    seen.add(name);
    if (known && !known.has(name)) {
      return { ok: false, error: `Unknown variable '${name}'.` };
    }

    let values: number[];
    if (Array.isArray(axis.values) && axis.values.length > 0) {
      if (!axis.values.every((v) => typeof v === "number" && Number.isFinite(v))) {
        return { ok: false, error: `Variable '${name}' values must be finite numbers.` };
      }
      values = axis.values.map((v) => Number(v));
    } else if (
      typeof axis.min === "number" &&
      typeof axis.max === "number" &&
      typeof axis.steps === "number"
    ) {
      if (!Number.isFinite(axis.min) || !Number.isFinite(axis.max)) {
        return { ok: false, error: `Variable '${name}' min and max must be finite numbers.` };
      }
      if (!Number.isInteger(axis.steps) || axis.steps < 1) {
        return { ok: false, error: `Variable '${name}' steps must be an integer >= 1.` };
      }
      if (axis.steps > MAX_SWEEP_POINTS) {
        return { ok: false, error: `Variable '${name}' exceeds max ${MAX_SWEEP_POINTS} evaluation points.` };
      }
      if (axis.steps === 1) {
        values = [axis.min];
      } else {
        const span = axis.max - axis.min;
        values = [];
        for (let i = 0; i < axis.steps; i++) {
          const val = axis.min + (span * i) / (axis.steps - 1);
          values.push(Math.round(val * 1e9) / 1e9);
        }
      }
    } else {
      return { ok: false, error: `Variable '${name}' requires either non-empty values[] or min/max/steps.` };
    }

    axes.push({ name, values });
  }

  let total = 1;
  for (const a of axes) total *= a.values.length;
  if (total > MAX_SWEEP_POINTS) {
    return {
      ok: false,
      error: `Sweep grid has ${total} points, exceeding the cap of ${MAX_SWEEP_POINTS}.`,
    };
  }

  const points: SweepPoint[] = [];
  if (axes.length === 1) {
    const a = axes[0];
    for (let i = 0; i < a.values.length; i++) {
      points.push({ index: i, overrides: { [a.name]: a.values[i] } });
    }
  } else {
    const [a, b] = axes;
    let idx = 0;
    for (const va of a.values) {
      for (const vb of b.values) {
        points.push({ index: idx++, overrides: { [a.name]: va, [b.name]: vb } });
      }
    }
  }

  return { ok: true, axes, points };
}

/** Validates and normalizes requested sweep metrics, defaulting to `["volume", "bbox"]`. */
export function normalizeSweepMetrics(input: unknown): { ok: true; metrics: SweepMetric[] } | { ok: false; error: string } {
  if (input === undefined) return { ok: true, metrics: ["volume", "bbox"] };
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, error: `metrics must be a non-empty subset of: ${SWEEP_METRICS.join(", ")}.` };
  }
  const allowed = new Set<string>(SWEEP_METRICS);
  const out: SweepMetric[] = [];
  const seen = new Set<string>();
  for (const m of input) {
    if (typeof m !== "string" || !allowed.has(m)) {
      return { ok: false, error: `Unknown sweep metric '${String(m)}'. Allowed: ${SWEEP_METRICS.join(", ")}.` };
    }
    if (!seen.has(m)) {
      seen.add(m);
      out.push(m as SweepMetric);
    }
  }
  return { ok: true, metrics: out };
}

function escapeCell(value: string, sep: "\t" | ","): string {
  if (sep === ",") {
    if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
    return value;
  }
  return value.replace(/[\t\r\n]+/g, " ");
}

function formatNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const abs = Math.abs(v);
  if (abs === 0) return "0";
  if (abs >= 1e6 || abs < 1e-3) return v.toExponential(4);
  return String(Math.round(v * 1e4) / 1e4);
}

/** Formats sweep rows as CSV or TSV with variable columns first, then requested metrics, then error. */
export function formatSweepTable(
  varNames: readonly string[],
  metrics: readonly SweepMetric[],
  rows: readonly SweepRow[],
  format: "tsv" | "csv" = "tsv",
): string {
  const sep = format === "csv" ? "," : "\t";
  const headers: string[] = [...varNames];
  for (const m of metrics) {
    if (m === "bbox") {
      headers.push("bbox_x", "bbox_y", "bbox_z");
    } else {
      headers.push(m);
    }
  }
  const hasSkipped = rows.some((r) => !!r.skipped?.length);
  if (hasSkipped) headers.push("skipped");
  const hasErrors = rows.some((r) => !!r.error);
  if (hasErrors) headers.push("error");

  const lines: string[] = [headers.map((h) => escapeCell(h, sep)).join(sep)];
  for (const row of rows) {
    const cells: string[] = [];
    for (const v of varNames) cells.push(formatNum(row.overrides[v]));
    for (const m of metrics) {
      if (m === "volume") cells.push(formatNum(row.volume));
      else if (m === "mass") cells.push(formatNum(row.mass));
      else if (m === "minClearance") cells.push(formatNum(row.minClearance));
      else if (m === "estimatedElements") cells.push(formatNum(row.estimatedElements));
      else if (m === "bbox") {
        cells.push(formatNum(row.bbox?.x), formatNum(row.bbox?.y), formatNum(row.bbox?.z));
      }
    }
    if (hasSkipped) cells.push((row.skipped ?? []).join("; "));
    if (hasErrors) cells.push(row.error ?? "");
    lines.push(cells.map((c) => escapeCell(c, sep)).join(sep));
  }
  return lines.join("\n");
}
