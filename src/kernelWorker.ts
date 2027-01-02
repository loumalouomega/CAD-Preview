/**
 * Child-process entry point for the kernel-worker IPC boundary (roadmap
 * "OCCT in a forked child process" — Phase 0+1 wired the MCP server, Phase
 * 2+3 additionally wired the interactive extension; see AGENTS.md). Bundled
 * by esbuild to `dist/kernel-worker.js` (`esbuild.mjs`'s `kernelConfig`),
 * forked by `kernelClient.ts`. Hosts the exact same 21 `Pipeline` functions
 * `mcpServer.ts` used to call directly — their internals are UNCHANGED, only
 * the process they run in moves — plus two document-cache-aware functions
 * (`loadBRepCachedForDocument`/`disposeBRepCacheForDocument`) and
 * `readMeshioFieldValues`, which `provider.ts` needs and `mcpTools.ts` never
 * did (see `kernelClient.ts`'s `DocumentPipeline`).
 */

// stdout purity: this process is spawned with stdio [ignore, ignore, pipe,
// ipc] (kernelClient.ts) — its stdout is discarded, not read, so a leaked
// console.log wouldn't corrupt anything today. Rebound anyway, matching
// mcpServer.ts's own discipline byte-for-byte: this file is a drop-in
// replacement for "the process this code runs in", and a future change to
// how the child's stdio is wired (or a future direct `node
// dist/kernel-worker.js` invocation) must not silently regress this.
/* eslint-disable no-console */
console.log = console.error.bind(console);
console.info = console.error.bind(console);
console.warn = console.error.bind(console);
console.debug = console.error.bind(console);
/* eslint-enable no-console */

import { loadBRep, exportBRep, loadBRepCached, disposeBRepCache, resolveAssemblyTree, readFcstdSetupsForBytes, type BRepCacheEntry, type BRepResult } from "./occtService";
import type { TreeNode } from "./protocol";
import { diagnoseMeshSurface, repairMeshSurface } from "./meshRepairService";
import { generateMesh, exportMeshFormat, exportMdpa, exportMdpaPartitioned, computeHandoffFacts, exportGeoUnrolled, repairMesh } from "./gmshService";
import { computeMassProperties, computeBom, computeHoleTable } from "./massProperties";
import { findSmallFeatures, measureEntitySizes } from "./smallFeatureHost";
import { checkHexReadiness } from "./hexReadinessHost";
import { findInterfaces } from "./interfaceDetection";
import { measureRules } from "./ruleMeasure";
import { checkPartRemoval, planAssemblySteps } from "./disassemblyHost";
import { edgesForReference, locateEdgeReferences } from "./edgeReferenceHost";
import { faceOutline, sketchCurveIds } from "./faceOutlineHost";
import { getEntityFacts, measureEntities, measureExact, checkInterference, checkInterferenceAll, checkInterferenceAllOverPoses, rebindPartsAcrossOps, rebindPartsAcrossSave, resolveBucketSelector, selectEntitiesBRep, synthesizeSelector, resolvePartSelectors } from "./entityFacts";
import { renderSnapshot, isRenderAvailable } from "./renderService";
import { searchStandardParts, downloadStandardPart } from "./stepPartsService";
import { compareModels } from "./modelDiffHost";
import { comparePartsRevision } from "./partsRevisionHost";
import { findBlendSize } from "./blendSizeHost";
import {
  convertToStlBoundary,
  convertToStlBoundaryWithRegions,
  convertFoamCaseToStlBoundary,
  exportViaMeshio,
  readMeshioMetadata,
  checkMeshQuality,
  checkMeshConformity,
  checkTetrahedra,
  analyzeSurfaceMesh,
  analyzeSurfaceGeometry,
  meshAdjacency,
  registerMeshes,
  readMeshioDataInfo,
  readSizeFieldSamples,
  readMeshioProvenance,
  runMeshioOps,
  remeshMesh,
  readMeshioFieldValues,
} from "./meshioService";
import { checkMeshHealth, promoteMeshToBrep } from "./meshHeal";
import { coarsenStlBoundary } from "./mmgCoarsen";
import { checkBrepHealth } from "./brepHealth";
import { rebuildBrepFromSurface } from "./brepRefit";
import { readStepFaceColoursForBytes } from "./xcafColours";
import { readStepLayerFactsForBytes } from "./xcafLayerRead";
import { readStepPmiFactsForBytes } from "./xcafPmiRead";
import { extractFlowVolumeModel } from "./flowVolume";
import { computeCurvature } from "./curvature";
import { computeSymmetry } from "./massProperties";
import { unfoldSheetMetal } from "./sheetMetal";
import { solveSketch } from "./sketchSolver";
import { recognizePrimitives } from "./primitiveReport";
import { fitMeshRegion } from "./meshRegionFit";
import { measureScan, deviationScan, alignScan, surfaceSections, surfaceEdit, scanToCad } from "./meshioScan";
import { segmentMeshSurface } from "./meshSegment";
import { fitMeshToCad } from "./meshFitCad";
import { meshCadSurfaceModel } from "./meshCadSurface";
import { projectMeshToCad } from "./meshProjectCad";
import { growPrismLayersModel } from "./prismLayers";
import { igaSampleModel, igaRefineModel, igaEvaluateModel } from "./meshIga";
import { renderMeshSoftware } from "./meshSoftwareRender";
import { exportSvgSilhouette, exportDrawingSheet } from "./svgSilhouetteHost";
import { buildPrimitivesFile } from "./primitiveWrite";
import { exportTessellatedStl } from "./tessellationExport";
import { analyzePassages } from "./passageAnalysisHost";
import { checkPrintability, checkWallLayers } from "./printabilityHost";
import { checkDraft, weldedSourceMesh } from "./draftAnalysisHost";
import { measureMeshDeviation } from "./meshDeviationHost";
import { bakeMeshEdits } from "./meshEditBake";
import { decodeGltfGeometry } from "./gltfDecode";
import { convertScadViaWasm, renderScadTextSvg } from "./scadWasmService";
import { marshal, unmarshal, type KernelRequest, type KernelResponse } from "./kernelIpc";
import type { DocumentPipeline } from "./kernelClient";
import { hitTest } from "./hitTestService";

