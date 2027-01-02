import { describe, expect, it } from "vitest";
import { validateEditOp } from "./editOps";
import { type FrameEdgeInput, planFrameMembers, frameDimensions, frameProfileSectionArea, frameProfileSectionProperties, frameSectionTableFromOps, mergeFrameProfileLibraries, parseFrameProfilesJson, STARTER_FRAME_PROFILES } from "./frameMembers";
import { reviewFrameEnds } from "./frameJoinReview";

const starter = (name: string) => STARTER_FRAME_PROFILES.find(p => p.name === name)!;
const op = (name: string) => ({ op: "frameMembers", edgeIds: ["edge-0"], profile: frameDimensions(starter(name)) });

describe("steel frame sections", () => {
  it("keeps a root radius that fits the profile", () => {
    const ipe = starter("IPE100"), json = (extra: object) => parseFrameProfilesJson(JSON.stringify([{ ...ipe, ...extra }]));
    expect(frameDimensions(ipe)).toMatchObject({ flangeMm: 5.7, radiusMm: 7 });
    expect(json({})[0].radiusMm).toBe(7);
    expect(json({ radiusMm: 0 })[0]).not.toHaveProperty("radiusMm");
    for (const radiusMm of [-1, 30, "7"]) expect(json({ radiusMm })).toEqual([]);
    expect(parseFrameProfilesJson(JSON.stringify([{ ...starter("tube-20x20x2"), radiusMm: 2 }]))).toEqual([]);
  });
  it("quantifies the missing IPE 100 root fillets against nominal section tables", () => {
    const p = frameProfileSectionProperties(starter("IPE100"));
    expect(p.areaMm2).toBeCloseTo(990.26, 6);
    expect(p.principalMaxMm4).toBeCloseTo((55 * 100 ** 3 - 50.9 * 88.6 ** 3) / 12, 5);
    expect(p.principalMinMm4).toBeCloseTo((11.4 * 55 ** 3 + 88.6 * 4.1 ** 3) / 12, 5);
    expect(100 * (1 - p.areaMm2 / 1030)).toBeCloseTo(3.86, 2);
    expect(100 * (1 - p.principalMaxMm4 / 1710000)).toBeCloseTo(4.49, 2);
    expect(100 * (1 - p.principalMinMm4 / 159200)).toBeCloseTo(0.40, 2);
  });

  it("computes eccentric channels and exact circular annuli", () => {
    const channel = frameProfileSectionProperties(starter("UPN100"));
    expect(channel.areaMm2).toBe(1348);
    expect(channel.centroid[0]).toBeCloseTo(-22 * 498 / 1348);
    const tube = starter("CHS48.3x3.2");
    const ring = frameProfileSectionProperties(tube);
    expect(ring.areaMm2).toBeCloseTo(Math.PI * 3.2 * 45.1, 8);
    expect(ring.principalMaxMm4).toBeCloseTo(Math.PI * (48.3 ** 4 - 41.9 ** 4) / 64, 7);
    expect(ring.principalMinMm4).toBe(ring.principalMaxMm4);
  });

  it("round trips all starters and distinguishes different flanges in the handoff", () => {
    for (const { name } of STARTER_FRAME_PROFILES) expect(validateEditOp(op(name))).toEqual(op(name));
    const a = op("IPE100"), b = op("IPE100");
    b.profile.flangeMm = 6;
    const table = frameSectionTableFromOps([a, b]);
    expect(table.map(row => row.flangeMm)).toEqual([5.7, 6]);
    expect(table[0].areaMm2).toBeCloseTo(frameProfileSectionArea(starter("IPE100")));
    for (const flangeMm of [undefined, 0, 50, Infinity]) {
      expect(validateEditOp({ ...a, profile: { ...a.profile, flangeMm } })).toBeNull();
    }
    const c = op("CHS48.3x3.2");
    c.profile.widthMm = 49;
    expect(validateEditOp(c)).toBeNull();
  });

  it("imports FreeCAD rows by class and reports every skipped row", () => {
    const text = ["# mm", "IPE,custom,H,55,100,4.1,5.7", "UPE,UPE100,U,100,55,4.5,7.5",
      "CHS,small,C,21.3,2.6", "Other,tee,T,1,2,3", "Bad,wrong,H,40,40,4", "Other,custom,R,10,10"].join("\r\n");
    const { profiles, warnings } = mergeFrameProfileLibraries([{ path: "library.CSV", text }]);
    // The file has no column for the root radius.
    const { radiusMm, ...ipe } = frameDimensions(starter("IPE100"));
    expect(radiusMm).toBe(7);
    const custom = profiles.find(p => p.name === "custom")!;
    expect(frameDimensions(custom)).toEqual(ipe);
    expect(profiles.find(p => p.name === "UPE100")).toMatchObject({ section: "u", widthMm: 55, heightMm: 100, flangeMm: 7.5 });
    expect(profiles.find(p => p.name === "small")).toMatchObject({ section: "round-tube", heightMm: 21.3 });
    expect(warnings.join("\n")).toMatch(/rows 5 .*unsupported class T.*\n.*rows 6 .*invalid.*\n.*rows 7 .*duplicate/);
  });
});

