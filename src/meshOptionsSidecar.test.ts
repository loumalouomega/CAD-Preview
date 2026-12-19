import { describe, it, expect } from "vitest";
import {
  parseMeshJson,
  parseMeshJsonWithNotes,
  serializeMeshJson,
  generateGeoScript,
  MESH_SIDECAR_VERSION,
} from "./meshOptionsSidecar";
import { DEFAULT_MESH_OPTIONS, LEGACY_MESH_DEFAULTS, NO_BEHAVIOUR_CHANGE_FIELDS, type MeshOptions } from "./meshOptions";

describe("parseMeshJson", () => {
  it("parses a well-formed sidecar", () => {
    const options: MeshOptions = {
      dimension: 2,
      sizeMin: 0.5,
      sizeMax: 5,
      algorithm2D: 5,
      algorithm3D: 1,
      elementOrder: 2,
      elementShape: "subdivided",
      optimize: "none",
      stlAngle: 25,
      engine: "ftetwild",
      ftetwildEpsRel: 5e-4,
      ftetwildManifoldSurface: true,
      ftetwildCoarsen: false,
      ftetwildDisableFiltering: false,
      octreeMaxLevel: 4,
      octreeSnap: true,
      octreeTransition: "templates",
      mpcVariables: ["DISPLACEMENT_X", "DISPLACEMENT_Y", "DISPLACEMENT_Z"],
      octreeMeshOutput: "tet",
      octreeMeshMaxSize: 0,
      octreeMeshLevels: 2,
      meshcadMinAngle: 0,
      meshcadSmoothIterations: 0,
      meshcadCurvatureDeviation: 0,
      meshcadCellsAcrossGaps: 0,
      meshcadGrading: 0,
      conformal: true,
    };
    const text = JSON.stringify({ version: 1, source: "bull.stp", options });
    expect(parseMeshJson(text)).toEqual(options);
  });

  it("falls back to DEFAULT_MESH_OPTIONS for invalid JSON", () => {
    expect(parseMeshJson("not json")).toEqual(DEFAULT_MESH_OPTIONS);
  });

  it("falls back to DEFAULT_MESH_OPTIONS when options field is missing or not an object", () => {
    expect(parseMeshJson("{}")).toEqual(DEFAULT_MESH_OPTIONS);
    expect(parseMeshJson(JSON.stringify({ options: "nope" }))).toEqual(DEFAULT_MESH_OPTIONS);
    expect(parseMeshJson(JSON.stringify({ options: null }))).toEqual(DEFAULT_MESH_OPTIONS);
  });

  it("clamps/defaults out-of-range fields instead of dropping the whole object", () => {
    const text = JSON.stringify({
      version: 1,
      source: "cube.stl",
      options: { dimension: 99, sizeMin: 1, sizeMax: 2, elementOrder: 1, optimize: true, stlAngle: 20, algorithm2D: 6, algorithm3D: 4 },
    });
    const result = parseMeshJson(text);
    expect(result.dimension).toBe(DEFAULT_MESH_OPTIONS.dimension);
    expect(result.sizeMin).toBe(1);
    expect(result.sizeMax).toBe(2);
  });
});

describe("serializeMeshJson", () => {
  it("round-trips through parseMeshJson and stamps version + source", () => {
    const options: MeshOptions = { ...DEFAULT_MESH_OPTIONS, stlAngle: 20 };
    const text = serializeMeshJson("model.step", options);
    const obj = JSON.parse(text);
    expect(obj.version).toBe(MESH_SIDECAR_VERSION);
    expect(obj.source).toBe("model.step");
    expect(obj.options).toEqual(options);
    expect(parseMeshJson(text)).toEqual(options);
    expect(text.endsWith("\n")).toBe(true);
  });
});

