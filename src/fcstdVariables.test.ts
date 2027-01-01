import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { applyVariableImport, describeVariableImport, evaluateVariables } from "./editVariables";
import { parseVariablesFcstd, readFcstdVariables } from "./fcstdVariables";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const cell = (address: string, content: string, alias?: string): string => `<Cell address="${address}" content="${esc(content)}"${alias ? ` alias="${alias}"` : ""} />`;
const label = (s: string): string => `<Property name="Label" type="App::PropertyString"><String value="${s}"/></Property>`;
const sheet = (name: string, text: string, ...cells: string[]): [string, string, string] =>
  [name, "Spreadsheet::Sheet", `${label(text)}<Property name="cells" type="Spreadsheet::PropertySheet"><Cells Count="${cells.length}">${cells.join("")}</Cells></Property>`];
const doc = (...objects: [string, string, string][]): Uint8Array =>
  zipSync({
    "Document.xml": strToU8(`<?xml version='1.0' encoding='utf-8'?><Document><Objects>${objects.map(([n, t]) => `<Object type="${t}" name="${n}"/>`).join("")}</Objects>
<ObjectData>${objects.map(([n, , p]) => `<Object name="${n}"><Properties>${p}</Properties></Object>`).join("")}</ObjectData></Document>`),
  });
const values = (bytes: Uint8Array): Record<string, number> => {
  const { values: v, errors } = evaluateVariables(applyVariableImport([], parseVariablesFcstd(bytes)));
  expect([...errors]).toEqual([]);
  return { ...v };
};

describe("FreeCAD variables", () => {
  it("keeps formulas, units and references between cells, in a usable order", () => {
    const bytes = doc(sheet("Spreadsheet", "Sizes",
      cell("B1", "=Length / 2", "half"), cell("B2", "120", "Length"), cell("C3", "=1.5 cm"), cell("B3", "=C3 + B2", "total"),
      cell("B4", "=.half * sin(30)", "s"), cell("B5", "3 in", "inch"), cell("B6", "=2 mm^2 + 1 m * 2 mm", "area"), cell("B7", "=5 µm", "small")));
    const { rows, skipped } = readFcstdVariables(bytes);
    expect(skipped).toEqual([]);
    expect(rows[0]).toEqual({ name: "Length", expr: "120", comment: "Sizes B2" });
    expect(rows[1]).toMatchObject({ name: "half", expr: "Length/2" });
    const v = values(bytes);
    expect(v).toMatchObject({ half: 60, total: 135, area: 2002 });
    expect(v.s).toBeCloseTo(30, 12);
    expect(v.inch).toBeCloseTo(76.2, 12);
    expect(v.small).toBeCloseTo(0.005, 15);
  });

  it("follows FreeCAD's own precedence for minus signs and powers", () => {
    expect(values(doc(sheet("S", "S", cell("A1", "=-2^2", "a"), cell("A2", "=2^3^2", "b"), cell("A3", "=2^-1", "c"), cell("A4", "=8 / 2 * 4", "d"), cell("A5", "=(a + 1) * -2", "e5")))))
      .toMatchObject({ a: 4, b: 64, c: 0.5, d: 16, e5: -10 });
  });

  it("reads variable sets, rounding whole numbers and keeping a stored value when a formula cannot be read", () => {
    const prop = (name: string, type: string, tag: string, value: string, note = ""): string => `<Property name="${name}" type="App::Property${type}" doc="${note}"><${tag} value="${value}"/></Property>`;
    const bytes = doc(["VarSet", "App::VarSet", `${label("Chair")}${prop("Height", "Length", "Float", "450.0", "Seat height")}${prop("Tilt", "Angle", "Float", "5")}${prop("Legs", "Integer", "Integer", "4")}${prop("Turn", "Float", "Float", "45")}${prop("Name", "String", "String", "x")}${prop("Load", "Force", "Float", "9")}
      <Property name="ExpressionEngine" type="App::PropertyExpressionEngine"><ExpressionEngine count="2"><Expression path="Legs" expression="Height / 120 mm"/><Expression path="Turn" expression="atan(1)"/></ExpressionEngine></Property>`]);
    const { rows } = readFcstdVariables(bytes);
    expect(rows.map((r) => r.name)).toEqual(["Height", "Tilt", "Legs", "Turn"]);
    expect(rows[0]).toEqual({ name: "Height", expr: "450[mm]", comment: "Seat height" });
    expect(rows[3]!.comment).toContain("Value only, the function atan() is not available here");
    expect(values(bytes)).toEqual({ Height: 450, Tilt: 5, Legs: 4, Turn: 45 });
  });

  it("tells apart the same alias on two sheets and follows references between them", () => {
    const bytes = doc(sheet("S1", "Left side", cell("A1", "3", "w")), sheet("S2", "Right", cell("A1", "=<<Left side>>.w * 2", "w"), cell("A2", "=S1.A1 + w", "sum"), cell("A3", "7", "max"), cell("A4", "1", "größe")));
    expect(values(bytes)).toEqual({ Left_side_w: 3, Right_w: 6, sum: 9, max_: 7, gro_e: 1 });
    expect(readFcstdVariables(bytes).rows.find((r) => r.name === "max_")!.comment).toBe("max: Right A3");
  });

  it("lists what it cannot read instead of guessing", () => {
    const bytes = doc(sheet("S", "S", cell("A1", "'HEA 120", "name"), cell("A2", "=w > 2 ? 1 : 0", "pick"), cell("A3", "=pick + 1", "after"), cell("A4", "=loop", "loop"), cell("A5", "=3 kg", "mass"), cell("A6", "=D1", "far"), cell("D1", "=D1"), cell("A7", "", "empty"), cell("A8", "2", "w"), cell("A9", "=trunc(w)", "cut")));
    const plan = parseVariablesFcstd(bytes);
    expect(plan.added.map((v) => v.name)).toEqual(["w"]);
    const lines = describeVariableImport(plan).join("\n");
    for (const s of ['"name": the cell holds text', '"pick": ">" cannot be read here', '"after": it uses "pick"', '"loop": it refers to itself', '"far": it refers to itself', 'the unit "kg"', '"empty": the cell is empty', "the function trunc()"]) expect(lines).toContain(s);
    expect(describeVariableImport(parseVariablesFcstd(doc()))).toEqual(["not imported: the document has no spreadsheet aliases and no variable sets"]);
  });
});
