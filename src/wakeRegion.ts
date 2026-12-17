/**
 * Pure builder for the roadmap item "Wake refinement region behind a Part" (shipped).
 *
 * Builds a `box` (axis-aligned flow) or `cylinder` (skew flow) `RefinementRegion`
 * starting at a Part bounding box's downstream face and extending downstream
 * along `flow` for `bodyLengths` body lengths.
 *
 * Pure, DOM-free, THREE-free so it is unit-tested directly — and shared by the
 * FE Mesh panel and the headless `create_wake_region` MCP tool so both surfaces
 * produce byte-identical regions for the same inputs.
 */

import type { Vec3 } from "./editOps";
import type { RefinementRegion } from "./meshOptions";
import type { Bounds3 } from "./refinementRegionFit";

export interface WakeRegionOptions {
  /** Flow direction in model coordinates (unnormalized, non-zero). */
  flow: Vec3;
  /** Region length in body lengths (> 0, default 5). */
  bodyLengths?: number;
  /** Target element size inside the region (mm, > 0). */
  sizeIn: number;
  /** Explicit cross-section margin (mm, >= 0). When omitted, 10% of the Part diagonal. */
  marginMm?: number;
  /** Transition thickness for box regions (mm, >= 0; defaults to 0). Ignored for cylinders. */
  thickness?: number;
  /** Part name, for the generated region name (`Wake behind <Part>`). */
  partName?: string;
}

export type WakeRegionResult =
  | {
      ok: true;
      region: RefinementRegion;
      /** `box` for axis-aligned flow, `cylinder` for skew flow. */
      shape: "box" | "cylinder";
      /** Normalised flow direction (snapped to the axis for a box). */
      direction: Vec3;
      /** Streamwise support width of the Part (mm), or the cross-flow diameter fallback. */
      bodyLengthMm: number;
      /** Region length along the flow (mm) = bodyLengths × bodyLength. */
      lengthMm: number;
      /** Resolved cross-section margin (mm). */
      marginMm: number;
      /** Downstream support plane distance along `direction` from the origin (mm). */
      startMm: number;
      /** True when a caller-supplied `thickness` was dropped because cylinders carry none. */
      thicknessIgnored: boolean;
    }
  | { ok: false; error: string };

const MIN_FLAT_EXTENT_PAD = 1e-3;
/** Off-axis tolerance for snapping to a unit axis (on the normalised direction). */
const AXIS_SNAP_EPS = 1e-6;

function roundNice(n: number): number {
  return Number(n.toPrecision(6));
}

function isFiniteVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
}

function cornersOf(lo: Vec3, hi: Vec3): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    out.push([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  }
  return out;
}

/**
 * Constructs the wake region. The region starts exactly at the downstream
 * support face (`tmax`, the maximum of `dot(corner, direction)` over the box)
 * and extends `bodyLengths × bodyLength` downstream, where `bodyLength` is the
 * streamwise support width `Σ|dᵢ|·extentᵢ` (falling back to the projected
 * cross-flow diameter for a plate normal to the flow).
 */
