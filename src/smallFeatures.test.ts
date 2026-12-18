import { describe, expect, it } from "vitest";
import {
  buildSmallFeatureReport,
  type SmallFeatureEdgeFact,
  type SmallFeatureFaceFact,
} from "./smallFeatures";

const face = (over: Partial<SmallFeatureFaceFact> & { id: string }): SmallFeatureFaceFact => ({
  solidIds: ["solid-0"],
  kind: "plane",
  area: 100,
  bboxDiagonal: 10,
  ...over,
});

describe("buildSmallFeatureReport", () => {
  it("defaults the requested size to bboxDiagonal / 20 and reports the mode", () => {
    const r = buildSmallFeatureReport([], [], 100);
    expect(r.requestedSizeMode).toBe("default");
    expect(r.requestedSize).toBe(5);
    expect(r.thresholds).toEqual({
      holeDiameterLessThan: 5,
      filletRadiusLessThan: 5,
      smallFaceAreaLessThan: 25,
      shortEdgeLengthLessThan: 2.5,
    });
    expect(buildSmallFeatureReport([], [], 100, { sizeMax: 8 })).toMatchObject({
      requestedSizeMode: "explicit",
      requestedSize: 8,
    });
    expect(() => buildSmallFeatureReport([], [], 0)).toThrow(/positive sizeMax/);
  });

  it("groups cylinder faces by size/axis and filters rows strictly below the requested size", () => {
    const faces = [
      face({ id: "face-0", kind: "cylinder", radius: 2, axisDirection: [0, 0, 1], area: 12 }),
      face({ id: "face-1", kind: "cylinder", radius: 2, axisDirection: [0, 0, -1], area: 12 }),
      face({ id: "face-2", kind: "cylinder", radius: 2.5, axisDirection: [0, 0, 1], area: 20 }),
      face({ id: "face-3", kind: "cylinder", radius: -1, axisDirection: [0, 0, 1], area: 20 }),
    ];
    const r = buildSmallFeatureReport(faces, [], 100, { sizeMax: 5 });
    const holes = r.candidates.filter((c) => c.kind === "hole");
    expect(holes).toHaveLength(1);
    expect(holes[0]).toMatchObject({
      id: "hole:face-0",
      faceIds: ["face-0", "face-1"],
      solidIds: ["solid-0"],
      count: 2,
      diameter: 4,
      radius: 2,
      axis: [0, 0, 1],
      characteristicSize: 4,
      sizeRatio: 1.25,
      // area 24 / 25 -> ceil 1
      estimatedElements: 1,
    });
    expect(r.counts.hole).toBe(2);
    expect(r.warnings.some((w) => /face-3.*non-physical/.test(w))).toBe(true);
    // The equal-diameter row (face-2: diameter 5 == requested) is not a candidate.
    expect(holes.flatMap((h) => h.faceIds)).not.toContain("face-2");
  });

  it("classifies torus fillets and small faces without double counting", () => {
    const faces = [
      face({ id: "face-0", kind: "torus", radius: 1, area: 8 }),
      face({ id: "face-1", kind: "torus", radius: 5, area: 100 }),
      face({ id: "face-2", kind: "plane", area: 4 }), // sqrt 2 -> ratio 2.5
      face({ id: "face-3", kind: "plane", area: 25 }), // exactly threshold: excluded
      face({ id: "face-4", kind: "plane", area: 100 }),
    ];
    const r = buildSmallFeatureReport(faces, [], 100, { sizeMax: 5 });
    const fillets = r.candidates.filter((c) => c.kind === "fillet");
    expect(fillets).toEqual([
      expect.objectContaining({
        id: "fillet:face-0",
        faceIds: ["face-0"],
        characteristicSize: 1,
        sizeRatio: 5,
        radius: 1,
        area: 8,
        estimatedElements: 1,
      }),
    ]);
    const small = r.candidates.filter((c) => c.kind === "smallFace");
    expect(small).toEqual([
      expect.objectContaining({
        id: "smallFace:face-2",
        faceIds: ["face-2"],
        characteristicSize: 2,
        sizeRatio: 2.5,
        area: 4,
        estimatedElements: 1,
      }),
    ]);
    expect(r.counts).toEqual({ hole: 0, fillet: 1, smallFace: 1, shortEdge: 0 });
    expect(r.candidates.map((c) => c.kind)).toEqual(["fillet", "smallFace"]);
  });

  it("aggregates short edges below half the requested size, caps the id list, and ranks the group", () => {
    const edges: SmallFeatureEdgeFact[] = [
      { id: "edge-2", length: 2 },
      { id: "edge-1", length: 0.5 },
      { id: "edge-3", length: 2.5 }, // exactly threshold: excluded
      { id: "edge-4", length: 9 },
    ];
    const r = buildSmallFeatureReport([], edges, 100, { sizeMax: 5, maxShortEdges: 1 });
    expect(r.counts.shortEdge).toBe(2);
    expect(r.shortEdges).toMatchObject({
      count: 2,
      edgeIds: ["edge-1"],
      truncated: true,
      minLength: 0.5,
      maxLength: 2,
      threshold: 2.5,
    });
    expect(r.shortEdges.totalLength).toBe(2.5);
    expect(r.warnings.some((w) => /short edge id\(s\) were omitted/.test(w))).toBe(true);
    const group = r.candidates.find((c) => c.kind === "shortEdge")!;
    expect(group).toMatchObject({
      id: "shortEdge:group",
      count: 2,
      edgeIds: ["edge-1"],
      characteristicSize: 1.25,
      sizeRatio: 4,
      estimatedElements: 1,
    });
    expect(r.candidates[0].kind).toBe("shortEdge");
  });

  it("ranks deterministic candidates by sizeRatio, then estimatedElements, and caps the list loudly", () => {
    const faces = [
      face({ id: "face-0", kind: "plane", area: 9 }), // ratio 5/3 = 1.667
      face({ id: "face-1", kind: "plane", area: 4 }), // ratio 2.5
      face({ id: "face-2", kind: "plane", area: 4 }), // tie, higher id
    ];
    const all = buildSmallFeatureReport(faces, [], 100, { sizeMax: 5 });
    expect(all.candidates.map((c) => c.id)).toEqual(["smallFace:face-1", "smallFace:face-2", "smallFace:face-0"]);
    const capped = buildSmallFeatureReport(faces, [], 100, { sizeMax: 5, maxCandidates: 1 });
    expect(capped.reported).toBe(1);
    expect(capped.truncatedCandidates).toBe(2);
    expect(capped.candidateCount).toBe(3);
    expect(capped.warnings.some((w) => /top 1 of 3 candidate/.test(w))).toBe(true);
  });
});
