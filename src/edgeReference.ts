/**
 * Model edges in a sketch: a construction line, arc or circle that stands for
 * an edge of the model, seen along the normal of its sketch plane. Constraints
 * name it like any other sketch curve, and the solver never moves it.
 * Pure; `edgeReferenceHost.ts` finds the edges.
 */
import type { EditOp, Vec3 } from "./editOps";
import { CROSS3, LEN3, SUB3 } from "./sketchGeometry";
import type { FaceCurve } from "./sketchFromFace";

/** What an op with a reference stands for. The op's own numbers are the last known position, seen on the plane. */
export interface EdgeReference {
  edge: string;
  /** The sketch plane. */
  origin: Vec3;
  normal: Vec3;
  /** Where the edge was: its two ends, or start, middle and end of an arc or circle. */
  at: Vec3[];
  /** Identifies the model in which `edge` has that number ({@link modelMark}). */
  of: string;
}

/** The ops that can stand for an edge. */
const REFERENCE_KINDS = new Set(["addLine", "addArc", "addCircleProfile"]);

/** Sketch curves: they add no solid, and do not renumber what was there. */
const SKETCH_KINDS = new Set(["addPoint", "addLine", "addArc", "addCircleProfile", "addThreePointArc", "addSpline", "addPolyline", "addBezier", "addEllipseArc"]);

export const edgeReferenceOf = (op: EditOp | undefined): EdgeReference | undefined => (op as { edgeRef?: EdgeReference } | undefined)?.edgeRef;

/** Reads a stored reference. Null when it is malformed. */
export function validateEdgeReference(raw: unknown, kind: string): EdgeReference | null {
  const r = raw as Partial<EdgeReference> | null, vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
  if (!r || typeof r !== "object" || !REFERENCE_KINDS.has(kind)) return null;
  if (typeof r.edge !== "string" || !/^edge-\d+$/.test(r.edge) || typeof r.of !== "string" || r.of.length > 64) return null;
  if (!vec(r.origin) || !vec(r.normal) || Math.hypot(...r.normal) < 1e-9 || !Array.isArray(r.at) || !r.at.every(vec) || r.at.length !== (kind === "addLine" ? 2 : 3)) return null;
  return { edge: r.edge, origin: [...r.origin], normal: [...r.normal], at: r.at.map((p) => [...p] as Vec3), of: r.of };
}

/**
 * The model that a reference at `index` sees: everything before the sketch it
 * belongs to. A sketch cannot refer to what is made after it, and its own
 * curves are named directly.
 */
export function modelBefore(ops: readonly EditOp[], index: number): number {
  let n = index;
  while (n > 0 && SKETCH_KINDS.has(ops[n - 1]!.op)) n--;
  return n;
}

/** What the ops do without their sizes: two lists with the same text number the edges of the same model alike. */
export function structureOf(ops: readonly EditOp[]): string {
  const skip = new Set(["exprs", "label", "folder", "edgeRef", "pointRefs", "targetQueries", "targetQueryKinds"]);
  return JSON.stringify(ops.filter((o) => !o.suppressed), (key, v: unknown) => (skip.has(key) ? undefined : typeof v === "number" ? 0 : v));
}

/** A short name for the way a model is put together. */
export function modelMark(parts: Iterable<string>): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const part of parts) {
    for (let i = 0; i <= part.length; i++) {
      const c = i < part.length ? part.charCodeAt(i) : 0x1f;
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 15);
    }
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

export const pointsOf = (c: FaceCurve): Vec3[] => (c.kind === "line" ? [c.start, c.end] : [c.start, c.mid ?? c.start, c.end]);

/** Whether a curve is where the reference last saw its edge, in either direction. */
export function isWhereItWas(at: readonly Vec3[], c: FaceCurve, tol: number): boolean {
  const now = pointsOf(c), near = (p: Vec3, q: Vec3): boolean => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= tol;
  return now.length === at.length && (at.every((p, i) => near(p, now[i]!)) || at.every((p, i) => near(p, now[now.length - 1 - i]!)));
}

/** The plane of the sketch at the end of the list, if its curves tell. */
export function planeOfSketch(ops: readonly EditOp[]): { origin: Vec3; normal: Vec3 } | undefined {
  const run = ops.slice(modelBefore(ops, ops.length)).filter((o) => !o.suppressed).reverse();
  for (const o of run) {
    const ref = edgeReferenceOf(o);
    if (ref) return { origin: ref.origin, normal: ref.normal };
  }
  for (const o of run) {
    if ((o.op === "addCircleProfile" || o.op === "addArc") && o.center && o.normal) return { origin: o.center, normal: o.normal };
  }
  const lines = run.flatMap((o) => (o.op === "addLine" ? [o] : [])), [first] = lines;
  for (const l of lines.slice(1)) {
    const n = CROSS3(SUB3(first!.end, first!.start), SUB3(l.end, l.start)), size = LEN3(n);
    if (size <= 1e-6 * LEN3(SUB3(first!.end, first!.start)) * LEN3(SUB3(l.end, l.start))) continue;
    const big = n.reduce((a, x) => (Math.abs(x) > Math.abs(a) + 1e-9 * size ? x : a), 0);
    return { origin: first!.start, normal: n.map((x) => (x / size) * Math.sign(big) + 0) as Vec3 };
  }
  return undefined;
}
