/**
 * Exploded views: named, ordered steps that each move some parts along a
 * direction. They ride the parts sidecar beside poses, joints and design rules
 * and never move the model: the 3D preview and the drawing sheet move a copy.
 * Pure (no kernel, DOM or vscode).
 */
import { carryRules, describeTarget, parseTarget, targetPart, type DesignRule, type RuleTarget } from "./designRules";
import type { Vec3 } from "./editOps";
import type { PlanStep } from "./disassembly";
import type { Part } from "./protocol";

export interface ExplodedStep {
  name?: string;
  /** Parts and single solids that move together. */
  move: RuleTarget[];
  /** Unit vector in model axes. */
  direction: Vec3;
  /** How far, mm. */
  distance: number;
}

export interface ExplodedView {
  name: string;
  /** Played in this order, each on top of what the earlier ones moved. */
  steps: ExplodedStep[];
}

export const MAX_EXPLODED_VIEWS = 50;
export const MAX_EXPLODED_STEPS = 200;

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const nameOf = (raw: unknown, what: string): string => {
  if (!text(raw) || raw.trim().length > 128) throw new Error(`${what} needs a name of at most 128 characters.`);
  return raw.trim();
};

function mover(raw: unknown): RuleTarget {
  if (record(raw)) {
    if (text(raw.lost)) return { lost: raw.lost };
    if (text(raw.part)) return { part: raw.part.trim(), ...(text(raw.partId) ? { partId: raw.partId } : {}) };
    if (text(raw.id) && /^solid-\d+$/.test(raw.id)) return { id: raw.id };
  }
  throw new Error("A step moves parts, or solids such as solid-3.");
}

function step(raw: unknown, i: number): ExplodedStep {
  const where = `Step ${i + 1}`;
  if (!record(raw)) throw new Error(`${where} must be an object.`);
  const d = raw.direction;
  if (!Array.isArray(d) || d.length !== 3 || !d.every((x) => typeof x === "number" && Number.isFinite(x)) || Math.hypot(...d) < 1e-9) throw new Error(`${where} needs a direction of three numbers that are not all 0.`);
  if (typeof raw.distance !== "number" || !Number.isFinite(raw.distance) || raw.distance <= 0) throw new Error(`${where} needs a distance above 0.`);
  if (!Array.isArray(raw.move) || raw.move.length === 0) throw new Error(`${where} moves nothing.`);
  const size = Math.hypot(...(d as Vec3));
  return { ...(text(raw.name) ? { name: nameOf(raw.name, where) } : {}), move: raw.move.map(mover), direction: d.map((x: number) => x / size) as Vec3, distance: raw.distance };
}

/** Throws the reason a view cannot be stored. */
export function validateExplodedView(raw: unknown): ExplodedView {
  if (!record(raw)) throw new Error("An exploded view must be an object.");
  const name = nameOf(raw.name, "An exploded view");
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) throw new Error("An exploded view needs at least one step.");
  if (raw.steps.length > MAX_EXPLODED_STEPS) throw new Error(`An exploded view holds at most ${MAX_EXPLODED_STEPS} steps.`);
  return { name, steps: raw.steps.map(step) };
}

/** Tolerant parse of the sidecar's list: what does not read is left out, and the last of two equal names wins. */
export function validateExplodedViews(raw: unknown): ExplodedView[] {
  const byName = new Map<string, ExplodedView>();
  for (const item of Array.isArray(raw) ? raw : []) {
    try {
      const view = validateExplodedView(item);
      byName.set(view.name, view);
    } catch { /* left out */ }
  }
  return [...byName.values()].slice(0, MAX_EXPLODED_VIEWS);
}

/** "+Z", "-x", "−Y" or three numbers. */
export function parseDirection(raw: unknown): Vec3 {
  const m = typeof raw === "string" ? /^\s*([+\-−]?)\s*([xyz])\s*$/i.exec(raw) : null;
  if (m) return ["x", "y", "z"].map((a) => (a === m[2]!.toLowerCase() ? (m[1] === "" || m[1] === "+" ? 1 : -1) : 0)) as Vec3;
  const list = typeof raw === "string" ? raw.replace(/[()[\]]/g, " ").trim().split(/[\s,;]+/).map(Number) : raw;
  if (Array.isArray(list) && list.length === 3 && list.every((x) => typeof x === "number" && Number.isFinite(x)) && Math.hypot(...(list as Vec3)) > 1e-9) return list as Vec3;
  throw new Error(`"${String(raw)}" is no direction. Write +X, −Z, or three numbers such as 0, 0, 1.`);
}

/** A step as a form or an agent writes it, with its parts as text. */
export interface StepDraft { name?: string; parts: string[]; direction: unknown; distance: number }

export function viewFromDraft(name: string, steps: readonly StepDraft[], parts: readonly Part[]): ExplodedView {
  return validateExplodedView({
    name,
    steps: (Array.isArray(steps) ? steps : []).map((s, i) => {
      const move = (Array.isArray(s?.parts) ? s.parts : []).map((p: unknown) => parseTarget(String(p), parts));
      const other = move.find((t: RuleTarget) => t.id !== undefined && !t.id.startsWith("solid-"));
      if (other) throw new Error(`Step ${i + 1}: only parts and solids can move, not ${other.id}.`);
      return { ...(s.name === undefined ? {} : { name: s.name }), move, direction: parseDirection(s.direction), distance: s.distance };
    }),
  });
}

