/**
 * Multi-view drawing sheet layout — pure, vscode/OCCT/THREE-free.
 *
 * `export_technical_drawing` produces ONE view per file. A drafting sheet
 * places several (front/top/right/iso) at one shared scale inside a frame with
 * a title block. Everything geometric already exists — `viewBasis`, the named
 * view vocabulary, the hidden-line engine and both writers — so this module is
 * only the part that was missing: a sheet coordinate frame, a translation per
 * view, the shared-scale decision and the title block.
 *
 * **Every view arrives WORLD-projected**, in the same Y-down frame
 * `svgSilhouette.ts`'s `project()` produces. That is what makes alignment a
 * bounds operation: a front and a top view of one model span the same world-x
 * range, so centring both on one column centre IS orthographic alignment.
 * (Hidden-line output was model-centred until that was fixed for exactly this
 * reason — see `hiddenLineRemoval.ts`'s `Projected.originX`.)
 *
 * Output coordinates are literal sheet millimetres, Y-down. The layout
 * transforms points (`p·s + offset`) rather than emitting an SVG `<g
 * transform>`: DXF has no such construct, and a scale transform would also
 * scale stroke widths, which on a sheet must be real print widths.
 */

import { drawingBounds, viewBasis, type DimensionDrawing, type DimensionSource, type Vec3 } from "./svgSilhouette";
import { hatchLoops, loopArea, SECTION_LABEL_HEIGHT, type SectionMark } from "./drawingSection";
import { drawHoleDimensions, holeDimensionSpace, type HoleDimensionsInput } from "./sheetHoleDimensions";
import { leaderEnd, symbolGlyph, type DrawingSymbol, type SymbolGlyph } from "./drawingSymbols";
import { BALLOON, balloonSegments, placeBalloons, segmentsCross } from "./sheetBalloons";
import { hatchLoopsFromFile, hatchLoopsWithPattern, type HatchPattern } from "./sectionHatch";

export type Pt2 = [number, number];
export type Segment2 = [Pt2, Pt2];

export interface DimensionsPayload {
  drawings: DimensionDrawing[];
  textHeight: number;
}

/** A section's cut loops, already projected into its view's 2D frame. */
export interface SectionCutInput {
  id: string;
  label: string;
  /**
   * Closed cut loops only — open chains (a section through an open shell)
   * join the section view's visible runs instead, so hatching never fills an
   * unclosed boundary.
   */
  loops: Pt2[][];
  /** The cut's outline where it is not simply every side of `loops`: a stepped section closes them along its steps, which are not drawn. */
  outline?: Segment2[];
  /** Optional material/Part hatch pattern; omitted keeps the default 45° / 1.5 mm hatch. */
  hatchPattern?: HatchPattern;
  /** Hatch each body's own loops with its own pattern; replaces the hatch over `loops`. */
  regions?: Array<{ loops: Pt2[][]; hatchPattern: HatchPattern }>;
}

/** Centre marks + leader callouts for the holes whose axis is this view's line of sight. */
export interface HoleMarksInput {
  /** Centre-mark segments (a cross per hole) in the view's projected frame. */
  crosses: Segment2[];
  /** One leader + text per hole group; the leader runs from a hole centre to `at`. */
  callouts: Array<{ text: string; at: Pt2; leader: Segment2 }>;
  /** Number of holes marked (not crosses). */
  holeCount: number;
}

export interface SheetViewInput {
  /** Canonical view name (e.g. `"front"`, `"iso-ftr"`). Drives slot placement. */
  name: string;
  /** Text drawn under the view; defaults to `name`. */
  labelText?: string;
  /** View direction (model → camera). Ortho detection uses it, not the name. */
  direction: Vec3;
  visible: Segment2[];
  hidden: Segment2[];
  dimensions?: DimensionsPayload;
  /** A section cut projected into this view (section views only). */
  section?: SectionCutInput;
  /** Cutting-plane lines/arrows/labels drawn in a parent view. */
  sectionMarks?: SectionMark[];
  /** The lines on both sides of a gap where a long view is broken. */
  breakLines?: Segment2[];
  /** In an exploded view: lines from each part back to where it belongs. */
  trails?: Segment2[];
  /**
   * Per-layer geometry (roadmap "Layers, distinct from Parts"): when present,
   * `visible`/`hidden` above are empty and each entry carries that layer's
   * own runs instead. Bounds union every group; placement transforms every
   * group; writers nest one group per layer inside the view.
   */
  layerGroups?: Array<{ id: string; name: string; color: string; visible: Segment2[]; hidden: Segment2[] }>;
  /** Hole centre marks + callouts (B-rep sources, opt-in). */
  holeMarks?: HoleMarksInput;
  /** Chain, baseline or coordinate dimensions of the hole centres. */
  holeDimensions?: HoleDimensionsInput[];
  /** Numbered balloons: each anchor is a point of its Part in the view's projected frame. */
  balloons?: Array<{ number: number; anchor: Pt2 }>;
  /** Weld and surface-finish symbols, anchored in the view's projected frame. */
  symbols?: SheetSymbolInput[];
}

