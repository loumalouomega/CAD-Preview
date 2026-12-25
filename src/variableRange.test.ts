import { describe, expect, it } from "vitest";
import { RangeSearchCancelled, searchVariableRange, variableRangeOf, type ProbedModel } from "./variableRange";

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

describe("variableRangeOf", () => {
  const model = (solids: number, ids: string[], skipped: string[] = []): ProbedModel => ({ solids, ids: new Set(ids), skipped });
  const part = { name: "lid", volumes: ["solid-1"], surfaces: [], lines: [], points: [] };

  it("names what broke at each end", async () => {
    const range = await variableRangeOf(10, [part], async (v) =>
      v > 14 ? model(2, ["solid-1"]) : v < 4 ? model(1, ["solid-9"]) : model(1, ["solid-1"])
    );
    expect(range.upper.reason).toBe("the number of solids changes from 1 to 2");
    expect(range.lower.reason).toBe("Part(s) lose every entity: lid");
  });

  it("refuses a model that does not rebuild as it is, and passes a cancel on", async () => {
    await expect(variableRangeOf(10, [], async () => model(1, [], ["#0 (fillet) — did not apply"]))).rejects.toThrow("does not rebuild cleanly");
    let calls = 0;
    await expect(
      variableRangeOf(10, [], async () => {
        if (calls++ > 0) throw new RangeSearchCancelled();
        return model(1, []);
      })
    ).rejects.toBeInstanceOf(RangeSearchCancelled);
  });
});
