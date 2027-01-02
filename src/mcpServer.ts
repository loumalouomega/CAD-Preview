/**
 * Standalone stdio MCP server exposing the extension's headless pipeline —
 * load/edit/mesh/export CAD models with no VS Code. Bundled by esbuild to
 * `dist/mcp-server.js` (see `esbuild.mjs`'s `mcpConfig`); register it with
 * an MCP client via `node dist/mcp-server.js`. See `doc/mcp-server.md`.
 */

// stdout IS the JSON-RPC channel: both Emscripten WASM modules (OCCT, Gmsh)
// print through console.log/info/warn by default, which would corrupt the
// protocol stream the instant a model loads. Rebind them to stderr BEFORE
// anything can initialize a WASM factory. StdioServerTransport writes to
// process.stdout directly, so it is unaffected.
const IS_CLI_ENTRY =
  typeof require !== "undefined" &&
  typeof module !== "undefined" &&
  require.main === module &&
  process.env.CAD_PREVIEW_MCP_NO_START !== "1";

if (IS_CLI_ENTRY) {
  /* eslint-disable no-console */
  console.log = console.error.bind(console);
  console.info = console.error.bind(console);
  console.warn = console.error.bind(console);
  console.debug = console.error.bind(console);
  /* eslint-enable no-console */
}

import * as path from "path";
import { randomUUID } from "node:crypto";
import { FINISH_TYPES, WELD_SIDES, WELD_TYPES } from "./drawingSymbols";
import { summarizeZodParam, type RegisteredToolMeta } from "./docRefGenerator";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildPreviewAppShell, listPreviewPages, readPreviewPage, storePreviewPage } from "./mcpAppPreview";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerRequest, ServerNotification } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { SnapshotClipInput } from "./snapshotOptions";
import { errorToolResult, mergeFieldsIntoResult, mergeWarningsIntoResult, splitUnknownKeys, unknownKeyWarnings } from "./mcpErrors";
import { CONFIGURATION_PARAM_TOOLS } from "./configurations";
import {
  measureMeshTool,
  analyzeDeviationTool,
  registerLandmarksTool,
  findSymmetryPlaneTool,
  autoAlignScanTool,
  meshSectionsTool,
  meshSilhouetteTool,
  fitMeshCurvesTool,
  clipMeshTool,
  offsetMeshSurfaceTool,
  flipMeshNormalsTool,
  removeMeshIslandsTool,
  shrinkwrapMeshTool,
  constrainPrimitivesTool,
  writeStepElementsTool,
  profileToSolidTool,
  fitCadIterateTool,
} from "./mcpScanTools";
import { REVISION_GUARDED_TOOLS, assertRevision, currentRevision, lockKey, withSidecarLock } from "./mcpRevision";
import { AsyncLocalStorage } from "async_hooks";
import { createKernelClient, JobCancelledError, type JobOptions, type ScopedPipeline } from "./kernelClient";
import { createKernelLanes } from "./kernelLanes";
import { KERNELS_BY_FUNCTION } from "./kernelActivity";
import {
  describeCapabilities,
  OP_PARAM_DOCS,
  allOpKinds,
  loadModel,
  getMassProperties,
  generateBomTool,
  frameCutListTool,
  exportFrameMeshTool,
  frameJoinReviewTool,
  generateHoleTableTool,
  findSmallFeaturesTool,
  featureSizesTool,
  hexReadinessTool,
  inspectEntity,
  measureTool,
  measureExactTool,
  checkToleranceTool,
  checkInterferenceTool,
  checkInterferenceAllTool,
  checkPoseSweepTool,
  setNamedPose,
  deleteNamedPose,
  setJoint,
  deleteJoint,
  findInterfacesTool,
  resolveSelectorTool,
  selectEntitiesTool,
  synthesizeSelectorTool,
  renderSnapshotTool,
  showPreviewTool,
  renderOpsPrefixTool,
  hitTestTool,
  screenshotShapeTool,
  type SnapshotView,
  listParametricScripts,
  listFrameProfiles,
  listMeshPresets,
  listScadParameters,
  convertScadTool,
  applyMeshPreset,
  recommendedMeshSize,
  saveMeshPreset,
  listStandardHoleSizes,
  listWorkspaceModels,
  searchStandardPartsTool,
  downloadStandardPartTool,
  compareModelsTool,
  comparePartRevision,
  carryParts,
  checkMeshHealthTool,
  checkBrepHealthTool,
  rebuildBrepFromSurfaceTool,
  recognizePrimitivesTool,
  decomposeToPrimitivesTool,
  fitMeshRegionTool,
  segmentMeshSurfaceTool,
  fitMeshToCadTool,
  igaSampleTool,
  meshCadSurfaceTool,
  igaRefineTool,
  igaEvaluateTool,
  transformMeshTool,
  remeshMeshTool,
  inspectMeshioFieldsTool,
  checkMeshConformityTool,
  checkTetrahedraTool,
  findMeshIntersectionsTool,
  measureMeshThicknessTool,
  selectMeshRegionTool,
  analyzeSurfaceGeometryTool,
  meshAdjacencyTool,
  registerMeshesTool,
  projectToCadTool,
  growPrismLayersTool,
  pinAnnotation,
  promoteMeshToBrepTool,
  repairMeshTool,
  diagnoseMeshTool,
  repairMeshSurfaceTool,
  exportSvgSilhouetteTool,
  exportDrawingSheetTool,
  batchExportTool,
  checkHandoffManifestTool,
  generatePrepReportTool,
  exportTechnicalDrawingTool,
  getState,
  applyEditOps,
  importSvgTool,
  importDxfTool,
  addTextTool,
  nacaSectionTool,
  wingFromSectionsTool,
  runParametricScriptTool,
  removeEditOp,
  diagnosticsReport,
  setEditOpState,
  moveEditOp,
  runSavedScript,
  saveParametricScript,
  setVariables,
  importVariables,
  setConfiguration,
  sweepVariablesTool,
  findVariableRangeTool,
  configurationScope,
  setPart,
  setPlane,
  listLayers,
  setLayer,
  assignLayer,
  setMeshOptions,
  createWakeRegion,
  inspectStepPmiTool,
  inspectFemSetupTool,
  extractFlowVolumeTool,
  checkCurvatureTool,
  unfoldSheetMetalTool,
  findSymmetryTool,
  cutSymmetryHalfTool,
  solveSketchTool,
  checkSketchTool,
  sketchDimensionTool,
  trimExtendSketchTool,
  generateMeshTool,
  exportMeshTool,
  cadJobStatusTool,
  cadJobCancelTool,
  compareMeshRefinementTool,
  estimateMeshBudgetTool,
  checkMeshQualityTool,
  analyzePassagesTool,
  checkPrintabilityTool,
  checkDraftTool,
  findWaterlineTool,
  measureMeshDeviationTool,
  saveSheetTemplate,
  listSheetTemplates,
  exportBRepTool,
  exportTessellatedStlTool,
  saveModelTool,
  savePreprocessTool,
  loadPreprocessTool,
  type ToolContext,
  type OwnedJobControl,
  type OwnedJobRecord,
  type ProgressCallback,
} from "./mcpTools";
import { analyzeTolerances, checkDesignRules, deleteDesignRule, setDesignRule } from "./mcpRuleTools";
import { checkPartRemoval, deleteExplodedView, planDisassembly, setExplodedView } from "./mcpAssemblyTools";
import { addPipeNetwork } from "./mcpPipeNetworkTool";
import { sketchFromFace, sketchUseEdge } from "./mcpSketchFaceTool";
import { createSketchFollower, setSketchFollower, withSketchNotes } from "./mcpSketchFollow";
import type { MeshRepairOptions } from "./meshRepairService";
import { HOLE_STANDARDS } from "./holeStandards";
import { NAMED_VIEW_NAMES } from "./viewDirections";
import type { MeshOptions } from "./meshOptions";

// The bundle lives in dist/ next to the WASM binaries; getOcct/getGmsh read
// `<extensionPath>/dist/*.wasm`, so extensionPath is the bundle dir's parent
// (the repo root, or the installed extension dir). Overridable for unusual
// layouts.
const extensionPath = process.env.CAD_PREVIEW_ROOT ?? path.join(__dirname, "..");

// Every WASM-touching pipeline call now routes through a forked child
// process (roadmap "OCCT in a forked child process", Phase 0+1 — see
// AGENTS.md) rather than calling occtService.ts/gmshService.ts/etc.
// directly: `createKernelClient` returns an object satisfying the exact same
// `Pipeline` shape `mcpTools.ts` already consumes, so `mcpTools.ts` itself
// needed zero changes. This gives the server two things it never had
// in-process — a hung/crashed WASM call can be killed without wedging the
// whole server, and a genuinely corrupted WASM heap (not just a cleanly
// thrown, regex-detected abort) can no longer poison a later, unrelated
// call, since the next call after a dead child transparently respawns a
// fresh one.
//
// Roadmap "Document-scoped jobs and cancellation": every tool call runs
// inside `jobScope` (see `wrap()`), carrying the MCP request's own id and
// `extra.signal`. `ctx.pipeline` resolves each kernel method against that
// scope, so a client's `notifications/cancelled` cancels exactly that
// request's queued/running kernel work — the same owner-scoped mechanism the
// extension host uses — without threading a context through 50+ handlers.
const memoryLimitMb = Number(process.env.CAD_PREVIEW_KERNEL_MEMORY_LIMIT_MB) > 0 ? Number(process.env.CAD_PREVIEW_KERNEL_MEMORY_LIMIT_MB) : 0;
const kernelClient = createKernelClient(extensionPath, { memoryLimitMb });
const jobScope = new AsyncLocalStorage<JobOptions>();
const scopedByJob = new WeakMap<JobOptions, ScopedPipeline>();
const ownedJobs = new Map<string, { record: OwnedJobRecord; controller?: AbortController }>();
const ownedJobKey = (ownerId: string, requestId: string) => `${ownerId}\0${requestId}`;
const jobControl: OwnedJobControl = {
  async runOwnedJob<T>(identity: { ownerId: string; requestId: string; jobId?: string }, action: () => Promise<T>) {
    if (!identity.ownerId.trim() || !identity.requestId.trim()) throw new Error("Owned CAD jobs require stable ownerId and requestId values.");
    const key = ownedJobKey(identity.ownerId, identity.requestId);
    if (ownedJobs.has(key)) throw new Error("A CAD job with this ownerId/requestId is already recorded; refusing to dispatch it again.");
    const record: OwnedJobRecord = {
      version: 1,
      jobId: identity.jobId ?? randomUUID(),
      ownerId: identity.ownerId,
      requestId: identity.requestId,
      state: "queued",
    };
    const controller = new AbortController();
    const parentSignal = jobScope.getStore()?.signal;
    const abortFromParent = () => controller.abort(parentSignal?.reason);
    if (parentSignal?.aborted) abortFromParent();
    else parentSignal?.addEventListener("abort", abortFromParent, { once: true });
    ownedJobs.set(key, { record, controller });
    while (ownedJobs.size > 500) {
      const oldest = ownedJobs.entries().next().value as [string, { record: OwnedJobRecord; controller?: AbortController }] | undefined;
      if (!oldest || ["queued", "running", "cancelling"].includes(oldest[1].record.state)) break;
      ownedJobs.delete(oldest[0]);
    }
    record.state = "running";
    record.startedAt = Date.now();
    try {
      const result = await jobScope.run({ owner: `owned-cad-${key}`, signal: controller.signal }, action);
      record.state = "succeeded";
      return result;
    } catch (error) {
      record.state = controller.signal.aborted || error instanceof JobCancelledError ? "cancelled" : "failed";
      record.message = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      record.finishedAt = Date.now();
      controller.signal.removeEventListener("abort", abortFromParent);
      const entry = ownedJobs.get(key);
      if (entry) delete entry.controller;
    }
  },
  jobStatus(ownerId, requestId) {
    const entry = ownedJobs.get(ownedJobKey(ownerId, requestId));
    return entry ? { ...entry.record } : undefined;
  },
  cancelOwnedJob(ownerId, requestId) {
    const key = ownedJobKey(ownerId, requestId);
    const entry = ownedJobs.get(key);
    if (!entry) return undefined;
    if (entry.record.state === "queued" || entry.record.state === "running") {
      entry.record.state = "cancelling";
      entry.controller?.abort(new JobCancelledError("export_mesh"));
      kernelClient.cancel({ owner: `owned-cad-${key}` });
    }
    return { ...entry.record };
  },
};
const pipeline: ToolContext["pipeline"] = new Proxy(kernelClient, {
  get(target, key, receiver) {
    const opts = jobScope.getStore();
    if (!opts || typeof key !== "string" || !(key in KERNELS_BY_FUNCTION)) return Reflect.get(target, key, receiver);
    let scoped = scopedByJob.get(opts);
    if (!scoped) {
      scoped = target.withJob(opts);
      scopedByJob.set(opts, scoped);
    }
    return (scoped as unknown as Record<string, unknown>)[key];
  },
});
const ctx: ToolContext = {
  extensionPath,
  jobControl,
  pipeline,
  // A batch or sweep may start extra kernel processes; they carry the request's own signal.
  lanes: createKernelLanes({
    extensionPath,
    main: pipeline,
    memoryLimitMb,
    setting: () => Number(process.env.CAD_PREVIEW_PARALLEL_JOBS ?? 0),
    jobOptions: () => jobScope.getStore(),
  }),
};

setSketchFollower(createSketchFollower(ctx));

const INSTRUCTIONS = [
  "CAD-Preview — headless CAD modeling via sidecar-persisted edit ops.",
  "Every path/outputPath is absolute. The CAD source file is never written except by the explicit opt-in save_model tool (STEP/IGES/BREP only) — edits, parts, annotations and mesh options otherwise live in sidecars next to it (<model>.edits.json etc.) and are replayed on open in VS Code.",
  "Tools report facts (numbers, entity inventories, images, warnings) — you render the verdict. A supported:false response or a tool/network failure is need-more-info, never a silent pass or fail.",
  "Call describe_capabilities first (or read cad-preview://capabilities) for the full op catalog with per-kind parameter docs, B-rep-only/topology-changing flags, entity-id scheme and headless limitations. Prefer the resource if your client auto-attaches it. Pass ops as raw JSON with an op kind field — they are validated by the same tolerant gate the extension uses.",
  "render_snapshot images (and compare_models includeSnapshots ones) are diagnostic, not authoritative — convert a visual concern into an inspect/measure check before treating anything as validated.",
].join(" ");

const server = new McpServer({ name: "cad-preview", version: "1.0.0" }, { instructions: INSTRUCTIONS });

// Unknown-parameter warnings, applied once for every tool instead of at ~70
// registration sites. The SDK builds a stripping z.object from a plain shape,
// so a misspelled key vanishes before any handler runs and the call "succeeds"
// doing something else. Re-register such tools with a loose object (extras
// survive parsing), hand the handler exactly the declared keys it always got,
// and report the rest as a warning with the nearest declared key. Warn-only on
// purpose: some clients add keys of their own (see src/mcpErrors.ts).
export const REGISTERED_TOOLS: RegisteredToolMeta[] = [];

export const MCP_WRITE_TOOLS: ReadonlySet<string> = new Set([
  ...Object.keys(REVISION_GUARDED_TOOLS),
  "save_model",
  "export_brep",
  "export_frame_mesh",
  "export_mesh",
  "export_tessellated_stl",
  "export_svg_silhouette",
  "export_technical_drawing",
  "export_drawing_sheet",
  "batch_export",
  "generate_mesh",
  "remesh_mesh",
  "transform_mesh",
  "promote_mesh_to_brep",
  "extract_flow_volume",
  "repair_mesh",
  "repair_mesh_surface",
  "fit_mesh_to_cad",
  "rebuild_brep_from_surface",
  "mesh_cad_surface",
  "iga_refine",
  "decompose_to_primitives",
  "download_standard_part",
  "save_preprocess",
  "load_preprocess",
  "save_parametric_script",
  "save_mesh_preset",
  "save_sheet_template",
]);

function recordToolMeta(name: string, description: string, shape: Record<string, unknown> | undefined): void {
  const params = shape
    ? Object.entries(shape).map(([paramName, schema]) => ({
        name: paramName,
        ...summarizeZodParam(schema),
      }))
    : [];
  REGISTERED_TOOLS.push({ name, description, params });
}

{
  const baseRegisterTool = server.registerTool.bind(server) as (name: string, config: any, cb: any) => unknown;
  (server as unknown as { registerTool: typeof baseRegisterTool }).registerTool = (name, config, cb) => {
    const shape = config?.inputSchema;
    const desc = typeof config?.description === "string" ? config.description : "";
    // No schema (describe_capabilities) or an already-built zod schema: untouched.
    if (!shape || typeof shape !== "object" || typeof shape.safeParse === "function" || "_zod" in shape) {
      recordToolMeta(name, desc, undefined);
      return baseRegisterTool(name, config, cb);
    }
    // Revision guard (src/mcpRevision.ts): a tool that writes a sidecar gains
    // an optional `expectedRevision`, injected here once rather than into 11
    // registrations. The check, the handler and its write run under one lock
    // per (model, sidecar), so two concurrent callers cannot both pass.
    const guardKind = REVISION_GUARDED_TOOLS[name];
    const fullShape = guardKind
      ? {
          ...shape,
          expectedRevision: z
            .string()
            .optional()
            .describe(
              `Optimistic guard: the ${guardKind} revision from get_state (or a previous write's \`revision\`). If the ${guardKind} sidecar has changed since, the call is refused with code stale-revision and nothing is written. Omit to overwrite regardless.`
            ),
        }
      : shape;
    // Design table (src/configurations.ts): a read-only export/meshing tool
    // gains an optional `configuration`, injected once here. The handler runs
    // inside `configurationScope`, the single seam `readEditsResolved` reads,
    // so the named configuration is evaluated WITHOUT touching the stored
    // activeConfiguration.
    const takesConfiguration = CONFIGURATION_PARAM_TOOLS.includes(name);
    const shapeWithConfiguration = takesConfiguration
      ? {
          ...fullShape,
          configuration: z
            .string()
            .optional()
            .describe(
              "Design table: evaluate the model with this named configuration's variable overrides instead of the stored active one (set_configuration defines them). The stored activeConfiguration is not changed. Omit to use the active configuration (or the plain variables when none is active)."
            ),
        }
      : fullShape;
    recordToolMeta(name, desc, shapeWithConfiguration as Record<string, unknown>);
    const known = Object.keys(shapeWithConfiguration);
    return baseRegisterTool(name, { ...config, inputSchema: z.looseObject(shapeWithConfiguration) }, async (rawArgs: unknown, extra: unknown) => {
      let args = rawArgs;
      let scopedConfiguration: string | undefined;
      if (takesConfiguration && rawArgs && typeof rawArgs === "object") {
        const { configuration, ...rest } = rawArgs as Record<string, unknown>;
        if (typeof configuration === "string" && configuration !== "") scopedConfiguration = configuration;
        args = rest;
      }
      const called = async (a: unknown, e: unknown) => (scopedConfiguration === undefined ? cb(a, e) : configurationScope.run({ configuration: scopedConfiguration }, () => cb(a, e)));
      // A sketch that could not follow its variables or its model edge is reported by whichever tool read it.
      const inner = async (a: unknown, e: unknown) => {
        const { result, warnings } = await withSketchNotes(() => called(a, e));
        return mergeWarningsIntoResult(result, warnings);
      };
      const { kept, unknown } = splitUnknownKeys(args, known);
      if (!guardKind) {
        const result = await inner(kept, extra);
        return mergeWarningsIntoResult(result, unknownKeyWarnings(unknown, known));
      }
      const { expectedRevision, ...handlerArgs } = kept as Record<string, unknown> & { expectedRevision?: unknown };
      const modelFile = typeof handlerArgs.path === "string" ? handlerArgs.path : null;
      if (modelFile === null) {
        const result = await inner(handlerArgs, extra);
        return mergeWarningsIntoResult(result, unknownKeyWarnings(unknown, known));
      }
      const dryRun = handlerArgs.dryRun === true;
      let result = await withSidecarLock(lockKey(modelFile, guardKind), async () => {
        try {
          if (typeof expectedRevision === "string" && !dryRun) await assertRevision(modelFile, guardKind, expectedRevision);
        } catch (err) {
          return errorToolResult(err);
        }
        const res = await inner(handlerArgs, extra);
        // Report the post-write revision so a caller can chain writes without
        // another get_state. Read inside the lock, so it is this call's write.
        return !dryRun && !(res as { isError?: boolean }).isError
          ? mergeFieldsIntoResult(res, { revision: await currentRevision(modelFile, guardKind) })
          : res;
      });
      result = mergeWarningsIntoResult(result, unknownKeyWarnings(unknown, known));
      return result;
    });
  };
}

server.registerResource(
  "capabilities",
  "cad-preview://capabilities",
  {
    title: "CAD-Preview capabilities",
    description: "Full op catalog with per-kind parameter docs, entity-id scheme and headless limitations. Same content as the describe_capabilities tool, same source.",
    mimeType: "application/json",
  },
  async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(describeCapabilities(), null, 2) }],
  })
);

server.registerResource(
  "op",
  new ResourceTemplate("cad-preview://op/{kind}", {
    list: async () => ({
      resources: allOpKinds().map((kind) => ({
        uri: `cad-preview://op/${kind}`,
        name: kind,
        description: OP_PARAM_DOCS[kind as keyof typeof OP_PARAM_DOCS] ?? kind,
        mimeType: "application/json",
      })),
    }),
  }),
  {
    title: "CAD-Preview op",
    description: "Parameters for one EditOp kind. Same source as describe_capabilities.",
    mimeType: "application/json",
  },
  async (uri, { kind }) => {
    const caps = describeCapabilities();
    const op = (caps.ops as Array<{ op: string }>).find((o) => o.op === kind);
    if (!op) throw new Error(`Unknown op kind: ${kind} (see cad-preview://capabilities for the full catalog)`);
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(op, null, 2) }] };
  }
);

server.registerResource(
  "preview",
  new ResourceTemplate("ui://cad-preview/preview/{id}", {
    list: async () => ({
      resources: listPreviewPages().map((p) => ({
        uri: p.uri,
        name: `preview-${p.id}`,
        description: `CAD Preview inline 3D preview (${p.bytes} bytes)`,
        mimeType: "text/html",
      })),
    }),
  }),
  {
    title: "CAD Preview inline 3D preview",
    description: "Self-contained HTML page with a quantised mesh and minimal WebGL viewer, linked from show_preview's tool result via _meta['ui/resourceUri'].",
    mimeType: "text/html",
  },
  async (uri, { id }) => {
    const key = Array.isArray(id) ? id[0] : String(id ?? "");
    const html = readPreviewPage(key);
    if (!html) throw new Error(`Unknown or expired preview resource: ${uri.href} — call show_preview again to rebuild it.`);
    return { contents: [{ uri: uri.href, mimeType: "text/html", text: html }] };
  }
);

server.registerResource(
  "preview-app",
  "ui://cad-preview/preview-app",
  {
    title: "CAD Preview inline 3D preview (MCP App shell)",
    description: "Static MCP App shell for show_preview: completes the MCP Apps ui/initialize handshake and renders the quantised geometry streamed in the tool result's _meta['cad-preview/preview-data'].",
    mimeType: "text/html;profile=mcp-app",
  },
  async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/html;profile=mcp-app", text: buildPreviewAppShell() }],
  })
);

type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = { content: ToolContent[]; isError?: boolean; _meta?: Record<string, unknown> };

/** A tool result may carry `images` (base64 PNGs) alongside its JSON facts —
 * `render_snapshot` is the only producer today, but this is general-purpose:
 * any future image-returning tool follows the same shape. `wrap()` emits one
 * text block (images summarized as `[{label, mimeType}]`, base64 omitted so
 * the JSON payload doesn't double the response size) plus one `{type:
 * "image"}` content block per image — the SDK's `CallToolResultSchema`
 * already supports an image content type (`@modelcontextprotocol/sdk`
 * 1.29.0's `ImageContentSchema`). */
interface WithImages {
  images?: Array<{ label: string; mimeType: string; dataBase64: string }>;
}

function hasImages(result: unknown): result is WithImages {
  return typeof result === "object" && result !== null && Array.isArray((result as WithImages).images);
}

type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/** Wraps a handler: JSON result → text content block (+ image blocks for a
 * result carrying `images`), thrown Error → isError. The handler's second
 * parameter is a progress-report callback — a no-op unless the calling MCP
 * client opted in via `_meta.progressToken` on its `tools/call` request
 * (`extra.sendNotification`/`extra._meta.progressToken`, the exact pattern
 * the SDK's own `examples/server/progressExample.js` demonstrates). */
function wrap<A>(
  handler: (args: A, onProgress: ProgressCallback) => Promise<unknown> | unknown
): (args: A, extra: ToolExtra) => Promise<ToolResult> {
  return async (args: A, extra: ToolExtra) => {
    const onProgress: ProgressCallback = (p) => {
      const token = extra?._meta?.progressToken;
      if (token === undefined) return;
      void extra.sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, progress: p.progress, total: p.total, message: p.message },
      });
    };
    try {
      const job: JobOptions = { owner: `mcp-${String(extra?.requestId ?? "local")}`, signal: extra?.signal };
      const result = await jobScope.run(job, () => handler(args, onProgress));
      // Optional internal `_mcpMeta` field: lifted onto the MCP tool-result
      // `_meta` object (MCP Apps' `ui/resourceUri` link) and stripped from
      // the JSON text payload.
      const rawMeta =
        typeof result === "object" && result !== null && typeof (result as { _mcpMeta?: unknown })._mcpMeta === "object" && (result as { _mcpMeta?: unknown })._mcpMeta !== null
          ? ((result as { _mcpMeta: Record<string, unknown> })._mcpMeta)
          : undefined;
      let cleanResult = result;
      if (rawMeta) {
        const { _mcpMeta: _lifted, ...rest } = result as Record<string, unknown>;
        void _lifted;
        cleanResult = rest;
      }
      const content: ToolContent[] = [];
      if (hasImages(cleanResult)) {
        const { images, ...rest } = cleanResult;
        content.push({ type: "text", text: JSON.stringify({ ...rest, images: images?.map((i) => ({ label: i.label, mimeType: i.mimeType })) }, null, 2) });
        for (const img of images ?? []) content.push({ type: "image", data: img.dataBase64, mimeType: img.mimeType });
      } else {
        content.push({ type: "text", text: JSON.stringify(cleanResult, null, 2) });
      }
      return rawMeta ? { content, _meta: rawMeta } : { content };
    } catch (err) {
      // Coded failure: original message first, `structuredContent` carries
      // {code, message, hint?, retryable} (src/mcpErrors.ts).
      return errorToolResult(err);
    }
  };
}

const modelPath = z.string().describe("Absolute path to the CAD model file");
const sheetFieldsSchema = z
  .object({
    author: z.string().optional(),
    drawingNumber: z.string().optional(),
    revision: z.string().optional(),
    material: z.string().optional(),
  })
  .optional()
  .describe("Title-block fields; each adds a cell only when present");
const sheetSectionSchema = z.object({
  id: z.string().describe("Stable section id, used in the report and the SVG group id"),
  label: z.string().optional().describe("Drawn label, e.g. A—A (default: the id)"),
  view: z.string().describe("Parent view the section is marked on; the section itself is drawn looking along the plane normal"),
  origin: z.tuple([z.number(), z.number(), z.number()]).optional().describe("A point on the cutting plane, in model millimetres"),
  normal: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Cutting-plane normal; the negative side is kept unless flip is set"),
  flip: z.boolean().optional().describe("Keep the positive-normal side and look from -normal; with points, look from the left of the line"),
  points: z
    .array(z.tuple([z.number(), z.number(), z.number()]))
    .optional()
    .describe("In place of origin and normal: a stepped cutting line through these model points, as seen in the parent view. Cutting segments run one way and are joined by steps at right angles; the section is seen from the right of the line"),
});
const sheetHoleDimensionForm = z.enum(["chain", "baseline", "coordinate"]);
const sheetHoleDimensionSet = z.object({
  form: sheetHoleDimensionForm,
  view: z.string().optional().describe("Only in this view (default every view looking down the holes)"),
  holes: z.array(z.string()).optional().describe('Faces of the holes to dimension, e.g. ["face-7"] (default all)'),
  from: z
    .union([z.string(), z.tuple([z.number(), z.number(), z.number()])])
    .optional()
    .describe('Where values are read from: bottom-left (default), bottom-right, top-left, top-right, a hole face ("face-7") or a model point'),
  along: z.enum(["both", "horizontal", "vertical", "row"]).optional().describe("row = along a straight row of holes at any angle (default both)"),
});
const sheetHoleDimensionsSchema = z.union([sheetHoleDimensionForm, sheetHoleDimensionSet, z.array(z.union([sheetHoleDimensionForm, sheetHoleDimensionSet]))]);
const sheetHatchSchema = z.object({
  file: z.string().describe("Path of the .pat file; a relative path starts at the model's folder"),
  scale: z.number().positive().optional().describe("Enlarges the patterns. Their lengths are read as sheet millimetres; use 25.4 for a file in inches that does not say so"),
  use: z
    .record(z.string(), z.string())
    .optional()
    .describe('Part or material name → pattern name, and "*" for every other cut, e.g. { "*": "ANSI31", "Bush": "ANSI33" }. Omit for the first pattern of the file everywhere'),
});
const sheetExplodedSchema = z.record(
  z.string(),
  z.union([z.string(), z.object({ name: z.string().describe("Name of an exploded view of the model"), step: z.number().int().positive().optional().describe("The last step to play, from 1 (default: all)") })])
);
const sheetBreaksSchema = z.array(
  z.object({
    axis: z.enum(["x", "y", "z"]).describe("The model axis the part is long along"),
    from: z.number().describe("Where the left-out stretch begins on that axis, in model millimetres"),
    to: z.number().describe("Where it ends"),
    view: z.string().optional().describe("Only this view or named section (by id). Omit for every one that shows the axis, which keeps them aligned"),
  })
);
const sheetViewSectionSchema = z.object({
  origin: z.tuple([z.number(), z.number(), z.number()]),
  normal: z.tuple([z.number(), z.number(), z.number()]),
  flip: z.boolean().optional(),
});
// Deliberately loose op/options schemas: validateEditOp / validateMeshOptions
// are the real (tolerant, always-current) gates — duplicating the 44-kind op
// union in zod would drift against src/editOps.ts.
const rawOps = z
  .array(z.looseObject({ op: z.string() }))
  .describe("Raw EditOp objects — see describe_capabilities for each kind's fields");
const meshOptionsOverride = z
  .looseObject({})
  .optional()
  .describe("Partial MeshOptions override for this call only (not persisted)");
// Deliberately loose selector schemas: validateSelectorQuery is the real
// (tolerant, always-current) gate — duplicating the predicate union in zod
// would drift against src/selectorPredicate.ts. The shape below only carries
// the discriminator + field presence; finiteness, ranges, and the
// scene-requires-filter-or-rank rule are enforced by the gate.
const selectorFilterLeaf = z.union([
  z.object({ kind: z.literal("planar") }),
  z.object({ kind: z.literal("surfaceType"), type: z.string(), radius: z.number().optional(), tol: z.number().optional() }),
  // Rule leaves (Part membership defined by a rule, re-evaluated on every replay).
  z.object({
    kind: z.literal("box"),
    mode: z.enum(["inside", "intersects"]),
    min: z.tuple([z.number().nullable(), z.number().nullable(), z.number().nullable()]),
    max: z.tuple([z.number().nullable(), z.number().nullable(), z.number().nullable()]),
    tol: z.number().optional(),
  }),
  z.object({
    kind: z.literal("plane"),
    point: z.tuple([z.number(), z.number(), z.number()]),
    normal: z.tuple([z.number(), z.number(), z.number()]),
    tol: z.number().optional(),
  }),
  z.object({
    kind: z.literal("normal"),
    dir: z.tuple([z.number(), z.number(), z.number()]),
    toleranceDeg: z.number().optional(),
  }),
  z.object({ kind: z.literal("areaGte"), value: z.number() }),
  z.object({ kind: z.literal("areaLte"), value: z.number() }),
]);
const selectorFilterSchema = z
  .union([selectorFilterLeaf, selectorFilterLeaf.array().min(1).max(8)])
  .describe("One induced predicate or an AND-list (planar, surfaceType [+ radius], normal dir, area thresholds, and the rule leaves box {mode inside|intersects, min/max per axis, null = unbounded} and plane {point, normal, tol}) — evaluated against current-shape exact facts");
const selectorRankSchema = z
  .object({ by: z.literal("area"), order: z.enum(["max", "min"]), n: z.number().int().min(1) })
  .describe("Top-N by area over the (possibly filtered) faces, e.g. {by:'area',order:'max',n:1} for the largest");

server.registerTool(
  "describe_capabilities",
  {
    description:
      "The op catalog (all edit-op kinds with parameter docs and B-rep-only/topology-changing flags), entity-id scheme, export target matrix, mesh export formats, mesh option defaults, and headless limitations. Call this first.",
  },
  // No inputSchema means the SDK calls this with a single `extra` arg (no
  // `args`), an arity `wrap()` doesn't model (it always expects `(args,
  // onProgress)`) — and describe_capabilities is instant/pure, so a
  // progress callback would be meaningless here anyway. Inline instead.
  async () => ({ content: [{ type: "text" as const, text: JSON.stringify(describeCapabilities(), null, 2) }] })
);

