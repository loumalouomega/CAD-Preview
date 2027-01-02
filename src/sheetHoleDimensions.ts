/**
 * Chain, baseline and coordinate dimensions of hole centres on a drawing sheet
 * (roadmap "Chain, baseline and coordinate dimensions"). Pure. Horizontal
 * values are drawn under the view and vertical ones to its left, read from the
 * left and bottom edges unless another origin is given. A row of holes at an
 * angle is dimensioned along itself, beside the row where the view has room.
 */

export const DIMENSION_FORMS = ["chain", "baseline", "coordinate"] as const;
export type DimensionForm = (typeof DIMENSION_FORMS)[number];
export const DIMENSION_CORNERS = ["bottom-left", "bottom-right", "top-left", "top-right"] as const;
export type DimensionCorner = (typeof DIMENSION_CORNERS)[number];
export const DIMENSION_DIRECTIONS = ["both", "horizontal", "vertical", "row"] as const;
export type DimensionDirection = (typeof DIMENSION_DIRECTIONS)[number];

/** One set of hole dimensions as the caller asks for it. */
export interface HoleDimensionSpec {
  form: DimensionForm;
  /** Only in this view; absent = every view that looks down the holes. */
  view?: string;
  /** Faces of the holes to dimension (`face-N`); absent = all of them. */
  holes?: string[];
  /** Where values are read from: a corner of the view, a hole (`face-N`) or a model point. */
  from?: DimensionCorner | string | [number, number, number];
  along?: DimensionDirection;
}

type Pt = [number, number];
type Segment = [Pt, Pt];

export interface HoleDimensionsInput {
  form: DimensionForm;
  /** Hole centres in the view's projected frame (y grows downwards). */
  centres: Pt[];
  /** The view's outline, in the same frame. */
  box: { minX: number; maxX: number; minY: number; maxY: number };
  /** Default: the bottom left corner, or the left end of a row. */
  origin?: DimensionCorner | Pt;
  along?: DimensionDirection;
  /** What the values of a row must not be written over. */
  clear?: DimensionObstacles;
  /** In a broken view: the true place of a drawn point, which the values are measured at. */
  trueAt?: (p: Pt) => Pt;
}

export interface DimensionObstacles {
  /** In the view's projected frame. */
  segments: Segment[];
  /** Texts standing on a point of the view, in sheet millimetres. */
  labels: Array<{ at: Pt; width: number; height: number }>;
}

type Vec3 = readonly [number, number, number];

/** What is needed of a hole to dimension it. */
export interface DimensionedHole {
  centre: Vec3;
  /** Unit axis. */
  axis: Vec3;
  faceIds: readonly string[];
}

