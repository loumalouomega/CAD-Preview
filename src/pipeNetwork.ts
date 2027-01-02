/**
 * Pipe networks: nodes, runs of pipe between them, and a bend or a sharp joint
 * at each node. Pure. `planPipeNetwork` decides how every joint is made and
 * says in numbers why a network cannot be built; `occtOperations.ts` sweeps,
 * cuts and joins what it returns. `pipeTable.ts` reads and writes the table.
 *
 * At a node with several pipes the widest ones are cut along the planes halfway
 * between them, so equal pipes meet without a gap at any angle. Narrower pipes
 * start on the node, inside the wide ones.
 */
import type { EditOp, PipeNetworkOp, Vec3 } from "./editOps";
import { planPipeBlocks, type PipeBlocks } from "./pipeBlocks";
import { MAX_PIPES } from "./pipeLimits";

export interface PipeProblem {
  message: string;
  /** What the problem is about, so that an importer can name the line. */
  node?: string;
  /** The bend of `node`, which a table can hold on a line of its own. */
  bend?: boolean;
  run?: number;
}

export type PipePath = { kind: "line"; a: Vec3; b: Vec3 } | { kind: "arc"; a: Vec3; mid: Vec3; b: Vec3; center: Vec3; axis: Vec3; radius: number };

/** Material on the side of `normal` stays. */
export interface PipeCut { point: Vec3; normal: Vec3 }

/** One smooth length of pipe: a disc of `radius` swept along `path`. Only a single straight piece has cuts. */
export interface PipePiece { radius: number; path: PipePath[]; cuts: PipeCut[] }

/** One end of a pipe where others start. */
export interface PipeChainEnd {
  node: string;
  point: Vec3;
  /** Along the pipe, away from the node. */
  dir: Vec3;
  /** The equal pipes that it is cut against, as directions away from the node. Empty at an open end. */
  others: Vec3[];
  /** A pipe of another size meets here. */
  mixed: boolean;
}

/** A pipe from one joint or open end to the next, through its bends. Its path starts behind a joint, by enough for the cuts. */
export interface PipeChain {
  radius: number;
  bore: number;
  path: PipePath[];
  start: string;
  /** Missing for a ring, which starts in the middle of a pipe. */
  head?: PipeChainEnd;
  tail?: PipeChainEnd;
  closed?: boolean;
}

export interface PipeEnd { node: string; point: Vec3; /** Out of the pipe. */ direction: Vec3; radius: number; bore: number }

export interface PipePlan {
  outer: PipePiece[];
  bore: PipePiece[];
  /** The bore again, a little longer at the open ends, so that it cuts through them. */
  through: PipePiece[];
  ends: PipeEnd[];
  /** Separate networks: nodes that no pipe joins. */
  groups: number;
  bends: number;
  /** Length along the axes, with the bends, per diameter and wall. */
  totals: { diameter: number; thickness: number; length: number }[];
  /** Where pipes touch or cross without a node. */
  notes: string[];
  /** With `divided`: the blocks for hexahedra. */
  blocks?: PipeBlocks;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const n = size(a); return [a[0] / n, a[1] / n, a[2] / n]; };
const show = (n: number): string => String(Number(n.toPrecision(5)));

/** Two directions closer than this are the same (sine of the angle). */
const PARALLEL = 1e-6;

