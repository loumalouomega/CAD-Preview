/**
 * Drawing-sheet settings — the ONE resolver both the interactive Export
 * Drawing Sheet form and the `export_drawing_sheet` MCP tool call (roadmap
 * "Drawing-sheet settings and reusable templates"), so identical settings
 * produce identical layouts by construction. Pure: views resolve through
 * `viewDirections.ts`, constants through `drawingSheet.ts`.
 *
 * Precedence: an explicit input field wins over the template's, which wins
 * over the defaults. Every invalid value falls back with a warning, never a
 * throw — except a sheet with no usable view at all.
 */
import {
  DIMENSION_CORNERS,
  DIMENSION_DIRECTIONS,
  DIMENSION_FORMS,
  type DimensionCorner,
  type DimensionDirection,
  type DimensionForm,
  type HoleDimensionSpec,
} from "./sheetHoleDimensions";
import {
  PAPER_SIZES,
  PROJECTION_METHODS,
  STANDARD_SCALES,
  scaleLabel,
  type PaperSize,
  type ProjectionMethod,
  type TitleBlockFields,
} from "./drawingSheet";
import type { HatchFileInput } from "./hatchFile";
import { BREAK_AXES, type BreakSpec } from "./drawingBreak";
import { NAMED_VIEW_NAMES, resolveNamedView } from "./viewDirections";

type Vec3 = [number, number, number];

export const DEFAULT_SHEET_VIEWS: readonly string[] = ["front", "top", "right", "iso"];

/** The names a form's tick boxes carry. Defaults and templates may use an alias such as `iso`. */
export function canonicalViewNames(names: readonly string[]): string[] {
  return names.map((name) => resolveNamedView(name)?.canonical ?? name);
}

export interface SheetSectionInput {
  id: string;
  label?: string;
  view: string;
  /** The cutting plane; a section has either a plane or `points`. */
  origin?: [number, number, number];
  normal?: [number, number, number];
  flip?: boolean;
  /** A stepped cutting line: cutting segments joined by steps at right angles, as seen in `view`. */
  points?: Array<[number, number, number]>;
}

export interface SheetViewSectionInput {
  origin: [number, number, number];
  normal: [number, number, number];
  flip?: boolean;
}

export interface SheetDetailViewInput {
  label: string;
  view: string;
  center: [number, number];
  radius: number;
  magnification: number;
}

/** One set of hole dimensions as a caller writes it; see `HoleDimensionSpec`. */
export interface HoleDimensionInput {
  form: string;
  view?: string;
  holes?: string[];
  from?: string | number[];
  along?: string;
}

/** One stretch of a long part to leave out, in model millimetres; see `drawingBreak.ts`. */
export interface SheetBreakInput {
  axis: string;
  from: number;
  to: number;
  /** A sheet view or the id of a named section; absent = every one that shows the axis. */
  view?: string;
}

export interface SheetSettingsInput {
  views?: string[];
  format?: string;
  paper?: string;
  projection?: string;
  /** Sheet mm per model mm, or a ratio string ("1:2", "2:1"). */
  scale?: number | string;
  title?: string;
  fields?: TitleBlockFields;
  /** Layer names/ids to restrict every view to. Absent = every layer. */
  layers?: string[];
  /**
   * Named section views (roadmap "Section views on drawing sheets"): each is
   * drawn looking along its plane normal from the clipped half-space, and its
   * cutting-plane mark is drawn in the parent `view`. Absent = no sections,
   * exactly as before.
   */
  sections?: SheetSectionInput[];
  /**
   * In-place cuts keyed by requested view name: the view draws the clipped
   * half-space instead of gaining a separate section view.
   */
  viewSections?: Record<string, SheetViewSectionInput>;
  /** Stretches of a long part to leave out. Absent = whole views. */
  breaks?: SheetBreakInput[];
  /** Circular magnified detail callouts cropped from a parent view's projected 2D segments. */
  detailViews?: SheetDetailViewInput[];
  /** Centre marks + leader callouts for holes (B-rep sources only). Absent = off. */
  holeCallouts?: boolean;
  /**
   * Dimension the hole centres (B-rep sources only): a form (chain, baseline
   * or coordinate) for every hole, or sets that choose the view, the holes,
   * the origin and the direction. Absent = off.
   */
  holeDimensions?: string | HoleDimensionInput | Array<string | HoleDimensionInput>;
  /** Hatch each cut Part differently (B-rep sources only). Absent = off. */
  partHatching?: boolean;
  /** Patterns from a `.PAT` file for section cuts. Absent = the built-in hatches. */
  hatchPatterns?: HatchFileInput;
  /** A parts list with one balloon per Part (B-rep sources only). Absent = off. */
  partsList?: boolean;
  /** The view that gets the balloons; absent = the exploded view, or the first view that is not cut. */
  balloonView?: string;
  /**
   * Draw a view pulled apart, keyed by view name: the name of an exploded view
   * of the model, or that with the last step to play. Absent = assembled.
   */
  exploded?: Record<string, string | SheetExplodedInput>;
}

