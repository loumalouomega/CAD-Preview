/** What the model's Parts add to a drawing sheet, one reading for the MCP tool and the form. Pure. */

import type { Part } from "./protocol";

export interface SheetPartOptions {
  partHatches?: Array<{ volumes: string[]; material?: string }>;
  partsList?: Array<{ name: string; volumes: string[]; surfaces: string[]; material?: string }>;
  balloonView?: string;
  warnings: string[];
}

export function sheetPartOptions(
  settings: { partHatching: boolean; partsList: boolean; balloonView?: string; sections: unknown[]; viewSections: unknown[] },
  parts: Part[],
  brep: boolean
): SheetPartOptions {
  const out: SheetPartOptions = { warnings: [] };
  const material = (p: Part) => (p.material ? { material: p.material.name } : {});
  if (settings.partHatching) {
    if (!brep) out.warnings.push("Hatching by Part needs a B-rep source — this mesh source keeps one hatch.");
    else if (settings.sections.length === 0 && settings.viewSections.length === 0) out.warnings.push("Hatching by Part changes only section cuts, and this sheet has none.");
    else out.partHatches = parts.filter((p) => p.volumes.length > 0).map((p) => ({ volumes: p.volumes, ...material(p) }));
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
