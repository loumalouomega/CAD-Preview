import { describe, expect, it } from "vitest";
import {
  averageFaceNormal,
  classifyWingFaces,
  validateWingStations,
  wingFromSectionsBatch,
} from "./wingFromSections";

describe("validateWingStations", () => {
  it("needs 2+ stations with strictly increasing spans", () => {
    expect(
      validateWingStations([{ span: 0, chord: 100, twist: 0, dihedral: 0, code: "0012" }])
    ).toBe("need at least 2 stations");
    expect(
      validateWingStations([
        { span: 0, chord: 100, twist: 0, dihedral: 0, code: "0012" },
        { span: 0, chord: 100, twist: 0, dihedral: 0, code: "0012" },
      ])
    ).toBe("station spans must be strictly increasing");
  });
  it("refuses bad chords and codes", () => {
    expect(
      validateWingStations([
        { span: 0, chord: 0, twist: 0, dihedral: 0, code: "0012" },
        { span: 1, chord: 100, twist: 0, dihedral: 0, code: "0012" },
      ])
    ).toBe("station chord must be a positive number");
    expect(
      validateWingStations([
        { span: 0, chord: 100, twist: 0, dihedral: 0, code: "0000" },
        { span: 1, chord: 100, twist: 0, dihedral: 0, code: "0012" },
      ])
    ).toBe("station code must be a four-digit NACA section with nonzero thickness");
  });
});

describe("wingFromSectionsBatch", () => {
  const stations = [
    { span: 0, chord: 1000, twist: 0, dihedral: 0, code: "2412" },
    { span: 500, chord: 700, twist: -2, dihedral: 50, code: "2412" },
    { span: 1000, chord: 400, twist: -4, dihedral: 120, code: "0012" },
  ];
  it("emits sections plus one loft with predicted contiguous edge sets", () => {
    const r = wingFromSectionsBatch(stations, { points: 30 }, 0);
    if (!("batch" in r)) throw new Error("unexpected");
    expect(r.batch.edgeSets).toEqual([
      ["edge-0", "edge-1"],
      ["edge-2", "edge-3"],
      ["edge-4", "edge-5"],
    ]);
    expect(r.batch.edgesPerSection).toBe(2);
    const kinds = r.batch.ops.map((o) => o.op);
    expect(kinds).toEqual(["addSpline", "addSpline", "addSpline", "addSpline", "addSpline", "addSpline", "loft"]);
    const loft = r.batch.ops[6];
    expect(loft).toMatchObject({ op: "loft", profileEdgeSets: r.batch.edgeSets, smoothing: true });
  });
  it("offsets stations by span and dihedral", () => {
    const r = wingFromSectionsBatch(stations, { points: 10 }, 4);
    if (!("batch" in r)) throw new Error("unexpected");
    expect(r.batch.edgeSets[0]).toEqual(["edge-4", "edge-5"]);
    const first = r.batch.ops[0];
    if (first.op !== "addSpline") throw new Error("unexpected");
    // All upper-spline points of station 0 sit at y = 0, station 1 at y = 500.
    expect(first.points.every((p) => p[1] === 0)).toBe(true);
    const third = r.batch.ops[2];
    if (third.op !== "addSpline") throw new Error("unexpected");
    expect(third.points.every((p) => p[1] === 500)).toBe(true);
  });
  it("uses 3 edges per section for a blunt TE", () => {
    const r = wingFromSectionsBatch(stations, { points: 10, teGap: 0.01 }, 0);
    if (!("batch" in r)) throw new Error("unexpected");
    expect(r.batch.edgesPerSection).toBe(3);
    expect(r.batch.edgeSets[2]).toEqual(["edge-6", "edge-7", "edge-8"]);
  });
  it("refuses more than 30 stations per surface (lost loft end caps)", () => {
    const r = wingFromSectionsBatch(stations, { points: 60 }, 0);
    expect(r).toEqual({
      error: "points must be an integer in [10, 30] (denser sections lose their end caps in the loft — see WingEmissionOptions)",
    });
  });
});

