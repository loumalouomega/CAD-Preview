/**
 * OCCT-touching half of SVG silhouette export (roadmap item, closed) — turns
 * any supported source into a 2D outline drawing, via the pure
 * `silhouetteEdges.ts` + `svgSilhouette.ts` pair.
 *
 * **`HLRAppli_ReflectLines` was probed against the live WASM and deliberately
 * NOT used** — the roadmap listed it as the one surviving door to a kernel-
 * computed outline (every `HLRBRep_*` class is red in this build), and it does
 * genuinely work: the unsuffixed constructor takes a `TopoDS_Shape`, and
 * `SetAxes`/`Perform`/`GetResult` are all bound and functional (249 ms on
 * `examples/STP/bull.stp`, returning a non-null compound that this codebase's
 * own `enumerateEdges` reads as 25 edges). It was rejected because the
 * RESULTING DRAWING IS WORSE, which is only visible by looking at it: rendered
 * side by side against the tessellation silhouette for the same view,
 * `GetResult()` produced the outer boundary and a few fragments while missing
 * the part's circular holes and interior cutout entirely, where the
 * tessellation path drew all of them. `GetResult()` returns reflect lines
 * only; the sharp feature edges live behind `GetCompoundOf3dEdges(type, …)`,
 * whose `type` argument is an `HLRBRep_TypeOfResultingEdge` from the entirely-
 * red `HLRBRep_*` family — calling it throws. So the one filter that would
 * make the kernel path competitive is unreachable, exactly the "green in the
 * manifest is necessary but not sufficient" pattern this codebase has hit
 * before. The tessellation path below also works for STL/OBJ/PLY/glTF, which
 * ReflectLines never could, and needs no WASM at all for those.
 */

import { explodedMesh, trailsOf, visibleStretches, type ExplodedSheetView, type MovedMesh } from "./explodedDrawing";
import { sheetPdf } from "./sheetPdf";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectFaces, faceSurfaceInfo } from "./occtOperations";
import { holeDimensionPlanner, type HoleDimensionSpec, type HoleDimensionsInput } from "./sheetHoleDimensions";
import { lineOfSight, visiblePoint } from "./sheetBalloons";
import { selectSectionHatchPattern, turnedHatch, type HatchPattern } from "./sectionHatch";
import { extractHoles, groupHoleCallouts, type ConeFace, type CylinderFace } from "./holeCallouts";
import { enumerateEdges } from "./edgeEnumeration";
import { tessellateByGroup } from "./meshExtract";
import { tessellationParamsFor, type TessellationQuality } from "./tessellationQuality";
import { weldTriangleSoup, type WeldedMesh } from "./meshComponents";
import { parseToWeldedMesh } from "./meshParse";
import { silhouetteEdges } from "./silhouetteEdges";
import { silhouetteSvg, layeredSilhouetteSvg, scalePositions, type Vec3, type DimensionSource } from "./svgSilhouette";
import { silhouetteDxf, polylinesDxf, layeredDxf } from "./dxfSilhouette";
import type { LayerDrawSubset } from "./layersSidecar";
import { unitScaleFactor, type DisplayUnit } from "./lengthUnits";
import type { CompareSource } from "./modelDiffHost";
import { dropRepeatedHidden, hiddenLineDrawing, joinHiddenLineSlices, type HiddenLineResult } from "./hiddenLineRemoval";
import { computePoolAvailable, runComputeJobs, shareArray } from "./computePool";
import type { HiddenLineJob } from "./computeJobs";
import { technicalDrawingSvg, viewBasis, dimensionDrawings, drawingBounds, sheetSvg } from "./svgSilhouette";
import { technicalDrawingDxf, sheetDxf } from "./dxfSilhouette";
import { fitSheetArcs } from "./sheetArcFit";
import { resolveNamedView } from "./viewDirections";
import { extractDetailView, type DetailCalloutSpec, type DetailSeg2D } from "./drawingDetail";
import {
  assignDimensionsToViews,
  layoutSheet,
  isOrthographic,
  SHEET,
  type HoleMarksInput,
  type PaperSize,
  type ProjectionMethod,
  type SheetSymbolInput,
  type SheetViewInput,
  type SectionCutInput,
  type TitleBlockFields,
} from "./drawingSheet";
import {
  buildCutLoops,
  clipLoopToBand,
  clipToBand,
  clipTrianglesToPlane,
  cuttingPlaneMark,
  hideBehindCut,
  planSteppedSection,
  steppedSectionMark,
  type Pt2,
  type SectionMark,
  type SectionPlane,
  type SectionSpec,
  type SectionStep,
  type Segment2,
  type SteppedSection,
} from "./drawingSection";
import { nearestOnPolyline, symbolLabel, type DrawingSymbol } from "./drawingSymbols";
import { breakName, breakView, featuresInBreak, type BreakSpec, type BrokenView } from "./drawingBreak";

/**
 * Tangent-continuity threshold for a given tessellation quality.
 *
 * A cross-face edge whose measured dihedral is below the tessellation's own
 * angular deflection carries no real information — the angle IS the faceting.
 * 1.5x the deflection keeps clear of it: 12.9 degrees at "fine" (0.15 rad),
 * 43 at "standard" (0.5), 51.6 at "draft" (0.6).
 */
function tangentAngleForQuality(quality: TessellationQuality): number {
  const rad = tessellationParamsFor(quality).angularDeflectionRad;
  return (rad * 1.5 * 180) / Math.PI;
}

export interface SvgSilhouetteOptions {
  /** View direction, model → camera (the `ViewState.viewDirection` convention). */
  direction: Vec3;
  up?: Vec3;
  /** Real coordinate conversion applied before projection, exactly like every
   * other export in this codebase. Defaults to native mm. */
  unit?: DisplayUnit;
  strokeWidth?: number;
  title?: string;
  /**
   * B-rep sources only. Defaults to `"fine"` rather than `"standard"`: the
   * silhouette's smoothness IS the tessellation's resolution here, with no
   * shading or normals to hide faceting the way a rendered view does.
   */
  quality?: TessellationQuality;
  /** Output format — SVG (default) or DXF. DXF chains segments into
   * LWPOLYLINE (with bulges for arcs) plus LINE singletons. */
  format?: "svg" | "dxf";
  /**
   * Pinned annotations to bake into the drawing as dimension glyphs
   * (roadmap "Dimension-style rendering", Phase 2) — extension lines,
   * arrowheads, and the frozen value label, projected through this export's
   * own view basis. Optional; absent = a plain outline exactly as before.
   */
  annotations?: DimensionSource[];
  /**
   * Produce a technical DRAWING rather than an outline: feature edges split
   * into visible and occluded runs, the latter drawn dashed (SVG) or on a
   * `HIDDEN` layer (DXF).
   */
  hiddenLines?: boolean;
  /** Crease angle for a mesh source with no face ids; see `hiddenLineRemoval.ts`. */
  creaseAngleDeg?: number;
  /**
   * Restrict the drawing to these layers' members (roadmap "Layers, distinct
   * from Parts", second increment): one output group per subset. Absent = the
   * whole model, exactly as before. B-rep sources only — a mesh source has no
   * host-side entity correlation for its members, so the caller refuses the
   * combination before this is ever reached.
   */
  layerFilter?: LayerDrawSubset[];
}

export interface SvgSilhouetteResult {
  svg: string;
  /** DXF text when format === "dxf" (alias `svg` holds "" in that case). */
  dxf?: string;
  segmentCount: number;
  /** Occluded segments, when `hiddenLines` was requested. */
  hiddenSegmentCount?: number;
  /** Feature edges considered before the visible/hidden split. */
  featureEdgeCount?: number;
  /** Triangles the silhouette was derived from — a useful sanity signal for a
   * caller deciding whether an empty drawing means "nothing to draw" or
   * "nothing parsed". */
  triangleCount: number;
  warnings: string[];
  /** DXF-specific chain/singleton counts when format === "dxf". */
  chainCount?: number;
  lineCount?: number;
  /** Fitted circular arcs / full circles written to the DXF (absent when none). */
  arcCount?: number;
  circleCount?: number;
  /** Annotations whose dimension glyphs were rendered (absent when none were supplied). */
  dimensionCount?: number;
}

/** Flattens every tessellated face into one unindexed triangle soup, then
 * welds it.
 *
 * The weld is REQUIRED, not an optimization: `tessellateByGroup` returns one
 * independent index space per face, so without it every face boundary in the
 * model looks like an open-boundary edge and the "silhouette" degenerates into
 * a full wireframe of every face in the model. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function weldedMeshFromTessellation(
  oc: any,
  shape: any,
  quality: TessellationQuality
): { mesh: WeldedMesh; triangleFace: Uint32Array; triangleFaceId: string[]; triangleGroupId: string[] } {
  const groups = tessellateByGroup(oc, shape, tessellationParamsFor(quality));
  const soup: number[] = [];
  // Which OCCT face each triangle came from. Welding maps VERTICES but
  // preserves triangle order, so this parallel array stays aligned — and it is
  // what lets hidden-line removal decide creases by face identity instead of a
  // dihedral threshold, which cannot distinguish a real edge from a tessellation
  // facet on a curved surface.
  const triangleFace: number[] = [];
  // The same, as stable `face-N` / `solid-N` entity ids (the groups
  // `tessellateByGroup` returns already carry them — see `FaceMesh.faceId`
  // and the per-solid group ids). Lets a drawing export restrict itself to a
  // layer's members (roadmap "Layers, distinct from Parts") without
  // re-deriving any numbering.
  const triangleFaceId: string[] = [];
  const triangleGroupId: string[] = [];
  let faceOrdinal = 0;
  for (const group of groups) {
    for (const face of group.faces) {
      const { positions, indices } = face.buffers;
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i] * 3;
        soup.push(positions[v], positions[v + 1], positions[v + 2]);
        if (i % 3 === 0) triangleFace.push(faceOrdinal);
      }
      const tris = Math.floor(indices.length / 3);
      for (let t = 0; t < tris; t++) {
        triangleFaceId.push(face.faceId);
        triangleGroupId.push(group.id);
      }
      faceOrdinal++;
    }
  }
  const mesh = weldTriangleSoup(new Float32Array(soup));
  // OCCT closes the pole of a sphere or the tip of a cone with triangles that
  // have a corner twice. Such a triangle counts for two at its one real edge,
  // which would then be drawn as an edge between three faces.
  const whole = (_: unknown, t: number): boolean => {
    const [a, b, c] = mesh.indices.subarray(t * 3, t * 3 + 3);
    return a !== b && b !== c && c !== a;
  };
  return {
    mesh: { ...mesh, indices: mesh.indices.filter((_, i) => whole(_, Math.floor(i / 3))) },
    triangleFace: new Uint32Array(triangleFace.filter(whole)),
    triangleFaceId: triangleFaceId.filter(whole),
    triangleGroupId: triangleGroupId.filter(whole),
  };
}

function meshFromSource(source: CompareSource): WeldedMesh {
  if (source.kind === "brep") throw new Error("meshFromSource expects a mesh-format CompareSource.");
  return parseToWeldedMesh(source.bytes, source.kind, source.externalBuffers);
}

/** Bbox diagonal of a flat position soup — the glyph-sizing reference. */
function diagonalOf(positions: Float32Array): number {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return 0;
  return Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
}