/** Picks the holes and the origin of each requested set, one view at a time. */
export function holeDimensionPlanner(specs: readonly HoleDimensionSpec[], holes: readonly DimensionedHole[]) {
  const drawn = new Set<HoleDimensionSpec>();
  const warnings: string[] = [];
  const nameOf = (spec: HoleDimensionSpec): string => (specs.length > 1 ? `holeDimensions[${specs.indexOf(spec)}]` : "The hole dimensions");
  const holeAt = (face: string): DimensionedHole | undefined => holes.find((h) => h.faceIds.includes(face));
  for (const spec of specs) {
    const faces = [...(spec.holes ?? []), ...(typeof spec.from === "string" && spec.from.startsWith("face-") ? [spec.from] : [])];
    const unknown = faces.filter((f) => !holeAt(f));
    if (unknown.length > 0) warnings.push(`${nameOf(spec)}: ${unknown.join(", ")} ${unknown.length > 1 ? "are not faces" : "is not a face"} of a hole.`);
  }
  return {
    /** The sets to draw in one view, whose visible lines are `visible`. */
    forView(
      view: { name: string; forward: Vec3; project: (p: Vec3) => Pt; broken?: { place(p: Pt): Pt; trueAt(p: Pt): Pt; shows(p: Pt): boolean } },
      visible: Segment[],
      other?: DimensionObstacles
    ): HoleDimensionsInput[] {
      if (visible.length === 0) return [];
      const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      for (const segment of visible) {
        for (const [x, y] of segment) {
          box.minX = Math.min(box.minX, x);
          box.maxX = Math.max(box.maxX, x);
          box.minY = Math.min(box.minY, y);
          box.maxY = Math.max(box.maxY, y);
        }
      }
      const endOn = (h: DimensionedHole): boolean => Math.abs(h.axis[0] * view.forward[0] + h.axis[1] * view.forward[1] + h.axis[2] * view.forward[2]) > 0.9999;
      return specs.flatMap((spec) => {
        if (spec.view !== undefined && spec.view !== view.name) return [];
        const { broken } = view;
        const shown = (p: Vec3): boolean => !broken || broken.shows(view.project(p));
        const drawnAt = (p: Vec3): Pt => (broken ? broken.place(view.project(p)) : view.project(p));
        const asked = holes.filter((h) => endOn(h) && (!spec.holes || h.faceIds.some((f) => spec.holes!.includes(f))));
        if (asked.length === 0) return [];
        const chosen = asked.filter((h) => shown(h.centre));
        const refuse = (why: string): [] => {
          drawn.add(spec);
          warnings.push(`${nameOf(spec)}: ${why}, so nothing is drawn there.`);
          return [];
        };
        if (chosen.length === 0) return refuse(`every hole lies in a break of view "${view.name}"`);
        const { from } = spec;
        let origin: HoleDimensionsInput["origin"];
        const outside = `the origin lies in a break of view "${view.name}"`;
        if (Array.isArray(from)) {
          if (!shown(from)) return refuse(outside);
          origin = drawnAt(from);
        }
        else if (typeof from === "string" && from.startsWith("face-")) {
          const hole = holeAt(from);
          if (!hole) return [];
          if (!shown(hole.centre)) return refuse(outside);
          origin = drawnAt(hole.centre);
        } else origin = from as DimensionCorner | undefined;
        const input: HoleDimensionsInput = {
          form: spec.form,
          centres: chosen.map((h) => drawnAt(h.centre)),
          box,
          ...(broken ? { trueAt: (p: Pt) => broken.trueAt(p) } : {}),
          ...(origin ? { origin } : {}),
          ...(spec.along ? { along: spec.along } : {}),
          ...(spec.along === "row" ? { clear: { segments: [...visible, ...(other?.segments ?? [])], labels: other?.labels ?? [] } } : {}),
        };
        if (spec.along === "row" && broken) {
          const [flat, real] = [holeRow(input.centres), holeRow(chosen.map((h) => view.project(h.centre)))];
          if (real && !(flat && Math.abs(flat.u[0] * real.u[0] + flat.u[1] * real.u[1]) > 1 - 1e-9)) return refuse(`the row crosses a break of view "${view.name}" at an angle`);
        }
        if (linesOf(input).length === 0) {
          if (spec.along === "row") {
            drawn.add(spec);
            warnings.push(`${nameOf(spec)}: the ${chosen.length} hole${chosen.length > 1 ? "s" : ""} seen in view "${view.name}" ${chosen.length > 1 ? "do not lie on one line" : "cannot make a row"}, so no row is drawn there. Name the holes of one row in \`holes\`.`);
          }
          return [];
        }
        drawn.add(spec);
        return [input];
      });
    },
    /** Everything to report once every view has been drawn. */
    warnings(): string[] {
      return [
        ...warnings,
        ...specs.filter((s) => !drawn.has(s)).map((s) => `${nameOf(s)} are not drawn: no uncut view ${s.view ? `"${s.view}" ` : ""}looks down ${s.holes ? "the chosen holes" : "a hole"}.`.replace("] are", "] is")),
      ];
    },
  };
}

export interface HoleDimensionsDrawing {
  lines: Segment[];
  texts: Array<{ x: number; y: number; text: string; height: number; anchor: "middle" }>;
}

export const HOLE_DIMENSION = { first: 6, row: 6, column: 11, textHeight: 2.5, arrow: 1.8 } as const;

const label = (v: number): string => String(Number(v.toFixed(2)));
const textWidth = (s: string): number => s.length * HOLE_DIMENSION.textHeight * 0.6;

/**
 * A place on the dimensioned line: `d` along it as drawn, and where its
 * extension line starts. `value` is the true distance, longer than `d` across a
 * break.
 */
interface Station {
  d: number;
  value: number;
  start: Pt;
}

/** One dimensioned line: its stations in order and how it lies on the sheet. */
interface Line {
  form: DimensionForm;
  at: Station[];
  /** Index in `at` that values are read from. */
  origin: number;
  /** The last station is an edge of the view, whose value must not stand outside it. */
  farEdge: boolean;
  pitch: number;
  /** Direction on the sheet: along the line, and away from the view. */
  u: Pt;
  v: Pt;
  /** Point of the view's frame that `d = 0` and no distance away stand for. */
  base: Pt;
  /** A row has no side of its own until `arrange` finds it room. */
  side: "bottom" | "left" | "free";
}

