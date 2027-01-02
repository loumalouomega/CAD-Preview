import { describe, expect, it } from "vitest";
import type { Part } from "./protocol";
import { sheetPartOptions } from "./sheetParts";

const part = (name: string, volumes: string[], material?: string) => ({ id: name, name, color: "#fff", volumes, surfaces: [], lines: [], points: [], ...(material ? { material: { name: material } } : {}) }) as unknown as Part;
const parts = [part("Bolt", ["solid-0"]), part("Bush", ["solid-1"], "Brass"), part("Seat", [])];
const PAT = "*A\n0,0,0,0,3\n*B\n90,0,0,0,3";
const cut = { partHatching: false, partsList: false, sections: [1], viewSections: [] };

describe("hatching by Part on a sheet", () => {
  it("gives Parts, materials and the rest their patterns, without telling the others apart", () => {
    const r = sheetPartOptions({ ...cut, hatchPatterns: { file: "x.pat", use: { brass: "B" } } }, parts, true, PAT);
    expect(r.partHatches?.map((p) => p.hatch?.name)).toEqual([undefined, "B"]);
    expect([r.hatchesDiffer, r.cutHatch, r.warnings]).toEqual([false, undefined, []]);
  });

  it("draws one pattern everywhere without looking at Parts", () => {
    const r = sheetPartOptions({ ...cut, hatchPatterns: { file: "x.pat" } }, [], false, PAT);
    expect([r.cutHatch?.name, r.partHatches, r.warnings]).toEqual(["A", undefined, []]);
    expect(sheetPartOptions({ ...cut, partHatching: true, hatchPatterns: { file: "x.pat" } }, parts, true, PAT)).toMatchObject({ hatchesDiffer: true, partHatches: [{ hatch: { name: "A" } }, { hatch: { name: "A" } }] });
  });

  it("says when there is no cut, and when a mesh has no Parts to hatch", () => {
    const none = sheetPartOptions({ ...cut, sections: [], hatchPatterns: { file: "x.pat" } }, parts, true, PAT);
    expect([none.cutHatch, none.warnings]).toEqual([undefined, [expect.stringContaining("this sheet has none")]]);
    const mesh = sheetPartOptions({ ...cut, hatchPatterns: { file: "x.pat", use: { "*": "A", Bolt: "B" } } }, parts, false, PAT);
    expect([mesh.cutHatch?.name, mesh.partHatches, mesh.warnings]).toEqual(["A", undefined, [expect.stringContaining("needs a B-rep source")]]);
  });
});

describe("exploded views on a sheet", () => {
  const views = [{ name: "Service", steps: [{ move: [{ part: "Bolt" }], direction: [0, 0, 1] as [number, number, number], distance: 20 }, { move: [{ part: "Bush" }, { part: "Ring" }], direction: [1, 0, 0] as [number, number, number], distance: 5 }] }];
  const sheet = (name: string, step?: number) => ({ ...cut, sections: [], exploded: [{ view: "iso-ftr", name, ...(step ? { step } : {}) }] });

  it("moves the solids of each step and reports a Part that is gone", () => {
    const r = sheetPartOptions(sheet("Service"), parts, true, undefined, views);
    expect(r.exploded).toEqual([{ view: "iso-ftr", exploded: { label: "Service", moves: [{ solid: "solid-0", by: [[0, 0, 20]] }, { solid: "solid-1", by: [[5, 0, 0]] }], groups: [{ name: "Bolt", solids: ["solid-0"] }, { name: "Bush", solids: ["solid-1"] }] } }]);
    expect(r.warnings).toEqual(['Exploded view "Service", step 2: "Ring" is no longer in the model.']);
  });

  it("stops at a step, and draws a view it does not know assembled", () => {
    const first = sheetPartOptions(sheet("Service", 1), parts, true, undefined, views);
    expect([first.exploded![0]!.exploded.label, first.exploded![0]!.exploded.moves.length, first.warnings]).toEqual(["Service, step 1", 1, []]);
    const none = sheetPartOptions(sheet("Open"), parts, true, undefined, views);
    expect([none.exploded, none.warnings]).toEqual([undefined, ['The model has no exploded view "Open" — it has: Service. View "iso-ftr" is drawn assembled.']]);
  });
});
