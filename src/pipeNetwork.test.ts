import { describe, expect, it } from "vitest";
import { validateEditOp, type PipeNetworkOp, type Vec3 } from "./editOps";
import { describePipeNetwork, pipeNodePositions, planPipeNetwork, segmentDistance, type PipePlan } from "./pipeNetwork";

const net = (nodes: Record<string, Vec3>, runs: string[][], more: Partial<PipeNetworkOp> & { bend?: Record<string, number> } = {}): PipeNetworkOp => {
  const { bend, ...rest } = more, names = Object.keys(nodes);
  return { op: "pipeNetwork", names, positions: Object.values(nodes), runs, diameter: 20, thickness: 2, create: "pipe", ...(bend ? { bends: names.map((n) => bend[n] ?? 0) } : {}), ...rest };
};
const plan = (op: PipeNetworkOp): PipePlan => { const p = planPipeNetwork(op); if (Array.isArray(p)) throw new Error(p.map((x) => x.message).join("; ")); return p; };
const wrong = (op: PipeNetworkOp): string[] => { const p = planPipeNetwork(op); return Array.isArray(p) ? p.map((x) => x.message) : []; };

describe("pipe network plan", () => {
  it("runs a straight pipe over a node in line as one piece with two open ends", () => {
    const p = plan(net({ A: [0, 0, 0], M: [40, 0, 0], B: [100, 0, 0] }, [["A", "M", "B"]]));
    expect(p.outer).toHaveLength(1);
    expect(p.outer[0]).toMatchObject({ radius: 10, path: [{ kind: "line", a: [0, 0, 0], b: [100, 0, 0] }], cuts: [] });
    expect(p.bore[0].radius).toBe(8);
    expect(p.ends.map((e) => [e.node, ...e.direction.map((x) => x || 0)])).toEqual([["A", -1, 0, 0], ["B", 1, 0, 0]]);
    expect(p.totals).toEqual([{ diameter: 20, thickness: 2, length: 100 }]);
    // The bore that cuts the wall sticks out of both ends.
    expect(p.through[0].path[0]).toMatchObject({ a: [-2, 0, 0], b: [102, 0, 0] });
  });

  it("rounds a corner with an arc that touches both legs, and counts its length", () => {
    const p = plan(net({ A: [0, 0, 0], B: [100, 0, 0], C: [100, 80, 0] }, [["A", "B", "C"]], { bend: { B: 30 } }));
    expect(p.outer).toHaveLength(1);
    const [, arc] = p.outer[0].path;
    expect(p.outer[0].path.map((x) => x.kind)).toEqual(["line", "arc", "line"]);
    expect(arc).toMatchObject({ a: [70, 0, 0], radius: 30 });
    if (arc.kind === "arc") { expect(arc.center[0]).toBeCloseTo(70); expect(arc.center[1]).toBeCloseTo(30); expect(arc.b[1]).toBeCloseTo(30); }
    expect(p.totals[0].length).toBeCloseTo(70 + 50 + 15 * Math.PI, 9);
    expect(p.bends).toBe(1);
  });

  it("cuts equal pipes halfway between each other, and only where the plane really cuts", () => {
    const tee = plan(net({ A: [-50, 0, 0], O: [0, 0, 0], B: [50, 0, 0], T: [0, 60, 0] }, [["A", "O", "B"], ["O", "T"]]));
    expect(tee.outer).toHaveLength(3);
    const branch = tee.outer.find((p) => p.path.some((x) => x.b[1] === 60))!;
    expect(branch.cuts.map((c) => c.normal.map((x) => Number(x.toFixed(6)) || 0)).sort()).toEqual([[-0.707107, 0.707107, 0], [0.707107, 0.707107, 0]]);
    // In a cross the pipe straight ahead is hidden behind the two at the sides.
    const four = plan(net({ A: [-50, 0, 0], O: [0, 0, 0], B: [50, 0, 0], T: [0, 60, 0], U: [0, -60, 0] }, [["A", "O", "B"], ["U", "O", "T"]]));
    expect(four.outer.map((p) => p.cuts.length)).toEqual([2, 2, 2, 2]);
  });

  it("lets a wide pipe run on and starts narrower branches inside it", () => {
    const p = plan(net({ A: [-50, 0, 0], O: [0, 0, 0], B: [50, 0, 0], T: [20, 60, 0] }, [["A", "O", "B"], ["O", "T"]], { diameters: [0, 10], thicknesses: [0, 1] }));
    expect(p.outer.map((x) => [x.radius, x.cuts.length])).toEqual([[10, 0], [5, 0]]);
    expect(p.totals.map((t) => t.diameter)).toEqual([20, 10]);
  });

  it("counts networks that no pipe joins, and says where pipes touch without a node", () => {
    const p = plan(net({ A: [0, 0, 0], B: [100, 0, 0], C: [50, -40, 10], D: [50, 40, 10] }, [["A", "B"], ["C", "D"]]));
    expect(p.groups).toBe(2);
    expect(p.notes).toEqual(["The pipes A–B and C–D touch without a node between them, so they are joined where they meet."]);
    expect(segmentDistance([0, 0, 0], [100, 0, 0], [50, -40, 25], [50, 40, 25])).toBeCloseTo(25);
  });

  it("closes a ring in two pieces", () => {
    const p = plan(net({ A: [0, 0, 0], B: [200, 0, 0], C: [200, 200, 0], D: [0, 200, 0] }, [["A", "B", "C", "D", "A"]], { bends: [30, 30, 30, 30] }));
    expect([p.outer.length, p.ends.length, p.bends]).toEqual([2, 0, 4]);
    expect(p.totals[0].length).toBeCloseTo(4 * 140 + 60 * Math.PI, 9);
  });
});

