import type { EditOp, EditOpKind, ExprMap, Vec3, OpOutcome, PointRef, PointRefs, FrameProfileSpec } from "../editOps";
import { GUIDE_KINDS, pointRefSpec } from "../editOps";
import { CORE_DEFAULT, CORE_MAX, CORE_MIN, divisionOf, type DividedPattern, type Division } from "../dividedDisk";
import type { ConstructionPlane } from "../protocol";
import type { OpBucket } from "../opBuckets";
import { bucketSummary } from "../opBuckets";
import { evalExpr } from "../paramExpr";
import { normalizeDecimalComma } from "../localeNumber";
import { inspectNumericField, type NumericFieldBinding } from "./handleDrag";
import { profilePlacementFromPlane } from "../planeFrame";
import { OP_CATALOG, describeOp, type CatalogCategory, type PanelOpId } from "./opCatalog";
import { PIPE_TABLE_EXAMPLE, pipeTableText } from "../pipeTable";
import type { PipeSizes } from "../pipeTable";
import { pipeTableField } from "./pipeNetworkForm";
import { QUERYABLE_PANEL_FORMS, catalogLocation, allCatalogEntries } from "./opCatalog";
import { OP_ICONS } from "./opIcons";
import { allHoleSizes, depthPresetsFor, findHoleSize } from "../holeStandards";
import { frameDimensions, STARTER_FRAME_PROFILES, type FrameProfile } from "../frameMembers";
import { TOOLBAR_ICONS } from "../toolbarIcons";
import { glyph } from "../uiGlyphs";
import { attachExpressionAutocomplete } from "./expressionAutocomplete";

// Re-exported for compatibility — `describeOp` now lives in the pure, headless-
// testable opCatalog module.
export { describeOp };

/** A transform op without its `targets` — the panel collects params; the wiring
 * injects the selected entity ids before pushing it to the op-stack.
 *
 * Every draft may carry an `exprs` annotation (field path → expression string)
 * for numeric fields the user typed as expressions over the document's
 * variables — the panel evaluates them for the numeric values and the wiring
 * copies `exprs` onto the pushed op so the binding survives. */
export type TransformDraft = (
  | { kind: "translate"; vec: Vec3 }
  | { kind: "rotate"; axisPoint: Vec3; axisDir: Vec3; angleDeg: number }
  | { kind: "scale"; center: Vec3; factors: Vec3 }
  | { kind: "mirror"; planePoint: Vec3; planeNormal: Vec3; planeId?: string }
) & { exprs?: ExprMap };

export type BooleanKind = "union" | "subtract" | "intersect";

/** A feature-modeling op minus its profile/path operands (the wiring supplies those
 * from the selected faces/edges before pushing to the op-stack). */
export type FeatureDraft = (
  | { kind: "extrude"; dir: Vec3; length: number; length2?: number; symmetric?: boolean; taperDeg?: number }
  | { kind: "revolve"; axisPoint: Vec3; axisDir: Vec3; angleDeg: number }
  | { kind: "sweep" }
  | { kind: "loft"; smoothing?: boolean; takeoff?: { startDeg?: number; endDeg?: number } }
  | { kind: "rib"; dir: Vec3; blendRadius: number }
  | {
      kind: "wrap"; target: "cylinder" | "cone"; axisPoint: Vec3; axisDir: Vec3;
      radius: number; halfAngleDeg: number; thickness: number;
      variant: "emboss" | "engrave" | "standalone";
    }
  | {
      kind: "frameMembers"; profile: FrameProfileSpec;
      angleDeg: number; corner: "mitre" | "butt"; throughFirst: boolean; fitEnds: boolean;
      /** What the joints among the selected points free; none when absent. */
      hinges?: "both" | 2 | 3;
    }
) & { exprs?: ExprMap; thin?: number; thinOuter?: number; pickRaw?: string };

/** A primitive-creation draft — self-contained (no selection needed), pushed
 * straight to an `EditOp` by the wiring. */
export type PrimitiveDraft = (
  | { kind: "addBox"; center: Vec3; size: Vec3 }
  | { kind: "addSphere"; center: Vec3; radius: number }
  | ({ kind: "addCylinder"; center: Vec3; axis: Vec3; radius: number; height: number } & Division)
  | { kind: "addCone"; center: Vec3; axis: Vec3; radius1: number; radius2: number; height: number }
  | { kind: "addTorus"; center: Vec3; axis: Vec3; majorRadius: number; minorRadius: number }
  | { kind: "addPrism"; center: Vec3; axis: Vec3; radius: number; sides: number; height: number }
  | { kind: "addWedge"; center: Vec3; axis: Vec3; up: Vec3; dx: number; dy: number; dz: number; ltx: number }
  | { kind: "addPipeTee"; start: Vec3; end: Vec3; branchEnd: Vec3; radius: number; thickness: number; branchRadius: number; branchThickness: number; junction: "sharp" | "chamfer" | "fillet"; junctionSize: number; endThickness: number; branchEndThickness: number; endLength: number }
  | ({ kind: "pipeNetwork"; table: string; /** The edit this table came from and takes the place of. */ replaces?: number } & PipeSizes)
) & { exprs?: ExprMap };

/** A hole draft minus its `targets` (the wiring injects the selected volumes) —
 * subtractive, cut into existing bodies. Works on every format (mesh CSG too). */
export type HoleDraft = (
  | { kind: "addHole"; position: Vec3; axis: Vec3; radius: number; depth: number }
  | { kind: "addCounterboreHole"; position: Vec3; axis: Vec3; radius: number; depth: number; cbRadius: number; cbDepth: number }
  | { kind: "addCountersinkHole"; position: Vec3; axis: Vec3; radius: number; depth: number; csRadius: number; csAngleDeg: number }
) & { exprs?: ExprMap };

/** A 2D profile draft — self-contained (no selection needed), builds a standalone
 * flat face you can later pick (Surf mode) as a profile for Extrude/Revolve/
 * Sweep/Loft. B-rep only (meshes have no sketch/exact topology). */
export type ProfileDraft = (
  | ({ kind: "addCircleProfile"; center: Vec3; normal: Vec3; radius: number; planeId?: string; offsetU?: number; offsetV?: number } & Division)
  | { kind: "addRectangleProfile"; center: Vec3; normal: Vec3; up: Vec3; width: number; height: number; planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number }
  | { kind: "addPolygonProfile"; center: Vec3; normal: Vec3; up: Vec3; radius: number; sides: number; planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number }
  | { kind: "addEllipseProfile"; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number }
  | { kind: "addRoundedRectangleProfile"; center: Vec3; normal: Vec3; up: Vec3; width: number; height: number; cornerRadius: number }
  | { kind: "addSlotProfile"; center: Vec3; normal: Vec3; up: Vec3; length: number; width: number }
  | { kind: "addTrapezoidProfile"; center: Vec3; normal: Vec3; up: Vec3; bottomWidth: number; topWidth: number; height: number }
) & { exprs?: ExprMap; guide?: boolean };

/** A wireframe-primitive draft — self-contained (no selection needed), builds a
 * standalone point/line/arc. B-rep only (meshes have no sketch/exact topology). */
export type WireframeDraft = (
  | { kind: "addPoint"; position: Vec3 }
  | { kind: "addLine"; start: Vec3; end: Vec3 }
  | { kind: "addArc"; center: Vec3; normal: Vec3; radius: number; startAngleDeg: number; endAngleDeg: number }
  | { kind: "addPolyline"; points: Vec3[]; closed: boolean }
  | { kind: "addThreePointArc"; p1: Vec3; p2: Vec3; p3: Vec3 }
  | { kind: "addSpline"; points: Vec3[] }
  | { kind: "addBezier"; controlPoints: Vec3[] }
  | { kind: "addEllipseArc"; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number; startAngleDeg: number; endAngleDeg: number }
  | { kind: "addHelix"; center: Vec3; axis: Vec3; radius: number; pitch: number; turns: number }
  | { kind: "addParametricCurve"; x: string; y: string; z: string; sMin: number; sMax: number; samples: number; as: "spline" | "polyline"; close: boolean; plane?: { origin: Vec3; normal: Vec3; up: Vec3 } }
) & { exprs?: ExprMap; guide?: boolean; /** `point-N` references standing in for coordinate slots (their `at` already fills the slot's Vec3). */ pointRefs?: PointRefs };

/** A modify-op draft minus its selection operands: shell's `openingFaces` and
 * defeature's `faces` come from the selected surfaces, splitFace's `face` (plus
 * its `edgeIds`) likewise, and split/section `targets` from the selected volumes
 * (the wiring injects both). B-rep only. */
export type ModifyDraft = (
  | { kind: "shell"; thickness: number }
  | { kind: "draft"; angleDeg: number; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string }
  | { kind: "defeature" }
  | { kind: "unifySameDomain" }
  | { kind: "deleteSolids" }
  | { kind: "midSurface" }
  | { kind: "splitByPlane"; planePoint: Vec3; planeNormal: Vec3; planeId?: string; extendFace?: string; extrudeEdges?: { dir: Vec3 }; keep: "both" | "positive" | "negative" }
  | { kind: "splitFace"; p1: Vec3; p2: Vec3 }
  | { kind: "addFaceArea"; shape: "circle" | "rectangle" | "polygon"; center: Vec3; radius: number; width: number; height: number; direction: Vec3; points: Vec3[] }
  | { kind: "section"; planePoint: Vec3; planeNormal: Vec3; planeId?: string }
  | { kind: "drill"; dir: Vec3; length?: number; upToFace?: string }
) & { exprs?: ExprMap; pickRaw?: string };

/** Align draft minus its `targets` (the wiring injects the selected volumes) —
 * a pure rigid move, like translate, so it works on every format. */
export type AlignDraft = { axis: "x" | "y" | "z"; extent: "min" | "center" | "max"; to: number } & { exprs?: ExprMap };

/** A linear/circular pattern draft minus its `targets` (the wiring injects the
 * selected volumes) — pure rigid transforms, so both work on every format. */
export type PatternDraft = (
  | { kind: "patternLinear"; direction: Vec3; spacing: number; count: number }
  | { kind: "patternCircular"; axisPoint: Vec3; axisDir: Vec3; angleDeg: number; count: number }
  | { kind: "patternPoints"; base: Vec3; points: (Vec3 | string)[] }
  | { kind: "patternPath"; count: number; spacing: number; align: boolean }
) & { exprs?: ExprMap };

export interface EditsPanelCallbacks {
  /** The user toggled the docked form placement (never fired by `setDocked` restores). */
  onFormDockChange?: (docked: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  /** Remove a single op from anywhere in the history list (not just the last one). */
  onRemoveOp: (index: number) => void;
  /** Suppress/unsuppress and/or rename the op at `index` (wired to `EditsModel.setState`). */
  /** ⚠ row's "Report" button: draft an issue about this op. */
  onReportIssue?: (index: number) => void;
  /** A fillet or chamfer row's "Use <size>" button. */
  onUseWorkingSize?: (index: number) => void;
  onSetOpState: (index: number, state: { suppressed?: boolean; label?: string | null }) => void;
  /** Put ops `from..to` (inclusive) into history folder `name`, or out of any folder with `null` (wired to `EditsModel.setFolder`). */
  onSetFolder?: (from: number, to: number, name: string | null) => void;
  /** Move the op at `from` so it ends up at index `to` (history drag, or Alt+↑/↓ on a focused row). The wiring shows the refusal reason. */
  onMoveOp?: (from: number, to: number) => void;
  /** Jump the op stack straight to timeline position `index` in one splice
   * (op-history scrubbing): applied rows roll the
   * model back past them, pending-redo rows re-apply through them. Wired
   * straight to `EditsModel.jumpTo`. */
  onJumpTo: (index: number) => void;
  /** Apply a transform to the current selection (the wiring supplies targets). */
  onApplyTransform: (draft: TransformDraft) => void;
  /** The currently picked `point-N` entities in pick order, each with its position in model coordinates — feeds the curve forms' "Use picked points" (roadmap "Define lines, arcs and curves from preexisting points"). Empty (with a status hint from the wiring) when no point is picked. */
  onUsePickedPoints: () => Array<{ id: string; position: Vec3 }>;
  /** Centre of the one selected face in model coordinates; null when not exactly one is selected. */
  onFaceCentre: () => Vec3 | null;
  /** Capture the current selection as boolean operand A; returns its size. */
  onCaptureBooleanA: () => number;
  /** Apply a boolean of captured-A against the current selection (operand B). */
  onApplyBoolean: (kind: BooleanKind) => void;
  /** Apply a fillet/chamfer of the given amount to the selected edges (B-rep only).
   * `exprs` (if any) keys the amount as `"amount"` — the wiring remaps it to the
   * op's real field name (`radius`/`distance`). */
  onApplyFillet: (kind: "fillet" | "chamfer", amount: number, exprs?: ExprMap, amount2?: number) => void;
  /** Apply a feature-modeling op; operands come from the selected faces/edges (B-rep only). */
  onApplyFeature: (draft: FeatureDraft) => void;
  /** Write the frames of the edit history as a beam mesh. */
  onExportFrameBeams: () => void;
  /** Capture the selected edge as the sweep path; returns its id, or null when
   * nothing suitable is selected. Needed because a sweep's profile and its path
   * are BOTH edge picks once open-wire profiles exist. */
  onCaptureSweepPath: () => string | null;
  /** Forget the captured sweep path (back to "the one selected edge is the path"). */
  onClearSweepPath: () => void;
  /** Capture the selected face as the rib terminator; returns its id, or null
   * when nothing suitable is selected. The spine (edges) and the terminator
   * (face) live in different pick modes, but capturing keeps the terminator
   * stable across selection changes, like the sweep path. */
  onCaptureRibTerminator: () => string | null;
  /** Forget the captured rib terminator (a rib cannot apply without one). */
  onClearRibTerminator: () => void;
  /** Capture the current selection as one more loft section; returns the new count. */
  onCaptureLoftSection: () => number;
  /** Forget every captured loft section (back to "the selected faces are the sections"). */
  onClearLoftSections: () => void;
  /** Capture the selected edges as the loft guide rail (replaces any previous
   * rail); returns the captured ids. Needed because rail edges and wire-profile
   * section edges are BOTH Line-mode picks. */
  onCaptureLoftRail: () => string[];
  /** Forget the captured loft rail (back to an unsteered loft). */
  onClearLoftRail: () => void;
  /** Capture the selected face as the extrude terminator; returns its id, or
   * null when nothing suitable is selected. Needed because the profile and
   * the terminator are BOTH face picks — a flat Surf-mode selection cannot
   * express which face terminates. */
  onCaptureTerminator: () => string | null;
  /** Forget the captured terminator (back to "Length extrudes by the typed amount"). */
  onClearTerminator: () => void;
  /** Explode the assembly: spread bodies radially by `factor` (all formats). */
  onApplyExplode: (factor: number, exprs?: ExprMap) => void;
  /** Live-preview drag of the Explode slider — moves the already-displayed
   * model directly, no host round-trip, no edit op. */
  onExplodePreview: (factor: number) => void;
  /** Discards any in-progress Explode preview (leaving the form / switching
   * ops) without committing it as an edit op. */
  onExplodePreviewCancel: () => void;
  /** Mate: align the first selected face onto the second (B-rep only). */
  onApplyMate: () => void;
  /** Align the selected volumes' bbox extent along an axis to an absolute
   * coordinate (the wiring supplies targets; all formats). */
  onApplyAlign: (draft: AlignDraft) => void;
  /** Linear/circular array of the selected volumes (the wiring supplies
   * targets; all formats). */
  onApplyPattern: (draft: PatternDraft) => void;
  /** Apply a modify op (shell/split/section); operands come from the selection (B-rep only). */
  onApplyModify: (draft: ModifyDraft) => void;
  /** Add a new primitive body at the given placement (no selection needed; all formats). */
  onApplyPrimitive: (draft: PrimitiveDraft) => void;
  /** Cut a hole into the selected volumes (the wiring supplies targets; all formats). */
  onApplyHole: (draft: HoleDraft) => void;
  /** Add a new standalone flat profile face (no selection needed; B-rep only). */
  onApplyProfile: (draft: ProfileDraft) => void;
  /** Add a new standalone point/line/arc (no selection needed; B-rep only). */
  onApplyWireframe: (draft: WireframeDraft) => void;
  /** Build a flat face from the currently-selected lines (Line mode, B-rep only). */
  onBuildSurfaceFromLines: () => void;
  /** Build a solid by sewing the currently-selected surfaces (Surf mode, B-rep only). */
  onBuildVolumeFromSurfaces: () => void;
  /** Build a stadium slot face from the currently-selected edge (Line mode, B-rep only). */
  onBuildEdgeSlot: (width: number) => void;
  /** Fill the selected closed edge loop with a smooth, generally non-planar face (B-rep only). */
  onBuildSurfaceFilling: () => void;
  /** Round (`radius`) or bevel (`chamfer`, optional `chamfer2`) the corner between the two selected sketch segments. */
  onBuildFilletProfile: (radius?: number, chamfer?: number, chamfer2?: number) => void;
  /** Fired whenever the open param form changes (a different op button
   * clicked, or the form collapsed — `null`). Lets `main.ts` show/hide/
   * retarget the Transform Gizmo for `"translate"`/`"rotate"`/`"scale"`
   * without this panel needing to know the gizmo exists. */
  onFormChanged: (id: PanelOpId | null) => void;
  /** Intent tint of an op's preview (`add` green, `cut` red, `ref` blue) for the form header's chip; `undefined` = neutral. */
  opTint?: (id: PanelOpId) => "add" | "cut" | "ref" | undefined;
  /** A field in the open op form changed (or the form just opened) — the live
   * operation preview re-reads {@link EditsPanel.currentDraft} and schedules a
   * debounced preview. Fired from one delegated listener on `#edits-params`
   * (plus the point-list add/remove buttons, whose clicks change the draft
   * without an `input` event); never fired for the Explode form, which keeps
   * its own slider preview. */
  onPreviewDraftChanged: () => void;
  /** The open form went away (op switched or collapsed) — any in-flight or
   * pending preview is discarded. Fired BEFORE the replacement form renders,
   * so a stale preview can never outlive the form it came from. */
  onPreviewCancel: () => void;
  /** Transiently highlights a bucket chip's face ids in the viewport (roadmap
   * "Selector synthesis" Phase 1) — `null` clears the highlight and restores
   * the real selection's rendering. The ids are `face-N` strings; the wiring
   * maps them to `{entityType: "surface"}` entities. */
  onHighlightBucket: (ids: string[] | null) => void;
  /** Pointer over (or off) an applied history row: transiently tints the faces its op produced
   * (`ids`), `null` on leave. Never touches the selection; the wiring repaints the real one. */
  onHoverBucket?: (ids: string[] | null) => void;
  /** Induce a stored operand query for the currently-selected faces against
   * the given producing op's `role` bucket (the "pin as query" row in
   * `QUERYABLE_PANEL_FORMS` forms). The wiring reads the live selection,
   * posts `selectorSynthesizeRequest`, and stages the result as pending for
   * the open form — attached at Apply only while the selection still names
   * the same faces. Takes raw bucket coordinates, never a draft. */
  onSynthesizeQuery: (op: number, role: string) => void;
}

type TabId = "geometry" | "edit";
type SubtabId = "2d" | "3d";

/**
 * The Edits panel: two top-level tabs — GEOMETRY (creation ops, split into
 * 2D / 3D subtabs) and EDIT (modification ops, one categorized list) — each a
 * grid of icon op-buttons (`OP_CATALOG` drives the structure, `OP_ICONS` the
 * placeholder glyphs). Clicking an op button opens its parameter form in the
 * single shared `#edits-params` area below the grid; clicking it again
 * collapses the form. The shared undo/redo/Clear header and the single op-
 * history list are unchanged — there is only one op stack regardless of which
 * tab an op came from. Inline inputs are used throughout (VS Code webviews
 * block `prompt()`).
 *
 * Numeric fields accept expressions over the document's variables (`L*2`): the
 * field readers ({@link readNum}/{@link readVec}/{@link rowVec}) evaluate them
 * against {@link setVariables}' values and side-collect the raw strings into
 * `pendingExprs`; the callbacks are wrapped once in the constructor
 * ({@link wrapCallbacks}) to attach the collected map to the outgoing draft —
 * or abort the apply with an inline error if any expression failed — so the
 * ~40 per-op apply closures stay untouched.
 */

/** Rounds to 6 decimal places — used only for display when the Transform
 * Gizmo pushes a live-dragged value into a field, so a float's long tail
 * doesn't render as visual noise in the input. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export class EditsPanel {
  private readonly body: HTMLElement;
  private readonly compose: HTMLElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly clearBtn: HTMLButtonElement;

  private activeTab: TabId = "geometry";
  private activeSubtab: SubtabId = "2d";
  private activeOp: PanelOpId | null = null;
  /** The op whose history-row bucket chip is currently highlighted in the
   * viewport (click-toggle). Reset on every render — a model rebuild already
   * restores the real selection's rendering via `refreshColors()`. */
  private activeBucketOp: number | null = null;
  private hoverActive = false;
  private pinnedBucketIdsByOp = new Map<number, string[]>();

