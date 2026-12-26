import { describe, expect, it } from "vitest";
import { BALLOON, balloonSegments, placeBalloons, segmentsCross, visiblePoint } from "./sheetBalloons";

describe("sheet balloons", () => {
  it("places balloons in a row with no leader crossing another", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 50; run++) {
      const anchors = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, anchor: [random() * 80, 20 + random() * 60] as [number, number] }));
      const placed = placeBalloons(anchors, 40, 0);
      expect(placed.map((b) => b.number).sort((a, b) => a - b)).toEqual(anchors.map((a) => a.number));
      for (const p of placed) {
        for (const q of placed) if (p !== q) expect(segmentsCross(p.anchor, p.centre, q.anchor, q.centre)).toBe(false);
      }
    }
  });

  it("stops the leader at the circle", () => {
    const [balloon] = placeBalloons([{ number: 1, anchor: [0, 50] }], 0, 0);
    const leader = balloonSegments(balloon).slice(-1)[0];
    expect(leader[1]).toEqual([0, BALLOON.radius]);
  });

  it("finds a visible point, and none for a Part behind another", () => {
    // Two squares facing +z: a small one at z=0 behind a large one at z=1.
    const square = (s: number, z: number) => [-s, -s, z, s, -s, z, s, s, z, -s, s, z];
    const positions = Float32Array.from([...square(1, 0), ...square(2, 1)]);
    const behind = Uint32Array.from([0, 1, 2, 0, 2, 3]);
    const front = Uint32Array.from([4, 5, 6, 4, 6, 7]);
    const all = Uint32Array.from([...behind, ...front]);
    expect(visiblePoint(positions, all, behind, [0, 0, 1])).toBeUndefined();
    expect(visiblePoint(positions, all, front, [0, 0, 1])![2]).toBeCloseTo(1);
  });
});