server.registerTool(
  "load_model",
  {
    description:
      "Load a CAD model (with its sidecar edits replayed) and return its component tree, entity-id inventory (solid/face/edge/point ids for use as op operands), bounding box, and sidecar summary. B-rep sources (.step/.stp/.iges/.igs/.brep) get the full inventory; mesh formats return route info only.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => loadModel(ctx, args))
);

server.registerTool(
  "get_mass_properties",
  {
    description:
      "Volume, surface area, length, center of mass, and moments of inertia (about the centroid) for the whole model or one entity — B-rep sources via OCCT BRepGProp; STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX sources via headless triangle integration; 3MF and meshio-only formats via the boundary surface meshio++ extracts (marked surfaceDerived; volume is withheld unless that boundary is watertight, and bbox is included). Other mesh formats compute client-side in the webview instead.",
    inputSchema: {
      path: modelPath,
      entityId: z
        .string()
        .optional()
        .describe(
          "solid-N / face-N / edge-N id (B-rep), mesh-component-N / mesh-triangle-N / mesh-vertex-N id (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX), or a boundary-side mesh id for a meshio-only source; omit for the whole model"
        ),
    },
  },
  wrap((args: { path: string; entityId?: string }) => getMassProperties(ctx, args))
);

server.registerTool(
  "generate_bom",
  {
    description:
      "One bill-of-materials row per Part: name, entity counts, and volume/area (SUM of member solids' individual volumes — sum-of-parts procurement convention, NOT a combined-solid volume; overlapping members count their overlap twice). Also returns `bom`, a ready-to-paste tab-separated string with a header row for spreadsheet handoff. When the edit history contains `frameMembers` ops, the result also carries `frameCutList` (per-member cut lengths, centreline endpoints, section area/volume and totals plus a TSV block appended to `bom`) and `frameSections` (exact analytic profile area and centroidal principal second moments). Facts only — unresolvable ids are reported per row (unresolvedIds) and in warnings, never silently dropped; an empty parts sidecar returns zero rows with a warning. Read-only. B-rep sources only headless.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => generateBomTool(ctx, args))
);

server.registerTool(
  "export_frame_mesh",
  {
    description: "Export all replayable frameMembers design lines to a new Kratos .mdpa in metres and .mdpa.handoff.json. Shared skeleton endpoints connect, gaps and interior crossings stay separate. One named SubModelPart per edge, section data and LOCAL_AXIS_2. Review frame_join_review first. Joints marked as `hinges` in the frameMembers ops are released automatically; `releases` adds single member ends, by local axis 2 or 3 at shared joints. Keep at least one unreleased member end per node. Warns when hinges leave a motion only supports can hold. No supports, loads or material constants. Refuses angles, missing frames, later solid edits and existing files.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("New .mdpa path"),
      divisions: z.number().int().min(1).max(1000).optional().describe("Equal elements per member, default 1"),
      releases: z.array(z.object({
        opIndex: z.number().int().nonnegative(), edgeId: z.string().min(1),
        end: z.enum(["start", "end"]), axis: z.union([z.literal(2), z.literal(3)]),
      }).strict()).optional().describe("Explicit local bending releases at design line ends for static CrLinearBeamElement3D2N."),
    },
  },
  wrap((args: Parameters<typeof exportFrameMeshTool>[1]) => exportFrameMeshTool(ctx, args))
);

server.registerTool(
  "frame_join_review",
  {
    description: "List open skeleton ends across replayable frameMembers operations before manufacturing cuts. For each end, suggest the nearest other member endpoint within maxGapMm and its distance, or null. Free ends may be intentional. Also list supportCandidates where members rise from groundZMm, and collisions: pairs of built members that share a volume, with the joint and the volume in mm3. Review locations with the user. Never assigns restraints or snaps geometry. B-rep only.",
    inputSchema: {
      path: modelPath,
      groundZMm: z.number().finite().optional().describe("Support review elevation in mm, default lowest skeleton Z. Z is up."),
      maxGapMm: z.number().positive().optional().describe("Search radius in mm (default 1). Does not change the joint tolerance."),
    },
  },
  wrap((args: { path: string; maxGapMm?: number; groundZMm?: number }) => frameJoinReviewTool(ctx, args))
);

server.registerTool(
  "frame_cut_list",
  {
    description:
      "Resolve one `frameMembers` op's skeleton edges against the exact pre-op shape and return the per-member manufacture cut list (edgeId, final centreline from/to, cutLengthMm, sectionAreaMm2, volumeMm3, endCutCount, endCuts with end/type/angleDeg) with totals, `collisions` (pairs of members that overlap, with the joint and volume: the list counts that material twice; `fitEnds` on the op removes it), a ready-to-paste TSV `table` (including an EndCuts column), and the exact analytic profile `sectionTable` (area, centroid, principal Imin/Imax, principal angle). `opIndex` selects a frameMembers op by 0-based sidecar index (default: last one). Optional `outputPath` writes a 3-D DXF of the member centrelines on a CENTERLINE layer (refuses an existing file and never writes the CAD source). Read-only; B-rep sources only.",
    inputSchema: {
      path: modelPath,
      opIndex: z.number().int().optional().describe("0-based index into the FULL edit history; must name a frameMembers op (default: the last one)"),
      outputPath: z.string().optional().describe("Optional .dxf path for the member centreline export (must not exist)"),
    },
  },
  wrap((args: { path: string; opIndex?: number; outputPath?: string }) => frameCutListTool(ctx, args))
);

server.registerTool(
  "generate_hole_table",
  {
    description:
      "One hole-schedule row per (diameter, axis-direction) group of cylindrical faces: diameter, canonical axis, count, face-N/solid-N ids, and the nearest standard designation (designation + standard + which table column matched + signed delta — always reported, so a far match reads as far, never as a verdict). Also returns `table`, a ready-to-paste tab-separated string with a header row for spreadsheet handoff. Facts only — non-cylindrical faces are ignored with a count; a model with no cylindrical faces returns zero rows with a warning. Shaft ODs and hole IDs are both cylinders and both tabulate (no convex/concave filtering). Read-only. B-rep sources only headless.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => generateHoleTableTool(ctx, args))
);

server.registerTool(
  "check_hex_readiness",
  {
    description:
      "Before structured hexahedral meshing: per solid, whether it is a block (six four-sided faces) with the faces and reasons at fault, whether it can be swept instead (`meshSwept`) and between which faces, and the solids sharing a whole face with it; per model, the groups of edges that must carry the same division count. Read-only; tangent edges are not merged into one side.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => hexReadinessTool(ctx, args))
);

server.registerTool(
  "feature_sizes",
  {
    description:
      "Histogram of edge lengths (mm), face areas (mm²) or solid volumes (mm³) of a B-rep on a logarithmic scale: non-empty bins with their count, smallest and largest value and entity ids, plus ids with no measurable size. Use it before choosing a mesh size; pass a bin's ids to set_part to group them. Read-only.",
    inputSchema: {
      path: modelPath,
      entity: z.enum(["edge", "face", "solid"]),
      binsPerDecade: z.number().int().min(1).max(100).optional().describe("Default 20"),
    },
  },
  wrap((args: { path: string; entity: "edge" | "face" | "solid"; binsPerDecade?: number }) => featureSizesTool(ctx, args))
);

server.registerTool(
  "find_small_features",
  {
    description:
      "Read-only small-feature report for a B-rep source: ranks holes/cylinders (same grouping as generate_hole_table), torus fillets, small faces and short edges against a requested mesh size (explicit sizeMax, else bbox diagonal / 20). Each candidate carries its ids, characteristic size, sizeRatio and estimatedElements — a geometric proxy only (area / requestedSize², minimum 1), never a measured mesh cost or removal/saving claim. Facts only: no auto-defeature; the defeature op still takes faces you pick. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      sizeMax: z.number().positive().optional().describe("Requested mesh size in model units (default: bbox diagonal / 20)"),
    },
  },
  wrap((args: { path: string; sizeMax?: number }) => findSmallFeaturesTool(ctx, args))
);

server.registerTool(
  "inspect",
  {
    description:
      "Facts only (see describe_capabilities' verdictConventions): bounding box, bbox-center (NOT the mass centroid — use get_mass_properties for that), area/length, surface/curve classification, and the underlying ANALYTIC PARAMETERS for one entity id — a cylinder's radius and axis, a cone's half-angle (degrees, signed: positive means the radius grows along the axis) with its apex and reference radius, a sphere's centre and radius, a torus's major/minor radii. Points and directions are in world coordinates, lengths in the file's own units. `surfaceParams.axisLocation` is a point ON the axis, not the face's centre and not necessarily within its extent — use bbox/center for where the face is. B-rep sources (solid-N / face-N / edge-N / point-N) plus STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX sources headless (triangle-based bbox/center/area with mesh-component-N / mesh-triangle-N / mesh-vertex-N ids, no analytic parameters).",
    inputSchema: {
      path: modelPath,
      entityId: z.string().describe("entity id from load_model's inventory (B-rep or headless mesh ids)"),
    },
  },
  wrap((args: { path: string; entityId: string }) => inspectEntity(ctx, args))
);

server.registerTool(
  "measure",
  {
    description:
      "Facts only: straight-line distance between two entities' bbox centers, plus (if `axis` is given) the signed component of that displacement along it — 'is this hole 25mm from that edge' class questions. B-rep sources plus STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX sources headless (bbox centers in raw file coordinates), plus meshio-only formats via their extracted boundary surface (surfaceDerived; use whole-model or the boundary-side mesh-component-N / mesh-triangle-N / mesh-vertex-N ids).",
    inputSchema: {
      path: modelPath,
      from: z.string().describe("entity id (B-rep or headless mesh ids); meshio-only sources use whole-model or a boundary-side mesh id"),
      to: z.string().describe("entity id (B-rep or headless mesh ids); meshio-only sources use whole-model or a boundary-side mesh id"),
      axis: z
        .tuple([z.number(), z.number(), z.number()])
        .optional()
        .describe("Direction vector for the signed axis component; need not be unit length"),
      coordSystem: z
        .string()
        .optional()
        .describe("Optional named local coordinate system (plane id or name); reports fromPoint/toPoint in that system (Cartesian, cylindrical [r, thetaDeg, z], or spherical [r, thetaDeg, phiDeg])"),
    },
  },
  wrap((args: { path: string; from: string; to: string; axis?: [number, number, number]; coordSystem?: string }) => measureTool(ctx, args))
);

server.registerTool(
  "measure_exact",
  {
    description:
      "Exact B-rep-precision measurement via live OCCT geometry (BRepExtrema_DistShapeShape for distance, BRepGProp for edge length, the edge's own curve for radius) — not an approximation, unlike `measure`'s bbox-centre distance or the interactive viewer's triangulated Measure tool. kind='distance' needs entityIdB (any entity combination: point/edge/face/solid) and returns the true minimum distance plus the realizing points where it lands, centreDistance (bbox-centre-to-bbox-centre, what `measure` reports), axisDistance for two cylindrical faces (shortest infinite-axis separation), and — for two planar faces — angleDeg between their normals and parallelDistance (perpendicular plane-to-plane gap) when the planes are parallel; `primary` names which value most likely answers 'how far apart are these' for that pair ('parallel' for two parallel planar faces, else 'min') — a fact about which quantity fits the geometry, never a judgment of it. There is NO maximum-distance field: probed and genuinely unavailable in this WASM build. kind='edgeLength' needs entityIdA to be an edge. kind='radius' needs entityIdA to be a circular edge (throws a clear error otherwise — never a meaningless best-fit number). B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      kind: z.enum(["distance", "edgeLength", "radius"]),
      entityIdA: z.string().describe("solid-N / face-N / edge-N / point-N id"),
      entityIdB: z.string().optional().describe("solid-N / face-N / edge-N / point-N id — required for kind='distance'"),
    },
  },
  wrap((args: { path: string; kind: "distance" | "edgeLength" | "radius"; entityIdA: string; entityIdB?: string }) =>
    measureExactTool(ctx, args)
  )
);

server.registerTool(
  "check_tolerance",
  {
    description:
      "Tolerance-band fact check on top of an exact measurement: runs the SAME exact measurement measure_exact performs (B-rep precision, same kind/entityId rules), then reports the measured value alongside deviation = measured − nominal and withinTolerance (true when −toleranceMinus ≤ deviation ≤ tolerancePlus). toleranceMinus defaults to tolerancePlus (symmetric ±) when omitted. Instead of the two allowances, `fit` takes an ISO 286 class (holes D10 E9 F8 G7 H6 H7 H8 H9 H11 JS7; shafts c11 d9 e8 f7 g6 h6 h7 h9 h11 js6 k6 m6 n6 p6 r6 s6) for a nominal size above 0 up to 500 mm, and `mateFit` also reports the pairing's clearance range. withinTolerance is a FACT about where the value sits relative to the band you supplied — never a pass/fail verdict; you render the judgment. No new geometry is computed and nothing is persisted.",
    inputSchema: {
      path: modelPath,
      kind: z.enum(["distance", "edgeLength", "radius"]),
      entityIdA: z.string().describe("solid-N / face-N / edge-N / point-N id"),
      entityIdB: z.string().optional().describe("solid-N / face-N / edge-N / point-N id — required for kind='distance'"),
      nominal: z.number().describe("Nominal (target) value, same unit as the measurement (mm for distance/edgeLength/radius)"),
      tolerancePlus: z.number().optional().describe("Allowed deviation above nominal (≥ 0); required without fit"),
      toleranceMinus: z
        .number()
        .optional()
        .describe("Allowed deviation below nominal (≥ 0); omitted = symmetric ± with tolerancePlus"),
      fit: z.string().optional().describe("ISO 286 class, e.g. H7 or g6; nominal is then the size in mm"),
      mateFit: z.string().optional().describe("Mating ISO 286 class, to report minimum and maximum clearance"),
    },
  },
  wrap((args: { path: string; kind: "distance" | "edgeLength" | "radius"; entityIdA: string; entityIdB?: string; nominal: number; tolerancePlus?: number; toleranceMinus?: number; fit?: string; mateFit?: string }) =>
    checkToleranceTool(ctx, args)
  )
);

const minClearanceSchema = z
  .number()
  .min(0)
  .optional()
  .describe(
    "Near-miss reporting, in mm: for every pair that does NOT overlap, also report `clearance` (the exact minimum distance, 0 for merely-touching solids), the two nearest `witnessA`/`witnessB` points, and `withinClearance` (clearance <= minClearance — a fact, not a verdict). Bounding boxes are inflated by this much before screening, so a near-miss is never skipped as 'far apart'. A pair screened as provably farther than this reports withinClearance:false with no clearance value. Omit for overlap-only results, byte-identical to before."
  );

const poseSpecSchema = z.looseObject({
  rotate: z
    .object({
      axisPoint: z.tuple([z.number(), z.number(), z.number()]).describe("A point on the rotation axis"),
      axisDir: z.tuple([z.number(), z.number(), z.number()]).describe("Rotation axis direction (non-zero)"),
      angleDeg: z.number().describe("Right-handed rotation angle in degrees"),
    })
    .optional(),
  translate: z.tuple([z.number(), z.number(), z.number()]).describe("Translation vector [dx, dy, dz] applied after rotate").optional(),
});
const poseMapSchema = z
  .record(z.string(), poseSpecSchema)
  .optional()
  .describe("Optional pose override: {\"PartName\": {rotate?: {axisPoint, axisDir, angleDeg}, translate?: [dx,dy,dz]}}. Applied as temporary rotate/translate ops on that Part's volumes for this check only (never persisted or replayed into the sidecar); rotate runs before translate.");
const namedPoseSchema = z
  .string()
  .optional()
  .describe("Name of a stored pose in the model's parts sidecar (set_named_pose); resolved against current Parts by stable Part id first so renames survive. Mutually exclusive with pose.");

server.registerTool(
  "check_interference",
  {
    description:
      "Interference / clash detection: reports the overlap volume (if any) between two operands via a real BRepAlgoAPI_Common_3 intersection — read-only, never mutates the model. Each operand is EITHER a list of solid-N ids (a/b, multiple ids are compounded together, same as the boolean edit op's own a/b) OR a Part name (partA/partB, resolved to that Part's own assigned volumes) — give exactly one of the two per operand. hasOverlap is true only for a genuine, non-degenerate volume overlap (two solids merely touching at a face/edge/point report hasOverlap:false). B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      a: z.array(z.string()).optional().describe("Operand A: solid-N id(s), compounded together if more than one"),
      b: z.array(z.string()).optional().describe("Operand B: solid-N id(s), compounded together if more than one"),
      partA: z.string().optional().describe("Operand A: a Part name, resolved to its assigned volumes (mutually exclusive with 'a')"),
      partB: z.string().optional().describe("Operand B: a Part name, resolved to its assigned volumes (mutually exclusive with 'b')"),
      minClearance: minClearanceSchema,
      pose: poseMapSchema,
      namedPose: namedPoseSchema,
    },
  },
  wrap((args: { path: string; a?: string[]; b?: string[]; partA?: string; partB?: string; minClearance?: number; pose?: Record<string, unknown>; namedPose?: string }) => checkInterferenceTool(ctx, args))
);

server.registerTool(
  "check_interference_all",
  {
    description:
      "Facts only (see describe_capabilities' verdictConventions): assembly-wide interference check — runs the same exact BRepAlgoAPI_Common_3 overlap test over EVERY pair of Parts in one call, with a cheap bounding-box pre-filter (strictly-disjoint pairs are reported without paying for a boolean; screenedByBbox:true marks those). Each row: {partA, partB, hasOverlap, overlapVolume} plus unresolved id lists. parts omitted = every Part in the sidecar; unknown/empty parts are skipped with warnings. hasOverlap is only true for a genuine non-degenerate volume overlap (merely-touching solids report false). Cost is O(n^2) pairs worst case — bound it with maxPairs (first N pairs in i<j order) and/or maxBooleans (real booleans only; screened pairs are free). Pairs past the budget return unchecked:true and are NOT clash-free; the response reports totalPairs/checkedPairs/screenedPairs/uncheckedCount/partial. Read-only, never mutates the model. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      parts: z.array(z.string()).optional().describe("Part names to compare pairwise (default: every Part in the sidecar)"),
      maxPairs: z.number().int().min(0).optional().describe("Work budget: evaluate at most this many pairs in i<j order; the rest return unchecked:true (not clash-free)"),
      maxBooleans: z.number().int().min(0).optional().describe("Work budget: run at most this many real booleans (a clearance distance query counts as one more unit for its pair); screened pairs are free and always reported"),
      minClearance: minClearanceSchema,
      pose: poseMapSchema,
      namedPose: namedPoseSchema,
    },
  },
  wrap((args: { path: string; parts?: string[]; maxPairs?: number; maxBooleans?: number; minClearance?: number; pose?: Record<string, unknown>; namedPose?: string }) => checkInterferenceAllTool(ctx, args))
);

server.registerTool(
  "check_pose_sweep",
  {
    description:
      "Facts only (roadmap 'Kinematic mates, named poses and pose-swept clearance', checking-only slice): sweep one moving Part through evenly spaced poses — a rotation about {axisPoint, axisDir} from fromDeg to toDeg, or a translation from one vector to another (give exactly one) — and run the exact assembly-wide interference check at each pose without writing a pose into the op list or sidecar. Alternatively name a stored checking-only `joint` (set_joint) and omit movingPart/rotate/translate: the joint resolves its moving Part by stable id first and samples its own [min,max] limits. `steps` is 2–64 (default 5, inclusive endpoints); `parts` narrows the compared Parts (default every Part with assigned solids; must include the moving Part). Each pose row carries its t (0..1), parameter (degrees or vector), partial flag and the same pair facts as check_interference_all (partA/partB/hasOverlap/overlapVolume/clearance/withinClearance/…); the response reports poseCount, firstCollision (first pose/pair with a real overlap, or null) and elapsedMs. maxPairs/maxBooleans/minClearance apply per pose. One kernel call parses the base source once and applies every pose to the in-memory base shape. Read-only; B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      movingPart: z.string().optional().describe("The Part to move across the sweep (must have assigned solids); required unless joint is given"),
      joint: z.string().optional().describe("Stored checking-only joint (set_joint) to sweep across its [min,max] limits; resolves the moving Part and axis; mutually exclusive with movingPart/rotate/translate"),
      rotate: z
        .object({
          axisPoint: z.tuple([z.number(), z.number(), z.number()]),
          axisDir: z.tuple([z.number(), z.number(), z.number()]),
          fromDeg: z.number(),
          toDeg: z.number(),
        })
        .optional()
        .describe("Rotation sweep: angle from fromDeg to toDeg about axisPoint along axisDir (degrees); mutually exclusive with translate"),
      translate: z
        .object({
          from: z.tuple([z.number(), z.number(), z.number()]),
          to: z.tuple([z.number(), z.number(), z.number()]),
        })
        .optional()
        .describe("Translation sweep: interpolate from vector from to vector to (mm); mutually exclusive with rotate"),
      steps: z.number().int().min(2).max(64).optional().describe("Samples across the sweep, inclusive of both endpoints (default 5, max 64)"),
      parts: z.array(z.string()).optional().describe("Part names to compare at each pose (default: every Part with assigned solids)"),
      maxPairs: z.number().int().min(0).optional().describe("Per-pose work budget: evaluate at most this many pairs (unchecked pairs are not clash-free)"),
      maxBooleans: z.number().int().min(0).optional().describe("Per-pose work budget: at most this many real booleans/distance queries (screened pairs are free)"),
      minClearance: minClearanceSchema,
    },
  },
  wrap(
    (args: {
      path: string;
      movingPart?: string;
      joint?: string;
      rotate?: { axisPoint: [number, number, number]; axisDir: [number, number, number]; fromDeg: number; toDeg: number };
      translate?: { from: [number, number, number]; to: [number, number, number] };
      steps?: number;
      parts?: string[];
      maxPairs?: number;
      maxBooleans?: number;
      minClearance?: number;
    }) => checkPoseSweepTool(ctx, args)
  )
);

server.registerTool(
  "find_interfaces",
  {
    description:
      "Facts only: contact/interface detection between Parts' faces over the edited B-rep. Runs exact BRepExtrema_DistShapeShape over candidate face pairs within tolerance (default 0.5 mm; bounding boxes pre-screen), rejects non-opposing normals where the surface kinds expose them, and classifies each remaining pair as coincident-area (with exact contactArea when computable), line, point-graze or near (0 < gap <= tolerance). Each pair carries partA/partB, faceA/faceB, gap, kind, contactArea, witness points and normalDot. Omitted parts = every Part with assigned solids. Read-only. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      parts: z.array(z.string()).optional().describe("Part names to compare pairwise (default: every Part with assigned solids)"),
      tolerance: z.number().min(0).optional().describe("Maximum face-to-face gap in model units (default 0.5) — coincident contacts are always included; near pairs are 0 < gap <= tolerance"),
      maxFacePairs: z.number().int().min(0).optional().describe("Cap on exact face-pair distance queries (default 20000); hitting it marks the result truncated with a warning"),
    },
  },
  wrap((args: { path: string; parts?: string[]; tolerance?: number; maxFacePairs?: number }) => findInterfacesTool(ctx, args))
);

server.registerTool(
  "resolve_selector",
  {
    description:
      "Facts only (see describe_capabilities' verdictConventions): re-executable selectors (roadmap Selector synthesis, rungs 1-3) — resolves {version: 1, source: {kind: 'bucket', op, role}} ('the faces op N produced in role R') against the CURRENT op list, with an optional induced filter (planar, surfaceType, normal dir, area thresholds over exact current-shape facts) plus rank ({by:'area',order:'max'|'min',n}, e.g. the largest endCap face) — or {version: 1, source: {kind: 'scene', filter?, rank?}} with no bucket anchor at all (at least one of filter/rank required), e.g. the largest planar face in the model, in a single replay. Returns current face-N ids plus the centre-distance/measure-delta oracle behind each bucket match (trustworthy only at ~0 distance; the scene path returns no matches — the exact facts are the oracle). Unresolved names reference ids with no confident match, and an induced selection of zero is an honest empty, never a fallback. A bucket query whose producing op was a pattern instance returns bindable:false (ambiguous across instances — use a scene query to match across all copies instead); a skipped op resolves to an honest empty. Read-only, never mutates the model. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      selector: z
        .object({
          version: z.literal(1),
          source: z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("bucket"),
              op: z.number().int().min(0),
              role: z.string(),
              filter: selectorFilterSchema.optional(),
              rank: selectorRankSchema.optional(),
            }),
            z.object({
              kind: z.literal("scene"),
              filter: selectorFilterSchema.optional(),
              rank: selectorRankSchema.optional(),
            }),
          ]),
        })
        .describe(
          "Whole-bucket query {version: 1, source: {kind: 'bucket', op, role}} — op is the 0-based op index, role is the bucket role (e.g. endCap, side, band, body) — or scene query {version: 1, source: {kind: 'scene', filter?, rank?}} over the whole model (at least one of filter/rank required). filter is one predicate or an AND-list (planar, surfaceType, normal dir, area thresholds); rank is top-N by area."
        ),
    },
  },
  wrap((args: { path: string; selector: unknown }) => resolveSelectorTool(ctx, args))
);

server.registerTool(
  "select_entities",
  {
    description:
      "Select B-rep faces by growing across tangent/smooth edges from a seed face (growFrom + maxAngleDeg, default 20°, using exact OCCT pcurve normals; 0° selects only the seed) or by matching surface type and analytic parameters (similarTo — cylinders/spheres by radius, cones by radius + half-angle, tori by major + minor radii, planes by normal + offset). Facts only; never silently includes a face beyond the angle. Read-only, never mutates the model. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      growFrom: z.string().optional().describe("Seed face id (e.g. face-0) to grow across edges whose dihedral angle is <= maxAngleDeg"),
      maxAngleDeg: z.number().min(0).max(180).optional().describe("Maximum dihedral angle in degrees for growFrom (default 20; 0 selects only the seed)"),
      similarTo: z.string().optional().describe("Seed face id (e.g. face-0) to match all faces with the same surface type and analytic parameters"),
      tol: z.number().min(0).optional().describe("Optional geometric tolerance in model units for similarTo (defaults to max(1e-3, 1e-4 * bboxDiagonal))"),
    },
  },
  wrap((args: { path: string; growFrom?: string; maxAngleDeg?: number; similarTo?: string; tol?: number }) => selectEntitiesTool(ctx, args))
);

server.registerTool(
  "synthesize_selector",
  {
    description:
      "Facts only (see describe_capabilities' verdictConventions): constant-free-first synthesis (roadmap Selector synthesis, induction) — turns a picked entityId produced by op N in bucket role R into a SelectorQuery that re-executes to exactly that entity. Tries qualitative leaves first (planar, surfaceType, axis-snapped normal, rank), the exact picked normal next, area literals last — so the returned query survives dimension edits that break raw coordinates. The query is verified live before returning (exact re-execution plus centreDistance ~ 0 on every match); query:null with a reason means nothing names the entity exactly — never a guess. A pattern producer returns bindable:false. Read-only, never mutates the model. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      op: z.number().int().min(0).describe("0-based op index that produced the entity"),
      role: z.string().describe("Bucket role the entity was produced in (e.g. body, endCap, side, band)"),
      entityId: z.string().describe("Picked face-N id to name (must be among the bucket's currently-resolved faces)"),
    },
  },
  wrap((args: { path: string; op: number; role: string; entityId: string }) => synthesizeSelectorTool(ctx, args))
);

/** Whole-model display mode for the snapshot tools — every mode the viewer's Display group has. */
const snapshotDisplayMode = z
  .enum(["shaded", "wireframe", "xray", "hiddenLines", "flat", "zebra"])
  .optional()
  .describe("Whole-model display mode, applied to every returned image: shaded (default) | wireframe | xray | hiddenLines | flat | zebra (reflection stripes, default 8 along Y) — the viewer's Display group minus the webview-only geometry mode.");

/** Section plane for the snapshot tools — the viewer's own clip plane, solid cap included. */
const snapshotClip = z
  .object({
    axis: z.enum(["x", "y", "z"]).optional().describe("Axis preset — the cut is perpendicular to it. Give this OR `normal`."),
    normal: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Explicit plane normal (need not be normalized, must be non-zero). Give this OR `axis`."),
    offsetFrac: z.number().min(-1).max(1).describe("Cut position as a fraction of the model's extent along the normal: -1 = min side (nothing cut yet), 0 = through the centre, 1 = max side."),
  })
  .optional()
  .describe(
    "Section the model with the viewer's clip plane (solid cap on the cut face), for every image. The kept half is the one the normal points into, so to LOOK at the cut face place the camera on the clipped-away side (view direction = -normal, e.g. view {kind:'look-from', direction:[0,0,-1]} for axis z); the default packet's isometrics mostly show the outside of the surviving half."
  );

server.registerTool(
  "render_snapshot",
  {
    description:
      "Facts only, via images (see describe_capabilities' verdictConventions): 4 labelled PNGs (two opposed isometrics + top + front) of the current model with sidecar edits replayed, exactly as load_model sees it. Visual review is diagnostic, not authoritative — convert any concern into an inspect/measure check before treating it as validated; don't loop on repeated snapshots, only re-render after a change to visible geometry. REQUIRES Playwright + a Chromium binary in this environment (`npx playwright install chromium`) — call it and check `supported`; not guaranteed available everywhere (see doc/mcp-server.md). B-rep sources use that viewer render. stl/obj/ply/gltf/dae/amf/usd/wrl/fbx sources are instead software-rendered by meshio++ (no Playwright needed; result has engine:\"meshio-software\"): 4 PNGs ISO/+Z/-Y/+X in the FILE's own axes, raw triangles (edit ops NOT baked), and focus/hide/clip/view/composite/tessellationQuality are not applied. meshio++-only and 3MF sources use the same software rasterizer from their extracted boundary surface (surface-derived; pending mesh edits baked).",
    inputSchema: {
      path: modelPath,
      focus: z.array(z.string()).optional().describe("Entity ids — isolate the view to only these"),
      hide: z.array(z.string()).optional().describe("Entity ids — force-hide these"),
      displayMode: snapshotDisplayMode,
      heatmap: z.enum(["draft", "thickness"]).optional().describe("Overlay a per-triangle analysis heatmap: 'draft' (signed angle vs +Z) or 'thickness' (inward ray-cast wall thickness)."),
      clip: snapshotClip,
      view: z
        .discriminatedUnion("kind", [
          z.object({ kind: z.literal("named"), name: z.string().describe(`One of: ${NAMED_VIEW_NAMES.join(", ")} (or the aliases iso/iso-a/iso-b)`) }),
          z.object({ kind: z.literal("current") }),
          z.object({ kind: z.literal("orbit-from-current"), azimuthDeg: z.number(), elevationDeg: z.number() }),
          z.object({
            kind: z.literal("look-from"),
            direction: z.tuple([z.number(), z.number(), z.number()]).describe("Target -> camera; need not be normalized"),
            up: z.tuple([z.number(), z.number(), z.number()]).optional(),
          }),
        ])
        .optional()
        .describe(
          "ONE camera instead of the default 4-view packet. `current`/`orbit-from-current` read the view state you left the interactive viewer in — that sidecar stores an orientation, not a pose, so `current` means the same direction re-framed on the model. Unknown names and a missing view state warn and fall back to the default packet. Omit for the default 4 views."
        ),
      composite: z
        .boolean()
        .optional()
        .describe("Stitch the views into ONE labelled grid image instead of returning them separately — same total pixels as a single view, so it costs one image's worth of attention rather than four."),
      tessellationQuality: z.string().optional().describe(
        "B-rep only: draft | standard | fine. Omit for today's density (`standard` — omitting is indistinguishable from passing it). `fine` is ~3x the triangles of `standard` and `draft` roughly half, so it costs real time on a large model. An unrecognized value warns and falls back. The response reports the `tessellation` actually used (quality + deflections + triangleCount). Most visible under the wireframe displayMode, where the tessellation structure IS the picture; under shading, faceting is partly hidden either way."
      ),
      entityLabels: z
        .union([z.boolean(), z.enum(["surface", "line", "volume", "point"])])
        .optional()
        .describe("Draw decluttered entity id labels on each rendered view (true = surfaces, or specify surface/line/volume/point)."),
      roleGlyphs: z
        .boolean()
        .optional()
        .describe("Draw decluttered Part simulation role glyphs (inlet/outlet/load arrows, fixed supports, walls, symmetry) on each rendered view."),
    },
  },
  wrap(
    (args: {
      path: string;
      focus?: string[];
      hide?: string[];
      displayMode?: string;
      heatmap?: "draft" | "thickness";
      clip?: SnapshotClipInput;
      view?: SnapshotView;
      composite?: boolean;
      tessellationQuality?: string;
      entityLabels?: boolean | "surface" | "line" | "volume" | "point";
      roleGlyphs?: boolean;
    }) => renderSnapshotTool(ctx, args)
  )
);

server.registerTool(
  "show_preview",
  {
    description:
      "Inline interactive 3D preview as an MCP App resource: declares the static MCP App shell `ui://cad-preview/preview-app` in its tool metadata (`_meta.ui.resourceUri`, MIME `text/html;profile=mcp-app`) for modern hosts AND returns a per-call self-contained `ui://cad-preview/preview/{id}` HTML page plus its URI in the tool result's `_meta['ui/resourceUri']` for result-link hosts. The page carries the edited model's quantised triangles (u16 positions relative to its bbox + u16/u32 indices, base64) in a minimal hand-written WebGL viewer (drag orbits, wheel zooms, double-click resets); the static shell completes the MCP Apps ui/initialize → initialized handshake and reads the same geometry from the tool result's `_meta['cad-preview/preview-data']`. Verified in the stock MCP Apps basic-host 2.2.0 on `bull.stp` and `turbine.stp` under its sandbox CSP. Offered BESIDE render_snapshot (PNGs stay the answer an agent can look at): does NOT need Playwright/Chromium unless the page exceeds maxPageBytes (default 2,000,000 bytes) or the model exceeds 200,000 triangles, in which case it falls back to render_snapshot's PNG images with a warning (and reports supported:false if that fallback is also unavailable). Works for B-rep sources (tessellated at tessellationQuality) and host-readable mesh-format sources (STL/OBJ/PLY/glTF, the three.js-loader mesh formats, meshio++ and 3MF: pending edits are baked and the source's own triangles are previewed; tessellationQuality is B-rep-only and warns when passed for a mesh source). Facts reported: resourceUri, pageBytes, triangleCount, vertexCount, quantStep (mm along the largest axis), and for B-rep sources tessellation {quality, deflections, triangleCount} (omitted for mesh sources). Preview only — use inspect/measure/measure_exact for exact geometry.",
    inputSchema: {
      path: modelPath,
      tessellationQuality: z.string().optional().describe("B-rep tessellation density: draft | standard | fine (default standard); an unrecognized value warns and falls back; ignored with a warning for mesh sources."),
      maxPageBytes: z.number().optional().describe("Page-size ceiling in bytes (default 2,000,000; minimum 1024): a larger page falls back to render_snapshot PNGs."),
    },
    _meta: {
      ui: { resourceUri: "ui://cad-preview/preview-app" },
      "ui/resourceUri": "ui://cad-preview/preview-app",
    },
  },
  wrap((args: { path: string; tessellationQuality?: string; maxPageBytes?: number }) => showPreviewTool(ctx, args))
);

server.registerTool(
  "render_ops_prefix",
  {
    description:
      "Render the model AS OF op N — read-only bisection for 'the finished model is wrong and I don't know which step broke it'. Replays only ops[0..throughIndex] (0-based, inclusive; -1 = the base shape before any op) through the same stateless pipeline load_model uses and returns that prefix's entity inventory; PERSISTS NOTHING (the sidecar op stack is untouched). Optional render:true adds render_snapshot's 4-view PNG packet of the PREFIX model as image content blocks (same Playwright/Chromium prerequisite and supported:false degradation). Workflow: snapshot the middle index, look, halve again — two or three snapshots localize the culprit faster than re-reading the whole op list. Each prefix length pays a full replay (no incremental reuse across differing lengths), so this is a click-to-jump tool, not a scrubber. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      throughIndex: z
        .number()
        .int()
        .describe("Last applied op to include, 0-based (-1 = base shape with no ops applied)"),
      render: z.boolean().optional().describe("Also render the prefix model's 4-view PNG packet (default false)"),
      tessellationQuality: z.string().optional().describe(
        "B-rep only: draft | standard | fine. Omit for today's density (`standard` — omitting is indistinguishable from passing it). `fine` is ~3x the triangles of `standard` and `draft` roughly half, so it costs real time on a large model. An unrecognized value warns and falls back. The response reports the `tessellation` actually used (quality + deflections + triangleCount). Applies to the PREFIX model's render only — the returned entity inventory is unaffected."
      ),
    },
  },
  wrap((args: { path: string; throughIndex: number; render?: boolean; tessellationQuality?: string }) => renderOpsPrefixTool(ctx, args))
);

server.registerTool(
  "search_standard_parts",
  {
    description:
      "Facts only (see describe_capabilities' verdictConventions): faceted search over the hosted step.parts catalog (fasteners, bearings, connectors, extrusions, ...) — off-the-shelf STEP parts. A network/API failure returns supported:false and is INCONCLUSIVE, never \"no matching parts\" — don't report a part as unavailable unless the API was reachable and returned zero candidates. Each result carries pageUrl/apiUrl/stepUrl/sha256 for provenance.",
    inputSchema: {
      q: z.string().optional().describe("Fuzzy text search across name/description/tags/attributes"),
      tag: z.array(z.string()).optional().describe("Repeatable tag filter (OR within, AND across filter types)"),
      category: z.array(z.string()).optional().describe("Repeatable category filter"),
      family: z.array(z.string()).optional().describe("Repeatable family filter"),
      standard: z.array(z.string()).optional().describe("Repeatable standard-designation filter (e.g. ISO 4017)"),
      page: z.number().int().min(1).optional().describe("1-based page number, default 1"),
      pageSize: z.number().int().min(1).max(500).optional().describe("Results per page, default 100, max 500"),
    },
  },
  wrap(
    (args: {
      q?: string;
      tag?: string[];
      category?: string[];
      family?: string[];
      standard?: string[];
      page?: number;
      pageSize?: number;
    }) => searchStandardPartsTool(ctx, args)
  )
);

server.registerTool(
  "download_standard_part",
  {
    description:
      "Downloads one step.parts part's STEP file to outputPath, verifying it against the part record's sha256 when one is on record (see the returned verifiedChecksum/sha256 fields). The result is an ordinary STEP file the existing pipeline opens normally — no new format support needed. supported:false on any network failure (inconclusive, not \"part unavailable\") — see describe_capabilities' verdictConventions.",
    inputSchema: {
      id: z.string().describe("Part id from search_standard_parts' results"),
      outputPath: z.string().describe("Destination .step/.stp file path"),
    },
  },
  wrap((args: { id: string; outputPath: string }) => downloadStandardPartTool(ctx, args))
);

server.registerTool(
  "compare_models",
  {
    description:
      "Diff two models solid-by-solid, matched by bounding-box-centroid proximity + volume similarity — reports added/removed/matched solids, with each match's raw centre displacement and volume delta (never a black-box moved/unchanged verdict) so you can judge match confidence yourself. STEP/IGES/BREP (edits baked in), STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX (pending mesh edits baked in by the headless mesh-edit replay, then compared as STL), 3MF and meshio-only formats (compared as the boundary surface meshio++ extracts; `sides` marks that side surfaceDerived and gives its region count and watertight flag) are supported headless, in any combination. Optional includeSnapshots (default false) additionally renders each B-rep side's whole-model before/after PNGs (render_snapshot's own DEFAULT_VIEWS engine; needs Playwright/Chromium) and each mesh side through meshio++'s software rasterizer (no browser needed) as image content blocks — costs up to two headless browser launches and up to 8 images, opt in only when you actually want to look at the geometry.",
    inputSchema: {
      pathA: modelPath,
      pathB: modelPath,
      includeSnapshots: z.boolean().optional().describe("Also render before/after PNG snapshots for any B-rep side (default false)"),
      includeDiffOverlay: z.boolean().optional().describe("Also return a colour-coded read-only diffOverlay plan classifying unchanged/modified/added/removed solids (default false)"),
      tessellationQuality: z
        .string()
        .optional()
        .describe("Snapshot tessellation density: draft | standard | fine (default standard). Only used with includeSnapshots; the response's tessellation block reports what each side was rendered at."),
    },
  },
  wrap((args: { pathA: string; pathB: string; includeSnapshots?: boolean; includeDiffOverlay?: boolean; tessellationQuality?: string }) => compareModelsTool(ctx, args))
);

