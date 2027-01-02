import { SIZE_MAX_SENTINEL, DEFAULT_PRISM_LAYERS, PRISM_LAYERS_LIMIT, validateMeshPrismLayers, prismTotalHeight, DEFAULT_MESH_OPTIONS, boundaryLayerPlan, validateMeshBoundaryLayer, validateMeshGrading, validateMeshStructured, validateMeshSwept, octreeSummary, octreeMeshSummary, meshcadSummary, meshioppSummary, validateMpcVariables, OCTREE_MAX_LEVEL_LIMIT, OCTREE_MESH_LEVELS_LIMIT, MAX_MDPA_RANKS, regionOutsideBounds, type MdpaPartitionMethod, MESHCAD_SMOOTH_LIMIT, type OctreeStats, type OctreeMeshStats, type MeshCadStats, type MeshioppStats, type MeshOptions, type MeshGrading, type MeshStructured, type MeshBoundaryLayer, type MeshSwept } from "../meshOptions";
import type { QualitySummary } from "../meshQuality";
import type { BoundaryLayerAchieved } from "../boundaryLayerMeasurement";
import { describeGateCheck, type QualityGateResult } from "../meshQualityGate";
import type { SolidReadiness } from "../hexReadiness";
import { TOOLBAR_ICONS } from "../toolbarIcons";
import { MESH_EXPORT_FORMATS, type MeshExportFormatId } from "../meshExportFormats";
import { DISPLAY_UNITS, UNIT_LABELS, type DisplayUnit } from "../lengthUnits";
import type { Part, MeshPresetSummary } from "../protocol";
import { PHYSICS_SIZE_LEVELS, acousticSizeForFrequency, physicsSizeForMaxExtent, type PhysicsSizeLevel } from "../physicsSizeLadder";
import { formatRefinementRegions, parseRefinementRegionText } from "../refinementRegionText";
import { formatDisplayNumber, formatFixedNumber } from "../localeFormat";
import { formatRegionLabel } from "./refinementRegionGizmos";
import { estimateMeshBudget, budgetWarning, formatBytes, formatCount, formatCountRange, REGION_WARN_ELEMENTS, REGION_WARN_SHARE, type RegionBudgetEstimate } from "../meshBudget";
import { MESHIO_OP_IDS, MESHIO_OP_LABELS, type MeshioOpId, type MeshioOpSpec } from "../meshioOps";
import { validateMmgOptions, type MmgOptions } from "../mmgOptions";
import { parseSweepSizes, sweepTsv, type MeshSweepRun } from "../meshSweep";
import {
  LARGE_ELEMENT_COUNT,
  PRESET_DIVISORS,
  defaultTargetSize,
  formatSize,
  sizeToSlider,
  sliderToSize,
} from "./meshSizeHeuristics";

/** The displayed model's bounding-box dimensions, from `Viewer.getModelExtents()`. */
/** The meshio++ 18.1 operations whose parameters come from `buildExtraSpec`. */
const MESHIO_18_1_OPS: ReadonlySet<MeshioOpId> = new Set<MeshioOpId>([
  "untangle", "prepareMetric", "morph", "convexHull", "delaunay2d", "convertCoordinates",
  "estimateNormals", "reconstructSurface", "geodesicDistance", "parameterize", "laplacianEigenmodes",
  // meshio++ 20 scan / surface editing
  "flipNormals", "removeIslands", "offsetSurface", "thicken", "hollow", "clip", "autoAlign", "silhouette",
  "thickness", "colorize", "exaggerate",
  // meshio++ 21 scan cleanup + repair + field/deformation/skeleton ops
  "filterPoints", "subsamplePoints", "denoiseSurface", "repair",
  "smoothField", "extractSkeleton", "deformFfd", "deformRbf",
  // meshio++ 23
  "adaptSurface", "delaunay3d",
]);

/** Which `meshOpsExtra` rows each operation shows. */
const OPS_EXTRA_FIELDS: Partial<Record<MeshioOpId, string[]>> = {
  prepareMetric: ["arrays", "targetVertices", "hmin", "hmax"],
  morph: ["arrays"],
  convexHull: ["dimension"],
  convertCoordinates: ["system", "axis", "arrays"],
  estimateNormals: ["neighbours", "orientation"],
  reconstructSurface: ["k", "cellSize", "maxDistance"],
  geodesicDistance: ["sources"],
  laplacianEigenmodes: ["numModes"],
  flipNormals: ["region"],
  removeIslands: ["minCells", "minDiagonal", "dryRun"],
  offsetSurface: ["distance", "smoothIterations"],
  thicken: ["distance", "side", "smoothIterations"],
  hollow: ["distance", "smoothIterations"],
  clip: ["origin", "normal", "keepBelow"],
  autoAlign: ["region"],
  silhouette: ["normal", "clearance", "extrude"],
  thickness: ["probe", "coneAngle", "rayMax"],
  colorize: ["field", "cmap"],
  exaggerate: ["field", "scale"],
  filterPoints: ["statisticalK", "stdRatio", "radius", "minNeighbors", "voxelSize", "minDistance", "voxelMode"],
  subsamplePoints: ["count", "subsampleMethod", "seed", "recordIds"],
  denoiseSurface: ["denoiseMethod", "normalIterations", "vertexIterations", "fixBoundary", "guardFoldover", "region"],
  repair: ["fixOrientation", "orientOutward", "fillHoles", "splitNonManifold", "maxHoleEdges", "weldTolerance", "fillStyle", "recordProvenance"],
  smoothField: ["arrays", "smoothOutput", "smoothLength", "smoothTolerance", "smoothIterations"],
  extractSkeleton: ["skeletonIterations", "contractionWeight", "attractionWeight", "volumeTolerance", "mergeTolerance", "recenter"],
  deformFfd: ["gridDims", "degrees", "displacements", "region"],
  deformRbf: ["controlPoints", "displacements", "kernel", "polynomial", "rbfRadius", "regularization", "region"],
};

export interface ModelExtents {
  min?: [number, number, number];
  max?: [number, number, number];
  size: [number, number, number];
  diagonal: number;
}

/** Success readout: the generated mesh's element counts (+ wall-clock time). */
export interface MeshingStats {
  nodeCount: number;
  elementCount: number;
  elapsedMs?: number;
  /** Per-element quality summary (min/mean/histogram) — omitted if it
   * couldn't be computed for this generate (e.g. a 1D mesh). */
  quality?: QualitySummary;
  /** The worst-quality-elements highlight overlay's stats — omitted for a
   * non-3D generate, or when nothing scored below the quality threshold. */
  worstElements?: { threshold: number; shownCount: number; belowThresholdCount: number };
  /** Achieved boundary-layer rows per wall Part for a 2-D B-rep generate. */
  boundaryLayers?: BoundaryLayerAchieved[];
  /** Octree facts — shown only when the octree engine ran. */
  octree?: OctreeStats;
  /** Octree-mesh facts — shown only when the octreemesh engine ran. */
  octreeMesh?: OctreeMeshStats;
  /** Mesh-CAD surface facts — shown only when the meshcad engine ran. */
  meshcad?: MeshCadStats;
  /** meshio++ volume-chain facts — shown only when the meshiopp engine ran. */
  meshiopp?: MeshioppStats;
}

/** Failure readout: a human-readable error message from the host. */
export interface MeshingError {
  error: string;
}

export interface MeshingPanelCallbacks {
  /** Remove the marking of where the layers do not fit. */
  onClearLayersFit: () => void;
  /** Measure whether prism layers of this total height fit inside the part. */
  onCheckLayersFit: (totalHeight: number) => void;
  /** A form control changed; the wiring merges the patch into the model and re-generates/persists. */
  onOptionsChange: (patch: Partial<MeshOptions>) => void;
  /** A part's target mesh size changed in the "Part sizes" section (`undefined` = inherit global). */
  onPartMeshSize: (index: number, size: number | undefined) => void;
  /** A part's distance-graded sizing band changed in the "Part sizes" section
   * (`undefined` = clear it). Only called with a well-formed band or
   * `undefined` — an invalid band is caught and shown inline, never
   * forwarded. */
  onPartMeshGrading: (index: number, grading: MeshGrading | undefined) => void;
  /** A part's structured-meshing divisions changed in the "Part sizes"
   * section (`undefined` = clear it). Only called with a valid
   * `{divisions}` or `undefined` — anything else shows inline, never
   * forwarded (same contract as `onPartMeshGrading`). */
  onPartMeshStructured: (index: number, structured: MeshStructured | undefined) => void;
  onPartMeshSwept: (index: number, swept: MeshSwept | undefined) => void;
  /** Check which of this part's solids take hexahedra (the wiring posts `hexReadinessRequest`). */
  onHexCheck: (index: number) => void;
  /** Crinkle-cut toggle (roadmap "Looking inside a volume mesh"): show the
   * cells the clip plane crosses, coloured by quality. Session-only. */
  onCrinkleToggle?: (checked: boolean) => void;
  /** A Part's anisotropic boundary layer was committed (`undefined` = cleared); forwarded only when valid. */
  onPartMeshBoundaryLayer: (index: number, layer: MeshBoundaryLayer | undefined) => void;
  onGenerate: () => void;
  /** Cancel a running meshing job by its request id. Used by the toolbar Cancel
   * AND by the refinement sweep's own Cancel button (roadmap "Cancel a mesh
   * refinement sweep mid-run", closed) — the same `meshingCancel` round trip, so
   * the host's owner-scoped cancellation is reused rather than duplicated. */
  onCancel?: (requestId: string) => void;
  /** Measure the generated boundary's deviation from the reference at `tolerance` (mm). */
  onDeviation?: (tolerance: number) => void;
  /** Gate the last generated mesh against the typed threshold text (the wiring posts `qualityGateRequest`). */
  onQualityGate?: (require: string) => void;
  /** Export in the format/unit currently picked in the two `<select>`s. `unit`
   * is a real geometric scale applied before Gmsh ever sees the geometry
   * (mirroring the model Export command's own unit conversion) — "mm" is
   * native/no-op. */
  onExport: (format: MeshExportFormatId, unit: DisplayUnit, manifest: boolean) => void;
  onClear: () => void;
  /** Apply a saved meshing preset by name (host resolves the merged library,
   * converts units, and writes `.mesh.json` — settings only, no generate). */
  onPresetApply: (name: string) => void;
  /** Save the current options as a preset; the host prompts for a name. */
  onPresetSaveCurrent: () => void;
  onPresetDelete: (name: string) => void;
  /** Run one meshio++ mesh operation over the current meshio++-imported
   * source (a new file via the host's save flow — the source is never
   * modified). The wiring posts `meshioOpsRequest` and renders the per-step
   * report from `meshioOpsResult`. */
  onMeshOps: (ops: MeshioOpSpec[]) => void;
  onRemesh: (source: "file" | "generated", options: MmgOptions) => void;
  /** Run a refinement sweep over `sizes` (mm) with the current options; the
   * wiring posts `meshSweepRequest` (roadmap Tier 1 "Parity gaps" — the
   * interactive half of `compare_mesh_refinement`). */
  onSweep: (sizes: number[], writeOutputs: boolean) => void;
  /** Copy the last sweep's rows as the same TSV the MCP tool returns. */
  onSweepCopy: (tsv: string) => void;
  /** Fit a refinement region (box or cylinder) around a Part's bounding box plus margin. */
  onFitRegionAroundPart?: (partIndex: number, kind: "box" | "cylinder", marginMm?: number) => void;
  /** Append a wake refinement region behind a Part (box for axis-aligned flow, cylinder for skew flow). */
  onWakeRegionBehindPart?: (
    partIndex: number,
    flow: [number, number, number],
    bodyLengths: number,
    marginMm?: number,
    thickness?: number
  ) => void;
  /** Extract the flow volume (external enclosure or internal cavity) as a new STEP file with role-set Parts. */
  onExtractFlowVolume?: (
    mode: "box" | "cshape" | "internal",
    upstream: number,
    downstream: number,
    lateral: number
  ) => void;
  /** Attach/detach the viewport transform gizmo on a refinement region (`null` = detach). */
  onEditRegionGizmo?: (index: number | null, mode: "translate" | "scale" | null) => void;
  /** FE Mesh panel's "Choose size map…" button: the host opens a size-map mesh
   * file, reads its scalar point_data through meshio++ and answers
   * `sizeMapFileResult`; the panel shows the resolved provenance/status. */
  onPickSizeMap?: () => void;
  /** FE Mesh panel's "Manifest…" button: the host opens a
   * handoff JSON written by VSCode-MDPA-Preview and answers
   * `recommendedSizeResult`; the panel shows the recommendation and an Apply. */
  onPickRecommendedSize?: () => void;
}

/** Curated, well-known GMSH 2D algorithm ids (`Mesh.Algorithm`) — not exhaustive. */
const ALGORITHM_2D: Array<[number, string]> = [
  [1, "MeshAdapt"],
  [5, "Delaunay"],
  [6, "Frontal-Delaunay"],
];

/** Curated, well-known GMSH 3D algorithm ids (`Mesh.Algorithm3D`) — not exhaustive. */
const ALGORITHM_3D: Array<[number, string]> = [
  [1, "Delaunay"],
  [4, "Frontal"],
  [10, "HXT"],
];

/**
 * Renders the meshing controls: a primary coarser→finer element-size slider
 * (log-scale over the model's bounding-box diagonal, with Coarse/Medium/Fine
 * presets and a live size + estimated-element-count readout), a "Part sizes"
 * section mirroring the Parts panel's per-part size inputs, and a collapsed
 * "Advanced settings" section holding the raw GMSH options (dimension, size
 * min/max, algorithm choice, element order, optimize, STL angle) — plus
 * Generate/Export-format-`<select>`+Export-unit-`<select>`+Export/Clear
 * controls, a large-mesh warning, and a stats/error readout. The export
 * format picker is a single `<select>` populated from `MESH_EXPORT_FORMATS`
 * (`meshExportFormats.ts`) rather than one button per format — that list only
 * grows over time, and a dedicated button per Gmsh output format doesn't
 * scale in a sidebar panel. The export unit picker (`DISPLAY_UNITS`,
 * `lengthUnits.ts`) is a real geometric scale applied before Gmsh sees the
 * geometry — mirrors the model Export command's own unit picker, defaults to
 * "mm" (native, no conversion), and is entirely separate from the view-
 * controls Units dropdown (display-only, never touches geometry). DOM-only —
 * no business logic (all size math is `meshSizeHeuristics.ts`),
 * no `prompt()`/`alert()` (VS Code webviews block them; see `partsPanel.ts`
 * for the established inline-`<input>` convention this codebase uses instead).
 */
/** "Adapt to field" select value meaning no adaptation (a blank value reads as an unresolved select). */
const ADAPT_NONE = "__no_adapt__";

export class MeshingPanel {
  /** Shows the answer to "Check the layers fit". */
  showLayersFit(text: string, marked = false): void {
    this.layersFitText.textContent = text;
    this.layersFitClear.hidden = !marked;
  }

  private readonly body: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly qualityEl: HTMLElement;
  private gateEl!: HTMLElement;
  private gateInput!: HTMLInputElement;
  private gateBtn!: HTMLButtonElement;
  private gateResultEl!: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly generateBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly exportFormatSelect: HTMLSelectElement;
  private readonly exportUnitSelect: HTMLSelectElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly clearBtn: HTMLButtonElement;

  private readonly warningEl: HTMLElement;
  private readonly sizeSlider: HTMLInputElement;
  private readonly sliderReadout: HTMLElement;
  /** Coarse / Medium / Fine, kept so the one nearest the current size can read as selected. */
  private readonly presetButtons: Array<{ key: keyof typeof PRESET_DIVISORS; el: HTMLButtonElement }> = [];
  private readonly partsSection: HTMLElement;
  private readonly partsBody: HTMLElement;

  private readonly engineSelect: HTMLSelectElement;
  private readonly dimensionSelect: HTMLSelectElement;
  private readonly sizeMinInput: HTMLInputElement;
  private readonly sizeMaxInput: HTMLInputElement;
  private readonly algorithm2DSelect: HTMLSelectElement;
  private readonly algorithm3DSelect: HTMLSelectElement;
  private readonly elementOrderSelect: HTMLSelectElement;
  private readonly elementShapeSelect: HTMLSelectElement;
  private readonly optimizeSelect: HTMLSelectElement;
  private readonly conformalCheckbox: HTMLInputElement;
  private crinkleCheckbox!: HTMLInputElement;
  private sourceKind: "brep" | "mesh" = "brep";
  private readonly stlAngleInput: HTMLInputElement;
  private readonly budgetInput: HTMLInputElement;
  private readonly growthRateInput: HTMLInputElement;
  private readonly curvatureElementsInput: HTMLInputElement;
  private readonly narrowRegionCellsInput: HTMLInputElement;
  private readonly physicsSizeSelect: HTMLSelectElement;
  private readonly recommendedNote: HTMLElement;
  private readonly recommendedApply: HTMLButtonElement;
  private recommendedValue: number | null = null;
  private readonly acousticSpeedInput: HTMLInputElement;
  private readonly acousticFreqInput: HTMLInputElement;
  private readonly acousticNote: HTMLElement;
  private readonly mdpaRanksInput: HTMLInputElement;
  private readonly mdpaMethodSelect: HTMLSelectElement;
  private readonly regionsInput: HTMLTextAreaElement;
  private readonly regionsNote: HTMLElement;
  private readonly regionsBreakdown: HTMLElement;
  private readonly regionFitRow: HTMLElement;
  private readonly regionFitPartSelect: HTMLSelectElement;
  private readonly regionFitKindSelect: HTMLSelectElement;
  private readonly regionFitMarginInput: HTMLInputElement;
  private readonly regionFitBtn: HTMLButtonElement;
  private readonly wakeRow: HTMLElement;
  private readonly wakePartSelect: HTMLSelectElement;
  private readonly wakeFlowSelect: HTMLSelectElement;
  private readonly wakeFlowXInput: HTMLInputElement;
  private readonly wakeFlowYInput: HTMLInputElement;
  private readonly wakeFlowZInput: HTMLInputElement;
  private readonly wakeLengthsInput: HTMLInputElement;
  private readonly wakeMarginInput: HTMLInputElement;
  private readonly wakeThicknessInput: HTMLInputElement;
  private readonly wakeBtn: HTMLButtonElement;
  private readonly flowVolumeRow: HTMLElement;
  private readonly flowVolumeModeSelect: HTMLSelectElement;
  private readonly flowUpstreamInput: HTMLInputElement;
  private readonly flowDownstreamInput: HTMLInputElement;
  private readonly flowLateralInput: HTMLInputElement;
  private readonly flowVolumeBtn: HTMLButtonElement;
  private deviationBtn: HTMLButtonElement | null = null;
  private deviationTolInput: HTMLInputElement | null = null;
  /** Displayed model's volume (null = not a closed volume) / area, for the budget estimate. */
  private budgetFacts: { volume: number | null; area: number } | null = null;
  /** Whether any Part carries local sizing (the estimate is then a lower bound). */
  private partsHaveLocalSizing = false;
  private readonly ftetwildEpsRelInput: HTMLInputElement;
  private readonly ftetwildManifoldSurfaceCheckbox: HTMLInputElement;
  private readonly ftetwildCoarsenCheckbox: HTMLInputElement;
  private readonly ftetwildDisableFilteringCheckbox: HTMLInputElement;
  private readonly octreeMaxLevelInput: HTMLInputElement;
  private readonly octreeSnapCheckbox: HTMLInputElement;
  private readonly octreeTransitionSelect: HTMLSelectElement;
  private readonly mpcVariablesInput: HTMLInputElement;
  private readonly octreeMeshOutputSelect: HTMLSelectElement;
  private readonly octreeMeshHexGradingSelect: HTMLSelectElement;
  private readonly octreeMeshMaxSizeInput: HTMLInputElement;
  private readonly octreeMeshLevelsInput: HTMLInputElement;
  private readonly meshcadMinAngleInput: HTMLInputElement;
  private readonly meshcadSmoothInput: HTMLInputElement;
  private readonly meshcadCurvatureInput: HTMLInputElement;
  private readonly meshcadGapsInput: HTMLInputElement;
  private readonly meshcadGradingInput: HTMLInputElement;
  private readonly prismEnabledCheckbox: HTMLInputElement;
  private readonly prismHeightInput: HTMLInputElement;
  private readonly prismLayersInput: HTMLInputElement;
  private readonly layersFitButton: HTMLButtonElement;
  private readonly layersFitText: HTMLDivElement;
  private readonly layersFitClear: HTMLButtonElement;
  private layersFitShownFor = "";
  private readonly clearLayersFit: () => void;
  private readonly prismGrowthInput: HTMLInputElement;
  private readonly sizeMapBtn: HTMLButtonElement;
  private readonly sizeMapClearBtn: HTMLButtonElement;
  private readonly sizeMapStatus: HTMLElement;
  private sizeMapBusy = false;
  private sizeMapError: string | null = null;
  private sizeMapProvenance: {
    path: string;
    field: string;
    samples: number;
    totalPoints: number;
    sha256: string;
    warnings: string[];
  } | null = null;

  /** Mesh-ops section (meshio++ sources only) — one operation per Run. */
  private readonly meshOpsSection: HTMLElement;
  private readonly remeshSource: HTMLSelectElement;
  private readonly remeshRun: HTMLButtonElement;
  private readonly remeshStatus: HTMLElement;
  private readonly remeshAdaptField: HTMLSelectElement;
  private readonly sweepSizes: HTMLInputElement;
  private readonly sweepWrite: HTMLInputElement;
  private readonly sweepRun: HTMLButtonElement;
  private readonly sweepCancel: HTMLButtonElement;
  private readonly sweepCopy: HTMLButtonElement;
  private readonly sweepStatus: HTMLElement;
  private readonly sweepTable: HTMLElement;
  private readonly sweepNote: HTMLElement;
  private lastSweepRuns: MeshSweepRun[] = [];
  /** The in-flight sweep's request id, or null. Set by the wiring the moment it
   * mints one (`setSweepRequestId`) — the panel deliberately does NOT mint ids
   * itself, so the Cancel button can post the SAME id the host registered the
   * meshing job under. Cleared whenever the sweep settles. */
  private sweepRequestId: string | null = null;
  private readonly meshOpsSelect: HTMLSelectElement;
  private readonly meshOpsRatio: HTMLInputElement;
  private readonly meshOpsMethod: HTMLSelectElement;
  private readonly meshOpsIterations: HTMLInputElement;
  private readonly meshOpsLevels: HTMLInputElement;
  private readonly meshOpsTargetGroupSize: HTMLInputElement;
  private readonly meshOpsMode: HTMLSelectElement;
  private readonly meshOpsObjective: HTMLSelectElement;
  private readonly meshOpsHsiz: HTMLInputElement;
  private readonly meshOpsHausd: HTMLInputElement;
  private readonly meshOpsLevelSet: HTMLInputElement;
  private readonly meshOpsIsovalue: HTMLInputElement;
  /** meshio++ 18.1 parameter rows, keyed by the spec field they fill (see `OPS_EXTRA_FIELDS`). */
  private readonly meshOpsExtra: Record<string, HTMLInputElement | HTMLSelectElement> = {};
  private readonly meshOpsRun: HTMLButtonElement;
  private readonly meshOpsStatus: HTMLElement;

  private readonly presetSelect: HTMLSelectElement;
  private readonly presetApplyBtn: HTMLButtonElement;
  private readonly presetSaveBtn: HTMLButtonElement;
  private readonly presetDeleteBtn: HTMLButtonElement;
  private presets: MeshPresetSummary[] = [];

  private regionHandlesRow!: HTMLElement;
  private regionHandleSelect!: HTMLSelectElement;
  private regionMoveBtn!: HTMLButtonElement;
  private regionResizeBtn!: HTMLButtonElement;
  private regionDoneBtn!: HTMLButtonElement;

  /** Model bounding box, pushed by the wiring after each model load. */
  private extents: ModelExtents | null = null;
  /** Options as of the last `render()` — the slider/estimate math needs them between renders. */
  private lastOptions: MeshOptions | null = null;
  /** The plan line of every rendered boundary-layer row, so a later
   * `meshingResult` can add its achieved count without rebuilding the form. */
  private layerRows: Array<{ name: string; plan: HTMLElement; base: string }> = [];

