import { describe, it, expect } from "vitest";
import {
  STARTER_FRAME_PROFILES,
  frameProfileSectionArea,
  frameSectionPolygons,
  frameProfileBasis,
  planFrameMembers,
  parseFrameProfilesJson,
  mergeFrameProfiles,
  type FrameEdgeInput,
  type V3,
} from "./frameMembers";

const tube = STARTER_FRAME_PROFILES[0];
const rectEdges: FrameEdgeInput[] = [
  { id: "edge-0", start: [0, 0, 0], end: [100, 0, 0] },
  { id: "edge-1", start: [100, 0, 0], end: [100, 60, 0] },
  { id: "edge-2", start: [100, 60, 0], end: [0, 60, 0] },
  { id: "edge-3", start: [0, 60, 0], end: [0, 0, 0] },
];

describe("frame profiles", () => {
  it("starter table areas: tube annulus, bar, angle", () => {
    expect(frameProfileSectionArea(tube)).toBe(20 * 20 - 16 * 16);
    expect(frameProfileSectionArea(STARTER_FRAME_PROFILES[3])).toBe(400);
    expect(frameProfileSectionArea(STARTER_FRAME_PROFILES[4])).toBe(2 * 20 + 18 * 2);
  });

  it("section polygons: tube has an inner void, bar/angle are solid", () => {
    expect(frameSectionPolygons(tube).inner).toHaveLength(4);
    expect(frameSectionPolygons(STARTER_FRAME_PROFILES[3]).inner).toBeNull();
    expect(frameSectionPolygons(STARTER_FRAME_PROFILES[4]).outer).toHaveLength(6);
  });

  it("basis: e1 x e2 = dir, and angleDeg rotates within the profile plane", () => {
    const { e1, e2 } = frameProfileBasis([1, 0, 0], 0);
    const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    expect(cross(e1, e2)).toEqual([1, 0, 0]);
    const r = frameProfileBasis([1, 0, 0], 90);
    const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(Math.abs(dot(r.e1, e1))).toBeLessThan(1e-12);
    expect(Math.abs(dot(r.e1, r.e2))).toBeLessThan(1e-12);
  });

  it("parse + merge: caller wins collisions, malformed entries drop", () => {
    const parsed = parseFrameProfilesJson(JSON.stringify({
      version: 1,
      profiles: {
        "tube-20x20x2": { section: "tube", widthMm: 25, heightMm: 25, wallMm: 3 },
        bad: { section: "hex", widthMm: 10, heightMm: 10, wallMm: 1 },
        "mine-1": { section: "bar", widthMm: 15, heightMm: 15, wallMm: 0 },
      },
    }));
    expect(parsed.map((p) => p.name)).toEqual(["tube-20x20x2", "mine-1"]);
    const merged = mergeFrameProfiles(parsed);
    expect(merged.find((p) => p.name === "tube-20x20x2")?.widthMm).toBe(25);
    expect(merged.find((p) => p.name === "mine-1")).toBeTruthy();
    expect(merged.find((p) => p.name === "bar-20x20")).toBeTruthy();
  });
});

describe("planFrameMembers", () => {
  it("mitre rectangle: cut lengths are the centreline lengths, opposite keeps at each corner", () => {
    const plan = planFrameMembers(rectEdges, tube, { corner: "mitre" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.members.map((m) => m.cutLengthMm)).toEqual([100, 60, 100, 60]);
    for (const m of plan.members) expect(m.endCuts).toHaveLength(2);
    // At corner (100,0): edge-0 incoming keeps -1, edge-1 outgoing keeps +1.
    const atCorner = (m: (typeof plan.members)[number], x: number, y: number) =>
      m.endCuts.find((c) => c.point[0] === x && c.point[1] === y);
    expect(atCorner(plan.members[0], 100, 0)?.keepSign).toBe(-1);
    expect(atCorner(plan.members[1], 100, 0)?.keepSign).toBe(1);
    expect(atCorner(plan.members[0], 0, 0)?.keepSign).toBe(1);
    expect(atCorner(plan.members[3], 0, 0)?.keepSign).toBe(-1);
    // Bisector normals are the 45-degree diagonals.
    const n = atCorner(plan.members[0], 100, 0)!.normal;
    expect(n[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(n[1]).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it("butt rectangle: longer members run through (extended +-10), abutting inset to their faces", () => {
    const plan = planFrameMembers(rectEdges, tube, { corner: "butt" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const byId = new Map(plan.members.map((m) => [m.edgeId, m]));
    // Through members are the 100 mm horizontals, extended 10 mm at both ends.
    expect(byId.get("edge-0")?.from).toEqual([-10, 0, 0]);
    expect(byId.get("edge-0")?.to).toEqual([110, 0, 0]);
    expect(byId.get("edge-0")?.cutLengthMm).toBe(120);
    expect(byId.get("edge-0")?.endCuts).toHaveLength(0);
    // Abutting verticals terminate at the through members' inner faces (y=10 / y=50).
    expect(byId.get("edge-1")?.from).toEqual([100, 10, 0]);
    expect(byId.get("edge-1")?.to).toEqual([100, 50, 0]);
    expect(byId.get("edge-1")?.cutLengthMm).toBe(40);
    expect(byId.get("edge-3")?.cutLengthMm).toBe(40);
  });

  it("refuses a three-member vertex, a zero-length edge and duplicates", () => {
    const tee: FrameEdgeInput[] = [
      { id: "edge-0", start: [0, 0, 0], end: [50, 0, 0] },
      { id: "edge-1", start: [50, 0, 0], end: [100, 0, 0] },
      { id: "edge-2", start: [50, 0, 0], end: [50, 50, 0] },
    ];
    const r1 = planFrameMembers(tee, tube);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toMatch(/joins 3 members/);
    const r2 = planFrameMembers([{ id: "edge-0", start: [0, 0, 0], end: [0, 0, 0] }], tube);
    expect(r2.ok).toBe(false);
    const r3 = planFrameMembers([...rectEdges, rectEdges[0]], tube);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toMatch(/duplicate/);
  });

  it("colinear joint needs no cuts; free ends stay flush", () => {
    const plan = planFrameMembers([
      { id: "edge-0", start: [0, 0, 0], end: [50, 0, 0] },
      { id: "edge-1", start: [50, 0, 0], end: [100, 0, 0] },
    ], tube, { corner: "mitre" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.members.every((m) => m.endCuts.length === 0)).toBe(true);
    expect(plan.members.map((m) => m.cutLengthMm)).toEqual([50, 50]);
  });
});