/** Which exploded view of the model a sheet view shows, and up to which step. */
export interface SheetExplodedInput { name: string; step?: number }

export interface ResolvedSheetSettings {
  views: Array<{ name: string; direction: Vec3; up?: Vec3 }>;
  format: "svg" | "dxf" | "pdf";
  paper: PaperSize;
  projection: ProjectionMethod;
  scale: number | undefined;
  title: string;
  fields: TitleBlockFields | undefined;
  /** Layer names/ids, carried through verbatim for the caller to resolve against the sidecar. */
  layers: string[] | undefined;
  /** Validated sections; a section whose parent view is absent is skipped with a warning. */
  sections: SheetSectionInput[];
  /** Validated breaks; empty = none. */
  breaks: BreakSpec[];
  holeCallouts: boolean;
  /** Validated sets of hole dimensions; empty = none. */
  holeDimensions: HoleDimensionSpec[];
  partHatching: boolean;
  /** Checked for its form only; the caller reads the file. */
  hatchPatterns: HatchFileInput | undefined;
  partsList: boolean;
  balloonView: string | undefined;
  /** Validated in-place cuts, keyed by canonical view name. */
  viewSections: Array<{ view: string; origin: [number, number, number]; normal: [number, number, number]; flip: boolean }>;
  /** Sheet views to draw pulled apart. The caller looks the names up in the model. */
  exploded: Array<SheetExplodedInput & { view: string }>;
  /** Validated circular detail callouts; ones referencing missing views are skipped with a warning. */
  detailViews: SheetDetailViewInput[];
  warnings: string[];
}

