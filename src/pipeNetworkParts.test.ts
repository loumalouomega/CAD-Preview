import { describe, expect, it } from "vitest";
import type { PipeNetworkOp, Vec3 } from "./editOps";
import { pipeNetworkParts, pipeParts, pipePartsNote } from "./pipeNetworkParts";

const op: PipeNetworkOp = { op: "pipeNetwork", names: ["A", "B"], positions: [[0, 0, 0], [100, 0, 0]], runs: [["A", "B"]], diameter: 20, thickness: 2, create: "both" };
const face = (faceId: string, points: Vec3[]) => ({ faceId, buffers: { positions: new Float32Array(points.flat()) } });
/** Points around the x axis. */
const tube = (id: string, radius: number, xs: number[]) => face(id, xs.flatMap((x) => [0, 1, 2, 3].map((k): Vec3 => [x, radius * Math.cos((k * Math.PI) / 2), radius * Math.sin((k * Math.PI) / 2)])));

const pipe = { faces: [tube("face-0", 10, [0, 100]), tube("face-1", 8, [0, 100]), tube("face-2", 10, [0]), tube("face-3", 10, [100])] };
const fluid = { faces: [tube("face-4", 8, [0, 100]), tube("face-5", 8, [0]), tube("face-6", 8, [100])] };

describe("Parts of a pipe network", () => {
  it("tells the bore of the pipe from the wall of the fluid, and names the ends by their nodes", () => {
    expect(pipeNetworkParts(op, [pipe, fluid])).toEqual([
      { name: "Pipe wall", surfaces: ["face-0"] }, { name: "Pipe bore", surfaces: ["face-1"] }, { name: "Pipe end A", surfaces: ["face-2"] }, { name: "Pipe end B", surfaces: ["face-3"] },
      { name: "Fluid wall", surfaces: ["face-4"] }, { name: "Fluid end A", surfaces: ["face-5"] }, { name: "Fluid end B", surfaces: ["face-6"] },
    ]);
  });
  it("leaves other bodies alone, also on the same axis", () => {
    expect(pipeNetworkParts(op, [{ faces: [tube("face-9", 10, [150, 250]), tube("face-10", 10, [150])] }, { faces: [tube("face-11", 30, [0, 100])] }])).toEqual([]);
  });
  it("names no ends where there are too many of them", () => {
    expect(pipeNetworkParts(op, [pipe], 1).map((p) => p.name)).toEqual(["Pipe wall", "Pipe bore"]);
  });
  it("gives a divided network Parts for its blocks, with the core among the fluid", () => {
    // Points of one length of pipe: on the circle of a radius, over a quarter.
    const arc = (id: string, radius: number, xs: number[], from = 0) => face(id, xs.flatMap((x) => [0, 1, 2].map((k): Vec3 => [x, radius * Math.cos(from + (k * Math.PI) / 4), radius * Math.sin(from + (k * Math.PI) / 4)])));
    const flat = (id: string, radii: number[], xs: number[]) => face(id, xs.flatMap((x) => radii.map((r): Vec3 => [x, r, 0])));
    const block = (id: string, n: number, inner: number, outer: number) => ({ id, faces: [
      arc(`face-${n}`, outer, [0, 100]), flat(`face-${n + 1}`, [inner, outer], [0, 100]), flat(`face-${n + 2}`, [inner, outer], [0, 100]), arc(`face-${n + 3}`, inner, [0, 100]), flat(`face-${n + 4}`, [inner, outer], [0]), flat(`face-${n + 5}`, [inner, outer], [100]),
    ] });
    // A box of the model before the network, and nine blocks of which three matter here.
    const before = { id: "solid-0", faces: block("", 0, 1, 2).faces }, rest = [3, 4, 5, 6, 7, 8].map((i) => block(`solid-${i + 1}`, 6 * (i + 1), 4, 6));
    const parts = pipeNetworkParts({ ...op, divided: "square" }, [before, block("solid-1", 6, 8, 10), block("solid-2", 12, 4, 8), block("solid-3", 18, 0, 3), ...rest]);
    const byName = new Map(parts.map((p) => [p.name, p]));
    expect(byName.get("Pipe")).toEqual({ name: "Pipe", surfaces: [], volumes: ["solid-1"], meshStructured: { divisions: 3, bySize: true } });
    expect(byName.get("Fluid")?.volumes).toEqual(["solid-2", "solid-3", ...rest.map((r) => r.id)]);
    expect([byName.get("Pipe wall"), byName.get("Pipe bore"), byName.get("Fluid wall")].map((p) => p?.surfaces)).toEqual([["face-6"], ["face-9"], ["face-12"]]);
    expect(byName.get("Fluid end A")?.surfaces).toEqual(["face-16", "face-22", ...rest.map((_, i) => `face-${6 * (i + 4) + 4}`)]);
    expect(pipeNetworkParts(op, [block("solid-3", 18, 0, 3)]).filter((p) => p.volumes)).toEqual([]);
  });
  it("is asked only for edits that make pipes", () => {
    expect(pipeParts({ op: "addBox", center: [0, 0, 0], size: [1, 1, 1] }, [pipe])).toBeUndefined();
    expect(pipePartsNote(op, 7)).toBe("Created 7 Parts for the walls and open ends of the pipe network.");
  });
});
