import { describe, it, expect } from "vitest";
import { parsePartsFile, parsePartsJson, serializePartsFile, serializePartsJson, SIDECAR_VERSION } from "./partsSidecar";
import type { Part } from "./protocol";

describe("parsePartsJson", () => {
  it("parses a well-formed sidecar", () => {
    const text = JSON.stringify({
      version: 1,
      source: "bull.stp",
      parts: [{
        name: "Inlet", color: "#ff0000", volumes: ["solid-0"], surfaces: ["face-1"], lines: [], points: ["point-2"],
      }],
    });
    const parts = parsePartsJson(text);
    expect(parts).toEqual([
      { name: "Inlet", color: "#ff0000", volumes: ["solid-0"], surfaces: ["face-1"], lines: [], points: ["point-2"] },
    ]);
  });

  it("coerces a missing points bucket to [] (back-compat with sidecars written before points existed)", () => {
    const text = JSON.stringify({
      parts: [{ name: "Old", color: "#fff", volumes: ["solid-0"], surfaces: [], lines: [] }], // no `points` key at all
    });
    const parts = parsePartsJson(text);
    expect(parts).toEqual([
      { name: "Old", color: "#fff", volumes: ["solid-0"], surfaces: [], lines: [], points: [] },
    ]);
  });

  it("returns [] for invalid JSON or missing parts array", () => {
    expect(parsePartsJson("not json")).toEqual([]);
    expect(parsePartsJson("{}")).toEqual([]);
    expect(parsePartsJson(JSON.stringify({ parts: "nope" }))).toEqual([]);
  });

  it("drops malformed parts and coerces missing buckets to empty arrays", () => {
    const text = JSON.stringify({
      parts: [
        { name: "ok", color: "#fff" }, // missing buckets
        { color: "#000" },             // missing name → dropped
        { name: "bad", color: 5 },     // non-string color → dropped
        { name: "filtered", color: "#abc", surfaces: ["a", 2, "b"] }, // non-strings filtered
      ],
    });
    const parts = parsePartsJson(text);
    expect(parts.map((p) => p.name)).toEqual(["ok", "filtered"]);
    expect(parts[0]).toEqual({ name: "ok", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] });
    expect(parts[1].surfaces).toEqual(["a", "b"]);
  });

  it("parses a valid stored selector query with its op-kind tag", () => {
    const selector = { version: 1, source: { kind: "bucket", op: 0, role: "body" } };
    const text = JSON.stringify({
      parts: [{ name: "P", color: "#fff", volumes: [], surfaces: ["face-0"], lines: [], points: [], selector, selectorOpKind: "addBox" }],
    });
    expect(parsePartsJson(text)[0]).toEqual({
      name: "P", color: "#fff", volumes: [], surfaces: ["face-0"], lines: [], points: [],
      selector, selectorOpKind: "addBox",
    });
  });

  it("drops a malformed selector (or a dangling op-kind tag) while keeping the part on its raw ids", () => {
    const cases = [
      { selector: { version: 1, source: { kind: "bucket", op: 0, role: "nope" } }, selectorOpKind: "addBox" },
      { selector: { version: 1, source: { kind: "bucket", op: 0, role: "body" } }, selectorOpKind: "" },
      { selector: { version: 1, source: { kind: "bucket", op: 0, role: "body" } } }, // kind tag missing
      { selectorOpKind: "addBox" }, // query missing
    ];
    for (const extra of cases) {
      const text = JSON.stringify({ parts: [{ name: "P", color: "#fff", volumes: [], surfaces: ["face-0"], lines: [], points: [], ...extra }] });
      const parsed = parsePartsJson(text)[0];
      expect(parsed.surfaces).toEqual(["face-0"]);
      expect(parsed.selector).toBeUndefined();
      expect(parsed.selectorOpKind).toBeUndefined();
    }
  });

  it("parses a valid positive meshSize and coerces invalid values to undefined", () => {
    const base = { name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] };
    const cases: Array<[unknown, number | undefined]> = [
      [10, 10],
      [0.5, 0.5],
      [0, undefined],
      [-5, undefined],
      [NaN, undefined],
      ["10", undefined],
      [undefined, undefined],
    ];
    for (const [raw, expected] of cases) {
      const text = JSON.stringify({ parts: [{ ...base, meshSize: raw }] });
      expect(parsePartsJson(text)[0].meshSize).toBe(expected);
    }
  });

  it("parses a positive finite density and drops anything else, and round-trips it", () => {
    const base = { name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] };
    for (const [raw, expected] of [[7.85, 7.85], [0, undefined], [-1, undefined], ["7", undefined], [null, undefined]] as Array<[unknown, number | undefined]>) {
      expect(parsePartsJson(JSON.stringify({ parts: [{ ...base, density: raw }] }))[0].density).toBe(expected);
    }
    const parts: Part[] = [{ ...base, name: "P", color: "#123456", density: 1.24 }];
    expect(parsePartsJson(serializePartsJson("m.step", parts))[0].density).toBe(1.24);
  });

  it("parses a valid meshGrading band and drops an invalid one", () => {
    const base = { name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] };
    const valid = { sizeAtWall: 0.15, sizeFar: 1, distNear: 0.3, distFar: 1.5 };

    const validText = JSON.stringify({ parts: [{ ...base, meshGrading: valid }] });
    expect(parsePartsJson(validText)[0].meshGrading).toEqual(valid);

    const invalidText = JSON.stringify({ parts: [{ ...base, meshGrading: { ...valid, sizeFar: 0.01 } }] });
    expect(parsePartsJson(invalidText)[0].meshGrading).toBeUndefined();

    const missingText = JSON.stringify({ parts: [{ ...base }] });
    expect(parsePartsJson(missingText)[0].meshGrading).toBeUndefined();
  });

  it("parses a valid meshStructured count and drops an invalid one", () => {
    const base = { name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] };

    expect(parsePartsJson(JSON.stringify({ parts: [{ ...base, meshStructured: { divisions: 6 } }] }))[0].meshStructured).toEqual({ divisions: 6 });
    for (const bad of [{ divisions: 1 }, { divisions: 2.5 }, { divisions: "6" }, {}, null]) {
      expect(parsePartsJson(JSON.stringify({ parts: [{ ...base, meshStructured: bad }] }))[0].meshStructured).toBeUndefined();
    }
    expect(parsePartsJson(JSON.stringify({ parts: [{ ...base }] }))[0].meshStructured).toBeUndefined();
  });

  it("parses valid material, role, and axes and drops invalid ones", () => {
    const base = { name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] };
    const text = JSON.stringify({
      parts: [{
        ...base,
        material: { name: "steel", density: 7.85 },
        role: "inlet",
        axes: "ShaftCS",
      }],
    });
    const parsed = parsePartsJson(text);
    expect(parsed[0].material).toEqual({ name: "steel", density: 7.85 });
    expect(parsed[0].role).toBe("inlet");
    expect(parsed[0].axes).toBe("ShaftCS");

    const invalid = parsePartsJson(JSON.stringify({
      parts: [{ ...base, material: { name: "" }, role: "bogus", axes: "   " }],
    }));
    expect(invalid[0].material).toBeUndefined();
    expect(invalid[0].role).toBeUndefined();
    expect(invalid[0].axes).toBeUndefined();
  });
});