server.registerTool("remesh_mesh", {
  description: "MMG remeshing of an existing triangle/tetra FE mesh or a generated mesh. Writes a NEW .med file and Parts sidecar; named cell regions survive, fields are dropped with warnings — except with options.adaptField, which adapts the mesh to a scalar point field of a tetrahedral file (sizes from the field's ZZ error indicator) and carries that one field over conservatively, reporting the achieved density and conservation error. Not an optim-only quality guarantee.",
  inputSchema: {
    path: modelPath, outputPath: z.string().describe("Unused absolute .med output path (the Parts sidecar must also be absent)"),
    source: z.enum(["file", "generated"]).optional().describe("file (default): original meshio FE file; generated: freshly mesh the current edited geometry/settings/Parts"),
    options: z.object({
      hausd: z.number().positive().optional().describe("Geometric control parameter: defaults to 0.005 of the bbox diagonal, or an absolute length if hausdRelative is false"),
      hausdRelative: z.boolean().optional().describe("Default true: interpret hausd as a bbox-diagonal fraction"),
      hmin: z.number().positive().optional().describe("Minimum edge length in source units (generated CAD is mm)"),
      hmax: z.number().positive().optional().describe("Maximum edge length in source units (generated CAD is mm)"),
      hgrad: z.number().min(1).optional().describe("Dimensionless gradation, at least 1; omitted sizes/gradation retain MMG defaults"),
      adaptField: z.string().optional().describe("File mode, linear tetrahedra: name of a scalar point_data array (see inspect_meshio_fields). Target sizes come from its ZZ error indicator — fine where the field varies, coarse (hmax, default 0.3 x bbox diagonal) where it does not, floor hmin (default 0.02 x diagonal) — and the field is carried to the new mesh with conservativeInterpolate. The result reports the achieved sizes, cell counts and conservation error; other data arrays are dropped."),
      adaptStrength: z.number().positive().max(1000).optional().describe("With adaptField: alpha in h = hmax / (1 + alpha * e / mean(e)); default 6. Larger refines harder (and makes more cells)."),
      anisotropic: z.object({
        dir1: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).describe("Principal direction 1"),
        dir2: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).describe("Principal direction 2 (orthogonalized against dir1; dir3 = dir1 x dir2)"),
        h1: z.number().positive().describe("Target edge length along dir1"),
        h2: z.number().positive().describe("Target edge length along dir2"),
        h3: z.number().positive().describe("Target edge length along dir3"),
      }).optional().describe("Uniform anisotropic 3x3 metric tensor (cannot be combined with adaptField). Works on both mmgs (~3x reduction at 5:1) and mmg3d (~1.8x reduction at 5:1); preserves Part references."),
    }).strict().optional(),
    meshOptions: z.record(z.string(), z.unknown()).optional().describe("generate_mesh options overrides, used only for source=generated"),
  },
}, wrap((args: Parameters<typeof remeshMeshTool>[1]) => remeshMeshTool(ctx, args)));

server.registerTool(
  "transform_mesh",
  {
    description:
      "Run a declarative list of meshio++ mesh operations over a meshio-readable source and write the result to a new file. ONE tool for the whole family rather than one per operation (the same shape run_parametric_script uses): pass `ops` as an ordered array of {op, ...params} and get a per-step report back saying which steps actually did something. Operations: clean (weld/drop degenerate+duplicate cells), decimate (quadric edge-collapse; `ratio` = fraction of faces to KEEP, surface meshes only), smooth (`method` taubin|laplacian, `iterations`), subdivide, refine (`levels`), agglomerate (`targetGroupSize`), convertCells (`mode` linearize|simplexify|elevate — simplexify splits quads/hexes into triangles/tets), tetToPoly (meshio++ 18: tets → their polyhedral median dual, one polyhedron per vertex; write to vtu/ensight/cgns/med/openfoam -- MDPA and the other writers refuse polyhedra by name), polyToTet (polyhedra → tets, a polyhedron that already is a tet stays one), optimizeVolume (tet meshes: raise the worst dihedral angle; `iterations`, `objective` worst|energy, `maxRingSize`; boundary blocks are dropped), adapt (MMG remesh to a constant `hsiz` within `hausd`, source units; surface or tet meshes), discretizeLevelset (MMG: insert the `isovalue` interface of the point-data array `levelSet`). meshio++ 18.1 adds: untangle (tet/hex: move nodes until no cell is inverted; `iterations` = sweeps, `fixBoundary`), prepareMetric (intersect, normalise, clamp and grade 6-component point-data metric fields named in `arrays` into `output`; upper-triangular order xx,xy,xz,yy,yz,zz; set `hmin`/`hmax`/`gradation`/`targetVertices`), morph (displace the boundary by the 3-component point-data array `array`, relax the interior; `steps`, `stiffening`, `allowInverted`), convexHull (of the points, `dimension` 2|3|0), delaunay2d (of the x-y plane), convertCoordinates (`system` cylindrical|spherical about `axis`/`origin`, rewriting the vector/tensor point-data `arrays`; `inverse` goes back), estimateNormals (`neighbours`, `orientation` consistent|viewpoint|none; writes point data `normals`), reconstructSurface (surface through an oriented point cloud; `k`, `cellSize`, `maxDistance`, 0 = automatic), geodesicDistance (heat method from `sources` point ids or `sourceRegion` -> point data geodesic:distance, triangle surfaces), parameterize (UV atlas -> point data uv; `padding`, `maxDepth`, `maxStretch`), laplacianEigenmodes (`numModes` -> point data laplacian:modes). meshio++ 20 adds: flipNormals (reverse the winding; optional `region`), removeIslands (drop components below `minCells`/`minDiagonal`/`minArea`; `connectivity` edge|point, `dryRun` only marks), offsetSurface (move a surface along its normals by `distance`), thicken (closed shell `distance` thick on `side` inward|outward|both), hollow (inner reversed wall), clip (cut by the plane `origin`+`normal`, `keepBelow`, `cap`), autoAlign (pose on the largest flat face or cylinder axis), silhouette (outline along `normal`; `clearance`, `extrude`), thickness (wall thickness by `probe` ray|sphere|cone, `coneAngle`, `twoSided`, `maxDistance` -> cell data thickness:distance), colorize (bake the point/cell array `field` through the colormap `cmap` into red/green/blue data), exaggerate (displace the points along their normals by `scale` x the array `field`). meshio++ 21 adds scan cleanup: filterPoints (point cloud: at least one step of `statisticalK` (+ `stdRatio`), `radius` (+ `minNeighbors`), `voxelSize` (+ `voxelMode` nearest|average) or `minDistance`; the result is a vertex cloud), subsamplePoints (`count` required; `method` farthest|grid|random, `seed`, `start`, `bounds` [xmin,xmax,ymin,ymax,zmin,zmax], `maxCells`, `recordIds` stores point data budget:original_point_id; vertex cloud), denoiseSurface (`method` bilateral|guided, `normalIterations`, `vertexIterations`, `sigmaSpatial`, `sigmaNormal`, `fixBoundary`, `guardFoldover`, `region`). meshio++ surface repair: repair (`fixOrientation`, `orientOutward`, `fillHoles`, `splitNonManifold`, `maxHoleEdges`, `weldTolerance`, `recordProvenance`, `fillStyle` fan|flat|curved) welds, orients, splits bowties and fills boundary loops — facts include components, flipped cells, split vertices, points welded, holes detected/filled, faces/points added and the post-repair quality block. meshio++ field/skeleton/deformation: smoothField (`array` required, optional `output`, `length`, `tolerance`, `maxIterations`), extractSkeleton (`maxIterations`, `contractionWeight`, `attractionWeight`, `volumeTolerance`, `mergeTolerance`, `recenter`), deformFfd (`gridDims` [nx,ny,nz] + `displacements` flat xyz per control point, optional `degrees`, `region`) and deformRbf (`controlPoints` + `displacements` flat xyz lists, optional `kernel`, `polynomial`, `radius`, `regularization`, `region`). A step that cannot run is reported with applied:false and its reason, and the pipeline continues. The CAD source is never modified. B-rep and mesh-parser (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx) sources return supported:false — a B-rep has exact geometry and should be edited with apply_edit_ops instead.",
    inputSchema: {
      path: modelPath,
      ops: z
        .array(z.record(z.string(), z.unknown()))
        .describe('Ordered operations, e.g. [{"op":"clean"},{"op":"decimate","ratio":0.25}]'),
      outputPath: z.string().describe("Destination file path; its extension selects the output format"),
    },
  },
  wrap((args: { path: string; ops: unknown[]; outputPath: string }) => transformMeshTool(ctx, args))
);

server.registerTool(
  "check_mesh_conformity",
  {
    description:
      "Facts about whether a meshio++-readable mesh file is node-for-node conforming (meshio++ checkConformity): hanging nodes (points on a volume cell's face or edge the cell does not use), T-junctions (2-D), partially overlapping and unwelded facet pairs, boundary and non-manifold facet counts, and the findInterface mode that suits the mesh. Facts only -- an octree 'hanging' transition is non-conforming by design, a Gmsh or octreemesh tet mesh is conforming. Reads the raw file (pending mesh edits are not baked); a B-rep or mesh-parser source returns supported:false (export_mesh first).",
    inputSchema: {
      path: modelPath,
      tolerance: z.number().optional().describe("Distances at or below this fraction of the examined facets' bounding-box diagonal count as zero (default 1e-9)"),
    },
  },
  wrap((args: { path: string; tolerance?: number }) => checkMeshConformityTool(ctx, args))
);

server.registerTool(
  "check_tetrahedra",
  {
    description:
      "Facts about the tetrahedra of a meshio++-readable mesh file (meshio++ 19.0 checkTetrahedra): numTetrahedra (tetra + tetra10), numInverted (negative signed volume), numDegenerate (volume within the tolerance), numOverlaps (face-sharing pairs whose opposite nodes lie on the same side), minVolume/maxVolume and valid (none of the three defects). Facts only -- the agent decides whether the mesh is acceptable; a mesh without tetrahedra reports zeros and a warning. Read-only, raw file (pending edits are not baked); B-rep and mesh-parser sources return supported:false (export a mesh first).",
    inputSchema: {
      path: modelPath,
      zeroVolumeFactor: z.number().optional().describe("A volume under this fraction of the longest edge cubed counts as zero (default 1e-6)"),
    },
  },
  wrap((args: { path: string; zeroVolumeFactor?: number }) => checkTetrahedraTool(ctx, args))
);

server.registerTool(
  "find_mesh_intersections",
  {
    description:
      "Where a triangle surface intersects itself, or (otherPath) where it interpenetrates or touches a second surface, by exact triangle-triangle tests (meshio++ 18 findIntersections). Facts only: numPairs, numTrianglePairs, numCoplanar, numSegments, clean, truncated, the (capped) triangle-pair list as flat [meshTriangle, otherTriangle] indices and the intersection segments as flat xyz endpoint pairs. Mesh-format sources only (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx and meshio++ boundaries; pending mesh edits are baked); a B-rep source returns supported:false -- export it to STL first.",
    inputSchema: {
      path: modelPath,
      otherPath: z.string().optional().describe("A second mesh-format file: report where the two surfaces meet instead of self-intersections"),
      maxPairs: z.number().optional().describe("Keep at most this many pairs (default 5000); the counts still cover every pair and truncated says so"),
      segments: z.boolean().optional().describe("Return the intersection segments (default true)"),
    },
  },
  wrap((args: { path: string; otherPath?: string; maxPairs?: number; segments?: boolean }) => findMeshIntersectionsTool(ctx, args))
);

server.registerTool(
  "measure_mesh_thickness",
  {
    description:
      "Wall thickness (inward) or clearance (outward) per triangle, by a ray from each triangle's centroid along its normal (meshio++ 18 thickness). Facts only: direction used, numHit/numMissed, numBelow (hits closer than threshold), min/max/mean distance (null when nothing was hit), the triangle of the least distance and its point. Exact rays over the mesh -- complements check_printability's sampled wall check. meshio++ 20 adds `method` (ray default | sphere = the largest ball inscribed at each facet | cone = `coneRays` rays within `coneAngle` degrees, robust on rough scans), `twoSided` (rays both ways, either face counting) and `maxNormalDeviation` (skip facets more edge-on than this); the result gains `method` and the 2nd/95th percentiles p2/p95 of the hits. Mesh-format sources only (pending edits baked); a B-rep source returns supported:false.",
    inputSchema: {
      path: modelPath,
      otherPath: z.string().optional().describe("Measure toward a second mesh-format file instead of the mesh itself"),
      direction: z.enum(["auto", "inward", "outward"]).optional().describe("inward = thickness, outward = clearance, auto (default) picks by the surface's own orientation"),
      maxDistance: z.number().optional().describe("The longest ray (default: the bounding-box diagonal)"),
      threshold: z.number().optional().describe("Count the hits closer than this (numBelow); default none"),
      method: z.enum(["ray", "sphere", "cone"]).optional().describe("Probe (default ray)"),
      coneAngle: z.number().min(0).optional().describe("cone: half-angle in degrees"),
      coneRays: z.number().int().min(1).optional().describe("cone: rays per facet"),
      twoSided: z.boolean().optional().describe("Cast both ways, either face of a triangle counting"),
      maxNormalDeviation: z.number().min(0).optional().describe("Skip facets more edge-on to the ray than this many degrees"),
    },
  },
  wrap((args: Parameters<typeof measureMeshThicknessTool>[1]) => measureMeshThicknessTool(ctx, args))
);

server.registerTool(
  "select_mesh_region",
  {
    description:
      "Selects triangles (kind cell, default) or vertices (kind point) of a mesh-format source by a box [xmin,ymin,zmin,xmax,ymax,zmax], plane [px,py,pz,nx,ny,nz] (inside is (p - point).normal >= 0), sphere [cx,cy,cz,r], the k-th node-connected component, or a patch grown from a seed point [x,y,z] across edges no sharper than featureAngle degrees (meshio++ 18 selectRegion). Returns the true counts and the selected indices (capped) in the surface's own order -- the mesh-triangle-N / mesh-vertex-N ids headless tools use. Read-only; nothing is written. At least one criterion is required. B-rep sources return supported:false.",
    inputSchema: {
      path: modelPath,
      name: z.string().optional().describe("Region name (default 'selection')"),
      kind: z.enum(["cell", "point"]).optional().describe("Select triangles (default) or vertices"),
      mode: z.enum(["all", "any", "centroid"]).optional().describe("How a triangle reduces its vertices for box/plane/sphere (default all)"),
      box: z.array(z.number()).optional().describe("[xmin, ymin, zmin, xmax, ymax, zmax]"),
      plane: z.array(z.number()).optional().describe("[px, py, pz, nx, ny, nz]"),
      sphere: z.array(z.number()).optional().describe("[cx, cy, cz, r]"),
      component: z.number().int().optional().describe("The k-th node-connected component (0-based)"),
      seed: z.array(z.number()).optional().describe("[x, y, z]: grow a patch from the triangle nearest this point"),
      featureAngle: z.number().optional().describe("Largest dihedral angle in degrees the seed growth crosses (default 30)"),
      normalTolerance: z.number().optional().describe("Largest angle in degrees to the seed's normal (default 0 = off)"),
    },
  },
  wrap((args: Parameters<typeof selectMeshRegionTool>[1]) => selectMeshRegionTool(ctx, args))
);

server.registerTool(
  "analyze_surface_geometry",
  {
    description:
      "Read-only facts about a triangle surface of a mesh-format source (meshio++ 18.1). kind geodesic: geodesic distance by the heat method from `sources` (0-based point ids; the same ids as mesh-vertex-N) -- maxDistance, meanDistance, the farthest point, unreached points, convergence. kind parameterize: the quality of a UV atlas (charts, flipped triangles, L2 stretch, packing efficiency, seam points) with optional padding/maxDepth/maxStretch. kind eigenmodes: the `numModes` lowest Laplace-Beltrami eigenvalues (the first of a closed surface is 0) with solver residual. A cell type that is not a linear triangle is refused by the kernel. Facts only, nothing is written: to keep the per-point distances, UVs or modes in a file run transform_mesh with geodesicDistance / parameterize / laplacianEigenmodes. B-rep sources return supported:false; export them to STL first.",
    inputSchema: {
      path: modelPath,
      kind: z.enum(["geodesic", "parameterize", "eigenmodes"]).describe("Which analysis to run"),
      sources: z.array(z.number().int().min(0)).optional().describe("geodesic: 0-based source point ids (required, at most 1000)"),
      timeFactor: z.number().positive().optional().describe("geodesic: heat-method time step as a multiple of the mean squared edge length"),
      padding: z.number().min(0).optional().describe("parameterize: chart padding in UV space"),
      maxDepth: z.number().int().min(0).optional().describe("parameterize: how many times a folding or over-stretched chart is halved"),
      maxStretch: z.number().positive().optional().describe("parameterize: L2 stretch above which a chart is split"),
      numModes: z.number().int().min(1).max(64).optional().describe("eigenmodes: how many of the lowest modes to compute"),
    },
  },
  wrap((args: Parameters<typeof analyzeSurfaceGeometryTool>[1]) => analyzeSurfaceGeometryTool(ctx, args))
);

server.registerTool(
  "mesh_adjacency",
  {
    description:
      "The graph of a meshio++-readable mesh (meshio++ 18.1): kind node (default) joins nodes that share a cell edge, clique joins nodes that share a cell (the finite-element sparsity pattern), cell joins cells that share a facet. Returns facts -- numVertices, numEdges (undirected), min/max/mean degree, isolated vertices. With `outputPath` (.graph = METIS, .grf = Scotch) also writes the graph as a partitioner input and reports what was written. The source is never modified. B-rep and mesh-parser (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx) sources return supported:false -- export a mesh with export_mesh first.",
    inputSchema: {
      path: modelPath,
      kind: z.enum(["node", "clique", "cell"]).optional().describe("Which graph (default node)"),
      outputPath: z.string().optional().describe("Write the graph here; must end in .graph (METIS) or .grf (Scotch)"),
      graphFormat: z.enum(["metis", "scotch"]).optional().describe("Defaults from the outputPath extension; must agree with it"),
    },
  },
  wrap((args: Parameters<typeof meshAdjacencyTool>[1]) => meshAdjacencyTool(ctx, args))
);

server.registerTool(
  "register_meshes",
  {
    description:
      "Rigid registration (iterative closest points, meshio++ 18.1) of a movable mesh `path` onto a fixed mesh `targetPath`, both read as their triangle surface (pending mesh edits are baked). Returns the row-major 4x4 `matrix` that lays the source on the target, the RMS point-to-surface distance before (initialRms) and after (rms), iterations, matched pairs and `converged` -- facts, not a verdict that the two shapes are the same part. method point_to_point (default) or point_to_plane; `maxDistance` ignores pairs farther apart than that (source units; the pose estimate degrades on outliers otherwise); `initial` is a row-major 4x4 starting pose (ICP only finds a LOCAL optimum, so a far-off start can converge to a wrong pose). With `outputPath` the source is also written with the transform applied (the extension selects the format). The inputs are never modified. B-rep sources return supported:false; export them to STL first.",
    inputSchema: {
      path: modelPath,
      targetPath: z.string().describe("The fixed mesh the source is registered onto"),
      method: z.enum(["point_to_point", "point_to_plane"]).optional().describe("Distance metric (default point_to_point)"),
      maxIterations: z.number().int().min(1).max(10000).optional().describe("Iteration limit"),
      tolerance: z.number().min(0).optional().describe("Stop when the RMS improves by less than this"),
      maxDistance: z.number().min(0).optional().describe("Ignore point pairs farther apart than this (source units)"),
      initial: z.union([z.array(z.number()).length(16), z.literal("auto")]).optional().describe("Starting pose: a row-major 4x4 matrix, or \"auto\" (meshio++ 20) to try the 24 principal-frame candidates and start from the best -- reports candidateRms and chosenCandidate"),
      sourceRegion: z.string().optional().describe("meshio++ 20: restrict the matched pairs to this named cell region of the source"),
      targetRegion: z.string().optional().describe("meshio++ 20: restrict the matched pairs to this named cell region of the target"),
      adaptiveTrim: z.number().min(0).optional().describe("meshio++ 20: drop pairs beyond this multiple of the median pair distance (0 keeps all) -- numRejected reports how many"),
      outputPath: z.string().optional().describe("Also write the transformed source here"),
    },
  },
  wrap((args: Parameters<typeof registerMeshesTool>[1]) => registerMeshesTool(ctx, args))
);

// ---------------------------------------------------------------------------
// meshio++ 20: scan / metrology / surface editing. Every tool reads a mesh-format
// source as its triangle surface (pending edits baked), reports meshio++'s own
// numbers (facts, not verdicts) and never modifies the source; a B-rep source
// returns supported:false (export it to STL first). Output files are NEW files.

const scanOut = (what: string) => z.string().optional().describe(`Write ${what} here (the extension selects the format: .vtu/.ply/.msh keep data, .stl keeps geometry only)`);
const vec3Schema = z.array(z.number()).length(3);

server.registerTool(
  "measure_mesh",
  {
    description:
      "Metrology on a scan (meshio++ 20 measure): fit ELEMENTS, then check DIMENSIONS and GD&T TOLERANCES against them. `spec` is {elements, dimensions, tolerances}: an element is {name, fit: plane|sphere|cylinder|cone|auto, and a region|seeds ([[x,y,z],...] -- the facets nearest each seed are grown)|patch (a segment:patch label)}, or {name, construct: ...} from other elements, or {name, point: [x,y,z]}; a dimension is {name, type: distance|angle, between: [elementA, elementB], nominal?, tolerance?}; a tolerance is a GD&T callout (flatness, position, parallelism, perpendicularity, concentricity, ... with a `datum` where it needs one). The report (meshio++'s own JSON) lists each element's kind, point/direction/radius, form error and point count, each dimension's value, deviation and pass flag, each tolerance's measured value and pass flag, plus numFail -- facts the agent judges, not a certificate. `alignDatums` ({primary, secondary, origin?}) then lays the part in its 3-2-1 datum frame and returns the 4x4 matrix; `primitives` returns the named measured elements as fitted primitives (type 1 plane / 2 sphere / 3 cylinder / 4 cone + ten parameters), the reference analyze_deviation takes. A malformed spec or an element that cannot be built fails with meshio++'s own message (an empty spec measures nothing and is not an error). With `outputPath` the measured (and aligned) mesh is written with its element table. Mesh-format sources only.",
    inputSchema: {
      path: modelPath,
      spec: z.union([z.string(), z.record(z.string(), z.unknown())]).describe("The measure spec: an object, or its JSON text"),
      alignDatums: z.object({ primary: z.string(), secondary: z.string(), origin: z.string().optional() }).optional().describe("3-2-1 datum alignment: primary element sets Z, secondary X, origin (a point-like element or a third plane) the origin"),
      primitives: z.array(z.string()).optional().describe("Measured elements to return as a fitted primitive (type + params)"),
      outputPath: scanOut("the measured mesh"),
    },
  },
  wrap((args: Parameters<typeof measureMeshTool>[1]) => measureMeshTool(ctx, args))
);

server.registerTool(
  "analyze_deviation",
  {
    description:
      "Signed deviation of every point of a scan `path` from a reference surface `referencePath` or a fitted `primitive` (meshio++ 20 deviation; positive = outside the reference). Facts: numMeasured of numPoints, min/max/mean/rms/sigma, the 1/5/50/95/99 percentiles, a `bins`-bin histogram (edges + counts over `range`, default +-max|d|), the share within +-`tolerance` (null without one), the suggestedRange for a colour scale, and numWithoutNormal. A far-side rule skips reference facets turned more than `maxNormalAngle` degrees (default 90; 180 turns it off); `referenceRegion` measures against one named cell region of the reference; `register: true` first registers the scan to the reference (ICP) and reports the matrix and registrationRms. `primitive` is {type: plane|sphere|cylinder|cone|torus, params: the ten fit:patch_params numbers} (measure_mesh `primitives` returns one). `regionTolerance` additionally groups the cells beyond +-tolerance into EXCESS and MISSING-material regions (area, extreme and mean deviation, signed volume estimate = sum d*area, centroid, bounds; largest |volume| first, capped at 500 listed with the true counts). `exaggerate` ({scale, clamp, smoothFraction}) displaces the points along their normals by the deviation and `colorize` ({cmap, vmin, vmax, symmetric, steps}) bakes it into red/green/blue data -- both produce a mesh, so they need `outputPath` (use .vtu or .ply: .stl drops data). Sampled at the scan's vertices, so a worst point inside a facet is under-reported. Mesh-format sources only.",
    inputSchema: {
      path: modelPath,
      referencePath: z.string().optional().describe("The reference surface (mesh-format file); exactly one of this and primitive"),
      primitive: z.object({ type: z.enum(["plane", "sphere", "cylinder", "cone", "torus"]), params: z.array(z.number()).length(10) }).optional().describe("A fitted primitive as the reference"),
      tolerance: z.number().min(0).optional().describe("Report the share within +-tolerance (default none)"),
      bins: z.number().int().min(1).max(1000).optional().describe("Histogram bins (default 20)"),
      range: z.tuple([z.number(), z.number()]).optional().describe("[lo, hi] of the histogram (default +-max|d|)"),
      maxNormalAngle: z.number().min(0).optional().describe("Far-side rule angle in degrees (default 90; 180 = off)"),
      referenceRegion: z.string().optional().describe("Measure against only this named cell region of the reference"),
      register: z.boolean().optional().describe("Register the scan to the reference first (ICP)"),
      regionTolerance: z.number().positive().optional().describe("Also report the connected excess / missing-material regions beyond +-this"),
      regionMinArea: z.number().min(0).optional().describe("Drop regions smaller than this area"),
      exaggerate: z.object({ scale: z.number().optional(), clamp: z.number().min(0).optional(), smoothFraction: z.number().min(0).optional() }).optional().describe("Displace the points along their normals by the deviation x scale (needs outputPath)"),
      colorize: z.object({ cmap: z.string().optional(), vmin: z.number().optional(), vmax: z.number().optional(), symmetric: z.boolean().optional(), steps: z.number().int().min(0).optional() }).optional().describe("Bake the deviation into red/green/blue data (needs outputPath)"),
      outputPath: scanOut("the scan with `deviation:distance` (and regions / colours / displacement)"),
    },
  },
  wrap((args: Parameters<typeof analyzeDeviationTool>[1]) => analyzeDeviationTool(ctx, args))
);

server.registerTool(
  "register_landmarks",
  {
    description:
      "Landmark registration (meshio++ 20 registerLandmarks): the weighted Horn solve that lays picked `source` points (flat x,y,z list, at least 3 points, not collinear) onto their `target` points. Returns the row-major 4x4 `matrix`, the per-landmark `residuals` and the `rms` -- facts; a bad pick shows as a large residual. With `path` (a mesh-format file) and `outputPath` the mesh is also written with the transform applied. Complements register_meshes (ICP needs a starting pose; landmarks give one).",
    inputSchema: {
      source: z.array(z.number()).min(9).describe("Flat x,y,z of the points picked on the movable object"),
      target: z.array(z.number()).min(9).describe("Flat x,y,z of the matching points on the fixed object (same count and order)"),
      weights: z.array(z.number()).optional().describe("One non-negative weight per landmark"),
      path: z.string().optional().describe("A mesh to move (only with outputPath)"),
      outputPath: scanOut("the moved mesh"),
    },
  },
  wrap((args: Parameters<typeof registerLandmarksTool>[1]) => registerLandmarksTool(ctx, args))
);

server.registerTool(
  "find_symmetry_plane",
  {
    description:
      "The plane a mesh is most nearly mirror-symmetric about (meshio++ 20 findSymmetryPlane): the principal-axis candidates are refined by minimising the mirrored point-to-surface distance. Returns the plane `origin`/`normal`, the `rms` mirror error, the `share` of points within `tolerance`, the RMS of each candidate and the chosen one -- facts: a mesh with no symmetry fails with upstream's message when no plane reaches `minShare`. `seedOrigin`/`seedNormal` start the search at a plane you suspect. Read-only.",
    inputSchema: {
      path: modelPath,
      seedOrigin: vec3Schema.optional().describe("A starting plane's point"),
      seedNormal: vec3Schema.optional().describe("A starting plane's normal"),
      tolerance: z.number().min(0).optional().describe("A point is symmetric within this distance (default derived from the bounding box)"),
      minShare: z.number().min(0).max(1).optional().describe("Fail unless this share of the points is symmetric"),
      maxSamples: z.number().int().min(1).optional().describe("Points sampled"),
      maxIterations: z.number().int().min(1).optional().describe("Refinement iterations"),
    },
  },
  wrap((args: Parameters<typeof findSymmetryPlaneTool>[1]) => findSymmetryPlaneTool(ctx, args))
);

server.registerTool(
  "auto_align_scan",
  {
    description:
      "Pose a scan from itself alone (meshio++ 20 autoAlign): the part is laid on its largest flat face (mode face) or, for a turned part, stood on the end of its cylinder axis (mode axis). Returns the applied row-major 4x4 `matrix`, the chosen `poseMode`, the primary/secondary directions and the face/axis shares -- facts; a part with no dominant flat face or axis gets a weak share the agent should read. `region` restricts the facets considered; `rotateVectorData` also rotates vector point data. With `outputPath` the aligned mesh is written.",
    inputSchema: {
      path: modelPath,
      angleTolerance: z.number().min(0).optional().describe("How close (degrees) a facet normal must be to count as flat"),
      subdivisions: z.number().int().min(0).optional().describe("Direction-sphere subdivisions of the search"),
      region: z.string().optional().describe("Consider only this named cell region"),
      rotateVectorData: z.boolean().optional().describe("Also rotate vector point/cell data"),
      outputPath: scanOut("the aligned mesh"),
    },
  },
  wrap((args: Parameters<typeof autoAlignScanTool>[1]) => autoAlignScanTool(ctx, args))
);

server.registerTool(
  "mesh_sections",
  {
    description:
      "Chained sections of a surface at the parallel planes n.x = offsets[k] (meshio++ 20 sections; n = the unit `direction`): one line mesh with cell data section:offset, section:chain and section:closed. Returns numLines and numChains over numOffsets planes; the polylines themselves go to `outputPath` (.vtu/.ply/.msh). A volume mesh is refused by the kernel (use its skin). `minLength` drops chains shorter than that. See fit_mesh_curves for lines/arcs/circles from the same sections.",
    inputSchema: {
      path: modelPath,
      direction: vec3Schema.describe("Plane normal (need not be unit)"),
      offsets: z.array(z.number()).min(1).max(1000).describe("Plane offsets along the direction (source units)"),
      minLength: z.number().min(0).optional().describe("Drop chains shorter than this"),
      outputPath: scanOut("the section polylines"),
    },
  },
  wrap((args: Parameters<typeof meshSectionsTool>[1]) => meshSectionsTool(ctx, args))
);

server.registerTool(
  "mesh_silhouette",
  {
    description:
      "The outline of a surface (or a volume mesh's skin) seen along `normal` (default z), holes included (meshio++ 20 silhouette). Returns numLoops/numOuter/numHoles, the projected area and perimeter, and the height range along the view axis -- facts. `clearance` offsets the outline (> 0 grows it; `roundAngle`/`arcSegments` round convex corners), `extrude` writes the closed prism surface over it instead of the outline lines, `region` restricts the facets. Write the geometry with `outputPath`.",
    inputSchema: {
      path: modelPath,
      normal: vec3Schema.optional().describe("View direction (default z)"),
      clearance: z.number().optional().describe("Offset of the outline, source units (> 0 grows it)"),
      roundAngle: z.number().positive().optional().describe("Corner rounding angle, degrees"),
      arcSegments: z.number().int().min(1).optional().describe("Segments of a rounded corner"),
      extrude: z.boolean().optional().describe("Write the prism surface over the outline"),
      region: z.string().optional().describe("Consider only this named cell region"),
      mergeTolerance: z.number().min(0).optional().describe("Weld distance of the projected points"),
      outputPath: scanOut("the outline (or prism)"),
    },
  },
  wrap((args: Parameters<typeof meshSilhouetteTool>[1]) => meshSilhouetteTool(ctx, args))
);

server.registerTool(
  "fit_mesh_curves",
  {
    description:
      "Lines, arcs and circles from chained sections of a scan (meshio++ 20 fitCurves over `sections`): the surface is cut at the planes n.x = offsets[k], each chain is fitted with the fewest pieces within `tolerance`, and the pieces are returned in their section frame's 2-D coordinates (start, end, centre, radius, sweep, residual, point count, chain, frame; capped at 500, numPieces is complete) with the 4x4 frames (columns e1, e2, normal, origin) and numLines/numArcs/numCircles/maxResidual -- facts: a residual near the tolerance flags a piece that only barely fits. The sketch mesh (cell data sketch:piece) goes to `outputPath`; profile_to_solid builds a solid from it. `snapAngle` snaps near-axis lines.",
    inputSchema: {
      path: modelPath,
      direction: vec3Schema.describe("Section plane normal"),
      offsets: z.array(z.number()).min(1).max(1000).describe("Plane offsets along the direction"),
      minLength: z.number().min(0).optional().describe("Drop chains shorter than this"),
      tolerance: z.number().positive().optional().describe("Fit tolerance, source units (default derived from the size)"),
      snapAngle: z.number().min(0).optional().describe("Snap a line within this many degrees of an axis"),
      normal: vec3Schema.optional().describe("The sketch normal"),
      minArcPoints: z.number().int().min(3).optional().describe("Fewest points of an arc"),
      minArcSweep: z.number().min(0).optional().describe("Smallest arc sweep, degrees"),
      outputPath: scanOut("the fitted sketch"),
    },
  },
  wrap((args: Parameters<typeof fitMeshCurvesTool>[1]) => fitMeshCurvesTool(ctx, args))
);

server.registerTool(
  "clip_mesh",
  {
    description:
      "Cut a surface by the plane through `origin` normal to `normal`, keep the side below it (or above, `keepBelow: false`) and cap the cut's closed loops (meshio++ 20 clip; `cap: false` leaves it open). Returns numKept/numSplit cells, numCapTriangles, numLoops and numOpenChains -- an open chain stays uncapped and the part is NOT closed (the caps are facts to check, e.g. with check_mesh_health). Cap triangles carry cell data clip:cap. Writes the clipped mesh to `outputPath`.",
    inputSchema: {
      path: modelPath,
      origin: vec3Schema.describe("A point on the cutting plane"),
      normal: vec3Schema.describe("Plane normal; 'below' is the side it points away from"),
      keepBelow: z.boolean().optional().describe("Keep the side the normal points away from (default true)"),
      cap: z.boolean().optional().describe("Cap the cut (default true)"),
      outputPath: scanOut("the clipped mesh"),
    },
  },
  wrap((args: Parameters<typeof clipMeshTool>[1]) => clipMeshTool(ctx, args))
);

server.registerTool(
  "offset_mesh_surface",
  {
    description:
      "Offset a triangle/quad surface along its normals (meshio++ 20). mode offset: every face's plane moves by the signed `distance` (positive outward); thicken: a CLOSED shell `distance` thick on `side` (inward default | outward | both) -- the two offsets, the lower reversed, the rim joined by quads; hollow: a closed surface gets an inner, reversed wall `distance` inside it. Returns numClamped (points that could not move the full distance), numFolded, numNotVisible, numRimQuads and the largest point move -- facts: a large offset on a small feature folds, and the report is how you find out. Cell data and regions are NOT carried onto a thickened/hollowed shell (upstream says so in warnings). `smoothIterations` smooths the offset directions. Writes a NEW mesh to `outputPath` (required).",
    inputSchema: {
      path: modelPath,
      mode: z.enum(["offset", "thicken", "hollow"]),
      distance: z.number().describe("offset: signed distance; thicken: wall thickness (> 0); hollow: wall (> 0). Source units"),
      side: z.enum(["inward", "outward", "both"]).optional().describe("thicken only: which side of the wall the shell grows on"),
      smoothIterations: z.number().int().min(0).optional().describe("Smoothing passes of the offset directions"),
      outputPath: z.string().describe("Where to write the result (extension selects the format)"),
    },
  },
  wrap((args: Parameters<typeof offsetMeshSurfaceTool>[1]) => offsetMeshSurfaceTool(ctx, args))
);

server.registerTool(
  "flip_mesh_normals",
  {
    description:
      "Reverse the winding of every cell (or of a named cell `region`) with no point moved (meshio++ 20 flipNormals; Side entries move with their cells). Returns numFlipped. Use it on an inside-out scan that check_mesh_health reports as negative volume. Writes a NEW mesh to `outputPath` (required); the source is never modified.",
    inputSchema: {
      path: modelPath,
      region: z.string().optional().describe("Flip only this named cell region"),
      outputPath: z.string().describe("Where to write the result (extension selects the format)"),
    },
  },
  wrap((args: Parameters<typeof flipMeshNormalsTool>[1]) => flipMeshNormalsTool(ctx, args))
);

server.registerTool(
  "remove_mesh_islands",
  {
    description:
      "Remove a scan's crumbs (meshio++ 20 removeIslands): the connected components (by shared edges, or `connectivity: point`) whose diagonal, area or cell count is below a threshold -- relative to the whole mesh unless `relative: false`. Returns numComponents, numRemoved, numCellsRemoved, numPointsRemoved. `dryRun: true` removes nothing and instead marks the doomed cells in cell data islands:removed (written only if you give outputPath) -- preview first, a threshold set too high eats real features. At least one threshold is needed for anything to be removed. Writes a NEW mesh to `outputPath` (required unless dryRun).",
    inputSchema: {
      path: modelPath,
      connectivity: z.enum(["edge", "point"]).optional().describe("Components join across shared edges (default) or points"),
      minDiagonal: z.number().min(0).optional().describe("Remove components whose bounding-box diagonal is below this"),
      minArea: z.number().min(0).optional().describe("Remove components whose area is below this"),
      minCells: z.number().int().min(0).optional().describe("Remove components with fewer cells than this"),
      relative: z.boolean().optional().describe("Thresholds are fractions of the whole mesh (default true)"),
      dryRun: z.boolean().optional().describe("Only mark, do not remove"),
      outputPath: z.string().optional().describe("Where to write the result (extension selects the format)"),
    },
  },
  wrap((args: Parameters<typeof removeMeshIslandsTool>[1]) => removeMeshIslandsTool(ctx, args))
);

