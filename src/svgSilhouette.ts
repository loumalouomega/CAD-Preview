/**
 * Pure orthographic projection + SVG serialization — vscode/OCCT/THREE-free.
 *
 * This is the codebase's **first SVG writer**: `svgImport.ts` reads SVG paths
 * (the Import SVG feature) and `toolbarIcons.ts`/`opIcons.ts` embed markup
 * generated offline by the TikZ pipeline, but nothing until now produced SVG
 * at runtime. The output is deliberately minimal — one `<path>`, no `<style>`,
 * no script, no external references — so it embeds anywhere and matches this
 * codebase's asset-free posture.
 *
 * Scale: **1 SVG user unit = 1 model unit**, with the document's physical
 * `width`/`height` given in millimetres. A drawing exported from a native (mm)
 * model therefore prints 1:1 in any vector tool, which is worth having for a
 * CAD tool and costs nothing. Converting to another unit is a real coordinate
 * scale applied before projection (via `lengthUnits.ts`'s `unitScaleFactor`),
 * the same mechanism every other export in this codebase uses.
 */

import { Vec3Interner } from "./vec3Interner";
import { computeDistanceGlyph } from "./webview/dimensionGlyph";
import { annotatedLabelText, type AnnotatedTolerance } from "./toleranceBand";
import { resolveNamedView } from "./viewDirections";
// Type-only: `drawingSheet.ts` imports `drawingBounds` from this module as a
// VALUE, so a value import back would be a real cycle.
import { SECTION_LABEL_HEIGHT } from "./drawingSection";
import { leaderEnd, symbolGlyph, type DrawingSymbol } from "./drawingSymbols";
import type { PlacedView, SheetLayout, SheetText } from "./drawingSheet";

export type Vec3 = readonly [number, number, number];
type Pt2 = [number, number];

export interface ViewBasis {
  /** Screen right, unit length. */
  right: Vec3;
  /** Screen up, unit length. */
  up: Vec3;
  /** Normalized view direction (model → camera). */
  forward: Vec3;
}

export interface SvgOptions {
  /**
   * Occluded segments, rendered dashed beneath the visible ones — the output of
   * `hiddenLineRemoval.ts`. Already projected 2D, in the same Y-down space
   * `project()` produces, because the hidden-line engine has to project anyway
   * to do its depth test.
   */
  hiddenSegments?: Array<[[number, number], [number, number]]>;
  /**
   * Per-layer geometry (roadmap "Layers, distinct from Parts"): when present,
   * the drawing is emitted as one `<g id="layer-…">` group per entry INSTEAD
   * of the flat `segments`/`hiddenSegments` paths above (which must then be
   * empty). Each group holds that layer's own visible + dashed-hidden paths,
   * so a drawing restricted to some layers carries its layer structure with
   * it. `id` is the layer's `layer-N` id (already collision-free); dimensions
   * stay global, after the groups.
   */
  layerGroups?: Array<{ id: string; segments: Seg2[]; hiddenSegments?: Seg2[] }>;
  /** Stroke width in OUTPUT units (i.e. after any unit conversion). Defaults
   * to `max(width, height) / 500`, which keeps lines proportionate at any
   * model scale — a fixed default would vanish on a large model and swamp a
   * small one, and the same applies across converted units. */
  strokeWidth?: number;
  /** Blank margin around the drawing, as a fraction of its larger dimension. */
  marginFrac?: number;
  stroke?: string;
  /** Optional `<title>` — provenance for a reviewer opening the file cold. */
  title?: string;
  /**
   * Precomputed 2D dimension glyphs baked into the drawing below the outline
   * — thinner strokes for glyph lines, filled arrowhead triangles, and value
   * labels. Bounds include them, so a drawing is never clipped by its own
   * dimensions. Prefer passing {@link SvgOptions.annotations} and letting the
   * writer compute this; `dimensions` exists for callers that already hold a
   * computed payload.
   */
  dimensions?: { drawings: DimensionDrawing[]; textHeight: number };
  /**
   * Pinned annotations to render as dimension glyphs (see
   * {@link dimensionDrawings}), computed against this export's own view
   * basis. `dimensionScaleHint` sizes them (model bbox diagonal in drawing
   * units — pass the SAME scale the geometry was converted to).
   */
  annotations?: ReadonlyArray<DimensionSource>;
  dimensionScaleHint?: number;
}

export interface SvgResult {
  svg: string;
  segmentCount: number;
  /** Occluded segments drawn dashed (absent when none were supplied). */
  hiddenSegmentCount?: number;
  /** Annotations whose dimension glyphs were rendered (absent when none were supplied). */
  dimensionCount?: number;
}

const DEFAULT_MARGIN_FRAC = 0.02;
const DEFAULT_STROKE = "#000000";

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length === 0) return [0, 0, 1];
  return [v[0] / length, v[1] / length, v[2] / length];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Builds an orthonormal screen basis for a view direction.
 *
 * The `up` hint falls back to `[0, 0, 1]` when it is (anti-)parallel to the
 * view direction — the gimbal case a straight-down TOP view hits with the
 * default `[0, 1, 0]` up, the same hazard `renderService.ts`'s `DEFAULT_VIEWS`
 * already carries an explicit `up` for.
 */
