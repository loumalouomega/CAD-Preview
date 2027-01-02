import { describe, expect, it } from "vitest";
import {
  buildCutLoops,
  clipLoopToBand,
  clipToBand,
  clipTrianglesToPlane,
  cuttingPlaneMark,
  hatchLoops,
  hideBehindCut,
  planSteppedSection,
  steppedSectionMark,
  type Pt2,
} from "./drawingSection";
import { viewBasis, type Vec3 } from "./svgSilhouette";

// A unit cube, 12 triangles — the same boundary as `examples/VTK/cube.vtk`.
const POSITIONS = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
const INDICES = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);

describe("clipTrianglesToPlane", () => {
  it("keeps the negative side by default and the positive side flipped", async () => {
    const kept = clipTrianglesToPlane(POSITIONS, INDICES, undefined, { origin: [0, 0.5, 0], normal: [0, 1, 0] });
    expect(kept.crossed).toBe(true);
    expect(kept.cutSegments.length).toBeGreaterThan(0);
    let maxY = -Infinity;
    for (let i = 1; i < kept.positions.length; i += 3) maxY = Math.max(maxY, kept.positions[i]);
    expect(maxY).toBeLessThanOrEqual(0.5 + 1e-6);

    const flipped = clipTrianglesToPlane(POSITIONS, INDICES, undefined, { origin: [0, 0.5, 0], normal: [0, 1, 0], flip: true });
    let minY = Infinity;
    for (let i = 1; i < flipped.positions.length; i += 3) minY = Math.min(minY, flipped.positions[i]);
    expect(minY).toBeGreaterThanOrEqual(0.5 - 1e-6);
  });

  it("reports a miss without touching the caller's arrays", async () => {
    const missed = clipTrianglesToPlane(POSITIONS, INDICES, undefined, { origin: [0, 5, 0], normal: [0, 1, 0] });
    expect(missed.crossed).toBe(false);
    expect(missed.cutSegments).toEqual([]);
    // A miss retains every triangle, so the caller's geometry is untouched.
    expect(missed.indices.length).toBe(INDICES.length);
  });

  it("chains the mid-cube cut into one closed loop", async () => {
    const cut = clipTrianglesToPlane(POSITIONS, INDICES, undefined, { origin: [0, 0.5, 0], normal: [0, 1, 0] });
    const loops = buildCutLoops(cut.cutSegments, 1e-6);
    expect(loops).toHaveLength(1);
    expect(loops[0].closed).toBe(true);
    expect(loops[0].points.length).toBeGreaterThanOrEqual(4);
    for (const p of loops[0].points) expect(p[1]).toBeCloseTo(0.5, 9);
  });
});

describe("a cut that runs along mesh edges", () => {
  // An octahedron cut at its equator: no triangle crosses the plane.
  const positions = new Float32Array([1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1, 0, 0, -1, 0]);
  const indices = new Uint32Array([0, 4, 2, 2, 4, 1, 1, 4, 3, 3, 4, 0, 2, 5, 0, 1, 5, 2, 3, 5, 1, 0, 5, 3]);

  it("still finds the closed loop, from either side", () => {
    for (const flip of [false, true]) {
      const cut = clipTrianglesToPlane(positions, indices, undefined, { origin: [0, 0, 0], normal: [0, 1, 0], flip });
      expect(cut.crossed).toBe(true);
      const loops = buildCutLoops(cut.cutSegments, 1e-6);
      expect(loops).toHaveLength(1);
      expect(loops[0].closed).toBe(true);
      expect(loops[0].points).toHaveLength(4);
    }
  });

  it("joins a corner on the plane to the crossing on the far edge", () => {
    // A square face fanned from a mid-edge point lying on the plane.
    const square = new Float32Array([0, 0, 0, 1, 1, 0, 1, -1, 0, 0, -1, 0, 0, 1, 0]);
    const cut = clipTrianglesToPlane(square, new Uint32Array([0, 2, 1, 0, 3, 2, 0, 1, 4]), undefined, { origin: [0, 0, 0], normal: [0, 1, 0] });
    expect(cut.cutSegments.map((seg) => seg.map((p) => p[0]))).toContainEqual([0, 1]);
  });

  it("is still a miss when the plane only touches the surface", () => {
    const top = clipTrianglesToPlane(POSITIONS, INDICES, undefined, { origin: [0, 1, 0], normal: [0, 1, 0] });
    expect(top.cutSegments).toEqual([]);
    expect(top.crossed).toBe(false);
  });
});

