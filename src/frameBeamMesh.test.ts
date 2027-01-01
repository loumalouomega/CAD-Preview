import { expect, it } from "vitest";
import { frameBeamMesh } from "./frameBeamMesh";
import { planFrameMembers, STARTER_FRAME_PROFILES, type FrameEdgeInput, type FramePlanRecord } from "./frameMembers";

function record(opIndex: number, name: string, skeleton: FrameEdgeInput[], angleDeg = 0): FramePlanRecord {
  const profile = STARTER_FRAME_PROFILES.find(p => p.name === name)!;
  return { opIndex, profile, angleDeg, skeleton, edgeIds: skeleton.map(e => e.id), corner: "butt",
    plan: planFrameMembers(skeleton, profile, { corner: "butt", angleDeg }) };
}
const stem: FrameEdgeInput = { id: "edge-0", start: [0, 0, 0], end: [0, 0, 1000] };
const beam: FrameEdgeInput = { id: "edge-1", start: [0, 0, 0], end: [1000, 0, 0] };

it("meshes three to six incident members on the skeleton without manufacturing offsets", () => {
  const edges: FrameEdgeInput[] = [beam, stem,
    { id: "edge-2", start: [-1000, 0, 0], end: [0, 0, 0] },
    { id: "edge-3", start: [0, 0, 0], end: [0, 1000, 0] },
    { id: "edge-4", start: [0, 0, 0], end: [0, -1000, 0] },
    { id: "edge-5", start: [0, 0, 0], end: [0, 0, -1000] }];
  for (let n = 3; n <= 6; n++) {
    const data = frameBeamMesh([record(7, "IPE100", edges.slice(0, n))], 3);
    expect(data.mesh).toEqual({ nodeCount: 1 + 3 * n, elementCount: 3 * n });
    for (const p of data.parts) expect(p.member.nodeIds).toContain(1);
    expect(data.mdpa).toContain("2 1 0 0\n");
    expect(data.mdpa).toContain("1 [3](0, 0, -1)");
    expect(data.parts[0].section).toMatchObject({ shape: "i", width: 0.055, height: 0.1, wall: expect.closeTo(0.0041, 12), flange: expect.closeTo(0.0057, 12), radius: 0.007, area: expect.closeTo(0.00099026, 12),
      i22: expect.closeTo(1.585651167e-7, 14), i33: expect.closeTo(1.633226782e-6, 14) });
  }
});

it("retains identities across operations and leaves gaps and incidental intersections unjoined", () => {
  const a = record(2, "UPN100", [beam]);
  const b = record(5, "CHS48.3x3.2", [{ ...beam, start: [1000.5, 0, 0], end: [1400, 0, 0] }]);
  const c = record(6, "HEA100", [{ ...stem, start: [500, 0, 0] }]);
  const r = frameBeamMesh([a, b, c], 2);
  expect(r.mesh.nodeCount).toBe(9);
  expect(r.parts.map(p => p.name)).toEqual(["Member_2_edge_1", "Member_5_edge_1", "Member_6_edge_0"]);
  expect(r.parts[1].section).toEqual({ shape: "pipe", diameter: expect.closeTo(0.0483, 14), wall: 0.0032 });
  expect(r.notes.join(" ")).toContain("shear-centre");
  expect(r.parts[0].section).toMatchObject({ shape: "u", width: 0.05, height: 0.1, wall: 0.006, flange: 0.0085 });
  expect(r.parts[0].section).not.toHaveProperty("radius");
  expect(r.notes.join(" ")).toContain("Give the profile its radiusMm");
  expect(frameBeamMesh([c]).notes.join(" ")).not.toContain("radiusMm");
});

it("refuses duplicate spans, unsupported angles and incomplete records", () => {
  const r = record(1, "IPE100", [beam]);
  expect(() => frameBeamMesh([r, record(2, "HEA100", [{ ...beam, start: beam.end, end: beam.start }])])).toThrow(/Duplicate/);
  expect(() => frameBeamMesh([{ ...r, skeleton: undefined }])).toThrow(/Incomplete/);
  expect(() => frameBeamMesh([record(3, "angle-20x20x2", [beam])])).toThrow(/principal-axis/);
  for (const n of [0, 0.5, 1001]) expect(() => frameBeamMesh([r], n)).toThrow(/divisions/);
});

