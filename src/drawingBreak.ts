/**
 * Breaks in long parts on a drawing sheet (roadmap "Broken views for long
 * parts"). Pure. A break leaves out what lies between two planes square to a
 * model axis and moves the rest together, in every view that shows that axis.
 * Whatever a view draws is moved with it; values are always the model's own.
 */
import { clipLoopToBand, clipToBand, type Pt2, type Segment2 } from "./drawingSection";
import type { Vec3 } from "./svgSilhouette";

export const BREAK_AXES = ["x", "y", "z"] as const;

export interface BreakSpec {
  axis: (typeof BREAK_AXES)[number];
  /** Model millimetres along the axis, `from < to`. */
  from: number;
  to: number;
  /** Only this view or named section; absent = all that show the axis. */
  view?: string;
}

export const breakName = ({ axis, from, to }: BreakSpec): string => `${axis} ${from} to ${to}`;

/** How a broken view draws: from its projected frame to the shortened one. */
export interface BrokenView {
  /** Where a point is drawn; a point inside a break goes to its nearer side. */
  place(p: Pt2): Pt2;
  /** The same for a model point, moved within the view plane. */
  placeModel(p: Vec3): Vec3;
  /** The point that is drawn here. */
  trueAt(p: Pt2): Pt2;
  /** False inside a break. */
  shows(p: Pt2): boolean;
  /** Lines and closed loops, without their parts inside a break. */
  segments(list: readonly Segment2[]): Segment2[];
  loops(list: ReadonlyArray<readonly Pt2[]>): Pt2[][];
  /** The break lines on both sides of every gap. */
  lines: Segment2[];
  /** The breaks that this view shows. */
  applied: BreakSpec[];
}

/** Stretches of one screen axis that stay, each with the way it moves. */
type Kept = Array<{ from: number; to: number; shift: number }>;

/**
 * Applies breaks to one view. `lines` are its visible and hidden lines. Returns
 * undefined when no break concerns the view, and throws with the reason when one
 * overlaps another or leaves nothing on one of its sides.
 */
export function breakView(
  specs: readonly BreakSpec[],
  view: { name: string; right: Vec3; up: Vec3 },
  lines: readonly Segment2[],
  gap: number
): BrokenView | undefined {
  const applied: BreakSpec[] = [];
  const dirs: [Pt2, Pt2] = [[1, 0], [0, 1]];
  const sides = ([0, 1] as const).map((axis): { breaks: Array<{ spec: BreakSpec; from: number; to: number }>; kept: Kept } => {
    let min = Infinity, max = -Infinity;
    for (const segment of lines) for (const p of segment) (min = Math.min(min, p[axis])), (max = Math.max(max, p[axis]));
    const breaks = specs.flatMap((spec) => {
      const k = BREAK_AXES.indexOf(spec.axis);
      const along = axis === 0 ? view.right[k] : -view.up[k];
      if (Math.abs(along) < 0.9999) return [];
      const [from, to] = along > 0 ? [spec.from, spec.to] : [-spec.to, -spec.from];
      if (to <= min || from >= max) return [];
      if (from <= min && to >= max) throw new Error(`Break ${breakName(spec)} would leave nothing of view "${view.name}".`);
      if (from <= min || to >= max) throw new Error(`Break ${breakName(spec)} reaches past the end of view "${view.name}"; leave some of the part on both sides.`);
      return [{ spec, from, to }];
    }).sort((a, b) => a.from - b.from);
    breaks.slice(1).forEach((b, i) => {
      if (b.from <= breaks[i].to) throw new Error(`Breaks ${breakName(breaks[i].spec)} and ${breakName(b.spec)} overlap in view "${view.name}".`);
    });
    applied.push(...breaks.map((b) => b.spec));
    const kept: Kept = [];
    let from = -Infinity, shift = 0;
    for (const b of breaks) {
      kept.push({ from, to: b.from, shift });
      from = b.to;
      shift += gap - (b.to - b.from);
    }
    kept.push({ from, to: Infinity, shift });
    return { breaks, kept };
  });
  if (applied.length === 0) return undefined;

  /** One coordinate in the shortened frame. */
  const move = (c: number, { kept }: (typeof sides)[number]): number => {
    const i = kept.findIndex((k) => c <= k.to);
    const here = kept[i];
    if (c >= here.from) return c + here.shift;
    const before = kept[i - 1];
    return c - before.to < here.from - c ? before.to + before.shift : here.from + here.shift;
  };
  const back = (c: number, { kept }: (typeof sides)[number]): number => {
    const near = kept.find((k) => c <= k.to + k.shift + gap / 2)!;
    return Math.max(near.from, Math.min(near.to, c - near.shift));
  };
  const place = (p: Pt2): Pt2 => [move(p[0], sides[0]), move(p[1], sides[1])];
  const moved = (p: Pt2, axis: 0 | 1, shift: number): Pt2 => (axis === 0 ? [p[0] + shift, p[1]] : [p[0], p[1] + shift]);
  const perAxis = <T>(list: readonly T[], cut: (list: readonly T[], axis: 0 | 1, part: Kept[number]) => T[]): T[] =>
    ([0, 1] as const).reduce<readonly T[]>((now, axis) => (sides[axis].breaks.length === 0 ? now : sides[axis].kept.flatMap((part) => cut(now, axis, part))), list) as T[];
  const segments = (list: readonly Segment2[]): Segment2[] =>
    perAxis(list, (now, axis, { from, to, shift }) =>
      clipToBand(now, dirs[axis], from, to).map(([a, b]): Segment2 => [moved(a, axis, shift), moved(b, axis, shift)])
    );

  const breakLines = ([0, 1] as const).flatMap((axis) =>
    sides[axis].breaks.flatMap((b) => {
      // As long as the part is wide where it is cut.
      let lo = Infinity, hi = -Infinity;
      for (const [p, q] of lines) {
        for (const at of [b.from, b.to]) {
          if ((p[axis] - at) * (q[axis] - at) > 0) continue;
          const t = p[axis] === q[axis] ? 0 : (at - p[axis]) / (q[axis] - p[axis]);
          const across = move(p[1 - axis] + (q[1 - axis] - p[1 - axis]) * t, sides[1 - axis]);
          lo = Math.min(lo, across);
          hi = Math.max(hi, across);
        }
      }
      if (lo > hi) return [];
      const near = move(b.from, sides[axis]);
      const mid = (lo + hi) / 2;
      const zig = gap / 3;
      return [near, near + gap].flatMap((at) => {
        const path: Pt2[] = [[at, lo - gap / 2], [at, mid - zig], [at + zig, mid - zig / 3], [at - zig, mid + zig / 3], [at, mid + zig], [at, hi + gap / 2]];
        const turned = path.map(([x, y]): Pt2 => (axis === 0 ? [x, y] : [y, x]));
        return turned.slice(1).map((q, i): Segment2 => [turned[i], q]);
      });
    })
  );

  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return {
    place,
    placeModel: (p) => {
      const at: Pt2 = [dot(p, view.right), -dot(p, view.up)];
      const to = place(at);
      return [0, 1, 2].map((k) => p[k] + view.right[k] * (to[0] - at[0]) - view.up[k] * (to[1] - at[1])) as unknown as Vec3;
    },
    trueAt: (p) => [back(p[0], sides[0]), back(p[1], sides[1])],
    shows: (p) => sides.every(({ breaks }, axis) => !breaks.some((b) => p[axis] > b.from && p[axis] < b.to)),
    segments,
    loops: (list) =>
      perAxis(list as Pt2[][], (now, axis, { from, to, shift }) =>
        now.flatMap((loop) => {
          const cut = clipLoopToBand(loop, dirs[axis], from, to);
          return cut.length >= 3 ? [cut.map((p) => moved(p, axis, shift))] : [];
        })
      ),
    lines: breakLines,
    applied,
  };
}

