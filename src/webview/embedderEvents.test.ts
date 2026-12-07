import { describe, it, expect } from "vitest";
import { summarizeSelectionForEmbedder } from "./embedderEvents";
import type { Part } from "../protocol";

describe("summarizeSelectionForEmbedder", () => {
  const parts: Part[] = [
    { name: "FixedEnd", color: "#ff0000", volumes: [], surfaces: ["face-0", "face-1"], lines: [], points: [] },
    { name: "Other", color: "#00ff00", volumes: ["solid-0"], surfaces: [], lines: [], points: [] },
  ];

  it("summarizes counts, owning Part names, and caps sample at 16", () => {
    const selected = Array.from({ length: 20 }, (_, i) => ({
      entityType: "surface" as const,
      entityId: `face-${i}`,
    }));
    const s = summarizeSelectionForEmbedder(selected, parts);
    expect(s.counts).toEqual({ volume: 0, surface: 20, line: 0, point: 0 });
    expect(s.parts).toEqual(["FixedEnd"]);
    expect(s.sample).toHaveLength(16);
    expect(s.sample[0]).toEqual({ entityType: "surface", entityId: "face-0" });
  });
});
