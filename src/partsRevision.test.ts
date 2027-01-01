import { describe, expect, it } from "vitest";
import { carriedParts, matchPartsRevision, mergeCarriedParts, openReviews, type RevisionEntity } from "./partsRevision";
import type { Vec3 } from "./entityRebind";
import type { Part } from "./protocol";

type Hole = [x: number, y: number, r: number];

/** A plate lying on z = 0, holes through it, as the kernel measures it. */
function plate(holes: Hole[], size: Vec3 = [100, 60, 10], at: (p: Vec3) => Vec3 = (p) => p, scale = 1): RevisionEntity[] {
  const [l, w, h] = size;
  const turned = (v: Vec3): Vec3 => { const o = at([0, 0, 0]), p = at(v); return [0, 1, 2].map((i) => (p[i]! - o[i]!) / scale) as Vec3; };
  const face = (centre: Vec3, box: Vec3, measure: number, normal: Vec3): RevisionEntity => ({
    id: "", kind: "face", centre: at(centre), size: turned(box).map((v) => Math.abs(v) * scale) as Vec3, measure: measure * scale ** 2, type: "plane", solid: "solid-0",
    surface: { kind: "plane", origin: at(centre), normal: turned(normal) },
  });
  const drilled = l * w - holes.reduce((s, [, , r]) => s + Math.PI * r * r, 0);
  const faces = [
    face([-l / 2, 0, h / 2], [0, w, h], w * h, [-1, 0, 0]), face([l / 2, 0, h / 2], [0, w, h], w * h, [1, 0, 0]),
    face([0, -w / 2, h / 2], [l, 0, h], l * h, [0, -1, 0]), face([0, w / 2, h / 2], [l, 0, h], l * h, [0, 1, 0]),
    face([0, 0, 0], [l, w, 0], drilled, [0, 0, -1]), face([0, 0, h], [l, w, 0], drilled, [0, 0, 1]),
    ...holes.map(([x, y, r]): RevisionEntity => ({
      id: "", kind: "face", centre: at([x, y, h / 2]), size: turned([2 * r, 2 * r, h]).map((v) => Math.abs(v) * scale) as Vec3, measure: 2 * Math.PI * r * h * scale ** 2, type: "cylinder", solid: "solid-0",
      surface: { kind: "cylinder", radius: r * scale, axisLocation: at([x, y, 0]), axisDirection: turned([0, 0, 1]) },
    })),
  ].map((f, i) => ({ ...f, id: `face-${i}` }));
  return [{ id: "solid-0", kind: "solid", centre: at([0, 0, h / 2]), size: turned([l, w, h]).map((v) => Math.abs(v) * scale) as Vec3, measure: drilled * h * scale ** 3 }, ...faces];
}
const part = (name: string, surfaces: string[], more: Partial<Part> = {}): Part => ({ name, color: "#123456", volumes: [], surfaces, lines: [], points: [], ...more });
const HOLES: Hole[] = [[-30, -15, 4], [30, -15, 4], [-30, 15, 4], [30, 15, 4]];
const PARTS = [part("Body", [], { volumes: ["solid-0"] }), part("Top", ["face-5"]), part("Left", ["face-0"]), part("Bolt 1", ["face-6"]), part("Bolt 4", ["face-9"])];
const statuses = (after: RevisionEntity[]): Record<string, string> => Object.fromEntries(matchPartsRevision(PARTS, plate(HOLES), after).parts.map((p) => [p.name, p.status]));

