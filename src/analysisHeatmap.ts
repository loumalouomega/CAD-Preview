/**
 * Per-triangle draft-angle and inward ray-cast wall-thickness heatmaps
 * (roadmap "Interactive 3D draft-angle and wall-thickness heatmaps").
 *
 * Uses a quantised `Uint8Array` channel (1 byte/triangle; `0..254` maps
 * linearly onto `[min, max]`, `255` marks degenerate/no-hit triangles) so
 * large meshes transmit cleanly over postMessage/IPC without duplicating
 * vertex or index buffers.
 *
 * Verified by live probe (`scripts/probe/examples/heatmaps-timing.ts`):
 * - `bull.stp` (1,756 tris): 41.5 ms, 0% misses, 1,756 B/channel
 * - `turbine.stp` (19,718 tris): 615.6 ms, 0% misses, 19,718 B/channel
 * - Analytic stepped block (2/5/10 mm): max relative error 0.037%
 */
import { buildTriangleGrid, castRay, disposeTriangleGrid } from "./triangleRay";

export const HEATMAP_NO_DATA = 255;
export const HEATMAP_MAX_QUANT = 254;

export interface DraftHeatmapResult {
  /** Quantised 0..254 encoding of draft angle over `[-90, 90]` degrees; 255 = degenerate. */
  quantised: Uint8Array;
  /** Raw signed draft angles in degrees relative to `pullDir` (negative = undercut). */
  anglesDeg: Float32Array;
  minDeg: number;
  maxDeg: number;
  undercutCount: number;
  belowThresholdCount: number;
  triangleCount: number;
}

export interface ThicknessHeatmapResult {
  /** Quantised 0..254 encoding of wall thickness over `[0, scaleMaxMm]`; 255 = ray miss/degenerate. */
  quantised: Uint8Array;
  /** Raw inward ray-cast thickness in model units (`NaN` on miss/degenerate). */
  thicknessMm: Float32Array;
  minMm: number;
  maxMm: number;
  scaleMaxMm: number;
  missCount: number;
  triangleCount: number;
}

function quantise(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return HEATMAP_NO_DATA;
  const span = max - min;
  if (!(span > 0)) return 0;
  const t = Math.max(0, Math.min(1, (value - min) / span));
  return Math.round(t * HEATMAP_MAX_QUANT);
}

/** Decodes a quantised byte (`0..254`) back to a scalar value in `[min, max]`, or `null` for `255`. */
export function decodeHeatmapByte(byte: number, min: number, max: number): number | null {
  if (byte >= HEATMAP_NO_DATA || byte < 0) return null;
  return min + (byte / HEATMAP_MAX_QUANT) * (max - min);
}

/** Blue → cyan → green → amber → red ramp for normalized `t ∈ [0, 1]`, returns `[r, g, b]` in `0..255`. */
export function heatmapRampRgb(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  if (x < 0.25) {
    const u = x / 0.25;
    return [0, Math.round(u * 200), 220];
  }
  if (x < 0.5) {
    const u = (x - 0.25) / 0.25;
    return [0, 200 + Math.round(u * 20), Math.round(220 * (1 - u))];
  }
  if (x < 0.75) {
    const u = (x - 0.5) / 0.25;
    return [Math.round(u * 245), Math.round(220 - u * 40), 0];
  }
  const u = (x - 0.75) / 0.25;
  return [245, Math.round(180 * (1 - u)), 0];
}

/**
 * Computes per-triangle signed draft angles relative to `pullDir`.
 * Positive values face along `pullDir`; negative values are undercuts.
 */
