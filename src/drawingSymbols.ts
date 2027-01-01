/**
 * Weld and surface-finish symbols on drawings (roadmap "Weld and
 * surface-finish symbols"). Pure: their data, their wording, and their lines
 * after ISO 2553 (system A) and ISO 21920-1. They are notes for the reader of a
 * drawing and mean nothing to a mesh, a mass or a solver case.
 */
import { clean } from "./untrustedText";

type Vec3 = [number, number, number];
type Pt = [number, number];
type Segment = [Pt, Pt];

export const WELD_TYPES = ["fillet", "square", "v"] as const;
export const WELD_SIDES = ["arrow", "other", "both"] as const;
export const FINISH_TYPES = ["basic", "machined", "as-is"] as const;

/** What a symbol says beside its main text (`Annotation.text`: a weld's size or a finish's requirement). */
export interface DrawingSymbol {
  type: (typeof WELD_TYPES)[number] | (typeof FINISH_TYPES)[number];
  /** Welds: the side of the joint that is welded, seen from the arrow. */
  side?: (typeof WELD_SIDES)[number];
  /** Welds: length, number and pitch, written after the symbol, e.g. `3x50(100)`. */
  length?: string;
  /** Welds: all around the joint. */
  allAround?: boolean;
  /** Welds: what stands in the tail, such as a process number. */
  tail?: string;
}

const MAX_SYMBOL_TEXT = 40;
export const SYMBOL_TOOLS = ["weld", "finish"] as const;
export type SymbolTool = (typeof SYMBOL_TOOLS)[number];
export const isSymbolTool = (tool: unknown): tool is SymbolTool => (SYMBOL_TOOLS as readonly unknown[]).includes(tool);
export const symbolText = (text: unknown): string => (typeof text === "string" ? clean(text, MAX_SYMBOL_TEXT) : "");

/** A symbol with everything that does not belong to it left out, or the reason it cannot be one. */
export function readSymbol(tool: SymbolTool, raw: unknown): DrawingSymbol | { problem: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const types: readonly string[] = tool === "weld" ? WELD_TYPES : FINISH_TYPES;
  if (!types.includes(r.type as string)) return { problem: `A ${tool} symbol needs a type: ${types.join(", ")}.` };
  const type = r.type as DrawingSymbol["type"];
  if (tool === "finish") return { type };
  if (r.side !== undefined && !(WELD_SIDES as readonly unknown[]).includes(r.side)) return { problem: `A weld's side is one of ${WELD_SIDES.join(", ")}.` };
  const [length, tail] = [symbolText(r.length), symbolText(r.tail)];
  return {
    type,
    ...(r.side !== undefined && r.side !== "arrow" ? { side: r.side as DrawingSymbol["side"] } : {}),
    ...(length ? { length } : {}),
    ...(r.allAround === true ? { allAround: true } : {}),
    ...(tail ? { tail } : {}),
  };
}

const NAMES: Record<DrawingSymbol["type"], string> = {
  fillet: "Fillet weld",
  square: "Square butt weld",
  v: "V-groove weld",
  basic: "Finish, any process",
  machined: "Machined finish",
  "as-is": "Finish without material removal",
};

/** One line of plain words, for lists and messages. */
export function symbolLabel(symbol: DrawingSymbol, text: string): string {
  const side = symbol.side === "other" ? "other side" : symbol.side === "both" ? "both sides" : "";
  return [[NAMES[symbol.type], text, symbol.length].filter(Boolean).join(" "), side, symbol.allAround ? "all around" : "", symbol.tail ?? ""].filter(Boolean).join(", ");
}

/**
 * A symbol's lines for letters `h` high, around the start of its reference line
 * (x to the right, y down). The leader ends at that start.
 */
export interface SymbolGlyph {
  lines: Segment[];
  texts: Array<{ x: number; y: number; text: string }>;
  /** Extent to the right of, above and below the start of the reference line. */
  width: number;
  above: number;
  below: number;
}

const textWidth = (s: string, h: number): number => s.length * h * 0.6;
const circle = (cx: number, cy: number, r: number): Segment[] => {
  const at = (i: number): Pt => [cx + r * Math.cos((Math.PI * i) / 12), cy + r * Math.sin((Math.PI * i) / 12)];
  return Array.from({ length: 24 }, (_, i) => [at(i), at(i + 1)]);
};

export function symbolGlyph(symbol: DrawingSymbol, text: string, h: number): SymbolGlyph {
  return (FINISH_TYPES as readonly string[]).includes(symbol.type) ? finishGlyph(symbol, text, h) : weldGlyph(symbol, text, h);
}