server.registerTool(
  "shrinkwrap_mesh",
  {
    description:
      "Project a source triangle surface onto a target surface (meshio++ shrinkwrap): each source point moves once to `x + w (p + offset n - x)`, where p is the closest target point, n the target feature's pseudonormal (bisector at creases) and w an optional point-data weight array. `offset` moves along the target pseudonormal (default 0), `maxDistance` ignores projections farther than that (0 = unlimited), `weights` names a source point-data array, `targetRegion` restricts the target surface, `normalWeight` `angle` (default) or `area` chooses how a crease normal blends, and `recordDistance`/`recordClosestCell` attach per-point diagnostics. Returns numProjected, numMissed, numSkipped, maxDisplacement and quality facts (boundary/non-manifold edges, inconsistent pairs, watertight). Optionally writes the projected mesh to a NEW `outputPath` (extension selects the format); neither input nor target is ever overwritten. Both sources are read as triangle surfaces (pending mesh edits baked); B-rep sources return supported:false.",
    inputSchema: {
      path: modelPath,
      targetPath: z.string().describe("Absolute path to the target surface mesh to project onto"),
      offset: z.number().optional().describe("Offset along the target pseudonormal (default 0; signed, source units)"),
      maxDistance: z.number().min(0).optional().describe("Ignore projections farther than this (0 = unlimited)"),
      weights: z.string().optional().describe("Optional source point-data array of per-point blend weights"),
      targetRegion: z.string().optional().describe("Restrict projection to this named target cell region"),
      normalWeight: z.enum(["angle", "area"]).optional().describe("How crease pseudonormals blend (default angle)"),
      recordDistance: z.boolean().optional().describe("Attach shrinkwrap:distance point data"),
      recordClosestCell: z.boolean().optional().describe("Attach shrinkwrap:closest_cell point data"),
      outputPath: z.string().optional().describe("Where to write the projected mesh (extension selects the format)"),
    },
  },
  wrap((args: Parameters<typeof shrinkwrapMeshTool>[1]) => shrinkwrapMeshTool(ctx, args))
);

const segmentFitShape = {
  featureAngle: z.number().min(0).max(180).optional().describe("Dihedral angle (degrees) above which an edge bounds a patch (default 30)"),
  tolerance: z.number().positive().optional().describe("Fit tolerance relative to the patch size (default 0.01)"),
  minInlierFraction: z.number().min(0).max(1).optional().describe("Share of a patch's vertices that must lie within tolerance (default 0.9)"),
  types: z.array(z.enum(["plane", "sphere", "cylinder", "cone", "torus"])).optional().describe("Primitive kinds a patch may be fitted with"),
  usedPoints: z.enum(["auto", "all", "3sigma", "2sigma", "1sigma"]).optional().describe("Which vertices a fit uses (default auto: sigma-trimmed)"),
  criterion: z.enum(["least_squares", "minimum_zone", "min_circumscribed", "max_inscribed"]).optional().describe("Reference fit criterion for planes, spheres and cylinders"),
};

server.registerTool(
  "constrain_primitives",
  {
    description:
      "Fit the related primitives of a segmented scan TOGETHER under control (meshio++ 20 constrainPrimitives, after segment + fitPrimitives with the same options as segment_mesh_surface): near-parallel planes are made exactly parallel, near-coaxial cylinders exactly coaxial, near-equal radii equal, near-perpendicular pairs perpendicular, within `angleTolerance`/`distanceTolerance`/`faceTolerance`. Returns numConstrained patches in numGroups groups and the relations found (patch pair, relation, angleDeg, distance, forced; capped at 500, numRelations is complete) plus `unmet` forced relations -- facts. `force`/`forbid` are [patchA, patchB, 'coaxial'|'parallel'|'perpendicular'|'equal_radius'] lists. A scan with no accepted patch fails; a part with nothing near-related reports 0 constrained, which is an answer. The constrained mesh goes to `outputPath`.",
    inputSchema: {
      path: modelPath,
      ...segmentFitShape,
      faceTolerance: z.number().min(0).optional().describe("Largest distance a face may move to satisfy a relation"),
      angleTolerance: z.number().min(0).optional().describe("Angle (degrees) within which a relation is recognised"),
      distanceTolerance: z.number().min(0).optional().describe("Distance within which axes / planes count as coincident"),
      minFraction: z.number().min(0).max(1).optional().describe("Fewest inliers a patch needs to take part"),
      force: z.array(z.tuple([z.number().int(), z.number().int(), z.enum(["coaxial", "parallel", "perpendicular", "equal_radius"])])).optional(),
      forbid: z.array(z.tuple([z.number().int(), z.number().int(), z.enum(["coaxial", "parallel", "perpendicular", "equal_radius"])])).optional(),
      outputPath: scanOut("the constrained mesh with its fit table"),
    },
  },
  wrap((args: Parameters<typeof constrainPrimitivesTool>[1]) => constrainPrimitivesTool(ctx, args))
);

server.registerTool(
  "write_step_elements",
  {
    description:
      "Write the fitted primitives of a scan to a STEP file as EXACT geometry (meshio++ 20 writeStepElements after segment + fitPrimitives, options as segment_mesh_surface): bounded planes, balls, lidded cylinders, frusta and tori -- one entity per accepted patch, NOT a sewn solid (fit_mesh_to_cad builds the solid; this is the 'give me the measured elements as CAD references' route, e.g. as datums). Returns counts per kind and numSkipped (patches with no primitive); `patches` restricts to listed patch ids (segment_mesh_surface lists them). Writes a NEW AP214 STEP file to `outputPath` (.step/.stp, required); the source is never modified. Needs the full meshio++ artifact.",
    inputSchema: {
      path: modelPath,
      ...segmentFitShape,
      patches: z.array(z.number().int().min(0)).optional().describe("Write only these patch ids"),
      segments: z.number().int().min(3).optional().describe("Segments used to bound a curved element"),
      outputPath: z.string().describe("Where to write the STEP file (.step or .stp)"),
    },
  },
  wrap((args: Parameters<typeof writeStepElementsTool>[1]) => writeStepElementsTool(ctx, args))
);

server.registerTool(
  "profile_to_solid",
  {
    description:
      "Build a solid from a scan's cross-section (meshio++ 20 sections -> fitCurves -> profileSolid): the surface is cut at the plane n.x = `offset` (n = `direction`), the section is fitted with lines/arcs/circles, and `features` turns that sketch into a solid in text form, e.g. 'extrude:10' or 'extrude:10;fillet:0.5' (OpenCASCADE in the full artifact; the lean artifact throws naming it). Returns volume, area, numFaces and valid (OpenCASCADE's own check) -- facts, so a self-intersecting or open profile shows as valid:false rather than a fabricated solid. outputPath ending .step/.stp writes the solid as AP214 STEP; any mesh extension writes its triangulation. A 10 mm cube cut at mid height and 'extrude:10' returns volume 1000.",
    inputSchema: {
      path: modelPath,
      direction: vec3Schema.describe("Section plane normal"),
      offset: z.number().describe("Plane offset along the direction (source units)"),
      features: z.string().min(1).describe("Feature string, e.g. 'extrude:10;fillet:0.5'"),
      tolerance: z.number().positive().optional().describe("Curve fit tolerance (default derived from the size)"),
      provider: z.string().optional().describe("CAD provider (default: OpenCASCADE)"),
      deflection: z.number().positive().optional().describe("Triangulation deflection of the mesh output"),
      outputPath: z.string().describe("Where to write the solid (.step/.stp, or a mesh extension)"),
    },
  },
  wrap((args: Parameters<typeof profileToSolidTool>[1]) => profileToSolidTool(ctx, args))
);

server.registerTool(
  "fit_cad_iterate",
  {
    description:
      "Segment, fit and build a CAD solid from a scan IN ROUNDS towards a target (meshio++ 20 fitCadIterate): each round fits primitives, builds the solid, measures how much of the scan it explains and where, then refines the worst faces and tries again until `targetWithin` (share of scan points within tolerance, default 0.9) / `targetExplained` is met or `maxRounds`. Returns the per-round table (shareWithin, explained, hausdorffMax, numFaces, numPatches), bestRound, targetMet, stopReason and how many faces are measured vs inferred -- facts: targetMet:false is an honest answer, the best round is still returned. `partClass` (any|analytic|cast|freeform) steers the fit, `backend` auto|occt|native (native returns no OpenCASCADE validation). `faceSupport: true` adds each face's support by the scan (measured / partial / inferred shares, capped at 500 listed) so you can see which faces the scan really backs and which were extrapolated. The skin must be closed and consistently wound. Slow: budget seconds. outputPath ending .step/.stp writes the solid as AP214 STEP; a mesh extension writes its triangulation with fit_cad:* cell data. Needs the full artifact.",
    inputSchema: {
      path: modelPath,
      partClass: z.enum(["any", "analytic", "cast", "freeform"]).optional(),
      targetWithin: z.number().min(0).max(1).optional().describe("Stop when this share of scan points lies within tolerance (default 0.9)"),
      targetExplained: z.number().min(0).max(1).optional().describe("Stop when this share of the scan is explained"),
      segmentTolerance: z.number().positive().optional().describe("Segmentation tolerance, relative to the bounding-box diagonal"),
      fitTolerance: z.number().positive().optional().describe("Fit tolerance, relative to the patch size"),
      maxRounds: z.number().int().min(1).max(20).optional().describe("Most rounds (default upstream's)"),
      worstFaces: z.number().int().min(1).optional().describe("Faces refined per round"),
      refineFactor: z.number().positive().optional().describe("How much finer a refined face's tolerance becomes"),
      backend: z.enum(["auto", "occt", "native"]).optional(),
      faceSupport: z.boolean().optional().describe("Also report each face's support by the scan"),
      supportTolerance: z.number().min(0).optional().describe("Distance within which a scan point supports a face"),
      outputPath: scanOut("the solid (.step/.stp for STEP, otherwise its triangulation)"),
    },
  },
  wrap((args: Parameters<typeof fitCadIterateTool>[1]) => fitCadIterateTool(ctx, args))
);

server.registerTool(
  "inspect_meshio_fields",
  {
    description:
      "List a meshio++-readable source's scalar result fields headlessly — per-array facts (name, point|cell location, component width, finite-only min/max, NaN count) for every point/cell data array the file declares. Summaries only, never raw values. A multi-component array (e.g. a 3-component gradient) is reported with its width, not an error. meshio-only sources; B-rep, mesh-parser (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx) and OpenFOAM sources return supported:false.",
    inputSchema: {
      path: modelPath,
    },
  },
  wrap((args: { path: string }) => inspectMeshioFieldsTool(ctx, args))
);

server.registerTool(
  "check_mesh_health",
  {
    description:
      "Mesh -> B-rep promotion, diagnostic-first (Phase 1: read-only report, no promotion). For an STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX source, reports per connected component: free/non-manifold edge counts, degenerate face count, the BRepBuilderAPI_Sewing tolerance-ladder rung actually required to close the shape into a solid (null if it never closed even at the loosest rung), and the resulting healed area/volume delta vs. the raw mesh. Never mutates or persists anything, and there is still no path from a triangle mesh into fillet/chamfer/measure_exact/get_mass_properties/export_brep (BREP_ONLY_OPS unchanged) — a null requiredTolerance or a large volumeDeltaPct/areaDeltaPct is a fact for you to judge, not a computed pass/fail. B-rep sources return supported:false (nothing to heal); meshio++-only formats and 3MF are read from their extracted boundary surface (surface-derived; pending mesh edits baked) and reported the same way. Refuses a mesh above 50000 triangles with an actionable error (it builds one OCCT face per triangle) -- most likely to bite on glTF, a rendering format whose files are routinely far larger than hand-authored STL/OBJ/PLY. Pass autoDecimate:true to compute the report over an mmgs-coarsened mesh instead (target ~1000 triangles; the response reports the triangle counts, the Hausdorff bound and the volume change actually applied and warns that it describes the coarsened mesh, never silently).",
    inputSchema: {
      path: modelPath,
      autoDecimate: z.boolean().optional().describe("When true and the mesh exceeds the 50000-triangle ceiling, coarsen first (mmgs surface remeshing with a bisected Hausdorff bound) and report over the coarsened mesh, with the triangle counts, bound and volume change stated in the response"),
    },
  },
  wrap((args: { path: string; autoDecimate?: boolean }) => checkMeshHealthTool(ctx, args))
);

server.registerTool(
  "check_brep_health",
  {
    description:
      "B-rep validity report, FACTS ONLY (see describe_capabilities' verdictConventions) — the exact-geometry sibling of check_mesh_health. Runs OCCT's BRepCheck_Analyzer over the edited model and reports: the whole-shape verdict, every subshape the analyzer flags as solid-N/face-N/edge-N (or a report-local shell-N, not an operand id) with named BRepCheck statuses (e.g. UnorientableShape, NotClosed, FreeEdge), per-solid shell counts and open-boundary edge counts (ShapeAnalysis_Shell), and ShapeAnalysis_ShapeContents counters (looseEdges = edges in no face, not open boundaries). Opt-in selfIntersection:true adds a sampled self-intersection fact: meshio++ exact triangle-triangle tests over the viewer-tolerance tessellation, classified to same-solid transverse crossings (facePairs, capped) with cross-solid interference and coplanar contacts excluded — labelled sampled, never proof of absence. Read-only: nothing is repaired or written. A 'valid' result does not guarantee Gmsh will mesh the model. Cost scales with model size (~9 s for a 2.3 MB STEP). Mesh-format sources return supported:false — use check_mesh_health.",
    inputSchema: {
      path: modelPath,
      selfIntersection: z.boolean().optional().describe("When true, also run the sampled self-intersection check over the viewer-tolerance tessellation and report report.selfIntersection (crossing face pairs, capped; null when it could not run)"),
    },
  },
  wrap((args: { path: string; selfIntersection?: boolean }) => checkBrepHealthTool(ctx, args))
);

server.registerTool(
  "rebuild_brep_from_surface",
  {
    description:
      "B-rep repair by refit (one-shot export to a NEW STEP file). A dirty or invalid B-rep source (STEP/IGES/BREP/CSG/SCAD, with its pending edit ops replayed) is tessellated to a fine skin on host OCCT, healed into a watertight/manifold triangle surface by fTetWild (repair_mesh's engine), then refitted into a solid by meshio++ fitCad with the full artifact's OpenCASCADE sewn check — written as a NEW AP214 STEP file at outputPath (must differ from the source; never overwrites it). Returns facts: baseline and rebuilt BRepCheck reports, fTetWild node/element counts, fitCad's valid/volume/volumeRatio/maxDeviation/faceDeviation and face counts (plane/cylinder/cone/sphere/torus/bspline/faceted), plus volumeRatioWithinHalfPercent. Honest limitation: fTetWild re-triangulates without the source face boundaries, so a dirty model rebuilds mostly as faceted triangles plus freeform B-splines (daratech.stp: 2912 faces vs 175 source faces; max deviation 2.06 mm, volume within 0.1 %), never as analytic faces; an open shell that heals non-manifold is refused by fitCad's own message. Mesh sources return supported:false (use fit_mesh_to_cad/repair_mesh). Slow: budget seconds to minutes.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the rebuilt STEP file to (must not be the source path)"),
      refineSegmentation: z.boolean().optional().describe("Refine patches by variational shape approximation inside fitCad first (default false; slower, reduces faceted area)"),
      refineTolerance: z.number().optional().describe("Refinement tolerance as a fraction of the bbox diagonal, only with refineSegmentation: true (e.g. 0.002)"),
      cadTolerance: z.number().optional().describe("Largest distance an analytic face may lie from the skin (≤ 0 is automatic)"),
      maxDemotionRounds: z.number().int().optional().describe("Rounds of demoting failed faces before every patch is faceted (default 8)"),
    },
  },
  wrap((args: { path: string; outputPath: string; refineSegmentation?: boolean; refineTolerance?: number; cadTolerance?: number; maxDemotionRounds?: number }) =>
    rebuildBrepFromSurfaceTool(ctx, args))
);

server.registerTool(
  "recognize_primitives",
  {
    description:
      "Per-solid primitive recognition, FACTS ONLY (see describe_capabilities' verdictConventions): for each solid, the face inventory by surface type, a candidate primitive (box/sphere/cylinder/cone/torus) when the inventory matches a signature exactly, and the FIT RESIDUAL — the largest deviation between the solid's real tessellated boundary and that idealized primitive, in the file's units, plus `fitResidualFrac` as a fraction of the solid's bbox diagonal. A candidate is a HYPOTHESIS, not a verdict: a small residual means the solid closely resembles that primitive; you decide whether it IS one. `candidate: null` means no signature matched (a filleted box has an extra face, so it is honestly not a box) — the inventory is still reported and is useful on its own. Emits no ops and changes nothing. B-rep sources only headless: a mesh source has no analytic surface to classify.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => recognizePrimitivesTool(ctx, args))
);

server.registerTool(
  "decompose_to_primitives",
  {
    description:
      "Decompose an imported B-rep model into parametric primitives (the decompose-to-primitives feature — issue #34). For each solid recognized as a box/sphere/cylinder/cone/torus (see recognize_primitives' candidate + fitResidual), emit a creation op (addBox/addSphere/etc.) with each dimension bound to a named variable via exprs — the first programmatic producer of expression strings in this repo. Optionally writes a brand-new STEP/IGES/BREP file at outputPath containing exactly those primitives (the export model, like promote_mesh_to_brep), and optionally saves the emitted script to a reusable macro library. Facts only: unrecognized solids are reported in perSolid with a reason, never a guess. This is a one-shot export/emit, not an in-place reclassification — the original file is never modified. B-rep sources only headless.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().optional().describe("Absolute path to write the new primitives-only B-rep file to (must not be the source path)"),
      targetFormat: z.enum(["step", "iges", "brep"]).optional().describe("Output format for outputPath (default: step)"),
      unit: z.string().optional().describe("Export unit: mm | cm | m | in | ft (default mm, no conversion)"),
      saveScript: z
        .object({
          libraryPath: z.string().describe("Absolute path to the script-library JSON file (you name it; created on first save)"),
          name: z.string().describe("Unique name within the library"),
          description: z.string().optional(),
          overwrite: z.boolean().optional(),
        })
        .optional()
        .describe("When set, also saves the emitted parametric script to the library for later run_saved_script with overrides"),
    },
  },
  wrap(
    (args: {
      path: string;
      outputPath?: string;
      targetFormat?: string;
      unit?: string;
      saveScript?: { libraryPath: string; name: string; description?: string; overwrite?: boolean };
    }) => decomposeToPrimitivesTool(ctx, args)
  )
);

server.registerTool(
  "fit_mesh_region",
  {
    description:
      "Fit a plane / cylinder / sphere to a REGION of a mesh. Grows a region outward from the triangle nearest `seedPoint`, crossing an edge only where adjacent triangles' normals differ by less than `angleDeg` (default 40 — deliberately looser than face-splitting tolerances so the walk crosses a tessellated curve), then fits all three shapes and reports each with its own residual (largest deviation of the region's vertices, and `residualFrac` relative to the region's size). `simplest` names the first of plane<cylinder<sphere whose residualFrac is under the published threshold; `simplestRule` states that rule so you can recompute it — it is a convenience over the same numbers, never a hidden judgment. This ordering matters: a FLAT region is also fitted by an enormous sphere with a tiny residual, so choosing by residual alone would pick close to arbitrarily. A shape that cannot be fitted is ABSENT rather than present with meaningless parameters (a flat region's normals are all parallel, so no cylinder axis exists — that is the honest answer). Facts only by default; opt-in `store:\"plane\"` writes a real construction plane to <model>.planes.json (visible in the Planes panel and via get_state), `store:\"cylinder\"/\"sphere\"` appends a real addCylinder/addSphere op to <model>.edits.json as a new body (append-only, like every other primitive-creation op — undoable, never a silent reclassification of the source mesh). Mesh sources only (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx): a B-rep source already has exact surfaces, so use inspect/recognize_primitives there.",
    inputSchema: {
      path: modelPath,
      seedPoint: z
        .tuple([z.number(), z.number(), z.number()])
        .describe("World-space point on the surface; the nearest triangle by centroid seeds the region"),
      angleDeg: z.number().optional().describe("Dihedral gate in degrees (default 40)"),
      maxTriangles: z.number().optional().describe("Cap on region size; the result reports `capped` when hit"),
      store: z.enum(["plane", "cylinder", "sphere"]).optional().describe("When set, also STORE the named fit: plane -> a ConstructionPlane in the planes sidecar; cylinder/sphere -> an addCylinder/addSphere op appended to the edits sidecar as a new body. The fit is still reported either way."),
      name: z.string().optional().describe("Name for a stored plane (only with store:plane)"),
    },
  },
  wrap(
    (args: { path: string; seedPoint: [number, number, number]; angleDeg?: number; maxTriangles?: number; store?: string; name?: string }) =>
      fitMeshRegionTool(ctx, args)
  )
);

server.registerTool(
  "segment_mesh_surface",
  {
    description:
      "Segment a mesh's WHOLE surface into smooth patches (meshio++ region growing bounded by feature edges at `featureAngle`, default 30) and fit each patch with the first accepted of plane / sphere / cylinder / cone / torus. Reports per patch: triangle count, fit type (or \"none\"), rms and max residual, inlier fraction and the raw parameter row (plane: point+normal; sphere: centre, radius at [6]; cylinder: point, axis, radius at [6]), plus patch adjacency and counts per kind. Facts only: nothing is stored and no verdict is drawn — fit_mesh_region is the seeded, single-region sibling that can store a plane/cylinder/sphere. Fits are vertex-based and `types` selects an allowed SET, not a priority: a cylinder whose vertices are only its two end rings also lies on a sphere and is reported as one unless `types` omits \"sphere\". Mesh sources only (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx); B-rep sources return supported:false (use recognize_primitives). The listing is capped at `maxPatches` (reported via `truncated`).",
    inputSchema: {
      path: modelPath,
      featureAngle: z.number().optional().describe("Dihedral angle in degrees (0..180) above which an edge bounds a patch (default 30)"),
      minPatchCells: z.number().optional().describe("Patches smaller than this many triangles are merged into a neighbour (default 1)"),
      tolerance: z.number().optional().describe("Fit tolerance, relative to the patch size unless absoluteTolerance (default 0.01)"),
      absoluteTolerance: z.boolean().optional().describe("Interpret tolerance in model units instead of relative to patch size"),
      minInlierFraction: z.number().optional().describe("Fraction of a patch's vertices that must lie within tolerance (default 0.9)"),
      types: z.array(z.enum(["plane", "sphere", "cylinder", "cone", "torus"])).optional().describe("Primitive kinds a patch may be fitted with (default all five)"),
      maxPatches: z.number().optional().describe("Cap on patches listed (default 200)"),
      method: z.enum(["angle", "primitive"]).optional().describe("Patch boundaries: angle (default, dihedral edges) or primitive (where the surface the facets lie on changes -- a fillet comes apart from its tangent planes; meshio++ 17.9)"),
      primitiveTolerance: z.number().optional().describe("method primitive only: the segmentation's fit tolerance relative to the bbox diagonal (default 0.01)"),
      refine: z.boolean().optional().describe("Refine the patches by variational shape approximation before fitting (meshio++ refinePatches): boundaries move, freeform patches are split by seeded RANSAC, neighbours one primitive explains are merged. Adds a `refinement` block (explained-area share before/after, splits, merges, Hausdorff)"),
      usedPoints: z.enum(["auto", "all", "3sigma", "2sigma", "1sigma"]).optional().describe("meshio++ 20: which vertices of a patch a fit uses -- auto (default, sigma-trims scan outliers), all, or a 3/2/1-sigma trim"),
      criterion: z.enum(["least_squares", "minimum_zone", "min_circumscribed", "max_inscribed"]).optional().describe("meshio++ 20: the reference plane/sphere/cylinder fits are refitted under (default least_squares); the others are the metrology criteria"),
    },
  },
  wrap((args: Parameters<typeof segmentMeshSurfaceTool>[1]) => segmentMeshSurfaceTool(ctx, args))
);

server.registerTool(
  "fit_mesh_to_cad",
  {
    description:
      "Mesh -> analytic CAD in one call: the whole chain segment_mesh_surface runs (weld -> segment -> fitPrimitives) followed by meshio++'s fitCad, which replaces the patches with an exact B-rep -- one trimmed plane/sphere/cylinder/cone/torus face per accepted patch, plus rolling-ball fillets and blends, chamfers, vertex blends, threads (tapered and variable-pitch included) and freeform B-spline faces where no primitive fits -- sews them and checks the solid with the OpenCASCADE linked into the full WASM artifact. The solid is written as a NEW AP214 STEP file at outputPath (one-shot export: the source mesh is untouched and stays a mesh in the Models view; open the STEP with load_model to work with it as a B-rep). The skin must be CLOSED and consistently wound: a dirty mesh fails with the open-edge count -- run check_mesh_health first and repair_mesh/reweld to get a watertight skin. Same gate as segment_mesh_surface (stl/obj/ply/gltf/dae/amf/usd/wrl/fbx); B-rep sources return supported:false. The response is fitCad's own report, facts only: valid (OpenCASCADE's B-rep check), volume/skinVolume/volumeRatio, maxDeviation (Hausdorff, skin to solid), tolerance used, face counts by kind, exact/approx edges and solids, plus the segmentation's fitCounts. An invalid fit is still written -- valid:false means the check failed and the counters describe what was built. Slowest of the mesh->CAD tools: fitCad trims and sews every face in OpenCASCADE, so budget seconds, not milliseconds. With cadJsonPath, also writes the solid's B-rep side channel (.cad.json) for the iga_* tools.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the fitted solid to as AP214 STEP (.step/.stp; must not be the source path)"),
      cadJsonPath: z.string().optional().describe("Also write the solid's B-rep side channel as .cad.json here (the iga_sample/iga_refine/iga_evaluate input; must not be the source path)"),
      featureAngle: z.number().optional().describe("Segmentation: dihedral angle in degrees (0..180) above which an edge bounds a patch (default 30)"),
      minPatchCells: z.number().optional().describe("Segmentation: patches smaller than this many triangles are merged into a neighbour (default 1)"),
      tolerance: z.number().optional().describe("FIT tolerance, relative to the patch size unless absoluteTolerance (default 0.01) -- distinct from cadTolerance"),
      absoluteTolerance: z.boolean().optional().describe("Interpret tolerance in model units instead of relative to patch size"),
      minInlierFraction: z.number().optional().describe("Fraction of a patch's vertices that must lie within tolerance (default 0.9)"),
      types: z.array(z.enum(["plane", "sphere", "cylinder", "cone", "torus"])).optional().describe("Primitive kinds a patch may be FITTED with (default all five) -- distinct from cadTypes"),
      cadTolerance: z.number().optional().describe("Largest distance an analytic face may lie from the skin; <= 0 is automatic (default automatic)"),
      exactEdges: z.boolean().optional().describe("Try the exact intersection of two analytic surfaces first (default true)"),
      cadTypes: z.array(z.enum(["plane", "sphere", "cylinder", "cone", "torus"])).optional().describe("Fitted patch kinds that become analytic faces (default all five)"),
      meshDeflection: z.number().optional().describe("Chordal deflection of the re-meshed solid; <= 0 takes cadTolerance / 4"),
      maxDemotionRounds: z.number().optional().describe("Rounds of demoting failed faces before every patch is faceted (default 8)"),
      freeform: z.boolean().optional().describe("Try a freeform B-spline face where no primitive fits (default true)"),
      freeformDegree: z.number().optional().describe("Freeform B-spline's highest degree, 3..8 (default 3)"),
      freeformMaxControl: z.number().optional().describe("Most grid points per direction a freeform fit samples (default 64)"),
      freeformSplit: z.boolean().optional().describe("Split a freeform patch that folds over every flattening (default true)"),
      fillets: z.boolean().optional().describe("Try fillets, blends, chamfers and vertex blends (default true)"),
      threads: z.boolean().optional().describe("Try thread faces, tapered and variable-pitch included (default true)"),
      segmentMethod: z.enum(["angle", "primitive"]).optional().describe("Segmentation stage: patch boundaries at dihedral edges (default) or where the underlying surface changes (primitive)"),
      backend: z.enum(["auto", "occt", "native"]).optional().describe("Engine that builds the solid: occt (OpenCASCADE, sewn and B-rep-checked), native (kernel-free; no volume, no B-rep check -- reported as null/false) or auto (default = occt)"),
      mergeFaces: z.boolean().optional().describe("Merge faces on one surface once the solid is built (default true)"),
      refineSegmentation: z.boolean().optional().describe("First refine the patches by variational shape approximation inside fitCad. On a tessellated bull.stp: explained area 52% -> 97%, volume ratio 0.955 -> 1.0004, max deviation 1.75 -> 0.144 (default false). The first thing to try on a rough or organic skin (an optimizer's output, a scan): with refineTolerance 0.002 a 22k-triangle optimized hook went from 94.7% to 41.9% faceted area in about three minutes"),
      refineTolerance: z.number().optional().describe("Only with refineSegmentation: how far a point may lie from its refined patch's primitive, as a fraction of the bounding-box diagonal, in (0, 1] (kernel default 0.001). Loosen to just above the skin's roughness (0.002-0.003 on an optimizer's skin); the solid may then lie that far from the skin"),
      freeformMode: z.enum(["legacy", "adaptive", "network", "auto"]).optional().describe("Freeform B-spline treatment of patches no primitive explains (default legacy). Slow: measured 8-12x the time and a larger skin deviation for a modest gain in B-spline area, and with refineSegmentation it can exceed the kernel worker's five-minute watchdog on a few thousand triangles -- try refineSegmentation first"),
      faceDeviation: z.boolean().optional().describe("Also measure the two-sided solid-to-skin Hausdorff distance and RMS (occt backend only)"),
    },
  },
  wrap((args: Parameters<typeof fitMeshToCadTool>[1]) => fitMeshToCadTool(ctx, args))
);

server.registerTool(
  "mesh_cad_surface",
  {
    description:
      "B-rep -> conforming SURFACE mesh with no CAD kernel (meshio++ meshCadSurface): every face of a STEP/IGES file (or a Kratos .cad.json model) is triangulated to edges of about targetSize, and every B-rep edge is sampled ONCE and shared by its faces, so neighbouring faces meet node-for-node and the surface is watertight whenever the B-rep is (block.stp at 0.5 closes with 0 open edges and encloses exactly 60; bull.stp's 36 faces mesh in ~100 ms). Writes the mesh to a NEW file at outputPath (.stl/.obj/.ply/.vtk/.vtu/.msh; triangles carry cad:face, an optional line block of the B-rep edges carries cad:edge in the formats that hold cell data; OBJ drops the edge block). FACTS ONLY: numFaces/numFailed, numOpenEdges/numNonManifoldEdges/numMisorientedEdges (all 0 = closed, consistently wound), min/max edge length and triangle angle, maxEdgeGap, and per-face {status, reason} for every face that did not come back ok (a face that cannot be meshed is listed, never meshed wrong; strict:true throws instead). Not a replacement for generate_mesh: it makes a boundary SURFACE (no volume, no Parts) and does not need OpenCASCADE at all -- use it when you want an exact-geometry skin for a solver, a viewer or repair_mesh/octreemesh input without tessellate-and-weld. Mesh-format sources are refused (they have no B-rep faces). Quality controls (meshio++ 17.14-17.20): minAngle refinement, smoothing, curved order 2/3, curvature/gap/grading sizing, per-face and per-edge sizes, virtual edges/faces and model tolerances; every outcome is a fact in the response (numRefinementPoints, numFacesBelowBound, numSmoothed, numCurvedStraightened, angleHistogram, per-face belowBound/boundDeg, virtualEdges, mergedFaces, toleranceUses, loppedCorners). The same mesher is the generate_mesh engine \"meshcad\" (dimension 2).",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path of the NEW surface mesh to write (.stl/.obj/.ply/.vtk/.vtu/.msh; must not be the source path)"),
      targetSize: z.number().describe("Target edge length in model units (> 0)"),
      maxChordalDeviation: z.number().optional().describe("Cap on a boundary segment's sagitta; 0 (default) is off"),
      minPointsPerEdge: z.number().optional().describe("At least this many points inside every edge (default 0)"),
      tolerance: z.number().optional().describe("Geometric tolerance; 0 (default) is 1e-7 of the control nets' diagonal"),
      edges: z.boolean().optional().describe("Also write a line block of the B-rep edges with cad:edge (default true; dropped for OBJ)"),
      strict: z.boolean().optional().describe("Throw when any face cannot be meshed instead of listing it (default false)"),
      maxPoints: z.number().optional().describe("The most points in the result (default and ceiling 5 000 000)"),
      minAngle: z.number().optional().describe("Refine until every triangle's smallest angle is at least this (degrees, 0 <= x < 60); 0 (default) keeps the unrefined mesh. A bound a sharp corner makes impossible is reported (numFacesBelowBound, faces[].belowBound), never promised"),
      smoothIterations: z.number().optional().describe("Passes of guarded smoothing (integer, default 0)"),
      smoothMethod: z.enum(["laplacian", "odt"]).optional().describe("How smoothing moves a point (default laplacian)"),
      order: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional().describe("1 (default) linear triangles; 2 / 3 curved triangle6 / triangle10 elements -- only .msh/.vtk/.vtu can hold them"),
      grading: z.number().optional().describe("Largest size growth, |grad h| <= grading - 1; 0 (default) is 1.5, otherwise above 1. Acts only with curvatureDeviation or cellsAcrossGaps"),
      curvatureDeviation: z.number().optional().describe("Size each region so a chord sits at most this far from the surface (model units); 0 (default) is off"),
      cellsAcrossGaps: z.number().optional().describe("Size each region so at least this many elements span its local feature size (a wall's thickness, a slot's width); 0 (default) is off"),
      poleRings: z.number().optional().describe("Rings of points seeded around each pole (integer 0-8; default 0)"),
      faceSizes: z.record(z.string(), z.number()).optional().describe("Size per face, {\"<faceIndex>\": size} (0-based B-rep face indices as meshio++ reads the file): every point of the face is at most that size"),
      edgeSizes: z.record(z.string(), z.number()).optional().describe("The same per B-rep edge, {\"<edgeIndex>\": size}"),
      metric: z.enum(["mean", "varying"]).optional().describe("mean (default) meshes each face in its mean metric; varying follows its metric"),
      virtualEdges: z.boolean().optional().describe("Sample chains of short edges meeting smoothly as one (default false); the chains are reported"),
      virtualFaces: z.boolean().optional().describe("Mesh a sliver face together with the neighbour it meets tangentially (default true since meshio++ 19.0); each sliver is reported in mergedFaces"),
      modelTolerances: z.boolean().optional().describe("Accept the gaps the model itself declares in its edges (default true since meshio++ 19.0); each use is reported in toleranceUses"),
      reparamConditionNumber: z.number().optional().describe("Mesh a face whose metric's condition number passes this in a flattening of its coarse mesh; 0 (default) is off, otherwise above 1; at order 2 / 3 the curved nodes follow the flattening"),
      lopCorners: z.boolean().optional().describe("Lop acute corners in place of concentric shells (default false; needs minAngle). On bull.stp it left more refinement unfinished than the default -- check numFacesBelowBound and the warnings"),
      untangle: z.boolean().optional().describe("With order 2 or 3, move a face's own high-order nodes on the surface to untangle a folded curved element (default false)"),
      quads: z.enum(["none", "dominant", "all"]).optional().describe("none (default) triangles only; dominant recombines triangle pairs into quads where they make a good one; all splits the quad-dominant mesh into quads only (not with virtualEdges). Order 2/3 write quad9/quad16. Writers: .obj/.ply/.vtk/.vtu/.msh (not .stl)"),
      quadPairs: z.enum(["matching", "greedy"]).optional().describe("How triangles pair into quads: matching (default, maximum matching of greatest total quality) or greedy (best pair first). Needs quads"),
    },
  },
  wrap((args: Parameters<typeof meshCadSurfaceTool>[1]) => meshCadSurfaceTool(ctx, args))
);

server.registerTool(
  "project_to_cad",
  {
    description:
      "Snap a surface mesh onto the exact faces of a CAD file (meshio++ projectToCad) and write a NEW mesh. `path` is the mesh -- it must carry the cad:face cell data (and cad:edge lines for edge snapping) that mesh_cad_surface writes, so use .msh/.vtk/.vtu; `cadPath` is the STEP/IGES/.cad.json that supplies the NURBS faces. Connectivity and cell data are unchanged; points move onto the faces, edge points onto the edge curves. Facts only: numProjected, numOnEdges, numOnCurves, numCorners, numAmbiguous, numTooFar (beyond maxDistance, left in place), numFailed, numOutsideTrim (+ outsideTrim point ids, capped), maxMove. An unperturbed mesh_cad_surface output moves ~1e-16. Reads the raw files (pending edits are not baked); neither input is written.",
    inputSchema: {
      path: modelPath,
      cadPath: z.string().describe("The CAD file (.step/.stp/.iges/.igs/.cad.json) whose NURBS faces the mesh is snapped onto"),
      outputPath: z.string().describe("New mesh file to write (.stl/.obj/.ply/.vtk/.vtu/.msh); must not be either input"),
      faceArray: z.string().optional().describe("Cell data naming each triangle's CAD face (default cad:face)"),
      edgeArray: z.string().optional().describe("Cell data naming each line's CAD edge (default cad:edge)"),
      maxDistance: z.number().optional().describe("A point farther than this from its face stays put (model units; 0 = no limit, the default)"),
      trimSamples: z.number().optional().describe("Samples per knot span when testing a face's trims (integer 1-1024, default 16)"),
    },
  },
  wrap((args: Parameters<typeof projectToCadTool>[1]) => projectToCadTool(ctx, args))
);

