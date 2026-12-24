import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import * as cam from "./cameraControls";
import type { ViewerCamera } from "./cameraControls";
import { OrientationCube } from "./orientationCube";
import { collectTargets, resolvePick, collectMeasureTargets, resolveMeasurePick, distinctPicks, candidateSignature, stepCandidateIndex, type PickResult } from "./picking";
import { defaultEdgeColor, defaultFaceColor, defaultPointColor } from "./geometryBuilder";
import { capCenterAndSize } from "./clipping";
import { buildClipCap, repositionClipCap, disposeClipCap } from "./clipCap";
import {
  makeMeasureLabelSprite,
  makeMeasureMarkerSprite,
  buildMeasureDimensionGroup,
  measureFailColor,
  disposeMeasureObject,
} from "./measurementOverlay";
import type { MeasurementPick } from "./measurementState";
import { drawLabel } from "./labelOverlay";
import { compositeCanvas } from "./canvasComposite";
import type { EntityLabelCandidate } from "./entityLabels";
import type { RoleGlyphSpec } from "./roleGlyphs";
import { type DisplayMode, type ZebraSettings, ZEBRA_DEFAULT } from "./displayMode";
import { coordSystemAxes } from "../planeFrame";
import type { CoordSystemType } from "../protocol";
import { GEOMETRY_FACE_OPACITY, GEOMETRY_POINT_SCALE, solidColor, solidIndexOf } from "./geometryStyle";
import {
  computePaneRects,
  glViewportForPane,
  ndcInPane,
  paneAtPoint,
  type PaneLayoutId,
  type PaneRect,
  paneCount,
} from "./viewerPanes";
import type { EntityType, PaneViewState } from "../protocol";
import type { Vec3 } from "../editOps";
import type { SelectedEntity } from "./selection";
import type { UpAxis } from "../viewerDefaults";
import { NAVIGATION_PRESETS, wheelBehaviourOf, wheelPanOffset, type MouseAction, type NavigationPreset } from "../navigationPresets";
import { unionSelectionBounds, padBoxToMinSize } from "./selectionBounds";
import { applyPreviewTint } from "./opPreviewBands";
import { createRenderScheduler, type FrameTick } from "./renderScheduler";
import { paletteColor, refreshPalette } from "./palette";
import { shouldSkipAutoReframe, type FitSphere } from "./reframePolicy";
import { applyNativeColor, copyNativeColor, isNativeColor, nativeBaseHex } from "./nativeColor";
import { regionOutsideBounds, type RefinementRegion } from "../meshOptions";

/** Emissive tint applied to the transiently-selected entities. Theme-reactive
 * (`palette.ts`); resolved per call so a theme change takes effect on the next
 * `renderSelection()`, which `main.ts`'s `refreshColors()` already runs. */
const selectionColor = (): number => paletteColor("accent");
/** What a click on the hovered entity would do: add it to the selection (accent) or remove it (the fail hue). */
const hoverIntentColor = (intent: "add" | "remove"): number => paletteColor(intent === "add" ? "accent" : "accentFail");
/**
 * How strongly a selected FACE glows in the accent colour. Full strength (1)
 * added a whole blue channel on top of the face's own colour, so an orange
 * Part-coloured face turned lilac and no longer read as belonging to its Part.
 * At this strength the face keeps its hue family with a visible tint; the pill
 * and the thin edges/points (which still swap to the full accent) carry the rest.
 */
const SELECTION_EMISSIVE = 0.08;
/** Flat mode's unlit material has no emissive — mix the accent in this far instead. */
const SELECTION_FLAT_MIX = 0.3;

/** Hover raycasts are throttled to roughly one per frame — `pointermove` can
 * fire far more often than that, and each raycast re-collects targets. */
const HOVER_THROTTLE_MS = 16;

/**
 * One split-view pane's private state (roadmap "Split view", Phase 1): its
 * own perspective/orthographic camera pair (swapped per-pane by the
 * Persp/Ortho toggle — the projection mode is per-pane, like direction/up/
 * zoom), its own `OrbitControls` instance, and its own last-framed ortho
 * half-height. Everything else in the viewer (scene, model, overlays,
 * selection, clip plane, display mode) is deliberately GLOBAL — only camera
 * state is per-pane, per the roadmap's own scoping.
 */
interface PaneState {
  persp: THREE.PerspectiveCamera;
  ortho: THREE.OrthographicCamera;
  active: ViewerCamera;
  controls: OrbitControls;
  /** This pane's ortho camera's last-framed half-height (world units, before
   * zoom) — `framePane` sets it, `applyPaneAspect` reuses it to recompute
   * `left/right/top/bottom` for a new aspect ratio without a full reframe. */
  orthoHalfHeight: number;
}

/** `"type:id"` key, same convention `renderSelection`/`SelectionSet` use. */
function entityKey(e: SelectedEntity): string {
  return `${e.entityType}:${e.entityId}`;
}

/** Per-part colouring of entities, resolved by id. */
export interface EntityColorMap {
  solids: Map<string, string>; // solidId → colour (applies to all its faces)
  faces: Map<string, string>;  // faceId → colour (overrides the solid colour)
  edges: Map<string, string>;  // edgeId → colour
  points: Map<string, string>; // pointId → colour
}

/** Pointer event payload for the sketch interaction mode (model-space plane intersection). */
export interface SketchPointerInfo {
  clientX: number;
  clientY: number;
  /** Model-space point on the active sketch plane under the pointer, or null when the ray misses it. */
  modelPoint: Vec3 | null;
  event: PointerEvent;
}

export interface SketchInteractionHandler {
  plane: { origin: Vec3; normal: Vec3 };
  onDown(info: SketchPointerInfo): void;
  onMove(info: SketchPointerInfo): void;
  onUp(info: SketchPointerInfo): void;
}

export interface ReferenceUnderlayOptions {
  image: HTMLImageElement;
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
  width: number;
  height: number;
  offsetU: number;
  offsetV: number;
  opacity: number;
}

/**
 * A self-contained Three.js viewer: scene, lights, helpers, orbit controls and
 * a render loop. Renders a single model `Object3D` at a time.
 */
export class Viewer {
  private readonly scene = new THREE.Scene();
  /** One `PaneState` per pane of the current {@link layout} — length 1 or 4
   * in Phase 1. Index 0 always exists; `focusedPane` selects which one every
   * no-argument camera API (fitView/resetView/orbit/pan/dolly/getViewDirection/
   * setOrthographic/…) acts on, so `main.ts`'s ~30 existing call sites keep
   * their exact semantics ("the view" = the focused pane) unchanged. */
  private panes: PaneState[];
  /** Index into {@link panes} of the pane every camera-affecting API targets
   * and into which the orientation cube renders. Moved by clicking a pane
   * (the capture-phase gate listener), never by hovering. */
  private focusedPane = 0;
  /** The active layout — `"1x1"` (the fresh-viewer default, which is what
   * keeps `renderService.ts`'s headless harness, which posts no layout
   * message, rendering exactly one full-canvas view) or `"2x2"`. */
  private layout: PaneLayoutId = "1x1";
  /** Each pane's rect in CSS pixels (top-left origin), recomputed on resize
   * and layout change — the one source both the GL viewport/scissor math and
   * the pointer→pane mapping read. */
  private paneRects: PaneRect[];
  private readonly renderer: THREE.WebGLRenderer;
  /** The Transform Gizmo (roadmap "Transform gizmo", closed) — Three.js's own
   * `TransformControls`, not hand-rolled drag math. Named distinctly from
   * `this.gizmo` (the unrelated corner orientation cube) to avoid confusion. */
  private transformControls: TransformControls;
  /** Invisible, geometry-free — the gizmo's actual attach target; see the
   * "Transform gizmo" section below for why a dedicated proxy is used
   * instead of attaching directly to a real model object. */
  private readonly gizmoProxy = new THREE.Object3D();
  private readonly gizmoBasePosition = new THREE.Vector3();
  private onGizmoChange: (() => void) | null = null;
  private onGizmoDraggingChanged: ((dragging: boolean) => void) | null = null;
  /** On-canvas parameter handle (roadmap 5.5): a shaft + knob on an axis line
   * through an anchor (the extrude form's profile centre), dragged along the
   * axis. Scene-resident like the gizmo helper — never part of `this.model`,
   * so entity picking (`collectTargets(this.model, …)`) never sees it. The
   * drag math itself is pure (`handleDrag.ts`); the knob is a PROXY preview
   * (no kernel round trip per step — the field only reaches the kernel at
   * Apply, exactly like the transform gizmo). */
  private handleGroup: THREE.Group | null = null;
  private handleKnob: THREE.Mesh | null = null;
  private handleShaft: THREE.Mesh | null = null;
  private handleDragging = false;
  private handlePaneIndex = 0;
  private handleAnchorWorld = new THREE.Vector3();
  private handleEndWorld = new THREE.Vector3();
  private onHandleDrag: ((ray: THREE.Ray, phase: "move" | "end") => void) | null = null;
  /** Not `readonly`: a theme change REBUILDS the grid rather than setting a
   * material colour, because `GridHelper` bakes its two colours into a vertex
   * colour buffer at construction. */
  private grid: THREE.GridHelper;
  private readonly axes: THREE.Group;
  private readonly axisLines: Record<"x" | "y" | "z", THREE.Line>;
  private readonly originPlanesGroup: THREE.Group;
  private readonly originPlaneMeshes: Record<"xy" | "xz" | "yz", THREE.Group>;
  private readonly constructionPlanesGroup: THREE.Group;
  private readonly constructionPlaneNodes = new Map<string, THREE.Group>();
  private readonly roleGlyphsGroup: THREE.Group;
  private lastModelRadius = 1;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  /** Set once the user drags the Appearance background swatch. A theme change
   * must not clobber a manual override — the same "always wins once set"
   * precedent `setBackground()` documents against `applyDefaults()`. */
  private backgroundOverridden = false;
  private readonly gizmo = new OrientationCube();
  private readonly gizmoSize = 112;
  private readonly gizmoMargin = 10;
  private model: THREE.Object3D | null = null;
  /** The generated FE-mesh overlay (if any) — a scene sibling of `model`, never a child. */
  private meshOverlay: THREE.Object3D | null = null;
  /** The worst-quality-elements highlight overlay (if any) — a scene sibling
   * of `model`/`meshOverlay`, built from a depth-test-disabled "ghost"
   * material so it paints through occluding geometry. See
   * `setWorstElementsOverlay`. */
  private worstElementsOverlay: THREE.Object3D | null = null;
  /** Hanging-node constraint links (slave→master segments) — see
   * `setConstraintLinksOverlay`. */
  private constraintLinksOverlay: THREE.Object3D | null = null;
  private defectMarkers: THREE.Points | null = null;
  /** The "colour by scalar field" overlay (if any, meshio++ sources only) —
   * a scene sibling of `model`/`meshOverlay`. See `setColorFieldOverlay`. */
  private colorFieldOverlay: THREE.Object3D | null = null;
  /** Crinkle-cut overlay (roadmap "Looking inside a volume mesh"): crossed
   * cells at the clip plane, coloured by quality — a scene sibling like the
   * others, but deliberately NOT clipped by the plane it visualises (its
   * faces straddle it by construction). See `setCrinkleOverlay`. */
  private crinkleOverlay: THREE.Object3D | null = null;
  /** Fired at the end of every `setClippingPlanes` call with the first active
   * plane (world space) or `null`. `main.ts` uses it to recompute the
   * crinkle cut while the plane drags. */
  onClipPlaneChanged: ((plane: THREE.Plane | null) => void) | null = null;
  /** Fired when the WebGL context is lost (roadmap 5.7) — `main.ts` posts a
   * `contextLost` message so the host/embedder can log it. */
  onContextLost: (() => void) | null = null;

  /**
   * Live operation preview (roadmap item, closed): a detached stand-in for
   * `model` showing what the open Edits form WOULD produce — a scene sibling,
   * same dispose/replace pattern as every other overlay here. While shown,
   * the real model's ROOT is hidden entirely (the preview replaces it
   * visually; leaving edges/points of the old state visible under a changed
   * topology would read as wrong geometry). Cleared by `setModel()` like the
   * other overlays (a preview computed from the old geometry must not linger)
   * and by main.ts at every cancel site (form switch, selection change,
   * Apply, external reconciliation).
   */
  private opPreview: THREE.Object3D | null = null;
  private wireframe = false;
  private readonly raycaster = new THREE.Raycaster();
  /** World-space half-thickness for picking thin edge lines; scaled per model. */
  private pickThreshold = 0.05;
  /** World-space scale for point sprites; scaled per model (see `frame()`). */
  private pointSpriteScale = 0.02;
  private selectionMode: EntityType | null = null;
  private onEntityPick: ((r: PickResult, additive: boolean) => void) | null = null;
  /** Hover reporting. `null` until `setEntityHoverHandler` registers one, which
   * is also what attaches the pointermove listener. */
  private onEntityHover: ((r: PickResult | null) => void) | null = null;
  /** Cursor-position reporting (the dock's coordinate readout). `null` until
   * `setPointerWorldHandler` registers one. Reports the point on the model's
   * surface under the pointer, in the MODEL's own frame and millimetres — or
   * `null` over empty space. */
  private onPointerWorld: ((p: [number, number, number] | null) => void) | null = null;
  /** The pointermove/pointerleave pair is shared by both hover consumers and must
   * be attached exactly once, whichever registers first. */
  private hoverListenersAttached = false;
  /** Last reported entity, so an unchanged hover reports nothing. */
  private lastHoverKey: string | null = null;
  /** Entities under the last hover ray, front to back, and which one is current. */
  private hoverCandidates: PickResult[] = [];
  private hoverSignature = "";
  private hoverStep = 0;
  /** Decides, per hovered entity, whether a click would add or remove it (supplied by main.ts from the live selection). */
  private hoverIntent: ((r: PickResult) => "add" | "remove") | null = null;
  /** Undo closures for the transient hover tint; empty when nothing is tinted. */
  private hoverTintRestore: Array<() => void> = [];
  private fileFaceColors: Map<string, number> | null = null;
  private lastEntityColors: EntityColorMap | null = null;
  private onCandidateStep: ((index: number, count: number) => void) | null = null;
  private lastHoverAt = 0;
  /** Right-click reporting; `null` until `setContextMenuHandler` registers one. */
  private onContextMenu: ((r: PickResult, cssX: number, cssY: number, point: [number, number, number]) => void) | null = null;
  private onEmptyPick: (() => void) | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  /** Touch/pen long-press → context menu timer + fired latch (roadmap 5.10). */
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressFired = false;
  private renderDirty = false;
  private lastFitSphere: FitSphere | null = null;
  private renderScheduler!: ReturnType<typeof createRenderScheduler>;
  /** Measurement is a parallel interaction mode, deliberately independent of
   * `selectionMode`/`SelectionSet` — see `setMeasureMode`. */
  private measureMode = false;
  private onMeasurePick: ((pick: MeasurementPick) => void) | null = null;
  private onFitSeedPick: ((point: THREE.Vector3) => void) | null = null;
  /** Display-only overlay (marker, line, label) for the in-progress/completed
   * measurement — a scene sibling of `model`, same pattern as `meshOverlay`. */
  private measurementOverlay: THREE.Object3D | null = null;
  private centreOfMassMarker: THREE.Object3D | null = null;
  /** The overlay's label sprite, if any — rescaled every frame in `animate()`
   * to stay a constant on-screen size regardless of camera distance/zoom
   * (unlike point sprites, which only need to stay visible, a label
   * specifically needs to stay legible while continuously zooming). */
  private measurementLabel: THREE.Sprite | null = null;
  /** Applied to the model ROOT (not `THREE.Object3D.DEFAULT_UP`, which is a
   * static shared by every `Object3D` including the gizmo/helpers) on the next
   * `setModel()` — see `applyDefaults()`. */
  private upAxis: UpAxis = "y";
  /** The last `groupId` passed to `highlightGroup` (or `null`) — remembered so
   * `setOpacity` can re-apply the same spotlight state on top of a new opacity
   * baseline, since both features write `material.opacity` and must compose
   * rather than clobber each other (see `setOpacity`'s doc comment). */
  private highlightedGroupId: string | null = null;
  /** Multi-id form of the spotlight above (an assembly row's descendant
   * leaves). `highlightGroup` stays as the single-id wrapper; both write here
   * so `setOpacity`/`setGuideIds`/`applyDisplayMode` re-apply via
   * `highlightGroups` and never lose a group selection. */
  private highlightedGroupIds: Set<string> | null = null;
  /** The Appearance panel's global opacity (0–1, default fully opaque) —
   * session-only, re-applied to every fresh material on `setModel()` (a model
   * rebuild after an edit creates brand-new materials with no baseline). */
  private modelOpacity = 1;
  /** The live clipping plane (or `null` when clipping is off) — session-only,
   * display-only, re-applied to `model`/`meshOverlay` materials whenever
   * either is (re)built, since fresh materials carry no clipping state. */
  private activeClippingPlanes: THREE.Plane[] = [];
  /** The solid stencil-buffer cap over `activeClippingPlanes[0]`'s cross-section */
  private clipCap: THREE.Group | null = null;
  private extraClipCaps: THREE.Group[] = [];
  /** The single mutable `Plane` instance every clip-cap material's
   * `clippingPlanes` array references. An offset-slider drag or axis switch
   * mutates this IN PLACE (`updateClipCapPlane`) instead of rebuilding the
   * cap's meshes/materials from scratch on every `input` event, which would
   * needlessly alloc+dispose dozens of THREE objects per drag tick — only a
   * genuine STRUCTURAL change (which meshes are being capped) rebuilds for
   * real. */
  private clipCapPlane: THREE.Plane | null = null;
  /** The model+overlay bounding box `rebuildClipCap` computed the cap's
   * center/size from — cached so `updateClipCapPlane` can reuse it on every
   * cheap plane move instead of re-walking the model's geometry per tick. */
  private clipCapBox: THREE.Box3 | null = null;
  /** Coalesces structural clip-cap rebuilds across a batch of visibility
   * mutations (`applyVisibilityState` fires `applyPartVisibility` +
   * `setGroupsVisible` back-to-back). Set while a microtask rebuild is
   * queued; further `requestClipCapRebuild()` calls until it runs are no-ops. */
  private clipCapRebuildQueued = false;
  /** Invalidates a queued `requestClipCapRebuild` when a direct `rebuildClipCap`
   * (fresh geometry, clip toggle) supersedes it — e.g. `setModel` clearing
   * overlays queues a rebuild, then rebuilds immediately for the new model;
   * the stale queued callback must skip instead of rebuilding twice. */
  private clipCapRebuildGen = 0;
  /** The Appearance panel's display mode — session-only, re-applied to every
   * fresh material on `setModel()`, same "materials carry no baseline state
   * on rebuild" rule as opacity/clipping. See `setDisplayMode()`. */
  private displayMode: DisplayMode = "shaded";
  /**
   * `false` until the very first `setModel()` call for this document session
   * (a fresh webview page is created per open document tab, so this is a
   * reliable "has anything ever been displayed yet" signal). Distinguishes
   * the document's genuine first load from every subsequent `setModel()`
   * call, which also fires on every edit-driven re-tessellation (`case
   * "geometry":`) or mesh rebuild (`rebuildMeshModel`) in `main.ts` — camera
   * position used to unconditionally reset on EVERY one of those too, a
   * bigger, more-repeated friction than the roadmap item's literal "resets
   * on reopen" framing (roadmap "View-state persistence", closed). See its
   * use in `setModel()` below.
   */
  private hasModelEverLoaded = false;
  /** Hidden-lines-visible mode's dimmed, depth-test-disabled copies of every
   * edge line — a scene sibling of `model` (never a child, same pattern as
   * `meshOverlay`/`measurementOverlay`), built on demand and torn down the
   * moment the mode changes or the model reloads. See `setDisplayMode()`. */
  private hiddenLineGhosts: THREE.Group | null = null;
  /** Geometry display mode's structure overlay (edge lines + per-solid bounding
   * shells); a scene sibling of `model` like `hiddenLineGhosts`, so unpickable. */
  private geometryOverlay: THREE.Group | null = null;
  /** The Markup annotation overlay's `<canvas>` (owned/drawn-to by
   * `main.ts`'s `setupMarkupControls()` — `Viewer` only needs a reference to
   * composite it into a screenshot; see `captureScreenshotBase64()`). `null`
   * until `setMarkupCanvas()` is called once at webview setup. */
  private markupCanvas: HTMLCanvasElement | null = null;
  private entityLabelsCanvas: HTMLCanvasElement | null = null;
  private refinementRegionGroup: THREE.Group | null = null;
  /** Sketch click-to-place / drag pointer mode handler + capture state. */
  private sketchPointerHandler: SketchInteractionHandler | null = null;
  private sketchPointerActive = false;
  /** Local drag/click-to-place preview overlay (scene sibling of model). */
  private sketchPreviewGroup: THREE.Group | null = null;
  private sketchPreviewSegments = 0;
  private sketchPreviewPoints = 0;
  /** Reference-image tracing underlay on a sketch plane (display-only). */
  private referenceUnderlayGroup: THREE.Group | null = null;
  private referenceUnderlayTexture: THREE.Texture | null = null;
  /** Last built underlay parameters, for the lightweight test/inspection API. */
  private referenceUnderlayInfo: { width: number; height: number; opacity: number; offsetU: number; offsetV: number } | null = null;