/**
 * Per-document OCCT parse+replay cache (roadmap "Base-shape caching and
 * incremental replay", closed, moved here from `provider.ts` for Phase 2) —
 * the one piece of genuine, persistent state in this otherwise 100%-
 * stateless dispatcher, and deliberately so: `BRepCacheEntry`'s `baseShape`/
 * `shape` are live OCCT WASM handles that cannot be marshaled across the IPC
 * boundary at all (`kernelIpc.ts`'s generic `marshal()` would silently
 * produce garbage from an emscripten-bound object's near-empty own-property
 * set, not a loud error) — they can only ever be read, updated, and freed
 * from inside THIS process. `loadBRepCachedForDocument`/
 * `disposeBRepCacheForDocument` below are the only two functions that ever
 * touch this map; every other handler stays exactly as stateless as before.
 *
 * Accepted trade-off, stated plainly: if this child process is killed
 * (`kernelClient.ts`'s `cancelCurrent()`, the Phase 3 watchdog timeout, or a
 * genuine unhandled abort) EVERY open document's cache entry is lost at
 * once, since it's one process's memory — the next call for any given
 * document simply does a full cold re-parse, the same "a killed child loses
 * its warm state" trade-off Phase 0+1 already accepted for the stateless
 * calls, just now affecting potentially multiple documents simultaneously.
 */
const brepCacheByDocument = new Map<string, BRepCacheEntry>();

async function loadBRepCachedForDocument(
  documentKey: string,
  extensionPath: string,
  bytes: Uint8Array,
  format: Parameters<typeof loadBRepCached>[2],
  ops: Parameters<typeof loadBRepCached>[3],
  quality?: Parameters<typeof loadBRepCached>[5],
  detailEdgeAreaRatio?: number
): Promise<BRepResult> {
  const previous = brepCacheByDocument.get(documentKey);
  // Interactive path: defer the (second, full-file) XCAF assembly read so
  // geometry can be posted first — `provider.ts` follows up with
  // `resolveAssemblyTreeForDocument` (roadmap "Post geometry before the XCAF
  // assembly tree"). The MCP `loadBRep` path stays synchronous.
  const { result, cache } = await loadBRepCached(extensionPath, bytes, format, ops, previous, quality, {
    deferAssemblyTree: true,
    detailEdgeAreaRatio,
  });
  brepCacheByDocument.set(documentKey, cache);
  return result; // never return `cache` itself — see the map's own doc comment above
}

/** Completes a deferred assembly read for `documentKey` and returns the nested
 * tree, or `null` (no entry — the tab closed or the child respawned — or the
 * tree does not correlate; the caller keeps the flat tree either way). Returns
 * plain JSON, so nothing live crosses the IPC boundary. */
async function resolveAssemblyTreeForDocument(documentKey: string, extensionPath: string): Promise<TreeNode | null> {
  const entry = brepCacheByDocument.get(documentKey);
  if (!entry) return null;
  return resolveAssemblyTree(extensionPath, entry);
}

async function disposeBRepCacheForDocument(documentKey: string): Promise<void> {
  const entry = brepCacheByDocument.get(documentKey);
  if (!entry) return;
  disposeBRepCache(entry);
  brepCacheByDocument.delete(documentKey);
}

