import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { faceAreaIndex,
  applyEditsBRep,
  collectSolids,
  collectFaces,
  collectEdges,
  collectVertices,
  bboxCenter,
  bboxDiagonal,
  bboxExtent,
  facePlane,
  faceSurfaceInfo,
  combineSolids,
} from "./occtOperations";
import { faceAreaOps, pairFaceAreas } from "./faceArea";
import type { AddFaceAreaOp } from "./editOps";
import { buildFaceAdjacency } from "./edgeEnumeration";
import { findSimilarFaces, growFaceIds } from "./faceSimilarity";
import { rebindEntities, remapAnnotationEntityIds, remapPartEntityIds, type EntityRebindMatch, type EntitySignature } from "./entityRebind";
import {
  bucketReferenceIds,
  isBindableSelector,
  validateSelectorQuery,
  type SelectorQuery,
} from "./selectorQuery";
import { applyFaceFilter, rankFaces, type FacePredicate, type FilterContext, type FilterableFace } from "./selectorPredicate";
import { induceSelector } from "./selectorInduce";
import { ROLE_LABELS, type OpBucket } from "./opBuckets";
import { TOPOLOGY_CHANGING_OPS } from "./editOps";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "./brepGProp";
import { axisDistance } from "./axisDistance";
import type { CadFormat } from "./fileRouter";
import type { EditOp, Vec3 } from "./editOps";
import type { Annotation, Layer, Part } from "./protocol";

export type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;

/**
 * Human-readable surface classification for a `face-N`, mapped from
 * `GeomAbs_SurfaceType`. **Verified against the live WASM** (brute-force
 * probing, same convention as every other OCCT call in this codebase — see
 * AGENTS.md): `GeomAbs_Plane=0`, `GeomAbs_Cylinder=1`, `GeomAbs_Cone=2`,
 * `GeomAbs_Sphere=3`, `GeomAbs_Torus=4` (confirmed by building a box,
 * cylinder, cone, sphere, and torus via `BRepPrimAPI_Make*` and reading
 * `BRepAdaptor_Surface_2(face,true).GetType().value` off each). The
 * remaining enum members (`BezierSurface=5`, `BSplineSurface=6`,
 * `SurfaceOfRevolution=7`, `SurfaceOfExtrusion=8`, `OffsetSurface=9`,
 * `OtherSurface=10`) were read directly off the enum object rather than
 * built/probed individually — all collapse to `"other"` here since none of
 * this codebase's feature-modeling ops (extrude/revolve/sweep/loft) produce
 * a face type an agent would need to distinguish beyond "not one of the
 * five primitive surface kinds".
 */
export type SurfaceType = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "other";

/**
 * The analytic parameters of a face's underlying surface — the numbers
 * {@link SurfaceType} previously implied but withheld.
 *
 * **Frame and units.** Every point and direction is in the WORLD coordinates
 * of the shape after op replay — the same frame as `bbox`, `center`,
 * `planeOrigin`, and the points `measure`/`measure_exact` report — and every
 * length is in the source file's own units, unconverted, exactly like `bbox`
 * and `area`. Verified against the live WASM under both translation (with
 * `BRepBuilderAPI_Transform`'s copy and location-only modes) and rotation:
 * `BRepAdaptor_Surface` applies the face's own `TopLoc_Location` inside the
 * accessor, so nothing here needs converting. Directions are unit length by
 * construction (`gp_Dir`), but expect ~1e-16 dirt off the axes after a
 * rotation — compare with a tolerance, never `===`.
 *
 * **`axisLocation` is a point ON the axis and nothing more.** It is not the
 * face's centre, not necessarily inside the face's own extent, and not stable
 * across kernels — for a `BRepPrimAPI` cylinder it happens to be the base
 * circle's centre, while for a filleted box edge it landed on the fillet's
 * own axis. Use `axisLocation` + `axisDirection` as the infinite axis line;
 * use `bbox`/`center` for where the face actually is.
 *
 * **Deliberately NOT reported**: whether a cylinder is a hole or a boss. A
 * `gp_Cylinder` is identical for both — the material side lives in the face's
 * `TopAbs_Orientation`, not in its surface — so no field here implies one.
 */
export type SurfaceParams =
  | { kind: "plane"; origin: Vec3; normal: Vec3 }
  | { kind: "cylinder"; radius: number; axisLocation: Vec3; axisDirection: Vec3 }
  | {
      kind: "cone";
      axisLocation: Vec3;
      axisDirection: Vec3;
      /** The cone's radius measured AT `axisLocation` — meaningless without
       * it, which is why `apex` ships alongside as an absolute anchor. The
       * identity `refRadius === |apex - axisLocation| * tan(|semiAngle|)`
       * holds wherever OCCT chooses to put the location. */
      refRadius: number;
      apex: Vec3;
      /** Half-angle in DEGREES (this codebase's convention everywhere — see
       * `ExactMeasureResult.angleDeg` and every `*Deg` op field), converted
       * from OCCT's radians. **Signed, and the sign is load-bearing**: a
       * positive half-angle means the radius GROWS along `axisDirection`.
       * Verified both ways against the live WASM. */
      semiAngleDeg: number;
    }
  | { kind: "sphere"; center: Vec3; radius: number }
  | {
      kind: "torus";
      axisLocation: Vec3;
      axisDirection: Vec3;
      majorRadius: number;
      minorRadius: number;
    };

/** Analytic curve classification of an edge — the edge-side counterpart of
 * {@link SurfaceType}, which had no analogue before. */
export type CurveType = "line" | "circle" | "ellipse" | "hyperbola" | "parabola" | "bezier" | "bspline" | "other";

/** `GeomAbs_CurveType` ordinals. Read symbolically at runtime (never
 * hardcoded) — see {@link curveTypeOf}; this table only names the ordinals
 * OCCT's own enum defines, in its declared order. */
const CURVE_TYPE_BY_VALUE: Record<number, CurveType> = {
  0: "line",
  1: "circle",
  2: "ellipse",
  3: "hyperbola",
  4: "parabola",
  5: "bezier",
  6: "bspline",
};

/** Analytic curve parameters for an edge — the edge-side counterpart of
 * {@link SurfaceParams}. Currently populated for circular edges (`curveType === "circle"`). */
export type CurveParams = {
  kind: "circle";
  center: Vec3;
  axisDirection: Vec3;
  radius: number;
};

export interface EntityFacts {
  entityId: string;
  kind: "solid" | "face" | "edge" | "point";
  bbox: { min: Vec3; max: Vec3; diagonal: number } | null;
  /** Bounding-box centre (via `bboxCenter`) — for an asymmetric shape this is
   * NOT the same point as `get_mass_properties`' area/volume-weighted
   * `centerOfMass`. Use this for "where roughly is X" / as a `measure`
   * anchor; use `get_mass_properties` when the mass-weighted centroid
   * itself is the thing being asked about. */
  center: Vec3;
  /** Solid: boundary (surface) area. Face: the face's own area. Null for
   * edge/point. */
  area: number | null;
  /** Set only for a single edge. */
  length: number | null;
  /** Set only for a planar face; null for non-planar faces and every other kind. */
  normal: Vec3 | null;
  /** Set only for a planar face, beside `normal`: the plane's own origin as
   * OCCT computed it (`gp_Pln.Location()` via `facePlane`) — a point that
   * genuinely lies ON the face's plane, unlike `center` (the bounding-box
   * centre, which is coplanar with a planar face but is not guaranteed to
   * lie on an annular or concave one). Usable directly as `planePoint` for
   * the `section`/`splitByPlane`/`mirror` ops. */
  planeOrigin: Vec3 | null;
  /** Set only for a face. */
  surfaceType: SurfaceType | null;
  /** The analytic parameters behind {@link surfaceType} — radius, axis, cone
   * half-angle, torus radii. Face only, and null for `surfaceType: "other"`
   * (a Bezier/B-spline/swept face has no closed-form parameters to report).
   * When non-null, `surfaceParams.kind === surfaceType` always.
   *
   * `normal`/`planeOrigin` above are projections of the `"plane"` variant,
   * read from the SAME adaptor so they cannot disagree — they predate this
   * field and are kept because Clip ▸ Face and the inspector card consume
   * them directly. Nothing populates them for a curved face: doing so would
   * make Clip ▸ Face silently accept a cylinder and cut on a meaningless
   * plane, in place of the explanatory refusal it gives today. */
  surfaceParams: SurfaceParams | null;
  /** Set only for an edge; null for every other kind. Uses the same
   * `BRepAdaptor_Curve_2(edge).GetType()` call `measureExact`'s `"radius"`
   * kind already exercises against the live WASM, so this needed no new
   * probing — it is a new field on an existing function, not new kernel
   * surface. */
  curveType: CurveType | null;
  /** Analytic parameters for a circular edge (`center`, `axisDirection`, `radius`);
   * null/absent for non-circular edges and non-edge entities. */
  curveParams?: CurveParams | null;
}

export type ExactMeasureKind = "distance" | "edgeLength" | "radius";

export interface ExactMeasureResult {
  kind: ExactMeasureKind;
  value: number;
  /** Set only for `kind: "distance"` — the actual nearest points OCCT found
   * on each shape (not necessarily either entity's centre or an endpoint). */
  fromPoint?: Vec3;
  toPoint?: Vec3;
  /** `kind: "distance"` only — straight-line distance between the two
   * entities' bounding-box centres (the number `measure` reports; included
   * here so one call answers both "how close do they get" and "how far apart
   * are they overall"). */
  centreDistance?: number;
  /** Shortest infinite-axis distance for two cylindrical faces, in mm.
   * Independent of the finite surfaces' minimum distance (`value`). */
  axisDistance?: number;
  /** `kind: "distance"` between two PLANAR faces only — the perpendicular
   * distance between their planes, meaningful exactly when the planes are
   * parallel. Absent when either face is non-planar or the planes aren't
   * parallel. */
  parallelDistance?: number;
  /** `kind: "distance"` between two planar faces only — angle between their
   * (outward-oriented) normal vectors in degrees, `[0, 180]`. Two
   * opposite-facing parallel faces of a solid legitimately read 180; use
   * `parallelDistance`'s presence as the parallelism signal, not this value. */
  angleDeg?: number;
  /** `kind: "distance"` only — which reported number most likely answers
   * "how far apart are these": `"parallel"` when `parallelDistance` was
   * computed (two parallel planar faces — the perpendicular gap is almost
   * always the dimension being asked about), else `"min"`. A fact about
   * which quantity fits the pair's geometry, never a judgment of the value. */
  primary?: "min" | "parallel";
}

export interface MeasureResult {
  from: string;
  to: string;
  fromPoint: Vec3;
  toPoint: Vec3;
  /** Straight-line distance between `fromPoint` and `toPoint`. */
  distance: number;
  /** `toPoint - fromPoint`. */
  delta: Vec3;
  /** Echoed back, as given (not normalized). */
  axis?: Vec3;
  /** `delta · normalize(axis)`, only present when `axis` was given. */
  axisComponent?: number;
}

