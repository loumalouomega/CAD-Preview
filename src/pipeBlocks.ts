/**
 * How the pipes of a network are divided into six-sided blocks, for structured
 * hexahedra. Pure: `pipeBlocksShape.ts` builds what this plans.
 *
 * Across a pipe lies the divided disk of `dividedDisk.ts`: a square core, blocks
 * around it, and one more ring for the wall. At a joint the planes halfway
 * between equal pipes cut the blocks. Two pipes meet in one plane. Three or more
 * give every pipe a plane on each side of a line through the node, square to
 * them all, so the section is also split along that line. Neighbours then hold
 * the same section in their common plane, which works for pipes of one size
 * that lie in one plane.
 */
import type { PipeNetworkOp, Vec3 } from "./editOps";
import { CORE_DEFAULT, coreProblem } from "./dividedDisk";
import type { PipeChain, PipeChainEnd, PipePath, PipeProblem } from "./pipeNetwork";

/** Straight lines that split the section through its centre: along `u`, and square to it. */
export interface SectionLines { along: boolean; across: boolean }

/** Where blocks are cut: with `side`, those on its side by the first plane and the rest by the second. Material on the side of a normal stays. */
export interface BlockJoint { point: Vec3; side?: Vec3; normals: [Vec3] | [Vec3, Vec3] }

export interface BlockChain {
  path: PipePath[];
  /** Direction across the pipe at its start that the section is lined up with. */
  u: Vec3;
  lines: SectionLines;
  /** Outer radius of the fluid, and of the wall around it. */
  radii: [number, number];
  head?: BlockJoint;
  tail?: BlockJoint;
  /** A ring: its end meets its start. */
  closed?: boolean;
}

export interface PipeBlocks { chains: BlockChain[]; core: number; /** How many blocks that makes. */ count: number }

/** So many blocks still fuse in reasonable time. */
export const MAX_PIPE_BLOCKS = 1000;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, s: number, b: Vec3, t: number): Vec3 => [s * a[0] + t * b[0], s * a[1] + t * b[1], s * a[2] + t * b[2]];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => mix(a, 1 / size(a), a, 0);
const EPS = 1e-6;

export const bendAngle = (p: Extract<PipePath, { kind: "arc" }>): number => {
  const from = mix(p.a, 1, p.center, -1), to = mix(p.b, 1, p.center, -1);
  return Math.atan2(dot(cross(from, to), p.axis), dot(from, to));
};

/** `v` after it has gone round a bend with the pipe. */
function turn(v: Vec3, p: PipePath, back = false): Vec3 {
  if (p.kind === "line") return v;
  const a = bendAngle(p) * (back ? -1 : 1), h = dot(v, p.axis);
  return mix(mix(v, Math.cos(a), cross(p.axis, v), Math.sin(a)), 1, p.axis, h * (1 - Math.cos(a)));
}

/** The line that the section is split along at a joint, or why the joint has none. */
function ridge(end: PipeChainEnd): Vec3 | PipeProblem | undefined {
  if (end.mixed) return { node: end.node, message: `the pipes at ${end.node} differ in size, and blocks for hexahedra need equal ones there` };
  const other = end.others.find((d) => size(cross(end.dir, d)) > EPS);
  if (!other) return undefined;
  const line = unit(cross(end.dir, other));
  return end.others.every((d) => Math.abs(dot(d, line)) < EPS) ? line : { node: end.node, message: `the pipes at ${end.node} do not lie in one plane, which blocks for hexahedra need` };
}

/** The plane that cuts the pipe on the side of `w`: of the planes to its neighbours, the one that reaches farthest along the pipe. */
function plane(end: PipeChainEnd, w: Vec3): Vec3 {
  const reach = (d: Vec3): number => dot(w, d) / (1 - dot(end.dir, d));
  return unit(mix(end.dir, 1, end.others.reduce((a, b) => (reach(b) > reach(a) ? b : a)), -1));
}