export function viewBasis(direction: Vec3, up: Vec3 = [0, 1, 0]): ViewBasis {
  const forward = normalize(direction);
  let hint = up;
  if (Math.hypot(...cross(hint, forward)) < 1e-6) hint = [0, 0, 1];
  const right = normalize(cross(hint, forward));
  // `forward` and `right` are unit and perpendicular, so this is already unit.
  const screenUp = cross(forward, right);
  return { right, up: screenUp, forward };
}

/** Projects a world point onto the screen plane. SVG's Y axis grows DOWNWARD,
 * so screen-up is negated — the same flip `svgImport.ts` applies on the way
 * in, since every coordinate this codebase shows the user is Y-up. */
function project(point: Vec3, basis: ViewBasis): [number, number] {
  return [dot(point, basis.right), -dot(point, basis.up)];
}

/** Default coordinate precision, used before the drawing's extent is known
 * (and by the degenerate/empty paths, where it can't matter). */
const DEFAULT_DECIMALS = 4;

/**
 * Decimal places that keep roughly `SIGNIFICANT_DIGITS` significant figures
 * for a drawing of the given extent.
 *
 * A fixed decimal count is wrong at both ends: 4 decimals is generous for a
 * 100 mm part but leaves a 10 mm part exported in FEET (extent ≈ 0.034) with
 * barely two significant digits, visibly distorting the outline. Scaling the
 * precision to the drawing keeps small-unit exports accurate without bloating
 * the `d` attribute for large ones.
 */
const SIGNIFICANT_DIGITS = 6;
function decimalsFor(extent: number): number {
  if (!Number.isFinite(extent) || extent <= 0) return DEFAULT_DECIMALS;
  return Math.min(12, Math.max(0, SIGNIFICANT_DIGITS - Math.ceil(Math.log10(extent))));
}

/** Trims trailing zeros and normalizes `-0` to `0`. */
function fmt(n: number, decimals = DEFAULT_DECIMALS): string {
  return String(Number(n.toFixed(decimals)));
}

/** Stroke width needs SIGNIFICANT digits, not fixed decimals: it is derived
 * from the drawing's own extent, so on a small model — or the same model
 * converted to inches or feet — `toFixed(4)` rounds it down toward zero, and
 * a `stroke-width="0"` path renders as nothing at all. There is exactly one
 * of these per document, so the extra digits cost nothing. */
function fmtStrokeWidth(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "1";
  return String(Number(n.toPrecision(6)));
}

type Seg2 = [[number, number], [number, number]];

/**
 * Bounds of one projected drawing — visible and hidden geometry plus dimension
 * glyphs — or `null` when there is nothing finite to bound.
 *
 * Shared by the single-view writer below and `drawingSheet.ts`'s layout, so a
 * view is sized the same way whether it is a file of its own or one cell of a
 * sheet.
 */