  constructor(private readonly container: HTMLElement) {
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.scene.background = new THREE.Color(paletteColor("background"));

    // `stencil: true` is required for the clip-cap technique (`clipCap.ts`) —
    // this three.js version's WebGLRenderer defaults it to `false`, unlike
    // older versions; without it the stencil-marking passes are silent
    // no-ops and clipping falls back to looking uncapped/hollow.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(width, height);
    container.appendChild(this.renderer.domElement);
    // WebGL context loss (roadmap 5.7): `preventDefault()` on the lost event
    // is what allows the browser to restore the context at all. On restore,
    // three.js re-uploads its GPU resources on the next render; we rebuild
    // the stencil clip cap (its marking meshes reference the old context's
    // state) and request a frame, since the render-on-demand loop would
    // otherwise sit blank until the next interaction.
    this.renderer.domElement.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.onContextLost?.();
    });
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.rebuildClipCap();
      this.requestRender();
    });

    this.paneRects = computePaneRects(this.layout, width, height);
    this.panes = [this.makePane(this.paneRects[0])];

    // Rotate mode operates in world space to match the `rotate` edit op's own
    // `axisPoint`/`axisDir` fields, which are world coordinates, not local to
    // whichever proxy object the gizmo happens to be attached to.
    this.transformControls = new TransformControls(this.panes[0].active, this.renderer.domElement);
    this.transformControls.setSpace("world");
    // The helper starts invisible (TransformControlsRoot's own default) and
    // attach()/detach() toggle it automatically — nothing to do here.
    this.scene.add(this.transformControls.getHelper());
    // `"dragging-changed"` isn't a literal string anywhere in this three.js
    // version's source — verified against the installed source (not assumed
    // from memory/docs) that it's still real: `dragging` is registered via
    // this class's generic `defineProperty(propName, default)` helper, whose
    // setter unconditionally dispatches `{type: propName + '-changed', value}`
    // on every value change, so assigning `this.dragging = true/false`
    // internally (on pointerdown/pointerup) does genuinely fire this event
    // with a real boolean `.value` payload — the standard three.js integration
    // pattern documented for TransformControls still applies unchanged here.
    this.transformControls.addEventListener("dragging-changed", (event) => {
      const dragging = event.value as boolean;
      // Standard three.js integration: suspend orbit while the gizmo is
      // being dragged so the two controls don't fight over the same drag.
      // With split view there are N controls — suspend ALL of them (a gizmo
      // drag is focused-pane interaction; any other pane's orbit would fight
      // over the same pointer). Restored per-pane by the next gate event.
      for (const pane of this.panes) pane.controls.enabled = !dragging;
      this.onGizmoDraggingChanged?.(dragging);
    });
    this.transformControls.addEventListener("objectChange", () => this.onGizmoChange?.());
    this.scene.add(this.gizmoProxy);
    this.syncTransformControlsToFocus();

    // Held as fields (they used to be added to the scene with no reference
    // kept) so `applyTheme()` can re-tint them — reachability, not the colour
    // values, was the real blocker for theming these.
    this.hemiLight = new THREE.HemisphereLight(paletteColor("lightSky"), paletteColor("lightGround"), 1.0);
    this.scene.add(this.hemiLight);
    this.keyLight = new THREE.DirectionalLight(paletteColor("lightKey"), 1.5);
    this.keyLight.position.set(1, 1, 1);
    this.scene.add(this.keyLight);

    this.grid = this.makeGrid();
    this.scene.add(this.grid);
    const axisResult = this.makeAxes();
    this.axes = axisResult.group;
    this.axisLines = axisResult.lines;
    this.scene.add(this.axes);
    const originPlanes = this.makeOriginPlanes();
    this.originPlanesGroup = originPlanes.group;
    this.originPlaneMeshes = originPlanes.planes;
    this.scene.add(this.originPlanesGroup);
    this.constructionPlanesGroup = new THREE.Group();
    this.scene.add(this.constructionPlanesGroup);
    this.roleGlyphsGroup = new THREE.Group();
    this.scene.add(this.roleGlyphsGroup);

    // Capture phase, registered BEFORE the cube's own capture listener so the
    // pane gate (focus + per-pane OrbitControls enable) has run before either
    // the cube hit-test or OrbitControls' bubble handlers see the event.
    this.renderer.domElement.addEventListener("pointerdown", this.onGatePointerDown, true);
    this.renderer.domElement.addEventListener("wheel", this.onGateWheel, { capture: true, passive: true });
    // Touchpad preset: a plain wheel pans. Non-passive + capture + registered before OrbitControls' own listener.
    this.renderer.domElement.addEventListener("wheel", this.onTouchpadWheel, { capture: true, passive: false });
    // Capture-phase so a face click is handled before OrbitControls starts a drag.
    this.renderer.domElement.addEventListener("pointerdown", this.onGizmoPointerDown, true);
    this.renderer.domElement.addEventListener("wheel", this.onCancelViewAnimation, { passive: true, capture: true });
    // Parameter-handle drag (5.5): also capture-phase, after the pane gate so
    // the pane under the pointer is focused, before OrbitControls.
    this.renderer.domElement.addEventListener("pointerdown", this.onHandlePointerDown, true);
    this.renderer.domElement.addEventListener("pointermove", this.onHandlePointerMove);
    this.renderer.domElement.addEventListener("pointerup", this.onHandlePointerUp);
    this.renderer.domElement.addEventListener("pointercancel", this.onHandlePointerUp);
    // Sketch interaction (click-to-place / vertex drag): capture-phase so it
    // owns the pointer before OrbitControls and entity picking while active.
    this.renderer.domElement.addEventListener("pointerdown", this.onSketchPointerDown, true);
    this.renderer.domElement.addEventListener("pointermove", this.onSketchPointerMove, true);
    this.renderer.domElement.addEventListener("pointerup", this.onSketchPointerUp, true);
    this.renderer.domElement.addEventListener("pointercancel", this.onSketchPointerUp, true);
    // Entity picking: select on a click (down+up without a drag) so orbit still works.
    this.renderer.domElement.addEventListener("pointerdown", this.onSelectPointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.onSelectPointerUp);
    window.addEventListener("resize", this.onResize);

    this.renderScheduler = createRenderScheduler(
      () => this.tick(),
      (cb) => requestAnimationFrame(cb) as unknown as number,
      (h) => cancelAnimationFrame(h as unknown as number)
    );
    // Any OrbitControls movement (drag or damping settle) re-renders.
    // `onViewChanged` covers orbit/pan/dolly/fit/reset/frame/orthographic
    // toggles — all end in controls.update() → "change". TransformControls
    // has its own "change" event not routed through OrbitControls.
    this.onViewChanged(() => this.requestRender());
    this.transformControls.addEventListener("change", () => this.requestRender());

    // Initial paint for the empty scene (grid/axes).
    this.requestRender();
  }

  /** Marks dirty and schedules a frame if none is queued. */
  requestRender(): void {
    this.renderDirty = true;
    this.renderScheduler.request();
  }

  /** Runs one scheduled frame; returns true to keep looping (damping). */
  private tick(): boolean {
    let moving = false;
    for (const pane of this.panes) {
      if (pane.controls.update()) moving = true;
    }
    const shouldDraw = moving || this.renderDirty;
    if (shouldDraw) {
      this.renderDirty = false;
      this.renderFrame();
    }
    return moving;
  }

  // ── Split-view pane management (roadmap "Split view", Phase 1) ──────────

  /** The focused pane — the target of every no-argument camera API below. */
  private get pane(): PaneState {
    return this.panes[this.focusedPane];
  }
  /** The focused pane's current camera (persp or ortho, per its own toggle
   * state) — the same role the old single `activeCamera` field played. */
  private get activeCamera(): ViewerCamera {
    return this.pane.active;
  }
  /** The focused pane's OrbitControls. Note the per-event pane gate
   * ({@link onGatePointerDown}) is what makes N of these coexist: only the
   * hovered pane's instance is enabled when a drag/wheel starts. */
  private get controls(): OrbitControls {
    return this.pane.controls;
  }

  /** Builds a fresh pane sized for `rect` — its own camera pair (positioned
   * at the same (5,5,5) seed the original single camera used) and its own
   * OrbitControls. Aspect/frustum come from the rect, not the container. */
  private makePane(rect: PaneRect): PaneState {
    const aspect = rect.width / rect.height;
    const persp = new THREE.PerspectiveCamera(45, aspect, 0.01, 1e6);
    persp.position.set(5, 5, 5);
    const orthoHalfHeight = 5;
    const ortho = new THREE.OrthographicCamera(
      -orthoHalfHeight * aspect,
      orthoHalfHeight * aspect,
      orthoHalfHeight,
      -orthoHalfHeight,
      0.01,
      1e6
    );
    ortho.position.set(5, 5, 5);
    const controls = new OrbitControls(persp, this.renderer.domElement);
    // Damping is the only camera motion; honour prefers-reduced-motion (roadmap
    // "Reduced motion and keyboard paths") so a drag stops where the pointer stops.
    controls.enableDamping = !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    // Panes created after `onViewChanged` was first called must subscribe the
    // already-registered callbacks too, or their camera movements would never
    // autosave — see `onViewChanged`'s doc comment.
    for (const cb of this.viewChangeCallbacks) controls.addEventListener("change", cb);
    const pane: PaneState = { persp, ortho, active: persp, controls, orthoHalfHeight };
    this.applyNavigationPreset(pane);
    this.applySpeedCompensation(pane, rect);
    return pane;
  }

  /**
   * Recomputes one pane's projection frusta from its rect's aspect ratio —
   * the per-pane generalization of what `onResize` did for the single pair.
   * Ortho `left/right` derive from the pane's own `orthoHalfHeight × aspect`,
   * so each pane's frustum is independent (a tall pane and a wide pane show
   * the same vertical extent at the same zoom, as a quad view should).
   */
  private applyPaneAspect(index: number): void {
    const pane = this.panes[index];
    const rect = this.paneRects[index];
    const aspect = rect.width / rect.height;
    pane.persp.aspect = aspect;
    pane.persp.updateProjectionMatrix();
    pane.ortho.left = -pane.orthoHalfHeight * aspect;
    pane.ortho.right = pane.orthoHalfHeight * aspect;
    pane.ortho.top = pane.orthoHalfHeight;
    pane.ortho.bottom = -pane.orthoHalfHeight;
    pane.ortho.updateProjectionMatrix();
  }

  /**
   * Compensates OrbitControls' full-canvas sensitivity denominator for a
   * sub-viewport pane. OrbitControls divides drag deltas by the ELEMENT's
   * `clientHeight`/`clientWidth` (verified against the installed
   * `OrbitControls.js` — it has no viewport support, unlike TransformControls),
   * so a quadrant's drag would rotate/pan ~2× slower than the visual arc
   * suggests. `rotateSpeed`/`panSpeed` multiply the same terms, so setting
   * both to `canvasHeight / paneHeight` cancels the denominator exactly.
   * Exact for the uniform layouts Phase 1 ships (`1×1` → 1, `2×2` → 2) and for
   * rotation + perspective pan in the 1×2 variants (both divide by
   * `clientHeight`, which equals the pane height in `1×2` and needs
   * `canvasHeight/paneHeight` in `2×1`). Stops being exact for **orthographic
   * pan** in non-square pane layouts: ortho's horizontal pan divides by
   * `clientWidth` while the factor here only corrects for height. Concretely
   * `1×2` (half-width, full-height) leaves ortho horizontal pan ~2× slow;
   * `2×1` (full-width, half-height) leaves it ~2× fast. One `panSpeed` scalar
   * cannot express per-axis factors, so this height-based factor is kept as the
   * best single compromise — rotation (the primary interaction) and perspective
   * pan stay exact.
   */
  private applySpeedCompensation(pane: PaneState, rect: PaneRect): void {
    const canvasHeight = this.renderer.domElement.clientHeight || rect.height;
    const factor = rect.height >= canvasHeight ? 1 : canvasHeight / rect.height;
    pane.controls.rotateSpeed = factor;
    pane.controls.panSpeed = factor;
  }

  /** Points `TransformControls` at the focused pane: its `.camera` is a
   * reassignable accessor (verified against the installed three.js source),
   * and its `viewport` property — a `Vector4` in CSS pixels, bottom-left
   * origin — is natively honored by its internal `getPointer()` NDC math
   * (verified against the installed source), which is what makes gizmo
   * interaction correct inside a scissored sub-viewport with zero hacks. */
  private syncTransformControlsToFocus(): void {
    this.transformControls.camera = this.pane.active;
    const vp = glViewportForPane(this.paneRects[this.focusedPane], this.renderer.domElement.clientHeight);
    this.transformControls.viewport = new THREE.Vector4(vp.x, vp.y, vp.width, vp.height);
  }

  /** Moves focus to `index` — retargets the transform gizmo and notifies the
   * wiring layer (which re-syncs UI that reflects focused-pane state, e.g.
   * the Persp/Ortho button label). No-op when already focused. */
  setFocusedPane(index: number): void {
    if (index === this.focusedPane || index < 0 || index >= this.panes.length) return;
    this.focusedPane = index;
    this.syncTransformControlsToFocus();
    this.onFocusChangedCallback?.(index);
    this.requestRender();
  }

  private onFocusChangedCallback: ((index: number) => void) | null = null;
  /** Registers a callback fired when the focused pane changes (a click in a
   * different pane). `main.ts` uses it to keep the Ortho button's label
   * truthful — projection is per-pane, so a new focus may need the other
   * label even though the user clicked no projection control. */
  onFocusChanged(callback: (index: number) => void): void {
    this.onFocusChangedCallback = callback;
  }

  /** The active layout id. */
  getPaneLayout(): PaneLayoutId {
    return this.layout;
  }

  /**
   * Switches between layouts (Phase 1: `"1x1"` ⇄ `"2x2"`; Phase 2 adds
   * `"1x2"` (two side-by-side columns) and `"2x1"` (two stacked rows)). The
   * FOCUSED pane's `PaneState` survives unchanged in both directions —
   * collapsing keeps exactly what the user was looking at; expanding seeds
   * every new pane with a copy of the focused view (all panes start
   * identical, then orbit independently).
   */
  setPaneLayout(layout: PaneLayoutId): void {
    if (layout === this.layout) return;
    const el = this.renderer.domElement;
    this.layout = layout;
    this.paneRects = computePaneRects(layout, el.clientWidth, el.clientHeight);
    const keep = this.panes[this.focusedPane];
    for (const pane of this.panes) if (pane !== keep) pane.controls.dispose();
    this.panes = [keep];
    this.focusedPane = 0;
    for (let i = 1; i < paneCount(layout); i++) {
      const pane = this.makePane(this.paneRects[i]);
      this.inheritCameraState(pane, keep);
      this.panes.push(pane);
    }
    for (let i = 0; i < this.panes.length; i++) this.applyPaneAspect(i);
    this.syncTransformControlsToFocus();
    this.requestRender();
  }

  /** Copies `src`'s full camera state (both projections, up vectors, near/far,
   * ortho zoom/frustum height, orbit target) into `dst`, then orients dst's
   * controls. Used when a layout change creates panes — every new pane starts
   * as an exact copy of the focused view. */
  private inheritCameraState(dst: PaneState, src: PaneState): void {
    for (const [d, s] of [
      [dst.persp, src.persp],
      [dst.ortho, src.ortho],
    ] as const) {
      d.position.copy(s.position);
      d.up.copy(s.up);
      d.near = s.near;
      d.far = s.far;
    }
    dst.orthoHalfHeight = src.orthoHalfHeight;
    dst.ortho.zoom = src.ortho.zoom;
    dst.active = src.active === src.ortho ? dst.ortho : dst.persp;
    dst.controls.target.copy(src.controls.target);
    dst.controls.update();
  }

  /** Per-pane camera states — one entry per pane of the current layout, row-major. */
  getPaneViewStates(): PaneViewState[] {
    return this.panes.map((pane) => ({
      viewDirection: cam.viewDirection(pane.active, pane.controls.target).toArray() as [number, number, number],
      cameraUp: pane.active.up.clone().toArray() as [number, number, number],
      orthographic: pane.active instanceof THREE.OrthographicCamera,
    }));
  }

  /**
   * Applies `state`'s camera direction/up/ortho to pane `index` — the per-pane
   * primitive `main.ts`'s split-view restore (`applyViewState`) uses. On a
   * missing model this still records the desired direction/up/ortho (via
   * `setPaneOrthographic` + up copy), and `framePane` no-ops on the empty box;
   * the pane's stored state is then correct once a model later loads and
   * `fitAllPanes`/`framePane` is called with the same direction. Both camera
   * objects' `up` vectors are written so a later `setOrthographic` toggle
   * doesn't reveal a stale up on the inactive camera (the trap
   * `setOrthographic`'s own doc records).
   */
  applyPaneCameraState(index: number, state: PaneViewState): void {
    if (index < 0 || index >= this.panes.length) return;
    const pane = this.panes[index];
    const up = new THREE.Vector3(...state.cameraUp);
    // Keep both cameras' up vectors in sync — the inactive one will be swapped to later.
    pane.persp.up.copy(up);
    pane.ortho.up.copy(up);
    if (state.orthographic !== (pane.active instanceof THREE.OrthographicCamera)) {
      this.setPaneOrthographic(index, state.orthographic);
    }
    // `framePane` derives distance/frustum from the model's bbox, so the
    // persisted direction alone is sufficient — position/target are recomputed.
    if (this.model) {
      this.framePane(index, new THREE.Vector3(...state.viewDirection));
    } else {
      // No model yet: ensure the pane's active camera's up matches, even though
      // framing will happen later once `setModel` provides a box.
      pane.active.up.copy(up);
    }
    // Keep the gizmo pointed at the focused pane's camera; cheap to call even
    // when the changed pane isn't focused.
    if (index === this.focusedPane) this.syncTransformControlsToFocus();
    this.requestRender();
  }

  /** Per-pane projection toggle — the indexed form of {@link setOrthographic}. */
  private setPaneOrthographic(index: number, enabled: boolean): void {
    const pane = this.panes[index];
    const next: ViewerCamera = enabled ? pane.ortho : pane.persp;
    if (next === pane.active) return;
    const prev = pane.active;
    next.position.copy(prev.position);
    next.near = prev.near;
    next.far = prev.far;
    next.up.copy(prev.up);
    const dir = cam.viewDirection(prev, pane.controls.target);
    pane.active = next;
    pane.controls.object = next;
    if (index === this.focusedPane) this.syncTransformControlsToFocus();
    if (this.model) this.framePane(index, dir);
  }

  /** The currently displayed model, or `null` if none has been loaded yet. */
  getModel(): THREE.Object3D | null {
    return this.model;
  }

  /**
   * The current model's world-space bounding-box dimensions and diagonal, or
   * `null` if no model is loaded. Recomputed on demand (same `Box3` math
   * `frame()` uses) so it automatically tracks edit-driven model rebuilds.
   * Feeds the FE Mesh panel's bbox-derived default size and element-count
   * estimate — display-only, never mutates geometry.
   */
  getModelExtents(): { min: [number, number, number]; max: [number, number, number]; size: [number, number, number]; diagonal: number } | null {
    if (!this.model) return null;
    const box = new THREE.Box3().setFromObject(this.model);
    if (box.isEmpty()) return null;
    const size = box.getSize(new THREE.Vector3());
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      size: [size.x, size.y, size.z],
      diagonal: size.length(),
    };
  }

  /**
   * Replaces the current model with `object`, recenters and fits the camera to
   * it. `opts.autoFit` controls the edit-driven auto-reframe containment gate:
   * when `false` (a genuine file load / file swap) the model is always
   * re-framed; when `true` or omitted (an edit-driven rebuild) the reframe is
   * skipped when the new bounds already fit inside the last padded fit sphere,
   * so a series of small edits stops twitching the camera on every rebuild
   * (roadmap "Render on demand"). Explicit Fit/Reset paths bypass this entirely
   * and frame unconditionally.
   */
  setModel(object: THREE.Object3D, opts?: { autoFit?: boolean }): void {
    // A previously-generated FE mesh overlay was computed from the OLD geometry;
    // it's now stale and must not linger looking valid over the new model. Any
    // in-progress/completed measurement is equally stale (its points refer to
    // the old geometry) and must not linger either.
    this.setMeshOverlay(null);
    this.setWorstElementsOverlay(null);
    this.setConstraintLinksOverlay(null);
    this.setColorFieldOverlay(null);
    this.setCrinkleOverlay(null);
    this.setOpPreview(null); // a preview computed from the OLD geometry must not linger over the new model
    this.setSketchPreview([], []); // stale local sketch preview must not linger either
    this.clearMeasurementOverlay();
    this.clearCentreOfMassMarker(); // its point refers to the OLD geometry
    this.clearModel();
    this.model = object;
    // Z-up source data displayed in this Three.js (Y-up) scene: rotate the model
    // ROOT, not THREE.Object3D.DEFAULT_UP (a static shared by every Object3D,
    // including the gizmo/helpers) — resetView()'s isometric direction is
    // defined in the camera's fixed Y-up world frame and stays meaningful either way.
    object.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    this.applyDisplayMode();
    this.scene.add(object);
    this.applyEdgeVisibility(); // fresh edge lines start visible; keep Edges / hide-smooth / hide-detail toggles across rebuilds
    this.applyClippingPlane(); // fresh model materials carry no clipping state yet
    this.rebuildClipCap(); // fresh geometry — a no-op if clipping is currently off
    if (this.hasModelEverLoaded) {
      const force = opts?.autoFit === false;
      if (!force && this.shouldSkipAutoReframe()) {
        // New bounds fit inside the last framing — keep the current camera and
        // just ensure the new geometry gets painted.
        this.requestRender();
      } else {
        this.fitAllPanes(); // an edit-driven rebuild: preserve every pane's own view direction
      }
    } else {
      this.hasModelEverLoaded = true;
      // Genuine first load: the caller (`main.ts`'s `applyInitialViewIfNeeded`)
      // applies either the persisted view state or the default isometric,
      // once the "viewState" sidecar message has arrived — no
      // resetView()/fitView() call here, so a persisted direction is never
      // framed-then-immediately-reframed.
      this.requestRender();
    }
  }

  private shouldSkipAutoReframe(): boolean {
    if (!this.lastFitSphere || !this.model) return false;
    const box = new THREE.Box3().setFromObject(this.model);
    if (box.isEmpty()) return false;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const rawRadius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
    return shouldSkipAutoReframe(this.lastFitSphere, [center.x, center.y, center.z], rawRadius);
  }

  /**
   * Applies the `cadPreview.*` cross-document settings: background color and
   * grid/axes visibility take effect immediately (scene-level, independent of
   * whether a model is loaded yet); up-axis is stored and applied at the next
   * `setModel()` call (rotating a not-yet-loaded model root is meaningless).
   * Only ever *initial* state — the toolbar Grid toggle remains a per-session
   * runtime override on top of this, never persisted.
   */
  applyDefaults(d: { background: string; showGridAndAxes: boolean; upAxis: UpAxis; navigationPreset?: NavigationPreset }): void {
    this.navigationPreset = d.navigationPreset ?? "default";
    for (const pane of this.panes) this.applyNavigationPreset(pane);
    this.scene.background = new THREE.Color(d.background);
    this.grid.visible = d.showGridAndAxes;
    this.axisLines.x.visible = d.showGridAndAxes;
    this.axisLines.y.visible = d.showGridAndAxes;
    this.axisLines.z.visible = d.showGridAndAxes;
    this.upAxis = d.upAxis;
    this.constructionPlanesGroup.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    this.roleGlyphsGroup.rotation.x = this.constructionPlanesGroup.rotation.x;
    if (this.refinementRegionGroup) {
      this.refinementRegionGroup.rotation.x = this.constructionPlanesGroup.rotation.x;
    }
    if (this.sketchPreviewGroup) this.sketchPreviewGroup.rotation.x = this.constructionPlanesGroup.rotation.x;
    if (this.referenceUnderlayGroup) this.referenceUnderlayGroup.rotation.x = this.constructionPlanesGroup.rotation.x;
    this.requestRender();
  }

  private navigationPreset: NavigationPreset = "default";

  /** Maps the active preset's buttons onto one pane's `OrbitControls` (-1 = no action). */
  private applyNavigationPreset(pane: PaneState): void {
    const m = NAVIGATION_PRESETS[this.navigationPreset];
    const act = (a: MouseAction): number => (a === "rotate" ? THREE.MOUSE.ROTATE : a === "dolly" ? THREE.MOUSE.DOLLY : a === "pan" ? THREE.MOUSE.PAN : -1);
    (pane.controls as unknown as { mouseButtons: Record<string, number> }).mouseButtons = {
      LEFT: act(m.left),
      MIDDLE: act(m.middle),
      RIGHT: act(m.right),
    };
  }

  private clearModel(): void {
    if (!this.model) return;
    this.clearHiddenLineGhosts(); // references the model's edge geometries, about to be disposed
    this.clearGeometryOverlay();
    this.clearClipCap(); // ditto — its stencil markers reference the model's face geometries
    this.scene.remove(this.model);
    this.model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
      // Display-mode's Flat/Shaded material pair — dispose whichever one ISN'T
      // the currently-active `mat` already disposed above, so a mode never
      // used this session (or used and left behind) doesn't leak.
      const std = mesh.userData.standardMaterial as THREE.Material | undefined;
      const flat = mesh.userData.flatMaterial as THREE.Material | undefined;
      if (std && std !== mat) std.dispose();
      if (flat && flat !== mat) flat.dispose();
      const zebra = mesh.userData.zebraMaterial as THREE.Material | undefined;
      if (zebra && zebra !== mat) zebra.dispose();
    });
    this.model = null;
  }

  /**
   * Replaces the generated FE-mesh overlay. Disposes the previous overlay's
   * geometries/materials and removes it from the scene (a sibling of `model`,
   * never one of its children), so toggling meshing off leaves the original
   * geometry completely untouched. Pass `null` to just clear the overlay.
   */
  setMeshOverlay(obj: THREE.Object3D | null): void {
    if (!this.meshOverlay && !obj) return;
    this.clearClipCap(); // its stencil markers may reference the old overlay's geometry, about to be disposed
    if (this.meshOverlay) {
      this.scene.remove(this.meshOverlay);
      this.meshOverlay.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      this.meshOverlay = null;
    }
    if (obj) {
      this.meshOverlay = obj;
      this.scene.add(obj);
      this.applyClippingPlane(); // fresh overlay materials carry no clipping state yet
    }
    // Shaded faces and the FE-mesh overlay are both opaque solids at the same
    // location — showing both makes neither legible (see the screenshot in the
    // originating bug report). Hide the model's faces while an overlay is shown,
    // keeping edges/points visible as a feature-line reference; restore them the
    // moment the overlay is cleared. Display-only (Object3D.visible), never
    // touches geometry.
    this.refreshModelFacesVisibility();
    this.requestRender();
  }

  /**
   * Shows/hides the *current* overlay in place (`Object3D.visible`), without
   * disposing it — unlike `setMeshOverlay(null)`, which tears the overlay down
   * entirely. This is what the toolbar's FE Mesh toggle uses: switching it off
   * then back on redisplays the same generated mesh instantly, with no need to
   * re-run Generate. A no-op if nothing has been generated yet (`meshOverlay`
   * is `null`) — the model's faces are left exactly as they were in that case.
   */
  /** The current FE-mesh overlay object (identity token for data tied to it). */
  getMeshOverlay(): THREE.Object3D | null {
    return this.meshOverlay;
  }

  setMeshOverlayVisible(visible: boolean): void {
    if (!this.meshOverlay) return;
    this.meshOverlay.visible = visible;
    this.refreshModelFacesVisibility();
    this.requestRender();
  }

  /**
   * Replaces the "colour by scalar field" overlay (roadmap item, closed) —
   * disposes the previous one's geometry/material and removes it from the
   * scene, same dispose/replace pattern as `setMeshOverlay`. Pass `null` to
   * just clear it (e.g. picking "None" in the field selector, or a fresh
   * model load). Composes with `setMeshOverlay`/`setMeshOverlayVisible` via
   * `refreshModelFacesVisibility()` rather than unconditionally hiding/
   * showing the model's faces itself — either overlay being shown hides the
   * model's own faces, and both must independently clear before they
   * reappear (see that method's doc comment).
   */
  setColorFieldOverlay(obj: THREE.Object3D | null): void {
    if (!this.colorFieldOverlay && !obj) return;
    if (this.colorFieldOverlay) {
      this.scene.remove(this.colorFieldOverlay);
      this.colorFieldOverlay.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      this.colorFieldOverlay = null;
    }
    if (obj) {
      this.colorFieldOverlay = obj;
      this.scene.add(obj);
      this.applyClippingPlane();
    }
    this.refreshModelFacesVisibility();
    this.requestRender();
  }

  /**
   * Returns a flat non-indexed world-space triangle soup of all visible
   * meshes in `this.model` (or `null` when no model is loaded). Used by
   * `render_snapshot` heatmap overlays and interactive analysis toggles.
   */
  getModelTrianglePositions(): Float32Array | null {
    if (!this.model) return null;
    this.model.updateWorldMatrix(true, true);
    const out: number[] = [];
    const v = new THREE.Vector3();
    this.model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
      const pos = obj.geometry?.getAttribute("position");
      if (!pos) return;
      const idx = obj.geometry.getIndex();
      const mat = obj.matrixWorld;
      const pushVert = (i: number) => {
        v.fromBufferAttribute(pos, i).applyMatrix4(mat);
        out.push(v.x, v.y, v.z);
      };
      if (idx) {
        const count = idx.count - (idx.count % 3);
        for (let i = 0; i < count; i++) pushVert(idx.getX(i));
      } else {
        const count = pos.count - (pos.count % 3);
        for (let i = 0; i < count; i++) pushVert(i);
      }
    });
    return out.length >= 9 ? new Float32Array(out) : null;
  }

  /**
   * Replaces the worst-quality-elements highlight overlay — disposes the
   * previous one's geometry/material and removes it from the scene (a
   * sibling of `model`/`meshOverlay`, never a child), same dispose/replace
   * pattern as `setMeshOverlay`. Deliberately independent of `meshOverlay`'s
   * own lifecycle otherwise (not auto-cleared by `setMeshOverlay(null)`) —
   * every call site that clears/replaces the FE-mesh overlay (a fresh
   * Generate, the panel's Clear button) is expected to also call this
   * explicitly with the matching new/absent highlight, the same way
   * `main.ts` already keeps `meshingEnabled`'s toggle state in sync
   * alongside `setMeshOverlay` rather than `Viewer` inferring it internally.
   */
  setWorstElementsOverlay(obj: THREE.Object3D | null): void {
    if (this.worstElementsOverlay) {
      this.scene.remove(this.worstElementsOverlay);
      this.worstElementsOverlay.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      this.worstElementsOverlay = null;
    }
    if (obj) {
      this.worstElementsOverlay = obj;
      this.scene.add(obj);
      this.applyClippingPlane(); // fresh overlay material carries no clipping state yet
      this.requestRender();
    }
  }

  /**
   * Replaces/clears the hanging-node constraint links. `followModel` is for links
   * in the SOURCE file's coordinates (an opened `.mdpa`), which must follow the
   * model's up-axis rotation exactly as the Geometry overlay does; links built
   * from a generated mesh share the FE-mesh overlay's positions and do not.
   * Created hidden-or-not by the caller via `setConstraintLinksVisible`.
   */
  setConstraintLinksOverlay(obj: THREE.Object3D | null, opts?: { followModel?: boolean }): void {
    if (!this.constraintLinksOverlay && !obj) return;
    if (this.constraintLinksOverlay) {
      this.scene.remove(this.constraintLinksOverlay);
      this.constraintLinksOverlay.traverse((o) => {
        const line = o as THREE.LineSegments;
        line.geometry?.dispose();
        const mat = line.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
      this.constraintLinksOverlay = null;
    }
    if (obj) {
      if (opts?.followModel && this.model) {
        obj.position.copy(this.model.position);
        obj.rotation.copy(this.model.rotation);
        obj.scale.copy(this.model.scale);
      }
      this.constraintLinksOverlay = obj;
      this.scene.add(obj);
      this.applyClippingPlane();
    }
    this.requestRender();
  }

  /**
   * Marks where a mesh has defects (the Repair panel's rows): `positions` are
   * xyz triples in the SOURCE file's coordinates, drawn as screen-sized dots on
   * top of the model and following its up-axis rotation like the Geometry
   * overlay. Pass `null` to clear. Same dispose/replace discipline as the other
   * overlays; markers ignore the clipping plane on purpose (a defect behind the
   * cut should still show).
   */
  setDefectMarkers(positions: ArrayLike<number> | null, color = 0xff5555): void {
    if (this.defectMarkers) {
      this.scene.remove(this.defectMarkers);
      this.defectMarkers.geometry.dispose();
      (this.defectMarkers.material as THREE.Material).dispose();
      this.defectMarkers = null;
    }
    if (positions && positions.length >= 3) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(Array.from(positions), 3));
      const material = new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false, transparent: true });
      const pts = new THREE.Points(geometry, material);
      pts.renderOrder = 999;
      if (this.model) {
        pts.position.copy(this.model.position);
        pts.rotation.copy(this.model.rotation);
        pts.scale.copy(this.model.scale);
      }
      this.defectMarkers = pts;
      this.scene.add(pts);
    }
    this.requestRender();
  }

  /** Shows/hides the current constraint links in place (the panel's toggle). */
  setConstraintLinksVisible(visible: boolean): void {
    if (!this.constraintLinksOverlay) return;
    this.constraintLinksOverlay.visible = visible;
    this.requestRender();
  }

  /** Test/diagnostic accessor: how many link segments are drawn, and whether they are visible. */
  getConstraintLinksInfo(): { segments: number; visible: boolean } | null {
    if (!this.constraintLinksOverlay) return null;
    let segments = 0;
    this.constraintLinksOverlay.traverse((o) => {
      const idx = (o as THREE.LineSegments).geometry?.index;
      if (idx) segments += idx.count / 2;
    });
    return { segments, visible: this.constraintLinksOverlay.visible };
  }

  /** Shows/hides the *current* highlight overlay in place, without disposing
   * it — the panel's "Highlight worst elements" toggle. A no-op if nothing
   * has been generated (or nothing scored below the quality threshold). */
  setWorstElementsOverlayVisible(visible: boolean): void {
    if (!this.worstElementsOverlay) return;
    this.worstElementsOverlay.visible = visible;
    this.requestRender();
  }

  /**
   * Replaces/clears the live operation preview (roadmap item, closed). Same
   * dispose/replace discipline as `setMeshOverlay`; the tint is applied ONCE
   * here, at set-time, so repeated renders cost nothing and the preview
   * group's fresh materials are safe to mutate (they were built for this
   * detached group alone and are disposed with it).
   *
   * Intent colours, per the roadmap item's framing: green where the op adds
   * material (`"add"` — fuse/primitives/features/patterns), red where it
   * removes (`"cut"` — subtract/holes/shell/split), blue for wire/reference
   * results (`"ref"` — profiles/curves/section/surface-from-lines), and NO
   * tint for transforms/fillet/chamfer (neutral reads honestly as "shape
   * changes, material intent unknown"). Either way the overlay is translucent
   * (opacity ×0.75, folded into each material's `baseOpacity` so a user-set
   * Appearance opacity composes rather than being clobbered) — the FluidCAD
   * comparison's own read-unambiguously-as-"not committed yet" treatment.
   *
   * Roadmap Tier 1 "Per-band operation-preview colouring": pass the draft
   * op's band face ids and the produced faces keep the full-strength
   * treatment above while retained context recedes (desaturated grey,
   * opacity ×0.45). A null/empty set keeps the uniform treatment — the
   * neutral fallback for ambiguous roles, missing buckets, and the mesh
   * path (which has no buckets at all).
   */
  setOpPreview(obj: THREE.Object3D | null, tint?: "add" | "cut" | "ref", bandFaceIds?: Set<string> | null): void {
    this.disposeOpPreview();
    if (!obj) return;
    // Roadmap Tier 1 "Per-band operation-preview colouring": the tint math
    // itself lives in `opPreviewBands.applyPreviewTint` (pure THREE, unit-
    // tested headless) — faces the draft op produced keep full intent
    // strength while retained context recedes. A null/empty set keeps the
    // uniform treatment exactly (the neutral fallback).
    applyPreviewTint(obj, tint, bandFaceIds ?? null);
    this.opPreview = obj;
    this.scene.add(obj);
    this.applyClippingPlane(); // fresh materials carry no clipping state yet
    // The preview replaces the model visually — hide its ROOT (edges and
    // points too: a changed topology under old feature lines reads as wrong
    // geometry). Child visibility state (Parts hide/isolate) is untouched;
    // clearing restores just the root.
    if (this.model) this.model.visible = false;
    this.requestRender();
  }

  /** Shared teardown for `setOpPreview(null)` and `setModel()`'s stale-clear. */
  private disposeOpPreview(): void {
    if (!this.opPreview) return;
    this.scene.remove(this.opPreview);
    this.opPreview.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.opPreview = null;
    if (this.model) this.model.visible = true;
    this.requestRender();
  }

  /** Shows/hides the model's shaded face meshes (`entityType === "surface"`), leaving edges/points untouched. */
  private setModelFacesVisible(visible: boolean): void {
    this.model?.traverse((obj) => {
      if (obj.userData.entityType === "surface") obj.visible = visible;
    });
  }

  /**
   * Recomputes whether the model's shaded faces should be visible from
   * scratch, based on every overlay that competes for the same space
   * (`meshOverlay`, `colorFieldOverlay`) — hidden whenever ANY of them is
   * currently shown (exists AND `.visible`), restored only once none are.
   * Centralizing this (rather than each overlay unconditionally calling
   * `setModelFacesVisible` itself, which is how `meshOverlay` alone used to
   * work before `colorFieldOverlay` existed) is what lets the two compose
   * correctly: one overlay's own set/clear/toggle can no longer stomp on
   * the other's "hide the faces" state.
   */
  private refreshModelFacesVisibility(): void {
    const meshOverlayShown = this.meshOverlay !== null && this.meshOverlay.visible;
    const colorFieldShown = this.colorFieldOverlay !== null && this.colorFieldOverlay.visible;
    this.setModelFacesVisible(!meshOverlayShown && !colorFieldShown);
    this.requestClipCapRebuild();
  }

  /**
   * Frames the current model (or the scene) within pane `index` along
   * `direction`. The per-pane generalization of the old single-`frame()`: the
   * camera pair, ortho half-height, frustum aspect (from the PANE's rect, not
   * the container's) and orbit target it touches are all pane-scoped. The
   * model-derived helpers (grid/axes scale, pick threshold, point-sprite
   * scale) stay global — they're functions of the model, identical for every
   * pane, so re-setting them per pane is idempotent, not a conflict.
   */
  private framePane(index: number, direction: THREE.Vector3): void {
    const target = this.model ?? this.scene;
    const box = new THREE.Box3().setFromObject(target);
    if (box.isEmpty()) return;

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;

    // Scale helpers to the model so the grid/axes/planes stay meaningful.
    this.lastModelRadius = radius;
    this.grid.scale.setScalar(radius / 5);
    this.axes.scale.setScalar(radius);
    this.originPlanesGroup.scale.setScalar(radius);
    for (const node of this.constructionPlaneNodes.values()) node.scale.setScalar(radius);
    // Edge lines are infinitely thin; pick them within ~2% of the model radius.
    this.pickThreshold = radius * 0.02;
    // Point sprites don't share the raycaster's Line.threshold mechanism — their
    // own world-space scale is what makes them proportionally hit-testable/visible.
    this.pointSpriteScale = radius * 0.01;
    this.model?.traverse((obj) => {
      if (obj instanceof THREE.Sprite && obj.userData.entityType === "point") {
        obj.scale.setScalar(this.pointSpriteScale * (this.displayMode === "geometry" ? GEOMETRY_POINT_SCALE : 1));
      }
    });

    this.placeCamera(index, center, radius, direction);
    // Record the padded framing sphere so a later edit-driven rebuild can
    // decide to skip its auto-reframe when the new bounds are contained.
    this.lastFitSphere = { center: [center.x, center.y, center.z], radius: radius * 1.5 };
  }

  /**
   * Points a pane's camera at `center` from `direction`, far enough back to
   * frame a sphere of `radius`.
   *
   * Extracted from {@link framePane} so {@link frameBox} can reuse the exact
   * same placement rather than keeping a second copy of it — the 1.5x margin
   * and the ortho/perspective split would otherwise drift apart the first time
   * anyone touched either.
   *
   * Deliberately does NOT touch the model-scoped state `framePane` owns
   * (`pickThreshold`, `pointSpriteScale`, grid/axes scale, `lastFitSphere`):
   * those describe the MODEL, and driving them from a zoomed-in subset would
   * shrink the pick threshold and poison the auto-reframe containment gate.
   */
  private placeCamera(index: number, center: THREE.Vector3, radius: number, direction: THREE.Vector3): void {
    const pane = this.panes[index];
    const camera = pane.active;
    const dir = direction.clone().normalize();
    if (camera instanceof THREE.OrthographicCamera) {
      // Parallel projection: apparent size comes from the frustum/zoom, not
      // distance — pick a distance just far enough to keep near/far sane, and
      // size the frustum from the radius with the same 1.5x margin
      // perspective's fov-based distance uses.
      const distance = radius * 3;
      pane.orthoHalfHeight = radius * 1.5;
      const aspect = this.paneRects[index].width / this.paneRects[index].height;
      camera.left = -pane.orthoHalfHeight * aspect;
      camera.right = pane.orthoHalfHeight * aspect;
      camera.top = pane.orthoHalfHeight;
      camera.bottom = -pane.orthoHalfHeight;
      camera.zoom = 1;
      camera.position.copy(center).addScaledVector(dir, distance);
      camera.near = distance / 100;
      camera.far = distance * 100;
    } else {
      const fov = (camera.fov * Math.PI) / 180;
      const distance = (radius / Math.sin(fov / 2)) * 1.5;
      camera.position.copy(center).addScaledVector(dir, distance);
      camera.near = distance / 100;
      camera.far = distance * 100;
    }
    camera.updateProjectionMatrix();
    pane.controls.target.copy(center);
    pane.controls.update();
  }

  /**
   * Frames an arbitrary world-space box in the focused pane — used by
   * `screenshot_shape` to fill the frame with ONE entity rather than the whole
   * model.
   *
   * Frame-only by construction: it goes through {@link placeCamera}, so none of
   * the model-scoped state `framePane` maintains is disturbed.
   */
  frameBox(box: THREE.Box3, direction: THREE.Vector3): void {
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // `|| 1` guards a fully degenerate box (a single point); a box that is flat
    // in ONE axis is fine, since Math.max takes the largest extent.
    const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
    this.placeCamera(this.focusedPane, center, radius, direction);
    this.requestRender();
  }

  /** Frames the model keeping the focused pane's current viewing orientation. */
  fitView(): void {
    this.framePane(this.focusedPane, this.getViewDirection());
  }

  /**
   * Frames the current transient selection in the focused pane, keeping the
   * pane's current viewing orientation — roadmap Tier 1 "Zoom to selection".
   * A face, several solids, an edge and a point all frame correctly in both
   * projections, since this goes through {@link frameBox} (the same
   * ortho/perspective split and 1.5x margin `screenshot_shape` already uses
   * headless), and — like `frameBox` — deliberately touches none of the
   * model-scoped state `framePane` owns (`pickThreshold`, `pointSpriteScale`,
   * `lastFitSphere`), so framing a subset never shrinks the pick threshold
   * or poisons the auto-reframe containment gate. Explicit Fit still frames
   * the whole model; this never replaces that path.
   *
   * `"empty"` (nothing selected, or no model loaded) and `"hidden-or-stale"`
   * (every selected object hidden, or its ids renumbered away by an edit)
   * are distinct so the caller can say which happened instead of silently
   * doing nothing — `frameBox`'s own `isEmpty` early return would otherwise
   * make a stale selection indistinguishable from a working one.
   */
  frameSelection(entities: SelectedEntity[]): "framed" | "empty" | "hidden-or-stale" {
    if (entities.length === 0 || !this.model) return "empty";
    const box = unionSelectionBounds(this.model, entities);
    if (!box) return "hidden-or-stale";
    padBoxToMinSize(box, this.getModelExtents()?.diagonal ?? 0);
    this.frameBox(box, this.getViewDirection());
    return "framed";
  }

  /**
   * Re-frames EVERY pane along its own current orientation — the split-view
   * generalization of the edit-driven-rebuild `fitView()` call in
   * `setModel()`: a model that grew or shrank must stay framed in all panes,
   * each keeping its own view direction (a quad view where three panes clip
   * the new bounds would be broken).
   */
  private fitAllPanes(): void {
    for (let i = 0; i < this.panes.length; i++) {
      const pane = this.panes[i];
      this.framePane(i, cam.viewDirection(pane.active, pane.controls.target));
    }
  }

  /**
   * Frames the model along an arbitrary view direction — the general form
   * `resetView()`'s hardcoded isometric now delegates to. Used to restore a
   * persisted `ViewState.viewDirection` on first load (`main.ts`'s
   * `applyInitialViewIfNeeded`), where — unlike `fitView()` — the desired
   * direction isn't the camera's current one.
   */
  frameFromDirection(direction: THREE.Vector3): void {
    this.framePane(this.focusedPane, direction);
  }

  /** Resets the FOCUSED pane to the default isometric orientation and frames the model. */
  resetView(): void {
    this.frameFromDirection(new THREE.Vector3(1, 0.8, 1));
  }

  /** Orbits the camera around the target by the given degrees (azimuth, polar). */
  rotateView(azimuthDeg: number, polarDeg: number): void {
    cam.orbit(this.activeCamera, this.controls.target, azimuthDeg, polarDeg);
    this.controls.update();
  }

  /** Pans the camera and target by fractions of the framed extent. */
  panView(dxFrac: number, dyFrac: number): void {
    cam.pan(this.activeCamera, this.controls.target, dxFrac, dyFrac);
    this.controls.update();
  }

  /** Dollies the camera toward (`factor` < 1) or away from (`> 1`) the target. */
  zoomView(factor: number): void {
    cam.dolly(this.activeCamera, this.controls.target, factor);
    this.controls.update();
  }

  /** Repositions the camera along `dir`, keeping the current target and distance. */
  setViewDirection(dir: THREE.Vector3): void {
    cam.setDirection(this.activeCamera, this.controls.target, dir);
    this.controls.update();
  }

  /** Normalized direction from the orbit target to the camera. */
  getViewDirection(): THREE.Vector3 {
    return cam.viewDirection(this.activeCamera, this.controls.target);
  }

  /** The camera's current up vector. */
  getCameraUp(): THREE.Vector3 {
    return this.activeCamera.up.clone();
  }

  /** Whether `activeCamera` is currently the orthographic camera — the
   * single source of truth `main.ts`'s Persp/Ortho toggle and view-state
   * save/restore both read, rather than each maintaining their own boolean
   * that could drift from the real camera in use. */
  isOrthographic(): boolean {
    return this.activeCamera instanceof THREE.OrthographicCamera;
  }

  /** Sets the camera's up vector directly — needed by the headless
   * multi-view render service (`src/renderService.ts`) so a near-vertical
   * `setViewDirection` (e.g. a top view) doesn't produce a gimbal-lock-like
   * flip; interactive orbiting never needs this (three.js/OrbitControls
   * derive orientation from the existing up vector on their own). */
  setCameraUp(up: THREE.Vector3): void {
    this.activeCamera.up.copy(up);
    this.controls.update();
  }

  getEmbedderCamera(): {
    position: [number, number, number];
    target: [number, number, number];
    up: [number, number, number];
    orthographic: boolean;
  } {
    const p = this.activeCamera.position;
    const t = this.controls.target;
    const u = this.activeCamera.up;
    return {
      position: [p.x, p.y, p.z],
      target: [t.x, t.y, t.z],
      up: [u.x, u.y, u.z],
      orthographic: this.isOrthographic(),
    };
  }

  setEmbedderCamera(camera: {
    position: readonly [number, number, number];
    target: readonly [number, number, number];
    up: readonly [number, number, number];
    orthographic: boolean;
  }): void {
    if (camera.orthographic !== this.isOrthographic()) {
      this.setOrthographic(camera.orthographic);
    }
    this.activeCamera.position.set(camera.position[0], camera.position[1], camera.position[2]);
    this.controls.target.set(camera.target[0], camera.target[1], camera.target[2]);
    this.activeCamera.up.set(camera.up[0], camera.up[1], camera.up[2]);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Registers a callback for every camera movement in ANY pane — orbit/pan/
   * dolly (drag or the stepped toolbar buttons), `fitView`/`resetView`/
   * `frameFromDirection`, `setViewDirection`/`setCameraUp`, and
   * `setOrthographic`'s own re-frame — since every one of those ends in that
   * pane's `controls.update()`, which `OrbitControls` only actually
   * dispatches `"change"` for when the camera genuinely moved. The callback
   * is remembered in {@link viewChangeCallbacks} so panes created by a later
   * `setPaneLayout` are subscribed too — `main.ts`'s view-state autosave
   * (roadmap "View-state persistence", closed) registers exactly once at
   * startup, and without this a drag in a pane created after that point
   * would silently never autosave. It reads the FOCUSED pane in response,
   * which makes a non-focused pane's movement a harmless no-change save at
   * worst (the sidecar's content-compare watcher no-ops on identical
   * content).
   */
  private viewChangeCallbacks: (() => void)[] = [];
  onViewChanged(callback: () => void): void {
    this.viewChangeCallbacks.push(callback);
    for (const pane of this.panes) pane.controls.addEventListener("change", callback);
  }

  /**
   * Toggles between perspective and orthographic projection. NOT a
   * reconstruction — `orthoCamera` is a second camera object kept alive the
   * whole session; this only swaps which one is `activeCamera` (and which one
   * `OrbitControls` targets, via `controls.object` — three.js supports
   * retargeting at runtime, and `OrbitControls`' own dolly/zoom logic already
   * branches on `camera.isPerspectiveCamera`/`isOrthographicCamera`, so mouse-
   * wheel zoom keeps working correctly across the swap with no extra code).
   * Copies position/near/far from the outgoing camera so the view doesn't
   * jump, then calls `frame()` along the same view direction to size the
   * newly-active camera's fov-based distance (perspective) or frustum/zoom
   * (orthographic) correctly — `frame()` already contains that per-type
   * logic, so this reuses it rather than duplicating it.
   */
  /**
   * Toggles the FOCUSED pane between perspective and orthographic projection
   * (per-pane, like direction/up/zoom — the roadmap's own Phase-1 scoping).
   * NOT a reconstruction — each pane's `ortho` camera is a second object kept
   * alive the whole session; this only swaps which one is that pane's
   * `active` (and which one its OrbitControls targets, via `controls.object`
   * — three.js supports retargeting at runtime, and `OrbitControls`' own
   * dolly/zoom logic already branches on `camera.isPerspectiveCamera`/
   * `isOrthographicCamera`, so mouse-wheel zoom keeps working correctly
   * across the swap with no extra code). Copies position/near/far AND `up`
   * from the outgoing camera so neither the view nor the roll jumps (the up
   * copy matters since `setCameraUp` writes only the then-active camera —
   * without it, a restored orthographic TOP view would swap to a camera
   * still carrying the default up), then calls `framePane()` along the same
   * view direction to size the newly-active camera's fov-based distance
   * (perspective) or frustum/zoom (orthographic) correctly — `framePane()`
   * already contains that per-type logic, so this reuses it rather than
   * duplicating it.
   */
  setOrthographic(enabled: boolean): void {
    const pane = this.pane;
    const next: ViewerCamera = enabled ? pane.ortho : pane.persp;
    if (next === pane.active) return;
    const prev = pane.active;
    next.position.copy(prev.position);
    next.near = prev.near;
    next.far = prev.far;
    next.up.copy(prev.up);
    const dir = cam.viewDirection(prev, pane.controls.target);
    pane.active = next;
    pane.controls.object = next;
    // Retarget the transform gizmo (`.camera` is a reassignable accessor, and
    // `viewport` stays the focused pane's — both verified against the live
    // three.js source) — without this, the gizmo would keep raycasting
    // against the now-stale camera after the toggle.
    this.syncTransformControlsToFocus();
    this.framePane(this.focusedPane, dir);
  }

  /**
   * Isolates `groupId` by dimming all other meshes, or restores full opacity
   * when called with `null`. Composes with the Appearance panel's global
   * opacity slider (`setOpacity`) rather than clobbering it: both write
   * `material.opacity`, so dimming multiplies against each material's
   * `userData.baseOpacity` (the slider's chosen value, defaulting to 1) rather
   * than overwriting it outright — dragging the slider to 0.5 then spotlighting
   * a group keeps the rest at 0.5×0.08, not a hardcoded 0.08 that ignores the
   * slider, and the spotlighted group stays at the slider's 0.5, not a
   * hardcoded 1.0 that overrides it.
   */
  highlightGroup(groupId: string | null): void {
    this.highlightGroups(groupId === null ? null : [groupId]);
  }

  /**
   * Isolates a SET of groups (an assembly row's descendant leaves) by dimming
   * everything else — the multi-id form of `highlightGroup`, which delegates
   * here. A single traversal with a `Set` lookup, one `requestRender()`.
   */
  highlightGroups(groupIds: string[] | null): void {
    this.highlightedGroupIds = groupIds === null ? null : new Set(groupIds);
    this.highlightedGroupId = groupIds === null ? null : (groupIds.length === 1 ? groupIds[0] : null);
    const selectedSet = this.highlightedGroupIds;
    const xrayFactor = this.displayOpacityFactor();
    this.model?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.MeshStandardMaterial;
      const base = (mat.userData.baseOpacity as number | undefined) ?? 1;
      const isSelected = selectedSet === null || selectedSet.has(obj.userData.groupId as string);
      const guideFactor = this.guideIds.has(obj.userData.entityId as string) ? Viewer.GUIDE_DIM : 1;
      mat.opacity = base * xrayFactor * (isSelected ? 1 : 0.08) * guideFactor;
      mat.transparent = mat.opacity < 1;
      mat.needsUpdate = true;
    });
    this.requestRender();
  }

  /** Guide-entity dim factor — construction geometry stays visible but reads
   * as reference-only. A multiplicand in `highlightGroup()`'s existing
   * `baseOpacity` composition (never a raw `opacity` write), per that
   * formula's one-writer rule. */
  private static readonly GUIDE_DIM = 0.35;

  /** Sets which entity ids are construction (guide) geometry and re-applies
   * the dim. Faces go through `highlightGroup()`'s composition; edges and
   * points get a direct (safe) opacity write — nothing else writes their
   * opacity (`renderSelection` only touches colour). Called from `main.ts`'s
   * `geometry` handler before `refreshColors()`, and re-applied on every
   * rebuild the same way visibility state is. */
  setGuideIds(ids: string[]): void {
    this.guideIds = new Set(ids);
    this.highlightGroups(this.highlightedGroupIds === null ? null : [...this.highlightedGroupIds]); // re-apply face opacities incl. the guide factor
    this.applyGuideDim();
  }

  private guideIds: Set<string> = new Set();

  private applyGuideDim(): void {
    this.model?.traverse((obj) => {
      const isGuide = this.guideIds.has(obj.userData.entityId as string);
      if (!isGuide && !(obj instanceof THREE.Line) && !(obj instanceof THREE.Sprite)) return;
      if (obj instanceof THREE.Line) {
        const mat = obj.material as THREE.LineBasicMaterial;
        mat.transparent = isGuide;
        mat.opacity = isGuide ? Viewer.GUIDE_DIM : 1;
        mat.needsUpdate = true;
      } else if (obj instanceof THREE.Sprite) {
        const mat = obj.material as THREE.SpriteMaterial;
        mat.transparent = isGuide;
        mat.opacity = isGuide ? Viewer.GUIDE_DIM : 1;
        mat.needsUpdate = true;
      }
    });
    this.requestRender();
  }

  /** Live, session-only background override — same "always wins once set"
   * precedent as `toggleGrid()` vs. `applyDefaults()`'s `showGridAndAxes`. */
  setBackground(hex: string): void {
    this.backgroundOverridden = true;
    this.scene.background = new THREE.Color(hex);
    this.requestRender();
  }

  /** The three edge-visibility toggles compose here rather than each writing
   * `.visible` directly — same "single writer, multiple inputs" discipline
   * `highlightGroup()`'s `baseOpacity` composition already established for
   * opacity, so `setEdgesVisible`/`setSmoothEdgesVisible`/`setDetailEdgesVisible`
   * can't stomp on each other regardless of click order. `setModel()` re-applies
   * this after adding a rebuilt model, so every toggle survives edits/rebuilds
   * (previously the flags reset to visible on every fresh `Object3D`). */
  private edgesVisible = true;
  private smoothEdgesHidden = false;
  private detailEdgesHidden = false;

  private edgeToggleHides(ud: Record<string, unknown>): boolean {
    return (
      !this.edgesVisible ||
      (this.smoothEdgesHidden && ud.smooth === true) ||
      (this.detailEdgesHidden && ud.detail === true)
    );
  }

  private applyEdgeVisibility(): void {
    this.model?.traverse((obj) => {
      if (obj.userData.entityType !== "line") return;
      obj.visible = obj.userData.edgeBaseVisible !== false && !this.edgeToggleHides(obj.userData);
    });
  }

  /** Shows/hides every edge line, leaving faces and points untouched. */
  setEdgesVisible(visible: boolean): void {
    this.edgesVisible = visible;
    this.applyEdgeVisibility();
    this.requestRender();
  }

  /**
   * Hides/shows edges classified `smooth` (tangent patch-seam continuations,
   * e.g. between adjacent NURBS patches of one conceptually-curved surface —
   * see `edgeEnumeration.ts`'s `classifyEdgeSmoothness`, roadmap "Display-edge
   * classification, as a flag", closed) while leaving genuine feature edges
   * alone. `visible: false` hides them (declutters patch seams); the default
   * is `true` (shown), matching every pre-existing document's current look —
   * this is an opt-in decluttering aid, not a default behavior change.
   */
  setSmoothEdgesVisible(visible: boolean): void {
    this.smoothEdgesHidden = !visible;
    this.applyEdgeVisibility();
    this.requestRender();
  }

  /**
   * Hides/shows edges host-classified `detail` — straight edges between two
   * small faces (fillet-band seams / cosmetic chamfers on analytic bodies; see
   * `detailEdges.ts`). Opt-in like `setSmoothEdgesVisible`; the default is
   * `true` (shown), and circular hole rims / large-face edges are never
   * classified detail.
   */
  setDetailEdgesVisible(visible: boolean): void {
    this.detailEdgesHidden = !visible;
    this.applyEdgeVisibility();
    this.requestRender();
  }

  /**
   * Sets every face material's baseline opacity (0–1), then re-applies
   * whatever `highlightGroup` spotlight is currently active on top of it —
   * see `highlightGroup`'s doc comment for why this composition, not a raw
   * overwrite, is required.
   */
  setOpacity(value: number): void {
    this.modelOpacity = value;
    this.applyOpacityBaseline();
    this.highlightGroups(this.highlightedGroupIds === null ? null : [...this.highlightedGroupIds]);
    this.requestRender();
  }

  /** Writes `modelOpacity` onto every current face material's `userData.baseOpacity`. */
  private applyOpacityBaseline(): void {
    this.model?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.MeshStandardMaterial;
      mat.userData.baseOpacity = this.modelOpacity;
    });
  }

  /**
   * Sets/clears the live clipping plane — display-only, distinct from the
   * `section` edit op (which produces real geometry through the op stack);
   * this never touches the model. `null` disables clipping entirely. Applied
   * to every material on both `model` AND `meshOverlay` (the FE-mesh overlay
   * needs the same plane, per the roadmap's explicit note) — re-applied
   * automatically from `setModel()`/`setMeshOverlay()` too, since fresh
   * materials from a model/overlay rebuild carry no clipping state.
   *
   * The cut face is solid-filled via a stencil-buffer cap (`clipCap.ts`), not
   * left see-through/hollow. A structural rebuild (new target mesh set) only
   * happens when clipping is toggled on from off, or the model/overlay
   * changes; an axis switch or offset-slider drag — this method's highest-
   * frequency caller, firing on every `input` event — takes the cheap
   * `updateClipCapPlane` path instead, mutating the existing cap in place
   * rather than reallocating it every tick.
   */
  setClippingPlane(plane: THREE.Plane | null): void {
    this.setClippingPlanes(plane ? [plane] : []);
  }

  setClippingPlanes(planes: THREE.Plane[]): void {
    this.activeClippingPlanes = planes;
    this.renderer.localClippingEnabled = planes.length > 0;
    this.applyClippingPlane();
    if (planes.length === 1 && this.extraClipCaps.length === 0 && this.clipCap && this.clipCapPlane) {
      this.updateClipCapPlane(planes[0]);
    } else {
      this.rebuildClipCap();
    }
    this.onClipPlaneChanged?.(planes[0] ?? null);
    this.requestRender();
  }

  /**
   * Replaces the crinkle-cut overlay (crossed cells at the clip plane).
   * Same dispose/replace pattern as the other overlays, but independent of
   * `refreshModelFacesVisibility` (the crinkle is meant to be seen together
   * with the clipped model) and NOT registered in `applyClippingPlane`
   * (its faces straddle the plane by construction).
   */
  setCrinkleOverlay(obj: THREE.Object3D | null): void {
    if (this.crinkleOverlay) {
      this.scene.remove(this.crinkleOverlay);
      this.crinkleOverlay.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      this.crinkleOverlay = null;
    }
    if (obj) {
      this.crinkleOverlay = obj;
      this.scene.add(obj);
    }
    this.requestRender();
  }

  /** True while a crinkle overlay is showing (diagnostics/tests). */
  hasCrinkleOverlay(): boolean {
    return this.crinkleOverlay !== null;
  }

  /**
   * The first active clip plane expressed in FE-overlay (model) space —
   * the space tet positions live in — or `null` when no plane is active.
   * Transforms by the inverse of the overlay's world matrix (identity for
   * the FE overlay group today, so this is the world plane unchanged; the
   * transform keeps it correct if the overlay ever follows the model root).
   */
  modelSpaceClipPlane(): { point: [number, number, number]; normal: [number, number, number] } | null {
    const plane = this.activeClippingPlanes[0];
    if (!plane) return null;
    const host = this.meshOverlay ?? this.model;
    if (!host) return null;
    host.updateMatrixWorld(true);
    const local = plane.clone().applyMatrix4(new THREE.Matrix4().copy(host.matrixWorld).invert());
    const n = local.normal;
    return {
      point: [n.x * -local.constant, n.y * -local.constant, n.z * -local.constant],
      normal: [n.x, n.y, n.z],
    };
  }

  /**
   * Queues one structural clip-cap rebuild, coalescing a batch of visibility
   * mutations into a single rebuild. `applyVisibilityState` (`main.ts`)
   * fires `applyPartVisibility` + `setGroupsVisible` back-to-back; without
   * coalescing every eye click would pay two stencil rebuilds. A no-op when
   * clipping is off (nothing to rebuild) — callers still `requestRender()`
   * for the visibility change itself. The queued rebuild runs in a microtask
   * (before the next scheduled frame), then renders.
   */
  private requestClipCapRebuild(): void {
    if (this.activeClippingPlanes.length === 0 || !this.model) return;
    if (this.clipCapRebuildQueued) return;
    this.clipCapRebuildQueued = true;
    const gen = this.clipCapRebuildGen;
    queueMicrotask(() => {
      this.clipCapRebuildQueued = false;
      if (gen !== this.clipCapRebuildGen) return;
      this.rebuildClipCap();
      this.requestRender();
    });
  }

  /**
   * Full (re)build of the clip cap's stencil-marking meshes — one back/front
   * pair per effectively-visible target mesh (`model`'s face meshes, plus the
   * FE-mesh overlay's fill mesh when it's the thing actually shown) — and the
   * cap quad itself. Called whenever WHICH meshes need capping could have
   * changed: clipping just turned on, `model`/overlay changed, or Part /
   * assembly-group visibility changed (via `requestClipCapRebuild`, which
   * coalesces batches).
   *
   * Visibility uses `traverseVisible`, not a plain `traverse` + `obj.visible`
   * check: the latter misses a hidden ancestor (a hidden Part hides faces via
   * their own `.visible`, but a hidden tree group hides whole solids whose
   * child meshes may still read `visible === true`). `traverseVisible` prunes
   * each invisible subtree at its ancestor, so only effectively visible meshes
   * mark the stencil buffer.
   */
  private rebuildClipCap(): void {
    this.clipCapRebuildGen++;
    this.clearClipCap();
    if (this.activeClippingPlanes.length === 0 || !this.model) return;

    // `matrixWorld` is only kept current by the render loop; force it here so
    // a rebuild triggered mid-frame (e.g. synchronously inside setModel(),
    // before the next animate() tick) still captures accurate transforms.
    this.model.updateMatrixWorld(true);
    this.meshOverlay?.updateMatrixWorld(true);
    this.colorFieldOverlay?.updateMatrixWorld(true);

    const targets: THREE.Mesh[] = [];
    this.model.traverseVisible((obj) => {
      if (obj instanceof THREE.Mesh && obj.userData.entityType === "surface") targets.push(obj);
    });
    // Either overlay's own fill mesh, only when it's actually the thing being
    // shown — model faces are already hidden in that state (setModelFacesVisible),
    // so this and the branch above are naturally mutually exclusive in practice.
    if (this.meshOverlay?.visible) {
      this.meshOverlay.traverseVisible((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData.entityType === "mesh") targets.push(obj);
      });
    }
    if (this.colorFieldOverlay?.visible) {
      this.colorFieldOverlay.traverseVisible((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData.entityType === "mesh") targets.push(obj);
      });
    }
    if (targets.length === 0) return;

    const box = new THREE.Box3().setFromObject(this.model);
    if (this.meshOverlay?.visible) box.union(new THREE.Box3().setFromObject(this.meshOverlay));
    if (this.colorFieldOverlay?.visible) box.union(new THREE.Box3().setFromObject(this.colorFieldOverlay));
    if (box.isEmpty()) return;

    this.clipCapBox = box;
    for (let i = 0; i < this.activeClippingPlanes.length; i++) {
      const p = this.activeClippingPlanes[i].clone();
      const otherPlanes = this.activeClippingPlanes.filter((_, j) => j !== i);
      const { center, size } = capCenterAndSize(p, box);
      const cap = buildClipCap(targets, p, center, size, defaultFaceColor(), otherPlanes, 1 + i * 2);
      if (i === 0) {
        this.clipCapPlane = p;
        this.clipCap = cap;
      } else {
        this.extraClipCaps.push(cap);
      }
      this.scene.add(cap);
    }
  }

  /** Moves the existing cap to a new plane WITHOUT rebuilding its meshes —
   * see `setClippingPlane`'s doc comment for when this applies vs a full
   * `rebuildClipCap`. Reuses the bounding box `rebuildClipCap` cached, since
   * neither an axis switch nor an offset move changes the model's extents. */
  private updateClipCapPlane(plane: THREE.Plane): void {
    this.clipCapPlane!.copy(plane);
    if (!this.clipCap || !this.clipCapBox) return;
    const { center, size } = capCenterAndSize(this.clipCapPlane!, this.clipCapBox);
    repositionClipCap(this.clipCap.userData.capMesh as THREE.Mesh, this.clipCapPlane!, center, size);
  }

  private clearClipCap(): void {
    if (this.clipCap) {
      this.scene.remove(this.clipCap);
      disposeClipCap(this.clipCap);
      this.clipCap = null;
    }
    for (const cap of this.extraClipCaps) {
      this.scene.remove(cap);
      disposeClipCap(cap);
    }
    this.extraClipCaps = [];
    this.clipCapPlane = null;
    this.clipCapBox = null;
  }

  private applyClippingPlane(): void {
    const planes = this.activeClippingPlanes;
    const apply = (obj: THREE.Object3D) => {
      const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const m of mats) {
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
    };
    this.model?.traverse(apply);
    this.meshOverlay?.traverse(apply);
    this.worstElementsOverlay?.traverse(apply);
    this.constraintLinksOverlay?.traverse(apply);
    this.hiddenLineGhosts?.traverse(apply);
    this.geometryOverlay?.traverse(apply);
    this.colorFieldOverlay?.traverse(apply);
    this.opPreview?.traverse(apply); // a clipped model clips its preview the same way
  }

  /**
   * Fully hides/shows every object tagged with `groupId` (a solid — the
   * Components tree's per-node eye-toggle operates at this whole-solid
   * granularity, the only depth the tree currently has). Distinct from
   * `highlightGroup`'s opacity-dimming: this is `Object3D.visible`, gone
   * entirely, not translucent — a different code path, not a parameterization.
   */
  setGroupVisible(groupId: string, visible: boolean): void {
    this.setGroupsVisible([groupId], visible);
  }

  /**
   * Multi-id form of `setGroupVisible` — an assembly row's descendant leaves
   * in one traversal. `setGroupVisible` delegates here.
   */
  setGroupsVisible(groupIds: string[], visible: boolean): void {
    const ids = new Set(groupIds);
    this.model?.traverse((obj) => {
      if (ids.has(obj.userData.groupId as string)) obj.visible = visible;
    });
    this.requestClipCapRebuild();
    this.requestRender();
  }

  /**
   * Applies the Parts panel's hide/isolate state in one pass: `hiddenEntities`
   * are forced invisible; if `isolatedEntities` is non-null, ONLY those
   * entities (and nothing else) are visible, overriding `hiddenEntities`
   * entirely for this call — composition across repeated calls is the
   * caller's job (`main.ts` recomputes both sets fresh from `VisibilityState`
   * + `PartsModel.entitiesOf()` on every hide/isolate change, so a part
   * hidden before an isolate stays hidden once isolate is cleared, without
   * this method needing to remember any prior call). Handles surfaces (their
   * own id OR their owning solid's `groupId`, matching `renderSelection`'s
   * existing membership check), lines, and points — unlike `highlightGroup`,
   * which only ever touches `THREE.Mesh`.
   */
  applyPartVisibility(hiddenEntities: SelectedEntity[], isolatedEntities: SelectedEntity[] | null): void {
    const hideKeys = new Set(hiddenEntities.map(entityKey));
    const isolateKeys = isolatedEntities ? new Set(isolatedEntities.map(entityKey)) : null;
    this.model?.traverse((obj) => {
      const ud = obj.userData;
      let key: string | null = null;
      let groupKey: string | null = null;
      if (obj instanceof THREE.Mesh && ud.entityType === "surface") {
        key = `surface:${ud.entityId}`;
        groupKey = `volume:${ud.groupId}`;
      } else if (obj instanceof THREE.Line && ud.entityType === "line") {
        key = `line:${ud.entityId}`;
      } else if (obj instanceof THREE.Sprite && ud.entityType === "point") {
        key = `point:${ud.entityId}`;
      } else {
        return;
      }
      const owns = (set: Set<string>) => (key !== null && set.has(key)) || (groupKey !== null && set.has(groupKey));
      const baseVisible = isolateKeys ? owns(isolateKeys) : !owns(hideKeys);
      if (obj instanceof THREE.Line && ud.entityType === "line") {
        ud.edgeBaseVisible = baseVisible;
        obj.visible = baseVisible && !this.edgeToggleHides(ud);
      } else {
        obj.visible = baseVisible;
      }
    });
    this.requestClipCapRebuild();
    this.requestRender();
  }

  // ── Entity selection & per-part colouring ──────────────────────────────

  /** Sets the active pick mode (`null` disables picking). */
  setSelectionMode(mode: EntityType | null): void {
    this.selectionMode = mode;
  }

  /** Registers callbacks for entity clicks and clicks on empty space. */
  setEntityPickHandler(onPick: (r: PickResult, additive: boolean) => void, onEmpty: () => void): void {
    this.onEntityPick = onPick;
    this.onEmptyPick = onEmpty;
  }

  /**
   * Registers a hover callback, invoked with the entity under the pointer or
   * `null` over empty space. Registering one also starts listening; there was
   * no `pointermove` on the canvas at all before this.
   *
   * Independent of {@link setEntityPickHandler} on purpose: hovering must never
   * select, and this must not disturb `onSelectPointerUp`'s 4px drag tolerance.
   * Suppressed entirely while a gizmo drag or an orbit drag is in progress —
   * a tooltip chasing the cursor mid-drag is noise, and the raycast would be
   * wasted work on every frame of the drag.
   */
  setEntityHoverHandler(onHover: (r: PickResult | null) => void): void {
    this.attachHoverListeners();
    this.onEntityHover = onHover;
  }

  /**
   * Registers a callback for the point on the model's surface under the pointer —
   * the dock's live coordinate readout. Reported in the model's OWN frame (not
   * raw world space: a Z-up file rotates the model root, so a world coordinate
   * would silently be in the wrong frame) and in millimetres; `null` over empty
   * space or when the pointer leaves the canvas.
   *
   * Shares one raycast with {@link setEntityHoverHandler}'s pass, and — unlike
   * that one — works with selection mode OFF, which is the normal state: the
   * readout is not a picking feature. The cost is one extra throttled (~1/frame)
   * raycast against the surface meshes only when the hover pass uses a different
   * target set, and it is only paid when a handler is registered at all.
   */
  setPointerWorldHandler(onPoint: (p: [number, number, number] | null) => void): void {
    this.attachHoverListeners();
    this.onPointerWorld = onPoint;
  }

  private attachHoverListeners(): void {
    if (this.hoverListenersAttached) return;
    this.hoverListenersAttached = true;
    this.renderer.domElement.addEventListener("pointermove", this.onHoverPointerMove);
    this.renderer.domElement.addEventListener("pointermove", this.onLongPressMove);
    this.renderer.domElement.addEventListener("pointercancel", this.cancelLongPress);
    this.renderer.domElement.addEventListener("pointerleave", this.cancelLongPress);
    this.renderer.domElement.addEventListener("pointerleave", this.onHoverPointerLeave);
  }

  /**
   * Registers a right-click handler, called with the entity under the cursor
   * and the pointer's position **relative to the canvas** (so the caller can
   * place a menu inside `#app` with no offset arithmetic).
   *
   * Registering one also suppresses the browser's own context menu over the
   * canvas. Right-click over empty space is deliberately NOT reported: there is
   * no entity to compute groups from, and swallowing the default menu there
   * would remove a capability without offering one.
   */
  /** `point` is the world-space hit on the right-clicked entity (a note's anchor). */
  setContextMenuHandler(onMenu: (r: PickResult, cssX: number, cssY: number, point: [number, number, number]) => void): void {
    if (!this.onContextMenu) {
      this.renderer.domElement.addEventListener("contextmenu", this.onCanvasContextMenu);
    }
    this.onContextMenu = onMenu;
  }

  private onCanvasContextMenu = (event: MouseEvent): void => {
    if (!this.onContextMenu || this.selectionMode === null || !this.model) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    const index = paneAtPoint(this.paneRects, cssX, cssY);
    if (index < 0) return;
    const ndc = ndcInPane(this.paneRects[index], cssX, cssY);
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.panes[index].active);
    this.raycaster.params.Line.threshold = this.pickThreshold;

    const targets = collectTargets(this.model, this.selectionMode);
    for (const h of this.raycaster.intersectObjects(targets, false)) {
      const r = resolvePick(h.object.userData, this.selectionMode);
      if (r) {
        // Only suppress the browser menu once we actually have something to
        // replace it with.
        event.preventDefault();
        this.onContextMenu(r, cssX, cssY, [h.point.x, h.point.y, h.point.z]);
        return;
      }
    }
  };

  /** Clears only the ENTITY hover (tooltip). Used where a coordinate has already
   * been reported for this move and must not be immediately undone. */
  private clearEntityHover = (): void => {
    this.clearHoverTint();
    if (this.lastHoverKey !== null) {
      this.lastHoverKey = null;
      this.onEntityHover?.(null);
    }
  };

  /** Reports the current candidate to the hover consumer, only on a CHANGE of entity:
   * a tooltip re-render per mouse move over one unchanged face is pure churn. */
  private reportHoverCandidate(): void {
    const r = this.hoverCandidates[this.hoverStep];
    if (!r) return;
    const key = `${r.entityType}:${r.entityId}`;
    if (key !== this.lastHoverKey) {
      this.lastHoverKey = key;
      this.applyHoverTint(r);
      this.onEntityHover?.(r);
    }
  }

  /** Registers the add-vs-remove decision that colours the hovered entity (`null` = no tint). */
  setHoverIntentResolver(fn: ((r: PickResult) => "add" | "remove") | null): void {
    this.hoverIntent = fn;
    this.clearHoverTint();
  }

  /** Undoes the hover tint, restoring exactly what it overwrote. */
  private clearHoverTint(): void {
    if (this.hoverTintRestore.length === 0) return;
    for (const undo of this.hoverTintRestore) undo();
    this.hoverTintRestore = [];
    this.requestRender();
  }

  /**
   * Tints the hovered entity by what a click would do. Transient and
   * restore-based: it never touches `baseColor`, and `renderSelection` drops
   * it before repainting so a selection change can never be undone by a stale
   * restore.
   */
  private applyHoverTint(r: PickResult): void {
    this.clearHoverTint();
    if (!this.hoverIntent || !this.model) return;
    const tint = hoverIntentColor(this.hoverIntent(r));
    this.model.traverse((obj) => {
      const ud = obj.userData;
      if (obj instanceof THREE.Mesh && ud.entityType === "surface" && (r.entityType === "volume" ? ud.groupId === r.entityId : r.entityType === "surface" && ud.entityId === r.entityId)) {
        const mat = obj.material as THREE.Material;
        if ("emissive" in mat) {
          const std = mat as THREE.MeshStandardMaterial;
          const hex = std.emissive.getHex();
          const intensity = std.emissiveIntensity;
          std.emissive.setHex(tint);
          std.emissiveIntensity = SELECTION_EMISSIVE;
          this.hoverTintRestore.push(() => { std.emissive.setHex(hex); std.emissiveIntensity = intensity; });
        } else {
          const basic = mat as THREE.MeshBasicMaterial;
          const prev = basic.color.getHex();
          basic.color.setHex((ud.baseColor as number | undefined) ?? defaultFaceColor()).lerp(new THREE.Color(tint), SELECTION_FLAT_MIX);
          this.hoverTintRestore.push(() => basic.color.setHex(prev));
        }
      } else if (obj instanceof THREE.Line && r.entityType === "line" && ud.entityType === "line" && ud.entityId === r.entityId) {
        const mat = obj.material as THREE.LineBasicMaterial;
        const prev = mat.color.getHex();
        mat.color.setHex(tint);
        this.hoverTintRestore.push(() => mat.color.setHex(prev));
      } else if (obj instanceof THREE.Sprite && r.entityType === "point" && ud.entityType === "point" && ud.entityId === r.entityId) {
        const mat = obj.material as THREE.SpriteMaterial;
        const prev = mat.color.getHex();
        mat.color.setHex(tint);
        this.hoverTintRestore.push(() => mat.color.setHex(prev));
      }
    });
    this.requestRender();
  }

  /** Registers the "k of n under the cursor" consumer (`0, 0` = nothing to step). */
  setCandidateStepHandler(fn: (index: number, count: number) => void): void {
    this.onCandidateStep = fn;
  }

  /**
   * Steps the hovered entity to the next/previous one the view ray crosses, so the
   * next click within the drag tolerance picks it. Returns false (and does nothing)
   * unless MORE than one entity is under the cursor, so the caller leaves the key
   * to its other meanings.
   */
  stepHoverCandidate(delta: number): boolean {
    const n = this.hoverCandidates.length;
    if (n <= 1 || this.selectionMode === null) return false;
    this.hoverStep = stepCandidateIndex(this.hoverStep, n, delta);
    this.onCandidateStep?.(this.hoverStep + 1, n);
    this.reportHoverCandidate();
    return true;
  }

  /** The pointer left the canvas, the model, or every pane: clear BOTH consumers. */
  private onHoverPointerLeave = (): void => {
    this.hoverCandidates = [];
    this.hoverSignature = "";
    this.hoverStep = 0;
    this.onCandidateStep?.(0, 0);
    this.clearEntityHover();
    this.onPointerWorld?.(null);
  };

  private onHoverPointerMove = (event: PointerEvent): void => {
    if (!this.onEntityHover && !this.onPointerWorld) return;
    // A drag in progress owns the pointer — orbit, pan, or a gizmo handle.
    if (this.pointerDownPos || this.transformControls.dragging) return;
    if (!this.model) {
      this.onHoverPointerLeave();
      return;
    }

    const now = performance.now();
    if (now - this.lastHoverAt < HOVER_THROTTLE_MS) return;
    this.lastHoverAt = now;

    // Same pane-relative resolution the click path uses, so hover and click
    // can never disagree about what is under the cursor.
    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    const index = paneAtPoint(this.paneRects, cssX, cssY);
    if (index < 0) {
      this.onHoverPointerLeave();
      return;
    }
    const ndc = ndcInPane(this.paneRects[index], cssX, cssY);
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.panes[index].active);
    this.raycaster.params.Line.threshold = this.pickThreshold;

    // The coordinate readout always measures against SURFACE meshes, whatever the
    // pick mode is: in Line or Point mode the nearest "hit" would be a snapped edge
    // or vertex, and the readout should say where the cursor is on the part.
    const surfaceHits = this.onPointerWorld
      ? this.raycaster.intersectObjects(collectTargets(this.model, "surface"), false)
      : [];
    if (this.onPointerWorld) {
      const hit = surfaceHits[0];
      if (hit) {
        // World -> the model root's own frame (undoes a Z-up root rotation).
        const local = this.model.worldToLocal(hit.point.clone());
        this.onPointerWorld([local.x, local.y, local.z]);
      } else {
        this.onPointerWorld(null);
      }
    }

    // Entity hover is a selection-mode feature: with picking off there is nothing
    // to report, so it stays cleared exactly as it was before the readout existed.
    const mode = this.selectionMode;
    if (!this.onEntityHover || mode === null) {
      this.clearEntityHover();
      return;
    }

    // Reuse the surface pass when it IS the pick mode's target set.
    const hits =
      mode === "surface" && this.onPointerWorld
        ? surfaceHits
        : this.raycaster.intersectObjects(collectTargets(this.model, mode), false);
    const cands = distinctPicks(hits, mode);
    const signature = candidateSignature(cands);
    if (signature !== this.hoverSignature) {
      this.hoverSignature = signature;
      this.hoverStep = 0;
      this.onCandidateStep?.(cands.length > 1 ? 1 : 0, cands.length > 1 ? cands.length : 0);
    }
    this.hoverCandidates = cands;
    if (cands.length > 0) {
      this.reportHoverCandidate();
      return;
    }
    this.clearEntityHover();
  };

  // ── Transform gizmo (roadmap "Transform gizmo", closed) ─────────────────
  // Thin wrapper over three.js's own `TransformControls`, not hand-rolled
  // drag math. The gizmo is always attached to `this.gizmoProxy` — an
  // invisible, geometry-free pivot this class owns and keeps in the scene
  // graph permanently (so it always has a valid, auto-updated `matrixWorld`)
  // — never directly to a real model object, since a drag typically needs to
  // move a WHOLE selection (possibly several solids) as one rigid group
  // about their shared centroid, not just the one object TransformControls
  // natively supports attaching to. `main.ts` owns the actual per-target math
  // (resolving `node-N`/`solid-N` ids to live objects, applying each
  // target's share of {@link getGizmoDelta} to a captured pristine base —
  // the exact never-compound-onto-the-previous-frame discipline
  // `explodePreview.ts` already established — and pushing the live values
  // into the open translate/rotate/scale form); this class only owns the
  // proxy object and the raw attach/detach/mode/delta/event surface.

  /** Repositions the (already-scene-resident) proxy to `pivot` with an
   * identity transform, then attaches the gizmo to it in `mode` — this reset
   * is what makes `getGizmoDelta()` below correct: since the proxy's base is
   * ALWAYS position=pivot/quaternion=identity/scale=(1,1,1) at the moment of
   * attach, its CURRENT transform after any drag directly IS the delta,
   * with no separate "subtract the base" bookkeeping needed for rotation/
   * scale (only position needs the pivot subtracted back out). */
  attachTransformGizmo(pivot: THREE.Vector3, mode: "translate" | "rotate" | "scale"): void {
    this.gizmoProxy.position.copy(pivot);
    this.gizmoProxy.quaternion.identity();
    this.gizmoProxy.scale.set(1, 1, 1);
    this.gizmoBasePosition.copy(pivot);
    this.transformControls.setMode(mode);
    this.transformControls.attach(this.gizmoProxy);
    this.requestRender();
  }

  /** The display up-axis (`cadPreview.upAxis`) — callers converting between
   * world-space gizmo deltas and model-space region coordinates need it. */
  getUpAxis(): UpAxis {
    return this.upAxis;
  }

  /** Detaches the gizmo, hiding it. Safe to call even when nothing is attached. */
  detachTransformGizmo(): void {
    this.transformControls.detach();
    this.requestRender();
  }

  /** True while the gizmo is actively being dragged — `onSelectPointerDown`/
   * `onSelectPointerUp` check this to avoid also firing an entity pick for
   * the same pointer interaction. */
  isGizmoDragging(): boolean {
    return this.transformControls.dragging;
  }

  /** The proxy's live transform relative to the base captured by the most
   * recent {@link attachTransformGizmo} call — `positionDelta` is the raw
   * world-space translation (pivot already subtracted out); `quaternionDelta`
   * and `scaleDelta` can be used directly (no subtraction needed) since the
   * proxy's base rotation/scale are always identity/(1,1,1) by construction.
   * `pivot` is the captured attach-time position, for callers that need the
   * rotation/scale centre (e.g. to push into the `rotate` op's `axisPoint`
   * or the `scale` op's `center` field). */
  getGizmoDelta(): { positionDelta: THREE.Vector3; quaternionDelta: THREE.Quaternion; scaleDelta: THREE.Vector3; pivot: THREE.Vector3 } {
    return {
      positionDelta: this.gizmoProxy.position.clone().sub(this.gizmoBasePosition),
      quaternionDelta: this.gizmoProxy.quaternion.clone(),
      scaleDelta: this.gizmoProxy.scale.clone(),
      pivot: this.gizmoBasePosition.clone(),
    };
  }

  /** Registers callbacks fired on every live change to the attached gizmo
   * object (mid-drag) and whenever a drag starts/stops. */
  setGizmoHandlers(onChange: () => void, onDraggingChanged: (dragging: boolean) => void): void {
    this.onGizmoChange = onChange;
    this.onGizmoDraggingChanged = onDraggingChanged;
  }

  /** Registers the parameter-handle drag callback (world-space ray + phase). */
  setHandleHandlers(onDrag: (ray: THREE.Ray, phase: "move" | "end") => void): void {
    this.onHandleDrag = onDrag;
  }

  /** True while a parameter handle is being dragged — callers gate attach/
   * refresh work on it, exactly like `isGizmoDragging`. */
  isHandleDragging(): boolean {
    return this.handleDragging;
  }

  /**
   * Shows (or reshapes) the parameter handle: a shaft from `anchorWorld`
   * along `dirWorldUnit` and a knob at `anchor + dir * length`. Rebuilt per
   * call (cheap cylinder+sphere, disposed previous) — called on attach and
   * on every drag step so the knob IS the live preview. `knobRadius` is in
   * world units (callers scale it to the model diagonal).
   */
  setExtrudeHandle(anchorWorld: THREE.Vector3, dirWorldUnit: THREE.Vector3, length: number, knobRadius: number): void {
    this.handleAnchorWorld.copy(anchorWorld);
    const dir = dirWorldUnit.clone().normalize();
    const end = anchorWorld.clone().addScaledVector(dir, length);
    this.handleEndWorld.copy(end);
    if (!this.handleGroup) {
      this.handleGroup = new THREE.Group();
      this.handleGroup.name = "paramHandle";
      this.scene.add(this.handleGroup);
    }
    const group = this.handleGroup;
    for (const child of [...group.children]) {
      group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    const material = new THREE.MeshBasicMaterial({
      color: paletteColor("accent"),
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    });
    const knob = new THREE.Mesh(new THREE.SphereGeometry(knobRadius, 20, 14), material);
    knob.position.copy(end);
    knob.renderOrder = 999;
    group.add(knob);
    this.handleKnob = knob;
    // Shaft: cylinder from the anchor to the knob (skipped when degenerate).
    const shaftLen = Math.max(length, knobRadius * 0.5);
    if (shaftLen > 1e-9 && end.distanceTo(anchorWorld) > 1e-9) {
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(knobRadius * 0.32, knobRadius * 0.32, shaftLen, 12),
        material
      );
      shaft.position.copy(anchorWorld).addScaledVector(dir, shaftLen / 2);
      shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      shaft.renderOrder = 998;
      group.add(shaft);
      this.handleShaft = shaft;
    } else {
      this.handleShaft = null;
    }
    this.requestRender();
  }

  /** Hides the parameter handle. Safe when none is shown. */
  clearExtrudeHandle(): void {
    if (this.handleDragging) this.endHandleDrag(null);
    if (this.handleGroup) {
      this.scene.remove(this.handleGroup);
      for (const child of [...this.handleGroup.children]) {
        const mesh = child as THREE.Mesh;
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      this.handleGroup = null;
      this.handleKnob = null;
      this.handleShaft = null;
      this.requestRender();
    }
  }

  // ── Sketch interaction (click-to-place, vertex drag, reference underlay) ──

  /** Registers the sketch pointer handler (null returns the canvas to normal orbit/pick). */
  setSketchInteraction(handler: SketchInteractionHandler | null): void {
    this.sketchPointerHandler = handler;
    if (!handler) this.sketchPointerActive = false;
  }

  private pointerRay(clientX: number, clientY: number): { ray: THREE.Ray; paneIndex: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = clientX - rect.left;
    const cssY = clientY - rect.top;
    const index = paneAtPoint(this.paneRects, cssX, cssY);
    if (index < 0) return null;
    const ndc = ndcInPane(this.paneRects[index], cssX, cssY);
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.panes[index].active);
    return { ray: this.raycaster.ray.clone(), paneIndex: index };
  }

  /**
   * Intersects the pointer ray with a model-space plane and returns the hit in
   * the MODEL's own frame (undoing the z-up display rotation), or null.
   */
  planePointFromClient(clientX: number, clientY: number, plane: { origin: Vec3; normal: Vec3 }): Vec3 | null {
    if (!this.model) return null;
    const hit = this.pointerRay(clientX, clientY);
    if (!hit) return null;
    this.model.updateMatrixWorld(true);
    const m = this.model.matrixWorld;
    const originWorld = new THREE.Vector3(...plane.origin).applyMatrix4(m);
    const normalWorld = new THREE.Vector3(...plane.normal).transformDirection(m).normalize();
    if (normalWorld.lengthSq() < 1e-12) return null;
    const planeWorld = new THREE.Plane().setFromNormalAndCoplanarPoint(normalWorld, originWorld);
    const p = new THREE.Vector3();
    if (!hit.ray.intersectPlane(planeWorld, p)) return null;
    p.applyMatrix4(new THREE.Matrix4().copy(m).invert());
    return [p.x, p.y, p.z];
  }

  /** Projects a model-space point to CLIENT (viewport) coordinates in the focused pane, or null. */
  projectModelPoint(point: Vec3): { x: number; y: number } | null {
    if (!this.model) return null;
    this.model.updateMatrixWorld(true);
    const world = new THREE.Vector3(...point).applyMatrix4(this.model.matrixWorld);
    const camera = this.panes[this.focusedPane]?.active ?? this.activeCamera;
    const ndc = world.project(camera);
    if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y) || ndc.z < -1.5 || ndc.z > 1.5) return null;
    const rect = this.paneRects[this.focusedPane];
    const cRect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: cRect.left + rect.x + (ndc.x * 0.5 + 0.5) * rect.width,
      y: cRect.top + rect.y + (-ndc.y * 0.5 + 0.5) * rect.height,
    };
  }

  private sketchPointerInfo(event: PointerEvent): SketchPointerInfo {
    const plane = this.sketchPointerHandler?.plane;
    return {
      clientX: event.clientX,
      clientY: event.clientY,
      modelPoint: plane ? this.planePointFromClient(event.clientX, event.clientY, plane) : null,
      event,
    };
  }

  private onSketchPointerDown = (event: PointerEvent): void => {
    const handler = this.sketchPointerHandler;
    if (!handler || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    this.sketchPointerActive = true;
    try { this.renderer.domElement.setPointerCapture(event.pointerId); } catch { /* synthetic events may refuse */ }
    handler.onDown(this.sketchPointerInfo(event));
    this.requestRender();
  };

  private onSketchPointerMove = (event: PointerEvent): void => {
    const handler = this.sketchPointerHandler;
    if (!handler) return;
    if (this.sketchPointerActive) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
    handler.onMove(this.sketchPointerInfo(event));
    if (this.sketchPointerActive) this.requestRender();
  };

  private onSketchPointerUp = (event: PointerEvent): void => {
    const handler = this.sketchPointerHandler;
    if (!handler || !this.sketchPointerActive) return;
    this.sketchPointerActive = false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    try { this.renderer.domElement.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    handler.onUp(this.sketchPointerInfo(event));
    this.requestRender();
  };

  /** Replaces the local sketch preview (drag / click-to-place rubber band) with segments + point markers. */
  setSketchPreview(segments: ReadonlyArray<[Vec3, Vec3]>, points: ReadonlyArray<Vec3>): void {
    if (this.sketchPreviewGroup) {
      this.scene.remove(this.sketchPreviewGroup);
      this.sketchPreviewGroup.traverse((obj) => {
        const g = (obj as THREE.LineSegments | THREE.Points).geometry;
        g?.dispose();
        const mat = (obj as THREE.LineSegments | THREE.Points).material as THREE.Material | undefined;
        mat?.dispose();
      });
      this.sketchPreviewGroup = null;
    }
    this.sketchPreviewSegments = segments.length;
    this.sketchPreviewPoints = points.length;
    if (segments.length === 0 && points.length === 0) {
      this.requestRender();
      return;
    }
    const group = new THREE.Group();
    group.name = "sketchPreview";
    group.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    const color = paletteColor("accent");
    if (segments.length > 0) {
      const pos = new Float32Array(segments.length * 6);
      let o = 0;
      for (const [a, b] of segments) {
        pos[o++] = a[0]; pos[o++] = a[1]; pos[o++] = a[2];
        pos[o++] = b[0]; pos[o++] = b[1]; pos[o++] = b[2];
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const line = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      line.renderOrder = 1000;
      group.add(line);
    }
    if (points.length > 0) {
      const pos = new Float32Array(points.length * 3);
      let o = 0;
      for (const p of points) { pos[o++] = p[0]; pos[o++] = p[1]; pos[o++] = p[2]; }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ color, size: Math.max(this.lastModelRadius * 0.025, 0.01), depthTest: false, sizeAttenuation: true, transparent: true, opacity: 0.95 });
      const pts = new THREE.Points(geom, mat);
      pts.renderOrder = 1001;
      group.add(pts);
    }
    this.sketchPreviewGroup = group;
    this.scene.add(group);
    this.requestRender();
  }

  /** Preview counts (tests / diagnostics). */
  getSketchPreviewCounts(): { segments: number; points: number } {
    return { segments: this.sketchPreviewSegments, points: this.sketchPreviewPoints };
  }

  /**
   * Places (or replaces) a reference-image tracing underlay quad on a sketch
   * plane. Display-only scene sibling; never part of `model`, so picking
   * ignores it. Pass null to clear.
   */
  setReferenceUnderlay(opts: ReferenceUnderlayOptions | null): void {
    if (this.referenceUnderlayGroup) {
      this.scene.remove(this.referenceUnderlayGroup);
      this.referenceUnderlayGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        (mesh.material as THREE.Material | undefined)?.dispose();
      });
      this.referenceUnderlayGroup = null;
    }
    if (this.referenceUnderlayTexture) {
      this.referenceUnderlayTexture.dispose();
      this.referenceUnderlayTexture = null;
    }
    if (!opts) {
      this.referenceUnderlayInfo = null;
      this.requestRender();
      return;
    }
    const { image, origin, u, v, normal, width, height, offsetU, offsetV, opacity } = opts;
    const group = new THREE.Group();
    group.name = "referenceUnderlay";
    group.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    this.referenceUnderlayTexture = texture;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: Math.max(0, Math.min(1, opacity)),
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    mesh.renderOrder = -1;
    const center = new THREE.Vector3(...origin)
      .addScaledVector(new THREE.Vector3(...u), offsetU)
      .addScaledVector(new THREE.Vector3(...v), offsetV);
    mesh.position.copy(center);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(...u).normalize(),
      new THREE.Vector3(...v).normalize(),
      new THREE.Vector3(...normal).normalize()
    );
    mesh.quaternion.setFromRotationMatrix(basis);
    group.add(mesh);
    this.referenceUnderlayGroup = group;
    this.referenceUnderlayInfo = { width, height, opacity, offsetU, offsetV };
    this.scene.add(group);
    this.requestRender();
  }

  clearReferenceUnderlay(): void {
    this.setReferenceUnderlay(null);
  }

  hasReferenceUnderlay(): boolean {
    return this.referenceUnderlayGroup !== null;
  }

  getReferenceUnderlayInfo(): { width: number; height: number; opacity: number; offsetU: number; offsetV: number } | null {
    return this.referenceUnderlayInfo ? { ...this.referenceUnderlayInfo } : null;
  }

  /** The renderer's canvas element (value-box positioning by callers). */
  getCanvasElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Canvas-relative CSS px of the handle knob (for the value box), or null
   * when no handle is shown / the knob is behind the camera. */
  handleScreenPoint(): { x: number; y: number } | null {
    if (!this.handleGroup) return null;
    const camera = this.panes[this.handlePaneIndex]?.active ?? this.activeCamera;
    const rect = this.paneRects[this.handlePaneIndex];
    if (!rect) return null;
    const ndc = this.handleEndWorld.clone().project(camera);
    if (ndc.z < -1 || ndc.z > 1) return null;
    return {
      x: rect.x + (ndc.x * 0.5 + 0.5) * rect.width,
      y: rect.y + (-ndc.y * 0.5 + 0.5) * rect.height,
    };
  }

  private endHandleDrag(ray: THREE.Ray | null): void {
    if (!this.handleDragging) return;
    this.handleDragging = false;
    for (const pane of this.panes) pane.controls.enabled = true;
    if (ray) this.onHandleDrag?.(ray, "end");
  }

  private handleRayFromEvent(event: PointerEvent): THREE.Ray | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    const index = paneAtPoint(this.paneRects, cssX, cssY);
    if (index < 0) return null;
    const ndc = ndcInPane(this.paneRects[index], cssX, cssY);
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.panes[index].active);
    return this.raycaster.ray.clone();
  }

  private onHandlePointerDown = (event: PointerEvent): void => {
    if (!this.handleGroup || this.handleDragging || this.transformControls.dragging) return;
    if (!this.handleKnob) return;
    const ray = this.handleRayFromEvent(event);
    if (!ray) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const index = paneAtPoint(this.paneRects, event.clientX - rect.left, event.clientY - rect.top);
    if (index < 0) return;
    const targets = this.handleShaft ? [this.handleKnob, this.handleShaft] : [this.handleKnob];
    this.raycaster.set(ray.origin, ray.direction);
    if (this.raycaster.intersectObjects(targets, false).length === 0) return;
    this.handleDragging = true;
    this.handlePaneIndex = index;
    for (const pane of this.panes) pane.controls.enabled = false;
    try { this.renderer.domElement.setPointerCapture(event.pointerId); } catch { /* synthetic events may refuse */ }
    event.preventDefault();
    event.stopPropagation();
    this.onHandleDrag?.(ray, "move");
  };

  private onHandlePointerMove = (event: PointerEvent): void => {
    if (!this.handleDragging) return;
    const ray = this.handleRayFromEvent(event);
    if (!ray) return;
    this.onHandleDrag?.(ray, "move");
    this.requestRender();
  };

  private onHandlePointerUp = (event: PointerEvent): void => {
    if (!this.handleDragging) return;
    const ray = this.handleRayFromEvent(event);
    this.endHandleDrag(ray);
  };

  getModelWorldBounds(): { min: [number, number, number]; max: [number, number, number] } | null {
    if (!this.model) return null;
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model);
    if (box.isEmpty()) return null;
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  }

  /**
   * Model-space bounds of the loaded model — the same space refinement
   * regions persist in. Unions every face/edge vertex position and point-sprite
   * position directly from geometry, ignoring the root display rotation
   * (`upAxis: "z"`), explode-preview offsets and sprite sizes. Feeds the
   * refinement-region overlay's outside test so a region is never misread as
   * outside under z-up.
   */
  getModelSpaceBounds(): { min: [number, number, number]; max: [number, number, number] } | null {
    if (!this.model) return null;
    const box = new THREE.Box3();
    let matched = false;
    this.model.traverse((o) => {
      if (o instanceof THREE.Sprite) {
        if (o.userData.entityType !== "point") return;
        box.expandByPoint(o.position.clone());
        matched = true;
        return;
      }
      const geo = (o as unknown as { geometry?: THREE.BufferGeometry }).geometry;
      const pos = geo?.getAttribute("position") as THREE.BufferAttribute | undefined;
      if (!pos || pos.count === 0) return;
      // Only model geometry counts — overlays/helpers carry no entity tags
      // and must not stretch the bounds.
      const ud = (o.userData ?? {}) as { entityType?: string };
      if (ud.entityType !== "surface" && ud.entityType !== "line" && ud.entityType !== "mesh") return;
      for (let i = 0; i < pos.count; i++) {
        box.expandByPoint(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
      }
      matched = true;
    });
    if (!matched || box.isEmpty()) return null;
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  }

  /**
   * Renders translucent 3D overlays (sphere/box/cylinder) for `MeshOptions.refinementRegions`
   * as an unpickable scene sibling of `model`. Regions outside `modelBounds` are drawn dimmed.
   */
  setRefinementRegions(
    regions: readonly RefinementRegion[],
    selectedIndex: number | null,
    modelBounds: { min: [number, number, number]; max: [number, number, number] } | null
  ): void {
    if (this.refinementRegionGroup) {
      this.scene.remove(this.refinementRegionGroup);
      this.refinementRegionGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      this.refinementRegionGroup = null;
    }
    if (regions.length === 0) {
      this.requestRender();
      return;
    }
    const group = new THREE.Group();
    group.name = "refinementRegionsOverlay";
    // Regions persist in model mm; the model root itself is rotated for
    // display under `upAxis: "z"`, so the overlay — a scene sibling, never
    // picked — carries the same rotation to stay aligned with the model.
    group.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      const outside = modelBounds ? regionOutsideBounds(r, modelBounds.min, modelBounds.max) : false;
      const isSelected = selectedIndex === i;
      const color = outside ? 0x71717a : isSelected ? 0xff9f0a : 0x38bdf8;
      const fillOpacity = outside ? 0.08 : isSelected ? 0.28 : 0.16;
      const wireOpacity = outside ? 0.35 : isSelected ? 0.95 : 0.65;
      let geom: THREE.BufferGeometry;
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      if (r.kind === "sphere") {
        geom = new THREE.SphereGeometry(r.radius, 24, 16);
        pos.set(r.center[0], r.center[1], r.center[2]);
      } else if (r.kind === "box") {
        const dx = Math.max(1e-4, r.max[0] - r.min[0]);
        const dy = Math.max(1e-4, r.max[1] - r.min[1]);
        const dz = Math.max(1e-4, r.max[2] - r.min[2]);
        geom = new THREE.BoxGeometry(dx, dy, dz);
        pos.set((r.min[0] + r.max[0]) * 0.5, (r.min[1] + r.max[1]) * 0.5, (r.min[2] + r.max[2]) * 0.5);
      } else {
        const ax = new THREE.Vector3(r.axis[0], r.axis[1], r.axis[2]);
        const halfLen = ax.length();
        const height = Math.max(1e-4, halfLen * 2);
        geom = new THREE.CylinderGeometry(r.radius, r.radius, height, 24, 1);
        pos.set(r.center[0], r.center[1], r.center[2]);
        if (halfLen > 1e-6) {
          quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ax.normalize());
        }
      }
      const meshMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: fillOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geom, meshMat);
      mesh.position.copy(pos);
      mesh.quaternion.copy(quat);
      mesh.userData = { refinementRegionIndex: i, outside };
      const edges = new THREE.EdgesGeometry(geom);
      const wireMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: wireOpacity,
      });
      const wire = new THREE.LineSegments(edges, wireMat);
      wire.position.copy(pos);
      wire.quaternion.copy(quat);
      group.add(mesh, wire);
    }
    this.refinementRegionGroup = group;
    this.scene.add(group);
    this.requestRender();
  }

  // ── Measurement (display-only overlay, never an edit op, never persisted) ──

  /** Toggles measurement picking. Takes priority over `selectionMode` for a
   * click when both happen to be active — see `onSelectPointerUp`. */
  setMeasureMode(on: boolean): void {
    this.measureMode = on;
  }

  /** Registers the callback fired on every measurement raycast hit. */
  setOnMeasurePick(onPick: ((pick: MeasurementPick) => void) | null): void {
    this.onMeasurePick = onPick;
  }

  /** One-shot world-point pick for the Region fit panel's seed (the `fit_mesh_region` feature, interactive half).
   * Takes priority over `measureMode`/`selectionMode` for the next click only;
   * the caller disarms it by calling `setFitSeedPickHandler(null)` in the
   * callback. Reuses the same drag/gizmo guards as entity picking. */
  setFitSeedPickHandler(onPick: ((point: THREE.Vector3) => void) | null): void {
    this.onFitSeedPick = onPick;
  }

  /** Shows a single marker at `point` — an in-progress measurement's first pick(s). */
  showMeasurementMarker(point: THREE.Vector3): void {
    this.clearMeasurementOverlay();
    const marker = makeMeasureMarkerSprite();
    marker.position.copy(point);
    // Sprite scale defaults to 1 world unit — huge on a small (e.g. mm-scale)
    // model. Same proportional-to-model-radius sizing as point-mode vertex
    // sprites (`pointSpriteScale`, set in `frame()`), just a bit larger since
    // this marker is active pick feedback, not a passive vertex indicator.
    marker.scale.setScalar(this.pointSpriteScale * 3.0);
    this.measurementOverlay = marker;
    this.scene.add(marker);
    this.requestRender();
  }

  /**
   * Shows the completed measurement: an optional dimension-glyph group
   * between `linePoints` (2 points — distance/angle; arrowheads + witness
   * stubs from the pure `dimensionGlyph.ts` math, sized off the model's bbox
   * diagonal) plus a text label at `anchor`. Replaces (disposes) whatever
   * marker/overlay was showing before.
   *
   * `tone: "fail"` recolors the label frame — used by an out-of-tolerance
   * toleranced pin, whose stored facts stay untouched (the colour is a
   * presentation choice derived at render time).
   */
  showMeasurementOverlay(
    linePoints: THREE.Vector3[],
    anchor: THREE.Vector3,
    text: string,
    opts?: { tone?: "normal" | "fail" }
  ): void {
    this.clearMeasurementOverlay();
    const group = new THREE.Group();
    if (linePoints.length === 2) {
      const scale = this.getModelExtents()?.diagonal ?? linePoints[0].distanceTo(linePoints[1]);
      group.add(buildMeasureDimensionGroup(linePoints[0], linePoints[1], scale));
    }
    const label = makeMeasureLabelSprite(text, opts?.tone === "fail" ? measureFailColor() : undefined);
    label.position.copy(anchor);
    group.add(label);
    this.measurementOverlay = group;
    this.measurementLabel = label;
    this.scene.add(group);
    this.requestRender();
  }

  /**
   * Marks the centre of mass (Mass Properties' "Show in view"). `local` is in the
   * model's own frame, so it goes through `model.localToWorld` (the up-axis
   * rotation). Lives in the scene, not under `model`, so it is never picked; it
   * is independent of the measurement overlay and survives a measurement.
   */
  showCentreOfMassMarker(local: THREE.Vector3): void {
    this.clearCentreOfMassMarker();
    const marker = makeMeasureMarkerSprite();
    const world = local.clone();
    this.model?.updateMatrixWorld(true);
    this.model?.localToWorld(world);
    marker.position.copy(world);
    marker.scale.setScalar(this.pointSpriteScale * 3.0);
    this.centreOfMassMarker = marker;
    this.scene.add(marker);
    this.requestRender();
  }

  clearCentreOfMassMarker(): void {
    if (!this.centreOfMassMarker) return;
    this.scene.remove(this.centreOfMassMarker);
    disposeMeasureObject(this.centreOfMassMarker);
    this.centreOfMassMarker = null;
    this.requestRender();
  }

  /** World position of the centre-of-mass marker, or `null` — a test accessor. */
  getCentreOfMassMarkerWorld(): [number, number, number] | null {
    const m = this.centreOfMassMarker;
    return m ? [m.position.x, m.position.y, m.position.z] : null;
  }

  /** Disposes and removes the current measurement overlay (marker or line+label), if any. */
  clearMeasurementOverlay(): void {
    if (!this.measurementOverlay) return;
    this.scene.remove(this.measurementOverlay);
    disposeMeasureObject(this.measurementOverlay);
    this.measurementOverlay = null;
    this.measurementLabel = null;
    this.requestRender();
  }

  /**
   * Applies persistent per-part colours. Faces use their direct colour, else
   * their solid's colour, else the default; edges use their colour or default.
   * The base colour is stashed in `userData.baseColor` so the transient
   * selection highlight can restore it.
   */
  setEntityColors(map: EntityColorMap): void {
    this.lastEntityColors = map;
    this.model?.traverse((obj) => {
      const ud = obj.userData;
      if (obj instanceof THREE.Mesh && ud.entityType === "surface") {
        const hex = map.faces.get(ud.entityId) ?? map.solids.get(ud.groupId) ?? this.fileFaceColors?.get(ud.entityId);
        const mat = obj.material as THREE.MeshStandardMaterial;
        if (isNativeColor(mat)) {
          // A file-supplied colour (PLY vertex colours, OBJ .mtl): a Part
          // colour replaces it, no Part colour restores it — never the
          // palette default over the top.
          const partHex = hex ? new THREE.Color(hex).getHex() : undefined;
          applyNativeColor(mat, partHex);
          ud.baseColor = partHex ?? nativeBaseHex(mat);
        } else {
          const color = hex ? new THREE.Color(hex) : new THREE.Color(defaultFaceColor());
          ud.baseColor = color.getHex();
          mat.color.copy(color);
        }
      } else if (obj instanceof THREE.Line && ud.entityType === "line") {
        const hex = map.edges.get(ud.entityId);
        const color = hex ? new THREE.Color(hex) : new THREE.Color(defaultEdgeColor());
        ud.baseColor = color.getHex();
        (obj.material as THREE.LineBasicMaterial).color.copy(color);
      } else if (obj instanceof THREE.Sprite && ud.entityType === "point") {
        const hex = map.points.get(ud.entityId);
        const color = hex ? new THREE.Color(hex) : new THREE.Color(defaultPointColor());
        ud.baseColor = color.getHex();
        (obj.material as THREE.SpriteMaterial).color.copy(color);
      }
    });
    this.requestRender();
  }

  /** Colours a source file carries (STEP `STYLED_ITEM`s), keyed by `face-N`.
   * Lowest priority: a Part colour on the face or its solid wins. Display-only
   * — never persisted. `null` clears. */
  setFileFaceColors(colors: Map<string, number> | null): void {
    this.fileFaceColors = colors && colors.size > 0 ? colors : null;
    if (this.lastEntityColors) this.setEntityColors(this.lastEntityColors);
  }

  /** Highlights the transiently-selected entities over their base colours. */
  renderSelection(selected: SelectedEntity[]): void {
    // The tint's restore closures hold pre-selection values: drop them unrun
    // (every material is repainted below) and re-derive the tint afterwards.
    const hovered = this.lastHoverKey !== null ? this.hoverCandidates[this.hoverStep] : undefined;
    this.hoverTintRestore = [];
    const keys = new Set(selected.map((e) => `${e.entityType}:${e.entityId}`));
    this.model?.traverse((obj) => {
      const ud = obj.userData;
      if (obj instanceof THREE.Mesh && ud.entityType === "surface") {
        const on = keys.has(`surface:${ud.entityId}`) || keys.has(`volume:${ud.groupId}`);
        const mat = obj.material as THREE.Material;
        // Flat mode's MeshBasicMaterial has no `.emissive` (unlike the
        // standard shaded material) — fall back to the same direct-colour
        // swap technique edges/points already use for selection.
        if ("emissive" in mat) {
          const std = mat as THREE.MeshStandardMaterial;
          std.emissive.setHex(on ? selectionColor() : 0x000000);
          std.emissiveIntensity = on ? SELECTION_EMISSIVE : 1;
        } else {
          const base = (ud.baseColor as number | undefined) ?? defaultFaceColor();
          const c = (mat as THREE.MeshBasicMaterial).color.setHex(base);
          if (on) c.lerp(new THREE.Color(selectionColor()), SELECTION_FLAT_MIX);
        }
      } else if (obj instanceof THREE.Line && ud.entityType === "line") {
        const mat = obj.material as THREE.LineBasicMaterial;
        const base = (ud.baseColor as number | undefined) ?? defaultEdgeColor();
        mat.color.setHex(keys.has(`line:${ud.entityId}`) ? selectionColor() : base);
      } else if (obj instanceof THREE.Sprite && ud.entityType === "point") {
        const mat = obj.material as THREE.SpriteMaterial;
        const base = (ud.baseColor as number | undefined) ?? defaultPointColor();
        mat.color.setHex(keys.has(`point:${ud.entityId}`) ? selectionColor() : base);
      }
    });
    if (hovered) this.applyHoverTint(hovered);
    this.requestRender();
  }

  /**
   * Whether an entity currently exists in the loaded model — the "detached"
   * check for a persisted {@link Annotation} (roadmap "Persisted,
   * topology-anchored annotations", closed): its anchor ids are rebound
   * best-effort across topology-changing edits, and a genuinely-unresolved
   * one is dropped from its id arrays by the host, so a mesh-format source
   * with no rebind engine (or a race before the next rebind pass) is exactly
   * why the webview double-checks here rather than trusting the arrays are
   * always current.
   */
  hasEntity(entityType: EntityType, entityId: string): boolean {
    if (!this.model) return false;
    let found = false;
    this.model.traverse((obj) => {
      if (found) return;
      if (obj.userData.entityType === entityType && obj.userData.entityId === entityId) found = true;
    });
    return found;
  }

  /** Forces an immediate render of the current frame (used right before a
   * screenshot capture). Renders EVERY pane — in split mode a screenshot is
   * the whole grid (the roadmap's stated reading: the canvas is one surface);
   * in the default 1×1 layout that is exactly the single full-canvas view
   * `renderService.ts`'s headless harness captures. */
  render(): void {
    this.renderFrame();
  }

  /** Registers the Markup overlay's canvas so screenshots composite it in —
   * see `markupCanvas`'s doc comment. Pass `null` to stop compositing it
   * (not used today; the canvas is registered once at setup and left
   * registered, since an empty/untouched markup canvas composites as a
   * no-op transparent layer). */
  setMarkupCanvas(canvas: HTMLCanvasElement | null): void {
    this.markupCanvas = canvas;
  }

  setEntityLabelsCanvas(canvas: HTMLCanvasElement | null): void {
    this.entityLabelsCanvas = canvas;
  }

  getViewportCssSize(): { width: number; height: number } {
    return { width: this.container.clientWidth, height: this.container.clientHeight };
  }

  /**
   * Projects visible entities of `mode` to CSS-pixel label candidates in the
   * active pane, skipping entities hidden by Part visibility or occluded by
   * closer geometry via a camera-to-center raycast.
   */
  getEntityLabelCandidates(mode: EntityType, filterIds?: ReadonlySet<string>): EntityLabelCandidate[] {
    if (!this.model) return [];
    const rect = this.paneRects[this.focusedPane];
    if (!rect || rect.width <= 0 || rect.height <= 0) return [];
    const camera = this.activeCamera;
    this.model.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    const occluders: THREE.Mesh[] = [];
    this.model.traverseVisible((obj) => {
      if (obj instanceof THREE.Mesh && obj.userData?.entityType === "surface") {
        occluders.push(obj);
      }
    });

    const entries: Array<{ entityId: string; entityType: EntityType; center: THREE.Vector3; ownObj?: THREE.Object3D }> = [];
    const modelBox = new THREE.Box3().setFromObject(this.model);
    const diag = modelBox.isEmpty() ? 1 : modelBox.getSize(new THREE.Vector3()).length();
    const eps = Math.max(1e-4, diag * 0.015);

    if (mode === "volume") {
      const boxes = new Map<string, THREE.Box3>();
      for (const m of occluders) {
        const gid = m.userData?.groupId;
        if (typeof gid !== "string" || !gid) continue;
        if (filterIds && !filterIds.has(gid)) continue;
        let b = boxes.get(gid);
        if (!b) {
          b = new THREE.Box3();
          boxes.set(gid, b);
        }
        b.expandByObject(m);
      }
      for (const [gid, b] of boxes) {
        if (!b.isEmpty()) {
          entries.push({ entityId: gid, entityType: "volume", center: b.getCenter(new THREE.Vector3()) });
        }
      }
    } else {
      const targets = collectTargets(this.model, mode);
      const tmpBox = new THREE.Box3();
      for (const obj of targets) {
        const id = obj.userData?.entityId;
        if (typeof id !== "string" || !id) continue;
        if (filterIds && !filterIds.has(id)) continue;
        tmpBox.setFromObject(obj);
        if (tmpBox.isEmpty()) continue;
        entries.push({ entityId: id, entityType: mode, center: tmpBox.getCenter(new THREE.Vector3()), ownObj: obj });
      }
    }

    const raycaster = new THREE.Raycaster();
    const camPos = new THREE.Vector3();
    camera.getWorldPosition(camPos);
    const out: EntityLabelCandidate[] = [];

    for (const ent of entries) {
      const ndc = ent.center.clone().project(camera);
      if (ndc.z < -1 || ndc.z > 1 || Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) continue;
      if (occluders.length > 0) {
        const dir = ent.center.clone().sub(camPos);
        const dist = dir.length();
        if (dist > 1e-6) {
          raycaster.set(camPos, dir.normalize());
          raycaster.far = dist;
          const hits = raycaster.intersectObjects(occluders, false);
          if (hits.length > 0 && hits[0].distance < dist - eps) {
            const hitObj = hits[0].object;
            const sameEntity =
              (ent.ownObj && hitObj === ent.ownObj) ||
              (ent.entityType === "volume" && hitObj.userData?.groupId === ent.entityId);
            if (!sameEntity) continue;
          }
        }
      }
      out.push({
        entityId: ent.entityId,
        entityType: ent.entityType,
        x: rect.x + ((ndc.x + 1) * 0.5) * rect.width,
        y: rect.y + ((1 - ndc.y) * 0.5) * rect.height,
        depth: ndc.z,
      });
    }
    return out;
  }

  /**
   * Captures the current framebuffer — with the Markup annotation overlay
   * composited on top, if any strokes exist (`canvasComposite.ts`) — as a
   * base64 PNG (no `data:` prefix). Callers should call {@link render}
   * immediately before this to guarantee a fresh frame — the renderer has no
   * persistent `preserveDrawingBuffer`, so `toDataURL` reads whatever was
   * drawn most recently.
   */
  captureScreenshotBase64(): string {
    const withMarkup = compositeCanvas(this.renderer.domElement, this.markupCanvas);
    const merged = compositeCanvas(withMarkup, this.entityLabelsCanvas);
    const dataUrl = merged.toDataURL("image/png");
    return dataUrl.slice(dataUrl.indexOf(",") + 1);
  }

  /** Same as {@link captureScreenshotBase64} (markup composited in too), with
   * `label` burned into the top-left corner (`labelOverlay.ts`'s
   * `drawLabel`) — used by `renderViewRequest`'s handler for the headless
   * `render_snapshot` MCP tool, which returns several same-shaped images and
   * needs each one self-identifying. */
  captureLabeledScreenshotBase64(label: string): string {
    const withMarkup = compositeCanvas(this.renderer.domElement, this.markupCanvas);
    const merged = compositeCanvas(withMarkup, this.entityLabelsCanvas);
    const labeled = drawLabel(merged, label);
    const dataUrl = labeled.toDataURL("image/png");
    return dataUrl.slice(dataUrl.indexOf(",") + 1);
  }

  setWireframe(on: boolean): void {
    this.wireframe = on;
    this.applyWireframe();
    this.requestRender();
  }

  /** Flips the grid + world axis helpers, returning their new visibility so callers
   *  (the View ▾ menu's checkable item) can reflect it without tracking it. */
  toggleGrid(): boolean {
    const next = !this.grid.visible;
    this.grid.visible = next;
    this.axisLines.x.visible = next;
    this.axisLines.y.visible = next;
    this.axisLines.z.visible = next;
    this.requestRender();
    return next;
  }

  /** Sets only the ground grid visibility (individual Browser eye). */
  setGridVisible(visible: boolean): void {
    this.grid.visible = visible;
    this.requestRender();
  }

  /** Shows or hides one world axis (`x`, `y`, `z`) individually. */
  setAxisVisible(axis: "x" | "y" | "z", visible: boolean): void {
    this.axisLines[axis].visible = visible;
    this.requestRender();
  }

  isAxisVisible(axis: "x" | "y" | "z"): boolean {
    return this.axisLines[axis].visible;
  }

  /** Shows or hides one origin plane (`xy`, `xz`, `yz`) individually. */
  setOriginPlaneVisible(plane: "xy" | "xz" | "yz", visible: boolean): void {
    this.originPlaneMeshes[plane].visible = visible;
    this.requestRender();
  }

  isOriginPlaneVisible(plane: "xy" | "xz" | "yz"): boolean {
    return this.originPlaneMeshes[plane].visible;
  }

  /** Replaces the 3D construction-plane reference quads and coordinate triads from the current list. */
  setConstructionPlanes(
    planes: ReadonlyArray<{
      id: string;
      point: readonly [number, number, number];
      normal: readonly [number, number, number];
      coordType?: CoordSystemType;
      xAxis?: readonly [number, number, number];
      visible: boolean;
    }>
  ): void {
    this.clearObjectGroup(this.constructionPlanesGroup);
    this.constructionPlaneNodes.clear();
    this.constructionPlanesGroup.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    const zUnit = new THREE.Vector3(0, 0, 1);
    const triadLen = Math.max(this.lastModelRadius * 0.35, 1e-3);
    for (const p of planes) {
      const container = new THREE.Group();
      const quad = this.makePlaneQuad(0x38bdf8);
      quad.position.set(p.point[0], p.point[1], p.point[2]);
      const n = new THREE.Vector3(p.normal[0], p.normal[1], p.normal[2]);
      if (n.lengthSq() > 0) quad.quaternion.setFromUnitVectors(zUnit, n.normalize());
      quad.scale.setScalar(this.lastModelRadius);
      container.add(quad);

      const axes = coordSystemAxes({
        point: [p.point[0], p.point[1], p.point[2]],
        normal: [p.normal[0], p.normal[1], p.normal[2]],
        ...(p.xAxis ? { xAxis: [p.xAxis[0], p.xAxis[1], p.xAxis[2]] as [number, number, number] } : {}),
      });
      if (axes) {
        const origin = new THREE.Vector3(...axes.origin);
        const addAxis = (dir: [number, number, number], color: number) => {
          const end = origin.clone().addScaledVector(new THREE.Vector3(...dir), triadLen);
          const geom = new THREE.BufferGeometry().setFromPoints([origin, end]);
          const mat = new THREE.LineBasicMaterial({ color, depthTest: false });
          const line = new THREE.Line(geom, mat);
          line.renderOrder = 2;
          container.add(line);
        };
        addAxis(axes.xAxis, 0xef4444);
        addAxis(axes.yAxis, 0x22c55e);
        addAxis(axes.zAxis, 0x3b82f6);
      }

      container.visible = p.visible;
      this.constructionPlanesGroup.add(container);
      this.constructionPlaneNodes.set(p.id, container);
    }
    this.requestRender();
  }

  /** Shows or hides one construction plane quad by id without rebuilding. */
  setConstructionPlaneVisible(id: string, visible: boolean): void {
    const node = this.constructionPlaneNodes.get(id);
    if (!node) return;
    node.visible = visible;
    this.requestRender();
  }

  /**
   * Computes world-space centroid, area-weighted outward normal, surface area,
   * and screen pixel position for a surface entity id (`face-N`), or null if
   * not found/hidden. Used by Part role glyphs and the hover card.
   */
  getSurfaceGlyphAnchor(entityId: string): {
    position: [number, number, number];
    normal: [number, number, number];
    area: number;
    screenX: number;
    screenY: number;
  } | null {
    if (!this.model) return null;
    let foundMesh: THREE.Mesh | null = null;
    this.model.traverseVisible((obj) => {
      if (foundMesh) return;
      if ((obj as THREE.Mesh).isMesh && obj.userData?.entityId === entityId) {
        foundMesh = obj as THREE.Mesh;
      }
    });
    if (!foundMesh) return null;
    const mesh = foundMesh as THREE.Mesh;
    const posAttr = mesh.geometry?.getAttribute("position");
    if (!posAttr || posAttr.count < 3) return null;
    mesh.updateWorldMatrix(true, false);
    const index = mesh.geometry.getIndex();
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount === 0) return null;

    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const cross = new THREE.Vector3();
    const weightedCenter = new THREE.Vector3();
    const weightedNormal = new THREE.Vector3();
    let totalArea = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(posAttr, i0).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(posAttr, i1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(posAttr, i2).applyMatrix4(mesh.matrixWorld);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      cross.crossVectors(ab, ac);
      const area = 0.5 * cross.length();
      if (area <= 0) continue;
      totalArea += area;
      weightedCenter.addScaledVector(a.add(b).add(c).multiplyScalar(1 / 3), area);
      weightedNormal.add(cross);
    }
    if (totalArea <= 0) return null;
    weightedCenter.divideScalar(totalArea);
    if (weightedNormal.lengthSq() > 0) weightedNormal.normalize();
    else weightedNormal.set(0, 0, 1);

    const cam = this.activeCamera;
    const ndc = weightedCenter.clone().project(cam);
    const w = this.renderer.domElement.clientWidth || 1;
    const h = this.renderer.domElement.clientHeight || 1;
    const screenX = (ndc.x * 0.5 + 0.5) * w;
    const screenY = (-ndc.y * 0.5 + 0.5) * h;

    // Convert world-space center/normal into model-local space when upAxis === "z"
    // because `roleGlyphsGroup` carries the same `-Math.PI / 2` rotation as `model`.
    const localPos = weightedCenter.clone();
    const localNorm = weightedNormal.clone();
    if (this.upAxis === "z") {
      const inv = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
      localPos.applyQuaternion(inv);
      localNorm.applyQuaternion(inv);
    }

    return {
      position: [localPos.x, localPos.y, localPos.z],
      normal: [localNorm.x, localNorm.y, localNorm.z],
      area: totalArea,
      screenX,
      screenY,
    };
  }

  /** Replaces the non-pickable Part simulation role glyph overlay. */
  setRoleGlyphs(glyphs: readonly RoleGlyphSpec[]): void {
    this.clearObjectGroup(this.roleGlyphsGroup);
    this.roleGlyphsGroup.rotation.x = this.upAxis === "z" ? -Math.PI / 2 : 0;
    if (glyphs.length === 0) {
      this.requestRender();
      return;
    }
    const len = Math.max(this.lastModelRadius * 0.14, 1e-3);
    const head = len * 0.28;
    const zUnit = new THREE.Vector3(0, 0, 1);
    const noopRaycast = () => {};

    for (const g of glyphs) {
      const group = new THREE.Group();
      group.position.set(g.position[0], g.position[1], g.position[2]);
      const n = new THREE.Vector3(g.normal[0], g.normal[1], g.normal[2]);
      if (n.lengthSq() > 0) group.quaternion.setFromUnitVectors(zUnit, n.normalize());

      const mat = new THREE.LineBasicMaterial({ color: g.color, depthTest: false });
      const addSegs = (pts: THREE.Vector3[]) => {
        const geom = new THREE.BufferGeometry().setFromPoints(pts);
        const seg = new THREE.LineSegments(geom, mat);
        seg.renderOrder = 3;
        seg.raycast = noopRaycast;
        group.add(seg);
      };

      if (g.kind === "inward-arrow" || g.kind === "outward-arrow") {
        const dir = g.kind === "outward-arrow" ? 1 : -1;
        const tip = new THREE.Vector3(0, 0, dir > 0 ? len : 0);
        const tail = new THREE.Vector3(0, 0, dir > 0 ? 0 : len);
        const neck = tip.z - dir * head;
        addSegs([
          tail,
          tip,
          tip,
          new THREE.Vector3(head * 0.55, 0, neck),
          tip,
          new THREE.Vector3(-head * 0.55, 0, neck),
          tip,
          new THREE.Vector3(0, head * 0.55, neck),
          tip,
          new THREE.Vector3(0, -head * 0.55, neck),
        ]);
      } else if (g.kind === "support") {
        const r = len * 0.45;
        addSegs([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(-r, -r, -r),
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(r, -r, -r),
          new THREE.Vector3(-r, -r, -r),
          new THREE.Vector3(r, -r, -r),
          new THREE.Vector3(-r * 1.1, -r * 1.25, -r),
          new THREE.Vector3(r * 1.1, -r * 1.25, -r),
        ]);
      } else if (g.kind === "wall") {
        const r = len * 0.45;
        addSegs([
          new THREE.Vector3(-r, -r * 0.5, 0),
          new THREE.Vector3(r, -r * 0.5, 0),
          new THREE.Vector3(-r * 0.8, -r * 0.5, 0),
          new THREE.Vector3(-r, -r, 0),
          new THREE.Vector3(0, -r * 0.5, 0),
          new THREE.Vector3(-r * 0.2, -r, 0),
          new THREE.Vector3(r * 0.8, -r * 0.5, 0),
          new THREE.Vector3(r * 0.6, -r, 0),
        ]);
      } else if (g.kind === "symmetry") {
        const r = len * 0.45;
        addSegs([
          new THREE.Vector3(-r, r * 0.2, 0),
          new THREE.Vector3(r, r * 0.2, 0),
          new THREE.Vector3(-r, -r * 0.2, 0),
          new THREE.Vector3(r, -r * 0.2, 0),
        ]);
      } else {
        const r = len * 0.45;
        addSegs([
          new THREE.Vector3(0, r, 0),
          new THREE.Vector3(r, 0, 0),
          new THREE.Vector3(r, 0, 0),
          new THREE.Vector3(0, -r, 0),
          new THREE.Vector3(0, -r, 0),
          new THREE.Vector3(-r, 0, 0),
          new THREE.Vector3(-r, 0, 0),
          new THREE.Vector3(0, r, 0),
        ]);
      }

      group.raycast = noopRaycast;
      this.roleGlyphsGroup.add(group);
    }
    this.requestRender();
  }

  private makeAxes(): { group: THREE.Group; lines: Record<"x" | "y" | "z", THREE.Line> } {
    const group = new THREE.Group();
    const axis = (to: [number, number, number], color: number): THREE.Line => {
      const geom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(...to)]);
      const mat = new THREE.LineBasicMaterial({ color });
      const line = new THREE.Line(geom, mat);
      group.add(line);
      return line;
    };
    return {
      group,
      lines: {
        x: axis([1, 0, 0], 0xff0000),
        y: axis([0, 1, 0], 0x00ff00),
        z: axis([0, 0, 1], 0x0000ff),
      },
    };
  }

  private makeOriginPlanes(): { group: THREE.Group; planes: Record<"xy" | "xz" | "yz", THREE.Group> } {
    const group = new THREE.Group();
    const make = (color: number, rotX: number, rotY: number): THREE.Group => {
      const quad = this.makePlaneQuad(color);
      quad.rotation.set(rotX, rotY, 0);
      quad.visible = false;
      group.add(quad);
      return quad;
    };
    return {
      group,
      planes: {
        xy: make(0x4488ff, 0, 0),
        xz: make(0x44cc88, -Math.PI / 2, 0),
        yz: make(0xff6644, 0, Math.PI / 2),
      },
    };
  }

  private makePlaneQuad(color: number): THREE.Group {
    const g = new THREE.Group();
    const planeGeom = new THREE.PlaneGeometry(1.4, 1.4);
    const fill = new THREE.Mesh(
      planeGeom,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 2,
      })
    );
    const edgeGeom = new THREE.EdgesGeometry(planeGeom);
    const border = new THREE.LineSegments(
      edgeGeom,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 })
    );
    g.add(fill);
    g.add(border);
    return g;
  }

  private clearObjectGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    group.clear();
  }

  /** A grid at the current palette. Separate from the constructor because a
   * theme change must REBUILD it — `GridHelper` bakes its centre/division
   * colours into a vertex colour buffer, so there is no material colour to set. */
  private makeGrid(): THREE.GridHelper {
    return new THREE.GridHelper(10, 10, paletteColor("gridCenter"), paletteColor("gridDivision"));
  }

  /**
   * Re-reads the CSS palette and re-applies it to every scene surface that has
   * no other re-apply path. **The caller must follow this with
   * `main.ts`'s `refreshColors()`** — the same contract `setDisplayMode()`
   * already documents — which re-themes faces/edges/points/selection through
   * `setEntityColors()`/`renderSelection()` and, critically, leaves per-Part
   * colour swatches untouched (they win over the default by construction).
   *
   * Never re-theme by traversing materials and writing `mat.color` directly:
   * that WOULD overwrite a user's Part swatch.
   *
   * Deliberately does not re-tint the op-preview (`setOpPreview` lerps its tint
   * destructively at set-time, so the pre-tint colour is unrecoverable — and a
   * preview is transient, rebuilt on the next draft change) or the orientation
   * cube's R/G/B axis arrows (a universal CAD convention, not chrome).
   */
  applyTheme(): void {
    refreshPalette();

    if (!this.backgroundOverridden) {
      this.scene.background = new THREE.Color(paletteColor("background"));
    }

    this.hemiLight.color.setHex(paletteColor("lightSky"));
    this.hemiLight.groundColor.setHex(paletteColor("lightGround"));
    this.keyLight.color.setHex(paletteColor("lightKey"));

    // Rebuild, preserving the state `applyDefaults`/`toggleGrid`/`frame` own.
    const gridVisible = this.grid.visible;
    const gridScale = this.grid.scale.x;
    this.scene.remove(this.grid);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.grid = this.makeGrid();
    this.grid.visible = gridVisible;
    this.grid.scale.setScalar(gridScale);
    this.scene.add(this.grid);

    // Overlays built once at construction with no re-apply path of their own.
    this.meshOverlay?.traverse((obj) => {
      if (obj instanceof THREE.LineSegments) {
        (obj.material as THREE.LineBasicMaterial).color.setHex(paletteColor("meshWire"));
      } else if (obj instanceof THREE.Mesh) {
        // Multi-material, one entry per part group: only the trailing ungrouped
        // range uses the default colour, and `MeshElementGroup.color` is a real
        // per-part colour that must not be overwritten — so this repaints only
        // the materials still sitting at the OLD default.
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const mat = m as THREE.MeshBasicMaterial;
          if (mat.userData.themedDefault !== false) mat.color.setHex(paletteColor("mesh"));
        }
      }
    });
    this.worstElementsOverlay?.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        (obj.material as THREE.MeshBasicMaterial).color.setHex(paletteColor("worstElement"));
      }
    });
    this.constraintLinksOverlay?.traverse((obj) => {
      if (obj instanceof THREE.LineSegments) {
        (obj.material as THREE.LineBasicMaterial).color.setHex(paletteColor("constraintLink"));
      }
    });

    // Ghost lines and the clip cap are cheap, idempotent rebuilds.
    if (this.displayMode === "hiddenLines") this.buildHiddenLineGhosts();
    if (this.displayMode === "geometry") this.buildGeometryOverlay();
    if (this.clipCap) this.rebuildClipCap();

    this.requestRender();
  }

  isGridVisible(): boolean {
    return this.grid.visible;
  }

  private applyWireframe(): void {
    this.model?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material as (THREE.Material & { wireframe?: boolean }) | undefined;
      if (mat && "wireframe" in mat) mat.wireframe = this.wireframe;
    });
  }

  /** The Appearance panel's current display mode. */
  getDisplayMode(): DisplayMode {
    return this.displayMode;
  }

  /**
   * Switches the whole-model display mode (Shaded/Wireframe/X-Ray/Hidden
   * Lines/Flat) — session-only, like every other Appearance control. Colours
   * and the current selection highlight are NOT reapplied here (Flat mode's
   * material swap means the newly-active material starts at its default
   * colour/no-emissive-highlight) — callers MUST follow this with
   * `Viewer.setEntityColors()` + `Viewer.renderSelection()` (or `main.ts`'s
   * `refreshColors()`, which already does both) to restore them, exactly the
   * same "caller re-applies after a material-affecting change" contract
   * `setModel()` already relies on for parts/selection.
   */
  setDisplayMode(mode: DisplayMode): void {
    this.displayMode = mode;
    this.applyDisplayMode();
    this.requestRender();
  }

  /**
   * Re-derives every face/edge material property from `displayMode`:
   * - **Flat** swaps `mesh.material` to a lazily-built, cached unlit
   *   `MeshBasicMaterial` (`userData.flatMaterial`); every other mode swaps
   *   back to the original `userData.standardMaterial` (captured once, on
   *   this method's first run for a given mesh, from whatever `mesh.material`
   *   already is at that point — always the true original, since this runs
   *   from `setModel()` before any mode switch could have swapped it).
   * - **Wireframe** drives the existing `wireframe`/`applyWireframe()`
   *   primitive (also used standalone by `render_snapshot`'s per-call
   *   `wireframe` override — see `renderService.ts` — so it stays a public
   *   method, not inlined here).
   * - **X-Ray**'s extra translucency is folded into `highlightGroup()`'s
   *   existing `baseOpacity` composition (see its doc comment) via
   *   `displayOpacityFactor()`, rather than a separate opacity writer.
   * - **Hidden Lines** builds/tears down `hiddenLineGhosts` (see
   *   `buildHiddenLineGhosts()`'s doc comment for the layering trick).
   */
  private applyDisplayMode(): void {
    const flat = this.displayMode === "flat";
    const zebra = this.displayMode === "zebra";
    this.model?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.entityType !== "surface") return;
      if (!obj.userData.standardMaterial) obj.userData.standardMaterial = obj.material;
      const std = obj.userData.standardMaterial as THREE.MeshStandardMaterial;
      if (zebra) {
        // A clone of the standard material with a stripe term injected after
        // lighting: the colour stays in `color`/`userData.baseColor` (Part
        // colours untouched, never re-themed), emissive selection still works.
        if (!obj.userData.zebraMaterial) {
          const zm = std.clone();
          copyNativeColor(std, zm);
          zm.onBeforeCompile = (shader) => {
            shader.uniforms.uZebraCount = this.zebraUniforms.count;
            shader.uniforms.uZebraAxis = this.zebraUniforms.axis;
            shader.fragmentShader = shader.fragmentShader
              .replace("#include <common>", "#include <common>\nuniform float uZebraCount;\nuniform vec3 uZebraAxis;")
              .replace(
                "#include <dithering_fragment>",
                `#include <dithering_fragment>
{
  vec3 zv = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(-vViewPosition);
  vec3 zr = inverseTransformDirection(reflect(zv, normalize(normal)), viewMatrix);
  float zs = step(0.5, fract(dot(zr, uZebraAxis) * uZebraCount * 0.5 + 0.25));
  gl_FragColor.rgb = mix(gl_FragColor.rgb * 0.12, gl_FragColor.rgb, zs);
}`,
              );
          };
          zm.customProgramCacheKey = () => "cad-zebra";
          obj.userData.zebraMaterial = zm;
        }
        obj.material = obj.userData.zebraMaterial as THREE.MeshStandardMaterial;
        return;
      }
      if (!flat) {
        obj.material = std;
        return;
      }
      if (!obj.userData.flatMaterial) {
        const flatMat = new THREE.MeshBasicMaterial({
          color: std.color.getHex(),
          side: THREE.DoubleSide,
          vertexColors: std.vertexColors,
          map: std.map ?? null,
        });
        copyNativeColor(std, flatMat); // a native colour keeps toggling correctly in Flat
        obj.userData.flatMaterial = flatMat;
      }
      obj.material = obj.userData.flatMaterial as THREE.MeshBasicMaterial;
    });
    this.wireframe = this.displayMode === "wireframe";
    this.applyWireframe();
    this.applyOpacityBaseline();
    this.highlightGroups(this.highlightedGroupIds === null ? null : [...this.highlightedGroupIds]);
    this.applyClippingPlane();
    if (this.displayMode === "hiddenLines") this.buildHiddenLineGhosts();
    else this.clearHiddenLineGhosts();
    if (this.displayMode === "geometry") this.buildGeometryOverlay();
    else this.clearGeometryOverlay();
    this.applyGeometryPoints();
  }

  /** Shared uniforms of every zebra material; mutate, never replace. */
  private readonly zebraUniforms = {
    count: { value: ZEBRA_DEFAULT.count },
    axis: { value: new THREE.Vector3(0, 1, 0) },
  };
  private zebra: ZebraSettings = { ...ZEBRA_DEFAULT };

  getZebra(): ZebraSettings {
    return { ...this.zebra };
  }

  /** Stripe count/direction. Live: only uniforms change, so a drag stays smooth. */
  setZebra(z: ZebraSettings): void {
    this.zebra = { ...z };
    this.zebraUniforms.count.value = z.count;
    this.zebraUniforms.axis.value.set(z.axis === "x" ? 1 : 0, z.axis === "y" ? 1 : 0, z.axis === "z" ? 1 : 0);
    this.requestRender();
  }

  /** Geometry mode draws point markers larger and through solids; every other
   * mode restores the depth-tested `pointSpriteScale` size `frame()` set. */
  private applyGeometryPoints(): void {
    const geometry = this.displayMode === "geometry";
    this.model?.traverse((obj) => {
      if (!(obj instanceof THREE.Sprite) || obj.userData.entityType !== "point") return;
      obj.scale.setScalar(this.pointSpriteScale * (geometry ? GEOMETRY_POINT_SCALE : 1));
      const mat = obj.material as THREE.SpriteMaterial;
      mat.depthTest = !geometry;
      mat.needsUpdate = true;
      obj.renderOrder = geometry ? 10 : 0;
    });
  }

  /**
   * The Geometry display mode's skeletal overlay: every edge redrawn opaque
   * and through the faces (their fill is near-transparent here), plus one
   * bounding shell per solid in that solid's stable colour so volumes read as
   * distinct objects. Shares edge geometry with the real lines (dispose only
   * materials) and is a scene sibling of `model`, hence never picked.
   */
  private buildGeometryOverlay(): void {
    this.clearGeometryOverlay();
    if (!this.model) return;
    const group = new THREE.Group();
    const solidBoxes = new Map<string, THREE.Box3>();
    this.model.traverse((obj) => {
      if (obj instanceof THREE.Line && obj.userData.entityType === "line") {
        const mat = new THREE.LineBasicMaterial({
          color: paletteColor("geometryEdge"),
          depthTest: false,
          depthWrite: false,
        });
        const line = new THREE.Line(obj.geometry, mat);
        line.renderOrder = 5;
        group.add(line);
      } else if (obj instanceof THREE.Mesh && obj.userData.entityType === "surface") {
        const gid = String(obj.userData.groupId ?? "default");
        obj.geometry.computeBoundingBox();
        const bb = obj.geometry.boundingBox;
        if (!bb) return;
        const box = solidBoxes.get(gid) ?? new THREE.Box3().makeEmpty();
        box.union(bb);
        solidBoxes.set(gid, box);
      }
    });
    for (const [gid, box] of solidBoxes) {
      if (box.isEmpty()) continue;
      const shell = new THREE.Box3Helper(box, new THREE.Color(solidColor(solidIndexOf(gid))));
      const mat = shell.material as THREE.LineBasicMaterial;
      mat.depthTest = false;
      mat.transparent = true;
      mat.opacity = 0.6;
      shell.renderOrder = 4;
      shell.userData.geometryShell = gid;
      group.add(shell);
    }
    // Edge geometry is in model space; follow the model's up-axis rotation.
    group.position.copy(this.model.position);
    group.rotation.copy(this.model.rotation);
    group.scale.copy(this.model.scale);
    this.geometryOverlay = group;
    this.scene.add(group);
    this.applyClippingPlane();
  }

  private clearGeometryOverlay(): void {
    if (!this.geometryOverlay) return;
    this.scene.remove(this.geometryOverlay);
    this.geometryOverlay.traverse((obj) => {
      // Edge geometry is shared with the real lines — dispose materials (and
      // the shells' own geometry, which is not shared) only.
      if (obj.userData.geometryShell !== undefined) (obj as THREE.Mesh).geometry?.dispose();
      const mat = (obj as THREE.Line).material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.geometryOverlay = null;
  }

  /** Test/diagnostic accessor: how many edge lines and solid shells the Geometry overlay holds. */
  getGeometryOverlayCounts(): { edges: number; shells: number } {
    let edges = 0, shells = 0;
    this.geometryOverlay?.children.forEach((c) => {
      if (c.userData.geometryShell !== undefined) shells++;
      else edges++;
    });
    return { edges, shells };
  }

  /** X-Ray's extra opacity multiplier, composed into `highlightGroup()`'s
   * `baseOpacity` formula — see `setDisplayMode()`'s doc comment. */
  private displayOpacityFactor(): number {
    if (this.displayMode === "geometry") return GEOMETRY_FACE_OPACITY;
    return this.displayMode === "xray" ? 0.35 : 1;
  }

  /**
   * Hidden-lines-visible: a dimmed, always-visible-through-solids copy of
   * every edge line, layered so real geometry naturally produces the correct
   * "crisp where visible, faint where hidden" look with NO per-pixel
   * occlusion logic of our own:
   * - Ghosts share their real counterpart's geometry (never their own —
   *   nothing here disposes it) and use `transparent: true`, which three.js
   *   always renders in a separate pass strictly AFTER every opaque object
   *   (faces, and the real, depth-tested edges) — so a ghost is guaranteed to
   *   paint (faintly) over an already-fully-rendered frame, everywhere its
   *   line passes, regardless of true 3D depth.
   * - The real edge (unchanged, depth-tested, drawn in the opaque pass) then
   *   already correctly painted a full-strength line at every screen pixel
   *   where it is genuinely unoccluded — since the ghost pass runs after,
   *   the crisp real line was already down first there's nothing on top of
   *   it, so it stays visually dominant even though the ghost technically
   *   also draws a faint tint there.
   * - `depthTest: false` is what lets the ghost paint through occluding
   *   faces at all; `depthWrite: false` keeps it from perturbing the depth
   *   buffer for anything rendered after it.
   * A scene sibling of `model` (never a child, same pattern as
   * `meshOverlay`/`measurementOverlay`) so it's excluded from picking
   * (`collectTargets` only ever traverses `this.model`) with no extra
   * `raycast` override needed.
   */
  private buildHiddenLineGhosts(): void {
    this.clearHiddenLineGhosts();
    if (!this.model) return;
    const group = new THREE.Group();
    this.model.traverse((obj) => {
      if (obj instanceof THREE.Line && obj.userData.entityType === "line") {
        const ghostMaterial = new THREE.LineBasicMaterial({
          color: paletteColor("hiddenLineGhost"),
          transparent: true,
          opacity: 0.35,
          depthTest: false,
          depthWrite: false,
        });
        group.add(new THREE.Line(obj.geometry, ghostMaterial));
      }
    });
    this.hiddenLineGhosts = group;
    this.scene.add(group);
    this.applyClippingPlane(); // fresh ghost materials carry no clipping state yet
  }

  private clearHiddenLineGhosts(): void {
    if (!this.hiddenLineGhosts) return;
    this.scene.remove(this.hiddenLineGhosts);
    this.hiddenLineGhosts.traverse((obj) => {
      // Ghost geometry is SHARED with the real edge line — never dispose it here.
      const mat = (obj as THREE.Line).material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.hiddenLineGhosts = null;
  }

  dispose(): void {
    window.removeEventListener("resize", this.onResize);
    this.renderer.domElement.removeEventListener("pointerdown", this.onGatePointerDown, true);
    this.renderer.domElement.removeEventListener("wheel", this.onGateWheel, { capture: true });
    this.renderer.domElement.removeEventListener("wheel", this.onTouchpadWheel, { capture: true });
    this.renderer.domElement.removeEventListener("pointerdown", this.onGizmoPointerDown, true);
    this.renderer.domElement.removeEventListener("wheel", this.onCancelViewAnimation, true);
    this.cancelViewAnimation();
    this.renderer.domElement.removeEventListener("pointerdown", this.onHandlePointerDown, true);
    this.renderer.domElement.removeEventListener("pointermove", this.onHandlePointerMove);
    this.renderer.domElement.removeEventListener("pointerup", this.onHandlePointerUp);
    this.renderer.domElement.removeEventListener("pointercancel", this.onHandlePointerUp);
    this.renderer.domElement.removeEventListener("pointerdown", this.onSketchPointerDown, true);
    this.renderer.domElement.removeEventListener("pointermove", this.onSketchPointerMove, true);
    this.renderer.domElement.removeEventListener("pointerup", this.onSketchPointerUp, true);
    this.renderer.domElement.removeEventListener("pointercancel", this.onSketchPointerUp, true);
    this.renderer.domElement.removeEventListener("pointerdown", this.onSelectPointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this.onSelectPointerUp);
    this.renderer.domElement.removeEventListener("pointermove", this.onHoverPointerMove);
    this.renderer.domElement.removeEventListener("pointerleave", this.onHoverPointerLeave);
    this.renderer.domElement.removeEventListener("contextmenu", this.onCanvasContextMenu);
    this.clearReferenceUnderlay();
    this.setSketchPreview([], []);
    this.renderScheduler.cancel();
    this.gizmo.dispose();
    this.clearModel();
    this.clearObjectGroup(this.axes);
    this.clearObjectGroup(this.originPlanesGroup);
    this.clearObjectGroup(this.constructionPlanesGroup);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    for (const pane of this.panes) pane.controls.dispose();
    this.transformControls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private onResize = (): void => {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    this.renderer.setSize(width, height);
    // Per-pane aspects from each pane's own rect (a quadrant's aspect differs
    // from the container's) — the split-view generalization of the old
    // single-pair resize. Also refreshes the transform gizmo's viewport,
    // whose rect moved with the resize.
    this.paneRects = computePaneRects(this.layout, width, height);
    for (let i = 0; i < this.panes.length; i++) {
      this.applyPaneAspect(i);
      this.applySpeedCompensation(this.panes[i], this.paneRects[i]);
    }
    this.syncTransformControlsToFocus();
    this.requestRender();
  };

  /**
   * Public alias for the window-resize path, for resizes that are NOT window
   * resizes: a sidebar drag changes `#app`'s box without firing one, so
   * `main.ts`'s sidebar-resizer callback calls this instead. Running the full
   * private path is the point — grid scale/pick threshold derive from MODEL
   * extents (untouched), but renderer size, pane rects, and the gizmo
   * viewport all follow the container's real geometry.
   */
  notifyResize(): void {
    this.onResize();
  }

  /**
   * The split-view pane gate — a capture-phase `pointerdown`/`wheel` listener
   * that runs BEFORE OrbitControls' bubble-phase handlers (verified against
   * the installed `OrbitControls.js`: its `_onPointerDown` first line is
   * `if (this.enabled === false) return;`, and its listeners are registered
   * bubble-phase on the canvas). It computes which pane the pointer is over
   * and enables ONLY that pane's controls before any of them can react, so
   * N coexisting instances never all drive the same drag; a `pointerdown`
   * additionally moves focus there. Registered before the cube's own capture
   * listener so focus is current by the time the cube hit-test runs.
   */
  private onGatePointerDown = (event: PointerEvent): void => {
    this.gateToPane(event.clientX, event.clientY, true);
  };

  private onGateWheel = (event: WheelEvent): void => {
    this.gateToPane(event.clientX, event.clientY, false);
  };

  /**
   * `touchpad` preset: a two-finger scroll (a wheel event without Ctrl) pans the pane under the
   * pointer, moving camera and target together along the camera's own axes so the scene follows
   * the fingers. A pinch (Ctrl-wheel) is left to OrbitControls, which zooms it. Does nothing
   * under any other preset, where the wheel zooms.
   */
  private onTouchpadWheel = (event: WheelEvent): void => {
    if (wheelBehaviourOf(this.navigationPreset) !== "pan" || event.ctrlKey) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const index = paneAtPoint(this.paneRects, event.clientX - rect.left, event.clientY - rect.top);
    if (index < 0) return;
    event.preventDefault();
    event.stopImmediatePropagation(); // OrbitControls must not also dolly
    const pane = this.panes[index];
    const cam = pane.active;
    const target = pane.controls.target;
    const worldHeight =
      cam instanceof THREE.PerspectiveCamera
        ? 2 * cam.position.distanceTo(target) * Math.tan((cam.fov * Math.PI) / 360)
        : (cam.top - cam.bottom) / cam.zoom;
    const { right, up } = wheelPanOffset(event.deltaX, event.deltaY, event.deltaMode, worldHeight, this.paneRects[index].height);
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const delta = new THREE.Vector3(e[0] * right + e[4] * up, e[1] * right + e[5] * up, e[2] * right + e[6] * up);
    cam.position.add(delta);
    target.add(delta);
    pane.controls.update();
    this.requestRender();
  };

  private gateToPane(clientX: number, clientY: number, updateFocus: boolean): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const index = paneAtPoint(this.paneRects, clientX - rect.left, clientY - rect.top);
    if (index < 0) return;
    if (updateFocus) this.setFocusedPane(index);
    for (let i = 0; i < this.panes.length; i++) {
      this.panes[i].controls.enabled = i === index;
    }
  }

  /**
   * The one shared frame routine — used by both the animation loop and the
   * forced `render()` before captures. Draws every pane of the current
   * layout into its scissored region of the single canvas (the invariant
   * `orientationCube.ts` established: exactly one WebGL context — panes are
   * `setViewport`/`setScissor` regions, not contexts), then overlays the
   * orientation cube into the focused pane's corner. With the scissor test
   * enabled, each pane's `render()` clears color+depth+STENCIL within its
   * own region before drawing — which is also what keeps the clip-cap's
   * stencil marking isolated per pane (a pane's cap evaluation can never see
   * another pane's stencil values, and the gizmo overlay's depth-only clear
   * below never disturbs stencil).
   */
  private renderFrame(): void {
    const el = this.renderer.domElement;
    const cssW = el.clientWidth;
    const cssH = el.clientHeight;
    this.renderer.setScissorTest(true);
    for (let i = 0; i < this.panes.length; i++) {
      const pane = this.panes[i];
      pane.controls.update();
      // The measurement label is ONE shared sprite but its on-screen size is
      // camera-dependent — rescale it for whichever pane is about to render
      // (each pass recomputes it; the last pane's value simply lingers until
      // the next frame, invisible between passes).
      if (this.measurementLabel) this.rescaleMeasurementLabel(pane.active);
      const rect = this.paneRects[i];
      const vp = glViewportForPane(rect, cssH);
      this.renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      this.renderer.setScissor(vp.x, vp.y, vp.width, vp.height);
      this.renderer.render(this.scene, pane.active);
    }
    this.renderGizmo();
  }

  /** Constant on-screen label size regardless of zoom — recomputed per pane
   * per frame (unlike the point-sprite scale in `framePane()`, which only
   * updates on fit/reset), since a label specifically needs to stay legible
   * while continuously zooming. Under orthographic projection apparent size
   * is NOT distance-dependent (unlike perspective), so the scale instead
   * derives from the current frustum height / zoom. */
  private rescaleMeasurementLabel(camera: ViewerCamera): void {
    if (!this.measurementLabel) return;
    const s = camera instanceof THREE.OrthographicCamera
      ? ((camera.top - camera.bottom) / camera.zoom) * 0.06
      : camera.position.distanceTo(this.measurementLabel.position) * 0.06;
    this.measurementLabel.scale.set(s, s * 0.25, 1); // 4:1 label aspect ratio
  }

  /** Draws the orientation gizmo into the FOCUSED pane's top-left corner via
   * a scissor viewport. One cube total (not one per pane): its hit-test
   * (`onGizmoPointerDown`) is scoped to the same focused-pane square, so
   * what you see and what you can click always agree. */
  private renderGizmo(): void {
    const el = this.renderer.domElement;
    const cssW = el.clientWidth;
    const cssH = el.clientHeight;
    const s = this.gizmoSize;
    const m = this.gizmoMargin;
    const paneRect = this.paneRects[this.focusedPane];

    this.gizmo.syncCamera(this.getViewDirection(), this.getCameraUp());

    // The cube square's top-left corner, offset inside the focused pane.
    const x = paneRect.x + m;
    // GL viewport origin is bottom-left → the pane's top edge is at
    // cssH - paneRect.y; step down one margin + size from there.
    const y = cssH - paneRect.y - m - s;
    this.renderer.setViewport(x, y, s, s);
    this.renderer.setScissor(x, y, s, s);
    this.renderer.setScissorTest(true);
    // Overlay on the scene: clear only depth in this region, keep the scene's colors.
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.gizmo.scene, this.gizmo.viewCamera);
    this.renderer.autoClear = prevAutoClear;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, cssW, cssH);
    this.renderer.setScissor(0, 0, cssW, cssH);
  }

  private onSelectPointerDown = (event: PointerEvent): void => {
    if (this.transformControls.dragging) return; // the gizmo owns this pointer interaction
    if (this.handleDragging) return; // the parameter handle (5.5) owns this drag
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    // Touch/pen long-press (roadmap 5.10): a stationary 500 ms hold opens the
    // same context menu as right-click. Mouse pointers keep the real
    // `contextmenu` path. Movement past 10px or release cancels (below).
    if ((event.pointerType === "touch" || event.pointerType === "pen") && this.onContextMenu) {
      const startX = event.clientX;
      const startY = event.clientY;
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        this.longPressFired = true;
        this.onCanvasContextMenu({ clientX: startX, clientY: startY, preventDefault: () => undefined } as MouseEvent);
      }, 500);
    }
  };

  private onLongPressMove = (event: PointerEvent): void => {
    if (!this.longPressTimer || !this.pointerDownPos) return;
    if (Math.hypot(event.clientX - this.pointerDownPos.x, event.clientY - this.pointerDownPos.y) > 10) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  };

  private cancelLongPress = (): void => {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  };

  private onSelectPointerUp = (event: PointerEvent): void => {
    this.cancelLongPress();
    if (this.longPressFired) {
      this.longPressFired = false;
      this.pointerDownPos = null;
      return; // the long-press already opened the menu; don't also pick
    }
    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    if (this.transformControls.dragging) return; // ditto — a gizmo drag-release must never also pick an entity
    // `onFitSeedPick` is a one-shot capture that must work with selection and
    // measure modes both off (the normal state) — it is NOT a selection mode.
    if (!down || (!this.measureMode && this.selectionMode === null && !this.onFitSeedPick) || !this.model) return;
    // Ignore drags (orbit/pan) — only a near-stationary click selects.
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    // Pick in the pane UNDER THE POINTER (pane-relative NDC, that pane's own
    // camera) — a click both focuses (the capture gate did that already) and
    // picks in the same pane, so the two always agree.
    const index = paneAtPoint(this.paneRects, cssX, cssY);
    if (index < 0) return;
    const ndc = ndcInPane(this.paneRects[index], cssX, cssY);
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.panes[index].active);
    this.raycaster.params.Line.threshold = this.pickThreshold;

    if (this.onFitSeedPick) {
      const targets = collectMeasureTargets(this.model);
      const hits = this.raycaster.intersectObjects(targets, false);
      for (const h of hits) {
        this.onFitSeedPick(h.point.clone());
        return;
      }
      return;
    }

    // Measurement takes priority for this click over the normal Parts/Edits
    // selection pick — the two are deliberately independent modes, but a
    // single click can only feed one of them.
    if (this.measureMode) {
      const targets = collectMeasureTargets(this.model);
      const hits = this.raycaster.intersectObjects(targets, false);
      for (const h of hits) {
        const r = resolveMeasurePick(h.object.userData);
        if (r) {
          this.onMeasurePick?.(this.buildMeasurementPick(h, r));
          return;
        }
      }
      return;
    }

    if (this.selectionMode === null) return; // guaranteed non-null by the guard above, but keeps TS narrowing honest
    const targets = collectTargets(this.model, this.selectionMode);
    const hits = this.raycaster.intersectObjects(targets, false);
    const cands = distinctPicks(hits, this.selectionMode);
    if (cands.length > 0) {
      // A stepped hover applies only to the SAME stack of entities it was stepped in.
      const step = candidateSignature(cands) === this.hoverSignature ? this.hoverStep : 0;
      this.hoverStep = 0;
      this.onEntityPick?.(cands[step] ?? cands[0], event.shiftKey);
      return;
    }
    this.onEmptyPick?.();
  };

  /**
   * Builds a {@link MeasurementPick} from a raycast intersection: the
   * world-space hit point (discarded by the normal `onEntityPick` path, but
   * exactly what a distance/angle measurement needs) plus, when applicable to
   * the picked entity kind, a world-space direction (face normal via the
   * intersection's local-space `face.normal` + normal matrix, or edge tangent
   * from the two polyline points straddling the hit) and the picked edge's
   * full world-space polyline (for edge length / radius).
   */
  private buildMeasurementPick(h: THREE.Intersection, r: PickResult): MeasurementPick {
    const point: [number, number, number] = [h.point.x, h.point.y, h.point.z];
    let direction: [number, number, number] | null = null;
    let polyline: Float32Array | null = null;

    if (r.entityType === "surface" && h.face) {
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld);
      const n = h.face.normal.clone().applyMatrix3(normalMatrix).normalize();
      direction = [n.x, n.y, n.z];
    } else if (r.entityType === "line") {
      const line = h.object as THREE.Line;
      const pos = line.geometry.getAttribute("position");
      const world = new Float32Array(pos.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(line.matrixWorld);
        world[i * 3] = v.x;
        world[i * 3 + 1] = v.y;
        world[i * 3 + 2] = v.z;
      }
      polyline = world;

      if (typeof h.index === "number" && pos.count >= 2) {
        const i0 = Math.max(0, Math.min(h.index, pos.count - 2));
        const a = new THREE.Vector3(world[i0 * 3], world[i0 * 3 + 1], world[i0 * 3 + 2]);
        const b = new THREE.Vector3(world[(i0 + 1) * 3], world[(i0 + 1) * 3 + 1], world[(i0 + 1) * 3 + 2]);
        const t = b.clone().sub(a).normalize();
        direction = [t.x, t.y, t.z];
      }
    }

    return { point, entityType: r.entityType, entityId: r.entityId, direction, polyline };
  }

  private viewAnimation = 0;
  private readonly onCancelViewAnimation = (): void => this.cancelViewAnimation();

  /** Stops a running cube-driven camera animation, leaving the camera where it is. */
  cancelViewAnimation(): void {
    if (this.viewAnimation) cancelAnimationFrame(this.viewAnimation);
    this.viewAnimation = 0;
  }

  /**
   * Eases the camera from its current view direction (or up vector) to `dir`
   * (or `up`) over a short, fixed time instead of jumping. Each frame goes
   * through the same `setViewDirection`/`setCameraUp` a jump used, so view
   * persistence, linked panes and on-demand rendering behave as before. Any
   * new pointer or wheel input cancels it; reduced-motion users get the jump.
   */
  animateCamera(dir: THREE.Vector3 | null, up: THREE.Vector3 | null, durationMs = 350): void {
    this.cancelViewAnimation();
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = dir ? this.getViewDirection() : this.getCameraUp().normalize();
    const to = (dir ?? up!).clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(from, to);
    const identity = new THREE.Quaternion();
    const apply = (v: THREE.Vector3): void => (dir ? this.setViewDirection(v) : this.setCameraUp(v));
    if (reduced || durationMs <= 0 || q.angleTo(identity) < 1e-4) {
      apply(to);
      return;
    }
    const t0 = performance.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - t0) / durationMs);
      const eased = t * t * (3 - 2 * t);
      if (t >= 1) {
        this.viewAnimation = 0;
        apply(to);
        return;
      }
      apply(from.clone().applyQuaternion(identity.clone().slerp(q, eased)));
      this.viewAnimation = requestAnimationFrame(step);
    };
    this.viewAnimation = requestAnimationFrame(step);
  }

  private onGizmoPointerDown = (event: PointerEvent): void => {
    this.cancelViewAnimation();
    const rect = this.renderer.domElement.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    // The cube lives in the FOCUSED pane's top-left corner (the same square
    // `renderGizmo` draws it in) — clicks elsewhere never reach the pick.
    const paneRect = this.paneRects[this.focusedPane];
    const s = this.gizmoSize;
    const m = this.gizmoMargin;
    const gx = paneRect.x + m;
    const gy = paneRect.y + m;
    if (cssX < gx || cssX > gx + s || cssY < gy || cssY > gy + s) return;

    const ndcX = ((cssX - gx) / s) * 2 - 1;
    const ndcY = 1 - ((cssY - gy) / s) * 2;
    this.gizmo.syncCamera(this.getViewDirection(), this.getCameraUp());
    const view = this.gizmo.pick(ndcX, ndcY);
    if (view) {
      if (view.up) this.animateCamera(null, new THREE.Vector3(...view.up));
      else this.animateCamera(new THREE.Vector3(...view.direction), null);
      // Stop OrbitControls (a listener on the same element) from also reacting.
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  };
}

/** Moved to `meshObject.ts` (shared with the headless mesh-edit bake); re-exported for existing callers. */
export { meshFromGeometry } from "./meshObject";
