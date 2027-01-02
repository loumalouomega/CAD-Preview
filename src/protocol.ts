import type { PartsRevision } from "./partsRevision";
import type { CadFormat } from "./fileRouter";
import type { QualityGateResult } from "./meshQualityGate";
import type { EditOp } from "./editOps";
import type { ParamVariable } from "./editVariables";
import type { Configuration } from "./configurations";
import type { MeshOptions, MeshGrading, MeshStructured, MeshBoundaryLayer, MeshSwept, MeshEngine, OctreeStats, OctreeMeshStats, MeshCadStats, MeshioppStats, SizeFieldSample } from "./meshOptions";
import type { MeshExportFormatId } from "./meshExportFormats";
import type { ViewerDefaults } from "./viewerDefaults";
import type { MassProperties } from "./massProperties";
import type { QualitySummary } from "./meshQuality";
import type { BoundaryLayerAchieved } from "./boundaryLayerMeasurement";
import type { DisplayUnit } from "./lengthUnits";
import type { KernelState } from "./kernelActivity";
import type { EntityFacts, ExactMeasureKind, ExactMeasureResult, InterferenceResult, InterferencePairResult } from "./entityFacts";
import type { DisplayMode, ZebraSettings } from "./webview/displayMode";
import type { ClipBoxState, ClipPlaneState } from "./webview/clipping";
import type { PaneLayoutId } from "./webview/viewerPanes";
import type { StandardPart } from "./stepPartsService";
import type { MeshHealthReport } from "./meshHeal";
import type { MeshDiagnosis, MeshRepairResult } from "./meshRepairService";
import type { MeshRepairOptions } from "./meshRepairOptions";

/** What the Repair panel shows after a repair: `MeshRepairResult` without the bytes, plus where they were saved. */
export type MeshRepairReport = Omit<MeshRepairResult, "stlBytes"> & { savedTo: string };
import type { MeshRegionFit } from "./fitMapping";
import type { PrimitiveReport } from "./primitiveReport";
import type { BrepHealthReport } from "./brepHealthReport";
import type { PassageReport } from "./passageAnalysis";
import type { SmallFeatureReport } from "./smallFeatures";
import type { InterfaceReport } from "./interfaces";
import type { Axis, PrintabilityReport } from "./printability";
import type { DraftReport } from "./draftAnalysis";
import type { DeviationReport } from "./meshDeviation";
import type { MeshioOpSpec } from "./meshioOps";
import type { BomRow } from "./bomExport";
import type { MeshSweepRun } from "./meshSweep";
import type { HoleTableRow } from "./holeTable";
import type { DrawingSymbol, SymbolTool } from "./drawingSymbols";
import type { AnnotatedTolerance } from "./toleranceBand";
import type { SelectorQuery } from "./selectorQuery";
import type { ScadParameter, ScadValue } from "./scadParams";
import type { SketchSolveReport, SketchDragRequest } from "./sketchSolver";
import type { SketchCreateRequest } from "./sketchCreate";
import type { NamedPose } from "./poseTransforms";
import type { Joint } from "./joints";
import type { DesignRule, RuleQuantity, RuleResult } from "./designRules";
import type { ExplodedStep, ExplodedView } from "./explodedViews";
import type { PlanReport, RemovalReport } from "./disassemblyHost";
import type { ToleranceReport } from "./toleranceAnalysis";

export type { EditOp } from "./editOps";
export type { ParamVariable } from "./editVariables";

/** A node in the model component tree sent from host → webview. */
export interface TreeNode {
  id: string;
  label: string;
  faceCount?: number;
  children?: TreeNode[];
}

/** One face's geometry encoded as base64 strings for JSON-safe transfer. */
export interface EncodedMesh {
  positions: string; // base64 Float32Array
  indices: string;   // base64 Uint32Array
  groupId: string;   // parent solid id this face belongs to
  faceId: string;    // stable per-face entity id (e.g. "face-3")
}

/** One edge's polyline encoded as base64 for JSON-safe transfer. */
export interface EncodedEdge {
  positions: string; // base64 Float32Array — consecutive points form a polyline
  edgeId: string;    // stable per-edge entity id (e.g. "edge-12")
  /** `true` for a tangent patch-seam continuation rather than a real feature
   * edge (roadmap "Display-edge classification, as a flag", closed) — the
   * webview decides what to do with this (e.g. a "Hide smooth edges" toggle),
   * never the host: dropping an edge server-side would renumber `edge-N`. */
  smooth: boolean;
  /** `true` for a straight edge between two small faces (fillet-band seams on
   * analytic bodies) — host-classified display metadata for the opt-in "Hide
   * detail edges" toggle (roadmap "Optional small-detail edge suppression");
   * never a filter, so `edge-N` enumeration is unchanged. */
  detail: boolean;
  /** The solid it outlines, in a model with several. */
  solid?: string;
}

/** One vertex's position encoded as base64 for JSON-safe transfer. */
export interface EncodedPoint {
  position: string; // base64 Float32Array, length 3 (x, y, z) — same encoding convention as meshes/edges
  pointId: string;  // stable per-point entity id (e.g. "point-4")
  /** The solid it is a corner of, in a model with several. */
  solid?: string;
}

/** The kind of geometric entity a part assignment refers to. */
export type EntityType = "volume" | "surface" | "line" | "point";

/**
 * A user-defined named part (FEM sub-model-part / group). Holds the ids of the
 * entities assigned to it, split by kind. Persisted in the JSON sidecar.
 */
export interface Part {
  /**
   * Stable identity (roadmap "Part rename and delete events"): minted once
   * at creation, never reused or changed by a rename — so embedders can tell
   * a rename from a delete+add. Absent on pre-id sidecars until the part is
   * next written by a tool that mints it; name remains the fallback key.
   */
  id?: string;
  /** Who made it and under what licence (`partOrigins.ts`); absent means unknown. */
  origins?: PartOrigin[];
  name: string;
  color: string;       // CSS hex, e.g. "#ff8800"
  volumes: string[];   // solid ids
  surfaces: string[];  // face ids
  lines: string[];     // edge ids
  points: string[];    // point (vertex) ids
  meshSize?: number;   // optional Gmsh target element size for local refinement
  /** Optional material density in g/cm³ (roadmap "Per-Part material density"); BOM mass and `get_mass_properties` mass read it. */
  density?: number;
  /**
   * Optional distance-graded sizing (roadmap "Boundary-layer and
   * distance-threshold mesh sizing", Phase 1): elements stay at `sizeAtWall`
   * within `distNear` of this part's own entities, grow linearly out to
   * `sizeFar` at `distFar`, and stay at `sizeFar` beyond that — a Gmsh
   * Distance+Threshold field pair, B-rep sources only (see
   * `gmshSizingFields.ts`). Distinct from `meshSize` (a flat `Constant`
   * field confined to the part's own entities): grading refines the space
   * AROUND the part, which is what a CFD/thermal mesh needs at a wall.
   */
  meshGrading?: MeshGrading;
  /**
   * Optional structured (transfinite) meshing divisions (roadmap "Structured meshing per Part"): every
   * meshed edge of this part's entities gets exactly `divisions` nodes, so a
   * regular region meshes as an exact mapped grid. B-rep sources only (same
   * gate as physical groups and `meshSize`); a count, never unit-converted.
   */
  meshStructured?: MeshStructured;
  /**
   * Optional anisotropic boundary layer (roadmap "Anisotropic boundary layers"): rows of thin,
   * geometrically growing elements along this part's wall **curves** (`lines`) on a
   * 2-D mesh — a Gmsh `BoundaryLayer` field. B-rep sources and `dimension: 2` only;
   * ignored (with a warning) on a 3-D generate. Lengths follow the model unit.
   */
  meshBoundaryLayer?: MeshBoundaryLayer;
  /**
   * Optional swept hexahedral meshing (roadmap "Swept hexahedral meshes"):
   * the Part's single solid is meshed as `layers` hexahedral layers swept
   * from its source face along its prism direction (B-rep, dimension 3,
   * gmsh engine only; a non-prismatic solid is refused by name).
   */
  meshSwept?: MeshSwept;
  /**
   * Optional re-executable selector (roadmap "Selector synthesis") naming
   * this part's surfaces without baking in positional ids. The `surfaces`
   * array stays as the synchronous last-good cache (annotation+cache, the
   * `exprs`/`planeId` precedent): every consumer keeps reading plain ids,
   * only the host resolver reads `selector` and overwrites the cache on an
   * oracle-clean re-resolution. `selectorOpKind` is the producing op's kind
   * at synthesis time — a positional `op` index silently repoints after an
   * op-list splice, so a kind mismatch freezes the cache with a warning
   * instead of resolving against the wrong op.
   */
  selector?: SelectorQuery;
  selectorOpKind?: string;
  /** Named material picked for simulation intent (name + property snapshot at pick time). */
  material?: PartMaterial;
  /** Simulation boundary/domain role from the closed list `PART_ROLES`. */
  role?: PartRole;
  /** Name (or id) of a local coordinate system from `<model>.planes.json`. */
  axes?: string;
  /** Optional shell/surface thickness in model millimetres (roadmap "Mid-surface extraction"):
   * auto-created mid-surface Parts carry their wall thickness here and the handoff
   * manifest writes it beside the Part for shell-property hand-off. Absent for solid Parts. */
  thicknessMm?: number;
  /** What the source file states about this Part, such as a FreeCAD load and its values. A record for
   * people and for whoever builds the case; nothing here applies it. */
  stated?: StatedCondition;
  /** Fraction of the full mirror-symmetric model retained after Cut-to-half (0.5 for one
   * cut, 0.25 for two). Set on the symmetry-role cut-face Part and copied into the handoff
   * manifest so integrated results can be scaled back. */
  symmetryFraction?: number;
}

export const PART_ROLES = [
  "inlet",
  "outlet",
  "wall",
  "symmetry",
  "fixed",
  "loaded",
  "interface",
  "contact-primary",
  "contact-secondary",
  "far-field",
  "free",
  // Topology optimisation: material that must stay, or space that must stay empty.
  "keep-solid",
  "keep-empty",
] as const;

export type PartRole = (typeof PART_ROLES)[number];

/** Where a part came from, as one sidecar, download record or file header states it. */
export interface PartOrigin {
  source?: string;
  author?: string;
  licence?: string;
}

/** Optional project catalogue provided by an embedder. Densities are g/cm³. */
export interface ProjectMaterial {
  id: string;
  name: string;
  density?: number;
  disabledReason?: string;
}

/** One value, in the unit it names. A string is a formula or a word, kept as written. */
export interface StatedQuantity { name: string; value: number | string | [number, number, number]; unit?: string }
/** `kind` is plain words: "fixed support", "force", "contact"… (`fcstdFem.ts` lists them). */
export interface StatedCondition {
  kind: string;
  values: StatedQuantity[];
  /** The analysis it belongs to, when the file holds several: only one of them is meant at a time. */
  analysis?: string;
}

export interface PartMaterial {
  projectId?: string;
  name: string;
  density?: number;
  /** Every value of the source file's own material card, as written ("YoungsModulus": "210000 MPa"). */
  card?: Record<string, string>;
}

