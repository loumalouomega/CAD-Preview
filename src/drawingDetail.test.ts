import { describe, it, expect } from "vitest";
import { clipSegmentToCircle, extractDetailView, formatDetailTitle } from "./drawingDetail";

describe("drawingDetail", () => {
  it("clips segments accurately against a circle", () => {
    // Fully inside
    expect(clipSegmentToCircle(-1, 0, 1, 0, 0, 0, 5)).toEqual([-1, 0, 1, 0]);
    // Passing straight through circle from (-10,0) to (10,0)
    const through = clipSegmentToCircle(-10, 0, 10, 0, 0, 0, 5);
    expect(through).not.toBeNull();
    expect(through![0]).toBeCloseTo(-5, 8);
    expect(through![2]).toBeCloseTo(5, 8);
    // Fully outside
    expect(clipSegmentToCircle(0, 6, 10, 6, 0, 0, 5)).toBeNull();
    // One endpoint inside, one outside
    const half = clipSegmentToCircle(0, 0, 10, 0, 0, 0, 4);
    expect(half).toEqual([0, 0, 4, 0]);
  });

  it("extracts and magnifies a detail view with hidden flags preserved", () => {
    const view = extractDetailView(
      [
        { x1: 0, y1: 0, x2: 20, y2: 0 },
        { x1: 10, y1: -10, x2: 10, y2: 10, hidden: true },
        { x1: 100, y1: 100, x2: 110, y2: 100 },
      ],
      { label: "B", center: [10, 0], radius: 5, magnification: 2 },
    );
    expect(view.title).toBe("DETAIL B — SCALE 2:1");
    expect(view.radius).toBe(10);
    expect(view.clippedCount).toBe(2);
    expect(view.segments[0]).toEqual({ x1: -10, y1: 0, x2: 10, y2: 0 });
    expect(view.segments[1]).toEqual({ x1: 0, y1: -10, x2: 0, y2: 10, hidden: true });
    expect(formatDetailTitle("C", 2.5)).toBe("DETAIL C — SCALE 2.5:1");
  });
});
