/**
 * STEP PMI facts (roadmap "Read PMI, layers, materials and colours from
 * STEP", PMI increment) — the pure half.
 *
 * PMI dimensions and datums are read as *facts about the source file*, never
 * as pinned annotations: no frozen anchors, no sidecar writes, nothing on
 * screen that pretends to measure the current (possibly edited) shape. The
 * kernel reader (`xcafPmiRead.ts`) walks the XCAF DGT label tree; this module
 * shapes and formats what it returns, shared by the headless
 * `inspect_step_pmi` tool and the webview's read-only PMI list.
 *
 * Verified read shapes (probe `occt-step-pmi.ts`, 2026-12-12, and now against
 * the committed public-domain NIST AP242 CTC-01 fixture
 * `examples/STP/nist-ctc-01-ap242.stp`; AP242 still cannot be authored by
 * this build's writer):
 * - Dimension: `XCAFDoc_Dimension` attribute → `GetObject().get()` →
 *   `GetValue()` / `GetType().value` / `GetUpperTolValue()` /
 *   `GetLowerTolValue()` / `IsDimWithPlusMinusTolerance()`. Four of twelve
 *   NIST dimensions read value 0 / type 0 (unclassified) — reported, never
 *   dropped.
 * - Datum: names only through the datum *object*
 *   (`GetObject().get().GetName()`); the attribute's own name handles are null.
 * - Geometric tolerances: values are unreadable (`XCAFDoc_GeomTolerance` is
 *   unbound) — counted via `DimTolTool.IsGeomTolerance(label)`, never valued.
 */

export interface PmiDimensionFact {
  /** Dimension value in model units (mm for length types, as read). */
  value: number;
  /** Raw `XCAFDimTolObjects_DimensionType` enum value. */
  typeValue: number;
  /** Enum member name when known (e.g. `Size_LinearDistance`); omitted when unmapped. */
  typeName?: string;
  /** Upper tolerance bound as read (sign as stored). */
  upperTol?: number;
  /** Lower tolerance bound as read (typically negative). */
  lowerTol?: number;
  plusMinus: boolean;
}

export interface XcafPmiReport {
  dimensions: PmiDimensionFact[];
  /** Datum names, in document order (unnamed datums omitted here, counted in `datumCount`). */
  datums: string[];
  /** Every datum label found, named or not. */
  datumCount: number;
  /** Labels classified as geometric tolerances (values unreadable in this binding). */
  geometricToleranceCount: number;
  /** DGT labels walked (the survey denominator). */
  labelsWalked: number;
}

/** Compact number rendering for dimension text (6 significant digits, no float noise). */
function fmt(n: number): string {
  return String(Number(n.toPrecision(6)));
}

/**
 * Length-typed dimensions render with a `mm` suffix (OCCT converts every STEP
 * shape to millimetres, and dimension values ride the same model units).
 * Angular and unknown types render bare — their unit convention is not pinned
 * by a probe in this build, so no unit is invented for them.
 */
function isLengthType(d: PmiDimensionFact): boolean {
  if (d.typeName === undefined) return false;
  return /Linear|Radius|Diameter/.test(d.typeName) && !/Angular/.test(d.typeName);
}

/** Human-readable one-line rendering of one dimension fact (the ± band included). */
export function formatPmiDimension(d: PmiDimensionFact): string {
  const unit = isLengthType(d) ? " mm" : "";
  if (d.value === 0 && d.typeValue === 0) return "unclassified dimension";
  const v = fmt(d.value);
  const upper = d.upperTol;
  const lower = d.lowerTol;
  if (d.plusMinus && upper !== undefined && lower !== undefined && upper > 0 && lower < 0 && Math.abs(upper + lower) <= 1e-6 * Math.max(1, Math.abs(upper), Math.abs(lower))) {
    return `${v} ±${fmt(upper)}${unit}`;
  }
  if (upper !== undefined || lower !== undefined) {
    return `${v} +${fmt(upper ?? 0)}/${fmt(lower ?? 0)}${unit}`;
  }
  return `${v}${unit}`;
}
