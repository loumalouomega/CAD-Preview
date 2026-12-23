/**
 * The cross-document defaults sourced from VS Code's `cadPreview.*` settings
 * (`contributes.configuration` in `package.json`) — pure and `vscode`-free so
 * it unit-tests headless, mirroring `meshOptions.ts`'s parse-vs-store split.
 * `provider.ts` reads the raw `workspace.getConfiguration("cadPreview")`
 * object and passes it through {@link normalizeViewerDefaults} before
 * sending it to the webview. These are only ever *initial* state for a newly
 * opened document — per-document choices (sidecar values, the toolbar Grid
 * toggle) always win once set; see `doc/extension-host-api.md`.
 */

export type MeshSizePreset = "coarse" | "medium" | "fine";
export type UpAxis = "y" | "z";
export type RibbonCommands = "essential" | "full";
import { normalizeNavigationPreset, type NavigationPreset } from "./navigationPresets";
import { DEFAULT_TESSELLATION_QUALITY, normalizeTessellationQuality, type TessellationQuality } from "./tessellationQuality";

export interface ViewerDefaults {
  background: string; // CSS hex color
  meshSizePreset: MeshSizePreset;
  showGridAndAxes: boolean;
  upAxis: UpAxis;
  /** `cadPreview.singleKeyCommands`: opt-in single-letter op shortcuts and Shift+R repeat. */
  singleKeyCommands: boolean;
  /** `cadPreview.navigationPreset`: how the mouse buttons map to orbit / pan / zoom. */
  navigationPreset: NavigationPreset;
  /** `cadPreview.ribbon`: whether the ribbon starts visible (a per-document choice in the sidecar wins). */
  ribbon: boolean;
  /** `cadPreview.ribbonCommands`: everyday commands on the ribbon, or all of them. */
  ribbonCommands: RibbonCommands;
  /** `cadPreview.tessellationQuality`: B-rep display tessellation density. */
  tessellationQuality: TessellationQuality;
  /** `cadPreview.keymap`: optional command-id -> key overrides for single-key shortcuts. */
  keymap: Record<string, string>;
}

export const DEFAULT_VIEWER_DEFAULTS: ViewerDefaults = {
  background: "#1e1e1e",
  meshSizePreset: "medium",
  showGridAndAxes: true,
  upAxis: "y",
  singleKeyCommands: false,
  navigationPreset: "default",
  ribbon: false,
  ribbonCommands: "essential",
  tessellationQuality: DEFAULT_TESSELLATION_QUALITY,
  keymap: {},
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function normalizeKeymap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

/**
 * Validates a raw `workspace.getConfiguration("cadPreview")` snapshot into a
 * clean {@link ViewerDefaults}. Same tolerance-gate style as
 * `validateMeshOptions`: each field individually falls back to its default
 * rather than rejecting the whole object.
 */
export function normalizeViewerDefaults(raw: unknown): ViewerDefaults {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const background =
    typeof o.background === "string" && HEX_COLOR_RE.test(o.background)
      ? o.background
      : DEFAULT_VIEWER_DEFAULTS.background;

  const meshSizePreset: MeshSizePreset =
    o.meshSizePreset === "coarse" || o.meshSizePreset === "medium" || o.meshSizePreset === "fine"
      ? o.meshSizePreset
      : DEFAULT_VIEWER_DEFAULTS.meshSizePreset;

  const showGridAndAxes =
    typeof o.showGridAndAxes === "boolean" ? o.showGridAndAxes : DEFAULT_VIEWER_DEFAULTS.showGridAndAxes;

  const upAxis: UpAxis = o.upAxis === "y" || o.upAxis === "z" ? o.upAxis : DEFAULT_VIEWER_DEFAULTS.upAxis;

  const singleKeyCommands =
    typeof o.singleKeyCommands === "boolean" ? o.singleKeyCommands : DEFAULT_VIEWER_DEFAULTS.singleKeyCommands;

  const ribbon = typeof o.ribbon === "boolean" ? o.ribbon : DEFAULT_VIEWER_DEFAULTS.ribbon;

  return {
    background,
    meshSizePreset,
    showGridAndAxes,
    upAxis,
    singleKeyCommands,
    navigationPreset: normalizeNavigationPreset(o.navigationPreset),
    ribbon,
    ribbonCommands: o.ribbonCommands === "full" ? "full" : DEFAULT_VIEWER_DEFAULTS.ribbonCommands,
    tessellationQuality: normalizeTessellationQuality(o.tessellationQuality),
    keymap: normalizeKeymap(o.keymap),
  };
}