/** A weld or surface-finish symbol and the point of the view it belongs to. */
export interface SheetSymbolInput {
  symbol: DrawingSymbol;
  text: string;
  anchor: Pt2;
  /** An arrow on an edge, a dot inside a face. */
  end: "arrow" | "dot";
}

const SYMBOL = { textHeight: 2.5, clear: 10, between: 3 } as const;

/**
 * The symbols of a view in a column beside it, in the order of their anchors.
 * Two leaders that still cross swap places, as balloons do. `at` is the start of
 * each reference line, measured from the column's left edge and middle.
 */
function symbolColumn(symbols: readonly SheetSymbolInput[], anchorAt: (p: Pt2) => Pt2): { width: number; height: number; placed: Array<SheetSymbolInput & { glyph: SymbolGlyph; at: Pt2 }> } {
  const list = symbols.map((s) => ({ ...s, glyph: symbolGlyph(s.symbol, s.text, SYMBOL.textHeight) })).sort((a, b) => a.anchor[1] - b.anchor[1] || b.anchor[0] - a.anchor[0]);
  const height = list.reduce((n, s) => n + s.glyph.above + s.glyph.below, 0) + SYMBOL.between * Math.max(0, list.length - 1);
  const place = () => {
    let y = -height / 2;
    return list.map((s) => {
      const at: Pt2 = [0, y + s.glyph.above];
      y += s.glyph.above + s.glyph.below + SYMBOL.between;
      return { ...s, at };
    });
  };
  let placed = place();
  for (let rounds = list.length ** 2; rounds > 0; rounds--) {
    const pair = placed.flatMap((a, i) => placed.slice(i + 1).map((b, k) => ({ a, b, i, j: i + 1 + k }))).find(({ a, b }) => segmentsCross(anchorAt(a.anchor), a.at, anchorAt(b.anchor), b.at));
    if (!pair) break;
    [list[pair.i], list[pair.j]] = [list[pair.j], list[pair.i]];
    placed = place();
  }
  return { width: Math.max(0, ...list.map((s) => s.glyph.width)), height, placed };
}

/** One row of the parts list, numbered as its balloon is. */
export interface PartsListRow {
  number: number;
  name: string;
  quantity: number;
  material?: string;
}

export const PAPER_SIZES = ["fit", "A4", "A3", "A2", "A1", "A0"] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];
export const PROJECTION_METHODS = ["first", "third"] as const;
export type ProjectionMethod = (typeof PROJECTION_METHODS)[number];

/** ISO 216 A-series, LANDSCAPE, millimetres. */
const PAPER_MM: Record<Exclude<PaperSize, "fit">, [number, number]> = {
  A4: [297, 210],
  A3: [420, 297],
  A2: [594, 420],
  A1: [841, 594],
  A0: [1189, 841],
};

/**
 * ISO 5455 recommended scales, largest first. The fit search takes the first
 * that fits, so a small part is enlarged rather than lost in an A3 sheet.
 */
export const STANDARD_SCALES: readonly number[] = [
  50, 20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000,
];

/** Sheet-mm constants. Text heights follow ISO 3098's 2.5 / 3.5 / 5 series. */
export const SHEET = {
  margin: 10,
  gap: 12,
  labelBand: 8,
  labelHeight: 3.5,
  dimensionTextHeight: 3.5,
  titleBlockWidth: 120,
  titleRowHeight: 9,
  cellRowHeight: 7,
  titleTextHeight: 5,
  cellTextHeight: 2.5,
} as const;

export interface SheetOptions {
  paper?: PaperSize;
  projection?: ProjectionMethod;
  /** Sheet mm per model unit. Overrides the standard-scale search. */
  scale?: number;
  title?: string;
  /** Unit label for the title block (the geometry is already converted). */
  unit?: string;
  /** Date string for the title block; omitted from the block when absent. */
  date?: string;
  /** Optional title-block fields (roadmap "Drawing-sheet settings and reusable
   * templates") — each adds a cell only when present; absent fields leave the
   * block exactly as before. */
  fields?: TitleBlockFields;
  /** Rows of the parts list drawn above the title block. */
  partsList?: PartsListRow[];
}

export interface TitleBlockFields {
  author?: string;
  drawingNumber?: string;
  revision?: string;
  material?: string;
}

/** The extra title-block rows (pairs of half-width cells) the fields produce. */
export function titleBlockExtraRows(fields: TitleBlockFields | undefined): Array<[string, string | null]> {
  if (!fields) return [];
  const clean = (v: string | undefined) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
  const author = clean(fields.author), number = clean(fields.drawingNumber), rev = clean(fields.revision), material = clean(fields.material);
  const rows: Array<[string, string | null]> = [];
  if (author || number || rev) {
    const dwg = number ? `Dwg ${number}${rev ? ` rev ${rev}` : ""}` : rev ? `Rev ${rev}` : null;
    rows.push([author ? `Drawn ${author}` : dwg ?? "", author ? dwg : null]);
  }
  if (material) rows.push([`Material ${material}`, null]);
  return rows;
}

