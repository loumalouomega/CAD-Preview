import { describe, it, expect } from "vitest";
import { declutterEntityLabels, type EntityLabelCandidate } from "./entityLabels";

function cand(entityId: string, x: number, y: number, depth: number): EntityLabelCandidate {
  return { entityId, entityType: "surface", x, y, depth };
}

describe("declutterEntityLabels", () => {
  it("keeps the closest label per grid cell and sorts front-to-back", () => {
    const res = declutterEntityLabels(
      [
        cand("face-far", 100, 100, 0.8),
        cand("face-near", 105, 102, 0.2),
        cand("face-other", 300, 200, 0.5),
      ],
      800,
      600
    );
    expect(res.labels.map((l) => l.entityId)).toEqual(["face-near", "face-other"]);
    expect(res.total).toBe(3);
    expect(res.capped).toBe(true);
  });

  it("drops out-of-bounds candidates and caps at maxLabels", () => {
    const many = [
      cand("face-oob", -5, 100, 0.1),
      cand("face-a", 100, 100, 0.2),
      cand("face-b", 200, 100, 0.3),
      cand("face-c", 300, 100, 0.4),
    ];
    const res = declutterEntityLabels(many, 800, 600, 2);
    expect(res.labels.map((l) => l.entityId)).toEqual(["face-a", "face-b"]);
    expect(res.total).toBe(4);
    expect(res.capped).toBe(true);
  });
});
