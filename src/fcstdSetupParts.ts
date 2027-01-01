import type { CsgColorGroup } from "./csgColorParts";
import type { FcstdCondition, FcstdMaterial } from "./fcstdFem";
import { conditionText } from "./statedCondition";

/**
 * The Parts a FreeCAD simulation set-up becomes: one per support, load or other
 * condition, named as its author named it. Materials go on the Parts that hold
 * their solids. Pure.
 */

/** Ids of this model, in the shape a Part stores them. */
export interface EntityIds { volumes: string[]; surfaces: string[]; lines: string[]; points: string[] }

export type SetupCondition = Omit<FcstdCondition, "references" | "points"> & {
  /** What each reference became, in the author's order. The last one of a contact or tie is its primary side. */
  on: EntityIds[];
  /** Why the condition has no entities although its author chose some. */
  unplaced?: string;
};
export type SetupMaterial = Omit<FcstdMaterial, "references"> & { on: EntityIds[]; unplaced?: string };
export interface FcstdSetup { name: string; conditions: SetupCondition[]; materials: SetupMaterial[] }

const COLORS = { fixed: "#4a90d9", loaded: "#e0533d", contact: "#9b59b6", other: "#d4a017", material: "#7f8c8d" } as const;

export function mergeIds(on: readonly EntityIds[]): EntityIds {
  const all = (k: keyof EntityIds): string[] => [...new Set(on.flatMap((o) => o[k]))];
  return { volumes: all("volumes"), surfaces: all("surfaces"), lines: all("lines"), points: all("points") };
}

/** `objects` are the groups of the document's visible objects; the result lists them first, with materials added. */
export function setupGroups(setups: readonly FcstdSetup[], objects: readonly CsgColorGroup[]): { groups: CsgColorGroup[]; warnings: string[] } {
  const groups: CsgColorGroup[] = objects.map((g) => ({ ...g }));
  const taken = new Set(groups.flatMap((g) => (g.name ? [g.name] : [])));
  const unique = (name: string): string => {
    let out = name;
    for (let n = 2; taken.has(out); n++) out = `${name} (${n})`;
    taken.add(out);
    return out;
  };
  const add = (name: string, color: string, ids: EntityIds, more: Partial<CsgColorGroup>): void => {
    groups.push({ name: unique(name), color, solidIds: ids.volumes, surfaces: ids.surfaces, lines: ids.lines, points: ids.points, ...more });
  };
  const everywhere: string[] = [], unplaced: string[] = [], off: string[] = [], noRole: string[] = [];

  for (const setup of setups) {
    // A material for named solids comes before one for "all the rest".
    for (const m of [...setup.materials].sort((a, b) => Number(b.on.length > 0) - Number(a.on.length > 0))) {
      if (m.unplaced) { unplaced.push(`"${m.name}" (material): ${m.unplaced}`); continue; }
      const what = { material: { name: m.name, ...(m.density ? { density: m.density } : {}), card: m.properties }, ...(m.density ? { density: m.density } : {}) };
      if (m.on.length === 0) {
        const rest = groups.filter((g) => g.solidIds.length > 0 && !g.material && objects.some((o) => o.name === g.name));
        rest.forEach((g) => Object.assign(g, what));
        if (rest.length === 0) everywhere.push(`"${m.name}" (material)`);
        continue;
      }
      const ids = mergeIds(m.on);
      const owners = groups.filter((g) => g.solidIds.length > 0 && g.solidIds.every((s) => ids.volumes.includes(s)));
      if (ids.surfaces.length + ids.lines.length + ids.points.length === 0 && new Set(owners.flatMap((g) => g.solidIds)).size === ids.volumes.length) owners.forEach((g) => Object.assign(g, what));
      else add(m.name, COLORS.material, ids, what);
    }
    for (const c of setup.conditions) {
      const stated = { kind: c.kind, values: c.values, ...(setups.length > 1 ? { analysis: setup.name } : {}) }, words = conditionText(c);
      if (c.suppressed) { off.push(`"${c.name}"`); continue; }
      if (c.unplaced) { unplaced.push(`"${c.name}" (${words}): ${c.unplaced}`); continue; }
      if (c.on.length === 0) { everywhere.push(`"${c.name}" (${words})`); continue; }
      const thickness = c.kind === "shell thickness" ? c.values.find((v) => v.name === "thickness")?.value : undefined;
      if ((c.kind === "contact" || c.kind === "tie") && c.on.length > 1) {
        const contact = c.kind === "contact";
        // FreeCAD's own rule: the last face chosen leads, the others follow.
        add(`${c.name} (primary)`, COLORS.contact, c.on[c.on.length - 1]!, { role: contact ? "contact-primary" : "interface", stated });
        add(`${c.name} (secondary)`, COLORS.contact, mergeIds(c.on.slice(0, -1)), { role: contact ? "contact-secondary" : "interface", stated });
        continue;
      }
      if (!c.role && thickness === undefined) noRole.push(`"${c.name}" (${c.kind})`);
      add(c.name, c.role === "fixed" ? COLORS.fixed : c.role === "loaded" ? COLORS.loaded : COLORS.other, mergeIds(c.on), {
        ...(c.role ? { role: c.role } : {}), ...(typeof thickness === "number" ? { thicknessMm: thickness } : {}), stated,
      });
    }
  }
  const list = (items: string[], sep = ", "): string => items.slice(0, 8).join(sep) + (items.length > 8 ? ` and ${items.length - 8} more` : "");
  const warnings: string[] = [];
  if (unplaced.length) warnings.push(`No Part was made for these conditions of the FreeCAD set-up: ${list(unplaced, "; ")}.`);
  if (everywhere.length) warnings.push(`These apply to the whole FreeCAD set-up and have no Part: ${list(everywhere)}.`);
  if (noRole.length) warnings.push(`These Parts come from FreeCAD conditions that no Part role describes: ${list(noRole)}.`);
  if (off.length) warnings.push(`Left out, because they are switched off in FreeCAD: ${list(off)}.`);
  if (setups.length > 1) warnings.push(`This document holds ${setups.length} FreeCAD analyses (${list(setups.map((s) => `"${s.name}"`))}). Their conditions are all here as Parts; use those of one analysis at a time.`);
  return { groups, warnings };
}