export interface ExplodedMoves {
  /** For each solid that moves, its moves in order. */
  moves: Map<string, Vec3[]>;
  /** The solids that move as one, for one trail line and one label each. */
  groups: Array<{ name: string; solids: string[] }>;
  /** What could not be moved, in words. */
  skipped: string[];
}

/** What a view does to the solids with `played` steps of it done: all by default, and 1.5 is halfway through the second. */
export function explodedMoves(view: ExplodedView, parts: readonly Part[], played = view.steps.length): ExplodedMoves {
  const out: ExplodedMoves = { moves: new Map(), groups: [], skipped: [] };
  view.steps.slice(0, Math.max(0, Math.ceil(played))).forEach((s, i) => {
    const far = s.distance * Math.min(1, played - i);
    const title = s.name ? `Step ${i + 1} (${s.name})` : `Step ${i + 1}`, moved = new Set<string>();
    for (const t of s.move) {
      const part = t.part === undefined ? undefined : targetPart(t, parts), name = describeTarget(t, parts);
      if (t.lost || (t.part !== undefined && !part)) { out.skipped.push(`${title}: "${name}" is no longer in the model.`); continue; }
      const solids = part ? part.volumes : [t.id!];
      if (!solids.length) { out.skipped.push(`${title}: the part "${name}" has no solids.`); continue; }
      if (!out.groups.some((g) => g.name === name)) out.groups.push({ name, solids: [...solids] });
      for (const id of solids) {
        if (moved.has(id)) continue;
        moved.add(id);
        out.moves.set(id, [...(out.moves.get(id) ?? []), s.direction.map((x) => x * far) as Vec3]);
      }
    }
  });
  return out;
}

export const total = (moves: readonly Vec3[]): Vec3 => moves.reduce<Vec3>((s, m) => [s[0] + m[0], s[1] + m[1], s[2] + m[2]], [0, 0, 0]);

/**
 * Parts for the id matching with the entities of the design rules and of the
 * exploded views behind them, so that one pass moves all of them.
 */
export function carryStored(parts: Part[], rules: DesignRule[], views: ExplodedView[]): { parts: Part[]; back(moved: Part[]): { parts: Part[]; rules: DesignRule[]; views: ExplodedView[] } } {
  const targets = views.flatMap((v) => v.steps.flatMap((s) => s.move.filter((t) => t.id !== undefined)));
  const carried = carryRules(parts, targets.length ? [...rules, ...targets.map((a): DesignRule => ({ name: "", quantity: "volume", a }))] : rules);
  return { parts: carried.parts, back: (moved) => {
    const back = carried.back(moved);
    if (!targets.length) return { ...back, views };
    const ids = back.rules.slice(rules.length).map((r) => r.a!), same = ids.every((t, i) => t.id === targets[i]!.id);
    let next = 0;
    return {
      parts: back.parts,
      rules: back.rules.slice(0, rules.length),
      views: same ? views : views.map((v) => ({ ...v, steps: v.steps.map((s) => ({ ...s, move: s.move.map((t) => (t.id === undefined ? t : ids[next++]!)) })) })),
    };
  } };
}

const unitId = (p: Part): string => p.id ?? p.name;

/** What moves as one: each Part that has solids. The kernel adds the solids that are in no Part. */
export const unitsOf = (parts: readonly Part[]): Array<{ id: string; name: string; solids: string[] }> =>
  parts.filter((p) => p.volumes.length > 0).map((p) => ({ id: unitId(p), name: p.name, solids: p.volumes }));

/** The unit that a person calls by the name of a Part or by a solid. A solid of a Part stands for the Part. */
export function unitNamed(raw: string, parts: readonly Part[]): string {
  const t = parseTarget(raw, parts), part = t.id === undefined ? targetPart(t, parts) : parts.find((p) => p.volumes.includes(t.id!));
  if (part && !part.volumes.length) throw new Error(`The part "${part.name}" has no solids.`);
  if (!part && !t.id?.startsWith("solid-")) throw new Error(`Only parts and solids can move, not ${raw}.`);
  return part ? unitId(part) : t.id!;
}

/** A planned step with its parts as a stored one names them. */
export const stepFromPlan = (s: PlanStep, parts: readonly Part[]): ExplodedStep => ({
  move: s.ids.map((id) => { const p = parts.find((q) => unitId(q) === id); return p ? { part: p.name, ...(p.id ? { partId: p.id } : {}) } : { id }; }),
  direction: s.direction,
  distance: s.distance,
});

/** A stored step with its parts by name, as an agent reads and writes it. */
export const describeStep = (s: ExplodedStep, parts: readonly Part[]): StepDraft => ({
  ...(s.name ? { name: s.name } : {}), parts: s.move.map((t) => describeTarget(t, parts)), direction: s.direction, distance: s.distance,
});

export function describeView(v: ExplodedView, parts: readonly Part[]): { name: string; steps: StepDraft[]; missing: string[] } {
  return {
    name: v.name,
    steps: v.steps.map((s) => describeStep(s, parts)),
    missing: explodedMoves(v, parts).skipped,
  };
}
