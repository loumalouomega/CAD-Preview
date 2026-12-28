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
    expect(data.parts[0].section).toMatchObject({ shape: "custom", area: expect.closeTo(0.00099026, 12),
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