/** "1:2" → 0.5, "2:1" → 2, "0.5" → 0.5; null for anything else. */
export function parseScale(raw: number | string | undefined): number | null {
  if (raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(raw);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a > 0 && b > 0 ? a / b : null;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && raw.trim() !== "" ? n : null;
}

/** The standard ISO 5455 scales as ratio labels, largest first. */
export const STANDARD_SCALE_LABELS: readonly string[] = STANDARD_SCALES.map(scaleLabel);

function cleanFields(f: TitleBlockFields | undefined): TitleBlockFields | undefined {
  if (!f) return undefined;
  const out: TitleBlockFields = {};
  for (const k of ["author", "drawingNumber", "revision", "material"] as const) {
    const v = f[k];
    if (typeof v === "string" && v.trim() !== "") out[k] = v.trim().slice(0, 120);
  }
  return Object.keys(out).length ? out : undefined;
}

export function resolveSheetSettings(
  input: SheetSettingsInput,
  template: SheetSettingsInput | undefined,
  defaults: { title: string }
): ResolvedSheetSettings {
  const warnings: string[] = [];
  const pick = <K extends keyof SheetSettingsInput>(k: K) => (input[k] !== undefined ? input[k] : template?.[k]);

  const views: ResolvedSheetSettings["views"] = [];
  for (const requested of pick("views") ?? DEFAULT_SHEET_VIEWS) {
    const named = resolveNamedView(requested);
    if (!named) {
      warnings.push(`Unknown view "${requested}" — valid: ${NAMED_VIEW_NAMES.join(", ")}. Skipped.`);
      continue;
    }
    if (views.some((v) => v.name === named.canonical)) {
      warnings.push(`View "${requested}" is repeated — drawn once.`);
      continue;
    }
    views.push({ name: named.canonical, direction: named.direction, ...(named.up ? { up: named.up } : {}) });
  }
  if (views.length === 0) throw new Error("No usable view was given — a drawing sheet needs at least one named view.");

  const rawFormat = pick("format");
  const format = rawFormat === "dxf" || rawFormat === "pdf" ? rawFormat : "svg";
  if (rawFormat != null && rawFormat !== format) warnings.push(`Unknown format "${rawFormat}" — valid: svg, dxf, pdf. Falling back to "svg".`);

  let paper: PaperSize = "fit";
  const rawPaper = pick("paper");
  if (rawPaper != null) {
    if ((PAPER_SIZES as readonly string[]).includes(rawPaper)) paper = rawPaper as PaperSize;
    else warnings.push(`Unknown paper "${rawPaper}" — valid: ${PAPER_SIZES.join(", ")}. Falling back to "fit".`);
  }
  let projection: ProjectionMethod = "first";
  const rawProjection = pick("projection");
  if (rawProjection != null) {
    if ((PROJECTION_METHODS as readonly string[]).includes(rawProjection)) projection = rawProjection as ProjectionMethod;
    else warnings.push(`Unknown projection "${rawProjection}" — valid: first, third. Falling back to "first".`);
  }
  let scale: number | undefined;
  const rawScale = pick("scale");
  if (rawScale !== undefined && !(typeof rawScale === "string" && rawScale.trim().toLowerCase() === "auto")) {
    const parsed = parseScale(rawScale);
    if (parsed !== null) scale = parsed;
    else warnings.push(`Invalid scale ${JSON.stringify(rawScale)} — use a ratio like "1:2" or a positive number. Choosing one automatically.`);
  }
  const title = (pick("title") ?? "").trim() || defaults.title;
  const fields = cleanFields({ ...(template?.fields ?? {}), ...(input.fields ?? {}) });
  const rawLayers = pick("layers");
  const layers = rawLayers !== undefined && (!Array.isArray(rawLayers) || !rawLayers.every((s) => typeof s === "string"))
    ? undefined
    : (rawLayers as string[] | undefined);
  if (rawLayers !== undefined && layers === undefined) {
    warnings.push("layers must be an array of layer names/ids — drawing every layer.");
  }
  const sections = resolveSections(pick("sections"), views, warnings);
  const viewSections = resolveViewSections(pick("viewSections"), views, warnings);
  const detailViews = resolveDetailViews(pick("detailViews"), views, warnings);
  const breaks = resolveBreaks(pick("breaks"), views, sections, warnings);
  const rawHoles = pick("holeCallouts");
  if (rawHoles !== undefined && typeof rawHoles !== "boolean") warnings.push("holeCallouts must be true or false — drawing no hole callouts.");
  const holeCallouts = rawHoles === true;
  const holeDimensions = resolveHoleDimensions(pick("holeDimensions"), views, warnings);
  const flag = (k: "partHatching" | "partsList"): boolean => {
    const raw = pick(k);
    if (raw !== undefined && typeof raw !== "boolean") warnings.push(`${k} must be true or false — leaving it off.`);
    return raw === true;
  };
  const partHatching = flag("partHatching");
  const hatchPatterns = resolveHatchPatterns(pick("hatchPatterns"), warnings);
  const partsList = flag("partsList");
  const balloonView = pick("balloonView")?.trim() || undefined;
  return { views, format, paper, projection, scale, title, fields, layers, sections, viewSections, breaks, detailViews, holeCallouts, holeDimensions, partHatching, hatchPatterns, partsList, balloonView, exploded: resolveExploded(pick("exploded"), views, warnings), warnings };
}

function resolveExploded(raw: SheetSettingsInput["exploded"], views: ResolvedSheetSettings["views"], warnings: string[]): ResolvedSheetSettings["exploded"] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== "object" || Array.isArray(raw)) {
    warnings.push('exploded must name an exploded view per sheet view, e.g. { "iso": "Service" } — drawing every view assembled.');
    return [];
  }
  return Object.entries(raw).flatMap(([asked, value]) => {
    const view = resolveNamedView(asked)?.canonical, given = typeof value === "string" ? { name: value } : value;
    if (!view || !views.some((v) => v.name === view)) {
      warnings.push(`exploded names view "${asked}" — valid: ${views.map((v) => v.name).join(", ")}. Skipped.`);
      return [];
    }
    if (typeof given?.name !== "string" || given.name.trim() === "") {
      warnings.push(`exploded.${asked} needs the name of an exploded view — drawing it assembled.`);
      return [];
    }
    const { step } = given as SheetExplodedInput, whole = Number.isInteger(step) && step! > 0;
    if (step !== undefined && !whole) warnings.push(`exploded.${asked}.step must be a whole number from 1 — playing every step.`);
    return [{ view, name: given.name.trim(), ...(whole ? { step } : {}) }];
  });
}