export interface SheetText {
  x: number;
  y: number;
  text: string;
  height: number;
  anchor: "start" | "middle";
}

export interface PlacedView {
  name: string;
  visible: Segment2[];
  hidden: Segment2[];
  dimensions?: DimensionsPayload;
  /** Section cut in SHEET coordinates, hatched at a constant sheet spacing. */
  section?: {
    id: string;
    label: string;
    loops: Pt2[][];
    /** Draw this instead of every side of `loops`. */
    outline?: Segment2[];
    hatch: Segment2[];
    loopCount: number;
  };
  sectionMarks?: SectionMark[];
  breakLines?: Segment2[];
  trails?: Segment2[];
  /** Hole marks in SHEET coordinates (present iff the input had any). */
  holeMarks?: { crosses: Segment2[]; callouts: Array<{ text: string; leader: Segment2; label: SheetText }>; holeCount: number };
  /** Hole dimensions in SHEET coordinates. */
  holeDimensions?: { lines: Segment2[]; texts: SheetText[] };
  /** Balloon circles, leaders and numbers in SHEET coordinates. */
  balloons?: { lines: Segment2[]; texts: SheetText[]; count: number };
  /** Weld and surface-finish symbols with their leaders in SHEET coordinates. */
  symbols?: { lines: Segment2[]; triangles: Array<[Pt2, Pt2, Pt2]>; texts: SheetText[]; count: number };
  /** Per-layer runs, transformed into sheet space (present iff the input had them). */
  layerGroups?: Array<{ id: string; name: string; color: string; visible: Segment2[]; hidden: Segment2[] }>;
  label: SheetText;
  /** Sheet-mm centre of the view's drawing bounds (useful for tests/callers). */
  centre: Pt2;
}

export interface SheetLayout {
  width: number;
  height: number;
  scale: number;
  scaleLabel: string;
  paper: PaperSize;
  projection: ProjectionMethod;
  views: PlacedView[];
  /** Sheet border (heavier line). */
  frame: Segment2[];
  titleBlock: { lines: Segment2[]; texts: SheetText[] };
  warnings: string[];
}

/** Formats a scale as a drafting ratio: `2:1`, `1:1`, `1:50`. */
export function scaleLabel(scale: number): string {
  if (!(scale > 0) || !Number.isFinite(scale)) return "1:1";
  if (scale >= 1) return `${trimNumber(scale)}:1`;
  return `1:${trimNumber(1 / scale)}`;
}

function trimNumber(n: number): string {
  return String(Number(n.toPrecision(4)));
}

/** True for a view direction along exactly one world axis. */
export function isOrthographic(direction: Vec3): boolean {
  const len = Math.hypot(direction[0], direction[1], direction[2]);
  if (!(len > 0)) return false;
  let axes = 0;
  for (const c of direction) if (Math.abs(c / len) > 1e-9) axes++;
  return axes === 1;
}

type Cell = [number, number]; // [column, row], row grows DOWN the sheet

/**
 * Grid cell per principal view, relative to FRONT at [0, 0].
 *
 * First angle (ISO E): each view is placed on the side OPPOSITE the one it
 * was seen from — top below the front, the right-side view on the left.
 * Third angle (ASME): the mirror of that. The back view sits at the far right
 * in both, the common choice.
 */
const ORTHO_CELLS: Record<ProjectionMethod, Record<string, Cell>> = {
  first: { front: [0, 0], top: [0, 1], bottom: [0, -1], right: [-1, 0], left: [1, 0], back: [2, 0] },
  third: { front: [0, 0], top: [0, -1], bottom: [0, 1], right: [1, 0], left: [-1, 0], back: [2, 0] },
};

/** Cells tried, in order, for a non-principal view (iso, or a displaced duplicate). */
const FREE_CELLS: Cell[] = [
  [1, -1], [-1, -1], [1, 1], [-1, 1], [2, -1], [2, 1], [-2, -1], [-2, 1], [2, 0], [-2, 0], [0, 2], [0, -2],
];

/**
 * Assigns each view a grid cell. Exported for unit testing the slot rules.
 */
export function assignCells(views: ReadonlyArray<{ name: string }>, projection: ProjectionMethod): Cell[] {
  const taken = new Set<string>();
  const key = (c: Cell): string => `${c[0]},${c[1]}`;
  const cells: Array<Cell | undefined> = new Array(views.length);
  // Principal views first, so an iso listed before "top" cannot steal its cell.
  views.forEach((v, i) => {
    const cell = ORTHO_CELLS[projection][v.name.toLowerCase()];
    if (cell && !taken.has(key(cell))) {
      cells[i] = cell;
      taken.add(key(cell));
    }
  });
  let extraRow = 3;
  views.forEach((v, i) => {
    if (cells[i]) return;
    let cell = FREE_CELLS.find((c) => !taken.has(key(c)));
    if (!cell) {
      // Out of named free cells: start new rows below everything.
      let col = 0;
      while (taken.has(key([col, extraRow]))) col++;
      cell = [col, extraRow];
      if (col > 3) extraRow++;
    }
    cells[i] = cell;
    taken.add(key(cell));
  });
  return cells as Cell[];
}

