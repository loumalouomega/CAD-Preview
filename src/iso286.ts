/**
 * Pure ISO 286-1 / ISO 286-2 hole and shaft limit table (roadmap 2.4).
 *
 * Zero imports: host-safe and webview-safe alike. Values are stored in
 * micrometres (μm) exactly as published in ISO 286-2 and converted to
 * millimetres (mm) on return so floating-point rounding never leaks into the
 * table itself.
 *
 * Sign convention:
 *   - `upper`: upper limit deviation from nominal (ES for holes, es for shafts), mm.
 *   - `lower`: lower limit deviation from nominal (EI for holes, ei for shafts), mm.
 *   - When mapped to `ToleranceBand`: `plus = upper`, `minus = -lower` so that
 *     `−minus ≤ deviation ≤ plus` evaluates `lower ≤ measured − nominal ≤ upper`
 *     even for classes that lie entirely below nominal (e.g. Ø20 g6: −0.007/−0.020)
 *     or entirely above nominal (e.g. Ø20 p6: +0.035/+0.022).
 */

export interface Iso286Limit {
  /** Canonical class code (e.g. `"H7"`, `"g6"`). */
  fit: string;
  kind: "hole" | "shaft";
  /** Nominal size in mm (as requested). */
  nominal: number;
  /** Size step `(min, max]` in mm that matched. */
  range: [number, number];
  /** Upper deviation from nominal (ES / es), mm. Signed. */
  upper: number;
  /** Lower deviation from nominal (EI / ei), mm. Signed. */
  lower: number;
  /** Tolerance grade width `upper - lower` (IT), mm. */
  toleranceWidth: number;
}

export interface Iso286FitPair {
  nominal: number;
  hole: Iso286Limit;
  shaft: Iso286Limit;
  /** Minimum clearance (`hole.lower - shaft.upper`), mm. Negative means interference. */
  minClearance: number;
  /** Maximum clearance (`hole.upper - shaft.lower`), mm. Negative means interference. */
  maxClearance: number;
  /** Geometric fit fact derived strictly from the signs of min/max clearance. */
  fitKind: "clearance" | "transition" | "interference";
}

/** ISO 286-2 nominal size steps in mm: `(min, max]`. 13 steps covering (0, 500]. */
export const ISO286_SIZE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 3],
  [3, 6],
  [6, 10],
  [10, 18],
  [18, 30],
  [30, 50],
  [50, 80],
  [80, 120],
  [120, 180],
  [180, 250],
  [250, 315],
  [315, 400],
  [400, 500],
];