server.registerTool(
  "grow_prism_layers",
  {
    description:
      "Grow prism (wedge) layers over a closed triangle surface (meshio++ 3-D boundaryLayer) and write a NEW layered mesh. `path` is a CAD source (.step/.stp/.iges/.igs/.cad.json, meshed first at targetSize) or a closed triangle mesh file (stl/obj/ply or a meshio++ surface format). Output (.vtk/.vtu/.msh) holds the wedges plus the base skin and the outer cap; the interior is NOT meshed. firstHeight (required), numLayers (default 3), growth (default 1.2), reverse (grow against the normals = inward on a closed skin), collapse points|layers, collisionFraction, smoothIterations, maxShrink, normalSmoothIterations, frontCheck. Facts only: numWedges (+ pyramids/tetrahedra where a point could not grow), numShrunk, numCollapsed, numFewerLayers, numFrontCrossings, minScaledJacobian, minThickness/maxThickness against plannedThickness, capClosed, meshio++'s warnings verbatim. This is NOT the Gmsh 2-D Part boundary layer. The same layers are available in generate_mesh/export_mesh via options.prismLayers with engine meshcad. block.stp at targetSize 1 / firstHeight 0.05 / 3 layers: 756 wedges, thickness 0.182. Source is untouched; pending edits are not baked.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("New layered mesh file to write (.vtk/.vtu/.msh); must not be the source"),
      targetSize: z.number().optional().describe("Required for a CAD source: the surface edge length the layers grow from (model units)"),
      firstHeight: z.number().describe("First layer thickness (model units, > 0)"),
      numLayers: z.number().optional().describe("Layers (integer 1-1000, default 3)"),
      growth: z.number().optional().describe("Each layer's thickness over the one before (1-10, default 1.2)"),
      reverse: z.boolean().optional().describe("Grow against the faces' normals; on a closed skin that is inward (default false)"),
      collapse: z.enum(["points", "layers"]).optional().describe("How a folding point gives way: halve then collapse its layers (points, default) or drop its top layer (layers)"),
      collisionFraction: z.number().optional().describe("Fraction of the distance a point's ray hits, in (0, 1] (default 0.45)"),
      smoothIterations: z.number().optional().describe("Smoothing passes (integer 0-1000, default 5)"),
      maxShrink: z.number().optional().describe("Halvings of a point's layers before they collapse (integer 0-64, default 6)"),
      normalSmoothIterations: z.number().optional().describe("Laplacian passes over the growth directions (integer 0-1000, default 0)"),
      frontCheck: z.boolean().optional().describe("Test the last layer's faces against each other and the surface (default true)"),
    },
  },
  wrap((args: Parameters<typeof growPrismLayersTool>[1]) => growPrismLayersTool(ctx, args))
);

const cadReadSchema = z.object({
  deflection: z.number().optional().describe("Linear deflection of the triangulation (a length; 0 or less is automatic)"),
  angularDeflection: z.number().optional().describe("Angular deflection in radians (default 0.5)"),
  heal: z.boolean().optional().describe("Heal the shape (ShapeFix_Shape, then sewing) before it is extracted"),
  sewTolerance: z.number().optional().describe("Sewing tolerance (0 or less is automatic); a positive value sews without heal"),
});

server.registerTool(
  "iga_sample",
  {
    description:
      "Sample a NURBS model's every face into Lagrange cells (meshio++ iga_sample) and report the model's B-rep inventory plus the sampled cells, facts only. Sources: a Kratos CAD JSON model (.cad.json) or, since the full artifact attaches the same side channel to B-rep reads, a STEP/IGES file. The report: breps/faces/edges/vertices counts, per-face trim flags (trimmedFaces/rationalFaces), per-patch degrees + knot spans + control-net size, and the sampled inventory (points, cells by type, bounds). sampleSubdivisions sets the cells per knot span and direction (0 = automatic); trimSamples the points per span of a trimming curve; edges/trim control 3-D-curve edge sampling and trimming-loop clipping. Nothing is stored or written -- iga_refine changes the model's representation and writes it, iga_evaluate evaluates one face at explicit (u, v).",
    inputSchema: {
      path: modelPath,
      cadRead: cadReadSchema.optional().describe("STEP/IGES sources only: how the shape is read (meshio++ 18.3) -- deflection/angularDeflection of the triangulation, heal (ShapeFix_Shape + sewing) and sewTolerance; the response then carries a `heal` report. Ignored with a warning for .cad.json"),
      sampleSubdivisions: z.number().optional().describe("Cells per knot span and direction of the sampling; 0 is automatic (default automatic)"),
      trimSamples: z.number().optional().describe("Points per knot span a trimming curve is sampled at, 2..4096"),
      edges: z.boolean().optional().describe("Also sample the edges that have a 3-D curve"),
      trim: z.boolean().optional().describe("Keep only the cells inside the trimming loops"),
    },
  },
  wrap((args: Parameters<typeof igaSampleTool>[1]) => igaSampleTool(ctx, args))
);

server.registerTool(
  "iga_refine",
  {
    description:
      "Refine a NURBS model EXACTLY (meshio++ iga_refine): degree elevation by elevate, then knot insertion splitting each knot span in subdivisions parts (a number, or one per direction), and write the refined model as a NEW .cad.json file at outputPath. Geometry, fields and a trimmed face's trimming loops do not change -- only the representation (degrees, knot vectors, control nets) grows, which is exactly what a finer isogeometric analysis or a denser exact sampling needs. The response states per-patch degrees/knot spans/control-net size BEFORE and AFTER plus the refined model's own sampled-cell inventory, so the shape-unchanged claim is checkable. Sources: .cad.json or STEP/IGES (a B-rep source refines into CAD JSON -- the representation the refined model serializes to; warned). One-shot export: the source file is untouched. Opens with load_model like any .cad.json.",
    inputSchema: {
      path: modelPath,
      cadRead: cadReadSchema.optional().describe("STEP/IGES sources only: how the shape is read (meshio++ 18.3) -- deflection/angularDeflection of the triangulation, heal (ShapeFix_Shape + sewing) and sewTolerance; the response then carries a `heal` report. Ignored with a warning for .cad.json"),
      outputPath: z.string().describe("Absolute path to write the refined model to as .cad.json (must not be the source path)"),
      subdivisions: z.union([z.number(), z.array(z.number())]).optional().describe("Knot-insertion splits per span -- one number, or one per parametric direction"),
      elevate: z.union([z.number(), z.array(z.number())]).optional().describe("Degree elevation -- one number, or one per parametric direction"),
      sampleSubdivisions: z.number().optional().describe("Cells per knot span and direction of the returned sampling; 0 is automatic"),
      trimSamples: z.number().optional().describe("Points per knot span a trimming curve is sampled at, 2..4096"),
      edges: z.boolean().optional().describe("Also sample the edges that have a 3-D curve"),
      trim: z.boolean().optional().describe("Keep only the cells inside the trimming loops"),
    },
  },
  wrap((args: Parameters<typeof igaRefineTool>[1]) => igaRefineTool(ctx, args))
);

server.registerTool(
  "iga_evaluate",
  {
    description:
      "Evaluate one NURBS face at explicit parametric coordinates (meshio++ iga_evaluate): the exact surface point(s), optionally with first derivatives (derivatives: 1 adds them plus the unit normals of a surface) and the inside flag (1 where the face's trimming loops contain the point). `face` is the 0-based face index (iga_sample reports the inventory); `params` is a flat array with 2 numbers (u, v) per point. An out-of-range (u, v) throws with the knot range named. Facts only, nothing written. Sources: .cad.json or STEP/IGES.",
    inputSchema: {
      path: modelPath,
      cadRead: cadReadSchema.optional().describe("STEP/IGES sources only: how the shape is read (meshio++ 18.3) -- deflection/angularDeflection of the triangulation, heal (ShapeFix_Shape + sewing) and sewTolerance; the response then carries a `heal` report. Ignored with a warning for .cad.json"),
      face: z.number().describe("0-based face index to evaluate (iga_sample's inventory lists the faces)"),
      params: z.array(z.number()).describe("Flat parametric-coordinate array: 2 numbers (u, v) per point"),
      derivatives: z.number().optional().describe("1 also returns first derivatives and unit normals (default 0)"),
      trimSamples: z.number().optional().describe("Points per knot span a trimming curve is sampled at, 2..4096 (affects `inside`)"),
    },
  },
  wrap((args: Parameters<typeof igaEvaluateTool>[1]) => igaEvaluateTool(ctx, args))
);

server.registerTool(
  "promote_mesh_to_brep",
  {
    description:
      "Mesh -> B-rep promotion, Phase 2: sews a healed STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX mesh into a brand-new STEP/IGES/BREP file at outputPath (default targetFormat 'step') via the same writer pipeline export_brep uses. This is a ONE-SHOT EXPORT, not an in-place reclassification -- the original mesh source is left completely untouched; the written file is an ordinary, fully-editable B-rep document from the moment it exists (fillet/chamfer/measure_exact/get_mass_properties/further export_brep all just work on it -- open it with load_model to confirm). A component that never closes (even at the loosest sewing tolerance) is skipped and reported in skippedComponents/warnings, never silently dropped or forced into an invalid solid; if NO component closes, the call fails -- run check_mesh_health first to see why. Never requires a prior check_mesh_health call (fully standalone), but running one first is recommended. Optional unit (mm/cm/m/in/ft, default mm) applies the same real geometric scale export_brep's unit param does. Meshes above 50000 triangles are refused unless autoDecimate:true is passed (same coarsened-mesh semantics as check_mesh_health -- the written file derives from the coarsened mesh, stated in the response) or mergeFacets is set (one planar face per near-coplanar facet; accepted up to 300000 triangles, with the 50000 ceiling then applying to the faces left). B-rep sources return an error (nothing to promote); meshio++-only formats and 3MF are promoted from their extracted boundary surface (surface-derived; pending mesh edits baked).",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the new B-rep file to (must not be the source path)"),
      targetFormat: z.enum(["step", "iges", "brep"]).optional().describe("Output format (default: step)"),
      unit: z.string().optional().describe("Export unit: mm | cm | m | in | ft (default mm, no conversion)"),
      autoDecimate: z.boolean().optional().describe("When true and the mesh exceeds the 50000-triangle ceiling, promote from an mmgs-coarsened mesh instead (target ~1000 triangles; the written file derives from the coarsened mesh, stated in the response)"),
      mergeFacets: z
        .union([z.boolean(), z.object({ angleToleranceDeg: z.number().optional().describe("Max angle between a triangle and its facet's seed normal, degrees (0, 10]; default 1") })])
        .optional()
        .describe("Build ONE planar face per near-coplanar facet instead of one per triangle: a 19200-triangle faceted cube promotes in about 1 s instead of 50 s, and meshes up to 300000 triangles are accepted (the 50000 ceiling then applies to the faces left). A facet is merged only when every vertex lies within 1e-5 of the bounding-box diagonal of its best-fit plane and its boundary is one outer loop plus holes; anything else keeps its per-triangle faces, so a curved surface is never flattened. The response's merge block reports triangles, faces sewn, merged facets and facets kept per-triangle."),
    },
  },
  wrap((args: { path: string; outputPath: string; targetFormat?: string; unit?: string; autoDecimate?: boolean; mergeFacets?: boolean | { angleToleranceDeg?: number } }) => promoteMeshToBrepTool(ctx, args))
);

server.registerTool(
  "repair_mesh",
  {
    description:
      "Repairs a dirty STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX mesh (holes, self-intersections, non-manifold edges -- exactly what check_mesh_health diagnoses) into a NEW watertight STL file at outputPath, via fTetWild: tetrahedralizes the mesh, then takes the resulting volume mesh's own boundary -- watertight and manifold BY CONSTRUCTION regardless of how broken the input was, since fTetWild is built specifically to survive that input class where Gmsh's own classifySurfaces path throws or silently produces no elements (see generate_mesh's engine:'ftetwild' option). This is a ONE-SHOT EXPORT, not an in-place reclassification -- the original mesh source is left completely untouched. The natural next step is re-running check_mesh_health or promote_mesh_to_brep on the repaired output, which now typically closes where the original could not. B-rep sources return an error (nothing to repair); meshio++-only formats and 3MF are repaired from their extracted boundary surface (surface-derived; pending mesh edits baked). No triangle-count ceiling is imposed (unlike check_mesh_health/promote_mesh_to_brep's 50000-triangle cap, a property of their different, per-triangle OCCT sewing approach) -- a very large or very slow mesh may hit this server's own per-call timeout instead.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the repaired STL file to (must not be the source path)"),
    },
  },
  wrap((args: { path: string; outputPath: string }) => repairMeshTool(ctx, args))
);

server.registerTool(
  "diagnose_mesh",
  {
    description:
      "Read-only surface diagnosis of a mesh source (STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX; meshio++-only formats and 3MF through their extracted boundary surface) with meshio++ 22: a verdict (clean | repairable | defective — repairable means repair_mesh_surface can fix it), whether the surface is watertight, and the defects found (holes, non-manifold edges/vertices, inconsistently wound edges, degenerate faces, duplicate faces, self-intersections, inside-out components) each with a count and up to 200 marker positions (xyz triples in model units) showing where. Nothing is written. Run it before repair_mesh_surface and again on its output.",
    inputSchema: {
      path: modelPath,
      checkIntersections: z.boolean().optional().describe("Count self-intersections, the slowest check (default true)"),
    },
  },
  wrap((args: { path: string; checkIntersections?: boolean }) => diagnoseMeshTool(ctx, args))
);

server.registerTool(
  "repair_mesh_surface",
  {
    description:
      "Repairs a mesh source's surface with meshio++ 22's repair ladder — weld coincident points, split non-manifold edges, orient consistently, stitch, fill holes, remove degenerate faces — and writes a NEW STL at outputPath (the source is untouched). It keeps the original triangles wherever they were sound, unlike repair_mesh (fTetWild re-tetrahedralization, which rebuilds the whole surface). Returns the before/after diagnosis (verdict and defect counts), what each step did, and fullyRepaired. If defects remain, retry with options.fallback \"local\" (wrap only the bad places) or use repair_mesh. Holes wider than a tenth of the bounding-box diagonal stay open unless options.closeLargeHoles is true.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the repaired STL file to (must not be the source path)"),
      options: z
        .object({
          closeLargeHoles: z.boolean().optional().describe("Close holes of any size (default: only holes up to a tenth of the bounding-box diagonal)"),
          resolveSelfIntersections: z.boolean().optional().describe("Also split self-intersections (slower; default false)"),
          removeIslands: z.boolean().optional().describe("Drop tiny floating pieces (default false)"),
          fillStyle: z.enum(["fan", "flat", "curved"]).optional().describe("How a hole is filled (default curved)"),
          fallback: z.enum(["none", "local", "full"]).optional().describe("When defects remain: wrap the bad places (local) or the whole surface (full). Default none; wrapping can change geometry"),
          weldTolerance: z.number().min(0).optional().describe("Weld distance as a fraction of the bounding-box diagonal (default 1e-9)"),
        })
        .optional(),
    },
  },
  wrap((args: { path: string; outputPath: string; options?: MeshRepairOptions }) => repairMeshSurfaceTool(ctx, args))
);

server.registerTool(
  "export_technical_drawing",
  {
    description:
      "Write a 2D TECHNICAL DRAWING to .svg or .dxf: feature edges with hidden-line removal — visible runs solid, occluded runs dashed (SVG) or on a HIDDEN layer (DXF). Unlike export_svg_silhouette, which draws an outline only, this also draws interior feature edges and shows what is behind them. One view per file (export_drawing_sheet lays several out on one sheet); pinned annotations are baked in as dimensions. Works for B-rep, host-parseable mesh and meshio++/3MF boundary sources: the visibility test runs on tessellated triangles and calls no OCCT hidden-line API (that family is unavailable in this build), so it is not limited to B-rep. Treat it as a review/illustration artifact — use measure/measure_exact for any dimension you need to be sure of.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write (.svg or .dxf)"),
      view: z.string().optional().describe(`Named view: ${NAMED_VIEW_NAMES.join(", ")}. Unknown names warn and fall back to FRONT.`),
      direction: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Explicit view direction (model → camera); wins over `view`"),
      up: z.tuple([z.number(), z.number(), z.number()]).optional(),
      unit: z.string().optional().describe("Output unit (mm/cm/m/in/ft); a real coordinate scale, default mm"),
      strokeWidth: z.number().optional(),
      tessellationQuality: z.string().optional().describe('B-rep only: draft/standard/fine. Default "fine" — the drawing IS the tessellation, and a coarser one also raises the angle below which a face join reads as tangent.'),
      creaseAngleDeg: z
        .number()
        .optional()
        .describe("Mesh sources only: dihedral angle above which an interior edge is drawn. Default 35°, chosen to clear a coarse STL cylinder's own facet angle. Too low turns the drawing into a wireframe (which is warned about)."),
      format: z.enum(["svg", "dxf"]).optional(),
      layers: z.array(z.string()).optional().describe("Layer names/ids to restrict the drawing to (one output group per layer; SVG <g>, DXF LAYER table). Absent = every layer. B-rep sources only."),
    },
  },
  wrap(
    (args: {
      path: string;
      outputPath: string;
      view?: string;
      direction?: [number, number, number];
      up?: [number, number, number];
      unit?: string;
      strokeWidth?: number;
      tessellationQuality?: string;
      creaseAngleDeg?: number;
      format?: "svg" | "dxf";
      layers?: string[];
    }) => exportTechnicalDrawingTool(ctx, args)
  )
);

server.registerTool(
  "export_drawing_sheet",
  {
    description:
      "Write a multi-view DRAFTING SHEET to .svg, .dxf or .pdf: several views of one model (default front, top, right, iso) at one shared scale, inside a frame with a title block (title, scale ratio, projection method, date, views). Views are technical drawings by default — visible edges solid, hidden edges dashed (SVG) / on a HIDDEN layer (DXF) — and are aligned orthographically: first-angle (ISO, default) puts the top view BELOW the front and the right view on its LEFT; third-angle (ASME) mirrors that. Pinned annotations are drawn once each, in the orthographic view where the measured line reads at true length. paper \"fit\" (default) sizes the sheet to the views at 1:1 (or `scale`); A4–A0 (landscape) picks the largest ISO 5455 standard scale that fits and warns if none does. No unit conversion: the scale is a real drawn-to-actual ratio in millimetres. Works for B-rep, host-parseable mesh and meshio++/3MF boundary sources (edits baked in for B-rep; meshio/3MF boundary surfaces bake pending mesh edits). Optional `sections` add full section views cut from the same tessellation — each names its parent view, is drawn looking along the plane normal with the cut loops hatched at 45° on a SECTION layer/group, and marks the cutting plane with arrows and the label in the parent; `viewSections` cuts a view in place instead. A section whose plane misses the model is refused by name. A review/illustration artifact — use measure_exact for dimensions you must rely on.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write (.svg, .dxf or .pdf); must not be the source path"),
      views: z.array(z.string()).optional().describe(`Named views in any order (default front, top, right, iso): ${NAMED_VIEW_NAMES.join(", ")}`),
      format: z.enum(["svg", "dxf", "pdf"]).optional().describe("pdf is one vector page at true paper size"),
      paper: z.enum(["fit", "A4", "A3", "A2", "A1", "A0"]).optional().describe('Default "fit"'),
      projection: z.enum(["first", "third"]).optional().describe('Default "first" (ISO)'),
      scale: z
        .union([z.number(), z.string()])
        .optional()
        .describe('Sheet mm per model mm (e.g. 0.5), or a ratio string ("1:2", "2:1"), or "auto"; overrides the automatic choice'),
      hiddenLines: z.boolean().optional().describe("Draw hidden edges (default true); false draws outlines only"),
      creaseAngleDeg: z.number().optional().describe("Mesh sources only: dihedral angle above which an interior edge is drawn (default 35°)"),
      tessellationQuality: z.string().optional().describe('B-rep only: draft/standard/fine (default "fine")'),
      holeCallouts: z
        .boolean()
        .optional()
        .describe("B-rep only: draw a centre cross on every hole and one leader callout per hole group (`4× Ø5 THRU`, or `↧depth` when blind, plus the nearest standard designation) in each orthographic view looking down the hole axis; on a CENTER group (SVG) / CENTER layer (DXF). Default false."),
      hatchPatterns: sheetHatchSchema
        .optional()
        .describe("Hatch section cuts with patterns from a .pat file (the AutoCAD format). Names a pattern the file does not have, or a Part that does not exist, in warnings and keeps the usual hatch there. Patterns by Part or material need a B-rep source; `*` or no `use` works for every source. With partHatching, Parts that share a pattern get it at different angles."),
      partHatching: z
        .boolean()
        .optional()
        .describe("B-rep only, section cuts: hatch every cut solid differently. Solids of one Part share a pattern, chosen by its material. Default false (one 45° hatch)."),
      holeDimensions: sheetHoleDimensionsSchema
        .optional()
        .describe("B-rep only: dimension the hole centres in views looking down their axis. A form alone covers every hole, horizontally from the left edge and vertically from the bottom edge; a set (or a list of sets) chooses the view, the holes, the origin and the direction. A chain also gives the overall length as a reference value. Default off."),
      partsList: z
        .boolean()
        .optional()
        .describe("B-rep only: a numbered parts list above the title block (the Parts in BOM order) and one balloon per Part in one view. A Part that cannot be seen there is listed without a balloon. Default false."),
      balloonView: z.string().optional().describe("With partsList: the view that gets the balloons (default the exploded view, or the first view that is not cut)"),
      exploded: sheetExplodedSchema
        .optional()
        .describe('B-rep only: draw a view pulled apart, keyed by view name, e.g. {"iso":"Service"} or {"iso":{"name":"Service","step":2}}. The names come from set_exploded_view (see get_state). Thin lines lead each part back to its place, hidden lines are left out and the balloons of partsList follow the parts. Dimensions, sections, breaks and hole marks stay on the assembled views. Default: assembled'),
      title: z.string().optional().describe("Title-block title (default: the model's file name)"),
      fields: sheetFieldsSchema,
      template: z.string().optional().describe("Sheet template name (bundled starters ∪ libraryPath) supplying any setting not given explicitly"),
      libraryPath: z.string().optional().describe("User sheet-template library JSON"),
      layers: z.array(z.string()).optional().describe("Layer names/ids to restrict every view to (one group per layer in each view). Absent = every layer. B-rep sources only."),
      sections: z.array(sheetSectionSchema).optional(),
      viewSections: z.record(z.string(), sheetViewSectionSchema).optional(),
      breaks: sheetBreaksSchema
        .optional()
        .describe("Broken views of a long part: leave out its uniform middle and draw the rest together at a larger scale. Dimensions across a break print the true length. Holes and edges that a break meets are named in the warnings; breaks that overlap or reach past an end are refused"),
      detailViews: z
        .array(
          z.object({
            label: z.string().min(1).describe('Short detail label (e.g. "B")'),
            view: z.string().min(1).describe('Parent view name whose projected 2D segments are cropped (e.g. "front")'),
            center: z.tuple([z.number(), z.number()]).describe("Crop circle center [cx, cy] in parent-view 2D coordinates"),
            radius: z.number().positive().describe("Crop circle radius (> 0) in parent-view 2D coordinates"),
            magnification: z.number().positive().describe("Detail magnification factor (> 0, e.g. 2 for 2:1)"),
          })
        )
        .optional()
        .describe("Optional circular magnified detail callouts cropped from a parent view's projected segments."),
      date: z.string().optional().describe("Title-block date (YYYY-MM-DD). Default: today's date, or none when `deterministic`."),
      deterministic: z
        .boolean()
        .optional()
        .describe("Leave the export-day date out of the title block (unless `date` is given), so exporting the same model on different days gives identical bytes."),
    },
  },
  wrap(
    (args: {
      path: string;
      outputPath: string;
      views?: string[];
      format?: "svg" | "dxf" | "pdf";
      paper?: string;
      projection?: string;
      scale?: number | string;
      hiddenLines?: boolean;
      creaseAngleDeg?: number;
      tessellationQuality?: string;
      holeCallouts?: boolean;
      holeDimensions?: z.infer<typeof sheetHoleDimensionsSchema>;
      hatchPatterns?: import("./hatchFile").HatchFileInput;
      partHatching?: boolean;
      partsList?: boolean;
      balloonView?: string;
      exploded?: z.infer<typeof sheetExplodedSchema>;
      title?: string;
      fields?: { author?: string; drawingNumber?: string; revision?: string; material?: string };
      template?: string;
      libraryPath?: string;
      layers?: string[];
      sections?: import("./sheetSettings").SheetSectionInput[];
      viewSections?: Record<string, { origin: [number, number, number]; normal: [number, number, number]; flip?: boolean }>;
      breaks?: import("./sheetSettings").SheetBreakInput[];
      detailViews?: Array<{ label: string; view: string; center: [number, number]; radius: number; magnification: number }>;
      date?: string;
      deterministic?: boolean;
    }) => exportDrawingSheetTool(ctx, args)
  )
);

server.registerTool(
  "batch_export",
  {
    description:
      "Export MANY models in one call, one row per file: a B-rep format (step/iges/brep), a one-view technical drawing (svg/dxf), or a drawing sheet (sheet-svg/sheet-dxf). Each file goes through the same single-file tool (export_brep / export_technical_drawing / export_drawing_sheet), so a batched output is identical to exporting it alone. One bad file is a failed row, never an aborted batch. Sources are never written; an output that would overwrite an input is always refused; existing outputs follow onCollision (skip by default, suffix, or overwrite). Each row states editsBaked (B-rep sources bake their whole op list; mesh sources' drawings bake their pending edits through the headless mesh-edit replay and say so). A long batch runs on a few kernel processes at once (CAD_PREVIEW_PARALLEL_JOBS=1 turns that off); rows and output names keep input order. Per-file progress; cancelling starts no further file and keeps what was written. Design table: `configurations` (names) or `allConfigurations` writes one file per input per configuration (<stem>-<config>.<ext>) through the same writers, without changing any model's stored active configuration. Also returns a TSV table (optionally written to reportPath).",
    inputSchema: {
      inputs: z.array(z.string()).optional().describe("Model paths (give this OR root)"),
      root: z.string().optional().describe("Folder scanned like list_workspace_models (give this OR inputs)"),
      target: z.enum(["step", "iges", "brep", "svg", "dxf", "sheet-svg", "sheet-dxf"]),
      outDir: z.string().describe("Output folder (created if missing)"),
      naming: z.string().optional().describe('Output name pattern: {stem}, {ext}, {name}, {config} (default "{stem}.{ext}")'),
      onCollision: z.enum(["skip", "suffix", "overwrite"]).optional().describe('Existing outputs: default "skip"'),
      unit: z.string().optional().describe("B-rep and one-view targets: export unit (default mm)"),
      view: z.string().optional().describe("svg/dxf targets: named view (default front)"),
      template: z.string().optional().describe("sheet targets: sheet template name"),
      libraryPath: z.string().optional().describe("sheet targets: user sheet-template library"),
      reportPath: z.string().optional().describe("Also write the TSV table here"),
      deterministic: z.boolean().optional().describe("step and sheet targets: byte-reproducible output (see export_brep / export_drawing_sheet)"),
      configurations: z.array(z.string()).optional().describe("Design table: export every input once per named configuration, as <stem>-<config>.<ext> ({config} in naming). The stored activeConfiguration is not changed."),
      allConfigurations: z.boolean().optional().describe("Design table: export every input under each configuration it stores (an input with none is a skipped row)"),
    },
  },
  wrap(
    (
      args: {
        configurations?: string[];
        allConfigurations?: boolean;
        inputs?: string[];
        root?: string;
        target: string;
        outDir: string;
        naming?: string;
        onCollision?: string;
        unit?: string;
        view?: string;
        template?: string;
        libraryPath?: string;
        reportPath?: string;
        deterministic?: boolean;
      },
      onProgress
    ) => batchExportTool(ctx, args, onProgress, jobScope.getStore()?.signal)
  )
);

server.registerTool(
  "save_sheet_template",
  {
    description:
      "Save a reusable drawing-sheet template (views, projection, paper, scale, title-block fields — never geometry) into a caller-named library JSON — the mesh-preset tools' shape. Validated by resolving it once; refuses an existing name unless overwrite. export_drawing_sheet applies one via `template` + `libraryPath`. Kernel-free; touches no model.",
    inputSchema: {
      libraryPath: z.string().describe("Library JSON to write (created if missing)"),
      name: z.string(),
      description: z.string().optional(),
      views: z.array(z.string()).optional(),
      format: z.enum(["svg", "dxf"]).optional(),
      paper: z.enum(["fit", "A4", "A3", "A2", "A1", "A0"]).optional(),
      projection: z.enum(["first", "third"]).optional(),
      scale: z.union([z.number(), z.string()]).optional(),
      title: z.string().optional(),
      fields: sheetFieldsSchema,
      layers: z.array(z.string()).optional().describe("Layer names/ids to restrict every view to"),
      sections: z.array(sheetSectionSchema).optional().describe("Named section views, each cut from the same tessellation as its parent view"),
      viewSections: z.record(z.string(), sheetViewSectionSchema).optional().describe("In-place cuts keyed by view name"),
      breaks: sheetBreaksSchema.optional().describe("Stretches of a long part to leave out"),
      holeCallouts: z.boolean().optional(),
      holeDimensions: sheetHoleDimensionsSchema.optional(),
      hatchPatterns: sheetHatchSchema.optional().describe("Hatch patterns from a .pat file"),
      partHatching: z.boolean().optional().describe("Hatch each cut Part differently"),
      partsList: z.boolean().optional().describe("Parts list with one balloon per Part"),
      balloonView: z.string().optional(),
      exploded: sheetExplodedSchema.optional().describe("Views drawn pulled apart. The model supplies the exploded view of that name"),
      overwrite: z.boolean().optional(),
    },
  },
  wrap((args: Parameters<typeof saveSheetTemplate>[0]) => saveSheetTemplate(args))
);

server.registerTool(
  "list_sheet_templates",
  {
    description:
      "List drawing-sheet templates: the bundled starters (iso-a3-first, asme-a3-third, front-fit-1to1), unioned with `libraryPath`'s entries when given (yours win name collisions, reported in warnings). Kernel-free.",
    inputSchema: { libraryPath: z.string().optional() },
  },
  wrap((args: { libraryPath?: string }) => listSheetTemplates({ ...args, extensionPath }))
);

server.registerTool(
  "export_svg_silhouette",
  {
    description:
      "Write a 2D OUTLINE (silhouette) of a model to an .svg or .dxf file. OUTLINE ONLY -- there is NO hidden-line removal here (use export_technical_drawing for that), so this is NOT a dimensioned 2D technical drawing: back-facing geometry is not drawn, but neither are interior feature edges that don't lie on a silhouette. (OCCT's hidden-line machinery is entirely unavailable in this WASM build; HLRAppli_ReflectLines was probed and produced a strictly worse drawing.) Supports every source with host-side geometry: STEP/IGES/BREP (edits baked in, outline derived from the tessellation) and STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX (pending edits baked in by the headless mesh-edit replay), and meshio++-only/3MF sources from their extracted boundary surface (surface-derived; pending mesh edits baked). Pick a named view (FRONT/BACK/TOP/BOTTOM/LEFT/RIGHT/ISO, matching render_snapshot's directions) or pass an explicit direction vector. 1 output unit = 1 model unit, so the output prints 1:1; the optional unit param (mm/cm/m/in/ft) applies the same real geometric scale export_brep's does. Output format is \"svg\" (default) or \"dxf\" — DXF chains silhouette segments into LWPOLYLINEs (with bulges for arcs where detected) plus singleton LINEs.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path to write the .svg/.dxf to (must not be the source path)"),
      view: z.string().optional().describe("Named view: FRONT | BACK | TOP | BOTTOM | LEFT | RIGHT | ISO (default FRONT)"),
      direction: z.array(z.number()).optional().describe("Explicit view direction [x,y,z] (model -> camera); overrides view"),
      up: z.array(z.number()).optional().describe("Explicit up vector [x,y,z]"),
      unit: z.string().optional().describe("Output unit: mm | cm | m | in | ft (default mm, no conversion)"),
      strokeWidth: z.number().optional().describe("SVG only: stroke width in output units (default: proportional to the drawing's size)"),
      tessellationQuality: z.string().optional().describe("B-rep sources only: draft | standard | fine (default fine)"),
      format: z.enum(["svg", "dxf"]).optional().describe("Output format: svg (default) or dxf"),
      layers: z.array(z.string()).optional().describe("Layer names/ids to restrict the drawing to (one output group per layer; SVG <g>, DXF LAYER table). Absent = every layer. B-rep sources only."),
    },
  },
  wrap((args: { path: string; outputPath: string; view?: string; direction?: number[]; up?: number[]; unit?: string; strokeWidth?: number; tessellationQuality?: string; format?: string; layers?: string[] }) =>
    exportSvgSilhouetteTool(ctx, args)
  )
);

server.registerTool(
  "list_workspace_models",
  {
    description:
      "Stateless discovery: given a folder, return every CAD file routeFile() recognizes beneath it (depth-capped walk; .git and node_modules are never scanned), each with its detected format/strategy and which companion sidecars (.edits.json/.parts.json/.annotations.json/.mesh.json/.view.json/.geo) currently exist beside it. Caps are reported via truncated + warnings — the list is never quietly partial. Purely additive over load_model's own routing rules: use it to discover what's in a project before calling explicit-path tools; every other tool stays fully path-explicit (this server has no open-document state).",
    inputSchema: {
      root: z.string().describe("Absolute path to the folder to scan"),
    },
  },
  wrap((args: { root: string }) => listWorkspaceModels(args))
);

