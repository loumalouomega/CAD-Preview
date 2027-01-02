/**
 * Does one part stand in the way of another that moves along a straight line?
 * Pure triangles, no kernel. Both parts are cut by a grid of lines parallel to
 * the move. On each line the two are a few intervals, and sliding one along
 * shows whether they ever overlap by more than they do where they stand.
 *
 * So a part is not stopped by what it only rubs against, and a press fit or a
 * thread drawn as overlapping cylinders comes out along its own axis.
 */
import type { Vec3 } from "./editOps";

/** What moves as one: a Part with all its solids, or a single solid. */
export interface RemovalUnit {
  id: string;
  /** Closed and outward, in mm. Solids of one unit may follow each other in the list. */
  positions: Float32Array;
  indices: Uint32Array;
}

export interface Frame { u: Vec3; v: Vec3; w: Vec3 }

/** A unit seen along one axis: coordinates across the axis, and height along it. */
export interface Projected {
  uvw: Float64Array;
  indices: Uint32Array;
  /** Bounds of each triangle across the axis: least u, most u, least v, most v. */
  spans: Float64Array;
  min: Vec3;
  max: Vec3;
}

export interface Obstacle {
  /** How wide the collision is, across the move: the widest disc that fits into it. 0 when nothing collides. */
  width: number;
  /** How far the part moves before it touches. */
  free: number;
}

export const CLEAR: Obstacle = { width: 0, free: Infinity };

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec3): Vec3 => { const n = Math.hypot(a[0], a[1], a[2]); return [a[0] / n, a[1] / n, a[2] / n]; };

/** Axes across `direction`, along the model's own axes where they can be, so that boxes stay boxes. */
export function frameAlong(direction: Vec3): Frame {
  const w = unit(direction);
  const least = [0, 1, 2].reduce((best, i) => (Math.abs(w[i]!) < Math.abs(w[best]!) - 1e-9 ? i : best), 0);
  const u = unit(cross([0, 1, 2].map((i) => (i === least ? 1 : 0)) as Vec3, w));
  return { u, v: cross(w, u), w };
}

export function project(unitMesh: RemovalUnit, frame: Frame): Projected {
  const p = unitMesh.positions, uvw = new Float64Array(p.length);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const axes = [frame.u, frame.v, frame.w];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = axes[k]!, c = p[i]! * a[0] + p[i + 1]! * a[1] + p[i + 2]! * a[2];
      uvw[i + k] = c;
      if (c < min[k]!) min[k] = c;
      if (c > max[k]!) max[k] = c;
    }
  }
  const indices = unitMesh.indices, spans = new Float64Array(Math.floor(indices.length / 3) * 4);
  for (let t = 0, i = 0; i < spans.length; t += 3, i += 4) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    spans[i] = Math.min(uvw[a]!, uvw[b]!, uvw[c]!);
    spans[i + 1] = Math.max(uvw[a]!, uvw[b]!, uvw[c]!);
    spans[i + 2] = Math.min(uvw[a + 1]!, uvw[b + 1]!, uvw[c + 1]!);
    spans[i + 3] = Math.max(uvw[a + 1]!, uvw[b + 1]!, uvw[c + 1]!);
  }
  return { uvw, indices, spans, min, max };
}

interface Window { u0: number; v0: number; du: number; dv: number; n: number }

/** Where the lines of a window enter and leave one unit, line by line: `start[c]` to `start[c + 1]` in `at`. */
interface Hits { start: Uint32Array; at: Float64Array; sign: Int8Array }

/** Crossings as they are found, kept from call to call so that nothing is allocated per crossing. */
let found = { cell: new Uint32Array(1 << 16), height: new Float64Array(1 << 16), sign: new Int8Array(1 << 16) };

/**
 * Crossings of the grid lines with the triangles. Two triangles that share an
 * edge compute the same crossing with every row, so no line slips through.
 */