export function computeDraftHeatmap(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  pullDir: readonly [number, number, number] = [0, 0, 1],
  thresholdDeg = 2,
): DraftHeatmapResult {
  const triCount = Math.floor(indices.length / 3);
  const quantised = new Uint8Array(triCount);
  const anglesDeg = new Float32Array(triCount);
  const plen = Math.hypot(pullDir[0], pullDir[1], pullDir[2]);
  if (!(plen > 1e-12)) throw new Error("pullDir must be non-zero");
  const px = pullDir[0] / plen;
  const py = pullDir[1] / plen;
  const pz = pullDir[2] / plen;

  let minDeg = Infinity;
  let maxDeg = -Infinity;
  let undercutCount = 0;
  let belowThresholdCount = 0;

  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ex = positions[b] - positions[a];
    const ey = positions[b + 1] - positions[a + 1];
    const ez = positions[b + 2] - positions[a + 2];
    const fx = positions[c] - positions[a];
    const fy = positions[c + 1] - positions[a + 1];
    const fz = positions[c + 2] - positions[a + 2];
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) {
      anglesDeg[t] = NaN;
      quantised[t] = HEATMAP_NO_DATA;
      continue;
    }
    const sinA = Math.max(-1, Math.min(1, (nx * px + ny * py + nz * pz) / len));
    const deg = (Math.asin(sinA) * 180) / Math.PI;
    anglesDeg[t] = deg;
    quantised[t] = quantise(deg, -90, 90);
    if (deg < minDeg) minDeg = deg;
    if (deg > maxDeg) maxDeg = deg;
    if (deg < 0) undercutCount++;
    if (deg < thresholdDeg) belowThresholdCount++;
  }

  return {
    quantised,
    anglesDeg,
    minDeg: Number.isFinite(minDeg) ? minDeg : 0,
    maxDeg: Number.isFinite(maxDeg) ? maxDeg : 0,
    undercutCount,
    belowThresholdCount,
    triangleCount: triCount,
  };
}

/**
 * Computes per-triangle inward ray-cast wall thickness using `triangleRay`'s
 * uniform grid (automatically uses `crates/cad-core` when loaded).
 */
export function computeThicknessHeatmap(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  scaleMaxMm?: number,
): ThicknessHeatmapResult {
  const triCount = Math.floor(indices.length / 3);
  const quantised = new Uint8Array(triCount);
  const thicknessMm = new Float32Array(triCount);

  if (triCount === 0) {
    return { quantised, thicknessMm, minMm: 0, maxMm: 0, scaleMaxMm: scaleMaxMm ?? 1, missCount: 0, triangleCount: 0 };
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const eps = Math.max(1e-4, diag * 1e-5);
  const posF32 = positions instanceof Float32Array ? positions : Float32Array.from(positions);
  const idxU32 = indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
  const grid = buildTriangleGrid(posF32, idxU32);

  let minMm = Infinity;
  let maxMm = -Infinity;
  let missCount = 0;

  try {
    for (let t = 0; t < triCount; t++) {
      const a = idxU32[t * 3] * 3;
      const b = idxU32[t * 3 + 1] * 3;
      const c = idxU32[t * 3 + 2] * 3;
      const ax = posF32[a], ay = posF32[a + 1], az = posF32[a + 2];
      const bx = posF32[b], by = posF32[b + 1], bz = posF32[b + 2];
      const cx = posF32[c], cy = posF32[c + 1], cz = posF32[c + 2];
      const ex = bx - ax, ey = by - ay, ez = bz - az;
      const fx = cx - ax, fy = cy - ay, fz = cz - az;
      let nx = ey * fz - ez * fy;
      let ny = ez * fx - ex * fz;
      let nz = ex * fy - ey * fx;
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 1e-12)) {
        thicknessMm[t] = NaN;
        missCount++;
        continue;
      }
      nx /= len; ny /= len; nz /= len;
      const ox = (ax + bx + cx) / 3 - nx * eps;
      const oy = (ay + by + cy) / 3 - ny * eps;
      const oz = (az + bz + cz) / 3 - nz * eps;
      const d = castRay(grid, [ox, oy, oz], [-nx, -ny, -nz]);
      if (d !== null && Number.isFinite(d) && d > 0) {
        thicknessMm[t] = d;
        if (d < minMm) minMm = d;
        if (d > maxMm) maxMm = d;
      } else {
        thicknessMm[t] = NaN;
        missCount++;
      }
    }
  } finally {
    disposeTriangleGrid(grid);
  }

  const effectiveScaleMax = scaleMaxMm && scaleMaxMm > 0 ? scaleMaxMm : (Number.isFinite(maxMm) && maxMm > 0 ? maxMm : 1);
  for (let t = 0; t < triCount; t++) {
    quantised[t] = quantise(thicknessMm[t], 0, effectiveScaleMax);
  }

  return {
    quantised,
    thicknessMm,
    minMm: Number.isFinite(minMm) ? minMm : 0,
    maxMm: Number.isFinite(maxMm) ? maxMm : 0,
    scaleMaxMm: effectiveScaleMax,
    missCount,
    triangleCount: triCount,
  };
}
