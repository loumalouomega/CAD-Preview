import { describe, expect, it } from "vitest";
import { carryStored, explodedMoves, parseDirection, total, validateExplodedView, validateExplodedViews, viewFromDraft } from "./explodedViews";
import type { DesignRule } from "./designRules";
import type { Part } from "./protocol";

const part = (name: string, id: string, volumes: string[]): Part => ({ name, id, color: "#111111", volumes, surfaces: [], lines: [], points: [] });
const lid = part("Lid", "p1", ["solid-1"]), bolts = part("Bolts", "p2", ["solid-2", "solid-3"]), parts = [lid, bolts];
const view = viewFromDraft("Service", [
  { name: "Undo the bolts", parts: ["Bolts"], direction: "+Z", distance: 30 },
  { parts: ["Lid", "solid-4"], direction: [0, 3, 4], distance: 10 },
  { parts: ["Bolts"], direction: "-x", distance: 5 },
], parts);

describe("exploded views", () => {
  it("adds the moves of a solid up step by step", () => {
    const all = explodedMoves(view, parts);
    expect(all.moves.get("solid-2")!.map((m) => m.map((x) => x + 0))).toEqual([[0, 0, 30], [-5, 0, 0]]);
    expect(total(all.moves.get("solid-3")!).map((x) => x + 0)).toEqual([-5, 0, 30]);
    expect(all.moves.get("solid-4")![0]!.map((x) => Number(x.toFixed(9)))).toEqual([0, 6, 8]);
    expect(all.groups.map((g) => g.name)).toEqual(["Bolts", "Lid", "solid-4"]);
    expect([...explodedMoves(view, parts, 1).moves.keys()]).toEqual(["solid-2", "solid-3"]);
  });

  it("follows a renamed part, and skips and names one that is gone", () => {
    expect(explodedMoves(view, [{ ...lid, name: "Cover" }, bolts]).groups.map((g) => g.name)).toContain("Cover");
    const gone = explodedMoves(view, [lid]);
    expect(gone.skipped).toEqual(['Step 1 (Undo the bolts): "Bolts" is no longer in the model.', 'Step 3: "Bolts" is no longer in the model.']);
    expect([...gone.moves.keys()]).toEqual(["solid-1", "solid-4"]);
  });

  it("refuses what cannot be played", () => {
    expect(() => viewFromDraft("v", [{ parts: ["Nut"], direction: "+Z", distance: 1 }], parts)).toThrow('no part "Nut"');
    expect(() => viewFromDraft("v", [{ parts: ["face-3"], direction: "+Z", distance: 1 }], parts)).toThrow("only parts and solids");
    expect(() => viewFromDraft("v", [{ parts: ["Lid"], direction: "up", distance: 1 }], parts)).toThrow("no direction");
    expect(() => viewFromDraft("v", [{ parts: ["Lid"], direction: "+Z", distance: 0 }], parts)).toThrow("distance above 0");
    expect(() => viewFromDraft("v", [], parts)).toThrow("at least one step");
    expect(() => validateExplodedView({ name: " ", steps: [] })).toThrow("needs a name");
  });

  it("keeps what it can read of a file", () => {
    expect(validateExplodedViews([view, { name: "broken" }, 3])).toEqual([view]);
    expect(validateExplodedViews(undefined)).toEqual([]);
  });

  it("reads a direction as a person writes it", () => {
    expect(parseDirection("−Y").map((x) => x + 0)).toEqual([0, -1, 0]);
    expect(parseDirection("0, 0, 2")).toEqual([0, 0, 2]);
  });

  it("moves the solids of a view along when the numbers of the model change", () => {
    const rule: DesignRule = { name: "r", quantity: "mass", a: { id: "solid-4" }, max: 5 };
    const carried = carryStored(parts, [rule], [view]);
    expect(carried.parts).toHaveLength(4);
    const moved = carried.parts.map((p) => ({ ...p, volumes: p.volumes.map((id) => (id === "solid-4" ? "solid-7" : id)) }));
    const back = carried.back(moved);
    expect(back.rules[0]!.a).toEqual({ id: "solid-7" });
    expect(back.views[0]!.steps[1]!.move).toEqual([{ part: "Lid", partId: "p1" }, { id: "solid-7" }]);
    expect(carried.back(carried.parts).views[0]).toBe(view);
    const lost = carried.back(carried.parts.map((p, i) => (i === 3 ? { ...p, volumes: [] } : p)));
    expect(explodedMoves(lost.views[0]!, parts).skipped).toEqual(['Step 2: "solid-4" is no longer in the model.']);
  });
});
