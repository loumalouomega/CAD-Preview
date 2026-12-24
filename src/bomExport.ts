/**
 * Pure, vscode/WASM-free BOM serialization types (roadmap item "BOM export
 * from Parts", closed) — split out of `massProperties.ts` for the same reason
 * every other pure/impure pair in this codebase is split (`partsSidecar.ts`/
 * `partsStore.ts` et al): `mcpTools.ts` must stay importable under vitest
 * with no `.wasm` anywhere in its graph, and it needs {@link bomTsv} as a
 * VALUE, while `massProperties.ts` hosts the OCCT-touching {@link computeBom}
 * half. Kept here rather than duplicating the row shape in two files.
 */

import { originText } from "./partOrigins";
import type { PartOrigin } from "./protocol";

export interface BomRow {
  name: string;
  color: string;
  /** Entity counts as AUTHORED on the part — surfaces/lines/points never
   * contribute to volume/area here; they are listed so the row is a complete
   * picture of what the part claims. */
  solidCount: number;
  surfaceCount: number;
  lineCount: number;
  pointCount: number;
  /** SUM of member solids' INDIVIDUAL volumes — deliberately sum-of-parts,
   * NOT the combined-solid volume: two overlapping members count their
   * overlap twice. That is the BOM/procurement convention (each instance is
   * material you'd order), and it avoids a per-part boolean entirely.
   * `null` when no member resolved to a real solid. */
  volume: number | null;
  area: number | null;
  /** The Part's density in g/cm³, or `null` when none is set. */
  density: number | null;
  /** Sum-of-parts mass in grams (`volume` × `density`); `null` when the Part has no density or no member resolved — never `0`. */
  mass: number | null;
  /** `volumes` ids that didn't resolve in the current (post-edit-replay)
   * shape — same graceful drop-and-report convention as every other
   * unresolved-id path. */
  unresolvedIds: string[];
  /** Stated origins of the part (`partOrigins.ts`); the table shows "unknown" where none states a value. */
  origins?: PartOrigin[];
}

/**
 * Tab-separated BOM serialization — the ready-to-paste spreadsheet handoff
 * (the "Copy BOM" tab-separated convention this feature was mined from).
 * Numbers are rounded to 4 decimal places only HERE (display), never in
 * {@link BomRow} itself; an unmeasurable row leaves the numeric cell empty
 * rather than writing a misleading `0`. A row from an older host may omit the
 * density/mass keys entirely, so `undefined` is empty too, never a throw.
 */
export function bomTsv(rows: BomRow[]): string {
  const fmt = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) ? "" : String(Number(n.toFixed(4))));
  const header = ["Name", "Solids", "Surfaces", "Lines", "Points", "Volume_mm3", "Area_mm2", "Density_g_cm3", "Mass_g", "Unresolved", "Source", "Author", "Licence"];
  const lines = rows.map((r) =>
    [
      r.name,
      String(r.solidCount),
      String(r.surfaceCount),
      String(r.lineCount),
      String(r.pointCount),
      fmt(r.volume),
      fmt(r.area),
      fmt(r.density),
      fmt(r.mass),
      r.unresolvedIds.join(","),
      originText(r.origins ?? [], "source"),
      originText(r.origins ?? [], "author"),
      originText(r.origins ?? [], "licence"),
    ].join("\t")
  );
  return [header.join("\t"), ...lines].join("\n");
}