describe("hatchLoops", () => {
  it("fills a square and leaves a square hole unhatched", async () => {
    const outer: Array<[number, number]> = [[0, 0], [4, 0], [4, 4], [0, 4]];
    const hole: Array<[number, number]> = [[1, 1], [3, 1], [3, 3], [1, 3]];
    const hatch = hatchLoops([outer, hole], { angleDeg: 0, spacing: 0.5 });
    expect(hatch.length).toBeGreaterThan(0);
    for (const [[x0, y0], [x1, y1]] of hatch) {
      for (const [x, y] of [[x0, y0], [x1, y1]] as Array<[number, number]>) {
        expect(x).toBeGreaterThanOrEqual(-1e-9);
        expect(x).toBeLessThanOrEqual(4 + 1e-9);
        expect(y).toBeGreaterThanOrEqual(-1e-9);
        expect(y).toBeLessThanOrEqual(4 + 1e-9);
      }
      // Even-odd pairing: a segment fully inside the hole would mean the
      // hole was filled. Midpoints must stay in material.
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      expect(mx > 1 && mx < 3 && my > 1 && my < 3).toBe(false);
    }
  });
});

describe("cuttingPlaneMark", () => {
  const front = { right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, forward: [0, 0, 1] as Vec3 };
  const bounds = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

  it("draws an edge-on plane as a line with two arrowheads and a label", async () => {
    // The mark is extended to the parent drawing's bounds, so the bounds
    // must contain the projected cutting line (world y = 5 reads as
    // screen y = -5 in the Y-down frame).
    const mark = cuttingPlaneMark({ origin: [0, 5, 0], normal: [0, 1, 0] }, front, { minX: 0, minY: -10, maxX: 10, maxY: 10 }, "A—A");
    expect(mark).not.toBeNull();
    expect(mark!.segments).toHaveLength(1);
    expect(mark!.arrows).toHaveLength(4);
    expect(mark!.label).toBe("A—A");
  });

  it("points the arrows the way the section is looked at, with the label behind them", () => {
    // Kept below y = 5 and seen from above: the arrows point down the sheet.
    const at = { minX: 0, minY: -10, maxX: 10, maxY: 10 };
    const mark = cuttingPlaneMark({ origin: [0, 5, 0], normal: [0, 1, 0] }, front, at, "A-A")!;
    for (const [tip, wing] of mark.arrows) expect(wing[1]).toBeLessThan(tip[1]);
    expect(mark.labelAt[1]).toBeLessThan(-5);
    const flipped = cuttingPlaneMark({ origin: [0, 5, 0], normal: [0, 1, 0], flip: true }, front, at, "A-A")!;
    for (const [tip, wing] of flipped.arrows) expect(wing[1]).toBeGreaterThan(tip[1]);
  });

  it("returns null for a plane face-on to the parent instead of a false line", async () => {
    expect(cuttingPlaneMark({ origin: [0, 0, 5], normal: [0, 0, 1] }, front, bounds, "B—B")).toBeNull();
  });
});

