import { describe, expect, it } from "vitest";
import type { AddFaceAreaOp } from "./editOps";
import { faceAreaOutline, pairFaceAreas, type FaceAreaOutline } from "./faceArea";

const TOP = { origin: [3, 4, 5] as [number, number, number], normal: [0, 0, 2] as [number, number, number] };
const op = (more: Partial<AddFaceAreaOp>): AddFaceAreaOp => ({ op: "addFaceArea", face: "face-0", shape: "circle", ...more });
const outline = (more: Partial<AddFaceAreaOp>, plane = TOP): FaceAreaOutline => {
  const r = faceAreaOutline(op(more), plane);
  if (typeof r === "string") throw new Error(r);
  return r;
};

describe("faceAreaOutline", () => {
  it("moves a centre onto the face at right angles", () => {
    expect(outline({ center: [1, 2, 40], radius: 5 })).toEqual({ points: [[1, 2, 5]], radius: 5, area: 25 * Math.PI, centroid: [1, 2, 5] });
  });

  it("lays a rectangle out along the given direction", () => {
    const r = outline({ shape: "rectangle", center: [0, 0, 5], width: 10, height: 4, direction: [0, 1, 3] });
    expect(r.area).toBe(40);
    expect(Math.max(...r.points.map((p) => p[1]))).toBeCloseTo(5);
    expect(Math.max(...r.points.map((p) => p[0]))).toBeCloseTo(2);
    expect(Math.max(...outline({ shape: "rectangle", center: [0, 0, 5], width: 10, height: 4 }).points.map((p) => p[0]))).toBeCloseTo(5);
    expect(faceAreaOutline(op({ shape: "rectangle", center: [0, 0, 5], width: 10, height: 4, direction: [0, 0, 1] }), TOP)).toMatch(/right angles/);
  });

  it("measures a polygon in either sense and refuses an unusable one", () => {
    const l: [number, number, number][] = [[0, 0, 5], [10, 0, 5], [10, 5, 5], [5, 5, 5], [5, 10, 5], [0, 10, 5]];
    for (const points of [l, [...l].reverse()]) {
      const r = outline({ shape: "polygon", points });
      expect(r.area).toBeCloseTo(75);
      expect(r.centroid[0]).toBeCloseTo(25 / 6);
      expect(r.centroid[1]).toBeCloseTo(25 / 6);
    }
    const bad = (points: [number, number, number][]): unknown => faceAreaOutline(op({ shape: "polygon", points }), TOP);
    expect(bad([[0, 0, 5], [10, 10, 5], [10, 0, 5], [0, 10, 5]])).toMatch(/cross/);
    expect(bad([[0, 0, 5], [5, 5, 5], [10, 10, 5]])).toMatch(/one line/);
    expect(bad([[0, 0, 5], [0, 0, 9], [10, 10, 5]])).toMatch(/coincide/);
  });
});

describe("pairFaceAreas", () => {
  const a = op({ center: [0, 0, 5], radius: 5 }), b = op({ center: [9, 0, 5], radius: 2 });
  it("follows an area whose size changed, and keeps the others", () => {
    expect(pairFaceAreas([a, b], [{ ...a, radius: 9 }, b]).sort()).toEqual([[0, 0], [1, 1]]);
  });
  it("takes one that was removed for gone", () => {
    expect(pairFaceAreas([a, b], [b])).toEqual([[1, 0]]);
    expect(pairFaceAreas([a], [])).toEqual([]);
  });
});
