import { describe, expect, it } from "vitest";
import { searchVariableRange } from "./variableRange";

const between = (low: number, high: number) => async (v: number) => (v < low ? "too small" : v > high ? "too big" : null);

describe("searchVariableRange", () => {
  it("narrows both ends to the resolution", async () => {
    const r = await searchVariableRange(2, between(0, 10), 40);
    expect(r.upper.lastWorking).toBeLessThanOrEqual(10);
    expect(r.upper.lastWorking).toBeGreaterThan(9.99);
    expect(r.upper.failsAt).toBeGreaterThan(10);
    expect(r.upper.reason).toBe("too big");
    expect(r.lower.lastWorking).toBeGreaterThanOrEqual(0);
    expect(r.lower.lastWorking).toBeLessThan(0.01);
    expect(r.rebuilds).toBeLessThanOrEqual(40);
  });

  it("stops at the rebuild cap and keeps what it found", async () => {
    const open = await searchVariableRange(2, async () => null, 6);
    expect(open.rebuilds).toBe(6);
    expect(open.upper.failsAt).toBeUndefined();
    expect(open.upper.lastWorking).toBeGreaterThan(2);
    const cut = await searchVariableRange(2, between(-1000, 10), 14);
    expect(cut.upper.lastWorking).toBeLessThanOrEqual(10);
    expect(cut.upper.failsAt).toBeGreaterThan(10);
  });
});
