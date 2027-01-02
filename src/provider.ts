import { simulationRequest, exportSimulation } from "../../problemtypes/cad/storage.js";
import * as vscode from "vscode";
import { sizeHistogram } from "./featureSizes";
import { probedModel, variableRangeOf } from "./variableRange";
import { answerBlendSize } from "./blendSizeRequest";
import { pipeParts, pipePartsNote } from "./pipeNetworkParts";
import type { TeePartSpec } from "./pipeTeeParts";
import { effectiveOrigins, originRecordPath, serializeOriginRecord } from "./partOrigins";
import { modelOrigins } from "./partOriginsFile";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { routeFile } from "./fileRouter";
import { showDrawingSheetForm } from "./drawingSheetForm";
import { parsePatFile } from "./hatchFile";
import { readHatchFile } from "./hatchFileStore";
import { needsParts, sheetExportOptions, sheetPartOptions } from "./sheetParts";
import type { Axis } from "./printability";
import { resolveSheetSettings, type ResolvedSheetSettings, type SheetSettingsInput } from "./sheetSettings";
import {
  USER_SHEET_TEMPLATES_FILE,
  bundledSheetTemplatesPath,
  mergeSheetTemplates,
  parseSheetTemplatesJson,
  serializeSheetTemplatesJson,
} from "./sheetTemplates";
import {
  SIDECAR_KIND_LABELS,
  SidecarRevisionTracker,
  fingerprint,
  type ConflictSides,
  type SidecarKind,
} from "./sidecarRevision";
import { createKernelClient, DEFAULT_TIMEOUT_MS, JobCancelledError, type KernelClient, type ScopedPipeline } from "./kernelClient";
import { normalizeTessellationQuality, tessellationParamsFor } from "./tessellationQuality";
import { recommendedSizeFromHandoffJson, recommendedSizeInMm } from "./physicsSizeLadder";
import { detectStepLengthUnit } from "./stepUnits";
import { detectIgesLengthUnit } from "./igesUnits";
import { buildPartsFromMeshioRegions } from "./meshioRegionParts";
import { validateMmgOptions } from "./mmgOptions";
import { remeshedParts } from "./mmgParts";
import { buildMeshProvenanceNotes } from "./meshProvenanceNotes";
import { meshioCompanionCandidates } from "./meshioCompanions";
import { dropInterfaceFacets, mdpaConstraintSummary, parseMdpaConstraintLinks } from "./mdpaConstraints";
import type { MeshioCompanion } from "./meshioService";
import {
  encodeBuffer,
  type HostToWebview,
  type WebviewToHost,
  type Part,
  type Annotation,
  type ConstructionPlane,
  type Layer,
  type MeshPresetSummary,
  type ViewState,
  type SelectorSynthesizeResultEntry,
} from "./protocol";
import type { CadFormat, FileRoute, MeshParseFormat } from "./fileRouter";
import { sanitizeMeshRepairOptions, type MeshRepairOptions } from "./meshRepairOptions";
import { COMPARABLE_MESH_FORMATS, DISPLAY_ONLY_MESH_FORMATS, ambiguityCaveatFor, displayOnlyMeshMessage, hasPanelTriangles, matchExtension } from "./fileRouter";
import { bundledProcessLimitsPath, parseProcessLimits, resolvePlate, resolveProcess, type ProcessLimitsLibrary } from "./processLimits";
import { onScadDependencies, resolveEffectiveSource } from "./scadService";
import { buildPartsFromCsgColors, csgColorPartsNote, type CsgColorGroup } from "./csgColorParts";
import { buildPartsFromXcafFacts, xcafLayerPartsNote, type XcafLayerFactsReport } from "./xcafLayerParts";
import { formatPmiDimension } from "./xcafPmi";
import { PALETTE } from "./webview/partsModel";
import { readScadSettings } from "./scadSettings";
import { parseScadParameters, validateScadOverrides } from "./scadParams";
import type { ScadValue } from "./scadParams";
import { connectSpaceMouse, disconnectSpaceMouse } from "./spaceMouse";
import { isMeshioFieldFailure, describeMeshioFieldFailure, isHealableSizeError, AUTO_DECIMATE_TARGET_TRIANGLES, stlBytesForHeal, decimatedInfo } from "./meshioService";
import { validateMergeFacets } from "./meshFacetMerge";
import { validateMeshioOpSpec } from "./meshioOps";
import { SVG_VIEWS } from "./svgSilhouette";
import type { CompareSource } from "./modelDiffHost";
import { resolveExternalBuffers, type GltfExternalBuffers } from "./gltfParser";
import { exportTargetsFor, isBRepExportTarget, EXPORT_EXTENSION, EXPORT_LABEL, UNIT_CONVERTIBLE_FORMATS, MESH_SAVE_IN_PLACE_FORMATS, SAVE_IN_PLACE_FORMATS } from "./exportTargets";
import { normalizeDetailEdgeAreaRatio } from "./detailEdges";
import { resolveSizeFieldFile } from "./sizeFieldFile";
import { readParts, readPartsFile, writeParts, sidecarUri } from "./partsStore";
import { readLayers, writeLayers, layersSidecarUri } from "./layersStore";
import { readAnnotations, writeAnnotations, annotationsSidecarUri } from "./annotationsStore";
import { readPlanes, writePlanes, planesSidecarUri } from "./planesStore";
import { readScadOverrides, writeScadOverrides, scadOverridesSidecarUri } from "./scadOverridesStore";
import { readEdits, writeEdits, editsSidecarUri } from "./editsStore";
import { describeSketchConstraint, MAX_SKETCH_CONSTRAINTS, remapSketchConstraints, sameIndices, validateSketchConstraints, type SketchConstraint } from "./sketchConstraints";
import { prepareSketchDimension } from "./sketchDimension";
import { createSketchEntities, validateSketchCreateRequest } from "./sketchCreate";
import { addReferences, describeFaceSketch, planFaceSketch } from "./sketchFromFace";
import { planeOfSketch } from "./edgeReference";
import type { Vec3 } from "./editOps";
import { LiveSketches } from "./sketchHost";
import { withValues } from "./sketchFollow";
import { mergeFrameProfileLibraries } from "./frameMembers";
import { midSurfacePartsFromFact, midSurfacePartsNote, type MidSurfaceOpFact } from "./midSurface";
import { extendSketchOp, trimSketchOp } from "./sketchTrimExtend";
import type { SketchSolveReport } from "./sketchSolver";
import { assertNotDirty } from "./dirtyGuard";
import {
  beginSave,
  endSave,
  savePaths,
  recoverInterruptedSave,
  type SaveRecoveryDeps,
  type SaveRecoveryResult,
} from "./saveRecovery";
import type { EditOp, EditOpKind } from "./editOps";
import { validateEditOp } from "./editOps";
import type { ParamVariable } from "./editVariables";
import { carryStored } from "./explodedViews";
import { AssemblyHost } from "./assemblyHost";
import { RulesHost } from "./rulesHost";
import { resolvePlaneRefs } from "./planeRefs";
import { readMeshOptions, readMeshOptionsWithNotes, writeMeshOptions, writeGeoScript, meshOptionsSidecarUri, geoScriptUri } from "./meshOptionsStore";
import { readViewState, writeViewState, viewStateSidecarUri } from "./viewStateStore";
import { writeCustomBackup, restoreCustomBackup } from "./customBackup";
import type { MeshGenerationInput } from "./gmshService";
import type { MeshioMetadataSummary } from "./meshioService";
import { meshExportFormat, companionSaveName, constraintExportWarning, MESH_EXPORT_FORMATS, type MeshExportFormatId } from "./meshExportFormats";
import { rankFileName, partitionManifestName, partitionManifestJson, partitionWarnings, PARTITION_LAYOUT_NOTE } from "./mdpaPartition";
import { SIZE_MAX_SENTINEL, applyStlPartSizeOverride, scaleMeshOptionsForUnit, scalePartsMeshSizeForUnit } from "./meshOptions";
import type { MeshOptions } from "./meshOptions";
import { viewerBodyHtml } from "./viewerDom";
import { normalizeViewerDefaults } from "./viewerDefaults";
import { formatDisplayNumber, selectPlural } from "./localeFormat";
import { buildPreprocessZip, readPreprocessZip } from "./preprocessArchive";
import { emptyPartsFile, parsePartsJson, type PartsFile } from "./partsSidecar";
import { parseLayersFile, layersWithDefault, resolveLayerDrawFilter, type LayerDrawSubset } from "./layersSidecar";
import { parseAnnotationsJson } from "./annotationsSidecar";
import { parsePlanesJson } from "./planesSidecar";
import { parseScadOverridesJson } from "./scadOverridesSidecar";
import { isExternalAppend, parseEditsJson, replayTail } from "./editsSidecar";
import { parseMeshJson } from "./meshOptionsSidecar";
import { DISPLAY_UNITS, displayUnitFromUnitName, unitScaleFactor, type DisplayUnit } from "./lengthUnits";
import { scaleStlBytes } from "./stlParser";
import { isMeshSourceRoute, isMeshioBoundaryRoute, resolveMeshSourceInput } from "./meshSourceInput";
import { createKernelLanes } from "./kernelLanes";
import type { KernelLanes } from "./laneRunner";
import { runMeshSweep, validateSweepSizes, sweepOutputName, SWEEP_NOTE } from "./meshSweep";
import { getNonce } from "./nonce";
import { showLatestWhatsNew } from "./whatsNew";
import { bundledSamplesDir, parseSampleIndex } from "./samples";
import { buildIssueDraft, issueUrl } from "./issueDraft";
import { runCompareModelsCommand } from "./modelComparePanel";
import { REVISION_EXTENSIONS, runCarryParts } from "./partsRevisionRequest";
import { runBatchExportCommand } from "./batchExportCommand";
import { runPrepReportCommand } from "./prepReportCommand";
import { buildExportHandoffManifest, exportFrameMeshTool } from "./mcpTools";
import { HANDOFF_MANIFEST_SUFFIX, serializeHandoffManifest } from "./handoffManifest";
import { mergeScriptOverrides, parseScriptLibraryJson, scriptParameters, serializeScriptLibraryJson } from "./scriptLibrary";
import { bundledMacrosPath, mergeScriptLibraries } from "./starterMacros";
import {
  bundledMeshPresetsPath,
  effectivePresetOptions,
  mergePresetLibraries,
  parseMeshPresetsJson,
  serializeMeshPresetsJson,
} from "./meshPresets";
import { FIT_TO_CAD_LEVELS } from "./fitToCadLevels";
import { emitPrimitiveOps } from "./primitiveEmit";
import { compileParametricScript } from "./parametricScript";
import { evaluateVariables, resolveEditOps } from "./editVariables";
import { effectiveVariables, applySuppression, findConfiguration, validateConfigurationState, type Configuration, type ConfigurationState } from "./configurations";
import { fetchThumbnail, ThumbCache } from "./standardPartsThumbs";
import * as path from "path";
import * as os from "os";

/** Debounce window for autosaving the parts/edits/mesh-options sidecars after changes. */
const PARTS_SAVE_DEBOUNCE_MS = 500;

/** The guaranteed-empty metadata an OpenFOAM import always reports — meshio++'s
 * OpenFOAM reader surfaces no regions and no point/cell/field data to JS (patch
 * names ride an unexposed C++ side-channel struct), so `handleMeshio` skips the
 * `readMeshioMetadata` round trip entirely for that format rather than staging
 * the whole case into MEMFS a second time for a structurally empty answer. */
const EMPTY_MESHIO_METADATA: MeshioMetadataSummary = { regions: [], pointDataNames: [], cellDataNames: [], fieldDataNames: [] };
/** Settle window for the external-change file watchers below — short enough
 * to reconcile promptly, long enough to avoid reading a file mid-write by
 * another process. */
const EXTERNAL_CHANGE_DEBOUNCE_MS = 300;

const BREP_FORMATS: ReadonlySet<CadFormat> = new Set(["step", "iges", "brep"]);

/** Parallel thumbnail fetches per page (roadmap Tier 1 "Standard-parts
 * thumbnails") — bounded so one 20-result page cannot open 20 connections
 * at once; failures resolve individually to absent (text fallback). */
const THUMB_FETCH_CONCURRENCY = 4;

/**
 * Reads a `.gltf`'s sibling `.bin` buffers, when the source is glTF at all.
 *
 * `gltfParser.ts` deliberately has no I/O capability (it stays pure so it
 * unit-tests and runs unchanged in the kernel worker), so whichever caller
 * has one resolves the buffers and passes them in; `resolveExternalBuffers`
 * itself refuses anything that isn't a plain relative path beside the model.
 * Returns `undefined` for every other format, and for a `.glb` or a `.gltf`
 * with embedded `data:` buffers there is simply nothing to read (a Draco/meshopt
 * file additionally gets its decoded geometry — see `GltfDecoder`).
 */
async function resolveGltfBuffersFor(
  uri: vscode.Uri,
  format: CadFormat,
  bytes: Uint8Array,
  decode: GltfDecoder
): Promise<GltfExternalBuffers | undefined> {
  if (format !== "gltf") return undefined;
  return resolveExternalBuffers(
    bytes,
    async (relative) => {
      try {
        return await vscode.workspace.fs.readFile(vscode.Uri.joinPath(uri, "..", relative));
      } catch {
        return undefined;
      }
    },
    decode
  );
}

/** Expands a Draco/meshopt-compressed glTF's geometry in the kernel worker (the
 * decoders are WASM and never run in this process) into the reserved
 * `decoded:` entries the synchronous parser consumes. Called only for a file
 * that actually uses compression. */
type GltfDecoder = (bytes: Uint8Array, external: GltfExternalBuffers) => Promise<GltfExternalBuffers>;

/**
 * Reads whatever sibling files a meshio++ multi-file/companion format needs
 * beside `uri` — the same "candidate list is pure, disk I/O is per-consumer"
 * split `resolveGltfBuffersFor` above already established for glTF's
 * external buffers. `meshioCompanionCandidates` (pure, `meshioCompanions.ts`)
 * decides WHICH basenames to look for; a missing one is silently skipped
 * (`try { readFile } catch { undefined }`, filtered out below) — a
 * self-contained source (an XDMF using the "XML"/"Binary" data formats, or
 * any single-file format) correctly yields `[]` with no wasted round trip.
 */
async function resolveMeshioCompanionsFor(uri: vscode.Uri, basename: string, meshioFormat: string, bytes: Uint8Array): Promise<MeshioCompanion[]> {
  const primaryText = meshioFormat === "xdmf" ? Buffer.from(bytes).toString("utf8") : undefined;
  const candidates = meshioCompanionCandidates(basename, meshioFormat, primaryText);
  if (candidates.length === 0) return [];
  const resolved = await Promise.all(
    candidates.map(async (name): Promise<MeshioCompanion | undefined> => {
      try {
        return { name, bytes: await vscode.workspace.fs.readFile(vscode.Uri.joinPath(uri, "..", name)) };
      } catch {
        return undefined;
      }
    })
  );
  return resolved.filter((c): c is MeshioCompanion => c !== undefined);
}

interface PendingExport {
  resolve: (result: { data: string; binary: boolean }) => void;
  reject: (err: Error) => void;
}

interface MeshingJobScope {
  documentKey: string;
  requestId: string;
  owner: string;
  controller: AbortController;
  state: "running" | "cancelling";
}

/**
 * Handle to the currently-focused CAD-Preview editor, so the VS Code
 * commands/keybindings (which carry no per-document context) can drive the
 * same actions as the in-webview File menu.
 */
interface EditorSession {
  readonly uri: vscode.Uri;
  /** Export the model (quick-pick + save dialog) — shared by Save As and Export. */
  export(): void;
  /** Immediately flush the parts/edits/mesh sidecars (bypassing the debounce). */
  save(): Promise<void>;
  /** Flushes sidecars, then packages the source + whichever sidecars exist into a `.zip`. */
  savePreprocess(): void;
  /** Save the current 3D view as a PNG (save dialog). */
  screenshot(): void;
  /** Assemble a redacted issue draft for the first failed op (or the whole model), open it for review. */
  reportIssue(): void;
  /** Export a 2D outline (silhouette) of the model as an SVG drawing. */
  exportSvg(): void;
  /** Export a 2D outline (silhouette) of the model as a DXF drawing. */
  exportDxf(): void;
  /** File ▸ Export Technical Drawing… (hidden-line removal). */
  exportDrawing(): void;
  /** File ▸ Export Drawing Sheet… (several views, shared scale, title block). */
  exportSheet(): void;
  /** Generate and export an FE mesh (format + unit quick-picks, then a save dialog). */
  exportMesh(): void;
  /** Frame the webview's transient selection in the focused pane
   * (roadmap Tier 1 "Zoom to selection") — fire-and-forget. */
  zoomToSelection(): void;
  /** Post a message to this session's webview — the registry entry for the
   * linked-cameras relay (roadmap "Split view", Phase 3). */
  post(msg: HostToWebview): void;
}

/** Editable custom document (Tier 0 Phase 2): the URI plus nothing — all
 * mutable state (op list, parts, watermark, …) lives in the per-document
 * `resolveCustomEditor` closure, reached via the savers map below. */
class CadDocument implements vscode.CustomDocument {
  constructor(public readonly uri: vscode.Uri) {}
  dispose(): void {
    /* no resources to release */
  }
}

/**
 * Renders supported CAD/mesh files in a Three.js webview.
 *
 * For mesh formats the file is exposed to the webview via `asWebviewUri` and parsed
 * there by a native Three.js loader. (B-rep formats will be tessellated in the host
 * and sent as geometry buffers in a later milestone.)
 */
export class CadPreviewProvider implements vscode.CustomEditorProvider<CadDocument> {
  public static readonly viewType = "cad-preview.mesh";

  /**
   * Fires for every host→webview message, so the integration suite can observe
   * flows whose only effect is a `postMessage`.
   *
   * This exists for exactly one reason: the six external-change file watchers
   * (`watchForExternalChange` below) reconcile by posting to the webview and
   * nothing else — no return value, no disk write, no output channel, and the
   * callbacks are fire-and-forget — so without this they are unobservable and
   * therefore untestable from the host side.
   *
   * **Inert in production.** `extension.ts` only surfaces it when
   * `context.extensionMode === vscode.ExtensionMode.Test`; nothing subscribes
   * otherwise, and an `EventEmitter` with no listeners costs a function call
   * per posted message. It is deliberately NOT part of the extension's public
   * API surface.
   */
  private static readonly postedEmitter = new vscode.EventEmitter<HostToWebview>();
  public static readonly onDidPostMessage = CadPreviewProvider.postedEmitter.event;

  /** The focused editor, tracked so commands/keybindings can reach it. */
  private activeSession?: EditorSession;

  /**
   * Tier 0 Phase 2 — dirty tracking. Firing this event marks the editor dirty;
   * VS Code clears it when `saveCustomDocument`/`revertCustomDocument`
   * completes. Only `CustomDocumentContentChangeEvent` is ever fired (never
   * `CustomDocumentEditEvent` — the webview owns the undo stack, and the API
   * requires one kind or the other, never mixed). Dirty means exactly one
   * thing: the op list has an unbaked tail for a source that can bake it
   * (`currentEdits.length > currentBakedThrough` on step/iges/brep for B-rep,
   * and on stl/obj/ply for mesh save-in-place — Tier 0 Phase 3) —
   * sidecar-only changes never dirty the document (they're covered by the
   * ~500 ms autosave plus the explicit File-Save flush).
   */
  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<vscode.CustomDocumentContentChangeEvent<CadDocument>>();
  public readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  /** Per-document save/revert closures for `saveCustomDocument`/`revertCustomDocument`
   * (they mutate `resolveCustomEditor` state no class method can reach).
   * Registered at the end of `resolveCustomEditor`, removed on dispose alongside the session entry below.
   * `markDirty` fires the dirty event exactly like a webview `editsChanged`
   * would — the suite uses it because it cannot push ops through the webview,
   * and a dirty tab is also what keeps VS Code from auto-closing the editor
   * when the save's rename-overwrite briefly reads as a file delete. */
  private readonly documentSavers = new Map<
    string,
    {
      save: () => Promise<void>;
      revert: () => Promise<void>;
      markDirty: () => void;
      receive: (msg: WebviewToHost) => Promise<void>;
    }
  >();

  /**
   * The live provider instance, for the Test-only `testSaveDocument` /
   * `testRevertDocument` seam below. Set in `register()` — there is exactly
   * one provider per extension-host process.
   */
  private static lastProvider: CadPreviewProvider | undefined;

  /**
   * Test-only: serializes the webview's `exportMesh` round trip without a
   * webview. The integration VS Code runs with software/no WebGL, so no
   * Three.js scene exists to serialize and a mesh save can never complete
   * there — the round trip itself is covered by `test:webview`'s
   * mesh-exporter cases instead. When set, `bakeMeshToSource` writes these
   * bytes (keyed by the source format) and exercises the REAL remainder of
   * the save: modal, `.bak`, tmp+rename, watcher guard, watermark, reload.
   * `undefined` (production, and every non-mesh-save test) keeps the
   * webview round trip. Never set outside the integration suite.
   */
  public static testExportMeshStub: ((format: string) => Uint8Array | undefined) | undefined;

  /** Test-only: invokes the real `saveDocumentSource` join for an open document. */
  public static async testSaveDocument(uri: vscode.Uri): Promise<void> {
    const savers = CadPreviewProvider.lastProvider?.documentSavers.get(uri.toString());
    if (!savers) throw new Error(`No open CAD Preview session for ${uri.fsPath} — open the document first.`);
    await savers.save();
  }

  /**
   * Test-only: invokes the real `saveCustomDocumentAs` copy for an open
   * document. The workbench's own Save As dialog is native UI the modal stubs
   * cannot intercept, so the suite calls the copy join directly — the dialog
   * itself is not what's under test.
   */
  public static async testSaveDocumentAs(uri: vscode.Uri, destination: vscode.Uri): Promise<void> {
    const provider = CadPreviewProvider.lastProvider;
    if (!provider) throw new Error("No live provider — open a document first.");
    await provider.saveCustomDocumentAs(new CadDocument(uri), destination);
  }

  /**
   * Test-only: marks the document dirty, exactly as a webview `editsChanged`
   * post would. Beyond fidelity (a real save always runs on a dirty tab), a
   * dirty tab is what keeps VS Code from auto-closing the editor when the
   * save's temp-sibling rename-overwrite momentarily reads as a file delete —
   * a clean tab vanishes mid-save and every later post throws
   * "Webview is disposed".
   */
  public static markDirtyDocument(uri: vscode.Uri): void {
    const savers = CadPreviewProvider.lastProvider?.documentSavers.get(uri.toString());
    if (!savers) throw new Error(`No open CAD Preview session for ${uri.fsPath} — open the document first.`);
    savers.markDirty();
  }

  /** Test-only: delivers `msg` to the document's real webview-message
   * handler, exactly as if its webview had posted it (the suite cannot post
   * into a webview itself). */
  public static async simulateWebviewMessage(uri: vscode.Uri, msg: WebviewToHost): Promise<void> {
    const savers = CadPreviewProvider.lastProvider?.documentSavers.get(uri.toString());
    if (!savers) throw new Error(`No open CAD Preview session for ${uri.fsPath} — open the document first.`);
    await savers.receive(msg);
  }

  /** Test-only: invokes the real `revertToSavePoint` join for an open document. */
  public static async testRevertDocument(uri: vscode.Uri): Promise<void> {
    const savers = CadPreviewProvider.lastProvider?.documentSavers.get(uri.toString());
    if (!savers) throw new Error(`No open CAD Preview session for ${uri.fsPath} — open the document first.`);
    await savers.revert();
  }

  /** Every open editor session, keyed by `uri.toString()` — the host relay
   * for linked cameras (roadmap "Split view", Phase 3). Two webviews cannot
   * talk to each other, so `viewChanged` fans out through this registry;
   * `activeSession` stays the single "which tab has focus" router for
   * keybindings, independent of this. */
  private readonly sessions = new Map<string, EditorSession>();

  /** Provider-level linked-cameras flag — one on/off for all open tabs
   * (roadmap "Split view", Phase 3). Session-only, not persisted. */
  private camerasLinked = false;

  /**
   * The one kernel-worker child process (+ its request queue) for this whole
   * extension-host instance (roadmap "OCCT in a forked child process",
   * Phase 2+3 — see AGENTS.md) — created once here, NOT per-document, since
   * the underlying child is itself shared across every open document (same
   * "one child per parent process" design Phase 0+1 already established for
   * the MCP server). Every kernel call in this file goes through it instead
   * of importing `occtService.ts`/`gmshService.ts`/etc. directly.
   */
  private readonly pipeline: KernelClient;
  /** See `GltfDecoder`. An arrow property so call sites can pass it bare; it
   * reads `this.pipeline` only when called, long after the constructor. */
  private readonly decodeGltf = (bytes: Uint8Array, external: GltfExternalBuffers): Promise<GltfExternalBuffers> =>
    this.pipeline.decodeGltfGeometry(this.context.extensionPath, bytes, external);

  /** The last drawing-sheet settings used this session (pre-fills the form). */
  private lastSheetSettings: SheetSettingsInput | undefined;
  private readonly cancelledVariableSweeps = new Set<string>();

  /** Per-document owner-scoped views of `pipeline`, keyed by `uri.toString()`. */
  private readonly scopedPipelines = new Map<string, ScopedPipeline>();
  private readonly meshingJobScope = new AsyncLocalStorage<MeshingJobScope>();
  private readonly meshingJobs = new Map<string, MeshingJobScope>();

  /**
   * The triangle bytes a panel works on: the file itself, or, for 3MF, the
   * millimetre STL boundary meshio++ extracts (as the headless tools do).
   */
  private async readHostMesh(uri: vscode.Uri, format: CadFormat): Promise<{ bytes: Uint8Array; format: MeshParseFormat; external?: GltfExternalBuffers }> {
    const bytes = await vscode.workspace.fs.readFile(uri);
    if (format === "3mf") {
      return { bytes: await this.docPipeline(uri).convertToStlBoundary(bytes, "3mf", path.basename(uri.fsPath), []), format: "stl" };
    }
    return { bytes, format: format as MeshParseFormat, external: await resolveGltfBuffersFor(uri, format, bytes, this.decodeGltf) };
  }

  /** The owner-scoped pipeline for one document (memoized; dropped on dispose). */
  private docPipeline(uri: vscode.Uri): ScopedPipeline {
    const key = uri.toString();
    const meshJob = this.meshingJobScope.getStore();
    if (meshJob?.documentKey === key) {
      return this.pipeline.withJob({ owner: meshJob.owner, signal: meshJob.controller.signal, timeoutMs: kernelTimeoutMs() });
    }
    let scoped = this.scopedPipelines.get(key);
    if (!scoped) {
      scoped = this.pipeline.withJob({ owner: key, timeoutMs: kernelTimeoutMs() });
      this.scopedPipelines.set(key, scoped);
    }
    return scoped;
  }

  /** Extra kernel processes for one batch or sweep (`cadPreview.parallelJobs`); `job` cancels them with it. */
  private kernelLanes(main: ScopedPipeline | KernelClient, job: { signal?: AbortSignal }): KernelLanes {
    return createKernelLanes({
      extensionPath: this.context.extensionPath,
      main,
      memoryLimitMb: kernelMemoryLimitMb(),
      setting: () => vscode.workspace.getConfiguration("cadPreview").get<number>("parallelJobs") ?? 0,
      jobOptions: () => ({ ...job, timeoutMs: kernelTimeoutMs() }),
    });
  }

  private meshingJobKey(uri: vscode.Uri, requestId: string): string {
    return `${uri.toString()}\0${requestId}`;
  }

  private async runMeshingJob<T>(uri: vscode.Uri, requestId: string, post: (msg: HostToWebview) => void, action: () => Promise<T>): Promise<T> {
    if (!requestId.trim()) throw new Error("Meshing jobs require a request id.");
    const documentKey = uri.toString();
    const key = this.meshingJobKey(uri, requestId);
    if (this.meshingJobs.has(key)) throw new Error(`Meshing request ${requestId} is already active for this document.`);
    const job: MeshingJobScope = {
      documentKey,
      requestId,
      owner: `mesh:${documentKey}:${requestId}`,
      controller: new AbortController(),
      state: "running",
    };
    this.meshingJobs.set(key, job);
    try {
      return await this.meshingJobScope.run(job, action);
    } finally {
      if (this.meshingJobs.get(key) === job) this.meshingJobs.delete(key);
      try { post({ type: "meshingJobSettled", requestId }); } catch { /* The editor may have closed while the kernel call settled. */ }
    }
  }

  private cancelMeshingJob(uri: vscode.Uri, requestId: string): MeshingJobScope | undefined {
    const job = this.meshingJobs.get(this.meshingJobKey(uri, requestId));
    if (!job || job.state === "cancelling") return job;
    job.state = "cancelling";
    job.controller.abort(new JobCancelledError("meshing job"));
    this.pipeline.cancel({ owner: job.owner });
    return job;
  }

  private assertMeshingJobActive(): void {
    const job = this.meshingJobScope.getStore();
    if (job?.controller.signal.aborted) throw new JobCancelledError("meshing job");
  }

  /**
   * Thumbnail bytes by `pngUrl`, shared across every open document (the
   * catalog is document-independent). Session-scoped by construction —
   * nothing persists it. Only successful fetches are stored; failures are
   * retried next time rather than negatively cached.
   */
  private readonly thumbsCache = new ThumbCache();

  constructor(private readonly context: vscode.ExtensionContext) {
    // Assigned in the constructor body, not a field initializer, so there is
    // no ambiguity about running after the `context` parameter property is
    // set (field initializers and parameter-property assignment ordering is
    // a real TS subtlety not worth relying on here).
    this.pipeline = createKernelClient(this.context.extensionPath, { memoryLimitMb: kernelMemoryLimitMb() });
    // One child serves every open document, so its readiness is one fact for
    // all of them: fan every change out to every session's status bar.
    this.pipeline.onKernelState((state) => {
      for (const s of this.sessions.values()) s.post({ type: "kernelStatus", state });
    });
  }

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new CadPreviewProvider(context);
    CadPreviewProvider.lastProvider = provider;
    const editorDisposable = vscode.window.registerCustomEditorProvider(
      CadPreviewProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: false,
      }
    );
    return vscode.Disposable.from(editorDisposable, ...provider.registerCommands());
  }

  /**
   * Registers the File-menu commands. `open` and `whatsNew` are standalone
   * (host-only, no focused editor needed); the others delegate to whichever
   * editor is focused (`activeSession`) so the keybindings and Command
   * Palette entries mirror the in-webview File menu.
   */
  private registerCommands(): vscode.Disposable[] {
    const withSession = (fn: (s: EditorSession) => void) => () => {
      if (this.activeSession) fn(this.activeSession);
    };
    return [
      vscode.commands.registerCommand("cad-preview.open", () => void this.openFileDialog()),
      // Deliberately NOT `withSession` — like `open`/`loadPreprocess`, this
      // creates a document and so must work with no CAD tab focused.
      vscode.commands.registerCommand("cad-preview.new", () => void this.newBlankModelDialog()),
      // Session-free too: copies a bundled sample into a chosen folder, then opens the COPY.
      vscode.commands.registerCommand("cad-preview.openSample", () => void this.openSampleDialog()),
      vscode.commands.registerCommand("cad-preview.save", withSession((s) => void s.save())),
      vscode.commands.registerCommand("cad-preview.saveAs", withSession((s) => s.export())),
      vscode.commands.registerCommand("cad-preview.export", withSession((s) => s.export())),
      vscode.commands.registerCommand("cad-preview.savePreprocess", withSession((s) => s.savePreprocess())),
      vscode.commands.registerCommand("cad-preview.loadPreprocess", () => void this.loadPreprocessDialog()),
      vscode.commands.registerCommand("cad-preview.whatsNew", () => void showLatestWhatsNew(this.context)),
      vscode.commands.registerCommand("cad-preview.reportIssue", withSession((s) => s.reportIssue())),
      vscode.commands.registerCommand("cad-preview.screenshot", withSession((s) => s.screenshot())),
      vscode.commands.registerCommand("cad-preview.exportSvg", withSession((s) => s.exportSvg())),
      vscode.commands.registerCommand("cad-preview.exportDxf", withSession((s) => s.exportDxf())),
      vscode.commands.registerCommand("cad-preview.exportDrawing", withSession((s) => s.exportDrawing())),
      vscode.commands.registerCommand("cad-preview.exportSheet", withSession((s) => s.exportSheet())),
      vscode.commands.registerCommand("cad-preview.exportMesh", withSession((s) => s.exportMesh())),
      vscode.commands.registerCommand("cad-preview.zoomToSelection", withSession((s) => s.zoomToSelection())),
      vscode.commands.registerCommand("cad-preview.compareModels", () =>
        void runCompareModelsCommand(this.context, this.pipeline, this.activeSession?.uri)
      ),
      // Session-free, like compareModels: runs the batch over files on disk,
      // never through (or opening) an editor.
      // Uses the focused tab when there is one (flushing its sidecars first so
      // the report reads what the user sees), otherwise asks for a file.
      vscode.commands.registerCommand("cad-preview.prepReport", () =>
        runPrepReportCommand(this.context, this.pipeline, this.activeSession?.uri, async () => {
          await this.activeSession?.save();
        }).then(undefined, (err) => vscode.window.showErrorMessage(vscode.l10n.t("Preparation report failed: {0}", String((err as Error)?.message ?? err))))
      ),
      vscode.commands.registerCommand("cad-preview.batchExport", () =>
        // Forward the resolved result so `executeCommand` callers can read the
        // per-row statuses/errors; the error path still surfaces a message.
        runBatchExportCommand(this.context, this.pipeline, (main, signal) => this.kernelLanes(main, { signal })).then(
          (r) => r,
          (err) => {
            void vscode.window.showErrorMessage(vscode.l10n.t("Batch export failed: {0}", String((err as Error)?.message ?? err)));
            return undefined;
          }
        )
      ),
      // SpaceMouse 6DOF input — deliberately NOT
      // `withSession`: the device is global, not per-tab; motion events
      // route to whichever session is focused at event time (or drop when
      // none is). Connect is explicit opt-in only — never auto-started from
      // `activate()`, mirroring the lazy-WASM rule.
      vscode.commands.registerCommand("cad-preview.spaceMouseConnect", () =>
        void (async () => {
          try {
            const { name, note } = await connectSpaceMouse((motion, buttons) => {
              this.activeSession?.post({ type: "spacemouse", motion, buttons });
            });
            void vscode.window.showInformationMessage(
              note
                ? vscode.l10n.t("SpaceMouse connected: {0} — {1}", name, note)
                : vscode.l10n.t("SpaceMouse connected: {0}", name)
            );
          } catch (err) {
            void vscode.window.showErrorMessage(vscode.l10n.t("SpaceMouse: {0}", (err as Error).message));
          }
        })()
      ),
      vscode.commands.registerCommand("cad-preview.spaceMouseDisconnect", () => {
        disconnectSpaceMouse();
        void vscode.window.showInformationMessage(vscode.l10n.t("SpaceMouse disconnected."));
      }),
    ];
  }

  /** Shows an open dialog and hands the chosen file to this custom editor. */
  private async openFileDialog(): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: vscode.l10n.t("Open in CAD Preview"),
      filters: {
        // Mirrors `fileRouter.ts`'s EXTENSION_MAP. VS Code matches these against
        // the final dot-segment only, so GiD's compound `post.msh` is covered by
        // the plain `msh` entry — a separate "post.msh" entry would never match.
        "CAD / Mesh": [
          "stl", "obj", "ply", "gltf", "glb", "3mf", "dae", "amf", "usd", "usda", "usdc", "usdz", "wrl", "fbx", "step", "stp", "iges", "igs", "brep", "csg", "scad", "FCStd", "fcstd", "xao",
          "vtk", "vtu", "med", "cgns", "exo", "e", "xdmf", "mdpa", "foam",
          "msh", "msh2", "inp", "unv", "su2", "mesh", "bdf",
        ],
      },
    });
    if (uris?.[0]) {
      await vscode.commands.executeCommand("vscode.openWith", uris[0], CadPreviewProvider.viewType);
    }
  }

  /** Opens a file dropped onto the viewer (drag-and-drop) at an already-known path. */
  private async openPathInEditor(path: string): Promise<void> {
    await vscode.commands.executeCommand("vscode.openWith", vscode.Uri.file(path), CadPreviewProvider.viewType);
  }

  /**
   * File ▸ New Blank Model… — creates an empty B-rep document and opens it,
   * so the Edits panel's creation ops (Box/Sphere/…, 2D sketches, wireframe
   * points/lines/arcs → Surface → Volume) can be used from scratch rather
   * than only on top of someone else's model. Those ops already need no
   * existing operands (`occtOperations.addPrimitive` appends into
   * `compound(existing + new)`, and "existing" being empty is fine); the only
   * thing missing was a document to start from.
   *
   * **The source file is an EMPTY COMPOUND and stays that way.** Everything
   * the user authors lives in the replayable `<file>.brep.edits.json`
   * op-list, exactly as it does for an edited `bull.stp` — the read-only-CAD
   * invariant is untouched. Writing the file here does not bend it either:
   * creation happens BEFORE any editor session exists, precisely like
   * `loadPreprocessDialog` and `handlePromoteToBrep` already do.
   *
   * **`.brep`, not `.step`**, even though a probe confirmed all three writers
   * accept an empty compound: BREP is OCCT's own native serialization, it
   * carries no unit header to declare for geometry that isn't there yet, and
   * it skips `handleBRep`'s STEP/IGES `latin1` unit-detection path entirely.
    * Consequence, now that `exportTargetsFor` offers a B-rep source its own
    * format for save-in-place: Export… offers BREP (save in place) first,
    * then STEP/IGES + every mesh target.
   *
   * Host-only and session-free, like `openFileDialog`/`loadPreprocessDialog`
   * — it must work with no CAD tab focused at all.
   */
  private async newBlankModelDialog(): Promise<void> {
    try {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
      const destUri = await vscode.window.showSaveDialog({
        defaultUri: folder ? vscode.Uri.joinPath(folder, "untitled.brep") : undefined,
        saveLabel: vscode.l10n.t("Create"),
        filters: { [vscode.l10n.t("CAD (B-rep)")]: ["brep"] },
      });
      if (!destUri) return;

      // The dialog's filter is advisory on some platforms, so verify the
      // extension actually routes — the same cross-check, and the same
      // reasoning, as `loadPreprocessDialog`'s.
      const route = routeFile(destUri.path);
      if (!route || route.strategy !== "occt" || route.format !== "brep") {
        void vscode.window.showErrorMessage(
          vscode.l10n.t("A blank model must be created as a .brep file — \"{0}\" is not one.", destUri.path.slice(destUri.path.lastIndexOf("/") + 1))
        );
        return;
      }

      // Refuse to overwrite. Blanking an existing model would leave its own
      // `.edits.json` replaying against an empty base — geometry that looks
      // plausible and is silently wrong, which is the failure mode this
      // codebase rejects features over. VS Code's own overwrite prompt reads
      // as routine and is easy to click through, so this refuses explicitly
      // and names the fix, per the `dirtyGuard`/`assertNotSourcePath`
      // convention.
      let exists = true;
      try {
        await vscode.workspace.fs.stat(destUri);
      } catch {
        exists = false;
      }
      if (exists) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t("\"{0}\" already exists. New Blank Model only creates new files — use File ▸ Open… to open the existing one.", destUri.path.slice(destUri.path.lastIndexOf("/") + 1))
        );
        return;
      }

      // Reuses the pipeline function `decompose_to_primitives` already goes
      // through; an empty op list is a supported input (see its doc comment).
      const built = await this.pipeline.buildPrimitivesFile(this.context.extensionPath, [], "brep", "mm");
      await vscode.workspace.fs.writeFile(destUri, built.bytes);

      void vscode.window.showInformationMessage(
        vscode.l10n.t("Blank model created. Build it with the Edits panel — your geometry is stored beside it in the .edits.json sidecar, so keep the pair together, or use File ▸ Export… / Save Preprocess… to produce a standalone file.")
      );

      await vscode.commands.executeCommand("vscode.openWith", destUri, CadPreviewProvider.viewType);
    } catch (err) {
      void vscode.window.showErrorMessage(vscode.l10n.t("New blank model failed: {0}", (err as Error).message));
    }
  }

  /**
   * "Open Sample…": pick one of the bundled models (`dist/samples/`), pick a
   * folder, copy it there and open the copy. The bundled original is NEVER
   * opened — doing so would write `.edits.json`/`.view.json` sidecars inside
   * the extension directory — and an existing file in the folder is refused,
   * not overwritten (its sidecars would replay against different geometry).
   */
  private async openSampleDialog(): Promise<void> {
    try {
      const dir = bundledSamplesDir(this.context.extensionPath);
      let samples: ReturnType<typeof parseSampleIndex> = [];
      try {
        samples = parseSampleIndex(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(dir, "index.json")))).toString("utf8"));
      } catch {
        /* no index staged: handled below */
      }
      if (samples.length === 0) {
        void vscode.window.showErrorMessage(vscode.l10n.t("No sample models are bundled with this build."));
        return;
      }
      const picked = await vscode.window.showQuickPick(
        samples.map((s) => ({ label: s.label, description: s.file, detail: s.description, sample: s })),
        { placeHolder: vscode.l10n.t("Choose a sample model — it is copied into a folder you pick"), matchOnDescription: true }
      );
      if (!picked) return;
      const folders = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: vscode.l10n.t("Copy sample here"),
        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
      });
      const folder = folders?.[0];
      if (!folder) return;
      const dest = vscode.Uri.joinPath(folder, picked.sample.file);
      let exists = true;
      try {
        await vscode.workspace.fs.stat(dest);
      } catch {
        exists = false;
      }
      if (exists) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t("\"{0}\" already exists in that folder. Open Sample only creates new files — open the existing one with File ▸ Open…, or pick another folder.", picked.sample.file)
        );
        return;
      }
      await vscode.workspace.fs.copy(vscode.Uri.file(path.join(dir, picked.sample.file)), dest, { overwrite: false });
      await vscode.commands.executeCommand("vscode.openWith", dest, CadPreviewProvider.viewType);
    } catch (err) {
      void vscode.window.showErrorMessage(vscode.l10n.t("Open sample failed: {0}", (err as Error).message));
    }
  }

  openCustomDocument(uri: vscode.Uri, openContext: vscode.CustomDocumentOpenContext): Promise<CadDocument> {
    return (async () => {
      // Hot-exit restore: a backupId means VS Code kept a snapshot past the
      // last session — copy it back over the workspace files first, fail-open
      // (a corrupt snapshot must never block opening the document).
      if (openContext?.backupId) {
        await restoreCustomBackup(openContext.backupId, uri).then(undefined, () => undefined);
      }
      const document = new CadDocument(uri);
      return document;
    })();
  }

  /**
   * Tier 0 Phase 2 — Ctrl+S / Save All / auto-save entry point. VS Code
   * clears the dirty flag when this completes. Flushes the sidecars (they
   * become part of the save rather than the whole of it) and bakes any
   * unbaked tail for a B-rep source that can bake it.
   */
  async saveCustomDocument(document: CadDocument): Promise<void> {
    const savers = this.documentSavers.get(document.uri.toString());
    if (!savers) return; // session gone (disposed mid-save) — nothing reachable to persist
    await savers.save();
  }

  /**
   * Tier 0 Phase 2 — `File: Revert File` entry point (not git revert).
   * Drops the op list back to the last saved watermark and re-reads the
   * sidecars from disk, so every editor instance shows the saved state.
   */
  async revertCustomDocument(document: CadDocument): Promise<void> {
    const savers = this.documentSavers.get(document.uri.toString());
    if (!savers) return;
    await savers.revert();
  }

  /**
   * Tier 0 Phase 2 — same-format copy (Save As), not a bake. Copies the
   * source bytes plus whichever sidecars exist to `destination`, watermark
   * verbatim — so the copy replays consistently from the moment it exists.
   * No format conversion (that's Export's job): the destination must route
   * to the same format as the source. VS Code opens the copy itself as a
   * non-dirty editor.
   */
  async saveCustomDocumentAs(document: CadDocument, destination: vscode.Uri): Promise<void> {
    const sourceRoute = routeFile(document.uri.fsPath);
    const destRoute = routeFile(destination.fsPath);
    if (!sourceRoute || !destRoute || sourceRoute.format !== destRoute.format) {
      throw new Error("Save As keeps the source format — convert with File ▸ Export… instead.");
    }
    const fs = vscode.workspace.fs;
    await fs.writeFile(destination, await fs.readFile(document.uri));
    // Sidecar suffix = sidecar path minus the source path (e.g. ".edits.json"),
    // so the copy lands beside the DESTINATION (`copy.stp.edits.json`), not
    // under the source's basename.
    for (const sidecar of this.sidecarUrisFor(document.uri)) {
      try {
        const bytes = await fs.readFile(sidecar);
        const suffix = sidecar.path.slice(document.uri.path.length);
        await fs.writeFile(destination.with({ path: `${destination.path}${suffix}` }), bytes);
      } catch {
        /* sidecar absent — nothing to copy */
      }
    }
  }

  /**
   * Tier 0 Phase 2 — hot-exit snapshot. VS Code calls this ~1s after the
   * last `onDidChangeCustomDocument` fire (never with auto-save on) and
   * hands `backupId` back to `openCustomDocument` after a restart.
   */
  async backupCustomDocument(
    document: CadDocument,
    context: vscode.CustomDocumentBackupContext
  ): Promise<vscode.CustomDocumentBackup> {
    return writeCustomBackup(document.uri, this.sidecarUrisFor(document.uri), context.destination);
  }

  /** Fires the dirty event for `document` (Tier 0 Phase 2 — see the emitter's doc comment). */
  private fireDirty(document: CadDocument): void {
    this._onDidChangeCustomDocument.fire({ document });
  }

  /** The six sidecars (+ generated `.geo`) beside a model, for backup/copy flows. */
  private sidecarUrisFor(modelUri: vscode.Uri): vscode.Uri[] {
    return [
      editsSidecarUri(modelUri),
      sidecarUri(modelUri),
      annotationsSidecarUri(modelUri),
      planesSidecarUri(modelUri),
      meshOptionsSidecarUri(modelUri),
      geoScriptUri(modelUri),
      viewStateSidecarUri(modelUri),
      scadOverridesSidecarUri(modelUri),
    ];
  }

  async resolveCustomEditor(
    document: CadDocument,
    webviewPanel: vscode.WebviewPanel
  ): Promise<void> {
    const route = routeFile(document.uri.fsPath);

    const fileDir = vscode.Uri.joinPath(document.uri, "..");
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri, fileDir],
    };

    let panelDisposed = false;
    webviewPanel.onDidDispose(() => {
      panelDisposed = true;
    });
    const post = (msg: HostToWebview): Thenable<boolean> => {
      CadPreviewProvider.postedEmitter.fire(msg); // test-only observer; see the emitter's doc comment
      // Kernel work can settle after the tab closed (a cancelled job's
      // rejection, a slow export) — posting then would throw "Webview is
      // disposed" into an unhandled rejection. There is nobody to tell.
      if (panelDisposed) return Promise.resolve(false);
      return webviewPanel.webview.postMessage(msg);
    };
    const pending = new Map<string, PendingExport>();
    let partsSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let layersSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let annotationsSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let planesSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let editsSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let meshSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let viewSaveTimer: ReturnType<typeof setTimeout> | undefined;
    // The document's OCCT parse+replay cache (roadmap "Base-shape caching
    // and incremental replay", closed) now lives INSIDE the kernel-worker
    // child (`loadBRepCachedForDocument`'s own doc comment in
    // `kernelClient.ts`/`kernelWorker.ts` has the reuse rules — Phase 2 of
    // "OCCT in a forked child process" moved it there, since a live OCCT
    // handle can never cross the IPC boundary). All this closure needs is a
    // stable key identifying the document to the child — the URI string —
    // used by both `handleBRep` and this method's `onDidDispose` below.
    const documentKey = document.uri.toString();
    // Roadmap "Document-scoped jobs and cancellation": every kernel call this
    // document makes carries its own owner, so this tab's Cancel (or closing
    // it) can never interrupt another tab's running job.
    const docPipeline = this.docPipeline(document.uri);
    // Progress reporting and cancellation (roadmap item, closed — see
    // AGENTS.md's "Progress reporting and cancellation" section for the full
    // scoping rationale). `loadModel()` can be called again (a newer edit, an
    // external reload) before a prior `handleBRep` call has finished — there
    // is no `await` chain linking them, so without this counter whichever
    // call's `loadBRepCached` happens to resolve LAST would win and could
    // clobber a fresher, already-displayed result with a stale one. Bumped
    // once per `handleBRep` invocation (a fresh "generation"); a captured
    // generation that no longer matches `.current` by the time the async work
    // resolves means either a NEWER load started (silently discard — that
    // newer call will post its own result) or the user clicked Cancel on the
    // progress notification (also silently discard — the cancellation
    // handler already posted its own "Cancelled" status). Either way this is
    // the maximally-honest cancellation this synchronous-WASM pipeline can
    // offer without forking OCCT into a child process (roadmap item "OCCT in
    // a forked child process", not attempted this session): the actual OCCT
    // computation always runs to completion, "cancel" only ever suppresses
    // applying its result.
    const brepLoadGeneration: { current: number } = { current: 0 };

    // The live edit op-list + parametric variables. Loaded from the sidecar on
    // `ready`, updated on every `editsChanged`. Ops arrive from the webview
    // already resolved against the variables (resolve-on-read), so they are
    // threaded as-is into the B-rep load + export; the variables are only
    // persisted and echoed back. The source CAD file is never modified.
    let currentEdits: EditOp[] = [];
    let currentVariables: ParamVariable[] = [];
    // Design table: named variable-override sets + the applied one. Resolution
    // happens in the webview (resolve-on-read); the host only carries them.
    let currentConfigurations: Configuration[] = [];
    let currentActiveConfiguration: string | null = null;
    // Sketch constraints (roadmap: constrained 2D sketches, Phase 1): adopted from the edits
    // sidecar wherever the ops are; the panel lists them and Solve runs
    // them host-side. `lastSketchReport` is the last solve's facts (cleared
    // when the ops change underneath it).
    /** Keeps the constraints of an undone op too, since redo brings the op back. Everything else reads `liveSketchConstraints`. */
    let currentSketchConstraints: SketchConstraint[] = [];
    const liveSketchConstraints = (): SketchConstraint[] => remapSketchConstraints(currentSketchConstraints, sameIndices(currentEdits.length));
    let lastSketchReport: SketchSolveReport | null = null;
    let lastSketchSkipped: Array<{ index: number; reason: string }> = [];
    const configState = (): ConfigurationState => ({ configurations: currentConfigurations, activeConfiguration: currentActiveConfiguration });
    // The ops every replay consumes: `currentEdits` with the ACTIVE configuration's suppressed indices overlaid
    // (clones carrying `suppressed: true`). `currentEdits` itself — what is persisted, posted back and rebound — is
    // never touched, so the user's own suppress toggle stays independent of the configuration's.
    /** Saving bakes the replayed tail into the source and moves the watermark past every op, so a tail op the ACTIVE
     * configuration suppresses would vanish from every configuration. Returns the refusal text, or null. */
    const configSuppressionSaveRefusal = (): string | null => {
      const active = findConfiguration(configState(), currentActiveConfiguration);
      const hit = (active?.suppressed ?? []).filter((i) => i >= currentBakedThrough && i < currentEdits.length);
      return hit.length === 0 ? null : `configuration "${active!.name}" suppresses unsaved op(s) ${hit.join(", ")}; saving would bake that suppression into the file for every configuration. Switch to Base (or unsuppress them) first.`;
    };
    const effectiveEdits = (): EditOp[] => applySuppression(currentEdits, findConfiguration(configState(), currentActiveConfiguration));
    // Tier 0 save-in-place watermark: the file on disk already contains
    // `currentEdits[0..currentBakedThrough]`, so every kernel replay consumes
    // only the tail (`replayTail`). 0 on pre-watermark documents. Adopted from
    // the sidecar on `ready`, set to `currentEdits.length` by an in-place
    // save, persisted on every edits write.
    let currentBakedThrough = 0;

    // Whether this document carries unsaved edits: an unbaked op tail on a source
    // this build can write back (Tier 0 Phase 2+3 — step/iges/brep via OCCT,
    // stl/obj/ply via the webview exporter). Sidecar-only changes never count
    // (autosave covers them); meshio/CAD-text sources never fire (nothing bakes
    // for them); glTF never fires (its exporter only emits binary `.glb`).
    //
    // ONE predicate, read by both consumers — VS Code's dirty event and the
    // menubar's document chip — so the two cannot drift into different ideas of
    // "unsaved". They still differ at two moments, by design (at open with a
    // pre-existing unbaked tail; after undoing back to the save point) — see the
    // `documentInfo` doc comment in protocol.ts. The chip answers "does the source
    // file contain what I am looking at?", which is a different question from
    // VS Code's "has anything changed since the last save event?".
    const isDocumentDirty = (): boolean =>
      !!route &&
      currentEdits.length > currentBakedThrough &&
      ((route.strategy === "occt" && BREP_FORMATS.has(route.format)) ||
        (route.strategy === "three" && MESH_SAVE_IN_PLACE_FORMATS.has(route.format)));
    // The chip's count. Derived from the SAME predicate so "dirty" and "N unsaved
    // edits" can never disagree (a format that cannot bake reports 0, not the
    // length of a tail nothing will ever write).
    const unsavedEditCount = (): number => (isDocumentDirty() ? currentEdits.length - currentBakedThrough : 0);

    // Tells the webview's document chip which file this is and whether it has
    // unsaved edits. DEDUPLICATED against the last value actually posted, so it is
    // safe — and intended — to call at every point the op list or watermark can
    // change without thinking about whether this particular call is redundant.
    // That is the whole reason it exists as a syncing function rather than six
    // hand-placed posts: the transitions are scattered (ready, editsChanged, both
    // bakes, revert, external reconcile), and a forgotten one would leave the chip
    // lying about the document's state.
    let lastDocumentInfo = "";
    const syncDocumentInfo = (): void => {
      const info = {
        type: "documentInfo" as const,
        name: path.basename(document.uri.fsPath),
        path: document.uri.fsPath,
        relativePath: vscode.workspace.asRelativePath(document.uri, false),
        format: route?.format ?? null,
        dirty: isDocumentDirty(),
        unsavedEdits: unsavedEditCount(),
      };
      const serialized = JSON.stringify(info);
      if (serialized === lastDocumentInfo) return;
      lastDocumentInfo = serialized;
      post(info);
    };

    // Every place the host tells the webview about the op list ALSO settles the
    // watermark, i.e. can flip `dirty`. Routing them through one helper is what
    // makes "post edits, forget to resync the chip" unrepresentable.
    const postSketchState = (message?: string): void => {
      const curves = currentEdits
        .map((op, index) => ({ op, index }))
        .filter(({ op }) => op.op === "addLine" || op.op === "addArc" || op.op === "addCircleProfile")
        .map(({ op, index }) => ({ op: index, kind: op.op }));
      post({
        type: "sketchState",
        constraints: liveSketchConstraints().map((c, index) => ({ index, description: describeSketchConstraint(c) })),
        report: lastSketchReport,
        skipped: lastSketchSkipped,
        curves,
        canDraw: route?.strategy === "occt",
        ...(message !== undefined ? { message } : liveSketches.notes.length > 0 ? { message: liveSketches.notes.join("\n") } : {}),
      });
    };
    const postEdits = (marks: { externalFrom?: number; followed?: number } = {}): void => {
      post({
        type: "edits",
        ops: currentEdits,
        variables: currentVariables,
        configurations: currentConfigurations,
        activeConfiguration: currentActiveConfiguration,
        bakedThrough: currentBakedThrough,
        ...marks,
      });
      postSketchState();
      syncDocumentInfo();
    };
    // Set around our own in-place source write so the source-file watcher
    // below skips exactly one self-event instead of "reloading" what we just
    // saved. One-shot: consumed by the next watcher firing.
    let expectOwnSourceSave = false;
    // One-deep `<model>.bak` per session, written on the first in-place save.
    let madeSourceBackupThisSession = false;
    // Latest parts / mesh options received from the webview, retained so the
    // File-menu "Save" can flush all three sidecars immediately. The webview
    // re-sends these on every change, so these copies are always current.
    let currentParts: Part[] = [];
    /** Named poses currently advertised to the viewer picker (mirrors the parts sidecar). */
    let currentNamedPoses: import("./poseTransforms").NamedPose[] = [];
    /** Checking-only kinematic joints currently advertised to the viewer picker (mirrors the parts sidecar). */
    let currentJoints: import("./joints").Joint[] = [];
    /** Design rules of this document, and the tolerance analysis ("Will it still fit?"). */
    const rulesHost = new RulesHost({
      post: (m) => void post(m),
      measure: async (rules, overrides) => {
        if (!route || route.strategy !== "occt") throw new Error("Design rules need a model of exact surfaces. A mesh has no faces to measure between.");
        const src = await this.readOcctSource(document.uri, route.format, []);
        const values = (o: Record<string, number>) => evaluateVariables(effectiveVariables(currentVariables, configState()).variables.map((v) => (v.name in o ? { ...v, expr: String(o[v.name]) } : v))).values;
        const ops = overrides ? (await liveSketches.replayedFor(values(overrides))).ops : resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops;
        return docPipeline.measureRules(
          this.context.extensionPath, src.bytes, src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">, ops, rules, currentParts
        );
      },
      variables: () => effectiveVariables(currentVariables, configState()).variables,
      save: () => guardedAutosave("parts"),
      progress: (task) =>
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t("Analysing tolerances…"), cancellable: true },
          (progress, token) => task((done) => progress.report({ message: vscode.l10n.t("{0} models rebuilt", done) }), () => token.isCancellationRequested)
        ),
    });
    /** The file and the edits on it, for questions about the solids as they are now. */
    const solidSource = async (): Promise<[string, Uint8Array, Extract<CadFormat, "step" | "iges" | "brep" | "csg">, EditOp[]]> => {
      if (!route || route.strategy !== "occt") throw new Error("This needs a model with exact surfaces.");
      const src = await this.readOcctSource(document.uri, route.format, []);
      return [this.context.extensionPath, src.bytes, src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">, resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops];
    };
    /** Solves the sketches again when a variable or a model edge that they use has changed. */
    const liveSketches = new LiveSketches({
      state: () => ({
        ops: currentEdits,
        constraints: liveSketchConstraints(),
        values: evaluateVariables(effectiveVariables(currentVariables, configState()).variables).values,
        bakedThrough: currentBakedThrough,
      }),
      replayed: (ops) => resolvePlaneRefs(replayTail(applySuppression(ops, findConfiguration(configState(), currentActiveConfiguration)), currentBakedThrough), currentPlanes).ops,
      solve: (input) => docPipeline.solveSketch(input),
      locate: route?.strategy === "occt" ? async (ops) => {
        const [root, bytes, format] = await solidSource();
        return docPipeline.locateEdgeReferences(root, bytes, format, ops);
      } : undefined,
      rebind: (from, to) => rebindPartsOnChange(from, to),
      stamp: async () => {
        const file = await vscode.workspace.fs.stat(document.uri);
        return `${file.mtime} ${file.size} `;
      },
      store: (ops, constraints) => {
        currentEdits = ops;
        currentSketchConstraints = constraints;
        postEdits({ followed: liveSketches.changes });
        revisions.markLocalPending("edits");
        void guardedAutosave("edits");
      },
      report: (lines) => {
        postSketchState();
        if (lines.length > 0) post({ type: "status", text: lines.join(" ") });
      },
    });
    /** Exploded views of this document, and what stands in a part's way ("Assembly Steps"). */
    const assemblyHost = new AssemblyHost({
      post: (m) => void post(m),
      parts: () => currentParts,
      check: async (...asked) => docPipeline.checkPartRemoval(...(await solidSource()), ...asked),
      plan: async (...asked) => docPipeline.planAssemblySteps(...(await solidSource()), ...asked),
      save: () => guardedAutosave("parts"),
    });
    /** Resolves once the `ready` handshake's parts hydration (and selector heal) has run — see `autoCreateCsgColorParts`. */
    let partsHydration: Promise<unknown> = Promise.resolve();
    // Presentation/drawing layers (roadmap "Layers, distinct from Parts") —
    // same "retained for Save to flush" reason as `currentParts`. Membership
    // rebinds across topology changes like Parts (see `rebindPartsOnChange`);
    // visibility and lock are stored per layer, never rebound.
    let currentLayers: Layer[] = [];
    // Allocation counter for `layer-N` ids, persisted in the sidecar — a
    // deleted id must never be recycled (see `allocateLayerId`).
    let currentLayersNextId = 0;
    // Persisted, topology-anchored measurements (roadmap "Persisted,
    // topology-anchored annotations", closed) — same "retained for Save to
    // flush" reason as `currentParts`.
    let currentAnnotations: Annotation[] = [];
    /** Faces selected in the viewer, when the webview could name all of them. */
    let selectedFaces: string[] = [];
    // Named construction planes (roadmap "Reusable construction planes") —
    // same "retained for Save to flush" reason as `currentParts`. Deliberately
    // NOT rebound across topology changes: a plane stores resolved vectors,
    // never a live face reference, so replay never renumbers it.
    let currentPlanes: ConstructionPlane[] = [];
    // OpenSCAD Customizer overrides (roadmap "OpenSCAD Customizer panel in the
    // viewer") — persisted in `<model>.scad-params.json`, replayed as `-D`
    // defines on every conversion. Written immediately on Apply (no debounce —
    // Apply IS the save), so File ▸ Save has nothing to flush for this one.
    let currentScadOverrides: Record<string, ScadValue> = {};
    let currentMeshOptions: MeshOptions | undefined;
    /** MSH text of the last mesh this panel generated — what the quality gate runs over. Reset at the start of each generate. */
    let lastMshText: string | null = null;
    // The last view state received from the webview (or read from the
    // sidecar), retained for the same "Save flushes everything" reason as
    // `currentMeshOptions` — `undefined` until the webview's first
    // `viewChanged` post (camera move, display-mode/ortho/clip change), so a
    // Save before any of those simply has nothing new to write for this one
    // sidecar, matching `currentMeshOptions`'s own convention.
    let currentViewState: ViewState | undefined;
    /** The last search this document's webview rendered (`requestId` + each
     * item's `pngUrl` by part id) — thumbnail requests are validated against
     * it, so a stale page's ids can never resolve (the webview only ever
     * echoes back what this host sent it, but the check is one line). */
    let lastPartsSearch: { requestId: string; pngById: Map<string, string> } | null = null;

    /** Immediately writes the parts/edits/mesh/view sidecars, bypassing the debounce. */
    const flushSidecars = async (): Promise<void> => {
      if (partsSaveTimer) clearTimeout(partsSaveTimer);
      if (layersSaveTimer) clearTimeout(layersSaveTimer);
      if (annotationsSaveTimer) clearTimeout(annotationsSaveTimer);
      if (planesSaveTimer) clearTimeout(planesSaveTimer);
      if (editsSaveTimer) clearTimeout(editsSaveTimer);
      if (meshSaveTimer) clearTimeout(meshSaveTimer);
      if (viewSaveTimer) clearTimeout(viewSaveTimer);
      try {
        await Promise.all([
          writeParts(document.uri, currentParts, undefined, undefined, rulesHost.rules, assemblyHost.views),
          writeLayers(document.uri, currentLayers, currentLayersNextId),
          writeAnnotations(document.uri, currentAnnotations),
          writePlanes(document.uri, currentPlanes),
          writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState()),
          ...(currentMeshOptions
            ? [writeMeshOptions(document.uri, currentMeshOptions), writeGeoScript(document.uri, currentMeshOptions)]
            : []),
          ...(currentViewState ? [writeViewState(document.uri, currentViewState)] : []),
        ]);
        // An explicit Save is the "chosen overwrite" for any held conflict.
        for (const kind of Object.keys(sidecarUriFor) as SidecarKind[]) {
          revisions.noteSynced(kind, await diskFingerprint(kind));
          revisions.resolve(kind);
        }
        post({ type: "status", text: "Saved" });
      } catch (err) {
        post({ type: "error", message: `Save failed: ${(err as Error).message}` });
      }
    };

    /**
     * The recoverable save-in-place transaction's `vscode.workspace.fs`
     * adapter (`saveRecovery.ts`), plus the recovery call itself. All the decision logic
     * lives in that module (pure, unit-tested); this is the half that needs
     * `vscode.window` and this document's watcher state.
     *
     * Gated on `SAVE_IN_PLACE_FORMATS` — the one set of formats with a
     * same-format writer, which both save paths already gate on — so glTF,
     * meshio and CAD-text sources are never touched.
     */
    const saveRecoveryDeps = (): SaveRecoveryDeps => {
      const sibling = (name: string): vscode.Uri => vscode.Uri.joinPath(document.uri, "..", name);
      return {
        readBytes: async (name) => vscode.workspace.fs.readFile(sibling(name)),
        readBytesOrNull: async (name) => {
          try {
            return await vscode.workspace.fs.readFile(sibling(name));
          } catch {
            return null;
          }
        },
        writeBytes: async (name, bytes) => {
          await vscode.workspace.fs.writeFile(sibling(name), bytes);
        },
        renameOver: async (from, to) => {
          await vscode.workspace.fs.rename(sibling(from), sibling(to), { overwrite: true });
        },
        deleteFile: async (name) => {
          await vscode.workspace.fs.delete(sibling(name));
        },
        readEdits: () => readEdits(document.uri),
        writeEdits: (ops, variables, bakedThrough) => writeEdits(document.uri, ops, variables, bakedThrough, configState()),
        askUnrecognised: async (info) => {
          // The same shape as the sidecar-conflict prompt, including the `{}`
          // options argument — without it VS Code treats the buttons as
          // options and the prompt silently offers nothing.
          const restore = info.canRestoreBackup ? vscode.l10n.t("Restore the pre-save backup") : undefined;
          const keep = vscode.l10n.t("Keep the current file");
          const choice = await vscode.window.showWarningMessage(
            vscode.l10n.t(
              "An interrupted save of {0} was found, and the file on disk matches neither the pre-save nor the saved geometry — it was most likely left half-written, or changed by something else during the interrupted save. Nothing has been changed. Save again to re-bake the pending edits, or restore {1} (the pre-save backup) to go back to the state before the save.",
              info.fileName,
              info.backupName
            ),
            {},
            ...(restore ? [restore] : []),
            keep
          );
          if (!choice) return null;
          return choice === restore ? "restore" : "keep";
        },
        withSourceWrite: async <T,>(fn: () => Promise<T>): Promise<T> => {
          // Same one-shot guard the save paths use, so the source watcher does
          // not reload the document underneath the recovery.
          expectOwnSourceSave = true;
          try {
            return await fn();
          } catch (err) {
            expectOwnSourceSave = false;
            throw err;
          }
        },
      };
    };

    /**
     * Repairs an interrupted save-in-place, if one is pending — mesh or B-rep.
     * Called from the `ready` hydration BEFORE `readEdits`, so the normal read
     * picks up whatever watermark recovery landed, and again at the top of a
     * save so a new transaction never stacks on a stale one.
     *
     * Two ordering requirements this function exists to satisfy:
     * - after a `finish` wrote the edits sidecar, `revisions.noteSynced` MUST
     *   record the new disk revision. The open-time seeding loop above read the
     *   pre-recovery bytes, so without this `canWrite` would compare against a
     *   stale revision and silently refuse the user's first autosave.
     * - a `sourceChanged` result means the file the webview is about to load is
     *   the pre-save one, so the caller re-reads rather than reusing anything.
     */
    const recoverSave = async (): Promise<SaveRecoveryResult> => {
      if (!route || !SAVE_IN_PLACE_FORMATS.has(route.format)) {
        return { action: "none", reason: "not-savable", bakedThrough: 0, message: null, sidecarChanged: false, sourceChanged: false };
      }
      const fileName = path.basename(document.uri.path);
      const result = await recoverInterruptedSave(savePaths(fileName, EXPORT_EXTENSION[route.format as CadFormat]), fileName, saveRecoveryDeps());
      if (result.sidecarChanged) revisions.noteSynced("edits", await diskFingerprint("edits"));
      if (result.message) {
        // The unrecognised branch is the one case the user must see as an
        // ERROR, not a status line: the document may be showing geometry that
        // does not match its edit history. Every other branch is a plain note.
        if (result.action === "ask") post({ type: "error", message: result.message });
        else post({ type: "status", text: result.message });
      }
      return result;
    };

    /**
     * Tier 0 Phase 2 — the shared source-bake used by both the Export-menu
     * save-in-place (`performSaveInPlace`, always confirmed) and
     * `saveCustomDocument` (Ctrl+S: confirmed only until the session's first
     * bake created the `.bak` — afterwards the dirty dot + explicit keypress
     * IS the confirmation). Returns true when bytes were baked.
     *
     * Safety, in order: (1) modal confirmation per policy; (2) write to a
     * temp sibling + atomic-ish rename, so a crash mid-write cannot truncate
     * the original; (3) a one-deep `<model>.bak` on the first save of the
     * session; (4) the `bakedThrough` watermark set to the full list length
     * and flushed immediately (clearing the pending debounce first, so a
     * stale-watermark write cannot land after it); (5) the source watcher
     * skips exactly one self-event via `expectOwnSourceSave`; (6) a two-byte
     * save-time rebind (`rebindPartsAcrossSave`: pre-save bytes + full ops vs
     * post-save bytes + new tail) so Part/annotation/layer highlights track the
     * renumbered file instead of merely warning about it.
     *
     * Op-list semantics: the file becomes `base ∘ ops[0..n]` and the sidecar
     * KEEPS the full list with the baked prefix marked — replay starts after
     * the watermark (see `loadModel`'s tail slice).
     */
    const bakeTailToSource = async (confirmPolicy: "always" | "first"): Promise<boolean> => {
      await liveSketches.idle();
      if (!route || route.strategy !== "occt") return false;
      const fileName = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1);
      if (route.format !== "step" && route.format !== "iges" && route.format !== "brep") {
        post({ type: "error", message: `Saving ${fileName} in place is only supported STEP→STEP, IGES→IGES and BREP→BREP in this version.` });
        return false;
      }
      // Settle any transaction a previous session left in flight BEFORE the
      // op-list check: a `finish` advances the watermark, and a `restore`
      // rewrites the source the read below would otherwise trust.
      const recovered = await recoverSave();
      if (recovered.sidecarChanged || recovered.sourceChanged) {
        const settled = await readEdits(document.uri);
        currentEdits = resolvePlaneRefs(settled.ops, await readPlanes(document.uri)).ops;
        currentVariables = settled.variables;
        currentSketchConstraints = settled.sketchConstraints ?? [];
        currentConfigurations = settled.configurations ?? [];
        currentActiveConfiguration = settled.activeConfiguration ?? null;
        currentBakedThrough = settled.bakedThrough;
        postEdits();
        if (recovered.sourceChanged) void loadModel(true);
      }
      if (currentEdits.length < currentBakedThrough) {
        post({ type: "error", message: "The op list changed below the save point — close and reopen the file to work from the saved state." });
        return false;
      }
      // Fail fast BEFORE the kernel bake and before any source write: a dirty
      // edits sidecar would refuse the watermark write below, after the source
      // was already rewritten — forcing the rollback path. `writeEdits` throws
      // the identical error; this only moves it earlier, where it is free.
      try {
        assertNotDirty(editsSidecarUri(document.uri));
      } catch (err) {
        post({ type: "error", message: `Save in place failed: ${(err as Error).message}` });
        return false;
      }
      const suppressionRefusal = configSuppressionSaveRefusal();
      if (suppressionRefusal) {
        post({ type: "error", message: `Save in place refused: ${suppressionRefusal}` });
        return false;
      }
      const tail = replayTail(effectiveEdits(), currentBakedThrough);
      try {
        const scadWarnings: string[] = [];
        const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
        for (const w of scadWarnings) post({ type: "status", text: w });
        // Save at the file's own declared unit (a parameter, not new work —
        // the display selector already detects it): an INCH-declared STEP
        // stays INCH-declared, geometrically identical on reopen.
        const saveUnit = this.detectSourceDisplayUnit(src.bytes, route.format);
        const needsConfirm = confirmPolicy === "always" || !madeSourceBackupThisSession;
        if (needsConfirm) {
          const saveInPlace = vscode.l10n.t("Save in place");
          const confirmMessage = selectPlural(
            tail.length,
            {
              one: vscode.l10n.t("Save 1 edit op into {0} itself? The file is re-emitted, not patched: entity numbering and authoring metadata are not preserved, and per-part colour is not carried over. Assembly structure and part names survive. This cannot be undone past the save point.", fileName),
              other: vscode.l10n.t("Save {0} edit ops into {1} itself? The file is re-emitted, not patched: entity numbering and authoring metadata are not preserved, and per-part colour is not carried over. Assembly structure and part names survive. This cannot be undone past the save point.", tail.length, fileName),
            },
            vscode.env.language
          );
          const confirm = await vscode.window.showWarningMessage(
            confirmMessage,
            { modal: true },
            saveInPlace,
            vscode.l10n.t("Cancel")
          );
          if (confirm !== saveInPlace) return false;
        }
        const baked = await docPipeline.exportBRep(
          this.context.extensionPath,
          src.bytes,
          src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
          route.format as Extract<CadFormat, "step" | "iges" | "brep">,
          tail,
          saveUnit,
          true,
          currentParts
        );
        const txnPaths = savePaths(fileName, EXPORT_EXTENSION[route.format as CadFormat]);
        const firstSaveOfSession = !madeSourceBackupThisSession;
        // Open the transaction BEFORE touching the source. `src.bytes` is the
        // exact file as read; `baked` is what the rename will put in its place.
        // The journal also refreshes the one-deep `.bak` on the session's first
        // save, replacing the old inline copy.
        const journal = await beginSave(
          {
            paths: txnPaths,
            fileName,
            format: route.format,
            bakedThrough: currentEdits.length,
            preSaveBytes: src.bytes,
            bakedBytes: baked,
            writeBackup: firstSaveOfSession,
          },
          saveRecoveryDeps()
        );
        if (firstSaveOfSession) madeSourceBackupThisSession = true;
        const tmpUri = vscode.Uri.joinPath(document.uri, "..", txnPaths.temp);
        try {
          await vscode.workspace.fs.writeFile(tmpUri, baked);
          expectOwnSourceSave = true;
          await vscode.workspace.fs.rename(tmpUri, document.uri, { overwrite: true });
        } catch (err) {
          expectOwnSourceSave = false;
          await vscode.workspace.fs.delete(tmpUri).then(undefined, () => undefined);
          // The source never moved, so the journal describes a save that did
          // not happen: close it rather than leaving a marker for a later open.
          await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
          throw err;
        }
        if (editsSaveTimer) clearTimeout(editsSaveTimer);
        // The source on disk is already rewritten at this point; the watermark
        // has NOT landed yet. If `writeEdits` throws here the pair disagrees
        // (baked file, stale sidecar) and the next open would double-apply the
        // tail — so roll the source back to the pre-save bytes (`src.bytes`,
        // read before the bake) and report loudly instead of claiming a save.
        // The in-memory watermark is restored first, so a failed save never
        // leaves this session believing it is saved either.
        const watermarkBefore = currentBakedThrough;
        currentBakedThrough = currentEdits.length;
        try {
          await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), liveSketchConstraints());
        } catch (wmErr) {
          currentBakedThrough = watermarkBefore;
          try {
            expectOwnSourceSave = true;
            await vscode.workspace.fs.writeFile(document.uri, src.bytes);
          } catch {
            expectOwnSourceSave = false;
          }
          // The rollback put the source back to its pre-save bytes, so the
          // journal's pre-save hash is true again and the next open's `discard`
          // branch is the right resolution. Closing it here is equivalent and
          // keeps the pair settled immediately.
          await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
          post({
            type: "error",
            message: `Save in place failed: the watermark write failed (${(wmErr as Error).message}) — the source file was restored to its pre-save bytes; close any dirty sidecar tab and save again.`,
          });
          return false;
        }
        // The pair agrees: source baked, watermark advanced. Closing the
        // transaction is a compare-before-delete, so a concurrent editor's
        // newer marker is never removed by this save.
        await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
        // Two-byte save-time rebind: pre-save bytes + full op list vs the
        // freshly-baked bytes + (now empty) tail. On a real change persist +
        // post exactly like `rebindPartsOnChange`; on failure say so loudly
        // rather than claiming verified highlights.
        try {
          const newBytes = await vscode.workspace.fs.readFile(document.uri);
          const { rules } = rulesHost, { views } = assemblyHost, carried = carryStored(currentParts, rules, views);
          const rebindResult = await docPipeline.rebindPartsAcrossSave(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            // The tail only: earlier ops are already in `src.bytes`.
            tail,
            newBytes,
            route.format as Extract<CadFormat, "step" | "iges" | "brep">,
            replayTail(effectiveEdits(), currentBakedThrough),
            carried.parts,
            currentAnnotations,
            currentLayers
          );
          const moved = carried.back(rebindResult.parts);
          const rulesMoved = [rulesHost.moved(rules, moved.rules), assemblyHost.moved(views, moved.views)].includes(true);
          if (moved.parts !== currentParts || rulesMoved) {
            const partsMoved = moved.parts !== currentParts;
            currentParts = moved.parts;
            await writeParts(document.uri, currentParts, undefined, undefined, rulesHost.rules, assemblyHost.views);
            if (partsMoved) post({ type: "parts", parts: currentParts });
          }
          if (rebindResult.annotations !== currentAnnotations) {
            currentAnnotations = rebindResult.annotations;
            await writeAnnotations(document.uri, currentAnnotations);
            post({ type: "annotations", annotations: currentAnnotations });
          }
          if (rebindResult.layers !== currentLayers) {
            currentLayers = rebindResult.layers;
            await writeLayers(document.uri, currentLayers, currentLayersNextId);
            post({ type: "layers", layers: currentLayers, nextId: currentLayersNextId });
          }
        } catch (err) {
          post({ type: "error", message: `Could not rebind entity ids across the save: ${(err as Error).message}` });
          post({
            type: "status",
            text: "Part/annotation/layer highlights were assigned against the pre-save geometry — verify them; re-assign anything that looks shifted.",
          });
        }
        post({ type: "status", text: `Saved in place to ${fileName} (${tail.length} op(s) baked)` });
        // The watermark just moved to the end of the op list, so the document is
        // now clean. This bake path does not post `edits` (unlike the mesh one),
        // so `postEdits` never runs for it — sync the chip here.
        syncDocumentInfo();
        void loadModel(true);
        return true;
      } catch (err) {
        post({ type: "error", message: `Save in place failed: ${(err as Error).message}` });
        return false;
      }
    };

    /**
     * Tier 0 Phase 1 — same-format save-in-place (STEP→STEP, IGES→IGES,
     * BREP→BREP) from the Export flow. Runs INSTEAD of the export when the
     * user picks the source's own format (see `handleExport`); always
     * confirmed (the Export flow keeps its Phase-1 modal).
     */
    const performSaveInPlace = async (targetFormat: CadFormat): Promise<void> => {
      if (!route) return;
      if (targetFormat !== route.format) return;
      if (route.strategy === "occt") {
        await bakeTailToSource("always");
        return;
      }
      // Tier 0 Phase 3 — same-format mesh save-in-place (STL→STL, OBJ→OBJ,
      // PLY→PLY) from the Export flow. Serializes the currently displayed
      // (edited) model via the webview, then writes it back over the source
      // through the same temp-sibling + rename + one-deep `.bak` + watcher
      // guard as the B-rep bake above. glTF never reaches here (excluded from
      // `MESH_SAVE_IN_PLACE_FORMATS` — its exporter only emits binary `.glb`).
      if (route.strategy === "three" && MESH_SAVE_IN_PLACE_FORMATS.has(route.format)) {
        await bakeMeshToSource("always");
      }
    };

    /**
     * Tier 0 Phase 3 — mesh save-in-place body (STL/OBJ/PLY only). The
     * displayed model already includes the unbaked tail (mesh edits replay in
     * the webview), so saving serializes it via the `exportMesh` round trip
     * at native mm and writes it over the source. The sidecar KEEPS the full
     * op list with the watermark set — the webview's `rebuildMeshModel`
     * replays only the tail after the save point, so history is preserved
     * exactly like the B-rep bake (not cleared). Mesh Parts reference
     * `node-N` ids by traversal order over the single root mesh, which this
     * serialization preserves, so no rebind pass is needed (unlike B-rep's
     * two-byte `rebindPartsAcrossSave`).
     */
    const bakeMeshToSource = async (confirmPolicy: "always" | "first"): Promise<boolean> => {
      if (!route || route.strategy !== "three" || !MESH_SAVE_IN_PLACE_FORMATS.has(route.format)) return false;
      const fileName = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1);
      if (currentEdits.length < currentBakedThrough) {
        post({ type: "error", message: "The op list changed below the save point — close and reopen the file to work from the saved state." });
        return false;
      }
      // Settle any transaction a previous session left in flight BEFORE opening
      // a new one, so two saves can never stack their markers (recoverable mesh save,
      // "Recoverable mesh source saves"). A `finish` here moves the watermark,
      // so re-read the sidecar and adopt it; a `restore` rewrote the source, so
      // the webview's copy is stale.
      const recovered = await recoverSave();
      if (recovered.sidecarChanged || recovered.sourceChanged) {
        const settled = await readEdits(document.uri);
        currentEdits = resolvePlaneRefs(settled.ops, await readPlanes(document.uri)).ops;
        currentVariables = settled.variables;
        currentSketchConstraints = settled.sketchConstraints ?? [];
        currentConfigurations = settled.configurations ?? [];
        currentActiveConfiguration = settled.activeConfiguration ?? null;
        currentBakedThrough = settled.bakedThrough;
        postEdits();
        if (recovered.sourceChanged) void loadModel(true);
      }
      // Fail fast BEFORE the webview serialization and before any source
      // write — same reason as `bakeTailToSource`'s pre-check above.
      try {
        assertNotDirty(editsSidecarUri(document.uri));
      } catch (err) {
        post({ type: "error", message: `Save in place failed: ${(err as Error).message}` });
        return false;
      }
      const suppressionRefusal = configSuppressionSaveRefusal();
      if (suppressionRefusal) {
        post({ type: "error", message: `Save in place refused: ${suppressionRefusal}` });
        return false;
      }
      const tailLength = currentEdits.length - currentBakedThrough;
      try {
        const needsConfirm = confirmPolicy === "always" || !madeSourceBackupThisSession;
        if (needsConfirm) {
          const saveInPlace = vscode.l10n.t("Save in place");
          const confirmMessage = selectPlural(
            tailLength,
            {
              one: vscode.l10n.t("Save 1 edit op into {0} itself? The file is re-emitted from the displayed model, not patched: facet structure and authoring metadata are not preserved. This cannot be undone past the save point.", fileName),
              other: vscode.l10n.t("Save {0} edit ops into {1} itself? The file is re-emitted from the displayed model, not patched: facet structure and authoring metadata are not preserved. This cannot be undone past the save point.", tailLength, fileName),
            },
            vscode.env.language
          );
          const confirm = await vscode.window.showWarningMessage(
            confirmMessage,
            { modal: true },
            saveInPlace,
            vscode.l10n.t("Cancel")
          );
          if (confirm !== saveInPlace) return false;
        }
        // Test-only stub (see `testExportMeshStub`): the integration host has
        // no WebGL scene to serialize, so the suite supplies the bytes and the
        // REAL remainder of the save below is what gets exercised.
        const stubBytes = CadPreviewProvider.testExportMeshStub?.(route.format);
        let bytes: Uint8Array;
        if (stubBytes !== undefined) {
          bytes = stubBytes;
        } else {
          const requestId = `${Date.now()}-${Math.random()}`;
          const result = await new Promise<{ data: string; binary: boolean }>((resolve, reject) => {
            pending.set(requestId, { resolve, reject });
            post({ type: "exportMesh", requestId, format: route.format, unit: "mm" });
          });
          bytes = result.binary ? Buffer.from(result.data, "base64") : Buffer.from(result.data, "utf8");
        }
        // Pre-save bytes for the watermark-failure rollback below. The B-rep
        // bake reuses its `src.bytes` for this; a mesh source has no
        // equivalent already in hand, so it reads them here (before `.bak`,
        // before the rename — after either, they are gone).
        const preSaveBytes = await vscode.workspace.fs.readFile(document.uri);
        // Roadmap 1.5: open the recoverable transaction BEFORE touching the
        // source, so a process death at any point after this is repairable on
        // the next open. Both hashes are computable right now from bytes
        // already in hand. `beginSave` also refreshes the one-deep `.bak`
        // on the session's first save, replacing the inline copy below.
        const txnPaths = savePaths(fileName, EXPORT_EXTENSION[route.format as CadFormat]);
        const firstSaveOfSession = !madeSourceBackupThisSession;
        const journal = await beginSave(
          {
            paths: txnPaths,
            fileName,
            format: route.format,
            bakedThrough: currentEdits.length,
            preSaveBytes,
            bakedBytes: bytes,
            writeBackup: firstSaveOfSession,
          },
          saveRecoveryDeps()
        );
        if (firstSaveOfSession) madeSourceBackupThisSession = true;
        const tmpUri = vscode.Uri.joinPath(document.uri, "..", txnPaths.temp);
        try {
          await vscode.workspace.fs.writeFile(tmpUri, bytes);
          expectOwnSourceSave = true;
          await vscode.workspace.fs.rename(tmpUri, document.uri, { overwrite: true });
        } catch (err) {
          expectOwnSourceSave = false;
          await vscode.workspace.fs.delete(tmpUri).then(undefined, () => undefined);
          // The source never moved, so the journal is stale: close the
          // transaction rather than leaving a marker a later open must reason
          // about for a save that demonstrably did not happen.
          await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
          throw err;
        }
        if (editsSaveTimer) clearTimeout(editsSaveTimer);
        // Same source-first/watermark-second hazard as the B-rep bake: roll
        // the source back to `preSaveBytes` when the watermark write throws,
        // so the pair agrees again instead of double-applying on reopen.
        const watermarkBefore = currentBakedThrough;
        currentBakedThrough = currentEdits.length;
        try {
          await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), liveSketchConstraints());
        } catch (wmErr) {
          currentBakedThrough = watermarkBefore;
          try {
            expectOwnSourceSave = true;
            await vscode.workspace.fs.writeFile(document.uri, preSaveBytes);
          } catch {
            expectOwnSourceSave = false;
          }
          // The rollback put the source back to its pre-save bytes, so the
          // journal's preSave hash is true again and the next open's `discard`
          // branch is the right resolution. Closing it here is equivalent and
          // keeps the pair settled immediately.
          await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
          post({
            type: "error",
            message: `Save in place failed: the watermark write failed (${(wmErr as Error).message}) — the source file was restored to its pre-save bytes; close any dirty sidecar tab and save again.`,
          });
          return false;
        }
        // The pair agrees: source baked, watermark advanced. Closing the
        // transaction is a compare-before-delete, so a concurrent editor's
        // newer marker is never removed by this save.
        await endSave(txnPaths, journal, saveRecoveryDeps()).catch(() => undefined);
        postEdits();
        post({ type: "status", text: `Saved in place to ${fileName} (${tailLength} op(s) baked)` });
        void loadModel(true);
        return true;
      } catch (err) {
        post({ type: "error", message: `Save in place failed: ${(err as Error).message}` });
        return false;
      }
    };

    /**
     * Tier 0 Phase 2 — `saveCustomDocument` body (Ctrl+S / Save All /
     * auto-save): sidecars flush as PART of the save, then any unbaked tail
     * bakes for a source that can bake it (B-rep via `bakeTailToSource`,
     * STL/OBJ/PLY via `bakeMeshToSource` — Tier 0 Phase 3; meshio/CAD-text
     * sources flush sidecars only).
     */
    const saveDocumentSource = async (): Promise<void> => {
      await liveSketches.idle();
      await flushSidecars();
      if (currentEdits.length <= currentBakedThrough) return;
      if (route && route.strategy === "occt") {
        await bakeTailToSource("first");
      } else if (route && route.strategy === "three" && MESH_SAVE_IN_PLACE_FORMATS.has(route.format)) {
        await bakeMeshToSource("first");
      }
    };

    /**
     * Tier 0 Phase 2 — `revertCustomDocument` body (`File: Revert File`):
     * drops the op list back to the last saved watermark and re-reads the
     * sidecars from disk, so every editor instance shows the saved state.
     * Debounce timers are cleared first (a pending autosave must not land
     * after the revert), and the truncated list is persisted so the next
     * open agrees with what's on screen.
     */
    const revertToSavePoint = async (): Promise<void> => {
      if (partsSaveTimer) clearTimeout(partsSaveTimer);
      if (layersSaveTimer) clearTimeout(layersSaveTimer);
      if (annotationsSaveTimer) clearTimeout(annotationsSaveTimer);
      if (planesSaveTimer) clearTimeout(planesSaveTimer);
      if (editsSaveTimer) clearTimeout(editsSaveTimer);
      if (meshSaveTimer) clearTimeout(meshSaveTimer);
      if (viewSaveTimer) clearTimeout(viewSaveTimer);
      const [parsed, parts, layersFile, annotations, planes] = await Promise.all([
        readEdits(document.uri),
        readParts(document.uri),
        readLayers(document.uri),
        readAnnotations(document.uri),
        readPlanes(document.uri),
      ]);
      currentBakedThrough = parsed.bakedThrough;
      currentEdits = parsed.ops.slice(0, parsed.bakedThrough);
      currentVariables = parsed.variables;
          currentSketchConstraints = parsed.sketchConstraints ?? [];
      currentConfigurations = parsed.configurations ?? [];
      currentActiveConfiguration = parsed.activeConfiguration ?? null;
      currentParts = parts;
      currentLayers = layersFile.layers;
      currentLayersNextId = layersFile.nextId;
      currentAnnotations = annotations;
      currentPlanes = planes;
      await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), liveSketchConstraints());
      postEdits();
      post({ type: "parts", parts: currentParts });
      post({ type: "layers", layers: currentLayers, nextId: currentLayersNextId });
      post({ type: "annotations", annotations: currentAnnotations });
      post({ type: "planes", planes: currentPlanes });
      currentMeshOptions = await this.sendMeshOptions(document.uri, post);
      const view = await readViewState(document.uri);
      currentViewState = view ?? undefined;
      post({ type: "viewState", view });
      void loadModel(true);
      post({ type: "status", text: "Reverted to the last save." });
    };

    /**
     * (Re)tessellates a B-rep source with the current edits, (re)loads a
     * mesh, or (re)converts a meshio-only source.
     *
     * `showProgress` opts a B-rep load into a native, cancellable
     * `vscode.window.withProgress` notification — reserved for the two call
     * sites where a load is genuinely likely to be slow with a cold cache
     * (the document's initial open, and a full external-file reload): a
     * routine `editsChanged`/external-edits-sidecar-change re-tessellation
     * almost always hits the base-shape cache (roadmap "Base-shape caching
     * and incremental replay", closed) and completes in tens of
     * milliseconds, so popping a notification on every keystroke-driven edit
     * would be pure noise, not a helpful signal. The stale-result-discard
     * safety net below (via `brepLoadGeneration`) applies to EVERY call
     * regardless of `showProgress`, since the underlying race it closes can
     * happen on any of the four call sites, not just the slow ones.
     */
    /**
     * Roadmap "OpenSCAD `color()` and top-level objects become Parts" — the
     * interactive twin of `mcpTools.ts`'s `maybeAutoCreateCsgParts`. When a
     * `.csg`/`.scad` load reports colour groups, create one Part per distinct
     * colour — but only into a still-empty parts sidecar (never overwrite or
     * duplicate), only while no replayed op can renumber the base solids the
     * groups name, and after the open-time parts hydration has finished (so
     * the hydration's own `parts` post cannot overwrite this one). Persists
     * immediately and records the new disk revision so the parts watcher
     * reads our own write as an echo, not a conflict.
     */
    const autoCreateCsgColorParts = async (groups: readonly CsgColorGroup[] | undefined): Promise<void> => {
      if (!groups || groups.length === 0) return;
      try {
        await partsHydration;
        if (replayTail(effectiveEdits(), currentBakedThrough).length > 0) return;
        if (currentParts.length > 0 || (await readParts(document.uri)).length > 0) return;
        const parts = buildPartsFromCsgColors(groups);
        if (parts.length === 0) return;
        currentParts = parts;
        await writeParts(document.uri, parts);
        revisions.noteSynced("parts", await diskFingerprint("parts"));
        post({ type: "parts", parts });
        post({ type: "status", text: csgColorPartsNote(parts.length, groups) });
      } catch (err) {
        post({ type: "status", text: `Could not create Parts from color(): ${(err as Error).message}` });
      }
    };

    /**
     * Roadmap "Mid-surface extraction" follow-up: one auto-created Part per
     * distinct wall thickness, carrying `thicknessMm`, only into a still-empty
     * parts sidecar and only when the mid-surface op is the LAST replayed tail
     * op (its recorded face ids are valid at that step; a later op may renumber
     * them). Twin of mcpTools.ts's `maybeAutoCreateMidSurfaceParts`.
     */
    const autoCreateMidSurfaceParts = async (fact: MidSurfaceOpFact | undefined): Promise<void> => {
      if (!fact) return;
      try {
        await partsHydration;
        if (currentParts.length > 0 || (await readParts(document.uri)).length > 0) return;
        const specs = midSurfacePartsFromFact(fact);
        if (specs.length === 0) return;
        const parts: Part[] = specs.map((s, i) => ({
          id: randomUUID(),
          name: s.name,
          color: PALETTE[i % PALETTE.length],
          volumes: [],
          surfaces: s.surfaces,
          lines: [],
          points: [],
          thicknessMm: s.thicknessMm,
        }));
        currentParts = parts;
        await writeParts(document.uri, parts);
        revisions.noteSynced("parts", await diskFingerprint("parts"));
        post({ type: "parts", parts });
        post({ type: "status", text: midSurfacePartsNote(parts.length) });
      } catch (err) {
        post({ type: "status", text: `Could not create mid-surface Parts: ${(err as Error).message}` });
      }
    };

    /** A pipe tee or pipe network that is the last op gets its walls, ends and bore as Parts, into an empty sidecar only. */
    const autoCreatePipeParts = async ({ op, specs }: { op?: EditOp; specs?: readonly TeePartSpec[] } = {}): Promise<void> => {
      if (!specs || specs.length === 0) return;
      try {
        await partsHydration;
        if (currentParts.length > 0 || (await readParts(document.uri)).length > 0) return;
        const parts: Part[] = specs.map((s, i) => ({ id: randomUUID(), name: s.name, color: PALETTE[i % PALETTE.length], volumes: [], surfaces: s.surfaces, lines: [], points: [] }));
        currentParts = parts;
        await writeParts(document.uri, parts);
        revisions.noteSynced("parts", await diskFingerprint("parts"));
        post({ type: "parts", parts });
        post({ type: "status", text: pipePartsNote(op, parts.length) });
      } catch (err) {
        post({ type: "status", text: `Could not create Parts for the pipes: ${(err as Error).message}` });
      }
    };

    /**
     * Roadmap "Read PMI, layers, materials and colours from STEP" (layers/
     * materials increment) — the interactive twin of `mcpTools.ts`'s
     * `maybeAutoCreateStepLayerParts`. Same rules as `autoCreateCsgColorParts`
     * above: only into a still-empty parts sidecar, only while no replayed op
     * can renumber the base solids/faces the facts name, after parts hydration.
     * Builder warnings (density disagreements) ride the status line.
     */
    const autoCreateStepLayerParts = async (report: XcafLayerFactsReport | null | undefined): Promise<void> => {
      if (!report || (report.solids.length === 0 && report.faces.length === 0)) return;
      try {
        await partsHydration;
        if (replayTail(effectiveEdits(), currentBakedThrough).length > 0) return;
        if (currentParts.length > 0 || (await readParts(document.uri)).length > 0) return;
        const { parts, warnings } = buildPartsFromXcafFacts(report, PALETTE);
        if (parts.length === 0) return;
        currentParts = parts;
        await writeParts(document.uri, parts);
        revisions.noteSynced("parts", await diskFingerprint("parts"));
        post({ type: "parts", parts });
        for (const w of warnings) post({ type: "status", text: w });
        post({ type: "status", text: xcafLayerPartsNote(parts.length, report.unmatchedShapes) });
      } catch (err) {
        post({ type: "status", text: `Could not create Parts from STEP layers/materials: ${(err as Error).message}` });
      }
    };

    /** Brings the sketches up to date, then shows the model and, with `previousOps`, has the stored ids follow from that list. */
    const loadModel = (showProgress = false, previousOps?: EditOp[]): Promise<void> => liveSketches.load(() => startLoad(showProgress), previousOps);
    const startLoad = (showProgress: boolean): void => {
      if (!route) return;
      if (route.strategy === "three") {
        const url = webviewPanel.webview.asWebviewUri(document.uri).toString();
        post({ type: "loadUrl", url, format: route.format });
      } else if (route.strategy === "meshio") {
        // handleMeshio owns the parts round trip for this route (it may
        // auto-create Parts from region data) — keep currentParts in sync so
        // an immediate Save (before any user edit) doesn't flush a stale `[]`
        // over what was just written; see its doc comment.
        void this.handleMeshio(document.uri, route.format, post).then((parts) => {
          currentParts = parts;
        });
      } else {
        const format = route.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg" | "scad" | "fcstd" | "xao">;
        const generation = ++brepLoadGeneration.current;
        const autoFit = !showProgress;
        // Tier 0: replay only the unbaked tail — the baked prefix already
        // lives in the file on disk.
        const resolvedEdits = resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops;
        if (showProgress) {
          void vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title: `CAD Preview: Loading ${format.toUpperCase()}…`,
              cancellable: true,
            },
            async (progress, token) => {
              token.onCancellationRequested(() => {
                // Supersede this in-flight call (the discard-the-result half
                // of cancellation — still needed regardless of the line
                // below, since the kernel-worker child is shared across
                // every open document: killing it can only ever interrupt
                // whichever ONE call is truly executing right now, so a
                // request that was merely QUEUED behind another document's
                // in-flight call needs this generation bump to still be
                // discarded once it eventually DOES run against the
                // respawned child).
                brepLoadGeneration.current++;
                post({ type: "status", text: "Cancelled" });
                // Genuine interruption, scoped to THIS document (roadmap
                // "Document-scoped jobs and cancellation"): this tab's queued
                // jobs are dropped unsent and its running job — only if it is
                // this tab's — is killed. Another tab's running job is never
                // touched. The generation bump above still discards a result
                // that raced the cancel.
                docPipeline.cancel();
              });
              const outcome = await this.handleBRep(document.uri, format, post, resolvedEdits, documentKey, generation, brepLoadGeneration, autoFit, progress, currentBakedThrough, currentEdits.slice(0, currentBakedThrough).map((o) => o.op));
              await autoCreateCsgColorParts(outcome?.csgColors);
              await autoCreateStepLayerParts(outcome?.stepLayerFacts);
              await autoCreateMidSurfaceParts(outcome?.midSurfaceFact);
              await autoCreatePipeParts(outcome?.pipes);
            }
          );
        } else {
          void this.handleBRep(document.uri, format, post, resolvedEdits, documentKey, generation, brepLoadGeneration, autoFit, undefined, currentBakedThrough, currentEdits.slice(0, currentBakedThrough).map((o) => o.op)).then(async (outcome) => {
            await autoCreateCsgColorParts(outcome?.csgColors);
            await autoCreateStepLayerParts(outcome?.stepLayerFacts);
            await autoCreateMidSurfaceParts(outcome?.midSurfaceFact);
            await autoCreatePipeParts(outcome?.pipes);
          });
        }
      }
    };

    /**
     * Best-effort entity-id rebinding after ANY op-stack change — append,
     * `remove(index)`, undo, redo, or Clear (roadmap "Extend entity-id
     * rebinding to `remove_edit_op` (and undo/redo)", closed; previously
     * append-only — see `entityFacts.ts`'s `rebindPartsAcrossOps` for the
     * general unwind/rewind algorithm this now delegates the whole
     * `previousOps -> newOps` diff to, rather than pre-filtering to an
     * appended suffix here). No cheap "does the diff even contain a
     * topology-changing op" pre-check is needed here before calling in: the
     * OCCT WASM singleton is memoized (a repeat `getOcct()` call is
     * essentially free), and `rebindPartsAcrossOps` itself bails before any
     * real replay work when the two op lists are identical or a given step
     * turns out non-topology-changing — this wrapper only needs to skip the
     * obviously-pointless cases (no route, no Parts, or truly no change at
     * all). Persists the parts sidecar immediately (not debounced — this is
     * host-initiated and correctness-critical, unlike the user-typed
     * `partsChanged` autosave) and posts a fresh `"parts"` message so the
     * webview's `PartsModel.load()` (silent, no `onChange` echo — same
     * contract `"edits"`'s hydration already relies on) picks up the new ids
     * and `refreshColors()` recolours, exactly like the initial `ready`
     * hydration's own `"parts"` message. Also rebinds `currentAnnotations`
     * through the SAME shape-diff pass (`rebindPartsAcrossOps`'s optional 7th
     * parameter, reusing the identical `idMap` at zero extra OCCT cost) and
     * persists+posts `"annotations"` on the same terms — see `Annotation`'s
     * doc comment in `protocol.ts` for why it can reuse `Part`'s exact
     * id-remapping machinery. Layer membership (`currentLayers`) rides the
     * same pass on the same terms (optional 8th parameter) and
     * persists+posts `"layers"` on a real change.
     */
    const rebindPartsOnChange = async (previousOps: EditOp[], newOps: EditOp[]): Promise<void> => {
      if (!route || route.strategy !== "occt") return;
      const { rules } = rulesHost, { views } = assemblyHost;
      if (currentParts.length === 0 && currentAnnotations.length === 0 && currentLayers.length === 0 && rules.length === 0 && views.length === 0) return;
      if (JSON.stringify(previousOps) === JSON.stringify(newOps)) return;
      // Tier 0: both lists replay against the current (possibly baked) bytes,
      // so both are tailed identically — the diff stays meaningful.
      const previousTail = replayTail(previousOps, currentBakedThrough);
      const newTail = replayTail(newOps, currentBakedThrough);
      if (JSON.stringify(previousTail) === JSON.stringify(newTail)) return;
      try {
        const scadWarnings: string[] = [];
        const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
        for (const w of scadWarnings) post({ type: "status", text: w });
        const bytes = src.bytes;
        const format = src.format;
        // Rebind FIRST: the geometric pass maps the stored (pre-op) ids onto the
        // new state. Stored selectors then re-resolve against the new state, so
        // their ids are new-state ids the rebind must not see again (a rule's
        // freshly added face would be read as an unknown pre-op id and dropped).
        // Selector warnings surface on the status line; the parts message below
        // carries the final ids.
        const carried = carryStored(currentParts, rules, views);
        const result = await docPipeline.rebindPartsAcrossOps(
          this.context.extensionPath,
          bytes,
          format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
          previousTail,
          newTail,
          carried.parts,
          currentAnnotations,
          currentLayers
        );
        const moved = carried.back(result.parts);
        const rulesMoved = [rulesHost.moved(rules, moved.rules), assemblyHost.moved(views, moved.views)].includes(true);
        const selected = await docPipeline.resolvePartSelectors(
          this.context.extensionPath,
          bytes,
          format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
          newTail,
          moved.parts
        );
        for (const warning of selected.warnings) post({ type: "status", text: warning });
        if (selected.parts !== currentParts) {
          currentParts = selected.parts;
          await writeParts(document.uri, currentParts, undefined, undefined, rulesHost.rules, assemblyHost.views);
          post({ type: "parts", parts: currentParts });
        } else if (rulesMoved) {
          await writeParts(document.uri, currentParts, undefined, undefined, rulesHost.rules, assemblyHost.views);
        }
        if (result.annotations !== currentAnnotations) {
          currentAnnotations = result.annotations;
          await writeAnnotations(document.uri, currentAnnotations);
          post({ type: "annotations", annotations: currentAnnotations });
        }
        if (result.layers !== currentLayers) {
          currentLayers = result.layers;
          await writeLayers(document.uri, currentLayers, currentLayersNextId);
          post({ type: "layers", layers: currentLayers, nextId: currentLayersNextId });
        }
      } catch (err) {
        post({ type: "error", message: `Could not rebind entity ids: ${(err as Error).message}` });
      } finally {
        rulesHost.edited();
      }
    };

    /**
     * External-change reconciliation (roadmap "Sidecar and source
     * external-change reconciliation", closed). Without this, an MCP agent's
     * `apply_edit_ops`/`set_part`/`set_mesh_options` write to a sidecar while
     * this SAME document is ALSO open interactively is silently overwritten
     * by the next debounced webview autosave — there are no file watchers
     * anywhere else in this codebase, and `.edits.json`/`.parts.json`/
     * `.mesh.json` are otherwise only ever read once, in the `ready` handler
     * above. Same gap for the source CAD file itself (a
     * `download_standard_part` overwrite, a `git checkout`, an external
     * editor save).
     *
     * Content-comparison, not raw-event suppression: this extension's own
     * debounced writes ALSO fire these watchers, but by the time a write
     * lands on disk the in-memory `current*` state already equals what was
     * written, so the comparison below finds no difference and no-ops — this
      * is what makes the design safe against feedback loops with no "was this
      * my own write" flag/timestamp bookkeeping (and, transitively, safe
      * against `handleMeshio`'s and `rebindPartsOnChange`'s own occasional
      * `.parts.json` writes triggering a redundant-but-harmless reaction here
      * too). The CAD source file used to be the one exception (unconditional
      * reload — "this extension NEVER writes it"). Since Tier 0 Phase 1
      * (same-format save-in-place) that is no longer true: our own save sets
      * `expectOwnSourceSave`, consumed once by the watcher above. A genuine
      * external change still reloads unconditionally — no content comparison,
      * just reload.
     *
     * A short debounce per watched file (not the longer autosave one) avoids
     * reacting to a file mid-write by another process; `readEdits`/
     * `readParts`/`readMeshOptions` already tolerate a transiently-malformed
     * file by degrading to their existing defaults, same as on any other
     * read, so a read that races an in-progress write is never worse than
     * "reconcile again once the write finishes and the watcher fires again".
     */
    const watcherDisposables: vscode.Disposable[] = [];
    const watchForExternalChange = (uri: vscode.Uri, onSettled: () => void): void => {
      const basename = uri.path.slice(uri.path.lastIndexOf("/") + 1);
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(fileDir, basename));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const debounced = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(onSettled, EXTERNAL_CHANGE_DEBOUNCE_MS);
      };
      watcher.onDidChange(debounced);
      watcher.onDidCreate(debounced);
      watcherDisposables.push(watcher, { dispose: () => { if (timer) clearTimeout(timer); } });
    };

    // Roadmap "Explicit external-change conflict handling": an external write
    // that lands while THIS editor has an unsaved (debounce-pending) change
    // to the same sidecar is a conflict — neither version is silently
    // discarded. See `sidecarRevision.ts` for the rules and their honest
    // limits (detection, not a cross-process transaction).
    const revisions = new SidecarRevisionTracker();
    const sidecarUriFor: Record<SidecarKind, vscode.Uri> = {
      edits: editsSidecarUri(document.uri),
      parts: sidecarUri(document.uri),
      layers: layersSidecarUri(document.uri),
      planes: planesSidecarUri(document.uri),
      annotations: annotationsSidecarUri(document.uri),
      mesh: meshOptionsSidecarUri(document.uri),
    };
    const saveTimerOf: Record<SidecarKind, () => void> = {
      edits: () => editsSaveTimer && clearTimeout(editsSaveTimer),
      parts: () => partsSaveTimer && clearTimeout(partsSaveTimer),
      layers: () => layersSaveTimer && clearTimeout(layersSaveTimer),
      planes: () => planesSaveTimer && clearTimeout(planesSaveTimer),
      annotations: () => annotationsSaveTimer && clearTimeout(annotationsSaveTimer),
      mesh: () => meshSaveTimer && clearTimeout(meshSaveTimer),
    };
    const diskFingerprint = async (kind: SidecarKind): Promise<string> => {
      try {
        return fingerprint(await vscode.workspace.fs.readFile(sidecarUriFor[kind]));
      } catch {
        return fingerprint(null);
      }
    };
    // Seed the known revisions from what is on disk at open (the `ready`
    // hydration reads the same files).
    for (const kind of Object.keys(sidecarUriFor) as SidecarKind[]) {
      void diskFingerprint(kind).then((fp) => {
        if (revisions.knownRevision(kind) === undefined) revisions.noteSynced(kind, fp);
      });
    }
    /** Per kind: read the disk version and return an `adopt` thunk, or `null`
     * when disk already matches this editor (an echo of our own write). */
    type SidecarCheck = () => Promise<{ adopt: () => void; sides: ConflictSides } | null>;
    const checks = new Map<SidecarKind, SidecarCheck>();
    const openConflicts = new Set<SidecarKind>();
    const fileName = path.basename(document.uri.fsPath);

    /** Writes local state now, bypassing the conflict gate (an explicit overwrite). */
    const writeLocal = async (kind: SidecarKind): Promise<void> => {
      if (kind === "edits") await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), liveSketchConstraints());
      else if (kind === "parts") await writeParts(document.uri, currentParts, undefined, undefined, rulesHost.rules, assemblyHost.views);
      else if (kind === "layers") await writeLayers(document.uri, currentLayers, currentLayersNextId);
      else if (kind === "planes") await writePlanes(document.uri, currentPlanes);
      else if (kind === "annotations") await writeAnnotations(document.uri, currentAnnotations);
      else if (currentMeshOptions) {
        await writeMeshOptions(document.uri, currentMeshOptions);
        await writeGeoScript(document.uri, currentMeshOptions);
      }
      revisions.noteSynced(kind, await diskFingerprint(kind));
      revisions.resolve(kind);
    };

    const raiseConflict = async (kind: SidecarKind, sides: ConflictSides): Promise<void> => {
      revisions.pause(kind);
      saveTimerOf[kind]();
      if (openConflicts.has(kind)) return;
      openConflicts.add(kind);
      const label = SIDECAR_KIND_LABELS[kind];
      post({ type: "status", text: `${label}: external change conflicts with unsaved changes — autosave paused` });
      try {
        const reloadFromDisk = vscode.l10n.t("Reload from disk");
        const keepMine = vscode.l10n.t("Keep mine (overwrite)");
        const conflictMessage = (): string => {
          const kindLabel = ((): string => {
            switch (kind) {
              case "edits": return vscode.l10n.t("Edits");
              case "parts": return vscode.l10n.t("Parts");
              case "layers": return vscode.l10n.t("Layers");
              case "planes": return vscode.l10n.t("Construction planes");
              case "annotations": return vscode.l10n.t("Annotations");
              case "mesh": return vscode.l10n.t("Mesh options");
            }
          })();
          const counted = (n: number): string => {
            switch (kind) {
              case "edits": return selectPlural(n, { one: vscode.l10n.t("1 op"), other: vscode.l10n.t("{0} ops", n) }, vscode.env.language);
              case "parts": return selectPlural(n, { one: vscode.l10n.t("1 part"), other: vscode.l10n.t("{0} parts", n) }, vscode.env.language);
              case "layers": return selectPlural(n, { one: vscode.l10n.t("1 layer"), other: vscode.l10n.t("{0} layers", n) }, vscode.env.language);
              case "planes": return selectPlural(n, { one: vscode.l10n.t("1 plane"), other: vscode.l10n.t("{0} planes", n) }, vscode.env.language);
              case "annotations": return selectPlural(n, { one: vscode.l10n.t("1 annotation"), other: vscode.l10n.t("{0} annotations", n) }, vscode.env.language);
              case "mesh": return selectPlural(n, { one: vscode.l10n.t("1 setting"), other: vscode.l10n.t("{0} settings", n) }, vscode.env.language);
            }
          };
          if (sides.local !== null && sides.disk !== null) {
            return vscode.l10n.t(
              "{0} for {1} changed on disk while you had unsaved changes — disk now has {2}, this editor has {3} with unsaved changes.",
              kindLabel,
              fileName,
              counted(sides.disk),
              counted(sides.local)
            );
          }
          return vscode.l10n.t(
            "{0} for {1} changed on disk while you had unsaved changes — both the file on disk and this editor changed.",
            kindLabel,
            fileName
          );
        };
        const choice = await vscode.window.showWarningMessage(
          conflictMessage(),
          {},
          reloadFromDisk,
          keepMine
        );
        if (choice === reloadFromDisk) {
          const fresh = await checks.get(kind)?.();
          fresh?.adopt();
          revisions.noteSynced(kind, await diskFingerprint(kind));
          revisions.resolve(kind);
          post({ type: "status", text: `${label} reloaded from disk` });
        } else if (choice === keepMine) {
          await writeLocal(kind);
          post({ type: "status", text: `${label}: disk overwritten with this editor's version` });
        } else {
          post({
            type: "status",
            text: `${label}: autosave paused until the conflict is resolved — File ▸ Save overwrites the disk version`,
          });
        }
      } catch (err) {
        post({ type: "error", message: `Could not resolve the ${label.toLowerCase()} conflict: ${(err as Error).message}` });
      } finally {
        openConflicts.delete(kind);
      }
    };

    /** Debounced-autosave body for `kind`: checks disk against the known
     * revision first; a moved disk (or a paused kind) raises the conflict
     * instead of overwriting. */
    const guardedAutosave = async (kind: SidecarKind): Promise<void> => {
      const fp = await diskFingerprint(kind);
      if (!revisions.canWrite(kind, fp)) {
        const fresh = await checks.get(kind)?.();
        if (!fresh) {
          // Disk content equals ours after all (e.g. a formatting-only rewrite) — adopt the revision.
          revisions.noteSynced(kind, fp);
          if (!revisions.isPaused(kind)) return void (await writeLocal(kind));
          return;
        }
        void raiseConflict(kind, fresh.sides);
        return;
      }
      await writeLocal(kind);
    };

    const watchSidecar = (kind: SidecarKind, check: SidecarCheck): void => {
      checks.set(kind, check);
      watchForExternalChange(sidecarUriFor[kind], () => {
        void (async () => {
          const fp = await diskFingerprint(kind);
          const fresh = await check();
          const verdict = revisions.classifyDiskChange(kind, fresh === null);
          if (verdict === "echo") {
            revisions.noteSynced(kind, fp);
            return;
          }
          if (verdict === "conflict") {
            void raiseConflict(kind, fresh!.sides);
            return;
          }
          fresh!.adopt();
          revisions.noteSynced(kind, fp);
        })();
      });
    };

    /**
     * What happens when the model's geometry inputs changed on disk: reload,
     * or — with unbaked edits pending — ask first. Shared by the source
     * watcher and the `.scad` include watchers below, which differ only in
     * wording and in whether our own in-place save can have caused the event.
     */
    const reloadAfterInputChange = (what: string, replaced: string, holder: string): void => {
      if (!isDocumentDirty()) {
        post({ type: "status", text: `${what} changed on disk — reloading…` });
        rulesHost.edited();
        // A `.scad` source change can add, remove or rename Customizer
        // parameters — re-parse and re-post them alongside the reload so the
        // panel never shows a stale form.
        if (route?.format === "scad") {
          void vscode.workspace.fs.readFile(document.uri).then(
            (b) => post({ type: "scadParams", params: parseScadParameters(Buffer.from(b).toString("utf8")) }),
            () => post({ type: "scadParams", params: [] })
          );
        }
        void loadModel(true);
        return;
      }
      // An external source replacement while unbaked edits are pending: the
      // edits sidecar survives either way, but replaying the tail over a
      // different base is the user's call, not ours.
      void (async () => {
        const reload = vscode.l10n.t("Reload");
        const choice = await vscode.window.showWarningMessage(
          vscode.l10n.t("{0} was replaced on disk while {1} has {2} unsaved edit(s). Reload the new file (your edits are kept in the sidecar and replayed over it)?", replaced, holder, unsavedEditCount()),
          {},
          reload,
          vscode.l10n.t("Keep editing")
        );
        if (choice === reload) {
          post({ type: "status", text: `${what} changed on disk — reloading…` });
          rulesHost.edited();
          void loadModel(true);
        } else {
          post({ type: "status", text: `${what} changed on disk — still showing the previous version; reopen to load it` });
        }
      })();
    };

    watchForExternalChange(document.uri, () => {
      if (!route) return;
      // Tier 0: our own in-place save fires this watcher too — skip exactly
      // one event rather than "reloading" what we just wrote.
      if (expectOwnSourceSave) {
        expectOwnSourceSave = false;
        return;
      }
      reloadAfterInputChange("File", fileName, "it");
    });

    // Roadmap "OpenSCAD include tracking and conversion cache": a `.scad` model
    // that `use`s / `include`s / `import()`s other files must reload when THOSE
    // change, or the viewer silently shows stale geometry. The file list is
    // openscad's own `-d` dependency list, announced by `scadService.ts` after
    // every conversion; we keep exactly one watcher per listed file, diffed on
    // each announcement. The reload's own conversion re-announces an unchanged
    // list, so this cannot loop. (The conversion cache validates the same files
    // by content, so the reload is a real re-evaluation, not a stale hit.)
    const dependencyWatchers = new Map<string, vscode.Disposable>();
    const watchDependency = (dep: string): vscode.Disposable => {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(path.dirname(dep)), path.basename(dep))
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      const debounced = (): void => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (route) reloadAfterInputChange(`Included file ${path.basename(dep)}`, `Included file ${path.basename(dep)}`, fileName);
        }, EXTERNAL_CHANGE_DEBOUNCE_MS);
      };
      watcher.onDidChange(debounced);
      watcher.onDidCreate(debounced);
      watcher.onDidDelete(debounced);
      return {
        dispose: () => {
          if (timer) clearTimeout(timer);
          watcher.dispose();
        },
      };
    };
    const syncDependencyWatchers = (deps: readonly string[]): void => {
      const wanted = new Set(deps);
      for (const [dep, w] of dependencyWatchers) {
        if (!wanted.has(dep)) {
          w.dispose();
          dependencyWatchers.delete(dep);
        }
      }
      for (const dep of wanted) {
        if (!dependencyWatchers.has(dep)) dependencyWatchers.set(dep, watchDependency(dep));
      }
    };
    const stopListeningForDependencies = onScadDependencies((src, deps) => {
      if (src === path.resolve(document.uri.fsPath)) syncDependencyWatchers(deps);
    });
    watcherDisposables.push({
      dispose: () => {
        stopListeningForDependencies();
        for (const w of dependencyWatchers.values()) w.dispose();
        dependencyWatchers.clear();
      },
    });

    watchSidecar("edits", async () => {
      const parsed = await readEdits(document.uri);
      const { ops: resolvedOps } = resolvePlaneRefs(parsed.ops, currentPlanes);
      if (JSON.stringify(resolvedOps) === JSON.stringify(currentEdits) && JSON.stringify(parsed.variables) === JSON.stringify(currentVariables) &&
        JSON.stringify([parsed.configurations ?? [], parsed.activeConfiguration ?? null]) === JSON.stringify([currentConfigurations, currentActiveConfiguration]) &&
        JSON.stringify(parsed.sketchConstraints ?? []) === JSON.stringify(validateSketchConstraints(liveSketchConstraints()) ?? [])) {
        return null;
      }
      return {
        sides: { local: currentEdits.length, disk: resolvedOps.length },
        adopt: () => {
          const previousOps = currentEdits;
          currentEdits = resolvedOps;
          currentVariables = parsed.variables;
          currentSketchConstraints = parsed.sketchConstraints ?? [];
          currentConfigurations = parsed.configurations ?? [];
          currentActiveConfiguration = parsed.activeConfiguration ?? null;
      currentConfigurations = parsed.configurations ?? [];
      currentActiveConfiguration = parsed.activeConfiguration ?? null;
          // Tier 0: an external writer (only this extension's own save-in-place
          // sets it today) may have moved the watermark — adopt it so the tail
          // slice below stays aligned with the file on disk.
          currentBakedThrough = parsed.bakedThrough;
          if (route && route.strategy === "occt") {
            void loadModel(false, previousOps);
          }
          // A pure append by another writer (typically an agent) is marked in
          // the history; any other change (removal, reorder) is just adopted.
          postEdits(isExternalAppend(previousOps, currentEdits) ? { externalFrom: previousOps.length } : {});
          post({ type: "status", text: "Edits updated externally" });
        },
      };
    });

    watchSidecar("parts", async () => {
      const { parts, poses, joints, rules, explodedViews } = await readPartsFile(document.uri);
      if (JSON.stringify(parts) === JSON.stringify(currentParts)) {
        rulesHost.adopt(rules);
        assemblyHost.adopt(explodedViews);
        if (JSON.stringify(poses) !== JSON.stringify(currentNamedPoses)) {
          currentNamedPoses = poses;
          post({ type: "namedPoses", poses });
        }
        if (JSON.stringify(joints) !== JSON.stringify(currentJoints)) {
          currentJoints = joints;
          post({ type: "joints", joints });
        }
        return null;
      }
      return {
        sides: { local: currentParts.length, disk: parts.length },
        adopt: () => {
          currentParts = parts;
          currentNamedPoses = poses;
          currentJoints = joints;
          post({ type: "parts", parts: currentParts });
          post({ type: "namedPoses", poses });
          post({ type: "joints", joints });
          rulesHost.adopt(rules);
          assemblyHost.adopt(explodedViews);
          post({ type: "status", text: "Parts updated externally" });
        },
      };
    });

    watchSidecar("layers", async () => {
      const layersFile = await readLayers(document.uri);
      if (JSON.stringify(layersFile.layers) === JSON.stringify(currentLayers)) return null;
      return {
        sides: { local: currentLayers.length, disk: layersFile.layers.length },
        adopt: () => {
          currentLayers = layersFile.layers;
          currentLayersNextId = layersFile.nextId;
          post({ type: "layers", layers: currentLayers, nextId: currentLayersNextId });
          post({ type: "status", text: "Layers updated externally" });
        },
      };
    });

    watchSidecar("planes", async () => {
      const planes = await readPlanes(document.uri);
      if (JSON.stringify(planes) === JSON.stringify(currentPlanes)) return null;
      return {
        sides: { local: currentPlanes.length, disk: planes.length },
        adopt: () => {
          currentPlanes = planes;
          post({ type: "planes", planes: currentPlanes });
          post({ type: "status", text: "Construction planes updated externally" });
          const { ops: resolvedOps } = resolvePlaneRefs(currentEdits, currentPlanes);
          if (JSON.stringify(resolvedOps) !== JSON.stringify(currentEdits)) {
            const previousOps = currentEdits;
            currentEdits = resolvedOps;
            if (route && route.strategy === "occt") {
              void loadModel(false, previousOps);
            }
            postEdits();
          }
        },
      };
    });

    watchSidecar("annotations", async () => {
      const annotations = await readAnnotations(document.uri);
      if (JSON.stringify(annotations) === JSON.stringify(currentAnnotations)) return null;
      return {
        sides: { local: currentAnnotations.length, disk: annotations.length },
        adopt: () => {
          currentAnnotations = annotations;
          post({ type: "annotations", annotations: currentAnnotations });
          post({ type: "status", text: "Annotations updated externally" });
        },
      };
    });

    watchSidecar("mesh", async () => {
      const options = await readMeshOptions(document.uri);
      if (JSON.stringify(options) === JSON.stringify(currentMeshOptions)) return null;
      return {
        sides: { local: null, disk: null },
        adopt: () => {
          currentMeshOptions = options;
          post({ type: "meshingOptions", options });
          post({ type: "status", text: "Mesh options updated externally" });
        },
      };
    });

    watchForExternalChange(viewStateSidecarUri(document.uri), () => {
      void (async () => {
        const view = await readViewState(document.uri);
        if (JSON.stringify(view) === JSON.stringify(currentViewState ?? null)) return;
        currentViewState = view ?? undefined;
        post({ type: "viewState", view });
        post({ type: "status", text: "View updated externally" });
      })();
    });

    // OpenSCAD Customizer overrides (roadmap "OpenSCAD Customizer panel in the
    // viewer"): content-compared like every other sidecar watcher — our own
    // Apply writes land in memory before they land on disk, so they read as
    // echoes. An external change adopts + reloads the geometry (the overrides
    // are the conversion's inputs). No conflict prompt (the `viewState`
    // precedent): Apply is an explicit write, not a debounced autosave racing
    // a keystroke, so last-writer-wins is the honest rule.
    watchForExternalChange(scadOverridesSidecarUri(document.uri), () => {
      void (async () => {
        const overrides = await readScadOverrides(document.uri);
        if (JSON.stringify(overrides) === JSON.stringify(currentScadOverrides)) return;
        currentScadOverrides = overrides;
        post({ type: "scadOverrides", overrides: currentScadOverrides });
        post({ type: "status", text: "Customizer overrides updated externally" });
        if (route?.format === "scad") void loadModel();
      })();
    });

    webviewPanel.onDidDispose(() => {
      for (const d of watcherDisposables) d.dispose();
      liveSketches.stop();
      // Fire-and-forget — nothing depends on this settling before the tab
      // finishes closing (matches every other fire-and-forget cleanup in
      // this method); frees this document's cached OCCT handles inside the
      // shared kernel-worker child, plus the live-operation-preview's
      // separate `::oppreview` entry (same key prefix + suffix convention
      // `handleOpPreview` replays under).
      // Drop this tab's queued/running kernel work first — nothing will read it.
      docPipeline.cancel();
      for (const job of this.meshingJobs.values()) {
        if (job.documentKey === documentKey) this.cancelMeshingJob(document.uri, job.requestId);
      }
      this.scopedPipelines.delete(documentKey);
      void this.pipeline.disposeBRepCacheForDocument(documentKey);
      void this.pipeline.disposeBRepCacheForDocument(`${documentKey}::oppreview`);
    });

    // Track this editor as the active one while it is focused, so the
    // File-menu commands/keybindings can reach it.
    const session: EditorSession = {
      uri: document.uri,
      export: () => {
        if (route) this.handleExport(document.uri, route, post, pending, effectiveEdits(), currentParts, currentBakedThrough, (f) => performSaveInPlace(f));
      },
      save: flushSidecars,
      savePreprocess: () => {
        void flushSidecars().then(() => this.handleSavePreprocess(document.uri, post));
      },
      reportIssue: () => {
        void this.reportIssue(document.uri.fsPath, currentEdits, this.lastOpOutcomes.get(document.uri.toString()) ?? []);
      },
      screenshot: () => {
        void this.handleScreenshot(document.uri, post, pending);
      },
      exportSvg: () => {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "svg", currentAnnotations, currentLayers, false, currentBakedThrough);
      },
      exportMesh: () => {
        void this.handleExportMesh(document.uri, route, effectiveEdits(), currentMeshOptions, post, currentBakedThrough);
      },
      zoomToSelection: () => {
        post({ type: "zoomToSelection" });
      },
      exportDxf: () => {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "dxf", currentAnnotations, currentLayers, false, currentBakedThrough);
      },
      exportDrawing: () => {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "svg", currentAnnotations, currentLayers, true, currentBakedThrough);
      },
      exportSheet: () => {
        if (route) void this.handleExportSheet(document.uri, route, post, effectiveEdits(), currentAnnotations, currentLayers, currentBakedThrough, selectedFaces);
      },
      post,
    };
    this.sessions.set(documentKey, session);
    // Tier 0 Phase 2 — save/revert entry points for `saveCustomDocument` /
    // `revertCustomDocument` (they mutate closure state no class method can
    // reach). Removed on dispose alongside the session entry below.
    this.documentSavers.set(documentKey, {
      save: saveDocumentSource,
      revert: revertToSavePoint,
      markDirty: () => this.fireDirty(document),
      receive: (msg) => handleWebviewMessage(msg),
    });
    const track = () => {
      if (webviewPanel.active) this.activeSession = session;
    };
    track();
    webviewPanel.onDidChangeViewState(track);
    webviewPanel.onDidDispose(() => {
      if (this.activeSession === session) this.activeSession = undefined;
      this.sessions.delete(documentKey);
      this.documentSavers.delete(documentKey);
    });

    let handleWebviewMessage: (msg: WebviewToHost) => Promise<void> = async () => {};
    webviewPanel.webview.onDidReceiveMessage(handleWebviewMessage = async (msg: WebviewToHost) => {
      if (msg.type === "contextLost") {
        // WebGL context loss (roadmap: WebGL context-loss recovery): the viewer recovers in place;
        // log it so an embedder/operator can correlate driver resets.
        console.error("[cad-preview] WebGL context lost in a viewer; awaiting browser restore");
        return;
      }
      // An answer about the model waits for sketches that are being solved again.
      if (/Request$|^export|^meshingGenerate$/.test(msg.type) && liveSketches.idle()) await liveSketches.idle();
      if (msg.type === "ready") {
        post({ type: "kernelStatus", state: this.pipeline.kernelState() });
        if (!route) {
          post({ type: "error", message: `Unsupported file type: ${document.uri.fsPath}` });
          return;
        }
        // Repair an interrupted save-in-place FIRST — mesh or B-rep — so the
        // hydration below reads whatever watermark recovery
        // landed. A `finish` here is the difference between the pending edits
        // applying once and being replayed over geometry that already contains
        // them. A `restore` rewrote the source, which `loadModel(true)` below
        // then picks up.
        await recoverSave();
        // Load edits before the model so a B-rep source is tessellated already-edited.
        // Planes are loaded alongside edits so any `planeId` can be resolved
        // before the first tessellation (otherwise a `planeId`-only op would
        // have no cached vectors to fall back on).
        const [parsed, planesInitial] = await Promise.all([readEdits(document.uri), readPlanes(document.uri)]);
        const { ops: resolvedEdits } = resolvePlaneRefs(parsed.ops, planesInitial);
        currentEdits = resolvedEdits;
        currentVariables = parsed.variables;
          currentSketchConstraints = parsed.sketchConstraints ?? [];
      currentConfigurations = parsed.configurations ?? [];
      currentActiveConfiguration = parsed.activeConfiguration ?? null;
        currentBakedThrough = parsed.bakedThrough;
        currentPlanes = planesInitial;
        liveSketches.changes = 0;
        void loadModel(true);
        postEdits();
        post({ type: "planes", planes: currentPlanes });
        // The meshio route's own handleMeshio() (above) owns the parts round
        // trip for that route instead (it may need to auto-create Parts from
        // region data first) — calling both would double-post "parts".
        if (!route || route.strategy !== "meshio") {
          partsHydration = this.sendParts(document.uri, post).then(async ({ parts, poses, joints, rules, explodedViews }) => {
            currentParts = parts;
            currentNamedPoses = poses;
            currentJoints = joints;
            rulesHost.adopt(rules);
            assemblyHost.adopt(explodedViews);
            // Heal a stale selector cache on open (a part whose query still
            // hits keeps its stored ids; anything else freezes with a status
            // line, same terms as the edit-driven path below). Gated inside
            // resolvePartSelectors to docs carrying no selector at all.
            if (route?.strategy === "occt" && currentParts.some((p) => p.selector !== undefined)) {
              try {
                const scadWarnings: string[] = [];
                const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
                for (const w of scadWarnings) post({ type: "status", text: w });
                const bytes = src.bytes;
                const format = src.format;
                const selected = await docPipeline.resolvePartSelectors(
                  this.context.extensionPath,
                  bytes,
                  format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
                  replayTail(effectiveEdits(), currentBakedThrough),
                  currentParts
                );
                if (selected.parts !== currentParts) {
                  currentParts = selected.parts;
                  await writeParts(document.uri, currentParts);
                  post({ type: "parts", parts: currentParts });
                }
                for (const warning of selected.warnings) post({ type: "status", text: warning });
              } catch (err) {
                post({ type: "error", message: `Could not resolve stored selectors: ${(err as Error).message}` });
              }
            }
          });
        }
        void readAnnotations(document.uri).then((annotations) => {
          currentAnnotations = annotations;
          post({ type: "annotations", annotations: currentAnnotations });
        });
        void readLayers(document.uri).then((layersFile) => {
          currentLayers = layersFile.layers;
          currentLayersNextId = layersFile.nextId;
          post({ type: "layers", layers: currentLayers, nextId: currentLayersNextId });
        });
        void this.sendMeshOptions(document.uri, post).then((options) => {
          currentMeshOptions = options;
        });
        void readViewState(document.uri).then((view) => {
          currentViewState = view ?? undefined;
          post({ type: "viewState", view });
        });
        // OpenSCAD Customizer (roadmap "OpenSCAD Customizer panel in the
        // viewer"): params come from the source text (same parseScadParameters
        // list_scad_parameters uses — no binary needed), overrides from the
        // sidecar. Posted for a `.scad` document only; anything else leaves
        // the panel hidden with nothing to hydrate.
        if (route.format === "scad") {
          void (async () => {
            try {
              const text = Buffer.from(await vscode.workspace.fs.readFile(document.uri)).toString("utf8");
              post({ type: "scadParams", params: parseScadParameters(text) });
            } catch {
              post({ type: "scadParams", params: [] });
            }
          })();
          void readScadOverrides(document.uri).then((overrides) => {
            currentScadOverrides = overrides;
            post({ type: "scadOverrides", overrides: currentScadOverrides });
          });
        }
        this.sendViewerDefaults(post);
        void this.sendFrameProfiles(document.uri, post);
        void this.sendMacros(document.uri, post);
        void this.sendMeshPresets(document.uri, post);
        if (this.camerasLinked) {
          post({ type: "camerasLinked", enabled: true });
        }
        return;
      }

      if (msg.type === "simulationLoad" || msg.type === "simulationSave") {
        await post(simulationRequest(document.uri.scheme === "file" ? document.uri.fsPath : "", msg, currentParts));
        return;
      }

      if (msg.type === "partsChanged") {
        // Debounced autosave; the CAD file itself is never written, only the sidecar.
        const parts: Part[] = msg.parts;
        const before = currentParts;
        currentParts = parts;
        rulesHost.partsEdited(before, parts);
        if (partsSaveTimer) clearTimeout(partsSaveTimer);
        revisions.markLocalPending("parts");
        partsSaveTimer = setTimeout(() => {
          void guardedAutosave("parts").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save parts: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        return;
      }

      if (msg.type === "designRulesChanged") {
        void rulesHost.change(msg.rules).catch((err) => post({ type: "error", message: `Could not save the design rules: ${(err as Error).message}` }));
        return;
      }
      if (msg.type === "designRulesCheck") {
        void rulesHost.check();
        return;
      }
      if (msg.type === "toleranceRequest") {
        void rulesHost.analyse(msg);
        return;
      }
      if (msg.type === "explodedViewsChanged") {
        void assemblyHost.change(msg.views).catch((err) => post({ type: "error", message: `Could not save the exploded views: ${(err as Error).message}` }));
        return;
      }
      if (msg.type === "removalRequest") {
        void assemblyHost.removal(msg);
        return;
      }
      if (msg.type === "disassemblyRequest") {
        void assemblyHost.plan(msg);
        return;
      }

      if (msg.type === "layersChanged") {
        // Debounced autosave, own timer — mirrors partsChanged.
        const layers: Layer[] = msg.layers;
        currentLayers = layers;
        if (layersSaveTimer) clearTimeout(layersSaveTimer);
        revisions.markLocalPending("layers");
        layersSaveTimer = setTimeout(() => {
          void guardedAutosave("layers").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save layers: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        return;
      }

      if (msg.type === "annotationsChanged") {
        // Debounced autosave, own timer — mirrors partsChanged.
        const annotations: Annotation[] = msg.annotations;
        currentAnnotations = annotations;
        if (annotationsSaveTimer) clearTimeout(annotationsSaveTimer);
        revisions.markLocalPending("annotations");
        annotationsSaveTimer = setTimeout(() => {
          void guardedAutosave("annotations").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save annotations: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        return;
      }

      if (msg.type === "planesChanged") {
        // Debounced autosave, own timer — mirrors partsChanged.
        const planes: ConstructionPlane[] = msg.planes;
        currentPlanes = planes;
        if (planesSaveTimer) clearTimeout(planesSaveTimer);
        revisions.markLocalPending("planes");
        planesSaveTimer = setTimeout(() => {
          void guardedAutosave("planes").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save construction planes: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        return;
      }

      if (msg.type === "scadApplyOverrides") {
        // OpenSCAD Customizer Apply (roadmap "OpenSCAD Customizer panel in the
        // viewer"): validate the form's values against the live source text
        // (unknown names and wrong types dropped with a warning, out-of-range
        // applied with a note — the convert_scad rule), persist the validated
        // set, and reload the geometry with the values as -D overrides. The
        // source file itself is never written. An override that changes a
        // dimension can renumber edge-N/face-N ids authored against the
        // defaults — Parts and annotations go through the existing rebind, but
        // a changed *base* is outside what entityRebind repairs, so the reload
        // warns loudly instead of claiming verified highlights.
        if (!route || route.format !== "scad") return;
        void (async () => {
          try {
            const text = Buffer.from(await vscode.workspace.fs.readFile(document.uri)).toString("utf8");
            const { defines, warnings } = validateScadOverrides(parseScadParameters(text), msg.overrides);
            currentScadOverrides = defines;
            try {
              await writeScadOverrides(document.uri, currentScadOverrides);
            } catch (err) {
              post({ type: "error", message: `Could not save Customizer overrides: ${(err as Error).message}` });
              return;
            }
            post({ type: "scadOverrides", overrides: currentScadOverrides });
            for (const w of warnings) post({ type: "status", text: w });
            if (currentParts.length > 0 || currentAnnotations.length > 0) {
              post({
                type: "status",
                text: "Customizer overrides changed the base shape — Part and annotation ids may have shifted; check highlights before meshing.",
              });
            }
            rulesHost.edited();
            void loadModel(true);
          } catch (err) {
            post({ type: "error", message: `Could not apply Customizer overrides: ${(err as Error).message}` });
          }
        })();
        return;
      }

      if (msg.type === "exportVariables") {
        const ext = msg.format === "json" ? "json" : "csv";
        const text = typeof msg.text === "string" ? msg.text.slice(0, 1_000_000) : "";
        await this.promptSaveAndWrite(
          document.uri.with({ path: document.uri.path.replace(/\.[^./]+$/, "") + ".variables.x" }),
          ext,
          ext.toUpperCase(),
          async () => new TextEncoder().encode(text),
          post
        );
        return;
      }

      if (msg.type === "editsChanged") {
        liveSketches.changes++;
        const previousOps = currentEdits;
        if (msg.indexMap) {
          const used = liveSketchConstraints().length - remapSketchConstraints(liveSketchConstraints(), msg.indexMap).length;
          currentSketchConstraints = remapSketchConstraints(currentSketchConstraints, msg.indexMap);
          if (used > 0) post({ type: "status", text: vscode.l10n.t("Removed {0} sketch constraint(s) together with the edit they used.", used) });
        }
        currentEdits = msg.ops;
        currentVariables = msg.variables;
        // The ops moved: a prior solve report no longer describes them, and
        // the sketch panel's trim/extend curve list must follow the op stack.
        lastSketchReport = null;
        lastSketchSkipped = [];
        postSketchState();
        if (msg.configurations !== undefined) {
          const cfg = validateConfigurationState(msg.configurations, msg.activeConfiguration);
          currentConfigurations = cfg.configurations;
          currentActiveConfiguration = cfg.activeConfiguration;
        }
        // Tier 0 Phase 2+3 — dirty tracking: an unbaked tail on a source
        // that can bake it marks the editor dirty (VS Code clears it when a
        // save/revert completes). The predicate is `isDocumentDirty` (defined
        // with the watermark above) — shared with the menubar's document chip.
        if (isDocumentDirty()) {
          this.fireDirty(document);
        }
        // The chip is synced on EVERY edit, not only when dirty: undoing back to
        // the save point makes the tail empty, which must clear the chip's dot —
        // and for a mesh source nothing else posts to the webview on this path
        // (mesh edits are applied client-side), so this is the only place that
        // would notice. VS Code's own tab dot stays lit in that case until a
        // save/revert; the chip is the accurate one.
        syncDocumentInfo();
        // Debounced sidecar autosave (separate timer/file from parts).
        if (editsSaveTimer) clearTimeout(editsSaveTimer);
        revisions.markLocalPending("edits");
        editsSaveTimer = setTimeout(() => {
          void guardedAutosave("edits").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save edits: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        // B-rep edits are applied in the host, so re-tessellate immediately. Mesh
        // edits are applied in the webview itself, which already updated the view.
        if (route && route.strategy === "occt") {
          // Tier 0: undo/remove crossing the save point cannot be honored —
          // the baked prefix lives in the file itself now. Past the point the
          // view simply shows the saved state (tail replay is empty there);
          // a change WITHIN the baked prefix would misalign the tail, so say
          // so loudly rather than rendering a confidently-wrong model. Full
          // refusal (undo-past-save) is Phase 2 editor-contract work.
          if (
            currentBakedThrough > 0 &&
            JSON.stringify(previousOps.slice(0, currentBakedThrough)) !==
              JSON.stringify(currentEdits.slice(0, Math.min(currentBakedThrough, currentEdits.length)))
          ) {
            post({
              type: "error",
              message: `That edit touches ops already saved into ${document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1)} itself — close and reopen the file to work from the saved state.`,
            });
          }
          void loadModel(false, previousOps);
        } else if (liveSketches.pending()) void liveSketches.settle();
        return;
      }

      if (msg.type === "viewChanged") {
        currentViewState = msg.view;
        // Debounced sidecar autosave (separate timer/file from parts/edits/mesh).
        if (viewSaveTimer) clearTimeout(viewSaveTimer);
        viewSaveTimer = setTimeout(() => {
          void writeViewState(document.uri, msg.view).then(
            undefined,
            (err) => post({ type: "error", message: `Could not save view state: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        if (this.camerasLinked) {
          const camera = {
            viewDirection: msg.view.viewDirection,
            cameraUp: msg.view.cameraUp,
            orthographic: msg.view.orthographic,
          };
          for (const [key, s] of this.sessions) {
            if (key === documentKey) continue;
            s.post({ type: "linkedCamera", camera });
          }
        }
        return;
      }

      if (msg.type === "setCamerasLinked") {
        this.camerasLinked = msg.enabled;
        for (const s of this.sessions.values()) {
          s.post({ type: "camerasLinked", enabled: msg.enabled });
        }
        return;
      }

      if (msg.type === "recommendedSizeRequest") {
        // FE Mesh panel's "Manifest…" (roadmap "Physics-calibrated
        // size presets"): read the sibling-written handoff's
        // recommendedElementSize/recommendedSizeRule and return native mm for
        // the panel's Apply (sets Size max only; never generates).
        void (async () => {
          try {
            const picked = await vscode.window.showOpenDialog({
              canSelectMany: false,
              openLabel: "Use recommended size",
              title: "Choose a handoff manifest carrying recommendedElementSize (VSCode-MDPA-Preview)",
              filters: { "Handoff manifest": ["json"], "All files": ["*"] },
            });
            const fileUri = picked?.[0];
            if (!fileUri) {
              post({ type: "recommendedSizeResult", requestId: msg.requestId, ok: false, cancelled: true, message: "No handoff manifest chosen." });
              return;
            }
            const text = Buffer.from(await vscode.workspace.fs.readFile(fileUri)).toString("utf8");
            const rec = recommendedSizeFromHandoffJson(text);
            if (!rec) {
              post({
                type: "recommendedSizeResult",
                requestId: msg.requestId,
                ok: false,
                message: `No positive recommendedElementSize (or nested recommendedSize.value) found in ${path.basename(fileUri.fsPath)}.`,
              });
              return;
            }
            post({
              type: "recommendedSizeResult",
              requestId: msg.requestId,
              ok: true,
              path: fileUri.fsPath,
              value: recommendedSizeInMm(rec),
              rawValue: rec.value,
              rule: rec.rule,
              ...(rec.source ? { source: rec.source } : {}),
              ...(rec.unit ? { unit: rec.unit } : {}),
              ...(rec.scaleFactor !== undefined ? { scaleFactor: rec.scaleFactor } : {}),
            });
          } catch (err) {
            post({ type: "recommendedSizeResult", requestId: msg.requestId, ok: false, message: (err as Error).message });
          }
        })();
        return;
      }

      if (msg.type === "sizeMapFileRequest") {
        // FE Mesh panel's "Choose size map…" (roadmap "Size field from a
        // previous solution"): the host owns the dialog and reads the mesh
        // through the shared meshio++ resolver; the resolved samples go back
        // for the webview to store in options.sizeField (persisted in .mesh.json).
        void (async () => {
          try {
            const picked = await vscode.window.showOpenDialog({
              canSelectMany: false,
              openLabel: "Use size map",
              title: "Choose a size-map mesh file (one scalar point_data array)",
              filters: {
                "Mesh files": [
                  "vtk", "vtu", "med", "cgns", "exo", "e", "xdmf", "mdpa",
                  "msh", "msh2", "inp", "unv", "su2", "mesh", "bdf",
                  "xda", "xdr", "plt", "xplt", "meshb", "t19", "fil", "rst", "d3plot", "op2",
                ],
                "All files": ["*"],
              },
            });
            const fileUri = picked?.[0];
            if (!fileUri) {
              post({ type: "sizeMapFileResult", requestId: msg.requestId, ok: false, cancelled: true, message: "No size map file chosen." });
              return;
            }
            const warnings: string[] = [];
            const sizeMin = Number.isFinite(msg.sizeMin) && msg.sizeMin > 0 ? msg.sizeMin : 0;
            const sizeMax = Number.isFinite(msg.sizeMax) && msg.sizeMax > 0 ? msg.sizeMax : SIZE_MAX_SENTINEL;
            const bounds = {
              sizeMin,
              sizeMax,
              ...(currentMeshOptions?.sizeField && currentMeshOptions.sizeField.length > 0 ? { sizeField: currentMeshOptions.sizeField } : {}),
            };
            const resolved = await resolveSizeFieldFile(
              {
                readBytes: async (filePath) => new Uint8Array(await vscode.workspace.fs.readFile(vscode.Uri.file(filePath))),
                resolveCompanions: (filePath, format, bytes) =>
                  resolveMeshioCompanionsFor(vscode.Uri.file(filePath), path.basename(filePath), format, bytes),
                readSizeFieldSamples: (...args) => this.docPipeline(document.uri).readSizeFieldSamples(...args),
              },
              { path: fileUri.fsPath },
              bounds,
              warnings
            );
            post({
              type: "sizeMapFileResult",
              requestId: msg.requestId,
              ok: true,
              ...resolved.facts,
              sizeField: resolved.samples,
              warnings,
            });
          } catch (err) {
            post({ type: "sizeMapFileResult", requestId: msg.requestId, ok: false, message: (err as Error).message });
          }
        })();
        return;
      }

      if (msg.type === "meshingChanged") {
        const options = msg.options;
        currentMeshOptions = options;
        // Debounced sidecar autosave (separate timer/files from parts and edits).
        if (meshSaveTimer) clearTimeout(meshSaveTimer);
        revisions.markLocalPending("mesh");
        meshSaveTimer = setTimeout(() => {
          void guardedAutosave("mesh").then(
            undefined,
            (err) => post({ type: "error", message: `Could not save mesh options: ${(err as Error).message}` })
          );
        }, PARTS_SAVE_DEBOUNCE_MS);
        return;
      }

      if (msg.type === "meshDeviationRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          const input = await this.resolveMeshInput(document.uri, route, effectiveEdits(), msg.stl, "mm", currentBakedThrough);
          if (!input) throw new Error("No mesh geometry available: missing STL data.");
          const { parts, options } = await this.resolveMeshPartsAndOptions(document.uri, input, msg.options);
          let reference: Parameters<KernelClient["measureMeshDeviation"]>[1];
          if (route.strategy === "occt") {
            const src = await this.readOcctSource(document.uri, route.format, []);
            reference = {
              kind: "brep",
              bytes: src.bytes,
              format: src.format as "step" | "iges" | "brep" | "csg",
              ops: replayTail(effectiveEdits(), currentBakedThrough),
            };
          } else if (input.kind === "stl") {
            reference = { kind: "stl", stlBytes: input.stlBytes };
          } else {
            throw new Error("No reference surface available for this source.");
          }
          const result = await docPipeline.measureMeshDeviation(this.context.extensionPath, reference, input, options, parts, {
            tolerance: msg.tolerance,
            perCorner: true,
          });
          for (const w of result.warnings) post({ type: "status", text: w });
          const corners = result.corners!;
          post({
            type: "meshDeviationResult",
            requestId: msg.requestId,
            report: result.report,
            positions: encodeBuffer(corners.positions),
            distances: encodeBuffer(corners.distances),
            // The overlay colours mesh vertices by THEIR distance to the
            // reference, so the ramp tops out at the largest of those.
            max: Math.max(msg.tolerance, ...Array.from(corners.distances).slice(0, 1_000_000).filter(Number.isFinite)),
          });
        } catch (err) {
          post({ type: "meshDeviationError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshingGenerate") {
        try {
          await this.runMeshingJob(document.uri, msg.requestId, post, async () => {
            const input = await this.resolveMeshInput(document.uri, route, effectiveEdits(), msg.stl, "mm", currentBakedThrough);
            if (!input) throw new Error("No mesh geometry available: missing STL data.");
            const { parts, options } = await this.resolveMeshPartsAndOptions(document.uri, input, msg.options);
            const startedAt = Date.now();
            lastMshText = null;
            const result = await this.docPipeline(document.uri).generateMesh(this.context.extensionPath, input, options, parts);
            this.assertMeshingJobActive();
            lastMshText = result.mshText;
            post({
              type: "meshingResult",
              requestId: msg.requestId,
              positions: encodeBuffer(result.positions),
              indices: encodeBuffer(result.indices),
              edges: encodeBuffer(result.edges),
              elementGroups: result.elementGroups,
              nodeCount: result.nodeCount,
              elementCount: result.elementCount,
              elapsedMs: Date.now() - startedAt,
              quality: result.quality,
              worstElements: result.worstElements && {
                indices: encodeBuffer(result.worstElements.indices),
                threshold: result.worstElements.threshold,
                shownCount: result.worstElements.shownCount,
                belowThresholdCount: result.worstElements.belowThresholdCount,
              },
              boundaryLayers: result.boundaryLayers,
              tetIndices: result.tetIndices ? encodeBuffer(result.tetIndices) : undefined,
              tetQualities: result.tetQualities ? encodeBuffer(result.tetQualities) : undefined,
              octree: result.octree,
              octreeMesh: result.octreeMesh,
              meshcad: result.meshcad,
              meshiopp: result.meshiopp,
              constraintLinks: result.constraintLinks ? encodeBuffer(result.constraintLinks) : undefined,
            });
          });
        } catch (err) {
          post({ type: "meshingError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Extract flow volume (roadmap "Flow volume extraction"): writes the
       * fluid region as a NEW STEP beside the source (save dialog), with a
       * role-set parts sidecar. The source document is never written. B-rep
       * only — the panel hides the row for mesh sources, and this re-checks.
       */
      if (msg.type === "flowVolumeExtract") {
        try {
          if (!route || route.strategy !== "occt") throw new Error("Flow volume extraction needs a B-rep source.");
          const baseName = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
          const saveUri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.joinPath(document.uri, "..", `${baseName}-flow-volume.step`),
            filters: { "STEP files": ["step"] },
          });
          if (!saveUri) return;
          if (saveUri.fsPath === document.uri.fsPath) {
            throw new Error("Choose a different name — the flow volume is written as a new file, never over the source.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          const tailOps = resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops;
          const result = await this.docPipeline(document.uri).extractFlowVolumeModel(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            tailOps,
            { mode: msg.mode, upstream: msg.upstream, downstream: msg.downstream, lateral: msg.lateral }
          );
          await vscode.workspace.fs.writeFile(saveUri, result.bytes);
          await writeParts(saveUri, result.parts);
          for (const w of [...scadWarnings, ...result.warnings]) post({ type: "status", text: w });
          post({
            type: "status",
            text: `Flow volume (${result.facts.mode}) written to ${saveUri.fsPath} — ${result.parts.length} role-set Part(s), volume ${Number(result.facts.volume.toPrecision(4))} mm³.`,
          });
        } catch (err) {
          post({ type: "error", message: `Flow volume extraction failed: ${(err as Error).message}` });
        }
        return;
      }

      /**
       * FE Mesh panel's refinement sweep (roadmap Tier 1 "Parity gaps"): the
       * interactive half of `compare_mesh_refinement`. One input resolution
       * for the whole sweep, then the SAME `runMeshSweep` loop the tool runs,
       * so rows cannot disagree. Runs under the meshing job owner, so the
       * sweep section's own **Cancel** button (which posts `meshingCancel`
       * with this request's id) aborts it; a cancelled sweep is still a
       * RESULT — its completed rows plus `cancelled: true` — not an error, so
       * the table is never thrown away (roadmap "Cancel a mesh refinement
       * sweep mid-run"). The document's options are never written.
       */
      if (msg.type === "meshSweepRequest") {
        try {
          const sizes = validateSweepSizes(msg.sizes);
          let outDir: vscode.Uri | undefined;
          if (msg.writeOutputs) {
            const picked = await vscode.window.showOpenDialog({
              canSelectFolders: true,
              canSelectFiles: false,
              canSelectMany: false,
              defaultUri: vscode.Uri.joinPath(document.uri, ".."),
              openLabel: "Write sweep meshes here",
            });
            if (!picked || picked.length === 0) {
              post({ type: "meshSweepError", requestId: msg.requestId, message: "No output folder chosen — sweep not run." });
              return;
            }
            outDir = picked[0];
          }
          await this.runMeshingJob(document.uri, msg.requestId, post, async () => {
            const input = await this.resolveMeshInput(document.uri, route, effectiveEdits(), msg.stl, "mm", currentBakedThrough);
            if (!input) throw new Error("No mesh geometry available: missing STL data.");
            // Every run overrides sizeMin/sizeMax, so the panel's own sizes are inert here.
            const { parts, options } = await this.resolveMeshPartsAndOptions(document.uri, input, msg.options);
            const warnings: string[] = [];
            const pipeline = this.docPipeline(document.uri);
            const baseName = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
            const runs = await runMeshSweep(
              sizes,
              options,
              (runOptions, lane) => lane.generateMesh(this.context.extensionPath, input, runOptions, parts),
              {
                warnings,
                pipeline,
                lanes: this.kernelLanes(pipeline, { signal: this.meshingJobScope.getStore()?.controller.signal }),
                // The panel's Cancel aborts this job's controller, so the same
                // predicate the MCP layer builds from its request signal. The
                // loop checks it between runs and on a mid-generate
                // interruption (roadmap "Cancel a mesh refinement sweep
                // mid-run").
                isCancelled: () => this.meshingJobScope.getStore()?.controller.signal.aborted === true,
                writeOutputs: outDir
                  ? async (size, _o, result) => {
                      this.assertMeshingJobActive();
                      const target = vscode.Uri.joinPath(outDir!, sweepOutputName(baseName, size, "msh"));
                      await vscode.workspace.fs.writeFile(target, Buffer.from(result.mshText, "utf8"));
                      return [target.fsPath];
                    }
                  : undefined,
                onRunStart: (i, size) => post({ type: "status", text: `Sweep: meshing at size ${size} (${i + 1}/${sizes.length})…` }),
              }
            );
            // A cancelled sweep IS a result (its completed rows, flagged), so
            // the assert that guards an interrupted-but-unflagged tail is
            // skipped for exactly that case — a cancel landing after the LAST
            // run still throws, which is right: it is not visible in `runs`.
            // The panel derives its own "cancelled" line from the flag, so
            // nothing is pushed into `warnings` here; a warning too would
            // render the same sentence twice in the status line.
            if (!runs.cancelled) this.assertMeshingJobActive();
            post({
              type: "meshSweepResult",
              requestId: msg.requestId,
              runs: runs.runs,
              cancelled: runs.cancelled,
              warnings,
              note: SWEEP_NOTE,
              outputDir: outDir ? outDir.fsPath : null,
            });
          });
        } catch (err) {
          post({ type: "meshSweepError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshingCancel") {
        const job = this.cancelMeshingJob(document.uri, msg.requestId);
        if (job) post({ type: "status", text: "Cancelling meshing job…" });
        return;
      }

      if (msg.type === "meshingExport") {
        await this.runMeshExport(document.uri, route, effectiveEdits(), msg.target, msg.options, msg.stl, msg.unit ?? "mm", post, currentBakedThrough, msg.manifest === true, msg.requestId);
        return;
      }

      if (msg.type === "openFile") {
        void this.openFileDialog();
        return;
      }

      // Like `openFile`, this ignores `route` — it creates a document rather
      // than acting on this one.
      if (msg.type === "newBlank") {
        void this.newBlankModelDialog();
        return;
      }

      if (msg.type === "openPath") {
        void this.openPathInEditor(msg.path);
        return;
      }

      if (msg.type === "saveSidecars") {
        void flushSidecars();
        return;
      }

      if (msg.type === "exportRequest") {
        if (route) this.handleExport(document.uri, route, post, pending, effectiveEdits(), currentParts, currentBakedThrough, (f) => performSaveInPlace(f));
        return;
      }

      if (msg.type === "exportFrameBeams") {
        void flushSidecars().then(() => this.handleExportFrameBeams(document.uri, post));
        return;
      }

      if (msg.type === "savePreprocessRequest") {
        void flushSidecars().then(() => this.handleSavePreprocess(document.uri, post));
        return;
      }

      if (msg.type === "loadPreprocessRequest") {
        void this.loadPreprocessDialog();
        return;
      }

      if (msg.type === "exportResult" || msg.type === "exportError") {
        const p = pending.get(msg.requestId);
        if (!p) return;
        pending.delete(msg.requestId);
        if (msg.type === "exportResult") p.resolve(msg);
        else p.reject(new Error(msg.message));
        return;
      }

      if (msg.type === "screenshotButtonClicked") {
        void this.handleScreenshot(document.uri, post, pending);
        return;
      }

      if (msg.type === "recordTurntable") {
        // Presentation captures (roadmap "Presentation captures"): the webview
        // encoded an orbit / explode opening / configuration sweep; the host
        // only picks the path and writes the bytes. Source untouched.
        const kind = msg.kind ?? "turntable";
        const title = kind === "explode" ? "Explode" : kind === "configuration-sweep" ? "Configuration sweep" : "Turntable";
        const slug = kind === "explode" ? "explode" : kind === "configuration-sweep" ? "config-sweep" : "turntable";
        void (async () => {
          try {
            const baseName = document.uri.path.slice(document.uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
            const ext = msg.mime.includes("mp4") ? "mp4" : "webm";
            const saveUri = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.joinPath(document.uri, "..", `${baseName}-${slug}.${ext}`),
              filters: { Movies: [ext] },
            });
            if (!saveUri) {
              post({ type: "status", text: `${title} recording discarded (no save path chosen).` });
              return;
            }
            if (saveUri.fsPath === document.uri.fsPath) {
              post({ type: "status", text: "Choose a different name — the recording is a new file, never over the source." });
              return;
            }
            await vscode.workspace.fs.writeFile(saveUri, Buffer.from(msg.dataB64, "base64"));
            post({ type: "status", text: `${title} saved to ${saveUri.fsPath}` });
          } catch (err) {
            post({ type: "status", text: `${title} save failed: ${(err as Error).message}` });
          }
        })();
        return;
      }

      if (msg.type === "promoteToBrepButtonClicked") {
        if (route) void this.handlePromoteToBrep(document.uri, route, post, msg.mergeFacets === true);
        return;
      }

      if (msg.type === "surfaceToolRequest") {
        if (route) void this.handleSurfaceTool(document.uri, route, msg, post);
        return;
      }

      if (msg.type === "fitMeshToCadButtonClicked") {
        if (route) void this.handleFitMeshToCad(document.uri, route, post);
        return;
      }

      if (msg.type === "repairMeshButtonClicked") {
        if (route) void this.handleRepairMesh(document.uri, route, post);
        return;
      }

      if (msg.type === "meshDiagnoseRequest") {
        if (route) void this.handleMeshDiagnose(document.uri, route, msg.requestId, post);
        return;
      }

      if (msg.type === "meshRepairRequest") {
        if (route) void this.handleMeshRepair(document.uri, route, msg.requestId, msg.options, post);
        return;
      }

      if (msg.type === "rebuildBrepButtonClicked") {
        if (route) void this.handleRebuildBrep(document.uri, route, post, replayTail(effectiveEdits(), currentBakedThrough));
        return;
      }

      if (msg.type === "screenshotResult" || msg.type === "screenshotError") {
        const p = pending.get(msg.requestId);
        if (!p) return;
        pending.delete(msg.requestId);
        if (msg.type === "screenshotResult") p.resolve({ data: msg.data, binary: true });
        else p.reject(new Error(msg.message));
        return;
      }

      if (msg.type === "massPropertiesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Mass properties are computed for B-rep sources on the host; mesh sources compute this client-side.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const properties = await docPipeline.computeMassProperties(
            this.context.extensionPath,
            bytes,
            format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            msg.entityId
          );
          post({ type: "massPropertiesResult", requestId: msg.requestId, properties });
        } catch (err) {
          post({ type: "massPropertiesError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "variableRangeRequest") {
        try {
          if (!route || route.strategy !== "occt") throw new Error("Finding a variable's range needs a B-rep source.");
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          const vars = effectiveVariables(currentVariables, configState()).variables;
          const current = evaluateVariables(vars).values[msg.variable];
          if (!Number.isFinite(current)) throw new Error(`Unknown variable '${msg.variable}'.`);
          const { lower, upper } = await variableRangeOf(current, currentParts, async (value) => {
            const overridden = vars.map((v) => (v.name === msg.variable ? { ...v, expr: String(value) } : v));
            const resolved = await liveSketches.replayedFor(evaluateVariables(overridden).values);
            const result = await docPipeline.loadBRep(
              this.context.extensionPath,
              src.bytes,
              src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
              resolved.ops
            );
            return probedModel(result, resolved.issues);
          });
          post({ type: "variableRangeResult", requestId: msg.requestId, current, lower, upper });
        } catch (err) {
          post({ type: "variableRangeError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "blendSizeRequest") {
        void answerBlendSize(msg, {
          tailOps: () => replayTail(effectiveEdits(), currentBakedThrough),
          bakedThrough: currentBakedThrough,
          find: async (ops, index) => {
            const src = await this.readOcctSource(document.uri, route!.format, []);
            return docPipeline.findBlendSize(this.context.extensionPath, src.bytes, src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">, ops, index);
          },
          post,
        });
        return;
      }

      if (msg.type === "variableSweepCancel") {
        this.cancelledVariableSweeps.add(msg.requestId);
        return;
      }

      if (msg.type === "variableSweepRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Parametric variable sweeps require a B-rep source.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          const baseVars = effectiveVariables(currentVariables, configState()).variables;
          const rows: Array<{
            index: number;
            overrides: Record<string, number>;
            volume?: number | null;
            mass?: number | null;
            bbox?: { x: number; y: number; z: number } | null;
            error?: string;
          }> = [];
          let cancelled = false;
          for (const pt of msg.points.slice(0, 32)) {
            if (this.cancelledVariableSweeps.has(msg.requestId)) {
              cancelled = true;
              break;
            }
            const row: (typeof rows)[number] = { index: pt.index, overrides: pt.overrides };
            try {
              const overridden = baseVars.map((v) =>
                Object.prototype.hasOwnProperty.call(pt.overrides, v.name)
                  ? { ...v, expr: String(pt.overrides[v.name]) }
                  : v
              );
              const { values } = evaluateVariables(overridden);
              const resolved = (await liveSketches.replayedFor(values)).ops;
              const props = await docPipeline.computeMassProperties(
                this.context.extensionPath,
                src.bytes,
                src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
                resolved,
                null
              );
              row.volume = props.volume ?? null;
              row.bbox = null;
            } catch (err) {
              row.error = (err as Error).message;
            }
            rows.push(row);
          }
          this.cancelledVariableSweeps.delete(msg.requestId);
          post({
            type: "variableSweepResult",
            requestId: msg.requestId,
            axisName: msg.axisName,
            cancelled,
            rows,
          });
        } catch (err) {
          this.cancelledVariableSweeps.delete(msg.requestId);
          post({ type: "variableSweepError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Parts-section "Copy BOM" button (roadmap Tier 1 "BOM Copy button"): one
       * row per Part over a single parse/replay — the same `computeBom` call
       * shape `generateBomTool` uses headless (existing kernel surface, no new
       * geometry work). B-rep sources only: a mesh source has no per-part rows
       * to compute. An empty parts sidecar returns zero rows (not an error —
       * same convention as `generate_bom`); the button stays disabled in that
       * case, so this is a backstop, never the primary UX.
       */
      if (msg.type === "bomRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("BOM rows are computed for B-rep sources on the host; mesh sources have no per-part rows to compute.");
          }
          const parts = await readParts(document.uri);
          if (parts.length === 0) {
            post({ type: "bomResult", requestId: msg.requestId, rows: [], warnings: ["No parts defined on this document."] });
            return;
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.computeBom(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            parts
          );
          const ofModel = await modelOrigins(document.uri.fsPath);
          const rows = result.rows.map((row) => ({ ...row, origins: effectiveOrigins(parts.find((p) => p.name === row.name)?.origins, ofModel) }));
          post({ type: "bomResult", requestId: msg.requestId, rows, warnings: [...scadWarnings, ...result.warnings] });
        } catch (err) {
          post({ type: "bomError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Parts-section "Copy hole table" button (roadmap Tier 1 "Parity
       * gaps"): the interactive half of `generate_hole_table`, over the same
       * `computeHoleTable` pipeline key and the same tail replay. B-rep only.
       */
      if (msg.type === "carryPartsRequest") {
        void runCarryParts({
          modelPath: document.uri.fsPath,
          pick: async () => (await vscode.window.showOpenDialog({
            canSelectMany: false,
            defaultUri: vscode.Uri.joinPath(document.uri, ".."),
            openLabel: vscode.l10n.t("Compare"),
            title: vscode.l10n.t("Choose the previous revision of this file"),
            filters: { [vscode.l10n.t("CAD files")]: REVISION_EXTENSIONS },
          }))?.[0]?.fsPath,
          readSource: (file, format, warnings) => this.readOcctSource(vscode.Uri.file(file), format, warnings),
          currentOps: () => replayTail(effectiveEdits(), currentBakedThrough),
          compare: (before, after, parts) => docPipeline.comparePartsRevision(this.context.extensionPath, before, after, parts),
          post,
        }, msg.requestId);
        return;
      }

      if (msg.type === "holeTableRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Hole tables enumerate analytic B-rep cylinder faces; mesh sources have none.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.computeHoleTable(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough)
          );
          post({ type: "holeTableResult", requestId: msg.requestId, rows: result.rows, warnings: [...scadWarnings, ...result.warnings] });
        } catch (err) {
          post({ type: "holeTableError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Clash panel (roadmap Tier 1 "Clash panel"): Part-vs-Part interference
       * over the existing `checkInterference` kernel function — the same
       * request/response shape as `massPropertiesRequest` above, over existing
       * kernel surface. Part-name resolution lives here (the pipeline function
       * itself stays Part-ignorant — the same split `checkInterferenceTool`
       * in `mcpTools.ts` establishes headless). B-rep sources only: a mesh
       * has no exact B-rep boolean geometry for `BRepAlgoAPI_Common_3`.
       */
      if (msg.type === "clashCheckRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Clash detection needs a B-rep source; mesh sources have no exact boolean geometry to intersect.");
          }
          if (msg.minClearance !== undefined && !(Number.isFinite(msg.minClearance) && msg.minClearance >= 0)) {
            throw new Error("Clearance must be a number >= 0 (mm).");
          }
          // Mirror `checkInterferenceTool`'s `resolveOperand`: volumes only
          // (interference is a solid-only concept); unknown/empty degrades to
          // a warning, never a throw.
          const warnings: string[] = [];
          const resolveOperand = async (label: "A" | "B", partName: string): Promise<string[]> => {
            const parts = await readParts(document.uri);
            const part = parts.find((p) => p.name === partName);
            if (!part) {
              warnings.push(`Part "${partName}" (operand ${label}) not found.`);
              return [];
            }
            if (part.volumes.length === 0) {
              warnings.push(`Part "${partName}" (operand ${label}) has no assigned solids (volumes).`);
            }
            return part.volumes;
          };
          const [idsA, idsB] = await Promise.all([
            resolveOperand("A", msg.partA),
            resolveOperand("B", msg.partB),
          ]);
          if (idsA.length === 0 || idsB.length === 0) {
            for (const w of warnings) post({ type: "status", text: w });
            post({ type: "clashCheckResult", requestId: msg.requestId, result: { hasOverlap: false, overlapVolume: 0, unresolvedA: [], unresolvedB: [] } });
            return;
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const result = await docPipeline.checkInterference(
            this.context.extensionPath,
            bytes,
            format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            idsA,
            idsB,
            ...(msg.minClearance !== undefined ? [msg.minClearance] : [])
          );
          for (const w of warnings) post({ type: "status", text: w });
          if (result.unresolvedA.length > 0) post({ type: "status", text: `Operand A: unresolved id(s) ${result.unresolvedA.join(", ")}.` });
          if (result.unresolvedB.length > 0) post({ type: "status", text: `Operand B: unresolved id(s) ${result.unresolvedB.join(", ")}.` });
          post({ type: "clashCheckResult", requestId: msg.requestId, result });
        } catch (err) {
          post({ type: "clashCheckError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Clash panel, all-pairs variant over `checkInterferenceAll` (one
       * parse/replay total, AABB-pre-filtered — mirror
       * `checkInterferenceAllTool`'s selection: every Part with volumes).
       * The `pairs.length !== C(n,2)` contract guard the tool layer owns
       * headless applies here too — a future pipeline change fails loudly
       * instead of mislabelling rows.
       */
      if (msg.type === "clashCheckAllRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Clash detection needs a B-rep source; mesh sources have no exact boolean geometry to intersect.");
          }
          if (msg.minClearance !== undefined && !(Number.isFinite(msg.minClearance) && msg.minClearance >= 0)) {
            throw new Error("Clearance must be a number >= 0 (mm).");
          }
          const parts = await readParts(document.uri);
          const usable = parts.filter((p) => p.volumes.length > 0);
          if (usable.length < 2) {
            throw new Error(
              usable.length === 0
                ? "No Parts with assigned solids — assign solids to at least two Parts first."
                : "Only one Part has assigned solids — at least two are needed to check for clashes."
            );
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const result = await docPipeline.checkInterferenceAll(
            this.context.extensionPath,
            bytes,
            format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            usable.map((p) => p.volumes),
            msg.maxPairs !== undefined || msg.maxBooleans !== undefined || msg.minClearance !== undefined
              ? { maxPairs: msg.maxPairs, maxBooleans: msg.maxBooleans, ...(msg.minClearance !== undefined ? { minClearance: msg.minClearance } : {}) }
              : undefined
          );
          const expected = (usable.length * (usable.length - 1)) / 2;
          if (result.pairs.length !== expected) {
            throw new Error(`Interference pipeline returned ${result.pairs.length} pair(s) for ${usable.length} part(s) — expected ${expected}.`);
          }
          for (const w of result.warnings) post({ type: "status", text: w });
          // Name pairs in the kernel's `i<j` enumeration order (the same
          // naming loop `checkInterferenceAllTool` owns headless).
          const named: Array<(typeof result.pairs)[number] & { partA: string; partB: string }> = [];
          for (let x = 0, n = 0; x < usable.length; x++) {
            for (let y = x + 1; y < usable.length; y++, n++) {
              named.push({ ...result.pairs[n], partA: usable[x].name, partB: usable[y].name });
            }
          }
          post({
            type: "clashCheckAllResult",
            requestId: msg.requestId,
            pairs: named,
            warnings: result.warnings,
            totalPairs: result.totalPairs,
            checkedPairs: result.checkedPairs,
            screenedPairs: result.screenedPairs,
            partial: result.uncheckedCount > 0,
          });
        } catch (err) {
          post({ type: "clashCheckAllError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "interfacesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Contact/interface detection needs a B-rep source; mesh sources have no exact B-rep face geometry.");
          }
          if (!(Number.isFinite(msg.tolerance) && msg.tolerance >= 0)) {
            throw new Error("Interface tolerance must be a number >= 0 (mm).");
          }
          const parts = await readParts(document.uri);
          const usable = parts.filter((p) => p.volumes.length > 0);
          if (usable.length < 2) {
            throw new Error(
              usable.length === 0
                ? "No Parts with assigned solids — assign solids to at least two Parts first."
                : "Only one Part has assigned solids — at least two are needed to find interfaces."
            );
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const report = await docPipeline.findInterfaces(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            usable.map((p) => p.volumes),
            msg.maxFacePairs !== undefined
              ? { tolerance: msg.tolerance, maxFacePairs: msg.maxFacePairs }
              : { tolerance: msg.tolerance }
          );
          for (const w of report.warnings) post({ type: "status", text: w });
          post({
            type: "interfacesResult",
            requestId: msg.requestId,
            report,
            parts: usable.map((p) => p.name),
          });
        } catch (err) {
          post({ type: "interfacesError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "macroRun") {
        try {
          const libraryPath = macroLibraryPath(document.uri);
          const library = parseScriptLibraryJson(await readTextFile(libraryPath));
          const bundled = parseScriptLibraryJson(await readTextFile(bundledMacrosPath(this.context.extensionPath)));
          // Caller-owned entries shadow bundled starters of the same name —
          // the same merge (and precedence) `sendMacros` displays, so Run and
          // the panel list can never disagree about which script a name means.
          const { merged } = mergeScriptLibraries(bundled, library);
          const entry = merged[msg.name];
          if (!entry) throw new Error(`No saved macro named "${msg.name}".`);

          const { script, unknownNames } = mergeScriptOverrides(entry.script, msg.parameters);
          const { values } = evaluateVariables(effectiveVariables(currentVariables, configState()).variables);
          const compiled = compileParametricScript(script, values);
          if (compiled.ops.length === 0) {
            throw new Error(compiled.issues[0] ?? `"${msg.name}" compiled to no ops.`);
          }
          // Straight onto the webview's own op stack, so a macro is undoable,
          // inspectable in the history and removable op-by-op exactly like a
          // hand-applied edit — no special "macro" state for undo to reason about.
          post({ type: "macroApplyOps", ops: compiled.ops });
          const skipped = unknownNames.length > 0 ? ` (ignored unknown parameter(s): ${unknownNames.join(", ")})` : "";
          post({ type: "status", text: `Ran "${msg.name}" — ${compiled.ops.length} op(s)${skipped}.` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "macroSaveCurrent") {
        try {
          if (currentEdits.length === 0) {
            throw new Error("Nothing to save — apply some edits first.");
          }
          const name = await vscode.window.showInputBox({
            title: vscode.l10n.t("Save macro"),
            prompt: vscode.l10n.t(
              "Name for this macro ({0})",
              selectPlural(currentEdits.length, { one: vscode.l10n.t("1 op"), other: vscode.l10n.t("{0} ops", currentEdits.length) }, vscode.env.language)
            ),
            placeHolder: "bolt-circle",
            validateInput: (v) => (v.trim() === "" ? vscode.l10n.t("A name is required") : null),
          });
          if (name === undefined) return; // dismissed — a quiet no-op

          const libraryPath = macroLibraryPath(document.uri);
          const library = parseScriptLibraryJson(await readTextFile(libraryPath));
          // The op list IS the recording: "record" is a selection over edits
          // already applied, not a live capture session. The document's own
          // variables come along as the macro's parameters.
          library[name.trim()] = {
            name: name.trim(),
            description: `Recorded from ${currentEdits.length} op(s)`,
            script: {
              variables: currentVariables.map((v) => ({ name: v.name, expr: v.expr })),
              steps: currentEdits.map((op) => ({ op })),
            },
          };
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(libraryPath),
            Buffer.from(serializeScriptLibraryJson(library), "utf8")
          );
          await this.sendMacros(document.uri, post);
          post({ type: "status", text: `Saved macro "${name.trim()}".` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "macroDelete") {
        try {
          const libraryPath = macroLibraryPath(document.uri);
          const library = parseScriptLibraryJson(await readTextFile(libraryPath));
          if (!Object.prototype.hasOwnProperty.call(library, msg.name)) {
            // Either a bundled starter (read-only — the panel hides its
            // Delete button, so this is a backstop, not a normal path) or a
            // name that was never saved here at all.
            const bundled = parseScriptLibraryJson(await readTextFile(bundledMacrosPath(this.context.extensionPath)));
            if (Object.prototype.hasOwnProperty.call(bundled, msg.name)) {
              throw new Error(`"${msg.name}" is a bundled starter macro and cannot be deleted — save your own macro under a different name to override it.`);
            }
            throw new Error(`No saved macro named "${msg.name}".`);
          }
          delete library[msg.name];
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(libraryPath),
            Buffer.from(serializeScriptLibraryJson(library), "utf8")
          );
          await this.sendMacros(document.uri, post);
          post({ type: "status", text: `Deleted macro "${msg.name}".` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshPresetApply") {
        try {
          const library = parseMeshPresetsJson(await readTextFile(meshPresetLibraryPath(document.uri)));
          const bundled = parseMeshPresetsJson(
            await readTextFile(bundledMeshPresetsPath(this.context.extensionPath))
          );
          // Same merge (and precedence) `sendMeshPresets` displays, so Apply
          // and the panel list can never disagree about what a name means.
          const { merged } = mergePresetLibraries(bundled, library);
          const entry = merged[msg.name];
          if (!entry) throw new Error(`No saved mesh preset named "${msg.name}".`);
          const { options, warnings } = effectivePresetOptions(entry);
          // The `set_mesh_options` write exactly: `.mesh.json` + regenerated
          // `.geo`, kept in the session closure so a later Save flushes the
          // applied values rather than stale ones.
          currentMeshOptions = options;
          await Promise.all([writeMeshOptions(document.uri, options), writeGeoScript(document.uri, options)]);
          post({ type: "meshingOptions", options });
          const suffix = warnings.length > 0 ? ` (${warnings.join(" ")})` : "";
          post({ type: "status", text: `Applied mesh preset "${msg.name}".${suffix}` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshPresetSaveCurrent") {
        try {
          const name = await vscode.window.showInputBox({
            title: vscode.l10n.t("Save meshing preset"),
            prompt: vscode.l10n.t("Name for this preset (current FE Mesh options, stored in mm)"),
            placeHolder: "my-coarse",
            validateInput: (v) => (v.trim() === "" ? vscode.l10n.t("A name is required") : null),
          });
          if (name === undefined) return; // dismissed — a quiet no-op
          const trimmed = name.trim();
          // Current options are mm-native, so the preset is stored at
          // `unit: "mm"` — conversion on a later apply is then a no-op, and
          // the stored numbers always match what the panel showed.
          const options = currentMeshOptions ?? (await readMeshOptions(document.uri));
          const libraryPath = meshPresetLibraryPath(document.uri);
          const library = parseMeshPresetsJson(await readTextFile(libraryPath));
          const existed = Object.prototype.hasOwnProperty.call(library, trimmed);
          library[trimmed] = {
            name: trimmed,
            description: `Saved from current options`,
            unit: "mm",
            engine: options.engine,
            options,
          };
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(libraryPath),
            Buffer.from(serializeMeshPresetsJson(library), "utf8")
          );
          await this.sendMeshPresets(document.uri, post);
          post({ type: "status", text: `Saved mesh preset "${trimmed}"${existed ? " (replaced existing)." : "."}` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshPresetDelete") {
        try {
          const libraryPath = meshPresetLibraryPath(document.uri);
          const library = parseMeshPresetsJson(await readTextFile(libraryPath));
          if (!Object.prototype.hasOwnProperty.call(library, msg.name)) {
            // Either a bundled starter (read-only — the panel hides its
            // Delete button, so this is a backstop, not a normal path) or a
            // name that was never saved here at all.
            const bundled = parseMeshPresetsJson(
              await readTextFile(bundledMeshPresetsPath(this.context.extensionPath))
            );
            if (Object.prototype.hasOwnProperty.call(bundled, msg.name)) {
              throw new Error(`"${msg.name}" is a bundled starter preset and cannot be deleted — save your own preset under a different name to override it.`);
            }
            throw new Error(`No saved mesh preset named "${msg.name}".`);
          }
          delete library[msg.name];
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(libraryPath),
            Buffer.from(serializeMeshPresetsJson(library), "utf8")
          );
          await this.sendMeshPresets(document.uri, post);
          post({ type: "status", text: `Deleted mesh preset "${msg.name}".` });
        } catch (err) {
          post({ type: "error", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "entityFactsRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Geometry classification requires a B-rep source; a mesh has no analytic surface type.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const facts = await docPipeline.getEntityFacts(
            this.context.extensionPath,
            bytes,
            format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            msg.entityId
          );
          post({ type: "entityFactsResult", requestId: msg.requestId, facts });
        } catch (err) {
          post({ type: "entityFactsError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "resolveSelectorRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Selector re-resolution requires a B-rep source.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const tailEdits = replayTail(effectiveEdits(), currentBakedThrough);
          let query = msg.query;
          if (query.source.kind === "bucket") {
            const replayOp = query.source.op - currentBakedThrough;
            if (!Number.isInteger(replayOp) || replayOp < 0 || replayOp >= tailEdits.length) {
              throw new Error(`Selector op ${query.source.op} is outside the replayable edit tail.`);
            }
            query = { ...query, source: { ...query.source, op: replayOp } };
          }
          const resolved = await docPipeline.resolveBucketSelector(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            tailEdits,
            query
          );
          post({ type: "resolveSelectorResult", requestId: msg.requestId, entityIds: resolved.ids });
        } catch (err) {
          post({ type: "resolveSelectorError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "selectEntitiesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Face grow / similarity selection requires a B-rep source.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const tailEdits = replayTail(effectiveEdits(), currentBakedThrough);
          const result = await docPipeline.selectEntitiesBRep(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            tailEdits,
            msg.mode === "grow"
              ? { growFrom: msg.entityId, maxAngleDeg: msg.maxAngleDeg }
              : { similarTo: msg.entityId }
          );
          post({
            type: "selectEntitiesReply",
            requestId: msg.requestId,
            entityIds: result.entityIds,
            ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
          });
        } catch (err) {
          post({
            type: "selectEntitiesReply",
            requestId: msg.requestId,
            entityIds: [],
            error: (err as Error).message,
          });
        }
        return;
      }

      if (msg.type === "selectorSynthesizeRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Pinning an operand as a query requires a B-rep source; mesh sources have no produced-face classification to induce from.");
          }
          if (msg.entityIds.length === 0 || msg.entityIds.length > 25) {
            throw new Error(`Cannot synthesize queries for ${msg.entityIds.length} entities — pick between 1 and 25.`);
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const results: SelectorSynthesizeResultEntry[] = [];
          // Tier 0: the webview addresses buckets by FULL-history row (the
          // geometry post rebases kernel indices for display); the kernel
          // replays the tail, so translate back to replay-list-relative here.
          const tailEdits = replayTail(effectiveEdits(), currentBakedThrough);
          const replayOp = msg.op - currentBakedThrough;
          for (const entityId of msg.entityIds) {
            try {
              if (!Number.isInteger(replayOp) || replayOp < 0 || replayOp >= tailEdits.length) {
                throw new Error(`Bucket op ${msg.op} is inside the baked prefix — it cannot be re-synthesized without rewriting the source file.`);
              }
              const r = await docPipeline.synthesizeSelector(
                this.context.extensionPath,
                bytes,
                format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
                tailEdits,
                replayOp,
                msg.role,
                entityId
              );
              // The kind tag is stamped here from the producing op itself —
              // server-derived (the `set_part` precedent), never caller-supplied.
              results.push({ entityId, query: r.query, kind: r.query ? tailEdits[replayOp]?.op ?? null : null, reason: r.reason });
            } catch (err) {
              results.push({ entityId, query: null, kind: null, reason: (err as Error).message });
            }
          }
          post({ type: "selectorSynthesizeResult", requestId: msg.requestId, results });
        } catch (err) {
          post({ type: "selectorSynthesizeError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "standardPartsSearchRequest") {
        try {
          const result = await docPipeline.searchStandardParts({ q: msg.q, page: msg.page, pageSize: 20 });
          if (!result.available) throw new Error(result.reason);
          lastPartsSearch = {
            requestId: msg.requestId,
            pngById: new Map(result.value.items.map((i) => [i.id, i.pngUrl ?? ""])),
          };
          post({
            type: "standardPartsSearchResult",
            requestId: msg.requestId,
            items: result.value.items,
            page: result.value.page,
            totalPages: result.value.totalPages,
            total: result.value.total,
          });
        } catch (err) {
          post({ type: "standardPartsSearchError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "standardPartsThumbsRequest") {
        // Fire-and-forget (roadmap Tier 1 "Standard-parts thumbnails"): fetch
        // this rendered page's thumbnails with bounded concurrency and post
        // back only the successes — failures stay absent (text fallback),
        // never an error. Must not hold the message loop: search/insert
        // round trips behind a slow image fetch would read as a hung panel.
        void (async () => {
          const seen = lastPartsSearch;
          if (!seen || seen.requestId !== msg.searchId) return; // stale page
          const ids = msg.ids.filter((id) => seen.pngById.has(id)).slice(0, 25);
          const thumbs: Array<{ id: string; dataUrl: string }> = [];
          for (let i = 0; i < ids.length; i += THUMB_FETCH_CONCURRENCY) {
            const batch = ids.slice(i, i + THUMB_FETCH_CONCURRENCY);
            const results = await Promise.all(
              batch.map(async (id) => {
                const url = seen.pngById.get(id) ?? "";
                if (!url) return null;
                const hit = this.thumbsCache.get(url);
                if (hit) return { id, dataUrl: hit };
                const dataUrl = await fetchThumbnail(url);
                if (!dataUrl) return null; // never cached, never posted
                this.thumbsCache.set(url, dataUrl);
                return { id, dataUrl };
              })
            );
            for (const r of results) if (r) thumbs.push(r);
          }
          if (thumbs.length === 0) return;
          post({ type: "standardPartsThumbsResult", searchId: msg.searchId, thumbs });
        })().catch(() => {
          // Belt-and-suspenders: `fetchThumbnail` never throws and the cache
          // never throws, but a floating promise must never take down the
          // handler. Silence is correct here — text fallback already covers it.
        });
        return;
      }

      if (msg.type === "standardPartsInsertRequest") {
        try {
          const downloaded = await docPipeline.downloadStandardPart(msg.id);
          if (!downloaded.available) throw new Error(downloaded.reason);
          const defaultUri = vscode.Uri.joinPath(document.uri, "..", msg.suggestedName);
          const saveUri = await vscode.window.showSaveDialog({ defaultUri, filters: { "STEP files": ["step", "stp"] } });
          if (!saveUri) {
            post({ type: "standardPartsInsertResult", requestId: msg.requestId, path: null });
            return;
          }
          await vscode.workspace.fs.writeFile(saveUri, downloaded.value.bytes);
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(originRecordPath(saveUri.fsPath)),
            Buffer.from(serializeOriginRecord([{ source: downloaded.value.pageUrl }]))
          );
          post({ type: "standardPartsInsertResult", requestId: msg.requestId, path: saveUri.fsPath });
          await this.openPathInEditor(saveUri.fsPath);
        } catch (err) {
          post({ type: "standardPartsInsertError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "importSvgRequest") {
        try {
          const svgUris = await vscode.window.showOpenDialog({
            canSelectMany: false,
            openLabel: "Import SVG",
            filters: { "SVG files": ["svg"] },
          });
          const svgUri = svgUris?.[0];
          if (!svgUri) return; // dialog dismissed — a quiet no-op, not an error
          const bytes = await vscode.workspace.fs.readFile(svgUri);
          post({ type: "importSvgResult", text: Buffer.from(bytes).toString("utf8") });
        } catch (err) {
          post({ type: "importSvgError", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "reportIssueRequest") {
        void this.reportIssue(document.uri.fsPath, currentEdits, this.lastOpOutcomes.get(document.uri.toString()) ?? [], msg.error, msg.opIndex);
        return;
      }

      if (msg.type === "exportSvgRequest") {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "svg", currentAnnotations, currentLayers, false, currentBakedThrough);
        return;
      }

      if (msg.type === "importDxfRequest") {
        try {
          const dxfUris = await vscode.window.showOpenDialog({
            canSelectMany: false,
            openLabel: "Import DXF",
            filters: { "DXF files": ["dxf"] },
          });
          const dxfUri = dxfUris?.[0];
          if (!dxfUri) return;
          const bytes = await vscode.workspace.fs.readFile(dxfUri);
          post({ type: "importDxfResult", text: Buffer.from(bytes).toString("utf8") });
        } catch (err) {
          post({ type: "importDxfError", message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "exportDxfRequest") {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "dxf", currentAnnotations, currentLayers, false, currentBakedThrough);
        return;
      }

      if (msg.type === "exportDrawingRequest") {
        if (route) void this.handleExportSvg(document.uri, route, post, effectiveEdits(), currentViewState, "svg", currentAnnotations, currentLayers, true, currentBakedThrough);
        return;
      }

      if (msg.type === "selectionChanged") {
        const faces = msg.sample.filter((s) => s.entityType === "surface").map((s) => s.entityId);
        selectedFaces = faces.length === msg.counts.surface ? faces : [];
        return;
      }

      if (msg.type === "exportSheetRequest") {
        if (route) void this.handleExportSheet(document.uri, route, post, effectiveEdits(), currentAnnotations, currentLayers, currentBakedThrough, selectedFaces);
        return;
      }

      if (msg.type === "measureExactRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Exact measurement requires a B-rep source; mesh sources have no host-side geometry to re-derive it from.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const bytes = src.bytes;
          const format = src.format;
          const result = await docPipeline.measureExact(
            this.context.extensionPath,
            bytes,
            format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            msg.kind,
            msg.entityIdA,
            msg.entityIdB
          );
          post({ type: "measureExactResult", requestId: msg.requestId, result });
        } catch (err) {
          post({ type: "measureExactError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "opPreviewRequest") {
        void this.handleOpPreview(document.uri, route, post, replayTail(effectiveEdits(), currentBakedThrough), documentKey, msg.requestId, msg.op);
        return;
      }

      if (msg.type === "colorFieldRequest") {
        try {
          if (!route || route.strategy !== "meshio") {
            throw new Error("Colour-by-field is only available for meshio++-imported sources (VTK/MED/CGNS/Exodus/XDMF/MDPA).");
          }
          const bytes = await vscode.workspace.fs.readFile(document.uri);
          const result = await docPipeline.readMeshioFieldValues(bytes, route.format, msg.field, msg.kind);
          // The failure now carries WHY, so the user gets the one real cause
          // instead of the three-way disjunction this used to guess at.
          if (isMeshioFieldFailure(result)) throw new Error(describeMeshioFieldFailure(result.reason, msg.field));
          post({ type: "colorFieldResult", requestId: msg.requestId, values: encodeBuffer(result.values), min: result.min, max: result.max });
        } catch (err) {
          post({ type: "colorFieldError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshHealRequest") {
        try {
          if (!route || !hasPanelTriangles(route.format)) {
            throw new Error(
              route && route.strategy === "three"
                ? displayOnlyMeshMessage(route.format, "a mesh healability check")
                : "Mesh healability check requires a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX)."
            );
          }
          const { bytes, format: sourceFormat, external } = await this.readHostMesh(document.uri, route.format);
          try {
            const report = await docPipeline.checkMeshHealth(
              this.context.extensionPath,
              bytes,
              sourceFormat,
              external
            );
            post({ type: "meshHealResult", requestId: msg.requestId, report });
          } catch (err) {
            // Same `autoDecimate` opt-in as check_mesh_health's MCP tool:
            // only a size refusal is decimation-shaped; anything else
            // (corrupt file, unparseable content) rethrows untouched. The
            // funnel + predicate live in `meshioService.ts` (pure, no OCCT)
            // rather than `meshHeal.ts` — see `AUTO_DECIMATE_TARGET_TRIANGLES`.
            if (!msg.autoDecimate || !isHealableSizeError(err)) throw err;
            const forHeal = stlBytesForHeal(bytes, sourceFormat, external);
            const decimated = await docPipeline.coarsenStlBoundary(this.context.extensionPath, forHeal.stlBytes, AUTO_DECIMATE_TARGET_TRIANGLES);
            const report = await docPipeline.checkMeshHealth(this.context.extensionPath, decimated.bytes, "stl");
            post({
              type: "meshHealResult",
              requestId: msg.requestId,
              report: {
                ...report,
                decimated: decimatedInfo(decimated, forHeal.fromTriangles),
              },
            });
          }
        } catch (err) {
          post({ type: "meshHealError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "meshioOpsRequest") {
        try {
          if (!route || route.strategy !== "meshio") {
            throw new Error("Mesh operations require a meshio++-imported source (VTK/MED/CGNS/Exodus/XDMF/MDPA/Gmsh/Abaqus/UNV/SU2/Medit/GiD).");
          }
          if (route.format === "openfoam") {
            throw new Error("Mesh operations are not available for OpenFOAM case markers — open the converted mesh instead.");
          }
          const specs = (msg.ops ?? []).map((o) => validateMeshioOpSpec(o));
          if (specs.length === 0 || specs.some((s) => s === null)) {
            throw new Error("Unknown mesh operation — pick one of clean/decimate/smooth/subdivide/refine/agglomerate/convertCells.");
          }
          const report = await this.handleMeshioOps(document.uri, route, specs.map((s) => s!), post);
          if (report) post({ type: "meshioOpsResult", requestId: msg.requestId, steps: report.steps, warnings: report.warnings });
          // A dismissed save dialog is a quiet no-op (no result post), mirroring every other save flow here.
        } catch (err) {
          post({ type: "meshioOpsError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "remeshRequest") {
        try {
          await this.runMeshingJob(document.uri, msg.requestId, post, async () => {
            if (!route) throw new Error("Unsupported source format");
            const options = validateMmgOptions(msg.options);
            if (msg.source !== "file" && msg.source !== "generated") throw new Error("MMG input must be file or generated");
            const saveUri = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.file(document.uri.fsPath.replace(/\.[^.]+$/, "") + "-remeshed.med"),
              filters: { "MED mesh (named regions)": ["med"] },
            });
            if (!saveUri) { post({ type: "remeshResult", requestId: msg.requestId, cancelled: true, warnings: [] }); return; }
            if (saveUri.toString() === document.uri.toString() || saveUri.fsPath === document.uri.fsPath) throw new Error("MMG always writes a new file; choose a path different from the source");
            if (!saveUri.path.toLowerCase().endsWith(".med")) throw new Error("MMG output must be .med to preserve named regions");
            for (const target of [saveUri, saveUri.with({ path: `${saveUri.path}.parts.json` })]) {
              try { await vscode.workspace.fs.stat(target); }
              catch (error) { if ((error as vscode.FileSystemError).code === "FileNotFound") continue; throw error; }
              throw new Error(`MMG always writes new files; choose an unused output path. Already exists: ${target.fsPath}`);
            }
            this.assertMeshingJobActive();
            let bytes: Uint8Array, format: string, name: string | undefined;
            let companions: Awaited<ReturnType<typeof resolveMeshioCompanionsFor>> | undefined;
            const warnings: string[] = [];
            const pipeline = this.docPipeline(document.uri);
            if (options.adaptField && msg.source === "generated") throw new Error("Adapting to a field needs the original FE mesh file — a freshly generated mesh carries no result fields");
            if (msg.source === "generated") {
              const input = await this.resolveMeshInput(document.uri, route, effectiveEdits(), msg.stl, "mm", currentBakedThrough);
              if (!input) throw new Error("No geometry to generate a mesh from");
              const resolved = await this.resolveMeshPartsAndOptions(document.uri, input, msg.meshOptions);
              const generated = await pipeline.generateMesh(this.context.extensionPath, input, resolved.options, resolved.parts);
              bytes = Buffer.from(generated.mshText, "utf8");
              format = "gmsh";
              warnings.push(...(generated.warnings ?? []));
            } else {
              if (route.strategy !== "meshio" || route.format === "openfoam") throw new Error("File mode requires a meshio-readable triangle/tetra FE mesh");
              bytes = await vscode.workspace.fs.readFile(document.uri);
              name = path.basename(document.uri.fsPath);
              format = route.format;
              companions = await resolveMeshioCompanionsFor(document.uri, name, format, bytes);
              if (replayTail(effectiveEdits(), currentBakedThrough).length) warnings.push("File mode remeshes the original FE mesh; display edits are not baked in. Use generated mode for edited geometry.");
            }
            const result = await pipeline.remeshMesh(this.context.extensionPath, bytes, format, options, name, companions);
            const boundary = await pipeline.convertToStlBoundaryWithRegions(result.bytes, "med");
            const built = boundary.regions ? buildPartsFromMeshioRegions(boundary.stlBytes, boundary.regions) : [];
            const rebound = remeshedParts(built, currentParts, result.regionNames);
            this.assertMeshingJobActive();
            // Remeshing can take minutes. Recheck after it, so a file created
            // while the worker ran is not mistaken for our unused save path.
            for (const target of [saveUri, sidecarUri(saveUri)]) {
              assertNotDirty(target);
              try { await vscode.workspace.fs.stat(target); }
              catch (error) { if ((error as vscode.FileSystemError).code === "FileNotFound") continue; throw error; }
              throw new Error(`MMG output appeared while remeshing; choose an unused path. Already exists: ${target.fsPath}`);
            }
            await vscode.workspace.fs.writeFile(saveUri, result.bytes);
            await writeParts(saveUri, rebound.parts);
            post({ type: "remeshResult", requestId: msg.requestId, report: result.report, adapt: "adapt" in result ? result.adapt : undefined, written: saveUri.fsPath,
              warnings: [...warnings, ...result.warnings, ...rebound.warnings] });
          });
        } catch (error) {
          post({ type: "remeshError", requestId: msg.requestId, message: (error as Error).message });
        }
        return;
      }

      if (msg.type === "fitRegionRequest") {
        try {
          if (!route || !hasPanelTriangles(route.format)) {
            throw new Error(
              route && route.strategy === "three"
                ? displayOnlyMeshMessage(route.format, "region fitting")
                : "Region fitting requires a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX)."
            );
          }
          const mesh = await this.readHostMesh(document.uri, route.format);
          const fit = await docPipeline.fitMeshRegion(mesh.bytes, mesh.format, msg.point, {}, mesh.external);
          post({ type: "fitRegionResult", requestId: msg.requestId, fit });
        } catch (err) {
          post({ type: "fitRegionError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      /**
       * Primitives panel (Tier 1 "Primitive-recognition panel"): read-only
       * per-solid report over the existing `recognizePrimitives` kernel
       * function — the same request/response shape as `massPropertiesRequest`
       * above, over existing kernel surface. B-rep sources only: a mesh has
       * no analytic surface type, so this answers with
       * `primitiveRecognizeError` otherwise.
       */
      if (msg.type === "primitiveRecognizeRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Primitive recognition needs a B-rep source; mesh sources have no analytic surfaces to classify.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const report = await docPipeline.recognizePrimitives(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough)
          );
          post({ type: "primitiveRecognizeResult", requestId: msg.requestId, report });
        } catch (err) {
          post({ type: "primitiveRecognizeError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "brepHealthRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("B-rep Health needs a B-rep source; use Mesh Health for a mesh.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const report = await docPipeline.checkBrepHealth(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            { selfIntersection: msg.selfIntersection === true }
          );
          post({ type: "brepHealthResult", requestId: msg.requestId, report });
        } catch (err) {
          post({ type: "brepHealthError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "qualityGateRequest") {
        try {
          if (lastMshText === null) throw new Error("Generate a mesh first — the quality gate runs over the last generated mesh.");
          const result = await docPipeline.checkMeshQuality(lastMshText, msg.require.trim());
          post({ type: "qualityGateResult", requestId: msg.requestId, result });
        } catch (err) {
          post({ type: "qualityGateError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "passagesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Passage analysis needs a B-rep source; a mesh has no analytic cylinders or planes to measure.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const options = currentMeshOptions ?? (await readMeshOptions(document.uri));
          const sizeMax = options.sizeMax >= SIZE_MAX_SENTINEL ? null : options.sizeMax;
          const report = await docPipeline.analyzePassages(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            { targetCells: msg.targetCells, sizeMax, parts: currentParts }
          );
          post({ type: "passagesResult", requestId: msg.requestId, report, sizeMax });
        } catch (err) {
          post({ type: "passagesError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "smallFeaturesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Small-feature detection needs a B-rep source; a mesh has no analytic B-rep faces to rank.");
          }
          if (msg.sizeMax !== undefined && !(Number.isFinite(msg.sizeMax) && msg.sizeMax > 0)) {
            throw new Error("Requested size must be a positive number (model units).");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.findSmallFeatures(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            msg.sizeMax !== undefined ? { sizeMax: msg.sizeMax } : undefined
          );
          post({ type: "smallFeaturesResult", requestId: msg.requestId, report: result.report });
        } catch (err) {
          post({ type: "smallFeaturesError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "featureSizesRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("Feature sizes need a B-rep source; a mesh has no analytic edges, faces or solids to measure.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const facts = await docPipeline.measureEntitySizes(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough),
            msg.entity
          );
          post({ type: "featureSizesResult", requestId: msg.requestId, entity: msg.entity, histogram: sizeHistogram(facts) });
        } catch (err) {
          post({ type: "featureSizesError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "hexReadinessRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            throw new Error("The hexahedra check needs a B-rep source; a mesh has no faces or edges to count.");
          }
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const report = await docPipeline.checkHexReadiness(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            replayTail(effectiveEdits(), currentBakedThrough)
          );
          post({ type: "hexReadinessResult", requestId: msg.requestId, report });
        } catch (err) {
          post({ type: "hexReadinessError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "draftRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          let source: Parameters<KernelClient["checkDraft"]>[1];
          if (route.strategy === "occt") {
            const scadWarnings: string[] = [];
            const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
            for (const w of scadWarnings) post({ type: "status", text: w });
            source = {
              kind: "brep",
              bytes: src.bytes,
              format: src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
              ops: replayTail(effectiveEdits(), currentBakedThrough),
            };
          } else {
            if (DISPLAY_ONLY_MESH_FORMATS.has(route.format) && !hasPanelTriangles(route.format)) throw new Error(displayOnlyMeshMessage(route.format, "a draft check"));
            if (!msg.stl) throw new Error("No mesh geometry available: missing STL data.");
            source = { kind: "stl", bytes: Buffer.from(msg.stl, "base64") };
          }
          const result = await docPipeline.checkDraft(this.context.extensionPath, source, {
            pull: msg.pull as Axis,
            minDraftDeg: msg.minDraftDeg,
            twoSided: msg.twoSided,
            overlay: true,
          });
          post({
            type: "draftResult",
            requestId: msg.requestId,
            report: result.report,
            positions: encodeBuffer(result.overlay!.positions),
            values: encodeBuffer(result.overlay!.values),
          });
        } catch (err) {
          post({ type: "draftError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "sketchSolveRequest") {
        try {
          const constraints = liveSketchConstraints();
          const { values: sketchValues } = evaluateVariables(effectiveVariables(currentVariables, configState()).variables);
          const result = await docPipeline.solveSketch({
            ops: currentEdits,
            constraints,
            values: sketchValues,
            ...(msg.drag ? { drag: msg.drag } : {}),
          });
          lastSketchReport = result.report;
          lastSketchSkipped = result.skipped;
          const clean = result.supported && (result.report.status === 0 || result.report.status === 1) && result.report.conflicts.length === 0;
          if (clean) {
            const previousOps = currentEdits;
            currentEdits = result.ops;
            currentSketchConstraints = withValues(constraints, sketchValues);
            await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), currentSketchConstraints);
            postEdits();
            if (route?.strategy === "occt") void loadModel(false, previousOps);
            post({ type: "status", text: result.report.fullyConstrained ? "Sketch solved — fully constrained; numbers written back." : "Sketch solved — numbers written back (under-constrained)." });
          } else {
            postSketchState(result.supported ? undefined : result.reason);
            if (result.report.conflicts.length > 0) {
              post({ type: "status", text: `Sketch NOT solved — conflicting constraint(s): ${result.report.conflicts.map((i) => `${i} (${describeSketchConstraint(constraints[i])})`).join(", ")}. Numbers unchanged.` });
            }
          }
        } catch (err) {
          postSketchState(`Solve failed: ${(err as Error).message}`);
        }
        return;
      }

      if (msg.type === "sketchCreateRequest") {
        try {
          if (!route || route.strategy !== "occt") {
            postSketchState("Click-to-place sketch creation is B-rep only.");
            return;
          }
          const request = validateSketchCreateRequest(msg.request);
          if (!request) {
            postSketchState("Sketch creation request was malformed.");
            return;
          }
          const created = createSketchEntities(currentEdits, liveSketchConstraints(), request);
          if (!created.ok) {
            postSketchState(`Sketch creation refused — ${created.reason}`);
            post({ type: "status", text: `Sketch creation refused — ${created.reason}` });
            return;
          }
          const { values: sketchValues } = evaluateVariables(effectiveVariables(currentVariables, configState()).variables);
          let nextOps = created.ops;
          let solvedClean = false;
          let solveReason = "";
          try {
            const solved = await docPipeline.solveSketch({ ops: created.ops, constraints: created.constraints, values: sketchValues });
            lastSketchReport = solved.report;
            lastSketchSkipped = solved.skipped;
            solvedClean = solved.supported && (solved.report.status === 0 || solved.report.status === 1) && solved.report.conflicts.length === 0;
            if (solvedClean) nextOps = solved.ops;
            else solveReason = solved.reason ?? (solved.report.conflicts.length > 0 ? "conflicting constraint(s)" : "solver did not converge");
          } catch (err) {
            solveReason = (err as Error).message;
          }
          currentEdits = nextOps;
          currentSketchConstraints = created.constraints;
          await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), currentSketchConstraints);
          postEdits();
          if (route.strategy === "occt") void loadModel();
          const inferredText = created.inferred.length > 0 ? `; inferred ${created.inferred.join(", ")}` : "";
          post({
            type: "status",
            text: `Added ${created.addedOps} sketch op(s)${inferredText}${solvedClean ? " — solved" : ` — constraints saved (${solveReason || "not solved"})`}.`,
          });
        } catch (err) {
          postSketchState(`Sketch creation failed: ${(err as Error).message}`);
          post({ type: "status", text: `Sketch creation failed: ${(err as Error).message}` });
        }
        return;
      }

      if (msg.type === "sketchUseEdgeRequest") {
        try {
          const before = currentEdits, [root, bytes, format, ops] = await solidSource();
          const picked = currentPlanes.find((p) => p.id === msg.planeId), plane = picked ? { origin: picked.point as Vec3, normal: picked.normal as Vec3 } : planeOfSketch(ops) ?? { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 };
          const found = await docPipeline.edgesForReference(root, bytes, format, ops, msg.edges.slice(0, 200).map(String)), plan = addReferences(before, found.curves, plane, found.of);
          if (currentEdits !== before) throw new Error("The model changed meanwhile. Press Use edge again.");
          if (plan.added > 0) {
            currentEdits = plan.ops;
            await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), liveSketchConstraints());
            post({ type: "sketchFromFaceResult", ops: plan.references.map((r) => r.op) });
            postEdits();
            void loadModel();
          } else postSketchState(plan.refused.join(". ") || undefined);
          const used = plan.references.map((r) => r.edge).join(", ");
          post({ type: "status", text: [...(used ? [plan.added > 0 ? `The sketch follows ${used}.` : `The sketch has ${used} already.`] : []), ...plan.refused.map((r) => `${r}.`)].join(" ") });
        } catch (err) {
          postSketchState((err as Error).message);
          post({ type: "status", text: (err as Error).message });
        }
        return;
      }

      if (msg.type === "sketchFromFaceRequest") {
        try {
          const before = currentEdits, constraints = liveSketchConstraints();
          const outline = await docPipeline.faceOutline(...(await solidSource()), String(msg.face));
          const plan = await planFaceSketch({ ops: before, constraints, variables: currentVariables }, outline, { dimensions: msg.dimensions === true }, (input) => docPipeline.solveSketch(input));
          if (currentEdits !== before) throw new Error("The model changed meanwhile. Press From face again.");
          currentEdits = plan.ops;
          currentVariables = plan.variables;
          currentSketchConstraints = plan.constraints;
          lastSketchReport = null;
          lastSketchSkipped = [];
          await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), currentSketchConstraints);
          post({ type: "sketchFromFaceResult", ops: plan.loops.flatMap((l) => l.ops) });
          postEdits();
          void loadModel();
          post({ type: "status", text: `Sketch from ${msg.face}: ${describeFaceSketch(plan)}.` });
        } catch (err) {
          postSketchState((err as Error).message);
          post({ type: "status", text: (err as Error).message });
        }
        return;
      }

      if (msg.type === "sketchUnderlayRequest") {
        try {
          const picked = await vscode.window.showOpenDialog({
            canSelectMany: false,
            openLabel: vscode.l10n.t("Choose image"),
            title: vscode.l10n.t("Choose a reference image for the sketch underlay"),
            filters: { Images: ["png", "jpg", "jpeg", "webp", "svg"] },
          });
          if (!picked || picked.length === 0) {
            post({ type: "sketchUnderlayError", requestId: msg.requestId, message: "No reference image chosen." });
            return;
          }
          const uri = picked[0];
          const ext = uri.path.slice(uri.path.lastIndexOf(".") + 1).toLowerCase();
          const mime =
            ext === "png" ? "image/png"
            : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
            : ext === "webp" ? "image/webp"
            : ext === "svg" ? "image/svg+xml"
            : "";
          if (!mime) {
            post({ type: "sketchUnderlayError", requestId: msg.requestId, message: `Unsupported reference image type .${ext || "?"} — use PNG, JPEG, WebP or SVG.` });
            return;
          }
          const bytes = await vscode.workspace.fs.readFile(uri);
          if (bytes.byteLength > 10 * 1024 * 1024) {
            post({ type: "sketchUnderlayError", requestId: msg.requestId, message: `Reference image is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB; the cap is 10 MB.` });
            return;
          }
          post({
            type: "sketchUnderlayResult",
            requestId: msg.requestId,
            name: uri.path.slice(uri.path.lastIndexOf("/") + 1),
            mime,
            dataBase64: Buffer.from(bytes).toString("base64"),
          });
        } catch (err) {
          post({ type: "sketchUnderlayError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "sketchDimensionRequest") {
        try {
          const prepared = prepareSketchDimension(msg.request, currentVariables);
          if (!prepared.ok) {
            postSketchState(`Dimension refused — ${prepared.reason}`);
            post({ type: "status", text: `Sketch dimension refused — ${prepared.reason}`, });
            return;
          }
          if (liveSketchConstraints().length >= MAX_SKETCH_CONSTRAINTS) {
            postSketchState(`Dimension refused — the sketch already has the maximum ${MAX_SKETCH_CONSTRAINTS} constraints.`);
            return;
          }
          const nextConstraints = [...liveSketchConstraints(), prepared.constraint];
          const result = await docPipeline.solveSketch({ ops: currentEdits, constraints: nextConstraints, values: prepared.values });
          lastSketchReport = result.report;
          lastSketchSkipped = result.skipped;
          const newIndex = nextConstraints.length - 1;
          const clean =
            result.supported &&
            (result.report.status === 0 || result.report.status === 1) &&
            result.report.conflicts.length === 0 &&
            !result.skipped.some((s) => s.index === newIndex);
          if (clean) {
            const previousOps = currentEdits;
            currentEdits = result.ops;
            currentVariables = prepared.variables;
            currentSketchConstraints = nextConstraints;
            await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), currentSketchConstraints);
            postEdits();
            if (route?.strategy === "occt") void loadModel(false, previousOps);
            post({
              type: "status",
              text: `Sketch dimension ${prepared.variableName} = ${prepared.numericValue} — ${result.report.fullyConstrained ? "fully constrained" : "under-constrained"}; variable + constraint saved.`,
            });
          } else {
            postSketchState(
              result.report.conflicts.length > 0
                ? `Dimension conflicted — conflicting constraint(s): ${result.report.conflicts.map((i) => `${i} (${describeSketchConstraint(nextConstraints[i])})`).join(", ")}. Nothing was saved.`
                : `Dimension could not be solved${result.reason ? ` — ${result.reason}` : ""}. Nothing was saved.`
            );
            post({ type: "status", text: `Sketch dimension NOT applied — nothing was saved.`, });
          }
        } catch (err) {
          postSketchState(`Dimension failed: ${(err as Error).message}`);
        }
        return;
      }

      if (msg.type === "sketchTrimExtendRequest") {
        try {
          const result = msg.action === "trim"
            ? trimSketchOp(currentEdits, msg.targetOp, msg.cutterOps, undefined, msg.end)
            : extendSketchOp(currentEdits, msg.targetOp, msg.cutterOps, { end: msg.end });
          if (!result.ok) {
            postSketchState(result.reason);
            post({ type: "status", text: `Sketch ${msg.action} refused — ${result.reason}` });
          } else {
            currentSketchConstraints = liveSketchConstraints();
            const previousOps = currentEdits;
            currentEdits = result.ops;
            lastSketchReport = null;
            lastSketchSkipped = [];
            await writeEdits(document.uri, currentEdits, currentVariables, currentBakedThrough, configState(), currentSketchConstraints);
            postEdits();
            if (route?.strategy === "occt") void loadModel(false, previousOps);
            post({ type: "status", text: result.message });
          }
        } catch (err) {
          postSketchState(`Trim/extend failed: ${(err as Error).message}`);
        }
        return;
      }

      if (msg.type === "curvatureRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          if (route.strategy !== "occt") throw new Error("Curvature is B-rep only — mesh sources have no analytic surfaces to evaluate.");
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.computeCurvature(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops,
            { overlay: true, iso: true }
          );
          for (const w of result.warnings) post({ type: "status", text: w });
          post({
            type: "curvatureResult",
            requestId: msg.requestId,
            faces: result.faces,
            positions: result.overlay ? encodeBuffer(result.overlay.positions) : undefined,
            gaussian: result.overlay ? encodeBuffer(result.overlay.gaussian) : undefined,
            mean: result.overlay ? encodeBuffer(result.overlay.mean) : undefined,
            max: result.overlay ? encodeBuffer(result.overlay.max) : undefined,
            min: result.overlay ? encodeBuffer(result.overlay.min) : undefined,
            isoLines: result.isoLines ? encodeBuffer(result.isoLines) : undefined,
          });
        } catch (err) {
          post({ type: "curvatureError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "sheetRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          if (route.strategy !== "occt") throw new Error("Sheet-metal unfolding is B-rep only — mesh sources have no analytic bends to develop.");
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.unfoldSheetMetal(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops,
            { kFactor: msg.kFactor }
          );
          for (const w of result.warnings) post({ type: "status", text: w });
          if (!result.supported) {
            post({ type: "sheetResult", requestId: msg.requestId, supported: false, reason: result.reason, kFactor: msg.kFactor });
          } else {
            post({
              type: "sheetResult",
              requestId: msg.requestId,
              supported: true,
              kFactor: msg.kFactor,
              facts: {
                thicknessMm: result.facts.thicknessMm,
                bends: result.facts.bends.map((b) => ({ innerRadiusMm: b.innerRadiusMm, outerRadiusMm: b.outerRadiusMm, angleDeg: b.angleDeg })),
                flangeCount: result.facts.flangeCount,
                flatLengthMm: result.facts.flatLengthMm,
                flatWidthMm: result.facts.flatWidthMm,
              },
              outline: result.outline,
              bendLines: result.bendLines,
            });
          }
        } catch (err) {
          post({ type: "sheetError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "symmetryRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          if (route.strategy !== "occt") throw new Error("Symmetry detection is B-rep only — for meshes use find_symmetry_plane.");
          const scadWarnings: string[] = [];
          const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
          for (const w of scadWarnings) post({ type: "status", text: w });
          const result = await docPipeline.computeSymmetry(
            this.context.extensionPath,
            src.bytes,
            src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
            resolvePlaneRefs(replayTail(effectiveEdits(), currentBakedThrough), currentPlanes).ops
          );
          for (const w of result.warnings) post({ type: "status", text: w });
          if (!result.supported) {
            post({ type: "symmetryResult", requestId: msg.requestId, supported: false, reason: result.reason });
          } else {
            post({
              type: "symmetryResult",
              requestId: msg.requestId,
              supported: true,
              volumeMm3: result.volumeMm3,
              centreOfMass: result.centreOfMass,
              planes: result.planes.map((p) => ({ name: p.name, normal: p.normal, point: p.point, commonRatio: p.commonRatio })),
            });
          }
        } catch (err) {
          post({ type: "symmetryError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "wallFitRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          let source: Parameters<KernelClient["checkWallLayers"]>[1];
          if (route.strategy === "occt") {
            const scadWarnings: string[] = [];
            const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
            for (const w of scadWarnings) post({ type: "status", text: w });
            source = {
              kind: "brep",
              bytes: src.bytes,
              format: src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
              ops: replayTail(effectiveEdits(), currentBakedThrough),
            };
          } else {
            if (!msg.stl) throw new Error("No mesh geometry available: missing STL data.");
            source = { kind: "stl", bytes: Buffer.from(msg.stl, "base64") };
          }
          const { overlay, ...fit } = await docPipeline.checkWallLayers(this.context.extensionPath, source, msg.totalHeight, true);
          post({
            type: "wallFitResult",
            requestId: msg.requestId,
            fit,
            // Nothing to mark when the layers fit.
            ...(overlay && fit.tooThinShare > 0 ? { positions: encodeBuffer(overlay.positions), values: encodeBuffer(overlay.values) } : {}),
          });
        } catch (err) {
          post({ type: "wallFitResult", requestId: msg.requestId, error: (err as Error).message });
        }
        return;
      }

      if (msg.type === "printabilityRequest") {
        try {
          if (!route) throw new Error("Unsupported file type.");
          let source: Parameters<KernelClient["checkPrintability"]>[1];
          if (route.strategy === "occt") {
            const scadWarnings: string[] = [];
            const src = await this.readOcctSource(document.uri, route.format, scadWarnings);
            for (const w of scadWarnings) post({ type: "status", text: w });
            source = {
              kind: "brep",
              bytes: src.bytes,
              format: src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
              ops: replayTail(effectiveEdits(), currentBakedThrough),
            };
          } else {
            if (DISPLAY_ONLY_MESH_FORMATS.has(route.format) && !hasPanelTriangles(route.format)) throw new Error(displayOnlyMeshMessage(route.format, "a printability check"));
            // The webview serialises the DISPLAYED (edited) mesh, so pending mesh edits are already in it.
            if (!msg.stl) throw new Error("No mesh geometry available: missing STL data.");
            source = { kind: "stl", bytes: Buffer.from(msg.stl, "base64") };
          }
          let library: ProcessLimitsLibrary = { processes: {}, plates: {} };
          try {
            library = parseProcessLimits(Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(bundledProcessLimitsPath(this.context.extensionPath)))).toString("utf8"));
          } catch {
            /* a broken bundle degrades to "no starters" */
          }
          const result = await docPipeline.checkPrintability(this.context.extensionPath, source, {
            overhangLimitDeg: msg.overhangLimitDeg,
            process: resolveProcess(msg.process, library),
            plate: resolvePlate(msg.plate, library),
            overlayUp: msg.up,
          });
          post({
            type: "printabilityResult",
            requestId: msg.requestId,
            report: result.report,
            up: msg.up,
            positions: encodeBuffer(result.overlay!.positions),
            values: encodeBuffer(result.overlay!.values),
          });
        } catch (err) {
          post({ type: "printabilityError", requestId: msg.requestId, message: (err as Error).message });
        }
        return;
      }

      if (msg.type === "decomposeExportClicked") {
        if (route) void this.handleDecomposeExport(document.uri, route, post, replayTail(effectiveEdits(), currentBakedThrough), currentVariables);
        return;
      }

      if (msg.type === "decomposeSaveMacroClicked") {
        if (route) void this.handleDecomposeSaveMacro(document.uri, route, post, replayTail(effectiveEdits(), currentBakedThrough), currentVariables);
        return;
      }
    });

    webviewPanel.webview.html = this.getHtml(webviewPanel.webview);
  }

  /**
   * `documentKey` identifies this document to the kernel-worker child's own
   * cache (roadmap "Base-shape caching and incremental replay", closed, now
   * living entirely inside the child as of "OCCT in a forked child process"
   * Phase 2 — see `kernelClient.ts`'s `DocumentPipeline.
   * loadBRepCachedForDocument` doc comment for the reuse rules; this method
   * no longer sees or manages a `BRepCacheEntry` at all, since live OCCT
   * handles can never cross the IPC boundary).
   *
   * `generation`/`genHolder` implement the stale-result-discard safety net
   * documented on `brepLoadGeneration` in `resolveCustomEditor` — every
   * `return`/`post` past the `loadBRepCachedForDocument` await first checks
   * `generation === genHolder.current`, and silently does nothing (no post)
   * when it doesn't: a newer `loadModel()` call has since started, or the
   * user cancelled via `progress`'s notification (whose
   * `onCancellationRequested` handler already bumped `genHolder.current`,
   * posted its own "Cancelled" status, and killed the shared kernel-worker
   * child — this method must not post a second, possibly-conflicting
   * status/result after that). `progress` is present only for the two call
   * sites that opt into a native progress notification (see `loadModel`'s
   * doc comment) — every `progress.report` call is additionally guarded by
   * `progress &&` since it's `undefined` on a routine, no-notification edit
   * re-tessellation.
   */
    /**
     * `.scad`-aware source reader for every occt path below (OpenSCAD support,
     * path (b)): reads bytes and converts `.scad` to `.csg`
     * via the user-installed openscad binary (`cadPreview.openscadBinary`
     * setting, `OPENSCAD_BINARY` env fallback), so downstream only ever sees
     * step/iges/brep/csg. Conversion chatter accumulates into `warnings`
     * (each caller status-posts them); a missing binary throws
     * ScadUnavailableError, which every caller's EXISTING catch already
     * posts — its message IS the install hint, so no per-site mapping.
     */
    private async readOcctSource(
      uri: vscode.Uri,
      format: CadFormat,
      warnings: string[]
    ): Promise<{ bytes: Uint8Array; format: CadFormat }> {
      // OpenSCAD Customizer (roadmap "OpenSCAD Customizer panel in the
      // viewer"): a `.scad` source replays its persisted `<model>.scad-params.json`
      // overrides as `-D` defines on every conversion — opening, every edit's
      // re-tessellation, BOM/hole-table/clash/health/measure, meshing and
      // export. Read from disk (not a closure) so this class-level helper stays
      // stateless like every other caller; the webview's Apply awaits the
      // sidecar write before reloading, so a read here sees the new values.
      // Unknown names and wrong types are dropped with a warning (the
      // `convert_scad` rule); out-of-range values apply with a note since
      // OpenSCAD itself does not clamp. The source file itself is never written.
      let defines: Record<string, ScadValue> | undefined;
      if (format === "scad") {
        try {
          const [textBytes, stored] = await Promise.all([
            vscode.workspace.fs.readFile(uri).then(
              (b) => Buffer.from(b).toString("utf8"),
              () => ""
            ),
            readScadOverrides(uri),
          ]);
          if (textBytes !== "" && Object.keys(stored).length > 0) {
            const { defines: validated, warnings: overrideWarnings } = validateScadOverrides(
              parseScadParameters(textBytes),
              stored
            );
            defines = validated;
            warnings.push(...overrideWarnings);
          }
        } catch {
          // A failed sidecar/source read degrades to authored defaults — the
          // conversion itself still runs, never blocked by the overrides.
        }
      }
      return resolveEffectiveSource({
        modelPath: uri.fsPath,
        format,
        readBytes: async () => vscode.workspace.fs.readFile(uri),
        warnings,
        ...readScadSettings(),
        ...(defines && Object.keys(defines).length > 0 ? { defines } : {}),
        wasm: {
          extensionPath: this.context.extensionPath,
          convertScadViaWasm: (...args) => this.docPipeline(uri).convertScadViaWasm(...args),
        },
      });
    }

    /** Latest replay outcomes per document (full-history indexed) — feeds "Report issue…". */
    private readonly lastOpOutcomes = new Map<string, import("./editOps").OpOutcome[]>();

    private async handleBRep(
     uri: vscode.Uri,
     format: Extract<CadFormat, "step" | "iges" | "brep" | "csg" | "scad" | "fcstd" | "xao">,
    post: (msg: HostToWebview) => void,
    ops: EditOp[] = [],
    documentKey: string,
    generation: number,
    genHolder: { current: number },
    autoFit = true,
    progress?: vscode.Progress<{ message?: string }>,
    /**
     * Tier 0: how many leading ops of the document's FULL history are already
     * baked into the file. `ops` above is the replay tail, so the kernel's
     * `opOutcomes`/`opBuckets` indices are tail-relative — rebased below onto
     * full-history rows so the Edits panel's ⚠ marks and `+N` chips land on
     * the right rows. 0 on pre-watermark documents (identity rebase).
     * `bakedKinds` carries those leading ops' kinds for the padding outcomes.
     */
    bakedThrough = 0,
    bakedKinds: EditOpKind[] = []
  ): Promise<{ csgColors: CsgColorGroup[] | undefined; stepLayerFacts: XcafLayerFactsReport | null; midSurfaceFact: MidSurfaceOpFact | undefined; pipes?: { op: EditOp | undefined; specs: TeePartSpec[] | undefined } } | undefined> {
    try {
      post({ type: "status", text: `Loading ${format.toUpperCase()} kernel…` });
      progress?.report({ message: `Loading ${format.toUpperCase()} kernel…` });
      // `.scad` converts to `.csg` bytes first (user-installed openscad
      // binary) — everything below only ever sees step/iges/brep/csg.
      // A missing binary throws ScadUnavailableError, which the catch below
      // posts as the error message (it IS the install hint).
      const scadWarnings: string[] = [];
      const src = await this.readOcctSource(uri, format, scadWarnings);
      const bytes = src.bytes;
      const effectiveFormat = src.format;
      post({ type: "status", text: `Tessellating ${format.toUpperCase()}…` });
      progress?.report({ message: `Tessellating ${format.toUpperCase()}…` });
      // Re-read fresh on every call (cheap) rather than cached at document-open
      // time — a mid-session settings change should take effect on the NEXT
      // edit without needing to reopen the tab, same as every other
      // `cadPreview.*` setting's "always re-read" convention.
      const quality = normalizeTessellationQuality(
        vscode.workspace.getConfiguration("cadPreview").get("tessellationQuality")
      );
      const detailEdgeAreaRatio = normalizeDetailEdgeAreaRatio(
        vscode.workspace.getConfiguration("cadPreview").get("detailEdgeAreaRatio")
      );
      const result = await this.docPipeline(uri).loadBRepCachedForDocument(
        documentKey,
        this.context.extensionPath,
        bytes,
        effectiveFormat as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
        ops,
        tessellationParamsFor(quality),
        detailEdgeAreaRatio
      );
      if (generation !== genHolder.current) return; // superseded or cancelled — see doc comment above
      post({ type: "status", text: "Rendering…" });
      progress?.report({ message: "Rendering…" });
      const { groups, edges, points, tree, opOutcomes, opBuckets, guideIds, sketchEntities, queryWarnings, warnings } = result;
      // A frozen operand query replays on its cached ids — the user must know
      // the query was not honored rather than staring at unchanged geometry.
      // `.csg` parse/build warnings ride the same channel (a skipped hull()
      // or a faceted-cylinder approximation must never be silent).
      for (const w of queryWarnings ?? []) post({ type: "status", text: w });
      for (const w of warnings ?? []) post({ type: "status", text: w });
      for (const w of scadWarnings) post({ type: "status", text: w });
      // Tier 0 rebase (see `bakedThrough` param): tail-relative kernel indices
      // back onto full-history rows. Baked rows applied by definition (they
      // are in the file), so they pad as applied — never as skipped.
      const rebasedOutcomes: typeof opOutcomes = bakedThrough > 0
        ? [
            ...bakedKinds.slice(0, bakedThrough).map((kind, index) => ({ index, kind, applied: true as const })),
            ...opOutcomes.map((o) => ({ ...o, index: o.index + bakedThrough })),
          ]
        : opOutcomes;
      this.lastOpOutcomes.set(uri.toString(), rebasedOutcomes);
      const rebasedBuckets = bakedThrough > 0 ? opBuckets.map((b) => ({ ...b, op: b.op + bakedThrough })) : opBuckets;
      const rebasedSketches = bakedThrough > 0 && sketchEntities
        ? sketchEntities.map((s) => ({ ...s, op: s.op + bakedThrough }))
        : sketchEntities;
      const rebasedMidSurfaceFacts = bakedThrough > 0 && result.midSurfaceFacts
        ? result.midSurfaceFacts.map((f) => ({ ...f, op: f.op + bakedThrough }))
        : result.midSurfaceFacts;
      const latestMidFact = result.midSurfaceFacts?.find((f) => f.op === ops.length - 1);
      post({
        type: "geometry",
        autoFit,
        opOutcomes: rebasedOutcomes,
        guideIds,
        opBuckets: rebasedBuckets,
        ...(rebasedMidSurfaceFacts && rebasedMidSurfaceFacts.length > 0 ? { midSurfaceFacts: rebasedMidSurfaceFacts } : {}),
        ...(rebasedSketches && rebasedSketches.length > 0 ? { sketchEntities: rebasedSketches } : {}),
        meshes: groups.flatMap((g) =>
          g.faces.map((f) => ({
            positions: encodeBuffer(f.buffers.positions),
            indices: encodeBuffer(f.buffers.indices),
            groupId: g.id,
            faceId: f.faceId,
          }))
        ),
        edges: edges.map((e) => ({
          positions: encodeBuffer(e.positions),
          edgeId: e.edgeId,
          smooth: e.smooth,
          detail: e.detail,
          ...(e.solid ? { solid: e.solid } : {}),
        })),
        points: points.map((p) => ({
          position: encodeBuffer(new Float32Array(p.position)),
          pointId: p.pointId,
          ...(p.solid ? { solid: p.solid } : {}),
        })),
      });
      const text = effectiveFormat === "step" || effectiveFormat === "iges" ? Buffer.from(bytes).toString("latin1") : undefined;
      const sourceUnit = effectiveFormat === "step" ? detectStepLengthUnit(text!) : effectiveFormat === "iges" ? detectIgesLengthUnit(text!) : undefined;
      post({ type: "tree", root: tree, sourceUnit });
      // Roadmap "Post geometry before the XCAF assembly tree": the kernel
      // deferred the STEP assembly read so the geometry above could go out
      // first. Upgrade the flat tree in a second message once it finishes.
      // Non-fatal by design — any failure, cancellation or non-correlation
      // leaves the flat tree (exactly what a failed correlation shows today).
      if (result.assemblyPending) {
        void this.docPipeline(uri)
          .resolveAssemblyTreeForDocument(documentKey, this.context.extensionPath)
          .then((nested) => {
            if (nested && generation === genHolder.current) post({ type: "tree", root: nested, sourceUnit, upgrade: true });
          })
          .catch(() => { /* flat tree stays */ });
      }
      // Roadmap 2.4: STEP per-face colours, display-only. Only for an unedited
      // STEP document (a topology-changing op renumbers `face-N`, so any replayed
      // op posts an empty list to clear), after geometry, non-fatal. A
      // `cadPreview.showStepColors: false` setting opts out.
      if (effectiveFormat === "step") {
        const wanted = vscode.workspace.getConfiguration("cadPreview").get<boolean>("showStepColors", true) !== false;
        if (!wanted || ops.length > 0) {
          post({ type: "faceColours", colours: [] });
        } else {
          void this.docPipeline(uri)
            .readStepFaceColours(this.context.extensionPath, bytes)
            .then((report) => {
              if (generation === genHolder.current) post({ type: "faceColours", colours: report?.colours ?? [] });
            })
            .catch(() => { /* default colours stay */ });
        }
      }
      // Roadmap "Read PMI, layers, materials and colours from STEP" (PMI
      // increment): the file's PMI facts as a read-only list, display-only
      // like the colours above. Only for an unedited STEP document (an empty
      // report clears the list once ops replay), after geometry, non-fatal,
      // never persisted.
      if (effectiveFormat === "step") {
        if (ops.length > 0) {
          post({ type: "stepPmi", dimensions: [], datums: [], datumCount: 0, geometricToleranceCount: 0 });
        } else {
          void this.docPipeline(uri)
            .readStepPmiFacts(this.context.extensionPath, bytes)
            .then((report) => {
              if (generation !== genHolder.current) return;
              post({
                type: "stepPmi",
                dimensions: (report?.dimensions ?? []).map((d) => ({ text: formatPmiDimension(d) })),
                datums: report?.datums ?? [],
                datumCount: report?.datumCount ?? 0,
                geometricToleranceCount: report?.geometricToleranceCount ?? 0,
              });
            })
            .catch(() => { /* no PMI list this load */ });
        }
      }
      // Roadmap "Read PMI, layers, materials and colours from STEP"
      // (layers/materials increment): STEP layers/materials correlated onto
      // the base shape's solid/face ids. Only for an unedited STEP document
      // whose parts sidecar is still empty (the caller re-checks both before
      // persisting) — a reopen with Parts in place skips this second parse.
      // Awaited (unlike the fire-and-forget colours above) because the caller
      // creates Parts from the returned facts; non-fatal on any failure.
      let stepLayerFacts: XcafLayerFactsReport | null = null;
      if (effectiveFormat === "step" && ops.length === 0) {
        try {
          if ((await readParts(uri)).length === 0) {
            stepLayerFacts = await this.docPipeline(uri)
              .readStepLayerFacts(this.context.extensionPath, bytes)
              .catch(() => null);
          }
        } catch { /* no Parts from layers/materials this load */ }
        if (generation !== genHolder.current) return; // superseded while reading
      }
      // `.csg`/`.scad` colour groups (undefined for every other source): the
      // caller decides whether to turn them into Parts.
      const lastOp = ops[ops.length - 1];
      return { csgColors: result.csgColors, stepLayerFacts, midSurfaceFact: latestMidFact, pipes: { op: lastOp, specs: pipeParts(lastOp, result.groups) } };
    } catch (err) {
      if (generation !== genHolder.current) return; // superseded or cancelled — see doc comment above
      if (err instanceof JobCancelledError) return; // this document's kernel work was cancelled (Cancel, or the tab closed)
      // No cache to drop here anymore — the kernel-worker child owns its own
      // cache entry for `documentKey` entirely internally
      // (`loadBRepCachedForDocument`'s doc comment covers what happens to it
      // on a thrown error there), so this method has nothing left to clean
      // up on failure beyond reporting it.
      post({ type: "error", message: `${format.toUpperCase()} error: ${(err as Error).message}` });
    }
  }

  /**
   * Live operation preview (roadmap item, closed) — replays the document's
   * current ops PLUS the webview's not-yet-committed draft op and posts the
   * resulting geometry back as `opPreviewResult`, for a tinted overlay in
   * front of the unchanged model. Purely speculative, on every axis:
   *
   * - **Separate cache key** (`documentKey + "::oppreview"`): the preview's
   *   replays never evict or interleave with the real document's
   *   `loadBRepCachedForDocument` entry; both live independently inside the
   *   kernel-worker child. The preview entry is disposed alongside the real
   *   one when the tab closes (see `onDidDispose`).
   * - **Nothing is persisted** — no sidecar write, no op-stack mutation; the
   *   draft op exists only inside this replay. The CAD file stays read-only.
   * - **B-rep sources only** — mesh sources never send this request at all;
   *   their preview is entirely client-side (`applyEditsMesh` over a clone of
   *   the pristine mesh). The gate here is defensive: an unexpected sender
   *   gets a clear `opPreviewError`, never a silent misroute.
   * - The draft op re-runs through `validateEditOp` host-side (the single
   *   tolerance gate — the webview already validated its own copy, but this
   *   module trusts no wire input), and a rejected op is reported back rather
   *   than replayed.
   *
   * Stale-result discarding is the WEBVIEW's job here (requestId + generation
   * guard around typing bursts — see main.ts's scheduler), so unlike
   * `handleBRep` there is no `brepLoadGeneration` check: whichever request
   * the webview still considers current renders, and it ignores the rest.
   */
  private async handleOpPreview(
    uri: vscode.Uri,
    route: FileRoute | undefined,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    documentKey: string,
    requestId: string,
    draftOp: EditOp
  ): Promise<void> {
    try {
      if (!route || route.strategy !== "occt") {
        throw new Error("Live preview requires a B-rep source; mesh sources preview client-side and never send this request.");
      }
      const clean = validateEditOp(draftOp);
      if (!clean) throw new Error("The drafted operation is invalid and cannot be previewed.");
      const planesForPreview = await readPlanes(uri).catch(() => [] as ConstructionPlane[]);
      const resolvedDraft = resolvePlaneRefs([clean], planesForPreview).ops[0] ?? clean;
      const resolvedOps = resolvePlaneRefs(ops, planesForPreview).ops;
      const scadWarnings: string[] = [];
      const src = await this.readOcctSource(uri, route.format, scadWarnings);
      for (const w of scadWarnings) post({ type: "status", text: w });
      const bytes = src.bytes;
      const format = src.format;
      const quality = normalizeTessellationQuality(
        vscode.workspace.getConfiguration("cadPreview").get("tessellationQuality")
      );
      const detailEdgeAreaRatio = normalizeDetailEdgeAreaRatio(
        vscode.workspace.getConfiguration("cadPreview").get("detailEdgeAreaRatio")
      );
      const result = await this.docPipeline(uri).loadBRepCachedForDocument(
        `${documentKey}::oppreview`,
        this.context.extensionPath,
        bytes,
        format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
        [...resolvedOps, resolvedDraft],
        tessellationParamsFor(quality),
        detailEdgeAreaRatio
      );
      post({
        type: "opPreviewResult",
        requestId,
        meshes: result.groups.flatMap((g) =>
          g.faces.map((f) => ({
            positions: encodeBuffer(f.buffers.positions),
            indices: encodeBuffer(f.buffers.indices),
            groupId: g.id,
            faceId: f.faceId,
          }))
        ),
        edges: result.edges.map((e) => ({
          positions: encodeBuffer(e.positions),
          edgeId: e.edgeId,
          smooth: e.smooth,
          detail: e.detail,
          ...(e.solid ? { solid: e.solid } : {}),
        })),
        points: result.points.map((p) => ({
          position: encodeBuffer(new Float32Array(p.position)),
          pointId: p.pointId,
          ...(p.solid ? { solid: p.solid } : {}),
        })),
        opOutcomes: result.opOutcomes,
        // Roadmap Tier 1 "Per-band operation-preview colouring": the draft
        // op's own bucket (replay-tail-relative, like opOutcomes above — the
        // webview translates to full-history numbering for any legend text).
        opBuckets: result.opBuckets,
      });
    } catch (err) {
      post({ type: "opPreviewError", requestId, message: (err as Error).message });
    }
  }

  /**
   * meshio++-only formats (VTK/MED/CGNS/Exodus/XDMF/MDPA/OpenFOAM) — converts
   * the raw file to an STL boundary surface and posts it as `loadMeshBytes`,
   * letting the webview treat it exactly like a native `.stl` open. See
   * `src/meshioService.ts` for why this funnel-through-STL design was chosen
   * over host-side tessellation into `EncodedMesh` groups.
   *
   * Also owns the parts round trip for this route (unlike every other route,
   * which gets it from the generic `sendParts` call in the `"ready"`
   * handler — see that call site): `convertToStlBoundaryWithRegions` may
   * correlate the file's own regions to the boundary triangles, and when the
   * parts sidecar is still empty (a fresh import, never one that already has
   * user-authored Parts — same "never clobber existing Parts" rule the
   * B-rep entity-rebinding feature already established), auto-creates one
   * Part per region via `buildPartsFromMeshioRegions` and persists it
   * immediately, so a reopen doesn't need to recompute the correlation. The
   * per-triangle `regionAssignment` is sent on EVERY open where correlation
   * succeeds (not just the one that auto-created Parts) — the webview needs
   * it every time to reproduce the identical region-aware facet split those
   * `node-0/face-K` ids were computed against, see `protocol.ts`'s doc
   * comment. Returns the parts actually in effect so the caller can keep
   * `currentParts` in sync.
   */
  private async handleMeshio(uri: vscode.Uri, format: CadFormat, post: (msg: HostToWebview) => void): Promise<Part[]> {
    try {
      post({ type: "status", text: `Loading ${format.toUpperCase()}…` });
      const isFoam = format === "openfoam";
      const basename = uri.path.slice(uri.path.lastIndexOf("/") + 1);
      if (!isFoam) {
        const ambiguityCaveat = ambiguityCaveatFor(basename);
        if (ambiguityCaveat) post({ type: "status", text: ambiguityCaveat });
      }
      const bytes = isFoam ? undefined : await vscode.workspace.fs.readFile(uri);
      const companions = isFoam ? undefined : await resolveMeshioCompanionsFor(uri, basename, format, bytes!);
      const [boundary, metadata, provenance, existingParts] = await Promise.all([
        // OpenFOAM is the one format that is NOT a single file — a `.foam`
        // marker's real mesh lives in sibling files under
        // `<parent>/constant/polyMesh/`, staged into meshio++'s MEMFS by
        // `convertFoamCaseToStlBoundary` itself (it takes the marker's path,
        // not bytes). Its reader also surfaces no regions/data to JS (patch
        // names ride an unexposed C++ side-channel), so the region
        // correlation below cannot fire for it by construction.
        isFoam
          ? this.docPipeline(uri).convertFoamCaseToStlBoundary(uri.fsPath).then((stlBytes) => ({ stlBytes, regions: undefined }))
          : this.docPipeline(uri).convertToStlBoundaryWithRegions(bytes!, format, basename, companions!),
        isFoam ? EMPTY_MESHIO_METADATA : this.docPipeline(uri).readMeshioMetadata(bytes!, format, basename, companions!),
        // Provenance block, if the file carries one — never throws, so a
        // file without one simply yields nothing here. Geometry-only by
        // construction for OpenFOAM (see above), so it is skipped there
        // rather than staged for a guaranteed-empty answer.
        isFoam ? null : this.docPipeline(uri).readMeshioProvenance(bytes!, format, basename, companions!),
        readParts(uri),
      ]);
      // A Kratos deck with multi-point constraints (hanging nodes): meshio++ opened
      // it with the constraint blocks stripped (`stageMeshioSource`); read them
      // back here from the original bytes so the links can be drawn, and take the
      // coarse/fine interface out of the displayed boundary.
      let stlBytes = boundary.stlBytes;
      let regions = boundary.regions;
      let constraintLinks: ReturnType<typeof parseMdpaConstraintLinks>;
      let interfaceNote: string | undefined;
      if (format === "mdpa" && bytes) {
        constraintLinks = parseMdpaConstraintLinks(new TextDecoder().decode(bytes));
        if (constraintLinks && constraintLinks.interfaceQuads.length > 0) {
          const dropped = dropInterfaceFacets(new TextDecoder().decode(stlBytes), constraintLinks.interfaceQuads);
          if (dropped.declined) {
            interfaceNote = "the model is too large to take the hanging-node interfaces out of the displayed surface — they are drawn as internal walls";
          } else if (dropped.dropped > 0) {
            stlBytes = new TextEncoder().encode(dropped.stl);
            if (regions) {
              const region = regions.triangleRegion.filter((_, i) => dropped.keep[i]);
              regions = { regionNames: regions.regionNames, triangleRegion: Int32Array.from(region) };
            }
          }
        }
      }
      let parts = existingParts;
      if (regions && existingParts.length === 0) {
        const built = buildPartsFromMeshioRegions(stlBytes, regions);
        if (built.length > 0) {
          parts = built;
          try {
            await writeParts(uri, parts);
          } catch {
            // Best-effort persist — the webview still gets these Parts for
            // this session even if the sidecar write failed; a later user
            // edit's own autosave will retry.
          }
        }
      }
      const hasMetadata =
        metadata.regions.length > 0 ||
        metadata.pointDataNames.length > 0 ||
        metadata.cellDataNames.length > 0 ||
        metadata.fieldDataNames.length > 0;
      // Per-array facts, ONLY when the source declares point/cell arrays.
      // `dataInfo` needs a full `readMesh`, so a document with no fields must
      // not pay for one — and a document that has them would have paid the
      // same read on the first colour-by-field click anyway. Never throws.
      const hasDataArrays = metadata.pointDataNames.length > 0 || metadata.cellDataNames.length > 0;
      const arrays = hasDataArrays && !isFoam
        ? await this.docPipeline(uri).readMeshioDataInfo(bytes!, format, basename, companions!)
        : [];
      post({
        type: "loadMeshBytes",
        sourceFormat: format,
        dataBase64: Buffer.from(stlBytes).toString("base64"),
        meshioMetadata: hasMetadata ? { ...metadata, arrays: arrays.length > 0 ? arrays : undefined } : undefined,
        regionAssignment: regions
          ? { regionNames: regions.regionNames, triangleRegionIndex: encodeBuffer(regions.triangleRegion) }
          : undefined,
        meshConstraints: constraintLinks
          ? {
              points: encodeBuffer(constraintLinks.points),
              indices: encodeBuffer(constraintLinks.indices),
              constraintCount: constraintLinks.constraintCount,
              slaveCount: constraintLinks.slaveCount,
              variables: constraintLinks.variables,
              truncated: constraintLinks.truncated,
              summary: [mdpaConstraintSummary(constraintLinks), ...constraintLinks.notes, ...(interfaceNote ? [interfaceNote] : [])].join(" · "),
            }
          : undefined,
      });
      if (provenance) {
        post({ type: "status", text: `Provenance: ${provenance.lines.join(" | ")}` });
      }
      post({ type: "parts", parts });
      return parts;
    } catch (err) {
      post({ type: "error", message: `${format.toUpperCase()} error: ${(err as Error).message}` });
      return [];
    }
  }

  /** Loads the parts sidecar (if any), sends it to the webview, and returns
   * it so the caller can keep `currentParts` in sync (see its call site). */
  private async sendParts(
    uri: vscode.Uri,
    post: (msg: HostToWebview) => void
  ): Promise<PartsFile> {
    try {
      const file = await readPartsFile(uri);
      post({ type: "parts", parts: file.parts });
      post({ type: "namedPoses", poses: file.poses });
      post({ type: "joints", joints: file.joints });
      return file;
    } catch {
      post({ type: "parts", parts: [] });
      post({ type: "namedPoses", poses: [] });
      post({ type: "joints", joints: [] });
      return emptyPartsFile();
    }
  }

  /** Loads the mesh-options sidecar (if any), sends it to the webview, and
   * returns it so the caller can keep `currentMeshOptions` in sync — same
   * pattern as `sendParts` above. */
  private async sendMeshOptions(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<MeshOptions> {
    const { options, legacyNotes } = await readMeshOptionsWithNotes(uri);
    post({ type: "meshingOptions", options });
    for (const note of legacyNotes) post({ type: "status", text: `Mesh options: ${note}` });
    return options;
  }

  /**
   * Sends the cross-document `cadPreview.*` settings (background, grid/axes
   * visibility, up-axis, mesh-size preset) as the webview's initial state.
   * These are only ever defaults for a newly opened document — a persisted
   * per-document sidecar value (e.g. an already-saved `.mesh.json` size) or a
   * runtime toggle (the toolbar Grid button) always wins once set.
   */
  /**
   * Posts the saved-macro list for this document's folder.
   *
   * The library lives beside the model as `cad-preview-macros.json`, shared by
   * every model in that folder — the same file the MCP tools take as an
   * explicit `libraryPath`, so a macro recorded here is directly runnable by an
   * agent and vice versa. A missing library reads as empty, never an error.
   */
  private async sendMacros(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<void> {
    const library = parseScriptLibraryJson(await readTextFile(macroLibraryPath(uri)));
    const bundled = parseScriptLibraryJson(await readTextFile(bundledMacrosPath(this.context.extensionPath)));
    const { merged } = mergeScriptLibraries(bundled, library);
    const owned = new Set(Object.keys(library));
    const macros = Object.values(merged)
      .map((entry) => ({
        name: entry.name,
        description: entry.description ?? null,
        parameters: scriptParameters(entry.script),
        // A caller-owned entry shadows a bundled starter of the same name —
        // the merged row is theirs (deletable), never the read-only starter.
        readOnly: !owned.has(entry.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    post({ type: "macros", macros });
  }

  /**
   * Posts the saved meshing-preset list for this document's folder.
   *
   * The library lives beside the model as `cad-preview-mesh-presets.json`,
   * shared by every model in that folder — the same file the MCP preset tools
   * take as an explicit `libraryPath`, so a preset saved here is directly
   * appliable by an agent and vice versa (the `sendMacros` precedent).
   * A missing library reads as empty, never an error.
   */
  private async sendMeshPresets(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<void> {
    const library = parseMeshPresetsJson(await readTextFile(meshPresetLibraryPath(uri)));
    const bundled = parseMeshPresetsJson(await readTextFile(bundledMeshPresetsPath(this.context.extensionPath)));
    const { merged } = mergePresetLibraries(bundled, library);
    const owned = new Set(Object.keys(library));
    const presets: MeshPresetSummary[] = Object.values(merged)
      .map((entry) => ({
        name: entry.name,
        description: entry.description ?? null,
        unit: entry.unit,
        engine: entry.engine,
        // A caller-owned entry shadows a bundled starter of the same name —
        // the merged row is theirs (deletable), never the read-only starter.
        readOnly: !owned.has(entry.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    post({ type: "meshingPresets", presets });
  }

  /**
   * Posts the merged frame-profile table for the current document: bundled
   * starters unioned with the caller's `cadPreview.frameProfileLibraryPaths`
   * (relative paths resolve beside the model, later files win same-name
   * collisions). A missing or malformed file is warned and skipped, never an
   * error — the starter table still reaches the form.
   */
  private async sendFrameProfiles(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<void> {
    const configured = vscode.workspace.getConfiguration("cadPreview").get<string[]>("frameProfileLibraryPaths", []);
    const paths = Array.isArray(configured) ? configured.filter((p): p is string => typeof p === "string" && p.trim() !== "") : [];
    if (paths.length === 0) {
      post({ type: "frameProfiles", profiles: mergeFrameProfileLibraries([]).profiles });
      return;
    }
    const baseDir = path.dirname(uri.fsPath);
    const sources = await Promise.all(
      paths.map(async (raw) => {
        const resolved = path.isAbsolute(raw) ? raw : path.resolve(baseDir, raw);
        try {
          const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(resolved));
          return { path: resolved, text: Buffer.from(bytes).toString("utf8") };
        } catch {
          return { path: resolved, text: null };
        }
      })
    );
    const { profiles, warnings } = mergeFrameProfileLibraries(sources);
    post({ type: "frameProfiles", profiles, ...(warnings.length > 0 ? { warnings } : {}) });
    for (const w of warnings) post({ type: "status", text: w });
  }

  private sendViewerDefaults(post: (msg: HostToWebview) => void): void {
    const cfg = vscode.workspace.getConfiguration("cadPreview");
    const defaults = normalizeViewerDefaults({
      background: cfg.get("background"),
      meshSizePreset: cfg.get("defaultMeshSizePreset"),
      showGridAndAxes: cfg.get("showGridAndAxesOnOpen"),
      upAxis: cfg.get("upAxis"),
      singleKeyCommands: cfg.get("singleKeyCommands"),
      navigationPreset: cfg.get("navigationPreset"),
      ribbon: cfg.get("ribbon"),
      ribbonCommands: cfg.get("ribbonCommands"),
      tessellationQuality: cfg.get("tessellationQuality"),
      keymap: cfg.get("keymap"),
    });
    post({ type: "viewerDefaults", uiLocale: vscode.env.language, ...defaults });
  }

  /**
   * Resolves the geometry `generateMesh`/`exportGeoUnrolled` need, per the
   * document's route: B-rep sources are re-exported to STEP (via the existing
   * `exportBRep`, so live edits are reflected); mesh sources need the webview's
   * already-triangulated data, passed in as base64 `stl`. Returns `undefined`
   * when a mesh-format document has no `stl` payload — callers should treat
   * that as a graceful "nothing to mesh yet", not a thrown error.
   *
   * `unit` defaults to `"mm"` (native, no conversion) — the interactive
   * **Generate** call site always passes `"mm"` explicitly, since its overlay
   * is display-only with no exported file whose numbers need to mean
   * anything externally. Only the FE Mesh panel's **Export** flow passes a
   * real unit: B-rep sources get it via `exportBRep`'s existing `unit`
   * param (the same geometric-scale mechanism the model Export command
   * already uses — see `UNIT_CONVERTIBLE_FORMATS`), and STL sources get it
   * via the new `scaleStlBytes` (`stlParser.ts`). The caller is responsible
   * for proportionally rescaling `MeshOptions.sizeMin`/`sizeMax` (and any
   * per-part `meshSize`) by the same factor — see `scaleMeshOptionsForUnit`/
   * `scalePartsMeshSizeForUnit` in `meshOptions.ts` — or the resulting mesh
   * density won't match what was asked for.
   */
  private async resolveMeshInput(
    uri: vscode.Uri,
    route: FileRoute | undefined,
    ops: EditOp[],
    stl: string | undefined,
    unit: DisplayUnit = "mm",
    /** Tier 0: leading baked-op count — the meshing STEP re-export replays the tail. */
    bakedThrough = 0
  ): Promise<MeshGenerationInput | undefined> {
    if (route && route.strategy === "occt") {
      // Conversion chatter is deliberately dropped here (not status-posted):
      // the document's own load path already surfaced the identical warnings
      // on open and re-surfaces them on every edit reload — repeating them on
      // every meshing call would be pure spam for a condition that hasn't
      // changed. A missing binary still throws and surfaces via the caller's
      // catch, same as every other load failure.
      const src = await this.readOcctSource(uri, route.format, []);
      const sourceBytes = src.bytes;
      // labelStepUnit: false — Gmsh's own STEP importer reinterprets a
      // correctly-labeled header and would undo this scale entirely (verified
      // against the live WASM); this intermediate file is meshing input only,
      // never shown to the user, so it stays at the OCCT-native "mm" label
      // while its geometry is still genuinely scaled. See exportBRep's doc
      // comment for the full write-up.
      const stepBytes = await this.docPipeline(uri).exportBRep(
        this.context.extensionPath,
        sourceBytes,
        src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
        "step",
        replayTail(ops, bakedThrough),
        unit,
        false
      );
      return { kind: "brep", stepBytes };
    }

    if (!stl) return undefined;
    const stlBytes = Buffer.from(stl, "base64");
    const factor = unitScaleFactor(unit);
    return { kind: "stl", stlBytes: factor === 1 ? stlBytes : scaleStlBytes(stlBytes, factor) };
  }

  /**
   * Reads the parts sidecar and shapes it per `input`'s kind: B-rep sources
   * pass `parts` straight through to `generateMesh`/`exportGeoUnrolled` (which
   * turn them into physical groups + per-part sizing fields); STL/mesh
   * sources can't get true physical groups (see `gmshPartsMap.ts`), so `parts`
   * is dropped ([]) and `options` instead gets `applyStlPartSizeOverride`'s
   * one-off sizing degrade for just this call — never persisted back to the
   * `.mesh.json` sidecar. `unit` (default `"mm"`, matching `resolveMeshInput`'s
   * default) applies `scaleMeshOptionsForUnit`/`scalePartsMeshSizeForUnit`
   * LAST, after the STL override above, so a single sized STL part's raw mm
   * `meshSize` is correctly carried into the target unit's numeric space too
   * — not just the B-rep per-part case.
   */
  private async resolveMeshPartsAndOptions(
    uri: vscode.Uri,
    input: MeshGenerationInput,
    options: MeshOptions,
    unit: DisplayUnit = "mm"
  ): Promise<{ parts: Part[]; options: MeshOptions }> {
    const rawParts = await readParts(uri);
    const { parts, options: sized } =
      input.kind === "brep" ? { parts: rawParts, options } : { parts: [], options: applyStlPartSizeOverride(options, rawParts) };
    const factor = unitScaleFactor(unit);
    return { parts: scalePartsMeshSizeForUnit(parts, factor), options: scaleMeshOptionsForUnit(sized, factor) };
  }

  /**
   * Prompts for a target format, an optional unit conversion, and a
   * destination, then writes the export. B-rep targets are written directly
   * via OCCT; mesh targets are serialized in the webview (which already holds
   * the triangulated Three.js model) and relayed back.
   */
  private async handleExport(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    pending: Map<string, PendingExport>,
    ops: EditOp[] = [],
    parts: Part[] = [],
    /**
     * Tier 0 Phase 1: how many leading ops of `ops` are already baked into
     * the file. The B-rep `getBytes` below replays the tail only.
     */
    bakedThrough = 0,
    /**
     * Tier 0 Phase 1: same-format B-rep pick handler. When present and the
     * user picks the source's own B-rep format, this runs INSTEAD of the
     * export flow (save-in-place needs session state — watermark, watcher
     * guard, backup flag — that lives in the caller's closure, not here).
     */
    onSaveInPlace?: (targetFormat: CadFormat) => Promise<void>
  ): Promise<void> {
    // Tier 0 Phase 1+3: a B-rep source may target its OWN format (STEP-from-STEP
    // save-in-place), as may an STL/OBJ/PLY mesh source (mesh save-in-place).
    // glTF/meshio/CAD-text sources keep the exclusion (no same-format writer).
    const targets = exportTargetsFor(
      route,
      route.strategy === "occt" || (route.strategy === "three" && MESH_SAVE_IN_PLACE_FORMATS.has(route.format))
    );
    if (targets.length === 0) return;

    const picked = await vscode.window.showQuickPick(
      targets.map((format) => ({
        label: EXPORT_LABEL[format],
        description: `.${EXPORT_EXTENSION[format]}`,
        format,
      })),
      { placeHolder: vscode.l10n.t("Export model as…") }
    );
    if (!picked) return;

    const targetFormat = picked.format;
    // Tier 0 Phase 1+3: same-format pick is a save-in-place, not an export —
    // a confirmed write back to the open document (temp sibling + rename,
    // one-deep .bak, bakedThrough watermark). Cross-format picks keep the
    // export flow below. Without a session callback (no open document owns
    // this call) it cannot run — refuse rather than silently exporting over
    // the source.
    if (
      targetFormat === route.format &&
      (BREP_FORMATS.has(targetFormat) || MESH_SAVE_IN_PLACE_FORMATS.has(targetFormat))
    ) {
      if (onSaveInPlace) {
        await onSaveInPlace(targetFormat);
      } else {
        post({ type: "error", message: "Saving in place needs an open document session." });
      }
      return;
    }
    // Every B-rep/mesh target this codebase can export to can now honestly
    // represent a converted unit — see UNIT_CONVERTIBLE_FORMATS' doc comment.
    const unit = UNIT_CONVERTIBLE_FORMATS.has(targetFormat) ? await this.pickExportUnit() : "mm";

    // Roadmap "Mesh-aware surface tessellation export": an STL from a B-rep
    // can be tessellated host-side at a tolerance tied to the downstream
    // cell size instead of the viewport's display density.
    if (targetFormat === "stl" && route.strategy === "occt") {
      const request = await this.pickMeshAwareTessellation(unit);
      if (request === null) return; // cancelled a required prompt
      if (request !== "viewport") {
        await this.exportMeshAwareStl(uri, route, post, replayTail(ops, bakedThrough), request, unit);
        return;
      }
    }

    await this.promptSaveAndWrite(uri, EXPORT_EXTENSION[targetFormat], EXPORT_LABEL[targetFormat], async (saveUri) => {
      if (isBRepExportTarget(targetFormat)) {
        // The edits stay in the sidecar, so they would be applied again on top of themselves.
        if (saveUri.fsPath === uri.fsPath) throw new Error(vscode.l10n.t("Choose another file name: this is the file you have open."));
        const scadWarnings: string[] = [];
        const src = await this.readOcctSource(uri, route.format, scadWarnings);
        for (const w of scadWarnings) post({ type: "status", text: w });
        const sourceBytes = src.bytes;
        return this.docPipeline(uri).exportBRep(
          this.context.extensionPath,
          sourceBytes,
          src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
          targetFormat,
          replayTail(ops, bakedThrough),
          unit,
          true,
          parts
        );
      }

      const requestId = `${Date.now()}-${Math.random()}`;
      const result = await new Promise<{ data: string; binary: boolean }>((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        post({ type: "exportMesh", requestId, format: targetFormat, unit });
      });
      return result.binary ? Buffer.from(result.data, "base64") : Buffer.from(result.data, "utf8");
    }, post);
  }

  /**
   * Real unit conversion on export — a geometric scale applied to the
   * exported file's coordinates, distinct from the webview's display-unit
   * selector (which only rescales what a number looks like, never geometry —
   * see `src/webview/units.ts`). Shown as its own quick-pick step after the
   * format is chosen, defaulting to `"mm"` (native, no conversion — the
   * codebase's one internal cascade unit) both as the first/pre-highlighted
   * item AND on Escape: this step is a nice-to-have on top of the primary
   * "export the model" action, so declining it must never cancel the export
   * itself the way declining the format pick does.
   */
  private async pickMeshAwareTessellation(
    unit: DisplayUnit
  ): Promise<"viewport" | { targetCellSize: number; chordalFraction: number } | null> {
    const mode = await vscode.window.showQuickPick(
      [
        { label: vscode.l10n.t("As displayed"), description: vscode.l10n.t("the viewport's tessellation"), value: "viewport" as const },
        {
          label: vscode.l10n.t("Mesh-aware…"),
          description: vscode.l10n.t("tolerance derived from a downstream cell size"),
          value: "meshAware" as const,
        },
      ],
      { placeHolder: vscode.l10n.t("STL tessellation…") }
    );
    // Optional step, like the unit pick: Escape keeps the viewport path.
    if (!mode || mode.value === "viewport") return "viewport";
    const positive = (v: string, max = Infinity) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 && n <= max
        ? null
        : max < Infinity
          ? vscode.l10n.t("Enter a positive number up to {0}.", max)
          : vscode.l10n.t("Enter a positive number.");
    };
    const size = await vscode.window.showInputBox({
      prompt: vscode.l10n.t("Downstream volume-mesh cell size ({0})", unit),
      placeHolder: vscode.l10n.t("e.g. 2"),
      validateInput: (v) => positive(v),
    });
    if (size === undefined) return null;
    const fraction = await vscode.window.showInputBox({
      prompt: vscode.l10n.t("Chordal error as a fraction of the cell size"),
      value: "0.1",
      validateInput: (v) => positive(v, 1),
    });
    if (fraction === undefined) return null;
    return { targetCellSize: Number(size), chordalFraction: Number(fraction) };
  }

  private async exportMeshAwareStl(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    request: { targetCellSize: number; chordalFraction: number },
    unit: DisplayUnit
  ): Promise<void> {
    const warnings: string[] = [];
    const src = await this.readOcctSource(uri, route.format, warnings);
    for (const w of warnings) post({ type: "status", text: w });
    const format = src.format as "step" | "iges" | "brep" | "csg";
    const pipeline = this.docPipeline(uri);
    try {
      const preview = await pipeline.exportTessellatedStl(this.context.extensionPath, src.bytes, format, ops, {
        ...request,
        unit,
        dryRun: true,
      });
      post({
        type: "status",
        text: `Mesh-aware STL: ${formatDisplayNumber(preview.triangleCount, vscode.env.language)} triangles at ${preview.requestedChordal.toPrecision(3)} ${unit} chordal tolerance`,
      });
    } catch (err) {
      post({ type: "error", message: (err as Error).message });
      return;
    }
    let summary = "";
    await this.promptSaveAndWrite(
      uri,
      "stl",
      "STL",
      async () => {
        const result = await pipeline.exportTessellatedStl(this.context.extensionPath, src.bytes, format, ops, { ...request, unit });
        const m = result.measured;
        summary = m
          ? ` — sampled chordal error max ${m.max.toPrecision(3)} ${unit} (p95 ${m.p95.toPrecision(3)}, ${m.samples} samples; requested ${result.requestedChordal.toPrecision(3)})`
          : "";
        for (const w of result.warnings) post({ type: "status", text: w });
        return result.stl ?? new Uint8Array();
      },
      post
    );
    if (summary) post({ type: "status", text: `Mesh-aware STL written${summary}` });
  }

  private async pickExportUnit(): Promise<DisplayUnit> {
    const unitLabel = (unit: DisplayUnit): string => {
      switch (unit) {
        case "mm": return vscode.l10n.t("Native (mm) — no conversion");
        case "cm": return vscode.l10n.t("Centimetres (cm)");
        case "m": return vscode.l10n.t("Metres (m)");
        case "in": return vscode.l10n.t("Inches (in)");
        case "ft": return vscode.l10n.t("Feet (ft)");
      }
    };
    const picked = await vscode.window.showQuickPick(
      DISPLAY_UNITS.map((unit) => ({ label: unitLabel(unit), unit })),
      { placeHolder: vscode.l10n.t("Export unit…") }
    );
    return picked?.unit ?? "mm";
  }

  /**
   * Layer filter for the drawing exports (roadmap "Layers, distinct from
   * Parts", second increment): "All layers" (the default — drawing exports
   * include every layer unless told otherwise), "Visible layers only" (the
   * explicit choice the item requires, so a hidden layer is never quietly
   * dropped), or one named layer. Returns `undefined` for unfiltered,
   * `null` when a mesh source picked a real filter (refused — the kernel only
   * filters B-rep). Escape declines this optional step and draws everything,
   * like `pickExportUnit`'s Escape, never cancels the export. Skipped
   * entirely (no pick at all) when the document has only the implicit,
   * member-less default layer — there is nothing to choose between.
   */
  private async pickLayersFilter(layers: Layer[], route: FileRoute): Promise<LayerDrawSubset[] | undefined | null> {
    const full = layersWithDefault(layers);
    const hasMembers = full.some((l) => l.volumes.length + l.surfaces.length + l.lines.length + l.points.length > 0);
    if (full.length <= 1 && !hasMembers) return undefined;
    type Choice = { label: string; description?: string; pick: "all" | "visible" | string };
    const choices: Choice[] = [
      { label: vscode.l10n.t("All layers"), description: vscode.l10n.t("draw every layer"), pick: "all" },
      { label: vscode.l10n.t("Visible layers only"), description: vscode.l10n.t("draw each currently-visible layer"), pick: "visible" },
      ...full.map((l): Choice => ({ label: l.name, description: l.id, pick: l.id })),
    ];
    const picked = await vscode.window.showQuickPick(choices, { placeHolder: vscode.l10n.t("Drawing layers…") });
    if (!picked || picked.pick === "all") return undefined;
    const names = picked.pick === "visible" ? full.filter((l) => l.visible).map((l) => l.id) : [picked.pick];
    if (route.strategy !== "occt") {
      void vscode.window.showErrorMessage(vscode.l10n.t("The layers filter in drawing exports is B-rep only in this version — mesh sources draw unfiltered."));
      return null;
    }
    const { subsets, warnings, unknownLayers } = resolveLayerDrawFilter(full, names);
    for (const unknown of unknownLayers) {
      void vscode.window.showWarningMessage(vscode.l10n.t("Unknown layer \"{0}\" — known: {1}. Skipped.", unknown.name, unknown.known));
    }
    if (unknownLayers.length === 0) for (const w of warnings) void vscode.window.showWarningMessage(w);
    if (subsets.length === 0) {
      void vscode.window.showErrorMessage(vscode.l10n.t("None of the picked layers matched — the drawing would be empty."));
      return null;
    }
    return subsets;
  }

  /**
   * Tier 0 Phase 1: the file's own declared unit as a `DisplayUnit`
   * (`"mm"` when the format carries no unit metadata or declares an
   * unrecognized one) — the same `detectStepLengthUnit`/
   * `detectIgesLengthUnit` text scan `handleBRep` already uses for the
   * display selector. Saving in place at the detected unit keeps the
   * declaration stable across the save (geometrically identical either way,
   * since a correctly-labelled header round-trips to the same real-world
   * size — but the file visibly changing INCH→mm would be a surprise).
   */
  private detectSourceDisplayUnit(bytes: Uint8Array, format: CadFormat): DisplayUnit {
    if (format !== "step" && format !== "iges") return "mm";
    const text = Buffer.from(bytes).toString("latin1");
    const declared = format === "step" ? detectStepLengthUnit(text) : detectIgesLengthUnit(text);
    return displayUnitFromUnitName(declared) ?? "mm";
  }

  /**
   * "Mesh → B-rep promotion" (roadmap item, closed), Phase 2 — the Mesh
   * Health panel's "Promote to B-rep…" button. Deliberately a ONE-SHOT
   * EXPORT (sew the mesh into a solid, write it as a brand-new STEP/IGES/
   * BREP file the user opens separately), not an in-place reclassification
   * of THIS document — see AGENTS.md's "Mesh → B-rep promotion" section for
   * why. Mirrors `handleExport`'s exact structure (format quick-pick over
   * the same `BREP_FORMATS`, the existing `pickExportUnit()`, the shared
   * `promptSaveAndWrite()` for the save dialog + write + status/error
   * posting) with a new `getBytes` callback calling
   * `this.pipeline.promoteMeshToBrep` instead of `exportBRep`. Known,
   * accepted simplification: `promptSaveAndWrite`'s own generic "Exported
   * to …" status message is reused as-is — a component that was skipped
   * (never closed) is NOT separately called out here in the interactive
   * flow, since the user already saw that in the Mesh Health panel's report
   * before clicking Promote; the MCP tool's `skippedComponents`/`warnings`
   * fields remain the authoritative, always-surfaced signal for headless
   * callers.
   */
  private async handlePromoteToBrep(uri: vscode.Uri, route: FileRoute, post: (msg: HostToWebview) => void, mergeFacets = false): Promise<void> {
    if (!hasPanelTriangles(route.format)) {
      post({
        type: "error",
        message:
          route.strategy === "three"
            ? displayOnlyMeshMessage(route.format, "Promote to B-rep")
            : "Promote to B-rep requires a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX).",
      });
      return;
    }

    const picked = await vscode.window.showQuickPick(
      [...BREP_FORMATS].map((format) => ({
        label: EXPORT_LABEL[format],
        description: `.${EXPORT_EXTENSION[format]}`,
        format: format as Extract<CadFormat, "step" | "iges" | "brep">,
      })),
      { placeHolder: vscode.l10n.t("Promote to B-rep as…") }
    );
    if (!picked) return;

    const unit = await this.pickExportUnit();

    await this.promptSaveAndWrite(
      uri,
      EXPORT_EXTENSION[picked.format],
      EXPORT_LABEL[picked.format],
      async (_saveUri) => {
        const { bytes: sourceBytes, format: meshFormat, external } = await this.readHostMesh(uri, route.format);
        const pipeline = this.docPipeline(uri);
        // The options argument is only passed when merging, so a plain promote is byte-identical to before.
        const result = mergeFacets
          ? await pipeline.promoteMeshToBrep(this.context.extensionPath, sourceBytes, meshFormat, picked.format, unit, external, { mergeFacets: validateMergeFacets(true) })
          : await pipeline.promoteMeshToBrep(this.context.extensionPath, sourceBytes, meshFormat, picked.format, unit, external);
        return result.bytes;
      },
      post
    );
  }

  /**
   * meshio++ 17.2.0's `fitCad` — the Mesh Health panel's **Fit to CAD…**
   * button, the *analytic* counterpart of `handlePromoteToBrep`: promotion
   * SEWS the triangles into a B-rep, this REPLACES them with exact faces
   * (planes/spheres/cylinders/cones/tori, fillets/blends/chamfers/threads,
   * freeform B-splines where nothing else fits). Same one-shot-export shape
   * (the source keeps its mesh identity) and same `COMPARABLE_MESH_FORMATS`
   * gate; it additionally needs a closed, CONSISTENTLY WOUND skin and the
   * FULL WASM artifact's OpenCASCADE (a mesh that fails to close throws
   * upstream's own error, naming the open edges — the Mesh Health report
   * already showed them). Deliberately always a STEP and no format/unit
   * quick-picks: `fitCad` writes AP214 and takes the mesh's own coordinates
   * as-is, so there is nothing to choose. Unlike `promptSaveAndWrite`'s
   * generic "Exported to …" status, the final message carries the fit's own
   * report — `valid` in particular is the one thing the user must not lose,
   * since an invalid solid is still written and must be stated as such.
   */
  private async handleFitMeshToCad(uri: vscode.Uri, route: FileRoute, post: (msg: HostToWebview) => void): Promise<void> {
    if (!hasPanelTriangles(route.format)) {
      post({
        type: "error",
        message:
          route.strategy === "three"
            ? displayOnlyMeshMessage(route.format, "Fit to CAD")
            : "Fit to CAD requires a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX).",
      });
      return;
    }

    // How hard to try: the default leaves a rough (optimizer or scan) skin mostly
    // faceted; refining the patches first is the measured fix. A dismissed pick writes nothing.
    const level = await vscode.window.showQuickPick(
      FIT_TO_CAD_LEVELS.map((l) => ({
        label:
          l.id === "default"
            ? vscode.l10n.t("Kernel defaults (CAD-made meshes)")
            : l.id === "refine"
              ? vscode.l10n.t("Refine the patches first (rough or organic skins)")
              : l.label,
        detail:
          l.id === "default"
            ? vscode.l10n.t("Segments by dihedral angle and fits every patch. Fast, and exact on a mesh tessellated from CAD; a rough or organic skin (an optimizer's, a scan's) mostly stays faceted.")
            : l.id === "refine"
              ? vscode.l10n.t("Moves patch boundaries onto the surfaces before fitting (refineSegmentation, tolerance 0.2 % of the diagonal). On a 22k-triangle optimized hook the faceted area fell from 95 % to 42 % in about three minutes; the solid may lie up to ~0.4 % of the diagonal from the skin.")
              : l.detail,
        level: l,
      })),
      { title: vscode.l10n.t("Fit to CAD"), placeHolder: vscode.l10n.t("How should the surface patches be fitted?") }
    );
    if (!level) return;

    const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    const saveUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}.step`),
      filters: { STEP: ["step"] },
    });
    if (!saveUri) return;

    try {
      this.assertMeshingJobActive();
      const mesh = await this.readHostMesh(uri, route.format);
      const result = await this.docPipeline(uri).fitMeshToCad(
        mesh.bytes,
        mesh.format,
        { ...level.level.options },
        await resolveGltfBuffersFor(uri, mesh.format, mesh.bytes, this.decodeGltf)
      );
      this.assertMeshingJobActive();
      await vscode.workspace.fs.writeFile(saveUri, result.stepBytes);

      const r = result.report;
      const summary =
        `${r.numFaces} faces (${r.numPlane} plane, ${r.numCylinder} cylinder, ${r.numSphere} sphere, ` +
        `${r.numCone} cone, ${r.numTorus} torus), volume ratio ${r.volumeRatio === null ? "n/a" : r.volumeRatio.toFixed(4)}, ` +
        `max deviation ${r.maxDeviation.toExponential(2)}`;
      if (r.valid) {
        post({ type: "status", text: `Fitted to CAD: ${summary} — saved to ${saveUri.fsPath}` });
      } else {
        post({
          type: "error",
          message: `The fitted solid failed OpenCASCADE's B-rep check (${summary}) — written to ${saveUri.fsPath}, but inspect it before relying on it.`,
        });
      }
    } catch (err) {
      post({ type: "error", message: `Fit to CAD failed: ${(err as Error).message}` });
    }
  }

  /**
   * Surface tools panel (meshio++ 17.23): `project_to_cad` and
   * `grow_prism_layers` over the OPEN document's STEP/IGES source. The host owns
   * the dialogs (project: the mesh to snap, then a save path; prism: a save
   * path); the kernel worker does the work on raw bytes, so pending edits are
   * NOT baked (the panel says so). Neither the CAD source nor the picked mesh is
   * written. Replies `surfaceToolResult` (label/value facts) or `surfaceToolError`.
   */
  private async handleSurfaceTool(
    uri: vscode.Uri,
    route: FileRoute,
    msg: Extract<WebviewToHost, { type: "surfaceToolRequest" }>,
    post: (msg: HostToWebview) => void
  ): Promise<void> {
    const fail = (message: string, cancelled = false): void => post({ type: "surfaceToolError", requestId: msg.requestId, tool: msg.tool, message, cancelled });
    if (route.format !== "step" && route.format !== "iges") {
      fail("Surface tools need a STEP or IGES source (they read its exact NURBS faces).");
      return;
    }
    const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    try {
      const cadBytes = await vscode.workspace.fs.readFile(uri);
      const pipeline = this.docPipeline(uri);
      const sig = (n: number): string => (Number.isFinite(n) ? Number(n.toPrecision(4)).toString() : "n/a");
      if (msg.tool === "projectToCad") {
        const picked = await vscode.window.showOpenDialog({
          canSelectMany: false,
          openLabel: "Project this mesh",
          title: "Mesh to snap onto this model (must carry cad:face — a mesh_cad_surface .msh / .vtk / .vtu)",
          filters: { "Surface mesh": ["msh", "vtk", "vtu"] },
        });
        if (!picked || picked.length === 0) return fail("Cancelled.", true);
        const meshUri = picked[0];
        const meshRoute = routeFile(meshUri.fsPath);
        if (!meshRoute || meshRoute.strategy !== "meshio") return fail("That file is not a meshio++-readable surface mesh.");
        const saveUri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}-projected.vtu`),
          filters: { "Surface mesh": ["vtu", "vtk", "msh"] },
        });
        if (!saveUri) return fail("Cancelled.", true);
        if (saveUri.fsPath === uri.fsPath || saveUri.fsPath === meshUri.fsPath) return fail("Choose a new file — neither input is overwritten.");
        const ext = saveUri.path.slice(saveUri.path.lastIndexOf(".")).toLowerCase();
        const meshBytes = await vscode.workspace.fs.readFile(meshUri);
        const options = msg.maxDistance > 0 ? { maxDistance: msg.maxDistance } : {};
        const result = await pipeline.projectMeshToCad(meshBytes, meshRoute.format, cadBytes, route.format, ext, options);
        await vscode.workspace.fs.writeFile(saveUri, result.outputBytes);
        const r = result.report;
        post({
          type: "surfaceToolResult",
          requestId: msg.requestId,
          tool: "projectToCad",
          written: saveUri.fsPath,
          rows: [
            ["Projected", String(r.numProjected)],
            ["On edges", `${r.numOnEdges} (${r.numOnCurves} on curves, ${r.numCorners} corners)`],
            ["Too far / failed", `${r.numTooFar} / ${r.numFailed}`],
            ["Outside trim", String(r.numOutsideTrim)],
            ["Max move", `${sig(r.maxMove)} mm`],
          ],
          warnings: r.warnings,
        });
        return;
      }
      const saveUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}-layers.vtu`),
        filters: { "Layered mesh": ["vtu", "vtk", "msh"] },
      });
      if (!saveUri) return fail("Cancelled.", true);
      if (saveUri.fsPath === uri.fsPath) return fail("Choose a new file — the CAD source is never overwritten.");
      const ext = saveUri.path.slice(saveUri.path.lastIndexOf(".")).toLowerCase();
      const result = await pipeline.growPrismLayersModel(
        { kind: "cad", bytes: cadBytes, meshioFormat: route.format, targetSize: msg.targetSize },
        ext,
        { firstHeight: msg.firstHeight, numLayers: msg.numLayers, growth: msg.growth, reverse: msg.reverse || undefined }
      );
      await vscode.workspace.fs.writeFile(saveUri, result.outputBytes);
      const r = result.report;
      post({
        type: "surfaceToolResult",
        requestId: msg.requestId,
        tool: "prismLayers",
        written: saveUri.fsPath,
        rows: [
          ["Wedges", `${r.numWedges} over ${result.numSurfaceTriangles} surface triangles`],
          ["Shrunk / collapsed", `${r.numShrunk} / ${r.numCollapsed}`],
          ["Thickness", `${sig(r.minThickness)}–${sig(r.maxThickness)} mm of ${sig(r.plannedThickness)} planned`],
          ["Min scaled Jacobian", sig(r.minScaledJacobian)],
          ["Cap closed", r.capClosed ? "yes" : "no"],
        ],
        warnings: r.warnings,
      });
    } catch (err) {
      fail((err as Error).message);
    }
  }

  /** Repair panel: reads the source's bytes exactly as Mesh Health / Repair (robust) do, or reports why it cannot. */
  private async readRepairSourceBytes(
    uri: vscode.Uri,
    route: FileRoute
  ): Promise<{ bytes: Uint8Array; format: MeshParseFormat; external: GltfExternalBuffers | undefined }> {
    if (!COMPARABLE_MESH_FORMATS.has(route.format)) {
      throw new Error(
        route.strategy === "three"
          ? displayOnlyMeshMessage(route.format, "Repair")
          : "Repair needs a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX)."
      );
    }
    const format = route.format as MeshParseFormat;
    const bytes = await vscode.workspace.fs.readFile(uri);
    return { bytes, format, external: await resolveGltfBuffersFor(uri, format, bytes, this.decodeGltf) };
  }

  /** Repair panel: read-only meshio++ `diagnose` of the open mesh. */
  private async handleMeshDiagnose(uri: vscode.Uri, route: FileRoute, requestId: string, post: (msg: HostToWebview) => void): Promise<void> {
    try {
      const src = await this.readRepairSourceBytes(uri, route);
      const diagnosis = await this.docPipeline(uri).diagnoseMeshSurface(this.context.extensionPath, src.bytes, src.format, src.external);
      post({ type: "meshDiagnoseResult", requestId, diagnosis });
    } catch (err) {
      post({ type: "meshDiagnoseError", requestId, message: (err as Error).message });
    }
  }

  /**
   * Repair panel: meshio++ repair ladder, saved as a NEW STL. The save dialog
   * comes first (a dismissed dialog runs nothing), the source is never
   * overwritten, and the before/after diagnosis goes back to the panel so the
   * result is stated, not assumed.
   */
  private async handleMeshRepair(
    uri: vscode.Uri,
    route: FileRoute,
    requestId: string,
    options: MeshRepairOptions | undefined,
    post: (msg: HostToWebview) => void
  ): Promise<void> {
    try {
      const src = await this.readRepairSourceBytes(uri, route);
      const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
      const saveUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}-repaired.stl`),
        filters: { STL: ["stl"] },
      });
      if (!saveUri) {
        post({ type: "meshRepairCancelled", requestId });
        return;
      }
      if (saveUri.fsPath === uri.fsPath) throw new Error("Choose a new file — repair never overwrites the mesh you have open.");
      this.assertMeshingJobActive();
      const { stlBytes, ...report } = await this.docPipeline(uri).repairMeshSurface(
        this.context.extensionPath,
        src.bytes,
        src.format,
        src.external,
        sanitizeMeshRepairOptions(options)
      );
      this.assertMeshingJobActive();
      await vscode.workspace.fs.writeFile(saveUri, stlBytes);
      post({ type: "meshRepairResult", requestId, result: { ...report, savedTo: saveUri.fsPath } });
    } catch (err) {
      post({ type: "meshRepairError", requestId, message: (err as Error).message });
    }
  }

  /**
   * B-rep Health panel's **Rebuild valid solid…** button (roadmap "B-rep
   * repair by refit"): one-shot export of the edited B-rep as a NEW valid
   * STEP via tessellation -> fTetWild skin heal -> meshio++ fitCad. The host
   * owns the save dialog; the source is never overwritten, and the final
   * message carries fitCad's own validity/deviation facts so an invalid or
   * mostly faceted result is stated plainly.
   */
  private async handleRebuildBrep(uri: vscode.Uri, route: FileRoute, post: (msg: HostToWebview) => void, ops: EditOp[]): Promise<void> {
    if (route.strategy !== "occt") {
      post({ type: "error", message: "Rebuild valid solid needs a B-rep source (STEP/IGES/BREP/CSG/SCAD)." });
      return;
    }
    const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    const saveUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}-rebuilt.step`),
      filters: { STEP: ["step"] },
    });
    if (!saveUri) return;
    if (saveUri.fsPath === uri.fsPath) {
      post({ type: "error", message: "Choose a new file — rebuild never overwrites the CAD source." });
      return;
    }
    try {
      this.assertMeshingJobActive();
      const scadWarnings: string[] = [];
      const src = await this.readOcctSource(uri, route.format, scadWarnings);
      for (const w of scadWarnings) post({ type: "status", text: w });
      const result = await this.docPipeline(uri).rebuildBrepFromSurface(
        this.context.extensionPath,
        src.bytes,
        src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
        ops,
        {}
      );
      this.assertMeshingJobActive();
      await vscode.workspace.fs.writeFile(saveUri, result.stepBytes);
      const r = result.report;
      const summary =
        `${r.fit.numFaces} faces (${r.fit.numFacetedFaces} faceted), ` +
        `volume ratio ${r.fit.volumeRatio === null ? "n/a" : r.fit.volumeRatio.toFixed(4)}, ` +
        `max deviation ${r.fit.maxDeviation.toExponential(2)}, ${r.rebuilt.valid ? "valid" : "invalid"}`;
      if (r.fit.valid && r.rebuilt.valid) {
        post({ type: "status", text: `Rebuilt solid: ${summary} — saved to ${saveUri.fsPath}` });
      } else {
        post({
          type: "error",
          message: `The rebuilt solid failed OpenCASCADE's B-rep check (${summary}) — written to ${saveUri.fsPath}, but inspect it before relying on it.`,
        });
      }
    } catch (err) {
      post({ type: "error", message: `Rebuild solid failed: ${(err as Error).message}` });
    }
  }

  /**
   * "Robust volumetric meshing from a skin mesh", Phase 3 (roadmap item,
   * closed) — the Mesh Health panel's **Repair (robust)** button. Writes a
   * NEW watertight STL file at a save-dialog-chosen path by tetrahedralizing
   * the source mesh with fTetWild and taking the resulting volume mesh's own
   * boundary — watertight/manifold by construction regardless of how broken
   * the input was, closing the exact gap `check_mesh_health`'s report
   * surfaces and `promote_mesh_to_brep` then fails on. Mirrors
   * `handlePromoteToBrep`'s structure but simpler — always an STL, no
   * format/unit quick-picks — and the natural next step is re-running Check
   * Healability / Promote to B-rep on the repaired output (not automated
   * here; the user reviews the repair first, same "review before acting on
   * it" precedent every other Mesh Health action follows).
   */
  private async handleRepairMesh(uri: vscode.Uri, route: FileRoute, post: (msg: HostToWebview) => void): Promise<void> {
    if (!hasPanelTriangles(route.format)) {
      post({
        type: "error",
        message:
          route.strategy === "three"
            ? displayOnlyMeshMessage(route.format, "Repair (robust)")
            : "Repair (robust) requires a host-parseable mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX).",
      });
      return;
    }

    await this.promptSaveAndWrite(
      uri,
      "stl",
      "STL",
      async (_saveUri) => {
        const mesh = await this.readHostMesh(uri, route.format);
        const result = await this.docPipeline(uri).repairMesh(
          this.context.extensionPath,
          mesh.bytes,
          mesh.format,
          mesh.external,
          await readMeshOptions(uri)
        );
        return result.stlBytes;
      },
      post
    );
  }

  /**
   * Primitives panel (Tier 1 "Primitive-recognition panel") — the interactive
   * half of `decompose_to_primitives`. Deliberately a ONE-SHOT EXPORT
   * (recognize each solid, emit parametric creation ops, write them as a
   * brand-new STEP/IGES/BREP file the user opens separately), not an in-place
   * reclassification of THIS document — the same export model
   * `handlePromoteToBrep` follows, and `decompose_to_primitives`' own
   * headless contract. Mirrors `handlePromoteToBrep`'s exact structure
   * (format quick-pick over the same `BREP_FORMATS`, the existing
   * `pickExportUnit()`, the shared `promptSaveAndWrite()`) with the emission
   * (`emitPrimitiveOps`, same call shape `decomposeToPrimitivesTool` uses
   * headless, including collision-renaming against the document's own
   * variables) computed fresh here rather than trusting a client snapshot.
   * A document with zero recognized solids posts an explanatory error rather
   * than writing an empty file.
   */
  private async handleDecomposeExport(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    variables: ParamVariable[]
  ): Promise<void> {
    if (route.strategy !== "occt") {
      post({ type: "error", message: "Primitive export needs a B-rep source; mesh sources have no analytic surfaces to classify." });
      return;
    }
    const picked = await vscode.window.showQuickPick(
      [...BREP_FORMATS].map((format) => ({
        label: EXPORT_LABEL[format],
        description: `.${EXPORT_EXTENSION[format]}`,
        format: format as Extract<CadFormat, "step" | "iges" | "brep">,
      })),
      { placeHolder: vscode.l10n.t("Export recognized primitives as…") }
    );
    if (!picked) return;

    const unit = await this.pickExportUnit();

    await this.promptSaveAndWrite(
      uri,
      EXPORT_EXTENSION[picked.format],
      EXPORT_LABEL[picked.format],
      async (_saveUri) => {
        const scadWarnings: string[] = [];
        const src = await this.readOcctSource(uri, route.format, scadWarnings);
        for (const w of scadWarnings) post({ type: "status", text: w });
        const report = await this.docPipeline(uri).recognizePrimitives(
          this.context.extensionPath,
          src.bytes,
          src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
          ops
        );
        const emission = emitPrimitiveOps(report, {
          existingVariableNames: variables.map((v) => v.name),
        });
        if (emission.ops.length === 0) {
          throw new Error("No primitives recognized — nothing to export.");
        }
        const build = await this.docPipeline(uri).buildPrimitivesFile(
          this.context.extensionPath,
          emission.ops,
          picked.format,
          unit
        );
        for (const w of [...emission.warnings, ...build.warnings]) post({ type: "status", text: w });
        return build.bytes;
      },
      post
    );
  }

  /**
   * Primitives panel, Save-macro variant — the same emission as
   * `handleDecomposeExport`, saved as a reusable parameterized macro into
   * this document's folder `cad-preview-macros.json` (the same file
   * `macroSaveCurrent` and the MCP `save_parametric_script` tool write, so a
   * macro recorded here is directly runnable by an agent and vice versa)
   * instead of a B-rep file. The emitted script is dry-compiled against its
   * own declared defaults before saving (the `save_parametric_script`
   * precedent) so a broken macro never enters the library silently.
   */
  private async handleDecomposeSaveMacro(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    variables: ParamVariable[]
  ): Promise<void> {
    try {
      if (route.strategy !== "occt") {
        throw new Error("Primitive macros need a B-rep source; mesh sources have no analytic surfaces to classify.");
      }
      const scadWarnings: string[] = [];
      const src = await this.readOcctSource(uri, route.format, scadWarnings);
      for (const w of scadWarnings) post({ type: "status", text: w });
      const report = await this.docPipeline(uri).recognizePrimitives(
        this.context.extensionPath,
        src.bytes,
        src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
        ops
      );
      const emission = emitPrimitiveOps(report, {
        existingVariableNames: variables.map((v) => v.name),
      });
      if (emission.ops.length === 0) {
        throw new Error("No primitives recognized — nothing to save.");
      }
      const name = await vscode.window.showInputBox({
        title: vscode.l10n.t("Save primitives as macro"),
        prompt: vscode.l10n.t(
          "Name for this macro ({0}, {1})",
          selectPlural(emission.ops.length, { one: vscode.l10n.t("1 op"), other: vscode.l10n.t("{0} ops", emission.ops.length) }, vscode.env.language),
          selectPlural(emission.variables.length, { one: vscode.l10n.t("1 variable"), other: vscode.l10n.t("{0} variables", emission.variables.length) }, vscode.env.language)
        ),
        placeHolder: "recognized-primitives",
        validateInput: (v) => (v.trim() === "" ? vscode.l10n.t("A name is required") : null),
      });
      if (name === undefined) return; // dismissed — a quiet no-op
      const trimmed = name.trim();
      const scriptDoc: Record<string, unknown> = {
        variables: emission.variables,
        steps: emission.ops.map((op) => ({ op })),
      };
      const probe = compileParametricScript(scriptDoc, {});
      if (probe.ops.length === 0) throw new Error(`Refusing to save "${trimmed}": the emitted script compiled to no ops.`);
      const libraryPath = macroLibraryPath(uri);
      const library = parseScriptLibraryJson(await readTextFile(libraryPath));
      const existed = Object.prototype.hasOwnProperty.call(library, trimmed);
      library[trimmed] = { name: trimmed, script: scriptDoc };
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(libraryPath),
        Buffer.from(serializeScriptLibraryJson(library), "utf8")
      );
      await this.sendMacros(uri, post);
      post({ type: "status", text: `Saved macro "${trimmed}"${existed ? " (replaced existing)." : "."}` });
    } catch (err) {
      post({ type: "error", message: (err as Error).message });
    }
  }

  /**
   * Mesh-operations panel (roadmap Tier 1 "Mesh-operations panel for meshio
   * sources") — runs one validated meshio++ operation over the current
   * meshio++-imported source and writes the result to a NEW file at a
   * save-dialog-chosen path (the export model, like `transform_mesh`'s
   * `outputPath` — the source is never modified). Mirrors `handleRepairMesh`'s
   * structure via the shared `promptSaveAndWrite`, but keeps the source's own
   * extension (including the compound `.post.msh`) so the output stays in the
   * same format family the user opened. Returns the per-step report for the
   * `meshioOpsResult` post, or `null` when the save dialog was dismissed (a
   * quiet no-op, never an error). A step that cannot run is reported and
   * skipped by `runMeshioOps` itself, never silent — those warnings surface
   * both in the result post and as status lines.
   */
  private async handleMeshioOps(
    uri: vscode.Uri,
    route: FileRoute,
    ops: import("./meshioOps").MeshioOpSpec[],
    post: (msg: HostToWebview) => void
  ): Promise<{ steps: Array<{ op: string; applied: boolean; detail: string }>; warnings: string[] } | null> {
    const extKey = matchExtension(uri.fsPath) ?? route.format;
    // The save-dialog filter takes a bare extension; the compound GiD key
    // (`post.msh`) is not one — fall back to the route format there.
    const ext = extKey.includes(".") ? route.format : extKey;
    let report: { steps: Array<{ op: string; applied: boolean; detail: string }>; warnings: string[] } | null = null;
    await this.promptSaveAndWrite(
      uri,
      ext,
      `${route.format.toUpperCase()} Mesh`,
      async (_saveUri) => {
        const basename = uri.path.slice(uri.path.lastIndexOf("/") + 1);
        const sourceBytes = await vscode.workspace.fs.readFile(uri);
        const companions = await resolveMeshioCompanionsFor(uri, basename, route.format, sourceBytes);
        const result = await this.docPipeline(uri).runMeshioOps(
          sourceBytes,
          route.format,
          ops as Parameters<typeof this.pipeline.runMeshioOps>[2],
          ext,
          basename,
          companions
        );
        report = { steps: result.steps, warnings: result.warnings };
        for (const step of result.steps) {
          post({ type: "status", text: `Mesh op ${step.op}: ${step.applied ? step.detail : `skipped — ${step.detail}`}` });
        }
        for (const warning of result.warnings) post({ type: "status", text: warning });
        return result.bytes;
      },
      post
    );
    return report;
  }

  /**
   * Builds the `CompareSource` a drawing export needs for any supported route:
   * B-rep (edits replayed), native mesh (raw bytes), or meshio++/3MF (their
   * extracted boundary surface, with pending mesh edits baked). Warnings from
   * source resolution are posted on the status line.
   */
  private async resolveDrawingCompareSource(
    uri: vscode.Uri,
    route: FileRoute,
    ops: EditOp[],
    bakedThrough: number,
    post: (msg: HostToWebview) => void
  ): Promise<CompareSource> {
    if (route.strategy === "occt") {
      const scadWarnings: string[] = [];
      const src = await this.readOcctSource(uri, route.format, scadWarnings);
      for (const w of scadWarnings) post({ type: "status", text: w });
      return { kind: "brep", bytes: src.bytes, format: src.format as Extract<CadFormat, "step" | "iges" | "brep" | "csg">, ops: replayTail(ops, bakedThrough) };
    }
    if (isMeshioBoundaryRoute(route)) {
      const pipeline = this.docPipeline(uri);
      const basename = uri.path.slice(uri.path.lastIndexOf("/") + 1);
      const warnings: string[] = [];
      const input = await resolveMeshSourceInput(
        route,
        uri.fsPath,
        replayTail(ops, bakedThrough),
        {
          readBytes: async () => vscode.workspace.fs.readFile(uri),
          resolveGltfBuffers: (bytes) => resolveGltfBuffersFor(uri, route.format, bytes, this.decodeGltf),
          resolveMeshioCompanions: (bytes) => resolveMeshioCompanionsFor(uri, basename, route.format, bytes),
          convertToStlBoundary: (bytes, format, name, companions) => pipeline.convertToStlBoundary(bytes, format, name, companions),
          convertFoamCaseToStlBoundary: (markerPath) => pipeline.convertFoamCaseToStlBoundary(markerPath),
          bakeEdits: (bytes, format, tail, external) => pipeline.bakeMeshEdits(bytes, format, tail, "stl", external),
        },
        warnings
      );
      warnings.push(`${route.format} source drawn from its meshio++ boundary surface (surface-derived; pending mesh edits baked).`);
      for (const w of warnings) post({ type: "status", text: w });
      if (input.kind !== "stl") throw new Error("No drawing geometry available for this source.");
      return { kind: "stl", bytes: input.stlBytes };
    }
    const scadWarnings: string[] = [];
    const src = await this.readOcctSource(uri, route.format, scadWarnings);
    for (const w of scadWarnings) post({ type: "status", text: w });
    const bytes = src.bytes;
    return route.format === "gltf"
      ? { kind: "gltf", bytes, externalBuffers: await resolveGltfBuffersFor(uri, route.format, bytes, this.decodeGltf) }
      : { kind: route.format as MeshParseFormat, bytes };
  }

  /**
   * "SVG silhouette export" (roadmap item, closed) — File ▸ Export Silhouette
   * SVG… and the `cad-preview.exportSvg` command.
   *
   * Mirrors `handlePromoteToBrep`'s structure (quick-picks, then the shared
   * `promptSaveAndWrite`), with one addition: a view quick-pick whose first
   * entry is **Current view**, taken from `currentViewState` — the same
   * `viewChanged`-tracked state the `.view.json` sidecar already persists, so
   * "draw it the way I'm looking at it" needs no new protocol message at all.
   *
   * Escape on the VIEW pick cancels the export (it's the primary choice),
   * unlike `pickExportUnit`'s Escape, which deliberately falls through to mm
   * rather than cancelling.
   *
   * Deliberately NOT folded into `handleExport`/`CadFormat`: an `"svg"` format
   * member would ripple through `EXPORT_EXTENSION`/`EXPORT_LABEL`/
   * `exportTargetsFor`/`fileRouter.ts` and — worst — into `package.json`'s
   * `customEditors.selector`, which would make VS Code try to OPEN `.svg`
   * files in the 3D viewer, colliding head-on with Import SVG…. `handleScreenshot`
   * is the established precedent for an output format that isn't a `CadFormat`.
   */
  private async handleExportSvg(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    viewState: ViewState | undefined,
    format: "svg" | "dxf" = "svg",
    annotations: Annotation[] = [],
    layers: Layer[] = [],
    /** Produce a technical DRAWING (hidden-line removal) rather than an
     * outline. Shares this whole view/unit/save flow deliberately — the only
     * difference is what the pipeline draws. */
    hiddenLines = false,
    /** Tier 0: leading baked-op count — the brep `CompareSource` replays the tail. */
    bakedThrough = 0
  ): Promise<void> {
    if (route.strategy !== "occt" && !COMPARABLE_MESH_FORMATS.has(route.format) && !isMeshioBoundaryRoute(route)) {
      const label = format.toUpperCase();
      post({
        type: "error",
        message:
          route.strategy === "three"
            ? displayOnlyMeshMessage(route.format, `a ${label} silhouette export`)
            : `Silhouette ${label} export requires a STEP/IGES/BREP/CSG/SCAD, host-parseable mesh, meshio++ or 3MF source.`,
      });
      return;
    }

    type ViewChoice = { label: string; description?: string; direction: [number, number, number]; up?: [number, number, number] };
    const choices: ViewChoice[] = [];
    const svgViewLabel = (key: string): string => {
      switch (key.toUpperCase()) {
        case "FRONT": return vscode.l10n.t("Front");
        case "BACK": return vscode.l10n.t("Back");
        case "TOP": return vscode.l10n.t("Top");
        case "BOTTOM": return vscode.l10n.t("Bottom");
        case "RIGHT": return vscode.l10n.t("Right");
        case "LEFT": return vscode.l10n.t("Left");
        case "ISO": return vscode.l10n.t("Isometric");
        default: return key.charAt(0) + key.slice(1).toLowerCase();
      }
    };
    if (viewState) {
      choices.push({
        label: vscode.l10n.t("Current view"),
        description: vscode.l10n.t("as shown in the 3D view"),
        direction: viewState.viewDirection,
        up: viewState.cameraUp,
      });
    }
    for (const [name, view] of Object.entries(SVG_VIEWS)) {
      choices.push({ label: svgViewLabel(name), description: `[${view.direction.join(", ")}]`, ...view });
    }

    const picked = await vscode.window.showQuickPick(choices, { placeHolder: vscode.l10n.t("Silhouette view…") });
    if (!picked) return; // the primary choice — Escape cancels the export

    const layerFilter = await this.pickLayersFilter(layers, route);
    if (layerFilter === null) return; // mesh source + explicit filter choice is refused inside
    const unit = await this.pickExportUnit();
    const ext = format;
    const filterLabel = format === "dxf" ? "DXF Drawing" : "SVG Drawing";

    await this.promptSaveAndWrite(
      uri,
      ext,
      filterLabel,
      async () => {
        const source = await this.resolveDrawingCompareSource(uri, route, ops, bakedThrough, post);
        const result = await this.docPipeline(uri).exportSvgSilhouette(this.context.extensionPath, source, {
          direction: picked.direction,
          up: picked.up,
          unit,
          title: `${uri.path.slice(uri.path.lastIndexOf("/") + 1)} — ${picked.label}`,
          format,
          annotations,
          hiddenLines,
          ...(layerFilter ? { layerFilter } : {}),
        });
        for (const warning of result.warnings) post({ type: "status", text: warning });
        const content = format === "dxf" ? (result.dxf ?? result.svg) : result.svg;
        return Buffer.from(content, "utf8");
      },
      post
    );
  }

  /**
   * File ▸ Export Drawing Sheet… and `cad-preview.exportSheet` (roadmap
   * "Multi-view sheet layout"): front/top/right/iso on one sheet with a title
   * block, first-angle projection.
   *
   * Same structure as {@link handleExportSvg}, with a format and a paper pick
   * in place of the view pick, and deliberately NO unit pick: a sheet's scale
   * is a real drawn-to-actual ratio, which a coordinate conversion would
   * silently falsify. Escape on either pick cancels.
   */
  private async handleExportSheet(
    uri: vscode.Uri,
    route: FileRoute,
    post: (msg: HostToWebview) => void,
    ops: EditOp[],
    annotations: Annotation[],
    layers: Layer[],
    bakedThrough: number,
    selectedFaces: string[]
  ): Promise<void> {
    if (route.strategy !== "occt" && !COMPARABLE_MESH_FORMATS.has(route.format) && !isMeshioBoundaryRoute(route)) {
      post({
        type: "error",
        message:
          route.strategy === "three"
            ? displayOnlyMeshMessage(route.format, "a drawing sheet export")
            : "Drawing sheet export requires a STEP/IGES/BREP/CSG/SCAD, host-parseable mesh, meshio++ or 3MF source.",
      });
      return;
    }

    const name = uri.path.slice(uri.path.lastIndexOf("/") + 1);
    const libraryPath = sheetTemplateLibraryPath(uri);
    const mergedTemplates = async () => {
      const bundled = parseSheetTemplatesJson(await readTextFile(bundledSheetTemplatesPath(this.context.extensionPath)));
      const user = parseSheetTemplatesJson(await readTextFile(libraryPath));
      const { merged } = mergeSheetTemplates(bundled, user);
      return Object.values(merged).map((t) => ({ ...t, readOnly: !(t.name in user) }));
    };
    // Roadmap "Drawing-sheet settings and reusable templates": one form for
    // every setting, resolved by the SAME `resolveSheetSettings` the
    // export_drawing_sheet MCP tool uses — identical settings, identical sheet.
    const input = await showDrawingSheetForm({
      defaultTitle: name,
      initial: this.lastSheetSettings,
      templates: mergedTemplates,
      layers: layers.map((l) => ({ id: l.id, name: l.name })),
      ...(route.strategy === "occt" && selectedFaces.length > 0 ? { selectedFaces } : {}),
      ...(route.strategy === "occt" ? { explodedViews: (await readPartsFile(uri)).explodedViews.map((v) => ({ name: v.name, steps: v.steps.length })) } : {}),
      pickHatchFile: async () => {
        const [picked] = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { [vscode.l10n.t("Hatch patterns")]: ["pat", "PAT"] } })) ?? [];
        if (!picked) return undefined;
        const { patterns, skipped } = parsePatFile(await readHatchFile(uri.fsPath, picked.fsPath));
        return { file: picked.fsPath, names: [...patterns.values()].map((p) => p.name), skipped };
      },
      saveTemplate: async (settings) => {
        const templateName = (await vscode.window.showInputBox({ prompt: vscode.l10n.t("Template name"), placeHolder: vscode.l10n.t("e.g. company-a3") }))?.trim();
        if (!templateName) return undefined;
        const library = parseSheetTemplatesJson(await readTextFile(libraryPath));
        library[templateName] = { ...settings, name: templateName };
        await vscode.workspace.fs.writeFile(vscode.Uri.file(libraryPath), Buffer.from(serializeSheetTemplatesJson(library), "utf8"));
        return templateName;
      },
    });
    if (!input) return;
    this.lastSheetSettings = input;
    let settings: ResolvedSheetSettings;
    try {
      settings = resolveSheetSettings(input, undefined, { title: name });
    } catch (err) {
      post({ type: "error", message: (err as Error).message });
      return;
    }
    for (const w of settings.warnings) post({ type: "status", text: w });
    const format = settings.format;
    // Layers checkboxes resolve against this session's layers (roadmap
    // "Layers, distinct from Parts", second increment) — the same
    // `resolveLayerDrawFilter` the MCP tool uses, so both paths agree.
    let sheetLayerFilter: LayerDrawSubset[] | undefined;
    if (settings.layers !== undefined) {
      const resolved = resolveLayerDrawFilter(layers, settings.layers);
      for (const w of resolved.warnings) post({ type: "status", text: w });
      if (resolved.subsets.length === 0) {
        post({ type: "error", message: "None of the checked layers matched — the sheet would be empty." });
        return;
      }
      if (route.strategy !== "occt") {
        post({ type: "error", message: "The layers filter in drawing exports is B-rep only in this version — mesh sources draw unfiltered." });
        return;
      }
      sheetLayerFilter = resolved.subsets;
    }
    await this.promptSaveAndWrite(
      uri,
      format,
      format === "dxf" ? "DXF Drawing" : format === "pdf" ? "PDF Drawing" : "SVG Drawing",
      async () => {
        const source = await this.resolveDrawingCompareSource(uri, route, ops, bakedThrough, post);
        const hatchText = settings.hatchPatterns ? await readHatchFile(uri.fsPath, settings.hatchPatterns.file) : undefined;
        const stored = needsParts(settings) ? await readPartsFile(uri) : undefined;
        const fromParts = sheetPartOptions(settings, stored?.parts ?? [], source.kind === "brep", hatchText, stored?.explodedViews);
        for (const w of fromParts.warnings) post({ type: "status", text: w });
        const result = await this.docPipeline(uri).exportDrawingSheet(this.context.extensionPath, source, {
          ...sheetExportOptions(settings, fromParts, sheetLayerFilter),
          annotations,
          date: new Date().toISOString().slice(0, 10),
        });
        for (const warning of result.warnings) post({ type: "status", text: warning });
        post({ type: "status", text: `Drawing sheet: ${result.views.length} views at ${result.scaleLabel}` });
        return Buffer.from(result.content, "utf8");
      },
      post
    );
  }

  /**
   * Saves the current 3D view as a PNG. Mirrors `handleExport`'s mesh-target
   * branch exactly (a `screenshotRequest`/`screenshotResult` round trip
   * through the same `pending` map), minus the format `showQuickPick` — the
   * format is always PNG.
   */
  /**
   * "Report issue…": opens the redacted draft in an untitled editor tab for
   * review, then — only on an explicit click — hands the prefilled URL to the
   * browser. Nothing is sent automatically and model bytes are never attached.
   */
  private async reportIssue(
    modelPath: string,
    ops: EditOp[],
    outcomes: import("./editOps").OpOutcome[],
    error?: string,
    opIndex?: number
  ): Promise<void> {
    // A ⚠ row names its op; the File menu / command takes the first op that did not apply.
    const failed = opIndex !== undefined
      ? outcomes.find((o) => o.index === opIndex)
      : outcomes.find((o) => !o.applied && !o.suppressed);
    const pkg = this.context.extension.packageJSON as { version?: string; dependencies?: Record<string, string>; repository?: { url?: string } };
    const kernels: Record<string, string> = {};
    for (const k of ["opencascade.js", "@loumalouomega/gmsh-wasm", "@meshioplusplus/wasm", "float-tetwild-wasm", "@loumalouomega/mmg-wasm", "@loumalouomega/openscad-wasm", "manifold-3d"]) {
      if (pkg.dependencies?.[k]) kernels[k] = pkg.dependencies[k];
    }
    const draft = buildIssueDraft({
      modelPath,
      op: failed ? ops[failed.index] : undefined,
      outcome: failed,
      error,
      env: { extensionVersion: pkg.version ?? "unknown", vscodeVersion: vscode.version, platform: `${process.platform} ${process.arch}`, kernels },
      scrub: [os.homedir(), path.dirname(modelPath), ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)],
    });
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: `# ${draft.title}\n\n${draft.body}\n` });
    await vscode.window.showTextDocument(doc, { preview: false });
    const openOnGitHub = vscode.l10n.t("Open on GitHub");
    const pick = await vscode.window.showInformationMessage(vscode.l10n.t("Review the draft, then open it as a GitHub issue? Nothing is sent until you do."), openOnGitHub);
    if (pick === openOnGitHub) {
      const edited = doc.getText().replace(/^# .*\n\n/, "");
      const url = issueUrl(pkg.repository?.url ?? "https://github.com/loumalouomega/CAD-Preview", { title: draft.title, body: edited });
      if (CadPreviewProvider.testOpenExternalStub) CadPreviewProvider.testOpenExternalStub(url);
      else await vscode.env.openExternal(vscode.Uri.parse(url));
    }
  }

  /** Test seam (ExtensionMode.Test only, installed through `extension.ts`): captures the issue URL instead of opening a browser. */
  static testOpenExternalStub: ((url: string) => void) | undefined;

  private async handleScreenshot(
    uri: vscode.Uri,
    post: (msg: HostToWebview) => void,
    pending: Map<string, PendingExport>
  ): Promise<void> {
    await this.promptSaveAndWrite(
      uri,
      "png",
      "PNG Image",
      async () => {
        const requestId = `${Date.now()}-${Math.random()}`;
        const result = await new Promise<{ data: string; binary: boolean }>((resolve, reject) => {
          pending.set(requestId, { resolve, reject });
          post({ type: "screenshotRequest", requestId });
        });
        return Buffer.from(result.data, "base64");
      },
      post
    );
  }

  /**
   * The FE-mesh export pipeline, shared by the webview's Export button (the
   * `meshingExport` message) and the `cad-preview.exportMesh` command.
   *
   * Extracted so the command is not a second copy of the
   * generate → `via` dispatch → `promptSaveAndWrite` chain. `stl` is the
   * webview-serialized geometry, needed ONLY for mesh-format sources: for a
   * B-rep source `resolveMeshInput` re-exports the live OCCT shape itself and
   * ignores this argument entirely, which is what lets the command call in with
   * `undefined`.
   */
  private async runMeshExport(
    uri: vscode.Uri,
    route: FileRoute | undefined,
    ops: EditOp[],
    target: MeshExportFormatId,
    meshOptions: MeshOptions,
    stl: string | undefined,
    unit: DisplayUnit,
    post: (msg: HostToWebview) => void,
    /** Tier 0: leading baked-op count — the meshing STEP re-export replays the tail. */
    bakedThrough = 0,
    /** Also write `<output>.handoff.json` beside the saved mesh (roadmap "Simulation handoff manifest and boundary coverage"). */
    manifest = false,
    requestId: string = randomUUID()
  ): Promise<void> {
    await this.runMeshingJob(uri, requestId, post, async () => {
      // Every file this export writes (primary first), for the manifest.
      const writtenFiles: Array<{ uri: vscode.Uri; bytes: Uint8Array }> = [];
      const captured =
        (fn: (saveUri: vscode.Uri) => Promise<Uint8Array>) =>
        async (saveUri: vscode.Uri): Promise<Uint8Array> => {
          const bytes = await fn(saveUri);
          writtenFiles.unshift({ uri: saveUri, bytes });
          return bytes;
        };
      const writeCompanion = async (companionUri: vscode.Uri, bytes: Uint8Array) => {
        this.assertMeshingJobActive();
        await vscode.workspace.fs.writeFile(companionUri, bytes);
        writtenFiles.push({ uri: companionUri, bytes });
      };
      try {
        const input = await this.resolveMeshInput(uri, route, ops, stl, unit, bakedThrough);
        if (!input) {
          throw new Error("No mesh geometry available: missing STL data.");
        }
        const { parts, options } = await this.resolveMeshPartsAndOptions(uri, input, meshOptions, unit);
        if (target === "msh") {
          const result = await this.docPipeline(uri).generateMesh(this.context.extensionPath, input, options, parts);
          await this.promptSaveAndWrite(
            uri,
            "msh",
            "GMSH Mesh",
            captured(async () => Buffer.from(result.mshText, "utf8")),
            post
          );
        } else if (target === "geoUnrolled") {
          const geo = await this.docPipeline(uri).exportGeoUnrolled(this.context.extensionPath, input, options, parts);
          await this.promptSaveAndWrite(
            uri,
            "geo_unrolled",
            "GMSH Unrolled Geometry",
            captured(async (saveUri) => {
              if (!geo.xao) return Buffer.from(geo.text, "utf8");
              // B-rep geometry can't be textually unrolled — gmsh.write() emitted a
              // `Merge "<memfs path>.xao";` stub. Write the real content (the XAO
              // companion) as a sibling of the saved file and fix the reference up
              // to a relative name so it actually resolves when reopened.
              const saveName = saveUri.path.slice(saveUri.path.lastIndexOf("/") + 1);
              const xaoName = `${saveName}.xao`;
              const xaoUri = vscode.Uri.joinPath(saveUri, "..", xaoName);
              await writeCompanion(xaoUri, geo.xao);
              const fixedText = geo.text.replace(/Merge "[^"]*\.xao";/, `Merge "${xaoName}";`);
              return Buffer.from(fixedText, "utf8");
            }),
            post
          );
        } else if ((target === "mdpaElements" || target === "mdpaGeometries") && (options.mdpaRanks ?? 1) >= 2) {
          // One MDPA per MPI rank plus a manifest (`mdpaPartition.ts`). The save dialog names the STEM; the
          // files are `<stem>_<rank>.mdpa` beside it, so ask first and mesh only once the user has committed.
          const format = meshExportFormat(target)!;
          const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
          const saveUri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.joinPath(uri, "..", `${baseName}.${format.extension}`),
            filters: { [`${format.filterLabel} — one file per rank`]: [format.extension] },
          });
          if (saveUri) {
            const saveName = saveUri.path.slice(saveUri.path.lastIndexOf("/") + 1);
            const stem = saveName.replace(/\.mdpa$/i, "");
            const split = await this.docPipeline(uri).exportMdpaPartitioned(
              this.context.extensionPath,
              input,
              options,
              parts,
              target === "mdpaElements" ? "elements" : "geometries",
              stem
            );
            const sourceName = uri.path.slice(uri.path.lastIndexOf("/") + 1);
            const outputs = [
              ...split.files.map((f) => ({ uri: vscode.Uri.joinPath(saveUri, "..", rankFileName(stem, f.rank)), bytes: Buffer.from(f.text, "utf8") })),
              { uri: vscode.Uri.joinPath(saveUri, "..", partitionManifestName(stem)), bytes: Buffer.from(partitionManifestJson(split.report, { source: sourceName, format: target }), "utf8") },
            ];
            // The save dialog only confirmed ONE name; the siblings must not be replaced unasked.
            const existing: string[] = [];
            for (const o of outputs) {
              try {
                await vscode.workspace.fs.stat(o.uri);
                existing.push(o.uri.path.slice(o.uri.path.lastIndexOf("/") + 1));
              } catch { /* absent: nothing to overwrite */ }
            }
            const overwrite = vscode.l10n.t("Overwrite");
            const replaceMsg = existing.length === 1
              ? vscode.l10n.t("{0} existing file would be replaced: {1}", existing.length, existing.join(", "))
              : vscode.l10n.t("{0} existing files would be replaced: {1}", existing.length, existing.join(", "));
            if (existing.length === 0 || (await vscode.window.showWarningMessage(replaceMsg, { modal: true }, overwrite)) === overwrite) {
              for (const o of outputs) await writeCompanion(o.uri, o.bytes);
              const r = split.report;
              post({
                type: "status",
                text: `Exported ${r.ranks} rank files (${rankFileName(stem, 0)} … ${rankFileName(stem, r.ranks - 1)}) and ${partitionManifestName(stem)} — ${r.methodUsed.toUpperCase()}, balance ${r.balanceMaxOverMean.toFixed(3)}, ${r.interfaceNodes} interface nodes (${(r.interfaceFraction * 100).toFixed(1)} %).`,
              });
              for (const w of [...partitionWarnings(r), PARTITION_LAYOUT_NOTE]) post({ type: "status", text: w });
            }
          }
        } else if (target === "mdpaElements" || target === "mdpaGeometries") {
          // Kratos MDPA is hand-serialized (no gmsh.write() support at all — see
          // exportMdpa's doc comment), unlike every other format below.
          const format = meshExportFormat(target)!;
          const text = await this.docPipeline(uri).exportMdpa(
            this.context.extensionPath,
            input,
            options,
            parts,
            target === "mdpaElements" ? "elements" : "geometries"
          );
          await this.promptSaveAndWrite(
            uri,
            format.extension,
            format.filterLabel,
            captured(async () => Buffer.from(text, "utf8")),
            post
          );
          if (target === "mdpaElements" && uri.scheme === "file" && writtenFiles[0]?.uri.scheme === "file") {
            try {
              const file = exportSimulation(uri.fsPath, writtenFiles[0].uri.fsPath, parts);
              if (file) void vscode.window.showInformationMessage("Created " + file);
            } catch (e) { void vscode.window.showWarningMessage("Mesh saved without a new simulation case. " + String(e)); }
          }
        } else if (meshExportFormat(target)?.via === "meshio") {
          // meshio++ bridge — registry-driven (`meshExportFormats.ts`'s
          // `via` field), covering every id Gmsh's own writers can't
          // produce (originally just MED/CGNS/XDMF, now also VTU/HMF/AVS
          // UCD/Mphtxt/Netgen/FLAC3D/WKT/Flux — see that file's doc
          // comment for the live-WASM verification each addition needed).
          // Re-encodes via `meshioService.ts`'s exportViaMeshio(), fed
          // generateMesh()'s own MSH 4.1 mshText directly (meshio++ 9.7.0+
          // reads 4.1 natively, physical groups included — see
          // exportViaMeshio's doc comment).
          const format = meshExportFormat(target)!;
          const meshed = await this.docPipeline(uri).generateMesh(this.context.extensionPath, input, options, parts);
          const sourceName = uri.path.slice(uri.path.lastIndexOf("/") + 1);
          const { bytes, companion } = await this.docPipeline(uri).exportViaMeshio(meshed.mshText, target, {
            extension: format.extension,
            companionExtension: format.companion?.extension,
            // Omitted rather than fabricated if the document somehow has no
            // route — an unknown origin is better left unrecorded than
            // recorded as a guess.
            source: route ? { name: sourceName, format: route.format } : undefined,
            notes: buildMeshProvenanceNotes({
              engineUsed: meshed.engineUsed,
              dimension: options.dimension,
              sizeMin: options.sizeMin,
              sizeMax: options.sizeMax,
              elementShape: options.elementShape,
              elementOrder: options.elementOrder,
              unit,
              inputKind: input.kind,
              editOpCount: ops.length,
            }),
          });
          await this.promptSaveAndWrite(
            uri,
            format.extension,
            format.filterLabel,
            captured(async (saveUri) => {
              if (!companion) return Buffer.from(bytes);
              // Companion file — written beside the chosen save path under
              // the matching stem. Whether the primary also needs editing is
              // the registry's `linkage` call, not a per-format branch here:
              // XDMF names its `.h5` in its own <DataItem> elements, so that
              // reference is rewritten to the real saved name; GiD's
              // `.post.res` is found by stem convention alone, so its primary
              // must be left byte-for-byte untouched.
              const saveName = saveUri.path.slice(saveUri.path.lastIndexOf("/") + 1);
              const companionName = companionSaveName(saveName, format)!;
              const companionUri = vscode.Uri.joinPath(saveUri, "..", companionName);
              await writeCompanion(companionUri, companion.bytes);
              if (format.companion?.linkage === "sibling") return Buffer.from(bytes);
              const fixedText = Buffer.from(bytes).toString("utf8").split(companion.name).join(companionName);
              return Buffer.from(fixedText, "utf8");
            }),
            post
          );
        } else {
          // Every other registered format (VTK/UNV/Abaqus/Nastran/SU2/etc.) — a
          // plain generate-then-write with no companion file, see `exportMeshFormat`.
          const format = meshExportFormat(target);
          if (!format) throw new Error(`Unknown mesh export format: ${target}`);
          const text = await this.docPipeline(uri).exportMeshFormat(this.context.extensionPath, input, options, parts, target);
          await this.promptSaveAndWrite(
            uri,
            format.extension,
            format.filterLabel,
            captured(async () => Buffer.from(text, "utf8")),
            post
          );
        }
        // A hanging-node octree's constraints exist only in MDPA: any other format
        // is a non-conforming mesh — say so after the write, never drop them silently.
        const lossFormat = meshExportFormat(target);
        const lossWarning = lossFormat && writtenFiles.length > 0 ? constraintExportWarning(options, lossFormat) : null;
        if (lossWarning) {
          post({ type: "status", text: lossWarning });
          const localizedLoss =
            lossFormat && options.engine === "octree" && options.octreeTransition === "hanging" && options.dimension === 3
              ? vscode.l10n.t(
                  "{0} cannot carry multi-point constraints: the hanging nodes of the all-hexahedra octree are written as ordinary nodes of a non-conforming mesh and nothing ties them to their parent corners. Export Kratos MDPA to keep the constraints.",
                  lossFormat.label
                )
              : lossWarning;
          void vscode.window.showWarningMessage(localizedLoss);
        }
        if (manifest && writtenFiles.length > 0 && route) {
          this.assertMeshingJobActive();
          const onDisk = await readEdits(uri);
          const handoff = await buildExportHandoffManifest(
            { pipeline: this.docPipeline(uri), extensionPath: this.context.extensionPath },
            uri.fsPath,
            route,
            input,
            options,
            parts,
            target,
            writtenFiles.map((f) => ({ path: f.uri.fsPath, bytes: f.bytes })),
            unit,
            ops.length !== onDisk.ops.length
              ? ["The edits sidecar on disk differed from the open document at export time (an autosave was pending) — the recorded edit fingerprint is the on-disk one."]
              : []
          );
          const manifestUri = vscode.Uri.file(`${writtenFiles[0].uri.fsPath}${HANDOFF_MANIFEST_SUFFIX}`);
          await vscode.workspace.fs.writeFile(manifestUri, Buffer.from(serializeHandoffManifest(handoff), "utf8"));
          const cov = handoff.coverage;
          post({
            type: "status",
            text: `Handoff manifest written — ${handoff.parts.length} Part(s)${cov.unresolvedParts.length ? `, unresolved: ${cov.unresolvedParts.join(", ")}` : ""}${cov.emptyParts.length ? `, empty: ${cov.emptyParts.join(", ")}` : ""}, ${cov.unassignedSurfaceCount} surface(s) in no group.`,
          });
        }
      } catch (err) {
        post({ type: "error", message: this.meshingJobScope.getStore()?.controller.signal.aborted ? "Meshing export cancelled." : `Export failed: ${(err as Error).message}` });
      }
    });
  }

  /**
   * `cad-preview.exportMesh` — generate and export an FE mesh from the focused
   * document.
   *
   * Fills a real command-coverage gap: Export, Export Silhouette SVG/DXF,
   * Screenshot and Save/Load Preprocess all have commands, but FE-mesh export
   * was reachable only by clicking the FE Mesh panel's own Export button. That
   * also made it the one export flow the integration suite could not reach,
   * since a test cannot post into a webview.
   *
   * **Mesh-format sources too** (roadmap Tier 1 "Parity gaps"): STL/OBJ/PLY/
   * glTF and the meshio++ formats resolve host-side through the same
   * `meshSourceInput.ts` resolver `export_mesh` uses, instead of needing the
   * webview's serialized STL. Pending mesh edits are baked in through the
   * kernel worker's `bakeMeshEdits` (roadmap "Headless mesh-edit replay"),
   * with the bake reported as a status line. The panel's own Export button
   * still sends the displayed (edited) geometry.
   */
  private async handleExportMesh(
    uri: vscode.Uri,
    route: FileRoute | undefined,
    ops: EditOp[],
    meshOptions: MeshOptions | undefined,
    post: (msg: HostToWebview) => void,
    /** Tier 0: leading baked-op count — the meshing STEP re-export replays the tail. */
    bakedThrough = 0
  ): Promise<void> {
    if (!route) return;
    // A mesh-format source has no OCCT shape to re-export: resolve its STL
    // host-side (native mm — runMeshExport applies the unit), before any
    // quick-pick, so an unreadable file fails before asking anything.
    let stl: string | undefined;
    if (route.strategy !== "occt") {
      if (!isMeshSourceRoute(route)) {
        post({ type: "status", text: `FE mesh export is not available for ${route.format} sources.` });
        return;
      }
      const warnings: string[] = [];
      try {
        const pipeline = this.docPipeline(uri);
        const basename = uri.path.slice(uri.path.lastIndexOf("/") + 1);
        const input = await resolveMeshSourceInput(
          route,
          uri.fsPath,
          replayTail(ops, bakedThrough),
          {
            readBytes: async () => vscode.workspace.fs.readFile(uri),
            resolveGltfBuffers: (bytes) => resolveGltfBuffersFor(uri, route.format, bytes, this.decodeGltf),
            resolveMeshioCompanions: (bytes) => resolveMeshioCompanionsFor(uri, basename, route.format, bytes),
            convertToStlBoundary: (bytes, format, name, companions) => pipeline.convertToStlBoundary(bytes, format, name, companions),
            convertFoamCaseToStlBoundary: (markerPath) => pipeline.convertFoamCaseToStlBoundary(markerPath),
            bakeEdits: (bytes, format, tail, external) => pipeline.bakeMeshEdits(bytes, format, tail, "stl", external),
          },
          warnings
        );
        if (input.kind !== "stl") return;
        stl = Buffer.from(input.stlBytes).toString("base64");
      } catch (err) {
        post({ type: "error", message: `Export failed: ${(err as Error).message}` });
        return;
      }
      for (const w of warnings) post({ type: "status", text: w });
    }
    const picked = await vscode.window.showQuickPick(
      MESH_EXPORT_FORMATS.map((f) => ({ label: f.label, id: f.id })),
      { placeHolder: vscode.l10n.t("Export FE mesh as…") }
    );
    if (!picked) return;
    const unit = await this.pickExportUnit();
    // The closure copy is kept in sync (hydrated on `ready`, updated on every
    // `meshingChanged`), but a document whose panel was never touched may not
    // have one yet — fall back to the sidecar, same source the panel reads.
    const options = meshOptions ?? (await readMeshOptions(uri));
    await this.runMeshExport(uri, route, ops, picked.id as MeshExportFormatId, options, stl, unit, post, bakedThrough);
  }

  /**
   * Shared save-dialog + write flow used by `handleExport` and `meshingExport`:
   * computes a default filename beside the source (`<baseName>.<ext>`), prompts
   * `showSaveDialog`, invokes `getBytes(saveUri)` to produce the file's contents
   * (the chosen `saveUri` is passed through so a caller needing to write a
   * sibling companion file — e.g. the `.geo_unrolled` export's XAO companion —
   * can derive its name/location from it), writes it, and posts a
   * `status`/`error` message — so the caller doesn't have to duplicate the
   * dialog/write/error-post boilerplate.
   */
  private async promptSaveAndWrite(
    uri: vscode.Uri,
    ext: string,
    filterLabel: string,
    getBytes: (saveUri: vscode.Uri) => Promise<Uint8Array>,
    post: (msg: HostToWebview) => void
  ): Promise<void> {
    const baseName = uri.path.slice(uri.path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    // Never propose the open file itself (an `.xao` exported as `.xao`).
    const sameName = uri.path.endsWith(`/${baseName}.${ext}`);
    const defaultUri = vscode.Uri.joinPath(uri, "..", `${baseName}${sameName ? "-export" : ""}.${ext}`);

    const saveUri = await vscode.window.showSaveDialog({
      defaultUri,
      filters: { [filterLabel]: [ext] },
    });
    if (!saveUri) return;

    try {
      this.assertMeshingJobActive();
      const bytes = await getBytes(saveUri);
      this.assertMeshingJobActive();
      await vscode.workspace.fs.writeFile(saveUri, bytes);
      post({ type: "status", text: `Exported to ${saveUri.fsPath}` });
    } catch (err) {
      post({ type: "error", message: `Export failed: ${(err as Error).message}` });
    }
  }

  /** Frame ▸ Export beams…: the same exporter as the `export_frame_mesh` tool, which reads the saved edits. */
  private async handleExportFrameBeams(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<void> {
    const saveUri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(uri.fsPath.replace(/\.[^.]+$/, "") + "-beams.mdpa"),
      filters: { "Kratos model part": ["mdpa"] },
    });
    if (!saveUri) return;
    try {
      const result = await exportFrameMeshTool(
        { pipeline: this.docPipeline(uri), extensionPath: this.context.extensionPath },
        { path: uri.fsPath, outputPath: saveUri.fsPath },
      );
      post({ type: "status", text: `Exported ${result.memberCount} beam(s) to ${result.outputPath}. ${result.warnings.join(" ")}` });
    } catch (err) {
      const exists = (err as NodeJS.ErrnoException).code === "EEXIST";
      post({ type: "error", message: `Beam export failed: ${exists ? `${(err as NodeJS.ErrnoException).path} already exists. Choose a new name.` : (err as Error).message}` });
    }
  }

  /**
   * Packages the CAD source plus whichever of its parts/layers/planes/annotations/edits/
   * mesh-options sidecars exist on disk into a single `.zip` (File ▸ Save
   * Preprocess…), with a per-entry SHA-256 checksum recorded in the manifest
   * (roadmap "Archive integrity", closed). Callers must flush pending
   * debounced sidecar writes first (see the two call sites) so the archive
   * reflects the latest in-memory state, not a stale on-disk one; which
   * sidecars are included is otherwise purely file-existence-driven — a
   * sidecar that was never created (e.g. no meshing options ever set) is
   * simply omitted, never a hard error. The generated `.geo` script is
   * deliberately NOT packaged — see `buildPreprocessZip`'s doc comment.
   */
  private async handleSavePreprocess(uri: vscode.Uri, post: (msg: HostToWebview) => void): Promise<void> {
    const sourceName = uri.path.slice(uri.path.lastIndexOf("/") + 1);
    const baseName = sourceName.replace(/\.[^.]+$/, "");
    const defaultUri = vscode.Uri.joinPath(uri, "..", `${baseName}.preprocess.zip`);

    const saveUri = await vscode.window.showSaveDialog({
      defaultUri,
      filters: { "Preprocess Archive": ["zip"] },
    });
    if (!saveUri) return;

    try {
      const readOptional = async (sidecar: vscode.Uri): Promise<string | undefined> => {
        try {
          return Buffer.from(await vscode.workspace.fs.readFile(sidecar)).toString("utf8");
        } catch {
          return undefined;
        }
      };
      const [source, parts, layers, annotations, planes, edits, meshOptions, scadOverrides] = await Promise.all([
        vscode.workspace.fs.readFile(uri),
        readOptional(sidecarUri(uri)),
        readOptional(layersSidecarUri(uri)),
        readOptional(annotationsSidecarUri(uri)),
        readOptional(planesSidecarUri(uri)),
        readOptional(editsSidecarUri(uri)),
        readOptional(meshOptionsSidecarUri(uri)),
        readOptional(scadOverridesSidecarUri(uri)),
      ]);
      const zipBytes = buildPreprocessZip({ sourceName, source, parts, layers, annotations, planes, edits, meshOptions, scadOverrides });
      await vscode.workspace.fs.writeFile(saveUri, zipBytes);
      post({ type: "status", text: `Saved preprocess archive to ${saveUri.fsPath}` });
    } catch (err) {
      post({ type: "error", message: `Save preprocess failed: ${(err as Error).message}` });
    }
  }

  /**
   * Restores a `.zip` built by `handleSavePreprocess` (File ▸ Load Preprocess…):
   * prompts for the archive, then for a destination path for the restored CAD
   * file (defaulting to the archive's own manifest filename beside the
   * archive), writes the source bytes and whichever sidecars the archive
   * contains, and opens the result. Host-only, like `openFileDialog` — it
   * needs no already-open editor, so errors surface via `showErrorMessage`
   * rather than a webview `post`. `readPreprocessZip` itself already rejects
   * a corrupted/tampered archive (checksum mismatch) or one requiring a
   * newer reader before this method ever runs (roadmap "Archive integrity",
   * closed). The `.geo` script is not restored verbatim (it's no longer
   * even packaged); mesh options are re-written through
   * `writeMeshOptions`/`writeGeoScript` so the one-way-generated script stays
   * in lockstep with the (re-validated) options, same as every other write path.
   */
  private async loadPreprocessDialog(): Promise<void> {
    const zipUris = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: "Load Preprocess Archive",
      filters: { "Preprocess Archive": ["zip"] },
    });
    const zipUri = zipUris?.[0];
    if (!zipUri) return;

    try {
      const zipBytes = await vscode.workspace.fs.readFile(zipUri);
      const contents = readPreprocessZip(zipBytes);

      const ext = contents.manifest.source.slice(contents.manifest.source.lastIndexOf(".") + 1);
      const destUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.joinPath(zipUri, "..", contents.manifest.source),
        saveLabel: "Restore To",
        filters: { "CAD / Mesh": [ext] },
      });
      if (!destUri) return;

      // The save dialog's filter is advisory, not enforced by every OS — a
      // user can still type/pick a different extension (roadmap "Archive
      // integrity", closed: restoring a STEP archive to `restored.stl` used
      // to succeed silently). Reject a genuine pipeline mismatch rather than
      // writing bytes the destination's own extension can't actually open;
      // aliases of the same format (`.stp`/`.step`) still compare equal,
      // since routeFile() maps both to the same FileRoute.format.
      const sourceRoute = routeFile(contents.manifest.source);
      const destRoute = routeFile(destUri.path);
      if (!destRoute || !sourceRoute || destRoute.format !== sourceRoute.format) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t("Cannot restore \"{0}\" ({1}) to \"{2}\" ({3}) — the destination file extension doesn't match the archive's source format.", contents.manifest.source, sourceRoute?.format ?? "unrecognized", destUri.path.slice(destUri.path.lastIndexOf("/") + 1), destRoute?.format ?? "unrecognized")
        );
        return;
      }

      await vscode.workspace.fs.writeFile(destUri, contents.source);
      if (contents.parts !== undefined) {
        await writeParts(destUri, parsePartsJson(contents.parts));
      }
      if (contents.layers !== undefined) {
        const parsedLayers = parseLayersFile(contents.layers);
        await writeLayers(destUri, parsedLayers.layers, parsedLayers.nextId);
      }
      if (contents.planes !== undefined) {
        await writePlanes(destUri, parsePlanesJson(contents.planes));
      }
      if (contents.annotations !== undefined) {
        await writeAnnotations(destUri, parseAnnotationsJson(contents.annotations));
      }
      if (contents.edits !== undefined) {
        const parsed = parseEditsJson(contents.edits);
        await writeEdits(destUri, parsed.ops, parsed.variables, parsed.bakedThrough, { configurations: parsed.configurations, activeConfiguration: parsed.activeConfiguration }, parsed.sketchConstraints);
      }
      if (contents.meshOptions !== undefined) {
        const options = parseMeshJson(contents.meshOptions);
        await writeMeshOptions(destUri, options);
        await writeGeoScript(destUri, options);
      }
      if (contents.scadOverrides !== undefined) {
        await writeScadOverrides(destUri, parseScadOverridesJson(contents.scadOverrides));
      }

      await vscode.commands.executeCommand("vscode.openWith", destUri, CadPreviewProvider.viewType);
    } catch (err) {
      void vscode.window.showErrorMessage(vscode.l10n.t("Load preprocess failed: {0}", (err as Error).message));
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const viewerUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "media", "viewer.js")
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "media", "viewer.css")
    );
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} blob: data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      // 'wasm-unsafe-eval' lets the Draco / meshopt glTF decoders compile their
      // WebAssembly; `worker-src blob:` is for DRACOLoader's Blob Worker (the
      // `worker-src` fallback chain would otherwise land on the nonce-only
      // script-src). Neither opens code execution from a string: no eval(), no
      // 'unsafe-eval'. Only an actually-compressed glTF reaches either.
      `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
      `worker-src blob:`,
      `connect-src ${webview.cspSource} blob: data:`,
    ].join("; ");

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>CAD Preview</title>
</head>
<body>
  ${viewerBodyHtml()}
  <script nonce="${nonce}" src="${viewerUri}"></script>
</body>
</html>`;
  }
}

/**
 * The saved-macro library beside a model: `cad-preview-macros.json` in the
 * model's own folder, shared by every model there.
 *
 * A folder-level path rather than a per-model one because a macro is reusable
 * BY DEFINITION — tying it to one document would defeat the point — and an
 * explicit filename rather than a hidden convention so it can be checked into a
 * project alongside its models, and named directly to the MCP tools'
 * `libraryPath`.
 */
/** `cadPreview.kernelTimeoutMinutes` as milliseconds (clamped; the kernel
 * client's own default when unset or invalid). */
function kernelMemoryLimitMb(): number {
  const pct = vscode.workspace.getConfiguration("cadPreview").get<number>("kernelMemoryLimitPercent");
  if (typeof pct !== "number" || !Number.isFinite(pct) || pct <= 0) return 0;
  return Math.round((Math.min(90, pct) / 100) * os.totalmem() / (1024 * 1024));
}

function kernelTimeoutMs(): number {
  const minutes = vscode.workspace.getConfiguration("cadPreview").get<number>("kernelTimeoutMinutes");
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.round(Math.min(120, Math.max(0.1, minutes)) * 60_000);
}

function macroLibraryPath(modelUri: vscode.Uri): string {
  return path.join(path.dirname(modelUri.fsPath), "cad-preview-macros.json");
}

/**
 * The folder-level user meshing-preset library (roadmap Tier 1 "Reusable
 * meshing presets") — beside the model as `cad-preview-mesh-presets.json`,
 * shared by every model in that folder.
 *
 * A folder-level path rather than a per-model one because a preset is
 * reusable BY DEFINITION — tying it to one document would defeat the point —
 * and an explicit filename rather than a hidden convention so it can be
 * checked into a project alongside its models, and named directly to the MCP
 * preset tools' `libraryPath` (the `macroLibraryPath` precedent verbatim).
 */
/** The folder-level sheet-template library beside the model (shared by every model in the folder). */
function sheetTemplateLibraryPath(modelUri: vscode.Uri): string {
  return path.join(path.dirname(modelUri.fsPath), USER_SHEET_TEMPLATES_FILE);
}

function meshPresetLibraryPath(modelUri: vscode.Uri): string {
  return path.join(path.dirname(modelUri.fsPath), "cad-preview-mesh-presets.json");
}

/** Reads a text file, or `""` when it is missing/unreadable — the same
 * bare-catch tolerance every sidecar read in this codebase uses. */
async function readTextFile(filePath: string): Promise<string> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
    return Buffer.from(bytes).toString("utf8");
  } catch {
    return "";
  }
}
