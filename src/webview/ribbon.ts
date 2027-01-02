/**
 * The ribbon command strip — the pure half (roadmap "Ribbon command strip").
 * DOM-free and `three`-free so it unit-tests headless; `ribbonStrip.ts` owns
 * the DOM and only calls into this module.
 *
 * The strip adds NO feature surface. Every button is one of three things, all
 * of which already exist:
 *  - an **op** — `opCatalog.ts`'s `PanelOpId`, opening the same form the
 *    Edits panel's button opens (the Model tab is GENERATED from the catalog,
 *    so a new op button is on the strip with no second list);
 *  - a **click** — a toolbar/menu element, clicked exactly as the user would;
 *  - a **panel** — a sidebar section, expanded and scrolled into view.
 *
 * Each section shows its everyday commands; the rest (`more`) sit behind the
 * arrow beside the section's name and can be pinned (`kkss-common/ribbonTools`). While
 * the strip is shown it replaces the floating toolbar, so every command there
 * must have an item here or live in an adopted control ({@link RIBBON_ADOPTED})
 * or in the Select menu, which moves to the tab row.
 *
 * `ribbon.test.ts` locks the single-source rule: every catalog op is reachable
 * from some tab, every op button has a form (an icon and a catalog entry), and
 * every click target exists in `viewerBodyHtml()`.
 */
import type { ToolbarIconId } from "../toolbarIcons";
import type { UiGlyphId } from "../uiGlyphs";
import { OP_CATALOG, type CatalogCategory, type PanelOpId } from "./opCatalog";
import { DEFAULT_RIBBON_TAB, RIBBON_TABS, type RibbonTabId } from "./ribbonTabs";

// ── Tabs ────────────────────────────────────────────────────────────────────

export { RIBBON_TABS, RIBBON_TAB_LABELS, DEFAULT_RIBBON_TAB, sanitizeRibbonTab, type RibbonTabId } from "./ribbonTabs";

// ── Items ───────────────────────────────────────────────────────────────────

/** Which existing icon a button draws. No icon is ever generated for the strip. */
export type RibbonIcon =
  | { kind: "op"; id: PanelOpId }
  | { kind: "toolbar"; id: ToolbarIconId }
  | { kind: "glyph"; id: UiGlyphId }
  /** The target sidebar section's own header icon. */
  | { kind: "panel" }
  /** Text only (the label stands alone). */
  | { kind: "none" };

/** What a button does. */
export type RibbonTarget =
  | { type: "op"; opId: PanelOpId }
  /** `selector` is clicked as the user would; `.click()` works inside a closed dropdown. */
  | { type: "click"; selector: string }
  /** A sidebar section id (`COLLAPSIBLE_PANELS`), expanded and scrolled into view. */
  | { type: "panel"; panelId: string };

export interface RibbonItem {
  /** Stable, unique across every tab (`op:fillet`, `click:grid`, `panel:mass-panel`). */
  id: string;
  label: string;
  title: string;
  target: RibbonTarget;
  icon: RibbonIcon;
  /** Greyed out for mesh sources — op items derive it from the catalog. */
  brepOnly?: boolean;
  /** The button mirrors an on/off state of its target (`aria-pressed`). */
  toggle?: boolean;
  /** Behind the section's arrow unless pinned or the full bar is chosen. */
  more?: boolean;
  /** Heading inside the section's list (an op's catalog category). */
  section?: string;
}

export interface RibbonGroup {
  title: string;
  items: RibbonItem[];
  /** Titles of the groups this one replaced, when it merges several. */
  from?: readonly string[];
}

const click = (key: string, label: string, title: string, selector: string, icon: RibbonIcon, toggle = false): RibbonItem => ({
  id: `click:${key}`, label, title, target: { type: "click", selector }, icon, ...(toggle ? { toggle: true } : {}),
});
const panel = (panelId: string, label: string, title: string, idSuffix = ""): RibbonItem => ({
  id: `panel:${panelId}${idSuffix}`, label, title, target: { type: "panel", panelId }, icon: { kind: "panel" },
});
/** Marks items as extras: listed behind the section's arrow. */
const more = (...items: RibbonItem[]): RibbonItem[] => items.map((i) => ({ ...i, more: true }));
const tb = (id: ToolbarIconId): RibbonIcon => ({ kind: "toolbar", id });
const gl = (id: UiGlyphId): RibbonIcon => ({ kind: "glyph", id });

// ── Model tab: generated from the op catalog ────────────────────────────────

type CatalogKey = keyof typeof OP_CATALOG;

