/**
 * Design rules: named measurements of the model with limits, such as "mass of
 * Bracket below 50 g" or "gap between Lid and Box at least 0.1 mm". They ride
 * the parts sidecar beside poses and joints. Pure (no kernel, DOM or vscode);
 * `ruleMeasure.ts` reads the values off the model.
 *
 * Lengths are mm, volumes mm³, masses g.
 */
import type { Part } from "./protocol";

export type RuleQuantity = "mass" | "volume" | "distance" | "gap";
export const RULE_QUANTITIES: readonly RuleQuantity[] = ["mass", "volume", "distance", "gap"];
export const RULE_UNITS: Record<RuleQuantity, string> = { mass: "g", volume: "mm³", distance: "mm", gap: "mm" };

/** What a rule measures: a Part (its id first, so a rename is followed) or one entity. */
export interface RuleTarget {
  part?: string;
  partId?: string;
  id?: string;
  /** The entity this target had before an edit removed it. */
  lost?: string;
}

export interface DesignRule {
  name: string;
  quantity: RuleQuantity;
  /** Mass and volume: the Part, or the whole model when absent. Distance and gap: one side. */
  a?: RuleTarget;
  b?: RuleTarget;
  min?: number;
  max?: number;
}

/** One measured rule: a value, or why there is none. */
export interface RuleMeasurement {
  value?: number;
  /** What was measured, e.g. "hole Ø20.01, shaft Ø19.99". */
  note?: string;
  /** The two bodies touch or overlap and this pair cannot say by how much. */
  closed?: boolean;
  reason?: string;
}

export interface RuleResult extends RuleMeasurement {
  name: string;
  quantity: RuleQuantity;
  min?: number;
  max?: number;
  status: "met" | "broken" | "unchecked";
}

export const MAX_RULES = 100;
const KEYS = ["name", "quantity", "a", "b", "min", "max"];
const ENTITY = /^(solid|face|edge|point)-\d+$/;
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function target(raw: unknown, side: string): RuleTarget {
  if (!record(raw)) throw new Error(`"${side}" must name a part or an entity id.`);
  if (text(raw.lost)) return { lost: raw.lost };
  if (text(raw.part)) return { part: raw.part.trim(), ...(text(raw.partId) ? { partId: raw.partId } : {}) };
  if (text(raw.id) && ENTITY.test(raw.id)) return { id: raw.id };
  throw new Error(`"${side}" must name a part, or an id such as face-3 or solid-0.`);
}

/** Throws the reason a rule cannot be stored. */
export function validateRule(raw: unknown): DesignRule {
  if (!record(raw)) throw new Error("A design rule must be an object.");
  const unknown = Object.keys(raw).find((k) => !KEYS.includes(k));
  if (unknown) throw new Error(`A design rule has no "${unknown}".`);
  if (!text(raw.name) || raw.name.trim().length > 128) throw new Error("A design rule needs a name of at most 128 characters.");
  if (!RULE_QUANTITIES.includes(raw.quantity as RuleQuantity)) throw new Error(`A design rule limits ${RULE_QUANTITIES.join(", ")}, not ${JSON.stringify(raw.quantity)}.`);
  const quantity = raw.quantity as RuleQuantity, pair = quantity === "distance" || quantity === "gap";
  for (const k of ["min", "max"]) if (raw[k] !== undefined && (typeof raw[k] !== "number" || !Number.isFinite(raw[k]))) throw new Error(`"${k}" must be a number.`);
  const min = raw.min as number | undefined, max = raw.max as number | undefined;
  if (min === undefined && max === undefined) throw new Error("Give the rule a lowest value, a highest value, or both.");
  if (min !== undefined && max !== undefined && min > max) throw new Error(`The lowest value (${min}) is above the highest (${max}).`);
  if (pair && (raw.a === undefined || raw.b === undefined)) throw new Error(`A ${quantity} needs two things to measure between.`);
  if (!pair && raw.b !== undefined) throw new Error(`A ${quantity} is of one Part or of the whole model.`);
  const a = raw.a === undefined ? undefined : target(raw.a, "a");
  if (!pair && a?.id !== undefined && !a.id.startsWith("solid-")) throw new Error(`Only a solid has a ${quantity}, not ${a.id}.`);
  return {
    name: raw.name.trim(),
    quantity,
    ...(a ? { a } : {}),
    ...(pair ? { b: target(raw.b, "b") } : {}),
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  };
}

/** Tolerant parse of the sidecar's list: what does not read is left out, and the last of two equal names wins. */
export function validateRules(raw: unknown): DesignRule[] {
  const byName = new Map<string, DesignRule>();
  for (const item of Array.isArray(raw) ? raw : []) {
    try {
      const rule = validateRule(item);
      byName.set(rule.name, rule);
    } catch { /* left out */ }
  }
  return [...byName.values()].slice(0, MAX_RULES);
}

/** The Part a target means. An id that is gone is never replaced by a Part of the same name. */
export const targetPart = (t: RuleTarget, parts: readonly Part[]): Part | undefined =>
  t.partId ? parts.find((p) => p.id === t.partId) : parts.find((p) => p.name === t.part);

export const describeTarget = (t: RuleTarget, parts: readonly Part[] = []): string =>
  t.lost ?? t.id ?? targetPart(t, parts)?.name ?? t.part ?? "?";

const number = (v: number): string => String(Number(v.toPrecision(6)));

