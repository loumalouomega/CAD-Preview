/**
 * Which WASM kernels have actually been used — the status bar's "OCCT ready ·
 * Gmsh ready" line.
 *
 * Pure (no vscode, no child process), so the rules are unit-testable apart from
 * the client that feeds them. The kernels load lazily and live in a forked child,
 * so "ready" cannot be read off any flag: it is INFERRED from calls. A kernel is
 * `ready` only after a call that needs it has SUCCEEDED in the worker, and `idle`
 * again whenever the child dies (the next call respawns it cold). A document that
 * never touches a kernel — a plain mesh open — legitimately reads "idle", which
 * is the lazy-WASM invariant showing through, not a fault.
 *
 * `KERNELS_BY_FUNCTION` is typed over the real `DocumentPipeline` key set, so a
 * new pipeline function is a compile error until someone says which kernels it
 * touches. Each entry is the set the function DEFINITELY touches — never a guess
 * upward: under-reporting leaves a kernel "idle", over-reporting would claim a
 * load that did not happen. (That is why `generateMesh` lists only Gmsh: whether
 * fTetWild also ran depends on the options, and `repairMesh` is the one call that
 * always uses it.)
 */

import type { DocumentPipeline } from "./kernelClient";

export type Kernel = "occt" | "gmsh" | "meshio" | "ftetwild" | "mmg" | "openscad";
export type KernelPhase = "idle" | "loading" | "ready";
export type KernelState = Record<Kernel, KernelPhase>;

export const KERNEL_LABELS: Record<Kernel, string> = {
  occt: "OCCT",
  gmsh: "Gmsh",
  meshio: "meshio++",
  ftetwild: "fTetWild",
  mmg: "MMG",
  openscad: "OpenSCAD",
};

/** Display order: the two everyday kernels first. */
export const KERNEL_ORDER: readonly Kernel[] = ["occt", "gmsh", "meshio", "ftetwild", "mmg", "openscad"];

const O: Kernel[] = ["occt"];
const G: Kernel[] = ["gmsh"];
const M: Kernel[] = ["meshio"];
const NONE: Kernel[] = [];

export const KERNELS_BY_FUNCTION: Record<keyof DocumentPipeline, readonly Kernel[]> = {
  loadBRep: O,
  exportBRep: O,
  generateMesh: G,
  exportMeshFormat: G,
  exportMdpa: G,
  // Gmsh meshes; the domain cells are then labelled by the meshio++ partitioner.
  exportMdpaPartitioned: [...G, ...M],
  computeHandoffFacts: G,
  exportGeoUnrolled: G,
  computeMassProperties: O,
  computeBom: O,
  computeHoleTable: O,
  findSmallFeatures: O,
  measureEntitySizes: O,
  checkHexReadiness: O,
  getEntityFacts: O,
  hitTest: O,
  measureEntities: O,
  measureExact: O,
  measureRules: O,
  checkPartRemoval: O,
  faceOutline: O,
  locateEdgeReferences: O,
  edgesForReference: O,
  sketchCurveIds: O,
  planAssemblySteps: O,
  checkInterference: O,
  checkInterferenceAll: O,
  checkInterferenceAllOverPoses: O,
  findInterfaces: O,
  rebindPartsAcrossOps: O,
  rebindPartsAcrossSave: O,
  comparePartsRevision: O,
  findBlendSize: O,
  resolveBucketSelector: O,
  selectEntitiesBRep: O,
  synthesizeSelector: O,
  resolvePartSelectors: O,
  // Browser render + an in-process B-rep load; no separate WASM kernel of its own.
  renderSnapshot: O,
  isRenderAvailable: NONE,
  searchStandardParts: NONE,
  downloadStandardPart: NONE,
  compareModels: O,
  convertToStlBoundary: M,
  convertToStlBoundaryWithRegions: M,
  convertFoamCaseToStlBoundary: M,
  exportViaMeshio: M,
  readMeshioMetadata: M,
  checkMeshQuality: M,
  checkMeshConformity: M,
  checkTetrahedra: M,
  analyzeSurfaceMesh: M,
  analyzeSurfaceGeometry: M,
  meshAdjacency: M,
  registerMeshes: M,
  measureScan: M,
  deviationScan: M,
  alignScan: M,
  surfaceSections: M,
  surfaceEdit: M,
  scanToCad: M,
  readMeshioDataInfo: M,
  readSizeFieldSamples: M,
  readMeshioProvenance: M,
  coarsenStlBoundary: ["mmg"],
  runMeshioOps: M,
  remeshMesh: ["meshio", "mmg"],
  loadBRepCachedForDocument: O,
  disposeBRepCacheForDocument: NONE,
  resolveAssemblyTreeForDocument: O,
  readStepFaceColours: O,
  readStepLayerFacts: O,
  readStepPmiFacts: O,
  readFcstdSetups: O,
  extractFlowVolumeModel: O,
  computeCurvature: O,
  computeSymmetry: O,
  // PlaneGCS WASM (sketch solver) is not one of the six status-bar kernels.
  solveSketch: NONE,
  unfoldSheetMetal: O,
  readMeshioFieldValues: M,
  checkMeshHealth: O,
  checkBrepHealth: O, // OCCT always; meshio++ only with the opt-in sampled self-intersection — listed by what it DEFINITELY touches
  rebuildBrepFromSurface: ["occt", "ftetwild", "gmsh", "meshio"],
  recognizePrimitives: O,
  segmentMeshSurface: M,
  fitMeshToCad: M,
  meshCadSurfaceModel: M,
  projectMeshToCad: M,
  growPrismLayersModel: M,
  igaSampleModel: M,
  igaRefineModel: M,
  igaEvaluateModel: M,
  renderMeshSoftware: M,
  fitMeshRegion: NONE, // pure TypeScript over triangles — no WASM at all
  promoteMeshToBrep: O,
  repairMesh: ["ftetwild", "gmsh"],
  diagnoseMeshSurface: M,
  repairMeshSurface: M,
  exportSvgSilhouette: O,
  exportDrawingSheet: O,
  buildPrimitivesFile: O,
  exportTessellatedStl: O,
  analyzePassages: O,
  checkDraft: O, // OCCT only for a B-rep source — listed by what it DEFINITELY touches
  weldedSourceMesh: O,
  checkPrintability: O,
  checkWallLayers: O, // OCCT only for a B-rep source — listed by what it DEFINITELY touches
  measureMeshDeviation: G, // OCCT only for a B-rep reference — listed by what it DEFINITELY touches
  bakeMeshEdits: NONE, // pure three.js mesh-edit replay (headless mesh-edit replay)
  decodeGltfGeometry: NONE, // Draco / meshopt decoders: their own WASM, not one of the four tracked kernels
  convertScadViaWasm: ["openscad"],
  renderScadTextSvg: ["openscad"],
};

