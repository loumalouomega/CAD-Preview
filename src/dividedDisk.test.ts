import { describe, expect, it } from "vitest";
import { asDivision, CORE_MAX, CORE_MIN, coreProblem, DIVIDED_PATTERNS, divideDisk } from "./dividedDisk";
import { validateEditOp } from "./editOps";

describe("divideDisk", () => {
  it.each(DIVIDED_PATTERNS.map((p) => [p, p === "square" ? 5 : 9] as const))("%s: %i counter-clockwise blocks that fill the disk and share every inner edge", (pattern, count) => {
    for (const core of [CORE_MIN, 0.45, CORE_MAX]) {
      const { points, blocks, rim } = divideDisk(pattern, core);
      expect(blocks).toHaveLength(count);
      const uses = new Map<string, number>();
      let area = 0;
      for (const block of blocks) {
        const corners = block.map((i) => points[i]);
        const turns = corners.map((p, i) => {
          const [q, r] = [corners[(i + 1) % 4], corners[(i + 2) % 4]];
          return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
        });
        expect(Math.min(...turns)).toBeGreaterThan(0);
        area += corners.reduce((s, p, i) => s + (p[0] * corners[(i + 1) % 4][1] - p[1] * corners[(i + 1) % 4][0]) / 2, 0);
        block.forEach((a, i) => {
          const b = block[(i + 1) % 4];
          const key = [a, b].sort((x, y) => x - y).join();
          uses.set(key, (uses.get(key) ?? 0) + 1);
        });
      }
      const n = points.length - rim;
      expect(area).toBeCloseTo((n / 2) * Math.sin((2 * Math.PI) / n), 12);
      for (const [key, used] of uses) expect(used).toBe(key.split(",").every((i) => Number(i) >= rim) ? 1 : 2);
    }
  });

  it("names the range when a core is too small or too large", () => {
    expect(coreProblem({ divided: "square" })).toBeNull();
    expect(coreProblem({ divided: "square", core: 0.5 })).toBeNull();
    expect(coreProblem({ divided: "square", core: 0.95 })).toContain("0.2 to 0.8");
  });

  it("rides on cylinders and circles, and refuses what it cannot read", () => {
    expect(asDivision({})).toEqual({});
    expect(asDivision({ divided: "round" })).toBeNull();
    expect(asDivision({ core: 0.5 })).toBeNull();
    const cylinder = { op: "addCylinder", center: [0, 0, 0], axis: [0, 0, 1], radius: 10, height: 30 };
    const circle = { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 10 };
    for (const op of [cylinder, circle]) {
      expect(validateEditOp(op)).toEqual(op);
      expect(validateEditOp({ ...op, divided: "hexagonal", core: 0.4 })).toEqual({ ...op, divided: "hexagonal", core: 0.4 });
      expect(validateEditOp({ ...op, divided: "round" })).toBeNull();
    }
  });
});
