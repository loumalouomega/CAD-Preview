import { describe, it, expect } from "vitest";
import { canonicalViewNames, parseScale, resolveSheetSettings, STANDARD_SCALE_LABELS, type SheetSettingsInput } from "./sheetSettings";
import { mergeSheetTemplates, parseSheetTemplatesJson, serializeSheetTemplatesJson, type SheetTemplateLibrary } from "./sheetTemplates";
import { drawingSheetFormHtml } from "./drawingSheetFormHtml";
import { layoutSheet, titleBlockExtraRows, SHEET } from "./drawingSheet";

describe("parseScale", () => {
  it("reads ratios and plain numbers, rejects nonsense", () => {
    expect(parseScale("1:2")).toBe(0.5);
    expect(parseScale("2:1")).toBe(2);
    expect(parseScale(" 3 : 4 ")).toBe(0.75);
    expect(parseScale(0.25)).toBe(0.25);
    expect(parseScale("0.5")).toBe(0.5);
    expect(parseScale("0:1")).toBeNull();
    expect(parseScale("big")).toBeNull();
    expect(parseScale(-1)).toBeNull();
    expect(STANDARD_SCALE_LABELS[0]).toBe("50:1");
  });
});

describe("resolveSheetSettings", () => {
  it("defaults to front/top/right/iso, first-angle, fit, svg, the file name", () => {
    const s = resolveSheetSettings({}, undefined, { title: "part.stp" });
    expect(s.views.map((v) => v.name)).toEqual(["front", "top", "right", "iso-ftr"]);
    expect([s.projection, s.paper, s.format, s.title, s.scale]).toEqual(["first", "fit", "svg", "part.stp", undefined]);
  });
  it("input beats template beats defaults, field by field (fields merge)", () => {
    const template = { views: ["front"], projection: "third", paper: "A3", scale: "1:2", fields: { author: "T", material: "Steel" } };
    const s = resolveSheetSettings({ paper: "A4", fields: { author: "Me" } }, template, { title: "x" });
    expect(s.views.map((v) => v.name)).toEqual(["front"]);
    expect([s.projection, s.paper, s.scale]).toEqual(["third", "A4", 0.5]);
    expect(s.fields).toEqual({ author: "Me", material: "Steel" });
  });
  it("falls back with warnings, never throws, except when no view survives", () => {
    const s = resolveSheetSettings({ views: ["front", "nope", "front"], paper: "B5", projection: "second", scale: "huge", format: "png" }, undefined, { title: "x" });
    expect(s.views).toHaveLength(1);
    expect([s.paper, s.projection, s.scale, s.format]).toEqual(["fit", "first", undefined, "svg"]);
    expect(s.warnings.join(" ")).toMatch(/Unknown view "nope".*repeated.*Unknown format.*Unknown paper.*Unknown projection.*Invalid scale/s);
    expect(() => resolveSheetSettings({ views: ["nope"] }, undefined, { title: "x" })).toThrow(/at least one named view/);
  });
  it("exploded: canonical view names, an optional step, and a warning for what does not read", () => {
    const views = ["front", "iso"], s = resolveSheetSettings({ views, exploded: { iso: "Service", front: { name: "Open", step: 2 } } }, undefined, { title: "x" });
    expect([s.exploded, s.warnings]).toEqual([[{ view: "iso-ftr", name: "Service" }, { view: "front", name: "Open", step: 2 }], []]);
    expect(resolveSheetSettings({}, undefined, { title: "x" }).exploded).toEqual([]);
    const bad = resolveSheetSettings({ views, exploded: { top: "Service", front: 3, iso: { name: "Service", step: 1.5 } } as never }, undefined, { title: "x" });
    expect(bad.exploded).toEqual([{ view: "iso-ftr", name: "Service" }]);
    expect(bad.warnings).toEqual([expect.stringContaining('names view "top"'), expect.stringContaining("exploded.front needs the name"), expect.stringContaining("whole number from 1")]);
    expect(resolveSheetSettings({ views, exploded: {} }, { exploded: { iso: "Service" } }, { title: "x" }).exploded).toEqual([]);
  });
  it("holeCallouts: input beats template beats off; a non-boolean warns", () => {
    expect(resolveSheetSettings({}, undefined, { title: "x" }).holeCallouts).toBe(false);
    expect(resolveSheetSettings({}, { holeCallouts: true }, { title: "x" }).holeCallouts).toBe(true);
    expect(resolveSheetSettings({ holeCallouts: false }, { holeCallouts: true }, { title: "x" }).holeCallouts).toBe(false);
    const bad = resolveSheetSettings({ holeCallouts: "yes" as unknown as boolean }, undefined, { title: "x" });
    expect(bad.holeCallouts).toBe(false);
    expect(bad.warnings.join(" ")).toMatch(/holeCallouts must be true or false/);
    const lib = parseSheetTemplatesJson(JSON.stringify({ templates: { a: { holeCallouts: true }, b: { holeCallouts: "x" } } }));
    expect(lib.a.holeCallouts).toBe(true);
    expect(lib.b.holeCallouts).toBeUndefined();
    expect(parseSheetTemplatesJson(serializeSheetTemplatesJson(lib)).a.holeCallouts).toBe(true);
  });
  it('treats scale "auto" as the automatic choice', () => {
    expect(resolveSheetSettings({ scale: "auto" }, { scale: "1:2" }, { title: "x" }).scale).toBeUndefined();
  });
  it("resolves sections against the sheet's own views and skips the bad ones with warnings", () => {
    const s = resolveSheetSettings(
      {
        views: ["front", "top"],
        sections: [
          { id: "A-A", label: "A—A", view: "FRONT", origin: [0, 0, 0], normal: [0, 1, 0] },
          { id: "A-A", view: "front", origin: [0, 0, 0], normal: [0, 1, 0] },
          { id: "B-B", view: "right", origin: [0, 0, 0], normal: [0, 1, 0] },
          { id: "", view: "front", origin: [0, 0, 0], normal: [0, 1, 0] },
          { id: "C-C", view: "front", origin: [0, 0] as unknown as [number, number, number], normal: [0, 1, 0] },
          { id: "D-D", view: "front", origin: [0, 0, 0], normal: [0, 0, 0] },
        ],
        viewSections: { top: { origin: [0, 0, 0], normal: [0, 0, 1] }, nope: { origin: [0, 0, 0], normal: [1, 0, 0] } },
      },
      undefined,
      { title: "x" }
    );
    expect(s.sections).toEqual([{ id: "A-A", label: "A—A", view: "front", origin: [0, 0, 0], normal: [0, 1, 0] }]);
    expect(s.viewSections).toEqual([{ view: "top", origin: [0, 0, 0], normal: [0, 0, 1], flip: false }]);
    expect(s.warnings.join(" ")).toMatch(/repeated.*names view "right".*non-empty id.*3-number origin.*non-zero normal.*matches no sheet view/s);
  });
  it("resolves detailViews against the sheet's own views and skips the bad ones with warnings", () => {
    const s = resolveSheetSettings(
      {
        views: ["front", "top"],
        detailViews: [
          { label: "B", view: "FRONT", center: [1, 2], radius: 5, magnification: 2 },
          { label: "B", view: "front", center: [0, 0], radius: 5, magnification: 2 },
          { label: "C", view: "right", center: [0, 0], radius: 5, magnification: 2 },
          { label: "", view: "front", center: [0, 0], radius: 5, magnification: 2 },
          { label: "D", view: "front", center: [0, 0], radius: -1, magnification: 2 },
          { label: "E", view: "front", center: [0, 0], radius: 5, magnification: 0 },
        ],
      },
      undefined,
      { title: "x" }
    );
    expect(s.detailViews).toEqual([{ label: "B", view: "front", center: [1, 2], radius: 5, magnification: 2 }]);
    expect(s.warnings.join(" ")).toMatch(/repeated.*names view "right".*non-empty label.*radius must be positive.*magnification must be positive/s);
  });
  it("takes a stepped cutting line in place of a plane", () => {
    const points: Array<[number, number, number]> = [[0, 0, 0], [5, 0, 0], [5, 0, 3], [9, 0, 3]];
    const s = resolveSheetSettings(
      {
        views: ["front"],
        sections: [
          { id: "A-A", view: "front", points, flip: true },
          { id: "B-B", view: "front", points, origin: [0, 0, 0] },
          { id: "C-C", view: "front", points: [[0, 0, 0]] },
          { id: "D-D", view: "front" },
        ],
      },
      undefined,
      { title: "x" }
    );
    expect(s.sections).toEqual([{ id: "A-A", view: "front", flip: true, points }, { id: "B-B", view: "front", points }]);
    expect(s.warnings.join(" ")).toMatch(/"B-B" has points and a plane.*"C-C" needs at least two.*"D-D" needs a 3-number origin and normal, or points/s);
  });
});