export function drawingBounds(
  visible: ReadonlyArray<Seg2>,
  hidden: ReadonlyArray<Seg2>,
  drawings: ReadonlyArray<DimensionDrawing>
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  // Bounds must cover the dimension glyphs too, so a drawing is never clipped
  // by its own annotations. Label points contribute their anchor (the text
  // extends around it; the margin covers the overflow).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const [a, b] of visible) {
    grow(a[0], a[1]);
    grow(b[0], b[1]);
  }
  // Hidden lines are geometry too — a drawing whose bounds ignored them would
  // clip them at the margin.
  for (const [a, b] of hidden) {
    grow(a[0], a[1]);
    grow(b[0], b[1]);
  }
  for (const drawing of drawings) {
    for (const [a, b] of drawing.lines) {
      grow(a[0], a[1]);
      grow(b[0], b[1]);
    }
    for (const t of drawing.triangles) {
      for (const p of t) grow(p[0], p[1]);
    }
    for (const l of drawing.labels) grow(l.x, l.y);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

function serialize(segments: Array<[[number, number], [number, number]]>, options: SvgOptions): SvgResult {
  const marginFrac = options.marginFrac ?? DEFAULT_MARGIN_FRAC;
  const stroke = options.stroke ?? DEFAULT_STROKE;
  const titleTag = options.title ? `<title>${escapeXml(options.title)}</title>` : "";
  const dims = options.dimensions;
  const drawings = dims?.drawings ?? [];
  const hiddenSegments = options.hiddenSegments ?? [];
  const layerGroups = options.layerGroups;

  const bounds = layerGroups && layerGroups.length > 0
    ? drawingBounds(
        layerGroups.flatMap((g) => g.segments),
        layerGroups.flatMap((g) => g.hiddenSegments ?? []),
        drawings
      )
    : drawingBounds(segments, hiddenSegments, drawings);

  // A model that projects to a single point, or produces no segments at all,
  // must still yield a VALID document — never a viewBox full of NaN/Infinity.
  if (!bounds) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1mm" height="1mm" viewBox="0 0 1 1">${titleTag}</svg>\n`,
      segmentCount: 0,
    };
  }
  const { minX, minY, maxX, maxY } = bounds;

  let width = maxX - minX;
  let height = maxY - minY;
  if (!(width > 0) && !(height > 0)) {
    // Degenerate (everything projects to one point) — give it a unit box so
    // the document is still well-formed and openable.
    width = 1;
    height = 1;
  }
  const pad = marginFrac * Math.max(width, height);
  const boxWidth = width + 2 * pad;
  const boxHeight = height + 2 * pad;
  const strokeWidth = options.strokeWidth ?? Math.max(boxWidth, boxHeight) / 500;
  const decimals = decimalsFor(Math.max(boxWidth, boxHeight));

  const style: LayerStyle = { decimals, strokeWidth, stroke };
  let body = "";
  let counted = segments.length;
  let countedHidden: number | undefined = options.hiddenSegments !== undefined ? hiddenSegments.length : undefined;
  if (layerGroups && layerGroups.length > 0) {
    // One `<g>` per layer instead of the flat paths: each group holds that
    // layer's own visible + dashed-hidden paths. Dimensions stay global,
    // after the groups (they are not layer-attributed).
    counted = 0;
    countedHidden = layerGroups.some((g) => g.hiddenSegments !== undefined) ? 0 : undefined;
    for (const g of layerGroups) {
      const parts = drawingLayers(g.segments, g.hiddenSegments ?? [], undefined, style);
      body += `<g id="${drawingLayerGroupId(g.id)}">${parts.hidden}${parts.visible}</g>`;
      counted += g.segments.length;
      if (countedHidden !== undefined) countedHidden += g.hiddenSegments?.length ?? 0;
    }
  } else {
    const flat = drawingLayers(segments, hiddenSegments, dims, style);
    body = flat.hidden + flat.visible;
  }
  const dimParts = drawingLayers([], [], dims, style);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(boxWidth, decimals)}mm" height="${fmt(boxHeight, decimals)}mm" ` +
    `viewBox="${fmt(minX - pad, decimals)} ${fmt(minY - pad, decimals)} ${fmt(boxWidth, decimals)} ${fmt(boxHeight, decimals)}">` +
    titleTag +
    body +
    dimParts.dimensions +
    `</svg>\n`;

  return {
    svg,
    segmentCount: counted,
    ...(countedHidden !== undefined ? { hiddenSegmentCount: countedHidden } : {}),
    ...(dimParts.dimensionCount !== undefined ? { dimensionCount: dimParts.dimensionCount } : {}),
  };
}

/** Sanitizes a layer id for an SVG group id (`layer-N` is already safe; this
 * keeps a hand-built caller from emitting a broken document). */
export function drawingLayerGroupId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "_") || "layer";
}

interface LayerStyle {
  decimals: number;
  /** Visible-edge stroke width; also the unit the dash pattern derives from. */
  strokeWidth: number;
  stroke: string;
  /** Defaults to `strokeWidth`. */
  hiddenStrokeWidth?: number;
  /** Defaults to `strokeWidth * 0.6`. */
  glyphStrokeWidth?: number;
}

/**
 * The three drawing layers of one view as SVG markup: dashed hidden edges,
 * the solid visible path, and dimension glyphs + labels. Shared by the
 * single-view writer and {@link sheetSvg}.
 */
