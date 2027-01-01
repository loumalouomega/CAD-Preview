/**
 * Contact/interface pair detection (roadmap "Contact and interface pair
 * detection") — the OCCT-touching half over the edited B-rep.
 *
 * Screens group pairs by bounding box, then each face pair inside the
 * tolerance by face bounding box and exact `BRepExtrema_DistShapeShape`.
 * Same-face-kind analytic normals at the closest points (plane/cylinder/
 * sphere; flipped by face orientation) reject non-opposing pairs; remaining
 * coincident pairs are split into coincident-area (closest point interior to
 * both faces, with an exact face-face common area), line and vertex-point
 * graze; sub-tolerance positive gaps are `near`.
 *
 * Pure classification/report assembly lives in `interfaces.ts` so mcpTools.ts
 * stays free of WASM imports.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectFaces, collectSolids, faceSurfaceInfo } from "./occtOperations";
import { surfacePropertiesAdaptive } from "./brepGProp";
import {
  classifyInterfaceContact,
  summarizeInterfaceReport,
  DEFAULT_INTERFACE_MAX_FACE_PAIRS,
  DEFAULT_INTERFACE_TOLERANCE,
  INTERFACE_ANTIPARALLEL_DOT,
  INTERFACE_COINCIDENT_EPS,
  type InterfaceKind,
  type InterfacePair,
  type InterfaceReport,
} from "./interfaces";
import type { EditOp, Vec3 } from "./editOps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;

export interface FindInterfacesOptions {
  /** Maximum face-to-face gap reported (model units; default 0.5 mm). */
  tolerance?: number;
  /** Cap on exact distance queries (default 20000); hitting it marks the
   * result partial rather than silently dropping candidates. */
  maxFacePairs?: number;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export function boundsOf(oc: Oc, handle: unknown, cleanup: Cleanup): Bounds {
  const box = new oc.Bnd_Box_1();
  cleanup.push(box);
  oc.BRepBndLib.Add(handle, box, false);
  const mn = box.CornerMin();
  cleanup.push(mn);
  const mx = box.CornerMax();
  cleanup.push(mx);
  return { min: [mn.X(), mn.Y(), mn.Z()], max: [mx.X(), mx.Y(), mx.Z()] };
}

export function bboxGap(a: Bounds, b: Bounds): number {
  let sum = 0;
  for (let axis = 0; axis < 3; axis++) {
    const gap = Math.max(0, a.min[axis] - b.max[axis], b.min[axis] - a.max[axis]);
    sum += gap * gap;
  }
  return Math.sqrt(sum);
}

