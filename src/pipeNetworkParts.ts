/**
 * Names the faces of a new pipe network for boundary conditions: the walls and
 * every open end by the name of its node. A divided network also gets Parts for
 * its blocks, set to structured hexahedra. Pure. Each face is tested against the
 * network's own plan, so other bodies in the model are left alone.
 */
import type { EditOp, Vec3 } from "./editOps";
import type { MeshStructured } from "./meshOptions";
import { isPipeNetwork, pathDistance, planPipeNetwork, type PipePiece, type PipePlan } from "./pipeNetwork";
import { pipeTeeParts, pipeTeePartsNote, type TeeFace, type TeePartSpec } from "./pipeTeeParts";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Two elements at least along every edge of a block, and the mesh size of the model otherwise. */
const BLOCK_DIVISIONS = { divisions: 3, bySize: true } as const;

type Group = { id?: string; faces: readonly TeeFace[] };

/** Parts for the walls, the bore and the open ends, and for the blocks of a divided network. At most `most` ends are named; a large network has too many to be useful. */
export function pipeNetworkParts(op: EditOp, groups: readonly Group[], most = 40): TeePartSpec[] {
  const plan = isPipeNetwork(op) ? planPipeNetwork(op) : [];
  if (Array.isArray(plan)) return [];
  const specs = new Map<string, string[]>(), blocks = new Map<string, string[]>(), smallest = Math.min(...plan.totals.map((t) => t.diameter / 2));
  const put = (into: Map<string, string[]>, name: string, id: string): void => void (into.get(name)?.push(id) ?? into.set(name, [id]));
  const every = (points: readonly Vec3[], pieces: readonly PipePiece[], tol: number, test: (beyond: number) => boolean): boolean =>
    points.length > 0 && pieces.some((piece) => piece.path.some((path) => points.every((p) => test(pathDistance(p, path, tol) - piece.radius))));
  for (const { id, faces } of own(plan, groups)) {
    // One solid is either a pipe or the fluid in it, which has no face on the outside of the pipe.
    const inside: Vec3[] = [];
    const kinds = faces.map(({ faceId, buffers }) => {
      const points: Vec3[] = [];
      for (let i = 0; i + 2 < buffers.positions.length; i += 3) points.push([buffers.positions[i], buffers.positions[i + 1], buffers.positions[i + 2]]);
      inside.push(...points);
      // Tessellated vertices lie on the surfaces, rounded to single precision.
      const tol = (r: number): number => 1e-4 * r + 1e-6 * Math.max(0, ...(points[0] ?? []).map(Math.abs)), on = (pieces: readonly PipePiece[]): boolean => every(points, pieces, tol(smallest), (d) => Math.abs(d) <= tol(smallest));
      const end = points.length > 0 ? plan.ends.find((e) => points.every((p) => { const d = sub(p, e.point); return Math.abs(dot(d, e.direction)) <= tol(e.radius) && size(d) <= e.radius + tol(e.radius); })) : undefined;
      if (end) return { faceId, end };
      return { faceId, wall: on(plan.outer) ? "outer" : on(plan.bore) ? "bore" : undefined };
    });
    // The blocks in the middle of a divided pipe touch no wall.
    const core = plan.blocks !== undefined && every(inside, plan.bore, 1e-3 * smallest, (d) => d <= 1e-3 * smallest);
    if (!core && !kinds.some((k) => k.wall)) continue;
    const pipe = kinds.some((k) => k.wall === "outer"), what = pipe ? "Pipe" : "Fluid";
    if (plan.blocks && id) put(blocks, what, id);
    for (const k of kinds) {
      if (k.end) { if (plan.ends.length <= most) put(specs, `${what} end ${k.end.node}`, k.faceId); }
      else if (k.wall) put(specs, k.wall === "outer" || !pipe ? `${what} wall` : "Pipe bore", k.faceId);
    }
  }
  const order = ["Pipe", "Fluid"].flatMap((what) => [`${what} wall`, `${what} bore`, ...plan.ends.map((e) => `${what} end ${e.node}`)]);
  return [
    ...[...blocks].sort(([a], [b]) => (a < b ? 1 : -1)).map(([name, volumes]) => ({ name, surfaces: [], volumes, meshStructured: BLOCK_DIVISIONS })),
    ...order.flatMap((name) => (specs.has(name) ? [{ name, surfaces: specs.get(name)! }] : [])),
  ];
}

/** The solids that can belong to the network. A divided one has a known number of blocks, the last of the model. */
function own(plan: PipePlan, groups: readonly Group[]): readonly Group[] {
  return plan.blocks ? groups.filter((g) => g.faces.length === 6).slice(-plan.blocks.count) : groups;
}

/** A Part with nothing else set, from its description. */
export const pipePart = ({ name, surfaces, volumes = [], meshStructured }: TeePartSpec): { name: string; volumes: string[]; surfaces: string[]; lines: string[]; points: string[]; meshStructured?: MeshStructured } =>
  ({ name, volumes, surfaces, lines: [], points: [], ...(meshStructured ? { meshStructured } : {}) });

/** The Parts that the last edit names itself, if it makes pipes. */
export function pipeParts(op: EditOp | undefined, groups: readonly Group[]): TeePartSpec[] | undefined {
  if (op?.op === "addPipeTee") return pipeTeeParts(op, groups.flatMap((g) => g.faces));
  return op?.op === "pipeNetwork" ? pipeNetworkParts(op, groups) : undefined;
}

export const pipePartsNote = (op: EditOp | undefined, count: number): string =>
  op?.op === "addPipeTee" ? pipeTeePartsNote(count) : `Created ${count} Parts for the walls and open ends of the pipe network.`;
