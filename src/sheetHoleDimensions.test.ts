import { describe, expect, it } from "vitest";
import { drawHoleDimensions, holeDimensionPlanner, holeDimensionSpace, holeRow, type HoleDimensionSpec, type HoleDimensionsInput } from "./sheetHoleDimensions";

/** A 100 x 40 plate with five holes in a row. */
const plate = (form: HoleDimensionsInput["form"], xs = [10, 30, 50, 70, 90]): HoleDimensionsInput => ({
  form,
  centres: xs.map((x) => [x, 20]),
  box: { minX: 0, maxX: 100, minY: 0, maxY: 40 },
});
const horizontal = (input: HoleDimensionsInput, scale = 1) =>
  // Values under the view (y = 40 is its bottom edge).
  drawHoleDimensions([input], (p) => [p[0] * scale, p[1] * scale], scale).texts.filter((t) => t.y > 40 * scale + 5).map((t) => t.text);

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
    const texts = drawHoleDimensions([input], (p) => p, 1).texts;
    const narrow = texts.find((t) => t.text === "1")!;
    const wide = texts.find((t) => t.text === "39")!;
    expect(narrow.y).toBeGreaterThan(wide.y);
    expect(holeDimensionSpace([input], 1).bottom).toBeGreaterThan(holeDimensionSpace([plate("chain")], 1).bottom);
  });

  it("asks for no space without a hole inside the outline", () => {
    expect(holeDimensionSpace([plate("chain", [])], 1)).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
  });
});

/** Three holes 50 apart along a 3-4-5 triangle, in a 200 x 120 plate (y grows downwards). */
const angled = (over: Partial<HoleDimensionsInput> = {}): HoleDimensionsInput => ({
  form: "chain",
  centres: [[120, 40], [40, 100], [80, 70]],
  box: { minX: 0, maxX: 200, minY: 0, maxY: 120 },
  along: "row",
  ...over,
});
const textsOf = (...inputs: HoleDimensionsInput[]) => drawHoleDimensions(inputs, (p) => p, 1).texts.map((t) => t.text);

