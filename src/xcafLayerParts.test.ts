import { describe, it, expect } from "vitest";
import {
  buildPartsFromXcafFacts,
  densityToGcm3,
  matchSigIndices,
  type XcafLayerFactsReport,
} from "./xcafLayerParts";

const PALETTE = ["#111111", "#222222"];

function report(partial: Partial<XcafLayerFactsReport>): XcafLayerFactsReport {
  return { solids: [], faces: [], layerNames: [], materials: [], unmatchedShapes: 0, ...partial };
}

describe("matchSigIndices", () => {
  const real = [
    { centre: [0, 0, 0] as [number, number, number], area: 100 },
    { centre: [10, 0, 0] as [number, number, number], area: 50 },
  ];

  it("matches by centre and area, nearest wins", () => {
    expect(matchSigIndices(real, [{ centre: [10.001, 0, 0], area: 50.01 }], 100)).toEqual([1]);
    expect(matchSigIndices(real, [{ centre: [0, 0, 0], area: 100 }], 100)).toEqual([0]);
  });

  it("rejects a far centre and a mismatched area", () => {
    expect(matchSigIndices(real, [{ centre: [5, 0, 0], area: 100 }], 100)).toEqual([-1]);
    expect(matchSigIndices(real, [{ centre: [0, 0, 0], area: 200 }], 100)).toEqual([-1]);
  });
});

describe("densityToGcm3", () => {
  it("converts the units STEP files actually declare", () => {
    expect(densityToGcm3(7.85, "g/cm3")).toBeCloseTo(7.85, 12);
    expect(densityToGcm3(7850, "kg/m3")).toBeCloseTo(7.85, 12);
    expect(densityToGcm3(0.00785, "g/mm3")).toBeCloseTo(7.85, 12);
    expect(densityToGcm3(1, "furlongs/fortnight")).toBeUndefined();
    expect(densityToGcm3(0, "g/cm3")).toBeUndefined();
  });
});

describe("buildPartsFromXcafFacts", () => {
  it("groups solids by layer, resolves material names by density, sets density", () => {
    const { parts, warnings } = buildPartsFromXcafFacts(
      report({
        solids: [
          { solidId: "solid-0", layers: ["Structure"], densityGcm3: 7.85 },
          { solidId: "solid-1", layers: ["Panels"], densityGcm3: 2.7 },
        ],
        materials: [
          { name: "Steel", densityGcm3: 7.85 },
          { name: "Aluminium", densityGcm3: 2.7 },
        ],
      }),
      PALETTE
    );
    expect(warnings).toEqual([]);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({ name: "Structure", volumes: ["solid-0"], density: 7.85, material: { name: "Steel", density: 7.85 } });
    expect(parts[0].color).toBe("#8d939b"); // bundled steel colour
    expect(parts[1]).toMatchObject({ name: "Panels", volumes: ["solid-1"], density: 2.7, material: { name: "Aluminium", density: 2.7 } });
  });

  it("creates a material Part for a layer-less materialled solid", () => {
    const { parts } = buildPartsFromXcafFacts(
      report({
        solids: [{ solidId: "solid-0", layers: [], densityGcm3: 7.85 }],
        materials: [{ name: "Steel", densityGcm3: 7.85 }],
      }),
      PALETTE
    );
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ name: "Steel", volumes: ["solid-0"], density: 7.85 });
  });

  it("omits the material name when two materials share the density", () => {
    const { parts } = buildPartsFromXcafFacts(
      report({
        solids: [{ solidId: "solid-0", layers: [], densityGcm3: 7.85 }],
        materials: [
          { name: "Steel", densityGcm3: 7.85 },
          { name: "Cast iron-ish", densityGcm3: 7.85 },
        ],
      }),
      PALETTE
    );
    expect(parts).toHaveLength(1);
    expect(parts[0].name).toBe("Material 7.85 g/cm³");
    expect(parts[0].density).toBe(7.85);
    expect(parts[0].material).toBeUndefined();
  });

  it("omits density with a warning when a layer's solids disagree", () => {
    const { parts, warnings } = buildPartsFromXcafFacts(
      report({
        solids: [
          { solidId: "solid-0", layers: ["Mixed"], densityGcm3: 7.85 },
          { solidId: "solid-1", layers: ["Mixed"], densityGcm3: 2.7 },
        ],
      }),
      PALETTE
    );
    expect(parts).toHaveLength(1);
    expect(parts[0].density).toBeUndefined();
    expect(warnings.some((w) => /different material densities/.test(w))).toBe(true);
  });

  it("merges face-level layers into the layer Part's surfaces", () => {
    const { parts } = buildPartsFromXcafFacts(
      report({
        solids: [{ solidId: "solid-0", layers: ["Structure"] }],
        faces: [
          { faceId: "face-0", layers: ["Structure"] },
          { faceId: "face-1", layers: ["Trim"] },
        ],
      }),
      PALETTE
    );
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({ name: "Structure", volumes: ["solid-0"], surfaces: ["face-0"] });
    expect(parts[1]).toMatchObject({ name: "Trim", volumes: [], surfaces: ["face-1"] });
  });

  it("invents no Part for an unlayered, unmaterialled solid; empty report builds nothing", () => {
    expect(buildPartsFromXcafFacts(report({ solids: [{ solidId: "solid-0", layers: [] }] }), PALETTE).parts).toEqual([]);
    expect(buildPartsFromXcafFacts(report({}), PALETTE).parts).toEqual([]);
  });

  it("dedupes colliding display names", () => {
    const { parts } = buildPartsFromXcafFacts(
      report({
        solids: [
          { solidId: "solid-0", layers: ["Foo"] },
          { solidId: "solid-1", layers: [], densityGcm3: 7.85 },
        ],
        materials: [{ name: "Foo", densityGcm3: 7.85 }],
      }),
      PALETTE
    );
    expect(parts.map((p) => p.name)).toEqual(["Foo", "Foo (2)"]);
  });
});
