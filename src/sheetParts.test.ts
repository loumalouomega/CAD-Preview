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