export function describeRule(r: DesignRule, parts: readonly Part[] = []): string {
  const of = r.b ? `${r.quantity} between ${describeTarget(r.a!, parts)} and ${describeTarget(r.b, parts)}` : `${r.quantity} of ${r.a ? describeTarget(r.a, parts) : "the model"}`;
  const unit = RULE_UNITS[r.quantity];
  const limit = r.min !== undefined && r.max !== undefined ? `${number(r.min)} to ${number(r.max)} ${unit}` : r.min !== undefined ? `at least ${number(r.min)} ${unit}` : `at most ${number(r.max!)} ${unit}`;
  return `${of}: ${limit}`;
}

export const CLOSED = "They touch or overlap, and by how much cannot be read from these. Measure between two flat faces, or a hole and its shaft.";

/** Rounding of the kernel, so that a wall of exactly 5 passes "at least 5". */
const slack = (limit: number): number => 1e-7 + 1e-9 * Math.abs(limit);

export function judgeRule(rule: DesignRule, m: RuleMeasurement): RuleResult {
  const base = { name: rule.name, quantity: rule.quantity, ...(rule.min === undefined ? {} : { min: rule.min }), ...(rule.max === undefined ? {} : { max: rule.max }), ...m };
  if (m.value === undefined) return { ...base, status: "unchecked" };
  // A closed gap is zero or less. Only a limit above zero, or one that any such gap meets, can be judged.
  if (m.closed && ((rule.min !== undefined && rule.min <= 0) || (rule.max !== undefined && rule.max < 0))) return { ...base, status: "unchecked", reason: CLOSED };
  const low = rule.min !== undefined && m.value < rule.min - slack(rule.min), high = rule.max !== undefined && m.value > rule.max + slack(rule.max);
  return { ...base, status: low || high ? "broken" : "met" };
}

// ── Following entity ids through an edit ──────────────────────────────────

interface IdBag { volumes: string[]; surfaces: string[]; lines: string[]; points: string[] }
const FIELD: Record<string, keyof IdBag> = { solid: "volumes", face: "surfaces", edge: "lines", point: "points" };
const sides = (r: DesignRule): RuleTarget[] => [r.a, r.b].filter((t): t is RuleTarget => t?.id !== undefined);

/** One nameless Part per entity a rule names, so that the same matching moves both. */
export function ruleBags(rules: readonly DesignRule[]): Part[] {
  return rules.flatMap(sides).map((t) => {
    const bag: Part = { name: "", color: "#000000", volumes: [], surfaces: [], lines: [], points: [] };
    bag[FIELD[t.id!.split("-")[0]!]!].push(t.id!);
    return bag;
  });
}

/** Writes the moved ids back. A target without one keeps the name of what it lost. */
export function rulesFromBags(rules: readonly DesignRule[], bags: readonly IdBag[]): DesignRule[] {
  let next = 0;
  const moved = (t: RuleTarget): RuleTarget => {
    if (t.id === undefined) return t;
    const bag = bags[next++]!, id = [...bag.volumes, ...bag.surfaces, ...bag.lines, ...bag.points][0];
    return id === undefined ? { lost: t.id } : { id };
  };
  return rules.map((r) => ({ ...r, ...(r.a ? { a: moved(r.a) } : {}), ...(r.b ? { b: moved(r.b) } : {}) }));
}

/**
 * Parts for the id matching with the rules' entities behind them. `back` splits
 * the result again, and returns the very same lists when nothing moved.
 */
export function carryRules(parts: Part[], rules: DesignRule[]): { parts: Part[]; back(moved: Part[]): { parts: Part[]; rules: DesignRule[] } } {
  const bags = ruleBags(rules);
  if (!bags.length) return { parts, back: (moved) => ({ parts: moved, rules }) };
  const all = [...parts, ...bags];
  return { parts: all, back: (moved) => {
    if (moved === all) return { parts, rules };
    const own = moved.slice(0, parts.length);
    return { parts: own.every((p, i) => p === parts[i]) ? parts : own, rules: rulesFromBags(rules, moved.slice(parts.length)) };
  } };
}

/** Reads a target as a person writes it: an entity id, or the name or id of a Part. */
export function parseTarget(written: string, parts: readonly Part[]): RuleTarget {
  const t = written.trim();
  if (ENTITY.test(t)) return { id: t };
  const part = parts.find((p) => p.name === t) ?? parts.find((p) => p.id === t);
  if (!part) throw new Error(`There is no part "${t}". Name a part, or an id such as face-3.`);
  return { part: part.name, ...(part.id ? { partId: part.id } : {}) };
}

/** A rule as a form or an agent writes it, with its targets as text. */
export interface RuleDraft { quantity?: unknown; a?: string; b?: string; min?: number; max?: number }

export function ruleFromDraft(name: string, d: RuleDraft, parts: readonly Part[]): DesignRule {
  if (d.quantity === undefined) throw new Error(`Say what to measure: ${RULE_QUANTITIES.join(", ")}.`);
  return validateRule({
    name, quantity: d.quantity,
    ...(d.a === undefined ? {} : { a: parseTarget(d.a, parts) }),
    ...(d.b === undefined ? {} : { b: parseTarget(d.b, parts) }),
    ...(d.min === undefined ? {} : { min: d.min }),
    ...(d.max === undefined ? {} : { max: d.max }),
  });
}

/** What a tolerance analysis measures. Limits are optional there, so `limits` is empty without them. */
export function measurementFromDraft(d: RuleDraft, parts: readonly Part[]): { rule: DesignRule; limits: { min?: number; max?: number } } {
  if (d.min === undefined && d.max === undefined) return { rule: ruleFromDraft("analysis", { ...d, max: Number.MAX_VALUE }, parts), limits: {} };
  const rule = ruleFromDraft("analysis", d, parts);
  return { rule, limits: ruleLimits(rule) };
}

export const ruleLimits = ({ min, max }: DesignRule): { min?: number; max?: number } => ({ ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) });