/**
 * The six Model sections. `parts` are the catalog categories a section gathers
 * (their titles head its list); `bar` names the everyday ops, in bar order.
 * Every other op of those categories is an extra.
 */
const MODEL_SECTIONS: readonly {
  title: string;
  parts: readonly { from: CatalogKey; title: string; as?: string }[];
  bar: readonly PanelOpId[];
}[] = [
  { title: "Primitives", parts: [{ from: "geometry3d", title: "Primitives" }], bar: ["addBox", "addCylinder", "addSphere"] },
  {
    title: "Sketch",
    parts: [
      { from: "geometry2d", title: "Wireframe" },
      { from: "geometry2d", title: "Curves" },
      { from: "geometry2d", title: "Sketch profiles", as: "Sketch" },
      { from: "geometry2d", title: "Build from selection", as: "Build (2D)" },
      { from: "geometry3d", title: "Build from selection", as: "Build (3D)" },
    ],
    bar: ["addLine", "addRectangleProfile", "addCircleProfile"],
  },
  {
    title: "Features",
    parts: [{ from: "edit", title: "Features" }, { from: "geometry3d", title: "Holes" }],
    bar: ["extrude", "revolve", "addHole"],
  },
  {
    title: "Modify",
    parts: [{ from: "edit", title: "Refine" }, { from: "edit", title: "Modify" }],
    bar: ["fillet", "chamfer", "shell"],
  },
  { title: "Combine", parts: [{ from: "edit", title: "Boolean" }], bar: ["booleanUnion", "booleanSubtract", "booleanIntersect"] },
  {
    title: "Arrange",
    parts: [{ from: "edit", title: "Transform" }, { from: "edit", title: "Assembly" }],
    bar: ["translate", "rotate", "patternLinear"],
  },
];

function opItems(cat: CatalogCategory, section: string): RibbonItem[] {
  return cat.ops.map((o) => ({
    id: `op:${o.id}`,
    label: o.label,
    title: o.key ? `${o.label} (${o.key} with single-key commands on)` : o.label,
    target: { type: "op" as const, opId: o.id },
    icon: { kind: "op" as const, id: o.id },
    section,
    ...(o.brepOnly ? { brepOnly: true } : {}),
  }));
}

/** The Model tab's groups, built from the catalog — never a hand-kept op list. */
export function modelGroups(): RibbonGroup[] {
  const used = new Set<CatalogCategory>();
  const groups: RibbonGroup[] = MODEL_SECTIONS.map((spec) => {
    const items: RibbonItem[] = [];
    const from: string[] = [];
    for (const part of spec.parts) {
      const cat = OP_CATALOG[part.from].find((c) => c.title === part.title);
      if (!cat) continue;
      used.add(cat);
      from.push(part.as ?? part.title);
      items.push(...opItems(cat, part.as ?? part.title));
      if (part.as === "Sketch") {
        // NACA airfoil flows emit sketch ops (splines + loft).
        items.push(
          { ...click("naca-section", "NACA Section", "Insert a NACA four-digit airfoil section as two sketch splines", "#menu-naca", tb("open")), section: "Sketch" },
          { ...click("wing-sections", "Wing", "Loft a tapered wing from NACA section stations", "#menu-wing", tb("open")), section: "Sketch" },
        );
      }
    }
    if (spec.title === "Sketch") {
      from.push("Import");
      items.push(
        { ...click("import-svg", "Import SVG", "Import an SVG file's paths as standalone sketch polylines", "#menu-import-svg", tb("open")), section: "Import" },
        { ...click("import-dxf", "Import DXF", "Import a DXF file's entities as standalone sketch primitives", "#menu-import-dxf", tb("open")), section: "Import" },
      );
    }
    const rank = (i: RibbonItem) => (i.target.type === "op" ? spec.bar.indexOf(i.target.opId) : -1);
    const bar = items.filter((i) => rank(i) >= 0).sort((a, b) => rank(a) - rank(b));
    return { title: spec.title, items: [...bar, ...more(...items.filter((i) => rank(i) < 0))], from };
  });
  // A category added to the catalog later gets its own section instead of vanishing from the strip.
  for (const key of ["geometry3d", "edit", "geometry2d"] as const) {
    for (const cat of OP_CATALOG[key]) {
      if (used.has(cat)) continue;
      const title = `${cat.title}${key === "geometry2d" ? " (2D)" : ""}`;
      groups.push({ title, items: opItems(cat, title).map((i, n) => (n < 3 ? i : { ...i, more: true })) });
    }
  }
  return groups;
}

// ── The non-op actions ──────────────────────────────────────────────────────

