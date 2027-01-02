import type { Vec3 } from "./editOps";
import type { Part } from "./protocol";
import { boundaryLayerPlan, regionOutsideBounds, type MeshStructured, type PeriodicPair, type RefinementRegion, type SizeFieldSample } from "./meshOptions";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { resetGmsh } from "./gmshService";
import { collectFaces, collectSolids, collectVertices, bboxCenter, bboxExtent } from "./occtOperations";
import { enumerateEdges } from "./edgeEnumeration";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "./brepGProp";
import { addBoundaryLayerField, addConstantField, addDistanceThresholdField, addGrowthField, addPostViewField, addRegionField, setBackgroundMin } from "./gmshSizingFields";
import { addFreeEntitiesToGmshModel, type FreeEntitySpec } from "./gmshEmbed";
import { lengthOf } from "./entityFacts";
import { balanceEdgeCounts } from "./structuredBalance";
import { analyzePassages } from "./passageAnalysisHost";
import type { PassageFinding } from "./passageAnalysis";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmshApi = any;

/** Fixed short MEMFS path — same 11-char STEP-path-length caveat as occtService.ts's
 * `exportBRep` applies here too; calls are sequential (never concurrent with
 * `loadBRep`/`exportBRep`'s own tmp files) so a fixed name is safe. */
const CORR_TMP_PATH = "/pm.step";

export interface PartGroupInfo {
  name: string;
  color: string;
}

/** Gmsh (dim,tag) -> owning part, one map per dimension — used by
 * `gmshService.ts`'s `buildIndices` to colour generated triangles by part. */
export interface PartGroupMaps {
  volumeTagToPart: Map<number, PartGroupInfo>;
  surfaceTagToPart: Map<number, PartGroupInfo>;
  curveTagToPart: Map<number, PartGroupInfo>;
  pointTagToPart: Map<number, PartGroupInfo>;
}

/**
 * Correlates each part's `face-N`/`edge-N`/`solid-N`/`point-N` ids to Gmsh
 * `(dim,tag)` entities already synchronized into `gmsh`'s in-memory model
 * (call this right after `gmsh.model.occ.importShapes(...)` +
 * `gmsh.model.occ.synchronize()` on the SAME `stepBytes`), creates one Gmsh
 * physical group per part per dimension it has resolved entities in, sets up
 * a per-part background sizing field for parts with `meshSize` and/or
 * `meshGrading` (see `gmshSizingFields.ts` for the field composition itself
 * — this function only resolves ids to tags and dispatches), and returns
 * tag -> part lookup maps.
 *
 * B-rep only — never call this for an STL-sourced `MeshGenerationInput`; Gmsh's
 * STL reclassification pipeline (`classifySurfaces`/`createGeometry`) produces
 * brand-new surface/volume tags with zero correlation to any original id.
 *
 * The correlation problem: `face-N`/`solid-N`/`edge-N`/`point-N` ids are
 * assigned by CAD-Preview's own OCCT (opencascade.js) walking `TopExp_Explorer`
 * order over the shape (`meshExtract.ts`/`occtOperations.ts`). Gmsh re-parses
 * the exported STEP bytes with its OWN, separate OCCT build baked into
 * gmsh-wasm — a different WASM module entirely, so no live shape object can be
 * shared and there is no guarantee its internal tags land in the same order
 * (`importShapes`'s `outDimTags` order is therefore NOT relied upon). Instead
 * this resolves the correspondence geometrically: each referenced OCCT
 * entity's bounding-box centre (the already-verified `bboxCenter` helper) is
 * matched against the nearest Gmsh entity of the same dimension (via
 * `gmsh.model.getBoundingBox`), within a tolerance relative to the whole
 * shape's bbox diagonal — accepted only if unambiguous (see `matchNearest`).
 * Unresolved/ambiguous entities are silently skipped, same graceful-
 * degradation convention as every other unresolved-id path in this codebase.
 *
 * The one exception to "silently skipped" is a Part's `point-N`/`edge-N` that
 * did not correlate because it is FREE wireframe geometry (an `addPoint` /
 * `addLine` / `addPolyline` op): Gmsh's OCC importer drops those from the
 * exported STEP, so there is nothing to match. They are instead created in
 * Gmsh's model directly via `gmshEmbed.ts`, which is what makes the mesher
 * put a node exactly on them. A curved free edge cannot be represented that
 * way and pushes a message onto `warnings` (an optional collector, the same
 * pattern `applyEditsBRep`'s `outcomes`/`opBuckets` use) rather than being
 * approximated.
 */
