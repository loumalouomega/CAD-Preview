/**
 * The OCCT half of the hex-readiness check: reads each solid's faces, loops,
 * edges and corners from the edited B-rep, under the same entity ids the
 * viewer shows, and hands them to the pure `hexReadiness`, with the swept
 * mesher's own check of each solid.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectEdges, collectFaces, collectSolids, collectVertices } from "./occtOperations";
import { hexReadiness, sweepReadiness, type EdgeFact, type HexReadiness, type SolidFact } from "./hexReadiness";
import { boundsOf } from "./entityFacts";
import { bboxGap } from "./interfaceDetection";
import { idOf, sweepFactsForSolid } from "./sweptMesh";
import type { EditOp } from "./editOps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
/** Solids further apart than this (mm) do not divide each other. */
const CONTACT_TOL = 1e-4;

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
    const solids = collectSolids(oc, shape, cleanup);
    const sweepFacts = solids.map(({ solid }) => sweepFactsForSolid(oc, solid, cleanup, faceId));
    const facts: SolidFact[] = solids.map(({ id, solid }, i) => {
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
      return { id, faces, sweep: sweepReadiness(sweepFacts[i]) };
    });
    const alone = hexReadiness(facts);
    const canMesh = (s: HexReadiness["solids"][number]): boolean => s.block || s.sweep?.sweepable === true;
    if (solids.length < 2 || !alone.solids.some(canMesh)) return alone;
    // Conformal meshing first divides touching solids against each other, so a
    // smaller neighbour on one of its faces can stop a solid from being a block
    // or from being swept.
    const edgeCount = (of: Oc): number => {
      const seen = new Set<string>();
      each(of, "EDGE", (e) => seen.add(edgeKey(e)));
      return seen.size;
    };
    const edgeKey = (e: Oc): string => String(e.HashCode(1 << 30));
    const bounds = solids.map(({ solid }) => boundsOf(oc, solid, cleanup));
    alone.solids.forEach((ready, i) => {
      if (!canMesh(ready)) return;
      const contacts: NonNullable<SolidFact["partialContacts"]> = [];
      solids.forEach((other, j) => {
        if (i === j || bboxGap(bounds[i], bounds[j]) > CONTACT_TOL) return;
        const splitter = new oc.BRepAlgoAPI_Splitter_1();
        cleanup.push(splitter);
        const list = (s: Oc): Oc => {
          const l = new oc.TopTools_ListOfShape_1();
          cleanup.push(l);
          l.Append_1(s);
          return l;
        };
        splitter.SetArguments(list(solids[i].solid));
        splitter.SetTools(list(other.solid));
        splitter.Build();
        if (!splitter.IsDone()) return;
        each(solids[i].solid, "FACE", (face) => {
          const images = splitter.Modified(face);
          cleanup.push(images);
          const n = images.Size();
          if (n > 1 || (n === 1 && edgeCount(images.First_1()) > edgeCount(face))) contacts.push({ face: faceId(face), by: other.id });
        });
      });
      facts[i].partialContacts = contacts;
      facts[i].sweep = sweepReadiness(sweepFacts[i], contacts);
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