const VIEW_GROUPS: RibbonGroup[] = [
  {
    title: "Navigate",
    items: [
      click("fit", "Fit", "Fit the model to the view", "#fit", tb("fit")),
      click("select-zoom", "Zoom to selection", "Frame the current selection", "#select-zoom", tb("view")),
      ...more(
        click("view-reset", "Reset", "Reset to the default view", "#view-reset", gl("rotateCcw")),
        click("tree-toggle", "Tree", "Toggle the component tree (assemblies)", "#tree-toggle", gl("gitFork")),
        click("browser-toggle", "Browser", "Show the Browser in the sidebar: one tree over bodies, features, Parts, layers and views", "#browser-toggle", gl("gitFork"), true),
      ),
    ],
  },
  {
    title: "Display",
    items: [
      click("mode-shaded", "Shaded", "Shaded: normal lit faces", '.display-mode-btn[data-mode="shaded"]', tb("shaded"), true),
      click("mode-wireframe", "Wire", "Wireframe: faces rendered as a mesh of lines", '.display-mode-btn[data-mode="wireframe"]', tb("wireframe"), true),
      click("mode-xray", "X-Ray", "X-Ray: translucent faces, edges visible through them", '.display-mode-btn[data-mode="xray"]', tb("xray"), true),
      ...more(
        click("mode-hiddenLines", "Hidden", "Hidden lines: occluded edges shown faintly", '.display-mode-btn[data-mode="hiddenLines"]', tb("hiddenLines"), true),
        click("mode-flat", "Flat", "Flat: unlit constant-colour faces", '.display-mode-btn[data-mode="flat"]', tb("flat"), true),
        click("mode-geometry", "Geometry", "Geometry: points, edges, faces and solids as distinct primitives", '.display-mode-btn[data-mode="geometry"]', tb("edges"), true),
        click("mode-zebra", "Zebra", "Zebra: reflection stripes to judge surface continuity", '.display-mode-btn[data-mode="zebra"]', tb("shaded"), true),
      ),
    ],
  },
  {
    title: "Show",
    items: [
      click("grid", "Grid", "Toggle the grid and axis helpers", "#grid", tb("grid"), true),
      click("edges", "Edges", "Toggle edge visibility", "#edges", tb("edges"), true),
      ...more(
        click("ortho", "Projection", "Toggle orthographic / perspective projection", "#vc-ortho", gl("cube")),
        click("hide-smooth-edges", "Hide smooth edges", "Hide tangent patch-seam edges, keeping genuine feature edges", "#hide-smooth-edges", tb("edges"), true),
        click("hide-detail-edges", "Hide detail edges", "Hide straight edges between small faces, keeping hole rims", "#hide-detail-edges", tb("edges"), true),
        click("role-glyphs", "Role glyphs", "Show simulation role glyphs on Parts", "#role-glyphs", gl("eye"), true),
        click("snap-grid", "Snap to grid", "Snap Transform Gizmo drags to a grid spacing", "#snap-grid", tb("grid"), true),
        click("snap-points", "Snap to points", "Snap Transform Gizmo drags to nearby existing points", "#snap-points", tb("point"), true),
      ),
    ],
  },
  {
    title: "Layout",
    items: [
      click("layout-1x1", "1×1", "Single view", '.layout-btn[data-layout="1x1"]', tb("layout1x1"), true),
      click("layout-1x2", "1×2", "Two side-by-side views", '.layout-btn[data-layout="1x2"]', tb("layout1x2"), true),
      click("layout-2x2", "2×2", "Four views on a 2×2 grid", '.layout-btn[data-layout="2x2"]', tb("layout2x2"), true),
      ...more(
        click("layout-2x1", "2×1", "Two stacked views", '.layout-btn[data-layout="2x1"]', tb("layout2x1"), true),
        click("link-cameras", "Link cameras", "Share camera orientation across all open CAD Preview tabs", "#link-cameras", tb("view"), true),
      ),
    ],
  },
  {
    title: "Markup",
    from: ["Pick & mark"],
    items: [
      click("markup-toggle", "Markup", "Toggle markup mode", "#markup-toggle", tb("markup"), true),
      ...more(
        click("markup-undo", "Undo stroke", "Undo the last markup stroke", "#markup-undo", tb("undo")),
        click("markup-redo", "Redo stroke", "Redo the last markup stroke", "#markup-redo", tb("redo")),
        click("markup-clear", "Clear markup", "Clear all markup strokes", "#markup-clear", tb("clear")),
      ),
    ],
  },
  {
    title: "Capture",
    from: ["Pick & mark"],
    items: [
      click("screenshot", "Screenshot", "Save the current view as a PNG", "#screenshot", tb("screenshot")),
      ...more(
        click("record-turntable", "Record turntable", "Record a 360° turntable as a WebM movie; click again to stop early", "#record-turntable", tb("screenshot"), true),
        click("record-explode", "Record exploded view", "Record the exploded view opening as a WebM movie (preview only)", "#record-explode", tb("screenshot"), true),
        click("record-config-sweep", "Record configurations", "Record a sweep through the document's configurations as a WebM movie", "#record-config-sweep", tb("screenshot"), true),
      ),
    ],
  },
];

