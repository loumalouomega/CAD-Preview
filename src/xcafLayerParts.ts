/**
 * STEP layers/materials → Parts (roadmap "Read PMI, layers, materials and
 * colours from STEP", layers/materials increment) — the pure half.
 *
 * The kernel reader (`xcafLayerRead.ts`) walks an XCAF document and correlates
 * each shape label's layers/material against the plain read's `solid-N` /
 * `face-N` ids geometrically (bbox centre + measure, never sub-shape order —
 * the `xcafColours.ts` precedent), returning plain facts. This module turns
 * those facts into `Part`s and is shared by the interactive host
 * (`provider.ts`) and the headless server (`mcpTools.ts`), so both surfaces
 * auto-create byte-identical Parts for the same file.
 *
 * Rules (the `.csg` colour-Parts precedent, `csgColorParts.ts`): one Part per
 * STEP layer, plus one per material for shapes that carry a material but no
 * layer. A Part's density is set only when every density-bearing solid in it
 * agrees; a material name is resolved only when the density matches exactly
 * one material in the file's materials table (the kernel cannot name a shape's
 * material directly — `GetMaterial`'s ref-double out-param is dead in this
 * binding, probed 2026-12-14). Shapes with neither layer nor material get no
 * Part — inventing a default would make Parts appear the model never asked for.
 */

import type { Vec3 } from "./editOps";
import type { Part } from "./protocol";
import { MATERIALS, densityForMaterial, validateDensity } from "./materialDensity";
import { clean } from "./untrustedText";

/** One geometric signature (bbox centre + measure) — the correlation currency. */
export interface XcafSig {
  centre: Vec3;
  area: number;
}

export interface XcafMaterialFact {
  name: string;
  /** Density converted to g/cm³, when the file's declared unit is understood. */
  densityGcm3?: number;
}

export interface XcafSolidFact {
  solidId: string;
  layers: string[];
  /** Material density in g/cm³ (the kernel's `GetDensityForShape` returns g/mm³; ×1000). */
  densityGcm3?: number;
}

export interface XcafFaceFact {
  faceId: string;
  layers: string[];
}

export interface XcafLayerFactsReport {
  solids: XcafSolidFact[];
  faces: XcafFaceFact[];
  /** Every layer name in the file, even ones no shape correlated to. */
  layerNames: string[];
  /** The file's materials table (name + converted density), for name matching. */
  materials: XcafMaterialFact[];
  /** XCAF shape labels carrying layers/a material whose faces matched nothing. */
  unmatchedShapes: number;
}

/**
 * Matches each probe signature to the nearest real signature: centre within
 * `1e-3 × diagonal`, area within 0.1 % (+ tiny absolute floor). Returns one
 * real index (or -1) per probe, in probe order. Pure — shared by the kernel
 * reader's face/solid correlation and unit-tested directly.
 */
export function matchSigIndices(real: readonly XcafSig[], probe: readonly XcafSig[], diagonal: number): number[] {
  const tol = Math.max(1e-9, 1e-3 * diagonal);
  return probe.map((s) => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < real.length; i++) {
      const f = real[i];
      const d = Math.hypot(f.centre[0] - s.centre[0], f.centre[1] - s.centre[1], f.centre[2] - s.centre[2]);
      if (d > tol) continue;
      if (Math.abs(f.area - s.area) > 1e-3 * Math.max(f.area, s.area) + 1e-9) continue;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  });
}

/**
 * Converts a declared material density to g/cm³ for the units STEP/XCAF files
 * actually write. Unknown units return `undefined` (the density then carries
 * no name and no conversion anywhere — never guessed).
 */
export function densityToGcm3(raw: number, densName: string | undefined): number | undefined {
  if (!Number.isFinite(raw) || raw <= 0) return undefined;
  switch ((densName ?? "").trim().toLowerCase().replace(/\s+/g, "")) {
    case "g/cm3":
    case "g/cm³":
    case "":
      return raw;
    case "kg/m3":
      return raw / 1000;
    case "g/mm3":
    case "g/mm³":
      return raw * 1000;
    case "kg/cm3":
    case "kg/cm³":
      return raw * 1000;
    case "lb/inch3":
    case "lb/in3":
      return raw * 27.6799047;
    default:
      return undefined;
  }
}

