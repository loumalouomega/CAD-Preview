/**
 * Pure shape of the meshio++ quality gate (`checkQuality`) result.
 *
 * The threshold is the CALLER's: a specification text such as
 * `"scaled_jacobian >= 0.2; aspect_ratio <= 5 @ 1%"`. This module only
 * normalises what meshio++ reports into plain facts — per-check violation
 * counts, the violating fraction, the worst value and its cell — and flags a
 * check that evaluated no cell (`vacuous`), so "passed" can never hide a
 * threshold that applied to nothing. No PASS/FAIL wording is invented here
 * (see `verdictConventions`); `passed` is meshio++'s own comparison against
 * the caller's numbers.
 */

export interface QualityGateCheck {
  /** The clause as meshio++ echoes it, e.g. `scaled_jacobian >= 0.2`. */
  name: string;
  metric: string;
  /** Lower bound of the clause, or null when it has none. */
  min: number | null;
  /** Upper bound of the clause, or null when it has none. */
  max: number | null;
  /** The allowed violating fraction (`@ 1%` → 0.01). */
  maxFraction: number;
  /** Cells the metric applied to (e.g. a volume metric skips surface cells). */
  evaluated: number;
  violations: number;
  fraction: number;
  /** Worst value over the evaluated cells, or null when none was evaluated. */
  worst: number | null;
  /** meshio++ cell index of the worst value (−1 → null). */
  worstCell: number | null;
  passed: boolean;
  /** True when no cell was evaluated: the clause's `passed` is vacuous. */
  vacuous: boolean;
}

export interface PartQualityGateCheck {
  name: string;
  violations: number;
  evaluated: number;
  worst: number | null;
  worstCell: number | null;
  passed: boolean;
}

export interface PartQualityGateSummary {
  name: string;
  tag: number;
  numCells: number;
  numInverted: number;
  numDegenerate: number;
  passed: boolean;
  worstScaledJacobian: number | null;
  worstCell: number | null;
  /** 10-bin histogram of scaled_jacobian in [0, 1]. */
  histogram: number[];
  checks: PartQualityGateCheck[];
}

export interface QualityGateResult {
  passed: boolean;
  numCells: number;
  numInverted: number;
  numDegenerate: number;
  checks: QualityGateCheck[];
  /** Number of checks that evaluated no cell. */
  vacuousChecks: number;
  /** meshio++'s printed report. */
  summary: string;
  /** Per-Part quality breakdown when the mesh carries named physical groups. */
  parts?: PartQualityGateSummary[];
}