/** What is needed of a hole to tell whether a break meets it. */
interface BreakHole {
  centre: Vec3;
  axis: Vec3;
  radius: number;
  depth: number;
  faceIds: string[];
}

/**
 * The holes and edges that a break cuts or leaves out. What runs along the
 * break, such as the edges of a beam or the bore of a tube, looks the same on
 * both sides and is not listed.
 */
export function featuresInBreak(
  { axis, from, to }: BreakSpec,
  holes: readonly BreakHole[],
  edges: ReadonlyArray<{ id: string; positions: ArrayLike<number> }>
): string[] {
  const k = BREAK_AXES.indexOf(axis);
  const eps = (to - from) * 1e-6;
  const met = holes.filter((h) => {
    const reach = (Math.abs(h.axis[k]) * h.depth) / 2 + h.radius * Math.sqrt(Math.max(0, 1 - h.axis[k] ** 2));
    const [lo, hi] = [h.centre[k] - reach, h.centre[k] + reach];
    return hi > from + eps && lo < to - eps && !(Math.abs(h.axis[k]) > 0.9999 && lo <= from + eps && hi >= to - eps);
  });
  const ofHole = (p: Vec3): boolean =>
    met.some((h) => {
      const d = [p[0] - h.centre[0], p[1] - h.centre[1], p[2] - h.centre[2]];
      const t = d[0] * h.axis[0] + d[1] * h.axis[1] + d[2] * h.axis[2];
      return Math.hypot(d[0] - t * h.axis[0], d[1] - t * h.axis[1], d[2] - t * h.axis[2]) <= h.radius * 1.001;
    });
  const crossing = edges.filter(({ positions }) => {
    for (let i = 0; i + 5 < positions.length; i += 3) {
      const a: Vec3 = [positions[i], positions[i + 1], positions[i + 2]];
      const b: Vec3 = [positions[i + 3], positions[i + 4], positions[i + 5]];
      if (Math.max(a[k], b[k]) <= from + eps || Math.min(a[k], b[k]) >= to - eps) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (Math.abs(b[k] - a[k]) < length * (1 - 1e-9) && !(ofHole(a) && ofHole(b))) return true;
    }
    return false;
  });
  return [...met.map((h) => `hole Ø${Number((2 * h.radius).toFixed(3))} (${h.faceIds[0]})`), ...crossing.map((e) => e.id)];
}