/** Parses a `solid-N`/`face-N`/`edge-N`/`point-N` id into its live OCCT
 * shape handle, using the same regex-dispatch convention as
 * `massProperties.ts`'s `computeMassProperties`. Throws `Unknown entity id`
 * for an out-of-range index and `Unsupported entity id` for anything else. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveEntity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oc: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shape: any,
  entityId: string,
  cleanup: Array<{ delete(): void }>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): { kind: EntityFacts["kind"]; handle: any } {
  const solidMatch = /^solid-(\d+)$/.exec(entityId);
  if (solidMatch) {
    const solids = collectSolids(oc, shape, cleanup);
    const s = solids[Number(solidMatch[1])];
    if (!s) throw new Error(`Unknown entity id: ${entityId}`);
    return { kind: "solid", handle: s.solid };
  }

  const faceMatch = /^face-(\d+)$/.exec(entityId);
  if (faceMatch) {
    const faces = collectFaces(oc, shape, cleanup);
    const f = faces[Number(faceMatch[1])];
    if (!f) throw new Error(`Unknown entity id: ${entityId}`);
    return { kind: "face", handle: f };
  }

  const edgeMatch = /^edge-(\d+)$/.exec(entityId);
  if (edgeMatch) {
    const edges = collectEdges(oc, shape, cleanup);
    const e = edges[Number(edgeMatch[1])];
    if (!e) throw new Error(`Unknown entity id: ${entityId}`);
    return { kind: "edge", handle: e };
  }

  const pointMatch = /^point-(\d+)$/.exec(entityId);
  if (pointMatch) {
    const vertices = collectVertices(oc, shape, cleanup);
    const v = vertices[Number(pointMatch[1])];
    if (!v) throw new Error(`Unknown entity id: ${entityId}`);
    return { kind: "point", handle: v };
  }

  throw new Error(`Unsupported entity id: ${entityId}`);
}

/** `Bnd_Box` corners + diagonal for `handle` (whole shape, a solid, a face,
 * an edge, or a vertex — `BRepBndLib.Add` accepts any `TopoDS_Shape`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function boundsOf(oc: any, handle: any, cleanup: Array<{ delete(): void }>): { min: Vec3; max: Vec3; diagonal: number } {
  const box = new oc.Bnd_Box_1();
  cleanup.push(box);
  oc.BRepBndLib.Add(handle, box, false);
  const mn = box.CornerMin();
  cleanup.push(mn);
  const mx = box.CornerMax();
  cleanup.push(mx);
  const min: Vec3 = [mn.X(), mn.Y(), mn.Z()];
  const max: Vec3 = [mx.X(), mx.Y(), mx.Z()];
  return { min, max, diagonal: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) };
}

/** Pure helpers for `measureExact`'s additive face-pair fields — trivial, but
 * kept named so the parallelism tolerance reads as intent rather than magic. */
function normalizeVec(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Per-entity geometric facts (bbox, bbox-centre, area/length, planar-face
 * normal + surface type) for one `solid-N`/`face-N`/`edge-N`/`point-N`, via
 * OCCT. Re-parses `bytes` and replays `ops` fresh on every call, exactly
 * like `computeMassProperties` and every other B-rep read path in this
 * codebase — there is no shape/session cache. Deliberately does NOT compute
 * volume/mass/inertia (that's `get_mass_properties`'s job) and deliberately
 * uses the bounding-box centre rather than the mass centroid for `center` —
 * see `EntityFacts.center`'s doc comment.
 */
export async function getEntityFacts(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  entityId: string
): Promise<EntityFacts> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/ef.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    const { kind, handle } = resolveEntity(oc, shape, entityId, cleanup);

    const bbox = boundsOf(oc, handle, cleanup);
    const center = bboxCenter(oc, handle, cleanup);

    let area: number | null = null;
    let length: number | null = null;
    let normal: Vec3 | null = null;
    let planeOrigin: Vec3 | null = null;
    let surfaceType: SurfaceType | null = null;
    let surfaceParams: SurfaceParams | null = null;
    let curveType: CurveType | null = null;
    let curveParams: CurveParams | null = null;

    if (kind === "solid" || kind === "face") {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      surfacePropertiesAdaptive(oc, handle, props);
      area = props.Mass();
    }

    if (kind === "edge") {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      oc.BRepGProp.LinearProperties(handle, props, false, false);
      length = props.Mass();
      const curve = new oc.BRepAdaptor_Curve_2(handle);
      cleanup.push(curve);
      const cTypeVal = curve.GetType().value;
      curveType = CURVE_TYPE_BY_VALUE[cTypeVal] ?? "other";
      if (cTypeVal === oc.GeomAbs_CurveType.GeomAbs_Circle.value) {
        const circ = curve.Circle();
        const ax = circ.Axis();
        const loc = ax.Location();
        const dir = ax.Direction();
        cleanup.push(circ, ax, loc, dir);
        curveParams = {
          kind: "circle",
          center: [loc.X(), loc.Y(), loc.Z()],
          axisDirection: [dir.X(), dir.Y(), dir.Z()],
          radius: circ.Radius(),
        };
      }
    }

    if (kind === "face") {
      // ONE adaptor for both the classification and the parameters — this used
      // to build two (its own, plus `facePlane`'s) on the same face, which also
      // meant a plane's normal had two independent sources that could drift.
      const info = faceSurfaceInfo(oc, handle, cleanup);
      surfaceType = info.type;
      surfaceParams = info.params;
      // Projections of the same read, kept because they are load-bearing for
      // Clip > Face, the inspector card, and existing smoke assertions.
      normal = info.params?.kind === "plane" ? info.params.normal : null;
      planeOrigin = info.params?.kind === "plane" ? info.params.origin : null;
    }

    return {
      entityId,
      kind,
      bbox,
      center,
      area,
      length,
      normal,
      planeOrigin,
      surfaceType,
      surfaceParams,
      curveType,
      curveParams,
    };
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

/**
 * Straight-line distance between two entities' bounding-box centres
 * (`bboxCenter` — same "not the mass centroid" caveat as `getEntityFacts`),
 * plus the signed component of that displacement along an optional `axis`.
 * One parse/replay, both ids resolved against the same live shape.
 */
export async function measureEntities(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  from: string,
  to: string,
  axis?: Vec3
): Promise<MeasureResult> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/ef.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);

    const fromEntity = resolveEntity(oc, shape, from, cleanup);
    const toEntity = resolveEntity(oc, shape, to, cleanup);
    const fromPoint = bboxCenter(oc, fromEntity.handle, cleanup);
    const toPoint = bboxCenter(oc, toEntity.handle, cleanup);
    const delta: Vec3 = [toPoint[0] - fromPoint[0], toPoint[1] - fromPoint[1], toPoint[2] - fromPoint[2]];
    const distance = Math.hypot(delta[0], delta[1], delta[2]);

    const result: MeasureResult = { from, to, fromPoint, toPoint, distance, delta };
    if (axis) {
      const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
      const unit: Vec3 = [axis[0] / len, axis[1] / len, axis[2] / len];
      result.axis = axis;
      result.axisComponent = delta[0] * unit[0] + delta[1] * unit[1] + delta[2] * unit[2];
    }
    return result;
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

/**
 * Exact B-rep-precision measurement — a host round trip an agent (or, via
 * `measureExactRequest`, the interactive webview Measure tool) opts into on
 * top of the always-available, instant client-side triangulated
 * approximation (`src/webview/measurement.ts`, tied to `meshExtract.ts`'s
 * 0.1 tessellation deflection). Reuses `resolveEntity` (this file) for id
 * resolution, so it accepts the same `solid-N`/`face-N`/`edge-N`/`point-N`
 * ids every other entity-facts path does.
 *
 * **`kind: "distance"`** — the true minimum distance between two arbitrary
 * shapes (point/edge/face/solid, any combination), via
 * `BRepExtrema_DistShapeShape`. **Verified against the live WASM** (brute-
 * force probing, the usual convention): only 3 constructor overloads exist
 * in this binding — `_1` (0 args), `_2` (4 args), `_3` (5 args); calling `_1`
 * or `_2`/`_3` directly with `(shape1, shape2)` throws an argument-count
 * error (their real params are `(shape1, shape2, extFlag, extAlgo[,
 * deflection])`, and guessing the `Extrema_ExtFlag`/`Extrema_ExtAlgo` enum
 * values felt riskier than the alternative that's guaranteed to hit the same
 * defaults: construct with `_1()` (0 args) and call `.LoadS1(shape1)` →
 * `.LoadS2(shape2)` → `.Perform()` — confirmed working end-to-end on a real
 * box-vs-cylinder pair, returning a genuine geometric distance (not a bbox
 * approximation) and nearest points that land exactly where hand-computed
 * geometry predicts. `.IsDone()` gates a real, non-degenerate result;
 * `.Value()` is the distance; `.PointOnShape1(1)`/`.PointOnShape2(1)` (1
 * = first solution — `BRepExtrema_DistShapeShape` supports multiple
 * equidistant solutions in general, but this feature only ever wants "a"
 * nearest-point pair) return `gp_Pnt`-like handles for the actual nearest
 * points OCCT found — NOT necessarily either entity's centre, an endpoint,
 * or any point a user could have picked, which is exactly the extra
 * precision a triangulated approximation can't give.
 *
 * **MAX distance (roadmap "Richer exact measurement", closed as
 * probed-and-unavailable)** — the roadmap asked for minimum AND maximum
 * separation. Probed against the live WASM, both candidate kernel paths are
 * genuinely dead in this build, recorded here so neither is re-proposed:
 * (1) `BRepExtrema_DistanceSS` (green in the manifest) — its usable 7-arg
 * constructor `(S1, S2, Bnd_Box, Bnd_Box, dst, Extrema_ExtFlag,
 * Extrema_ExtAlgo)` constructs but NEVER computes (no `Perform` method
 * exists; `IsDone()` stays false and `DistValue()` echoes the `dst`
 * early-exit hint verbatim regardless of filled bounding boxes or flag),
 * and its other overloads need `BRepExtrema_ShapeType`, which is NOT bound;
 * (2) `DistShapeShape_2(S1, S2, extFlag, extAlgo)` accepts the (bound!)
 * `Extrema_ExtFlag_MAX` silently but ignores it — always returns the
 * minimum. So this function reports the minimum exactly, plus the additive
 * context fields below; a caller wanting "how far apart overall" has
 * `centreDistance`.
 *
 * **`kind: "edgeLength"`** — reuses the exact `BRepGProp.LinearProperties`
 * call shape `getEntityFacts` above already verified (single-edge only, per
 * that function's own doc comment — never call it over multiple edges).
 *
 * **`kind: "radius"`** — only valid for an edge whose underlying curve is a
 * true circle: `BRepAdaptor_Curve_2(edge).GetType()` compared symbolically
 * against `oc.GeomAbs_CurveType.GeomAbs_Circle.value` (never a hardcoded
 * literal, so this stays correct regardless of the enum's actual numeric
 * value in a given build) — then `.Circle()` returns a `gp_Circ`-like
 * handle, `.Radius()` the exact radius. **Verified end-to-end against the
 * live WASM**, not just that the calls don't throw: a cylinder primitive
 * added via `addCylinder(radius: 3, ...)` and re-measured through this exact
 * path (`apply_edit_ops` → `measure_exact`) resolved its rim edges' radius
 * as exactly `3`, and an unrelated circular edge already present in
 * `bull.stp` resolved to a plausible `2.5399999999998477`. A non-circular
 * edge (line, B-spline, ellipse, …) throws a clear, actionable error rather
 * than silently returning a meaningless "best-fit" number.
 */
