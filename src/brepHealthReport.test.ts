import { describe, expect, it } from "vitest";
import { capFreeBoundaries, capIssues, classifySelfIntersectionPairs, MAX_REPORTED_FREE_BOUNDARIES, MAX_REPORTED_ISSUES, MAX_REPORTED_SELF_PAIRS, statusNameTable, statusNames, summarizeBrepHealth, type BrepHealthReport, type SelfIntersectionInput } from "./brepHealthReport";

const ENUM = {
  values: {},
  BRepCheck_NoError: { value: 0 },
  BRepCheck_FreeEdge: { value: 13 },
  BRepCheck_NotClosed: { value: 28 },
  notAStatus: { value: 99 },
};

describe("brepHealthReport", () => {
  it("builds a value→name table from the bound enum", () => {
    const t = statusNameTable(ENUM);
    expect(t[0]).toBe("NoError");
    expect(t[28]).toBe("NotClosed");
    expect(t[99]).toBeUndefined();
  });

  it("drops NoError, de-duplicates, keeps unknowns as #n", () => {
    const t = statusNameTable(ENUM);
    expect(statusNames([0, 28, 13, 28, 0, 42], t)).toEqual(["NotClosed", "FreeEdge", "#42"]);
    expect(statusNames([0, 0], t)).toEqual([]);
  });

  it("caps the issue list", () => {
    const many = Array.from({ length: MAX_REPORTED_ISSUES + 5 }, (_, i) => ({ id: `edge-${i}`, statuses: [], valid: false }));
    expect(capIssues(many)).toHaveLength(MAX_REPORTED_ISSUES);
    expect(capIssues(many.slice(0, 3))).toHaveLength(3);
  });

  it("summarizes facts, never a pass/fail of its own", () => {
    const base: BrepHealthReport = { valid: true, counters: null, openBoundaryEdgeCount: 0, freeBoundaries: null, freeBoundaryCount: null, solids: [], issues: [], issueCount: 0, analyzedSubshapes: 1, selfIntersection: null, elapsedMs: 1 };
    expect(summarizeBrepHealth(base)).toBe("valid per BRepCheck");
    expect(summarizeBrepHealth({ ...base, valid: false, issueCount: 5, openBoundaryEdgeCount: 4 })).toBe(
      "INVALID per BRepCheck · 5 subshape issue(s) · 4 open-boundary edge(s)"
    );
    expect(
      summarizeBrepHealth({
        ...base,
        openBoundaryEdgeCount: 48,
        freeBoundaries: [{ closed: true, edgeCount: 4, length: 8 }, { closed: false, edgeCount: 2, length: 3 }],
        freeBoundaryCount: 2,
        solids: [{ solidId: "solid-0", valid: true, shellCount: 1, openShellCount: 0, openBoundaryEdgeCount: 0, signedVolume: -5 }],
      })
    ).toBe("valid per BRepCheck · 48 open-boundary edge(s) · 2 free boundaries (1 closed) · 1 reversed solid(s)");
  });

  it("caps free boundaries with closed wires first", () => {
    const wires = Array.from({ length: MAX_REPORTED_FREE_BOUNDARIES + 5 }, (_, i) => ({ closed: i % 2 === 1, edgeCount: 1, length: i }));
    const capped = capFreeBoundaries(wires);
    expect(capped).toHaveLength(MAX_REPORTED_FREE_BOUNDARIES);
    expect(capped[0].closed).toBe(true);
    expect(capFreeBoundaries(wires.slice(0, 2)).map((w) => w.closed)).toEqual([true, false]);
  });

  it("summarizes a sampled crossing without judging it", () => {
    const base: BrepHealthReport = { valid: true, counters: null, openBoundaryEdgeCount: 0, freeBoundaries: null, freeBoundaryCount: null, solids: [], issues: [], issueCount: 0, analyzedSubshapes: 1, elapsedMs: 1, selfIntersection: null };
    expect(summarizeBrepHealth(base)).toBe("valid per BRepCheck");
    const crossed: BrepHealthReport = {
      ...base,
      selfIntersection: {
        sampled: true, linearDeflection: 0.1, checkedTriangles: 4, rawPairs: 1,
        counts: { meshNeighbours: 0, sameFace: 0, sharedEdge: 0, crossSolid: 0, coplanarIntra: 0, transverseIntra: 1 },
        facePairs: ["face-0<->face-1"], facePairCount: 1,
        conformity: { conforming: true, numPartialOverlaps: 0, numUnweldedFacets: 0, numBoundaryFacets: 0, numNonManifoldFacets: 0 },
      },
    };
    expect(summarizeBrepHealth(crossed)).toBe("valid per BRepCheck · 1 self-intersecting face pair(s) (sampled)");
  });
});

/** Two unit-square triangles crossing transversely: t0 in z=0, t1 in y=0.
 * t0: (0,0,0) (2,0,0) (0,2,0); t1: (1,-1,-1) (1,-1,1) (1,1,0). They meet
 * around (1,0,0) with perpendicular normals — a genuine crossing. */