describe("a chosen origin and direction", () => {
  it("reads from any corner of the view", () => {
    expect(horizontal({ ...plate("coordinate"), origin: "bottom-right" })).toEqual(["100", "90", "70", "50", "30", "10", "0"]);
    expect(horizontal({ ...plate("baseline"), origin: "top-right" })).toEqual(["100", "90", "70", "50", "30", "10"]);
    expect(textsOf({ ...plate("coordinate", [50]), centres: [[50, 10]], origin: "top-left", along: "vertical" })).toEqual(["40", "10", "0"]);
  });

  it("reads from a hole, with a sign only where holes lie on both sides", () => {
    expect(textsOf({ ...plate("coordinate"), origin: [50, 20], along: "horizontal" })).toEqual(["-40", "-20", "0", "20", "40"]);
    expect(textsOf({ ...plate("baseline"), origin: [50, 20], along: "horizontal" })).toEqual(["40", "20", "20", "40"]);
    expect(textsOf({ ...plate("coordinate"), origin: [90, 20], along: "horizontal" })).toEqual(["80", "60", "40", "20", "0"]);
  });

  it("dimensions a row along itself", () => {
    expect(holeRow(angled().centres)).toEqual({ from: [40, 100], u: [0.8, -0.6], length: 100 });
    expect(textsOf(angled())).toEqual(["50", "50", "(100)"]);
    expect(textsOf(angled({ form: "coordinate" }))).toEqual(["0", "50", "100"]);
    expect(textsOf(angled({ form: "baseline", origin: [120, 40] }))).toEqual(["100", "50"]);
    expect(holeRow([[0, 0], [50, 1], [100, 0]])).toBeNull();
    expect(holeRow([[5, 5]])).toBeNull();
  });

  it("dimensions one hole from a point along the line between them", () => {
    expect(textsOf(angled({ centres: [[40, 30]], origin: [0, 0] }))).toEqual(["50"]);
  });

  it("writes a row beside its holes, on the side with room", () => {
    const beside = (input: HoleDimensionsInput): number[] =>
      drawHoleDimensions([input], (p) => p, 1).texts.map((t) => (t.x - 40) * -0.6 + (t.y - 100) * -0.8);
    expect(beside(angled()).every((d) => d > 5 && d < 30)).toBe(true);
    // A line along the near side sends the values to the other one.
    const wall = Array.from({ length: 9 }, (_, i): [[number, number], [number, number]] => [[40 - 0.6 * (8 + i), 100 - 0.8 * (8 + i)], [120 - 0.6 * (8 + i), 40 - 0.8 * (8 + i)]]);
    expect(beside(angled({ clear: { segments: wall, labels: [] } })).every((d) => d < -5 && d > -30)).toBe(true);
  });

  it("keeps two sets on one row apart and asks for all the room they take", () => {
    const sets = [angled(), angled({ form: "baseline" }), angled({ form: "coordinate" })];
    const { lines, texts } = drawHoleDimensions(sets, (p) => p, 1);
    for (const a of texts) for (const b of texts) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(2.5);
    const space = holeDimensionSpace(sets, 1);
    for (const [x, y] of [...lines.flat(), ...texts.map((t): [number, number] => [t.x, t.y])]) {
      expect(x).toBeGreaterThanOrEqual(-space.left - 1e-9);
      expect(x).toBeLessThanOrEqual(200 + space.right + 1e-9);
      expect(y).toBeGreaterThanOrEqual(-space.top - 1e-9);
      expect(y).toBeLessThanOrEqual(120 + space.bottom + 1e-9);
    }
  });

  it("stacks sets on one side outwards", () => {
    const one = holeDimensionSpace([plate("chain")], 1);
    const two = holeDimensionSpace([plate("chain"), plate("coordinate")], 1);
    expect(two.bottom).toBeGreaterThan(one.bottom);
    const rows = drawHoleDimensions([plate("chain"), plate("coordinate")], (p) => p, 1).texts.filter((t) => t.y > 45);
    expect(Math.max(...rows.slice(0, 7).map((t) => t.y))).toBeLessThan(Math.min(...rows.slice(7).map((t) => t.y)));
  });
});

describe("choosing holes", () => {
  const holes = [[10, 10], [30, 10], [60, 50]].map(([x, y], i) => ({ centre: [x, y, 0] as const, axis: [0, 0, 1] as const, faceIds: [`face-${i + 4}`] }));
  const front = { name: "front", forward: [0, 0, 1] as const, project: (p: readonly [number, number, number]): [number, number] => [p[0], -p[1]] };
  const top = { name: "top", forward: [0, 1, 0] as const, project: (p: readonly [number, number, number]): [number, number] => [p[0], -p[2]] };
  const outline: Array<[[number, number], [number, number]]> = [[[0, 0], [100, -80]]];
  const plan = (...specs: HoleDimensionSpec[]) => {
    const planner = holeDimensionPlanner(specs, holes);
    return { front: planner.forView(front, outline), top: planner.forView(top, outline), warnings: planner.warnings() };
  };

  it("takes every hole seen end-on by default, and only the named ones otherwise", () => {
    const all = plan({ form: "chain" });
    expect(all.front[0].centres).toHaveLength(3);
    expect(all.top).toEqual([]);
    expect(all.warnings).toEqual([]);
    expect(plan({ form: "chain", holes: ["face-4", "face-6"], from: "face-6" }).front[0]).toMatchObject({ centres: [[10, -10], [60, -50]], origin: [60, -50] });
  });

  it("names a face that is no hole, a row that is not straight and a set nothing is drawn for", () => {
    expect(plan({ form: "chain", holes: ["face-1", "face-4"] }).warnings).toEqual(["The hole dimensions: face-1 is not a face of a hole."]);
    expect(plan({ form: "chain", along: "row" }).warnings[0]).toMatch(/the 3 holes seen in view "front" do not lie on one line/);
    expect(plan({ form: "chain" }, { form: "chain", view: "top" }).warnings).toEqual(['holeDimensions[1] is not drawn: no uncut view "top" looks down a hole.']);
  });
});
