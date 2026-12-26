/**
 * Chain, baseline and coordinate dimensions of hole centres on a drawing sheet
 * (roadmap "Chain, baseline and coordinate dimensions"). Pure. Horizontal
 * values are read from the view's left edge and drawn under it; vertical ones
 * from its bottom edge and drawn to its left.
 */

export const DIMENSION_FORMS = ["chain", "baseline", "coordinate"] as const;
export type DimensionForm = (typeof DIMENSION_FORMS)[number];

type Pt = [number, number];
type Segment = [Pt, Pt];

export interface HoleDimensionsInput {
  form: DimensionForm;
  /** Hole centres in the view's projected frame (y grows downwards). */
  centres: Pt[];
  /** The view's outline, in the same frame. */
  box: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface HoleDimensionsDrawing {
  lines: Segment[];
  texts: Array<{ x: number; y: number; text: string; height: number; anchor: "middle" }>;
}

export const HOLE_DIMENSION = { first: 6, row: 6, column: 11, textHeight: 2.5, arrow: 1.8 } as const;

const label = (v: number): string => String(Number(v.toFixed(2)));
const textWidth = (s: string): number => s.length * HOLE_DIMENSION.textHeight * 0.6;

/** The distances along one axis: the origin edge, each distinct hole and the far edge, with where each starts. */
function stations(input: HoleDimensionsInput, axis: 0 | 1): Array<{ d: number; from: number }> {
  const { box, centres } = input;
  // `d` is the distance from the origin edge; `from` the other coordinate the extension line starts at.
  const length = axis === 0 ? box.maxX - box.minX : box.maxY - box.minY;
  const eps = Math.max(length, 1) * 1e-6;
  const out: Array<{ d: number; from: number }> = [];
  for (const c of centres) {
    const d = axis === 0 ? c[0] - box.minX : box.maxY - c[1];
    if (d <= eps || d >= length - eps) continue;
    const from = axis === 0 ? c[1] : c[0];
    const same = out.find((s) => Math.abs(s.d - d) <= eps);
    // The extension line starts at the hole nearest to the dimensions.
    if (same) same.from = axis === 0 ? Math.max(same.from, from) : Math.min(same.from, from);
    else out.push({ d, from });
  }
  if (out.length === 0) return [];
  const edge = axis === 0 ? box.maxY : box.minX;
  return [{ d: 0, from: edge }, ...out.sort((a, b) => a.d - b.d), { d: length, from: edge }];
}

/** Rows one axis takes at this scale. */
function rowsOf(form: DimensionForm, at: ReadonlyArray<{ d: number }>, scale: number): number {
  if (at.length === 0) return 0;
  if (form === "baseline") return at.length - 1;
  const crowded = at.slice(1).some((s, i) => (s.d - at[i].d) * scale < textWidth(label(form === "chain" ? s.d - at[i].d : s.d)) + 1);
  // A chain also carries the overall length, as a reference value.
  return (form === "chain" ? 2 : 1) + (crowded ? 1 : 0);
}

/** Sheet millimetres the dimensions need to the left of the view and under it. */
export function holeDimensionSpace(input: HoleDimensionsInput, scale: number): { left: number; bottom: number } {
  const x = rowsOf(input.form, stations(input, 0), scale);
  const y = rowsOf(input.form, stations(input, 1), scale);
  return {
    left: y > 0 ? HOLE_DIMENSION.first + y * HOLE_DIMENSION.column : 0,
    bottom: x > 0 ? HOLE_DIMENSION.first + x * HOLE_DIMENSION.row : 0,
  };
}

/** Draws the dimensions; `tp` maps the view's projected frame to the sheet. */
export function drawHoleDimensions(input: HoleDimensionsInput, tp: (p: Pt) => Pt, scale: number): HoleDimensionsDrawing {
  const out: HoleDimensionsDrawing = { lines: [], texts: [] };
  const { form, box } = input;
  for (const axis of [0, 1] as const) {
    const at = stations(input, axis);
    if (at.length === 0) continue;
    const [left, bottom] = tp([box.minX, box.maxY]);
    const pitch = axis === 0 ? HOLE_DIMENSION.row : HOLE_DIMENSION.column;
    /** Sheet point at distance `d` along the axis and `v` mm away from the view. */
    const point = (d: number, v: number): Pt => (axis === 0 ? [left + d * scale, bottom + v] : [left - v, bottom - d * scale]);
    const rowAt = (row: number): number => HOLE_DIMENSION.first + row * pitch;
    const text = (d: number, v: number, value: string): void => {
      const [x, y] = point(d, v);
      // Under the view the value sits above its line; beside it, left of the line.
      out.texts.push(
        axis === 0
          ? { x, y: y - 0.8, text: value, height: HOLE_DIMENSION.textHeight, anchor: "middle" }
          : { x: x - textWidth(value) / 2 - 0.8, y: y + HOLE_DIMENSION.textHeight * 0.35, text: value, height: HOLE_DIMENSION.textHeight, anchor: "middle" }
      );
    };
    const arrow = (d: number, v: number, towards: 1 | -1): void => {
      const tip = point(d, v);
      for (const side of [1, -1]) out.lines.push([tip, point(d + (towards * HOLE_DIMENSION.arrow) / scale, v + (side * HOLE_DIMENSION.arrow) / 4)]);
    };
    const dimension = (a: number, b: number, v: number, value: string, textRow = v): void => {
      out.lines.push([point(a, v), point(b, v)]);
      arrow(a, v, 1);
      arrow(b, v, -1);
      const mid = (a + b) / 2;
      // A value that cannot fit between its arrows goes to the next row with a leader.
      if (textRow !== v) out.lines.push([point(mid, v), point(mid, textRow - 2.5)]);
      text(mid, textRow, value);
    };
    const reach = new Array<number>(at.length).fill(0);
    if (form === "baseline") {
      at.slice(1).forEach((s, i) => {
        dimension(0, s.d, rowAt(i), label(s.d));
        reach[0] = Math.max(reach[0], rowAt(i));
        reach[i + 1] = rowAt(i);
      });
    } else if (form === "chain") {
      const rows = rowsOf(form, at, scale);
      let crowdedBefore = false;
      at.slice(1).forEach((s, i) => {
        const value = label(s.d - at[i].d);
        const crowded = (s.d - at[i].d) * scale < textWidth(value) + 1 && !crowdedBefore;
        dimension(at[i].d, s.d, rowAt(0), value, crowded ? rowAt(1) : rowAt(0));
        crowdedBefore = crowded;
        reach[i] = Math.max(reach[i], rowAt(0));
        reach[i + 1] = rowAt(0);
      });
      const overall = rowAt(rows - 1);
      dimension(0, at[at.length - 1].d, overall, `(${label(at[at.length - 1].d)})`);
      reach[0] = overall;
      reach[at.length - 1] = overall;
    } else {
      let low = false;
      at.forEach((s, i) => {
        const value = label(s.d);
        const crowded = i > 0 && (s.d - at[i - 1].d) * scale < textWidth(value) + 1;
        low = crowded ? !low : false;
        const v = rowAt(low ? 1 : 0);
        reach[i] = v;
        // The far edge's value moves inwards, or half of it would stand outside the view.
        const inwards = i === at.length - 1 ? (axis === 0 ? textWidth(value) : HOLE_DIMENSION.textHeight) / 2 / scale : 0;
        text(s.d - inwards, v + HOLE_DIMENSION.textHeight + 0.8, value);
      });
    }
    at.forEach((s, i) => {
      const start = tp(axis === 0 ? [box.minX + s.d, s.from] : [s.from, box.maxY - s.d]);
      out.lines.push([start, point(s.d, reach[i] + (form === "coordinate" ? 0 : 1))]);
    });
  }
  return out;
}
