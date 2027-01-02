import { absoluteAreas } from "./loopAreas";
import { signedDoubleAreas } from "kkss-common/node";

import { describe, it, expect } from "vitest";
import { signedArea2d, pointInPolygon, loopDepths, nestLoops, startClearOfOthers, type Loop2d } from "./loopNesting";

const square = (cx: number, cy: number, hw: number, hh: number, reversed = false): Loop2d => {
  const pts: [number, number][] = [
    [cx - hw, cy - hh],
    [cx + hw, cy - hh],
    [cx + hw, cy + hh],
    [cx - hw, cy + hh],
  ];
  return reversed ? [...pts].reverse() : pts;
};

describe("signedArea2d", () => {
  it("is positive for a counter-clockwise loop", () => {
    expect(signedArea2d(square(0, 0, 5, 3))).toBeCloseTo(60, 6);
  });
  it("is negative for a clockwise loop", () => {
    expect(signedArea2d(square(0, 0, 5, 3, true))).toBeCloseTo(-60, 6);
  });
});

describe("pointInPolygon", () => {
  const outer = square(0, 0, 5, 3);
  it("is true for a point inside", () => {
    expect(pointInPolygon([0, 0], outer)).toBe(true);
  });
  it("is false for a point outside", () => {
    expect(pointInPolygon([100, 100], outer)).toBe(false);
  });
});

describe("loopDepths / nestLoops — the letter O (one outer + one hole)", () => {
  const outer = square(0, 0, 5, 3);
  const hole = square(0, 0, 2, 1);

  it("gives the hole depth 1 and the outer depth 0", () => {
    expect(loopDepths([outer, hole])).toEqual([0, 1]);
  });

  it("groups into one region: outer with one hole", () => {
    const regions = nestLoops([outer, hole]);
    expect(regions).toEqual([{ outer: 0, holes: [1] }]);
  });

  it("nests regardless of input order", () => {
    const regions = nestLoops([hole, outer]);
    expect(regions).toEqual([{ outer: 1, holes: [0] }]);
  });
});

describe("nestLoops — the letter B (two holes in one outer)", () => {
  const outer = square(0, 0, 5, 5);
  const holeTop = square(0, 2, 2, 1.5);
  const holeBottom = square(0, -2, 2, 1.5);

  it("assigns both holes to the same outer", () => {
    const regions = nestLoops([outer, holeTop, holeBottom]);
    expect(regions).toHaveLength(1);
    expect(regions[0].outer).toBe(0);
    expect(regions[0].holes.sort()).toEqual([1, 2]);
  });
});

describe("nestLoops — an island inside a counter (depth 2, like an registered-trademark glyph)", () => {
  const outer = square(0, 0, 10, 10);
  const counter = square(0, 0, 6, 6);
  const island = square(0, 0, 2, 2);

  it("starts a second region at the island (even depth)", () => {
    expect(loopDepths([outer, counter, island])).toEqual([0, 1, 2]);
    const regions = nestLoops([outer, counter, island]);
    expect(regions).toHaveLength(2);
    const byOuter = new Map(regions.map((r) => [r.outer, r.holes]));
    expect(byOuter.get(0)).toEqual([1]);
    expect(byOuter.get(2)).toEqual([]);
  });
});

describe("nestLoops — two disjoint outers (two separate letters)", () => {
  const a = square(-10, 0, 3, 3);
  const b = square(10, 0, 3, 3);

  it("produces two regions, each with no holes", () => {
    const regions = nestLoops([a, b]);
    expect(regions).toHaveLength(2);
    expect(regions.every((r) => r.holes.length === 0)).toBe(true);
  });
});

describe("nestLoops — degenerate loops are dropped, never crash", () => {
  it("ignores a loop with fewer than 3 points", () => {
    const outer = square(0, 0, 5, 3);
    const degenerate: Loop2d = [[0, 0], [1, 1]];
    const regions = nestLoops([outer, degenerate]);
    expect(regions).toEqual([{ outer: 0, holes: [] }]);
  });

  it("ignores a zero-area (collinear) loop", () => {
    const outer = square(0, 0, 5, 3);
    const collinear: Loop2d = [[0, 0], [1, 0], [2, 0]];
    const regions = nestLoops([outer, collinear]);
    expect(regions).toEqual([{ outer: 0, holes: [] }]);
  });

  it("returns no regions for an all-degenerate input", () => {
    expect(nestLoops([[[0, 0], [1, 1]]])).toEqual([]);
  });
});

