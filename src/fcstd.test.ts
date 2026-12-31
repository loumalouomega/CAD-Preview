import * as fs from "node:fs";
import * as path from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { composePlacement, placementOf, readFcstd, readPlacementList, uniformColor, type Placement } from "./fcstd";
import { buildPartsFromCsgColors, csgColorPartsNote } from "./csgColorParts";
import { exportTargetsFor, SAVE_IN_PLACE_FORMATS } from "./exportTargets";
import { routeFile } from "./fileRouter";
import { resolveEffectiveSource } from "./scadService";

interface Obj { type: string; props?: string; visible?: boolean; ext?: string; view?: string }
const label = (s: string) => `<Property name="Label"><String value="${s}"/></Property>`;
const shape = (f: string) => `<Property name="Shape"><Part file="${f}"/></Property>`;
const at = (x: number, y = 0, z = 0, q = "0,0,0,1", name = "Placement") => {
  const [a, b, c, d] = q.split(",");
  return `<Property name="${name}"><PropertyPlacement Px="${x}" Py="${y}" Pz="${z}" Q0="${a}" Q1="${b}" Q2="${c}" Q3="${d}"/></Property>`;
};
const group = (...names: string[]) => `<Property name="Group"><LinkList count="${names.length}">${names.map((n) => `<Link value="${n}"/>`).join("")}</LinkList></Property>`;
const link = (name: string, file = "") => `<Property name="LinkedObject"><XLink file="${file}" name="${name}"/></Property>`;
const QUARTER = "0,0,0.7071067811865476,0.7071067811865476";

function doc(objects: Record<string, Obj>, opts: { gui?: boolean; files?: Record<string, Uint8Array> } = {}): Uint8Array {
  const names = Object.entries(objects);
  const files: Record<string, Uint8Array> = { ...opts.files };
  files["Document.xml"] = strToU8(`<?xml version='1.0'?><Document SchemaVersion="4" ProgramVersion="0.15R1"><Objects Count="${names.length}">${names.map(([n, o]) => `<Object type="${o.type}" name="${n}"/>`).join("")}</Objects><ObjectData>${names
    .map(([n, o]) => `<Object name="${n}">${o.ext ? `<Extensions><Extension type="${o.ext}" name="E"/></Extensions>` : ""}<Properties>${o.props ?? ""}</Properties></Object>`).join("")}</ObjectData></Document>`);
  for (const [, o] of names) for (const m of (o.props ?? "").matchAll(/<Part file="([^"]+)"/g)) files[m[1]] = strToU8("DBRep_DrawableShape");
  if (opts.gui !== false) {
    files["GuiDocument.xml"] = strToU8(`<Document><ViewProviderData>${names
      .map(([n, o]) => `<ViewProvider name="${n}"><Properties><Property name="Visibility"><Bool value="${o.visible !== false}"/></Property>${o.view ?? ""}</Properties></ViewProvider>`).join("")}</ViewProviderData></Document>`);
  }
  return zipSync(files);
}
const point = (p: Placement, [x, y, z]: number[]) => [0, 4, 8].map((r) => +(p[r]! * x! + p[r + 1]! * y! + p[r + 2]! * z! + p[r + 3]!).toFixed(6));

