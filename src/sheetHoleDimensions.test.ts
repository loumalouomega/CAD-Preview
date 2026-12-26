import { describe, expect, it } from "vitest";
import { drawHoleDimensions, holeDimensionSpace, type HoleDimensionsInput } from "./sheetHoleDimensions";

/** A 100 x 40 plate with five holes in a row. */
const plate = (form: HoleDimensionsInput["form"], xs = [10, 30, 50, 70, 90]): HoleDimensionsInput => ({
  form,
  centres: xs.map((x) => [x, 20]),
  box: { minX: 0, maxX: 100, minY: 0, maxY: 40 },
});
const horizontal = (input: HoleDimensionsInput, scale = 1) =>
  // Values under the view (y = 40 is its bottom edge).
  drawHoleDimensions(input, (p) => [p[0] * scale, p[1] * scale], scale).texts.filter((t) => t.y > 40 * scale + 5).map((t) => t.text);

describe("hole dimensions", () => {
  it("chains values that add up to the overall length, which is marked as reference", () => {
    expect(horizontal(plate("chain"))).toEqual(["10", "20", "20", "20", "20", "10", "(100)"]);
  });

  it("gives baseline and coordinate values that agree with the chain", () => {
    expect(horizontal(plate("baseline"))).toEqual(["10", "30", "50", "70", "90", "100"]);
    expect(horizontal(plate("coordinate"))).toEqual(["0", "10", "30", "50", "70", "90", "100"]);
  });

  it("moves a value that cannot fit to another row", () => {
    const input = plate("chain", [10, 11, 50]);
    const texts = drawHoleDimensions(input, (p) => p, 1).texts;
    const narrow = texts.find((t) => t.text === "1")!;
    const wide = texts.find((t) => t.text === "39")!;
    expect(narrow.y).toBeGreaterThan(wide.y);
    expect(holeDimensionSpace(input, 1).bottom).toBeGreaterThan(holeDimensionSpace(plate("chain"), 1).bottom);
  });

  it("asks for no space without a hole inside the outline", () => {
    expect(holeDimensionSpace(plate("chain", []), 1)).toEqual({ left: 0, bottom: 0 });
  });
});
