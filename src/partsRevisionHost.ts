/**
 * Measures two revisions of a B-rep model for `partsRevision.ts`, the pure
 * matcher: place, size, and the surface or line each entity lies on.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectEdges, collectFaces, collectSolids, collectVertices, faceSurfaceInfo } from "./occtOperations";
import { areaOf, boundsOf, lengthOf, volumeOf, type BRepFormat } from "./entityFacts";
import type { EditOp, Vec3 } from "./editOps";
import type { Part } from "./protocol";
import { matchPartsRevision, type PartsRevision, type RevisionEntity } from "./partsRevision";

export interface RevisionSource {
  bytes: Uint8Array;
  format: BRepFormat;
  ops: EditOp[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;
const HASH_UPPER = 0x7fffffff;

/** Every solid and face, and the edges and points when asked for: a large assembly has thousands. */
function measured(oc: Oc, shape: Oc, want: { edges: boolean; points: boolean }, cleanup: Cleanup): RevisionEntity[] {
  const out: RevisionEntity[] = [];
  const box = (handle: Oc): Pick<RevisionEntity, "centre" | "size"> => {
    const { min, max } = boundsOf(oc, handle, cleanup);
    return { centre: min.map((v, k) => (v + max[k]!) / 2) as Vec3, size: min.map((v, k) => max[k]! - v) as Vec3 };
  };
  /** Face ids run through the solids in order, each with all of its faces. */
  const owner: string[] = [];
  const edgeOwner = new Map<number, { edge: Oc; solid: string }[]>();
  for (const { id, solid } of collectSolids(oc, shape, cleanup)) {
    out.push({ id, kind: "solid", ...box(solid), measure: volumeOf(oc, solid, cleanup) });
    const exp = new oc.TopExp_Explorer_2(solid, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    cleanup.push(exp);
    for (; exp.More(); exp.Next()) owner.push(id);
    if (!want.edges) continue;
    const edges = new oc.TopExp_Explorer_2(solid, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    cleanup.push(edges);
    for (; edges.More(); edges.Next()) {
      const edge = edges.Current(), hash = edge.HashCode(HASH_UPPER);
      const bucket = edgeOwner.get(hash) ?? edgeOwner.set(hash, []).get(hash)!;
      if (!bucket.some((b) => b.edge.IsSame(edge))) bucket.push({ edge, solid: id });
    }
  }
  collectFaces(oc, shape, cleanup).forEach((face, i) => {
    const info = faceSurfaceInfo(oc, face, cleanup);
    // Outwards, so that the two sides of a plate, or of a contact, are not taken for each other.
    if (info.params?.kind === "plane" && face.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value) info.params.normal = info.params.normal.map((v) => -v) as Vec3;
    out.push({ id: `face-${i}`, kind: "face", ...box(face), measure: areaOf(oc, face, cleanup), type: info.type, ...(info.params ? { surface: info.params } : {}), ...(owner[i] ? { solid: owner[i] } : {}) });
  });
  if (want.edges) collectEdges(oc, shape, cleanup).forEach((edge, i) => {
    const curve = new oc.BRepAdaptor_Curve_2(edge);
    cleanup.push(curve);
    const type: number = curve.GetType().value;
    let direction: Vec3 | undefined;
    if (type === oc.GeomAbs_CurveType.GeomAbs_Line.value) {
      const line = curve.Line(), d = line.Direction();
      cleanup.push(line, d);
      direction = [d.X(), d.Y(), d.Z()];
    }
    const solid = edgeOwner.get(edge.HashCode(HASH_UPPER))?.find((b) => b.edge.IsSame(edge))?.solid;
    out.push({ id: `edge-${i}`, kind: "edge", ...box(edge), measure: lengthOf(oc, edge, cleanup), type: String(type), ...(direction ? { direction } : {}), ...(solid ? { solid } : {}) });
  });
  if (want.points) collectVertices(oc, shape, cleanup).forEach((vertex, i) => {
    const p = oc.BRep_Tool.Pnt(vertex);
    cleanup.push(p);
    out.push({ id: `point-${i}`, kind: "point", centre: [p.X(), p.Y(), p.Z()], size: [0, 0, 0], measure: 0 });
  });
  return out;
}

/** Where the entities that `parts` name in `before` are in `after`. Writes nothing. */
export async function comparePartsRevision(extensionPath: string, before: RevisionSource, after: RevisionSource, parts: Part[]): Promise<PartsRevision> {
  const oc = await getOcct(extensionPath);
  const want = { edges: parts.some((p) => p.lines.length > 0), points: parts.some((p) => p.points.length > 0) };
  const read = (source: RevisionSource, letter: string): RevisionEntity[] => {
    const name = `/${letter}.${source.format}`;
    const cleanup: Cleanup = [];
    oc.FS.writeFile(name, source.bytes);
    try {
      return measured(oc, applyEditsBRep(oc, readShape(oc, name, source.format, cleanup), source.ops, cleanup), want, cleanup);
    } finally {
      for (const h of cleanup.reverse()) { try { h.delete(); } catch { /* already gone */ } }
      try { oc.FS.unlink(name); } catch { /* not written */ }
    }
  };
  try {
    return matchPartsRevision(parts, read(before, "a"), read(after, "b"));
  } catch (err) {
    throw wrapOcctFault(err);
  }
}
