import { describe, it, expect } from "vitest";
import {
  MAX_SWEEP_POINTS,
  buildSweepGrid,
  formatSweepTable,
  normalizeSweepMetrics,
} from "./variableSweep";

describe("buildSweepGrid", () => {
  it("expands a 1D range with min/max/steps", () => {
    const res = buildSweepGrid([{ name: "wall", min: 2, max: 5, steps: 4 }], ["wall"]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.axes).toEqual([{ name: "wall", values: [2, 3, 4, 5] }]);
    expect(res.points).toEqual([
      { index: 0, overrides: { wall: 2 } },
      { index: 1, overrides: { wall: 3 } },
      { index: 2, overrides: { wall: 4 } },
      { index: 3, overrides: { wall: 5 } },
    ]);
  });

  it("expands a 2D Cartesian product from explicit values and range", () => {
    const res = buildSweepGrid([
      { name: "w", values: [10, 20] },
      { name: "h", min: 1, max: 3, steps: 3 },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.points.length).toBe(6);
    expect(res.points[0].overrides).toEqual({ w: 10, h: 1 });
    expect(res.points[5].overrides).toEqual({ w: 20, h: 3 });
  });

  it("enforces the MAX_SWEEP_POINTS cap and axis limit", () => {
    const tooMany = buildSweepGrid([
      { name: "a", min: 0, max: 1, steps: 8 },
      { name: "b", min: 0, max: 1, steps: 5 },
    ]);
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain(String(MAX_SWEEP_POINTS));

    const threeAxes = buildSweepGrid([
      { name: "a", values: [1] },
      { name: "b", values: [2] },
      { name: "c", values: [3] },
    ]);
    expect(threeAxes.ok).toBe(false);
  });

  it("rejects unknown, duplicate, or invalid axes", () => {
    expect(buildSweepGrid([]).ok).toBe(false);
    expect(buildSweepGrid([{ name: "missing", values: [1] }], ["wall"]).ok).toBe(false);
    expect(buildSweepGrid([{ name: "w", values: [1] }, { name: "w", values: [2] }]).ok).toBe(false);
    expect(buildSweepGrid([{ name: "w", values: [NaN] }]).ok).toBe(false);
    expect(buildSweepGrid([{ name: "w", min: 1, max: 2, steps: 0 }]).ok).toBe(false);
  });
});

describe("normalizeSweepMetrics", () => {
  it("defaults to volume and bbox and rejects unknown names", () => {
    expect(normalizeSweepMetrics(undefined)).toEqual({ ok: true, metrics: ["volume", "bbox"] });
    expect(normalizeSweepMetrics(["mass", "volume", "mass"])).toEqual({ ok: true, metrics: ["mass", "volume"] });
    expect(normalizeSweepMetrics(["bogus"]).ok).toBe(false);
    expect(normalizeSweepMetrics([]).ok).toBe(false);
  });
});

describe("formatSweepTable", () => {
  it("formats TSV and CSV with bbox expansion and error column only when needed", () => {
    const tsv = formatSweepTable(
      ["wall"],
      ["volume", "mass", "bbox"],
      [
        { index: 0, overrides: { wall: 2 }, volume: 100.12345, mass: 0.785, bbox: { x: 10, y: 20, z: 2 } },
        { index: 1, overrides: { wall: 4 }, volume: 200, mass: 1.57, bbox: { x: 10, y: 20, z: 4 } },
      ],
      "tsv",
    );
    const lines = tsv.split("\n");
    expect(lines[0]).toBe("wall\tvolume\tmass\tbbox_x\tbbox_y\tbbox_z");
    expect(lines[1]).toBe("2\t100.1235\t0.785\t10\t20\t2");
    expect(lines[2]).toBe("4\t200\t1.57\t10\t20\t4");

    const csvErr = formatSweepTable(
      ["wall"],
      ["volume"],
      [{ index: 0, overrides: { wall: 0 }, volume: null, error: "bad, value" }],
      "csv",
    );
    expect(csvErr).toBe('wall,volume,error\n0,,"bad, value"');
  });
});