describe("the form's tick boxes", () => {
  const ticked = (html: string) => [...html.matchAll(/class="view" value="([^"]+)" checked/g)].map((m) => m[1]);
  it("ticks the iso view for the defaults and for a template that says iso", () => {
    expect(ticked(drawingSheetFormHtml({ defaultTitle: "part" }, "n"))).toEqual(["front", "top", "right", "iso-ftr"]);
    expect(ticked(drawingSheetFormHtml({ defaultTitle: "part", initial: { views: ["iso", "back"] } }, "n"))).toEqual(["back", "iso-ftr"]);
    expect(canonicalViewNames(["ISO", "top", "sideways"])).toEqual(["iso-ftr", "top", "sideways"]);
  });
});

describe("sheet templates", () => {
  it("round-trips and drops malformed entries/fields", () => {
    const lib: SheetTemplateLibrary = {
      a: {
        name: "a",
        views: ["front"],
        paper: "A3",
        scale: "1:5",
        fields: { author: "X" },
        sections: [
          { id: "A-A", view: "front", origin: [0, 0, 0], normal: [0, 1, 0] },
          { id: "B-B", view: "front", points: [[0, 0, 0], [5, 0, 0]] },
        ],
        viewSections: { top: { origin: [0, 0, 0], normal: [0, 0, 1] } },
      },
    };
    expect(parseSheetTemplatesJson(serializeSheetTemplatesJson(lib))).toEqual(lib);
    const parsed = parseSheetTemplatesJson(JSON.stringify({ templates: { b: { views: [1, 2] }, c: 7, "": { name: "" } } }));
    expect(Object.keys(parsed)).toEqual(["b"]);
    expect(parsed.b.views).toBeUndefined();
    expect(parseSheetTemplatesJson("not json")).toEqual({});
  });
  it("merges with the caller winning collisions", () => {
    const { merged, collisions } = mergeSheetTemplates({ a: { name: "a", paper: "A3" } }, { a: { name: "a", paper: "A4" } });
    expect(merged.a.paper).toBe("A4");
    expect(collisions).toEqual(["a"]);
  });
});