function resolveHatchPatterns(raw: unknown, warnings: string[]): HatchFileInput | undefined {
  if (raw === undefined || raw === null) return undefined;
  const r = raw as Partial<HatchFileInput>;
  if (typeof raw !== "object" || typeof r.file !== "string" || r.file.trim() === "") {
    warnings.push("hatchPatterns must be { file, scale?, use? } with the path of a .pat file — keeping the usual hatches.");
    return undefined;
  }
  const out: HatchFileInput = { file: r.file.trim() };
  if (r.scale !== undefined) {
    if (Number.isFinite(r.scale) && r.scale > 0) out.scale = r.scale;
    else warnings.push("hatchPatterns.scale must be a positive number — using 1.");
  }
  if (r.use !== undefined) {
    const use = r.use && typeof r.use === "object" && !Array.isArray(r.use) ? Object.entries(r.use).filter((e): e is [string, string] => typeof e[1] === "string" && e[0].trim() !== "") : [];
    if (use.length === 0) warnings.push('hatchPatterns.use must name patterns by Part or material, e.g. { "*": "ANSI31" } — using the first pattern of the file.');
    else out.use = Object.fromEntries(use);
  }
  return out;
}

function resolveBreaks(
  raw: SheetSettingsInput["breaks"],
  views: ResolvedSheetSettings["views"],
  sections: readonly SheetSectionInput[],
  warnings: string[]
): BreakSpec[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    warnings.push("breaks must be an array of { axis, from, to, view? } — drawing whole views.");
    return [];
  }
  return raw.flatMap((entry: SheetBreakInput | undefined, i): BreakSpec[] => {
    const axis = typeof entry?.axis === "string" ? entry.axis.toLowerCase() : "";
    const ends = [entry?.from, entry?.to];
    if (!(BREAK_AXES as readonly string[]).includes(axis) || !ends.every(Number.isFinite) || ends[0] === ends[1]) {
      warnings.push(`breaks[${i}] needs an axis (${BREAK_AXES.join(", ")}) and two different numbers from and to — skipped.`);
      return [];
    }
    const [from, to] = (ends as number[]).sort((a, b) => a - b);
    const spec: BreakSpec = { axis: axis as BreakSpec["axis"], from, to };
    if (entry!.view === undefined) return [spec];
    const asked = String(entry!.view);
    const named = sections.find((s) => s.id === asked)?.id ?? resolveNamedView(asked)?.canonical;
    if (!named || !(sections.some((s) => s.id === named) || views.some((v) => v.name === named))) {
      warnings.push(`breaks[${i}] names view "${asked}" — valid: ${[...views.map((v) => v.name), ...sections.map((s) => s.id)].join(", ")}. Skipped.`);
      return [];
    }
    return [{ ...spec, view: named }];
  });
}