it("reviews skeleton tips across operations without changing joints or snapping free ends", () => {
  const result = reviewFrameEnds([
    { opIndex: 2, skeleton: [{ id: "edge-0", start: [0, 0, 0], end: [10, 0, 0] }] },
    { opIndex: 5, skeleton: [{ id: "edge-0", start: [10, 0, 0], end: [20, 0, 0] },
      { id: "edge-1", start: [20, 0.3, 0.4], end: [30, 0, 0] }] },
  ], 0.5);
  expect(result.openEnds.map(tip => tip.suggestedDistanceMm)).toEqual([null, 0.5, 0.5, null]);
  expect(result.openEnds[1].nearest).toMatchObject({ opIndex: 5, edgeId: "edge-1", point: [20, 0.3, 0.4] });
  expect(() => reviewFrameEnds([], -1)).toThrow();
});

describe("through member choice", () => {
  const edges: FrameEdgeInput[] = [
    { id: "edge-0", start: [0, 0, 0], end: [0, 40, 0] },
    { id: "edge-1", start: [-90, 0, 0], end: [0, 0, 0] },
    { id: "edge-2", start: [0, 0, 0], end: [100, 0, 0] },
  ];
  const section = starter("tube-20x20x2");
  const opts = { corner: "butt", throughFirst: true } as const;

  it("keeps a short stem through a T and preserves the choice on replay", () => {
    const raw = { ...op(section.name), edgeIds: edges.map(e => e.id), ...opts };
    expect(validateEditOp(raw)).toEqual(raw);
    expect(validateEditOp({ ...raw, corner: "mitre" })).toBeNull();
    expect(validateEditOp({ ...raw, throughFirst: "true" })).toBeNull();
    const plan = planFrameMembers(edges, section, opts);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.members.map(m => m.cutLengthMm)).toEqual([50, 80, 90]);
    expect(plan.members[0].from).toEqual([0, -10, 0]);
  });

  it("keeps the selected axis continuous across a four-way node", () => {
    const plan = planFrameMembers([...edges, { id: "edge-3", start: [0, -30, 0], end: [0, 0, 0] }], section, opts);
    expect(plan.ok && plan.members.map(m => m.cutLengthMm)).toEqual([40, 80, 90, 30]);
  });

  it("rejects consumed members, including reversed spans", () => {
    for (const length of [10, 5]) {
      const plan = planFrameMembers([{ ...edges[0], end: [0, length, 0] }, ...edges.slice(1)], section, { corner: "butt" });
      expect(plan.ok).toBe(false);
      if (!plan.ok) expect(plan.reason).toMatch(/edge-0.*no length/);
    }
  });
});

it("reviews rising members by joint at the lowest or specified elevation, independent of gap radius", () => {
  const records = [
    { opIndex: 1, skeleton: [
      { id: "post", start: [0, 0, 500], end: [0, 0, -50] },
      { id: "tie", start: [0, 0, -50], end: [100, 0, -50] },
    ] as FrameEdgeInput[] },
    { opIndex: 3, skeleton: [
      { id: "brace", start: [0, 0, -50], end: [100, 0, 500] },
      { id: "upper", start: [100, 0, 500], end: [100, 0, 700] },
    ] as FrameEdgeInput[] },
  ];
  const review = reviewFrameEnds(records, 1000);
  expect(review.groundZMm).toBe(-50);
  expect(review.supportCandidates).toMatchObject([{ point: [0, 0, -50], members: [
    { opIndex: 1, edgeId: "post", end: "end" },
    { opIndex: 3, edgeId: "brace", end: "start" },
  ] }]);
  expect(reviewFrameEnds(records, 1, 500).supportCandidates.map(c => c.point)).toEqual([[100, 0, 500]]);
  expect(reviewFrameEnds(records, 1000, 0).supportCandidates).toEqual([]);
  expect(reviewFrameEnds([], 1)).toMatchObject({ groundZMm: null, supportCandidates: [] });
  expect(() => reviewFrameEnds(records, 1, Infinity)).toThrow(/groundZMm/);
});