export async function measureExact(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  kind: ExactMeasureKind,
  entityIdA: string,
  entityIdB?: string
): Promise<ExactMeasureResult> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/me.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    const a = resolveEntity(oc, shape, entityIdA, cleanup);

    if (kind === "distance") {
      if (!entityIdB) throw new Error('"distance" requires entityIdB');
      const b = resolveEntity(oc, shape, entityIdB, cleanup);
      const dist = new oc.BRepExtrema_DistShapeShape_1();
      cleanup.push(dist);
      dist.LoadS1(a.handle);
      dist.LoadS2(b.handle);
      dist.Perform();
      if (!dist.IsDone()) throw new Error("BRepExtrema_DistShapeShape did not converge for these entities");
      const p1 = dist.PointOnShape1(1);
      cleanup.push(p1);
      const p2 = dist.PointOnShape2(1);
      cleanup.push(p2);
      const result: ExactMeasureResult = {
        kind,
        value: dist.Value(),
        fromPoint: [p1.X(), p1.Y(), p1.Z()],
        toPoint: [p2.X(), p2.Y(), p2.Z()],
      };

      // Additive context fields (roadmap "Richer exact measurement", closed).
      // centreDistance is the number `measure` reports — included so one call
      // answers both "how close do they get" and "how far apart overall".
      const c1 = bboxCenter(oc, a.handle, cleanup);
      const c2 = bboxCenter(oc, b.handle, cleanup);
      result.centreDistance = Math.hypot(c2[0] - c1[0], c2[1] - c1[1], c2[2] - c1[2]);

      // Two planar faces additionally get the angle between their normals and
      // — when the planes are parallel — the perpendicular plane-to-plane gap,
      // which becomes the primary answer for that pair. (MAX distance was the
      // roadmap's other ask; probed and genuinely unavailable in this WASM
      // build — see this function's doc comment.)
      if (a.kind === "face" && b.kind === "face") {
        const surfaceA = faceSurfaceInfo(oc, a.handle, cleanup).params;
        const surfaceB = faceSurfaceInfo(oc, b.handle, cleanup).params;
        if (surfaceA?.kind === "cylinder" && surfaceB?.kind === "cylinder") {
          result.axisDistance = axisDistance(surfaceA.axisLocation, surfaceA.axisDirection, surfaceB.axisLocation, surfaceB.axisDirection);
        }
        const planeA = facePlane(oc, a.handle, cleanup);
        const planeB = facePlane(oc, b.handle, cleanup);
        if (planeA && planeB) {
          const n1 = normalizeVec(planeA.nl);
          const n2 = normalizeVec(planeB.nl);
          const cosAngle = clamp(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2], -1, 1);
          result.angleDeg = Math.acos(cosAngle) * (180 / Math.PI);
          // Parallel within ~1e-6 cosine (~8e-5 degrees): report the
          // perpendicular gap |Δorigin·n̂1| and name it the primary value.
          if (Math.abs(cosAngle) >= 1 - 1e-6) {
            const dx = planeB.pt[0] - planeA.pt[0];
            const dy = planeB.pt[1] - planeA.pt[1];
            const dz = planeB.pt[2] - planeA.pt[2];
            result.parallelDistance = Math.abs(dx * n1[0] + dy * n1[1] + dz * n1[2]);
            result.primary = "parallel";
          }
        }
      }
      result.primary ??= "min";
      return result;
    }

    if (kind === "edgeLength") {
      if (a.kind !== "edge") throw new Error('"edgeLength" requires an edge entity');
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      oc.BRepGProp.LinearProperties(a.handle, props, false, false);
      return { kind, value: props.Mass() };
    }

    // kind === "radius"
    if (a.kind !== "edge") throw new Error('"radius" requires an edge entity');
    const curve = new oc.BRepAdaptor_Curve_2(a.handle);
    cleanup.push(curve);
    if (curve.GetType().value !== oc.GeomAbs_CurveType.GeomAbs_Circle.value) {
      throw new Error("This edge is not a circular arc — radius is only defined for circular edges");
    }
    const circ = curve.Circle();
    cleanup.push(circ);
    return { kind, value: circ.Radius() };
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

export interface InterferenceResult {
  hasOverlap: boolean;
  /** 0 when `hasOverlap` is false (either genuinely no overlap, or one/both
   * sides didn't resolve to any real solid — see `unresolvedA`/`unresolvedB`). */
  overlapVolume: number;
  /** Ids in `a`/`b` that didn't resolve to a real `solid-N` in the current
   * (post-edit-replay) shape — same graceful "skip, don't throw" convention
   * every other unresolved-id path in this codebase already follows. */
  unresolvedA: string[];
  unresolvedB: string[];
  /** Clearance facts — present only when the caller passed `minClearance` AND
   * the operands do not overlap (an overlapping pair has no clearance to
   * report). `clearance` is the exact minimum distance between the two
   * operands (0 for a pair that merely touches); the witnesses are the
   * nearest points OCCT found on each side. */
  clearance?: number;
  witnessA?: Vec3;
  witnessB?: Vec3;
  /** Fact, not a verdict: `clearance <= minClearance` as the caller defined
   * it. `false` also for a pair the bounding-box pre-filter proved is farther
   * apart than `minClearance` without measuring it (no `clearance` then). */
  withinClearance?: boolean;
}

/** The clearance fields shared by {@link InterferenceResult} and
 * {@link InterferencePairResult}. */
interface ClearanceFacts {
  clearance: number;
  witnessA: Vec3;
  witnessB: Vec3;
  withinClearance: boolean;
}

/**
 * Exact minimum distance between two operand shapes with the witness points,
 * via `BRepExtrema_DistShapeShape` — the 0-arg ctor + `LoadS1`/`LoadS2`/
 * `Perform` shape `measureExact` documents as the one that works in this
 * build. Returns `null` when the solver does not converge (reported to the
 * caller as "no clearance facts", never a fabricated number).
 */
function clearanceBetween(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oc: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shapeA: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shapeB: any,
  minClearance: number,
  cleanup: Array<{ delete(): void }>
): ClearanceFacts | null {
  const dist = new oc.BRepExtrema_DistShapeShape_1();
  cleanup.push(dist);
  dist.LoadS1(shapeA);
  dist.LoadS2(shapeB);
  dist.Perform();
  if (!dist.IsDone()) return null;
  const p1 = dist.PointOnShape1(1);
  cleanup.push(p1);
  const p2 = dist.PointOnShape2(1);
  cleanup.push(p2);
  const clearance = dist.Value();
  return {
    clearance,
    witnessA: [p1.X(), p1.Y(), p1.Z()],
    witnessB: [p2.X(), p2.Y(), p2.Z()],
    withinClearance: clearance <= minClearance,
  };
}

/**
 * Interference / clash detection (roadmap item, closed) — reports the
 * overlap volume (if any) between two solid sets, read-only: never mutates
 * or persists anything, just intersects and measures. A natural sibling to
 * `measureEntities`/`measureExact` above and to `compare_models`, reusing
 * two already-verified call shapes wholesale rather than probing anything
 * new — `occtOperations.ts`'s `booleanSolids`/`combineSolids` (the exact
 * "compound the operand's solids together first" framing this function
 * copies for its own `a`/`b` operands, verified via the live `boolean` edit
 * op) for the intersection itself (`BRepAlgoAPI_Common_3(a, b)` →
 * `.IsDone()` → `.Shape()`), and this file's own `volumeOf` (the same
 * `BRepGProp` volume call shape (via `src/brepGProp.ts`'s adaptive wrapper) that `get_mass_properties` uses) for
 * the resulting volume.
 *
 * `a`/`b` are `solid-N` id arrays — a Part with multiple volumes maps
 * directly onto this (the MCP tool layer resolves a Part NAME to its
 * `volumes` array before calling this function; this function itself stays
 * ignorant of Parts entirely, id-array-in, matching every other
 * `collectSolids`-based function in this codebase). An id that doesn't
 * resolve is dropped (reported in `unresolvedA`/`unresolvedB`), never
 * thrown — if that leaves either side with zero resolved solids, or the
 * `BRepAlgoAPI_Common_3` doesn't complete, the result is a clean
 * `hasOverlap: false` / `overlapVolume: 0`, the same "skip gracefully"
 * convention `booleanSolids` itself already follows on replay.
 */
export async function checkInterference(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  a: string[],
  b: string[],
  minClearance?: number
): Promise<InterferenceResult> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/ci.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);

    const solids = collectSolids(oc, shape, cleanup);
    const byId = new Map(solids.map((s) => [s.id, s.solid]));
    const resolvedA = a.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => s != null);
    const resolvedB = b.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => s != null);
    const unresolvedA = a.filter((id) => !byId.has(id));
    const unresolvedB = b.filter((id) => !byId.has(id));

    if (resolvedA.length === 0 || resolvedB.length === 0) {
      return { hasOverlap: false, overlapVolume: 0, unresolvedA, unresolvedB };
    }

    const shapeA = combineSolids(oc, resolvedA, cleanup);
    const shapeB = combineSolids(oc, resolvedB, cleanup);
    const algo = new oc.BRepAlgoAPI_Common_3(shapeA, shapeB);
    cleanup.push(algo);
    // Clearance facts for a pair that does not overlap — only when asked.
    const withClearance = (r: InterferenceResult): InterferenceResult => {
      if (r.hasOverlap || minClearance === undefined) return r;
      const facts = clearanceBetween(oc, shapeA, shapeB, minClearance, cleanup);
      return facts ? { ...r, ...facts } : r;
    };
    if (!algo.IsDone()) {
      return withClearance({ hasOverlap: false, overlapVolume: 0, unresolvedA, unresolvedB });
    }
    const result = algo.Shape();
    cleanup.push(result);
    const overlapVolume = volumeOf(oc, result, cleanup);

    // A degenerate (zero-volume) intersection — e.g. two solids that only
    // touch at a face/edge/point — is reported as no real overlap.
    return withClearance({ hasOverlap: overlapVolume > 1e-9, overlapVolume, unresolvedA, unresolvedB });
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

export interface InterferencePairResult {
  a: string[];
  b: string[];
  hasOverlap: boolean;
  overlapVolume: number;
  unresolvedA: string[];
  unresolvedB: string[];
  /** True when the pair was rejected by the cheap AABB pre-filter without
   * paying for a real boolean — a fact about HOW the result was derived,
   * not a different answer: two strictly-disjoint bounding boxes can never
   * produce a Common_3 volume. Pairs whose boxes merely touch are NOT
   * screened (they go to the real boolean, which resolves a touching-only
   * pair to `hasOverlap: false` exactly like single-pair
   * {@link checkInterference} does). */
  screenedByBbox?: boolean;
  /** True when this pair was NOT evaluated because a caller-supplied
   * work budget (`maxPairs`/`maxBooleans`) was exhausted first. An
   * unchecked pair is explicitly NOT clash-free — `hasOverlap` stays
   * `false` with `overlapVolume` 0 only because no boolean ran. Callers
   * must label partial results as partial, never as "no clashes". */
  unchecked?: boolean;
  /** See {@link InterferenceResult}: present only with `minClearance`, for a
   * pair that does not overlap. A pair the (clearance-inflated) bounding-box
   * pre-filter rejected carries `withinClearance: false` and no `clearance`. */
  clearance?: number;
  witnessA?: Vec3;
  witnessB?: Vec3;
  withinClearance?: boolean;
}

/** Caller-visible work budget for {@link checkInterferenceAll} (roadmap
 * "Bounded assembly interference checks"). Both limits are applied BEFORE
 * expensive computation in deterministic `i<j` enumeration order; the
 * cheap AABB pre-filter still runs for every in-budget pair (and for
 * pairs past the boolean budget — a screened answer costs no boolean,
 * so it is always reported rather than marked unchecked). */
export interface InterferenceAllOptions {
  /** Maximum number of pairs to evaluate (screened or boolean). Remaining
   * pairs in enumeration order are returned as `unchecked: true`. */
  maxPairs?: number;
  /** Maximum number of real `BRepAlgoAPI_Common_3` booleans to run.
   * Screened pairs never consume this budget. Pairs that would need a
   * boolean past the budget are returned as `unchecked: true`. */
  maxBooleans?: number;
  /** Report clearance (exact minimum distance, witness points,
   * `withinClearance`) for every non-overlapping pair, and inflate each
   * group's bounding box by this much before the pre-filter so a near-miss is
   * never screened out as "far apart". A pair's distance query counts against
   * `maxBooleans` like its boolean does, at pair granularity (the budget is
   * checked before a pair starts, so it can be overshot by at most one
   * query). */
  minClearance?: number;
}

export interface InterferenceAllSummary {
  pairs: InterferencePairResult[];
  warnings: string[];
  /** C(n,2) over the groups handed in — always equals `pairs.length`,
   * so the tool-layer `C(n,2)` contract guard keeps holding for both
   * full and partial results. */
  totalPairs: number;
  /** Pairs actually evaluated (screened + boolean). */
  checkedPairs: number;
  /** Pairs decided by the AABB pre-filter without a boolean. */
  screenedPairs: number;
  /** Pairs left unevaluated by the work budget (`unchecked: true` rows). */
  uncheckedCount: number;
}