/**
 * Picks, for each annotation, the single view it is drawn in: the orthographic
 * view where its measured line reads truest (largest projected-to-true length
 * ratio), ties to the earlier view. A pin without a measured line goes to the
 * first candidate view. Iso views are candidates only when there is no
 * orthographic view at all — a dimension drawn in iso reads foreshortened.
 *
 * Returns, per view, the indices of the annotations assigned to it.
 */
export function assignDimensionsToViews(
  annotations: ReadonlyArray<DimensionSource>,
  views: ReadonlyArray<{ direction: Vec3; up?: Vec3 }>
): number[][] {
  const out: number[][] = views.map(() => []);
  if (views.length === 0) return out;
  const ortho = views.map((v, i) => (isOrthographic(v.direction) ? i : -1)).filter((i) => i >= 0);
  const candidates = ortho.length > 0 ? ortho : views.map((_, i) => i);
  const bases = views.map((v) => viewBasis(v.direction, v.up));

  annotations.forEach((a, ai) => {
    const lp = a.linePoints;
    let best = candidates[0];
    if (lp && lp.length === 2) {
      const d: Vec3 = [lp[1][0] - lp[0][0], lp[1][1] - lp[0][1], lp[1][2] - lp[0][2]];
      const true3 = Math.hypot(d[0], d[1], d[2]);
      if (true3 > 0 && Number.isFinite(true3)) {
        let bestRatio = -1;
        for (const vi of candidates) {
          const b = bases[vi];
          const px = d[0] * b.right[0] + d[1] * b.right[1] + d[2] * b.right[2];
          const py = d[0] * b.up[0] + d[1] * b.up[1] + d[2] * b.up[2];
          const ratio = Math.hypot(px, py) / true3;
          if (ratio > bestRatio + 1e-6) {
            bestRatio = ratio;
            best = vi;
          }
        }
      }
    }
    out[best].push(ai);
  });
  return out;
}

interface Measured {
  input: SheetViewInput;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  cell: Cell;
}

/** Where a cutting-plane mark's label starts, clear of the arrow it stands behind. */
function markLabelAt({ label, labelTowards }: SectionMark, [x, y]: Pt2): Pt2 {
  if (!labelTowards) return [x, y];
  const h = SECTION_LABEL_HEIGHT;
  const reach = 1 + (Math.abs(labelTowards[0]) * label.length * h * 0.6) / 2 + (Math.abs(labelTowards[1]) * h) / 2;
  return [x + labelTowards[0] * reach, y + labelTowards[1] * reach + h * 0.35];
}

/**
 * Lays several projected views out on one sheet.
 *
 * Views with no drawable geometry are omitted with a warning (an empty view
 * would otherwise claim a cell and a label). Throws only when NO view has
 * geometry — a sheet of empty boxes is not a drawing.
 */
