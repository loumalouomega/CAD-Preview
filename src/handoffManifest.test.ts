import { describe, it, expect } from "vitest";
import { buildHandoffManifest, checkHandoffManifest, deterministicExportId, parseHandoffManifest, replayFingerprint, serializeHandoffManifest } from "./handoffManifest";
import { DEFAULT_MESH_OPTIONS } from "./meshOptions";
import type { HandoffFacts } from "./gmshService";
import type { Part } from "./protocol";

const part = (name: string, surfaces: string[] = [], volumes: string[] = []): Part =>
  ({ name, color: "#fff", volumes, surfaces, lines: [], points: [] }) as Part;

const facts: HandoffFacts = {
  engineUsed: "gmsh",
  nodeCount: 100,
  elementCount: 300,
  groups: [
    { dim: 2, physicalTag: 1, name: "Inlet", entityTags: [3], elementCount: 12 },
    { dim: 2, physicalTag: 2, name: "Wall", entityTags: [3, 4], elementCount: 30 },
  ],
  unassignedSurfaceTags: [1, 2, 5],
  overlaps: [{ dim: 2, entityTag: 3, groups: ["Inlet", "Wall"] }],
  subModelParts: [{ name: "Inlet", nodeCount: 10, volumeCellCount: 0, surfaceCellCount: 12 }],
  warnings: [],
  conformalApplied: false,
};

function build(overrides: Partial<Parameters<typeof buildHandoffManifest>[0]> = {}) {
  return buildHandoffManifest({
    createdAt: "2026-09-23T00:00:00.000Z",
    source: { path: "/m/a.step", format: "step", bytes: new TextEncoder().encode("ISO-10303-21;") },
    ops: [{ op: "addBox" }],
    bakedThrough: 0,
    editsBaked: true,
    unit: "mm",
    scaleFactor: 1,
    meshOptions: DEFAULT_MESH_OPTIONS,
    kernels: { "opencascade.js": "1.1.1", "@loumalouomega/gmsh-wasm": "0.3.0", "@loumalouomega/mmg-wasm": null, "@loumalouomega/openscad-wasm": null, "@meshioplusplus/wasm": null, "float-tetwild-wasm": null },
    outputs: [{ path: "/m/a.mdpa", format: "mdpaElements", bytes: new TextEncoder().encode("Begin Nodes") }],
    parts: [part("Inlet", ["face-1"]), part("Wall", ["face-2"]), part("Ghost", ["face-99"]), part("Empty")],
    facts,
    ...overrides,
  });
}