describe("title-block fields", () => {
  it("produce extra rows only when present, and grow the block", () => {
    expect(titleBlockExtraRows(undefined)).toEqual([]);
    expect(titleBlockExtraRows({ author: "  " })).toEqual([]);
    expect(titleBlockExtraRows({ author: "Ann", drawingNumber: "D-1", revision: "B" })).toEqual([["Drawn Ann", "Dwg D-1 rev B"]]);
    expect(titleBlockExtraRows({ material: "Al" })).toEqual([["Material Al", null]]);
    const view = { name: "front", direction: [0, 0, 1] as [number, number, number], visible: [[[0, 0], [10, 0]], [[10, 0], [10, 5]]] as Array<[[number, number], [number, number]]>, hidden: [] };
    const plain = layoutSheet([view], {});
    const withFields = layoutSheet([view], { fields: { author: "Ann", material: "Al" } });
    expect(withFields.height - plain.height).toBeCloseTo(2 * SHEET.cellRowHeight);
    const texts = withFields.titleBlock.texts.map((t) => t.text);
    expect(texts).toContain("Drawn Ann");
    expect(texts).toContain("Material Al");
  });
});

describe("hole dimension settings", () => {
  const resolve = (holeDimensions: SheetSettingsInput["holeDimensions"]) => resolveSheetSettings({ views: ["front", "top"], holeDimensions }, undefined, { title: "t" });

  it("takes a form alone, one set or a list", () => {
    expect(resolve("chain").holeDimensions).toEqual([{ form: "chain" }]);
    expect(resolve("").holeDimensions).toEqual([]);
    expect(resolve({ form: "baseline", view: "TOP", holes: ["face-7"], from: [1, 2, 3], along: "horizontal" }).holeDimensions).toEqual([
      { form: "baseline", view: "top", holes: ["face-7"], from: [1, 2, 3], along: "horizontal" },
    ]);
    const list = resolve(["coordinate", { form: "chain", from: "face-2", along: "row" }]);
    expect(list.holeDimensions).toEqual([{ form: "coordinate" }, { form: "chain", from: "face-2", along: "row" }]);
    expect(list.warnings).toEqual([]);
  });

  it("names what it cannot use", () => {
    expect(resolve("radial")).toMatchObject({ holeDimensions: [], warnings: [expect.stringMatching(/"radial" — valid: chain, baseline, coordinate/)] });
    expect(resolve([{ form: "chain", view: "left" }])).toMatchObject({ holeDimensions: [], warnings: [expect.stringMatching(/\[0\] names view "left" — valid: front, top/)] });
    expect(resolve({ form: "chain", holes: ["edge-2"] })).toMatchObject({ holeDimensions: [], warnings: [expect.stringMatching(/must list hole faces/)] });
    expect(resolve({ form: "chain", from: "middle", along: "diagonal" })).toMatchObject({ holeDimensions: [{ form: "chain" }], warnings: [expect.stringMatching(/along "diagonal"/), expect.stringMatching(/from must be bottom-left/)] });
    expect(resolve({ form: "chain", from: "top-left", along: "row" })).toMatchObject({ holeDimensions: [{ form: "chain", along: "row" }], warnings: [expect.stringMatching(/not from a corner/)] });
  });

  it("keeps sets in a template and drops entries without a form", () => {
    const sets = ["chain", { form: "baseline", from: "face-3" }];
    const parsed = parseSheetTemplatesJson(JSON.stringify({ version: 1, templates: { a: { name: "a", holeDimensions: [...sets, 7, { from: "face-1" }] }, b: { name: "b", holeDimensions: "chain" }, c: { name: "c", holeDimensions: 3 } } }));
    expect(parsed.a.holeDimensions).toEqual(sets);
    expect(parsed.b.holeDimensions).toBe("chain");
    expect(parsed.c.holeDimensions).toBeUndefined();
    expect(parseSheetTemplatesJson(serializeSheetTemplatesJson(parsed))).toEqual(parsed);
  });
});

