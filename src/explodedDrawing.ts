/**
 * An exploded view on a drawing: a moved copy of the triangles, and the trail
 * lines that lead each part back to where it belongs. Pure, no kernel.
 */
import type { Vec3 } from "./editOps";

/** What `explodedMoves` says, in a form that can be sent to the kernel process. */
export interface ExplodedSheetView {
  /** Printed after the name of the view. */
  label: string;
  moves: Array<{ solid: string; by: Vec3[] }>;
  /** The parts that move, one name for each. */
  groups: Array<{ name: string; solids: string[] }>;
}

export interface MovedMesh { positions: Float32Array; indices: Uint32Array }

/** Moves whole solids. A corner shared by two of them is given to each, so that neither is stretched. */
export function explodedMesh(positions: Float32Array, indices: Uint32Array, solidOf: readonly string[], view: ExplodedSheetView): MovedMesh {
  const by = new Map(view.moves.map((m) => [m.solid, m.by.reduce<Vec3>((s, x) => [s[0] + x[0], s[1] + x[1], s[2] + x[2]], [0, 0, 0])]));
  const out: number[] = [], moved = new Uint32Array(indices.length), made = new Map<string, Map<number, number>>();
  for (let i = 0; i < indices.length; i++) {
    const solid = solidOf[Math.floor(i / 3)] ?? "", v = indices[i]!, shift = by.get(solid);
    const own = shift ? solid : "";
    let map = made.get(own);
    if (!map) made.set(own, (map = new Map()));
    let at = map.get(v);
    if (at === undefined) {
      map.set(v, (at = out.length / 3));
      for (let k = 0; k < 3; k++) out.push(positions[v * 3 + k]! + (shift?.[k] ?? 0));
    }
    moved[i] = at;
  }
  return { positions: new Float32Array(out), indices: moved };
}

/** Centre of volume of some solids, from their triangles. */
function centreOf(positions: Float32Array, indices: Uint32Array, solidOf: readonly string[], solids: ReadonlySet<string>): Vec3 | undefined {
  const at = (i: number): Vec3 => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
  let origin: Vec3 | undefined, six = 0;
  const sum: Vec3 = [0, 0, 0];
  for (let t = 0; t * 3 + 2 < indices.length; t++) {
    if (!solids.has(solidOf[t] ?? "")) continue;
    const o = (origin ??= at(indices[t * 3]!));
    const [a, b, c] = [0, 1, 2].map((k) => at(indices[t * 3 + k]!).map((x, j) => x - o[j]!)) as [Vec3, Vec3, Vec3];
    const v = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    six += v;
    for (let k = 0; k < 3; k++) sum[k]! += v * (a[k]! + b[k]! + c[k]!);
  }
  return origin && (six === 0 ? origin : (origin.map((x, k) => x + sum[k]! / (4 * six)) as Vec3));
}

export interface Trail {
  name: string;
  /** From the exploded place back to the assembled one, one corner per step. */
  points: Vec3[];
}

/** The solids of a part, those that touch together: six bolts are six pieces, a welded bracket is one. */
function pieces(positions: Float32Array, indices: Uint32Array, solidOf: readonly string[], solids: readonly string[]): string[][] {
  const boxes = new Map(solids.map((id) => [id, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }]));
  for (let i = 0; i < indices.length; i++) {
    const box = boxes.get(solidOf[Math.floor(i / 3)] ?? "");
    if (!box) continue;
    for (let k = 0; k < 3; k++) {
      const x = positions[indices[i]! * 3 + k]!;
      box.min[k] = Math.min(box.min[k]!, x);
      box.max[k] = Math.max(box.max[k]!, x);
    }
  }
  const touch = (a: string, b: string): boolean => [0, 1, 2].every((k) => boxes.get(a)!.min[k]! <= boxes.get(b)!.max[k]! && boxes.get(b)!.min[k]! <= boxes.get(a)!.max[k]!);
  const out: string[][] = [];
  for (const id of boxes.keys()) {
    const met = out.filter((p) => p.some((o) => touch(id, o)));
    for (const p of met) out.splice(out.indexOf(p), 1);
    out.push([...met.flat(), id]);
  }
  return out;
}

/** One trail for each piece of the parts that move. It ends where the piece sits in the assembly. */
export function trailsOf(positions: Float32Array, indices: Uint32Array, solidOf: readonly string[], view: ExplodedSheetView): Trail[] {
  const by = new Map(view.moves.map((m) => [m.solid, m.by]));
  return view.groups.flatMap(({ name, solids }) => pieces(positions, indices, solidOf, solids.filter((id) => by.has(id))).flatMap((piece) => {
    const centre = centreOf(positions, indices, solidOf, new Set(piece));
    if (!centre) return [];
    const points = [centre];
    for (const m of by.get(piece[0]!)!) points.unshift(points[0]!.map((x, k) => x + m[k]!) as Vec3);
    return [{ name, points }];
  }));
}

const SAMPLES = 64;

/** The stretches of a trail that nothing of the moved model hides, the parts at its ends included. */
export function visibleStretches(points: readonly Vec3[], hidden: (p: Vec3) => boolean): Array<[Vec3, Vec3]> {
  const out: Array<[Vec3, Vec3]> = [];
  for (let s = 0; s + 1 < points.length; s++) {
    const a = points[s]!, b = points[s + 1]!, at = (t: number): Vec3 => a.map((x, k) => x + (b[k]! - x) * t) as Vec3;
    /** The place between a visible and a hidden one where that changes. */
    const edge = (seen: number, unseen: number): number => {
      for (let i = 0; i < 10; i++) { const mid = (seen + unseen) / 2; if (hidden(at(mid))) unseen = mid; else seen = mid; }
      return seen;
    };
    let from: number | undefined, last = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const t = (i + 0.5) / SAMPLES, seen = !hidden(at(t));
      if (seen && from === undefined) from = i === 0 ? 0 : edge(t, last);
      if (!seen && from !== undefined) { out.push([at(from), at(edge(last, t))]); from = undefined; }
      last = t;
    }
    if (from !== undefined) out.push([at(from), b]);
  }
  return out;
}