function drawingLayers(
  segments: ReadonlyArray<Seg2>,
  hiddenSegments: ReadonlyArray<Seg2>,
  dims: { drawings: DimensionDrawing[]; textHeight: number } | undefined,
  style: LayerStyle
): { hidden: string; visible: string; dimensions: string; dimensionCount?: number } {
  const { decimals, strokeWidth, stroke } = style;
  const drawings = dims?.drawings ?? [];

  const d = segments
    .map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`)
    .join(" ");

  // Occluded edges, dashed, drawn FIRST so the solid outline wins wherever the
  // two coincide.
  //
  // The dash pattern is derived from `strokeWidth`, never hardcoded: `serialize`
  // works in MODEL units, so a literal `stroke-dasharray="4 2"` renders solid on
  // a 0.03-unit-wide drawing (a 10 mm part exported in feet) and as a single
  // dash on a 10000-unit one. Formatted with `fmtStrokeWidth`'s significant-digit
  // path for exactly the reason that function documents.
  let hiddenContent = "";
  if (hiddenSegments.length > 0) {
    // CHAINED into polylines first, and that is a correctness fix rather than a
    // size optimization. An SVG subpath restarts the dash pattern at zero, so a
    // segment shorter than one dash renders fully "on" — and a tessellated
    // hidden curve (a hole rim is dozens of short segments) then draws SOLID,
    // indistinguishable from a visible edge. Caught by looking at the output,
    // not by any assertion: every count was correct while the drawing lied.
    const hiddenD = segmentsToPolylines([...hiddenSegments])
      .map((chain) => {
        const pts = chain.closed ? [...chain.points, chain.points[0]] : chain.points;
        return pts
          .map((p, i) => `${i === 0 ? "M" : "L"} ${fmt(p[0], decimals)} ${fmt(p[1], decimals)}`)
          .join(" ");
      })
      .join(" ");
    const dash = `${fmtStrokeWidth(strokeWidth * 12)} ${fmtStrokeWidth(strokeWidth * 6)}`;
    hiddenContent =
      `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(style.hiddenStrokeWidth ?? strokeWidth)}" ` +
      `stroke-linecap="butt" stroke-dasharray="${dash}" d="${hiddenD}"/>`;
  }

  // Dimension glyphs render BELOW (after) the outline path: thinner strokes
  // for glyph lines so they read as annotation rather than geometry, filled
  // arrowhead triangles, then value labels.
  let dimContent = "";
  let dimensionCount: number | undefined;
  if (dims && drawings.length > 0) {
    dimensionCount = drawings.length;
    const glyphWidth = style.glyphStrokeWidth ?? strokeWidth * 0.6;
    const lineD = drawings
      .flatMap((dr) => dr.lines)
      .map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`)
      .join(" ");
    if (lineD) {
      dimContent += `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(glyphWidth)}" stroke-linecap="round" d="${lineD}"/>`;
    }
    const triD = drawings
      .flatMap((dr) => dr.triangles)
      .map((t) => `M ${fmt(t[0][0], decimals)} ${fmt(t[0][1], decimals)} L ${fmt(t[1][0], decimals)} ${fmt(t[1][1], decimals)} L ${fmt(t[2][0], decimals)} ${fmt(t[2][1], decimals)} Z`)
      .join(" ");
    if (triD) {
      dimContent += `<path fill="${stroke}" stroke="none" d="${triD}"/>`;
    }
    const fontSize = fmtStrokeWidth(dims.textHeight);
    for (const l of drawings.flatMap((dr) => dr.labels)) {
      dimContent += `<text x="${fmt(l.x, decimals)}" y="${fmt(l.y, decimals)}" font-family="sans-serif" font-size="${fontSize}" fill="${stroke}" text-anchor="middle">${escapeXml(l.text)}</text>`;
    }
  }

  return {
    hidden: hiddenContent,
    visible: `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`,
    dimensions: dimContent,
    ...(dimensionCount !== undefined ? { dimensionCount } : {}),
  };
}

/** Sheet stroke widths, in real print millimetres (ISO 128 line series). */
const SHEET_STROKE = {
  visible: 0.35,
  hidden: 0.25,
  glyph: 0.18,
  frame: 0.7,
  titleBlock: 0.35,
  sectionCut: 0.5,
  sectionHatch: 0.18,
  centre: 0.18,
} as const;