export function buildWakeRegion(bounds: Bounds3, opts: WakeRegionOptions): WakeRegionResult {
  if (!isFiniteVec3(opts.flow)) return { ok: false, error: "Flow must be a finite [x, y, z] vector." };
  const flowLen = Math.hypot(opts.flow[0], opts.flow[1], opts.flow[2]);
  if (!(flowLen > 0)) return { ok: false, error: "Flow must be a non-zero vector." };
  let d: Vec3 = [opts.flow[0] / flowLen, opts.flow[1] / flowLen, opts.flow[2] / flowLen];

  const bodyLengths = opts.bodyLengths ?? 5;
  if (!Number.isFinite(bodyLengths) || bodyLengths <= 0) {
    return { ok: false, error: "Body lengths must be a positive number." };
  }
  if (!Number.isFinite(opts.sizeIn) || opts.sizeIn <= 0) {
    return { ok: false, error: "Target size inside the region must be a positive number of mm." };
  }
  if (opts.marginMm !== undefined && (!Number.isFinite(opts.marginMm) || opts.marginMm < 0)) {
    return { ok: false, error: "Margin must be a non-negative number in mm." };
  }
  if (opts.thickness !== undefined && (!Number.isFinite(opts.thickness) || opts.thickness < 0)) {
    return { ok: false, error: "Transition thickness must be a non-negative number in mm." };
  }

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
  if (!(diag > 0)) return { ok: false, error: "Part has no extent — cannot size a wake region." };

  const margin = opts.marginMm !== undefined ? opts.marginMm : diag * 0.1;

  // Axis alignment: dominant axis wins when both off-axis components are negligible.
  const absD = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])] as const;
  const dominant = absD[0] >= absD[1] && absD[0] >= absD[2] ? 0 : absD[1] >= absD[2] ? 1 : 2;
  const offAxis = ([0, 1, 2] as const).filter((i) => i !== dominant).map((i) => absD[i]);
  const axisAligned = offAxis.every((v) => v <= AXIS_SNAP_EPS);
  if (axisAligned) {
    const s = d[dominant] >= 0 ? 1 : -1;
    d = [0, 0, 0];
    d[dominant] = s;
  }

  // Support width along the flow over the box.
  const tOf = (p: Vec3) => p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
  const corners = cornersOf(lo, hi);
  let tmin = Infinity;
  let tmax = -Infinity;
  for (const c of corners) {
    const t = tOf(c);
    if (t < tmin) tmin = t;
    if (t > tmax) tmax = t;
  }
  let bodyLength = tmax - tmin;
  // A plate normal to the flow has no streamwise extent: size the wake from
  // the projected cross-flow diameter instead.
  const streamEps = Math.max(diag * 1e-9, 1e-12);
  if (!(bodyLength >= streamEps)) {
    let crossDiam = 0;
    const perpOf = (p: Vec3): Vec3 => {
      const t = tOf(p);
      return [p[0] - d[0] * t, p[1] - d[1] * t, p[2] - d[2] * t];
    };
    const perps = corners.map(perpOf);
    for (let i = 0; i < perps.length; i++) {
      for (let j = i + 1; j < perps.length; j++) {
        const dist = Math.hypot(perps[i][0] - perps[j][0], perps[i][1] - perps[j][1], perps[i][2] - perps[j][2]);
        if (dist > crossDiam) crossDiam = dist;
      }
    }
    if (!(crossDiam >= streamEps)) return { ok: false, error: "Part has no extent — cannot size a wake region." };
    bodyLength = crossDiam;
  }

  const length = bodyLengths * bodyLength;
  if (!(length > 0) || !Number.isFinite(length)) {
    return { ok: false, error: "Wake length must be a positive number of mm." };
  }

  const baseName = opts.partName?.trim() ? `Wake behind ${opts.partName.trim()}`.slice(0, 64) : "Wake region";
  const named = { name: baseName };
  const sizeIn = roundNice(opts.sizeIn);
  const thicknessIgnored = !axisAligned && opts.thickness !== undefined && opts.thickness > 0;

  if (axisAligned) {
    const k = dominant;
    const s = d[k];
    // Downstream face coordinate on the flow axis (exact — no margin upstream).
    const startFace = s > 0 ? hi[k] : lo[k];
    const farFace = s > 0 ? startFace + length : startFace - length;
    const flowLo = Math.min(startFace, farFace);
    const flowHi = Math.max(startFace, farFace);
    const min: Vec3 = [0, 0, 0];
    const max: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      if (i === k) {
        min[i] = roundNice(flowLo);
        max[i] = roundNice(flowHi);
      } else {
        const pad = Math.max(margin, extent[i] <= 0 ? Math.max(diag * 0.05, MIN_FLAT_EXTENT_PAD) : 0);
        min[i] = roundNice(lo[i] - pad);
        max[i] = roundNice(hi[i] + pad);
      }
    }
    // A zero cross-section margin on a flat axis still needs the pad above;
    // a zero LENGTH would fail validation below — refused, never a flat box.
    if (!(max[k] > min[k])) return { ok: false, error: "Wake length must be a positive number of mm." };
    if (!(max[0] > min[0] && max[1] > min[1] && max[2] > min[2])) {
      return { ok: false, error: "Part has no extent — cannot size a wake region." };
    }
    const thickness = opts.thickness !== undefined ? roundNice(opts.thickness) : 0;
    return {
      ok: true,
      region: { kind: "box", min, max, sizeIn, thickness, ...named },
      shape: "box",
      direction: [d[0], d[1], d[2]],
      bodyLengthMm: roundNice(bodyLength),
      lengthMm: roundNice(length),
      marginMm: roundNice(margin),
      startMm: roundNice(tmax),
      thicknessIgnored: false,
    };
  }

  // Skew flow: cylinder along the flow, start disc on the downstream support plane.
  const centroid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const tCentroid = tOf(centroid);
  const startCentre: Vec3 = [
    centroid[0] + d[0] * (tmax - tCentroid),
    centroid[1] + d[1] * (tmax - tCentroid),
    centroid[2] + d[2] * (tmax - tCentroid),
  ];
  const centre: Vec3 = [
    roundNice(startCentre[0] + d[0] * (length / 2)),
    roundNice(startCentre[1] + d[1] * (length / 2)),
    roundNice(startCentre[2] + d[2] * (length / 2)),
  ];
  const axis: Vec3 = [roundNice(d[0] * (length / 2)), roundNice(d[1] * (length / 2)), roundNice(d[2] * (length / 2))];
  if (axis[0] === 0 && axis[1] === 0 && axis[2] === 0) {
    return { ok: false, error: "Wake length must be a positive number of mm." };
  }
  let maxPerp = 0;
  for (const c of corners) {
    const rel: Vec3 = [c[0] - centroid[0], c[1] - centroid[1], c[2] - centroid[2]];
    const t = rel[0] * d[0] + rel[1] * d[1] + rel[2] * d[2];
    const perp = Math.hypot(rel[0] - d[0] * t, rel[1] - d[1] * t, rel[2] - d[2] * t);
    if (perp > maxPerp) maxPerp = perp;
  }
  const radius = Math.max(maxPerp + margin, Math.max(diag * 0.05, MIN_FLAT_EXTENT_PAD));
  return {
    ok: true,
    region: { kind: "cylinder", center: centre, axis, radius: roundNice(radius), sizeIn, ...named },
    shape: "cylinder",
    direction: [d[0], d[1], d[2]],
    bodyLengthMm: roundNice(bodyLength),
    lengthMm: roundNice(length),
    marginMm: roundNice(margin),
    startMm: roundNice(tmax),
    thicknessIgnored,
  };
}