export async function applyPartsToGmshModel(
  extensionPath: string,
  gmsh: GmshApi,
  stepBytes: Uint8Array,
  parts: Part[],
  warnings?: string[],
  periodic: PeriodicPair[] = [],
  dimension: 1 | 2 | 3 = 3,
  sizeField: readonly SizeFieldSample[] = [],
  refinementRegions: readonly RefinementRegion[] = [],
  growth?: { rate: number; h0: number; cap: number } | null,
  narrowRegionCells?: number | null,
  /** The mesh size of everything without its own, for structured Parts that follow it. */
  meshSize = 0
): Promise<{ maps: PartGroupMaps | null; viewTag: number | null }> {
  if (parts.length === 0 && sizeField.length === 0 && refinementRegions.length === 0 && !growth && !narrowRegionCells) {
    if (periodic.length > 0) warnings?.push("Periodic pairs ignored: they are declared between Parts and the model has none.");
    return { maps: null, viewTag: null };
  }

  const oc = await getOcct(extensionPath);
  oc.FS.writeFile(CORR_TMP_PATH, stepBytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const shape = readShape(oc, CORR_TMP_PATH, "step", cleanup);

    const faces = collectFaces(oc, shape, cleanup);
    // `enumerateEdges` rather than `collectEdges` (its `.map(e => e.edge)`),
    // so each edge arrives as the shared enumerator's `{edge, positions}`
    // entry. The positions are NOT used for the free-line endpoints below (they
    // are float32 — see `straightLineEndpoints`); the entry is taken for the
    // already-`TopoDS.Edge_1`-cast handle, which is what
    // `BRepAdaptor_Curve_2` needs.
    const enumerated = enumerateEdges(oc, shape, cleanup);
    const edges = enumerated.map((e) => e.edge);
    const solidEntries = collectSolids(oc, shape, cleanup);
    const solids = solidEntries.map((s) => s.solid);
    const vertices = collectVertices(oc, shape, cleanup);

    const tol = Math.max(bboxDiagonal(oc, shape, cleanup) * 1e-3, 1e-6);
    const gmshCandidates = collectGmshCandidates(gmsh);

    // Narrow-region sizing: measure annular / facing-plane passages on the same
    // STEP bytes (the ids come from the same collectFaces enumeration below), then
    // add a Constant size field of width / cells on both faces of each passage.
    let passageFindings: PassageFinding[] = [];
    if (narrowRegionCells) {
      try {
        const report = await analyzePassages(extensionPath, stepBytes, "step", [], { targetCells: narrowRegionCells });
        passageFindings = report.findings;
        if (passageFindings.length === 0) {
          warnings?.push(`narrowRegionCells: no annular or facing-plane passages were found (${report.facesAnalyzed} faces analysed) — no local sizing added.`);
        }
      } catch (err) {
        warnings?.push(`narrowRegionCells: passage analysis failed (${(err as Error)?.message ?? String(err)}) — no local sizing added.`);
      }
    }

    const neededFaceIdx = new Set<number>();
    const neededEdgeIdx = new Set<number>();
    const neededSolidIdx = new Set<number>();
    const neededPointIdx = new Set<number>();
    for (const p of parts) {
      for (const id of p.surfaces) addIndex(neededFaceIdx, faceIndex(id));
      for (const id of p.lines) addIndex(neededEdgeIdx, edgeIndex(id));
      for (const id of p.volumes) addIndex(neededSolidIdx, solidIndex(id));
      for (const id of p.points) addIndex(neededPointIdx, pointIndex(id));
    }
    for (const f of passageFindings) {
      addIndex(neededFaceIdx, faceIndex(f.faceA));
      addIndex(neededFaceIdx, faceIndex(f.faceB));
    }

    const faceIdToTag = new Map<string, number>();
    for (const i of neededFaceIdx) {
      const f = faces[i];
      if (!f) continue; // e.g. a stale id from before an edit-op reordered faces
      const tag = matchNearest(bboxCenter(oc, f, cleanup), gmshCandidates.get(2) ?? [], tol);
      if (tag !== null) faceIdToTag.set(`face-${i}`, tag);
    }
    const edgeIdToTag = new Map<string, number>();
    for (const i of neededEdgeIdx) {
      const e = edges[i];
      if (!e) continue;
      const tag = matchNearest(bboxCenter(oc, e, cleanup), gmshCandidates.get(1) ?? [], tol);
      if (tag !== null) edgeIdToTag.set(`edge-${i}`, tag);
    }
    const solidIdToTag = new Map<string, number>();
    for (const i of neededSolidIdx) {
      const s = solids[i];
      if (!s) continue; // e.g. the synthetic trailing "Sketches" pseudo-solid id
      const tag = matchNearest(bboxCenter(oc, s, cleanup), gmshCandidates.get(3) ?? [], tol);
      if (tag !== null) solidIdToTag.set(`solid-${i}`, tag);
    }
    const matchByMass = massMatcher(oc, gmsh, tol, cleanup);
    for (const i of neededFaceIdx) {
      if (faceIdToTag.has(`face-${i}`) || !faces[i]) continue;
      const tag = matchByMass(2, faces[i]);
      if (tag !== null) faceIdToTag.set(`face-${i}`, tag);
    }
    for (const i of neededSolidIdx) {
      if (solidIdToTag.has(`solid-${i}`) || !solids[i]) continue;
      const tag = matchByMass(3, solids[i]);
      if (tag !== null) solidIdToTag.set(`solid-${i}`, tag);
      else warnings?.push(`solid-${i} could not be matched to a meshed volume; the Parts that name it miss it.`);
    }

    const pointIdToTag = new Map<string, number>();
    for (const i of neededPointIdx) {
      const v = vertices[i];
      if (!v) continue;
      const pnt = oc.BRep_Tool.Pnt(v);
      const center: Vec3 = [pnt.X(), pnt.Y(), pnt.Z()];
      pnt.delete();
      const tag = matchNearest(center, gmshCandidates.get(0) ?? [], tol);
      if (tag !== null) pointIdToTag.set(`point-${i}`, tag);
    }

    // ---- Free entities (roadmap "Embedded points and curves").
    // A Part's `point-N`/`edge-N` that DID correlate above is real model
    // geometry and is left completely alone — that is what keeps a Part on an
    // existing vertex or edge unchanged. The ones that did NOT correlate are
    // free wireframe geometry from the `addPoint` / `addLine` / `addPolyline`
    // ops, which Gmsh's OCC importer drops from the exported STEP (measured —
    // see `gmshEmbed.ts`). Create those in the Gmsh model directly so the
    // mesher puts a node exactly on each: a load or sensor location then lands
    // on a real node instead of somewhere inside an element.
    const freeSpecs: FreeEntitySpec[] = [];
    for (const i of neededPointIdx) {
      const id = `point-${i}`;
      if (pointIdToTag.has(id)) continue;
      const v = vertices[i];
      if (!v) continue;
      const pnt = oc.BRep_Tool.Pnt(v);
      freeSpecs.push({ id, kind: "point", at: [pnt.X(), pnt.Y(), pnt.Z()] });
      pnt.delete();
    }
    for (const i of neededEdgeIdx) {
      const id = `edge-${i}`;
      if (edgeIdToTag.has(id)) continue;
      const e = enumerated[i];
      if (!e) continue;
      // Straight free edges only. `occ.addLine` takes two endpoints, so an arc
      // or spline would have to be approximated by its endpoint chord — a
      // silently wrong mesh. `addLine` and each `addPolyline` segment are
      // straight; curves are reported rather than approximated.
      const ends = straightLineEndpoints(oc, e.edge, cleanup);
      if (ends === null) {
        warnings?.push(
          `${id} is a curved free edge — only straight lines are forced onto the mesh. Rebuild it from straight segments (addLine / addPolyline), or place points along it instead.`
        );
        continue;
      }
      freeSpecs.push({ id, kind: "line", from: ends[0], to: ends[1] });
    }
    // Validation (roadmap 4.14 admission): a free point/line endpoint that
    // lies outside every solid's bounding box embeds in air — Gmsh happily
    // meshes an isolated node there, which is almost never what a load or
    // sensor Part meant. Bounding-box containment is the cheap check (a
    // concave solid can false-negative a point in a notch, never a false
    // positive outside the box). Skipped when the model has no solids
    // (planar/sketch models embed onto faces legitimately).
    if (solids.length > 0 && freeSpecs.length > 0) {
      const boxes = solids.map((s) => bboxExtent(oc, s, cleanup));
      const insideAny = (p: Vec3): boolean =>
        boxes.some((b) => p[0] >= b.min[0] && p[0] <= b.max[0] && p[1] >= b.min[1] && p[1] <= b.max[1] && p[2] >= b.min[2] && p[2] <= b.max[2]);
      for (const spec of freeSpecs) {
        if (spec.kind === "point") {
          if (!insideAny(spec.at)) {
            warnings?.push(`${spec.id} lies outside every solid's bounding box — it will mesh as an isolated node in air; check the embedded point's location.`);
          }
        } else if (!insideAny(spec.from) || !insideAny(spec.to)) {
          warnings?.push(`${spec.id} has an endpoint outside every solid's bounding box — the embedded line reaches into air; check its location.`);
        }
      }
    }
    const { tags: freeTags } = addFreeEntitiesToGmshModel(gmsh, freeSpecs);
    for (const [id, tag] of freeTags) {
      if (id.startsWith("point-")) pointIdToTag.set(id, tag);
      else edgeIdToTag.set(id, tag);
    }

    // ---- Structured edge-count balancing (roadmap "Consistent edge counts
    // across structured Parts"). Requests keyed by edge bounding-box key (the
    // identity two solids' coincident edges share); equalities from opposite
    // edges of every quad face of a structured part. The balanced count per
    // Gmsh curve tag overrides the flat per-part divisions below.
    const balancedCurveCounts = new Map<number, number>();
    {
      const structuredParts = parts.filter((p) => p.meshStructured != null);
      if (structuredParts.length > 0) {
        const keyOfEdge = (e: unknown): string => {
          const bb = bboxExtent(oc, e, cleanup);
          const r = (v: number): string => { const s = v.toFixed(6); return s === "-0.000000" ? "0.000000" : s; };
          return `${r(bb.min[0])},${r(bb.min[1])},${r(bb.min[2])}|${r(bb.max[0])},${r(bb.max[1])},${r(bb.max[2])}`;
        };
        const keyToEdgeIds = new Map<string, string[]>();
        enumerated.forEach((en, i) => {
          const k = keyOfEdge(en.edge);
          const arr = keyToEdgeIds.get(k);
          if (arr) arr.push(`edge-${i}`);
          else keyToEdgeIds.set(k, [`edge-${i}`]);
        });
        const requests = new Map<string, number[]>(), sized = new Map<string, number[]>(), lengths = new Map<string, number>();
        const equalities: Array<[string, string]> = [];
        const addRequest = (part: Part, k: string, edge: unknown): void => {
          const { divisions, bySize } = part.meshStructured!, size = part.meshSize ?? meshSize;
          if (!lengths.has(k)) lengths.set(k, lengthOf(oc, edge, cleanup));
          const [into, count] = bySize && size > 0 ? [sized, Math.max(divisions, Math.round(lengths.get(k)! / size) + 1)] as const : [requests, divisions] as const;
          into.set(k, [...(into.get(k) ?? []), count]);
        };
        const faceKeys = (part: Part, face: unknown): string[] => {
          const wireExp = new oc.TopExp_Explorer_2(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_WIRE);
          cleanup.push(wireExp);
          if (!wireExp.More()) return [];
          const wire = wireExp.Current();
          cleanup.push(wire);
          const edgeExp = new oc.TopExp_Explorer_2(wire, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_EDGE);
          cleanup.push(edgeExp);
          const keys: string[] = [];
          while (edgeExp.More()) {
            const e = edgeExp.Current();
            cleanup.push(e);
            keys.push(keyOfEdge(e));
            addRequest(part, keys[keys.length - 1], e);
            edgeExp.Next();
          }
          return keys;
        };
        for (const part of structuredParts) {
          const partFaces: unknown[] = [];
          for (const id of part.surfaces) {
            const idx = Number(/^face-(\d+)$/.exec(id)?.[1]);
            if (faces[idx]) partFaces.push(faces[idx]);
          }
          for (const id of part.volumes) {
            const idx = Number(/^solid-(\d+)$/.exec(id)?.[1]);
            const solid = solids[idx];
            if (solid) partFaces.push(...collectFaces(oc, solid, cleanup));
          }
          for (const f of partFaces) {
            const keys = faceKeys(part, f);
            if (keys.length === 4) {
              equalities.push([keys[0], keys[2]]);
              equalities.push([keys[1], keys[3]]);
            }
          }
          for (const id of part.lines) {
            const idx = Number(/^edge-(\d+)$/.exec(id)?.[1]);
            const en = enumerated[idx];
            if (en) addRequest(part, keyOfEdge(en.edge), en.edge);
          }
        }
        const outcome = balanceEdgeCounts({ requests, sized, equalities });
        if (!outcome.ok) {
          const named = outcome.edges.flatMap((k) => keyToEdgeIds.get(k) ?? [k]).join(", ");
          throw new Error(`Structured edge counts cannot be balanced: ${outcome.reason} — edges: ${named}.`);
        }
        // Map each balanced key to Gmsh curve tags by centre tolerance (all
        // coincident candidates, not just nearest — `matchNearest` would
        // refuse the shared edges of two touching solids as ambiguous, and
        // `edgeIdToTag` only covers edges a Part lists explicitly).
        {
          const curveCands = gmshCandidates.get(1) ?? [];
          for (const en of enumerated) {
            const k = keyOfEdge(en.edge);
            const count = outcome.counts.get(k);
            if (count === undefined) continue;
            const centre = bboxCenter(oc, en.edge, cleanup);
            for (const cand of curveCands) {
              if (distance(centre, cand.center) < tol) balancedCurveCounts.set(cand.tag, count);
            }
          }
        }
        for (const ch of outcome.changed) {
          const named = (keyToEdgeIds.get(ch.edge) ?? [ch.edge]).join(", ");
          warnings?.push(
            `Structured edge count balanced: ${named} requested ${[...new Set(ch.from)].join("/")} → ${ch.to} (mapped-face/shared-edge consistency).`
          );
        }
      }
    }

    const maps: PartGroupMaps = {
      volumeTagToPart: new Map(),
      surfaceTagToPart: new Map(),
      curveTagToPart: new Map(),
      pointTagToPart: new Map(),
    };
    const sizeFieldTags: number[] = [];
    const surfTagsByPart = new Map<string, number[]>();

    for (const part of parts) {
      const info: PartGroupInfo = { name: part.name, color: part.color };
      const volTags = resolveTags(part.volumes, solidIdToTag);
      const surfTags = resolveTags(part.surfaces, faceIdToTag);
      const curveTags = resolveTags(part.lines, edgeIdToTag);
      const pointTags = resolveTags(part.points, pointIdToTag);
      surfTagsByPart.set(part.name, surfTags);

      // Gmsh's own default sentinel for "auto-assign a new physical tag" is -1
      // (the JS binding's `tag?: number` mirrors the Python API's `tag=-1`).
      if (volTags.length > 0) {
        gmsh.model.addPhysicalGroup(3, volTags, -1, part.name);
        for (const t of volTags) maps.volumeTagToPart.set(t, info);
      }
      if (surfTags.length > 0) {
        gmsh.model.addPhysicalGroup(2, surfTags, -1, part.name);
        for (const t of surfTags) maps.surfaceTagToPart.set(t, info);
      }
      if (curveTags.length > 0) {
        gmsh.model.addPhysicalGroup(1, curveTags, -1, part.name);
        for (const t of curveTags) maps.curveTagToPart.set(t, info);
      }
      if (pointTags.length > 0) {
        gmsh.model.addPhysicalGroup(0, pointTags, -1, part.name);
        for (const t of pointTags) maps.pointTagToPart.set(t, info);
      }

      const resolvedTags = { volTags, surfTags, curveTags, pointTags };
      const unresolvedVolumes = part.volumes.filter((id) => !solidIdToTag.has(id));
      if (unresolvedVolumes.length > 0) {
        warnings?.push(
          `Part "${part.name}": could not resolve volume ${unresolvedVolumes.join(", ")} in the mesher geometry (omitted from mesh groups).`
        );
      }
      const resolvedCount = volTags.length + surfTags.length + curveTags.length + pointTags.length;
      if (resolvedCount === 0) continue;

      if (part.meshSize != null) {
        const fieldTag = addConstantField(gmsh, resolvedTags, part.meshSize);
        if (fieldTag !== null) sizeFieldTags.push(fieldTag);
      }
      if (part.meshGrading != null) {
        const fieldTag = addDistanceThresholdField(gmsh, resolvedTags, part.meshGrading);
        if (fieldTag !== null) sizeFieldTags.push(fieldTag);
      }
      if (part.meshStructured != null) {
        applyTransfiniteForPart(gmsh, part.name, resolvedTags, part.meshStructured, balancedCurveCounts);
      }
      if (part.meshBoundaryLayer != null) {
        // Boundary layers are a 2-D Gmsh field and are NOT composed into the `Min`
        // background (see `addBoundaryLayerField`).
        if (dimension !== 2) {
          warnings?.push(`Part "${part.name}": the boundary layer was ignored — boundary layers apply to and are measured on 2-D meshes only (this is a ${dimension}-D generate).`);
        } else if (curveTags.length === 0) {
          warnings?.push(`Part "${part.name}": the boundary layer was ignored — none of its edges resolved (it needs edge-N ids on the wall).`);
        } else {
          addBoundaryLayerField(gmsh, curveTags, part.meshBoundaryLayer);
          const plan = boundaryLayerPlan(part.meshBoundaryLayer);
          if (plan.layers > 40) {
            warnings?.push(`Part "${part.name}": the boundary layer stacks ${plan.layers} rows (wall ${part.meshBoundaryLayer.wallSize}, ratio ${part.meshBoundaryLayer.growthRatio}, thickness ${part.meshBoundaryLayer.thickness}) — consider a larger ratio or a thinner stack.`);
          }
        }
      }
    }

    if (passageFindings.length > 0) {
      let appliedCount = 0;
      const passageFaceTag = (id: string): number | null => {
        const known = faceIdToTag.get(id);
        if (known !== undefined) return known;
        const idx = faceIndex(id);
        if (idx === null || !faces[idx]) return null;
        const ext = bboxExtent(oc, faces[idx], cleanup);
        const center: Vec3 = [(ext.min[0] + ext.max[0]) / 2, (ext.min[1] + ext.max[1]) / 2, (ext.min[2] + ext.max[2]) / 2];
        const size: Vec3 = [ext.max[0] - ext.min[0], ext.max[1] - ext.min[1], ext.max[2] - ext.min[2]];
        return matchNearestBBox(center, size, gmshCandidates.get(2) ?? [], tol);
      };
      for (const f of passageFindings) {
        const ta = passageFaceTag(f.faceA);
        const tb = passageFaceTag(f.faceB);
        const surfTags = [...new Set([ta, tb].filter((t): t is number => t !== null))];
        if (surfTags.length === 0) {
          warnings?.push(`narrowRegionCells: passage ${f.faceA}/${f.faceB} (width ${f.width.toPrecision(3)}) could not be correlated to Gmsh faces — no sizing added for it.`);
          continue;
        }
        const fieldTag = addConstantField(gmsh, { volTags: [], surfTags, curveTags: [], pointTags: [] }, f.suggestedSize);
        if (fieldTag !== null) {
          sizeFieldTags.push(fieldTag);
          appliedCount++;
        }
      }
      if (appliedCount > 0) {
        warnings?.push(`narrowRegionCells: sized ${appliedCount} passage(s) to ${narrowRegionCells} element(s) across (${passageFindings.map((f) => `${f.kind} ${f.faceA}/${f.faceB} = ${f.width.toPrecision(3)} → ${f.suggestedSize.toPrecision(3)}`).join("; ")}).`);
      }
    }

    let viewTag: number | null = null;
    if (sizeField.length > 0) {
      const created = addPostViewField(gmsh, sizeField, dimension);
      if (created !== null) {
        viewTag = created.viewTag;
        sizeFieldTags.push(created.fieldTag);
      }
    }

    if (refinementRegions.length > 0) {
      // The Gmsh model is in the same unit as the (already unit-scaled) regions.
      const bb = gmsh.model.getBoundingBox(-1, -1) as Record<string, number>;
      const lo: [number, number, number] = [bb.xmin, bb.ymin, bb.zmin];
      const hi: [number, number, number] = [bb.xmax, bb.ymax, bb.zmax];
      refinementRegions.forEach((region, i) => {
        if (regionOutsideBounds(region, lo, hi)) {
          warnings?.push(`Refinement region ${region.name ? `"${region.name}"` : `#${i + 1}`} (${region.kind}) lies wholly outside the model and has no effect.`);
          return;
        }
        sizeFieldTags.push(addRegionField(gmsh, region));
      });
    }

    if (growth) {
      if (dimension !== 3) {
        warnings?.push(`growthRate was ignored — the growth field sizes the volume by distance from the walls, so it needs a 3-D generate (this is a ${dimension}-D generate).`);
      } else {
        const dt = (gmsh.model.getEntities(2).dimTags as number[]) ?? [];
        const allSurfTags: number[] = [];
        for (let i = 0; i + 1 < dt.length; i += 2) allSurfTags.push(Math.abs(dt[i + 1]));
        const growthTag = addGrowthField(gmsh, allSurfTags, growth.h0, growth.rate, growth.cap);
        if (growthTag !== null) sizeFieldTags.push(growthTag);
      }
    }

    setBackgroundMin(gmsh, sizeFieldTags);
    applyPeriodicPairs(gmsh, periodic, surfTagsByPart, warnings);

    return { maps, viewTag };
  } catch (err) {
    // This function touches both kernels (OCCT via `oc`, Gmsh via `gmsh.model.*`
    // above), so a WASM abort here could equally be either's fault with no
    // cheap way to attribute it — reset both conservatively. `wrapOcctFault`
    // only ever produces this specific message on a genuine detected abort
    // (see its doc comment); anything else passes through unchanged.
    const wrapped = wrapOcctFault(err);
    if (wrapped.message.startsWith("OCCT crashed")) resetGmsh();
    throw wrapped;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* ignore */
      }
    }
    try {
      oc.FS.unlink(CORR_TMP_PATH);
    } catch {
      /* ignore */
    }
  }
}

