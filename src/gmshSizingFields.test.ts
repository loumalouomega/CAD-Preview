import { describe, it, expect } from "vitest";
import { addBoundaryLayerField, addConstantField, addDistanceThresholdField, addPostViewField, addRegionField, setBackgroundMin } from "./gmshSizingFields";

/** A recording fake `mesh.field.*`/`getBoundary` surface — records every
 * call so a test can assert the exact sequence of option names/values
 * without a real gmsh/WASM instance. `add()` returns sequential tags
 * starting at 1, mirroring Gmsh's own auto-tag behavior. */
function fakeGmsh(opts: { boundaryOf?: (dimTagsIn: number[]) => number[] } = {}): {
  gmsh: unknown;
  calls: string[];
  fields: Map<number, { type: string; numbers: Record<string, number>; lists: Record<string, number[]> }>;
} {
  const calls: string[] = [];
  const fields = new Map<number, { type: string; numbers: Record<string, number>; lists: Record<string, number[]> }>();
  let nextTag = 1;
  let nextViewTag = 100;
  const gmsh = {
    view: {
      add: (name: string) => {
        const tag = nextViewTag++;
        calls.push(`view.add(${name}) -> ${tag}`);
        return tag;
      },
      addListData: (tag: number, dataType: string, numEle: number, data: number[]) => {
        calls.push(`view.addListData(${tag}, ${dataType}, ${numEle}, len=${data.length})`);
      },
      getIndex: (tag: number) => {
        calls.push(`view.getIndex(${tag})`);
        return tag;
      },
      remove: (tag: number) => {
        calls.push(`view.remove(${tag})`);
      },
    },
    model: {
      getBoundary: (dimTagsIn: number[]) => {
        calls.push(`getBoundary(${JSON.stringify(dimTagsIn)})`);
        return { outDimTags: opts.boundaryOf ? opts.boundaryOf(dimTagsIn) : [] };
      },
      mesh: {
        field: {
          add: (type: string) => {
            const tag = nextTag++;
            fields.set(tag, { type, numbers: {}, lists: {} });
            calls.push(`add(${type}) -> ${tag}`);
            return tag;
          },
          setNumber: (tag: number, option: string, value: number) => {
            fields.get(tag)!.numbers[option] = value;
            calls.push(`setNumber(${tag}, ${option}, ${value})`);
          },
          setNumbers: (tag: number, option: string, values: number[]) => {
            fields.get(tag)!.lists[option] = values;
            calls.push(`setNumbers(${tag}, ${option}, ${JSON.stringify(values)})`);
          },
          setAsBackgroundMesh: (tag: number) => {
            calls.push(`setAsBackgroundMesh(${tag})`);
          },
          setAsBoundaryLayer: (tag: number) => {
            calls.push(`setAsBoundaryLayer(${tag})`);
          },
        },
      },
    },
  };
  return { gmsh, calls, fields };
}

const noTags = { volTags: [], surfTags: [], curveTags: [], pointTags: [] };

describe("addConstantField", () => {
  it("returns null when no tags are given at all", () => {
    const { gmsh } = fakeGmsh();
    expect(addConstantField(gmsh, noTags, 0.5)).toBeNull();
  });

  it("sets VIn plus each non-empty *List, matching the original gmshPartsMap.ts behavior", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addConstantField(gmsh, { volTags: [3], surfTags: [1, 2], curveTags: [], pointTags: [] }, 0.5);
    expect(tag).not.toBeNull();
    const f = fields.get(tag!)!;
    expect(f.type).toBe("Constant");
    expect(f.lists.VolumesList).toEqual([3]);
    expect(f.lists.SurfacesList).toEqual([1, 2]);
    expect(f.lists.CurvesList).toBeUndefined();
    expect(f.lists.PointsList).toBeUndefined();
    expect(f.numbers.VIn).toBe(0.5);
  });

  it("never sets VOut, leaving Gmsh's own unbounded default", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addConstantField(gmsh, { ...noTags, pointTags: [7] }, 1);
    expect(fields.get(tag!)!.numbers.VOut).toBeUndefined();
  });
});