/** An element id made safe from a view name (`iso-ftr` stays `iso-ftr`). */
function viewId(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/**
 * Serializes a laid-out drawing sheet (see `drawingSheet.ts`'s `layoutSheet`)
 * as one SVG in sheet millimetres: the frame, one `<g id="view-…">` per view
 * with its label, and the title block.
 */
export function sheetSvg(layout: SheetLayout, options: { stroke?: string; title?: string } = {}): string {
  const stroke = options.stroke ?? DEFAULT_STROKE;
  const decimals = decimalsFor(Math.max(layout.width, layout.height));
  const seg = (list: ReadonlyArray<Seg2>): string =>
    list.map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`).join(" ");
  const text = (t: SheetText): string =>
    `<text x="${fmt(t.x, decimals)}" y="${fmt(t.y, decimals)}" font-family="sans-serif" font-size="${fmtStrokeWidth(t.height)}" fill="${stroke}" text-anchor="${t.anchor}">${escapeXml(t.text)}</text>`;
  const sectionSvg = (view: PlacedView): string => {
    const parts: string[] = [];
    if (view.section) {
      const id = `section-${viewId(view.name)}-${viewId(view.section.id)}`;
      const loopD = view.section.loops
        .filter((loop) => loop.length >= 2)
        .map((loop) => `${loop.map((p, i) => `${i === 0 ? "M" : "L"} ${fmt(p[0], decimals)} ${fmt(p[1], decimals)}`).join(" ")} Z`)
        .join(" ");
      const hatchD = view.section.hatch
        .map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`)
        .join(" ");
      const clip = `${id}-clip`;
      const cutD = view.section.outline ? seg(view.section.outline) : loopD;
      parts.push(
        `<g class="SECTION" id="${id}" data-section="${escapeXml(view.section.label)}">` +
          (loopD ? `<clipPath id="${clip}"><path fill-rule="evenodd" d="${loopD}"/></clipPath>` : "") +
          (hatchD
            ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.sectionHatch)}" stroke-linecap="butt"${loopD ? ` clip-path="url(#${clip})"` : ""} d="${hatchD}"/>`
            : "") +
          (cutD ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.sectionCut)}" stroke-linejoin="round" d="${cutD}"/>` : "") +
          `</g>`
      );
    }
    for (const mark of view.sectionMarks ?? []) {
      const id = `section-mark-${viewId(view.name)}`;
      const lineD = mark.segments
        .map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`)
        .join(" ");
      const arrowD = mark.arrows
        .map(([a, b]) => `M ${fmt(a[0], decimals)} ${fmt(a[1], decimals)} L ${fmt(b[0], decimals)} ${fmt(b[1], decimals)}`)
        .join(" ");
      parts.push(
        `<g class="SECTION-MARK" id="${id}">` +
          (lineD ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.sectionCut)}" d="${lineD}"/>` : "") +
          (arrowD ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.sectionCut)}" d="${arrowD}"/>` : "") +
          `<text x="${fmt(mark.labelAt[0], decimals)}" y="${fmt(mark.labelAt[1], decimals)}" font-family="sans-serif" font-size="${fmtStrokeWidth(SECTION_LABEL_HEIGHT)}" fill="${stroke}" text-anchor="middle">${escapeXml(mark.label)}</text>` +
          `</g>`
      );
    }
    if (view.breakLines) {
      parts.push(`<path class="BREAK" id="break-${viewId(view.name)}" fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${seg(view.breakLines)}"/>`);
    }
    if (view.trails) {
      parts.push(`<path class="TRAIL" id="trail-${viewId(view.name)}" fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" stroke-dasharray="6 1 1 1" d="${seg(view.trails)}"/>`);
    }
    if (view.holeMarks) {
      const crossD = seg(view.holeMarks.crosses);
      const leaderD = seg(view.holeMarks.callouts.map((c) => c.leader));
      parts.push(
        `<g class="CENTER" id="center-${viewId(view.name)}" data-holes="${view.holeMarks.holeCount}">` +
          (crossD ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${crossD}"/>` : "") +
          (leaderD ? `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${leaderD}"/>` : "") +
          view.holeMarks.callouts.map((c) => text(c.label)).join("") +
          `</g>`
      );
    }
    if (view.holeDimensions) {
      parts.push(
        `<g class="DIMENSIONS" id="hole-dimensions-${viewId(view.name)}">` +
          `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${seg(view.holeDimensions.lines)}"/>` +
          view.holeDimensions.texts.map(text).join("") +
          `</g>`
      );
    }
    if (view.symbols) {
      const filled = view.symbols.triangles.map((t) => `M ${t.map((p) => `${fmt(p[0], decimals)} ${fmt(p[1], decimals)}`).join(" L ")} Z`).join(" ");
      parts.push(
        `<g class="SYMBOL" id="symbols-${viewId(view.name)}" data-symbols="${view.symbols.count}">` +
          `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${seg(view.symbols.lines)}"/>` +
          `<path fill="${stroke}" stroke="none" d="${filled}"/>` +
          view.symbols.texts.map(text).join("") +
          `</g>`
      );
    }
    if (view.balloons) {
      parts.push(
        `<g class="BALLOON" id="balloons-${viewId(view.name)}" data-balloons="${view.balloons.count}">` +
          `<path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.centre)}" d="${seg(view.balloons.lines)}"/>` +
          view.balloons.texts.map(text).join("") +
          `</g>`
      );
    }
    return parts.join("");
  };

  let body = "";
  for (const view of layout.views) {
    const style: LayerStyle = {
      decimals,
      strokeWidth: SHEET_STROKE.visible,
      hiddenStrokeWidth: SHEET_STROKE.hidden,
      glyphStrokeWidth: SHEET_STROKE.glyph,
      stroke,
    };
    let content: string;
    if (view.layerGroups && view.layerGroups.length > 0) {
      // One `<g>` per layer inside the view group (roadmap "Layers, distinct
      // from Parts") — the same grouping the single-view writer emits.
      content = view.layerGroups
        .map((g) => {
          const parts = drawingLayers(g.visible, g.hidden, undefined, style);
          return `<g id="${drawingLayerGroupId(g.id)}">${parts.hidden}${parts.visible}</g>`;
        })
        .join("");
      const dims = drawingLayers([], [], view.dimensions, style);
      content += dims.dimensions;
    } else {
      const layers = drawingLayers(view.visible, view.hidden, view.dimensions, style);
      content = `${layers.hidden}${layers.visible}${layers.dimensions}`;
    }
    body += `<g id="view-${viewId(view.name)}">${content}${sectionSvg(view)}${text(view.label)}</g>`;
  }
  const w = fmt(layout.width, decimals);
  const h = fmt(layout.height, decimals);
  const title = options.title ? `<title>${escapeXml(options.title)}</title>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">` +
    title +
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff"/>` +
    `<path id="frame" fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.frame)}" d="${seg(layout.frame)}"/>` +
    body +
    `<g id="title-block"><path fill="none" stroke="${stroke}" stroke-width="${fmtStrokeWidth(SHEET_STROKE.titleBlock)}" d="${seg(layout.titleBlock.lines)}"/>` +
    layout.titleBlock.texts.map(text).join("") +
    `</g></svg>\n`
  );
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Named view directions, sharing `renderService.ts`'s `DEFAULT_VIEWS` values
 * where they overlap so an SVG view and a `render_snapshot` view of the same
 * name mean the same thing. TOP/BOTTOM carry an explicit `up` because the
 * default `[0,1,0]` is parallel to their direction (the gimbal case). */
