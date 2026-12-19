/**
 * Physics-calibrated mesh-size presets (roadmap "Physics-calibrated size
 * presets", remainder): the nine-level model-relative ladder, flow halving,
 * the acoustic wavelength rule (`h ≤ c / (5·f_max)`), the curvature-factor
 * and narrow-region helpers, and the tolerant handoff reader for the
 * embedder's recommended element size.
 *
 * Pure, vscode-free and WASM-free so unit tests and the webview panel share
 * one source. The ladder's `normal` level is `maxExtent / 20`, which matches
 * the KKSS cantilever tutorial's hand-picked `Size max = 5` on its 100 mm
 * beam exactly (the sibling example sidecars' coarse/fine levels sit around
 * `maxExtent / 50` and `maxExtent / 125`; the ladder keeps a clean 1.5×
 * spacing so "Normal" is the documented starting point and every other level
 * is one predictable step away). Sizes are model-length units (mm in this
 * pipeline), never a promise of element quality.
 */

export const PHYSICS_LADDER_NORMAL_DIVISOR = 20;
export const PHYSICS_LADDER_RATIO = 1.5;

export type PhysicsSizeLevel =
  | "extremely-coarse"
  | "extra-coarse"
  | "coarser"
  | "coarse"
  | "normal"
  | "fine"
  | "finer"
  | "extra-fine"
  | "extremely-fine";

export interface PhysicsSizeLevelSpec {
  level: PhysicsSizeLevel;
  label: string;
  /** Target size as a fraction of the largest bounding-box side. */
  fraction: number;
  description: string;
}

/** Coarse → fine; nine levels around `normal = maxExtent / 20`, ×1.5 per step. */
export const PHYSICS_SIZE_LEVELS: readonly PhysicsSizeLevelSpec[] = (
  [
    ["extremely-coarse", "Extremely coarse"],
    ["extra-coarse", "Extra coarse"],
    ["coarser", "Coarser"],
    ["coarse", "Coarse"],
    ["normal", "Normal"],
    ["fine", "Fine"],
    ["finer", "Finer"],
    ["extra-fine", "Extra fine"],
    ["extremely-fine", "Extremely fine"],
  ] as const
).map(([level, label], index) => {
  const offset = index - 4; // normal is index 4
  const fraction = (1 / PHYSICS_LADDER_NORMAL_DIVISOR) * Math.pow(PHYSICS_LADDER_RATIO, -offset);
  return {
    level,
    label,
    fraction,
    description: `${label}: target element size ≈ ${(fraction).toPrecision(3)} × the model's largest bounding-box side`,
  };
});

export function physicsSizeLevelSpec(level: PhysicsSizeLevel): PhysicsSizeLevelSpec {
  const found = PHYSICS_SIZE_LEVELS.find((l) => l.level === level);
  if (!found) throw new Error(`Unknown physics size level "${String(level)}" — valid: ${PHYSICS_SIZE_LEVELS.map((l) => l.level).join(", ")}.`);
  return found;
}

/** True when the caller-supplied label names one of the nine levels. */
export function isPhysicsSizeLevel(raw: unknown): raw is PhysicsSizeLevel {
  return typeof raw === "string" && PHYSICS_SIZE_LEVELS.some((l) => l.level === raw);
}

/**
 * Target element size in model units for a model's largest bounding-box
 * extent. `flow` applies ElmerStudio's flow halving (the same level yields
 * half the size for a flow case). Throws on a non-positive extent.
 */
export function physicsSizeForMaxExtent(
  maxExtent: number,
  level: PhysicsSizeLevel,
  options: { flow?: boolean } = {}
): number {
  if (!(typeof maxExtent === "number" && Number.isFinite(maxExtent) && maxExtent > 0)) {
    throw new Error(`maxExtent must be a positive finite number (got ${String(maxExtent)}).`);
  }
  const spec = physicsSizeLevelSpec(level);
  return (maxExtent * spec.fraction) / (options.flow === true ? 2 : 1);
}

/** Flow halving: a fluid case's target size is half the ladder level's size. */
export function flowHalvedSize(size: number): number {
  if (!(typeof size === "number" && Number.isFinite(size) && size > 0)) {
    throw new Error(`size must be a positive finite number (got ${String(size)}).`);
  }
  return size / 2;
}

/** Acoustic rule: `h ≤ waveSpeed / (pointsPerWavelength · maxFrequency)` (default points = 5). */
export function acousticSizeForFrequency(
  waveSpeed: number,
  maxFrequency: number,
  pointsPerWavelength = 5
): number {
  if (!(typeof waveSpeed === "number" && Number.isFinite(waveSpeed) && waveSpeed > 0)) {
    throw new Error(`waveSpeed must be a positive finite number (got ${String(waveSpeed)}).`);
  }
  if (!(typeof maxFrequency === "number" && Number.isFinite(maxFrequency) && maxFrequency > 0)) {
    throw new Error(`maxFrequency must be a positive finite number (got ${String(maxFrequency)}).`);
  }
  if (!(typeof pointsPerWavelength === "number" && Number.isFinite(pointsPerWavelength) && pointsPerWavelength > 0)) {
    throw new Error(`pointsPerWavelength must be a positive finite number (got ${String(pointsPerWavelength)}).`);
  }
  return waveSpeed / (pointsPerWavelength * maxFrequency);
}

