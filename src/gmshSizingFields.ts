import type { MeshBoundaryLayer, MeshGrading, RefinementRegion, SizeFieldSample } from "./meshOptions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmshApi = any;

/**
 * Pure wrappers over `gmsh.model.mesh.field.*` for the two per-Part sizing
 * mechanisms `gmshPartsMap.ts`'s `applyPartsToGmshModel` composes: a flat
 * `Constant` field (`Part.meshSize`, unchanged from before this module
 * existed — moved here verbatim, no behavior change) and a `Distance` +
 * `Threshold` pair (`Part.meshGrading`, roadmap "Boundary-layer and
 * distance-threshold mesh sizing", Phase 1). Kept in their own module (not
 * folded into `gmshPartsMap.ts`) so the field-composition logic is
 * unit-testable against a recording fake with no OCCT/entity-resolution
 * involved at all — `gmshPartsMap.ts` stays the one place that resolves
 * `face-N`/`edge-N`/`solid-N`/`point-N` ids to Gmsh tags.
 *
 * Every function here takes already-resolved Gmsh tags, grouped by
 * dimension exactly like `gmshPartsMap.ts` already groups them
 * (`volTags`/`surfTags`/`curveTags`/`pointTags`) — no id parsing, no OCCT.
 */

interface EntityTagsByDim {
  volTags: number[];
  surfTags: number[];
  curveTags: number[];
  pointTags: number[];
}

/**
 * `Part.meshSize`: a flat `Constant` field confined to the part's own
 * entities (`VIn` = the target size; `VOut` is deliberately left at Gmsh's
 * own unbounded default — see `gmshPartsMap.ts`'s original doc comment).
 * Returns the new field's tag, or `null` if none of the four tag lists is
 * non-empty (nothing to anchor the field on).
 */
export function addConstantField(gmsh: GmshApi, tags: EntityTagsByDim, size: number): number | null {
  const { volTags, surfTags, curveTags, pointTags } = tags;
  if (volTags.length === 0 && surfTags.length === 0 && curveTags.length === 0 && pointTags.length === 0) return null;
  const fieldTag = gmsh.model.mesh.field.add("Constant");
  if (volTags.length > 0) gmsh.model.mesh.field.setNumbers(fieldTag, "VolumesList", volTags);
  if (surfTags.length > 0) gmsh.model.mesh.field.setNumbers(fieldTag, "SurfacesList", surfTags);
  if (curveTags.length > 0) gmsh.model.mesh.field.setNumbers(fieldTag, "CurvesList", curveTags);
  if (pointTags.length > 0) gmsh.model.mesh.field.setNumbers(fieldTag, "PointsList", pointTags);
  gmsh.model.mesh.field.setNumber(fieldTag, "VIn", size);
  return fieldTag;
}

/**
 * `Part.meshGrading`: a `Distance` field measuring distance from the part's
 * own entities, feeding a `Threshold` field that maps that distance to an
 * element size — `sizeAtWall` within `distNear`, growing linearly to
 * `sizeFar` at `distFar`, and staying at `sizeFar` beyond it. Verified
 * against the live gmsh-wasm 0.3.0 build (see AGENTS.md's "Distance-graded
 * sizing" section): `Distance`'s `PointsList`/`CurvesList`/`SurfacesList` +
 * `Sampling`, then `Threshold`'s `InField`/`SizeMin`/`SizeMax`/`DistMin`/
 * `DistMax`, produces a clean, monotonic node-density gradient with no
 * global `Mesh.MeshSizeExtendFromBoundary`/`FromPoints`/`FromCurvature`
 * option needed.
 *
 * **A `Distance` field cannot target a volume** — only points, curves and
 * surfaces — so `volTags` are converted to their boundary surfaces via
 * `gmsh.model.getBoundary([3, t, 3, t, ...], /*combined*\/ true, false,
 * false)` first (verified live: on a single solid this returns exactly its
 * boundary faces, signed by outward/inward orientation, which `Math.abs` here
 * discards since a `SurfacesList` tag is unsigned). Returns the new
 * `Threshold` field's tag, or `null` if there is nothing to measure distance
 * from at all (no volumes/surfaces/curves/points resolved).
 */
