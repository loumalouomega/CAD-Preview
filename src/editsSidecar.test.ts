import { describe, it, expect } from "vitest";
import { parseEditsJson, serializeEditsJson, isExternalAppend, EDITS_SIDECAR_VERSION } from "./editsSidecar";
import type { EditOp } from "./editOps";
import type { ParamVariable } from "./editVariables";

describe("history folder tag", () => {
  const plain: EditOp[] = [{ op: "translate", targets: ["solid-0"], vec: [1, 0, 0] }, { op: "translate", targets: ["solid-0"], vec: [2, 0, 0] }];

  it("round-trips, trims, caps, and drops a non-string or blank value", () => {
    const tagged = [{ ...plain[0], folder: "  Pins " }, { ...plain[1], folder: 7 }, { ...plain[0], folder: "   " }, { ...plain[0], folder: "x".repeat(200) }];
    const { ops } = parseEditsJson(JSON.stringify({ version: 1, source: "m.stp", ops: tagged }));
    expect(ops.map((o) => o.folder)).toEqual(["Pins", undefined, undefined, "x".repeat(80)]);
    const again = parseEditsJson(serializeEditsJson("m.stp", ops));
    expect(again.ops).toEqual(ops);
  });

  it("an untagged sidecar stays byte-identical (no `folder` key is ever written)", () => {
    const text = serializeEditsJson("m.stp", plain);
    expect(text).not.toContain("folder");
    expect(serializeEditsJson("m.stp", parseEditsJson(text).ops)).toBe(text);
  });
});

describe("sketch constraints (roadmap: constrained 2D sketches, Phase 1)", () => {
  const cons = [
    { kind: "fixed", at: { op: 0, at: "start" } },
    { kind: "distanceX", a: { op: 0, at: "start" }, b: { op: 0, at: "end" }, value: 10 },
  ] as const;
  const line: EditOp = { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] };

  it("round-trips through serialize/parse", () => {
    const text = serializeEditsJson("m.stp", [line], [], 0, undefined, [...cons]);
    expect(text).toContain("sketchConstraints");
    const parsed = parseEditsJson(text);
    expect(parsed.sketchConstraints).toEqual(cons);
    expect(serializeEditsJson("m.stp", parsed.ops, parsed.variables, parsed.bakedThrough, undefined, parsed.sketchConstraints)).toBe(text);
  });

  it("is absent (byte-stable) when no constraints were ever written", () => {
    const text = serializeEditsJson("m.stp", []);
    expect(text).not.toContain("sketchConstraints");
    expect(parseEditsJson(text).sketchConstraints).toBeUndefined();
  });

  it("drops malformed entries at parse, keeps valid ones", () => {
    const text = JSON.stringify({ version: 1, source: "m.stp", ops: [line], sketchConstraints: [...cons, { kind: "bogus" }, { kind: "fixed", at: { op: -1, at: "start" } }] });
    expect(parseEditsJson(text).sketchConstraints).toEqual(cons);
  });

  it("drops a constraint whose op is not in the list, and follows an op past a malformed one", () => {
    const read = (ops: unknown[], at: number): unknown =>
      parseEditsJson(JSON.stringify({ version: 1, source: "m.stp", ops, sketchConstraints: [{ kind: "horizontal", line: { op: at } }] })).sketchConstraints;
    expect(read([line], 1)).toBeUndefined();
    expect(read([{ op: "no-such-op" }, line], 1)).toEqual([{ kind: "horizontal", line: { op: 0 } }]);
    expect(read([{ op: "no-such-op" }, line], 0)).toBeUndefined();
  });
});

describe("parseEditsJson", () => {
  it("parses a well-formed sidecar preserving op order", () => {
    const ops: EditOp[] = [
      { op: "translate", targets: ["solid-0"], vec: [1, 2, 3] },
      { op: "boolean", kind: "subtract", a: ["solid-0"], b: ["solid-1"] },
    ];
    const text = JSON.stringify({ version: 1, source: "bull.stp", ops });
    expect(parseEditsJson(text)).toEqual({ ops, variables: [], bakedThrough: 0 });
  });

  it("returns empty lists for invalid JSON or missing ops array", () => {
    expect(parseEditsJson("not json")).toEqual({ ops: [], variables: [], bakedThrough: 0 });
    expect(parseEditsJson("{}")).toEqual({ ops: [], variables: [], bakedThrough: 0 });
    expect(parseEditsJson(JSON.stringify({ ops: "nope" }))).toEqual({ ops: [], variables: [], bakedThrough: 0 });
  });

  it("drops malformed ops but keeps the valid ones in order", () => {
    const text = JSON.stringify({
      ops: [
        { op: "translate", targets: ["solid-0"], vec: [1, 0, 0] }, // ok
        { op: "translate", targets: [], vec: [1, 0, 0] },          // no targets → dropped
        { op: "rotate", targets: ["solid-0"], axisPoint: [0, 0, 0], axisDir: [0, 0, 1] }, // missing angle → dropped
        { op: "scale", targets: ["solid-1"], center: [0, 0, 0], factors: [2, 2, 2] }, // ok
        { op: "bogus" },                                            // unknown → dropped
        { op: "fillet", edges: ["edge-3"], radius: 0.5 },           // ok
      ],
    });
    const { ops } = parseEditsJson(text);
    expect(ops.map((o) => o.op)).toEqual(["translate", "scale", "fillet"]);
  });

  it("rejects non-finite numeric params", () => {
    const text = JSON.stringify({
      ops: [{ op: "translate", targets: ["solid-0"], vec: [1, null, 3] }],
    });
    expect(parseEditsJson(text).ops).toEqual([]);
  });
});