it("batches large loops without changing degenerate or failure semantics", () => {
  const rings = Array.from({ length: 5000 }, (_, i) => square(i, 1, 2, 1, !!(i % 2)));
  const expected = rings.map(l => Math.abs(signedArea2d(l)));
  let calls = 0;
  expect(absoluteAreas(rings, (xy, offsets) => {
    calls++;
    expect(offsets[1]).toBe(4);
    return signedDoubleAreas(xy, offsets);
  })).toEqual(expected);
  expect(calls).toBe(1);
  expect(absoluteAreas(rings, () => { throw new RangeError(); })).toEqual(expected);
  expect(absoluteAreas([[], ...rings], signedDoubleAreas)).toEqual([0, ...expected]);
});

describe("outline sweep", () => {
  it("preserves half-open ray tests at signed zero and bounding edges", () => {
    const box = square(1, 1, 1, 1);
    for (const ring of [box, [...box].reverse()]) {
      expect(pointInPolygon([-Number.EPSILON, 1], ring)).toBe(false);
      expect(pointInPolygon([-0, 1], ring)).toBe(true);
      expect(pointInPolygon([1, 0], ring)).toBe(true);
      expect(pointInPolygon([2, 1], ring)).toBe(false);
      expect(pointInPolygon([1, 2], ring)).toBe(false);
      const left: Loop2d = [[-0, 1], [0.2, 0.8], [0.2, 1.2]];
      const right: Loop2d = [[2, 1], [1.8, 0.8], [1.8, 1.2]];
      expect(loopDepths([left, ring, right])).toEqual([1, 0, 0]);
    }
  });

  it("matches exhaustive containment on shuffled, concave and crossing outlines", () => {
    const loops: Loop2d[] = [
      [[0, 0], [20, 0], [20, 4], [4, 4], [4, 20], [0, 20]],
      square(10, 10, 1, 1), square(2, 12, 1, 1), [],
    ];
    for (let i = 0; i < 80; i++) {
      const x = 40 + (i * 13) % 39, y = (i * 7) % 23;
      loops.push(square(x, y, 1, 1, true), square(x, y, 3 + i % 4, 5));
    }
    const areas = loops.map(loop => Math.abs(signedArea2d(loop)));
    const containers = loops.map((loop, i) => loops.flatMap((other, j) =>
      areas[i] && areas[j] > areas[i] && pointInPolygon(loop[0], other) ? [j] : []));
    const depths = containers.map((ids, i) => areas[i] ? ids.length : -1);
    expect(loopDepths(loops)).toEqual(depths);
    const holes = loops.map(() => [] as number[]);
    for (const [i, ids] of containers.entries()) {
      if (depths[i] % 2 !== 1) continue;
      const owner = ids.filter(j => depths[j] === depths[i] - 1).sort((a, b) => areas[a] - areas[b])[0];
      if (owner !== undefined) holes[owner].push(i);
    }
    expect(nestLoops(loops)).toEqual(depths.flatMap((depth, i) =>
      depth % 2 === 0 ? [{ outer: i, holes: holes[i] }] : []));
  });
});

describe("startClearOfOthers: loops that touch", () => {
  const square: Loop2d = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const round = (x: number, y: number, r: number, from: number): Loop2d => Array.from({ length: 32 }, (_, k) => [x + r * Math.cos(from + (k * Math.PI) / 16), y + r * Math.sin(from + (k * Math.PI) / 16)] as const);

  it("keeps a hole a hole where it reaches the outline, whichever point comes first", () => {
    for (let k = 0; k < 32; k++) {
      // Touches the top side, and the two holes touch each other.
      const loops = startClearOfOthers([square, round(3, 8, 2, (k * Math.PI) / 16), round(6, 8, 1, Math.PI + (k * Math.PI) / 16)]);
      expect(nestLoops(loops)).toEqual([{ outer: 0, holes: [1, 2] }]);
    }
  });

  it("only changes where a loop starts", () => {
    const [same, hole] = startClearOfOthers([square, [[5, 0], [6, 1], [5, 2], [4, 1]]]);
    expect(signedArea2d(hole!)).toBe(signedArea2d([[5, 0], [6, 1], [5, 2], [4, 1]]));
    expect(hole![0]).toEqual([5, 2]);
    expect([...same!].sort()).toEqual([...square].sort());
    expect(startClearOfOthers([square])).toEqual([square]);
  });
});