// Typed as `Record<keyof DocumentPipeline, ...>` so TypeScript fails to
// compile if a key is missing/misspelled here relative to `DocumentPipeline`
// (`Pipeline` plus the 3 document-cache-aware functions, minus
// `cancelCurrent` — a client-only method with nothing for the worker to
// dispatch) — the one thing that would otherwise let this list silently
// drift from `kernelClient.ts`'s own (separately, structurally-checked)
// object literal.
type Handler = (...args: unknown[]) => Promise<unknown>;
const handlers: Record<keyof DocumentPipeline, Handler> = {
  loadBRep: loadBRep as Handler,
  exportBRep: exportBRep as Handler,
  generateMesh: generateMesh as Handler,
  exportMeshFormat: exportMeshFormat as Handler,
  exportMdpa: exportMdpa as Handler,
  exportMdpaPartitioned: exportMdpaPartitioned as Handler,
  computeHandoffFacts: computeHandoffFacts as Handler,
  exportGeoUnrolled: exportGeoUnrolled as Handler,
  computeMassProperties: computeMassProperties as Handler,
  computeBom: computeBom as Handler,
  computeHoleTable: computeHoleTable as Handler,
  findSmallFeatures: findSmallFeatures as Handler,
  measureEntitySizes: measureEntitySizes as Handler,
  checkHexReadiness: checkHexReadiness as Handler,
  getEntityFacts: getEntityFacts as Handler,
  hitTest: hitTest as Handler,
  measureEntities: measureEntities as Handler,
  measureExact: measureExact as Handler,
  measureRules: measureRules as Handler,
  checkPartRemoval: checkPartRemoval as Handler,
  faceOutline: faceOutline as Handler,
  locateEdgeReferences: locateEdgeReferences as Handler,
  edgesForReference: edgesForReference as Handler,
  sketchCurveIds: sketchCurveIds as Handler,
  planAssemblySteps: planAssemblySteps as Handler,
  checkInterference: checkInterference as Handler,
  checkInterferenceAll: checkInterferenceAll as Handler,
  checkInterferenceAllOverPoses: checkInterferenceAllOverPoses as Handler,
  findInterfaces: findInterfaces as Handler,
  rebindPartsAcrossOps: rebindPartsAcrossOps as Handler,
  rebindPartsAcrossSave: rebindPartsAcrossSave as Handler,
  comparePartsRevision: comparePartsRevision as Handler,
  findBlendSize: findBlendSize as Handler,
  resolveBucketSelector: resolveBucketSelector as Handler,
  selectEntitiesBRep: selectEntitiesBRep as Handler,
  synthesizeSelector: synthesizeSelector as Handler,
  resolvePartSelectors: resolvePartSelectors as Handler,
  renderSnapshot: renderSnapshot as Handler,
  isRenderAvailable: isRenderAvailable as Handler,
  searchStandardParts: searchStandardParts as Handler,
  downloadStandardPart: downloadStandardPart as Handler,
  compareModels: compareModels as Handler,
  convertToStlBoundary: convertToStlBoundary as Handler,
  convertToStlBoundaryWithRegions: convertToStlBoundaryWithRegions as Handler,
  convertFoamCaseToStlBoundary: convertFoamCaseToStlBoundary as Handler,
  exportViaMeshio: exportViaMeshio as Handler,
  readMeshioMetadata: readMeshioMetadata as Handler,
  checkMeshQuality: checkMeshQuality as Handler,
  checkMeshConformity: checkMeshConformity as Handler,
  checkTetrahedra: checkTetrahedra as Handler,
  analyzeSurfaceMesh: analyzeSurfaceMesh as Handler,
  analyzeSurfaceGeometry: analyzeSurfaceGeometry as Handler,
  meshAdjacency: meshAdjacency as Handler,
  registerMeshes: registerMeshes as Handler,
  measureScan: measureScan as Handler,
  deviationScan: deviationScan as Handler,
  alignScan: alignScan as Handler,
  surfaceSections: surfaceSections as Handler,
  surfaceEdit: surfaceEdit as Handler,
  scanToCad: scanToCad as Handler,
  readMeshioDataInfo: readMeshioDataInfo as Handler,
  readSizeFieldSamples: readSizeFieldSamples as Handler,
  readMeshioProvenance: readMeshioProvenance as Handler,
  coarsenStlBoundary: coarsenStlBoundary as Handler,
  runMeshioOps: runMeshioOps as Handler,
  remeshMesh: remeshMesh as Handler,
  loadBRepCachedForDocument: loadBRepCachedForDocument as Handler,
  disposeBRepCacheForDocument: disposeBRepCacheForDocument as Handler,
  resolveAssemblyTreeForDocument: resolveAssemblyTreeForDocument as Handler,
  readStepFaceColours: readStepFaceColoursForBytes as Handler,
  readStepLayerFacts: readStepLayerFactsForBytes as Handler,
  readStepPmiFacts: readStepPmiFactsForBytes as Handler,
  readFcstdSetups: readFcstdSetupsForBytes as Handler,
  extractFlowVolumeModel: extractFlowVolumeModel as Handler,
  computeCurvature: computeCurvature as Handler,
  computeSymmetry: computeSymmetry as Handler,
  unfoldSheetMetal: unfoldSheetMetal as Handler,
  solveSketch: solveSketch as Handler,
  readMeshioFieldValues: readMeshioFieldValues as Handler,
  checkMeshHealth: checkMeshHealth as Handler,
  checkBrepHealth: checkBrepHealth as Handler,
  rebuildBrepFromSurface: rebuildBrepFromSurface as Handler,
  recognizePrimitives: recognizePrimitives as Handler,
  fitMeshRegion: fitMeshRegion as Handler,
  segmentMeshSurface: segmentMeshSurface as Handler,
  fitMeshToCad: fitMeshToCad as Handler,
  meshCadSurfaceModel: meshCadSurfaceModel as Handler,
  projectMeshToCad: projectMeshToCad as Handler,
  growPrismLayersModel: growPrismLayersModel as Handler,
  igaSampleModel: igaSampleModel as Handler,
  igaRefineModel: igaRefineModel as Handler,
  igaEvaluateModel: igaEvaluateModel as Handler,
  renderMeshSoftware: renderMeshSoftware as Handler,
  promoteMeshToBrep: promoteMeshToBrep as Handler,
  repairMesh: repairMesh as Handler,
  diagnoseMeshSurface: diagnoseMeshSurface as Handler,
  repairMeshSurface: repairMeshSurface as Handler,
  exportSvgSilhouette: exportSvgSilhouette as Handler,
  exportDrawingSheet: exportDrawingSheet as Handler,
  buildPrimitivesFile: buildPrimitivesFile as Handler,
  exportTessellatedStl: exportTessellatedStl as Handler,
  analyzePassages: analyzePassages as Handler,
  checkPrintability: checkPrintability as Handler,
  checkWallLayers: checkWallLayers as Handler,
  checkDraft: checkDraft as Handler,
  weldedSourceMesh: weldedSourceMesh as Handler,
  measureMeshDeviation: measureMeshDeviation as Handler,
  bakeMeshEdits: bakeMeshEdits as Handler,
  decodeGltfGeometry: decodeGltfGeometry as Handler,
  convertScadViaWasm: convertScadViaWasm as Handler,
  renderScadTextSvg: renderScadTextSvg as Handler,
};

