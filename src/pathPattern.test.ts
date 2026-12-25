import { describe, expect, it } from "vitest";
import { planPathPattern, type PathEdge, type PathPlan } from "./pathPattern";

type Vec3 = [number, number, number];
const sample = (id: string, at: (t: number) => Vec3, n = 2000): PathEdge => ({ id, points: Array.from({ length: n + 1 }, (_, i) => at(i / n)) });
const line = (id: string, a: Vec3, b: Vec3) => sample(id, (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], 50);
const quarter = sample("edge-0", (t) => [10 * Math.cos((t * Math.PI) / 2), 10 * Math.sin((t * Math.PI) / 2), 0]);
const plan = (edges: PathEdge[], over: object) => planPathPattern(edges, { align: true, near: [10, 0, 0], ...over }, 1e-4);

describe("planPathPattern", () => {
  it("spaces eleven instances evenly along a quarter circle and turns them with it", () => {
    const p = plan([quarter], { count: 11 }) as PathPlan;
    expect(p.places).toHaveLength(10);
    p.places.forEach((q, i) => {
      const a = ((i + 1) * Math.PI) / 20;
      expect(q.point[0]).toBeCloseTo(10 * Math.cos(a), 4);
      expect(q.point[1]).toBeCloseTo(10 * Math.sin(a), 4);
      expect(q.angle).toBeCloseTo(a, 4);
      expect(q.axis[2]).toBeCloseTo(1, 6);
    });
  });

  it("starts at the end nearest the targets and chains edges in any order", () => {
    const edges = [line("edge-1", [10, 0, 0], [20, 0, 0]), line("edge-0", [10, 0, 0], [0, 0, 0])];
    const p = plan(edges, { spacing: 5, near: [21, 0, 0] }) as PathPlan;
    expect(p.start).toEqual([20, 0, 0]);
    expect(p.places.map((q) => Math.round(q.point[0]))).toEqual([15, 10, 5, 0]);
    expect(p.places.every((q) => q.angle === 0)).toBe(true);
  });

  it("does not repeat the start of a closed path", () => {
    const circle = sample("edge-0", (t) => [Math.cos(2 * Math.PI * t), Math.sin(2 * Math.PI * t), 0]);
    const p = plan([circle], { count: 4, near: [1, 0, 0] }) as PathPlan;
    expect(p.closed).toBe(true);
    expect(p.places.map((q) => q.point.map((v) => Math.round(v) + 0))).toEqual([[0, 1, 0], [-1, 0, 0], [0, -1, 0]]);
    expect(p.places[2].angle).toBeCloseTo((3 * Math.PI) / 2, 4);
  });

  it("refuses a broken path, an over-long spacing and turning at a corner", () => {
    const apart = [line("edge-0", [0, 0, 0], [1, 0, 0]), line("edge-1", [5, 0, 0], [6, 0, 0])];
    expect(plan(apart, { count: 3 })).toMatch("not connected");
    expect(plan([quarter], { spacing: 100 })).toMatch("longer than the path");
    const corner = [line("edge-0", [0, 0, 0], [10, 0, 0]), line("edge-1", [10, 0, 0], [10, 10, 0])];
    expect(plan(corner, { count: 3, near: [0, 0, 0] })).toMatch("sharp corner at (10, 0, 0)");
    expect((plan(corner, { count: 3, near: [0, 0, 0], align: false }) as PathPlan).places[0].point[0]).toBeCloseTo(10, 6);
  });
});