/**
 * COMSOL-style curvature factor `f` (element size as a fraction of the local
 * radius, `0 < f ≤ 1`): Gmsh's `Mesh.MeshSizeFromCurvature` is an element
 * count per full 2π, so this returns `ceil(2π / f)` (at least 3) for
 * `MeshOptions.curvatureElements`.
 */
export function curvatureElementsForFactor(factor: number): number {
  if (!(typeof factor === "number" && Number.isFinite(factor) && factor > 0 && factor <= 1)) {
    throw new Error(`curvature factor must be within (0, 1] (got ${String(factor)}).`);
  }
  return Math.max(3, Math.ceil((2 * Math.PI) / factor));
}

/** Inverse of {@link curvatureElementsForFactor}: the implied radius fraction `2π / elements`. */
export function curvatureFactorForElements(elements: number): number {
  if (!(typeof elements === "number" && Number.isFinite(elements) && elements > 0)) {
    throw new Error(`curvature elements must be a positive finite number (got ${String(elements)}).`);
  }
  return (2 * Math.PI) / elements;
}

/**
 * Narrow-region resolution: the size that puts `cellsAcross` elements across a
 * gap of `gapWidth` (`gapWidth / cellsAcross`, at least one cell).
 */
export function narrowRegionElementSize(gapWidth: number, cellsAcross: number): number {
  if (!(typeof gapWidth === "number" && Number.isFinite(gapWidth) && gapWidth > 0)) {
    throw new Error(`gapWidth must be a positive finite number (got ${String(gapWidth)}).`);
  }
  if (!(typeof cellsAcross === "number" && Number.isFinite(cellsAcross) && cellsAcross >= 1)) {
    throw new Error(`cellsAcross must be a finite number >= 1 (got ${String(cellsAcross)}).`);
  }
  return gapWidth / Math.max(1, cellsAcross);
}

/**
 * The embedder's recommended element size: VSCode-MDPA-Preview's handoff
 * contract names `recommendedElementSize` + `recommendedSizeRule` beside a
 * mesh. Also accepts the nested `{recommendedSize: {value, rule, source}}`
 * shape so either spelling reads without a schema change. Tolerant: anything
 * missing/invalid returns `undefined`.
 */
export interface RecommendedSize {
  value: number;
  rule: string;
  source?: string;
  /** Manifest `unit.unit` when the handoff declared one (e.g. "m", "mm"). */
  unit?: string;
  /** Manifest `unit.scaleFactor` (mm → export unit); native mm = value / scaleFactor when present and positive. */
  scaleFactor?: number;
}

export function parseRecommendedSize(raw: unknown): RecommendedSize | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const unitRaw = r.unit && typeof r.unit === "object" && !Array.isArray(r.unit) ? (r.unit as Record<string, unknown>) : null;
  const unit = unitRaw && typeof unitRaw.unit === "string" && unitRaw.unit.trim() ? unitRaw.unit.trim() : undefined;
  const scaleFactor = unitRaw && typeof unitRaw.scaleFactor === "number" && Number.isFinite(unitRaw.scaleFactor) && unitRaw.scaleFactor > 0
    ? unitRaw.scaleFactor
    : undefined;
  const withUnit = <T extends RecommendedSize>(rec: T): T => ({
    ...rec,
    ...(unit !== undefined ? { unit } : {}),
    ...(scaleFactor !== undefined ? { scaleFactor } : {}),
  });
  const nested = r.recommendedSize;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const n = nested as Record<string, unknown>;
    const value = typeof n.value === "number" && Number.isFinite(n.value) && n.value > 0 ? n.value : undefined;
    if (value === undefined) return undefined;
    const rule = typeof n.rule === "string" && n.rule.trim() ? n.rule.trim() : "unknown";
    return withUnit({
      value,
      rule,
      ...(typeof n.source === "string" && n.source.trim() ? { source: n.source.trim() } : {}),
    });
  }
  const value = typeof r.recommendedElementSize === "number" && Number.isFinite(r.recommendedElementSize) && r.recommendedElementSize > 0
    ? r.recommendedElementSize
    : undefined;
  if (value === undefined) return undefined;
  const rule = typeof r.recommendedSizeRule === "string" && r.recommendedSizeRule.trim() ? r.recommendedSizeRule.trim() : "unknown";
  return withUnit({ value, rule });
}

/** Native millimetres for a recommended size: divides by the manifest's mm→unit scaleFactor when present. */
export function recommendedSizeInMm(rec: RecommendedSize): number {
  return rec.scaleFactor !== undefined && rec.scaleFactor > 0 ? rec.value / rec.scaleFactor : rec.value;
}

/** Parses a handoff manifest's JSON text tolerantly for its recommended element size. */
export function recommendedSizeFromHandoffJson(text: string): RecommendedSize | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  return parseRecommendedSize(parsed);
}
