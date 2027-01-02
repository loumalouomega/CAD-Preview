/**
 * Which way does a part come out, what is in its way, and in what order does
 * an assembly come apart? Pure: works on the triangles of each part
 * (`partRemoval.ts`). `disassemblyHost.ts` reads the parts off the model and
 * checks the answer with the exact shapes.
 *
 * Whether a part blocks another does not depend on the other parts, so every
 * pair is compared once per direction, and only when the plan asks for it.
 * Where no single part can leave, the smallest group that holds itself
 * together is moved as one.
 */
import type { Vec3 } from "./editOps";
import { clearance, CLEAR, cross, dot, frameAlong, PairView, project, solidOf, unit, type Obstacle, type Projected, type RemovalUnit } from "./partRemoval";

export interface PlanUnit extends RemovalUnit {
  /** What a person calls it. */
  name: string;
  /** Normals of its flat faces and axes of its round ones, largest first. */
  hints: Vec3[];
}

export interface Blocker {
  id: string;
  /** How wide the collision is, mm. A narrow one may be a thread or a press fit. */
  width: number;
  /** How far the part moves before it touches, mm. */
  free: number;
}

export interface Way {
  direction: Vec3;
  label: string;
  /** How far the part has to move until it stands clear of its neighbours, mm. */
  travel: number;
  /** Collisions narrower than the allowance that were ignored. */
  ignored: Blocker[];
}

export interface RemovalAnswer {
  ways: Way[];
  blocked: Array<{ direction: Vec3; label: string; by: Blocker[] }>;
  /** Parts it overlaps where it stands, and by how much at the most. */
  overlapping: Array<{ id: string; depth: number }>;
  /** Without a way of its own: what has to go before it, in order, and then the way it takes. Empty when no order of straight moves frees it. */
  after?: { before: PlanStep[]; then?: PlanStep };
}

export interface PlanStep {
  ids: string[];
  direction: Vec3;
  label: string;
  /** How far the step moves until the parts stand clear, mm. */
  travel: number;
  /** How far to move them in an exploded view, so that nothing meets while the later steps are played, mm. */
  distance: number;
  /** The parts cannot leave one by one in any direction, only together. */
  together: boolean;
}

export interface DisassemblyPlan {
  steps: PlanStep[];
  /** The part that stays. */
  base: string;
  /** Parts that no straight move takes away, with what holds them along the way that is closest to open. */
  stuck: Array<{ id: string; by: string[] }>;
  overlapping: Array<{ a: string; b: string; depth: number }>;
}

/** Directions tried at the most: an axis counts for two. */
export const MAX_AXES = 16;
/** Two directions closer than half a degree are one. */
const SAME = Math.cos((0.5 * Math.PI) / 180);

const AXES: Vec3[] = [[0, 0, 1], [1, 0, 0], [0, 1, 0]];

export function directionLabel(d: Vec3): string {
  for (let i = 0; i < 3; i++) if (Math.abs(d[i]!) > SAME) return `${d[i]! > 0 ? "+" : "−"}${"XYZ"[i]}`;
  return `(${d.map((v) => Number(v.toFixed(3))).join(", ")})`;
}

/**
 * Axes worth trying: the model's own, then what the faces of the parts suggest.
 * A dovetail leaves along neither of its faces, but along the line where two of them meet.
 */
export function candidateAxes(units: readonly Pick<PlanUnit, "hints">[], most = MAX_AXES): Vec3[] {
  const out = [...AXES];
  const add = (d: Vec3): void => {
    if (out.length < most && Math.hypot(...d) > 1e-6 && !out.some((o) => Math.abs(dot(o, unit(d))) > SAME)) out.push(unit(d));
  };
  const longest = Math.max(0, ...units.map((u) => u.hints.length));
  for (let i = 0; i < longest; i++) for (const u of units) if (u.hints[i]) add(u.hints[i]!);
  for (const u of units) for (let i = 0; i < Math.min(6, u.hints.length); i++) for (let j = 0; j < i; j++) add(cross(u.hints[i]!, u.hints[j]!));
  return out;
}

const negated = (d: Vec3): Vec3 => d.map((x) => (x === 0 ? 0 : -x)) as Vec3;

/** Compares parts on demand and remembers the answers. */
export class RemovalCheck {
  readonly axes: Vec3[];
  private readonly seen = new Map<string, Projected>();
  private readonly pairs = new Map<string, PairView>();
  private readonly ways = new Map<string, number>();
  private readonly near: Array<readonly number[] | undefined> = [];
  private readonly closed = new Map<string, Obstacle>();
  /** Every axis both ways: 2k is along axis k and 2k + 1 against it. */
  readonly directions: readonly Vec3[];

