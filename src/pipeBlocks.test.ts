import { describe, expect, it } from "vitest";
import { validateEditOp, type PipeNetworkOp, type Vec3 } from "./editOps";
import { MAX_PIPE_BLOCKS } from "./pipeBlocks";
import { planPipeNetwork, type PipePlan } from "./pipeNetwork";

const net = (nodes: Record<string, Vec3>, runs: string[][], more: Partial<PipeNetworkOp> & { bend?: Record<string, number> } = {}): PipeNetworkOp => {
  const { bend, ...rest } = more, names = Object.keys(nodes);
  return { op: "pipeNetwork", names, positions: Object.values(nodes), runs, diameter: 20, thickness: 2, create: "both", divided: "square", ...(bend ? { bends: names.map((n) => bend[n] ?? 0) } : {}), ...rest };
};
const blocks = (op: PipeNetworkOp): NonNullable<PipePlan["blocks"]> => { const p = planPipeNetwork(op); if (Array.isArray(p)) throw new Error(p.map((x) => x.message).join("; ")); return p.blocks!; };
const wrong = (op: PipeNetworkOp): Array<[string | undefined, string]> => { const p = planPipeNetwork(op); return Array.isArray(p) ? p.map((x) => [x.node, x.message]) : []; };
const rounded = (v: Vec3): number[] => v.map((x) => Number(x.toFixed(6)) || 0);

const tee = { A: [-50, 0, 0], O: [0, 0, 0], B: [50, 0, 0], T: [0, 60, 0] } satisfies Record<string, Vec3>;
const teeRuns = [["A", "O", "B"], ["O", "T"]];

describe("blocks of a pipe network", () => {
  it("is asked only for a divided network", () => {
    const p = planPipeNetwork(net(tee, teeRuns, { divided: undefined }));
    expect(Array.isArray(p) ? p : p.blocks).toBeUndefined();
  });

  it("divides a plain pipe into a core, four blocks around it and four for the wall", () => {
    const line = { A: [0, 0, 0], B: [100, 0, 0] } satisfies Record<string, Vec3>, runs = [["A", "B"]];
    expect([blocks(net(line, runs)).count, blocks(net(line, runs, { create: "fluid" })).count, blocks(net(line, runs, { create: "pipe" })).count]).toEqual([9, 5, 4]);
    expect(blocks(net(line, runs)).chains[0]).toMatchObject({ radii: [8, 10], lines: { along: false, across: false }, head: undefined, tail: undefined });
  });

  it("splits every pipe of a tee along the line through its node, and cuts it by a plane on each side", () => {
    const b = blocks(net(tee, teeRuns));
    expect(b.chains.map((c) => c.lines)).toEqual([0, 1, 2].map(() => ({ along: true, across: false })));
    // Two halves of the core and six blocks around it, and six more for the wall.
    expect(b.count).toBe(3 * (2 + 6 + 6));
    const branch = b.chains.find((c) => c.path.some((p) => p.b[1] === 60))!, joint = (branch.head ?? branch.tail)!;
    expect(joint.side && Math.abs(joint.side[0])).toBeCloseTo(1);
    expect(joint.normals.map(rounded).sort()).toEqual([[-0.707107, 0.707107, 0], [0.707107, 0.707107, 0]].sort());
  });

  it("meets in one plane where two pipes join, and does not split the section there", () => {
    const b = blocks(net({ A: [0, 0, 0], B: [100, 0, 0], C: [100, 80, 0] }, [["A", "B", "C"]]));
    const at = b.chains.flatMap((c) => [c.head, c.tail]).filter((j) => j !== undefined);
    expect(at.map((j) => j.normals.length)).toEqual([1, 1]);
    expect(b.chains.every((c) => !c.lines.along && !c.lines.across)).toBe(true);
  });

  it("carries the split of one tee through a pipe to the next, also after a quarter turn", () => {
    // The first tee lies in xy and the second in xz, so the pipe between them is split both ways.
    const b = blocks(net({ A: [-50, 0, 0], O: [0, 0, 0], P: [80, 0, 0], B: [130, 0, 0], S: [0, 60, 0], T: [80, 0, 60] }, [["A", "O", "P", "B"], ["O", "S"], ["P", "T"]]));
    expect(b.chains.filter((c) => c.lines.along && c.lines.across)).toHaveLength(5);
  });

  it("closes a ring of one size", () => {
    const b = blocks(net({ A: [0, 0, 0], B: [200, 0, 0], C: [200, 200, 0], D: [0, 200, 0] }, [["A", "B", "C", "D", "A"]], { bends: [30, 30, 30, 30] }));
    // Four bends and four sides, one of them in two lengths because the ring starts in its middle.
    expect(b.chains.map((c) => [c.closed, c.path.length])).toEqual([[true, 9]]);
    expect(b.count).toBe(9 * 9);
  });
});

describe("pipe networks that cannot be divided", () => {
  it.each<[string, PipeNetworkOp, Array<[string | undefined, string]>]>([
    ["a narrower branch", net(tee, teeRuns, { diameters: [0, 10], thicknesses: [0, 1] }), [["O", "the pipes at O differ in size, and blocks for hexahedra need equal ones there"]]],
    ["pipes out of one plane", net({ ...tee, U: [0, 0, 60] }, [...teeRuns, ["O", "U"]]), [["O", "the pipes at O do not lie in one plane, which blocks for hexahedra need"]]],
    ["a hexagonal core", net(tee, teeRuns, { divided: "hexagonal" }), [[undefined, "a hexagonal core does not fit the joints of a pipe network; use the square one"]]],
    ["a pipe twisted between two tees", net({ A: [-50, 0, 0], O: [0, 0, 0], P: [80, 0, 0], B: [130, 0, 0], S: [0, 60, 0], T: [80, 60, 60] }, [["A", "O", "P", "B"], ["O", "S"], ["P", "T"]]),
      [["P", "between O and P the pipe turns by 45° about its own axis; blocks for hexahedra need 0° or 90° between two joints"]]],
    ["pipes that touch without a node", net({ A: [0, 0, 0], B: [100, 0, 0], C: [50, -40, 10], D: [50, 40, 10] }, [["A", "B"], ["C", "D"]]), [[undefined, "The pipes A–B and C–D touch without a node between them, which blocks for hexahedra cannot follow"]]],
  ])("says so for %s", (_what, op, problems) => expect(wrong(op)).toEqual(problems));

  it("stops at the number of blocks that still fuse in reasonable time", () => {
    const nodes: Record<string, Vec3> = {}, runs = Array.from({ length: 112 }, (_, i) => { nodes[`A${i}`] = [0, 50 * i, 0]; nodes[`B${i}`] = [100, 50 * i, 0]; return [`A${i}`, `B${i}`]; });
    expect(wrong(net(nodes, runs))).toEqual([[undefined, `the network would be 1008 blocks; ${MAX_PIPE_BLOCKS} is the most`]]);
  });

  it("keeps the division in a saved edit, and drops a wrong one", () => {
    const op = net(tee, teeRuns, { core: 0.5 });
    expect(validateEditOp(op)).toEqual(op);
    expect(validateEditOp({ ...op, divided: "round" })).toBeNull();
  });
});