/**
 * The two endpoints of a STRAIGHT edge, as exact doubles, or `null` for a
 * curved one.
 *
 * **The endpoints must NOT be read off `enumerateEdges`' `positions`.** For a
 * straight edge that polyline IS its two endpoints — but `discretizeEdge`
 * returns a `Float32Array` (it feeds the render/wire-format path), so the
 * values are float32-quantized: measured against a line from (-0.9,-1.1,2.5),
 * the polyline's start was **3.37e-8** away from the true coordinate. That is
 * small enough to look harmless and is not: it is the difference between a
 * load node landing on the line and landing 2.4e-8 beside it, and it is
 * exactly why a curve built from the polyline produced NO node within 1e-9 of
 * the requested segment while a curve built from the true coordinates
 * produced them. Reading the curve's own parameter bounds instead gives a
 * start error of **0** and an end error of 3.8e-13 — i.e. the real double.
 *
 * The curve type is compared SYMBOLICALLY against the enum, never by a
 * hardcoded ordinal — the same convention `entityFacts.ts`'s `measureExact`
 * radius check uses, and for the same reason.
 *
 * Call shapes verified against the live WASM: `new BRepAdaptor_Curve_2(edge)`
 * takes the edge directly (`enumerateEdges` already returns `TopoDS.Edge_1`
 * casts); `FirstParameter()`/`LastParameter()` return doubles; and `Value(t)`
 * takes **exactly one** argument and returns a fresh `gp_Pnt` handle, which
 * this codebase's OCCT memory discipline requires us to `.delete()`. The
 * natural two-argument `Value(t, outPnt)` form is **not** bound ("expected 1
 * args").
 */