describe("serializePartsJson", () => {
  it("round-trips through parse and stamps version + source", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: [], surfaces: ["face-0"], lines: [], points: ["point-1"],
    }];
    const text = serializePartsJson("model.step", parts);
    const obj = JSON.parse(text);
    expect(obj.version).toBe(SIDECAR_VERSION);
    expect(obj.source).toBe("model.step");
    expect(parsePartsJson(text)).toEqual(parts);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("round-trips a part's meshSize", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: ["solid-0"], surfaces: [], lines: [], points: [], meshSize: 0.25,
    }];
    const text = serializePartsJson("model.step", parts);
    expect(parsePartsJson(text)).toEqual(parts);
  });

  it("round-trips a part's meshGrading", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: ["solid-0"], surfaces: [], lines: [], points: [],
      meshGrading: { sizeAtWall: 0.15, sizeFar: 1, distNear: 0.3, distFar: 1.5 },
    }];
    const text = serializePartsJson("model.step", parts);
    expect(parsePartsJson(text)).toEqual(parts);
  });

  it("round-trips a part's meshStructured", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: ["solid-0"], surfaces: [], lines: [], points: [],
      meshStructured: { divisions: 6 },
    }];
    const text = serializePartsJson("model.step", parts);
    expect(parsePartsJson(text)).toEqual(parts);
  });

  it("round-trips a part's meshSwept and drops an invalid one on parse", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: ["solid-0"], surfaces: [], lines: [], points: [],
      meshSwept: { layers: 4 },
    }];
    expect(parsePartsJson(serializePartsJson("model.step", parts))).toEqual(parts);
    const base = { name: "P", color: "#123456", volumes: ["solid-0"], surfaces: [], lines: [], points: [] };
    for (const bad of [{ layers: 0 }, { layers: 1.5 }, { layers: "4" }, "x", 7]) {
      const parsed = parsePartsJson(JSON.stringify({ parts: [{ ...base, meshSwept: bad }] }))[0];
      expect(parsed.meshSwept).toBeUndefined();
      expect(parsed.name).toBe("P"); // the part survives
    }
  });

  it("round-trips a part's meshBoundaryLayer and drops an invalid one on parse", () => {
    const layer = { wallSize: 0.05, growthRatio: 1.2, thickness: 0.5, quads: true };
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: [], surfaces: [], lines: ["edge-0"], points: [],
      meshBoundaryLayer: layer,
    }];
    expect(parsePartsJson(serializePartsJson("model.step", parts))).toEqual(parts);
    const base = { name: "P", color: "#123456", volumes: [], surfaces: [], lines: ["edge-0"], points: [] };
    for (const bad of [{ wallSize: 0.5, growthRatio: 1.2, thickness: 0.1 }, { wallSize: 0.05, growthRatio: 0.5, thickness: 1 }, "x", 7]) {
      const parsed = parsePartsJson(JSON.stringify({ parts: [{ ...base, meshBoundaryLayer: bad }] }))[0];
      expect(parsed.meshBoundaryLayer).toBeUndefined();
      expect(parsed.name).toBe("P"); // the part survives
    }
  });

  it("round-trips a part's stored selector query", () => {
    const parts: Part[] = [{
      name: "P", color: "#123456", volumes: [], surfaces: ["face-0"], lines: [], points: [],
      selector: { version: 1, source: { kind: "bucket", op: 0, role: "body" } }, selectorOpKind: "addBox",
    }];
    const text = serializePartsJson("model.step", parts);
    expect(parsePartsJson(text)).toEqual(parts);
  });
});