server.registerTool(
  "get_state",
  {
    description:
      "Read the model's sidecar state without loading geometry: the edit-op stack (indexed, with descriptions), parametric variables (with evaluated values), parts (plus additive namedPoses and joints), and mesh options. `revisions` holds a content fingerprint per sidecar (edits, parts, layers, planes, annotations, mesh): pass one as `expectedRevision` to a write tool (apply_edit_ops, naca_section, wing_from_sections, run_parametric_script, remove_edit_op, set_variables, set_part, set_named_pose, delete_named_pose, set_joint, delete_joint, set_plane, set_layer, assign_layer, pin_annotation, set_mesh_options, apply_mesh_preset, create_wake_region, solve_sketch, trim_extend_sketch) and the write is refused with code stale-revision if that sidecar changed in the meantime. Every such write returns its new `revision`.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => getState(args))
);

server.registerTool(
  "apply_edit_ops",
  {
    description:
      "Validate and append edit operations to the model's op stack (persisted to <model>.edits.json — this call never writes the CAD file itself; the VS Code extension replays the same sidecar. Use save_model separately to bake the tail into the source). Returns a per-op accept/reject report and, for B-rep sources, the post-replay entity inventory (topology-changing ops renumber face/edge ids). Use dryRun to validate without persisting. A fillet or chamfer that fails for its size gets a `workingSize` in its report entry: `size`, the largest smaller size that built on a copy, and `failingEdges`, the edges that fail at the asked size. Nothing is applied; remove the op and send it again at that size. Optional `sketchConstraints` replaces the sidecar's sketch constraint list (roadmap 6.4 Phase 1 + Phase 2 slice; indices are into the FULL op list — kinds: coincident/horizontal/vertical/horizontalPoints/verticalPoints/distanceX/distanceY/distance ({kind,a:{op,at},b:{op,at},value}), equalLength/parallel/perpendicular ({kind,a:{op},b:{op}}), angle ({kind,a:{op},b:{op},value} in degrees), pointOnLine ({kind,point:{op,at},line:{op}}), pointLineDistance ({kind,point:{op,at},line:{op},value,expr?}), symmetric ({kind,a:{op,at},b:{op,at},line:{op}}), pointSymmetric ({kind,a:{op,at},b:{op,at},about:{op,at}}), pointOnPerpBisector ({kind,point:{op,at},line:{op}}), diameter ({kind,entity:{op},value,expr?}), arcLength ({kind,entity:{op},value,expr?} over addArc), fixed ({kind,at:{op,at}}); `at` is start/end for addLine, position for addPoint) — solve them with solve_sketch. Omit to keep the stored list; pass [] to clear.",
    inputSchema: { path: modelPath, ops: rawOps, dryRun: z.boolean().optional(), sketchConstraints: z.array(z.looseObject({})).optional() },
  },
  wrap((args: { path: string; ops: Array<Record<string, unknown>>; dryRun?: boolean; sketchConstraints?: Array<Record<string, unknown>> }) => applyEditOps(ctx, args))
);

server.registerTool(
  "import_svg",
  {
    description:
      "Import an SVG file's shape elements (<path>, <rect>, <circle>, <ellipse>, <line>, <polyline>, <polygon> — full transform-list composition, i.e. a real Inkscape/Illustrator 'convert text to outlines' export wrapped in <g transform=\"...\"> groups imports at the right place and scale) as sketch addPolyline ops, then — unless buildSurfaces is false — groups each region (one outer loop plus its holes) into an addSurfaceFromLines op, so a letter with a counter (an \"O\") imports as one ready-to-extrude holed face. <use> and <text> elements are recognized and warned about (not traced) rather than silently skipped; convert text to outlines/paths first. B-rep sources only (addPolyline/addSurfaceFromLines are BREP_ONLY_OPS). Same placement convention as the interactive File ▸ Import SVG… (SVG's Y-down flipped to this codebase's Y-up, flat in the XY plane, 1 SVG unit = 1mm × scale, plus an optional origin offset) — the two share the same parser, so they can never disagree. Persists to <model>.edits.json like apply_edit_ops; use dryRun to preview the polyline count without persisting (surfaces are never built on a dry run).",
    inputSchema: {
      path: modelPath,
      svgPath: z.string().describe("Absolute path to the .svg file to import (must not be the model's own path)"),
      scale: z.number().optional().describe("Uniform scale applied after the Y-flip (default 1 — 1 SVG user unit = 1mm)"),
      origin: z.tuple([z.number(), z.number(), z.number()]).optional().describe("World-space [x,y,z] offset applied after scaling (default [0,0,0])"),
      buildSurfaces: z.boolean().optional().describe("Group loops into addSurfaceFromLines ops (default true)"),
      dryRun: z.boolean().optional(),
    },
  },
  wrap(
    (args: { path: string; svgPath: string; scale?: number; origin?: [number, number, number]; buildSurfaces?: boolean; dryRun?: boolean }) =>
      importSvgTool(ctx, args)
  )
);

server.registerTool(
  "import_dxf",
  {
    description:
      "Import an ASCII DXF file's model-space ENTITIES and BLOCKS (LINE, LWPOLYLINE with bulge arcs, POLYLINE/VERTEX, CIRCLE, ARC, ELLIPSE and SPLINE control points) as sketch edit ops (addLine/addPolyline/addCircleProfile/addArc/addEllipseArc/addSpline), flat in the XY plane at z=0 with Y-up coordinates, scaled to millimetres from the HEADER $INSUNITS declaration (absent/unitless = 1 DXF unit = 1 mm). INSERT references expand with insertion point, block base point, X/Y scale and rotation (nested block transforms compose, cycles/depth/unknown blocks are warned; MINSERT arrays are skipped with a warning); circular/elliptical geometry under a non-uniform INSERT scale is skipped with a warning rather than distorted, and an ELLIPSE off the XY plane is skipped. TEXT, DIMENSION, HATCH, ATTRIB and paper space are ignored; unsupported/malformed entities are reported in warnings, never guessed. B-rep sources only; the headless twin of File ▸ Import DXF… shares dxfImport.ts's parser. Persists to <model>.edits.json via apply_edit_ops; dryRun previews the entity/kind counts without writing. The CAD source is never modified.",
    inputSchema: {
      path: modelPath,
      dxfPath: z.string().describe("Absolute path to the .dxf file to import (must not be the model's own path)"),
      dryRun: z.boolean().optional().describe("Report the parsed entity/kind counts without persisting ops"),
    },
  },
  wrap((args: { path: string; dxfPath: string; dryRun?: boolean }) => importDxfTool(ctx, args))
);

server.registerTool(
  "add_text",
  {
    description:
      "Render a text string to 3D-ready sketch outlines and import it: the bundled OpenSCAD WASM renders text() to SVG with the shipped Barlow Regular (SIL OFL) font, then the same parser as import_svg emits sketch addPolyline ops and (unless buildSurfaces is false) one addSurfaceFromLines per region — so a letter with a counter such as 'O' imports as a ready-to-extrude holed face. No kernel text/font binding and no system-font discovery; B-rep sources only (addPolyline/addSurfaceFromLines are BREP_ONLY_OPS). Persists to <model>.edits.json like apply_edit_ops; dryRun previews counts without persisting. Optional origin/scale follow import_svg's placement convention (flat in XY, Y-up).",
    inputSchema: {
      path: modelPath,
      text: z.string().describe("Text to outline (non-empty; passed as a -D define, never interpolated into SCAD source)"),
      size: z.number().positive().optional().describe("Text height in model units (default 10)"),
      scale: z.number().optional().describe("Uniform scale after placement (default 1)"),
      origin: z.tuple([z.number(), z.number(), z.number()]).optional().describe("World-space [x,y,z] offset (default [0,0,0])"),
      buildSurfaces: z.boolean().optional().describe("Group loops into addSurfaceFromLines ops (default true)"),
      dryRun: z.boolean().optional(),
    },
  },
  wrap(
    (args: { path: string; text: string; size?: number; scale?: number; origin?: [number, number, number]; buildSurfaces?: boolean; dryRun?: boolean }) =>
      addTextTool(ctx, args)
  )
);

server.registerTool(
  "naca_section",
  {
    description:
      "Append one NACA four-digit airfoil section (two addSpline edges, plus a closing addLine for a blunt trailing edge) to the model's op stack — the headless twin of File ▸ NACA Section… (same emitter, byte-identical ops for the same inputs). Frame: chord +X from the leading edge, thickness +Z, span +Y; position sets the leading edge, twistDeg twists about the quarter chord. B-rep sources only. Persists to <model>.edits.json like apply_edit_ops; dryRun validates and predicts sectionEdgeIds without persisting.",
    inputSchema: {
      path: modelPath,
      code: z.string().describe('Four-digit NACA code, e.g. "0012" or "2412" (leading zeros significant — pass a string, not a number)'),
      chord: z.number().describe("Chord length in mm (> 0)"),
      points: z.number().int().optional().describe("Cosine-spaced stations per surface, 10–500 (default 60)"),
      teGap: z.number().optional().describe("Trailing-edge opening as a fraction of chord: 0 = closed (default), up to 0.05 for a blunt edge"),
      twistDeg: z.number().optional().describe("Twist about the quarter chord in degrees, + = leading edge up (default 0)"),
      position: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Leading-edge position in mm (default [0,0,0])"),
      dryRun: z.boolean().optional(),
    },
  },
  wrap(
    (args: { path: string; code: string; chord: number; points?: number; teGap?: number; twistDeg?: number; position?: [number, number, number]; dryRun?: boolean }) =>
      nacaSectionTool(ctx, args)
  )
);

server.registerTool(
  "wing_from_sections",
  {
    description:
      "Loft a tapered wing from 2+ NACA stations in ONE batch (section ops plus a single loft { profileEdgeSets }) and name the loft's produced faces as wing Parts (Root / Tip / Upper skin / Lower skin, plus Trailing edge for a blunt TE) — created only into an empty Parts sidecar, never overwriting existing Parts. Each station: { span (strictly increasing, +Y), chord (> 0), twist (+ = LE up, about the quarter chord), dihedral (absolute +Z offset), code }. points/teGap/smoothing are uniform across stations (defaults 30 / 0 / true; points is 10–30 — denser sections lose their end caps in the loft). B-rep sources only. Always applies (a dry run could not yield the live face ids the Parts step needs); preview a single station with naca_section dryRun.",
    inputSchema: {
      path: modelPath,
      stations: z
        .array(
          z.looseObject({
            span: z.number(),
            chord: z.number(),
            twist: z.number(),
            dihedral: z.number(),
            code: z.string(),
          })
        )
        .describe("2+ wing stations in span order, e.g. [{span:0,chord:1000,twist:0,dihedral:0,code:'2412'},{span:1000,chord:400,twist:-4,dihedral:120,code:'0012'}]"),
      points: z.number().int().optional().describe("Cosine-spaced stations per surface per section, 10–30 (default 30; denser sections lose their end caps in the loft)"),
      teGap: z.number().optional().describe("Trailing-edge opening as a fraction of chord, uniform across stations (default 0 = closed)"),
      smoothing: z.boolean().optional().describe("Loft smoothing passthrough (default true)"),
    },
  },
  wrap(
    (args: { path: string; stations: Array<{ span: number; chord: number; twist: number; dihedral: number; code: string }>; points?: number; teGap?: number; smoothing?: boolean }) =>
      wingFromSectionsTool(ctx, args)
  )
);

server.registerTool(
  "run_parametric_script",
  {
    description:
      "Compiles a declarative parametric script into ops and appends them via the same path as apply_edit_ops — NOT a general scripting language (no code execution, no I/O). script = {variables?: [{name,expr}], steps: [...]}, each step exactly one of: {op: <EditOp>} (identical to one apply_edit_ops entry, exprs stay live) or {repeat: {times: number|expr, indexVar: string, body: [<EditOp>, ...]}} (expands body `times` times, indexVar bound to the 0-based iteration; body ops' exprs may reference indexVar/document variables/script variables via the same expression syntax set_variables uses, e.g. a bolt circle: exprs:{\"center[0]\":\"R*cos(i*360/N)\",\"center[1]\":\"R*sin(i*360/N)\"} — repeat-generated ops are fully baked to concrete numbers on output, exprs stripped). Returns a per-step accept/reject report and, for B-rep sources, the post-replay entity inventory. Use dryRun to compile/validate without persisting. See describe_capabilities.",
    inputSchema: {
      path: modelPath,
      script: z.looseObject({}).describe("{variables?: [{name,expr}], steps: [{op:...} | {repeat:{times,indexVar,body}}]}"),
      dryRun: z.boolean().optional(),
    },
  },
  wrap((args: { path: string; script: Record<string, unknown>; dryRun?: boolean }) => runParametricScriptTool(ctx, args))
);

server.registerTool(
  "remove_edit_op",
  {
    description:
      "Remove one op from anywhere in the stack by 0-based index (like the panel's per-row ✕). For a B-rep source with Parts, attempts the same best-effort entity-id rebinding apply_edit_ops gets (a removed topology-changing op re-tessellates everything after it) — reported in warnings.",
    inputSchema: { path: modelPath, index: z.number().int().describe("0-based index into the op stack") },
  },
  wrap((args: { path: string; index: number }) => removeEditOp(ctx, args))
);

server.registerTool(
  "move_edit_op",
  {
    description:
      "Move one op to a new position in the stack (the history row's drag): `from` is its 0-based index, `to` the index it should end up at. Replay then sees the new order, so geometry can differ; ids are positional. Refused with the reason when the move touches the baked prefix, crosses an op a stored selector query names, or swaps two ops that both reshape the model. Folders and configuration suppression follow the op; Parts rebind best-effort like remove_edit_op. `order` maps each old index to its new one.",
    inputSchema: {
      path: modelPath,
      from: z.number().int().describe("0-based index of the op to move"),
      to: z.number().int().describe("0-based index it should occupy afterwards"),
    },
  },
  wrap((args: { path: string; from: number; to: number }) => moveEditOp(ctx, args))
);

server.registerTool(
  "diagnostics_report",
  {
    description:
      "Assemble a redacted issue draft (title + markdown body) for a failing edit op: the op's kind and parameters, the replay diagnostic, and the extension/kernel/OS versions. Absolute paths are reduced to basenames; model bytes are never included and nothing is sent or opened — show the text to your user. Pass opIndex to name an op, or omit it to use the first op that did not apply.",
    inputSchema: {
      path: modelPath,
      opIndex: z.number().int().optional().describe("0-based op index; default = the first op that failed to apply"),
      error: z.string().optional().describe("Optional free-text error (e.g. a kernel crash message) to include, redacted"),
    },
  },
  wrap((args: { path: string; opIndex?: number; error?: string }) => diagnosticsReport(ctx, args))
);

server.registerTool(
  "set_edit_op_state",
  {
    description:
      "Suppress/unsuppress, rename and/or put one op (or a range) into a history folder, by 0-based index (the history row's eye, rename and folder). A suppressed op stays in the stack but replay skips it (its opOutcome reads suppressed, not a failure); a folder only groups consecutive rows in the Edits list (display only, replay never reads it); stored ops are never edited otherwise. Refused inside the baked prefix. Part ids are rebound best-effort like remove_edit_op.",
    inputSchema: {
      path: modelPath,
      index: z.number().int().describe("0-based index into the op stack"),
      suppressed: z.boolean().optional().describe("true to suppress, false to restore"),
      label: z.string().nullable().optional().describe("Display name for the row; null or empty clears it"),
      folder: z.string().nullable().optional().describe("History folder name for the op (or the whole index..toIndex range); consecutive ops with the same name show as one collapsible group. null or empty takes them out"),
      toIndex: z.number().int().optional().describe("With folder: last op of the range (inclusive); default = just index"),
    },
  },
  wrap((args: { path: string; index: number; suppressed?: boolean; label?: string | null; folder?: string | null; toIndex?: number }) => setEditOpState(ctx, args))
);

const libraryPath = z.string().describe("Absolute path to the script-library JSON file (you name it; it is created on first save)");
const optionalLibraryPath = z.string().optional().describe("Absolute path to your script-library JSON file. Omit to use the bundled starter library (spring, bolt-circle-flange, hex-bolt, king-post-truss) — pass it to union that file's entries on top (yours win name collisions).");

server.registerTool(
  "save_parametric_script",
  {
    description:
      "Save a named, parameterized script to a reusable library file so you don't re-derive the same bolt-pattern logic every session. The script is the exact same {variables?, steps} document run_parametric_script takes, and its own `variables` block IS its parameter list — there is no separate parameter schema. REFUSES to save a script that compiles to no ops, so a broken macro never enters the library silently. Pass overwrite:true to replace an existing name. Touches no model and no geometry.",
    inputSchema: {
      libraryPath,
      name: z.string().describe("Unique name within the library; how run_saved_script refers to it"),
      script: z.looseObject({}).describe("{variables?: [{name, expr}], steps: [...]} — identical to run_parametric_script's `script`"),
      description: z.string().optional().describe("Free text shown by list_parametric_scripts"),
      overwrite: z.boolean().optional().describe("Replace an existing script of the same name (default false: a name collision is an error)"),
    },
  },
  wrap((args: { libraryPath: string; name: string; script: Record<string, unknown>; description?: string; overwrite?: boolean }) =>
    saveParametricScript(args)
  )
);

server.registerTool(
  "list_parametric_scripts",
  {
    description:
      "List the saved scripts in a library file with their descriptions and declared parameters (name + default expression), so you can discover what is available without reading the raw JSON. Omit libraryPath to list the bundled starter library (spring, bolt-circle-flange, hex-bolt, king-post-truss); pass it to union that file's entries on top. A missing or empty library reads as empty with a warning, never an error.",
    inputSchema: { libraryPath: optionalLibraryPath },
  },
  wrap((args: { libraryPath?: string }) => listParametricScripts({ ...args, extensionPath }))
);

server.registerTool(
  "run_saved_script",
  {
    description:
      "Run a saved script from a library against a model, optionally overriding its declared parameters by name (e.g. {radius: 30, count: 8}). Your library file is searched first, then the bundled starter library (spring, bolt-circle-flange, hex-bolt, king-post-truss) — omit libraryPath to run a starter by name. Goes through the exact same compile/validate/bake/persist path as run_parametric_script — same B-rep-only op gate, same entity rebinding, same response — differing only in where the script came from. An override naming no declared parameter is warned about, not fatal.",
    inputSchema: {
      libraryPath: optionalLibraryPath,
      name: z.string().describe("The saved script's name, as reported by list_parametric_scripts"),
      path: modelPath,
      parameters: z
        .record(z.string(), z.union([z.number(), z.string()]))
        .optional()
        .describe("Per-parameter overrides by name; a number or an expression string. Unknown names are ignored with a warning."),
      dryRun: z.boolean().optional().describe("Compile and report without persisting"),
    },
  },
  wrap(
    (args: { libraryPath?: string; name: string; path: string; parameters?: Record<string, number | string>; dryRun?: boolean }) =>
      runSavedScript(ctx, args)
  )
);

server.registerTool(
  "screenshot_shape",
  {
    description:
      "Photograph ONE entity, framed to fill the image — the usual next step after inspect returns something surprising. ISOLATES the entity by default: a face framed at its own scale otherwise puts the camera inside the parent solid, so the image would be interior geometry or an occluded face. Pass context:true to keep the whole model visible (warned, since the entity may then be hidden). Defaults to an isometric, because a planar face seen along its own plane is a line. Facts only, via images (see describe_capabilities' verdictConventions). Requires Playwright + Chromium; check `supported`. B-rep sources only.",
    inputSchema: {
      path: modelPath,
      entityId: z.string().describe("solid-N / face-N / edge-N / point-N, from load_model or inspect"),
      view: z
        .discriminatedUnion("kind", [
          z.object({ kind: z.literal("named"), name: z.string() }),
          z.object({ kind: z.literal("current") }),
          z.object({ kind: z.literal("orbit-from-current"), azimuthDeg: z.number(), elevationDeg: z.number() }),
          z.object({
            kind: z.literal("look-from"),
            direction: z.tuple([z.number(), z.number(), z.number()]),
            up: z.tuple([z.number(), z.number(), z.number()]).optional(),
          }),
        ])
        .optional()
        .describe("Camera to frame the entity from; defaults to an isometric"),
      context: z.boolean().optional().describe("Keep the whole model visible instead of isolating the entity"),
      displayMode: snapshotDisplayMode,
      clip: snapshotClip,
      tessellationQuality: z.string().optional().describe(
        "B-rep only: draft | standard | fine. Omit for today's density (`standard` — omitting is indistinguishable from passing it). `fine` is ~3x the triangles of `standard` and `draft` roughly half, so it costs real time on a large model. An unrecognized value warns and falls back. The response reports the `tessellation` actually used (quality + deflections + triangleCount). A framed entity fills the image, so its own faceting is unusually visible here — this is where quality buys the most."
      ),
    },
  },
  wrap(
    (args: {
      path: string;
      entityId: string;
      view?: SnapshotView;
      context?: boolean;
      displayMode?: string;
      clip?: SnapshotClipInput;
      tessellationQuality?: string;
    }) => screenshotShapeTool(ctx, args)
  )
);

server.registerTool(
  "hit_test",
  {
    description:
      "Fire rays at the model and report which entity each one strikes, with the world-space hit point, the distance along the ray, and (for a face) its outward normal. The inverse of render_snapshot: use it to name the entity behind something you spotted in an image, or to answer 'what is directly above (x, y)?' by firing straight down. Pass MANY rays in one call — parsing and replaying the model dominates the cost and is paid once. Needs no browser, so unlike render_snapshot it never degrades to supported:false. B-rep sources only. Facts only (see describe_capabilities' verdictConventions).",
    inputSchema: {
      path: modelPath,
      rays: z
        .array(z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), direction: z.tuple([z.number(), z.number(), z.number()]) }))
        .describe("Rays in world space; `direction` need not be normalized"),
      mode: z
        .enum(["volume", "surface", "line", "point", "any"])
        .optional()
        .describe('Which entity kind to report. "volume" resolves a face hit up to its owning solid. Default "any" (nearest of face/edge/point).'),
      focus: z.array(z.string()).optional().describe("Only these entity ids (or solid ids) are hittable"),
      hide: z.array(z.string()).optional().describe("These entity ids (or solid ids) are ignored — useful to see what is behind a face"),
      tolerance: z
        .number()
        .optional()
        .describe("How near a ray must pass an edge/point to hit it, in model units. Default: 1% of the model's bbox diagonal (faces need no tolerance)."),
      tessellationQuality: z
        .string()
        .optional()
        .describe("Mesh the rays are cast against: draft | standard | fine (default standard). Faces need no tolerance, so on a curved face the triangles decide whether a ray lands or slips through a facet gap — use fine when a miss near a silhouette or a thin wall looks wrong. The response's `tessellation` block reports the mesh actually used."),
    },
  },
  wrap(
    (args: {
      path: string;
      rays: { origin: [number, number, number]; direction: [number, number, number] }[];
      mode?: "volume" | "surface" | "line" | "point" | "any";
      focus?: string[];
      hide?: string[];
      tolerance?: number;
      tessellationQuality?: string;
    }) => hitTestTool(ctx, args)
  )
);

server.registerTool(
  "list_standard_hole_sizes",
  {
    description:
      "Standard tapped/threaded hole sizes (ISO metric coarse/fine, Unified UNC/UNF) so you don't have to hard-code a pitch table. Facts only (see describe_capabilities' verdictConventions): each designation reports a tapDrillDiameter (for a hole that will be TAPPED with this thread) AND a clearanceDiameter (for a hole this size of bolt PASSES THROUGH) — which one applies depends on your intent, and this tool does not choose. Every diameter is in MILLIMETRES, imperial designations included, because mm is the unit every edit op consumes; *Radius fields are pre-halved to drop straight into addHole/addCounterboreHole/addCountersinkHole's `radius`. Omit both params to list everything. No model is read and no geometry is touched.",
    inputSchema: {
      standard: z
        .string()
        .optional()
        .describe(`One of: ${HOLE_STANDARDS.join(", ")}. Unrecognized values warn and list every standard.`),
      designation: z
        .string()
        .optional()
        .describe('A single size, e.g. "M6", "M10x1.25", "1/4-20" (case- and space-insensitive). Adds depthPresets for that size.'),
    },
  },
  wrap((args: { standard?: string; designation?: string }) => listStandardHoleSizes(args))
);

server.registerTool(
  "set_variables",
  {
    description:
      "Replace the model's named parametric variables (e.g. L = 20) and re-resolve every op expression against them — geometry rebuilds from the new values on the next load/mesh. A variable's expression may reference only variables defined above it in the list. Optional `comment` (a note) and `favourite` (pin in the Parameters table) are kept from the current list when omitted and cleared by an empty string or false. Optional `tolerance` is how far the made dimension may be off, for analyze_tolerances: ±0.1, +0.2/-0.1, or an ISO 286 class such as H7 when the variable is a diameter. Kept when omitted, cleared by an empty string. Op fields bind to variables via each op's `exprs` map. Sketches whose constraints use a variable are solved again and saved; one that cannot follow keeps its last shape and is named in `warnings`.",
    inputSchema: {
      path: modelPath,
      variables: z
        .array(z.object({ name: z.string(), expr: z.string(), comment: z.string().optional(), favourite: z.boolean().optional(), tolerance: z.string().optional() }))
        .describe("Full ordered variable list"),
    },
  },
  wrap((args: { path: string; variables: Array<{ name: string; expr: string; comment?: string; favourite?: boolean; tolerance?: string }> }) => setVariables(args))
);

server.registerTool(
  "import_variables",
  {
    description:
      "Import named variables from table text, or from a file with fromPath: a CSV or JSON file, or a FreeCAD .FCStd document, whose spreadsheet aliases and VarSet properties arrive with their formulas (they do not drive the FreeCAD shape; what cannot be read is under rejected with row 0). Text is CSV (header name, value|expression, unit, comment; or headerless name,expression[,unit|comment]) or a JSON array of {name, expr, unit?, comment?}. A unit (mm cm m in ft deg rad) converts a plain number. Without apply:true nothing is written: the reply lists what would be added, changed (old and new expression), left alone and rejected. Existing variables not in the text are kept.",
    inputSchema: {
      path: modelPath,
      text: z.string().max(200000).optional().describe("The CSV or JSON text"),
      fromPath: z.string().optional().describe("A .csv, .json or .FCStd file to read instead of text"),
      format: z.enum(["csv", "json"]).optional().describe("Guessed from the text when omitted"),
      apply: z.boolean().optional().describe("Write the changes; default is a preview"),
    },
  },
  wrap((args: { path: string; text?: string; fromPath?: string; format?: "csv" | "json"; apply?: boolean }) => importVariables(args))
);

server.registerTool(
  "set_configuration",
  {
    description:
      "Design table: create, update, rename, activate or remove a named CONFIGURATION of the model's variables (e.g. M6 / M8). A configuration is a sparse map of variable name -> expression override, stored in <model>.edits.json; the ops and their `exprs` never change — the active configuration is overlaid onto the variables before every expression resolves, so the same op list yields different geometry per configuration. `overrides` merges (an empty string or null removes one override; `replaceOverrides` replaces the whole map); `active: true` makes this the applied configuration (false un-applies it if it is the active one); `copyFrom` seeds a new configuration from another. A cell whose expression fails freezes at the variable's last-good value and is reported in `table[].errors`, never a crash. Variables — and, with `suppress`/`unsuppress`, which ops replay skips (a per-configuration list of op indices, overlaid at replay; the user's own per-op suppress toggle is separate) — are the only things a configuration changes (not Parts, mesh options or layers). To evaluate a configuration WITHOUT changing the stored selection, pass `configuration` to an export or meshing tool (export_brep, export_mesh, generate_mesh, get_mass_properties, ...) or `configurations`/`allConfigurations` to batch_export. Returns every configuration's evaluated values (`table`).",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Configuration name (the upsert key), 1-64 characters"),
      overrides: z.record(z.string(), z.string().nullable()).optional().describe("Variable name -> expression override; empty string or null clears that override"),
      replaceOverrides: z.boolean().optional().describe("Replace the whole override map instead of merging"),
      rename: z.string().optional().describe("New name for this configuration"),
      active: z.boolean().optional().describe("true applies this configuration; false un-applies it when it is the active one"),
      remove: z.boolean().optional().describe("Delete the configuration"),
      copyFrom: z.string().optional().describe("When creating, start from a copy of this configuration's overrides"),
      suppress: z.array(z.number().int().min(0)).optional().describe("0-based op indices this configuration suppresses (replay skips them; stored ops never change). Baked-prefix indices are refused"),
      unsuppress: z.array(z.number().int().min(0)).optional().describe("0-based op indices to stop suppressing in this configuration"),
    },
  },
  wrap(
    (args: {
      path: string;
      name: string;
      overrides?: Record<string, string | null>;
      replaceOverrides?: boolean;
      rename?: string;
      active?: boolean;
      remove?: boolean;
      copyFrom?: string;
      suppress?: number[];
      unsuppress?: number[];
    }) => setConfiguration(args)
  )
);

const revisionInput = {
  path: modelPath.describe("The new revision, which receives the Parts"),
  previousPath: modelPath.describe("The previous revision, with its .parts.json beside it"),
  parts: z.array(z.string()).optional().describe("Names of the Parts to carry; default all"),
};

server.registerTool(
  "compare_part_revision",
  {
    description:
      "Read-only: find the Parts of a model's previous revision in its new file (a supplier's new STEP, say). Each Part is kept, partly (some entities lost), review or lost. An entity that lies on the same surface but has another outline is listed as changed; one that moved or has several candidates is under review with its options, and is never decided for you. frame tells when the new file uses other units, axes or position. B-rep files only.",
    inputSchema: revisionInput,
  },
  wrap((args: { path: string; previousPath: string; parts?: string[] }) => comparePartRevision(ctx, args))
);

server.registerTool(
  "carry_parts",
  {
    description:
      "Write the Parts of a model's previous revision onto its new file, with their colours, roles, materials and mesh sizes. Run compare_part_revision first and show the result to the user. Nothing is written while an entity under review has no entry in choices. Parts already in the new file stay, except those of the same name, which are replaced.",
    inputSchema: {
      ...revisionInput,
      choices: z.record(z.string(), z.array(z.string())).optional().describe('For each old id under review, the ids of one listed option, or [] to leave it out, e.g. {"face-12": ["face-14"], "face-13": []}'),
    },
  },
  wrap((args: { path: string; previousPath: string; parts?: string[]; choices?: Record<string, string[]> }) => carryParts(ctx, args))
);

server.registerTool(
  "set_part",
  {
    description:
      "Create, update, or remove a named part (FEM sub-model-part) grouping entity ids from load_model's inventory. Parts drive per-part colours, Gmsh physical groups in mesh exports (B-rep sources), optional per-part meshSize refinement (a flat size confined to the part's own entities), and optional meshGrading (a distance-graded size AROUND the part — sizeAtWall within distNear, growing to sizeFar at distFar; B-rep sources only, same as physical groups and meshSize), and optional meshStructured (transfinite node count per meshed edge for an exact mapped grid on regular regions, optional grading coefficient for non-uniform spacing; B-rep sources only), and optional meshSwept (hexahedral layers swept from the part's source face along its prism direction; 3-D meshes, B-rep only), and optional meshBoundaryLayer (an anisotropic boundary layer along the part's edge-N walls: wallSize, growthRatio, thickness, quads; 2-D meshes only). Optional density (g/cm3) or material name gives the part a mass: generate_bom adds Density/Mass columns and a total, get_mass_properties on a solid-N inside the part reports massGrams; a part with no density is reported as missing, never zero. Omitted fields keep their current values; meshSize/meshGrading/meshStructured/meshBoundaryLayer/density: null clears them. Optional selector stores a re-executable SelectorQuery beside the raw surfaces cache (same shape resolve_selector takes) — the host re-resolves it against the current op list and overwrites surfaces on an oracle-clean result; null clears a stored one. A scene selector with a box/plane/radius filter is a rule-defined Part: its surfaces are re-evaluated after every edit (not rebound), and a change is reported as \"Part X: rule re-evaluated — N faces added, M lost\".",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Part name (the upsert key)"),
      remove: z.boolean().optional().describe("Remove the part instead of upserting"),
      newName: z.string().optional().describe("Rename the named part (stable id and membership preserved); the response's partEvents reports it as a rename, distinguishable from delete+add"),
      color: z.string().optional().describe("CSS hex colour, e.g. #ff8800"),
      volumes: z.array(z.string()).optional().describe("solid-N ids"),
      surfaces: z.array(z.string()).optional().describe("face-N ids (last-good cache when selector is set)"),
      lines: z.array(z.string()).optional().describe("edge-N ids"),
      points: z.array(z.string()).optional().describe("point-N ids"),
      meshSize: z.number().nullable().optional().describe("Target element size for local refinement; null clears"),
      density: z.number().nullable().optional().describe("Material density in g/cm3 (> 0); drives generate_bom mass and get_mass_properties mass for a solid-N in the Part; null clears"),
      origins: z.array(z.object({ source: z.string().optional(), author: z.string().optional(), licence: z.string().optional() })).nullable().optional().describe("Who made the part and under what licence, as its sources state it; replaces the stored list, null clears. generate_bom and the handoff manifest report it, with unknown where nothing is stated"),
      projectMaterial: z.object({ id: z.string().min(1), name: z.string().min(1), density: z.number().positive() })
        .optional().describe("Project preset snapshot with density in g/cm3. KKSS resolves material project:<preset-id> from the explicit project."),
      material: z.string().nullable().optional().describe("Bundled material name (steel, stainless steel, aluminium, copper, brass, titanium, abs, pla, petg, nylon, water) resolved to a density NUMBER + material intent snapshot on write; null clears material"),
      role: z
        .enum(["inlet", "outlet", "wall", "symmetry", "fixed", "loaded", "interface", "contact-primary", "contact-secondary", "far-field", "free", "keep-solid", "keep-empty"])
        .nullable()
        .optional()
        .describe("Simulation boundary/domain role for downstream case builders; null clears"),
      axes: z.string().nullable().optional().describe("Name (or id) of a local coordinate system from <model>.planes.json; null clears"),
      thicknessMm: z.number().positive().nullable().optional().describe("Shell/surface thickness in model millimetres (e.g. a mid-surface Part); null clears"),
      meshGrading: z
        .object({
          sizeAtWall: z.number().describe("Element size at/within distNear of the part's entities (> 0)"),
          sizeFar: z.number().describe("Element size at/beyond distFar (>= sizeAtWall)"),
          distNear: z.number().describe("Distance kept at sizeAtWall (>= 0)"),
          distFar: z.number().describe("Distance where size reaches sizeFar (> distNear)"),
        })
        .nullable()
        .optional()
        .describe("Distance-graded sizing anchored on this part; null clears"),
      meshStructured: z
        .object({
          divisions: z.number().describe("Nodes per meshed edge of this part's entities (integer >= 2)"),
          bySize: z.literal(true).optional().describe("Divide every edge by the part's meshSize (or sizeMax) instead; divisions is then the least. Opposite edges of a block still get the same count"),
          grading: z.number().optional().describe("Optional non-uniform edge grading: Gmsh Progression coefficient (> 0, not 1; omitted = uniform)"),
        })
        .nullable()
        .optional()
        .describe("Structured (transfinite) meshing for this part — exact mapped grid on regular regions, optionally graded along every edge; B-rep sources only; null clears"),
      meshSwept: z
        .object({
          layers: z.number().describe("Hexahedral layers along the sweep direction (integer >= 1)"),
        })
        .nullable()
        .optional()
        .describe("Swept hexahedral meshing of this part's solids: one end face is meshed with quads and carried in layers through every swept solid stacked on it, each with its own part's layer count, sharing the nodes where they meet. generate_mesh dimension 3, gmsh engine, B-rep only. Refused by name: a solid that is not prismatic, one that covers only part of another's face, and different layer counts on a shared side wall. null clears"),
      meshBoundaryLayer: z
        .object({
          wallSize: z.number().describe("Height of the first row at the wall (> 0, model units)"),
          growthRatio: z.number().describe("Growth ratio between successive rows (>= 1)"),
          thickness: z.number().describe("Total thickness of the layer stack (>= wallSize, model units)"),
          quads: z.boolean().optional().describe("Recombine the layer rows into quadrilaterals (default true)"),
        })
        .nullable()
        .optional()
        .describe("Anisotropic boundary layer along this part's edge-N walls — rows grow geometrically from wallSize; 2-D meshes (generate_mesh dimension 2), B-rep sources only; null clears"),
      selector: z.looseObject({}).nullable().optional().describe("SelectorQuery to store (validated structurally); null clears a stored one"),
    },
  },
  wrap(
    (args: {
      path: string;
      name: string;
      remove?: boolean;
      color?: string;
      volumes?: string[];
      surfaces?: string[];
      lines?: string[];
      points?: string[];
      meshSize?: number | null;
      density?: number | null;
      material?: string | null;
      origins?: import("./protocol").PartOrigin[] | null;
      role?: import("./protocol").PartRole | null;
      axes?: string | null;
      thicknessMm?: number | null;
      meshGrading?: { sizeAtWall: number; sizeFar: number; distNear: number; distFar: number } | null;
      meshStructured?: { divisions: number; bySize?: true; grading?: number } | null;
      meshBoundaryLayer?: { wallSize: number; growthRatio: number; thickness: number; quads?: boolean } | null;
      selector?: unknown;
    }) => setPart(args)
  )
);

server.registerTool(
  "set_named_pose",
  {
    description:
      "Create or replace a stored named rigid pose in the model's parts sidecar (additive top-level `poses` list; no separate sidecar file, shares the parts sidecar's expectedRevision guard). The pose map has the same shape as check_interference's `pose`: {\"PartName\": {rotate?: {axisPoint, axisDir, angleDeg}, translate?: [dx,dy,dz]}}, rotate then translate. Each pose key is resolved to the current Part's stable Part.id and stored alongside the authored name, so a later Part rename keeps its pose; a deleted Part is skipped with a warning when the pose is used. Returns the stored name, created flag, resolved partIds, all pose names, new revision and warnings. Kernel-free; never writes the CAD source.",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Pose name (non-empty, max 128 characters; upsert key)"),
      pose: z.record(z.string(), poseSpecSchema).describe("Pose map keyed by Part name (or stable Part id)"),
    },
  },
  wrap((args: { path: string; name: string; pose: Record<string, unknown> }) => setNamedPose(args))
);

server.registerTool(
  "delete_named_pose",
  {
    description:
      "Delete a stored named pose from the model's parts sidecar by name. Returns deleted (false + warning when the name was not stored), remaining pose names and the current parts revision. Kernel-free; never writes the CAD source.",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Stored pose name to delete"),
    },
  },
  wrap((args: { path: string; name: string }) => deleteNamedPose(args))
);

server.registerTool(
  "set_joint",
  {
    description:
      "Create or replace a stored checking-only kinematic joint in the model's parts sidecar (additive top-level `joints` list; no separate sidecar file, shares the parts sidecar's expectedRevision guard). One moving Part, a resolved axis and limits: type `revolute` rotates about axisPoint along axisDir in degrees [min,max]; type `slider` translates along the normalised axisDir direction in model units [min,max]. The current Part's stable Part.id is captured beside the authored name (renames survive; a deleted mapped id refuses the sweep rather than guessing a same-named Part). axisPoint/axisDir are resolved values stored authoritatively; optional axisFace is provenance only and is never re-read, so topology renumbering cannot move the axis. Returns the stored joint, created flag, partId, all joint names, new revision and warnings. Kernel-free; never writes the CAD source.",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Joint name (non-empty, max 128 characters; upsert key)"),
      type: z.enum(["revolute", "slider"]).describe("revolute (rotation, limits in degrees) or slider (translation, limits in model units)"),
      part: z.string().describe("Moving Part name (or stable Part id) this joint drives"),
      axisPoint: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Rotation centre (revolute) or origin (slider); default [0,0,0]"),
      axisDir: z.tuple([z.number(), z.number(), z.number()]).describe("Non-zero rotation axis / slider direction"),
      min: z.number().describe("Lower limit (degrees for revolute, length for slider)"),
      max: z.number().describe("Upper limit; must be >= min"),
      axisFace: z.string().optional().describe("Optional provenance face id the axis was derived from (stored only, never re-resolved)"),
    },
  },
  wrap((args: { path: string; name: string; type: "revolute" | "slider"; part: string; axisPoint?: [number, number, number]; axisDir: [number, number, number]; min: number; max: number; axisFace?: string }) => setJoint(args))
);

server.registerTool(
  "delete_joint",
  {
    description:
      "Delete a stored checking-only kinematic joint from the model's parts sidecar by name. Returns deleted (false + warning when the name was not stored), remaining joint names and the current parts revision. Kernel-free; never writes the CAD source.",
    inputSchema: {
      path: modelPath,
      name: z.string().describe("Stored joint name to delete"),
    },
  },
  wrap((args: { path: string; name: string }) => deleteJoint(args))
);

const ruleSides = {
  a: z.string().optional().describe("A Part by name, or an entity id (solid-N, face-N, edge-N, point-N). mass/volume: omit for the whole model"),
  b: z.string().optional().describe("distance/gap: the other side, written the same way"),
  min: z.number().optional().describe("Lowest allowed value: g, mm³ or mm"),
  max: z.number().optional().describe("Highest allowed value"),
};
const ruleQuantity = z.enum(["mass", "volume", "distance", "gap"]).describe("mass (g, needs a material or density on the Part), volume (mm³), distance (mm, never negative) or gap (mm, negative where two flat faces or a hole and its shaft overlap; a hole and a shaft are compared by diameter)");

server.registerTool(
  "set_design_rule",
  {
    description:
      "Create or replace a design rule: a named limit on the mass or volume of a Part (or of the whole model), or on the distance or gap between two things. Saved in the parts sidecar. The editor checks rules after each edit; check_design_rules checks them here. Faces a rule names follow the model through edits like a Part's do. Returns the stored rule, what it means in words, all rule names and the new revision. Never writes the CAD source.",
    inputSchema: { path: modelPath, name: z.string().describe("Rule name; an existing rule of this name is replaced"), quantity: ruleQuantity, ...ruleSides },
  },
  wrap((args: { path: string; name: string; quantity: string; a?: string; b?: string; min?: number; max?: number }) => setDesignRule(args))
);