function straightLineEndpoints(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oc: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  edge: any,
  cleanup: Array<{ delete(): void }>
): [Vec3, Vec3] | null {
  const curve = new oc.BRepAdaptor_Curve_2(edge);
  cleanup.push(curve);
  if (curve.GetType().value !== oc.GeomAbs_CurveType.GeomAbs_Line.value) return null;
  const a = curve.Value(curve.FirstParameter());
  const b = curve.Value(curve.LastParameter());
  cleanup.push(a, b);
  return [
    [a.X(), a.Y(), a.Z()],
    [b.X(), b.Y(), b.Z()],
  ];
}

function resolveTags(ids: string[], map: Map<string, number>): number[] {
  const tags: number[] = [];
  for (const id of ids) {
    const t = map.get(id);
    if (t !== undefined) tags.push(t);
  }
  return tags;
}

/** Boundary entity tags of one dimension lower, unsigned. Not `combined`,
 * which would leave out the faces that two of the entities share. */
function boundaryTags(gmsh: GmshApi, dim: 3 | 2, tags: number[], wantDim: 2 | 1): number[] {
  if (tags.length === 0) return [];
  const flat: number[] = [];
  for (const t of tags) flat.push(dim, t);
  const boundary = gmsh.model.getBoundary(flat, false, false, false) as { outDimTags: number[] };
  const out: number[] = [];
  for (let i = 0; i < boundary.outDimTags.length; i += 2) {
    if (boundary.outDimTags[i] === wantDim) out.push(Math.abs(boundary.outDimTags[i + 1]));
  }
  return [...new Set(out)];
}