describe("stepped sections", () => {
  const top = viewBasis([0, 1, 0], [0, 0, -1]);
  const points: Vec3[] = [[0, 0, 15], [50, 0, 15], [50, 0, 40], [100, 0, 40]];

  it("cuts once per segment, side by side, and sees them all one way", () => {
    const { normal, steps, line } = planSteppedSection(points, top);
    // Drawn left to right on the top view, so seen from the front.
    expect(normal.map((v) => v + 0)).toEqual([0, 0, 1]);
    expect(steps.map((s) => s.plane.origin[2])).toEqual([15, 40]);
    expect(steps.map((s) => [s.band.from, s.band.to])).toEqual([[-Infinity, 50], [50, Infinity]]);
    expect(steps[0].band.axis.map((v) => v + 0)).toEqual([1, 0, 0]);
    expect(line).toHaveLength(4);
    expect(planSteppedSection(points, top, true).normal.map((v) => v + 0)).toEqual([0, 0, -1]);
  });

  it("passes over repeated points and points in the middle of a segment", () => {
    const steps = planSteppedSection([points[0], points[0], [20, 7, 15], ...points.slice(1)], top).steps;
    expect(steps.map((s) => [s.plane.origin[2], s.band.from, s.band.to])).toEqual([[15, -Infinity, 50], [40, 50, Infinity]]);
  });

  it("refuses a line that it cannot draw, and says why", () => {
    const plan = (...p: Vec3[]) => () => planSteppedSection(p, top);
    expect(plan([0, 0, 0], [10, 0, 0], [20, 0, 10])).toThrow(/segment 2 turns by 45°.*not aligned sections/);
    expect(plan([0, 0, 0], [50, 0, 0], [50, 0, 10], [20, 0, 10])).toThrow(/segment 3 runs back over the line/);
    expect(plan([0, 0, 0], [50, 0, 0], [50, 0, 10])).toThrow(/ends on a step/);
    expect(plan([0, 0, 0], [0, 9, 0])).toThrow(/one point in the parent view/);
  });

  it("marks the line with its steps, run out past the view", () => {
    const mark = steppedSectionMark(planSteppedSection(points, top), top, { minX: 0, minY: 0, maxX: 100, maxY: 60 }, "A-A");
    expect(mark.segments).toEqual([[[-3, 15], [50, 15]], [[50, 15], [50, 40]], [[50, 40], [103, 40]]]);
    // Seen from the front: the arrows point up the sheet, onto the line's two ends.
    expect(mark.arrows.map(([tip]) => tip)).toEqual([[-3, 15], [-3, 15], [103, 40], [103, 40]]);
    for (const [tip, wing] of mark.arrows) expect(wing[1]).toBeGreaterThan(tip[1]);
  });

  it("clips lines and loops to a band", () => {
    expect(clipToBand([[[0, 0], [10, 0]], [[20, 0], [30, 5]], [[8, 0], [8, 9]]], [1, 0], 4, 8)).toEqual([[[4, 0], [8, 0]], [[8, 0], [8, 9]]]);
    const square: Pt2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(clipLoopToBand(square, [1, 0], 4, Infinity)).toEqual([[4, 0], [10, 0], [10, 10], [4, 10]]);
    expect(clipLoopToBand(square, [1, 0], 20, 30)).toEqual([]);
  });
});

describe("hideBehindCut", () => {
  const ring: Pt2[][] = [[[0, 0], [30, 0], [30, 30], [0, 30]], [[10, 10], [20, 10], [20, 20], [10, 20]]];

  it("hides what passes behind the cut and keeps what shows through a hole in it", () => {
    expect(hideBehindCut([[[-5, 15], [35, 15]]], ring)).toEqual({
      visible: [[[-5, 15], [0, 15]], [[10, 15], [20, 15]], [[30, 15], [35, 15]]],
      hidden: [[[0, 15], [10, 15]], [[20, 15], [30, 15]]],
    });
  });

  it("keeps the lines that end at the cut, along it", () => {
    const sides = ring.flatMap((loop) => loop.map((p, i): [Pt2, Pt2] => [p, loop[(i + 1) % loop.length]]));
    expect(hideBehindCut(sides, ring)).toEqual({ visible: sides, hidden: [] });
  });

  it("matches a point-by-point check on a round cut", () => {
    const circle = (r: number, n: number): Pt2[] => Array.from({ length: n }, (_, i) => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)]);
    const rays = circle(20, 37).map((p): [Pt2, Pt2] => [[p[0] * -0.9, p[1] * 0.3], p]);
    const { visible, hidden } = hideBehindCut(rays, [circle(15, 400), circle(5, 120)]);
    const length = (list: Array<[Pt2, Pt2]>): number => list.reduce((n, [a, b]) => n + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    expect(length(visible) + length(hidden)).toBeCloseTo(length(rays), 9);
    const middle = ([a, b]: [Pt2, Pt2]): number => Math.hypot(a[0] + b[0], a[1] + b[1]) / 2;
    expect(hidden.length).toBeGreaterThan(37);
    for (const s of hidden) expect(middle(s) > 4.99 && middle(s) < 15).toBe(true);
    for (const s of visible) expect(middle(s) < 5 || middle(s) > 14.99).toBe(true);
  });
});