const INSPECT_GROUPS: RibbonGroup[] = [
  {
    title: "Measure",
    items: [
      click("measure-toggle", "Measure", "Toggle measure mode", "#measure-toggle", tb("measure"), true),
      click("tool-distance", "Distance", "Distance between two picks", '.measure-tool-btn[data-tool="distance"]', tb("distance"), true),
      click("tool-angle", "Angle", "Angle between two picks", '.measure-tool-btn[data-tool="angle"]', tb("angle"), true),
      ...more(
        click("tool-edgeLength", "Length", "Length of a picked edge", '.measure-tool-btn[data-tool="edgeLength"]', tb("edgeLength"), true),
        click("tool-radius", "Radius", "Radius of a picked arc", '.measure-tool-btn[data-tool="radius"]', tb("radius"), true),
        click("measure-clear", "Clear", "Clear the current measurement", "#measure-clear", tb("clear")),
      ),
    ],
  },
  {
    title: "Analysis",
    items: [
      panel("mass-panel", "Mass Properties", "Volume, area, mass and centre of mass"),
      panel("clash-panel", "Clash", "Check Parts for overlap and clearance"),
      panel("assembly-panel", "Assembly Steps", "Can a part come out, in what order do the parts come off, and exploded views"),
      panel("rules-panel", "Design Rules", "Limits on mass, volume, distance and gaps, and how tolerances add up"),
      panel("brep-health-panel", "B-rep Health", "Validity check on the edited model"),
      ...more(
        panel("draft-panel", "Draft", "Draft and undercut analysis along a pull direction"),
        panel("curvature-panel", "Curvature", "Principal-curvature colour map and minimum radius per face"),
        panel("sheet-panel", "Sheet metal", "Develop a folded part's flat pattern at your K-factor"),
        panel("symmetry-panel", "Symmetry", "Find exact symmetry planes through the centre of mass"),
        panel("printability-panel", "Printability", "Overhang, wall thickness and build-plate fit"),
        panel("passages-panel", "Passages", "Annular gaps and slots against the mesh size"),
        panel("primitives-panel", "Primitives", "Recognise boxes, spheres, cylinders, cones and tori"),
      ),
    ],
  },
];

const MESH_GROUPS: RibbonGroup[] = [
  {
    title: "Repair",
    items: [panel("repair-panel", "Repair Mesh", "Find holes, flipped and broken faces and repair them into a new STL")],
  },
  {
    title: "FE mesh",
    items: [
      click("meshing-toggle", "FE Mesh", "Toggle the FE mesh overlay", "#meshing-toggle", tb("feMesh"), true),
      panel("meshing-panel", "Mesh settings", "Open the FE Mesh panel: generate, quality, export"),
    ],
  },
  {
    title: "Repair & fit",
    items: [
      panel("mesh-health-panel", "Mesh Health", "Can this mesh be closed into a valid B-rep solid?"),
      ...more(
        panel("region-fit-panel", "Region fit", "Fit a plane, cylinder or sphere to a mesh region"),
      ),
    ],
  },
  {
    title: "Surface",
    items: [panel("surface-tools-panel", "Surface Tools", "Project a mesh to the CAD surface, grow prism layers")],
  },
];