/** Every node where it is, or the nodes whose positions wait for each other. */
export function pipeNodePositions(op: Pick<PipeNetworkOp, "names" | "positions" | "from">): { at: Map<string, Vec3>; problems: PipeProblem[] } {
  const at = new Map<string, Vec3>(), problems: PipeProblem[] = [], index = new Map(op.names.map((n, i) => [n, i]));
  op.names.forEach((name) => {
    const chain: string[] = [];
    let next: string | undefined = name;
    while (next !== undefined && next !== "" && !at.has(next) && !chain.includes(next) && index.has(next)) {
      chain.push(next);
      next = op.from?.[index.get(next)!] || "";
    }
    if (next !== undefined && next !== "" && !at.has(next)) {
      if (!index.has(next)) problems.push({ node: chain[chain.length - 1], message: `node ${chain[chain.length - 1]} starts from ${next}, which is not in the table` });
      else if (chain[0] === name && chain.includes(next) && next === name) problems.push({ node: name, message: `the position of ${[...chain, name].join(" depends on ")}` });
      return;
    }
    for (const n of chain.reverse()) {
      const i = index.get(n)!, base = op.from?.[i] ? at.get(op.from[i]!)! : ([0, 0, 0] as Vec3);
      at.set(n, add(base, op.positions[i]));
    }
  });
  return { at, problems };
}

interface Segment { a: string; b: string; run: number; radius: number; bore: number; length: number; dir: Vec3 }
/** A pipe as it leaves a node. */
interface Arm { segment: number; dir: Vec3; far: string }

const pipeName = (s: Pick<Segment, "a" | "b">): string => `${s.a}–${s.b}`;

/** How far pipe `i` has to run before it is clear of pipe `j`, `cos` being that of the angle between them. */
function clearance(ri: number, rj: number, cos: number): number {
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  if (sin < PARALLEL) return cos < 0 ? 0 : Infinity;
  const far = (ri * cos + rj) / sin;
  return Math.max(0, cos < 0 ? Math.min(far, rj) : far);
}

/** Shortest distance between two straight pieces. */
export function segmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2);
  const clamp = (x: number): number => Math.min(1, Math.max(0, x)), den = a * e - b * b;
  let s = den > 1e-12 * a * e ? clamp((b * f - c * e) / den) : 0;
  const t = clamp((b * s + f) / e);
  s = clamp((b * t - c) / a);
  return size(sub(add(p1, d1, s), add(p2, d2, t)));
}