  constructor(
    private readonly panel: HTMLElement,
    private readonly cb: MeshingPanelCallbacks
  ) {
    this.body = panel.querySelector("#meshing-body")!;
    this.statusEl = panel.querySelector("#meshing-status")!;
    this.qualityEl = panel.querySelector("#meshing-quality")!;
    this.buildGateRow();
    this.progressEl = panel.querySelector("#meshing-progress")!;
    this.generateBtn = panel.querySelector("#meshing-generate")!;
    this.cancelBtn = panel.querySelector("#meshing-cancel")!;
    this.exportFormatSelect = panel.querySelector("#meshing-export-format")!;
    this.exportUnitSelect = panel.querySelector("#meshing-export-unit")!;
    this.exportBtn = panel.querySelector("#meshing-export")!;
    this.clearBtn = panel.querySelector("#meshing-clear")!;
    // The static markup puts the action rows at the top of the body. The export row
    // belongs at the END (it acts on the result of everything above it), so it is
    // lifted out here and re-appended after the last section further down.
    const exportRow = panel.querySelector<HTMLElement>("#meshing-export-row");
    if (exportRow) exportRow.remove();

    for (const format of MESH_EXPORT_FORMATS) {
      const opt = document.createElement("option");
      opt.value = format.id;
      opt.textContent = format.label;
      this.exportFormatSelect.appendChild(opt);
    }

    // "mm" first/default — native cascade unit, no conversion, matching the
    // model Export command's own unit picker's default.
    for (const unit of DISPLAY_UNITS) {
      const opt = document.createElement("option");
      opt.value = unit;
      opt.textContent = unit;
      opt.title = UNIT_LABELS[unit];
      this.exportUnitSelect.appendChild(opt);
    }

    this.generateBtn.addEventListener("click", () => cb.onGenerate());
    this.cancelBtn.addEventListener("click", () => {
      const requestId = this.cancelBtn.dataset.requestId;
      if (requestId) cb.onCancel?.(requestId);
    });
    this.deviationBtn = panel.querySelector("#meshing-deviation");
    this.deviationBtn?.addEventListener("click", () => {
      const typed = Number(this.deviationTolInput?.value);
      const auto = this.extents ? this.extents.diagonal / 1000 : NaN;
      const tolerance = this.deviationTolInput && this.deviationTolInput.value.trim() !== "" && typed > 0 ? typed : auto;
      if (!(tolerance > 0)) {
        this.renderDeviationMessage("Set a deviation tolerance (mm) in Advanced settings.", true);
        return;
      }
      cb.onDeviation?.(tolerance);
    });
    this.exportBtn.addEventListener("click", () =>
      cb.onExport(
        this.exportFormatSelect.value as MeshExportFormatId,
        this.exportUnitSelect.value as DisplayUnit,
        panel.querySelector<HTMLInputElement>("#meshing-export-manifest")?.checked === true
      )
    );
    this.clearBtn.addEventListener("click", () => cb.onClear());

    // ── Large-mesh warning (above everything, visible regardless of collapse) ──
    this.warningEl = document.createElement("div");
    this.warningEl.id = "meshing-warning";
    this.warningEl.hidden = true;
    this.body.appendChild(this.warningEl);

    // ── Primary size control: presets + coarser→finer slider + readout ──
    const sizeSection = document.createElement("div");
    sizeSection.className = "meshing-size";

    const presetRow = document.createElement("div");
    presetRow.className = "meshing-preset-row";
    for (const key of ["coarse", "medium", "fine"] as const) {
      const btn = document.createElement("button");
      btn.className = "meshing-preset";
      btn.textContent = key.charAt(0).toUpperCase() + key.slice(1);
      btn.title = `Set element size to model diagonal / ${PRESET_DIVISORS[key]}`;
      btn.addEventListener("click", () => {
        if (!this.extents) return;
        this.commitSizeMax(this.extents.diagonal / PRESET_DIVISORS[key]);
      });
      presetRow.appendChild(btn);
      this.presetButtons.push({ key, el: btn });
    }
    sizeSection.appendChild(presetRow);

    // Physics-calibrated ladder (roadmap "Physics-calibrated size presets"):
    // nine named model-relative levels, with flow variants halved. Built
    // dynamically like the rest of the panel so viewerDom stays unchanged.
    // The three size helpers (ladder, handoff recommendation, acoustic rule) share one
    // captioned block of identical label | control rows below the primary size control.
    const helpers = document.createElement("div");
    helpers.className = "meshing-size-helpers";
    const helpersCaption = document.createElement("div");
    helpersCaption.className = "meshing-helpers-caption";
    helpersCaption.textContent = "Size helpers";
    helpers.appendChild(helpersCaption);
    sizeSection.appendChild(helpers);

    const physicsRow = document.createElement("div");
    physicsRow.className = "meshing-helper-row";
    const physicsLabel = document.createElement("span");
    physicsLabel.className = "meshing-label";
    physicsLabel.textContent = "Physics size";
    physicsLabel.title =
      "Nine-level model-relative ladder (Normal = largest bbox side / 20; 1.5× per step). Flow levels halve the size (ElmerStudio's fluid rule). Applying sets Size max only — never generates.";
    physicsRow.appendChild(physicsLabel);
    const physicsSelect = document.createElement("select");
    physicsSelect.id = "meshing-physics-size";
    physicsSelect.className = "meshing-select meshing-physics-select";
    physicsSelect.title = physicsLabel.title;
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a level…";
    physicsSelect.appendChild(placeholder);
    for (const [scope, label, flow] of [["general", "General", false], ["flow", "Flow (sizes halved)", true]] as const) {
      const group = document.createElement("optgroup");
      group.label = label;
      for (const spec of PHYSICS_SIZE_LEVELS) {
        const opt = document.createElement("option");
        opt.value = `${scope}:${spec.level}`;
        opt.textContent = spec.label;
        opt.title = `${spec.description}${flow ? " (flow case: halved)" : ""}`;
        group.appendChild(opt);
      }
      physicsSelect.appendChild(group);
    }
    physicsSelect.addEventListener("change", () => {
      const value = physicsSelect.value;
      if (!value || !this.extents) return;
      const [scope, level] = value.split(":") as ["general" | "flow", PhysicsSizeLevel];
      const ext = Math.max(this.extents.size[0], this.extents.size[1], this.extents.size[2]);
      const size = physicsSizeForMaxExtent(ext > 0 ? ext : this.extents.diagonal, level, { flow: scope === "flow" });
      this.commitSizeMax(size);
      physicsSelect.value = "";
    });
    physicsRow.appendChild(physicsSelect);
    helpers.appendChild(physicsRow);
    this.physicsSizeSelect = physicsSelect;

    // Recommended-size channel for the sibling problemtype: VSCode-MDPA-Preview
    // merges recommendedElementSize + recommendedSizeRule into the handoff
    // manifest; the host reads the picked file and answers with native mm.
    const recommendedRow = document.createElement("div");
    recommendedRow.id = "meshing-recommended-row";
    recommendedRow.className = "meshing-helper-row";
    const recommendedLabel = document.createElement("span");
    recommendedLabel.className = "meshing-label";
    recommendedLabel.textContent = "Recommended";
    recommendedLabel.title =
      "Read recommendedElementSize / recommendedSizeRule from a VSCode-MDPA-Preview handoff manifest (via the host file dialog), convert it to native mm with the manifest's unit scaleFactor, and offer Apply to Size max.";
    recommendedRow.appendChild(recommendedLabel);
    const recommendedControls = document.createElement("div");
    recommendedControls.className = "meshing-helper-controls";
    const recommendedPick = document.createElement("button");
    recommendedPick.id = "meshing-recommended-pick";
    recommendedPick.type = "button";
    recommendedPick.className = "meshing-reset meshing-helper-btn";
    recommendedPick.textContent = "Manifest…";
    recommendedPick.title = recommendedLabel.title;
    recommendedPick.addEventListener("click", () => this.cb.onPickRecommendedSize?.());
    this.recommendedApply = document.createElement("button");
    this.recommendedApply.id = "meshing-recommended-apply";
    this.recommendedApply.type = "button";
    this.recommendedApply.className = "meshing-reset meshing-helper-btn";
    this.recommendedApply.textContent = "Use size";
    this.recommendedApply.hidden = true;
    this.recommendedApply.title = "Set Size max to the recommended element size (never generates)";
    this.recommendedApply.addEventListener("click", () => {
      if (this.recommendedValue === null) return;
      const value = this.recommendedValue;
      this.commitSizeMax(value);
      this.setRecommendedSize(null);
      this.recommendedNote.textContent = `Applied recommended size ${Number(value.toPrecision(4))} mm to Size max — not generated yet.`;
    });
    recommendedControls.append(recommendedPick, this.recommendedApply);
    recommendedRow.appendChild(recommendedControls);
    this.recommendedNote = document.createElement("div");
    this.recommendedNote.id = "meshing-recommended-status";
    this.recommendedNote.className = "meshing-size-map-status";
    this.recommendedNote.hidden = true;
    recommendedRow.appendChild(this.recommendedNote);
    helpers.appendChild(recommendedRow);

    // Acoustic wavelength preset: h <= c / (5 f_max); c in m/s UI, converted to
    // mm/s so the resulting Size max is in the model's native mm.
    const acousticRow = document.createElement("div");
    acousticRow.id = "meshing-acoustic-row";
    acousticRow.className = "meshing-helper-row";
    const acousticLabel = document.createElement("span");
    acousticLabel.className = "meshing-label";
    acousticLabel.textContent = "Acoustic size";
    acousticLabel.title =
      "Wave-resolution rule h = c / (5·f_max) (at least 5 elements per wavelength). c is in m/s, f_max in Hz; the result is shown and applied in mm. Sets Size max only — never generates.";
    acousticRow.appendChild(acousticLabel);
    const acousticControls = document.createElement("div");
    acousticControls.className = "meshing-helper-controls";
    const acousticSpeed = document.createElement("input");
    acousticSpeed.id = "meshing-acoustic-speed";
    acousticSpeed.type = "text";
    acousticSpeed.inputMode = "decimal";
    acousticSpeed.className = "meshing-num meshing-helper-num";
    acousticSpeed.placeholder = "m/s";
    acousticSpeed.title = "Wave speed in m/s (e.g. 343 for air, 1500 for water)";
    acousticSpeed.value = "343";
    const acousticFreq = document.createElement("input");
    acousticFreq.id = "meshing-acoustic-freq";
    acousticFreq.type = "text";
    acousticFreq.inputMode = "decimal";
    acousticFreq.className = "meshing-num meshing-helper-num";
    acousticFreq.placeholder = "Hz";
    acousticFreq.title = "Highest solved frequency in Hz";
    const acousticApply = document.createElement("button");
    acousticApply.id = "meshing-acoustic-apply";
    acousticApply.type = "button";
    acousticApply.className = "meshing-reset meshing-helper-btn";
    // Keep this label distinct from the saved-preset "Apply" button: the webview
    // tests select that one by exact label, and "Apply" here wins in DOM order.
    acousticApply.textContent = "Apply size";
    acousticApply.title = "Compute h = c / (5·f_max) and set Size max (never generates)";
    acousticControls.append(acousticSpeed, acousticFreq, acousticApply);
    acousticRow.appendChild(acousticControls);
    this.acousticSpeedInput = acousticSpeed;
    this.acousticFreqInput = acousticFreq;
    this.acousticNote = document.createElement("div");
    this.acousticNote.id = "meshing-acoustic-status";
    this.acousticNote.className = "meshing-size-map-status";
    acousticRow.appendChild(this.acousticNote);
    acousticApply.addEventListener("click", () => {
      const speed = Number(this.acousticSpeedInput.value);
      const freq = Number(this.acousticFreqInput.value);
      if (!(Number.isFinite(speed) && speed > 0) || !(Number.isFinite(freq) && freq > 0)) {
        this.acousticNote.classList.add("meshing-status-error");
        this.acousticNote.textContent = "Enter a wave speed > 0 (m/s) and a max frequency > 0 (Hz).";
        return;
      }
      const size = acousticSizeForFrequency(speed * 1000, freq);
      this.commitSizeMax(size);
      this.acousticNote.classList.remove("meshing-status-error");
      this.acousticNote.textContent = `Applied ${Number(size.toPrecision(4))} mm = c / (5·f_max) at c = ${speed} m/s, f_max = ${freq} Hz to Size max — not generated yet.`;
    });
    helpers.appendChild(acousticRow);

    const sliderRow = document.createElement("div");
    sliderRow.className = "meshing-slider-row";
    const coarserLabel = document.createElement("span");
    coarserLabel.className = "meshing-slider-end";
    coarserLabel.textContent = "Coarser";
    sliderRow.appendChild(coarserLabel);

    this.sizeSlider = document.createElement("input");
    this.sizeSlider.type = "range";
    this.sizeSlider.className = "meshing-slider";
    this.sizeSlider.setAttribute("aria-label", "Mesh size");
    this.sizeSlider.min = "0";
    this.sizeSlider.max = "1000";
    this.sizeSlider.step = "1";
    this.sizeSlider.disabled = true;
    // Mid-drag: refresh the readout/warning locally only. The commit (and the
    // resulting `meshingChanged` message + sidecar write) happens on release
    // ("change"), so dragging never spams the host.
    this.sizeSlider.addEventListener("input", () => {
      if (!this.extents) return;
      this.refreshSizeReadout(sliderToSize(Number(this.sizeSlider.value) / 1000, this.extents.diagonal));
    });
    this.sizeSlider.addEventListener("change", () => {
      if (!this.extents) return;
      this.commitSizeMax(sliderToSize(Number(this.sizeSlider.value) / 1000, this.extents.diagonal));
    });
    sliderRow.appendChild(this.sizeSlider);

    const finerLabel = document.createElement("span");
    finerLabel.className = "meshing-slider-end";
    finerLabel.textContent = "Finer";
    sliderRow.appendChild(finerLabel);
    sizeSection.appendChild(sliderRow);

    // "Element size            12.9 mm" — label left, value right, ABOVE the slider
    // (CSS `order` puts it there; the DOM keeps the original sequence). The value
    // element is `sliderReadout`, so every existing write to it lands in the right
    // place.
    const readoutRow = document.createElement("div");
    readoutRow.className = "meshing-readout-row";
    const readoutLabel = document.createElement("span");
    readoutLabel.className = "meshing-readout-label";
    readoutLabel.textContent = "Element size";
    readoutRow.appendChild(readoutLabel);
    this.sliderReadout = document.createElement("span");
    this.sliderReadout.className = "meshing-slider-readout ui-num";
    this.sliderReadout.textContent = "—";
    readoutRow.appendChild(this.sliderReadout);
    sizeSection.appendChild(readoutRow);

    this.body.appendChild(sizeSection);

    // ── Engine (a first-class choice, not an "advanced" knob — placed above
    // the collapsed Advanced settings section, right below the primary size
    // control it composes with) ──
    const engineSection = document.createElement("div");
    engineSection.className = "meshing-form";
    this.engineSelect = this.select(engineSection, "Engine", [
      ["gmsh", "Gmsh (default)"],
      ["ftetwild", "fTetWild (robust)"],
      ["octree", "Octree (hex-dominant)"],
      ["octreemesh", "Octree-mesh (graded tets / hex)"],
      ["meshcad", "Mesh-CAD (B-rep surface)"],
      ["meshiopp", "meshio++ (volume + adapt)"],
    ]);
    this.engineSelect.title =
      "Gmsh is fast but needs a watertight/manifold/well-oriented boundary. " +
      "fTetWild survives dirty triangle meshes (holes, self-intersections, non-manifold edges) " +
      "that make Gmsh's own STL reclassification throw or silently produce no elements — " +
      "only for a mesh-format 3D source; a B-rep source or a non-3D dimension falls back to Gmsh. " +
      "Octree builds a hex-dominant volume (hexahedra, pyramids, tetrahedra) from the tessellated skin of any 3D " +
      "source, sized by its max level — Parts and physical groups are not preserved. " +
      "Octree-mesh fits conforming graded tetrahedra (or all hexahedra) to the same skin, sized by a largest leaf edge " +
      "and a number of refinement levels — Parts and physical groups are not preserved either. " +
      "Mesh-CAD triangulates a B-rep's exact faces without a CAD kernel (set Dimension to 2; edges are shared, so the surface is watertight) — " +
      "sized by Size max plus the angle/curvature controls; Parts are not preserved. " +
      "meshio++ is the full volume chain: exact B-rep faces (or a mesh source's own skin), octree tets, then graded adaptation — " +
      "Size max is the finest size and Octree-mesh levels set how much the interior may coarsen; Parts are not preserved.";
    this.engineSelect.addEventListener("change", () => {
      cb.onOptionsChange({ engine: this.engineSelect.value as MeshOptions["engine"] });
    });
    // Engine and Preset sit side by side (two columns, label above each select) —
    // both are one-line choices, and stacking them full-width cost a whole screen
    // row each. CSS lays out `.meshing-pair`; the DOM order is engine, then preset.
    const pair = document.createElement("div");
    pair.className = "meshing-pair";
    pair.appendChild(engineSection);
    this.body.appendChild(pair);

    // ── Saved presets (named, reusable option bundles) ──
    // A `<select>` over the merged (user + bundled-starter) library the host
    // posts, plus Apply / Save-current / Delete. Applying writes the preset's
    // options (unit-converted) as the document's settings — never generates.
    // Bundled starters are read-only: runnable, but with the Delete button
    // hidden (the host's `meshPresetDelete` refusal is only the backstop) —
    // the `macrosPanel.ts` precedent.
    const presetSection = document.createElement("div");
    presetSection.className = "meshing-section";
    const presetHeader = document.createElement("div");
    presetHeader.className = "meshing-section-title";
    presetHeader.textContent = "Saved presets";
    presetHeader.title = "Named, reusable meshing options (global settings only — Part sizing stays in the document)";
    presetSection.appendChild(presetHeader);
    const presetForm = document.createElement("div");
    presetForm.className = "meshing-form";
    this.presetSelect = this.select(presetForm, "Preset", []);
    this.presetSelect.id = "meshing-preset-select";
    this.presetSelect.title = "A saved preset — sizes convert from its authored unit on apply; names describe density intent, never a quality guarantee";
    const presetBtnRow = document.createElement("div");
    presetBtnRow.className = "ui-field meshing-preset-actions";
    this.presetApplyBtn = document.createElement("button");
    this.presetApplyBtn.type = "button";
    this.presetApplyBtn.textContent = "Apply";
    this.presetApplyBtn.title = "Apply the selected preset as the document's meshing options (settings only — nothing is generated)";
    this.presetApplyBtn.addEventListener("click", () => {
      if (this.presetSelect.value) cb.onPresetApply(this.presetSelect.value);
    });
    presetBtnRow.appendChild(this.presetApplyBtn);
    this.presetSaveBtn = document.createElement("button");
    this.presetSaveBtn.type = "button";
    this.presetSaveBtn.textContent = "Save…";
    this.presetSaveBtn.title = "Save the current options as a new preset (prompts for a name)";
    this.presetSaveBtn.addEventListener("click", () => cb.onPresetSaveCurrent());
    presetBtnRow.appendChild(this.presetSaveBtn);
    this.presetDeleteBtn = document.createElement("button");
    this.presetDeleteBtn.type = "button";
    this.presetDeleteBtn.textContent = "Delete";
    this.presetDeleteBtn.title = "Delete the selected preset (bundled starters cannot be deleted)";
    this.presetDeleteBtn.addEventListener("click", () => {
      if (this.presetSelect.value) cb.onPresetDelete(this.presetSelect.value);
    });
    presetBtnRow.appendChild(this.presetDeleteBtn);
    presetForm.appendChild(presetBtnRow);
    presetSection.appendChild(presetForm);
    pair.appendChild(presetSection);
    this.presetSelect.addEventListener("change", () => this.syncPresetButtons());
    // Pre-hydration state (before the host's `meshingPresets` post arrives):
    // an explicit placeholder rather than an empty box, with Apply disabled
    // and Delete hidden — `renderPresets` replaces all of this on arrival.
    const presetPlaceholder = document.createElement("option");
    presetPlaceholder.value = "";
    presetPlaceholder.textContent = "No saved presets";
    this.presetSelect.appendChild(presetPlaceholder);
    this.syncPresetButtons();

    // ── Part sizes (mirrors the Parts panel's per-part size inputs) ──
    this.partsSection = document.createElement("div");
    this.partsSection.className = "meshing-section";
    this.partsSection.id = "meshing-part-sizes";
    this.partsSection.hidden = true;
    const partsHeader = document.createElement("div");
    partsHeader.className = "meshing-section-title";
    partsHeader.textContent = "Part sizes";
    partsHeader.title = "Per-part target element size — blank inherits the global size";
    this.partsSection.appendChild(partsHeader);
    this.partsBody = document.createElement("div");
    this.partsBody.className = "meshing-section-body";
    this.partsSection.appendChild(this.partsBody);
    this.body.appendChild(this.partsSection);

    // ── Advanced settings (collapsed by default) ──
    const advSection = this.foldedSection("Advanced settings");

    const form = document.createElement("div");
    form.className = "meshing-form meshing-section-body";

    this.dimensionSelect = this.select(form, "Dimension", [
      ["1", "1D"],
      ["2", "2D"],
      ["3", "3D"],
    ]);
    this.dimensionSelect.addEventListener("change", () => {
      cb.onOptionsChange({ dimension: Number(this.dimensionSelect.value) as MeshOptions["dimension"] });
    });

    this.sizeMinInput = this.numberField(form, "Size min", 0);
    this.sizeMinInput.addEventListener("change", () => {
      cb.onOptionsChange({ sizeMin: Number(this.sizeMinInput.value) || 0 });
    });

    this.sizeMaxInput = this.numberField(form, "Size max", 0);
    this.sizeMaxInput.placeholder = "auto";
    this.sizeMaxInput.addEventListener("change", () => {
      const raw = this.sizeMaxInput.value.trim();
      if (raw === "") {
        // Cleared: back to "auto" — the bbox-derived default when the model's
        // extents are known, else the sentinel (re-seeded once they arrive).
        this.commitSizeMax(this.extents ? defaultTargetSize(this.extents.diagonal) : SIZE_MAX_SENTINEL);
        return;
      }
      this.commitSizeMax(Number(raw) || 0);
    });

    this.algorithm2DSelect = this.select(
      form,
      "2D algorithm",
      ALGORITHM_2D.map(([id, name]) => [String(id), `${name} (${id})`])
    );
    this.algorithm2DSelect.addEventListener("change", () => {
      cb.onOptionsChange({ algorithm2D: Number(this.algorithm2DSelect.value) });
    });

    this.algorithm3DSelect = this.select(
      form,
      "3D algorithm",
      ALGORITHM_3D.map(([id, name]) => [String(id), `${name} (${id})`])
    );
    this.algorithm3DSelect.addEventListener("change", () => {
      cb.onOptionsChange({ algorithm3D: Number(this.algorithm3DSelect.value) });
    });

    this.elementShapeSelect = this.select(form, "Element shape", [
      ["simplex", "Triangles / Tetrahedra"],
      ["subdivided", "Quads / Hexahedra"],
      ["hexDominant", "Hex-Dominant (3D)"],
    ]);
    this.elementShapeSelect.title =
      "Quads/Hexahedra recombines the mesh into quadrilaterals (2D) or hexahedra (3D). " +
      "Hex-Dominant (3D only) is a mixed tet/hex mesh via GMSH's RTree recombiner — not exportable to Kratos MDPA.";
    this.elementShapeSelect.addEventListener("change", () => {
      cb.onOptionsChange({ elementShape: this.elementShapeSelect.value as MeshOptions["elementShape"] });
    });

    this.elementOrderSelect = this.select(form, "Element order", [
      ["1", "Linear (1)"],
      ["2", "Quadratic (2)"],
    ]);
    this.elementOrderSelect.addEventListener("change", () => {
      cb.onOptionsChange({ elementOrder: Number(this.elementOrderSelect.value) as MeshOptions["elementOrder"] });
    });

    this.optimizeSelect = this.select(form, "Optimize", [
      ["none", "Off"],
      ["default", "Default"],
      ["netgen", "Netgen"],
      ["highOrder", "High-order elastic"],
    ]);
    this.optimizeSelect.title =
      "Default runs Gmsh's generate-time optimizer. Netgen measurably raises min/mean quality but refines the mesh and linearizes quadratic meshes (warned, never silent). High-order untangles curved quadratic elements (order 2 only).";
    this.optimizeSelect.addEventListener("change", () => {
      cb.onOptionsChange({ optimize: this.optimizeSelect.value as MeshOptions["optimize"] });
    });

    const conformalRow = document.createElement("label");
    conformalRow.className = "ui-field meshing-checkbox";
    const conformalLabel = document.createElement("span");
    conformalLabel.className = "meshing-label";
    conformalLabel.textContent = "Conformal";
    conformalRow.appendChild(conformalLabel);
    this.conformalCheckbox = document.createElement("input");
    this.conformalCheckbox.id = "meshing-conformal";
    this.conformalCheckbox.type = "checkbox";
    this.conformalCheckbox.title =
      "Fragment touching solids before meshing so they share interface nodes (B-rep multi-solid only; single-solid output is identical either way).";
    this.conformalCheckbox.addEventListener("change", () => {
      cb.onOptionsChange({ conformal: this.conformalCheckbox.checked });
    });
    conformalRow.appendChild(this.conformalCheckbox);
    form.appendChild(conformalRow);

    const crinkleRow = document.createElement("label");
    crinkleRow.className = "ui-field meshing-checkbox";
    const crinkleLabel = document.createElement("span");
    crinkleLabel.className = "meshing-label";
    crinkleLabel.textContent = "Crinkle cut";
    crinkleRow.appendChild(crinkleLabel);
    this.crinkleCheckbox = document.createElement("input");
    this.crinkleCheckbox.id = "meshing-crinkle";
    this.crinkleCheckbox.type = "checkbox";
    this.crinkleCheckbox.disabled = true;
    this.crinkleCheckbox.title =
      "Show the whole cells the clip plane crosses, coloured by element quality (roadmap \u201cLooking inside a volume mesh\u201d). Needs a linear 3-D tet mesh and an active clip plane; recomputes as the plane moves.";
    this.crinkleCheckbox.addEventListener("change", () => {
      this.cb.onCrinkleToggle?.(this.crinkleCheckbox.checked);
    });
    crinkleRow.appendChild(this.crinkleCheckbox);
    form.appendChild(crinkleRow);

    this.growthRateInput = this.numberField(form, "Growth rate", 0);
    this.growthRateInput.id = "meshing-growth-rate";
    this.growthRateInput.value = "";
    this.growthRateInput.placeholder = "off";
    this.growthRateInput.step = "0.05";
    this.growthRateInput.title =
      "Volume size growth from the wall: size grows as h0 + (rate\u22121)\u00b7distance-from-wall, capped at Size max (h0 = Size min when set, else Size max/4). Gmsh engine, 3-D only; blank or \u22641 = off.";
    this.growthRateInput.addEventListener("change", () => {
      const raw = this.growthRateInput.value.trim();
      const v = raw === "" ? undefined : Number(raw);
      cb.onOptionsChange({ growthRate: v !== undefined && Number.isFinite(v) && v > 1 ? v : undefined });
    });

    this.curvatureElementsInput = this.numberField(form, "Curvature elements", 0);
    this.curvatureElementsInput.id = "meshing-curvature-elements";
    this.curvatureElementsInput.value = "";
    this.curvatureElementsInput.placeholder = "off";
    this.curvatureElementsInput.step = "1";
    this.curvatureElementsInput.min = "1";
    this.curvatureElementsInput.title =
      "Gmsh Mesh.MeshSizeFromCurvature: elements per full 2π on curved faces (e.g. 21 ≈ COMSOL's 0.3 curvature factor; blank = off). B-rep Gmsh engine only.";
    this.curvatureElementsInput.addEventListener("change", () => {
      const raw = this.curvatureElementsInput.value.trim();
      const v = raw === "" ? undefined : Number(raw);
      cb.onOptionsChange({ curvatureElements: v !== undefined && Number.isInteger(v) && v >= 1 && v <= 10000 ? v : undefined });
    });

    this.narrowRegionCellsInput = this.numberField(form, "Narrow-region cells", 0);
    this.narrowRegionCellsInput.id = "meshing-narrow-region-cells";
    this.narrowRegionCellsInput.value = "";
    this.narrowRegionCellsInput.placeholder = "off";
    this.narrowRegionCellsInput.step = "1";
    this.narrowRegionCellsInput.min = "1";
    this.narrowRegionCellsInput.title =
      "Gmsh passage sizing: for every annular or facing-plane passage analyze_passages finds, add Constant fields of width / cells on both faces (1–100; blank = off). B-rep Gmsh engine only.";
    this.narrowRegionCellsInput.addEventListener("change", () => {
      const raw = this.narrowRegionCellsInput.value.trim();
      const v = raw === "" ? undefined : Number(raw);
      cb.onOptionsChange({ narrowRegionCells: v !== undefined && Number.isInteger(v) && v >= 1 && v <= 100 ? v : undefined });
    });

    this.stlAngleInput = this.numberField(form, "STL angle (°)", 40);
    this.stlAngleInput.title = "Only used by engine: Gmsh (classifySurfaces' angle threshold) — ignored under fTetWild.";
    this.stlAngleInput.addEventListener("change", () => {
      cb.onOptionsChange({ stlAngle: Number(this.stlAngleInput.value) || 0 });
    });

    this.budgetInput = this.numberField(form, "Element budget (advisory)", 0);
    this.budgetInput.id = "meshing-budget";
    this.budgetInput.value = "";
    this.budgetInput.placeholder = "none";
    this.budgetInput.step = "1";
    this.budgetInput.title =
      "Warn when the estimated element count exceeds this — advisory only, it never blocks a generate. Empty = no budget.";
    this.budgetInput.addEventListener("change", () => {
      const raw = Number(this.budgetInput.value);
      cb.onOptionsChange({ budgetElements: this.budgetInput.value.trim() !== "" && raw >= 1 ? Math.round(raw) : undefined });
    });

    this.mdpaRanksInput = this.numberField(form, "MDPA ranks", 1);
    this.mdpaRanksInput.id = "meshing-mdpa-ranks";
    this.mdpaRanksInput.value = "";
    this.mdpaRanksInput.placeholder = "1 (one file)";
    this.mdpaRanksInput.step = "1";
    this.mdpaRanksInput.max = String(MAX_MDPA_RANKS);
    this.mdpaRanksInput.title =
      "Kratos MDPA export only. 2 or more splits the domain cells over that many MPI ranks and writes <name>_<rank>.mdpa " +
      "per rank plus <name>.partition.json (global node/cell ids, an InterfaceNodes SubModelPart per rank). Empty or 1 = one file.";
    this.mdpaRanksInput.addEventListener("change", () => {
      const raw = Number(this.mdpaRanksInput.value);
      cb.onOptionsChange({ mdpaRanks: this.mdpaRanksInput.value.trim() !== "" && raw >= 2 ? Math.min(MAX_MDPA_RANKS, Math.round(raw)) : undefined });
    });
    this.mdpaMethodSelect = this.select(form, "MDPA partitioner", [
      ["auto", "Auto (KaHIP)"],
      ["kahip", "KaHIP"],
      ["sfc", "Space-filling curve"],
    ]);
    this.mdpaMethodSelect.id = "meshing-mdpa-method";
    this.mdpaMethodSelect.title =
      "KaHIP cuts fewer interface nodes than the space-filling curve at the same balance (bull.stp, 4 ranks: 108 vs 297). Auto uses KaHIP.";
    this.mdpaMethodSelect.addEventListener("change", () => {
      const method = this.mdpaMethodSelect.value as MdpaPartitionMethod;
      cb.onOptionsChange({ mdpaPartitionMethod: method === "auto" ? undefined : method });
    });
    this.exportFormatSelect.addEventListener("change", () => this.syncMdpaFields());

    // Refinement regions: one box/sphere/cylinder per line (see refinementRegionText.ts).
    const regionsRow = document.createElement("label");
    regionsRow.className = "ui-field ui-field-block";
    const regionsLabel = document.createElement("span");
    regionsLabel.className = "meshing-label";
    regionsLabel.textContent = "Refinement regions";
    regionsRow.appendChild(regionsLabel);
    this.regionsInput = document.createElement("textarea");
    this.regionsInput.id = "meshing-regions";
    this.regionsInput.className = "meshing-num meshing-regions";
    this.regionsInput.rows = 3;
    this.regionsInput.spellcheck = false;
    this.regionsInput.placeholder = "sphere cx cy cz radius size [thickness]\nbox x0 y0 z0 x1 y1 z1 size [thickness]\ncylinder cx cy cz ax ay az radius size";
    this.regionsInput.title =
      "Local size regions in mm, one per line, with an optional trailing '# name'. Inside a region the mesh is requested at 'size', growing back to the global size over 'thickness' " +
      "(sphere and box; a cylinder has no transition and its axis is the half-length vector from the centre). Achieved edges run about 1.4x the requested size. " +
      "Gmsh engine and B-rep sources only.";
    regionsRow.appendChild(this.regionsInput);
    form.appendChild(regionsRow);
    this.regionsNote = document.createElement("div");
    this.regionsNote.id = "meshing-regions-note";
    this.regionsNote.className = "meshing-note";
    this.regionsNote.hidden = true;
    form.appendChild(this.regionsNote);

    this.regionsBreakdown = document.createElement("div");
    this.regionsBreakdown.id = "meshing-regions-breakdown";
    this.regionsBreakdown.className = "meshing-regions-breakdown";
    this.regionsBreakdown.hidden = true;
    form.appendChild(this.regionsBreakdown);

    this.regionFitRow = document.createElement("div");
    this.regionFitRow.id = "meshing-region-fit-row";
    this.regionFitRow.className = "meshing-region-fit-row";
    this.regionFitRow.hidden = true;
    this.regionFitPartSelect = document.createElement("select");
    this.regionFitPartSelect.id = "meshing-region-fit-part";
    this.regionFitPartSelect.setAttribute("aria-label", "Part to fit refinement region around");
    this.regionFitPartSelect.title = "Choose a Part whose bounding box the refinement region should enclose";
    this.regionFitKindSelect = document.createElement("select");
    this.regionFitKindSelect.id = "meshing-region-fit-kind";
    this.regionFitKindSelect.setAttribute("aria-label", "Fitted refinement region shape");
    for (const [val, label] of [["box", "Box"], ["cylinder", "Cylinder"]] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      this.regionFitKindSelect.appendChild(opt);
    }
    this.regionFitMarginInput = document.createElement("input");
    this.regionFitMarginInput.id = "meshing-region-fit-margin";
    this.regionFitMarginInput.type = "text";
    this.regionFitMarginInput.inputMode = "decimal";
    this.regionFitMarginInput.placeholder = "margin (auto)";
    this.regionFitMarginInput.setAttribute("aria-label", "Fit around Part margin in mm");
    this.regionFitMarginInput.title = "Margin added on every side of the Part's bounding box (mm). Empty = 10% of the Part diagonal.";
    this.regionFitBtn = document.createElement("button");
    this.regionFitBtn.id = "meshing-region-fit-btn";
    this.regionFitBtn.type = "button";
    this.regionFitBtn.textContent = "Fit around Part";
    this.regionFitBtn.title = "Append a refinement region enclosing the chosen Part plus margin";
    this.regionFitBtn.addEventListener("click", () => {
      if (!cb.onFitRegionAroundPart) return;
      const idx = Number(this.regionFitPartSelect.value);
      if (!Number.isInteger(idx) || idx < 0) return;
      const kind = this.regionFitKindSelect.value === "cylinder" ? "cylinder" : "box";
      const rawMargin = this.regionFitMarginInput.value.trim();
      const marginMm = rawMargin === "" ? undefined : Number(rawMargin);
      if (marginMm !== undefined && (!Number.isFinite(marginMm) || marginMm < 0)) {
        this.showRegionsNote("Margin must be a non-negative number in mm.", true);
        return;
      }
      cb.onFitRegionAroundPart(idx, kind, marginMm);
    });
    this.regionFitRow.append(this.regionFitPartSelect, this.regionFitKindSelect, this.regionFitMarginInput, this.regionFitBtn);
    form.appendChild(this.regionFitRow);

    this.wakeRow = document.createElement("div");
    this.wakeRow.id = "meshing-wake-row";
    this.wakeRow.className = "meshing-region-fit-row";
    this.wakeRow.hidden = true;
    this.wakePartSelect = document.createElement("select");
    this.wakePartSelect.id = "meshing-wake-part";
    this.wakePartSelect.setAttribute("aria-label", "Part to build a wake region behind");
    this.wakePartSelect.title = "Choose a Part whose downstream face the wake region starts at";
    this.wakeFlowSelect = document.createElement("select");
    this.wakeFlowSelect.id = "meshing-wake-flow";
    this.wakeFlowSelect.setAttribute("aria-label", "Wake flow direction");
    this.wakeFlowSelect.title = "Flow direction in model coordinates — axis-aligned flow builds a box, skew flow a cylinder";
    for (const [val, label] of [
      ["1,0,0", "+X"],
      ["-1,0,0", "−X"],
      ["0,1,0", "+Y"],
      ["0,-1,0", "−Y"],
      ["0,0,1", "+Z"],
      ["0,0,-1", "−Z"],
      ["custom", "Custom…"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      this.wakeFlowSelect.appendChild(opt);
    }
    const wakeFlowVec = (id: string, label: string, value: string): HTMLInputElement => {
      const input = document.createElement("input");
      input.id = id;
      input.type = "text";
      input.inputMode = "decimal";
      input.value = value;
      input.setAttribute("aria-label", label);
      input.title = label;
      input.hidden = true;
      return input;
    };
    this.wakeFlowXInput = wakeFlowVec("meshing-wake-flow-x", "Custom flow x in model coordinates", "1");
    this.wakeFlowYInput = wakeFlowVec("meshing-wake-flow-y", "Custom flow y in model coordinates", "0");
    this.wakeFlowZInput = wakeFlowVec("meshing-wake-flow-z", "Custom flow z in model coordinates", "0");
    this.wakeFlowSelect.addEventListener("change", () => {
      const custom = this.wakeFlowSelect.value === "custom";
      this.wakeFlowXInput.hidden = !custom;
      this.wakeFlowYInput.hidden = !custom;
      this.wakeFlowZInput.hidden = !custom;
    });
    this.wakeLengthsInput = document.createElement("input");
    this.wakeLengthsInput.id = "meshing-wake-lengths";
    this.wakeLengthsInput.type = "text";
    this.wakeLengthsInput.inputMode = "decimal";
    this.wakeLengthsInput.placeholder = "lengths (5)";
    this.wakeLengthsInput.setAttribute("aria-label", "Wake length in body lengths");
    this.wakeLengthsInput.title = "Wake length in body lengths (default 5)";
    this.wakeMarginInput = document.createElement("input");
    this.wakeMarginInput.id = "meshing-wake-margin";
    this.wakeMarginInput.type = "text";
    this.wakeMarginInput.inputMode = "decimal";
    this.wakeMarginInput.placeholder = "margin (auto)";
    this.wakeMarginInput.setAttribute("aria-label", "Wake cross-section margin in mm");
    this.wakeMarginInput.title = "Cross-section margin on every side (mm). Empty = 10% of the Part diagonal.";
    this.wakeThicknessInput = document.createElement("input");
    this.wakeThicknessInput.id = "meshing-wake-thickness";
    this.wakeThicknessInput.type = "text";
    this.wakeThicknessInput.inputMode = "decimal";
    this.wakeThicknessInput.placeholder = "transition (0)";
    this.wakeThicknessInput.setAttribute("aria-label", "Wake box transition thickness in mm");
    this.wakeThicknessInput.title = "Transition thickness for a box wake (mm). Empty = 0; ignored for a cylinder wake.";
    this.wakeBtn = document.createElement("button");
    this.wakeBtn.id = "meshing-wake-btn";
    this.wakeBtn.type = "button";
    this.wakeBtn.textContent = "Wake behind Part";
    this.wakeBtn.title = "Append a wake refinement region behind the chosen Part";
    this.wakeBtn.addEventListener("click", () => {
      if (!cb.onWakeRegionBehindPart) return;
      const idx = Number(this.wakePartSelect.value);
      if (!Number.isInteger(idx) || idx < 0) return;
      let flow: [number, number, number];
      if (this.wakeFlowSelect.value === "custom") {
        flow = [Number(this.wakeFlowXInput.value.trim()), Number(this.wakeFlowYInput.value.trim()), Number(this.wakeFlowZInput.value.trim())];
      } else {
        const parts = this.wakeFlowSelect.value.split(",").map(Number);
        if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) {
          this.showRegionsNote("Flow must be a finite [x, y, z] vector.", true);
          return;
        }
        flow = [parts[0], parts[1], parts[2]];
      }
      if (flow.some((v) => !Number.isFinite(v)) || (flow[0] === 0 && flow[1] === 0 && flow[2] === 0)) {
        this.showRegionsNote("Flow must be a non-zero vector.", true);
        return;
      }
      const rawLengths = this.wakeLengthsInput.value.trim();
      const bodyLengths = rawLengths === "" ? 5 : Number(rawLengths);
      if (!Number.isFinite(bodyLengths) || bodyLengths <= 0) {
        this.showRegionsNote("Wake length must be a positive number of body lengths.", true);
        return;
      }
      const rawMargin = this.wakeMarginInput.value.trim();
      const marginMm = rawMargin === "" ? undefined : Number(rawMargin);
      if (marginMm !== undefined && (!Number.isFinite(marginMm) || marginMm < 0)) {
        this.showRegionsNote("Margin must be a non-negative number in mm.", true);
        return;
      }
      const rawThickness = this.wakeThicknessInput.value.trim();
      const thickness = rawThickness === "" ? undefined : Number(rawThickness);
      if (thickness !== undefined && (!Number.isFinite(thickness) || thickness < 0)) {
        this.showRegionsNote("Transition thickness must be a non-negative number in mm.", true);
        return;
      }
      cb.onWakeRegionBehindPart(idx, flow, bodyLengths, marginMm, thickness);
    });
    this.wakeRow.append(
      this.wakePartSelect,
      this.wakeFlowSelect,
      this.wakeFlowXInput,
      this.wakeFlowYInput,
      this.wakeFlowZInput,
      this.wakeLengthsInput,
      this.wakeMarginInput,
      this.wakeThicknessInput,
      this.wakeBtn
    );
    form.appendChild(this.wakeRow);

    this.flowVolumeRow = document.createElement("div");
    this.flowVolumeRow.id = "meshing-flow-volume-row";
    this.flowVolumeRow.className = "meshing-region-fit-row";
    this.flowVolumeModeSelect = document.createElement("select");
    this.flowVolumeModeSelect.id = "meshing-flow-volume-mode";
    this.flowVolumeModeSelect.setAttribute("aria-label", "Flow volume shape");
    this.flowVolumeModeSelect.title = "External: the fluid region around the body. Internal: the capped cavity inside a hollow body.";
    for (const [val, label] of [["box", "Box enclosure"], ["cshape", "C-shape enclosure"], ["internal", "Internal cavity"]] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      this.flowVolumeModeSelect.appendChild(opt);
    }
    const flowMarginInput = (id: string, label: string, placeholder: string, title: string): HTMLInputElement => {
      const input = document.createElement("input");
      input.id = id;
      input.type = "text";
      input.inputMode = "decimal";
      input.placeholder = placeholder;
      input.setAttribute("aria-label", label);
      input.title = title;
      return input;
    };
    this.flowUpstreamInput = flowMarginInput("meshing-flow-upstream", "Flow volume upstream margin in body diagonals", "up (1)", "Upstream enclosure margin in body diagonals (default 1)");
    this.flowDownstreamInput = flowMarginInput("meshing-flow-downstream", "Flow volume downstream margin in body diagonals", "down (3)", "Downstream enclosure margin in body diagonals (default 3)");
    this.flowLateralInput = flowMarginInput("meshing-flow-lateral", "Flow volume lateral margin in body diagonals", "lat (0.75)", "Lateral enclosure margin in body diagonals (default 0.75)");
    const syncFlowMargins = () => {
      const internal = this.flowVolumeModeSelect.value === "internal";
      this.flowUpstreamInput.hidden = internal;
      this.flowDownstreamInput.hidden = internal;
      this.flowLateralInput.hidden = internal;
    };
    this.flowVolumeModeSelect.addEventListener("change", syncFlowMargins);
    this.flowVolumeBtn = document.createElement("button");
    this.flowVolumeBtn.id = "meshing-flow-volume-btn";
    this.flowVolumeBtn.type = "button";
    this.flowVolumeBtn.textContent = "Extract flow volume…";
    this.flowVolumeBtn.title = "Write the fluid region as a new STEP file with role-set Parts (the source is never touched)";
    this.flowVolumeBtn.addEventListener("click", () => {
      if (!cb.onExtractFlowVolume) return;
      const mode = this.flowVolumeModeSelect.value as "box" | "cshape" | "internal";
      const readMargin = (el: HTMLInputElement, label: string, fallback: number): number | null => {
        const raw = el.value.trim();
        if (raw === "") return fallback;
        const v = Number(raw);
        if (!Number.isFinite(v) || v <= 0) {
          this.showRegionsNote(`${label} must be a positive number of body diagonals.`, true);
          return null;
        }
        return v;
      };
      const upstream = readMargin(this.flowUpstreamInput, "Upstream margin", 1);
      const downstream = readMargin(this.flowDownstreamInput, "Downstream margin", 3);
      const lateral = readMargin(this.flowLateralInput, "Lateral margin", 0.75);
      if (upstream === null || downstream === null || lateral === null) return;
      cb.onExtractFlowVolume(mode, upstream, downstream, lateral);
    });
    this.flowVolumeRow.append(this.flowVolumeModeSelect, this.flowUpstreamInput, this.flowDownstreamInput, this.flowLateralInput, this.flowVolumeBtn);
    form.appendChild(this.flowVolumeRow);

    this.regionHandlesRow = document.createElement("div");
    this.regionHandlesRow.id = "meshing-regions-handles";
    this.regionHandlesRow.className = "meshing-row meshing-region-fit";
    this.regionHandlesRow.hidden = true;
    this.regionHandleSelect = document.createElement("select");
    this.regionHandleSelect.id = "meshing-region-select";
    this.regionHandleSelect.title = "Pick a refinement region to move or resize in the viewport";
    this.regionMoveBtn = document.createElement("button");
    this.regionMoveBtn.id = "meshing-region-move";
    this.regionMoveBtn.type = "button";
    this.regionMoveBtn.textContent = "Move";
    this.regionMoveBtn.title = "Attach the 3D move gizmo to this refinement region";
    this.regionResizeBtn = document.createElement("button");
    this.regionResizeBtn.id = "meshing-region-resize";
    this.regionResizeBtn.type = "button";
    this.regionResizeBtn.textContent = "Resize";
    this.regionResizeBtn.title = "Attach the 3D resize gizmo to this refinement region";
    this.regionDoneBtn = document.createElement("button");
    this.regionDoneBtn.id = "meshing-region-done";
    this.regionDoneBtn.type = "button";
    this.regionDoneBtn.textContent = "Done";
    this.regionDoneBtn.hidden = true;
    this.regionDoneBtn.title = "Detach the refinement region gizmo";

    const startGizmo = (mode: "translate" | "scale") => {
      const idx = Number(this.regionHandleSelect.value);
      if (!Number.isInteger(idx) || idx < 0) return;
      this.regionDoneBtn.hidden = false;
      cb.onEditRegionGizmo?.(idx, mode);
    };
    this.regionMoveBtn.addEventListener("click", () => startGizmo("translate"));
    this.regionResizeBtn.addEventListener("click", () => startGizmo("scale"));
    this.regionDoneBtn.addEventListener("click", () => {
      this.regionDoneBtn.hidden = true;
      cb.onEditRegionGizmo?.(null, null);
    });
    this.regionHandlesRow.append(this.regionHandleSelect, this.regionMoveBtn, this.regionResizeBtn, this.regionDoneBtn);
    form.appendChild(this.regionHandlesRow);

    // Size map file (roadmap "Size field from a previous solution"): a mesh
    // file's scalar point_data becomes the sizeField samples, clamped to Size
    // min/Size max. The host reads and resolves it; the samples (not a path)
    // persist in .mesh.json, so the handoff manifest's {samples, hash} names
    // the effective field.
    const sizeMapRow = document.createElement("div");
    sizeMapRow.id = "meshing-size-map-row";
    sizeMapRow.className = "meshing-size-map-row";
    const sizeMapLabel = document.createElement("span");
    sizeMapLabel.className = "meshing-label";
    sizeMapLabel.textContent = "Size map file";
    sizeMapRow.appendChild(sizeMapLabel);
    const sizeMapControls = document.createElement("div");
    sizeMapControls.className = "meshing-size-map-controls";
    this.sizeMapBtn = document.createElement("button");
    this.sizeMapBtn.id = "meshing-size-map-pick";
    this.sizeMapBtn.type = "button";
    this.sizeMapBtn.className = "meshing-reset";
    this.sizeMapBtn.textContent = "Choose size map…";
    this.sizeMapBtn.title =
      "Pick a mesh file carrying one scalar point_data array (e.g. a previous solution's size map): its points and sizes become MeshOptions.sizeField, clamped to Size min/Size max. The resolved samples persist in .mesh.json and the handoff manifest hashes them.";
    this.sizeMapBtn.addEventListener("click", () => {
      if (this.sizeMapBtn.disabled) return;
      this.sizeMapError = null;
      this.cb.onPickSizeMap?.();
    });
    this.sizeMapClearBtn = document.createElement("button");
    this.sizeMapClearBtn.id = "meshing-size-map-clear";
    this.sizeMapClearBtn.type = "button";
    this.sizeMapClearBtn.className = "meshing-reset";
    this.sizeMapClearBtn.textContent = "Clear";
    this.sizeMapClearBtn.title = "Clear the stored size-field samples and return to uniform Size min/Size max sizing";
    this.sizeMapClearBtn.addEventListener("click", () => {
      this.sizeMapError = null;
      this.sizeMapProvenance = null;
      this.cb.onOptionsChange({ sizeField: undefined });
    });
    sizeMapControls.append(this.sizeMapBtn, this.sizeMapClearBtn);
    sizeMapRow.appendChild(sizeMapControls);
    this.sizeMapStatus = document.createElement("div");
    this.sizeMapStatus.id = "meshing-size-map-status";
    this.sizeMapStatus.className = "meshing-size-map-status";
    sizeMapRow.appendChild(this.sizeMapStatus);
    form.appendChild(sizeMapRow);

    this.regionsInput.addEventListener("change", () => {
      const { regions, problems } = parseRefinementRegionText(this.regionsInput.value);
      this.showRegionsNote(problems.length > 0 ? problems.join(" ") : "", true);
      if (problems.length > 0) return; // keep the text so it can be fixed; nothing is persisted until it parses cleanly
      this.regionsInput.value = formatRefinementRegions(regions);
      cb.onOptionsChange({ refinementRegions: regions.length > 0 ? regions : undefined });
    });

    this.deviationTolInput = this.numberField(form, "Deviation tolerance (mm)", 0);
    this.deviationTolInput.id = "meshing-deviation-tol";
    this.deviationTolInput.value = "";
    this.deviationTolInput.placeholder = "auto";
    this.deviationTolInput.title =
      "Absolute tolerance for the Deviation check (the button beside Generate). Empty = 1/1000 of the model's diagonal. Session-only.";

    this.ftetwildEpsRelInput = this.numberField(form, "fTetWild envelope (eps)", DEFAULT_MESH_OPTIONS.ftetwildEpsRel);
    this.ftetwildEpsRelInput.title =
      "fTetWild's envelope size, as a fraction of the model's bounding-box diagonal — smaller stays " +
      "closer to the input surface (slower); only used by engine: fTetWild.";
    this.ftetwildEpsRelInput.step = "0.0001";
    this.ftetwildEpsRelInput.addEventListener("change", () => {
      const raw = Number(this.ftetwildEpsRelInput.value);
      cb.onOptionsChange({ ftetwildEpsRel: raw > 0 ? raw : DEFAULT_MESH_OPTIONS.ftetwildEpsRel });
    });

    this.ftetwildManifoldSurfaceCheckbox = this.checkboxField(form, "fTetWild manifold surface",
      "Force the tetrahedralization's boundary manifold — the repair path's own contract. Only used by engine: fTetWild.");
    this.ftetwildManifoldSurfaceCheckbox.addEventListener("change", () => {
      cb.onOptionsChange({ ftetwildManifoldSurface: this.ftetwildManifoldSurfaceCheckbox.checked });
    });

    this.ftetwildCoarsenCheckbox = this.checkboxField(form, "fTetWild coarsen",
      "Coarsen the output after optimization (fewer, larger tets). Only used by engine: fTetWild.");
    this.ftetwildCoarsenCheckbox.addEventListener("change", () => {
      cb.onOptionsChange({ ftetwildCoarsen: this.ftetwildCoarsenCheckbox.checked });
    });

    this.ftetwildDisableFilteringCheckbox = this.checkboxField(form, "fTetWild no interior filter",
      "Skip interior/exterior filtering and return the raw tetrahedralization — a convex-hull fill, NOT the part " +
      "interior. Inspection only; never what meshing or repair wants. Only used by engine: fTetWild.");
    this.ftetwildDisableFilteringCheckbox.addEventListener("change", () => {
      cb.onOptionsChange({ ftetwildDisableFiltering: this.ftetwildDisableFilteringCheckbox.checked });
    });

    this.octreeMaxLevelInput = this.numberField(form, "Octree max level", DEFAULT_MESH_OPTIONS.octreeMaxLevel);
    this.octreeMaxLevelInput.title =
      "Deepest octree refinement level (1-6): the root grid is split this many times near the skin. " +
      "Higher is finer and much larger. Only used by engine: Octree (it does not read Size max).";
    this.octreeMaxLevelInput.step = "1";
    this.octreeMaxLevelInput.min = "1";
    this.octreeMaxLevelInput.max = String(OCTREE_MAX_LEVEL_LIMIT);
    this.octreeMaxLevelInput.addEventListener("change", () => {
      const raw = Number(this.octreeMaxLevelInput.value);
      cb.onOptionsChange({ octreeMaxLevel: raw >= 1 ? Math.min(OCTREE_MAX_LEVEL_LIMIT, Math.round(raw)) : DEFAULT_MESH_OPTIONS.octreeMaxLevel });
    });

    this.octreeSnapCheckbox = this.checkboxField(form, "Octree snap to skin",
      "Move leaf nodes onto the skin. Refused snaps are counted and reported, never forced. Only used by engine: Octree.");
    this.octreeSnapCheckbox.addEventListener("change", () => {
      cb.onOptionsChange({ octreeSnap: this.octreeSnapCheckbox.checked });
    });

    this.octreeTransitionSelect = this.select(form, "Octree transition", [
      ["templates", "Conforming (hex + pyramid + tet)"],
      ["hanging", "All hexahedra (hanging nodes, MPCs)"],
    ]);
    this.octreeTransitionSelect.title =
      "What the octree emits where a fine leaf meets a coarse one. 'Conforming' fills the gap with pyramids and tets. " +
      "'All hexahedra' leaves the hanging nodes in place and ties each to its parent corners by multi-point constraints " +
      "(Kratos MDPA only — other formats cannot carry them); it never snaps. Only used by engine: Octree.";
    this.octreeTransitionSelect.addEventListener("change", () => {
      cb.onOptionsChange({ octreeTransition: this.octreeTransitionSelect.value as MeshOptions["octreeTransition"] });
    });

    this.mpcVariablesInput = this.textField(form, "MPC variables", DEFAULT_MESH_OPTIONS.mpcVariables.join(", "));
    this.mpcVariablesInput.title =
      "Kratos variables the hanging-node constraints tie, comma separated (one Constraints block per variable and master count). " +
      "Default is the three displacement components; use e.g. TEMPERATURE for a thermal model. Only used by the all-hexahedra transition.";
    this.mpcVariablesInput.addEventListener("change", () => {
      const cleaned = validateMpcVariables(this.mpcVariablesInput.value) ?? [...DEFAULT_MESH_OPTIONS.mpcVariables];
      this.mpcVariablesInput.value = cleaned.join(", ");
      cb.onOptionsChange({ mpcVariables: cleaned });
    });

    this.octreeMeshOutputSelect = this.select(form, "Octree-mesh output", [
      ["tet", "Tetrahedra (graded)"],
      ["hex", "Hexahedra (all-hex)"],
    ]);
    this.octreeMeshOutputSelect.title =
      "Graded conforming tetrahedra fitted to the skin, or an all-hexahedra mesh by the octree dual. Only used by engine: Octree-mesh.";
    this.octreeMeshOutputSelect.addEventListener("change", () => {
      cb.onOptionsChange({ octreeMeshOutput: this.octreeMeshOutputSelect.value as MeshOptions["octreeMeshOutput"] });
    });

    this.octreeMeshHexGradingSelect = this.select(form, "Octree-mesh hex grading", [
      ["uniform", "Uniform grid"],
      ["graded", "Graded (octree's own)"],
    ]);
    this.octreeMeshHexGradingSelect.title =
      "Hexahedral output only: one grid at the skin's size, or the octree's own grading through dual transition schemes (fewer cells).";
    this.octreeMeshHexGradingSelect.addEventListener("change", () => {
      cb.onOptionsChange({ octreeMeshHexGrading: this.octreeMeshHexGradingSelect.value === "graded" ? "graded" : undefined });
    });

    this.octreeMeshMaxSizeInput = this.numberField(form, "Octree-mesh max size (mm)", DEFAULT_MESH_OPTIONS.octreeMeshMaxSize);
    this.octreeMeshMaxSizeInput.title =
      "Largest leaf edge in mm; 0 = automatic (one eighth of the model's bounding-box diagonal). Only used by engine: Octree-mesh.";
    this.octreeMeshMaxSizeInput.min = "0";
    this.octreeMeshMaxSizeInput.addEventListener("change", () => {
      const raw = Number(this.octreeMeshMaxSizeInput.value);
      cb.onOptionsChange({ octreeMeshMaxSize: raw > 0 ? raw : DEFAULT_MESH_OPTIONS.octreeMeshMaxSize });
    });

    this.octreeMeshLevelsInput = this.numberField(form, "Octree-mesh levels", DEFAULT_MESH_OPTIONS.octreeMeshLevels);
    this.octreeMeshLevelsInput.title =
      `Refinement levels below the max size (1-${OCTREE_MESH_LEVELS_LIMIT}); the smallest leaf edge is max size / 2^levels. ` +
      "Each level is much larger. Only used by engine: Octree-mesh.";
    this.octreeMeshLevelsInput.step = "1";
    this.octreeMeshLevelsInput.min = "1";
    this.octreeMeshLevelsInput.max = String(OCTREE_MESH_LEVELS_LIMIT);
    this.octreeMeshLevelsInput.addEventListener("change", () => {
      const raw = Number(this.octreeMeshLevelsInput.value);
      cb.onOptionsChange({ octreeMeshLevels: raw >= 1 ? Math.min(OCTREE_MESH_LEVELS_LIMIT, Math.round(raw)) : DEFAULT_MESH_OPTIONS.octreeMeshLevels });
    });

    this.meshcadMinAngleInput = this.numberField(form, "Mesh-CAD min angle (°)", DEFAULT_MESH_OPTIONS.meshcadMinAngle);
    this.meshcadMinAngleInput.title =
      "Refine until every triangle's smallest angle is at least this (0-60°); 0 keeps the unrefined mesh. " +
      "A sharp model corner can make the bound unreachable — the status line then reports the faces below it. Only used by engine: Mesh-CAD.";
    this.meshcadMinAngleInput.min = "0";
    this.meshcadMinAngleInput.max = "59.9";
    this.meshcadMinAngleInput.addEventListener("change", () => {
      const raw = Number(this.meshcadMinAngleInput.value);
      cb.onOptionsChange({ meshcadMinAngle: raw > 0 && raw < 60 ? raw : DEFAULT_MESH_OPTIONS.meshcadMinAngle });
    });

    this.meshcadSmoothInput = this.numberField(form, "Mesh-CAD smoothing passes", DEFAULT_MESH_OPTIONS.meshcadSmoothIterations);
    this.meshcadSmoothInput.title = `Passes of guarded smoothing (0-${MESHCAD_SMOOTH_LIMIT}). Only used by engine: Mesh-CAD.`;
    this.meshcadSmoothInput.step = "1";
    this.meshcadSmoothInput.min = "0";
    this.meshcadSmoothInput.max = String(MESHCAD_SMOOTH_LIMIT);
    this.meshcadSmoothInput.addEventListener("change", () => {
      const raw = Number(this.meshcadSmoothInput.value);
      cb.onOptionsChange({ meshcadSmoothIterations: raw >= 1 ? Math.min(MESHCAD_SMOOTH_LIMIT, Math.round(raw)) : DEFAULT_MESH_OPTIONS.meshcadSmoothIterations });
    });

    this.meshcadCurvatureInput = this.numberField(form, "Mesh-CAD curvature deviation (mm)", DEFAULT_MESH_OPTIONS.meshcadCurvatureDeviation);
    this.meshcadCurvatureInput.title =
      "Size each region so a chord sits at most this far from the surface; 0 is off. Smaller is finer on curved faces. Only used by engine: Mesh-CAD.";
    this.meshcadCurvatureInput.min = "0";
    this.meshcadCurvatureInput.addEventListener("change", () => {
      const raw = Number(this.meshcadCurvatureInput.value);
      cb.onOptionsChange({ meshcadCurvatureDeviation: raw > 0 ? raw : DEFAULT_MESH_OPTIONS.meshcadCurvatureDeviation });
    });

    this.meshcadGapsInput = this.numberField(form, "Mesh-CAD cells across gaps", DEFAULT_MESH_OPTIONS.meshcadCellsAcrossGaps);
    this.meshcadGapsInput.title =
      "Size each region so at least this many elements span its local feature size (a wall's thickness, a slot's width); 0 is off. Only used by engine: Mesh-CAD.";
    this.meshcadGapsInput.min = "0";
    this.meshcadGapsInput.addEventListener("change", () => {
      const raw = Number(this.meshcadGapsInput.value);
      cb.onOptionsChange({ meshcadCellsAcrossGaps: raw > 0 ? raw : DEFAULT_MESH_OPTIONS.meshcadCellsAcrossGaps });
    });

    this.meshcadGradingInput = this.numberField(form, "Mesh-CAD grading", DEFAULT_MESH_OPTIONS.meshcadGrading);
    this.meshcadGradingInput.title =
      "Largest size growth between neighbours, |grad h| ≤ grading − 1: 0 is the default 1.5, otherwise above 1. Acts only with curvature deviation or cells across gaps. Only used by engine: Mesh-CAD.";
    this.meshcadGradingInput.min = "0";
    this.meshcadGradingInput.addEventListener("change", () => {
      const raw = Number(this.meshcadGradingInput.value);
      cb.onOptionsChange({ meshcadGrading: raw > 1 ? raw : DEFAULT_MESH_OPTIONS.meshcadGrading });
    });

    // Prism layers (meshio++ 3-D boundaryLayer) — NOT the Part's Gmsh 2-D boundary layer. Mesh-CAD only.
    this.prismEnabledCheckbox = this.checkboxField(
      form,
      "Prism layers",
      "Grow wedge layers inward over the Mesh-CAD surface (meshio++ boundaryLayer) and fill the remaining interior behind the cap with tetrahedra. The mesh dimension becomes 3. Only used by engine: Mesh-CAD."
    );
    this.prismHeightInput = this.numberField(form, "Prism first height (mm)", DEFAULT_PRISM_LAYERS.firstHeight);
    this.prismHeightInput.title = "Thickness of the first layer. Total = first · (growth^layers − 1) / (growth − 1).";
    this.prismHeightInput.min = "0";
    this.prismLayersInput = this.numberField(form, "Prism layers", DEFAULT_PRISM_LAYERS.numLayers);
    this.prismLayersInput.step = "1";
    this.prismLayersInput.min = "1";
    this.prismLayersInput.max = String(PRISM_LAYERS_LIMIT);
    this.prismGrowthInput = this.numberField(form, "Prism growth ratio", DEFAULT_PRISM_LAYERS.growth);
    this.prismGrowthInput.min = "1";
    this.prismGrowthInput.max = "10";
    const emitPrism = (): void => {
      if (!this.prismEnabledCheckbox.checked) {
        cb.onOptionsChange({ prismLayers: undefined });
        return;
      }
      const next = validateMeshPrismLayers({
        firstHeight: Number(this.prismHeightInput.value),
        numLayers: Number(this.prismLayersInput.value),
        growth: Number(this.prismGrowthInput.value),
      });
      // An invalid field reverts to the last stored request via the next sync, never persists half a request.
      cb.onOptionsChange({ prismLayers: next ?? { ...DEFAULT_PRISM_LAYERS } });
    };
    for (const el of [this.prismEnabledCheckbox, this.prismHeightInput, this.prismLayersInput, this.prismGrowthInput]) {
      el.addEventListener("change", emitPrism);
    }
    this.clearLayersFit = () => cb.onClearLayersFit();
    this.layersFitButton = document.createElement("button");
    this.layersFitButton.type = "button";
    this.layersFitButton.className = "meshing-reset";
    this.layersFitButton.textContent = "Check the layers fit";
    this.layersFitButton.title = "Compare the layers' total height with half the thickness measured from the surface.";
    this.layersFitText = document.createElement("div");
    this.layersFitText.className = "meshing-note";
    this.layersFitText.setAttribute("role", "status");
    this.layersFitButton.addEventListener("click", () => {
      const layers = validateMeshPrismLayers({
        firstHeight: Number(this.prismHeightInput.value),
        numLayers: Number(this.prismLayersInput.value),
        growth: Number(this.prismGrowthInput.value),
      });
      if (!layers) return;
      this.layersFitText.textContent = "Measuring…";
      cb.onCheckLayersFit(prismTotalHeight(layers));
    });
    this.layersFitClear = document.createElement("button");
    this.layersFitClear.type = "button";
    this.layersFitClear.className = "meshing-reset";
    this.layersFitClear.textContent = "Clear the marking";
    this.layersFitClear.hidden = true;
    this.layersFitClear.addEventListener("click", () => {
      this.layersFitClear.hidden = true;
      cb.onClearLayersFit();
    });
    form.append(this.layersFitButton, this.layersFitText, this.layersFitClear);

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "meshing-reset";
    resetBtn.textContent = "Reset to defaults";
    resetBtn.title = "Restore every meshing option to its default value.";
    resetBtn.addEventListener("click", () => {
      // A full options object passed as a patch resets every field. Re-seed
      // sizeMax from the model's bbox instead of leaving the "unbounded"
      // sentinel, so the slider stays usable right after a reset.
      const patch: MeshOptions = { ...DEFAULT_MESH_OPTIONS };
      if (this.extents) patch.sizeMax = defaultTargetSize(this.extents.diagonal);
      cb.onOptionsChange(patch);
    });
    form.appendChild(resetBtn);

    advSection.appendChild(form);
    this.body.appendChild(advSection);

    // ── Refinement sweep (collapsed by default) — the interactive half of
    // `compare_mesh_refinement`: mesh the same geometry at several sizes and
    // compare cost vs quality before choosing one. Never writes options. ──
    const sweepSection = this.foldedSection("Refinement sweep", "Mesh at several sizes and compare nodes, elements, time and quality");
    sweepSection.id = "meshing-sweep";
    const sweepForm = document.createElement("div");
    sweepForm.className = "meshing-form meshing-section-body";
    const sizesRow = document.createElement("label");
    sizesRow.className = "ui-field";
    const sizesLabel = document.createElement("span");
    sizesLabel.className = "meshing-label";
    sizesLabel.textContent = "Sizes (mm)";
    sizesRow.appendChild(sizesLabel);
    this.sweepSizes = document.createElement("input");
    this.sweepSizes.type = "text";
    this.sweepSizes.id = "meshing-sweep-sizes";
    this.sweepSizes.className = "meshing-num";
    this.sweepSizes.placeholder = "e.g. 4, 2, 1";
    this.sweepSizes.title = "Up to 8 mesh sizes in mm, separated by commas or spaces";
    sizesRow.appendChild(this.sweepSizes);
    sweepForm.appendChild(sizesRow);
    const writeRow = document.createElement("label");
    writeRow.className = "ui-field";
    this.sweepWrite = document.createElement("input");
    this.sweepWrite.type = "checkbox";
    this.sweepWrite.id = "meshing-sweep-write";
    writeRow.appendChild(this.sweepWrite);
    const writeLabel = document.createElement("span");
    writeLabel.textContent = "Write each mesh (.msh) to a folder";
    writeRow.appendChild(writeLabel);
    sweepForm.appendChild(writeRow);
    const sweepBtns = document.createElement("div");
    sweepBtns.className = "ui-field";
    this.sweepRun = document.createElement("button");
    this.sweepRun.type = "button";
    this.sweepRun.id = "meshing-sweep-run";
    this.sweepRun.className = "ui-button";
    this.sweepRun.textContent = "Run sweep";
    this.sweepRun.addEventListener("click", () => {
      let sizes: number[];
      try {
        sizes = parseSweepSizes(this.sweepSizes.value);
      } catch (err) {
        this.renderSweepStatus((err as Error).message, true);
        return;
      }
      this.sweepRun.disabled = true;
      this.renderSweepStatus(`Meshing at ${sizes.length} size${sizes.length === 1 ? "" : "s"}…`, false);
      cb.onSweep(sizes, this.sweepWrite.checked);
    });
    sweepBtns.appendChild(this.sweepRun);
    // The sweep's own Cancel (roadmap "Cancel a mesh refinement sweep mid-run",
    // closed). It posts the SAME `meshingCancel` message the toolbar's Cancel
    // uses, carrying this sweep's request id, so the host aborts this job's
    // controller and kills its kernel call. It is deliberately NOT wired
    // through `setBusy`, which would also disable Generate/Export for the
    // sweep's duration — a behaviour change beyond making a sweep cancellable.
    this.sweepCancel = document.createElement("button");
    this.sweepCancel.type = "button";
    this.sweepCancel.id = "meshing-sweep-cancel";
    this.sweepCancel.className = "meshing-reset";
    this.sweepCancel.textContent = "Cancel";
    this.sweepCancel.title = "Stop the sweep after the current run; completed runs are kept";
    this.sweepCancel.disabled = true;
    this.sweepCancel.addEventListener("click", () => {
      const requestId = this.sweepRequestId;
      if (!requestId) return;
      this.sweepCancel.disabled = true;
      this.renderSweepStatus("Cancelling sweep…", false);
      cb.onCancel?.(requestId);
    });
    sweepBtns.appendChild(this.sweepCancel);
    this.sweepCopy = document.createElement("button");
    this.sweepCopy.type = "button";
    this.sweepCopy.id = "meshing-sweep-copy";
    this.sweepCopy.className = "meshing-reset";
    this.sweepCopy.textContent = "Copy TSV";
    this.sweepCopy.disabled = true;
    this.sweepCopy.title = "Copy the rows as tab-separated text (the same TSV compare_mesh_refinement returns)";
    this.sweepCopy.addEventListener("click", () => cb.onSweepCopy(sweepTsv(this.lastSweepRuns)));
    sweepBtns.appendChild(this.sweepCopy);
    sweepForm.appendChild(sweepBtns);
    this.sweepStatus = document.createElement("div");
    this.sweepStatus.className = "meshing-status";
    this.sweepStatus.id = "meshing-sweep-status";
    sweepForm.appendChild(this.sweepStatus);
    this.sweepTable = document.createElement("div");
    this.sweepTable.id = "meshing-sweep-table";
    sweepForm.appendChild(this.sweepTable);
    this.sweepNote = document.createElement("div");
    this.sweepNote.id = "meshing-sweep-note";
    this.sweepNote.className = "meshing-sweep-note";
    this.sweepNote.hidden = true;
    sweepForm.appendChild(this.sweepNote);
    sweepSection.appendChild(sweepForm);
    this.body.appendChild(sweepSection);

    // ── Mesh ops (meshio++ sources only — hidden otherwise) ──
    // One declarative operation per Run (clean/decimate/smooth/subdivide/
    // refine/agglomerate/convertCells), mirroring `transform_mesh`'s own op
    // family but as single interactive steps: the host runs it via the same
    // `runMeshioOps` pipeline entry and writes a NEW file (the export model —
    // the source is never modified), reporting per-step applied/skipped.
    this.meshOpsSection = document.createElement("div");
    this.meshOpsSection.className = "meshing-section";
    this.meshOpsSection.id = "meshing-meshops";
    this.meshOpsSection.hidden = true;
    const opsHeader = document.createElement("div");
    opsHeader.className = "meshing-section-title";
    opsHeader.textContent = "Mesh ops";
    opsHeader.title = "Clean, decimate, smooth or convert the imported mesh (meshio++ sources only) — writes a new file";
    this.meshOpsSection.appendChild(opsHeader);
    const opsForm = document.createElement("div");
    opsForm.className = "meshing-form";
    this.meshOpsSelect = this.select(
      opsForm,
      "Operation",
      MESHIO_OP_IDS.map((id) => [id, MESHIO_OP_LABELS[id]])
    );
    this.meshOpsRatio = this.numberField(opsForm, "Keep ratio", 0.5);
    this.meshOpsRatio.title = "Decimate: fraction of faces to KEEP, in (0, 1]";
    this.meshOpsRatio.step = "0.05";
    this.meshOpsRatio.max = "1";
    this.meshOpsMethod = this.select(opsForm, "Method", [
      ["taubin", "Taubin (shrink-free)"],
      ["laplacian", "Laplacian"],
    ]);
    this.meshOpsIterations = this.numberField(opsForm, "Iterations", 1);
    this.meshOpsIterations.min = "1";
    this.meshOpsIterations.step = "1";
    this.meshOpsLevels = this.numberField(opsForm, "Levels", 1);
    this.meshOpsLevels.min = "1";
    this.meshOpsLevels.step = "1";
    this.meshOpsTargetGroupSize = this.numberField(opsForm, "Group size", 4);
    this.meshOpsTargetGroupSize.min = "1";
    this.meshOpsTargetGroupSize.step = "1";
    this.meshOpsMode = this.select(opsForm, "Mode", [
      ["simplexify", "simplexify (quads/hexes → triangles/tets)"],
      ["linearize", "linearize (higher-order → linear)"],
      ["elevate", "elevate (linear → higher-order)"],
    ]);
    this.meshOpsObjective = this.select(opsForm, "Objective", [
      ["worst", "worst dihedral (never lowers it)"],
      ["energy", "ODT energy"],
    ]);
    this.meshOpsHsiz = this.numberField(opsForm, "Target size", 1);
    this.meshOpsHsiz.title = "MMG adapt: constant target edge length, in source units";
    this.meshOpsHsiz.min = "0";
    this.meshOpsHausd = this.numberField(opsForm, "Hausdorff", 0.05);
    this.meshOpsHausd.title = "MMG: Hausdorff bound of the boundary approximation, in source units";
    this.meshOpsHausd.min = "0";
    this.meshOpsLevelSet = this.textField(opsForm, "Level set", "");
    this.meshOpsLevelSet.title = "Name of the point-data array holding the level set";
    this.meshOpsIsovalue = this.numberField(opsForm, "Isovalue", 0);
    const extra = this.meshOpsExtra;
    extra.arrays = this.textField(opsForm, "Array(s)", "");
    extra.arrays.title = "Point-data array name(s), comma-separated. Metric: 6-component arrays; Morph: the 3-component displacement; Components: vector/tensor arrays to rewrite (optional)";
    extra.sources = this.textField(opsForm, "Source points", "0");
    extra.sources.title = "Geodesic distance: comma-separated 0-based point ids";
    extra.neighbours = this.numberField(opsForm, "Neighbours", 0);
    extra.neighbours.title = "Normals: points in each fitted neighbourhood (0 = default)";
    extra.k = this.numberField(opsForm, "k", 0);
    extra.k.title = "Reconstruct: nearest tangent planes blended per lattice node (0 = default; 1 is Hoppe's field)";
    extra.cellSize = this.numberField(opsForm, "Cell size", 0);
    extra.cellSize.title = "Reconstruct: lattice cell size in source units (0 = automatic)";
    extra.maxDistance = this.numberField(opsForm, "Reach", 0);
    extra.maxDistance.title = "Reconstruct: lattice nodes farther than this from a sample are undefined, which keeps an open scan open (0 = automatic)";
    extra.numModes = this.numberField(opsForm, "Modes", 6);
    extra.numModes.title = "Eigenmodes: how many of the lowest modes to compute";
    extra.numModes.step = "1";
    extra.targetVertices = this.numberField(opsForm, "Target points", 0);
    extra.targetVertices.title = "Metric: normalise the metric to about this many vertices (0 = keep its scale)";
    extra.targetVertices.step = "1";
    extra.hmin = this.numberField(opsForm, "Min size", 0);
    extra.hmin.title = "Metric: smallest edge length, source units (0 = none)";
    extra.hmax = this.numberField(opsForm, "Max size", 0);
    extra.hmax.title = "Metric: largest edge length, source units (0 = none)";
    extra.system = this.select(opsForm, "System", [["cylindrical", "cylindrical (r, θ, z)"], ["spherical", "spherical (r, θ, φ)"]]);
    extra.axis = this.textField(opsForm, "Axis", "0,0,1");
    extra.axis.title = "Components: the symmetry axis, three comma-separated numbers";
    extra.orientation = this.select(opsForm, "Orientation", [["consistent", "consistent (spanning tree)"], ["none", "none"]]);
    extra.dimension = this.select(opsForm, "Hull in", [["0", "decide from the points"], ["3", "3-D"], ["2", "2-D (x, y)"]]);
    // meshio++ 20 rows
    extra.region = this.textField(opsForm, "Region", "");
    extra.region.title = "Restrict to this named cell region (empty = the whole mesh)";
    extra.minCells = this.numberField(opsForm, "Min cells", 0);
    extra.minCells.title = "Islands: remove components with fewer cells than this (0 = off)";
    extra.minCells.step = "1";
    extra.minDiagonal = this.numberField(opsForm, "Min diagonal", 0);
    extra.minDiagonal.title = "Islands: remove components whose bounding-box diagonal is below this fraction of the whole mesh's (0 = off)";
    extra.dryRun = this.select(opsForm, "Islands", [["remove", "remove them"], ["mark", "only mark (cell data islands:removed)"]]);
    extra.distance = this.numberField(opsForm, "Distance", 1);
    extra.distance.title = "Offset: signed distance along the normals (positive outward); Thicken / Hollow: the wall thickness (positive). Source units";
    extra.smoothIterations = this.numberField(opsForm, "Smoothing", 0);
    extra.smoothIterations.title = "Smoothing passes of the offset directions (0 = none)";
    extra.smoothIterations.step = "1";
    extra.side = this.select(opsForm, "Grow", [["inward", "inward"], ["outward", "outward"], ["both", "both sides"]]);
    extra.origin = this.textField(opsForm, "Plane point", "0,0,0");
    extra.origin.title = "Clip: a point on the cutting plane, three comma-separated numbers";
    extra.normal = this.textField(opsForm, "Normal", "0,0,1");
    extra.normal.title = "Clip: the plane normal; Silhouette: the view direction. Three comma-separated numbers, not all zero";
    extra.keepBelow = this.select(opsForm, "Keep", [["true", "the side the normal points away from"], ["false", "the side it points to"]]);
    extra.clearance = this.numberField(opsForm, "Clearance", 0);
    extra.clearance.title = "Silhouette: offset the outline by this (positive grows it)";
    extra.extrude = this.select(opsForm, "Result", [["false", "outline lines"], ["true", "closed prism surface"]]);
    extra.probe = this.select(opsForm, "Probe", [["ray", "ray (along the normal)"], ["sphere", "inscribed sphere"], ["cone", "cone of rays"]]);
    extra.coneAngle = this.numberField(opsForm, "Cone angle", 0);
    extra.coneAngle.title = "Thickness cone probe: half-angle in degrees (0 = default)";
    extra.rayMax = this.numberField(opsForm, "Longest ray", 0);
    extra.rayMax.title = "Thickness: the longest ray in source units (0 = automatic)";
    extra.field = this.textField(opsForm, "Field", "deviation:distance");
    extra.field.title = "Colorize / Exaggerate: the point or cell data array to read";
    extra.cmap = this.textField(opsForm, "Colormap", "viridis");
    extra.cmap.title = "Colorize: a colormap name (viridis, plasma, coolwarm, ...)";
    extra.scale = this.numberField(opsForm, "Scale", 10);
    extra.scale.title = "Exaggerate: displacement per unit of deviation";
    // meshio++ 21 point-cloud / surface cleanup rows
    extra.statisticalK = this.numberField(opsForm, "Outlier k", 0);
    extra.statisticalK.title = "Filter points: statistical outlier step, neighbour count (0 = off)";
    extra.statisticalK.step = "1";
    extra.stdRatio = this.numberField(opsForm, "Std ratio", 0);
    extra.stdRatio.title = "Filter points: standard deviations above the mean distance for the statistical step (0 = upstream default)";
    extra.radius = this.numberField(opsForm, "Radius outlier", 0);
    extra.radius.title = "Filter points: radius outlier step, neighbourhood radius in source units (0 = off)";
    extra.minNeighbors = this.numberField(opsForm, "Min neighbors", 0);
    extra.minNeighbors.title = "Filter points: points with fewer neighbours inside the radius are outliers (0 = upstream default)";
    extra.minNeighbors.step = "1";
    extra.voxelSize = this.numberField(opsForm, "Voxel size", 0);
    extra.voxelSize.title = "Filter points: voxel thinning cell size in source units (0 = off)";
    extra.minDistance = this.numberField(opsForm, "Poisson min", 0);
    extra.minDistance.title = "Filter points: Poisson-disk thinning minimum spacing in source units (0 = off)";
    extra.voxelMode = this.select(opsForm, "Voxel pick", [["nearest", "nearest real point to the cell mean"], ["average", "average the cell's points"]]);
    extra.count = this.numberField(opsForm, "Points to keep", 100);
    extra.count.title = "Subsample points: exact number of points to select";
    extra.count.min = "1";
    extra.count.step = "1";
    extra.subsampleMethod = this.select(opsForm, "Sampling", [["farthest", "farthest-point (max spread)"], ["grid", "grid lattice"], ["random", "random"]]);
    extra.seed = this.textField(opsForm, "Seed", "");
    extra.seed.title = "Subsample random: seed (empty = upstream default)";
    extra.recordIds = this.select(opsForm, "Point ids", [["false", "no"], ["true", "store budget:original_point_id"]]);
    extra.denoiseMethod = this.select(opsForm, "Denoise method", [["bilateral", "bilateral"], ["guided", "guided"]]);
    extra.normalIterations = this.numberField(opsForm, "Normal iterations", 0);
    extra.normalIterations.title = "Denoise surface: normal-estimation passes (0 = upstream default)";
    extra.normalIterations.step = "1";
    extra.vertexIterations = this.numberField(opsForm, "Vertex iterations", 0);
    extra.vertexIterations.title = "Denoise surface: vertex-update passes (0 = upstream default)";
    extra.vertexIterations.step = "1";
    extra.fixBoundary = this.select(opsForm, "Boundary points", [["true", "fix boundary points"], ["false", "let boundary move"]]);
    extra.fixBoundary.title = "Denoise surface: keep boundary vertices fixed";
    extra.guardFoldover = this.select(opsForm, "Fold-over guard", [["true", "skip fold-over moves"], ["false", "allow fold-over"]]);
    extra.guardFoldover.title = "Denoise surface: skip a vertex update that would invert a triangle";
    // meshio++ surface repair rows (each defaults to upstream's own default)
    const triState: Array<[string, string]> = [["default", "upstream default"], ["true", "yes"], ["false", "no"]];
    extra.fixOrientation = this.select(opsForm, "Fix winding", triState);
    extra.fixOrientation.title = "Repair: orient cells by the topological half-edge rule per component";
    extra.orientOutward = this.select(opsForm, "Orient closed outward", triState);
    extra.orientOutward.title = "Repair: orient closed components outward";
    extra.fillHoles = this.select(opsForm, "Fill holes", triState);
    extra.fillHoles.title = "Repair: fan-fill boundary loops up to the edge limit";
    extra.splitNonManifold = this.select(opsForm, "Split bowties", triState);
    extra.splitNonManifold.title = "Repair: split vertices where two surface sheets touch at a point";
    extra.maxHoleEdges = this.numberField(opsForm, "Hole edge limit", 0);
    extra.maxHoleEdges.title = "Repair: only fill boundary loops with at most this many edges (0 = upstream default)";
    extra.maxHoleEdges.min = "0";
    extra.maxHoleEdges.step = "1";
    extra.weldTolerance = this.numberField(opsForm, "Weld tolerance", 0);
    extra.weldTolerance.title = "Repair: weld coincident vertices within this distance in source units (0 = upstream default)";
    extra.weldTolerance.min = "0";
    extra.fillStyle = this.select(opsForm, "Hole fill style", [["default", "upstream default"], ["fan", "fan"], ["flat", "flat"], ["curved", "curved"]]);
    extra.fillStyle.title = "Repair: how filled hole triangles are shaped";
    extra.recordProvenance = this.select(opsForm, "Record provenance", triState);
    extra.recordProvenance.title = "Repair: tag repaired cells in cell data";
    // meshio++ 21 field smoothing / skeleton / deformation rows
    extra.smoothOutput = this.textField(opsForm, "Output array", "");
    extra.smoothOutput.title = "Smooth field: output point-data array name (empty = upstream default)";
    extra.smoothLength = this.numberField(opsForm, "Smooth length", 0);
    extra.smoothLength.title = "Smooth field: smoothing length scale in source units (0 = upstream default)";
    extra.smoothLength.min = "0";
    extra.smoothTolerance = this.numberField(opsForm, "Smooth tolerance", 0);
    extra.smoothTolerance.title = "Smooth field: convergence tolerance (0 = upstream default)";
    extra.smoothTolerance.min = "0";
    extra.smoothIterations = this.numberField(opsForm, "Smooth iterations", 0);
    extra.smoothIterations.title = "Smooth field: maximum iterations (0 = upstream default)";
    extra.smoothIterations.min = "1";
    extra.smoothIterations.step = "1";
    extra.skeletonIterations = this.numberField(opsForm, "Skeleton iterations", 0);
    extra.skeletonIterations.title = "Skeleton: contraction iterations (0 = upstream default)";
    extra.skeletonIterations.min = "1";
    extra.skeletonIterations.step = "1";
    extra.contractionWeight = this.numberField(opsForm, "Contraction weight", 0);
    extra.contractionWeight.title = "Skeleton: contraction weight (0 = upstream default)";
    extra.contractionWeight.min = "0";
    extra.attractionWeight = this.numberField(opsForm, "Attraction weight", 0);
    extra.attractionWeight.title = "Skeleton: attraction weight (0 = upstream default)";
    extra.attractionWeight.min = "0";
    extra.volumeTolerance = this.numberField(opsForm, "Volume tolerance", 0);
    extra.volumeTolerance.title = "Skeleton: volume tolerance (0 = upstream default)";
    extra.volumeTolerance.min = "0";
    extra.mergeTolerance = this.numberField(opsForm, "Merge tolerance", 0);
    extra.mergeTolerance.title = "Skeleton: merge tolerance (0 = upstream default)";
    extra.mergeTolerance.min = "0";
    extra.recenter = this.select(opsForm, "Recenter skeleton", triState);
    extra.recenter.title = "Skeleton: recenter nodes onto the surface";
    extra.gridDims = this.textField(opsForm, "FFD grid", "2,2,2");
    extra.gridDims.title = "FFD: control grid dimensions nx,ny,nz, comma-separated integers";
    extra.degrees = this.textField(opsForm, "FFD degrees", "");
    extra.degrees.title = "FFD: optional polynomial degrees dx,dy,dz (empty = cubic/default)";
    extra.displacements = this.textField(opsForm, "Displacements", "");
    extra.displacements.title = "FFD/RBF: flat x,y,z displacement per control point, comma-separated numbers (3 per point)";
    extra.controlPoints = this.textField(opsForm, "RBF control points", "");
    extra.controlPoints.title = "RBF: flat x,y,z control-point positions, comma-separated numbers (3 per point)";
    extra.kernel = this.textField(opsForm, "RBF kernel", "");
    extra.kernel.title = "RBF: kernel name (empty = upstream default)";
    extra.polynomial = this.select(opsForm, "Polynomial term", triState);
    extra.polynomial.title = "RBF: include a linear polynomial term";
    extra.rbfRadius = this.numberField(opsForm, "RBF radius", 0);
    extra.rbfRadius.title = "RBF: local support radius in source units (0 = global/default)";
    extra.rbfRadius.min = "0";
    extra.regularization = this.numberField(opsForm, "Regularization", 0);
    extra.regularization.title = "RBF: smoothing regularization (0 = upstream default)";
    extra.regularization.min = "0";
    const opsRunRow = document.createElement("div");
    opsRunRow.className = "ui-field";
    this.meshOpsRun = document.createElement("button");
    this.meshOpsRun.type = "button";
    this.meshOpsRun.id = "meshing-ops-run";
    this.meshOpsRun.className = "ui-button";
    this.meshOpsRun.textContent = "Run op…";
    this.meshOpsRun.title = "Run the selected operation — prompts for a save location for the result";
    this.meshOpsRun.addEventListener("click", () => {
      const op = this.meshOpsSelect.value as MeshioOpId;
      const spec: MeshioOpSpec = { op };
      if (op === "decimate") {
        const ratio = Number(this.meshOpsRatio.value);
        if (!(ratio > 0 && ratio <= 1)) {
          this.renderMeshOpsStatus("Keep ratio must be in (0, 1].", true);
          return;
        }
        spec.ratio = ratio;
      } else if (op === "smooth") {
        spec.method = this.meshOpsMethod.value;
        spec.iterations = Math.max(1, Math.floor(Number(this.meshOpsIterations.value) || 1));
      } else if (op === "refine") {
        spec.levels = Math.max(1, Math.floor(Number(this.meshOpsLevels.value) || 1));
      } else if (op === "agglomerate") {
        spec.targetGroupSize = Math.max(1, Math.floor(Number(this.meshOpsTargetGroupSize.value) || 4));
      } else if (op === "convertCells") {
        spec.mode = this.meshOpsMode.value;
      } else if (op === "optimizeVolume") {
        spec.iterations = Math.max(1, Math.floor(Number(this.meshOpsIterations.value) || 5));
        spec.objective = this.meshOpsObjective.value;
      } else if (op === "adapt") {
        const hsiz = Number(this.meshOpsHsiz.value);
        const hausd = Number(this.meshOpsHausd.value);
        if (!(hsiz > 0) || !(hausd > 0)) {
          this.renderMeshOpsStatus("Target size and Hausdorff bound must be positive.", true);
          return;
        }
        spec.hsiz = hsiz;
        spec.hausd = hausd;
      } else if (op === "adaptVolume") {
        const hausd = Number(this.meshOpsHausd.value);
        if (!(hausd > 0)) {
          this.renderMeshOpsStatus("The Hausdorff bound must be positive.", true);
          return;
        }
        spec.hausd = hausd;
        const iterations = Number(this.meshOpsIterations.value);
        if (iterations > 0) spec.maxIterations = Math.max(1, Math.floor(iterations));
      } else if (op === "discretizeLevelset") {
        const name = this.meshOpsLevelSet.value.trim();
        if (!name) {
          this.renderMeshOpsStatus("Enter the point-data array that holds the level set.", true);
          return;
        }
        spec.levelSet = name;
        spec.isovalue = Number(this.meshOpsIsovalue.value) || 0;
      } else if (MESHIO_18_1_OPS.has(op)) {
        const problem = this.buildExtraSpec(op, spec);
        if (problem) {
          this.renderMeshOpsStatus(problem, true);
          return;
        }
      }
      this.renderMeshOpsStatus("Running…", false);
      this.meshOpsRun.disabled = true;
      cb.onMeshOps([spec]);
    });
    opsRunRow.appendChild(this.meshOpsRun);
    opsForm.appendChild(opsRunRow);
    this.meshOpsStatus = document.createElement("div");
    this.meshOpsStatus.className = "meshing-status";
    this.meshOpsStatus.id = "meshing-ops-status";
    opsForm.appendChild(this.meshOpsStatus);
    this.meshOpsSection.appendChild(opsForm);
    this.body.appendChild(this.meshOpsSection);

    // ── Remesh (collapsed by default): a tool for experts, out of the way of the everyday path. ──
    const mmgSection = this.foldedSection("Remesh (MMG)", "Advanced: rebuild a mesh that already exists, with its own size and shape limits");
    mmgSection.id = "meshing-remesh";
    const mmgForm = document.createElement("div");
    mmgForm.className = "meshing-form meshing-section-body";
    this.remeshSource = this.select(mmgForm, "Input", [["generated", "Generate with current settings"], ["file", "Original FE mesh file"]]);
    this.remeshSource.id = "meshing-remesh-source";
    const hausd = this.numberField(mmgForm, "Hausd (bbox fraction)", 0.005);
    hausd.id = "meshing-remesh-hausd";
    hausd.step = "0.001";
    const hmin = this.numberField(mmgForm, "Min edge (optional)", 0);
    hmin.id = "meshing-remesh-hmin";
    hmin.value = "";
    const hmax = this.numberField(mmgForm, "Max edge (optional)", 0);
    hmax.id = "meshing-remesh-hmax";
    hmax.value = "";
    const hgrad = this.numberField(mmgForm, "Gradation", 1.3);
    hgrad.id = "meshing-remesh-hgrad";
    this.remeshAdaptField = this.select(mmgForm, "Adapt to field", [[ADAPT_NONE, "None (uniform)"]]);
    this.remeshAdaptField.id = "meshing-remesh-adapt-field";
    this.remeshAdaptField.title = "Original FE mesh file with linear tetrahedra: refine where the chosen scalar point field varies (its ZZ error indicator) and carry that field to the new mesh conservatively. Other data arrays are dropped.";
    const adaptStrength = this.numberField(mmgForm, "Adapt strength", 6);
    adaptStrength.id = "meshing-remesh-adapt-strength";
    adaptStrength.min = "0.1";
    const anisoLabel = document.createElement("label");
    anisoLabel.className = "meshing-check";
    const anisoEnabled = document.createElement("input");
    anisoEnabled.type = "checkbox";
    anisoEnabled.id = "meshing-remesh-aniso";
    anisoLabel.appendChild(anisoEnabled);
    anisoLabel.appendChild(document.createTextNode(" Anisotropic metric"));
    anisoLabel.title = "Apply a uniform 3×3 anisotropic metric tensor along (dir1, dir2, dir1×dir2). Cannot be combined with Adapt to field.";
    mmgForm.appendChild(anisoLabel);
    const anisoBox = document.createElement("div");
    anisoBox.id = "meshing-remesh-aniso-fields";
    anisoBox.hidden = true;
    const textRow = (id: string, label: string, def: string): HTMLInputElement => {
      const row = document.createElement("label");
      row.className = "meshing-field";
      const sp = document.createElement("span");
      sp.textContent = label;
      const inp = document.createElement("input");
      inp.id = id;
      inp.type = "text";
      inp.value = def;
      row.append(sp, inp);
      anisoBox.appendChild(row);
      return inp;
    };
    const anisoDir1 = textRow("meshing-remesh-dir1", "Dir 1 (x,y,z)", "1,0,0");
    const anisoDir2 = textRow("meshing-remesh-dir2", "Dir 2 (x,y,z)", "0,1,0");
    const anisoH1 = this.numberField(anisoBox, "Target h1", 5);
    anisoH1.id = "meshing-remesh-h1";
    const anisoH2 = this.numberField(anisoBox, "Target h2", 1);
    anisoH2.id = "meshing-remesh-h2";
    const anisoH3 = this.numberField(anisoBox, "Target h3", 1);
    anisoH3.id = "meshing-remesh-h3";
    anisoEnabled.addEventListener("change", () => { anisoBox.hidden = !anisoEnabled.checked; });
    mmgForm.appendChild(anisoBox);
    const parseVec3 = (raw: string, name: string): [number, number, number] => {
      const parts = raw.split(",").map((s) => Number(s.trim()));
      if (parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) {
        throw new Error(`MMG anisotropic ${name} must be three comma-separated numbers.`);
      }
      return [parts[0], parts[1], parts[2]];
    };
    this.remeshRun = document.createElement("button");
    this.remeshRun.id = "meshing-remesh-run";
    this.remeshRun.type = "button";
    this.remeshRun.textContent = "Remesh (MMG)…";
    this.remeshRun.title = "Linear triangles/tetrahedra only; writes a new MED file with named regions. Fields are dropped. No quality-improvement guarantee.";
    this.remeshRun.addEventListener("click", () => {
      try {
        const anisotropic = anisoEnabled.checked
          ? {
              dir1: parseVec3(anisoDir1.value, "dir1"),
              dir2: parseVec3(anisoDir2.value, "dir2"),
              h1: Number(anisoH1.value),
              h2: Number(anisoH2.value),
              h3: Number(anisoH3.value),
            }
          : undefined;
        const options = validateMmgOptions({ hausd: Number(hausd.value), hgrad: Number(hgrad.value),
          ...(hmin.value.trim() ? { hmin: Number(hmin.value) } : {}), ...(hmax.value.trim() ? { hmax: Number(hmax.value) } : {}),
          ...(this.remeshAdaptField.value !== ADAPT_NONE ? { adaptField: this.remeshAdaptField.value, adaptStrength: Number(adaptStrength.value) } : {}),
          ...(anisotropic ? { anisotropic } : {}) });
        if (options.adaptField && this.remeshSource.value !== "file") throw new Error("Adapting to a field needs the original FE mesh file as input.");
        this.remeshRun.disabled = true;
        this.renderRemeshStatus("Remeshing… (Cancel in the FE toolbar)");
        cb.onRemesh(this.remeshSource.value as "file" | "generated", options);
      } catch (error) { this.renderRemeshStatus((error as Error).message, true); }
    });
    mmgForm.appendChild(this.remeshRun);
    this.remeshStatus = document.createElement("div");
    this.remeshStatus.id = "meshing-remesh-status";
    this.remeshStatus.className = "meshing-status";
    mmgForm.appendChild(this.remeshStatus);
    mmgSection.appendChild(mmgForm);
    this.body.appendChild(mmgSection);

    // ── Export row (format · unit · Export) — LAST in the body. It acts on the
    // result of every option above it (Part sizes, Advanced settings), so it
    // closes the panel the way the design mockup has it, rather than sitting
    // between the options and their advanced half. ──
    if (exportRow) this.body.appendChild(exportRow);
    this.meshOpsSelect.addEventListener("change", () => this.syncMeshOpsParams());
    this.syncMeshOpsParams();
  }

  /**
   * Rebuilds the "Saved presets" picker from the host-posted library —
   * called on `ready` hydration and after every preset save/delete (the
   * `renderParts` precedent: full rebuild, host owns the data). Keeps the
   * current selection when it still exists.
   */
  renderPresets(presets: MeshPresetSummary[]): void {
    this.presets = presets;
    const current = this.presetSelect.value;
    this.presetSelect.textContent = "";
    if (presets.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No saved presets";
      this.presetSelect.appendChild(opt);
    }
    for (const p of presets) {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = p.readOnly ? `${p.name} (built-in)` : p.name;
      opt.title = `${p.description ?? p.name} — sizes in ${p.unit}, engine ${p.engine}`;
      this.presetSelect.appendChild(opt);
    }
    if (presets.some((p) => p.name === current)) this.presetSelect.value = current;
    this.syncPresetButtons();
  }

  /** Apply/Delete enable only with a real selection; Delete hides entirely
   * for a bundled starter (read-only) rather than disabling in place. */
  private syncPresetButtons(): void {
    const selected = this.presets.find((p) => p.name === this.presetSelect.value);
    this.presetApplyBtn.disabled = !selected;
    this.presetDeleteBtn.disabled = !selected;
    this.presetDeleteBtn.hidden = !selected || selected.readOnly === true;
  }

  /** Rebuilds the form controls to reflect `options`, and the stats/error readout. */
  render(options: MeshOptions, status?: MeshingStats | MeshingError): void {
    this.lastOptions = options;
    this.engineSelect.value = options.engine;
    this.dimensionSelect.value = String(options.dimension);
    this.sizeMinInput.value = String(options.sizeMin);
    // Never display the raw 1e+22 sentinel — show an empty "auto" field until
    // a real (user-set or bbox-seeded) size exists.
    this.sizeMaxInput.value = options.sizeMax === SIZE_MAX_SENTINEL ? "" : String(options.sizeMax);
    this.setSelectValue(this.algorithm2DSelect, options.algorithm2D);
    this.setSelectValue(this.algorithm3DSelect, options.algorithm3D);
    this.elementOrderSelect.value = String(options.elementOrder);
    // Hex-Dominant is 3D-only (gmshShapeOptions degrades it to plain simplex
    // options outside 3D — never invalid, just meaningless — so disabling the
    // option is a UX nicety, not a correctness requirement).
    const hexDominantOpt = this.elementShapeSelect.querySelector<HTMLOptionElement>('option[value="hexDominant"]');
    if (hexDominantOpt) hexDominantOpt.disabled = options.dimension !== 3;
    this.elementShapeSelect.value = options.elementShape;
    this.optimizeSelect.value = options.optimize;
    this.meshcadMinAngleInput.value = String(options.meshcadMinAngle);
    this.meshcadSmoothInput.value = String(options.meshcadSmoothIterations);
    this.meshcadCurvatureInput.value = String(options.meshcadCurvatureDeviation);
    this.meshcadGapsInput.value = String(options.meshcadCellsAcrossGaps);
    this.meshcadGradingInput.value = String(options.meshcadGrading);
    const prism = options.prismLayers;
    this.prismEnabledCheckbox.checked = prism !== undefined;
    this.prismHeightInput.value = String((prism ?? DEFAULT_PRISM_LAYERS).firstHeight);
    this.prismLayersInput.value = String((prism ?? DEFAULT_PRISM_LAYERS).numLayers);
    this.prismGrowthInput.value = String((prism ?? DEFAULT_PRISM_LAYERS).growth);

    this.conformalCheckbox.checked = options.conformal;
    this.stlAngleInput.value = String(options.stlAngle);
    this.budgetInput.value = options.budgetElements ? String(options.budgetElements) : "";
    this.growthRateInput.value = options.growthRate ? String(options.growthRate) : "";
    this.curvatureElementsInput.value = options.curvatureElements ? String(options.curvatureElements) : "";
    this.narrowRegionCellsInput.value = options.narrowRegionCells ? String(options.narrowRegionCells) : "";
    this.mdpaRanksInput.value = options.mdpaRanks ? String(options.mdpaRanks) : "";
    this.mdpaMethodSelect.value = options.mdpaPartitionMethod ?? "auto";
    this.regionsNoteIsParseError = false;
    this.regionsInput.value = formatRefinementRegions(options.refinementRegions);
    this.syncMdpaFields();
    this.ftetwildEpsRelInput.value = String(options.ftetwildEpsRel);
    this.ftetwildManifoldSurfaceCheckbox.checked = options.ftetwildManifoldSurface;
    this.ftetwildCoarsenCheckbox.checked = options.ftetwildCoarsen;
    this.ftetwildDisableFilteringCheckbox.checked = options.ftetwildDisableFiltering;
    this.octreeMaxLevelInput.value = String(options.octreeMaxLevel);
    this.octreeSnapCheckbox.checked = options.octreeSnap;
    this.octreeTransitionSelect.value = options.octreeTransition;
    this.mpcVariablesInput.value = options.mpcVariables.join(", ");
    this.octreeMeshOutputSelect.value = options.octreeMeshOutput;
    this.octreeMeshHexGradingSelect.value = options.octreeMeshHexGrading ?? "uniform";
    this.octreeMeshMaxSizeInput.value = String(options.octreeMeshMaxSize);
    this.octreeMeshLevelsInput.value = String(options.octreeMeshLevels);

    // fTetWild ignores sizeMin/algorithm2D/algorithm3D/elementOrder/
    // elementShape/optimize/stlAngle entirely (see gmshService.ts's
    // populateMeshedModel doc comment) — greyed, not hidden, so switching
    // back to Gmsh doesn't
    // need re-entering them. A UX nicety only: `effectiveEngine`'s own
    // downgrade + `validateMeshOptions` already make every combination safe
    // regardless of what this panel currently disables.
    // The octree ignores the same Gmsh-only set (and Size max too: it is sized
    // by its max level), and refuses a quadratic or all-hex request at generate.
    const ftetwild = options.engine === "ftetwild";
    const octree = options.engine === "octree";
    const octreeMesh = options.engine === "octreemesh";
    const meshcad = options.engine === "meshcad";
    const meshiopp = options.engine === "meshiopp";
    const notGmsh = ftetwild || octree || octreeMesh || meshcad || meshiopp;
    this.regionsInput.disabled = notGmsh;
    this.regionFitPartSelect.disabled = notGmsh;
    this.regionFitKindSelect.disabled = notGmsh;
    this.regionFitMarginInput.disabled = notGmsh;
    this.regionFitBtn.disabled = notGmsh;
    this.wakePartSelect.disabled = notGmsh;
    this.wakeFlowSelect.disabled = notGmsh;
    this.wakeFlowXInput.disabled = notGmsh;
    this.wakeFlowYInput.disabled = notGmsh;
    this.wakeFlowZInput.disabled = notGmsh;
    this.wakeLengthsInput.disabled = notGmsh;
    this.wakeMarginInput.disabled = notGmsh;
    this.wakeThicknessInput.disabled = notGmsh;
    this.wakeBtn.disabled = notGmsh;
    const regs = options.refinementRegions ?? [];
    this.regionHandlesRow.hidden = regs.length === 0 || notGmsh || this.sourceKind === "mesh";
    this.flowVolumeRow.hidden = this.sourceKind === "mesh";
    const prevRegIdx = this.regionHandleSelect.value;
    this.regionHandleSelect.innerHTML = "";
    for (let i = 0; i < regs.length; i++) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = formatRegionLabel(regs[i], i, false);
      this.regionHandleSelect.appendChild(opt);
    }
    if (prevRegIdx && Number(prevRegIdx) < regs.length) this.regionHandleSelect.value = prevRegIdx;
    if (regs.length === 0) this.regionDoneBtn.hidden = true;
    if (!this.regionsNoteIsParseError) {
      const n = options.refinementRegions?.length ?? 0;
      this.showRegionsNote(
        n > 0 && notGmsh
          ? `Refinement regions are not used by the ${ftetwild ? "fTetWild" : meshcad ? "mesh-CAD" : meshiopp ? "meshio++" : "octree"} engine${ftetwild ? " (ignored with a warning)" : " (generate refuses them)"}; switch to the Gmsh engine.`
          : n > 0 && this.sourceKind === "mesh"
            ? "Refinement regions apply to B-rep sources only; this mesh source ignores them."
            : ""
      );
    }
    this.sizeMinInput.disabled = notGmsh;
    this.sizeMaxInput.disabled = octree || octreeMesh;
    this.algorithm2DSelect.disabled = notGmsh;
    this.algorithm3DSelect.disabled = notGmsh;
    // Mesh-CAD writes curved triangle6 elements, so the order stays live; it makes triangles only.
    this.elementOrderSelect.disabled = notGmsh && !meshcad;
    this.elementShapeSelect.disabled = notGmsh;
    this.optimizeSelect.disabled = notGmsh;
    this.stlAngleInput.disabled = notGmsh;
    this.curvatureElementsInput.disabled = notGmsh;
    this.narrowRegionCellsInput.disabled = notGmsh;
    this.conformalCheckbox.disabled = notGmsh || this.sourceKind === "mesh";
    this.ftetwildEpsRelInput.disabled = !ftetwild;
    this.ftetwildManifoldSurfaceCheckbox.disabled = !ftetwild;
    this.ftetwildCoarsenCheckbox.disabled = !ftetwild;
    this.ftetwildDisableFilteringCheckbox.disabled = !ftetwild;
    this.octreeMaxLevelInput.disabled = !octree;
    const hanging = octree && options.octreeTransition === "hanging";
    this.octreeSnapCheckbox.disabled = !octree || hanging; // the hanging transition never snaps
    this.octreeTransitionSelect.disabled = !octree;
    this.mpcVariablesInput.disabled = !hanging;
    this.octreeMeshOutputSelect.disabled = !octreeMesh;
    this.octreeMeshHexGradingSelect.disabled = !octreeMesh || options.octreeMeshOutput !== "hex";
    this.octreeMeshMaxSizeInput.disabled = !octreeMesh;
    this.octreeMeshLevelsInput.disabled = !octreeMesh && !meshiopp;
    this.meshcadMinAngleInput.disabled = !meshcad && !meshiopp;
    this.meshcadSmoothInput.disabled = !meshcad && !meshiopp;
    this.meshcadCurvatureInput.disabled = !meshcad && !meshiopp;
    this.meshcadGapsInput.disabled = !meshcad && !meshiopp;
    this.meshcadGradingInput.disabled = !meshcad && !meshiopp;
    this.prismEnabledCheckbox.disabled = !meshcad;
    const prismOn = meshcad && options.prismLayers !== undefined;
    this.prismHeightInput.disabled = !prismOn;
    this.prismLayersInput.disabled = !prismOn;
    this.prismGrowthInput.disabled = !prismOn;
    this.layersFitButton.disabled = !prismOn;
    // A result for other layers would mislead.
    if (this.layersFitShownFor !== JSON.stringify(options.prismLayers)) {
      this.showLayersFit("");
      this.layersFitShownFor = JSON.stringify(options.prismLayers);
      this.clearLayersFit();
    }
    this.refreshSizeMapStatus();

    this.syncSlider();

    this.statusEl.classList.remove("meshing-status-error");
    if (!status) {
      this.statusEl.textContent = "";
      this.renderQuality(undefined, undefined);
      this.renderLayerAchieved(undefined);
      this.gateEl.hidden = true;
    } else if ("error" in status) {
      this.statusEl.textContent = status.error;
      this.statusEl.classList.add("meshing-status-error");
      this.renderQuality(undefined, undefined);
      this.renderLayerAchieved(undefined);
      this.gateEl.hidden = true;
    } else {
      this.gateEl.hidden = false;
      const elapsed = status.elapsedMs != null ? ` · ${formatElapsed(status.elapsedMs)}` : "";
      const octreeNote = status.octree ? ` · ${octreeSummary(status.octree)}` : "";
      const octreeMeshNote = status.octreeMesh ? ` · ${octreeMeshSummary(status.octreeMesh)}` : "";
      const meshcadNote = status.meshcad ? ` · ${meshcadSummary(status.meshcad)}` : "";
      const meshioppNote = status.meshiopp ? ` · ${meshioppSummary(status.meshiopp)}` : "";
      this.statusEl.textContent = `Nodes: ${status.nodeCount} · Elements: ${status.elementCount}${elapsed}${octreeNote}${octreeMeshNote}${meshcadNote}${meshioppNote}`;
      this.renderQuality(status.quality, status.worstElements);
      this.renderLayerAchieved(status.boundaryLayers);
    }
  }

