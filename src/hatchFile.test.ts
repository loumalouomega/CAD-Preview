import { describe, expect, it } from "vitest";
import { chooseHatches, parsePatFile } from "./hatchFile";
import { hatchLoops } from "./drawingSection";
import { hatchLoopsFromFile, turnedHatch, type HatchPattern } from "./sectionHatch";
import type { Pt2 } from "./drawingSheet";

const FILE = `; sample
*PLAIN, lines at 45 degrees
45, 0,0, 0,3
*BRICK,Running bond
0, 0,0, 0,4
90, 0,0, 4,4, 4,-4
*DOTS
0, 0,0, 1,2, 0,-2
*BROKEN, a word for a number
45, 0,0, x,3
*FLAT
0, 0,0, 1,0
*EMPTY
`;
/** A 40 x 20 cut whose lower left corner is at (10, 50) on the sheet, y down. */
const cut: Pt2[] = [[10, 50], [50, 50], [50, 30], [10, 30]];
const pattern = (name: string, text = FILE): HatchPattern => chooseHatches({ file: "a.pat", use: { "*": name } }, text, []).of()!;
/** Strokes from the cut's lower left corner, y up, rounded, each from left to right or from below. */
const strokes = (p: HatchPattern): number[][] =>
  hatchLoopsFromFile([cut], p).segments.map((s) => s.map(([x, y]) => [Math.round((x - 10) * 100) / 100 + 0, Math.round((50 - y) * 100) / 100 + 0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).flat());

describe("hatch patterns from a file", () => {
  it("reads names and lines, and says which patterns cannot be drawn", () => {
    const { patterns, skipped } = parsePatFile(`\uFEFF${FILE.replace(/\n/g, "\r\n")}`);
    expect([...patterns.values()].map((p) => p.name)).toEqual(["PLAIN", "BRICK", "DOTS"]);
    expect(skipped).toEqual([
      expect.stringMatching(/^"BROKEN": line 10 is not "angle/),
      expect.stringMatching(/^"FLAT": line 12 has a spacing of zero/),
      `"EMPTY": it has no lines`,
    ]);
    expect(parsePatFile("no pattern here\n1,2,3").patterns.size).toBe(0);
  });

  it("draws brickwork: courses 4 apart, each joint half a brick beside the one below", () => {
    const all = strokes(pattern("BRICK"));
    const courses = all.filter((s) => s[1] === s[3]);
    const joints = all.filter((s) => s[0] === s[2]);
    for (const [x0, y, x1] of courses) expect([x0, x1, y % 4]).toEqual([0, 40, 0]);
    // By hand from the file: line k stands at x = -4k and starts at y = 4k, 4 drawn and 4 left out.
    const expected = (x: number) => [0, 1, 2, 3, 4].filter((n) => (n + x / 4) % 2 === 0).map((n) => [x, 4 * n, x, 4 * n + 4]);
    const inside = joints.filter((s) => s[0] > 0 && s[0] < 40);
    const wanted = [4, 8, 12, 16, 20, 24, 28, 32, 36].flatMap(expected);
    expect(inside.sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual(wanted);
  });

  it("keeps the direction of an angle, the shift and a start that is not zero", () => {
    const text = "*A\n45, 2,1, 1,5, 3,-2\n*B\n-45, 2,1, 1,-5, 3,-2\n";
    for (const [name, angle, spacing] of [["A", 45, 5], ["B", -45, -5]] as const) {
      const [u, n] = [[Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)], [-Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)]];
      const found = hatchLoopsFromFile([cut], pattern(name, text)).segments.map((s) => s.map(([x, y]) => [x - 10, 50 - y]));
      expect(found.length).toBeGreaterThan(20);
      let whole = 0;
      for (const [p, q] of found) {
        // Each stroke lies on line k of the file, and a whole one starts at a multiple of the dash length.
        const k = Math.round(((p[0] - 2) * n[0] + (p[1] - 1) * n[1]) / spacing);
        const at = (r: number[]) => (r[0] - 2) * u[0] + (r[1] - 1) * u[1] - k * 1;
        expect((p[0] - 2) * n[0] + (p[1] - 1) * n[1]).toBeCloseTo(k * spacing);
        const [from, to] = [at(p), at(q)].sort((a, b) => a - b);
        if (to - from < 3 - 1e-6) continue;
        whole++;
        expect(from / 5).toBeCloseTo(Math.round(from / 5));
      }
      expect(whole).toBeGreaterThan(20);
    }
  });

  it("draws dots, and a line of positive lengths as a solid one", () => {
    const dots = strokes(pattern("DOTS"));
    expect(dots.length).toBeGreaterThan(150);
    for (const [x0, , x1] of dots) expect(x1 - x0).toBeLessThanOrEqual(0.2 + 1e-9);
    expect(strokes(pattern("S", "*S\n0,0,0,0,5,2,3")).filter((s) => s[2] - s[0] < 40)).toEqual([]);
    expect(parsePatFile("*D\n0,0,0,0,5,0,0").skipped).toEqual([expect.stringContaining("dots with no gaps")]);
  });

  it("stays inside the cut and leaves a pocket empty", () => {
    const pocket: Pt2[] = [[20, 45], [30, 45], [30, 35], [20, 35]];
    const { segments } = hatchLoopsFromFile([cut, pocket], pattern("BRICK"));
    for (const [a, b] of segments) {
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      expect(mid[0] >= 10 && mid[0] <= 50 && mid[1] >= 30 && mid[1] <= 50).toBe(true);
      expect(mid[0] > 20.01 && mid[0] < 29.99 && mid[1] > 35.01 && mid[1] < 44.99).toBe(false);
    }
  });

  it("takes patterns by Part, by material and for the rest", () => {
    const parts = [{ name: "Bolt", material: "Steel" }, { name: "Plate", material: "steel" }, { name: "Pad" }];
    const choice = chooseHatches({ file: "x/b.pat", use: { steel: "plain", bolt: "BRICK", "*": "DOTS", Ghost: "PLAIN", Pad: "NONE" } }, FILE, parts);
    expect(parts.map((p) => choice.of(p)?.name)).toEqual(["BRICK", "PLAIN", "DOTS"]);
    expect(choice.byPart).toBe(true);
    expect(choice.warnings).toEqual([expect.stringContaining('called "Ghost"'), expect.stringMatching(/"b.pat" has no hatch pattern "NONE".*It has: PLAIN, BRICK, DOTS\./)]);
    const first = chooseHatches({ file: "b.pat" }, FILE, parts);
    expect([first.of()?.name, first.byPart]).toEqual(["PLAIN", false]);
    expect(chooseHatches({ file: "b.pat", use: { "*": "broken" } }, FILE, []).warnings).toEqual([expect.stringContaining("line 10")]);
    expect(() => chooseHatches({ file: "b.pat" }, "*A\n1,2", [])).toThrow(/"b.pat" has no hatch pattern that can be drawn: "A": line 2/);
  });

  it("reads inches when the file says so or the scale does, and widens what is too dense", () => {
    const inch = "*ANSI31\n45, 0,0, 0,.125";
    const spacing = (text: string, scale?: number) => chooseHatches({ file: "b.pat", ...(scale ? { scale } : {}) }, text, []);
    expect(spacing(inch, 25.4).of()!.layers[0].spacing).toBeCloseTo(3.175);
    expect(spacing(`;%UNITS=INCH\n${inch}`).of()!.layers[0].spacing).toBeCloseTo(3.175);
    expect(spacing(`;%UNITS=MM\n${inch}`, 25.4).warnings).toEqual([]);
    const dense = spacing(inch);
    expect(dense.of()).toMatchObject({ widened: true, requestedSpacing: 0.125, layers: [{ spacing: 0.75 }] });
    expect(dense.warnings[0]).toMatch(/0.125 mm apart, too dense to read — drawn 6 times larger.*25.4/);
  });

  it("enlarges a pattern instead of leaving part of a large cut empty", () => {
    const wall: Pt2[] = [[0, 0], [1000, 0], [1000, 700], [0, 700]];
    const { segments, enlarged } = hatchLoopsFromFile([wall], pattern("DOTS"));
    expect(enlarged).toBeGreaterThan(1);
    expect(segments.length).toBeLessThanOrEqual(20_000);
    const xs = segments.map((s) => s[0][0]);
    const ys = segments.map((s) => s[0][1]);
    expect([Math.min(...xs) < 20, Math.max(...xs) > 980, Math.min(...ys) < 20, Math.max(...ys) > 680]).toEqual([true, true, true, true]);
  });

  it("turns a pattern that Parts share, with its start", () => {
    const plain = pattern("PLAIN");
    expect(turnedHatch(plain, 0)).toBe(plain);
    expect(new Set([0, 1, 2, 3].map((n) => turnedHatch(plain, n).layers[0].angleDeg)).size).toBe(4);
    // Turning the brickwork by a quarter swaps courses and joints.
    const turned = strokes({ ...pattern("BRICK"), layers: turnedHatch(pattern("BRICK"), 1).layers });
    expect(turned.filter((s) => s[0] === s[2] && s[3] - s[1] === 20).length).toBeGreaterThan(5);
  });

  it("leaves the built-in hatch as it was", () => {
    expect(hatchLoops([cut], { angleDeg: 45, spacing: 1.5 })[0][0]).toEqual(hatchLoops([cut])[0][0]);
  });
});
