/**
 * Pure DXF writer for silhouette export — vscode/OCCT/THREE-free (mirror of
 * `svgSilhouette.ts`'s serialize, but producing AutoCAD DXF instead of SVG).
 *
 * Reuses `svgSilhouette.ts`'s `viewBasis` + projection so an SVG and a DXF of
 * the same view are geometrically consistent. 1 DXF drawing unit = 1 model
 * unit, Y-up native (the projection already negates Y for SVG; DXF keeps the
 * negated value — see `project` below).
 *
 * Chained collinear-adjacent segments are grouped into `LWPOLYLINE` entities
 * (with `42` bulge where a circular arc was detected) plus unmatched
 * singletons as `LINE`s — the "Both: LINE + LWPOLYLINE" representation the
 * plan finalized, so the outline is both easy to view (a polyline is one
 * selectable outline) and easy to edit (each `LINE` is an independent
 * segment).
 *
 * Circular runs are fitted by `dxfArcFit.ts`: a tessellated arc becomes one
 * bulged LWPOLYLINE segment and a closed loop that is one circle becomes a
 * `CIRCLE` (tolerance: `DxfOptions.arcTolerance`, default 0.5 % of the fitted
 * radius, `0` to disable). Straight runs are never turned into arcs.
 */

import { fitArcsInChains, countArcs } from "./dxfArcFit";
import { segmentsToPolylines, viewBasis, dimensionDrawings, type Vec3, type ViewSpec, type DimensionSource, type DimensionDrawing } from "./svgSilhouette";
import { SECTION_LABEL_HEIGHT } from "./drawingSection";
import type { SheetLayout } from "./drawingSheet";

export interface DxfOptions {
  /** Optional DXF header title (written as a comment, not a formal header var). */
  title?: string;
  /**
   * Precomputed 2D dimension glyphs (from `svgSilhouette.ts`'s
   * {@link dimensionDrawings}) baked into the ENTITIES section — `LINE`s for
   * glyph/extension lines, closed 3-vertex `LWPOLYLINE`s for arrowheads, and
   * centered `TEXT` for value labels, all on the `DIMENSIONS` layer so a CAD
   * user can toggle them independently of the outline.
   */
  dimensions?: { drawings: DimensionDrawing[]; textHeight: number };
  /**
   * Pinned annotations to render as dimension glyphs (see
   * {@link dimensionDrawings}). Computed against this export's own view basis;
   * `dimensionScaleHint` sizes the glyphs (model bbox diagonal, drawing units).
   */
  annotations?: ReadonlyArray<DimensionSource>;
  dimensionScaleHint?: number;
  /**
   * Circular-arc fitting of tessellated runs: an absolute tolerance in drawing
   * units, `0` to disable (write every run as straight segments), or omitted
   * for the default of 0.5 % of each fitted radius. See `dxfArcFit.ts`.
   */
  arcTolerance?: number;
}

/** The annotation subset the export path consumes. */
export type { DimensionSource };