/** The joints and pieces of a network, or everything that is wrong with it. */
export function planPipeNetwork(op: PipeNetworkOp): PipePlan | PipeProblem[] {
  const { at, problems } = pipeNodePositions(op);
  if (problems.length > 0) return problems;
  const segments: Segment[] = [], seen = new Map<string, number>();
  op.runs.forEach((run, r) => {
    const radius = (op.diameters?.[r] || op.diameter) / 2, wall = op.thicknesses?.[r] || op.thickness;
    if (!(wall < radius)) problems.push({ run: r, message: `run ${r + 1}: the wall ${show(wall)} leaves no bore in a pipe of diameter ${show(2 * radius)}` });
    for (let i = 0; i + 1 < run.length; i++) {
      const [a, b] = [run[i], run[i + 1]], key = [a, b].sort().join("\n"), d = sub(at.get(b)!, at.get(a)!), length = size(d);
      if (!(length > 1e-9)) { problems.push({ run: r, message: `nodes ${a} and ${b} are at the same place` }); continue; }
      if (seen.has(key)) { problems.push({ run: r, message: `the pipe ${a}–${b} is in the table twice` }); continue; }
      seen.set(key, segments.length);
      segments.push({ a, b, run: r, radius, bore: Number((radius - wall).toPrecision(12)), length, dir: unit(d) });
    }
  });
  if (segments.length > MAX_PIPES) problems.push({ message: `the network has ${segments.length} pipes; ${MAX_PIPES} is the most` });
  if (problems.length > 0) return problems;

  const arms = new Map<string, Arm[]>();
  const leave = (node: string, arm: Arm): void => void (arms.get(node)?.push(arm) ?? arms.set(node, [arm]));
  segments.forEach((s, i) => {
    leave(s.a, { segment: i, dir: s.dir, far: s.b });
    leave(s.b, { segment: i, dir: [-s.dir[0], -s.dir[1], -s.dir[2]], far: s.a });
  });

  // What each node takes from the pipes that meet there.
  const taken = segments.map(() => ({ a: 0, b: 0 })), smooth = new Map<string, number>(), ends: PipeEnd[] = [];
  const take = (node: string, arm: Arm, length: number): void => {
    const s = segments[arm.segment], side = s.a === node ? "a" : "b";
    taken[arm.segment][side] = Math.max(taken[arm.segment][side], length);
  };
  op.names.forEach((node, i) => {
    const here = arms.get(node) ?? [], bend = op.bends?.[i] ?? 0;
    if (bend > 0 && here.length !== 2) problems.push({ node, bend: true, message: `a bend needs exactly two pipes, and ${here.length === 0 ? "none ends" : here.length === 1 ? "only one ends" : `${here.length} meet`} at ${node}` });
    if (here.length === 1) {
      const s = segments[here[0].segment], d = here[0].dir;
      ends.push({ node, point: at.get(node)!, direction: [-d[0], -d[1], -d[2]], radius: s.radius, bore: s.bore });
    } else if (here.length === 2) {
      const [p, q] = here, [s, t] = [segments[p.segment], segments[q.segment]], cos = dot(p.dir, q.dir), straight = size(cross(p.dir, q.dir)) < PARALLEL;
      if (s.radius !== t.radius || s.bore !== t.bore) problems.push({ node, message: `the pipe changes from ${show(2 * s.radius)} × ${show(s.radius - s.bore)} to ${show(2 * t.radius)} × ${show(t.radius - t.bore)} at ${node}, where only two pipes meet; give both the same size` });
      else if (straight && cos > 0) problems.push({ node, message: `the pipe turns back on itself at ${node}` });
      else if (straight) {
        if (bend > 0) problems.push({ node, bend: true, message: `the pipes at ${node} are in line, so there is nothing to bend` });
        smooth.set(node, 0);
      } else if (bend > 0) {
        if (!(bend > s.radius)) problems.push({ node, bend: true, message: `the bend radius ${show(bend)} at ${node} must be larger than the pipe's own radius ${show(s.radius)}` });
        const leg = bend * Math.sqrt((1 + cos) / (1 - cos));
        for (const arm of here) take(node, arm, leg);
        smooth.set(node, bend);
      } else for (const arm of here) take(node, arm, clearance(s.radius, s.radius, cos));
    } else if (here.length > 2) {
      for (const [key, what] of [["radius", "pipe"], ["bore", "bore"]] as const) {
        const widest = Math.max(...here.map((h) => segments[h.segment][key])), wide = here.filter((h) => segments[h.segment][key] === widest);
        if (wide.length < 2) {
          problems.push({ node, message: `the widest ${what} (${show(2 * widest)}, pipe ${pipeName(segments[wide[0].segment])}) ends at ${node}; let it run on past the node, or give another pipe there the same size` });
          break;
        }
      }
      for (const p of here) {
        const s = segments[p.segment];
        for (const q of here) if (q !== p) {
          const away = clearance(s.radius, segments[q.segment].radius, dot(p.dir, q.dir));
          if (away === Infinity) { if (p.segment < q.segment) problems.push({ node, message: `the pipes to ${p.far} and ${q.far} leave ${node} in the same direction` }); }
          else take(node, p, away);
        }
      }
    }
  });
  if (problems.length > 0) return problems;
  segments.forEach((s, i) => {
    const { a, b } = taken[i], room = s.length - a - b, bends = [s.a, s.b].filter((n) => (smooth.get(n) ?? 0) > 0);
    // A bend may follow another without a straight piece between them. A joint needs one.
    const joints = (a > 0 && !bends.includes(s.a)) || (b > 0 && !bends.includes(s.b));
    if (room >= (joints ? 1e-6 : -1e-9) * s.length) return;
    const needs = [a > 0 ? `${show(a)} at ${s.a}` : "", b > 0 ? `${show(b)} at ${s.b}` : ""].filter(Boolean).join(" and ");
    const own = bends.length > 0 ? { node: bends[0], bend: true } : { run: s.run };
    problems.push({ ...own, message: `the pipe ${pipeName(s)} is ${show(s.length)} long, but its ${bends.length === (Math.min(a, b) > 0 ? 2 : 1) ? "bend" : "joint"}${Math.min(a, b) > 0 ? "s need" : " needs"} ${needs}` });
  });
  if (problems.length > 0) return problems;

  const totals: PipePlan["totals"] = [];
  const arcLength = (node: string): number => { const r = smooth.get(node) ?? 0; if (!r) return 0; const [p, q] = arms.get(node)!; return r * (Math.PI - Math.acos(Math.min(1, Math.max(-1, dot(p.dir, q.dir))))); };
  segments.forEach((s, i) => {
    const bent = (n: string, cut: number): number => ((smooth.get(n) ?? 0) > 0 ? arcLength(n) / 2 - cut : 0);
    const length = s.length + bent(s.a, taken[i].a) + bent(s.b, taken[i].b), diameter = 2 * s.radius, thickness = s.radius - s.bore;
    const row = totals.find((t) => t.diameter === diameter && Math.abs(t.thickness - thickness) < 1e-9);
    if (row) row.length += length; else totals.push({ diameter, thickness: Number(thickness.toPrecision(12)), length });
  });
  const layout = (key: "radius" | "bore", longer = false) => pieces(segments, arms, smooth, at, key, longer), outer = layout("radius"), notes = touching(segments, at);
  const blocks = op.divided ? planPipeBlocks(op, outer.chains, notes) : undefined;
  if (Array.isArray(blocks)) return blocks;
  return {
    outer: outer.pieces, bore: layout("bore").pieces, through: layout("bore", true).pieces, ends, groups: countGroups(segments), bends: [...smooth.values()].filter((r) => r > 0).length, totals, notes,
    ...(blocks ? { blocks } : {}),
  };
}

