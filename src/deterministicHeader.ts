/**
 * Byte-reproducible STEP output (roadmap "Reproducible exports") — pure text
 * surgery, vscode/OCCT-free, unit-tested.
 *
 * What actually moves between two exports of the same model was MEASURED
 * (`scripts/probe/examples/export-determinism.ts`, two exports of `bull.stp`
 * 1.1 s apart in one process), not assumed from the formats' specs:
 *
 *   - **STEP** — three things move, none of which is geometry:
 *       1. the `FILE_NAME` timestamp (second resolution);
 *       2. a process-global counter OCCT's STEP translator bakes into every
 *          product name: `'Open CASCADE STEP translator 7.4 1.2.1'` becomes
 *          `... 7.4 2.2.1` on the next write in the same process. Its first
 *          integer is the counter, the rest is the product's place in the
 *          assembly. So the SAME model exported as the Nth file of a session
 *          differs from the first;
 *       3. the same counter again in `NEXT_ASSEMBLY_USAGE_OCCURRENCE('1', ...)`
 *          ids (observed `'1'`/`'2'` then `'5'`/`'6'`).
 *     The XCAF (named-Part) path moves the timestamp and, once per-Part colours
 *     exist, the order of the per-solid style-representation blocks (OCCT
 *     emits them in pointer-hash order); their entity ids are only referenced
 *     inside those blocks, so the normaliser sorts the blocks canonically and
 *     renumbers the contiguous style id range.
 *     A spline's `knot_spec` can move too. OCCT compares the knots bit by bit to
 *     pick `.QUASI_UNIFORM_KNOTS.` or `.UNSPECIFIED.`, so two exports that print
 *     the same knots can carry different labels (seen in two of five runs of the
 *     smoke test). ISO 10303-42 keeps the label for information only, and OCCT
 *     ignores it when reading.
 *   - **IGES and BREP** — byte-identical across the two exports. The roadmap
 *     assumed IGES carries a date field that moves; in this build it does not.
 *     Nothing is normalised for them.
 *
 * Every replacement here touches only an opaque id string no other entity
 * references (statements that carry one are also unwrapped, since OCCT's line
 * wrapping depends on the id's length), so entity numbering and every
 * geometry-bearing record are untouched. Unrecognised input is returned
 * unchanged, and the function is idempotent.
 */

/** The fixed timestamp written in place of the export time. */
export const DETERMINISTIC_STEP_TIMESTAMP = "1970-01-01T00:00:00";