export function layoutSheet(inputs: ReadonlyArray<SheetViewInput>, options: SheetOptions = {}): SheetLayout {
  const warnings: string[] = [];
  const paper: PaperSize = options.paper ?? "fit";
  const projection: ProjectionMethod = options.projection ?? "first";

  const cells = assignCells(inputs, projection);
  const measured: Measured[] = [];
  inputs.forEach((input, i) => {
    const grouped = input.layerGroups ?? [];
    const sectionLoops: Segment2[] = (input.section?.loops ?? []).flatMap((loop) =>
      loop.length >= 2
        ? loop.map((p, j) => [p, loop[(j + 1) % loop.length]] as Segment2)
        : []
    );
    const markSegments = [
      ...(input.breakLines ?? []),
      ...(input.trails ?? []),
      ...(input.sectionMarks ?? []).flatMap((m) => [...m.segments, ...m.arrows]),
      ...(input.holeMarks ? [...input.holeMarks.crosses, ...input.holeMarks.callouts.map((c) => c.leader)] : []),
    ];
    const b = drawingBounds(
      [...input.visible, ...grouped.flatMap((g) => g.visible), ...sectionLoops, ...markSegments],
      [...input.hidden, ...grouped.flatMap((g) => g.hidden)],
      input.dimensions?.drawings ?? []
    );
    if (!b) {
      warnings.push(`View "${input.name}" produced no geometry and was omitted from the sheet.`);
      return;
    }
    measured.push({ input, bounds: b, cell: cells[i] });
  });
  if (measured.length === 0) throw new Error("No view produced any geometry — nothing to lay out on a sheet.");

  // Compact the grid: only columns/rows that actually hold a view take space.
  const cols = [...new Set(measured.map((m) => m.cell[0]))].sort((a, b) => a - b);
  const rows = [...new Set(measured.map((m) => m.cell[1]))].sort((a, b) => a - b);

  /** Sheet millimetres that hole dimensions and callout texts need around a view. */
  const spaceAt = (m: Measured, s: number) => {
    const space = holeDimensionSpace(m.input.holeDimensions ?? [], s);
    for (const { text, at } of m.input.holeMarks?.callouts ?? []) {
      const half = (text.length * 0.6 * SHEET.cellTextHeight) / 2;
      space.left = Math.max(space.left, half - (at[0] - m.bounds.minX) * s);
      space.right = Math.max(space.right, half - (m.bounds.maxX - at[0]) * s);
      space.top = Math.max(space.top, 1.5 * SHEET.cellTextHeight - (at[1] - m.bounds.minY) * s);
    }
    if (m.input.symbols?.length) {
      const column = symbolColumn(m.input.symbols, (p) => p);
      const beyond = Math.max(0, (column.height - (m.bounds.maxY - m.bounds.minY) * s) / 2);
      space.right += SYMBOL.clear + column.width;
      space.top = Math.max(space.top, beyond);
      space.bottom = Math.max(space.bottom, beyond);
    }
    return space;
  };
  /** Sheet-mm content size at scale `s`, plus per-column/row sizes. */
  const sizeAt = (s: number) => {
    const space = new Map(measured.map((m) => [m, spaceAt(m, s)]));
    const most = (axis: 0 | 1, at: readonly number[], side: "left" | "right" | "top" | "bottom"): number[] =>
      at.map((c) => Math.max(...measured.filter((m) => m.cell[axis] === c).map((m) => space.get(m)![side])));
    const colLeft = most(0, cols, "left");
    const colRight = most(0, cols, "right");
    const rowTop = most(1, rows, "top");
    const rowBottom = most(1, rows, "bottom");
    const colW = cols.map(
      (c, i) => Math.max(...measured.filter((m) => m.cell[0] === c).map((m) => (m.bounds.maxX - m.bounds.minX) * s)) + colLeft[i] + colRight[i]
    );
    const rowH = rows.map(
      (r, i) =>
        Math.max(...measured.filter((m) => m.cell[1] === r).map((m) => (m.bounds.maxY - m.bounds.minY) * s)) +
        rowTop[i] +
        rowBottom[i] +
        SHEET.labelBand +
        bandOf(r)
    );
    const width = colW.reduce((a, b) => a + b, 0) + SHEET.gap * (cols.length - 1);
    const height = rowH.reduce((a, b) => a + b, 0) + SHEET.gap * (rows.length - 1);
    return { colW, rowH, width, height, colLeft, colRight, rowTop, rowBottom };
  };

  const extraRows = titleBlockExtraRows(options.fields);
  const titleHeight = SHEET.titleRowHeight + (3 + extraRows.length) * SHEET.cellRowHeight;
  const partsList = options.partsList ?? [];
  // The parts list sits on the title block, so both are kept clear of the views.
  const listHeight = partsList.length > 0 ? (partsList.length + 1) * SHEET.cellRowHeight : 0;
  const titleBlockHeight = titleHeight + listHeight;
  const bandOf = (row: number): number => (measured.some((m) => m.cell[1] === row && m.input.balloons?.length) ? BALLOON.band : 0);
  let scale: number;
  let sheetW: number;
  let sheetH: number;
  let regionX: number; // content region, sheet mm
  let regionY: number;
  let regionW: number;
  let regionH: number;

  if (paper === "fit") {
    scale = options.scale && options.scale > 0 && Number.isFinite(options.scale) ? options.scale : 1;
    const size = sizeAt(scale);
    sheetW = Math.max(size.width, SHEET.titleBlockWidth) + 2 * SHEET.margin;
    sheetH = size.height + SHEET.gap + titleBlockHeight + 2 * SHEET.margin;
    regionX = SHEET.margin;
    regionY = SHEET.margin;
    regionW = sheetW - 2 * SHEET.margin;
    regionH = size.height;
  } else {
    [sheetW, sheetH] = PAPER_MM[paper];
    regionX = SHEET.margin;
    regionY = SHEET.margin;
    regionW = sheetW - 2 * SHEET.margin;
    regionH = sheetH - 2 * SHEET.margin - titleBlockHeight - SHEET.gap;
    const fits = (s: number): boolean => {
      const size = sizeAt(s);
      return size.width <= regionW + 1e-9 && size.height <= regionH + 1e-9;
    };
    if (options.scale && options.scale > 0 && Number.isFinite(options.scale)) {
      scale = options.scale;
      if (!fits(scale)) {
        warnings.push(`The views do not fit on ${paper} at ${scaleLabel(scale)} — they overrun the drawing area.`);
      }
    } else {
      const found = STANDARD_SCALES.find(fits);
      if (found === undefined) {
        scale = STANDARD_SCALES[STANDARD_SCALES.length - 1];
        warnings.push(
          `The views do not fit on ${paper} even at ${scaleLabel(scale)} — they overrun the drawing area; choose a larger paper size.`
        );
      } else {
        scale = found;
      }
    }
  }

  const size = sizeAt(scale);
  // Centre the grid within the content region.
  const originX = regionX + Math.max(0, (regionW - size.width) / 2);
  const originY = regionY + Math.max(0, (regionH - size.height) / 2);
  const colX: number[] = [];
  let cursor = originX;
  for (const w of size.colW) {
    colX.push(cursor);
    cursor += w + SHEET.gap;
  }
  const rowY: number[] = [];
  cursor = originY;
  for (const h of size.rowH) {
    rowY.push(cursor);
    cursor += h + SHEET.gap;
  }

  const views: PlacedView[] = measured.map((m) => {
    const ci = cols.indexOf(m.cell[0]);
    const ri = rows.indexOf(m.cell[1]);
    const left = size.colLeft[ci];
    const bottom = size.rowBottom[ri];
    const top = size.rowTop[ri];
    const cx = colX[ci] + left + (size.colW[ci] - left - size.colRight[ci]) / 2;
    const band = bandOf(m.cell[1]);
    const drawH = size.rowH[ri] - SHEET.labelBand - band - top - bottom;
    const cy = rowY[ri] + band + top + drawH / 2;
    const bcx = (m.bounds.minX + m.bounds.maxX) / 2;
    const bcy = (m.bounds.minY + m.bounds.maxY) / 2;
    const tp = (p: Pt2): Pt2 => [(p[0] - bcx) * scale + cx, (p[1] - bcy) * scale + cy];
    const ts = (s: Segment2): Segment2 => [tp(s[0]), tp(s[1])];
    const halfH = ((m.bounds.maxY - m.bounds.minY) * scale) / 2;
    const dims = m.input.dimensions;
    const section = m.input.section
      ? (() => {
          const loops = m.input.section.loops.map((loop) => loop.map(tp));
          // Hatch only loops with real area: a cut viewed edge-on projects
          // its loops to lines, and hatching those would scribble along the
          // cut instead of filling material. The boundary itself still draws.
          const filled = (all: Pt2[][]): Pt2[][] => {
            const maxArea = Math.max(0, ...all.map(loopArea));
            return maxArea > 0 ? all.filter((loop) => loopArea(loop) / maxArea > 1e-6) : [];
          };
          // Hatch spacing is SHEET millimetres, not model units: the whole
          // point of a drafting hatch is that it reads the same on an A4
          // sheet whether the part is 10 mm or 10 m.
          const { label } = m.input.section;
          const hatchWith = (all: Pt2[][], pattern?: HatchPattern): Segment2[] => {
            if (!pattern) return hatchLoops(filled(all), { angleDeg: 45, spacing: 1.5 });
            if (!pattern.layers.some((l) => l.from)) return hatchLoopsWithPattern(filled(all), pattern);
            const { segments, enlarged } = hatchLoopsFromFile(filled(all), pattern);
            if (enlarged > 1) warnings.push(`Hatch pattern "${pattern.name}" is too fine for the size of section "${label}" — drawn ${enlarged} times larger.`);
            return segments;
          };
          return {
            id: m.input.section.id,
            label: m.input.section.label,
            loops,
            ...(m.input.section.outline ? { outline: m.input.section.outline.map(ts) } : {}),
            hatch: m.input.section.regions
              ? m.input.section.regions.flatMap((r) => hatchWith(r.loops.map((loop) => loop.map(tp)), r.hatchPattern))
              : hatchWith(loops, m.input.section.hatchPattern),
            loopCount: loops.filter((loop) => loop.length >= 3).length,
          };
        })()
      : undefined;
    const sectionMarks = m.input.sectionMarks?.map((mark) => ({
      label: mark.label,
      segments: mark.segments.map(ts),
      arrows: mark.arrows.map(ts),
      labelAt: markLabelAt(mark, tp(mark.labelAt)),
    }));
    const hm = m.input.holeMarks;
    const holeMarks =
      hm && (hm.crosses.length > 0 || hm.callouts.length > 0)
        ? {
            crosses: hm.crosses.map(ts),
            holeCount: hm.holeCount,
            callouts: hm.callouts.map((c) => {
              const [x, y] = tp(c.at);
              return {
                text: c.text,
                leader: ts(c.leader),
                label: { x, y: y - SHEET.cellTextHeight * 0.4, text: c.text, height: SHEET.cellTextHeight, anchor: "middle" as const },
              };
            }),
          }
        : undefined;
    const holeDimensions = m.input.holeDimensions ? drawHoleDimensions(m.input.holeDimensions, tp, scale) : undefined;
    let symbols: PlacedView["symbols"];
    if (m.input.symbols?.length) {
      const own = spaceAt({ ...m, input: { ...m.input, symbols: undefined } }, scale).right;
      const x = cx + ((m.bounds.maxX - m.bounds.minX) * scale) / 2 + own + SYMBOL.clear;
      const column = symbolColumn(m.input.symbols, (p) => [tp(p)[0] - x, tp(p)[1] - cy]);
      symbols = { lines: [], triangles: [], texts: [], count: column.placed.length };
      for (const s of column.placed) {
        const at: Pt2 = [x + s.at[0], cy + s.at[1]];
        const anchor = tp(s.anchor);
        symbols.lines.push([anchor, at], ...s.glyph.lines.map(([p, q]): Segment2 => [[p[0] + at[0], p[1] + at[1]], [q[0] + at[0], q[1] + at[1]]]));
        symbols.triangles.push(...leaderEnd(anchor, at, s.end, SYMBOL.textHeight));
        symbols.texts.push(...s.glyph.texts.map((t) => ({ x: t.x + at[0], y: t.y + at[1], text: t.text, height: SYMBOL.textHeight, anchor: "middle" as const })));
      }
    }
    let balloons: PlacedView["balloons"];
    if (m.input.balloons?.length) {
      const placed = placeBalloons(
        m.input.balloons.map((b) => ({ number: b.number, anchor: tp(b.anchor) })),
        cx,
        cy - halfH - top - BALLOON.band / 2
      );
      balloons = {
        lines: placed.flatMap(balloonSegments),
        texts: placed.map((b) => ({ x: b.centre[0], y: b.centre[1] + BALLOON.textHeight * 0.35, text: String(b.number), height: BALLOON.textHeight, anchor: "middle" as const })),
        count: placed.length,
      };
    }
    return {
      name: m.input.name,
      visible: m.input.visible.map(ts),
      hidden: m.input.hidden.map(ts),
      ...(section ? { section } : {}),
      ...(sectionMarks && sectionMarks.length > 0 ? { sectionMarks } : {}),
      ...(m.input.breakLines && m.input.breakLines.length > 0 ? { breakLines: m.input.breakLines.map(ts) } : {}),
      ...(m.input.trails && m.input.trails.length > 0 ? { trails: m.input.trails.map(ts) } : {}),
      ...(holeMarks ? { holeMarks } : {}),
      ...(symbols ? { symbols } : {}),
      ...(balloons ? { balloons } : {}),
      ...(holeDimensions && holeDimensions.lines.length > 0 ? { holeDimensions } : {}),
      ...(m.input.layerGroups && m.input.layerGroups.length > 0
        ? {
            layerGroups: m.input.layerGroups.map((g) => ({
              id: g.id,
              name: g.name,
              color: g.color,
              visible: g.visible.map(ts),
              hidden: g.hidden.map(ts),
            })),
          }
        : {}),
      ...(dims && dims.drawings.length > 0
        ? {
            dimensions: {
              textHeight: SHEET.dimensionTextHeight,
              drawings: dims.drawings.map((d) => ({
                lines: d.lines.map(ts),
                triangles: d.triangles.map((t) => [tp(t[0]), tp(t[1]), tp(t[2])] as [Pt2, Pt2, Pt2]),
                labels: d.labels.map((l) => {
                  const [x, y] = tp([l.x, l.y]);
                  return { x, y, text: l.text };
                }),
              })),
            },
          }
        : {}),
      label: {
        x: cx,
        y: cy + halfH + bottom + SHEET.labelBand * 0.75,
        text: (m.input.labelText ?? m.input.name).toUpperCase(),
        height: SHEET.labelHeight,
        anchor: "middle" as const,
      },
      centre: [cx, cy],
    };
  });

  const label = scaleLabel(scale);
  const frame = rect(SHEET.margin, SHEET.margin, sheetW - 2 * SHEET.margin, sheetH - 2 * SHEET.margin);
  const titleBlock = buildTitleBlock(
    sheetW - SHEET.margin - SHEET.titleBlockWidth,
    sheetH - SHEET.margin - titleHeight,
    {
      title: options.title ?? "",
      scale: label,
      unit: options.unit ?? "mm",
      projection,
      date: options.date,
      views: views.map((v) => v.name.toUpperCase()).join(", "),
      extraRows,
    }
  );

  if (partsList.length > 0) {
    const list = buildPartsList(sheetW - SHEET.margin - SHEET.titleBlockWidth, sheetH - SHEET.margin - titleBlockHeight, partsList);
    titleBlock.lines.push(...list.lines);
    titleBlock.texts.push(...list.texts);
  }

  return {
    width: sheetW,
    height: sheetH,
    scale,
    scaleLabel: label,
    paper,
    projection,
    views,
    frame,
    titleBlock,
    warnings,
  };
}

