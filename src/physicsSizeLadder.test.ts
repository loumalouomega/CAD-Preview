import { describe, it, expect } from "vitest";
import {
  PHYSICS_SIZE_LEVELS,
  acousticSizeForFrequency,
  curvatureElementsForFactor,
  curvatureFactorForElements,
  flowHalvedSize,
  isPhysicsSizeLevel,
  narrowRegionElementSize,
  parseRecommendedSize,
  physicsSizeForMaxExtent,
  physicsSizeLevelSpec,
  recommendedSizeFromHandoffJson,
  recommendedSizeInMm,
} from "./physicsSizeLadder";

describe("physics size ladder", () => {
  it("has nine monotonic coarse-to-fine levels with normal = maxExtent / 20", () => {
    expect(PHYSICS_SIZE_LEVELS).toHaveLength(9);
    expect(PHYSICS_SIZE_LEVELS.map((l) => l.level)).toEqual([
      "extremely-coarse", "extra-coarse", "coarser", "coarse", "normal", "fine", "finer", "extra-fine", "extremely-fine",
    ]);
    const fractions = PHYSICS_SIZE_LEVELS.map((l) => l.fraction);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeLessThan(fractions[i - 1]);
    expect(physicsSizeForMaxExtent(100, "normal")).toBeCloseTo(5, 12); // KKSS cantilever tutorial's hand-picked Size max
    expect(physicsSizeForMaxExtent(100, "coarse")).toBeCloseTo(5 * 1.5, 12);
    expect(physicsSizeForMaxExtent(100, "fine")).toBeCloseTo(5 / 1.5, 12);
    expect(physicsSizeLevelSpec("normal").label).toBe("Normal");
    expect(isPhysicsSizeLevel("normal")).toBe(true);
    expect(isPhysicsSizeLevel("ultra")).toBe(false);
  });

  it("halves sizes for flow cases", () => {
    expect(physicsSizeForMaxExtent(100, "normal", { flow: true })).toBeCloseTo(2.5, 12);
    expect(flowHalvedSize(5)).toBe(2.5);
  });

  it("computes the acoustic rule c / (5 f_max)", () => {
    expect(acousticSizeForFrequency(340, 1000)).toBeCloseTo(0.068, 12);
    expect(acousticSizeForFrequency(1500, 100, 3)).toBeCloseTo(5, 12);
    expect(() => acousticSizeForFrequency(0, 1000)).toThrow(/waveSpeed/);
    expect(() => acousticSizeForFrequency(340, 0)).toThrow(/maxFrequency/);
  });

  it("converts between curvature factor and Gmsh elements-per-2π", () => {
    expect(curvatureElementsForFactor(0.3)).toBe(21);
    expect(curvatureFactorForElements(2 * Math.PI / 0.3)).toBeCloseTo(0.3, 12);
    expect(() => curvatureElementsForFactor(0)).toThrow(/curvature factor/);
    expect(() => curvatureElementsForFactor(1.5)).toThrow(/curvature factor/);
    expect(curvatureElementsForFactor(1)).toBe(7);
  });

  it("computes narrow-region size as gap / cells", () => {
    expect(narrowRegionElementSize(1.2, 3)).toBeCloseTo(0.4, 12);
    expect(() => narrowRegionElementSize(-1, 3)).toThrow(/gapWidth/);
    expect(() => narrowRegionElementSize(1, 0)).toThrow(/cellsAcross/);
  });

  it("parses the embedder's recommended size from either handoff spelling", () => {
    expect(parseRecommendedSize({ recommendedElementSize: 0.068, recommendedSizeRule: "wall-y-plus" })).toEqual({
      value: 0.068,
      rule: "wall-y-plus",
    });
    expect(parseRecommendedSize({ recommendedSize: { value: 2, rule: "wavelength", source: "case" } })).toEqual({
      value: 2,
      rule: "wavelength",
      source: "case",
    });
    expect(parseRecommendedSize({ recommendedElementSize: -1, recommendedSizeRule: "x" })).toBeUndefined();
    expect(parseRecommendedSize({ recommendedElementSize: 1 })).toEqual({ value: 1, rule: "unknown" });
    expect(recommendedSizeFromHandoffJson('{"recommendedElementSize": 3, "recommendedSizeRule": "ladder"}')).toEqual({ value: 3, rule: "ladder" });
    expect(recommendedSizeFromHandoffJson("nope")).toBeUndefined();
  });

  it("reads manifest unit metadata and converts the recommended size to native mm", () => {
    // Export unit metres: scaleFactor 0.001 (mm -> m), so a 0.005 m recommendation is 5 mm.
    const metres = parseRecommendedSize({
      recommendedElementSize: 0.005,
      recommendedSizeRule: "wall-y-plus",
      unit: { unit: "m", scaleFactor: 0.001 },
    });
    expect(metres).toEqual({ value: 0.005, rule: "wall-y-plus", unit: "m", scaleFactor: 0.001 });
    expect(recommendedSizeInMm(metres!)).toBeCloseTo(5, 12);
    // No unit block: raw number is taken as native mm.
    const bare = parseRecommendedSize({ recommendedElementSize: 2.5, recommendedSizeRule: "ladder" });
    expect(recommendedSizeInMm(bare!)).toBe(2.5);
    // Nested spelling inherits the manifest's unit block too.
    const nested = parseRecommendedSize({
      recommendedSize: { value: 1.5, rule: "wavelength", source: "case" },
      unit: { unit: "in", scaleFactor: 1 / 25.4 },
    });
    expect(nested).toMatchObject({ value: 1.5, rule: "wavelength", source: "case", unit: "in", scaleFactor: 1 / 25.4 });
    expect(recommendedSizeInMm(nested!)).toBeCloseTo(38.1, 10);
    // Invalid unit metadata is ignored rather than poisoning the recommendation.
    expect(parseRecommendedSize({
      recommendedElementSize: 3,
      recommendedSizeRule: "ladder",
      unit: { unit: " ", scaleFactor: 0 },
    })).toEqual({ value: 3, rule: "ladder" });
    expect(recommendedSizeFromHandoffJson(JSON.stringify({
      recommendedElementSize: 0.01,
      recommendedSizeRule: "wall-y-plus",
      unit: { unit: "m", scaleFactor: 0.001 },
    }))).toMatchObject({ value: 0.01, unit: "m", scaleFactor: 0.001 });
  });
});
