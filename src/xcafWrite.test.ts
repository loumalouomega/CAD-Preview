import { describe, it, expect } from "vitest";
import { namesForSolids, parsePartColor, colorsForSolids } from "./xcafWrite";
import type { Part } from "./protocol";

function part(name: string, volumes: string[]): Part {
  return { name, color: "#ffffff", volumes, surfaces: [], lines: [], points: [] };
}

describe("namesForSolids", () => {
  it("returns undefined for every solid when there are no parts", () => {
    expect(namesForSolids(["solid-0", "solid-1"], [])).toEqual([undefined, undefined]);
  });

  it("names only the solids a part actually claims", () => {
    const parts = [part("Bracket", ["solid-0"]), part("Pin", ["solid-2"])];
    expect(namesForSolids(["solid-0", "solid-1", "solid-2"], parts)).toEqual(["Bracket", undefined, "Pin"]);
  });

  it("a part naming multiple solids names each of them", () => {
    const parts = [part("Frame", ["solid-0", "solid-1"])];
    expect(namesForSolids(["solid-0", "solid-1"], parts)).toEqual(["Frame", "Frame"]);
  });

  it("a solid claimed by two parts takes the first match", () => {
    const parts = [part("First", ["solid-0"]), part("Second", ["solid-0"])];
    expect(namesForSolids(["solid-0"], parts)).toEqual(["First"]);
  });

  it("preserves input order and length regardless of part order", () => {
    const parts = [part("Pin", ["solid-2"]), part("Bracket", ["solid-0"])];
    expect(namesForSolids(["solid-0", "solid-1", "solid-2"], parts)).toEqual(["Bracket", undefined, "Pin"]);
  });
});

describe("parsePartColor / colorsForSolids", () => {
  it("parses #rgb, #rrggbb and #rrggbbaa into normalized RGB; invalid values are undefined", () => {
    expect(parsePartColor("#f00")).toEqual([1, 0, 0]);
    expect(parsePartColor("  #ff8800 ")).toEqual([1, 0x88 / 255, 0]);
    expect(parsePartColor("#01020380")).toEqual([1 / 255, 2 / 255, 3 / 255]);
    expect(parsePartColor(undefined)).toBeUndefined();
    expect(parsePartColor("#12")).toBeUndefined();
    expect(parsePartColor("red")).toBeUndefined();
    expect(parsePartColor("#gggggg")).toBeUndefined();
  });

  it("maps each solid to the first claiming Part's colour, undefined otherwise", () => {
    const parts = [
      { ...part("First", ["solid-0"]), color: "#ff0000" },
      { ...part("Second", ["solid-0", "solid-1"]), color: "#00ff0080" },
      { ...part("Bad", ["solid-2"]), color: "not-a-color" },
    ];
    expect(colorsForSolids(["solid-0", "solid-1", "solid-2", "solid-3"], parts)).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      undefined,
      undefined,
    ]);
  });
});