/**
 * A named layer for presentation and drawing output (roadmap "Layers, distinct
 * from Parts"): visibility, lock, a colour, and the drawing layer each entity
 * lands on in a drawing export. The drafting meaning of "layer"
 * (construction, hidden, dimensions, centre lines) — not a second kind of
 * Part.
 *
 * Structurally shaped as an `EntityIdBag` (`volumes`/`surfaces`/`lines`/
 * `points`, same as `Part`) purely so `src/entityRebind.ts`'s already-generic
 * `remapPartEntityIds` can rebind membership across topology-changing edits
 * with zero new matching code. Each entity belongs to at most one layer;
 * unassigned entities sit on the default layer, which cannot be deleted.
 * Persisted in `<model>.layers.json`.
 */
export interface Layer {
  /** Never-reused id (`layer-N`) — a rename or deletion cannot silently
   * retarget a drawing filter. */
  id: string;
  /** User-editable display name. */
  name: string;
  /** CSS hex, e.g. "#ff8800" — the panel swatch and the drawing-export colour. */
  color: string;
  /** Persisted visibility: a hidden layer stays hidden for drawings and agents
   * (unlike Parts' session-only hide/isolate). */
  visible: boolean;
  /** A locked entity stays selectable for measurement/inspection but refuses
   * as an edit operand and as a Transform Gizmo target. */
  locked: boolean;
  volumes: string[]; // solid ids
  surfaces: string[]; // face ids
  lines: string[]; // edge ids
  points: string[]; // point (vertex) ids
}

/** Which measurement is being taken — shared between the webview's
 * `MeasurementState` and a persisted `Annotation`'s `tool` field, so the two
 * can never drift apart. */
export type MeasureTool = "distance" | "edgeLength" | "angle" | "radius";

/** What a persisted `Annotation` records: a frozen measurement, a
 * free-text `"note"` (roadmap Tier 1 "Parity gaps") — a note has no
 * `linePoints` and no tolerance band; its `text` IS the note — or a `"weld"`
 * or `"finish"` symbol for drawings, with its `symbol`. */
export type AnnotationTool = MeasureTool | "note" | SymbolTool;

/**
 * A persisted, topology-anchored measurement (roadmap "Persisted,
 * topology-anchored annotations", closed) — a "pinned" measurement result
 * that survives closing the file, unlike the session-only Measure tool
 * overlay it's created from. Structurally shaped as an `EntityIdBag`
 * (`volumes`/`surfaces`/`lines`/`points`, same as `Part`) purely so
 * `src/entityRebind.ts`'s `remapPartEntityIds` — already generic over that
 * shape — can rebind an annotation's anchor(s) across topology-changing edits
 * with ZERO new matching code; almost every annotation populates only one of
 * the four arrays with one id (occasionally two ids for "distance"/"angle",
 * which pick two entities), never all four.
 *
 * `text`/`anchorPoint`/`linePoints` are a FROZEN snapshot of the measurement
 * result at pin time, not live-recomputed on every redisplay — the same
 * "freeze rather than silently drift" tradeoff `paramExpr.ts`'s variable
 * evaluator and `explodePreview.ts`'s cached base already make elsewhere in
 * this codebase. What DOES stay live is whether the annotation is
 * "detached": `src/webview/annotationsModel.ts`'s consumer checks whether
 * `volumes`/`surfaces`/`lines`/`points` still resolve to real entities in the
 * currently-loaded model — an id that a topology-changing edit's rebinding
 * pass couldn't confidently match is dropped from these arrays (the same
 * graceful-degradation contract `Part`'s ids already have), so "detached"
 * falls out for free as "none of this annotation's anchor ids resolve"
 * rather than needing a separate boolean flag to keep in sync.
 */
/** One saved macro, as the Macros panel displays it. A macro's own `variables`
 * block IS its parameter list — there is no separate parameter schema. */
export interface MacroSummary {
  name: string;
  description: string | null;
  parameters: { name: string; expr: string }[];
  /**
   * True for a bundled starter (roadmap Tier 1 "A bundled starter macro
   * library") — runnable like any macro but read-only: the panel hides its
   * Delete button and the host refuses `macroDelete` for it. Absent means
   * false (a caller-owned entry).
   */
  readOnly?: boolean;
}

export interface Annotation {
  id: string; // stable id, client-generated at pin time (e.g. "ann-<ts>-<rand>")
  tool: AnnotationTool;
  label?: string; // optional user note
  text: string; // frozen readout, e.g. "12.5 mm" or "42.1°"
  anchorPoint: [number, number, number]; // frozen world-space label position
  linePoints: [number, number, number][]; // frozen world-space overlay line points (0 or 2)
  volumes: string[]; // anchored solid ids
  surfaces: string[]; // anchored face ids
  lines: string[]; // anchored edge ids
  points: string[]; // anchored point (vertex) ids
  /**
   * Optional tolerance band (roadmap "Tolerance-band fact checks"), recorded
   * at pin time from the Measure panel's inline fields. `measured` is the raw
   * numeric measurement frozen alongside the band, so the in/out-of-band
   * colour can be re-derived on redisplay without parsing the formatted
   * `text` back into a number. Facts only — the within/outside judgment is
   * rendered by the viewer, never stored.
   */
  tolerance?: AnnotatedTolerance;
  /**
   * Only with tool `weld` or `finish`, which have one edge or face as their
   * anchor: the symbol, whose main text is `text`. Drawings point it at that
   * edge or face, at the place nearest to `anchorPoint`.
   */
  symbol?: DrawingSymbol;
}

/**
 * A named construction plane, persisted to `<model>.planes.json`.
 *
 * **Stores resolved vectors, never a live face reference.** The roadmap's own
 * recommendation, and the same convention `align`'s `to` coordinate set: a
 * plane derived from `face-12` keeps that face's plane, not a pointer to it.
 * This is what keeps planes entirely out of `entityRebind.ts` — unlike
 * `face-N`, a plane is never renumbered by replay, and a live reference would
 * need rebinding on every topology-changing op for a feature whose whole value
 * is that it stays put.
 *
 * `derivedFrom` is display-only provenance ("face-12", "3 points"). It is
 * deliberately never resolved back to geometry.
 */
export type CoordSystemType = "cartesian" | "cylindrical" | "spherical";

export interface ConstructionPlane {
  id: string; // "plane-N"
  name: string; // user-editable
  point: [number, number, number]; // a point ON the plane (origin of local coordinate system)
  normal: [number, number, number]; // unit (local Z axis)
  derivedFrom?: string;
  /** Local coordinate system type; omitted means `"cartesian"`. */
  coordType?: CoordSystemType;
  /** Optional unit local X-axis in the plane (orthogonal to `normal`); omitted = `planeBasis(normal)[0]`. */
  xAxis?: [number, number, number];
}

/**
 * A named view bookmark (roadmap "Saved view bookmarks", closed) — one saved
 * inspection viewpoint in a per-document named collection, persisted as a
 * top-level `bookmarks` sibling of `view` in `<model>.view.json`.
 *
 * Stores the same orientation/fit subset `ViewState` persists (a normalized
 * direction + up vector, reframed from the model's CURRENT bbox on restore via
 * `Viewer.frameFromDirection`), never raw camera position/target/distance —
 * which is what keeps a bookmark meaningful after an edit changes the model's
 * extents, the same reason `ViewState` itself stores a direction. Display mode
 * and clip ride along (both already global per-document state); explode
 * preview stays excluded (session-only by design); split layout is never
 * stored — a bookmark restores into the focused pane only and leaves `layout`
 * untouched.
 */
export interface ViewBookmark {
  /** User-editable display name, unique within the document's collection. */
  name: string;
  viewDirection: [number, number, number];
  cameraUp: [number, number, number];
  orthographic: boolean;
  displayMode: DisplayMode;
  clip: ClipPlaneState | null;
}

/**
 * Per-pane camera state — the subset of {@link ViewState} that varies per pane
 * in a split-view layout (roadmap "Split view", Phase 2). Direction + up are
 * the same normalized vectors `ViewState` already persists; orthographic is
 * per-pane like direction. Display mode and clip plane stay global (one value
 * for the whole document, stored in `ViewState` itself), matching Phase 1's
 * scoping that only camera state is per-pane.
 */
export interface PaneViewState {
  viewDirection: [number, number, number];
  cameraUp: [number, number, number];
  orthographic: boolean;
}

/**
 * Persisted view state (roadmap "View-state persistence", closed) — camera
 * orientation, display mode, ortho/perspective, and clip plane, so reopening
 * a document restores the last view instead of always resetting to the
 * hardcoded isometric. Deliberately does NOT include explode preview state
 * (session/interaction-only by design — see `src/webview/explodePreview.ts`)
 * nor raw camera position/target/distance: `Viewer.frame(direction)` already
 * auto-derives both from the model's current bounding box, so persisting just
 * a normalized direction + up vector is sufficient and survives edits that
 * change the model's extents.
 *
 * Phase 2 (roadmap "Split view", Phase 2) adds optional split-view layout +
 * per-pane camera states. `layout` defaults to `"1x1"` when absent (an older
 * sidecar or a session that never entered split view); `panes` holds one
 * {@link PaneViewState} per pane of that layout, row-major, and is only
 * meaningful when `layout !== "1x1"`. A sidecar without these fields restores
 * as before — `view` alone is the focused/single-pane state in both
 * directions, so version-compatibility needs no bump.
 */
export interface ViewState {
  /** Camera direction (target → camera), as consumed by `Viewer.frame`/`setViewDirection`. */
  viewDirection: [number, number, number];
  cameraUp: [number, number, number];
  orthographic: boolean;
  displayMode: DisplayMode;
  /** `null` when clipping is off. See {@link ClipPlaneState} for why an
   * arbitrary `normal` is stored BESIDE the axis preset rather than instead
   * of it. */
  clip: ClipPlaneState | null;
  /** Additional simultaneous section planes (up to 3 total; slot 0 mirrors `clip`). */
  clipPlanes?: ClipPlaneState[];
  /** 6-plane section box bounds in fractional [-1, 1] coordinates, omitted when off. */
  clipBox?: ClipBoxState | null;
  /** Split-view layout — absent/`"1x1"` means single pane. See {@link PaneViewState}. */
  layout?: PaneLayoutId;
  /** Per-pane camera states, one per pane of {@link ViewState.layout}, row-major. */
  panes?: PaneViewState[];
  /**
   * Sidebar sections currently collapsed to just their header, by panel id
   * (`"parts-panel"`, `"meshing-panel"`, …) — see
   * `src/webview/collapsiblePanels.ts`'s `COLLAPSIBLE_PANELS`, which is the
   * only source of valid ids and is what `sanitizeCollapsedPanels` filters a
   * hand-edited sidecar against. Absent/empty means every section is
   * expanded, so an older sidecar restores exactly as before. Purely a
   * display preference, like `displayMode` — it never affects geometry, and
   * there is deliberately no MCP surface for it.
   */
  collapsedPanels?: string[];
  /**
   * Zebra-stripe settings (stripe count + world axis). Additive, written only
   * when they differ from `ZEBRA_DEFAULT`, so an untouched sidecar stays
   * byte-stable; a display preference like `displayMode`, no MCP surface.
   */
  zebra?: ZebraSettings;
  /**
   * Sidebar width in px, persisted like {@link ViewState.collapsedPanels}'s
   * precedent. One decimal-integer range: clamp through
   * `webview/sidebarResizer.ts`'s `clampSidebarWidth` (`176..420`) on read;
   * absent (or equal to the 220 default) means "the pre-resizer fixed width",
   * which is also what keeps an untouched sidecar byte-stable. Purely a
   * display preference, like `displayMode` — no MCP surface, no geometry.
   */
  sidebarWidth?: number;
  /**
   * Named view bookmarks (roadmap "Saved view bookmarks", closed) — the
   * document's inspection-viewpoint collection. Carried on the same
   * `viewChanged` post as everything else here (the webview is the single
   * writer of the list), serialized as a top-level sibling of `view` in
   * `<model>.view.json`, omitted when empty so an untouched sidecar stays
   * byte-stable. Never applied as a camera — `applyViewState` only reads it
   * into the menu's list model. Purely a display preference — no MCP surface.
   */
  bookmarks?: ViewBookmark[];
  /** Entity id labels overlay toggle, omitted when off. */
  entityLabels?: boolean;
  /** Part simulation role glyphs overlay toggle, omitted when off. */
  roleGlyphs?: boolean;
  /**
   * The ribbon command strip's active tab (`"view" | "model" | "inspect" |
   * "mesh" | "export"`, `src/webview/ribbonTabs.ts`). Top-level sibling of
   * `view` in `<model>.view.json`, omitted at the default (`"model"`) so an
   * untouched sidecar stays byte-stable; an unknown id restores the default.
   * Purely a display preference — no MCP surface.
   */
  ribbonTab?: string;
  /** The ribbon's compact preference (labels hidden). Written only when `true`. */
  ribbonCompact?: boolean;
  /** The ribbon strip is hidden (the menubar's Ribbon button restores it). Written only when it differs from the `cadPreview.ribbon` default (`true` when the setting is on, `false` when it is off); absent follows the setting. */
  ribbonHidden?: boolean;
  /**
   * The Edits panel's op button grid is expanded. Written only when `true`:
   * absent means collapsed behind its toggle, because the ribbon covers it.
   */
  editsGridOpen?: boolean;
  /**
   * The Edits panel's operation form is docked over the viewport (top right)
   * instead of sitting in the sidebar. Written only when `true`; absent means
   * in the panel. A display preference — no MCP surface.
   */
  formsDocked?: boolean;
  /**
   * The sidebar Browser section is shown (View ▾ ▸ Browser). It starts hidden, so this is
   * written only when `true`; a display preference — no MCP surface.
   */
  browserOpen?: boolean;
}

