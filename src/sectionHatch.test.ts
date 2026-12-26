import { describe, expect, it } from "vitest";
import {
  DEFAULT_HATCH_ANGLE_DEG,
  DEFAULT_HATCH_SPACING_MM,
  MIN_HATCH_SPACING_MM,
  hatchLoopsWithPattern,
  selectSectionHatchPattern,
} from "./sectionHatch";
import { hatchLoops } from "./drawingSection";
import type { Pt2 } from "./drawingSheet";

const square: Pt2[] = [
  [0, 0],
  [20, 0],
  [20, 20],
  [0, 20],
];

describe("sectionHatch (roadmap 2.21)", () => {
  it("keeps the default single-part hatch identical to 45° / 1.5 mm", () => {
    const pattern = selectSectionHatchPattern();
    expect(pattern.layers).toEqual([{ angleDeg: DEFAULT_HATCH_ANGLE_DEG, spacing: DEFAULT_HATCH_SPACING_MM }]);
    expect(pattern.widened).toBe(false);
    expect(hatchLoopsWithPattern([square], pattern)).toEqual(
      hatchLoops([square], { angleDeg: 45, spacing: 1.5 })
    );
  });

  it("gives a bolt, washer, and plate three distinguishable hatches", () => {
    const bolt = selectSectionHatchPattern({ partIndex: 0, material: "steel" });
    const washer = selectSectionHatchPattern({ partIndex: 1, material: "brass" });
    const plate = selectSectionHatchPattern({ partIndex: 2, material: "aluminum" });

    const sig = (p: typeof bolt) => JSON.stringify(p.layers);
    expect(new Set([sig(bolt), sig(washer), sig(plate)]).size).toBe(3);

    const segsBolt = hatchLoopsWithPattern([square], bolt);
    const segsWasher = hatchLoopsWithPattern([square], washer);
    expect(segsBolt.length).toBeGreaterThan(0);
    expect(segsWasher.length).toBeGreaterThan(segsBolt.length); // cross-hatch has 2 layers
  });

  it("falls back to the plain hatch for an unknown material", () => {
    const unknown = selectSectionHatchPattern({ material: "unobtainium-9000" });
    expect(unknown.name).toBe("default");
    expect(unknown.layers).toEqual([{ angleDeg: 45, spacing: 1.5 }]);
  });

  it("widens a pattern that is too dense for the paper scale and reports it", () => {
    const dense = selectSectionHatchPattern({ material: "steel", minSpacing: 2.0 });
    expect(dense.widened).toBe(true);
    expect(dense.requestedSpacing).toBe(1.5);
    expect(dense.layers[0].spacing).toBe(2.0);
    expect(MIN_HATCH_SPACING_MM).toBe(0.75);
  });

  it("never repeats a hatch over sixteen Parts of one material", () => {
    for (const material of [undefined, "steel", "brass", "wood", "nylon", "concrete"]) {
      const seen = new Set(
        Array.from({ length: 16 }, (_, partIndex) => {
          const p = selectSectionHatchPattern({ partIndex, material });
          // A line pattern repeats every half turn, and the order of its layers does not matter.
          return p.layers.map((l) => `${((l.angleDeg % 180) + 180) % 180}/${l.spacing.toFixed(2)}`).sort().join("+");
        })
      );
      expect(seen.size, material ?? "unknown").toBe(16);
    }
  });
});
