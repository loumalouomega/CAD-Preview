import { describe, expect, it } from "vitest";
import { limitText, parseLimit, rangeScale, share, shortNumber } from "./rulesPanel";

describe("design rules panel", () => {
  it("reads limits with a decimal comma, and tells empty from wrong", () =>
    expect([parseLimit(""), parseLimit(" 0,1 "), parseLimit("−2"), parseLimit("1e3"), parseLimit("2 mm")]).toEqual([undefined, 0.1, -2, 1000, null]));
  it("writes limits short", () => {
    expect(limitText({ quantity: "gap", min: 0.1 })).toBe("≥ 0.1 mm");
    expect(limitText({ quantity: "mass", max: 50 })).toBe("≤ 50 g");
    expect(limitText({ quantity: "volume", min: 1, max: 12345.678 })).toBe("1 … 12345.68 mm³");
    expect(shortNumber(0.20000000000000284)).toBe("0.2");
  });
  it("places the range and the limits on one scale", () => {
    const at = rangeScale({ nominal: 0.2, worst: { min: 0, max: 0.4 }, likely: { min: 0.1, max: 0.3 } }, { min: -0.6 });
    expect(at(0.2)).toBeGreaterThan(at(0));
    expect(at(-0.6)).toBeCloseTo(100 * 0.05 / 1.1, 6);
    expect(at(0.4)).toBeCloseTo(100 * 1.05 / 1.1, 6);
    expect(rangeScale({ nominal: 1, worst: { min: 1, max: 1 }, likely: { min: 1, max: 1 } }, {})(1)).toBe(50);
  });
  it("does not round a small share to none", () => expect([share(0), share(1e-9), share(0.01167), share(1)]).toEqual(["0%", "< 0.0001%", "1.2%", "100%"]));
});
