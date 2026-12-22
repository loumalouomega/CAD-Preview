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

// ── Quadratic cell corner-tangent scaled Jacobian (parity with MDPA-Preview) ─
// meshio++ reads corner nodes only, so a quadratic cell whose mid-side node
// pulls a corner tangent backward can pass checkQuality even though the element
// is inverted. Evaluating the quadratic edge tangent 4*mid - 3*corner - other
// catches those inversions using the exact same formula and normalisation as
// VSCode-MDPA-Preview's elementMetricsCore.ts.

type Vec3 = [number, number, number];

interface QuadraticShape {
  nodesPerCell: number;
  dim: 2 | 3;
  frames: number[][];
  scale: number;
  face?: number[];
  mids: Map<number, number>;
}

const edgeKey = (i: number, j: number): number => (i < j ? i * 32 + j : j * 32 + i);
const buildMidMap = (pairs: number[][], first: number): Map<number, number> => {
  const m = new Map<number, number>();
  pairs.forEach((p, k) => m.set(edgeKey(p[0], p[1]), first + k));
  return m;
};

const TRI6_SHAPE: QuadraticShape = {
  nodesPerCell: 6, dim: 2, scale: 2 / Math.sqrt(3),
  frames: [[1, 2], [2, 0], [0, 1]],
  face: [0, 1, 2],
  mids: buildMidMap([[0, 1], [1, 2], [2, 0]], 3),
};
const QUAD8_SHAPE: QuadraticShape = {
  nodesPerCell: 8, dim: 2, scale: 1,
  frames: [[1, 3], [2, 0], [3, 1], [0, 2]],
  face: [0, 1, 2, 3],
  mids: buildMidMap([[0, 1], [1, 2], [2, 3], [3, 0]], 4),
};
const QUAD9_SHAPE: QuadraticShape = { ...QUAD8_SHAPE, nodesPerCell: 9 };
const TET10_SHAPE: QuadraticShape = {
  nodesPerCell: 10, dim: 3, scale: Math.SQRT2,
  frames: [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]],
  mids: buildMidMap([[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]], 4),
};
const HEX20_SHAPE: QuadraticShape = {
  nodesPerCell: 20, dim: 3, scale: 1,
  frames: [[1, 3, 4], [2, 0, 5], [3, 1, 6], [0, 2, 7], [7, 5, 0], [4, 6, 1], [5, 7, 2], [6, 4, 3]],
  mids: buildMidMap([[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]], 8),
};
const HEX27_SHAPE: QuadraticShape = { ...HEX20_SHAPE, nodesPerCell: 27 };
const WEDGE15_SHAPE: QuadraticShape = {
  nodesPerCell: 15, dim: 3, scale: 2 / Math.sqrt(3),
  frames: [[2, 1, 3], [0, 2, 4], [1, 0, 5], [4, 5, 0], [5, 3, 1], [3, 4, 2]],
  mids: buildMidMap([[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [0, 3], [1, 4], [2, 5]], 6),
};
const WEDGE18_SHAPE: QuadraticShape = { ...WEDGE15_SHAPE, nodesPerCell: 18 };
const PYRAMID13_SHAPE: QuadraticShape = {
  nodesPerCell: 13, dim: 3, scale: Math.SQRT2,
  frames: [[1, 3, 4], [2, 0, 4], [3, 1, 4], [0, 2, 4]],
  mids: buildMidMap([[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [1, 4], [2, 4], [3, 4]], 5),
};

const QUADRATIC_SHAPES: Record<string, QuadraticShape> = {
  triangle6: TRI6_SHAPE,
  quad8: QUAD8_SHAPE,
  quad9: QUAD9_SHAPE,
  tetra10: TET10_SHAPE,
  hexahedron20: HEX20_SHAPE,
  hexahedron27: HEX27_SHAPE,
  wedge15: WEDGE15_SHAPE,
  wedge18: WEDGE18_SHAPE,
  pyramid13: PYRAMID13_SHAPE,
};

const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm3 = (a: Vec3): number => Math.sqrt(dot3(a, a));

function readPoint(points: ArrayLike<number>, dim: number, index: number): Vec3 {
  const o = index * dim;
  return [points[o] ?? 0, points[o + 1] ?? 0, dim >= 3 ? (points[o + 2] ?? 0) : 0];
}

function cornerScaledJacobian(pts: Vec3[], s: QuadraticShape, useMidside: boolean): number | null {
  let nrm: Vec3 | undefined;
  let nl = 0;
  if (s.dim === 2) {
    const face = s.face!;
    nrm = [0, 0, 0];
    for (let k = 0; k < face.length; k++) {
      const a = pts[face[k]];
      const b = pts[face[(k + 1) % face.length]];
      nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
      nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
      nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    nl = norm3(nrm);
    if (nl === 0) return null;
  }
  let worst = Infinity;
  for (let c = 0; c < s.frames.length; c++) {
    const neighbors = s.frames[c];
    const e: Vec3[] = [];
    let prod = 1;
    for (let k = 0; k < neighbors.length; k++) {
      const n = neighbors[k];
      const mid = useMidside ? s.mids.get(edgeKey(c, n)) : undefined;
      const v: Vec3 = mid !== undefined && pts[mid]
        ? [
          4 * pts[mid][0] - 3 * pts[c][0] - pts[n][0],
          4 * pts[mid][1] - 3 * pts[c][1] - pts[n][1],
          4 * pts[mid][2] - 3 * pts[c][2] - pts[n][2],
        ]
        : [pts[n][0] - pts[c][0], pts[n][1] - pts[c][1], pts[n][2] - pts[c][2]];
      const len = norm3(v);
      if (len === 0) return 0;
      e.push(v);
      prod *= len;
    }
    const det = s.dim === 3
      ? dot3(cross3(e[0], e[1]), e[2])
      : dot3(cross3(e[0], e[1]), nrm!) / nl;
    const val = (det / prod) * s.scale;
    if (val < worst) worst = val;
  }
  return Number.isFinite(worst) ? worst : null;
}

export interface QuadraticMeshLike {
  dim: number;
  points: ArrayLike<number>;
  cells: ReadonlyArray<{ type: string; data: ArrayLike<number | bigint> }>;
}

export interface QuadraticQualityAdjustment {
  /** Per-block corner-tangent scaled Jacobian values for quadratic blocks only. */
  scaledJacobianOverrides: Map<number, number[]>;
  newlyInverted: number;
  newlyDegenerate: number;
}

/**
 * Reconciles a meshio++ quality gate with corner-tangent scaled Jacobians on
 * quadratic cells. Returns per-block override values so callers can also
 * update per-Part quality summaries.
 */
export function applyQuadraticScaledJacobian(
  gate: QualityGateResult,
  mesh: QuadraticMeshLike,
  options: { maxInverted?: number; maxDegenerate?: number } = {}
): QuadraticQualityAdjustment {
  const scaledJacobianOverrides = new Map<number, number[]>();
  const dim = mesh.dim || 3;
  const maxInv = options.maxInverted ?? 0;
  const maxDeg = options.maxDegenerate ?? 0;

  let newlyInverted = 0;
  let newlyDegenerate = 0;
  let globalCell = 0;

  const sjChecks = gate.checks.filter(
    (c) => c.metric === "quality:scaled_jacobian" || c.metric === "scaled_jacobian"
  );
  const deltaViolations = sjChecks.map(() => 0);

  for (let b = 0; b < mesh.cells.length; b++) {
    const block = mesh.cells[b];
    const shape = QUADRATIC_SHAPES[block.type];
    const nPerCell = shape?.nodesPerCell ?? 0;
    const data = block.data;
    if (!shape || nPerCell === 0 || !data || data.length === 0) {
      if (!shape) globalCell += estimateBlockCellCount(block.type, data?.length ?? 0);
      continue;
    }

    const nCells = Math.floor(data.length / nPerCell);
    const overrides: number[] = new Array(nCells);
    for (let i = 0; i < nCells; i++, globalCell++) {
      const base = i * nPerCell;
      const pts: Vec3[] = new Array(nPerCell);
      for (let k = 0; k < nPerCell; k++) {
        pts[k] = readPoint(mesh.points, dim, Number(data[base + k]));
      }
      const qsj = cornerScaledJacobian(pts, shape, true);
      const lsj = cornerScaledJacobian(pts, shape, false);
      if (qsj === null) {
        overrides[i] = Number.NaN;
        continue;
      }
      overrides[i] = qsj;

      if (qsj < 0 && (lsj === null || lsj >= 0)) newlyInverted++;
      else if (qsj === 0 && lsj !== null && lsj > 0) newlyDegenerate++;

      for (let ci = 0; ci < sjChecks.length; ci++) {
        const c = sjChecks[ci];
        const qViol = (c.min !== null && qsj < c.min) || (c.max !== null && qsj > c.max);
        const lViol = lsj !== null && ((c.min !== null && lsj < c.min) || (c.max !== null && lsj > c.max));
        if (qViol && !lViol) deltaViolations[ci]++;
        else if (!qViol && lViol) deltaViolations[ci]--;

        const isWorse =
          c.worst === null ||
          (c.min !== null && c.max === null ? qsj < c.worst : qsj > c.worst);
        if (isWorse) {
          c.worst = qsj;
          c.worstCell = globalCell;
        }
      }
    }
    scaledJacobianOverrides.set(b, overrides);
  }

  if (newlyInverted === 0 && newlyDegenerate === 0 && scaledJacobianOverrides.size === 0) {
    return { scaledJacobianOverrides, newlyInverted: 0, newlyDegenerate: 0 };
  }

  gate.numInverted += newlyInverted;
  gate.numDegenerate += newlyDegenerate;

  for (const c of gate.checks) {
    if (c.metric === "inverted") {
      c.violations = gate.numInverted;
      c.worst = gate.numInverted;
      c.fraction = c.evaluated > 0 ? c.violations / c.evaluated : 0;
      c.passed = maxInv < 0 || gate.numInverted <= maxInv;
    } else if (c.metric === "degenerate") {
      c.violations = gate.numDegenerate;
      c.worst = gate.numDegenerate;
      c.fraction = c.evaluated > 0 ? c.violations / c.evaluated : 0;
      c.passed = maxDeg < 0 || gate.numDegenerate <= maxDeg;
    }
  }

  for (let ci = 0; ci < sjChecks.length; ci++) {
    const c = sjChecks[ci];
    if (deltaViolations[ci] !== 0) {
      c.violations = Math.max(0, c.violations + deltaViolations[ci]);
    }
    c.fraction = c.evaluated > 0 ? c.violations / c.evaluated : 0;
    c.passed = c.evaluated === 0 || c.fraction <= c.maxFraction + 1e-12;
  }

  gate.vacuousChecks = gate.checks.filter((c) => c.vacuous).length;
  const invOk = maxInv < 0 || gate.numInverted <= maxInv;
  const degOk = maxDeg < 0 || gate.numDegenerate <= maxDeg;
  gate.passed = invOk && degOk && gate.checks.every((c) => c.passed);

  return { scaledJacobianOverrides, newlyInverted, newlyDegenerate };
}

const LINEAR_NODE_COUNTS: Record<string, number> = {
  vertex: 1, line: 2, line3: 3,
  triangle: 3, quad: 4,
  tetra: 4, hexahedron: 8, wedge: 6, pyramid: 5,
};

function estimateBlockCellCount(cellType: string, dataLength: number): number {
  const n = LINEAR_NODE_COUNTS[cellType];
  return n ? Math.floor(dataLength / n) : 0;
}