describe("averageFaceNormal", () => {
  it("recovers the normal of a unit quad", () => {
    const n = averageFaceNormal([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 1, 2, 0, 2, 3]);
    expect(n[2]).toBeGreaterThan(0);
    expect(n[0]).toBeCloseTo(0, 9);
    expect(n[1]).toBeCloseTo(0, 9);
  });
});

describe("classifyWingFaces", () => {
  const closed = [
    { id: "face-0", center: [500, 500, 74] as [number, number, number], normal: [0, 0, 1] as [number, number, number], area: 1 },
    { id: "face-1", center: [500, 500, 49] as [number, number, number], normal: [0, 0.1, -1] as [number, number, number], area: 1 },
    { id: "face-2", center: [500, 0, 18] as [number, number, number], normal: [0, -1, 0] as [number, number, number], area: 1 },
    { id: "face-3", center: [200, 1000, 121] as [number, number, number], normal: [0, 1, 0] as [number, number, number], area: 1 },
  ];
  it("names root/tip/upper/lower on a closed wing", () => {
    const r = classifyWingFaces(closed, false);
    expect(r.warnings).toEqual([]);
    expect(r.unclassified).toEqual([]);
    expect(new Map(r.parts.map((p) => [p.name, p.surfaces]))).toEqual(
      new Map([
        ["Root", ["face-2"]],
        ["Tip", ["face-3"]],
        ["Upper skin", ["face-0"]],
        ["Lower skin", ["face-1"]],
      ])
    );
  });
  it("warns instead of guessing on a wrong face count", () => {
    const r = classifyWingFaces(closed.slice(0, 3), false);
    expect(r.parts).toEqual([]);
    expect(r.unclassified).toHaveLength(3);
    expect(r.warnings).toHaveLength(1);
  });
  it("takes the trailing-edge strip on a blunt wing", () => {
    const blunt = [
      ...closed,
      { id: "face-4", center: [1000, 500, 60] as [number, number, number], normal: [1, 0, 0] as [number, number, number], area: 1 },
    ];
    const r = classifyWingFaces(blunt, true);
    expect(r.warnings).toEqual([]);
    expect(r.parts.find((p) => p.name === "Trailing edge")?.surfaces).toEqual(["face-4"]);
  });
  it("takes a twisted trailing-edge strip by largest |nx|, not a fixed gate", () => {
    // Live-measured normals on a washout/dihedral blunt wing: the strip is
    // (0.86, 0.51, 0.03) — an |nx| > 0.9 gate would miss it and its +z would
    // then break the skin count. The classifier must still name all 5 Parts.
    const twisted = [
      { id: "face-0", center: [500, 500, 74] as [number, number, number], normal: [-0.03, -0.06, 1] as [number, number, number], area: 1 },
      { id: "face-1", center: [500, 500, 49] as [number, number, number], normal: [0.03, 0.16, -1] as [number, number, number], area: 1 },
      { id: "face-2", center: [500, 0, 18] as [number, number, number], normal: [0, -1, 0] as [number, number, number], area: 1 },
      { id: "face-3", center: [200, 1000, 121] as [number, number, number], normal: [0, 1, 0] as [number, number, number], area: 1 },
      { id: "face-4", center: [1000, 500, 60] as [number, number, number], normal: [0.859, 0.512, 0.026] as [number, number, number], area: 1 },
    ];
    const r = classifyWingFaces(twisted, true);
    expect(r.warnings).toEqual([]);
    expect(r.unclassified).toEqual([]);
    expect(new Map(r.parts.map((p) => [p.name, p.surfaces]))).toEqual(
      new Map([
        ["Root", ["face-2"]],
        ["Tip", ["face-3"]],
        ["Trailing edge", ["face-4"]],
        ["Upper skin", ["face-0"]],
        ["Lower skin", ["face-1"]],
      ])
    );
  });
});
