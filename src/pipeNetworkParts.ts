/**
 * Names the faces of a new pipe network for boundary conditions: the walls and
 * every open end by the name of its node. Pure. Each face is tested against the
 * network's own plan, so other bodies in the model are left alone.
 */
import type { EditOp, Vec3 } from "./editOps";
import { isPipeNetwork, planPipeNetwork, type PipePath, type PipePiece } from "./pipeNetwork";
import { pipeTeeParts, pipeTeePartsNote, type TeeFace, type TeePartSpec } from "./pipeTeeParts";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** How far `p` is from a path, or Infinity beside its ends. */
function distance(p: Vec3, path: PipePath, slack: number): number {
  if (path.kind === "line") {
    const along = sub(path.b, path.a), length = size(along), d = sub(p, path.a), s = dot(d, along) / length;
    return s < -slack || s > length + slack ? Infinity : Math.sqrt(Math.max(0, dot(d, d) - s * s));
  }
  const d = sub(p, path.center), h = dot(d, path.axis), flat: Vec3 = [d[0] - h * path.axis[0], d[1] - h * path.axis[1], d[2] - h * path.axis[2]], r = size(flat);
  const mid = sub(path.mid, path.center), half = dot(sub(path.a, path.center), mid) / path.radius ** 2;
  return dot(flat, mid) / (r * path.radius) < half - slack / path.radius ? Infinity : Math.hypot(r - path.radius, h);
}

/** Parts for the walls, the bore and the open ends. At most `most` ends are named; a large network has too many to be useful. */
export function pipeNetworkParts(op: EditOp, groups: readonly { faces: readonly TeeFace[] }[], most = 40): TeePartSpec[] {
  const plan = isPipeNetwork(op) ? planPipeNetwork(op) : [];
  if (Array.isArray(plan)) return [];
  const specs = new Map<string, string[]>();
  const put = (name: string, id: string): void => void (specs.get(name)?.push(id) ?? specs.set(name, [id]));
  const on = (points: readonly Vec3[], pieces: readonly PipePiece[], tol: number): boolean =>
    pieces.some((piece) => piece.path.some((path) => points.every((p) => Math.abs(distance(p, path, tol) - piece.radius) <= tol)));
  for (const { faces } of groups) {
    // One solid is either a pipe or the fluid in it, which has no face on the outside of the pipe.
    const kinds = faces.map(({ faceId, buffers }) => {
      const points: Vec3[] = [];
      for (let i = 0; i + 2 < buffers.positions.length; i += 3) points.push([buffers.positions[i], buffers.positions[i + 1], buffers.positions[i + 2]]);
      // Tessellated vertices lie on the surfaces, rounded to single precision.
      const tol = (r: number): number => 1e-4 * r + 1e-6 * Math.max(0, ...(points[0] ?? []).map(Math.abs));
      if (points.length === 0) return { faceId };
      const end = plan.ends.find((e) => points.every((p) => { const d = sub(p, e.point); return Math.abs(dot(d, e.direction)) <= tol(e.radius) && size(d) <= e.radius + tol(e.radius); }));
      if (end) return { faceId, end };
      const smallest = Math.min(...plan.totals.map((t) => t.diameter / 2));
      return { faceId, wall: on(points, plan.outer, tol(smallest)) ? "outer" : on(points, plan.bore, tol(smallest)) ? "bore" : undefined };
    });
    if (!kinds.some((k) => k.wall)) continue;
    const pipe = kinds.some((k) => k.wall === "outer"), what = pipe ? "Pipe" : "Fluid";
    for (const k of kinds) {
      if (k.end) { if (plan.ends.length <= most) put(`${what} end ${k.end.node}`, k.faceId); }
      else if (k.wall) put(k.wall === "outer" || !pipe ? `${what} wall` : "Pipe bore", k.faceId);
    }
  }
  const order = ["Pipe", "Fluid"].flatMap((what) => [`${what} wall`, `${what} bore`, ...plan.ends.map((e) => `${what} end ${e.node}`)]);
  return order.flatMap((name) => (specs.has(name) ? [{ name, surfaces: specs.get(name)! }] : []));
}

/** The Parts that the last edit names itself, if it makes pipes. */
export function pipeParts(op: EditOp | undefined, groups: readonly { faces: readonly TeeFace[] }[]): TeePartSpec[] | undefined {
  if (op?.op === "addPipeTee") return pipeTeeParts(op, groups.flatMap((g) => g.faces));
  return op?.op === "pipeNetwork" ? pipeNetworkParts(op, groups) : undefined;
}

export const pipePartsNote = (op: EditOp | undefined, count: number): string =>
  op?.op === "addPipeTee" ? pipeTeePartsNote(count) : `Created ${count} Parts for the walls and open ends of the pipe network.`;