/** A row's own direction and its holes in order, or null when they do not lie on one line. */
export function holeRow(centres: ReadonlyArray<Pt>): { from: Pt; u: Pt; length: number } | null {
  let best = 0;
  let ends: [Pt, Pt] | null = null;
  for (const a of centres) {
    for (const b of centres) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > best) [best, ends] = [l, [a, b]];
    }
  }
  if (!ends) return null;
  // Read from the left end, or from the lower one of an upright row.
  const [a, b] = ends[1][0] - ends[0][0] > 1e-9 * best || (Math.abs(ends[1][0] - ends[0][0]) <= 1e-9 * best && ends[1][1] < ends[0][1]) ? ends : [ends[1], ends[0]];
  const u: Pt = [(b[0] - a[0]) / best, (b[1] - a[1]) / best];
  const off = centres.some((c) => Math.abs((c[0] - a[0]) * u[1] - (c[1] - a[1]) * u[0]) > 1e-3 * best);
  return off ? null : { from: a, u, length: best };
}

/** Merges stations at one place, keeping the start that `shorter` gives. */
function collect(raw: ReadonlyArray<Station>, eps: number, shorter: (a: Pt, b: Pt) => Pt): Station[] {
  const out: Station[] = [];
  for (const s of raw) {
    const same = out.find((o) => Math.abs(o.d - s.d) <= eps);
    if (same) same.start = shorter(same.start, s.start);
    else out.push({ ...s });
  }
  return out.sort((a, b) => a.d - b.d);
}

const nearest = (at: ReadonlyArray<Station>, d: number): number =>
  at.reduce((best, s, i) => (Math.abs(s.d - d) < Math.abs(at[best].d - d) ? i : best), 0);

function linesOf(input: HoleDimensionsInput): Line[] {
  const { box, centres, form } = input;
  const along = input.along ?? "both";
  const origin = input.origin;
  const isPoint = Array.isArray(origin);
  const real = input.trueAt ?? ((p: Pt): Pt => p);
  if (along === "row") {
    const row = holeRow(isPoint && centres.length === 1 ? [origin, ...centres] : centres);
    if (!row) return [];
    const { from, u } = row;
    // Above the row, or to the right of an upright one.
    let v: Pt = [u[1], -u[0]];
    if (v[1] > 1e-9 || (Math.abs(v[1]) <= 1e-9 && v[0] < 0)) v = [-v[0], -v[1]];
    const d = (p: Pt): number => (p[0] - from[0]) * u[0] + (p[1] - from[1]) * u[1];
    const start = real(from);
    const value = (p: Pt): number => (real(p)[0] - start[0]) * u[0] + (real(p)[1] - start[1]) * u[1];
    const raw = [...centres, ...(isPoint ? [origin] : [])].map((c) => ({ d: d(c), value: value(c), start: c }));
    const at = collect(raw, Math.max(row.length, 1) * 1e-6, (a) => a);
    const widest = Math.max(...at.map((s) => textWidth(label(s.value)) + 2 * textWidth("-")));
    const pitch = Math.max(HOLE_DIMENSION.row, widest * Math.abs(v[0]) + HOLE_DIMENSION.textHeight * Math.abs(v[1]) + 2.5);
    return [{ form, at, origin: isPoint ? nearest(at, d(origin)) : 0, farEdge: false, pitch, u, v, base: from, side: "free" }];
  }
  const out: Line[] = [];
  for (const axis of [0, 1] as const) {
    if ((along === "horizontal" && axis === 1) || (along === "vertical" && axis === 0)) continue;
    // `d` is the distance from the left or bottom edge.
    const length = axis === 0 ? box.maxX - box.minX : box.maxY - box.minY;
    const eps = Math.max(length, 1) * 1e-6;
    const d = (p: Pt): number => (axis === 0 ? p[0] - box.minX : box.maxY - p[1]);
    // The extension line starts at the hole nearest to the dimensions.
    const shorter = (a: Pt, b: Pt): Pt => (axis === 0 ? [a[0], Math.max(a[1], b[1])] : [Math.min(a[0], b[0]), a[1]]);
    const value = (p: Pt): number => (axis === 0 ? real(p)[0] - real([box.minX, p[1]])[0] : real([p[0], box.maxY])[1] - real(p)[1]);
    const holes = centres.map((c) => ({ d: d(c), value: value(c), start: c }));
    let at: Station[];
    let from = 0;
    if (isPoint) {
      at = collect([...holes, { d: d(origin), value: value(origin), start: origin }], eps, shorter);
      if (at.length < 2) continue;
      from = nearest(at, d(origin));
    } else {
      const inside = collect(holes.filter((h) => h.d > eps && h.d < length - eps), eps, shorter);
      if (inside.length === 0) continue;
      const edge = (at0: number): Station => {
        const start: Pt = axis === 0 ? [box.minX + at0, box.maxY] : [box.minX, box.maxY - at0];
        return { d: at0, value: value(start), start };
      };
      at = [edge(0), ...inside, edge(length)];
      if (axis === 0 ? origin?.endsWith("right") : origin?.startsWith("top")) from = at.length - 1;
    }
    out.push({
      form, at, origin: from, farEdge: !isPoint, base: [box.minX, box.maxY],
      ...(axis === 0
        ? { pitch: HOLE_DIMENSION.row, u: [1, 0] as Pt, v: [0, 1] as Pt, side: "bottom" as const }
        : { pitch: HOLE_DIMENSION.column, u: [0, -1] as Pt, v: [-1, 0] as Pt, side: "left" as const }),
    });
  }
  return out;
}