export function addDistanceThresholdField(gmsh: GmshApi, tags: EntityTagsByDim, grading: MeshGrading): number | null {
  const { volTags, surfTags, curveTags, pointTags } = tags;

  const boundaryFaceTags = volTags.length > 0 ? boundaryFacesOfVolumes(gmsh, volTags) : [];
  const distanceSurfTags = mergeUnique(surfTags, boundaryFaceTags);

  if (distanceSurfTags.length === 0 && curveTags.length === 0 && pointTags.length === 0) return null;

  const distTag = gmsh.model.mesh.field.add("Distance");
  if (pointTags.length > 0) gmsh.model.mesh.field.setNumbers(distTag, "PointsList", pointTags);
  if (curveTags.length > 0) gmsh.model.mesh.field.setNumbers(distTag, "CurvesList", curveTags);
  if (distanceSurfTags.length > 0) gmsh.model.mesh.field.setNumbers(distTag, "SurfacesList", distanceSurfTags);
  gmsh.model.mesh.field.setNumber(distTag, "Sampling", 20);

  const threshTag = gmsh.model.mesh.field.add("Threshold");
  gmsh.model.mesh.field.setNumber(threshTag, "InField", distTag);
  gmsh.model.mesh.field.setNumber(threshTag, "SizeMin", grading.sizeAtWall);
  gmsh.model.mesh.field.setNumber(threshTag, "SizeMax", grading.sizeFar);
  gmsh.model.mesh.field.setNumber(threshTag, "DistMin", grading.distNear);
  gmsh.model.mesh.field.setNumber(threshTag, "DistMax", grading.distFar);
  return threshTag;
}

/**
 * `Part.meshBoundaryLayer`: a Gmsh `BoundaryLayer` field along the part's wall
 * curves — rows of thin elements whose height starts at `wallSize` and grows by
 * `growthRatio` until `thickness` is spent (`Size` / `Ratio` / `Thickness` /
 * `Quads` are the canonical option names; the legacy `hwall_n` / `ratio` /
 * `thickness` aliases behave identically, measured on gmsh-wasm 0.3.0 and 0.4.0).
 *
 * **Unlike the sizing fields above it is NOT added to the shared `Min`
 * background list.** It is registered through its own `setAsBoundaryLayer`
 * call (any number of them may be active), and it coexists with the `Min`
 * background in either call order — measured on `occ.addRectangle`: a layer on
 * one wall plus a `Distance`+`Threshold`+`Min` background on the opposite wall
 * keeps the wall rows (0.05, 0.11, 0.182 for wall 0.05 / ratio 1.2) AND refines
 * the far wall (see `scripts/probe/examples/gmsh-boundary-layer.ts`).
 *
 * `FanPointsList` is the set of free ends of the wall chain: the unsigned end
 * points of `getBoundary(curves, combined: true)`, so a wall that Gmsh split into
 * several consecutive curves (a rebuilt profile edge arrives as two) does not
 * fan at its interior joint, and a closed wall loop gets none. Returns the new
 * field's tag, or `null` when no wall curve resolved.
 */
export function addBoundaryLayerField(gmsh: GmshApi, curveTags: number[], layer: MeshBoundaryLayer): number | null {
  if (curveTags.length === 0) return null;
  const dimTagsIn: number[] = [];
  for (const t of curveTags) dimTagsIn.push(1, t);
  const boundary = gmsh.model.getBoundary(dimTagsIn, true, false, false) as { outDimTags: number[] };
  const fanPoints: number[] = [];
  for (let i = 0; i < boundary.outDimTags.length; i += 2) {
    if (boundary.outDimTags[i] === 0) fanPoints.push(Math.abs(boundary.outDimTags[i + 1]));
  }
  const fieldTag = gmsh.model.mesh.field.add("BoundaryLayer");
  gmsh.model.mesh.field.setNumbers(fieldTag, "CurvesList", curveTags);
  if (fanPoints.length > 0) gmsh.model.mesh.field.setNumbers(fieldTag, "FanPointsList", mergeUnique(fanPoints, []));
  gmsh.model.mesh.field.setNumber(fieldTag, "Size", layer.wallSize);
  gmsh.model.mesh.field.setNumber(fieldTag, "Ratio", layer.growthRatio);
  gmsh.model.mesh.field.setNumber(fieldTag, "Thickness", layer.thickness);
  gmsh.model.mesh.field.setNumber(fieldTag, "Quads", layer.quads ? 1 : 0);
  gmsh.model.mesh.field.setAsBoundaryLayer(fieldTag);
  return fieldTag;
}