/**
 * Structured (transfinite) meshing for one part (roadmap "Structured meshing per Part", probed live):
 * every meshed edge of the part's entities gets exactly `divisions` nodes,
 * so a regular region meshes as an exact mapped grid (`(n-1)^3` hexes on a
 * box at `divisions: n`, zero tets — verified, coexisting with unstructured
 * neighbours through pyramid transitions). Volumes pull in their boundary
 * surfaces and those surfaces' bounding curves (a transfinite volume needs
 * all three levels constrained); explicit surface/curve tags join the same
 * sets. A kernel rejection throws naming the part (fail-fast: Gmsh offers no
 * rollback, and a half-constrained model is worse than none) — never a
 * silent unstructured fallback.
 */
function applyTransfiniteForPart(
  gmsh: GmshApi,
  partName: string,
  tags: { volTags: number[]; surfTags: number[]; curveTags: number[] },
  structured: MeshStructured,
  /** Balanced per-curve-tag counts (roadmap "Consistent edge counts") —
   * overrides `divisions` curve by curve when present. */
  edgeCounts?: ReadonlyMap<number, number>
): void {
  const { divisions, grading } = structured;
  const surfaces = new Set<number>(tags.surfTags);
  for (const s of boundaryTags(gmsh, 3, tags.volTags, 2)) surfaces.add(s);
  const curves = new Set<number>(tags.curveTags);
  for (const s of surfaces) {
    for (const c of boundaryTags(gmsh, 2, [s], 1)) curves.add(c);
  }
  try {
    for (const c of curves) {
      const n = edgeCounts?.get(c) ?? divisions;
      if (grading !== undefined) gmsh.model.mesh.setTransfiniteCurve(c, n, "Progression", grading);
      else gmsh.model.mesh.setTransfiniteCurve(c, n);
    }
    for (const s of surfaces) {
      gmsh.model.mesh.setTransfiniteSurface(s);
      gmsh.model.mesh.setRecombine(2, s);
    }
    for (const v of tags.volTags) {
      gmsh.model.mesh.setTransfiniteVolume(v);
      gmsh.model.mesh.setRecombine(3, v);
    }
  } catch (err) {
    throw new Error(
      `Part "${partName}": transfinite constraints rejected at divisions ${divisions} (${(err as Error)?.message ?? String(err)}) — clear its structured divisions or pick a regular region.`
    );
  }
}