function unit(v: Vec3): Vec3 | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-15 ? [v[0] / len, v[1] / len, v[2] / len] : null;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function mul(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function pointOf(h: { X(): number; Y(): number; Z(): number }): Vec3 {
  return [h.X(), h.Y(), h.Z()];
}

type FaceSurface = ReturnType<typeof faceSurfaceInfo>;

function normalAtOcct(oc: Oc, face: Parameters<typeof faceSurfaceInfo>[1], info: FaceSurface, reversed: boolean, p: Vec3): Vec3 | null {
  const params = info.params;
  if (!params) return null;
  let n: Vec3 | null = null;
  if (params.kind === "plane") {
    n = unit(params.normal);
  } else if (params.kind === "cylinder") {
    const rel = sub(p, params.axisLocation);
    const axial = dot(rel, params.axisDirection);
    n = unit(sub(rel, mul(params.axisDirection, axial)));
  } else if (params.kind === "sphere") {
    n = unit(sub(p, params.center));
  }
  if (!n) return null;
  return reversed ? mul(n, -1) : n;
}

export async function findInterfaces(
  extensionPath: string,
  bytes: Uint8Array,
  format: "step" | "iges" | "brep" | "csg",
  ops: EditOp[],
  groups: string[][],
  // `undefined` crosses kernel IPC as `null`, so tolerate both (defaults only apply to undefined).
  rawOptions?: FindInterfacesOptions | null
): Promise<InterfaceReport> {
  const options = rawOptions ?? {};
  const tolerance = options.tolerance ?? DEFAULT_INTERFACE_TOLERANCE;
  if (!(Number.isFinite(tolerance) && tolerance >= 0)) throw new Error(`tolerance must be a finite number >= 0 (got ${options.tolerance}).`);
  const maxFacePairs = Math.max(
    0,
    Math.floor(options.maxFacePairs ?? DEFAULT_INTERFACE_MAX_FACE_PAIRS)
  );
  const oc: Oc = await getOcct(extensionPath);
  const tmpName = `/if.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Cleanup = [];
  const warnings: string[] = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    const solids = collectSolids(oc, shape, cleanup);
    const faces = collectFaces(oc, shape, cleanup);

    const groupsOfSolid = new Map<string, number[]>();
    groups.forEach((ids, gi) => {
      for (const id of ids) {
        const list = groupsOfSolid.get(id) ?? [];
        if (!list.includes(gi)) list.push(gi);
        groupsOfSolid.set(id, list);
      }
    });
    const knownSolidIds = new Set(solids.map((s) => s.id));
    groups.forEach((ids, gi) => {
      const unresolved = ids.filter((id) => !knownSolidIds.has(id));
      if (unresolved.length > 0) warnings.push(`Group ${gi}: unresolved id(s) ${unresolved.join(", ")}.`);
    });

    // Face -> group indices via its owning solid(s). Faces outside every
    // selected group are simply not candidates.
    const faceGroups: number[][] = faces.map(() => []);
    const solidBounds = new Map<string, Bounds>();
    for (const s of solids) {
      const gs = groupsOfSolid.get(s.id) ?? [];
      if (gs.length === 0) continue;
      solidBounds.set(s.id, boundsOf(oc, s.solid, cleanup));
      const exp = new oc.TopExp_Explorer_2(
        s.solid,
        oc.TopAbs_ShapeEnum.TopAbs_FACE,
        oc.TopAbs_ShapeEnum.TopAbs_SHAPE
      );
      cleanup.push(exp);
      for (; exp.More(); exp.Next()) {
        const owned = oc.TopoDS.Face_1(exp.Current());
        cleanup.push(owned);
        for (let fi = 0; fi < faces.length; fi++) {
          if (faces[fi].IsSame(owned)) {
            for (const gi of gs) if (!faceGroups[fi].includes(gi)) faceGroups[fi].push(gi);
          }
        }
      }
    }
    const groupBounds: Array<Bounds | null> = groups.map((_, gi) => {
      let min: Vec3 | null = null;
      let max: Vec3 | null = null;
      for (const [sid, b] of solidBounds) {
        if (!(groupsOfSolid.get(sid) ?? []).includes(gi)) continue;
        if (!min || !max) {
          min = [...b.min];
          max = [...b.max];
        } else {
          for (let a = 0; a < 3; a++) {
            if (b.min[a] < min[a]) min[a] = b.min[a];
            if (b.max[a] > max[a]) max[a] = b.max[a];
          }
        }
      }
      return min && max ? { min, max } : null;
    });
    const facesByGroup: number[][] = groups.map(() => []);
    faceGroups.forEach((gs, fi) => {
      for (const gi of gs) facesByGroup[gi].push(fi);
    });
    groups.forEach((_, gi) => {
      if (groupBounds[gi] === null) warnings.push(`Group ${gi} resolved to no solids — skipped.`);
    });

    const faceBounds: Bounds[] = faces.map((f) => boundsOf(oc, f, cleanup));
    const faceInfos: FaceSurface[] = faces.map((f) => faceSurfaceInfo(oc, f, cleanup));
    const faceReversed: boolean[] = faces.map((f) => {
      try {
        return f.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value;
      } catch {
        return false;
      }
    });

    const edgeCache = new Map<number, unknown[]>();
    const faceEdges = (fi: number): unknown[] => {
      let list = edgeCache.get(fi);
      if (!list) {
        list = [];
        const seen = new Set<string>();
        const exp = new oc.TopExp_Explorer_2(
          faces[fi],
          oc.TopAbs_ShapeEnum.TopAbs_EDGE,
          oc.TopAbs_ShapeEnum.TopAbs_SHAPE
        );
        cleanup.push(exp);
        for (; exp.More(); exp.Next()) {
          const e = exp.Current();
          const key = String(e.HashCode(1 << 30));
          if (!seen.has(key)) {
            seen.add(key);
            list.push(e);
          }
        }
        edgeCache.set(fi, list);
      }
      return list;
    };
    const boundaryDistance = (fi: number, p: Vec3): number => {
      const gp = new oc.gp_Pnt_3(p[0], p[1], p[2]);
      cleanup.push(gp);
      const mk = new oc.BRepBuilderAPI_MakeVertex(gp);
      cleanup.push(mk);
      const vtx = mk.Vertex();
      cleanup.push(vtx);
      let best = Infinity;
      for (const e of faceEdges(fi)) {
        const dd = new oc.BRepExtrema_DistShapeShape_1();
        cleanup.push(dd);
        dd.LoadS1(vtx);
        dd.LoadS2(e);
        dd.Perform();
        if (dd.IsDone()) {
          const d = Number(dd.Value());
          if (Number.isFinite(d) && d < best) best = d;
        }
      }
      return best;
    };

    const vertexCache = new Map<number, Vec3[]>();
    const faceVertices = (fi: number): Vec3[] => {
      let arr = vertexCache.get(fi);
      if (!arr) {
        arr = [];
        const seen = new Set<string>();
        const vex = new oc.TopExp_Explorer_2(
          faces[fi],
          oc.TopAbs_ShapeEnum.TopAbs_VERTEX,
          oc.TopAbs_ShapeEnum.TopAbs_SHAPE
        );
        cleanup.push(vex);
        for (; vex.More(); vex.Next()) {
          const v = oc.TopoDS.Vertex_1(vex.Current());
          cleanup.push(v);
          const pt = oc.BRep_Tool.Pnt(v);
          cleanup.push(pt);
          const p = pointOf(pt);
          const key = `${p[0]},${p[1]},${p[2]}`;
          if (!seen.has(key)) {
            seen.add(key);
            arr.push(p);
          }
        }
        vertexCache.set(fi, arr);
      }
      return arr;
    };
    const nearVertex = (fi: number, p: Vec3): boolean =>
      faceVertices(fi).some((v) => Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]) < 1e-6);

    const contactArea = (fa: number, fb: number): number | null => {
      try {
        const algo = new oc.BRepAlgoAPI_Common_3(faces[fa], faces[fb]);
        cleanup.push(algo);
        if (!algo.IsDone()) return null;
        const result = algo.Shape();
        cleanup.push(result);
        const props = new oc.GProp_GProps_1();
        cleanup.push(props);
        surfacePropertiesAdaptive(oc, result, props);
        const area = Number(props.Mass());
        return Number.isFinite(area) && area >= 0 ? area : null;
      } catch {
        return null;
      }
    };

    const pairs: InterfacePair[] = [];
    let groupPairsConsidered = 0;
    let facePairsScreened = 0;
    let facePairsTested = 0;
    let ignoredNonOpposing = 0;
    let truncated = false;
    outer: for (let ga = 0; ga < groups.length; ga++) {
      for (let gb = ga + 1; gb < groups.length; gb++) {
        groupPairsConsidered++;
        const ba = groupBounds[ga];
        const bb = groupBounds[gb];
        if (!ba || !bb || bboxGap(ba, bb) > tolerance) continue;
        for (const fa of facesByGroup[ga]) {
          for (const fb of facesByGroup[gb]) {
            if (bboxGap(faceBounds[fa], faceBounds[fb]) > tolerance) {
              facePairsScreened++;
              continue;
            }
            if (facePairsTested >= maxFacePairs) {
              truncated = true;
              break outer;
            }
            const dist = new oc.BRepExtrema_DistShapeShape_1();
            cleanup.push(dist);
            dist.LoadS1(faces[fa]);
            dist.LoadS2(faces[fb]);
            dist.Perform();
            facePairsTested++;
            if (!dist.IsDone()) continue;
            const gap = Number(dist.Value());
            if (!Number.isFinite(gap) || gap > tolerance) continue;
            const pt1Obj = dist.PointOnShape1(1);
            cleanup.push(pt1Obj);
            const pt2Obj = dist.PointOnShape2(1);
            cleanup.push(pt2Obj);
            const pt1 = pointOf(pt1Obj);
            const pt2 = pointOf(pt2Obj);
            const na = normalAtOcct(oc, faces[fa], faceInfos[fa], faceReversed[fa], pt1);
            const nb = normalAtOcct(oc, faces[fb], faceInfos[fb], faceReversed[fb], pt2);
            const normalDot = na && nb ? dot(na, nb) : null;
            const antiParallel = normalDot === null ? null : normalDot < INTERFACE_ANTIPARALLEL_DOT;
            if (antiParallel === false) {
              ignoredNonOpposing++;
              continue;
            }
            let interior = false;
            let bothVertices = false;
            let contactAreaVal: number | null = null;
            if (gap <= INTERFACE_COINCIDENT_EPS) {
              // Exact face-face common decides a real area contact even when
              // DistShapeShape's closest-point witness happens to land on a
              // shared boundary vertex (coincident overlapping faces often
              // witness a corner, so interior distance alone would misclassify
              // them as point/line contacts).
              contactAreaVal = contactArea(fa, fb);
              if (contactAreaVal === null || !(contactAreaVal > 1e-9)) {
                const dA = boundaryDistance(fa, pt1);
                const dB = boundaryDistance(fb, pt2);
                interior = dA > 1e-4 && dB > 1e-4;
                if (!interior) bothVertices = nearVertex(fa, pt1) && nearVertex(fb, pt2);
              } else {
                interior = true;
              }
            }
            const kind = classifyInterfaceContact({ gap, antiParallel, interior, bothVertices });
            if (kind === null) {
              ignoredNonOpposing++;
              continue;
            }
            pairs.push({
              groupA: ga,
              groupB: gb,
              faceA: `face-${fa}`,
              faceB: `face-${fb}`,
              gap,
              kind,
              contactArea: kind === "coincident-area" ? contactAreaVal : null,
              witnessA: pt1,
              witnessB: pt2,
              normalDot,
              opposing: antiParallel === null ? null : true,
            });
          }
        }
      }
    }
    return summarizeInterfaceReport(pairs, {
      tolerance,
      groupPairsConsidered,
      facePairsScreened,
      facePairsTested,
      maxFacePairs,
      truncated,
      ignoredNonOpposing,
      warnings,
    });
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
