/** What the model's Parts add to a drawing sheet, one reading for the MCP tool and the form. Pure. */

import { chooseHatches, type HatchFileInput } from "./hatchFile";
import { explodedMoves, type ExplodedView } from "./explodedViews";
import type { ExplodedSheetView } from "./explodedDrawing";
import type { HatchPattern } from "./sectionHatch";
import type { LayerDrawSubset } from "./layersSidecar";
import type { Part } from "./protocol";
import type { ResolvedSheetSettings } from "./sheetSettings";
import type { DrawingSheetOptions } from "./svgSilhouetteHost";

export interface SheetPartOptions {
  partHatches?: Array<{ volumes: string[]; material?: string; hatch?: HatchPattern }>;
  /** Set when every solid gets its own hatch, not only those with a pattern of their own. */
  hatchesDiffer?: boolean;
  /** The pattern from a file for every cut without one of its own. */
  cutHatch?: HatchPattern;
  partsList?: Array<{ name: string; volumes: string[]; surfaces: string[]; material?: string }>;
  balloonView?: string;
  /** What each pulled-apart sheet view moves. */
  exploded?: Array<{ view: string; exploded: ExplodedSheetView }>;
  warnings: string[];
}

export function sheetPartOptions(
  settings: { partHatching: boolean; hatchPatterns?: HatchFileInput; partsList: boolean; balloonView?: string; sections: unknown[]; viewSections: unknown[]; exploded?: ResolvedSheetSettings["exploded"] },
  parts: Part[],
  brep: boolean,
  /** The text of `hatchPatterns.file`. */
  hatchText = "",
  /** The exploded views of the model. */
  stored: readonly ExplodedView[] = []
): SheetPartOptions {
  const out: SheetPartOptions = { warnings: [] };
  const material = (p: Part) => (p.material ? { material: p.material.name } : {});
  const solid = parts.filter((p) => p.volumes.length > 0);
  const file = settings.hatchPatterns ? chooseHatches(settings.hatchPatterns, hatchText, solid.map((p) => ({ name: p.name, ...material(p) }))) : undefined;
  const byPart = settings.partHatching || file?.byPart === true;
  if (byPart || file) {
    const cut = settings.sections.length > 0 || settings.viewSections.length > 0;
    if (!cut) out.warnings.push("Hatching by Part and hatch patterns change only section cuts, and this sheet has none.");
    else {
      out.warnings.push(...(file?.warnings ?? []));
      const rest = file?.of();
      if (rest) out.cutHatch = rest;
      if (byPart && !brep) out.warnings.push("Hatching by Part needs a B-rep source — this mesh source keeps one hatch.");
      else if (byPart) {
        out.hatchesDiffer = settings.partHatching;
        out.partHatches = solid.map((p) => {
          const hatch = file?.of({ name: p.name, ...material(p) });
          return { volumes: p.volumes, ...material(p), ...(hatch ? { hatch } : {}) };
        });
      }
    }
  }
  if (settings.partsList) {
    if (!brep) out.warnings.push("A parts list needs a B-rep source — this mesh source has none.");
    else if (parts.length === 0) out.warnings.push("The model has no Parts, so there is no parts list: name its solids as Parts first.");
    else {
      out.partsList = parts.map((p) => ({ name: p.name, volumes: p.volumes, surfaces: p.surfaces, ...material(p) }));
      if (settings.balloonView) out.balloonView = settings.balloonView;
    }
  }
  const pulled = (settings.exploded ?? []).flatMap(({ view, name, step }) => {
    const found = stored.find((v) => v.name === name);
    if (!found) {
      out.warnings.push(`The model has no exploded view "${name}"${stored.length ? ` — it has: ${stored.map((v) => v.name).join(", ")}` : ""}. View "${view}" is drawn assembled.`);
      return [];
    }
    const upTo = Math.min(step ?? found.steps.length, found.steps.length), { moves, groups, skipped } = explodedMoves(found, parts, upTo);
    out.warnings.push(...skipped.map((w) => `Exploded view "${name}", ${w[0]!.toLowerCase()}${w.slice(1)}`));
    if (moves.size === 0) return [];
    return [{ view, exploded: { label: upTo < found.steps.length ? `${name}, step ${upTo}` : name, moves: [...moves].map(([solid, by]) => ({ solid, by })), groups } }];
  });
  if (pulled.length > 0) out.exploded = pulled;
  return out;
}

/** True when the settings draw something from the model's Parts, so that the caller has to read them. */
export const needsParts = (settings: ResolvedSheetSettings): boolean =>
  settings.partHatching || settings.partsList || settings.exploded.length > 0 || settings.hatchPatterns?.use !== undefined;

/** The kernel's options for a sheet. The caller adds the annotations and the date. */
export function sheetExportOptions(settings: ResolvedSheetSettings, fromParts: SheetPartOptions, layerFilter?: LayerDrawSubset[]): Omit<DrawingSheetOptions, "annotations" | "date"> {
  return {
    views: settings.views.map((view) => {
      const cut = settings.viewSections.find((s) => s.view === view.name), pulled = fromParts.exploded?.find((e) => e.view === view.name);
      return { ...view, ...(cut ? { sectionPlane: { origin: cut.origin, normal: cut.normal, flip: cut.flip } } : {}), ...(pulled ? { exploded: pulled.exploded } : {}) };
    }),
    sections: settings.sections,
    ...(settings.detailViews.length > 0 ? { detailViews: settings.detailViews } : {}),
    ...(settings.breaks.length > 0 ? { breaks: settings.breaks } : {}),
    format: settings.format,
    paper: settings.paper,
    projection: settings.projection,
    scale: settings.scale,
    ...(layerFilter ? { layerFilter } : {}),
    ...(settings.holeCallouts ? { holeCallouts: true } : {}),
    ...(settings.holeDimensions.length > 0 ? { holeDimensions: settings.holeDimensions } : {}),
    ...(fromParts.partHatches ? { partHatches: fromParts.partHatches, hatchesDiffer: fromParts.hatchesDiffer } : {}),
    ...(fromParts.cutHatch ? { cutHatch: fromParts.cutHatch } : {}),
    ...(fromParts.partsList ? { partsList: fromParts.partsList } : {}),
    ...(fromParts.balloonView ? { balloonView: fromParts.balloonView } : {}),
    title: settings.title,
    fields: settings.fields,
  };
}