function addIndex(set: Set<number>, i: number | null): void {
  if (i !== null) set.add(i);
}

/** Every Gmsh entity's bbox-centre, cached per dimension, computed once. */
function collectGmshCandidates(gmsh: GmshApi): Map<number, Array<{ tag: number; center: Vec3; size: Vec3 }>> {
  const byDim = new Map<number, Array<{ tag: number; center: Vec3; size: Vec3 }>>();
  for (const dim of [0, 1, 2, 3]) {
    const dimTags = (gmsh.model.getEntities(dim).dimTags as number[]) ?? [];
    const list: Array<{ tag: number; center: Vec3; size: Vec3 }> = [];
    for (let i = 0; i < dimTags.length; i += 2) {
      const tag = dimTags[i + 1];
      const bb = gmsh.model.getBoundingBox(dim, tag) as {
        xmin: number;
        ymin: number;
        zmin: number;
        xmax: number;
        ymax: number;
        zmax: number;
      };
      list.push({
        tag,
        center: [(bb.xmin + bb.xmax) / 2, (bb.ymin + bb.ymax) / 2, (bb.zmin + bb.zmax) / 2],
        size: [bb.xmax - bb.xmin, bb.ymax - bb.ymin, bb.zmax - bb.zmin],
      });
    }
    byDim.set(dim, list);
  }
  return byDim;
}