describe("parseEditsJson — new op families round-trip", () => {
  it("round-trips one op per family added with the GEOMETRY/EDIT redesign", () => {
    const ops: EditOp[] = [
      { op: "addSlotProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], length: 12, width: 4 },
      { op: "addWedge", center: [0, 0, 0], axis: [0, 0, 1], up: [1, 0, 0], dx: 10, dy: 6, dz: 4, ltx: 3 },
      { op: "addCounterboreHole", targets: ["solid-0"], position: [0, 0, 10], axis: [0, 0, -1], radius: 2, depth: 5, cbRadius: 4, cbDepth: 2 },
      { op: "addPolyline", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], closed: true },
      { op: "addHelix", center: [0, 0, 0], axis: [0, 0, 1], radius: 5, pitch: 3, turns: 2 },
      { op: "shell", thickness: -1, openingFaces: ["face-5"] },
      { op: "splitByPlane", targets: ["solid-0"], planePoint: [5, 5, 4], planeNormal: [0, 0, 1], keep: "both" },
      { op: "section", targets: ["solid-0"], planePoint: [5, 5, 5], planeNormal: [0, 0, 1] },
    ];
    expect(parseEditsJson(serializeEditsJson("model.step", ops)).ops).toEqual(ops);
  });

  it("drops only the op with a malformed points array, keeping its neighbours", () => {
    const text = JSON.stringify({
      ops: [
        { op: "addSpline", points: [[0, 0, 0], [5, 5, 0]] },       // ok
        { op: "addSpline", points: [[0, 0, 0], [1, "x", 0]] },     // malformed point → dropped
        { op: "addBezier", controlPoints: [[0, 0, 0], [1, 1, 0]] }, // ok
      ],
    });
    expect(parseEditsJson(text).ops.map((o) => o.op)).toEqual(["addSpline", "addBezier"]);
  });
});

describe("parseEditsJson — parametric variables", () => {
  it("round-trips variables and exprs", () => {
    const variables: ParamVariable[] = [
      { name: "L", expr: "20", value: 20 },
      { name: "W", expr: "L/2", value: 10 },
    ];
    const ops: EditOp[] = [
      { op: "addBox", center: [0, 0, 0], size: [20, 10, 5], exprs: { "size[0]": "L", "size[1]": "W" } },
    ];
    const parsed = parseEditsJson(serializeEditsJson("model.step", ops, variables));
    expect(parsed.variables).toEqual(variables);
    expect(parsed.ops).toEqual(ops);
  });

  it("re-resolves stale cached numbers at parse time (hand-edited sidecar heals)", () => {
    const text = JSON.stringify({
      version: 1,
      source: "model.step",
      variables: [{ name: "L", expr: "30", value: 30 }],
      ops: [{ op: "extrude", profile: "face-1", dir: [0, 0, 1], length: 20, exprs: { "length": "L" } }],
    });
    const { ops } = parseEditsJson(text);
    expect(ops[0]).toMatchObject({ length: 30 });
  });

  it("drops malformed variable entries but keeps the rest", () => {
    const text = JSON.stringify({
      variables: [
        { name: "L", expr: "20", value: 20 },
        { name: "2bad", expr: "1", value: 1 },
        { name: "L", expr: "99", value: 99 },
      ],
      ops: [],
    });
    expect(parseEditsJson(text).variables).toEqual([{ name: "L", expr: "20", value: 20 }]);
  });
});