/**
 * Assembly-wide sibling of {@link checkInterference} (roadmap item, closed):
 * runs the same exact-boolean-volume test over EVERY pair of the caller's
 * solid-id groups in one call — one parse/replay total, not C(n,2) re-parses.
 *
 * Two independent external projects converged on the same shape this
 * implements, so it is built-in from the start rather than deferred as an
 * optimization: HCAD's assembly-wide clash pass, and SindriCAD's own
 * `interference` op, both run a cheap bounding-box reject before any expensive
 * boolean. Each group's extent is the union of its member solids'
 * `bboxExtent`s (`occtOperations.ts`, exported here for exactly this caller),
 * computed once per solid and cached across groups; a pair whose extents are
 * STRICTLY separated on any axis is reported without a boolean
 * (`screenedByBbox: true`). Touching AABBs are deliberately NOT screened —
 * they go to the real boolean so the touching-vs-overlapping distinction
 * stays exactly as authoritative as the single-pair path.
 *
 * The kernel surface is otherwise byte-identical to {@link checkInterference}:
 * `combineSolids` per operand, `BRepAlgoAPI_Common_3(a, b)` → `.IsDone()` →
 * `.Shape()`, adaptive-volume measurement, the `>1e-9` gate against a
 * degenerate touching intersection, and graceful skip on unresolved ids or a
 * non-converging boolean (never thrown). Cost scales O(n²) booleans worst-case;
 * the pre-filter cuts the real cost to only the geometrically-plausible pairs.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function checkInterferencePairsOnShape(
  oc: any,
  shape: any,
  groups: string[][],
  options: InterferenceAllOptions | undefined,
  cleanup: Array<{ delete(): void }>
): InterferenceAllSummary {
  const warnings: string[] = [];
  const pairs: InterferencePairResult[] = [];
  const solids = collectSolids(oc, shape, cleanup);
  // NOTE: byId maps id → the RAW solid handle (s.solid), exactly like
  // checkInterference above — `solid` here IS the TopoDS_Shape.
  const byId = new Map(solids.map((s) => [s.id, s.solid]));

  // Resolve every group's ids once; cache each solid's extent so a solid
  // shared by several groups costs one bbox computation total.
  const extentCache = new Map<string, { min: Vec3; max: Vec3 }>();
  const extentOf = (id: string): { min: Vec3; max: Vec3 } | undefined => {
    let ext = extentCache.get(id);
    if (!ext) {
      const solid = byId.get(id);
      if (solid === undefined) return undefined;
      ext = bboxExtent(oc, solid, cleanup);
      extentCache.set(id, ext);
    }
    return ext;
  };

  interface ResolvedGroup {
    ids: string[];
    handles: unknown[];
    unresolved: string[];
    extent: { min: Vec3; max: Vec3 } | null;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resolved: ResolvedGroup[] = groups.map((group) => {
    const handles: any[] = [];
    const unresolved: string[] = [];
    let min: Vec3 | null = null;
    let max: Vec3 | null = null;
    for (const id of group) {
      const solid = byId.get(id);
      if (solid === undefined) {
        unresolved.push(id);
        continue;
      }
      handles.push(solid);
      const ext = extentOf(id)!;
      if (min === null || max === null) {
        min = [...ext.min];
        max = [...ext.max];
      } else {
        for (let a = 0; a < 3; a++) {
          if (ext.min[a] < min[a]) min[a] = ext.min[a];
          if (ext.max[a] > max[a]) max[a] = ext.max[a];
        }
      }
    }
    if (unresolved.length > 0) {
      warnings.push(`Group [${group.join(", ")}]: unresolved id(s) ${unresolved.join(", ")}.`);
    }
    if (handles.length === 0) {
      warnings.push(
        `Group [${group.join(", ")}] resolved to no solids — all of its pairs report no overlap (same graceful convention as single-pair check_interference).`
      );
      return { ids: [...group], handles, unresolved, extent: null };
    }
    return { ids: [...group], handles, unresolved, extent: { min: min!, max: max! } };
  });

  // With `minClearance` the gap on some axis must exceed it for the pair to
  // be provably farther apart than the caller cares about; 0 reproduces the
  // original strict-disjointness test exactly.
  const minClearance = options?.minClearance;
  const slack = minClearance ?? 0;
  const strictlyDisjoint = (
    a: { min: Vec3; max: Vec3 },
    b: { min: Vec3; max: Vec3 }
  ): boolean =>
    a.max[0] + slack < b.min[0] || b.max[0] + slack < a.min[0] ||
    a.max[1] + slack < b.min[1] || b.max[1] + slack < a.min[1] ||
    a.max[2] + slack < b.min[2] || b.max[2] + slack < a.min[2];

  // Bounded work budget (roadmap "Bounded assembly interference checks"):
  // deterministic i<j enumeration order; maxPairs caps evaluated pairs,
  // maxBooleans caps real booleans (screened pairs are free and always
  // reported, even past the boolean budget). Unexhausted callers see
  // byte-identical behavior to before this feature (no options).
  const rawMaxPairs = options?.maxPairs;
  const rawMaxBooleans = options?.maxBooleans;
  const maxPairs =
    rawMaxPairs === undefined ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(rawMaxPairs));
  const maxBooleans =
    rawMaxBooleans === undefined ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(rawMaxBooleans));
  const bounded = Number.isFinite(maxPairs) || Number.isFinite(maxBooleans);
  let booleansUsed = 0;
  let evaluatedPairs = 0;

  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const gi = resolved[i];
      const gj = resolved[j];
      const base = { unresolvedA: gi.unresolved, unresolvedB: gj.unresolved };
      if (evaluatedPairs >= maxPairs) {
        pairs.push({ a: gi.ids, b: gj.ids, hasOverlap: false, overlapVolume: 0, unchecked: true, ...base });
        continue;
      }
      if (gi.extent === null || gj.extent === null) {
        pairs.push({ a: gi.ids, b: gj.ids, hasOverlap: false, overlapVolume: 0, ...base });
        evaluatedPairs++;
        continue;
      }
      if (strictlyDisjoint(gi.extent, gj.extent)) {
        pairs.push({
          a: gi.ids,
          b: gj.ids,
          hasOverlap: false,
          overlapVolume: 0,
          screenedByBbox: true,
          // Provably farther apart than minClearance on some axis, so the
          // answer to "within clearance?" is known without a distance query.
          ...(minClearance !== undefined ? { withinClearance: false } : {}),
          ...base,
        });
        evaluatedPairs++;
        continue;
      }
      if (booleansUsed >= maxBooleans) {
        pairs.push({ a: gi.ids, b: gj.ids, hasOverlap: false, overlapVolume: 0, unchecked: true, ...base });
        continue;
      }
      const shapeA = combineSolids(oc, gi.handles, cleanup);
      const shapeB = combineSolids(oc, gj.handles, cleanup);
      const algo = new oc.BRepAlgoAPI_Common_3(shapeA, shapeB);
      cleanup.push(algo);
      booleansUsed++;
      evaluatedPairs++;
      // Clearance facts for a pair that does not overlap. The distance
      // query is a second unit of kernel work for the pair, so it is charged
      // to the same budget (the budget is checked before a pair starts, so
      // it is overshot by at most this one query).
      const clearanceFacts = (): Partial<ClearanceFacts> => {
        if (minClearance === undefined) return {};
        booleansUsed++;
        return clearanceBetween(oc, shapeA, shapeB, minClearance, cleanup) ?? {};
      };
      if (!algo.IsDone()) {
        pairs.push({ a: gi.ids, b: gj.ids, hasOverlap: false, overlapVolume: 0, ...clearanceFacts(), ...base });
        continue;
      }
      const resultShape = algo.Shape();
      cleanup.push(resultShape);
      const overlapVolume = volumeOf(oc, resultShape, cleanup);
      // Same degenerate-touching gate as checkInterference above.
      const hasOverlap = overlapVolume > 1e-9;
      pairs.push({
        a: gi.ids,
        b: gj.ids,
        hasOverlap,
        overlapVolume,
        ...(hasOverlap ? {} : clearanceFacts()),
        ...base,
      });
    }
  }

  const totalPairs = pairs.length;
  const uncheckedCount = pairs.filter((p) => p.unchecked === true).length;
  const checkedPairs = totalPairs - uncheckedCount;
  const screenedPairs = pairs.filter((p) => p.screenedByBbox === true).length;
  if (bounded && uncheckedCount > 0) {
    const limits: string[] = [];
    if (Number.isFinite(maxPairs)) limits.push(`maxPairs=${maxPairs}`);
    if (Number.isFinite(maxBooleans)) limits.push(`maxBooleans=${maxBooleans} (used ${booleansUsed})`);
    warnings.push(
      `Partial result: ${uncheckedCount} of ${totalPairs} pair(s) unchecked (${limits.join(", ")}). ` +
        `Unchecked pairs are NOT clash-free — re-run with a larger budget or an explicit parts subset.`
    );
  }

  return { pairs, warnings, totalPairs, checkedPairs, screenedPairs, uncheckedCount };

}

export async function checkInterferenceAll(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  groups: string[][],
  options?: InterferenceAllOptions
): Promise<InterferenceAllSummary> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/cia.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    return checkInterferencePairsOnShape(oc, shape, groups, options, cleanup);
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

export interface InterferenceAllPosesSummary {
  /** One per pose, in input order; each is the same shape as checkInterferenceAll. */
  poses: InterferenceAllSummary[];
}

/**
 * Pose-swept sibling of {@link checkInterferenceAll}: parses and replays the
 * base source ONCE, then applies each pose's appended rotate/translate ops to
 * that in-memory base shape and runs the full pair check per pose. A 20-pose
 * sweep on a large assembly otherwise pays 20 full STEP parses; the per-pose
 * work here is only the cheap rigid transform(s) plus the bounded booleans.
 * Poses are applied to the pristine base shape each time (never compounded).
 */