describe("generateGeoScript", () => {
  it("contains the Merge, Mesh.* option lines, and trailing Mesh <dimension>; command", () => {
    const options: MeshOptions = {
      dimension: 2,
      sizeMin: 0.1,
      sizeMax: 10,
      algorithm2D: 6,
      algorithm3D: 4,
      elementOrder: 1,
      elementShape: "simplex",
      optimize: "default",
      stlAngle: 40,
      engine: "gmsh",
      ftetwildEpsRel: 1e-3,
      ftetwildManifoldSurface: false,
      ftetwildCoarsen: false,
      ftetwildDisableFiltering: false,
      octreeMaxLevel: 4,
      octreeSnap: true,
      octreeTransition: "templates",
      mpcVariables: ["DISPLACEMENT_X", "DISPLACEMENT_Y", "DISPLACEMENT_Z"],
      octreeMeshOutput: "tet",
      octreeMeshMaxSize: 0,
      octreeMeshLevels: 2,
      meshcadMinAngle: 0,
      meshcadSmoothIterations: 0,
      meshcadCurvatureDeviation: 0,
      meshcadCellsAcrossGaps: 0,
      meshcadGrading: 0,
      conformal: true,
    };
    const script = generateGeoScript("bull.stp", options);

    expect(script).toContain('Merge "bull.stp";');
    expect(script).toContain("Mesh.MeshSizeMin = 0.1;");
    expect(script).toContain("Mesh.MeshSizeMax = 10;");
    expect(script).toContain("Mesh.Algorithm = 6;");
    expect(script).toContain("Mesh.Algorithm3D = 4;");
    expect(script).toContain("Mesh.ElementOrder = 1;");
    expect(script).toContain("Mesh.RecombineAll = 0;");
    expect(script).toContain("Mesh.SubdivisionAlgorithm = 0;");
    expect(script).toContain("Mesh.Optimize = 1;");
    expect(script.trim().endsWith("Mesh 2;")).toBe(true);
  });

  it("writes Mesh.MeshSizeFromCurvature explicitly and notes curvatureElements", () => {
    const off = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS });
    expect(off).toContain("Mesh.MeshSizeFromCurvature = 0;");
    expect(off).not.toContain("// curvatureElements:");
    const on = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS, curvatureElements: 21 });
    expect(on).toContain("Mesh.MeshSizeFromCurvature = 21;");
    expect(on).toContain("// curvatureElements: 21");
  });

  it("notes narrowRegionCells without emitting a Merge-script field", () => {
    const off = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS });
    expect(off).not.toContain("// narrowRegionCells:");
    const on = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS, narrowRegionCells: 3 });
    expect(on).toContain("// narrowRegionCells: 3");
    expect(on).toContain("width / narrowRegionCells");
    expect(on).not.toContain("Mesh.NarrowRegionCells");
  });

  it("records the conformal choice as a comment", () => {
    expect(generateGeoScript("a.stp", { ...DEFAULT_MESH_OPTIONS, conformal: true })).toContain("// conformal: fragment");
    expect(generateGeoScript("a.stp", { ...DEFAULT_MESH_OPTIONS, conformal: false })).toContain("// conformal: off");
  });

  it("emits Blossom recombination for a 2D subdivided (quad) mesh", () => {
    const script = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS, dimension: 2, elementShape: "subdivided" });
    expect(script).toContain("Mesh.RecombineAll = 1;");
    expect(script).toContain("Mesh.SubdivisionAlgorithm = 0;");
  });

  it("emits hex subdivision for a 3D subdivided mesh", () => {
    const script = generateGeoScript("bull.stp", { ...DEFAULT_MESH_OPTIONS, dimension: 3, elementShape: "subdivided" });
    expect(script).toContain("Mesh.RecombineAll = 0;");
    expect(script).toContain("Mesh.SubdivisionAlgorithm = 2;");
  });

  it("emits the RTree recombiner and overrides Algorithm3D to 9 for a hex-dominant mesh", () => {
    const script = generateGeoScript("bull.stp", {
      ...DEFAULT_MESH_OPTIONS,
      dimension: 3,
      elementShape: "hexDominant",
      algorithm3D: 1,
    });
    expect(script).toContain("Mesh.Algorithm3D = 9;");
    expect(script).toContain("Mesh.Recombine3DAll = 1;");
  });

  it("hexDominant outside 3D degrades to a plain simplex mesh, algorithm3D unchanged", () => {
    const script = generateGeoScript("bull.stp", {
      ...DEFAULT_MESH_OPTIONS,
      dimension: 2,
      elementShape: "hexDominant",
      algorithm3D: 1,
    });
    expect(script).toContain("Mesh.Algorithm3D = 1;");
    expect(script).toContain("Mesh.Recombine3DAll = 0;");
  });

  it("encodes optimize=false as 0", () => {
    const options: MeshOptions = { ...DEFAULT_MESH_OPTIONS, optimize: "none" };
    const script = generateGeoScript("cube.stl", options);
    expect(script).toContain("Mesh.Optimize = 0;");
  });

  it("notes the post-pass a .geo script cannot reproduce", () => {
    const script = generateGeoScript("cube.stl", { ...DEFAULT_MESH_OPTIONS, optimize: "netgen" });
    expect(script).toContain("Mesh.Optimize = 1;");
    expect(script).toContain("model.mesh.optimize()");
  });

  it("notes view-driven sizing samples a .geo script cannot reproduce", () => {
    const script = generateGeoScript("bull.stp", {
      ...DEFAULT_MESH_OPTIONS,
      sizeField: [{ point: [0, 0, 0], size: 1 }],
    });
    expect(script).toContain("sizeField");
    expect(script).toContain("PostView");
  });

  it("uses the given dimension in the trailing Mesh command", () => {
    const script3d = generateGeoScript("cube.stl", { ...DEFAULT_MESH_OPTIONS, dimension: 3 });
    expect(script3d.trim().endsWith("Mesh 3;")).toBe(true);
    const script1d = generateGeoScript("cube.stl", { ...DEFAULT_MESH_OPTIONS, dimension: 1 });
    expect(script1d.trim().endsWith("Mesh 1;")).toBe(true);
  });

  it("omits the trailing Mesh <dimension>; directive under engine: ftetwild, replacing it with an explanatory comment, while keeping the Merge/Mesh.* option lines", () => {
    const script = generateGeoScript("dirty.stl", { ...DEFAULT_MESH_OPTIONS, dimension: 3, engine: "ftetwild" });
    expect(script).toContain('Merge "dirty.stl";');
    expect(script).toContain("Mesh.MeshSizeMax");
    expect(script).not.toMatch(/^Mesh 3;/m);
    expect(script.toLowerCase()).toContain("ftetwild");
  });

  it("omits the trailing Mesh <dimension>; directive under engine: octree, naming the engine instead", () => {
    const script = generateGeoScript("part.stp", { ...DEFAULT_MESH_OPTIONS, dimension: 3, engine: "octree" });
    expect(script).toContain('Merge "part.stp";');
    expect(script).not.toMatch(/^Mesh 3;/m);
    expect(script).toContain("engine: octree");
  });
});

