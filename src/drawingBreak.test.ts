import { describe, expect, it } from "vitest";
import { breakView, featuresInBreak, type BreakSpec } from "./drawingBreak";
import type { Pt2, Segment2 } from "./drawingSection";
import { holeDimensionPlanner, drawHoleDimensions } from "./sheetHoleDimensions";
import { viewBasis, type Vec3 } from "./svgSilhouette";

/** A 6000 x 200 beam along x, seen from above (y up on the sheet). */
const TOP = { name: "top", right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3 };
const RECT: Pt2[] = [[0, 0], [6000, 0], [6000, -200], [0, -200]];
const OUTLINE = RECT.map((p, i): Segment2 => [p, RECT[(i + 1) % 4]]);
const middle: BreakSpec = { axis: "x", from: 500, to: 5500 };
const width = (lines: readonly Segment2[]) => Math.max(...lines.flat().map((p) => p[0])) - Math.min(...lines.flat().map((p) => p[0]));

describe("breakView", () => {
  it("leaves out the stretch and closes up to the gap", () => {
    const by = breakView([middle], TOP, OUTLINE, 40)!;
    const drawn = by.segments(OUTLINE);
    expect(width(drawn)).toBe(1040);
    // Both long edges in two pieces, and the two ends.
    expect(drawn).toHaveLength(6);
    expect(by.place([250, -10])).toEqual([250, -10]);
    expect(by.place([5900, -10])).toEqual([940, -10]);
    expect(by.trueAt([940, -10])).toEqual([5900, -10]);
    expect([by.shows([500, 0]), by.shows([3000, 0]), by.shows([5500, 0])]).toEqual([true, false, true]);
    // What lies in the break goes to its nearer side.
    expect(by.place([600, 0])[0]).toBe(500);
    expect(by.place([5400, 0])[0]).toBe(540);
  });

  it("draws one line on each side of the gap, across the part", () => {
    const { lines } = breakView([middle], TOP, OUTLINE, 40)!;
    const ys = lines.flat().map((p) => p[1]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([-220, 20]);
    expect(lines[0][0][0]).toBe(500);
    expect(lines[lines.length - 1][1][0]).toBe(540);
  });

  it("takes several breaks, along either direction of the view", () => {
    const by = breakView([{ axis: "x", from: 3300, to: 5500 }, { axis: "x", from: 500, to: 2700 }], TOP, OUTLINE, 40)!;
    expect(width(by.segments(OUTLINE))).toBe(1600 + 80);
    expect(by.applied).toHaveLength(2);
    expect(by.place([3000, 0])).toEqual([840, 0]);
    const upright = breakView([{ axis: "x", from: 500, to: 5500 }], { name: "turned", right: [0, 1, 0], up: [1, 0, 0] }, OUTLINE.map(([a, b]): Segment2 => [[-a[1], -a[0]], [-b[1], -b[0]]]), 40)!;
    expect(upright.place([0, -6000])).toEqual([0, -6000]);
    expect(upright.place([0, 0])).toEqual([0, -4960]);
  });

  it("moves a model point within the view plane only", () => {
    const by = breakView([middle], TOP, OUTLINE, 40)!;
    expect(by.placeModel([6000, 100, 77])).toEqual([1040, 100, 77]);
  });

  it("cuts a hatched loop into the parts that stay", () => {
    const loops = breakView([middle], TOP, OUTLINE, 40)!.loops([RECT]);
    expect(loops).toHaveLength(2);
    expect(Math.max(...loops[1].map((p) => p[0]))).toBe(1040);
  });

  it("is of no concern to a view that does not show the axis or the stretch", () => {
    expect(breakView([middle], { name: "right", right: [0, 1, 0], up: [0, 0, 1] }, OUTLINE, 40)).toBeUndefined();
    const iso = viewBasis([-1, -1, -1]);
    expect(breakView([middle], { name: "iso", ...iso }, OUTLINE, 40)).toBeUndefined();
    expect(breakView([{ axis: "x", from: 7000, to: 8000 }], TOP, OUTLINE, 40)).toBeUndefined();
  });

  it("refuses breaks that overlap, cut off an end or leave nothing", () => {
    const attempt = (...breaks: BreakSpec[]) => () => breakView(breaks, TOP, OUTLINE, 40);
    expect(attempt(middle, { axis: "x", from: 5400, to: 5600 })).toThrow('Breaks x 500 to 5500 and x 5400 to 5600 overlap in view "top".');
    expect(attempt({ axis: "x", from: 500, to: 6000 })).toThrow(/reaches past the end of view "top"/);
    expect(attempt({ axis: "x", from: -1, to: 6001 })).toThrow(/would leave nothing of view "top"/);
  });
});

describe("dimensions across a break", () => {
  const hole = (x: number, id: string, y = 100) => ({ centre: [x, y, 50] as Vec3, axis: [0, 0, 1] as Vec3, faceIds: [id] });
  const HOLES = [hole(100, "face-7"), hole(300, "face-8"), hole(3000, "face-9"), hole(5900, "face-10")];
  const by = breakView([middle], TOP, OUTLINE, 40)!;
  const draw = (spec: Parameters<typeof holeDimensionPlanner>[0][number], holes = HOLES) => {
    const planner = holeDimensionPlanner([spec], holes);
    const inputs = planner.forView({ name: "top", forward: [0, 0, -1], project: (p) => [p[0], -p[1]], broken: by }, by.segments(OUTLINE));
    return { drawing: drawHoleDimensions(inputs, (p) => p, 1), warnings: planner.warnings() };
  };
  const texts = (...args: Parameters<typeof draw>) => draw(...args).drawing.texts.map((t) => t.text);

  it("prints true lengths at the shortened places", () => {
    expect(texts({ form: "baseline", along: "horizontal" })).toEqual(["100", "300", "5900", "6000"]);
    expect(texts({ form: "chain", along: "horizontal" })).toEqual(["100", "200", "5600", "100", "(6000)"]);
    expect(texts({ form: "coordinate", along: "horizontal", from: "bottom-right" })).toEqual(["6000", "5900", "5700", "100", "0"]);
    expect(texts({ form: "chain", along: "row" })).toEqual(["200", "5600", "(5800)"]);
    const { drawing } = draw({ form: "baseline", along: "horizontal" });
    expect(Math.max(...drawing.lines.flat().map((p) => p[0]))).toBeLessThanOrEqual(1040 + 3);
  });

  it("says why nothing is drawn when the holes or the origin are left out", () => {
    expect(draw({ form: "chain", holes: ["face-9"] })).toMatchObject({ drawing: { texts: [] }, warnings: [expect.stringMatching(/every hole lies in a break of view "top"/)] });
    expect(draw({ form: "chain", from: "face-9" })).toMatchObject({ drawing: { texts: [] }, warnings: [expect.stringMatching(/the origin lies in a break/)] });
    const slanted = [hole(100, "face-7", 20), hole(5900, "face-10", 180)];
    expect(draw({ form: "chain", along: "row" }, slanted)).toMatchObject({ drawing: { texts: [] }, warnings: [expect.stringMatching(/crosses a break of view "top" at an angle/)] });
  });
});

describe("featuresInBreak", () => {
  const across = { centre: [3000, 100, 50] as Vec3, axis: [0, 0, 1] as Vec3, radius: 20, depth: 100, faceIds: ["face-6"] };
  const bore = { centre: [3000, 100, 50] as Vec3, axis: [1, 0, 0] as Vec3, radius: 20, depth: 6000, faceIds: ["face-4"] };
  const line = (id: string, ...points: number[]) => ({ id, positions: points });

  it("names a hole that is cut or left out, but not one along the break", () => {
    expect(featuresInBreak(middle, [across, bore], [])).toEqual(["hole Ø40 (face-6)"]);
    expect(featuresInBreak({ axis: "x", from: 2985, to: 5500 }, [across], [])).toEqual(["hole Ø40 (face-6)"]);
    expect(featuresInBreak({ axis: "x", from: 3020, to: 5500 }, [across], [])).toEqual([]);
    // A bore that ends inside the break does change there.
    expect(featuresInBreak(middle, [{ ...bore, centre: [1000, 100, 50], depth: 2000 }], [])).toEqual(["hole Ø40 (face-4)"]);
  });

  it("names edges that change across the break, apart from those of a named hole", () => {
    const edges = [
      line("edge-0", 0, 0, 0, 6000, 0, 0),
      line("edge-1", 2000, 0, 0, 2000, 200, 0),
      line("edge-2", 3020, 100, 0, 3000, 120, 0, 2980, 100, 0),
      line("edge-3", 500, 0, 0, 500, 200, 0),
      line("edge-4", 0, 0, 0, 6000, 200, 0),
    ];
    expect(featuresInBreak(middle, [across], edges)).toEqual(["hole Ø40 (face-6)", "edge-1", "edge-4"]);
  });
});