const finiteOrNull = (v: unknown): number | null => {
  const n = typeof v === "bigint" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const count = (v: unknown): number => finiteOrNull(v) ?? 0;

/** Normalises a raw `m.checkQuality(...)` return value. */
export function normalizeQualityGate(raw: any): QualityGateResult {
  const checks: QualityGateCheck[] = (Array.isArray(raw?.checks) ? raw.checks : []).map((c: any) => {
    const evaluated = count(c.evaluated);
    const cell = finiteOrNull(c.worstCell);
    return {
      name: String(c.name ?? ""),
      metric: String(c.metric ?? ""),
      min: finiteOrNull(c.min),
      max: finiteOrNull(c.max),
      maxFraction: count(c.maxFraction),
      evaluated,
      violations: count(c.violations),
      fraction: count(c.fraction),
      worst: evaluated > 0 ? finiteOrNull(c.worst) : null,
      worstCell: cell !== null && cell >= 0 ? cell : null,
      passed: !!c.passed,
      vacuous: evaluated === 0,
    };
  });
  return {
    passed: !!raw?.passed,
    numCells: count(raw?.numCells),
    numInverted: count(raw?.numInverted),
    numDegenerate: count(raw?.numDegenerate),
    checks,
    vacuousChecks: checks.filter((c) => c.vacuous).length,
    summary: String(raw?.summary ?? ""),
  };
}

/**
 * Computes per-Part quality gate metrics and scaled-Jacobian histograms from
 * `attachQuality()` cell-data blocks + `gmsh:physical` tags + `field_data`.
 */
export function computePartQualityGates(params: {
  fieldData: Record<string, ArrayLike<number | bigint>>;
  physicalBlocks: ReadonlyArray<ArrayLike<number | bigint>>;
  cellData: Record<string, ReadonlyArray<ArrayLike<number | bigint>>>;
  checks: readonly QualityGateCheck[];
  maxInverted?: number;
  maxDegenerate?: number;
}): PartQualityGateSummary[] {
  const tagToName = new Map<number, string>();
  for (const [name, pair] of Object.entries(params.fieldData)) {
    const tag = Number(pair[0]);
    if (Number.isFinite(tag) && tag > 0 && !tagToName.has(tag)) {
      tagToName.set(tag, name);
    }
  }
  if (tagToName.size === 0) return [];

  const maxInv = params.maxInverted ?? 0;
  const maxDeg = params.maxDegenerate ?? 0;
  const sjBlocks = params.cellData["quality:scaled_jacobian"];
  const invBlocks = params.cellData["quality:inverted"];
  const degBlocks = params.cellData["quality:degenerate"];

  interface Acc {
    name: string;
    tag: number;
    numCells: number;
    numInverted: number;
    numDegenerate: number;
    worstSJ: number | null;
    worstCell: number | null;
    histogram: number[];
    checks: Array<{
      name: string;
      metric: string;
      min: number | null;
      max: number | null;
      maxFraction: number;
      evaluated: number;
      violations: number;
      worst: number | null;
      worstCell: number | null;
    }>;
  }

  const accByTag = new Map<number, Acc>();
  const ensureAcc = (tag: number): Acc | null => {
    const name = tagToName.get(tag);
    if (!name) return null;
    let a = accByTag.get(tag);
    if (!a) {
      a = {
        name,
        tag,
        numCells: 0,
        numInverted: 0,
        numDegenerate: 0,
        worstSJ: null,
        worstCell: null,
        histogram: new Array(10).fill(0),
        checks: params.checks
          .filter((c) => c.metric !== "inverted" && c.metric !== "degenerate")
          .map((c) => ({
            name: c.name,
            metric: c.metric,
            min: c.min,
            max: c.max,
            maxFraction: c.maxFraction,
            evaluated: 0,
            violations: 0,
            worst: null,
            worstCell: null,
          })),
      };
      accByTag.set(tag, a);
    }
    return a;
  };

  let globalCell = 0;
  for (let b = 0; b < params.physicalBlocks.length; b++) {
    const pBlock = params.physicalBlocks[b];
    if (!pBlock) continue;
    for (let i = 0; i < pBlock.length; i++, globalCell++) {
      const tag = Number(pBlock[i]);
      const acc = ensureAcc(tag);
      if (!acc) continue;
      acc.numCells++;
      if (invBlocks?.[b] && Number(invBlocks[b][i]) > 0) acc.numInverted++;
      if (degBlocks?.[b] && Number(degBlocks[b][i]) > 0) acc.numDegenerate++;
      if (sjBlocks?.[b]) {
        const sj = Number(sjBlocks[b][i]);
        if (Number.isFinite(sj)) {
          const bin = Math.min(9, Math.max(0, Math.floor(sj * 10)));
          acc.histogram[bin]++;
          if (acc.worstSJ === null || sj < acc.worstSJ) {
            acc.worstSJ = sj;
            acc.worstCell = globalCell;
          }
        }
      }
      for (const c of acc.checks) {
        const mBlocks = params.cellData[c.metric] ?? params.cellData[`quality:${c.metric}`];
        if (!mBlocks?.[b]) continue;
        const val = Number(mBlocks[b][i]);
        if (!Number.isFinite(val)) continue;
        c.evaluated++;
        const violates = (c.min !== null && val < c.min) || (c.max !== null && val > c.max);
        if (violates) c.violations++;
        const isWorse =
          c.worst === null ||
          (c.min !== null && c.max === null ? val < c.worst : val > c.worst);
        if (isWorse) {
          c.worst = val;
          c.worstCell = globalCell;
        }
      }
    }
  }

  return Array.from(accByTag.values()).map((acc) => {
    const checkSummaries: PartQualityGateCheck[] = acc.checks.map((c) => {
      const frac = c.evaluated > 0 ? c.violations / c.evaluated : 0;
      return {
        name: c.name,
        violations: c.violations,
        evaluated: c.evaluated,
        worst: c.worst,
        worstCell: c.worstCell,
        passed: c.evaluated === 0 || frac <= c.maxFraction + 1e-12,
      };
    });
    const invOk = maxInv < 0 || acc.numInverted <= maxInv;
    const degOk = maxDeg < 0 || acc.numDegenerate <= maxDeg;
    const passed = invOk && degOk && checkSummaries.every((c) => c.passed);
    return {
      name: acc.name,
      tag: acc.tag,
      numCells: acc.numCells,
      numInverted: acc.numInverted,
      numDegenerate: acc.numDegenerate,
      passed,
      worstScaledJacobian: acc.worstSJ,
      worstCell: acc.worstCell,
      histogram: acc.histogram,
      checks: checkSummaries,
    };
  });
}

/** One display line per check for the panel / tool text. */
export function describeGateCheck(c: QualityGateCheck): string {
  if (c.vacuous) return `${c.name}: applies to no cell (vacuous)`;
  const pct = (c.fraction * 100).toFixed(c.fraction > 0 && c.fraction < 0.01 ? 2 : 1);
  const worst = c.worst === null ? "" : `, worst ${Number(c.worst.toPrecision(4))}${c.worstCell === null ? "" : ` at cell ${c.worstCell}`}`;
  return `${c.name}: ${c.violations} of ${c.evaluated} cells violate (${pct}%)${worst}`;
}
