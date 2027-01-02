/** Finds the model edges that a sketch refers to, in the model as it was before that sketch (`edgeReference.ts`). */
import { applyEditsBRep, bboxDiagonal, collectEdges, collectFaces, faceSurfaceInfo } from "./occtOperations";
import { resolvedOperands } from "./occtService";
import { curveOfEdge, onModel } from "./faceOutlineHost";
import { edgeReferenceOf, isWhereItWas, modelBefore, modelMark, structureOf } from "./edgeReference";
import type { BRepFormat } from "./massProperties";
import type { EditOp } from "./editOps";
import type { FaceCurve } from "./sketchFromFace";

/** Where the edge of the op at `index` is now, or why it cannot be told. */
export interface LocatedReference {
  index: number;
  edge: string;
  curve?: FaceCurve;
  /** {@link modelMark} of the model it was found in. */
  of: string;
  lost?: string;
}

interface Model { edges: unknown[]; of: string; size: number; curve(i: number): FaceCurve }

/** The edges of a model, and how it is put together: which edges meet, and which bound each face. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readModel(oc: any, shape: any, before: readonly EditOp[], cleanup: Array<{ delete(): void }>): Model {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; }, S = oc.TopAbs_ShapeEnum, MAX = 0x7fffffff;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const numbering = () => { const seen = new Map<number, Array<{ h: any; n: number }>>(); let next = 0; return (h: any): number => {
    const key = h.HashCode(MAX), list = seen.get(key) ?? [], found = list.find((x) => x.h.IsSame(h));
    if (found) return found.n;
    seen.set(key, [...list, { h, n: next }]);
    return next++;
  }; };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inside = (of: any, kind: unknown): any[] => { const out: any[] = [], x = keep(new oc.TopExp_Explorer_2(of, kind, S.TopAbs_SHAPE)); for (; x.More(); x.Next()) out.push(keep(x.Current())); return out; };
  const edges = collectEdges(oc, shape, cleanup), edgeNumber = numbering(), vertexNumber = numbering(), curves = new Map<number, FaceCurve>();
  const curve = (i: number): FaceCurve => { let c = curves.get(i); if (!c) curves.set(i, (c = curveOfEdge(oc, edges[i], `edge-${i}`, cleanup))); return c; };
  const parts = [structureOf(before)];
  edges.forEach((e, i) => { edgeNumber(e); const c = curve(i); parts.push(`${c.kind}${c.type ?? ""} ${inside(e, S.TopAbs_VERTEX).map(vertexNumber).join()}`); });
  for (const f of collectFaces(oc, shape, cleanup)) parts.push(`${faceSurfaceInfo(oc, f, cleanup).type} ${inside(f, S.TopAbs_EDGE).map(edgeNumber).join()}`);
  return { edges, of: modelMark(parts), size: edges.length ? bboxDiagonal(oc, shape, cleanup) : 0, curve };
}

/** Finds the edge of every reference in `ops`. Each sees the model before its own sketch. */
export const locateEdgeReferences = (extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[]): Promise<LocatedReference[]> =>
  onModel(extensionPath, bytes, format, [], (oc, base, cleanup) => {
    const known = resolvedOperands(oc, base, ops, cleanup), out: LocatedReference[] = [];
    let shape = base, done = 0, model: Model | undefined;
    ops.forEach((op, index) => {
      const ref = edgeReferenceOf(op);
      if (!ref || op.suppressed) return;
      const upTo = modelBefore(ops, index);
      if (upTo > done) { shape = applyEditsBRep(oc, shape, known.slice(done, upTo), cleanup); done = upTo; model = undefined; }
      model ??= readModel(oc, shape, known.slice(0, upTo), cleanup);
      const { of } = model, n = Number(ref.edge.slice(5)), tol = Math.max(1e-7, model.size * 1e-7), kind = op.op === "addLine" ? "line" : "circle";
      // The same model in other sizes numbers its edges alike. In any other model only the place counts.
      let i = ref.of === of && model.edges[n] ? n : model.edges.findIndex((_, k) => isWhereItWas(ref.at, model!.curve(k), tol));
      if (i >= 0 && model.curve(i).kind !== kind) i = -1;
      out.push(i >= 0 ? { index, edge: `edge-${i}`, curve: model.curve(i), of } : { index, edge: ref.edge, of, lost: `${ref.edge} is gone: the model was changed, and no ${kind === "line" ? "straight" : "round"} edge lies where it was` });
    });
    return out;
  });

/** The curves of `edges` in the model before the sketch that new ops would join, for new references. */
export const edgesForReference = (extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], edges: string[]): Promise<{ curves: FaceCurve[]; of: string }> => {
  const before = ops.slice(0, modelBefore(ops, ops.length));
  return onModel(extensionPath, bytes, format, before, (oc, shape, cleanup) => {
    const model = readModel(oc, shape, before, cleanup);
    return { of: model.of, curves: edges.map((id) => {
      const n = Number(id.slice(5));
      if (!model.edges[n]) throw new Error(`${id} is not an edge of the model before this sketch. A sketch cannot refer to what is drawn or made after it.`);
      return model.curve(n);
    }) };
  });
};