export async function checkInterferenceAllOverPoses(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  poseOps: EditOp[][],
  groups: string[][],
  options?: InterferenceAllOptions
): Promise<InterferenceAllPosesSummary> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/cbp.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const base = applyEditsBRep(oc, baseShape, ops, cleanup);
    const poses: InterferenceAllSummary[] = [];
    for (const pose of poseOps) {
      const poseCleanup: Array<{ delete(): void }> = [];
      try {
        const posed = applyEditsBRep(oc, base, pose, poseCleanup);
        poses.push(checkInterferencePairsOnShape(oc, posed, groups, options, poseCleanup));
      } finally {
        for (let i = poseCleanup.length - 1; i >= 0; i--) {
          try {
            poseCleanup[i].delete();
          } catch {
            /* ignore */
          }
        }
      }
    }
    return { poses };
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


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function areaOf(oc: any, handle: any, cleanup: Array<{ delete(): void }>): number {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  surfacePropertiesAdaptive(oc, handle, props);
  return props.Mass();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lengthOf(oc: any, handle: any, cleanup: Array<{ delete(): void }>): number {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  oc.BRepGProp.LinearProperties(handle, props, false, false);
  return props.Mass();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function volumeOf(oc: any, handle: any, cleanup: Array<{ delete(): void }>): number {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  volumePropertiesAdaptive(oc, handle, props);
  return props.Mass();
}

/**
 * Bulk sibling of `resolveEntity` above — instead of resolving ONE caller-
 * given id, enumerates EVERY solid/face/edge/point in `shape` and returns a
 * geometric fingerprint (`EntitySignature`, `entityRebind.ts`) for each, in
 * the SAME deterministic order (`collectSolids`/`collectFaces`/
 * `collectEdges`/`collectVertices`, `occtOperations.ts`) that assigns
 * `solid-N`/`face-N`/`edge-N`/`point-N` ids elsewhere in this codebase — so
 * an index `i` here IS the entity's real id. Feeds `rebindEntities()`
 * (`entityRebind.ts`) for `rebindPartsAcrossOps` below; exported for that
 * function's own unit-free (WASM-required) verification via `npm run
 * mcp:smoke` only, same as every other exported OCCT-touching helper in this
 * file.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function collectAllEntitySignatures(oc: any, shape: any, cleanup: Array<{ delete(): void }>): EntitySignature[] {
  const out: EntitySignature[] = [];
  for (const { id, solid } of collectSolids(oc, shape, cleanup)) {
    out.push({ id, kind: "solid", centre: bboxCenter(oc, solid, cleanup), measure: volumeOf(oc, solid, cleanup) });
  }
  collectFaces(oc, shape, cleanup).forEach((face, i) => {
    out.push({ id: `face-${i}`, kind: "face", centre: bboxCenter(oc, face, cleanup), measure: areaOf(oc, face, cleanup) });
  });
  collectEdges(oc, shape, cleanup).forEach((edge, i) => {
    out.push({ id: `edge-${i}`, kind: "edge", centre: bboxCenter(oc, edge, cleanup), measure: lengthOf(oc, edge, cleanup) });
  });
  collectVertices(oc, shape, cleanup).forEach((vertex, i) => {
    const pnt = oc.BRep_Tool.Pnt(vertex);
    cleanup.push(pnt);
    out.push({ id: `point-${i}`, kind: "point", centre: [pnt.X(), pnt.Y(), pnt.Z()], measure: 0 });
  });
  return out;
}

export interface RebindStats {
  /** Ops in `newOps` that were actually topology-changing (the only ones this
   * pass runs a shape-diff for — see `TOPOLOGY_CHANGING_OPS`). */
  considered: number;
  /** Part-entity ids that resolved to a DIFFERENT id after an op (a real
   * rebind, not merely "kept the same string"). */
  rebound: number;
  /** Part-entity ids with no confident geometric match after an op — dropped,
   * the same graceful degradation the tolerant sidecar parser already
   * applies to a genuinely-unresolvable id. */
  dropped: number;
}

/**
 * Best-effort entity-id rebinding across an ARBITRARY op-list change —
 * append, `remove_edit_op` at any index, undo, redo, or Clear — closes the
 * "entity-id drift" gap AGENTS.md documents: a topology-changing op
 * re-tessellates into fresh ids, so a `Part` referencing the old ones used to
 * just lose them. Originally append-only (roadmap "Entity-id drift", first
 * closed); generalized here (roadmap "Extend entity-id rebinding to
 * `remove_edit_op` (and undo/redo)", closed) to handle ANY `oldOps -> newOps`
 * transition, not just a strict-prefix append.
 *
 * **Two strategies, chosen by shape of the change — NOT one uniform
 * algorithm, after a genuine correctness bug was found the hard way against
 * the live WASM.** `oldOps`/`newOps` share a longest common prefix
 * (everything before the first differing op — identical content, nothing to
 * rebind there).
 *
 * - **Pure append** (`oldOps` a strict prefix of `newOps`) or **pure
 *   truncation** (`newOps` a strict prefix of `oldOps` — undo, or Clear
 *   dropping to `[]`): incremental PER-OP stepping, one shape-diff per
 *   topology-changing op, walking forward (append) or backward (truncate)
 *   one op at a time from the common prefix. This is the original
 *   append-only algorithm (and its exact mirror for truncation) — small,
 *   precise geometric deltas at every step, since only ops genuinely being
 *   added or removed from the END of the list are ever involved.
 * - **General change** (anything else — most notably `remove_edit_op`
 *   splicing out of the MIDDLE of the stack, which is neither a pure append
 *   nor a pure truncation): ONE direct whole-shape fingerprint-and-match
 *   between `shape(oldOps)` and `shape(newOps)`, no intermediate steps.
 *   **This is deliberately NOT decomposed into per-op incremental steps —
 *   verified the hard way that doing so is actively WRONG, not just less
 *   precise.** An earlier version tried "unwind `oldOps` down to the common
 *   prefix by popping from the end, then rewind up to `newOps`" (the natural
 *   generalization of the two safe cases above) and it corrupted a real
 *   scenario end-to-end (`npm run mcp:smoke`): removing an EARLIER op
 *   (`addBox`) from `[addBox, addSphere]` while a Part was assigned to the
 *   LATER, entirely-unrelated `addSphere`'s own face. Since `addSphere` sits
 *   at the raw END of `oldOps`, "pop from the end" pops it FIRST — which
 *   means, from the algorithm's narrow per-step view, the sphere doesn't
 *   just move, it **disappears entirely** for the two intermediate steps in
 *   between, and a geometric nearest-neighbor match correctly (from that
 *   narrow view) finds no match for it in a shape where it genuinely isn't
 *   present yet — dropping a Part reference that should never have been
 *   touched at all, since the sphere is identical, unmoved geometry in both
 *   the real `oldOps` and `newOps` shapes. A single direct match between the
 *   two FINAL shapes has no such blind spot: every entity that's actually
 *   unchanged (the common case for anything not near the edit) keeps an
 *   identical fingerprint in both, so nearest-neighbor matches it correctly
 *   regardless of where in the op list the actual change happened to be.
 *   The trade-off accepted for this case: a larger geometric "jump" between
 *   the two shapes than the incremental steps give the safe cases, which
 *   could in principle produce a less confident match right at the entities
 *   the actual change *did* affect — judged the right trade for a
 *   correctness-first MVP over a fancier (and still not obviously complete —
 *   a later op can depend on an earlier removed one's output) common-prefix
 *   *and*-suffix decomposition.
 *
 * Both strategies reuse `collectAllEntitySignatures`/`rebindEntities`/
 * `remapPartEntityIds`; a cheap pre-check (no WASM touched at all) skips the
 * whole function when neither `oldOps` nor `newOps`, from the first
 * differing op onward, contains anything in `TOPOLOGY_CHANGING_OPS` — ids
 * are already stable in that case, so paying for even one shape-diff would
 * be pure waste. Returns the ORIGINAL `parts`/`annotations` arrays (same
 * references) in that case, or when `oldOps`/`newOps` are identical or both
 * `parts` and `annotations` are empty — so callers can cheaply check
 * `result.parts === parts` (and `result.annotations === annotations`) to
 * skip a sidecar write.
 *
 * The match tolerance is `1e-3 * bboxDiagonal(shapeAfter)`, the same
 * tolerance-fraction convention `gmshPartsMap.ts`'s geometric bbox-centre
 * matching and `modelDiff.ts`'s solid matching already established.
 *
 * `annotations` (roadmap "Persisted, topology-anchored annotations", closed)
 * is an OPTIONAL 7th parameter, defaulting to `[]` — it rebinds a persisted
 * `Annotation[]` list through the EXACT SAME shape-diff pass already run for
 * `parts`, reusing the same computed `idMap` at zero extra OCCT cost (an
 * `Annotation` is structurally an `EntityIdBag` too, see its doc comment in
 * `protocol.ts`), rather than requiring a second, independent
 * `readShape`+`applyEditsBRep`+`collectAllEntitySignatures` round trip. Every
 * pre-existing call site is unaffected: omitting the parameter defaults it to
 * `[]`, and `remapPartEntityIds([], idMap)` is a no-op.
 *
 * `layers` (roadmap "Layers, distinct from Parts") is an OPTIONAL 8th
 * parameter on the same terms: layer membership rebinds through the same pass
 * and the same `idMap`, reported via `layerStats`.
 */
export async function rebindPartsAcrossOps(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  oldOps: EditOp[],
  newOps: EditOp[],
  parts: Part[],
  annotations: Annotation[] = [],
  layers: Layer[] = []
): Promise<{ parts: Part[]; annotations: Annotation[]; layers: Layer[]; stats: RebindStats; annotationStats: RebindStats; layerStats: RebindStats }> {
  // A rule-defined Part (a scene selector) was just re-evaluated against the new
  // shape by `resolvePartSelectors`; its answer is authoritative. Remapping it
  // geometrically from the OLD shape would drop a face the rule newly matched
  // (it has no old counterpart), so such Parts sit this pass out.
  const isRule = (p: Part): boolean => p.selector !== undefined && p.selectorOpKind === "scene";
  if (parts.some(isRule)) {
    const rest = parts.filter((p) => !isRule(p));
    const r = await rebindPartsAcrossOps(extensionPath, bytes, format, oldOps, newOps, rest, annotations, layers);
    if (r.parts === rest) return { ...r, parts };
    const remapped = [...r.parts];
    return { ...r, parts: parts.map((p) => (isRule(p) ? p : remapped.shift()!)) };
  }
  const EMPTY_STATS: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  if (parts.length === 0 && annotations.length === 0 && layers.length === 0) {
    return { parts, annotations, layers, stats: EMPTY_STATS, annotationStats: EMPTY_STATS, layerStats: EMPTY_STATS };
  }

  let prefixLen = 0;
  const minLen = Math.min(oldOps.length, newOps.length);
  while (prefixLen < minLen && JSON.stringify(oldOps[prefixLen]) === JSON.stringify(newOps[prefixLen])) prefixLen++;
  if (prefixLen === oldOps.length && prefixLen === newOps.length) {
    return { parts, annotations, layers, stats: EMPTY_STATS, annotationStats: EMPTY_STATS, layerStats: EMPTY_STATS }; // identical — nothing changed
  }
  const hasTopologyChange = (ops: EditOp[]) => ops.some((op) => TOPOLOGY_CHANGING_OPS.has(op.op));
  if (!hasTopologyChange(oldOps.slice(prefixLen)) && !hasTopologyChange(newOps.slice(prefixLen))) {
    return { parts, annotations, layers, stats: EMPTY_STATS, annotationStats: EMPTY_STATS, layerStats: EMPTY_STATS }; // nothing topology-relevant differs
  }

  const oc = await getOcct(extensionPath);
  const tmpName = `/rb.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  let currentParts = parts;
  let currentAnnotations = annotations;
  let currentLayers = layers;
  const stats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  const annotationStats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  const layerStats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };

  /** One diff-and-remap step between two shapes' full op-lists — `from`
   * is where `currentParts` is currently valid, `to` is where they should
   * end up. Fingerprints both fully via `collectAllEntitySignatures` and
   * does one `rebindEntities` match; the caller decides when this is safe
   * to call (see the strategy split in the doc comment above). */
  const diffAndRemap = async (from: EditOp[], to: EditOp[]): Promise<void> => {
    const cleanupFrom: Array<{ delete(): void }> = [];
    const cleanupTo: Array<{ delete(): void }> = [];
    try {
      const shapeFrom = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanupFrom), from, cleanupFrom);
      const oldSigs = collectAllEntitySignatures(oc, shapeFrom, cleanupFrom);

      const shapeTo = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanupTo), to, cleanupTo);
      const newSigs = collectAllEntitySignatures(oc, shapeTo, cleanupTo);

      const size = bboxDiagonal(oc, shapeTo, cleanupTo);
      const toleranceAbs = Math.max(1e-3 * size, 1e-6);
      // A load area follows its edit, whatever its size or place becomes. Kept
      // out of the matching by place, it is never taken for the face around it.
      const oldAreas = faceAreaOps(from), newAreas = faceAreaOps(to);
      const locate = (ops: AddFaceAreaOp[], shape: any, cleanup: Array<{ delete(): void }>): string[] => {
        const faces = ops.length ? collectFaces(oc, shape, cleanup) : [];
        return ops.map((op) => `face-${faceAreaIndex(oc, faces, op, cleanup)}`);
      };
      const oldIds = locate(oldAreas, shapeFrom, cleanupFrom), newIds = locate(newAreas, shapeTo, cleanupTo);
      const followed = pairFaceAreas(oldAreas, newAreas).map(([i, j]) => [oldIds[i]!, newIds[j]!] as [string, string]).filter(([a, b]) => a !== "face--1" && b !== "face--1");
      const others = (sigs: EntitySignature[], ids: string[]): EntitySignature[] => sigs.filter((s) => !ids.includes(s.id));
      const matches = rebindEntities(others(oldSigs, oldIds), others(newSigs, newIds), toleranceAbs);
      const idMap = new Map([...matches.map((m) => [m.oldId, m.newId] as [string, string]), ...followed]);

      // Skip an empty list entirely rather than calling remapPartEntityIds([],
      // idMap) — `[].map()` always returns a NEW array, which would flip the
      // caller-visible reference-equality check (`result.parts === parts`)
      // to "changed" even though there was truly nothing to remap, causing a
      // spurious empty-sidecar write.
      if (currentParts.length > 0) {
        const result = remapPartEntityIds(currentParts, idMap);
        currentParts = result.parts;
        stats.rebound += result.reboundCount;
        stats.dropped += result.droppedCount;
      }
      stats.considered++;

      if (currentAnnotations.length > 0) {
        const annResult = remapAnnotationEntityIds(currentAnnotations, matches, idMap, size);
        currentAnnotations = annResult.parts;
        annotationStats.rebound += annResult.reboundCount;
        annotationStats.dropped += annResult.droppedCount;
      }
      annotationStats.considered++;

      // Layers rebind through the same pass: a `Layer` is structurally an
      // `EntityIdBag` too (see its doc comment in `protocol.ts`), so
      // membership follows topology changes exactly like Part assignments.
      if (currentLayers.length > 0) {
        const layerResult = remapPartEntityIds(currentLayers, idMap);
        currentLayers = layerResult.parts;
        layerStats.rebound += layerResult.reboundCount;
        layerStats.dropped += layerResult.droppedCount;
      }
      layerStats.considered++;
    } finally {
      for (let i = cleanupTo.length - 1; i >= 0; i--) {
        try {
          cleanupTo[i].delete();
        } catch {
          /* ignore */
        }
      }
      for (let i = cleanupFrom.length - 1; i >= 0; i--) {
        try {
          cleanupFrom[i].delete();
        } catch {
          /* ignore */
        }
      }
    }
  };

  /** Per-op-boundary version of `diffAndRemap`, for the incremental
   * strategies below — skips the expensive work entirely when the ONE op
   * that differs between `from`/`to` isn't topology-changing. */
  const step = async (from: EditOp[], to: EditOp[]): Promise<void> => {
    const changedOp = from.length > to.length ? from[from.length - 1] : to[to.length - 1];
    if (!TOPOLOGY_CHANGING_OPS.has(changedOp.op)) return;
    await diffAndRemap(from, to);
  };

  try {
    if (prefixLen === oldOps.length) {
      // Pure append: oldOps is a strict prefix of newOps.
      let cumulative = oldOps;
      for (let i = prefixLen; i < newOps.length; i++) {
        const longer = newOps.slice(0, i + 1);
        await step(cumulative, longer);
        cumulative = longer;
      }
    } else if (prefixLen === newOps.length) {
      // Pure truncation (undo, or Clear): newOps is a strict prefix of oldOps.
      let cumulative = oldOps;
      for (let i = oldOps.length; i > prefixLen; i--) {
        const shorter = oldOps.slice(0, i - 1);
        await step(cumulative, shorter);
        cumulative = shorter;
      }
    } else {
      // General change (e.g. remove_edit_op from the middle) — see doc
      // comment for why this is a single direct match, not incremental steps.
      await diffAndRemap(oldOps, newOps);
    }
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }

  return { parts: currentParts, annotations: currentAnnotations, layers: currentLayers, stats, annotationStats, layerStats };
}

/**
 * Save-time entity-id rebind for Tier 0 Phase 2 (same-format save-in-place).
 * Same geometric matcher as {@link rebindPartsAcrossOps} — but the two shapes
 * live in DIFFERENT files: `oldBytes`+`oldOps` (the pre-save document) vs
 * `newBytes`+`newOps` (the baked file + unbaked tail, usually an empty tail).
 * The single-byte function cannot express this (it replays both op lists
 * against one MEMFS file), so this variant stages two files and matches
 * across them.
 *
 * Deliberately direct-match only (no prefix stepping): with different bases
 * the common op prefix no longer shares geometry, so the incremental
 * strategies would compare unrelated intermediate states. The matching core
 * below is duplicated from `rebindPartsAcrossOps`'s `diffAndRemap`, not
 * shared — the two must stay in lockstep (same `collectAllEntitySignatures`
 * + tolerance-fraction + `remapPartEntityIds` + reference-identity
 * no-op contract).
 */
export async function rebindPartsAcrossSave(
  extensionPath: string,
  oldBytes: Uint8Array,
  oldFormat: BRepFormat,
  oldOps: EditOp[],
  newBytes: Uint8Array,
  newFormat: BRepFormat,
  newOps: EditOp[],
  parts: Part[],
  annotations: Annotation[] = [],
  layers: Layer[] = []
): Promise<{ parts: Part[]; annotations: Annotation[]; layers: Layer[]; stats: RebindStats; annotationStats: RebindStats; layerStats: RebindStats }> {
  const EMPTY_STATS: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  if (parts.length === 0 && annotations.length === 0 && layers.length === 0) {
    return { parts, annotations, layers, stats: EMPTY_STATS, annotationStats: EMPTY_STATS, layerStats: EMPTY_STATS };
  }

  const oc = await getOcct(extensionPath);
  // Short MEMFS paths: this OCCT WASM build has an undocumented ~11-char
  // path-length cliff (see `exportBRep`'s doc comment) — `/rb-old.step`
  // (12 chars) fails STEP read with code 2, so use 8-char names.
  const oldTmpName = `/a.${oldFormat}`;
  const newTmpName = `/b.${newFormat}`;
  oc.FS.writeFile(oldTmpName, oldBytes);
  oc.FS.writeFile(newTmpName, newBytes);

  let currentParts = parts;
  let currentAnnotations = annotations;
  let currentLayers = layers;
  const stats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  const annotationStats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };
  const layerStats: RebindStats = { considered: 0, rebound: 0, dropped: 0 };

  try {
    const cleanupFrom: Array<{ delete(): void }> = [];
    const cleanupTo: Array<{ delete(): void }> = [];
    try {
      const shapeFrom = applyEditsBRep(oc, readShape(oc, oldTmpName, oldFormat, cleanupFrom), oldOps, cleanupFrom);
      const oldSigs = collectAllEntitySignatures(oc, shapeFrom, cleanupFrom);

      const shapeTo = applyEditsBRep(oc, readShape(oc, newTmpName, newFormat, cleanupTo), newOps, cleanupTo);
      const newSigs = collectAllEntitySignatures(oc, shapeTo, cleanupTo);

      const size = bboxDiagonal(oc, shapeTo, cleanupTo);
      const toleranceAbs = Math.max(1e-3 * size, 1e-6);
      const matches = rebindEntities(oldSigs, newSigs, toleranceAbs);
      const idMap = new Map(matches.map((m) => [m.oldId, m.newId]));

      // Same reference-identity no-op contract as `diffAndRemap`: skip an
      // empty list entirely so a no-op never flips to "changed".
      if (currentParts.length > 0) {
        const result = remapPartEntityIds(currentParts, idMap);
        currentParts = result.parts;
        stats.rebound += result.reboundCount;
        stats.dropped += result.droppedCount;
      }
      stats.considered++;

      if (currentAnnotations.length > 0) {
        const annResult = remapAnnotationEntityIds(currentAnnotations, matches, idMap, size);
        currentAnnotations = annResult.parts;
        annotationStats.rebound += annResult.reboundCount;
        annotationStats.dropped += annResult.droppedCount;
      }
      annotationStats.considered++;

      // Layers rebind through the same pass: a `Layer` is structurally an
      // `EntityIdBag` too (see its doc comment in `protocol.ts`), so
      // membership follows topology changes exactly like Part assignments.
      if (currentLayers.length > 0) {
        const layerResult = remapPartEntityIds(currentLayers, idMap);
        currentLayers = layerResult.parts;
        layerStats.rebound += layerResult.reboundCount;
        layerStats.dropped += layerResult.droppedCount;
      }
      layerStats.considered++;
    } finally {
      for (let i = cleanupTo.length - 1; i >= 0; i--) {
        try {
          cleanupTo[i].delete();
        } catch {
          /* ignore */
        }
      }
      for (let i = cleanupFrom.length - 1; i >= 0; i--) {
        try {
          cleanupFrom[i].delete();
        } catch {
          /* ignore */
        }
      }
    }
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (const name of [oldTmpName, newTmpName]) {
      try {
        oc.FS.unlink(name);
      } catch {
        /* ignore */
      }
    }
  }

  return { parts: currentParts, annotations: currentAnnotations, layers: currentLayers, stats, annotationStats, layerStats };
}

export interface BucketSelectorResult {
  /** Current-model `face-N` ids the bucket query resolves to (may be empty —
   * after the rung-2 induced layer narrows the set, or when nothing matched). */
  ids: string[];
  /** Reference (step-local) ids with no confident match in the current shape. */
  unresolved: string[];
  /** Geometric matches behind `ids` — centre distance + measure delta per pair,
   * the same oracle shape `rebindPartsAcrossOps` already reports. A resolved id
   * is trustworthy only with a ~0 `centreDistance`, exactly as the closed
   * entity-rebinding work verifies itself in `npm run mcp:smoke`. Filtered to
   * the surviving ids when the rung-2 induced layer narrows the set, so the
   * oracle always describes exactly what `ids` holds. */
  matches: EntityRebindMatch[];
  /** `false` when rung 1 cannot name the pick (pattern-instance producer) —
   * routed to a future scene-wide predicate rung, never a guessed instance. */
  bindable: boolean;
  reason?: string;
}

/**
 * Bulk exact face facts for the rung-2 induced layer — one `collectFaces`
 * pass plus a `faceSurfaceInfo` + adaptive-area read per requested id, inside
 * the caller's own cleanup arrays (same discipline as every other reader in
 * this file). Only the ids the bucket match already resolved are ever read,
 * so this adds per-candidate adaptor reads to the two replays rung 1 already
 * pays — never a new replay. An id that no longer indexes a live face is
 * skipped (the match already reported it via `unresolved` when it never
 * matched at all; a face lost between the match and this read degrades to
 * absence, never a fabricated fact).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function filterableFactForFace(oc: any, face: any, id: string, cleanup: Array<{ delete(): void }>): FilterableFace {
  const info = faceSurfaceInfo(oc, face, cleanup);
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  surfacePropertiesAdaptive(oc, face, props);
  const params = info.params;
  const radius =
    params?.kind === "cylinder" || params?.kind === "sphere"
      ? params.radius
      : params?.kind === "torus"
        ? params.majorRadius
        : params?.kind === "cone"
          ? params.refRadius
          : null;
  return {
    id,
    area: props.Mass(),
    surfaceType: info.type,
    normal: params?.kind === "plane" ? params.normal : null,
    bbox: bboxExtent(oc, face, cleanup),
    planeOrigin: params?.kind === "plane" ? params.origin : null,
    radius,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function faceFilterableFacts(
  oc: any,
  shape: any,
  ids: string[],
  cleanup: Array<{ delete(): void }>
): FilterableFace[] {
  const faces = collectFaces(oc, shape, cleanup);
  const out: FilterableFace[] = [];
  for (const id of ids) {
    const m = /^face-(\d+)$/.exec(id);
    if (!m) continue;
    const face = faces[parseInt(m[1], 10)];
    if (!face) continue;
    out.push(filterableFactForFace(oc, face, id, cleanup));
  }
  return out;
}

/**
 * Whole-model exact face facts for the rung-3 scene resolver — one
 * `collectFaces` pass plus a `faceSurfaceInfo` + adaptive-area read per face,
 * inside the caller's own cleanup arrays. The sibling of `faceFilterableFacts`
 * above, which indexes only already-resolved ids; this one walks every face
 * because a scene query has no bucket anchor to narrow by. Same cleanup-array
 * discipline, no new OCCT API, no probe.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function allFaceFilterableFacts(oc: any, shape: any, cleanup: Array<{ delete(): void }>): FilterableFace[] {
  return collectFaces(oc, shape, cleanup).map((face, i) => filterableFactForFace(oc, face, `face-${i}`, cleanup));
}

/**
 * Re-executable selectors — the "Selector synthesis" feature, ladder
 * rungs 1–3. The bucket source (`{kind: "bucket", op, role}` — "the faces op
 * N produced in role R") resolves against the CURRENT `ops` list, so a
 * recorded `OpBucket`'s step-local ids never need to be trusted against a
 * newer shape; an optional rung-2 `filter`/`rank` narrows that set by exact
 * current-shape facts ("op 3's `endCap` face with the largest area"). The
 * scene source (`{kind: "scene", filter?, rank?}`) drops the anchor entirely
 * ("the largest planar face in the model") and resolves in a single full
 * replay.
 *
 * Bucket mechanism: replay the prefix `ops[0..op]` with an `opBuckets`
 * collector to re-derive the reference ids (never trusting caller-supplied
 * ids), fingerprint that prefix shape, replay the full list, and match the
 * reference subset via `rebindEntities` at the shared `1e-3 * bboxDiagonal`
 * tolerance — the same match `rebindPartsAcrossOps` uses, at zero new
 * matching code. The returned `matches` ARE the oracle: each carries
 * `centreDistance`/`measureDeltaPct`, so a caller verifies "the SAME entity"
 * by comparing geometry, not by trusting the resolution. The scene path
 * returns `matches: []` — with no reference set there is nothing to match
 * against; the exact facts themselves are the oracle.
 *
 * Ordering is load-bearing: the induced layer filters on CURRENT-shape facts
 * read AFTER the match (rank after resolve), never on prefix-shape facts —
 * the cheaper filter-then-match order would let a dimension edit between the
 * prefix and current states silently promote a face that only matched the old
 * geometry. An induced selection of zero is an honest `ids: []` (the
 * skip-producer precedent), never a fallback to the whole bucket.
 *
 * A producing op that gracefully skipped records no bucket (honest empty,
 * never a fabricated match); a pattern-instance producer is refused via
 * `bindable: false` (the roadmap's bindability gate — a name would be
 * ambiguous across instances; a scene query dissolves this by returning
 * matches across all copies). Malformed queries, bare scene queries, and
 * out-of-range op indices throw (caller-input-shape misuse, failing fast
 * like every other tool).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function allFaceSurfaceParams(oc: any, shape: any, cleanup: Array<{ delete(): void }>): Array<{ id: string; surfaceParams: SurfaceParams | null }> {
  return collectFaces(oc, shape, cleanup).map((face, i) => {
    const info = faceSurfaceInfo(oc, face, cleanup);
    return { id: `face-${i}`, surfaceParams: info.params };
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildFilterContext(
  oc: any,
  shape: any,
  filter: FacePredicate | FacePredicate[] | undefined,
  cleanup: Array<{ delete(): void }>,
  baseDiagonal?: number
): FilterContext {
  const diagonal = baseDiagonal ?? bboxDiagonal(oc, shape, cleanup);
  const leaves = filter === undefined ? [] : Array.isArray(filter) ? filter : [filter];
  const needsAdj = leaves.some((l) => l.kind === "growToAngle");
  const needsSim = leaves.some((l) => l.kind === "similarTo");
  return {
    diagonal,
    ...(needsAdj ? { adjacency: buildFaceAdjacency(oc, shape, cleanup) } : {}),
    ...(needsSim ? { allFaces: allFaceSurfaceParams(oc, shape, cleanup) } : {}),
  };
}

export async function resolveBucketSelector(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  queryRaw: unknown
): Promise<BucketSelectorResult> {
  const query: SelectorQuery | null = validateSelectorQuery(queryRaw);
  if (!query) {
    throw new Error(
      'Invalid selector query — expected {version: 1, source: ({kind: "bucket", op: <op index>, role: <role>} | {kind: "scene", filter?, rank?})}.'
    );
  }

  const oc = await getOcct(extensionPath);
  const tmpName = `/bs.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  // Rung-3 scene resolver: no bucket anchor, so no prefix replay, no
  // reference set, and no geometric match — a single full replay, then the
  // induced layer over whole-model exact facts. The `matches` oracle is
  // meaningless with no reference set (returned empty); the facts themselves
  // are the oracle. `bindable` is always true here by construction — with no
  // producing op there is no instance to be ambiguous across, which is what
  // dissolves (not solves) the pattern-instance problem rung 1 refuses.
  if (query.source.kind === "scene") {
    const cleanup: Array<{ delete(): void }> = [];
    try {
      const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup);
      let survivors = allFaceFilterableFacts(oc, shape, cleanup);
      const { filter, rank } = query.source;
      if (filter !== undefined) survivors = applyFaceFilter(survivors, filter, buildFilterContext(oc, shape, filter, cleanup));
      if (rank !== undefined) survivors = rankFaces(survivors, rank);
      return { ids: survivors.map((f) => f.id), unresolved: [], matches: [], bindable: true };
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

  const opIndex = query.source.kind === "bucket" ? query.source.op : -1;
  if (query.source.kind === "bucket" && opIndex >= ops.length) {
    throw new Error(`Selector query op ${opIndex} is out of range (op list has ${ops.length} ops).`);
  }
  if (!isBindableSelector(ops, query)) {
    return {
      ids: [],
      unresolved: [],
      matches: [],
      bindable: false,
      reason: `Producing op ${opIndex} (${ops[opIndex].op}) is a pattern instance — ambiguous across instances, resolvable via a scene-wide query instead.`,
    };
  }

  const cleanupPrefix: Array<{ delete(): void }> = [];
  const cleanupFull: Array<{ delete(): void }> = [];
  try {
    const prefixOps = ops.slice(0, opIndex + 1);
    const prefixBuckets: OpBucket[] = [];
    const prefixShape = applyEditsBRep(
      oc,
      readShape(oc, tmpName, format, cleanupPrefix),
      prefixOps,
      cleanupPrefix,
      undefined,
      undefined,
      prefixBuckets
    );
    const prefixSigs = collectAllEntitySignatures(oc, prefixShape, cleanupPrefix).filter((s) => s.kind === "face");
    const refIds = bucketReferenceIds(prefixBuckets, query);
    if (refIds.length === 0) {
      return { ids: [], unresolved: [], matches: [], bindable: true };
    }
    const refSet = new Set(refIds);
    const refSigs = prefixSigs.filter((s) => refSet.has(s.id));

    const fullShape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanupFull), ops, cleanupFull);
    const fullSigs = collectAllEntitySignatures(oc, fullShape, cleanupFull).filter((s) => s.kind === "face");

    const toleranceAbs = Math.max(1e-3 * bboxDiagonal(oc, fullShape, cleanupFull), 1e-6);
    const matches = rebindEntities(refSigs, fullSigs, toleranceAbs);
    const matchedOld = new Set(matches.map((m) => m.oldId));
    const unresolved = refIds.filter((id) => !matchedOld.has(id));

    // Rung-2 induced layer (resolve-then-filter — see the doc comment above
    // for why the cheaper reverse order would be wrong). No layer present is
    // the rung-1 path exactly: every matched id survives with its oracle.
    const { filter, rank } = query.source;
    if (filter === undefined && rank === undefined) {
      return { ids: matches.map((m) => m.newId), unresolved, matches, bindable: true };
    }
    const facts = faceFilterableFacts(
      oc,
      fullShape,
      matches.map((m) => m.newId),
      cleanupFull
    );
    const byId = new Map(facts.map((f) => [f.id, f]));
    // A resolved id with no readable fact (lost between match and read)
    // degrades to absence — the same direction as every other graceful skip
    // in this file, never a fabricated predicate evaluation.
    let survivors = matches.filter((m) => byId.has(m.newId));
    if (filter !== undefined) {
      const kept = new Set(applyFaceFilter([...byId.values()], filter, buildFilterContext(oc, fullShape, filter, cleanupFull)).map((f) => f.id));
      survivors = survivors.filter((m) => kept.has(m.newId));
    }
    if (rank !== undefined) {
      const ranked = rankFaces(
        survivors.map((m) => byId.get(m.newId)).filter((f): f is FilterableFace => f !== undefined),
        rank
      );
      const kept = new Set(ranked.map((f) => f.id));
      survivors = survivors.filter((m) => kept.has(m.newId));
    }
    return {
      ids: survivors.map((m) => m.newId),
      unresolved,
      matches: survivors,
      bindable: true,
    };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanupFull.length - 1; i >= 0; i--) {
      try {
        cleanupFull[i].delete();
      } catch {
        /* ignore */
      }
    }
    for (let i = cleanupPrefix.length - 1; i >= 0; i--) {
      try {
        cleanupPrefix[i].delete();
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

export interface SynthesizeResult {
  /** The induced query — `null` when nothing executes to exactly the picked
   * entity (never a guess; `reason` names why). Re-executable through
   * `resolveBucketSelector` and stable across dimension edits that preserve
   * the qualitative facts it was induced from. */
  query: SelectorQuery | null;
  /** Current-model ids the query resolves to (exactly `[entityId]` when
   * `query` is non-null — enforced below, not assumed). */
  ids: string[];
  /** The geometric oracle behind `ids`, filtered to the survivors (same
   * `centreDistance ~ 0` trust rule as `resolveBucketSelector`). */
  matches: EntityRebindMatch[];
  bindable: boolean;
  reason?: string;
}

/**
 * Constant-free-first synthesis — the "Selector synthesis" feature,
 * induction. Turns a picked `entityId` produced by op `opIndex` in `role`
 * into a `SelectorQuery` that re-executes to exactly that entity.
 *
 * Mechanism, in one prefix + one full replay (no second resolve call): the
 * rung-1 front half (prefix replay with `opBuckets` collector → reference
 * ids → full replay → `rebindEntities` match) establishes the CURRENT ids
 * with the geometric oracle; `faceFilterableFacts` builds the search
 * universe from the resolved ids; `induceSelector` searches it
 * constant-free-first; the winner is accepted only if it re-executes to
 * exactly `[entityId]` AND every surviving match has `centreDistance ~ 0`.
 * That conjunction is the live-kernel half of the oracle rule: pure
 * re-execution proves the layer selects the target within this call's facts,
 * the match distances prove those facts are the same geometry (not a
 * coincidental face), and the resolver reads the same deterministic OCCT
 * values on any later call — so no separate re-resolve is needed to close
 * the loop.
 *
 * Honest nulls (all `bindable: true`, all with `reason`): skipped/empty
 * bucket, `entityId` outside the bucket's resolved set, inducer finds no
 * exact query. Pattern producers refuse via `bindable: false` (same gate as
 * `resolveBucketSelector`). Malformed op/role/id shapes throw (caller-input
 * misuse, failing fast like every other tool).
 */
export async function synthesizeSelector(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  opIndex: number,
  role: string,
  entityId: string
): Promise<SynthesizeResult> {
  if (!Number.isInteger(opIndex) || opIndex < 0 || opIndex >= ops.length) {
    throw new Error(`synthesize_selector op ${String(opIndex)} is out of range (op list has ${ops.length} ops).`);
  }
  if (typeof role !== "string" || !(role in ROLE_LABELS)) {
    throw new Error(`synthesize_selector role ${JSON.stringify(role)} is not a known bucket role.`);
  }
  if (typeof entityId !== "string" || !/^(solid|face|edge|point)-\d+$/.test(entityId)) {
    throw new Error(`synthesize_selector entityId ${JSON.stringify(entityId)} is not a positional entity id.`);
  }

  const bare = validateSelectorQuery({ version: 1, source: { kind: "bucket", op: opIndex, role } });
  if (!bare || bare.source.kind !== "bucket") {
    throw new Error(`synthesize_selector op ${opIndex} / role ${JSON.stringify(role)} is not a valid bucket query.`);
  }
  if (!isBindableSelector(ops, bare)) {
    return {
      query: null,
      ids: [],
      matches: [],
      bindable: false,
      reason: `Producing op ${opIndex} (${ops[opIndex].op}) is a pattern instance — ambiguous across instances, resolvable via a scene-wide query instead.`,
    };
  }

  const oc = await getOcct(extensionPath);
  const tmpName = `/ss.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanupPrefix: Array<{ delete(): void }> = [];
  const cleanupFull: Array<{ delete(): void }> = [];
  try {
    const prefixOps = ops.slice(0, opIndex + 1);
    const prefixBuckets: OpBucket[] = [];
    const prefixShape = applyEditsBRep(
      oc,
      readShape(oc, tmpName, format, cleanupPrefix),
      prefixOps,
      cleanupPrefix,
      undefined,
      undefined,
      prefixBuckets
    );
    const prefixSigs = collectAllEntitySignatures(oc, prefixShape, cleanupPrefix).filter((s) => s.kind === "face");
    const refIds = bucketReferenceIds(prefixBuckets, bare);
    if (refIds.length === 0) {
      return { query: null, ids: [], matches: [], bindable: true, reason: `Op ${opIndex} recorded no "${role}" bucket (skipped or faceless op).` };
    }
    const refSet = new Set(refIds);
    const refSigs = prefixSigs.filter((s) => refSet.has(s.id));

    const fullShape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanupFull), ops, cleanupFull);
    const fullSigs = collectAllEntitySignatures(oc, fullShape, cleanupFull).filter((s) => s.kind === "face");

    const toleranceAbs = Math.max(1e-3 * bboxDiagonal(oc, fullShape, cleanupFull), 1e-6);
    const matches = rebindEntities(refSigs, fullSigs, toleranceAbs);
    const byNewId = new Map(matches.map((m) => [m.newId, m]));
    if (!byNewId.has(entityId)) {
      return {
        query: null,
        ids: [],
        matches: [],
        bindable: true,
        reason: `Entity ${entityId} is not among op ${opIndex}'s resolved "${role}" faces — nothing to name.`,
      };
    }
    const universe = faceFilterableFacts(
      oc,
      fullShape,
      matches.map((m) => m.newId),
      cleanupFull
    );
    const query = induceSelector({ op: opIndex, role: bare.source.role, universe, targets: [entityId] });
    if (!query) {
      return { query: null, ids: [], matches: [], bindable: true, reason: `No exact query names ${entityId} within op ${opIndex}'s "${role}" faces.` };
    }
    // Accept only on exact re-execution with a clean oracle: the induced
    // layer must select exactly the picked entity out of this call's own
    // facts, and its match must be geometrically exact.
    const { filter, rank } = query.source.kind === "bucket" ? query.source : { filter: undefined, rank: undefined };
    let survivors = filter !== undefined ? applyFaceFilter(universe, filter) : [...universe];
    if (rank !== undefined) survivors = rankFaces(survivors, rank);
    const survivorIds = survivors.map((f) => f.id);
    const oracle = byNewId.get(entityId);
    if (survivorIds.length !== 1 || survivorIds[0] !== entityId || !oracle || oracle.centreDistance >= 1e-6) {
      return { query: null, ids: [], matches: [], bindable: true, reason: `Induced query failed its own oracle check for ${entityId}.` };
    }
    return { query, ids: survivorIds, matches: [oracle], bindable: true };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanupFull.length - 1; i >= 0; i--) {
      try {
        cleanupFull[i].delete();
      } catch {
        /* ignore */
      }
    }
    for (let i = cleanupPrefix.length - 1; i >= 0; i--) {
      try {
        cleanupPrefix[i].delete();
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

export interface PartSelectorResolution {
  /** Parts with `surfaces` overwritten by oracle-clean re-resolution (fresh
   * objects); unselected parts keep their reference. Same reference as the
   * input array when nothing changed, so callers cheaply skip the sidecar
   * write — the `rebindPartsAcrossOps` contract. */
  parts: Part[];
  resolved: number;
  /** Parts carrying a query that stayed on cache, with per-part reasons. */
  frozen: number;
  warnings: string[];
}

/**
 * Part-level selector persistence — the "Selector synthesis" feature's final piece, Phase A.
 * Re-resolves every part's stored `selector` against the CURRENT `ops` list
 * and overwrites its `surfaces` cache on an oracle-clean result, so a stored
 * pick tracks the model instead of its positional ids.
 *
 * Batching is load-bearing, not premature: ONE full replay + face
 * fingerprints serves every part, plus ONE prefix replay per DISTINCT bucket
 * op (parts sharing an op share its prefix) — never a prefix+full pair per
 * part. Acceptance per part is strict: bucket path needs zero unresolved
 * reference ids AND (with an induced layer) a non-empty surviving set whose
 * every match is within tolerance; scene path needs a non-empty selection.
 * Anything else freezes the cache with a warning (variables' delete
 * convention) — overwriting with an empty set would wipe the part, and
 * trusting a partial match would silently repoint it, the exact
 * misleading-false-match mode the ladder's oracle exists to prevent.
 *
 * Stale-index guard: a bucket query's `op` is positional, and `remove`/undo
 * shifts every later index. The stored `selectorOpKind` (the producing op's
 * kind at synthesis time) must equal the CURRENT `ops[op].op` kind, or the
 * part freezes with a warning instead of resolving against the wrong op.
 * Pattern producers freeze the same way (`bindable: false` is a refusal to
 * guess an instance, not a failure). Malformed stored queries freeze too —
 * the part survives on its raw ids (tolerant-parse discipline).
 */
export async function resolvePartSelectors(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  parts: Part[]
): Promise<PartSelectorResolution> {
  const empty = { parts, resolved: 0, frozen: 0, warnings: [] as string[] };
  const candidates = parts.filter((p) => p.selector !== undefined && p.selectorOpKind !== undefined);
  if (candidates.length === 0) return empty;

  const oc = await getOcct(extensionPath);
  const tmpName = `/ps.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanupFull: Array<{ delete(): void }> = [];
  // One prefix cleanup per distinct bucket op (shared across parts on it).
  const prefixCleanups = new Map<number, Array<{ delete(): void }>>();
  const cleanupOf = (key: number): Array<{ delete(): void }> => {
    let c = prefixCleanups.get(key);
    if (!c) {
      c = [];
      prefixCleanups.set(key, c);
    }
    return c;
  };
  try {
    const fullShape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanupFull), ops, cleanupFull);
    const fullFaceSigs = collectAllEntitySignatures(oc, fullShape, cleanupFull).filter((s) => s.kind === "face");
    const toleranceAbs = Math.max(1e-3 * bboxDiagonal(oc, fullShape, cleanupFull), 1e-6);
    const allFacts = allFaceFilterableFacts(oc, fullShape, cleanupFull);
    // Rule leaves (box / plane / radius) default their tolerance to a fraction of the model size.
    const filterCtx = { diagonal: bboxDiagonal(oc, fullShape, cleanupFull) };

    // Prefix replay per distinct bucket op, shared by every part on it.
    interface PrefixData {
      buckets: OpBucket[];
      sigs: EntitySignature[];
    }
    const prefixes = new Map<number, PrefixData>();
    const prefixOf = (opIndex: number): PrefixData => {
      let data = prefixes.get(opIndex);
      if (!data) {
        const cleanup = cleanupOf(opIndex);
        const buckets: OpBucket[] = [];
        const shape = applyEditsBRep(
          oc,
          readShape(oc, tmpName, format, cleanup),
          ops.slice(0, opIndex + 1),
          cleanup,
          undefined,
          undefined,
          buckets
        );
        data = { buckets, sigs: collectAllEntitySignatures(oc, shape, cleanup).filter((s) => s.kind === "face") };
        prefixes.set(opIndex, data);
      }
      return data;
    };

    const warnings: string[] = [];
    let resolved = 0;
    let frozen = 0;
    let changed = false;
    const out = parts.map((part) => {
      if (part.selector === undefined || part.selectorOpKind === undefined) return part;
      const freeze = (reason: string): Part => {
        frozen++;
        warnings.push(`Part "${part.name}": kept cached surfaces (${reason}).`);
        return part;
      };
      const query = validateSelectorQuery(part.selector);
      if (!query) return freeze("stored selector is malformed");
      if (query.source.kind === "scene") {
        const { filter, rank } = query.source;
        let survivors = filter !== undefined
          ? applyFaceFilter(allFacts, filter, buildFilterContext(oc, fullShape, filter, cleanupFull, filterCtx.diagonal))
          : [...allFacts];
        if (rank !== undefined) survivors = rankFaces(survivors, rank);
        if (survivors.length === 0) return freeze("scene query currently selects nothing");
        const ids = survivors.map((f) => f.id);
        if (JSON.stringify(ids) === JSON.stringify(part.surfaces)) return part;
        resolved++;
        changed = true;
        const had = new Set(part.surfaces);
        const now = new Set(ids);
        const added = ids.filter((id) => !had.has(id)).length;
        const lost = part.surfaces.filter((id) => !now.has(id)).length;
        // A rule re-evaluating to a different answer is information, not a failure (it did resolve).
        warnings.push(`Part "${part.name}": rule re-evaluated — ${added} face${added === 1 ? "" : "s"} added, ${lost} lost.`);
        return { ...part, surfaces: ids };
      }
      // Bucket path.
      const opIndex = query.source.op;
      if (opIndex >= ops.length) return freeze(`stored op index ${opIndex} is out of range after an op-list change`);
      if (ops[opIndex].op !== part.selectorOpKind) {
        return freeze(`stored op ${opIndex} is now "${ops[opIndex].op}", not "${part.selectorOpKind}" — the list changed under it`);
      }
      if (!isBindableSelector(ops, query)) return freeze("producing op is a pattern instance");
      const { buckets, sigs: prefixSigs } = prefixOf(opIndex);
      const refIds = bucketReferenceIds(buckets, query);
      if (refIds.length === 0) return freeze("producing op recorded no faces for this role");
      const refSet = new Set(refIds);
      const matches = rebindEntities(
        prefixSigs.filter((s) => refSet.has(s.id)),
        fullFaceSigs,
        toleranceAbs
      );
      const matchedOld = new Set(matches.map((m) => m.oldId));
      if (refIds.some((id) => !matchedOld.has(id))) return freeze("a reference face has no confident match");
      const { filter, rank } = query.source;
      let survivors = matches.map((m) => m.newId);
      if (filter !== undefined || rank !== undefined) {
        const facts = faceFilterableFacts(oc, fullShape, survivors, cleanupFull);
        const byId = new Map(facts.map((f) => [f.id, f]));
        survivors = survivors.filter((id) => byId.has(id));
        if (filter !== undefined) {
          const kept = new Set(
            applyFaceFilter([...byId.values()], filter, buildFilterContext(oc, fullShape, filter, cleanupFull, filterCtx.diagonal)).map((f) => f.id)
          );
          survivors = survivors.filter((id) => kept.has(id));
        }
        if (rank !== undefined) {
          const ranked = rankFaces(
            survivors.map((id) => byId.get(id)).filter((f): f is FilterableFace => f !== undefined),
            rank
          );
          const keptIds = new Set(ranked.map((f) => f.id));
          survivors = survivors.filter((id) => keptIds.has(id));
        }
        if (survivors.length === 0) return freeze("induced layer currently selects nothing");
      }
      if (JSON.stringify(survivors) === JSON.stringify(part.surfaces)) return part;
      resolved++;
      changed = true;
      return { ...part, surfaces: survivors };
    });

    if (!changed) return { parts, resolved, frozen, warnings };
    return { parts: out, resolved, frozen, warnings };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanupFull.length - 1; i >= 0; i--) {
      try {
        cleanupFull[i].delete();
      } catch {
        /* ignore */
      }
    }
    for (const cleanup of prefixCleanups.values()) {
      for (let i = cleanup.length - 1; i >= 0; i--) {
        try {
          cleanup[i].delete();
        } catch {
          /* ignore */
        }
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }
}

export interface SelectEntitiesOptions {
  growFrom?: string;
  maxAngleDeg?: number;
  similarTo?: string;
  tol?: number;
}

export interface SelectEntitiesResult {
  entityIds: string[];
  warnings: string[];
}

/**
 * Selects B-rep faces by growing across tangent/smooth edges (`growFrom` +
 * `maxAngleDeg`, using `BRepAdaptor_Curve2d` pcurve normals) or by matching
 * surface type and analytic parameters (`similarTo`).
 */
export async function selectEntitiesBRep(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  opts: SelectEntitiesOptions
): Promise<SelectEntitiesResult> {
  const hasGrow = typeof opts.growFrom === "string" && opts.growFrom.length > 0;
  const hasSim = typeof opts.similarTo === "string" && opts.similarTo.length > 0;
  if (hasGrow === hasSim) {
    throw new Error("Provide exactly one of growFrom or similarTo.");
  }

  const oc = await getOcct(extensionPath);
  const tmpName = `/se.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Array<{ delete(): void }> = [];
  const warnings: string[] = [];
  try {
    const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup);
    if (hasGrow) {
      const seed = opts.growFrom!;
      const maxAngleDeg = opts.maxAngleDeg ?? 20;
      if (!Number.isFinite(maxAngleDeg) || maxAngleDeg < 0 || maxAngleDeg > 180) {
        throw new Error(`Invalid maxAngleDeg (${maxAngleDeg}): expected a finite number in [0, 180].`);
      }
      const adj = buildFaceAdjacency(oc, shape, cleanup);
      if (!adj.has(seed)) {
        warnings.push(`Unknown face id "${seed}" — no faces selected.`);
        return { entityIds: [], warnings };
      }
      return { entityIds: growFaceIds(adj, seed, maxAngleDeg), warnings };
    }
    const seed = opts.similarTo!;
    const faces = allFaceSurfaceParams(oc, shape, cleanup);
    const seedFace = faces.find((f) => f.id === seed);
    if (!seedFace) {
      warnings.push(`Unknown face id "${seed}" — no faces selected.`);
      return { entityIds: [], warnings };
    }
    if (!seedFace.surfaceParams) {
      warnings.push(`Face "${seed}" has a non-analytic surface — selecting only the seed.`);
      return { entityIds: [seed], warnings };
    }
    const diagonal = bboxDiagonal(oc, shape, cleanup);
    const tol = opts.tol ?? Math.max(1e-3, 1e-4 * diagonal);
    return { entityIds: findSimilarFaces(faces, seed, tol), warnings };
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