describe("pipe networks that cannot be built", () => {
  it.each<[string, PipeNetworkOp, string]>([
    ["a bend too tight for its leg", net({ A: [0, 0, 0], B: [25, 0, 0], C: [25, 80, 0] }, [["A", "B", "C"]], { bend: { B: 30 } }), "the pipe A–B is 25 long, but its bend needs 30 at B"],
    ["a bend inside the pipe's own radius", net({ A: [0, 0, 0], B: [60, 0, 0], C: [60, 80, 0] }, [["A", "B", "C"]], { bend: { B: 10 } }), "the bend radius 10 at B must be larger than the pipe's own radius 10"],
    ["a bend where three pipes meet", net({ A: [0, 0, 0], B: [60, 0, 0], C: [60, 80, 0], D: [60, -80, 0] }, [["A", "B", "C"], ["B", "D"]], { bend: { B: 20 } }), "a bend needs exactly two pipes, and 3 meet at B"],
    ["a bend in a straight pipe", net({ A: [0, 0, 0], B: [60, 0, 0], C: [120, 0, 0] }, [["A", "B", "C"]], { bend: { B: 20 } }), "the pipes at B are in line, so there is nothing to bend"],
    ["a run that turns back", net({ A: [0, 0, 0], B: [60, 0, 0], C: [30, 0, 0] }, [["A", "B", "C"]]), "the pipe turns back on itself at B"],
    ["a pipe given twice", net({ A: [0, 0, 0], B: [60, 0, 0] }, [["A", "B"], ["B", "A"]]), "the pipe B–A is in the table twice"],
    ["two nodes at one place", net({ A: [0, 0, 0], B: [0, 0, 0] }, [["A", "B"]]), "nodes A and B are at the same place"],
    ["a wall without a bore", net({ A: [0, 0, 0], B: [60, 0, 0] }, [["A", "B"]], { thickness: 10 }), "run 1: the wall 10 leaves no bore in a pipe of diameter 20"],
    ["a size that changes along a pipe", net({ A: [0, 0, 0], B: [60, 0, 0], C: [120, 0, 0] }, [["A", "B"], ["B", "C"]], { diameters: [0, 12] }), "the pipe changes from 20 × 2 to 12 × 2 at B, where only two pipes meet; give both the same size"],
    ["a wide pipe that ends at a branch", net({ A: [0, 0, 0], B: [60, 0, 0], C: [120, 0, 0], D: [60, 50, 0] }, [["A", "B"], ["B", "C"], ["B", "D"]], { diameters: [0, 12, 12] }), "the widest pipe (20, pipe A–B) ends at B; let it run on past the node, or give another pipe there the same size"],
    ["a pipe too short for its joint", net({ A: [0, 0, 0], B: [60, 0, 0], C: [60, 9, 0] }, [["A", "B", "C"]]), "the pipe B–C is 9 long, but its joint needs 10 at B"],
  ])("says so for %s", (_what, op, message) => expect(wrong(op)).toEqual([message]));

  it("names a start node that is missing, and every loop once for each of its nodes", () => {
    const op = net({ A: [0, 0, 0], B: [1, 0, 0], C: [1, 0, 0], D: [5, 0, 0] }, [["A", "D"]], { from: ["X", "C", "B", ""] });
    expect(pipeNodePositions(op).problems.map((p) => p.message)).toEqual(["node A starts from X, which is not in the table", "the position of B depends on C depends on B", "the position of C depends on B depends on C"]);
  });
});

describe("pipe network edit", () => {
  const good = net({ A: [0, 0, 0], B: [60, 0, 0] }, [["A", "B"]]);
  it("is kept as it is, and described in one line", () => {
    expect(validateEditOp(good)).toEqual(good);
    expect(describePipeNetwork(net({ A: [0, 0, 0], B: [60, 0, 0], C: [60, 80, 0] }, [["A", "B", "C"]], { bend: { B: 20 } }))).toBe("1 run, 3 nodes, 1 bend");
  });
  it.each([
    ["lists of different length", { ...good, positions: [[0, 0, 0]] }],
    ["a name given twice", { ...good, names: ["A", "A"] }],
    ["an unknown node in a run", { ...good, runs: [["A", "Z"]] }],
    ["a run with one node", { ...good, runs: [["A"]] }],
    ["no diameter", { ...good, diameter: 0 }],
    ["an unknown kind of result", { ...good, create: "solid" }],
  ])("refuses %s", (_what, op) => expect(validateEditOp(op)).toBeNull());
});