// Derived from `viewDirections.ts`'s full vocabulary rather than declared
// separately, so this curated list and the tool-facing one cannot drift.
// Deliberately kept SHORT: `provider.ts` builds the Export Silhouette QuickPick
// from these keys, so every entry added here becomes a menu row.
export const SVG_VIEWS: Record<string, { direction: [number, number, number]; up?: [number, number, number] }> = {
  FRONT: named("front"),
  BACK: named("back"),
  TOP: named("top"),
  BOTTOM: named("bottom"),
  RIGHT: named("right"),
  LEFT: named("left"),
  ISO: named("iso"),
};

function named(name: string): { direction: [number, number, number]; up?: [number, number, number] } {
  const v = resolveNamedView(name);
  if (!v) throw new Error(`Unknown named view: ${name}`); // unreachable: these are canonical
  return v.up ? { direction: v.direction, up: v.up } : { direction: v.direction };
}

export interface ViewSpec {
  direction: Vec3;
  up?: Vec3;
}

/**
 * Projects pinned annotations into the view plane and computes their
 * dimension-glyph geometry IN PROJECTED 2D (roadmap "Dimension-style rendering",
 * Phase 2) — where the classic offset-dimension drafting look is correct,
 * because the view basis is fixed unlike the orbitable 3D viewer.
 *
 * Reuses the SAME pure math as the 3D overlay (`webview/dimensionGlyph.ts`'s
 * {@link computeDistanceGlyph}, run in its offset style with an up-screen
 * offset direction), so the two renderers cannot drift. The value label
 * composes the annotation's frozen measurement text and tolerance band via
 * `toleranceBand.ts`'s shared helper. A pin whose measured line degenerates
 * (or never had one — radius/edgeLength pins carry no `linePoints`) renders
 * as a bare value label at its projected anchor, which is still worth having
 * on a review drawing.
 *
 * Returns the exact payload shape `SvgOptions.dimensions` /
 * `DxfOptions.dimensions` take, so callers thread it straight through.
 */
export interface DimensionSource {
  anchorPoint: Vec3;
  linePoints?: ReadonlyArray<Vec3>;
  /** Frozen measurement readout, e.g. `"12.5 mm"` or `"R = 3 mm"`. */
  text: string;
  /** Optional frozen tolerance band — decorates the label, drives nothing here. */
  tolerance?: AnnotatedTolerance;
  /** A weld or surface-finish symbol with a leader to `anchorPoint`, in place of a dimension. */
  symbol?: DrawingSymbol;
  /** The edge or face that a symbol stands for. */
  lines?: readonly string[];
  surfaces?: readonly string[];
}

export interface DimensionDrawing {
  lines: Array<[Pt2, Pt2]>;
  triangles: Array<[Pt2, Pt2, Pt2]>;
  labels: Array<{ x: number; y: number; text: string }>;
}

