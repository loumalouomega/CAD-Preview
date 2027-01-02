/**
 * Pure section-hatch pattern selection by Part and material (roadmap 2.21).
 *
 * Zero DOM/WASM dependencies: shared by `drawingSheet.ts` (both SVG and DXF
 * emit the same computed segments) and any host/MCP callers. Default single
 * part/unknown material produces `{ angleDeg: 45, spacing: 1.5 }` — byte-
 * identical to the sheet output prior to this module.
 */

import { hatchLoops } from "./drawingSection";
import type { Pt2, Segment2 } from "./drawingSheet";

export interface HatchLayer {
  angleDeg: number;
  /** Sheet millimetres between parallel hatch lines. */
  spacing: number;
  /** Where the lines start and how they are dashed, for patterns from a file (`HatchOptions`). */
  from?: [number, number];
  shift?: number;
  dashes?: number[];
}

export interface HatchPattern {
  /** Human-readable name (e.g. `"steel"`, `"plastic"`, `"part-1"`). */
  name: string;
  layers: HatchLayer[];
  /** True when the caller's or material's spacing was below `minSpacing` and widened. */
  widened: boolean;
  requestedSpacing?: number;
}

export const DEFAULT_HATCH_ANGLE_DEG = 45;
export const DEFAULT_HATCH_SPACING_MM = 1.5;
/** Minimum readable sheet-space line pitch (mm) before widening. */
export const MIN_HATCH_SPACING_MM = 0.75;

/** Distinguishable alternating angles for neighbouring Parts (ISO 128 style). */
const NEIGHBOUR_ANGLES = [45, -45, 30, -30, 60, -60, 15, -15] as const;
/** Turns for patterns with two crossed layers. */
const CROSSED_TURNS = [0, 20, -20, 35, -35, 10, -10, 45] as const;

const MATERIAL_PATTERNS: ReadonlyArray<{ match: RegExp; name: string; layers: HatchLayer[] }> = [
  {
    match: /\b(steel|stainless|iron|titanium|metal|alloy)\b/i,
    name: "metal",
    layers: [{ angleDeg: 45, spacing: 1.5 }],
  },
  {
    match: /\b(alumin(?:um|ium)|brass|copper|bronze|zinc)\b/i,
    name: "non-ferrous",
    layers: [
      { angleDeg: 45, spacing: 1.8 },
      { angleDeg: 135, spacing: 1.8 },
    ],
  },
  {
    match: /\b(plastic|polymer|abs|pla|petg|nylon|pa\d+|ptfe|peek|acetal|pom|rubber|elastomer|silicone|epdm)\b/i,
    name: "polymer",
    layers: [
      { angleDeg: 45, spacing: 1.2 },
      { angleDeg: -45, spacing: 1.2 },
    ],
  },
  {
    match: /\b(wood|timber|plywood|mdf|balsa|cork)\b/i,
    name: "wood",
    layers: [{ angleDeg: 30, spacing: 2.2 }],
  },
  {
    match: /\b(glass|ceramic|porcelain|quartz)\b/i,
    name: "glass",
    layers: [{ angleDeg: 60, spacing: 2.5 }],
  },
  {
    match: /\b(concrete|stone|brick|masonry)\b/i,
    name: "concrete",
    layers: [
      { angleDeg: 45, spacing: 3.0 },
      { angleDeg: 135, spacing: 3.0 },
    ],
  },
];

function clampSpacing(layers: HatchLayer[], minSpacing: number): { layers: HatchLayer[]; widened: boolean; requestedSpacing?: number } {
  let widened = false;
  let requestedSpacing: number | undefined;
  const clamped = layers.map((l) => {
    if (l.spacing < minSpacing) {
      if (!widened) requestedSpacing = l.spacing;
      widened = true;
      return { ...l, spacing: minSpacing };
    }
    return { ...l };
  });
  return { layers: clamped, widened, ...(requestedSpacing !== undefined ? { requestedSpacing } : {}) };
}

/**
 * Chooses a hatch pattern for a section region from its optional Part index
 * and material name. Unknown materials keep the plain 45° / 1.5 mm hatch
 * (shifted by `partIndex` when neighbouring Parts need to stay distinct).
 */