describe("addDistanceThresholdField", () => {
  const grading = { sizeAtWall: 0.15, sizeFar: 1, distNear: 0.3, distFar: 1.5 };

  it("returns null when there is nothing to measure distance from", () => {
    const { gmsh } = fakeGmsh();
    expect(addDistanceThresholdField(gmsh, noTags, grading)).toBeNull();
  });

  it("builds a Distance field over surfaces, then a Threshold field reading it", () => {
    const { gmsh, fields, calls } = fakeGmsh();
    const tag = addDistanceThresholdField(gmsh, { ...noTags, surfTags: [4] }, grading);
    expect(tag).not.toBeNull();

    // Distance is field 1, Threshold is field 2 (creation order).
    const dist = fields.get(1)!;
    expect(dist.type).toBe("Distance");
    expect(dist.lists.SurfacesList).toEqual([4]);
    expect(dist.numbers.Sampling).toBe(20);

    const thresh = fields.get(2)!;
    expect(thresh.type).toBe("Threshold");
    expect(thresh.numbers.InField).toBe(1);
    expect(thresh.numbers.SizeMin).toBe(0.15);
    expect(thresh.numbers.SizeMax).toBe(1);
    expect(thresh.numbers.DistMin).toBe(0.3);
    expect(thresh.numbers.DistMax).toBe(1.5);
    expect(tag).toBe(2); // the returned tag is the Threshold field's

    // getBoundary must never be called when there are no volume tags at all.
    expect(calls.some((c) => c.startsWith("getBoundary"))).toBe(false);
  });

  it("converts volume tags to their boundary surfaces via getBoundary, since Distance cannot target a volume", () => {
    const { gmsh, fields } = fakeGmsh({
      boundaryOf: () => [2, 1, 2, -2, 2, 3], // signed face tags, as gmsh returns
    });
    addDistanceThresholdField(gmsh, { ...noTags, volTags: [10] }, grading);
    const dist = fields.get(1)!;
    // Sign discarded (SurfacesList tags are unsigned) and deduplicated.
    expect(dist.lists.SurfacesList).toEqual([1, 2, 3]);
  });

  it("merges resolved surface tags with a volume's own boundary faces, deduplicated", () => {
    const { gmsh, fields } = fakeGmsh({ boundaryOf: () => [2, 4, 2, 5] });
    addDistanceThresholdField(gmsh, { ...noTags, surfTags: [4], volTags: [10] }, grading);
    const dist = fields.get(1)!;
    expect([...dist.lists.SurfacesList].sort()).toEqual([4, 5]);
  });

  it("includes curves and points alongside surfaces", () => {
    const { gmsh, fields } = fakeGmsh();
    addDistanceThresholdField(gmsh, { volTags: [], surfTags: [1], curveTags: [2], pointTags: [3] }, grading);
    const dist = fields.get(1)!;
    expect(dist.lists.SurfacesList).toEqual([1]);
    expect(dist.lists.CurvesList).toEqual([2]);
    expect(dist.lists.PointsList).toEqual([3]);
  });
});

describe("setBackgroundMin", () => {
  it("is a no-op when there are no field tags at all", () => {
    const { gmsh, calls } = fakeGmsh();
    setBackgroundMin(gmsh, []);
    expect(calls).toEqual([]);
  });

  it("combines every field tag into one Min field and sets it as the background mesh", () => {
    const { gmsh, fields, calls } = fakeGmsh();
    setBackgroundMin(gmsh, [5, 6, 7]);
    const minTag = [...fields.keys()][0];
    expect(fields.get(minTag)!.type).toBe("Min");
    expect(fields.get(minTag)!.lists.FieldsList).toEqual([5, 6, 7]);
    expect(calls.some((c) => c === `setAsBackgroundMesh(${minTag})`)).toBe(true);
    // Exactly one Min field, and setAsBackgroundMesh called exactly once —
    // a second call would silently REPLACE, not compose with, the first.
    expect(calls.filter((c) => c.startsWith("setAsBackgroundMesh")).length).toBe(1);
  });
});

describe("Constant + Distance/Threshold composing on the same part", () => {
  it("both fields land in the FieldsList a caller passes to setBackgroundMin", () => {
    const { gmsh, fields } = fakeGmsh();
    const constTag = addConstantField(gmsh, { ...noTags, surfTags: [1] }, 0.2)!;
    const threshTag = addDistanceThresholdField(gmsh, { ...noTags, surfTags: [1] }, {
      sizeAtWall: 0.15,
      sizeFar: 1,
      distNear: 0.3,
      distFar: 1.5,
    })!;
    setBackgroundMin(gmsh, [constTag, threshTag]);
    const minTag = [...fields.entries()].find(([, f]) => f.type === "Min")![0];
    expect(fields.get(minTag)!.lists.FieldsList).toEqual([constTag, threshTag]);
  });
});