/** One saved meshing preset, as the FE Mesh panel lists it. A preset's own
 * `options` ARE its parameters — stored as-authored with an explicit `unit`
 * (converted to mm on apply) and a pinned `engine`. `readOnly` marks a
 * bundled starter (runnable/appliable like any preset, but the panel hides
 * its Delete button and the host refuses the delete anyway, as a backstop) —
 * the `MacroSummary.readOnly` precedent. Absent means false. */
export interface MeshPresetSummary {
  name: string;
  description: string | null;
  unit: DisplayUnit;
  engine: MeshEngine;
  readOnly?: boolean;
}

/** Final free face/edge ids produced by one sketch/2D op in the replayed model. */
export interface SketchOpEntities {
  /** 0-based index of the op in the full history. */
  op: number;
  /** Final `face-N` ids produced by this op that remain free (not owned by a solid). */
  faceIds: string[];
  /** Final `edge-N` ids produced by this op that remain free (not owned by a solid). */
  edgeIds: string[];
}

/** Messages sent from the extension host to the webview. */
export type HostToWebview =
  | import("../../problemtypes/cad/storage.js").SimulationReply
  /** Undo / redo the last op on the webview's edit stack (same path as Ctrl+Z / Ctrl+Y and the Edits panel buttons). Refused, with the usual status message, at or inside the save point. */
  | { type: "undo" }
  | { type: "redo" }
  | {
      type: "geometry";
      meshes: EncodedMesh[];
      edges: EncodedEdge[];
      points: EncodedPoint[];
      /** Per-op replay outcomes (see `editOps.ts`'s `OpOutcome`) for the
       * B-rep path — lets the Edits history mark an op that gracefully
       * skipped instead of silently showing an unchanged model.
       * Absent for mesh sources (their replay is client-side, in
       * `rebuildMeshModel`, which reports outcomes directly). */
      opOutcomes?: import("./editOps").OpOutcome[];
      /** Guide-entity ids (face-N/edge-N/point-N) whose creating op had
       * `guide:true` — webview renders them dimmed and refuses them as
       * profile operands for feature ops (construction geometry — refused as operands by the profile-resolution ops). Absent/empty
       * when no guide ops. */
      guideIds?: string[];
      /** Build-time classification buckets (roadmap "Selector synthesis"
       * Phase 1): per-op classification of the faces each topology-changing
       * op produced (roles like `endCap`/`band`/`copies`), keyed by op
       * index. Ids are valid against the model state at their own op's
       * step — later ops may renumber them. See `src/opBuckets.ts`. */
      opBuckets?: import("./opBuckets").OpBucket[];
      /** Per-op mapping of final free `face-N` and `edge-N` ids to the
       * sketch/2D op that produced them, for individual Browser sketch rows. */
      sketchEntities?: SketchOpEntities[];
      /** Per-op mid-surface thickness groups (face ids valid at that op's step). */
      midSurfaceFacts?: import("./midSurface").MidSurfaceOpFact[];
      /**
       * When `false`, the viewer must always re-frame the new model, even if
       * its bounds would otherwise be considered contained by the last framing
       * (roadmap "Render on demand"). A genuine file load / file swap must
       * always show the new file framed, even when it happens to be smaller
       * than the document it replaced — without this hint a contained swap
       * would silently keep the old framing and look mis-framed. Absent/`true`
       * (the edit-driven rebuild path) is containment-eligible.
       */
      autoFit?: boolean;
    }
  /** Roadmap 2.4: STEP per-face colours (display-only, never written into a Part).
   * Posted after geometry for an UNEDITED STEP document; an empty `colours` list
   * clears them (sent as soon as ops are replayed, since `face-N` renumbers).
   * `rgb` is `0xRRGGBB`. */
  | { type: "faceColours"; colours: Array<{ faceId: string; rgb: number }> }
  /** Roadmap "Read PMI, layers, materials and colours from STEP" (PMI
   * increment): the PMI facts a STEP file carries, read-only (dimensions with
   * formatted tolerance bands, datum names, geometric-tolerance count).
   * Posted after geometry for an UNEDITED STEP document; an empty report
   * clears the list. Never persisted — facts about the source file only. */
  | {
      type: "stepPmi";
      dimensions: Array<{ text: string }>;
      datums: string[];
      datumCount: number;
      geometricToleranceCount: number;
    }
  | {
      type: "tree";
      root: TreeNode;
      /** `true` on the second `tree` message of a STEP load, which replaces
       * the flat per-solid list posted with the geometry by the nested
       * assembly tree once the deferred XCAF read finishes (roadmap "Post
       * geometry before the XCAF assembly tree"). The webview keeps its tree
       * selection and filter across an upgrade; absent/`false` is a fresh
       * tree that resets them. */
      upgrade?: boolean;
      /** The source file's declared length unit (e.g. `"INCH"`, `"MILLIMETRE"`),
       * detected by a plain-text scan: `src/stepUnits.ts` for STEP's
       * `DATA` section, `src/igesUnits.ts` for IGES's fixed-position Global-
       * section unit flag (both return the same canonical name vocabulary) —
       * `undefined` for BREP (no unit metadata at all) or a source file with
       * no unit declaration/an unrecognized one. Informational only: OCCT's
       * STEP/IGES readers already auto-convert every shape to one internal
       * cascade unit (millimetres) regardless of this value, so geometry is
       * always already consistent — this only tells the webview what to
       * default its display-unit selector to. See `src/webview/units.ts`. */
      sourceUnit?: string;
    }
  | { type: "loadUrl"; url: string; format: CadFormat }
  | {
      type: "loadMeshBytes";
      /** The document's actual source format (e.g. `"vtk"`, `"med"`) — for the
       * Components tree root label only. The bytes themselves are always an
       * STL boundary surface (`src/meshioService.ts`'s `convertToStlBoundary`)
       * fed through the same STL loader a native `.stl` open uses. */
      sourceFormat: CadFormat;
      dataBase64: string; // base64 STL bytes
      /** Read-only visibility into named regions / point / cell / field data
       * arrays the source file declares (`src/meshioService.ts`'s
       * `readMeshioMetadata` — a cheap `readMetadata()` call, best-effort,
       * empty on any failure) — informational only, NOT auto-converted into
       * Parts or any other geometry; see AGENTS.md's "meshio++ integration"
       * section for why. Omitted (not just empty) when nothing was found, so
       * a status line only ever appears when there is something to say. */
      meshioMetadata?: {
        regions: Array<{ name: string; kind: string; numEntries: number }>;
        pointDataNames: string[];
        cellDataNames: string[];
        fieldDataNames: string[];
        /**
         * Per-array facts (meshio++ `dataInfo`) for the point/cell arrays
         * above, when the host could read them. Additive and optional: an
         * older payload without it still renders, the picker just falls back
         * to offering every name and discovering a non-scalar after the click.
         *
         * Present only when the source actually declares data arrays — it
         * costs a full `readMesh`, which a document with no fields should not
         * pay on open.
         */
        arrays?: Array<{
          name: string;
          location: "point" | "cell";
          numComponents: number;
          min: number;
          max: number;
          numNan: number;
          consistent: boolean;
        }>;
      };
      /** Per-boundary-triangle region correlation (`src/meshioService.ts`'s
       * `convertToStlBoundaryWithRegions`) — present whenever the source's
       * `kind: "cell"` regions could be safely correlated to the STL
       * boundary triangles above (currently: pure-triangle boundaries only,
       * see that function's doc comment). Sent on EVERY open where
       * correlation succeeds, not just the first import that auto-creates
       * Parts from it (see `provider.ts`'s `handleMeshio`) — the webview
       * needs it every time to reproduce the identical region-aware facet
       * split those Parts' `node-0/face-K` ids were computed against, or the
       * ids would stop resolving to anything on reopen. `regionNames[i]` is
       * a name; `triangleRegionIndex` (base64 `Int32Array`, one entry per
       * STL triangle in `dataBase64`, same order) is an index into
       * `regionNames`, or `-1` if that triangle wasn't covered by any
       * region. */
      regionAssignment?: {
        regionNames: string[];
        triangleRegionIndex: string; // base64 Int32Array
      };
      /** The multi-point constraints an opened `.mdpa` declares, as slave→master
       * line geometry in the file's own coordinates (`src/mdpaConstraints.ts`).
       * Present only when the file has a `Begin Constraints` block — and in THIS
       * message rather than a following one so `setModel` (which clears overlays)
       * cannot race it. Mesh data: never persisted or rebound. */
      meshConstraints?: {
        /** Base64 `Float32Array` xyz of the nodes the links touch. */
        points: string;
        /** Base64 `Uint32Array` index pairs into `points` (slave, master). */
        indices: string;
        constraintCount: number;
        slaveCount: number;
        variables: string[];
        /** Links counted but not drawn (over the cap). */
        truncated: number;
        /** One status line: counts, variables, skipped rows, display caveats. */
        summary: string;
      };
    }
  | { type: "parts"; parts: Part[] }
  /** Named poses stored in `<model>.parts.json` (additive `poses` list), sent
   * with the parts hydration and whenever the sidecar changes so the viewer
   * pose picker can preview them display-only (no geometry/op writes). */
  | { type: "namedPoses"; poses: NamedPose[] }
  /** Checking-only kinematic joints stored in `<model>.parts.json` (additive
   * `joints` list), sent with the parts hydration and whenever the sidecar
   * changes so the viewer joint picker can scrub a joint across its limits
   * display-only (no geometry/op writes). */
  | { type: "joints"; joints: Joint[] }
  /** Full replacement of the saved exploded views, sent when `designRules` is. */
  | { type: "explodedViews"; views: ExplodedView[] }
  /** Whether a part can leave in a straight line. `after`: what has to go before it. */
  | { type: "removalResult"; requestId: string; part: string; report: Omit<RemovalReport, "after"> & { after?: { before: ExplodedStep[]; then?: ExplodedStep } } }
  /** The order in which the assembly comes apart. */
  | { type: "disassemblyResult"; requestId: string; steps: ExplodedStep[]; report: Omit<PlanReport, "steps"> }
  | { type: "assemblyError"; requestId: string; message: string }
  /** Full replacement of the design rules, sent on `ready`, after an edit moved
   * their ids, and when the parts sidecar changes externally. */
  | { type: "designRules"; rules: DesignRule[] }
  /** The model changed since the last check. `checking` says that a result
   * follows by itself; on a slow model the person asks for it. */
  | { type: "designRulesOutdated"; checking: boolean }
  | { type: "designRulesResult"; results: RuleResult[]; skipped: string[] }
  | { type: "designRulesError"; message: string }
  | { type: "toleranceResult"; requestId: string; quantity: RuleQuantity; report: ToleranceReport }
  | { type: "toleranceError"; requestId: string; message: string }
  /** Full replacement of the document's layers — sent on the `ready`
   * handshake and whenever `<model>.layers.json` changes externally.
   * Applied silently by the webview's layers model (no `onChange` echo), the
   * same contract `"parts"`/`"annotations"` rely on to avoid a write loop.
   * `nextId` is the allocation counter the sidecar persists — the webview
   * adopts it so a created layer never recycles a deleted id. */
  | { type: "layers"; layers: Layer[]; nextId: number }
  | { type: "annotations"; annotations: Annotation[] }
  /** Full replacement of the document's construction planes — sent on the
   * `ready` handshake and whenever `<model>.planes.json` changes externally.
   * Applied silently by `PlanesModel.load()` (no `onChange` echo), the same
   * contract `"parts"`/`"annotations"` rely on to avoid a write loop. */
  | { type: "planes"; planes: ConstructionPlane[] }
  /** OpenSCAD Customizer parameters for a `.scad` source (roadmap "OpenSCAD
   * Customizer panel in the viewer") — the host parses the source text with
   * the same `parseScadParameters` `list_scad_parameters` uses and posts the
   * result. Sent on `ready` for a `.scad` document and whenever the source
   * file changes externally. Never sent for any other format. */
  | { type: "scadParams"; params: ScadParameter[] }
  /** Full replacement of the document's Customizer overrides — sent on the
   * `ready` handshake and whenever `<model>.scad-params.json` changes
   * externally. Applied silently (no echo), the same contract `"parts"`
   * relies on to avoid a write loop. Only meaningful for a `.scad` source. */
  | { type: "scadOverrides"; overrides: Record<string, ScadValue> }
  | {
      type: "edits";
      ops: EditOp[];
      variables: ParamVariable[];
      /** Design table: named variable-override sets (absent = none). */
      configurations?: Configuration[];
      /** The applied configuration's name, or null. */
      activeConfiguration?: string | null;
      bakedThrough?: number;
      /** Set only when the edits watcher reconciled a pure APPEND made by another
       * writer (an agent, a script): the index of the first appended op. The
       * history marks rows from here as external until the next local edit. */
      externalFrom?: number;
      /**
       * Only numbers of the same ops changed, because their sketch follows a variable or a model edge: what was undone stays there to redo.
       * Counts the `editsChanged` messages seen so far. With another one on its way, the numbers are for an older list and are not taken.
       */
      followed?: number;
    }
  | { type: "status"; text: string }
  | { type: "error"; message: string }
  | { type: "editError"; message: string }
  | {
      type: "exportMesh";
      requestId: string;
      format: CadFormat;
      /** Real geometric unit conversion (not the display-unit selector) —
       * `undefined`/`"mm"` means no scaling, matching the model's native
       * cascade unit. See `src/webview/meshExporters.ts`'s `exportModel`. */
      unit?: DisplayUnit;
    }
  | { type: "meshingOptions"; options: MeshOptions }
  /** FE Mesh panel's "Size map…" file pick (roadmap "Size field from a previous
   * solution"). `ok: true` carries the resolved, clamped samples ready to store
   * in `options.sizeField`, plus provenance (the source file's SHA-256 and field
   * name). `cancelled` means the file dialog was dismissed. */
  | {
      type: "sizeMapFileResult";
      requestId: string;
      ok: true;
      path: string;
      field: string;
      samples: number;
      totalPoints: number;
      sha256: string;
      sizeField: SizeFieldSample[];
      warnings: string[];
    }
  | { type: "sizeMapFileResult"; requestId: string; ok: false; cancelled?: boolean; message: string }
  /** FE Mesh panel's "Manifest…" pick (recommendedSizeRequest):
   * `ok: true` carries the parsed recommendation converted to native mm
   * (`value`), plus the raw manifest `rawValue`, rule, source and path. */
  | {
      type: "recommendedSizeResult";
      requestId: string;
      ok: true;
      path: string;
      value: number;
      rawValue: number;
      rule: string;
      source?: string;
      unit?: string;
      scaleFactor?: number;
    }
  | { type: "recommendedSizeResult"; requestId: string; ok: false; cancelled?: boolean; message: string }

  /** The saved meshing-preset library for this document's folder (roadmap
   * Tier 1 "Reusable meshing presets"). Sent unprompted on `ready` and after
   * every preset save/delete, so the panel never has to ask — the `macros`
   * message precedent. */
  | { type: "meshingPresets"; presets: MeshPresetSummary[] }
  | { type: "viewState"; view: ViewState | null }
  | {
      type: "meshingResult";
      requestId: string;
      positions: string;
      indices: string;
      /** True element-edge line segments (base64 `Uint32Array` index pairs) for
       * the wireframe — quad perimeters for hexes, triangle edges for tets. */
      edges: string;
      nodeCount: number;
      elementCount: number;
      elementGroups: MeshElementGroup[];
      /** Wall-clock duration of the generate call, for the panel's status line. */
      elapsedMs: number;
      /** Per-element quality summary (min/mean/histogram) — `undefined` if it
       * couldn't be computed (e.g. a 1D mesh); see
       * `computeQualityAndWorstElements` in `src/gmshService.ts` for the
       * verified `getElementQualities` call shape. */
      quality?: QualitySummary;
      /** A highlight overlay of the worst-quality elements' own boundary —
       * `undefined` for a non-3D generate, or when nothing scored below the
       * quality threshold. See `WorstElementsOverlay` in `src/gmshService.ts`. */
      worstElements?: {
        indices: string; // base64 Uint32Array — triangle indices into `positions` above
        threshold: number;
        shownCount: number;
        belowThresholdCount: number;
      };
      /** Achieved boundary-layer rows per wall Part for a 2-D B-rep generate.
       * Absent otherwise. */
      boundaryLayers?: BoundaryLayerAchieved[];
      /** Crinkle-cut tet data (roadmap "Looking inside a volume mesh"): tet4
       * node indices (base64 Uint32Array into `positions`, 4 per tet) + per-tet
       * minSICN qualities (base64 Float32Array, aligned). Present only for a
       * linear 3-D tetmesh within the host-side cap. */
      tetIndices?: string;
      tetQualities?: string;
      /** Octree facts (level, snap counts, element mix) when the octree engine
       * ran; absent for Gmsh and fTetWild. */
      octree?: OctreeStats;
      /** Octree-mesh facts (output, resolved sizes, dihedral/Jacobian, inverted
       * count) when the octreemesh engine ran; absent otherwise. */
      octreeMesh?: OctreeMeshStats;
      /** Mesh-CAD surface facts (resolved size, closure counts, angle bounds,
       * refinement/bound facts) when the meshcad engine ran; absent otherwise. */
      meshcad?: MeshCadStats;
      /** meshio++ volume-chain facts (surface closure, before/after tet and
       * quality counts, boundary deviation) when the meshiopp engine ran;
       * absent otherwise. */
      meshiopp?: MeshioppStats;
      /** Slave→master segments of the hanging-node constraints (base64
       * `Uint32Array` index pairs into `positions`) — present only for the octree
       * engine's `"hanging"` transition. The true counts are in `octree.constraints`. */
      constraintLinks?: string;
    }
  | { type: "meshingError"; requestId: string; message: string }
  /** FE Mesh panel's refinement sweep (roadmap Tier 1 "Parity gaps") — the
   * interactive half of `compare_mesh_refinement`, over the same shared
   * `runMeshSweep` loop so its rows match the tool's. `note` is the
   * "trends are not convergence" disclaimer the tool returns; `outputDir` is
   * where per-run `.msh` files were written (null when none were asked for).
   * `cancelled` is true when the sweep section's Cancel button stopped the
   * loop (roadmap "Cancel a mesh refinement sweep mid-run") — a cancelled sweep
   * is still a RESULT carrying the runs that completed, so `runs` is
   * legitimately shorter than the requested sizes and the panel must say so
   * rather than render a short table unexplained. */
  | { type: "meshSweepResult"; requestId: string; runs: MeshSweepRun[]; cancelled: boolean; warnings: string[]; note: string; outputDir: string | null }
  | { type: "meshSweepError"; requestId: string; message: string }
  | { type: "meshingJobSettled"; requestId: string }
  | { type: "projectMaterials"; presets: ProjectMaterial[] }
  | ({ type: "viewerDefaults"; /** Active UI display locale (vscode.env.language); absent = en-US. */ uiLocale?: string } & ViewerDefaults)
  /** Merged frame-profile table (bundled starters ∪ `cadPreview.frameProfileLibraryPaths`, caller wins) for the Frame form's Profile select. */
  | { type: "frameProfiles"; profiles: import("./frameMembers").FrameProfile[]; warnings?: string[] }
  /** What the menubar's document chip shows: which file this is, what format it
   * routed as, and whether it carries unsaved edits. Nothing else carried any of
   * this to the webview before — the tab title and dirty dot are VS Code's own
   * chrome, outside the webview.
   *
   * `dirty` is EXACTLY "an unbaked op tail on a source this build can bake back"
   * (`currentEdits.length > currentBakedThrough` on step/iges/brep/stl/obj/ply),
   * the same predicate that fires VS Code's dirty event. It is sent whenever that
   * can change, deduplicated host-side, so a repeat post is never a signal.
   * NOT "any sidecar pending autosave" — those are covered by the ~500ms
   * debounce and never dirty the document.
   *
   * Deliberately NOT the same as the tab's dot in two cases, and in both the chip
   * is the accurate one about the SOURCE FILE:
   *   - at open: a document whose sidecar already holds an unbaked tail (say, ops
   *     an agent appended over MCP) is `dirty: true` here, while VS Code shows the
   *     tab clean until the next edit. The edits ARE saved — to the sidecar — but
   *     the source file on disk does not contain them.
   *   - undoing back to the save point makes this `false` at once, but VS Code
   *     only clears its own dot on a save or revert. */
  | {
      type: "documentInfo";
      /** Basename, e.g. "bracket.step". */
      name: string;
      /** Full filesystem path — the chip's hover title only. */
      path: string;
      /** The path relative to the workspace folder containing the file, or the full
       * path when it is outside every folder — what a copied entity reference
       * quotes (`examples/STP/bull.stp#face-12`). Optional so an older host's
       * payload still renders. */
      relativePath?: string;
      /** The routed format, or null for a file this build does not route. */
      format: CadFormat | null;
      dirty: boolean;
      /** How many ops in the history are not yet baked into the source file —
       * `currentEdits.length - currentBakedThrough`, and 0 whenever `dirty` is
       * false (a format that cannot bake counts none, matching the predicate
       * that decides `dirty`). The chip's "N unsaved edits". */
      unsavedEdits: number;
    }
  /** Which kernels the host has used so far — the status bar's "OCCT ready ·
   * Gmsh ready". Sent in the `ready` handshake and on every change; the state is
   * inferred from calls, so a kernel is `ready` only after a call that needs it
   * has succeeded (see `kernelActivity.ts`). */
  | { type: "kernelStatus"; state: KernelState }
  | { type: "screenshotRequest"; requestId: string }
  | {
      type: "standardPartsSearchResult";
      requestId: string;
      items: StandardPart[];
      page: number;
      totalPages: number;
      total: number;
    }
  | { type: "standardPartsSearchError"; requestId: string; message: string }
  /** Thumbnails for one rendered search page (roadmap Tier 1 "Standard-parts
   * thumbnails") — `data:` URLs only (the webview's CSP has no remote-image
   * allowance and must never get one). Only successfully fetched images are
   * listed; anything missing renders as the existing text row. `searchId`
   * is the originating search's `requestId`, so rows from a newer search
   * ignore late thumbnails. */
  | { type: "standardPartsThumbsResult"; searchId: string; thumbs: Array<{ id: string; dataUrl: string }> }
  /** `path: null` means the user dismissed the save dialog — a quiet no-op,
   * not an error (never posted through `standardPartsInsertError`). */
  | { type: "standardPartsInsertResult"; requestId: string; path: string | null }
  | { type: "standardPartsInsertError"; requestId: string; message: string }
  /** No `requestId` — unlike the request/response pairs above, only one SVG
   * import can plausibly be in flight at a time (a modal file-open dialog
   * blocks further requests), so there's nothing to disambiguate. */
  | { type: "importSvgResult"; text: string }
  | { type: "importSvgError"; message: string }
  | { type: "importDxfResult"; text: string }
  | { type: "importDxfError"; message: string }
  | { type: "massPropertiesResult"; requestId: string; properties: MassProperties }
  | { type: "massPropertiesError"; requestId: string; message: string }
  /** Parts-section "Copy BOM" button (roadmap Tier 1 "BOM Copy button"): one
   * row per Part over a single host parse/replay (`computeBom`, the same
   * function `generate_bom` drives headless) — the webview renders
   * `bomTsv(rows)` itself and copies it to the clipboard. B-rep sources only;
   * a mesh source has no per-part rows to compute, so the host answers with
   * `bomError` otherwise. */
  | { type: "bomResult"; requestId: string; rows: BomRow[]; warnings: string[] }
  | { type: "bomError"; requestId: string; message: string }
  /** Parts-section "Copy hole table" button (roadmap Tier 1 "Parity gaps"):
   * one row per (diameter, axis) group of cylindrical faces over a single host
   * parse/replay (`computeHoleTable`, the same function `generate_hole_table`
   * drives headless) — the webview renders `holeTableTsv(rows)` itself and
   * copies it. B-rep sources only; the host answers `holeTableError` otherwise. */
  | { type: "holeTableResult"; requestId: string; rows: HoleTableRow[]; warnings: string[] }
  | { type: "holeTableError"; requestId: string; message: string }
  /** Parts of the previous revision and where they are in this file (`partsRevision.ts`). Nothing is written yet. */
  | { type: "carryPartsResult"; requestId: string; previousName: string; parts: Part[]; revision: PartsRevision; warnings: string[] }
  /** Without a message the file dialog was dismissed. */
  | { type: "carryPartsError"; requestId: string; message?: string }
  /** Clash panel (roadmap Tier 1 "Clash panel"): Part-vs-Part interference
   * over the existing `checkInterference` kernel function — a new protocol
   * pair over existing kernel surface, not new geometry work (the same shape
   * `entityFactsRequest` used when it shipped). B-rep sources only: a mesh
   * has no exact B-rep boolean geometry, so the host answers with
   * `clashCheckError` otherwise. */
  | { type: "clashCheckResult"; requestId: string; result: InterferenceResult }
  | { type: "clashCheckError"; requestId: string; message: string }
  /** All-pairs variant over `checkInterferenceAll` (one parse/replay total,
   * AABB-pre-filtered): `parts` omitted means every Part with volumes.
   * Bounded results carry `partial: true` with `unchecked: true` rows that
   * are explicitly NOT clash-free — the panel must label them as partial. */
  | { type: "clashCheckAllResult"; requestId: string; pairs: Array<InterferencePairResult & { partA: string; partB: string }>; warnings: string[]; totalPairs: number; checkedPairs: number; screenedPairs: number; partial: boolean }
  | { type: "clashCheckAllError"; requestId: string; message: string }
  /** Clash panel Interfaces table: classified face-pair contacts over the
   * selected Parts (`parts` are the group names in the same order the kernel
   * reported `groupA`/`groupB` indices). */
  | { type: "interfacesResult"; requestId: string; report: InterfaceReport; parts: string[] }
  | { type: "interfacesError"; requestId: string; message: string }
  /** Analytic classification of one entity, for the inspector card. Carries
   * `EntityFacts` verbatim from the existing `getEntityFacts` pipeline
   * function — the card is a new protocol pair over existing kernel surface,
   * not new geometry work. B-rep sources only (a mesh has no analytic
   * surface type), so the host answers with `entityFactsError` otherwise. */
  /** The saved-macro library for this document's folder. Sent unprompted on
   *  `ready` and after every macro save/delete, so the panel never has to ask. */
  | { type: "macros"; macros: MacroSummary[] }
  /** Compiled macro ops, to be pushed onto the webview's own op stack — so a
   *  macro is undoable and removable op-by-op like any hand-applied edit,
   *  with no special "macro" state for undo/redo to reason about. */
  | { type: "macroApplyOps"; ops: EditOp[] }
  | { type: "entityFactsResult"; requestId: string; facts: EntityFacts }
  | { type: "entityFactsError"; requestId: string; message: string }
  /** Selector re-resolution for pasted Copy-reference blocks (roadmap: select by typed/pasted id list). */
  | { type: "resolveSelectorResult"; requestId: string; entityIds: string[] }
  | { type: "resolveSelectorError"; requestId: string; message: string }
  /** Grow across tangent/smooth faces or find similar analytic faces (B-rep). */
  | { type: "selectEntitiesReply"; requestId: string; entityIds: string[]; warnings?: string[]; error?: string }
  /** One induced query per requested entity, for the Edits panel's "pin as
   * query" row (roadmap "Selector synthesis" follow-up: the interactive half
   * of op-operand persistence). The host loops `synthesizeSelector` once per
   * id — one prefix+full replay each — and stamps `kind` from the producing
   * op itself, so the tag is server-derived (the `set_part` precedent), never
   * caller-supplied. A `null` query is an honest refusal (`reason` names why:
   * not in the bucket, pattern producer, no exact query), never a guess. */
  | { type: "selectorSynthesizeResult"; requestId: string; results: SelectorSynthesizeResultEntry[] }
  | { type: "selectorSynthesizeError"; requestId: string; message: string }
  | { type: "measureExactResult"; requestId: string; result: ExactMeasureResult }
  | { type: "measureExactError"; requestId: string; message: string }
  | { type: "meshHealResult"; requestId: string; report: MeshHealthReport }
  | { type: "meshHealError"; requestId: string; message: string }
  | { type: "meshDiagnoseResult"; requestId: string; diagnosis: MeshDiagnosis }
  | { type: "meshDiagnoseError"; requestId: string; message: string }
  | { type: "meshRepairResult"; requestId: string; result: MeshRepairReport }
  | { type: "meshRepairError"; requestId: string; message: string }
  /** The save dialog was dismissed: nothing ran, nothing was written. */
  | { type: "meshRepairCancelled"; requestId: string }
  /** Mesh-ops panel (roadmap Tier 1 "Mesh-operations panel"): one declarative
   * meshio++ operation applied to the current meshio++-imported source and
   * written to a new file via the shared save flow. Mirrors
   * `meshHealRequest`'s requestId + stale-response-guard idiom. */
  | { type: "meshioOpsResult"; requestId: string; steps: Array<{ op: string; applied: boolean; detail: string }>; warnings: string[] }
  | { type: "remeshResult"; requestId: string; report?: Awaited<ReturnType<typeof import("./meshioService").remeshMesh>>["report"]; adapt?: import("./meshioService").AdaptReport; written?: string; warnings: string[]; cancelled?: boolean }
  | { type: "remeshError"; requestId: string; message: string }
  | { type: "meshioOpsError"; requestId: string; message: string }
  | { type: "fitRegionResult"; requestId: string; fit: MeshRegionFit }
  | { type: "fitRegionError"; requestId: string; message: string }
  /** Primitive-recognition panel (Tier 1 "Primitive-recognition panel"): a
   * read-only per-solid report over the existing `recognizePrimitives` kernel
   * function — a new protocol pair over existing kernel surface, not new
   * geometry work (the same shape `entityFactsRequest` used when it shipped).
   * B-rep sources only: a mesh has no analytic surface type, so the host
   * answers with `primitiveRecognizeError` otherwise. Mirrors
   * `meshHealRequest`'s requestId + stale-response-guard idiom. */
  | { type: "primitiveRecognizeResult"; requestId: string; report: PrimitiveReport }
  | { type: "primitiveRecognizeError"; requestId: string; message: string }
  /** B-rep Health panel (roadmap "B-rep validity report"): the read-only
   * `checkBrepHealth` report for the open B-rep. Same requestId +
   * stale-response-guard idiom as `meshHealRequest`; the host answers with
   * `brepHealthError` for a non-B-rep source. */
  | { type: "brepHealthResult"; requestId: string; report: BrepHealthReport }
  | { type: "brepHealthError"; requestId: string; message: string }
  /** Passages panel (roadmap "Narrow-gap and passage resolution preflight"):
   * the read-only `analyzePassages` report for the open B-rep, same
   * requestId + stale-guard idiom. `sizeMax` echoes the global size the
   * report compared against (null = unbounded). */
  | { type: "passagesResult"; requestId: string; report: PassageReport; sizeMax: number | null }
  | { type: "passagesError"; requestId: string; message: string }
  /** Small-features panel: read-only `findSmallFeatures` report for the open
   * B-rep, same requestId + stale-guard idiom. */
  | { type: "smallFeaturesResult"; requestId: string; report: SmallFeatureReport }
  | { type: "smallFeaturesError"; requestId: string; message: string }
  /** Feature sizes panel answer: the same histogram `feature_sizes` returns. */
  | { type: "featureSizesResult"; requestId: string; entity: "edge" | "face" | "solid"; histogram: import("./featureSizes").SizeHistogram }
  | { type: "featureSizesError"; requestId: string; message: string }
  /** FE Mesh panel, Struct row ▸ Check: which solids take structured or swept hexahedra. */
  | { type: "hexReadinessResult"; requestId: string; report: import("./hexReadiness").HexReadiness }
  | { type: "hexReadinessError"; requestId: string; message: string }
  /** Printability (roadmap "Printability facts report"): the facts report plus the
   * overhang overlay for the requested build direction as per-corner positions
   * (base64 Float32, 9 per triangle) and per-corner flags (base64 Float32, 3 per
   * triangle: 1 = needs support). */
  | { type: "printabilityResult"; requestId: string; report: PrintabilityReport; up: Axis; positions: string; values: string }
  | { type: "printabilityError"; requestId: string; message: string }
  /** Whether prism layers of the requested height fit; `error` replaces `fit` when it could not be measured. */
  | { type: "wallFitResult"; requestId: string; fit?: import("./wallLayerFit").WallLayerFit; error?: string; positions?: string; values?: string }
  /** Draft (roadmap "Draft and undercut analysis"): the facts report plus the per-corner
   * draft angle in degrees as the overlay field (base64 Float32 positions, 9 per
   * triangle; values, 3 per triangle). */
  | { type: "draftResult"; requestId: string; report: DraftReport; positions: string; values: string }
  | { type: "draftError"; requestId: string; message: string }
  /** Parametric variable sweep (Variables panel): evaluated rows for a 1-D sweep grid. */
  | {
      type: "variableSweepResult";
      requestId: string;
      axisName: string;
      cancelled: boolean;
      rows: Array<{
        index: number;
        overrides: Record<string, number>;
        volume?: number | null;
        mass?: number | null;
        bbox?: { x: number; y: number; z: number } | null;
        error?: string;
      }>;
    }
  | { type: "variableSweepError"; requestId: string; message: string }
  /** How far one variable can move (Variables panel), or why it could not be found. */
  | {
      type: "variableRangeResult";
      requestId: string;
      current: number;
      lower: { lastWorking: number; failsAt?: number; reason?: string };
      upper: { lastWorking: number; failsAt?: number; reason?: string };
    }
  | { type: "variableRangeError"; requestId: string; message: string }
  /** Answer to `blendSizeRequest`; no `found` when the search itself failed. */
  | { type: "blendSizeResult"; requestId: string; found?: import("./blendSize").BlendSize }
  /** Curvature (roadmap "Curvature, minimum radius and isocurve overlays"):
   * per-face minimum-radius facts plus the overlay payload (base64 Float32
   * soup positions and per-corner gaussian/mean/max/min fields; undefined
   * curvature is NaN) and optional iso-line segment soup. */
  | {
      type: "curvatureResult";
      requestId: string;
      faces: Array<{ faceId: string; minRadiusMm: number | null; samples: number; undefinedSamples: number }>;
      positions?: string;
      gaussian?: string;
      mean?: string;
      max?: string;
      min?: string;
      isoLines?: string;
    }
  | { type: "curvatureError"; requestId: string; message: string }
  /** Sketch constraints (roadmap "Constrained 2D sketches", Phase 1): the
   * sidecar constraint list described by name, plus the last solve report
   * (null until a solve runs) and any skipped constraints. Posted with
   * every edits post and after a solve; empty list hides the panel. */
  | {
      type: "sketchState";
      constraints: Array<{ index: number; description: string }>;
      report: SketchSolveReport | null;
      skipped: Array<{ index: number; reason: string }>;
      /** Sketch curve ops (addLine/addArc/addCircleProfile) eligible for trim/extend; empty hides their controls alongside constraints. */
      curves?: Array<{ op: number; kind: string }>;
      /** True for B-rep documents: shows click-to-place / drag and reference-image controls. */
      canDraw?: boolean;
      message?: string;
    }
  /** The ops that From face or Use edge added. Their edges are selected once the geometry with them arrives, so Extrude can follow. */
  | { type: "sketchFromFaceResult"; ops: number[] }
  /** Reference-image underlay chooser result (session-only, display-only). */
  | { type: "sketchUnderlayResult"; requestId: string; name: string; mime: string; dataBase64: string }
  | { type: "sketchUnderlayError"; requestId: string; message: string }
  /** Sheet-metal flat pattern (roadmap "Sheet-metal flat pattern of an imported part"):
   * bend/flat facts plus the developed outline polygon and bend tangent lines
   * (sheet millimetres), or a named refusal reason. */
  | {
      type: "sheetResult";
      requestId: string;
      supported: boolean;
      reason?: string;
      kFactor: number;
      facts?: {
        thicknessMm: number;
        bends: Array<{ innerRadiusMm: number; outerRadiusMm: number; angleDeg: number }>;
        flangeCount: number;
        flatLengthMm: number;
        flatWidthMm: number;
      };
      outline?: Array<[number, number]>;
      bendLines?: Array<[[number, number], [number, number]]>;
    }
  | { type: "sheetError"; requestId: string; message: string }
  /** Symmetry detection (roadmap "Symmetry detection and cut"): per-principal-plane
   * common-volume ratios, or a named refusal reason. */
  | {
      type: "symmetryResult";
      requestId: string;
      supported: boolean;
      reason?: string;
      volumeMm3?: number;
      centreOfMass?: [number, number, number];
      planes?: Array<{ name?: string; normal: [number, number, number]; point: [number, number, number]; commonRatio: number }>;
    }
  | { type: "symmetryError"; requestId: string; message: string }
  /** FE Mesh quality gate (roadmap "meshio++ check_quality as a caller-supplied quality gate"):
   * meshio++'s `checkQuality` over the LAST generated mesh, against the
   * caller's threshold text. Facts only (see `QualityGateResult`); same
   * requestId + stale-guard idiom. */
  | { type: "qualityGateResult"; requestId: string; result: QualityGateResult }
  | { type: "qualityGateError"; requestId: string; message: string }
  /** CAD-to-mesh deviation (roadmap "CAD-to-mesh deviation map"): the report
   * plus the mesh boundary as per-corner positions (base64 Float32, 9 per
   * triangle) and per-corner distances (base64 Float32, 3 per triangle) for
   * the colour overlay; `max` is the colour-ramp top. */
  | { type: "meshDeviationResult"; requestId: string; report: DeviationReport; positions: string; distances: string; max: number }
  | { type: "meshDeviationError"; requestId: string; message: string }
  /** Surface tools: label/value rows (facts only) of a finished action, the written path and the engine's warnings. */
  | { type: "surfaceToolResult"; requestId: string; tool: SurfaceToolParams["tool"]; rows: Array<[string, string]>; written: string; warnings: string[] }
  /** Surface tools: the action failed or the user cancelled a dialog (`cancelled`, no message shown as an error). */
  | { type: "surfaceToolError"; requestId: string; tool: SurfaceToolParams["tool"]; message: string; cancelled?: boolean }
  /**
   * SpaceMouse 6DOF motion event — raw device units
   * (signed 16-bit per axis, full deflection ≈ ±350), NOT camera deltas.
   * The webview deadzones + normalizes via `motionToVelocity` and applies
   * per-second speeds itself, so all tuning lives in one place and the host
   * stays a thin pipe. `buttons` is the opaque report-3 bitmask (bit 0 =
   * Fit, bit 1 = Reset by convention — model-dependent, flagged). No
   * requestId: motion is a continuous stream, not a request/response pair.
   */
  | {
      type: "spacemouse";
      motion: { tx: number; ty: number; tz: number; rx: number; ry: number; rz: number };
      buttons?: number;
    }
  /** Focused-editor command (roadmap Tier 1 "Zoom to selection") — frames
   * the webview's transient selection in the focused pane, the same choke
   * point as the Select-menu button. No requestId: fire-and-forget, with
   * guidance surfacing on the status line. */
  | { type: "zoomToSelection" }
  /** Live operation preview result — the same encoded payload `"geometry"`
   * carries, but for the speculative ops+draft replay. The webview builds a
   * detached group from it (never `viewer.setModel`) and tints it by intent;
   * `opOutcomes` lets the overlay degrade to nothing when the draft op
   * gracefully skipped, with the reason available for the status line.
   * `opBuckets` carries the draft op's own bucket (replay-tail-relative, like
   * `opOutcomes`) for per-band colouring — affected faces read distinctly
   * from retained context. */
  | {
      type: "opPreviewResult";
      requestId: string;
      meshes: EncodedMesh[];
      edges: EncodedEdge[];
      points: EncodedPoint[];
      opOutcomes?: import("./editOps").OpOutcome[];
      opBuckets?: import("./opBuckets").OpBucket[];
    }
  | { type: "opPreviewError"; requestId: string; message: string }
  | {
      type: "colorFieldResult";
      requestId: string;
      /** One value per triangle CORNER (base64 `Float32Array`), same order
       * as the currently-loaded model's own triangle soup (see
       * `src/meshioService.ts`'s `readMeshioFieldValues`). */
      values: string;
      min: number;
      max: number;
    }
  | { type: "colorFieldError"; requestId: string; message: string }
  | {
      type: "renderViewRequest";
      /** Deliberately separate from `screenshotRequest`'s requestId
        * namespace/round trip (`src/renderService.ts`'s headless multi-view
        * capture, not the interactive single-view Screenshot feature) —
        * carries camera/visibility/display-mode fields that feature has no
        * reason to. */
      requestId: string;
      /** Camera direction (target → camera), as consumed by
        * `Viewer.setViewDirection`. */
      direction: [number, number, number];
      /** Explicit camera up vector — required in practice for a near-vertical
        * `direction` (e.g. a top view) to avoid a gimbal-lock-like flip;
        * optional otherwise (defaults to `[0,1,0]`). */
      up?: [number, number, number];
      /** Burned into the returned PNG (top-left corner). */
      label: string;
      /** Entity ids to isolate to (only these are shown); omitted/empty means
        * no isolation. */
      focus?: Array<{ entityType: EntityType; entityId: string }>;
      /** Entity ids to force-hide. */
      hide?: Array<{ entityType: EntityType; entityId: string }>;
      wireframe?: boolean;
      /** Whole-model display mode for this view (`render_snapshot`'s
       *  `displayMode`). Applied through the same `applyDisplayMode` the
       *  interactive Display group uses, so every mode renders exactly as it
       *  does there. Takes precedence over `wireframe` when both are present. */
      displayMode?: DisplayMode;
      /** Optional per-triangle analysis heatmap overlay ("draft" or "thickness"). */
      heatmap?: "draft" | "thickness";
      /** Section plane for this view (`render_snapshot`'s `clip`), the same
       *  `ClipPlaneState` `.view.json` persists, applied through the clip
       *  controls' own `applyState` (stencil cap included). Sticky for the
       *  page: every later request without a `clip` keeps it, which is what
       *  lets one packet share a section; the page is disposable. */
      clip?: ClipPlaneState;
      clipPlanes?: ClipPlaneState[];
      clipBox?: ClipBoxState | null;
      /** World-space box to frame INSTEAD of the whole model
       *  (`screenshot_shape`). Framing only — must never drive the
       *  model-scoped pick threshold / helper scales. */
      frameBox?: { min: [number, number, number]; max: [number, number, number] };
      /** Draw decluttered entity id labels on the rendered snapshot. */
      entityLabels?: boolean | EntityType;
      /** Draw decluttered Part simulation role glyphs on the rendered snapshot. */
      roleGlyphs?: boolean;
    }
  | { type: "linkedCamera"; camera: LinkedCameraState }
  | { type: "camerasLinked"; enabled: boolean }
  | { type: "requestCommandCatalogue"; requestId?: string }
  | { type: "runCommand"; id: string; requestId?: string }
  | { type: "setCamera"; camera: EmbedderCameraState }
  /** Embedder: colour a meshio++ source by a scalar field, as the picker does.
   * An empty `field` returns to no colouring. Answered by `colorFieldSelection`. */
  | { type: "setColorField"; requestId?: string; field: string; kind?: "point" | "cell" };