describe("named poses in the parts sidecar", () => {
  it("round-trips poses and keeps pose-free files byte-identical to serializePartsJson", () => {
    const parts: Part[] = [{ name: "Lid", color: "#fff", volumes: ["solid-1"], surfaces: [], lines: [], points: [] }];
    const poses = [{ name: "open", pose: { Lid: { translate: [0, 0, 10] as [number, number, number] } }, partIds: { Lid: "lid-id" } }];
    const withPoses = serializePartsFile("m.step", parts, poses);
    expect(parsePartsFile(withPoses)).toEqual({ parts, poses, joints: [], rules: [], explodedViews: [] });
    expect(parsePartsFile(serializePartsJson("m.step", parts)).poses).toEqual([]);
    expect(serializePartsFile("m.step", parts, [])).toBe(serializePartsJson("m.step", parts));
  });

  it("tolerantly drops malformed named pose entries without losing parts", () => {
    const text = JSON.stringify({
      version: 1,
      source: "m.step",
      parts: [{ name: "Lid", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] }],
      poses: [
        { name: "open", pose: { Lid: { translate: [0, 0, 5] } } },
        { name: "", pose: { Lid: { translate: [0, 0, 5] } } },
        { name: "broken", pose: { Lid: { translate: [0, 0] } } },
      ],
    });
    const parsed = parsePartsFile(text);
    expect(parsed.parts).toHaveLength(1);
    expect(parsed.poses).toEqual([{ name: "open", pose: { Lid: { translate: [0, 0, 5] } } }]);
  });
});

