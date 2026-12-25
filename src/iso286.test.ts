import { describe, expect, it } from "vitest";
import { evaluateIso286FitPair, lookupIso286Limit, parseIso286Fit } from "./iso286";
import { annotatedLabelText, evaluateToleranceBand, formatToleranceBand } from "./toleranceBand";

describe("ISO 286-2 limits (roadmap 2.4)", () => {
  it("matches published Ø20 H7/g6 hole, shaft, and clearance exactly", () => {
    const pair = evaluateIso286FitPair(20, "H7", "g6");
    expect(pair.hole.upper).toBe(0.021);
    expect(pair.hole.lower).toBe(0);
    expect(pair.shaft.upper).toBe(-0.007);
    expect(pair.shaft.lower).toBe(-0.020);
    expect(pair.minClearance).toBe(0.007);
    expect(pair.maxClearance).toBe(0.041);
    expect(pair.fitKind).toBe("clearance");
  });

  it("handles transition and interference pairings", () => {
    const trans = evaluateIso286FitPair(20, "H7", "k6");
    expect(trans.minClearance).toBe(-0.015);
    expect(trans.maxClearance).toBe(0.019);
    expect(trans.fitKind).toBe("transition");

    const press = evaluateIso286FitPair(20, "H7", "p6");
    expect(press.minClearance).toBe(-0.035);
    expect(press.maxClearance).toBe(-0.001);
    expect(press.fitKind).toBe("interference");
  });

  it("respects exact (min, max] step boundaries at both ends of size ranges", () => {
    // 18 belongs to (10, 18]; 18.001 belongs to (18, 30]
    expect(lookupIso286Limit(18, "H7").upper).toBe(0.018);
    expect(lookupIso286Limit(18, "H7").range).toEqual([10, 18]);
    expect(lookupIso286Limit(18.001, "H7").upper).toBe(0.021);
    expect(lookupIso286Limit(18.001, "H7").range).toEqual([18, 30]);
    expect(lookupIso286Limit(500, "H7").upper).toBe(0.063);
  });

  it("refuses unknown classes, wrong case, and out-of-range sizes by name", () => {
    expect(() => lookupIso286Limit(20, "Z99")).toThrow(/Z99/);
    expect(() => lookupIso286Limit(0, "H7")).toThrow(/outside the ISO 286 table range/);
    expect(() => lookupIso286Limit(500.1, "H7")).toThrow(/outside the ISO 286 table range/);
    expect(() => evaluateIso286FitPair(20, "g6", "H7")).toThrow(/hole class/);
    expect(() => evaluateIso286FitPair(20, "H7", "H7")).toThrow(/shaft class/);
  });

  it("parses single classes and hole/shaft pairings", () => {
    expect(parseIso286Fit("H7")).toEqual({ single: "H7" });
    expect(parseIso286Fit("H7/g6")).toEqual({ holeClass: "H7", shaftClass: "g6" });
    expect(() => parseIso286Fit("H7/g6/x")).toThrow(/Invalid ISO 286/);
  });

  it("integrates signed limits with evaluateToleranceBand, formatToleranceBand, and annotatedLabelText", () => {
    const g6 = lookupIso286Limit(20, "g6");
    const band = { nominal: 20, plus: g6.upper, minus: -g6.lower, fit: g6.fit };
    expect(evaluateToleranceBand(19.99, band)?.withinTolerance).toBe(true);
    expect(evaluateToleranceBand(20, band)?.withinTolerance).toBe(false);
    expect(evaluateToleranceBand(19.975, band)?.withinTolerance).toBe(false);
    expect(formatToleranceBand(band)).toBe("−0.007/−0.02");
    expect(annotatedLabelText("19.99 mm", { ...band, measured: 19.99 })).toBe("19.99 mm [20 g6 −0.007/−0.02]");

    const h7 = lookupIso286Limit(20, "H7");
    const h7Band = { nominal: 20, plus: h7.upper, minus: -h7.lower, fit: h7.fit };
    expect(formatToleranceBand(h7Band)).toBe("+0.021/0");
    expect(annotatedLabelText("20.01 mm", { ...h7Band, measured: 20.01 })).toBe("20.01 mm [20 H7 +0.021/0]");

    const p6 = lookupIso286Limit(20, "p6");
    const p6Band = { nominal: 20, plus: p6.upper, minus: -p6.lower, fit: p6.fit };
    expect(formatToleranceBand(p6Band)).toBe("+0.035/+0.022");
    expect(evaluateToleranceBand(20.03, p6Band)?.withinTolerance).toBe(true);
    expect(evaluateToleranceBand(20.01, p6Band)?.withinTolerance).toBe(false);
  });
});