function resolveHoleDimensions(
  raw: SheetSettingsInput["holeDimensions"],
  views: ResolvedSheetSettings["views"],
  warnings: string[]
): HoleDimensionSpec[] {
  if (raw === undefined || raw === null || raw === "") return [];
  return [raw].flat().flatMap((entry, i) => {
    const where = Array.isArray(raw) ? `holeDimensions[${i}]` : "holeDimensions";
    const given: HoleDimensionInput | undefined = typeof entry === "string" ? { form: entry } : entry && typeof entry === "object" ? entry : undefined;
    if (!(DIMENSION_FORMS as readonly unknown[]).includes(given?.form)) {
      warnings.push(`Unknown hole dimension form "${given?.form ?? String(entry)}"${Array.isArray(raw) ? ` in ${where}` : ""} — valid: ${DIMENSION_FORMS.join(", ")}.`);
      return [];
    }
    const { form, view, holes, from, along } = given!;
    const spec: HoleDimensionSpec = { form: form as DimensionForm };
    if (view !== undefined) {
      const canonical = typeof view === "string" ? resolveNamedView(view)?.canonical : undefined;
      if (!canonical || !views.some((v) => v.name === canonical)) {
        warnings.push(`${where} names view "${String(view)}" — valid: ${views.map((v) => v.name).join(", ")}. Skipped.`);
        return [];
      }
      spec.view = canonical;
    }
    if (holes !== undefined) {
      if (!Array.isArray(holes) || holes.length === 0 || !holes.every((h) => typeof h === "string" && /^face-\d+$/.test(h))) {
        warnings.push(`${where}.holes must list hole faces such as "face-7" — skipped.`);
        return [];
      }
      spec.holes = holes;
    }
    if (along !== undefined) {
      if ((DIMENSION_DIRECTIONS as readonly unknown[]).includes(along)) spec.along = along as DimensionDirection;
      else warnings.push(`${where}.along "${String(along)}" is unknown — valid: ${DIMENSION_DIRECTIONS.join(", ")}. Dimensioning both directions.`);
    }
    if (from !== undefined) {
      const point = vec3(from);
      const corner = (DIMENSION_CORNERS as readonly unknown[]).includes(from);
      if (corner && spec.along === "row") warnings.push(`${where}.from: a row is read from one of its holes or a point, not from a corner — reading from its left end.`);
      else if (point || corner || (typeof from === "string" && /^face-\d+$/.test(from))) spec.from = point ?? (from as DimensionCorner | string);
      else warnings.push(`${where}.from must be ${DIMENSION_CORNERS.join(", ")}, a hole face such as "face-7" or a model point [x, y, z] — reading from the default origin.`);
    }
    return [spec];
  });
}

