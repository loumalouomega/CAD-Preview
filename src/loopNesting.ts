/**
 * Pure 2D loop nesting — roadmap "3D text via outline import". Groups closed
 * loops into regions (one outer boundary plus its depth-1 holes) by even-odd
 * containment depth, so the letter "O" becomes one region with one counter and
 * an island inside a counter starts a region of its own.
 *
 * Shared by both halves of the feature so they can never disagree about what
 * a hole is: `mcpTools.ts`'s `import_svg` groups imported SVG loops with it,
 * and `occtOperations.ts`'s multi-loop `addSurfaceFromLines` uses it to refuse
 * anything that isn't exactly one outer loop plus holes.
 *
 * No OCCT, no THREE, no DOM — unit-tested headless in `loopNesting.test.ts`.
 */

import { absoluteAreas } from "./loopAreas";
export { signedArea2d } from "./loopAreas";

export type Loop2d = readonly (readonly [number, number])[];

export interface LoopRegion {
  /** Index of the region's outer boundary in the input list. */
  outer: number;
  /** Indices of the loops that are holes in that outer (depth exactly 1). */
  holes: number[];
}

/** Even-odd ray-cast point-in-polygon. Boundary points are unspecified. */
export function pointInPolygon(pt: readonly [number, number], loop: Loop2d): boolean {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i];
    const [xj, yj] = loop[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Depth of each loop: the number of other loops that contain it. A loop is
 * tested by its first vertex, which suffices for non-crossing loops (the
 * well-formed case — crossing outlines have no meaningful nesting anyway).
 * Degenerate loops (fewer than 3 points or zero area) get depth -1 and are
 * never part of a region.
 */
export function loopDepths(loops: readonly Loop2d[]): number[] {
  return classify(loops).depths;
}

// Sweep first vertices from left to right. Only outlines whose bounds
// contain the vertex need the full ray test. Keep indices in input order
// for the caller even when a hole precedes its enclosing outline.
function classify(loops: readonly Loop2d[]) {
  const areas = absoluteAreas(loops);
  const depths = loops.map((loop, i) => loop.length >= 3 && areas[i] > 0 ? 0 : -1);
  const parents = loops.map(() => -1);
  type Bounds = { i: number; left: number; right: number; bottom: number; top: number };
  const boxes: Bounds[] = [];
  for (let i = 0; i < loops.length; i++) {
    if (depths[i] < 0) continue;
    let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
    for (const [x, y] of loops[i]) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    boxes.push({ i, left, right, bottom, top });
  }
  const probes = boxes.map(box => box.i).sort((a, b) => loops[a][0][0] - loops[b][0][0]);
  boxes.sort((a, b) => a.left - b.left);
  const active = new Set<Bounds>();
  let next = 0;
  for (const i of probes) {
    const [x, y] = loops[i][0];
    while (next < boxes.length && boxes[next].left <= x) active.add(boxes[next++]);
    for (const box of active) {
      if (box.right < x) {
        active.delete(box);
        continue;
      }
      const j = box.i;
      if (y < box.bottom || y > box.top || areas[j] <= areas[i]) continue;
      if (!pointInPolygon(loops[i][0], loops[j])) continue;
      depths[i]++;
      const best = parents[i];
      if (best < 0 || areas[j] < areas[best] || (areas[j] === areas[best] && j < best)) parents[i] = j;
    }
  }
  return { depths, parents, areas };
}

/**
 * The same loops, each starting at the point that is farthest from all others.
 * {@link loopDepths} asks where a loop's first point lies, and where a hole
 * touches the outline that point can be on it, neither inside nor outside.
 */
export function startClearOfOthers(loops: readonly Loop2d[]): Loop2d[] {
  const fromEdge = ([x, y]: readonly [number, number], [ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): number => {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  };
  return loops.map((loop, i) => {
    let start = 0, clear = -1;
    // Two dozen places round the loop are enough to get away from a touching point.
    for (let k = 0; k < loop.length; k += Math.max(1, Math.floor(loop.length / 24))) {
      let d = Infinity;
      for (let j = 0; j < loops.length && d > clear; j++) {
        if (j !== i) for (let m = 0, n = loops[j].length - 1; m < loops[j].length; n = m++) d = Math.min(d, fromEdge(loop[k], loops[j][n], loops[j][m]));
      }
      if (d > clear) { clear = d; start = k; }
    }
    return [...loop.slice(start), ...loop.slice(0, start)];
  });
}

/**
 * Groups loops into regions: every even-depth loop is an outer, and every
 * odd-depth loop is a hole of its NEAREST container (the smallest-area
 * containing loop, which is necessarily one depth shallower). Regions come
 * back in input order of their outer loop. Degenerate loops are dropped.
 */
export function nestLoops(loops: readonly Loop2d[]): LoopRegion[] {
  const { depths, parents, areas } = classify(loops);
  const regions: LoopRegion[] = [];
  const regionByOuter = new Map<number, LoopRegion>();
  for (let i = 0; i < loops.length; i++) {
    if (depths[i] >= 0 && depths[i] % 2 === 0) {
      const r: LoopRegion = { outer: i, holes: [] };
      regions.push(r);
      regionByOuter.set(i, r);
    }
  }
  for (let i = 0; i < loops.length; i++) {
    if (depths[i] < 0 || depths[i] % 2 === 0) continue;
    const parent = parents[i];
    if (parent >= 0 && depths[parent] === depths[i] - 1) {
      regionByOuter.get(parent)?.holes.push(i);
      continue;
    }
    // Crossing outlines can disagree on depth. Preserve the original
    // depth-constrained search for these malformed inputs.
    let best = -1;
    for (let j = 0; j < loops.length; j++) {
      if (j === i || depths[j] !== depths[i] - 1 || !(areas[j] > areas[i])) continue;
      if (!pointInPolygon(loops[i][0], loops[j])) continue;
      if (best < 0 || areas[j] < areas[best]) best = j;
    }
    if (best >= 0) regionByOuter.get(best)?.holes.push(i);
  }
  return regions;
}
