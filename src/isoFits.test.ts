import { describe, expect, it } from "vitest";
import { HOLE_CLASSES, SHAFT_CLASSES, isoFitLimits, isoFitPair } from "./isoFits";

const um = (nominal: number, fit: string) => {
  const { upper, lower } = isoFitLimits(nominal, fit);
  return [Math.round(upper * 10000) / 10, Math.round(lower * 10000) / 10];
};

describe("isoFits", () => {
  it("matches Ø20 H7/g6", () => {
    expect(um(20, "H7")).toEqual([21, 0]);
    expect(um(20, "g6")).toEqual([-7, -20]);
    const pair = isoFitPair(20, "H7", "g6");
    expect([pair.clearanceMin, pair.clearanceMax, pair.type]).toEqual([0.007, 0.041, "clearance"]);
  });

  it("matches published limits across ranges and positions", () => {
    expect(um(3, "H7")).toEqual([10, 0]);
    expect(um(500, "H7")).toEqual([63, 0]);
    expect(um(3.001, "H7")).toEqual([12, 0]);
    expect(um(25, "f7")).toEqual([-20, -41]);
    expect(um(100, "d9")).toEqual([-120, -207]);
    expect(um(45, "c11")).toEqual([-130, -290]);
    expect(um(45, "E9")).toEqual([112, 50]);
    expect(um(20, "D10")).toEqual([149, 65]);
    expect(um(20, "js6")).toEqual([6.5, -6.5]);
    expect(um(20, "JS7")).toEqual([10.5, -10.5]);
    expect(um(20, "k6")).toEqual([15, 2]);
    expect(um(20, "m6")).toEqual([21, 8]);
    expect(um(20, "n6")).toEqual([28, 15]);
    expect(um(20, "p6")).toEqual([35, 22]);
    expect(um(60, "r6")).toEqual([60, 41]);
    expect(um(70, "r6")).toEqual([62, 43]);
    expect(um(130, "s6")).toEqual([117, 92]);
    expect(um(500, "s6")).toEqual([292, 252]);
    expect(um(2, "h6")).toEqual([0, -6]);
  });

  it("names the pairing type", () => {
    expect(isoFitPair(20, "H7", "k6").type).toBe("transition");
    expect(isoFitPair(20, "H7", "s6").type).toBe("interference");
    expect(isoFitPair(20, "H7", "h6").type).toBe("clearance");
  });

  it("orders every class at every range end", () => {
    for (const fit of [...HOLE_CLASSES, ...SHAFT_CLASSES]) {
      for (const size of [0.5, 3, 3.5, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500]) {
        const { upper, lower } = isoFitLimits(size, fit);
        expect(upper).toBeGreaterThan(lower);
      }
    }
  });

  it("refuses unknown classes and sizes by name", () => {
    expect(() => isoFitLimits(20, "H5")).toThrow('"H5"');
    expect(() => isoFitLimits(20, "h8")).toThrow('"h8"');
    expect(() => isoFitLimits(0, "H7")).toThrow("not 0");
    expect(() => isoFitLimits(501, "H7")).toThrow("not 501");
    expect(() => isoFitPair(20, "g6", "H7")).toThrow("pairing");
  });
});