function resolveSections(
  raw: SheetSectionInput[] | undefined,
  views: ResolvedSheetSettings["views"],
  warnings: string[]
): SheetSectionInput[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push("sections must be an array of { id, view, origin, normal } or { id, view, points } — drawing no sections.");
    return [];
  }
  const seen = new Set<string>();
  const out: SheetSectionInput[] = [];
  raw.forEach((entry, i) => {
    const where = `sections[${i}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      warnings.push(`${where} is not a section object — skipped.`);
      return;
    }
    const id = typeof entry.id === "string" ? entry.id.trim().slice(0, 120) : "";
    if (!id) {
      warnings.push(`${where} needs a non-empty id — skipped.`);
      return;
    }
    if (seen.has(id)) {
      warnings.push(`Section "${id}" is repeated — drawn once.`);
      return;
    }
    const named = typeof entry.view === "string" ? resolveNamedView(entry.view) : undefined;
    const parent = named ? views.find((v) => v.name === named.canonical) : undefined;
    if (!parent) {
      warnings.push(`Section "${id}" names view "${typeof entry.view === "string" ? entry.view : ""}" — valid: ${views.map((v) => v.name).join(", ")}. Skipped.`);
      return;
    }
    const common = {
      id,
      ...(typeof entry.label === "string" && entry.label.trim() !== "" ? { label: entry.label.trim().slice(0, 120) } : {}),
      view: parent.name,
      ...(entry.flip === true ? { flip: true } : {}),
    };
    if (entry.points !== undefined) {
      const points = Array.isArray(entry.points) ? entry.points.map(vec3) : [];
      if (points.length < 2 || !points.every((p) => p !== undefined)) {
        warnings.push(`Section "${id}" needs at least two 3-number points — skipped.`);
        return;
      }
      if (entry.origin !== undefined || entry.normal !== undefined) warnings.push(`Section "${id}" has points and a plane — drawn along its points.`);
      seen.add(id);
      out.push({ ...common, points });
      return;
    }
    const origin = vec3(entry.origin);
    const normal = vec3(entry.normal);
    if (!origin || !normal) {
      warnings.push(`Section "${id}" needs a 3-number origin and normal, or points — skipped.`);
      return;
    }
    if (normal.every((v) => v === 0)) {
      warnings.push(`Section "${id}" needs a non-zero normal — skipped.`);
      return;
    }
    seen.add(id);
    out.push({ ...common, origin, normal });
  });
  return out;
}

function vec3(raw: unknown): [number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 3) return undefined;
  const v = raw.map(Number);
  return v.every((n) => Number.isFinite(n)) ? [v[0], v[1], v[2]] : undefined;
}

function resolveViewSections(
  raw: Record<string, SheetViewSectionInput> | undefined,
  views: ResolvedSheetSettings["views"],
  warnings: string[]
): ResolvedSheetSettings["viewSections"] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warnings.push("viewSections must be an object keyed by view name — drawing every view uncut.");
    return [];
  }
  const out: ResolvedSheetSettings["viewSections"] = [];
  for (const [key, entry] of Object.entries(raw)) {
    const named = resolveNamedView(key);
    const match = named ? views.find((v) => v.name === named.canonical) : undefined;
    if (!match) {
      warnings.push(`In-place section "${key}" matches no sheet view — valid: ${views.map((v) => v.name).join(", ")}. Drawn uncut.`);
      continue;
    }
    if (out.some((s) => s.view === match.name)) {
      warnings.push(`In-place section "${key}" repeats view "${match.name}" — kept once.`);
      continue;
    }
    const origin = vec3((entry as { origin?: unknown } | undefined)?.origin);
    const normal = vec3((entry as { normal?: unknown } | undefined)?.normal);
    if (!origin || !normal || normal.every((v) => v === 0)) {
      warnings.push(`In-place section "${key}" needs a 3-number origin and a non-zero normal — drawn uncut.`);
      continue;
    }
    out.push({ view: match.name, origin, normal, flip: (entry as { flip?: unknown }).flip === true });
  }
  return out;
}

function resolveDetailViews(
  raw: SheetDetailViewInput[] | undefined,
  views: ResolvedSheetSettings["views"],
  warnings: string[]
): SheetDetailViewInput[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push("detailViews must be an array of { label, view, center, radius, magnification } — drawing no detail views.");
    return [];
  }
  const seen = new Set<string>();
  const out: SheetDetailViewInput[] = [];
  raw.forEach((entry, i) => {
    const where = `detailViews[${i}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      warnings.push(`${where} is not a detail view object — skipped.`);
      return;
    }
    const label = typeof entry.label === "string" ? entry.label.trim().slice(0, 40) : "";
    if (!label) {
      warnings.push(`${where} needs a non-empty label — skipped.`);
      return;
    }
    if (seen.has(label)) {
      warnings.push(`Detail view "${label}" is repeated — drawn once.`);
      return;
    }
    const named = typeof entry.view === "string" ? resolveNamedView(entry.view) : undefined;
    const parent = named ? views.find((v) => v.name === named.canonical) : undefined;
    if (!parent) {
      warnings.push(`Detail view "${label}" names view "${typeof entry.view === "string" ? entry.view : ""}" — valid: ${views.map((v) => v.name).join(", ")}. Skipped.`);
      return;
    }
    const centerRaw = (entry as { center?: unknown }).center;
    if (!Array.isArray(centerRaw) || centerRaw.length !== 2) {
      warnings.push(`Detail view "${label}" needs a 2-number center [x, y] — skipped.`);
      return;
    }
    const cx = Number(centerRaw[0]);
    const cy = Number(centerRaw[1]);
    const radius = Number((entry as { radius?: unknown }).radius);
    const magnification = Number((entry as { magnification?: unknown }).magnification);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      warnings.push(`Detail view "${label}" center coordinates must be finite — skipped.`);
      return;
    }
    if (!(Number.isFinite(radius) && radius > 0)) {
      warnings.push(`Detail view "${label}" radius must be positive — skipped.`);
      return;
    }
    if (!(Number.isFinite(magnification) && magnification > 0)) {
      warnings.push(`Detail view "${label}" magnification must be positive — skipped.`);
      return;
    }
    seen.add(label);
    out.push({ label, view: parent.name, center: [cx, cy], radius, magnification });
  });
  return out;
}
