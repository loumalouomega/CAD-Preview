/** What the model's Parts add to a drawing sheet, one reading for the MCP tool and the form. Pure. */

import { chooseHatches, type HatchFileInput } from "./hatchFile";
import type { HatchPattern } from "./sectionHatch";
import type { Part } from "./protocol";

export interface SheetPartOptions {
  partHatches?: Array<{ volumes: string[]; material?: string; hatch?: HatchPattern }>;
  /** Set when every solid gets its own hatch, not only those with a pattern of their own. */
  hatchesDiffer?: boolean;
  /** The pattern from a file for every cut without one of its own. */
  cutHatch?: HatchPattern;
  partsList?: Array<{ name: string; volumes: string[]; surfaces: string[]; material?: string }>;
  balloonView?: string;
  warnings: string[];
}

export function sheetPartOptions(
  settings: { partHatching: boolean; hatchPatterns?: HatchFileInput; partsList: boolean; balloonView?: string; sections: unknown[]; viewSections: unknown[] },
  parts: Part[],
  brep: boolean,
  /** The text of `hatchPatterns.file`. */
  hatchText = ""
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
  return out;
}