describe("matchPartsRevision", () => {
  it("keeps every Part when one hole moved, except that hole's", () => {
    const moved = plate([HOLES[0]!, HOLES[1]!, HOLES[2]!, [34, 15, 4]]);
    expect(statuses(moved)).toEqual({ Body: "kept", Top: "kept", Left: "kept", "Bolt 1": "kept", "Bolt 4": "review" });
    const [hole] = matchPartsRevision(PARTS, plate(HOLES), moved).parts[4]!.entities;
    expect(hole!.options).toEqual([{ ids: ["face-9"], text: "moved by 4, 0, 0" }]);
  });

  it("does not pick between two holes that both moved", () => {
    const [hole] = matchPartsRevision(PARTS, plate(HOLES), plate([HOLES[0]!, [34, -15, 4], HOLES[2]!, [34, 15, 4]])).parts[4]!.entities;
    expect(hole!.status).toBe("review");
    expect(hole!.options!.map((o) => o.ids.join())).toEqual(["face-9", "face-7"]);
  });

  it("follows faces by their place, not by their number", () => {
    const shuffled = plate([...HOLES].reverse());
    const r = matchPartsRevision(PARTS, plate(HOLES), shuffled);
    expect(r.parts[3]!.entities[0]).toMatchObject({ status: "same", newIds: ["face-9"] });
    expect(r.parts[4]!.entities[0]).toMatchObject({ status: "same", newIds: ["face-6"] });
  });

  it("pairs doubled lines by their order, and tells a free line from an edge", () => {
    const line = (id: string, solid?: string): RevisionEntity => ({ id, kind: "edge", centre: [0, 0, 10], size: [100, 0, 0], measure: 100, type: "line", direction: [1, 0, 0], ...(solid ? { solid } : {}) });
    const file = [...plate(HOLES), line("edge-0", "solid-0"), line("edge-1", "solid-0"), line("edge-2")];
    const entities = matchPartsRevision([part("Lines", [], { lines: ["edge-0", "edge-1", "edge-2"] })], file, file).parts[0]!.entities;
    expect(entities.map((m) => [m.status, m.newIds.join()])).toEqual([["same", "edge-0"], ["same", "edge-1"], ["same", "edge-2"]]);
  });

  it("reports a removed hole as lost and an enlarged one for review", () => {
    expect(statuses(plate(HOLES.slice(0, 3)))["Bolt 4"]).toBe("lost");
    expect(statuses(plate([HOLES[0]!, HOLES[1]!, HOLES[2]!, [30, 15, 5]]))["Bolt 4"]).toBe("review");
  });

  it("does not take the underside of a plate for its top", () => {
    const thicker = plate(HOLES, [100, 60, 14]);
    const top = matchPartsRevision(PARTS, plate(HOLES), thicker).parts[1]!.entities[0]!;
    expect(top.status).toBe("review");
    expect(top.options!.map((o) => o.ids.join())).toEqual(["face-5"]);
  });

  it("decides nothing when the files have no face in common", () => {
    const r = matchPartsRevision(PARTS, plate(HOLES), plate(HOLES.map(([x, y]) => [x + 3, y + 2, 5]), [120, 70, 14]));
    expect(r.frame.kind).toBe("unknown");
    expect(r.parts.flatMap((p) => p.entities).filter((m) => m.status === "same" || m.status === "changed")).toEqual([]);
  });

  it("recognises a change of unit and of axes", () => {
    const inches = matchPartsRevision(PARTS, plate(HOLES), plate(HOLES, undefined, (p) => p.map((v) => v / 25.4) as Vec3, 1 / 25.4));
    expect(inches.frame).toMatchObject({ kind: "converted", text: "the new file reads inches as millimetres" });
    const turned = matchPartsRevision(PARTS, plate(HOLES), plate(HOLES, undefined, ([x, y, z]) => [x + 7, -z, y + 3]));
    expect(turned.frame.kind).toBe("converted");
    for (const r of [inches, turned]) expect(r.parts.map((p) => p.status)).toEqual(["kept", "kept", "kept", "kept", "kept"]);
  });
});

describe("carriedParts", () => {
  const revision = matchPartsRevision(PARTS, plate(HOLES), plate([HOLES[0]!, HOLES[1]!, HOLES[2]!, [34, 15, 4]]));

  it("needs an answer for each entity under review, and only a listed one", () => {
    expect(openReviews(revision, {})).toEqual(["face-9"]);
    expect(openReviews(revision, { "face-9": ["face-1"] })).toEqual(["face-9"]);
    expect(openReviews(revision, { "face-9": ["face-9"] })).toEqual([]);
    expect(openReviews(revision, { "face-9": [] })).toEqual([]);
  });

  it("names a Part that is left without entities", () => {
    const { parts, left } = carriedParts(PARTS, revision, { "face-9": [] });
    expect(left).toEqual(["Bolt 4"]);
    expect(parts.map((p) => p.name)).toEqual(["Body", "Top", "Left", "Bolt 1"]);
  });

  it("keeps a Part's other properties but not a rule bound to an old edit", () => {
    const rule = { selector: { kind: "x" }, density: 7.8, id: "abc" } as unknown as Partial<Part>;
    const parts = [part("Top", ["face-5"], { ...rule, selectorOpKind: "addBox" } as Partial<Part>), part("Left", ["face-0"], { ...rule, selectorOpKind: "scene" } as Partial<Part>)];
    const carried = carriedParts(parts, matchPartsRevision(parts, plate(HOLES), plate(HOLES))).parts;
    expect(carried[0]).toMatchObject({ density: 7.8, id: "abc", surfaces: ["face-5"] });
    expect(carried[0]).not.toHaveProperty("selector");
    expect(carried[1]).toHaveProperty("selector");
  });

  it("replaces a Part of the same name and leaves the others", () => {
    const merged = mergeCarriedParts([part("Top", ["face-1"]), part("Mine", ["face-2"])], [part("Top", ["face-5"])]);
    expect(merged.replaced).toEqual(["Top"]);
    expect(merged.parts.map((p) => [p.name, p.surfaces])).toEqual([["Mine", ["face-2"]], ["Top", ["face-5"]]]);
  });
});
