import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { buildPartsFromCsgColors, csgColorPartsNote } from "./csgColorParts";
import { conditionText, validateStated } from "./statedCondition";
import { densityOf, readFcstdAnalyses, readVectorList } from "./fcstdFem";
import { setupGroups, type EntityIds, type FcstdSetup } from "./fcstdSetupParts";
import { parsePartsJson, serializePartsFile } from "./partsSidecar";

const example = (name: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, "../examples/FreeCAD", name)));

describe("readFcstdAnalyses", () => {
  const [a, ...more] = readFcstdAnalyses(example("fem-setup.FCStd"));
  const of = (name: string) => a!.conditions.find((c) => c.name === name)!;

  it("reads every condition with its value in plain units", () => {
    expect(more).toEqual([]);
    expect(a!.conditions.map((c) => [c.name, c.role, conditionText(c)])).toEqual([
      ["Clamped_edge_face", "fixed", "fixed support"],
      ["Pull", "loaded", "force: total force 250 N, direction (0, 0, 1)"],
      ["Cover_pressure", "loaded", "pressure: 0.2 MPa, acts into the face"],
      ["Pin_in_hole", undefined, "contact: friction coefficient 0.15"],
      ["No_lift", undefined, "displacement: z 0 mm"],
      ["On_the_removed_top", "fixed", "fixed support"],
      ["Gravity", undefined, "gravity: acceleration 9.80665 m/s², direction (0, 0, -1)"],
      ["Not_used", "loaded", "force: total force 1 N, direction (-1, 0, 0)"],
    ]);
    expect(of("Not_used").suppressed).toBe(true);
    expect(of("Pin_in_hole").references).toEqual([{ object: "Pin", element: "Face1" }, { object: "Plate", element: "Face7" }]);
  });

  it("reads the points saved on the faces, in final position", () => {
    expect(of("Clamped_edge_face").points.length).toBe(12);
    expect(of("Clamped_edge_face").points.every((p) => Math.abs(p[0]) < 1e-9)).toBe(true);
    // The pin is moved by the assembly that holds it.
    expect(of("Pull").points.every((p) => Math.abs(p[2] - 30) < 1e-9 && Math.hypot(p[0] - 20, p[1] - 15) < 5.001)).toBe(true);
  });

  it("reads materials", () => {
    expect(a!.materials.map((m) => [m.name, m.density, m.references.length, m.properties.YoungsModulus])).toEqual([
      ["Steel S235", 7.85, 1, "210000 MPa"], ["Aluminium 6061", 2.7, 0, "68900 MPa"],
    ]);
    expect(densityOf("7900 kg/m^3")).toBe(7.9);
    expect(densityOf("7.9e-06 kg/mm^3")).toBe(7.9);
    expect(densityOf("7900,5 kg/m³")).toBe(7.9005);
    for (const bad of [undefined, "", "7900", "heavy", "7900 lb/ft^3", "-1 kg/m^3"]) expect(densityOf(bad)).toBeUndefined();
  });

  it("finds none in a document without a set-up, and no points in a damaged list", () => {
    expect(readFcstdAnalyses(example("placements.FCStd"))).toEqual([]);
    expect(readVectorList(new Uint8Array([2, 0, 0, 0, 1]))).toEqual([]);
  });
});