function hitsOf(p: Projected, win: Window): Hits {
  const { u0, v0, du, dv, n } = win, { uvw, indices, spans } = p, uEnd = u0 + n * du, vEnd = v0 + n * dv;
  let count = 0;
  for (let t = 0, s = 0; s < spans.length; t += 3, s += 4) {
    if (spans[s + 3]! < v0 || spans[s + 2]! > vEnd || spans[s + 1]! < u0 || spans[s]! > uEnd) continue;
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const au = uvw[a]!, av = uvw[a + 1]!, bu = uvw[b]!, bv = uvw[b + 1]!, cu = uvw[c]!, cv = uvw[c + 1]!;
    const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
    if (area === 0) continue;
    const aw = uvw[a + 2]!, bw = uvw[b + 2]!, cw = uvw[c + 2]!, low = Math.min(aw, bw, cw), high = Math.max(aw, bw, cw), sign = area > 0 ? -1 : 1;
    const first = Math.max(0, Math.ceil((spans[s + 2]! - v0) / dv - 0.5)), last = Math.min(n - 1, Math.floor((spans[s + 3]! - v0) / dv - 0.5));
    for (let row = first; row <= last; row++) {
      const y = v0 + (row + 0.5) * dv;
      let from = Infinity, to = -Infinity;
      for (let e = 0; e < 3; e++) {
        let pu = e === 0 ? au : e === 1 ? bu : cu, pv = e === 0 ? av : e === 1 ? bv : cv, qu = e === 0 ? bu : e === 1 ? cu : au, qv = e === 0 ? bv : e === 1 ? cv : av;
        if (pv <= y === qv <= y) continue;
        if (pv > qv) { const x = pu, z = pv; pu = qu; pv = qv; qu = x; qv = z; }
        const x = pu + ((y - pv) / (qv - pv)) * (qu - pu);
        if (x < from) from = x;
        if (x > to) to = x;
      }
      if (!(from < to)) continue;
      const i0 = Math.max(0, Math.ceil((from - u0) / du - 0.5)), i1 = Math.min(n - 1, Math.ceil((to - u0) / du - 0.5) - 1);
      if (count + n > found.cell.length) {
        const more = { cell: new Uint32Array(found.cell.length * 2), height: new Float64Array(found.cell.length * 2), sign: new Int8Array(found.cell.length * 2) };
        more.cell.set(found.cell); more.height.set(found.height); more.sign.set(found.sign);
        found = more;
      }
      for (let i = i0; i <= i1; i++) {
        const x = u0 + (i + 0.5) * du;
        const r = ((x - au) * (cv - av) - (y - av) * (cu - au)) / area, q = ((bu - au) * (y - av) - (bv - av) * (x - au)) / area;
        found.cell[count] = row * n + i;
        found.height[count] = Math.min(high, Math.max(low, aw + r * (bw - aw) + q * (cw - aw)));
        found.sign[count++] = sign;
      }
    }
  }
  const start = new Uint32Array(n * n + 1);
  for (let k = 0; k < count; k++) start[found.cell[k]! + 1]!++;
  for (let i = 0; i < n * n; i++) start[i + 1]! += start[i]!;
  const at = new Float64Array(count), sign = new Int8Array(count), next = start.slice();
  for (let k = 0; k < count; k++) { const i = next[found.cell[k]!]!++; at[i] = found.height[k]!; sign[i] = found.sign[k]!; }
  return { start, at, sign };
}