function crossingMesh(): { points: Float64Array; triVerts: number[][] } {
  const points = new Float64Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 1, -1, -1, 1, -1, 1, 1, 1, 0]);
  return { points, triVerts: [[0, 1, 2], [3, 4, 5]] };
}

function selfInput(over: Partial<SelfIntersectionInput> & { points: Float64Array; triVerts: number[][]; pairs: ArrayLike<number> }): SelfIntersectionInput {
  return {
    faceOfTri: [0, 1],
    solidOfFace: [0, 0],
    faceIds: ["face-0", "face-1"],
    weldedTris: new Uint32Array([0, 1, 2, 3, 4, 5]),
    sharedEdgeKeys: new Set<string>(),
    ...over,
  };
}

describe("classifySelfIntersectionPairs", () => {
  it("keeps a transverse same-solid crossing and names the face pair", () => {
    const { points, triVerts } = crossingMesh();
    const r = classifySelfIntersectionPairs(selfInput({ points, triVerts, pairs: [0, 1] }));
    expect(r.rawPairs).toBe(1);
    expect(r.counts.transverseIntra).toBe(1);
    expect(r.facePairs).toEqual(["face-0<->face-1"]);
    expect(r.facePairCount).toBe(1);
  });

  it("labels a same-face transverse crossing without dropping it", () => {
    const { points, triVerts } = crossingMesh();
    const r = classifySelfIntersectionPairs(
      selfInput({ points, triVerts, pairs: [0, 1], faceOfTri: [0, 0], faceIds: ["face-0"] })
    );
    expect(r.counts.sameFace).toBe(1);
    expect(r.facePairs).toEqual(["face-0<->face-0(same-face)"]);
    expect(r.facePairCount).toBe(1);
  });

  it("drops mesh neighbours: triangles sharing a welded vertex never count", () => {
    const { points, triVerts } = crossingMesh();
    const r = classifySelfIntersectionPairs(
      selfInput({ points, triVerts, pairs: [0, 1], weldedTris: new Uint32Array([0, 1, 2, 2, 3, 4]) })
    );
    expect(r.counts.meshNeighbours).toBe(1);
    expect(r.facePairCount).toBe(0);
  });

  it("drops B-rep-shared edges, cross-solid interference and coplanar contacts", () => {
    const { points, triVerts } = crossingMesh();
    const shared = classifySelfIntersectionPairs(
      selfInput({ points, triVerts, pairs: [0, 1], sharedEdgeKeys: new Set(["0:1"]) })
    );
    expect(shared.counts.sharedEdge).toBe(1);
    expect(shared.facePairCount).toBe(0);
    const cross = classifySelfIntersectionPairs(
      selfInput({ points, triVerts, pairs: [0, 1], solidOfFace: [0, 1] })
    );
    expect(cross.counts.crossSolid).toBe(1);
    expect(cross.facePairCount).toBe(0);
    // A coplanar copy of t0 shifted +1 in z: parallel normals, same solid.
    const flat = new Float64Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 2, 0, 1, 0, 2, 1]);
    const coplanar = classifySelfIntersectionPairs(
      selfInput({ points: flat, triVerts: [[0, 1, 2], [3, 4, 5]], pairs: [0, 1] })
    );
    expect(coplanar.counts.coplanarIntra).toBe(1);
    expect(coplanar.facePairCount).toBe(0);
  });

  it("a coplanar same-face duplicate never counts, even off the neighbour weld", () => {
    const flat = new Float64Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 2, 0, 1, 0, 2, 1]);
    const r = classifySelfIntersectionPairs(
      selfInput({ points: flat, triVerts: [[0, 1, 2], [3, 4, 5]], pairs: [0, 1], faceOfTri: [0, 0], faceIds: ["face-0"] })
    );
    expect(r.facePairCount).toBe(0);
  });

  it("caps the face-pair list but keeps the true count", () => {
    const total = MAX_REPORTED_SELF_PAIRS + 5;
    const coords: number[] = [];
    const tris: number[][] = [];
    const faceOfTri: number[] = [];
    const faceIds: string[] = [];
    const pairs: number[] = [];
    for (let k = 0; k < total; k++) {
      const b = coords.length / 3;
      const ox = 10 * k;
      coords.push(ox, 0, 0, ox + 2, 0, 0, ox, 2, 0, ox + 1, -1, -1, ox + 1, -1, 1, ox + 1, 1, 0);
      tris.push([b, b + 1, b + 2], [b + 3, b + 4, b + 5]);
      faceOfTri.push(2 * k, 2 * k + 1);
      faceIds.push(`face-${2 * k}`, `face-${2 * k + 1}`);
      pairs.push(2 * k, 2 * k + 1);
    }
    const welded = new Uint32Array(tris.length * 3);
    for (let i = 0; i < welded.length; i++) welded[i] = i;
    const r = classifySelfIntersectionPairs(
      selfInput({ points: new Float64Array(coords), triVerts: tris, pairs, faceOfTri, faceIds, solidOfFace: faceIds.map(() => 0), weldedTris: welded })
    );
    expect(r.counts.transverseIntra).toBe(total);
    expect(r.facePairs).toHaveLength(MAX_REPORTED_SELF_PAIRS);
    expect(r.facePairCount).toBe(total);
  });
});
