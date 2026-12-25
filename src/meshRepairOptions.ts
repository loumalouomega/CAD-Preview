// The options of the surface repair ladder and their sanitizer. Pure (no
// meshio++, no Node), so the webview, the host and the MCP server share one
// definition; `meshRepairService.ts` turns them into meshio++'s `repairLadder`
// options.

export interface MeshRepairOptions {
  /** Close holes of any size (default: meshio++'s limit of a tenth of the bounding-box diagonal). */
  closeLargeHoles?: boolean;
  /** Also split self-intersections (slower; default off). */
  resolveSelfIntersections?: boolean;
  /** Drop tiny floating pieces (default off). */
  removeIslands?: boolean;
  /** How a hole is filled (default `curved`). */
  fillStyle?: "fan" | "flat" | "curved";
  /** What to do when the rounds leave defects: wrap the bad places (`local`) or the whole surface (`full`). Default `none`. */
  fallback?: "none" | "local" | "full";
  /** Weld distance as a fraction of the bounding-box diagonal (meshio++ default 1e-9). */
  weldTolerance?: number;
}

const FILL_STYLES = ["fan", "flat", "curved"] as const;
const FALLBACKS = ["none", "local", "full"] as const;

/**
 * Keeps only the known, well-typed fields of an options bag that came over a
 * message boundary. An unknown or ill-typed field is dropped, never forwarded
 * (meshio++ itself rejects unknown keys).
 */
export function sanitizeMeshRepairOptions(raw: unknown): MeshRepairOptions {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: MeshRepairOptions = {};
  if (typeof o.closeLargeHoles === "boolean") out.closeLargeHoles = o.closeLargeHoles;
  if (typeof o.resolveSelfIntersections === "boolean") out.resolveSelfIntersections = o.resolveSelfIntersections;
  if (typeof o.removeIslands === "boolean") out.removeIslands = o.removeIslands;
  if (typeof o.fillStyle === "string" && (FILL_STYLES as readonly string[]).includes(o.fillStyle)) out.fillStyle = o.fillStyle as MeshRepairOptions["fillStyle"];
  if (typeof o.fallback === "string" && (FALLBACKS as readonly string[]).includes(o.fallback)) out.fallback = o.fallback as MeshRepairOptions["fallback"];
  if (typeof o.weldTolerance === "number" && Number.isFinite(o.weldTolerance) && o.weldTolerance >= 0) out.weldTolerance = o.weldTolerance;
  return out;
}
