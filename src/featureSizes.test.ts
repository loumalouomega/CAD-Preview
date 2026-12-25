import { describe, expect, it } from "vitest";
import { sizeHistogram } from "./featureSizes";

const facts = (sizes: number[]) => sizes.map((size, i) => ({ id: `edge-${i}`, size }));

describe("sizeHistogram", () => {
  it("separates the three edge lengths of a 10 x 20 x 30 box", () => {
    const h = sizeHistogram(facts([10, 10, 10, 10, 20, 20, 20, 20, 30, 30, 30, 30]));
    expect(h.bins.map((b) => [b.count, b.min])).toEqual([[4, 10], [4, 20], [4, 30]]);
    expect(h.bins[0].from).toBeCloseTo(10, 9);
  });

  it("counts entities with no size beside the bins, and everything adds up", () => {
    const h = sizeHistogram(facts([0, NaN, 1e-3, 5]), 1);
    expect(h.unmeasured).toEqual(["edge-0", "edge-1"]);
    expect(h.bins.reduce((n, b) => n + b.count, 0) + h.unmeasured.length).toBe(h.total);
    expect(h.bins).toHaveLength(2);
    expect(() => sizeHistogram([], 0)).toThrow("binsPerDecade");
  });
});
