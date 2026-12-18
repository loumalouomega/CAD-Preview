import { describe, expect, it } from "vitest";
import {
  DEFAULT_DETAIL_EDGE_AREA_RATIO,
  DETAIL_EDGE_MAX_FACE_EXTENT_RATIO,
  isDetailEdgeFacts,
  normalizeDetailEdgeAreaRatio,
} from "./detailEdges";

const small = {
  straight: true,
  faceAreaA: 10,
  faceAreaB: 20,
  faceDiagA: 5,
  faceDiagB: 6,
  modelDiag: 100,
};
// minArea / diag² = 10 / 10000 = 0.001 < default 0.01

describe("small-detail edge criterion", () => {
  it("classifies a straight edge between small faces under the default threshold", () => {
    expect(isDetailEdgeFacts(small)).toBe(true);
    expect(DEFAULT_DETAIL_EDGE_AREA_RATIO).toBe(0.01);
    expect(DETAIL_EDGE_MAX_FACE_EXTENT_RATIO).toBe(0.1);
  });

  it("never classifies a curved edge (the safety-by-construction guard for circular hole rims)", () => {
    expect(isDetailEdgeFacts({ ...small, straight: false })).toBe(false);
  });

  it("excludes an edge touching a face larger than 10% of the model diagonal", () => {
    expect(isDetailEdgeFacts({ ...small, faceDiagA: 11 })).toBe(false);
    expect(isDetailEdgeFacts({ ...small, faceDiagB: 10.0001 })).toBe(false);
    // exactly at the guard is allowed, and area still decides
    expect(isDetailEdgeFacts({ ...small, faceDiagA: 10, faceDiagB: 10 })).toBe(true);
  });

  it("uses the smaller adjacent face's area and applies the threshold strictly", () => {
    expect(isDetailEdgeFacts({ ...small, faceAreaA: 100, faceAreaB: 100 }, 0.01)).toBe(false); // 100/10000 = 0.01, not below
    expect(isDetailEdgeFacts({ ...small, faceAreaA: 99, faceAreaB: 100 }, 0.01)).toBe(true);
    expect(isDetailEdgeFacts({ ...small, faceAreaA: 1, faceAreaB: 200 }, 0.0001)).toBe(false); // 1/10000 = 0.0001, not below
    expect(isDetailEdgeFacts({ ...small, faceAreaA: 1, faceAreaB: 200 }, 0.00011)).toBe(true);
  });

  it("treats a zero threshold as disabled and rejects non-finite / non-positive geometry", () => {
    expect(isDetailEdgeFacts(small, 0)).toBe(false);
    expect(isDetailEdgeFacts({ ...small, modelDiag: 0 })).toBe(false);
    expect(isDetailEdgeFacts({ ...small, faceDiagA: NaN })).toBe(false);
    expect(isDetailEdgeFacts({ ...small, faceAreaA: Infinity })).toBe(false);
  });

  it("normalizes the setting tolerantly", () => {
    expect(normalizeDetailEdgeAreaRatio(0.05)).toBe(0.05);
    expect(normalizeDetailEdgeAreaRatio(0)).toBe(0);
    expect(normalizeDetailEdgeAreaRatio("nope")).toBe(DEFAULT_DETAIL_EDGE_AREA_RATIO);
    expect(normalizeDetailEdgeAreaRatio(-1)).toBe(DEFAULT_DETAIL_EDGE_AREA_RATIO);
    expect(normalizeDetailEdgeAreaRatio(NaN)).toBe(DEFAULT_DETAIL_EDGE_AREA_RATIO);
  });
});
