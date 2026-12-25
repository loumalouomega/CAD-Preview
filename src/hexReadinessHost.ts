/**
 * The OCCT half of the hex-readiness check: reads each solid's faces, loops,
 * edges and corners from the edited B-rep, under the same entity ids the
 * viewer shows, and hands them to the pure `hexReadiness`.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectEdges, collectFaces, collectSolids, collectVertices } from "./occtOperations";
import { hexReadiness, type EdgeFact, type HexReadiness, type SolidFact } from "./hexReadiness";
import type { EditOp } from "./editOps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
const HASH_UPPER = 1_000_000;

/** Id lookup by shape identity, bucketed by hash. */
function idOf(shapes: Oc[], prefix: string): (shape: Oc) => string {
  const buckets = new Map<number, Array<[Oc, number]>>();
  shapes.forEach((s, i) => {
    const hash = s.HashCode(HASH_UPPER);
    buckets.set(hash, [...(buckets.get(hash) ?? []), [s, i]]);
  });
  return (shape) => {
    const found = buckets.get(shape.HashCode(HASH_UPPER))?.find(([s]) => s.IsSame(shape));
    return found ? `${prefix}-${found[1]}` : `${prefix}-?`;
  };
}

export async function checkHexReadiness(
  extensionPath: string,
  bytes: Uint8Array,
  format: "step" | "iges" | "brep" | "csg",
  ops: EditOp[]
): Promise<HexReadiness> {
  const oc: Oc = await getOcct(extensionPath);
  const tmpName = `/hex.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup);
    const faceId = idOf(collectFaces(oc, shape, cleanup), "face");
    const edgeId = idOf(collectEdges(oc, shape, cleanup), "edge");
    const vertexId = idOf(collectVertices(oc, shape, cleanup), "point");
    const each = (of: Oc, kind: "FACE" | "WIRE" | "EDGE" | "VERTEX", run: (s: Oc) => void): void => {
      const exp = new oc.TopExp_Explorer_2(of, oc.TopAbs_ShapeEnum[`TopAbs_${kind}`], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
      cleanup.push(exp);
      for (; exp.More(); exp.Next()) {
        const cast = { FACE: "Face_1", WIRE: "Wire_1", EDGE: "Edge_1", VERTEX: "Vertex_1" }[kind];
        const s = oc.TopoDS[cast](exp.Current());
        cleanup.push(s);
        run(s);
      }
    };
    const facts: SolidFact[] = collectSolids(oc, shape, cleanup).map(({ id, solid }) => {
      const faces: SolidFact["faces"] = [];
      each(solid, "FACE", (face) => {
        let loops = 0;
        each(face, "WIRE", () => loops++);
        const edges = new Map<string, EdgeFact>();
        each(face, "EDGE", (edge) => {
          const ends: string[] = [];
          each(edge, "VERTEX", (v) => ends.push(vertexId(v)));
          const eid = edgeId(edge);
          edges.set(eid, { id: eid, ends: [ends[0] ?? `${eid}:a`, ends[ends.length - 1] ?? `${eid}:b`] });
        });
        faces.push({ id: faceId(face), loops, edges: [...edges.values()] });
      });
      return { id, faces };
    });
    return hexReadiness(facts);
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