export interface DxfResult {
  dxf: string;
  /** Total count of LINE + LWPOLYLINE segment contributions (not entity count). */
  segmentCount: number;
  /** Polyline chains formed (LWPOLYLINE count). */
  chainCount: number;
  /** Singleton LINE count. */
  lineCount: number;
  /** Annotations whose dimension glyphs were rendered (absent when none were supplied). */
  dimensionCount?: number;
  /** Bulged arc segments written inside LWPOLYLINEs (absent when none). */
  arcCount?: number;
  /** Closed runs written as one CIRCLE (absent when none). */
  circleCount?: number;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** DXF's reserved layer names in this writer's output. A user layer whose
 * name collides with one of these is written with a prefix (roadmap
 * "Layers, distinct from Parts") — silently merging it into `0` or `HIDDEN`
 * would misattribute the geometry. */
const RESERVED_DXF_LAYERS = new Set(["0", "HIDDEN", "DIMENSIONS", "BORDER", "TITLE", "SECTION", "CENTER", "BALLOON", "BREAK", "TRAIL", "SYMBOL"]);

/**
 * Sanitizes a user layer name for DXF: characters DXF forbids in symbol names
 * become `_`, and a collision with a reserved layer name gains a prefix.
 */
export function dxfLayerName(name: string): string {
  const clean = name.replace(/[<>/\\":;?*|=,`]/g, "_").trim() || "LAYER";
  return RESERVED_DXF_LAYERS.has(clean.toUpperCase()) ? `LAYER_${clean}` : clean;
}

/**
 * Nearest AutoCAD Colour Index (1–9) for a CSS hex colour — the `LAYER`
 * table's group-62 value. Only the nine primary/secondary/grey ACI colours
 * are targeted (nearest by RGB distance); anything unparseable reads as white
 * (7), the CAD default, rather than failing the export.
 */
export function aciColorForCss(hex: string): number {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return 7;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  const table: Array<[number, [number, number, number]]> = [
    [1, [255, 0, 0]],
    [2, [255, 255, 0]],
    [3, [0, 255, 0]],
    [4, [0, 255, 255]],
    [5, [0, 0, 255]],
    [6, [255, 0, 255]],
    [7, [255, 255, 255]],
    [8, [128, 128, 128]],
    [9, [192, 192, 192]],
  ];
  let best = 7;
  let bestDist = Infinity;
  for (const [aci, [tr, tg, tb]] of table) {
    const d = (r - tr) * (r - tr) + (g - tg) * (g - tg) + (b - tb) * (b - tb);
    if (d < bestDist) {
      bestDist = d;
      best = aci;
    }
  }
  return best;
}

function project(point: Vec3, basis: ReturnType<typeof viewBasis>): [number, number] {
  // Same projection as svgSilhouette.ts: SVG Y grows downward, so screen-up is
  // negated — DXF Y is Y-up, but we keep the negated value so a DXF viewed in
  // a Y-up CAD tool matches the SVG viewed in a Y-down browser (the import
  // side's Y-negation history would otherwise require a second flip).
  return [dot(point, basis.right), -dot(point, basis.up)];
}

function fmt(n: number): string {
  // DXF coordinates are decimal; enough significant digits without bloating.
  // Use 6 significant digits logic similar to svgSilhouette's decimalsFor,
  // but simplified here since DXF has no viewBox precision coupling.
  if (!Number.isFinite(n)) return "0";
  return String(Number(n.toFixed(6))).replace(/\.0+$/, "").replace(/\.$/, "") || "0";
}


function serializeDxf(
  chains: Array<{ points: Array<[number, number]>; closed: boolean; bulges?: number[] }>,
  singleLines: Array<[[number, number], [number, number]]>,
  options: DxfOptions,
  dims?: { drawings: DimensionDrawing[]; textHeight: number },
  hidden?: {
    chains: Array<{ points: Array<[number, number]>; closed: boolean }>;
    singleLines: Array<[[number, number], [number, number]]>;
  },
  layerGroups?: Array<{ name: string; color: string; chains: Chain[]; singleLines: Seg[]; hiddenChains?: Chain[]; hiddenLines?: Seg[] }>
): { dxf: string; dimensionCount?: number } {
  const w = new DxfEntityWriter();
  w.header(options.title);
  if (layerGroups && layerGroups.length > 0) {
    // One DXF layer per included user layer (roadmap "Layers, distinct from
    // Parts"): each group's geometry lands on its own sanitized layer name,
    // occluded runs stay on HIDDEN and dimensions on DIMENSIONS as before.
    w.layerTable(layerGroups.map((g) => ({ name: dxfLayerName(g.name), color: g.color })));
  }
  w.beginEntities();
  if (layerGroups && layerGroups.length > 0) {
    for (const g of layerGroups) {
      const layer = dxfLayerName(g.name);
      w.chains(layer, g.chains);
      w.lines(layer, g.singleLines);
      w.chains("HIDDEN", g.hiddenChains ?? []);
      w.lines("HIDDEN", g.hiddenLines ?? []);
    }
  } else {
    w.chains("0", chains);
    w.lines("0", singleLines);
    // Occluded geometry on its own layer.
    //
    // A LAYER, not a dashed linetype: this writer has no LTYPE machinery (the
    // TABLES section it now emits names layers only), so a genuine DASHED
    // linetype would mean adding that. A separate layer is the honest cheap
    // form — a CAD user toggles or restyles it — and it is the same mechanism
    // the DIMENSIONS glyphs already use.
    w.chains("HIDDEN", hidden?.chains ?? []);
    w.lines("HIDDEN", hidden?.singleLines ?? []);
  }
  // Dimension glyphs — a separate layer so a CAD user can toggle them
  // independently of the outline geometry.
  let dimensionCount: number | undefined;
  if (dims && dims.drawings.length > 0) {
    dimensionCount = dims.drawings.length;
    w.dimensions(dims);
  }
  return { dxf: w.finish(), ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
}

type Chain = { points: Array<[number, number]>; closed: boolean; bulges?: number[]; circle?: { cx: number; cy: number; r: number } };
type Seg = [[number, number], [number, number]];

/**
 * Line-oriented DXF emission shared by every entry point in this file.
 *
 * **Y is negated on the way out, and that is a correctness fix.** Everything
 * upstream works in the SVG's Y-down screen frame (`project()` negates screen
 * up). DXF is Y-UP, so writing those values verbatim drew every drawing
 * vertically MIRRORED in a CAD viewer: world-top maps to the most negative y,
 * which a Y-up viewer puts at the bottom. (An earlier comment here called the
 * verbatim write a deliberate match with the SVG; the arithmetic does not
 * support that.) Mirroring also flips an arc's sweep, so bulges are negated
 * too.
 */
class DxfEntityWriter {
  private readonly out: string[] = [];

  constructor(private readonly fitted?: FittedSegments) {}

  private push(code: number, value: string): void {
    this.out.push(String(code), value);
  }

  private xy(x: number, y: number, codeX = 10, codeY = 20): void {
    this.push(codeX, fmt(x));
    this.push(codeY, fmt(-y));
  }

  header(title?: string, extents?: { width: number; height: number }): void {
    this.push(0, "SECTION");
    this.push(2, "HEADER");
    this.push(9, "$ACADVER");
    this.push(1, "AC1015");
    if (title) {
      this.push(9, "$COMMENTS");
      this.push(1, title);
    }
    if (extents) {
      // Sheet extents in the written (Y-up) frame: y runs from -height to 0.
      this.push(9, "$EXTMIN");
      this.push(10, "0");
      this.push(20, fmt(-extents.height));
      this.push(30, "0");
      this.push(9, "$EXTMAX");
      this.push(10, fmt(extents.width));
      this.push(20, "0");
      this.push(30, "0");
    }
    this.push(0, "ENDSEC");
  }

  /** Opens the ENTITIES section — called after `header()` and any `layerTable()`. */
  beginEntities(): void {
    this.push(0, "SECTION");
    this.push(2, "ENTITIES");
  }

  /**
   * A TABLES section naming every layer the ENTITIES section below references
   * (roadmap "Layers, distinct from Parts") — the writer's own comment above
   * notes it writes no TABLES section, which is what made a genuine dashed
   * linetype unavailable; a LAYER table needs no linetype machinery, only
   * names + colours, so it is the honest cheap form here too.
   */
  layerTable(layers: ReadonlyArray<{ name: string; color: string }>): void {
    this.push(0, "SECTION");
    this.push(2, "TABLES");
    this.push(0, "TABLE");
    this.push(2, "LAYER");
    this.push(70, String(layers.length));
    for (const layer of layers) {
      this.push(0, "LAYER");
      this.push(2, layer.name);
      this.push(70, "0");
      this.push(62, String(aciColorForCss(layer.color)));
      this.push(6, "Continuous");
    }
    this.push(0, "ENDTAB");
    this.push(0, "ENDSEC");
  }

  chains(layer: string, chains: ReadonlyArray<Chain>): void {
    for (const ch of chains) {
      if (ch.circle) {
        this.push(0, "CIRCLE");
        this.push(8, layer);
        this.xy(ch.circle.cx, ch.circle.cy);
        this.push(30, "0");
        this.push(40, fmt(ch.circle.r));
        continue;
      }
      if (ch.points.length < 2) continue;
      this.push(0, "LWPOLYLINE");
      this.push(8, layer);
      this.push(90, String(ch.points.length));
      this.push(70, ch.closed ? "1" : "0");
      for (let i = 0; i < ch.points.length; i++) {
        this.xy(ch.points[i][0], ch.points[i][1]);
        // Bulge for the segment starting at this vertex; zero is the default.
        const bulge = ch.bulges?.[i] ?? 0;
        if (bulge !== 0) this.push(42, fmt(-bulge));
      }
    }
  }

  lines(layer: string, segments: ReadonlyArray<Seg>): void {
    for (const [a, b] of segments) {
      this.push(0, "LINE");
      this.push(8, layer);
      this.xy(a[0], a[1]);
      this.push(30, "0");
      this.xy(b[0], b[1], 11, 21);
      this.push(31, "0");
    }
  }

  /** Chains segments (LWPOLYLINE) and keeps unmatched singletons as LINEs. */
  segments(layer: string, segments: ReadonlyArray<Seg>): { chainCount: number; lineCount: number } {
    const { polyChains, singleLines } = this.fitted?.get(segments) ?? splitChains(segments);
    this.chains(layer, polyChains);
    this.lines(layer, singleLines);
    return { chainCount: polyChains.length, lineCount: singleLines.length };
  }

  text(layer: string, x: number, y: number, height: number, text: string, anchor: "start" | "middle"): void {
    this.push(0, "TEXT");
    this.push(8, layer);
    this.xy(x, y); // insertion point (ignored when justified)
    this.push(30, "0");
    this.push(40, fmt(height));
    this.push(1, text);
    if (anchor === "middle") {
      this.push(72, "1"); // horizontal: center
      this.push(73, "0"); // vertical: on the baseline, as in SVG
      this.xy(x, y, 11, 21); // alignment point (used because 72/73 are set)
      this.push(31, "0");
    }
  }

  dimensions(dims: { drawings: DimensionDrawing[]; textHeight: number }): void {
    for (const drawing of dims.drawings) {
      this.lines("DIMENSIONS", drawing.lines);
      this.chains(
        "DIMENSIONS",
        drawing.triangles.map((t) => ({ points: [t[0], t[1], t[2]], closed: true }))
      );
      for (const l of drawing.labels) this.text("DIMENSIONS", l.x, l.y, dims.textHeight, l.text, "middle");
    }
  }

  finish(): string {
    this.push(0, "ENDSEC");
    this.push(0, "EOF");
    return this.out.join("\n") + "\n";
  }
}

/**
 * Serializes a sheet-metal flat pattern (roadmap "Sheet-metal flat pattern
 * of an imported part") as DXF: the developed outline as one closed
 * LWPOLYLINE on layer `CUT`, each bend's two tangent lines on layer `BEND`.
 * Coordinates are sheet millimetres in this writer's Y-down input frame
 * (written negated, matching `header`'s extents); the pattern is correct
 * up to that Y mirror, which a flat pattern does not care about.
 * `bendLines` are [x1, y1, x2, y2] segments in the same frame.
 */
export function flatPatternDxf(
  outline: ReadonlyArray<readonly [number, number]>,
  bendLines: ReadonlyArray<readonly [number, number, number, number]>,
  options: { width: number; height: number; title?: string } = { width: 0, height: 0 }
): string {
  const w = new DxfEntityWriter();
  w.header(options.title, { width: options.width, height: options.height });
  w.layerTable([
    { name: "CUT", color: "#ffffff" },
    { name: "BEND", color: "#ff0000" },
  ]);
  w.beginEntities();
  if (outline.length >= 3) w.chains("CUT", [{ points: outline.map(([x, y]) => [x, y] as [number, number]), closed: true }]);
  if (bendLines.length > 0) {
    w.lines("BEND", bendLines.map(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]] as [[number, number], [number, number]]));
  }
  return w.finish();
}

/**
 * The one chain-then-split step every entry point shares: exact-endpoint
 * chaining, singletons to LINE, everything else to LWPOLYLINE with circular
 * runs fitted to bulges / CIRCLE (`arcTolerance === 0` skips the fit).
 */
export interface SplitChains {
  polyChains: Chain[];
  singleLines: Seg[];
}

/** `splitChains` results computed ahead, by segment list. */
export type FittedSegments = ReadonlyMap<ReadonlyArray<Seg>, SplitChains>;

/** Chains one segment list and fits its arcs; `arcTolerance` 0 leaves the arcs to `sheetArcFit.ts`. */
export function splitChains(segments: ReadonlyArray<Seg>, arcTolerance?: number): SplitChains {
  const polyChains: Chain[] = [];
  const singleLines: Seg[] = [];
  for (const ch of segmentsToPolylines(segments as Seg[])) {
    if (!ch.closed && ch.points.length === 2) singleLines.push([ch.points[0], ch.points[1]]);
    else polyChains.push(ch);
  }
  return { polyChains: arcTolerance === 0 ? polyChains : fitArcsInChains(polyChains, arcTolerance), singleLines };
}

function arcFacts(...groups: ReadonlyArray<Chain>[]): { arcCount?: number; circleCount?: number } {
  const all = groups.flat();
  const { arcCount, circleCount } = countArcs(all);
  return { ...(arcCount > 0 ? { arcCount } : {}), ...(circleCount > 0 ? { circleCount } : {}) };
}

/**
 * Serializes a laid-out drawing sheet (`drawingSheet.ts`'s `layoutSheet`) as
 * DXF in sheet millimetres. Layers: `0` visible, `HIDDEN`, `DIMENSIONS`,
 * `BORDER` (frame), `TITLE` (title block + view labels) — or, when a view
 * carries `layerGroups` (roadmap "Layers, distinct from Parts"), one layer
 * per included user layer (TABLES section included) with hidden runs still on
 * `HIDDEN`.
 *
 * Views are chained PER VIEW and per visibility: `segmentsToPolylines` joins by
 * exact endpoint, so one concatenated list could chain a run of one view into a
 * run of another that merely touches it.
 */
export function sheetDxf(layout: SheetLayout, options: { title?: string; fitted?: FittedSegments } = {}): { dxf: string; chainCount: number; lineCount: number } {
  const w = new DxfEntityWriter(options.fitted);
  w.header(options.title, { width: layout.width, height: layout.height });
  const grouped = layout.views.some((v) => v.layerGroups && v.layerGroups.length > 0);
  if (grouped) {
    const seen = new Map<string, string>();
    for (const view of layout.views) {
      for (const g of view.layerGroups ?? []) {
        const dxfName = dxfLayerName(g.name);
        if (!seen.has(dxfName)) seen.set(dxfName, g.color);
      }
    }
    w.layerTable([...seen.entries()].map(([name, color]) => ({ name, color })));
  }
  w.beginEntities();
  let chainCount = 0;
  let lineCount = 0;
  for (const view of layout.views) {
    if (view.layerGroups && view.layerGroups.length > 0) {
      // Per-layer emission (chained per group AND per visibility, for the
      // same exact-endpoint reason as above): each group's runs land on its
      // own DXF layer, occluded runs on HIDDEN as before.
      for (const g of view.layerGroups) {
        const layer = dxfLayerName(g.name);
        const vis = w.segments(layer, g.visible);
        const hid = w.segments("HIDDEN", g.hidden);
        chainCount += vis.chainCount + hid.chainCount;
        lineCount += vis.lineCount + hid.lineCount;
      }
    } else {
      const vis = w.segments("0", view.visible);
      const hid = w.segments("HIDDEN", view.hidden);
      chainCount += vis.chainCount + hid.chainCount;
      lineCount += vis.lineCount + hid.lineCount;
    }
    if (view.section) {
      const loops: Array<[[number, number], [number, number]]> = [];
      for (const loop of view.section.loops) {
        for (let i = 0; i < loop.length; i++) loops.push([loop[i], loop[(i + 1) % loop.length]]);
      }
      const cut = w.segments("SECTION", view.section.outline ?? loops);
      const hatch = w.segments("SECTION", view.section.hatch);
      chainCount += cut.chainCount + hatch.chainCount;
      lineCount += cut.lineCount + hatch.lineCount;
    }
    for (const mark of view.sectionMarks ?? []) {
      const line = w.segments("SECTION", mark.segments);
      const arrows = w.segments("SECTION", mark.arrows);
      chainCount += line.chainCount + arrows.chainCount;
      lineCount += line.lineCount + arrows.lineCount;
      w.text("SECTION", mark.labelAt[0], mark.labelAt[1], SECTION_LABEL_HEIGHT, mark.label, "middle");
    }
    if (view.breakLines) {
      const lines = w.segments("BREAK", view.breakLines);
      chainCount += lines.chainCount;
      lineCount += lines.lineCount;
    }
    if (view.trails) {
      const lines = w.segments("TRAIL", view.trails);
      chainCount += lines.chainCount;
      lineCount += lines.lineCount;
    }
    if (view.holeMarks) {
      const crosses = w.segments("CENTER", view.holeMarks.crosses);
      chainCount += crosses.chainCount;
      lineCount += crosses.lineCount;
      for (const c of view.holeMarks.callouts) {
        w.lines("CENTER", [c.leader]);
        // %%c is DXF's diameter code; "×" is outside the ASCII-safe TEXT set.
        w.text("CENTER", c.label.x, c.label.y, c.label.height, c.text.replace(/Ø/g, "%%c").replace(/×/g, "x").replace(/↧/g, "DEEP ").replace(/⌴/g, "CBORE").replace(/⌵/g, "CSK").replace(/°/g, " DEG"), "middle");
      }
    }
    if (view.holeDimensions) {
      w.lines("DIMENSIONS", view.holeDimensions.lines);
      lineCount += view.holeDimensions.lines.length;
      for (const t of view.holeDimensions.texts) w.text("DIMENSIONS", t.x, t.y, t.height, t.text, t.anchor);
    }
    if (view.symbols) {
      const lines = w.segments("SYMBOL", view.symbols.lines);
      chainCount += lines.chainCount;
      lineCount += lines.lineCount;
      w.chains("SYMBOL", view.symbols.triangles.map((points) => ({ points, closed: true })));
      for (const t of view.symbols.texts) w.text("SYMBOL", t.x, t.y, t.height, t.text, t.anchor);
    }
    if (view.balloons) {
      const balloons = w.segments("BALLOON", view.balloons.lines);
      chainCount += balloons.chainCount;
      lineCount += balloons.lineCount;
      for (const t of view.balloons.texts) w.text("BALLOON", t.x, t.y, t.height, t.text, t.anchor);
    }
    if (view.dimensions && view.dimensions.drawings.length > 0) w.dimensions(view.dimensions);
    w.text("TITLE", view.label.x, view.label.y, view.label.height, view.label.text, view.label.anchor);
  }
  w.segments("BORDER", layout.frame);
  w.lines("TITLE", layout.titleBlock.lines);
  for (const t of layout.titleBlock.texts) w.text("TITLE", t.x, t.y, t.height, t.text, t.anchor);
  return { dxf: w.finish(), chainCount, lineCount };
}

/** Computes the dimensions payload for a view, shared by both DXF entry points. */
function computeDimensions(
  annotations: ReadonlyArray<DimensionSource> | undefined,
  view: ViewSpec,
  scaleHint: number | undefined
): { drawings: DimensionDrawing[]; textHeight: number } | undefined {
  if (!annotations || annotations.length === 0) return undefined;
  return dimensionDrawings(annotations, view, scaleHint ?? 100);
}

/**
 * Renders already-3D polylines as a DXF drawing.
 */
export function polylinesDxf(polylines: Float32Array[], view: ViewSpec, options: DxfOptions = {}): DxfResult {
  const basis = viewBasis(view.direction, view.up);
  const dims = computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const segs: Array<[[number, number], [number, number]]> = [];
  for (const polyline of polylines) {
    const n = Math.floor(polyline.length / 3);
    let prev: [number, number] | null = null;
    for (let i = 0; i < n; i++) {
      const pt: Vec3 = [polyline[i * 3], polyline[i * 3 + 1], polyline[i * 3 + 2]];
      const proj: [number, number] = [dot(pt, basis.right), -dot(pt, basis.up)];
      if (!Number.isFinite(proj[0]) || !Number.isFinite(proj[1])) { prev = null; continue; }
      if (prev) segs.push([prev, proj]);
      prev = proj;
    }
  }
  if (segs.length === 0) {
    // Even with no outline geometry, dimensions alone still make a valid
    // drawing — a pinned annotation on an empty view is worth writing.
    const { dxf, dimensionCount } = serializeDxf([], [], options, dims);
    return { dxf, segmentCount: 0, chainCount: 0, lineCount: 0, ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
  }
  const { polyChains, singleLines } = splitChains(segs, options.arcTolerance);
  const { dxf, dimensionCount } = serializeDxf(polyChains, singleLines, options, dims);
  return { dxf, segmentCount: segs.length, chainCount: polyChains.length, lineCount: singleLines.length, ...arcFacts(polyChains), ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
}

/**
 * Renders a mesh silhouette (triangle silhouette edges) as DXF.
 */
/**
 * A technical drawing as DXF: visible geometry on layer `0`, occluded geometry
 * on layer `HIDDEN`.
 *
 * **Visible and hidden runs are chained SEPARATELY, and that is load-bearing.**
 * `segmentsToPolylines` joins segments by exact endpoint match, so handing it
 * one concatenated list would chain a visible run straight into the hidden run
 * it meets — producing a single polyline that is half a lie, on one layer.
 */
export function technicalDrawingDxf(
  visible: Array<[[number, number], [number, number]]>,
  hidden: Array<[[number, number], [number, number]]>,
  view: ViewSpec,
  options: DxfOptions = {}
): DxfResult & { hiddenSegmentCount: number } {
  const dims = computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const split = (segs: Array<[[number, number], [number, number]]>) => splitChains(segs, options.arcTolerance);
  const vis = split(visible);
  const hid = split(hidden);
  const { dxf, dimensionCount } = serializeDxf(vis.polyChains, vis.singleLines, options, dims, {
    chains: hid.polyChains,
    singleLines: hid.singleLines,
  });
  return {
    dxf,
    segmentCount: visible.length,
    hiddenSegmentCount: hidden.length,
    chainCount: vis.polyChains.length,
    lineCount: vis.singleLines.length,
    ...arcFacts(vis.polyChains, hid.polyChains),
    ...(dimensionCount !== undefined ? { dimensionCount } : {}),
  };
}

export function silhouetteDxf(
  positions: Float32Array,
  edges: Array<[number, number]>,
  view: ViewSpec,
  options: DxfOptions = {}
): DxfResult {
  const basis = viewBasis(view.direction, view.up);
  const dims = computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const segs: Array<[[number, number], [number, number]]> = [];
  for (const [a, b] of edges) {
    const pa: Vec3 = [positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]];
    const pb: Vec3 = [positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]];
    const projA: [number, number] = [dot(pa, basis.right), -dot(pa, basis.up)];
    const projB: [number, number] = [dot(pb, basis.right), -dot(pb, basis.up)];
    if (!Number.isFinite(projA[0]) || !Number.isFinite(projA[1]) || !Number.isFinite(projB[0]) || !Number.isFinite(projB[1])) continue;
    segs.push([projA, projB]);
  }
  if (segs.length === 0) {
    const { dxf, dimensionCount } = serializeDxf([], [], options, dims);
    return { dxf, segmentCount: 0, chainCount: 0, lineCount: 0, ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
  }
  const { polyChains, singleLines } = splitChains(segs, options.arcTolerance);
  const { dxf, dimensionCount } = serializeDxf(polyChains, singleLines, options, dims);
  return { dxf, segmentCount: segs.length, chainCount: polyChains.length, lineCount: singleLines.length, ...arcFacts(polyChains), ...(dimensionCount !== undefined ? { dimensionCount } : {}) };
}

/** Re-exported for backward compatibility — it moved to `svgSilhouette.ts` so
 * the SVG writer could chain hidden runs without an import cycle. */
export { segmentsToPolylines };

/**
 * A drawing with one DXF layer per included user layer (roadmap "Layers,
 * distinct from Parts"): each group's runs are chained separately (the same
 * exact-endpoint rule as everywhere else — visible and hidden separately, per
 * group) and land on their own sanitized layer name, with a TABLES section
 * naming each layer and its colour. Occluded runs stay on `HIDDEN`,
 * dimensions on `DIMENSIONS`, exactly as the flat writers do.
 */
export function layeredDxf(
  groups: Array<{
    name: string;
    color: string;
    segments: Array<[[number, number], [number, number]]>;
    hiddenSegments?: Array<[[number, number], [number, number]]>;
  }>,
  view: ViewSpec,
  options: DxfOptions = {}
): DxfResult {
  const dims = computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const layerGroups = groups.map((g) => {
    const { polyChains, singleLines } = splitChains(g.segments as Seg[], options.arcTolerance);
    const h = splitChains((g.hiddenSegments ?? []) as Seg[], options.arcTolerance);
    return { name: g.name, color: g.color, chains: polyChains, singleLines, hiddenChains: h.polyChains, hiddenLines: h.singleLines };
  });
  const { dxf, dimensionCount } = serializeDxf([], [], options, dims, undefined, layerGroups);
  return {
    dxf,
    segmentCount: groups.reduce((n, g) => n + g.segments.length, 0),
    chainCount: layerGroups.reduce((n, g) => n + g.chains.length, 0),
    lineCount: layerGroups.reduce((n, g) => n + g.singleLines.length, 0),
    ...arcFacts(...layerGroups.flatMap((g) => [g.chains, g.hiddenChains])),
    ...(dimensionCount !== undefined ? { dimensionCount } : {}),
  };
}