/** Two legs at 60° on the surface line, the requirement under a line from the long one. */
function finishGlyph({ type }: DrawingSymbol, text: string, h: number): SymbolGlyph {
  const short = 1.4 * h;
  const long = 3 * h;
  const run = (height: number): number => height / Math.tan(Math.PI / 3);
  const tip = h + run(short);
  const lines: Segment[] = [
    [[0, 0], [tip + run(short) + h, 0]],
    [[tip, 0], [tip - run(short), -short]],
    [[tip, 0], [tip + run(long), -long]],
  ];
  if (type === "machined") lines.push([[tip - run(short), -short], [tip + run(short), -short]]);
  // The circle that touches both legs and the height of the short one.
  if (type === "as-is") lines.push(...circle(tip, (-2 * short) / 3, short / 3));
  const top = tip + run(long);
  const width = text ? textWidth(text, h) + h : 0;
  if (text) lines.push([[top, -long], [top + width, -long]]);
  return {
    lines,
    texts: text ? [{ x: top + width / 2, y: -long + 1.3 * h, text }] : [],
    width: Math.max(top + width, tip + run(short) + h),
    above: long + h * 0.2,
    below: h * 0.4,
  };
}

/**
 * A reference line with a dashed line under it. The symbol stands on the
 * continuous line for the side the arrow points to and hangs from the dashed
 * one for the other side; welds on both sides need no dashed line.
 */
function weldGlyph({ type, side = "arrow", length = "", allAround, tail }: DrawingSymbol, text: string, h: number): SymbolGlyph {
  const size = 1.4 * h;
  const dashedAt = 0.6 * h;
  const pad = 0.6 * h;
  const start = (allAround ? 0.8 * h : 0) + pad;
  const left = start + (text ? textWidth(text, h) + pad / 2 : 0);
  const end = left + size + (length ? pad / 2 + textWidth(length, h) : 0) + pad;
  const shape: Segment[] =
    type === "fillet"
      ? [[[0, 0], [0, 1]], [[0, 1], [1, 0]]]
      : type === "square"
        ? [[[0.3, 0], [0.3, 1]], [[0.7, 0], [0.7, 1]]]
        : [[[0.5, 0], [0, 1]], [[0.5, 0], [1, 1]]];
  const lines: Segment[] = [[[0, 0], [end, 0]]];
  const texts: SymbolGlyph["texts"] = [];
  const draw = (up: 1 | -1, base: number): void => {
    for (const s of shape) lines.push(s.map(([x, y]) => [left + x * size, base - up * y * size]) as Segment);
    const y = up === 1 ? base - 0.35 * h : base + 1.1 * h;
    if (text) texts.push({ x: start + textWidth(text, h) / 2, y, text });
    if (length) texts.push({ x: left + size + pad / 2 + textWidth(length, h) / 2, y, text: length });
  };
  if (side !== "other") draw(1, 0);
  if (side === "both") draw(-1, 0);
  else {
    if (side === "other") draw(-1, dashedAt);
    // Whole dashes, from one end of the line to the other.
    const dashes = Math.max(2, Math.round(end / (1.2 * h)));
    const dash = end / (1.5 * dashes - 0.5);
    for (let i = 0; i < dashes; i++) lines.push([[1.5 * i * dash, dashedAt], [(1.5 * i + 1) * dash, dashedAt]]);
  }
  if (allAround) lines.push(...circle(0, 0, 0.5 * h));
  let width = end;
  if (tail) {
    lines.push([[end, 0], [end + h, -h]], [[end, 0], [end + h, h]]);
    texts.push({ x: end + 1.2 * h + textWidth(tail, h) / 2, y: 0.35 * h, text: tail });
    width = end + 1.2 * h + textWidth(tail, h);
  }
  const reach = size + 0.2 * h;
  return { lines, texts, width, above: side === "other" ? h : Math.max(reach, tail ? h : 0), below: side === "arrow" ? Math.max(dashedAt, tail ? h : 0) + 0.2 * h : side === "both" ? reach : dashedAt + reach };
}

/** How a leader ends: an arrowhead on a line, a dot inside a surface. Filled triangles. */
export function leaderEnd(at: Pt, from: Pt, kind: "arrow" | "dot", h: number): Array<[Pt, Pt, Pt]> {
  if (kind === "dot") {
    const rim = circle(at[0], at[1], 0.2 * h);
    return rim.map(([a, b]) => [at, a, b]);
  }
  const length = Math.hypot(from[0] - at[0], from[1] - at[1]);
  if (!(length > 0)) return [];
  const u: Pt = [(from[0] - at[0]) / length, (from[1] - at[1]) / length];
  const base: Pt = [at[0] + u[0] * h, at[1] + u[1] * h];
  const half = h * 0.2;
  return [[at, [base[0] - u[1] * half, base[1] + u[0] * half], [base[0] + u[1] * half, base[1] - u[0] * half]]];
}

/** The point of a polyline (`x, y, z` in a row) that is nearest to another. */
export function nearestOnPolyline(line: ArrayLike<number>, p: Vec3): Vec3 {
  let best: Vec3 = [line[0], line[1], line[2]];
  let least = Infinity;
  for (let i = 0; i + 5 < line.length; i += 3) {
    const a: Vec3 = [line[i], line[i + 1], line[i + 2]];
    const d: Vec3 = [line[i + 3] - a[0], line[i + 4] - a[1], line[i + 5] - a[2]];
    const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l2)) : 0;
    const q: Vec3 = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
    const far = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (far < least) [best, least] = [q, far];
  }
  return best;
}