describe("placements", () => {
  it("turns, then moves", () => {
    const quarter = placementOf([10, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    expect(point(quarter, [1, 0, 0])).toEqual([10, 1, 0]);
    expect(point(composePlacement(quarter, placementOf([0, 5, 0], [0, 0, 0, 1])), [1, 0, 0])).toEqual([5, 1, 0]);
  });

  it("reads a list of placements in either precision", () => {
    const wide = new Uint8Array(4 + 56), v = new DataView(wide.buffer);
    v.setUint32(0, 1, true); [1, 2, 3, 0, 0, 0, 1].forEach((n, i) => v.setFloat64(4 + 8 * i, n, true));
    expect(point(readPlacementList(wide)[0]!, [0, 0, 0])).toEqual([1, 2, 3]);
    const narrow = new Uint8Array(4 + 28), n = new DataView(narrow.buffer);
    n.setUint32(0, 1, true); [1, 2, 3, 0, 0, 0, 1].forEach((x, i) => n.setFloat32(4 + 4 * i, x, true));
    expect(point(readPlacementList(narrow)[0]!, [0, 0, 0])).toEqual([1, 2, 3]);
    expect(readPlacementList(wide.slice(0, 30))).toEqual([]);
  });
});

describe("colours", () => {
  it("reads one colour, and none when the faces differ", () => {
    const colors = (...c: number[]) => { const b = new Uint8Array(4 + 4 * c.length), v = new DataView(b.buffer); v.setUint32(0, c.length, true); c.forEach((x, i) => v.setUint32(4 + 4 * i, x, true)); return b; };
    expect(uniformColor(colors(0xff800000), "colors")).toBe("#ff8000");
    expect(uniformColor(colors(0xff800000, 0xff800000), "colors")).toBe("#ff8000");
    expect(uniformColor(colors(0xff800000, 0x00ff0000), "colors")).toBeUndefined();
    expect(uniformColor(undefined, "materials")).toBeUndefined();
  });
});

describe("readFcstd", () => {
  it("shows what the author left visible, once", () => {
    const m = readFcstd(doc({
      Box: { type: "Part::Box", props: label("Box") + shape("a.brp"), visible: false },
      Cut: { type: "Part::Cut", props: label("Plate") + shape("b.brp") + '<Property name="Base"><Link value="Box"/></Property>' },
      Sketch: { type: "Sketcher::SketchObject", props: shape("c.brp") },
      Body: { type: "PartDesign::Body", props: label("Bracket") + shape("d.brp") + group("Pad", "Pocket") },
      Pad: { type: "PartDesign::Pad", props: shape("e.brp") },
      Pocket: { type: "PartDesign::Pocket", props: shape("f.brp") },
    }));
    expect(m.instances.map((i) => [i.label, i.entry])).toEqual([["Plate", "b.brp"], ["Bracket", "d.brp"]]);
  });

  it("places what is inside a Part, but not what is inside a plain group", () => {
    const m = readFcstd(doc({
      Part: { type: "App::Part", props: label("Outer") + at(100, 0, 0, QUARTER) + group("Inner") },
      Inner: { type: "App::Part", props: label("Inner") + at(10) + group("Box") },
      Box: { type: "Part::Box", props: label("Box") + at(7) + shape("a.brp") },
      Group: { type: "App::DocumentObjectGroup", props: label("Group") + group("Box2"), visible: false },
      Box2: { type: "Part::Box", props: label("Box") + shape("b.brp") },
    }));
    expect(m.instances.map((i) => [i.path, i.keepOwn, point(i.placement, [0, 0, 0])])).toEqual([
      [["Outer", "Inner"], true, [100, 10, 0]],
      [["Group"], true, [0, 0, 0]],
    ]);
  });

  it("draws an object once when both its Part and a group list it", () => {
    const m = readFcstd(doc({
      Group: { type: "App::DocumentObjectGroup", props: label("All") + group("Body") },
      Part: { type: "App::Part", props: label("Part") + at(5) + group("Body", "Group") },
      Body: { type: "PartDesign::Body", props: label("Body") + shape("a.brp") + '<Property name="Model"><LinkList count="1"><Link value="Pad"/></LinkList></Property>' },
      Pad: { type: "PartDesign::Pad", props: shape("b.brp") },
    }));
    expect(m.instances.map((i) => [i.entry, point(i.placement, [0, 0, 0])])).toEqual([["a.brp", [5, 0, 0]]]);
  });

  it("lets a link replace its target's placement, unless told to keep it", () => {
    const m = readFcstd(doc({
      Box: { type: "Part::Box", props: at(7) + shape("a.brp"), visible: false },
      Link: { type: "App::Link", props: label("Copy") + link("Box") + at(1, 0, 0, undefined, "LinkPlacement") },
      Link2: { type: "App::Link", props: label("Moved") + link("Box") + at(2) + '<Property name="LinkTransform"><Bool value="true"/></Property>' },
    }));
    expect(m.instances.map((i) => [i.label, i.keepOwn, point(i.placement, [0, 0, 0])])).toEqual([["Copy", false, [1, 0, 0]], ["Moved", true, [2, 0, 0]]]);
  });

  it("places each copy of a Draft array of links", () => {
    const list = new Uint8Array(4 + 2 * 56), v = new DataView(list.buffer);
    v.setUint32(0, 2, true); [0, 0, 0, 0, 0, 0, 1, 25, 0, 0, 0, 0, 0, 1].forEach((n, i) => v.setFloat64(4 + 8 * i, n, true));
    const m = readFcstd(doc({
      Beam: { type: "Part::Box", props: shape("a.brp"), visible: false },
      Array: { type: "Part::FeaturePython", ext: "App::LinkExtensionPython", props: label("Beams") + '<Property name="Base"><Link value="Beam"/></Property><Property name="PlacementList"><PlacementList file="PlacementList"/></Property>' },
    }, { files: { PlacementList: list } }));
    expect(m.instances.map((i) => [i.label, i.entry, point(i.placement, [0, 0, 0])])).toEqual([["Beams 1", "a.brp", [0, 0, 0]], ["Beams 2", "a.brp", [25, 0, 0]]]);
  });

  it("asks the array, not the copy, which copies of an expanded link are hidden", () => {
    const m = readFcstd(doc({
      Box: { type: "Part::Box", props: shape("a.brp"), visible: false },
      Link: { type: "App::Link", props: label("Screw") + link("Box") + '<Property name="ElementCount"><Integer value="3"/></Property><Property name="ElementList"><LinkList><Link value="E0"/><Link value="E1"/><Link value="E2"/></LinkList></Property><Property name="VisibilityList"><BoolList value="110"/></Property>' },
      ...Object.fromEntries([0, 1, 2].map((i) => [`E${i}`, { type: "App::LinkElement", props: at(i), visible: false }])),
    }));
    expect(m.instances.map((i) => point(i.placement, [0, 0, 0])[0])).toEqual([1, 2]);
  });

  it("does not draw a building floor's own copy of its contents", () => {
    const m = readFcstd(doc({
      Floor: { type: "App::GeometryPython", ext: "App::GroupExtensionPython", props: label("Floor") + shape("all.brp") + group("Wall") },
      Wall: { type: "Part::FeaturePython", props: label("Wall") + shape("w.brp") },
    }));
    expect(m.instances.map((i) => i.entry)).toEqual(["w.brp"]);
  });

  it("names what it leaves out", () => {
    const m = readFcstd(doc({
      Box: { type: "Part::Box", props: shape("a.brp") },
      Far: { type: "App::Link", props: label("Motor") + link("Body", "motor.FCStd") },
      Big: { type: "App::Link", props: label("Big") + link("Box") + '<Property name="Scale"><Float value="2"/></Property>' },
      None: { type: "Part::Feature", props: label("Lost") + '<Property name="Shape"><Part file=""/></Property>' },
    }));
    expect(m.instances).toHaveLength(1);
    expect(m.warnings.join("\n")).toMatch(/"Motor" \(motor\.FCStd\)[\s\S]*"Big"[\s\S]*Lost[\s\S]*history is not imported/);
  });

  it("falls back to the shapes nothing was built from when the file does not say, or hides everything", () => {
    const objects: Record<string, Obj> = {
      Box: { type: "Part::Box", props: shape("a.brp"), visible: false },
      Cut: { type: "Part::Cut", props: shape("b.brp") + '<Property name="Base"><Link value="Box"/></Property>', visible: false },
    };
    for (const [bytes, says] of [[doc(objects, { gui: false }), "does not say"], [doc(objects), "is hidden"]] as const) {
      const m = readFcstd(bytes);
      expect(m.instances.map((i) => i.entry)).toEqual(["b.brp"]);
      expect(m.warnings.join()).toContain(says);
    }
  });

  it("refuses what it cannot show, and says why", () => {
    expect(() => readFcstd(strToU8("ISO-10303-21;"))).toThrow(/not a zip archive/);
    expect(() => readFcstd(zipSync({ a: strToU8("x") }))).toThrow(/no Document\.xml/);
    expect(() => readFcstd(doc({ Text: { type: "App::TextDocument" } }))).toThrow(/no shapes to show/);
    expect(() => readFcstd(doc({ Lost: { type: "Part::Feature", props: label("Lost") + '<Property name="Shape"><Part file=""/></Property>' } }))).toThrow(/no shapes to show\. .*Lost/);
    expect(() => readFcstd(doc({
      A: { type: "App::Link", props: link("B") }, B: { type: "App::Link", props: link("A") },
    }))).toThrow(/lead back to themselves/);
    expect(() => readFcstd(zipSync({ "Document.xml": new Uint8Array(3_000_000) }, { level: 9 }))).toThrow(/unpacks to more/);
  });

  // Where FreeCAD itself puts a point of each object: `scripts/freecad-fixtures/placements.py`.
  it("agrees with FreeCAD on a document of nested and linked parts", () => {
    const read = (f: string) => readFcstd(new Uint8Array(fs.readFileSync(path.join(__dirname, "../examples/FreeCAD", f))));
    const now = read("placements.FCStd"), old = read("placements-0.18.FCStd");
    expect(now.instances.map((i) => i.label)).toEqual(["Plate", "Plate001", "Plate001", "Plate copy", "Row 1", "Row 2", "Row 3", "Plate copy 2"]);
    expect(old.instances.map((i) => i.label)).toEqual(["Plate", "Plate001", "Loose"]);
    expect(old.program).toMatch(/^0\.18/);
    expect([now, old].map((m) => m.instances.slice(0, 2).map((i) => i.color))).toEqual([["#ff8000", "#0066cc"], ["#ff8000", "#0066cc"]]);
    // The middle of a 3 mm cube, in the link array.
    expect(point(now.instances[5]!.placement, [1.5, 1.5, 1.5])).toEqual([100.9959, 1.873015, 11.5]);
  });
});

describe("the FreeCAD route", () => {
  it("opens as a B-rep and is never written", async () => {
    expect(routeFile("a/Part.FCStd")).toEqual({ strategy: "occt", format: "fcstd" });
    const targets = exportTargetsFor({ strategy: "occt", format: "fcstd" }, true);
    expect(targets).toContain("step");
    expect(targets).not.toContain("fcstd");
    expect(SAVE_IN_PLACE_FORMATS.has("fcstd")).toBe(false);
    const bytes = doc({ Box: { type: "Part::Box", props: shape("a.brp") } });
    expect(await resolveEffectiveSource({ modelPath: "a.FCStd", format: "fcstd", readBytes: async () => bytes, warnings: [] })).toEqual({ bytes, format: "brep" });
    await expect(resolveEffectiveSource({ modelPath: "a.FCStd", format: "fcstd", readBytes: async () => strToU8("no"), warnings: [] })).rejects.toThrow(/not a zip/);
  });

  it("makes a Part per object, with its name and colour", () => {
    const groups = [{ name: "Plate", color: "#ff8000", solidIds: ["solid-0"] }];
    expect(buildPartsFromCsgColors(groups)).toMatchObject([{ name: "Plate", color: "#ff8000", volumes: ["solid-0"] }]);
    expect(csgColorPartsNote(1, groups)).toMatch(/FreeCAD/);
  });
});