  /**
   * Appends each wall Part's achieved row count to its layer plan line. The
   * plan is the promise; this is what Gmsh actually produced. A worst station
   * below the plan is highlighted rather than hidden — a silently degenerated
   * layer is exactly the failure this read-back exists to expose.
   */
  private renderLayerAchieved(results: BoundaryLayerAchieved[] | undefined): void {
    const byPart = new Map((results ?? []).map((r) => [r.part, r]));
    for (const row of this.layerRows) {
      row.plan.classList.remove("is-warning");
      if (!row.base) {
        row.plan.textContent = "";
        continue;
      }
      const achieved = byPart.get(row.name);
      if (!achieved) {
        row.plan.textContent = row.base;
        continue;
      }
      const coverage = Math.round(achieved.coverage * 100);
      row.plan.textContent =
        `${row.base} · achieved ${achieved.achievedMedian}/${achieved.plannedRows} median` +
        ` (min ${achieved.achievedMin}, ${coverage}% covered)`;
      row.plan.classList.toggle("is-warning", achieved.achievedMin < achieved.plannedRows);
    }
  }

  /** The caller-supplied quality gate (meshio++ `checkQuality`): a threshold
   * text input + Run, shown only while a generated mesh is displayed. Built
   * once and kept across `render()` calls so the typed text survives. Beside
   * — never replacing — the descriptive minSICN summary above it. */
  private buildGateRow(): void {
    const el = document.createElement("div");
    el.id = "meshing-gate";
    el.hidden = true;
    const label = document.createElement("div");
    label.className = "meshing-gate-label";
    label.textContent = "Quality gate (meshio++)";
    const row = document.createElement("div");
    row.className = "meshing-gate-row";
    const input = document.createElement("input");
    input.type = "text";
    input.id = "meshing-gate-spec";
    input.className = "meshing-num meshing-gate-spec";
    input.value = "scaled_jacobian >= 0.2";
    input.spellcheck = false;
    input.title = 'Your threshold text: clauses separated by ";", each METRIC >= V or METRIC <= V with an optional "@ N%" allowed violating fraction, e.g. "scaled_jacobian >= 0.2; aspect_ratio <= 5 @ 1%". Inverted and degenerate cells are always gated.';
    input.setAttribute("aria-label", "Quality gate threshold text");
    const btn = document.createElement("button");
    btn.id = "meshing-gate-run";
    btn.type = "button";
    btn.className = "ui-button";
    btn.textContent = "Run";
    btn.title = "Gate the last generated mesh against this threshold text";
    const run = () => {
      if (btn.disabled) return;
      this.gateResultEl.textContent = "Checking…";
      this.gateResultEl.classList.remove("meshing-status-error");
      btn.disabled = true;
      this.cb.onQualityGate?.(input.value);
    };
    btn.addEventListener("click", run);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") run();
    });
    row.append(input, btn);
    const result = document.createElement("div");
    result.id = "meshing-gate-result";
    result.className = "meshing-gate-result";
    el.append(label, row, result);
    this.qualityEl.insertAdjacentElement("afterend", el);
    this.gateEl = el;
    this.gateInput = input;
    this.gateBtn = btn;
    this.gateResultEl = result;
  }

  /** Renders the gate's facts: one line per clause, vacuous clauses named. */
  renderGateResult(result: QualityGateResult): void {
    this.gateBtn.disabled = false;
    this.gateResultEl.classList.remove("meshing-status-error");
    this.gateResultEl.replaceChildren();
    const head = document.createElement("div");
    head.className = "meshing-gate-head";
    head.textContent = `${result.passed ? "Within" : "Outside"} your thresholds · ${result.numCells} cells`;
    this.gateResultEl.appendChild(head);
    for (const c of result.checks) {
      const line = document.createElement("div");
      line.className = "meshing-gate-check";
      line.textContent = `${c.passed ? "✓" : "✗"} ${describeGateCheck(c)}`;
      this.gateResultEl.appendChild(line);
    }
    if (result.parts && result.parts.length > 0) {
      const partsBox = document.createElement("div");
      partsBox.className = "meshing-gate-parts";
      for (const p of result.parts) {
        const row = document.createElement("div");
        row.className = "meshing-gate-part";
        const sj = p.worstScaledJacobian === null ? "n/a" : Number(p.worstScaledJacobian.toPrecision(3));
        const inv = p.numInverted > 0 ? `, ${p.numInverted} inverted` : "";
        row.textContent = `${p.passed ? "✓" : "✗"} ${p.name}: ${p.numCells} cells, min SJ ${sj}${inv}`;
        partsBox.appendChild(row);
      }
      this.gateResultEl.appendChild(partsBox);
    }
  }

  /** Drops a previous gate result — it described a mesh that was just replaced. */
  resetGate(): void {
    this.gateBtn.disabled = false;
    this.gateResultEl.replaceChildren();
    this.gateResultEl.classList.remove("meshing-status-error");
  }

  renderGateMessage(text: string, isError = true): void {
    this.gateBtn.disabled = false;
    this.gateResultEl.replaceChildren();
    this.gateResultEl.textContent = text;
    this.gateResultEl.classList.toggle("meshing-status-error", isError);
  }

  /** Renders the per-element quality summary as a min/mean line plus a
   * compact text histogram, plus (when a highlight overlay was built) a line
   * reporting how many worst-quality elements it covers — cleared (no row)
   * when `quality` is `undefined` (nothing generated yet, an error, or a mesh
   * dimension quality couldn't be computed for). Uses `textContent`, not
   * `innerHTML`, for the same defensive-against-injection reason every other
   * panel readout does. The actual on/off toggle for the highlight overlay
   * lives outside this panel, in `main.ts`'s `#meshing-worst-toggle` wiring —
   * same precedent as `#meshing-toggle` itself (a host-driven on/off state
   * that must survive across `render()` calls, unlike this readout text which
   * is rebuilt fresh every time). */
  private renderQuality(
    quality: QualitySummary | undefined,
    worstElements: { threshold: number; shownCount: number; belowThresholdCount: number } | undefined
  ): void {
    this.qualityEl.innerHTML = "";
    if (!quality) return;
    const summary = document.createElement("div");
    summary.className = "meshing-quality-summary";
    summary.textContent = `Quality (minSICN) — min: ${quality.min.toFixed(3)} · mean: ${quality.mean.toFixed(3)}`;
    this.qualityEl.appendChild(summary);
    // Jacobian-based invalid count (order-2 only — absent otherwise, never
    // fabricated). Invalids already light the worst-elements overlay via the
    // shared 0.2 threshold; this line names them.
    if (quality.invalidElements !== undefined) {
      const invalid = document.createElement("div");
      invalid.className = "meshing-quality-invalid";
      invalid.textContent = `${quality.invalidElements} invalid (Jacobian < 0)`;
      this.qualityEl.appendChild(invalid);
    }

    const total = quality.histogram.reduce((a, b) => a + b, 0);
    const bars = document.createElement("div");
    bars.className = "meshing-quality-histogram";
    quality.histogram.forEach((count, i) => {
      const bar = document.createElement("div");
      bar.className = "meshing-quality-bar";
      const pct = total > 0 ? (count / total) * 100 : 0;
      bar.style.height = `${Math.max(2, pct)}%`;
      bar.title = `[${(i / quality.histogram.length).toFixed(1)}, ${((i + 1) / quality.histogram.length).toFixed(1)}): ${count} element${count === 1 ? "" : "s"}`;
      bars.appendChild(bar);
    });
    this.qualityEl.appendChild(bars);

    if (worstElements) {
      const note = document.createElement("div");
      note.className = "meshing-quality-worst";
      const shown =
        worstElements.shownCount < worstElements.belowThresholdCount
          ? `showing worst ${worstElements.shownCount} of ${worstElements.belowThresholdCount}`
          : `${worstElements.shownCount}`;
      note.textContent = `⚠ ${worstElements.belowThresholdCount} element${worstElements.belowThresholdCount === 1 ? "" : "s"} below quality ${worstElements.threshold.toFixed(2)} (${shown})`;
      this.qualityEl.appendChild(note);
    }
  }

  /**
   * Stores the displayed model's bounding box (from `Viewer.getModelExtents()`)
   * and re-syncs the slider/readout/warning against it. Until extents exist the
   * slider is disabled — the wiring seeds a bbox-derived default size and calls
   * this on every model load.
   */
  /** Deviation busy state (the button disables while a measurement runs). */
  setDeviationBusy(busy: boolean): void {
    if (this.deviationBtn) this.deviationBtn.disabled = busy;
  }

  /** Shows a deviation summary (or error) on the panel's status line. */
  renderDeviationMessage(text: string, isError = false): void {
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle("meshing-status-error", isError);
  }

  setModelExtents(extents: ModelExtents | null): void {
    this.extents = extents;
    this.syncSlider();
  }

  /**
   * The displayed model's closed volume (`null` when not watertight — a 3D
   * count then reads as unavailable, never a guess) and surface area, both in
   * mm, for the budget estimate. `null` falls back to the bounding box.
   */
  setBudgetFacts(facts: { volume: number | null; area: number } | null): void {
    this.budgetFacts = facts;
    this.syncSlider();
  }

  /**
   * Enables/disables the mesh-source-only controls: the STL angle only feeds
   * `classifySurfaces` on the STL reclassification path, so it's disabled (not
   * hidden) for B-rep documents — mirrors `editsPanel.setBRepOnly`.
   */
  setSourceKind(kind: "brep" | "mesh"): void {
    this.sourceKind = kind;
    this.partsBody.querySelectorAll<HTMLElement>(".meshing-part-hex-check").forEach((b) => { b.hidden = kind === "mesh"; });
    this.stlAngleInput.disabled = kind === "brep";
    this.stlAngleInput.title =
      kind === "brep" ? "Only used for mesh/STL sources" : "Surface-classification angle for mesh/STL sources";
    // Conformal fragmentation only runs on the B-rep OCC-import path; a mesh
    // source ignores the option, so grey it out exactly like the fTetWild
    // row above greys Gmsh-only fields (render() applies the same rule).
    this.conformalCheckbox.disabled = kind === "mesh" || this.lastOptions?.engine === "ftetwild" || this.lastOptions?.engine === "octree" || this.lastOptions?.engine === "octreemesh" || this.lastOptions?.engine === "meshcad" || this.lastOptions?.engine === "meshiopp";
  }

  /**
   * Shows/hides the Mesh-ops section — visible only for a meshio++-imported
   * source (VTK/MED/CGNS/…), never for B-rep or native-mesh documents (those
   * have no meshio++ mesh model to operate on). Called by the wiring on every
   * model load alongside `setSourceKind`.
   */
  setMeshioOpsAvailable(enabled: boolean): void {
    this.meshOpsSection.hidden = !enabled;
    this.remeshSource.querySelector<HTMLOptionElement>('option[value="file"]')!.disabled = !enabled;
    this.remeshSource.value = enabled ? "file" : "generated";
    this.remeshRun.disabled = false;
    this.remeshStatus.textContent = "";
    if (!enabled) {
      this.meshOpsRun.disabled = false;
      this.meshOpsStatus.textContent = "";
      this.meshOpsStatus.classList.remove("meshing-status-error");
    }
  }

  /** Scalar point-data arrays of the opened FE mesh offered by "Adapt to field". */
  setAdaptFields(names: string[]): void {
    const previous = this.remeshAdaptField.value;
    this.remeshAdaptField.innerHTML = "";
    const none = document.createElement("option");
    none.value = ADAPT_NONE;
    none.textContent = "None (uniform)";
    this.remeshAdaptField.appendChild(none);
    for (const name of names) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      this.remeshAdaptField.appendChild(opt);
    }
    this.remeshAdaptField.value = names.includes(previous) ? previous : ADAPT_NONE;
  }

  renderRemeshStatus(text: string, error = false): void {
    this.remeshStatus.textContent = text;
    this.remeshStatus.classList.toggle("meshing-status-error", error);
  }

  finishRemesh(text: string, error = false): void {
    this.remeshRun.disabled = false;
    this.renderRemeshStatus(text, error);
  }

  /**
   * Fills `spec` from the meshio++ 18.1 parameter rows. Returns a message when the form is
   * unusable (a required name left empty, a malformed list), else `null`; a 0 in an
   * "automatic" number row means the option is left out and the kernel decides.
   */
  private buildExtraSpec(op: MeshioOpId, spec: MeshioOpSpec): string | null {
    const e = this.meshOpsExtra;
    const text = (key: string): string => (e[key] as HTMLInputElement).value.trim();
    const positive = (key: string): number | undefined => {
      const v = Number(text(key));
      return Number.isFinite(v) && v > 0 ? v : undefined;
    };
    const list = (key: string): string[] => text(key).split(",").map((x) => x.trim()).filter((x) => x.length > 0);
    const numbers = (key: string, count: number): number[] | null => {
      const parts = list(key).map(Number);
      return parts.length === count && parts.every(Number.isFinite) ? parts : null;
    };
    switch (op) {
      case "untangle":
        spec.iterations = Math.max(1, Math.floor(Number(this.meshOpsIterations.value) || 100));
        break;
      case "prepareMetric": {
        const arrays = list("arrays");
        if (arrays.length === 0) return "Enter the name(s) of the 6-component metric point-data array(s).";
        spec.arrays = arrays;
        const target = positive("targetVertices");
        if (target !== undefined) spec.targetVertices = Math.floor(target);
        const hmin = positive("hmin");
        if (hmin !== undefined) spec.hmin = hmin;
        const hmax = positive("hmax");
        if (hmax !== undefined) spec.hmax = hmax;
        break;
      }
      case "morph": {
        const name = list("arrays")[0];
        if (!name) return "Enter the name of the 3-component displacement point-data array.";
        spec.array = name;
        break;
      }
      case "convexHull":
        spec.dimension = Number(text("dimension"));
        break;
      case "convertCoordinates": {
        spec.system = text("system");
        const axis = numbers("axis", 3);
        if (!axis || axis.every((x) => x === 0)) return "The axis needs three numbers, not all zero (for example 0,0,1).";
        spec.axis = axis;
        const arrays = list("arrays");
        if (arrays.length > 0) spec.arrays = arrays;
        break;
      }
      case "estimateNormals": {
        spec.orientation = text("orientation");
        const n = positive("neighbours");
        if (n !== undefined) spec.neighbours = Math.max(2, Math.floor(n));
        break;
      }
      case "reconstructSurface": {
        const k = positive("k");
        if (k !== undefined) spec.k = Math.floor(k);
        const cell = positive("cellSize");
        if (cell !== undefined) spec.cellSize = cell;
        const reach = positive("maxDistance");
        if (reach !== undefined) spec.maxDistance = reach;
        break;
      }
      case "geodesicDistance": {
        const ids = list("sources").map(Number);
        if (ids.length === 0 || !ids.every((x) => Number.isInteger(x) && x >= 0)) return "Enter one or more source point ids (0-based integers, comma-separated).";
        spec.sources = ids;
        break;
      }
      case "laplacianEigenmodes": {
        const modes = positive("numModes");
        if (modes !== undefined) spec.numModes = Math.floor(modes);
        break;
      }
      case "flipNormals":
      case "autoAlign": {
        const region = text("region");
        if (region) spec.region = region;
        break;
      }
      case "removeIslands": {
        const cells = positive("minCells");
        if (cells !== undefined) spec.minCells = Math.floor(cells);
        const diag = positive("minDiagonal");
        if (diag !== undefined) spec.minDiagonal = diag;
        if (cells === undefined && diag === undefined) return "Set Min cells or Min diagonal: with neither threshold nothing is an island.";
        spec.dryRun = text("dryRun") === "mark";
        break;
      }
      case "offsetSurface":
      case "thicken":
      case "hollow": {
        const d = Number(text("distance"));
        if (!Number.isFinite(d) || (op !== "offsetSurface" && !(d > 0))) return op === "offsetSurface" ? "Enter a distance (a number)." : "Enter a positive wall thickness.";
        spec.distance = d;
        if (op === "thicken") spec.side = text("side") as "inward" | "outward" | "both";
        const smooth = positive("smoothIterations");
        if (smooth !== undefined) spec.smoothIterations = Math.floor(smooth);
        break;
      }
      case "clip": {
        const origin = numbers("origin", 3);
        const normal = numbers("normal", 3);
        if (!origin) return "The plane point needs three numbers (for example 0,0,0).";
        if (!normal || normal.every((x) => x === 0)) return "The normal needs three numbers, not all zero (for example 0,0,1).";
        spec.origin = origin;
        spec.normal = normal;
        spec.keepBelow = text("keepBelow") !== "false";
        break;
      }
      case "silhouette": {
        const normal = numbers("normal", 3);
        if (!normal || normal.every((x) => x === 0)) return "The view direction needs three numbers, not all zero (for example 0,0,1).";
        spec.normal = normal;
        const c = Number(text("clearance"));
        if (Number.isFinite(c) && c !== 0) spec.clearance = c;
        spec.extrude = text("extrude") === "true";
        break;
      }
      case "thickness": {
        spec.probe = text("probe") as "ray" | "sphere" | "cone";
        const angle = positive("coneAngle");
        if (angle !== undefined) spec.coneAngle = angle;
        const longest = positive("rayMax");
        if (longest !== undefined) spec.maxDistance = longest;
        break;
      }
      case "colorize":
      case "exaggerate": {
        const field = text("field");
        if (!field) return "Enter the name of the point or cell data array to read.";
        spec.field = field;
        if (op === "colorize") {
          const cmap = text("cmap");
          if (cmap) spec.cmap = cmap;
        } else {
          const scale = Number(text("scale"));
          if (Number.isFinite(scale)) spec.scale = scale;
        }
        break;
      }
      case "filterPoints": {
        const k = positive("statisticalK");
        if (k !== undefined) spec.statisticalK = Math.floor(k);
        const ratio = positive("stdRatio");
        if (ratio !== undefined) spec.stdRatio = ratio;
        const radius = positive("radius");
        if (radius !== undefined) spec.radius = radius;
        const neighbors = positive("minNeighbors");
        if (neighbors !== undefined) spec.minNeighbors = Math.floor(neighbors);
        const voxel = positive("voxelSize");
        if (voxel !== undefined) {
          spec.voxelSize = voxel;
          spec.voxelMode = text("voxelMode") as "nearest" | "average";
        }
        const spacing = positive("minDistance");
        if (spacing !== undefined) spec.minDistance = spacing;
        if (spec.statisticalK === undefined && spec.radius === undefined && spec.voxelSize === undefined && spec.minDistance === undefined) {
          return "Set Outlier k, Radius outlier, Voxel size or Poisson min: with none enabled filtering does nothing.";
        }
        break;
      }
      case "subsamplePoints": {
        const count = positive("count");
        if (count === undefined) return "Enter how many points to keep (a positive integer).";
        spec.count = Math.floor(count);
        spec.method = text("subsampleMethod") as "farthest" | "grid" | "random";
        const seedText = text("seed");
        if (seedText !== "") {
          const seed = Number(seedText);
          if (!Number.isFinite(seed)) return "Seed must be a number.";
          spec.seed = Math.floor(seed);
        }
        spec.recordIds = text("recordIds") === "true";
        break;
      }
      case "denoiseSurface": {
        spec.method = text("denoiseMethod") as "bilateral" | "guided";
        const normalIters = positive("normalIterations");
        if (normalIters !== undefined) spec.normalIterations = Math.floor(normalIters);
        const vertexIters = positive("vertexIterations");
        if (vertexIters !== undefined) spec.vertexIterations = Math.floor(vertexIters);
        spec.fixBoundary = text("fixBoundary") === "true";
        spec.guardFoldover = text("guardFoldover") === "true";
        const region = text("region");
        if (region) spec.region = region;
        break;
      }
      case "repair": {
        for (const key of ["fixOrientation", "orientOutward", "fillHoles", "splitNonManifold", "recordProvenance"] as const) {
          const v = text(key);
          if (v === "true") spec[key] = true;
          else if (v === "false") spec[key] = false;
        }
        const maxHole = positive("maxHoleEdges");
        if (maxHole !== undefined) spec.maxHoleEdges = Math.floor(maxHole);
        const weld = positive("weldTolerance");
        if (weld !== undefined) spec.weldTolerance = weld;
        const style = text("fillStyle");
        if (style === "fan" || style === "flat" || style === "curved") spec.fillStyle = style;
        break;
      }
      case "smoothField": {
        const name = list("arrays")[0];
        if (!name) return "Enter the point-data array to smooth.";
        spec.array = name;
        const out = text("smoothOutput");
        if (out) spec.output = out;
        const len = positive("smoothLength");
        if (len !== undefined) spec.length = len;
        const tol = positive("smoothTolerance");
        if (tol !== undefined) spec.tolerance = tol;
        const iters = positive("smoothIterations");
        if (iters !== undefined) spec.maxIterations = Math.floor(iters);
        break;
      }
      case "extractSkeleton": {
        const iters = positive("skeletonIterations");
        if (iters !== undefined) spec.maxIterations = Math.floor(iters);
        const cw = positive("contractionWeight");
        if (cw !== undefined) spec.contractionWeight = cw;
        const aw = positive("attractionWeight");
        if (aw !== undefined) spec.attractionWeight = aw;
        const vt = positive("volumeTolerance");
        if (vt !== undefined) spec.volumeTolerance = vt;
        const mt = positive("mergeTolerance");
        if (mt !== undefined) spec.mergeTolerance = mt;
        const rv = text("recenter");
        if (rv === "true") spec.recenter = true;
        else if (rv === "false") spec.recenter = false;
        break;
      }
      case "deformFfd": {
        const grid = list("gridDims").map(Number);
        if (grid.length !== 3 || !grid.every((x) => Number.isInteger(x) && x >= 1)) return "FFD grid must be three positive integers (nx,ny,nz).";
        spec.gridDims = grid;
        if (text("degrees") !== "") {
          const deg = list("degrees").map(Number);
          if (deg.length !== 3 || !deg.every((x) => Number.isInteger(x) && x >= 0)) return "FFD degrees must be three non-negative integers (dx,dy,dz).";
          spec.degrees = deg;
        }
        const disp = list("displacements").map(Number);
        if (disp.length === 0 || disp.length % 3 !== 0 || !disp.every(Number.isFinite)) return "Displacements must be a non-empty flat x,y,z list (3 numbers per control point).";
        spec.displacements = disp;
        const region = text("region");
        if (region) spec.region = region;
        break;
      }
      case "deformRbf": {
        const cp = list("controlPoints").map(Number);
        if (cp.length === 0 || cp.length % 3 !== 0 || !cp.every(Number.isFinite)) return "RBF control points must be a non-empty flat x,y,z list (3 numbers per point).";
        const disp = list("displacements").map(Number);
        if (disp.length !== cp.length || !disp.every(Number.isFinite)) return "RBF displacements must match the control-point count (3 numbers per point).";
        spec.controlPoints = cp;
        spec.displacements = disp;
        const kernel = text("kernel");
        if (kernel) spec.kernel = kernel;
        const poly = text("polynomial");
        if (poly === "true") spec.polynomial = true;
        else if (poly === "false") spec.polynomial = false;
        const rad = positive("rbfRadius");
        if (rad !== undefined) spec.radius = rad;
        const reg = positive("regularization");
        if (reg !== undefined) spec.regularization = reg;
        const region = text("region");
        if (region) spec.region = region;
        break;
      }
      default:
        break;
    }
    return null;
  }

  /** Shows only the parameter rows the selected operation actually reads. */
  private syncMeshOpsParams(): void {
    const op = this.meshOpsSelect.value as MeshioOpId;
    const show = (el: HTMLElement, visible: boolean): void => {
      (el.closest("label") ?? el).toggleAttribute("hidden", !visible);
    };
    show(this.meshOpsRatio, op === "decimate");
    show(this.meshOpsMethod, op === "smooth");
    show(this.meshOpsIterations, op === "smooth" || op === "optimizeVolume" || op === "untangle" || op === "adaptVolume");
    show(this.meshOpsLevels, op === "refine");
    show(this.meshOpsTargetGroupSize, op === "agglomerate");
    show(this.meshOpsMode, op === "convertCells");
    show(this.meshOpsObjective, op === "optimizeVolume");
    show(this.meshOpsHsiz, op === "adapt");
    show(this.meshOpsHausd, op === "adapt" || op === "adaptVolume");
    show(this.meshOpsLevelSet, op === "discretizeLevelset");
    show(this.meshOpsIsovalue, op === "discretizeLevelset");
    for (const [key, el] of Object.entries(this.meshOpsExtra)) show(el, (OPS_EXTRA_FIELDS[op] ?? []).includes(key));
  }

  /**
   * Renders the mesh-ops outcome: re-enables Run and shows the kernel's own
   * per-step detail (or the error). Called by the wiring's
   * `meshioOpsResult`/`meshioOpsError` handlers — the save-dialog completion
   * itself already surfaces through the generic status bar.
   */
  /** Enables/disables the Crinkle cut checkbox (a linear 3-D tetmesh with
   * tet data is loaded). Disabling also unchecks it. */
  setCrinkleAvailable(available: boolean): void {
    if (!this.crinkleCheckbox) return;
    this.crinkleCheckbox.disabled = !available;
    if (!available && this.crinkleCheckbox.checked) {
      this.crinkleCheckbox.checked = false;
      this.cb.onCrinkleToggle?.(false);
    }
  }

  renderMeshOpsResult(steps: Array<{ op: string; applied: boolean; detail: string }>, warnings: string[]): void {
    this.meshOpsRun.disabled = false;
    const lines = steps.map((s) => `${s.op}: ${s.applied ? s.detail : `skipped — ${s.detail}`}`);
    for (const w of warnings) lines.push(w);
    this.renderMeshOpsStatus(lines.join(" · ") || "Done.", false);
  }

  /**
   * Records the request id the wiring minted for an in-flight sweep, enabling
   * the section's Cancel button. `null` disables it again — the wiring calls
   * this from `onSweep` and again on every `meshSweepResult`/`meshSweepError`,
   * so a stale id can never be re-cancelled.
   */
  setSweepRequestId(requestId: string | null): void {
    this.sweepRequestId = requestId;
    this.sweepCancel.disabled = requestId === null;
  }

  /**
   * Renders a sweep's rows as a table (size, status, nodes, elements, ms,
   * min/mean quality — the same numbers `compare_mesh_refinement` returns),
   * plus the tool's "trends are not convergence" note.
   *
   * `cancelled` (roadmap "Cancel a mesh refinement sweep mid-run") means the
   * loop stopped early, so `runs` is legitimately shorter than the requested
   * sizes. That is stated in the status line rather than left to look like a
   * short comparison: the table shows only runs that actually completed, which
   * is the honest list.
   */
  renderSweepResult(runs: MeshSweepRun[], cancelled: boolean, warnings: string[], note: string, outputDir: string | null): void {
    this.sweepRun.disabled = false;
    this.sweepRequestId = null;
    this.sweepCancel.disabled = true;
    this.lastSweepRuns = runs;
    this.sweepCopy.disabled = runs.length === 0;
    const failed = runs.filter((r) => r.status === "error").length;
    const plural = runs.length === 1;
    const lines = [`${runs.length - failed} of ${runs.length} run${plural ? "" : "s"} meshed.`];
    // Derived from the `cancelled` FLAG, not from a host warning string: the
    // flag is the authoritative fact, and deriving it here keeps the panel's
    // rendering independent of prose the host chose to send.
    if (cancelled) {
      lines.push(`Sweep cancelled — only the ${runs.length} completed run${plural ? " was" : "s were"} meshed.`);
    }
    if (outputDir) lines.push(`Meshes written to ${outputDir}.`);
    lines.push(...warnings);
    this.renderSweepStatus(lines.join(" "), false);
    const fmt = (n: number | null, digits = 0): string =>
      n === null ? "—" : digits > 0 ? formatFixedNumber(n, digits) : formatDisplayNumber(n);
    const table = document.createElement("table");
    table.className = "meshing-sweep-rows";
    const head = document.createElement("tr");
    for (const h of ["Size", "Nodes", "Elements", "ms", "Min q", "Mean q"]) {
      const th = document.createElement("th");
      th.textContent = h;
      head.appendChild(th);
    }
    table.appendChild(head);
    for (const r of runs) {
      const tr = document.createElement("tr");
      tr.className = r.status === "error" ? "meshing-sweep-error" : "";
      const cells =
        r.status === "error"
          ? [String(r.size), `failed: ${r.error ?? "unknown error"}`]
          : [String(r.size), fmt(r.nodeCount), fmt(r.elementCount), fmt(r.elapsedMs), fmt(r.quality?.min ?? null, 3), fmt(r.quality?.mean ?? null, 3)];
      cells.forEach((text, i) => {
        const td = document.createElement("td");
        td.textContent = text;
        if (r.status === "error" && i === 1) td.colSpan = 5;
        tr.appendChild(td);
      });
      tr.title = r.engineUsed ? `engine: ${r.engineUsed}` : "";
      table.appendChild(tr);
    }
    this.sweepTable.textContent = "";
    this.sweepTable.appendChild(table);
    this.sweepNote.textContent = note;
    this.sweepNote.hidden = false;
  }

  renderSweepStatus(text: string, isError: boolean): void {
    if (isError) {
      this.sweepRun.disabled = false;
      // An error settles the sweep too (a declined folder dialog, a bad size
      // list, a genuinely failed request) — arm nothing for a Cancel that can
      // no longer reach a job.
      this.sweepRequestId = null;
      this.sweepCancel.disabled = true;
    }
    this.sweepStatus.textContent = text;
    this.sweepStatus.classList.toggle("meshing-status-error", isError);
  }

  renderMeshOpsStatus(text: string, isError: boolean): void {
    this.meshOpsRun.disabled = isError ? false : this.meshOpsRun.disabled;
    if (!isError && text !== "Running…") this.meshOpsRun.disabled = false;
    this.meshOpsStatus.textContent = text;
    this.meshOpsStatus.classList.toggle("meshing-status-error", isError);
  }

  /**
   * Rebuilds the "Part sizes" rows — the same `Part.meshSize` the Parts panel
   * edits, mirrored here so meshing-related sizing lives next to the other
   * meshing controls. Hidden while no parts exist.
   */
  renderParts(parts: Part[]): void {
    const local = parts.some((p) => p.meshSize != null || p.meshGrading != null || p.meshStructured != null || p.meshBoundaryLayer != null || p.meshSwept != null);
    if (local !== this.partsHaveLocalSizing) {
      this.partsHaveLocalSizing = local;
      this.syncSlider();
    }
    this.partsSection.hidden = parts.length === 0;
    this.regionFitRow.hidden = parts.length === 0;
    this.wakeRow.hidden = parts.length === 0;
    const prevFitPart = this.regionFitPartSelect.value;
    this.regionFitPartSelect.textContent = "";
    parts.forEach((p, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = p.name;
      this.regionFitPartSelect.appendChild(opt);
    });
    if (parts.length > 0 && prevFitPart !== "" && Number(prevFitPart) < parts.length) {
      this.regionFitPartSelect.value = prevFitPart;
    } else if (parts.length > 0) {
      this.regionFitPartSelect.value = "0";
    }
    const prevWakePart = this.wakePartSelect.value;
    this.wakePartSelect.textContent = "";
    parts.forEach((p, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = p.name;
      this.wakePartSelect.appendChild(opt);
    });
    if (parts.length > 0 && prevWakePart !== "" && Number(prevWakePart) < parts.length) {
      this.wakePartSelect.value = prevWakePart;
    } else if (parts.length > 0) {
      this.wakePartSelect.value = "0";
    }
    this.partsBody.textContent = "";
    this.layerRows = [];
    parts.forEach((part, index) => {
      const row = document.createElement("div");
      row.className = "meshing-part-row";

      const dot = document.createElement("span");
      dot.className = "meshing-part-dot";
      dot.style.backgroundColor = part.color;
      row.appendChild(dot);

      const name = document.createElement("span");
      name.className = "meshing-part-name";
      name.textContent = part.name;
      name.title = part.name;
      row.appendChild(name);

      const input = document.createElement("input");
      // A text field with a decimal keypad hint (the Edits panel's convention), not
      // `type="number"`: a number input renders its value through the OS locale, so
      // 4.0231 read "4,0231" on a Spanish machine — and it cannot show a rounded
      // value while keeping the exact one. Shown to 3 significant figures like the
      // slider readout; the exact stored value rides along in the tooltip and is
      // only replaced when the user commits an edit (`change` never fires for an
      // untouched field, so display rounding cannot rewrite the sidecar).
      input.type = "text";
      input.inputMode = "decimal";
      input.className = "meshing-num meshing-part-size";
      input.title =
        part.meshSize != null
          ? `Target mesh size for this part: ${part.meshSize} (blank = inherit global)`
          : "Target mesh size for this part (blank = inherit global)";
      input.placeholder = "global";
      input.value = part.meshSize != null ? formatSize(part.meshSize) : "";
      input.addEventListener("change", () => {
        const raw = input.value.trim();
        const n = raw === "" ? undefined : Number(raw);
        this.cb.onPartMeshSize(index, n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined);
      });
      row.appendChild(input);

      const gradeToggle = document.createElement("button");
      gradeToggle.type = "button";
      gradeToggle.className = "meshing-part-grade-toggle";
      gradeToggle.textContent = "Grade";
      gradeToggle.title = "Distance-graded sizing anchored on this part (B-rep sources only)";
      // `.active` is a plain visual indicator that a band is SET, independent
      // of whether the row is currently expanded — the row itself always
      // starts collapsed (below), matching the "Advanced settings" section's
      // own collapsed-by-default convention. `#side` clips overflow rather
      // than scrolling (`overflow: hidden`), so auto-expanding this row for
      // every part that happens to have a band set risks pushing the
      // sidebar's OTHER flex:1 panels (Parts, Edits) past their squeeze
      // point — a real, live-caught layout regression, not a hypothetical.
      gradeToggle.setAttribute("aria-expanded", "false");
      gradeToggle.classList.toggle("active", part.meshGrading != null);
      row.appendChild(gradeToggle);

      const structToggle = document.createElement("button");
      structToggle.type = "button";
      structToggle.className = "meshing-part-struct-toggle";
      structToggle.textContent = "Struct";
      structToggle.title = "Structured (transfinite) meshing for this part: exact node count per meshed edge — a mapped grid on regular regions (B-rep sources only)";
      structToggle.setAttribute("aria-expanded", "false");
      structToggle.classList.toggle("active", part.meshStructured != null);
      row.appendChild(structToggle);

      const sweptToggle = document.createElement("button");
      sweptToggle.type = "button";
      sweptToggle.className = "meshing-part-swept-toggle";
      sweptToggle.textContent = "Swept";
      sweptToggle.title = "Hexahedral layers through this part's solids: one end face is meshed with quads and carried along to the other, through every swept solid stacked on it (B-rep sources, 3-D meshes only; a solid that cannot be swept is refused by name)";
      sweptToggle.setAttribute("aria-expanded", "false");
      sweptToggle.classList.toggle("active", part.meshSwept != null);
      row.appendChild(sweptToggle);

      // A boundary layer grows along a part's wall EDGES, so its toggle only exists for a part that lists some
      // (or already carries a layer, so it can still be cleared) — everyone else keeps the two-button row.
      const hasLayerTarget = part.lines.length > 0 || part.meshBoundaryLayer != null;
      const layerToggle = document.createElement("button");
      layerToggle.type = "button";
      layerToggle.className = "meshing-part-layer-toggle";
      layerToggle.textContent = "Layer";
      layerToggle.title = "Anisotropic boundary layer along this part's edges: thin rows growing from the wall (B-rep sources, 2-D meshes only)";
      layerToggle.setAttribute("aria-expanded", "false");
      layerToggle.classList.toggle("active", part.meshBoundaryLayer != null);
      if (hasLayerTarget) row.appendChild(layerToggle);

      this.partsBody.appendChild(row);

      const gradingRow = this.buildPartGradingRow(index, part.meshGrading);
      gradingRow.hidden = true;
      this.partsBody.appendChild(gradingRow);

      gradeToggle.addEventListener("click", () => {
        const nowHidden = !gradingRow.hidden;
        gradingRow.hidden = nowHidden;
        gradeToggle.setAttribute("aria-expanded", String(!nowHidden));
      });

      const structRow = this.buildPartStructuredRow(index, part.meshStructured);
      structRow.hidden = true;
      this.partsBody.appendChild(structRow);

      structToggle.addEventListener("click", () => {
        const nowHidden = !structRow.hidden;
        structRow.hidden = nowHidden;
        structToggle.setAttribute("aria-expanded", String(!nowHidden));
      });

      const sweptRow = this.buildPartSweptRow(index, part.meshSwept);
      sweptRow.hidden = true;
      this.partsBody.appendChild(sweptRow);

      sweptToggle.addEventListener("click", () => {
        const nowHidden = !sweptRow.hidden;
        sweptRow.hidden = nowHidden;
        sweptToggle.setAttribute("aria-expanded", String(!nowHidden));
      });

      if (hasLayerTarget) {
        const layerRow = this.buildPartBoundaryLayerRow(index, part.name, part.meshBoundaryLayer);
        layerRow.hidden = true;
        this.partsBody.appendChild(layerRow);

        layerToggle.addEventListener("click", () => {
          const nowHidden = !layerRow.hidden;
          layerRow.hidden = nowHidden;
          layerToggle.setAttribute("aria-expanded", String(!nowHidden));
        });
      }
    });
  }

  /**
   * Builds the (initially hidden) grading-band row for one part: four
   * number inputs (wall size / far size / near dist / far dist) plus an
   * inline error line. Committing any field validates the WHOLE band
   * through {@link validateMeshGrading} and only calls back on success;
   * clearing all four fields calls back with `undefined` to remove the
   * band. An invalid band is never forwarded — it shows inline instead,
   * leaving the last-good `meshGrading` (if any) untouched host-side.
   */
  private buildPartGradingRow(index: number, initial: MeshGrading | undefined): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "meshing-part-grading";

    const field = (label: string, title: string, value: number | undefined) => {
      const wrap = document.createElement("label");
      wrap.className = "meshing-part-grading-field";
      const span = document.createElement("span");
      span.textContent = label;
      wrap.appendChild(span);
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "meshing-num";
      inp.title = title;
      inp.min = "0";
      inp.step = "any";
      inp.value = value != null ? String(value) : "";
      wrap.appendChild(inp);
      row.appendChild(wrap);
      return inp;
    };

    const wallInput = field("Wall", "Element size at/within the near distance", initial?.sizeAtWall);
    const farInput = field("Far", "Element size at/beyond the far distance", initial?.sizeFar);
    const nearInput = field("Near dist", "Distance kept at the wall size", initial?.distNear);
    const farDistInput = field("Far dist", "Distance where the size reaches the far value", initial?.distFar);

    const error = document.createElement("span");
    error.className = "meshing-part-grading-error";
    row.appendChild(error);

    const commit = () => {
      const raws = [wallInput.value.trim(), farInput.value.trim(), nearInput.value.trim(), farDistInput.value.trim()];
      if (raws.every((r) => r === "")) {
        error.textContent = "";
        this.cb.onPartMeshGrading(index, undefined);
        return;
      }
      const candidate = {
        sizeAtWall: Number(raws[0]),
        sizeFar: Number(raws[1]),
        distNear: Number(raws[2]),
        distFar: Number(raws[3]),
      };
      const valid = validateMeshGrading(candidate);
      if (!valid) {
        error.textContent = "Needs wall > 0, far ≥ wall, near ≥ 0, far dist > near dist.";
        return;
      }
      error.textContent = "";
      this.cb.onPartMeshGrading(index, valid);
    };
    for (const inp of [wallInput, farInput, nearInput, farDistInput]) inp.addEventListener("change", commit);

    return row;
  }

  /**
   * Builds the (initially hidden) structured-meshing row for one part: a
   * single divisions input plus an inline error line. Same contract as the
   * grading row above: blank clears (`undefined`), a valid integer commits,
   * anything else shows inline and never forwards.
   */
  private buildPartStructuredRow(index: number, initial: MeshStructured | undefined): HTMLDivElement {
    const row = document.createElement("div");
    // Shares the grading row's layout + [hidden] override (same collapse
    // hazard), with its own marker class so the Grade webview test can tell
    // the two rows apart.
    row.className = "meshing-part-grading meshing-part-structured";

    const wrap = document.createElement("label");
    wrap.className = "meshing-part-grading-field";
    const span = document.createElement("span");
    span.textContent = "Divisions";
    wrap.appendChild(span);
    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "meshing-num";
    inp.title = "Nodes per meshed edge of this part's entities (integer ≥ 2)";
    inp.min = "2";
    inp.step = "1";
    inp.value = initial != null ? String(initial.divisions) : "";
    wrap.appendChild(inp);
    row.appendChild(wrap);

    const gradeWrap = document.createElement("label");
    gradeWrap.className = "meshing-part-grading-field meshing-part-structured-grading";
    const gradeSpan = document.createElement("span");
    gradeSpan.textContent = "Grading";
    gradeWrap.appendChild(gradeSpan);
    const gradeInp = document.createElement("input");
    gradeInp.type = "number";
    gradeInp.className = "meshing-num";
    gradeInp.title = "Optional non-uniform edge grading: Gmsh Progression coefficient (> 0, not 1; blank = uniform)";
    gradeInp.min = "0";
    gradeInp.step = "0.1";
    gradeInp.placeholder = "uniform";
    gradeInp.value = initial?.grading !== undefined ? String(initial.grading) : "";
    gradeWrap.appendChild(gradeInp);
    row.appendChild(gradeWrap);

    const sizeWrap = document.createElement("label");
    sizeWrap.className = "meshing-part-grading-field meshing-part-structured-size";
    const sizeInp = document.createElement("input");
    sizeInp.type = "checkbox";
    sizeInp.checked = initial?.bySize === true;
    sizeWrap.title = "Divide every edge by the mesh size. Divisions is then the least for short edges.";
    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = "Follow mesh size";
    sizeWrap.append(sizeInp, sizeSpan);
    row.appendChild(sizeWrap);

    const error = document.createElement("span");
    error.className = "meshing-part-grading-error";
    row.appendChild(error);

    const commit = () => {
      const raw = inp.value.trim();
      const gradeRaw = gradeInp.value.trim();
      if (raw === "" && gradeRaw === "") {
        error.textContent = "";
        sizeInp.checked = false;
        this.cb.onPartMeshStructured(index, undefined);
        return;
      }
      if (raw === "") {
        error.textContent = "Divisions are required when grading is set.";
        return;
      }
      const candidate: Record<string, unknown> = { divisions: Number(raw) };
      if (gradeRaw !== "") candidate.grading = Number(gradeRaw);
      if (sizeInp.checked) candidate.bySize = true;
      const valid = validateMeshStructured(candidate);
      if (!valid) {
        error.textContent = gradeRaw === "" ? "Needs an integer divisions ≥ 2." : "Needs integer divisions ≥ 2 and a grading coefficient > 0 (not 1).";
        return;
      }
      error.textContent = "";
      this.cb.onPartMeshStructured(index, valid);
    };
    inp.addEventListener("change", commit);
    gradeInp.addEventListener("change", commit);
    sizeInp.addEventListener("change", () => {
      if (sizeInp.checked && inp.value.trim() === "") inp.value = "2";
      commit();
    });

    const check = document.createElement("button");
    check.type = "button";
    check.className = "meshing-part-hex-check";
    check.textContent = "Check";
    check.title = "Check which of this part's solids can take structured or swept hexahedra, and select the faces at fault (every solid when the part lists none)";
    check.hidden = this.sourceKind === "mesh";
    check.addEventListener("click", () => this.cb.onHexCheck(index));
    row.insertBefore(check, error);
    const result = document.createElement("div");
    result.className = "meshing-part-hex-result";
    row.appendChild(result);

    return row;
  }

  private hexCheckRow(index: number): { button: HTMLButtonElement; result: HTMLElement } | null {
    const row = this.partsBody.querySelectorAll(".meshing-part-structured")[index];
    if (!row) return null;
    return { button: row.querySelector(".meshing-part-hex-check")!, result: row.querySelector(".meshing-part-hex-result")! };
  }

  /** A single line under the Struct row's Check button; `busy` holds the button until the answer. */
  renderHexCheckMessage(index: number, text: string, state: "busy" | "error" | "none" = "none"): void {
    const at = this.hexCheckRow(index);
    if (!at) return;
    at.button.disabled = state === "busy";
    at.result.textContent = text;
    at.result.classList.toggle("meshing-status-error", state === "error");
  }

  /** Forgets every earlier check: the geometry it described has changed. */
  clearHexChecks(): void {
    this.partsBody.querySelectorAll(".meshing-part-structured").forEach((_, i) => this.renderHexCheckMessage(i, ""));
  }

  renderHexCheck(index: number, solids: readonly SolidReadiness[]): void {
    this.renderHexCheckMessage(index, "");
    const at = this.hexCheckRow(index);
    if (!at) return;
    const line = (text: string, className = ""): void => {
      const el = document.createElement("div");
      el.textContent = text;
      if (className) el.className = className;
      at.result.appendChild(el);
    };
    if (solids.length === 0) line("No solid to check.");
    for (const s of solids) {
      if (s.block) line(`${s.id}: a block, ready for structured hexahedra.`, "is-ready");
      else line(`${s.id}: not a block. ${s.reasons.join("; ")}.`, "is-refused");
      if (s.sweep?.sweepable) line(`${s.id}: can be swept from ${s.sweep.from} to ${s.sweep.to}.`, "is-ready");
      else if (s.sweep && !s.block) line(`${s.id}: cannot be swept. ${s.sweep.reason}.`, "is-refused");
    }
  }

  private buildPartSweptRow(index: number, initial: MeshSwept | undefined): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "meshing-part-grading meshing-part-swept";

    const wrap = document.createElement("label");
    wrap.className = "meshing-part-grading-field";
    const span = document.createElement("span");
    span.textContent = "Hex layers";
    wrap.appendChild(span);
    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "meshing-num";
    inp.title = "Hexahedral layers along the sweep direction (integer ≥ 1)";
    inp.min = "1";
    inp.step = "1";
    inp.value = initial != null ? String(initial.layers) : "";
    wrap.appendChild(inp);
    row.appendChild(wrap);

    const error = document.createElement("span");
    error.className = "meshing-part-grading-error";
    row.appendChild(error);

    inp.addEventListener("change", () => {
      const raw = inp.value.trim();
      if (raw === "") {
        error.textContent = "";
        this.cb.onPartMeshSwept(index, undefined);
        return;
      }
      const valid = validateMeshSwept({ layers: Number(raw) });
      if (!valid) {
        error.textContent = "Needs an integer ≥ 1.";
        return;
      }
      error.textContent = "";
      this.cb.onPartMeshSwept(index, valid);
    });

    return row;
  }

  /**
   * Builds the (initially hidden) boundary-layer row for one part: wall size,
   * growth ratio and total thickness, plus a quads checkbox, an inline error
   * line and a read-only plan line ("6 rows, last 0.15, total 0.497") from
   * {@link boundaryLayerPlan}. Same contract as the grading row: all three
   * blank clears, a valid set commits, anything else shows inline and never
   * forwards.
   */
  private buildPartBoundaryLayerRow(index: number, partName: string, initial: MeshBoundaryLayer | undefined): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "meshing-part-grading meshing-part-layer";

    const field = (label: string, title: string, value: number | undefined, min: string) => {
      const wrap = document.createElement("label");
      wrap.className = "meshing-part-grading-field";
      const span = document.createElement("span");
      span.textContent = label;
      wrap.appendChild(span);
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "meshing-num";
      inp.title = title;
      inp.min = min;
      inp.step = "any";
      inp.value = value != null ? String(value) : "";
      wrap.appendChild(inp);
      row.appendChild(wrap);
      return inp;
    };
    const wallInput = field("Wall", "Height of the first row at the wall", initial?.wallSize, "0");
    const ratioInput = field("Ratio", "Growth ratio between successive rows (≥ 1)", initial?.growthRatio, "1");
    const thickInput = field("Thickness", "Total thickness of the layer stack", initial?.thickness, "0");

    const quadsWrap = document.createElement("label");
    quadsWrap.className = "meshing-part-grading-field";
    const quadsSpan = document.createElement("span");
    quadsSpan.textContent = "Quads";
    quadsWrap.appendChild(quadsSpan);
    const quadsInput = document.createElement("input");
    quadsInput.type = "checkbox";
    quadsInput.title = "Recombine the layer rows into quadrilaterals";
    quadsInput.checked = initial?.quads ?? true;
    quadsWrap.appendChild(quadsInput);
    row.appendChild(quadsWrap);

    const plan = document.createElement("span");
    plan.className = "meshing-part-layer-plan";
    row.appendChild(plan);
    const error = document.createElement("span");
    error.className = "meshing-part-grading-error";
    row.appendChild(error);

    const entry = { name: partName, plan, base: "" };
    this.layerRows.push(entry);
    const showPlan = (layer: MeshBoundaryLayer | undefined): void => {
      plan.classList.remove("is-warning");
      if (!layer) {
        entry.base = "";
        plan.textContent = "";
        return;
      }
      const p = boundaryLayerPlan(layer);
      entry.base = `${p.layers} row${p.layers === 1 ? "" : "s"}, last ${formatSize(p.lastHeight)}, total ${formatSize(p.totalThickness)}`;
      plan.textContent = entry.base;
    };
    showPlan(initial);

    const commit = () => {
      const raws = [wallInput.value.trim(), ratioInput.value.trim(), thickInput.value.trim()];
      if (raws.every((r) => r === "")) {
        error.textContent = "";
        showPlan(undefined);
        this.cb.onPartMeshBoundaryLayer(index, undefined);
        return;
      }
      const valid = validateMeshBoundaryLayer({
        wallSize: Number(raws[0]),
        growthRatio: Number(raws[1]),
        thickness: Number(raws[2]),
        quads: quadsInput.checked,
      });
      if (!valid) {
        error.textContent = "Needs wall > 0, ratio ≥ 1, thickness ≥ wall.";
        showPlan(undefined);
        return;
      }
      error.textContent = "";
      showPlan(valid);
      this.cb.onPartMeshBoundaryLayer(index, valid);
    };
    for (const inp of [wallInput, ratioInput, thickInput, quadsInput]) inp.addEventListener("change", commit);

    return row;
  }

  /**
   * Toggles the busy state for a `Generate` round-trip: disables the button
   * (so a slow WASM call can't be re-triggered while it's already running) and
   * shows the indeterminate `#meshing-progress` bar, since GMSH's `generate()`
   * is a single opaque call with no fractional progress to report.
   */
  /** Host is reading a picked size-map file (button busy text). */
  /** Shows the recommendation parsed from a handoff manifest (null = reset to the hint). */
  setRecommendedSize(
    info: { value: number; rawValue: number; rule: string; source?: string; path: string } | null,
    error?: string
  ): void {
    this.recommendedValue = info?.value ?? null;
    this.recommendedApply.hidden = true;
    this.recommendedNote.hidden = false;
    this.recommendedNote.classList.remove("meshing-status-error");
    if (error) {
      this.recommendedNote.classList.add("meshing-status-error");
      this.recommendedNote.textContent = `Recommended size: ${error}`;
      this.recommendedNote.title = "";
      return;
    }
    if (!info) {
      this.recommendedNote.textContent = "";
      this.recommendedNote.title = "";
      this.recommendedNote.hidden = true;
      return;
    }
    const converted = Math.abs(info.rawValue - info.value) > 1e-12 ? ` (manifest ${Number(info.rawValue.toPrecision(4))} → mm via unit scale)` : "";
    this.recommendedNote.textContent = `Recommended: ${Number(info.value.toPrecision(4))} mm — rule ${info.rule}${converted}`;
    this.recommendedNote.title = info.path + (info.source ? ` · source ${info.source}` : "");
    this.recommendedApply.hidden = false;
  }

  setSizeMapBusy(busy: boolean): void {
    this.sizeMapBusy = busy;
    if (!busy) this.sizeMapError = null;
    this.refreshSizeMapStatus();
  }

  /** Stores the picked file's provenance (cleared whenever samples change or options reload). */
  setSizeMapProvenance(info: {
    path: string;
    field: string;
    samples: number;
    totalPoints: number;
    sha256: string;
    warnings: string[];
  } | null): void {
    this.sizeMapProvenance = info;
    this.sizeMapError = null;
    this.refreshSizeMapStatus();
  }

  /** Shows an error under the Size map row without touching the stored samples. */
  setSizeMapError(message: string): void {
    this.sizeMapBusy = false;
    this.sizeMapError = message;
    this.refreshSizeMapStatus();
  }

  private refreshSizeMapStatus(): void {
    const options = this.lastOptions;
    const count = options?.sizeField?.length ?? 0;
    if (this.sizeMapProvenance && (this.sizeMapProvenance.samples !== count || count === 0)) {
      this.sizeMapProvenance = null;
    }
    const eligible = options != null && options.engine === "gmsh" && this.sourceKind !== "mesh";
    this.sizeMapBtn.disabled = !eligible || this.sizeMapBusy;
    this.sizeMapBtn.textContent = this.sizeMapBusy ? "Reading size map…" : "Choose size map…";
    this.sizeMapClearBtn.disabled = this.sizeMapBusy || count === 0 || !eligible;
    this.sizeMapStatus.classList.toggle("meshing-status-error", this.sizeMapError !== null);
    if (this.sizeMapError) {
      this.sizeMapStatus.textContent = this.sizeMapError;
      this.sizeMapStatus.title = this.sizeMapError;
      return;
    }
    if (!eligible) {
      this.sizeMapStatus.textContent = "Size map needs a B-rep source and the Gmsh engine.";
      this.sizeMapStatus.title = this.sizeMapStatus.textContent;
      return;
    }
    if (this.sizeMapBusy) {
      this.sizeMapStatus.textContent = "Reading size map…";
      this.sizeMapStatus.title = "";
      return;
    }
    const p = this.sizeMapProvenance;
    if (p && count > 0) {
      const base = p.path.replace(/\\/g, "/").split("/").pop() || p.path;
      const notes = p.warnings.length > 0 ? ` · ${p.warnings.length} note(s)` : "";
      this.sizeMapStatus.textContent = `${base} · field ${p.field} · ${count} sample(s)${notes}`;
      this.sizeMapStatus.title = `Size map: ${p.path}\nField: ${p.field} (${count} of ${p.totalPoints} points)\nFile SHA-256: ${p.sha256}${p.warnings.length > 0 ? `\n${p.warnings.join("\n")}` : ""}`;
      return;
    }
    this.sizeMapStatus.textContent = count > 0 ? `${count} sample(s) loaded from .mesh.json` : "None — uniform Size min/Size max sizing.";
    this.sizeMapStatus.title = count > 0 ? "Size-field samples are stored in the .mesh.json sidecar; pick a size-map file to replace them with fresh provenance." : "";
  }

  setBusy(busy: boolean, requestId?: string, message = "Generating…"): void {
    this.generateBtn.disabled = busy;
    this.remeshRun.disabled = busy;
    this.exportBtn.disabled = busy;
    this.exportFormatSelect.disabled = busy;
    this.exportUnitSelect.disabled = busy;
    this.cancelBtn.disabled = !busy || !requestId;
    this.cancelBtn.hidden = !busy || !requestId;
    if (busy && requestId) this.cancelBtn.dataset.requestId = requestId;
    else delete this.cancelBtn.dataset.requestId;
    this.progressEl.classList.toggle("active", busy);
    if (busy) {
      this.statusEl.classList.remove("meshing-status-error");
      this.statusEl.textContent = message;
    }
  }

  /**
   * Commits a new global target size, guarding pair consistency: if the new
   * `sizeMax` would drop below the current `sizeMin`, reset `sizeMin` to 0 in
   * the same patch — otherwise `validateMeshOptions`' pair rule would silently
   * reset BOTH sizes to defaults on the next sidecar reload.
   */
  private commitSizeMax(sizeMax: number): void {
    const sizeMin = this.lastOptions?.sizeMin ?? 0;
    this.cb.onOptionsChange(sizeMax < sizeMin ? { sizeMax, sizeMin: 0 } : { sizeMax });
  }

  /** Re-positions the slider and refreshes the readout/warning from current state. */
  private syncSlider(): void {
    const options = this.lastOptions;
    const hasSize = options != null && options.sizeMax !== SIZE_MAX_SENTINEL;
    this.sizeSlider.disabled = !this.extents || !hasSize;
    if (this.extents && hasSize) {
      this.sizeSlider.value = String(Math.round(sizeToSlider(options.sizeMax, this.extents.diagonal) * 1000));
    }
    this.refreshSizeReadout(hasSize ? options.sizeMax : null);
    this.markActivePreset(hasSize ? options.sizeMax : null);
  }

  /**
   * Lights the Coarse/Medium/Fine button whose size the current `sizeMax` matches
   * (within 2% — the presets are `diagonal / N`, and a value that went through the
   * slider's 0.1% steps or a round trip through the sidecar will not be bit-equal).
   * A size between presets lights none: a segmented control that always shows one
   * selected would claim a preset the size was never set to.
   */
  private markActivePreset(size: number | null): void {
    for (const { key, el } of this.presetButtons) {
      const target = this.extents ? this.extents.diagonal / PRESET_DIVISORS[key] : NaN;
      const on = size !== null && Number.isFinite(target) && Math.abs(size - target) <= target * 0.02;
      el.classList.toggle("active", on);
      el.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  /** Updates the size + estimated-element-count readout and the large-mesh warning. */
  private refreshSizeReadout(size: number | null): void {
    if (size == null) {
      this.sliderReadout.textContent = "—";
      this.warningEl.hidden = true;
      return;
    }
    if (!this.extents) {
      // Always millimetres — Gmsh's internal cascade unit, regardless of the
      // view-controls Appearance group's display-unit selector (a display-only
      // rescale of Mass Properties/Measurement; mesh-size options are never
      // rescaled, see `src/webview/units.ts`'s doc comment).
      this.sliderReadout.textContent = `${formatSize(size)} mm`;
      this.warningEl.hidden = true;
      return;
    }
    const o = this.lastOptions;
    const budget = estimateMeshBudget({
      volume: this.budgetFacts ? this.budgetFacts.volume : undefined,
      area: this.budgetFacts?.area,
      bboxSize: this.extents.size,
      bboxMin: this.extents.min,
      bboxMax: this.extents.max,
      sizeMax: size,
      dimension: o?.dimension ?? 3,
      elementOrder: o?.elementOrder ?? 1,
      elementShape: o?.elementShape ?? "simplex",
      engine: o?.engine ?? "gmsh",
      localSizing: this.partsHaveLocalSizing || (o?.refinementRegions?.length ?? 0) > 0,
      refinementRegions: o?.refinementRegions,
    });
    this.renderRegionsBreakdown(budget.regions);
    if (budget.status !== "ok") {
      this.sliderReadout.textContent = `${formatSize(size)} mm`;
      this.sliderReadout.title = budget.reason ?? "";
      this.warningEl.hidden = true;
      return;
    }
    const range = formatCountRange(budget.elements);
    const memory = `${formatBytes(budget.memoryBytes.low)}–${formatBytes(budget.memoryBytes.high)}`;
    this.sliderReadout.textContent = `${formatSize(size)} mm · ${range} el`;
    this.sliderReadout.title =
      `Estimated ${range} elements, ${formatCountRange(budget.nodes)} nodes, ~${memory} memory ` +
      `(${budget.confidence}; basis: ${budget.basis}). ` +
      budget.assumptions.join(" ");
    const over = budgetWarning(budget, o?.budgetElements);
    if (over || budget.elements.mid > LARGE_ELEMENT_COUNT) {
      const text = over ?? `Estimated ${range} elements — generation may be slow or run out of memory.`;
      this.warningEl.innerHTML = `<span class="toolbar-icon">${TOOLBAR_ICONS.warning}</span> ${text}`;
      this.warningEl.hidden = false;
    } else {
      this.warningEl.hidden = true;
    }
  }

  private renderRegionsBreakdown(regions: RegionBudgetEstimate[] | undefined): void {
    this.regionsBreakdown.textContent = "";
    if (!regions || regions.length === 0) {
      this.regionsBreakdown.hidden = true;
      return;
    }
    this.regionsBreakdown.hidden = false;
    const pctThreshold = Math.round(REGION_WARN_SHARE * 100);
    for (const r of regions) {
      const row = document.createElement("div");
      row.className = r.highImpact ? "meshing-region-row meshing-region-warn" : "meshing-region-row";
      const label = document.createElement("span");
      label.className = "meshing-region-label";
      label.textContent = `#${r.index + 1} ${r.name ? `${r.name} (${r.kind})` : r.kind}`;
      const val = document.createElement("span");
      val.className = "meshing-region-est ui-num";
      if (r.outsideBounds) {
        val.textContent = "outside model";
        row.title = "This region lies wholly outside the model's bounding box and adds 0 elements.";
      } else {
        const pct = Math.round(r.share * 100);
        val.textContent = `+${formatCount(r.addedElements.mid)} el (${pct}%)`;
        row.title =
          `Estimated +${formatCountRange(r.addedElements)} added elements (~${pct}% of total). ` +
          `Highlighted when ≥${pctThreshold}% of total or ≥${formatCount(REGION_WARN_ELEMENTS)} added elements.`;
      }
      row.append(label, val);
      this.regionsBreakdown.appendChild(row);
    }
  }

  /**
   * Sets a `<select>`'s value, tolerating values that aren't in the curated
   * option list (e.g. `MeshOptions.algorithm2D`/`algorithm3D` accept any finite
   * GMSH algorithm id per `validateMeshOptions`, but `ALGORITHM_2D`/`ALGORITHM_3D`
   * above only list the well-known ones). Assigning `.value` to a number with no
   * matching `<option>` is a silent no-op in the DOM — the select falls back to
   * displaying whatever option happens to be first, while the real model state
   * still holds the true value. Detect that failed assignment (the standard way:
   * compare `.value` after attempting the set) and, if it happened, append a
   * one-off `<option>` for the exact value before retrying, so the dropdown
   * always displays what's actually selected.
   */
  private setSelectValue(select: HTMLSelectElement, value: number): void {
    const target = String(value);
    select.value = target;
    if (select.value !== target) {
      const opt = document.createElement("option");
      opt.value = target;
      opt.textContent = `Custom (${value})`;
      select.appendChild(opt);
      select.value = target;
    }
  }

  /** A section of the panel that starts closed: a header that opens it. Its content needs the `meshing-section-body` class. */
  private foldedSection(title: string, tooltip = ""): HTMLElement {
    const section = document.createElement("div");
    section.className = "meshing-section collapsed";
    const header = document.createElement("button");
    header.className = "meshing-section-header";
    header.type = "button";
    header.title = tooltip;
    header.setAttribute("aria-expanded", "false");
    const chevron = document.createElement("span");
    chevron.className = "meshing-section-chevron";
    chevron.textContent = "▸";
    header.append(chevron, document.createTextNode(title));
    header.addEventListener("click", () => {
      const collapsed = section.classList.toggle("collapsed");
      chevron.textContent = collapsed ? "▸" : "▾";
      header.setAttribute("aria-expanded", String(!collapsed));
    });
    section.appendChild(header);
    return section;
  }

  private select(parent: HTMLElement, label: string, options: Array<[string, string]>): HTMLSelectElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "meshing-label";
    span.textContent = label;
    row.appendChild(span);

    const select = document.createElement("select");
    select.className = "meshing-select";
    for (const [value, text] of options) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      select.appendChild(opt);
    }
    row.appendChild(select);
    parent.appendChild(row);
    return select;
  }

  private textField(parent: HTMLElement, label: string, def: string): HTMLInputElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "meshing-label";
    span.textContent = label;
    row.appendChild(span);

    const input = document.createElement("input");
    input.type = "text";
    input.className = "meshing-num";
    input.value = def;
    input.spellcheck = false;
    row.appendChild(input);
    parent.appendChild(row);
    return input;
  }

  private regionsNoteIsParseError = false;
  private showRegionsNote(text: string, parseError = false): void {
    this.regionsNote.textContent = text;
    this.regionsNote.hidden = text === "";
    this.regionsNoteIsParseError = parseError && text !== "";
  }

  /** The rank controls only matter for the two Kratos MDPA export targets; grey them elsewhere. */
  private syncMdpaFields(): void {
    const mdpa = this.exportFormatSelect.value.startsWith("mdpa");
    this.mdpaRanksInput.disabled = !mdpa;
    this.mdpaMethodSelect.disabled = !mdpa || !this.lastOptions?.mdpaRanks;
  }

  private numberField(parent: HTMLElement, label: string, def: number): HTMLInputElement {
    const row = document.createElement("label");
    row.className = "ui-field";
    const span = document.createElement("span");
    span.className = "meshing-label";
    span.textContent = label;
    row.appendChild(span);

    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.min = "0";
    input.className = "meshing-num";
    input.value = String(def);
    row.appendChild(input);
    parent.appendChild(row);
    return input;
  }

  private checkboxField(parent: HTMLElement, label: string, title: string): HTMLInputElement {
    const row = document.createElement("label");
    row.className = "ui-field meshing-checkbox";
    const span = document.createElement("span");
    span.className = "meshing-label";
    span.textContent = label;
    row.appendChild(span);

    const input = document.createElement("input");
    input.type = "checkbox";
    input.title = title;
    row.appendChild(input);
    parent.appendChild(row);
    return input;
  }
}

/** "850 ms" under a second, else one-decimal seconds ("3.2 s"). */
function formatElapsed(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