/** Two densities agree when their relative difference is within float noise. */
function densitiesAgree(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

interface PartDraft {
  /** Grouping key (layer name, or `mat:` material identity). */
  key: string;
  /** Raw display-name source (layer name / material name); `undefined` for density-only groups. */
  rawName?: string;
  volumes: Set<string>;
  surfaces: Set<string>;
  densities: number[];
  materialNames: Set<string>;
}

function densityKey(d: number): string {
  return Number(d.toPrecision(6)).toString();
}

/**
 * Builds one Part per STEP layer (plus one per material for layer-less shapes)
 * from correlated XCAF facts. Pure and caller-decides-persistence: callers only
 * invoke this into a still-empty parts sidecar on an unedited document (ids
 * renumber under ops), mirroring `buildPartsFromCsgColors`.
 *
 * `palette` is the same colour cycle manual Part creation uses
 * (`webview/partsModel.ts`'s `PALETTE`, host-importable there too); a Part whose
 * material is a bundled handbook material takes that material's suggested
 * colour instead.
 */
export function buildPartsFromXcafFacts(
  report: XcafLayerFactsReport,
  palette: readonly string[]
): { parts: Part[]; warnings: string[] } {
  const drafts = new Map<string, PartDraft>();
  const draftFor = (key: string, rawName?: string): PartDraft => {
    let d = drafts.get(key);
    if (!d) {
      d = { key, rawName, volumes: new Set(), surfaces: new Set(), densities: [], materialNames: new Set() };
      drafts.set(key, d);
    }
    return d;
  };

  // Resolve a solid's material name by density match against the file's
  // materials table — only when exactly one material names that density.
  const materialNameFor = (density: number): string | undefined => {
    const hits = report.materials.filter((m) => m.densityGcm3 !== undefined && densitiesAgree(m.densityGcm3, density));
    const names = [...new Set(hits.map((m) => m.name))];
    return names.length === 1 ? names[0] : undefined;
  };

  for (const solid of report.solids) {
    const density = validateDensity(solid.densityGcm3);
    const matName = density !== undefined ? materialNameFor(density) : undefined;
    if (solid.layers.length > 0) {
      for (const layer of solid.layers) {
        const d = draftFor(`layer:${layer}`, layer);
        d.volumes.add(solid.solidId);
        if (density !== undefined) d.densities.push(density);
        if (matName !== undefined) d.materialNames.add(matName);
      }
    } else if (density !== undefined) {
      const d = draftFor(matName !== undefined ? `mat:${matName}` : `density:${densityKey(density)}`, matName);
      d.volumes.add(solid.solidId);
      d.densities.push(density);
      if (matName !== undefined) d.materialNames.add(matName);
    }
  }
  for (const face of report.faces) {
    for (const layer of face.layers) {
      draftFor(`layer:${layer}`, layer).surfaces.add(face.faceId);
    }
  }

  const warnings: string[] = [];
  const usedNames = new Set<string>();
  const parts: Part[] = [];
  let partIndex = 0;
  for (const d of drafts.values()) {
    let name = d.rawName !== undefined ? clean(d.rawName, 64) : "";
    if (name === "") {
      const only = d.densities.length === 1 ? densityKey(d.densities[0]) : undefined;
      name = only !== undefined ? `Material ${only} g/cm³` : `Layer ${partIndex + 1}`;
    }
    let displayName = name;
    for (let n = 2; usedNames.has(displayName); n++) displayName = `${name} (${n})`;
    usedNames.add(displayName);

    // One distinct density (within float noise) sets the Part's density;
    // disagreement is reported on the draft's future warnings, never averaged.
    let density: number | undefined;
    if (d.densities.length > 0) {
      const first = d.densities[0];
      if (d.densities.every((x) => densitiesAgree(x, first))) {
        density = Number(first.toPrecision(6));
      } else {
        const seen = [...new Set(d.densities.map(densityKey))].join(", ");
        warnings.push(`Part "${displayName}": its solids carry different material densities (${seen} g/cm³) — no density was set.`);
      }
    }
    const matNames = [...d.materialNames];
    const materialName = matNames.length === 1 ? matNames[0] : undefined;

    let color = palette.length > 0 ? palette[partIndex % palette.length] : "#888888";
    if (materialName !== undefined && densityForMaterial(materialName) !== undefined) {
      const key = materialName.trim().toLowerCase().replace("aluminum", "aluminium");
      const bundled = MATERIALS.find((m) => m.name === key);
      if (bundled) color = bundled.color;
    }

    const part: Part = {
      name: displayName,
      color,
      volumes: [...d.volumes],
      surfaces: [...d.surfaces],
      lines: [],
      points: [],
      ...(density !== undefined ? { density } : {}),
      ...(materialName !== undefined ? { material: { name: clean(materialName, 64), ...(density !== undefined ? { density } : {}) } } : {}),
    };
    parts.push(part);
    partIndex++;
  }
  return { parts, warnings };
}

/**
 * The note `load_model`/the panel attach when Parts were auto-created from
 * STEP layers/materials, stating the limits plainly.
 */
export function xcafLayerPartsNote(count: number, unmatchedShapes: number): string {
  const base = `Created ${count} Part(s) from STEP layers/materials.`;
  return unmatchedShapes > 0
    ? `${base} ${unmatchedShapes} layered/materialled shape(s) could not be matched to the model and were skipped.`
    : base;
}
