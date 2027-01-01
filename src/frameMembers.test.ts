import { describe, it, expect } from "vitest";
import {
  STARTER_FRAME_PROFILES,
  frameProfileSectionArea,
  frameProfileSectionProperties,
  frameCutList,
  frameCentrelineDxf,
  frameSectionTableFromOps,
  frameGroupCount,
  type FramePlanRecord,
  frameSectionPolygons,
  frameProfileBasis,
  planFrameMembers,
  parseFrameProfilesJson,
  mergeFrameProfiles,
  mergeFrameProfileLibraries,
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

  it("analytic section properties: tube/bar principal moments closed form, angle centroid shifts", () => {
    const tubeProps = frameProfileSectionProperties(tube);
    const outer = (20 ** 4) / 12, inner = (16 ** 4) / 12;
    expect(tubeProps.areaMm2).toBe(144);
    expect(tubeProps.principalMinMm4).toBeCloseTo(outer - inner, 9);
    expect(tubeProps.principalMaxMm4).toBeCloseTo(outer - inner, 9);
    expect(tubeProps.principalAngleDeg).toBeCloseTo(0, 9);
    const rect = frameProfileSectionProperties({ name: "r", section: "bar", widthMm: 40, heightMm: 20, wallMm: 0 });
    expect(rect.areaMm2).toBe(800);
    expect(rect.principalMinMm4).toBeCloseTo(26666.6666667, 6);
    expect(rect.principalMaxMm4).toBeCloseTo(106666.6666667, 6);
    expect(rect.principalAngleDeg).toBeCloseTo(90, 9);
    const angle = frameProfileSectionProperties(STARTER_FRAME_PROFILES[4]);
    expect(angle.areaMm2).toBe(76);
    expect(angle.centroid[0]).toBeLessThan(0);
    expect(angle.centroid[1]).toBeLessThan(0);
    expect(angle.principalMinMm4).toBeGreaterThan(0);
    expect(angle.principalMaxMm4).toBeGreaterThan(angle.principalMinMm4);
  });

  it("cut list, section table and centreline DXF aggregate planned members", () => {
    const plan = planFrameMembers(rectEdges, tube, { corner: "mitre" });
    expect(plan.ok).toBe(true);
    const records: FramePlanRecord[] = [{ opIndex: 2, edgeIds: ["edge-0", "edge-1", "edge-2", "edge-3"], profile: tube, angleDeg: 0, corner: "mitre", plan }];
    const cut = frameCutList(records);
    expect(cut.rows).toHaveLength(4);
    expect(cut.totalLengthMm).toBe(320);
    expect(cut.totalVolumeMm3).toBeCloseTo(320 * 144, 9);
    expect(cut.tsv.split("\n")[0]).toContain("CutLength_mm");
    expect(cut.tsv.split("\n")[0]).toContain("EndCuts");
    expect(cut.tsv.split("\n")[1]).toMatch(/^2\tedge-0\t100\t/);
    expect(cut.tsv.split("\n")[1]).toContain("mitre 45deg");
    expect(cut.rows[0].endCutCount).toBe(2);
    expect(cut.rows[0].endCuts.map((c) => c.angleDeg)).toEqual([45, 45]);
    expect(cut.rows[0].volumeMm3).toBeCloseTo(14400, 9);
    const dxf = frameCentrelineDxf(records);
    expect(dxf).toContain("CENTERLINE");
    expect((dxf.match(/\nLINE\n/g) ?? []).length).toBe(4);
    const table = frameSectionTableFromOps([{ op: "addBox" }, { op: "frameMembers", edgeIds: ["edge-0"], profile: { section: "tube", widthMm: 20, heightMm: 20, wallMm: 2 } }, { op: "frameMembers", edgeIds: ["edge-1"], profile: { section: "tube", widthMm: 20, heightMm: 20, wallMm: 2 } }] as any[]);
    expect(table).toHaveLength(1);
    expect(table[0].opIndices).toEqual([1, 2]);
    expect(table[0].memberCount).toBe(2);
    expect(table[0].areaMm2).toBe(144);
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

  it("merges library files in order (later wins), warns on unreadable/empty files, keeps starters", () => {
    const first = JSON.stringify([{ name: "mine", section: "bar", widthMm: 10, heightMm: 10, wallMm: 0 }]);
    const second = JSON.stringify({ version: 1, profiles: { mine: { section: "bar", widthMm: 30, heightMm: 30, wallMm: 0 }, "tube-20x20x2": { section: "tube", widthMm: 22, heightMm: 22, wallMm: 2 } } });
    const r = mergeFrameProfileLibraries([
      { path: "/a.json", text: first },
      { path: "/missing.json", text: null },
      { path: "/second.json", text: second },
      { path: "/empty.json", text: "{}" },
    ]);
    expect(r.profiles.find((p) => p.name === "mine")?.widthMm).toBe(30);
    expect(r.profiles.find((p) => p.name === "tube-20x20x2")?.widthMm).toBe(22);
    expect(r.profiles.find((p) => p.name === "bar-20x20")).toBeTruthy();
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings[0]).toMatch(/missing\.json.*could not be read/);
    expect(r.warnings[1]).toMatch(/empty\.json.*no valid profiles/);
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

  it("refuses a three-member mitre vertex, a zero-length edge and duplicates", () => {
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

  it("plans multi-way butt junctions (T-joint, 3D corner, 4-way node) with exact cut lengths", () => {
    // T-joint with 20x10 tube (extent along Y is 5)
    const tee: FrameEdgeInput[] = [
      { id: "thru-a", start: [0, 0, 0], end: [50, 0, 0] },
      { id: "thru-b", start: [50, 0, 0], end: [100, 0, 0] },
      { id: "branch", start: [50, 0, 0], end: [50, 50, 0] },
    ];
    const rTee = planFrameMembers(tee, tube, { corner: "butt" });
    expect(rTee.ok).toBe(true);
    if (rTee.ok) {
      const byId = new Map(rTee.members.map((m) => [m.edgeId, m]));
      expect(byId.get("thru-a")?.endCuts).toHaveLength(0);
      expect(byId.get("thru-b")?.endCuts).toHaveLength(0);
      expect(byId.get("branch")?.endCuts).toHaveLength(1);
      expect(byId.get("branch")?.cutLengthMm).toBeCloseTo(40, 6);
      const cut = frameCutList([{ opIndex: 0, edgeIds: ["thru-a", "thru-b", "branch"], profile: tube, angleDeg: 0, corner: "butt", plan: rTee }]);
      expect(cut.rows.find((r) => r.edgeId === "thru-a")?.endCutCount).toBe(0);
      expect(cut.rows.find((r) => r.edgeId === "branch")?.endCuts).toEqual([{ end: "start", type: "butt", angleDeg: 0 }]);
      expect(cut.tsv).toContain("square");
      expect(cut.tsv).toContain("start:butt 0deg");
    }

    // 4-way cross node
    const cross: FrameEdgeInput[] = [
      { id: "x0", start: [-50, 0, 0], end: [0, 0, 0] },
      { id: "x1", start: [0, 0, 0], end: [50, 0, 0] },
      { id: "y+", start: [0, 0, 0], end: [0, 50, 0] },
      { id: "y-", start: [0, 0, 0], end: [0, -50, 0] },
    ];
    const rCross = planFrameMembers(cross, tube, { corner: "butt" });
    expect(rCross.ok).toBe(true);
    if (rCross.ok) {
      const byId = new Map(rCross.members.map((m) => [m.edgeId, m]));
      expect(byId.get("y+")?.cutLengthMm).toBeCloseTo(40, 6);
      expect(byId.get("y-")?.cutLengthMm).toBeCloseTo(40, 6);
    }

    // 3D orthogonal corner (single longest through-member extends to cover branches)
    const corner3d: FrameEdgeInput[] = [
      { id: "x", start: [0, 0, 0], end: [100, 0, 0] },
      { id: "y", start: [0, 0, 0], end: [0, 60, 0] },
      { id: "z", start: [0, 0, 0], end: [0, 0, 60] },
    ];
    const r3d = planFrameMembers(corner3d, tube, { corner: "butt" });
    expect(r3d.ok).toBe(true);
    if (r3d.ok) {
      const byId = new Map(r3d.members.map((m) => [m.edgeId, m]));
      expect(byId.get("x")?.endCuts).toHaveLength(0);
      expect(byId.get("x")?.from[0]).toBeLessThan(0);
      expect(byId.get("y")?.endCuts).toHaveLength(1);
      expect(byId.get("z")?.endCuts).toHaveLength(1);
    }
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

it("counts the frames that share no joint", () => {
  const apart = { id: "edge-4", start: [500, 0, 0] as V3, end: [600, 0, 0] as V3 };
  expect(frameGroupCount(rectEdges)).toBe(1);
  expect(frameGroupCount([rectEdges[0], rectEdges[2]])).toBe(2);
  expect(frameGroupCount([rectEdges[0], rectEdges[2], apart, rectEdges[1]])).toBe(2);
  expect(frameGroupCount([])).toBe(0);
});