export function dimensionDrawings(
  sources: ReadonlyArray<DimensionSource>,
  view: ViewSpec,
  scale: number
): { drawings: DimensionDrawing[]; textHeight: number } {
  const basis = viewBasis(view.direction, view.up);
  const effectiveScale = Number.isFinite(scale) && scale > 0 ? scale : 100;
  const textHeight = effectiveScale * 0.03;
  const project = (p: Vec3): Pt2 => [dot(p, basis.right), -dot(p, basis.up)];
  const finitePt = (p: Pt2): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]);

  const drawings: DimensionDrawing[] = [];
  for (const src of sources) {
    const label = annotatedLabelText(src.text, src.tolerance);
    const drawing: DimensionDrawing = { lines: [], triangles: [], labels: [] };

    if (src.symbol) {
      const at = project(src.anchorPoint);
      if (!finitePt(at)) continue;
      const from: Pt2 = [at[0] + 2 * textHeight, at[1] - 3 * textHeight];
      const glyph = symbolGlyph(src.symbol, src.text, textHeight);
      const placed = (p: Pt2): Pt2 => [p[0] + from[0], p[1] + from[1]];
      drawing.lines.push([at, from], ...glyph.lines.map(([p, q]): [Pt2, Pt2] => [placed(p), placed(q)]));
      drawing.triangles.push(...leaderEnd(at, from, src.surfaces?.length ? "dot" : "arrow", textHeight));
      drawing.labels.push(...glyph.texts.map((t) => ({ ...t, x: t.x + from[0], y: t.y + from[1] })));
      drawings.push(drawing);
      continue;
    }

    const lp = src.linePoints;
    if (lp && lp.length === 2) {
      const a = project(lp[0]);
      const b = project(lp[1]);
      if (finitePt(a) && finitePt(b)) {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len > 1e-9) {
          // Rotate the projected direction −90°: in SVG's Y-down space that
          // points UP the screen, so the dimension line sits above the
          // measurement like a drafted dimension.
          const offsetDir: [number, number, number] = [dy / len, -dx / len, 0];
          const glyph = computeDistanceGlyph([a[0], a[1], 0], [b[0], b[1], 0], {
            scale: effectiveScale,
            offsetDir,
          });
          for (const seg of [glyph.line, ...glyph.extensionLines]) {
            drawing.lines.push([
              [seg[0][0], seg[0][1]],
              [seg[1][0], seg[1][1]],
            ]);
          }
          for (const head of glyph.arrowheads) {
            const tip: Pt2 = [head.tip[0], head.tip[1]];
            const axis: Pt2 = [head.axis[0], head.axis[1]];
            const base: Pt2 = [tip[0] - axis[0] * head.length, tip[1] - axis[1] * head.length];
            const perp: Pt2 = [-axis[1], axis[0]];
            drawing.triangles.push([
              tip,
              [base[0] + perp[0] * head.halfWidth, base[1] + perp[1] * head.halfWidth],
              [base[0] - perp[0] * head.halfWidth, base[1] - perp[1] * head.halfWidth],
            ]);
          }
          if (drawing.lines.length > 0) {
            const [q0, q1] = drawing.lines[0]; // the displaced dimension line
            drawing.labels.push({
              x: (q0[0] + q1[0]) / 2 + offsetDir[0] * textHeight * 0.7,
              y: (q0[1] + q1[1]) / 2 + offsetDir[1] * textHeight * 0.7,
              text: label,
            });
          }
        }
      }
    }

    if (drawing.lines.length === 0) {
      // No drawable measured line (degenerate, or a 1-point tool's pin).
      const anchor = project(src.anchorPoint);
      if (finitePt(anchor)) drawing.labels.push({ x: anchor[0], y: anchor[1], text: label });
    }

    if (drawing.lines.length > 0 || drawing.triangles.length > 0 || drawing.labels.length > 0) {
      drawings.push(drawing);
    }
  }
  return { drawings, textHeight };
}

/** Renders a mesh's silhouette (see `silhouetteEdges.ts`) as an SVG drawing. */
export function silhouetteSvg(
  positions: Float32Array,
  edges: Array<[number, number]>,
  view: ViewSpec,
  options: SvgOptions = {}
): SvgResult {
  const basis = viewBasis(view.direction, view.up);
  const dims = options.dimensions ?? computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const segments: Array<[[number, number], [number, number]]> = [];
  for (const [a, b] of edges) {
    const pa = project([positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]], basis);
    const pb = project([positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]], basis);
    if (!isFinitePoint(pa) || !isFinitePoint(pb)) continue;
    segments.push([pa, pb]);
  }
  return serialize(segments, { ...options, dimensions: dims });
}

/**
 * Renders already-3D polylines (e.g. OCCT edge discretizations) as an SVG
 * drawing — the counterpart used when the outline comes from the kernel
 * rather than from triangle adjacency. Each polyline is a flat `[x,y,z,…]`
 * run, the same shape `edgeEnumeration.ts`'s `polylineFromDiscretizer`
 * produces.
 */
/**
 * A technical drawing: already-projected visible and hidden 2D segments.
 *
 * Distinct from {@link silhouetteSvg}, which projects internally from
 * positions + vertex-index edge pairs. The hidden-line engine has to project
 * anyway to run its depth test, so re-projecting here would be both wasteful
 * and a second place for the projection convention to drift.
 */
/**
 * Groups unordered line segments into chains (polylines) by endpoint
 * coincidence. Returns an ordered list of chains; each chain is an ordered
 * list of points (no duplicate closing point when closed). Remaining
 * singletons are kept separate by the caller when it matters, but this helper
 * itself produces only the chains — the caller decides whether a chain of
 * length 2 stays a LINE or becomes an LWPOLYLINE.
 *
 * Tolerance: exact string-key match on `x,y` (projected coordinates derived
 * from the same Float32 positions produce bitwise-identical doubles for shared
 * vertices, so tolerance is not needed for the silhouette path; it also keeps
 * the helper deterministic).
 */