describe("setupGroups", () => {
  const faces = (...surfaces: string[]): EntityIds => ({ volumes: [], surfaces, lines: [], points: [] });
  const solids = (...volumes: string[]): EntityIds => ({ volumes, surfaces: [], lines: [], points: [] });
  const objects = [{ name: "Plate", color: "#111111", solidIds: ["solid-0"] }, { name: "Pin", color: "#222222", solidIds: ["solid-1"] }];
  const setup = (over: Partial<FcstdSetup>): FcstdSetup => ({ name: "A", conditions: [], materials: [], ...over });

  it("makes a Part per condition, and two for a contact with the last face leading", () => {
    const { groups, warnings } = setupGroups([setup({
      conditions: [
        { name: "Pin", kind: "fixed support", role: "fixed", values: [], on: [faces("face-1"), faces("face-2", "face-9")] },
        { name: "C", kind: "contact", values: [], on: [faces("face-3"), faces("face-4"), faces("face-5")] },
        { name: "T", kind: "tie", values: [], on: [faces("face-3"), faces("face-5")] },
        { name: "Skin", kind: "shell thickness", values: [{ name: "thickness", value: 2.5, unit: "mm" }], on: [faces("face-6")] },
      ],
    })], objects);
    const parts = parsePartsJson(serializePartsFile("a.FCStd", buildPartsFromCsgColors(groups)));
    expect(parts.slice(2).map((p) => [p.name, p.role, p.surfaces, p.thicknessMm])).toEqual([
      // "Pin" is taken by an object.
      ["Pin (2)", "fixed", ["face-1", "face-2", "face-9"], undefined],
      ["C (primary)", "contact-primary", ["face-5"], undefined],
      ["C (secondary)", "contact-secondary", ["face-3", "face-4"], undefined],
      ["T (primary)", "interface", ["face-5"], undefined],
      ["T (secondary)", "interface", ["face-3"], undefined],
      ["Skin", undefined, ["face-6"], 2.5],
    ]);
    expect(parts.map((p) => p.stated && conditionText(p.stated))).toEqual([undefined, undefined, "fixed support", "contact", "contact", "tie", "tie", "shell thickness: thickness 2.5 mm"]);
    expect(warnings).toEqual([]);
    expect(csgColorPartsNote(parts.length, groups)).toMatch(/6 from its simulation set-up.*nothing is applied/);
  });

  it("gives the material without solids to those no other material names", () => {
    const steel = { name: "Steel", density: 7.9, properties: { YoungsModulus: "210000 MPa" } }, foam = { name: "Foam", properties: {} };
    const { groups } = setupGroups([setup({ materials: [{ ...foam, on: [] }, { ...steel, on: [solids("solid-1")] }] })], objects);
    expect(groups.map((g) => [g.name, g.material, g.density])).toEqual([["Plate", { name: "Foam", card: {} }, undefined], ["Pin", { name: "Steel", density: 7.9, card: { YoungsModulus: "210000 MPa" } }, 7.9]]);
    // One solid of an object that holds two needs a Part of its own.
    const both = [{ name: "Pair", color: "#111111", solidIds: ["solid-0", "solid-1"] }];
    expect(setupGroups([setup({ materials: [{ ...steel, on: [solids("solid-1")] }] })], both).groups.map((g) => [g.name, g.solidIds, g.material?.name])).toEqual([["Pair", ["solid-0", "solid-1"], undefined], ["Steel", ["solid-1"], "Steel"]]);
  });

  it("keeps the values and the material card in the sidecar, and drops malformed ones", () => {
    const stated = { kind: "force", values: [{ name: "total force", value: 250, unit: "N" }, { name: "direction", value: [0, 0, 1] as [number, number, number] }] };
    const material = { name: "Steel", card: { YoungsModulus: "210000 MPa" } };
    const [part] = buildPartsFromCsgColors([{ name: "P", color: "#111111", solidIds: [], surfaces: ["face-1"], stated, material }]);
    expect(parsePartsJson(serializePartsFile("a.FCStd", [part!]))[0]).toMatchObject({ stated, material });
    expect(validateStated({ kind: "force", values: [{ name: "x", value: NaN }, null, { value: 1 }, { name: "v", value: [1, 2] }, { name: "ok", value: "2*t" }] })).toEqual({ kind: "force", values: [{ name: "ok", value: "2*t" }] });
    for (const bad of [undefined, null, "force", {}, { kind: 3 }]) expect(validateStated(bad)).toBeUndefined();
  });

  it("says which analysis a condition belongs to when there are several", () => {
    const on = [{ volumes: [], surfaces: ["face-1"], lines: [], points: [] }];
    const setup = (name: string) => ({ name, materials: [], conditions: [{ name: "Fixed", kind: "fixed support", role: "fixed" as const, values: [], on }] });
    expect(setupGroups([setup("Solid")], []).groups[0]!.stated).toEqual({ kind: "fixed support", values: [] });
    const { groups, warnings } = setupGroups([setup("Solid"), setup("Shell")], []);
    expect(groups.map((g) => [g.name, g.stated!.analysis])).toEqual([["Fixed", "Solid"], ["Fixed (2)", "Shell"]]);
    expect(validateStated(groups[1]!.stated)).toEqual(groups[1]!.stated);
    expect(warnings.join()).toMatch(/2 FreeCAD analyses .*one analysis at a time/);
  });

  it("names what has no Part and why", () => {
    const { groups, warnings } = setupGroups([setup({
      conditions: [
        { name: "Lost", kind: "force", role: "loaded", values: [], on: [], unplaced: "Face9 was not found" },
        { name: "G", kind: "gravity", values: [], on: [] },
        { name: "Off", kind: "force", role: "loaded", values: [], on: [faces("face-0")], suppressed: true },
        { name: "Hot", kind: "temperature", values: [], on: [faces("face-0")] },
      ],
    }), setup({ name: "B" })], []);
    expect(groups.map((g) => g.name)).toEqual(["Hot"]);
    expect(warnings).toEqual([
      'No Part was made for these conditions of the FreeCAD set-up: "Lost" (force): Face9 was not found.',
      'These apply to the whole FreeCAD set-up and have no Part: "G" (gravity).',
      'These Parts come from FreeCAD conditions that no Part role describes: "Hot" (temperature).',
      'Left out, because they are switched off in FreeCAD: "Off".',
      'This document holds 2 FreeCAD analyses ("A", "B"). Their conditions are all here as Parts; use those of one analysis at a time.',
    ]);
    // Without a set-up nothing changes.
    expect(setupGroups([], objects)).toEqual({ groups: objects, warnings: [] });
  });
});