describe("addPostViewField", () => {
  it("returns null and touches nothing when there are no samples", () => {
    const { gmsh, calls } = fakeGmsh();
    expect(addPostViewField(gmsh, [])).toBeNull();
    expect(calls).toEqual([]);
  });

  it("builds an SS list view from a coarse capture when the model can be meshed", () => {
    const calls: string[] = [];
    const fields = new Map<number, { type: string; numbers: Record<string, number> }>();
    let nextTag = 1;
    // One coarse tet over the unit cube corner region; all four nodes' nearest
    // samples differ (two inside the small-size ball, two outside).
    const nodePos = new Map<number, number[]>([
      [1, [0, 0, 0]], [2, [1, 0, 0]], [3, [0, 1, 0]], [4, [0, 0, 1]],
    ]);
    const gmsh = {
      option: { setNumber: (k: string, v: number) => { calls.push(`option ${k}=${v}`); } },
      view: {
        add: (name: string) => { calls.push(`view.add(${name})`); return 7; },
        addListData: (tag: number, dataType: string, numEle: number, data: number[]) => {
          calls.push(`view.addListData(${tag}, ${dataType}, ${numEle}, ${JSON.stringify(data)})`);
        },
        getIndex: (tag: number) => tag,
      },
      model: {
        getBoundingBox: () => ({ xmin: 0, ymin: 0, zmin: 0, xmax: 4, ymax: 4, zmax: 4 }),
        mesh: {
          generate: (dim: number) => { calls.push(`generate(${dim})`); },
          clear: () => { calls.push("mesh.clear()"); },
          getElements: () => ({ elementTypes: [4], nodeTags: [[1, 2, 3, 4]] }),
          getNodes: () => ({
            nodeTags: [1, 2, 3, 4],
            coord: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
          }),
          field: {
            add: (type: string) => {
              const tag = nextTag++;
              fields.set(tag, { type, numbers: {} });
              return tag;
            },
            setNumber: (tag: number, option: string, value: number) => { fields.get(tag)!.numbers[option] = value; },
          },
        },
      },
    };
    void nodePos;
    const created = addPostViewField(gmsh as never, [
      { point: [0, 0, 0], size: 0.4 },
      { point: [1.6, 0, 0], size: 2.0 },
    ], 3)!;
    expect(created.viewTag).toBe(7);
    expect(fields.get(created.fieldTag)!.type).toBe("PostView");
    expect(fields.get(created.fieldTag)!.numbers.ViewTag).toBe(7);
    // SS data: x1..x4, y1..y4, z1..z4, then per-node nearest sizes (node 1 is
    // at the small sample, the other three are nearer the far one).
    const ssCall = calls.find((c) => c.startsWith("view.addListData(7, SS, 1,"));
    expect(ssCall).toBeTruthy();
    const data = JSON.parse(ssCall!.slice(ssCall!.indexOf("["), -1)) as number[];
    expect(data).toHaveLength(16);
    expect(data.slice(12)).toEqual([0.4, 2.0, 0.4, 0.4]);
    expect(calls).toContain("mesh.clear()");
  });

  it("builds an SP list view plus a PostView field reading it via ViewTag (fallback when no coarse capture is possible)", () => {
    const { gmsh, fields, calls } = fakeGmsh();
    const created = addPostViewField(gmsh, [
      { point: [0, 0, 0], size: 0.35 },
      { point: [1, 2, 3], size: 1.2 },
    ])!;
    expect(created).not.toBeNull();
    expect(calls).toContain(`view.addListData(${created.viewTag}, SP, 2, len=8)`);
    const f = fields.get(created.fieldTag)!;
    expect(f.type).toBe("PostView");
    expect(f.numbers.ViewTag).toBe(created.viewTag);
    // Not a boundary-layer registration, and not set as background here —
    // the caller joins fieldTag into the shared Min list.
    expect(calls.some((c) => c.startsWith("setAsBackgroundMesh"))).toBe(false);
    expect(calls.some((c) => c.startsWith("setAsBoundaryLayer"))).toBe(false);
  });

  it("lands in the Min list the caller passes to setBackgroundMin", () => {
    const { gmsh, fields } = fakeGmsh();
    const created = addPostViewField(gmsh, [{ point: [0, 0, 0], size: 0.5 }])!;
    const constTag = addConstantField(gmsh, { volTags: [], surfTags: [1], curveTags: [], pointTags: [] }, 1)!;
    setBackgroundMin(gmsh, [constTag, created.fieldTag]);
    const minTag = [...fields.entries()].find(([, f]) => f.type === "Min")![0];
    expect(fields.get(minTag)!.lists.FieldsList).toEqual([constTag, created.fieldTag]);
  });
});