/** Sheet millimetres a value takes along the line. */
function textAlong(line: Line, value: string): number {
  return line.side === "free" ? textWidth(value) * Math.abs(line.u[0]) + HOLE_DIMENSION.textHeight * Math.abs(line.u[1]) : textWidth(value);
}

/** The value read at a station: signed only when holes lie on both sides of the origin. */
function valueAt(line: Line, i: number): number {
  const d = line.at[i].value - line.at[line.origin].value;
  return line.origin === line.at.length - 1 ? -d : d;
}

/** Rows one line takes at this scale. */
function rowsOf(line: Line, scale: number): number {
  const { at, form, origin } = line;
  if (form === "baseline") return Math.max(origin, at.length - 1 - origin);
  const crowded = at.slice(1).some((s, i) => (s.d - at[i].d) * scale < textAlong(line, label(form === "chain" ? s.value - at[i].value : valueAt(line, i + 1))) + 1);
  // A chain also carries the overall length, as a reference value.
  return (form === "chain" && at.length > 2 ? 2 : 1) + (crowded ? 1 : 0);
}

/** True when a segment passes through the rectangle [0, w] x [0, h]. */
function crosses([p, q]: Segment, w: number, h: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const move = [q[0] - p[0], q[1] - p[1]];
  for (const [k, size] of [[0, w], [1, h]] as const) {
    if (Math.abs(move[k]) < 1e-12) {
      if (p[k] < 0 || p[k] > size) return false;
      continue;
    }
    const a = -p[k] / move[k];
    const b = (size - p[k]) / move[k];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1;
}

/** True when a convex quadrilateral contains the point. */
function contains(corners: readonly Pt[], x: number, y: number): boolean {
  const turns = corners.map((p, i) => {
    const q = corners[(i + 1) % corners.length];
    return (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  });
  return turns.every((t) => t >= 0) || turns.every((t) => t <= 0);
}

/**
 * Gives every line its place at this scale: `before` is the sheet distance it
 * keeps from the view's edge or from its row. Sets on one side stack outwards;
 * a row takes the strip on either side of it that is nearest and least drawn in.
 */
function arrange(inputs: ReadonlyArray<HoleDimensionsInput>, scale: number): Array<Line & { before: number }> {
  const used = { left: 0, bottom: 0 };
  const taken: Array<[Pt, Pt, Pt, Pt]> = [];
  const extensions: Segment[] = [];
  const placed: Array<Line & { before: number }> = [];
  const rows: Array<{ line: Line; input: HoleDimensionsInput }> = [];
  for (const input of inputs) {
    for (const line of linesOf(input)) {
      if (line.side === "free") rows.push({ line, input });
      else {
        placed.push({ ...line, before: used[line.side] });
        used[line.side] += HOLE_DIMENSION.first + rowsOf(line, scale) * line.pitch;
      }
    }
  }
  const box = (x0: number, y0: number, x1: number, y1: number): [Pt, Pt, Pt, Pt] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  for (const { line, input } of rows) {
    const { minX, minY, maxX, maxY } = input.box;
    const sheet = ([x, y]: Pt): Pt => [x * scale, y * scale];
    const blocks = [
      ...taken,
      ...(used.left > 0 ? [box(minX * scale - used.left, minY * scale, minX * scale, maxY * scale)] : []),
      ...(used.bottom > 0 ? [box(minX * scale, maxY * scale, maxX * scale, maxY * scale + used.bottom)] : []),
      ...(input.clear?.labels ?? []).map(({ at, width, height }) => box(at[0] * scale - width / 2, at[1] * scale - 1.5 * height, at[0] * scale + width / 2, at[1] * scale)),
    ];
    const lines = [...extensions, ...(input.clear?.segments ?? []).map(([p, q]): Segment => [sheet(p), sheet(q)])];
    const room = 1 + (line.form === "coordinate" ? Math.max(...line.at.map((_, i) => textAlong(line, label(valueAt(line, i))))) / 2 : 0);
    const from = line.at[0].d * scale - room;
    const width = line.at[line.at.length - 1].d * scale + room - from;
    // From the first row's clearance to past the last row's values.
    const height = HOLE_DIMENSION.first + rowsOf(line, scale) * line.pitch - 1;
    const [x0, y0] = sheet(line.base);
    const strip = (v: Pt, away: number) => (p: Pt): Pt => {
      const dx = p[0] - x0;
      const dy = p[1] - y0;
      return [dx * line.u[0] + dy * line.u[1] - from, dx * v[0] + dy * v[1] - away - 1];
    };
    const reach = Math.max(0, ...[...lines, ...blocks].flat().map((p) => Math.hypot(p[0] - x0, p[1] - y0)));
    const step = Math.max(2, reach / 60);
    /** Crossing one line is worth as much as this many millimetres of distance. */
    const perLine = 15;
    let best = { v: line.v, before: 0, cost: Infinity };
    for (let before = 0; before < Math.min(best.cost, reach + 2 * step); before += step) {
      for (const v of [line.v, [-line.v[0], -line.v[1]] as Pt]) {
        const local = strip(v, before);
        const x = x0 + line.u[0] * (from + width / 2) + v[0] * (before + 1 + height / 2);
        const y = y0 + line.u[1] * (from + width / 2) + v[1] * (before + 1 + height / 2);
        const covered = blocks.filter((c) => c.some((p, i) => crosses([local(p), local(c[(i + 1) % 4])], width, height)) || contains(c, x, y)).length;
        const crossed = lines.reduce((n, [p, q]) => n + (crosses([local(p), local(q)], width, height) ? 1 : 0), 0);
        const cost = before + perLine * crossed + 1e3 * covered;
        if (cost < best.cost) best = { v, before, cost };
      }
    }
    const corner = (d: number, away: number): Pt => [x0 + line.u[0] * d + best.v[0] * away, y0 + line.u[1] * d + best.v[1] * away];
    const [near, far] = [best.before + 1, best.before + 1 + height];
    taken.push([corner(from, near), corner(from + width, near), corner(from + width, far), corner(from, far)]);
    extensions.push(...line.at.map((s): Segment => [corner(s.d * scale, 0), corner(s.d * scale, near)]));
    placed.push({ ...line, v: best.v, before: best.before });
  }
  return placed;
}

/** Sheet millimetres the dimensions need around the view. */
export function holeDimensionSpace(inputs: ReadonlyArray<HoleDimensionsInput>, scale: number): { left: number; right: number; top: number; bottom: number } {
  const space = { left: 0, right: 0, top: 0, bottom: 0 };
  const lines = arrange(inputs, scale);
  for (const line of lines) if (line.side !== "free") space[line.side] = Math.max(space[line.side], line.before + HOLE_DIMENSION.first + rowsOf(line, scale) * line.pitch);
  if (!lines.some((l) => l.side === "free")) return space;
  const drawing = draw(lines, (p) => [p[0] * scale, p[1] * scale], scale);
  const { box } = inputs[0];
  const grow = (x: number, y: number): void => {
    space.left = Math.max(space.left, box.minX * scale - x);
    space.right = Math.max(space.right, x - box.maxX * scale);
    space.top = Math.max(space.top, box.minY * scale - y);
    space.bottom = Math.max(space.bottom, y - box.maxY * scale);
  };
  for (const p of drawing.lines.flat()) grow(p[0], p[1]);
  for (const t of drawing.texts) for (const side of [-1, 1]) grow(t.x + (side * textWidth(t.text)) / 2, t.y - (side < 0 ? t.height : 0));
  return space;
}

/** Draws the dimensions; `tp` maps the view's projected frame to the sheet. */
export function drawHoleDimensions(inputs: ReadonlyArray<HoleDimensionsInput>, tp: (p: Pt) => Pt, scale: number): HoleDimensionsDrawing {
  return draw(arrange(inputs, scale), tp, scale);
}

function draw(lines: ReadonlyArray<ReturnType<typeof arrange>[number]>, tp: (p: Pt) => Pt, scale: number): HoleDimensionsDrawing {
  const out: HoleDimensionsDrawing = { lines: [], texts: [] };
  for (const line of lines) {
    const { form, at, u, v, side, pitch, origin, before } = line;
    const [x0, y0] = tp(line.base);
    /** Sheet point at distance `d` along the line and `away` mm from the view. */
    const point = (d: number, away: number): Pt => [x0 + u[0] * d * scale + v[0] * away, y0 + u[1] * d * scale + v[1] * away];
    const rowAt = (row: number): number => before + HOLE_DIMENSION.first + row * pitch;
    const text = (d: number, away: number, value: string): void => {
      const height = HOLE_DIMENSION.textHeight;
      const [x, y] = point(d, away);
      // Under the view the value sits above its line; beside it, left of the line.
      if (side === "bottom") out.texts.push({ x, y: y - 0.8, text: value, height, anchor: "middle" });
      else if (side === "left") out.texts.push({ x: x - textWidth(value) / 2 - 0.8, y: y + height * 0.35, text: value, height, anchor: "middle" });
      else {
        const clear = (textWidth(value) * Math.abs(v[0]) + height * Math.abs(v[1])) / 2 + 0.8;
        out.texts.push({ x: x + v[0] * clear, y: y + v[1] * clear + height * 0.35, text: value, height, anchor: "middle" });
      }
    };
    const arrow = (d: number, away: number, towards: 1 | -1): void => {
      const tip = point(d, away);
      for (const wing of [1, -1]) out.lines.push([tip, point(d + (towards * HOLE_DIMENSION.arrow) / scale, away + (wing * HOLE_DIMENSION.arrow) / 4)]);
    };
    const dimension = (a: number, b: number, away: number, value: string, textRow = away): void => {
      out.lines.push([point(a, away), point(b, away)]);
      arrow(a, away, 1);
      arrow(b, away, -1);
      const mid = (a + b) / 2;
      // A value that cannot fit between its arrows goes to the next row with a leader.
      if (textRow !== away) out.lines.push([point(mid, away), point(mid, textRow - (side === "free" ? 0 : 2.5))]);
      text(mid, textRow, value);
    };
    const reach = new Array<number>(at.length).fill(0);
    if (form === "baseline") {
      at.forEach((s, i) => {
        if (i === origin) return;
        const row = rowAt(Math.abs(i - origin) - 1);
        dimension(Math.min(at[origin].d, s.d), Math.max(at[origin].d, s.d), row, label(Math.abs(s.value - at[origin].value)));
        reach[origin] = Math.max(reach[origin], row);
        reach[i] = row;
      });
    } else if (form === "chain") {
      const rows = rowsOf(line, scale);
      let crowdedBefore = false;
      at.slice(1).forEach((s, i) => {
        const value = label(s.value - at[i].value);
        const crowded = (s.d - at[i].d) * scale < textAlong(line, value) + 1 && !crowdedBefore;
        dimension(at[i].d, s.d, rowAt(0), value, crowded ? rowAt(1) : rowAt(0));
        crowdedBefore = crowded;
        reach[i] = Math.max(reach[i], rowAt(0));
        reach[i + 1] = rowAt(0);
      });
      if (at.length > 2) {
        const overall = rowAt(rows - 1);
        dimension(at[0].d, at[at.length - 1].d, overall, `(${label(at[at.length - 1].value - at[0].value)})`);
        reach[0] = overall;
        reach[at.length - 1] = overall;
      }
    } else {
      let low = false;
      at.forEach((s, i) => {
        const value = label(valueAt(line, i));
        const crowded = i > 0 && (s.d - at[i - 1].d) * scale < textAlong(line, value) + 1;
        low = crowded ? !low : false;
        const away = rowAt(low ? 1 : 0);
        reach[i] = away;
        // The far edge's value moves inwards, or half of it would stand outside the view.
        const inwards = line.farEdge && i === at.length - 1 ? (side === "bottom" ? textWidth(value) : HOLE_DIMENSION.textHeight) / 2 / scale : 0;
        text(s.d - inwards, side === "free" ? away : away + HOLE_DIMENSION.textHeight + 0.8, value);
      });
    }
    at.forEach((s, i) => {
      out.lines.push([tp(s.start), point(s.d, reach[i] + (form === "coordinate" ? 0 : 1))]);
    });
  }
  return out;
}
