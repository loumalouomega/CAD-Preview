import { describe, it, expect } from "vitest";
import {
  HEATMAP_NO_DATA,
  computeDraftHeatmap,
  computeThicknessHeatmap,
  decodeHeatmapByte,
  heatmapRampRgb,
} from "./analysisHeatmap";

function makeBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const positions = new Float32Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 1, 5, 0, 5, 4, // -Y
    2, 3, 7, 2, 7, 6, // +Y
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5, // +X
  ]);
  return { positions, indices };
}

describe("analysisHeatmap", () => {
  it("classifies draft angles, undercuts, and encodes 1 byte/triangle", () => {
    const { positions, indices } = makeBox(0, 0, 0, 10, 20, 4);
    const res = computeDraftHeatmap(positions, indices, [0, 0, 1], 2);
    expect(res.triangleCount).toBe(12);
    expect(res.quantised.byteLength).toBe(12);
    expect(res.minDeg).toBeCloseTo(-90, 4);
    expect(res.maxDeg).toBeCloseTo(90, 4);
    expect(res.undercutCount).toBe(2); // -Z face (2 tris)
    expect(res.belowThresholdCount).toBe(10); // -Z plus 4 vertical walls (8 tris)
    expect(decodeHeatmapByte(res.quantised[0], -90, 90)).toBeCloseTo(-90, 1);
    expect(decodeHeatmapByte(res.quantised[2], -90, 90)).toBeCloseTo(90, 1);
    expect(decodeHeatmapByte(HEATMAP_NO_DATA, -90, 90)).toBeNull();
  });

  it("measures analytic wall thickness within 1% on a 10x20x4 box", () => {
    const { positions, indices } = makeBox(0, 0, 0, 10, 20, 4);
    const res = computeThicknessHeatmap(positions, indices);
    expect(res.missCount).toBe(0);
    expect(res.quantised.byteLength).toBe(12);
    expect(res.minMm).toBeCloseTo(4, 2);
    expect(res.maxMm).toBeCloseTo(20, 2);
    // +Z and -Z faces should measure ~4 mm
    expect(Math.abs(res.thicknessMm[0] - 4) / 4).toBeLessThan(0.01);
    expect(Math.abs(res.thicknessMm[2] - 4) / 4).toBeLessThan(0.01);
    // -X and +X faces should measure ~10 mm
    expect(Math.abs(res.thicknessMm[8] - 10) / 10).toBeLessThan(0.01);
  });

  it("clamps heatmapRampRgb cleanly", () => {
    expect(heatmapRampRgb(-1)).toEqual([0, 0, 220]);
    expect(heatmapRampRgb(2)).toEqual([245, 0, 0]);
    expect(heatmapRampRgb(0.5)).toEqual([0, 220, 0]);
  });
});
