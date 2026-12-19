import { describe, it, expect } from "vitest";
import { pairMidFaces, midSurfacePartsFromFact, midSurfacePartsNote, type MidFaceFact, type V3 } from "./midSurface";

const rectZ = (z: number, x0: number, x1: number, y0: number, y1: number): V3[] =>
  [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
const plane = (faceId: string, normal: V3, origin: V3, nodes: V3[], wires = 1): MidFaceFact =>
  ({ faceId, kind: "plane", normal, origin, nodes, wires });
const cyl = (faceId: string, radius: number, axisLoc: V3): MidFaceFact => ({
  faceId, kind: "cylinder", radius, axisLoc, axisDir: [0, 1, 0], thetaRad: Math.PI / 2,
  nodes: [[axisLoc[0], 0, axisLoc[2] + radius], [axisLoc[0], 20, axisLoc[2] + radius]], wires: 1,
});

describe("pairMidFaces", () => {
  it("plate: top/bottom pair at t=2, sides unpaired (thin rule)", () => {
    const faces: MidFaceFact[] = [
      plane("face-0", [0, 0, 1], [0, 0, 2], rectZ(2, 0, 40, 0, 30)),
      plane("face-1", [0, 0, 1], [0, 0, 0], rectZ(0, 0, 40, 0, 30)),
      plane("face-2", [1, 0, 0], [0, 0, 0], [[0, 0, 0], [0, 30, 0], [0, 30, 2], [0, 0, 2]]),
      plane("face-3", [1, 0, 0], [40, 0, 0], [[40, 0, 0], [40, 30, 0], [40, 30, 2], [40, 0, 2]]),
    ];
    const pairs = pairMidFaces(faces, { min: [0, 0, 0], max: [40, 30, 2] });
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ a: "face-0", b: "face-1", thicknessMm: 2, kind: "plane" });
  });

  it("block 3x4x5: no pairs under the thin rule", () => {
    const faces: MidFaceFact[] = [
      plane("face-0", [1, 0, 0], [0, 0, 0], [[0, 0, 0], [0, 4, 0], [0, 4, 5], [0, 0, 5]]),
      plane("face-1", [1, 0, 0], [3, 0, 0], [[3, 0, 0], [3, 4, 0], [3, 4, 5], [3, 0, 5]]),
      plane("face-2", [0, 1, 0], [0, 0, 0], [[0, 0, 0], [3, 0, 0], [3, 0, 5], [0, 0, 5]]),
      plane("face-3", [0, 1, 0], [0, 4, 0], [[0, 4, 0], [3, 4, 0], [3, 4, 5], [0, 4, 5]]),
      plane("face-4", [0, 0, 1], [0, 0, 0], rectZ(0, 0, 3, 0, 4)),
      plane("face-5", [0, 0, 1], [0, 0, 5], rectZ(5, 0, 3, 0, 4)),
    ];
    expect(pairMidFaces(faces, { min: [0, 0, 0], max: [3, 4, 5] })).toEqual([]);
  });

  it("L-bracket: two plane walls + bend pair; end faces excluded by the thin rule", () => {
    const faces: MidFaceFact[] = [
      plane("face-0", [0, 0, 1], [0, 0, 0], rectZ(0, 5, 50, 0, 20)), // bottom outer
      plane("face-1", [0, 0, 1], [0, 0, 2], rectZ(2, 5, 50, 0, 20)), // bottom inner
      plane("face-2", [1, 0, 0], [0, 0, 0], [[0, 0, 5], [0, 20, 5], [0, 20, 40], [0, 0, 40]]), // vertical outer
      plane("face-3", [1, 0, 0], [2, 0, 0], [[2, 0, 5], [2, 20, 5], [2, 20, 40], [2, 0, 40]]), // vertical inner
      plane("face-4", [0, 1, 0], [0, 0, 0], [[5, 0, 0], [50, 0, 0], [50, 0, 2], [5, 0, 2]]), // end cap (small)
      plane("face-5", [0, 1, 0], [0, 20, 0], [[5, 20, 0], [50, 20, 0], [50, 20, 2], [5, 20, 2]]),
      cyl("face-6", 5, [5, 0, 5]),
      cyl("face-7", 3, [5, 0, 5]),
    ];
    const pairs = pairMidFaces(faces, { min: [0, 0, 0], max: [50, 20, 40] });
    expect(pairs).toHaveLength(3);
    expect(pairs.map((p) => p.kind).sort()).toEqual(["cylinder", "plane", "plane"]);
    const bend = pairs.find((p) => p.kind === "cylinder")!;
    expect(bend).toMatchObject({ outer: "face-6", inner: "face-7", thicknessMm: 2 });
    const bottom = pairs.find((p) => p.a === "face-0")!;
    expect(bottom.inner).toBe("face-1");
  });

  it("variable thickness: walls pair at their own t", () => {
    const faces: MidFaceFact[] = [
      plane("face-0", [0, 0, 1], [0, 0, 0], rectZ(0, 6, 50, 0, 20)),
      plane("face-1", [0, 0, 1], [0, 0, 2], rectZ(2, 6, 50, 0, 20)),
      plane("face-2", [1, 0, 0], [0, 0, 0], [[0, 0, 5], [0, 20, 5], [0, 20, 40], [0, 0, 40]]),
      plane("face-3", [1, 0, 0], [3, 0, 0], [[3, 0, 5], [3, 20, 5], [3, 20, 40], [3, 0, 40]]),
    ];
    const pairs = pairMidFaces(faces, { min: [0, 0, 0], max: [50, 20, 40] });
    expect(pairs.map((p) => p.thicknessMm).sort()).toEqual([2, 3]);
  });

  it("builds one auto-Part spec per distinct thickness group", () => {
    const specs = midSurfacePartsFromFact({
      op: 1,
      groups: [
        { thicknessMm: 2, faces: ["face-10", "face-11"] },
        { thicknessMm: 2.5, faces: ["face-12"] },
      ],
      faceThickness: { "face-10": 2, "face-11": 2, "face-12": 2.5 },
    });
    expect(specs).toEqual([
      { name: "Mid-surface 2 mm", surfaces: ["face-10", "face-11"], thicknessMm: 2 },
      { name: "Mid-surface 2.5 mm", surfaces: ["face-12"], thicknessMm: 2.5 },
    ]);
    expect(midSurfacePartsNote(2)).toMatch(/Auto-created 2 mid-surface Part/);
  });

  it("multi-wire faces never pair (tube end annuli)", () => {
    const annulus = (faceId: string, z: number): MidFaceFact => ({
      faceId, kind: "plane", normal: [0, 0, 1], origin: [0, 0, z], wires: 2,
      nodes: rectZ(z, 0, 40, 0, 40),
    });
    const pairs = pairMidFaces([annulus("face-0", 0), annulus("face-1", 30)], { min: [0, 0, 0], max: [40, 40, 30] });
    expect(pairs).toEqual([]);
  });
});