/** Face matcher for passage sizing: concentric cylindrical faces share a bbox
 * centre, so compare the bbox extent too (the two radii differ) and pick the
 * nearest unambiguous match. */
function matchNearestBBox(
  center: Vec3,
  size: Vec3,
  candidates: Array<{ tag: number; center: Vec3; size: Vec3 }>,
  tol: number
): number | null {
  let bestTag: number | null = null;
  let bestDist = Infinity;
  let secondDist = Infinity;
  for (const c of candidates) {
    const dc = Math.hypot(center[0] - c.center[0], center[1] - c.center[1], center[2] - c.center[2]);
    if (dc >= tol) continue;
    const ds = Math.hypot(size[0] - c.size[0], size[1] - c.size[1], size[2] - c.size[2]);
    const dist = Math.hypot(dc, ds);
    if (dist < bestDist) {
      secondDist = bestDist;
      bestDist = dist;
      bestTag = c.tag;
    } else if (dist < secondDist) {
      secondDist = dist;
    }
  }
  if (bestTag === null) return null;
  if (secondDist < Infinity && bestDist >= 0.5 * secondDist) return null;
  return bestTag;
}

/**
 * Matches what bounding boxes leave open, by centre of mass and size. A box is
 * not always the entity's own: after a non-uniform scale the faces are
 * splines, and a solid cut from one reports the box of the whole uncut shape,
 * so both halves look alike. A pin and the plate around it share a centre too.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function massMatcher(oc: any, gmsh: GmshApi, tol: number, cleanup: Array<{ delete(): void }>): (dim: 1 | 2 | 3, shape: unknown) => number | null {
  const byDim = new Map<number, Array<{ tag: number; center: Vec3; size: Vec3 }>>();
  return (dim, shape) => {
    let candidates = byDim.get(dim);
    if (!candidates) {
      const dimTags = (gmsh.model.getEntities(dim).dimTags as number[]) ?? [];
      candidates = dimTags.filter((_, i) => i % 2 === 1).map((tag) => {
        const c = gmsh.model.occ.getCenterOfMass(dim, tag) as { x: number; y: number; z: number };
        const m = (gmsh.model.occ.getMass(dim, tag) as { mass: number }).mass;
        return { tag, center: [c.x, c.y, c.z] as Vec3, size: [Math.abs(m) ** (1 / dim), 0, 0] as Vec3 };
      });
      byDim.set(dim, candidates);
    }
    const props = new oc.GProp_GProps_1();
    cleanup.push(props);
    if (dim === 3) volumePropertiesAdaptive(oc, shape, props);
    else if (dim === 2) surfacePropertiesAdaptive(oc, shape, props);
    else oc.BRepGProp.LinearProperties(shape, props, false, false);
    const c = props.CentreOfMass();
    cleanup.push(c);
    return matchNearestBBox([c.X(), c.Y(), c.Z()], [Math.abs(props.Mass()) ** (1 / dim), 0, 0], candidates, tol);
  };
}

/** The Gmsh volume of each given solid, or null where the two cannot be told apart. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function matchVolumes(oc: any, gmsh: GmshApi, solids: readonly unknown[], tol: number, cleanup: Array<{ delete(): void }>): Array<number | null> {
  const boxes = collectGmshCandidates(gmsh).get(3) ?? [];
  const matchByMass = massMatcher(oc, gmsh, tol, cleanup);
  return solids.map((s) => matchNearest(bboxCenter(oc, s, cleanup), boxes, tol) ?? matchByMass(3, s));
}

/**
 * Nearest-centre match within `tol`, accepted only if unambiguous: either a
 * single candidate is within tolerance, or the best match is meaningfully
 * closer than the runner-up (< half its distance). Returns `null` (silent
 * skip, no match) otherwise.
 */
