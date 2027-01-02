import { describe, expect, it } from "vitest";
import { hexReadiness, sweepReadiness, type FaceFact, type SolidFact } from "./hexReadiness";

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

  it("does not call a block one whose face a smaller neighbour divides", () => {
    const [s] = hexReadiness([{ ...block("solid-0", 0), partialContacts: [{ face: "face-3", by: "solid-1" }, { face: "face-5", by: "solid-1" }, { face: "face-3", by: "solid-2" }] }]).solids;
    expect(s.block).toBe(false);
    expect(s.faultFaces).toEqual(["face-3", "face-5"]);
    expect(s.reasons).toEqual(["solid-1 touches only part of face-3, face-5, which a conformal mesh divides", "solid-2 touches only part of face-3, which a conformal mesh divides"]);
  });

  it("does not connect boxes that share no face", () => {
    const r = hexReadiness([block("solid-0", 0), block("solid-1", 1, 0, 5)]);
    expect(r.solids.map((s) => s.neighbours)).toEqual([[], []]);
    expect(r.edgeGroups).toHaveLength(6);
  });

  it("reports the swept check beside the block check, naming the end faces", () => {
    const plane = (id: string, centre: [number, number, number], normal: [number, number, number]) =>
      ({ id, type: "plane", area: 1, centre, plane: { origin: centre, normal } });
    const faces = [
      plane("face-7", [0.5, 0, 0], [1, 0, 0]), plane("face-8", [-0.5, 0, 0], [-1, 0, 0]),
      plane("face-9", [0, 0, 0.5], [0, 0, 1]), plane("face-10", [0, 0, -0.5], [0, 0, -1]),
    ];
    const bore = { id: "face-11", type: "cylinder", area: 1, centre: [0, 0, 0] as [number, number, number], cylinderAxis: [0, 0, 1] as [number, number, number] };
    const sweep = sweepReadiness([...faces, bore]);
    expect(sweep).toEqual({ sweepable: true, from: "face-10", to: "face-9", length: 1 });
    expect(hexReadiness([{ ...block("solid-0", 0), sweep }]).solids[0]).toMatchObject({ block: true, sweep });
    const pad = { face: "face-9", by: "solid-1" };
    expect(sweepReadiness([...faces, bore], [pad])).toEqual({ sweepable: false, reason: "solid-1 touches only part of face-9, an end of the sweep" });
    expect(sweepReadiness(faces, [pad])).toMatchObject({ sweepable: true });
    expect(sweepReadiness(faces, [{ ...pad, face: "face-5" }])).toMatchObject({ sweepable: true });
    expect(sweepReadiness([...faces, { ...bore, type: "sphere" }])).toEqual({ sweepable: false, reason: expect.stringContaining("face-11 is a sphere") });
  });
});
