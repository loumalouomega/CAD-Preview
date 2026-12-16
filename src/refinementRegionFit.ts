/**
 * Pure helper for "Fit around Part" (roadmap: cell estimate per refinement region and Fit around Part): builds a `box` or
 * `cylinder` `RefinementRegion` enclosing a Part's bounding box plus a margin.
 *
 * Pure, DOM-free, THREE-free so it is unit-tested directly.
 */

import type { Vec3 } from "./editOps";
import type { RefinementRegion } from "./meshOptions";

export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

export interface FitRegionOptions {
  kind: "box" | "cylinder";
  /** Target element size inside the region (mm, > 0). */
  sizeIn: number;
  /** Explicit margin added on every side (mm, >= 0). When omitted, uses `marginFrac` of the diagonal. */
  marginMm?: number;
  /** Default margin as a fraction of the bounds diagonal when `marginMm` is omitted (default 0.1). */
  marginFrac?: number;
  /** Transition thickness for box regions (mm, >= 0; defaults to 0). */
  thickness?: number;
  /** Optional label for the region (e.g. the Part's name). */
  name?: string;
}

/**
 * Minimum padding applied when a Part is planar (zero extent along one axis)
 * so the resulting region always passes `validateRefinementRegions`.
 */
const MIN_FLAT_EXTENT_PAD = 1e-3;

function roundNice(n: number): number {
  return Number(n.toPrecision(6));
}

/**
 * Shared default for the target size inside a generated refinement region —
 * the exact expression the Fit-around-Part handler always used: a third of
 * the explicit `sizeMax` when one is set, else a third of a twelfth of the
 * model diagonal, floored at 1e-4 mm. Shared by Fit, Wake and the headless
 * wake tool so all three agree.
 */
export function defaultRegionSizeIn(sizeMax: number, modelDiagonal: number): number {
  const base = sizeMax < 1e20 && sizeMax > 0 ? sizeMax : modelDiagonal / 12;
  return Math.max(1e-4, base / 3);
}

/**
 * Constructs a `box` or `cylinder` `RefinementRegion` that strictly encloses
 * every corner (and therefore every vertex) of `bounds`, expanded by `margin`.
 *
 * For `"cylinder"`, the axis runs along the Part's longest bounding-box axis
 * (`axis` is the half-length vector, matching Gmsh's Cylinder field convention),
 * and `radius = hypot(halfOther1, halfOther2) + margin` so all 8 box corners
 * lie inside the cylinder.
 */
export function fitRegionAroundBounds(bounds: Bounds3, opts: FitRegionOptions): RefinementRegion {
  const lo: Vec3 = [
    Math.min(bounds.min[0], bounds.max[0]),
    Math.min(bounds.min[1], bounds.max[1]),
    Math.min(bounds.min[2], bounds.max[2]),
  ];
  const hi: Vec3 = [
    Math.max(bounds.min[0], bounds.max[0]),
    Math.max(bounds.min[1], bounds.max[1]),
    Math.max(bounds.min[2], bounds.max[2]),
  ];
  const extent: Vec3 = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const diag = Math.hypot(extent[0], extent[1], extent[2]);
  const frac = opts.marginFrac !== undefined && Number.isFinite(opts.marginFrac) && opts.marginFrac >= 0 ? opts.marginFrac : 0.1;
  const rawMargin = opts.marginMm !== undefined && Number.isFinite(opts.marginMm) && opts.marginMm >= 0
    ? opts.marginMm
    : diag * frac;
  // Guarantee non-zero thickness even for a flat planar face with marginMm = 0.
  const padForAxis = (ext: number) => Math.max(rawMargin, ext <= 0 ? Math.max(diag * 0.05, MIN_FLAT_EXTENT_PAD) : 0);

  const name = opts.name?.trim() ? opts.name.trim().slice(0, 64) : undefined;
  const named = name ? { name } : {};
  const sizeIn = roundNice(opts.sizeIn);

  if (opts.kind === "box") {
    const px = padForAxis(extent[0]);
    const py = padForAxis(extent[1]);
    const pz = padForAxis(extent[2]);
    const thickness = opts.thickness !== undefined && Number.isFinite(opts.thickness) && opts.thickness >= 0 ? roundNice(opts.thickness) : 0;
    return {
      kind: "box",
      min: [roundNice(lo[0] - px), roundNice(lo[1] - py), roundNice(lo[2] - pz)],
      max: [roundNice(hi[0] + px), roundNice(hi[1] + py), roundNice(hi[2] + pz)],
      sizeIn,
      thickness,
      ...named,
    };
  }

  // Cylinder along the longest axis of the bounding box.
  const center: Vec3 = [
    roundNice((lo[0] + hi[0]) / 2),
    roundNice((lo[1] + hi[1]) / 2),
    roundNice((lo[2] + hi[2]) / 2),
  ];
  const longestAxis = extent[0] >= extent[1] && extent[0] >= extent[2] ? 0 : extent[1] >= extent[2] ? 1 : 2;
  const other1 = (longestAxis + 1) % 3;
  const other2 = (longestAxis + 2) % 3;
  const halfLen = Math.max(extent[longestAxis] / 2 + rawMargin, Math.max(diag * 0.05, MIN_FLAT_EXTENT_PAD));
  const radialHalf = Math.hypot(extent[other1] / 2, extent[other2] / 2);
  const radius = Math.max(radialHalf + rawMargin, Math.max(diag * 0.05, MIN_FLAT_EXTENT_PAD));
  const axis: Vec3 = [0, 0, 0];
  axis[longestAxis] = roundNice(halfLen);

  return {
    kind: "cylinder",
    center,
    axis,
    radius: roundNice(radius),
    sizeIn,
    ...named,
  };
}
