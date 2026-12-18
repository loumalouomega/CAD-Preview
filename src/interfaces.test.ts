import { describe, expect, it } from "vitest";
import {
  classifyInterfaceContact,
  summarizeInterfaceReport,
  type InterfacePair,
} from "./interfaces";

describe("classifyInterfaceContact", () => {
  it("filters known non-opposing pairs and classifies coincident contacts", () => {
    expect(classifyInterfaceContact({ gap: 0, antiParallel: false, interior: true, bothVertices: false })).toBeNull();
    expect(classifyInterfaceContact({ gap: 0, antiParallel: true, interior: true, bothVertices: false })).toBe("coincident-area");
    // Interior wins over vertex when both somehow hold (a face corner cannot be interior, but deterministic anyway).
    expect(classifyInterfaceContact({ gap: 0, antiParallel: true, interior: true, bothVertices: true })).toBe("coincident-area");
    expect(classifyInterfaceContact({ gap: 0, antiParallel: true, interior: false, bothVertices: true })).toBe("point-graze");
    expect(classifyInterfaceContact({ gap: 0, antiParallel: true, interior: false, bothVertices: false })).toBe("line");
  });

  it("accepts null normals (unknown surface kinds) and leaves the coincident boundary at the epsilon", () => {
    expect(classifyInterfaceContact({ gap: 0, antiParallel: null, interior: false, bothVertices: false })).toBe("line");
    expect(classifyInterfaceContact({ gap: 1e-4, antiParallel: true, interior: true, bothVertices: false })).toBe("coincident-area");
    expect(classifyInterfaceContact({ gap: 1e-4 + 1e-9, antiParallel: true, interior: true, bothVertices: false })).toBe("near");
    expect(classifyInterfaceContact({ gap: -1, antiParallel: true, interior: true, bothVertices: false })).toBeNull();
  });
});

describe("summarizeInterfaceReport", () => {
  const pair = (over: Partial<InterfacePair> & Pick<InterfacePair, "groupA" | "groupB" | "faceA" | "faceB" | "kind">): InterfacePair => ({
    gap: 0,
    contactArea: null,
    witnessA: [0, 0, 0],
    witnessB: [0, 0, 0],
    normalDot: -1,
    opposing: true,
    ...over,
  });

  it("counts each kind and orders coincident-area, line, near, point-graze by gap then ids", () => {
    const report = summarizeInterfaceReport(
      [
        pair({ groupA: 0, groupB: 1, faceA: "face-2", faceB: "face-9", kind: "point-graze" }),
        pair({ groupA: 0, groupB: 1, faceA: "face-4", faceB: "face-5", kind: "near", gap: 0.2 }),
        pair({ groupA: 0, groupB: 1, faceA: "face-3", faceB: "face-8", kind: "line" }),
        pair({ groupA: 0, groupB: 1, faceA: "face-0", faceB: "face-7", kind: "coincident-area", contactArea: 12 }),
        pair({ groupA: 0, groupB: 1, faceA: "face-1", faceB: "face-6", kind: "line" }),
        pair({ groupA: 0, groupB: 1, faceA: "face-0", faceB: "face-6", kind: "near", gap: 0.1 }),
      ],
      {
        tolerance: 0.5,
        groupPairsConsidered: 1,
        facePairsScreened: 3,
        facePairsTested: 10,
        maxFacePairs: 20,
        truncated: false,
        ignoredNonOpposing: 4,
      }
    );
    expect(report.counts).toEqual({ "coincident-area": 1, line: 2, "point-graze": 1, near: 2 });
    expect(report.pairs.map((p) => `${p.kind}:${p.faceA}:${p.faceB}`)).toEqual([
      "coincident-area:face-0:face-7",
      "line:face-1:face-6",
      "line:face-3:face-8",
      "near:face-0:face-6",
      "near:face-4:face-5",
      "point-graze:face-2:face-9",
    ]);
    expect(report).toMatchObject({
      tolerance: 0.5,
      groupPairsConsidered: 1,
      facePairsScreened: 3,
      facePairsTested: 10,
      maxFacePairs: 20,
      truncated: false,
      ignoredNonOpposing: 4,
      warnings: [],
    });
  });

  it("adds an explicit partial warning when the face-pair budget was reached", () => {
    const report = summarizeInterfaceReport([], {
      tolerance: 1,
      groupPairsConsidered: 2,
      facePairsScreened: 0,
      facePairsTested: 5,
      maxFacePairs: 5,
      truncated: true,
      ignoredNonOpposing: 0,
      warnings: ["existing"],
    });
    expect(report.truncated).toBe(true);
    expect(report.warnings[0]).toBe("existing");
    expect(report.warnings[1]).toMatch(/Face-pair budget reached \(5 exact distance queries\); results are partial/);
    expect(report.pairs).toEqual([]);
  });
});
