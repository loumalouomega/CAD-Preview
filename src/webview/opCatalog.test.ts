import { describe, expect, it } from "vitest";
import { OP_CATALOG, AGENT_ONLY_OPS, allCatalogEntries, describeOp, referencedEntities, buildEntityReferenceIndex, QUERYABLE_PANEL_FORMS } from "./opCatalog";
import { OP_ICONS } from "./opIcons";
import { ribbonOpIds } from "./ribbon";
import { BREP_ONLY_OPS, QUERYABLE_OPERAND_FIELDS, type EditOp, type EditOpKind } from "../editOps";

/** One representative well-formed op per kind, for describeOp coverage. */
const REPRESENTATIVE_OPS: Record<EditOpKind, EditOp> = {
  translate: { op: "translate", targets: ["solid-0"], vec: [1, 2, 3] },
  rotate: { op: "rotate", targets: ["solid-0"], axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 },
  scale: { op: "scale", targets: ["solid-0"], center: [0, 0, 0], factors: [2, 2, 2] },
  mirror: { op: "mirror", targets: ["solid-0"], planePoint: [0, 0, 0], planeNormal: [1, 0, 0] },
  boolean: { op: "boolean", kind: "union", a: ["solid-0"], b: ["solid-1"] },
  fillet: { op: "fillet", edges: ["edge-0"], radius: 1 },
  chamfer: { op: "chamfer", edges: ["edge-0"], distance: 1 },
  extrude: { op: "extrude", profile: "face-0", dir: [0, 0, 1], length: 10 },
  revolve: { op: "revolve", profile: "face-0", axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 360 },
  sweep: { op: "sweep", profile: "face-0", path: "edge-0" },
  loft: { op: "loft", profiles: ["face-0", "face-1"] },
  explode: { op: "explode", factor: 1 },
  mate: { op: "mate", faceA: "face-0", faceB: "face-1" },
  shell: { op: "shell", thickness: -1, openingFaces: ["face-0"] },
  draft: { op: "draft", faces: ["face-0"], angleDeg: 10 },
  defeature: { op: "defeature", faces: ["face-0"] },
  unifySameDomain: { op: "unifySameDomain" },
  deleteSolids: { op: "deleteSolids", targets: ["solid-0"] },
  midSurface: { op: "midSurface" },
  splitByPlane: { op: "splitByPlane", targets: ["solid-0"], planePoint: [0, 0, 0], planeNormal: [0, 0, 1], keep: "both" },
  addFaceArea: { op: "addFaceArea", face: "face-0", shape: "circle", center: [0, 0, 0], radius: 5 },
  splitFace: { op: "splitFace", face: "face-0", edgeIds: ["edge-1"] },
  section: { op: "section", targets: ["solid-0"], planePoint: [0, 0, 0], planeNormal: [0, 0, 1] },
  rib: { op: "rib", spineEdges: ["edge-0", "edge-1"], dir: [0, 0, 1], thin: 2, upTo: "face-0" },
  wrap: { op: "wrap", profile: "face-0", target: "cylinder", axisPoint: [0, 0, 0], axisDir: [0, 0, 1], radius: 10, thickness: 2, variant: "standalone" },
  addBox: { op: "addBox", center: [0, 0, 0], size: [10, 10, 10] },
  addSphere: { op: "addSphere", center: [0, 0, 0], radius: 5 },
  addCylinder: { op: "addCylinder", center: [0, 0, 0], axis: [0, 0, 1], radius: 5, height: 10 },
  addCone: { op: "addCone", center: [0, 0, 0], axis: [0, 0, 1], radius1: 5, radius2: 0, height: 10 },
  addTorus: { op: "addTorus", center: [0, 0, 0], axis: [0, 0, 1], majorRadius: 10, minorRadius: 2 },
  addPrism: { op: "addPrism", center: [0, 0, 0], axis: [0, 0, 1], radius: 5, sides: 6, height: 10 },
  pipeNetwork: { op: "pipeNetwork", names: ["A", "B", "C"], positions: [[0, 0, 0], [100, 0, 0], [0, 80, 0]], from: ["", "", "B"], bends: [0, 20, 0], runs: [["A", "B", "C"]], diameter: 20, thickness: 2, create: "pipe" },
  addPipeTee: { op: "addPipeTee", start: [0, 0, 0], end: [60, 0, 0], branchEnd: [30, 0, 25], radius: 10, thickness: 2, branchRadius: 7, branchThickness: 1.5, junction: "sharp" },
  addWedge: { op: "addWedge", center: [0, 0, 0], axis: [0, 0, 1], up: [1, 0, 0], dx: 10, dy: 6, dz: 4, ltx: 3 },
  addHole: { op: "addHole", targets: ["solid-0"], position: [0, 0, 10], axis: [0, 0, -1], radius: 2, depth: 5 },
  addCounterboreHole: { op: "addCounterboreHole", targets: ["solid-0"], position: [0, 0, 10], axis: [0, 0, -1], radius: 2, depth: 5, cbRadius: 4, cbDepth: 2 },
  addCountersinkHole: { op: "addCountersinkHole", targets: ["solid-0"], position: [0, 0, 10], axis: [0, 0, -1], radius: 2, depth: 5, csRadius: 4, csAngleDeg: 90 },
  addCircleProfile: { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 5 },
  addRectangleProfile: { op: "addRectangleProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], width: 10, height: 6 },
  addPolygonProfile: { op: "addPolygonProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radius: 5, sides: 6 },
  addEllipseProfile: { op: "addEllipseProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radiusX: 8, radiusY: 5 },
  addRoundedRectangleProfile: { op: "addRoundedRectangleProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], width: 10, height: 6, cornerRadius: 1 },
  addSlotProfile: { op: "addSlotProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], length: 12, width: 4 },
  addTrapezoidProfile: { op: "addTrapezoidProfile", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], bottomWidth: 10, topWidth: 6, height: 5 },
  addPoint: { op: "addPoint", position: [1, 2, 3] },
  addLine: { op: "addLine", start: [0, 0, 0], end: [10, 0, 0] },
  addArc: { op: "addArc", center: [0, 0, 0], normal: [0, 0, 1], radius: 5, startAngleDeg: 0, endAngleDeg: 180 },
  addPolyline: { op: "addPolyline", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], closed: false },
  addThreePointArc: { op: "addThreePointArc", p1: [0, 0, 0], p2: [5, 5, 0], p3: [10, 0, 0] },
  addSpline: { op: "addSpline", points: [[0, 0, 0], [5, 5, 0], [10, 0, 0]] },
  addBezier: { op: "addBezier", controlPoints: [[0, 0, 0], [5, 10, 0], [10, 0, 0]] },
  addEllipseArc: { op: "addEllipseArc", center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0], radiusX: 8, radiusY: 5, startAngleDeg: 0, endAngleDeg: 90 },
  addParametricCurve: { op: "addParametricCurve", x: "s", y: "sin(s)", sMin: 0, sMax: 1, samples: 8 },
  addHelix: { op: "addHelix", center: [0, 0, 0], axis: [0, 0, 1], radius: 5, pitch: 3, turns: 2 },
  addSurfaceFilling: { op: "addSurfaceFilling", edges: ["edge-0", "edge-1", "edge-2"] },
  addSurfaceFromLines: { op: "addSurfaceFromLines", edges: ["edge-0", "edge-1", "edge-2"] },
  addVolumeFromSurfaces: { op: "addVolumeFromSurfaces", faces: ["face-0", "face-1", "face-2", "face-3"] },
  addEdgeSlot: { op: "addEdgeSlot", edge: "edge-0", width: 2 },
  filletProfile: { op: "filletProfile", edges: ["edge-0", "edge-1"], radius: 1 },
  align: { op: "align", targets: ["solid-0"], axis: "z", extent: "min", to: 0 },
  patternLinear: { op: "patternLinear", targets: ["solid-0"], direction: [1, 0, 0], spacing: 10, count: 4 },
  patternPoints: { op: "patternPoints", targets: ["solid-0"], base: [0, 0, 0], points: [[10, 0, 0], "point-3"] },
  patternPath: { op: "patternPath", targets: ["solid-0"], pathEdges: ["edge-0"], count: 4, align: true },
  patternCircular: { op: "patternCircular", targets: ["solid-0"], axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 60, count: 6 },
  drill: { op: "drill", targets: ["solid-0"], profile: "face-0", dir: [0, 0, -1], length: 10 },
  frameMembers: { op: "frameMembers", edgeIds: ["edge-0", "edge-1"], profile: { section: "tube", widthMm: 20, heightMm: 20, wallMm: 2 }, corner: "mitre" },
};

describe("OP_CATALOG", () => {
  it("has unique panel op ids across all tabs", () => {
    const ids = allCatalogEntries().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has an icon for every catalog entry", () => {
    for (const e of allCatalogEntries()) {
      expect(OP_ICONS[e.id], `icon for ${e.id}`).toBeTruthy();
    }
  });

  it("has no orphan icons (every icon key is a catalog entry)", () => {
    const ids = new Set(allCatalogEntries().map((e) => e.id));
    for (const key of Object.keys(OP_ICONS)) {
      expect(ids.has(key as never), `catalog entry for icon ${key}`).toBe(true);
    }
  });

  it("brepOnly flags agree with BREP_ONLY_OPS over each entry's kinds", () => {
    for (const e of allCatalogEntries()) {
      const expected = e.kinds.every((k) => BREP_ONLY_OPS.has(k));
      expect(e.brepOnly, `brepOnly for ${e.id}`).toBe(expected);
    }
  });

  it("reaches every EditOp kind from at least one button", () => {
    const reachable = new Set(allCatalogEntries().flatMap((e) => e.kinds));
    for (const kind of Object.keys(REPRESENTATIVE_OPS) as EditOpKind[]) {
      if (AGENT_ONLY_OPS.has(kind)) continue;
      expect(reachable.has(kind), `button emitting ${kind}`).toBe(true);
    }
  });

  it("keeps every 2D-tab entry B-rep-only (the 2D subtab greys out wholesale for meshes)", () => {
    for (const cat of OP_CATALOG.geometry2d) {
      for (const e of cat.ops) {
        expect(e.brepOnly, `${e.id} in 2D tab`).toBe(true);
      }
    }
  });

  it("keeps every pin-as-query form B-rep-only (mesh sources have no buckets to induce from)", () => {
    const byId = new Map(allCatalogEntries().map((e) => [e.id, e]));
    for (const id of QUERYABLE_PANEL_FORMS) {
      expect(byId.has(id), `catalog entry for ${id}`).toBe(true);
      expect(byId.get(id)?.brepOnly, `${id} brepOnly`).toBe(true);
    }
  });
});

describe("describeOp", () => {
  it("labels a wire-form profile by its edges", () => {
    expect(describeOp({ op: "extrude", profileEdges: ["edge-2", "edge-3"], dir: [0, 0, 1], length: 5 }))
      .toContain("edge-2+edge-3");
    expect(describeOp({ op: "loft", profileEdgeSets: [["edge-0"], ["edge-1"]] })).toContain("2 profiles");
  });

  it("labels a variable-radius fillet with both radii", () => {
    expect(describeOp({ op: "fillet", edges: ["edge-1"], radius: 2 })).toBe("Fillet 1 r=2");
    expect(describeOp({ op: "fillet", edges: ["edge-1"], radius: 2, radius2: 8 })).toBe("Fillet 1 r=2→8");
  });

  it("returns a non-empty label for every op kind", () => {
    for (const op of Object.values(REPRESENTATIVE_OPS)) {
      const label = describeOp(op);
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it("returns distinct labels across kinds", () => {
    const labels = Object.values(REPRESENTATIVE_OPS).map(describeOp);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("appends the expression bindings for parametric ops", () => {
    const plain = describeOp({ op: "extrude", profile: "face-1", dir: [0, 0, 1], length: 40 });
    const parametric = describeOp({
      op: "extrude", profile: "face-1", dir: [0, 0, 1], length: 40,
      exprs: { "length": "L*2" },
    });
    expect(plain).not.toContain("[");
    expect(parametric).toBe(`${plain} [length = L*2]`);
  });
});

describe("referencedEntities — point references", () => {
  it("curve ops mention the point ids they reference (and nothing for raw coordinates)", () => {
    expect(referencedEntities({ op: "addLine", start: [0, 0, 0], end: [1, 0, 0], pointRefs: { start: { id: "point-3" }, end: { id: "point-7" } } }))
      .toEqual(["point-3", "point-7"]);
    expect(referencedEntities({ op: "addPolyline", points: [[0, 0, 0], [1, 0, 0]], closed: false, pointRefs: { "points[0]": { id: "point-2" }, "points[1]": { id: "point-2" } } }))
      .toEqual(["point-2"]);
    expect(referencedEntities({ op: "addLine", start: [0, 0, 0], end: [1, 0, 0] })).toEqual([]);
    expect(describeOp({ op: "addLine", start: [0, 0, 0], end: [1, 0, 0], pointRefs: { start: { id: "point-3" }, end: { id: "point-7" } } })).toContain("point-3→point-7");
  });
});

describe("referencedEntities", () => {
  it("covers every op kind without throwing or returning undefined", () => {
    // The exhaustive switch makes a missing kind a compile error (verified: a
    // removed case yields TS2366), but this also pins the runtime shape.
    for (const kind of Object.keys(REPRESENTATIVE_OPS) as EditOpKind[]) {
      const ids = referencedEntities(REPRESENTATIVE_OPS[kind]);
      expect(Array.isArray(ids), `${kind} returns an array`).toBe(true);
      for (const id of ids) expect(typeof id).toBe("string");
    }
  });

  it("reads the `targets` family", () => {
    expect(referencedEntities({ op: "translate", targets: ["solid-1", "solid-2"], vec: [1, 0, 0] }))
      .toEqual(["solid-1", "solid-2"]);
    expect(referencedEntities({ op: "align", targets: ["solid-3"], axis: "z", extent: "min", to: 0 }))
      .toEqual(["solid-3"]);
  });

  it("reads BOTH boolean operand sides", () => {
    expect(referencedEntities({ op: "boolean", kind: "subtract", a: ["solid-0"], b: ["solid-1", "solid-2"] }))
      .toEqual(["solid-0", "solid-1", "solid-2"]);
  });

  it("reads the edge and face families", () => {
    expect(referencedEntities({ op: "fillet", edges: ["edge-4", "edge-5"], radius: 1 }))
      .toEqual(["edge-4", "edge-5"]);
    expect(referencedEntities({ op: "addVolumeFromSurfaces", faces: ["face-1", "face-2"] }))
      .toEqual(["face-1", "face-2"]);
    expect(referencedEntities({ op: "shell", thickness: -1, openingFaces: ["face-9"] }))
      .toEqual(["face-9"]);
    expect(referencedEntities({ op: "unifySameDomain" })).toEqual([]);
    expect(referencedEntities({ op: "defeature", faces: ["face-4"] }))
      .toEqual(["face-4"]);
  });

  it("reads profile planeId references", () => {
    expect(referencedEntities({ op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 5 }))
      .toEqual([]);
    expect(referencedEntities({ op: "addCircleProfile", planeId: "plane-2", radius: 5 }))
      .toEqual(["plane-2"]);
    expect(referencedEntities({
      op: "addRectangleProfile", planeId: "plane-1", width: 10, height: 6,
      center: [0, 0, 0], normal: [0, 0, 1], up: [1, 0, 0],
    })).toEqual(["plane-1"]);
  });

  it("reads the scalar-string operands, including sweep's second one", () => {
    expect(referencedEntities({ op: "extrude", profile: "face-7", dir: [0, 0, 1], length: 2 }))
      .toEqual(["face-7"]);
    // `path` is easy to forget — sweep is the only op with two differently-named
    // scalar operands.
    expect(referencedEntities({ op: "sweep", profile: "face-7", path: "edge-3" }))
      .toEqual(["face-7", "edge-3"]);
    expect(referencedEntities({ op: "mate", faceA: "face-1", faceB: "face-2" }))
      .toEqual(["face-1", "face-2"]);
    expect(referencedEntities({ op: "splitFace", face: "face-3", edgeIds: ["edge-8"] }))
      .toEqual(["face-3", "edge-8"]);
    expect(referencedEntities({ op: "splitFace", face: "face-3", points: [[0, 0, 0], [1, 1, 1]] }))
      .toEqual(["face-3"]);
  });

  it("reads the wire form of a profile operand", () => {
    expect(referencedEntities({ op: "extrude", profileEdges: ["edge-2", "edge-3"], dir: [0, 0, 1], length: 2 }))
      .toEqual(["edge-2", "edge-3"]);
    expect(referencedEntities({ op: "sweep", profileEdges: ["edge-2"], path: "edge-3" }))
      .toEqual(["edge-2", "edge-3"]);
    expect(referencedEntities({ op: "loft", profileEdgeSets: [["edge-0", "edge-1"], ["edge-2"]] }))
      .toEqual(["edge-0", "edge-1", "edge-2"]);
  });

  it("returns nothing for ops that genuinely name no entity", () => {
    expect(referencedEntities({ op: "addBox", center: [0, 0, 0], size: [1, 1, 1] })).toEqual([]);
    expect(referencedEntities({ op: "explode", factor: 2 })).toEqual([]);
  });

  it("does not alias the op's own arrays", () => {
    // A caller must not be able to mutate an op through the returned list.
    const op: EditOp = { op: "fillet", edges: ["edge-1"], radius: 1 };
    referencedEntities(op).push("edge-999");
    expect(op.edges).toEqual(["edge-1"]);
  });

  it("covers every QUERYABLE_OPERAND_FIELDS entry (the op-model side of query storage)", () => {
    // Lock the two enumerations together: a field the sanitizer accepts must
    // be visible to hover tooltips, or a stored query names an entity the UI
    // claims no op mentions. Plane references (planeId/midplaneFaces) are
    // excluded from both surfaces by design — a plane is already a datum.
    const sampleFor = (field: string): { value: unknown; ids: string[] } => {
      switch (field) {
        case "profiles": return { value: ["__Q0", "__Q1"], ids: ["__Q0", "__Q1"] };
        case "profileEdgeSets": return { value: [["__Q0"]], ids: ["__Q0"] };
        case "profile": case "face": case "path": case "edge":
        case "upToFace": case "upTo": case "faceA": case "faceB":
          return { value: "__Q0", ids: ["__Q0"] };
        default: return { value: ["__Q0"], ids: ["__Q0"] };
      }
    };
    // Mutually-exclusive operand forms: setting one requires clearing its
    // sibling, or the op is invalid input (and referencedEntities rightfully
    // assumes valid ops — e.g. spreading a deleted boolean side would throw).
    const conflicts: Record<string, string[][]> = {
      extrude: [["profile", "profileEdges"]],
      revolve: [["profile", "profileEdges"]],
      sweep: [["profile", "profileEdges"]],
      loft: [["profiles", "profileEdgeSets"]],
      drill: [["profile", "profileEdges"]],
    };
    for (const kind of Object.keys(QUERYABLE_OPERAND_FIELDS) as EditOpKind[]) {
      for (const field of QUERYABLE_OPERAND_FIELDS[kind]) {
        const op = { ...(REPRESENTATIVE_OPS[kind] as unknown as Record<string, unknown>) };
        for (const group of conflicts[kind] ?? []) {
          if (group.includes(field)) for (const sibling of group) if (sibling !== field) delete op[sibling];
        }
        const { value, ids } = sampleFor(field);
        op[field] = value;
        expect(referencedEntities(op as unknown as EditOp), `${kind}.${field} is read`).toEqual(
          expect.arrayContaining(ids)
        );
      }
    }
  });
});

describe("buildEntityReferenceIndex", () => {
  it("maps an id to every 1-based op position that mentions it", () => {
    const ops: EditOp[] = [
      { op: "addBox", center: [0, 0, 0], size: [1, 1, 1] },
      { op: "fillet", edges: ["edge-4"], radius: 1 },
      { op: "translate", targets: ["solid-0"], vec: [1, 0, 0] },
      { op: "chamfer", edges: ["edge-4", "edge-7"], distance: 1 },
    ];
    const index = buildEntityReferenceIndex(ops);
    expect(index.get("edge-4")).toEqual([2, 4]);
    expect(index.get("edge-7")).toEqual([4]);
    expect(index.get("solid-0")).toEqual([3]);
    expect(index.get("face-99")).toBeUndefined();
  });

  it("is empty for an empty op list", () => {
    expect(buildEntityReferenceIndex([]).size).toBe(0);
  });
});

describe("catalogLocation", () => {
  it("places every catalog button on exactly one tab, in the section the catalog declares", async () => {
    const { catalogLocation, allCatalogEntries, OP_CATALOG } = await import("./opCatalog");
    for (const e of allCatalogEntries()) {
      const where = catalogLocation(e.id);
      expect(where, e.id).not.toBeNull();
      const home = { "2d": OP_CATALOG.geometry2d, "3d": OP_CATALOG.geometry3d, edit: OP_CATALOG.edit }[where as "2d" | "3d" | "edit"];
      expect(home.some((c) => c.ops.some((o) => o.id === e.id)), e.id).toBe(true);
    }
    expect(catalogLocation("addPoint")).toBe("2d");
    expect(catalogLocation("addBox")).toBe("3d");
    expect(catalogLocation("translate")).toBe("edit");
  });
});

describe("single-key shortcuts", () => {
  it("declares each key once, as one upper-case letter, across catalog entries and ACTION_KEYS", async () => {
    const { ACTION_KEYS } = await import("./opCatalog");
    const seen = new Map<string, string>();
    const claim = (key: string, owner: string): void => {
      expect(key, owner).toMatch(/^[A-Z]$/);
      expect(seen.get(key), `${key} claimed by both ${seen.get(key)} and ${owner}`).toBeUndefined();
      seen.set(key, owner);
    };
    for (const e of allCatalogEntries()) if (e.key) claim(e.key, e.id);
    for (const [elementId, key] of Object.entries(ACTION_KEYS)) claim(key, elementId);
    expect(seen.size).toBeGreaterThanOrEqual(9);
  });

  it("never collides with a view snap (1-6, i) and keeps plain R (Revolve) distinct from Shift+R (repeat)", async () => {
    const { viewForKey } = await import("../viewShortcuts");
    const { ACTION_KEYS, REPEAT_LAST_KEY } = await import("./opCatalog");
    const keys = [...allCatalogEntries().flatMap((e) => (e.key ? [e.key] : [])), ...Object.values(ACTION_KEYS)];
    for (const k of keys) {
      expect(viewForKey({ key: k }), `${k} collides with a view snap`).toBeNull();
      expect(viewForKey({ key: k.toLowerCase() }), `${k} collides with a view snap`).toBeNull();
    }
    expect(REPEAT_LAST_KEY).toBe("Shift+R");
    expect(allCatalogEntries().find((e) => e.key === "R")?.id).toBe("revolve");
  });

  it("puts keys on exactly the ops the roadmap names", () => {
    const keyed = Object.fromEntries(allCatalogEntries().filter((e) => e.key).map((e) => [e.key, e.id]));
    expect(keyed).toEqual({
      E: "extrude", R: "revolve", F: "fillet", C: "chamfer", H: "addHole", M: "translate", S: "shell", P: "patternLinear",
    });
  });
});

describe("ribbon strip coverage (one-to-one with the catalog)", () => {
  it("every catalog op is reachable from the ribbon strip", () => {
    const reachable = ribbonOpIds();
    const missing = allCatalogEntries().filter((e) => !reachable.has(e.id)).map((e) => e.id);
    expect(missing).toEqual([]);
  });
  it("no ribbon op button lacks a form: each names a catalog entry that has an icon", () => {
    const known = new Set(allCatalogEntries().map((e) => e.id));
    for (const id of ribbonOpIds()) {
      expect(known.has(id), id).toBe(true);
      expect(OP_ICONS[id], id).toBeTruthy();
    }
  });
});

describe("localisation contract boundary", () => {
  it("machine-readable op kinds and panel ids are ASCII identifiers, never display labels", () => {
    const ident = /^[A-Za-z][A-Za-z0-9]*$/;
    for (const e of allCatalogEntries()) {
      expect(e.id, e.id).toMatch(ident);
      for (const k of e.kinds) expect(k, k).toMatch(ident);
    }
  });
  it("describeOp (display text) is not what a sidecar or tool stores: the op JSON keeps its `op` kind", () => {
    const op: EditOp = { op: "translate", targets: ["solid-0"], vec: [1, 2, 3] };
    expect(describeOp(op)).not.toBe(op.op);
    expect(JSON.parse(JSON.stringify(op)).op).toBe("translate");
  });
});
