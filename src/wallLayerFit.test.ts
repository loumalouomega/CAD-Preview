import { describe, expect, it } from "vitest";
import { refineSoup, sharpEdges, wallLayerFit } from "./wallLayerFit";

/** A closed box as a triangle soup, wound outward. */
function box(x: number, y: number, z: number): number[] {
  const p = (i: number) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap(p));
}

describe("wall layer fit", () => {
  it("splits long edges without changing the area", () => {
    const fine = refineSoup(box(20, 10, 2), 2, 100_000);
    expect(fine.length).toBeGreaterThan(12 * 9);
    const thickness = new Array(fine.length / 9).fill(100);
    expect(wallLayerFit(fine, thickness, [], 1).measuredArea).toBeCloseTo(520, 6);
    expect(refineSoup(box(20, 10, 2), 0.01, 50).length / 9).toBeLessThanOrEqual(50);
  });

  it("a box has no sharp edge; a thin wedge has one and its surroundings are left out", () => {
    expect(sharpEdges(box(1, 1, 1))).toEqual([]);
    // Two faces meeting at about 11 degrees along the y axis.
    const wedge = [
      0, 0, 0, 10, 0, 0, 10, 5, 0, 0, 0, 0, 10, 5, 0, 0, 5, 0,
      0, 0, 0, 0, 5, 0, 10, 5, 2, 0, 0, 0, 10, 5, 2, 10, 0, 2,
    ];
    const bottom = [wedge.slice(0, 9), wedge.slice(9, 18)].flatMap((t) => [...t.slice(0, 3), ...t.slice(6, 9), ...t.slice(3, 6)]);
    const soup = [...bottom, ...wedge.slice(18)];
    const sharp = sharpEdges(soup);
    expect(sharp.length).toBeGreaterThan(0);
    const fine = refineSoup(soup, 0.5, 100_000);
    const fit = wallLayerFit(fine, new Array(fine.length / 9).fill(10), sharp, 1);
    expect(fit.excludedNearSharpEdges).toBeGreaterThan(0);
  });

  it("weighs by area and reports the height that fits", () => {
    const soup = box(20, 10, 2);
    const thickness = [2, 2, 2, 2, 10, 10, 10, 10, 20, 20, 20, Number.NaN];
    const fit = wallLayerFit(soup, thickness, [], 1.5);
    expect(fit.tooThinArea).toBeCloseTo(400, 6);
    expect(fit.unmeasured).toBe(1);
    expect(fit.fittingTotalHeight).toBe(1);
    expect(wallLayerFit(soup, thickness, [], 0.8).tooThinShare).toBe(0);
  });
});
