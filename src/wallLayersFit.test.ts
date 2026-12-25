import { describe, expect, it } from "vitest";
import { checkWallLayersFit } from "./wallLayersFit";

describe("checkWallLayersFit (roadmap 2.41)", () => {
  it("flags a 2 mm plate with 1.5 mm layers per side and accepts 0.8 mm per side", () => {
    // 2 large faces (area 100 each) at 2 mm thickness
    const thicknesses = [2, 2];
    const areas = [100, 100];

    const tooThick = checkWallLayersFit({ thicknesses, areas, totalLayerThickness: 1.5 });
    expect(tooThick.fits).toBe(false);
    expect(tooThick.tooThinCount).toBe(2);
    expect(tooThick.tooThinShare).toBe(1);
    expect(tooThick.tooThinIndices).toEqual([0, 1]);
    expect(tooThick.recommendedMaxTotalThickness).toBe(1);

    const ok = checkWallLayersFit({ thicknesses, areas, totalLayerThickness: 0.8 });
    expect(ok.fits).toBe(true);
    expect(ok.tooThinCount).toBe(0);
    expect(ok.tooThinShare).toBe(0);
    expect(ok.tooThinIndices).toEqual([]);
  });

  it("excludes near-zero sharp-edge triangles and reports how many were left out", () => {
    const thicknesses = [2, 2, 0.01, 0.005];
    const areas = [100, 100, 1, 1];
    const res = checkWallLayersFit({ thicknesses, areas, totalLayerThickness: 0.8 });
    expect(res.fits).toBe(true);
    expect(res.evaluatedCount).toBe(2);
    expect(res.skippedSharpEdgeCount).toBe(2);
    expect(res.minThickness).toBe(2);
  });

  it("weights tooThinShare by triangle area when areas are supplied", () => {
    const res = checkWallLayersFit({
      thicknesses: [1.0, 4.0],
      areas: [25, 75],
      totalLayerThickness: 0.8,
    });
    expect(res.tooThinCount).toBe(1);
    expect(res.tooThinShare).toBeCloseTo(0.25, 12);
    expect(res.recommendedMaxTotalThickness).toBe(0.5);
  });
});