const FILE_NAME_TIMESTAMP = /(FILE_NAME\('[^']*',')\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(')/;
// 'Open CASCADE STEP translator 7.4 <counter>[.<k>[.<j>...]]' — only the first integer is the counter.
const TRANSLATOR_COUNTER = /(Open CASCADE STEP translator \d+\.\d+ )\d+/g;
const NAUO_ID = /(NEXT_ASSEMBLY_USAGE_OCCURRENCE\(')[^']*(')/g;

// An entity statement as OCCT writes it: a `#N = ...` line plus any number of
// continuation lines indented by two spaces (its writer wraps long statements).
const STATEMENT = /^#\d+ = [^\n]*(?:\n {2}[^\n]*)*/gm;
const MOVING_STATEMENT = /NEXT_ASSEMBLY_USAGE_OCCURRENCE\(|Open CASCADE STEP translator/;

/**
 * OCCT wraps a statement where it passes a column limit, and the limit is hit
 * or missed depending on how many digits the counters above happened to need
 * (measured: `...,#4022,$` / `);` on one line in one export, split in the next).
 * Rewriting the counter without also unwrapping would leave the wrapping, i.e.
 * the bytes, dependent on the original counter. Only statements carrying a
 * moving field are unwrapped; a wrap sits at a token boundary, so dropping the
 * newline and its two-space indent restores the unwrapped statement exactly.
 */
function unwrapMovingStatements(text: string): string {
  return text.replace(STATEMENT, (stmt) => (MOVING_STATEMENT.test(stmt) ? stmt.replace(/\r?\n {2}/g, "") : stmt));
}

const STYLE_ENTITY_TYPES = new Set([
  "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION",
  "STYLED_ITEM",
  "OVER_RIDING_STYLED_ITEM",
  "PRESENTATION_STYLE_ASSIGNMENT",
  "PRESENTATION_STYLE_BY_CONTEXT",
  "SURFACE_STYLE_USAGE",
  "SURFACE_SIDE_STYLE",
  "SURFACE_STYLE_FILL_AREA",
  "SURFACE_STYLE_RENDERING_WITH_PROPERTIES",
  "SURFACE_STYLE_TRANSPARENT",
  "CURVE_STYLE",
  "FILL_AREA_STYLE",
  "FILL_AREA_STYLE_COLOUR",
  "COLOUR_RGB",
  "DRAUGHTING_PRE_DEFINED_COLOUR",
]);

/**
 * Sorts the per-solid `MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION`
 * style blocks into a canonical order and renumbers their contiguous entity-id
 * range in that order. OCCT emits these blocks in an allocation-dependent order
 * once two or more solids carry distinct colours; everything inside the range
 * is referenced only by other blocks in the range (verified here — bail out
 * unchanged if an outside statement points into it or the range is not
 * contiguous), so renumbering keeps the file valid while removing the drift.
 */
function canonicalizeXcafStyleBlocks(text: string): string {
  const STATEMENT = /^#(\d+) = [^\r\n]*(?:\r?\n {2}[^\r\n]*)*/gm;
  const matches = [...text.matchAll(STATEMENT)];
  if (matches.length === 0) return text;
  interface Stmt {
    id: number;
    raw: string;
    start: number;
    end: number;
    type: string;
    unwrapped: string;
  }
  const stmts: Stmt[] = [];
  const byId = new Map<number, Stmt>();
  for (const m of matches) {
    const raw = m[0];
    const unwrapped = raw.replace(/\r?\n\s+/g, "");
    const type = /^#\d+ = ([A-Z0-9_]+)/.exec(unwrapped)?.[1] ?? "";
    const st: Stmt = { id: Number(m[1]), raw, start: m.index ?? 0, end: (m.index ?? 0) + raw.length, type, unwrapped };
    stmts.push(st);
    byId.set(st.id, st);
  }
  const roots = stmts.filter((s) => s.type === "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION");
  if (roots.length < 2) return text;
  const refsOf = (s: string): number[] => [...s.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  const styleIds = new Set<number>();
  const blocks: Array<{ order: number[]; lines: string[] }> = [];
  for (const root of roots) {
    const order: number[] = [];
    const seen = new Set<number>();
    const visit = (id: number): void => {
      if (seen.has(id)) return;
      const st = byId.get(id);
      if (!st) return;
      seen.add(id);
      order.push(id);
      for (const r of refsOf(st.unwrapped)) {
        if (seen.has(r)) continue;
        const rs = byId.get(r);
        if (rs && STYLE_ENTITY_TYPES.has(rs.type)) visit(r);
      }
    };
    visit(root.id);
    for (const id of order) if (styleIds.has(id)) return text; // shared style entities: leave untouched
    for (const id of order) styleIds.add(id);
    const tokens = new Map<number, string>();
    order.forEach((id, i) => tokens.set(id, `@${i}@`));
    const lines = order.map((id) => {
      const st = byId.get(id)!;
      return st.unwrapped.replace(/#(\d+)/g, (m, d: string) => tokens.get(Number(d)) ?? m);
    });
    blocks.push({ order, lines });
  }
  // External statements must not reference any style entity (they are standalone representations).
  const styleStmtSet = stmts.filter((s) => styleIds.has(s.id));
  for (const st of stmts) {
    if (styleIds.has(st.id)) continue;
    for (const r of refsOf(st.unwrapped)) if (styleIds.has(r)) return text;
  }
  // Require the style statements to occupy one contiguous entity-id range and one contiguous run in the file.
  const ids = [...styleIds].sort((a, b) => a - b);
  const minId = ids[0];
  if (ids[ids.length - 1] - minId + 1 !== ids.length) return text;
  const styleIndices = stmts.map((s, i) => (styleIds.has(s.id) ? i : -1)).filter((i) => i >= 0);
  const firstIndex = styleIndices[0];
  const lastIndex = styleIndices[styleIndices.length - 1];
  if (lastIndex - firstIndex + 1 !== styleIndices.length) return text;
  for (let i = firstIndex; i <= lastIndex; i++) if (!styleIds.has(stmts[i].id)) return text;
  // Sort canonically by normalized text, then renumber the contiguous id range.
  blocks.sort((a, b) => (a.lines.join("\n") < b.lines.join("\n") ? -1 : a.lines.join("\n") > b.lines.join("\n") ? 1 : 0));
  let nextId = minId;
  const outLines: string[] = [];
  for (const b of blocks) {
    const assigned = b.order.map(() => nextId++);
    for (let li = 0; li < b.lines.length; li++) {
      outLines.push(b.lines[li].replace(/@(\d+)@/g, (_m, i: string) => `#${assigned[Number(i)]}`));
    }
  }
  if (outLines.length !== styleStmtSet.length) return text;
  const spanStart = stmts[firstIndex].start;
  const spanEnd = stmts[lastIndex].end;
  return text.slice(0, spanStart) + outLines.join("\n") + text.slice(spanEnd);
}

// The knot label is the only `.WORD.` that closes a parenthesis after the entity's name.
const KNOT_LABEL =
  /(B_SPLINE_(?:CURVE|SURFACE)_WITH_KNOTS\((?:'[^']*'|[^';])*?)\s*\.(?:(?:QUASI_)?UNIFORM_KNOTS|PIECEWISE_BEZIER_KNOTS|UNSPECIFIED)\.\s*\)([^;]*;)/g;

/** Writes `.UNSPECIFIED.` for every knot label. What follows it is unwrapped, because the label's length moves the wrapping. */
function fixKnotLabels(text: string): string {
  return text.replace(KNOT_LABEL, (_m, head: string, rest: string) => `${head}.UNSPECIFIED.)${rest.replace(/\r?\n\s*/g, "")}`);
}

/** Rewrites the moving fields of a STEP file written by this extension's OCCT build. */
export function normalizeStepForDeterminism(text: string): string {
  let n = 0;
  const normalized = unwrapMovingStatements(fixKnotLabels(text))
    .replace(FILE_NAME_TIMESTAMP, `$1${DETERMINISTIC_STEP_TIMESTAMP}$2`)
    .replace(TRANSLATOR_COUNTER, "$11")
    // The occurrence ids are free-form labels that nothing else references;
    // renumbering them in file order keeps them unique and independent of how
    // many occurrences earlier exports in the process consumed.
    .replace(NAUO_ID, (_m, pre: string, post: string) => `${pre}${++n}${post}`);
  return canonicalizeXcafStyleBlocks(normalized);
}

/**
 * True when a STEP file contains a number OCCT wrote as `NAN`/`-NAN`/`INF`
 * (token-delimited, so a name like 'BANANA' does not count). Observed in
 * practice as `(          -NAN,1.)` where a knot `(0.,1.)` belongs.
 */
export function stepHasNonFiniteNumber(text: string): boolean {
  return /[,(\s]-?(?:NAN|INF)(?=[,)\s])/i.test(text);
}