/** What a line has inside the unit, as [from, to, from, to …]. Empty when the surface is open on this line. */
function intervals(h: Hits, cell: number, out: number[]): number[] {
  out.length = 0;
  const from = h.start[cell]!, to = h.start[cell + 1]!;
  if (from === to) return out;
  if (to - from === 2) {
    const [a, b] = h.at[from]! <= h.at[from + 1]! ? [from, from + 1] : [from + 1, from];
    if (h.sign[a] === 1 && h.sign[b] === -1) out.push(h.at[a]!, h.at[b]!);
    return out;
  }
  const order = Array.from({ length: to - from }, (_, i) => from + i).sort((a, b) => h.at[a]! - h.at[b]! || h.sign[b]! - h.sign[a]!);
  let depth = 0;
  for (const i of order) {
    const before = depth;
    depth += h.sign[i]!;
    if (before === 0 && depth === 1) out.push(h.at[i]!);
    else if (before === 1 && depth === 0) out.push(h.at[i]!);
    else if (depth < 0) { out.length = 0; return out; }
  }
  if (depth !== 0) out.length = 0;
  return out;
}

function overlapAt(a: readonly number[], b: readonly number[], t: number): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 2) for (let j = 0; j < b.length; j += 2) sum += Math.max(0, Math.min(a[i + 1]! + t, b[j + 1]!) - Math.max(a[i]! + t, b[j]!));
  return sum;
}

/** How much more of `a` is inside `b` at the worst point of a move of `a` upwards. */
function growth(a: readonly number[], b: readonly number[]): number {
  if (b[b.length - 1]! <= a[0]!) return 0;
  const now = overlapAt(a, b, 0);
  if (a.length === 2 && b.length === 2) return Math.max(b[0]! - a[0]!, b[1]! - a[1]!) >= 0 ? Math.min(a[1]! - a[0]!, b[1]! - b[0]!) - now : 0;
  let most = now;
  // The overlap changes its slope only where an end of one passes an end of the other.
  for (const e of a) for (const f of b) if (f > e) most = Math.max(most, overlapAt(a, b, f - e));
  return most - now;
}

/** How far `a` rises before it meets something of `b` that it is not inside already. */
function freeTravel(a: readonly number[], b: readonly number[]): number {
  let free = Infinity;
  for (let i = 0; i < a.length; i += 2) for (let j = 0; j < b.length; j += 2) if (b[j + 1]! > a[i]!) free = Math.min(free, Math.max(0, b[j]! - a[i + 1]!));
  return free;
}

/**
 * Distance of every marked cell to the nearest cell that is not marked, outside
 * of the window included. Two passes of a one-dimensional lower envelope.
 */
function distances(mask: Uint8Array, n: number, du: number, dv: number): Float64Array {
  const size = n + 2, far = 1e30, d = new Float64Array(size * size);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (mask[r * n + c]) d[(r + 1) * size + c + 1] = far;
  const f = new Float64Array(size), g = new Float64Array(size), v = new Int32Array(size), z = new Float64Array(size + 1);
  const pass = (at: (i: number) => number, step: number): void => {
    for (let i = 0; i < size; i++) f[i] = d[at(i)]!;
    const s = step * step;
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < size; q++) {
      let x: number;
      for (;;) {
        const p = v[k]!;
        x = (f[q]! - f[p]! + s * (q * q - p * p)) / (2 * s * (q - p));
        if (x > z[k]!) break;
        k--;
      }
      k++;
      v[k] = q; z[k] = x; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < size; q++) {
      while (z[k + 1]! < q) k++;
      g[q] = s * (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
    for (let i = 0; i < size; i++) d[at(i)] = g[i]!;
  };
  for (let c = 0; c < size; c++) pass((i) => i * size + c, dv);
  for (let r = 0; r < size; r++) pass((i) => r * size + i, du);
  const out = new Float64Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) out[r * n + c] = Math.sqrt(d[(r + 1) * size + c + 1]!);
  return out;
}

/** Collisions of one window: cells where the overlap grows, for a move of `a` up, a move of `b` up, and where they overlap already. */
interface Masks { up: Uint8Array; down: Uint8Array; now: Uint8Array; upFree: Float64Array; downFree: Float64Array }

/** Overlap along a line that counts as none. */
const DEPTH = 1e-3;

