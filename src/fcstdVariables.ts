/**
 * The named dimensions of a FreeCAD document, as rows for the variable import:
 * spreadsheet aliases and the numeric properties of `VarSet` objects.
 *
 * Formulas are translated to this repository's expressions, so they stay live
 * between the imported variables. FreeCAD does not store a cell's result, so a
 * formula that cannot be translated is listed instead of imported; a `VarSet`
 * property does have its value stored and falls back to that.
 *
 * Differences in the two languages that matter here: in FreeCAD a minus sign
 * binds tighter than `^` and `^` associates to the left; `2 mm^2` is two square
 * millimetres; and a cell may be referred to by its address. Checked against
 * the 1,609 values FreeCAD 1.1 computes for its parts library.
 */
import { child, children, documentObjects, labelOf, valueOf, type FcObject } from "./fcstd";
import { EXPR_FUNCTION_NAMES, EXPR_UNITS, isValidVariableName } from "./paramExpr";
import { importVariableRows, type ParamVariable, type VariableImportResult, type VariableImportRow } from "./editVariables";

export interface FcstdVariables {
  /** In an order where each row only uses names above it. */
  rows: VariableImportRow[];
  skipped: { name: string; reason: string }[];
}

export const FCSTD_VARIABLES_NOTE = "These variables do not drive the FreeCAD shape: its modelling history is not run again.";

/** Lengths this expression language has no suffix for, in millimetres. */
const OTHER_LENGTHS: Record<string, number> = { nm: 1e-6, um: 1e-3, "µm": 1e-3, "μm": 1e-3, dm: 100, km: 1e6, thou: 0.0254, mil: 0.0254, yd: 914.4 };
const UNIT_ALIASES: Record<string, string> = { '"': "in", "'": "ft", "°": "deg" };
/** Properties whose stored number is in millimetres, degrees or has no unit. */
const PROPERTY_UNITS: Record<string, string> = {
  "App::PropertyLength": "mm", "App::PropertyDistance": "mm", "App::PropertyAngle": "deg", "App::PropertyFloat": "", "App::PropertyFloatConstraint": "",
  "App::PropertyInteger": "", "App::PropertyIntegerConstraint": "", "App::PropertyPercent": "", "App::PropertyPrecision": "",
};

interface Entry {
  owner: FcObject;
  /** Alias or property name. */
  key: string;
  content: string;
  /** What to use when `content` cannot be translated. */
  stored?: string;
  comment: string;
}

type Token = { kind: "num" | "word" | "label" | "punct"; text: string };

