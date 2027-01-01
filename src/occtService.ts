import * as fs from "fs";
import * as path from "path";
// Use the raw emscripten factory directly (NOT the initOpenCascade wrapper from
// index.js, which takes no arguments and ignores wasmBinary). Passing wasmBinary
// bypasses Node 18's built-in fetch(), which fails to parse filesystem paths.
import { installOcctCatch, KERNEL_FAULT } from "./occtExceptions";
import openCascadeFactory from "opencascade.js/dist/opencascade.wasm.js";
import { tessellateByGroup, extractEdges, extractVertices, type SolidGroup, type EdgeLine, type PointEntity } from "./meshExtract";
import { DEFAULT_DETAIL_EDGE_AREA_RATIO } from "./detailEdges";
import { applyEditsBRep, scaleShapeForExport, collectSolids, bboxCenter, collectGuideIds, collectSketchOpEntities, type GuideCollector, type PointRefResolution, type SketchHandleEntry } from "./occtOperations";
import type { BRepExportFormat } from "./exportTargets";
import type { OpBucket } from "./opBuckets";
import { isZip } from "./fcstd";
import { isXao } from "./xao";
import { buildXaoShape, readBrepShape, xaoText } from "./xaoModel";
import { buildFcstdShape, fcstdSetups, fcstdTree } from "./fcstdModel";
import { setupGroups, type FcstdSetup } from "./fcstdSetupParts";
import { readXcafAssembly, correlateAssemblyTree, volumeOf, type XcafAssemblyInfo } from "./xcafTree";
import { buildXcafDocumentForExport, writeXcafStep, readXcafFallbackShape } from "./xcafWrite";
import type { TreeNode, Part, SketchOpEntities } from "./protocol";
import type { CadFormat } from "./fileRouter";
import type { EditOp, OpOutcome } from "./editOps";
import { type DisplayUnit, unitScaleFactor, igesUnitName } from "./lengthUnits";
import { patchStepUnitDeclaration } from "./stepUnitPatch";
import { normalizeStepForDeterminism, stepHasNonFiniteNumber } from "./deterministicHeader";
import { TESSELLATION_PRESETS, type TessellationParams } from "./tessellationQuality";
import { hasTargetQueries } from "./editOps";
import { resolveOpOperandQueries } from "./opQueryResolve";
import { parseCsg } from "./csgImport";
import { buildCsgShape } from "./csgModel";
import type { CsgColorGroup } from "./csgColorParts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _ocPromise: Promise<any> | null = null;

/**
 * Returns the OpenCascade.js module, initializing it lazily on first call and
 * memoizing the resolved promise as a module singleton. A REJECTED init is
 * deliberately NOT memoized (the `.catch` below un-caches it before
 * rethrowing) — without this, a single transient init failure (e.g. a
 * momentary FS/allocation error) would poison every later `getOcct()` call
 * in the same extension-host process forever, since `_ocPromise` would keep
 * resolving to the same rejection. `fs.readFileSync` itself already fails
 * this way "for free" (it throws synchronously before the assignment), so
 * this only closes the gap for a rejection from `openCascadeFactory` itself.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getOcct(extensionPath: string): Promise<any> {
  if (!_ocPromise) {
    const wasmPath = path.join(extensionPath, "dist", "opencascade.wasm.wasm");
    const wasmBinary = fs.readFileSync(wasmPath);
    _ocPromise = openCascadeFactory({ wasmBinary }).then(
      (oc) => {
        installOcctCatch(oc);
        return oc;
      },
      (err) => {
        _ocPromise = null;
        throw err;
      },
    );
  }
  return _ocPromise;
}

/** Resets the singleton — called by `wrapOcctFault` after a WASM abort, and
 * from tests. */
export function resetOcct(): void {
  _ocPromise = null;
}

/**
 * Emscripten aborts (out-of-bounds access, unreachable, null function
 * pointer, heap exhaustion) surface as opaque `RuntimeError`s — same
 * vocabulary `gmshService.ts`'s `isWasmAbort` recognizes for the identical
 * reason, kept as its own local copy here rather than shared, matching this
 * codebase's convention of each kernel's fault handling staying self-
 * contained in its own service file.
 *
 * **`function table` was added to this vocabulary after a real miss.** A live
 * `apply_edit_ops` abort surfaced as
 * `WebAssembly.Table.get(): invalid index 9893720 into function table`, which
 * the `table index` alternative does NOT match — the words are in the opposite
 * order. The consequence was silent and compounding: the abort went undetected,
 * so the singleton was never reset, no "kernel has been reset" message was
 * produced, and `scripts/mcp-smoke/run.mjs`'s `callWithCleanRetry` (which keys
 * on exactly that phrase) could not recover either. All four kernel services
 * carry an identical copy of this regex, so all four were fixed together.
 *
 * **`wasmtable` was added after a THIRD real miss.** An accumulated-pressure
 * abort in this dev environment's perf run surfaced as
 * `wasmTable.get(...) is not a function` (a JS TypeError from the emscripten
 * glue when the corrupt table entry resolves to a non-function — a different
 * failure surface from the `WebAssembly.Table.get(): invalid index` message
 * above, and matching none of the earlier alternatives). Reproduces
 * deterministically at clean HEAD in `npm run perf` (warmup + small + medium
 * sequence), so it is environmental/pre-existing, not caused by any one
 * change. `wasmtable` is distinctive — it appears only in emscripten's own
 * glue — so matching it case-insensitively cannot misclassify ordinary
 * application errors (unlike a generic `is not a function`, which is a common
 * JS bug phrase and deliberately NOT matched). All four vocabularies updated
 * together, same as the `function table` fix.
 *
 * **`signature mismatch` was added after a FOURTH real miss, found in CI.**
 * The V8 inside VS Code's own Electron reports a bad `call_indirect` as
 * `function signature mismatch` (no `RuntimeError:` prefix, no `null function`
 * — the older V8 wording the `null function` alternative matches). It was
 * thrown by `loadBRepCachedForDocument` right after a save-in-place and then by
 * EVERY later call within milliseconds: undetected, the singleton was never
 * reset, so one trap left the kernel child permanently unusable for every open
 * document (the integration suite saw it as dozens of 60 s "no geometry"
 * timeouts). The phrase is wasm-specific, so it cannot match an application
 * error. All kernel vocabularies updated together.
 *
 * **`funcref table` was added after another real miss.** The newer V8 wording of
 * the same trap is `WebAssembly.Table.get(): invalid index N into funcref table of
 * size M`. The `function table` alternative does not match it, because the words
 * are `funcref table`. It surfaced about 860 checks into one kernel child, in a
 * `load_model` call, and the abort went undetected: no reset, so the singleton
 * stayed corrupt. All kernel vocabularies updated together. */