function matchNearest(center: Vec3, candidates: Array<{ tag: number; center: Vec3 }>, tol: number): number | null {
  let bestTag: number | null = null;
  let bestDist = Infinity;
  let secondDist = Infinity;
  for (const c of candidates) {
    const dist = distance(center, c.center);
    if (dist < bestDist) {
      secondDist = bestDist;
      bestDist = dist;
      bestTag = c.tag;
    } else if (dist < secondDist) {
      secondDist = dist;
    }
  }
  if (bestTag === null || bestDist >= tol) return null;
  if (secondDist < Infinity && bestDist >= 0.5 * secondDist) return null; // ambiguous
  return bestTag;
}

function distance(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** The bounding-box diagonal length of a shape (via `Bnd_Box` corners) —
 * sibling of `occtOperations.ts`'s `bboxCenter`, same underlying box. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bboxDiagonal(oc: any, shape: any, cleanup: Array<{ delete(): void }>): number {
  const box = new oc.Bnd_Box_1();
  cleanup.push(box);
  oc.BRepBndLib.Add(shape, box, false);
  const mn = box.CornerMin();
  cleanup.push(mn);
  const mx = box.CornerMax();
  cleanup.push(mx);
  const dx = mx.X() - mn.X();
  const dy = mx.Y() - mn.Y();
  const dz = mx.Z() - mn.Z();
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function faceIndex(id: string): number | null {
  const m = /^face-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}
function edgeIndex(id: string): number | null {
  const m = /^edge-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}
function solidIndex(id: string): number | null {
  const m = /^solid-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}
function pointIndex(id: string): number | null {
  const m = /^point-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}

/**
 * `gmsh.model.mesh.setPeriodic` for each declared pair. Gmsh's affine maps the
 * MASTER onto the SLAVE, so the user's `translation` (master − slave) is
 * negated. A pair that does not resolve to exactly one surface per Part is
 * skipped with a warning (never guessed); a Gmsh refusal (surfaces that are
 * not translates of each other) throws, since the requested mesh would not
 * be the one produced.
 */
export function applyPeriodicPairs(
  gmsh: GmshApi,
  pairs: readonly PeriodicPair[],
  surfTagsByPart: ReadonlyMap<string, number[]>,
  warnings?: string[]
): void {
  for (const pair of pairs) {
    const slave = surfTagsByPart.get(pair.slave) ?? [];
    const master = surfTagsByPart.get(pair.master) ?? [];
    if (slave.length !== 1 || master.length !== 1) {
      warnings?.push(
        `Periodic pair ${pair.slave} → ${pair.master} skipped: each Part must resolve to exactly one surface ` +
          `(found ${slave.length} and ${master.length}).`
      );
      continue;
    }
    const [dx, dy, dz] = pair.translation;
    try {
      gmsh.model.mesh.setPeriodic(2, slave, master, [1, 0, 0, -dx, 0, 1, 0, -dy, 0, 0, 1, -dz, 0, 0, 0, 1]);
    } catch (err) {
      throw new Error(`Periodic pair ${pair.slave} → ${pair.master} failed: ${(err as Error).message}`);
    }
  }
}