describe("thicknessMm and symmetryFraction in the parts sidecar", () => {
  it("round-trips valid values, omits invalid ones, and keeps absent fields byte-stable", () => {
    const parts: Part[] = [
      { name: "Shell", color: "#fff", volumes: [], surfaces: ["face-1"], lines: [], points: [], thicknessMm: 2.5, role: "wall" },
      { name: "Symmetry Y", color: "#000", volumes: [], surfaces: ["face-2"], lines: [], points: [], role: "symmetry", symmetryFraction: 0.5 },
    ];
    expect(parsePartsFile(serializePartsJson("m.step", parts)).parts).toEqual(parts);
    const bad = parsePartsFile(JSON.stringify({
      version: 1, source: "m.step",
      parts: [{ name: "A", color: "#fff", volumes: [], surfaces: [], lines: [], points: [], thicknessMm: 0, symmetryFraction: 2 }],
    })).parts;
    expect(bad[0].thicknessMm).toBeUndefined();
    expect(bad[0].symmetryFraction).toBeUndefined();
    expect(serializePartsJson("m.step", [{ name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] }])).not.toContain("thicknessMm");
    expect(serializePartsJson("m.step", [{ name: "P", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] }])).not.toContain("symmetryFraction");
  });
});

describe("joints in the parts sidecar", () => {
  it("round-trips joints, keeps joint-free files byte-identical, and preserves poses + joints together", () => {
    const parts: Part[] = [{ name: "Lid", color: "#fff", volumes: ["solid-1"], surfaces: [], lines: [], points: [] }];
    const poses = [{ name: "open", pose: { Lid: { translate: [0, 0, 10] as [number, number, number] } } }];
    const joints = [{
      name: "hinge",
      type: "revolute" as const,
      part: "Lid",
      partId: "lid-id",
      axisPoint: [0, 0, 0] as [number, number, number],
      axisDir: [0, 1, 0] as [number, number, number],
      min: 0,
      max: 110,
      axisFace: "face-2",
    }];
    const text = serializePartsFile("m.step", parts, poses, joints);
    expect(parsePartsFile(text)).toEqual({ parts, poses, joints, rules: [], explodedViews: [] });
    expect(parsePartsFile(serializePartsFile("m.step", parts, [], [])).joints).toEqual([]);
    expect(serializePartsFile("m.step", parts, [], [])).toBe(serializePartsJson("m.step", parts));
    expect(JSON.parse(serializePartsFile("m.step", parts, poses, [])).joints).toBeUndefined();
  });

  it("tolerantly drops malformed joints while keeping parts, poses and valid joints", () => {
    const text = JSON.stringify({
      version: 1,
      source: "m.step",
      parts: [{ name: "Lid", color: "#fff", volumes: [], surfaces: [], lines: [], points: [] }],
      poses: [{ name: "open", pose: { Lid: { translate: [0, 0, 5] } } }],
      joints: [
        { name: "hinge", type: "revolute", part: "Lid", axisDir: [0, 0, 1], min: 0, max: 90 },
        { name: "bad-limit", type: "slider", part: "Lid", axisDir: [0, 0, 1], min: 10, max: 0 },
        { name: "bad-axis", type: "slider", part: "Lid", axisDir: [0, 0, 0], min: 0, max: 1 },
      ],
    });
    const parsed = parsePartsFile(text);
    expect(parsed.parts).toHaveLength(1);
    expect(parsed.poses).toHaveLength(1);
    expect(parsed.joints.map((j) => j.name)).toEqual(["hinge"]);
  });
});