describe("addBoundaryLayerField", () => {
  const layer = { wallSize: 0.05, growthRatio: 1.2, thickness: 0.5, quads: true };

  it("returns null and touches nothing when no wall curve resolved", () => {
    const { gmsh, calls } = fakeGmsh();
    expect(addBoundaryLayerField(gmsh, [], layer)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("sets the canonical options, fans at the combined chain's free ends and registers it as a boundary layer — not in the Min list", () => {
    // Two consecutive curves of one wall: combined getBoundary returns only the chain's two end points.
    const { gmsh, fields, calls } = fakeGmsh({ boundaryOf: () => [0, -1, 0, 3] });
    const tag = addBoundaryLayerField(gmsh, [1, 2], layer)!;
    const f = fields.get(tag)!;
    expect(f.type).toBe("BoundaryLayer");
    expect(f.lists.CurvesList).toEqual([1, 2]);
    expect(f.lists.FanPointsList).toEqual([1, 3]); // unsigned
    expect(f.numbers).toEqual({ Size: 0.05, Ratio: 1.2, Thickness: 0.5, Quads: 1 });
    expect(calls).toContain("getBoundary([1,1,1,2])");
    expect(calls).toContain(`setAsBoundaryLayer(${tag})`);
    expect(calls.some((c) => c.startsWith("setAsBackgroundMesh"))).toBe(false);
  });

  it("omits FanPointsList for a closed wall loop and writes Quads 0 when quads is off", () => {
    const { gmsh, fields } = fakeGmsh({ boundaryOf: () => [] });
    const tag = addBoundaryLayerField(gmsh, [4], { ...layer, quads: false })!;
    expect(fields.get(tag)!.lists.FanPointsList).toBeUndefined();
    expect(fields.get(tag)!.numbers.Quads).toBe(0);
  });

  it("ignores non-point boundary entries", () => {
    const { gmsh, fields } = fakeGmsh({ boundaryOf: () => [1, 9, 0, 2] });
    const tag = addBoundaryLayerField(gmsh, [1], layer)!;
    expect(fields.get(tag)!.lists.FanPointsList).toEqual([2]);
  });
});

describe("addRegionField", () => {
  it("builds a Ball with centre, radius, VIn and Thickness", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addRegionField(gmsh, { kind: "sphere", center: [1, 2, 3], radius: 4, sizeIn: 0.5, thickness: 2 });
    expect(fields.get(tag)).toEqual({
      type: "Ball",
      numbers: { VIn: 0.5, XCenter: 1, YCenter: 2, ZCenter: 3, Radius: 4, Thickness: 2 },
      lists: {},
    });
  });

  it("builds a Box from its corners", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addRegionField(gmsh, { kind: "box", min: [0, 1, 2], max: [3, 4, 5], sizeIn: 1, thickness: 0 });
    expect(fields.get(tag)).toEqual({
      type: "Box",
      numbers: { VIn: 1, XMin: 0, XMax: 3, YMin: 1, YMax: 4, ZMin: 2, ZMax: 5, Thickness: 0 },
      lists: {},
    });
  });

  it("builds a Cylinder with the half-length axis and never sets Thickness (Gmsh rejects it)", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addRegionField(gmsh, { kind: "cylinder", center: [1, 2, 3], axis: [0, 0, 5], radius: 2, sizeIn: 0.3 });
    const f = fields.get(tag)!;
    expect(f.type).toBe("Cylinder");
    expect(f.numbers).toEqual({ VIn: 0.3, XCenter: 1, YCenter: 2, ZCenter: 3, Radius: 2, XAxis: 0, YAxis: 0, ZAxis: 5 });
    expect("Thickness" in f.numbers).toBe(false);
  });

  it("leaves VOut at Gmsh's unbounded default so a region only ever lowers the Min", () => {
    const { gmsh, fields } = fakeGmsh();
    const tag = addRegionField(gmsh, { kind: "sphere", center: [0, 0, 0], radius: 1, sizeIn: 1, thickness: 0 });
    expect("VOut" in fields.get(tag)!.numbers).toBe(false);
  });
});