function isOcctReset(err: unknown): boolean {
  return err instanceof Error && /^OCCT crashed .*the kernel has been reset/s.test(err.message);
}

process.on("message", (msg: KernelRequest) => {
  void (async () => {
    const { id, fn, args } = msg;
    try {
      const handler = handlers[fn as keyof DocumentPipeline];
      if (!handler) throw new Error(`kernel-worker: unknown function "${fn}"`);
      const decodedArgs = args.map(unmarshal);
      let result: unknown;
      try {
        result = await handler(...decodedArgs);
      } catch (first) {
        if (!isOcctReset(first)) throw first;
        // An OCCT WASM trap already reset the singleton (`wrapOcctFault`), so a
        // second attempt runs on a fresh module. Every handler is a pure
        // function of its arguments, so one retry is safe; a document's cached
        // entry belongs to the dead instance and is dropped (not disposed —
        // the old heap is corrupt).
        if (process.env.CAD_PREVIEW_KERNEL_TRACE) console.error(`[kernel-retry] ${fn}: ${(first as Error).message}`);
        if (fn === "loadBRepCachedForDocument" && typeof decodedArgs[0] === "string") brepCacheByDocument.delete(decodedArgs[0]);
        result = await handler(...decodedArgs);
      }
      const response: KernelResponse = { id, ok: true, result: marshal(result) };
      process.send?.(response);
    } catch (err) {
      // Opt-in diagnostics (CAD_PREVIEW_KERNEL_TRACE, set by the integration
      // harness): the JS stack names the failing OCCT binding, which the bare
      // message of a wasm trap does not.
      if (process.env.CAD_PREVIEW_KERNEL_TRACE) console.error(`[kernel-error] ${fn}: ${err instanceof Error ? err.stack : String(err)}`);
      const response: KernelResponse = {
        id,
        ok: false,
        error: {
          message: err instanceof Error ? err.message : String(err),
          ...(err instanceof Error && err.name && err.name !== "Error" ? { name: err.name } : {}),
        },
      };
      process.send?.(response);
    }
  })();
});