/** `gmsh.model.getBoundary` on a set of volume tags, returning the unique
 * (unsigned) boundary surface tags. `combined: true` merges shared internal
 * faces between adjacent volumes away, matching what a Distance field over
 * "the outside of this group of solids" wants. */
function boundaryFacesOfVolumes(gmsh: GmshApi, volTags: number[]): number[] {
  const dimTagsIn: number[] = [];
  for (const t of volTags) dimTagsIn.push(3, t);
  const boundary = gmsh.model.getBoundary(dimTagsIn, true, false, false) as { outDimTags: number[] };
  const faceTags: number[] = [];
  for (let i = 0; i < boundary.outDimTags.length; i += 2) {
    if (boundary.outDimTags[i] === 2) faceTags.push(Math.abs(boundary.outDimTags[i + 1]));
  }
  return mergeUnique(faceTags, []);
}

function mergeUnique(a: number[], b: number[]): number[] {
  return Array.from(new Set([...a, ...b]));
}

/** Nearest-sample size lookup over a uniform-grid bucket index (samples are
 * capped at 20 000 by validation, coarse nodes can be far more numerous). */
function nearestSampleSizes(
  samples: readonly SizeFieldSample[],
  points: readonly number[][],
  cell: number
): number[] {
  const buckets = new Map<string, number[]>();
  const keyOf = (p: readonly number[]): string =>
    `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
  samples.forEach((s, i) => {
    const k = keyOf(s.point);
    const arr = buckets.get(k);
    if (arr) arr.push(i);
    else buckets.set(k, [i]);
  });
  const nearestOf = (p: readonly number[], candidates: Iterable<number>): { d2: number; size: number } => {
    let best = Infinity;
    let size = samples[0].size;
    for (const i of candidates) {
      const s = samples[i];
      const d2 = (s.point[0] - p[0]) ** 2 + (s.point[1] - p[1]) ** 2 + (s.point[2] - p[2]) ** 2;
      if (d2 < best) { best = d2; size = s.size; }
    }
    return { d2: best, size };
  };
  return points.map((p) => {
    const [cx, cy, cz] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell)];
    for (const r of [1, 2]) {
      const cand: number[] = [];
      for (let ix = cx - r; ix <= cx + r; ix++)
        for (let iy = cy - r; iy <= cy + r; iy++)
          for (let iz = cz - r; iz <= cz + r; iz++) {
            const arr = buckets.get(`${ix},${iy},${iz}`);
            if (arr) cand.push(...arr);
          }
      if (cand.length > 0) {
        const hit = nearestOf(p, cand);
        // Ring 1 covers everything within one cell; only accept a ring-2
        // hit when nothing nearer could hide in ring 1's remainder — the
        // bucket search is approximate by design (sizes are targets), and
        // a strided full scan is the fallback below.
        if (r === 1 || hit.d2 <= cell * cell) return hit.size;
      }
    }
    // Sparse region: strided scan (every sample when few, else a stride
    // keeping ~2000 candidates) — still bounded, still nearest-of-those.
    const stride = Math.max(1, Math.floor(samples.length / 2000));
    const cand: number[] = [];
    for (let i = 0; i < samples.length; i += stride) cand.push(i);
    return nearestOf(p, cand).size;
  });
}

/**
 * Growth-rate field (roadmap "Physics-calibrated size presets", probe step 2):
 * `h(d) = h0 + (rate - 1) * d` via a `Distance` field from the given wall
 * surfaces feeding a `MathEval`, capped by a `Constant` at `cap` — returned
 * as a `Min` tag for the shared background list (nested Min composes in
 * Gmsh). Probed on `bull.stp`: near/mid-band achieved sizes track the
 * request within ~15% (h0 = sizeMax/4, rate 1.3: near 4.03 vs ~3.5 requested,
 * far 6.8 vs ≥5.7). Returns null when there are no wall surfaces.
 */
export function addGrowthField(
  gmsh: GmshApi,
  surfaceTags: readonly number[],
  h0: number,
  rate: number,
  cap: number
): number | null {
  if (surfaceTags.length === 0 || !(rate > 1) || !(h0 > 0)) return null;
  const F = gmsh.model.mesh.field;
  const distTag = F.add("Distance") as number;
  F.setNumbers(distTag, "SurfacesList", [...surfaceTags]);
  F.setNumber(distTag, "Sampling", 20);
  const mathTag = F.add("MathEval") as number;
  F.setString(mathTag, "F", `${h0} + ${rate - 1} * F${distTag}`);
  const capTag = F.add("Constant") as number;
  F.setNumber(capTag, "VIn", cap);
  const minTag = F.add("Min") as number;
  F.setNumbers(minTag, "FieldsList", [mathTag, capTag]);
  return minTag;
}

/**
 * View-driven sizing (roadmap "View-driven mesh sizing", corrected by the
 * 4.15 probe): the samples are carried into an `SS` (scalar-on-tetrahedron;
 * `ST` on triangles for a 2-D generate) list view built from a COARSE mesh
 * of the current model, each coarse node sized by its nearest sample, plus
 * a `PostView` field reading it. The earlier `SP` (scalar-point) shape was
 * measured in the 4.15 probe (`gmsh-sizefield415.ts` /
 * `gmsh-sizefield-bisect.ts`) to not steer at all on a grid of samples —
 * points cover no volume for the field to interpolate inside, while `SS`
 * tets do (`gmsh-view-sizing.ts`: near/far density ratio 10x). Note the
 * field is evaluated at SURFACE meshing points: a purely interior feature
 * (a small-size sphere floating inside the solid) does not refine the
 * volume in this Gmsh build — surface-adjacent sizing (the adaptation
 * case) works.
 *
 * The coarse capture generates the current model at ~bboxDiagonal/8, reads
 * its tets/tris, then `mesh.clear()`s before the real generate — all inside
 * this call, while physical groups (entity-based) survive the clear. If
 * the capture yields no elements (or the model refuses), it falls back to
 * the old `SP` list view.
 *
 * The caller joins the returned `fieldTag` into the shared `Min` background
 * list (never a second `setAsBackgroundMesh`) and removes `viewTag` after
 * `generate()`. Returns `null` when there are no samples.
 */
export function addPostViewField(
  gmsh: GmshApi,
  samples: readonly SizeFieldSample[],
  dimension = 3
): { viewTag: number; fieldTag: number } | null {
  if (samples.length === 0) return null;
  const spFallback = (): { viewTag: number; fieldTag: number } => {
    const data: number[] = [];
    for (const s of samples) data.push(s.point[0], s.point[1], s.point[2], s.size);
    const viewTag = gmsh.view.add("size-field") as number;
    gmsh.view.addListData(viewTag, "SP", samples.length, data);
    const fieldTag = gmsh.model.mesh.field.add("PostView") as number;
    try {
      gmsh.model.mesh.field.setNumber(fieldTag, "ViewTag", viewTag);
    } catch {
      gmsh.model.mesh.field.setNumber(fieldTag, "ViewIndex", gmsh.view.getIndex(viewTag));
    }
    return { viewTag, fieldTag };
  };

  // --- Coarse capture -------------------------------------------------------
  let elements: number[][] = [];
  let nodePos = new Map<number, number[]>();
  let coarseSize = 0;
  try {
    const num = (v: unknown): number => (typeof v === "number" ? v : (v as { value: number }).value);
    const bb = gmsh.model.getBoundingBox(-1, -1) as { xmin: unknown; ymin: unknown; zmin: unknown; xmax: unknown; ymax: unknown; zmax: unknown };
    const diag = Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin));
    // Coarse enough to be cheap, fine enough that SS interpolation tracks
    // the requested sizes: 1.5x the smallest request, clamped to
    // [diag/24, diag/8] so a tiny-request field on a huge model stays bounded.
    const minSample = Math.min(...samples.map((s) => s.size));
    coarseSize = diag > 0
      ? Math.min(Math.max(1.5 * minSample, diag / 24), diag / 8)
      : Math.max(...samples.map((s) => s.size));
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 1);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1);
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeMax", coarseSize);
    gmsh.model.mesh.generate(dimension >= 3 ? 3 : 2);
    const els = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
    const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    nodes.nodeTags.forEach((t, i) => nodePos.set(t, [nodes.coord[3 * i], nodes.coord[3 * i + 1], nodes.coord[3 * i + 2]]));
    const wantType = dimension >= 3 ? 4 : 2;
    const stride = dimension >= 3 ? 4 : 3;
    els.elementTypes.forEach((ty, k) => {
      if (ty !== wantType) return;
      const flat = els.nodeTags[k];
      for (let i = 0; i + stride <= flat.length; i += stride) elements.push(flat.slice(i, i + stride));
    });
    if (elements.length === 0) return spFallback();
    gmsh.model.mesh.clear();
  } catch {
    return spFallback();
  }

  const tags = [...new Set(elements.flat())];
  const sizes = nearestSampleSizes(samples, tags.map((t) => nodePos.get(t)!), Math.max(coarseSize, 1e-9));
  const sizeByTag = new Map(tags.map((t, i) => [t, sizes[i]]));
  const data: number[] = [];
  for (const el of elements) {
    const P = el.map((t) => nodePos.get(t)!);
    for (let a = 0; a < 3; a++) for (const p of P) data.push(p[a]);
    for (const p of el) data.push(sizeByTag.get(p)!);
  }
  const viewTag = gmsh.view.add("size-field") as number;
  gmsh.view.addListData(viewTag, dimension >= 3 ? "SS" : "ST", elements.length, data);
  const fieldTag = gmsh.model.mesh.field.add("PostView") as number;
  try {
    gmsh.model.mesh.field.setNumber(fieldTag, "ViewTag", viewTag);
  } catch {
    gmsh.model.mesh.field.setNumber(fieldTag, "ViewIndex", gmsh.view.getIndex(viewTag));
  }
  return { viewTag, fieldTag };
}

/**
 * One refinement region (roadmap "Refinement regions"): a geometry-free Gmsh
 * `Ball` / `Box` / `Cylinder` field with `VIn` = the requested size. Option names
 * verified live on gmsh-wasm 0.4.0 (`scripts/probe/examples/gmsh-refinement-regions.ts`):
 * `Ball` takes `XCenter`/`YCenter`/`ZCenter` + `Radius`, `Box` takes
 * `XMin`…`ZMax`, `Cylinder` takes the centre plus `XAxis`/`YAxis`/`ZAxis` (a
 * HALF-length axis vector) + `Radius`; `Ball`/`Box` accept `Thickness` (the
 * transition back to `VOut`), `Cylinder` rejects it ("Unknown option"). `VOut`
 * is left at Gmsh's own unbounded default so the region only ever lowers the
 * size inside the shared `Min`. Returns the new field's tag.
 */
export function addRegionField(gmsh: GmshApi, region: RefinementRegion): number {
  const F = gmsh.model.mesh.field;
  const tag = F.add(region.kind === "sphere" ? "Ball" : region.kind === "box" ? "Box" : "Cylinder") as number;
  F.setNumber(tag, "VIn", region.sizeIn);
  if (region.kind === "box") {
    F.setNumber(tag, "XMin", region.min[0]);
    F.setNumber(tag, "XMax", region.max[0]);
    F.setNumber(tag, "YMin", region.min[1]);
    F.setNumber(tag, "YMax", region.max[1]);
    F.setNumber(tag, "ZMin", region.min[2]);
    F.setNumber(tag, "ZMax", region.max[2]);
    F.setNumber(tag, "Thickness", region.thickness);
    return tag;
  }
  F.setNumber(tag, "XCenter", region.center[0]);
  F.setNumber(tag, "YCenter", region.center[1]);
  F.setNumber(tag, "ZCenter", region.center[2]);
  F.setNumber(tag, "Radius", region.radius);
  if (region.kind === "sphere") {
    F.setNumber(tag, "Thickness", region.thickness);
  } else {
    F.setNumber(tag, "XAxis", region.axis[0]);
    F.setNumber(tag, "YAxis", region.axis[1]);
    F.setNumber(tag, "ZAxis", region.axis[2]);
  }
  return tag;
}

/**
 * Combines every part's sizing field(s) into ONE background mesh field via
 * `Min` (Gmsh only supports a single active background field, so a second
 * `setAsBackgroundMesh` call would silently REPLACE, not add to, the first —
 * every field created by `addConstantField`/`addDistanceThresholdField` must
 * be composed here in one call). A no-op when `fieldTags` is empty (nothing
 * was sized), leaving Gmsh's own default `Mesh.MeshSizeMin`/`Max`-driven
 * sizing untouched.
 */
export function setBackgroundMin(gmsh: GmshApi, fieldTags: number[]): void {
  if (fieldTags.length === 0) return;
  const minTag = gmsh.model.mesh.field.add("Min");
  gmsh.model.mesh.field.setNumbers(minTag, "FieldsList", fieldTags);
  gmsh.model.mesh.field.setAsBackgroundMesh(minTag);
}