  constructor(readonly units: readonly PlanUnit[], readonly allowance: number, axes?: Vec3[]) {
    this.axes = axes ?? candidateAxes(units);
    this.directions = this.axes.flatMap((a) => [a, negated(a)]);
  }

  /** The other units, the closest first: whatever stops a part is mostly right beside it. */
  around(i: number): readonly number[] {
    return (this.near[i] ??= this.units.map((_, o) => ({ o, gap: this.gap(i, o) })).filter((x) => x.o !== i).sort((a, b) => a.gap - b.gap || a.o - b.o).map((x) => x.o));
  }

  private gap(a: number, b: number): number {
    const p = this.view(a, 0), q = this.view(b, 0);
    return Math.hypot(...[0, 1, 2].map((k) => Math.max(0, p.min[k]! - q.max[k]!, q.min[k]! - p.max[k]!)));
  }

  /** Takes a way back that the exact shapes showed to be blocked. */
  close(moving: number, other: number, d: number, by: Obstacle): void { this.closed.set(`${moving}/${other}/${d}`, by); }

  private view(i: number, axis: number, flipped = false): Projected {
    const key = `${i}/${axis}/${flipped}`;
    let p = this.seen.get(key);
    if (!p) this.seen.set(key, (p = flipped ? upsideDown(this.view(i, axis)) : project(this.units[i]!, frameAlong(this.axes[axis]!))));
    return p;
  }

  private pair(a: number, b: number, axis: number): PairView {
    const key = `${a}/${b}/${axis}`;
    let p = this.pairs.get(key);
    if (!p) this.pairs.set(key, (p = new PairView(this.view(a, axis), this.view(b, axis), this.allowance)));
    return p;
  }

  /** What `other` does to `moving` on its way along direction `d`. */
  obstacle(moving: number, other: number, d: number): Obstacle {
    const closed = this.closed.get(`${moving}/${other}/${d}`);
    if (closed) return closed;
    const axis = d >> 1, against = d % 2 === 1;
    const m = this.view(moving, axis), o = this.view(other, axis);
    // Nothing of it lies ahead.
    if (against ? o.min[2] >= m.max[2] - 1e-6 : o.max[2] <= m.min[2] + 1e-6) return CLEAR;
    const p = moving < other ? this.pair(moving, other, axis) : this.pair(other, moving, axis);
    return (moving < other) === against ? p.down : p.up;
  }

  blocks(moving: number, other: number, d: number): boolean {
    return this.obstacle(moving, other, d).width > this.allowance;
  }

  /** Depth of the overlap of two parts where they stand. The axes that were compared already see it from more than one side. */
  overlap(a: number, b: number): number {
    const [i, j] = a < b ? [a, b] : [b, a];
    const x = this.view(i, 0), y = this.view(j, 0);
    if (x.min.some((v, k) => v >= y.max[k]! - this.allowance) || y.min.some((v, k) => v >= x.max[k]! - this.allowance)) return 0;
    let depth = Infinity;
    for (let axis = 0; axis < 3 && depth > this.allowance; axis++) depth = Math.min(depth, this.pair(i, j, axis).overlap);
    return depth > this.allowance ? depth : 0;
  }

  /** How far `moving` goes along direction `d` until it stands clear of the others. */
  travel(moving: number, others: readonly number[], d: number): number {
    return others.reduce((most, o) => {
      const key = `${moving}/${o}/${d}`;
      let way = this.ways.get(key);
      if (way === undefined) this.ways.set(key, (way = clearance(this.view(moving, d >> 1, d % 2 === 1), this.view(o, d >> 1, d % 2 === 1), Math.max(this.allowance, 1e-3))));
      return Math.max(most, way);
    }, 0);
  }

  /** Bounds of a unit in the frame of direction `d`, height counted along it. */
  bounds(i: number, d: number): { min: Vec3; max: Vec3 } {
    return this.view(i, d >> 1, d % 2 === 1);
  }

  /** Everything that has to go along when `start` moves, out of `among`. */
  closure(start: readonly number[], among: readonly number[], d: number, limit = Infinity): Set<number> {
    const taken = new Set(start), queue = [...start];
    for (let m = queue.pop(); m !== undefined; m = queue.pop()) {
      for (const o of among) {
        if (taken.has(o) || !this.blocks(m, o, d)) continue;
        taken.add(o);
        if (taken.size > limit) return taken;
        queue.push(o);
      }
    }
    return taken;
  }
}

function upsideDown(p: Projected): Projected {
  const uvw = p.uvw.slice();
  for (let i = 2; i < uvw.length; i += 3) uvw[i] = -uvw[i]!;
  return { uvw, indices: p.indices, spans: p.spans, min: [p.min[0], p.min[1], -p.max[2]], max: [p.max[0], p.max[1], -p.min[2]] };
}