  /** Face ids of the chip currently pinned by a click, or null. */
  private pinnedBucketIds(): string[] | null {
    return this.activeBucketOp === null ? null : this.pinnedBucketIdsByOp.get(this.activeBucketOp) ?? null;
  }
  /** Panel-local mirror of the captured boolean-A count (display only; the ids
   * themselves live in the wiring). Survives form re-renders. */
  private booleanACount = 0;
  private sweepPath: string | null = null;

  private loftSectionCount = 0;

  private loftRail: string[] = [];

  private terminator: string | null = null;

  private ribTerminator: string | null = null;
  private readonly tabButtons = new Map<TabId, HTMLButtonElement>();
  private readonly subtabButtons = new Map<SubtabId, HTMLButtonElement>();
  private readonly tabContents = new Map<string, HTMLElement>(); // "geometry:2d" | "geometry:3d" | "edit"
  private readonly opButtons = new Map<PanelOpId, HTMLButtonElement>();
  private subtabRow!: HTMLElement;
  private paramsEl!: HTMLElement;

  /** B-rep-only controls (per-op buttons + the whole 2D subtab); disabled for mesh sources. */
  private brepOnlyEls: HTMLElement[] = [];
  private brepOnlyIds = new Set<PanelOpId>();
  private brepSource = true;

  /** Evaluated variable name → value map for expression fields (see setVariables). */
  private variableValues: Record<string, number> = {};
  /** Expressions collected by the field readers during the current apply click. */
  private pendingExprs: ExprMap = {};
  /** Evaluation failures collected during the current apply click (abort the apply). */
  private pendingErrors: string[] = [];
  /** Proposed handle values shown beside a variable-/expression-bound field
   * while a drag is pending confirmation; cleared on confirm/cancel. */
  private bindingProposals = new Map<string, string>();

  private readonly cb: EditsPanelCallbacks;

  constructor(
    private readonly panel: HTMLElement,
    cb: EditsPanelCallbacks
  ) {
    this.cb = this.wrapCallbacks(cb);
    this.body = panel.querySelector("#edits-body")!;
    this.compose = panel.querySelector("#edits-compose")!;
    this.undoBtn = panel.querySelector("#edits-undo")!;
    this.redoBtn = panel.querySelector("#edits-redo")!;
    this.clearBtn = panel.querySelector("#edits-clear")!;
    this.undoBtn.addEventListener("click", () => cb.onUndo());
    this.redoBtn.addEventListener("click", () => cb.onRedo());
    this.clearBtn.addEventListener("click", () => cb.onClear());
    this.buildComposer();
    this.dockBtn = panel.querySelector("#edits-dock-toggle");
    this.dockBtn?.addEventListener("click", () => {
      this.setDocked(!this.docked);
      cb.onFormDockChange?.(this.docked);
    });
  }

  private dockBtn: HTMLElement | null = null;
  private docked = false;

  /** Whether the parameter form is docked over the viewport. */
  isDocked(): boolean {
    return this.docked;
  }

  /**
   * Moves the ONE `#edits-params` node between the panel and `#form-dock` — never
   * a copy, so every typed value, the live preview and the draft reader survive.
   * Silent: it does not fire `onFormDockChange` (the click handler does).
   */
  setDocked(on: boolean): void {
    const dock = document.getElementById("form-dock");
    this.docked = on && dock !== null;
    if (this.docked) dock!.appendChild(this.paramsEl);
    else this.compose.appendChild(this.paramsEl);
    this.dockBtn?.setAttribute("aria-pressed", String(this.docked));
    if (this.dockBtn) this.dockBtn.title = this.docked
      ? "Return the operation form to the Edits panel"
      : "Dock the operation form over the viewport (top right)";
  }

  /** Updates the evaluated variable values expression fields resolve against.
   * The wiring calls this on load and after every variable change. */
  setVariables(values: Record<string, number>): void {
    this.variableValues = values;
    this.refreshFieldBindings();
    this.refreshTable?.();
  }

  private planesList: ConstructionPlane[] = [];
  setPlanes(planes: ConstructionPlane[]): void {
    this.planesList = [...planes];
  }

  private frameProfiles: FrameProfile[] = STARTER_FRAME_PROFILES;
  /** Merged frame-profile table for the Frame form (bundled starters ∪ caller libraries). */
  setFrameProfiles(profiles: FrameProfile[]): void {
    this.frameProfiles = profiles.length > 0 ? [...profiles] : STARTER_FRAME_PROFILES;
  }

  private readPlaneId(): string | undefined {
    const sel = this.paramsEl.querySelector<HTMLSelectElement>("select[data-name=\"planeId\"]");
    const v = sel?.value?.trim();
    return v ? v : undefined;
  }