function masksOf(a: Projected, b: Projected, win: Window): Masks {
  const ha = hitsOf(a, win), cells = win.n * win.n;
  const m: Masks = { up: new Uint8Array(cells), down: new Uint8Array(cells), now: new Uint8Array(cells), upFree: new Float64Array(cells), downFree: new Float64Array(cells) };
  if (!ha.at.length) return m;
  const hb = hitsOf(b, win), ia: number[] = [], ib: number[] = [];
  for (let c = 0; c < cells; c++) {
    if (ha.start[c] === ha.start[c + 1] || hb.start[c] === hb.start[c + 1]) continue;
    if (!intervals(ha, c, ia).length || !intervals(hb, c, ib).length) continue;
    if (overlapAt(ia, ib, 0) > DEPTH) m.now[c] = 1;
    if (growth(ia, ib) > DEPTH) { m.up[c] = 1; m.upFree[c] = freeTravel(ia, ib); }
    if (growth(ib, ia) > DEPTH) { m.down[c] = 1; m.downFree[c] = freeTravel(ib, ia); }
  }
  return m;
}

/** Widest disc in a mask: between `low` and `high`, and the cells it may sit in. */
interface Disc { low: number; high: number; cells: number[]; free: number }

function widest(mask: Uint8Array, free: Float64Array | undefined, win: Window): Disc {
  if (!mask.includes(1)) return { low: 0, high: 0, cells: [], free: Infinity };
  const { n, du, dv } = win, cell = Math.hypot(du, dv), d = distances(mask, n, du, dv);
  let most = 0;
  for (const x of d) if (x > most) most = x;
  const cells: number[] = [];
  let first = Infinity;
  d.forEach((x, i) => {
    if (x > 0 && x >= most - cell) cells.push(i);
    // The rim of a wide collision is where two round surfaces graze, so how far the part gets is read further in.
    if (free && x > 0 && x >= Math.min(most, 1.5 * cell)) first = Math.min(first, free[i]!);
  });
  return { low: Math.max(0, 2 * (most - cell)), high: 2 * most, cells, free: first };
}

type Side = "up" | "down" | "now";
const COARSE = 48, FINE = 128, ZOOMS = 16;

/**
 * Two parts seen along one axis. `up` is what `b` does to `a` when `a` moves
 * along the axis, `down` when it moves against it, and `now` is how the two
 * overlap where they stand. A collision no wider than `allowance` is looked at
 * closer before it is believed, since the lines may have hit a rounding of the
 * triangles or a thread. Each side is worked out when it is asked for.
 */
export class PairView {
  private readonly found = new Map<Side, Obstacle>();
  private readonly looks = new Map<number, { win: Window; masks: Masks } | null>();

  constructor(private readonly a: Projected, private readonly b: Projected, private readonly allowance: number) {}

  get up(): Obstacle { return this.side("up"); }
  get down(): Obstacle { return this.side("down"); }
  /** Depth of the overlap where they stand. */
  get overlap(): number { return this.side("now").width; }

  /** Both parts on `n` by `n` lines over the area they share, or null when they share none. */
  private look(n: number): { win: Window; masks: Masks } | null {
    let seen = this.looks.get(n);
    if (seen === undefined) {
      const { a, b } = this, from = [0, 1].map((k) => Math.max(a.min[k]!, b.min[k]!)), size = [0, 1].map((k) => Math.min(a.max[k]!, b.max[k]!) - from[k]!);
      const win = size.every((x) => x > 1e-6) ? windowAt(from[0]!, from[1]!, size[0]!, size[1]!, n) : null;
      this.looks.set(n, (seen = win && { win, masks: masksOf(a, b, win) }));
    }
    return seen;
  }

  private side(which: Side): Obstacle {
    let known = this.found.get(which);
    if (!known) this.found.set(which, (known = this.measure(which)));
    return known;
  }

  private measure(which: Side): Obstacle {
    for (const n of [COARSE, FINE]) {
      const seen = this.look(n);
      if (!seen) return CLEAR;
      const disc = discOf(seen.masks, which, seen.win);
      if (disc.low > this.allowance) return { width: (disc.low + disc.high) / 2, free: disc.free };
      if (n === FINE && disc.high > 0) return this.closer(which, seen.win, disc, { left: ZOOMS });
    }
    return CLEAR;
  }