const others = (n: number, but: number): number[] => Array.from({ length: n }, (_, i) => i).filter((i) => i !== but);

/** Can one part leave the others in a straight line? */
export function checkRemoval(check: RemovalCheck, moving: number): RemovalAnswer {
  const { units } = check, rest = others(units.length, moving), directions = check.directions;
  const answer: RemovalAnswer = { ways: [], blocked: [], overlapping: [] };
  directions.forEach((direction, d) => {
    const label = directionLabel(direction);
    const met = rest.map((o) => ({ id: units[o]!.id, ...check.obstacle(moving, o, d) })).filter((b) => b.width > 0);
    const by = met.filter((b) => b.width > check.allowance).sort((a, b) => a.free - b.free || b.width - a.width);
    if (by.length) answer.blocked.push({ direction, label, by });
    else answer.ways.push({ direction, label, travel: check.travel(moving, rest, d), ignored: met });
  });
  answer.ways.sort((a, b) => a.travel - b.travel);
  for (const o of rest) {
    const depth = check.overlap(moving, o);
    if (depth > 0) answer.overlapping.push({ id: units[o]!.id, depth });
  }
  return answer;
}

export interface PlanOptions {
  /** The part that stays. The largest one by default. */
  base?: string;
}

/** Takes the assembly apart: at every step the part with the shortest clear way, small ones first. */
export function planDisassembly(check: RemovalCheck, options: PlanOptions = {}): DisassemblyPlan {
  const { units } = check, directions = check.directions;
  const solids = units.map(solidOf), volume = (i: number): number => solids[i]!.volume;
  const all = units.map((_, i) => i);
  const wanted = options.base === undefined ? -1 : units.findIndex((u) => u.id === options.base);
  const base = wanted >= 0 ? wanted : all.reduce((a, b) => (volume(b) > volume(a) ? b : a), 0);
  const total = solids.reduce((s, x) => s + x.volume, 0) || 1;
  const middle = [0, 1, 2].map((k) => solids.reduce((s, x) => s + (x.volume / total) * x.centre[k]!, 0)) as Vec3;
  const same = (a: number, b: number): boolean => Math.abs(volume(a) - volume(b)) <= 0.005 * Math.max(volume(a), volume(b)) && units[a]!.hints.length === units[b]!.hints.length;

  // Small parts first. Equal ones differ in the last digits, so they keep the order of the model.
  let left = all.filter((i) => i !== base).sort((a, b) => volume(a) - volume(b));
  left = left.map((i) => ({ i, like: left.find((o) => same(o, i))! })).sort((a, b) => left.indexOf(a.like) - left.indexOf(b.like) || a.i - b.i).map((x) => x.i);
  const taken: Array<{ set: number[]; d: number; travel: number; together: boolean }> = [];
  let last = -1;
  /** The shortest clear way of a set that leaves together. Nearly equal ones are settled by what looks natural. */
  const shortest = (set: readonly number[], ways: readonly number[], rest: readonly number[]): { d: number; travel: number } => {
    const scored = ways.map((d) => {
      const travel = Math.max(...set.map((i) => check.travel(i, rest, d)));
      const outward = set.reduce((s, i) => s + dot(directions[d]!, solids[i]!.centre.map((x, k) => x - middle[k]!) as Vec3), 0);
      return { d, travel, outward };
    });
    const least = Math.min(...scored.map((s) => s.travel)), near = scored.filter((s) => s.travel <= least + Math.max(0.05 * least, 1e-3));
    return near.find((s) => s.d === last) ?? near.sort((a, b) => b.outward - a.outward)[0]!;
  };
  const take = (set: number[], way: { d: number; travel: number }, together: boolean): void => {
    taken.push({ set, d: way.d, travel: way.travel, together });
    left = left.filter((i) => !set.includes(i));
    last = way.d;
  };

  while (left.length) {
    const standing = [base, ...left], stands = new Set(standing);
    const free = (i: number, d: number): boolean => check.around(i).every((o) => !stands.has(o) || !check.blocks(i, o, d));
    // The shortest way first: a cover is lifted off before the seal under it is pulled out sideways.
    const mover = left.flatMap((i) => {
      const ways = directions.map((_, d) => d).filter((d) => free(i, d));
      return ways.length ? [{ i, ...shortest([i], ways, standing.filter((o) => o !== i)) }] : [];
    }).reduce<{ i: number; d: number; travel: number } | undefined>((a, b) => (a && a.travel <= b.travel * 1.001 + 1e-3 ? a : b), undefined);
    if (mover) {
      // The other bolts of the same flange go in the same step.
      take(left.filter((i) => i === mover.i || (same(i, mover.i) && free(i, mover.d))), mover, false);
      continue;
    }
    let best: { set: Set<number>; ways: number[] } | undefined;
    for (const i of left) directions.forEach((_, d) => {
      const set = check.closure([i], standing, d, best?.set.size ?? left.length);
      if (set.has(base) || (best && set.size > best.set.size)) return;
      if (!best || set.size < best.set.size) best = { set, ways: [d] };
      else if ([...set].every((x) => best!.set.has(x))) best.ways.push(d);
    });
    if (!best) break;
    const set = [...best.set].sort((a, b) => a - b);
    take(set, shortest(set, [...new Set(best.ways)], standing.filter((o) => !best!.set.has(o))), true);
  }

  const standing = [base, ...left];
  const stuck = left.map((i) => {
    const held = directions.map((_, d) => standing.filter((o) => o !== i && check.blocks(i, o, d)));
    return { id: units[i]!.id, by: held.reduce((a, b) => (b.length < a.length ? b : a)).map((o) => units[o]!.id) };
  });
  const overlapping: DisassemblyPlan["overlapping"] = [];
  for (const a of all) for (const b of all) if (a < b) {
    const depth = check.overlap(a, b);
    if (depth > 0) overlapping.push({ a: units[a]!.id, b: units[b]!.id, depth });
  }
  return { steps: spread(check, taken), base: units[base]!.id, stuck, overlapping };
}