  private planeSelectField(): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = "Plane";
    row.appendChild(span);
    const select = document.createElement("select");
    select.className = "compose-select";
    select.dataset.name = "planeId";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "Custom (typed vectors)";
    select.appendChild(none);
    for (const p of this.planesList) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      opt.title = `point (${p.point.join(", ")}) · normal (${p.normal.join(", ")})${p.derivedFrom ? ` · from ${p.derivedFrom}` : ""}`;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => {
      const id = select.value;
      const plane = this.planesList.find((x) => x.id === id);
      const pointInputs = this.paramsEl.querySelectorAll<HTMLInputElement>("input[data-name=\"planePoint\"]");
      const normalInputs = this.paramsEl.querySelectorAll<HTMLInputElement>("input[data-name=\"planeNormal\"]");
      const disable = !!plane;
      pointInputs.forEach((el) => { el.disabled = disable; });
      normalInputs.forEach((el) => { el.disabled = disable; });
      if (plane) {
        this.setVecField("planePoint", plane.point as Vec3);
        this.setVecField("planeNormal", plane.normal as Vec3);
      }
      if (this.draftReader) this.cb.onPreviewDraftChanged();
    });
    row.appendChild(select);
    return row;
  }

  /**
   * Plane placement for the circle/rectangle/polygon profile forms (roadmap
   * Tier 1 "Author profiles on a named construction plane"): a plane picker
   * plus in-plane offset/rotation fields. Picking a plane fills + disables
   * the form's center/normal/up inputs from the resolved placement (the
   * mirror-form fill+disable precedent) — "Custom" restores hand typing.
   * Offset/rotation edits re-resolve while a plane is picked. The draft
   * reader picks up `planeId`/`offsetU`/`offsetV`/`rotationDeg` alongside
   * the filled cache, so preview ≡ Apply through the one choke point.
   */
  private planeProfileField(wantRotation: boolean): HTMLElement {
    const wrap = document.createElement("div");
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = "Plane";
    row.appendChild(span);
    const select = document.createElement("select");
    select.className = "compose-select";
    select.dataset.name = "planeId";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "Custom (typed center)";
    select.appendChild(none);
    for (const p of this.planesList) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      opt.title = `point (${p.point.join(", ")}) · normal (${p.normal.join(", ")})${p.derivedFrom ? ` · from ${p.derivedFrom}` : ""}`;
      select.appendChild(opt);
    }
    const refresh = () => {
      const plane = this.planesList.find((x) => x.id === select.value);
      const disable = !!plane;
      for (const name of ["center", "normal", "up"]) {
        this.paramsEl.querySelectorAll<HTMLInputElement>(`input[data-name="${name}"]`)
          .forEach((el) => { el.disabled = disable; });
      }
      if (plane) {
        const placement = profilePlacementFromPlane(
          plane,
          this.readNum("offsetU"),
          this.readNum("offsetV"),
          wantRotation ? this.readNum("rotationDeg") : 0
        );
        // A degenerate plane frame cannot place anything — leave the cached
        // inputs alone (the host resolver freezes last-good the same way).
        if (placement) {
          this.setVecField("center", placement.center);
          this.setVecField("normal", placement.normal);
          this.setVecField("up", placement.up);
        }
      }
      if (this.draftReader) this.cb.onPreviewDraftChanged();
    };
    select.addEventListener("change", refresh);
    row.appendChild(select);
    wrap.appendChild(row);
    wrap.appendChild(this.numField("offsetU", "Offset U", 0));
    wrap.appendChild(this.numField("offsetV", "Offset V", 0));
    if (wantRotation) wrap.appendChild(this.numField("rotationDeg", "Rotation°", 0));
    // Offset/rotation edits re-resolve while a plane is picked (the delegated
    // `input` listener already reschedules the preview; this refreshes the
    // filled placement first).
    wrap.addEventListener("input", () => {
      if (select.value) refresh();
    });
    return wrap;
  }

  private readProfilePlane(): { planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number } {
    const sel = this.paramsEl.querySelector<HTMLSelectElement>("select[data-name=\"planeId\"]");
    const planeId = sel?.value?.trim();
    if (!planeId) return {};
    const out: { planeId: string; offsetU: number; offsetV: number; rotationDeg?: number } = {
      planeId,
      offsetU: this.readNum("offsetU"),
      offsetV: this.readNum("offsetV"),
    };
    const rot = this.paramsEl.querySelector<HTMLInputElement>("input[data-name=\"rotationDeg\"]");
    if (rot) out.rotationDeg = this.readNum("rotationDeg");
    return out;
  }

  /**
   * Buckets the open form's query row can induce from — refreshed from every
   * `geometry` message (the wiring calls this with the fresh `opBuckets`),
   * since each replay renumbers the faces a bucket names. Buckets with no
   * roles offer nothing to pin against and are dropped here, not in the row.
   */
  private queryBuckets: OpBucket[] = [];
  setQueryBuckets(buckets: OpBucket[]): void {
    this.queryBuckets = buckets.filter((b) => Object.keys(b.roles ?? {}).length > 0);
    this.refreshQueryRow();
  }

  /** Repopulates a query row's selects (the open form's, or a freshly-built
   * one passed directly): buckets in arrival order, roles of the selected
   * bucket, previous choices preserved when still present. */
  private refreshQueryRow(row?: Element | null): void {
    if (!this.activeOp || !QUERYABLE_PANEL_FORMS.has(this.activeOp)) return;
    const target = row ?? this.paramsEl.querySelector(".compose-query-row");
    if (!target) return;
    const bucketSel = target.querySelector<HTMLSelectElement>("select[data-name=\"queryBucket\"]");
    const roleSel = target.querySelector<HTMLSelectElement>("select[data-name=\"queryRole\"]");
    if (!bucketSel || !roleSel) return;
    const prevBucket = bucketSel.value;
    bucketSel.innerHTML = "";
    for (const b of this.queryBuckets) {
      const opt = document.createElement("option");
      opt.value = String(b.op);
      opt.textContent = `op ${b.op} (${b.kind})`;
      bucketSel.appendChild(opt);
    }
    if (this.queryBuckets.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "no produced faces yet";
      bucketSel.appendChild(opt);
    } else if ([...bucketSel.options].some((o) => o.value === prevBucket)) {
      bucketSel.value = prevBucket;
    }
    this.refreshQueryRoles(target);
  }

  private refreshQueryRoles(row?: Element | null): void {
    const target = row ?? this.paramsEl.querySelector(".compose-query-row");
    const bucketSel = target?.querySelector<HTMLSelectElement>("select[data-name=\"queryBucket\"]");
    const roleSel = target?.querySelector<HTMLSelectElement>("select[data-name=\"queryRole\"]");
    if (!bucketSel || !roleSel) return;
    const bucket = this.queryBuckets.find((b) => String(b.op) === bucketSel.value);
    const prevRole = roleSel.value;
    roleSel.innerHTML = "";
    for (const role of Object.keys(bucket?.roles ?? {})) {
      const opt = document.createElement("option");
      opt.value = role;
      opt.textContent = role;
      roleSel.appendChild(opt);
    }
    if ([...roleSel.options].some((o) => o.value === prevRole)) roleSel.value = prevRole;
  }

  /**
   * The "pin selection as query" row for face-operand forms (`extrude`,
   * `revolve`, `shell`, `draft` — see `QUERYABLE_PANEL_FORMS`): a producing-
   * bucket picker plus a Synthesize button. The panel owns only the bucket
   * coordinates; the wiring reads the live selection, runs the host round
   * trip, and stages the result — the row itself never sees entity ids, which
   * is what keeps it from duplicating `buildOpForPanel`'s operand mapping.
   */
  private queryRow(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "compose-query-row";
    const label = document.createElement("span");
    label.className = "compose-label";
    label.textContent = "Pin query";
    label.title = "Name the selected face as a stored operand query against a produced-faces bucket, so the reference survives renumbering by later edits. Face operands only; select exactly one face.";
    wrap.appendChild(label);
    const bucketSel = document.createElement("select");
    bucketSel.className = "compose-select";
    bucketSel.dataset.name = "queryBucket";
    bucketSel.title = "Producing op whose bucket names the selected face";
    wrap.appendChild(bucketSel);
    const roleSel = document.createElement("select");
    roleSel.className = "compose-select";
    roleSel.dataset.name = "queryRole";
    roleSel.title = "Bucket role the selected face was produced under";
    wrap.appendChild(roleSel);
    bucketSel.addEventListener("change", () => this.refreshQueryRoles());
    const btn = document.createElement("button");
    btn.className = "compose-apply";
    btn.textContent = "Synthesize";
    btn.title = "Induce a query naming the selected face against this bucket (host round trip)";
    btn.addEventListener("click", () => {
      // An empty bucket picker (no produced faces yet) must refuse locally —
      // `Number("")` is 0, which would post a doomed round trip for op 0.
      if (bucketSel.value === "" || roleSel.value === "") return;
      const op = Number(bucketSel.value);
      if (!Number.isInteger(op)) return;
      this.cb.onSynthesizeQuery(op, roleSel.value);
    });
    wrap.appendChild(btn);
    const result = document.createElement("div");
    result.className = "compose-query-result";
    result.dataset.name = "queryResult";
    wrap.appendChild(result);
    this.refreshQueryRow(wrap);
    return wrap;
  }

  /** Renders the synthesize outcome into the open form's query row: the staged
   * query summary, or the kernel's honest refusal. Cleared whenever the form
   * re-renders (a fresh row starts blank — the staged query itself lives in
   * the wiring's pending state, not here). */
  showQueryResult(text: string, isError = false): void {
    const el = this.paramsEl.querySelector("[data-name=\"queryResult\"]");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", isError);
  }

  /** Disables the Synthesize button while a round trip is in flight, so a
   * second click can't interleave two inductions for the same row. */
  setQueryBusy(busy: boolean): void {
    const row = this.paramsEl.querySelector(".compose-query-row");
    const btn = row?.querySelector<HTMLButtonElement>("button");
    if (!btn) return;
    btn.disabled = busy;
    btn.textContent = busy ? "Synthesizing…" : "Synthesize";
  }

  /**
   * Wraps the draft-carrying callbacks so every apply click transparently
   * attaches the expressions collected by the field readers (or aborts with an
   * inline error when one failed). `onApplyFillet`/`onApplyExplode` take bare
   * numbers instead of a draft, so their exprs travel as an extra argument.
   */
  private wrapCallbacks(cb: EditsPanelCallbacks): EditsPanelCallbacks {
    const withExprs = <T extends { exprs?: ExprMap }>(apply: (draft: T) => void) => (draft: T): void => {
      const exprs = this.finishRead();
      if (exprs === null) return;
      apply(exprs ? { ...draft, exprs } : draft);
    };
    return {
      ...cb,
      onApplyTransform: withExprs(cb.onApplyTransform),
      onApplyFeature: withExprs(cb.onApplyFeature),
      onApplyModify: withExprs(cb.onApplyModify),
      onApplyPrimitive: withExprs(cb.onApplyPrimitive),
      onApplyHole: withExprs(cb.onApplyHole),
      onApplyProfile: withExprs(cb.onApplyProfile),
      onApplyWireframe: withExprs(cb.onApplyWireframe),
      onApplyFillet: (kind, amount, _exprs, amount2) => {
        const exprs = this.finishRead();
        if (exprs !== null) cb.onApplyFillet(kind, amount, exprs, amount2);
      },
      onApplyExplode: (factor) => {
        const exprs = this.finishRead();
        if (exprs !== null) cb.onApplyExplode(factor, exprs);
      },
    };
  }

  /**
   * Drains the expression state collected since the last apply click: `null`
   * aborts the apply (an expression failed to evaluate — shown inline),
   * `undefined` means all fields were plain numbers, else the exprs map.
   */
  private finishRead(): ExprMap | null | undefined {
    const errors = this.pendingErrors;
    const exprs = this.pendingExprs;
    this.pendingErrors = [];
    this.pendingExprs = {};
    const msgEl = this.paramsEl.querySelector(".expr-error-msg");
    if (errors.length > 0) {
      const el = msgEl ?? this.paramsEl.appendChild(document.createElement("div"));
      el.className = "expr-error-msg";
      el.textContent = errors[0];
      return null;
    }
    msgEl?.remove();
    return Object.keys(exprs).length > 0 ? exprs : undefined;
  }

  /**
   * One numeric input's value: a plain number parses directly; anything else is
   * evaluated as an expression over the current variables, recording the raw
   * string under `path` in `pendingExprs` (or the failure in `pendingErrors`).
   */
  private parseNumeric(raw: string, path: string): number {
    const rawTrimmed = raw.trim();
    if (rawTrimmed === "") return 0;
    const comma = normalizeDecimalComma(rawTrimmed);
    if (!comma.ok) {
      this.pendingErrors.push(`${path}: ${comma.error}`);
      return 0;
    }
    const trimmed = comma.text;
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
    const r = evalExpr(trimmed, this.variableValues);
    if (r.ok) {
      this.pendingExprs[path] = trimmed;
      return r.value;
    }
    this.pendingErrors.push(`${path}: ${r.error}`);
    return 0;
  }

  /**
   * Renders the op-history timeline: the applied ops, then — when the redo
   * buffer is non-empty — its ops as additional, visually dimmed pending rows
   * with continued numbering (op-history scrubbing).
   * Every row (applied or pending) is clickable and jumps the stack straight
   * to that point in one splice via `onJumpTo`; the ✕ remove button still
   * works per applied row (it stops propagation so removing never also
   * jumps). The optional `opOutcomes` (the most recent replay's per-op
   * results — see `editOps.ts`'s `OpOutcome`) marks an op that gracefully
   * skipped: its row gets a ⚠ marker (tooltip = diagnostic + hint) and a
   * dimmed style, so "the model just didn't change" is at least visible
   * WHERE it happened rather than silent. Rows with no matching outcome
   * render unmarked (e.g. before any replay has run).
   *
   * `redoOps` must be in CHRONOLOGICAL order (`EditsModel.redoList()`), i.e.
   * the order the pending ops would re-apply — matching the timeline indices
   * `onJumpTo` receives.
   *
   * `opBuckets` (roadmap "Selector synthesis" Phase 1 — the most recent
   * replay's per-op produced-face classification, see `src/opBuckets.ts`)
   * gives applied rows a `+N` chip: title = the role summary
   * (`bucketSummary`) plus the recorded ids, click = transiently highlight
   * those faces via `onHighlightBucket` (click again to clear). The ids are
   * valid against the model state at their own op's step — later ops may
   * have renumbered them — so the chip tooltip says so.
   */
  /** The size offered on the row of a fillet or chamfer that did not build; shown by the next {@link render}. */
  workingSize: { index: number; size: number; title: string } | null = null;

  /** Index of the first op appended by another writer (an agent), or null.
   * Rows from here on carry an "external" badge until the next local edit
   * clears it — webview memory only, never persisted. */
  private externalFrom: number | null = null;

  setExternalFrom(index: number | null): void {
    this.externalFrom = index;
  }

  render(ops: EditOp[], canUndo: boolean, canRedo: boolean, opOutcomes?: OpOutcome[] | null, redoOps?: EditOp[], opBuckets?: OpBucket[] | null, bakedThrough = 0): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
    this.clearBtn.disabled = ops.length <= bakedThrough && (redoOps?.length ?? 0) === 0;

    const outcomeOf = new Map((opOutcomes ?? []).map((o) => [o.index, o]));
    const bucketOf = new Map((opBuckets ?? []).map((b) => [b.op, b]));
    // A re-render resets the chip toggle — most render triggers coincide with
    // a model rebuild + `refreshColors()`, which already restores the real
    // selection's rendering.
    this.activeBucketOp = null;
    this.pinnedBucketIdsByOp.clear();
    if (this.hoverActive) {
      this.hoverActive = false; // the hovered row is about to be destroyed — its pointerleave never fires
      this.cb.onHoverBucket?.(null);
    }

    if (this.networkEdit) {
      const text = JSON.stringify(this.networkEdit.op), index = ops.findIndex((o) => JSON.stringify(o) === text);
      // Replaced or gone: there is nothing left to replace.
      if (index < 0) this.selectOp(null);
      else if (index !== this.networkEdit.index) this.editNetwork(index, this.networkEdit.op);
    }

    this.body.innerHTML = "";
    if (ops.length === 0 && (redoOps?.length ?? 0) === 0) {
      const empty = document.createElement("div");
      empty.className = "edits-empty";
      empty.textContent = "No edits — the source file is shown unchanged.";
      this.body.appendChild(empty);
      return;
    }

    const ol = document.createElement("ol");
    ol.className = "edits-list";
    const row = (
      op: EditOp,
      i: number,
      opts: { pending: boolean; outcome?: OpOutcome; bucket?: OpBucket; baked?: boolean }
    ): void => {
      const li = document.createElement("li");
      li.className = opts.pending ? "edit-row edit-row-pending" : "edit-row";
      // Any row click scrubs the timeline to that point. Applied rows roll
      // back past themselves; pending rows re-apply through them. Clicking
      // the LAST applied row is a natural no-op inside jumpTo. Baked rows
      // (Tier 0 Phase 2 — saved into the file itself) refuse the jump with
      // guidance instead of unbaking.
      li.title = opts.pending ? "Click to re-apply through this step" : "";
      if (opts.baked) {
        li.classList.add("edit-row-baked");
        li.title = "Saved into the file itself — cannot be undone or removed (File ▸ Revert File drops back to the save).";
      }
      li.dataset.opIndex = String(i);
      if (op.folder && !opts.pending) {
        li.classList.add("edit-row-in-folder");
        li.dataset.folder = op.folder;
        if (this.collapsedFolders.has(op.folder)) li.classList.add("edit-folder-hidden");
      }
      li.addEventListener("click", () => {
        this.revealedOp = null;
        this.cb.onJumpTo(i);
      });
      if (!opts.pending && !opts.baked && this.cb.onMoveOp) this.makeMovable(li, i);
      const outcome = opts.outcome;
      if (outcome && !outcome.applied && !outcome.suppressed) {
        li.classList.add("edit-row-skipped");
        li.title = `Did not apply — ${outcome.diagnostic ?? "no reason recorded"}${outcome.hint ? `\nHint: ${outcome.hint}` : ""}`;
      }
      const idx = document.createElement("span");
      idx.className = "edit-index";
      idx.textContent = `${i + 1}.`;
      const label = document.createElement("span");
      label.className = "edit-label";
      label.textContent = op.label ?? describeOp(op);
      if (op.suppressed) {
        li.classList.add("edit-row-suppressed");
        label.title = "Suppressed — replay skips this op";
      } else if (outcome?.suppressed) {
        // Skipped by replay although the op itself is not suppressed: the ACTIVE configuration suppresses it.
        li.classList.add("edit-row-config-suppressed");
        label.title = "Suppressed by the active configuration — replay skips this op";
      }
      if (!opts.pending && !opts.baked) {
        label.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          const input = document.createElement("input");
          input.type = "text";
          input.className = "edit-rename";
          input.value = op.label ?? "";
          input.placeholder = describeOp(op);
          let done = false;
          const commit = (save: boolean): void => {
            if (done) return;
            done = true;
            // Escape restores before blurring: the swap-back must not re-commit.
            if (save) this.cb.onSetOpState(i, { label: input.value });
            else input.replaceWith(label);
          };
          input.addEventListener("keydown", (ke) => {
            if (ke.key === "Enter") { ke.preventDefault(); commit(true); }
            else if (ke.key === "Escape") { ke.preventDefault(); commit(false); input.blur(); }
            ke.stopPropagation();
          });
          input.addEventListener("blur", () => commit(true));
          input.addEventListener("click", (ce) => ce.stopPropagation());
          label.replaceWith(input);
          input.focus();
          input.select();
        });
        label.title = label.title || "Double-click to rename";
      }
      li.appendChild(idx);
      li.appendChild(label);
      if (!opts.pending && this.externalFrom !== null && i >= this.externalFrom) {
        li.classList.add("edit-row-external");
        const badge = document.createElement("span");
        badge.className = "edit-external-badge";
        badge.textContent = "external";
        badge.title = "Added by another writer (for example an agent) while this document was open. Cleared by your next edit.";
        li.appendChild(badge);
      }
      if (opts.baked) {
        const lock = document.createElement("span");
        lock.className = "edit-baked-mark";
        lock.textContent = "🔒";
        li.appendChild(lock);
      }
      if (!opts.pending) {
        // No ✕ on baked rows — removal is refused, so offering it would lie.
        if (!opts.baked) {
          if (op.op === "pipeNetwork") {
            const table = document.createElement("button");
            table.className = "edit-report edit-table";
            table.textContent = "Edit table";
            table.title = "Open the nodes and runs of this network in the form";
            table.addEventListener("click", (e) => {
              e.stopPropagation();
              this.editNetwork(i, op);
            });
            li.appendChild(table);
          }
          const sup = document.createElement("button");
          sup.className = "edit-suppress";
          sup.textContent = op.suppressed ? "○" : "●";
          sup.title = op.suppressed ? "Unsuppress this edit" : "Suppress this edit (keep it, skip it in replay)";
          sup.setAttribute("aria-pressed", String(op.suppressed === true));
          sup.addEventListener("click", (e) => {
            e.stopPropagation();
            this.cb.onSetOpState(i, { suppressed: !op.suppressed });
          });
          li.appendChild(sup);
          if (this.cb.onSetFolder) {
            const fold = document.createElement("button");
            fold.className = "edit-folder-btn";
            fold.innerHTML = glyph("folder");
            fold.title = op.folder ? `In folder "${op.folder}" — click to move or clear` : "Put this edit in a history folder";
            fold.addEventListener("click", (e) => {
              e.stopPropagation();
              this.promptFolder(fold, i, op.folder ?? ops[i - 1]?.folder ?? "", ops);
            });
            li.appendChild(fold);
          }
          const del = document.createElement("button");
          del.className = "edit-remove";
          del.innerHTML = TOOLBAR_ICONS.close;
          del.title = "Remove this edit";
          del.addEventListener("click", (e) => {
            e.stopPropagation(); // removing must not also jump to this row's position
            this.cb.onRemoveOp(i);
          });
          li.appendChild(del);
        }
        // A skipped op's warning marker sits between the label and the remove
        // button so it can't be mistaken for a row-level action.
        if (outcome && ((!outcome.applied && !outcome.suppressed) || outcome.sizeFault)) {
          const warn = document.createElement("span");
          warn.className = "edit-skip-warning";
          warn.textContent = "⚠";
          if (outcome.applied && outcome.note) warn.title = outcome.note;
          li.appendChild(warn);
          if (this.workingSize?.index === i) {
            const use = document.createElement("button");
            use.className = "edit-report edit-use-size";
            use.textContent = `Use ${this.workingSize.size}`;
            use.title = this.workingSize.title;
            use.addEventListener("click", (e) => {
              e.stopPropagation();
              this.cb.onUseWorkingSize?.(i);
            });
            li.appendChild(use);
          }
          if (this.cb.onReportIssue) {
            const rep = document.createElement("button");
            rep.className = "edit-report";
            rep.textContent = "Report…";
            rep.title = "Draft a redacted GitHub issue for this op (opens a draft for review; nothing is sent)";
            rep.addEventListener("click", (e) => {
              e.stopPropagation();
              this.cb.onReportIssue?.(i);
            });
            li.appendChild(rep);
          }
        }
        const bucket = opts.bucket;
        if (bucket) {
          const allIds = Object.values(bucket.roles).flat();
          this.pinnedBucketIdsByOp.set(bucket.op, allIds);
          const chip = document.createElement("button");
          chip.className = "edit-bucket";
          chip.textContent = `+${allIds.length}`;
          const summary = bucketSummary(bucket.roles);
          chip.title = `Produced: ${summary}\n(${allIds.join(", ")})\nIds are as of this op's own step — later edits may renumber them. Click to highlight.`;
          chip.addEventListener("click", (e) => {
            e.stopPropagation(); // highlighting must not also jump to this row
            if (this.activeBucketOp === bucket.op) {
              this.activeBucketOp = null;
              chip.classList.remove("active");
              this.cb.onHighlightBucket(null);
            } else {
              // Only one chip highlights at a time — clear any previous one's
              // visual state directly (rows aren't re-rendered on a click).
              for (const el of this.body.querySelectorAll(".edit-bucket.active")) el.classList.remove("active");
              this.activeBucketOp = bucket.op;
              chip.classList.add("active");
              this.cb.onHighlightBucket(allIds);
            }
          });
          li.appendChild(chip);
          // Hover preview of the same faces. While a chip is pinned the pinned ids come back on leave.
          li.addEventListener("pointerenter", () => {
            this.hoverActive = true;
            this.cb.onHoverBucket?.(allIds);
          });
          li.addEventListener("pointerleave", () => {
            this.hoverActive = false;
            this.cb.onHoverBucket?.(null);
            if (this.activeBucketOp !== null) this.cb.onHighlightBucket(this.pinnedBucketIds());
          });
        }
      } else {
        const redoMark = document.createElement("span");
        redoMark.className = "edit-pending-mark";
        redoMark.textContent = "↷";
        li.appendChild(redoMark);
      }
      ol.appendChild(li);
    };
    ops.forEach((op, i) => {
      // A run of consecutive ops sharing a folder name gets one header row above it.
      if (op.folder && op.folder !== ops[i - 1]?.folder) {
        let end = i;
        while (end + 1 < ops.length && ops[end + 1].folder === op.folder) end++;
        ol.appendChild(this.folderHeader(op.folder, i, end, bakedThrough));
      }
      row(op, i, { pending: false, outcome: outcomeOf.get(i), bucket: bucketOf.get(i), baked: i < bakedThrough });
    });
    (redoOps ?? []).forEach((op, k) => row(op, ops.length + k, { pending: true }));
    this.body.appendChild(ol);
    if (this.revealedOp !== null) this.revealRow(this.revealedOp);
    if (this.pendingFocusOp !== null) {
      this.body.querySelector<HTMLElement>(`.edit-row[data-op-index="${this.pendingFocusOp}"]`)?.focus();
      this.pendingFocusOp = null;
    }
  }

  /**
   * Drag-to-reorder for an applied, unsaved row. The drop target is "before" or
   * "after" the row under the pointer (top/bottom half); `to` is the index the
   * dragged op ends up at. Alt+↑/↓ on the focused row is the keyboard path. The
   * panel decides nothing: `onMoveOp` goes to `EditsModel.move`, whose refusal is
   * shown in the status bar.
   */
  private makeMovable(li: HTMLElement, i: number): void {
    li.draggable = true;
    li.tabIndex = 0;
    const clear = (): void => {
      for (const el of this.body.querySelectorAll(".edit-drop-before, .edit-drop-after")) el.classList.remove("edit-drop-before", "edit-drop-after");
    };
    li.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData("text/plain", String(i));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      this.draggingOp = i;
      li.classList.add("edit-row-dragging");
    });
    li.addEventListener("dragend", () => {
      this.draggingOp = null;
      li.classList.remove("edit-row-dragging");
      clear();
    });
    li.addEventListener("dragover", (e) => {
      if (this.draggingOp === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      const r = li.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      clear();
      li.classList.add(before ? "edit-drop-before" : "edit-drop-after");
    });
    li.addEventListener("dragleave", () => li.classList.remove("edit-drop-before", "edit-drop-after"));
    li.addEventListener("drop", (e) => {
      const from = this.draggingOp;
      this.draggingOp = null;
      clear();
      if (from === null) return;
      e.preventDefault();
      const r = li.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      const slot = before ? i : i + 1; // the gap the op is dropped into, in pre-move indices
      const to = from < slot ? slot - 1 : slot;
      if (to !== from) this.cb.onMoveOp?.(from, to);
    });
    li.addEventListener("keydown", (e) => {
      if (e.target !== li || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      this.pendingFocusOp = i + (e.key === "ArrowUp" ? -1 : 1);
      this.cb.onMoveOp?.(i, this.pendingFocusOp);
    });
  }

  private draggingOp: number | null = null;
  /** Row to refocus after the re-render a keyboard move triggers (the list is rebuilt). */
  private pendingFocusOp: number | null = null;

  /** Folder names whose rows are collapsed — session-only, webview memory. */
  private readonly collapsedFolders = new Set<string>();

  private folderHeader(name: string, from: number, to: number, bakedThrough: number): HTMLElement {
    const li = document.createElement("li");
    li.className = "edit-folder-header";
    li.dataset.folder = name;
    li.dataset.from = String(from);
    const collapsed = this.collapsedFolders.has(name);
    const chev = document.createElement("button");
    chev.type = "button";
    chev.className = "edit-folder-toggle";
    chev.setAttribute("aria-expanded", String(!collapsed));
    chev.textContent = collapsed ? "▸" : "▾";
    const title = document.createElement("span");
    title.className = "edit-folder-name";
    title.textContent = name;
    const count = document.createElement("span");
    count.className = "edit-folder-count";
    count.textContent = `${to - from + 1}`;
    count.title = `${to - from + 1} edit${to === from ? "" : "s"} in this folder (display only — replay ignores folders)`;
    chev.addEventListener("click", () => this.setFolderCollapsed(name, !this.collapsedFolders.has(name)));
    li.append(chev, title, count);
    if (this.cb.onSetFolder) {
      const un = document.createElement("button");
      un.type = "button";
      un.className = "edit-folder-ungroup";
      un.textContent = "Ungroup";
      un.title = from < bakedThrough ? "Part of this folder is saved into the file — it cannot be ungrouped" : "Take these edits out of the folder (they stay in the history)";
      un.disabled = from < bakedThrough;
      un.addEventListener("click", (e) => {
        e.stopPropagation();
        this.cb.onSetFolder?.(from, to, null);
      });
      li.appendChild(un);
    }
    return li;
  }

  /** Collapses or expands every row of folder `name` in place (no re-render, no timeline jump). */
  private setFolderCollapsed(name: string, collapsed: boolean): void {
    if (collapsed) this.collapsedFolders.add(name);
    else this.collapsedFolders.delete(name);
    for (const el of this.body.querySelectorAll<HTMLElement>("[data-folder]")) {
      if (el.dataset.folder !== name) continue;
      if (el.classList.contains("edit-folder-header")) {
        const chev = el.querySelector<HTMLElement>(".edit-folder-toggle");
        chev?.setAttribute("aria-expanded", String(!collapsed));
        if (chev) chev.textContent = collapsed ? "▸" : "▾";
      } else {
        el.classList.toggle("edit-folder-hidden", collapsed);
      }
    }
  }

  /** Inline folder-name field beside a row (Enter commits, Escape restores before blurring). Prefilled so a row can join the folder above it with one Enter. */
  private promptFolder(anchor: HTMLElement, index: number, initial: string, ops: EditOp[]): void {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "edit-folder-input";
    input.value = initial;
    input.placeholder = "Folder name (empty = none)";
    input.maxLength = 80;
    const listId = "edit-folder-names";
    let list = document.getElementById(listId) as HTMLDataListElement | null;
    if (!list) {
      list = document.createElement("datalist");
      list.id = listId;
      document.body.appendChild(list);
    }
    list.replaceChildren(...[...new Set(ops.map((o) => o.folder).filter((f): f is string => !!f))].map((f) => {
      const opt = document.createElement("option");
      opt.value = f;
      return opt;
    }));
    input.setAttribute("list", listId);
    let done = false;
    const commit = (save: boolean): void => {
      if (done) return;
      done = true;
      if (save) this.cb.onSetFolder?.(index, index, input.value.trim() || null);
      // A change re-renders the list (the input is gone); an unchanged name does not, so swap back.
      if (input.isConnected) input.replaceWith(anchor);
    };
    input.addEventListener("keydown", (ke) => {
      if (ke.key === "Enter") { ke.preventDefault(); commit(true); }
      else if (ke.key === "Escape") { ke.preventDefault(); commit(false); input.blur(); }
      ke.stopPropagation();
    });
    input.addEventListener("blur", () => commit(true));
    input.addEventListener("click", (ce) => ce.stopPropagation());
    anchor.replaceWith(input);
    input.focus();
    input.select();
  }

  /** The history row last revealed from the Variables panel's Used-by list. */
  private revealedOp: number | null = null;

  /**
   * Select and scroll to history row `index` WITHOUT jumping the timeline (a
   * row click scrubs the stack; a Used-by click must only point at the op).
   * The mark survives re-renders until the user clicks a row.
   */
  revealRow(index: number): void {
    this.revealedOp = index;
    let found = false;
    for (const li of this.body.querySelectorAll<HTMLElement>(".edit-row")) {
      const on = li.dataset.opIndex === String(index);
      li.classList.toggle("edit-row-selected", on);
      li.setAttribute("aria-selected", on ? "true" : "false");
      if (on) {
        found = true;
        // A row inside a collapsed folder cannot be scrolled to: open its folder first.
        if (li.classList.contains("edit-folder-hidden") && li.dataset.folder) this.setFolderCollapsed(li.dataset.folder, false);
        li.scrollIntoView({ block: "nearest" });
      }
    }
    if (!found) this.revealedOp = null;
  }

  /** Enables/disables the B-rep-only controls (whole 2D subtab + individual
   * op buttons) for mesh sources. Re-parenting into tabs is safe: elements are
   * held by reference. */
  setBRepOnly(enabled: boolean): void {
    this.brepSource = enabled;
    for (const el of this.brepOnlyEls) {
      el.classList.toggle("disabled", !enabled);
      if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
        el.disabled = !enabled;
      }
      el.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
        "button, input, select"
      ).forEach((c) => { c.disabled = !enabled; });
    }
    const subtab2d = this.subtabButtons.get("2d");
    if (subtab2d) {
      subtab2d.title = enabled ? "" : "Requires a B-rep source (STEP/IGES/BREP)";
    }
    if (!enabled) {
      // Never leave a B-rep-only form open, or the greyed 2D subtab active,
      // when a mesh source loads.
      if (this.activeOp && this.brepOnlyIds.has(this.activeOp)) {
        this.selectOp(null);
      }
      if (this.activeTab === "geometry" && this.activeSubtab === "2d") {
        this.activeSubtab = "3d";
        this.updateTabVisibility();
      }
    }
  }

  // ── Tab / grid construction ───────────────────────────────────────────────

  private buildComposer(): void {
    // Top-level GEOMETRY | EDIT tabs.
    const tabs = document.createElement("div");
    tabs.className = "edits-tabs";
    for (const [id, label] of [["geometry", "Geometry"], ["edit", "Edit"]] as const) {
      const btn = document.createElement("button");
      btn.className = "edits-tab";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.activeTab = id;
        this.selectOp(null);
        this.updateTabVisibility();
      });
      this.tabButtons.set(id, btn);
      tabs.appendChild(btn);
    }
    this.compose.appendChild(tabs);

    // 2D | 3D subtabs (GEOMETRY only).
    this.subtabRow = document.createElement("div");
    this.subtabRow.className = "edits-subtabs";
    for (const [id, label] of [["2d", "2D"], ["3d", "3D"]] as const) {
      const btn = document.createElement("button");
      btn.className = "edits-subtab";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.activeSubtab = id;
        this.selectOp(null);
        this.updateTabVisibility();
      });
      this.subtabButtons.set(id, btn);
      this.subtabRow.appendChild(btn);
    }
    this.compose.appendChild(this.subtabRow);
    // Every 2D op is B-rep only, so the subtab itself greys out for meshes.
    this.brepOnlyEls.push(this.subtabButtons.get("2d")!);

    // Tab contents (op-button grids).
    this.tabContents.set("geometry:2d", this.buildTabContent(OP_CATALOG.geometry2d));
    this.tabContents.set("geometry:3d", this.buildTabContent(OP_CATALOG.geometry3d));
    this.tabContents.set("edit", this.buildTabContent(OP_CATALOG.edit));
    for (const el of this.tabContents.values()) this.compose.appendChild(el);

    // Single shared parameter-form area.
    this.paramsEl = document.createElement("div");
    this.paramsEl.id = "edits-params";
    this.compose.appendChild(this.paramsEl);

    // Live-preview trigger: ONE delegated listener for every field in every
    // form (never per-field wiring). Point-list add/remove buttons change the
    // draft without an `input` event, so they get a click hook too.
    this.paramsEl.addEventListener("input", () => {
      this.refreshFieldBindings();
      this.refreshTable?.();
      if (this.draftReader) this.cb.onPreviewDraftChanged();
    });
    this.paramsEl.addEventListener("click", (e) => {
      const t = e.target as HTMLElement | null;
      if (this.draftReader && t?.closest(".point-add, .point-remove")) this.cb.onPreviewDraftChanged();
    });

    this.updateTabVisibility();
  }

  private buildTabContent(categories: CatalogCategory[]): HTMLElement {
    const content = document.createElement("div");
    content.className = "edits-tab-content";
    for (const cat of categories) {
      const title = document.createElement("div");
      title.className = "op-cat-title";
      title.textContent = cat.title;
      content.appendChild(title);

      const grid = document.createElement("div");
      grid.className = "op-grid";
      for (const entry of cat.ops) {
        const btn = document.createElement("button");
        btn.className = "op-btn";
        const icon = document.createElement("span");
        icon.className = "op-icon";
        icon.innerHTML = OP_ICONS[entry.id];
        const name = document.createElement("span");
        name.className = "op-name";
        name.textContent = entry.label;
        btn.appendChild(icon);
        btn.appendChild(name);
        btn.addEventListener("click", () => this.selectOp(this.activeOp === entry.id ? null : entry.id));
        this.opButtons.set(entry.id, btn);
        if (entry.brepOnly) {
          this.brepOnlyEls.push(btn);
          this.brepOnlyIds.add(entry.id);
        }
        grid.appendChild(btn);
      }
      content.appendChild(grid);
    }
    return content;
  }

  private updateTabVisibility(): void {
    for (const [id, btn] of this.tabButtons) btn.classList.toggle("active", id === this.activeTab);
    this.subtabRow.style.display = this.activeTab === "geometry" ? "" : "none";
    for (const [id, btn] of this.subtabButtons) btn.classList.toggle("active", id === this.activeSubtab);
    const activeKey = this.activeTab === "geometry" ? `geometry:${this.activeSubtab}` : "edit";
    for (const [key, el] of this.tabContents) el.style.display = key === activeKey ? "" : "none";
  }

  private selectOp(id: PanelOpId | null): void {
    // Leaving a form (switching ops, or collapsing) discards any in-progress
    // live preview rather than leaving it stacked/orphaned — a no-op if
    // nothing was previewing. Fired BEFORE the replacement form renders, and
    // before the explode-preview cancel, so nothing stale survives either.
    this.cb.onPreviewCancel();
    this.cb.onExplodePreviewCancel();
    this.activeOp = id;
    this.networkEdit = null;
    for (const [opId, btn] of this.opButtons) btn.classList.toggle("active", opId === id);
    this.renderParams();
    this.cb.onFormChanged(id);
  }

  // ── Parameter forms (one per op button, rendered into #edits-params) ──────

  /** The pipe network whose table the form is changing, found again by its content when the history moves. */
  private networkEdit: { index: number; op: Extract<EditOp, { op: "pipeNetwork" }> } | null = null;
  /** Checks the table of the open pipe network form again. */
  private refreshTable: (() => void) | null = null;

  private editNetwork(index: number, op: Extract<EditOp, { op: "pipeNetwork" }>): void {
    if (!this.openOp("pipeNetwork")) return;
    this.networkEdit = { index, op };
    this.renderParams();
    this.paramsEl.scrollIntoView({ block: "nearest" });
  }

  /** Reads fields without leaving their expressions or errors for the next Apply. */
  private peek<T>(read: () => T): T {
    const { pendingExprs, pendingErrors } = this;
    this.pendingExprs = {};
    this.pendingErrors = [];
    try { return read(); } finally { this.pendingExprs = pendingExprs; this.pendingErrors = pendingErrors; }
  }

  private renderParams(): void {
    const f = this.paramsEl;
    f.innerHTML = "";
    this.refreshTable = null;
    this.pendingApplyRow = null;
    this.bindingProposals.clear();
    this.clearHandleConfirm();
    const id = this.activeOp;
    if (!id) return;

    switch (id) {
      // ── EDIT · transform ──
      case "translate":
        f.appendChild(this.vecField("vec", "Δ", [0, 0, 0]));
        f.appendChild(this.hint("Snap to points commits the snapped Δ for one target; several targets preview only."));
        this.applyButtonDraft("Apply", "Apply to the selected volumes", (): TransformDraft => ({ kind: "translate", vec: this.readVec("vec") }), (d) => this.cb.onApplyTransform(d));
        break;
      case "rotate":
        f.appendChild(this.vecField("axisPoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("axisDir", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("angleDeg", "Angle°", 90));
        this.applyButtonDraft("Apply", "Apply to the selected volumes", (): TransformDraft => ({
            kind: "rotate", axisPoint: this.readVec("axisPoint"),
            axisDir: this.readVec("axisDir"), angleDeg: this.readNum("angleDeg"),
          }), (d) => this.cb.onApplyTransform(d));
        break;
      case "scale":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("factors", "Scale", [1, 1, 1]));
        this.applyButtonDraft("Apply", "Apply to the selected volumes", (): TransformDraft => ({
            kind: "scale", center: this.readVec("center"), factors: this.readVec("factors"),
          }), (d) => this.cb.onApplyTransform(d));
        break;
      case "mirror":
        f.appendChild(this.planeSelectField());
        f.appendChild(this.vecField("planePoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("planeNormal", "Normal", [1, 0, 0]));
        this.applyButtonDraft("Apply", "Apply to the selected volumes", (): TransformDraft => {
            const planeId = this.readPlaneId();
            const draft: TransformDraft = { kind: "mirror", planePoint: this.readVec("planePoint"), planeNormal: this.readVec("planeNormal") } as TransformDraft;
            if (planeId) (draft as any).planeId = planeId;
            return draft;
          }, (d) => this.cb.onApplyTransform(d));
        break;

      // ── EDIT · boolean (Set A two-step; B = live selection) ──
      case "booleanUnion":
      case "booleanSubtract":
      case "booleanIntersect":
        this.renderBooleanForm(
          id === "booleanUnion" ? "union" : id === "booleanSubtract" ? "subtract" : "intersect");
        break;

      // ── EDIT · refine ──
      case "fillet":
        f.appendChild(this.hint("Rounds the selected edges (Line mode). Give an End radius to vary the radius from Radius to End radius along the edge — or along a connected chain of edges, by length"));
        f.appendChild(this.numField("amount", "Radius", 1));
        f.appendChild(this.numField("amount2", "End radius", 1));
        this.clearNumField("amount2");
        this.applyButtonDraft("Apply", "Apply to the selected edges (Line mode)", (): { kind: "fillet"; amount: number; amount2?: number } => {
          const d: { kind: "fillet"; amount: number; amount2?: number } = { kind: "fillet", amount: this.readNum("amount") };
          if (this.hasNumValue("amount2")) d.amount2 = this.readNum("amount2");
          return d;
        }, (d) => this.cb.onApplyFillet(d.kind, d.amount, undefined, d.amount2));
        break;
      case "chamfer":
        f.appendChild(this.hint("Bevels the selected edges (Line mode)"));
        f.appendChild(this.numField("amount", "Setback", 1));
        this.applyButtonDraft("Apply", "Apply to the selected edges (Line mode)", (): { kind: "chamfer"; amount: number } => ({ kind: "chamfer", amount: this.readNum("amount") }), (d) => this.cb.onApplyFillet(d.kind, d.amount));
        break;

      // ── EDIT · features ──
      case "extrude":
        f.appendChild(this.hint("Profile = selected face (Surf mode), or selected edges (Line mode)"));
        f.appendChild(this.vecField("dir", "Dir", [0, 0, 1]));
        f.appendChild(this.numField("length", "Length", 10));
        f.appendChild(this.numField("length2", "Back", 0));
        f.appendChild(this.boolField("symmetric", "Symmetric", false));
        f.appendChild(this.numField("taperDeg", "Taper °", 0));
        f.appendChild(this.hint("Back = a second length the other way (0 = none). Symmetric centres Length on the profile. Taper narrows the walls away from the profile (negative widens)."));
        f.appendChild(this.terminatorRow());
        this.thinFields(f);
        f.appendChild(this.pickField());
        f.appendChild(this.hint("Regions = which enclosed areas of a multi-region profile to use: blank (face as modeled), all, or indices like 0,2 (0 = outer boundary)."));
        f.appendChild(this.queryRow());
        this.applyButtonDraft("Apply", "Build the feature from the selected face", (): FeatureDraft => ({ kind: "extrude", dir: this.readVec("dir"), length: this.readNum("length"), length2: this.readNum("length2"), taperDeg: this.readNum("taperDeg"), symmetric: this.readBool("symmetric"), ...this.readThin(), ...this.readPickRaw() }), (d) => this.cb.onApplyFeature(d));
        break;
      case "revolve":
        f.appendChild(this.hint("Profile = selected face (Surf mode), or selected edges (Line mode)"));
        f.appendChild(this.vecField("axisPoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("axisDir", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("angleDeg", "Angle°", 360));
        this.thinFields(f);
        f.appendChild(this.pickField());
        f.appendChild(this.queryRow());
        this.applyButtonDraft("Apply", "Build the feature from the selected face", (): FeatureDraft => ({
            kind: "revolve", axisPoint: this.readVec("axisPoint"),
            axisDir: this.readVec("axisDir"), angleDeg: this.readNum("angleDeg"), ...this.readThin(), ...this.readPickRaw(),
          }), (d) => this.cb.onApplyFeature(d));
        break;
      case "sweep":
        f.appendChild(this.hint("Profile = selected face · path = selected edge. For an edge profile, capture the path first."));
        f.appendChild(this.sweepPathRow());
        this.thinFields(f);
        f.appendChild(this.pickField());
        this.applyButtonDraft("Apply", "Build the feature from the selected profile + path", (): FeatureDraft => ({ kind: "sweep", ...this.readThin(), ...this.readPickRaw() }), (d) => this.cb.onApplyFeature(d));
        break;
      case "loft":
        f.appendChild(this.hint("Profiles = 2+ selected faces, or capture one section at a time"));
        f.appendChild(this.loftSectionRow());
        f.appendChild(this.loftRailRow());
        f.appendChild(this.boolField("smoothing", "Smooth", false));
        f.appendChild(this.numField("takeoffStart", "Takeoff start°", 0));
        f.appendChild(this.numField("takeoffEnd", "Takeoff end°", 0));
        f.appendChild(this.hint("Takeoff: approximate rim angle to the section plane (0 = off) — one displaced near-end station steers it; not an exact tangent constraint."));
        this.thinFields(f);
        this.applyButtonDraft("Apply", "Build the feature from the loft sections", (): FeatureDraft => {
          const ts = this.readNum("takeoffStart"), te = this.readNum("takeoffEnd");
          const takeoff = ts !== 0 || te !== 0
            ? { takeoff: { ...(ts !== 0 ? { startDeg: ts } : {}), ...(te !== 0 ? { endDeg: te } : {}) } }
            : {};
          return { kind: "loft", ...(this.readBool("smoothing") ? { smoothing: true as const } : {}), ...takeoff, ...this.readThin() };
        }, (d) => this.cb.onApplyFeature(d));
        break;
      case "rib":
        f.appendChild(this.hint("Spine = selected open wire (Line mode) · terminator = captured face"));
        f.appendChild(this.vecField("dir", "Dir", [0, 0, 1]));
        f.appendChild(this.numField("thin", "Wall", 2));
        f.appendChild(this.numField("blendRadius", "Blend", 0));
        f.appendChild(this.hint("Wall is required (a rib without thickness encloses nothing). Blend 0 = fuse only."));
        f.appendChild(this.ribTerminatorRow());
        this.applyButtonDraft("Apply", "Build the rib from the selected spine edges", (): FeatureDraft => ({ kind: "rib", dir: this.readVec("dir"), blendRadius: this.readNum("blendRadius"), ...this.readThin() }), (d) => this.cb.onApplyFeature(d));
        break;
      case "wrap":
        f.appendChild(this.hint("Develops the selected flat sketch face (Surf mode) onto a cylinder/cone, then thickens it"));
        f.appendChild(this.enumField("target", "Target", [["cylinder", "Cylinder"], ["cone", "Cone"]], "cylinder"));
        f.appendChild(this.vecField("axisPoint", "Axis pt", [0, 0, 0]));
        f.appendChild(this.vecField("axisDir", "Axis dir", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 10));
        f.appendChild(this.numField("halfAngleDeg", "Half-angle°", 0));
        f.appendChild(this.numField("thickness", "Thick", 2));
        f.appendChild(this.enumField("variant", "Combine", [["standalone", "Standalone"], ["emboss", "Emboss (fuse)"], ["engrave", "Engrave (cut)"]], "standalone"));
        f.appendChild(this.hint("Half-angle is cone-only (0 = unset). Emboss/Engrave act on the selected volumes (Vol mode)."));
        this.applyButtonDraft("Apply", "Develop the sketch onto the target and thicken it", (): FeatureDraft => ({
          kind: "wrap",
          target: this.readEnum("target", "cylinder") as "cylinder" | "cone",
          axisPoint: this.readVec("axisPoint"),
          axisDir: this.readVec("axisDir"),
          radius: this.readNum("radius"),
          halfAngleDeg: this.readNum("halfAngleDeg"),
          thickness: this.readNum("thickness"),
          variant: this.readEnum("variant", "standalone") as "emboss" | "engrave" | "standalone",
        }), (d) => this.cb.onApplyFeature(d));
        break;
      case "frameMembers": {
        f.appendChild(this.hint("Sweeps the profile along the selected straight edges (Line mode) and trims the joints"));
        const profiles = this.frameProfiles.length > 0 ? this.frameProfiles : STARTER_FRAME_PROFILES;
        const profileOptions: Array<readonly [string, string]> = profiles.map((p) => [
          p.name,
          `${p.name} (${p.section} ${p.widthMm}×${p.heightMm}${p.section === "bar" ? "" : `×${p.wallMm}${p.flangeMm ? `×${p.flangeMm}` : ""}`} mm)`,
        ]);
        f.appendChild(this.enumField("frameProfile", "Profile", profileOptions, profiles[0].name));
        f.appendChild(this.numField("angleDeg", "Orientation°", 0));
        f.appendChild(this.enumField("corner", "Corners", [["mitre", "Mitre"], ["butt", "Butt"], ["first", "Butt (first edge through)"]], "mitre"));
        f.appendChild(this.hint("Use Butt for three or more members. Automatic selection prefers a straight pair, then the longest member. Select a member first to give it priority with the first-edge option."));
        f.appendChild(this.boolField("fitEnds", "Fit ends", true));
        f.appendChild(this.enumField("hinges", "Hinges", [["none", "None"], ["both", "Selected points"], ["3", "Selected points, along the height only"], ["2", "Selected points, along the width only"]], "none"));
        f.appendChild(this.hint("Fit ends cuts butt joints along the faces that meet, so members at an angle do not overlap. For hinges, also select the joints (Point mode): the members that end there turn freely on the one that runs through. Hinges act in the beam export."));
        f.appendChild(this.applyButton("Export beams…", "Write every frame in the history as a Kratos beam mesh, with its sections and hinges", () => this.cb.onExportFrameBeams()));
        this.applyButtonDraft("Apply", "Build the frame from the selected skeleton edges", (): FeatureDraft => {
          const joint = this.readEnum("corner", "mitre");
          const hinges = this.readEnum("hinges", "none");
          const chosen: FrameProfile =
            profiles.find((p) => p.name === this.readEnum("frameProfile", profiles[0].name)) ?? profiles[0];
          return {
            kind: "frameMembers",
            profile: frameDimensions(chosen),
            angleDeg: this.readNum("angleDeg"),
            corner: joint === "mitre" ? "mitre" : "butt",
            throughFirst: joint === "first",
            fitEnds: joint !== "mitre" && this.readBool("fitEnds"),
            ...(hinges === "none" ? {} : { hinges: hinges === "both" ? "both" as const : Number(hinges) as 2 | 3 }),
          };
        }, (d) => this.cb.onApplyFeature(d));
        break;
      }

      // ── EDIT · modify ──
      case "shell":
        f.appendChild(this.hint("Hollows the solids owning the selected faces; the faces become openings (Surf mode)"));
        f.appendChild(this.numField("thickness", "Thickness", -1));
        f.appendChild(this.hint("Negative = walls grow inward (hollow); positive = outward"));
        f.appendChild(this.queryRow());
        this.applyButtonDraft("Apply", "Shell the solids owning the selected opening faces", (): ModifyDraft => ({ kind: "shell", thickness: this.readNum("thickness") }), (d) => this.cb.onApplyModify(d));
        break;
      case "draft":
        f.appendChild(this.hint("Tapers the selected faces (Surf mode) by the angle around the neutral plane"));
        f.appendChild(this.numField("angleDeg", "Angle°", 5));
        f.appendChild(this.hint("Leave Point/Normal at 0 to use each face's own plane — or pick a saved plane"));
        f.appendChild(this.planeSelectField());
        f.appendChild(this.vecField("planePoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("planeNormal", "Normal", [0, 0, 0]));
        f.appendChild(this.queryRow());
        this.applyButtonDraft("Apply", "Draft the selected faces", (): ModifyDraft => {
          const planeId = this.readPlaneId();
          if (planeId) {
            return { kind: "draft", angleDeg: this.readNum("angleDeg"), planeId, planePoint: this.readVec("planePoint"), planeNormal: this.readVec("planeNormal") } as ModifyDraft;
          }
          const planePoint = this.readVec("planePoint");
          const planeNormal = this.readVec("planeNormal");
          const isZero = (v: Vec3) => v[0] === 0 && v[1] === 0 && v[2] === 0;
          const draft: ModifyDraft = { kind: "draft", angleDeg: this.readNum("angleDeg") } as ModifyDraft;
          if (!isZero(planePoint) && !isZero(planeNormal)) { (draft as any).planePoint = planePoint; (draft as any).planeNormal = planeNormal; }
          return draft;
        }, (d) => this.cb.onApplyModify(d));
        break;
      case "defeature":
        f.appendChild(this.hint("Removes the selected faces (Surf mode) as recognized features — fillets, chamfers — healing the solid behind them"));
        this.applyButtonDraft("Apply", "Defeature the selected faces", (): ModifyDraft => ({ kind: "defeature" }), (d) => this.cb.onApplyModify(d));
        break;
      case "unifySameDomain":
        f.appendChild(this.hint("Merges adjacent faces and edges on the same underlying surface — e.g. the seam a union leaves — across the whole model. Face and edge ids are renumbered; Parts are rebound or dropped"));
        this.applyButtonDraft("Apply", "Unify same-domain faces", (): ModifyDraft => ({ kind: "unifySameDomain" }), (d) => this.cb.onApplyModify(d));
        break;
      case "deleteSolids":
        f.appendChild(this.hint("Takes the selected solids (Vol mode) out of the model. Sketches and the other solids stay. Undo or delete the edit to get them back"));
        this.applyButtonDraft("Apply", "Delete the selected solids", (): ModifyDraft => ({ kind: "deleteSolids" }), (d) => this.cb.onApplyModify(d));
        break;
      case "midSurface":
        f.appendChild(this.hint("Appends the mid-surface sheet of a thin-walled part beside the solids (one face per detected wall pair; the solids stay). A part with no thin-walled pairs is left unchanged. Face and edge ids are renumbered"));
        this.applyButtonDraft("Apply", "Extract the mid-surface sheet", (): ModifyDraft => ({ kind: "midSurface" }), (d) => this.cb.onApplyModify(d));
        break;
      case "splitByPlane":
        f.appendChild(this.hint("Splits the selected volumes (Vol mode) — by the plane below, by an extended planar face, or by a curtain swept from the selected edges (Line mode)"));
        f.appendChild(this.enumField("splitSource", "Source", [["plane", "Plane"], ["extendFace", "Extended face"], ["curtain", "Edge curtain"]], "plane"));
        f.appendChild(this.planeSelectField());
        f.appendChild(this.vecField("planePoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("planeNormal", "Normal", [0, 0, 1]));
        f.appendChild(this.terminatorRow());
        f.appendChild(this.vecField("curtainDir", "Curtain dir", [0, 0, -1]));
        f.appendChild(this.hint("Extended face: capture a planar face above, then Apply. Edge curtain: select straight edges (Line mode), set Curtain dir, then Apply."));
        f.appendChild(this.enumField("keep", "Keep", [
          ["both", "Both"], ["positive", "Normal side"], ["negative", "Other side"],
        ], "both"));
        this.applyButtonDraft("Apply", "Split the selected volumes by the plane", (): ModifyDraft => {
            const source = this.readEnum("splitSource", "plane");
            const keep = this.readEnum("keep", "both") as "both" | "positive" | "negative";
            if (source === "extendFace") {
              return { kind: "splitByPlane", planePoint: this.readVec("planePoint"), planeNormal: this.readVec("planeNormal"), extendFace: this.terminator ?? undefined, keep } as ModifyDraft;
            }
            if (source === "curtain") {
              return { kind: "splitByPlane", planePoint: this.readVec("planePoint"), planeNormal: this.readVec("planeNormal"), extrudeEdges: { dir: this.readVec("curtainDir") }, keep } as ModifyDraft;
            }
            const planeId = this.readPlaneId();
            const draft: ModifyDraft = {
              kind: "splitByPlane", planePoint: this.readVec("planePoint"),
              planeNormal: this.readVec("planeNormal"),
              keep,
            } as ModifyDraft;
            if (planeId) (draft as any).planeId = planeId;
            return draft;
          }, (d) => this.cb.onApplyModify(d));
        break;
      case "splitFace":
        f.appendChild(this.hint("Splits the selected face (Surf mode) along the selected splitting edges (Line mode) — or the straight segment between the two points below"));
        f.appendChild(this.vecField("p1", "P1", [0, 0, 0]));
        f.appendChild(this.vecField("p2", "P2", [0, 0, 0]));
        f.appendChild(this.hint("Selected edges win over the points: clear the Line selection to use P1→P2"));
        this.applyButtonDraft("Apply", "Split the selected face into two regions", (): ModifyDraft => ({ kind: "splitFace", p1: this.readVec("p1"), p2: this.readVec("p2") }), (d) => this.cb.onApplyModify(d));
        break;
      case "addFaceArea": {
        f.appendChild(this.hint("Makes an area of the selected flat face (Surf mode) a face of its own, to load or hold only there"));
        const shape = this.choiceField("areaShape", "Shape", [["circle", "Circle"], ["rectangle", "Rectangle"], ["polygon", "Polygon"]]);
        const centre = this.vecField("center", "Centre", this.cb.onFaceCentre() ?? [0, 0, 0]);
        const take = document.createElement("button");
        take.type = "button";
        take.className = "compose-btn";
        take.textContent = "Centre of the face";
        take.addEventListener("click", () => {
          const at = this.cb.onFaceCentre();
          if (!at) return;
          this.setVecField("center", at);
          this.cb.onPreviewDraftChanged();
        });
        const rows: Record<string, HTMLElement[]> = {
          circle: [centre, take, this.numField("radius", "Radius", 5)],
          rectangle: [centre, take, this.numField("width", "Width", 10), this.numField("height", "Height", 5), this.vecField("direction", "Width along", [0, 0, 0])],
          polygon: [this.pointListField("points", "Corners", [[0, 0, 0], [10, 0, 0], [0, 10, 0]], 3)],
        };
        f.append(shape, ...new Set(Object.values(rows).flat()));
        const select = shape.querySelector("select")!;
        const reveal = (): void => {
          for (const row of new Set(Object.values(rows).flat())) row.hidden = !rows[select.value]!.includes(row);
        };
        select.addEventListener("change", reveal);
        reveal();
        this.applyButtonDraft("Apply", "Make the area a face of its own", (): ModifyDraft => ({
            kind: "addFaceArea", shape: select.value as "circle", center: this.readVec("center"), radius: this.readNum("radius"),
            width: this.readNum("width"), height: this.readNum("height"), direction: this.readVec("direction"), points: this.readPoints("points"),
          }), (d) => this.cb.onApplyModify(d));
        break;
      }
      case "section":
        f.appendChild(this.hint("Adds the planar cross-section of the selected volumes (Vol mode) as a sketch face"));
        f.appendChild(this.planeSelectField());
        f.appendChild(this.vecField("planePoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("planeNormal", "Normal", [0, 0, 1]));
        this.applyButtonDraft("Apply", "Add the cross-section face (the solids stay untouched)", (): ModifyDraft => {
            const planeId = this.readPlaneId();
            const draft: ModifyDraft = {
              kind: "section", planePoint: this.readVec("planePoint"), planeNormal: this.readVec("planeNormal"),
            } as ModifyDraft;
            if (planeId) (draft as any).planeId = planeId;
            return draft;
          }, (d) => this.cb.onApplyModify(d));
        break;
      case "drill":
        f.appendChild(this.hint("Cuts the selected profile (Surf/Line mode) through the selected volumes (Vol mode). Set a terminator to drill up to its face instead of the typed Length"));
        f.appendChild(this.vecField("dir", "Dir", [0, 0, -1]));
        f.appendChild(this.numField("length", "Length", 10));
        f.appendChild(this.terminatorRow());
        f.appendChild(this.pickField());
        f.appendChild(this.hint("Regions = which enclosed areas of a multi-region profile to cut: blank (face as modeled), all, or indices like 0,2 (0 = outer boundary)."));
        this.applyButtonDraft("Apply", "Cut the profile regions through the selected volumes", (): ModifyDraft => (
          this.terminator
            ? { kind: "drill", dir: this.readVec("dir"), upToFace: this.terminator, ...this.readPickRaw() }
            : { kind: "drill", dir: this.readVec("dir"), length: this.readNum("length"), ...this.readPickRaw() }
          ), (d) => this.cb.onApplyModify(d));
        break;

      // ── EDIT · assembly ──
      case "explode":
        f.appendChild(this.numField("factor", "Factor", 1));
        f.appendChild(this.explodeSliderField());
        f.appendChild(this.applyButton("Apply", "Spread the bodies radially from the model centre", () =>
          this.cb.onApplyExplode(this.readNum("factor"))));
        break;
      case "mate":
        f.appendChild(this.hint("Select face A then B (Surf mode)"));
        this.applyButtonDraft("Apply", "Align the first selected face onto the second", () => ({}), () => this.cb.onApplyMate());
        break;
      case "align":
        f.appendChild(this.hint("Moves the selected volumes (Vol mode) along an axis to an absolute coordinate"));
        f.appendChild(this.enumField("axis", "Axis", [["x", "X"], ["y", "Y"], ["z", "Z"]], "z"));
        f.appendChild(this.enumField("extent", "Extent", [
          ["min", "Min"], ["center", "Center"], ["max", "Max"],
        ], "min"));
        f.appendChild(this.numField("to", "To", 0));
        this.applyButtonDraft("Apply", "Align the selected volumes", (): AlignDraft => ({
            axis: this.readEnum("axis", "z") as "x" | "y" | "z",
            extent: this.readEnum("extent", "min") as "min" | "center" | "max",
            to: this.readNum("to"),
          }), (d) => this.cb.onApplyAlign(d));
        break;
      case "patternLinear":
        f.appendChild(this.hint("Arrays the selected volumes (Vol mode) along a direction"));
        f.appendChild(this.vecField("direction", "Dir", [1, 0, 0]));
        f.appendChild(this.numField("spacing", "Spacing", 10));
        f.appendChild(this.numField("count", "Count", 3));
        this.applyButtonDraft("Apply", "Pattern the selected volumes", (): PatternDraft => ({
            kind: "patternLinear", direction: this.readVec("direction"),
            spacing: this.readNum("spacing"), count: this.readNum("count"),
          }), (d) => this.cb.onApplyPattern(d));
        break;
      case "patternCircular":
        f.appendChild(this.hint("Arrays the selected volumes (Vol mode) around an axis"));
        f.appendChild(this.vecField("axisPoint", "Point", [0, 0, 0]));
        f.appendChild(this.vecField("axisDir", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("angleDeg", "Angle°", 60));
        f.appendChild(this.numField("count", "Count", 6));
        this.applyButtonDraft("Apply", "Pattern the selected volumes", (): PatternDraft => ({
            kind: "patternCircular", axisPoint: this.readVec("axisPoint"),
            axisDir: this.readVec("axisDir"), angleDeg: this.readNum("angleDeg"),
            count: this.readNum("count"),
          }), (d) => this.cb.onApplyPattern(d));
        break;

      case "patternPoints":
        f.appendChild(this.hint("Copies the selected volumes (Vol mode) to each point, moved by point − base"));
        f.appendChild(this.vecField("base", "Base", [0, 0, 0]));
        f.appendChild(this.pointListField("points", "Points", [[10, 0, 0]], 0));
        f.appendChild(this.textField("pointIds", "Point ids", ""));
        this.applyButtonDraft("Apply", "Copy the selected volumes to these points", (): PatternDraft => ({
            kind: "patternPoints", base: this.readVec("base"),
            points: [...this.readPoints("points"), ...this.readText("pointIds").split(/[\s,;]+/).filter(Boolean)],
          }), (d) => this.cb.onApplyPattern(d));
        break;

      case "patternPath":
        f.appendChild(this.hint("Copies the selected volumes (Vol mode) along the selected edges (Line mode). Put the original at one end of the path"));
        f.appendChild(this.numField("count", "Count", 5));
        f.appendChild(this.numField("spacing", "Spacing", 0));
        f.appendChild(this.enumField("align", "Orientation", [["fixed", "Keep orientation"], ["path", "Turn with path"]], "fixed"));
        f.appendChild(this.hint("A spacing above 0 is used instead of the count."));
        this.applyButtonDraft("Apply", "Copy the selected volumes along the selected edges", (): PatternDraft => ({
            kind: "patternPath", count: this.readNum("count"), spacing: this.readNum("spacing"), align: this.readEnum("align", "fixed") === "path",
          }), (d) => this.cb.onApplyPattern(d));
        break;

      // ── GEOMETRY 2D · wireframe ──
      case "addPoint":
        f.appendChild(this.vecField("position", "Position", [0, 0, 0]));
        this.applyButtonDraft("Add", "Add a new standalone point (no selection needed)", (): WireframeDraft => ({ kind: "addPoint", position: this.readVec("position") }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addLine":
        f.appendChild(this.vecField("start", "Start", [0, 0, 0]));
        f.appendChild(this.vecField("end", "End", [10, 0, 0]));
        f.appendChild(this.pointRefBar("addLine"));
        this.applyButtonDraft("Add", "Add a new standalone line (no selection needed)", (): WireframeDraft => ({ kind: "addLine", start: this.readVec("start"), end: this.readVec("end"), ...this.readPointRefs("addLine") }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addArc":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.appendChild(this.numField("startAngleDeg", "Start°", 0));
        f.appendChild(this.numField("endAngleDeg", "End°", 180));
        f.appendChild(this.pointRefBar("addArc"));
        this.applyButtonDraft("Add", "Add a new standalone arc (no selection needed)", (): WireframeDraft => ({
            kind: "addArc", center: this.readVec("center"), normal: this.readVec("normal"),
            radius: this.readNum("radius"), startAngleDeg: this.readNum("startAngleDeg"),
            endAngleDeg: this.readNum("endAngleDeg"), ...this.readPointRefs("addArc"),
          }), (d) => this.cb.onApplyWireframe(d));
        break;

      // ── GEOMETRY 2D · curves ──
      case "addPolyline":
        f.appendChild(this.pointListField("points", "Points", [[0, 0, 0], [10, 0, 0], [10, 10, 0]], 2));
        f.appendChild(this.boolField("closed", "Closed", false));
        f.appendChild(this.pointRefBar("addPolyline"));
        this.applyButtonDraft("Add", "Add a new standalone polyline (no selection needed)", (): WireframeDraft => ({
            kind: "addPolyline", points: this.readPoints("points"), closed: this.readBool("closed"),
            ...this.readPointRefs("addPolyline"),
          }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addThreePointArc":
        f.appendChild(this.vecField("p1", "Start", [0, 0, 0]));
        f.appendChild(this.vecField("p2", "Through", [5, 5, 0]));
        f.appendChild(this.vecField("p3", "End", [10, 0, 0]));
        f.appendChild(this.pointRefBar("addThreePointArc"));
        this.applyButtonDraft("Add", "Add a circular arc through the three points (no selection needed)", (): WireframeDraft => ({
            kind: "addThreePointArc", p1: this.readVec("p1"), p2: this.readVec("p2"), p3: this.readVec("p3"),
            ...this.readPointRefs("addThreePointArc"),
          }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addSpline":
        f.appendChild(this.hint("Smooth curve through the points (endpoint-exact fit)"));
        f.appendChild(this.pointListField("points", "Points", [[0, 0, 0], [5, 5, 0], [10, 0, 0]], 2));
        f.appendChild(this.pointRefBar("addSpline"));
        this.applyButtonDraft("Add", "Add a new standalone spline (no selection needed)", (): WireframeDraft => ({ kind: "addSpline", points: this.readPoints("points"), ...this.readPointRefs("addSpline") }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addBezier":
        f.appendChild(this.hint("Passes through the first and last control point only"));
        f.appendChild(this.pointListField("controlPoints", "Ctrl pts", [[0, 0, 0], [5, 10, 0], [10, 0, 0]], 2));
        f.appendChild(this.pointRefBar("addBezier"));
        this.applyButtonDraft("Add", "Add a new standalone Bézier curve (no selection needed)", (): WireframeDraft => ({ kind: "addBezier", controlPoints: this.readPoints("controlPoints"), ...this.readPointRefs("addBezier") }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addEllipseArc":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("radiusX", "Radius X", 8));
        f.appendChild(this.numField("radiusY", "Radius Y", 5));
        f.appendChild(this.numField("startAngleDeg", "Start°", 0));
        f.appendChild(this.numField("endAngleDeg", "End°", 180));
        f.appendChild(this.pointRefBar("addEllipseArc"));
        this.applyButtonDraft("Add", "Add a new standalone elliptical arc (no selection needed)", (): WireframeDraft => ({
            kind: "addEllipseArc", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), radiusX: this.readNum("radiusX"), radiusY: this.readNum("radiusY"),
            startAngleDeg: this.readNum("startAngleDeg"), endAngleDeg: this.readNum("endAngleDeg"),
            ...this.readPointRefs("addEllipseArc"),
          }), (d) => this.cb.onApplyWireframe(d));
        break;
      case "addHelix":
        f.appendChild(this.vecField("center", "Base", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.appendChild(this.numField("pitch", "Pitch", 3));
        f.appendChild(this.numField("turns", "Turns", 3));
        f.appendChild(this.pointRefBar("addHelix"));
        this.applyButtonDraft("Add", "Add a new standalone helix (no selection needed)", (): WireframeDraft => ({
            kind: "addHelix", center: this.readVec("center"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), pitch: this.readNum("pitch"), turns: this.readNum("turns"),
            ...this.readPointRefs("addHelix"),
          }), (d) => this.cb.onApplyWireframe(d));
        break;

      case "addParametricCurve":
        f.appendChild(this.hint("x(s), y(s), z(s) are expressions in s and the document variables (trig in degrees)"));
        f.appendChild(this.exprTextField("x", "x(s)", "s"));
        f.appendChild(this.exprTextField("y", "y(s)", "0.1*sin(360*s)"));
        f.appendChild(this.exprTextField("z", "z(s)", "0"));
        f.appendChild(this.numField("sMin", "s min", 0));
        f.appendChild(this.numField("sMax", "s max", 1));
        f.appendChild(this.numField("samples", "Samples", 41));
        f.appendChild(this.enumField("as", "Fit", [["spline", "Spline (approximating)"], ["polyline", "Polyline"]], "spline"));
        f.appendChild(this.boolField("close", "Close into a face", false));
        f.appendChild(this.hint("Sketch plane: sample (x, y, z) lands at origin + x·u + y·v + z·n (defaults = world axes)"));
        f.appendChild(this.vecField("origin", "Origin", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        this.applyButtonDraft("Add", "Add the curve (no selection needed); \"Close into a face\" also builds the face for Extrude/Revolve", (): WireframeDraft => {
            const sMin = this.readNum("sMin");
            const curve = {
              x: this.readText("x"), y: this.readText("y"), z: this.readText("z") || "0",
              sMin, sMax: this.readNum("sMax"), samples: this.readNum("samples"),
              as: this.readEnum("as", "spline") === "polyline" ? "polyline" as const : "spline" as const,
              close: this.readBool("close"),
            };
            for (const k of ["x", "y", "z"] as const) this.checkCurveExpr(k, curve[k], sMin);
            const origin = this.readVec("origin"), normal = this.readVec("normal"), up = this.readVec("up");
            const world = origin.every((v) => v === 0) && normal[0] === 0 && normal[1] === 0 && normal[2] === 1 && up[0] === 1 && up[1] === 0 && up[2] === 0;
            return { kind: "addParametricCurve", ...curve, ...(world ? {} : { plane: { origin, normal, up } }) };
          }, (d) => this.cb.onApplyWireframe(d));
        break;

      // ── GEOMETRY 2D · sketch profiles ──
      case "addCircleProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.append(...this.divisionFields());
        f.appendChild(this.planeProfileField(false));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addCircleProfile", center: this.readVec("center"),
            normal: this.readVec("normal"), radius: this.readNum("radius"),
            ...this.readDivision(), ...this.readProfilePlane(),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addRectangleProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("width", "Width", 10));
        f.appendChild(this.numField("height", "Height", 6));
        f.appendChild(this.planeProfileField(true));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addRectangleProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), width: this.readNum("width"), height: this.readNum("height"),
            ...this.readProfilePlane(),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addPolygonProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.appendChild(this.numField("sides", "Sides", 6));
        f.appendChild(this.planeProfileField(true));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addPolygonProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), radius: this.readNum("radius"), sides: this.readNum("sides"),
            ...this.readProfilePlane(),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addEllipseProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("radiusX", "Radius X", 8));
        f.appendChild(this.numField("radiusY", "Radius Y", 5));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addEllipseProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), radiusX: this.readNum("radiusX"), radiusY: this.readNum("radiusY"),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addRoundedRectangleProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("width", "Width", 10));
        f.appendChild(this.numField("height", "Height", 6));
        f.appendChild(this.numField("cornerRadius", "Corner r", 1));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addRoundedRectangleProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), width: this.readNum("width"), height: this.readNum("height"),
            cornerRadius: this.readNum("cornerRadius"),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addSlotProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("length", "Length", 12));
        f.appendChild(this.numField("width", "Width", 4));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addSlotProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), length: this.readNum("length"), width: this.readNum("width"),
          }), (d) => this.cb.onApplyProfile(d));
        break;
      case "addTrapezoidProfile":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("normal", "Normal", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("bottomWidth", "Bottom w", 10));
        f.appendChild(this.numField("topWidth", "Top w", 6));
        f.appendChild(this.numField("height", "Height", 5));
        this.applyButtonDraft("Sketch", SKETCH_TITLE, (): ProfileDraft => ({
            kind: "addTrapezoidProfile", center: this.readVec("center"), normal: this.readVec("normal"),
            up: this.readVec("up"), bottomWidth: this.readNum("bottomWidth"),
            topWidth: this.readNum("topWidth"), height: this.readNum("height"),
          }), (d) => this.cb.onApplyProfile(d));
        break;

      // ── GEOMETRY 2D/3D · build from selection ──
      case "buildSurface":
        f.appendChild(this.hint("Select 3+ lines forming a closed loop (Line mode)"));
        this.applyButtonDraft("Build", "Build a flat face from the selected lines", () => ({}), () => this.cb.onBuildSurfaceFromLines());
        break;
      case "fillSurface":
        f.appendChild(this.hint("Select 3+ edges (Line mode) forming a closed boundary. Builds a smooth, generally non-planar face through them (an approximation, not an exact analytic surface)"));
        this.applyButtonDraft("Build", "Fill the selected boundary with a smooth face", () => ({}), () => this.cb.onBuildSurfaceFilling());
        break;
      case "buildVolume":
        f.appendChild(this.hint("Select 4+ surfaces forming a closed shell (Surf mode)"));
        this.applyButtonDraft("Build", "Build a solid by sewing the selected surfaces", () => ({}), () => this.cb.onBuildVolumeFromSurfaces());
        break;
      case "edgeSlot":
        f.appendChild(this.hint("Select one edge (Line mode) to slot around"));
        f.appendChild(this.numField("width", "Width", 2));
        this.applyButtonDraft("Build", "Build a stadium slot around the selected edge", () => ({}) as any, () => {
          const width = this.readNum("width");
          this.cb.onBuildEdgeSlot(width);
        });
        break;

      case "filletProfile":
        f.appendChild(this.hint("Select the two adjacent segments of a sketch polyline (Line mode, in order). Radius rounds the corner; fill in Distance (and optionally Distance 2 along the second segment) to bevel it instead"));
        f.appendChild(this.numField("radius", "Radius", 1));
        f.appendChild(this.numField("chamfer", "Distance", 1));
        f.appendChild(this.numField("chamfer2", "Distance 2", 1));
        this.clearNumField("chamfer");
        this.clearNumField("chamfer2");
        this.applyButtonDraft("Build", "Round or bevel the corner between the two selected segments", () => ({}) as any, () => {
          // A filled Distance selects the bevel; Radius keeps its default otherwise.
          const bevel = this.hasNumValue("chamfer");
          this.cb.onBuildFilletProfile(
            !bevel && this.hasNumValue("radius") ? this.readNum("radius") : undefined,
            bevel ? this.readNum("chamfer") : undefined,
            bevel && this.hasNumValue("chamfer2") ? this.readNum("chamfer2") : undefined);
        });
        break;

      // ── GEOMETRY 3D · primitives ──
      case "addBox":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("size", "Size", [10, 10, 10]));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({ kind: "addBox", center: this.readVec("center"), size: this.readVec("size") }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addSphere":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.numField("radius", "Radius", 5));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({ kind: "addSphere", center: this.readVec("center"), radius: this.readNum("radius") }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addCylinder":
        f.appendChild(this.vecField("center", "Base", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.appendChild(this.numField("height", "Height", 10));
        f.append(...this.divisionFields());
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addCylinder", center: this.readVec("center"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), height: this.readNum("height"), ...this.readDivision(),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addCone":
        f.appendChild(this.vecField("center", "Base", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("radius1", "Base r", 5));
        f.appendChild(this.numField("radius2", "Top r", 0));
        f.appendChild(this.numField("height", "Height", 10));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addCone", center: this.readVec("center"), axis: this.readVec("axis"),
            radius1: this.readNum("radius1"), radius2: this.readNum("radius2"), height: this.readNum("height"),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addPipeTee":
        f.appendChild(this.vecField("start", "Run start", [0, 0, 0]));
        f.appendChild(this.vecField("end", "Run end", [60, 0, 0]));
        f.appendChild(this.vecField("branchEnd", "Branch end", [30, 0, 25]));
        f.appendChild(this.numField("radius", "Outer r", 10));
        f.appendChild(this.numField("thickness", "Wall", 2));
        f.appendChild(this.numField("branchRadius", "Branch r", 7));
        f.appendChild(this.numField("branchThickness", "Branch wall", 1.5));
        f.appendChild(this.enumField("junction", "Junction", [["sharp", "Sharp"], ["chamfer", "Chamfer"], ["fillet", "Fillet"]], "sharp"));
        f.appendChild(this.numField("junctionSize", "Blend size", 2));
        for (const [name, label, def] of [["endThickness", "End wall", 0], ["branchEndThickness", "Tip wall", 0], ["endLength", "Taper", 4]] as const) {
          const row = this.numField(name, label, def);
          row.title = name === "endLength" ? "Length of the taper to the thinner end" : name === "endThickness" ? "Wall at the two run ends (0 keeps the wall)" : "Wall at the branch end (0 keeps the wall)";
          f.appendChild(row);
        }
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addPipeTee", start: this.readVec("start"), end: this.readVec("end"), branchEnd: this.readVec("branchEnd"),
            radius: this.readNum("radius"), thickness: this.readNum("thickness"),
            branchRadius: this.readNum("branchRadius"), branchThickness: this.readNum("branchThickness"),
            junction: this.readEnum("junction", "sharp") as "sharp" | "chamfer" | "fillet", junctionSize: this.readNum("junctionSize"),
            endThickness: this.readNum("endThickness"), branchEndThickness: this.readNum("branchEndThickness"), endLength: this.readNum("endLength"),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "pipeNetwork": {
        const old = this.networkEdit?.op;
        const sizes = (): PipeSizes => ({ diameter: this.readNum("diameter"), thickness: this.readNum("thickness"), create: this.readEnum("create", "pipe") as PipeSizes["create"], ...(this.readEnum("divided", "") ? divisionOf({ divided: "square", core: old?.core }) : {}) });
        const table = pipeTableField(old ? pipeTableText(old) : PIPE_TABLE_EXAMPLE, () => this.peek(sizes), () => this.variableValues);
        f.appendChild(this.hint(old ? "Replace puts the changed network in the place of the old one. Comments in the table are not kept." : "Nodes, and runs that list the nodes they pass. Runs that share a node are joined there, at any angle. A bend radius rounds the corner."));
        f.appendChild(table.element);
        f.appendChild(this.numField("diameter", "Outer ⌀", old?.diameter ?? 48.3));
        f.appendChild(this.numField("thickness", "Wall", old?.thickness ?? 2.6));
        for (const name of ["diameter", "thickness"]) if (old?.exprs?.[name]) f.querySelector<HTMLInputElement>(`input[data-name="${name}"]`)!.value = old.exprs[name];
        f.appendChild(this.enumField("create", "Make", [["pipe", "Pipe"], ["fluid", "Fluid inside"], ["both", "Pipe and fluid"]], old?.create ?? "pipe"));
        f.append(...this.networkDivision(old));
        table.refresh();
        this.refreshTable = table.refresh;
        const replaces = this.networkEdit?.index;
        this.applyButtonDraft(old ? "Replace" : "Add", old ? "Build the changed network in the place of the old one" : ADD_TITLE, (): PrimitiveDraft => ({ kind: "pipeNetwork", table: table.text(), ...sizes(), ...(replaces === undefined ? {} : { replaces }) }), (d) => this.cb.onApplyPrimitive(d));
        break;
      }
      case "addTorus":
        f.appendChild(this.vecField("center", "Center", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("majorRadius", "Major r", 10));
        f.appendChild(this.numField("minorRadius", "Minor r", 2));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addTorus", center: this.readVec("center"), axis: this.readVec("axis"),
            majorRadius: this.readNum("majorRadius"), minorRadius: this.readNum("minorRadius"),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addPrism":
        f.appendChild(this.vecField("center", "Base", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.numField("radius", "Radius", 5));
        f.appendChild(this.numField("sides", "Sides", 6));
        f.appendChild(this.numField("height", "Height", 10));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addPrism", center: this.readVec("center"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), sides: this.readNum("sides"), height: this.readNum("height"),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;
      case "addWedge":
        f.appendChild(this.vecField("center", "Base ctr", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, 1]));
        f.appendChild(this.vecField("up", "Up", [1, 0, 0]));
        f.appendChild(this.numField("dx", "Size X", 10));
        f.appendChild(this.numField("dy", "Size Y", 6));
        f.appendChild(this.numField("dz", "Height", 4));
        f.appendChild(this.numField("ltx", "Top X", 3));
        this.applyButtonDraft("Add", ADD_TITLE, (): PrimitiveDraft => ({
            kind: "addWedge", center: this.readVec("center"), axis: this.readVec("axis"),
            up: this.readVec("up"), dx: this.readNum("dx"), dy: this.readNum("dy"),
            dz: this.readNum("dz"), ltx: this.readNum("ltx"),
          }), (d) => this.cb.onApplyPrimitive(d));
        break;

      // ── GEOMETRY 3D · holes (subtractive — need selected target volumes) ──
      case "addHole":
        f.appendChild(this.hint("Cuts into the selected volumes (Vol mode)"));
        f.appendChild(this.holeStandardField());
        f.appendChild(this.vecField("position", "Mouth", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, -1]));
        f.appendChild(this.numField("radius", "Radius", 2));
        f.appendChild(this.numField("depth", "Depth", 10));
        this.applyButtonDraft("Cut", HOLE_TITLE, (): HoleDraft => ({
            kind: "addHole", position: this.readVec("position"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), depth: this.readNum("depth"),
          }), (d) => this.cb.onApplyHole(d));
        break;
      case "addCounterboreHole":
        f.appendChild(this.hint("Cuts into the selected volumes (Vol mode)"));
        f.appendChild(this.holeStandardField());
        f.appendChild(this.vecField("position", "Mouth", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, -1]));
        f.appendChild(this.numField("radius", "Radius", 2));
        f.appendChild(this.numField("depth", "Depth", 10));
        f.appendChild(this.numField("cbRadius", "Bore r", 4));
        f.appendChild(this.numField("cbDepth", "Bore d", 3));
        this.applyButtonDraft("Cut", HOLE_TITLE, (): HoleDraft => ({
            kind: "addCounterboreHole", position: this.readVec("position"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), depth: this.readNum("depth"),
            cbRadius: this.readNum("cbRadius"), cbDepth: this.readNum("cbDepth"),
          }), (d) => this.cb.onApplyHole(d));
        break;
      case "addCountersinkHole":
        f.appendChild(this.hint("Cuts into the selected volumes (Vol mode)"));
        f.appendChild(this.holeStandardField());
        f.appendChild(this.vecField("position", "Mouth", [0, 0, 0]));
        f.appendChild(this.vecField("axis", "Axis", [0, 0, -1]));
        f.appendChild(this.numField("radius", "Radius", 2));
        f.appendChild(this.numField("depth", "Depth", 10));
        f.appendChild(this.numField("csRadius", "Sink r", 4));
        f.appendChild(this.numField("csAngleDeg", "Angle°", 90));
        this.applyButtonDraft("Cut", HOLE_TITLE, (): HoleDraft => ({
            kind: "addCountersinkHole", position: this.readVec("position"), axis: this.readVec("axis"),
            radius: this.readNum("radius"), depth: this.readNum("depth"),
            csRadius: this.readNum("csRadius"), csAngleDeg: this.readNum("csAngleDeg"),
          }), (d) => this.cb.onApplyHole(d));
        break;
    }
    // Construction-geometry checkbox for every guide kind (2D profile + curve
    // creation): one generic field, read by `applyButtonDraft`'s wrapped
    // reader on both the Apply and preview paths. `guide` marks the built
    // entity reference-only — rendered dimmed and excluded from feature
    // profile resolution (construction-geometry guide refusal).
    if (id && GUIDE_KINDS.has(id as never)) f.appendChild(this.boolField("guide", "Construction (guide)", false));
    // The form's Apply row, registered by `applyButtonDraft` during the
    // switch above — appended here, after every param row, so no form can
    // silently render without its commit button (see its doc comment).
    const applyRow = this.pendingApplyRow as HTMLElement | null;
    if (applyRow) {
      // Sticky footer: a long form (sweep, loft, wrap) scrolls under it, Apply stays reachable.
      applyRow.classList.add("compose-footer");
      f.appendChild(applyRow);
      this.pendingApplyRow = null;
    }
    this.wrapFormInHeader(id, f);
    this.refreshFieldBindings();
    // A freshly-opened form previews immediately from its default field
    // values — opening "Box" shows the default box before anything is typed.
    if (this.draftReader) this.cb.onPreviewDraftChanged();
  }

  /**
   * Gives the open form a header (op name, intent-tint chip, collapse chevron).
   * The fields are MOVED into a body wrapper (never rebuilt), so collapsing
   * keeps every typed value; only `renderParams` destroys them. The Apply row
   * stays a direct child of `#edits-params` (the sticky-footer rule and its
   * test select it there). Collapsing cancels the live preview, expanding
   * re-previews from the kept values.
   */
  private wrapFormInHeader(id: PanelOpId, f: HTMLElement): void {
    const footer = f.querySelector(":scope > .compose-footer");
    const body = document.createElement("div");
    body.className = "edits-form-body";
    while (f.firstChild) {
      if (f.firstChild === footer) break;
      body.appendChild(f.firstChild);
    }
    const header = document.createElement("div");
    header.className = "edits-form-header";
    const chev = document.createElement("button");
    chev.type = "button";
    chev.className = "edits-form-toggle";
    chev.setAttribute("aria-expanded", "true");
    chev.title = "Collapse form (values are kept)";
    const label = document.createElement("span");
    label.className = "edits-form-title";
    label.textContent = allCatalogEntries().find((e) => e.id === id)?.label ?? id;
    const tint = this.cb.opTint?.(id);
    const chip = document.createElement("span");
    chip.className = `edits-form-tint edits-form-tint-${tint ?? "neutral"}`;
    chip.title = tint === "add" ? "Adds material" : tint === "cut" ? "Removes material" : tint === "ref" ? "Reference geometry" : "Neutral";
    chev.textContent = "▾";
    header.append(chev, label, chip);
    chev.addEventListener("click", () => {
      const collapsed = !body.hidden;
      body.hidden = collapsed;
      chev.setAttribute("aria-expanded", String(!collapsed));
      chev.textContent = collapsed ? "▸" : "▾";
      f.classList.toggle("edits-form-collapsed", collapsed);
      if (collapsed) this.cb.onPreviewCancel();
      else if (this.draftReader) this.cb.onPreviewDraftChanged();
    });
    f.insertBefore(body, f.firstChild);
    f.insertBefore(header, body);
  }

  private renderBooleanForm(kind: BooleanKind): void {
    const f = this.paramsEl;
    f.appendChild(this.hint("Select volumes → Set A, then select B and Apply"));

    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const renderStatus = () => {
      status.textContent = this.booleanACount > 0 ? `A: ${this.booleanACount}` : "A: —";
    };
    renderStatus();

    const row = document.createElement("div");
    row.className = "compose-row";
    const setA = document.createElement("button");
    setA.className = "compose-apply";
    setA.textContent = "Set A";
    setA.title = "Capture the selected volumes as boolean operand A";
    setA.addEventListener("click", () => {
      this.booleanACount = this.cb.onCaptureBooleanA();
      renderStatus();
    });
    row.appendChild(setA);

    const apply = document.createElement("button");
    apply.className = "compose-apply";
    apply.textContent = "Apply";
    apply.title = "Apply the boolean: captured A against the current selection (B)";
    apply.addEventListener("click", () => {
      this.cb.onApplyBoolean(kind);
      this.booleanACount = 0;
      renderStatus();
    });
    row.appendChild(apply);

    f.appendChild(row);
    f.appendChild(status);
    // The boolean form has no fields of its own — its draft is the captured-A
    // state plus the live selection, both read by the wiring's preview
    // builder. Registered so selection changes (not field input) refresh it.
    this.draftReader = () => ({});
  }

  // ── Field helpers ────────────────────────────────────────────────────────

  /**
   * The open form's draft reader, registered by {@link applyButtonDraft}
   * (and the boolean form): returns the SAME draft object the Apply button
   * would push, reading the live field values. `null` when no previewable
   * form is open (nothing open, or the Explode form, which keeps its own
   * slider preview and deliberately registers nothing).
   */
  private draftReader: (() => unknown) | null = null;

  /**
   * Opens `id`'s form exactly as clicking its button would (tab + subtab chosen
   * from the catalog), for the command bar. Returns false when the id is not in
   * the catalog or the button is disabled (B-rep-only form on a mesh source).
   */
  openOp(id: PanelOpId): boolean {
    const where = catalogLocation(id);
    const btn = this.opButtons.get(id);
    if (!where || !btn || btn.disabled) return false;
    if (where === "edit") this.activeTab = "edit";
    else { this.activeTab = "geometry"; this.activeSubtab = where; }
    this.updateTabVisibility();
    if (this.activeOp !== id) this.selectOp(id);
    return true;
  }

  /**
   * Best-effort prefill of the open form from a command body: numbers and
   * 3-vectors land in the matching `data-name` inputs; everything else (enums,
   * flags, id lists) is left alone and is reported back so the caller can say
   * what it did not fill. Never throws on an unknown field.
   */
  prefillFromBody(body: Record<string, unknown>): { filled: string[]; skipped: string[] } {
    const filled: string[] = [];
    const skipped: string[] = [];
    for (const [key, value] of Object.entries(body)) {
      if (key === "op") continue;
      const exists = this.paramsEl.querySelector(`input[data-name="${key}"]`);
      if (exists && typeof value === "number" && Number.isFinite(value)) { this.setNumField(key, value); filled.push(key); continue; }
      if (exists && Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))) {
        this.setVecField(key, value as unknown as Vec3); filled.push(key); continue;
      }
      skipped.push(key);
    }
    return { filled, skipped };
  }

  /** The currently-open op button's id, or `null` when no form is open — the
   * preview engine's eligibility check and tint lookup read this. */
  openOpId(): PanelOpId | null {
    return this.activeOp;
  }

  /**
   * The open form's current draft, for the live operation preview. Re-reads
   * the fields fresh on every call (the same readers the Apply button uses,
   * so a preview can never disagree with what Apply would commit). Returns
   * `null` when nothing is previewable or any expression field currently
   * fails to evaluate — mid-edit invalid expressions skip the preview
   * silently rather than flashing the inline error the APPLY click shows.
   */
  currentDraft(): { id: PanelOpId; draft: Record<string, unknown> } | null {
    const reader = this.draftReader;
    const id = this.activeOp;
    if (!reader || id === null) return null;
    this.pendingExprs = {};
    this.pendingErrors = [];
    let draft: Record<string, unknown> = {} as Record<string, unknown>;
    try {
      draft = reader() as Record<string, unknown>;
    } finally {
      // Drain whatever this read collected — a preview read never leaves
      // state behind for the next APPLY click, and vice versa.
      const errors = this.pendingErrors;
      const exprs = { ...this.pendingExprs };
      this.pendingErrors = [];
      this.pendingExprs = {};
      if (errors.length > 0) return null;
      if (exprs && Object.keys(exprs).length > 0) draft = { ...draft, exprs };
    }
    return { id, draft };
  }

  /**
   * Creates the form's Apply button, appends it to the form (at the end of
   * `renderParams`, so it always lands after every param row), AND registers
   * its draft literal as the live-preview reader. The draft literal is the
   * EXACT object the Apply click pushes — read fresh from the fields on every
   * preview tick and on every Apply — which is what makes a preview
   * structurally incapable of drifting from what Apply would commit.
   *
   * The button is appended centrally (not at each call site) because an
   * earlier refactor dropped the `f.appendChild(...)` wrapper from every call
   * site at once, silently leaving every form without an Apply button — a
   * whole class of "dead surface" no test caught, since nothing ever asserted
   * the button exists. Centralizing the append makes that unrepeatable: a
   * form that registers a draft reader always renders its commit button.
   */
  /**
   * Inline (never modal) prompt under the Apply row: the typed point coincides
   * with an existing `point-N`. **Collapse** reuses it (no new entity),
   * **Keep independent** adds a second point there; either choice is recorded
   * on the op. Re-rendering the form drops it.
   */
  showCoincidentPrompt(pointId: string, onChoice: (choice: "reuse" | "independent") => void): void {
    this.paramsEl.querySelector("#coincident-prompt")?.remove();
    const host = this.paramsEl.querySelector(".compose-apply")?.parentElement;
    if (!host) { onChoice("independent"); return; } // no form to host the prompt: keep today's behaviour
    const box = document.createElement("div");
    box.id = "coincident-prompt";
    box.className = "coincident-prompt";
    const msg = document.createElement("div");
    msg.textContent = `Coincides with ${pointId}.`;
    const mk = (label: string, title: string, choice: "reuse" | "independent") => {
      const b = document.createElement("button");
      b.textContent = label;
      b.title = title;
      b.addEventListener("click", () => { box.remove(); onChoice(choice); });
      return b;
    };
    const row = document.createElement("div");
    row.className = "coincident-prompt-row";
    row.append(
      mk("Collapse", `Reuse ${pointId} — no new point is added`, "reuse"),
      mk("Keep independent", `Add a second point at the same coordinates`, "independent")
    );
    box.append(msg, row);
    host.insertAdjacentElement("afterend", box);
  }

  private applyButtonDraft<D>(label: string, title: string, read: () => D, apply: (d: D) => void): void {
    // Construction-geometry checkbox: guide-kind forms get one generic
    // `guide` field appended after their params (see `renderParams`), read
    // here at the single seam BOTH the Apply click and the live preview
    // flow through — so a preview can never disagree with what Apply
    // commits, the same guarantee `applyButtonDraft` already gives.
    const wrappedRead = (): D => {
      const draft = read() as Record<string, unknown>;
      if (this.activeOp && GUIDE_KINDS.has(this.activeOp as never)) draft.guide = this.readBool("guide");
      return draft as D;
    };
    this.draftReader = wrappedRead as () => unknown;
    this.pendingApplyRow = this.applyButton(label, title, () => apply(wrappedRead()));
  }

  /** The Apply row the current form registered (appended centrally at the end
   * of `renderParams`). Reset on every render so a form without one (boolean,
   * explode) can never inherit the previous form's button. */
  private pendingApplyRow: HTMLElement | null = null;

  private applyButton(label: string, title: string, onClick: () => void): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const btn = document.createElement("button");
    btn.className = "compose-apply";
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener("click", onClick);
    row.appendChild(btn);
    return row;
  }

  /**
   * Forgets the sweep path / loft sections and redraws the open form, so the
   * displayed capture state can't outlive the ids it names — those are
   * renumbered by the very op that just applied. Mirrors `renderBooleanForm`'s
   * own reset of `booleanACount` on Apply.
   */
  resetFeatureCaptures(): void {
    this.sweepPath = null;
    this.loftSectionCount = 0;
    this.loftRail = [];
    this.terminator = null;
    this.ribTerminator = null;
    if (this.activeOp === "sweep" || this.activeOp === "loft" || this.activeOp === "extrude" || this.activeOp === "rib") this.renderParams();
  }

  /**
   * Extrude's optional terminator capture. The profile and the terminator are
   * both Surf-mode face picks, so one flat selection cannot express which
   * face terminates — capturing first disambiguates, exactly as `Set path`
   * does for sweep. With nothing captured, Length extrudes by the typed
   * amount, as before.
   */
  private terminatorRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const render = () => { status.textContent = this.terminator ? `to: ${this.terminator}` : "to: —"; };
    render();
    const set = document.createElement("button");
    set.className = "compose-apply";
    set.textContent = "Set terminator";
    set.title = "Capture the selected face as the up-to-face terminator, freeing the rest of the selection to be the profile";
    set.addEventListener("click", () => {
      this.terminator = this.cb.onCaptureTerminator();
      render();
      this.cb.onPreviewDraftChanged();
    });
    const clear = document.createElement("button");
    clear.className = "compose-apply";
    clear.textContent = "Clear";
    clear.title = "Forget the captured terminator";
    clear.addEventListener("click", () => {
      this.cb.onClearTerminator();
      this.terminator = null;
      render();
      this.cb.onPreviewDraftChanged();
    });
    row.appendChild(set);
    row.appendChild(clear);
    row.appendChild(status);
    return row;
  }

  /**
   * Sweep's optional path capture. A sweep's profile and its path are both
   * edge picks now that an open wire can be a profile, so the two cannot be
   * told apart from one flat Line-mode selection — capturing the path first
   * disambiguates, exactly as `Set A` does for a boolean's two volume sets.
   * With nothing captured, the form behaves as it always did: the selected
   * face is the profile and the selected edge is the path.
   */
  private sweepPathRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const render = () => { status.textContent = this.sweepPath ? `path: ${this.sweepPath}` : "path: —"; };
    render();
    const set = document.createElement("button");
    set.className = "compose-apply";
    set.textContent = "Set path";
    set.title = "Capture the selected edge, or a smooth run of edges, as the sweep path, freeing the rest of the selection to be the profile";
    set.addEventListener("click", () => {
      this.sweepPath = this.cb.onCaptureSweepPath();
      render();
      this.cb.onPreviewDraftChanged();
    });
    const clear = document.createElement("button");
    clear.className = "compose-apply";
    clear.textContent = "Clear";
    clear.title = "Forget the captured path";
    clear.addEventListener("click", () => {
      this.cb.onClearSweepPath();
      this.sweepPath = null;
      render();
      this.cb.onPreviewDraftChanged();
    });
    row.appendChild(set);
    row.appendChild(clear);
    row.appendChild(status);
    return row;
  }

  /**
   * Rib's required terminator capture — a rib cannot apply without one (there
   * is no length to fall back on, unlike extrude's optional terminator).
   */
  private ribTerminatorRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const render = () => { status.textContent = this.ribTerminator ? `to: ${this.ribTerminator}` : "to: —"; };
    render();
    const set = document.createElement("button");
    set.className = "compose-apply";
    set.textContent = "Set terminator";
    set.title = "Capture the selected face as the rib terminator";
    set.addEventListener("click", () => {
      this.ribTerminator = this.cb.onCaptureRibTerminator();
      render();
      this.cb.onPreviewDraftChanged();
    });
    const clear = document.createElement("button");
    clear.className = "compose-apply";
    clear.textContent = "Clear";
    clear.title = "Forget the captured terminator";
    clear.addEventListener("click", () => {
      this.cb.onClearRibTerminator();
      this.ribTerminator = null;
      render();
      this.cb.onPreviewDraftChanged();
    });
    row.appendChild(set);
    row.appendChild(clear);
    row.appendChild(status);
    return row;
  }

  /**
   * Loft's optional per-section capture — the only way to give it OPEN
   * sections, since each one is a set of edges and a single flat selection
   * cannot express "these edges are section 1, those are section 2".
   * With nothing captured, the selected faces are the sections, as before.
   */
  private loftSectionRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const render = () => { status.textContent = this.loftSectionCount > 0 ? `sections: ${this.loftSectionCount}` : "sections: —"; };
    render();
    const add = document.createElement("button");
    add.className = "compose-apply";
    add.textContent = "Add section";
    add.title = "Capture the current selection (a face, or a set of edges) as one loft section";
    add.addEventListener("click", () => {
      this.loftSectionCount = this.cb.onCaptureLoftSection();
      render();
      this.cb.onPreviewDraftChanged();
    });
    const clear = document.createElement("button");
    clear.className = "compose-apply";
    clear.textContent = "Clear";
    clear.title = "Forget every captured section";
    clear.addEventListener("click", () => {
      this.cb.onClearLoftSections();
      this.loftSectionCount = 0;
      render();
      this.cb.onPreviewDraftChanged();
    });
    row.appendChild(add);
    row.appendChild(clear);
    row.appendChild(status);
    return row;
  }

  /**
   * Loft's optional guide-rail capture — rail edges and wire-profile section
   * edges are both Line-mode picks, so one flat selection cannot express
   * which edges steer. Capturing replaces any previous rail. With nothing
   * captured, the loft is unsteered, as before.
   */
  private loftRailRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row";
    const status = document.createElement("span");
    status.className = "compose-bool-a";
    const render = () => { status.textContent = this.loftRail.length > 0 ? `rail: ${this.loftRail.join("+")}` : "rail: —"; };
    render();
    const set = document.createElement("button");
    set.className = "compose-apply";
    set.textContent = "Set rail";
    set.title = "Capture the selected edges as the loft guide rail";
    set.addEventListener("click", () => {
      this.loftRail = this.cb.onCaptureLoftRail();
      render();
      this.cb.onPreviewDraftChanged();
    });
    const clear = document.createElement("button");
    clear.className = "compose-apply";
    clear.textContent = "Clear";
    clear.title = "Forget the captured rail";
    clear.addEventListener("click", () => {
      this.cb.onClearLoftRail();
      this.loftRail = [];
      render();
      this.cb.onPreviewDraftChanged();
    });
    row.appendChild(set);
    row.appendChild(clear);
    row.appendChild(status);
    return row;
  }

  /**
   * The shared thin-wall fields for the four sweep-family forms. `Wall` = 0 is
   * the sentinel for "not thin" (the same leave-it-at-the-default convention
   * `draft`'s Point/Normal use), so an untouched form builds today's filled
   * solid exactly as before.
   */
  private thinFields(f: HTMLElement): void {
    f.appendChild(this.numField("thin", "Wall", 0));
    f.appendChild(this.numField("thinOuter", "Outward", 0));
    f.appendChild(this.hint("Wall 0 = solid. Outward = how much of the wall sits outside the profile (0 = all inward)."));
  }

  /** Reads the thin fields, omitting them entirely when Wall is 0/absent. */
  private readThin(): { thin?: number; thinOuter?: number } {
    const thin = this.readNum("thin");
    if (!Number.isFinite(thin) || thin <= 0) return {};
    const thinOuter = this.readNum("thinOuter");
    return Number.isFinite(thinOuter) && thinOuter > 0 ? { thin, thinOuter } : { thin };
  }

  /**
   * Region-pick row for the single-profile feature forms (extrude/revolve/
   * sweep) and drill: which enclosed regions of a multi-region profile to
   * consume. Empty = the face as modeled; the raw string travels on the
   * draft for `main.ts`'s `pickOf` to parse (one parse site, shared with
   * the live preview path).
   */
  private pickField(): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = "Regions";
    row.appendChild(span);
    const input = this.numericInput();
    input.dataset.name = "pick";
    input.value = "";
    input.placeholder = "outer";
    row.appendChild(input);
    return row;
  }

  private readPickRaw(): { pickRaw?: string } {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="pick"]`);
    const raw = inp ? inp.value.trim() : "";
    return raw ? { pickRaw: raw } : {};
  }

  private hint(text: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "compose-hint";
    el.textContent = text;
    return el;
  }

  /** Division of a circle or cylinder into blocks for hexahedra. Mesh files have no blocks to divide. */
  private divisionFields(): HTMLElement[] {
    if (!this.brepSource) return [];
    const choice = this.choiceField("divided", "Divided", [["", "No"], ["square", "Square core"], ["hexagonal", "Hexagonal core"]]);
    choice.title = "Divide into blocks that take structured hexahedra: 5 with a square core, 9 with a hexagonal one";
    const core = this.numField("core", "Core", CORE_DEFAULT);
    core.title = `Distance of the core's corners from the axis, as a share of the radius (${CORE_MIN} to ${CORE_MAX})`;
    const hint = this.hint("Put the blocks in one Part, then set Struct in the FE Mesh panel. A later boolean can break the blocks: press Check there again.");
    const select = choice.querySelector("select")!;
    const sync = (): void => { core.hidden = hint.hidden = select.value === ""; };
    select.addEventListener("change", sync);
    sync();
    return [choice, core, hint];
  }

  private readDivision(): Division {
    const divided = this.readEnum("divided", "");
    return divided ? { divided: divided as DividedPattern, core: this.readNum("core") } : {};
  }

  /** A pipe network has one pattern, and sets up its own Parts. */
  private networkDivision(old: Division | undefined): HTMLElement[] {
    const choice = this.enumField("divided", "Mesh", [["", "Tetrahedra"], ["square", "Hexahedra"]], old?.divided ?? "");
    choice.title = "Hexahedra divides the pipes into blocks. It needs pipes of one size in one plane at every joint.";
    const hint = this.hint("Creates Parts for the blocks. FE Mesh fills them with hexahedra of the mesh size set there."), select = choice.querySelector("select")!;
    const sync = (): void => { hint.hidden = select.value === ""; };
    select.addEventListener("change", sync);
    sync();
    return [choice, hint];
  }

  private choiceField(name: string, label: string, options: [value: string, text: string][]): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    const select = document.createElement("select");
    select.className = "compose-select";
    select.dataset.name = name;
    for (const [value, text] of options) select.add(new Option(text, value));
    row.append(span, select);
    return row;
  }

  private vecField(name: string, label: string, def: Vec3): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    row.dataset.slot = name;
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    row.appendChild(span);
    for (let i = 0; i < 3; i++) {
      const input = this.numericInput();
      input.dataset.name = name;
      input.dataset.i = String(i);
      input.value = String(def[i]);
      row.appendChild(input);
    }
    return row;
  }

  /** A numeric-or-expression input: text (not `type=number`) so variable
   * expressions like `L*2` are typable; the readers evaluate them. */
  private numericInput(): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.className = "compose-num";
    attachExpressionAutocomplete(input, () => Object.keys(this.variableValues));
    return input;
  }

  /** A free-text expression input (`x(s)` of a parametric curve): offers `s` plus the document variables. */
  private exprTextField(name: string, label: string, def: string): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    row.appendChild(span);
    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.className = "compose-num";
    input.dataset.name = name;
    input.value = def;
    attachExpressionAutocomplete(input, () => ["s", ...Object.keys(this.variableValues)]);
    row.appendChild(input);
    return row;
  }

  private textField(name: string, label: string, def: string): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "compose-num";
    input.dataset.name = name;
    input.value = def;
    input.placeholder = "point-3, point-7";
    row.append(span, input);
    return row;
  }

  private readText(name: string): string {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    return inp ? inp.value.trim() : "";
  }

  /** Evaluates a curve expression once (at `s = sMin`) so a typo is reported inline instead of after the host drops the op. */
  private checkCurveExpr(name: string, src: string, sMin: number): void {
    const r = evalExpr(src, { ...this.variableValues, s: sMin });
    if (!r.ok) this.pendingErrors.push(`${name}(s): ${r.error}`);
  }

  private numField(name: string, label: string, def: number): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    row.appendChild(span);
    const input = this.numericInput();
    input.dataset.name = name;
    input.dataset.fieldLabel = label;
    input.value = String(def);
    row.appendChild(input);
    // Binding readout for a variable-/expression-bound field: focusable without
    // editing anything, so a pending drag proposal can be inspected from the
    // keyboard (roadmap "On-canvas parameter handles"). Hidden for literals.
    const binding = document.createElement("span");
    binding.className = "compose-binding";
    binding.dataset.bindingFor = name;
    binding.tabIndex = 0;
    binding.hidden = true;
    row.appendChild(binding);
    return row;
  }

  /** Refreshes every numeric field's `= expr` binding badge from its CURRENT
   * text and the variable table (plus any pending handle proposal). */
  private refreshFieldBindings(): void {
    for (const el of this.paramsEl.querySelectorAll<HTMLElement>(".compose-binding[data-binding-for]")) {
      const name = el.dataset.bindingFor;
      if (!name) continue;
      const input = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
      if (!input) continue;
      const info = inspectNumericField(input.value, this.variableValues);
      const proposal = this.bindingProposals.get(name);
      const label = input.dataset.fieldLabel ?? name;
      if (info.kind === "literal") {
        el.hidden = true;
        el.textContent = "";
        el.removeAttribute("title");
        el.removeAttribute("aria-label");
        delete el.dataset.bindingKind;
        delete el.dataset.variable;
        continue;
      }
      el.hidden = false;
      el.dataset.bindingKind = info.kind;
      if (info.kind === "variable" && info.variable) el.dataset.variable = info.variable;
      else delete el.dataset.variable;
      el.textContent = proposal
        ? `= ${info.rawText} → ${proposal}`
        : `= ${info.rawText}`;
      el.title =
        info.kind === "variable"
          ? `Bound to variable ${info.variable ?? info.rawText}${proposal ? ` — proposed ${proposal}` : ""} (current value ${info.value ?? "—"} mm). A handle drag proposes changing the variable and asks for confirmation; focus here to inspect without changing anything.`
          : `Bound to expression ${info.rawText}${proposal ? ` — proposed ${proposal}` : ""} (current value ${info.value ?? "—"} mm). A handle drag asks before replacing the expression with a literal.`;
      el.setAttribute("aria-label", `${label} binding ${el.textContent}`);
    }
  }

  /** Shows a proposed drag value beside a bound field without changing the
   * field's expression text. */
  setBindingProposal(name: string, text: string): void {
    this.bindingProposals.set(name, text);
    this.refreshFieldBindings();
  }

  /** Drops one field's pending proposal (confirm or cancel). */
  clearBindingProposal(name: string): void {
    if (!this.bindingProposals.delete(name)) return;
    this.refreshFieldBindings();
  }

  /** Drops every pending proposal (form switch / cancel). */
  clearBindingProposals(): void {
    if (this.bindingProposals.size === 0) return;
    this.bindingProposals.clear();
    this.refreshFieldBindings();
  }

  /** Side-effect-free binding classification for a numeric field (handle attach
   * / drag): literal, single variable, or compound expression. */
  inspectNumField(name: string): NumericFieldBinding | null {
    const input = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    if (!input) return null;
    return inspectNumericField(input.value, this.variableValues);
  }

  /** True while a captured face terminator makes the form's typed length unused
   * (Extrude / Drill) — callers hide the length handle instead of showing a
   * knob whose field Apply ignores. */
  isTerminatorCaptured(): boolean {
    return this.terminator !== null;
  }

  /**
   * Inline confirmation row for a drag that would change a variable or replace
   * an expression. Rendered right under the field row; the list of referencing
   * operations is keyboard-focusable (inspect only) and Escape cancels.
   */
  showHandleConfirm(opts: {
    field: string;
    title: string;
    message: string;
    refs: Array<{ text: string; title?: string }>;
    confirmLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
  }): void {
    this.clearHandleConfirm();
    const input = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${opts.field}"]`);
    const panel = document.createElement("div");
    panel.className = "param-handle-confirm";
    panel.dataset.field = opts.field;
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", opts.title);
    const title = document.createElement("div");
    title.className = "param-confirm-title";
    title.textContent = opts.title;
    const message = document.createElement("div");
    message.className = "param-confirm-message";
    message.textContent = opts.message;
    panel.append(title, message);
    if (opts.refs.length > 0) {
      const caption = document.createElement("div");
      caption.className = "param-confirm-caption";
      caption.textContent = "Referenced by:";
      const list = document.createElement("div");
      list.className = "param-confirm-refs";
      list.setAttribute("role", "list");
      for (const ref of opts.refs) {
        const row = document.createElement("div");
        row.className = "param-confirm-ref";
        row.tabIndex = 0;
        row.setAttribute("role", "listitem");
        row.textContent = ref.text;
        if (ref.title) row.title = ref.title;
        list.appendChild(row);
      }
      panel.append(caption, list);
    }
    const actions = document.createElement("div");
    actions.className = "compose-row param-confirm-actions";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "compose-apply param-confirm-confirm";
    confirm.textContent = opts.confirmLabel;
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "compose-apply param-confirm-cancel";
    cancel.textContent = "Cancel";
    const settle = (ok: boolean) => {
      panel.remove();
      if (ok) opts.onConfirm();
      else opts.onCancel();
      input?.focus();
    };
    confirm.addEventListener("click", () => settle(true));
    cancel.addEventListener("click", () => settle(false));
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        settle(false);
      }
    });
    actions.append(confirm, cancel);
    panel.appendChild(actions);
    const anchor = input?.closest(".ui-field") ?? this.paramsEl;
    anchor.insertAdjacentElement("afterend", panel);
    confirm.focus();
  }

  /** Removes any open handle-confirmation row (form re-render / caller cancel). */
  clearHandleConfirm(): void {
    this.paramsEl.querySelectorAll(".param-handle-confirm").forEach((el) => el.remove());
  }

  /**
   * A designation picker for the three hole ops (roadmap "Hole Wizard").
   *
   * Deliberately fills the EXISTING `radius`/`depth` number fields via
   * {@link setNumField} rather than introducing a new field type or a new draft
   * shape — the ops are entirely unchanged and remain plain numbers. Picking a
   * designation is a convenience that types for you; the fields stay editable
   * afterwards, and an expression typed into them still wins at Apply time.
   *
   * Offers both a tapped and a clearance option per size, because which is
   * wanted depends on intent and `holeStandards.ts` deliberately does not
   * guess (see its own doc comment).
   */
  private holeStandardField(): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = "Standard";
    row.appendChild(span);

    const select = document.createElement("select");
    select.className = "compose-select";
    select.id = "hole-standard-select";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "Custom…";
    select.appendChild(none);

    for (const size of allHoleSizes()) {
      for (const fit of ["tap", "clearance"] as const) {
        const opt = document.createElement("option");
        const d = fit === "tap" ? size.tapDrillDiameter : size.clearanceDiameter;
        opt.value = `${size.designation}|${fit}`;
        opt.textContent = `${size.designation} ${fit === "tap" ? "tapped" : "clearance"} (⌀${d} mm)`;
        select.appendChild(opt);
      }
    }

    select.addEventListener("change", () => {
      const [designation, fit] = select.value.split("|");
      if (!designation) return;
      const size = findHoleSize(designation);
      if (!size) return;
      const diameter = fit === "tap" ? size.tapDrillDiameter : size.clearanceDiameter;
      this.setNumField("radius", diameter / 2);
      // A tapped hole gets a sensible blind depth too (1.5x diameter, the
      // typical steel rule); a clearance hole's depth depends on the stock,
      // not the thread, so it is left alone.
      if (fit === "tap") this.setNumField("depth", depthPresetsFor(size)[1].depth);
    });

    row.appendChild(select);
    return row;
  }

  /**
   * Live-pushes a value from an external source (the Transform Gizmo drag,
   * `main.ts`) into a currently-rendered `vecField`/`numField`'s inputs — a
   * no-op if that field isn't in the currently-open form (e.g. the user
   * switched op forms mid-drag). Writing a plain numeric string is what
   * clears any expression the field previously held: `parseNumeric` only
   * ever reads `.value` fresh at Apply time and re-evaluates it then, so a
   * literal number here simply parses as a literal number — no separate
   * `pendingExprs` bookkeeping needs touching. This is the answer to "what
   * happens when a drag overwrites a field the user had typed an expression
   * into": the drag wins, silently, same as typing over the field by hand.
   */
  setVecField(name: string, value: Vec3): void {
    const inputs = this.paramsEl.querySelectorAll<HTMLInputElement>(`input[data-name="${name}"]`);
    inputs.forEach((input) => {
      const i = Number(input.dataset.i);
      if (Number.isInteger(i) && i >= 0 && i < 3) input.value = String(round6(value[i]));
    });
  }

  /** See {@link setVecField}. */
  setNumField(name: string, value: number): void {
    const input = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    if (input) {
      input.value = String(round6(value));
      this.refreshFieldBindings();
    }
  }

  /**
   * Side-effect-free read of a rendered numeric field's CURRENT value
   * (on-canvas handle attach, roadmap 5.5) — unlike `parseNumeric` this
   * records nothing in `pendingExprs`/`pendingErrors`: an expression is
   * evaluated read-only against the current variable values, and anything
   * unresolvable reads as `null` (no field, blank, or bad expression).
   */
  getNumField(name: string): number | null {
    const input = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    if (!input) return null;
    const raw = input.value.trim();
    if (raw === "") return null;
    const comma = normalizeDecimalComma(raw);
    if (!comma.ok) return null;
    const n = Number(comma.text);
    if (Number.isFinite(n)) return n;
    const r = evalExpr(comma.text, this.variableValues);
    return r.ok ? r.value : null;
  }

  /** See {@link getNumField} for a `vecField`'s three components. */
  getVecField(name: string): Vec3 | null {
    const inputs = this.paramsEl.querySelectorAll<HTMLInputElement>(`input[data-name="${name}"]`);
    if (inputs.length < 3) return null;
    const out: number[] = [];
    for (let i = 0; i < 3; i++) {
      const input = Array.from(inputs).find((el) => Number(el.dataset.i) === i);
      const v = input ? this.getNumFieldAt(input) : null;
      if (v === null || !Number.isFinite(v)) return null;
      out.push(v);
    }
    return [out[0], out[1], out[2]];
  }

  private getNumFieldAt(input: HTMLInputElement): number | null {
    const raw = input.value.trim();
    if (raw === "") return null;
    const comma = normalizeDecimalComma(raw);
    if (!comma.ok) return null;
    const n = Number(comma.text);
    if (Number.isFinite(n)) return n;
    const r = evalExpr(comma.text, this.variableValues);
    return r.ok ? r.value : null;
  }

  /**
   * Explode's live-preview slider — unlike every other op's plain numeric
   * field, dragging this moves the ALREADY-DISPLAYED model directly (via
   * `onExplodePreview`, no host round-trip, no edit op) while keeping the
   * `factor` number field in sync so Apply commits whatever was last
   * previewed. Range is 0–300 mapped to a factor of 0–3.0 (a step of 0.01).
   */
  private explodeSliderField(): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row explode-slider-row";
    const slider = document.createElement("input");
    slider.type = "range";
    slider.className = "meshing-slider";
    slider.min = "0";
    slider.max = "300";
    slider.step = "1";
    slider.value = "100";
    slider.title = "Drag to preview the explode factor live";
    slider.addEventListener("input", () => {
      const factor = Number(slider.value) / 100;
      const numInput = this.paramsEl.querySelector<HTMLInputElement>('input[data-name="factor"]');
      if (numInput) numInput.value = String(factor);
      this.cb.onExplodePreview(factor);
    });
    row.appendChild(slider);
    return row;
  }

  // ── point references (roadmap "Define lines, arcs and curves from preexisting points") ──
  //
  // A coordinate slot (a `vecField` label or a `pointListField` row) can be
  // bound to a picked `point-N`: its inputs show the point's position and are
  // locked, a chip names the id, and clearing the chip hands the slot back to
  // raw typing. State lives on the container's dataset, so it dies with the
  // form on every re-render and needs no separate bookkeeping.

  /** The "Use picked points" row of a curve form. */
  private pointRefBar(kind: EditOpKind): HTMLElement {
    const row = document.createElement("div");
    row.className = "compose-row point-ref-bar";
    const btn = document.createElement("button");
    btn.className = "point-ref-use";
    btn.textContent = "Use picked points";
    btn.title = "Fill the point slots from the points currently picked in Point mode, in pick order. Each slot then follows its point.";
    btn.addEventListener("click", () => this.applyPickedPoints(kind));
    row.appendChild(btn);
    return row;
  }

  private bindPointRef(container: HTMLElement, ref: PointRef & { at: Vec3 }): void {
    container.dataset.refId = ref.id;
    container.dataset.refAt = JSON.stringify(ref.at);
    container.querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
      const i = Number(inp.dataset.i);
      if (Number.isInteger(i) && i >= 0 && i < 3) { inp.value = String(round6(ref.at[i])); inp.disabled = true; }
    });
    container.querySelector(".point-ref-chip")?.remove();
    const chip = document.createElement("span");
    chip.className = "point-ref-chip";
    chip.title = `Follows ${ref.id} (authored at ${ref.at.map((c) => round6(c)).join(", ")}). Click × to type coordinates instead.`;
    chip.appendChild(document.createTextNode(ref.id));
    const clear = document.createElement("button");
    clear.className = "point-ref-clear";
    clear.textContent = "×";
    clear.title = "Stop following this point";
    clear.addEventListener("click", (ev) => {
      ev.preventDefault();
      delete container.dataset.refId;
      delete container.dataset.refAt;
      container.querySelectorAll<HTMLInputElement>("input").forEach((inp) => { inp.disabled = false; });
      chip.remove();
      this.cb.onPreviewDraftChanged();
    });
    chip.appendChild(clear);
    const removeBtn = container.querySelector(".point-remove");
    if (removeBtn) container.insertBefore(chip, removeBtn); else container.appendChild(chip);
  }

  private applyPickedPoints(kind: EditOpKind): void {
    const spec = pointRefSpec(kind);
    if (!spec) return;
    const picked = this.cb.onUsePickedPoints();
    if (picked.length === 0) return;
    if (spec.list) {
      const wrap = this.paramsEl.querySelector<HTMLElement>(`.point-list[data-name="${spec.list}"]`);
      if (!wrap) return;
      const add = wrap.querySelector<HTMLButtonElement>(".point-add");
      const rowsOf = () => Array.from(wrap.querySelectorAll<HTMLElement>(".point-row"));
      while (rowsOf().length < picked.length && add) add.click();
      // Trim unused default rows so the curve is exactly the picked points (the list's own minimum still holds).
      while (rowsOf().length > picked.length) {
        const rows = rowsOf();
        const btn = rows[rows.length - 1]?.querySelector<HTMLButtonElement>(".point-remove");
        if (!btn || btn.disabled) break;
        btn.click();
      }
      rowsOf().forEach((row, i) => { if (picked[i]) this.bindPointRef(row, { id: picked[i].id, at: picked[i].position }); });
    } else {
      spec.scalars.slice(0, picked.length).forEach((slot, i) => {
        const container = this.paramsEl.querySelector<HTMLElement>(`label.ui-field[data-slot="${slot}"]`);
        if (container) this.bindPointRef(container, { id: picked[i].id, at: picked[i].position });
      });
    }
    this.cb.onPreviewDraftChanged();
  }

  /** The `pointRefs` annotation of the open curve form (`{}` when no slot follows a point), ready to spread into a draft. */
  private readPointRefs(kind: EditOpKind): { pointRefs?: PointRefs } {
    const spec = pointRefSpec(kind);
    if (!spec) return {};
    const refs: PointRefs = {};
    const take = (slot: string, el: Element | null) => {
      const h = el as HTMLElement | null;
      if (!h?.dataset.refId || !h.dataset.refAt) return;
      try { refs[slot] = { id: h.dataset.refId, at: JSON.parse(h.dataset.refAt) as Vec3 }; } catch { /* a corrupt marker is just not a ref */ }
    };
    for (const slot of spec.scalars) take(slot, this.paramsEl.querySelector(`label.ui-field[data-slot="${slot}"]`));
    if (spec.list) {
      const wrap = this.paramsEl.querySelector(`.point-list[data-name="${spec.list}"]`);
      wrap?.querySelectorAll(".point-row").forEach((row, r) => take(`${spec.list}[${r}]`, row));
    }
    return Object.keys(refs).length > 0 ? { pointRefs: refs } : {};
  }

  /**
   * A dynamic, ordered list of Vec3 rows for variable-point curves (polyline/
   * spline/bezier): each `.point-row` is a vec triple + a `−` remove button
   * (disabled at `min` rows); a trailing `+ Add point` button appends a row
   * seeded from the last row's values. {@link readPoints} walks the rows in
   * DOM order at emit time, so no renumbering is ever needed.
   */
  private pointListField(name: string, label: string, initial: Vec3[], min: number): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "point-list";
    wrap.dataset.name = name;

    const head = document.createElement("div");
    head.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    head.appendChild(span);
    wrap.appendChild(head);

    const rows = document.createElement("div");
    rows.className = "point-rows";
    wrap.appendChild(rows);

    const updateRemoveState = () => {
      const disable = rows.children.length <= min;
      rows.querySelectorAll<HTMLButtonElement>(".point-remove").forEach((b) => { b.disabled = disable; });
    };

    // Rows hold raw strings so expression text survives the seed-from-last-row copy.
    const addRow = (val: [string, string, string]) => {
      const row = document.createElement("div");
      row.className = "point-row";
      for (let i = 0; i < 3; i++) {
        const input = this.numericInput();
        input.dataset.i = String(i);
        input.value = val[i];
        row.appendChild(input);
      }
      const remove = document.createElement("button");
      remove.className = "point-remove";
      remove.textContent = "−";
      remove.title = "Remove this point";
      remove.addEventListener("click", () => {
        row.remove();
        updateRemoveState();
      });
      row.appendChild(remove);
      rows.appendChild(row);
      updateRemoveState();
    };
    for (const p of initial) addRow([String(p[0]), String(p[1]), String(p[2])]);

    const add = document.createElement("button");
    add.className = "point-add";
    add.textContent = "+ Add point";
    add.addEventListener("click", () => {
      const last = rows.lastElementChild;
      const seed: [string, string, string] = ["0", "0", "0"];
      last?.querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
        seed[Number(inp.dataset.i)] = inp.value;
      });
      addRow(seed);
    });
    wrap.appendChild(add);
    return wrap;
  }

  /** The points of a {@link pointListField}, in current DOM (display) order —
   * which is exactly the emitted op's `points` order, so the expression paths
   * `name[row][i]` recorded here line up with the final array. */
  private readPoints(name: string): Vec3[] {
    const wrap = this.paramsEl.querySelector<HTMLElement>(`.point-list[data-name="${name}"]`);
    if (!wrap) return [];
    return Array.from(wrap.querySelectorAll<HTMLElement>(".point-row"))
      .map((row, r) => this.rowVec(row, `${name}[${r}]`));
  }

  private rowVec(row: HTMLElement, pathPrefix: string): Vec3 {
    const v: number[] = [0, 0, 0];
    row.querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
      const i = Number(inp.dataset.i);
      v[i] = this.parseNumeric(inp.value, `${pathPrefix}[${i}]`);
    });
    return [v[0], v[1], v[2]];
  }

  private enumField(name: string, label: string, options: ReadonlyArray<readonly [string, string]>, def: string): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    row.appendChild(span);
    const select = document.createElement("select");
    select.className = "compose-select";
    select.dataset.name = name;
    for (const [value, text] of options) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      select.appendChild(opt);
    }
    select.value = def;
    row.appendChild(select);
    return row;
  }

  private readEnum(name: string, def: string): string {
    const sel = this.paramsEl.querySelector<HTMLSelectElement>(`select[data-name="${name}"]`);
    return sel ? sel.value : def;
  }

  private boolField(name: string, label: string, def: boolean): HTMLElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "compose-label";
    span.textContent = label;
    row.appendChild(span);
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.name = name;
    input.checked = def;
    row.appendChild(input);
    return row;
  }

  private readBool(name: string): boolean {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"][type="checkbox"]`);
    return inp ? inp.checked : false;
  }

  private readVec(name: string): Vec3 {
    const inputs = this.paramsEl.querySelectorAll<HTMLInputElement>(`input[data-name="${name}"]`);
    const v: number[] = [0, 0, 0];
    inputs.forEach((inp) => {
      const i = Number(inp.dataset.i);
      v[i] = this.parseNumeric(inp.value, `${name}[${i}]`);
    });
    return [v[0], v[1], v[2]];
  }

  /** Empties a numeric field so it reads as "not set" (see {@link hasNumValue}). */
  private clearNumField(name: string): void {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    if (inp) inp.value = "";
  }

  /** True when the optional numeric field holds text (a number or expression). */
  private hasNumValue(name: string): boolean {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    return !!inp && inp.value.trim() !== "";
  }

  private readNum(name: string): number {
    const inp = this.paramsEl.querySelector<HTMLInputElement>(`input[data-name="${name}"]`);
    return inp ? this.parseNumeric(inp.value, name) : 0;
  }
}

const ADD_TITLE = "Add a new primitive body at this placement (no selection needed)";
const HOLE_TITLE = "Cut the hole into the selected volumes (Vol mode)";
const SKETCH_TITLE =
  "Add a new flat profile face at this placement (pick it later in Surf mode as an Extrude/Revolve/Sweep/Loft profile)";
