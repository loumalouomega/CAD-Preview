/** Reads the edges of a flat face, wire by wire, for a sketch that follows them (`sketchFromFace.ts`). */
import { getOcct, readShape, resolvedOperands, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectEdges, collectFaces, collectSketchOpEntities, facePlane, faceSurfaceInfo, type SketchHandleEntry } from "./occtOperations";
import type { SketchOpEntities } from "./protocol";
import type { BRepFormat } from "./massProperties";
import type { EditOp, Vec3 } from "./editOps";
import type { FaceCurve, FaceOutline } from "./sketchFromFace";

const CURVE_NAMES = ["line", "circle", "ellipse", "hyperbola", "parabola", "Bézier curve", "B-spline", "offset curve", "free-form curve"];

/** One edge as a curve, with its exact ends. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function curveOfEdge(oc: any, edge: any, id: string, cleanup: Array<{ delete(): void }>): FaceCurve {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; }, C = oc.GeomAbs_CurveType;
  const point = (p: { X(): number; Y(): number; Z(): number; delete(): void }): Vec3 => { const q = keep(p); return [q.X(), q.Y(), q.Z()]; };
  const curve = keep(new oc.BRepAdaptor_Curve_2(edge)), a = curve.FirstParameter(), b = curve.LastParameter(), type = curve.GetType().value;
  const ends = { edge: id, start: point(curve.Value(a)), end: point(curve.Value(b)) };
  if (type === C.GeomAbs_Line.value) return { ...ends, kind: "line" };
  if (type !== C.GeomAbs_Circle.value) return { ...ends, kind: "other", type: CURVE_NAMES[type] ?? "free-form curve" };
  const circle = keep(curve.Circle());
  return { ...ends, kind: "circle", center: point(circle.Location()), radius: circle.Radius(), mid: point(curve.Value((a + b) / 2)) };
}

/** The outline of `face`, its outer wire first. Throws when the face is missing or not flat. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function outlineOf(oc: any, shape: any, face: string, cleanup: Array<{ delete(): void }>): FaceOutline {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const handle = collectFaces(oc, shape, cleanup)[Number(face.slice(5))];
  if (!handle) throw new Error(`${face} is not in the model. Look the face up again: edits that change the shape renumber faces.`);
  const plane = facePlane(oc, handle, cleanup);
  if (!plane) throw new Error(`${face} is not flat (${faceSurfaceInfo(oc, handle, cleanup).type}). A sketch needs a flat face.`);
  const all = collectEdges(oc, shape, cleanup), byHash = new Map<number, number[]>();
  all.forEach((e, i) => { const h = e.HashCode(0x7fffffff); byHash.set(h, [...(byHash.get(h) ?? []), i]); });
  const idOf = (e: { HashCode(n: number): number; IsSame(o: unknown): boolean }): string => `edge-${byHash.get(e.HashCode(0x7fffffff))?.find((i) => e.IsSame(all[i])) ?? "?"}`;
  const outer = keep(oc.BRepTools.OuterWire(handle)), S = oc.TopAbs_ShapeEnum, wires: FaceCurve[][] = [];
  const walk = keep(new oc.TopExp_Explorer_2(handle, S.TopAbs_WIRE, S.TopAbs_SHAPE));
  for (; walk.More(); walk.Next()) {
    const wire = keep(oc.TopoDS.Wire_1(walk.Current())), curves: FaceCurve[] = [], seen = new Map<string, number>();
    const edges = keep(new oc.TopExp_Explorer_2(wire, S.TopAbs_EDGE, S.TopAbs_SHAPE));
    for (; edges.More(); edges.Next()) {
      const edge = keep(oc.TopoDS.Edge_1(edges.Current()));
      if (oc.BRep_Tool.Degenerated(edge)) continue;
      const id = idOf(edge);
      // An edge that the wire runs along twice is a slit and bounds nothing.
      seen.set(id, (seen.get(id) ?? 0) + 1);
      curves.push(curveOfEdge(oc, edge, id, cleanup));
    }
    const real = curves.filter((c) => seen.get(c.edge) === 1);
    if (wire.IsSame(outer)) wires.unshift(real); else wires.push(real);
  }
  return { face, origin: plane.pt, normal: plane.nl, wires };
}

/** Runs `read` on the model with its edits applied. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function onModel<T>(extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], read: (oc: any, shape: any, cleanup: Array<{ delete(): void }>, drawn: SketchHandleEntry[]) => T): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = await getOcct(extensionPath), tmpName = `/fo.${format}`, cleanup: Array<{ delete(): void }> = [], drawn: SketchHandleEntry[] = [];
  oc.FS.writeFile(tmpName, bytes);
  try {
    const base = readShape(oc, tmpName, format, cleanup);
    return read(oc, applyEditsBRep(oc, base, resolvedOperands(oc, base, ops, cleanup), cleanup, undefined, undefined, undefined, undefined, drawn), cleanup, drawn);
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (const h of cleanup.reverse()) { try { h.delete(); } catch { /* freed already */ } }
    try { oc.FS.unlink(tmpName); } catch { /* never written */ }
  }
}

/** {@link outlineOf} on a model with its edits applied. */
export const faceOutline = (extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], face: string): Promise<FaceOutline> =>
  onModel(extensionPath, bytes, format, ops, (oc, shape, cleanup) => outlineOf(oc, shape, face, cleanup));

/** The ids that the curves of each sketch op have in the finished model. */
export const sketchCurveIds = (extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[]): Promise<SketchOpEntities[]> =>
  onModel(extensionPath, bytes, format, ops, (oc, shape, cleanup, drawn) => collectSketchOpEntities(oc, shape, drawn, cleanup));