server.registerTool(
  "delete_design_rule",
  {
    description: "Delete a design rule by name. Returns deleted, the remaining rule names and the new revision. Never writes the CAD source.",
    inputSchema: { path: modelPath, name: z.string().describe("Rule name") },
  },
  wrap((args: { path: string; name: string }) => deleteDesignRule(args))
);

server.registerTool(
  "check_design_rules",
  {
    description:
      "Measure the current model against its design rules (set_design_rule). Each rule is met, broken, or unchecked with the reason: a Part or face that is gone, a Part without a density, or two bodies that overlap where the depth cannot be read. Values are exact surface measurements. Read-only. B-rep sources only.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => checkDesignRules(ctx, args))
);

server.registerTool(
  "analyze_tolerances",
  {
    description:
      "How the tolerances of the variables add up in one measurement: a stored design rule, or quantity/a/b given here. Give variables a tolerance with set_variables first. Rebuilds the model with each toleranced variable at both of its limits, then rebuilds the two worst corners to check the sum. Returns the nominal value, worst (smallest and largest), likely (99.7% of the parts when each dimension spreads evenly around the middle of its tolerance), each dimension's share of the likely spread, `coupled` when the dimensions act on each other, and `outside`, the share of parts expected beyond the limits. At most 12 toleranced variables, 2 rebuilds each plus 3. Variables computed from a toleranced one move with it. Read-only. B-rep sources only.",
    inputSchema: { path: modelPath, rule: z.string().optional().describe("Name of a stored design rule. Or give quantity, a and b"), quantity: ruleQuantity.optional(), ...ruleSides },
  },
  wrap((args: { path: string; rule?: string; quantity?: string; a?: string; b?: string; min?: number; max?: number }) => analyzeTolerances(ctx, args))
);

const stepSchema = z.object({
  parts: z.array(z.string()).min(1).describe("What moves together: Parts by name, or solids (solid-3)"),
  direction: z.union([z.string(), z.array(z.number()).length(3)]).describe('"+Z", "-X", or [x, y, z]'),
  distance: z.number().positive().describe("How far, mm"),
  name: z.string().optional().describe("What the step is, e.g. \"Undo the bolts\""),
});
const allowanceSchema = z.number().min(0).optional().describe("Overlaps up to this wide do not stop a part, mm: threads and press fits modelled as overlapping bodies (default 0)");
const maxChecksSchema = z.number().int().min(0).optional().describe("Exact comparisons of two shapes at the most (default 300). 0 answers from triangles alone, which is faster");

server.registerTool(
  "check_part_removal",
  {
    description:
      "Can this Part leave the assembly in a straight line, and what stops it? Tries the model axes and the directions that the part's own faces suggest. `ways` lists the free directions, shortest first, with how far the part has to move to be clear. `blocked` names what is hit in each other direction, after how many mm and how wide the collision is. Without a free way, `after` lists the steps that have to come first and `then` the way out. Every free way is tried with the exact shapes (`confirmed`). No straight way out does not mean that assembly is impossible: a part can also be tilted, turned or bent. Solids that are in no Part count as parts of their own. Read-only. B-rep sources only.",
    inputSchema: { path: modelPath, part: z.string().describe("Part name, or a solid (solid-3)"), allowance: allowanceSchema, maxChecks: maxChecksSchema },
  },
  wrap((args: { path: string; part: string; allowance?: number; maxChecks?: number }) => checkPartRemoval(ctx, args))
);

server.registerTool(
  "plan_disassembly",
  {
    description:
      "In what order does the assembly come apart, moving parts in straight lines? Like parts that leave the same way share a step, and parts that can only leave together move as one (`together`). Each step has the form that set_exploded_view takes, with a distance that keeps the later steps clear. `stays` is the part left at the end (the largest one unless `base` is given), `stuck` names parts that no straight move frees and what holds them, `overlapsInPlace` the pairs that overlap where they stand. Reverse the steps for the assembly order. About a second for 10 parts and a minute for 40. Read-only. B-rep sources only.",
    inputSchema: { path: modelPath, base: z.string().optional().describe("The Part that stays in place"), allowance: allowanceSchema, maxChecks: maxChecksSchema },
  },
  wrap((args: { path: string; base?: string; allowance?: number; maxChecks?: number }) => planDisassembly(ctx, args))
);

server.registerTool(
  "set_exploded_view",
  {
    description:
      "Create or replace an exploded view: named, ordered steps that each move some Parts along a direction, each on top of the earlier ones. Saved in the parts sidecar, and never moves the model. plan_disassembly returns steps in this form; export_drawing_sheet draws the view with `exploded`. Returns the stored view, all view names and the new revision. Never writes the CAD source.",
    inputSchema: { path: modelPath, name: z.string().describe("View name; an existing view of this name is replaced"), steps: z.array(stepSchema).min(1) },
  },
  wrap((args: { path: string; name: string; steps: Array<z.infer<typeof stepSchema>> }) => setExplodedView(args))
);

server.registerTool(
  "delete_exploded_view",
  {
    description: "Delete an exploded view by name. Returns deleted, the remaining view names and the new revision. Never writes the CAD source.",
    inputSchema: { path: modelPath, name: z.string().describe("View name") },
  },
  wrap((args: { path: string; name: string }) => deleteExplodedView(args))
);

server.registerTool(
  "set_plane",
  {
    description:
      "Create, update, or remove a named construction plane in <model>.planes.json — a reusable datum for clipping and, later, for placing geometry. Addressed by id (stable), not by name (freely editable). A plane stores RESOLVED vectors, never a live face reference, so it is deliberately not rebound when a later op renumbers face ids; pass inspect's normal + planeOrigin for a face to record one. Omitting id creates a new plane.",
    inputSchema: {
      path: modelPath,
      id: z.string().optional().describe("plane-N id; omit to create a new plane"),
      name: z.string().optional().describe("Display name"),
      point: z.array(z.number()).length(3).optional().describe("A point ON the plane, e.g. inspect's planeOrigin"),
      normal: z.array(z.number()).length(3).optional().describe("Plane normal (normalized on write), e.g. inspect's normal"),
      derivedFrom: z.string().optional().describe("Display-only provenance, e.g. \"face-12\" — never resolved back to geometry"),
      coordType: z.enum(["cartesian", "cylindrical", "spherical"]).optional().describe("Local coordinate system type (default cartesian; cylindrical reports [r, thetaDeg, z], spherical reports [r, thetaDeg, phiDeg])"),
      xAxis: z.array(z.number()).length(3).optional().describe("Optional in-plane first axis (orthogonalized to normal); omit for deterministic default"),
      midplaneOf: z.array(z.string()).length(2).optional().describe("Two plane-N ids; create a midplane halfway between them (normals must be parallel)"),
      remove: z.boolean().optional().describe("Remove the plane with this id instead of upserting"),
    },
  },
  wrap(
    (args: {
      path: string;
      id?: string;
      name?: string;
      point?: number[];
      normal?: number[];
      derivedFrom?: string;
      coordType?: "cartesian" | "cylindrical" | "spherical";
      xAxis?: number[];
      midplaneOf?: string[];
      remove?: boolean;
    }) => setPlane(args)
  )
);

server.registerTool(
  "list_layers",
  {
    description:
      "Read-only inventory of a document's layers (presentation/drawing groups in <model>.layers.json) — the headless counterpart of the Layers panel. Layers answer which entities are shown, locked or drawn together — never which form a finite-element sub-model (that is Parts). Unassigned entities sit on the implicit default layer, which cannot be deleted. A hidden layer is still meshed and reaches no solver output.",
    inputSchema: {
      path: modelPath,
    },
  },
  wrap((args: { path: string }) => listLayers(args))
);

server.registerTool(
  "set_layer",
  {
    description:
      "Create, update, or remove a named layer in <model>.layers.json. Addressed by id (stable, never reused — layer-N), not by name. Deleting a layer returns its members to the default layer; the default layer itself cannot be deleted. Visibility and lock persist; use assign_layer for membership (member arrays here replace wholesale instead).",
    inputSchema: {
      path: modelPath,
      id: z.string().optional().describe("layer-N id; omit to create a new layer"),
      name: z.string().optional().describe("Display name"),
      color: z.string().optional().describe("CSS hex colour, e.g. #ff8800 (panel swatch + drawing-export colour)"),
      visible: z.boolean().optional().describe("Persisted visibility — a hidden layer stays hidden for drawings and agents"),
      locked: z.boolean().optional().describe("A locked entity refuses as an edit operand and as a Transform Gizmo target"),
      volumes: z.array(z.string()).optional().describe("solid-N ids (replaces wholesale; prefer assign_layer)"),
      surfaces: z.array(z.string()).optional().describe("face-N ids (replaces wholesale; prefer assign_layer)"),
      lines: z.array(z.string()).optional().describe("edge-N ids (replaces wholesale; prefer assign_layer)"),
      points: z.array(z.string()).optional().describe("point-N ids (replaces wholesale; prefer assign_layer)"),
      remove: z.boolean().optional().describe("Remove the layer with this id instead of upserting (members return to Default)"),
    },
  },
  wrap(
    (args: {
      path: string;
      id?: string;
      name?: string;
      color?: string;
      visible?: boolean;
      locked?: boolean;
      volumes?: string[];
      surfaces?: string[];
      lines?: string[];
      points?: string[];
      remove?: boolean;
    }) => setLayer(args)
  )
);

server.registerTool(
  "assign_layer",
  {
    description:
      "Assign entity ids to a layer, removing each from whatever other layer holds it — an entity belongs to at most one layer. Malformed ids throw; shape-valid ids persist as given (unresolved ids are reported by the op-change rebind, never silently repointed — use load_model's inventory for valid ids).",
    inputSchema: {
      path: modelPath,
      id: z.string().describe("layer-N id to assign to"),
      volumes: z.array(z.string()).optional().describe("solid-N ids"),
      surfaces: z.array(z.string()).optional().describe("face-N ids"),
      lines: z.array(z.string()).optional().describe("edge-N ids"),
      points: z.array(z.string()).optional().describe("point-N ids"),
    },
  },
  wrap(
    (args: {
      path: string;
      id: string;
      volumes?: string[];
      surfaces?: string[];
      lines?: string[];
      points?: string[];
    }) => assignLayer(args)
  )
);

server.registerTool(
  "pin_annotation",
  {
    description:
      "Pin a measurement — or a free-text note (tool: \"note\", text = the note, no linePoints/tolerance) — as a persisted annotation in <model>.annotations.json, or remove one by id — the headless counterpart of the Measure panel's Pin button and the viewer's right-click Pin note. A pin is a FROZEN snapshot (readout text, world-space anchor/line points, tolerance band), never live-recomputed; only whether it is detached is derived reactively. Anchors are positional entity ids accepted as given (a later renumbering is settled by the existing rebind pass, and an unresolvable pin renders detached rather than pointing at wrong geometry). Pinned annotations are what export_technical_drawing bakes as dimension glyphs, so this tool closes headless dimensioned drawings end to end. Tools \"weld\" and \"finish\" pin a drawing symbol after ISO 2553 or ISO 21920-1 to one edge or face (B-rep only): `symbol.type` is required, `text` is the weld's size (\"a5\", \"z7\") or the finish's requirement (\"Ra 3.2\") and may be omitted, and `anchorPoint` is any point near the place to mark. Drawings point the symbol at that edge or face in the view that shows it best; if an edit removes the edge or face, the symbol is detached, named in the export's warnings and left off. Symbols are notes: they do not affect mass, meshing or a solver case.",
    inputSchema: {
      path: modelPath,
      id: z.string().optional().describe("Annotation id; required with remove:true"),
      remove: z.boolean().optional().describe("Remove the annotation with this id instead of pinning"),
      tool: z.string().optional().describe("Which measurement is frozen: distance|edgeLength|angle|radius, note for a free-text note, or weld|finish for a drawing symbol"),
      text: z.string().optional().describe("Frozen readout, e.g. \"12.5 mm\" — or the note's text for tool note (cleaned to one line, max 500 chars)"),
      anchorPoint: z.array(z.number()).length(3).optional().describe("Frozen world-space label position"),
      linePoints: z.array(z.array(z.number()).length(3)).optional().describe("Frozen overlay line points: exactly 2 for distance/angle, empty for edgeLength/radius/note"),
      volumes: z.array(z.string()).optional().describe("Anchored solid-N ids"),
      surfaces: z.array(z.string()).optional().describe("Anchored face-N ids"),
      lines: z.array(z.string()).optional().describe("Anchored edge-N ids"),
      points: z.array(z.string()).optional().describe("Anchored point-N ids"),
      tolerance: z
        .object({
          nominal: z.number(),
          plus: z.number().optional(),
          minus: z.number().optional(),
          measured: z.number(),
          fit: z.string().optional(),
        })
        .optional()
        .describe("Tolerance band: plus/minus magnitudes >= 0 (minus defaults to plus), or an ISO 286 `fit` class (e.g. H7) whose limits are filled in from the nominal size in mm"),
      label: z.string().optional().describe("Optional user note"),
      symbol: z
        .object({
          type: z.enum([...WELD_TYPES, ...FINISH_TYPES]).describe("weld: fillet|square|v. finish: basic (any process)|machined (material removal required)|as-is (no material removal)"),
          side: z.enum(WELD_SIDES).optional().describe("weld: the side of the joint the arrow points to (default), the other side, or both"),
          length: z.string().optional().describe("weld: number, length and spacing, e.g. \"3x50(100)\""),
          allAround: z.boolean().optional().describe("weld: all around the joint"),
          tail: z.string().optional().describe("weld: text in the tail, e.g. a process number such as \"135\""),
        })
        .optional()
        .describe("Required with tool weld or finish"),
    },
  },
  wrap(
    (args: {
      path: string;
      id?: string;
      remove?: boolean;
      tool?: string;
      text?: string;
      anchorPoint?: number[];
      linePoints?: number[][];
      volumes?: string[];
      surfaces?: string[];
      lines?: string[];
      points?: string[];
      tolerance?: { nominal: number; plus?: number; minus?: number; measured: number; fit?: string };
      label?: string;
      symbol?: { type: string; side?: string; length?: string; allAround?: boolean; tail?: string };
    }) => pinAnnotation(args)
  )
);

server.registerTool(
  "set_mesh_options",
  {
    description:
      "Merge fields into the persisted mesh-generation options (<model>.mesh.json; also regenerates the one-way <model>.geo script). Invalid fields fall back to defaults with a warning. See describe_capabilities for the fields and defaults.",
    inputSchema: { path: modelPath, options: z.looseObject({}).describe("Partial MeshOptions") },
  },
  wrap((args: { path: string; options: Record<string, unknown> }) =>
    setMeshOptions({ path: args.path, options: args.options as Partial<MeshOptions> })
  )
);

server.registerTool(
  "create_wake_region",
  {
    description:
      "Append a wake refinement region behind a Part (box for axis-aligned flow, cylinder for skew flow) to the persisted mesh options (<model>.mesh.json; also regenerates the one-way <model>.geo script) — the headless twin of the FE Mesh panel's Wake behind Part row, same pure builder so both produce the same region. The region starts at the Part's downstream face and extends bodyLengths body lengths downstream, sized from the Part's streamwise extent plus margin.",
    inputSchema: {
      path: modelPath,
      part: z.string().describe("Exact Part name to build the wake behind"),
      flow: z.tuple([z.number(), z.number(), z.number()]).describe("Flow direction in model coordinates (non-zero [x, y, z])"),
      bodyLengths: z.number().optional().describe("Wake length in body lengths (default 5)"),
      marginMm: z.number().optional().describe("Cross-section margin in mm (default 10% of the Part diagonal)"),
      thickness: z.number().optional().describe("Transition thickness in mm for a box wake (default 0; ignored for a cylinder wake)"),
      sizeIn: z.number().optional().describe("Target element size inside the region in mm (default a third of sizeMax, else a twelfth of the model diagonal)"),
      dryRun: z.boolean().optional().describe("Preview the region without persisting it"),
    },
  },
  wrap((args: { path: string; part: string; flow: [number, number, number]; bodyLengths?: number; marginMm?: number; thickness?: number; sizeIn?: number; dryRun?: boolean }) =>
    createWakeRegion(ctx, args)
  )
);

server.registerTool(
  "inspect_step_pmi",
  {
    description:
      "Read the PMI a STEP (AP242) file carries, as facts: dimension values with their tolerance bands (formatted text included), datum names, and the geometric-tolerance count (their values cannot be read in this build — counted, never valued). Read-only: nothing is written, and the facts describe the source file as written even when edit ops are replayed (reported in warnings).",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => inspectStepPmiTool(ctx, args))
);

server.registerTool(
  "inspect_fem_setup",
  {
    description:
      "Read the simulation set-ups (FEM analyses) stored in a FreeCAD document (.FCStd): supports, loads, contacts and other conditions with their values in plain units, the materials, and the entity ids each was put on. Each reference is checked against the points FreeCAD saved on it; a condition that cannot be placed says why in `unplaced`. The last reference of a contact or tie is its primary side. Read-only facts: no load is applied to any solver. load_model already makes a Part of each condition when the model has none.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => inspectFemSetupTool(ctx, args))
);

server.registerTool(
  "extract_flow_volume",
  {
    description:
      "Write the fluid region around (or inside) a B-rep source as a NEW STEP file (outputPath, never the source) with a `<output>.parts.json` sidecar whose Parts are role-set by face classification (inlet/outlet/wall/far-field). Modes: box (external bounding-box enclosure minus the body), cshape (half-cylinder upstream fused to a downstream box, minus the body), internal (cavity capped from its opening loops and sewn). Enclosure margins are multiples of the body diagonal (upstream 1, downstream 3, lateral 0.75 by default).",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Absolute path of the new STEP file to write (must not be the source path)"),
      mode: z.enum(["box", "cshape", "internal"]).optional().describe("Enclosure shape (default box)"),
      upstream: z.number().optional().describe("Upstream enclosure margin in body diagonals (default 1)"),
      downstream: z.number().optional().describe("Downstream enclosure margin in body diagonals (default 3)"),
      lateral: z.number().optional().describe("Lateral enclosure margin in body diagonals (default 0.75)"),
      overwrite: z.boolean().optional().describe("Replace outputPath if it exists (default false)"),
    },
  },
  wrap((args: { path: string; outputPath: string; mode?: "box" | "cshape" | "internal"; upstream?: number; downstream?: number; lateral?: number; overwrite?: boolean }) =>
    extractFlowVolumeTool(ctx, args)
  )
);

server.registerTool(
  "check_curvature",
  {
    description:
      "Per-face curvature facts for a B-rep source: minimum radius (smallest |1/κ| over defined samples; null for planes) with defined/undefined sample counts per face-N. Facts only — signs follow each surface's own orientation and are not verdicts. B-rep sources only.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => checkCurvatureTool(ctx, args))
);

server.registerTool(
  "unfold_sheet_metal",
  {
    description:
      "Develop a constant-thickness folded B-rep part (planar flanges joined by cylindrical bends) into its flat pattern: returns thickness, per-bend radii/angles, flat length/width for the caller's kFactor (default 0.5, bend allowance (r + K t) theta) and the outline polygon; with outputPath it also writes the DXF (outline on CUT layer, bend tangent lines on BEND) to that new file. Refusals — non-sheet part, variable thickness, non-cylindrical bends, closed profile, branching/non-parallel bends — return supported:false with the reason.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().optional().describe("Absolute path of the new DXF file to write (must not be the source path; refused if it exists)"),
      kFactor: z.number().optional().describe("Bend-allowance K factor between 0 and 1 (default 0.5); the flat length is exact for this K"),
    },
  },
  wrap((args: { path: string; outputPath?: string; kFactor?: number }) => unfoldSheetMetalTool(ctx, args))
);

server.registerTool(
  "find_symmetry",
  {
    description:
      "Exact B-rep symmetry facts: for each principal plane through the centre of mass (inertia eigenvectors), reflect the shape and report |common volume| / volume (1 = exactly symmetric about that plane). Facts only — the symmetry verdict is yours. B-rep sources only; for meshes use find_symmetry_plane.",
    inputSchema: { path: modelPath },
  },
  wrap((args: { path: string }) => findSymmetryTool(ctx, args))
);

server.registerTool(
  "cut_to_symmetry_half",
  {
    description:
      "Cut the model to a symmetric half on one of its exact principal symmetry planes (default: the plane with the largest common-volume ratio; planeIndex selects another) by appending a splitByPlane keep:\"positive\" op. Creates a Part named for the plane (Symmetry X/Y/Z or Symmetry plane N) with role \"symmetry\" over the cut faces and a cumulative symmetryFraction (0.5 for one half cut, 0.25 for two) that the handoff manifest carries so integrated results can be scaled back. Refuses a plane whose commonRatio is below 0.999 rather than cutting on an approximate plane. B-rep sources only; never writes the CAD source.",
    inputSchema: {
      path: modelPath,
      planeIndex: z.number().int().optional().describe("0-based index into find_symmetry's planes (default: the highest commonRatio plane)"),
    },
  },
  wrap((args: { path: string; planeIndex?: number }) => cutSymmetryHalfTool(ctx, args))
);

server.registerTool(
  "check_sketch",
  {
    description:
      "What a sketch is missing before it will close: ends that nearly meet, lines nearly horizontal or vertical, nearly equal lengths and radii, and zero-length curves, within `tolerance` (mm, default 0.05). Each finding carries the constraint that would fix it (pass it to solve_sketch with the existing ones), marked `conflicts` when it fights them. Read-only; polyline ends are reported without a suggestion.",
    inputSchema: { path: modelPath, tolerance: z.number().positive().optional() },
  },
  wrap((args: { path: string; tolerance?: number }) => checkSketchTool(ctx, args))
);

server.registerTool(
  "solve_sketch",
  {
    description:
      "Solve the model's sketch constraints (roadmap 'Constrained 2D sketches', Phase 1 + Phase 2) over its sketched ops (addLine/addPoint, plus addArc/addCircleProfile/addEllipseArc curves) with FreeCAD's PlaneGCS, in the kernel worker. Reports facts: solver status (0 success, 1 converged, 2 failed, 3 invalid), degrees of freedom, fully-constrained flag, `planeMode` ('xy' when all referenced points share one Z, 'plane' for a derived plane-local frame on a tilted coplanar sketch), and the conflicting/redundant/partially-redundant constraint indices named by description — the verdict is yours. On a clean solve the solved coordinates/radii/angles are written back into the ops' own numeric fields and persisted to the edits sidecar (applied:true); a conflicting sketch is reported and left untouched; an expression-bound field counts as fixed and is never overwritten. Constraints come from the `constraints` parameter when supplied (kinds: coincident/horizontal/vertical/horizontalPoints/verticalPoints/distanceX/distanceY/distance ({kind,a:{op,at},b:{op,at},value}), equalLength/parallel/perpendicular/angle ({kind,a:{op},b:{op},value?} — angle in degrees), pointOnLine ({kind,point:{op,at},line:{op}}), radius ({kind,entity:{op},value}), equalRadius/tangent ({kind,a:{op},b:{op}}), pointOnCircle ({kind,point:{op,at},curve:{op}}), pointOnEllipse ({kind,point:{op,at},curve:{op}}), pointLineDistance ({kind,point:{op,at},line:{op},value,expr?}), symmetric ({kind,a:{op,at},b:{op,at},line:{op}}), diameter ({kind,entity:{op},value,expr?}), fixed ({kind,at:{op,at}}); value-bearing kinds accept optional expr resolved against the document variables before solving; `op` indexes the FULL op list, `at` is start/end/center for addLine/addArc/addCircleProfile, start/end/center/focus for addEllipseArc, and position for addPoint), else from the sidecar list carried by apply_edit_ops. Non-identical Z still solves when the geometry is coplanar: plane-local u is world +X projected onto the fitted plane (world +Y when the normal is parallel to +X), v = n x u with the normal sign chosen so v points toward +Z where possible, and horizontal/vertical/distanceX/distanceY/angle/tangency/radius mean that local frame; non-coplanar or collinear geometry returns supported:false with the reason. Optional `drag` ({point:{op,at}, target:[x,y,z]}) temporarily fixes that sketch point at the projected target and solves the rest, so a caller can evaluate a dragged pose without rewriting the ops; an expression-bound point refuses the drag. dryRun reports without persisting. Writes the edits sidecar only — never the CAD source (pass expectedRevision like other edits writes).",
    inputSchema: {
      path: modelPath,
      constraints: z.array(z.looseObject({})).optional().describe("Constraint list to solve instead of the sidecar's (validated like ops; malformed entries dropped and reported)"),
      dryRun: z.boolean().optional().describe("Report only — do not persist solved numbers (default false)"),
      analyze: z.boolean().optional().describe("Read-only missing-constraint check within tolerance (never modifies ops or constraints)"),
      tolerance: z.number().positive().optional().describe("Linear tolerance in mm for analyze mode (default 0.05)"),
      angleToleranceDeg: z.number().positive().lt(45).optional().describe("Angle tolerance in degrees for horizontal/vertical detection in analyze mode (default 1)"),
      drag: z.object({
        point: z.object({ op: z.number().int().nonnegative(), at: z.enum(["start", "end", "position", "center", "focus"]) }),
        target: z.tuple([z.number(), z.number(), z.number()]),
      }).optional().describe("Temporarily fix one sketch point at the projected target and solve the remaining geometry"),
    },
  },
  wrap((args: { path: string; constraints?: Array<Record<string, unknown>>; dryRun?: boolean; analyze?: boolean; tolerance?: number; angleToleranceDeg?: number; drag?: unknown }) => solveSketchTool(ctx, args))
);

server.registerTool(
  "sketch_dimension",
  {
    description:
      "Sketch dimension tool that writes a document variable: creates or updates a variable (auto D1, D2, … or `variable`), adds a driving constraint whose `expr` is bound to that variable (numeric cache kept), and solves by default. Kinds: distance (line length, a+b), distanceX/distanceY (a+b signed), radius/diameter (arc/circle entity {op}), arcLength (arc entity {op}, length in sketch units), pointLineDistance (point a + line {op}), angle (two lines lineA+lineB, degrees); `value` is a number or expression over existing variables. A clean solve persists the variable, constraint and solved op numbers together; solve:false persists only the variable+constraint; dryRun reports without persisting. A malformed operand, failing expression or conflicting solve writes nothing. B-rep sketch ops only; the CAD source is never written.",
    inputSchema: {
      path: modelPath,
      kind: z.enum(["distance", "distanceX", "distanceY", "radius", "diameter", "arcLength", "pointLineDistance", "angle"]).describe("Dimension kind"),
      a: z.looseObject({}).optional().describe("Point ref {op, at}: start/end/position/center"),
      b: z.looseObject({}).optional().describe("Second point ref for distance/distanceX/distanceY"),
      entity: z.looseObject({}).optional().describe("Radius/diameter/arcLength target {op} (addArc/addCircleProfile; arcLength needs addArc)"),
      line: z.looseObject({}).optional().describe("Target line ref {op} for pointLineDistance"),
      lineA: z.looseObject({}).optional().describe("First line ref {op} for angle"),
      lineB: z.looseObject({}).optional().describe("Second line ref {op} for angle"),
      value: z.union([z.number(), z.string()]).describe("Numeric dimension value or expression over document variables"),
      variable: z.string().optional().describe("Document variable to create or update (default: next free D1, D2, …)"),
      solve: z.boolean().optional().describe("Solve immediately and write solved numbers back (default true); false only adds the variable + constraint"),
      dryRun: z.boolean().optional().describe("Report without persisting anything"),
    },
  },
  wrap((args) => sketchDimensionTool(ctx, args as unknown as Parameters<typeof sketchDimensionTool>[1]))
);

server.registerTool(
  "add_pipe_network",
  {
    description:
      "Build a network of pipes from a table of nodes and runs, as one `pipeNetwork` op. Table rows (comma, semicolon or tab; # starts a comment): `node,name,from,x,y,z,bend` and `run,diameter,wall,node,node,…`. `from` names the node that the position starts from (empty: the origin); `bend` is the bend radius on the axis, allowed where exactly two pipes meet (empty: a sharp corner); `diameter` (outer) and `wall` of a run replace the ones given here. Runs that share a node are joined there, at any angle and also with equal diameters; the widest pipe of a branch must run on past the node. Numbers can be expressions over the document's variables. SHAPER's pipe network text files (nodes, connectivity and fillets section) are read too. `create`: pipe (default), fluid (the volume inside) or both (two touching bodies). Faults come back in `errors` with their line and nothing is saved: unknown or repeated nodes, start nodes that depend on each other, a bend too tight for its leg, a pipe too short for its joint. Answers with the axis lengths per size (bends included), the open ends (node, point, outward direction, diameter, bore), and the new model. Into a model without Parts it adds one for the wall, the bore and every open end (`Pipe end A`). `divided` makes six-sided blocks that share their faces instead, for a mesh of hexahedra only: every joint then needs pipes of one size in one plane, and joints that follow each other in a pipe need planes that agree or are square to each other. The blocks become a Part `Pipe` or `Fluid` with meshStructured set, so export_mesh fills them with hexahedra of about `sizeMax`. `replace` puts the network in the place of an earlier one. CAD units. B-rep sources only. Supports expectedRevision.",
    inputSchema: {
      path: modelPath,
      table: z.string().optional().describe("The table, e.g. \"node,A,,0,0,0\\nnode,B,A,100,0,0,30\\nnode,C,B,0,80,0\\nrun,,,A,B,C\""),
      fromPath: z.string().optional().describe("Or a CSV or SHAPER text file with it (a relative path starts at the model's folder)"),
      diameter: z.union([z.number(), z.string()]).describe("Outer diameter of the runs that do not give one (number or expression)"),
      thickness: z.union([z.number(), z.string()]).describe("Wall of the runs that do not give one (number or expression)"),
      create: z.enum(["pipe", "fluid", "both"]).optional().describe("Default pipe"),
      divided: z.enum(["square"]).optional().describe("Blocks for structured hexahedra, around a square core"),
      core: z.number().optional().describe("With divided: distance of the core's corners from the axis, as a share of the bore radius (0.2 to 0.8, default 0.45)"),
      replace: z.number().int().min(0).optional().describe("Index of a pipeNetwork op to replace; the default appends"),
      dryRun: z.boolean().optional().describe("Check the table and report without saving anything"),
    },
  },
  wrap((args: Parameters<typeof addPipeNetwork>[1]) => addPipeNetwork(ctx, args))
);

server.registerTool(
  "sketch_from_face",
  {
    description:
      "Redraw a flat face as an editable sketch: its edges become addLine, addArc and addCircleProfile ops, appended to the op list, with the constraints that already hold on them (joined ends, tangent, horizontal, vertical, parallel, perpendicular, equal radii, same centre). Edges that continue each other become one curve. With dimensions (the default) the lengths, radii and positions become variables such as `length_1` and `radius_1`, until nothing can move. `profiles` lists the ops and edge ids of each loop, the outline first and then one per hole; the edges of all loops together are the profileEdges of an extrude that keeps the holes; `freedom` is the number of ways in which the sketch can still move. Splines and ellipses have no sketch curve here: they are named in `leftOut` and their loop stays open. The sketch keeps no link to the face, so extrude it and then take the source solid out with the deleteSolids op to rebuild the part. The sketch follows its variables: set_variables solves it again. dryRun reports without saving. B-rep sources only; the CAD source is never written.",
    inputSchema: {
      path: modelPath,
      face: z.string().describe("The flat face, e.g. face-4 (inspect describes a face)"),
      dimensions: z.boolean().optional().describe("Add dimensions and their variables (default true). false gives the curves and the geometric constraints only"),
      dryRun: z.boolean().optional().describe("Report without saving anything"),
    },
  },
  wrap((args: { path: string; face: string; dimensions?: boolean; dryRun?: boolean }) => sketchFromFace(ctx, args))
);

server.registerTool(
  "sketch_use_edge",
  {
    description:
      "Use edges of the model in a sketch. Each straight or round edge becomes a construction curve (guide:true addLine, addArc or addCircleProfile with an `edgeRef`), seen along the normal of the sketch plane, appended to the op list. Name its `op` in solve_sketch or sketch_dimension constraints like any other curve, e.g. pointLineDistance from a hole's centre to it. The solver never moves it; when the edge moves (a variable, a suppressed op, a changed source file) the sketch is solved again wherever the model is read, and the next change tool saves it. An edge that is gone keeps its last position and is reported in `warnings`, never replaced by a near one. Only edges of the model as it is before this sketch can be used: the run of sketch curves at the end of the op list and whatever they make come after it. Plane: `face` (a flat face), `planeId`, or `origin` and `normal`; by default that of the sketch at the end of the list, and of a new sketch the world XY plane. It stays where it is when the model changes. Free-form edges, tilted circles and edges square to the plane are listed in `refused` with the reason. Edits sidecar only.",
    inputSchema: {
      path: modelPath,
      edges: z.array(z.string().regex(/^edge-\d+$/)).min(1).max(200).describe("Edge ids of the model, e.g. [\"edge-5\"]"),
      face: z.string().optional().describe("Take the plane of this flat face, e.g. face-4"),
      planeId: z.string().optional().describe("Or a stored construction plane"),
      origin: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Or a point of the plane"),
      normal: z.tuple([z.number(), z.number(), z.number()]).optional().describe("and its normal"),
      dryRun: z.boolean().optional().describe("Report without saving anything"),
    },
  },
  wrap((args: Parameters<typeof sketchUseEdge>[1]) => sketchUseEdge(ctx, args))
);

server.registerTool(
  "trim_extend_sketch",
  {
    description:
      "Trim or extend an existing sketch curve (addLine/addArc target) to its intersection with one or more cutter curves (addLine/addArc/addCircleProfile), updating only the target op's numeric fields — all other ops, expression bindings elsewhere and sketch-constraint indices stay untouched, so the CAD source is never written (edits sidecar only; pass expectedRevision like other edits writes). action `trim` shortens the end given by `end` (else the end nearest `pick`, else the start end) to the nearest interior intersection with a cutter on that side; action `extend` lengthens the end given by `end` (else the end nearest `pick`, else end) along the target's own line/circle to the nearest cutter intersection beyond it. `targetOp`/`cutterOps` index the FULL op list (baked-prefix targets are refused; a cutter may be baked). Refusals return supported:false with the reason: no interior/extension intersection, target is a full circle, non-coplanar curves, expression-bound or pointRef-bound or suppressed target, unresolved circle placement, or a curve kind outside addLine/addArc/addCircleProfile. `pick` is a finite model-space point near the end to act on; `dryRun` reports without persisting. Conservative scope: one curve stays one curve (trimming the middle span between two cutters is refused rather than splitting the op).",
    inputSchema: {
      path: modelPath,
      action: z.enum(["trim", "extend"]).describe("trim (shorten from an end to the nearest interior cutter intersection) or extend (lengthen an end to the nearest cutter intersection beyond it)"),
      targetOp: z.number().int().nonnegative().describe("Op index of the addLine/addArc to edit"),
      cutterOps: z.array(z.number().int().nonnegative()).min(1).describe("Op indices of one or more addLine/addArc/addCircleProfile cutters (coplanar with the target)"),
      pick: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Model-space pick point near the end to act on; omitted uses the midpoint (trim: start end) or end (extend)"),
      end: z.enum(["start", "end"]).optional().describe("Explicit end to trim/extend; overrides pick when both are given"),
      dryRun: z.boolean().optional().describe("Report the proposed change without persisting (default false)"),
    },
  },
  wrap((args: { path: string; action: "trim" | "extend"; targetOp: number; cutterOps: number[]; pick?: [number, number, number]; end?: "start" | "end"; dryRun?: boolean }) => trimExtendSketchTool(args))
);

const presetLibraryPath = z.string().describe("Absolute path to the mesh-preset library JSON file (you name it; it is created on first save)");
const optionalPresetLibraryPath = z.string().optional().describe("Absolute path to your mesh-preset library JSON file. Omit to use the bundled starter presets (coarse-preview, balanced, fine-detail, robust-repair) — pass it to union that file's entries on top (yours win name collisions).");

server.registerTool(
  "list_scad_parameters",
  {
    description:
      "List an OpenSCAD .scad file's Customizer parameters — the top-level `name = literal;` assignments before the first module/function, with their type, default, [Group] header, description comment and `// [min:max]` / `// [a, b:Label]` range or option list. Reads the source TEXT only: no openscad binary is needed and nothing is evaluated. Pair with convert_scad to re-evaluate the file at other values. Parameters in a [Hidden] group are omitted unless includeHidden is set.",
    inputSchema: {
      path: z.string().describe("Absolute path to the .scad file"),
      includeHidden: z.boolean().optional().describe("Also list parameters in the [Hidden] group (default false)"),
    },
  },
  wrap((args: { path: string; includeHidden?: boolean }) => listScadParameters(args))
);

server.registerTool(
  "convert_scad",
  {
    description:
      "Evaluate an OpenSCAD .scad file with the bundled OpenSCAD WASM (falling back to the user-installed openscad binary for declined constructs) and write the resulting .csg to outputPath — optionally with Customizer parameter overrides (`parameters`, applied as `-D name=value`; see list_scad_parameters), a geometry backend (cgal | manifold; manifold needs a recent OpenSCAD) and extra library folders (prepended to OPENSCADPATH, e.g. a BOSL2 checkout). The .scad source is never modified; open the written .csg with load_model. Unknown parameter names and wrong types are reported and NOT applied. Without openscad installed the result is supported:false with an install hint (set OPENSCAD_BINARY or cadPreview.openscadBinary).",
    inputSchema: {
      path: z.string().describe("Absolute path to the .scad file"),
      outputPath: z.string().describe("Absolute path of the .csg file to write (must end in .csg; must not be the source)"),
      parameters: z.looseObject({}).optional().describe("Customizer overrides by name: numbers, booleans, strings, or flat arrays of numbers/strings. $fn/$fa/$fs are accepted too."),
      backend: z.string().optional().describe("cgal | manifold | auto (default: auto, or the OPENSCAD_BACKEND env var). Manifold needs a 2025+ OpenSCAD."),
      libraryPaths: z.array(z.string()).optional().describe("Extra OpenSCAD library folders, prepended to OPENSCADPATH for this conversion only"),
      overwrite: z.boolean().optional().describe("Replace an existing outputPath (default false)"),
    },
  },
  wrap((args: { path: string; outputPath: string; parameters?: Record<string, unknown>; backend?: string; libraryPaths?: string[]; overwrite?: boolean }) =>
    convertScadTool(args, ctx)
  )
);

server.registerTool(
  "save_mesh_preset",
  {
    description:
      "Save the given mesh options as a named, reusable preset in a library file — the meshing counterpart of save_parametric_script. `options` is a partial MeshOptions (see describe_capabilities); `unit` names the unit its sizes were authored in (mm|cm|m|in|ft, default mm); `engine` pins gmsh|ftetwild|octree|octreemesh|meshcad|meshiopp (default gmsh). Invalid fields fall back to defaults with a warning. The bundled starters are read-only — libraryPath is always required, nothing ever writes into the bundle. Touches no model and no geometry.",
    inputSchema: {
      libraryPath: presetLibraryPath,
      name: z.string().describe("Unique name within the library; how apply_mesh_preset refers to it"),
      options: z.looseObject({}).describe("Partial MeshOptions, in `unit`"),
      unit: z.string().optional().describe("Unit the sizes were authored in: mm | cm | m | in | ft (default mm)"),
      engine: z.string().optional().describe("Pinned engine: gmsh | ftetwild | octree | octreemesh | meshcad | meshiopp (default gmsh)"),
      description: z.string().optional().describe("Free text shown by list_mesh_presets"),
      overwrite: z.boolean().optional().describe("Replace an existing preset of the same name (default false: a name collision is an error)"),
    },
  },
  wrap((args: { libraryPath: string; name: string; options: Record<string, unknown>; unit?: string; engine?: string; description?: string; overwrite?: boolean }) =>
    saveMeshPreset({ ...args, options: args.options as Partial<MeshOptions> })
  )
);

server.registerTool(
  "list_frame_profiles",
  {
    description:
      "List available frame profiles for the `frameMembers` op: the bundled starter table (tube-20x20x2, tube-40x40x3, tube-30x20x2, bar-20x20, angle-20x20x2, IPE100, HEA100, UPN100, CHS48.3x3.2) unioned with caller profile-library JSON or FreeCAD CSV files. Each profile has {name, section: tube|bar|angle|i|u|round-tube, widthMm, heightMm, wallMm, flangeMm? (required for i/u), radiusMm? (root radius of i/u), description?}; later libraryPaths win same-name collisions over earlier files and starters. A missing or empty file is warned and skipped, never an error. Pass the chosen profile's dimensions into the `frameMembers` op (`profile` is snapshotted at apply time). Kernel-free, touches no model.",
    inputSchema: {
      libraryPaths: z.array(z.string()).optional().describe("Absolute or cwd-relative frame-profile library JSON or FreeCAD CSV files, applied in order on top of the bundled starters"),
    },
  },
  wrap((args: { libraryPaths?: string[] }) => listFrameProfiles(args))
);

server.registerTool(
  "list_mesh_presets",
  {
    description:
      "List the saved meshing presets in a library file with their units and pinned engines, so you can discover what is available without reading the raw JSON. Omit libraryPath to list the bundled starter presets (coarse-preview, balanced, fine-detail, robust-repair); pass it to union that file's entries on top. A missing or empty library reads as empty with a warning, never an error. Preset names describe density intent only — never a mesh-quality guarantee.",
    inputSchema: { libraryPath: optionalPresetLibraryPath },
  },
  wrap((args: { libraryPath?: string }) => listMeshPresets({ ...args, extensionPath }))
);

server.registerTool(
  "apply_mesh_preset",
  {
    description:
      "Apply a named meshing preset to a model: writes the preset's options (sizes converted from its authored unit into mm) to <model>.mesh.json and regenerates <model>.geo. Your library file is searched first, then the bundled starter presets — omit libraryPath to apply a starter by name. Part-specific sizing and entity assignments are untouched (presets cover global options only). Changes settings only — never generates a mesh and never saves a source. Fields the preset's engine ignores are reported in warnings, not silently dropped.",
    inputSchema: {
      libraryPath: optionalPresetLibraryPath,
      name: z.string().describe("The preset's name, as reported by list_mesh_presets"),
      path: modelPath,
    },
  },
  wrap((args: { libraryPath?: string; name: string; path: string }) =>
    applyMeshPreset({ ...args, extensionPath })
  )
);

server.registerTool(
  "recommended_mesh_size",
  {
    description:
      "Read the physics-recommended element size a VSCode-MDPA-Preview handoff manifest carries (roadmap 'Physics-calibrated size presets'): accepts `recommendedElementSize` + `recommendedSizeRule` (the sibling's flat spelling) or nested `recommendedSize {value, rule, source}`, converts the value to CAD-native mm using the manifest's `unit.scaleFactor` when present, and reports `value`, `rawValue`, `rule`, `source`, `unit`, `scaleFactor` and `unitConverted` — facts only, no file written. The FE Mesh panel's **Manifest…** pick is the interactive twin; pass `value` as `set_mesh_options` sizeMax (or a preset) to use it. `path` is the handoff manifest JSON file, not a CAD model.",
    inputSchema: {
      path: z.string().describe("Absolute path to the handoff manifest JSON file (e.g. mesh.mdpa.handoff.json)"),
    },
  },
  wrap((args: { path: string }) => recommendedMeshSize(args))
);

server.registerTool(
  "generate_mesh",
  {
    description:
      "Generate a finite-element mesh of the model with Gmsh (edits baked in for B-rep sources; raw file bytes for .stl) and return statistics only (node/element counts, per-part element groups, timing, a minSICN quality summary, and — for a 3D mesh with elements scoring below 0.2 — a worstElements count), plus the pre-generation `estimate` (see estimate_mesh_budget) beside the actual counts. For a 2-D B-rep generate with a Part.meshBoundaryLayer, `boundaryLayers` reports each wall Part's planned rows and the rows actually read back from the generated nodes (minimum and median over sampled wall stations, plus wall coverage), and warns when any station fell short of the plan. Nothing is written to disk — use export_mesh for that. Emits notifications/progress at start and completion if you set _meta.progressToken — Gmsh itself has no mid-call progress hook, so this is start/done signaling only, not a genuine percentage.",
    inputSchema: {
      path: modelPath,
      options: meshOptionsOverride,
      sizeFieldFile: z
        .object({ path: z.string().describe("Size-map mesh file (points + one scalar point_data array)"), field: z.string().optional().describe("point_data array name (default: first scalar array)") })
        .optional()
        .describe("Steer sizing from a previous solution's size map (roadmap 4.15): samples are clamped to sizeMin/sizeMax and replace inline options.sizeField; the result reports {path, field, samples, sha256}. B-rep sources, gmsh engine only (other engines refuse/warn as for sizeField)."),
    },
  },
  wrap((args: { path: string; options?: Record<string, unknown>; sizeFieldFile?: { path: string; field?: string } }, onProgress) =>
    generateMeshTool(ctx, { path: args.path, options: args.options as Partial<MeshOptions> | undefined, sizeFieldFile: args.sizeFieldFile }, onProgress)
  )
);

server.registerTool(
  "measure_mesh_deviation",
  {
    description:
      "CAD-to-mesh deviation: generates the FE mesh exactly as generate_mesh would and measures its boundary's GEOMETRIC fidelity (not element quality) against the reference — the CAD's own fine tessellation for a B-rep (an approximate stand-in for the exact surface; its chordal floor is stated), or the source's raw triangles. Two directions: forward (reference → mesh; a flattened fillet, a bridged gap or an omitted face shows here, with per-face `regionFailures` for a B-rep) and reverse (mesh → reference; `extraneousFraction` flags extra surface). Stats: max/mean/p50/p95/p99, coverage within `tolerance` (absolute, model units), plus a `filtered` set dropping only Tukey outliers with the excluded count. Deterministic area-weighted sampling (`samples` per direction, default 20000) — an estimate, not a certified maximum. Optional deviationMeshPath writes a PLY of the boundary with a per-vertex `distance` property.",
    inputSchema: {
      path: modelPath,
      tolerance: z.number().describe("Absolute deviation tolerance in model units (mm)"),
      options: meshOptionsOverride,
      samples: z.number().int().min(100).optional().describe("Samples per direction (default 20000, max 200000)"),
      deviationMeshPath: z.string().optional().describe("Write the boundary as PLY with a per-vertex distance property"),
    },
  },
  wrap((args: { path: string; tolerance: number; options?: Record<string, unknown>; samples?: number; deviationMeshPath?: string }, onProgress) =>
    measureMeshDeviationTool(ctx, { ...args, options: args.options as Partial<MeshOptions> | undefined }, onProgress)
  )
);

server.registerTool(
  "analyze_passages",
  {
    description:
      "Read-only narrow-gap preflight: finds ANNULAR gaps between coaxial cylindrical faces (width = radial difference; the faces must overlap axially — merely coaxial, disjoint cylinders are listed under `rejected`) and SLOTS between parallel planar faces facing each other (width = plane distance; they must genuinely overlap in plane). A gap must be void — two faces bounding solid material (a wall) are never reported. Per finding: the face pair (face-N), exact width, the size the mesher is asked to use there (smallest Part meshSize / grading sizeAtWall on either face or its solid, else sizeMax), the ESTIMATED cellsAcross, `underResolved` (< targetCells, default 3), and `suggestedSize` = width / targetCells. Apply a suggestion explicitly with set_part (surfaces: the pair, meshSize: suggestedSize). B-rep sources only.",
    inputSchema: {
      path: modelPath,
      targetCells: z.number().min(1).optional().describe("Cells wanted across a passage (default 3)"),
      sizeMax: z.number().optional().describe("Global size to compare against (default: the stored mesh options' sizeMax)"),
      angleDeg: z.number().optional().describe("Parallel/coaxial angle tolerance in degrees (default 1)"),
      maxFindings: z.number().int().min(1).optional().describe("Report at most this many, narrowest first (default 50)"),
    },
  },
  wrap((args: { path: string; targetCells?: number; sizeMax?: number; angleDeg?: number; maxFindings?: number }) => analyzePassagesTool(ctx, args))
);

server.registerTool(
  "check_printability",
  {
    description:
      "Facts-only printability report (see describe_capabilities' verdictConventions) over the welded triangles the model reduces to (B-rep: fine tessellation with edits baked; STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX: pending mesh edits baked). Returns: closure and body count (free/non-manifold edges, volume, bounds); a units-suspect flag; for each of the six build directions (+X…-Z) the overhang area (faces inclined more than `overhangLimitDeg` from vertical, default 45 or the process limit; a face exactly at the limit is not counted), the flat plate-contact area (not an overhang), a support-volume UPPER BOUND, build height, footprint and — with a `plate` — whether it fits (the plate may be turned about the vertical); and SAMPLED wall thickness per body (min / 5th percentile / median / rays that found no far wall) from deterministic inward rays — an estimate at the stated sampling resolution, never a minimum certificate. `process` (a bundled name — fdm, sla, sls, mjf — or {minWallMm, maxOverhangDeg, source}) adds a count of samples thinner than its minimum wall; bundled rows name their source and are starting points, not standards. Rules it cannot measure (minimum hole size, bridge span, trapped powder/resin, warping, finish) come back under `notChecked` with checked:false — not passed. Meshio++-only sources and 3MF are measured from their extracted boundary surface (surface-derived; pending mesh edits baked); every supported source format returns facts, only a non-model/unreadable source returns supported:false.",
    inputSchema: {
      path: modelPath,
      process: z
        .union([
          z.string().describe("A bundled process name: fdm, sla, sls or mjf"),
          z.object({
            name: z.string().optional(),
            minWallMm: z.number().positive().optional(),
            maxOverhangDeg: z.number().positive().max(89.999).optional(),
            source: z.string().optional().describe("Where these numbers came from (default \"caller-supplied\")"),
          }),
        ])
        .optional()
        .describe("Process limits to count against — bundled name or explicit numbers"),
      plate: z
        .union([z.string().describe("A bundled build plate: ender-3, prusa-mk4, bambu-x1 or form-3"), z.object({ x: z.number().positive(), y: z.number().positive(), z: z.number().positive() })])
        .optional()
        .describe("Build plate size in mm (bundled name or {x, y, z})"),
      overhangLimitDeg: z.number().positive().max(89.999).optional().describe("Overhang limit from vertical in degrees (default: the process limit, else 45)"),
      maxSamples: z.number().int().min(0).optional().describe("Cap on wall-thickness rays across all bodies (default 2000, 0 skips wall thickness); at least 16 per body are always cast"),
    },
  },
  wrap((args: Parameters<typeof checkPrintabilityTool>[1]) => checkPrintabilityTool(ctx, args))
);

server.registerTool(
  "check_draft",
  {
    description:
      "Facts-only draft and undercut report along a pull direction (see describe_capabilities' verdictConventions), over the welded triangles the model reduces to (B-rep: fine tessellation with edits baked, findings named by `face-N`; STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX: pending mesh edits baked, findings named by `facet-N` coplanar groups). Draft is the angle between a wall and the pull (0° = parallel, positive tilts toward +pull); returns every wall below `minDraftDeg` (`zeroDraft`), in one-sided mode every wall tilted away from the pull (`negativeDraft`; `twoSided` instead judges each face against its own release side), and `undercut` faces — SAMPLED shadowing: rays from points just off the wall along the release direction that meet the part again (a sliver smaller than the sample spacing can be missed; the sample count is reported). Planar faces are exact; curved faces report min/max over tessellated normals. Cap faces (within `capToleranceDeg` of perpendicular to the pull) are parting faces and are neither. Also the projected area along the pull. Lists are capped (`maxFaces`, worst first) with true totals in `counts`. Meshio++-only sources and 3MF are measured from their extracted boundary surface (surface-derived; pending mesh edits baked). To ADD draft use the `draft` op.",
    inputSchema: {
      path: modelPath,
      pull: z
        .union([z.string().describe("An axis: +X, -X, +Y, -Y, +Z or -Z"), z.tuple([z.number(), z.number(), z.number()]).describe("A direction vector (normalised)")])
        .optional()
        .describe("Pull direction (default +Z)"),
      minDraftDeg: z.number().min(0).lt(90).optional().describe("A wall whose smallest draft is below this lacks draft (default 1°; a starting point, not a standard)"),
      capToleranceDeg: z.number().min(0).lt(45).optional().describe("Faces within this of perpendicular to the pull are cap/parting faces (default 5°)"),
      twoSided: z.boolean().optional().describe("Measure each face against its own release direction (+pull or -pull) instead of the single +pull"),
      maxSamples: z.number().int().min(0).optional().describe("Cap on undercut rays (default 2000, 0 skips the undercut test)"),
      maxFaces: z.number().int().min(1).optional().describe("List at most this many faces per category, worst first (default 50)"),
    },
  },
  wrap((args: Parameters<typeof checkDraftTool>[1]) => checkDraftTool(ctx, args))
);

server.registerTool(
  "estimate_mesh_budget",
  {
    description:
      "Cheap pre-generation estimate of a mesh's element/node counts and a memory range — never runs the mesher. Uses the model's real volume/area (edits baked for B-rep, the boundary surface for mesh/meshio sources) in an empirical model calibrated against real Gmsh runs (elements ≈ a·V/h³ + b·A/h², ±25% on the calibration corpus). Reports `confidence` (calibrated | rough | uncertain) and `assumptions`: a size coarse relative to the part, local Part sizing/grading, hex-dominant output and fTetWild are flagged, never calibrated; an open (non-watertight) volume makes a 3D estimate unavailable rather than a guess. Memory is an order-of-magnitude range. An advisory budgetElements (in options or the stored mesh options) only warns. With options.prismLayers growing inward (engine meshcad, or reverse), `wallLayers` also compares their total height with half the thickness measured from the surface: tooThinShare (by area), fittingTotalHeight, and the triangles left out next to sharp edges. It is a thickness check only: the mesher can still shrink layers near edges and corners.",
    inputSchema: { path: modelPath, options: meshOptionsOverride },
  },
  wrap((args: { path: string; options?: Record<string, unknown> }) =>
    estimateMeshBudgetTool(ctx, { path: args.path, options: args.options as Partial<MeshOptions> | undefined })
  )
);

server.registerTool(
  "check_mesh_quality",
  {
    description:
      "Generate the FE mesh exactly as generate_mesh would, then run meshio++'s quality gate over it against YOUR threshold text. `require` is clauses separated by `;`/`,`/newline, each `METRIC >= V` or `METRIC <= V`, with an optional `@ N%` allowed violating fraction, e.g. \"scaled_jacobian >= 0.2; aspect_ratio <= 5 @ 1%\" (metrics: volume, scaled_jacobian, aspect_ratio, skewness, min_angle, max_angle, warpage, min_dihedral, max_dihedral, inverted, degenerate). Inverted and degenerate cell counts are always gated (maxInverted/maxDegenerate default 0, negative disables). Returns facts per clause — evaluated cells, violations, fraction, worst value and its cell — and flags a clause that applied to no cell as `vacuous`; `passed` is meshio++'s comparison against your numbers, not a verdict. When the mesh has named physical groups, a `parts` array breaks the same gate down per Part (cells, inverted/degenerate counts, worst scaled Jacobian and its cell, a 10-bin scaled-Jacobian histogram, and each clause's violations). Complements generate_mesh's Gmsh minSICN summary (a different index).",
    inputSchema: {
      path: modelPath,
      require: z.string().optional().describe("Threshold text (see description). Omit to gate only inverted/degenerate counts."),
      maxInverted: z.number().int().optional().describe("Allowed inverted cells (default 0, negative disables)"),
      maxDegenerate: z.number().int().optional().describe("Allowed degenerate cells (default 0, negative disables)"),
      options: meshOptionsOverride,
    },
  },
  wrap((args: { path: string; require?: string; maxInverted?: number; maxDegenerate?: number; options?: Record<string, unknown> }) =>
    checkMeshQualityTool(ctx, { ...args, options: args.options as Partial<MeshOptions> | undefined })
  )
);

server.registerTool(
  "export_mesh",
  {
    description:
      "Generate a mesh and write it to outputPath in the given format (format ids from describe_capabilities: mdpaElements, mdpaGeometries, msh, msh2, geoUnrolled, vtk, unv, inp, bdf, su2, mesh, stl, diff, off). geoUnrolled also writes a required .xao companion beside the output for B-rep sources. Optional unit (mm|cm|m|in|ft, default mm) applies a real geometric scale to the meshed geometry BEFORE Gmsh ever sees it (mirroring export_brep's unit param), with sizeMin/sizeMax and any per-part meshSize proportionally rescaled to match — generate_mesh (and the interactive Generate button) always stay native mm; this only affects export_mesh's written file. Optional options.mdpaRanks (2-64) on mdpaElements/mdpaGeometries writes one <stem>_<rank>.mdpa per MPI rank plus <stem>.partition.json instead of one file (nothing at outputPath itself; KaHIP unless options.mdpaPartitionMethod says sfc; global node/cell ids and an InterfaceNodes SubModelPart per rank — not Kratos' native CommunicatorData layout, which the warnings say). Optional handoffPath writes a versioned simulation handoff contract for the selected export. For queue-managed dispatch, supply ownerId, requestId and receiptPath together: a durable receipt is written before dispatch, exposes artifact revisions and refuses duplicate receipt paths. Emits notifications/progress at start and completion if you set _meta.progressToken (start/done only — see generate_mesh's note).",
    inputSchema: {
      path: modelPath,
      format: z.string().describe("Mesh export format id"),
      outputPath: z.string().describe("Destination file path (must not be the CAD source)"),
      options: meshOptionsOverride,
      sizeFieldFile: z
        .object({ path: z.string().describe("Size-map mesh file (points + one scalar point_data array)"), field: z.string().optional().describe("point_data array name (default: first scalar array)") })
        .optional()
        .describe("Steer sizing from a previous solution's size map (roadmap 4.15); replaced samples are recorded in the handoff manifest's sizeField facts (count + sha256)."),
      unit: z.string().optional().describe("Export unit: mm | cm | m | in | ft (default mm, no conversion)"),
      manifest: z
        .boolean()
        .optional()
        .describe("Also write <output>.handoff.json: source + edit-history fingerprints, effective options and unit, engine and kernel versions, output hashes, and per-Part physical groups with boundary coverage (costs one extra deterministic meshing pass)"),
      handoffPath: z.string().optional().describe("Explicit absolute path for a version-1 simulation handoff contract."),
      deterministic: z
        .boolean()
        .optional()
        .describe("Byte-reproducible output: re-exporting the same model gives byte-identical files in every format, and a handoff manifest with no createdAt and an exportId derived from the output hashes. Fixes only fields measured to move (Gmsh model-name counter in .vtk/.xao, meshio++ export timestamps); other formats are already identical. The queue execution receipt is job state and is not affected."),
      ownerId: z.string().optional().describe("Stable study/queue owner; required with requestId and receiptPath for durable execution tracking."),
      requestId: z.string().optional().describe("Stable queue task identity; required with ownerId and receiptPath for durable execution tracking."),
      receiptPath: z.string().optional().describe("Absolute path for the atomic execution receipt. Reusing an existing receipt refuses dispatch."),
    },
  },
  wrap(
    (
      args: { path: string; format: string; outputPath: string; options?: Record<string, unknown>; unit?: string; manifest?: boolean; handoffPath?: string; deterministic?: boolean; sizeFieldFile?: { path: string; field?: string }; ownerId?: string; requestId?: string; receiptPath?: string },
      onProgress
    ) => exportMeshTool(ctx, { ...args, options: args.options as Partial<MeshOptions> | undefined }, onProgress)
  )
);

server.registerTool(
  "job_status",
  {
    description: "Read a version-1 CAD execution receipt by exact ownerId/requestId. A receipt with no live runner record after restart is uncertain and must not be resubmitted automatically.",
    inputSchema: {
      receiptPath: z.string().describe("Absolute path to the execution receipt written by queue-managed export_mesh"),
      ownerId: z.string().describe("Exact owner that dispatched the job"),
      requestId: z.string().describe("Exact stable request id that dispatched the job"),
    },
  },
  wrap((args: { receiptPath: string; ownerId: string; requestId: string }) => cadJobStatusTool(ctx, args))
);

server.registerTool(
  "job_cancel",
  {
    description: "Cancel a live CAD export only when receiptPath, ownerId and requestId all match; returns the owner-scoped lifecycle state.",
    inputSchema: {
      receiptPath: z.string().describe("Absolute path to the execution receipt written by queue-managed export_mesh"),
      ownerId: z.string().describe("Exact owner that dispatched the job"),
      requestId: z.string().describe("Exact stable request id that dispatched the job"),
    },
  },
  wrap((args: { receiptPath: string; ownerId: string; requestId: string }) => cadJobCancelTool(ctx, args))
);

server.registerTool(
  "generate_prep_report",
  {
    description:
      "Write a PREPARATION REPORT for one model: report.json plus a self-contained report.html (inline CSS and images, no scripts, no network) in outputDir. Sections come from the same tools you would call one by one — source identity (hash, edit fingerprint), effective mesh options, edit replay, mass properties, BOM, hole table, mesh health, narrow passages, budget estimate vs the generated mesh, CAD-to-mesh deviation (needs `tolerance`), a handoff-manifest currency check (needs `manifestPath`), and snapshots (opt-in via include: they need Playwright). Every section states its status — ok, partial, unavailable (with the reason) or skipped — and which geometry and units it describes, so a missing fact is visible, never omitted. Read-only towards the model. Snapshots are diagnostic only.",
    inputSchema: {
      path: modelPath,
      outputDir: z.string().describe("Folder for report.json and report.html (created if missing)"),
      include: z
        .array(z.enum(["identity", "options", "replay", "mass", "bom", "holes", "smallFeatures", "meshHealth", "passages", "budget", "mesh", "deviation", "manifest", "snapshots"]))
        .optional()
        .describe("Sections to compute (default: all but snapshots). Sections left out are still listed, as skipped."),
      options: meshOptionsOverride,
      tolerance: z.number().optional().describe("Deviation tolerance in model units — enables the deviation section"),
      manifestPath: z.string().optional().describe("A <mesh>.handoff.json to check for currency"),
    },
  },
  wrap(
    (
      args: { path: string; outputDir: string; include?: string[]; options?: Record<string, unknown>; tolerance?: number; manifestPath?: string },
      onProgress
    ) => generatePrepReportTool(ctx, { ...args, options: args.options as Partial<MeshOptions> | undefined }, onProgress)
  )
);

server.registerTool(
  "check_handoff_manifest",
  {
    description:
      "Check whether a simulation handoff manifest (<mesh>.handoff.json, written by export_mesh's `manifest` option or the FE Mesh panel's Export with manifest) still describes the current model: re-hashes the source file, re-derives the edit-history fingerprint from the sidecar, and re-hashes each recorded output. Returns `current` plus one check per item naming what changed. Kernel-free and read-only.",
    inputSchema: { manifestPath: z.string().describe("Absolute path of the .handoff.json") },
  },
  wrap((args: { manifestPath: string }) => checkHandoffManifestTool(args))
);

server.registerTool(
  "compare_mesh_refinement",
  {
    description:
      "Mesh the same model at several explicit sizes and compare cost vs quality before choosing one: each entry of sizes (mm) runs the same resolved geometry and the same non-size options as a uniform mesh (sizeMin = sizeMax = size), reporting per-run engine, nodes/elements, elapsed ms, the minSICN quality summary, and either output paths or an individual error — a failed run is a row, never a thrown sweep. The document's stored options are never written unless applyIndex (0-based into sizes) names the run to persist. Optional outputDir + outputFormat (any export_mesh format id, default msh) writes one <stem>-size-<size>.<ext> per run through the same writer export_mesh uses. Returns a spreadsheet-ready TSV alongside the rows. Rows describe meshing cost and element shape quality only — density/quality trends do NOT establish FE-solution convergence without a solver. Sequential runs (max 8 sizes), each bounded by the kernel watchdog; progress is reported per completed run. Cancelling the MCP request (notifications/cancelled) stops the sweep: it returns the rows that already completed with cancelled: true, and an interrupted run yields no row rather than an error row. A cancelled sweep does NOT apply applyIndex — an incomplete comparison is not a comparison — and says so in warnings.",
    inputSchema: {
      path: modelPath,
      sizes: z.array(z.number()).describe("Explicit mesh sizes in mm, one run each (max 8) — sizeMin = sizeMax = size per run"),
      options: meshOptionsOverride,
      outputDir: z.string().optional().describe("Directory for per-run output files (created if missing; omit for no files)"),
      outputFormat: z.string().optional().describe("Export format id for output files (default msh) — outputDir is required with it"),
      applyIndex: z.number().int().optional().describe("0-based index into sizes whose effective options to persist to <model>.mesh.json (+ regenerated .geo)"),
    },
  },
  wrap(
    (
      args: {
        path: string;
        sizes: number[];
        options?: Record<string, unknown>;
        outputDir?: string;
        outputFormat?: string;
        applyIndex?: number;
      },
      onProgress
    ) => compareMeshRefinementTool(ctx, { ...args, options: args.options as Partial<MeshOptions> | undefined }, onProgress, jobScope.getStore()?.signal)
  )
);

server.registerTool(
  "export_brep",
  {
    description:
      "Export a B-rep source to another B-rep format (step/iges/brep) or legacy VRML 2.0 (wrl), excluding the source's own format, with all sidecar edits baked in, written to outputPath. A wrl target tessellates the edited shape (0.1 mm linear / 0.5 rad angular deflection) and applies the same real geometric unit scaling as the other targets; VRML declares no unit and carries no assembly structure. Mesh-format targets (STL/OBJ/PLY/glTF) are webview-only and unavailable headless. For a STEP target, assigned Parts are carried as XCAF assembly structure with their names and solid colours (first Part claiming each solid wins; invalid hex skipped; face-only assignments are not exported). Optional unit (mm|cm|m|in|ft, default mm) applies a real geometric scale to the exported file's coordinates and, for step/iges targets, correctly relabels the file's own declared header unit to match — this is unit CONVERSION, not the source's own declared unit; the live model and every other tool always stay in mm regardless of this parameter.",
    inputSchema: {
      path: modelPath,
      targetFormat: z.string().describe("step | iges | brep | xao | wrl (xao, for SALOME, carries the Parts as groups)"),
      outputPath: z.string().describe("Destination file path (must not be the CAD source)"),
      unit: z.string().optional().describe("Export unit: mm | cm | m | in | ft (default mm, no conversion)"),
      deterministic: z
        .boolean()
        .optional()
        .describe(
          "Make the output byte-reproducible: for a STEP target, fix the FILE_NAME timestamp and neutralise OCCT's process-global translator counter (in product names and occurrence ids), so two exports of one model are identical regardless of when or how many exports the server has done. IGES and BREP are already byte-identical, so this does nothing for them."
        ),
    },
  },
  wrap((args: { path: string; targetFormat: string; outputPath: string; unit?: string; deterministic?: boolean }) => exportBRepTool(ctx, args))
);

server.registerTool(
  "export_tessellated_stl",
  {
    description:
      "Mesh-aware surface tessellation export: writes a binary STL of the edited B-rep with its chordal tolerance derived from the DOWNSTREAM cell size (linear deflection = targetCellSize × chordalFraction, in `unit`; an angular limit is kept too), independent of the viewport tessellation. Reports the SAMPLED chordal error actually achieved (centroid + edge midpoints of a strided subset of triangles, measured against the exact face) — an estimate, not a certified maximum. dryRun only counts triangles. Refuses above maxTriangles (default 2,000,000) before writing. B-rep sources only.",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().optional().describe("Destination .stl path (required unless dryRun; must not be the CAD source)"),
      targetCellSize: z.number().optional().describe("Downstream volume-mesh cell size, in `unit` (required unless `preset` supplies it)"),
      chordalFraction: z.number().optional().describe("Chordal error as a fraction of targetCellSize, in (0, 1] (default 0.1)"),
      angularDeg: z.number().optional().describe("Angular deflection limit in degrees, 1–90 (default 20)"),
      unit: z.string().optional().describe("mm | cm | m | in | ft — the unit of targetCellSize AND of the written coordinates (default mm)"),
      maxTriangles: z.number().int().min(1).optional().describe("Refuse above this triangle count (default 2,000,000)"),
      sampleBudget: z.number().int().min(0).optional().describe("Chordal-error sample points (default 1200; 0 disables measurement)"),
      dryRun: z.boolean().optional().describe("Only count triangles (a preview); writes nothing"),
      preset: z.string().optional().describe("Mesh preset whose stlExport block fills any tolerance field not given explicitly (its unit too)"),
      libraryPath: z.string().optional().describe("User mesh-preset library JSON (unioned over the bundled starters)"),
    },
  },
  wrap(
    (args: {
      path: string;
      outputPath?: string;
      targetCellSize?: number;
      chordalFraction?: number;
      angularDeg?: number;
      unit?: string;
      maxTriangles?: number;
      sampleBudget?: number;
      dryRun?: boolean;
      preset?: string;
      libraryPath?: string;
    }) => exportTessellatedStlTool(ctx, args)
  )
);

