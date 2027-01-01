/**
 * Hatch patterns from a `.PAT` file (roadmap "Section hatching by material and
 * Part"). Pure: the file's text in, patterns in sheet millimetres out.
 *
 * A pattern is a header `*NAME, description` and one line per family of parallel
 * lines: `angle, x, y, shift, spacing[, dash, gap, …]`. The family starts at
 * (x, y); each next line lies `spacing` to its left and `shift` further along it.
 * A positive dash is drawn, a negative one is a gap, zero is a dot. `;` starts a
 * comment; `;%UNITS=MM` or `;%UNITS=INCH` states the unit of the lengths.
 */
import { MIN_HATCH_SPACING_MM, type HatchLayer, type HatchPattern } from "./sectionHatch";
import { clean } from "./untrustedText";

export const MAX_PAT_BYTES = 2_000_000;
const MAX_FAMILIES = 200;
const MAX_DASHES = 32;

export interface PatFile {
  /** By name in capitals: names differ in more than their case. */
  patterns: Map<string, { name: string; layers: HatchLayer[] }>;
  /** Patterns that cannot be drawn, with the line at fault. */
  skipped: string[];
}

export function parsePatFile(text: string): PatFile {
  const patterns: PatFile["patterns"] = new Map();
  const skipped: string[] = [];
  let unit = 1;
  let current: { name: string; layers: HatchLayer[]; problem?: string } | undefined;
  const close = (): void => {
    if (!current) return;
    const problem = current.problem ?? (current.layers.length === 0 ? "it has no lines" : undefined);
    if (problem) skipped.push(`"${current.name}": ${problem}`);
    else if (!patterns.has(current.name.toUpperCase())) patterns.set(current.name.toUpperCase(), { name: current.name, layers: current.layers });
    current = undefined;
  };
  text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).forEach((raw, i) => {
    const units = /^\s*;\s*%UNITS\s*=\s*(\w+)/i.exec(raw);
    if (units) unit = /^IN/i.test(units[1]) ? 25.4 : 1;
    const line = raw.replace(/;.*$/, "").trim();
    if (line === "") return;
    if (line.startsWith("*")) {
      close();
      const name = clean(line.slice(1).split(",")[0], 80);
      current = { name: name || `line ${i + 1}`, layers: [] };
      return;
    }
    if (!current || current.problem) return;
    const numbers = line.replace(/,\s*$/, "").split(",").map((cell) => (cell.trim() === "" ? NaN : Number(cell)));
    if (numbers.length < 5 || !numbers.every(Number.isFinite)) current.problem = `line ${i + 1} is not "angle, x, y, shift, spacing, dashes"`;
    else if (numbers[4] === 0) current.problem = `line ${i + 1} has a spacing of zero`;
    else if (current.layers.length >= MAX_FAMILIES || numbers.length > 5 + MAX_DASHES) current.problem = `it has more than ${MAX_FAMILIES} lines or ${MAX_DASHES} dashes`;
    else {
      const [angleDeg, x, y, shift, spacing, ...dashes] = numbers;
      // On a sheet y points down, so lines follow each other the other way,
      // and a negative spacing turns that round again.
      const along = -shift * Math.sign(spacing) * unit;
      if (dashes.length > 0 && dashes.every((d) => d === 0)) {
        current.problem = `line ${i + 1} has dots with no gaps`;
        return;
      }
      current.layers.push({
        // Angles turn the other way on a sheet, whose y points down.
        angleDeg: -angleDeg,
        spacing: Math.abs(spacing) * unit,
        from: [x * unit, -y * unit],
        ...(along ? { shift: along } : {}),
        ...(dashes.some((d) => d <= 0) ? { dashes: dashes.map((d) => d * unit) } : {}),
      });
    }
  });
  close();
  return { patterns, skipped };
}

/** What a sheet asks for: patterns of one file, by Part or material name. */
export interface HatchFileInput {
  file: string;
  /** Enlarges every pattern; 25.4 for a file in inches that does not say so. */
  scale?: number;
  /** Part or material name → pattern name; `*` for every other cut. Absent = the file's first pattern everywhere. */
  use?: Record<string, string>;
}

export interface HatchChoice {
  /** The pattern for a Part, or for a cut in no Part. */
  of(part?: { name: string; material?: string }): HatchPattern | undefined;
  /** Whether cuts have to be told apart by Part. */
  byPart: boolean;
  warnings: string[];
}

/** Picks the patterns asked for. Throws when the file has nothing to draw. */
export function chooseHatches(input: HatchFileInput, text: string, parts: ReadonlyArray<{ name: string; material?: string }>): HatchChoice {
  const label = clean(input.file.split(/[\\/]/).pop() ?? "", 80);
  const { patterns, skipped } = parsePatFile(text);
  const known = [...patterns.values()].map((p) => p.name);
  if (known.length === 0) throw new Error(`"${label}" has no hatch pattern that can be drawn${skipped.length > 0 ? `: ${skipped.slice(0, 3).join("; ")}` : ""}.`);
  const warnings: string[] = [];
  const key = (s: string): string => s.trim().toLowerCase();
  const use = new Map<string, HatchPattern>();
  const wanted = input.use ?? { "*": known[0] };
  for (const [who, name] of Object.entries(wanted)) {
    const found = patterns.get(name.trim().toUpperCase());
    const where = who === "*" ? "the other cuts" : `"${clean(who, 80)}"`;
    if (!found) {
      const broken = skipped.find((s) => s.toUpperCase().startsWith(`"${name.trim().toUpperCase()}"`));
      warnings.push(broken ? `Hatch pattern ${broken} — kept the usual hatch for ${where}.` : `"${label}" has no hatch pattern "${clean(name, 80)}" — kept the usual hatch for ${where}. It has: ${known.slice(0, 12).join(", ")}${known.length > 12 ? ` and ${known.length - 12} more` : ""}.`);
      continue;
    }
    if (who !== "*" && !parts.some((p) => key(p.name) === key(who) || (p.material !== undefined && key(p.material) === key(who)))) {
      warnings.push(`No Part and no Part's material is called "${clean(who, 80)}" — its hatch pattern is not used.`);
      continue;
    }
    const size = input.scale ?? 1;
    const closest = Math.min(...found.layers.map((l) => l.spacing)) * size;
    const wider = closest < MIN_HATCH_SPACING_MM ? MIN_HATCH_SPACING_MM / closest : 1;
    if (wider > 1) warnings.push(`Hatch pattern "${found.name}" has lines ${Number(closest.toPrecision(3))} mm apart, too dense to read — drawn ${Number(wider.toPrecision(3))} times larger. For a file in inches, set the scale to 25.4.`);
    use.set(key(who), { name: found.name, layers: found.layers.map((l) => scaled(l, size * wider)), widened: wider > 1, ...(wider > 1 ? { requestedSpacing: closest } : {}) });
  }
  const other = use.get("*");
  return {
    of: (part) => (part ? use.get(key(part.name)) ?? (part.material !== undefined ? use.get(key(part.material)) : undefined) : undefined) ?? other,
    byPart: [...use.keys()].some((k) => k !== "*"),
    warnings,
  };
}

function scaled(l: HatchLayer, k: number): HatchLayer {
  return {
    angleDeg: l.angleDeg,
    spacing: l.spacing * k,
    ...(l.from ? { from: [l.from[0] * k, l.from[1] * k] } : {}),
    ...(l.shift ? { shift: l.shift * k } : {}),
    ...(l.dashes ? { dashes: l.dashes.map((d) => d * k) } : {}),
  };
}