export interface EmbedderCameraState {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  orthographic: boolean;
}

export interface CommandCatalogueEntry {
  id: string;
  title: string;
  category: string;
  shortcut?: string;
  available: boolean;
  reason?: string;
}

/**
 * Minimal camera triple shared across tabs via the host relay (roadmap "Split
 * view", Phase 3). Deliberately only direction/up/orthographic — layout,
 * display mode and clip stay independent per document. Receiver reframes from
 * its own bbox via `frameFromDirection`/`setCameraUp`/`setOrthographic`.
 */
export interface LinkedCameraState {
  viewDirection: [number, number, number];
  cameraUp: [number, number, number];
  orthographic: boolean;
}

/** One entity's induction outcome within a `selectorSynthesizeResult`. */
export interface SelectorSynthesizeResultEntry {
  entityId: string;
  query: SelectorQuery | null;
  /** The producing op's kind at synthesis time (`ops[op].op`) — the stored
   * `targetQueryKinds` tag for this field. `null` exactly when `query` is. */
  kind: string | null;
  reason?: string;
}

/** One contiguous run of triangles in `meshingResult.indices` belonging to a
 * single part (or, for `name === null`, the trailing ungrouped/default run). */
export interface MeshElementGroup {
  name: string | null;
  color: string | null;
  indexStart: number;
  indexCount: number;
}