export function planPipeBlocks(op: PipeNetworkOp, chains: readonly PipeChain[], notes: readonly string[]): PipeBlocks | PipeProblem[] {
  const problems: PipeProblem[] = [], core = op.core ?? CORE_DEFAULT, bad = coreProblem(op);
  if (op.divided === "hexagonal") problems.push({ message: "a hexagonal core does not fit the joints of a pipe network; use the square one" });
  if (bad) problems.push({ message: bad.replace(/\.$/, "") });
  for (const note of notes) problems.push({ message: `${note.replace(/, so they are joined.*$/, "").replace(/\.$/, "")}, which blocks for hexahedra cannot follow` });
  const lined = chains.flatMap((chain) => {
    const at = (end: PipeChainEnd | undefined): Vec3 | undefined => {
      const r = end && ridge(end);
      if (!r || Array.isArray(r)) return r as Vec3 | undefined;
      if (!problems.some((p) => p.node === r.node)) problems.push(r);
      return undefined;
    };
    const first = at(chain.head), last = at(chain.tail), bend = chain.path.find((p) => p.kind === "arc");
    const start = mix(chain.path[0].b, 1, chain.path[0].a, -1);
    const u = first ?? (bend?.kind === "arc" ? bend.axis : undefined) ?? last ?? unit(cross(start, Math.abs(start[0]) < 0.6 * size(start) ? [1, 0, 0] : [0, 1, 0]));
    const end = chain.path.reduce((v, p) => turn(v, p), u), goal = chain.closed ? u : last;
    // The same section fits again after a quarter turn.
    const twist = goal ? Math.acos(Math.min(1, Math.abs(dot(end, goal)))) * (180 / Math.PI) : 0, quarter = twist > 45;
    if (Math.abs(twist - (quarter ? 90 : 0)) > 1e-4) {
      const [from, to] = [chain.head?.node ?? chain.start, chain.tail?.node ?? chain.start];
      problems.push({ node: to, message: `between ${from} and ${to} the pipe turns by ${Number(twist.toPrecision(3))}° about its own axis; blocks for hexahedra need 0° or 90° between two joints` });
    }
    return [{ chain, u, end, quarter, lines: { along: false, across: false } }];
  });
  if (problems.length > 0) return problems;

  // A line that one pipe needs runs on through the joints into its neighbours.
  const joints = new Map<string, SectionLines>();
  for (const { chain } of lined) for (const end of [chain.head, chain.tail]) if (end && end.others.length > 0) joints.set(end.node, { along: end.others.length > 1, across: false });
  const share = (a: SectionLines, b: SectionLines, swap: boolean): boolean => {
    const along = a.along || (swap ? b.across : b.along), across = a.across || (swap ? b.along : b.across);
    const next = swap ? { along: across, across: along } : { along, across }, changed = a.along !== along || a.across !== across || b.along !== next.along || b.across !== next.across;
    Object.assign(a, { along, across });
    Object.assign(b, next);
    return changed;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const { chain, lines, quarter } of lined) {
      const head = chain.head && joints.get(chain.head.node), tail = chain.tail && joints.get(chain.tail.node);
      if (head && share(lines, head, false)) changed = true;
      if (tail && share(lines, tail, quarter)) changed = true;
      if (chain.closed && quarter && lines.along !== lines.across) { lines.along = lines.across = true; changed = true; }
    }
  }

  const joint = (end: PipeChainEnd | undefined): BlockJoint | undefined => {
    if (!end || end.others.length === 0) return undefined;
    const r = ridge(end) as Vec3, side = unit(cross(r, end.dir)), [a, b] = [plane(end, side), plane(end, mix(side, -1, side, 0))];
    return size(mix(a, 1, b, -1)) < EPS ? { point: end.point, normals: [a] } : { point: end.point, side, normals: [a, b] };
  };
  let count = 0;
  const out = lined.map(({ chain, u, lines }): BlockChain => {
    const split = Number(lines.along) + Number(lines.across), around = 4 + 2 * split;
    count += chain.path.length * ((op.create === "pipe" ? 0 : 2 ** split + around) + (op.create === "fluid" ? 0 : around));
    return { path: chain.path, u, lines, radii: [chain.bore, chain.radius], head: joint(chain.head), tail: joint(chain.tail), closed: chain.closed };
  });
  if (count > MAX_PIPE_BLOCKS) return [{ message: `the network would be ${count} blocks; ${MAX_PIPE_BLOCKS} is the most` }];
  return { chains: out, core, count };
}