/** Fundamental tolerance grades IT (μm) for each of the 13 size steps. */
const IT_UM: Record<number, readonly number[]> = {
  6:  [6,  8,  9,  11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7:  [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8:  [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9:  [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
};

/**
 * Shaft deviations `(es, ei)` in μm for each of the 13 size steps, per ISO 286-2.
 * Each entry is `[upper_um, lower_um]`.
 */
const SHAFT_DEV_UM: Record<string, ReadonlyArray<readonly [number, number]>> = {
  c11: [
    [-60, -120], [-70, -145], [-80, -170], [-95, -205], [-110, -240],
    [-120, -280], [-140, -330], [-170, -390], [-200, -450], [-240, -530],
    [-300, -620], [-360, -720], [-440, -840],
  ],
  d9: [
    [-20, -45], [-30, -60], [-40, -76], [-50, -93], [-65, -117],
    [-80, -142], [-100, -174], [-120, -207], [-145, -245], [-170, -285],
    [-190, -320], [-210, -350], [-230, -385],
  ],
  e8: [
    [-14, -28], [-20, -38], [-25, -47], [-32, -59], [-40, -73],
    [-50, -89], [-60, -106], [-72, -126], [-85, -148], [-100, -172],
    [-110, -191], [-125, -214], [-135, -232],
  ],
  f7: [
    [-6, -16], [-10, -22], [-13, -28], [-16, -34], [-20, -41],
    [-25, -50], [-30, -60], [-36, -71], [-43, -83], [-50, -96],
    [-56, -108], [-62, -119], [-68, -131],
  ],
  g6: [
    [-2, -8], [-4, -12], [-5, -14], [-6, -17], [-7, -20],
    [-9, -25], [-10, -29], [-12, -34], [-14, -39], [-15, -44],
    [-17, -49], [-18, -54], [-20, -60],
  ],
  h6:  IT_UM[6].map((it) => [0, -it] as const),
  h7:  IT_UM[7].map((it) => [0, -it] as const),
  h9:  IT_UM[9].map((it) => [0, -it] as const),
  h11: IT_UM[11].map((it) => [0, -it] as const),
  js6: IT_UM[6].map((it) => [it / 2, -it / 2] as const),
  k6: [
    [6, 0], [9, 1], [10, 1], [12, 1], [15, 2],
    [18, 2], [21, 2], [25, 3], [28, 3], [33, 4],
    [36, 4], [40, 4], [45, 5],
  ],
  m6: [
    [8, 2], [12, 4], [15, 6], [18, 7], [21, 8],
    [25, 9], [30, 11], [35, 13], [40, 15], [46, 17],
    [52, 20], [57, 21], [63, 23],
  ],
  n6: [
    [10, 4], [16, 8], [19, 10], [23, 12], [28, 15],
    [33, 17], [39, 20], [45, 23], [52, 27], [60, 31],
    [66, 34], [73, 37], [80, 40],
  ],
  p6: [
    [12, 6], [20, 12], [24, 15], [29, 18], [35, 22],
    [42, 26], [51, 32], [59, 37], [68, 43], [79, 50],
    [88, 56], [98, 62], [108, 68],
  ],
};

/**
 * Hole deviations `(ES, EI)` in μm for each of the 13 size steps, per ISO 286-2.
 */
const HOLE_DEV_UM: Record<string, ReadonlyArray<readonly [number, number]>> = {
  H7:  IT_UM[7].map((it) => [it, 0] as const),
  H8:  IT_UM[8].map((it) => [it, 0] as const),
  H9:  IT_UM[9].map((it) => [it, 0] as const),
  H11: IT_UM[11].map((it) => [it, 0] as const),
  JS7: IT_UM[7].map((it) => [it / 2, -it / 2] as const),
  G7: [
    [12, 2], [16, 4], [20, 5], [24, 6], [28, 7],
    [34, 9], [40, 10], [47, 12], [54, 14], [61, 15],
    [69, 17], [75, 18], [83, 20],
  ],
  F7: [
    [16, 6], [22, 10], [28, 13], [34, 16], [41, 20],
    [50, 25], [60, 30], [71, 36], [83, 43], [96, 50],
    [108, 56], [119, 62], [131, 68],
  ],
};

/** All admitted ISO 286 class codes, sorted for error messages and docs. */
export const ISO286_CLASSES: readonly string[] = [
  ...Object.keys(HOLE_DEV_UM),
  ...Object.keys(SHAFT_DEV_UM),
];

function sizeStepIndex(nominalMm: number): number {
  if (!Number.isFinite(nominalMm) || nominalMm <= 0 || nominalMm > 500) return -1;
  for (let i = 0; i < ISO286_SIZE_RANGES.length; i++) {
    const [lo, hi] = ISO286_SIZE_RANGES[i];
    if (nominalMm > lo && nominalMm <= hi) return i;
  }
  return -1;
}

/**
 * Looks up an ISO 286 tolerance class (`H7`, `g6`, etc.) at `nominalMm`.
 * Throws a clear error naming the class or out-of-range size instead of
 * rounding to a neighbour.
 */
export function lookupIso286Limit(nominalMm: number, classCode: string): Iso286Limit {
  const fit = classCode.trim();
  const isHole = Object.prototype.hasOwnProperty.call(HOLE_DEV_UM, fit);
  const isShaft = Object.prototype.hasOwnProperty.call(SHAFT_DEV_UM, fit);
  if (!isHole && !isShaft) {
    throw new Error(
      `Unknown ISO 286 class "${fit}". Supported classes: ${ISO286_CLASSES.join(", ")}.`
    );
  }
  const idx = sizeStepIndex(nominalMm);
  if (idx < 0) {
    throw new Error(
      `Nominal size ${nominalMm} mm is outside the ISO 286 table range (0 < nominal ≤ 500 mm) for class "${fit}".`
    );
  }
  const [upperUm, lowerUm] = (isHole ? HOLE_DEV_UM[fit] : SHAFT_DEV_UM[fit])[idx];
  const upper = upperUm / 1000;
  const lower = lowerUm / 1000;
  const [lo, hi] = ISO286_SIZE_RANGES[idx];
  return {
    fit,
    kind: isHole ? "hole" : "shaft",
    nominal: nominalMm,
    range: [lo, hi],
    upper,
    lower,
    toleranceWidth: (upperUm - lowerUm) / 1000,
  };
}

/**
 * Evaluates a hole/shaft fit pairing (e.g. `Ø20 H7/g6`). Throws if either class
 * is unknown, has the wrong case (hole must be uppercase, shaft lowercase), or
 * `nominalMm` is outside `(0, 500]`.
 */
export function evaluateIso286FitPair(
  nominalMm: number,
  holeClass: string,
  shaftClass: string
): Iso286FitPair {
  const hole = lookupIso286Limit(nominalMm, holeClass);
  if (hole.kind !== "hole") {
    throw new Error(`Expected an uppercase hole class (e.g. H7), got shaft class "${hole.fit}".`);
  }
  const shaft = lookupIso286Limit(nominalMm, shaftClass);
  if (shaft.kind !== "shaft") {
    throw new Error(`Expected a lowercase shaft class (e.g. g6), got hole class "${shaft.fit}".`);
  }
  const minClearance = Number((hole.lower - shaft.upper).toFixed(6));
  const maxClearance = Number((hole.upper - shaft.lower).toFixed(6));
  const fitKind: Iso286FitPair["fitKind"] =
    minClearance >= 0 ? "clearance" : maxClearance <= 0 ? "interference" : "transition";
  return { nominal: nominalMm, hole, shaft, minClearance, maxClearance, fitKind };
}

/**
 * Parses a single class (`"H7"`, `"g6"`) or a pairing (`"H7/g6"`). For a single
 * class returns `{ hole, shaft }`; never silently guesses an unknown code.
 */
export function parseIso286Fit(spec: string): { holeClass?: string; shaftClass?: string; single?: string } {
  const trimmed = spec.trim();
  const parts = trimmed.split("/");
  if (parts.length === 1) return { single: parts[0].trim() };
  if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
    return { holeClass: parts[0].trim(), shaftClass: parts[1].trim() };
  }
  throw new Error(`Invalid ISO 286 fit specification "${spec}". Expected a class like "H7" or "g6", or a pair like "H7/g6".`);
}
