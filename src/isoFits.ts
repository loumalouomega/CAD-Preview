/**
 * ISO 286-1 limits for the common hole and shaft classes, nominal sizes above
 * 0 up to 500 mm. Pure and import-free, so the webview and the MCP server
 * share it. A size or class outside the tables is refused by name, never
 * rounded to a neighbour.
 */

/** Upper bound (mm, inclusive) of each nominal size range. */
const RANGES = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];

/** Standard tolerance grades, µm, one value per range. */
const IT: Record<number, readonly number[]> = {
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
};

/** Upper deviation es (µm) of the shaft positions lying at or below nominal. */
const ES: Record<string, readonly number[]> = {
  d: [-20, -30, -40, -50, -65, -80, -100, -120, -145, -170, -190, -210, -230],
  e: [-14, -20, -25, -32, -40, -50, -60, -72, -85, -100, -110, -125, -135],
  f: [-6, -10, -13, -16, -20, -25, -30, -36, -43, -50, -56, -62, -68],
  g: [-2, -4, -5, -6, -7, -9, -10, -12, -14, -15, -17, -18, -20],
  h: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

/** Lower deviation ei (µm) of the shaft positions lying above nominal. */
const EI: Record<string, readonly number[]> = {
  k: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
  m: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23],
  n: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40],
  p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68],
};

/** Positions whose ISO ranges are finer than {@link RANGES}: `[upTo, µm]`. */
const FINE: Record<string, ReadonlyArray<readonly [number, number]>> = {
  c: [[3, -60], [6, -70], [10, -80], [18, -95], [30, -110], [40, -120], [50, -130], [65, -140], [80, -150], [100, -170], [120, -180], [140, -200], [160, -210], [180, -230], [200, -240], [225, -260], [250, -280], [280, -300], [315, -330], [355, -360], [400, -400], [450, -440], [500, -480]],
  r: [[3, 10], [6, 15], [10, 19], [18, 23], [30, 28], [50, 34], [65, 41], [80, 43], [100, 51], [120, 54], [140, 63], [160, 65], [180, 68], [200, 77], [225, 80], [250, 84], [280, 94], [315, 98], [355, 108], [400, 114], [450, 126], [500, 132]],
  s: [[3, 14], [6, 19], [10, 23], [18, 28], [30, 35], [50, 43], [65, 53], [80, 59], [100, 71], [120, 79], [140, 92], [160, 100], [180, 108], [200, 122], [225, 130], [250, 140], [280, 158], [315, 170], [355, 190], [400, 208], [450, 232], [500, 252]],
};

/** Admitted shaft classes (lower-case). */
export const SHAFT_CLASSES = ["c11", "d9", "e8", "f7", "g6", "h6", "h7", "h9", "h11", "js6", "k6", "m6", "n6", "p6", "r6", "s6"] as const;
/** Admitted hole classes (upper-case). */
export const HOLE_CLASSES = ["D10", "E9", "F8", "G7", "H6", "H7", "H8", "H9", "H11", "JS7"] as const;

export interface FitLimits {
  /** The class as written in the tables, e.g. `"g6"` or `"H7"`. */
  fit: string;
  kind: "hole" | "shaft";
  /** Upper limit deviation from nominal, mm (signed). */
  upper: number;
  /** Lower limit deviation from nominal, mm (signed). */
  lower: number;
}

function rangeIndex(nominal: number): number {
  if (!Number.isFinite(nominal) || nominal <= 0 || nominal > RANGES[RANGES.length - 1]) {
    throw new Error(`ISO 286 limits are tabulated for nominal sizes above 0 up to 500 mm, not ${nominal}.`);
  }
  return RANGES.findIndex((upTo) => nominal <= upTo);
}

/** Limit deviations of one class at one nominal size (mm). */
export function isoFitLimits(nominal: number, fit: string): FitLimits {
  const name = fit.trim();
  const isShaft = (SHAFT_CLASSES as readonly string[]).includes(name);
  if (!isShaft && !(HOLE_CLASSES as readonly string[]).includes(name)) {
    throw new Error(`Unknown fit class "${fit}". Holes: ${HOLE_CLASSES.join(", ")}. Shafts: ${SHAFT_CLASSES.join(", ")}.`);
  }
  const i = rangeIndex(nominal);
  const [, letters, digits] = /^([a-z]+)(\d+)$/i.exec(name)!;
  const position = letters.toLowerCase();
  const width = IT[Number(digits)][i];
  let upper: number;
  let lower: number;
  if (position === "js") {
    upper = width / 2;
    lower = -width / 2;
  } else if (!isShaft) {
    // Hole positions D to H mirror the shaft of the same letter: EI = -es.
    lower = -ES[position][i];
    upper = lower + width;
  } else if (position in ES) {
    upper = ES[position][i];
    lower = upper - width;
  } else if (position === "c") {
    upper = FINE.c.find(([upTo]) => nominal <= upTo)![1];
    lower = upper - width;
  } else {
    lower = position in FINE ? FINE[position].find(([upTo]) => nominal <= upTo)![1] : EI[position][i];
    upper = lower + width;
  }
  // µm to mm without binary noise; adding 0 turns -0 into 0.
  const mm = (um: number): number => Math.round(um * 10) / 10000 + 0;
  return { fit: name, kind: isShaft ? "shaft" : "hole", upper: mm(upper), lower: mm(lower) };
}

export interface FitPair {
  hole: FitLimits;
  shaft: FitLimits;
  /** Smallest hole minus largest shaft, mm; negative means interference. */
  clearanceMin: number;
  /** Largest hole minus smallest shaft, mm. */
  clearanceMax: number;
  type: "clearance" | "transition" | "interference";
}

/** The clearance range of a hole and a shaft class at one nominal size. */
export function isoFitPair(nominal: number, holeFit: string, shaftFit: string): FitPair {
  const hole = isoFitLimits(nominal, holeFit);
  const shaft = isoFitLimits(nominal, shaftFit);
  if (hole.kind !== "hole" || shaft.kind !== "shaft") {
    throw new Error(`A pairing needs a hole class (upper case) and a shaft class (lower case), got "${holeFit}" and "${shaftFit}".`);
  }
  const round = (v: number): number => Math.round(v * 1e7) / 1e7 + 0;
  const clearanceMin = round(hole.lower - shaft.upper);
  const clearanceMax = round(hole.upper - shaft.lower);
  return { hole, shaft, clearanceMin, clearanceMax, type: clearanceMin >= 0 ? "clearance" : clearanceMax <= 0 ? "interference" : "transition" };
}