/** Messages sent from the webview to the extension host. */
export type WebviewToHost =
  | import("../../problemtypes/cad/storage.js").SimulationRequest
  | { type: "ready" }
  /** Whether undo / redo are possible and the label of the op each would affect; sent whenever any of the four changes (never on every render). `undoLabel`/`redoLabel` are absent when the matching flag is false. */
  | { type: "historyState"; canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string }
  | { type: "log"; message: string }
  | { type: "contextLost" }
  /** Recorded presentation movie (WebM/MP4, base64-encoded — roadmap
   * "Presentation captures"): turntable orbit, explode-opening animation or
   * configuration sweep. The optional `kind` defaults to `"turntable"`; the
   * host picks the matching `-turntable` / `-explode` / `-config-sweep` save
   * name and never touches the source file. */
  | { type: "recordTurntable"; dataB64: string; mime: string; kind?: "turntable" | "explode" | "configuration-sweep" }
  | { type: "partsChanged"; parts: Part[] }
  /** Full replacement of the design rules, saved at once and checked. */
  | { type: "designRulesChanged"; rules: DesignRule[] }
  /** Full replacement of the exploded views, saved at once. */
  | { type: "explodedViewsChanged"; views: ExplodedView[] }
  /** `part` by name, or a solid. `allowance`: overlaps up to this wide are ignored, mm. */
  | { type: "removalRequest"; requestId: string; part: string; allowance?: number }
  /** `base`: the part that stays, the largest one by default. */
  | { type: "disassemblyRequest"; requestId: string; allowance?: number; base?: string }
  | { type: "designRulesCheck" }
  /** Tolerance analysis of one measurement. `limited` is false when the rule only carries the targets. */
  | { type: "toleranceRequest"; requestId: string; rule: DesignRule; limited: boolean }
  | { type: "layersChanged"; layers: Layer[]; nextId: number }
  | { type: "annotationsChanged"; annotations: Annotation[] }
  | { type: "planesChanged"; planes: ConstructionPlane[] }
  /** OpenSCAD Customizer Apply (roadmap "OpenSCAD Customizer panel in the
   * viewer"): the panel's current field values. The host validates them with
   * `validateScadOverrides` (unknown names and wrong types dropped with a
   * warning, out-of-range applied with a note — the `convert_scad` rule),
   * persists the validated set to `<model>.scad-params.json`, and reloads the
   * geometry through `resolveEffectiveSource` with the values as `-D`
   * overrides. The source file itself is never written. */
  | { type: "scadApplyOverrides"; overrides: Record<string, unknown> }
  /** `indexMap` comes with a change that moved or abandoned ops (`EditsModel.takeIndexMap`), so the host's sketch constraints follow their curves. */
  | { type: "editsChanged"; ops: EditOp[]; variables: ParamVariable[]; configurations?: Configuration[]; activeConfiguration?: string | null; indexMap?: number[] }
  /** Parameters table export: the webview serialised the variables (`serializeVariablesCsv`/`Json`); the host only prompts for a path and writes. */
  | { type: "exportVariables"; format: "csv" | "json"; text: string }
  | { type: "viewChanged"; view: ViewState }
  | { type: "openFile" }
  /** File ▸ New Blank Model… — host-only, like `openFile`: it needs no
   * document and ignores the current route, since it CREATES one. */
  | { type: "newBlank" }
  | { type: "openPath"; path: string }
  | { type: "saveSidecars" }
  | { type: "exportRequest" }
  | { type: "savePreprocessRequest" }
  | { type: "exportFrameBeams" }
  | { type: "loadPreprocessRequest" }
  | { type: "exportResult"; requestId: string; data: string; binary: boolean }
  | { type: "exportError"; requestId: string; message: string }
  | { type: "meshingChanged"; options: MeshOptions }
  /** FE Mesh panel's "Size map…" pick: the host opens a mesh file, reads one
   * scalar `point_data` array through meshio++ (clamped to the supplied
   * `sizeMin`/`sizeMax`) and answers `sizeMapFileResult`. */
  | { type: "sizeMapFileRequest"; requestId: string; sizeMin: number; sizeMax: number }
  /** FE Mesh panel's "Manifest…" pick: the host opens a manifest
   * JSON, parses recommendedElementSize/recommendedSizeRule and answers
   * `recommendedSizeResult` (native mm). */
  | { type: "recommendedSizeRequest"; requestId: string }

  | { type: "meshingGenerate"; requestId: string; options: MeshOptions; stl?: string }
  /** Extract the flow volume as a new STEP file (host prompts for the destination). External margins are in body diagonals. */
  | { type: "flowVolumeExtract"; mode: "box" | "cshape" | "internal"; upstream: number; downstream: number; lateral: number }
  /** FE Mesh panel's refinement sweep: mesh the current geometry at each of
   * `sizes` (mm) with `options`' other fields. `stl` is the displayed mesh
   * for a mesh-format source (as for `meshingGenerate`); `writeOutputs` asks
   * the host for a folder and writes one `<stem>-size-<size>.msh` per run. */
  | { type: "meshSweepRequest"; requestId: string; sizes: number[]; options: MeshOptions; stl?: string; writeOutputs?: boolean }
  | { type: "meshingExport"; requestId: string; target: MeshExportFormatId; options: MeshOptions; stl?: string; unit?: DisplayUnit; manifest?: boolean }
  | { type: "meshingCancel"; requestId: string }
  /** Apply a saved meshing preset by name — the host resolves the merged
   * (user + bundled) library itself, converts units, and writes the
   * document's `.mesh.json` (+ regenerated `.geo`), re-posting
   * `meshingOptions` so the panel re-renders. Changes settings only. */
  | { type: "meshPresetApply"; name: string }
  /** Save the current options as a preset; the host prompts for a name. */
  | { type: "meshPresetSaveCurrent" }
  | { type: "meshPresetDelete"; name: string }
  | { type: "screenshotButtonClicked" }
  /** `mergeFacets` is the Mesh Health panel's "Merge facets" checkbox: promote with one planar face per
   * near-coplanar facet (`meshFacetMerge.ts`) instead of one per triangle. Absent/false = per triangle. */
  | { type: "promoteToBrepButtonClicked"; mergeFacets?: boolean }
  /** Mesh Health panel: segment the mesh's whole surface, replace its patches
   * with exact analytic faces (`fit_mesh_to_cad`) and save the fitted solid as
   * a brand-new STEP file. Like `promoteToBrepButtonClicked`, the host owns
   * the whole flow (save dialog → fit → write → summary status); the webview
   * only gates the click on a report showing at least one component that
   * closed. */
  | { type: "fitMeshToCadButtonClicked" }
  | { type: "repairMeshButtonClicked" }
  /** Repair panel: diagnose the open mesh source's surface (read-only, meshio++ 22 `diagnose`); answered by `meshDiagnoseResult`/`meshDiagnoseError`. Sent automatically when a mesh source opens. */
  | { type: "meshDiagnoseRequest"; requestId: string }
  /** Repair panel: run the repair ladder and save the result as a NEW STL (the host asks where); answered by `meshRepairResult`/`meshRepairError`/`meshRepairCancelled`. */
  | { type: "meshRepairRequest"; requestId: string; options?: MeshRepairOptions }
  /** B-rep Health panel's **Rebuild valid solid…** button: one-shot export of the edited B-rep as a new valid STEP via skin + fTetWild + fitCad (host owns save dialog; never overwrites the source). */
  | { type: "rebuildBrepButtonClicked" }
  /** Primitives panel (Tier 1 "Primitive-recognition panel"): one-shot
   * actions over the last recognized report. Like `promoteToBrepButtonClicked`,
   * the host owns the whole flow from here (for Export: format quick-pick →
   * unit quick-pick → save dialog; for Save-macro: name prompt → library
   * write; for Apply the webview pushes onto its own op stack directly and
   * never posts this), so there is nothing to correlate and no result message:
   * success/failure come back through the generic `status`/`error` messages. */
  | { type: "decomposeExportClicked" }
  | { type: "decomposeSaveMacroClicked" }
  | { type: "screenshotResult"; requestId: string; data: string }
  | { type: "screenshotError"; requestId: string; message: string }
  | { type: "massPropertiesRequest"; requestId: string; entityId: string | null }
  /** Parts-section "Copy BOM" button: no params beyond `requestId` — the host
   * reads the sidecar Parts and replays the current (tail) ops itself, so the
   * TSV always reflects the live model rather than a stale client snapshot. */
  | { type: "bomRequest"; requestId: string }
  /** Parts-section "Copy hole table" button: like `bomRequest`, no params —
   * the host replays the current (tail) ops itself. Needs no Parts. */
  | { type: "holeTableRequest"; requestId: string }
  /** Parts panel: pick the previous revision of this file and look for its Parts here. */
  | { type: "carryPartsRequest"; requestId: string }
  /** Clash panel: check one Part against another (volumes only — same
   * Part-name resolution the `check_interference` MCP tool applies). */
  | { type: "clashCheckRequest"; requestId: string; partA: string; partB: string; minClearance?: number }
  /** Clash panel: check every Part against every other in one call. */
  | { type: "clashCheckAllRequest"; requestId: string; maxPairs?: number; maxBooleans?: number; minClearance?: number }
  /** Clash panel Interfaces table: classify face contacts within `tolerance` (mm) over every Part with solids. */
  | { type: "interfacesRequest"; requestId: string; tolerance: number; maxFacePairs?: number }
  /** Inspector card: classify the entity the user just selected. */
  /** Run a saved macro, appending its compiled ops to the edit history. */
  | { type: "macroRun"; name: string; parameters: Record<string, string> }
  /** Save the current op stack as a macro; the host prompts for a name. */
  | { type: "macroSaveCurrent" }
  | { type: "macroDelete"; name: string }
  | { type: "entityFactsRequest"; requestId: string; entityId: string }
  /** Re-resolve a stored SelectorQuery from a pasted Copy-reference block (roadmap: select by typed/pasted id list). */
  | { type: "resolveSelectorRequest"; requestId: string; query: SelectorQuery }
  /** Grow across tangent/smooth faces or find similar analytic faces (B-rep). */
  | { type: "selectEntitiesRequest"; requestId: string; entityId: string; mode: "grow" | "similar"; maxAngleDeg?: number }
  /** Pin the given entities as a stored operand query: the host induces one
   * query per id against op `op`'s `role` bucket (see `selectorSynthesizeResult`).
   * The webview sends the whole picked set in one round trip; the host answers
   * per id. B-rep sources only — like `entityFactsRequest`, a mesh source has
   * no bucket classification to induce from, so the host answers with
   * `selectorSynthesizeError` instead. */
  | { type: "selectorSynthesizeRequest"; requestId: string; op: number; role: string; entityIds: string[] }
  | { type: "standardPartsSearchRequest"; requestId: string; q: string; page?: number }
  | { type: "standardPartsInsertRequest"; requestId: string; id: string; suggestedName: string }
  /** Ask the host to fetch thumbnails for one rendered search page. `ids`
   * are the row part ids currently shown; `searchId` is the search's
   * `requestId` the rows came from. Fire-and-forget — failures surface as
   * absent thumbnails (text fallback), never as an error message. */
  | { type: "standardPartsThumbsRequest"; searchId: string; ids: string[] }
  | { type: "importSvgRequest" }
  | { type: "importDxfRequest" }
  /** File ▸ Export Silhouette SVG/DXF… — like `exportRequest`, the host owns
   * the whole flow from here (view quick-pick → unit quick-pick → save dialog),
   * so there is nothing to correlate and no result message: success/failure come
   * back through the generic `status`/`error` messages. */
  | { type: "exportSvgRequest" }
  /** File ▸ Report Issue… and a ⚠ history row's button. `opIndex` (full-history index) names the op the draft is about;
   * omitted = the first op that did not apply. `error` is a replay or kernel message to include (redacted by the host). */
  | { type: "reportIssueRequest"; opIndex?: number; error?: string }
  | { type: "exportDxfRequest" }
  /** File ▸ Export Technical Drawing… — the hidden-line counterpart of the two
   *  silhouette exports; the host owns the view/unit picks and the save dialog. */
  | { type: "exportDrawingRequest" }
  /** File ▸ Export Drawing Sheet… — several views on one sheet with a title
   *  block; the host owns the format/paper picks and the save dialog. */
  | { type: "exportSheetRequest" }
  /** Live operation preview (roadmap item, closed): the webview's open Edits
   * form changed — replay the current ops PLUS this not-yet-committed draft
   * op and post the resulting geometry back for a tinted overlay. The webview
   * builds `op` through the exact same builder the Apply button uses, so
   * preview and commit can never disagree; the host treats it as purely
   * speculative (separate cache key, nothing persisted, no sidecar write).
   * Never posted for mesh sources — their preview is entirely client-side. */
  | {
      type: "opPreviewRequest";
      requestId: string;
      op: import("./editOps").EditOp;
    }
  | {
      type: "measureExactRequest";
      requestId: string;
      kind: ExactMeasureKind;
      entityIdA: string;
      /** Required for `kind: "distance"`, absent otherwise. */
      entityIdB?: string;
    }
  | { type: "renderViewResult"; requestId: string; data: string }
  | { type: "renderViewError"; requestId: string; message: string }
  | { type: "colorFieldRequest"; requestId: string; field: string; kind: "point" | "cell" }
  | { type: "meshHealRequest"; requestId: string; autoDecimate?: boolean }
  /** Run one validated meshio++ operation (see `src/meshioOps.ts`) against the
   * currently-open meshio++ source. The host owns the save dialog + write
   * (`promptSaveAndWrite`, same shape as Repair), so success/failure also
   * surface through the generic `status`/`error` messages — this pair only
   * carries the per-step report back to the panel. */
  | { type: "meshioOpsRequest"; requestId: string; ops: MeshioOpSpec[] }
  | { type: "remeshRequest"; requestId: string; source: "file" | "generated"; options: import("./mmgOptions").MmgOptions; meshOptions: MeshOptions; stl?: string }
  | { type: "fitRegionRequest"; requestId: string; point: [number, number, number] }
  /** Primitive-recognition panel: run `recognizePrimitives` over the
   * currently-open B-rep source. No params beyond `requestId` — the host
   * reads the source bytes + tail ops itself, so the report always reflects
   * the live model rather than a stale client snapshot. */
  | { type: "primitiveRecognizeRequest"; requestId: string }
  /** B-rep Health panel: run `checkBrepHealth` over the open B-rep. The host
   * reads source bytes + tail ops itself. `selfIntersection` (session-only
   * checkbox state, default off) opts into the sampled self-intersection
   * fact (the sampled self-intersection roadmap item) — always present on the wire so the host never
   * distinguishes an omitted flag from false. */
  | { type: "brepHealthRequest"; requestId: string; selfIntersection: boolean }
  /** Passages panel: analyze the open B-rep's narrow gaps against the current
   * mesh size and Parts. The host reads source, tail ops, Parts and the stored
   * mesh options itself. */
  | { type: "passagesRequest"; requestId: string; targetCells: number }
  /** Small-features panel: rank small faces/holes/fillets/short edges for the
   * open B-rep against an explicit sizeMax or bbox diagonal / 20. */
  | { type: "smallFeaturesRequest"; requestId: string; sizeMax?: number }
  /** Feature sizes panel: the distribution of edge lengths, face areas or solid volumes. */
  | { type: "featureSizesRequest"; requestId: string; entity: "edge" | "face" | "solid" }
  /** FE Mesh panel, Struct row ▸ Check: the edited B-rep's hex readiness. */
  | { type: "hexReadinessRequest"; requestId: string }
  /** Printability panel: measure the open model. `process`/`plate` are bundled
   * names (the host resolves them); `up` is the build direction the overlay
   * shows; `stl` as for meshingGenerate (a mesh source's displayed, edited mesh). */
  /** Draft panel: measure draft/undercuts of the open model along `pull` (an axis name);
   * `stl` as for printabilityRequest. */
  | { type: "draftRequest"; requestId: string; pull: string; minDraftDeg?: number; twoSided?: boolean; stl?: string }
  /** Curvature panel check: overlay arrays + iso-lines computed host-side for the current document (B-rep only). */
  | { type: "curvatureRequest"; requestId: string }
  /** Sketch panel Solve: solve the sidecar constraints host-side (PlaneGCS in
   * the kernel worker); a clean solve writes numbers back and replays. Optional
   * drag fixes one point at a target for that solve only (viewer-level drag). */
  | { type: "sketchSolveRequest"; drag?: SketchDragRequest }
  /** Sketch panel click-to-place: append ops + inferred constraints host-side
   * (pure sketchCreate), solve and persist/replay on creation. */
  | { type: "sketchCreateRequest"; request: SketchCreateRequest }
  /** Sketch panel From face: redraw this flat face as sketch ops with their constraints and, with `dimensions`, variables. */
  | { type: "sketchFromFaceRequest"; face: string; dimensions: boolean }
  /** Sketch panel Use edge: follow these model edges in the sketch. Without `planeId` the plane is that of the sketch at the end of the list. */
  | { type: "sketchUseEdgeRequest"; edges: string[]; planeId?: string }
  /** Sketch panel reference image: host opens an image picker and returns a
   * data URL payload (display-only, never persisted). */
  | { type: "sketchUnderlayRequest"; requestId: string }
  /** Sketch panel Trim/Extend: edit one addLine/addArc op to its intersection
   * with the selected cutter curves (host-side pure intersection maths; writes
   * only the target op's numeric fields in the edits sidecar, then replays). */
  | { type: "sketchTrimExtendRequest"; action: "trim" | "extend"; targetOp: number; cutterOps: number[]; end: "start" | "end" }
  /** Sketch panel Dimension tool: create/update a document variable, add a
   * variable-driven constraint and solve it host-side (clean only persists). */
  | { type: "sketchDimensionRequest"; request: import("./sketchDimension").SketchDimensionRequest }
  /** Sheet-metal panel check: develop the flat pattern at the caller's K-factor (B-rep only). */
  | { type: "sheetRequest"; requestId: string; kFactor: number }
  /** Symmetry panel check: principal-plane reflection ratios host-side (B-rep only). */
  | { type: "symmetryRequest"; requestId: string }
  /** FE Mesh panel "Check the layers fit": `stl` as for printabilityRequest. */
  | { type: "wallFitRequest"; requestId: string; totalHeight: number; stl?: string }
  | { type: "printabilityRequest"; requestId: string; process?: string; plate?: string; up: Axis; overhangLimitDeg?: number; stl?: string }
  /** Parametric variable sweep (Variables panel): evaluate volume/bbox across 1-D overrides without mutating sidecars. */
  | {
      type: "variableSweepRequest";
      requestId: string;
      axisName: string;
      points: Array<{ index: number; overrides: Record<string, number> }>;
    }
  | { type: "variableSweepCancel"; requestId: string }
  /** Look on a copy for a size at which the fillet or chamfer at `index` of the full history builds. */
  | { type: "blendSizeRequest"; requestId: string; index: number }
  /** Find the range of one variable without writing any sidecar. */
  | { type: "variableRangeRequest"; requestId: string; variable: string }
  /** FE Mesh ▸ Quality gate: gate the last generated mesh (the host keeps its
   * MSH text per document) against `require`. The host answers with
   * `qualityGateError` when no mesh has been generated, or for a malformed
   * threshold text. */
  | { type: "qualityGateRequest"; requestId: string; require: string }
  /** FE Mesh ▸ Deviation: generate with these options (as Generate would) and
   * measure the boundary against the reference. `stl` as for meshingGenerate. */
  | { type: "meshDeviationRequest"; requestId: string; tolerance: number; options: MeshOptions; stl?: string }
  /** Surface tools panel (B-rep sources, STEP/IGES): one of two one-shot, kernel-free surface operations on the OPEN document's CAD. The host owns the file dialogs (project: pick the mesh to snap, then a save path; prism: a save path), runs it in the kernel worker and replies with `surfaceToolResult` / `surfaceToolError`, correlated by `requestId`. Neither the CAD source nor the picked mesh is ever written. */
  | ({ type: "surfaceToolRequest"; requestId: string } & SurfaceToolParams)
  | { type: "setCamerasLinked"; enabled: boolean }
  | { type: "commandCatalogue"; requestId?: string; commands: CommandCatalogueEntry[] }
  | { type: "runCommandResult"; requestId?: string; id: string; ok: boolean; reason?: string }
  /** Reply to `setColorField`: `ok` means the field was picked (its values load
   * after). `available` lists the fields that can be picked. */
  | { type: "colorFieldSelection"; requestId?: string; ok: boolean; field?: string; kind?: "point" | "cell"; available: Array<{ field: string; kind: "point" | "cell" }>; reason?: string }
  | {
      type: "selectionChanged";
      counts: Record<EntityType, number>;
      parts: string[];
      sample: Array<{ entityType: EntityType; entityId: string }>;
    }
  | { type: "panelFocused"; panelId: string }
  | { type: "cameraChanged"; camera: EmbedderCameraState };

/** Parameters of the Surface tools panel's two actions (`surfaceToolRequest`). */
export type SurfaceToolParams =
  | { tool: "projectToCad"; maxDistance: number }
  | { tool: "prismLayers"; targetSize: number; firstHeight: number; numLayers: number; growth: number; reverse: boolean };

/** Encode a typed array to a base64 string for postMessage transport. */
export function encodeBuffer(arr: Float32Array | Uint32Array | Int32Array): string {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
}