export function segmentsToPolylines(segments: Array<[[number, number], [number, number]]>): Array<{ points: Array<[number, number]>; closed: boolean }> {
  if (segments.length === 0) return [];
  // Number the endpoints, then list each point's incident segments in input
  // order (a segment touching a point twice is listed twice).
  const points = new Vec3Interner(segments.length);
  const ends = new Uint32Array(segments.length * 2);
  for (let i = 0; i < segments.length; i++) {
    const [p, q] = segments[i];
    ends[i * 2] = points.id(p[0], p[1], 0);
    ends[i * 2 + 1] = points.id(q[0], q[1], 0);
  }
  const start = new Uint32Array(points.size + 1);
  for (const id of ends) start[id + 1]++;
  for (let id = 0; id < points.size; id++) start[id + 1] += start[id];
  const fill = start.slice(0, points.size);
  const incident = new Uint32Array(ends.length);
  for (let e = 0; e < ends.length; e++) incident[fill[ends[e]]++] = e >> 1;

  const used = new Uint8Array(segments.length);
  const chains: Array<{ points: Array<[number, number]>; closed: boolean }> = [];
  const pointEqual = (a: [number, number], b: [number, number]): boolean => a[0] === b[0] && a[1] === b[1];

  /**
   * Walks unused segments from `tip` until none is left, appending each new
   * point to `out`. `side` is the endpoint tried first against the tip; it only
   * matters for a zero-length segment.
   */
  const walk = (tip: [number, number], tipId: number, side: 0 | 1, out: Array<[number, number]>): void => {
    for (;;) {
      let next = -1;
      for (let k = start[tipId]; k < start[tipId + 1]; k++) {
        const idx = incident[k];
        if (used[idx]) continue;
        const other = pointEqual(segments[idx][side], tip) ? 1 - side : pointEqual(segments[idx][1 - side], tip) ? side : -1;
        if (other < 0) continue; // a NaN point shares its number but equals nothing
        used[idx] = 1;
        tip = segments[idx][other];
        next = ends[idx * 2 + other];
        break;
      }
      if (next < 0) return;
      out.push(tip);
      tipId = next;
    }
  };

  for (let s = 0; s < segments.length; s++) {
    if (used[s]) continue;
    const seg = segments[s];
    used[s] = 1;
    // The tail runs dry before the head is tried, and never revives: extending
    // the head only uses up more segments. The head side is collected outwards
    // and reversed once — prepending point by point is quadratic.
    const tail: Array<[number, number]> = [seg[0], seg[1]];
    walk(seg[1], ends[s * 2 + 1], 0, tail);
    const head: Array<[number, number]> = [];
    walk(seg[0], ends[s * 2], 1, head);
    const chain = head.length > 0 ? head.reverse().concat(tail) : tail;
    // Detect closure: first point equals last point => closed loop, remove duplicate tail
    const isClosed = chain.length > 2 && pointEqual(chain[0], chain[chain.length - 1]);
    if (isClosed) chain.pop();
    chains.push({ points: chain, closed: isClosed });
  }
  return chains;
}

export function technicalDrawingSvg(
  visible: Array<[[number, number], [number, number]]>,
  hidden: Array<[[number, number], [number, number]]>,
  view: ViewSpec,
  options: SvgOptions = {}
): SvgResult {
  const dims = options.dimensions ?? computeDimensions(options.annotations, view, options.dimensionScaleHint);
  return serialize(visible, { ...options, dimensions: dims, hiddenSegments: hidden });
}

/**
 * A drawing with one `<g>` group per included user layer (roadmap "Layers,
 * distinct from Parts"): the caller ran the extraction per layer subset
 * itself and passes the already-projected 2D runs — the flat
 * `segments`/`hiddenSegments` paths are never mixed with this one, since a
 * segment's layer is only known at extraction time.
 */
export function layeredSilhouetteSvg(
  groups: Array<{ id: string; segments: Array<[[number, number], [number, number]]>; hiddenSegments?: Array<[[number, number], [number, number]]> }>,
  view: ViewSpec,
  options: SvgOptions = {}
): SvgResult {
  const dims = options.dimensions ?? computeDimensions(options.annotations, view, options.dimensionScaleHint);
  return serialize([], { ...options, dimensions: dims, layerGroups: groups });
}

export function polylinesSvg(polylines: Float32Array[], view: ViewSpec, options: SvgOptions = {}): SvgResult {
  const basis = viewBasis(view.direction, view.up);
  const dims = options.dimensions ?? computeDimensions(options.annotations, view, options.dimensionScaleHint);
  const segments: Array<[[number, number], [number, number]]> = [];
  for (const polyline of polylines) {
    const pointCount = Math.floor(polyline.length / 3);
    let previous: [number, number] | null = null;
    for (let i = 0; i < pointCount; i++) {
      const point = project([polyline[i * 3], polyline[i * 3 + 1], polyline[i * 3 + 2]], basis);
      if (!isFinitePoint(point)) {
        previous = null;
        continue;
      }
      if (previous) segments.push([previous, point]);
      previous = point;
    }
  }
  return serialize(segments, { ...options, dimensions: dims });
}

function computeDimensions(
  annotations: ReadonlyArray<DimensionSource> | undefined,
  view: ViewSpec,
  scaleHint: number | undefined
): { drawings: DimensionDrawing[]; textHeight: number } | undefined {
  if (!annotations || annotations.length === 0) return undefined;
  return dimensionDrawings(annotations, view, scaleHint ?? 100);
}

function isFinitePoint(p: [number, number]): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

/** Scales every position by `factor`, for unit conversion before projection.
 * Returns the input unchanged when the factor is 1, so the native-mm path
 * allocates nothing. */
export function scalePositions(positions: Float32Array, factor: number): Float32Array {
  if (factor === 1) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) out[i] = positions[i] * factor;
  return out;
}