/**
 * Renders one view of a model as an SVG outline.
 *
 * Reuses `CompareSource` (from `modelDiffHost.ts`) rather than declaring a
 * near-identical union: it already means exactly "a model to read geometry
 * from", and its `brep` variant carries `ops`, which this needs so the drawing
 * reflects the EDITED model rather than the file on disk. It also keeps both
 * features' format support in lockstep automatically.
 *
 * A mesh source never touches OCCT at all — the "opening a pure-mesh file must
 * never load the WASM" invariant holds here too.
 */
export async function exportSvgSilhouette(
  extensionPath: string,
  source: CompareSource,
  options: SvgSilhouetteOptions
): Promise<SvgSilhouetteResult> {
  const warnings: string[] = [];
  const factor = unitScaleFactor(options.unit ?? "mm");

  const render = (
    mesh: WeldedMesh,
    triangleFace?: Uint32Array,
    triangleFaceId?: string[],
    triangleGroupId?: string[],
    edgeLines?: Array<{ id: string; positions: Float32Array }>
  ): SvgSilhouetteResult => {
    const positions = scalePositions(mesh.positions, factor);
    const triangleCount = Math.floor(mesh.indices.length / 3);
    /**
     * Layer-restricted drawing (roadmap "Layers, distinct from Parts", second
     * increment): one extraction per included layer over that layer's
     * triangle subset, plus its member edges' own projected polylines — then
     * one grouped document. B-rep only: a mesh source has no host-side
     * entity correlation, so the caller refuses that combination first and
     * this throws as a backstop rather than drawing something unfiltered.
     */
    const renderFiltered = (
      indices: Uint32Array,
      faceIds: string[],
      groupIds: string[],
      lines: Array<{ id: string; positions: Float32Array }>
    ): SvgSilhouetteResult => {
      const subsets = options.layerFilter ?? [];
      if (source.kind !== "brep") {
        throw new Error("Layer filtering in drawing exports is B-rep only in this version — mesh sources draw unfiltered.");
      }
      const knownFaces = new Set(faceIds);
      const knownGroups = new Set(groupIds);
      const edgeById = new Map(lines.map((e) => [e.id, e.positions]));
      const basis = viewBasis(options.direction, options.up);
      const projectPt = (x: number, y: number, z: number): [number, number] | null => {
        const px = x * basis.right[0] + y * basis.right[1] + z * basis.right[2];
        const py = -(x * basis.up[0] + y * basis.up[1] + z * basis.up[2]);
        return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null;
      };
      const seenWarnings = new Set<string>();
      const groups: LayerDrawingGroup[] = subsets.map((sub) => {
        const faces = new Set(sub.faces);
        const volumes = new Set(sub.volumes);
        const kept: number[] = [];
        const keptFace: number[] = [];
        for (let t = 0; t * 3 + 2 < indices.length; t++) {
          if (faces.has(faceIds[t]) || volumes.has(groupIds[t])) {
            kept.push(indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
            keptFace.push(triangleFace?.[t] ?? 0);
          }
        }
        const subIndices = new Uint32Array(kept);
        const subFace = new Uint32Array(keptFace);
        // Members that resolve to nothing are reported, never silently
        // dropped into an empty group without explanation.
        for (const id of [...sub.faces, ...sub.volumes]) {
          if (!knownFaces.has(id) && !knownGroups.has(id)) {
            const w = `Layer "${sub.name}" names ${id}, which resolves to no face or solid in this model — skipped.`;
            if (!seenWarnings.has(w)) {
              seenWarnings.add(w);
              warnings.push(w);
            }
          }
        }
        let visible: Array<[[number, number], [number, number]]> = [];
        let hidden: Array<[[number, number], [number, number]]> = [];
        if (options.hiddenLines) {
          const drawing = hiddenLineDrawing({ positions, indices: subIndices, triangleFace: subFace }, basis, {
            creaseAngleDeg: options.creaseAngleDeg,
            tangentAngleDeg: tangentAngleForQuality(options.quality ?? "fine"),
          });
          for (const w of drawing.warnings) {
            if (!seenWarnings.has(w)) {
              seenWarnings.add(w);
              warnings.push(w);
            }
          }
          visible = drawing.visible;
          hidden = dropRepeatedHidden(drawing.visible, drawing.hidden);
        } else if (subIndices.length > 0) {
          for (const [a, b] of silhouetteEdges(positions, subIndices, options.direction)) {
            const pa = projectPt(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]);
            const pb = projectPt(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
            if (pa && pb) visible.push([pa, pb]);
          }
        }
        // Member edges draw as their own projected polylines — triangle
        // adjacency only yields face boundaries, never a lone edge.
        for (const id of sub.edges) {
          const poly = edgeById.get(id);
          if (!poly) {
            const w = `Layer "${sub.name}" names ${id}, which resolves to no edge in this model — skipped.`;
            if (!seenWarnings.has(w)) {
              seenWarnings.add(w);
              warnings.push(w);
            }
            continue;
          }
          const scaled = scalePositions(poly, factor);
          let prev: [number, number] | null = null;
          for (let i = 0; i + 2 < scaled.length; i += 3) {
            const p = projectPt(scaled[i], scaled[i + 1], scaled[i + 2]);
            if (!p) {
              prev = null;
              continue;
            }
            if (prev) visible.push([prev, p]);
            prev = p;
          }
        }
        if (visible.length === 0 && hidden.length === 0) {
          warnings.push(`Layer "${sub.name}" produced no drawable geometry — drawn as an empty group.`);
        }
        return { id: sub.id, name: sub.name, color: sub.color, visible, hidden };
      });
      const view = { direction: options.direction, up: options.up };
      const dimensionScaleHint = options.annotations?.length ? diagonalOf(positions) : undefined;
      const shared = {
        title: options.title,
        annotations: options.annotations,
        dimensionScaleHint,
      };
      if (options.format === "dxf") {
        const r = layeredDxf(
          groups.map((g) => ({ name: g.name, color: g.color, segments: g.visible, hiddenSegments: g.hidden })),
          view,
          shared
        );
        return {
          svg: r.dxf, dxf: r.dxf,
          segmentCount: r.segmentCount, hiddenSegmentCount: groups.reduce((n, g) => n + g.hidden.length, 0),
          triangleCount, warnings,
          chainCount: r.chainCount, lineCount: r.lineCount,
          ...(r.arcCount !== undefined ? { arcCount: r.arcCount } : {}),
          ...(r.circleCount !== undefined ? { circleCount: r.circleCount } : {}),
          ...(r.dimensionCount !== undefined ? { dimensionCount: r.dimensionCount } : {}),
        };
      }
      const r = layeredSilhouetteSvg(
        groups.map((g) => ({ id: g.id, segments: g.visible, hiddenSegments: options.hiddenLines ? g.hidden : undefined })),
        view,
        { ...shared, strokeWidth: options.strokeWidth }
      );
      return {
        svg: r.svg, segmentCount: r.segmentCount, hiddenSegmentCount: groups.reduce((n, g) => n + g.hidden.length, 0),
        triangleCount, warnings,
        ...(r.dimensionCount !== undefined ? { dimensionCount: r.dimensionCount } : {}),
      };
    };
    if (options.layerFilter && options.layerFilter.length > 0) {
      return renderFiltered(mesh.indices, triangleFaceId ?? [], triangleGroupId ?? [], edgeLines ?? []);
    }
    const dimensionScaleHintHL = options.annotations?.length ? diagonalOf(positions) : undefined;

    if (options.hiddenLines) {
      const view = { direction: options.direction, up: options.up };
      const basis = viewBasis(options.direction, options.up);
      const drawing = hiddenLineDrawing({ positions, indices: mesh.indices, triangleFace }, basis, {
        creaseAngleDeg: options.creaseAngleDeg,
        // A cross-face edge below the tessellation's own angular deflection is
        // tessellation noise, not a real angle — so the tangent threshold has to
        // track the quality the caller chose rather than being a constant.
        tangentAngleDeg: tangentAngleForQuality(options.quality ?? "fine"),
      });
      warnings.push(...drawing.warnings);
      const hidden = dropRepeatedHidden(drawing.visible, drawing.hidden);
      const shared = {
        title: options.title,
        annotations: options.annotations,
        dimensionScaleHint: dimensionScaleHintHL,
      };
      if (options.format === "dxf") {
        const r = technicalDrawingDxf(drawing.visible, hidden, view, shared);
        if (triangleCount === 0) warnings.push("The source produced no triangles — the drawing is empty.");
        return {
          svg: r.dxf, dxf: r.dxf, segmentCount: r.segmentCount, hiddenSegmentCount: r.hiddenSegmentCount,
          featureEdgeCount: drawing.featureEdgeCount, triangleCount, warnings,
          chainCount: r.chainCount, lineCount: r.lineCount,
          ...(r.arcCount !== undefined ? { arcCount: r.arcCount } : {}),
          ...(r.circleCount !== undefined ? { circleCount: r.circleCount } : {}),
          ...(r.dimensionCount !== undefined ? { dimensionCount: r.dimensionCount } : {}),
        };
      }
      const r = technicalDrawingSvg(drawing.visible, hidden, view, { ...shared, strokeWidth: options.strokeWidth });
      if (triangleCount === 0) warnings.push("The source produced no triangles — the drawing is empty.");
      else if (drawing.featureEdgeCount === 0) warnings.push("No feature edges were found for this view direction — the drawing is empty.");
      return {
        svg: r.svg, segmentCount: r.segmentCount, hiddenSegmentCount: r.hiddenSegmentCount ?? 0,
        featureEdgeCount: drawing.featureEdgeCount, triangleCount, warnings,
        ...(r.dimensionCount !== undefined ? { dimensionCount: r.dimensionCount } : {}),
      };
    }

    const edges = silhouetteEdges(positions, mesh.indices, options.direction);
    // Glyph sizing reference: the model bbox diagonal in OUTPUT units (the
    // same converted space the projection runs in).
    const dimensionScaleHint = options.annotations?.length ? diagonalOf(positions) : undefined;
    if (options.format === "dxf") {
      const { dxf, segmentCount, chainCount, lineCount, dimensionCount, arcCount, circleCount } = silhouetteDxf(
        positions,
        edges,
        { direction: options.direction, up: options.up },
        {
          title: options.title,
          annotations: options.annotations,
          dimensionScaleHint,
        }
      );
      if (triangleCount === 0) warnings.push("The source produced no triangles — the drawing is empty.");
      else if (segmentCount === 0 && !dimensionCount) warnings.push("No silhouette edges were found for this view direction — the drawing is empty.");
      return { svg: dxf, dxf, segmentCount, triangleCount, warnings, chainCount, lineCount, ...(arcCount !== undefined ? { arcCount } : {}), ...(circleCount !== undefined ? { circleCount } : {}), ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
    }
    const { svg, segmentCount, dimensionCount } = silhouetteSvg(positions, edges, { direction: options.direction, up: options.up }, {
      strokeWidth: options.strokeWidth,
      title: options.title,
      annotations: options.annotations,
      dimensionScaleHint,
    });
    if (triangleCount === 0) warnings.push("The source produced no triangles — the drawing is empty.");
    else if (segmentCount === 0 && !dimensionCount) warnings.push("No silhouette edges were found for this view direction — the drawing is empty.");
    return { svg, segmentCount, triangleCount, warnings, ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
  };

  const { mesh, triangleFace, triangleFaceId, triangleGroupId, edgeLines } = await loadDrawingMesh(extensionPath, source, options.quality ?? "fine");
  const scaled = (p: Vec3): Vec3 => [p[0] * factor, p[1] * factor, p[2] * factor];
  const annotations = annotationsOnModel(options.annotations, { ...mesh, triangleFaceId, edgeLines }, options.direction, warnings);
  // Pins are kept in millimetres; the drawing is in the unit asked for.
  if (annotations) options = { ...options, annotations: annotations.map((a) => ({ ...a, anchorPoint: scaled(a.anchorPoint), ...(a.linePoints ? { linePoints: a.linePoints.map(scaled) } : {}) })) };
  return render(mesh, triangleFace, triangleFaceId, triangleGroupId, edgeLines);
}

/** One included layer's drawing runs, in the export's own 2D frame. */
export interface LayerDrawingGroup {
  id: string;
  name: string;
  color: string;
  visible: Array<[[number, number], [number, number]]>;
  hidden: Array<[[number, number], [number, number]]>;
}

/**
 * Reads any drawable source into one welded triangle mesh — the view-
 * independent half of every drawing export, split out so a multi-view sheet
 * parses and replays the model ONCE and projects it N times.
 *
 * The returned arrays are ordinary JS typed arrays (the weld copies out of the
 * tessellation), so they stay valid after the OCCT handles are freed below.
 *
 * For a B-rep source this also returns the per-triangle owning `face-N` /
 * group ids (the groups `tessellateByGroup` returns already carry them) and
 * the discretized edge polylines in `edge-N` order (see `enumerateEdges`) —
 * which is what lets a drawing export restrict itself to a layer's members
 * (roadmap "Layers, distinct from Parts") without re-deriving any numbering.
 */
async function loadDrawingMesh(
  extensionPath: string,
  source: CompareSource,
  quality: TessellationQuality,
  wantCylinders = false
): Promise<{
  mesh: WeldedMesh;
  triangleFace?: Uint32Array;
  triangleFaceId?: string[];
  triangleGroupId?: string[];
  edgeLines?: Array<{ id: string; positions: Float32Array }>;
  /** Analytic cylinder facts per `face-N` (only when `wantCylinders`). */
  cylinders?: CylinderFace[];
  /** Analytic cone facts per `face-N` (only when `wantCylinders`), for countersink openings. */
  cones?: ConeFace[];
}> {
  if (source.kind !== "brep") return { mesh: meshFromSource(source) };

  const oc = await getOcct(extensionPath);
  // Short MEMFS path — this OCCT WASM build silently fails/corrupts at roughly
  // 11+ characters (see `exportBRep`'s own doc comment).
  const tmpName = `/sv.${source.format}`;
  oc.FS.writeFile(tmpName, source.bytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, source.format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, source.ops, cleanup);
    const tessellated = weldedMeshFromTessellation(oc, shape, quality);
    // Edge discretization in `edge-N` order — `enumerateEdges` is the same
    // shared enumerator the viewer and every op-resolution path use, so index
    // `i` IS `edge-i`.
    const edgeLines = enumerateEdges(oc, shape, cleanup).map((e, i) => ({ id: `edge-${i}`, positions: e.positions }));
    let cylinders: CylinderFace[] | undefined;
    let cones: ConeFace[] | undefined;
    if (wantCylinders) {
      // `collectFaces` order IS the `face-N` numbering `tessellateByGroup`
      // stamped on every triangle, so index `i` is `face-i`.
      cylinders = [];
      cones = [];
      const faces = collectFaces(oc, shape, cleanup);
      for (let i = 0; i < faces.length; i++) {
        const info = faceSurfaceInfo(oc, faces[i], cleanup);
        if (info.params?.kind === "cylinder") {
          cylinders.push({
            faceId: `face-${i}`,
            radius: info.params.radius,
            axisLocation: info.params.axisLocation,
            axisDirection: info.params.axisDirection,
          });
        } else if (info.params?.kind === "cone") {
          cones.push({
            faceId: `face-${i}`,
            axisLocation: info.params.axisLocation,
            axisDirection: info.params.axisDirection,
            semiAngleDeg: info.params.semiAngleDeg,
          });
        }
      }
    }
    return { ...tessellated, edgeLines, ...(cylinders ? { cylinders } : {}), ...(cones ? { cones } : {}) };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* ignore */
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }
}

export interface DrawingSheetView {
  /** Canonical view name — drives slot placement and the view label. */
  name: string;
  direction: Vec3;
  up?: Vec3;
  /** Cut this view in place instead of adding a separate section view. */
  sectionPlane?: SectionPlane;
  /** Draw the parts of this view pulled apart, with trail lines. B-rep sources only. */
  exploded?: ExplodedSheetView;
}

export interface SheetDetailSpec extends DetailCalloutSpec {
  /** Parent view name whose projected segments are cropped and magnified. */
  view: string;
}

export interface DrawingSheetOptions {
  views: DrawingSheetView[];
  /** Named section views, each cut from the same tessellation as its parent. */
  sections?: SectionSpec[];
  /** Stretches of a long part to leave out (roadmap "Broken views for long parts"). */
  breaks?: BreakSpec[];
  /** Circular magnified detail callouts cropped from a parent view's projected segments. */
  detailViews?: SheetDetailSpec[];
  quality?: TessellationQuality;
  format?: "svg" | "dxf" | "pdf";
  annotations?: DimensionSource[];
  /** Technical drawing (default) or outline-only views. */
  hiddenLines?: boolean;
  creaseAngleDeg?: number;
  /**
   * Centre marks and one leader callout per hole group in each orthographic
   * view looking down the hole axis (`holeCallouts.ts`). B-rep sources only;
   * a mesh source draws without marks and says so in `warnings`. Off by
   * default so existing sheets stay byte-identical.
   */
  holeCallouts?: boolean;
  /** Dimension the hole centres in the views looking down their axis. B-rep sources only. */
  holeDimensions?: HoleDimensionSpec[];
  /**
   * Hatch the cut solids by Part (roadmap "Section hatching by material and
   * Part"): with the Part's `hatch`, else `cutHatch`, else the usual hatch.
   * B-rep sources only.
   */
  partHatches?: Array<{ volumes: string[]; material?: string; hatch?: HatchPattern }>;
  /** With `partHatches`: no two Parts share a hatch, and the usual one follows the Part's material. */
  hatchesDiffer?: boolean;
  /** A pattern from a file for the cuts that have none of their own. */
  cutHatch?: HatchPattern;
  /**
   * The Parts to list and balloon (roadmap "Balloons and parts list on drawing
   * sheets"), numbered in this order. B-rep sources only.
   */
  partsList?: Array<{ name: string; volumes: string[]; surfaces: string[]; material?: string }>;
  /** The view that gets the balloons; default the first view that is not cut. */
  balloonView?: string;
  /**
   * Restrict every view to these layers' members (roadmap "Layers, distinct
   * from Parts", second increment): one group per layer inside each view.
   * Absent = the whole model, exactly as before. B-rep sources only.
   */
  layerFilter?: LayerDrawSubset[];
  paper?: PaperSize;
  projection?: ProjectionMethod;
  /** Sheet mm per model mm; overrides the standard-scale search. */
  scale?: number;
  title?: string;
  date?: string;
  /** Optional title-block fields (author, drawing number, revision, material). */
  fields?: TitleBlockFields;
}

export interface DrawingSheetResult {
  content: string;
  format: "svg" | "dxf" | "pdf";
  width: number;
  height: number;
  scale: number;
  scaleLabel: string;
  paper: PaperSize;
  projection: ProjectionMethod;
  views: Array<{
    name: string;
    segmentCount: number;
    hiddenSegmentCount: number;
    dimensionCount: number;
    /** Weld and surface-finish symbols drawn beside the view. */
    symbolCount?: number;
    sectionLoopCount?: number;
    /** Holes marked in this view (only when `holeCallouts` was on). */
    holeMarkCount?: number;
  }>;
  /** Every section in the sheet, its parent view and its cut-loop count. */
  sections: Array<{ id: string; label: string; parentView: string; loopCount: number; hatchLineCount: number }>;
  /** The breaks that were drawn, with the views that show them. */
  breaks?: Array<{ axis: string; from: number; to: number; views: string[] }>;
  /** Magnified detail views included on the sheet (present only when requested). */
  detailViews?: Array<{ label: string; parentView: string; magnification: number; segmentCount: number }>;
  triangleCount: number;
  warnings: string[];
}

/** Triangles over all drawings of a sheet from which the compute pool pays for itself. */
const PARALLEL_MIN_TRIANGLES = 60_000;
/** Views differ a lot in cost, so each is dealt out in this many slices of its edges... */
const SLICES_PER_DRAWING = 4;
/** ...unless the mesh is so large that every slice's own set-up would outweigh that. */
const SLICE_MAX_TRIANGLES = 200_000;

/** A symbol on the edge or face it stands for. */
interface SymbolOnModel {
  source: DimensionSource & { symbol: DrawingSymbol };
  name: string;
  /** The edge's points in a row, or the triangles of the face. */
  edge?: Float32Array;
  face?: Uint32Array;
}

/**
 * Looks up the edge or face of every weld and finish symbol. A symbol whose
 * edge or face is gone is named and left out; it never goes to another one.
 */
function symbolsOnModel(
  annotations: readonly DimensionSource[],
  model: { indices: Uint32Array; triangleFaceId?: string[]; edgeLines?: Array<{ id: string; positions: Float32Array }> },
  warnings: string[]
): SymbolOnModel[] {
  return annotations.flatMap((source): SymbolOnModel[] => {
    if (!source.symbol) return [];
    const name = symbolLabel(source.symbol, source.text);
    if (!model.edgeLines || !model.triangleFaceId) {
      warnings.push(`"${name}" is left off: weld and finish symbols need a B-rep source.`);
      return [];
    }
    const { triangleFaceId } = model;
    const on = { source: { ...source, symbol: source.symbol }, name };
    const edge = model.edgeLines.find((e) => e.id === source.lines?.[0])?.positions;
    if (edge && edge.length >= 3) return [{ ...on, edge }];
    const faceId = source.surfaces?.[0];
    const face = faceId ? model.indices.filter((_, i) => triangleFaceId[Math.floor(i / 3)] === faceId) : undefined;
    if (face && face.length > 0) return [{ ...on, face }];
    warnings.push(`"${name}" is detached and left off: an edit removed or changed its edge or face. Pin it again.`);
    return [];
  });
}

/** Annotations for a single view: symbols that still have their edge or face, moved onto it. */
function annotationsOnModel(annotations: DimensionSource[] | undefined, model: Parameters<typeof symbolsOnModel>[1] & { positions: Float32Array }, towards: Vec3, warnings: string[]): DimensionSource[] | undefined {
  if (!annotations?.some((a) => a.symbol)) return annotations;
  const placed = symbolsOnModel(annotations, model, warnings).flatMap(({ source, name, edge, face }) => {
    const at = edge ? nearestOnPolyline(edge, [...source.anchorPoint]) : visiblePoint(model.positions, model.indices, face!, towards, source.anchorPoint);
    if (!at) warnings.push(`The face of "${name}" cannot be seen in this view — left off.`);
    return at ? [{ ...source, anchorPoint: at }] : [];
  });
  return [...annotations.filter((a) => !a.symbol), ...placed];
}

/** The model's diagonal without the stretches that breaks leave out. */
function diagonalWithout(positions: Float32Array, breaks: readonly BreakSpec[]): number {
  const size = [0, 1, 2].map((k) => {
    let min = Infinity, max = -Infinity;
    for (let i = k; i < positions.length; i += 3) (min = Math.min(min, positions[i])), (max = Math.max(max, positions[i]));
    const cut = breaks.filter((b) => b.axis === "xyz"[k]).reduce((n, b) => n + Math.max(0, Math.min(b.to, max) - Math.max(b.from, min)), 0);
    return Math.max(0, max - min - cut);
  });
  return Math.hypot(...size);
}

/** How much of an edge's length a view shows, from 0 to 1. */
function shownShare(edge: Float32Array, direction: Vec3): number {
  const size = Math.hypot(...direction);
  let whole = 0;
  let shown = 0;
  for (let i = 0; i + 5 < edge.length; i += 3) {
    const d = [edge[i + 3] - edge[i], edge[i + 4] - edge[i + 1], edge[i + 5] - edge[i + 2]];
    const length = Math.hypot(d[0], d[1], d[2]);
    const along = (d[0] * direction[0] + d[1] * direction[1] + d[2] * direction[2]) / size;
    whole += length;
    shown += Math.sqrt(Math.max(0, length * length - along * along));
  }
  return whole > 0 ? shown / whole : 0;
}

/** How much of a face's area a view shows, from 0 to 1, whatever stands before it. */
function facingShare(positions: Float32Array, face: Uint32Array, direction: Vec3): number {
  const size = Math.hypot(...direction);
  const at = (i: number): Vec3 => [positions[face[i] * 3], positions[face[i] * 3 + 1], positions[face[i] * 3 + 2]];
  let whole = 0;
  let shown = 0;
  for (let t = 0; t + 2 < face.length; t += 3) {
    const [a, b, c] = [at(t), at(t + 1), at(t + 2)];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    whole += Math.hypot(n[0], n[1], n[2]);
    shown += Math.max(0, (n[0] * direction[0] + n[1] * direction[1] + n[2] * direction[2]) / size);
  }
  return whole > 0 ? shown / whole : 0;
}

/** A cutting line in a broken view, or null when the break leaves none of it. */
function moveMark(mark: SectionMark, by: BrokenView): SectionMark | null {
  const segments = by.segments(mark.segments);
  if (segments.length === 0) return null;
  // Arrows and label keep their shape and go where the arrow's tip goes.
  const along = (from: Pt2) => (p: Pt2): Pt2 => {
    const to = by.place(from);
    return [p[0] + to[0] - from[0], p[1] + to[1] - from[1]];
  };
  return {
    ...mark,
    segments,
    arrows: mark.arrows.map(([tip, wing]): Segment2 => [by.place(tip), along(tip)(wing)]),
    labelAt: along(mark.arrows[0][0])(mark.labelAt),
  };
}

/** One planar cut of a section; a stepped section has several, side by side. */
type SectionCut = { plane: SectionPlane; band?: SectionStep["band"] };

/** The view direction that looks face-on at a section's cut. */
function sectionDirection({ normal: n, flip }: SectionPlane): Vec3 {
  const nlen = Math.hypot(n[0], n[1], n[2]) * (flip === true ? -1 : 1);
  return [n[0] / nlen, n[1] / nlen, n[2] / nlen];
}

/**
 * Several views of one model on a single drafting sheet (roadmap "Multi-view
 * sheet layout") — see `drawingSheet.ts` for the layout rules.
 *
 * **No unit conversion, deliberately.** A sheet's scale is a ratio of drawn
 * size to REAL size; drawing inch-converted coordinates onto a millimetre
 * sheet would make "1:2" mean nothing. The geometry stays in the cascade unit
 * (mm) and the scale carries the real-world relationship.
 *
 * Each pinned annotation is drawn ONCE, in the view where it reads truest
 * (`assignDimensionsToViews`), rather than repeated foreshortened in every view.
 */
export async function exportDrawingSheet(
  extensionPath: string,
  source: CompareSource,
  asked: DrawingSheetOptions
): Promise<DrawingSheetResult> {
  const warnings: string[] = [];
  const options = { ...asked, views: asked.views.map((view): DrawingSheetView => {
    if (!view.exploded) return view;
    const { exploded, sectionPlane, ...plain } = view;
    if (source.kind !== "brep") {
      warnings.push(`View "${view.name}" is drawn assembled: an exploded view needs the solids of a B-rep source.`);
      return { ...plain, ...(sectionPlane ? { sectionPlane } : {}) };
    }
    if (sectionPlane) warnings.push(`View "${view.name}" is exploded, so it is not cut.`);
    return { ...plain, exploded };
  }) };
  if (options.views.length === 0) throw new Error("A drawing sheet needs at least one view.");
  const quality = options.quality ?? "fine";
  const wantCallouts = options.holeCallouts === true;
  const breaks = options.breaks ?? [];
  const wantHoles = wantCallouts || (options.holeDimensions?.length ?? 0) > 0;
  const { mesh, triangleFace, triangleFaceId, triangleGroupId, edgeLines, cylinders, cones } = await loadDrawingMesh(
    extensionPath,
    source,
    quality,
    (wantHoles || breaks.length > 0) && source.kind === "brep"
  );
  if (wantHoles && source.kind !== "brep") {
    warnings.push("Hole callouts and dimensions need a B-rep source — this mesh source is drawn without them.");
  }
  const holeGroups =
    cylinders && triangleFaceId
      ? groupHoleCallouts(extractHoles(mesh.positions, mesh.indices, triangleFaceId, cylinders, cones ?? []))
      : [];
  /** Centre marks + callouts for one orthographic view looking along a hole axis. */
  const holeMarksFor = (
    basis: ReturnType<typeof viewBasis>,
    direction: Vec3,
    visible: Array<[[number, number], [number, number]]>,
    broken: BrokenView | undefined
  ): HoleMarksInput | undefined => {
    if (!wantCallouts || holeGroups.length === 0 || !isOrthographic(direction)) return undefined;
    const fwd = basis.forward;
    const groups = holeGroups
      .filter((g) => Math.abs(g.axis[0] * fwd[0] + g.axis[1] * fwd[1] + g.axis[2] * fwd[2]) > 0.9999)
      .map((g) => ({ text: g.text, holes: g.holes.filter((h) => !broken || broken.shows(project3(h.centre, basis))) }))
      .filter((g) => g.holes.length > 0);
    const drawnAt = (p: Vec3): Pt2 => (broken ? broken.place(project3(p, basis)) : project3(p, basis));
    if (groups.length === 0) return undefined;
    let minY = Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const [a, b] of visible) {
      for (const p of [a, b]) {
        if (p[1] < minY) minY = p[1];
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
      }
    }
    if (!Number.isFinite(minY)) return undefined;
    const crosses: Array<[[number, number], [number, number]]> = [];
    const callouts: HoleMarksInput["callouts"] = [];
    let holeCount = 0;
    const pad = 0.08 * Math.max(maxX - minX, 1);
    groups.forEach((g, gi) => {
      for (const h of g.holes) {
        const c = drawnAt(h.centre);
        const arm = Math.max(1.5 * h.radius, 1e-3);
        crosses.push([[c[0] - arm, c[1]], [c[0] + arm, c[1]]]);
        crosses.push([[c[0], c[1] - arm], [c[0], c[1] + arm]]);
        holeCount++;
      }
      const c0 = drawnAt(g.holes[0].centre);
      const at: [number, number] = [c0[0], minY - pad * (gi + 1)];
      callouts.push({ text: g.text, at, leader: [c0, at] });
    });
    return { crosses, callouts, holeCount };
  };
  const holeDimensions = options.holeDimensions?.length && source.kind === "brep" ? holeDimensionPlanner(options.holeDimensions, holeGroups.flatMap((g) => g.holes)) : undefined;
  /** Dimensions of the hole centres seen end-on in one orthographic view. */
  const holeDimensionsFor = (
    view: DrawingSheetOptions["views"][number],
    basis: ReturnType<typeof viewBasis>,
    visible: Array<[[number, number], [number, number]]>,
    marks: HoleMarksInput | undefined,
    broken: BrokenView | undefined
  ): HoleDimensionsInput[] =>
    holeDimensions && isOrthographic(view.direction)
      ? holeDimensions.forView({ name: view.name, forward: basis.forward, project: (p) => project3(p, basis), broken }, visible, {
          segments: marks?.callouts.map((c) => c.leader) ?? [],
          labels: marks?.callouts.map((c) => ({ at: c.at, width: c.text.length * 0.6 * SHEET.cellTextHeight, height: SHEET.cellTextHeight })) ?? [],
        })
      : [];
  const positions = mesh.positions;
  const triangleCount = Math.floor(mesh.indices.length / 3);
  if (triangleCount === 0) warnings.push("The source produced no triangles — the sheet is empty.");
  const layerFilter = options.layerFilter ?? [];
  if (layerFilter.length > 0 && source.kind !== "brep") {
    throw new Error("Layer filtering in drawing exports is B-rep only in this version — mesh sources draw unfiltered.");
  }

  const annotations = (options.annotations ?? []).filter((a) => !a.symbol);
  // Dimensions and symbols belong to the assembled model.
  const assembled = options.views.flatMap((v, i) => (v.exploded ? [] : [i]));
  const assignment: number[][] = options.views.map(() => []);
  assignDimensionsToViews(annotations, assembled.map((i) => options.views[i])).forEach((list, k) => (assignment[assembled[k]] = list));
  if (annotations.length > 0 && assembled.length === 0) warnings.push("Every view is exploded — the dimensions are left out.");
  if (layerFilter.length > 0 && assembled.length < options.views.length) {
    throw new Error("Exploded views and layer filters cannot be combined — omit layers to draw the exploded view, or omit it to draw filtered layers.");
  }
  const modelDiag = diagonalOf(positions);
  const glyphScale = annotations.length > 0 ? modelDiag : 0;
  const hiddenLines = options.hiddenLines ?? true;

  // Named sections and in-place view cuts are validated by
  // `resolveSheetSettings` on the tool path; the kernel entry validates
  // defensively so a direct pipeline call gets the same contract.
  const rawSections = options.sections ?? [];
  const inPlacePlanes = options.views.map((v) => v.sectionPlane);
  const hasSections = rawSections.length > 0 || inPlacePlanes.some((p) => p !== undefined);
  if (hasSections && layerFilter.length > 0) {
    throw new Error("Sections and layer filters cannot be combined in this version — omit layers to draw a section, or omit sections to draw filtered layers.");
  }
  const matchParentIndex = (name: string): number => {
    const named = resolveNamedView(name);
    if (named) {
      const exact = options.views.findIndex((v) => v.name.toLowerCase() === named.canonical.toLowerCase());
      if (exact >= 0) return exact;
    }
    return options.views.findIndex((v) => v.name.toLowerCase() === name.toLowerCase());
  };
  interface BuiltSection {
    spec: SectionSpec;
    parentIndex: number;
    /** One plane object per cut: `clipFor` is keyed by it. */
    cuts: SectionCut[];
    direction: Vec3;
    stepped?: SteppedSection;
  }
  const builtSections: BuiltSection[] = [];
  const sectionIds = new Set<string>();
  const project3 = (p: readonly [number, number, number], basis: ReturnType<typeof viewBasis>): [number, number] => [
    p[0] * basis.right[0] + p[1] * basis.right[1] + p[2] * basis.right[2],
    -(p[0] * basis.up[0] + p[1] * basis.up[1] + p[2] * basis.up[2]),
  ];
  rawSections.forEach((spec, i) => {
    const where = `sections[${i}]`;
    const id = typeof spec.id === "string" ? spec.id.trim() : "";
    if (!id) {
      warnings.push(`${where} needs a non-empty id — skipped.`);
      return;
    }
    if (sectionIds.has(id)) {
      warnings.push(`Section "${id}" is repeated — drawn once.`);
      return;
    }
    const parentIndex = typeof spec.view === "string" ? matchParentIndex(spec.view) : -1;
    if (parentIndex < 0) {
      warnings.push(`Section "${id}" names view "${typeof spec.view === "string" ? spec.view : ""}" — valid: ${options.views.map((v) => v.name).join(", ")}. Skipped.`);
      return;
    }
    if (options.views[parentIndex].exploded) {
      warnings.push(`Section "${id}" is marked in view "${options.views[parentIndex].name}", which is exploded — choose a view of the assembled model. Skipped.`);
      return;
    }
    const finite = (p: unknown): p is Vec3 => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
    const named = { ...spec, id, label: spec.label?.trim() || id };
    if (spec.points !== undefined) {
      if (!Array.isArray(spec.points) || spec.points.length < 2 || !spec.points.every(finite)) {
        warnings.push(`Section "${id}" needs at least two 3-number points — skipped.`);
        return;
      }
      const parent = options.views[parentIndex];
      let stepped: SteppedSection;
      try {
        stepped = planSteppedSection(spec.points, viewBasis(parent.direction, parent.up), spec.flip === true);
      } catch (err) {
        throw new Error(`Section "${id}" cannot follow its cutting line: ${(err as Error).message}.`);
      }
      sectionIds.add(id);
      builtSections.push({ spec: named, parentIndex, cuts: stepped.steps, direction: stepped.normal, stepped });
      return;
    }
    const { origin, normal, flip } = spec;
    if (!finite(origin) || !finite(normal)) {
      warnings.push(`Section "${id}" needs a 3-number origin and normal, or points — skipped.`);
      return;
    }
    if (normal.every((v) => v === 0)) {
      warnings.push(`Section "${id}" needs a non-zero normal — skipped.`);
      return;
    }
    sectionIds.add(id);
    const plane: SectionPlane = { origin, normal, flip };
    builtSections.push({ spec: named, parentIndex, cuts: [{ plane }], direction: sectionDirection(plane) });
  });
  const clips = new Map<object, ReturnType<typeof clipTrianglesToPlane>>();
  /** Memoised per plane object, so `prefetchDrawings` and the assembly share one clip. */
  const clipFor = (plane: { origin: Vec3; normal: Vec3; flip?: boolean }): ReturnType<typeof clipTrianglesToPlane> => {
    let clipped = clips.get(plane);
    if (!clipped) clips.set(plane, (clipped = clipTrianglesToPlane(positions, mesh.indices, triangleFace, plane)));
    return clipped;
  };
  const cutTolerance = Math.max(1e-9, modelDiag * 1e-7);
  const closedLoops = (cutSegments: Array<[Vec3, Vec3]>, basis: ReturnType<typeof viewBasis>): { loops: Pt2[][]; open: Segment2[] } => {
    const loops: Pt2[][] = [];
    const open: Segment2[] = [];
    for (const chain of buildCutLoops(cutSegments, cutTolerance)) {
      const points = chain.points.map((p) => project3(p, basis));
      if (chain.closed) {
        if (points.length >= 3) loops.push(points);
      } else points.slice(1).forEach((q, i) => open.push([points[i], q]));
    }
    return { loops, open };
  };
  const solidCuts = new Map<object, Array<{ id: string; cutSegments: Array<[Vec3, Vec3]> }>>();
  /** What a plane cuts of each solid. Solids that touch share a line, and chaining them together would lose loops. */
  const cutsOfSolids = (plane: SectionCut["plane"]): Array<{ id: string; cutSegments: Array<[Vec3, Vec3]> }> => {
    let found = solidCuts.get(plane);
    if (!found) {
      const ids = [...new Set(triangleGroupId ?? [])];
      found =
        ids.length > 1
          ? ids.map((id) => {
              const { indices, face } = subsetFor(groupSubset(id));
              return { id, cutSegments: clipTrianglesToPlane(positions, indices, face, plane).cutSegments };
            })
          : [{ id: ids[0] ?? "", cutSegments: clipFor(plane).cutSegments }];
      solidCuts.set(plane, found);
    }
    return found;
  };
  const groupSubsets = new Map<string, LayerDrawSubset>();
  const groupSubset = (id: string): LayerDrawSubset => {
    let found = groupSubsets.get(id);
    if (!found) groupSubsets.set(id, (found = { id, name: id, color: "", faces: [], edges: [], volumes: [id] }));
    return found;
  };
  const loopSides = (loop: Pt2[]): Segment2[] => loop.map((p, i) => [p, loop[(i + 1) % loop.length]]);
  const bandOf = (cut: SectionCut, basis: ReturnType<typeof viewBasis>): [Pt2, number, number] | undefined =>
    cut.band && [project3(cut.band.axis, basis), cut.band.from, cut.band.to];

  /**
   * What is left of the model behind the cut, seen along `direction`, with the
   * cut loops to hatch. A stepped section draws each of its planes between the
   * steps only, so the steps themselves leave no line.
   */
  const drawCut = (
    cuts: readonly SectionCut[],
    name: string,
    basis: ReturnType<typeof viewBasis>,
    direction: Vec3
  ): { visible: Segment2[]; hidden: Segment2[]; section: Pick<SectionCutInput, "loops" | "outline" | "regions"> } => {
    const visible: Segment2[] = [];
    const hidden: Segment2[] = [];
    const loops: Pt2[][] = [];
    const outline: Segment2[] = [];
    let met = false;
    for (const cut of cuts) {
      const clipped = clipFor(cut.plane);
      const solids = cutsOfSolids(cut.plane).map((c) => closedLoops(c.cutSegments, basis));
      const made = { loops: solids.flatMap((c) => c.loops), open: solids.flatMap((c) => c.open) };
      const runs = clipped.indices.length > 0 ? runsFor(clipped.indices, clipped.triangleFace, basis, direction, [], clipped.positions) : { visible: [], hidden: [] };
      // Cut material hides what lies behind it only from its own side.
      const towards = sectionDirection(cut.plane);
      const faces = towards[0] * direction[0] + towards[1] * direction[1] + towards[2] * direction[2] > 1e-9;
      const seen = faces ? hideBehindCut(runs.visible, made.loops) : { visible: runs.visible, hidden: [] };
      const band = bandOf(cut, basis);
      const within = (segments: Segment2[]): Segment2[] => (band ? clipToBand(segments, ...band) : segments);
      const open = within(made.open);
      const kept = band ? made.loops.map((loop) => clipLoopToBand(loop, ...band)).filter((loop) => loop.length >= 3) : made.loops;
      met ||= kept.length > 0 || open.length > 0;
      visible.push(...within(seen.visible), ...open);
      hidden.push(...within([...runs.hidden, ...seen.hidden]));
      loops.push(...kept);
      if (band) outline.push(...within(made.loops.flatMap(loopSides)));
    }
    if (!met) {
      throw new Error(
        cuts[0].band
          ? `Section "${name}" misses the model — none of its cutting segments crosses it, so it was refused rather than drawn empty.`
          : `Section "${name}" misses the model — no triangle crosses its plane, so it was refused rather than drawn empty.`
      );
    }
    return { visible, hidden: dropRepeatedHidden([...visible, ...outline, ...(outline.length > 0 ? [] : loops.flatMap(loopSides))], hidden), section: { loops, ...(cuts[0].band ? { outline } : {}), regions: hatchRegions(cuts, basis), ...(options.cutHatch ? { hatchPattern: options.cutHatch } : {}) } };
  };

  /** The loops of each solid cut, with the pattern that tells it apart. */
  const hatchRegions = (
    cuts: readonly SectionCut[],
    basis: ReturnType<typeof viewBasis>
  ): Array<{ loops: Pt2[][]; hatchPattern: HatchPattern }> | undefined => {
    const hatches = options.partHatches;
    if (!hatches || !triangleGroupId?.length) return undefined;
    const patternOf = new Map<string, HatchPattern>();
    const uses = new Map<string, number>();
    const patternFor = (partIndex: number, part?: { material?: string; hatch?: HatchPattern }): HatchPattern => {
      const own = part?.hatch ?? options.cutHatch;
      if (!options.hatchesDiffer) return own ?? selectSectionHatchPattern();
      if (!own) return selectSectionHatchPattern({ partIndex, material: part?.material });
      const nth = uses.get(own.name) ?? 0;
      uses.set(own.name, nth + 1);
      return turnedHatch(own, nth);
    };
    hatches.forEach((part, partIndex) => {
      const hatchPattern = patternFor(partIndex, part);
      for (const id of part.volumes) if (!patternOf.has(id)) patternOf.set(id, hatchPattern);
    });
    let next = hatches.length;
    return [...new Set(triangleGroupId)].flatMap((groupId) => {
      const hatchPattern = patternOf.get(groupId) ?? patternFor(next++);
      const loops = cuts.flatMap((cut) => {
        const band = bandOf(cut, basis);
        const made = closedLoops(cutsOfSolids(cut.plane).find((c) => c.id === groupId)!.cutSegments, basis).loops;
        return band ? made.map((loop) => clipLoopToBand(loop, ...band)).filter((loop) => loop.length >= 3) : made;
      });
      return loops.length > 0 ? [{ loops, hatchPattern }] : [];
    });
  };

  const inputs: SheetViewInput[] = [];
  const seen = new Set<string>();
  const edgeById = new Map((edgeLines ?? []).map((e) => [e.id, e.positions]));
  const hiddenLineOptions = {
    creaseAngleDeg: options.creaseAngleDeg,
    tangentAngleDeg: tangentAngleForQuality(quality),
  };
  const basisKey = (basis: ReturnType<typeof viewBasis>): string => [...basis.right, ...basis.up, ...basis.forward].join();
  /** Hidden-line results computed ahead by `prefetchDrawings`, by index array and view basis. */
  const prefetched = new Map<Uint32Array, Map<string, HiddenLineResult>>();
  /** Visible/hidden 2D runs of one triangle subset (plus owned edge polylines)
   * in one view — shared by the flat path and each filtered layer below. */
  const runsFor = (
    indices: Uint32Array,
    face: Uint32Array | undefined,
    basis: ReturnType<typeof viewBasis>,
    direction: Vec3,
    extraEdges: string[],
    verts: Float32Array = positions
  ): { visible: Array<[[number, number], [number, number]]>; hidden: Array<[[number, number], [number, number]]> } => {
    let visible: Array<[[number, number], [number, number]]> = [];
    let hidden: Array<[[number, number], [number, number]]> = [];
    if (hiddenLines) {
      const drawing =
        prefetched.get(indices)?.get(basisKey(basis)) ?? hiddenLineDrawing({ positions: verts, indices, triangleFace: face }, basis, hiddenLineOptions);
      for (const w of drawing.warnings) {
        if (!seen.has(w)) warnings.push(w); // the same crease warning for every view is noise
        seen.add(w);
      }
      visible = drawing.visible;
      hidden = drawing.hidden;
    } else {
      const p = (v: number): [number, number] => {
        const x = verts[v * 3], y = verts[v * 3 + 1], z = verts[v * 3 + 2];
        return [
          x * basis.right[0] + y * basis.right[1] + z * basis.right[2],
          -(x * basis.up[0] + y * basis.up[1] + z * basis.up[2]),
        ];
      };
      for (const [a, b] of silhouetteEdges(verts, indices, direction)) {
        const pa = p(a), pb = p(b);
        if ([...pa, ...pb].every(Number.isFinite)) visible.push([pa, pb]);
      }
    }
    // Member edges draw as their own projected polylines (same rule as the
    // single-view filtered path above).
    for (const id of extraEdges) {
      const poly = edgeById.get(id);
      if (!poly) continue;
      let prev: [number, number] | null = null;
      for (let i = 0; i + 2 < poly.length; i += 3) {
        const q: [number, number] = [
          poly[i] * basis.right[0] + poly[i + 1] * basis.right[1] + poly[i + 2] * basis.right[2],
          -(poly[i] * basis.up[0] + poly[i + 1] * basis.up[1] + poly[i + 2] * basis.up[2]),
        ];
        if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) {
          prev = null;
          continue;
        }
        if (prev) visible.push([prev, q]);
        prev = q;
      }
    }
    return { visible, hidden: dropRepeatedHidden(visible, hidden) };
  };
  /** Triangle subset (indices + face ordinals) for one layer's members. */
  const subsets = new Map<LayerDrawSubset, { indices: Uint32Array; face: Uint32Array }>();
  const subsetFor = (sub: LayerDrawSubset, of: Uint32Array = mesh.indices): { indices: Uint32Array; face: Uint32Array } => {
    const known = subsets.get(sub);
    if (known) return known;
    const faces = new Set(sub.faces);
    const volumes = new Set(sub.volumes);
    const kept: number[] = [];
    const keptFace: number[] = [];
    const ids = triangleFaceId ?? [];
    const groups = triangleGroupId ?? [];
    for (let t = 0; t * 3 + 2 < of.length; t++) {
      if (faces.has(ids[t]) || volumes.has(groups[t])) {
        kept.push(of[t * 3], of[t * 3 + 1], of[t * 3 + 2]);
        keptFace.push(triangleFace?.[t] ?? 0);
      }
    }
    const subset = { indices: new Uint32Array(kept), face: new Uint32Array(keptFace) };
    subsets.set(sub, subset);
    return subset;
  };
  const pulledApart = new Map<DrawingSheetView, MovedMesh>();
  /** The moved copy of the model that an exploded view draws. */
  const movedFor = (view: DrawingSheetView): MovedMesh => {
    let moved = pulledApart.get(view);
    if (!moved) pulledApart.set(view, (moved = explodedMesh(positions, mesh.indices, triangleGroupId ?? [], view.exploded!)));
    return moved;
  };
  const isValidPlane = (plane: { origin: Vec3; normal: Vec3 }): boolean =>
    Array.isArray(plane.origin) &&
    plane.origin.length === 3 &&
    plane.origin.every(Number.isFinite) &&
    Array.isArray(plane.normal) &&
    plane.normal.length === 3 &&
    plane.normal.every(Number.isFinite) &&
    plane.normal.some((v) => v !== 0);
  const validPlane = (
    plane: { origin: Vec3; normal: Vec3; flip?: boolean } | undefined,
    owner: string
  ): { origin: Vec3; normal: Vec3; flip?: boolean } | undefined => {
    if (!plane) return undefined;
    if (!isValidPlane(plane)) {
      warnings.push(`${owner} has an invalid section plane — drawn uncut.`);
      return undefined;
    }
    return plane;
  };
  /**
   * Computes the sheet's hidden-line drawings on the compute pool, one job per
   * view, section and layer. Only the slow, pure part moves: the assembly below
   * runs unchanged and in order, and computes in place whatever is missing here,
   * so a bad plane is still reported or refused where it always was.
   */
  const prefetchDrawings = async (): Promise<void> => {
    if (!hiddenLines) return;
    const jobs: Array<HiddenLineJob & { source: Uint32Array }> = [];
    const shared = new Map<object, Float32Array | Uint32Array>();
    const share = <T extends Float32Array | Uint32Array>(values: T): T => {
      if (!shared.has(values)) shared.set(values, shareArray(values));
      return shared.get(values) as T;
    };
    const add = (verts: Float32Array, indices: Uint32Array, face: Uint32Array | undefined, basis: ReturnType<typeof viewBasis>): void => {
      if (indices.length === 0) return;
      const drawn = { positions: share(verts), indices: share(indices), ...(face ? { triangleFace: share(face) } : {}) };
      jobs.push({ kind: "hiddenLine", mesh: drawn, basis, options: hiddenLineOptions, source: indices });
    };
    const addCut = (plane: SectionPlane, basis: ReturnType<typeof viewBasis>): void => {
      const clipped = clipFor(plane);
      add(clipped.positions, clipped.indices, clipped.triangleFace, basis);
    };
    for (const view of options.views) {
      const basis = viewBasis(view.direction, view.up);
      if (layerFilter.length > 0) {
        for (const sub of layerFilter) {
          const { indices, face } = subsetFor(sub);
          add(positions, indices, face, basis);
        }
      } else if (view.exploded) add(movedFor(view).positions, movedFor(view).indices, triangleFace, basis);
      else if (!view.sectionPlane) add(positions, mesh.indices, triangleFace, basis);
      else if (isValidPlane(view.sectionPlane)) addCut(view.sectionPlane, basis);
    }
    for (const { cuts, direction } of builtSections) for (const { plane } of cuts) addCut(plane, viewBasis(direction));
    const triangles = jobs.reduce((n, job) => n + job.source.length / 3, 0);
    const parallel = triangles >= PARALLEL_MIN_TRIANGLES && computePoolAvailable();
    const slices = jobs.map(({ source, ...job }) => {
      const parts = parallel && source.length / 3 <= SLICE_MAX_TRIANGLES ? SLICES_PER_DRAWING : 1;
      return Array.from({ length: parts }, (_, part) => ({ ...job, options: { ...job.options, slice: { part, parts } } }));
    });
    const done = await runComputeJobs(slices.flat(), parallel);
    let at = 0;
    const results = slices.map((s) => joinHiddenLineSlices(done.slice(at, (at += s.length))));
    jobs.forEach((job, i) => {
      const byBasis = prefetched.get(job.source) ?? new Map<string, HiddenLineResult>();
      byBasis.set(basisKey(job.basis as ReturnType<typeof viewBasis>), results[i]);
      prefetched.set(job.source, byBasis);
    });
  };
  await prefetchDrawings();

  const partsList = options.partsList ?? [];
  const wantedView = options.balloonView;
  const explodedIndex = options.views.findIndex((v) => v.exploded);
  const balloonIndex = wantedView ? matchParentIndex(wantedView) : explodedIndex >= 0 ? explodedIndex : options.views.findIndex((v) => !v.sectionPlane);
  if (partsList.length > 0 && balloonIndex < 0) {
    warnings.push(wantedView ? `No view named "${options.balloonView}" on this sheet — the parts list is drawn without balloons.` : "Every view is cut — the parts list is drawn without balloons.");
  }
  /** Where each listed Part's balloon starts in the view, naming those that cannot be seen there. */
  const balloonsFor = (view: (typeof options.views)[number], basis: ReturnType<typeof viewBasis>): Array<{ number: number; anchor: [number, number] }> =>
    partsList.flatMap((part, i) => {
      const own = { id: `part-${i}`, name: part.name, color: "", faces: part.surfaces, edges: [], volumes: part.volumes };
      const shown = view.exploded ? movedFor(view) : { positions, indices: mesh.indices }, indices = subsetFor(own, shown.indices).indices;
      const at = indices.length > 0 ? visiblePoint(shown.positions, shown.indices, indices, view.direction) : undefined;
      if (!at) {
        warnings.push(`Part "${part.name}" cannot be seen in view "${view.name}" — listed without a balloon.`);
        return [];
      }
      return [{ number: i + 1, anchor: project3(at, basis) }];
    });

  // The size of the model as drawn: what stands on a drawing, and the gap of a
  // break, is sized by what the breaks leave.
  const drawnDiag = breaks.length > 0 ? diagonalWithout(positions, breaks) : modelDiag;
  const glyphSize = glyphScale > 0 ? drawnDiag : 0;
  /** Each symbol goes to one uncut view: for an edge where it reads longest and in front, for a face where it shows the most. */
  const symbolsIn = new Map<number, Array<{ on: SymbolOnModel; at: Vec3 }>>();
  const wantedSymbols = symbolsOnModel(options.annotations ?? [], { indices: mesh.indices, triangleFaceId, edgeLines }, warnings);
  const uncut = options.views.map((_, i) => i).filter((i) => !options.views[i].sectionPlane && !options.views[i].exploded);
  const ortho = uncut.filter((i) => isOrthographic(options.views[i].direction));
  for (const on of wantedSymbols) {
    let best: { view: number; score: number; at: Vec3 } | undefined;
    for (const i of ortho.length > 0 ? ortho : uncut) {
      const { direction } = options.views[i];
      let at: Vec3 | undefined;
      let score = 0;
      if (on.edge) {
        at = nearestOnPolyline(on.edge, [...on.source.anchorPoint]);
        score = shownShare(on.edge, direction) + (lineOfSight(positions, mesh.indices, direction).blocked(at) ? 0 : 1);
      } else {
        at = visiblePoint(positions, mesh.indices, on.face!, direction, on.source.anchorPoint);
        score = at ? facingShare(positions, on.face!, direction) : 0;
      }
      if (at && (!best || score > best.score + 1e-6)) best = { view: i, score, at };
    }
    if (best) symbolsIn.set(best.view, [...(symbolsIn.get(best.view) ?? []), { on, at: best.at }]);
    else warnings.push(uncut.length === 0 ? `"${on.name}" is left off: every view is cut or exploded.` : `The face of "${on.name}" cannot be seen in any uncut view — left off.`);
  }
  const shownIn = new Map<BreakSpec, string[]>();
  const broken: Array<BrokenView | undefined> = [];
  /** The lines of each view before it is broken. */
  const whole: Array<{ visible: Segment2[]; hidden: Segment2[] }> = [];
  const breakFor = (name: string, basis: ReturnType<typeof viewBasis>, runs: { visible: Segment2[]; hidden: Segment2[] }): BrokenView | undefined => {
    const own = breaks.filter((b) => b.view === undefined || b.view === name);
    const made = own.length > 0 ? breakView(own, { name, ...basis }, [...runs.visible, ...runs.hidden], drawnDiag * 0.02) : undefined;
    for (const b of made?.applied ?? []) shownIn.set(b, [...(shownIn.get(b) ?? []), name]);
    return made;
  };
  const brokenRuns = (runs: { visible: Segment2[]; hidden: Segment2[] }, by: BrokenView | undefined): { visible: Segment2[]; hidden: Segment2[]; breakLines?: Segment2[] } =>
    by ? { visible: by.segments(runs.visible), hidden: by.segments(runs.hidden), breakLines: by.lines } : runs;
  const brokenCut = <T extends ReturnType<typeof drawCut>["section"]>(section: T, by: BrokenView | undefined): T =>
    by
      ? {
          ...section,
          loops: by.loops(section.loops),
          outline: by.segments(section.outline ?? section.loops.flatMap(loopSides)),
          ...(section.regions ? { regions: section.regions.map((r) => ({ ...r, loops: by.loops(r.loops) })) } : {}),
        }
      : section;
  /** The pins of a view as its breaks move them, without those that end in one. */
  const pinsOf = (i: number, view: (typeof options.views)[number], basis: ReturnType<typeof viewBasis>, by: BrokenView | undefined) => {
    const pins = assignment[i].map((ai) => annotations[ai]).flatMap((pin) => {
      if (!by) return [pin];
      if (![...(pin.linePoints ?? [pin.anchorPoint])].every((p) => by.shows(project3(p, basis)))) {
        warnings.push(`Dimension "${pin.text}" ends in a break of view "${view.name}" — left out.`);
        return [];
      }
      return [{ ...pin, anchorPoint: by.placeModel(pin.anchorPoint), ...(pin.linePoints ? { linePoints: pin.linePoints.map(by.placeModel) } : {}) }];
    });
    const symbols = (symbolsIn.get(i) ?? []).flatMap(({ on, at }): SheetSymbolInput[] => {
      const anchor = project3(at, basis);
      if (by && !by.shows(anchor)) {
        warnings.push(`"${on.name}" points into a break of view "${view.name}" — left out.`);
        return [];
      }
      return [{ symbol: on.source.symbol, text: on.source.text, anchor: by ? by.place(anchor) : anchor, end: on.edge ? "arrow" : "dot" }];
    });
    return {
      ...(pins.length > 0 ? { dimensions: dimensionDrawings(pins, view, glyphSize) } : {}),
      ...(symbols.length > 0 ? { symbols } : {}),
    };
  };

  options.views.forEach((view, i) => {
    const basis = viewBasis(view.direction, view.up);
    if (layerFilter.length > 0) {
      const groups = layerFilter.map((sub) => {
        const { indices, face } = subsetFor(sub);
        return { id: sub.id, name: sub.name, color: sub.color, ...runsFor(indices, face, basis, view.direction, sub.edges) };
      });
      whole[i] = { visible: groups.flatMap((g) => g.visible), hidden: groups.flatMap((g) => g.hidden) };
      const by = (broken[i] = breakFor(view.name, basis, whole[i]));
      inputs.push({
        name: view.name,
        direction: view.direction,
        visible: [],
        hidden: [],
        layerGroups: groups.map((g) => ({ ...g, visible: by?.segments(g.visible) ?? g.visible, hidden: by?.segments(g.hidden) ?? g.hidden })),
        ...(by ? { breakLines: by.lines } : {}),
        ...pinsOf(i, view, basis, by),
      });
      return;
    }
    if (view.exploded) {
      const moved = movedFor(view);
      // An assembly drawing shows what can be seen: hidden lines of parts behind parts say nothing.
      whole[i] = { visible: runsFor(moved.indices, triangleFace, basis, view.direction, [], moved.positions).visible, hidden: [] };
      const { blocked } = lineOfSight(moved.positions, moved.indices, view.direction);
      const trails = trailsOf(positions, mesh.indices, triangleGroupId ?? [], view.exploded).flatMap((t) => visibleStretches(t.points, blocked));
      inputs.push({
        name: view.name,
        labelText: `${view.name} – ${view.exploded.label}`,
        direction: view.direction,
        ...whole[i],
        trails: trails.map(([a, b]): Segment2 => [project3(a, basis), project3(b, basis)]),
        ...(i === balloonIndex && partsList.length > 0 ? { balloons: balloonsFor(view, basis) } : {}),
      });
      return;
    }
    const plane = validPlane(view.sectionPlane, `View "${view.name}"`);
    if (!plane) {
      whole[i] = runsFor(mesh.indices, triangleFace, basis, view.direction, []);
      const by = (broken[i] = breakFor(view.name, basis, whole[i]));
      const runs = brokenRuns(whole[i], by);
      const holeMarks = holeMarksFor(basis, view.direction, runs.visible, by);
      const dimensioned = holeDimensionsFor(view, basis, runs.visible, holeMarks, by);
      inputs.push({
        name: view.name,
        direction: view.direction,
        ...runs,
        ...(holeMarks ? { holeMarks } : {}),
        ...(dimensioned.length > 0 ? { holeDimensions: dimensioned } : {}),
        ...(i === balloonIndex && partsList.length > 0
          ? { balloons: balloonsFor(view, basis).map((b) => ({ ...b, anchor: by?.place(b.anchor) ?? b.anchor })) }
          : {}),
        ...pinsOf(i, view, basis, by),
      });
      return;
    }
    // In-place cut: this view draws the retained half-space, with the cut
    // loops hatched. A miss names the view, like a named section names itself.
    const { section, ...runs } = drawCut([{ plane }], `view "${view.name}"`, basis, view.direction);
    whole[i] = runs;
    const by = (broken[i] = breakFor(view.name, basis, runs));
    inputs.push({
      name: view.name,
      direction: view.direction,
      ...brokenRuns(runs, by),
      section: { id: `view-${view.name}`, label: view.name, ...brokenCut(section, by) },
      ...pinsOf(i, view, basis, by),
    });
  });

  warnings.push(...(holeDimensions?.warnings() ?? []));

  // Named sections, each appended as its own view looking along the plane
  // normal (face-on to the cut) — the same direction the parent mark's
  // arrows point. The parent keeps its full-model runs and gains the
  // cutting-plane mark.
  for (const built of builtSections) {
    const parent = options.views[built.parentIndex];
    const parentInput = inputs[built.parentIndex];
    const parentBasis = viewBasis(parent.direction, parent.up);
    const by = broken[built.parentIndex];
    const label = built.spec.label?.trim() || built.spec.id;
    const bounds = drawingBounds(whole[built.parentIndex].visible, whole[built.parentIndex].hidden, []);
    const drawn = by && drawingBounds(parentInput.visible, parentInput.hidden, []);
    const size = drawn ? Math.max(drawn.maxX - drawn.minX, drawn.maxY - drawn.minY) : undefined;
    const mark = !bounds
      ? null
      : built.stepped
        ? steppedSectionMark(built.stepped, parentBasis, bounds, label, size)
        : cuttingPlaneMark(built.cuts[0].plane, parentBasis, bounds, label, size);
    const placed = mark && by ? moveMark(mark, by) : mark;
    if (placed) parentInput.sectionMarks = [...(parentInput.sectionMarks ?? []), placed];
    else if (mark) warnings.push(`The cutting line of section "${built.spec.id}" lies in a break of view "${parent.name}" — drawn without it.`);
    else {
      warnings.push(
        `Section "${built.spec.id}" is face-on to view "${parent.name}" — drawn without a cutting-plane mark.`
      );
    }
    const basis = viewBasis(built.direction);
    const { section, ...runs } = drawCut(built.cuts, built.spec.id, basis, built.direction);
    const own = breakFor(built.spec.id, basis, runs);
    inputs.push({
      name: `section-${built.spec.id}`,
      labelText: `SECTION ${label}`,
      direction: built.direction,
      ...brokenRuns(runs, own),
      section: { id: built.spec.id, label, ...brokenCut(section, own) },
    });
  }

  for (const spec of breaks) {
    if (!shownIn.has(spec)) {
      warnings.push(`Break ${breakName(spec)} is not drawn: ${spec.view ? `view "${spec.view}" does not show` : "no view along an axis shows"} that stretch of the model.`);
      continue;
    }
    const met = featuresInBreak(
      spec,
      holeGroups.flatMap((g) => g.holes.map((h) => ({ ...h, radius: Math.max(h.radius, (h.counterbore?.diameter ?? 0) / 2, (h.countersink?.diameter ?? 0) / 2) }))),
      edgeLines ?? []
    );
    if (met.length > 0) warnings.push(`Break ${breakName(spec)} cuts or leaves out ${met.slice(0, 4).join(", ")}${met.length > 4 ? ` and ${met.length - 4} more` : ""}.`);
  }

  // Circular magnified detail views cropped from a parent view's projected segments.
  const detailSummaries: Array<{ label: string; parentView: string; magnification: number; segmentCount: number }> = [];
  const rawDetails = options.detailViews ?? [];
  const detailLabels = new Set<string>();
  rawDetails.forEach((spec, i) => {
    const where = `detailViews[${i}]`;
    const label = typeof spec.label === "string" ? spec.label.trim() : "";
    if (!label) {
      warnings.push(`${where} needs a non-empty label — skipped.`);
      return;
    }
    if (detailLabels.has(label)) {
      warnings.push(`Detail view "${label}" is repeated — drawn once.`);
      return;
    }
    const parentIndex = typeof spec.view === "string" ? matchParentIndex(spec.view) : -1;
    if (parentIndex < 0) {
      warnings.push(`Detail view "${label}" names view "${typeof spec.view === "string" ? spec.view : ""}" — valid: ${options.views.map((v) => v.name).join(", ")}. Skipped.`);
      return;
    }
    const parent = options.views[parentIndex];
    const segs: DetailSeg2D[] = [];
    for (const [a, b] of whole[parentIndex].visible) segs.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
    for (const [a, b] of whole[parentIndex].hidden) segs.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], hidden: true });
    let detail: ReturnType<typeof extractDetailView>;
    try {
      detail = extractDetailView(segs, {
        label,
        center: spec.center,
        radius: spec.radius,
        magnification: spec.magnification,
      });
    } catch (err) {
      warnings.push(`Detail view "${label}" failed: ${err instanceof Error ? err.message : String(err)} — skipped.`);
      return;
    }
    if (detail.clippedCount === 0) {
      warnings.push(`Detail view "${label}" circle misses view "${parent.name}" — skipped.`);
      return;
    }
    detailLabels.add(label);
    const vis: Array<[[number, number], [number, number]]> = [];
    const hid: Array<[[number, number], [number, number]]> = [];
    for (const s of detail.segments) {
      const seg: [[number, number], [number, number]] = [[s.x1, s.y1], [s.x2, s.y2]];
      if (s.hidden) hid.push(seg);
      else vis.push(seg);
    }
    inputs.push({
      name: `detail-${detail.label}`,
      labelText: detail.title,
      direction: parent.direction,
      visible: vis,
      hidden: hid,
    });
    detailSummaries.push({
      label: detail.label,
      parentView: parent.name,
      magnification: detail.magnification,
      segmentCount: detail.clippedCount,
    });
  });

  const layout = layoutSheet(inputs, {
    ...(partsList.length > 0
      ? { partsList: partsList.map((p, i) => ({ number: i + 1, name: p.name, quantity: Math.max(1, p.volumes.length), ...(p.material ? { material: p.material } : {}) })) }
      : {}),
    paper: options.paper,
    projection: options.projection,
    scale: options.scale,
    title: options.title,
    unit: "mm",
    date: options.date,
    fields: options.fields,
  });
  warnings.push(...layout.warnings);

  const format = options.format === "dxf" || options.format === "pdf" ? options.format : "svg";
  const content =
    format === "dxf"
      ? sheetDxf(layout, { title: options.title, fitted: await fitSheetArcs(layout) }).dxf
      : format === "pdf"
        ? sheetPdf(sheetSvg(layout, { title: options.title }))
        : sheetSvg(layout, { title: options.title });
  const placedByName = new Map(layout.views.map((v) => [v.name, v]));
  const sections = builtSections.map((built) => {
    const placed = placedByName.get(`section-${built.spec.id}`);
    const label = built.spec.label?.trim() || built.spec.id;
    if (!placed?.section) {
      warnings.push(`Section "${built.spec.id}" produced no drawable geometry and was omitted from the sheet.`);
      return { id: built.spec.id, label, parentView: options.views[built.parentIndex].name, loopCount: 0, hatchLineCount: 0 };
    }
    return {
      id: built.spec.id,
      label,
      parentView: options.views[built.parentIndex].name,
      loopCount: placed.section.loopCount,
      hatchLineCount: placed.section.hatch.length,
    };
  });
  return {
    content,
    format,
    width: layout.width,
    height: layout.height,
    scale: layout.scale,
    scaleLabel: layout.scaleLabel,
    paper: layout.paper,
    projection: layout.projection,
    views: layout.views.map((v) => ({
      name: v.name,
      segmentCount: v.visible.length + (v.layerGroups ?? []).reduce((n, g) => n + g.visible.length, 0),
      hiddenSegmentCount: v.hidden.length + (v.layerGroups ?? []).reduce((n, g) => n + g.hidden.length, 0),
      dimensionCount: v.dimensions?.drawings.length ?? 0,
      ...(v.symbols ? { symbolCount: v.symbols.count } : {}),
      ...(wantCallouts && cylinders ? { holeMarkCount: v.holeMarks?.holeCount ?? 0 } : {}),
      ...(v.section ? { sectionLoopCount: v.section.loopCount } : {}),
    })),
    sections,
    ...(shownIn.size > 0 ? { breaks: [...shownIn].map(([{ axis, from, to }, views]) => ({ axis, from, to, views })) } : {}),
    ...(detailSummaries.length > 0 ? { detailViews: detailSummaries } : {}),
    triangleCount,
    warnings,
  };
}
