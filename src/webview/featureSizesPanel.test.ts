import { describe, expect, it } from "vitest";
import { DEFAULT_BINS_PER_DECADE, sizeHistogram } from "../featureSizes";
import { binIndex, fullAxis } from "./featureSizesPanel";

describe("fullAxis", () => {
  it("keeps empty bins so that the axis stays logarithmic", () => {
    const { bins } = sizeHistogram([{ id: "a", size: 1 }, { id: "b", size: 10 }, { id: "c", size: 10 }], DEFAULT_BINS_PER_DECADE);
    const axis = fullAxis(bins);
    expect(axis).toHaveLength(binIndex(10) - binIndex(1) + 1);
    expect(axis[0]?.ids).toEqual(["a"]);
    expect(axis[axis.length - 1]?.ids).toEqual(["b", "c"]);
    expect(axis.slice(1, -1).every((b) => b === null)).toBe(true);
    expect(fullAxis([])).toEqual([]);
  });
});