/**
 * A FIFTH signal, structurally different from the six textual ones above:
 * bare digits and nothing else.
 *
 * Live-caught, reproducible at clean HEAD (`npm run mcp:smoke`'s
 * `render_ops_prefix` block, two consecutive `-1`/`0`-prefix calls on the
 * same document): the escaping exception was the literal string `"24012480"`
 * — a raw OCCT/Emscripten exception POINTER with no message text attached at
 * all, the same "escaped throw ... surfaces ... as the literal string"
 * failure mode this codebase's `inspect`/`surfaceParams` work already
 * documented for a *caught* pointer exception. `wrapOcctFault`'s `const raw =
 * ((err as Error)?.message ?? String(err)).trim()` turns a raw number into
 * exactly this shape, and no textual vocabulary — however large — can ever
 * match it, so it silently passed through UNWRAPPED as a plain "24012480"
 * error with the kernel left corrupt and un-reset. A bare all-digit message
 * is a signal no ordinary application error in this codebase can produce
 * (every deliberate `throw` here is a template-literal sentence), so it is
 * exactly as safe to key on as `wasmtable` was.
 */
export function isOcctWasmAbort(message: string): boolean {
  return KERNEL_FAULT.test(message) || /^\d+$/.test(message);
}

/** The warning for faces OCCT could not mesh. They are still in the model. */
function undrawnNote(ids: string[]): string[] {
  if (ids.length === 0) return [];
  const list = ids.slice(0, 5).join(", ") + (ids.length > 5 ? ` and ${ids.length - 5} more` : "");
  return [`${ids.length === 1 ? "1 face" : `${ids.length} faces`} could not be drawn, because the CAD kernel cannot process ${ids.length === 1 ? "its" : "their"} geometry: ${list}.`];
}

/**
 * Every OCCT-touching entry point in this codebase (this file's `loadBRep`/
 * `exportBRep`, plus `massProperties.ts`, `modelDiffHost.ts`,
 * `gmshPartsMap.ts`, and `entityFacts.ts`'s five functions) wraps its body's
 * `catch` with this. A WASM abort mid-operation leaves the Emscripten
 * instance permanently corrupt — every later call would keep throwing the
 * same opaque "memory access out of bounds" — so this resets the singleton
 * (`resetOcct()`) to force a fresh module on the next attempt, mirroring
 * `gmshService.ts`'s `runMeshGenerate` exactly. A non-abort error (e.g. an
 * "Unknown entity id" thrown deliberately inside a `try`) passes through
 * unchanged — `isOcctWasmAbort`'s vocabulary never matches ordinary
 * application errors.
 */
export function wrapOcctFault(err: unknown): Error {
  const raw = ((err as Error)?.message ?? String(err)).trim();
  if (!isOcctWasmAbort(raw)) return err instanceof Error ? err : new Error(raw);
  // Opt-in diagnostics: the wrapped error below loses the JS stack that names
  // the OCCT binding a trap came from.
  if (process.env.CAD_PREVIEW_KERNEL_TRACE) console.error(`[occt-abort] ${err instanceof Error ? err.stack : String(err)}`);
  resetOcct();
  return new Error(`OCCT crashed (${raw || "WASM abort"}) — the kernel has been reset; try the operation again.`);
}

export interface BRepResult {
  groups: SolidGroup[];
  edges: EdgeLine[];
  points: PointEntity[];
  tree: TreeNode;
  /** One outcome per applied op, in list order (roadmap "A failed edit op is
   * indistinguishable from one that did nothing", closed) — a gracefully-
   * skipped op reports `applied: false` with a diagnostic/hint instead of
   * silently changing nothing. Empty when `ops` was empty. */
  opOutcomes: OpOutcome[];
  /** Guide-entity ids (face-N/edge-N/point-N) whose creating op had `guide:true` — empty when no guide ops. */
  guideIds: string[];
  /** Buckets: per-op classification of produced faces (roadmap "Selector
   * synthesis" Phase 1, closed) — which `face-N` ids each topology-changing
   * op produced, keyed by op index and role. Empty when no such ops. */
  opBuckets: import("./opBuckets").OpBucket[];
  /** Per-op mapping of final free `face-N` and `edge-N` ids for sketch/2D ops. */
  sketchEntities?: SketchOpEntities[];
  /** Per-op mid-surface thickness groups (produced face ids at that op's own state). */
  midSurfaceFacts?: import("./midSurface").MidSurfaceOpFact[];
  /** Per-field freeze warnings from stored operand-query resolution
   * (roadmap "Selector synthesis", op-operand persistence) — empty unless
   * the op list carries `targetQueries` and something froze. Absent for mesh
   * sources (their replay is client-side and never resolves queries). */
  queryWarnings?: string[];
  /** Resolved `point-N` references of curve ops (roadmap "Define lines, arcs
   * and curves from preexisting points"): per op/slot, the id it resolved to
   * and where — `rebound` marks a stored id re-anchored by position. Indices
   * are into the op list passed to THIS call. Omitted when no op carries
   * references. Headless callers write the positions back as each ref's `at`. */
  pointRefs?: PointRefResolution[];
  /** `.csg` parse/build warnings (skipped hull/minkowski/2D constructs,
   * faceting approximations — see `csgImport.ts`). Present only for
   * `format === "csg"` with something to report; every other source omits
   * it, so existing consumers see no shape change. */
  warnings?: string[];
  /** Roadmap "OpenSCAD `color()` and top-level objects become Parts": for a
   * `.csg` base shape, one entry per distinct `color()` colour listing the
   * BASE shape's `solid-N` ids (the numbering before any edit op runs — a
   * consumer must only use it while no replayed op can renumber solids).
   * Present only for `format === "csg"` with at least one coloured solid. */
  csgColors?: CsgColorGroup[];
  /** Roadmap "Post geometry before the XCAF assembly tree": true when the
   * call deferred the STEP assembly read (`deferAssemblyTree`), so `tree` is
   * the FLAT per-solid list and the caller should follow up with
   * {@link resolveAssemblyTree} to upgrade it. Absent otherwise. */
  assemblyPending?: boolean;
}

/** The three fields of a {@link SolidGroup} the Components tree needs — kept
 * on the cache entry instead of the groups themselves, whose typed-array
 * buffers are large and not needed once the geometry has been posted. */
export type TreeGroupSummary = Pick<SolidGroup, "id" | "label" | "faceCount">;

/**
 * A cached, still-live parse-plus-replay result for one document, held by
 * `provider.ts` across successive `editsChanged` calls (roadmap "Base-shape
 * caching and incremental replay", closed) — see `loadBRepCached` below for
 * the reuse rules and `disposeBRepCache` for the required teardown.
 * `baseShape`/`shape` are live OCCT heap handles, not JS data; every field
 * here is opaque outside this file except for what `loadBRepCached`'s own
 * bytes/ops comparisons need, which is why this type isn't exported as
 * anything richer than "a token you hold and pass back".
 */