describe("buildHandoffManifest", () => {
  it("reports each Part's status and groups, and coverage as facts", () => {
    const m = build();
    expect(m.parts.map((p) => [p.name, p.status])).toEqual([["Inlet", "resolved"], ["Wall", "resolved"], ["Ghost", "unresolved"], ["Empty", "empty"]]);
    expect(m.parts[0].subModelPart).toEqual({ nodeCount: 10, volumeCellCount: 0, surfaceCellCount: 12 });
    expect(m.parts[1].groups[0]).toEqual({ dim: 2, physicalTag: 2, entityCount: 2, elementCount: 30 });
    expect(m.coverage).toMatchObject({ emptyParts: ["Empty"], unresolvedParts: ["Ghost"], unassignedSurfaceCount: 3 });
    expect(m.coverage.overlaps[0].groups).toEqual(["Inlet", "Wall"]);
    expect(m.source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.outputs[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("records a Part's rule beside its resolved ids, and nothing for a plain id bag", () => {
    const rule = { version: 1 as const, source: { kind: "scene" as const, filter: [{ kind: "plane" as const, point: [-50, 0, 0] as [number, number, number], normal: [1, 0, 0] as [number, number, number] }] } };
    const m = build({ parts: [{ ...part("FixedEnd", ["face-1"]), selector: rule, selectorOpKind: "scene" }, part("Wall", ["face-2"])] });
    expect(m.parts[0].rule).toEqual(rule);
    expect("rule" in m.parts[1]).toBe(false);
  });

  it("records a hanging-node octree's constraints and says they exist only in MDPA", () => {
    const octree = {
      maxLevel: 4, snap: false, transition: "hanging" as const, numLeaves: 1450, numHanging: 378, finestLevel: 4, numSnapped: 0, numRefused: 0,
      elementMix: { hexahedra: 1450, pyramids: 0, tetrahedra: 0 },
      constraints: { hangingNodes: 378, constraints: 1134, chained: 2, variables: ["DISPLACEMENT_X", "DISPLACEMENT_Y", "DISPLACEMENT_Z"] },
    };
    const m = build({ facts: { ...facts, engineUsed: "octree", octree } });
    const note = m.notes.find((n) => n.startsWith("Hanging-node octree"))!;
    expect(note).toContain("378 hanging node(s) tied by 1134 multi-point constraint(s) on DISPLACEMENT_X, DISPLACEMENT_Y, DISPLACEMENT_Z");
    expect(note).toContain("2 resolved through another hanging node");
    expect(note).toContain("only in Kratos MDPA");
    expect(m.octree).toEqual(octree);
    // Control: the conforming transition carries no such note.
    const plain = build({ facts: { ...facts, engineUsed: "octree", octree: { ...octree, transition: "templates", constraints: undefined } } });
    expect(plain.notes.some((n) => n.startsWith("Hanging-node"))).toBe(false);
  });

  it("records achieved boundary-layer rows when the export measured them", () => {
    const boundaryLayers = [{ part: "Wall", plannedRows: 6, achievedMin: 6, achievedMedian: 6, coverage: 1, stations: 9 }];
    const m = build({ facts: { ...facts, boundaryLayers } });
    expect(m.boundaryLayers).toEqual(boundaryLayers);
    expect(build().boundaryLayers).toBeUndefined();
  });

  it("carries frame-member section table derived from the op history", () => {
    const ops = [{ op: "frameMembers", edgeIds: ["edge-0", "edge-1"], profile: { section: "tube", widthMm: 20, heightMm: 20, wallMm: 2 } }];
    const m = build({ ops });
    expect(m.sections).toHaveLength(1);
    expect(m.sections![0]).toMatchObject({ section: "tube", widthMm: 20, heightMm: 20, wallMm: 2, areaMm2: 144, memberCount: 2, opIndices: [0] });
    expect(m.sections![0].principalMinMm4).toBeCloseTo((20 ** 4 - 16 ** 4) / 12, 8);
    expect(build().sections).toBeUndefined();
  });

  it("preserves steel web and flange thicknesses and principal moments in the handoff", () => {
    const profile = { section: "i", widthMm: 55, heightMm: 100, wallMm: 4.1, flangeMm: 5.7 };
    const m = build({ ops: [{ op: "frameMembers", edgeIds: ["edge-0"], profile }] });
    expect(m.sections![0]).toMatchObject({ ...profile, memberCount: 1, opIndices: [0] });
    expect(m.sections![0].principalMaxMm4).toBeCloseTo(1633226.78247, 4);
  });

  it("records Part thicknessMm and hoists the symmetryFraction from symmetry-role Parts", () => {
    const m = build({
      parts: [
        { ...part("Shell 2 mm", ["face-1"]), thicknessMm: 2, role: "wall" },
        { ...part("Symmetry Y", ["face-2"]), role: "symmetry", symmetryFraction: 0.5 },
      ],
    });
    expect(m.parts[0].thicknessMm).toBe(2);
    expect(m.parts[1]).toMatchObject({ role: "symmetry", symmetryFraction: 0.5 });
    expect(m.symmetryFraction).toBe(0.5);
    // A non-symmetry Part's number is not hoisted; multiple symmetry cuts take the smallest surviving fraction.
    const twoCuts = build({
      parts: [
        { ...part("Symmetry X", ["face-1"]), role: "symmetry", symmetryFraction: 0.5 },
        { ...part("Symmetry Y", ["face-2"]), role: "symmetry", symmetryFraction: 0.25 },
        { ...part("Plain", ["face-3"]), role: "wall", symmetryFraction: 0.1 },
      ],
    });
    expect(twoCuts.symmetryFraction).toBe(0.25);
    expect(build().symmetryFraction).toBeUndefined();
  });

  it("records a unit conversion exactly once", () => {
    const m = build({ unit: "in", scaleFactor: 1 / 25.4 });
    expect(m.unit).toEqual({ unit: "in", scaleFactor: 1 / 25.4 });
    expect(m.notes.filter((n) => /scaled by/.test(n))).toHaveLength(1);
    expect(build().notes.some((n) => /scaled by/.test(n))).toBe(false);
  });

  it("round-trips through serialize/parse and rejects non-manifests", () => {
    const m = build();
    expect(parseHandoffManifest(serializeHandoffManifest(m))).toEqual(m);
    expect(parseHandoffManifest('{"kind":"other"}')).toBeNull();
    expect(parseHandoffManifest("not json")).toBeNull();
  });

  it("carries Part simulation intent and scaled coordinateSystems when present", () => {
    const m = build({
      unit: "m",
      scaleFactor: 0.001,
      parts: [{ ...part("Inlet", ["face-1"]), material: { name: "steel", density: 7.85 }, role: "inlet", axes: "Shaft" }],
      planes: [{ id: "plane-0", name: "Shaft", point: [100, 0, 0], normal: [0, 0, 1], coordType: "cylindrical" }],
    });
    expect(m.parts[0].material).toEqual({ name: "steel", density: 7.85 });
    expect(m.parts[0].role).toBe("inlet");
    expect(m.parts[0].axes).toBe("Shaft");
    expect(m.coordinateSystems).toHaveLength(1);
    expect(m.coordinateSystems![0].type).toBe("cylindrical");
    expect(m.coordinateSystems![0].origin).toEqual([0.1, 0, 0]);
  });
});

describe("checkHandoffManifest", () => {
  const m = build();
  const out = { path: "/m/a.mdpa", sha256: m.outputs[0].sha256 };
  it("is current when source, edits and outputs are unchanged", () => {
    const r = checkHandoffManifest(m, { sourceSha256: m.source.sha256, replayFingerprint: m.replay.fingerprint, outputs: [out] });
    expect(r.current).toBe(true);
  });
  it("goes stale on an edit after export, and names why", () => {
    const edited = replayFingerprint([{ op: "addBox" }, { op: "fillet" }], 0);
    const r = checkHandoffManifest(m, { sourceSha256: m.source.sha256, replayFingerprint: edited, outputs: [out] });
    expect(r.current).toBe(false);
    expect(r.checks.find((c) => c.name === "edits")?.detail).toMatch(/changed/);
  });
  it("goes stale on a changed source or a missing output", () => {
    expect(checkHandoffManifest(m, { sourceSha256: "0".repeat(64), replayFingerprint: m.replay.fingerprint, outputs: [out] }).current).toBe(false);
    expect(checkHandoffManifest(m, { sourceSha256: m.source.sha256, replayFingerprint: m.replay.fingerprint, outputs: [] }).current).toBe(false);
  });
  it("the replay fingerprint is order- and bake-sensitive", () => {
    expect(replayFingerprint([1, 2], 0)).not.toBe(replayFingerprint([2, 1], 0));
    expect(replayFingerprint([1], 0)).not.toBe(replayFingerprint([1], 1));
  });
});

describe("deterministic manifests (roadmap \"Reproducible exports\")", () => {
  const det = () => build({ createdAt: undefined, deterministic: true });

  it("omits createdAt and records the flag; an ordinary manifest keeps createdAt and has no flag", () => {
    const d = det();
    expect(d.createdAt).toBeUndefined();
    expect(d.deterministic).toBe(true);
    expect(serializeHandoffManifest(d)).not.toContain("createdAt");
    const ordinary = build();
    expect(ordinary.createdAt).toBe("2026-09-23T00:00:00.000Z");
    expect(ordinary.deterministic).toBeUndefined();
  });

  it("two builds from identical input serialize to identical bytes", () => {
    expect(serializeHandoffManifest(det())).toBe(serializeHandoffManifest(det()));
  });

  it("round-trips and still parses without a createdAt (tolerant, version unchanged)", () => {
    const d = det();
    expect(parseHandoffManifest(serializeHandoffManifest(d))).toEqual(d);
    expect(d.version).toBe(1);
  });

  it("derives a UUID-shaped exportId from the outputs, edit history and format", () => {
    const m = det();
    const id = deterministicExportId(m, "mdpaElements");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(deterministicExportId(det(), "mdpaElements")).toBe(id);
    expect(deterministicExportId(m, "msh")).not.toBe(id);
    const otherOutput = build({ createdAt: undefined, deterministic: true, outputs: [{ path: "/m/a.mdpa", format: "mdpaElements", bytes: new TextEncoder().encode("Begin Elements") }] });
    expect(deterministicExportId(otherOutput, "mdpaElements")).not.toBe(id);
    const otherEdits = build({ createdAt: undefined, deterministic: true, ops: [{ op: "addBox" }, { op: "fillet" }] });
    expect(deterministicExportId(otherEdits, "mdpaElements")).not.toBe(id);
  });
});