/** The steps of a plan that `target` has to wait for, and the step that takes it. Steps that only happened to come earlier are left out. */
export function stepsBefore(check: RemovalCheck, plan: DisassemblyPlan, target: string): NonNullable<RemovalAnswer["after"]> {
  const index = new Map(check.units.map((u, i) => [u.id, i])), at = plan.steps.findIndex((s) => s.ids.includes(target));
  if (at < 0) return { before: [] };
  const needed = new Map<number, Set<string>>([[at, new Set(plan.steps[at]!.together ? plan.steps[at]!.ids : [target])]]);
  for (let s = at; s > 0; s--) {
    const d = check.directions.findIndex((x) => x.every((v, k) => v === plan.steps[s]!.direction[k]));
    for (const mover of needed.get(s) ?? []) for (let e = 0; e < s; e++) {
      const earlier = plan.steps[e]!, held = earlier.ids.filter((id) => check.blocks(index.get(mover)!, index.get(id)!, d));
      if (held.length) needed.set(e, new Set([...(needed.get(e) ?? []), ...(earlier.together ? earlier.ids : held)]));
    }
  }
  const only = (s: number): PlanStep => ({ ...plan.steps[s]!, ids: plan.steps[s]!.ids.filter((id) => needed.get(s)!.has(id)) });
  return { before: [...needed.keys()].filter((s) => s !== at).sort((a, b) => a - b).map(only), then: only(at) };
}

/** Rounded up to a figure that a person would choose: 336.2 becomes 340, and 2723 becomes 2750. */
function neat(v: number): number {
  const unit = 10 ** (Math.floor(Math.log10(v)) - 1) / 2;
  return Number((Math.ceil(v / unit - 1e-9) * unit).toPrecision(6));
}

/**
 * Distances for an exploded view. The last part to leave moves least, and each
 * earlier one goes far enough that no later move reaches it.
 */
function spread(check: RemovalCheck, taken: ReadonlyArray<{ set: number[]; d: number; travel: number; together: boolean }>): PlanStep[] {
  const { units } = check, directions = check.directions, boxes = units.map((_, i) => check.bounds(i, 0));
  const gap = 0.05 * Math.hypot(...[0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!)) - Math.min(...boxes.map((b) => b.min[k]!))));
  const placed: Array<{ i: number; move: Vec3 }> = [], steps: PlanStep[] = [];
  for (const step of [...taken].reverse()) {
    const up = directions[step.d]!, { u, v } = frameAlong(check.axes[step.d >> 1]!);
    let distance = step.travel + gap;
    for (const i of step.set) {
      const own = check.bounds(i, step.d);
      for (const p of placed) {
        // The whole way the later part goes, not only where it ends.
        const box = check.bounds(p.i, step.d), shift = [u, v, up].map((axis) => dot(p.move, axis));
        const low = box.min.map((x, k) => x + Math.min(0, shift[k]!)), high = box.max.map((x, k) => x + Math.max(0, shift[k]!));
        if ([0, 1].every((k) => low[k]! < own.max[k]! && high[k]! > own.min[k]!)) distance = Math.max(distance, high[2]! - own.min[2] + gap);
      }
    }
    distance = neat(distance);
    for (const i of step.set) placed.push({ i, move: up.map((x) => x * distance) as Vec3 });
    steps.unshift({ ids: step.set.map((i) => units[i]!.id), direction: up, label: directionLabel(up), travel: step.travel, distance, together: step.together });
  }
  return steps;
}
