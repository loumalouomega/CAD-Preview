/**
 * Pure pre-mesh wall-layer fit check (roadmap 2.41).
 *
 * Compares the total boundary-layer stack height against half the local
 * thickness (`0.5 * t`) measured at each surface triangle (so opposing wall
 * stacks leave room to meet without collapsing). Near sharp edges the ray-cast
 * thickness approaches zero; triangles below `sharpEdgeThickness` are excluded
 * from the check and counted explicitly so they never produce false alarms.
 *
 * Zero imports: host-safe and webview-safe alike.
 */

export interface WallLayersFitInput {
  /** Local wall thickness at each surface triangle (mm). Non-finite/<=0 values are skipped. */
  thicknesses: ArrayLike<number>;
  /** Optional surface area per triangle (mm²); when omitted triangles are weighted equally. */
  areas?: ArrayLike<number>;
  /** Total boundary-layer stack thickness on one wall side (mm), e.g. from `boundaryLayerPlan(bl).totalThickness`. */
  totalLayerThickness: number;
  /** Fraction of local thickness available to one side's layers (default `0.5`, i.e. two opposing sides). */
  maxFraction?: number;
  /** Triangles with measured thickness below this floor (mm) are treated as sharp-edge noise and skipped.
   *  Defaults to `0.05 * totalLayerThickness` (at least `1e-6` mm). */
  sharpEdgeFloor?: number;
}

export interface WallLayersFitResult {
  totalLayerThickness: number;
  maxFraction: number;
  sharpEdgeFloor: number;
  /** Number of triangles evaluated (after excluding invalid and sharp-edge triangles). */
  evaluatedCount: number;
  /** Number of triangles skipped because measured thickness was below `sharpEdgeFloor`. */
  skippedSharpEdgeCount: number;
  /** Number of evaluated triangles where `totalLayerThickness > maxFraction * localThickness`. */
  tooThinCount: number;
  /** Share `[0, 1]` of evaluated surface area (or count if `areas` omitted) that is too thin. */
  tooThinShare: number;
  /** Smallest valid measured thickness among evaluated triangles (mm), or `null` if none evaluated. */
  minThickness: number | null;
  /** Suggested total layer thickness (mm) that fits everywhere evaluated (`maxFraction * minThickness`), or `null` if none evaluated. */
  recommendedMaxTotalThickness: number | null;
  /** True when no evaluated triangle is too thin (a fact about the comparison, not a verdict). */
  fits: boolean;
  /** Indices of evaluated triangles whose local thickness is too small for the requested layers. */
  tooThinIndices: number[];
}

export function checkWallLayersFit(input: WallLayersFitInput): WallLayersFitResult {
  const { thicknesses, areas, totalLayerThickness } = input;
  const maxFraction = input.maxFraction ?? 0.5;
  if (!Number.isFinite(totalLayerThickness) || totalLayerThickness <= 0) {
    throw new Error(`totalLayerThickness must be a finite number > 0 (mm), got ${String(totalLayerThickness)}.`);
  }
  if (!Number.isFinite(maxFraction) || maxFraction <= 0 || maxFraction > 1) {
    throw new Error(`maxFraction must be in (0, 1], got ${String(maxFraction)}.`);
  }
  const sharpEdgeFloor = input.sharpEdgeFloor ?? Math.max(1e-6, totalLayerThickness * 0.05);
  if (!Number.isFinite(sharpEdgeFloor) || sharpEdgeFloor < 0) {
    throw new Error(`sharpEdgeFloor must be a finite number >= 0 (mm), got ${String(sharpEdgeFloor)}.`);
  }
  if (areas !== undefined && areas.length !== thicknesses.length) {
    throw new Error(`areas length (${areas.length}) must match thicknesses length (${thicknesses.length}).`);
  }

  let evaluatedCount = 0;
  let skippedSharpEdgeCount = 0;
  let tooThinCount = 0;
  let totalWeight = 0;
  let tooThinWeight = 0;
  let minThickness = Infinity;
  const tooThinIndices: number[] = [];

  for (let i = 0; i < thicknesses.length; i++) {
    const t = thicknesses[i];
    if (!Number.isFinite(t) || t <= 0) continue;
    if (t < sharpEdgeFloor) {
      skippedSharpEdgeCount++;
      continue;
    }
    const w = areas ? (Number.isFinite(areas[i]) && areas[i] > 0 ? areas[i] : 0) : 1;
    evaluatedCount++;
    totalWeight += w;
    if (t < minThickness) minThickness = t;
    if (totalLayerThickness > maxFraction * t) {
      tooThinCount++;
      tooThinWeight += w;
      tooThinIndices.push(i);
    }
  }

  const tooThinShare = totalWeight > 0 ? tooThinWeight / totalWeight : 0;
  const hasMin = Number.isFinite(minThickness);
  return {
    totalLayerThickness,
    maxFraction,
    sharpEdgeFloor,
    evaluatedCount,
    skippedSharpEdgeCount,
    tooThinCount,
    tooThinShare,
    minThickness: hasMin ? minThickness : null,
    recommendedMaxTotalThickness: hasMin ? Number((maxFraction * minThickness).toPrecision(6)) : null,
    fits: tooThinCount === 0,
    tooThinIndices,
  };
}