describe("breaks", () => {
  const resolve = (breaks: unknown) =>
    resolveSheetSettings({ views: ["front", "top"], sections: [{ id: "A-A", view: "front", origin: [0, 0, 0], normal: [1, 0, 0] }], breaks: breaks as SheetSettingsInput["breaks"] }, undefined, { title: "t" });

  it("takes breaks for all views, one view or a section", () => {
    expect(resolve(undefined).breaks).toEqual([]);
    expect(resolve([{ axis: "X", from: 5500, to: 500 }, { axis: "y", from: 1, to: 2, view: "TOP" }, { axis: "z", from: 1, to: 2, view: "A-A" }])).toMatchObject({
      breaks: [{ axis: "x", from: 500, to: 5500 }, { axis: "y", from: 1, to: 2, view: "top" }, { axis: "z", from: 1, to: 2, view: "A-A" }],
      warnings: [],
    });
  });

  it("names what is wrong with a break it skips", () => {
    expect(resolve({ axis: "x" })).toMatchObject({ breaks: [], warnings: [expect.stringMatching(/must be an array/)] });
    expect(resolve([{ axis: "q", from: 1, to: 2 }, { axis: "x", from: 2, to: 2 }, null])).toMatchObject({
      breaks: [],
      warnings: [0, 1, 2].map((i) => expect.stringMatching(new RegExp(`breaks\\[${i}\\] needs an axis`))),
    });
    expect(resolve([{ axis: "x", from: 1, to: 2, view: "left" }])).toMatchObject({ breaks: [], warnings: [expect.stringMatching(/names view "left" — valid: front, top, A-A/)] });
  });

  it("keeps breaks in a template", () => {
    const breaks = [{ axis: "x", from: 500, to: 5500 }];
    const parsed = parseSheetTemplatesJson(JSON.stringify({ version: 1, templates: { a: { name: "a", breaks: [...breaks, 7] }, b: { name: "b", breaks: "x" } } }));
    expect(parsed.a.breaks).toEqual(breaks);
    expect(parsed.b.breaks).toBeUndefined();
    expect(resolveSheetSettings({}, parsed.a, { title: "t" }).breaks).toEqual(breaks);
  });
});

describe("hatch patterns", () => {
  const resolve = (hatchPatterns: unknown) => resolveSheetSettings({ hatchPatterns: hatchPatterns as SheetSettingsInput["hatchPatterns"] }, undefined, { title: "t" });

  it("takes a file, a scale and names, and says what is wrong with them", () => {
    expect(resolve(undefined).hatchPatterns).toBeUndefined();
    expect(resolve({ file: " a.pat ", scale: 25.4, use: { "*": "ANSI31", Bush: "ANSI33" } })).toMatchObject({ hatchPatterns: { file: "a.pat", scale: 25.4, use: { "*": "ANSI31", Bush: "ANSI33" } }, warnings: [] });
    expect(resolve({ scale: 2 })).toMatchObject({ hatchPatterns: undefined, warnings: [expect.stringMatching(/path of a .pat file/)] });
    const odd = resolve({ file: "a.pat", scale: 0, use: { Bush: 3 } });
    expect(odd.hatchPatterns).toEqual({ file: "a.pat" });
    expect(odd.warnings).toEqual([expect.stringMatching(/scale must be a positive number/), expect.stringMatching(/use must name patterns/)]);
  });

  it("keeps them in a template", () => {
    const hatchPatterns = { file: "a.pat", use: { "*": "ANSI31" } };
    const parsed = parseSheetTemplatesJson(JSON.stringify({ version: 1, templates: { a: { name: "a", hatchPatterns }, b: { name: "b", hatchPatterns: { scale: 2 } } } }));
    expect(parsed.a.hatchPatterns).toEqual(hatchPatterns);
    expect(parsed.b.hatchPatterns).toBeUndefined();
    expect(parseSheetTemplatesJson(serializeSheetTemplatesJson(parsed))).toEqual(parsed);
  });
});