function tokens(src: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  while (at < src.length) {
    const m = /^(?:(\s+)|(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|<<((?:[^>\\]|\\.|>(?!>))*)>>|(\$?[\p{L}_]\$?[\p{L}\p{N}_]*|["'°])|([-+*/^(),.]))/u.exec(src.slice(at));
    if (!m) throw new Error(`"${src[at]}" cannot be read here`);
    if (m[2] !== undefined) out.push({ kind: "num", text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: "label", text: m[3] });
    else if (m[4] !== undefined) out.push({ kind: "word", text: m[4] });
    else if (m[5] !== undefined) out.push({ kind: "punct", text: m[5] });
    at += m[0].length;
  }
  return out;
}

const unitOf = (word: string): string | undefined => {
  const unit = UNIT_ALIASES[word] ?? word;
  return Object.prototype.hasOwnProperty.call(EXPR_UNITS, unit) ? `1[${unit}]`
    : Object.prototype.hasOwnProperty.call(OTHER_LENGTHS, unit) ? `${OTHER_LENGTHS[unit]}[mm]` : undefined;
};

/** One FreeCAD formula in this repository's expression language. `resolve` names what a reference stands for. */
function translate(src: string, resolve: (path: { object?: string; name: string }) => string | undefined): string {
  const list = tokens(src);
  let at = 0;
  const is = (text: string): boolean => list[at]?.kind === "punct" && list[at]!.text === text;
  const simple = (s: string): boolean => /^(?:[\w.]+(?:\[\w+\])?|\([^()]*\))$/.test(s);
  const wrap = (s: string): string => (simple(s) ? s : `(${s})`);

  const sum = (): string => {
    let s = product();
    while (is("+") || is("-")) { const op = list[at++]!.text; s = `${s} ${op} ${product()}`; }
    return s;
  };
  const product = (): string => {
    let s = power();
    while (is("*") || is("/")) { const op = list[at++]!.text; s = `${s}${op}${power()}`; }
    return s;
  };
  const power = (): string => {
    let s = unary();
    while (is("^")) { at++; s = `${wrap(s)}^${wrap(unary())}`; if (is("^")) s = `(${s})`; }
    return s;
  };
  const unary = (): string => {
    if (is("+")) { at++; return unary(); }
    if (is("-")) { at++; return `(-${wrap(unary())})`; }
    return primary();
  };
  const exponent = (): string => {
    if (!is("^")) return "";
    at++;
    const sign = is("-") ? (at++, "-") : "";
    if (list[at]?.kind !== "num") throw new Error("the exponent of a unit cannot be read");
    return `^${sign ? `(-${list[at++]!.text})` : list[at++]!.text}`;
  };
  const primary = (): string => {
    const t = list[at++];
    if (!t) throw new Error("it ends too early");
    if (t.kind === "num") {
      const next = list[at];
      const unit = next?.kind === "word" && !next.text.startsWith("$") ? unitOf(next.text) : undefined;
      if (!unit) {
        if (next?.kind === "word") throw new Error(`the unit "${next.text}" is not a length or an angle`);
        return t.text.replace(/\.$/, "");
      }
      at++;
      const power = exponent();
      return !power && unit.startsWith("1[") ? `${t.text.replace(/\.$/, "")}${unit.slice(1)}` : `(${t.text}*${unit}${power})`;
    }
    if (t.text === "(" && t.kind === "punct") {
      const s = sum();
      if (!is(")")) throw new Error('a ")" is missing');
      at++;
      return `(${s})`;
    }
    if (t.text === "." && t.kind === "punct" && list[at]?.kind === "word") return reference(list[at++]!.text);
    if (t.kind === "label" || (t.kind === "word" && is("."))) {
      if (!is(".") || list[at + 1]?.kind !== "word") throw new Error("text cannot be used in a variable");
      at += 2;
      return reference(list[at - 1]!.text, t.text);
    }
    if (t.kind !== "word") throw new Error(`"${t.text}" is out of place`);
    if (is("(")) {
      if (!EXPR_FUNCTION_NAMES.includes(t.text)) throw new Error(`the function ${t.text}() is not available here`);
      at++;
      const args = [sum()];
      while (is(",")) { at++; args.push(sum()); }
      if (!is(")")) throw new Error('a ")" is missing');
      at++;
      return `${t.text}(${args.join(", ")})`;
    }
    const known = resolve({ name: t.text });
    if (known !== undefined) return known;
    if (t.text === "pi") return "pi";
    if (t.text === "e") return String(Math.E);
    const unit = unitOf(t.text);
    if (unit) return `${unit}${exponent()}`;
    throw new Error(`"${t.text}" is not known`);
  };
  const reference = (name: string, object?: string): string => {
    if (is(".")) throw new Error(`"${name}" has a part this cannot follow`);
    const s = resolve({ name, ...(object !== undefined ? { object } : {}) });
    if (s === undefined) throw new Error(`"${object !== undefined ? `${object}.` : ""}${name}" is not one of the document's variables`);
    return s;
  };
  const s = sum();
  if (at < list.length) throw new Error(`"${list[at]!.text}" cannot be read here`);
  return s.replace(/^\(([^()]*)\)$/, "$1");
}

/** A usable variable name: accents dropped, other characters replaced, reserved words marked. */
function variableName(raw: string): string {
  let name = raw.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9_]/g, "_").replace(/^(?=\d)/, "_");
  if (!isValidVariableName(name)) name += "_";
  return name;
}

export function readFcstdVariables(bytes: Uint8Array): FcstdVariables {
  const objects = documentObjects(bytes);
  const entries: Entry[] = [];
  /** Every cell of a sheet by address, for references to cells without an alias. */
  const cells = new Map<FcObject, Map<string, string>>();
  for (const o of objects.values()) {
    if (o.type === "Spreadsheet::Sheet") {
      const sheet = new Map<string, string>();
      cells.set(o, sheet);
      for (const cell of children(child(o.props.get("cells"), "Cells"), "Cell")) {
        const address = cell.getAttribute("address") ?? "";
        const content = cell.getAttribute("content") ?? "";
        sheet.set(address, content);
        const alias = cell.getAttribute("alias");
        if (alias) entries.push({ owner: o, key: alias, content, comment: `${labelOf(o)} ${address}` });
      }
    } else if (o.type === "App::VarSet") {
      const formulas = new Map(children(child(o.props.get("ExpressionEngine")), "Expression").map((e) => [(e.getAttribute("path") ?? "").replace(/^\./, ""), e.getAttribute("expression") ?? ""]));
      for (const [key, prop] of o.props) {
        const unit = PROPERTY_UNITS[prop.getAttribute("type") ?? ""];
        const raw = valueOf(o, key);
        if (unit === undefined || key.startsWith("_") || raw === undefined || !Number.isFinite(Number(raw))) continue;
        const stored = `=${Number(raw)}${unit ? ` ${unit}` : ""}`;
        const formula = formulas.get(key);
        // A whole-number property rounds what its formula gives.
        const whole = /Integer|Percent/.test(prop.getAttribute("type") ?? "");
        entries.push({ owner: o, key, content: formula ? (whole ? `=round(${formula})` : `=${formula}`) : stored, stored, comment: prop.getAttribute("doc") || labelOf(o) });
      }
    }
  }

  const keyCount = new Map<string, number>();
  for (const e of entries) keyCount.set(variableName(e.key), (keyCount.get(variableName(e.key)) ?? 0) + 1);
  const used = new Set<string>();
  const names = new Map<Entry, string>();
  for (const e of entries) {
    const base = variableName(e.key);
    let name = keyCount.get(base)! > 1 ? variableName(`${labelOf(e.owner)}_${e.key}`) : base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    names.set(e, name);
  }

  const find = (owner: FcObject, path: { object?: string; name: string }): { owner: FcObject; entry?: Entry; cell?: string } | undefined => {
    const target = path.object === undefined ? owner : objects.get(path.object) ?? [...objects.values()].find((o) => labelOf(o) === path.object);
    if (!target) return undefined;
    const entry = entries.find((e) => e.owner === target && e.key === path.name);
    if (entry) return { owner: target, entry };
    const address = path.name.replace(/\$/g, "");
    const cell = cells.get(target)?.get(address);
    if (cell === undefined) return undefined;
    const aliased = entries.find((e) => e.owner === target && e.comment === `${labelOf(target)} ${address}`);
    return aliased ? { owner: target, entry: aliased } : { owner: target, cell };
  };

  const rows: VariableImportRow[] = [];
  const skipped: FcstdVariables["skipped"] = [];
  const state = new Map<Entry, "busy" | "done" | "skipped">();
  /** Cells being followed, so that a loop ends. */
  const following = new Set<string>();

  const read = (owner: FcObject, content: string): string => {
    const text = content.trim();
    if (text === "") throw new Error("the cell is empty");
    const number = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*(?:[\p{L}°"']+)?$/u.test(text);
    if (!text.startsWith("=") && !number) throw new Error("the cell holds text");
    return translate(text.replace(/^=/, ""), (path) => {
      const found = find(owner, path);
      if (!found) return undefined;
      if (found.entry) {
        const result = add(found.entry);
        if (result === "done") return names.get(found.entry)!;
        throw new Error(result === "busy" ? "it refers to itself" : `it uses "${found.entry.key}", which is not imported`);
      }
      const id = `${found.owner.name}.${path.name}`;
      if (following.has(id)) throw new Error("it refers to itself");
      following.add(id);
      try { return `(${read(found.owner, found.cell!)})`; } finally { following.delete(id); }
    });
  };
  const add = (e: Entry): "busy" | "done" | "skipped" => {
    const known = state.get(e);
    if (known) return known;
    state.set(e, "busy");
    const name = names.get(e)!;
    let comment = name === e.key ? e.comment : `${e.key}: ${e.comment}`;
    let expr: string;
    try {
      try {
        expr = read(e.owner, e.content);
        if (expr.length > 256) throw new Error("its formula is too long");
      } catch (err) {
        if (!e.stored || e.stored === e.content) throw err;
        expr = read(e.owner, e.stored);
        comment = `Value only, ${(err as Error).message}. ${comment}`;
      }
      rows.push({ name, expr, comment });
      state.set(e, "done");
    } catch (err) {
      skipped.push({ name: e.key, reason: (err as Error).message });
      state.set(e, "skipped");
    }
    return state.get(e)!;
  };
  for (const e of entries) add(e);
  return { rows, skipped };
}

/** The import plan for a FreeCAD document, in the same form as the CSV and JSON ones. */
export function parseVariablesFcstd(bytes: Uint8Array, existing: ParamVariable[] = []): VariableImportResult {
  const { rows, skipped } = readFcstdVariables(bytes);
  const plan = importVariableRows(existing, rows);
  plan.rejected.push(...skipped.map((s) => ({ row: 0, reason: `"${s.name}": ${s.reason}` })));
  if (!rows.length && !skipped.length) plan.rejected.push({ row: 0, reason: "the document has no spreadsheet aliases and no variable sets" });
  return plan;
}
