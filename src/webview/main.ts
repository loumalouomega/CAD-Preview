import { simulationEditor } from "../../../problemtypes/cad/editor.js";
import { setupPanelNavigation } from "kkss-common/panelNavigation";
import { pipeTableErrorText, readPipeTable } from "../pipeTable";
import { planPipeTee } from "../pipeTee";
import * as THREE from "three";
import { isKernelFailureMessage } from "../issueDraft";
import { Viewer } from "./viewer";
import { refreshPalette } from "./palette";
import { allCatalogEntries, buildEntityReferenceIndex, describeOp, QUERYABLE_PANEL_FORMS } from "./opCatalog";
import { BrowserPanel } from "./browserPanel";
import { buildBrowser, parseRowId, splitSketches, type BrowserGroup } from "./browserTree";
import { hoverContent, inspectorContent, summaryLine } from "./entityExplain";
import { formatEntityReferences, producingBucketFor } from "./entityReference";
import { UI_GLYPHS } from "../uiGlyphs";
import { isTextEntryTarget, viewForKey } from "../viewShortcuts";
import { MacrosPanel } from "./macrosPanel";
import { growSurfaceFacets, selectionGroupsFor } from "./selectionGroups";
import { declutterEntityLabels, renderEntityLabelsCanvas } from "./entityLabels";
import { declutterRoleGlyphs, type RoleGlyphCandidate } from "./roleGlyphs";
import { applyGizmoDeltaToRegion, regionCenter, modelToWorldVector, worldToModelVector, worldScaleToModelScale } from "./refinementRegionGizmos";
import { loadMeshFromUrl } from "./meshLoaders";
import { tagMeshEntities } from "./meshObject";
import { COMPARABLE_MESH_FORMATS, type CadFormat, type MeshParseFormat } from "../fileRouter";
import { bomTsv } from "../bomExport";
import { holeTableTsv } from "../holeTable";
import { exportModel } from "./meshExporters";
import { buildGroupFromEncoded, buildFEMesh, buildWorstElementsHighlight, buildColorFieldOverlay, buildConstraintLinks, buildFileConstraintLinks } from "./geometryBuilder";
import { crossedTetFaces } from "../crinkleCut";
import { computeDraftHeatmap, computeThicknessHeatmap } from "../analysisHeatmap";
import { viridisCssGradientStops } from "./colorMap";
import { splitMeshesIntoFacets } from "./meshFacets";
import { prepareCadCoreWeb, CAD_CORE_MIN_WORK } from "../cadCoreWasm";
import { parseSvgDocument, svgSubpathsToPolylineOps } from "../svgImport";
import { parseDxf } from "../dxfImport";
import { NacaDialog } from "./nacaDialog";
import { averageFaceNormal, classifyWingFaces, type WingFaceFact } from "../wingFromSections";
import { TreePanel } from "./treePanel";
import { PartsModel, PALETTE } from "./partsModel";
import { PartsPanel } from "./partsPanel";
import { LayersModel } from "./layersModel";
import { LayersPanel } from "./layersPanel";
import { lockedOperandForOp } from "../layersSidecar";
import { CommandBar } from "./commandBar";
import { CommandPalette } from "./commandPalette";
import { setupRibbon, type RibbonHandle } from "./ribbonStrip";
import { DEFAULT_RIBBON_TAB, sanitizeRibbonTab } from "./ribbonTabs";
import type { CommandRow, SelectionIds } from "../opCommands";
import { readSymbol, symbolLabel, symbolText, WELD_TYPES, type DrawingSymbol, type SymbolTool } from "../drawingSymbols";
import { AnnotationsModel } from "./annotationsModel";
import { PlanesModel } from "./planesModel";
import { coordSystemAxes, transformPointToSystem } from "../planeFrame";
import type { CoordSystemType } from "../protocol";
import { TOOLBAR_ICONS } from "../toolbarIcons";
import { EditsModel } from "./editsModel";
import { findCoincidentPoint } from "../coincidentPoint";
import { EditsPanel, type TransformDraft, type FeatureDraft, type ModifyDraft, type PrimitiveDraft, type HoleDraft, type ProfileDraft, type WireframeDraft, type AlignDraft, type PatternDraft } from "./editsPanel";
import { OpPreviewScheduler } from "./opPreviewScheduler";
import { draftBucketFor, bandFaceIds, previewBandLegend, tintDisplayName } from "./opPreviewBands";
import { applySpaceMouseInput } from "./spaceMouseDispatch";
import { sanitizeSpaceMouseMessage } from "../spaceMouseReports";
import type { PanelOpId } from "./opCatalog";
import { VariablesModel } from "./variablesModel";
import { ConfigurationsModel } from "./configurationsModel";
import { ConfigTablePanel } from "./configTablePanel";
import { evaluateEffective, applySuppression, findConfiguration } from "../configurations";
import { VariablesPanel } from "./variablesPanel";
import { collectVariableUsage, type VariableUsage } from "../variableUsage";
import { evaluateVariables, resolveEditOps, dimensionIssues, parseVariablesCsv, parseVariablesJson, describeVariableImport, serializeVariablesCsv, serializeVariablesJson, promoteField, type ParamVariable, type VariableImportResult } from "../editVariables";
import { mergeCarriedParts } from "../partsRevision";
import { isBlendOp, takeBlendSize, type BlendSize } from "../blendSize";
import { PartsRevisionPanel } from "./partsRevisionPanel";
import { isZip } from "../fcstd";
import { FCSTD_VARIABLES_NOTE, parseVariablesFcstd } from "../fcstdVariables";
import { replayTail } from "../editsSidecar";
import { resolvePlaneRefs } from "../planeRefs";
import { parseFieldPath, setNumericField, getNumericField } from "../paramExpr";
import { annotatedLabelText, evaluateToleranceBand, type AnnotatedTolerance } from "../toleranceBand";
import { isoFitLimits } from "../isoFits";
import { MeshingModel } from "./meshingModel";
import { MeshingPanel } from "./meshingPanel";
import { MassPropertiesPanel, type MassPropertiesDisplay } from "./massPropertiesPanel";
import { AssemblyPanel } from "./assemblyPanel";
import { RulesPanel } from "./rulesPanel";
import { ClashPanel, type ClashPairDisplay, type InterfacePairDisplay } from "./clashPanel";
import { MeshHealthPanel } from "./meshHealthPanel";
import { RepairPanel } from "./repairPanel";
import { BrepHealthPanel } from "./brepHealthPanel";
import { SurfaceToolsPanel } from "./surfaceToolsPanel";
import { RegionFitPanel } from "./regionFitPanel";
import { PrimitivePanel } from "./primitivePanel";
import { ScadCustomizerPanel } from "./scadCustomizerPanel";
import type { ScadParameter, ScadValue } from "../scadParams";
import { PassagesPanel } from "./passagesPanel";
import { SmallFeaturesPanel } from "./smallFeaturesPanel";
import { FeatureSizesPanel } from "./featureSizesPanel";
import { PrintabilityPanel } from "./printabilityPanel";
import { DraftPanel } from "./draftPanel";
import { CurvaturePanel, type CurvatureFaceFact, type CurvatureField } from "./curvaturePanel";
import { SketchPanel, type SketchDrawTool } from "./sketchPanel";
import { SheetMetalPanel } from "./sheetMetalPanel";
import { SymmetryPanel } from "./symmetryPanel";
import { emitPrimitiveOps } from "../primitiveEmit";
import { fitConstructionPlane, fitOpForKind, fitStoreWarning } from "../fitMapping";
import { coreProblem, CORE_MAX, CORE_MIN, divisionOf, type Division } from "../dividedDisk";
import { validateEditOp, GUIDE_KINDS, COINCIDENT_CURVE_KINDS, curveEndpointSlots, getVec3Slot } from "../editOps";
import { edgeReferenceOf, modelBefore } from "../edgeReference";
import type { SelectorQuery } from "../selectorQuery";
import { ruleFromFaceFacts, type RuleKind } from "../ruleFromSelection";
import type { FacePredicate } from "../selectorPredicate";
import { StandardPartsPanel } from "./standardPartsPanel";
import type { StandardPart } from "../stepPartsService";
import { computeMeshMassProperties } from "./meshMassProperties";
import { targetSizeForPreset } from "./meshSizeHeuristics";
import { SIZE_MAX_SENTINEL } from "../meshOptions";
import type { MeshSizePreset } from "../viewerDefaults";
import { DEFAULT_TESSELLATION_QUALITY, normalizeTessellationQuality, type TessellationQuality } from "../tessellationQuality";
import { formatDisplayNumber, setDisplayLocale } from "../localeFormat";
import { initWebviewLocalization, localizeWebviewDom, setWebviewLocale } from "../webviewI18n";
import type { SketchOpEntities } from "../protocol";
import type { SketchPointRef } from "../sketchConstraints";
import { previewSketchCreate, type SketchCreateRequest, type SketchCreateTool } from "../sketchCreate";
import { collectSketchPoints, sketchCurveSegments, sketchFrameFromOps, sketchPlaneFrame, type SketchPlaneFrame } from "../sketchGeometry";
import { applyEditsMesh } from "./meshEdits";
import { initManifoldBrowser } from "./manifoldBrowser";
import { SelectionSet, type SelectedEntity } from "./selection";
import { VisibilityState } from "./visibilityState";
import { collectTargets } from "./picking";
import {
  FACE_FILTERS,
  LINE_FILTERS,
  VOLUME_FILTERS,
  POINT_FILTERS,
  applyFaceFilter,
  applyLineFilter,
  applyVolumeFilter,
  applyPointFilter,
  groupVolumes,
  type FaceFilterId,
  type LineFilterId,
  type VolumeFilterId,
  type PointFilterId,
} from "./selectFilters";
import { parseSelectIdList } from "./selectIdList";
import { axisFromEntityFacts, planeFromAxis, alignAxisRotation, type FeatureAxis, type PrincipalAxis } from "../axisFromFeature";
import { fitRegionAroundBounds, defaultRegionSizeIn } from "../refinementRegionFit";
import { buildWakeRegion } from "../wakeRegion";
import { MAX_REFINEMENT_REGIONS } from "../meshOptions";
import { modelSpaceBounds, unionSelectionBounds } from "./selectionBounds";
import { captureExplodeBase, applyExplodePreview, resetExplodePreview, type ExplodeBase } from "./explodePreview";
import { capturePosePreview, applyPosePreview, resetPosePreview, type PosePreviewBase } from "./posePreview";
import { resolveNamedPose, type NamedPose } from "../poseTransforms";
import { explodedMoves, total, type ExplodedStep } from "../explodedViews";
import { jointPoseAt, resolveJointPart, type Joint } from "../joints";
import { applyTranslateDelta, applyRotateDelta, applyScaleDelta, quaternionToAxisAngle, snapTranslateDelta, nearestSnapPoint, gizmoDeltaToModelSpace, type TransformBase } from "./gizmoTransform";
import { axisParamForRay, snapHandleLength, formatHandleValue, formatHandleBox, type NumericFieldBinding } from "./handleDrag";
import {
  planeForClip,
  planesForClipBox,
  orientTowardBulk,
  planeFromThreePoints,
  dominantAxis,
  MAX_CLIP_PLANES,
  type ClipAxis,
  type ClipBoxState,
  type ClipPlaneState,
} from "./clipping";
import { MeasurementState, type MeasureTool, type MeasurementPick } from "./measurementState";
import { pointDistance, polylineLength, angleBetweenVectors, circleRadiusFromArcPoints, type Vec3 } from "./measurement";
import { convertArea, convertLength, convertLengthBasedProperties, convertVolume, displayUnitFromUnitName, type DisplayUnit, type LengthBasedProperties } from "./units";
import type { EntityFacts, ExactMeasureKind } from "../entityFacts";
import { isDisplayMode, parseZebra, ZEBRA_DEFAULT, type DisplayMode, type ZebraSettings } from "./displayMode";
import { COLLAPSIBLE_PANELS, setupCollapsiblePanels, setupAdvancedGroupCount, type CollapsiblePanelsHandle } from "./collapsiblePanels";
import { summarizeSelectionForEmbedder } from "./embedderEvents";
import {
  formatEntityCounts,
  formatMeshStats,
  formatMeshStatsLong,
  formatMeshHeaderStat,
  formatCursor,
  unsavedEditsLabel,
  type EntityCounts,
  type MeshStats,
} from "./dockStats";
import { describeKernelState } from "../kernelActivity";
import { setupSidebarResizer, clampSidebarWidth, SIDEBAR_DEFAULT_PX, type SidebarResizerHandle } from "./sidebarResizer";
// Value import, safe the same way `sidebarResizer` above is: `viewStateSidecar`
// is pure (no vscode, no three.js value import — only `import type` on
// `clipping`), so it stays out of the webview bundle's way.
import { sanitizeBookmarks } from "../viewStateSidecar";
import { MarkupModel, type MarkupStroke, type MarkupTool, type Point } from "./markupModel";
import { redrawAll } from "./markupCanvas";
import { lookAtFaceDirection } from "./lookAtFace";
import { findOpDependents, describeDependents } from "../opDependents";
import { setupDropdown } from "./dropdownMenu";
import { rememberFolds } from "kkss-common/menuFolds";
import type { HostToWebview, WebviewToHost, TreeNode, EntityType, EditOp, ViewState, ViewBookmark, Annotation, SurfaceToolParams } from "../protocol";
import type { OpOutcome, RegionPick, PointRefs } from "../editOps";

declare function acquireVsCodeApi(): { postMessage(msg: WebviewToHost): void };

const vscode = acquireVsCodeApi();
const post = (msg: WebviewToHost) => vscode.postMessage(msg);

/** Mirrors `geometryBuilder.ts`'s local `decodeF32`/`decodeU32` — this
 * module's own base64 decode for `loadMeshBytes.regionAssignment`'s
 * `Int32Array` (see `protocol.ts`'s `encodeBuffer`). */
function decodeF32Local(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

function decodeU32Local(b64: string): Uint32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Uint32Array(bytes.buffer);
}

/** In-flight FE Mesh ▸ Deviation request (roadmap "CAD-to-mesh deviation map"). */
let meshDeviationRequestId: string | null = null;
/** Whether the colour-field overlay currently shows a deviation map (so the
 * FE Mesh Clear removes it, but never a meshio field the user picked). */
let deviationOverlayShown = false;

function decodeI32(b64: string): Int32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int32Array(bytes.buffer);
}

const app = document.getElementById("app")!;
const statusEl = document.getElementById("status")!;
const sideEl = document.getElementById("side")!;
const panelEl = document.getElementById("tree-panel")!;
const toggleBtn = document.getElementById("tree-toggle") as HTMLButtonElement;

// Resolve the CSS palette BEFORE the Viewer is constructed — its constructor
// builds the background, lights and grid from it, and every material built
// during the first model load reads it too.
refreshPalette();

const viewer = new Viewer(app);

// ── Visibility (Parts hide/isolate, Tree per-node hide) ─────────────────────
// Transient, session-only, never persisted — see visibilityState.ts.
const visibilityState = new VisibilityState();

const treePanel = new TreePanel(
  panelEl,
  (id) => {
    if (id === null) {
      viewer.highlightGroups(null);
      return;
    }
    // Assembly group rows expand to their descendant leaves (roadmap Tier 1
    // "Assembly-tree group rows are inert") — `[id]` fallback preserves the
    // old single-id behavior when the tree hasn't loaded yet or id is unknown.
    const leaves = treePanel.leafIdsFor(id);
    viewer.highlightGroups(leaves.length > 0 ? leaves : [id]);
  },
  (id) => {
    visibilityState.toggleTreeGroupHidden(id);
    const leaves = treePanel.leafIdsFor(id);
    viewer.setGroupsVisible(leaves.length > 0 ? leaves : [id], !visibilityState.isTreeGroupHidden(id));
    treePanel.refreshVisibility();
    refreshBrowser();
  },
  visibilityState
);

let carryPartsRequestId: string | null = null;
const ENTITY_TYPES: Record<string, SelectedEntity["entityType"]> = { solid: "volume", face: "surface", edge: "line", point: "point" };
const partsRevisionPanel = new PartsRevisionPanel(document.getElementById("parts-revision")!, {
  names: () => partsModel.list().map((p) => p.name),
  onShow: (ids) => {
    selection.clear();
    for (const entityId of ids) selection.add({ entityType: ENTITY_TYPES[entityId.split("-")[0]!]!, entityId });
    previewPartIndex = null;
    previewLayerId = null;
    renderHighlight();
  },
  onApply: (carried, left) => {
    const { parts } = mergeCarriedParts(partsModel.list(), carried);
    partsModel.replaceAll(parts);
    setStatus(left.length ? `Parts carried: ${carried.length}. Left out: ${left.join(", ")}` : `Parts carried: ${carried.length}`, left.length > 0);
  },
});

document.getElementById("tree-filter")?.addEventListener("input", (e) => {
  treePanel.filter((e.target as HTMLInputElement).value);
});

// The filter box stays hidden until the header's search button asks for it — a
// permanent input made the Components header the busiest in the sidebar. Closing
// it clears the filter, so a hidden box can never keep hiding rows.
{
  const filterInput = document.getElementById("tree-filter") as HTMLInputElement | null;
  const searchBtn = document.getElementById("tree-search");
  const setFilterOpen = (open: boolean): void => {
    if (!filterInput || !searchBtn) return;
    filterInput.hidden = !open;
    searchBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) filterInput.focus();
    else if (filterInput.value !== "") {
      filterInput.value = "";
      treePanel.filter("");
    }
  };
  searchBtn?.addEventListener("click", () => setFilterOpen(!!filterInput?.hidden));
  filterInput?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      setFilterOpen(false);
      searchBtn?.focus();
    }
  });
}

// ── Parts / selection state ──────────────────────────────────────────────
const selection = new SelectionSet();
let previewPartIndex: number | null = null;
const simulation = simulationEditor(post, index => {
  previewPartIndex = index;
  previewLayerId = null;
  renderHighlight();
}, () => partsModel.ensureIds());

const partsModel = new PartsModel(() => {
  // Fired on every parts mutation: persist, recolour, re-render (both the
  // Parts panel and the FE Mesh panel's mirrored "Part sizes" rows).
  post({ type: "partsChanged", parts: partsModel.list() });
  simulation.parts(partsModel.list());
  visibilityState.onPartCountChanged(partsModel.size);
  refreshColors(); // also re-applies visibility state, see refreshColors()
  partsPanel.render(partsModel.list());
  hexCheck = null; // the rows are rebuilt, and may have moved
  meshingPanel.renderParts(partsModel.list());
  clashPanel.renderParts(partsModel.list().map((p) => p.name));
  assemblyPanel.renderParts(partsModel.list());
  rulesPanel.renderParts(partsModel.list());
  refreshBomButton();
});

const partsPanel = new PartsPanel(
  document.getElementById("parts-panel")!,
  {
    onCreate: () => partsModel.create(),
    onAssign: (index) => {
      partsModel.assign(index, selection.list());
      selection.clear();
      previewPartIndex = null;
      previewLayerId = null;
      renderHighlight();
    },
    onDefineRule: (index, kind) => defineRuleForPart(index, kind),
    onRemovePart: (index) => partsModel.remove(index),
    onRename: (index, name) => partsModel.rename(index, name),
    onRecolor: (index, color) => partsModel.recolor(index, color),
    onSetDensity: (index, density) => partsModel.setDensity(index, density),
    onPickMaterial: (index, density, color, name, projectId) => partsModel.setMaterial(index, density, color, name, projectId),
    onSetRole: (index, role) => partsModel.setRole(index, role),
    onSetAxes: (index, axes) => partsModel.setAxes(index, axes),
    onRemoveEntity: (index, type, id) => partsModel.removeEntity(index, type, id),
    onSelectPart: (index) => {
      previewPartIndex = index;
      previewLayerId = null;
      renderHighlight();
    },
    onToggleVisible: (index) => {
      visibilityState.toggleHiddenPart(index);
      applyVisibilityState();
      partsPanel.render(partsModel.list());
    },
    onToggleIsolate: (index) => {
      visibilityState.toggleIsolatedPart(index);
      applyVisibilityState();
      partsPanel.render(partsModel.list());
    },
    onCopyBom: () => {
      const requestId = `${Date.now()}-${Math.random()}`;
      bomRequestId = requestId;
      setStatus("Copying BOM…");
      post({ type: "bomRequest", requestId });
    },
    onCopyHoleTable: () => {
      const requestId = `${Date.now()}-${Math.random()}`;
      holeTableRequestId = requestId;
      setStatus("Copying hole table…");
      post({ type: "holeTableRequest", requestId });
    },
    onCarry: () => {
      carryPartsRequestId = `${Date.now()}-${Math.random()}`;
      post({ type: "carryPartsRequest", requestId: carryPartsRequestId });
      partsRevisionPanel.message("Looking for the Parts of the previous revision…");
    },
  },
  visibilityState
);

// ── Presentation/drawing layers ──────────────────────────────────────────
// Same shape as Parts above, with two deliberate differences: visibility and
// lock are PERSISTED per layer (not session-only `VisibilityState`), so the
// onChange post carries them to the sidecar; and selecting a layer row only
// highlights (there is no isolate/copy surface for layers).
let previewLayerId: string | null = null;

const layersModel = new LayersModel(() => {
  // Fired on every layer mutation: persist, re-apply visibility (a hidden
  // layer hides its members at once), re-render. Layer colour intentionally
  // does NOT recolour the 3D view — Parts own entity colours; a layer's
  // colour is its panel swatch and its drawing-export identity.
  post({ type: "layersChanged", layers: layersModel.list(), nextId: layersModel.counter() });
  applyVisibilityState();
  layersPanel.render(layersModel.list());
  refreshGizmoAttachment(); // a lock change can arm/disarm the gizmo target
});

const layersPanel = new LayersPanel(document.getElementById("layers-panel")!, {
  onCreate: () => layersModel.create(),
  onAssign: (id) => {
    layersModel.assign(id, selection.list());
    selection.clear();
    previewLayerId = null;
    previewPartIndex = null;
    renderHighlight();
  },
  onRemoveLayer: (id) => {
    if (!layersModel.remove(id)) setStatus("The default layer cannot be deleted — its members have nowhere to return to.", true);
  },
  onRename: (id, name) => layersModel.rename(id, name),
  onRecolor: (id, color) => layersModel.recolor(id, color),
  onRemoveEntity: (id, type, entityId) => layersModel.removeEntity(id, type, entityId),
  onSelectLayer: (id) => {
    previewLayerId = id;
    previewPartIndex = null;
    renderHighlight();
  },
  onToggleVisible: (id) => {
    const layer = layersModel.find(id);
    if (layer) layersModel.setVisible(id, !layer.visible);
  },
  onToggleLocked: (id) => {
    const layer = layersModel.find(id);
    if (layer) layersModel.setLocked(id, !layer.locked);
  },
});

// ── Persisted, topology-anchored annotations (pinned measurements) ───────
// A small list under the Measure ▾ panel — see `Annotation`'s doc comment in
// protocol.ts. "Detached" is computed here, not stored: an annotation whose
// anchor entities don't currently resolve in the loaded model (removed, or a
// mesh-format edit with no rebind engine) shows struck-through with its
// "Show" action disabled, rather than displaying a now-meaningless overlay.
function renderAnnotationsList(): void {
  const container = document.getElementById("annotations-list");
  if (!container) return;
  container.innerHTML = "";
  for (const a of annotationsModel.list()) {
    const entities = AnnotationsModel.entitiesOf(a);
    const detached = entities.length === 0 || !entities.some((e) => viewer.hasEntity(e.entityType, e.entityId));
    // The band decoration + in/out-of-band colour are derived at render time
    // from the annotation's frozen facts — never stored.
    const evaluation = a.tolerance ? evaluateToleranceBand(a.tolerance.measured, a.tolerance) : null;
    const outOfBand = evaluation !== null && !evaluation.withinTolerance;
    const displayText = annotatedLabelText(a.text, a.tolerance);
    const label = a.symbol ? symbolLabel(a.symbol, a.text) : a.tool === "note" ? `Note: ${displayText}` : a.label ? `${a.label}: ${displayText}` : displayText;

    const row = document.createElement("div");
    row.className = detached ? "annotation-row detached" : "annotation-row";

    const text = document.createElement("span");
    text.className = outOfBand ? "annotation-row-text annotation-out-of-tolerance" : "annotation-row-text";
    text.textContent = outOfBand ? `${label} — outside tolerance` : label;
    text.title = detached
      ? "Detached — the anchored entity no longer resolves (removed, or couldn't be re-matched across an edit)."
      : label;
    row.appendChild(text);

    const showBtn = document.createElement("button");
    showBtn.textContent = "Show";
    showBtn.title = a.symbol ? "Show this symbol in the view" : a.tool === "note" ? "Show this note in the view" : "Re-display this measurement's overlay";
    showBtn.disabled = detached;
    showBtn.addEventListener("click", () => {
      viewer.showMeasurementOverlay(
        a.linePoints.map((p) => new THREE.Vector3(...p)),
        new THREE.Vector3(...a.anchorPoint),
        a.symbol ? label : displayText,
        { tone: outOfBand ? "fail" : "normal" }
      );
      setMeasureReadout(label);
    });
    row.appendChild(showBtn);

    const delBtn = document.createElement("button");
    delBtn.innerHTML = TOOLBAR_ICONS.close;
    delBtn.title = "Delete this annotation";
    delBtn.addEventListener("click", () => annotationsModel.remove(a.id));
    row.appendChild(delBtn);

    container.appendChild(row);
  }
}

/**
 * STEP PMI facts (roadmap "Read PMI, layers, materials and colours from
 * STEP", PMI increment) — a READ-ONLY list under the pinned annotations:
 * dimension texts, datum names, and the geometric-tolerance count from the
 * source file. Deliberately not `Annotation`s (no anchors, no Show/Delete,
 * nothing persisted, nothing that can detach) — facts about the file as
 * written, cleared when ops replay (the host posts an empty report).
 */
function renderStepPmiList(msg: { dimensions: Array<{ text: string }>; datums: string[]; datumCount: number; geometricToleranceCount: number }): void {
  const section = document.getElementById("step-pmi-section");
  const container = document.getElementById("step-pmi-list");
  if (!section || !container) return;
  const rows: string[] = [
    ...msg.dimensions.map((d) => d.text),
    ...msg.datums.map((name) => `Datum ${name}`),
  ];
  if (msg.datumCount > msg.datums.length) rows.push(`+ ${msg.datumCount - msg.datums.length} unnamed datum(s)`);
  if (msg.geometricToleranceCount > 0) rows.push(`Geometric tolerances: ${msg.geometricToleranceCount} (values not readable)`);
  section.hidden = rows.length === 0;
  container.innerHTML = "";
  for (const text of rows) {
    const row = document.createElement("div");
    row.className = "annotation-row";
    const span = document.createElement("span");
    span.className = "annotation-row-text";
    span.textContent = text;
    span.title = text;
    row.appendChild(span);
    container.appendChild(row);
  }
}

const annotationsModel = new AnnotationsModel(() => {
  post({ type: "annotationsChanged", annotations: annotationsModel.list() });
  renderAnnotationsList();
});

// ── Named construction planes ────────────────────────────────────────────
// A plane stores RESOLVED vectors, never a live face reference, so nothing
// here participates in entity rebinding: a plane is not renumbered by replay
// the way `face-N` is, which is the whole point of naming one.
let activeCoordSystemId: string | null = null;

function syncConstructionPlanesInViewer(): void {
  viewer.setConstructionPlanes(
    planesModel.list().map((p) => ({
      id: p.id,
      point: p.point,
      normal: p.normal,
      coordType: p.coordType,
      xAxis: p.xAxis,
      visible: !visibilityState.isPlaneHidden(p.id),
    }))
  );
}

const planesModel = new PlanesModel(() => {
  if (activeCoordSystemId && !planesModel.find(activeCoordSystemId)) {
    activeCoordSystemId = null;
  }
  post({ type: "planesChanged", planes: planesModel.list() });
  syncConstructionPlanesInViewer();
  renderPlanesList();
  refreshBrowser();
});

/** Set by `setupClippingControls`, which owns the clip state this reads and writes. */
let planesClipHandle: { applyDerivedPlane(n: THREE.Vector3, p: THREE.Vector3, label: string): void; getState(): ClipState } | null = null;

function renderPlanesList(): void {
  refreshMidplanePickers(); // the midplane creator's pickers must never offer a stale plane
  try { sketchPanel?.setPlanes(planesModel.list().map((p) => ({ id: p.id, name: p.name }))); } catch {}
  try { (editsPanel as unknown as { setPlanes: (p: unknown[]) => void })?.setPlanes?.(planesModel.list()); } catch {}
  try {
    partsPanel.setAvailableAxes(planesModel.list().map((p) => p.name));
    partsPanel.render(partsModel.list());
  } catch {}
  const container = document.getElementById("planes-list");
  if (!container) return;
  container.innerHTML = "";
  for (const plane of planesModel.list()) {
    const row = document.createElement("div");
    row.className = "plane-row";

    const name = document.createElement("span");
    name.className = "plane-row-name";
    name.textContent = plane.name;
    const fmt = (v: readonly number[]) => v.map((n) => n.toFixed(3)).join(", ");
    name.title = `point (${fmt(plane.point)}) · normal (${fmt(plane.normal)})${
      plane.derivedFrom ? ` · from ${plane.derivedFrom}` : ""
    }`;
    row.appendChild(name);

    const typeSel = document.createElement("select");
    typeSel.className = "plane-row-type";
    typeSel.title = "Coordinate system type";
    typeSel.setAttribute("aria-label", `Coordinate system type for ${plane.name}`);
    for (const [val, label] of [
      ["cartesian", "Cart"],
      ["cylindrical", "Cyl"],
      ["spherical", "Sph"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      typeSel.appendChild(opt);
    }
    typeSel.value = plane.coordType ?? "cartesian";
    typeSel.addEventListener("change", () => {
      planesModel.update(plane.id, { coordType: typeSel.value as CoordSystemType });
    });
    row.appendChild(typeSel);

    const swapAxis = document.createElement("button");
    swapAxis.textContent = "X↔Y";
    swapAxis.title = "Swap first in-plane axis (X ↔ Y)";
    swapAxis.addEventListener("click", () => {
      const axes = coordSystemAxes(plane);
      if (!axes) return;
      planesModel.update(plane.id, { xAxis: axes.yAxis });
    });
    row.appendChild(swapAxis);

    const activeBtn = document.createElement("button");
    const isActive = activeCoordSystemId === plane.id;
    activeBtn.textContent = isActive ? "CS ✓" : "CS";
    activeBtn.classList.toggle("active", isActive);
    activeBtn.title = isActive
      ? "Active measurement coordinate system (click to return to world)"
      : "Report Measure coordinates in this system";
    activeBtn.addEventListener("click", () => {
      activeCoordSystemId = activeCoordSystemId === plane.id ? null : plane.id;
      renderPlanesList();
    });
    row.appendChild(activeBtn);

    const use = document.createElement("button");
    use.textContent = "Use";
    use.title = "Cut along this plane";
    use.addEventListener("click", () => {
      if (!planesClipHandle) return;
      planesClipHandle.applyDerivedPlane(
        new THREE.Vector3(...plane.normal),
        new THREE.Vector3(...plane.point),
        plane.name
      );
    });
    row.appendChild(use);

    const rename = document.createElement("button");
    rename.textContent = "✎";
    rename.title = "Rename";
    rename.setAttribute("aria-label", "Rename plane");
    rename.addEventListener("click", () => {
      // VS Code webviews block prompt(); rename inline, same as the Parts panel.
      const input = document.createElement("input");
      input.type = "text";
      input.value = plane.name;
      input.className = "plane-row-rename";
      // Escape must CANCEL, never commit. It used to call `renderPlanesList()`
      // directly, which removes the focused input — removal fires `blur`, whose
      // listener called `commit()` with the half-typed value anyway, so Escape
      // silently renamed the plane. A `cancelled` latch skips the blur commit.
      let cancelled = false;
      const commit = () => {
        if (!cancelled) planesModel.rename(plane.id, input.value);
        rename.focus(); // keyboard audit: rename ends back on the row's trigger
      };
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          input.blur(); // blur → commit
        } else if (e.key === "Escape") {
          e.stopPropagation();
          cancelled = true;
          // Restore the row in place — a full `renderPlanesList()` would
          // unmount this button too, so the refocus below would land on a
          // detached element and drop focus instead of returning it.
          row.replaceChild(name, input);
          rename.focus();
        }
      });
      row.replaceChild(input, name);
      input.focus();
      input.select();
    });
    row.appendChild(rename);

    const del = document.createElement("button");
    del.innerHTML = TOOLBAR_ICONS.close;
    del.title = "Delete this plane";
    del.addEventListener("click", () => planesModel.remove(plane.id));
    row.appendChild(del);

    container.appendChild(row);
  }
}

/** Parses "1, 2, 3" into a vector, or null — deliberately tolerant of spacing. */
function parseVecField(text: string): [number, number, number] | null {
  const parts = text.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return [parts[0], parts[1], parts[2]];
}

/** Keeps the midplane creator's two plane `<select>`s in step with the saved
 * planes (called from `renderPlanesList`, so a plane added/deleted while the
 * picker row is open never offers a stale id). */
function refreshMidplanePickers(): void {
  const midA = document.getElementById("plane-mid-a") as HTMLSelectElement | null;
  const midB = document.getElementById("plane-mid-b") as HTMLSelectElement | null;
  if (!midA || !midB) return;
  const planes = planesModel.list();
  for (const sel of [midA, midB]) {
    sel.innerHTML = "";
    for (const p of planes) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
  }
}

function setupPlanesControls(): void {
  const saveBtn = document.getElementById("plane-save");
  const addBtn = document.getElementById("plane-add");
  const entry = document.getElementById("plane-entry");
  const pointField = document.getElementById("plane-entry-point") as HTMLInputElement | null;
  const normalField = document.getElementById("plane-entry-normal") as HTMLInputElement | null;
  const typeField = document.getElementById("plane-entry-type") as HTMLSelectElement | null;
  const okBtn = document.getElementById("plane-entry-ok");

  saveBtn?.addEventListener("click", () => {
    const state = planesClipHandle?.getState();
    if (!state) {
      setStatus("Turn clipping on first — there is no plane to save.", true);
      return;
    }
    const box = viewer.getModel() ? new THREE.Box3().setFromObject(viewer.getModel()!) : null;
    if (!box) {
      setStatus("No model to derive a plane from.", true);
      return;
    }
    // Re-derive the SAME plane the clip is currently showing, through the very
    // function that built it, so a saved plane and the live clip can never
    // disagree about what "this plane" means.
    const plane = planeForClip(state, box);
    const point = plane.normal.clone().multiplyScalar(-plane.constant);
    planesModel.add({
      name: `Plane ${planesModel.size + 1}`,
      point: [point.x, point.y, point.z],
      normal: [plane.normal.x, plane.normal.y, plane.normal.z],
      derivedFrom: "clip plane",
    });
    setStatus("Saved the current clip plane.");
  });

  addBtn?.addEventListener("click", () => {
    if (!entry) return;
    entry.hidden = !entry.hidden;
    if (!entry.hidden) pointField?.focus();
  });

  okBtn?.addEventListener("click", () => {
    const point = parseVecField(pointField?.value ?? "");
    const normal = parseVecField(normalField?.value ?? "");
    if (!point || !normal) {
      setStatus("Enter both a point and a normal as three comma-separated numbers.", true);
      return;
    }
    if (Math.hypot(...normal) < 1e-12) {
      setStatus("That normal is zero-length — it describes no plane.", true);
      return;
    }
    const coordType = (typeField?.value as CoordSystemType | undefined) ?? "cartesian";
    planesModel.add({
      name: `Plane ${planesModel.size + 1}`,
      point,
      normal,
      derivedFrom: "entered",
      ...(coordType !== "cartesian" ? { coordType } : {}),
    });
    if (pointField) pointField.value = "";
    if (normalField) normalField.value = "";
    if (entry) entry.hidden = true;
    setStatus("Added a construction plane.");
  });

  // ── Midplane creator (the "Cheap thin-wrapper ops" feature's midplane-references half) ─
  // Computes client-side over the two picked saved planes — the same math and
  // validation `set_plane`'s `midplaneOf` applies headlessly — and stores a
  // RESOLVED plane, per the planes sidecar's "resolved vectors, never a live
  // reference" convention.
  const midToggle = document.getElementById("plane-mid-toggle");
  const midRow = document.getElementById("plane-mid");
  const midA = document.getElementById("plane-mid-a") as HTMLSelectElement | null;
  const midB = document.getElementById("plane-mid-b") as HTMLSelectElement | null;
  const midOk = document.getElementById("plane-mid-ok");

  midToggle?.addEventListener("click", () => {
    if (!midRow) return;
    midRow.hidden = !midRow.hidden;
    refreshMidplanePickers();
  });

  midOk?.addEventListener("click", () => {
    const planes = planesModel.list();
    const a = planes.find((p) => p.id === midA?.value);
    const b = planes.find((p) => p.id === midB?.value);
    if (!a || !b) {
      setStatus("Pick two saved planes to build a midplane between.", true);
      return;
    }
    const dot = a.normal[0]*b.normal[0] + a.normal[1]*b.normal[1] + a.normal[2]*b.normal[2];
    if (Math.abs(Math.abs(dot) - 1) > 1e-6) {
      setStatus("Midplane requires parallel plane normals.", true);
      return;
    }
    const nb: [number, number, number] = dot < 0 ? [-b.normal[0], -b.normal[1], -b.normal[2]] : b.normal;
    const n: [number, number, number] = a.normal;
    const da = a.point[0]*n[0] + a.point[1]*n[1] + a.point[2]*n[2];
    const db = b.point[0]*n[0] + b.point[1]*n[1] + b.point[2]*n[2];
    const midD = (da + db) / 2;
    const point: [number, number, number] = [a.point[0] + n[0]*(midD - da), a.point[1] + n[1]*(midD - da), a.point[2] + n[2]*(midD - da)];
    planesModel.add({ name: `Plane ${planesModel.size + 1}`, point, normal: n, derivedFrom: `midplane ${a.id}–${b.id}` });
    if (midRow) midRow.hidden = true;
    setStatus(`Added the midplane of ${a.name} and ${b.name}.`);
  });
}

// ── Edits (replayable op-stack) + parametric variables ───────────────────
// The webview owns the op-stack; the host persists it and (for B-rep) re-applies
// it via OCCT. Mesh edits are replayed locally by rebuilding from the pristine
// loaded object (see rebuildMeshModel).
//
// Resolution is on-read: `currentResolvedOps()` re-evaluates every op's
// expression annotations against the current variable values at every
// consumption point (post to host, panel render, mesh rebuild), so stale
// numbers are structurally impossible — including for ops sitting in the
// undo/redo buffers, which no eager patch pass could reach. The host receives
// only already-resolved ops.
const editsModel = new EditsModel(syncEdits);
const variablesModel = new VariablesModel(syncEdits);
// Design table: named sets of variable overrides. The active one is overlaid on
// the variables BEFORE resolution (`evaluateEffective`), so stored ops never change.
const configurationsModel = new ConfigurationsModel(syncEdits);

/** The op list with every expression re-evaluated against the current variables, then plane ids. */
function currentResolvedOps(): { ops: EditOp[]; issues: string[] } {
  const { values } = evaluateEffective(variablesModel.list(), configurationsModel.state);
  const { ops: variableResolved, issues: variableIssues } = resolveEditOps(editsModel.list(), values);
  const { ops, issues: planeIssues } = resolvePlaneRefs(variableResolved, planesModel.list());
  return { ops, issues: [...variableIssues, ...dimensionIssues(editsModel.list(), variablesModel.list()), ...planeIssues] };
}

/** The ops a mesh replay consumes: the resolved ops with the active configuration's suppressed indices overlaid.
 * Not folded into {@link currentResolvedOps}: that result is posted to the host and persisted. */
function effectiveResolvedOps(): EditOp[] {
  const state = configurationsModel.state;
  return applySuppression(currentResolvedOps().ops, findConfiguration(state, state.activeConfiguration));
}

/** Who references each variable (op fields + other variables): drives the delete warning and the Used-by list. */
function variableUsage(): Map<string, VariableUsage> {
  return collectVariableUsage(editsModel.list(), variablesModel.list());
}

/** Re-renders the Edits + Variables panels from the models (no host post). */
/** `variables` false: only ops have new numbers, so a variable being typed is left alone. */
function renderEditsUi(variables = true): void {
  refreshBrowser(); // Features rows follow the op list, including the silent sidecar hydration
  // The one choke point every op-list change funnels through — sidecar
  // hydration, a user edit, an undo/redo/jump, and an external reconciliation.
  // Rebuilding the hover tooltip's reverse index here (rather than per hover
  // event) is what keeps `EditsModel.list()`'s deep clone off the pointermove
  // path.
  rebuildEntityRefIndex();
  // Facts were read against a particular op list; any change to it (even one
  // that leaves the length equal) makes them unquotable.
  knownEntityFacts.clear();
  const { values, errors } = evaluateEffective(variablesModel.list(), configurationsModel.state);
  const { ops: variableResolved } = resolveEditOps(editsModel.list(), values);
  const { ops } = resolvePlaneRefs(variableResolved, planesModel.list());
  editsPanel.setVariables(values);
  editsPanel.setPlanes(planesModel.list());
  editsPanel.setExternalFrom(externalEditsFrom);
  // Pending (redo-buffer) ops ride along in chronological order so the history
  // renders as a full clickable timeline (op-history scrubbing, roadmap Tier
  // 2 item 1). They are NOT resolved here: they aren't applied yet, and the
  // resolve-on-read contract re-evaluates them at every future consumption
  // point anyway.
  if (editsPanel.workingSize && (!blendSearch || historyKey(editsPanel.workingSize.index) !== blendSearch.key)) editsPanel.workingSize = null;
  editsPanel.render(ops, editsModel.canUndo, editsModel.canRedo, lastOpOutcomes, editsModel.redoList(), lastOpBuckets, editsModel.savePoint);
  variablesPanel.setModelSignature(JSON.stringify([ops, variablesModel.list().map((v) => [v.name, v.expr])]));
  if (variables) {
    variablesPanel.render(variablesModel.list(), values, errors, variableUsage());
    configTablePanel.render(variablesModel.list(), configurationsModel.state);
  }
  if (variables || !variablesPanel.editingModelParams) variablesPanel.renderModelParams(editsModel.list(), editsModel.savePoint);
  variablesPanel.setDeferState(variablesModel.isDeferred, variablesModel.hasPendingChanges);
  // The history length beside the section title, so it reads while collapsed.
  // Empty (not "0") when there are no ops, so the badge collapses away.
  const editsCount = document.getElementById("edits-count");
  if (editsCount) editsCount.textContent = ops.length > 0 ? String(ops.length) : "";
  postHistoryState();
}

let lastHistoryStateJson = "";
/** Tells the host whether undo / redo are possible and what they would affect (only when it changed). */
function postHistoryState(): void {
  const list = editsModel.list();
  const redo = editsModel.redoList();
  const msg = {
    type: "historyState" as const,
    canUndo: editsModel.canUndo,
    canRedo: editsModel.canRedo,
    ...(editsModel.canUndo && list.length > 0 ? { undoLabel: list[list.length - 1].label ?? describeOp(list[list.length - 1]) } : {}),
    ...(editsModel.canRedo && redo.length > 0 ? { redoLabel: redo[0].label ?? describeOp(redo[0]) } : {}),
  };
  const json = JSON.stringify(msg);
  if (json === lastHistoryStateJson) return;
  lastHistoryStateJson = json;
  post(msg);
}

/** The most recent replay's per-op outcomes (see `editOps.ts`'s
 * `OpOutcome`) — set by the B-rep `"geometry"` handler and by
 * `rebuildMeshModel()` for mesh sources, consumed by `renderEditsUi()` so the
 * Edits history can mark an op that gracefully skipped instead of silently
 * showing an unchanged model. Cleared whenever a genuinely new model loads
 * before its fresh outcomes arrive (the geometry post always carries them). */
let lastOpOutcomes: OpOutcome[] | null = null;
/** The search for a size at which the last failed fillet or chamfer builds. `key` is the history it was asked for. */
let blendSearch: { requestId: string; index: number; key: string; found?: BlendSize } | null = null;

const historyKey = (index: number): string => JSON.stringify([currentResolvedOps().ops.slice(0, index + 1), editsModel.list()[index]]);

/** Asks for a working size once per failure; a history that has not changed is not searched again. */
function lookForBlendSize(): void {
  const failed = lastOpOutcomes?.filter((o) => o.sizeFault).pop();
  if (!failed || !isBlendOp(editsModel.list()[failed.index])) {
    blendSearch = null;
  } else {
    const key = historyKey(failed.index);
    if (blendSearch?.key === key) return;
    blendSearch = { requestId: `bs-${Date.now()}`, index: failed.index, key };
    post({ type: "blendSizeRequest", requestId: blendSearch.requestId, index: failed.index });
    setStatus("This size does not work here. Looking for one that does…");
  }
}

function takeBlendSearchResult(found: BlendSize | undefined): void {
  const search = blendSearch!;
  const op = editsModel.list()[search.index];
  if (!isBlendOp(op) || historyKey(search.index) !== search.key) return;
  search.found = found;
  const only = found && op.edges.length > 1 && found.failingEdges.length > 0 && found.failingEdges.length < op.edges.length ? found.failingEdges.join(", ") : "";
  const size = found?.size;
  if (size === undefined) {
    editsPanel.workingSize = null;
    setStatus(only ? `No smaller size was found that works. The asked size fails at ${only}.` : "No smaller size was found that works.", true);
    return;
  }
  const title = only ? `${size} works on every picked edge. The asked size fails only at ${only}.` : found!.stopped ? `${size} works. The search stopped for time, so a larger size may work too.` : `${size} works, and it is the largest that was found to.`;
  editsPanel.workingSize = { index: search.index, size, title };
  renderEditsUi();
  setStatus(title);
}
/** The most recent replay's per-op produced-face classification buckets (see
 * `src/opBuckets.ts`) — set by the B-rep `"geometry"` handler, cleared by
 * `rebuildMeshModel()` (mesh sources have no B-rep buckets). Consumed by
 * `renderEditsUi()` so history rows can show +N chips. */
/** Row whose ✕ is waiting for a dependents confirm. */
let pendingRemoveConfirm: number | null = null;
let lastOpBuckets: import("../opBuckets").OpBucket[] | null = null;
/** Edge count of the displayed model (B-rep `"geometry"` handler) — the next
 * new edge id is `edge-${lastEdgeCount}`. The NACA dialogs predict section
 * edge ids from it (the same positional-id rule `import_svg` relies on). */
let lastEdgeCount = 0;
/** One-shot NACA insert hook, armed by the dialog submit and consumed by the
 * next B-rep `"geometry"` arrival: selects new section edges (section flow)
 * or names the loft's produced faces as wing Parts (wing flow). Keyed by op
 * index — an undo (or any edit) that moves the stack meanwhile drops it as
 * stale, never applied to the wrong ops. */
let pendingNacaInsert:
  | { kind: "section"; firstOp: number; opCount: number; edgeIds: string[]; code: string }
  | { kind: "wing"; firstOp: number; opCount: number; edgeSets: string[][]; blunt: boolean; startEdge: number }
  | null = null;
/** Guide-entity ids from the last B-rep `geometry` post — construction
 * geometry the feature ops (extrude/revolve/sweep/loft/buildSurface/
 * buildVolume) refuse as operands, mirrored host-side by the same rule. */
const guideEntityIds: Set<string> = new Set();

/** First history index appended by another writer (host `edits` post with
 * `externalFrom`), or null. Webview memory only. */
let externalEditsFrom: number | null = null;
/** One-shot: flash the appended ops' produced faces when the next replay's
 * buckets arrive (B-rep sources only — meshes have no buckets). */
let externalFlashPending = false;

/** Fired on every op-stack or variable mutation: resolve, persist, re-display. */
/** Briefly highlights the faces the externally appended ops produced, through
 * `renderSelection` only (the bucket chips' mechanism — never the SelectionSet),
 * then restores the real selection. Once per external append. */
function flashExternalEdits(): void {
  if (!externalFlashPending || externalEditsFrom === null || !lastOpBuckets) return;
  externalFlashPending = false;
  const from = externalEditsFrom;
  const ids = lastOpBuckets.filter((b) => b.op >= from).flatMap((b) => Object.values(b.roles).flat());
  if (ids.length === 0) return;
  viewer.renderSelection(ids.map((entityId) => ({ entityType: "surface" as const, entityId })));
  setTimeout(() => renderHighlight(), 1500);
}

/** How many `editsChanged` this window has sent. */
let editsSent = 0;
function syncEdits(): void {
  externalEditsFrom = null; // a local change ends the "added externally" marking
  const { ops, issues } = currentResolvedOps();
  const configState = configurationsModel.state;
  const indexMap = editsModel.takeIndexMap();
  editsSent++;
  post({
    type: "editsChanged", ops, variables: variablesModel.list(),
    configurations: configState.configurations, activeConfiguration: configState.activeConfiguration, ...(indexMap ? { indexMap } : {}),
  });
  renderEditsUi();
  // Ops whose expressions can't resolve keep their last-good values — surface
  // the first problem without blocking the rest of the replay.
  if (issues.length > 0) setStatus(issues[0], true);
  if (pristineMesh) rebuildMeshModel();
}

// ── Browser (unified view over tree leaves, Parts, Layers, planes, views, history) ──
// A VIEW only: it stores nothing, rebuilds from the existing models on every
// change hook below, and each row action calls the same function the mirrored
// panel calls (see `browserToggle`/`browserActivate`).
let browserPanel: BrowserPanel | null = null;
let lastBrowserGroups: BrowserGroup[] = [];
let lastTreeRoot: TreeNode | null = null;
let browserDocName = "";
let browserUnsavedEdits = 0;
let browserTessellation: TessellationQuality = DEFAULT_TESSELLATION_QUALITY;
let lastSketchEntities: SketchOpEntities[] = [];
const lastGroupFaceIds = new Map<string, string[]>();

function treeLeafNodes(nodes: TreeNode[], out: TreeNode[] = []): TreeNode[] {
  for (const n of nodes) {
    if (n.children && n.children.length > 0) treeLeafNodes(n.children, out);
    else out.push(n);
  }
  return out;
}

function buildBrowserGroups(): BrowserGroup[] {
  const parts = partsModel.list();
  const leaves = treeLeafNodes(lastTreeRoot?.children ?? []);
  const { bodies, sketches } = splitSketches(leaves);
  const colorOf = (solidId: string): string | undefined => parts.find((p) => p.volumes.includes(solidId))?.color;
  const ops = editsModel.list();
  const savePoint = editsModel.savePoint;
  const sketchOps = lastSketchEntities
    .filter((s) => s.op >= 0 && s.op < ops.length)
    .map((s) => {
      const op = ops[s.op];
      const isGuide =
        (op as { guide?: boolean }).guide === true ||
        (s.faceIds.length > 0 && s.faceIds.every((id) => guideEntityIds.has(id))) ||
        (s.faceIds.length === 0 && s.edgeIds.length > 0 && s.edgeIds.every((id) => guideEntityIds.has(id)));
      return {
        op: s.op,
        label: op.label ?? describeOp(op),
        faceCount: s.faceIds.length,
        edgeCount: s.edgeIds.length,
        hidden: visibilityState.isSketchOpHidden(s.op),
        guide: isGuide,
      };
    });
  const mappedFaceIds = new Set(lastSketchEntities.flatMap((s) => s.faceIds));
  const sketchGroupFaces = sketches ? lastGroupFaceIds.get(sketches.id) ?? [] : [];
  const showFallbackSketches =
    sketches !== null &&
    (sketchOps.length === 0 || sketchGroupFaces.length === 0 || sketchGroupFaces.some((id) => !mappedFaceIds.has(id)));
  const fallbackGuide = sketchGroupFaces.length > 0 && sketchGroupFaces.every((id) => guideEntityIds.has(id));
  return buildBrowser({
    document: {
      name: browserDocName,
      format: currentFormat,
      unit: currentDisplayUnit,
      unsavedEdits: browserUnsavedEdits,
      tessellation: browserTessellation,
    },
    bookmarkNames: viewBookmarks.map((b) => b.name),
    planes: planesModel.list().map((p) => ({ id: p.id, name: p.name, visible: !visibilityState.isPlaneHidden(p.id) })),
    origin: {
      grid: viewer.isGridVisible(),
      axes: { x: viewer.isAxisVisible("x"), y: viewer.isAxisVisible("y"), z: viewer.isAxisVisible("z") },
      planes: { xy: viewer.isOriginPlaneVisible("xy"), xz: viewer.isOriginPlaneVisible("xz"), yz: viewer.isOriginPlaneVisible("yz") },
    },
    bodies: bodies.map((b) => ({
      id: b.id,
      label: b.label,
      faceCount: b.faceCount,
      hidden: visibilityState.isTreeGroupHidden(b.id),
      color: colorOf(b.id),
    })),
    sketchOps,
    sketches: showFallbackSketches && sketches
      ? { id: sketches.id, hidden: visibilityState.isTreeGroupHidden(sketches.id), faceCount: sketches.faceCount, guide: fallbackGuide }
      : null,
    ops: ops.map((o, i) => ({ label: o.label ?? describeOp(o), suppressed: o.suppressed === true, baked: i < savePoint, guide: (o as { guide?: boolean }).guide === true, folder: o.folder })),
    parts: parts.map((p, i) => ({ name: p.name, color: p.color, hidden: visibilityState.isPartHidden(i) })),
    layers: layersModel.list().map((l) => ({ id: l.id, name: l.name, color: l.color, visible: l.visible })),
  });
}

/** Shows/hides the Browser section (display only; the caller saves). */
function setBrowserOpen(open: boolean): void {
  const el = document.getElementById("browser-panel");
  if (!el) return;
  el.hidden = !open;
  document.getElementById("browser-toggle")?.setAttribute("aria-checked", String(open));
}

function refreshBrowser(): void {
  if (!browserPanel) return;
  lastBrowserGroups = buildBrowserGroups();
  browserPanel.render(lastBrowserGroups);
}

/** Toggles one row's visibility through the mirrored panel's own call. */
function browserToggleRow(rowId: string): void {
  const r = parseRowId(rowId);
  if (!r) return;
  switch (r.kind) {
    case "body": {
      visibilityState.toggleTreeGroupHidden(r.key);
      viewer.setGroupsVisible([r.key], !visibilityState.isTreeGroupHidden(r.key));
      treePanel.refreshVisibility();
      break;
    }
    case "sketch": {
      if (r.key.startsWith("op:")) {
        const opIndex = Number(r.key.slice(3));
        if (Number.isInteger(opIndex)) {
          visibilityState.toggleSketchOpHidden(opIndex);
          applyVisibilityState();
        }
      } else {
        visibilityState.toggleTreeGroupHidden(r.key);
        viewer.setGroupsVisible([r.key], !visibilityState.isTreeGroupHidden(r.key));
        treePanel.refreshVisibility();
      }
      break;
    }
    case "part": {
      visibilityState.toggleHiddenPart(Number(r.key));
      applyVisibilityState();
      partsPanel.render(partsModel.list());
      break;
    }
    case "layer": {
      const layer = layersModel.find(r.key);
      if (layer) layersModel.setVisible(r.key, !layer.visible);
      break;
    }
    case "op": {
      const i = Number(r.key);
      const op = editsModel.list()[i];
      if (op && i >= editsModel.savePoint) editsModel.setState(i, { suppressed: op.suppressed !== true });
      break;
    }
    case "plane": {
      visibilityState.togglePlaneHidden(r.key);
      viewer.setConstructionPlaneVisible(r.key, !visibilityState.isPlaneHidden(r.key));
      break;
    }
    case "origin": {
      if (r.key === "grid") {
        viewer.setGridVisible(!viewer.isGridVisible());
        document.getElementById("grid")?.setAttribute("aria-checked", String(viewer.isGridVisible()));
      } else if (r.key === "axis-x" || r.key === "axis-y" || r.key === "axis-z") {
        const axis = r.key.slice(5) as "x" | "y" | "z";
        viewer.setAxisVisible(axis, !viewer.isAxisVisible(axis));
      } else if (r.key === "plane-xy" || r.key === "plane-xz" || r.key === "plane-yz") {
        const plane = r.key.slice(6) as "xy" | "xz" | "yz";
        viewer.setOriginPlaneVisible(plane, !viewer.isOriginPlaneVisible(plane));
      }
      break;
    }
  }
}

function browserToggle(rowId: string): void {
  const g = parseRowId(rowId);
  if (g?.kind === "group") {
    // A group eye drives every row to one state: all visible unless they all already are.
    const group = lastBrowserGroups.find((x) => x.id === g.key);
    if (!group) return;
    const target = group.eye === "on" ? "off" : "on";
    for (const row of group.rows) if (row.eye !== null && row.eye !== target) browserToggleRow(row.id);
  } else {
    browserToggleRow(rowId);
  }
  refreshBrowser();
}

function browserActivate(rowId: string): void {
  const r = parseRowId(rowId);
  if (!r) return;
  if (r.kind === "view") {
    const bm = viewBookmarks[Number(r.key)];
    if (bm) applyBookmark(bm);
  } else if (r.kind === "plane") {
    const plane = planesModel.find(r.key);
    if (plane && planesClipHandle) planesClipHandle.applyDerivedPlane(new THREE.Vector3(...plane.normal), new THREE.Vector3(...plane.point), plane.name);
  } else if (r.kind === "body") {
    viewer.highlightGroups([r.key]);
  } else if (r.kind === "sketch") {
    if (r.key.startsWith("op:")) {
      const entry = lastSketchEntities.find((s) => s.op === Number(r.key.slice(3)));
      if (entry) {
        selection.clear();
        for (const faceId of entry.faceIds) selection.add({ entityType: "surface", entityId: faceId });
        for (const edgeId of entry.edgeIds) selection.add({ entityType: "line", entityId: edgeId });
        renderHighlight();
      }
    } else {
      viewer.highlightGroups([r.key]);
    }
  }
}

let variableSweepRequestId: string | null = null;
let variableRangeRequest: { requestId: string; variable: string } | null = null;
const variablesPanel = new VariablesPanel(document.getElementById("variables-section")!, {
  onAdd: () => variablesModel.add(),
  onRename: (index, name) => {
    const before = variablesModel.list()[index]?.name;
    const ok = variablesModel.rename(index, name);
    // Carry every configuration's override across the rename.
    if (ok && before !== undefined) {
      const after = variablesModel.list()[index]?.name;
      if (after !== undefined && after !== before) configurationsModel.renameVariable(before, after);
    }
    return ok;
  },
  onSetExpr: (index, expr) => variablesModel.setExpr(index, expr),
  onRemove: (index) => variablesModel.remove(index),
  onSetComment: (index, comment) => variablesModel.setComment(index, comment),
  onSetTolerance: (index, text) => variablesModel.setTolerance(index, text),
  onToggleFavourite: (index) => variablesModel.toggleFavourite(index),
  onSelectOp: (opIndex) => editsPanel.revealRow(opIndex),
  onRefresh: () => renderEditsUi(),
  onMove: (index, delta) => variablesModel.move(index, delta),
  onImport: (fileName, bytes) => {
    const freecad = isZip(bytes);
    const text = freecad ? "" : new TextDecoder().decode(bytes);
    const parse = freecad ? (_: string, list: ParamVariable[]) => parseVariablesFcstd(bytes, list) : /\.json$/i.test(fileName) ? parseVariablesJson : parseVariablesCsv;
    let plan: VariableImportResult;
    try {
      plan = parse(text, variablesModel.list());
    } catch (err) {
      return setStatus((err as Error).message, true);
    }
    variablesPanel.showImportPreview([...describeVariableImport(plan), ...(freecad ? [FCSTD_VARIABLES_NOTE] : [])], plan.added.length + plan.updated.length > 0, () => {
      // Parsed again: the list may have changed while the preview was open.
      const current = parse(text, variablesModel.list());
      variablesModel.applyImport(current);
      const skipped = current.rejected.length ? `; ${current.rejected.length} rejected` : "";
      setStatus(`Imported: ${current.added.length} added, ${current.updated.length} changed${skipped}`, current.rejected.length > 0);
    });
  },
  onExport: (format) =>
    post({
      type: "exportVariables",
      format,
      text: format === "json" ? serializeVariablesJson(variablesModel.list()) : serializeVariablesCsv(variablesModel.list()),
    }),
  onLiveChange: (live) => {
    variablesModel.setDeferred(!live);
    variablesPanel.setDeferState(!live, variablesModel.hasPendingChanges);
  },
  onApply: () => {
    variablesModel.commit();
    variablesPanel.setDeferState(variablesModel.isDeferred, variablesModel.hasPendingChanges);
  },
  onRevert: () => {
    variablesModel.revert();
    renderEditsUi();
  },
  onFindRange: (variable) => {
    if (variableRangeRequest) return void setStatus("A range search is already running.", true);
    const requestId = `vr-${Date.now()}-${Math.random()}`;
    variableRangeRequest = { requestId, variable };
    variablesPanel.setRange(variable, "Searching…");
    post({ type: "variableRangeRequest", requestId, variable });
  },
  onRunSweep: (req) => {
    const requestId = `vs-${Date.now()}-${Math.random()}`;
    variableSweepRequestId = requestId;
    post({
      type: "variableSweepRequest",
      requestId,
      axisName: req.name,
      points: req.points,
    });
  },
  onCancelSweep: () => {
    if (!variableSweepRequestId) return;
    post({ type: "variableSweepCancel", requestId: variableSweepRequestId });
    variableSweepRequestId = null;
  },
  onEditField: (opIndex, path, value) => {
    if (opIndex < editsModel.savePoint) return void setStatus(SAVE_POINT_REFUSAL, true);
    const op = editsModel.list()[opIndex];
    const segs = parseFieldPath(path);
    if (!op || !segs || !setNumericField(op, segs, value)) return;
    const next = validateEditOp(op);
    if (!next) return void setStatus(`${path} = ${value} is not valid for this op`, true);
    editsModel.replaceAt(opIndex, next);
  },
  onPromote: (opIndex, path) => {
    if (opIndex < editsModel.savePoint) return void setStatus(SAVE_POINT_REFUSAL, true);
    const op = editsModel.list()[opIndex];
    const segs = parseFieldPath(path);
    const value = op && segs ? getNumericField(op, segs) : null;
    if (!op || value === null) return;
    const base = `${op.op.replace(/^add/, "").replace(/^./, (c) => c.toLowerCase())}_${path.replace(/\[(\d+)\]/g, "$1")}`.replace(/[^A-Za-z0-9_]/g, "");
    let name = base;
    for (let n = 2; variablesModel.list().some((v) => v.name === name); n++) name = `${base}${n}`;
    const promoted = promoteField(op, path, name);
    if (!promoted) return void setStatus(`Cannot promote ${path}`, true);
    // Variable first (silent), then the op replace fires ONE sync with both in place.
    const wasDeferred = variablesModel.isDeferred;
    variablesModel.load([...variablesModel.list(), { name, expr: String(value), value }]);
    if (wasDeferred) variablesModel.commit();
    editsModel.replaceAt(opIndex, promoted);
    setStatus(`Created variable ${name} = ${value}`, false);
  },
  report: (text, isError) => setStatus(text, isError),
});

// Config Table: built into the Variables section (before "Model parameters").
const configTablePanel = new ConfigTablePanel(
  document.getElementById("variables-section")!,
  document.getElementById("model-params-title"),
  {
    onAdd: (name, copyFrom) => configurationsModel.add(name, copyFrom),
    onRemove: (name) => configurationsModel.remove(name),
    onRename: (from, to) => configurationsModel.rename(from, to),
    onActivate: (name) => configurationsModel.activate(name),
    onSetCell: (name, variable, expr, baseExpr) => configurationsModel.setCell(name, variable, expr, baseExpr),
    onSetSuppressed: (name, indices) => configurationsModel.setSuppressed(name, indices, editsModel.savePoint),
    report: (text, isError) => setStatus(text, isError),
  }
);

/** Guidance shown when an edit targets ops at or inside the save point (Tier 0
 * Phase 2 — those ops live in the source file itself, not the sidecar). */
const SAVE_POINT_REFUSAL =
  "That op is already saved into the file itself — it cannot be undone or removed. Use File ▸ Revert File to drop back to the save.";

/** Captured boolean operand A (volume ids); operand B is the live selection. */
let booleanA: string[] = [];
/** One captured loft section: a single face, or the edges of one wire. */
type LoftSection = { kind: "face"; ids: string[] } | { kind: "edges"; ids: string[] };
/** Sweep's captured path edge — see `EditsPanelCallbacks.onCaptureSweepPath`. */
let sweepPath: string[] | null = null;
/** Extrude's captured terminator face — see `EditsPanelCallbacks.onCaptureTerminator`. */
let extrudeTerminator: string | null = null;
/** Rib's captured terminator face — see `EditsPanelCallbacks.onCaptureRibTerminator`. */
let ribTerminator: string | null = null;
/** Loft's captured sections — see `EditsPanelCallbacks.onCaptureLoftSection`. */
let loftSections: LoftSection[] = [];
/** Loft's captured guide rail (edge ids) — see `EditsPanelCallbacks.onCaptureLoftRail`. */
let loftRail: string[] = [];
const selectedVolumes = (): string[] =>
  selection.list().filter((e) => e.entityType === "volume").map((e) => e.entityId);

/** Explode's live-preview state — `null` when no preview is in progress.
 * Captured lazily on the first slider `input` event (see `onExplodePreview`
 * below) so a session always starts from a fresh, pristine base. */
let explodePreviewBases: ExplodeBase[] | null = null;

/** Set by `setupMarkupControls()` once the Markup overlay is wired up;
 * called on every genuinely new model load (`case "geometry":`,
 * `loadMeshObjectFromUrl()`) — unlike the mesh/measurement overlays, markup
 * strokes aren't geometrically stale (they're plain screen-space pixels with
 * no reference to the model at all), but leaving them plastered over a
 * totally different part is confusing more often than useful, so a fresh
 * model load clears them, same as opening a new document resets every other
 * session-only display state. */
let clearMarkupOverlay: (() => void) | null = null;

/** Restores any in-progress Explode preview to its pristine positions and
 * clears the session — called both when the user leaves the Explode form
 * without applying, and right before the real op-stack commit (which
 * rebuilds everything from the authoritative op-list anyway). */
function cancelExplodePreview(): void {
  if (!explodePreviewBases) return;
  const model = viewer.getModel();
  if (model) {
    resetExplodePreview(explodePreviewBases);
    viewer.requestRender();
  }
  explodePreviewBases = null;
}

// ── Named-pose + joint preview pickers (roadmap 6.2) ─────────────────────
// Poses and checking-only joints ride `<model>.parts.json` (authored by
// set_named_pose / set_joint) and the host posts them as `namedPoses` and
// `joints`. Selecting a pose or scrubbing a joint applies the ordinary rotate/
// translate affine to the named Part's top-level solid groups for inspection
// only; nothing is committed, written or persisted. Both pickers share one
// pristine-base snapshot and are mutually exclusive (Assembled restores both).
let namedPoses: NamedPose[] = [];
let storedJoints: Joint[] = [];
let activePoseName: string | null = null;
let activeJointName: string | null = null;
let activeJointValue = 0;
let posePreviewBases: PosePreviewBase[] | null = null;
const poseBox = document.getElementById("poses-box");
const poseSelect = document.getElementById("pose-select") as HTMLSelectElement | null;
const jointsBox = document.getElementById("joints-box");
const jointSelect = document.getElementById("joint-select") as HTMLSelectElement | null;
const jointValueInput = document.getElementById("joint-value") as HTMLInputElement | null;
const jointValueLabel = document.getElementById("joint-value-label");

function resetJointValueInput(): void {
  if (!jointValueInput) return;
  jointValueInput.disabled = true;
  jointValueInput.min = "0";
  jointValueInput.max = "100";
  jointValueInput.step = "1";
  jointValueInput.value = "0";
  if (jointValueLabel) jointValueLabel.textContent = "—";
}

function syncJointControls(): void {
  const joint = activeJointName ? storedJoints.find((j) => j.name === activeJointName) : undefined;
  if (jointSelect) jointSelect.value = activeJointName ?? "";
  if (!joint) {
    resetJointValueInput();
    return;
  }
  activeJointValue = Math.min(joint.max, Math.max(joint.min, activeJointValue));
  if (jointValueInput) {
    const span = joint.max - joint.min;
    const step = span > 0 ? (span >= 20 ? 1 : span / 100) : 1;
    jointValueInput.disabled = false;
    jointValueInput.min = String(joint.min);
    jointValueInput.max = String(joint.max);
    jointValueInput.step = String(step);
    jointValueInput.value = String(activeJointValue);
  }
  if (jointValueLabel) {
    const unit = joint.type === "revolute" ? "°" : "";
    jointValueLabel.textContent = `${formatDisplayNumber(activeJointValue, undefined, { maximumFractionDigits: 4 })}${unit}`;
  }
}

function renderJointPicker(): void {
  if (!jointsBox || !jointSelect) return;
  if (activeJointName && !storedJoints.some((j) => j.name === activeJointName)) {
    activeJointName = null;
    activeJointValue = 0;
    if (!activePoseName) {
      const model = viewer.getModel();
      if (model && posePreviewBases) {
        resetPosePreview(posePreviewBases);
        viewer.requestRender();
      }
      posePreviewBases = null;
    }
  }
  jointsBox.hidden = storedJoints.length === 0;
  jointSelect.innerHTML = "";
  const assembled = document.createElement("option");
  assembled.value = "";
  assembled.textContent = "Assembled";
  jointSelect.appendChild(assembled);
  for (const joint of storedJoints) {
    const option = document.createElement("option");
    option.value = joint.name;
    option.textContent = joint.name;
    jointSelect.appendChild(option);
  }
  jointSelect.disabled = storedJoints.length === 0;
  syncJointControls();
}

function renderPosePicker(): void {
  if (!poseBox || !poseSelect) return;
  if (activePoseName && !namedPoses.some((p) => p.name === activePoseName)) {
    activePoseName = null;
    if (!activeJointName) {
      const model = viewer.getModel();
      if (model && posePreviewBases) {
        resetPosePreview(posePreviewBases);
        viewer.requestRender();
      }
      posePreviewBases = null;
    }
  }
  poseBox.hidden = namedPoses.length === 0;
  const wanted = activePoseName ?? "";
  poseSelect.innerHTML = "";
  const assembled = document.createElement("option");
  assembled.value = "";
  assembled.textContent = "Assembled";
  poseSelect.appendChild(assembled);
  for (const pose of namedPoses) {
    const option = document.createElement("option");
    option.value = pose.name;
    option.textContent = pose.name;
    poseSelect.appendChild(option);
  }
  poseSelect.value = wanted;
  poseSelect.disabled = namedPoses.length === 0;
}

/** Restores the assembled display and clears both picker states. */
function clearAssemblyPreview(): void {
  const model = viewer.getModel();
  if (model && posePreviewBases) resetPosePreview(posePreviewBases);
  posePreviewBases = null;
  activePoseName = null;
  activeJointName = null;
  activeJointValue = 0;
  if (poseSelect) poseSelect.value = "";
  syncJointControls();
  if (model) viewer.requestRender();
}

/** Shows an exploded view with `played` of its steps done. 0 puts every part back. */
function previewExploded(steps: ExplodedStep[], played: number): void {
  cancelExplodePreview();
  clearAssemblyPreview();
  const model = viewer.getModel();
  if (!model || played <= 0) return;
  posePreviewBases = capturePosePreview(model);
  const { moves } = explodedMoves({ name: "", steps }, partsModel.list(), played);
  for (const b of posePreviewBases) {
    const by = moves.get(b.solidId);
    if (by) b.object.position.add(new THREE.Vector3(...total(by)));
  }
  viewer.requestRender();
}

/** Applies a named pose from the picker, or `""` (Assembled) to restore. */
function applyPoseByName(name: string): void {
  cancelExplodePreview();
  const model = viewer.getModel();
  if (!name) {
    clearAssemblyPreview();
    return;
  }
  const entry = namedPoses.find((p) => p.name === name);
  if (!entry || !model) {
    clearAssemblyPreview();
    if (entry && !model) setStatus("Open a model to preview a named pose.", true);
    return;
  }
  const parts = partsModel.list();
  const resolved = resolveNamedPose(entry, parts);
  if (Object.keys(resolved.pose).length === 0) {
    clearAssemblyPreview();
    const why = resolved.warnings.length > 0 ? resolved.warnings.join(" ") : "no matching Parts.";
    setStatus(`Named pose "${name}" moves no current Part — ${why}`, true);
    return;
  }
  if (!posePreviewBases) posePreviewBases = capturePosePreview(model);
  const result = applyPosePreview(posePreviewBases, parts, resolved.pose);
  assemblyPanel.reset(false);
  activePoseName = name;
  activeJointName = null;
  activeJointValue = 0;
  renderPosePicker();
  syncJointControls();
  viewer.requestRender();
  const warnings = [...resolved.warnings, ...result.warnings];
  setStatus(
    `Previewing pose "${name}" — ${result.movedParts.length} part(s) moved, display only (no edit op or sidecar write).${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
    result.movedParts.length === 0
  );
}

/** Applies a stored checking-only joint at `parameter` (limited to [min, max]),
 * or `""` (Assembled) to restore. */
function applyJointPreview(name: string, parameter?: number): void {
  cancelExplodePreview();
  const model = viewer.getModel();
  if (!name) {
    clearAssemblyPreview();
    return;
  }
  const joint = storedJoints.find((j) => j.name === name);
  if (!joint || !model) {
    clearAssemblyPreview();
    if (joint && !model) setStatus("Open a model to preview a joint.", true);
    return;
  }
  const parts = partsModel.list();
  const part = resolveJointPart(joint, parts);
  if (!part) {
    clearAssemblyPreview();
    setStatus(`Joint "${name}" refers to a Part that no longer exists (${joint.part}${joint.partId ? ` / ${joint.partId}` : ""}).`, true);
    return;
  }
  const requested = parameter !== undefined && Number.isFinite(parameter)
    ? parameter
    : activeJointName === name
      ? activeJointValue
      : joint.min;
  const value = Math.min(joint.max, Math.max(joint.min, requested));
  if (!posePreviewBases) posePreviewBases = capturePosePreview(model);
  const pose = jointPoseAt(joint, value);
  const result = applyPosePreview(posePreviewBases, parts, { [part.name]: pose });
  assemblyPanel.reset(false);
  activeJointName = name;
  activeJointValue = value;
  activePoseName = null;
  renderPosePicker();
  syncJointControls();
  viewer.requestRender();
  const unit = joint.type === "revolute" ? "°" : "";
  setStatus(
    `Previewing joint "${name}" at ${formatDisplayNumber(value, undefined, { maximumFractionDigits: 4 })}${unit} — ${result.movedParts.length} part(s) moved, display only (no edit op or sidecar write).${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`,
    result.movedParts.length === 0
  );
}

poseSelect?.addEventListener("change", () => applyPoseByName(poseSelect.value));
jointSelect?.addEventListener("change", () => applyJointPreview(jointSelect.value));
jointValueInput?.addEventListener("input", () => {
  if (!activeJointName) return;
  const value = Number(jointValueInput.value);
  if (Number.isFinite(value)) applyJointPreview(activeJointName, value);
});
renderPosePicker();
renderJointPicker();

// ── Transform Gizmo (roadmap "Transform gizmo", closed) ──────────────────
// Three.js's own `TransformControls` (viewer.ts's thin wrapper) drives a
// LIVE PREVIEW of the currently-open translate/rotate/scale form — dragging
// never itself pushes an edit op; Apply is still the only thing that does
// (the same non-negotiable invariant `explodePreview.ts`'s slider already
// established, and reused here on purpose rather than a second write path
// that would bypass `EditsModel`'s push/undo/redo/remove contract).

type GizmoMode = "translate" | "rotate" | "scale";

/** One targeted volume's pristine transform, captured once per drag
 * (not per frame) — every `objectChange` recomputes from THIS, never from
 * the object's own already-dragged-this-frame state, matching
 * `explodePreview.ts`'s never-compound-onto-the-previous-frame discipline. */
interface GizmoTarget extends TransformBase {
  object: THREE.Object3D;
}

/** Which transform-kind form (if any) is currently open — `null` when no
 * form, or a non-transform form, is open. Set by `EditsPanelCallbacks.
 * onFormChanged`. */
let gizmoMode: GizmoMode | null = null;
/** The Edits panel's currently-open form (any op), for the parameter handle
 * (roadmap 5.5) — set alongside `gizmoMode` in `updateGizmoForForm`. */
let activePanelForm: PanelOpId | null = null;
/** Live parameter-handle state: anchor + axis in BOTH model space (drag math +
 * field semantics) and world space (the viewer's handle meshes), plus which
 * open-form field it edits (extrude length, hole depth, linear-pattern
 * spacing). `null` when no handle is attached. */
interface ParamHandleState {
  form: PanelOpId;
  field: string;
  label: string;
  unit: string;
  anchorModel: THREE.Vector3;
  dirModelUnit: THREE.Vector3;
  anchorWorld: THREE.Vector3;
  dirWorldUnit: THREE.Vector3;
  knobRadius: number;
}
let paramHandle: ParamHandleState | null = null;
/** A handle drag that landed on a variable-/expression-bound field and is
 * waiting for the inline confirmation row; the form field text stays untouched
 * until Confirm. */
let pendingHandleConfirm: {
  field: string;
  label: string;
  unit: string;
  value: number;
  binding: NumericFieldBinding;
  originalValue: number;
} | null = null;
/** Captured once at the first move of a drag so the initial binding and value
 * survive every move (and a pending proposal can be cancelled back to them). */
let handleDragBaseline: { field: string; info: NumericFieldBinding; startValue: number } | null = null;
let handleValueBox: HTMLDivElement | null = null;

function hideHandleValueBox(): void {
  if (handleValueBox) handleValueBox.style.display = "none";
}

function clearParamHandleState(): void {
  if (pendingHandleConfirm) {
    editsPanel.clearBindingProposal(pendingHandleConfirm.field);
    pendingHandleConfirm = null;
  }
  paramHandle = null;
  viewer.clearExtrudeHandle();
  hideHandleValueBox();
}

/** The live face object for a `face-N` id (deep traversal — faces nest inside
 * solid groups, unlike volumes which are top-level). */
function resolveSurfaceObject(id: string): THREE.Object3D | null {
  const model = viewer.getModel();
  if (!model) return null;
  let found: THREE.Object3D | null = null;
  model.traverse((o) => {
    if (!found && o.userData.entityType === "surface" && o.userData.entityId === id) found = o;
  });
  return found;
}

function combinedSelectionCenter(ids: string[], kind: "surface" | "volume"): THREE.Vector3 | null {
  const box = new THREE.Box3();
  let any = false;
  for (const id of ids) {
    const obj = kind === "surface" ? resolveSurfaceObject(id) : resolveVolumeObject(id);
    if (obj) {
      box.union(new THREE.Box3().setFromObject(obj));
      any = true;
    }
  }
  return any && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : null;
}

/** (Re)attaches the open form's parameter handle. Per-op anchors/axes:
 * Extrude = profile-face centre + `dir`×`length`; holes = mouth `position` +
 * `axis`×`depth`; linear pattern = selected-volumes centre + `direction`×
 * `spacing`. Any missing piece (no form, no selection, a field that doesn't
 * resolve, a captured terminator) clears the handle. Never yanks it mid-drag
 * or while a confirmation row awaits an answer. */
function refreshParamHandle(): void {
  if (viewer.isHandleDragging()) return;
  if (pendingHandleConfirm) {
    const field = pendingHandleConfirm.field;
    pendingHandleConfirm = null;
    editsPanel.clearHandleConfirm();
    editsPanel.clearBindingProposal(field);
  }
  const form = activePanelForm;
  if (!form) {
    clearParamHandleState();
    return;
  }
  const upAxis = viewer.getUpAxis();
  const knobRadius = Math.max((viewer.getModelExtents()?.diagonal ?? 100) * 0.02, 1e-6);
  const vecDirModel = (dir: Vec3 | null): THREE.Vector3 | null => {
    if (!dir) return null;
    const v = new THREE.Vector3(dir[0], dir[1], dir[2]);
    return v.lengthSq() < 1e-18 ? null : v.normalize();
  };
  const worldDirOf = (dir: THREE.Vector3): THREE.Vector3 => {
    const t = modelToWorldVector([dir.x, dir.y, dir.z], upAxis);
    return new THREE.Vector3(t[0], t[1], t[2]).normalize();
  };
  const worldPointOf = (p: Vec3): THREE.Vector3 => {
    const t = modelToWorldVector([p[0], p[1], p[2]], upAxis);
    return new THREE.Vector3(t[0], t[1], t[2]);
  };
  let field = "";
  let label = "";
  let anchorModel: THREE.Vector3 | null = null;
  let dirModelUnit: THREE.Vector3 | null = null;
  let anchorWorld: THREE.Vector3 | null = null;
  let dirWorldUnit: THREE.Vector3 | null = null;

  if (form === "extrude") {
    if (editsPanel.isTerminatorCaptured()) {
      clearParamHandleState();
      return;
    }
    field = "length";
    label = "Length";
    const dir = vecDirModel(editsPanel.getVecField("dir"));
    const faceIds = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    const centreWorld = faceIds.length > 0 ? combinedSelectionCenter(faceIds, "surface") : null;
    if (!dir || !centreWorld) {
      clearParamHandleState();
      return;
    }
    anchorWorld = centreWorld;
    const anchorTuple = worldToModelVector([centreWorld.x, centreWorld.y, centreWorld.z], upAxis);
    anchorModel = new THREE.Vector3(anchorTuple[0], anchorTuple[1], anchorTuple[2]);
    dirModelUnit = dir;
    dirWorldUnit = worldDirOf(dir);
  } else if (form === "addHole" || form === "addCounterboreHole" || form === "addCountersinkHole") {
    field = "depth";
    label = "Depth";
    const pos = editsPanel.getVecField("position");
    const dir = vecDirModel(editsPanel.getVecField("axis"));
    if (!pos || !dir) {
      clearParamHandleState();
      return;
    }
    anchorModel = new THREE.Vector3(pos[0], pos[1], pos[2]);
    anchorWorld = worldPointOf(pos);
    dirModelUnit = dir;
    dirWorldUnit = worldDirOf(dir);
  } else if (form === "patternLinear") {
    field = "spacing";
    label = "Spacing";
    const dir = vecDirModel(editsPanel.getVecField("direction"));
    const volumeIds = selectedVolumes();
    const centreWorld = volumeIds.length > 0 ? combinedSelectionCenter(volumeIds, "volume") : null;
    if (!dir || !centreWorld) {
      clearParamHandleState();
      return;
    }
    anchorWorld = centreWorld;
    const anchorTuple = worldToModelVector([centreWorld.x, centreWorld.y, centreWorld.z], upAxis);
    anchorModel = new THREE.Vector3(anchorTuple[0], anchorTuple[1], anchorTuple[2]);
    dirModelUnit = dir;
    dirWorldUnit = worldDirOf(dir);
  } else {
    clearParamHandleState();
    return;
  }

  const info = editsPanel.inspectNumField(field);
  if (!info || info.value === null || !anchorModel || !dirModelUnit || !anchorWorld || !dirWorldUnit) {
    clearParamHandleState();
    return;
  }
  paramHandle = {
    form,
    field,
    label,
    unit: "mm",
    anchorModel,
    dirModelUnit,
    anchorWorld,
    dirWorldUnit,
    knobRadius,
  };
  viewer.setExtrudeHandle(anchorWorld, dirWorldUnit, info.value, knobRadius);
}

/** Positions/shows the drag value box at the handle knob (canvas-fixed). */
function showHandleValueBox(value: number, binding?: NumericFieldBinding | null, state: ParamHandleState | null = paramHandle): void {
  if (!handleValueBox) {
    handleValueBox = document.createElement("div");
    handleValueBox.id = "param-handle-value";
    handleValueBox.style.cssText =
      "position:fixed;z-index:60;pointer-events:none;display:none;padding:2px 7px;font-size:12px;font-family:var(--vscode-editor-font-family,monospace);background:var(--vscode-editorWidget-background,#252526);color:var(--vscode-editorWidget-foreground,#ccc);border:1px solid var(--vscode-widget-border,#454545);border-radius:3px;white-space:nowrap;";
    document.body.appendChild(handleValueBox);
  }
  handleValueBox.textContent = formatHandleBox(state?.label ?? "", value, state?.unit ?? "mm", binding);
  const point = viewer.handleScreenPoint();
  const canvas = viewer.getCanvasElement();
  if (!point || !canvas) {
    handleValueBox.style.display = "none";
    return;
  }
  const rect = canvas.getBoundingClientRect();
  handleValueBox.style.left = `${rect.left + point.x + 14}px`;
  handleValueBox.style.top = `${rect.top + point.y - 10}px`;
  handleValueBox.style.display = "block";
}
/** Non-null only WHILE a drag is in progress (set on `dragging-changed`
 * true, cleared on Apply/cancel) — `null` between drags, even though the
 * live-previewed positions remain displayed until Apply or a form/selection
 * change discards them. */
let gizmoTargets: GizmoTarget[] | null = null;

// ── Grid/entity snapping (roadmap "Grid and entity snapping", closed) ────
// Session-only, like every other Appearance-group control (opacity,
// background, edge visibility) — never persisted. Wired from
// `setupViewMenu()`/`setupAppearanceControls()`; read from the gizmo's
// `onChange` handler below. Entity-point snap takes priority over grid
// snap PER TARGET when both are enabled and a close point is found for
// that specific target — grid snap still applies to any target that
// point-snap didn't resolve.
let snapToGridEnabled = false;
let snapToPointsEnabled = false;
let gridSnapSize = 1;

/** Every `point-N` entity's live world position currently in the model —
 * the entity-point snap candidate set. `point-N` sprites are the ONLY
 * individually-tagged, always-fully-populated point entities (FE-mesh
 * overlay vertices are display-only and excluded from picking already;
 * edge/face-mesh vertices were never separately tagged entities at all) —
 * see AGENTS.md's "Bottom-up wireframe modeling" section.
 *
 * `traverseVisible`, not `traverse` — same load-bearing reason as
 * `picking.ts`'s collectors: a snap candidate is an implicit pick target,
 * and a hidden Part's points must not attract gizmo drags either (three's
 * Raycaster ignores `.visible`; this traversal must not). */
function collectSnapPoints(): THREE.Vector3[] {
  return [...collectPointEntities().values()];
}

/**
 * Every visible `point-N` entity, by id, in WORLD space — shared by gizmo
 * snapping and Clip ▸ 3 Pts.
 *
 * **`getWorldPosition`, not `.position`.** This used to read the local
 * position while being described as world-space; the two diverge whenever an
 * ancestor carries a transform, which for these sprites means during an
 * explode preview (the preview moves the top-level `groupId` groups). Identical
 * whenever no ancestor transform exists, so this is a strict improvement — but
 * it does change where a gizmo drag snaps mid-explode-preview, which is a real
 * if narrow behaviour change rather than a pure refactor.
 */
function collectPointEntities(): Map<string, THREE.Vector3> {
  const points = new Map<string, THREE.Vector3>();
  viewer.getModel()?.traverseVisible((o) => {
    if (o instanceof THREE.Sprite && o.userData.entityType === "point") {
      points.set(String(o.userData.entityId), o.getWorldPosition(new THREE.Vector3()));
    }
  });
  return points;
}

/**
 * Positions of the given `point-N` entities in MODEL coordinates — the frame
 * an edit op's `Vec3`s live in. `worldToLocal` on the model root, not the raw
 * world position: a Z-up source rotates the model root, and an op carrying
 * the rotated world coordinates would build the curve in the wrong place.
 * Plain `traverse` (not `traverseVisible`): a picked point stays usable even if
 * its Part was hidden after picking.
 */
function pointPositionsInModelSpace(ids: string[]): Map<string, Vec3> {
  const want = new Set(ids);
  const out = new Map<string, Vec3>();
  const model = viewer.getModel();
  if (!model) return out;
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (o instanceof THREE.Sprite && o.userData.entityType === "point" && want.has(String(o.userData.entityId))) {
      const local = model.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
      out.set(String(o.userData.entityId), [local.x, local.y, local.z]);
    }
  });
  return out;
}

/** Every `point-N` sprite (hidden Parts included) with its MODEL-space position — for the coincident-point pre-check. */
function allPointPositionsInModelSpace(): Array<{ id: string; position: Vec3 }> {
  const model = viewer.getModel();
  if (!model) return [];
  model.updateMatrixWorld(true);
  const out: Array<{ id: string; position: Vec3 }> = [];
  model.traverse((o) => {
    if (o instanceof THREE.Sprite && o.userData.entityType === "point") {
      const local = model.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
      out.push({ id: String(o.userData.entityId), position: [local.x, local.y, local.z] });
    }
  });
  return out;
}

/** The `pointRefs` a curve draft carries, as an object to spread onto the op (nothing when the draft follows no point). */
function pointRefsOf(d: { pointRefs?: PointRefs } | Record<string, any>): { pointRefs?: PointRefs } {
  return d.pointRefs && Object.keys(d.pointRefs).length > 0 ? { pointRefs: d.pointRefs } : {};
}

function gizmoModeForForm(id: PanelOpId | null): GizmoMode | null {
  return id === "translate" || id === "rotate" || id === "scale" ? id : null;
}

/** Resolves a `solid-N`/`node-N` id to its live top-level `Object3D` — the
 * same single-level (not deep) traversal `explodePreview.ts`'s own
 * `captureExplodeBase` already uses, since a volume's whole transform lives
 * on this one top-level, `groupId`-tagged node regardless of source format. */
function resolveVolumeObject(id: string): THREE.Object3D | null {
  return viewer.getModel()?.children.find((c) => c.userData.groupId === id) ?? null;
}

/** Re-attaches the gizmo at the CURRENT selection's combined bbox centre, or
 * detaches it when there's nothing (compatible) selected. Safe to call at
 * any time EXCEPT mid-drag (a drag must never have its attach target yanked
 * out from under it) — callers gate on `!viewer.isGizmoDragging()`.
 * Unconditionally discards any uncommitted preview first: this is also the
 * SELECTION-change entry point (not just the form-change one, which already
 * cancels via `updateGizmoForForm`), so a leftover live-dragged transform on
 * a since-deselected target must never be left stranded — same "switching
 * away discards the preview" rule `explodePreview.ts`'s form-switch cancel
 * already established, just also triggered by a selection change here. */
function refreshGizmoAttachment(): void {
  cancelGizmoPreview();
  // Selection changes also re-aim the parameter handle (5.5) — its refresh
  // clears on forms without one and never yanks mid-drag.
  refreshParamHandle();
  if (!gizmoMode || viewer.isGizmoDragging()) return;
  const selected = selectedVolumes();
  // Layer lock: a locked entity refuses as a Transform Gizmo target, in the
  // host and the webview alike (roadmap "Layers, distinct from Parts"). The
  // op-builder gate above already refuses at Apply time; refusing the attach
  // itself keeps a locked solid from ever showing a live-dragged preview.
  const lockedIds = layersModel.lockedEntityIds();
  const locked = selected.find((id) => lockedIds.has(id));
  if (locked) {
    viewer.detachTransformGizmo();
    const layer = layersModel.list().find((l) => [...l.volumes, ...l.surfaces, ...l.lines, ...l.points].includes(locked));
    setStatus(`${locked} is on locked layer "${layer?.name ?? locked}" — unlock the layer to transform it.`, true);
    return;
  }
  const objects = selected.map(resolveVolumeObject).filter((o): o is THREE.Object3D => o !== null);
  if (objects.length === 0) {
    viewer.detachTransformGizmo();
    return;
  }
  const box = new THREE.Box3();
  for (const o of objects) box.union(new THREE.Box3().setFromObject(o));
  viewer.attachTransformGizmo(box.getCenter(new THREE.Vector3()), gizmoMode);
}

/** Restores every currently-tracked target to its pristine (pre-drag) base
 * and clears gizmo drag state — called both when the user leaves the form
 * without applying (via `onFormChanged`/selection change) and right before
 * a real op-stack commit, exactly mirroring `cancelExplodePreview` above and
 * for the identical reason: the eventual model rebuild alone isn't
 * synchronous enough (a B-rep edit is an async host round trip) to be
 * trusted to supersede a stale live-dragged position without a visible
 * flash of wrong geometry in between. */
function cancelGizmoPreview(): void {
  if (gizmoTargets) {
    for (const t of gizmoTargets) {
      t.object.position.copy(t.basePosition);
      t.object.quaternion.copy(t.baseQuaternion);
      t.object.scale.copy(t.baseScale);
    }
    viewer.requestRender();
  }
  gizmoTargets = null;
}

/** Called whenever the Edits panel's open form changes — attaches/detaches/
 * retargets the gizmo for translate/rotate/scale, or hides it for every
 * other form (including no form at all). Also re-shows a staged query
 * summary when its form reopens (the row itself re-renders blank — the staged
 * entry lives here, not in the panel). */
function updateGizmoForForm(id: PanelOpId | null): void {
  if (id) {
    const staged = pendingOpQueries.filter((q) => q.form === id);
    if (staged.length > 0) editsPanel.showQueryResult(staged.map((q) => q.summary).join("\n"));
  }
  activePanelForm = id;
  gizmoMode = gizmoModeForForm(id);
  if (!gizmoMode) {
    cancelGizmoPreview();
    viewer.detachTransformGizmo();
    refreshParamHandle();
    return;
  }
  clearParamHandleState();
  refreshGizmoAttachment(); // also discards any preview from the PREVIOUS form/mode
}

let activeRegionGizmo: {
  index: number;
  mode: "translate" | "scale";
  baseRegion: import("../meshOptions").RefinementRegion;
  liveRegion?: import("../meshOptions").RefinementRegion;
} | null = null;

function syncRefinementRegionOverlay(): void {
  const regions = meshingModel.get().refinementRegions ?? [];
  if (activeRegionGizmo && activeRegionGizmo.index >= regions.length) {
    activeRegionGizmo = null;
    viewer.detachTransformGizmo();
  }
  viewer.setRefinementRegions(regions, activeRegionGizmo?.index ?? null, viewer.getModelSpaceBounds());
}

// Parameter-handle drag (roadmap 5.5): world ray → model-space axis
// parameter → the open form's scalar field (the knob is the proxy preview;
// Apply commits through the existing form path). Grid snap rounds the shared
// value once, like the gizmo's grid snap. A variable-/expression-bound field
// is never overwritten mid-drag: the proposal is shown beside the field and a
// confirmation row applies the variable change (or literal replacement) only
// on Confirm; Cancel leaves the field, variable and sidecar untouched.
viewer.setHandleHandlers((ray, phase) => {
  const state = paramHandle;
  if (!state) return;
  const upAxis = viewer.getUpAxis();
  const originTuple = worldToModelVector([ray.origin.x, ray.origin.y, ray.origin.z], upAxis);
  const dirTuple = worldToModelVector([ray.direction.x, ray.direction.y, ray.direction.z], upAxis);
  const t = axisParamForRay(
    new THREE.Vector3(originTuple[0], originTuple[1], originTuple[2]),
    new THREE.Vector3(dirTuple[0], dirTuple[1], dirTuple[2]),
    state.anchorModel,
    state.dirModelUnit
  );
  if (t === null) return;
  const value = snapHandleLength(t, snapToGridEnabled ? gridSnapSize : 0);
  if (phase === "move") {
    if (!handleDragBaseline) {
      const initial = editsPanel.inspectNumField(state.field);
      if (!initial) return;
      if (pendingHandleConfirm) {
        const oldField = pendingHandleConfirm.field;
        pendingHandleConfirm = null;
        editsPanel.clearHandleConfirm();
        editsPanel.clearBindingProposal(oldField);
      }
      handleDragBaseline = { field: state.field, info: initial, startValue: initial.value ?? 0 };
    }
    const base = handleDragBaseline;
    if (base.info.kind === "literal") {
      editsPanel.setNumField(state.field, value);
      viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, value, state.knobRadius);
      showHandleValueBox(value, base.info, state);
    } else {
      pendingHandleConfirm = {
        field: state.field,
        label: state.label,
        unit: state.unit,
        value,
        binding: base.info,
        originalValue: base.startValue,
      };
      editsPanel.setBindingProposal(state.field, `${formatHandleValue(value)} ${state.unit}`);
      viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, value, state.knobRadius);
      showHandleValueBox(value, base.info, state);
    }
    return;
  }
  const base = handleDragBaseline;
  handleDragBaseline = null;
  if (!base) return;
  if (base.info.kind === "literal") {
    editsPanel.setNumField(state.field, value);
    viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, value, state.knobRadius);
    hideHandleValueBox();
    return;
  }
  const proposed = value;
  pendingHandleConfirm = {
    field: state.field,
    label: state.label,
    unit: state.unit,
    value: proposed,
    binding: base.info,
    originalValue: base.startValue,
  };
  viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, proposed, state.knobRadius);
  hideHandleValueBox();
  const binding = base.info;
  const cancelPending = () => {
    pendingHandleConfirm = null;
    editsPanel.clearBindingProposal(state.field);
    viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, base.startValue, state.knobRadius);
    hideHandleValueBox();
  };
  if (binding.kind === "variable" && binding.variable) {
    const variable = binding.variable;
    const current = variablesModel.list().find((v) => v.name === variable);
    if (!current) {
      cancelPending();
      return;
    }
    const usage = variableUsage().get(variable);
    const refs = [
      ...(usage?.ops ?? []).map((o) => ({
        text: `#${o.opIndex + 1} ${o.op} — ${o.fields.join(", ")}`,
        title: `Operation ${o.op} references ${variable} in ${o.fields.join(", ")}`,
      })),
      ...(usage?.variables ?? []).map((n) => ({
        text: `variable ${n}`,
        title: `Variable ${n} references ${variable}`,
      })),
    ];
    editsPanel.showHandleConfirm({
      field: state.field,
      title: `Change variable ${variable}?`,
      message:
        `Dragging ${state.label} proposes ${formatHandleValue(proposed)} ${state.unit}. Confirm sets variable ${variable} to ${formatHandleValue(proposed)} ` +
        `(currently ${current.expr}); every operation or variable referencing ${variable} re-resolves on the next replay.` +
        (refs.length === 0 ? " No other operation currently references it." : ""),
      refs,
      confirmLabel: `Set ${variable} = ${formatHandleValue(proposed)}`,
      onConfirm: () => {
        pendingHandleConfirm = null;
        editsPanel.clearBindingProposal(state.field);
        const idx = variablesModel.list().findIndex((v) => v.name === variable);
        if (idx < 0) {
          setStatus(`Variable ${variable} no longer exists — nothing changed.`, true);
          viewer.setExtrudeHandle(state.anchorWorld, state.dirWorldUnit, base.startValue, state.knobRadius);
          return;
        }
        variablesModel.setExpr(idx, String(Math.round(proposed * 1e6) / 1e6));
        if (variablesModel.isDeferred) {
          variablesModel.commit();
          variablesPanel.setDeferState(variablesModel.isDeferred, variablesModel.hasPendingChanges);
        }
        setStatus(`Updated variable ${variable} = ${formatHandleValue(proposed)}; referencing operations re-resolve on replay.`);
        refreshParamHandle();
      },
      onCancel: cancelPending,
    });
  } else {
    editsPanel.showHandleConfirm({
      field: state.field,
      title: "Replace expression?",
      message: `Dragging ${state.label} proposes ${formatHandleValue(proposed)} ${state.unit}. The field is bound to "${binding.rawText}" ` +
        `(currently ${formatHandleValue(binding.value ?? base.startValue)} ${state.unit}); confirming replaces the expression with the literal ${formatHandleValue(proposed)}.`,
      refs: [],
      confirmLabel: `Replace with ${formatHandleValue(proposed)} ${state.unit}`,
      onConfirm: () => {
        pendingHandleConfirm = null;
        editsPanel.clearBindingProposal(state.field);
        editsPanel.setNumField(state.field, proposed);
        setStatus(`Replaced ${state.label} expression with ${formatHandleValue(proposed)} ${state.unit}.`);
        refreshParamHandle();
      },
      onCancel: cancelPending,
    });
  }
});

viewer.setGizmoHandlers(
  () => {
    if (activeRegionGizmo) {
      const d = viewer.getGizmoDelta();
      const upAxis = viewer.getUpAxis();
      const updated = applyGizmoDeltaToRegion(activeRegionGizmo.baseRegion, {
        positionDelta: worldToModelVector([d.positionDelta.x, d.positionDelta.y, d.positionDelta.z], upAxis),
        scaleDelta: worldScaleToModelScale([d.scaleDelta.x, d.scaleDelta.y, d.scaleDelta.z], upAxis),
      });
      activeRegionGizmo.liveRegion = updated;
      const regions = [...(meshingModel.get().refinementRegions ?? [])];
      regions[activeRegionGizmo.index] = updated;
      viewer.setRefinementRegions(regions, activeRegionGizmo.index, viewer.getModelSpaceBounds());
      return;
    }
    // Fires continuously while dragging ("objectChange"). `gizmoTargets` is
    // guaranteed non-null here (set on drag-start, just below) — Three.js
    // never fires this event outside an active drag.
    if (!gizmoTargets || !gizmoMode) return;
    // Convert world→model ONCE, before grid snap and before any form-field
    // write: bases, snap candidates and op fields are all model-space,
    // while the proxy delta is world-space (identity under y-up).
    const d = gizmoDeltaToModelSpace(viewer.getGizmoDelta(), viewer.getUpAxis());
    // Grid snap rounds the SHARED delta once (before the per-target loop) so
    // a multi-target drag still moves as one rigid group — see
    // `snapTranslateDelta`'s doc comment for why this must NOT be computed
    // per-target. Entity-point snap is the opposite: it's inherently a
    // per-object precision operation (aligning THIS object's resulting
    // position onto some nearby existing point), so it's resolved inside
    // the loop below, once per target, and — when it finds a candidate —
    // wins over the grid-snapped position for that one target only.
    if (gizmoMode === "translate" && snapToGridEnabled) {
      d.positionDelta.copy(snapTranslateDelta(d.positionDelta, gridSnapSize));
    }
    const snapCandidates = gizmoMode === "translate" && snapToPointsEnabled ? collectSnapPoints() : null;
    const snapTolerance = (viewer.getModelExtents()?.diagonal ?? 0) * 0.01;
    // The delta Apply will commit. It is the shared drag delta except for the
    // one case where entity-point snap can be expressed as a single vector:
    // exactly ONE target resolved onto a point, so `snapped - base` is the
    // position the user was actually shown. A multi-target drag can snap each
    // target to a DIFFERENT point, which one `translate.vec` cannot express;
    // that case deliberately stays preview-only (see the form hint).
    let committedDelta: THREE.Vector3 | null = null;
    for (const t of gizmoTargets) {
      if (gizmoMode === "translate") {
        const result = applyTranslateDelta(t, d);
        const snapped = snapCandidates ? nearestSnapPoint(result.position, snapCandidates, snapTolerance) : null;
        t.object.position.copy(snapped ?? result.position);
        if (snapped && gizmoTargets.length === 1) committedDelta = snapped.clone().sub(t.basePosition);
      } else if (gizmoMode === "rotate") {
        const r = applyRotateDelta(t, d);
        t.object.position.copy(r.position);
        t.object.quaternion.copy(r.quaternion);
      } else {
        const s = applyScaleDelta(t, d);
        t.object.position.copy(s.position);
        t.object.scale.copy(s.scale);
      }
    }
    viewer.requestRender();
    // Push the live-dragged values into the open form's fields — the answer
    // to "what happens when a drag overwrites a field the user had typed an
    // expression into" (see `EditsPanel.setVecField`'s doc comment): the
    // drag wins, silently, same as the user typing over it by hand. This is
    // what Apply commits, so it reflects the GRID-snapped delta, and for a
    // single target it reflects the ENTITY-point-snapped delta too (2.25:
    // a preview that shows one position and commits another is the user's
    // intent dropped). Multi-target entity snapping stays preview-only — the
    // single `translate.vec` has no per-target slots.
    if (gizmoMode === "translate") {
      const vec = committedDelta ?? d.positionDelta;
      editsPanel.setVecField("vec", [vec.x, vec.y, vec.z]);
    } else if (gizmoMode === "rotate") {
      const { axis, angleRad } = quaternionToAxisAngle(d.quaternionDelta);
      editsPanel.setVecField("axisPoint", [d.pivot.x, d.pivot.y, d.pivot.z]);
      editsPanel.setVecField("axisDir", [axis.x, axis.y, axis.z]);
      editsPanel.setNumField("angleDeg", (angleRad * 180) / Math.PI);
    } else {
      editsPanel.setVecField("center", [d.pivot.x, d.pivot.y, d.pivot.z]);
      editsPanel.setVecField("factors", [d.scaleDelta.x, d.scaleDelta.y, d.scaleDelta.z]);
    }
  },
  (dragging) => {
    if (activeRegionGizmo) {
      if (!dragging && activeRegionGizmo.liveRegion) {
        const regions = [...(meshingModel.get().refinementRegions ?? [])];
        regions[activeRegionGizmo.index] = activeRegionGizmo.liveRegion;
        activeRegionGizmo.baseRegion = activeRegionGizmo.liveRegion;
        activeRegionGizmo.liveRegion = undefined;
        meshingModel.update({ refinementRegions: regions });
        viewer.attachTransformGizmo(new THREE.Vector3(...modelToWorldVector(regionCenter(activeRegionGizmo.baseRegion), viewer.getUpAxis())), activeRegionGizmo.mode);
      }
      return;
    }
    if (dragging) {
      // Drag start: capture a FRESH pristine base from wherever targets
      // currently sit — usually their true pristine position, but starting
      // a SECOND drag after a first one (without clicking Apply in between)
      // deliberately captures from the already-previewed position, letting
      // successive drags compose/refine before committing.
      const objects = selectedVolumes().map(resolveVolumeObject).filter((o): o is THREE.Object3D => o !== null);
      gizmoTargets = objects.map((object) => ({
        object, basePosition: object.position.clone(), baseQuaternion: object.quaternion.clone(), baseScale: object.scale.clone(),
      }));
    }
    // Drag end: deliberately leave the preview showing — Apply is still the
    // only thing that pushes an op. `gizmoTargets` stays non-null so a
    // second drag (see above) or Apply's own read of the form fields both
    // still have something to work from.
  }
);

/** Undo / redo from the panel buttons, Ctrl+Z / Ctrl+Y and the host's `undo` / `redo` messages. */
function performUndo(): void {
  if (!editsModel.undo() && editsModel.size > 0) setStatus(SAVE_POINT_REFUSAL, true);
}
function performRedo(): void {
  editsModel.redo();
}

const editsPanel = new EditsPanel(document.getElementById("edits-panel")!, {
  onFormDockChange: () => scheduleViewSave(),
  // Tier 0 Phase 2 — mutations at or inside the save point are refused by the
  // model (the ops live in the file itself); surface the guidance here. The
  // empty-stack no-ops stay silent, exactly as before.
  onUndo: () => performUndo(),
  onRedo: () => performRedo(),
  onClear: () => {
    if (!editsModel.clear() && editsModel.size > 0) setStatus(SAVE_POINT_REFUSAL, true);
  },
  onRemoveOp: (index) => {
    // Delete-with-dependents: a second click on the same row confirms.
    const bucket = lastOpBuckets?.find((b) => b.op === index);
    const produced = bucket ? Object.values(bucket.roles).flat() : [];
    const partIds = partsModel.list().flatMap((p) => [...p.volumes, ...p.surfaces, ...p.lines, ...p.points]);
    const deps = findOpDependents(editsModel.list(), index, produced, partIds);
    if (!deps.none && pendingRemoveConfirm !== index) {
      pendingRemoveConfirm = index;
      setStatus(`Removing edit ${index + 1} may break: ${describeDependents(deps)}. Click ✕ again to confirm.`, true);
      return;
    }
    pendingRemoveConfirm = null;
    if (editsModel.remove(index)) configurationsModel.opRemoved(index);
    else if (index < editsModel.savePoint) setStatus(SAVE_POINT_REFUSAL, true);
  },
  onReportIssue: (index) => post({ type: "reportIssueRequest", opIndex: index }),
  onSetOpState: (index, state) => {
    if (!editsModel.setState(index, state) && index < editsModel.savePoint) setStatus(SAVE_POINT_REFUSAL, true);
  },
  onUseWorkingSize: (index) => {
    const op = editsModel.list()[index];
    const found = blendSearch?.found;
    editsPanel.workingSize = null;
    if (!isBlendOp(op) || found?.size === undefined || historyKey(index) !== blendSearch!.key) return void renderEditsUi();
    if (!editsModel.replaceAt(index, takeBlendSize(op, found))) setStatus(SAVE_POINT_REFUSAL, true);
  },
  onMoveOp: (from, to) => {
    const external = partsModel.list().flatMap((p) => (p.selector?.source.kind === "bucket" ? [p.selector.source.op] : []));
    const res = editsModel.move(from, to, external);
    if (res.ok) configurationsModel.opsMoved(res.mapping);
    else setStatus(res.reason, true);
  },
  onSetFolder: (from, to, name) => {
    if (!editsModel.setFolder(from, to, name) && from < editsModel.savePoint) setStatus(SAVE_POINT_REFUSAL, true);
  },
  // One splice + one onChange/editsChanged/re-tessellate round trip per
  // click — never a looped undo()/redo() sequence (op-history scrubbing).
  onJumpTo: (index) => {
    if (!editsModel.jumpTo(index) && index + 1 < editsModel.savePoint) setStatus(SAVE_POINT_REFUSAL, true);
  },
  // Transient highlight of a history-row bucket chip's faces (roadmap
  // "Selector synthesis" Phase 1) — goes through `renderSelection` directly,
  // never into the SelectionSet, so moving on restores the real selection by
  // re-running `renderHighlight()` (the selection-groups context menu's
  // hover-preview precedent). Bucket ids are all faces in Phase 1.
  onHighlightBucket: (ids) => {
    if (!ids || ids.length === 0) { renderHighlight(); return; }
    viewer.renderSelection(ids.map((entityId) => ({ entityType: "surface" as const, entityId })));
  },
  // Hover preview of a history row's produced faces: same repaint route as the chip, never the SelectionSet.
  // Leaving repaints the real selection (a pinned chip repaints its own ids from the panel).
  onHoverBucket: (ids) => {
    if (!ids || ids.length === 0) { renderHighlight(); return; }
    viewer.renderSelection(ids.map((entityId) => ({ entityType: "surface" as const, entityId })));
  },
  onApplyTransform: (draft) => {
    const id = draft.kind === "translate" ? "translate" : draft.kind === "rotate" ? "rotate" : draft.kind === "scale" ? "scale" : "mirror";
    const resolved = buildOpForPanel(id, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply this transform.", true); return; }
    cancelGizmoPreview(); // discard the live preview — the real op replay rebuilds everything
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onUsePickedPoints: () => {
    const ids = selection.list().filter((e) => e.entityType === "point").map((e) => e.entityId);
    if (ids.length === 0) { setStatus("Pick points first (Select ▾ → Point), then click Use picked points.", true); return []; }
    const positions = pointPositionsInModelSpace(ids);
    const out = ids.filter((id) => positions.has(id)).map((id) => ({ id, position: positions.get(id) as Vec3 }));
    if (out.length < ids.length) setStatus(`${ids.length - out.length} picked point(s) are not in the displayed model and were skipped.`, true);
    else setStatus(`Using ${out.length} picked point(s): ${out.map((p) => p.id).join(", ")}.`);
    return out;
  },
  onFaceCentre: () => {
    const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    const at = faces.length === 1 ? combinedSelectionCenter(faces, "surface") : null;
    return at && (worldToModelVector([at.x, at.y, at.z], viewer.getUpAxis()) as Vec3);
  },
  onCaptureBooleanA: () => {
    booleanA = selectedVolumes();
    if (booleanA.length === 0) setStatus("Select volumes for operand A before Set A.", true);
    // Capturing A changes the boolean form's preview inputs — refresh it.
    scheduleOpPreview();
    return booleanA.length;
  },
  onApplyBoolean: (kind) => {
    const resolved = buildOpForPanel(kind === "union" ? "booleanUnion" : kind === "subtract" ? "booleanSubtract" : "booleanIntersect", {});
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply this boolean.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    booleanA = [];
    selection.clear();
    renderHighlight();
    setStatus("");
  },
  onCaptureSweepPath: () => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length === 0) { setStatus("Select one edge, or a connected smooth run of edges (Line mode), to capture as the sweep path.", true); return sweepPath?.join(", ") ?? null; }
    sweepPath = edges;
    scheduleOpPreview();
    return edges.join(", ");
  },
  onClearSweepPath: () => { sweepPath = null; scheduleOpPreview(); },
  onCaptureTerminator: () => {
    const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    if (faces.length !== 1) { setStatus("Select exactly one face (Surf mode) to capture as the extrude terminator.", true); return extrudeTerminator; }
    extrudeTerminator = faces[0];
    scheduleOpPreview();
    return extrudeTerminator;
  },
  onClearTerminator: () => { extrudeTerminator = null; scheduleOpPreview(); },
  onCaptureRibTerminator: () => {
    const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    if (faces.length !== 1) { setStatus("Select exactly one face (Surf mode) to capture as the rib terminator.", true); return ribTerminator; }
    ribTerminator = faces[0];
    scheduleOpPreview();
    return ribTerminator;
  },
  onClearRibTerminator: () => { ribTerminator = null; scheduleOpPreview(); },
  onCaptureLoftSection: () => {
    const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (faces.length > 0) loftSections.push({ kind: "face", ids: [faces[0]] });
    else if (edges.length > 0) loftSections.push({ kind: "edges", ids: edges });
    else setStatus("Select a profile face, or the edges of one profile wire, before adding a loft section.", true);
    scheduleOpPreview();
    return loftSections.length;
  },
  onClearLoftSections: () => { loftSections = []; scheduleOpPreview(); },
  onCaptureLoftRail: () => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length === 0) { setStatus("Select one or more rail edges (Line mode) to capture as the loft rail.", true); return loftRail; }
    loftRail = edges;
    scheduleOpPreview();
    return loftRail;
  },
  onClearLoftRail: () => { loftRail = []; scheduleOpPreview(); },
  onApplyFillet: (kind, amount, exprs, amount2) => {
    const resolved = buildOpForPanel(kind, {
      amount, amount2,
      exprs: exprs?.amount || exprs?.amount2
        ? { ...(exprs.amount ? { amount: exprs.amount } : {}), ...(exprs.amount2 ? { amount2: exprs.amount2 } : {}) }
        : undefined,
    });
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onExportFrameBeams: () => post({ type: "exportFrameBeams" }),
  onApplyFeature: (draft) => {
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply this feature.", true); return; }
    cancelOpPreview();
    pushResolvedOp(draft.kind, resolved);
    // The applied op renumbers entity ids, so any captured path/sections now
    // name the wrong geometry — drop them, as `onApplyBoolean` drops A.
    sweepPath = null;
    loftSections = [];
    loftRail = [];
    extrudeTerminator = null;
    ribTerminator = null;
    editsPanel.resetFeatureCaptures();
  },
  onApplyExplode: (factor, exprs) => {
    cancelExplodePreview(); // discard the live preview — the real op replay rebuilds everything
    const op: EditOp = { op: "explode", factor };
    if (exprs) op.exprs = exprs;
    editsModel.push(op);
    setStatus("");
  },
  onExplodePreview: (factor) => {
    const model = viewer.getModel();
    if (!model) return;
    if (posePreviewBases) { clearAssemblyPreview(); assemblyPanel.reset(false); } // it starts from the assembled places
    if (!explodePreviewBases) explodePreviewBases = captureExplodeBase(model);
    applyExplodePreview(explodePreviewBases, factor);
    viewer.requestRender();
  },
  onExplodePreviewCancel: cancelExplodePreview,
  onApplyMate: () => {
    const resolved = buildOpForPanel("mate", {});
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot mate.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onApplyAlign: (draft) => {
    const resolved = buildOpForPanel("align", draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot align.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onApplyPattern: (draft) => {
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply this pattern.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onApplyModify: (draft) => {
    // Shell takes its opening faces from the Surf selection, splitFace its
    // face (Surf) plus splitting edges (Line); split/section take their
    // target volumes from the Vol selection. B-rep only.
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot apply this modify op.", true); return; }
    cancelOpPreview();
    pushResolvedOp(draft.kind, resolved);
  },
  onApplyPrimitive: (draft) => {
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot add this primitive.", true); return; }
    cancelOpPreview();
    const replaces = draft.kind === "pipeNetwork" ? draft.replaces : undefined;
    if (replaces === undefined) editsModel.push(resolved.op);
    else {
      const { label, folder, suppressed } = editsModel.list()[replaces] ?? {};
      if (!editsModel.replaceAt(replaces, { ...resolved.op, ...(label ? { label } : {}), ...(folder ? { folder } : {}), ...(suppressed ? { suppressed } : {}) })) return void setStatus(SAVE_POINT_REFUSAL, true);
    }
    setStatus("");
  },
  onApplyHole: (draft) => {
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot cut this hole.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onApplyProfile: (draft) => {
    // 2D profiles are self-contained placements — no selection/operand needed.
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot sketch this profile.", true); return; }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onApplyWireframe: (draft) => {
    const resolved = buildOpForPanel(draft.kind, draft);
    if (resolved.error || !resolved.op) { setStatus(resolved.error ?? "Cannot add this curve.", true); return; }
    // A new point at an existing point's coordinates: ask (inline, never modal)
    // whether to reuse it or keep a second independent point, and record the
    // answer on the op. The host re-checks in the fold either way.
    if (resolved.op.op === "addPoint") {
      const op = resolved.op;
      const hit = findCoincidentPoint(op.position, allPointPositionsInModelSpace(), viewer.getModelExtents()?.diagonal ?? 0);
      if (hit) {
        editsPanel.showCoincidentPrompt(hit, (choice) => {
          cancelOpPreview();
          editsModel.push({ ...op, coincident: choice });
          setStatus("");
        });
        return;
      }
    }
    // Same question for a curve whose raw (typed or picked-as-coordinate)
    // endpoint lands on an existing point; `point-N` slots are shared already.
    if (COINCIDENT_CURVE_KINDS.has(resolved.op.op)) {
      const op = resolved.op;
      const refs = (op as { pointRefs?: Record<string, unknown> }).pointRefs ?? {};
      const points = allPointPositionsInModelSpace();
      const diagonal = viewer.getModelExtents()?.diagonal ?? 0;
      let hit: ReturnType<typeof findCoincidentPoint> = null;
      for (const slot of curveEndpointSlots(op)) {
        const at = refs[slot] ? null : getVec3Slot(op, slot);
        hit = at ? findCoincidentPoint(at, points, diagonal) : null;
        if (hit) break;
      }
      if (hit) {
        editsPanel.showCoincidentPrompt(hit, (choice) => {
          cancelOpPreview();
          editsModel.push({ ...op, coincident: choice } as typeof op);
          setStatus("");
        });
        return;
      }
    }
    cancelOpPreview();
    editsModel.push(resolved.op);
    setStatus("");
  },
  onBuildSurfaceFromLines: () => {
    // Reads the live selection directly — Line mode must already be active with
    // the loop's edges picked. Host resolves ids fresh, so no capture step needed.
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length < 3) {
      setStatus("Select 3+ lines (Line mode) forming a closed loop.", true);
      return;
    }
    const guideEdge = edges.find((e) => guideEntityIds.has(e));
    if (guideEdge) { setStatus(`${guideEdge} is guide (construction) geometry — guides are excluded from surface resolution.`, true); return; }
    editsModel.push({ op: "addSurfaceFromLines", edges });
    setStatus("");
  },
  onBuildSurfaceFilling: () => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length < 3) { setStatus("Select 3+ edges (Line mode) forming a closed boundary loop.", true); return; }
    const guideEdge = edges.find((e) => guideEntityIds.has(e));
    if (guideEdge) { setStatus(`${guideEdge} is guide (construction) geometry — guides are excluded from surface resolution.`, true); return; }
    editsModel.push({ op: "addSurfaceFilling", edges });
    setStatus("");
  },
  onBuildVolumeFromSurfaces: () => {
    const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
    if (faces.length < 4) {
      setStatus("Select 4+ surfaces (Surf mode) forming a closed shell.", true);
      return;
    }
    const guideFace = faces.find((f) => guideEntityIds.has(f));
    if (guideFace) { setStatus(`${guideFace} is guide (construction) geometry — guides are excluded from volume resolution.`, true); return; }
    editsModel.push({ op: "addVolumeFromSurfaces", faces });
    setStatus("");
  },
  onBuildEdgeSlot: (width: number) => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length !== 1) { setStatus("Select exactly one edge (Line mode) for the slot.", true); return; }
    if (!(width > 0)) { setStatus("Slot width must be positive.", true); return; }
    editsModel.push({ op: "addEdgeSlot", edge: edges[0], width });
    setStatus("");
  },
  onBuildFilletProfile: (radius, chamfer, chamfer2) => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length !== 2) { setStatus("Select exactly two adjacent segments (Line mode) of one sketch.", true); return; }
    const guide = edges.find((e) => guideEntityIds.has(e));
    if (guide) { setStatus(`${guide} is guide (construction) geometry — guides are excluded from profile fillets.`, true); return; }
    if (chamfer === undefined && chamfer2 !== undefined) { setStatus("Distance 2 needs a Distance (chamfer) value.", true); return; }
    if (chamfer !== undefined && radius !== undefined) { setStatus("Give a Radius (round) or a Distance (chamfer), not both.", true); return; }
    if (chamfer === undefined && radius === undefined) { setStatus("Enter a Radius (round) or a Distance (chamfer).", true); return; }
    if ((chamfer !== undefined && !(chamfer > 0)) || (radius !== undefined && !(radius > 0)) || (chamfer2 !== undefined && !(chamfer2 > 0))) {
      setStatus("Enter positive values.", true); return;
    }
    const op: EditOp = chamfer !== undefined
      ? { op: "filletProfile", edges: [edges[0], edges[1]], chamfer, ...(chamfer2 !== undefined ? { chamfer2 } : {}) }
      : { op: "filletProfile", edges: [edges[0], edges[1]], radius: radius! };
    editsModel.push(op);
    setStatus("");
  },
  onFormChanged: updateGizmoForForm,
  opTint: (id) => tintForPanelOp(id, id === "wrap" ? lastWrapPreviewVariant : undefined),
  onPreviewDraftChanged: () => {
    refreshParamHandle();
    scheduleOpPreview();
  },
  onPreviewCancel: () => cancelOpPreview(),
  onSynthesizeQuery: (bucketOp, role) => {
    const form = editsPanel.openOpId();
    if (!form || !QUERYABLE_PANEL_FORMS.has(form)) return; // the row only exists on those forms; defensive
    if (sourceKind !== "brep") {
      setStatus("Pinning an operand as a query requires a B-rep source; mesh sources have no produced-face classification.", true);
      return;
    }
    const src = querySourceForForm(form);
    if ("error" in src) {
      setStatus(src.error, true);
      return;
    }
    const requestId = `${Date.now()}-${Math.random()}`;
    selectorSynthesizeRequest = { id: requestId, form, field: src.field, ids: src.ids };
    editsPanel.setQueryBusy(true);
    editsPanel.showQueryResult("Synthesizing…");
    post({ type: "selectorSynthesizeRequest", requestId, op: bucketOp, role, entityIds: src.ids });
  },
});

// ── Meshing (GMSH FE-mesh generation) ────────────────────────────────────
// The webview owns the options bag + panel; the host runs GMSH and posts back
// a result/error. Mesh-source documents (pristineMesh !== null) must supply
// an `stl` snapshot of the currently displayed model since the host has no
// other way to get triangulated geometry for them — B-rep documents don't
// need one, the host re-exports STEP itself from the live OCCT shape.
const meshingModel = new MeshingModel(() => {
  post({ type: "meshingChanged", options: meshingModel.get() });
  // Options changed but nothing has been (re)generated yet — clear the stale
  // stats/error readout rather than showing a result for the old options.
  meshingPanel.render(meshingModel.get());
  syncPartsAxesVisibility();
  syncRefinementRegionOverlay();
});
let partsShowAxes = false;
/** Re-renders the Parts rows only when the 1D state changes, so slider drags never rebuild them. */
function syncPartsAxesVisibility(): void {
  const oneDimensional = meshingModel.get().dimension === 1;
  if (oneDimensional === partsShowAxes) return;
  partsShowAxes = oneDimensional;
  partsPanel.setOneDimensional(oneDimensional);
  partsPanel.render(partsModel.list());
}
let activeMeshingRequestId: string | null = null;
let remeshRequestId: string | null = null;
let sizeMapRequestId: string | null = null;
let recommendedSizeRequestId: string | null = null;

/** Snapshot of the displayed model as base64 STL, for mesh-source documents only. */
async function currentStlIfMeshSource(): Promise<string | undefined> {
  if (!pristineMesh) return undefined;
  const model = viewer.getModel();
  if (!model) return undefined;
  return (await exportModel(model, "stl")).data;
}

let qualityGateRequestId: string | null = null;
/** Crinkle-cut tet data from the last meshingResult (roadmap "Looking inside
 * a volume mesh"), tied to the FE overlay object it arrived with so a model
 * reload (which clears the overlay in the viewer) can't resurrect it. */
let tetData: { positions: Float32Array; indices: Uint32Array; qualities: Float32Array | undefined; overlay: object } | null = null;
let crinkleEnabled = false;

/** Rebuilds (or clears) the crinkle overlay for the current clip plane.
 * No-op apart from clearing when disabled, when no tet data is loaded, when
 * the FE overlay was replaced since, or when no clip plane is active. */
function refreshCrinkle(): void {
  if (!crinkleEnabled || !tetData || !meshingEnabled || viewer.getMeshOverlay() !== tetData.overlay) {
    viewer.setCrinkleOverlay(null);
    return;
  }
  const plane = viewer.modelSpaceClipPlane();
  if (!plane) {
    viewer.setCrinkleOverlay(null);
    return;
  }
  const { soup, values } = crossedTetFaces(tetData.positions, tetData.indices, tetData.qualities, plane.point, plane.normal);
  viewer.setCrinkleOverlay(soup.length > 0 ? buildColorFieldOverlay(soup, values, 0, 1) : null);
}

let hexCheck: { requestId: string; index: number } | null = null;
let wallFitRequestId: string | null = null;
let wallFitOverlayShown = false;
function clearWallFitOverlay(): void {
  wallFitRequestId = null;
  if (wallFitOverlayShown) viewer.setColorFieldOverlay(null);
  wallFitOverlayShown = false;
}
const meshingPanel = new MeshingPanel(document.getElementById("meshing-panel")!, {
  onOptionsChange: (patch) => meshingModel.update(patch),
  // Same store the Parts panel edits — one Part.meshSize, two mirrored inputs.
  onPartMeshSize: (index, size) => partsModel.setMeshSize(index, size),
  onPartMeshGrading: (index, grading) => partsModel.setMeshGrading(index, grading),
  onPartMeshStructured: (index, structured) => partsModel.setMeshStructured(index, structured),
  onPartMeshSwept: (index, swept) => partsModel.setMeshSwept(index, swept),
  onHexCheck: (index) => {
    hexCheck = { requestId: `${Date.now()}-${Math.random()}`, index };
    meshingPanel.renderHexCheckMessage(index, "Checking…", "busy");
    post({ type: "hexReadinessRequest", requestId: hexCheck.requestId });
  },
  onPartMeshBoundaryLayer: (index, layer) => partsModel.setMeshBoundaryLayer(index, layer),
  onClearLayersFit: () => clearWallFitOverlay(),
  onCheckLayersFit: async (totalHeight) => {
    wallFitRequestId = `${Date.now()}-${Math.random()}`;
    post({ type: "wallFitRequest", requestId: wallFitRequestId, totalHeight, stl: await currentStlIfMeshSource() });
  },
  onDeviation: async (tolerance) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    meshDeviationRequestId = requestId;
    meshingPanel.setDeviationBusy(true);
    meshingPanel.renderDeviationMessage("Meshing and measuring deviation…");
    post({ type: "meshDeviationRequest", requestId, tolerance, options: meshingModel.get(), stl: await currentStlIfMeshSource() });
  },
  onQualityGate: (require) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    qualityGateRequestId = requestId;
    post({ type: "qualityGateRequest", requestId, require });
  },
  onGenerate: async () => {
    meshingPanel.resetGate();
    const stl = await currentStlIfMeshSource();
    const requestId = `${Date.now()}-${Math.random()}`;
    activeMeshingRequestId = requestId;
    meshingPanel.setBusy(true, requestId, "Generating…");
    post({ type: "meshingGenerate", requestId, options: meshingModel.get(), stl });
  },
  onExport: async (format, unit, manifest) => {
    const stl = await currentStlIfMeshSource();
    const requestId = `${Date.now()}-${Math.random()}`;
    activeMeshingRequestId = requestId;
    meshingPanel.setBusy(true, requestId, "Exporting mesh…");
    post({ type: "meshingExport", requestId, target: format, options: meshingModel.get(), stl, unit, ...(manifest ? { manifest: true } : {}) });
  },
  onCancel: (requestId) => post({ type: "meshingCancel", requestId }),
  onMeshOps: (ops) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    meshioOpsRequestId = requestId;
    post({ type: "meshioOpsRequest", requestId, ops });
  },
  onRemesh: async (source, options) => {
    const requestId = crypto.randomUUID();
    remeshRequestId = requestId;
    activeMeshingRequestId = requestId;
    meshingPanel.setBusy(true, requestId, "Remeshing…");
    try {
      post({ type: "remeshRequest", requestId, source, options, meshOptions: meshingModel.get(),
        ...(source === "generated" ? { stl: await currentStlIfMeshSource() } : {}) });
    } catch (error) {
      remeshRequestId = null;
      activeMeshingRequestId = null;
      meshingPanel.setBusy(false);
      meshingPanel.finishRemesh((error as Error).message, true);
    }
  },
  // Refinement sweep (roadmap Tier 1 "Parity gaps"): stale-guarded like every
  // other round trip; a mesh source sends its displayed geometry, as Generate does.
  onSweep: async (sizes, writeOutputs) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    meshSweepRequestId = requestId;
    // Arm the sweep section's own Cancel (roadmap "Cancel a mesh refinement
    // sweep mid-run") with the very id the host will register this meshing job
    // under, so its click posts the same `meshingCancel` the toolbar's Cancel
    // does. Set before the await below — the run is in flight from the user's
    // point of view while the mesh bytes are still being collected.
    meshingPanel.setSweepRequestId(requestId);
    const stl = await currentStlIfMeshSource();
    post({ type: "meshSweepRequest", requestId, sizes, options: meshingModel.get(), ...(stl ? { stl } : {}), ...(writeOutputs ? { writeOutputs: true } : {}) });
  },
  onSweepCopy: async (tsv) => {
    const copied = await copyTextToClipboard(tsv);
    setStatus(copied ? "Sweep table copied." : "Copy failed: the clipboard write was denied.", !copied);
  },
  // Saved presets need no requestId round trip: applying/saving/deleting is
  // host-owned end to end (the host re-posts `meshingOptions` after an apply
  // and `meshingPresets` after a save/delete), so success/failure surface
  // through the generic `status`/`error` messages — the
  // `promoteToBrepButtonClicked` precedent, not the `meshioOpsRequest` one.
  onPresetApply: (name) => post({ type: "meshPresetApply", name }),
  onPresetSaveCurrent: () => post({ type: "meshPresetSaveCurrent" }),
  onPickSizeMap: () => {
    const requestId = `${Date.now()}-${Math.random()}`;
    sizeMapRequestId = requestId;
    meshingPanel.setSizeMapBusy(true);
    const options = meshingModel.get();
    post({ type: "sizeMapFileRequest", requestId, sizeMin: options.sizeMin, sizeMax: options.sizeMax });
  },
  onPresetDelete: (name) => post({ type: "meshPresetDelete", name }),
  onPickRecommendedSize: () => {
    const requestId = `${Date.now()}-${Math.random()}`;
    recommendedSizeRequestId = requestId;
    meshingPanel.setRecommendedSize(null);
    post({ type: "recommendedSizeRequest", requestId });
  },
  onCrinkleToggle: (checked) => {
    crinkleEnabled = checked;
    refreshCrinkle();
  },
  onClear: () => {
    tetData = null;
    crinkleEnabled = false;
    viewer.setCrinkleOverlay(null);
    viewer.setMeshOverlay(null);
    if (deviationOverlayShown) viewer.setColorFieldOverlay(null); // it describes the cleared mesh
    deviationOverlayShown = false;
    meshDeviationRequestId = null;
    viewer.setWorstElementsOverlay(null);
    renderDockMeshStats(null); // the overlay these stats described is gone
    // Same toggle-truthfulness invariant as `meshingResult`/`meshingError`
    // below: Clear disposes the overlay, so the toggle must stop claiming "on".
    meshingEnabled = false;
    meshingToggle?.classList.remove("active");
    worstElementsShown = false;
    worstToggle?.classList.remove("active");
    if (worstToggle) worstToggle.hidden = true;
    if (constraintLinksSource === "generated") setConstraintLinks(null, "generated", ""); // links of an opened .mdpa belong to the file, not the generated mesh
    meshingPanel.render(meshingModel.get());
  },
  onFitRegionAroundPart: (partIndex, kind, marginMm) => {
    const part = partsModel.list()[partIndex];
    const model = viewer.getModel();
    if (!part || !model) {
      setStatus("No Part or model loaded to fit a refinement region around.", true);
      return;
    }
    const entities: SelectedEntity[] = [
      ...part.volumes.map((entityId) => ({ entityType: "volume" as const, entityId })),
      ...part.surfaces.map((entityId) => ({ entityType: "surface" as const, entityId })),
      ...part.lines.map((entityId) => ({ entityType: "line" as const, entityId })),
      ...part.points.map((entityId) => ({ entityType: "point" as const, entityId })),
    ];
    const box = modelSpaceBounds(model, entities);
    if (!box) {
      setStatus(`Part "${part.name}" has no entities in the model to fit a region around.`, true);
      return;
    }
    const cur = meshingModel.get();
    if ((cur.refinementRegions ?? []).length >= MAX_REFINEMENT_REGIONS) {
      setStatus(`Refinement region cap reached (${MAX_REFINEMENT_REGIONS} regions) — remove one before adding another.`, true);
      return;
    }
    const diag = box.getSize(new THREE.Vector3()).length();
    const modelDiag = viewer.getModelSpaceBounds()
      ? Math.hypot(
          viewer.getModelSpaceBounds()!.max[0] - viewer.getModelSpaceBounds()!.min[0],
          viewer.getModelSpaceBounds()!.max[1] - viewer.getModelSpaceBounds()!.min[1],
          viewer.getModelSpaceBounds()!.max[2] - viewer.getModelSpaceBounds()!.min[2]
        )
      : diag;
    const sizeIn = defaultRegionSizeIn(cur.sizeMax, modelDiag);
    const region = fitRegionAroundBounds(
      { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
      { kind, sizeIn, marginMm, name: part.name }
    );
    const next = [...(cur.refinementRegions ?? []), region];
    meshingModel.update({ refinementRegions: next });
    setStatus(`Added ${kind} refinement region around Part "${part.name}" (size ${Number(sizeIn.toPrecision(3))} mm).`);
  },
  onWakeRegionBehindPart: (partIndex, flow, bodyLengths, marginMm, thickness) => {
    const part = partsModel.list()[partIndex];
    const model = viewer.getModel();
    if (!part || !model) {
      setStatus("No Part or model loaded to build a wake region behind.", true);
      return;
    }
    const entities: SelectedEntity[] = [
      ...part.volumes.map((entityId) => ({ entityType: "volume" as const, entityId })),
      ...part.surfaces.map((entityId) => ({ entityType: "surface" as const, entityId })),
      ...part.lines.map((entityId) => ({ entityType: "line" as const, entityId })),
      ...part.points.map((entityId) => ({ entityType: "point" as const, entityId })),
    ];
    const box = modelSpaceBounds(model, entities);
    if (!box) {
      setStatus(`Part "${part.name}" has no entities in the model to build a wake behind.`, true);
      return;
    }
    const cur = meshingModel.get();
    if ((cur.refinementRegions ?? []).length >= MAX_REFINEMENT_REGIONS) {
      setStatus(`Refinement region cap reached (${MAX_REFINEMENT_REGIONS} regions) — remove one before adding another.`, true);
      return;
    }
    const space = viewer.getModelSpaceBounds();
    const partDiag = box.getSize(new THREE.Vector3()).length();
    const modelDiag = space
      ? Math.hypot(space.max[0] - space.min[0], space.max[1] - space.min[1], space.max[2] - space.min[2])
      : partDiag;
    const sizeIn = defaultRegionSizeIn(cur.sizeMax, modelDiag);
    const built = buildWakeRegion(
      { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
      { flow, bodyLengths, sizeIn, marginMm, thickness, partName: part.name }
    );
    if (!built.ok) {
      setStatus(built.error, true);
      return;
    }
    const next = [...(cur.refinementRegions ?? []), built.region];
    meshingModel.update({ refinementRegions: next });
    const flowLabel = `${Number(built.direction[0].toPrecision(3))} ${Number(built.direction[1].toPrecision(3))} ${Number(built.direction[2].toPrecision(3))}`;
    setStatus(
      `Added ${built.shape} wake behind Part "${part.name}" (flow ${flowLabel}, length ${built.lengthMm} mm, size ${Number(sizeIn.toPrecision(3))} mm)${built.thicknessIgnored ? " — no transition on a cylinder wake" : ""}.`
    );
  },
  onExtractFlowVolume: (mode, upstream, downstream, lateral) => {
    post({ type: "flowVolumeExtract", mode, upstream, downstream, lateral });
  },
  onEditRegionGizmo: (index, mode) => {
    if (index === null || mode === null) {
      activeRegionGizmo = null;
      viewer.detachTransformGizmo();
      syncRefinementRegionOverlay();
      return;
    }
    const regions = meshingModel.get().refinementRegions ?? [];
    const target = regions[index];
    if (!target) return;
    activeRegionGizmo = { index, mode, baseRegion: target };
    viewer.attachTransformGizmo(new THREE.Vector3(...modelToWorldVector(regionCenter(target), viewer.getUpAxis())), mode);
    syncRefinementRegionOverlay();
  },
});

// ── Mass properties ──────────────────────────────────────────────────────
// B-rep sources round-trip through the host (OCCT `BRepGProp`); mesh sources
// compute entirely client-side (pure Three.js triangle math, no WASM
// dependency) — see `computeAndRenderMeshMassProperties` below.
let sourceKind: "brep" | "mesh" | null = null;
let massPropertiesRequestId: string | null = null;

// ── Parts-section "Copy BOM" button (roadmap Tier 1 "BOM Copy button") ────
// One TSV row per Part over a single host parse/replay (`computeBom`, the same
// function `generate_bom` drives headlessly) — requested with a stale-guarded
// `bomRequestId` like every other request/response round trip here, rendered
// locally via `bomTsv` (zero-import pure, so the webview bundle stays
// WASM-free), and copied with the async clipboard API.
let bomRequestId: string | null = null;
// Parts-section "Copy hole table" (roadmap Tier 1 "Parity gaps") — same shape
// as the BOM copy, over `computeHoleTable` / `holeTableTsv`.
let holeTableRequestId: string | null = null;
// FE Mesh panel refinement sweep (roadmap Tier 1 "Parity gaps").
let meshSweepRequestId: string | null = null;

// ── Standard parts (step.parts search/insert) ────────────────────────────
// Search requestId is stale-guarded like every other request/response round
// trip here; insert requestId maps to the part id so the settling response
// can re-enable the right row's Insert button (searches/inserts are
// otherwise independent — a fresh search never cancels an in-flight insert).
let standardPartsSearchRequestId: string | null = null;
const standardPartsInsertRequests = new Map<string, string>(); // requestId -> part id

// ── Colour by scalar field (meshio++ sources only) ──────────────────────────
// Region NAMES arrive unconditionally in `meshioMetadata`; the field's actual
// VALUES are fetched on demand (`colorFieldRequest`/`colorFieldResult`) only
// once the user picks one, so an unused field's data never crosses postMessage.
let availableColorFields: { pointDataNames: string[]; cellDataNames: string[] } | null = null;
let colorFieldRequestId: string | null = null;

/** Populates (and shows/hides) the "Colour by field" selector from the
 * source file's declared point/cell data array names — called once per
 * `loadMeshBytes` (never for a native mesh open, which has no meshio
 * metadata at all, so the group stays hidden). */
type ColorFieldArrayInfo = {
  name: string;
  location: "point" | "cell";
  numComponents: number;
  min: number;
  max: number;
  numNan: number;
  consistent: boolean;
};

/**
 * Populates the colour-by-field picker.
 *
 * **A field that cannot be coloured is disabled here, with the reason in its
 * label and tooltip** — rather than being offered and failing after the click.
 * Previously every declared array became an enabled option, and a
 * multi-component one only failed once the host had read the whole file and run
 * a full `readMesh` + `extractSurface`; the user saw the dropdown snap back to
 * "None" after a delay. `arrays` (meshio++ `dataInfo`) carries `numComponents`
 * up front. It is optional: without it the picker behaves exactly as before,
 * so an older host payload still works.
 */
function applyAvailableColorFields(
  fields: { pointDataNames: string[]; cellDataNames: string[]; arrays?: ColorFieldArrayInfo[] } | undefined
): void {
  availableColorFields = fields && fields.pointDataNames.length + fields.cellDataNames.length > 0 ? fields : null;
  // Scalar point arrays can also drive MMG field adaptation (Remesh (MMG)).
  meshingPanel.setAdaptFields(
    (fields?.pointDataNames ?? []).filter((n) => (fields?.arrays?.find((a) => a.name === n && a.location === "point")?.numComponents ?? 1) === 1)
  );
  const group = document.getElementById("vc-colorfield-group");
  const sel = document.getElementById("vc-colorfield-select") as HTMLSelectElement | null;
  if (!group || !sel) return;
  group.hidden = availableColorFields === null;
  sel.innerHTML = '<option value="">None</option>';
  if (!availableColorFields) return;

  const infoFor = (name: string, location: "point" | "cell"): ColorFieldArrayInfo | undefined =>
    fields?.arrays?.find((a) => a.name === name && a.location === location);

  const addOption = (name: string, location: "point" | "cell"): void => {
    const opt = document.createElement("option");
    opt.value = `${location}:${name}`;
    const info = infoFor(name, location);
    if (info && info.numComponents !== 1) {
      opt.disabled = true;
      opt.textContent = `${name} (${location}) — ${info.numComponents} components`;
      opt.title = `Not colourable: a colour ramp maps one scalar per entity, and this array has ${info.numComponents} components each.`;
    } else {
      opt.textContent = `${name} (${location})`;
      // Range up front, before any values are fetched.
      if (info) opt.title = `Range ${formatMeasure(info.min)} … ${formatMeasure(info.max)}${info.numNan > 0 ? ` · ${info.numNan} NaN` : ""}`;
    }
    sel.appendChild(opt);
  };

  for (const name of availableColorFields.pointDataNames) addOption(name, "point");
  for (const name of availableColorFields.cellDataNames) addOption(name, "cell");
}

/** Resets the selector to "None", hides the legend, and clears any active
 * overlay — called whenever the underlying geometry can no longer be
 * trusted to match the field values' triangle correlation (a fresh model
 * load, or any edit applied — see `readMeshioFieldValues`'s doc comment:
 * values are correlated against the PRISTINE import, which a topology-
 * changing mesh edit invalidates the same way it does `importedRegionInfo`). */
function resetColorFieldSelection(): void {
  colorFieldRequestId = null;
  const sel = document.getElementById("vc-colorfield-select") as HTMLSelectElement | null;
  if (sel) sel.value = "";
  const legend = document.getElementById("vc-colorfield-legend");
  if (legend) legend.hidden = true;
  viewer.setColorFieldOverlay(null);
}

/** The embedder's `setColorField`: picks in the same selector a person uses, so
 * the fetch, the legend and the reset rules are the picker's own. */
function selectColorField(field: string, kind?: "point" | "cell"): { ok: boolean; field?: string; kind?: "point" | "cell"; available: Array<{ field: string; kind: "point" | "cell" }>; reason?: string } {
  const sel = document.getElementById("vc-colorfield-select") as HTMLSelectElement | null;
  const options = Array.from(sel?.options ?? []).filter((o) => o.value !== "" && !o.disabled);
  const read = (value: string) => {
    const at: "point" | "cell" = value.startsWith("point:") ? "point" : "cell";
    return { field: value.slice(at.length + 1), kind: at };
  };
  const available = options.map((o) => read(o.value));
  if (!sel || (field !== "" && available.length === 0)) return { ok: false, available, reason: "this model has no field to colour by" };
  const match = field === "" ? undefined : options.find((o) => {
    const at = read(o.value);
    return at.field === field && (kind === undefined || at.kind === kind);
  });
  if (field !== "" && !match) return { ok: false, available, reason: "no scalar field of that name" };
  sel.value = match?.value ?? "";
  sel.dispatchEvent(new Event("change"));
  return { ok: true, available, ...(match ? read(match.value) : {}) };
}

function setupColorFieldControls(): void {
  const sel = document.getElementById("vc-colorfield-select") as HTMLSelectElement | null;
  sel?.addEventListener("change", () => {
    const value = sel.value;
    if (!value) {
      resetColorFieldSelection();
      return;
    }
    // Fixed-length prefix, not "split on first colon" — a field name from
    // the source file could itself contain a colon (meshio's own convention
    // for e.g. "surface:parent_cell"-style provenance keys).
    const kind: "point" | "cell" = value.startsWith("point:") ? "point" : "cell";
    const field = value.slice(kind.length + 1);
    const requestId = `${Date.now()}-${Math.random()}`;
    colorFieldRequestId = requestId;
    post({ type: "colorFieldRequest", requestId, field, kind });
  });
}

// ── Display unit (session-only presentation layer, never persisted) ────────
// Everything computed host/client-side is already in one internal unit
// (millimetres — OCCT's STEP reader auto-converts every shape to its cascade
// unit at read time, verified against the live WASM; see
// `src/stepUnits.ts`'s doc comment). This only rescales what Mass Properties/
// Measurement *display*; nothing stored is ever rescaled.
let currentDisplayUnit: DisplayUnit = "mm";
let lastRawMassProperties:
  | (LengthBasedProperties & { momentsOfInertia: MassPropertiesDisplay["momentsOfInertia"]; watertight?: boolean | null })
  | null = null;

/** Sets the display unit, syncs the `<select>`, and live-rescales the
 * currently-shown Mass Properties result (if any) — measurements already on
 * screen are not retroactively rescaled, matching every other Stage-2
 * appearance control's "affects what's rendered from now on" precedent. */
function setDisplayUnit(unit: DisplayUnit): void {
  currentDisplayUnit = unit;
  refreshBrowser();
  const sel = document.getElementById("vc-unit") as HTMLSelectElement | null;
  if (sel) sel.value = unit;
  if (lastRawMassProperties)
    massPropertiesPanel.render(
      convertLengthBasedProperties(lastRawMassProperties, unit) as MassPropertiesDisplay,
      unit
    );
  renderClashResults();
  renderDockCursor(); // the readout follows the Units dropdown like Mass Properties does
}

// ── Dock status row ──────────────────────────────────────────────────────
// Facts about the loaded document, shown in `#vc-status` inside the dock (so the
// webview tests, which hide the whole dock for exact-pixel comparisons, exclude
// this live text automatically). The wording lives in `dockStats.ts`, pure and
// unit-tested; this is only the DOM half. Every setter tolerates missing
// elements — a stripped-down harness must not be able to throw from here.

function setDockText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

/** Entity counts for a B-rep document; `null` for a mesh source, which has no
 * `geometry` message to count and whose face count would be facet-split anyway. */
let lastDockEntityCounts: EntityCounts | null = null;
function renderDockEntityCounts(counts: EntityCounts | null): void {
  lastDockEntityCounts = counts;
  setDockText("vc-count-entities", counts ? formatEntityCounts(counts) : "");
}

/** FE-mesh stats; `null` hides the span. Called with `null` from every place that
 * replaces the model (the overlay is disposed with it) and from the panel's Clear. */
let lastDockMeshStats: MeshStats | null = null;
function renderDockMeshStats(stats: MeshStats | null): void {
  lastDockMeshStats = stats;
  const el = document.getElementById("vc-count-mesh");
  if (!el) return;
  el.textContent = stats ? formatMeshStats(stats) : "";
  el.title = stats ? formatMeshStatsLong(stats) : "";
  el.hidden = stats === null;
  // The same fact, shortened, in the FE Mesh section header so it reads while the
  // section is collapsed.
  const headerStat = document.getElementById("meshing-header-stat");
  const headerText = document.getElementById("meshing-header-stat-text");
  if (headerStat && headerText) {
    headerText.textContent = stats ? formatMeshHeaderStat(stats) : "";
    headerStat.hidden = stats === null;
  }
}

/** The last point reported under the pointer, in the model's frame, in mm. Kept raw
 * (not pre-formatted) so a Units change can re-render it without waiting for the
 * pointer to move. */
let lastCursorMm: [number, number, number] | null = null;

function renderDockCursor(): void {
  setDockText("vc-cursor", formatCursor(lastCursorMm, currentDisplayUnit));
}

/** Caches the raw (mm) result and renders it converted to `currentDisplayUnit`. */
function renderMassProperties(
  raw: LengthBasedProperties & { momentsOfInertia: MassPropertiesDisplay["momentsOfInertia"]; watertight?: boolean | null }
): void {
  lastRawMassProperties = raw;
  massPropertiesPanel.render(
    convertLengthBasedProperties(raw, currentDisplayUnit) as MassPropertiesDisplay,
    currentDisplayUnit
  );
  syncCentreOfMassMarker();
}

/** Shows the marker at the cached raw (mm, model-frame) centre when the box is ticked, else removes it.
 * A stale result (cache cleared by a model replace) never leaves a marker: `setModel()` clears it too. */
function syncCentreOfMassMarker(): void {
  const c = lastRawMassProperties?.centerOfMass;
  if (massPropertiesPanel.isMarkerOn() && c) viewer.showCentreOfMassMarker(new THREE.Vector3(c[0], c[1], c[2]));
  else viewer.clearCentreOfMassMarker();
}

const massPropertiesPanel = new MassPropertiesPanel(document.getElementById("mass-panel")!, {
  onToggleMarker: () => syncCentreOfMassMarker(),
  onRefresh: () => {
    const list = selection.list();
    if (list.length > 1) {
      massPropertiesPanel.renderMessage("Select exactly one entity, or none for the whole model.", true);
      return;
    }
    const target = list[0] ?? null;
    if (sourceKind === "mesh") {
      computeAndRenderMeshMassProperties(target);
      return;
    }
    const requestId = `${Date.now()}-${Math.random()}`;
    massPropertiesRequestId = requestId;
    massPropertiesPanel.renderMessage("Computing…");
    post({ type: "massPropertiesRequest", requestId, entityId: target ? target.entityId : null });
  },
});

// ── Assembly steps: what stands in a part's way, and exploded views ───────
let assemblyRequestId: string | null = null;
const assemblyPanel = new AssemblyPanel(document.getElementById("assembly-panel")!, {
  onRemoval: (part, allowance) => {
    assemblyRequestId = `${Date.now()}-${Math.random()}`;
    post({ type: "removalRequest", requestId: assemblyRequestId, part, ...(allowance === undefined ? {} : { allowance }) });
  },
  onPlan: (allowance, base) => {
    assemblyRequestId = `${Date.now()}-${Math.random()}`;
    post({ type: "disassemblyRequest", requestId: assemblyRequestId, ...(allowance === undefined ? {} : { allowance }), ...(base ? { base } : {}) });
  },
  onChange: (views) => {
    // A step holds a Part by its id, so that it follows a rename.
    partsModel.ensureIds();
    const ids = new Map(partsModel.list().map((p) => [p.name, p.id]));
    for (const t of views.flatMap((v) => v.steps.flatMap((s) => s.move))) if (t.part && !t.partId) t.partId = ids.get(t.part);
    post({ type: "explodedViewsChanged", views });
  },
  onPreview: previewExploded,
  picked: () => {
    const entity = selection.list()[0], model = viewer.getModel();
    if (!entity || !model) return undefined;
    let solid = entity.entityType === "volume" ? entity.entityId : undefined;
    if (!solid) model.traverse((o) => { if (o.userData.entityId === entity.entityId) solid = (o.userData.groupId ?? o.userData.solidId) as string | undefined; });
    return partsModel.list().find((p) => solid !== undefined && p.volumes.includes(solid))?.name ?? solid;
  },
  reach: () => {
    const model = viewer.getModel();
    return model ? new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).length() / 4 : 10;
  },
});

// ── Design rules and tolerance analysis ("Will it still fit?") ────────────
let toleranceRequestId: string | null = null;
const rulesPanel = new RulesPanel(document.getElementById("rules-panel")!, {
  onChange: (rules) => {
    // A rule holds a Part by its id, so that it follows a rename.
    partsModel.ensureIds();
    const ids = new Map(partsModel.list().map((p) => [p.name, p.id]));
    for (const t of rules.flatMap((r) => [r.a, r.b])) if (t?.part && !t.partId) t.partId = ids.get(t.part);
    post({ type: "designRulesChanged", rules });
  },
  onCheck: () => {
    rulesPanel.outdated(true);
    post({ type: "designRulesCheck" });
  },
  onAnalyse: (rule, limited) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    toleranceRequestId = requestId;
    post({ type: "toleranceRequest", requestId, rule, limited });
  },
  selection: () => selection.list().map((e) => e.entityId),
  onShow: (ids) => {
    const kinds: Record<string, EntityType> = { solid: "volume", face: "surface", edge: "line", point: "point" };
    if (ids.length) viewer.renderSelection(ids.map((entityId) => ({ entityType: kinds[entityId.split("-")[0]!]!, entityId })));
    else renderHighlight();
  },
});

// ── Clash panel (roadmap Tier 1 "Clash panel") ────────────────────────────
// B-rep sources only (no exact boolean geometry exists for a mesh) — the
// section hides itself otherwise, like `meshHealthPanel`. Raw mm results are
// cached so a display-unit change re-renders without a new host round trip
// (the `lastRawMassProperties` precedent); everything clears on rebuild
// (re-tessellation may renumber the ids the results name).
let clashCheckRequestId: string | null = null;
let clashCheckAllRequestId: string | null = null;
let interfacesRequestId: string | null = null;
/** Operand names of the in-flight pairwise check — the result carries only
 * geometry, so these are remembered to label the rendered row. */
let clashLastPair: { partA: string; partB: string } | null = null;
/** A result row with its raw mm values: volume (mm³) and, when a clearance
 * threshold was asked for, the near-miss gap (mm) — both rescaled to the
 * display unit at render time, never stored converted. */
type ClashRowRaw = Omit<ClashPairDisplay, "overlapVolume" | "clearance"> & {
  overlapVolumeMm3: number | null;
  clearanceMm?: number;
};
let lastClashResults:
  | { kind: "pair"; pair: ClashRowRaw }
  | {
      kind: "all";
      pairs: ClashRowRaw[];
      totalPairs: number;
      checkedPairs: number;
    }
  | null = null;

function renderClashResults(): void {
  if (!lastClashResults) return;
  const convert = (mm3: number | null) => (mm3 == null ? null : convertVolume(mm3, currentDisplayUnit));
  const toDisplay = ({ overlapVolumeMm3, clearanceMm, ...rest }: ClashRowRaw): ClashPairDisplay => ({
    ...rest,
    overlapVolume: convert(overlapVolumeMm3),
    ...(clearanceMm !== undefined ? { clearance: convertLength(clearanceMm, currentDisplayUnit) } : {}),
  });
  if (lastClashResults.kind === "pair") {
    clashPanel.renderPair(toDisplay(lastClashResults.pair), currentDisplayUnit);
  } else {
    clashPanel.renderAll(
      lastClashResults.pairs.map(toDisplay),
      currentDisplayUnit,
      { totalPairs: lastClashResults.totalPairs, checkedPairs: lastClashResults.checkedPairs }
    );
  }
}

function clearClashResults(): void {
  lastClashResults = null;
  clashCheckRequestId = null;
  clashCheckAllRequestId = null;
  interfacesRequestId = null;
  clashLastPair = null;
  clashPanel.setBusy(false);
  clashPanel.clear();
}

const clashPanel = new ClashPanel(document.getElementById("clash-panel")!, {
  onCheck: (partA, partB, minClearance) => {
    if (sourceKind !== "brep") {
      clashPanel.renderMessage("Clash detection needs a B-rep source.", true);
      return;
    }
    if (partA === partB) {
      clashPanel.renderMessage("Pick two different Parts.", true);
      return;
    }
    const requestId = `${Date.now()}-${Math.random()}`;
    clashCheckRequestId = requestId;
    clashLastPair = { partA, partB };
    lastClashResults = null;
    clashPanel.setBusy(true);
    clashPanel.renderMessage("Checking…");
    post({ type: "clashCheckRequest", requestId, partA, partB, ...(minClearance !== undefined ? { minClearance } : {}) });
  },
  onCheckAll: (minClearance) => {
    if (sourceKind !== "brep") {
      clashPanel.renderMessage("Clash detection needs a B-rep source.", true);
      return;
    }
    const requestId = `${Date.now()}-${Math.random()}`;
    clashCheckAllRequestId = requestId;
    lastClashResults = null;
    clashPanel.setBusy(true);
    clashPanel.renderMessage("Checking all Parts…");
    post({ type: "clashCheckAllRequest", requestId, ...(minClearance !== undefined ? { minClearance } : {}) });
  },
  onFindInterfaces: (tolerance) => {
    if (sourceKind !== "brep") {
      clashPanel.renderInterfacesMessage("Contact/interface detection needs a B-rep source.", true);
      return;
    }
    const requestId = `${Date.now()}-${Math.random()}`;
    interfacesRequestId = requestId;
    clashPanel.setBusy(true);
    clashPanel.renderInterfacesMessage("Finding interfaces…");
    post({ type: "interfacesRequest", requestId, tolerance });
  },
  onCreateInterfaceParts: (pair) => {
    if (sourceKind !== "brep") return;
    const existing = new Set(partsModel.list().map((p) => p.name));
    let n = 1;
    while (existing.has(`Interface ${n} · ${pair.partA} ${pair.faceA}`) || existing.has(`Interface ${n} · ${pair.partB} ${pair.faceB}`)) n++;
    const nameA = `Interface ${n} · ${pair.partA} ${pair.faceA}`;
    const nameB = `Interface ${n} · ${pair.partB} ${pair.faceB}`;
    const colors = partsModel.list().map((p) => p.color);
    const pick = (i: number): string => {
      for (let k = 0; k < PALETTE.length; k++) {
        const c = PALETTE[(i + k) % PALETTE.length];
        if (!colors.includes(c)) return c;
      }
      return PALETTE[i % PALETTE.length];
    };
    partsModel.createMany([
      { name: nameA, color: pick(partsModel.size), surfaces: [pair.faceA], role: "contact-primary" },
      { name: nameB, color: pick(partsModel.size + 1), surfaces: [pair.faceB], role: "contact-secondary" },
    ]);
    setStatus(`Created contact Parts "${nameA}" and "${nameB}".`);
  },
});

// ── Mesh Health (roadmap "Mesh -> B-rep promotion", both phases closed) ────
// Eligible only for a NATIVE stl/obj/ply/gltf file on disk — the same
// COMPARABLE_MESH_FORMATS gate check_mesh_health/promote_mesh_to_brep's MCP
// tools apply. A meshio-converted document (`loadMeshBytes`, already-
// triangulated but not itself one of those FILES) stays ineligible.
let meshHealthEligibleFormat: MeshParseFormat | null = null;
let meshHealRequestId: string | null = null;
// Mesh-ops panel (the "Mesh-operations panel for meshio sources" feature): requestId latch + meshio eligibility live
// beside the Mesh Health latch — same stale-response-guard idiom.
let meshioOpsRequestId: string | null = null;

const macrosPanel = new MacrosPanel(document.getElementById("macros-panel")!, {
  onRun: (name, parameters) => post({ type: "macroRun", name, parameters }),
  onSaveCurrent: () => post({ type: "macroSaveCurrent" }),
  onDelete: (name) => post({ type: "macroDelete", name }),
});

const meshHealthPanel = new MeshHealthPanel(document.getElementById("mesh-health-panel")!, {
  onCheck: () => {
    if (!meshHealthEligibleFormat) return;
    const requestId = `${Date.now()}-${Math.random()}`;
    meshHealRequestId = requestId;
    meshHealthPanel.renderMessage("Checking…");
    post({ type: "meshHealRequest", requestId, autoDecimate: meshHealthPanel.autoDecimate });
  },
  onPromote: () => {
    if (!meshHealthEligibleFormat) return;
    post({ type: "promoteToBrepButtonClicked", mergeFacets: meshHealthPanel.mergeFacets });
  },
  onFitCad: () => {
    if (!meshHealthEligibleFormat) return;
    post({ type: "fitMeshToCadButtonClicked" });
  },
  onRepair: () => {
    if (!meshHealthEligibleFormat) return;
    post({ type: "repairMeshButtonClicked" });
  },
});

// Repair Mesh panel: first sidebar section of a mesh source. Diagnoses on its
// own when a mesh opens; the repair itself is a host round trip (save dialog,
// meshio++ ladder, write) so the latch below drops answers that a newer
// request or a newly opened model has superseded.
let meshDiagnoseRequestId: string | null = null;
let meshRepairRequestId: string | null = null;
const repairPanel = new RepairPanel(document.getElementById("repair-panel")!, {
  onDiagnose: () => requestMeshDiagnosis(),
  onRepair: (options) => {
    if (!meshHealthEligibleFormat) return;
    const requestId = `${Date.now()}-${Math.random()}`;
    meshRepairRequestId = requestId;
    repairPanel.setBusy(true, "Repairing… choose where to save the repaired mesh.");
    post({ type: "meshRepairRequest", requestId, options });
  },
  onHighlight: (markers) => viewer.setDefectMarkers(markers),
});

function requestMeshDiagnosis(): void {
  if (!meshHealthEligibleFormat) return;
  const requestId = `${Date.now()}-${Math.random()}`;
  meshDiagnoseRequestId = requestId;
  repairPanel.renderMessage("Checking the mesh…");
  post({ type: "meshDiagnoseRequest", requestId });
}

function setMeshHealthEligibility(format: MeshParseFormat | null): void {
  meshHealthEligibleFormat = format;
  meshHealthPanel.setEligible(format !== null);
  regionFitPanel.setEligible(format !== null);
  meshRepairRequestId = null;
  meshDiagnoseRequestId = null;
  repairPanel.setEligible(format !== null);
  if (format !== null) requestMeshDiagnosis();
}

/**
 * Enables the Parts-section "Copy BOM" button only for a B-rep source with
 * ≥1 part — the host computes rows via OCCT, so a mesh source has nothing to
 * copy, and zero parts would copy a header-only TSV. Called on every model
 * load (sourceKind may have changed) and every parts change (count may have).
 */
function refreshBomButton(): void {
  if (sourceKind === "brep" && partsModel.size > 0) {
    partsPanel.setBomEnabled(true, "Copy the bill of materials (one row per part) as tab-separated text");
  } else if (sourceKind !== "brep") {
    partsPanel.setBomEnabled(false, "BOM rows need a B-rep source (mesh sources have no per-part rows)");
  } else {
    partsPanel.setBomEnabled(false, "Define a part first — an empty document would copy a header-only TSV");
  }
  if (sourceKind === "brep") {
    partsPanel.setCarryEnabled(true, "Carry Parts from the previous revision of this file…");
    partsPanel.setHoleTableEnabled(true, "Copy the hole table (one row per hole size and axis) as tab-separated text");
  } else {
    partsPanel.setCarryEnabled(false, "Carrying Parts needs a B-rep source (mesh sources have no faces or edges to compare)");
    partsPanel.setHoleTableEnabled(false, "Hole tables need a B-rep source (mesh sources have no analytic cylinder faces)");
  }
}

/**
 * Writes text to the clipboard, falling back to the deprecated execCommand
 * path via a temporary selected textarea where the async clipboard API is
 * denied (some webview/embed contexts). Resolves true when the copy landed.
 */
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Shared actions for "Axis and centre from a round feature" (roadmap 2.57),
 * used by both the B-rep inspector card and the mesh Region Fit panel. */
function allVolumeIdsForModel(): string[] {
  const model = viewer.getModel();
  if (!model) return [];
  return groupVolumes(collectTargets(model, "volume")).map((v) => v.groupId);
}

function handleAxisPlane(axis: FeatureAxis, mode: "normal" | "through"): void {
  const label = mode === "normal" ? "Axis normal" : "Axis plane";
  const plane = planeFromAxis(axis, mode, `${label} ${planesModel.size + 1}`);
  planesModel.add(plane);
  setStatus(`Created construction plane "${plane.name}" (${mode === "normal" ? "normal to" : "through"} ${axis.sourceLabel.toLowerCase()}).`);
}

function handleAxisUseRotate(axis: FeatureAxis): void {
  const opened = openEditForm("rotate", { axisPoint: axis.point, axisDir: axis.direction }, true);
  if (!opened) {
    setStatus("Rotate form is not available for this document.", true);
    return;
  }
  setStatus(`Rotate form prefilled with axis from ${axis.sourceLabel.toLowerCase()}.`);
}

function handleAxisAlign(axis: FeatureAxis, target: PrincipalAxis): void {
  const targets = allVolumeIdsForModel();
  if (targets.length === 0) {
    setStatus("No solid or mesh body loaded to align.", true);
    return;
  }
  const res = alignAxisRotation(axis, target, targets);
  if (res.alreadyAligned) {
    setStatus(`Axis is already aligned with ${target}.`);
    return;
  }
  const validated = validateEditOp(res.op);
  if (!validated) {
    setStatus("Could not build a valid rotate op for this axis.", true);
    return;
  }
  const locked = lockedOperandForOp(validated, layersModel.list());
  if (locked) {
    setStatus(`${locked.id} is on locked layer "${locked.layerName}" (${locked.layerId}) — unlock the layer to align it.`, true);
    return;
  }
  editsModel.push(validated);
  setStatus(`Aligned ${axis.sourceLabel.toLowerCase()} to ${target} (rotated ${Number(res.angleDeg.toFixed(3))}°).`);
}

let regionFitRequestId: string | null = null;
let lastRegionFit: import("../fitMapping").MeshRegionFit | null = null;

const regionFitPanel = new RegionFitPanel(document.getElementById("region-fit-panel")!, {
  onPickSeed: () => {
    if (!meshHealthEligibleFormat) return;
    regionFitPanel.setPickArmed(true);
    setStatus("Click a surface to pick the fit seed…");
    viewer.setFitSeedPickHandler((point) => {
      viewer.setFitSeedPickHandler(null);
      regionFitPanel.setPickArmed(false);
      const requestId = `${Date.now()}-${Math.random()}`;
      regionFitRequestId = requestId;
      lastRegionFit = null;
      regionFitPanel.renderMessage("Fitting…");
      post({ type: "fitRegionRequest", requestId, point: [point.x, point.y, point.z] });
    });
  },
  onSavePlane: () => {
    if (!lastRegionFit) return;
    const plane = fitConstructionPlane(lastRegionFit);
    if (!plane) {
      setStatus("No plane fit to save.", true);
      return;
    }
    const w = fitStoreWarning(lastRegionFit, "plane");
    if (w) setStatus(w);
    planesModel.add(plane);
  },
  onAddCylinder: () => {
    if (!lastRegionFit) return;
    const op = fitOpForKind(lastRegionFit, "cylinder");
    if (!op) {
      setStatus("No cylinder fit to add.", true);
      return;
    }
    const validated = validateEditOp(op);
    if (!validated) {
      setStatus("Fitted cylinder produced an invalid op.", true);
      return;
    }
    const w = fitStoreWarning(lastRegionFit, "cylinder");
    if (w) setStatus(w);
    editsModel.push(validated);
  },
  onAddSphere: () => {
    if (!lastRegionFit) return;
    const op = fitOpForKind(lastRegionFit, "sphere");
    if (!op) {
      setStatus("No sphere fit to add.", true);
      return;
    }
    const validated = validateEditOp(op);
    if (!validated) {
      setStatus("Fitted sphere produced an invalid op.", true);
      return;
    }
    const w = fitStoreWarning(lastRegionFit, "sphere");
    if (w) setStatus(w);
    editsModel.push(validated);
  },
  onAxisPlane: (axis, mode) => handleAxisPlane(axis, mode),
  onAxisUseRotate: (axis) => handleAxisUseRotate(axis),
  onAxisAlign: (axis, target) => handleAxisAlign(axis, target),
});

// ── Primitives (Tier 1 "Primitive-recognition panel") ──────────────────────
// B-rep-only interactive half of recognize_primitives/decompose_to_primitives.
// The report is host-computed (needs the OCCT kernel); Apply is webview-side
// (the emission is pure — `emitPrimitiveOps` over the already-posted report —
// pushed onto the webview's own op stack like a macro, so it stays undoable).
// Export/Save-macro are host-owned one-shot flows via parameter-free button
// messages (the Mesh Health Promote/Repair shape).
let primitiveRecognizeRequestId: string | null = null;
let lastPrimitiveReport: import("../primitiveReport").PrimitiveReport | null = null;

function primitiveCandidateSummary(c: import("../primitiveSdf").Primitive): string {
  const f = (n: number): string => {
    if (!Number.isFinite(n)) return String(n);
    return String(Number(n.toPrecision(6)));
  };
  switch (c.kind) {
    case "box": return `box ${c.size.map(f).join(" × ")}`;
    case "sphere": return `sphere r=${f(c.radius)}`;
    case "cylinder": return `cylinder r=${f(c.radius)} h=${f(c.height)}`;
    case "cone": return `cone r1=${f(c.radius1)} r2=${f(c.radius2)} h=${f(c.height)}`;
    case "torus": return `torus R=${f(c.majorRadius)} r=${f(c.minorRadius)}`;
    case "plane": return "plane";
  }
}

const primitivePanel = new PrimitivePanel(document.getElementById("primitives-panel")!, {
  onRecognize: () => {
    if (sourceKind !== "brep") return;
    const requestId = `${Date.now()}-${Math.random()}`;
    primitiveRecognizeRequestId = requestId;
    lastPrimitiveReport = null;
    primitivePanel.setBusy(true);
    primitivePanel.renderMessage("Recognizing…");
    post({ type: "primitiveRecognizeRequest", requestId });
  },
  onApply: () => {
    if (!lastPrimitiveReport) return;
    const emission = emitPrimitiveOps(lastPrimitiveReport, {
      existingVariableNames: variablesModel.list().map((v) => v.name),
    });
    if (emission.ops.length === 0) {
      setStatus("No primitives recognized — nothing to apply.", true);
      return;
    }
    // Variables first (silent load), then ops push one by one — each push
    // fires syncEdits with the new variables already in place, so exprs
    // resolve correctly from the first op (the macro-apply precedent loops
    // the same way).
    const current = variablesModel.list();
    variablesModel.load([...current, ...emission.variables]);
    for (const op of emission.ops) editsModel.push(op);
    const skipped = emission.perSolid.filter((p) => !p.emitted);
    setStatus(
      `Applied ${emission.ops.length} primitive op(s) for ${emission.perSolid.filter((p) => p.emitted).length} solid(s)` +
        (skipped.length > 0 ? ` — ${skipped.length} solid(s) not recognized, left untouched.` : ".")
    );
    for (const w of emission.warnings) setStatus(w, true);
  },
  onExport: () => {
    if (!lastPrimitiveReport) return;
    post({ type: "decomposeExportClicked" });
  },
  onSaveMacro: () => {
    if (!lastPrimitiveReport) return;
    post({ type: "decomposeSaveMacroClicked" });
  },
});

// Passages panel (roadmap "Narrow-gap and passage resolution preflight"):
// read-only host analysis; "Apply local size" goes through the ordinary
// Parts path so the size persists and rebinds like any Part assignment.
let passagesRequestId: string | null = null;
const passagesPanel = new PassagesPanel(document.getElementById("passages-panel")!, {
  onAnalyze: (targetCells) => {
    if (sourceKind !== "brep") return;
    const requestId = `${Date.now()}-${Math.random()}`;
    passagesRequestId = requestId;
    passagesPanel.setBusy(true);
    passagesPanel.renderMessage("Analyzing…");
    post({ type: "passagesRequest", requestId, targetCells });
  },
  onApply: (f) => {
    const name = `Passage ${f.faceA}/${f.faceB}`;
    let index = partsModel.list().findIndex((p) => p.name === name);
    if (index < 0) {
      partsModel.create(name);
      index = partsModel.list().length - 1;
    }
    partsModel.assign(index, [
      { entityType: "surface", entityId: f.faceA },
      { entityType: "surface", entityId: f.faceB },
    ]);
    partsModel.setMeshSize(index, f.suggestedSize);
    setStatus(`Part "${name}": local mesh size ${Number(f.suggestedSize.toPrecision(3))} mm — Analyze again to re-check.`);
  },
  onHighlight: (faceIds) => {
    if (faceIds) viewer.renderSelection(faceIds.map((entityId) => ({ entityType: "surface" as const, entityId })));
    else renderHighlight();
  },
});

// Small-features panel (roadmap "Small-feature detection feeding defeature"):
// read-only ranking of small holes/cylinders, torus fillets, small faces and
// short edges; hover highlights without touching selection.
let smallFeaturesRequestId: string | null = null;
const smallFeaturesPanel = new SmallFeaturesPanel(document.getElementById("small-features-panel")!, {
  onFind: (sizeMax) => {
    if (sourceKind !== "brep") return;
    const requestId = `${Date.now()}-${Math.random()}`;
    smallFeaturesRequestId = requestId;
    smallFeaturesPanel.setBusy(true);
    smallFeaturesPanel.renderMessage("Finding…");
    post({ type: "smallFeaturesRequest", requestId, ...(sizeMax !== undefined ? { sizeMax } : {}) });
  },
  onHighlight: (entities) => {
    if (entities && entities.length > 0) viewer.renderSelection(entities);
    else renderHighlight();
  },
});

// Feature sizes panel: a chart of edge lengths, face areas or solid volumes.
let featureSizesRequestId: string | null = null;
const featureSizesPanel = new FeatureSizesPanel(document.getElementById("feature-sizes-panel")!, {
  onShow: (entity) => {
    if (sourceKind !== "brep") return;
    const requestId = `${Date.now()}-${Math.random()}`;
    featureSizesRequestId = requestId;
    featureSizesPanel.setBusy(true);
    featureSizesPanel.renderMessage("Measuring…");
    post({ type: "featureSizesRequest", requestId, entity });
  },
  onHighlight: (entities) => {
    if (entities && entities.length > 0) viewer.renderSelection(entities);
    else renderHighlight();
  },
  onSavePart: (name, entities) => {
    let index = partsModel.list().findIndex((p) => p.name === name);
    if (index >= 0) {
      setStatus(`A Part named "${name}" already exists.`);
      return;
    }
    partsModel.create(name);
    index = partsModel.list().length - 1;
    partsModel.assign(index, entities);
    setStatus(`Saved ${entities.length} entities as Part "${name}".`);
  },
  meshSize: () => {
    const size = meshingModel.get().sizeMax;
    return size === SIZE_MAX_SENTINEL ? undefined : size;
  },
});

// Printability panel (roadmap "Printability facts report"): facts-only host
// report; the overhang flags colour the view through the colour-field overlay
// slot (the deviation map's precedent), so Clear / a new field pick release it.
let printabilityRequestId: string | null = null;
let printabilityOverlayShown = false;
let printabilityPanelEligible = false;
let lastPrintabilityData: { positions: Float32Array; values: Float32Array } | null = null;
function applyPrintabilityHeatmap(enabled: boolean): void {
  if (!lastPrintabilityData) {
    printabilityPanel.setHeatmapRange(0, 0, false);
    return;
  }
  const { positions, values } = lastPrintabilityData;
  if (!enabled) {
    printabilityPanel.setHeatmapRange(0, 0, false);
    viewer.setColorFieldOverlay(buildColorFieldOverlay(positions, values, 0, 1));
    printabilityOverlayShown = true;
    return;
  }
  const vertCount = Math.floor(positions.length / 3);
  const indices = new Uint32Array(vertCount);
  for (let i = 0; i < vertCount; i++) indices[i] = i;
  const res = computeThicknessHeatmap(positions, indices);
  const perVert = new Float32Array(vertCount);
  for (let t = 0; t < res.triangleCount; t++) {
    const d = Number.isFinite(res.thicknessMm[t]) ? res.thicknessMm[t] : res.minMm;
    perVert[t * 3] = d;
    perVert[t * 3 + 1] = d;
    perVert[t * 3 + 2] = d;
  }
  viewer.setColorFieldOverlay(buildColorFieldOverlay(positions, perVert, res.minMm, Math.max(res.maxMm, res.minMm + 1e-6)));
  printabilityPanel.setHeatmapRange(res.minMm, res.maxMm, true);
  printabilityOverlayShown = true;
  draftOverlayShown = false;
  deviationOverlayShown = false;
  curvatureOverlayShown = false;
}
const printabilityPanel = new PrintabilityPanel(document.getElementById("printability-panel")!, {
  onCheck: async (params) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    printabilityRequestId = requestId;
    printabilityPanel.setBusy(true);
    printabilityPanel.renderMessage("Measuring…");
    post({
      type: "printabilityRequest",
      requestId,
      up: params.up,
      ...(params.process ? { process: params.process } : {}),
      ...(params.plate ? { plate: params.plate } : {}),
      ...(params.overhangLimitDeg !== undefined ? { overhangLimitDeg: params.overhangLimitDeg } : {}),
      stl: await currentStlIfMeshSource(),
    });
  },
  onClear: () => {
    if (printabilityOverlayShown) viewer.setColorFieldOverlay(null);
    printabilityOverlayShown = false;
  },
  onHeatmapToggle: (enabled) => applyPrintabilityHeatmap(enabled),
});

// Draft panel (roadmap "Draft and undercut analysis"): facts-only host report;
// the per-corner draft angle colours the view through the same colour-field
// overlay slot as printability, so Clear / a new field pick release it.
let draftRequestId: string | null = null;
let draftOverlayShown = false;
let draftPanelEligible = false;
let lastDraftData: { positions: Float32Array; values: Float32Array; pull: [number, number, number] } | null = null;
function applyDraftHeatmap(enabled: boolean): void {
  if (!lastDraftData) {
    draftPanel.setHeatmapRange(0, 0, false);
    return;
  }
  const { positions, values, pull } = lastDraftData;
  if (!enabled) {
    draftPanel.setHeatmapRange(0, 0, false);
    viewer.setColorFieldOverlay(buildColorFieldOverlay(positions, values, -15, 15));
    draftOverlayShown = true;
    return;
  }
  const vertCount = Math.floor(positions.length / 3);
  const indices = new Uint32Array(vertCount);
  for (let i = 0; i < vertCount; i++) indices[i] = i;
  const res = computeDraftHeatmap(positions, indices, pull);
  const perVert = new Float32Array(vertCount);
  for (let t = 0; t < res.triangleCount; t++) {
    const a = Number.isFinite(res.anglesDeg[t]) ? res.anglesDeg[t] : 0;
    perVert[t * 3] = a;
    perVert[t * 3 + 1] = a;
    perVert[t * 3 + 2] = a;
  }
  viewer.setColorFieldOverlay(buildColorFieldOverlay(positions, perVert, -90, 90));
  draftPanel.setHeatmapRange(res.minDeg, res.maxDeg, true);
  draftOverlayShown = true;
  printabilityOverlayShown = false;
  deviationOverlayShown = false;
  curvatureOverlayShown = false;
}
const draftPanel = new DraftPanel(document.getElementById("draft-panel")!, {
  onCheck: async (params) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    draftRequestId = requestId;
    draftPanel.setBusy(true);
    draftPanel.renderMessage("Measuring…");
    post({
      type: "draftRequest",
      requestId,
      pull: params.pull,
      ...(params.minDraftDeg !== undefined ? { minDraftDeg: params.minDraftDeg } : {}),
      ...(params.twoSided ? { twoSided: true } : {}),
      stl: await currentStlIfMeshSource(),
    });
  },
  onClear: () => {
    if (draftOverlayShown) viewer.setColorFieldOverlay(null);
    draftOverlayShown = false;
  },
  onHighlight: (faceId) => {
    if (faceId) viewer.renderSelection([{ entityType: "surface" as const, entityId: faceId }]);
    else renderHighlight();
  },
  onHeatmapToggle: (enabled) => applyDraftHeatmap(enabled),
});

// Curvature panel (roadmap "Curvature, minimum radius and isocurve
// overlays"): facts + colour overlay from a host curvatureRequest. The
// payload is cached so field switches and the iso toggle recolour locally
// without a recompute; the overlay takes the shared colour-field slot.
let curvatureRequestId: string | null = null;
let curvatureOverlayShown = false;
let curvaturePanelEligible = false;
let curvatureCache: {
  positions: Float32Array;
  fields: Record<CurvatureField, Float32Array>;
  isoLines: Float32Array | null;
} | null = null;
let curvatureField: CurvatureField = "gaussian";
let curvatureIsoOn = false;

function applyCurvatureOverlay(): void {
  if (!curvatureCache) return;
  const values = curvatureCache.fields[curvatureField];
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  const group = buildColorFieldOverlay(curvatureCache.positions, values, lo, hi);
  if (curvatureIsoOn && curvatureCache.isoLines && curvatureCache.isoLines.length >= 6) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(curvatureCache.isoLines.slice(), 3));
    const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    lines.name = "curvatureIsoLines";
    lines.userData.entityType = "mesh";
    group.add(lines);
  }
  viewer.setColorFieldOverlay(group);
  curvatureOverlayShown = true;
  deviationOverlayShown = false;
  printabilityOverlayShown = false;
  draftOverlayShown = false;
}

const curvaturePanel = new CurvaturePanel(document.getElementById("curvature-panel")!, {
  onCheck: () => {
    const requestId = `${Date.now()}-${Math.random()}`;
    curvatureRequestId = requestId;
    curvaturePanel.setBusy(true);
    curvaturePanel.renderMessage("Measuring…");
    post({ type: "curvatureRequest", requestId });
  },
  onClear: () => {
    if (curvatureOverlayShown) viewer.setColorFieldOverlay(null);
    curvatureOverlayShown = false;
    curvatureCache = null;
  },
  onFieldChange: (field) => {
    curvatureField = field;
    applyCurvatureOverlay();
  },
  onIsoToggle: (on) => {
    curvatureIsoOn = on;
    applyCurvatureOverlay();
  },
  onHighlight: (faceId) => {
    if (faceId) viewer.renderSelection([{ entityType: "surface" as const, entityId: faceId }]);
    else renderHighlight();
  },
});

function requestSketchTrimExtend(action: "trim" | "extend", end: "start" | "end"): void {
  const edgeIds = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
  if (edgeIds.length < 2) {
    setStatus("Select the target sketch curve first, then one or more cutter curves (Line mode), then Trim or Extend.", true);
    return;
  }
  const opForEdge = new Map<string, number>();
  for (const s of lastSketchEntities) {
    for (const id of s.edgeIds) if (!opForEdge.has(id)) opForEdge.set(id, s.op);
  }
  const ops: number[] = [];
  for (const id of edgeIds) {
    const op = opForEdge.get(id);
    if (op === undefined) {
      setStatus(`${id} is not a free sketch curve edge produced by an addLine/addArc/addCircleProfile op — trim/extend needs sketch curve selections (Line mode).`, true);
      return;
    }
  }
  const targetOp = opForEdge.get(edgeIds[0])!;
  for (const id of edgeIds.slice(1)) {
    const op = opForEdge.get(id)!;
    if (op !== targetOp && !ops.includes(op)) ops.push(op);
  }
  if (ops.length === 0) {
    setStatus("The selected edges all belong to the target op — select at least one cutter curve from another sketch op.", true);
    return;
  }
  sketchPanel.setBusy(true);
  post({ type: "sketchTrimExtendRequest", action, targetOp, cutterOps: ops, end });
}

function requestSketchDimension(value: string, variable: string): void {
  if (!value.trim()) {
    setStatus("Enter a dimension value or expression before clicking Dimension.", true);
    return;
  }
  const edgeIds = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
  if (edgeIds.length === 0) {
    setStatus("Select a sketch line (length), an arc or circle (radius), two lines (angle), or a line and an arc or circle (distance) in Line mode, then Dimension.", true);
    return;
  }
  const opForEdge = new Map<string, number>();
  for (const s of lastSketchEntities) {
    for (const id of s.edgeIds) if (!opForEdge.has(id)) opForEdge.set(id, s.op);
  }
  const ops = currentResolvedOps().ops;
  // The model edge under a guide curve that follows it means the curve, as long as nothing after the sketch has renumbered the edges.
  for (let i = modelBefore(ops, ops.length); i < ops.length; i++) {
    const edge = edgeReferenceOf(ops[i])?.edge;
    if (edge && !opForEdge.has(edge)) opForEdge.set(edge, i);
  }
  const selectedOps: number[] = [];
  for (const id of edgeIds) {
    const opIndex = opForEdge.get(id);
    if (opIndex === undefined || !ops[opIndex]) {
      setStatus(`${id} is not a free sketch curve edge produced by a sketch op — select a sketch line, arc or circle (Line mode).`, true);
      return;
    }
    if (!selectedOps.includes(opIndex)) selectedOps.push(opIndex);
  }
  const isLine = (i: number): boolean => ops[i].op === "addLine", isRound = (i: number): boolean => ops[i].op === "addCircleProfile" || ops[i].op === "addArc";
  const line = selectedOps.find(isLine), round = selectedOps.find(isRound);
  const request: import("../sketchDimension").SketchDimensionRequest | null =
    selectedOps.length === 2 && line !== undefined && round !== undefined
      ? { kind: "pointLineDistance", a: { op: round, at: "center" }, line: { op: line }, value, ...(variable ? { variable } : {}) }
    : selectedOps.length === 1
      ? ops[selectedOps[0]].op === "addLine"
        ? { kind: "distance", a: { op: selectedOps[0], at: "start" }, b: { op: selectedOps[0], at: "end" }, value, ...(variable ? { variable } : {}) }
        : ops[selectedOps[0]].op === "addCircleProfile" || ops[selectedOps[0]].op === "addArc"
          ? { kind: "radius", entity: { op: selectedOps[0] }, value, ...(variable ? { variable } : {}) }
          : null
      : selectedOps.length === 2 && selectedOps.every((i) => ops[i].op === "addLine")
        ? { kind: "angle", lineA: { op: selectedOps[0] }, lineB: { op: selectedOps[1] }, value, ...(variable ? { variable } : {}) }
        : null;
  if (!request) {
    setStatus("Dimension takes one sketch line (length), one arc or circle (radius), two lines (angle), or a line and an arc or circle (distance from its centre).", true);
    return;
  }
  sketchPanel.setBusy(true);
  post({ type: "sketchDimensionRequest", request });
}

// ── Sketch click-to-place, viewer drag and reference underlay ──────────────
// The Sketch panel's interactive half: clicks are projected onto the chosen
// sketch plane inside Viewer; previews are built locally (pure sketchGeometry)
// and only the completed entity / drag release reaches the host kernel.
let sketchDrawTool: SketchDrawTool = "none";
let sketchDrawPoints: Vec3[] = [];
let sketchDragState: { ref: SketchPointRef; target: Vec3; ops: EditOp[] } | null = null;
let sketchUnderlayRequestId: string | null = null;
let sketchUnderlayImage: HTMLImageElement | null = null;
let sketchUnderlayDecodeToken = 0;

function currentSketchPlane(): { id: string; origin: Vec3; normal: Vec3 } {
  const id = sketchPanel.planeId();
  if (id !== "xy") {
    const plane = planesModel.find(id);
    if (plane) return { id, origin: [...plane.point] as Vec3, normal: [...plane.normal] as Vec3 };
  }
  return { id: "xy", origin: [0, 0, 0], normal: [0, 0, 1] };
}

function currentSketchFrame(): SketchPlaneFrame {
  const plane = currentSketchPlane();
  return sketchPlaneFrame(plane.origin, plane.normal);
}

function sketchToolHint(tool: SketchDrawTool): string {
  switch (tool) {
    case "drag": return "Sketch drag: click a sketch point and drag it — the preview follows locally and one solver commit runs on release.";
    case "point": return "Sketch point: click on the sketch plane to place a point (snaps to existing points and curves).";
    case "line": return "Sketch line: click the start point, then the end point (inferred coincident/horizontal/vertical constraints).";
    case "circle": return "Sketch circle: click the center, then a point on the rim.";
    case "rectangle": return "Sketch rectangle: click two opposite corners (inferred coincident/horizontal/vertical constraints).";
    case "threePointArc": return "Sketch 3-pt arc: click start, middle through-point, then end point.";
    case "arc": return "Sketch arc: click center, start point, then end direction.";
    case "spline": return "Sketch spline: click two or more points, then press Enter to finish (Escape cancels).";
    default: return "";
  }
}

function clearSketchPreview(): void {
  sketchDrawPoints = [];
  sketchDragState = null;
  viewer.setSketchPreview([], []);
}

function updateSketchPreview(cursor: Vec3 | null): void {
  if (sketchDragState) {
    if (!cursor) return;
    sketchDragState.target = [...cursor] as Vec3;
    const preview = sketchCurveSegments(sketchDragState.ops, {
      override: { ref: sketchDragState.ref, position: cursor },
      onlyOp: sketchDragState.ref.op,
    });
    viewer.setSketchPreview(preview.segments, preview.points);
    return;
  }
  if (sketchDrawTool === "none" || sketchDrawTool === "drag") return;
  const plane = currentSketchPlane();
  const preview = previewSketchCreate(
    sketchDrawTool as SketchCreateTool,
    sketchDrawPoints,
    { origin: plane.origin, normal: plane.normal },
    cursor
  );
  viewer.setSketchPreview(preview.segments, preview.points);
}

function installSketchInteraction(): void {
  if (sketchDrawTool === "none") {
    viewer.setSketchInteraction(null);
    return;
  }
  const plane = currentSketchPlane();
  const frame = sketchDrawTool === "drag"
    ? sketchFrameFromOps(currentResolvedOps().ops, { origin: plane.origin, normal: plane.normal })
    : sketchPlaneFrame(plane.origin, plane.normal);
  viewer.setSketchInteraction({
    plane: { origin: frame.origin, normal: frame.normal },
    onDown: handleSketchPointerDown,
    onMove: handleSketchPointerMove,
    onUp: handleSketchPointerUp,
  });
}

function handleSketchPointerDown(info: import("./viewer").SketchPointerInfo): void {
  if (sourceKind !== "brep") return;
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && isTextEntryTarget(active)) active.blur();
  if (sketchDrawTool === "drag") {
    if (!info.modelPoint) return;
    const ops = currentResolvedOps().ops;
    let best: { d: number; ref: SketchPointRef; position: Vec3 } | null = null;
    for (const hit of collectSketchPoints(ops)) {
      const scr = viewer.projectModelPoint(hit.position);
      if (!scr) continue;
      const d = Math.hypot(scr.x - info.clientX, scr.y - info.clientY);
      if (d <= 14 && (!best || d < best.d)) best = { d, ref: hit.ref, position: hit.position };
    }
    if (!best) {
      setStatus("Click within 14 px of an existing sketch point to drag it.", true);
      return;
    }
    sketchDragState = { ref: best.ref, target: [...best.position] as Vec3, ops };
    updateSketchPreview(best.position);
    setStatus(`Dragging op${best.ref.op}.${best.ref.at} — release to solve.`);
    return;
  }
  if (!info.modelPoint) return;
  sketchDrawPoints.push([...info.modelPoint] as Vec3);
  if (sketchDrawTool === "spline") {
    updateSketchPreview(info.modelPoint);
    setStatus(`Spline: ${sketchDrawPoints.length} point(s) — click to add, Enter to finish, Escape to cancel.`);
    return;
  }
  const needed = sketchDrawTool === "point" ? 1 : sketchDrawTool === "threePointArc" || sketchDrawTool === "arc" ? 3 : 2;
  if (sketchDrawPoints.length >= needed) {
    commitSketchPoints();
  } else {
    updateSketchPreview(info.modelPoint);
  }
}

function commitSketchPoints(): void {
  if (sketchDrawTool === "none" || sketchDrawTool === "drag" || sketchDrawPoints.length === 0) return;
  if (sketchDrawTool === "spline" && sketchDrawPoints.length < 2) {
    setStatus("Spline needs at least 2 points.", true);
    return;
  }
  const plane = currentSketchPlane();
  const diagonal = viewer.getModelExtents()?.diagonal ?? 100;
  const request: SketchCreateRequest = {
    tool: sketchDrawTool as SketchCreateTool,
    points: sketchDrawPoints.map((p) => [...p] as Vec3),
    plane: { origin: plane.origin, normal: plane.normal },
    tolerance: Math.max(1e-6, diagonal * 0.01),
  };
  sketchDrawPoints = [];
  viewer.setSketchPreview([], []);
  post({ type: "sketchCreateRequest", request });
  setStatus(`Adding sketch ${request.tool}…`);
}

function handleSketchPointerMove(info: import("./viewer").SketchPointerInfo): void {
  if (sourceKind !== "brep") return;
  if (sketchDragState) {
    if (info.modelPoint) updateSketchPreview(info.modelPoint);
    return;
  }
  if (sketchDrawTool !== "none" && sketchDrawTool !== "drag") updateSketchPreview(info.modelPoint);
}

function handleSketchPointerUp(info: import("./viewer").SketchPointerInfo): void {
  if (!sketchDragState) return;
  const drag = sketchDragState;
  sketchDragState = null;
  if (info.modelPoint) drag.target = [...info.modelPoint] as Vec3;
  viewer.setSketchPreview([], []);
  post({ type: "sketchSolveRequest", drag: { at: drag.ref, target: drag.target } });
  setStatus(`Solving sketch drag of op${drag.ref.op}.${drag.ref.at}…`);
}

function startSketchTool(tool: SketchDrawTool): void {
  if (tool !== "none" && sourceKind !== "brep") {
    sketchPanel.setDrawTool("none");
    sketchDrawTool = "none";
    viewer.setSketchInteraction(null);
    viewer.setSketchPreview([], []);
    setStatus("Interactive sketch tools need a B-rep source.", true);
    return;
  }
  sketchDrawTool = tool;
  clearSketchPreview();
  installSketchInteraction();
  if (tool === "none") setStatus("");
  else setStatus(sketchToolHint(tool));
}

window.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && sketchDrawTool === "spline" && sketchDrawPoints.length > 0 && !isTextEntryTarget(ev.target as HTMLElement | null)) {
    ev.preventDefault();
    commitSketchPoints();
  }
});

function applySketchUnderlay(): void {
  if (!sketchUnderlayImage) {
    viewer.clearReferenceUnderlay();
    return;
  }
  const frame = currentSketchFrame();
  const settings = sketchPanel.readUnderlaySettings();
  const img = sketchUnderlayImage;
  const aspect = img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalHeight / img.naturalWidth : 1;
  viewer.setReferenceUnderlay({
    image: img,
    origin: frame.origin,
    u: frame.u,
    v: frame.v,
    normal: frame.normal,
    width: settings.width,
    height: settings.width * aspect,
    offsetU: settings.offsetU,
    offsetV: settings.offsetV,
    opacity: settings.opacity,
  });
}

function requestSketchUnderlay(): void {
  const requestId = `${Date.now()}-${Math.random()}`;
  sketchUnderlayRequestId = requestId;
  sketchUnderlayDecodeToken++;
  sketchPanel.setUnderlayState({ loaded: sketchUnderlayImage !== null, loading: true });
  post({ type: "sketchUnderlayRequest", requestId });
}

function clearSketchUnderlay(): void {
  sketchUnderlayRequestId = null;
  sketchUnderlayDecodeToken++;
  sketchUnderlayImage = null;
  viewer.clearReferenceUnderlay();
  sketchPanel.setUnderlayState({ loaded: false });
}

/** Ops that From face or Use edge added: their edges are selected once the geometry with them is here, so Extrude can follow. */
let selectSketchOps: number[] = [];
function selectNewSketch(): void {
  const edges = lastSketchEntities.filter((s) => selectSketchOps.includes(s.op)).flatMap((s) => s.edgeIds);
  if (!edges.length) return;
  selectSketchOps = [];
  selection.clear();
  for (const entityId of edges) selection.add({ entityType: "line", entityId });
  renderHighlight();
}

const sketchPanel = new SketchPanel(document.getElementById("sketch-panel")!, {
  onSolve: () => {
    sketchPanel.setBusy(true);
    post({ type: "sketchSolveRequest" });
  },
  onFromFace: (dimensions) => {
    const picked = selection.list();
    if (picked.length !== 1 || picked[0]!.entityType !== "surface") { setStatus("Select one flat face first.", true); return; }
    sketchPanel.setBusy(true);
    setStatus("Redrawing the face…");
    post({ type: "sketchFromFaceRequest", face: picked[0]!.entityId, dimensions });
  },
  onUseEdge: (planeId) => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (!edges.length) { setStatus("Select one or more straight or round edges first (Line mode).", true); return; }
    sketchPanel.setBusy(true);
    post({ type: "sketchUseEdgeRequest", edges, ...(planeId === "xy" ? {} : { planeId }) });
  },
  onTrim: (end) => requestSketchTrimExtend("trim", end),
  onExtend: (end) => requestSketchTrimExtend("extend", end),
  onDimension: (value, variable) => requestSketchDimension(value, variable),
  onCorner: (mode, sizeRaw) => {
    const edges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
    if (edges.length !== 2) { setStatus("Select exactly two adjacent segments (Line mode) of one sketch.", true); return; }
    const guide = edges.find((e) => guideEntityIds.has(e));
    if (guide) { setStatus(`${guide} is guide (construction) geometry — guides are excluded from profile fillets.`, true); return; }
    const size = Number(sizeRaw.replace(",", "."));
    if (!Number.isFinite(size) || !(size > 0)) { setStatus("Enter positive values.", true); return; }
    const op: EditOp = mode === "chamfer"
      ? { op: "filletProfile", edges: [edges[0], edges[1]], chamfer: size }
      : { op: "filletProfile", edges: [edges[0], edges[1]], radius: size };
    editsModel.push(op);
    setStatus("");
  },
  onDrawChange: (tool, _planeId) => {
    startSketchTool(tool);
    if (sketchUnderlayImage) applySketchUnderlay();
  },
  onUnderlayLoad: () => requestSketchUnderlay(),
  onUnderlayClear: () => clearSketchUnderlay(),
  onUnderlayChange: () => {
    if (sketchUnderlayImage) applySketchUnderlay();
  },
});
sketchPanel.setPlanes(planesModel.list().map((p) => ({ id: p.id, name: p.name })));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || isTextEntryTarget(e.target as HTMLElement | null)) return;
  if (sketchDrawTool === "none") return;
  if (sketchDragState || sketchDrawPoints.length > 0) {
    clearSketchPreview();
    setStatus("Sketch gesture cancelled.");
  } else {
    sketchPanel.setDrawTool("none");
    startSketchTool("none");
  }
});

function setCurvatureEligible(eligible: boolean): void {
  curvaturePanel.setEligible(eligible);
  if (!eligible) curvatureRequestId = null;
  if (!eligible && curvatureOverlayShown) {
    viewer.setColorFieldOverlay(null);
    curvatureOverlayShown = false;
    curvatureCache = null;
  }
}

// Sheet-metal panel (roadmap "Sheet-metal flat pattern of an imported
// part"): facts + inline SVG outline from a host sheetRequest; the K
// field is read at Check time and the host recomputes per request.
let sheetRequestId: string | null = null;
let sheetPanelEligible = false;
const sheetPanel = new SheetMetalPanel(document.getElementById("sheet-panel")!, {
  onCheck: (kFactor) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    sheetRequestId = requestId;
    sheetPanel.setBusy(true);
    sheetPanel.renderMessage("Developing…");
    post({ type: "sheetRequest", requestId, kFactor });
  },
  onClear: () => {
    sheetPanel.renderMessage("Click Check to detect the bends and develop the flat pattern at your K-factor.");
  },
});

function setSheetEligible(eligible: boolean): void {
  sheetPanel.setEligible(eligible);
  if (!eligible) sheetRequestId = null;
}

// Symmetry panel (roadmap "Symmetry detection and cut"): principal-plane
// ratios from a host symmetryRequest; exact planes offer Cut-to-half via
// the shipped splitByPlane op over all volumes.
let symmetryRequestId: string | null = null;
let symmetryPanelEligible = false;
const symmetryPanel = new SymmetryPanel(document.getElementById("symmetry-panel")!, {
  onCheck: () => {
    const requestId = `${Date.now()}-${Math.random()}`;
    symmetryRequestId = requestId;
    symmetryPanel.setBusy(true);
    symmetryPanel.renderMessage("Reflecting…");
    post({ type: "symmetryRequest", requestId });
  },
  onClear: () => {
    symmetryPanel.renderMessage("Click Check to test the three principal planes through the centre of mass.");
  },
  onCutHalf: (point, normal, planeName) => {
    const existing = partsModel.list().filter((p) => p.role === "symmetry" && typeof p.symmetryFraction === "number" && Number.isFinite(p.symmetryFraction));
    const prevFraction = existing.length > 0 ? Math.min(...existing.map((p) => p.symmetryFraction as number)) : 1;
    pushResolvedOp("splitByPlane", {
      op: {
        op: "splitByPlane",
        targets: allVolumeIdsForModel(),
        planePoint: point,
        planeNormal: normal,
        keep: "positive",
      },
    });
    pendingSymmetryCut = { opIndex: editsModel.size - 1, name: planeName, fraction: prevFraction * 0.5 };
    symmetryPanel.renderMessage("Cut applied — creating the symmetry Part; re-run Check on the cut model for its own planes.");
  },
});

/** One-shot hook armed by the Symmetry panel's Cut button: the next geometry
 * replay carries the splitByPlane bucket, whose `cutFace` role names the cut
 * boundary; that becomes a Part named for the plane with the symmetry role and
 * the cumulative fraction (0.5 per half cut). Cleared on stale/missing buckets. */
let pendingSymmetryCut: { opIndex: number; name: string; fraction: number } | null = null;

function applyPendingSymmetryCut(): void {
  if (!pendingSymmetryCut) return;
  const pending = pendingSymmetryCut;
  if (pending.opIndex > editsModel.size - 1) {
    pendingSymmetryCut = null;
    return;
  }
  const outcome = lastOpOutcomes?.find((o) => o.index === pending.opIndex);
  if (outcome && !outcome.applied && !outcome.suppressed) {
    pendingSymmetryCut = null;
    setStatus(`Cut did not apply: ${outcome.diagnostic ?? "no reason recorded"}`, true);
    return;
  }
  const bucket = lastOpBuckets?.find((b) => b.op === pending.opIndex);
  if (!bucket) {
    pendingSymmetryCut = null;
    return;
  }
  pendingSymmetryCut = null;
  const cutFaces = bucket.roles.cutFace ?? [];
  if (cutFaces.length === 0) {
    setStatus("Cut applied but produced no cut faces on the symmetry plane — no symmetry Part was created.", true);
    return;
  }
  const names = new Set(partsModel.list().map((p) => p.name));
  let name = pending.name;
  for (let k = 2; names.has(name); k++) name = `${pending.name} ${k}`;
  partsModel.createMany([{ name, color: PALETTE[partsModel.size % PALETTE.length], surfaces: [...cutFaces], role: "symmetry", symmetryFraction: pending.fraction }]);
  setStatus(`Created symmetry Part "${name}" on ${cutFaces.length} cut face(s) — symmetryFraction ${pending.fraction}.`);
}

function setSymmetryEligible(eligible: boolean): void {
  symmetryPanel.setEligible(eligible);
  if (!eligible) symmetryRequestId = null;
}

function setDraftEligible(eligible: boolean): void {
  draftPanel.setEligible(eligible);
  if (!eligible) draftRequestId = null;
  if (!eligible && draftOverlayShown) {
    viewer.setColorFieldOverlay(null);
    draftOverlayShown = false;
  }
}

function setPassagesEligible(eligible: boolean): void {
  passagesPanel.setEligible(eligible);
  if (!eligible) passagesRequestId = null;
  smallFeaturesPanel.setEligible(eligible);
  if (!eligible) smallFeaturesRequestId = null;
  featureSizesPanel.setEligible(eligible);
  if (!eligible) featureSizesRequestId = null;
}

// B-rep Health panel (roadmap "B-rep validity report"): read-only host
// report; issue-row hover highlights through renderSelection, never the
// working SelectionSet (the Passages panel precedent).
let brepHealthRequestId: string | null = null;
const brepHealthPanel = new BrepHealthPanel(document.getElementById("brep-health-panel")!, {
  onCheck: () => {
    if (sourceKind !== "brep") return;
    const requestId = `${Date.now()}-${Math.random()}`;
    brepHealthRequestId = requestId;
    brepHealthPanel.setBusy(true);
    brepHealthPanel.renderMessage("Checking…");
    post({ type: "brepHealthRequest", requestId, selfIntersection: brepHealthPanel.wantsSelfIntersection });
  },
  onRebuild: () => {
    if (sourceKind !== "brep") return;
    post({ type: "rebuildBrepButtonClicked" });
  },
  onHighlight: (entity) => {
    if (entity) viewer.renderSelection([entity]);
    else renderHighlight();
  },
});

// Surface Tools panel (meshio++ 17.23 project_to_cad / grow_prism_layers): the host owns the file
// dialogs and the kernel call; the webview only correlates the reply. STEP/IGES sources only — the
// host refuses other B-rep formats with a plain error.
let surfaceToolRequestId: string | null = null;
function startSurfaceTool(params: SurfaceToolParams): void {
  if (sourceKind !== "brep") return;
  const requestId = `${Date.now()}-${Math.random()}`;
  surfaceToolRequestId = requestId;
  surfaceToolsPanel.setBusy(true);
  surfaceToolsPanel.renderMessage("Working…");
  post({ type: "surfaceToolRequest", requestId, ...params });
}
const surfaceToolsPanel = new SurfaceToolsPanel(document.getElementById("surface-tools-panel")!, {
  onProject: (p) => startSurfaceTool({ tool: "projectToCad", maxDistance: p.maxDistance }),
  onPrism: (p) => startSurfaceTool({ tool: "prismLayers", ...p }),
});

/** Printability: any source with host-measurable triangles (a B-rep through its fine tessellation; STL/OBJ/PLY/glTF; a meshio boundary). Display-only formats (3MF/Collada/AMF/USD/VRML/FBX) have none. */
function setPrintabilityEligible(eligible: boolean): void {
  printabilityPanel.setEligible(eligible);
  if (!eligible) printabilityRequestId = null;
  if (!eligible && printabilityOverlayShown) {
    viewer.setColorFieldOverlay(null);
    printabilityOverlayShown = false;
  }
}

function setPrimitivesEligible(eligible: boolean): void {
  setPassagesEligible(eligible); // same gate: exact analytic surfaces exist only for B-rep
  brepHealthPanel.setEligible(eligible); // same gate: only a B-rep has a B-rep to check
  if (!eligible) brepHealthRequestId = null;
  surfaceToolsPanel.setEligible(eligible); // same gate: exact NURBS faces exist only for a B-rep
  if (!eligible) surfaceToolRequestId = null;
  primitivePanel.setEligible(eligible);
  if (!eligible) {
    primitiveRecognizeRequestId = null;
    lastPrimitiveReport = null;
  }
}

// ── OpenSCAD Customizer (roadmap "OpenSCAD Customizer panel in the viewer") ─
// Interactive half of list_scad_parameters/convert_scad. The host parses the
// `.scad` source text (same parseScadParameters) and posts params + persisted
// overrides; Apply posts the form's values back for validation, persistence
// and a geometry reload. The source file itself is never written.
let lastScadParams: ScadParameter[] = [];
let lastScadOverrides: Record<string, ScadValue> = {};
let currentFormat: import("../fileRouter").CadFormat | null = null;

const scadPanel = new ScadCustomizerPanel(document.getElementById("scad-panel")!, {
  onApply: (overrides) => {
    scadPanel.setBusy(true);
    scadPanel.setStatus("Applying…");
    post({ type: "scadApplyOverrides", overrides });
  },
  onReset: () => {
    scadPanel.setBusy(true);
    scadPanel.setStatus("Resetting…");
    post({ type: "scadApplyOverrides", overrides: {} });
  },
});

function setScadEligible(): void {
  const eligible = currentFormat === "scad";
  scadPanel.setEligible(eligible);
  if (!eligible) {
    lastScadParams = [];
    lastScadOverrides = {};
  }
}

const standardPartsPanel = new StandardPartsPanel(document.getElementById("standard-parts-panel")!, {  onSearch: (q: string) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    standardPartsSearchRequestId = requestId;
    post({ type: "standardPartsSearchRequest", requestId, q });
  },
  onInsert: (part: StandardPart) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    standardPartsInsertRequests.set(requestId, part.id);
    const ext = part.stepUrl.toLowerCase().endsWith(".stp") ? "stp" : "step";
    post({ type: "standardPartsInsertRequest", requestId, id: part.id, suggestedName: `${part.id}.${ext}` });
  },
});

/**
 * Mesh-source mass properties: resolves `target` to the matching facet
 * `THREE.Mesh`(es) in the currently displayed model and sums them via
 * `computeMeshMassProperties` — entirely in the webview, no host round trip
 * (mesh sources have no OCCT shape to query). A `null` target means the whole
 * model; only a single open facet ("surface") lacks a meaningful volume, so
 * only that case suppresses `volume`/uses the area-weighted centroid.
 */
function computeAndRenderMeshMassProperties(target: SelectedEntity | null): void {
  const model = viewer.getModel();
  if (!model) {
    massPropertiesPanel.renderMessage("No model loaded.", true);
    return;
  }
  if (target && target.entityType !== "volume" && target.entityType !== "surface") {
    massPropertiesPanel.renderMessage("Mass properties aren't available for this entity type.", true);
    return;
  }

  const meshes: THREE.Mesh[] = [];
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.entityType !== "surface") return;
    if (!target) meshes.push(o);
    else if (target.entityType === "volume" && o.userData.groupId === target.entityId) meshes.push(o);
    else if (target.entityType === "surface" && o.userData.entityId === target.entityId) meshes.push(o);
  });
  if (meshes.length === 0) {
    massPropertiesPanel.renderMessage("Nothing to measure for this selection.", true);
    return;
  }

  const isClosedTarget = target === null || target.entityType === "volume";
  const { volume, area, volumeCentroid, areaCentroid, watertight } = computeMeshMassProperties(meshes);
  renderMassProperties({
    volume: isClosedTarget ? volume : null,
    area,
    length: null,
    centerOfMass: isClosedTarget ? volumeCentroid : areaCentroid,
    momentsOfInertia: null,
    watertight: isClosedTarget ? watertight : null,
  });
}

/**
 * Volume/area of the DISPLAYED model for the FE Mesh budget estimate
 * (roadmap "Mesh size and memory budget preview") — the same world-space
 * triangle integration the Mass Properties panel uses for mesh sources,
 * applied to whatever is shown (B-rep tessellation included; the estimate's
 * ±25% band dwarfs the tessellation's own deviation). A non-watertight model
 * reports `volume: null`, so a 3D count reads as unavailable, never a guess.
 */
function budgetFactsOfModel(): { volume: number | null; area: number } | null {
  const model = viewer.getModel();
  if (!model) return null;
  const meshes: THREE.Mesh[] = [];
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData.entityType === "surface") meshes.push(o);
  });
  if (meshes.length === 0) return null;
  try {
    const { volume, area, watertight } = computeMeshMassProperties(meshes);
    // A B-rep's per-face tessellations need not weld perfectly at seams, so
    // its closure comes from the kernel (a positive enclosed volume), not
    // from the mesh-topology check that decides it for a raw mesh.
    const closed = (watertight || sourceKind === "brep") && volume > 0;
    return { volume: closed ? volume : null, area };
  } catch {
    return null;
  }
}

/**
 * The `cadPreview.defaultMeshSizePreset` setting, hydrated by the
 * `viewerDefaults` handler below (arrives in no deterministic order relative
 * to `geometry`/`loadUrl`/`meshingOptions`, same as the rest of the seed
 * inputs) and consumed by `syncMeshSizeSeed`. `"medium"` reproduces the
 * pre-setting behavior exactly (`PRESET_DIVISORS.medium === DEFAULT_SIZE_DIVISOR`).
 */
let meshSizePreset: MeshSizePreset = "medium";

/**
 * Seeds a bbox-derived default target size (scaled by {@link meshSizePreset})
 * while `sizeMax` is still the "unbounded" sentinel. Called from the
 * `geometry`, `loadUrl`, `meshingOptions`, AND `viewerDefaults` handlers —
 * model geometry, the options sidecar, and the preset setting all arrive in
 * no deterministic order (B-rep tessellation is async), so whichever lands
 * last completes the seed. A persisted user value (≠ sentinel) always wins,
 * and once seeded the repeat calls (e.g. re-tessellation after each B-rep
 * edit) are no-ops. Deliberately uses `load()` (which does NOT fire onChange)
 * rather than `update()`: merely OPENING a file must never post
 * `meshingChanged` and create `.mesh.json`/`.geo` sidecars the user never
 * asked for — the seeded value only persists after a real user change.
 */
function syncMeshSizeSeed(): void {
  const extents = viewer.getModelExtents();
  if (!extents) return;
  if (meshingModel.get().sizeMax !== SIZE_MAX_SENTINEL) return;
  meshingModel.load({ ...meshingModel.get(), sizeMax: targetSizeForPreset(extents.diagonal, meshSizePreset) });
  meshingPanel.render(meshingModel.get());
}

/** True when any two consecutive points coincide (a degenerate polyline/spline segment). */
function hasRepeatedConsecutive(points: Array<[number, number, number]>): boolean {
  for (let i = 1; i < points.length; i++) {
    if (points[i].every((v, k) => v === points[i - 1][k])) return true;
  }
  return false;
}

/** True when `a` and `b` are not (anti-)parallel — their cross product is non-zero. */
function nonParallel(a: [number, number, number], b: [number, number, number]): boolean {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return cx * cx + cy * cy + cz * cz > 0;
}

/** Applies persistent per-part colours, then re-draws the active highlight. */
function refreshColors(): void {
  viewer.setEntityColors(partsModel.colorMap());
  renderHighlight();
  applyVisibilityState();
}

/**
 * Keeps the 3D scene in step with VS Code's active theme.
 *
 * VS Code signals a theme change by rewriting `<body>`'s class
 * (`vscode-light`/`vscode-dark`/`vscode-high-contrast*`) and the `--vscode-*`
 * custom properties — there is no message for it, so a `MutationObserver` is
 * the detection, and no host round trip is involved at all.
 *
 * `applyTheme()` re-reads the palette and handles the surfaces with no other
 * re-apply path (background, lights, grid, overlays, ghost lines, clip cap);
 * `refreshColors()` then re-themes faces/edges/points/selection through the
 * existing colour path — which is what leaves per-Part swatches untouched.
 * This is the same "a material-affecting change must be followed by
 * refreshColors()" contract `setDisplayMode()` already documents.
 */
function setupThemeReactivity(): void {
  const observer = new MutationObserver(() => {
    viewer.applyTheme();
    refreshColors();
  });
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["class", "data-vscode-theme-kind"],
  });
}

/** Re-applies both the Parts hide/isolate state and the Tree per-node hide
 * state to the (possibly freshly rebuilt) model — new `THREE.Object3D`s from
 * a model reload start fully visible, so this must run on every model
 * rebuild, not just when visibility itself changes. Called from
 * `refreshColors()`, which every model-rebuild/parts-change path already
 * calls, so a single hook here covers every call site. */
function applyVisibilityState(): void {
  const parts = partsModel.list();
  const hidden = visibilityState.hiddenPartIndices().flatMap((i) => partsModel.entitiesOf(i));
  const hiddenSketchEntities: SelectedEntity[] = [];
  for (const s of lastSketchEntities) {
    if (!visibilityState.isSketchOpHidden(s.op)) continue;
    for (const faceId of s.faceIds) hiddenSketchEntities.push({ entityType: "surface", entityId: faceId });
    for (const edgeId of s.edgeIds) hiddenSketchEntities.push({ entityType: "line", entityId: edgeId });
  }
  // Persisted layer visibility joins the session-only Part hide set: a
  // hidden layer's members hide whatever else claims them. Under an active
  // isolate the hidden set is filtered out of the isolated entities instead
  // (see below), so a hidden layer stays hidden there too.
  const hiddenLayerEntities = layersModel
    .list()
    .filter((l) => !l.visible)
    .flatMap((l) => layersModel.entitiesOf(l.id));
  const hiddenKeys = new Set(hiddenLayerEntities.map((e) => `${e.entityType}:${e.entityId}`));
  const isolated = visibilityState.isolatedPartIndex();
  const isolatedEntities = isolated !== null && isolated < parts.length ? partsModel.entitiesOf(isolated) : null;
  viewer.applyPartVisibility(
    [...hidden, ...hiddenLayerEntities, ...hiddenSketchEntities],
    isolatedEntities ? isolatedEntities.filter((e) => !hiddenKeys.has(`${e.entityType}:${e.entityId}`)) : isolatedEntities
  );
  // Assembly group rows store their group id but hide descendant leaves: expand
  // here (with a `[id]` fallback when the tree hasn't loaded yet, matching the
  // toggle handler above) so one call covers leaves and groups alike.
  const hiddenTreeLeaves = visibilityState
    .hiddenTreeGroupIds()
    .flatMap((groupId) => {
      const leaves = treePanel.leafIdsFor(groupId);
      return leaves.length > 0 ? leaves : [groupId];
    });
  if (hiddenTreeLeaves.length > 0) viewer.setGroupsVisible(hiddenTreeLeaves, false);
  refreshBrowser();
  refreshEntityLabels();
  syncRoleGlyphs();
}

let selectionChangedTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSelectionChanged(): void {
  if (selectionChangedTimer) clearTimeout(selectionChangedTimer);
  selectionChangedTimer = setTimeout(() => {
    selectionChangedTimer = null;
    const summary = summarizeSelectionForEmbedder(selection.list(), partsModel.list());
    post({ type: "selectionChanged", ...summary });
  }, 80);
}

/** Draws either the previewed part's/layer's entities or the working selection. */
function renderHighlight(): void {
  const entities: SelectedEntity[] =
    previewPartIndex !== null
      ? partsModel.entitiesOf(previewPartIndex)
      : previewLayerId !== null
        ? layersModel.entitiesOf(previewLayerId)
        : selection.list();
  viewer.renderSelection(entities);
  scheduleSelectionChanged();
  refreshGizmoAttachment(); // no-op unless a translate/rotate/scale form is open
  clippingControls?.reflectSelection(); // Clip ▸ Face / 3 Pts gate on the selection
  // A selection change re-aims every selection-dependent op (boolean B,
  // fillet edges, feature profiles, mate faces, build-surface loops) — cancel
  // the stale preview and reschedule from the still-open form. Roadmap trap
  // #2: without this, switching selection strands an orphaned preview built
  // from operands that no longer exist. The gizmo forms never schedule a
  // preview at all (the Transform Gizmo IS their live preview), so this is a
  // cheap no-op while one of those is open.
  if (opPreviewEligible()) {
    opPreviewScheduler.cancel();
    viewer.setOpPreview(null);
    scheduleOpPreview();
  }
}

// ── Zoom to selection ────────────────────────────────────
// One choke point for the Select-menu button and the focused-editor command
// (`cad-preview.zoomToSelection`, via the `zoomToSelection` host message):
// frames the transient selection in the focused pane via
// `Viewer.frameSelection` (focused-pane-only, orientation-preserving, both
// projections — explicit Fit still frames the whole model). Guidance, not
// geometry, for the two non-framing outcomes.
function zoomToSelection(): void {
  const result = viewer.frameSelection(selection.list());
  if (result === "empty") setStatus("No selection — select entities first.", true);
  else if (result === "hidden-or-stale") setStatus("Selection is hidden or no longer in the model.", true);
}

// ── Live operation preview (roadmap item, closed) ─────────────────────────
// One debounced speculative replay of [...currentOps, draftOp] rendered as a
// translucent intent-tinted stand-in for the model. The webview owns ALL of
// it: nothing here ever touches EditsModel or posts anything but the
// read-only opPreviewRequest — a preview must never enter the op stack
// (roadmap trap #1: it would become undoable/persistable/wrong).

const OP_PREVIEW_DEBOUNCE_MS = 250;
/** Above this a pipe network takes more than a few seconds to build. */
const MAX_PREVIEWED_PIPES = 20;
let opPreviewRequestId = 0;
const opPreviewScheduler = new OpPreviewScheduler<{ id: PanelOpId; draft: Record<string, unknown> }>(runOpPreview, OP_PREVIEW_DEBOUNCE_MS);

/** The panel forms whose live preview this engine renders. Deliberately NOT
 * previewed: `"explode"` (its own slider preview owns that op) and
 * `"translate"`/`"rotate"`/`"scale"` (the Transform Gizmo already previews
 * them by dragging — stacking a second preview under the gizmo's hidden-model
 * window would fight it). Everything else previews uniformly. */
function opPreviewEligible(): boolean {
  const open = editsPanel.openOpId();
  return open !== null && open !== "explode" && open !== "translate" && open !== "rotate" && open !== "scale";
}

/**
 * Resolves a single-profile sweep-family operand from the live selection: a
 * Surf-mode face wins, otherwise the Line-mode edges form the profile wire.
 * Guides are refused in both forms — an `addPolyline { guide: true }` is
 * exactly the construction spine someone would otherwise try to extrude.
 */
function profileOperandFromSelection(selFaces: string[], selEdges: string[]): { operand: { profile: string } | { profileEdges: string[] } } | { error: string } {
  if (selFaces[0]) {
    if (guideEntityIds.has(selFaces[0])) return { error: `${selFaces[0]} is guide (construction) geometry — guides are excluded from feature profiles` };
    return { operand: { profile: selFaces[0] } };
  }
  if (selEdges.length > 0) {
    const guide = selEdges.find((e) => guideEntityIds.has(e));
    if (guide) return { error: `${guide} is guide (construction) geometry — guides are excluded from feature profiles` };
    return { operand: { profileEdges: selEdges } };
  }
  return { error: "Select a profile face (Surf mode) or profile edges (Line mode)" };
}

/** The thin-wall fields of a sweep-family draft, or nothing when it isn't thin. */
function thinOf(d: Record<string, unknown>): { thin?: number; thinOuter?: number } {
  const thin = d.thin;
  if (typeof thin !== "number" || !(thin > 0)) return {};
  const outer = d.thinOuter;
  return typeof outer === "number" && outer > 0 ? { thin, thinOuter: outer } : { thin };
}

/**
 * The region-pick field of a profile draft, parsed from the panel's raw
 * string (blank = absent). An unparseable value is an error here — unlike
 * `thinOf`'s silent drop — because there is no sensible default for a
 * half-typed pick, and the op model would otherwise receive a silently
 * different operand than the form shows.
 */
function pickOf(d: Record<string, unknown>): { pick?: RegionPick } | { pickError: string } {
  const raw = d.pickRaw;
  if (raw === undefined || raw === "") return {};
  if (typeof raw !== "string") return { pickError: "Regions must be blank, all, or indices like 0,2." };
  const t = raw.trim().toLowerCase();
  if (t === "outer" || t === "all") return { pick: t };
  if (/^\d+(,\d+)*$/.test(t)) return { pick: t.split(",").map(Number) };
  return { pickError: `Regions must be blank, "outer", "all", or indices like "0,2" — got "${raw.trim()}".` };
}

/** Intent colour for a previewed op kind — green adds material, red removes
 * it, blue marks wire/reference-only results; transforms/fillet/chamfer stay
 * neutral at the whole-overlay level, with the produced band highlighted
 * per-face instead (roadmap Tier 1 "Per-band operation-preview colouring").
 * `wrap` tints per VARIANT (the first such case): emboss adds, engrave cuts,
 * standalone stays neutral. */
function tintForPanelOp(id: PanelOpId, wrapVariant?: "emboss" | "engrave" | "standalone" | null): "add" | "cut" | "ref" | undefined {
  switch (id) {
    case "wrap":
      return wrapVariant === "emboss" ? "add" : wrapVariant === "engrave" ? "cut" : undefined;
    case "booleanUnion":
    case "addBox":
    case "addSphere":
    case "addCylinder":
    case "addCone":
    case "addTorus":
    case "addPrism":
    case "addWedge":
    case "addPipeTee":
    case "pipeNetwork":
    case "extrude":
    case "revolve":
    case "sweep":
    case "loft":
    case "rib":
    case "midSurface":
    case "frameMembers":
    case "patternLinear":
    case "patternCircular":
    case "patternPoints":
    case "patternPath":
      return "add";
    case "booleanSubtract":
    case "booleanIntersect":
    case "addHole":
    case "addCounterboreHole":
    case "addCountersinkHole":
    case "drill":
    case "shell":
    case "defeature":
    case "deleteSolids":
    case "splitByPlane":
      return "cut";
    case "splitFace":
    case "addFaceArea":
      return "cut";
    case "addCircleProfile":
    case "addRectangleProfile":
    case "addPolygonProfile":
    case "addEllipseProfile":
    case "addRoundedRectangleProfile":
    case "addSlotProfile":
    case "addTrapezoidProfile":
    case "addPoint":
    case "addLine":
    case "addArc":
    case "addPolyline":
    case "addThreePointArc":
    case "addSpline":
    case "addBezier":
    case "addEllipseArc":
    case "addHelix":
    case "addParametricCurve":
    case "section":
    case "buildSurface":
    case "buildVolume":
    case "edgeSlot":
    case "filletProfile":
    case "fillSurface":
      return "ref";
    default:
      return undefined; // mirror, draft, align, fillet, chamfer — neutral
  }
}

/**
 * Staged operand queries from the Edits panel's "pin as query" row
 * (`QUERYABLE_PANEL_FORMS` forms only). One entry per (form, field): a later
 * synthesize for the same field REPLACES the earlier one rather than stacking,
 * so the row's single result line always describes exactly what Apply would
 * attach. Entries survive form switches (re-shown when their form reopens)
 * and die on a new geometry load (every id was renumbered), on successful
 * attach, or never — there is no other consumer, so nothing else can orphan
 * one. The selection-equality check at attach time is what keeps a staged
 * query from ever naming faces the user has since deselected.
 */
interface PendingOpQuery {
  form: PanelOpId;
  field: string;
  query: SelectorQuery;
  kind: string;
  entityIds: string[];
  summary: string;
}
let pendingOpQueries: PendingOpQuery[] = [];

/** In-flight synthesize request: the latch plus the form/field/ids context
 * the reply needs to stage against. Single-flight (the panel disables its
 * button while busy); a second click can't start until the first lands. */
let selectorSynthesizeRequest: { id: string; form: PanelOpId; field: string; ids: string[] } | null = null;
/** In-flight Copy-reference synthesize round trips, by requestId; settle with [] on error or timeout. */
const referenceSynthesizeWaiters = new Map<string, (results: import("../protocol").SelectorSynthesizeResultEntry[]) => void>();
function requestReferenceQueries(op: number, role: string, entityIds: string[]): Promise<import("../protocol").SelectorSynthesizeResultEntry[]> {
  return new Promise((resolve) => {
    const requestId = `ref-${Date.now()}-${Math.random()}`;
    const timer = setTimeout(() => { referenceSynthesizeWaiters.delete(requestId); resolve([]); }, 15000);
    referenceSynthesizeWaiters.set(requestId, (results) => { clearTimeout(timer); resolve(results); });
    post({ type: "selectorSynthesizeRequest", requestId, op, role, entityIds: entityIds.slice(0, 25) });
  });
}

/**
 * The operand field + current ids the open form's query row would pin, read
 * from the live selection through the same mapping `buildOpForPanelCore`
 * uses — so the row can never disagree with Apply about which field a pick
 * lands in. Face operands only (`synthesizeSelector`'s universe is
 * `faceFilterableFacts`; an edge pick induces nothing, so the row refuses it
 * up front instead of paying a doomed host round trip). Exactly one face:
 * joint multi-entity induction doesn't exist yet, and attaching a singleton
 * query over a wider pick would silently narrow the operand.
 */
function querySourceForForm(id: PanelOpId): { field: string; ids: string[] } | { error: string } {
  const selFaces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
  const selEdges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);
  switch (id) {
    case "extrude":
    case "revolve": {
      const profile = profileOperandFromSelection(selFaces, selEdges);
      if ("error" in profile) return { error: `${profile.error} before pinning a query.` };
      if ("profile" in profile.operand) return { field: "profile", ids: [profile.operand.profile] };
      return { error: "Edge profiles can't be pinned — stored queries name faces only. Select a face profile (Surf mode)." };
    }
    case "shell":
    case "draft": {
      const field = id === "shell" ? "openingFaces" : "faces";
      if (selFaces.length === 0) return { error: `Select a face (Surf mode) before pinning a query for ${field}.` };
      if (selFaces.length > 1) return { error: `Select exactly one face to pin — joint multi-entity induction doesn't exist yet, and a singleton query over a wider pick would silently narrow the operand.` };
      return { field, ids: selFaces };
    }
    default:
      return { error: `The ${id} form has no pinnable operand.` };
  }
}

/** Compact one-line rendering of an induced query for the panel row. */
function describeFaceFilter(filter: FacePredicate | FacePredicate[]): string {
  const leaves = Array.isArray(filter) ? filter : [filter];
  return leaves.map((leaf) => {
    switch (leaf.kind) {
      case "planar": return "planar";
      case "surfaceType": return leaf.type;
      case "normal": return `normal [${leaf.dir.join(", ")}]`;
      case "areaGte": return `area ≥ ${leaf.value}`;
      case "areaLte": return `area ≤ ${leaf.value}`;
    }
  }).join(" + ");
}

function describeSelectorQuery(query: SelectorQuery): string {
  const s = query.source;
  if (s.kind === "scene") {
    const bits: string[] = [];
    if (s.filter) bits.push(describeFaceFilter(s.filter));
    if (s.rank) bits.push(`${s.rank.order} area ×${s.rank.n}`);
    return `scene-wide${bits.length > 0 ? ` (${bits.join(" + ")})` : ""}`;
  }
  let text = `op ${s.op} ${s.role}`;
  if (s.filter) text += ` + ${describeFaceFilter(s.filter)}`;
  if (s.rank) text += ` + ${s.rank.order} area ×${s.rank.n}`;
  return text;
}

/**
 * Attaches staged queries to a freshly-resolved op — the single choke point
 * both Apply and the live preview flow through (called from `buildOpForPanel`,
 * never directly). A staged entry attaches only when its form matches AND the
 * field's CURRENT ids still equal the synthesized set; anything else is
 * reported, never silently dropped or silently attached to moved-on ids.
 * Consuming (removing attached entries) is the Apply shells' job via
 * `pushResolvedOp` — preview must never consume what Apply hasn't committed.
 */
function attachPendingQueries(id: PanelOpId, op: EditOp): { attached: string[]; notes: string[] } {
  const attached: string[] = [];
  const notes: string[] = [];
  for (const q of pendingOpQueries) {
    if (q.form !== id) continue;
    const src = querySourceForForm(id);
    if ("error" in src || src.field !== q.field || src.ids.length !== q.entityIds.length || !src.ids.every((v) => q.entityIds.includes(v))) {
      notes.push(`Saved query for '${q.field}' (${q.entityIds.join(", ")}) not attached — the selection changed since synthesis. Re-synthesize or reselect.`);
      continue;
    }
    const target = op as unknown as Record<string, unknown>;
    const queries = { ...((target.targetQueries as Record<string, unknown> | undefined) ?? {}) };
    const kinds = { ...((target.targetQueryKinds as Record<string, unknown> | undefined) ?? {}) };
    queries[q.field] = q.query;
    kinds[q.field] = q.kind;
    target.targetQueries = queries;
    target.targetQueryKinds = kinds;
    attached.push(q.field);
  }
  return { attached, notes };
}

// ── Lower command bar (roadmap "Lower command bar") ──────────────────────────
// Typed edit commands share the panel's commit tail: the same validateEditOp
// gate (inside CommandBar), the same layer-lock refusal, the same preview
// cancellation, and the same editsModel.push — so a typed op and a
// panel-built op are indistinguishable once pushed. Panel-built ops echo back
// into the bar through EditsModel.onPush (everything that pushes, including
// macros, lands there), except while the bar itself is committing.
let commandBarCommitting = false;
/** Index of the op the bar just pushed, so a graceful skip on the next replay can be reported on the bar. */
let commandBarWatchIndex: number | null = null;

function commandBarSelection(): SelectionIds {
  const out: SelectionIds = { solid: [], face: [], edge: [], point: [] };
  for (const e of selection.list()) {
    if (e.entityType === "volume") out.solid.push(e.entityId);
    else if (e.entityType === "surface") out.face.push(e.entityId);
    else if (e.entityType === "line") out.edge.push(e.entityId);
    else if (e.entityType === "point") out.point.push(e.entityId);
  }
  return out;
}

/** Entity ids in the displayed model, read fresh off the scene's tags (so there is no stale cache to reset). */
function commandBarInventory(): SelectionIds {
  const inv: SelectionIds = { solid: [], face: [], edge: [], point: [] };
  const model = viewer.getModel();
  if (!model) return inv;
  const seen = new Set<string>();
  model.traverse((o) => {
    const ud = o.userData as { groupId?: string; entityType?: string; entityId?: string };
    if (typeof ud.groupId === "string" && !seen.has("g" + ud.groupId)) { seen.add("g" + ud.groupId); inv.solid.push(ud.groupId); }
    if (typeof ud.entityId !== "string" || seen.has(ud.entityId)) return;
    seen.add(ud.entityId);
    if (ud.entityType === "surface") inv.face.push(ud.entityId);
    else if (ud.entityType === "line") inv.edge.push(ud.entityId);
    else if (ud.entityType === "point") inv.point.push(ud.entityId);
  });
  const num = (id: string) => Number(id.replace(/\D+/g, "")) || 0;
  for (const k of ["solid", "face", "edge", "point"] as const) inv[k].sort((a, b) => num(a) - num(b));
  return inv;
}

function commandBarCommit(op: EditOp, row: CommandRow): string | null {
  const locked = lockedOperandForOp(op, layersModel.list());
  if (locked) return `${locked.id} is on locked layer "${locked.layerName}" (${locked.layerId}) — unlock the layer to use it as an edit operand.`;
  if (row.panelId === "translate" || row.panelId === "rotate" || row.panelId === "scale") cancelGizmoPreview();
  cancelOpPreview();
  commandBarCommitting = true;
  try { editsModel.push(op); } finally { commandBarCommitting = false; }
  commandBarWatchIndex = editsModel.size - 1;
  setStatus("");
  return null;
}

/** Applies a body's ids to the live selection where the displayed model confirms them (so the opened form's operands light up). */
function selectBodyIds(body: Record<string, unknown>): void {
  const ids: string[] = [];
  const collect = (v: unknown): void => {
    if (typeof v === "string") ids.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
  };
  Object.values(body).forEach(collect);
  let changed = false;
  for (const id of ids) {
    const type = /^solid-\d+$|^node-\d+$/.test(id) ? "volume" : /^face-\d+$|\/face-\d+$/.test(id) ? "surface" : /^edge-\d+$/.test(id) ? "line" : /^point-\d+$/.test(id) ? "point" : null;
    if (type && viewer.hasEntity(type, id)) { selection.add({ entityType: type, entityId: id }); changed = true; }
  }
  if (changed) renderHighlight();
}

const commandBar = new CommandBar(document.getElementById("cmdbar")!, {
  getSelection: commandBarSelection,
  getInventory: commandBarInventory,
  sourceKind: () => sourceKind ?? "",
  commit: commandBarCommit,
  openForm: (row, body) => openEditForm(row.panelId, body, false),
});

/** Opens an op's form (expanding a collapsed Edits section first) and prefills it from `body`. Shared by the command bar and the command search. */
function openEditForm(panelId: PanelOpId, body: Record<string, unknown> | null | undefined, quiet: boolean): boolean {
  const chevron = document.querySelector<HTMLElement>("#edits-panel.collapsed #edits-header .panel-chevron");
  chevron?.click(); // an open form inside a collapsed section would be invisible
  if (!editsPanel.openOp(panelId)) return false;
  document.getElementById("edits-panel")?.dispatchEvent(new Event("show-panel", { bubbles: true }));
  if (body) {
    selectBodyIds(body);
    const { skipped } = editsPanel.prefillFromBody(body);
    if (skipped.length > 0 && !quiet) setStatus(`Form opened; these body fields were not prefilled: ${skipped.join(", ")}.`);
  }
  const firstField = document.querySelector<HTMLElement>("#edits-params input:not([disabled]), #edits-params select:not([disabled]), #edits-params button:not([disabled])");
  firstField?.focus();
  return true;
}

// ── Select by typed/pasted id list (roadmap 2.54) ────────────────────────
const resolveSelectorWaiters = new Map<string, (ids: string[] | null, error?: string) => void>();

async function resolveSelectorFromHost(query: SelectorQuery): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const requestId = `selq-${Date.now()}-${Math.random()}`;
    resolveSelectorWaiters.set(requestId, (ids, error) => (ids ? resolve(ids) : reject(new Error(error ?? "selector resolution failed"))));
    post({ type: "resolveSelectorRequest", requestId, query });
  });
}

let growAngleDeg = 20;
const selectEntitiesWaiters = new Map<
  string,
  (reply: { entityIds: string[]; warnings?: string[]; error?: string }) => void
>();

async function requestSelectEntities(
  entityId: string,
  mode: "grow" | "similar",
  maxAngleDeg?: number
): Promise<{ entityIds: string[]; warnings?: string[] }> {
  return new Promise((resolve, reject) => {
    const requestId = `sele-${Date.now()}-${Math.random()}`;
    selectEntitiesWaiters.set(requestId, (reply) => {
      if (reply.error) reject(new Error(reply.error));
      else resolve({ entityIds: reply.entityIds, warnings: reply.warnings });
    });
    post({
      type: "selectEntitiesRequest",
      requestId,
      entityId,
      mode,
      ...(maxAngleDeg !== undefined ? { maxAngleDeg } : {}),
    });
  });
}

async function selectByIdList(text: string, replace: boolean): Promise<void> {
  const model = viewer.getModel();
  if (!model) {
    setStatus("No model loaded.", true);
    return;
  }
  const { refs, invalid } = parseSelectIdList(text);
  if (refs.length === 0) {
    setStatus(
      invalid.length > 0
        ? `Unrecognized entity id(s): ${invalid.slice(0, 6).join(", ")}${invalid.length > 6 ? "…" : ""}.`
        : "Enter entity ids (e.g. face-3 face-7..12) or paste a copied reference.",
      true
    );
    return;
  }

  const currentOpCount = editsModel.list().length;
  const resolvedTargets: Array<{ entityType: EntityType; entityId: string }> = [];
  const missing: string[] = [];
  const reresolvedNotes: string[] = [];

  for (const ref of refs) {
    const needsReResolve =
      !!ref.query &&
      sourceKind === "brep" &&
      ((ref.opCount !== undefined && ref.opCount !== currentOpCount) || !viewer.hasEntity(ref.entityType, ref.entityId));

    if (needsReResolve && ref.query) {
      try {
        const ids = await resolveSelectorFromHost(ref.query);
        if (ids.length > 0) {
          for (const id of ids) {
            const type: EntityType =
              /^solid-\d+$|^node-\d+$/.test(id) ? "volume" : /^edge-\d+$/.test(id) ? "line" : /^point-\d+$/.test(id) ? "point" : "surface";
            if (viewer.hasEntity(type, id)) resolvedTargets.push({ entityType: type, entityId: id });
            else missing.push(id);
          }
          reresolvedNotes.push(`${ref.entityId} → ${ids.join(", ")}`);
          continue;
        }
      } catch {
        // Fall through to missing if query resolution failed and positional id is gone.
      }
      missing.push(ref.entityId);
      continue;
    }

    if (viewer.hasEntity(ref.entityType, ref.entityId)) {
      resolvedTargets.push({ entityType: ref.entityType, entityId: ref.entityId });
    } else {
      missing.push(ref.entityId);
    }
  }

  // Layer lock: refuse locked-layer entities with the existing lock message.
  const lockedIds = layersModel.lockedEntityIds();
  const accepted: Array<{ entityType: EntityType; entityId: string }> = [];
  const lockedRefs: Array<{ id: string; layerName: string }> = [];
  const allLayers = layersModel.list();
  for (const t of resolvedTargets) {
    if (lockedIds.has(t.entityId)) {
      const layer = allLayers.find((l) => [...l.volumes, ...l.surfaces, ...l.lines, ...l.points].includes(t.entityId));
      lockedRefs.push({ id: t.entityId, layerName: layer?.name ?? t.entityId });
    } else {
      accepted.push(t);
    }
  }

  if (accepted.length > 0) {
    if (replace) selection.clear();
    for (const e of accepted) selection.add(e);
    renderHighlight();
  }

  const parts: string[] = [];
  if (accepted.length > 0) parts.push(`Selected ${accepted.length} ${accepted.length === 1 ? "entity" : "entities"}.`);
  if (reresolvedNotes.length > 0) parts.push(`Re-resolved: ${reresolvedNotes.slice(0, 3).join("; ")}.`);
  if (missing.length > 0) parts.push(`Unknown entity id(s): ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? "…" : ""}.`);
  if (invalid.length > 0) parts.push(`Unrecognized: ${invalid.slice(0, 6).join(", ")}${invalid.length > 6 ? "…" : ""}.`);
  if (lockedRefs.length > 0) {
    const first = lockedRefs[0];
    parts.push(`${first.id} is on locked layer "${first.layerName}" — unlock the layer to select it.`);
  }
  const hasError = accepted.length === 0 || missing.length > 0 || invalid.length > 0 || lockedRefs.length > 0;
  setStatus(parts.join(" "), hasError);
}

// Command search (Ctrl+K / "/") and the opt-in single-key commands; see commandPalette.ts.
/** False for a B-rep-only op on a mesh source — shared by the command search and the ribbon. */
const isOpAvailable = (id: PanelOpId): boolean => sourceKind === "brep" || !allCatalogEntries().find((e) => e.id === id)?.brepOnly;
const commandPalette = new CommandPalette({
  openOp: (id, body) => openEditForm(id, body ?? null, true),
  isOpAvailable,
  setStatus: (text, isError) => setStatus(text, isError ?? false),
  undo: () => performUndo(),
  redo: () => performRedo(),
  selectByIds: (input) => { void selectByIdList(input, true); },
});
commandPalette.install();
editsModel.onPush = (op) => {
  commandPalette.noteApplied(op);
  if (!commandBarCommitting) commandBar.echo(op);
};

// ── NACA sections / wings (roadmap "NACA four-digit sections and lofted wings") ──
// The dialogs validate through the same pure emitters the MCP tools share, so
// both surfaces emit byte-identical ops. Insertion is ONE pushMany (one
// replay); a one-shot pending hook consumed by the next B-rep "geometry"
// arrival selects the new edges / creates the wing Parts.
const nacaDialog = new NacaDialog({
  variableValues: () => evaluateEffective(variablesModel.list(), configurationsModel.state).values,
  isBrepSource: () => sourceKind === "brep",
  currentEdgeCount: () => lastEdgeCount,
  submitSectionOps: (ops, edgeIds, code) => {
    const firstOp = editsModel.size;
    editsModel.pushMany(ops);
    pendingNacaInsert = { kind: "section", firstOp, opCount: ops.length, edgeIds, code };
    setStatus(`Inserted NACA ${code} — rebuilding…`);
  },
  submitWingBatch: (ops, edgeSets, blunt) => {
    const firstOp = editsModel.size;
    const startEdge = lastEdgeCount;
    editsModel.pushMany(ops);
    pendingNacaInsert = { kind: "wing", firstOp, opCount: ops.length, edgeSets, blunt, startEdge };
    setStatus(`Inserted ${edgeSets.length}-station wing — rebuilding…`);
  },
  setStatus: (text, isError) => setStatus(text, isError ?? false),
});

/** Consumes {@link pendingNacaInsert} on the B-rep "geometry" arrival. Stale
 * hooks (the stack moved meanwhile) are dropped, never applied to wrong ops. */
function runPendingNacaHook(edgeCount: number): void {
  const p = pendingNacaInsert;
  if (!p) return;
  if (editsModel.size < p.firstOp + p.opCount) {
    pendingNacaInsert = null; // stale: undone or edited before geometry arrived
    return;
  }
  const slice = lastOpOutcomes?.slice(p.firstOp, p.firstOp + p.opCount) ?? [];
  pendingNacaInsert = null;
  if (slice.length < p.opCount || slice.some((o) => !o.applied)) {
    const failed = slice.find((o) => !o.applied);
    setStatus(
      `The NACA insert did not fully apply${failed?.diagnostic ? ` (${failed.kind}: ${failed.diagnostic})` : ""} — the op history marks the skipped step.`,
      true
    );
    return;
  }
  if (p.kind === "section") {
    selectBodyIds({ edges: p.edgeIds });
    setStatus(`Inserted NACA ${p.code} — ${p.edgeIds.length} sketch edges selected.`);
    return;
  }
  // Wing flow: the predicted section ids are only safe if the sections
  // landed as one contiguous run from `startEdge` (the import_svg
  // edge-count-guard precedent). The loft already proved the ids by applying,
  // but if the model somehow gained FEWER edges than the sections alone
  // contribute, the enumeration is not the append-order the prediction
  // assumes — withhold, don't guess. (The loft adds its own seam edges on
  // top, so this is a floor, never an equality.)
  const expected = p.edgeSets.flat().length;
  const gained = edgeCount - p.startEdge;
  if (gained < expected) {
    setStatus(
      `The wing sections added ${gained} edge(s), fewer than the predicted ${expected} — leaving Parts unassigned.`,
      true
    );
    return;
  }
  const loftBucket = lastOpBuckets?.find((b) => b.op === p.firstOp + p.opCount - 1 && b.kind === "loft");
  const produced = loftBucket ? [...new Set(Object.values(loftBucket.roles).flat())] : [];
  if (produced.length === 0) {
    setStatus("The wing lofted, but reported no produced faces — leaving Parts unassigned.", true);
    return;
  }
  // Normals + centres from the displayed tessellation (loft sides are
  // BSplines with no analytic normal, so EntityFacts normals stay null).
  const wanted = new Set(produced);
  const facts: WingFaceFact[] = [];
  viewer.getModel()?.traverse((o) => {
    const ud = o.userData as { entityType?: string; entityId?: string };
    if (ud.entityType !== "surface" || !ud.entityId || !wanted.has(ud.entityId)) return;
    const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position");
    const idx = geo.getIndex();
    if (!pos || !idx) return;
    const positions = pos.array as ArrayLike<number>;
    const indices = idx.array as ArrayLike<number>;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }
    facts.push({
      id: ud.entityId,
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      normal: averageFaceNormal(positions, indices),
      area: 0,
    });
  });
  const classified = classifyWingFaces(
    produced.map((id) => facts.find((f) => f.id === id)).filter((f): f is WingFaceFact => !!f),
    p.blunt
  );
  const notes: string[] = [...classified.warnings];
  if (partsModel.size === 0 && classified.parts.length > 0) {
    partsModel.createMany(classified.parts.map((part, i) => ({ name: part.name, color: PALETTE[i % PALETTE.length], surfaces: part.surfaces })));
  } else if (partsModel.size > 0) {
    notes.push(`Kept the existing ${partsModel.size} Part(s) — wing Parts are only auto-created into an empty Parts list.`);
  }
  if (classified.unclassified.length > 0) notes.push(`Left unassigned: ${classified.unclassified.join(", ")}.`);
  const names = classified.parts.map((part) => part.name).join(", ");
  setStatus(`Inserted ${p.edgeSets.length}-station wing${names ? ` — Parts: ${names}` : ""}.${notes.length > 0 ? ` ${notes.join(" ")}` : ""}`, notes.length > 0);
}

/** After a replay: report a graceful skip of the op the bar just pushed (a typed op must never fail silently). */
function reportCommandBarOutcome(): void {
  if (commandBarWatchIndex === null || !lastOpOutcomes) return;
  const outcome = lastOpOutcomes[commandBarWatchIndex];
  if (!outcome) return;
  commandBarWatchIndex = null;
  if (!outcome.applied) commandBar.showMessage(`${outcome.kind} was skipped: ${outcome.diagnostic ?? "it changed nothing"}${outcome.hint ? ` — ${outcome.hint}` : ""}`, true);
}

/**
 * The single op-stack commit every Apply shell uses instead of touching
 * `editsModel` directly: pushes, consumes attached staged queries (only the
 * ones this op actually carried — a second staged field for the same form
 * stays live), and surfaces a dormant-query note instead of a blank "Saved".
 */
function pushResolvedOp(form: PanelOpId, resolved: { op?: EditOp; attachedQueryFields?: string[]; queryNote?: string }): void {
  if (!resolved.op) return; // callers surface `error` first; defensive
  editsModel.push(resolved.op);
  if (resolved.attachedQueryFields && resolved.attachedQueryFields.length > 0) {
    const carried = new Set(resolved.attachedQueryFields);
    pendingOpQueries = pendingOpQueries.filter((q) => q.form !== form || !carried.has(q.field));
  }
  // A dormant-query note is a warning (the staged reference was NOT
  // attached), never a silent blank status — same error styling the preview
  // path uses for it.
  if (resolved.queryNote) setStatus(resolved.queryNote, true);
  else setStatus("");
}

/**
 * THE single draft→EditOp mapping, shared verbatim by every Apply button AND
 * by the live preview — the structural guarantee that a preview can never
 * disagree with what Apply would commit (same guards, same field reads, same
 * construction). Each Apply callback below is a thin shell around this:
 * resolve → surface the error → push. Returns `{error}` (never throws) when
 * an operand selection is missing/invalid or a client-side guard fails;
 * `validateEditOp` remains the authoritative gate downstream either way.
 *
 * `attachedQueryFields` names staged operand queries actually attached (their
 * selection still matched); `queryNote` names staged ones skipped because the
 * selection moved on since synthesis — surfaced by both Apply and preview so
 * a dormant query is never silent.
 */
function buildOpForPanel(id: PanelOpId, rawDraft: Record<string, unknown>): { op?: EditOp; error?: string; attachedQueryFields?: string[]; queryNote?: string } {
  const res: { op?: EditOp; error?: string; attachedQueryFields?: string[]; queryNote?: string } = buildOpForPanelCore(id, rawDraft);
  // Construction-geometry flag: the panel's generic `guide` checkbox rides
  // every guide-kind draft (see `editsPanel.applyButtonDraft`) — copied onto
  // the resolved op here so BOTH the Apply push and the live preview carry
  // it, exactly like `exprs` above.
  if (res.op && (rawDraft as Record<string, any>).guide === true && GUIDE_KINDS.has(res.op.op)) {
    (res.op as unknown as Record<string, unknown>).guide = true;
  }
  if (res.op) {
    const queries = attachPendingQueries(id, res.op);
    if (queries.attached.length > 0) res.attachedQueryFields = queries.attached;
    if (queries.notes.length > 0) res.queryNote = queries.notes.join(" ");
    // Layer lock: a locked entity refuses as an edit operand in the host and
    // the webview alike, with a named diagnostic (roadmap "Layers, distinct
    // from Parts"). Checked here — the single choke point preview and Apply
    // both flow through — so the two can never disagree.
    const locked = lockedOperandForOp(res.op, layersModel.list());
    if (locked) {
      return { error: `${locked.id} is on locked layer "${locked.layerName}" (${locked.layerId}) — unlock the layer to use it as an edit operand.` };
    }
  }
  return res;
}

function buildOpForPanelCore(id: PanelOpId, rawDraft: Record<string, unknown>): { op?: EditOp; error?: string } {
  const d = rawDraft as Record<string, any> & { exprs?: Record<string, string> };
  const withExprs = (op: EditOp): EditOp => {
    if (d.exprs && Object.keys(d.exprs).length > 0) op.exprs = d.exprs;
    return op;
  };
  // Plane-authored profile drafts (roadmap Tier 1 "Author profiles on a named
  // construction plane"): the panel fills the resolved cache and reads the
  // reference; the host re-resolves against the live plane on replay.
  const planeRefOf = (draft: Record<string, any>): Record<string, unknown> =>
    typeof draft.planeId === "string" && draft.planeId
      ? {
          planeId: draft.planeId,
          offsetU: draft.offsetU ?? 0,
          offsetV: draft.offsetV ?? 0,
          ...(draft.rotationDeg !== undefined ? { rotationDeg: draft.rotationDeg } : {}),
        }
      : {};
  const selVolumes = selectedVolumes();
  const selFaces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
  const selEdges = selection.list().filter((e) => e.entityType === "line").map((e) => e.entityId);

  switch (id) {
    // ── transforms ──
    case "translate": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before applying a transform." };
      return { op: withExprs({ op: "translate", targets: selVolumes, vec: d.vec }) };
    }
    case "rotate": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before applying a transform." };
      return { op: withExprs({ op: "rotate", targets: selVolumes, axisPoint: d.axisPoint, axisDir: d.axisDir, angleDeg: d.angleDeg }) };
    }
    case "scale": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before applying a transform." };
      return { op: withExprs({ op: "scale", targets: selVolumes, center: d.center, factors: d.factors }) };
    }
    case "mirror": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before applying a transform." };
      const op: any = { op: "mirror", targets: selVolumes, planePoint: d.planePoint, planeNormal: d.planeNormal };
      if (d.planeId) op.planeId = d.planeId;
      return { op: withExprs(op) };
    }

    // ── booleans (A captured via Set A, B = live Vol selection) ──
    case "booleanUnion":
    case "booleanSubtract":
    case "booleanIntersect": {
      const kind = id === "booleanUnion" ? "union" : id === "booleanSubtract" ? "subtract" : "intersect";
      if (booleanA.length === 0) return { error: "Set operand A first (select volumes → Set A)." };
      if (selVolumes.length === 0) return { error: "Select operand B volumes before applying." };
      if (selVolumes.some((v) => booleanA.includes(v))) return { error: "Operands A and B must be different volumes." };
      return { op: { op: "boolean", kind, a: booleanA, b: selVolumes } };
    }

    // ── refine ──
    case "fillet":
    case "chamfer": {
      if (selEdges.length === 0) return { error: `Select one or more edges (Line mode) before applying a ${id}.` };
      if (d.amount <= 0) return { error: "Enter a positive radius / setback." };
      if (id === "fillet" && d.amount2 !== undefined && !(d.amount2 > 0)) return { error: "Enter a positive end radius, or leave it blank for a constant fillet." };
      const op: EditOp = id === "fillet"
        ? { op: "fillet", edges: selEdges, radius: d.amount, ...(d.amount2 !== undefined ? { radius2: d.amount2 } : {}) }
        : { op: "chamfer", edges: selEdges, distance: d.amount };
      if (d.exprs?.amount) op.exprs = { [id === "fillet" ? "radius" : "distance"]: d.exprs.amount };
      if (id === "fillet" && d.exprs?.amount2 && d.amount2 !== undefined) op.exprs = { ...op.exprs, radius2: d.exprs.amount2 };
      return { op };
    }

    // ── feature modeling ──
    case "extrude": {
      const profile = profileOperandFromSelection(selFaces, selEdges);
      if ("error" in profile) return { error: `${profile.error} to extrude.` };
      const pick = pickOf(d);
      if ("pickError" in pick) return { error: pick.pickError };
      if (extrudeTerminator) {
        if (!/^face-\d+$/.test(extrudeTerminator)) return { error: "Captured terminator is not a face id — clear and re-capture it." };
        if (guideEntityIds.has(extrudeTerminator)) return { error: `${extrudeTerminator} is guide (construction) geometry — guides are excluded from extrude terminators.` };
        return { op: withExprs({ op: "extrude", ...profile.operand, dir: d.dir, upToFace: extrudeTerminator, ...thinOf(d), ...pick }) };
      }
      if (d.symmetric && d.length2) return { error: "Choose Symmetric or a Back length, not both." };
      const sides = d.symmetric ? { symmetric: true } : d.length2 ? { length2: d.length2 } : {};
      return { op: withExprs({ op: "extrude", ...profile.operand, dir: d.dir, length: d.length, ...sides, ...(d.taperDeg ? { taperDeg: d.taperDeg } : {}), ...thinOf(d), ...pick }) };
    }
    case "revolve": {
      const profile = profileOperandFromSelection(selFaces, selEdges);
      if ("error" in profile) return { error: `${profile.error} to revolve.` };
      const pick = pickOf(d);
      if ("pickError" in pick) return { error: pick.pickError };
      return { op: withExprs({ op: "revolve", ...profile.operand, axisPoint: d.axisPoint, axisDir: d.axisDir, angleDeg: d.angleDeg, ...thinOf(d), ...pick }) };
    }
    case "sweep": {
      // With a path captured, the rest of the selection is free to be an edge
      // profile; without one, the single selected edge is the path, as before.
      const path = sweepPath ?? selEdges.slice(0, 1);
      if (path.length === 0) return { error: "Select a path edge (Line mode) for sweep." };
      const guide = path.find((e) => guideEntityIds.has(e));
      if (guide) return { error: `${guide} is guide (construction) geometry — guides are excluded from sweep paths.` };
      const profileEdges = selEdges.filter((e) => !path.includes(e));
      const profile = profileOperandFromSelection(selFaces, sweepPath ? profileEdges : []);
      if ("error" in profile) return { error: `${profile.error} to sweep.` };
      const pick = pickOf(d);
      if ("pickError" in pick) return { error: pick.pickError };
      return { op: withExprs({ op: "sweep", ...profile.operand, path: path[0], ...(path.length > 1 ? { pathMore: path.slice(1) } : {}), ...thinOf(d), ...pick }) };
    }
    case "rib": {
      if (!ribTerminator) return { error: "Capture a terminator face (Set terminator) before building a rib — a rib has no length to fall back on." };
      if (!/^face-\d+$/.test(ribTerminator)) return { error: "Captured terminator is not a face id — clear and re-capture it." };
      if (guideEntityIds.has(ribTerminator)) return { error: `${ribTerminator} is guide (construction) geometry — guides are excluded from rib terminators.` };
      if (selEdges.length === 0) return { error: "Select spine edges (Line mode) before building a rib." };
      const ribGuide = selEdges.find((e) => guideEntityIds.has(e));
      if (ribGuide) return { error: `${ribGuide} is guide (construction) geometry — guides are excluded from rib spines.` };
      if (d.thin === undefined || !Number.isFinite(d.thin) || d.thin <= 0) return { error: "Set a Wall thickness greater than 0 — a rib without thickness encloses nothing." };
      const thin = d.thin as number;
      return {
        op: withExprs({
          op: "rib",
          spineEdges: selEdges,
          dir: d.dir,
          thin,
          ...(d.thinOuter !== undefined ? { thinOuter: d.thinOuter } : {}),
          upTo: ribTerminator,
          ...(Number.isFinite(d.blendRadius) ? { blendRadius: d.blendRadius } : {}),
        }),
      };
    }
    case "wrap": {
      if (selFaces.length === 0) return { error: "Select the flat sketch face to develop (Surf mode)." };
      const profile = selFaces[0];
      if (guideEntityIds.has(profile)) return { error: `${profile} is guide (construction) geometry — guides are excluded from wrap profiles.` };
      const target = d.target === "cone" ? "cone" : "cylinder";
      if (!d.axisDir.some((v: number) => v !== 0)) return { error: "Axis must be non-zero." };
      if (!(d.radius > 0)) return { error: "Radius must be positive." };
      if (!(d.thickness > 0)) return { error: "Thickness must be positive." };
      const wrap: any = {
        op: "wrap", profile, target,
        axisPoint: d.axisPoint, axisDir: d.axisDir, radius: d.radius, thickness: d.thickness,
        variant: d.variant,
      };
      if (target === "cone") {
        if (!(d.halfAngleDeg > 0) || d.halfAngleDeg >= 90) return { error: "Half-angle must be between 0° and 90° (cone only)." };
        wrap.halfAngleDeg = d.halfAngleDeg;
      } else if (d.halfAngleDeg !== 0) {
        return { error: "Half-angle applies to cones only — switch Target to cone, or reset it to 0." };
      }
      if (d.variant !== "standalone") {
        if (d.variant !== "emboss" && d.variant !== "engrave") return { error: "Combine must be standalone, emboss, or engrave." };
        if (selVolumes.length === 0) return { error: "Select target volumes (Vol mode) to emboss into / engrave out of — or pick Standalone." };
        wrap.targets = selVolumes;
      }
      return { op: withExprs(wrap) };
    }
    case "frameMembers": {
      if (selEdges.length === 0) return { error: "Select one or more skeleton edges (Line mode) to build the frame from." };
      const guideEdge = selEdges.find((e) => guideEntityIds.has(e));
      if (guideEdge) return { error: `${guideEdge} is guide (construction) geometry — guides are excluded from frame skeletons.` };
      const joints = d.hinges ? selection.list().filter((e) => e.entityType === "point").map((e) => e.entityId) : [];
      if (d.hinges && joints.length === 0) return { error: "Select the joints to hinge as well (Point mode), or set Hinges to None." };
      return {
        op: withExprs({
          op: "frameMembers", edgeIds: selEdges, profile: d.profile,
          ...(d.angleDeg ? { angleDeg: d.angleDeg } : {}),
          ...(d.corner ? { corner: d.corner } : {}),
          ...(d.throughFirst ? { throughFirst: true } : {}),
          ...(d.fitEnds ? { fitEnds: true } : {}),
          ...(joints.length ? { hinges: joints } : {}),
          ...(joints.length && d.hinges !== "both" ? { hingeAxis: d.hinges } : {}),
        }),
      };
    }
    case "loft": {
      // Smoothing is orthogonal to section sourcing — read once, applied to
      // every loft shape below (captured sections, live selection, thin or
      // plain alike), since it flows into the shared loftWires choke point.
      const smoothing = d.smoothing === true ? { smoothing: true as const } : {};
      // A captured rail steers whichever section source applies — same single
      // choke point so preview ≡ Apply.
      const rail: { guides?: string[]; error?: string } = {};
      if (loftRail.length > 0) {
        const g = loftRail.find((id) => guideEntityIds.has(id));
        if (g) return { error: `${g} is guide (construction) geometry — guides are excluded from loft rails.` };
        rail.guides = [...loftRail];
      }
      const takeoff: { takeoff?: { startDeg?: number; endDeg?: number } } = {};
      if (d.takeoff && (d.takeoff.startDeg !== undefined || d.takeoff.endDeg !== undefined)) {
        for (const [nm, v] of [["start", d.takeoff.startDeg], ["end", d.takeoff.endDeg]] as Array<[string, number | undefined]>) {
          if (v !== undefined && !(Number.isFinite(v) && v > 0 && v < 90)) {
            return { error: `Loft takeoff ${nm} angle must be between 0 and 90 degrees (exclusive).` };
          }
        }
        if (rail.guides) return { error: "Loft takeoff cannot combine with a guide rail — drop one of the two." };
        if (d.thin !== undefined) return { error: "Loft takeoff cannot combine with thin — drop one of the two." };
        takeoff.takeoff = d.takeoff;
      }
      if (loftSections.length > 0) {
        if (loftSections.length < 2) return { error: "Capture at least 2 loft sections (Add section)." };
        const guide = loftSections.flatMap((s) => s.ids).find((id) => guideEntityIds.has(id));
        if (guide) return { error: `${guide} is guide (construction) geometry — guides are excluded from loft profiles.` };
        if (loftSections.every((s) => s.kind === "face")) {
          return { op: withExprs({ op: "loft", profiles: loftSections.map((s) => s.ids[0]), ...smoothing, ...thinOf(d), ...rail, ...takeoff }) };
        }
        if (loftSections.every((s) => s.kind === "edges")) {
          return { op: withExprs({ op: "loft", profileEdgeSets: loftSections.map((s) => s.ids), ...smoothing, ...thinOf(d), ...rail, ...takeoff }) };
        }
        return { error: "Loft sections must be all faces or all edge wires — clear and re-capture." };
      }
      if (selFaces.length < 2) return { error: "Select 2+ profile faces (Surf mode) to loft, or capture sections one at a time." };
      if (selFaces.some((f) => guideEntityIds.has(f))) return { error: "Guide (construction) faces are excluded from loft profiles." };
      return { op: withExprs({ op: "loft", profiles: selFaces, ...smoothing, ...thinOf(d), ...rail, ...takeoff }) };
    }

    // ── assembly ──
    case "mate":
      if (selFaces.length < 2) return { error: "Select two faces (Surf mode): face A first, then face B, to mate." };
      return { op: { op: "mate", faceA: selFaces[0], faceB: selFaces[1] } };
    case "align":
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before aligning." };
      return { op: withExprs({ op: "align", targets: selVolumes, axis: d.axis, extent: d.extent, to: d.to }) };
    case "patternPoints": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before patterning." };
      if (d.points.length === 0) return { error: "Add at least one point, as coordinates or as an id such as point-3." };
      const bad = d.points.find((p: unknown) => typeof p === "string" && !/^point-\d+$/.test(p));
      if (bad) return { error: `"${bad}" is not a point id (expected point-N).` };
      return { op: withExprs({ op: "patternPoints", targets: selVolumes, base: d.base, points: d.points }) };
    }
    case "patternPath": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before patterning." };
      if (selEdges.length === 0) return { error: "Select the path edges (Line mode) before patterning." };
      const bySpacing = d.spacing > 0;
      if (!bySpacing && !(Number.isInteger(d.count) && d.count >= 2)) return { error: "Count must be a whole number of 2 or more." };
      return { op: withExprs({ op: "patternPath", targets: selVolumes, pathEdges: selEdges, ...(bySpacing ? { spacing: d.spacing } : { count: d.count }), ...(d.align ? { align: true } : {}) }) };
    }
    case "patternLinear":
    case "patternCircular": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) before patterning." };
      if (!Number.isInteger(d.count) || d.count < 2) return { error: "Count must be an integer ≥ 2." };
      if (id === "patternLinear") {
        if (!d.direction.some((v: number) => v !== 0)) return { error: "Direction must be non-zero." };
        if (d.spacing === 0) return { error: "Spacing must be non-zero." };
        return { op: withExprs({ op: "patternLinear", targets: selVolumes, direction: d.direction, spacing: d.spacing, count: d.count }) };
      }
      if (!d.axisDir.some((v: number) => v !== 0)) return { error: "Axis must be non-zero." };
      return { op: withExprs({ op: "patternCircular", targets: selVolumes, axisPoint: d.axisPoint, axisDir: d.axisDir, angleDeg: d.angleDeg, count: d.count }) };
    }

    // ── modify ──
    case "shell": {
      if (selFaces.length === 0) return { error: "Select the opening face(s) (Surf mode) before shelling." };
      if (d.thickness === 0) return { error: "Thickness must be non-zero." };
      return { op: withExprs({ op: "shell", thickness: d.thickness, openingFaces: selFaces }) };
    }
    case "draft": {
      if (selFaces.length === 0) return { error: "Select the face(s) to draft (Surf mode)." };
      if (!d.angleDeg || d.angleDeg <= 0 || d.angleDeg >= 90) return { error: "Draft angle must be between 0° and 90°." };
      const draft: any = { op: "draft", faces: selFaces, angleDeg: d.angleDeg };
      if (d.planeId) { draft.planeId = d.planeId; draft.planePoint = d.planePoint as Vec3; draft.planeNormal = d.planeNormal as Vec3; }
      else if (d.planePoint && d.planeNormal) { draft.planePoint = d.planePoint as Vec3; draft.planeNormal = d.planeNormal as Vec3; }
      return { op: withExprs(draft) };
    }
    case "defeature": {
      if (selFaces.length === 0) return { error: "Select the face(s) to defeature (Surf mode)." };
      return { op: withExprs({ op: "defeature", faces: selFaces }) };
    }
    case "unifySameDomain":
      return { op: { op: "unifySameDomain" } };
    case "deleteSolids":
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) to delete." };
      return { op: { op: "deleteSolids", targets: selVolumes } };
    case "midSurface":
      return { op: { op: "midSurface" } };
    case "splitByPlane": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) to split." };
      if (d.extendFace) {
        return { op: withExprs({ op: "splitByPlane", targets: selVolumes, extendFace: d.extendFace, keep: d.keep }) };
      }
      if (d.extrudeEdges) {
        if (selEdges.length === 0) return { error: "Select one or more straight edges (Line mode) to extrude into the curtain." };
        const guideEdge = selEdges.find((e) => guideEntityIds.has(e));
        if (guideEdge) return { error: `${guideEdge} is guide (construction) geometry — guides are excluded from curtain edges.` };
        return { op: withExprs({ op: "splitByPlane", targets: selVolumes, extrudeEdges: { edgeIds: selEdges, dir: d.extrudeEdges.dir }, keep: d.keep }) };
      }
      if (!d.planeId && !d.planeNormal.some((v: number) => v !== 0)) return { error: "Plane normal must be non-zero." };
      const op: any = { op: "splitByPlane", targets: selVolumes, planePoint: d.planePoint, planeNormal: d.planeNormal, keep: d.keep };
      if (d.planeId) op.planeId = d.planeId;
      return { op: withExprs(op) };
    }
    case "splitFace": {
      if (selFaces.length !== 1) return { error: "Select exactly one face (Surf mode) to split." };
      if (selEdges.length > 0) return { op: withExprs({ op: "splitFace", face: selFaces[0], edgeIds: selEdges }) };
      if (!d.p1 || !d.p2 || (d.p1.every((v: number) => v === 0) && d.p2.every((v: number) => v === 0))) {
        return { error: "Select one or more splitting edges (Line mode), or enter two distinct points P1 and P2 on the face." };
      }
      if (d.p1.every((v: number, i: number) => v === d.p2[i])) return { error: "P1 and P2 must be distinct points." };
      return { op: withExprs({ op: "splitFace", face: selFaces[0], points: [d.p1, d.p2] }) };
    }
    case "addFaceArea": {
      if (selFaces.length !== 1) return { error: "Select exactly one flat face (Surf mode) for the area." };
      const base = { op: "addFaceArea" as const, face: selFaces[0]!, shape: d.shape };
      if (d.shape === "polygon") return d.points.length < 3 ? { error: "A polygon needs at least three corners." } : { op: withExprs({ ...base, points: d.points }) };
      if (d.shape === "circle") return d.radius > 0 ? { op: withExprs({ ...base, center: d.center, radius: d.radius }) } : { error: "Radius must be positive." };
      if (!(d.width > 0) || !(d.height > 0)) return { error: "Width and height must be positive." };
      return { op: withExprs({ ...base, center: d.center, width: d.width, height: d.height, ...(d.direction.some((v: number) => v !== 0) ? { direction: d.direction } : {}) }) };
    }
    case "section": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) to section." };
      if (!d.planeId && !d.planeNormal.some((v: number) => v !== 0)) return { error: "Plane normal must be non-zero." };
      const op: any = { op: "section", targets: selVolumes, planePoint: d.planePoint, planeNormal: d.planeNormal };
      if (d.planeId) op.planeId = d.planeId;
      return { op: withExprs(op) };
    }
    case "drill": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) to drill through." };
      const profile = profileOperandFromSelection(selFaces, selEdges);
      if ("error" in profile) return { error: `${profile.error} to drill.` };
      const pick = pickOf(d);
      if ("pickError" in pick) return { error: pick.pickError };
      return { op: withExprs({ op: "drill", targets: selVolumes, ...profile.operand, dir: d.dir, ...(d.upToFace ? { upToFace: d.upToFace } : { length: d.length }), ...pick }) };
    }

    // ── holes ──
    case "addHole":
    case "addCounterboreHole":
    case "addCountersinkHole": {
      if (selVolumes.length === 0) return { error: "Select one or more volumes (Vol mode) to cut the hole into." };
      if (d.radius <= 0 || d.depth <= 0) return { error: "Radius and depth must be positive." };
      if (id === "addCounterboreHole") {
        if (d.cbRadius <= d.radius) return { error: "Counterbore radius must exceed the hole radius." };
        if (d.cbDepth <= 0 || d.cbDepth >= d.depth) return { error: "Counterbore depth must satisfy 0 < depth < hole depth." };
        return { op: withExprs({ op: id, targets: selVolumes, position: d.position, axis: d.axis, radius: d.radius, depth: d.depth, cbRadius: d.cbRadius, cbDepth: d.cbDepth }) };
      }
      if (id === "addCountersinkHole") {
        if (d.csRadius <= d.radius) return { error: "Countersink radius must exceed the hole radius." };
        if (d.csAngleDeg <= 0 || d.csAngleDeg >= 180) return { error: "Countersink angle must be between 0° and 180°." };
        return { op: withExprs({ op: id, targets: selVolumes, position: d.position, axis: d.axis, radius: d.radius, depth: d.depth, csRadius: d.csRadius, csAngleDeg: d.csAngleDeg }) };
      }
      return { op: withExprs({ op: id, targets: selVolumes, position: d.position, axis: d.axis, radius: d.radius, depth: d.depth }) };
    }

    // ── 2D profiles ──
    // Plane-authored drafts carry `planeId` + offsets/rotation alongside the
    // resolved cache (the panel fills it from the picked plane); the host
    // re-resolves against the live plane on replay, so preview ≡ Apply.
    case "addCircleProfile":
      if (d.radius <= 0) return { error: "Circle radius must be positive." };
      if (coreProblem(d as Division)) return { error: `Core must be between ${CORE_MIN} and ${CORE_MAX}.` };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, radius: d.radius, ...divisionOf(d as Division), ...planeRefOf(d) }) };
    case "addRectangleProfile":
      if (d.width <= 0 || d.height <= 0) return { error: "Width and height must be positive." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, width: d.width, height: d.height, ...planeRefOf(d) }) };
    case "addPolygonProfile":
      if (d.radius <= 0) return { error: "Radius must be positive." };
      if (!Number.isInteger(d.sides) || d.sides < 3) return { error: "Sides must be an integer ≥ 3." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, radius: d.radius, sides: d.sides, ...planeRefOf(d) }) };
    case "addEllipseProfile":
      if (d.radiusX <= 0 || d.radiusY <= 0) return { error: "Both radii must be positive." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, radiusX: d.radiusX, radiusY: d.radiusY }) };
    case "addRoundedRectangleProfile":
      if (d.width <= 0 || d.height <= 0) return { error: "Width and height must be positive." };
      if (d.cornerRadius <= 0 || 2 * d.cornerRadius >= Math.min(d.width, d.height)) return { error: "Corner radius must satisfy 0 < 2·r < min(width, height)." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, width: d.width, height: d.height, cornerRadius: d.cornerRadius }) };
    case "addSlotProfile":
      if (d.width <= 0 || d.length <= d.width) return { error: "Slot needs length > width > 0." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, length: d.length, width: d.width }) };
    case "addTrapezoidProfile":
      if (d.bottomWidth <= 0 || d.topWidth <= 0 || d.height <= 0) return { error: "Trapezoid widths and height must be positive." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, bottomWidth: d.bottomWidth, topWidth: d.topWidth, height: d.height }) };

    // ── wireframe curves/points ──
    case "addPoint":
      return { op: withExprs({ op: id, position: d.position }) };
    case "addLine":
      if (d.start.every((v: number, i: number) => v === d.end[i])) return { error: "Start and end must differ." };
      return { op: withExprs({ op: id, start: d.start, end: d.end, ...pointRefsOf(d) }) };
    case "addArc":
      if (d.radius <= 0) return { error: "Arc radius must be positive." };
      if (d.startAngleDeg === d.endAngleDeg) return { error: "Start and end angle must differ." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, radius: d.radius, startAngleDeg: d.startAngleDeg, endAngleDeg: d.endAngleDeg, ...pointRefsOf(d) }) };
    case "addPolyline": {
      const min = d.closed ? 3 : 2;
      if (d.points.length < min) return { error: `A ${d.closed ? "closed " : ""}polyline needs ${min}+ points.` };
      if (hasRepeatedConsecutive(d.points)) return { error: "Consecutive points must differ." };
      return { op: withExprs({ op: id, points: d.points, closed: d.closed, ...pointRefsOf(d) }) };
    }
    case "addThreePointArc": {
      const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
      if (same(d.p1, d.p2) || same(d.p2, d.p3) || same(d.p1, d.p3)) return { error: "The three points must be distinct." };
      return { op: withExprs({ op: id, p1: d.p1, p2: d.p2, p3: d.p3, ...pointRefsOf(d) }) };
    }
    case "addSpline":
      if (d.points.length < 2) return { error: "A spline needs 2+ points." };
      if (hasRepeatedConsecutive(d.points)) return { error: "Consecutive points must differ." };
      return { op: withExprs({ op: id, points: d.points, ...pointRefsOf(d) }) };
    case "addBezier":
      if (d.controlPoints.length < 2) return { error: "A Bézier needs 2+ control points." };
      return { op: withExprs({ op: id, controlPoints: d.controlPoints, ...pointRefsOf(d) }) };
    case "addEllipseArc":
      if (d.radiusX <= 0 || d.radiusY <= 0) return { error: "Both radii must be positive." };
      if (!nonParallel(d.normal, d.up)) return { error: "Up must not be parallel to Normal." };
      if (d.startAngleDeg === d.endAngleDeg) return { error: "Start and end angle must differ." };
      return { op: withExprs({ op: id, center: d.center, normal: d.normal, up: d.up, radiusX: d.radiusX, radiusY: d.radiusY, startAngleDeg: d.startAngleDeg, endAngleDeg: d.endAngleDeg, ...pointRefsOf(d) }) };
    case "addParametricCurve": {
      if (!d.x || !d.y) return { error: "Enter x(s) and y(s) expressions." };
      if (!(d.sMax > d.sMin)) return { error: "s max must exceed s min." };
      if (!Number.isInteger(d.samples) || d.samples < 2 || d.samples > 2000) return { error: "Samples must be a whole number from 2 to 2000." };
      if (d.close && d.samples < 3) return { error: "Closing a curve needs 3+ samples." };
      if (d.close && d.guide) return { error: "A closed curve builds a face, which cannot be construction geometry." };
      if (d.plane && !nonParallel(d.plane.normal, d.plane.up)) return { error: "Up must not be parallel to Normal." };
      return { op: withExprs({
        op: id, x: d.x, y: d.y, ...(d.z && d.z !== "0" ? { z: d.z } : {}), sMin: d.sMin, sMax: d.sMax, samples: d.samples,
        ...(d.as === "polyline" ? { as: "polyline" as const } : {}), ...(d.close ? { close: true } : {}), ...(d.plane ? { plane: d.plane } : {}),
      }) };
    }
    case "addHelix":
      if (d.radius <= 0 || d.pitch <= 0 || d.turns <= 0) return { error: "Helix radius, pitch, and turns must all be positive." };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, radius: d.radius, pitch: d.pitch, turns: d.turns, ...pointRefsOf(d) }) };

    // ── primitives (guards transcribed from onApplyPrimitive's cases) ──
    case "addBox": {
      if (d.size.some((v: number) => v <= 0)) return { error: "Box sizes must all be positive." };
      return { op: withExprs({ op: id, center: d.center, size: d.size }) };
    }
    case "addSphere":
      if (d.radius <= 0) return { error: "Sphere radius must be positive." };
      return { op: withExprs({ op: id, center: d.center, radius: d.radius }) };
    case "addCylinder":
      if (d.radius <= 0 || d.height <= 0) return { error: "Cylinder radius and height must be positive." };
      if (coreProblem(d as Division)) return { error: `Core must be between ${CORE_MIN} and ${CORE_MAX}.` };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, radius: d.radius, height: d.height, ...divisionOf(d as Division) }) };
    case "addCone":
      if (!(d.radius1 > 0 || d.radius2 > 0)) return { error: "At least one cone radius must be positive." };
      if (d.height <= 0) return { error: "Height must be positive." };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, radius1: d.radius1, radius2: d.radius2, height: d.height }) };
    case "addTorus":
      if (d.majorRadius <= 0 || d.minorRadius <= 0 || d.minorRadius >= d.majorRadius) return { error: "Torus needs 0 < minor radius < major radius." };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, majorRadius: d.majorRadius, minorRadius: d.minorRadius }) };
    case "addPrism":
      if (d.radius <= 0 || d.height <= 0) return { error: "Radius and height must be positive." };
      if (!Number.isInteger(d.sides) || d.sides < 3) return { error: "Sides must be an integer ≥ 3." };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, radius: d.radius, sides: d.sides, height: d.height }) };
    case "pipeNetwork": {
      const read = readPipeTable(d.table, { diameter: d.diameter, thickness: d.thickness, create: d.create, ...divisionOf(d as Division) }, evaluateEffective(variablesModel.list(), configurationsModel.state).values);
      if ("errors" in read) return { error: read.errors.slice(0, 3).map(pipeTableErrorText).join(" ") };
      const exprs = { ...read.op.exprs, ...d.exprs };
      return { op: { ...read.op, ...(Object.keys(exprs).length > 0 ? { exprs } : {}) } };
    }
    case "addPipeTee": {
      const op = {
        op: id, start: d.start, end: d.end, branchEnd: d.branchEnd, radius: d.radius, thickness: d.thickness,
        branchRadius: d.branchRadius, branchThickness: d.branchThickness, junction: d.junction,
        ...(d.junction === "sharp" ? {} : { junctionSize: d.junctionSize }),
        ...(d.endThickness > 0 ? { endThickness: d.endThickness } : {}),
        ...(d.branchEndThickness > 0 ? { branchEndThickness: d.branchEndThickness } : {}),
        ...(d.endThickness > 0 || d.branchEndThickness > 0 ? { endLength: d.endLength } : {}),
      } as const;
      if (!(d.thickness > 0 && d.thickness < d.radius && d.branchThickness > 0 && d.branchThickness < d.branchRadius)) return { error: "Each wall must be positive and below its radius." };
      if (d.junction !== "sharp" && !(d.junctionSize > 0)) return { error: "Blend size must be positive." };
      const plan = planPipeTee(op);
      if (typeof plan === "string") return { error: plan };
      return { op: withExprs(op) };
    }
    case "addWedge":
      if (d.dx <= 0 || d.dy <= 0 || d.dz <= 0) return { error: "Wedge sizes must be positive." };
      if (d.ltx < 0) return { error: "Top X extent must be ≥ 0." };
      if (!nonParallel(d.axis, d.up)) return { error: "Up must not be parallel to Axis." };
      return { op: withExprs({ op: id, center: d.center, axis: d.axis, up: d.up, dx: d.dx, dy: d.dy, dz: d.dz, ltx: d.ltx }) };

    // ── build from selection ──
    case "buildSurface":
      if (selEdges.length < 3) return { error: "Select 3+ lines (Line mode) forming a closed loop." };
      if (selEdges.some((e) => guideEntityIds.has(e))) return { error: "Guide (construction) edges are excluded from surface resolution." };
      return { op: { op: "addSurfaceFromLines", edges: selEdges } };
    case "fillSurface":
      if (selEdges.length < 3) return { error: "Select 3+ edges (Line mode) forming a closed boundary loop." };
      if (selEdges.some((e) => guideEntityIds.has(e))) return { error: "Guide (construction) edges are excluded from surface resolution." };
      return { op: { op: "addSurfaceFilling", edges: selEdges } };
    case "buildVolume":
      if (selFaces.length < 4) return { error: "Select 4+ surfaces (Surf mode) forming a closed shell." };
      if (selFaces.some((f) => guideEntityIds.has(f))) return { error: "Guide (construction) faces are excluded from volume resolution." };
      return { op: { op: "addVolumeFromSurfaces", faces: selFaces } };

    default:
      return { error: "This op has no live preview." };
  }
}

/** Reads the open form's CURRENT draft through the panel (the same readers
 * Apply uses) and schedules a debounced preview run. No-op when no
 * previewable form is open or the draft's expressions currently fail to
 * evaluate (`currentDraft()` returns null — skip silently, never flash the
 * inline Apply-time error mid-typing). */
function scheduleOpPreview(): void {
  if (!opPreviewEligible()) return;
  const current = editsPanel.currentDraft();
  if (!current) {
    viewer.setOpPreview(null);
    return;
  }
  opPreviewScheduler.schedule(current);
}

/** Cancels any pending/in-flight preview and clears the overlay. */
function cancelOpPreview(): void {
  opPreviewScheduler.cancel();
  viewer.setOpPreview(null);
  clearPreviewLegend();
}

// Stashed wrap variant for preview tinting (see runOpPreview): the result
// handler only sees the open form id, not its draft, so the schedule-time
// variant is remembered here and cleared with every cancel.
let lastWrapPreviewVariant: "emboss" | "engrave" | "standalone" | null = null;

/** The scheduler's runner: resolve → validate → replay speculatively. Mesh
 * sources stay entirely client-side (applyEditsMesh over a fresh pristine
 * clone — the host round trip would need an STL snapshot for zero benefit);
 * B-rep sources post `opPreviewRequest` and render from `opPreviewResult`. */
async function runOpPreview(entry: { id: PanelOpId; draft: Record<string, unknown> }, generation: number): Promise<void> {
  clearPreviewLegend(); // a new run supersedes any shown band legend
  const resolved = buildOpForPanel(entry.id, entry.draft);
  if (resolved.error || !resolved.op) {
    viewer.setOpPreview(null);
    setStatus(resolved.error ?? "Cannot preview this op.", true);
    return;
  }
  if (resolved.queryNote) setStatus(resolved.queryNote, true); // a staged query went dormant — say so, don't just preview picked-only
  const clean = validateEditOp(resolved.op);
  if (!clean) {
    viewer.setOpPreview(null);
    setStatus("The drafted operation is invalid and cannot be previewed.", true);
    return;
  }
  if (clean.op === "pipeNetwork") {
    const pipes = clean.runs.reduce((n, r) => n + r.length - 1, 0);
    // A changed network would be drawn on top of the one it replaces, and a large one takes too long for every keystroke.
    if (entry.draft.replaces !== undefined || pipes > MAX_PREVIEWED_PIPES) {
      viewer.setOpPreview(null);
      setStatus(pipes > MAX_PREVIEWED_PIPES ? `No preview for more than ${MAX_PREVIEWED_PIPES} pipes. Press Add to build them.` : "");
      return;
    }
  }
  // Wrap tints per variant (emboss/engrave/standalone), but the result
  // handler below only sees the open form id — stash the variant here so
  // both paths tint identically (preview ≡ Apply).
  if (entry.id === "wrap") {
    const v = (entry.draft as Record<string, unknown>).variant;
    lastWrapPreviewVariant = v === "emboss" || v === "engrave" || v === "standalone" ? v : null;
  }
  const tint = tintForPanelOp(entry.id, entry.id === "wrap" ? lastWrapPreviewVariant : undefined);
  if (sourceKind === "mesh") {
    if (!pristineMesh) return;
    const clone = pristineMesh.clone(true);
    // Tier 0 Phase 3 — preview replays the unbaked tail only (baked prefix
    // already lives in the pristine file after a mesh save-in-place).
    // `replayTail` is the same helper the host uses — one tail definition.
    applyEditsMesh(clone, [...replayTail(effectiveResolvedOps(), editsModel.savePoint), clean]);
    viewer.setOpPreview(clone, tint);
    return;
  }
  const requestId = `oppreview-${++opPreviewRequestId}`;
  pendingOpPreviewGeneration.set(requestId, generation);
  post({ type: "opPreviewRequest", requestId, op: clean });
}

/** Generation guard for in-flight preview requests: a response is rendered
 * only if its request was the latest scheduled run AND no cancel has fired
 * since (form switch / selection change / Apply / model rebuild all bump the
 * scheduler's generation via `cancel()`). */
const pendingOpPreviewGeneration = new Map<string, number>();

/**
 * Status-line legend for a per-band preview (roadmap Tier 1 "Per-band
 * operation-preview colouring"). Tracked so only OUR text is ever cleared:
 * `clearPreviewLegend` (called from `cancelOpPreview` and at the top of
 * every new `runOpPreview`) hides it exactly when the overlay it describes
 * goes away — a stale legend naming faces of a superseded draft would read
 * as confidently as a fresh one.
 */
let previewLegendActive = false;

function clearPreviewLegend(): void {
  if (previewLegendActive) {
    previewLegendActive = false;
    setStatus("");
  }
}

function handleOpPreviewResult(msg: Extract<HostToWebview, { type: "opPreviewResult" }>): void {
  const gen = pendingOpPreviewGeneration.get(msg.requestId);
  pendingOpPreviewGeneration.delete(msg.requestId);
  if (gen === undefined || !opPreviewScheduler.isCurrent(gen)) return; // stale — silently discarded
  const draftOutcome = msg.opOutcomes?.[msg.opOutcomes.length - 1];
  if (draftOutcome && !draftOutcome.applied) {
    viewer.setOpPreview(null);
    setStatus(`Preview skipped: ${draftOutcome.diagnostic ?? "the operation produced no change"}${draftOutcome.hint ? ` — ${draftOutcome.hint}` : ""}`, true);
    return;
  }
  const tint = tintForPanelOp(editsPanel.openOpId() as PanelOpId, lastWrapPreviewVariant);
  // The replay list is [...tailOps, draft], so the draft is always the last
  // entry — the same tail-relative indexing the outcome check above uses.
  const replayLength = msg.opOutcomes?.length ?? 0;
  const bucket = draftBucketFor(msg.opBuckets, replayLength);
  viewer.setOpPreview(
    buildGroupFromEncoded(msg.meshes, msg.edges, msg.points),
    tint,
    bucket ? bandFaceIds(bucket) : null
  );
  if (bucket) {
    // Full-history 1-based op number for the legend — never the raw
    // replay-tail index, which names the wrong history row after a
    // same-format save-in-place moved the save point.
    previewLegendActive = true;
    setStatus(previewBandLegend(bucket, editsModel.savePoint + replayLength, tintDisplayName(tint)));
  } else if (previewLegendActive) {
    // A uniform preview superseded a banded one — retire its legend rather
    // than leave it describing faces no longer highlighted.
    previewLegendActive = false;
    setStatus("");
  }
}

// The pristine, tagged-but-unedited loaded object for mesh formats. Mesh edits
// are non-destructive: every edit rebuilds the displayed model from this clone so
// the op-list replays cleanly (B-rep replay happens in the host instead).
let pristineMesh: THREE.Object3D | null = null;

/** The raw triangle-soup position array `readMeshioFieldValues`' per-corner
 * `values` are correlated against — always `pristineMesh` itself for a
 * meshio import (a single, unsplit `THREE.Mesh`, never a `Group`; see
 * `splitMeshesIntoFacets`'s "Root-is-mesh" case), so this is only ever
 * called while a colour-field request is meaningful (see
 * `resetColorFieldSelection`'s gating). `null` when there's nothing to
 * colour (no pristine mesh yet, or it's a multi-object hierarchy — never
 * true for a meshio import, but checked defensively). */
function pristineMeshPositions(): Float32Array | null {
  if (!(pristineMesh instanceof THREE.Mesh)) return null;
  const attr = pristineMesh.geometry.getAttribute("position");
  return attr ? (attr.array as Float32Array) : null;
}

// Per-triangle region correlation for a meshio++-imported document (see
// `protocol.ts`'s `loadMeshBytes.regionAssignment` doc comment) — set by
// `loadMeshObjectFromUrl` on every load, `null` for a native (non-meshio)
// open. Only ever fed into `splitMeshesIntoFacets` while the edit-op list is
// EMPTY (see `rebuildMeshModel` below): it indexes `pristineMesh`'s ORIGINAL
// triangle order, which a topology-changing mesh edit (boolean/hole/
// primitive-add) invalidates — reapplying it to a since-edited geometry
// would silently misassign regions to unrelated triangles. This mirrors
// `provider.ts`'s `handleMeshio`, which only ever auto-creates Parts from
// the pristine, freshly-imported geometry too, so the ids this produces stay
// correct as long as both sides agree on "pristine, no edits yet".
let importedRegionInfo: { triangleRegion: Int32Array } | null = null;

/** Rebuilds the displayed mesh model: clone pristine → apply resolved tail ops → facet-split.
 *
 * Tier 0 Phase 3 — only the unbaked tail replays: ops at or below
 * `editsModel.savePoint` already live in the source file itself (mesh
 * save-in-place), so replaying them again would double-apply. B-rep sources
 * never reach here (the host replays their tail via OCCT).
 */
function rebuildMeshModel(opts?: { autoFit?: boolean }): void {
  if (!pristineMesh) return;
  const ops = replayTail(effectiveResolvedOps(), editsModel.savePoint);
  const outcomes: OpOutcome[] = [];
  const edited = applyEditsMesh(pristineMesh.clone(), ops, outcomes, setStatus);
  lastOpOutcomes = outcomes; // mesh sources report their own replay outcomes (no host round trip)
  reportCommandBarOutcome();
  lastOpBuckets = null; // produced-face classification is B-rep only (no host replay for meshes)
  const model = splitMeshesIntoFacets(edited, ops.length === 0 ? importedRegionInfo?.triangleRegion : undefined);
  viewer.setModel(model, opts);
  renderDockEntityCounts(null); // a mesh source has no B-rep counts to report
  renderDockMeshStats(null); // setModel() disposed the FE-mesh overlay these described
  lastCursorMm = null;
  renderDockCursor();
  cancelOpPreview(); // setModel() already cleared the overlay; this also kills any pending/in-flight preview request
  explodePreviewBases = null; // stale references to the just-replaced model's objects
  posePreviewBases = null; // ditto — the pose/joint pickers re-capture the new model's pristine bases
  activePoseName = null;
  activeJointName = null;
  activeJointValue = 0;
  renderPosePicker();
  renderJointPicker();
  assemblyPanel.reset(true);
  gizmoTargets = null; // ditto — a fresh drag re-resolves targets from the new model
  viewer.detachTransformGizmo();
  hideInspectorCard(); // its facts describe the pre-edit shape, and ids may have been renumbered
  hideHoverTip();
  resetColorFieldSelection(); // any edit invalidates the field values' triangle correlation, same as importedRegionInfo above
  refreshColors();
  refreshEntityLabels();
  renderAnnotationsList(); // detached status may have changed
  // Edits can change the bounding box; keep the FE Mesh panel's element-count
  // estimate honest. (B-rep sources get the equivalent via the re-posted
  // `geometry` message after each edit.)
  meshingPanel.setModelExtents(viewer.getModelExtents());
  meshingPanel.setBudgetFacts(budgetFactsOfModel());
  applyInitialViewIfNeeded(); // no-op after the document's first load; see its doc comment
  renderEditsUi(); // re-render with THIS replay's outcome markers (syncEdits rendered before they existed)
}

function showSidebar(): void {
  sideEl.classList.add("visible");
  window.dispatchEvent(new Event("resize"));
}

viewer.setEntityPickHandler(
  (result, additive) => {
    previewPartIndex = null;
    if (additive) {
      selection.toggle(result);
    } else {
      selection.clear();
      selection.add(result);
    }
    renderHighlight();
    requestEntityFacts(result.entityId);
  },
  () => {
    previewPartIndex = null;
    selection.clear();
    renderHighlight();
    hideInspectorCard();
  }
);

// ── Explain the geometry under the cursor ─────────────────────────────────
// Two affordances over one pick path, split by COST, not by preference:
// hovering is pure webview and instant, while the inspector card needs a host
// round trip and `getEntityFacts` has no shape cache (every call re-reads the
// source bytes and replays the whole op list). So hover drives the tooltip and
// SELECTION drives the card — a hover-driven round trip would re-parse the
// model on every mouse move.

const hoverTipEl = document.getElementById("hover-tip");
const inspectorEl = document.getElementById("inspector-card");

/** `entityId -> 1-based op positions mentioning it`. Rebuilt on op-list change,
 * never per hover event: `EditsModel.list()` deep-clones the whole list. */
let entityRefIndex = new Map<string, number[]>();
function rebuildEntityRefIndex(): void {
  entityRefIndex = buildEntityReferenceIndex(editsModel.list());
}

function hideHoverTip(): void {
  hoverTipEl?.classList.add("hidden");
}

function showHoverTip(entityId: string, x: number, y: number): void {
  if (!hoverTipEl) return;
  const { id, ops } = hoverContent(entityId, entityRefIndex.get(entityId));
  hoverTipEl.textContent = "";
  const idEl = document.createElement("span");
  idEl.className = "hover-id";
  idEl.textContent = id;
  const opsEl = document.createElement("span");
  opsEl.className = "hover-ops";
  const partMatch = partsModel.list().find(
    (p) =>
      p.surfaces.includes(entityId) ||
      p.volumes.includes(entityId) ||
      p.lines.includes(entityId) ||
      p.points.includes(entityId)
  );
  let partLine = "";
  if (partMatch?.role) {
    const segs = [partMatch.name, partMatch.role];
    const anchor = entityId.startsWith("face-") ? viewer.getSurfaceGlyphAnchor(entityId) : null;
    if (anchor && anchor.area > 0) segs.push(`${anchor.area.toFixed(2)} mm²`);
    partLine = `\n${segs.join(" · ")}`;
  }
  opsEl.textContent = `\n${ops}${partLine}`;
  hoverTipEl.append(idEl, opsEl);
  hoverTipEl.classList.remove("hidden");

  // Keep the tip inside #app: near the right/bottom edge, flip it to the other
  // side of the cursor rather than letting it overflow the viewport.
  const host = hoverTipEl.parentElement;
  const hostW = host?.clientWidth ?? 0;
  const hostH = host?.clientHeight ?? 0;
  const w = hoverTipEl.offsetWidth;
  const h = hoverTipEl.offsetHeight;
  const left = x + 14 + w > hostW ? Math.max(0, x - 14 - w) : x + 14;
  const top = y + 14 + h > hostH ? Math.max(0, y - 14 - h) : y + 14;
  hoverTipEl.style.left = `${left}px`;
  hoverTipEl.style.top = `${top}px`;
}

let lastHoverPointer = { x: 0, y: 0 };
document.getElementById("app")?.addEventListener("pointermove", (e) => {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  lastHoverPointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
});

// What a click on the hovered entity would do, for the hover tint: remove if it is
// already in the selection, add otherwise.
viewer.setHoverIntentResolver((r) =>
  selection.list().some((e) => e.entityType === r.entityType && e.entityId === r.entityId) ? "remove" : "add"
);

viewer.setEntityHoverHandler((result) => {
  if (!result) {
    hideHoverTip();
    return;
  }
  showHoverTip(result.entityId, lastHoverPointer.x, lastHoverPointer.y);
});

// "k of n under the cursor": ArrowUp/ArrowDown (or + / -) step through every entity the
// view ray crosses; the next click picks the stepped one. Does nothing unless more than
// one entity is under the cursor.
let candidateStatusShown = false;
viewer.setCandidateStepHandler((index, count) => {
  if (count > 1) {
    setStatus(`${index} of ${count} under the cursor — ↑/↓ to step, click to pick`);
    candidateStatusShown = true;
  } else if (candidateStatusShown) {
    candidateStatusShown = false;
    setStatus("");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTextEntryTarget(e.target as HTMLElement | null)) return;
  const delta = e.key === "ArrowDown" || e.key === "-" ? 1 : e.key === "ArrowUp" || e.key === "+" || e.key === "=" ? -1 : 0;
  if (delta !== 0 && viewer.stepHoverCandidate(delta)) e.preventDefault();
});

// The dock's live cursor coordinates. Independent of pick mode — the hover tooltip
// above only exists in selection mode, but a position readout is not a picking
// feature and must work with selection off, which is the normal state.
viewer.setPointerWorldHandler((p) => {
  lastCursorMm = p;
  renderDockCursor();
});

function hideInspectorCard(): void {
  entityFactsRequestId = null; // a newer/cleared selection supersedes any in-flight reply
  inspectorEl?.classList.add("hidden");
}

/** Latched so a slow reply for a superseded selection is discarded — the same
 * requestId stale-response idiom `massPropertiesRequest`/`measureExactRequest`
 * already use. */
let entityFactsRequestId: string | null = null;

/** What a copied entity reference quotes as the file (from `documentInfo`). */
let currentDocumentPath = "";
/** Facts the inspector card has already fetched, with the op-list length they
 * were read against — a reference quotes them only while that still holds, and
 * never triggers a fetch of its own. */
const knownEntityFacts = new Map<string, { facts: EntityFacts; opCount: number }>();

/**
 * Parts ▸ "Define by rule": fetch exact facts for each selected face, let the
 * pure `ruleFromFaceFacts` decide whether one rule describes them all, and
 * store it as the Part's scene selector (the host re-evaluates it after every
 * replay). Own request ids, so inspector-card replies are never consumed.
 */
const ruleFactWaiters = new Map<string, (facts: EntityFacts | null, error?: string) => void>();
function defineRuleForPart(index: number, kind: RuleKind | "clear"): void {
  if (kind === "clear") { partsModel.setRule(index, undefined); return; }
  const faces = selection.list().filter((e) => e.entityType === "surface").map((e) => e.entityId);
  if (sourceKind !== "brep") { setStatus("Rules need a B-rep source.", true); return; }
  if (faces.length === 0) { setStatus("Select at least one face first.", true); return; }
  if (faces.length > 50) { setStatus("Select at most 50 faces to define a rule.", true); return; }
  const requests = faces.map((id) => new Promise<EntityFacts>((resolve, reject) => {
    const requestId = `rule-${Date.now()}-${Math.random()}`;
    ruleFactWaiters.set(requestId, (facts, error) => (facts ? resolve(facts) : reject(new Error(error ?? "facts unavailable"))));
    post({ type: "entityFactsRequest", requestId, entityId: id });
  }));
  void Promise.all(requests).then(
    (facts) => {
      const r = ruleFromFaceFacts(facts, kind);
      if (!r.ok) { setStatus(r.reason, true); return; }
      partsModel.setRule(index, { query: r.query, surfaces: faces });
      setStatus(`Rule set: faces ${r.summary}.`);
    },
    (err) => setStatus(`Could not read the selected faces: ${(err as Error).message}`, true)
  );
}

function requestEntityFacts(entityId: string): void {
  if (!inspectorEl) return;
  // Mesh sources have no analytic surface type at all; the host would only
  // answer with an error, so don't ask.
  if (sourceKind !== "brep") {
    hideInspectorCard();
    return;
  }
  const requestId = `${Date.now()}-${Math.random()}`;
  entityFactsRequestId = requestId;
  renderInspectorCard(entityId, null);
  post({ type: "entityFactsRequest", requestId, entityId });
}

/** `facts === null` renders the pending state, keeping the card's position
 * stable instead of having it appear only once the round trip lands. */
function renderInspectorCard(entityId: string, facts: EntityFacts | null, error?: string): void {
  if (!inspectorEl) return;
  inspectorEl.textContent = "";

  // The pill: one line — dot · id · descriptor · the one measure that matters —
  // with the full fact rows behind a disclosure. The rows are ALWAYS built (just
  // not displayed while closed), so the card's content is the same whether or not
  // anyone opened it; only how much of it is shown changes.
  const summary = document.createElement("div");
  summary.className = "insp-summary";
  const dot = document.createElement("span");
  dot.className = "ui-dot ui-dot-accent";
  dot.setAttribute("aria-hidden", "true");
  const summaryId = document.createElement("span");
  summaryId.className = "insp-sum-id ui-num";
  summaryId.textContent = entityId;
  const summaryDesc = document.createElement("span");
  summaryDesc.className = "insp-sum-desc";
  const summaryMeasure = document.createElement("span");
  summaryMeasure.className = "insp-sum-measure ui-num";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "insp-toggle";
  toggle.title = "Show or hide the full details";
  toggle.setAttribute("aria-label", "Show or hide the full details");
  toggle.innerHTML = UI_GLYPHS.chevronDown;
  toggle.setAttribute("aria-expanded", inspectorOpen ? "true" : "false");
  toggle.addEventListener("click", () => {
    inspectorOpen = !inspectorOpen;
    inspectorEl?.classList.toggle("open", inspectorOpen);
    toggle.setAttribute("aria-expanded", inspectorOpen ? "true" : "false");
  });
  summary.append(dot, summaryId, summaryDesc, summaryMeasure, toggle);
  inspectorEl.append(summary);

  const details = document.createElement("div");
  details.className = "insp-details";
  const title = document.createElement("div");
  title.className = "insp-title";
  const name = document.createElement("span");
  const id = document.createElement("span");
  id.className = "insp-id";
  id.textContent = entityId;
  title.append(name, id);
  details.append(title);

  if (error) {
    name.textContent = "Unavailable";
    summaryDesc.textContent = "unavailable";
    const note = document.createElement("div");
    note.className = "insp-note";
    note.textContent = error;
    details.append(note);
  } else if (!facts) {
    name.textContent = "Inspecting…";
    summaryDesc.textContent = "inspecting…";
  } else {
    const content = inspectorContent(facts);
    name.textContent = content.title;
    const line1 = summaryLine(facts);
    summaryDesc.textContent = line1.descriptor;
    summaryMeasure.textContent = line1.measure;
    for (const row of content.rows) {
      const line = document.createElement("div");
      line.className = "insp-row";
      const k = document.createElement("span");
      k.className = "insp-key";
      k.textContent = row.key;
      const v = document.createElement("span");
      v.className = "insp-val";
      v.textContent = row.value;
      line.append(k, v);
      details.append(line);
    }

    const roundAxis = axisFromEntityFacts(facts);
    if (roundAxis) {
      const axisBox = document.createElement("div");
      axisBox.className = "insp-axis-actions";
      const heading = document.createElement("div");
      heading.className = "insp-axis-heading";
      heading.textContent = "Axis from selection";
      axisBox.appendChild(heading);

      const btns = document.createElement("div");
      btns.className = "insp-axis-btns";
      const mkBtn = (idAttr: string, text: string, titleText: string, onClick: () => void) => {
        const b = document.createElement("button");
        b.id = idAttr;
        b.type = "button";
        b.textContent = text;
        b.title = titleText;
        b.addEventListener("click", onClick);
        btns.appendChild(b);
      };
      mkBtn("insp-axis-plane-normal", "Plane ⊥", "Create a construction plane normal to this axis", () => handleAxisPlane(roundAxis, "normal"));
      mkBtn("insp-axis-plane-through", "Plane ∥", "Create a construction plane containing this axis", () => handleAxisPlane(roundAxis, "through"));
      mkBtn("insp-axis-rotate", "Rotate axis", "Open the Rotate form prefilled with this axis", () => handleAxisUseRotate(roundAxis));
      for (const t of ["X", "Y", "Z"] as const) {
        mkBtn(`insp-axis-align-${t.toLowerCase()}`, `Align ${t}`, `Align this axis to ${t} (recorded rotate op)`, () => handleAxisAlign(roundAxis, t));
      }
      axisBox.appendChild(btns);
      details.appendChild(axisBox);
    }
  }
  inspectorEl.append(details);
  inspectorEl.classList.toggle("open", inspectorOpen);
  inspectorEl.classList.remove("hidden");
}

/** Whether the selection pill's detail rows are expanded. Module state, not per
 * render: the card is rebuilt on every selection change, and a user who opened it
 * should not have to reopen it for each face they click. */
let inspectorOpen = false;

function setStatus(text: string, isError = false): void {
  statusEl.textContent = text;
  statusEl.style.display = text ? "block" : "none";
  statusEl.classList.toggle("error", isError);
  if (isError && isKernelFailureMessage(text)) {
    // A kernel crash / timeout: offer the redacted issue draft right beside it.
    const btn = document.createElement("button");
    btn.id = "status-report-issue";
    btn.textContent = "Report issue…";
    btn.addEventListener("click", () => post({ type: "reportIssueRequest", error: text }));
    statusEl.appendChild(document.createTextNode(" "));
    statusEl.appendChild(btn);
  }
}

function showTree(root: TreeNode, upgrade = false): void {
  treePanel.render(root, upgrade);
  lastTreeRoot = root;
  refreshBrowser();
  if (upgrade) {
    // The second tree of a STEP load swaps the flat list for the assembly
    // hierarchy in place — keep an active filter applied to the new rows.
    const q = (document.getElementById("tree-filter") as HTMLInputElement | null)?.value ?? "";
    if (q.trim()) treePanel.filter(q);
  }
  toggleBtn.style.display = "";
  showSidebar();
}

// ── Selection-mode toolbar ────────────────────────────────────────────────
let selectMode: EntityType = "surface";
let selecting = false;
function setupSelectionControls(): void {
  const menu = setupDropdown("select-menu", "select-dropdown");
  const toggle = document.getElementById("sel-toggle");
  const modeBtns = [...document.querySelectorAll<HTMLButtonElement>(".sel-mode")];
  const apply = () => viewer.setSelectionMode(selecting ? selectMode : null);
  // The trigger mirrors the mode toggle so the collapsed toolbar still shows
  // that selection mode is live, and names the current pick mode in its title.
  const reflect = () => {
    menu?.trigger.classList.toggle("active", selecting);
    if (menu) {
      const label = modeBtns.find((b) => b.classList.contains("active"))?.dataset.mode ?? selectMode;
      menu.trigger.title = selecting
        ? `Selection mode: on — picking ${label}s`
        : "Pick entities in the view to assign to a part";
    }
  };
  toggle?.addEventListener("click", () => {
    selecting = !selecting;
    toggle.classList.toggle("active", selecting);
    toggle.setAttribute("aria-checked", String(selecting));
    apply();
    reflect();
  });
  for (const btn of modeBtns) {
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      selectMode = btn.dataset.mode as EntityType;
      modeBtns.forEach((b) => b.classList.toggle("active", b === btn));
      if (selecting) apply();
      reflect();
      syncFilterUi();
      refreshEntityLabels();
    });
  }
  // One-shot action (the `#screenshot` precedent): run, then dismiss the menu
  // so the next canvas click reaches the viewport, not the open panel.
  document.getElementById("select-zoom")?.addEventListener("click", () => {
    zoomToSelection();
    menu?.close();
  });

  const labelsLayer = document.getElementById("entity-labels-layer") as HTMLElement | null;
  const labelsToggleBtn = document.getElementById("select-labels-toggle") as HTMLElement | null;
  labelsToggleBtn?.addEventListener("click", () => {
    setEntityLabelsEnabled(!entityLabelsOn, true);
    menu?.close();
  });

  // ── Geometric selection filters (the "Query-based selection filters" feature) ─
  // One registry-driven predicate dropdown + numeric field + seam toggle, run
  // against `collectTargets(viewer.getModel(), selectMode)` and bulk-injected
  // into `SelectionSet`. Pure predicates live in `selectFilters.ts`.
  const filterGroup = document.getElementById("filter-group") as HTMLElement | null;
  const filterPred = document.getElementById("filter-pred") as HTMLSelectElement | null;
  const filterArg = document.getElementById("filter-arg") as HTMLInputElement | null;
  const filterExcludeSmooth = document.getElementById("filter-exclude-smooth") as HTMLInputElement | null;
  const filterReplace = document.getElementById("filter-replace") as HTMLButtonElement | null;
  const filterAdd = document.getElementById("filter-add") as HTMLButtonElement | null;

  // Roadmap Tier 1 "Volume and point selection predicates": every pick mode
  // has a predicate vocabulary now (faces, lines, volumes, points).
  const filterSupportsMode = (_m: EntityType) => true;

  const filtersForMode = (m: EntityType): readonly { id: string; label: string; argKind: string }[] =>
    m === "line" ? LINE_FILTERS : m === "surface" ? FACE_FILTERS : m === "volume" ? VOLUME_FILTERS : POINT_FILTERS;

  // Keep the predicate dropdown in sync with the active pick mode — the
  // option list is registry-driven (`FACE_FILTERS`/`LINE_FILTERS`), so this
  // populates the `<select>` whenever the mode changes (including the
  // `setSelectableModes` mesh-source path, via the exposed `__syncFilterUi`).
  let lastFilterMode: EntityType | null = null;
  const syncFilterUi = () => {
    if (filterPred && lastFilterMode !== selectMode) {
      const opts = filtersForMode(selectMode);
      const prevVal = filterPred.value;
      filterPred.innerHTML = "";
      for (const o of opts) {
        const el = document.createElement("option");
        el.value = o.id;
        el.textContent = o.label;
        filterPred.appendChild(el);
      }
      // Preserve previous selection if it still exists in the new mode.
      if (opts.some((o) => o.id === prevVal)) filterPred.value = prevVal;
      lastFilterMode = selectMode;
    }
    const supported = filterSupportsMode(selectMode);
    const opts = filtersForMode(selectMode);
    const cur = filterPred ? (opts.find((o) => o.id === filterPred.value) ?? opts[0]) : undefined;
    const needsArg = cur ? cur.argKind !== "none" : false;
    if (filterPred) filterPred.disabled = !supported;
    if (filterArg) {
      filterArg.disabled = !supported || !needsArg;
      filterArg.placeholder = needsArg ? (cur?.argKind === "count" ? "N" : "value") : "—";
    }
    if (filterExcludeSmooth) filterExcludeSmooth.disabled = selectMode !== "line";
    if (filterReplace) filterReplace.disabled = !supported;
    if (filterAdd) filterAdd.disabled = !supported;
    if (filterGroup) filterGroup.style.opacity = supported ? "" : "0.45";
  };

  const runFilter = (replace: boolean) => {
    const model = viewer.getModel();
    if (!model) {
      setStatus("No model loaded.", true);
      return;
    }
    if (!filterSupportsMode(selectMode)) {
      setStatus(`Filters are not available in ${selectMode} mode — switch to Surf or Line.`, true);
      return;
    }
    if (!filterPred) return;
    const filterId = filterPred.value;
    const argRaw = filterArg?.value.trim() ?? "";
    const cur = filtersForMode(selectMode).find((o) => o.id === filterId) ?? null;
    let arg = 0;
    if (cur && cur.argKind !== "none") {
      if (argRaw === "") {
        setStatus(cur.argKind === "count" ? "Enter a count N (e.g. 5)." : "Enter a threshold value.", true);
        return;
      }
      arg = Number(argRaw);
      if (!Number.isFinite(arg)) {
        setStatus(`"${argRaw}" is not a number.`, true);
        return;
      }
      if (cur.argKind === "count" && (!Number.isInteger(arg) || arg <= 0)) {
        setStatus("Count must be a positive integer.", true);
        return;
      }
    }
    const targets = collectTargets(model, selectMode);
    const excludeSmooth = !!filterExcludeSmooth?.checked;
    // Point reference predicates read the live selection's centroid — an
    // empty selection is guidance, never a match-everything.
    let reference: THREE.Vector3 | null = null;
    if (selectMode === "point" && (filterId === "nearSelectionLte" || filterId === "inSelectionBox")) {
      const picked = selection.list();
      if (picked.length === 0) {
        setStatus("Select something first to use as the reference.", true);
        return;
      }
      const box = unionSelectionBounds(model, picked);
      if (!box) {
        setStatus("Selection is hidden or no longer in the model.", true);
        return;
      }
      reference = box.getCenter(new THREE.Vector3());
    }
    const result =
      selectMode === "line"
        ? applyLineFilter(targets, filterId as LineFilterId, arg, excludeSmooth)
        : selectMode === "surface"
          ? applyFaceFilter(targets, filterId as FaceFilterId, arg)
          : selectMode === "volume"
            ? applyVolumeFilter(targets, filterId as VolumeFilterId, arg)
            : applyPointFilter(targets, filterId as PointFilterId, arg, reference);
    if (replace) selection.clear();
    for (const e of result) selection.add(e);
    renderHighlight();
    const noun = selectMode === "line" ? "edges" : selectMode === "surface" ? "faces" : selectMode === "volume" ? "solids" : "points";
    // Volumes count deduplicated objects, not raw meshes — a faceted solid
    // is one solid, so the denominator is the group count, not targets.
    const denom = selectMode === "volume" ? groupVolumes(targets).length : targets.length;
    setStatus(result.length === 0 ? "Filter matched nothing." : `Filter matched ${result.length} of ${denom} ${noun}.`);
  };

  filterPred?.addEventListener("change", syncFilterUi);
  filterReplace?.addEventListener("click", () => runFilter(true));
  filterAdd?.addEventListener("click", () => runFilter(false));

  // ── Select by typed or pasted id list (roadmap 2.54) ────────────────────
  const selectIdsInput = document.getElementById("select-ids-input") as HTMLInputElement | null;
  const selectIdsReplace = document.getElementById("select-ids-replace") as HTMLButtonElement | null;
  const selectIdsAdd = document.getElementById("select-ids-add") as HTMLButtonElement | null;
  const runIdList = (replace: boolean) => {
    if (!selectIdsInput) return;
    void selectByIdList(selectIdsInput.value, replace);
  };
  selectIdsReplace?.addEventListener("click", () => runIdList(true));
  selectIdsAdd?.addEventListener("click", () => runIdList(false));
  selectIdsInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      runIdList(true);
    }
  });

  // Expose the sync helper so `setSelectableModes` (outside this closure) can
  // keep the filter form's disabled state in sync when mesh sources restrict
  // the available pick modes.
  (globalThis as unknown as { __syncFilterUi?: () => void }).__syncFilterUi = syncFilterUi;
  syncFilterUi();

  // ── Selection-groups context menu ───────────────────────────────────────
  // The same predicates as the filter form above, reached by right-click
  // instead of by composing a query — and the clicked entity supplies the
  // argument the form makes you type. Lives inside this closure because it
  // needs `selectMode`/`selecting` and the same bulk-inject path `runFilter`
  // uses; that is also why `runFilter` was never lifted out.
  const ctxMenu = document.getElementById("context-menu");
  let previewingGroup = false;

  const closeMenu = (): void => {
    ctxMenu?.classList.add("hidden");
    if (previewingGroup) {
      previewingGroup = false;
      renderHighlight(); // drop the hover preview, restore the real selection
    }
  };

  // Registered ONCE, not per open: adding it inside the open handler would
  // accumulate a listener on every right-click.
  ctxMenu?.addEventListener("pointerleave", () => {
    if (previewingGroup) {
      previewingGroup = false;
      renderHighlight();
    }
  });

  const applyGroup = (entities: SelectedEntity[], replace: boolean): void => {
    previewingGroup = false; // this IS the commit; renderHighlight below is authoritative
    if (replace) selection.clear();
    for (const e of entities) selection.add(e);
    renderHighlight();
    setStatus(`Selected ${entities.length} ${selectMode === "line" ? "edges" : "faces"}.`);
  };

  viewer.setContextMenuHandler((result, cssX, cssY, point) => {
    if (!ctxMenu) return;
    closeMenu();
    const model = viewer.getModel();
    if (!model || !selecting) return;

    const groups = selectionGroupsFor(collectTargets(model, selectMode), selectMode, result.entityId);
    ctxMenu.textContent = "";

    // Free-text note pinned at the clicked point (roadmap Tier 1 "Parity
    // gaps"): the interactive half of pin_annotation's `tool: "note"`. Same
    // sidecar record, same Saved list, same drawing export as a measurement
    // pin. Clicking swaps the menu for an inline field — webviews block
    // prompt() — where Enter commits and Escape cancels.
    const noteBtn = document.createElement("button");
    noteBtn.id = "ctx-pin-note";
    noteBtn.setAttribute("role", "menuitem");
    noteBtn.textContent = "Pin note…";
    noteBtn.title = `Pin a free-text note to ${result.entityId}`;
    noteBtn.addEventListener("click", () => {
      ctxMenu.textContent = "";
      const input = document.createElement("input");
      input.id = "ctx-note-input";
      input.type = "text";
      input.placeholder = `Note on ${result.entityId} — Enter to pin`;
      input.maxLength = 500;
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const text = input.value.trim();
          if (!text) {
            setStatus("A note needs text — type something or press Escape.", true);
            return;
          }
          annotationsModel.push(noteAnnotation(text, result, point));
          setStatus(`Pinned note to ${result.entityId}`);
          closeMenu();
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeMenu();
        }
      });
      ctxMenu.append(input);
      input.focus();
    });
    ctxMenu.append(noteBtn);

    // Weld or surface-finish symbol on the clicked edge or face, for drawings.
    if (sourceKind === "brep" && (result.entityType === "surface" || result.entityType === "line")) {
      const symbolBtn = document.createElement("button");
      symbolBtn.id = "ctx-pin-symbol";
      symbolBtn.setAttribute("role", "menuitem");
      symbolBtn.textContent = "Pin weld or finish symbol…";
      symbolBtn.title = `Mark ${result.entityId} with a symbol that drawings show`;
      symbolBtn.addEventListener("click", () => {
        ctxMenu.textContent = "";
        const form = symbolForm(result.entityType === "line" ? "fillet" : "machined", (tool, symbol, text) => {
          annotationsModel.push({ ...noteAnnotation(text, result, point), tool, symbol });
          setStatus(`Pinned ${symbolLabel(symbol, text)} to ${result.entityId}`);
          closeMenu();
        }, closeMenu);
        ctxMenu.append(form);
        form.querySelector<HTMLElement>("select")?.focus();
      });
      ctxMenu.append(symbolBtn);
    }

    // Look at face (roadmap "Navigation upgrades"): view a planar B-rep face head-on.
    if (sourceKind === "brep" && result.entityType === "surface") {
      const lookBtn = document.createElement("button");
      lookBtn.id = "ctx-look-at-face";
      lookBtn.setAttribute("role", "menuitem");
      lookBtn.textContent = "Look at face";
      lookBtn.title = `Turn the camera to view ${result.entityId} head-on (planar faces only)`;
      lookBtn.addEventListener("click", () => {
        closeMenu();
        lookAtFace(result.entityId);
      });
      ctxMenu.append(lookBtn);
    }

    if (selectMode === "surface" && result.entityType === "surface") {
      const growBtn = document.createElement("button");
      growBtn.id = "ctx-grow-face";
      growBtn.setAttribute("role", "menuitem");
      growBtn.title = "Grow selection across tangent/smooth faces up to this dihedral angle";
      growBtn.append("Smooth surface ≤ ");
      const angleInput = document.createElement("input");
      angleInput.id = "ctx-grow-angle";
      angleInput.type = "number";
      angleInput.min = "0";
      angleInput.max = "180";
      angleInput.step = "1";
      angleInput.value = String(growAngleDeg);
      angleInput.style.width = "46px";
      angleInput.style.margin = "0 2px";
      angleInput.setAttribute("aria-label", "Grow angle in degrees");
      angleInput.addEventListener("click", (e) => e.stopPropagation());
      angleInput.addEventListener("input", () => {
        const parsed = Number(angleInput.value);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 180) growAngleDeg = parsed;
      });
      const runGrow = async () => {
        const parsed = Number(angleInput.value);
        const angle = Number.isFinite(parsed) ? Math.max(0, Math.min(180, parsed)) : growAngleDeg;
        growAngleDeg = angle;
        closeMenu();
        if (sourceKind === "brep") {
          try {
            const reply = await requestSelectEntities(result.entityId, "grow", angle);
            for (const id of reply.entityIds) selection.add({ entityType: "surface", entityId: id });
            renderHighlight();
            const warn = reply.warnings?.length ? ` (${reply.warnings[0]})` : "";
            setStatus(`Added ${reply.entityIds.length} smooth face${reply.entityIds.length === 1 ? "" : "s"} (≤ ${angle}°)${warn}.`);
          } catch (err) {
            setStatus(`Grow selection failed: ${(err as Error).message}`, true);
          }
        } else {
          const grown = growSurfaceFacets(collectTargets(model, "surface"), result.entityId, angle);
          for (const e of grown) selection.add(e);
          renderHighlight();
          setStatus(`Added ${grown.length} smooth facet${grown.length === 1 ? "" : "s"} (≤ ${angle}°).`);
        }
      };
      angleInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          void runGrow();
        } else if (e.key === "Escape") {
          e.preventDefault();
          closeMenu();
        }
      });
      growBtn.append(angleInput, "°");
      growBtn.addEventListener("click", () => { void runGrow(); });
      ctxMenu.append(growBtn);

      if (sourceKind === "brep") {
        const simBtn = document.createElement("button");
        simBtn.id = "ctx-similar-face";
        simBtn.setAttribute("role", "menuitem");
        simBtn.textContent = "Same type and radius";
        simBtn.title = `Select faces with the same surface type and parameters as ${result.entityId}`;
        simBtn.addEventListener("click", () => {
          closeMenu();
          void (async () => {
            try {
              const reply = await requestSelectEntities(result.entityId, "similar");
              for (const id of reply.entityIds) selection.add({ entityType: "surface", entityId: id });
              renderHighlight();
              const warn = reply.warnings?.length ? ` (${reply.warnings[0]})` : "";
              setStatus(`Added ${reply.entityIds.length} similar face${reply.entityIds.length === 1 ? "" : "s"}${warn}.`);
            } catch (err) {
              setStatus(`Similar face selection failed: ${(err as Error).message}`, true);
            }
          })();
        });
        ctxMenu.append(simBtn);
      }
    }

    // Copy reference (roadmap "Quotable entity references"): the MCP server runs
    // in another process and cannot see the selection, so this puts a
    // self-describing, paste-ready line on the clipboard. The right-clicked
    // entity, or the whole selection when it is part of one.
    const refBtn = document.createElement("button");
    refBtn.id = "ctx-copy-reference";
    refBtn.setAttribute("role", "menuitem");
    const picked = selection.list();
    const refEntities = picked.some((e) => e.entityId === result.entityId) ? picked : [result];
    refBtn.textContent = refEntities.length > 1 ? `Copy ${refEntities.length} references` : "Copy reference";
    refBtn.title = "Copy a quotable reference to paste to an agent (file#id, facts, and the op count the id is valid for)";
    refBtn.addEventListener("click", () => {
      const opCount = editsModel.list().length;
      const entities = refEntities.map((e) => e.entityId);
      closeMenu();
      void (async () => {
        // Stored queries (B-rep faces produced by the last topology-changing op
        // only): one synthesize round trip per (op, role) group, so the line
        // survives renumbering. A refusal or timeout just leaves the query off.
        const queries = new Map<string, import("../selectorQuery").SelectorQuery>();
        const groups = new Map<string, { op: number; role: string; ids: string[] }>();
        if (sourceKind === "brep") {
          for (const id of entities) {
            const b = producingBucketFor(lastOpBuckets, id);
            if (!b) continue;
            const key = `${b.op}/${b.role}`;
            const g = groups.get(key) ?? { op: b.op, role: b.role, ids: [] };
            g.ids.push(id);
            groups.set(key, g);
          }
        }
        await Promise.all([...groups.values()].map(async (g) => {
          const results = await requestReferenceQueries(g.op, g.role, g.ids);
          for (const r of results) if (r.query) queries.set(r.entityId, r.query);
        }));
        const text = formatEntityReferences(
          refEntities.map((e) => {
            const known = knownEntityFacts.get(e.entityId);
            return {
              path: currentDocumentPath || "(unsaved document)",
              entityId: e.entityId,
              opCount,
              facts: known && known.opCount === opCount ? known.facts : null,
              query: queries.get(e.entityId) ?? null,
            };
          })
        );
        const ok = await copyTextToClipboard(text);
        setStatus(ok ? `Copied ${refEntities.length === 1 ? "reference" : `${refEntities.length} references`} to ${refEntities[0].entityId}${refEntities.length > 1 ? " …" : ""}${queries.size ? ` (${queries.size} with a stored query)` : ""}` : "Could not copy to the clipboard.", !ok);
      })();
    });
    ctxMenu.append(refBtn);
    const sep = document.createElement("div");
    sep.className = "ctx-sep";
    ctxMenu.append(sep);

    if (groups.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ctx-empty";
      // Volume/point have no predicate vocabulary — the same gate the filter
      // form applies. Say which case it is rather than showing a blank menu.
      empty.textContent =
        selectMode === "surface" || selectMode === "line"
          ? "No groups match beyond this one."
          : "Selection groups apply to Surf and Line modes.";
      ctxMenu.append(empty);
    } else {
      for (const g of groups) {
        const btn = document.createElement("button");
        btn.setAttribute("role", "menuitem");
        btn.textContent = g.label;
        const count = document.createElement("span");
        count.className = "ctx-count";
        count.textContent = `${g.entities.length}`;
        btn.append(count);
        // Hovering previews exactly what clicking would select — drawn through
        // renderSelection directly, never into the SelectionSet, so moving away
        // restores the real selection with no bookkeeping to undo.
        btn.addEventListener("pointerenter", () => {
          previewingGroup = true;
          viewer.renderSelection(g.entities);
        });
        btn.addEventListener("click", (e) => {
          applyGroup(g.entities, !e.shiftKey); // shift-click unions, as elsewhere
          closeMenu();
        });
        ctxMenu.append(btn);
      }
    }

    ctxMenu.classList.remove("hidden");
    // Keep it inside #app: flip to the other side of the cursor near an edge.
    const host = ctxMenu.parentElement;
    const left = cssX + ctxMenu.offsetWidth > (host?.clientWidth ?? 0) ? Math.max(0, cssX - ctxMenu.offsetWidth) : cssX;
    const top = cssY + ctxMenu.offsetHeight > (host?.clientHeight ?? 0) ? Math.max(0, cssY - ctxMenu.offsetHeight) : cssY;
    ctxMenu.style.left = `${left}px`;
    ctxMenu.style.top = `${top}px`;
  });

  // Capture phase, mirroring `dropdownMenu.ts`'s own dismissal discipline: the
  // click that closes the ctxMenu must not also reach the canvas underneath and
  // change the selection.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!ctxMenu || ctxMenu.classList.contains("hidden")) return;
      if (ctxMenu.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    },
    true
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });
  // View snaps (1-6 faces, i isometric). Typing in any input — including the
  // command bar, which also stops propagation — must never move the camera.
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || isTextEntryTarget(e.target as HTMLElement | null)) return;
    const view = viewForKey(e);
    if (!view) return;
    // The view-change hook already schedules the render.
    viewer.setViewDirection(new THREE.Vector3(...view.direction));
  });
}

/** Restricts pickable entity kinds (mesh formats expose only whole "volumes"). */
function setSelectableModes(modes: EntityType[]): void {
  const allowed = new Set(modes);
  let active: HTMLButtonElement | null = null;
  for (const btn of document.querySelectorAll<HTMLButtonElement>(".sel-mode")) {
    const ok = allowed.has(btn.dataset.mode as EntityType);
    btn.disabled = !ok;
    if (ok && (active === null || btn.dataset.mode === selectMode)) active = btn;
  }
  if (active) {
    selectMode = active.dataset.mode as EntityType;
    document.querySelectorAll(".sel-mode").forEach((b) => b.classList.toggle("active", b === active));
    if (selecting) viewer.setSelectionMode(selectMode);
  }
  // Keep the geometric filter form's disabled state in sync when mesh
  // sources restrict the available pick modes (the filter UI lives inside
  // `setupSelectionControls`'s closure, so bounce through the exposed sync).
  (globalThis as unknown as { __syncFilterUi?: () => void }).__syncFilterUi?.();
}

// ── Measurement toolbar (distance/edge length/angle/radius) ────────────────
// Entirely webview-side, display-only overlay — never an edit op, never
// persisted to any sidecar, never a host round trip.

interface MeasurementResult {
  text: string;
  /** Raw numeric measurement in the readout's own unit (mm for length tools,
   * degrees for angle) — what a tolerance-bearing pin freezes as
   * `tolerance.measured`, so the in/out-of-band colour can be re-derived on
   * redisplay without parsing the formatted `text` back into a number. */
  value: number;
  anchor: Vec3;
  /** 2 points to connect with a line (distance/angle), or none (edgeLength/radius). */
  linePoints: Vec3[];
}

function polylinePointAt(flat: Float32Array, i: number): Vec3 {
  return [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]];
}

function midpoint(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function formatMeasure(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toPrecision(5))) : "—";
}

/** Formats a raw millimetre length, converted to `currentDisplayUnit` with its suffix. */
function formatMeasureLength(mmValue: number): string {
  return `${formatMeasure(convertLength(mmValue, currentDisplayUnit))} ${currentDisplayUnit}`;
}

/** Dispatches the completed pick set to the matching pure math in `measurement.ts`.
 * Distance/edgeLength/radius are length-dimensioned and rescale with the
 * current display unit; angle (in degrees) never does. */
function computeMeasurementResult(tool: MeasureTool, picks: MeasurementPick[]): MeasurementResult | null {
  if (tool === "distance") {
    const [a, b] = picks;
    if (!a || !b) return null;
    const value = pointDistance(a.point, b.point);
    return { text: formatMeasureLength(value), value, anchor: midpoint(a.point, b.point), linePoints: [a.point, b.point] };
  }
  if (tool === "edgeLength") {
    const [a] = picks;
    if (!a?.polyline) return null;
    const value = polylineLength(a.polyline);
    return { text: `L = ${formatMeasureLength(value)}`, value, anchor: a.point, linePoints: [] };
  }
  if (tool === "angle") {
    const [a, b] = picks;
    if (!a?.direction || !b?.direction) return null;
    const deg = angleBetweenVectors(a.direction, b.direction);
    if (Number.isNaN(deg)) return null;
    return { text: `${formatMeasure(deg)}°`, value: deg, anchor: midpoint(a.point, b.point), linePoints: [a.point, b.point] };
  }
  if (tool === "radius") {
    const [a] = picks;
    if (!a?.polyline || a.polyline.length < 9) return null;
    const n = a.polyline.length / 3;
    const r = circleRadiusFromArcPoints(
      polylinePointAt(a.polyline, 0),
      polylinePointAt(a.polyline, Math.floor(n / 2)),
      polylinePointAt(a.polyline, n - 1)
    );
    return r === null ? null : { text: `R = ${formatMeasureLength(r)}`, value: r, anchor: a.point, linePoints: [] };
  }
  return null;
}

const measurementState = new MeasurementState();

function setMeasureReadout(text: string, isError = false): void {
  const el = document.getElementById("measure-readout");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("measure-readout-error", isError);
}

/** Maps a `MeasureTool` to its exact-measurement counterpart, or `null` for
 * `"angle"` — `measureExact` (`entityFacts.ts`) has no "angle between two
 * picks" host analogue, only distance/edgeLength/radius. */
function exactMeasureKindFor(tool: MeasureTool): ExactMeasureKind | null {
  return tool === "angle" ? null : tool;
}

/** The most recently completed measurement's tool + resolved picks + result —
 * the source both `#measure-exact-btn` (a `measureExactRequest`, `tool`+
 * `picks` only) and `#measure-pin-btn` (a new {@link Annotation}, needs
 * `result` too) build from. `null` whenever there's no current result to act
 * on (mode just turned on, tool switched, Clear pressed, or the pick set
 * didn't resolve to entity ids). */
let lastMeasurement: { tool: MeasureTool; picks: MeasurementPick[]; result: MeasurementResult } | null = null;
let measureExactRequestId: string | null = null;

/** Shows/hides `#measure-pin-btn` — available whenever there's a completed
 * measurement with at least one resolved entity id, on ANY source kind
 * (unlike `#measure-exact-btn`, which is B-rep only). The tolerance-band
 * fields ride along: they're only meaningful when there's something to pin. */
function refreshPinButton(): void {
  const btn = document.getElementById("measure-pin-btn") as HTMLButtonElement | null;
  if (!btn) return;
  const available = !!lastMeasurement?.picks.some((p) => p.entityId);
  btn.hidden = !available;
  btn.disabled = !available;
  const tolGroup = document.getElementById("measure-tol-group");
  if (tolGroup) tolGroup.hidden = !available;
}

/**
 * Reads one tolerance field as a finite number; `null` when blank or
 * unparseable — the same tolerant-input convention every other numeric
 * webview field uses (bad keystrokes fall back to "not provided", never
 * throw).
 */
function readTolField(id: string): number | null {
  const raw = (document.getElementById(id) as HTMLInputElement | null)?.value?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads the three inline tolerance fields next to 📌 Pin into an
 * {@link AnnotatedTolerance}. A band needs at least Nominal AND +; − defaults
 * to + (symmetric ±). Returns `{ band: undefined, incomplete: true }` when
 * only Nominal was filled so the caller can say so instead of silently
 * ignoring the user's intent.
 */
function readToleranceFields(): { band?: AnnotatedTolerance; incomplete: boolean; problem?: string } {
  const nominal = readTolField("measure-tol-nominal");
  if (nominal === null) return { incomplete: false };
  // The frozen measurement and the ISO tables are in millimetres, so a length
  // band typed beside an inch or metre readout would compare the wrong numbers.
  if (lastMeasurement && lastMeasurement.tool !== "angle" && currentDisplayUnit !== "mm") {
    return { incomplete: true, problem: "Switch the units to mm to pin a tolerance band" };
  }
  const fit = (document.getElementById("measure-tol-fit") as HTMLInputElement | null)?.value.trim();
  if (fit) return fitToleranceBand(nominal, fit);
  const plus = readTolField("measure-tol-plus");
  if (plus === null || plus < 0) {
    return { incomplete: true };
  }
  const minus = readTolField("measure-tol-minus") ?? plus;
  if (minus < 0 || !lastMeasurement) return { incomplete: true };
  return { band: { nominal, plus, minus, measured: lastMeasurement.result.value }, incomplete: false };
}

/** The band an ISO 286 class gives. */
function fitToleranceBand(nominal: number, fit: string): { band?: AnnotatedTolerance; incomplete: boolean; problem?: string } {
  if (!lastMeasurement) return { incomplete: true };
  if (lastMeasurement.tool === "angle") return { incomplete: true, problem: "A fit class applies to lengths, not angles" };
  if (readTolField("measure-tol-plus") !== null || readTolField("measure-tol-minus") !== null) {
    return { incomplete: true, problem: "Use either a fit class or + and −, not both" };
  }
  try {
    const limits = isoFitLimits(nominal, fit);
    const band = { nominal, plus: limits.upper, minus: 0 - limits.lower, fit: limits.fit, measured: lastMeasurement.result.value };
    return { band, incomplete: false };
  } catch (error) {
    return { incomplete: true, problem: (error as Error).message };
  }
}

let annotationIdCounter = 0;

/** Builds a free-text note {@link Annotation} anchored to one picked entity,
 * with its label at the right-clicked world point. Mirrors
 * `annotationFromLastMeasurement`'s id scheme and anchor bucketing. */
function noteAnnotation(text: string, pick: SelectedEntity, point: [number, number, number]): Annotation {
  annotationIdCounter++;
  const bucket = (t: SelectedEntity["entityType"]): string[] => (pick.entityType === t ? [pick.entityId] : []);
  return {
    id: `ann-${Date.now()}-${annotationIdCounter}`,
    tool: "note",
    text,
    anchorPoint: point,
    linePoints: [],
    volumes: bucket("volume"),
    surfaces: bucket("surface"),
    lines: bucket("line"),
    points: bucket("point"),
  };
}

/** The fields of a weld or surface-finish symbol, inside the context menu. */
function symbolForm(first: DrawingSymbol["type"], pin: (tool: SymbolTool, symbol: DrawingSymbol, text: string) => void, cancel: () => void): HTMLElement {
  const form = document.createElement("form");
  form.id = "ctx-symbol-form";
  const row = <T extends HTMLElement>(name: string, field: T): T => {
    const label = document.createElement("label");
    label.append(Object.assign(document.createElement("span"), { textContent: name }), field);
    form.append(label);
    return field;
  };
  const choice = (id: string, options: ReadonlyArray<readonly [string, string]>): HTMLSelectElement => {
    const select = document.createElement("select");
    select.id = id;
    for (const [value, name] of options) select.append(new Option(name, value));
    return select;
  };
  const line = (id: string, placeholder: string): HTMLInputElement => Object.assign(document.createElement("input"), { id, type: "text", placeholder, maxLength: 40 });
  const type = row("Symbol", choice("ctx-symbol-type", [
    ["fillet", "Fillet weld"],
    ["square", "Square butt weld"],
    ["v", "V-groove weld"],
    ["basic", "Finish, any process"],
    ["machined", "Machined finish"],
    ["as-is", "Finish without material removal"],
  ]));
  type.value = first;
  const text = row("Size", line("ctx-symbol-text", "a5"));
  const side = row("Side", choice("ctx-symbol-side", [["arrow", "Arrow side"], ["other", "Other side"], ["both", "Both sides"]]));
  const length = row("Length", line("ctx-symbol-length", "3x50(100)"));
  const tail = row("Process", line("ctx-symbol-tail", "135"));
  const around = row("All around", Object.assign(document.createElement("input"), { id: "ctx-symbol-around", type: "checkbox" }));
  const isWeld = (): boolean => (WELD_TYPES as readonly string[]).includes(type.value);
  const showFields = (): void => {
    for (const field of [side, length, tail, around]) field.parentElement!.hidden = !isWeld();
    text.placeholder = isWeld() ? "a5" : "Ra 3.2";
    text.previousElementSibling!.textContent = isWeld() ? "Size" : "Requirement";
  };
  type.addEventListener("change", showFields);
  showFields();
  const button = Object.assign(document.createElement("button"), { id: "ctx-symbol-pin", type: "submit", textContent: "Pin symbol" });
  form.append(button);
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    cancel();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const tool: SymbolTool = isWeld() ? "weld" : "finish";
    const symbol = readSymbol(tool, { type: type.value, side: side.value, length: length.value, tail: tail.value, allAround: around.checked });
    if (!("problem" in symbol)) pin(tool, symbol, symbolText(text.value));
  });
  return form;
}

/** Builds a new {@link Annotation} from the most recently completed
 * measurement — anchors are bucketed by entity kind exactly like
 * `PartsModel.assign`, since an `Annotation` reuses the identical
 * `EntityIdBag` shape. */
function annotationFromLastMeasurement(): Annotation | null {
  if (!lastMeasurement) return null;
  const { tool, picks, result } = lastMeasurement;
  const volumes: string[] = [];
  const surfaces: string[] = [];
  const lines: string[] = [];
  const points: string[] = [];
  for (const p of picks) {
    if (!p.entityId || !p.entityType) continue;
    const bucket = p.entityType === "volume" ? volumes : p.entityType === "surface" ? surfaces : p.entityType === "line" ? lines : points;
    if (!bucket.includes(p.entityId)) bucket.push(p.entityId);
  }
  if (volumes.length + surfaces.length + lines.length + points.length === 0) return null;
  annotationIdCounter++;
  return {
    id: `ann-${Date.now()}-${annotationIdCounter}`,
    tool,
    text: result.text,
    anchorPoint: result.anchor,
    linePoints: result.linePoints,
    volumes,
    surfaces,
    lines,
    points,
    tolerance: readToleranceFields().band,
  };
}

/** Shows/hides and enables/disables `#measure-exact-btn` based on whether
 * the current measurement could plausibly be refined: a B-rep source, a
 * tool with an exact counterpart, and picks that actually resolved to real
 * entity ids (a measurement can complete from a raw point-in-space pick with
 * no `entityId` in principle, though every current tool always picks a real
 * entity in practice). */
function refreshExactButton(): void {
  const btn = document.getElementById("measure-exact-btn") as HTMLButtonElement | null;
  if (!btn) return;
  const kind = lastMeasurement ? exactMeasureKindFor(lastMeasurement.tool) : null;
  const entityIdA = lastMeasurement?.picks[0]?.entityId;
  const entityIdB = lastMeasurement?.picks[1]?.entityId;
  const available = sourceKind === "brep" && kind !== null && !!entityIdA && (kind !== "distance" || !!entityIdB);
  btn.hidden = !available;
  btn.disabled = !available;
}

function setupMeasureControls(): void {
  const menu = setupDropdown("measure-menu", "measure-dropdown");
  const toggle = document.getElementById("measure-toggle");
  const toolBtns = [...document.querySelectorAll<HTMLButtonElement>(".measure-tool-btn")];
  const clearBtn = document.getElementById("measure-clear");
  const exactBtn = document.getElementById("measure-exact-btn") as HTMLButtonElement | null;
  const pinBtn = document.getElementById("measure-pin-btn") as HTMLButtonElement | null;
  let measuring = false;

  const reflect = () => {
    if (!menu) return;
    menu.trigger.classList.toggle("active", measuring);
    const label = toolBtns.find((b) => b.classList.contains("active"))?.textContent?.trim() ?? "";
    menu.trigger.title = measuring
      ? `Measure mode: on — ${label}`
      : "Measure distances, lengths, angles, and radii";
  };

  const formatPointInActiveSystem = (point: readonly [number, number, number]): string => {
    if (!activeCoordSystemId) return "";
    const sys = planesModel.find(activeCoordSystemId);
    if (!sys) return "";
    const t = transformPointToSystem(sys, [point[0], point[1], point[2]]);
    if (!t) return "";
    if (t.type === "cylindrical") {
      return ` · ${sys.name}: r=${formatMeasureLength(t.coords[0])}, θ=${formatMeasure(t.coords[1])}°, z=${formatMeasureLength(t.coords[2])}`;
    }
    if (t.type === "spherical") {
      return ` · ${sys.name}: r=${formatMeasureLength(t.coords[0])}, θ=${formatMeasure(t.coords[1])}°, φ=${formatMeasure(t.coords[2])}°`;
    }
    return ` · ${sys.name}: (${formatMeasureLength(t.coords[0])}, ${formatMeasureLength(t.coords[1])}, ${formatMeasureLength(t.coords[2])})`;
  };

  viewer.setOnMeasurePick((pick) => {
    const { done, picks } = measurementState.addPick(pick);
    if (!done) {
      viewer.showMeasurementMarker(new THREE.Vector3(...pick.point));
      setMeasureReadout(`Pick another point…${formatPointInActiveSystem(pick.point)}`);
      return;
    }
    const tool = measurementState.getTool();
    const result = computeMeasurementResult(tool, picks);
    if (!result) {
      viewer.clearMeasurementOverlay();
      setMeasureReadout("Couldn't compute a result for that pick — try a different entity.", true);
      lastMeasurement = null;
      refreshExactButton();
      refreshPinButton();
      return;
    }
    viewer.showMeasurementOverlay(
      result.linePoints.map((p) => new THREE.Vector3(...p)),
      new THREE.Vector3(...result.anchor),
      result.text
    );
    setMeasureReadout(`${result.text}${formatPointInActiveSystem(pick.point)}`);
    lastMeasurement = { tool, picks, result };
    refreshExactButton();
    refreshPinButton();
  });

  toggle?.addEventListener("click", () => {
    measuring = !measuring;
    toggle.classList.toggle("active", measuring);
    toggle.setAttribute("aria-checked", String(measuring));
    viewer.setMeasureMode(measuring);
    measurementState.clear();
    viewer.clearMeasurementOverlay();
    setMeasureReadout(measuring ? "Pick a point…" : "");
    lastMeasurement = null;
    refreshExactButton();
    refreshPinButton();
    reflect();
  });

  for (const btn of toolBtns) {
    btn.addEventListener("click", () => {
      measurementState.setTool(btn.dataset.tool as MeasureTool);
      for (const b of toolBtns) b.classList.toggle("active", b === btn);
      viewer.clearMeasurementOverlay();
      setMeasureReadout(measuring ? "Pick a point…" : "");
      lastMeasurement = null;
      refreshExactButton();
      refreshPinButton();
      reflect();
    });
  }

  clearBtn?.addEventListener("click", () => {
    measurementState.clear();
    viewer.clearMeasurementOverlay();
    setMeasureReadout("");
    lastMeasurement = null;
    refreshExactButton();
    refreshPinButton();
  });

  pinBtn?.addEventListener("click", () => {
    const annotation = annotationFromLastMeasurement();
    if (!annotation) return;
    // A half-filled band (Nominal without +) still pins — but says so rather
    // than silently dropping the user's intent.
    const { incomplete, problem } = readToleranceFields();
    annotationsModel.push(annotation);
    const missing = problem ? `Pinned without a tolerance band. ${problem}` : "Pinned without a tolerance band — fill Nominal and +";
    setStatus(incomplete && !annotation.tolerance ? missing : "Pinned measurement");
  });

  exactBtn?.addEventListener("click", () => {
    if (!lastMeasurement) return;
    const kind = exactMeasureKindFor(lastMeasurement.tool);
    const entityIdA = lastMeasurement.picks[0]?.entityId;
    const entityIdB = lastMeasurement.picks[1]?.entityId ?? undefined;
    if (!kind || !entityIdA) return;
    const requestId = `${Date.now()}-${Math.random()}`;
    measureExactRequestId = requestId;
    exactBtn.disabled = true;
    setMeasureReadout(`${document.getElementById("measure-readout")?.textContent ?? ""} · computing exact…`);
    post({ type: "measureExactRequest", requestId, kind, entityIdA, entityIdB });
  });
}

document.getElementById("fit")?.addEventListener("click", () => viewer.fitView());
// #grid lives in the View ▾ menu now — setupViewMenu() owns it, so it can keep
// the menu item's `aria-checked` tick in sync with the real grid state.
document.getElementById("screenshot")?.addEventListener("click", () => post({ type: "screenshotButtonClicked" }));

// Presentation recordings (roadmap "Presentation captures"): capture the
// WebGL canvas via canvas.captureStream + MediaRecorder for a turntable orbit,
// an explode-opening animation, or a sweep through the document's
// configurations, then post the movie to the host for saving. Clicking an
// item again stops early. The probe measured 120 frames encoding in ~4 s at
// ~1 MB in this harness.
type RecordingKind = "turntable" | "explode" | "configuration-sweep";
interface ActiveRecording {
  kind: RecordingKind;
  rec: MediaRecorder;
  chunks: Blob[];
  mime: string;
  raf: number;
  cleanup?: () => void;
}
let activeRecording: ActiveRecording | null = null;
let recordingEncoding = false;
/** A configuration-sweep recording waiting for the host's reloaded `geometry`;
 * resolved by the `geometry` handler below, and immediately on stop so a
 * cancelled sweep never leaves the async loop pending. */
let geometryWaiter: { resolve: (ok: boolean) => void } | null = null;

function recordingButtonId(kind: RecordingKind): string {
  return kind === "turntable" ? "record-turntable" : kind === "explode" ? "record-explode" : "record-config-sweep";
}
function recordingLabel(kind: RecordingKind): string {
  return kind === "turntable" ? "Turntable" : kind === "explode" ? "Explode" : "Configuration sweep";
}

function stopRecording(kind?: RecordingKind): void {
  const active = activeRecording;
  if (!active || (kind && active.kind !== kind)) return;
  activeRecording = null;
  document.getElementById(recordingButtonId(active.kind))?.setAttribute("aria-checked", "false");
  const waiter = geometryWaiter;
  geometryWaiter = null;
  waiter?.resolve(false);
  try {
    active.cleanup?.();
  } finally {
    if (active.rec.state !== "inactive") {
      active.rec.stop();
    } else {
      recordingEncoding = false;
      setStatus(`${recordingLabel(active.kind)} recording stopped.`);
    }
  }
}

function startRecording(kind: RecordingKind, cleanup?: () => void): ActiveRecording | null {
  if (recordingEncoding) {
    setStatus("A recording is still finishing — wait a moment and try again.", true);
    return null;
  }
  let canvas: HTMLCanvasElement | null = null;
  for (const cnv of document.querySelectorAll<HTMLCanvasElement>("#app canvas")) {
    if (cnv.getContext("webgl2")) { canvas = cnv; break; }
  }
  if (!canvas || typeof MediaRecorder === "undefined") {
    setStatus("Recording is not available in this webview (no WebGL canvas or MediaRecorder).", true);
    return null;
  }
  const mime = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) {
    setStatus("Recording is not available: no supported video mime type.", true);
    return null;
  }
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime, videoBitsPerSecond: 5_000_000 });
  const active: ActiveRecording = { kind, rec, chunks: [], mime, raf: 0, cleanup };
  activeRecording = active;
  recordingEncoding = true;
  rec.ondataavailable = (e) => { if (e.data.size) active.chunks.push(e.data); };
  rec.onstop = async () => {
    try {
      const blob = new Blob(active.chunks, { type: mime });
      active.chunks = [];
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 65536) bin += String.fromCharCode(...bytes.subarray(i, i + 65536));
      post({ type: "recordTurntable", dataB64: btoa(bin), mime, kind });
      setStatus(`${recordingLabel(kind)} recording stopped (${bytes.length} bytes) — choose where to save it…`);
    } finally {
      recordingEncoding = false;
    }
  };
  document.getElementById(recordingButtonId(kind))?.setAttribute("aria-checked", "true");
  try {
    rec.start(200);
    // Draw at least one frame after the recorder starts: a static canvas can
    // otherwise yield an empty movie when a configuration sweep is stopped
    // while still waiting for its first reloaded geometry.
    viewer.requestRender();
  } catch (err) {
    activeRecording = null;
    recordingEncoding = false;
    document.getElementById(recordingButtonId(kind))?.setAttribute("aria-checked", "false");
    try { cleanup?.(); } catch { /* ignore */ }
    setStatus(`Recording failed to start: ${(err as Error).message}`, true);
    return null;
  }
  return active;
}

async function toggleTurntable(): Promise<void> {
  if (activeRecording?.kind === "turntable") { stopRecording("turntable"); return; }
  if (activeRecording) { setStatus("Stop the active recording first.", true); return; }
  const active = startRecording("turntable");
  if (!active) return;
  setStatus("Recording turntable… (click Record turntable again to stop)");
  let frames = 0;
  const step = (): void => {
    if (activeRecording !== active) return;
    viewer.rotateView(360 / 120, 0);
    frames++;
    if (frames >= 120) { stopRecording("turntable"); return; }
    active.raf = requestAnimationFrame(step);
  };
  active.raf = requestAnimationFrame(step);
}

async function toggleExplodeRecording(): Promise<void> {
  if (activeRecording?.kind === "explode") { stopRecording("explode"); return; }
  if (activeRecording) { setStatus("Stop the active recording first.", true); return; }
  const model = viewer.getModel();
  if (!model) { setStatus("Open a model before recording an exploded view.", true); return; }
  if (posePreviewBases) { clearAssemblyPreview(); assemblyPanel.reset(false); }
  const bases = captureExplodeBase(model);
  if (bases.length === 0) { setStatus("Nothing to explode — the model has no solid groups.", true); return; }
  const active = startRecording("explode", () => {
    resetExplodePreview(bases);
    viewer.requestRender();
  });
  if (!active) return;
  applyExplodePreview(bases, 0);
  viewer.requestRender();
  setStatus("Recording exploded view opening… (click Record explode again to stop)");
  const FRAMES = 90;
  let frame = 0;
  const step = (): void => {
    if (activeRecording !== active) return;
    frame++;
    applyExplodePreview(bases, Math.min(1, frame / FRAMES));
    viewer.requestRender();
    if (frame >= FRAMES) { stopRecording("explode"); return; }
    active.raf = requestAnimationFrame(step);
  };
  active.raf = requestAnimationFrame(step);
}

async function toggleConfigSweepRecording(): Promise<void> {
  if (activeRecording?.kind === "configuration-sweep") { stopRecording("configuration-sweep"); return; }
  if (activeRecording) { setStatus("Stop the active recording first.", true); return; }
  const state = configurationsModel.state;
  if (state.configurations.length === 0) {
    setStatus("No configurations to sweep — add at least one configuration first.", true);
    return;
  }
  const originalActive = state.activeConfiguration ?? null;
  const states: Array<string | null> = [null, ...state.configurations.map((c) => c.name)];
  const active = startRecording("configuration-sweep", () => {
    if ((configurationsModel.active ?? null) !== originalActive) configurationsModel.activate(originalActive);
  });
  if (!active) return;
  setStatus("Recording configuration sweep… (click Record configuration sweep again to stop)");

  const dwell = (frames = 30): Promise<void> =>
    new Promise((resolve) => {
      let n = 0;
      const tick = (): void => {
        if (activeRecording !== active) { resolve(); return; }
        viewer.requestRender();
        n++;
        if (n >= frames) { resolve(); return; }
        active.raf = requestAnimationFrame(tick);
      };
      active.raf = requestAnimationFrame(tick);
    });
  const waitGeometry = (): Promise<boolean> =>
    new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter = {
        resolve: (ok: boolean) => {
          if (timer !== undefined) clearTimeout(timer);
          if (geometryWaiter === waiter) geometryWaiter = null;
          resolve(ok);
        },
      };
      timer = setTimeout(() => waiter.resolve(false), 60_000);
      geometryWaiter = waiter;
    });

  void (async () => {
    for (const name of states) {
      if (activeRecording !== active) return;
      const label = name ?? "Base";
      if ((configurationsModel.active ?? null) !== name) {
        if (pristineMesh) {
          const err = configurationsModel.activate(name);
          if (err) { setStatus(`Configuration sweep: ${err}`, true); stopRecording("configuration-sweep"); return; }
          await dwell(2);
        } else {
          const wait = waitGeometry();
          const err = configurationsModel.activate(name);
          if (err) { setStatus(`Configuration sweep: ${err}`, true); stopRecording("configuration-sweep"); return; }
          const ok = await wait;
          if (activeRecording !== active) return;
          if (!ok) { setStatus(`Configuration sweep: timed out waiting for ${label} geometry.`, true); stopRecording("configuration-sweep"); return; }
        }
      }
      await dwell();
      if (activeRecording !== active) return;
    }
    stopRecording("configuration-sweep");
  })();
}

document.getElementById("record-turntable")?.addEventListener("click", () => { void toggleTurntable(); });
document.getElementById("record-explode")?.addEventListener("click", () => { void toggleExplodeRecording(); });
document.getElementById("record-config-sweep")?.addEventListener("click", () => { void toggleConfigSweepRecording(); });
document.getElementById("tree-close")?.addEventListener("click", () => {
  treePanel.hide();
  window.dispatchEvent(new Event("resize"));
});
document.getElementById("tree-toggle")?.addEventListener("click", () => {
  if (panelEl.classList.contains("visible") && panelEl.classList.contains("panel-away")) {
    panelEl.dispatchEvent(new Event("show-panel", { bubbles: true }));
  } else {
    treePanel.toggle();
    if (panelEl.classList.contains("visible")) panelEl.dispatchEvent(new Event("show-panel", { bubbles: true }));
  }
  window.dispatchEvent(new Event("resize"));
});

// ── View-manipulation control panel ──────────────────────────────────────
// Wire the panel inside a guard so a failure here can never block the `ready`
// handshake below, or the host never sends the model and the webview stays blank.
function setupViewControls(): void {
  const panel = document.getElementById("view-controls");
  const toggle = document.getElementById("vc-toggle");
  // The overflow popover ("⋯" at the end of the dock row). Registered like every
  // toolbar menu, so single-open, outside-click dismissal that does not leak to
  // the canvas, Escape-returns-focus and arrow navigation all come for free — this
  // one call is the entire JS cost of the popover. Its contents are the controls
  // that moved off the bar; they keep their ids, so the setup functions below (and
  // setupClippingControls / setupPlanesControls / setupAppearanceControls, which
  // run later) find them exactly as before. `null` when the markup is absent.
  const moreMenu = setupDropdown("vc-more", "vc-more-dropdown");
  toggle?.addEventListener("click", () => {
    const collapsed = panel?.classList.toggle("collapsed") ?? false;
    // The chevron is one SVG glyph; CSS flips it off `#view-controls.collapsed`.
    toggle.title = collapsed ? "Show controls" : "Hide controls";
    // The glyph flips but an aria-label does not follow `title`, so a screen
    // reader kept announcing "Hide controls" over a collapsed bar.
    toggle.setAttribute("aria-label", toggle.title);
    // The popover lives inside the body that just got display:none — close it, or
    // its trigger keeps a stale aria-expanded="true".
    if (collapsed) moreMenu?.close();
  });

  let rotateStep = 45;
  for (const btn of document.querySelectorAll<HTMLButtonElement>(".seg-btn")) {
    btn.addEventListener("click", () => {
      rotateStep = Number(btn.dataset.step);
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  }

  const on = (id: string, handler: () => void) =>
    document.getElementById(id)?.addEventListener("click", handler);

  on("rot-left", () => viewer.rotateView(rotateStep, 0));
  on("rot-right", () => viewer.rotateView(-rotateStep, 0));
  on("rot-up", () => viewer.rotateView(0, -rotateStep));
  on("rot-down", () => viewer.rotateView(0, rotateStep));
  on("pan-left", () => viewer.panView(0.15, 0));
  on("pan-right", () => viewer.panView(-0.15, 0));
  on("pan-up", () => viewer.panView(0, 0.15));
  on("pan-down", () => viewer.panView(0, -0.15));
  on("zoom-in", () => viewer.zoomView(0.8));
  on("zoom-out", () => viewer.zoomView(1.25));
  on("view-fit", () => viewer.fitView());
  on("view-reset", () => viewer.resetView());
}

// ── File menu (top menu bar) ──────────────────────────────────────────────
// A "File ▾" dropdown with Open / Save / Save As / Export. Save flushes the
// sidecars (the CAD file is read-only); Save As and Export both reuse the
// existing export flow. Wired inside the same guard as the view controls so a
// failure here can never block the `ready` handshake below.
/**
 * Converts an imported SVG's shape elements into standalone `addPolyline`
 * ops (roadmap "SVG import → profile ops", closed, then widened for "3D
 * text via outline import") — genuinely no new kernel surface, since
 * `addPolyline` already exists exactly for "straight edges through points
 * in order." One op per subpath (a single `<path d="...">` with a hole,
 * e.g. a letter "O", parses into TWO subpaths and becomes two separate
 * `addPolyline` ops — matching how `Build → Surface` already treats each
 * closed loop as its own entity to select later, and how `Build → Surface`
 * can now also combine an outer loop with its holes into one face — see
 * `occtOperations.ts`'s `addSurfaceFromLines`).
 *
 * Parsing (`parseSvgDocument`) and placement (`svgSubpathsToPolylineOps`)
 * both live in the shared, pure `svgImport.ts` — the same functions the
 * `import_svg` MCP tool uses, so the two import paths can never disagree on
 * what an SVG document means.
 */
function importSvgPaths(svgText: string): void {
  if (sourceKind === "mesh") {
    // addPolyline is BREP_ONLY_OPS (meshes have no sketch/exact topology) —
    // same scope as every other wireframe/2D-profile op in this codebase.
    // Caught here, before pushing anything, rather than letting the ops
    // silently no-op in `applyEditsMesh`'s BREP_ONLY_OPS skip — a user
    // importing an SVG deserves to know why nothing appeared.
    setStatus("SVG import builds sketch polylines, which are B-rep only — open a STEP/IGES/BREP file to use it.", true);
    return;
  }
  const { subpaths, warnings } = parseSvgDocument(svgText);
  const placements = svgSubpathsToPolylineOps(subpaths);
  for (const p of placements) editsModel.push({ op: "addPolyline", points: p.points, closed: p.closed });
  const imported = placements.length;
  const warningSuffix = warnings.length > 0 ? ` (${warnings.join("; ")})` : "";
  if (imported === 0) {
    setStatus(`No usable paths found in that SVG (no recognized shape elements, or every one was degenerate).${warningSuffix}`, true);
    return;
  }
  setStatus(`Imported ${imported} path${imported === 1 ? "" : "s"} from SVG as sketch polylines.${warningSuffix}`);
}

/**
 * Converts a DXF file's entities into standalone sketch ops (the "SVG/DXF import → profile ops" feature,
 * #1 Phase 1). `parseDxf` already returns validated `EditOp`s (one per
 * LINE/CIRCLE/ARC, per-vertex arcs/lines for LWPOLYLINE/POLYLINE with bulges,
 * otherwise a single closed/open addPolyline/spline) — this just pushes them.
 * Flat XY at z=0, Y-up native, 1 DXF unit = 1mm, same as SVG placement but
 * without the Y-negation (DXF is already Y-up).
 */
function importDxfPaths(dxfText: string): void {
  if (sourceKind === "mesh") {
    setStatus("DXF import builds sketch primitives, which are B-rep only — open a STEP/IGES/BREP file to use it.", true);
    return;
  }
  const { ops, warnings } = parseDxf(dxfText);
  if (ops.length === 0) {
    // Surface parse warnings (e.g. no ENTITIES) if any, otherwise generic
    const hint = warnings[0] ?? "No usable entities found (supported: LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC, SPLINE).";
    setStatus(hint, true);
    return;
  }
  for (const op of ops) editsModel.push(op);
  const suffix = warnings.length > 0 ? ` (${warnings.join("; ")})` : "";
  setStatus(`Imported ${ops.length} entit${ops.length === 1 ? "y" : "ies"} from DXF as sketch primitives.${suffix}`);
}

function setupFileMenu(): void {
  const menu = setupDropdown("file-menu", "file-dropdown");
  if (!menu) return;

  const item = (id: string, msg: () => void) =>
    document.getElementById(id)?.addEventListener("click", () => {
      menu.close();
      msg();
    });

  item("menu-new", () => post({ type: "newBlank" }));
  item("menu-open", () => post({ type: "openFile" }));
  item("menu-save", () => post({ type: "saveSidecars" }));
  item("menu-saveas", () => post({ type: "exportRequest" }));
  item("menu-export", () => post({ type: "exportRequest" }));
  item("menu-save-preprocess", () => post({ type: "savePreprocessRequest" }));
  item("menu-load-preprocess", () => post({ type: "loadPreprocessRequest" }));
  item("menu-import-svg", () => post({ type: "importSvgRequest" }));
  item("menu-import-dxf", () => post({ type: "importDxfRequest" }));
  item("menu-naca", () => nacaDialog.openSection());
  item("menu-wing", () => nacaDialog.openWing());
  item("menu-report-issue", () => post({ type: "reportIssueRequest" }));
  item("menu-export-svg", () => post({ type: "exportSvgRequest" }));
  item("menu-export-dxf", () => post({ type: "exportDxfRequest" }));
  item("menu-export-drawing", () => post({ type: "exportDrawingRequest" }));
  item("menu-export-sheet", () => post({ type: "exportSheetRequest" }));
}

/**
 * The toolbar's View ▾ menu: the Grid and Edges display toggles plus the
 * one-shot Screenshot action. Grid/Edges are `menuitemcheckbox`es whose
 * `aria-checked` drives the tick in the menu (see `viewer.css`), so both need
 * their real current state — Grid's comes back from `toggleGrid()` because the
 * initial value is seeded from the `cadPreview.showGridAndAxesOnOpen` setting
 * via `applyDefaults()`, not assumed on.
 */
function setupViewMenu(): void {
  const menu = setupDropdown("view-menu", "view-dropdown");
  rememberFolds(document.getElementById("view-dropdown"), "viewer.menu.cad.view");

  const grid = document.getElementById("grid");
  grid?.addEventListener("click", () => {
    grid.setAttribute("aria-checked", String(viewer.toggleGrid()));
    refreshBrowser();
  });
  grid?.setAttribute("aria-checked", String(viewer.isGridVisible()));

  // Grid/entity snapping (roadmap "Grid and entity snapping", closed) —
  // session-only booleans read by the Transform Gizmo's `onChange` handler
  // above; clicks inside this dropdown don't close it (established "flip a
  // mode, keep the panel open" convention this menu already follows).
  const snapGridBtn = document.getElementById("snap-grid");
  snapGridBtn?.addEventListener("click", () => {
    snapToGridEnabled = !snapToGridEnabled;
    snapGridBtn.setAttribute("aria-checked", String(snapToGridEnabled));
  });
  const snapPointsBtn = document.getElementById("snap-points");
  snapPointsBtn?.addEventListener("click", () => {
    snapToPointsEnabled = !snapToPointsEnabled;
    snapPointsBtn.setAttribute("aria-checked", String(snapToPointsEnabled));
  });

  // Split view (roadmap "Split view", Phase 2) — the View ▾ layout picker:
  // four mutually-exclusive pane layouts over one scene (one renderer, one
  // canvas — panes are scissored viewports). Only camera state is per-pane;
  // everything else (display mode, clip plane, selection, overlays) stays
  // global. The active button mirrors the current layout; a layout change
  // also updates the pane dividers and persists via `scheduleViewSave`.
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#layout-group .layout-btn")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.layout as ReturnType<typeof viewer.getPaneLayout>;
      if (!next || next === viewer.getPaneLayout()) return;
      viewer.setPaneLayout(next);
      reflectLayoutPicker(next);
      setPaneDividersForLayout(next);
      // A layout change is a user view change — persist it. `viewer`'s
      // `onViewChanged` may not fire for this (the kept pane's camera didn't
      // move), so call explicitly rather than relying on the change event.
      scheduleViewSave();
    });
  }
  reflectLayoutPicker(viewer.getPaneLayout());

  const linkBtn = document.getElementById("link-cameras");
  linkBtn?.addEventListener("click", () => {
    const enabled = linkBtn.getAttribute("aria-checked") !== "true";
    // Optimistic reflect — authoritative state comes back via `camerasLinked`.
    linkBtn.setAttribute("aria-checked", String(enabled));
    post({ type: "setCamerasLinked", enabled });
  });

  // Saved view bookmarks (roadmap "Saved view bookmarks", closed) — a named
  // collection of inspection viewpoints for this document, persisted as a
  // top-level `bookmarks` sibling of `view` in `<model>.view.json` (see
  // `src/viewStateSidecar.ts`). Restoring reframes the FOCUSED pane from the
  // current bbox and never touches the split layout.
  const bookmarkSaveBtn = document.getElementById("bookmark-save");
  const bookmarkNameRow = document.getElementById("bookmark-name-row");
  const bookmarkNameInput = document.getElementById("bookmark-name-input") as HTMLInputElement | null;
  const showBookmarkNameRow = (show: boolean) => {
    bookmarkNameRow?.classList.toggle("hidden", !show);
    if (show && bookmarkNameInput) {
      bookmarkNameInput.value = "";
      bookmarkNameInput.focus();
    }
  };
  bookmarkSaveBtn?.addEventListener("click", () => {
    // Clicks inside the panel deliberately leave it open (the dropdownMenu
    // convention) — the name field lives in the menu itself, so keep it open
    // and move focus into the field (webviews block `prompt()`).
    showBookmarkNameRow(bookmarkNameRow?.classList.contains("hidden") !== false);
  });
  const commitBookmarkName = () => {
    const name = (bookmarkNameInput?.value ?? "").trim();
    showBookmarkNameRow(false);
    menu?.close();
    if (name === "") return;
    if (viewBookmarks.some((b) => b.name === name)) {
      setStatus(`A bookmark named "${name}" already exists — use Replace on its row to overwrite it.`, true);
      return;
    }
    viewBookmarks = [...viewBookmarks, captureBookmark(name)];
    renderBookmarkList();
    scheduleViewSave();
    setStatus(`Saved bookmark "${name}".`);
  };
  bookmarkNameInput?.addEventListener("keydown", (e) => {
    // A text field owns its arrows for caret motion (the `focusablesIn`
    // contract) — stop them reaching the menu's roving navigation.
    e.stopPropagation();
    if (e.key === "Enter") commitBookmarkName();
    else if (e.key === "Escape") showBookmarkNameRow(false);
  });
  // `blur` fires when the menu closes mid-typing (the dismissing pointerdown
  // closes the panel, detaching the input): committing there would save a
  // half-typed name the user never confirmed, so blur only hides the row.
  bookmarkNameInput?.addEventListener("blur", () => showBookmarkNameRow(false));
  const bookmarkNameOk = document.getElementById("bookmark-name-ok");
  // `mousedown` + preventDefault keeps focus in the input: without it, the
  // mousedown blurs the field (hiding this row via the `blur` handler above)
  // before the click dispatches, and the commit never runs.
  bookmarkNameOk?.addEventListener("mousedown", (e) => e.preventDefault());
  bookmarkNameOk?.addEventListener("click", commitBookmarkName);
  document.getElementById("bookmark-name-cancel")?.addEventListener("click", () => showBookmarkNameRow(false));
  renderBookmarkList();

  // #edges is owned by setupAppearanceControls() — it holds the visibility
  // flag; this only reflects it. Screenshot is one-shot, so it dismisses.
  document.getElementById("screenshot")?.addEventListener("click", () => menu?.close());
}

/** Syncs the picker's `.active` class to `layout` — called from the picker
 * click handler and from `applyViewState`'s restore path. */
function reflectLayoutPicker(layout: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#layout-group .layout-btn")) {
    btn.classList.toggle("active", btn.dataset.layout === layout);
  }
}

/** Shows/hides the two thin DOM dividers between split-view panes — pure
 * visual separators over the single canvas (pointer-events: none; the panes
 * they delineate share that one canvas, so there is nothing to hit-test).
 * `1×2` shows only the vertical divider, `2×1` only the horizontal, `2×2`
 * both, `1×1` neither. Kept as a named export helper so `applyViewState`'s
 * restore path can also sync dividers without re-dispatching a picker click. */
function setPaneDividersForLayout(layout: string): void {
  document.getElementById("pane-divider-v")?.classList.toggle("hidden", layout !== "1x2" && layout !== "2x2");
  document.getElementById("pane-divider-h")?.classList.toggle("hidden", layout !== "2x1" && layout !== "2x2");
}
/** Backwards-compat alias for older call sites/tests that used the boolean form. */
function setPaneDividersVisible(visible: boolean): void {
  setPaneDividersForLayout(visible ? "2x2" : "1x1");
}

/**
 * Drop a CAD/mesh file onto the viewer to open it. `dragover` must call
 * `preventDefault()` or the browser never fires `drop`. Whether the dropped
 * `File` exposes a real filesystem path (`.path`, a legacy, non-standard
 * Electron extension to the DOM `File` object) is VS Code/Electron-version
 * dependent — **Electron 32 (Aug 2024) removed it outright** in favor of
 * `webUtils.getPathForFile()`, which needs a preload/Node context a webview's
 * content script never has, so `path` reads `undefined` on any VS Code build
 * from roughly mid-2025 onward (VS Code moved to Electron 34 around its Feb
 * 2025 insiders milestone). When it isn't there, fall back to the plain
 * `{type:"openFile"}` message (opens the normal dialog) rather than silently
 * doing nothing — this fallback is the realistic path on a modern install,
 * not just a defensive edge case. See AGENTS.md for the full trail.
 */
function setupDragAndDrop(): void {
  app.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  app.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    const path = (file as (File & { path?: string }) | undefined)?.path;
    if (path) post({ type: "openPath", path });
    else post({ type: "openFile" });
  });
}

/** Handle returned by {@link setupAppearanceControls} so persisted view state
 * (roadmap "View-state persistence", closed) can restore ortho/display-mode
 * through the SAME code the user's own toolbar clicks use — one place that
 * drives the viewer call, the button state, and (via `scheduleViewSave()`
 * inside the click handlers themselves) the autosave, instead of restore and
 * click duplicating that logic and risking drift. */
interface AppearanceControlsHandle {
  applyOrtho(enabled: boolean): void;
  /** Re-reads the focused pane's projection state onto the button's
   * label/active class WITHOUT changing it — used when the focused pane
   * changes (split view), since projection is per-pane and the new focus may
   * carry the opposite mode even though the user clicked no projection
   * control. */
  reflectOrtho(): void;
  applyDisplayMode(mode: DisplayMode): void;
  /** Restores persisted zebra settings onto the controls and the viewer. */
  reflectZebra(z: ZebraSettings): void;
}

/**
 * Appearance controls: Edges toolbar toggle (discrete on/off, like Wireframe/
 * Grid), background swatch + opacity slider (continuous, `#view-controls`'
 * "Appearance" group). Edges/background/opacity stay session-only — never
 * persisted, mirroring `setWireframe`/`toggleGrid`'s "always wins once set"
 * precedent. Ortho and Display mode ARE persisted (see `ViewState`); their
 * `apply*` methods are shared between the user's own click and
 * `applyInitialViewIfNeeded`'s restoration.
 */
function setupAppearanceControls(): AppearanceControlsHandle {
  let edgesVisible = true;
  const edgesBtn = document.getElementById("edges");
  edgesBtn?.addEventListener("click", () => {
    edgesVisible = !edgesVisible;
    viewer.setEdgesVisible(edgesVisible);
    // Drives the tick on the View ▾ menu's checkable item.
    edgesBtn.setAttribute("aria-checked", String(edgesVisible));
  });

  // Roadmap "Display-edge classification, as a flag", closed — declutters
  // tangent NURBS-patch-seam edges while leaving genuine feature edges
  // alone. Defaults to unchecked/shown (`smoothEdgesShown = true`), matching
  // every pre-existing document's current look.
  let smoothEdgesShown = true;
  const hideSmoothEdgesBtn = document.getElementById("hide-smooth-edges");
  hideSmoothEdgesBtn?.addEventListener("click", () => {
    smoothEdgesShown = !smoothEdgesShown;
    viewer.setSmoothEdgesVisible(smoothEdgesShown);
    hideSmoothEdgesBtn.setAttribute("aria-checked", String(!smoothEdgesShown));
  });

  // Roadmap "Optional small-detail edge suppression" Phase 1 — hides straight
  // edges between small faces (fillet-band seams on analytic bodies), opt-in
  // and host-classified (`EncodedEdge.detail`). Defaults to unchecked/shown.
  let detailEdgesShown = true;
  const hideDetailEdgesBtn = document.getElementById("hide-detail-edges");
  hideDetailEdgesBtn?.addEventListener("click", () => {
    detailEdgesShown = !detailEdgesShown;
    viewer.setDetailEdgesVisible(detailEdgesShown);
    hideDetailEdgesBtn.setAttribute("aria-checked", String(!detailEdgesShown));
  });

  const roleGlyphsBtn = document.getElementById("role-glyphs");
  roleGlyphsBtn?.addEventListener("click", () => {
    setRoleGlyphsEnabled(!roleGlyphsOn, true);
  });

  document.getElementById("vc-background")?.addEventListener("input", (e) => {
    viewer.setBackground((e.target as HTMLInputElement).value);
  });

  document.getElementById("vc-opacity")?.addEventListener("input", (e) => {
    viewer.setOpacity(Number((e.target as HTMLInputElement).value) / 100);
  });

  const orthoBtn = document.getElementById("vc-ortho");
  const reflectOrtho = () => {
    if (orthoBtn) {
      orthoBtn.textContent = viewer.isOrthographic() ? "Ortho" : "Persp";
      orthoBtn.classList.toggle("active", viewer.isOrthographic());
    }
  };
  const applyOrtho = (enabled: boolean) => {
    viewer.setOrthographic(enabled);
    reflectOrtho();
  };
  orthoBtn?.addEventListener("click", () => {
    applyOrtho(!viewer.isOrthographic());
    scheduleViewSave();
  });
  document.getElementById("vc-unit")?.addEventListener("change", (e) => {
    setDisplayUnit((e.target as HTMLSelectElement).value as DisplayUnit);
  });

  // Grid snap spacing (roadmap "Grid and entity snapping", closed) — a
  // plain number, not a parametric-expression field like the Edits panel's
  // op params, so a non-positive/unparsable value just falls back to
  // `gridSnapSize`'s last-good value (same tolerant-input spirit as every
  // other session-only Appearance control, no error toast for a bad keystroke).
  document.getElementById("vc-grid-size")?.addEventListener("input", (e) => {
    const n = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(n) && n > 0) gridSnapSize = n;
  });

  // Display mode replaces the old standalone Wireframe toolbar toggle —
  // Shaded/Wireframe are two of six mutually exclusive states now (see
  // src/webview/displayMode.ts). A material-affecting switch (Flat swaps the
  // active material instance) needs colours/selection re-applied afterward —
  // refreshColors() already does both, the same contract setModel() relies on.
  const modeBtns = [...document.querySelectorAll<HTMLButtonElement>(".display-mode-btn")];
  const applyDisplayMode = (mode: DisplayMode) => {
    viewer.setDisplayMode(mode);
    refreshColors();
    for (const b of modeBtns) b.classList.toggle("active", b.dataset.mode === mode);
    const legend = document.getElementById("geometry-legend");
    if (legend) legend.hidden = mode !== "geometry";
    const zebraGroup = document.getElementById("vc-zebra-group");
    if (zebraGroup) zebraGroup.hidden = mode !== "zebra";
  };
  const zebraCount = document.getElementById("vc-zebra-count") as HTMLInputElement | null;
  const zebraAxis = document.getElementById("vc-zebra-axis") as HTMLSelectElement | null;
  const zebraFromInputs = (): void => {
    const z = parseZebra({ count: Number(zebraCount?.value), axis: zebraAxis?.value });
    if (z) viewer.setZebra(z);
  };
  const reflectZebra = (z: ZebraSettings): void => {
    if (zebraCount) zebraCount.value = String(z.count);
    if (zebraAxis) zebraAxis.value = z.axis;
    viewer.setZebra(z);
  };
  for (const el of [zebraCount, zebraAxis]) {
    el?.addEventListener("input", () => {
      zebraFromInputs();
      scheduleViewSave();
    });
  }
  for (const btn of modeBtns) {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode ?? "";
      if (!isDisplayMode(mode)) return;
      applyDisplayMode(mode);
      scheduleViewSave();
    });
  }

  return { applyOrtho, reflectOrtho, applyDisplayMode, reflectZebra };
}

/** `null` clip state means clipping is off (mirrors `ViewState.clip`). */
type ClipState = ClipPlaneState | null;

/** Handle returned by {@link setupClippingControls}, letting persisted view
 * state restore the clip plane through the same code the toolbar uses, and
 * letting the view-state save gather the clip plane's current settings
 * (`clipAxis`/`clipEnabled`/`offsetFrac` are this function's own closure
 * state, with no other way to read them from outside). */
interface ClippingControlsHandle {
  applyState(state: ClipState, extra?: { clipPlanes?: ClipPlaneState[]; clipBox?: ClipBoxState | null }): void;
  getState(): ClipState;
  getPlanes(): ClipPlaneState[] | undefined;
  getBox(): ClipBoxState | null;
  /** Enables/disables the two derive buttons for the current selection.
   * Called from `renderHighlight()`, the single choke point every selection
   * mutation already funnels through. */
  reflectSelection(): void;
  /** Applies a plane derived from picked geometry: orients it toward the bulk
   * of the model, stores it as the custom normal, and turns clipping on. */
  applyDerivedPlane(normal: THREE.Vector3, throughPoint: THREE.Vector3, label: string): void;
}

/**
 * Live clipping/section planes (up to 3) and optional 6-plane section box —
 * display-only, distinct from the `section` edit op.
 */
function setupClippingControls(): ClippingControlsHandle {
  let clipAxis: ClipAxis = "x";
  let clipEnabled = false;
  let customNormal: THREE.Vector3 | null = null;
  let customLabel = "";
  let usingCustom = false;
  let offsetFrac = 0;
  let extraPlanes: ClipPlaneState[] = [];
  let activeSlot = 0;
  let boxState: ClipBoxState | null = null;

  const allSegments = [...document.querySelectorAll<HTMLButtonElement>(".clip-axis")];
  const customBtn = document.getElementById("clip-custom") as HTMLButtonElement | null;
  const axisBtns = allSegments.filter((b) => b.dataset.axis !== undefined);
  const offsetSlider = document.getElementById("clip-offset") as HTMLInputElement | null;
  const toggleBtn = document.getElementById("clip-toggle");
  const slotsWrap = document.getElementById("clip-slots") as HTMLElement | null;
  const addPlaneBtn = document.getElementById("clip-add-plane") as HTMLButtonElement | null;
  const boxToggleBtn = document.getElementById("clip-box-toggle") as HTMLButtonElement | null;
  const faceBtn = document.getElementById("clip-from-face") as HTMLButtonElement | null;
  const pointsBtn = document.getElementById("clip-from-points") as HTMLButtonElement | null;

  const modelBox = (): THREE.Box3 | null => {
    const model = viewer.getModel();
    if (!model) return null;
    const box = new THREE.Box3().setFromObject(model);
    return box.isEmpty() ? null : box;
  };

  const slot0State = (): ClipPlaneState => ({
    axis: clipAxis,
    offsetFrac,
    ...(usingCustom && customNormal ? { normal: customNormal.toArray() as [number, number, number] } : {}),
  });

  const activePlaneState = (): ClipPlaneState =>
    activeSlot === 0 ? slot0State() : (extraPlanes[activeSlot - 1] ?? slot0State());

  const updateActiveSlot = (patch: Partial<ClipPlaneState>, clearNormal = false) => {
    if (activeSlot === 0) {
      if (patch.axis !== undefined) clipAxis = patch.axis;
      if (patch.offsetFrac !== undefined) offsetFrac = patch.offsetFrac;
      if (clearNormal) usingCustom = false;
      else if (patch.normal) {
        customNormal = new THREE.Vector3(...patch.normal);
        usingCustom = true;
      }
      return;
    }
    const idx = activeSlot - 1;
    const cur = extraPlanes[idx];
    if (!cur) return;
    const next: ClipPlaneState = {
      axis: patch.axis ?? cur.axis,
      offsetFrac: patch.offsetFrac ?? cur.offsetFrac,
    };
    if (!clearNormal && (patch.normal ?? cur.normal)) {
      next.normal = patch.normal ?? cur.normal;
    }
    extraPlanes[idx] = next;
  };

  const applyClip = () => {
    const box = modelBox();
    if (!box) {
      viewer.setClippingPlanes([]);
      return;
    }
    const planes: THREE.Plane[] = [];
    if (clipEnabled) {
      planes.push(planeForClip(slot0State(), box));
      for (const ep of extraPlanes) planes.push(planeForClip(ep, box));
    }
    if (boxState) planes.push(...planesForClipBox(boxState, box));
    viewer.setClippingPlanes(planes);
  };

  const reflectSlots = () => {
    if (!slotsWrap) return;
    const total = 1 + extraPlanes.length;
    slotsWrap.hidden = total <= 1;
    slotsWrap.textContent = "";
    if (total > 1) {
      for (let i = 0; i < total; i++) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `clip-slot${i === activeSlot ? " active" : ""}`;
        const st = i === 0 ? slot0State() : extraPlanes[i - 1];
        b.textContent = `${i + 1}:${st.axis.toUpperCase()}`;
        b.title = `Select section plane ${i + 1}`;
        b.addEventListener("click", () => {
          activeSlot = i;
          reflectUi();
        });
        slotsWrap.append(b);
      }
    }
    if (addPlaneBtn) {
      addPlaneBtn.disabled = total >= MAX_CLIP_PLANES;
    }
  };

  /** Keeps the four segments, the slider, slots, box toggle, and the toggle showing the truth. */
  const reflectUi = () => {
    const cur = activePlaneState();
    const curCustom = activeSlot === 0 ? usingCustom : Boolean(cur.normal);
    axisBtns.forEach((b) => b.classList.toggle("active", !curCustom && b.dataset.axis === cur.axis));
    if (customBtn) {
      customBtn.hidden = activeSlot !== 0 || customNormal === null;
      customBtn.classList.toggle("active", activeSlot === 0 && usingCustom);
      if (customNormal) {
        const n = customNormal.toArray().map((c) => c.toFixed(3)).join(", ");
        customBtn.title = customLabel ? `Custom normal (${n}) — from ${customLabel}` : `Custom normal (${n})`;
      }
    }
    if (offsetSlider) offsetSlider.value = String(Math.round(cur.offsetFrac * 100));
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", clipEnabled);
      toggleBtn.textContent = clipEnabled ? "On" : "Off";
    }
    if (boxToggleBtn) {
      boxToggleBtn.classList.toggle("active", boxState !== null);
    }
    reflectSlots();
  };

  for (const btn of axisBtns) {
    btn.addEventListener("click", () => {
      updateActiveSlot({ axis: btn.dataset.axis as ClipAxis }, true);
      reflectUi();
      applyClip();
      scheduleViewSave();
    });
  }
  customBtn?.addEventListener("click", () => {
    if (!customNormal || activeSlot !== 0) return;
    usingCustom = true;
    reflectUi();
    applyClip();
    scheduleViewSave();
  });
  offsetSlider?.addEventListener("change", scheduleViewSave); // commit on release, not every drag tick
  offsetSlider?.addEventListener("input", () => {
    updateActiveSlot({ offsetFrac: Number(offsetSlider.value) / 100 });
    applyClip();
  });
  toggleBtn?.addEventListener("click", () => {
    clipEnabled = !clipEnabled;
    if (!clipEnabled) {
      extraPlanes = [];
      activeSlot = 0;
    }
    reflectUi();
    applyClip();
    scheduleViewSave();
  });
  addPlaneBtn?.addEventListener("click", () => {
    if (1 + extraPlanes.length >= MAX_CLIP_PLANES) return;
    const cycle: ClipAxis[] = ["y", "z", "x"];
    const nextAxis = cycle[extraPlanes.length % cycle.length];
    extraPlanes.push({ axis: nextAxis, offsetFrac: 0 });
    clipEnabled = true;
    activeSlot = extraPlanes.length;
    reflectUi();
    applyClip();
    scheduleViewSave();
  });
  boxToggleBtn?.addEventListener("click", () => {
    boxState = boxState ? null : { minFrac: [-0.6, -0.6, -0.6], maxFrac: [0.6, 0.6, 0.6] };
    reflectUi();
    applyClip();
    scheduleViewSave();
  });

  const applyDerivedPlane = (normal: THREE.Vector3, throughPoint: THREE.Vector3, label: string) => {
    const box = modelBox();
    if (!box) {
      setStatus("No model to clip.", true);
      return;
    }
    const oriented = orientTowardBulk(normal, throughPoint, box);
    customNormal = oriented.normal;
    customLabel = label;
    usingCustom = true;
    clipAxis = dominantAxis(oriented.normal);
    offsetFrac = oriented.offsetFrac;
    activeSlot = 0;
    clipEnabled = true;
    reflectUi();
    applyClip();
    scheduleViewSave();
    setStatus(
      offsetFrac <= -0.999
        ? `Cut plane normal from ${label} — drag the offset slider to cut.`
        : `Cutting along ${label}.`
    );
  };

  const reflectSelection = () => {
    const picked = selection.list();
    const faces = picked.filter((e) => e.entityType === "surface");
    const points = picked.filter((e) => e.entityType === "point");
    if (faceBtn) {
      const ok = sourceKind === "brep" && faces.length === 1 && picked.length === 1;
      faceBtn.disabled = !ok;
      faceBtn.title = ok
        ? `Cut along ${faces[0].entityId}`
        : sourceKind === "brep"
          ? "Select exactly one planar face to cut along it"
          : "Cutting along a face needs a B-rep source";
    }
    if (pointsBtn) {
      const ok = points.length === 3 && picked.length === 3;
      pointsBtn.disabled = !ok;
      pointsBtn.title = ok ? "Cut through the three selected points" : "Select exactly three points";
    }
  };

  faceBtn?.addEventListener("click", () => requestClipFromFace());
  pointsBtn?.addEventListener("click", () => applyClipFromPoints());
  reflectSelection();

  const applyState = (state: ClipState, extra?: { clipPlanes?: ClipPlaneState[]; clipBox?: ClipBoxState | null }) => {
    const list = extra?.clipPlanes && extra.clipPlanes.length > 0 ? extra.clipPlanes : state ? [state] : [];
    clipEnabled = list.length > 0;
    extraPlanes = list.slice(1, MAX_CLIP_PLANES);
    activeSlot = 0;
    const first = list[0] ?? null;
    if (first) {
      clipAxis = first.axis;
      offsetFrac = first.offsetFrac;
      if (first.normal) {
        customNormal = new THREE.Vector3(...first.normal);
        customLabel = customLabel || "the saved view";
        usingCustom = true;
      } else {
        usingCustom = false;
      }
    }
    if (extra && "clipBox" in extra) {
      boxState = extra.clipBox ?? null;
    } else if (!state) {
      boxState = null;
    }
    reflectUi();
    applyClip();
  };
  const getState = (): ClipState => (clipEnabled ? slot0State() : null);
  const getPlanes = (): ClipPlaneState[] | undefined => {
    if (!clipEnabled || extraPlanes.length === 0) return undefined;
    return [slot0State(), ...extraPlanes];
  };
  const getBox = (): ClipBoxState | null => boxState;

  return { applyState, getState, getPlanes, getBox, reflectSelection, applyDerivedPlane };
}

/**
 * Clip ▸ Face. Issues its OWN `entityFactsRequest` rather than reusing whatever
 * the inspector card last fetched: group/query selection never calls
 * `requestEntityFacts` at all, so that cache is empty or stale for a face
 * selected that way, and reusing it would also race a click that lands before
 * an in-flight reply. The two request-id latches are independent, so neither
 * consumer can steal the other's response.
 */
let clipFaceFactsRequestId: string | null = null;

function requestClipFromFace(): void {
  const face = selection.list().find((e) => e.entityType === "surface");
  if (!face) return;
  clipFaceFactsRequestId = `clipface-${Date.now()}-${Math.random()}`;
  post({ type: "entityFactsRequest", requestId: clipFaceFactsRequestId, entityId: face.entityId });
}

/** Look at face: one facts round trip (own request id), then a camera snap along the normal. */
function lookAtFace(entityId: string): void {
  const requestId = `lookat-${Date.now()}-${Math.random()}`;
  ruleFactWaiters.set(requestId, (facts, error) => {
    if (!facts) { setStatus(error ?? "Could not read that face.", true); return; }
    if (!facts.normal) {
      setStatus(`${facts.entityId} is ${facts.surfaceType ? `a ${facts.surfaceType} face` : "not planar"} — pick a planar face.`, true);
      return;
    }
    const cur = viewer.getViewDirection();
    const dir = lookAtFaceDirection(facts.normal, [cur.x, cur.y, cur.z]);
    if (!dir) { setStatus("That face has no usable normal.", true); return; }
    viewer.setViewDirection(new THREE.Vector3(dir[0], dir[1], dir[2]));
    setStatus(`Looking at ${facts.entityId}.`);
  });
  post({ type: "entityFactsRequest", requestId, entityId });
}

/** Applies a clip plane from a completed Clip ▸ Face round trip. */
function applyClipFromFaceFacts(facts: EntityFacts): void {
  // `EntityFacts` sets BOTH of these only for a planar face, so this one check
  // covers every non-planar surface type.
  if (!facts.normal || !facts.planeOrigin) {
    setStatus(
      `${facts.entityId} is ${facts.surfaceType ? `a ${facts.surfaceType} face` : "not planar"} — pick a planar face.`,
      true
    );
    return;
  }
  // `planeOrigin` genuinely lies ON the face's plane; `center` is the bbox
  // centre, which for an annular or concave face need not.
  clippingControls?.applyDerivedPlane(
    new THREE.Vector3(...facts.normal),
    new THREE.Vector3(...facts.planeOrigin),
    facts.entityId
  );
}

/** Clip ▸ 3 Pts — entirely webview-side; the sprite positions are already here. */
function applyClipFromPoints(): void {
  const ids = selection.list().filter((e) => e.entityType === "point");
  if (ids.length !== 3) return;
  const byId = collectPointEntities();
  const pts = ids.map((e) => byId.get(e.entityId));
  if (pts.some((p) => !p)) {
    setStatus("Those points are no longer in the model.", true);
    return;
  }
  const [a, b, c] = pts as THREE.Vector3[];
  const plane = planeFromThreePoints(a, b, c);
  if (!plane) {
    setStatus("Those three points are collinear — no plane.", true);
    return;
  }
  clippingControls?.applyDerivedPlane(plane.normal, plane.point, `${ids.map((e) => e.entityId).join(", ")}`);
}

/**
 * Markup annotation overlay: freehand/line/arrow/rectangle/circle strokes on
 * a transparent `<canvas>` stacked over the 3D view (`#markup-canvas`, see
 * `viewerDom.ts`), composited into Screenshot exports by `Viewer` (see
 * `canvasComposite.ts`). Session-only, never persisted — same rule as every
 * other display-only feature (explode preview, clip plane, measurement).
 * The canvas is `pointer-events:none` until markup mode is toggled on, so it
 * never interferes with orbiting/picking while inactive.
 */
function setupMarkupControls(): void {
  const canvas = document.getElementById("markup-canvas") as HTMLCanvasElement | null;
  const toggleBtn = document.getElementById("markup-toggle");
  const toolBtns = [...document.querySelectorAll<HTMLButtonElement>(".markup-tool-btn")];
  const colorInput = document.getElementById("markup-color") as HTMLInputElement | null;
  if (!canvas || !toggleBtn || toolBtns.length === 0 || !colorInput) return;

  const menu = setupDropdown("markup-menu", "markup-dropdown");
  const model = new MarkupModel();
  let active = false;
  let drawing = false;
  let tool: MarkupTool = "freehand";
  let current: Point[] = [];

  const reflect = () => {
    if (!menu) return;
    menu.trigger.classList.toggle("active", active);
    menu.trigger.title = active
      ? `Markup mode: on — ${tool}`
      : "Draw review annotations over the 3D view";
  };

  function resizeCanvas(): void {
    const rect = canvas!.getBoundingClientRect();
    canvas!.width = Math.max(1, Math.round(rect.width));
    canvas!.height = Math.max(1, Math.round(rect.height));
    redraw();
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function redraw(preview?: MarkupStroke): void {
    redrawAll(canvas!, model.list(), preview);
  }

  function currentTool(): MarkupTool {
    return tool;
  }

  for (const btn of toolBtns) {
    btn.addEventListener("click", () => {
      tool = btn.dataset.tool as MarkupTool;
      for (const b of toolBtns) b.classList.toggle("active", b === btn);
      reflect();
    });
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!active) return;
    const pt: Point = { x: e.offsetX, y: e.offsetY };
    if (currentTool() === "eraser") {
      if (model.eraseAt(pt)) redraw();
      return;
    }
    drawing = true;
    current = [pt];
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!active || !drawing) return;
    const tool = currentTool();
    if (tool === "eraser") return;
    const pt: Point = { x: e.offsetX, y: e.offsetY };
    if (tool === "freehand") current.push(pt);
    else current[1] = pt; // line/arrow/rectangle/circle: live-preview the second point only
    redraw({ tool, color: colorInput!.value, points: current });
  });
  canvas.addEventListener("pointerup", () => {
    if (!active || !drawing) return;
    drawing = false;
    const tool = currentTool();
    if (tool !== "eraser" && current.length >= 2) {
      model.push({ tool, color: colorInput!.value, points: [...current] });
    }
    current = [];
    redraw();
  });

  toggleBtn.addEventListener("click", () => {
    active = !active;
    canvas.style.pointerEvents = active ? "auto" : "none";
    toggleBtn.classList.toggle("active", active);
    toggleBtn.setAttribute("aria-checked", String(active));
    reflect();
  });
  document.getElementById("markup-undo")?.addEventListener("click", () => {
    model.undo();
    redraw();
  });
  document.getElementById("markup-redo")?.addEventListener("click", () => {
    model.redo();
    redraw();
  });
  document.getElementById("markup-clear")?.addEventListener("click", () => {
    model.clear();
    redraw();
  });

  clearMarkupOverlay = () => {
    model.clear();
    redraw();
  };

  viewer.setMarkupCanvas(canvas);
}

// Hoisted out of the try block below (mirroring `meshingToggle`/`worstToggle`
// further down) so `applyInitialViewIfNeeded`/`scheduleViewSave` — called
// from the top-level `message` handler, not from inside the try — can reach
// them. `null` if `setupAppearanceControls`/`setupClippingControls` threw;
// both call sites below already tolerate that (`?.`).
let appearanceControls: AppearanceControlsHandle | null = null;
let clippingControls: ClippingControlsHandle | null = null;
let collapsiblePanels: CollapsiblePanelsHandle | null = null;
let ribbon: RibbonHandle | null = null;
// `cadPreview.ribbon` is the per-document DEFAULT; an explicit sidecar value wins.
// viewerDefaults and the view state arrive in either order, hence the flag.
let ribbonDefaultHidden = false;
let ribbonHiddenExplicit = false;
let sidebarResizer: SidebarResizerHandle | null = null;

/** While applying a saved bookmark, suppress the echo that would otherwise
 * immediately re-persist the restored camera as a new "latest view" mid-apply
 * (roadmap "Saved view bookmarks") — the same discipline as
 * `applyingLinkedCamera` below. The restore posts one deliberate
 * `scheduleViewSave()` AFTER the flag clears instead, so the bookmark view
 * still becomes the persisted latest view. Declared up here (not beside the
 * other bookmark code further down) because `setupViewMenu()` — called in the
 * try block below — renders the list at setup time, and module state it reads
 * must already be initialized by then.
 */
let applyingBookmark = false;

/** The document's named viewpoint collection — the single writer of the
 * `bookmarks` list `scheduleViewSave` persists. Fed silently by
 * `applyViewState` (hydration / external reconciliation), mutated only by the
 * View ▾ menu's save/rename/replace/delete actions. Same declaration-order
 * requirement as `applyingBookmark` above. */
let viewBookmarks: ViewBookmark[] = [];

try {
  setupViewControls();
  setupViewMenu();
  setupSelectionControls();
  setupMeasureControls();
  setupFileMenu();
  setupDragAndDrop();
  appearanceControls = setupAppearanceControls();
  clippingControls = setupClippingControls();
  // The Planes panel drives the clip through the SAME handle the Face/3 Pts
  // buttons use, so "Use this plane" and a derived clip cannot diverge into
  // two implementations.
  planesClipHandle = clippingControls;
  setupPlanesControls();
  setupMarkupControls();
  setupColorFieldControls();
  // Collapsing a section moves no camera, so — exactly like the split-view
  // layout picker — the toggle has to ask for the save itself rather than
  // relying on `viewer.onViewChanged`.
  const browserEl = document.getElementById("browser-panel");
  if (browserEl) {
    browserPanel = new BrowserPanel(browserEl, browserToggle, browserActivate);
    refreshBrowser();
    document.getElementById("browser-toggle")?.addEventListener("click", () => {
      setBrowserOpen(browserEl.hasAttribute("hidden"));
      scheduleViewSave();
    });
  }
  collapsiblePanels = setupCollapsiblePanels(scheduleViewSave);
  setupAdvancedGroupCount();
  {
    const knownPanels = new Set(COLLAPSIBLE_PANELS.map((p) => p.panel));
    let lastFocusedPanel: string | null = null;
    const emitPanelFocus = (target: EventTarget | null) => {
      const el = target instanceof Element ? target.closest<HTMLElement>(".side-section") : null;
      if (!el || !el.id || !knownPanels.has(el.id)) return;
      if (el.classList.contains("collapsed")) return;
      if (lastFocusedPanel === el.id) return;
      lastFocusedPanel = el.id;
      post({ type: "panelFocused", panelId: el.id });
    };
    const sideEl = document.getElementById("side");
    sideEl?.addEventListener("focusin", (e) => emitPanelFocus(e.target));
    sideEl?.addEventListener("click", (e) => emitPanelFocus(e.target));
  }
  {
    let cameraChangedTimer: ReturnType<typeof setTimeout> | null = null;
    viewer.onViewChanged(() => {
      if (applyingSetCamera) return;
      if (cameraChangedTimer) clearTimeout(cameraChangedTimer);
      cameraChangedTimer = setTimeout(() => {
        cameraChangedTimer = null;
        post({ type: "cameraChanged", camera: viewer.getEmbedderCamera() });
      }, 100);
    });
  }
  // The ribbon command strip. A user-driven tab / compact / grid-toggle change
  // asks for the save itself (no camera moved); `ribbon.setState` is the silent
  // restore path and never calls back.
  ribbon = setupRibbon({
    openOp: (id) => openEditForm(id, null, true),
    isOpAvailable,
    activeOp: () => editsPanel.openOpId(),
    setStatus: (text, isError) => setStatus(text, isError ?? false),
    onChange: () => scheduleViewSave(),
  });
  // Sidebar resize handle. The callback is the USER-facing path only: the
  // resizer already applied `--side-width` itself (it is the one authority on
  // that var), so the callback just reflows the canvas — a window `resize`
  // event does NOT fire for a layout change inside the pane, and viewer.ts's
  // only other trigger is `window.resize`. The debounced 500 ms autosave
  // coalesces a whole drag into one sidecar write. `setWider`'s handling of
  // `notifyResize` must not touch `pickThreshold`/`pointSpriteScale` — those
  // derive from the MODEL extents, not the viewport, and `notifyResize` calls
  // the same code `window.onresize` does.
  sidebarResizer = setupSidebarResizer(applySidebarWidth);
  setupPanelNavigation(document.getElementById("side")!, width => {
    sidebarResizer?.setWidth(width);
    viewer.notifyResize();
  });
  setupThemeReactivity();
  // A thin, mutating accessibility net: see `setupIconAriaLabelMirror`. Runs
  // one MutationObserver with a microtask-batched pass — cheap and covers
  // every dynamically-built panel row.
  setupIconAriaLabelMirror();
  // Split view: when the focused pane changes (a click in another pane), UI
  // that mirrors FOCUSED-pane state must re-read it — projection is per-pane,
  // so the Persp/Ortho button can need the other label even though the user
  // clicked no projection control.
  viewer.onFocusChanged(() => appearanceControls?.reflectOrtho());
} catch (err) {
  const message = `View controls failed to initialize: ${(err as Error).message}`;
  console.error(message, err);
  post({ type: "log", message });
}

/**
 * Icon-only controls (`title` present, no visible text label, no `aria-label`)
 * get their title mirrored to `aria-label` automatically, so screen readers
 * name them and no future panel has to author the string twice (`title`
 * stays for hover). Runs on a `MutationObserver`, not once: Parts/Tree rows
 * are built dynamically AFTER setup, so a one-pass pass would systematically
 * miss every dynamically-created eye/delete button. Idempotent by the
 * `aria-label === null` guard, so a DOM-authored explicit label always wins.
 */
function setupIconAriaLabelMirror(): void {
  const apply = () => {
    const labelled = document.querySelectorAll<HTMLElement>("button[title], input[title], select[title]");
    for (const el of labelled) {
      if (el.getAttribute("aria-label") !== null) continue;
      if ((el.textContent ?? "").trim() !== "") continue; // text label present
      const title = el.getAttribute("title");
      if (title) el.setAttribute("aria-label", title);
    }
  };
  apply();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      apply();
    });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title"] });
}

/** Reflows the 3D canvas after a sidebar width change. A sidebar drag changes
 * `#side` / `#app` widths WITHOUT a `window.resize` event (the canvas shares
 * `#app`'s box), so this drives the same code `window.onresize` runs. Model-
 * derived state (`pickThreshold`, `pointSpriteScale`) is untouched — it is a
 * function of the model's extents, not the viewport. */
function applySidebarWidth(): void {
  viewer.notifyResize();
  // Persist like every other view change: the debounced autosave coalesces a
  // whole drag (or a single keyboard step) into one sidecar write. `hasAppliedInitialView`'s
  // gate lives inside `scheduleViewSave`, so a drag during first-load still
  // saves nothing ahead of document-restore.
  scheduleViewSave();
}

// ── View-state persistence (roadmap "View-state persistence", closed) ──────
// Camera direction/up, ortho/perspective, display mode, and clip plane
// restored on first load instead of always resetting to the hardcoded
// isometric — `explode` state is deliberately NOT included here (it's a
// session-only interaction preview by design, see `explodePreview.ts`; the
// COMMITTED `explode` edit op already persists correctly via `.edits.json`).
//
// `pendingViewState` starts `undefined` ("the `viewState` sidecar message
// hasn't arrived yet") and becomes `ViewState | null` once it has (`null` =
// no sidecar exists for this document yet). `applyInitialViewIfNeeded` is
// called from every handler that could complete the "both geometry AND
// viewState have arrived" condition — the `geometry`/`viewState` cases below
// and `rebuildMeshModel()` — mirroring `syncMeshSizeSeed()`'s "whichever
// lands last performs the actual application" idiom, since the two messages
// have no deterministic arrival order (both roundtrip through the same
// `ready` handler in `provider.ts` but via independent async reads).
let pendingViewState: ViewState | null | undefined;
let hasAppliedInitialView = false;
// SpaceMouse 6DOF stream state: last event time for
// dt-scaled deltas, last button mask for rising-edge Fit/Reset.
let lastSpaceMouseAt = 0;
let lastSpaceMouseButtons = 0;

/** Applies a full `ViewState` to the viewer + Appearance/Clip controls — the
 * one place that does so, shared by the initial restoration below and by a
 * post-initial external-change reconciliation of `.view.json` (`case
 * "viewState":`, when `hasAppliedInitialView` is already true).
 *
 * Phase 2: `layout` + per-pane `panes` are applied first — the layout switch
 * itself is pane-management only (no model needed), then each pane's camera
 * direction/up/ortho is restored via the per-pane Viewer API. When no per-pane
 * state is present (old sidecar, single-pane session) the original
 * focused-pane-only path runs as before. Global display mode + clip stay
 * once, not per pane. */
let entityLabelsOn = false;
let entityLabelsFilterIds: Set<string> | null = null;

function setEntityLabelsEnabled(on: boolean, save = true): void {
  entityLabelsOn = on;
  const btn = document.getElementById("select-labels-toggle");
  if (btn) btn.setAttribute("aria-checked", on ? "true" : "false");
  refreshEntityLabels();
  if (save) scheduleViewSave();
}

let roleGlyphsOn = false;

function setRoleGlyphsEnabled(on: boolean, save = true): void {
  roleGlyphsOn = on;
  const btn = document.getElementById("role-glyphs");
  if (btn) btn.setAttribute("aria-checked", on ? "true" : "false");
  syncRoleGlyphs();
  if (save) scheduleViewSave();
}

function syncRoleGlyphs(): void {
  if (!roleGlyphsOn) {
    viewer.setRoleGlyphs([]);
    return;
  }
  const parts = partsModel.list();
  const isolated = visibilityState.isolatedPartIndex();
  const candidates: RoleGlyphCandidate[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.role) continue;
    if (visibilityState.isPartHidden(i)) continue;
    if (isolated !== null && isolated !== i) continue;
    for (const faceId of part.surfaces) {
      const anchor = viewer.getSurfaceGlyphAnchor(faceId);
      if (!anchor) continue;
      candidates.push({
        position: anchor.position,
        normal: anchor.normal,
        role: part.role,
        screenX: anchor.screenX,
        screenY: anchor.screenY,
      });
    }
  }
  viewer.setRoleGlyphs(declutterRoleGlyphs(candidates));
}

function refreshEntityLabels(): void {
  const layer = document.getElementById("entity-labels-layer");
  if (!layer) return;
  if (!entityLabelsOn && !entityLabelsFilterIds) {
    layer.classList.add("hidden");
    layer.textContent = "";
    return;
  }
  const { width, height } = viewer.getViewportCssSize();
  const candidates = viewer.getEntityLabelCandidates(selectMode, entityLabelsFilterIds ?? undefined);
  const { labels, total, capped } = declutterEntityLabels(candidates, width, height);
  layer.textContent = "";
  if (labels.length === 0) {
    layer.classList.add("hidden");
    return;
  }
  layer.classList.remove("hidden");
  const selectedIds = new Set(selection.list().map((s) => `${s.entityType}:${s.entityId}`));
  for (const l of labels) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "entity-label";
    if (selectedIds.has(`${l.entityType}:${l.entityId}`)) btn.classList.add("selected");
    btn.textContent = l.entityId;
    btn.dataset.entityId = l.entityId;
    btn.dataset.entityType = l.entityType;
    btn.style.left = `${l.x}px`;
    btn.style.top = `${l.y}px`;
    btn.addEventListener("pointerenter", () => {
      viewer.renderSelection([...selection.list(), { entityType: l.entityType, entityId: l.entityId }]);
    });
    btn.addEventListener("pointerleave", () => {
      renderHighlight();
    });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const ent = { entityType: l.entityType, entityId: l.entityId };
      if (!e.shiftKey) selection.clear();
      selection.add(ent);
      renderHighlight();
      refreshEntityLabels();
      setStatus(`Selected ${l.entityId}.`);
      const single = selection.list();
      if (single.length === 1) requestEntityFacts(single[0].entityId);
    });
    layer.append(btn);
  }
  if (capped) {
    const cap = document.createElement("div");
    cap.className = "entity-labels-cap";
    cap.textContent = `Showing ${labels.length} of ${total} labels`;
    layer.append(cap);
  }
}

/** Applies a saved/reconciled ViewState (also called when the sidecar changes on disk).
 * Note: per-pane layout/cameras are only applied when `state.layout` is set and
 * non-"1x1" (`"1x1"` is the default, omitted on write). */
function applyViewState(state: ViewState): void {
  const layout = state.layout ?? "1x1";
  if (layout !== viewer.getPaneLayout()) viewer.setPaneLayout(layout as ReturnType<typeof viewer.getPaneLayout>);
  reflectLayoutPicker(layout);
  setPaneDividersForLayout(layout);
  if (layout !== "1x1" && state.panes && state.panes.length > 0) {
    // Per-pane camera states — `viewStateSidecar` already padded/truncated to
    // `paneCount(layout)`, but be defensive against a hand-edited sidecar.
    const n = Math.min(state.panes.length, viewer.getPaneViewStates().length);
    for (let i = 0; i < n; i++) viewer.applyPaneCameraState(i, state.panes[i]);
    // A per-pane ortho toggle doesn't go through the Appearance button's
    // `applyOrtho` path, so re-sync the button to the (still focused) pane 0.
    appearanceControls?.reflectOrtho();
  } else {
    viewer.setCameraUp(new THREE.Vector3(...state.cameraUp));
    if (state.orthographic !== viewer.isOrthographic()) appearanceControls?.applyOrtho(state.orthographic);
    viewer.frameFromDirection(new THREE.Vector3(...state.viewDirection));
  }
  appearanceControls?.reflectZebra(state.zebra ?? ZEBRA_DEFAULT);
  appearanceControls?.applyDisplayMode(state.displayMode);
  clippingControls?.applyState(state.clip, { clipPlanes: state.clipPlanes, clipBox: state.clipBox });
  setEntityLabelsEnabled(state.entityLabels === true, false);
  setRoleGlyphsEnabled(state.roleGlyphs === true, false);
  // Restore, not echo: `setCollapsed` deliberately never fires the toggle's
  // `onChange`, so reopening a document can't rewrite the sidecar it just read
  // (the same silent-`load()` contract `PartsModel`/`PlanesModel` follow).
  collapsiblePanels?.setCollapsed(state.collapsedPanels ?? []);
  // Ribbon tab / compact / grid state — a restore, not an echo (`setState` never
  // fires `onChange`). Absent fields mean the defaults, so a sidecar without
  // them resets a previously-chosen tab exactly as `setCollapsed([])` expands.
  ribbonHiddenExplicit = state.ribbonHidden !== undefined;
  ribbon?.setState({
    tab: sanitizeRibbonTab(state.ribbonTab) ?? DEFAULT_RIBBON_TAB,
    compact: state.ribbonCompact === true,
    hidden: state.ribbonHidden ?? ribbonDefaultHidden,
    editsGridOpen: state.editsGridOpen === true,
  });
  // Docked form placement — silent restore (`setDocked` never fires the change callback).
  editsPanel.setDocked(state.formsDocked === true);
  setBrowserOpen(state.browserOpen === true);
  // Restore, not echo: `setWidth` deliberately never fires the resizer's
  // `onChange`, so reopening a document can't rewrite the sidecar it just
  // read (the same contract `setCollapsed` keeps above). Clamping HERE too:
  // the sidecar parse clamps, but this handler can receive a raw/unparsed
  // payload (the harness does exactly that), and a garbage width must fall
  // back to the default rather than silently keep whatever came before.
  const sidebarWidth = clampSidebarWidth(state.sidebarWidth) ?? SIDEBAR_DEFAULT_PX;
  sidebarResizer?.setWidth(sidebarWidth);
  // Bookmarks hydrate the menu list only — never applied as a camera here
  // (the same silent-restore contract as `setCollapsed` above: no post back).
  // Sanitized even here: this handler can receive a raw/unparsed payload (the
  // harness does exactly that), and a zero-vector bookmark would poison
  // `frameFromDirection` on restore. External reconciliation rides the same
  // path: a hand-edited `.view.json` re-renders the list within the watcher
  // debounce.
  viewBookmarks = sanitizeBookmarks(state.bookmarks);
  renderBookmarkList();
}

function applyInitialViewIfNeeded(): void {
  if (hasAppliedInitialView) return;
  if (pendingViewState === undefined) return;
  if (!viewer.getModel()) return;
  if (pendingViewState) applyViewState(pendingViewState);
  else viewer.resetView();
  // Set AFTER applying: `applyViewState`/`resetView` above both end in
  // `controls.update()`, which synchronously fires `onViewChanged` below —
  // gating on this flag being true (not yet, during this call) is what keeps
  // merely OPENING a file from immediately creating a `.view.json` it never
  // had, the same "opening ≠ a user change" rule `syncMeshSizeSeed()`'s
  // `load()`-not-`update()` choice already establishes for mesh options.
  hasAppliedInitialView = true;
}

const VIEW_SAVE_DEBOUNCE_MS = 500;
let viewSaveTimer: ReturnType<typeof setTimeout> | undefined;

/** While applying a linked camera from another tab, suppress the echo that
 * would otherwise relay it back (roadmap "Split view", Phase 3). */
let applyingLinkedCamera = false;
let applyingSetCamera = false;

function applyLinkedCamera(camera: import("../protocol").LinkedCameraState): void {
  if (viewSaveTimer) clearTimeout(viewSaveTimer);
  applyingLinkedCamera = true;
  try {
    viewer.setCameraUp(new THREE.Vector3(...camera.cameraUp));
    if (camera.orthographic !== viewer.isOrthographic()) {
      appearanceControls?.applyOrtho(camera.orthographic);
    }
    viewer.frameFromDirection(new THREE.Vector3(...camera.viewDirection));
    appearanceControls?.reflectOrtho();
  } finally {
    applyingLinkedCamera = false;
  }
}

/** Captures the live camera + display state as a bookmark payload. */
function captureBookmark(name: string): ViewBookmark {
  const dir = viewer.getViewDirection();
  const up = viewer.getCameraUp();
  return {
    name,
    viewDirection: [dir.x, dir.y, dir.z],
    cameraUp: [up.x, up.y, up.z],
    orthographic: viewer.isOrthographic(),
    displayMode: viewer.getDisplayMode(),
    clip: clippingControls?.getState() ?? null,
  };
}

/** Restores a bookmark into the focused pane (split layout untouched) through
 * the same handles a `linkedCamera` relay uses — `setCameraUp` / `applyOrtho` /
 * `frameFromDirection` reframe from the CURRENT bbox, which is what keeps the
 * bookmark meaningful after an edit changed the model's extents. */
function applyBookmark(bm: ViewBookmark): void {
  if (!hasAppliedInitialView || !viewer.getModel()) {
    setStatus("No model loaded yet — bookmarks apply once geometry arrives.", true);
    return;
  }
  applyingBookmark = true;
  try {
    viewer.setCameraUp(new THREE.Vector3(...bm.cameraUp));
    if (bm.orthographic !== viewer.isOrthographic()) appearanceControls?.applyOrtho(bm.orthographic);
    viewer.frameFromDirection(new THREE.Vector3(...bm.viewDirection));
    appearanceControls?.applyDisplayMode(bm.displayMode);
    clippingControls?.applyState(bm.clip);
    appearanceControls?.reflectOrtho();
  } finally {
    applyingBookmark = false;
  }
  // The bookmark view is now what's on screen — persist it as the latest view
  // too (a reopen shows what was last displayed, not what was displayed
  // before the restore). Deliberate, not an echo: the synchronous
  // `controls.update()` emissions above were suppressed; this one post is it.
  scheduleViewSave();
}

/** Re-renders the View ▾ menu's bookmark rows from `viewBookmarks`. Silent —
 * never posts anything (the `setCollapsed` silent-restore contract). */
function renderBookmarkList(): void {
  refreshBrowser();
  const list = document.getElementById("bookmark-list");
  if (!list) return;
  list.textContent = "";
  if (viewBookmarks.length === 0) {
    const empty = document.createElement("div");
    empty.className = "bookmark-empty";
    empty.textContent = "No saved views yet.";
    list.appendChild(empty);
    return;
  }
  for (const bm of viewBookmarks) {
    const row = document.createElement("div");
    row.className = "bookmark-row";

    const name = document.createElement("button");
    name.className = "bookmark-name";
    name.setAttribute("role", "menuitem");
    name.textContent = bm.name;
    name.title = `Restore "${bm.name}" in the focused pane`;
    name.addEventListener("click", () => applyBookmark(bm));
    row.appendChild(name);

    const replace = document.createElement("button");
    replace.className = "bookmark-act";
    replace.textContent = "Replace";
    replace.title = `Overwrite "${bm.name}" with the current view`;
    replace.addEventListener("click", () => {
      const next = captureBookmark(bm.name);
      viewBookmarks = viewBookmarks.map((b) => (b.name === bm.name ? next : b));
      renderBookmarkList();
      scheduleViewSave();
      setStatus(`Replaced bookmark "${bm.name}".`);
    });
    row.appendChild(replace);

    const rename = document.createElement("button");
    rename.className = "bookmark-act";
    rename.textContent = "Rename";
    rename.title = `Rename "${bm.name}"`;
    rename.addEventListener("click", () => startBookmarkRename(row, bm));
    row.appendChild(rename);

    const del = document.createElement("button");
    del.className = "bookmark-act";
    del.textContent = "✕";
    del.title = `Delete "${bm.name}"`;
    del.addEventListener("click", () => {
      viewBookmarks = viewBookmarks.filter((b) => b.name !== bm.name);
      renderBookmarkList();
      scheduleViewSave();
      setStatus(`Deleted bookmark "${bm.name}".`);
    });
    row.appendChild(del);

    list.appendChild(row);
  }
}

/** Swaps a bookmark row for an inline rename input — Enter commits, Escape
 * restores (the planes/parts rename precedent: a half-typed rename must never
 * land). A name colliding with another bookmark is refused with guidance. */
function startBookmarkRename(row: HTMLElement, bm: ViewBookmark): void {
  row.textContent = "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "bookmark-rename-input";
  input.maxLength = 120;
  input.value = bm.name;
  input.setAttribute("aria-label", `Rename bookmark ${bm.name}`);
  // A text field owns its arrows for caret motion (the `focusablesIn`
  // contract) — stop them reaching the menu's roving navigation.
  input.addEventListener("keydown", (e) => e.stopPropagation());
  let cancelled = false;
  let done = false;
  const finish = () => {
    // Enter/blur/Escape all converge here; the first one wins so a commit is
    // never applied twice (Enter detaches the input, whose blur would
    // otherwise re-commit against a stale name).
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (!cancelled && next !== "" && next !== bm.name) {
      if (viewBookmarks.some((b) => b.name === next)) {
        setStatus(`A bookmark named "${next}" already exists.`, true);
      } else {
        viewBookmarks = viewBookmarks.map((b) => (b.name === bm.name ? { ...b, name: next } : b));
        scheduleViewSave();
        setStatus(`Renamed bookmark to "${next}".`);
      }
    }
    renderBookmarkList();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish();
    else if (e.key === "Escape") {
      cancelled = true;
      finish();
    }
  });
  input.addEventListener("blur", () => finish());
  row.appendChild(input);
  input.focus();
  input.select();
}

/** Debounced autosave, called from every user-facing view change (camera
 * orbit/pan/zoom/fit/reset, the orientation gizmo, ortho/display-mode
 * buttons, the clip controls, and — since Phase 2 — a layout change or any
 * per-pane camera move). */
function scheduleViewSave(): void {
  if (!hasAppliedInitialView || applyingLinkedCamera || applyingBookmark) return;
  if (viewSaveTimer) clearTimeout(viewSaveTimer);
  viewSaveTimer = setTimeout(() => {
    const dir = viewer.getViewDirection();
    const up = viewer.getCameraUp();
    const view: ViewState = {
      viewDirection: [dir.x, dir.y, dir.z],
      cameraUp: [up.x, up.y, up.z],
      orthographic: viewer.isOrthographic(),
      displayMode: viewer.getDisplayMode(),
      clip: clippingControls?.getState() ?? null,
    };
    const layout = viewer.getPaneLayout();
    if (layout !== "1x1") {
      view.layout = layout;
      view.panes = viewer.getPaneViewStates();
    }
    const collapsed = collapsiblePanels?.getCollapsed() ?? [];
    if (collapsed.length > 0) view.collapsedPanels = collapsed;
    const zebra = viewer.getZebra();
    if (zebra.count !== ZEBRA_DEFAULT.count || zebra.axis !== ZEBRA_DEFAULT.axis) view.zebra = zebra;
    const sidebarWidth = sidebarResizer?.getWidth() ?? SIDEBAR_DEFAULT_PX;
    if (sidebarWidth !== SIDEBAR_DEFAULT_PX) view.sidebarWidth = sidebarWidth;
    // Ribbon state, each omitted at its default so an untouched sidecar stays byte-stable.
    const ribbonState = ribbon?.getState();
    if (ribbonState) {
      if (ribbonState.tab !== DEFAULT_RIBBON_TAB) view.ribbonTab = ribbonState.tab;
      if (ribbonState.compact) view.ribbonCompact = true;
      if (ribbonState.hidden !== ribbonDefaultHidden) view.ribbonHidden = ribbonState.hidden;
      if (ribbonState.editsGridOpen) view.editsGridOpen = true;
    }
    if (editsPanel.isDocked()) view.formsDocked = true;
    if (document.getElementById("browser-panel")?.hidden === false) view.browserOpen = true;
    if (entityLabelsOn) view.entityLabels = true;
    if (roleGlyphsOn) view.roleGlyphs = true;
    const extraPlanes = clippingControls?.getPlanes();
    if (extraPlanes && extraPlanes.length > 1) view.clipPlanes = extraPlanes;
    const box = clippingControls?.getBox();
    if (box) view.clipBox = box;
    // The webview is the single writer of the bookmark list (save/rename/
    // replace/delete below mutate `viewBookmarks` in place); every view save
    // carries the current list, omitted when empty like every other additive
    // field, so an untouched sidecar stays byte-stable.
    if (viewBookmarks.length > 0) view.bookmarks = viewBookmarks.map((b) => ({ ...b }));
    post({ type: "viewChanged", view });
  }, VIEW_SAVE_DEBOUNCE_MS);
}

try {
  // Covers orbit/pan/zoom drags, the stepped rotate/pan/zoom toolbar buttons,
  // Fit/Reset, and the orientation gizmo — every one of them funnels through
  // `Viewer`'s internal `controls.update()`, so this single hook is enough;
  // see `onViewChanged`'s doc comment in `viewer.ts`.
  viewer.onViewChanged(scheduleViewSave);
  viewer.onViewChanged(refreshEntityLabels);
} catch (err) {
  const message = `View-state autosave failed to initialize: ${(err as Error).message}`;
  console.error(message, err);
  post({ type: "log", message });
}

// ── Meshing toolbar toggle ────────────────────────────────────────────────
// Toggling only controls whether the generated overlay is shown; the panel
// itself is always present in the sidebar. A separate try/catch from the view
// controls above, per the same invariant: a throw here must never block the
// `ready` handshake / model loading below.
// `meshingToggle` is hoisted out of the try block (mirroring `meshingEnabled`)
// so the `meshingResult` handler below can also reflect "a mesh is currently
// displayed" on the button, keeping the toggle's visual state truthful instead
// of only ever being flipped by the click handler itself.
let meshingEnabled = false;
let meshingToggle: HTMLElement | null = null;
// Mirrors `meshingEnabled`/`meshingToggle` above, for the worst-quality-
// elements highlight overlay — a separate on/off state since a user may want
// the FE mesh shown without the (visually loud) highlight, or vice versa.
let worstElementsShown = false;
let worstToggle: HTMLElement | null = null;
// Hanging-node constraint links: off by default (a graded octree has hundreds
// of them), shown from the toggle that appears beside the worst-elements one.
// `constraintLinksSource` says whose they are, so Clear only disposes links it
// created (an opened `.mdpa` keeps its own).
let constraintLinksShown = false;
let constraintLinksToggle: HTMLElement | null = null;
let constraintLinksSource: "generated" | "file" | null = null;
function setConstraintLinks(obj: THREE.Object3D | null, source: "generated" | "file", title: string, opts?: { followModel?: boolean }): void {
  viewer.setConstraintLinksOverlay(obj, opts);
  constraintLinksSource = obj ? source : null;
  constraintLinksShown = false;
  viewer.setConstraintLinksVisible(false);
  if (constraintLinksToggle) {
    constraintLinksToggle.hidden = !obj;
    constraintLinksToggle.classList.remove("active");
    constraintLinksToggle.setAttribute("aria-pressed", "false");
    if (obj) constraintLinksToggle.title = title;
  }
}
try {
  meshingToggle = document.getElementById("meshing-toggle");
  meshingToggle?.addEventListener("click", () => {
    document.getElementById("meshing-panel")?.dispatchEvent(new Event("show-panel", { bubbles: true }));
    meshingEnabled = !meshingEnabled;
    meshingToggle?.classList.toggle("active", meshingEnabled);
    // Show/hide in place (keeps the generated overlay alive) rather than
    // `setMeshOverlay(null)`, which disposes it — otherwise toggling off then
    // back on left the mesh gone until the next Generate. A no-op if nothing
    // has been generated yet.
    viewer.setMeshOverlayVisible(meshingEnabled);
  });

  worstToggle = document.getElementById("meshing-worst-toggle");
  viewer.onClipPlaneChanged = () => refreshCrinkle();
  viewer.onContextLost = () => post({ type: "contextLost" });
  worstToggle?.addEventListener("click", () => {
    worstElementsShown = !worstElementsShown;
    worstToggle?.classList.toggle("active", worstElementsShown);
    viewer.setWorstElementsOverlayVisible(worstElementsShown);
  });

  constraintLinksToggle = document.getElementById("meshing-links-toggle");
  constraintLinksToggle?.addEventListener("click", () => {
    // A model reload disposes the overlay (`Viewer.setModel`); a button that
    // outlived it has nothing to show, so it retires itself.
    if (!viewer.getConstraintLinksInfo()) {
      setConstraintLinks(null, "generated", "");
      return;
    }
    constraintLinksShown = !constraintLinksShown;
    constraintLinksToggle?.classList.toggle("active", constraintLinksShown);
    constraintLinksToggle?.setAttribute("aria-pressed", String(constraintLinksShown));
    viewer.setConstraintLinksVisible(constraintLinksShown);
  });
} catch (err) {
  const message = `Meshing controls failed to initialize: ${(err as Error).message}`;
  console.error(message, err);
  post({ type: "log", message });
}

// Webview string localisation (roadmap "Multilingual user interface",
// Phase 1): English renders verbatim; viewerDefaults.uiLocale switches the
// catalogue-backed DOM localiser to Spanish and back without reloading.
initWebviewLocalization();

window.addEventListener("unload", () => {
  viewer.dispose();
});

window.addEventListener("message", async (event: MessageEvent<HostToWebview>) => {
  const msg = event.data;
  switch (msg.type) {
    case "geometry":
      try {
        setStatus("Building geometry…");
        const group = buildGroupFromEncoded(msg.meshes, msg.edges, msg.points);
        viewer.setModel(group, { autoFit: msg.autoFit });
        refreshEntityLabels();
        syncRefinementRegionOverlay();
        renderDockEntityCounts({ faces: msg.meshes.length, edges: msg.edges.length, points: msg.points?.length ?? 0 });
        renderDockMeshStats(null); // setModel() disposed the FE-mesh overlay these described
        lastCursorMm = null;
        renderDockCursor();
        cancelOpPreview(); // setModel() cleared the overlay; kill any pending/in-flight preview too
        explodePreviewBases = null; // stale references to the just-replaced model's objects
        posePreviewBases = null; // ditto — the pose/joint pickers re-capture the new model's pristine bases
        activePoseName = null;
        activeJointName = null;
        activeJointValue = 0;
        renderPosePicker();
        renderJointPicker();
        assemblyPanel.reset(true);
        gizmoTargets = null; // ditto — a fresh drag re-resolves targets from the new model
        lastRawMassProperties = null; // stale — refers to the just-replaced model
        lastMeasurement = null; // stale entity ids — refer to the just-replaced model
        renderStepPmiList({ dimensions: [], datums: [], datumCount: 0, geometricToleranceCount: 0 }); // ditto — the new file's PMI post follows its geometry
        hideInspectorCard(); // ditto — its facts describe the just-replaced shape
        hideHoverTip();
        lastOpOutcomes = msg.opOutcomes ?? null; // fresh replay outcomes for the Edits history markers
        reportCommandBarOutcome();
        lookForBlendSize();
        lastOpBuckets = msg.opBuckets ?? null; // fresh produced-face classification for the Edits history chips
        applyPendingSymmetryCut();
        lastSketchEntities = msg.sketchEntities ?? [];
        lastEdgeCount = msg.edges.length; // next new edge id is `edge-${lastEdgeCount}`
        lastGroupFaceIds.clear();
        for (const m of msg.meshes) {
          let list = lastGroupFaceIds.get(m.groupId);
          if (!list) { list = []; lastGroupFaceIds.set(m.groupId, list); }
          list.push(m.faceId);
        }
        editsPanel.setQueryBuckets(msg.opBuckets ?? []); // and for the pin-as-query row's bucket picker
        pendingOpQueries = []; // every id was renumbered — staged queries name the old shape
        selectorSynthesizeRequest = null;
        editsPanel.setQueryBusy(false);
        editsPanel.showQueryResult(""); // clear a staged-query line naming pre-reload faces
        guideEntityIds.clear();
        for (const id of msg.guideIds ?? []) guideEntityIds.add(id); // construction geometry: dimmed, refused as feature operands
        viewer.setGuideIds(msg.guideIds ?? []);
        setMeshHealthEligibility(null); // B-rep sources have nothing to heal
        clearWallFitOverlay(); // it marks the geometry before this edit
        hexCheck = null;
        meshingPanel.clearHexChecks(); // as does the hexahedra check
        meshingPanel.showLayersFit("");
        if (printabilityOverlayShown) {
          viewer.setColorFieldOverlay(null); // the flags describe the geometry before this edit
          printabilityOverlayShown = false;
        }
        if (!printabilityPanelEligible) {
          printabilityPanelEligible = true;
          setPrintabilityEligible(true); // a B-rep is measured through its fine tessellation (once: keep the last report on edits)
        }
        if (draftOverlayShown) {
          viewer.setColorFieldOverlay(null); // the draft angles describe the geometry before this edit
          draftOverlayShown = false;
        }
        if (!draftPanelEligible) {
          draftPanelEligible = true;
          setDraftEligible(true);
        }
        if (curvatureOverlayShown) {
          viewer.setColorFieldOverlay(null); // the curvature colours describe the geometry before this edit
          curvatureOverlayShown = false;
          curvatureCache = null;
        }
        if (!curvaturePanelEligible) {
          curvaturePanelEligible = true;
          setCurvatureEligible(true);
        }
        if (!sheetPanelEligible) {
          sheetPanelEligible = true;
          setSheetEligible(true);
        }
        if (!symmetryPanelEligible) {
          symmetryPanelEligible = true;
          setSymmetryEligible(true);
        }
        meshingPanel.setMeshioOpsAvailable(false); // B-rep has exact geometry — no meshio mesh model
        clashPanel.setEligible(true); // exact booleans exist only for B-rep
        assemblyPanel.setEligible(true);
        rulesPanel.setEligible(true);
        clearClashResults(); // re-tessellation may renumber the ids results name
        bomRequestId = null; holeTableRequestId = null; carryPartsRequestId = null; partsRevisionPanel.close(); // a new model supersedes any in-flight BOM request
        setPrimitivesEligible(true); // exact analytic surfaces exist only for B-rep
        primitiveRecognizeRequestId = null; // a new model supersedes any in-flight recognition
        lastPrimitiveReport = null;
        viewer.setFitSeedPickHandler(null);
        lastRegionFit = null;
        regionFitRequestId = null;
        clearMarkupOverlay?.();
        refreshColors();
        renderAnnotationsList(); // detached status may have changed for the new model
        renderEditsUi(); // re-render the history with the fresh per-op outcome markers
        flashExternalEdits();
        scadPanel.setBusy(false); // a Customizer Apply's reload landed
        setSelectableModes(["volume", "surface", "line", "point"]);
        editsPanel.setBRepOnly(true); // fillet/chamfer available for B-rep
        sourceKind = "brep";
        refreshExactButton();
        refreshPinButton();
        refreshBomButton(); // re-evaluate now sourceKind is settled; parts hydration refreshes again if needed
        meshingPanel.setSourceKind("brep");
        meshingPanel.setModelExtents(viewer.getModelExtents());
        meshingPanel.setBudgetFacts(budgetFactsOfModel());
        syncMeshSizeSeed();
        applyInitialViewIfNeeded();
        showSidebar();
        setStatus("");
        selectNewSketch();
        runPendingNacaHook(msg.edges.length); // one-shot NACA select/Parts hook (sets its own status)
      } catch (err) {
        setStatus(`Failed to build geometry: ${(err as Error).message}`, true);
      }
      {
        const waiter = geometryWaiter;
        geometryWaiter = null;
        waiter?.resolve(true);
      }
      break;

    case "faceColours":
      // Roadmap 2.4: colours the STEP itself carries — display-only, below Part colours.
      viewer.setFileFaceColors(new Map(msg.colours.map((c) => [c.faceId, c.rgb] as [string, number])));
      refreshColors();
      break;

    case "stepPmi":
      renderStepPmiList(msg);
      break;

    case "tree":
      // An upgrade is the SAME load's second tree — don't reset a unit the user
      // may have changed in the meantime.
      if (msg.upgrade !== true) setDisplayUnit(displayUnitFromUnitName(msg.sourceUnit) ?? "mm");
      showTree(msg.root, msg.upgrade === true);
      break;

    case "namedPoses":
      namedPoses = Array.isArray(msg.poses) ? msg.poses : [];
      renderPosePicker();
      if (namedPoses.length > 0) showSidebar();
      break;

    case "joints":
      storedJoints = Array.isArray(msg.joints) ? msg.joints : [];
      renderJointPicker();
      if (storedJoints.length > 0) showSidebar();
      break;

    case "explodedViews":
      assemblyPanel.load(msg.views);
      break;
    case "removalResult":
    case "disassemblyResult":
    case "assemblyError":
      if (msg.requestId !== assemblyRequestId) break;
      assemblyRequestId = null;
      if (msg.type === "removalResult") assemblyPanel.showRemoval(msg);
      else if (msg.type === "disassemblyResult") assemblyPanel.showPlan(msg);
      else assemblyPanel.say(msg.message, true);
      break;
    case "designRules":
      rulesPanel.load(msg.rules);
      break;
    case "designRulesOutdated":
      rulesPanel.outdated(msg.checking);
      break;
    case "designRulesResult":
      for (const r of rulesPanel.setResults(msg.results, msg.skipped).slice(0, 1)) setStatus(`Design rule "${r.name}" is broken. See Design Rules.`, true);
      break;
    case "designRulesError":
      rulesPanel.fail(msg.message);
      break;
    case "toleranceResult":
      if (msg.requestId !== toleranceRequestId) break;
      toleranceRequestId = null;
      rulesPanel.renderAnalysis(msg.quantity, msg.report);
      break;
    case "toleranceError":
      if (msg.requestId !== toleranceRequestId) break;
      toleranceRequestId = null;
      rulesPanel.message(msg.message, true);
      break;

    case "parts":
      if (posePreviewBases) clearAssemblyPreview();
      assemblyPanel.reset(false);
      partsModel.load(msg.parts);
      simulation.parts(partsModel.list());
      visibilityState.onPartCountChanged(partsModel.size);
      refreshColors(); // also re-applies visibility state, see refreshColors()
      partsPanel.render(partsModel.list());
      meshingPanel.renderParts(partsModel.list());
      clashPanel.renderParts(partsModel.list().map((p) => p.name));
      assemblyPanel.renderParts(partsModel.list());
      rulesPanel.renderParts(partsModel.list());
      refreshBomButton(); // part count may have changed (hydration, auto-create, external edit)
      showSidebar();
      break;

    case "layers":
      // Silent hydration (initial load, external reconciliation, or a
      // host-side rebind after a topology-changing edit) — does not echo
      // back as a write, same contract as "parts"/"annotations".
      layersModel.load(msg.layers, msg.nextId);
      layersPanel.render(layersModel.list());
      applyVisibilityState(); // a hidden layer hides its members at once
      refreshGizmoAttachment(); // a lock change can arm/disarm the gizmo target
      showSidebar();
      break;

    case "planes":
      // Silent hydration, same contract as "parts"/"annotations".
      planesModel.load(msg.planes);
      syncConstructionPlanesInViewer();
      renderPlanesList();
      refreshBrowser();
      if (editsModel.list().some((o) => (o as unknown as Record<string, unknown>).planeId)) {
        renderEditsUi();
        if (pristineMesh) rebuildMeshModel();
      }
      break;

    case "scadParams":
      // Silent hydration — the host parsed the `.scad` source text with the
      // same parseScadParameters list_scad_parameters uses. Never echoed back.
      lastScadParams = msg.params;
      if (currentFormat === "scad") scadPanel.render(lastScadParams, lastScadOverrides);
      break;

    case "scadOverrides":
      // Silent hydration (initial load or an external sidecar change) — does
      // not echo back as a write, same contract as "parts"/"planes".
      lastScadOverrides = { ...msg.overrides };
      if (currentFormat === "scad") {
        scadPanel.render(lastScadParams, lastScadOverrides);
        scadPanel.setStatus(
          Object.keys(lastScadOverrides).length > 0
            ? `${Object.keys(lastScadOverrides).length} override(s) active`
            : ""
        );
      }
      break;

    case "annotations":
      // Silent hydration (initial load, external reconciliation, or a
      // host-side rebind after a topology-changing edit) — does not echo
      // back as a write, same contract as "parts"/"edits".
      annotationsModel.load(msg.annotations);
      renderAnnotationsList();
      break;

    case "edits":
      // Hydrate the op-stack + variables from the sidecar (does not echo back
      // as a write — both `load`s deliberately skip onChange). The watermark
      // travels with it so the timeline knows which rows are saved into the
      // file itself (Tier 0 Phase 2 — undo/remove/jump refuse to cross it).
      if (msg.followed !== undefined) {
        if (msg.followed !== editsSent || !editsModel.follow(msg.ops)) break;
        renderEditsUi(false);
        if (pristineMesh) rebuildMeshModel();
        break;
      }
      variablesModel.load(msg.variables);
      configurationsModel.load(msg.configurations, msg.activeConfiguration);
      editsModel.load(msg.ops, msg.bakedThrough ?? 0);
      visibilityState.pruneSketchOps(msg.ops.length);
      externalEditsFrom = msg.externalFrom ?? null;
      externalFlashPending = externalEditsFrom !== null;
      renderEditsUi();
      // B-rep arrives already-tessellated with these ops; mesh replays locally.
      if (pristineMesh) rebuildMeshModel();
      showSidebar();
      break;

    case "loadUrl":
      lastSketchEntities = [];
      lastGroupFaceIds.clear();
      await initManifoldBrowser(); // booleans/holes replay synchronously; see loadMeshBytes
      printabilityPanelEligible = COMPARABLE_MESH_FORMATS.has(msg.format);
      setPrintabilityEligible(printabilityPanelEligible);
      draftPanelEligible = printabilityPanelEligible;
      setDraftEligible(draftPanelEligible);
      curvaturePanelEligible = false;
      setCurvatureEligible(false); // a mesh has no analytic surfaces to evaluate
      sheetPanelEligible = false;
      setSheetEligible(false); // a mesh has no analytic bends to develop
      symmetryPanelEligible = false;
      setSymmetryEligible(false); // a mesh uses find_symmetry_plane instead
      setMeshHealthEligibility(COMPARABLE_MESH_FORMATS.has(msg.format) ? (msg.format as MeshParseFormat) : null);
      meshingPanel.setMeshioOpsAvailable(false); // native mesh has no meshio++ mesh model
      clashPanel.setEligible(false); // no exact boolean geometry for a mesh
      assemblyPanel.setEligible(false);
      rulesPanel.setEligible(false);
      clearClashResults();
      bomRequestId = null; holeTableRequestId = null; carryPartsRequestId = null; partsRevisionPanel.close(); // a new model supersedes any in-flight BOM request (eligibility refreshes in loadMeshObjectFromUrl once sourceKind settles)
      setPrimitivesEligible(false); // a mesh has no analytic surfaces to classify
      viewer.setFitSeedPickHandler(null);
      lastRegionFit = null;
      regionFitRequestId = null;
      await loadMeshObjectFromUrl(msg.url, msg.format, msg.format.toUpperCase());
      break;

    case "loadMeshBytes":
      lastSketchEntities = [];
      lastGroupFaceIds.clear();
      // Boolean/hole replays are synchronous, so manifold must be ready before the first one.
      await initManifoldBrowser();
      // A meshio-converted STL boundary is not itself a real .stl/.obj/.ply
      // file on disk (the actual source is VTK/MED/CGNS/Exodus/XDMF/MDPA) —
      // check_mesh_health's MCP tool would reject that source's real path
      // the same way, so the panel stays ineligible here too.
      setMeshHealthEligibility(null);
      printabilityPanelEligible = true; // the converted boundary is a plain triangle mesh the webview can serialise
      setPrintabilityEligible(true);
      draftPanelEligible = true;
      setDraftEligible(true);
      curvaturePanelEligible = false;
      setCurvatureEligible(false); // a meshio boundary has no analytic surfaces
      sheetPanelEligible = false;
      setSheetEligible(false); // a meshio boundary has no analytic bends
      symmetryPanelEligible = false;
      setSymmetryEligible(false); // a meshio boundary uses find_symmetry_plane instead
      // Mesh-ops needs a meshio++ mesh model — every loadMeshBytes source has
      // one except OpenFOAM (geometry-only case staging, no readMesh path).
      meshingPanel.setMeshioOpsAvailable(msg.sourceFormat !== "openfoam");
      meshioOpsRequestId = null; // a new document supersedes any in-flight op
      remeshRequestId = null;
      bomRequestId = null; holeTableRequestId = null; carryPartsRequestId = null; partsRevisionPanel.close(); // same for an in-flight BOM request (eligibility refreshes in loadMeshObjectFromUrl once sourceKind settles)
      clashPanel.setEligible(false); // meshio boundary has no B-rep booleans
      assemblyPanel.setEligible(false);
      rulesPanel.setEligible(false);
      setPrimitivesEligible(false); // meshio boundary has no analytic surfaces
      viewer.setFitSeedPickHandler(null);
      lastRegionFit = null;
      regionFitRequestId = null;
      // Host-converted bytes (meshio++-imported document — VTK/MED/CGNS/
      // Exodus/XDMF/MDPA — funneled into an STL boundary surface via
      // `convertToStlBoundary`/`convertToStlBoundaryWithRegions`; see
      // `src/meshioService.ts`). Fed through the exact same STL-loading path
      // a native `.stl` open uses, via a `blob:` object URL instead of a
      // `vscode-webview://` fetch — base64-over-postMessage rather than a
      // `data:` URL, the same proven pattern `geometry` already uses for
      // large buffers, sidestepping any webview CSP/size-limit uncertainty
      // around `data:` URLs.
      try {
        const bytes = Uint8Array.from(atob(msg.dataBase64), (c) => c.charCodeAt(0));
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "model/stl" }));
        const regionInfo = msg.regionAssignment
          ? { triangleRegion: decodeI32(msg.regionAssignment.triangleRegionIndex) }
          : null;
        try {
          await loadMeshObjectFromUrl(blobUrl, "stl", msg.sourceFormat.toUpperCase(), regionInfo);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
        // `setModel` cleared any overlay; a deck's own multi-point constraints
        // (hanging nodes) come back as links in the file's coordinates.
        if (msg.meshConstraints) {
          setConstraintLinks(
            buildFileConstraintLinks(msg.meshConstraints.points, msg.meshConstraints.indices),
            "file",
            `Show the file's constraint links (slave to master) — ${msg.meshConstraints.summary}`,
            { followModel: true }
          );
        } else {
          setConstraintLinks(null, "file", "");
        }
        // Region names that correlated to boundary triangles (`regionAssignment`
        // present) became Parts host-side — see `provider.ts`'s `handleMeshio`
        // and AGENTS.md's "meshio++ integration" section. Point/cell data array
        // names populate the "Colour by field" selector below (values fetched
        // on demand, only once picked); `fieldDataNames` (whole-mesh, not
        // spatially varying) stays purely informational — nothing to colour by.
        // Set AFTER the load above so `loadMeshObjectFromUrl`'s own
        // "Loading model…" → "" status sequence can't race with and clear this one.
        applyAvailableColorFields(msg.meshioMetadata);
        if (msg.meshioMetadata) {
          const bits: string[] = [];
          if (msg.meshioMetadata.regions.length > 0) {
            const names = msg.meshioMetadata.regions.map((r) => r.name).join(", ");
            bits.push(
              msg.regionAssignment
                ? `${msg.meshioMetadata.regions.length} region(s): ${names} (see Parts)`
                : `${msg.meshioMetadata.regions.length} region(s): ${names} — not imported as Parts/geometry`
            );
          }
          const colorableNames = [...msg.meshioMetadata.pointDataNames, ...msg.meshioMetadata.cellDataNames];
          if (colorableNames.length > 0) bits.push(`data: ${colorableNames.join(", ")} (see "Colour by field")`);
          if (msg.meshioMetadata.fieldDataNames.length > 0) bits.push(`field data: ${msg.meshioMetadata.fieldDataNames.join(", ")} — not imported`);
          if (msg.meshConstraints) bits.push(msg.meshConstraints.summary);
          if (bits.length > 0) setStatus(`Source file also declares ${bits.join(" · ")}.`);
        } else if (msg.meshConstraints) {
          setStatus(`Source file declares ${msg.meshConstraints.summary}.`);
        }
      } catch (err) {
        setStatus(`Failed to load model: ${(err as Error).message}`, true);
      }
      break;

    case "status":
      setStatus(msg.text);
      break;

    case "error":
      setStatus(msg.message, true);
      scadPanel.setBusy(false); // a Customizer Apply's conversion failed — re-enable the form
      break;

    case "editError":
      setStatus(msg.message, true);
      break;

    case "exportMesh":
      try {
        const model = viewer.getModel();
        if (!model) throw new Error("No model loaded");
        const { data, binary } = await exportModel(model, msg.format, msg.unit);
        post({ type: "exportResult", requestId: msg.requestId, data, binary });
      } catch (err) {
        post({ type: "exportError", requestId: msg.requestId, message: (err as Error).message });
      }
      break;

    case "meshingOptions":
      // Initial hydration from the host (or the reloaded sidecar) — does not echo back as a write.
      meshingPanel.setSizeMapProvenance(null);
      meshingModel.load(msg.options);
      syncPartsAxesVisibility();
      syncMeshSizeSeed();
      meshingPanel.render(meshingModel.get());
      syncRefinementRegionOverlay();
      break;

    case "recommendedSizeResult": {
      if (msg.requestId !== recommendedSizeRequestId) break; // stale/dismissed answer
      recommendedSizeRequestId = null;
      if (!msg.ok) {
        if (msg.cancelled) meshingPanel.setRecommendedSize(null);
        else meshingPanel.setRecommendedSize(null, msg.message);
        break;
      }
      meshingPanel.setRecommendedSize({
        value: msg.value,
        rawValue: msg.rawValue,
        rule: msg.rule,
        ...(msg.source ? { source: msg.source } : {}),
        path: msg.path,
      });
      break;
    }

    case "sizeMapFileResult": {
      if (msg.requestId !== sizeMapRequestId) break; // stale/dismissed answer
      sizeMapRequestId = null;
      if (!msg.ok) {
        if (msg.cancelled) {
          meshingPanel.setSizeMapBusy(false);
        } else {
          meshingPanel.setSizeMapError(msg.message);
        }
        break;
      }
      meshingPanel.setSizeMapBusy(false);
      meshingModel.update({ sizeField: msg.sizeField });
      meshingPanel.setSizeMapProvenance({
        path: msg.path,
        field: msg.field,
        samples: msg.samples,
        totalPoints: msg.totalPoints,
        sha256: msg.sha256,
        warnings: msg.warnings,
      });
      {
        const base = msg.path.replace(/\\/g, "/").split("/").pop() || msg.path;
        setStatus(`Size map: ${msg.samples} sample(s) from field ${msg.field} (${base}) — saved with the mesh options.`);
      }
      break;
    }

    case "meshingPresets":
      // The saved-preset library for this document's folder — silent load,
      // never echoed back (the `meshingOptions` hydration contract above).
      meshingPanel.renderPresets(msg.presets);
      break;

    case "viewState":
      // Initial hydration (or a reconciled external change to `.view.json`) —
      // `null` means no sidecar exists yet for this document. Applied once
      // geometry has also arrived; see `applyInitialViewIfNeeded`. A reload
      // AFTER the initial apply (external-change reconciliation) re-applies
      // it directly instead — going back through `applyInitialViewIfNeeded`
      // would no-op on its `hasAppliedInitialView` guard.
      pendingViewState = msg.view;
      if (hasAppliedInitialView) {
        if (msg.view) applyViewState(msg.view);
      } else {
        applyInitialViewIfNeeded();
      }
      break;

    case "undo":
      performUndo();
      break;

    case "redo":
      performRedo();
      break;

    case "frameProfiles":
      editsPanel.setFrameProfiles(msg.profiles);
      break;

    case "projectMaterials":
      partsPanel.projectMaterials = msg.presets;
      partsPanel.render(partsModel.list());
      break;
    case "viewerDefaults":
      // Cross-document settings — only ever initial state; per-document sidecar
      // values and runtime toggles (the toolbar Grid button) always win once set.
      meshSizePreset = msg.meshSizePreset;
      browserTessellation = normalizeTessellationQuality(msg.tessellationQuality);
      commandPalette.setSingleKeys(msg.singleKeyCommands);
      commandPalette.setKeymap(msg.keymap);
      ribbon?.setDefaultFull(msg.ribbonCommands === "full");
      ribbonDefaultHidden = msg.ribbon === false;
      if (!ribbonHiddenExplicit) ribbon?.setState({ hidden: ribbonDefaultHidden });
      // Display locale first, then re-render any dock text already written in
      // the default en-US before this message arrived (messages have no fixed order).
      setDisplayLocale(msg.uiLocale);
      setWebviewLocale(msg.uiLocale);
      localizeWebviewDom(document.documentElement);
      renderDockEntityCounts(lastDockEntityCounts);
      renderDockMeshStats(lastDockMeshStats);
      renderDockCursor();
      viewer.applyDefaults(msg);
      document.getElementById("grid")?.setAttribute("aria-checked", String(viewer.isGridVisible()));
      refreshBrowser();
      syncMeshSizeSeed();
      {
        const bg = document.getElementById("vc-background") as HTMLInputElement | null;
        if (bg) bg.value = msg.background;
      }
      break;

    case "simulationLoaded":
      simulation.receive(msg);
      break;
    case "documentInfo": {
      simulation.open(msg.path);
      currentDocumentPath = msg.relativePath ?? msg.path;
      // The menubar's document chip. Everything goes through textContent /
      // title — the name is a filename, i.e. untrusted document-derived text,
      // and must never reach innerHTML. A missing element (a stripped-down
      // harness) is a no-op rather than a throw, like every other setup here.
      currentFormat = msg.format;
      browserDocName = msg.name;
      browserUnsavedEdits = msg.unsavedEdits;
      refreshBrowser();
      setScadEligible();
      const chip = document.getElementById("doc-chip");
      const name = document.getElementById("doc-chip-name");
      const format = document.getElementById("doc-chip-format");
      const dot = document.getElementById("doc-chip-dirty");
      const unsaved = document.getElementById("doc-chip-unsaved");
      if (!chip || !name || !format || !dot) break;
      name.textContent = msg.name;
      format.textContent = msg.format ?? "";
      chip.title = msg.path;
      dot.hidden = !msg.dirty;
      // "3 unsaved edits" — a count, never a verdict. Empty when clean, so the
      // span collapses instead of leaving a gap in the chip.
      if (unsaved) unsaved.textContent = unsavedEditsLabel(msg.dirty ? msg.unsavedEdits : 0);
      chip.hidden = false;
      break;
    }

    case "kernelStatus": {
      // The status bar's kernel readiness. Text and tone come from the pure
      // describeKernelState so the wording is unit-tested; this is only the DOM
      // half, tolerant of a stripped-down harness like every other setter here.
      const box = document.getElementById("kernel-status");
      const text = document.getElementById("kernel-status-text");
      if (!box || !text) break;
      const d = describeKernelState(msg.state);
      text.textContent = d.text;
      box.dataset.tone = d.tone;
      break;
    }

    case "screenshotRequest":
      try {
        viewer.render(); // force a fresh frame right before capture (no persistent preserveDrawingBuffer)
        const data = viewer.captureScreenshotBase64();
        post({ type: "screenshotResult", requestId: msg.requestId, data });
      } catch (err) {
        post({ type: "screenshotError", requestId: msg.requestId, message: (err as Error).message });
      }
      break;

    case "zoomToSelection":
      // Focused-editor command (`cad-preview.zoomToSelection`) — the same
      // choke point as the Select-menu button, so both surfaces stay in
      // lockstep. Fire-and-forget: guidance surfaces on the status line.
      zoomToSelection();
      break;

    case "spacemouse": {
      // 6DOF motion event: deadzone + normalize +
      // apply via the standard rotateView/panView/zoomView entry points, so
      // view-state autosave and render-on-demand invalidation compose for
      // free (both ride controls.update() → "change"). Acts on the focused
      // pane under split view, like every other no-argument camera API.
      // The message is a public contract (any producer may post it), so the payload is
      // sanitised first: a malformed one is dropped, never thrown on.
      const input = sanitizeSpaceMouseMessage(msg.motion, msg.buttons);
      if (!input) break;
      const now = performance.now();
      const dtMs = lastSpaceMouseAt === 0 ? 16 : now - lastSpaceMouseAt;
      lastSpaceMouseAt = now;
      lastSpaceMouseButtons = applySpaceMouseInput(viewer, input.motion, input.buttons, lastSpaceMouseButtons, dtMs);
      break;
    }

    case "renderViewRequest":
      // Every renderViewRequest this feature ever sends targets a
      // disposable, harness-only headless page (src/renderService.ts) —
      // never a live interactive session — so mutating camera-up/wireframe/
      // visibility here needs no state restoration afterward.
      try {
        viewer.setCameraUp(new THREE.Vector3(...(msg.up ?? [0, 1, 0])));
        if (msg.frameBox) {
        // Fill the frame with one entity rather than the whole model. Uses
        // frameBox (not setViewDirection, which keeps the current distance).
        viewer.frameBox(
          new THREE.Box3(new THREE.Vector3(...msg.frameBox.min), new THREE.Vector3(...msg.frameBox.max)),
          new THREE.Vector3(...msg.direction)
        );
      } else {
        viewer.setViewDirection(new THREE.Vector3(...msg.direction));
      }
        if (msg.focus || msg.hide) {
          viewer.applyPartVisibility(msg.hide ?? [], msg.focus?.length ? msg.focus : null);
        }
        if (msg.wireframe !== undefined) viewer.setWireframe(msg.wireframe);
        // After the legacy wireframe flag so an explicit displayMode wins. The
        // display-mode handle ends in refreshColors(), the contract every
        // material-affecting switch relies on (Flat swaps the material).
        if (msg.displayMode !== undefined) appearanceControls?.applyDisplayMode(msg.displayMode);
        // Section: the same handle view-state restore uses, so the stencil cap
        // and plane maths are the interactive viewer's, not a second copy.
        if (msg.clip !== undefined || msg.clipPlanes !== undefined || msg.clipBox !== undefined) {
          clippingControls?.applyState(msg.clip ?? null, {
            ...(msg.clipPlanes !== undefined ? { clipPlanes: msg.clipPlanes } : {}),
            ...(msg.clipBox !== undefined ? { clipBox: msg.clipBox } : {}),
          });
        }
        if (msg.roleGlyphs !== undefined) {
          setRoleGlyphsEnabled(msg.roleGlyphs === true, false);
        }
        if (msg.heatmap === "draft" || msg.heatmap === "thickness") {
          const triPos = viewer.getModelTrianglePositions();
          if (triPos) {
            const vertCount = Math.floor(triPos.length / 3);
            const indices = new Uint32Array(vertCount);
            for (let i = 0; i < vertCount; i++) indices[i] = i;
            if (msg.heatmap === "draft") {
              const res = computeDraftHeatmap(triPos, indices, [0, 0, 1]);
              const perVert = new Float32Array(vertCount);
              for (let t = 0; t < res.triangleCount; t++) {
                const a = Number.isFinite(res.anglesDeg[t]) ? res.anglesDeg[t] : 0;
                perVert[t * 3] = a; perVert[t * 3 + 1] = a; perVert[t * 3 + 2] = a;
              }
              viewer.setColorFieldOverlay(buildColorFieldOverlay(triPos, perVert, -90, 90));
            } else {
              const res = computeThicknessHeatmap(triPos, indices);
              const perVert = new Float32Array(vertCount);
              for (let t = 0; t < res.triangleCount; t++) {
                const d = Number.isFinite(res.thicknessMm[t]) ? res.thicknessMm[t] : res.minMm;
                perVert[t * 3] = d; perVert[t * 3 + 1] = d; perVert[t * 3 + 2] = d;
              }
              viewer.setColorFieldOverlay(buildColorFieldOverlay(triPos, perVert, res.minMm, Math.max(res.maxMm, res.minMm + 1e-6)));
            }
          }
        }
        viewer.render();
        if (msg.entityLabels) {
          const labelMode = typeof msg.entityLabels === "string" ? msg.entityLabels : "surface";
          const { width, height } = viewer.getViewportCssSize();
          const decl = declutterEntityLabels(viewer.getEntityLabelCandidates(labelMode), width, height);
          viewer.setEntityLabelsCanvas(
            renderEntityLabelsCanvas(decl.labels, width, height, window.devicePixelRatio || 1)
          );
        } else {
          viewer.setEntityLabelsCanvas(null);
        }
        const data = viewer.captureLabeledScreenshotBase64(msg.label);
        post({ type: "renderViewResult", requestId: msg.requestId, data });
      } catch (err) {
        post({ type: "renderViewError", requestId: msg.requestId, message: (err as Error).message });
      }
      break;

    case "massPropertiesResult":
      if (msg.requestId !== massPropertiesRequestId) break; // stale — a newer refresh superseded it
      renderMassProperties(msg.properties);
      break;

    case "massPropertiesError":
      if (msg.requestId !== massPropertiesRequestId) break;
      massPropertiesPanel.renderMessage(msg.message, true);
      break;

    case "bomResult": {
      if (msg.requestId !== bomRequestId) break; // stale — a newer click/load superseded it
      bomRequestId = null;
      for (const w of msg.warnings) setStatus(w);
      const copied = await copyTextToClipboard(bomTsv(msg.rows));
      if (copied) {
        setStatus(`BOM copied (${msg.rows.length} row${msg.rows.length === 1 ? "" : "s"}).`);
      } else {
        setStatus("Copy BOM failed: the clipboard write was denied.", true);
      }
      break;
    }

    case "bomError":
      if (msg.requestId !== bomRequestId) break;
      bomRequestId = null;
      setStatus(msg.message, true);
      break;

    case "blendSizeResult":
      if (msg.requestId === blendSearch?.requestId) takeBlendSearchResult(msg.found);
      break;

    case "carryPartsResult":
      if (msg.requestId !== carryPartsRequestId) break; // the model was reloaded meanwhile
      carryPartsRequestId = null;
      partsRevisionPanel.show(msg.previousName, msg.parts, msg.revision, msg.warnings);
      break;

    case "carryPartsError":
      if (msg.requestId !== carryPartsRequestId) break;
      carryPartsRequestId = null;
      if (msg.message) partsRevisionPanel.message(msg.message, true);
      else partsRevisionPanel.close();
      break;

    case "holeTableResult": {
      if (msg.requestId !== holeTableRequestId) break; // stale — a newer click/load superseded it
      holeTableRequestId = null;
      for (const w of msg.warnings) setStatus(w);
      const copied = await copyTextToClipboard(holeTableTsv(msg.rows));
      if (!copied) {
        setStatus("Copy hole table failed: the clipboard write was denied.", true);
      } else {
        const holes = msg.rows.reduce((n, r) => n + r.count, 0);
        setStatus(`Hole table copied (${msg.rows.length} row${msg.rows.length === 1 ? "" : "s"}, ${holes} face${holes === 1 ? "" : "s"}).`);
      }
      break;
    }

    case "holeTableError":
      if (msg.requestId !== holeTableRequestId) break;
      holeTableRequestId = null;
      setStatus(msg.message, true);
      break;

    case "clashCheckResult":
      if (msg.requestId !== clashCheckRequestId) break; // stale — a newer check superseded it
      clashCheckRequestId = null;
      clashPanel.setBusy(false);
      lastClashResults = {
        kind: "pair",
        pair: {
          partA: clashLastPair?.partA ?? "",
          partB: clashLastPair?.partB ?? "",
          hasOverlap: msg.result.hasOverlap,
          overlapVolumeMm3: msg.result.hasOverlap ? msg.result.overlapVolume : null,
          ...(msg.result.clearance !== undefined ? { clearanceMm: msg.result.clearance } : {}),
          withinClearance: msg.result.withinClearance,
          unresolvedA: msg.result.unresolvedA,
          unresolvedB: msg.result.unresolvedB,
        },
      };
      renderClashResults();
      break;

    case "clashCheckError":
      if (msg.requestId !== clashCheckRequestId) break;
      clashCheckRequestId = null;
      clashPanel.setBusy(false);
      clashPanel.renderMessage(msg.message, true);
      break;

    case "clashCheckAllResult":
      if (msg.requestId !== clashCheckAllRequestId) break;
      clashCheckAllRequestId = null;
      clashPanel.setBusy(false);
      lastClashResults = {
        kind: "all",
        pairs: msg.pairs.map((p) => ({
          partA: p.partA,
          partB: p.partB,
          hasOverlap: p.hasOverlap,
          overlapVolumeMm3: p.hasOverlap ? p.overlapVolume : null,
          ...(p.clearance !== undefined ? { clearanceMm: p.clearance } : {}),
          withinClearance: p.withinClearance,
          screenedByBbox: p.screenedByBbox,
          unchecked: p.unchecked,
          unresolvedA: p.unresolvedA,
          unresolvedB: p.unresolvedB,
        })),
        totalPairs: msg.totalPairs,
        checkedPairs: msg.checkedPairs,
      };
      renderClashResults();
      break;

    case "clashCheckAllError":
      if (msg.requestId !== clashCheckAllRequestId) break;
      clashCheckAllRequestId = null;
      clashPanel.setBusy(false);
      clashPanel.renderMessage(msg.message, true);
      break;

    case "interfacesResult": {
      if (msg.requestId !== interfacesRequestId) break; // stale — a newer run/load superseded it
      interfacesRequestId = null;
      clashPanel.setBusy(false);
      const pairs: InterfacePairDisplay[] = msg.report.pairs.map((p) => ({
        partA: msg.parts[p.groupA] ?? `group-${p.groupA}`,
        partB: msg.parts[p.groupB] ?? `group-${p.groupB}`,
        faceA: p.faceA,
        faceB: p.faceB,
        gap: convertLength(p.gap, currentDisplayUnit),
        kind: p.kind,
        contactArea: p.contactArea == null ? null : convertArea(p.contactArea, currentDisplayUnit),
        normalDot: p.normalDot,
      }));
      clashPanel.renderInterfaces(
        pairs,
        {
          tolerance: convertLength(msg.report.tolerance, currentDisplayUnit),
          counts: msg.report.counts,
          ignoredNonOpposing: msg.report.ignoredNonOpposing,
          testedFacePairs: msg.report.facePairsTested,
          truncated: msg.report.truncated,
        },
        currentDisplayUnit
      );
      break;
    }

    case "interfacesError":
      if (msg.requestId !== interfacesRequestId) break;
      interfacesRequestId = null;
      clashPanel.setBusy(false);
      clashPanel.renderInterfacesMessage(msg.message, true);
      break;

    case "macros":
      macrosPanel.render(msg.macros);
      break;

    case "macroApplyOps":
      // Straight onto the op stack, so the macro's ops are undoable and
      // removable one by one exactly like hand-applied edits.
      for (const op of msg.ops) editsModel.push(op);
      break;

    case "entityFactsResult": {
      const ruleWaiter = ruleFactWaiters.get(msg.requestId);
      if (ruleWaiter) { ruleFactWaiters.delete(msg.requestId); ruleWaiter(msg.facts); break; }
      // Clip ▸ Face shares this round trip with the inspector card, latched on
      // its own request id — checked first so a clip reply is never mistaken
      // for a card reply, and vice versa.
      if (msg.requestId === clipFaceFactsRequestId) {
        clipFaceFactsRequestId = null;
        applyClipFromFaceFacts(msg.facts);
        break;
      }
      if (msg.requestId !== entityFactsRequestId) break; // stale — a newer selection superseded it
      knownEntityFacts.set(msg.facts.entityId, { facts: msg.facts, opCount: editsModel.list().length });
      renderInspectorCard(msg.facts.entityId, msg.facts);
      break;
    }

    case "entityFactsError": {
      const ruleErr = ruleFactWaiters.get(msg.requestId);
      if (ruleErr) { ruleFactWaiters.delete(msg.requestId); ruleErr(null, msg.message); break; }
      if (msg.requestId === clipFaceFactsRequestId) {
        clipFaceFactsRequestId = null;
        setStatus(msg.message, true);
        break;
      }
      if (msg.requestId !== entityFactsRequestId) break;
      // Keep the card, showing why — silently vanishing would read as a bug.
      renderInspectorCard(selection.list()[0]?.entityId ?? "", null, msg.message);
      break;
    }

    case "resolveSelectorResult": {
      const waiter = resolveSelectorWaiters.get(msg.requestId);
      if (waiter) { resolveSelectorWaiters.delete(msg.requestId); waiter(msg.entityIds); }
      break;
    }

    case "resolveSelectorError": {
      const waiter = resolveSelectorWaiters.get(msg.requestId);
      if (waiter) { resolveSelectorWaiters.delete(msg.requestId); waiter(null, msg.message); }
      break;
    }

    case "selectEntitiesReply": {
      const waiter = selectEntitiesWaiters.get(msg.requestId);
      if (waiter) {
        selectEntitiesWaiters.delete(msg.requestId);
        waiter({ entityIds: msg.entityIds, warnings: msg.warnings, error: msg.error });
      }
      break;
    }

    case "selectorSynthesizeResult": {
      const refWaiter = referenceSynthesizeWaiters.get(msg.requestId);
      if (refWaiter) { referenceSynthesizeWaiters.delete(msg.requestId); refWaiter(msg.results); break; }
      const req = selectorSynthesizeRequest;
      if (!req || msg.requestId !== req.id) break; // stale — a newer synthesize (or a geometry reload) superseded it; never consume its latch
      selectorSynthesizeRequest = null;
      editsPanel.setQueryBusy(false);
      // One entry per (form, field): a later synthesize for the same field
      // replaces the earlier one, so the row's single line always describes
      // exactly what Apply would attach.
      pendingOpQueries = pendingOpQueries.filter((q) => q.form !== req.form || q.field !== req.field);
      const refused = msg.results.filter((r) => !r.query || !r.kind);
      if (refused.length === 0 && msg.results.length > 0) {
        const staged = msg.results.map((r) => ({ entityId: r.entityId, query: r.query!, kind: r.kind! }));
        // All staged under the one requested field (the row pins exactly one
        // face — the click-time guard guarantees a singleton set).
        const summary = `Pinned ${staged.map((s) => s.entityId).join(", ")} as ${describeSelectorQuery(staged[0].query)} — attaches on Apply while the selection is unchanged.`;
        pendingOpQueries.push({ form: req.form, field: req.field, query: staged[0].query, kind: staged[0].kind, entityIds: req.ids, summary });
        editsPanel.showQueryResult(summary);
      } else {
        const reasons = refused.map((r) => `${r.entityId}: ${r.reason ?? "no exact query"}`).join("; ");
        editsPanel.showQueryResult(msg.results.length === 0 ? "The host returned no inductions." : `No query staged — ${reasons}`, true);
      }
      scheduleOpPreview(); // re-resolve through the staged query, if any — preview and Apply share the attach path
      break;
    }

    case "selectorSynthesizeError": {
      const refWaiter = referenceSynthesizeWaiters.get(msg.requestId);
      if (refWaiter) { referenceSynthesizeWaiters.delete(msg.requestId); refWaiter([]); break; }
      if (!selectorSynthesizeRequest || msg.requestId !== selectorSynthesizeRequest.id) break; // stale
      selectorSynthesizeRequest = null;
      editsPanel.setQueryBusy(false);
      editsPanel.showQueryResult(msg.message, true);
      break;
    }

    case "standardPartsSearchResult":
      if (msg.requestId !== standardPartsSearchRequestId) break; // stale — a newer search superseded it
      standardPartsPanel.renderResults(msg.items, msg.total);
      // Thumbnails are a second, fire-and-forget round trip (roadmap Tier 1
      // "Standard-parts thumbnails"): the rows render as text immediately and
      // decorate when images land. Failures surface as absent thumbnails —
      // there is no error message to handle here by design.
      if (msg.items.length > 0) {
        post({
          type: "standardPartsThumbsRequest",
          searchId: msg.requestId,
          ids: msg.items.map((i) => i.id),
        });
      }
      break;

    case "standardPartsThumbsResult":
      // Stale-generation guard, twice over: the host only answers the search
      // it remembers, AND this ignores anything that is not the latest
      // search — an old page's thumbnails must never decorate new rows.
      if (msg.searchId !== standardPartsSearchRequestId) break;
      standardPartsPanel.setThumbnails(msg.thumbs);
      break;

    case "standardPartsSearchError":
      if (msg.requestId !== standardPartsSearchRequestId) break;
      standardPartsPanel.renderError(msg.message);
      break;

    case "standardPartsInsertResult": {
      const id = standardPartsInsertRequests.get(msg.requestId);
      standardPartsInsertRequests.delete(msg.requestId);
      if (!id) break;
      standardPartsPanel.onInsertSettled(id);
      if (msg.path) standardPartsPanel.setStatus(`Inserted → ${msg.path}`);
      break;
    }

    case "standardPartsInsertError": {
      const id = standardPartsInsertRequests.get(msg.requestId);
      standardPartsInsertRequests.delete(msg.requestId);
      if (id) standardPartsPanel.onInsertSettled(id);
      standardPartsPanel.setStatus(msg.message, true);
      break;
    }

    case "importSvgResult":
      importSvgPaths(msg.text);
      break;

    case "importSvgError":
      setStatus(`SVG import failed: ${msg.message}`, true);
      break;

    case "importDxfResult":
      importDxfPaths(msg.text);
      break;

    case "importDxfError":
      setStatus(`DXF import failed: ${msg.message}`, true);
      break;

    case "measureExactResult": {
      if (msg.requestId !== measureExactRequestId) break; // stale — a newer request/Clear superseded it
      const label = msg.result.kind === "distance" ? "D" : msg.result.kind === "edgeLength" ? "L" : "R";
      setMeasureReadout(`${label}_exact = ${formatMeasureLength(msg.result.value)}`);
      (document.getElementById("measure-exact-btn") as HTMLButtonElement | null)?.removeAttribute("disabled");
      break;
    }

    case "measureExactError":
      if (msg.requestId !== measureExactRequestId) break;
      setMeasureReadout(msg.message, true);
      (document.getElementById("measure-exact-btn") as HTMLButtonElement | null)?.removeAttribute("disabled");
      break;

    case "meshHealResult":
      if (msg.requestId !== meshHealRequestId) break; // stale — a newer check/load superseded it
      meshHealthPanel.render(msg.report);
      break;

    case "meshDiagnoseResult":
      if (msg.requestId !== meshDiagnoseRequestId) break; // stale
      repairPanel.renderDiagnosis(msg.diagnosis);
      break;

    case "meshDiagnoseError":
      if (msg.requestId !== meshDiagnoseRequestId) break;
      repairPanel.renderMessage(`Could not check the mesh: ${msg.message}`, true);
      break;

    case "meshRepairResult":
      if (msg.requestId !== meshRepairRequestId) break;
      meshRepairRequestId = null;
      repairPanel.renderRepairResult(msg.result);
      break;

    case "meshRepairError":
      if (msg.requestId !== meshRepairRequestId) break;
      meshRepairRequestId = null;
      repairPanel.renderRepairFailure(msg.message);
      break;

    case "meshRepairCancelled":
      if (msg.requestId !== meshRepairRequestId) break;
      meshRepairRequestId = null;
      repairPanel.renderRepairCancelled();
      break;

    case "meshHealError":
      if (msg.requestId !== meshHealRequestId) break;
      meshHealthPanel.renderMessage(msg.message, true);
      break;

    case "meshioOpsResult":
      if (msg.requestId !== meshioOpsRequestId) break; // stale — a newer run/load superseded it
      meshioOpsRequestId = null;
      meshingPanel.renderMeshOpsResult(msg.steps, msg.warnings);
      break;

    case "remeshResult":
      if (msg.requestId !== remeshRequestId) break;
      remeshRequestId = null;
      meshingPanel.finishRemesh(msg.cancelled ? "Remesh cancelled — no file written." :
        `${msg.report?.module}: ${msg.report?.inputCells} → ${msg.report?.outputCells} cells. ` +
        (msg.adapt
          ? `Adapted to ${msg.adapt.field}: sizes ${msg.adapt.sizeRange[0].toPrecision(3)}–${msg.adapt.sizeRange[1].toPrecision(3)}, conservation error ${msg.adapt.conservation.relError.toExponential(1)}. `
          : "") +
        `Saved ${msg.written}. ${msg.warnings.join(" · ")}`);
      break;
    case "remeshError":
      if (msg.requestId !== remeshRequestId) break;
      remeshRequestId = null;
      meshingPanel.finishRemesh(msg.message, true);
      break;

    case "meshioOpsError":
      if (msg.requestId !== meshioOpsRequestId) break;
      meshioOpsRequestId = null;
      meshingPanel.renderMeshOpsStatus(msg.message, true);
      break;

    case "meshSweepResult":
      if (msg.requestId !== meshSweepRequestId) break; // stale — a newer run/load superseded it
      meshSweepRequestId = null;
      // `cancelled` is a normal outcome (the sweep section's Cancel), not an
      // error: the host returns the runs that completed, and the panel says
      // the table is partial rather than rendering a short comparison bare.
      meshingPanel.renderSweepResult(msg.runs, msg.cancelled, msg.warnings, msg.note, msg.outputDir);
      break;

    case "meshSweepError":
      if (msg.requestId !== meshSweepRequestId) break;
      meshSweepRequestId = null;
      meshingPanel.renderSweepStatus(msg.message, true);
      break;

    case "fitRegionResult":
      if (msg.requestId !== regionFitRequestId) break;
      lastRegionFit = msg.fit;
      regionFitPanel.render(msg.fit);
      break;

    case "fitRegionError":
      if (msg.requestId !== regionFitRequestId) break;
      regionFitPanel.renderMessage(msg.message, true);
      break;

    case "primitiveRecognizeResult":
      if (msg.requestId !== primitiveRecognizeRequestId) break; // stale — a newer recognition/load superseded it
      primitiveRecognizeRequestId = null;
      lastPrimitiveReport = msg.report;
      primitivePanel.setBusy(false);
      primitivePanel.render({
        solidCount: msg.report.solidCount,
        solids: msg.report.solids.map((s) => ({
          solidId: s.solidId,
          faceCount: s.faceCount,
          inventory: s.inventory as unknown as Record<string, number>,
          candidateKind: s.candidate?.kind ?? null,
          candidateSummary: s.candidate ? primitiveCandidateSummary(s.candidate) : null,
          fitResidual: s.fitResidual,
          fitResidualFrac: s.fitResidualFrac,
          reason: s.candidate ? undefined : "no signature match — not a recognized primitive",
        })),
      });
      break;

    case "qualityGateResult":
      if (msg.requestId !== qualityGateRequestId) break; // stale — a newer run superseded it
      qualityGateRequestId = null;
      meshingPanel.renderGateResult(msg.result);
      break;
    case "qualityGateError":
      if (msg.requestId !== qualityGateRequestId) break;
      qualityGateRequestId = null;
      meshingPanel.renderGateMessage(msg.message);
      break;
    case "wallFitResult": {
      if (msg.requestId !== wallFitRequestId) break;
      wallFitRequestId = null;
      const fit = msg.fit;
      if (!fit || fit.fittingTotalHeight === null) {
        meshingPanel.showLayersFit(msg.error ?? "No wall thickness could be measured.");
      } else {
        clearWallFitOverlay();
        if (msg.positions && msg.values) {
          // 1 where the layers do not fit, 0 elsewhere: the two ends of the ramp.
          viewer.setColorFieldOverlay(buildColorFieldOverlay(decodeF32Local(msg.positions), decodeF32Local(msg.values), 0, 1));
          wallFitOverlayShown = true;
          printabilityOverlayShown = draftOverlayShown = deviationOverlayShown = curvatureOverlayShown = false;
        }
        const height = Number(fit.totalHeight.toPrecision(4));
        const fits = Number(fit.fittingTotalHeight.toPrecision(4));
        meshingPanel.showLayersFit(
          fit.tooThinShare > 0
            ? `Layers ${height} mm high do not fit ${(100 * fit.tooThinShare).toFixed(1)}% of the measured surface (marked in yellow). ${fits} mm fits everywhere measured.`
            : `Layers ${height} mm high are within the wall thickness everywhere measured (up to ${fits} mm). The mesher can still shrink them near edges and corners.`,
          wallFitOverlayShown
        );
      }
      break;
    }
    case "printabilityResult": {
      if (msg.requestId !== printabilityRequestId) break; // stale — a newer check/load superseded it
      printabilityRequestId = null;
      printabilityPanel.setBusy(false);
      printabilityPanel.render(msg.report, msg.up);
      const printPositions = decodeF32Local(msg.positions);
      const printValues = decodeF32Local(msg.values);
      lastPrintabilityData = { positions: printPositions, values: printValues };
      if ((document.getElementById("printability-heatmap") as HTMLInputElement | null)?.checked) {
        applyPrintabilityHeatmap(true);
      } else {
        // Overhang flags per corner (0/1) on the viridis ramp: yellow = needs support.
        viewer.setColorFieldOverlay(buildColorFieldOverlay(printPositions, printValues, 0, 1));
        printabilityPanel.setHeatmapRange(0, 0, false);
        printabilityOverlayShown = true;
      }
      deviationOverlayShown = false; // the colour-field slot now belongs to this overlay
      draftOverlayShown = false;
      curvatureOverlayShown = false;
      break;
    }
    case "draftResult": {
      if (msg.requestId !== draftRequestId) break; // stale — a newer check/load superseded it
      draftRequestId = null;
      draftPanel.setBusy(false);
      draftPanel.render(msg.report);
      const draftPositions = decodeF32Local(msg.positions);
      const draftValues = decodeF32Local(msg.values);
      lastDraftData = {
        positions: draftPositions,
        values: draftValues,
        pull: [msg.report.pull[0], msg.report.pull[1], msg.report.pull[2]],
      };
      if ((document.getElementById("draft-heatmap") as HTMLInputElement | null)?.checked) {
        applyDraftHeatmap(true);
      } else {
        // Draft angle per corner (degrees) on the viridis ramp, clamped to ±15°: 0° (no draft) is the middle.
        viewer.setColorFieldOverlay(buildColorFieldOverlay(draftPositions, draftValues, -15, 15));
        draftPanel.setHeatmapRange(0, 0, false);
        draftOverlayShown = true;
      }
      deviationOverlayShown = false;
      printabilityOverlayShown = false; // the colour-field slot now belongs to this overlay
      curvatureOverlayShown = false;
      break;
    }
    case "draftError":
      if (msg.requestId !== draftRequestId) break;
      draftRequestId = null;
      draftPanel.setBusy(false);
      draftPanel.renderMessage(msg.message, true);
      break;
    case "variableRangeResult": {
      if (msg.requestId !== variableRangeRequest?.requestId) break;
      const { variable } = variableRangeRequest;
      variableRangeRequest = null;
      const low = msg.lower.failsAt === undefined ? `${msg.lower.lastWorking} or lower` : `${msg.lower.lastWorking} (${msg.lower.failsAt} fails: ${msg.lower.reason})`;
      const high = msg.upper.failsAt === undefined ? `${msg.upper.lastWorking} or higher` : `${msg.upper.lastWorking} (${msg.upper.failsAt} fails: ${msg.upper.reason})`;
      variablesPanel.setRange(variable, `Works from ${low} to ${high}`);
      break;
    }
    case "variableRangeError": {
      if (msg.requestId !== variableRangeRequest?.requestId) break;
      const { variable } = variableRangeRequest;
      variableRangeRequest = null;
      variablesPanel.setRange(variable, msg.message);
      break;
    }
    case "variableSweepResult":
      if (msg.requestId !== variableSweepRequestId) break;
      variableSweepRequestId = null;
      variablesPanel.setSweepBusy(false);
      variablesPanel.renderSweepRows(msg.axisName, msg.rows);
      if (msg.cancelled) setStatus(`Variable sweep cancelled after ${msg.rows.length} point(s).`, false);
      break;
    case "variableSweepError":
      if (msg.requestId !== variableSweepRequestId) break;
      variableSweepRequestId = null;
      variablesPanel.setSweepBusy(false);
      setStatus(msg.message, true);
      break;
    case "curvatureResult": {
      if (msg.requestId !== curvatureRequestId) break; // stale — a newer check/load superseded it
      curvatureRequestId = null;
      curvaturePanel.setBusy(false);
      curvaturePanel.render(msg.faces as CurvatureFaceFact[]);
      if (msg.positions && msg.gaussian && msg.mean && msg.max && msg.min) {
        curvatureCache = {
          positions: decodeF32Local(msg.positions),
          fields: {
            gaussian: decodeF32Local(msg.gaussian),
            mean: decodeF32Local(msg.mean),
            max: decodeF32Local(msg.max),
            min: decodeF32Local(msg.min),
          },
          isoLines: msg.isoLines ? decodeF32Local(msg.isoLines) : null,
        };
        curvatureField = curvaturePanel.field;
        curvatureIsoOn = curvaturePanel.isoOn;
        applyCurvatureOverlay();
      }
      break;
    }
    case "curvatureError":
      if (msg.requestId !== curvatureRequestId) break;
      curvatureRequestId = null;
      curvaturePanel.setBusy(false);
      curvaturePanel.renderMessage(msg.message, true);
      break;
    case "sketchState":
      sketchPanel.setState(msg.constraints, msg.report, msg.skipped, msg.message, msg.curves ?? [], msg.canDraw ?? false);
      break;
    case "sketchFromFaceResult":
      selectSketchOps = msg.ops;
      break;
    case "sketchUnderlayResult": {
      if (msg.requestId !== sketchUnderlayRequestId) break;
      sketchUnderlayRequestId = null;
      const token = ++sketchUnderlayDecodeToken;
      const img = new Image();
      img.onload = () => {
        if (token !== sketchUnderlayDecodeToken) return; // cleared/superseded while decoding
        sketchUnderlayImage = img;
        const diag = viewer.getModelExtents()?.diagonal ?? 100;
        const width = Math.max(1, diag * 0.5);
        sketchPanel.setUnderlayState({ loaded: true, name: msg.name, width });
        applySketchUnderlay();
        setStatus(`Loaded reference image ${msg.name} on the sketch plane (display-only, session-only).`);
      };
      img.onerror = () => {
        if (token !== sketchUnderlayDecodeToken) return;
        sketchPanel.setUnderlayState({
          loaded: sketchUnderlayImage !== null,
          message: `Could not decode reference image ${msg.name}.`,
          error: true,
        });
        setStatus(`Could not decode reference image ${msg.name}.`, true);
      };
      img.src = `data:${msg.mime};base64,${msg.dataBase64}`;
      break;
    }
    case "sketchUnderlayError":
      if (msg.requestId !== sketchUnderlayRequestId) break;
      sketchUnderlayRequestId = null;
      sketchPanel.setUnderlayState({ loaded: sketchUnderlayImage !== null, message: msg.message, error: true });
      setStatus(msg.message, true);
      break;
    case "sheetResult": {
      if (msg.requestId !== sheetRequestId) break; // stale — a newer check/load superseded it
      sheetRequestId = null;
      sheetPanel.setBusy(false);
      if (!msg.supported) {
        sheetPanel.renderMessage(msg.reason ?? "Sheet-metal unfolding refused.", true);
      } else if (msg.facts && msg.outline) {
        sheetPanel.render(msg.facts, msg.kFactor, msg.outline, msg.bendLines ?? []);
      }
      break;
    }
    case "sheetError":
      if (msg.requestId !== sheetRequestId) break;
      sheetRequestId = null;
      sheetPanel.setBusy(false);
      sheetPanel.renderMessage(msg.message, true);
      break;
    case "symmetryResult": {
      if (msg.requestId !== symmetryRequestId) break; // stale — a newer check/load superseded it
      symmetryRequestId = null;
      symmetryPanel.setBusy(false);
      if (!msg.supported) {
        symmetryPanel.renderMessage(msg.reason ?? "Symmetry detection refused.", true);
      } else if (msg.planes && msg.volumeMm3 !== undefined) {
        symmetryPanel.render(msg.planes, msg.volumeMm3);
      }
      break;
    }
    case "symmetryError":
      if (msg.requestId !== symmetryRequestId) break;
      symmetryRequestId = null;
      symmetryPanel.setBusy(false);
      symmetryPanel.renderMessage(msg.message, true);
      break;
    case "printabilityError":
      if (msg.requestId !== printabilityRequestId) break;
      printabilityRequestId = null;
      printabilityPanel.setBusy(false);
      printabilityPanel.renderMessage(msg.message, true);
      break;

    case "passagesResult":
      if (msg.requestId !== passagesRequestId) break; // stale — a newer analysis/load superseded it
      passagesRequestId = null;
      passagesPanel.setBusy(false);
      passagesPanel.render(msg.report, msg.sizeMax);
      break;
    case "passagesError":
      if (msg.requestId !== passagesRequestId) break;
      passagesRequestId = null;
      passagesPanel.setBusy(false);
      passagesPanel.renderMessage(msg.message, true);
      break;
    case "smallFeaturesResult":
      if (msg.requestId !== smallFeaturesRequestId) break; // stale — a newer find/load superseded it
      smallFeaturesRequestId = null;
      smallFeaturesPanel.setBusy(false);
      smallFeaturesPanel.render(msg.report);
      break;
    case "hexReadinessResult": {
      if (msg.requestId !== hexCheck?.requestId) break;
      const { index } = hexCheck;
      hexCheck = null;
      const volumes = partsModel.list()[index]?.volumes ?? [];
      const solids = msg.report.solids.filter((s) => volumes.length === 0 || volumes.includes(s.id));
      meshingPanel.renderHexCheck(index, solids);
      const faults = [...new Set(solids.flatMap((s) => s.faultFaces))];
      if (faults.length > 0) {
        selection.clear();
        for (const entityId of faults) selection.add({ entityType: "surface", entityId });
        renderHighlight();
      }
      break;
    }
    case "hexReadinessError":
      if (msg.requestId !== hexCheck?.requestId) break;
      meshingPanel.renderHexCheckMessage(hexCheck.index, msg.message, "error");
      hexCheck = null;
      break;
    case "featureSizesResult":
      if (msg.requestId !== featureSizesRequestId) break;
      featureSizesRequestId = null;
      featureSizesPanel.setBusy(false);
      featureSizesPanel.render(msg.entity, msg.histogram);
      break;
    case "featureSizesError":
      if (msg.requestId !== featureSizesRequestId) break;
      featureSizesRequestId = null;
      featureSizesPanel.setBusy(false);
      featureSizesPanel.renderMessage(msg.message, true);
      break;
    case "smallFeaturesError":
      if (msg.requestId !== smallFeaturesRequestId) break;
      smallFeaturesRequestId = null;
      smallFeaturesPanel.setBusy(false);
      smallFeaturesPanel.renderMessage(msg.message, true);
      break;
    case "brepHealthResult":
      if (msg.requestId !== brepHealthRequestId) break; // stale — a newer check/load superseded it
      brepHealthRequestId = null;
      brepHealthPanel.setBusy(false);
      brepHealthPanel.render(msg.report);
      break;

    case "surfaceToolResult":
      if (msg.requestId !== surfaceToolRequestId) break; // stale — a newer run or a new document superseded it
      surfaceToolRequestId = null;
      surfaceToolsPanel.setBusy(false);
      surfaceToolsPanel.renderResult(msg.rows, msg.written, msg.warnings);
      setStatus(`${msg.tool === "projectToCad" ? "Projected mesh" : "Prism layers"} written to ${msg.written}`);
      break;

    case "surfaceToolError":
      if (msg.requestId !== surfaceToolRequestId) break;
      surfaceToolRequestId = null;
      surfaceToolsPanel.setBusy(false);
      if (msg.cancelled) surfaceToolsPanel.renderMessage("");
      else surfaceToolsPanel.renderMessage(msg.message, true);
      break;

    case "brepHealthError":
      if (msg.requestId !== brepHealthRequestId) break;
      brepHealthRequestId = null;
      brepHealthPanel.setBusy(false);
      brepHealthPanel.renderMessage(msg.message, true);
      break;

    case "primitiveRecognizeError":
      if (msg.requestId !== primitiveRecognizeRequestId) break;
      primitiveRecognizeRequestId = null;
      primitivePanel.setBusy(false);
      primitivePanel.renderMessage(msg.message, true);
      break;

    case "opPreviewResult":
      handleOpPreviewResult(msg);
      break;

    case "opPreviewError": {
      const gen = pendingOpPreviewGeneration.get(msg.requestId);
      pendingOpPreviewGeneration.delete(msg.requestId);
      if (gen === undefined || !opPreviewScheduler.isCurrent(gen)) break; // stale
      viewer.setOpPreview(null);
      setStatus(`Preview unavailable: ${msg.message}`, true);
      break;
    }

    case "meshDeviationResult": {
      if (msg.requestId !== meshDeviationRequestId) break; // stale
      meshDeviationRequestId = null;
      meshingPanel.setDeviationBusy(false);
      // The mesh boundary coloured by each vertex's distance to the reference
      // (viridis, 0 → max) — the same colour-field overlay slot the meshio
      // field picker uses, so it hides the model faces the same way.
      viewer.setColorFieldOverlay(buildColorFieldOverlay(decodeF32Local(msg.positions), msg.distances, 0, msg.max));
      deviationOverlayShown = true;
      printabilityOverlayShown = false;
      draftOverlayShown = false;
      curvatureOverlayShown = false;
      const r = msg.report;
      const f = (n: number) => String(Number(n.toPrecision(3)));
      const worst = r.regionFailures[0];
      meshingPanel.renderDeviationMessage(
        `Deviation: max ${f(r.forward.max)} mm (p95 ${f(r.forward.p95)}) · ${Math.round(r.forward.coverage * 100)}% within ${f(r.tolerance)} mm` +
          (worst ? ` · worst ${worst.region}` : "") +
          (r.extraneousFraction > 0 ? ` · ${Math.round(r.extraneousFraction * 100)}% extraneous` : "") +
          " — sampled estimate; colour 0 → " + f(msg.max) + " mm",
        r.forward.coverage < 1 || r.extraneousFraction > 0
      );
      break;
    }
    case "meshDeviationError":
      if (msg.requestId !== meshDeviationRequestId) break;
      meshDeviationRequestId = null;
      meshingPanel.setDeviationBusy(false);
      meshingPanel.renderDeviationMessage(`Deviation failed: ${msg.message}`, true);
      break;

    case "colorFieldResult": {
      if (msg.requestId !== colorFieldRequestId) break; // stale — a newer selection/Clear/edit superseded it
      deviationOverlayShown = false; // the field picker now owns the overlay slot
      printabilityOverlayShown = false;
      draftOverlayShown = false;
      curvatureOverlayShown = false;
      const positions = pristineMeshPositions();
      if (!positions) break; // model was replaced/cleared while the request was in flight
      viewer.setColorFieldOverlay(buildColorFieldOverlay(positions, msg.values, msg.min, msg.max));
      const legend = document.getElementById("vc-colorfield-legend");
      const gradient = document.getElementById("vc-colorfield-gradient");
      const minEl = document.getElementById("vc-colorfield-min");
      const maxEl = document.getElementById("vc-colorfield-max");
      if (gradient) gradient.style.background = `linear-gradient(to right, ${viridisCssGradientStops()})`;
      // Plain formatting, no length-unit suffix/conversion — a scalar field
      // (temperature, stress, …) has no length dimension, unlike Measurement's
      // own `formatMeasureLength`.
      if (minEl) minEl.textContent = formatMeasure(msg.min);
      if (maxEl) maxEl.textContent = formatMeasure(msg.max);
      if (legend) legend.hidden = false;
      break;
    }

    case "colorFieldError": {
      if (msg.requestId !== colorFieldRequestId) break;
      // Clear the overlay and legend, not just the <select>. Previously this
      // only reset the dropdown, so after a failed pick the viewport kept
      // showing the PREVIOUS field's colours and its legend range while the
      // dropdown read "None" — the colours on screen no longer corresponded to
      // anything selected, which is worse than showing nothing.
      resetColorFieldSelection();
      setStatus(msg.message, true);
      break;
    }

    case "linkedCamera":
      if (hasAppliedInitialView) applyLinkedCamera(msg.camera);
      break;

    case "camerasLinked":
      document.getElementById("link-cameras")?.setAttribute("aria-checked", String(msg.enabled));
      break;

    case "requestCommandCatalogue":
      post({ type: "commandCatalogue", requestId: msg.requestId, commands: commandPalette.getCatalogue() });
      break;

    case "runCommand": {
      const res = commandPalette.runCommandById(msg.id);
      post({ type: "runCommandResult", requestId: msg.requestId, id: msg.id, ...res });
      break;
    }

    case "setColorField":
      post({ type: "colorFieldSelection", requestId: msg.requestId, ...selectColorField(msg.field, msg.kind) });
      break;

    case "setCamera":
      applyingSetCamera = true;
      try {
        viewer.setEmbedderCamera(msg.camera);
        appearanceControls?.reflectOrtho();
      } finally {
        applyingSetCamera = false;
      }
      break;

    case "meshingResult":
      if (msg.requestId !== activeMeshingRequestId) break;
      viewer.setMeshOverlay(buildFEMesh(msg.positions, msg.indices, msg.edges, msg.elementGroups));
      // Crinkle-cut data (roadmap "Looking inside a volume mesh"): tied to
      // THIS overlay object; a fresh result without tets clears it.
      tetData = msg.tetIndices
        ? {
            positions: decodeF32Local(msg.positions),
            indices: decodeU32Local(msg.tetIndices),
            qualities: msg.tetQualities ? decodeF32Local(msg.tetQualities) : undefined,
            overlay: viewer.getMeshOverlay() as object,
          }
        : null;
      meshingPanel.setCrinkleAvailable(tetData !== null);
      refreshCrinkle();
      renderDockMeshStats({ nodes: msg.nodeCount, elements: msg.elementCount, minQuality: msg.quality?.min });
      // A successful generate always results in a visible overlay, so bring the
      // toggle's state in sync here (rather than optimistically in `onGenerate`,
      // before the async round-trip even completes) — that way a failed generate
      // never leaves the toggle falsely claiming "on" for content that was never
      // displayed (see `meshingError` below, which deliberately leaves state alone).
      meshingEnabled = true;
      meshingToggle?.classList.add("active");
      // Worst-elements highlight: a fresh `setWorstElementsOverlay` every
      // generate (disposes any stale one from the previous result), and —
      // unlike the base FE-mesh toggle, which just needs to reflect reality —
      // auto-SHOWN when present, same "surface a warning by default" framing
      // as the large-mesh warning banner above: finding bad elements is
      // presented as an alert, not a hidden feature the user has to discover.
      viewer.setWorstElementsOverlay(
        msg.worstElements ? buildWorstElementsHighlight(msg.positions, msg.worstElements.indices) : null
      );
      worstElementsShown = msg.worstElements != null;
      worstToggle?.classList.toggle("active", worstElementsShown);
      if (worstToggle) {
        worstToggle.hidden = !msg.worstElements;
        if (msg.worstElements) {
          worstToggle.title = `Highlight worst-quality elements — ${msg.worstElements.belowThresholdCount} below quality ${msg.worstElements.threshold.toFixed(2)}`;
        }
      }
      viewer.setWorstElementsOverlayVisible(worstElementsShown);
      // Hanging-node constraints (octree `hanging` transition): the links share
      // `positions`; a plain generate clears any from the previous result.
      setConstraintLinks(
        msg.constraintLinks ? buildConstraintLinks(msg.positions, msg.constraintLinks) : null,
        "generated",
        `Show hanging-node constraint links (slave to master)${msg.octree?.constraints ? ` — ${msg.octree.constraints.hangingNodes} hanging nodes` : ""}`
      );
      meshingPanel.render(meshingModel.get(), {
        nodeCount: msg.nodeCount,
        elementCount: msg.elementCount,
        elapsedMs: msg.elapsedMs,
        quality: msg.quality,
        worstElements: msg.worstElements,
        boundaryLayers: msg.boundaryLayers,
        octree: msg.octree,
        octreeMesh: msg.octreeMesh,
        meshcad: msg.meshcad,
        meshiopp: msg.meshiopp,
      });
      break;

    case "meshingError":
      if (msg.requestId !== activeMeshingRequestId) break;
      // Nothing new was displayed on failure — leave `meshingEnabled`/the toggle's
      // state exactly as it was (whatever overlay, if any, was already shown stays).
      meshingPanel.render(meshingModel.get(), { error: msg.message });
      break;

    case "meshingJobSettled":
      if (msg.requestId !== activeMeshingRequestId) break;
      activeMeshingRequestId = null;
      meshingPanel.setBusy(false);
      break;
  }
});

/**
 * Shared load path for both `"loadUrl"` (a `vscode-webview://` fetch of a
 * native STL/OBJ/PLY/glTF file) and `"loadMeshBytes"` (a `blob:` URL wrapping
 * host-converted bytes for a meshio++-imported document, always `"stl"`
 * format regardless of the original file's format — see the `case
 * "loadMeshBytes"` handler). `loaderFormat` picks the Three.js loader;
 * `treeLabel` is what the Components tree root shows (the *original* source
 * format for a meshio-imported document, not always `"STL"`). `regionInfo`
 * is only ever passed by the `"loadMeshBytes"` path (see `importedRegionInfo`'s
 * doc comment); explicitly `null` for `"loadUrl"` so a meshio import followed
 * by opening a plain native file in the same session can't leak stale region
 * data into unrelated geometry.
 */
/** Total triangle count of every mesh under `object` (decides whether the WASM core is worth fetching). */
function meshTriangleCount(object: THREE.Object3D): number {
  let n = 0;
  object.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g?.getAttribute) return;
    const idx = g.getIndex();
    const pos = g.getAttribute("position");
    n += Math.floor((idx ? idx.count : pos ? pos.count : 0) / 3);
  });
  return n;
}

async function loadMeshObjectFromUrl(
  url: string,
  loaderFormat: CadFormat,
  treeLabel: string,
  regionInfo: { triangleRegion: Int32Array } | null = null
): Promise<void> {
  try {
    setStatus("Loading model…");
    setDisplayUnit("mm"); // mesh sources carry no unit metadata
    lastRawMassProperties = null; // stale — refers to the just-replaced model
    clearMarkupOverlay?.();
    importedRegionInfo = regionInfo;
    // Reset here (not just on an edit) so a native mesh open — which never
    // sends `meshioMetadata` — doesn't leave a stale field list/selection
    // from a hypothetically earlier load; `case "loadMeshBytes"` immediately
    // repopulates this via `applyAvailableColorFields` when applicable.
    resetColorFieldSelection();
    applyAvailableColorFields(undefined);
    let loadNote = ""; // e.g. an OBJ whose .mtl was not found — shown after the load clears the status line
    const object = await loadMeshFromUrl(url, loaderFormat, (note) => { loadNote = note; });
    // A 3MF/Collada/AMF/USD file declares its unit; the loader has already scaled the geometry to
    // mm, so this only seeds the (presentation-only) Units dropdown.
    const declaredUnit = object.userData.declaredUnit as DisplayUnit | undefined;
    if (declaredUnit) setDisplayUnit(declaredUnit);
    tagMeshEntities(object);
    // Build the Components tree from the original hierarchy (before the mesh
    // is split into facets, so the tree lists whole objects, not facets).
    const root = extractObjectTree(object, treeLabel);
    // Cache the pristine object; the displayed model is rebuilt from it with
    // the current edits applied (no-op when there are none).
    pristineMesh = object;
    // A large mesh fetches the Rust/WASM core first (lazy: a small or pure-mesh
    // file never loads it; any failure just leaves the TypeScript path).
    if (meshTriangleCount(object) >= CAD_CORE_MIN_WORK) await prepareCadCoreWeb();
    rebuildMeshModel({ autoFit: false });
    // Meshes have facet "surfaces" and whole-object "volumes", but no edges.
    setSelectableModes(["volume", "surface"]);
    editsPanel.setBRepOnly(false); // fillet/chamfer need exact topology (B-rep)
    sourceKind = "mesh";
    lastMeasurement = null; // stale entity ids — refer to the just-replaced model; also hides #measure-exact-btn (mesh sources can't use it)
    refreshExactButton();
    refreshPinButton();
    refreshBomButton(); // mesh source: Copy BOM stays disabled with reason
    meshingPanel.setSourceKind("mesh");
    meshingPanel.setModelExtents(viewer.getModelExtents());
    meshingPanel.setBudgetFacts(budgetFactsOfModel());
    syncMeshSizeSeed();
    showSidebar();
    setStatus(loadNote);
    if (hasMultipleNodes(root)) showTree(root);
  } catch (err) {
    setStatus(`Failed to load model: ${(err as Error).message}`, true);
  }
}

/** Build a TreeNode from an Object3D hierarchy (for Three.js-loaded formats). */
function extractObjectTree(obj: THREE.Object3D, rootLabel: string): TreeNode {
  function toNode(o: THREE.Object3D): TreeNode {
    const label = o.name || (o instanceof THREE.Mesh ? "Mesh" : "Group");
    const children = o.children
      .filter((c) => c instanceof THREE.Mesh || c instanceof THREE.Group)
      .map(toNode);
    return { id: o.userData.groupId as string, label, children: children.length > 0 ? children : undefined };
  }
  return { id: "root", label: rootLabel, children: obj.children.map(toNode) };
}

function hasMultipleNodes(root: TreeNode): boolean {
  return (root.children?.length ?? 0) > 0;
}

post({ type: "ready" });