const EXPORT_GROUPS: RibbonGroup[] = [
  {
    title: "Model",
    from: ["Model", "Bundle"],
    items: [
      click("menu-save", "Save", "Save parts/edits/mesh sidecars now", "#menu-save", tb("save")),
      click("menu-saveas", "Save As", "Export the model to a new file/format", "#menu-saveas", tb("saveAs")),
      click("menu-export", "Export", "Export the model to a new file/format", "#menu-export", tb("export")),
      ...more(
        click("menu-save-preprocess", "Save preprocess", "Bundle the CAD file and its sidecars into one .zip", "#menu-save-preprocess", tb("save")),
        click("menu-load-preprocess", "Load preprocess", "Restore a CAD file and its sidecars from a .zip", "#menu-load-preprocess", tb("open")),
      ),
    ],
  },
  {
    title: "Drawings",
    items: [
      click("menu-export-sheet", "Drawing sheet", "Export a drafting sheet: front, top, right and iso views with a title block", "#menu-export-sheet", tb("export")),
      ...more(
        click("menu-export-svg", "SVG outline", "Export a 2D silhouette as an SVG drawing", "#menu-export-svg", tb("export")),
        click("menu-export-dxf", "DXF outline", "Export a 2D silhouette as a DXF drawing", "#menu-export-dxf", tb("export")),
        click("menu-export-drawing", "Drawing", "Export a technical drawing with hidden-line removal", "#menu-export-drawing", tb("export")),
      ),
    ],
  },
  {
    title: "Mesh",
    items: [panel("meshing-panel", "FE mesh export", "Open the FE Mesh panel: pick a format and export", "#export")],
  },
];

/** Every tab's groups, in display order. Built on demand (the Model tab reads the live catalog). */
export function ribbonGroups(tab: RibbonTabId): RibbonGroup[] {
  switch (tab) {
    case "view": return VIEW_GROUPS;
    case "model": return modelGroups();
    case "inspect": return INSPECT_GROUPS;
    case "mesh": return MESH_GROUPS;
    case "export": return EXPORT_GROUPS;
  }
}

/**
 * Controls that are more than one button (a list, a form, a colour). While the
 * strip is shown the element itself moves to the end of the named section's
 * list, and goes back to its toolbar menu when the strip is hidden.
 */
export const RIBBON_ADOPTED: readonly { tab: RibbonTabId; group: string; id: string }[] = [
  { tab: "view", group: "Navigate", id: "bookmark-group" },
  { tab: "view", group: "Markup", id: "markup-tool" },
  { tab: "view", group: "Markup", id: "markup-color-field" },
  { tab: "inspect", group: "Measure", id: "annotations-list" },
  { tab: "inspect", group: "Measure", id: "step-pmi-section" },
];

/** Every item of every tab, flattened. */
export function allRibbonItems(): { tab: RibbonTabId; group: string; item: RibbonItem }[] {
  return RIBBON_TABS.flatMap((tab) => ribbonGroups(tab).flatMap((g) => g.items.map((item) => ({ tab, group: g.title, item }))));
}

/** The ops reachable from the strip — the reachability set `ribbon.test.ts` compares to the catalog. */
export function ribbonOpIds(): Set<PanelOpId> {
  const out = new Set<PanelOpId>();
  for (const { item } of allRibbonItems()) if (item.target.type === "op") out.add(item.target.opId);
  return out;
}

// ── Overflow planning ───────────────────────────────────────────────────────

/**
 * Decides how many leading items stay on the strip when it is too narrow.
 *
 * @param rights  each item's right edge, measured from the strip's left edge, in order
 * @param groupStart  `true` at the first item of each group
 * @param available  the strip's usable width
 * @param moreWidth  the width the ▸ button needs (reserved once anything overflows)
 * @returns the count of items kept visible; the rest belong in the overflow menu
 *
 * Everything fits → all items. Otherwise the longest prefix that fits beside
 * the ▸ button, backed off to a group boundary so a group is never split across
 * the strip and the menu — unless the FIRST group alone is wider than the strip,
 * where splitting it beats showing nothing.
 */
export function planOverflow(rights: readonly number[], groupStart: readonly boolean[], available: number, moreWidth: number): number {
  const n = rights.length;
  if (n === 0 || rights[n - 1] <= available) return n;
  const limit = available - moreWidth;
  let keep = 0;
  while (keep < n && rights[keep] <= limit) keep++;
  if (keep === 0 || keep === n) return keep;
  if (groupStart[keep]) return keep;
  for (let i = keep - 1; i > 0; i--) if (groupStart[i]) return i;
  return keep;
}

// ── Persisted state ─────────────────────────────────────────────────────────

/** The ribbon's slice of `ViewState` — all additive, all display-only. */
export interface RibbonState {
  tab: RibbonTabId;
  /** Labels hidden (icons only). */
  compact: boolean;
  /** The Edits panel's op button grid is expanded (default: collapsed, the strip covers it). */
  editsGridOpen: boolean;
  /** The whole strip is hidden (the menubar's Ribbon button brings it back). */
  hidden: boolean;
}

export const DEFAULT_RIBBON_STATE: Readonly<RibbonState> = Object.freeze({
  tab: DEFAULT_RIBBON_TAB,
  compact: false,
  editsGridOpen: false,
  hidden: false,
});