export function selectSectionHatchPattern(options: {
  partIndex?: number;
  material?: string;
  minSpacing?: number;
} = {}): HatchPattern {
  const minSpacing = options.minSpacing ?? MIN_HATCH_SPACING_MM;
  const partIndex = options.partIndex ?? 0;
  const mat = options.material?.trim() ?? "";

  let name = "default";
  let baseLayers: HatchLayer[] = [{ angleDeg: DEFAULT_HATCH_ANGLE_DEG, spacing: DEFAULT_HATCH_SPACING_MM }];

  if (mat) {
    const hit = MATERIAL_PATTERNS.find((entry) => entry.match.test(mat));
    if (hit) {
      name = hit.name;
      baseLayers = hit.layers.map((l) => ({ ...l }));
    }
  }

  // Turn each later Part's lines so no two share a hatch, also when their
  // material is the same. Crossed patterns repeat every 90°, so they take turns
  // that stay different within a quarter circle. After eight Parts the angles
  // repeat, and the lines move apart instead.
  if (partIndex > 0) {
    const turns = baseLayers.length === 1 ? NEIGHBOUR_ANGLES.map((a) => a - 45) : CROSSED_TURNS;
    const turn = turns[partIndex % turns.length];
    const cycle = 1 + 0.4 * Math.floor(partIndex / turns.length);
    baseLayers = baseLayers.map((l) => ({ angleDeg: l.angleDeg + turn, spacing: l.spacing * cycle }));
    name = `${name}-p${partIndex}`;
  }

  const clamped = clampSpacing(baseLayers, minSpacing);
  return { name, layers: clamped.layers, widened: clamped.widened, ...(clamped.requestedSpacing !== undefined ? { requestedSpacing: clamped.requestedSpacing } : {}) };
}

/** A pattern turned for the nth Part that uses it, so that neighbours differ. */
export function turnedHatch(pattern: HatchPattern, nth: number): HatchPattern {
  if (nth === 0) return pattern;
  const turn = NEIGHBOUR_ANGLES[nth % NEIGHBOUR_ANGLES.length] - 45;
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  return { ...pattern, layers: pattern.layers.map((l) => ({ ...l, angleDeg: l.angleDeg + turn, ...(l.from ? { from: [l.from[0] * cos - l.from[1] * sin, l.from[0] * sin + l.from[1] * cos] as [number, number] } : {}) })) };
}

const MAX_PATTERN_STROKES = 20_000;

/**
 * Hatches with a pattern from a file, drawn twice as large until it takes no
 * more strokes than a drawing can carry. `enlarged` says how many times.
 */
export function hatchLoopsFromFile(loops: ReadonlyArray<ReadonlyArray<Pt2>>, pattern: HatchPattern): { segments: Segment2[]; enlarged: number } {
  for (let enlarged = 1; ; enlarged *= 2) {
    const larger: HatchPattern = {
      ...pattern,
      layers: pattern.layers.map((l) => ({
        ...l,
        spacing: l.spacing * enlarged,
        ...(l.from ? { from: [l.from[0] * enlarged, l.from[1] * enlarged] as [number, number] } : {}),
        ...(l.shift ? { shift: l.shift * enlarged } : {}),
        ...(l.dashes ? { dashes: l.dashes.map((d) => d * enlarged) } : {}),
      })),
    };
    const segments: Segment2[] = [];
    for (const layer of larger.layers) {
      for (const s of hatchLoops(loops, { ...layer, maxLines: MAX_PATTERN_STROKES + 1 })) segments.push(s);
      if (segments.length > MAX_PATTERN_STROKES) break;
    }
    if (segments.length <= MAX_PATTERN_STROKES || enlarged >= 1024) return { segments, enlarged };
  }
}

/** Applies a {@link HatchPattern} (one or more layers) to closed 2D cut loops. */
export function hatchLoopsWithPattern(
  loops: ReadonlyArray<ReadonlyArray<Pt2>>,
  pattern: HatchPattern,
  options: { maxLines?: number } = {}
): Segment2[] {
  const out: Segment2[] = [];
  for (const layer of pattern.layers) {
    const segs = hatchLoops(loops, {
      angleDeg: layer.angleDeg,
      spacing: layer.spacing,
      maxLines: options.maxLines,
    });
    for (const s of segs) out.push(s);
  }
  return out;
}
