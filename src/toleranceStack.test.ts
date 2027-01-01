import { describe, expect, it } from "vitest";
import { expectedOutside, formatTolerance, parseTolerance, stackTolerances, toleranceLimits, validateTolerance, type StackInput } from "./toleranceStack";

const input = (name: string, t: number, rate: number, nominal: number): StackInput => ({ name, lower: -t, upper: t, atLower: nominal - rate * t, atUpper: nominal + rate * t });

describe("tolerances as a person writes them", () => {
  it.each([
    ["±0.1", { plus: 0.1, minus: 0.1 }], ["0.1", { plus: 0.1, minus: 0.1 }], ["+/- 0,1", { plus: 0.1, minus: 0.1 }],
    ["+0.2/-0.1", { plus: 0.2, minus: 0.1 }], ["-0.1/+0.2", { plus: 0.2, minus: 0.1 }], ["+0.2 0", { plus: 0.2, minus: 0 }],
    ["-0.007/−0.020", { plus: -0.007, minus: 0.02 }], ["h7", { fit: "h7" }], ["H7", { fit: "H7" }],
  ])("reads %s", (text, tol) => expect(parseTolerance(text)).toEqual(tol));
  it("takes an empty text as no tolerance and refuses what is none", () => {
    expect(parseTolerance("  ")).toBeNull();
    for (const bad of ["0", "±0", "+0.1/+0.1", "0.1mm", "a/b", "1/2/3"]) expect(typeof parseTolerance(bad), bad).toBe("string");
    expect(parseTolerance("ZZ99")).toMatch(/ZZ99|class/i);
  });
  it("writes back what it read", () => {
    for (const text of ["±0.1", "+0.2/-0.1", "+0.2/0", "-0.007/-0.02", "H7", "g6"]) expect(formatTolerance(parseTolerance(text) as never), text).toBe(text);
  });
  it("leaves out a stored tolerance that is damaged", () => {
    for (const bad of [null, 3, {}, { plus: 1 }, { plus: 0, minus: 0 }, { plus: -2, minus: 1 }, { plus: NaN, minus: 1 }, { fit: "no" }]) expect(validateTolerance(bad)).toBeUndefined();
    expect(validateTolerance({ plus: 0.2, minus: 0 })).toEqual({ plus: 0.2, minus: 0 });
  });
  it("takes ISO 286 limits at the size of the variable", () => {
    expect(toleranceLimits(20, { fit: "H7" })).toEqual({ lower: 0, upper: 0.021 });
    expect(toleranceLimits(20, { fit: "g6" })).toEqual({ lower: -0.02, upper: -0.007 });
  });
});

describe("how tolerances add up", () => {
  // Three parts of 10, 12 and 8 in a housing of 30.2: the gap is D - A - B - C.
  const gap = stackTolerances(0.2, [input("D", 0.1, 1, 0.2), ...["A", "B", "C"].map((n) => input(n, 0.05, -1, 0.2))]);
  it("matches a stack worked by hand", () => {
    expect(gap.worst.min).toBeCloseTo(-0.05, 12);
    expect(gap.worst.max).toBeCloseTo(0.45, 12);
    const rss = Math.sqrt(0.1 ** 2 + 3 * 0.05 ** 2);
    expect(gap.likely.min).toBeCloseTo(0.2 - rss, 12);
    expect(gap.likely.max).toBeCloseTo(0.2 + rss, 12);
    expect(gap.shares.map((s) => [s.name, Number(s.share.toFixed(6))])).toEqual([["D", 0.571429], ["A", 0.142857], ["B", 0.142857], ["C", 0.142857]]);
    expect(gap.corners).toEqual({ min: { D: -0.1, A: 0.05, B: 0.05, C: 0.05 }, max: { D: 0.1, A: -0.05, B: -0.05, C: -0.05 } });
  });
  it("moves the middle with a one-sided tolerance, and leaves out a nominal size that is never made", () => {
    // Hole 20 H7 and shaft 20 g6.
    const fit = stackTolerances(0, [{ name: "hole", lower: 0, upper: 0.021, atLower: 0, atUpper: 0.021 }, { name: "shaft", lower: -0.02, upper: -0.007, atLower: 0.02, atUpper: 0.007 }]);
    expect(fit.worst.min).toBeCloseTo(0.007, 12);
    expect(fit.worst.max).toBeCloseTo(0.041, 12);
    expect((fit.likely.min + fit.likely.max) / 2).toBeCloseTo(0.024, 12);
  });
  it("counts the nominal size where both limits move the same way", () => {
    const bent = stackTolerances(5, [{ name: "A", lower: -1, upper: 1, atLower: 6, atUpper: 7 }]);
    expect(bent.worst).toEqual({ min: 5, max: 7 });
    expect(bent.corners.min).toEqual({ A: 0 });
  });
  it("gives no share when nothing acts on the measurement", () => {
    expect(stackTolerances(5, [input("A", 1, 0, 5)]).shares).toEqual([{ name: "A", atLower: 0, atUpper: 0, share: 0 }]);
  });
  it("expects what a normal table says outside the limits", () => {
    const one = { likely: { min: -3, max: 3 } };
    expect(expectedOutside(one, -1, 1)).toBeCloseTo(0.3173105, 6);
    expect(expectedOutside(one, undefined, 2)).toBeCloseTo(0.0227501, 6);
    expect(expectedOutside(one, 0)).toBeCloseTo(0.5, 6);
    expect(expectedOutside(one, 2)).toBeCloseTo(0.9772499, 6);
    const exact = { likely: { min: 1, max: 1 } };
    expect([expectedOutside(exact, 0, 2), expectedOutside(exact, 2)]).toEqual([0, 1]);
  });
});