it("refuses nearly coincident endpoints instead of silently snapping a joint", () => {
  const offset = record(2, "IPE100", [{ ...stem, start: [0, 0, 0.00001] }]);
  expect(() => frameBeamMesh([record(1, "IPE100", [beam]), offset])).toThrow(/Distinct endpoints/);
});

it("condenses selected local bending rotations only at the requested design ends", () => {
  const endPost = { ...stem, id: "edge-2", start: beam.end, end: [1000, 0, 1000] as [number, number, number] };
  const frame = record(3, "IPE100", [beam, stem, endPost]);
  const start = { opIndex: 3, edgeId: beam.id, end: "start", axis: 2 } as const;
  const releases = [start, { ...start, axis: 3 }, { ...start, end: "end", axis: 3 }] as const;
  const coarse = frameBeamMesh([frame], 1, [...releases]);
  expect(coarse.mdpa).toContain("Begin ElementalData CONDENSED_DOF_LIST\n1 [3](4, 5, 11)\nEnd ElementalData");
  const fine = frameBeamMesh([frame], 4, [...releases]);
  expect(fine.mdpa).toContain("Begin ElementalData CONDENSED_DOF_LIST\n1 [2](4, 5)\nEnd ElementalData\nBegin ElementalData CONDENSED_DOF_LIST\n4 [1](11)\nEnd ElementalData");
  expect(fine.parts[0].member.releases).toEqual(releases.map(({ end, axis }) => ({ end, axis })));
  expect(fine.parts[1].member.releases).toBeUndefined();
  expect(frameBeamMesh([frame]).mdpa).not.toContain("CONDENSED_DOF_LIST");
});

it("names unsupported and fully released joints and rejects stale or repeated references", () => {
  const frame = record(2, "IPE100", [beam, stem]);
  const release = { opIndex: 2, edgeId: beam.id, end: "start", axis: 2 } as const;
  expect(() => frameBeamMesh([frame], 1, [release, { ...release, edgeId: stem.id }])).toThrow(/Node 1/);
  expect(() => frameBeamMesh([frame], 1, [{ ...release, end: "end" }])).toThrow(/Node 2/);
  expect(() => frameBeamMesh([frame], 1, [release, release])).toThrow(/Duplicate release/);
  expect(() => frameBeamMesh([frame], 1, [{ ...release, opIndex: 3 }])).toThrow(/Invalid release/);
});

it("releases the hinges stored on the frame, adds explicit ones and warns about loose ones", () => {
  const profile = STARTER_FRAME_PROFILES.find(p => p.name === "IPE100")!;
  const corners = [[0, 0, 0], [3000, 0, 0], [3000, 0, 2000], [0, 0, 2000]] as [number, number, number][];
  const skeleton = corners.map((start, i) => ({ id: `edge-${i}`, start, end: corners[(i + 1) % 4] }));
  const hinged = (joints: number[], hingeAxis?: 2 | 3): FramePlanRecord => ({
    opIndex: 1, profile, angleDeg: 0, skeleton, edgeIds: skeleton.map(e => e.id), corner: "butt", hingeAxis,
    plan: planFrameMembers(skeleton, profile, { corner: "butt", hinges: joints.map(i => ({ id: `point-${i}`, point: corners[i] })) }),
  });
  const released = (data: ReturnType<typeof frameBeamMesh>): string[] =>
    data.parts.flatMap(p => (p.member.releases ?? []).map(r => `${p.member.edgeId}:${r.end}:${r.axis}`)).sort();
  const braced = frameBeamMesh([hinged([0, 1, 2], 3)]);
  expect(released(braced)).toEqual(["edge-1:end:3", "edge-1:start:3", "edge-3:end:3"]);
  expect(braced.notes.join(" ")).not.toContain("turn without resistance");
  const loose = frameBeamMesh([hinged([0, 1, 2, 3], 3)], 3);
  expect(loose.notes.join(" ")).toMatch(/Hinges that turn without resistance from the frame: edge-1 start, edge-1 end, edge-3 start, edge-3 end\./);
  expect(released(frameBeamMesh([hinged([0])]))).toEqual(["edge-3:end:2", "edge-3:end:3"]);
  // An explicit release that repeats a stored hinge counts once; another one adds to it.
  const extra = [{ opIndex: 1, edgeId: "edge-3", end: "end", axis: 3 }, { opIndex: 1, edgeId: "edge-1", end: "start", axis: 3 }] as const;
  expect(released(frameBeamMesh([hinged([0], 3)], 1, [...extra]))).toEqual(["edge-1:start:3", "edge-3:end:3"]);
});