function rect(x: number, y: number, w: number, h: number): Segment2[] {
  return [
    [[x, y], [x + w, y]],
    [[x + w, y], [x + w, y + h]],
    [[x + w, y + h], [x, y + h]],
    [[x, y + h], [x, y]],
  ];
}

/** Truncates text to the characters that fit a width, at ~0.6 em per glyph. */
function fitText(text: string, width: number, height: number): string {
  const max = Math.max(1, Math.floor(width / (height * 0.6)));
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

/** The parts list: a header and one row per Part, as wide as the title block. */
function buildPartsList(x: number, y: number, rows: ReadonlyArray<PartsListRow>): { lines: Segment2[]; texts: SheetText[] } {
  const w = SHEET.titleBlockWidth;
  const r = SHEET.cellRowHeight;
  const ct = SHEET.cellTextHeight;
  const columns: Array<[string, number]> = [["No", 12], ["Part", 58], ["Qty", 12], ["Material", w - 82]];
  const h = (rows.length + 1) * r;
  const lines: Segment2[] = [...rect(x, y, w, h)];
  for (let i = 1; i <= rows.length; i++) lines.push([[x, y + i * r], [x + w, y + i * r]]);
  const texts: SheetText[] = [];
  const cells = [columns.map((c) => c[0]), ...rows.map((row) => [String(row.number), row.name, String(row.quantity), row.material ?? ""])];
  let left = x;
  columns.forEach(([, width], col) => {
    if (col > 0) lines.push([[left, y], [left, y + h]]);
    cells.forEach((cell, i) => {
      if (cell[col] !== "") texts.push({ x: left + 2, y: y + i * r + r / 2 + ct * 0.35, text: fitText(cell[col], width - 4, ct), height: ct, anchor: "start" });
    });
    left += width;
  });
  return { lines, texts };
}

/**
 * Title block: a full-width title row over three rows of cells.
 *
 * ```
 * | TITLE                           |
 * | Scale 1:2       | Unit mm       |
 * | First angle     | Date …        |
 * | Views FRONT, TOP, …             |
 * ```
 */
function buildTitleBlock(
  x: number,
  y: number,
  f: {
    title: string;
    scale: string;
    unit: string;
    projection: ProjectionMethod;
    date?: string;
    views: string;
    extraRows?: Array<[string, string | null]>;
  }
): { lines: Segment2[]; texts: SheetText[] } {
  const w = SHEET.titleBlockWidth;
  const r0 = SHEET.titleRowHeight;
  const r = SHEET.cellRowHeight;
  const extra = f.extraRows ?? [];
  const h = r0 + (3 + extra.length) * r;
  const half = w / 2;
  const pad = 2;
  const lines: Segment2[] = [
    ...rect(x, y, w, h),
    [[x, y + r0], [x + w, y + r0]],
    [[x, y + r0 + r], [x + w, y + r0 + r]],
    [[x, y + r0 + 2 * r], [x + w, y + r0 + 2 * r]],
    [[x + half, y + r0], [x + half, y + r0 + 2 * r]],
  ];
  extra.forEach(([, right], i) => {
    const top = y + r0 + (3 + i) * r;
    lines.push([[x, top], [x + w, top]]);
    if (right !== null) lines.push([[x + half, top], [x + half, top + r]]);
  });
  const cellBase = (row: number): number => y + r0 + row * r + r / 2 + SHEET.cellTextHeight * 0.35;
  const ct = SHEET.cellTextHeight;
  const texts: SheetText[] = [
    {
      x: x + pad,
      y: y + r0 / 2 + SHEET.titleTextHeight * 0.35,
      text: fitText(f.title || "Untitled", w - 2 * pad, SHEET.titleTextHeight),
      height: SHEET.titleTextHeight,
      anchor: "start",
    },
    { x: x + pad, y: cellBase(0), text: fitText(`Scale ${f.scale}`, half - 2 * pad, ct), height: ct, anchor: "start" },
    { x: x + half + pad, y: cellBase(0), text: fitText(`Unit ${f.unit}`, half - 2 * pad, ct), height: ct, anchor: "start" },
    {
      x: x + pad,
      y: cellBase(1),
      text: f.projection === "first" ? "First-angle projection" : "Third-angle projection",
      height: ct,
      anchor: "start",
    },
    ...(f.date
      ? [{ x: x + half + pad, y: cellBase(1), text: fitText(`Date ${f.date}`, half - 2 * pad, ct), height: ct, anchor: "start" as const }]
      : []),
    { x: x + pad, y: cellBase(2), text: fitText(`Views ${f.views}`, w - 2 * pad, ct), height: ct, anchor: "start" },
  ];
  extra.forEach(([left, right], i) => {
    const row = 3 + i;
    const leftWidth = right === null ? w - 2 * pad : half - 2 * pad;
    if (left) texts.push({ x: x + pad, y: cellBase(row), text: fitText(left, leftWidth, ct), height: ct, anchor: "start" });
    if (right) texts.push({ x: x + half + pad, y: cellBase(row), text: fitText(right, half - 2 * pad, ct), height: ct, anchor: "start" });
  });
  return { lines, texts };
}
