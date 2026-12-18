/**
 * Shared resolver for a size-map file (roadmap "Size field from a previous
 * solution"): the file's points paired with one scalar `point_data` array,
 * read through meshio++ (`readSizeFieldSamples`), clamped to the run's
 * `sizeMin`/`sizeMax` bounds and hashed. One implementation serves both the
 * headless `generate_mesh`/`export_mesh` `sizeFieldFile` parameter and the FE
 * Mesh panel's "Size map" pick, so the two surfaces resolve identical samples.
 *
 * The resolved samples replace inline `options.sizeField` (two competing
 * fields in one Min list would silently average the caller's intent away) and
 * the caller persists the samples — not a path — in `.mesh.json`, so the
 * handoff manifest's `{samples, hash}` describes the effective samples.
 */
import * as path from "path";
import { createHash } from "node:crypto";
import { routeFile } from "./fileRouter";
import { SIZE_MAX_SENTINEL, type MeshOptions, type SizeFieldSample } from "./meshOptions";
import type { MeshioCompanion } from "./meshioService";

export interface SizeFieldFileFacts {
  path: string;
  field: string;
  samples: number;
  totalPoints: number;
  sha256: string;
}

export interface SizeFieldFileDeps {
  readBytes(filePath: string): Promise<Uint8Array>;
  resolveCompanions(filePath: string, meshioFormat: string, bytes: Uint8Array): Promise<MeshioCompanion[]>;
  readSizeFieldSamples(
    bytes: Uint8Array,
    meshioFormat: string,
    fieldName?: string,
    sourceName?: string,
    companions?: readonly MeshioCompanion[]
  ): Promise<{
    fieldName: string;
    totalPoints: number;
    samples: Array<{ point: [number, number, number]; size: number }>;
  }>;
}

/** The bounds/clamping subset of `MeshOptions` the resolver reads (and the `sizeField` slot it fills). */
export type SizeFieldBounds = Pick<MeshOptions, "sizeMin" | "sizeMax"> & Pick<MeshOptions, "sizeField">;

/**
 * Reads `file` into `options.sizeField` (clamped to `sizeMin`/`sizeMax`),
 * appending any clamping/downsampling/replacement notes to `warnings`.
 * Throws plain messages naming the bad path/format — callers wrap or surface them.
 */
export async function resolveSizeFieldFile(
  deps: SizeFieldFileDeps,
  file: { path: string; field?: string },
  options: SizeFieldBounds,
  warnings: string[]
): Promise<{ facts: SizeFieldFileFacts; samples: SizeFieldSample[] }> {
  const filePath = path.resolve(file.path);
  const route = routeFile(filePath);
  if (!route || route.strategy !== "meshio") {
    throw new Error(
      `sizeFieldFile "${file.path}" does not route as a meshio++ mesh format — a size map is a mesh file carrying one scalar point_data array (e.g. .vtk/.med/.msh).`
    );
  }
  if (route.format === "openfoam") {
    throw new Error(`sizeFieldFile "${file.path}" is an OpenFOAM case — meshio++ surfaces no point data for it; export the field to a plain mesh file first.`);
  }
  const bytes = await deps.readBytes(filePath);
  const companions = await deps.resolveCompanions(filePath, route.format, bytes);
  let result: Awaited<ReturnType<SizeFieldFileDeps["readSizeFieldSamples"]>>;
  try {
    result = await deps.readSizeFieldSamples(bytes, route.format, file.field, path.basename(filePath), companions);
  } catch (err) {
    throw new Error(`sizeFieldFile "${file.path}": ${(err as Error).message ?? String(err)}`);
  }
  if (options.sizeField && options.sizeField.length > 0) {
    warnings.push("sizeFieldFile replaces the inline options.sizeField samples for this run (the file's field wins).");
  }
  const lo = options.sizeMin > 0 ? options.sizeMin : 0;
  const hi = options.sizeMax !== SIZE_MAX_SENTINEL ? options.sizeMax : Infinity;
  let clamped = 0;
  const samples = result.samples.map((s) => {
    const size = Math.min(Math.max(s.size, lo), hi);
    if (size !== s.size) clamped++;
    return { point: s.point, size };
  });
  if (clamped > 0) warnings.push(`sizeFieldFile: ${clamped} sample size(s) clamped to [${lo || "0"}, ${hi === Infinity ? "sizeMax" : hi}].`);
  if (result.samples.length < result.totalPoints) {
    warnings.push(`sizeFieldFile: ${result.samples.length} of ${result.totalPoints} points carry a usable size (downsampled/skipped non-finite).`);
  }
  options.sizeField = samples;
  return {
    facts: {
      path: filePath,
      field: result.fieldName,
      samples: samples.length,
      totalPoints: result.totalPoints,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
    samples,
  };
}