  /** The same with finer lines, over the places where the collision is widest. */
  private closer(which: Side, win: Window, disc: Disc, budget: { left: number }): Obstacle {
    const cell = Math.hypot(win.du, win.dv), size = 4 * Math.max(this.allowance, 1e-3) + 4 * cell, rough = { width: (disc.low + disc.high) / 2, free: Number.isFinite(disc.free) ? disc.free : 0 };
    // Settled, or the lines are close enough already.
    if (disc.high === 0) return CLEAR;
    if (disc.low > this.allowance || cell < this.allowance / 6 || size / COARSE > 0.7 * cell) return rough;
    let most: Obstacle = CLEAR;
    const done: Array<[number, number]> = [];
    for (const c of disc.cells) {
      const u = win.u0 + ((c % win.n) + 0.5) * win.du, v = win.v0 + (Math.floor(c / win.n) + 0.5) * win.dv;
      if (done.some(([x, y]) => Math.abs(x - u) < size / 4 && Math.abs(y - v) < size / 4)) continue;
      if (budget.left-- <= 0) break;
      done.push([u, v]);
      const near = windowAt(u - size / 2, v - size / 2, size, size, COARSE);
      const found = this.closer(which, near, discOf(masksOf(this.a, this.b, near), which, near), budget);
      if (found.width > most.width) most = found;
      if (most.width > this.allowance) break;
    }
    return most;
  }
}

/** Shifted by an odd fraction of a cell, so that no line runs along an edge of a part that is square to the axes. */
const windowAt = (u: number, v: number, du: number, dv: number, n: number): Window => ({ u0: u + du * 1.37e-4, v0: v + dv * 2.11e-4, du: du / n, dv: dv / n, n });
const discOf = (m: Masks, which: Side, win: Window): Disc => widest(m[which], which === "up" ? m.upFree : which === "down" ? m.downFree : undefined, win);

/**
 * How far a unit moves up until it stands clear of another: the highest point
 * of the other beside or above the moving one, measured from the lowest point
 * of the moving one. 0 when it is clear of it already.
 */
export function clearance(moving: Projected, other: Projected, margin: number): number {
  const { uvw, indices, spans } = other, [lu, lv] = [moving.min[0] - margin, moving.min[1] - margin], [hu, hv] = [moving.max[0] + margin, moving.max[1] + margin];
  if (other.max[0] < lu || other.min[0] > hu || other.max[1] < lv || other.min[1] > hv) return 0;
  let top = -Infinity;
  for (let t = 0, i = 0; i < spans.length; t += 3, i += 4) {
    if (spans[i + 1]! < lu || spans[i]! > hu || spans[i + 3]! < lv || spans[i + 2]! > hv) continue;
    top = Math.max(top, uvw[indices[t]! * 3 + 2]!, uvw[indices[t + 1]! * 3 + 2]!, uvw[indices[t + 2]! * 3 + 2]!);
  }
  return Math.max(0, top - moving.min[2]);
}

/** Volume and centre of a unit, from its triangles. */
export function solidOf({ positions: p, indices }: RemovalUnit): { volume: number; centre: Vec3 } {
  const o = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0], sum = [0, 0, 0];
  let six = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const i = indices[t + k]! * 3; return [p[i]! - o[0]!, p[i + 1]! - o[1]!, p[i + 2]! - o[2]!] as Vec3; }) as [Vec3, Vec3, Vec3];
    const v = dot(a, cross(b, c));
    six += v;
    for (let k = 0; k < 3; k++) sum[k]! += v * (a[k]! + b[k]! + c[k]!);
  }
  return { volume: Math.abs(six) / 6, centre: (six ? sum.map((x, k) => o[k]! + x / (4 * six)) : o) as Vec3 };
}