export function kernelsFor(fn: string): readonly Kernel[] {
  return (KERNELS_BY_FUNCTION as Record<string, readonly Kernel[] | undefined>)[fn] ?? NONE;
}

export function initialKernelState(): KernelState {
  return { occt: "idle", gmsh: "idle", meshio: "idle", ftetwild: "idle", mmg: "idle", openscad: "idle" };
}

export type KernelEvent =
  | { type: "start"; fn: string }
  | { type: "success"; fn: string }
  | { type: "failure"; fn: string }
  /** The child exited, was killed (cancel/watchdog) or crashed — every kernel is gone with it. */
  | { type: "reset" };

/**
 * Pure reducer. Returns the SAME object when nothing changed so callers can
 * cheaply skip a broadcast (`next === prev`).
 */
export function reduceKernelState(prev: KernelState, ev: KernelEvent): KernelState {
  if (ev.type === "reset") {
    // Missing keys (a stripped-down harness state) read as idle, never active.
    return KERNEL_ORDER.every((k) => (prev[k] ?? "idle") === "idle") ? prev : initialKernelState();
  }
  const touched = kernelsFor(ev.fn);
  let next: KernelState | null = null;
  for (const k of touched) {
    let phase: KernelPhase = prev[k] ?? "idle";
    if (ev.type === "start") {
      // Never demote a kernel that is already warm just because another call started.
      if (prev[k] === "idle") phase = "loading";
    } else if (ev.type === "success") {
      phase = "ready";
    } else if (prev[k] === "loading") {
      // A failed call that was the one loading it leaves it cold again.
      phase = "idle";
    }
    if (phase !== prev[k]) (next ??= { ...prev })[k] = phase;
  }
  return next ?? prev;
}

/**
 * The status bar's text and colour bucket for a state.
 *   - nothing active → "Kernels idle"
 *   - otherwise "OCCT ready · Gmsh loading…", listing only the non-idle kernels
 */
export function describeKernelState(state: KernelState): { text: string; tone: "idle" | "loading" | "ready" } {
  // A missing key (an older host or a stripped-down harness posting a
  // five-kernel state) reads as idle — never as a phantom "X loading…".
  const active = KERNEL_ORDER.filter((k) => (state[k] ?? "idle") !== "idle");
  if (active.length === 0) return { text: "Kernels idle", tone: "idle" };
  const text = active.map((k) => `${KERNEL_LABELS[k]} ${state[k] === "ready" ? "ready" : "loading…"}`).join(" · ");
  return { text, tone: active.some((k) => state[k] === "loading") ? "loading" : "ready" };
}
