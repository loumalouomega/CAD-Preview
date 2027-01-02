import type { Vec3 } from "./editOps";

/**
 * Lays out the swept solids of one model before any of them is meshed. Pure:
 * it reads the topology Gmsh has after the conformal fragment (so touching
 * solids already share faces, edges and points) and decides one sweep
 * direction for every group of solids that touch, which face each solid starts
 * from, and the order to mesh them in. The mesh of each start face is carried
 * from solid to solid, so the two sides of an interface hold the same nodes.
 *
 * Where that is impossible it says so: a neighbour that covers only part of a
 * face, no common direction, or two Parts that want different layer counts on
 * a wall they share.
 */
export interface SolidTopology {
  solid: string;
  part: string;
  layers: number;
  volume: number;
  /** Directions the solid can be swept along on its own, in order of preference. */
  directions: readonly Vec3[];
  faces: ReadonlyArray<{ tag: number; curves: readonly number[] }>;
}

export interface ModelTopology {
  curves: ReadonlyMap<number, readonly number[]>;
  points: ReadonlyMap<number, Vec3>;
}

export interface SweptWall {
  face: number;
  bottom: number;
  top: number;
  uprights: number[];
}

export interface SweptSolid {
  solid: string;
  part: string;
  volume: number;
  layers: number;
  dir: Vec3;
  length: number;
  base: number;
  top: number;
  walls: SweptWall[];
}

export type LayoutProblem =
  /** Faces that run over only part of the sweep, or end faces in pieces. */
  | { kind: "divided"; solid: string; faces: number[] }
  | { kind: "directions"; solids: string[] }
  | { kind: "layers"; a: { part: string; layers: number }; b: { part: string; layers: number } };

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const PARALLEL_TOL = 1e-6;
const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(Math.abs(dot(a, b)) - 1) <= PARALLEL_TOL;

/** One solid along one direction: its start and end faces, and the walls between them. */
function layoutSolid(s: SolidTopology, dir: Vec3, model: ModelTopology): SweptSolid | LayoutProblem {
  const at = (point: number): number => dot(model.points.get(point)!, dir);
  const pointsOf = (curves: readonly number[]): number[] => curves.flatMap((c) => [...(model.curves.get(c) ?? [])]);
  const all = pointsOf(s.faces.flatMap((f) => f.curves)).map(at);
  const low = Math.min(...all);
  const high = Math.max(...all);
  const tol = 1e-5 * (high - low) + 1e-7;
  const levels = (curves: readonly number[]): "low" | "high" | "both" | "part" => {
    const at_ = pointsOf(curves).map(at);
    const isLow = at_.map((v) => Math.abs(v - low) <= tol);
    const isHigh = at_.map((v) => Math.abs(v - high) <= tol);
    if (at_.length === 0 || at_.some((_, i) => !isLow[i] && !isHigh[i])) return "part";
    if (isLow.every(Boolean)) return "low";
    return isHigh.every(Boolean) ? "high" : "both";
  };
  const by = { low: [] as number[], high: [] as number[], part: [] as number[] };
  const walls: SweptWall[] = [];
  for (const f of s.faces) {
    const level = levels(f.curves);
    if (level !== "both") {
      by[level].push(f.tag);
      continue;
    }
    const curves = [...new Set(f.curves)];
    const bottom = curves.filter((c) => levels([c]) === "low");
    const top = curves.filter((c) => levels([c]) === "high");
    const uprights = curves.filter((c) => levels([c]) === "both");
    if (bottom.length !== 1 || top.length !== 1 || bottom.length + top.length + uprights.length !== curves.length) by.part.push(f.tag);
    else walls.push({ face: f.tag, bottom: bottom[0], top: top[0], uprights });
  }
  const faults = [...by.part, ...(by.low.length !== 1 ? by.low : []), ...(by.high.length !== 1 ? by.high : [])];
  if (faults.length > 0) return { kind: "divided", solid: s.solid, faces: faults };
  return { solid: s.solid, part: s.part, volume: s.volume, layers: s.layers, dir, length: high - low, base: by.low[0], top: by.high[0], walls };
}

/** Solids that share an edge or a face must agree on where its nodes go, so they are laid out together. */
function groupTouching(solids: readonly SolidTopology[]): SolidTopology[][] {
  const groups: Array<{ solids: SolidTopology[]; curves: Set<number> }> = [];
  for (const s of solids) {
    const curves = new Set(s.faces.flatMap((f) => [...f.curves]));
    const touching = groups.filter((g) => [...curves].some((c) => g.curves.has(c)));
    const merged = { solids: [...touching.flatMap((g) => g.solids), s], curves: new Set([...touching.flatMap((g) => [...g.curves]), ...curves]) };
    groups.splice(0, groups.length, ...groups.filter((g) => !touching.includes(g)), merged);
  }
  return groups.map((g) => g.solids);
}

function layoutGroup(solids: SolidTopology[], model: ModelTopology): SweptSolid[] | LayoutProblem {
  let best: { laid: SweptSolid[]; stacked: number } | null = null;
  let problem: LayoutProblem | null = null;
  for (const dir of solids[0].directions) {
    if (!solids.every((s) => s.directions.some((d) => parallel(d, dir)))) continue;
    const results = solids.map((s) => layoutSolid(s, dir, model));
    const fault = results.find((r): r is LayoutProblem => "kind" in r);
    const laid = results.filter((r): r is SweptSolid => !("kind" in r));
    const conflict = fault ?? layerConflict(laid);
    if (conflict) {
      // A divided face is the more useful thing to report.
      if (!problem || (problem.kind === "layers" && conflict.kind === "divided")) problem = conflict;
      continue;
    }
    // Of the directions that work, take the one that runs through the stack.
    const tops = new Set(laid.map((s) => s.top));
    const stacked = laid.filter((s) => tops.has(s.base)).length;
    if (!best || stacked > best.stacked) best = { laid, stacked };
  }
  return best?.laid ?? problem ?? { kind: "directions", solids: solids.map((s) => s.solid) };
}

/** An upright edge carries one division count, so every solid around it must use the same number of layers. */
function layerConflict(laid: readonly SweptSolid[]): LayoutProblem | null {
  const owner = new Map<number, SweptSolid>();
  for (const s of laid) {
    for (const c of s.walls.flatMap((w) => w.uprights)) {
      const other = owner.get(c);
      if (other && other.layers !== s.layers) {
        return { kind: "layers", a: { part: other.part, layers: other.layers }, b: { part: s.part, layers: s.layers } };
      }
      owner.set(c, s);
    }
  }
  return null;
}

/** Every swept solid, each after the one whose end face it starts from, or the first thing that prevents it. */
export function layoutSweeps(solids: readonly SolidTopology[], model: ModelTopology): SweptSolid[] | LayoutProblem {
  const out: SweptSolid[] = [];
  for (const group of groupTouching(solids)) {
    const laid = layoutGroup(group, model);
    if (!Array.isArray(laid)) return laid;
    const start = (s: SweptSolid): number => {
      const curve = s.walls[0].bottom;
      return dot(model.points.get(model.curves.get(curve)![0])!, s.dir);
    };
    out.push(...laid.sort((a, b) => start(a) - start(b)));
  }
  return out;
}