server.registerTool(
  "save_model",
  {
    description:
      "Bake the unbaked op tail into the CAD source file itself (STEP→STEP, IGES→IGES, BREP→BREP; STL→STL, OBJ→OBJ, PLY→PLY via the headless mesh-edit replay — the same three.js engine and exporters the viewer uses, native mm, no id rebind needed) — pointed at the file it came from. The sidecar keeps the full op list with the bakedThrough watermark (history preserved, not cleared); a one-deep <model>.bak is written beside the source first. glTF (its exporter emits only .glb), meshio-only and CAD-text sources are refused. This server cannot see whether the file is open in VS Code — save (or close) the editor session first so its autosave does not race this write.",
    inputSchema: {
      path: modelPath,
    },
  },
  wrap((args: { path: string }) => saveModelTool(ctx, args))
);

server.registerTool(
  "save_preprocess",
  {
    description:
      "Package the CAD source file plus its edits/parts/mesh-options sidecars (whichever currently exist on disk) into a single portable .zip archive at outputPath. Mirrors the extension's File ▸ Save Preprocess…",
    inputSchema: {
      path: modelPath,
      outputPath: z.string().describe("Destination .zip path (must not be the CAD source)"),
    },
  },
  wrap((args: { path: string; outputPath: string }) => savePreprocessTool(args))
);

server.registerTool(
  "load_preprocess",
  {
    description:
      "Restore a CAD source file + its edits/parts/mesh-options sidecars from a .zip built by save_preprocess (or the extension's File ▸ Save Preprocess…), writing them to outputPath (and its matching sidecar filenames). Mirrors the extension's File ▸ Load Preprocess…",
    inputSchema: {
      zipPath: z.string().describe("Path to the .preprocess.zip archive"),
      outputPath: z.string().describe("Destination path for the restored CAD file (sidecars are written alongside it)"),
    },
  },
  wrap((args: { zipPath: string; outputPath: string }) => loadPreprocessTool(args))
);

server.registerTool(
  "find_waterline",
  {
    description:
      "Find the horizontal plane at which a B-rep body floats upright: the height where the volume below it displaces the body's weight in water. Give massKg, or bodyDensity (kg/m³) for a solid body. Reports draught, waterline height, displaced volume and its centre (mm, mm³), a splitByPlane op for the wetted part, or that it sinks with the missing volume. Refuses a body with an inner void. Read-only; tilt and stability are not considered.",
    inputSchema: {
      path: modelPath,
      massKg: z.number().positive().optional().describe("Weight of the body as a mass in kg"),
      bodyDensity: z.number().positive().optional().describe("Density of a solid body in kg/m³, instead of massKg"),
      waterDensity: z.number().positive().optional().describe("kg/m³, default 1000"),
      up: z.enum(["x", "y", "z"]).optional().describe("Vertical axis, default z"),
    },
  },
  wrap((args: { path: string; massKg?: number; bodyDensity?: number; waterDensity?: number; up?: "x" | "y" | "z" }) => findWaterlineTool(ctx, args))
);

server.registerTool(
  "find_variable_range",
  {
    description:
      "Search how far one variable can move from its current value before an edit op stops applying, the number of solids changes, or a Part loses every entity. Reports the last working value, the first failing value and why, for both directions. Read-only: nothing is written. Only the nearest limit is found.",
    inputSchema: {
      path: modelPath,
      variable: z.string().describe("Name of a document variable"),
      maxRebuilds: z.number().int().min(2).max(60).optional().describe("Model rebuilds to spend, default 24"),
    },
  },
  wrap((args: { path: string; variable: string; maxRebuilds?: number }) => findVariableRangeTool(ctx, args))
);

server.registerTool(
  "sweep_variables",
  {
    description:
      "Read-only parametric variable sweep and sensitivity table over 1–2 numeric document variables (explicit `values` or `min`/`max`/`steps`, hard-capped at 32 evaluation points). Never modifies `<model>.edits.json` or any other sidecar. Evaluates requested metrics (`mass`, `volume`, `bbox`, `minClearance`, `estimatedElements`) at each point and returns structured rows plus formatted TSV/CSV text.",
    inputSchema: {
      path: modelPath,
      axes: z.array(
        z.object({
          name: z.string().describe("Document variable name to sweep"),
          values: z.array(z.number().finite()).optional().describe("Explicit numeric values to evaluate"),
          min: z.number().finite().optional().describe("Range start (used with max and steps)"),
          max: z.number().finite().optional().describe("Range end (used with min and steps)"),
          steps: z.number().int().min(1).max(32).optional().describe("Number of evenly spaced points in [min, max]"),
        })
      ).min(1).max(2).describe("1 or 2 variables to sweep (Cartesian product capped at 32 points)"),
      metrics: z.array(z.enum(["mass", "volume", "bbox", "minClearance", "estimatedElements"])).optional().describe("Metrics to evaluate per point (defaults to ['volume', 'bbox'])"),
      format: z.enum(["tsv", "csv"]).optional().describe("Formatted table output separator (default 'tsv')"),
      entityId: z.string().optional().describe("Optional solid-N entity id for mass/volume"),
    },
  },
  wrap(
    (args: {
      path: string;
      axes: Array<{ name: string; values?: number[]; min?: number; max?: number; steps?: number }>;
      metrics?: Array<"mass" | "volume" | "bbox" | "minClearance" | "estimatedElements">;
      format?: "tsv" | "csv";
      entityId?: string;
    }) => sweepVariablesTool(ctx, args)
  )
);

async function main(): Promise<void> {
  // A non-TTY stdin ReadStream can be unreferenced while idle under Node's
  // stdio pipe implementation. Keep the MCP process alive until its client
  // closes the input stream, then release the timer normally.
  const stdinKeepAlive = setInterval(() => undefined, 2_000_000_000);
  const releaseStdinKeepAlive = () => clearInterval(stdinKeepAlive);
  process.stdin.once("end", releaseStdinKeepAlive);
  process.stdin.once("close", releaseStdinKeepAlive);
  await server.connect(new StdioServerTransport());
  console.error(`cad-preview MCP server ready (extensionPath: ${extensionPath})`);
}

if (IS_CLI_ENTRY) {
  main().catch((err) => {
    console.error("cad-preview MCP server failed to start:", err);
    process.exit(1);
  });
}