function countGroups(segments: readonly Segment[]): number {
  const root = new Map<string, string>();
  const find = (n: string): string => { let r = n; while (root.has(r) && root.get(r) !== r) r = root.get(r)!; return r; };
  for (const s of segments) { for (const n of [s.a, s.b]) if (!root.has(n)) root.set(n, n); root.set(find(s.a), find(s.b)); }
  return new Set([...root.keys()].map(find)).size;
}

function touching(segments: readonly Segment[], at: Map<string, Vec3>): string[] {
  const notes: string[] = [];
  segments.forEach((s, i) => segments.slice(i + 1).forEach((t) => {
    if ([s.a, s.b].some((n) => n === t.a || n === t.b)) return;
    const gap = segmentDistance(at.get(s.a)!, at.get(s.b)!, at.get(t.a)!, at.get(t.b)!) - s.radius - t.radius;
    if (gap < 1e-9 * s.radius) notes.push(`The pipes ${pipeName(s)} and ${pipeName(t)} touch without a node between them, so they are joined where they meet.`);
  }));
  return notes.length > 5 ? [...notes.slice(0, 5), `${notes.length - 5} more pairs of pipes touch without a node.`] : notes;
}

/** The neighbours whose halfway plane really cuts a pipe along `dir`: around a crossing, the pipe straight ahead is hidden behind those at the sides. */
function cutting(dir: Vec3, others: readonly Vec3[]): Vec3[] {
  const e1 = unit(cross(dir, Math.abs(dir[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(dir, e1), needed = new Set<Vec3>();
  for (let i = 0; i < 360; i++) {
    const a = (i * Math.PI) / 180, side = add([0, 0, 0], add([Math.cos(a) * e1[0], Math.cos(a) * e1[1], Math.cos(a) * e1[2]], e2, Math.sin(a)));
    // Where this line on the pipe's surface meets each plane, in radii along the axis.
    const starts = others.map((d) => dot(side, d) / (1 - dot(dir, d))), most = Math.max(...starts), first = starts.filter((s) => s > most - 1e-9);
    if (first.length === 1) needed.add(others[starts.indexOf(most)]);
  }
  return others.filter((d) => needed.has(d));
}

function pieces(segments: readonly Segment[], arms: Map<string, Arm[]>, smooth: Map<string, number>, at: Map<string, Vec3>, key: "radius" | "bore", longer: boolean): { pieces: PipePiece[]; chains: PipeChain[] } {
  /** The other pipe of a straight or bent joint, or of a wide pipe that runs through between narrower ones. */
  const onward = (node: string, segment: number): Arm | undefined => {
    const here = arms.get(node)!, other = here.filter((h) => h.segment !== segment);
    if (smooth.has(node)) return other[0];
    const widest = Math.max(...here.map((h) => segments[h.segment][key])), wide = here.filter((h) => segments[h.segment][key] === widest);
    const mine = wide.find((h) => h.segment === segment);
    if (here.length < 3 || !mine || wide.length !== 2) return undefined;
    const next = wide.find((h) => h !== mine)!;
    return size(cross(mine.dir, next.dir)) < PARALLEL ? next : undefined;
  };
  /** The planes that cut a pipe where it joins equal ones, and how far it starts behind the node for that. */
  const joint = (node: string, segment: number): { back: number; cuts: PipeCut[] } => {
    const here = arms.get(node)!, mine = here.find((h) => h.segment === segment)!, r = segments[segment][key];
    if (here.length === 1) return { back: longer ? segments[segment].radius - r : 0, cuts: [] };
    const equal = here.filter((h) => h !== mine && segments[h.segment][key] === r);
    if (here.some((h) => segments[h.segment][key] > r) || equal.length === 0) return { back: 0, cuts: [] };
    const back = r * (1 + Math.max(...equal.map((h) => { const cos = dot(mine.dir, h.dir); return Math.sqrt((1 + cos) / (1 - cos)); })));
    return { back, cuts: cutting(mine.dir, equal.map((h) => h.dir)).map((d) => ({ point: at.get(node)!, normal: unit(sub(mine.dir, d)) })) };
  };
  const chainEnd = (node: string, segment: number): PipeChainEnd => {
    const here = arms.get(node)!, mine = here.find((h) => h.segment === segment)!, s = segments[segment], rest = here.filter((h) => h !== mine);
    return { node, point: at.get(node)!, dir: mine.dir, others: rest.map((h) => h.dir), mixed: rest.some((h) => segments[h.segment].radius !== s.radius || segments[h.segment].bore !== s.bore) };
  };
  const used = new Set<number>(), out: PipePiece[] = [], chains: PipeChain[] = [];
  /** The corners from one end of a smooth length of pipe to the other. */
  const walk = (start: string, first: number): { nodes: string[]; last: number } => {
    const nodes = [start];
    for (let node = start, segment = first; ; ) {
      used.add(segment);
      node = segments[segment].a === node ? segments[segment].b : segments[segment].a;
      nodes.push(node);
      const next = onward(node, segment);
      if (!next || used.has(next.segment)) return { nodes, last: segment };
      segment = next.segment;
    }
  };
  const path = (corners: Vec3[], radii: number[]): PipePath[] => {
    const items: PipePath[] = [];
    let from = corners[0];
    for (let i = 1; i < corners.length; i++) {
      if (i < corners.length - 1 && !(radii[i] > 0)) continue;
      let to = corners[i], bend: PipePath | undefined;
      if (i < corners.length - 1) {
        // A node in line has been passed over, and the direction is the same.
        const u = unit(sub(corners[i], corners[i - 1])), v = unit(sub(corners[i + 1], corners[i])), cos = dot(u, v), leg = radii[i] * Math.sqrt((1 - cos) / (1 + cos));
        const inward = unit(sub(v, u)), center = add(corners[i], inward, Math.hypot(radii[i], leg));
        to = add(corners[i], u, -leg);
        bend = { kind: "arc", a: to, mid: add(center, inward, -radii[i]), b: add(corners[i], v, leg), center, axis: unit(cross(u, v)), radius: radii[i] };
      }
      if (size(sub(to, from)) > 1e-7 * size(sub(corners[i], corners[i - 1]))) items.push({ kind: "line", a: from, b: to });
      if (bend) { items.push(bend); from = (bend as { b: Vec3 }).b; }
    }
    return items;
  };
  const make = (start: string, first: number): void => {
    const radius = segments[first][key], { nodes, last } = walk(start, first), corners = nodes.map((n) => at.get(n)!);
    const head = joint(start, first), tail = joint(nodes[nodes.length - 1], last), n = corners.length;
    corners[0] = add(corners[0], unit(sub(corners[0], corners[1])), head.back);
    corners[n - 1] = add(corners[n - 1], unit(sub(corners[n - 1], corners[n - 2])), tail.back);
    const items = path(corners, nodes.map((node, i) => (i > 0 && i < n - 1 ? smooth.get(node) ?? 0 : 0)));
    chains.push({ radius, bore: segments[first].bore, path: [...items], start, head: chainEnd(start, first), tail: chainEnd(nodes[n - 1], last) });
    if (items.length === 1) return void out.push({ radius, path: items, cuts: [...head.cuts, ...tail.cuts] });
    // The planes of a joint cut its own straight leg, never a pipe that bends back past it.
    if (head.cuts.length > 0) out.push({ radius, path: items.splice(0, 1), cuts: head.cuts });
    const final = tail.cuts.length > 0 ? items.splice(-1) : [];
    if (items.length > 0) out.push({ radius, path: items, cuts: [] });
    if (final.length > 0) out.push({ radius, path: final, cuts: tail.cuts });
  };
  for (const [node, here] of arms) for (const arm of here) if (!used.has(arm.segment) && !onward(node, arm.segment)) make(node, arm.segment);
  // What is left runs in circles: each is cut in two, since a pipe cannot end where it starts.
  segments.forEach((s, i) => {
    if (used.has(i)) return;
    const { nodes } = walk(s.a, i), middle = add(at.get(s.a)!, sub(at.get(s.b)!, at.get(s.a)!), 0.5), round = nodes.slice(1);
    const items = path([middle, ...round.map((n) => at.get(n)!), middle], [0, ...round.map((n) => smooth.get(n) ?? 0), 0]), half = Math.ceil(items.length / 2);
    chains.push({ radius: s[key], bore: s.bore, path: items, start: s.a, closed: true });
    out.push({ radius: s[key], path: items.slice(0, half), cuts: [] }, { radius: s[key], path: items.slice(half), cuts: [] });
  });
  return { pieces: out, chains };
}

/** How far `p` is from a path, or Infinity beside its ends. */
export function pathDistance(p: Vec3, path: PipePath, slack: number): number {
  if (path.kind === "line") {
    const along = sub(path.b, path.a), length = size(along), d = sub(p, path.a), s = dot(d, along) / length;
    return s < -slack || s > length + slack ? Infinity : Math.sqrt(Math.max(0, dot(d, d) - s * s));
  }
  const d = sub(p, path.center), h = dot(d, path.axis), flat = add(d, path.axis, -h), r = size(flat), mid = sub(path.mid, path.center), half = dot(sub(path.a, path.center), mid) / path.radius ** 2;
  return dot(flat, mid) / (r * path.radius) < half - slack / path.radius ? Infinity : Math.hypot(r - path.radius, h);
}

export const isPipeNetwork = (op: EditOp | undefined): op is PipeNetworkOp => op?.op === "pipeNetwork";

/** One line for messages and the edit history: "3 runs, 12 nodes, 2 bends". */
export function describePipeNetwork(op: PipeNetworkOp): string {
  const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`, bends = (op.bends ?? []).filter((b) => b > 0).length;
  return [count(op.runs.length, "run"), count(op.names.length, "node"), ...(bends > 0 ? [count(bends, "bend")] : [])].join(", ");
}