export interface BRepCacheEntry {
  /** Reference to the resolved `oc` module this entry's handles belong to —
   * an abort-triggered `resetOcct()` replaces `_ocPromise`, so a STALE
   * entry's handles would point into a now-discarded WASM instance. Compared
   * by identity (`===`), never touched otherwise. */
  ocInstance: unknown;
  bytes: Uint8Array;
  format: Extract<CadFormat, "step" | "iges" | "brep" | "csg">;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseShape: any;
  baseCleanup: Array<{ delete(): void }>;
  /** The XCAF assembly hierarchy read from the BASE shape's own file bytes
   * (roadmap "XCAF read — assembly structure", closed) — `null` when
   * unavailable (non-STEP source, no genuine assembly structure, or any
   * parse failure). Cached alongside `baseShape` since it comes from an
   * entirely separate, relatively expensive `STEPCAFControl_Reader` parse
   * that doesn't need repeating on every edit — only re-CORRELATING it
   * against the current (possibly edited) solid list is cheap enough to
   * redo every call. See `src/xcafTree.ts`.
   *
   * Three states: an `XcafAssemblyInfo` (read, usable), `null` (read, no
   * usable structure — non-STEP, flat file, or parse failure), and
   * `undefined` (NOT READ YET — the interactive path defers the read so
   * geometry can be posted first; {@link resolveAssemblyTree} fills it). */
  assemblyTreeCache: XcafAssemblyInfo | null | undefined;
  /** Per-solid id/label/face-count of the last tessellation, so
   * {@link resolveAssemblyTree} can rebuild the tree after the fact. */
  treeGroups: TreeGroupSummary[];
  /** Per-solid id/centre/volume of `shape`, computed at load time ONLY when the
   * assembly read is deferred, so {@link resolveAssemblyTree} correlates in pure
   * JS and never touches live shape handles from a later job. */
  solidSigs?: SolidSig[];
  ops: EditOp[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shape: any;
  opsCleanup: Array<{ delete(): void }>;
  /** The per-op outcomes of the replay that produced `shape` (see
   * {@link BRepResult.opOutcomes}). Kept in the entry so an incremental
   * append can merge the suffix's outcomes onto the prefix's — the reused
   * prefix ops are not re-run, so their outcomes must be carried forward. */
  opOutcomes: OpOutcome[];
  guideCollector: GuideCollector;
  guideIds: string[];
  opBuckets: OpBucket[];
  sketchCollector: SketchHandleEntry[];
  sketchEntities: SketchOpEntities[];
  midSurfaceFacts: import("./midSurface").MidSurfaceOpFact[];
  /** Point-reference resolutions of the replayed ops (carried like `opBuckets` so an incremental append keeps the prefix's). */
  pointRefs: PointRefResolution[];
  /** `.csg` parse/build warnings for the BASE shape (see
   * {@link BRepResult.warnings}) — carried so the append-reuse path still
   * reports them without rebuilding. Empty for every other format. */
  warnings: string[];
  /** `.csg` colour groups for the BASE shape (see {@link BRepResult.csgColors}), carried like `warnings`. */
  csgColors: CsgColorGroup[];
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Frees every OCCT handle a {@link BRepCacheEntry} owns, base-shape handles
 * last (reverse of creation order, same discipline every other cleanup array
 * in this codebase follows). Callers must call this exactly once per entry
 * whenever it's discarded WITHOUT being replaced by a call into
 * `loadBRepCached` that already reused/superseded it — i.e. on document
 * close, or after `loadBRepCached` itself throws (see its doc comment for
 * why a thrown call does NOT already dispose its own stale state). */
export function disposeBRepCache(cache: BRepCacheEntry): void {
  for (let i = cache.opsCleanup.length - 1; i >= 0; i--) {
    try { cache.opsCleanup[i].delete(); } catch { /* ignore */ }
  }
  for (let i = cache.baseCleanup.length - 1; i >= 0; i--) {
    try { cache.baseCleanup[i].delete(); } catch { /* ignore */ }
  }
}

/**
 * Caching counterpart of `loadBRep` below — for the interactive extension's
 * per-edit hot path ONLY (`provider.ts`, one entry per open document). The
 * MCP server stays on plain `loadBRep`, deliberately stateless per call (see
 * AGENTS.md's MCP section) — introducing cross-call state for a long-lived
 * headless process serving arbitrary/many paths over its lifetime is a
 * different, harder problem this item's own scope (`editsChanged`'s
 * per-keystroke-in-an-open-editor cost) doesn't need to solve.
 *
 * Reuses the parsed base shape across calls whenever the source bytes+format
 * are unchanged from `previous` — this is the dominant win, since parsing a
 * STEP/IGES file into OCCT's internal B-rep representation is real
 * geometric/topological work, independent of how many edit ops exist.
 * Additionally reuses `previous`'s fully-replayed shape as a starting point
 * when `ops` is a pure append of `previous.ops` (by far the common case for
 * interactive editing: apply one op, then another) — the base-shape reuse
 * alone already skips the parse, but this ALSO skips re-replaying every op
 * before the new one(s). Any other relationship between `ops` and
 * `previous.ops` (undo, `remove_edit_op` at a non-last index, redo down a
 * different branch, a parametric-variable change re-resolving every op's
 * numeric fields) falls back to a full replay of `ops` from the (still
 * reused, if the bytes didn't change) base shape — deliberately NOT trying
 * to diff/patch the op list itself, which would need the same unwind/rewind
 * reasoning `entityRebind.ts`'s id-rebinding already had to solve once and
 * is out of scope for a caching layer.
 *
 * On success, returns the tessellated result AND the new cache entry the
 * caller must retain and pass back in as `previous` on the next call. A
 * discarded-and-superseded `previous` (bytes/format changed, or its ops
 * turned out not to be reusable as a base for the new replay) is disposed
 * INTERNALLY before this function returns — the caller only ever needs to
 * dispose the entry it currently holds, never an intermediate one.
 *
 * **Reused fields are shared by reference, not copied** — when base and/or
 * op-replay reuse happens, the returned entry's `baseShape`/`baseCleanup`/
 * `shape`/`opsCleanup` are the EXACT SAME objects/arrays `previous` held
 * (verified live, not just by type: the confirmed-working call sequence
 * `loadBRepCached(...) → loadBRepCached(..., c1) → disposeBRepCache(c1)`
 * crashes OCCT with "Cannot pass deleted object as a pointer" — c1 and its
 * successor alias the SAME handles, so disposing the "old" one frees the
 * "new" one's still-live state too). Never call `disposeBRepCache` on
 * anything except the single, latest entry you are CURRENTLY holding — an
 * intermediate result you've already replaced with a newer call's return
 * value must simply be dropped (reassigned over), never disposed.
 *
 * On failure (including a WASM abort — `wrapOcctFault` still fires and
 * resets the singleton exactly as `loadBRep` does), this function
 * deliberately does NOT attempt to `.delete()` any handle it touched during
 * this call: an abort can leave the WASM heap itself in an undefined state,
 * so calling back into it to free handles is not obviously safe, unlike the
 * "just discarding a stale-but-healthy cache" case above. The caller must
 * drop its reference to whatever cache entry it was holding (never re-pass
 * it as `previous`) on any error from this function — the orphaned OCCT
 * module (already unreachable via `getOcct()` once `resetOcct()` ran) then
 * becomes eligible for normal JS garbage collection once nothing, including
 * this discarded cache entry, still references it.
 */
export async function loadBRepCached(
  extensionPath: string,
  bytes: Uint8Array,
  format: Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
  ops: EditOp[],
  previous: BRepCacheEntry | undefined,
  quality: TessellationParams = TESSELLATION_PRESETS.standard,
  options: { deferAssemblyTree?: boolean; detailEdgeAreaRatio?: number } = {}
): Promise<{ result: BRepResult; cache: BRepCacheEntry }> {
  const oc = await getOcct(extensionPath);

  const baseReusable =
    previous !== undefined &&
    previous.ocInstance === oc &&
    previous.format === format &&
    bytesEqual(previous.bytes, bytes);

  if (previous && !baseReusable) disposeBRepCache(previous);

  let baseShape: unknown;
  let baseCleanup: Array<{ delete(): void }>;
  let assemblyTreeCache: XcafAssemblyInfo | null | undefined;
  let baseWarnings: string[];
  let baseCsgColors: CsgColorGroup[];
  if (baseReusable && previous) {
    baseShape = previous.baseShape;
    baseCleanup = previous.baseCleanup;
    assemblyTreeCache = previous.assemblyTreeCache;
    baseWarnings = previous.warnings;
    baseCsgColors = previous.csgColors;
  } else {
    baseCleanup = [];
    baseWarnings = [];
    baseCsgColors = [];
    const tmpName = `/in.${format}`;
    oc.FS.writeFile(tmpName, bytes);
    try {
      baseShape = readShape(oc, tmpName, format, baseCleanup, baseWarnings, baseCsgColors);
      // Independent second parse, only for STEP — see xcafTree.ts's doc
      // comment for why this can't reuse `baseShape`/the plain reader's
      // shape. Best-effort: any failure degrades to `null` (flat tree),
      // never blocks the primary read.
      assemblyTreeCache = !hasAssembly(format, bytes) ? null : options.deferAssemblyTree ? undefined : isZip(bytes) ? fcstdTree(oc, bytes) : readXcafAssembly(oc, tmpName);
    } catch (err) {
      throw wrapOcctFault(err);
    } finally {
      try { oc.FS.unlink(tmpName); } catch { /* ignore */ }
    }
  }
  // A reused base whose assembly read was deferred earlier, now asked for
  // synchronously: pay the read here rather than leave the caller a flat tree.
  if (assemblyTreeCache === undefined && hasAssembly(format, bytes) && !options.deferAssemblyTree) {
    assemblyTreeCache = readAssemblyInfo(oc, bytes);
  }

  const appendReusable =
    baseReusable &&
    previous !== undefined &&
    // Query documents never append-reuse: a bucket query's producing index
    // addresses the FULL op list, and resolution needs the ORIGINAL base
    // shape plus the whole resolved prefix — the suffix fold's base is the
    // previous shape, which would resolve mid-list queries against the wrong
    // geometry. The next append on a query document pays a full replay;
    // stated cost of resolution, not a regression.
    !hasTargetQueries(ops) &&
    ops.length >= previous.ops.length &&
    previous.ops.every((op, i) => JSON.stringify(op) === JSON.stringify(ops[i]));

  try {
    let opsCleanup: Array<{ delete(): void }>;
    let shape: unknown;
    let opOutcomes: OpOutcome[];
    let opBuckets: OpBucket[];
    let guideCollector: GuideCollector;
    let sketchCollector: SketchHandleEntry[];
    let midSurfaceFacts: import("./midSurface").MidSurfaceOpFact[];
    let pointRefs: PointRefResolution[];
    let queryWarnings: string[] | undefined;
    let foldOps = ops;
    if (appendReusable && previous) {
      opsCleanup = previous.opsCleanup;
      const suffix = ops.slice(previous.ops.length);
      const suffixOutcomes: OpOutcome[] = [];
      const suffixBuckets: OpBucket[] = [];
      const suffixGuides: GuideCollector = { faces: [], edges: [], vertices: [] };
      const suffixSketches: SketchHandleEntry[] = [];
      const suffixMidSurface: import("./midSurface").MidSurfaceOpFact[] = [];
      const suffixRefs: PointRefResolution[] = [];
      shape = applyEditsBRep(oc, previous.shape, suffix, opsCleanup, suffixOutcomes, suffixGuides, suffixBuckets, suffixRefs, suffixSketches, undefined, suffixMidSurface);
      midSurfaceFacts = [...previous.midSurfaceFacts, ...suffixMidSurface.map((f) => ({ ...f, op: f.op + previous.ops.length, faceThickness: Object.fromEntries(Object.entries(f.faceThickness).map(([k, v]) => [k, v])) }))];
      pointRefs = [...previous.pointRefs, ...suffixRefs.map((r) => ({ ...r, opIndex: r.opIndex + previous.ops.length }))];
      opOutcomes = [...previous.opOutcomes, ...suffixOutcomes];
      // Prefix buckets carry forward unchanged (the reused prefix ops are not
      // re-run, and their recorded ids describe their own prefix states —
      // identical in the append case), suffix buckets are freshly recorded.
      opBuckets = [...previous.opBuckets, ...suffixBuckets];
      guideCollector = { faces: [...previous.guideCollector.faces, ...suffixGuides.faces], edges: [...previous.guideCollector.edges, ...suffixGuides.edges], vertices: [...previous.guideCollector.vertices, ...suffixGuides.vertices] };
      sketchCollector = [
        ...previous.sketchCollector,
        ...suffixSketches.map((e) => ({ ...e, op: e.op + previous.ops.length })),
      ];
    } else {
      if (baseReusable && previous) {
        for (let i = previous.opsCleanup.length - 1; i >= 0; i--) {
          try { previous.opsCleanup[i].delete(); } catch { /* ignore */ }
        }
      }
      opsCleanup = [];
      opOutcomes = [];
      opBuckets = [];
      guideCollector = { faces: [], edges: [], vertices: [] };
      sketchCollector = [];
      midSurfaceFacts = [];
      pointRefs = [];
      // Stored operand queries resolve sequentially against the original
      // base BEFORE the real fold (which re-folds the resolved list for
      // outcomes/buckets/tessellation). The resolution cleanup joins the
      // ops cleanup — its intermediate shapes die with this call.
      if (hasTargetQueries(ops)) {
        const resolution = resolveOpOperandQueries(oc, baseShape, ops, opsCleanup);
        foldOps = resolution.ops;
        if (resolution.warnings.length > 0) queryWarnings = resolution.warnings;
      }
      shape = applyEditsBRep(oc, baseShape, foldOps, opsCleanup, opOutcomes, guideCollector, opBuckets, pointRefs, sketchCollector, undefined, midSurfaceFacts);
    }

    const undrawn: string[] = [];
    const groups = tessellateByGroup(oc, shape, quality, undrawn);
    const edges = extractEdges(oc, shape, options.detailEdgeAreaRatio ?? DEFAULT_DETAIL_EDGE_AREA_RATIO);
    const points = extractVertices(oc, shape);
    const tree = buildTree(oc, treeLabel(format, bytes), groups, shape, assemblyTreeCache ?? null);
    const solidSigs = assemblyTreeCache === undefined ? solidSignatures(oc, shape) : undefined;
    const guideTmp: Array<{ delete(): void }> = [];
    const guideIds = collectGuideIds(oc, shape, guideCollector, guideTmp);
    const sketchEntities = collectSketchOpEntities(oc, shape, sketchCollector, guideTmp);
    for (let i = guideTmp.length - 1; i >= 0; i--) try { guideTmp[i].delete(); } catch { /* ignore */ }
    // The cache stores the FOLDED list (resolved ops for query documents) —
    // the append check above compares against it, so a query document's next
    // call (whose sidecar ops still carry queries) correctly misses.
    const cache: BRepCacheEntry = { ocInstance: oc, bytes, format, baseShape, baseCleanup, assemblyTreeCache, treeGroups: summarizeGroups(groups), solidSigs, ops: foldOps, shape, opsCleanup, opOutcomes, opBuckets, guideCollector, guideIds, sketchCollector, sketchEntities, midSurfaceFacts, pointRefs, warnings: baseWarnings, csgColors: baseCsgColors };
    const result: BRepResult = { groups, edges, points, tree, opOutcomes, opBuckets, guideIds, sketchEntities, queryWarnings };
    if (midSurfaceFacts.length > 0) result.midSurfaceFacts = midSurfaceFacts;
    if (pointRefs.length > 0) result.pointRefs = pointRefs;
    if (baseWarnings.length + undrawn.length > 0) result.warnings = [...baseWarnings, ...undrawnNote(undrawn)];
    if (baseCsgColors.length > 0) result.csgColors = baseCsgColors.map((g) => ({ ...g, solidIds: [...g.solidIds] }));
    if (assemblyTreeCache === undefined) result.assemblyPending = true;
    return { result, cache };
  } catch (err) {
    throw wrapOcctFault(err);
  }
}

/**
 * Reads `bytes`, parses with the appropriate OCCT reader, applies the replayable
 * edit op-list (if any), tessellates grouped by solid, and returns geometry
 * groups alongside the component tree. With an empty `ops` this is the original
 * read-only path; the source bytes are never modified.
 */
export async function loadBRep(
  extensionPath: string,
  bytes: Uint8Array,
  format: Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
  ops: EditOp[] = [],
  quality: TessellationParams = TESSELLATION_PRESETS.standard,
  detailEdgeAreaRatio: number = DEFAULT_DETAIL_EDGE_AREA_RATIO
): Promise<BRepResult> {
  const oc = await getOcct(extensionPath);

  const tmpName = `/in.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseWarnings: string[] = [];
    const baseCsgColors: CsgColorGroup[] = [];
    const baseShape = readShape(oc, tmpName, format, cleanup, baseWarnings, baseCsgColors);
    const assemblyTreeCache = format === "step" ? readXcafAssembly(oc, tmpName) : hasAssembly(format, bytes) ? fcstdTree(oc, bytes) : null;
    const opOutcomes: OpOutcome[] = [];
    const opBuckets: OpBucket[] = [];
    const guideCollector: GuideCollector = { faces: [], edges: [], vertices: [] };
    const sketchCollector: SketchHandleEntry[] = [];
    const midSurfaceFacts: import("./midSurface").MidSurfaceOpFact[] = [];
    const pointRefs: PointRefResolution[] = [];
    // Stored operand queries resolve sequentially against the original base
    // BEFORE the real fold (see loadBRepCached's longer comment).
    let foldOps = ops;
    let queryWarnings: string[] | undefined;
    if (hasTargetQueries(ops)) {
      const resolution = resolveOpOperandQueries(oc, baseShape, ops, cleanup);
      foldOps = resolution.ops;
      if (resolution.warnings.length > 0) queryWarnings = resolution.warnings;
    }
    const shape = applyEditsBRep(oc, baseShape, foldOps, cleanup, opOutcomes, guideCollector, opBuckets, pointRefs, sketchCollector, undefined, midSurfaceFacts);
    const undrawn: string[] = [];
    const groups = tessellateByGroup(oc, shape, quality, undrawn);
    const edges = extractEdges(oc, shape, detailEdgeAreaRatio);
    const points = extractVertices(oc, shape);
    const tree = buildTree(oc, treeLabel(format, bytes), groups, shape, assemblyTreeCache);
    const guideTmp: Array<{ delete(): void }> = [];
    const guideIds = collectGuideIds(oc, shape, guideCollector, guideTmp);
    const sketchEntities = collectSketchOpEntities(oc, shape, sketchCollector, guideTmp);
    for (let i = guideTmp.length - 1; i >= 0; i--) try { guideTmp[i].delete(); } catch { /* ignore */ }
    const result: BRepResult = { groups, edges, points, tree, opOutcomes, opBuckets, guideIds, sketchEntities, queryWarnings };
    if (midSurfaceFacts.length > 0) result.midSurfaceFacts = midSurfaceFacts;
    if (pointRefs.length > 0) result.pointRefs = pointRefs;
    if (baseWarnings.length + undrawn.length > 0) result.warnings = [...baseWarnings, ...undrawnNote(undrawn)];
    if (baseCsgColors.length > 0) result.csgColors = baseCsgColors;
    return result;
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
    try { oc.FS.unlink(tmpName); } catch { /* ignore */ }
  }
}

/**
 * Builds the Components tree — a genuine nested assembly hierarchy when
 * `assemblyTreeCache` is available AND cleanly correlates against the
 * CURRENT (possibly edited) solid list (roadmap "XCAF read — assembly
 * structure", closed), falling back to the original flat per-solid list
 * otherwise. The flat fallback is deliberately the SAME shape this function
 * always returned before this feature — a document with no XCAF structure,
 * a non-STEP source, or a topology-changing edit the cached XCAF read can't
 * reflect all degrade to it with no visible regression.
 *
 * Known, accepted limitation: a synthetic group-node id (`xcaf-asm-N`, an
 * "Assembly N"/"Component N" header row) doesn't correspond to any real
 * `groupId` in the scene, so clicking it or its eye-toggle is inert (no
 * highlight, no hide) — only LEAF rows, which always carry a real `solid-N`
 * id, behave identically to the flat tree's rows.
 */
/** Whether the source describes an assembly: STEP, or a FreeCAD document (which arrives as "brep"). */
function hasAssembly(format: string, bytes: Uint8Array): boolean {
  return format === "step" || (format === "brep" && isZip(bytes));
}

function treeLabel(format: string, bytes: Uint8Array): string {
  return format === "brep" && isZip(bytes) ? "fcstd" : format;
}

function summarizeGroups(groups: SolidGroup[]): TreeGroupSummary[] {
  return groups.map((g) => ({ id: g.id, label: g.label, faceCount: g.faceCount }));
}

/** Runs the second, independent `STEPCAFControl_Reader` parse on `bytes` (see
 * `xcafTree.ts`) via a short MEMFS path, always unlinked afterwards. Best-
 * effort: `readXcafAssembly` itself returns `null` on any failure. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readAssemblyInfo(oc: any, bytes: Uint8Array): XcafAssemblyInfo | null {
  if (isZip(bytes)) return fcstdTree(oc, bytes);
  const tmpName = "/in.step";
  oc.FS.writeFile(tmpName, bytes);
  try {
    return readXcafAssembly(oc, tmpName);
  } finally {
    try { oc.FS.unlink(tmpName); } catch { /* ignore */ }
  }
}

/**
 * Roadmap "Post geometry before the XCAF assembly tree": completes a deferred
 * assembly read for one document's cache entry and returns the nested tree.
 * Reads the XCAF structure from `entry.bytes` only when it has not been read
 * (`assemblyTreeCache === undefined`), stores the result on the entry (so a
 * later edit reuses it, exactly as before), then re-correlates against the
 * entry's CURRENT shape. Returns `null` when the tree does not correlate —
 * flat file, non-STEP, a topology-changing edit — or the entry belongs to a
 * since-reset OCCT instance; the caller then simply keeps the flat tree.
 */
export async function resolveAssemblyTree(extensionPath: string, entry: BRepCacheEntry): Promise<TreeNode | null> {
  const oc = await getOcct(extensionPath);
  if (entry.ocInstance !== oc || !hasAssembly(entry.format, entry.bytes)) return null;
  try {
    if (entry.assemblyTreeCache === undefined) entry.assemblyTreeCache = readAssemblyInfo(oc, entry.bytes);
    if (!entry.assemblyTreeCache) return null;
    const sigs = entry.solidSigs ?? solidSignatures(oc, entry.shape);
    return treeFromSignatures(treeLabel(entry.format, entry.bytes), entry.treeGroups, sigs, entry.assemblyTreeCache);
  } catch (err) {
    throw wrapOcctFault(err);
  }
}

interface SolidSig { id: string; centre: [number, number, number]; volume: number }

/** Fingerprints every solid of `shape` (centre + volume) as plain data. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function solidSignatures(oc: any, shape: unknown): SolidSig[] {
  const cleanup: Array<{ delete(): void }> = [];
  try {
    return collectSolids(oc, shape, cleanup).map(({ id, solid }) => ({ id, centre: bboxCenter(oc, solid, cleanup), volume: volumeOf(oc, solid, cleanup) }));
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

/** Pure half: the nested tree when `assemblyTreeCache` cleanly correlates against `sigs`, else `null`. */
function treeFromSignatures(format: string, groups: TreeGroupSummary[], sigs: SolidSig[], assemblyTreeCache: XcafAssemblyInfo): TreeNode | null {
  const correlated = correlateAssemblyTree(assemblyTreeCache, sigs);
  if (correlated?.children) {
    return { id: "root", label: format.toUpperCase(), children: correlated.children.map((n) => attachFaceCounts(groups, n, assemblyTreeCache.named)) };
  }
  return null;
}

/** The nested tree when `assemblyTreeCache` cleanly correlates against the
 * CURRENT solid list, else `null`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function correlatedTree(oc: any, format: string, groups: TreeGroupSummary[], shape: unknown, assemblyTreeCache: XcafAssemblyInfo | null): TreeNode | null {
  if (!assemblyTreeCache) return null;
  try {
    return treeFromSignatures(format, groups, solidSignatures(oc, shape), assemblyTreeCache);
  } catch {
    /* falls through to the flat tree */
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildTree(oc: any, format: string, groups: TreeGroupSummary[], shape: unknown, assemblyTreeCache: XcafAssemblyInfo | null): TreeNode {
  const nested = correlatedTree(oc, format, groups, shape, assemblyTreeCache);
  if (nested) return nested;
  return {
    id: "root",
    label: format.toUpperCase(),
    children: groups.map((g) => ({
      id: g.id,
      label: g.label,
      faceCount: g.faceCount,
    })),
  };
}

/** Copies a matched leaf's `faceCount` (and its original flat label, e.g.
 * `"Solid 3"` — reused as-is rather than the synthetic "Component N"
 * assembly-tree placeholder, since it's already the ONLY per-solid label
 * this codebase has ever had, and stays more informative than a meaningless
 * renumbering) from the flat `groups` list onto an assembly-tree node,
 * recursing into group (`children`) nodes unchanged. */
function attachFaceCounts(groups: TreeGroupSummary[], node: TreeNode, named = false): TreeNode {
  if (node.children) {
    return { ...node, children: node.children.map((n) => attachFaceCounts(groups, n, named)) };
  }
  const match = groups.find((g) => g.id === node.id);
  return match ? { ...node, label: named ? node.label : match.label, faceCount: match.faceCount } : node;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readShape(oc: any, filePath: string, format: string, cleanup: Array<{ delete(): void }>, csgWarnings?: string[], csgColors?: CsgColorGroup[]): any {
  const retDone = oc.IFSelect_ReturnStatus.IFSelect_RetDone.value;

  // OpenSCAD `.csg` (path (a) of the OpenSCAD support feature): the MEMFS
  // file holds TEXT, not B-rep bytes — decode, parse purely, and build the
  // base shape directly (opaque base, like a STEP import — see csgModel.ts).
  // This one branch covers every `readShape` caller (load, export, mass
  // properties, entity facts, diff, silhouette) with no per-caller change.
  if (format === "csg") {
    const bytes: Uint8Array = oc.FS.readFile(filePath);
    let text: string;
    try {
      text = Buffer.from(bytes).toString("utf8");
    } catch {
      throw new Error("CSG ReadFile failed (not decodable text)");
    }
    const parsed = parseCsg(text);
    const warnings = csgWarnings ?? [];
    return buildCsgShape(oc, parsed.roots, parsed.warnings, parsed.useMaxFN, cleanup, warnings, csgColors);
  }

  if (format === "step") {
    const reader = new oc.STEPControl_Reader_1();
    cleanup.push(reader);
    const ret = reader.ReadFile(filePath);
    if (ret.value !== retDone) throw new Error(`STEP ReadFile failed (code ${ret.value})`);
    reader.TransferRoots();
    const shape = reader.OneShape();
    cleanup.push(shape);
    // A STEP file this codebase's own XCAF writer produced (see
    // xcafWrite.ts's doc comment) reads as zero shapes through the plain
    // reader — its content is wrapped in AP242 "document management"
    // bookkeeping the plain STEPControl_Reader can't unwrap. Fall back to
    // the document-aware reader ONLY in that case; every ordinary STEP file
    // (including every existing fixture) reports NbShapes() > 0 here and
    // never reaches this branch.
    if (reader.NbShapes() === 0) {
      const fallback = readXcafFallbackShape(oc, filePath, cleanup);
      if (fallback) return fallback;
    }
    return shape;
  }

  if (format === "iges") {
    const reader = new oc.IGESControl_Reader_1();
    cleanup.push(reader);
    const ret = reader.ReadFile(filePath);
    if (ret.value !== retDone) throw new Error(`IGES ReadFile failed (code ${ret.value})`);
    reader.TransferRoots();
    const shape = reader.OneShape();
    cleanup.push(shape);
    return shape;
  }

  if (format === "brep") {
    const source: Uint8Array = oc.FS.readFile(filePath);
    if (isZip(source)) {
      const built = buildFcstdShape(oc, source, cleanup, csgWarnings ?? []);
      const setups = fcstdSetups(oc, source, built, cleanup);
      const { groups, warnings } = setupGroups(setups, built.named);
      csgColors?.push(...groups);
      csgWarnings?.push(...warnings);
      return built.shape;
    }
    if (isXao(source)) {
      const built = buildXaoShape(oc, source, cleanup);
      csgColors?.push(...built.groups);
      csgWarnings?.push(...built.warnings);
      return built.shape;
    }
    return readBrepShape(oc, source, cleanup);
  }

  throw new Error(`Unknown B-rep format: ${format}`);
}

type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;

/** Target formats `exportBRep`/`writeShape` can write: the three CAD formats plus
 * the legacy VRML 2.0 export (B-rep sources only — `.wrl` is still display-only
 * on the import path, so a `.wrl` source never exports back to `.wrl`). */
export type { BRepExportFormat } from "./exportTargets";

/**
 * Re-parses `bytes` as `sourceFormat`, applies the edit op-list, and writes the
 * resulting shape out as `targetFormat`, returning the output file's bytes — so
 * Export bakes in the same edits the view shows. Writer calls are verified against
 * the live OCCT build — see `writeShape` below for the per-format quirks.
 *
 * `unit` (default `"mm"`, i.e. no-op) applies a real geometric unit-conversion
 * scale right after edits and before the writer, so the *exported file's*
 * coordinates are in the chosen unit while the live, in-memory model (and
 * every other caller of this function — meshing input, `compare_models`, mass
 * properties, etc.) stays untouched at the cascade unit (mm). Only
 * `provider.ts`'s `handleExport`/`resolveMeshInput` and `mcpTools.ts`'s
 * `exportBRepTool`/`resolveMeshInputHeadless` ever pass a non-default value.
 *
 * Per target format, this is genuinely three different mechanisms, not one
 * scale applied uniformly — see `writeShape`'s doc comment for the two
 * writer-level quirks this dispatches around:
 * - `"brep"` and `"wrl"`: `scaleShapeForExport` only (neither carries unit metadata).
 *   `wrl` additionally tessellates the shape via `BRepMesh_IncrementalMesh_2`
 *   before `VrmlAPI_Writer.Write(shape, path, 2)` (VRML 2.0), since VRML stores
 *   triangles, not B-rep surfaces — see `writeShape`.
 * - `"step"`: `scaleShapeForExport`, THEN — when `labelStepUnit` is `true`
 *   (the default) — a text-only header patch (`stepUnitPatch.ts`'s
 *   `patchStepUnitDeclaration`) after writing, since this OCCT WASM build's
 *   STEP writer has no unit-aware API at all (see that module's doc comment
 *   for the full probing trail) — the geometry is already correctly scaled by
 *   the time the writer runs, so every raw number in the file (including the
 *   writer's own auto-computed tolerance) is already correct; only the
 *   *label* needs fixing.
 * - `"iges"`: NEVER `scaleShapeForExport` — `IGESControl_Writer_2`'s
 *   unit-aware overload scales the geometry internally when given a
 *   non-native unit name, so pre-scaling would double-convert.
 *
 * `labelStepUnit` (default `true`) exists SOLELY for `resolveMeshInput`/
 * `resolveMeshInputHeadless`'s meshing-input STEP, which must pass `false`.
 * Verified against the live WASM: Gmsh's own `gmsh.model.occ.importShapes`
 * (unlike this codebase's own OCCT reader, confirmed by comparison) DOES
 * reinterpret a STEP file's declared unit — feeding it a correctly-scaled AND
 * correctly-labeled `"in"` file makes Gmsh silently convert the geometry BACK
 * to its original (larger) real-world size, undoing the scale entirely, while
 * `MeshOptions.sizeMin`/`sizeMax` stay at the (smaller, already-rescaled)
 * requested values — a real, confirmed regression (mesh density mismatch,
 * `mm`-vs-`in`-scale disagreement) this flag exists to prevent. The
 * meshing-input STEP is never shown to the user (discarded immediately after
 * Gmsh reads it), so keeping its header at the OCCT-native `"mm"` label while
 * still scaling its geometry — the exact behavior this codebase already had
 * before STEP-header-patching existed — has zero externally-visible effect.
 *
 * `parts` (default `[]`, i.e. no-op) is used ONLY for a `"step"` target —
 * when at least one part names a solid, the file is written via
 * `xcafWrite.ts`'s XCAF-aware path instead of the plain writer, carrying
 * assembly structure and per-part NAMES (color export is investigated and
 * confirmed non-functional in this OCCT build — see that module's doc
 * comment). Every OTHER caller (meshing input, mass properties, `compare_
 * models`, …) passes no `parts` and gets byte-for-byte the same plain
 * writer output as before this feature existed.
 *
 * `deterministic` (default `false`) makes a STEP target byte-reproducible by
 * normalising the three fields that move between two exports of the same model
 * — the `FILE_NAME` timestamp and a process-global translator counter that
 * OCCT bakes into product names and occurrence ids (see
 * `deterministicHeader.ts`). IGES and BREP are already byte-identical, so the
 * flag does nothing for them.
 */
export async function exportBRep(
  extensionPath: string,
  bytes: Uint8Array,
  sourceFormat: BRepFormat,
  targetFormat: BRepExportFormat,
  ops: EditOp[] = [],
  unit: DisplayUnit = "mm",
  labelStepUnit = true,
  parts: Part[] = [],
  deterministic = false
): Promise<Uint8Array> {
  const oc = await getOcct(extensionPath);

  // Short, single-character-basename paths: this OCCT WASM build's STEP
  // path-handling (STEPControl_Reader/Writer, or lower-level XSTEP/IFSelect
  // infrastructure) has a fixed-size internal C string buffer — total MEMFS
  // path strings of 11+ characters consistently fail to read (`STEP ReadFile
  // failed (code 2)`) and, worse, can *silently* corrupt writes (the writer
  // reports success but the file is unreadable afterward). Verified: 10 chars
  // OK, 11 FAIL, for all of step/iges/brep (each a 4-char extension). Distinct
  // from loadBRep()'s `/in.${format}` since both run on the same shared,
  // long-lived `getOcct()` singleton.
  const inPath = `/e.${sourceFormat}`;
  const outPath = `/o.${targetFormat}`;
  oc.FS.writeFile(inPath, bytes);

  // A STEP number is occasionally written as `-NAN` by this OCCT build (seen
  // as a B-spline knot in the named-Part path; it depends on heap state, not on
  // the model). A file carrying it is corrupt, so redo the whole export from a
  // fresh read of the source and refuse rather than hand back a document no
  // reader can use.
  const attemptExport = (): Uint8Array => {
    const cleanup: Array<{ delete(): void }> = [];
    try {
      const baseShape = readShape(oc, inPath, sourceFormat, cleanup);
      let shape = applyEditsBRep(oc, baseShape, ops, cleanup);
      const factor = unitScaleFactor(unit);
      if (factor !== 1 && targetFormat !== "iges") shape = scaleShapeForExport(oc, shape, factor, cleanup);
      writeShape(oc, shape, outPath, targetFormat, cleanup, unit, parts);
      return oc.FS.readFile(outPath);
    } finally {
      for (let i = cleanup.length - 1; i >= 0; i--) {
        try { cleanup[i].delete(); } catch { /* ignore */ }
      }
    }
  };
  try {
    let outBytes = attemptExport();
    for (let retry = 0; targetFormat === "step" && stepHasNonFiniteNumber(Buffer.from(outBytes).toString("latin1")); retry++) {
      if (retry === NON_FINITE_STEP_RETRIES) throw new Error("STEP export wrote a non-finite number (NAN) on every attempt; the OCCT writer produced an unusable file. Export as BREP or try again");
      outBytes = attemptExport();
    }
    const relabel = targetFormat === "step" && unit !== "mm" && labelStepUnit;
    const normalize = targetFormat === "step" && deterministic;
    if (relabel || normalize) {
      let text = Buffer.from(outBytes).toString("utf8");
      if (relabel) text = patchStepUnitDeclaration(text, unit);
      if (normalize) text = normalizeStepForDeterminism(text);
      return new TextEncoder().encode(text);
    }
    return outBytes;
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    try { oc.FS.unlink(inPath); } catch { /* ignore */ }
    try { oc.FS.unlink(outPath); } catch { /* ignore */ }
  }
}

/** `ops` with their stored selections resolved on `baseShape`, as a load resolves them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function resolvedOperands(oc: any, baseShape: any, ops: EditOp[], cleanup: Array<{ delete(): void }>): EditOp[] {
  return hasTargetQueries(ops) ? resolveOpOperandQueries(oc, baseShape, ops, cleanup).ops : ops;
}

/** Fresh re-exports tried when a STEP file comes back containing a non-finite number. */
const NON_FINITE_STEP_RETRIES = 3;

/**
 * `unit` only matters for `"iges"` — picks between the plain `_1` writer
 * (native mm) and the unit-aware `_2` overload (`IGESControl_Writer_2(name,
 * modeCreation)`), verified against the live WASM to both correctly declare
 * AND correctly scale the output for all five `DisplayUnit`s (round-tripped
 * through this codebase's own reader, recovering the source model's exact
 * bounding box in every case — see `igesUnitName`'s doc comment in
 * `lengthUnits.ts` for the full trail). The original AGENTS.md write-up
 * calling this overload's output "unconfirmed" was a false negative caused
 * by feeding it an 11+ character MEMFS path (this build's undocumented
 * path-length limit, documented above in `exportBRep`), not a real limitation
 * of the writer itself.
 *
 * `parts` (STEP only) routes through `xcafWrite.ts`'s `buildXcafDocumentForExport`
 * — a `null` result (no parts, no named solids, or a structural surprise
 * `buildXcafDocumentForExport` isn't confident about) falls through to the
 * exact same plain `STEPControl_Writer_1` path this function always used.
 *
 * Exported (was module-private) so `meshHeal.ts`'s `promoteMeshToBrep` can
 * write an in-memory promoted shape (built from a sewn/solidified mesh, not
 * read from a source file) through the exact same writer paths `exportBRep`
 * uses — no behavior change to this function itself.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function writeShape(oc: any, shape: any, filePath: string, format: BRepExportFormat, cleanup: Array<{ delete(): void }>, unit: DisplayUnit = "mm", parts: Part[] = []): void {
  const retDone = oc.IFSelect_ReturnStatus.IFSelect_RetDone.value;

  if (format === "step") {
    const docHandle = parts.length > 0 ? buildXcafDocumentForExport(oc, shape, parts, cleanup) : null;
    if (docHandle) {
      writeXcafStep(oc, docHandle, filePath, cleanup);
      return;
    }
    const writer = new oc.STEPControl_Writer_1();
    cleanup.push(writer);
    const transferStatus = writer.Transfer(shape, oc.STEPControl_StepModelType.STEPControl_AsIs, true);
    if (transferStatus.value !== retDone) throw new Error(`STEP Transfer failed (code ${transferStatus.value})`);
    const writeStatus = writer.Write(filePath);
    if (writeStatus.value !== retDone) throw new Error(`STEP Write failed (code ${writeStatus.value})`);
    return;
  }

  if (format === "iges") {
    const writer = unit === "mm" ? new oc.IGESControl_Writer_1() : new oc.IGESControl_Writer_2(igesUnitName(unit), 0);
    cleanup.push(writer);
    writer.AddShape(shape);
    writer.ComputeModel();
    const ok = writer.Write_2(filePath, false);
    if (!ok) throw new Error("IGES Write failed");
    return;
  }

  if (format === "brep") {
    const progress = new oc.Handle_Message_ProgressIndicator_1();
    cleanup.push(progress);
    const ok = oc.BRepTools.Write_2(shape, filePath, progress);
    if (!ok) throw new Error("BREP Write failed");
    return;
  }

  if (format === "xao") {
    writeShape(oc, shape, "/x.brep", "brep", cleanup);
    try { oc.FS.writeFile(filePath, new TextEncoder().encode(xaoText(oc, shape, oc.FS.readFile("/x.brep"), parts, cleanup))); }
    finally { oc.FS.unlink("/x.brep"); }
    return;
  }

  if (format === "wrl") {
    // Probe-verified (scripts/probe/examples/occt-vrml.ts, opencascade.js 1.1.1):
    // VrmlAPI_Writer takes no _N ctor and no static Write overloads; it writes
    // triangulated data, so mesh first (the same 0.1 linear / 0.5 rad angular
    // pair the probe used). VRML 2.0 is the only version a three VRMLLoader
    // reads back reliably.
    cleanup.push(new oc.BRepMesh_IncrementalMesh_2(shape, 0.1, false, 0.5, true));
    const writer = new oc.VrmlAPI_Writer();
    cleanup.push(writer);
    const ok = writer.Write(shape, filePath, 2);
    if (!ok) throw new Error("VRML Write failed");
    return;
  }

  throw new Error(`Unknown B-rep export format: ${format}`);
}

/** Kernel entry point (`Pipeline.readFcstdSetups`): a FreeCAD document's simulation set-ups, on the ids of the shape as stored. */
export async function readFcstdSetupsForBytes(extensionPath: string, bytes: Uint8Array): Promise<FcstdSetup[]> {
  const oc = await getOcct(extensionPath);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    return fcstdSetups(oc, bytes, buildFcstdShape(oc, bytes, cleanup, []), cleanup);
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) try { cleanup[i].delete(); } catch { /* a dead kernel cannot free them */ }
  }
}
