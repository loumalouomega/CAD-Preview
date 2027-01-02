import { enumerateEdges, buildEdgeFaceAdjacency, classifyEdgeSmoothness, polylineFromDiscretizer, type EdgeFaceAdjacency, type EnumeratedEdge } from "./edgeEnumeration";
import { surfacePropertiesAdaptive, UnmeasurableShapeError } from "./brepGProp";
import { isOcctException } from "./occtExceptions";
import { DEFAULT_DETAIL_EDGE_AREA_RATIO, isDetailEdgeFacts } from "./detailEdges";
import { TESSELLATION_PRESETS, type TessellationParams } from "./tessellationQuality";

// Re-exported for backward compatibility — `polylineFromDiscretizer` moved to
// `edgeEnumeration.ts` (it's edge/curve-discretization logic, not face
// geometry), but stays part of this file's public surface since it's a
// natural sibling of `extractFaceGeometry` below and existing callers
// (`meshExtract.test.ts`) import it from here.
export { polylineFromDiscretizer };

export interface GeometryBuffers {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/** One face's triangulation plus its stable per-face entity id. */
export interface FaceMesh {
  faceId: string;
  buffers: GeometryBuffers;
}

/** One edge discretized to a polyline plus its stable per-edge entity id. */
export interface EdgeLine {
  edgeId: string;
  /** Consecutive xyz points; pairs (i, i+1) form line segments. */
  positions: Float32Array;
  /** `true` for a tangent continuation between two faces (e.g. a NURBS patch
   * seam on what's conceptually one curved surface) rather than a real
   * feature edge — see `edgeEnumeration.ts`'s `classifyEdgeSmoothness`
   * (roadmap "Display-edge classification, as a flag", closed). Display-only
   * metadata: never affects whether an edge is kept as an entity at all, or
   * its `edge-N` id. */
  smooth: boolean;
  /** `true` for a straight edge between two small faces (fillet-band seams /
   * cosmetic chamfer clutter on analytic bodies) — the opt-in "Hide detail
   * edges" toggle's display-only classification (roadmap "Optional small-detail
   * edge suppression", Phase 1). Computed host-side; never affects `edge-N`. */
  detail: boolean;
  /** The solid it belongs to, in a model with several: its outline moves along
   * when a preview moves the solid. */
  solid?: string;
}

export interface SolidGroup {
  id: string;
  label: string;
  faceCount: number;
  faces: FaceMesh[];
}

/**
 * Minimal duck-type interfaces so extractFaceGeometry can be unit-tested without
 * loading the WASM. The real OCCT objects satisfy these interfaces at runtime.
 */
interface OcctPoint { X(): number; Y(): number; Z(): number; delete(): void; }
interface OcctTriangle { Value(j: 1 | 2 | 3): number; delete(): void; }
interface OcctPolyTriangulation {
  NbNodes(): number;
  NbTriangles(): number;
  Node(i: number): OcctPoint;
  Triangle(i: number): OcctTriangle;
}
interface OcctTrsf { TransformCoord(x: number, y: number, z: number): [number, number, number]; }

/** Bucket capacity for `HashCode`-based shape de-dup (shared by face + vertex dedup; edge dedup has its own copy in `edgeEnumeration.ts`). */
const HASH_UPPER = 1 << 30;

/**
 * Extracts position and index buffers from one OCCT face.
 * Normals are computed on the webview side via computeVertexNormals().
 */
export function extractFaceGeometry(
  tri: OcctPolyTriangulation,
  trsf: OcctTrsf | null,
  isReversed: boolean
): GeometryBuffers {
  const nbNodes = tri.NbNodes();
  const nbTris = tri.NbTriangles();

  const positions = new Float32Array(nbNodes * 3);

  for (let i = 1; i <= nbNodes; i++) {
    const pt = tri.Node(i);
    let x = pt.X(), y = pt.Y(), z = pt.Z();
    pt.delete();
    if (trsf) {
      [x, y, z] = trsf.TransformCoord(x, y, z);
    }
    const base = (i - 1) * 3;
    positions[base] = x;
    positions[base + 1] = y;
    positions[base + 2] = z;
  }

  const indices = new Uint32Array(nbTris * 3);
  for (let i = 1; i <= nbTris; i++) {
    const t = tri.Triangle(i);
    const n1 = t.Value(1) - 1;
    const n2 = t.Value(2) - 1;
    const n3 = t.Value(3) - 1;
    t.delete();
    const base = (i - 1) * 3;
    if (isReversed) {
      indices[base] = n1; indices[base + 1] = n3; indices[base + 2] = n2;
    } else {
      indices[base] = n1; indices[base + 1] = n2; indices[base + 2] = n3;
    }
  }

  return { positions, normals: new Float32Array(0), indices };
}

/** Triangulates one already-`BRepMesh`'d face, or null when it has no triangulation. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function triangulateFace(oc: any, face: any, cleanup: Array<{ delete(): void }>): GeometryBuffers | null {
  const isReversed =
    face.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value;

  const loc = new oc.TopLoc_Location_1();
  cleanup.push(loc);

  const handle = oc.BRep_Tool.Triangulation(face, loc);
  if (handle.IsNull()) return null;

  const tri = handle.get();
  const trsf = loc.IsIdentity() ? null : loc.Transformation();
  if (trsf) cleanup.push(trsf);

  const m = trsf
    ? [
        trsf.Value(1, 1), trsf.Value(1, 2), trsf.Value(1, 3), trsf.Value(1, 4),
        trsf.Value(2, 1), trsf.Value(2, 2), trsf.Value(2, 3), trsf.Value(2, 4),
        trsf.Value(3, 1), trsf.Value(3, 2), trsf.Value(3, 3), trsf.Value(3, 4),
      ]
    : null;

  const trsfAdapter = m
    ? {
        TransformCoord(x: number, y: number, z: number): [number, number, number] {
          return [
            m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11],
          ];
        },
      }
    : null;

  return extractFaceGeometry(tri, trsfAdapter, isReversed);
}

/**
 * Extract face geometry buffers from all faces in `shape` (no BRepMesh call),
 * null for a face without a triangulation.
 *
 * When `claim` is given, every visited face is recorded into `claim.map`
 * (`HashCode` bucket → face handles for later `IsSame` checks) so a later
 * {@link extractFreeFaces} pass can tell which faces are already "owned" by a
 * solid. Those claimed face handles must outlive this single call (they're
 * compared again later), so they're pushed into `claim.cleanup` — the *caller's*
 * longer-lived cleanup array — instead of this function's own, which is deleted
 * when it returns.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractFacesFromShape(
  oc: any,
  shape: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  claim?: { map: Map<number, any[]>; cleanup: Array<{ delete(): void }> }
): (GeometryBuffers | null)[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const results: (GeometryBuffers | null)[] = [];
    const exp = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    cleanup.push(exp);

    for (; exp.More(); exp.Next()) {
      const face = oc.TopoDS.Face_1(exp.Current());
      if (claim) {
        claim.cleanup.push(face);
        const hash = face.HashCode(HASH_UPPER);
        const bucket = claim.map.get(hash);
        if (bucket) bucket.push(face); else claim.map.set(hash, [face]);
      } else {
        cleanup.push(face);
      }

      results.push(triangulateFace(oc, face, cleanup));
    }
    return results;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

/**
 * Faces of the whole `shape` NOT already present in `claimed` (`HashCode` bucket
 * + `IsSame`, matching the de-dup technique {@link extractEdges} already uses).
 * Surfaces standalone 2D profile faces (e.g. `addCircleProfile`/
 * `addRectangleProfile`/`addPolygonProfile`) that live in the model compound
 * alongside real solids — without this, `tessellateByGroup`'s solid-only pass
 * would silently drop them and they'd never become visible/pickable.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractFreeFaces(oc: any, shape: any, claimed: Map<number, any[]>): (GeometryBuffers | null)[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const results: (GeometryBuffers | null)[] = [];
    const exp = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    cleanup.push(exp);

    for (; exp.More(); exp.Next()) {
      const face = oc.TopoDS.Face_1(exp.Current());
      cleanup.push(face);
      const bucket = claimed.get(face.HashCode(HASH_UPPER));
      if (bucket && bucket.some((f) => f.IsSame(face))) continue; // owned by a solid

      results.push(triangulateFace(oc, face, cleanup));
    }
    return results;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

/** Gives every face of `shape` a triangulation, except those OCCT cannot mesh. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function meshShape(oc: any, shape: any, quality: TessellationParams, cleanup: Array<{ delete(): void }>): void {
  const mesh = (part: unknown): void => {
    cleanup.push(new oc.BRepMesh_IncrementalMesh_2(part, quality.linearDeflection, false, quality.angularDeflectionRad, true));
  };
  try {
    mesh(shape);
  } catch (err) {
    if (!isOcctException(err)) throw err;
    // One bad face stops the whole run, so take them one at a time.
    const exp = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    cleanup.push(exp);
    for (; exp.More(); exp.Next()) {
      try { mesh(exp.Current()); } catch (e) { if (!isOcctException(e)) throw e; }
    }
  }
}

/**
 * Tessellates `shape` and groups the result by solid.
 * Falls back to a single "Shape" group when the shape has no solid sub-shapes
 * (e.g. surface/shell models).
 *
 * BRepMesh is run once on the whole shape before face exploration begins.
 *
 * `quality` (default: the `"standard"` preset, byte-for-byte the original
 * hardcoded 0.1/0.5 constants — see `tessellationQuality.ts`) supplies the
 * linear/angular deflection. `isInParallel` is passed as `true`
 * unconditionally, not user-configurable — verified live against the real
 * WASM (not assumed from the roadmap item's own cautious framing) to be
 * both safe (no hang under Node's single-threaded Emscripten, confirmed on
 * a real multi-face STEP model) and meaningfully faster (~2x on a large
 * fixture), so there is no reason to ever run serially.
 *
 * Ids of faces that could not be meshed are appended to `undrawn`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function tessellateByGroup(oc: any, shape: any, quality: TessellationParams = TESSELLATION_PRESETS.standard, undrawn: string[] = []): SolidGroup[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    // An EMPTY compound aborts the WASM module outright inside
    // `BRepMesh_IncrementalMesh_2` — not an OCCT exception `wrapOcctFault`
    // can wrap, but a hard `wasmTable.get(...) is not a function` that
    // poisons the whole instance until `resetOcct()` runs. Probed live and
    // narrowed to exactly this constructor: an empty compound reads back
    // non-null with a valid `TopAbs_COMPOUND` type, the solid explorer walks
    // it (0 solids), and `extractEdges`/`extractVertices` both return `[]`
    // cleanly — only the mesher dies.
    //
    // The threshold is "no sub-shapes at all", NOT "no faces": a compound
    // holding one edge and one vertex (what a blank document looks like the
    // moment the user draws a line before any surface) was probed and the
    // mesher survives it with `IsDone() === true`. So the guard tests for
    // any vertex — every real face/edge/solid carries at least one, and a
    // shape with none has no geometry to tessellate anyway. Returning `[]`
    // is the honest answer, not a degradation.
    //
    // Reachable from "New Blank Model…" (an empty compound IS the source
    // document until the first creation op) and, before this guard, from any
    // op list that reduced an ordinary document to nothing — e.g. a boolean
    // that cuts a solid away entirely, or undoing back past the last op that
    // produced geometry.
    const anyVertex = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_VERTEX,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    const isEmpty = !anyVertex.More();
    anyVertex.delete();
    if (isEmpty) return [];

    meshShape(oc, shape, quality, cleanup);

    const groups: SolidGroup[] = [];

    const solidExp = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_SOLID,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    cleanup.push(solidExp);

    // Global face counter so faceIds are stable across reopen (explorer order is
    // deterministic for an unchanged shape) and unique across the whole model.
    let faceCounter = 0;
    // A face that could not be meshed keeps its number: `collectFaces` counts it.
    const toFaceMeshes = (buffers: (GeometryBuffers | null)[]): FaceMesh[] =>
      buffers.flatMap((b) => {
        const faceId = `face-${faceCounter++}`;
        if (b) return [{ faceId, buffers: b }];
        undrawn.push(faceId);
        return [];
      });

    // Face handles claimed by a solid are recorded here so the free-face pass
    // below (run only when solids exist) can skip them. The claimed handles are
    // pushed into THIS function's `cleanup` (not extractFacesFromShape's own,
    // per-call one) so they stay alive until the free-face IsSame comparisons run.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const claimedMap = new Map<number, any[]>();
    const claim = { map: claimedMap, cleanup };

    let idx = 0;
    for (; solidExp.More(); solidExp.Next()) {
      const solidRef = solidExp.Current();
      const faces = toFaceMeshes(extractFacesFromShape(oc, solidRef, claim));
      groups.push({
        id: `solid-${idx}`,
        label: `Solid ${idx + 1}`,
        faceCount: faces.length,
        faces,
      });
      idx++;
    }

    if (groups.length === 0) {
      // No solids at all — treat every face of the shape as one group (a bare
      // surface/shell model, or a document holding only 2D profile faces).
      const faces = toFaceMeshes(extractFacesFromShape(oc, shape));
      groups.push({ id: "solid-0", label: "Shape", faceCount: faces.length, faces });
    } else {
      // Solids exist — also surface any standalone 2D profile faces (added via
      // addCircleProfile/addRectangleProfile/addPolygonProfile) that aren't owned
      // by any solid, grouped together so they stay visible/pickable (Surf mode)
      // and usable as extrude/revolve/sweep/loft profiles. `collectFaces` in
      // occtOperations.ts mirrors this exact algorithm so face-N ids resolve to
      // the same live face on both the read and edit-replay paths.
      const freeFaces = toFaceMeshes(extractFreeFaces(oc, shape, claimedMap));
      if (freeFaces.length > 0) {
        groups.push({ id: `solid-${idx}`, label: "Sketches", faceCount: freeFaces.length, faces: freeFaces });
      }
    }

    return groups;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

/** Bounding-box centre + diagonal via `Bnd_Box` corners (the bound `CornerMin`/
 * `CornerMax` shape — `Get()` is unbound in this build). A shape without extent
 * gets an infinite diagonal, so nothing counts it as small. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bboxCentreAndDiag(oc: any, s: any, cleanup: Array<{ delete(): void }>): { centre: [number, number, number]; diag: number } {
  const box = new oc.Bnd_Box_1();
  cleanup.push(box);
  oc.BRepBndLib.Add(s, box, false);
  if (box.IsVoid()) return { centre: [0, 0, 0], diag: Infinity }; // CornerMin throws on it
  const mn = box.CornerMin();
  cleanup.push(mn);
  const mx = box.CornerMax();
  cleanup.push(mx);
  const dx = mx.X() - mn.X(), dy = mx.Y() - mn.Y(), dz = mx.Z() - mn.Z();
  return {
    centre: [(mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2],
    diag: Math.hypot(dx, dy, dz),
  };
}

/**
 * Classifies every enumerated edge as a small `detail` edge — see
 * `detailEdges.ts` for the pure criterion. Edges are correlated to adjacent
 * faces by a centre+extent signature grouping (the probe's workaround for
 * pattern-copied solids where `buildEdgeFaceAdjacency`'s `IsSame` lookup can
 * merge repeated instances). Face measures are computed lazily, only for
 * straight 2-face candidates.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function classifyEdgeDetails(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oc: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shape: any,
  edges: EnumeratedEdge[],
  cleanup: Array<{ delete(): void }>,
  adjacency: EdgeFaceAdjacency,
  areaRatio: number = DEFAULT_DETAIL_EDGE_AREA_RATIO
): boolean[] {
  const none = edges.map(() => false);
  if (!(areaRatio > 0) || edges.length === 0) return none;
  const modelDiag = bboxCentreAndDiag(oc, shape, cleanup).diag;
  if (!(modelDiag > 0) || modelDiag === Infinity) return none;

  const sigKeyOf = (edge: unknown): string => {
    const b = bboxCentreAndDiag(oc, edge, cleanup);
    const g = Math.max(modelDiag * 1e-3, 1e-9);
    return (
      `${Math.round(b.centre[0] / g)},${Math.round(b.centre[1] / g)},${Math.round(b.centre[2] / g)}|` +
      `${Math.round(b.diag / g)}`
    );
  };
  const groupsBySig = new Map<string, number[]>();
  for (const bucket of adjacency.edgeFaces.values()) {
    for (const entry of bucket) {
      const k = sigKeyOf(entry.edge);
      let arr = groupsBySig.get(k);
      if (!arr) {
        arr = [];
        groupsBySig.set(k, arr);
      }
      for (const fi of entry.faceIdxs) arr.push(fi);
    }
  }

  const LINE = oc.GeomAbs_CurveType.GeomAbs_Line.value;
  const faceCache = new Map<number, { diag: number; area: number }>();
  const faceMeasure = (fi: number): { diag: number; area: number } => {
    const cached = faceCache.get(fi);
    if (cached) return cached;
    const face = adjacency.faces[fi];
    // A face OCCT cannot measure makes none of its edges a detail.
    const measured = { diag: bboxCentreAndDiag(oc, face, cleanup).diag, area: Infinity };
    try {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      surfacePropertiesAdaptive(oc, face, props);
      measured.area = props.Mass();
    } catch (err) {
      if (!(err instanceof UnmeasurableShapeError)) throw err;
    }
    faceCache.set(fi, measured);
    return measured;
  };

  return edges.map(({ edge }) => {
    const idxs = groupsBySig.get(sigKeyOf(edge));
    if (!idxs || idxs.length !== 2 || idxs[0] === idxs[1]) return false;
    let straight = false;
    try {
      const curve = new oc.BRepAdaptor_Curve_2(edge);
      cleanup.push(curve);
      straight = curve.GetType().value === LINE;
    } catch {
      return false;
    }
    if (!straight) return false;
    const a = faceMeasure(idxs[0]);
    const b = faceMeasure(idxs[1]);
    return isDetailEdgeFacts(
      { straight: true, faceAreaA: a.area, faceAreaB: b.area, faceDiagA: a.diag, faceDiagB: b.diag, modelDiag },
      areaRatio
    );
  });
}

/** The solid of every edge or vertex in `found`. Empty for a model with fewer than two, where nothing moves on its own. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function solidsOf(oc: any, shape: any, kind: "TopAbs_EDGE" | "TopAbs_VERTEX", found: ReadonlyArray<any>, cleanup: Array<{ delete(): void }>): Array<string | undefined> {
  const kinds = oc.TopAbs_ShapeEnum, out: Array<string | undefined> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const solids: any[] = [];
  const each = new oc.TopExp_Explorer_2(shape, kinds.TopAbs_SOLID, kinds.TopAbs_SHAPE);
  cleanup.push(each);
  for (; each.More(); each.Next()) cleanup.push((solids[solids.length] = oc.TopoDS.Solid_1(each.Current())));
  if (solids.length < 2) return out;
  const byHash = new Map<number, number[]>();
  found.forEach((sub, i) => {
    const hash = sub.HashCode(HASH_UPPER), known = byHash.get(hash);
    if (known) known.push(i);
    else byHash.set(hash, [i]);
  });
  solids.forEach((solid, s) => {
    const exp = new oc.TopExp_Explorer_2(solid, kinds[kind], kinds.TopAbs_SHAPE);
    cleanup.push(exp);
    for (; exp.More(); exp.Next()) {
      const sub = exp.Current(), i = (byHash.get(sub.HashCode(HASH_UPPER)) ?? []).find((k) => found[k].IsSame(sub));
      if (i !== undefined) out[i] ??= `solid-${s}`;
    }
  });
  return out;
}

/**
 * Discretizes every unique edge of `shape` to a polyline, tagged `edge-N` by
 * position in `enumerateEdges`' deterministic order — a thin wrapper around
 * `edgeEnumeration.ts`'s shared enumerator, which is also what
 * `occtOperations.ts`'s `collectEdges` calls to resolve an `edge-N` id back
 * to a live edge. See that module's doc comment for why the two paths must
 * never again maintain independent copies of this loop.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function extractEdges(oc: any, shape: any, detailEdgeAreaRatio: number = DEFAULT_DETAIL_EDGE_AREA_RATIO): EdgeLine[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const enumerated = enumerateEdges(oc, shape, cleanup);
    const adjacency = buildEdgeFaceAdjacency(oc, shape, cleanup);
    const smooth = classifyEdgeSmoothness(oc, shape, enumerated, cleanup, adjacency);
    const detail = classifyEdgeDetails(oc, shape, enumerated, cleanup, adjacency, detailEdgeAreaRatio);
    const solid = solidsOf(oc, shape, "TopAbs_EDGE", enumerated.map((e) => e.edge), cleanup);
    return enumerated.map((e, i) => ({ edgeId: `edge-${i}`, positions: e.positions, smooth: smooth[i], detail: detail[i], ...(solid[i] ? { solid: solid[i] } : {}) }));
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

/** One vertex's position plus its stable per-point entity id. */
export interface PointEntity {
  pointId: string;
  /** A single xyz triple (not a polyline — a vertex is always one point). */
  position: [number, number, number];
  /** The solid it belongs to, in a model with several. */
  solid?: string;
}

/**
 * Extracts every unique vertex of `shape` (`TopExp_Explorer` over
 * `TopAbs_VERTEX`, de-duplicated by `HashCode` bucket + `IsSame`, mirroring
 * {@link extractEdges} almost line-for-line). Unlike faces, this is
 * **unconditional over the whole shape** — no "claimed by a solid" pass — so
 * Point mode shows every vertex in the model: original geometry's corners AND
 * user-added standalone points (`addPoint`), exactly how Line mode already
 * shows every edge (original + added). Points are never resolved as operands
 * by any other op, so unlike faces this extraction has no lockstep-pipeline
 * counterpart to keep in sync in `occtOperations.ts` — it's display-only.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function extractVertices(oc: any, shape: any): PointEntity[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const points: PointEntity[] = [], vertices: unknown[] = [];
    const seen = new Map<number, Array<{ IsSame(o: unknown): boolean }>>();

    const exp = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_VERTEX,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    cleanup.push(exp);

    for (; exp.More(); exp.Next()) {
      const vertex = oc.TopoDS.Vertex_1(exp.Current());
      const hash = vertex.HashCode(HASH_UPPER);
      const bucket = seen.get(hash);
      if (bucket && bucket.some((v) => v.IsSame(vertex))) {
        vertex.delete();
        continue;
      }
      cleanup.push(vertex);
      if (bucket) bucket.push(vertex);
      else seen.set(hash, [vertex]);

      const pnt = oc.BRep_Tool.Pnt(vertex);
      points.push({ pointId: `point-${points.length}`, position: [pnt.X(), pnt.Y(), pnt.Z()] });
      vertices.push(vertex);
      pnt.delete();
    }
    solidsOf(oc, shape, "TopAbs_VERTEX", vertices, cleanup).forEach((solid, i) => { if (solid) points[i]!.solid = solid; });
    return points;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}