describe("serializeEditsJson", () => {
  it("round-trips through parse and stamps version + source", () => {
    const ops: EditOp[] = [{ op: "explode", factor: 1.5 }];
    const text = serializeEditsJson("model.step", ops);
    const obj = JSON.parse(text);
    expect(obj.version).toBe(EDITS_SIDECAR_VERSION);
    expect(obj.source).toBe("model.step");
    expect(parseEditsJson(text).ops).toEqual(ops);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("omits the variables field when empty (pre-parametric output unchanged)", () => {
    const text = serializeEditsJson("model.step", [{ op: "explode", factor: 1.5 }]);
    expect("variables" in JSON.parse(text)).toBe(false);
    expect(text).toBe(serializeEditsJson("model.step", [{ op: "explode", factor: 1.5 }], []));
  });

  it("omits bakedThrough when 0 (pre-watermark output unchanged)", () => {
    const text = serializeEditsJson("model.step", [{ op: "explode", factor: 1.5 }]);
    expect("bakedThrough" in JSON.parse(text)).toBe(false);
    expect(parseEditsJson(text).bakedThrough).toBe(0);
  });

  it("round-trips a nonzero bakedThrough watermark", () => {
    const ops: EditOp[] = [
      { op: "translate", targets: ["solid-0"], vec: [1, 0, 0] },
      { op: "translate", targets: ["solid-0"], vec: [0, 1, 0] },
    ];
    const text = serializeEditsJson("model.step", ops, [], 2);
    expect(JSON.parse(text).bakedThrough).toBe(2);
    const parsed = parseEditsJson(text);
    expect(parsed.bakedThrough).toBe(2);
    expect(parsed.ops).toEqual(ops);
  });

  it("clamps an out-of-range watermark instead of throwing", () => {
    const ops: EditOp[] = [{ op: "explode", factor: 1.5 }];
    expect(parseEditsJson(JSON.stringify({ version: 1, source: "m", ops, bakedThrough: 99 })).bakedThrough).toBe(1);
    expect(parseEditsJson(JSON.stringify({ version: 1, source: "m", ops, bakedThrough: -3 })).bakedThrough).toBe(0);
    expect(parseEditsJson(JSON.stringify({ version: 1, source: "m", ops, bakedThrough: "x" })).bakedThrough).toBe(0);
  });
});

describe("isExternalAppend", () => {
  const a = { op: "addBox", center: [0, 0, 0], size: [1, 1, 1] } as never;
  const b = { op: "addBox", center: [5, 0, 0], size: [1, 1, 1] } as never;
  const c = { op: "addBox", center: [9, 0, 0], size: [1, 1, 1] } as never;
  it("is true only when ops were appended to an unchanged prefix", () => {
    expect(isExternalAppend([a], [a, b])).toBe(true);
    expect(isExternalAppend([], [a])).toBe(true);
    expect(isExternalAppend([a], [a, b, c])).toBe(true);
  });
  it("is false for no change, removal, an edited prefix or a reorder", () => {
    expect(isExternalAppend([a], [a])).toBe(false);
    expect(isExternalAppend([a, b], [a])).toBe(false);
    expect(isExternalAppend([a], [b, c])).toBe(false);
    expect(isExternalAppend([a, b], [b, a, c])).toBe(false);
  });
});

describe("configurations (design table)", () => {
  const box = (): EditOp => ({ op: "addBox", center: [0, 0, 0], size: [1, 1, 1], exprs: { "size[0]": "D" } });
  const file = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      version: 1,
      source: "m.stp",
      variables: [{ name: "D", expr: "6", value: 6 }],
      ops: [box()],
      ...extra,
    });

  it("a sidecar with no configurations parses and serializes exactly as before", () => {
    const parsed = parseEditsJson(file());
    expect(parsed.configurations).toBeUndefined();
    expect(parsed.activeConfiguration).toBeUndefined();
    expect((parsed.ops[0] as { size: number[] }).size[0]).toBe(6);
    const text = serializeEditsJson("m.stp", parsed.ops, parsed.variables, 0);
    expect(text).not.toMatch(/configuration/i);
    // serialize with an empty (or active-without-configs) state is byte-identical to omitting it
    expect(serializeEditsJson("m.stp", parsed.ops, parsed.variables, 0, { configurations: [], activeConfiguration: "ghost" })).toBe(text);
  });

  it("round-trips configurations and the active one, dropping bad entries", () => {
    const text = file({
      configurations: [{ name: "M8", overrides: { D: "8", "1x": "2" } }, { name: "" }, { name: "M8", overrides: {} }],
      activeConfiguration: "M8",
    });
    const parsed = parseEditsJson(text);
    expect(parsed.configurations).toEqual([{ name: "M8", overrides: { D: "8" } }]);
    expect(parsed.activeConfiguration).toBe("M8");
    const again = parseEditsJson(serializeEditsJson("m.stp", parsed.ops, parsed.variables, 0, parsed));
    expect(again.configurations).toEqual(parsed.configurations);
    expect(again.activeConfiguration).toBe("M8");
  });

  it("overlays the active configuration BEFORE resolve: ops take the configuration's value, exprs and base variables stay", () => {
    const parsed = parseEditsJson(file({ configurations: [{ name: "M8", overrides: { D: "8" } }], activeConfiguration: "M8" }));
    const op = parsed.ops[0] as { size: number[]; exprs?: Record<string, string> };
    expect(op.size[0]).toBe(8);
    expect(op.exprs).toEqual({ "size[0]": "D" });
    expect(parsed.variables[0]).toMatchObject({ name: "D", expr: "6", value: 6 });
  });

  it("an active name that matches nothing falls back to the plain variables", () => {
    const parsed = parseEditsJson(file({ configurations: [{ name: "M8", overrides: { D: "8" } }], activeConfiguration: "ghost" }));
    expect(parsed.activeConfiguration).toBeNull();
    expect((parsed.ops[0] as { size: number[] }).size[0]).toBe(6);
  });

  it("an inactive configuration changes nothing", () => {
    const parsed = parseEditsJson(file({ configurations: [{ name: "M8", overrides: { D: "8" } }] }));
    expect((parsed.ops[0] as { size: number[] }).size[0]).toBe(6);
    expect(parsed.configurations).toHaveLength(1);
  });
});