describe("legacy defaults for fields a sidecar predates", () => {
  const { conformal: _omit, ...preConformal } = DEFAULT_MESH_OPTIONS;
  const old = JSON.stringify({ version: 1, source: "two.stp", options: preConformal });

  it("keeps non-conformal meshing for a sidecar written before the field existed, and says so", () => {
    const { options, legacyNotes } = parseMeshJsonWithNotes(old);
    expect(options.conformal).toBe(false);
    expect(legacyNotes).toHaveLength(1);
    expect(legacyNotes[0]).toMatch(/predates conformal meshing/);
    expect(parseMeshJson(old).conformal).toBe(false);
  });

  it("re-saving writes the field, so the note disappears and the choice sticks", () => {
    const resaved = serializeMeshJson("two.stp", { ...parseMeshJson(old), conformal: true });
    const r = parseMeshJsonWithNotes(resaved);
    expect(r.options.conformal).toBe(true);
    expect(r.legacyNotes).toEqual([]);
    expect(parseMeshJsonWithNotes(serializeMeshJson("two.stp", parseMeshJson(old))).options.conformal).toBe(false);
  });

  it("new, missing or unreadable sidecars keep today's defaults with no note", () => {
    for (const t of ["{}", "not json", JSON.stringify({ options: null })]) {
      expect(parseMeshJsonWithNotes(t)).toEqual({ options: DEFAULT_MESH_OPTIONS, legacyNotes: [] });
    }
    expect(DEFAULT_MESH_OPTIONS.conformal).toBe(true);
  });

  it("drift guard: every MeshOptions default has a legacy decision", () => {
    const decided = new Set<string>([...Object.keys(LEGACY_MESH_DEFAULTS), ...NO_BEHAVIOUR_CHANGE_FIELDS]);
    const missing = Object.keys(DEFAULT_MESH_OPTIONS).filter((k) => !decided.has(k));
    expect(missing).toEqual([]);
    for (const k of Object.keys(LEGACY_MESH_DEFAULTS)) expect(NO_BEHAVIOUR_CHANGE_FIELDS).not.toContain(k);
  });
});
