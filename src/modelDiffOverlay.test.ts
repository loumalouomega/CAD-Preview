import { describe, it, expect } from "vitest";
import { DIFF_OVERLAY_STYLES, buildDiffOverlayPlan } from "./modelDiffOverlay";

const box = (id: string, x0: number, x1: number, vol: number) => ({
  id,
  volume: vol,
  bbox: { min: [x0, 0, 0] as const, max: [x1, 10, 10] as const },
});

describe("buildDiffOverlayPlan", () => {
  it("classifies unchanged, modified, removed, and added solids with expected styles", () => {
    const plan = buildDiffOverlayPlan(
      [box("solid-1", 0, 10, 1000), box("solid-2", 20, 30, 1000), box("solid-3", 50, 60, 1000)],
      [box("solid-1", 0, 10, 1000), box("solid-2", 20, 32, 1200), box("solid-4", 80, 90, 1000)],
    );
    expect(plan.counts).toEqual({ unchanged: 1, modified: 1, removed: 1, added: 1 });
    const byId = new Map(plan.entries.map((e) => [e.id, e]));
    expect(byId.get("solid-1")?.style).toEqual(DIFF_OVERLAY_STYLES.unchanged);
    expect(byId.get("solid-2")?.status).toBe("modified");
    expect(byId.get("solid-2")?.volumeDelta).toBeCloseTo(200, 6);
    expect(byId.get("solid-3")?.source).toBe("A");
    expect(byId.get("solid-3")?.status).toBe("removed");
    expect(byId.get("solid-4")?.source).toBe("B");
    expect(byId.get("solid-4")?.status).toBe("added");
  });

  it("matches spatially overlapping solids even when IDs were renumbered", () => {
    const plan = buildDiffOverlayPlan(
      [box("solid-1", 0, 10, 1000)],
      [box("solid-99", 0, 10, 1000)],
    );
    expect(plan.counts).toEqual({ unchanged: 1, modified: 0, removed: 0, added: 0 });
    expect(plan.entries[0].matchedId).toBe("solid-1");
  });
});
