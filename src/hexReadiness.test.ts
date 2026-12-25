import { describe, expect, it } from "vitest";
import { hexReadiness, type FaceFact, type SolidFact } from "./hexReadiness";

const key = (p: number[]) => `v${p.join("")}`;
/** A unit block at integer (x, y, z), sharing ids with any neighbour it touches. */
function block(id: string, x: number, y = 0, z = 0): SolidFact {
  const at = (dx: number, dy: number, dz: number) => [x + dx, y + dy, z + dz];
  const face = (corners: number[][]): FaceFact => ({
    id: `f:${corners.map(key).sort().join("|")}`,
    loops: 1,
    edges: corners.map((c, i) => {
      const ends = [key(c), key(corners[(i + 1) % 4])].sort() as [string, string];
      return { id: `e:${ends.join("-")}`, ends };
    }),
  });
  const quads = [0, 1].flatMap((s) => [
    [at(s, 0, 0), at(s, 1, 0), at(s, 1, 1), at(s, 0, 1)],
    [at(0, s, 0), at(1, s, 0), at(1, s, 1), at(0, s, 1)],
    [at(0, 0, s), at(1, 0, s), at(1, 1, s), at(0, 1, s)],
  ]);
  return { id, faces: quads.map(face) };
}

describe("hexReadiness", () => {
  it("finds four blocks and the linked edge groups in a 2 x 2 stack", () => {
    const r = hexReadiness([block("solid-0", 0), block("solid-1", 1), block("solid-2", 0, 1), block("solid-3", 1, 1)]);
    expect(r.solids.every((s) => s.block)).toBe(true);
    expect(r.solids[0].neighbours).toEqual(["solid-1", "solid-2"]);
    // Along x two groups (one per column), along y two, along z one.
    expect(r.edgeGroups.map((g) => g.length).sort((a, b) => a - b)).toEqual([6, 6, 6, 6, 9]);
    expect(r.edgeGroups.flat()).toHaveLength(33);
  });

  it("refuses a drilled block and names both holed faces", () => {
    const drilled = block("solid-0", 0);
    drilled.faces[0] = { ...drilled.faces[0], id: "face-top", loops: 2 };
    drilled.faces[3] = { ...drilled.faces[3], id: "face-bottom", loops: 2 };
    drilled.faces.push({ id: "face-bore", loops: 1, edges: [] });
    const [s] = hexReadiness([drilled]).solids;
    expect(s.block).toBe(false);
    expect(s.faultFaces).toEqual(["face-top", "face-bottom", "face-bore"]);
    expect(s.reasons[0]).toBe("7 faces, not six");
  });

  it("does not connect boxes that share no face", () => {
    const r = hexReadiness([block("solid-0", 0), block("solid-1", 1, 0, 5)]);
    expect(r.solids.map((s) => s.neighbours)).toEqual([[], []]);
    expect(r.edgeGroups).toHaveLength(6);
  });
});
