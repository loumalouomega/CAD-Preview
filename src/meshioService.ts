import { importRuntimePackage } from "./runtimePackage";
import { applyQuadraticScaledJacobian, computePartQualityGates, normalizeQualityGate } from "./meshQualityGate";
import type { QualityGateResult } from "./meshQualityGate";
import { remeshMmg } from "./mmgService";
import { prepareMmgMesh, harvestMmgMesh } from "./mmgMesh";
import { ADAPT_DEFAULT_STRENGTH, sizeMapFromIndicator, lumpedIntegral } from "./adaptSizing";
import type { MmgOptions } from "./mmgOptions";
import type { CoarsenStlResult } from "./mmgCoarsen";
import type { DecimatedInfo } from "./meshHeal";
import { explicitTriangleRegions, triangleCoordinateKey } from "./meshioTriangleRegions";
import { boundaryExtentMismatches, describeExtentMismatch, extentOf, hasQuadFaceVolumeCells, isSurfaceOnlyMesh } from "./meshioBoundary";

// meshio++ WASM module (`@meshioplusplus/wasm`) — the third host-side WASM
// singleton alongside OCCT (occtService.ts) and Gmsh (gmshService.ts), used to
// import mesh-only formats (VTK/MED/CGNS/Exodus/XDMF/MDPA/OpenFOAM/GiD) as
// viewable documents and to export generated FE meshes to formats Gmsh's own
// writers cannot produce (MED, CGNS, GiD, …).
//
// UNLIKE gmsh-wasm/opencascade.js, this package is loaded with a DYNAMIC
// `await import(...)`, not a static top-of-file `import` — verified against
// the live package (`node_modules/@meshioplusplus/wasm/package.json`):
// `"type": "module"`, `"main": "./src/index.mjs"`, no `"exports"` map and no
// `require` condition at all. gmsh-wasm's static-import-stays-external
// pattern works there specifically because it's DUAL CJS/ESM (a real
// `dist/gmsh-core.cjs` for Node's "require" condition to resolve); this
// package has no such condition, so `require("@meshioplusplus/wasm")` in this
// CJS-bundled extension host throws `ERR_REQUIRE_ESM`. A dynamic `import()`
// of an external module is left as a literal runtime `import()` by esbuild's
// "cjs" output format, and Node's CJS modules are allowed to `await
// import(...)` an ESM package at runtime — so this is required, not a stylistic
// choice. Must stay `external` in esbuild.mjs for the same two reasons
// gmsh-wasm must (see that file's comment): nothing statically imports its
// `.wasm`, and its threaded variant's Emscripten pthread pool has the exact
// same eager-worker-spawn risk gmsh's does if ever bundled.
//
// Loaded with `{ variant: "seq" }` explicitly — NEVER "auto" (the default).
// `resolveVariant()` in the package's own wrapper picks the threaded ("mt")
// build whenever `typeof crossOriginIsolated === "undefined"`, which is
// ALWAYS true under Node — so "auto" always picks the pthread build here,
// eagerly spawning ~8 `worker_threads.Worker`s at load, structurally the same
// hang/crash risk already discovered and fixed once for gmsh's own worker
// pool (see gmshService.ts's comment). Forcing "seq" avoids that risk
// entirely; the sequential build is plenty fast for the file sizes this
// feature deals with.
//
// Loaded with `{ full: true }` as well: the FULL artifact is the only one
// staged (`scripts/runtimeAssets.mjs`) since 17.2.0 shipped it, because it is
// a strict superset of the lean pair — the same core plus OpenCASCADE 7.6.3
// (STEP/IGES reading, the `fitCad` mesh-to-analytic-CAD fit, `doc/fit_cad.md`
// upstream), the zstd/lz4 VTK XML block codecs and bzip2 (libMesh
// `.xda.bz2`/`.xdr.bz2`). The full glue self-locates its `.wasm` beside
// itself exactly as the lean glue does, so the wrapper's default `fullGlue`
// needs no override in either layout (installed package or staged
// dist/meshio tree). See README's Licensing for the full artifact's
// OpenCASCADE/LGPL note.
//
// Console output goes through `console.log`/`console.error` by default
// (confirmed against the live package's built glue,
// `dist/meshioplusplus_wasm.mjs`) — like OCCT, unlike gmsh 0.2.0's raw-fd
// writes — so `mcpServer.ts`'s existing top-of-file stdout rebinding already
// covers it; no new suppression code is needed here.
//
// Rechecked at 16.16.0: one console.log + one console.error, zero raw fd
// writes, three import.meta.url self-locations. runtimePackage.ts resolves
// the installed package first, then staged dist/meshio trees, and performs
// an opaque native import so CJS consumers cannot inline ESM glue.

import * as fs from "node:fs";
import * as path from "node:path";
import { summarizeQuality, type QualitySummary } from "./meshQuality";
import { parseStl } from "./stlParser";
import { ensureNastranBulkHeader } from "./nastranDeck";
import { stripMdpaConstraints } from "./mdpaConstraints";
import type { GltfExternalBuffers } from "./gltfParser";
import { parseToWeldedMesh } from "./meshParse";
import { weldedMeshToStlBytes } from "./meshComponents";
import type { MeshParseFormat } from "./fileRouter";
import { SCAN_OP_IDS, applyScanOp } from "./meshioScanOps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MeshioApi = any;

/** The subset of meshio++'s `Mesh` this module builds by hand (see
 * `analyzeMeshioSurfaces`) — the full type lives in the package's own `.d.ts`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MeshioMesh = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _meshioPromise: Promise<MeshioApi> | null = null;

/**
 * Returns the meshio++ WASM module, initializing it lazily on first call.
 *
 * A REJECTED init is deliberately NOT memoized — the whole async IIFE is
 * wrapped in a `.catch` that un-caches `_meshioPromise` before rethrowing,
 * same fix `getOcct`/`getGmsh` need. Without it, even a transient failure
 * (e.g. a momentary dynamic-`import()` resolution error) would poison every
 * later `getMeshio()` call in this process forever.
 */
export function getMeshio(): Promise<MeshioApi> {
  if (!_meshioPromise) {
    _meshioPromise = (async () => {
      const { loadMeshioPlusPlus } = await importRuntimePackage("@meshioplusplus/wasm", "meshio", "src/index.mjs");
      return loadMeshioPlusPlus({}, { variant: "seq", full: true });
    })().catch((err) => {
      _meshioPromise = null;
      throw err;
    });
  }
  return _meshioPromise;
}

/** Resets the singleton — called by `wrapMeshioFault` after a WASM abort, and
 * from tests. */
export function resetMeshio(): void {
  _meshioPromise = null;
}

/**
 * Emscripten aborts surface as opaque `RuntimeError`s — same vocabulary
 * `gmshService.ts`'s `isWasmAbort` / `occtService.ts`'s `isOcctWasmAbort`
 * recognize, kept as its own local copy per this codebase's convention of
 * each kernel's fault handling staying self-contained in its own service file.
 */
function isMeshioWasmAbort(message: string): boolean {
  // See `occtService.ts`'s `isOcctWasmAbort` doc comment: a bare all-digit
  // message is a raw exception pointer with no text, updated across all four
  // kernel services together like every earlier vocabulary addition.
  return /out of bounds|abort|RuntimeError|unreachable|null function|table index|function table|funcref table|wasmtable|signature mismatch|maximum call stack/i.test(message) || /^\d+$/.test(message);
}

/**
 * Converts a meshio++ data array to plain JS numbers.
 *
 * Since `@meshioplusplus/wasm` v11.2.0 every INTEGER-kind `point_data` /
 * `cell_data` array — including the `surface:parent_cell` provenance array —
 * crosses the WASM boundary as a `BigInt64Array` (elements are `bigint`), not
 * a `Float64Array`. Float arrays, cell connectivity (`Int32Array`) and
 * `dataInfo()` results are unaffected (probed against 16.7.0). Left as
 * `bigint`, those values fail SILENTLY here: `Set<number>.has(5n)` is false,
 * so region correlation quietly resolves nothing, and `Number.isFinite(5n)`
 * is false, so an integer colour field reads as "no finite values". Every such
 * read goes through this helper. `Number()` is exact below 2^53, which covers
 * any cell index or tag a mesh this size can carry.
 */
function numericArray(a: ArrayLike<number | bigint>): ArrayLike<number> {
  if (a instanceof BigInt64Array || a instanceof BigUint64Array) return Float64Array.from(a, (x) => Number(x));
  return a as ArrayLike<number>;
}

/**
 * Resets the singleton if `err` looks like a WASM abort, and reports whether
 * it did — used both by `wrapMeshioFault` (functions that rethrow) and
 * directly by the three functions in this file that are documented to
 * degrade gracefully instead of throwing (`readMeshioMetadata`,
 * `convertToStlBoundaryWithRegions`, `readMeshioFieldValues`). Those
 * functions' own "never throws" contract must NOT change — but silently
 * swallowing an abort with no reset would be worse than a thrown error: the
 * singleton stays corrupt, and every later call in the same window would
 * ALSO silently degrade, with no user-visible sign anything is wrong.
 */
function resetMeshioIfAbort(err: unknown): boolean {
  const raw = ((err as Error)?.message ?? String(err)).trim();
  if (!isMeshioWasmAbort(raw)) return false;
  resetMeshio();
  return true;
}

/**
 * Every meshio++-touching entry point that rethrows wraps its body's `catch`
 * with this — same pattern as `occtService.ts`'s `wrapOcctFault`. A WASM
 * abort mid-operation leaves the module instance permanently corrupt, so this
 * resets the singleton to force a fresh one on the next call instead of
 * leaving every later meshio++ call in the same window failing with the same
 * opaque message. A non-abort error passes through unchanged.
 */
export function wrapMeshioFault(err: unknown): Error {
  if (!resetMeshioIfAbort(err)) return err instanceof Error ? err : new Error(String(err));
  const raw = ((err as Error)?.message ?? String(err)).trim();
  return new Error(`meshio++ crashed (${raw || "WASM abort"}) — the kernel has been reset; try the operation again.`);
}

/** One sibling file a multi-file format's reader needs beside the primary —
 * see `meshioCompanions.ts` for how a caller discovers which ones. */
export interface MeshioCompanion {
  /** The sibling's own basename (e.g. `"model.h5"`, `"mesh.ele"`) — the
   * EXACT name the primary file's reader will look it up by, whether that's
   * a static stem convention (tetgen/triangle/ensight) or the primary
   * file's own content (XDMF's `<DataItem>` references). */
  name: string;
  bytes: Uint8Array;
}

/**
 * Stages `sourceBytes` (and every companion) into meshio++'s MEMFS for one
 * call, and returns the primary's path plus the full list of paths written
 * (for `unstageMeshioSource` to clean up in `finally`).
 *
 * **Fixes a real, verified import defect**: every entry point below used to
 * write ONLY the primary's bytes, under a synthetic renamed path
 * (`/in.<meshioFormat>`) — so a multi-file source (most concretely, the
 * `.xdmf` + `.h5` pair `exportViaMeshio()` itself produces) could never be
 * read back. Confirmed live against the WASM: reading a written `.xdmf`
 * with its `.h5` sibling deleted throws `HDF5: could not open file
 * /model.h5` — HDF5 companion resolution is relative to the READING file's
 * own MEMFS directory, and (separately confirmed) so is a stem-convention
 * reader's sibling lookup (tetgen `.node`→`.ele`, etc.). A flat MEMFS root
 * is that directory for every file staged here, so no subdirectory
 * juggling is needed for either convention — the primary keeps its
 * synthetic path when `sourceName` is omitted (preserving every existing
 * caller's behavior byte-for-byte) or its real basename when given one
 * (required for a stem-convention format, whose reader discovers its
 * sibling by swapping the PRIMARY's own extension); every companion is
 * always written under its own real/referenced basename, never renamed.
 *
 * Mixed-topology XDMF also round-trips as of meshio++ 16.16.0; the
 * formerly separate reader defect is covered by the compatibility corpus.
 */
function stageMeshioSource(
  m: MeshioApi,
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName: string | undefined,
  companions: readonly MeshioCompanion[] | undefined
): { primaryPath: string; allPaths: string[] } {
  const primaryPath = `/${sourceName || `in.${meshioFormat}`}`;
  const allPaths = [primaryPath];
  // Gmsh-written Nastran decks lack the `BEGIN BULK` line meshio++ requires
  // (see nastranDeck.ts) — normalize here, the single staging choke point.
  // A Kratos deck with `Begin Constraints` makes the mdpa reader throw ("needs
  // an MdpaInfo to be kept") and the boundary funnel has no use for the rows;
  // the host reads them back from the original bytes (`mdpaConstraints.ts`).
  m.FS.writeFile(
    primaryPath,
    meshioFormat === "nastran" ? ensureNastranBulkHeader(sourceBytes) : meshioFormat === "mdpa" ? stripMdpaConstraints(sourceBytes) : sourceBytes
  );
  for (const companion of companions ?? []) {
    const path = `/${companion.name}`;
    m.FS.writeFile(path, companion.bytes);
    allPaths.push(path);
  }
  return { primaryPath, allPaths };
}

/** Unlinks every MEMFS path `stageMeshioSource` wrote, plus any extra
 * output/scratch paths a caller also wants cleaned up — each unlink is
 * independently best-effort (a path that was never written, e.g. because an
 * earlier step threw, is silently skipped), matching every other
 * `try{unlink}catch{}` cleanup already in this file. */
function unstageMeshioSource(m: MeshioApi, paths: readonly string[], extra: readonly string[] = []): void {
  for (const path of [...paths, ...extra]) {
    try { m.FS.unlink(path); } catch { /* ignore */ }
  }
}

/**
 * Declared length unit of a staged meshio++ read, in mm per source unit
 * (probe 4.17: 3MF inch fixture reads field_data
 * `meshio:length_unit` = 0.0254 m). Only applied where the caller needs
 * mm (the 3MF host route); absent/garbled metadata means 1 (source units
 * are taken as mm, matching every other meshio format's de-facto rule).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function meshioLengthUnitScaleMm(mesh: any): number {
  try {
    const v = mesh?.field_data?.["meshio:length_unit"]?.["0"];
    const metres = typeof v === "number" ? v : Number(v);
    return Number.isFinite(metres) && metres > 0 ? metres * 1000 : 1;
  } catch {
    return 1;
  }
}

/** Scales an STL soup (binary or ASCII, via parseStl) by `factor` and re-serializes as binary STL. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scaleStlSoup(stlBytes: Uint8Array, factor: number): Uint8Array {
  const soup = parseStl(stlBytes);
  for (let i = 0; i < soup.length; i++) soup[i] *= factor;
  const tris = Math.floor(soup.length / 9);
  const out = new Uint8Array(84 + tris * 50);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, tris, true);
  for (let t = 0; t < tris; t++) {
    const o = 84 + t * 50;
    const a = t * 9;
    const ux = soup[a + 3] - soup[a], uy = soup[a + 4] - soup[a + 1], uz = soup[a + 5] - soup[a + 2];
    const vx = soup[a + 6] - soup[a], vy = soup[a + 7] - soup[a + 1], vz = soup[a + 8] - soup[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, soup[a + k], true);
  }
  return out;
}

/**
 * Converts `sourceBytes` (a `meshioFormat`-format file) to an ASCII STL
 * boundary surface — the "funnel every meshio-only import through STL"
 * design that lets a meshio-imported document inherit the entire existing
 * mesh (Three.js) pipeline for free: facet splitting, parts, every
 * mesh-legal edit op, export, mass properties, measurement. Uses
 * `convertSurface`, which stays inside meshio++'s C++ core and auto-extracts
 * the boundary skin of a volume mesh — confirmed against the live WASM on a
 * hand-built tetrahedron: `convert`ing to MED/CGNS/Exodus/XDMF and then
 * `convertSurface`-ing each back to STL all produced the same correct
 * 4-facet boundary (one per tet face). When `convertSurface` yields zero
 * facets — a quad-only boundary (the common case for hex meshes), where it
 * silently emits `solid endsolid` — this falls back to `readMesh` →
 * `extractSurface` → `convertCells(…, "simplexify")` → hand-built STL, the
 * same shape `convertFoamCaseToStlBoundary` uses. Trades away
 * format-native richness (regions, point/cell scalar data, multi-material
 * grouping) for a small, low-risk v1 — an explicit scope decision, not an
 * oversight; see AGENTS.md's "meshio++ integration" section.
 *
 * `sourceName`/`companions` are optional, additive parameters (every
 * pre-existing call site omitting them keeps today's exact behavior —
 * a synthetic `/in.<meshioFormat>` path, no companions) — see
 * `stageMeshioSource`'s doc comment for why they exist and what they fix.
 */
export async function convertToStlBoundary(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<Uint8Array> {
  const m = await getMeshio();
  const { primaryPath, allPaths } = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
  const outPath = "/out.stl";
  try {
    // One read, shared by both paths below: the extent check needs the source
    // mesh, and the fallback path needs it anyway. `convertSurface` is a
    // SEPARATE parse, so this is one extra read on the native path — the price
    // of catching a boundary that silently lost part of the geometry.
    const sourceMesh = m.readMesh(primaryPath, meshioFormat);
    // 3MF declares its unit (meshio:length_unit, metres): scale the read
    // mesh to mm so every downstream path (extent guard, fallback
    // extraction) works in mm; the native convertSurface path re-reads
    // the file raw, so its STL soup is scaled at the return below.
    const unitFactor = meshioFormat === "3mf" ? meshioLengthUnitScaleMm(sourceMesh) : 1;
    if (unitFactor !== 1 && sourceMesh.points) {
      for (let i = 0; i < sourceMesh.points.length; i++) sourceMesh.points[i] *= unitFactor;
    }
    const sourceExtent = extentOf(sourceMesh.points, sourceMesh.dim);
    // A boundary surface is built from the mesh's OWN points — extraction
    // selects cells and linearizes them, it never moves a vertex — so its
    // extent must match the source's on every non-degenerate axis. Measured
    // across every committed meshio fixture, a correct extraction is exactly
    // 1.000 on all three axes; see meshioBoundary.ts for the defect that
    // motivated this, and why counts cannot catch it.
    const extentMismatches = (positions: ArrayLike<number>, dim: number) => {
      const got = extentOf(positions, dim);
      return sourceExtent && got ? boundaryExtentMismatches(sourceExtent, got) : [];
    };
    const assertCoversSource = (positions: ArrayLike<number>, dim: number) => {
      const mismatches = extentMismatches(positions, dim);
      if (mismatches.length) throw new Error(describeExtentMismatch(meshioFormat, mismatches));
    };
    // A shell-only source (no volume cell): see the in-place route below.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sourceCellTypes: string[] = (sourceMesh.cells as any[]).map((b) => b.type);
    const surfaceOnly = isSurfaceOnlyMesh(sourceCellTypes);
    // `convertSurface` drops quad faces: a wedge/pyramid/hex-plus-tet boundary must not use it.
    const quadFaces = hasQuadFaceVolumeCells(sourceCellTypes);
    let convertError: unknown;
    let converted: Uint8Array | undefined;
    try {
      if (!quadFaces) {
        m.convertSurface(primaryPath, outPath, { inFormat: meshioFormat, outFormat: "stl" });
        const bytes: Uint8Array = m.FS.readFile(outPath);
        if (parseStl(bytes).length > 0) converted = bytes;
      }
    } catch (err) {
      // Some format readers support a deck that the C++ surface converter
      // rejects (Nastran is one). A plain reader + surface extraction handles
      // those formats and the quad-only-boundary case below. Never continue
      // after a WASM abort; that module must be reset by the outer handler.
      if (isMeshioWasmAbort((err as Error)?.message ?? String(err))) throw err;
      convertError = err;
    }
    // Guard OUTSIDE the try above on purpose: a refusal here must not be
    // mistaken for the converter declining the deck and fall through to the
    // fallback, which would reintroduce the same wrong geometry.
    if (converted) {
      const soup = parseStl(converted);
      if (unitFactor !== 1) for (let i = 0; i < soup.length; i++) soup[i] *= unitFactor;
      // On a shell-only mesh the native converter can "succeed" with a fragment of the surface
      // (a Nastran CQUAD4/CTRIA3 deck came back as one facet, extent 2 of 6). Its cells already
      // are the surface, so discard the fragment and linearize them in place below.
      if (surfaceOnly && extentMismatches(soup, 3).length > 0) converted = undefined;
      else {
        assertCoversSource(soup, 3);
        return unitFactor !== 1 ? scaleStlSoup(converted, unitFactor) : converted;
      }
    }
    // `convertSurface` linearizes higher-order cells but does NOT split
    // multi-node boundary faces — a quad-only boundary yields zero facets.
    // Also use this path when the format's C++ surface reader is unsupported.
    // cad_json is the one format whose cells ARE the surface already (sampled
    // quads + 1-D edge lines): `extractSurface` is boundary extraction —
    // "faces of a volume, edges of a surface" — so on it the mesh would come
    // back as 384 free edges and the STL empty (probed live). Its cells are
    // linearized in place instead, and only the resulting triangle blocks are
    // emitted (the edge lines must not reach the STL fan-triangulator, which
    // refuses a 2-node block). A SHELL-ONLY source of any format (a Nastran deck of
    // CQUAD4/CTRIA3, probed: `extractSurface` returned the plate's 7 free edges and the import
    // was refused as "lost part of the geometry") takes the same in-place route.
    let boundary: MeshioMesh;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let blocks: any[];
    if (meshioFormat === "cad_json" || surfaceOnly) {
      boundary = m.convertCells(sourceMesh, "simplexify", true);
      assertCoversSource(boundary.points, boundary.dim);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      blocks = (boundary.cells as any[]).filter((b) => b.type === "triangle");
    } else {
      boundary = m.extractSurface(sourceMesh, false);
      assertCoversSource(boundary.points, boundary.dim);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      blocks = boundary.cells as any[];
      if (blocks.length > 0 && blocks.some((b) => b.type !== "triangle" || b.nodesPerCell !== 3)) {
        boundary = m.convertCells(boundary, "simplexify", true);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        blocks = boundary.cells as any[];
      }
    }
    const stl = boundaryTrianglesToAsciiStl(boundary.points, boundary.dim, blocks, "meshio import");
    if (stl) return stl;
    const detail = convertError ? ` (direct surface conversion also failed: ${(convertError as Error).message ?? String(convertError)})` : "";
    throw new Error(`meshio import error: the mesh produced an empty boundary — no faces to display.${detail}`);
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths, [outPath]);
  }
}

/**
 * Per-array facts about a source's point/cell data — what `readMeshioMetadata`
 * cannot supply.
 *
 * `readMetadata` (the cheap call that reads a file's *shape* without its heavy
 * arrays) returns names only. Component width lives on the full `Mesh`, so
 * knowing whether an array is a plain scalar requires `dataInfo`, which
 * requires a real `readMesh`. That is why this is a SEPARATE entry point rather
 * than a widening of `readMeshioMetadata`: `provider.ts` and `mcpTools.ts` both
 * call that one on every document open and depend on its cost.
 *
 * The payoff is a real UI wart. Today the colour-by-field picker offers every
 * declared array, and a multi-component one fails only *after* the click —
 * having read the whole file and run a full `readMesh` + `extractSurface` — so
 * the user sees the dropdown snap back to "None" with a message that names
 * three possible causes because the failure carried no discriminator. With
 * `numComponents` known up front, the entry is disabled with a stated reason.
 */
export interface MeshioProvenance {
  /** meshio++'s verdict: true when the file carries a provenance block it recognises. */
  recognised: boolean;
  /** The block's own lines (credit, source/target, notes, timestamp) — empty when unrecognised. */
  lines: string[];
}

/**
 * Reads a meshio source's provenance block, if it has one. **Never throws**
 * — the same supplementary-information contract as `readMeshioMetadata`/
 * `readMeshioDataInfo`: an unreadable file, or a format whose container has
 * no header slot for a block (MED/CGNS/XDMF/hmf/wkt — the measured no-op
 * half of the coverage split), yields `null` and the caller falls back to a
 * "no provenance" message. A block this codebase itself wrote (via
 * `exportViaMeshio`'s `source`+`notes`) comes back `recognised: true` with
 * its credit/source/target/note lines.
 */
export async function readMeshioProvenance(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioProvenance | null> {
  let m: MeshioApi;
  try {
    m = await getMeshio();
  } catch {
    return null;
  }
  let allPaths: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    const result = m.readProvenance(staged.primaryPath) as { lines: string[]; recognised: boolean };
    if (!result || result.recognised !== true) return null;
    return { recognised: true, lines: (result.lines ?? []).map(String) };
  } catch (err) {
    resetMeshioIfAbort(err);
    return null;
  } finally {
    unstageMeshioSource(m, allPaths);
  }
}
export interface MeshioDataArrayInfo {
  name: string;
  location: "point" | "cell";
  numComponents: number;
  /** Over FINITE values only — meshio++'s own convention. */
  min: number;
  max: number;
  numNan: number;
  /** False when a multi-block array disagrees with itself about width. */
  consistent: boolean;
}

/**
 * Reads per-array info for a meshio source. **Never throws** — the same
 * supplementary-information contract as `readMeshioMetadata`; an unreadable
 * file yields `[]` and the caller simply falls back to name-only behaviour.
 */
export async function readMeshioDataInfo(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioDataArrayInfo[]> {
  let m: MeshioApi;
  try {
    m = await getMeshio();
  } catch {
    return [];
  }
  let allPaths: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    const mesh = m.readMesh(staged.primaryPath, meshioFormat);
    const infos = m.dataInfo(mesh) as Array<Record<string, unknown>>;
    const out: MeshioDataArrayInfo[] = [];
    for (const info of infos) {
      const location = info.location === "point_data" ? "point" : info.location === "cell_data" ? "cell" : null;
      if (!location) continue; // field_data is not colourable — it is not per-entity
      out.push({
        name: String(info.name),
        location,
        numComponents: Number(info.numComponents ?? 1),
        min: Number(info.min ?? 0),
        max: Number(info.max ?? 0),
        numNan: Number(info.numNan ?? 0),
        consistent: info.inconsistentBlocks !== true,
      });
    }
    return out;
  } catch (err) {
    resetMeshioIfAbort(err);
    return [];
  } finally {
    unstageMeshioSource(m, allPaths);
  }
}

export interface SizeFieldSamplesResult {
  /** The point_data array the samples came from. */
  fieldName: string;
  /** Points in the source mesh (before downsampling/skips). */
  totalPoints: number;
  samples: Array<{ point: [number, number, number]; size: number }>;
}

/**
 * Reads a size-map file's samples for `MeshOptions.sizeField` (roadmap
 * "Size field from a previous solution"): the mesh's points paired with one
 * scalar `point_data` array (named, or the first scalar one in declaration
 * order). Downsamples by stride to the same 20 000-sample cap
 * `validateMeshOptions` enforces, and drops non-finite/non-positive sizes
 * (counted in the caller's warning via `totalPoints` vs `samples.length`).
 * Throws a plain message naming the problem; aborts reset the singleton via
 * `wrapMeshioFault` like every other entry point here.
 */
export async function readSizeFieldSamples(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  fieldName?: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<SizeFieldSamplesResult> {
  const m = await getMeshio();
  const { primaryPath, allPaths } = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
  try {
    const mesh = m.readMesh(primaryPath, meshioFormat);
    const dim = Number(mesh.dim ?? 3);
    const points = mesh.points as ArrayLike<number>;
    const totalPoints = Math.floor(points.length / dim);
    const pd = (mesh.point_data ?? {}) as Record<string, unknown>;
    const comps = (mesh.point_data_components ?? {}) as Record<string, unknown>;
    const candidates = Object.keys(pd).filter((name) => Number(comps[name] ?? 1) === 1);
    const chosen = fieldName ?? candidates[0];
    if (!chosen) {
      throw new Error(
        Object.keys(pd).length > 0
          ? `size-field file declares point data (${Object.keys(pd).join(", ")}) but none of it is scalar — a size map needs one scalar point_data array.`
          : "size-field file declares no point_data arrays — a size map needs one scalar point_data array (target element size per point)."
      );
    }
    if (!pd[chosen]) {
      throw new Error(`size-field file has no point_data array named "${chosen}" (declared: ${Object.keys(pd).join(", ") || "none"}).`);
    }
    const raw = numericArray(pd[chosen] as ArrayLike<number | bigint>);
    if (raw.length < totalPoints) {
      throw new Error(`size-field array "${chosen}" has ${raw.length} values for ${totalPoints} points.`);
    }
    const MAX = 20000;
    const stride = Math.max(1, Math.ceil(totalPoints / MAX));
    const samples: SizeFieldSamplesResult["samples"] = [];
    for (let i = 0; i < totalPoints; i += stride) {
      const size = Number(raw[i]);
      if (!Number.isFinite(size) || size <= 0) continue;
      samples.push({
        point: [Number(points[i * dim]), Number(points[i * dim + 1]), dim > 2 ? Number(points[i * dim + 2]) : 0],
        size,
      });
    }
    if (samples.length === 0) {
      throw new Error(`size-field array "${chosen}" carries no finite positive sizes.`);
    }
    return { fieldName: chosen, totalPoints, samples };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths);
  }
}

/** One declarative step in a {@link runMeshioOps} pipeline (the shared, WASM-free vocabulary in `meshioOps.ts`). */
export type MeshioOpSpec = import("./meshioOps").MeshioOpSpec;

export interface MeshioOpsResult {
  bytes: Uint8Array;
  /** One entry per requested step, in order — including the ones that did nothing. */
  steps: Array<{ op: string; applied: boolean; detail: string }>;
  warnings: string[];
}

/** What field adaptation did, reported next to the MMG report (facts, not a verdict). */
export interface AdaptReport {
  field: string;
  strength: number;
  /** Target edge length where the indicator is average or below, and the floor. */
  base: number;
  min: number;
  /** Smallest and largest per-vertex target size assigned. */
  sizeRange: [number, number];
  /** meshio++'s ZZ global error of the source field. */
  globalError: number;
  cellsBefore: number;
  cellsAfter: number;
  /** ∑ field·volume on both meshes; `relError` is what `conservativeInterpolate` lost. */
  conservation: { source: number; target: number; relError: number };
}

/** MMG writes a new, region-bearing MED mesh. Never overwrites the source,
 * converts unsupported cells, or claims an optim-only quality improvement.
 * With `options.adaptField` the target sizes come from that point field's ZZ
 * error indicator (linear tetrahedra) and the field is carried onto the new
 * mesh with `conservativeInterpolate`. */
export async function remeshMesh(
  extensionPath: string, sourceBytes: Uint8Array, meshioFormat: string,
  options: MmgOptions = {}, sourceName?: string, companions?: readonly MeshioCompanion[]
) {
  const m = await getMeshio();
  const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
  const outPath = "/mmg.med";
  try {
    const mesh = m.readMesh(staged.primaryPath, meshioFormat);
    const bridge = prepareMmgMesh(mesh);
    let adapt: { field: string; strength: number; base: number; min: number; sizeRange: [number, number]; globalError: number; sourceIntegral: number; tets: Int32Array; values: Float64Array } | undefined;
    if (options.adaptField) {
      const field = options.adaptField;
      const raw = mesh.point_data?.[field];
      const np = mesh.points.length / mesh.dim;
      if (!raw) throw new Error(`adaptField "${field}" is not a point_data array of this mesh (available: ${Object.keys(mesh.point_data ?? {}).join(", ") || "none"})`);
      if ((mesh.point_data_components?.[field] ?? 1) !== 1 || raw.length !== np) throw new Error(`adaptField "${field}" must be a scalar point_data array`);
      if (bridge.input.tetrahedra.length === 0) throw new Error("adaptField needs a tetrahedral mesh");
      const estimate = m.estimateError(mesh, field, "zz", "none");
      const blocks = estimate.mesh.cell_data?.["error:zz"] as unknown as ArrayLike<number>[] | undefined;
      if (!blocks) throw new Error("meshio++ returned no error indicator");
      const indicator: number[] = [];
      mesh.cells.forEach((block: { type: string }, i: number) => {
        if (block.type !== "tetra") return;
        for (let k = 0; k < blocks[i].length; k++) indicator.push(Number(blocks[i][k]));
      });
      const zero = Int32Array.from(bridge.input.tetrahedra, (v) => v - 1);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < bridge.input.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], bridge.input.positions[i]); hi[i % 3] = Math.max(hi[i % 3], bridge.input.positions[i]); }
      const diagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
      const base = options.hmax ?? 0.3 * diagonal;
      const min = Math.min(options.hmin ?? 0.02 * diagonal, base);
      const strength = options.adaptStrength ?? ADAPT_DEFAULT_STRENGTH;
      const map = sizeMapFromIndicator({ positions: bridge.input.positions, tetrahedra: zero, indicator, base, min, strength });
      bridge.input.vertexSizes = map.sizes;
      const values = Float64Array.from(raw as ArrayLike<number>);
      adapt = { field, strength, base, min, sizeRange: map.range, globalError: estimate.globalError,
        sourceIntegral: lumpedIntegral(bridge.input.positions, zero, values), tets: zero, values };
      // prepareMmgMesh's generic "data was dropped" line would contradict the field carried over below.
      for (let i = bridge.warnings.length - 1; i >= 0; i--) if (/^Point\/cell\/field data was dropped/.test(bridge.warnings[i])) bridge.warnings.splice(i, 1);
      bridge.warnings.push(`Adapting to "${field}": other point/cell/field data is dropped; only "${field}" is carried over.`);
    }
    const output = await remeshMmg(extensionPath, bridge.input, options);
    const result = harvestMmgMesh(output, bridge);
    let adaptReport: AdaptReport | undefined;
    if (adapt) {
      // Tetrahedra only on both sides: boundary triangles / lines / vertices in the same mesh would
      // otherwise take part in the overlap-measure weighting and the transfer would not conserve
      // the volume integral (measured 2.6 % off on a Gmsh mesh that still carried its skin).
      const bare = { regions: [], cell_data: {}, cell_data_components: {}, field_data: {}, field_data_components: {}, point_data_components: {} };
      const source = { ...mesh, ...bare, cells: mesh.cells.filter((b: { type: string }) => b.type === "tetra"), point_data: { [adapt.field]: adapt.values } };
      const targetTetsOnly = { ...result, ...bare, cells: result.cells.filter((b: { type: string }) => b.type === "tetra"), point_data: {} };
      const transferred = m.conservativeInterpolate(source, targetTetsOnly, [adapt.field]);
      const carried = transferred.point_data?.[adapt.field] as Float64Array | undefined;
      if (!carried) throw new Error("conservativeInterpolate returned no point data for the adapted field");
      result.point_data = { [adapt.field]: carried };
      const targetTets = Int32Array.from(output.tetrahedra, (v) => v - 1);
      const target = lumpedIntegral(output.positions, targetTets, carried);
      adaptReport = {
        field: adapt.field, strength: adapt.strength, base: adapt.base, min: adapt.min, sizeRange: adapt.sizeRange,
        globalError: adapt.globalError, cellsBefore: adapt.tets.length / 4, cellsAfter: output.tetrahedra.length / 4,
        conservation: { source: adapt.sourceIntegral, target, relError: Math.abs(target - adapt.sourceIntegral) / (Math.abs(adapt.sourceIntegral) || 1) },
      };
    }
    m.writeMesh(outPath, result);
    return { bytes: m.FS.readFile(outPath) as Uint8Array, report: output.report, ...(adaptReport ? { adapt: adaptReport } : {}),
      regionNames: (result.regions ?? []).map(r => r.name), warnings: [...bridge.warnings,
        ...(output.report.lowFailure ? ["MMG returned LOWFAILURE: the output is usable but remeshing did not fully converge."] : [])] };
  } catch (error) { throw wrapMeshioFault(error); }
  finally { unstageMeshioSource(m, staged.allPaths, [outPath]); }
}

/**
 * Runs a declarative list of meshio++ mesh operations over a source file and
 * writes the result.
 *
 * **One entry point for the whole family, not one per operation** — the same
 * shape `run_parametric_script` established: a declarative document, a single
 * call, and a per-step report so a caller can see which steps actually did
 * something. A step that fails is recorded and skipped rather than aborting
 * the pipeline, matching this codebase's standing graceful-degradation rule
 * for op replay.
 *
 * **Built over the per-op functions, not meshio++'s own `runPipeline`.** That
 * one takes an undocumented settings object (it rejects the obvious `mesh`
 * key), so driving it would mean reverse-engineering a schema for no gain;
 * the per-op calls are simple positional functions whose shapes are verified.
 *
 * Throws (via `wrapMeshioFault`) rather than degrading: unlike the read-side
 * diagnostics in this file, this one PRODUCES a file, and silently writing an
 * unmodified mesh would be worse than an error.
 */
export async function runMeshioOps(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  ops: readonly MeshioOpSpec[],
  outExtension: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioOpsResult> {
  const m = await getMeshio();
  const outPath = `/ops.${outExtension}`;
  let allPaths: string[] = [];
  const steps: MeshioOpsResult["steps"] = [];
  const warnings: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    let mesh = m.readMesh(staged.primaryPath, meshioFormat);

    for (const spec of ops) {
      try {
        switch (spec.op) {
          case "clean": {
            const r = m.clean(mesh);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `welded ${r.pointsWelded}, dropped ${r.cellsDroppedDegenerate} degenerate / ${r.cellsDroppedDuplicate} duplicate` });
            break;
          }
          case "decimate": {
            const r = m.decimate(mesh, spec.ratio ?? 0.5);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `removed ${r.facesRemoved} faces, ${r.pointsRemoved} points` });
            break;
          }
          case "smooth": {
            const r = m.smooth(mesh, spec.method ?? "taubin", spec.iterations ?? 1);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `moved ${r.numNodesMoved} nodes, max displacement ${r.maxDisplacement}` });
            break;
          }
          case "subdivide":
            mesh = m.subdivide(mesh, false);
            steps.push({ op: spec.op, applied: true, detail: "subdivided once" });
            break;
          case "refine":
            mesh = m.refine(mesh, spec.levels ?? 1, false);
            steps.push({ op: spec.op, applied: true, detail: `refined ${spec.levels ?? 1} level(s)` });
            break;
          case "agglomerate":
            mesh = m.agglomerate(mesh, spec.targetGroupSize);
            steps.push({ op: spec.op, applied: true, detail: "agglomerated" });
            break;
          case "convertCells":
            mesh = m.convertCells(mesh, spec.mode ?? "simplexify", false);
            steps.push({ op: spec.op, applied: true, detail: `mode ${spec.mode ?? "simplexify"}` });
            break;
          case "tetToPoly": {
            // meshio++ 18.0: the median dual — one polyhedron per vertex. Only
            // polyhedron-capable writers (vtu, ensight, cgns, med, openfoam)
            // accept the result; the others fail the write by name.
            const r = m.tetToPoly(mesh, undefined, true);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.vertexMap.length} dual cells, ${r.numNewPoints} new points, ${r.numBoundaryFaces} boundary faces` });
            break;
          }
          case "polyToTet": {
            const r = m.polyToTet(mesh, false, true);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numExactTets} exact tets, ${r.numFannedCells} cells fanned` });
            break;
          }
          case "optimizeVolume": {
            // meshio++ refuses a tet mesh that also carries lower-dimension blocks
            // (their nodes would dangle), so the boundary blocks are dropped first.
            const cells = mesh.cells as Array<{ type: string }>;
            const tets = cells.filter((b) => b.type === "tetra");
            if (tets.length === 0) throw new Error("optimizeVolume needs a linear tetrahedral mesh (no tetra block found)");
            const dropped = cells.length - tets.length;
            const r = m.optimizeVolume(
              { ...mesh, cells: tets }, spec.iterations ?? 5, true, true, true, 0,
              (spec.objective as "worst" | "energy" | undefined) ?? "worst", spec.maxRingSize ?? 7
            );
            mesh = r.mesh;
            steps.push({
              op: spec.op, applied: true,
              detail: `min dihedral ${Number(r.minDihedralBefore).toFixed(2)}° → ${Number(r.minDihedralAfter).toFixed(2)}° (${r.numFlips} flips, ${r.numEdgeRemovals} edge removals, ${r.numVerticesMoved} moved)${dropped > 0 ? `; dropped ${dropped} non-tet block(s)` : ""}`,
            });
            break;
          }
          case "adaptVolume": {
            // meshio++ 20.1 adaptVolume is tet-only and refuses a mesh that also
            // carries boundary blocks, so they are dropped first — the same rule
            // as optimizeVolume. The boundary is rebuilt from the tets.
            const cells = mesh.cells as Array<{ type: string }>;
            const tets = cells.filter((b) => b.type === "tetra");
            if (tets.length === 0) throw new Error("adaptVolume needs a linear tetrahedral mesh (no tetra block found)");
            const dropped = cells.length - tets.length;
            const o: Record<string, unknown> = {};
            for (const key of [
              "hmin", "hmax", "hausd", "hausdRelative", "sizeArray", "curvatureSizing", "featureAngle", "cornerAngle",
              "maxNormalDeviation", "preserveBoundary", "preserveFeatures", "qualityMetric", "qualityMin", "maxIterations",
              "targetMinDihedral", "collapse", "split", "swap", "smooth", "boundarySizing",
            ] as const) {
              if (spec[key] !== undefined) o[key] = spec[key];
            }
            if (spec.gradation !== undefined) o.hgrad = spec.gradation;
            const r = m.adaptVolume({ ...mesh, cells: tets }, o);
            mesh = r.mesh;
            const rejected =
              r.numRejectedByLink + r.numRejectedByInversion + r.numRejectedByQuality + r.numRejectedByLength +
              r.numRejectedByClass + r.numRejectedByHausdorff + r.numRejectedByNormal;
            steps.push({
              op: spec.op, applied: true,
              detail: `tets ${r.numTetsBefore} → ${r.numTetsAfter}, points ${r.numPointsBefore} → ${r.numPointsAfter}, ` +
                `min dihedral ${Number(r.minDihedralBefore).toFixed(2)}° → ${Number(r.minDihedralAfter).toFixed(2)}°, ` +
                `mean quality ${Number(r.meanQualityBefore).toFixed(3)} → ${Number(r.meanQualityAfter).toFixed(3)}, ` +
                `boundary moved ≤ ${Number(r.maxBoundaryDeviation).toPrecision(4)} (hausd ${Number(r.hausd).toPrecision(4)}), ` +
                `${rejected} rejected edit(s), ${r.iterations} iteration(s)` +
                `${dropped > 0 ? `; dropped ${dropped} non-tet block(s)` : ""}`,
            });
            for (const w of r.warnings) warnings.push(`adaptVolume: ${w}`);
            break;
          }
          case "adapt": {
            const o: Record<string, number> = {};
            if (spec.hsiz !== undefined) o.hsiz = spec.hsiz;
            if (spec.hausd !== undefined) o.hausd = spec.hausd;
            const r = m.adapt(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.report.library}: ${r.report.numElementsIn} → ${r.report.numElementsOut} elements, min quality ${Number(r.report.quality.min).toFixed(3)}` });
            for (const w of r.report.warnings) warnings.push(`adapt: ${w}`);
            break;
          }
          case "discretizeLevelset": {
            if (!spec.levelSet) throw new Error("discretizeLevelset needs the name of a point-data array (levelSet)");
            const o: Record<string, unknown> = { levelSet: spec.levelSet, isovalue: spec.isovalue ?? 0 };
            if (spec.hausd !== undefined) o.hausd = spec.hausd;
            const r = m.discretizeLevelset(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.report.library}: ${r.report.numElementsIn} → ${r.report.numElementsOut} elements at ${spec.levelSet} = ${spec.isovalue ?? 0}` });
            for (const w of r.report.warnings) warnings.push(`discretizeLevelset: ${w}`);
            break;
          }
          case "untangle": {
            const o: Record<string, unknown> = {};
            if (spec.fixBoundary !== undefined) o.fixBoundary = spec.fixBoundary;
            if (spec.iterations !== undefined) o.maxSweeps = spec.iterations;
            const r = m.untangle(mesh, o);
            mesh = r.mesh;
            steps.push({
              op: spec.op, applied: true,
              detail: `inverted cells ${r.numInvertedBefore} → ${r.numInvertedAfter}, min quality ${Number(r.minQualityBefore).toFixed(3)} → ${Number(r.minQualityAfter).toFixed(3)} (${r.sweeps} sweep(s), ${r.moves} move(s))`,
            });
            if (r.numInvertedAfter > 0) warnings.push(`untangle: ${r.numInvertedAfter} inverted cell(s) remain.`);
            break;
          }
          case "prepareMetric": {
            if (!spec.arrays?.length) throw new Error("prepareMetric needs the names of the metric point-data arrays (arrays)");
            const o: Record<string, unknown> = { arrays: spec.arrays };
            for (const key of ["output", "targetVertices", "hmin", "hmax", "gradation"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = m.prepareMetric(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `metric "${spec.output ?? "metric"}": complexity ${Number(r.complexityBefore).toPrecision(5)} → ${Number(r.complexityAfter).toPrecision(5)}, ${r.numGraded} graded in ${r.sweeps} sweep(s)` });
            break;
          }
          case "morph": {
            if (!spec.array) throw new Error("morph needs the name of the point-data displacement array (array)");
            const o: Record<string, unknown> = { array: spec.array };
            for (const key of ["fixBoundary", "steps", "stiffening", "allowInverted"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = m.morph(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numConstrained} constrained / ${r.numFree} free points, max displacement ${Number(r.maxDisplacement).toPrecision(4)}, ${r.numInverted} inverted cell(s), ${r.iterations} iteration(s)${r.converged ? "" : " (not converged)"}` });
            if (!r.converged) warnings.push("morph: the interior solve did not converge.");
            break;
          }
          case "convexHull": {
            const r = m.convexHull(mesh, spec.dimension === undefined ? undefined : { dimension: spec.dimension });
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.dimension}-D hull: ${r.numVertices} vertices, ${r.numFacets} facets, ${r.dimension === 3 ? `area ${Number(r.area).toPrecision(6)}, volume ${Number(r.volume).toPrecision(6)}` : `area ${Number(r.area).toPrecision(6)}, perimeter ${Number(r.perimeter).toPrecision(6)}`}` });
            break;
          }
          case "delaunay2d": {
            const o: Record<string, unknown> = {};
            for (const key of ["maxSize", "minAngle", "alpha", "constraints", "maxPoints"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = Object.keys(o).length > 0 ? m.delaunay2d(mesh, o) : m.delaunay2d(mesh);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numTriangles} triangles, ${r.numBoundary} boundary points, ${r.numDuplicates} duplicate point(s) left out${r.numAdded ? `, ${r.numAdded} added` : ""}${r.numConstraintEdges ? `, ${r.numConstraintEdges} constraint edge(s)` : ""}` });
            if (r.numDuplicates > 0) warnings.push(`delaunay2d: ${r.numDuplicates} point(s) coincide in x, y with an earlier one and are in no triangle.`);
            for (const w of r.warnings ?? []) warnings.push(`delaunay2d: ${w}`);
            break;
          }
          case "delaunay3d": {
            const o: Record<string, unknown> = {};
            if (spec.alpha !== undefined) o.alpha = spec.alpha;
            const r = Object.keys(o).length > 0 ? m.delaunay3d(mesh, o) : m.delaunay3d(mesh);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numTetrahedra} tetrahedra, ${r.numHullFacets} hull facet(s), volume ${Number(r.volume).toPrecision(6)}` });
            if (r.numDuplicates > 0) warnings.push(`delaunay3d: ${r.numDuplicates} duplicate point(s) left out.`);
            for (const w of r.warnings ?? []) warnings.push(`delaunay3d: ${w}`);
            break;
          }
          case "adaptSurface": {
            const o: Record<string, unknown> = {};
            for (const key of ["hmin", "hmax", "hgrad", "hausd", "hausdRelative", "sizeArray", "sizing", "minAngle", "featureAngle", "cornerAngle", "maxNormalDeviation", "preserveBoundary", "preserveFeatures", "maxIterations", "collapse", "split", "swap", "smooth"] as const) {
              if (spec[key] !== undefined) o[key] = spec[key];
            }
            const r = m.adaptSurface(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numTrianglesBefore} → ${r.numTrianglesAfter} triangles, min angle ${Number(r.minAngleBefore).toFixed(1)}° → ${Number(r.minAngleAfter).toFixed(1)}°, max deviation ${Number(r.maxDeviation).toExponential(2)}` });
            for (const w of r.warnings ?? []) warnings.push(`adaptSurface: ${w}`);
            break;
          }
          case "convertCoordinates": {
            const o: Record<string, unknown> = {};
            for (const key of ["system", "axis", "origin", "arrays", "inverse"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = m.convertCoordinates(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${spec.system ?? "cylindrical"}${spec.inverse ? " → Cartesian" : ""}: ${r.numArrays} array(s) rewritten, ${r.numSingular} point(s) on the axis` });
            break;
          }
          case "estimateNormals": {
            const o: Record<string, unknown> = {};
            if (spec.neighbours !== undefined) o.k = spec.neighbours;
            if (spec.orientation !== undefined) o.orientation = spec.orientation;
            const r = m.estimateNormals(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numComponents} orientation component(s), ${r.numDegenerate} degenerate neighbourhood(s)` });
            if (r.numDegenerate > 0) warnings.push(`estimateNormals: ${r.numDegenerate} point(s) have no fitted plane and carry NaN normals.`);
            break;
          }
          case "reconstructSurface": {
            const o: Record<string, unknown> = {};
            for (const key of ["k", "cellSize", "maxDistance"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = m.reconstructSurface(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numTriangles} triangles from ${r.numSamples} samples (cell ${Number(r.cellSize).toPrecision(4)}, reach ${Number(r.maxDistance).toPrecision(4)}), ${r.numComponents} component(s), ${r.numUndefined} undefined lattice node(s)${r.estimatedNormals ? ", normals estimated" : ""}` });
            break;
          }
          case "geodesicDistance": {
            if (spec.sources === undefined && !spec.sourceRegion) throw new Error("geodesicDistance needs source point ids (sources) or a point region (sourceRegion)");
            const o: Record<string, unknown> = {};
            if (spec.sourceRegion) o.sourceRegion = spec.sourceRegion;
            const r = m.geodesicDistance(mesh, spec.sources ?? [], o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numSources} source(s), max distance ${Number(r.maxDistance).toPrecision(6)} → point data "geodesic:distance"${r.numUnreached > 0 ? `, ${r.numUnreached} unreached` : ""}` });
            if (!r.converged) warnings.push("geodesicDistance: a solve did not converge.");
            if (r.numUnreached > 0) warnings.push(`geodesicDistance: ${r.numUnreached} point(s) are in no triangle or in a piece with no source (NaN).`);
            break;
          }
          case "parameterize": {
            const o: Record<string, unknown> = {};
            for (const key of ["padding", "maxDepth", "maxStretch"] as const) if (spec[key] !== undefined) o[key] = spec[key];
            const r = m.parameterize(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.numCharts} chart(s), ${r.numFlipped} flipped triangle(s), stretch ${Number(r.stretch).toPrecision(4)}, packing ${(100 * Number(r.packingEfficiency)).toFixed(1)} % → point data "uv"` });
            if (r.numFlipped > 0) warnings.push(`parameterize: ${r.numFlipped} triangle(s) are flipped in UV space.`);
            break;
          }
          case "laplacianEigenmodes": {
            const o: Record<string, unknown> = {};
            if (spec.numModes !== undefined) o.numModes = spec.numModes;
            const r = m.laplacianEigenmodes(mesh, o);
            mesh = r.mesh;
            steps.push({ op: spec.op, applied: true, detail: `${r.eigenvalues.length} mode(s), eigenvalues ${r.eigenvalues.slice(0, 6).map((e: number) => Number(e).toPrecision(4)).join(", ")}${r.eigenvalues.length > 6 ? ", …" : ""} → point data "laplacian:modes"` });
            if (!r.converged) warnings.push(`laplacianEigenmodes: not converged (max residual ${Number(r.maxResidual).toExponential(2)}).`);
            break;
          }
          default: {
            // meshio++ 20 scan / surface-editing ops live in meshioScanOps.ts (pure over the module).
            const scan = SCAN_OP_IDS.has(String(spec.op)) ? applyScanOp(m, mesh, spec) : null;
            if (scan) {
              mesh = scan.mesh;
              steps.push({ op: spec.op, applied: true, detail: scan.detail });
              for (const w of scan.warnings) warnings.push(`${spec.op}: ${w}`);
              break;
            }
            steps.push({ op: String(spec.op), applied: false, detail: "unknown operation — skipped" });
            warnings.push(`Unknown operation "${String(spec.op)}" was skipped.`);
          }
        }
      } catch (err) {
        // A step that cannot run is reported and skipped, never silent.
        const detail = (err as Error)?.message ?? String(err);
        steps.push({ op: spec.op, applied: false, detail });
        warnings.push(`Operation "${spec.op}" was skipped: ${detail}`);
      }
    }

    m.writeMesh(outPath, mesh);
    return { bytes: m.FS.readFile(outPath), steps, warnings };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths, [outPath]);
  }
}

/**
 * Decimation target for the `autoDecimate` opt-in (`check_mesh_health`/
 * `promote_mesh_to_brep`, Tier 1 item "Auto-decimate under
 * MAX_HEALABLE_TRIANGLES") — deliberately ~2% of the ceiling, not just under
 * it. Measured against the live pipeline: the per-triangle sewing cost
 * scales steeply (one OCCT face per triangle plus a `Sewing.Perform` over
 * all of them) — 1k triangles checks in ~16s, while 5k already hangs past
 * the kernel worker's 300s watchdog, so a target merely under the ceiling
 * would still be unusable (live: an mmgs-coarsened 1.8k-triangle sphere
 * sews in ~7 s, 12k in ~49 s, 46k in ~186 s). The backend is mmgs with a
 * bisected Hausdorff bound (`mmgCoarsen.ts`). The opt-in reports the counts
 * and the bound actually applied and warns that the result describes the
 * coarsened mesh — a coarse-but-honest answer beats a refusal.
 * Lives here (not in `meshHeal.ts`, where the ceiling itself lives) because
 * BOTH consumers — `mcpTools.ts` and `provider.ts` — must import it as a
 * value, and `meshHeal.ts`'s own module graph pulls in OCCT (bundled, not
 * external: importing it from `provider.ts` would drag the whole kernel
 * into the extension-host bundle the worker architecture exists to avoid).
 * `meshHeal.ts` documents the pairing from its side.
 */
export const AUTO_DECIMATE_TARGET_TRIANGLES = 1_000;

/** The `decimated` report block for a coarsening result (shared by `mcpTools.ts` and `provider.ts`). */
export function decimatedInfo(result: CoarsenStlResult, fromTriangles: number): DecimatedInfo {
  return {
    fromTriangles: result.fromTriangles || fromTriangles,
    toTriangles: result.toTriangles,
    ratio: result.toTriangles / (result.fromTriangles || fromTriangles),
    method: result.method,
    hausd: result.hausd,
    hausdFraction: result.hausdFraction,
    volumeDeltaPct: result.volumeDeltaPct,
  };
}

/** One-sentence statement of the resampling applied, for the `warnings` of both tools. */
export function decimatedSentence(info: DecimatedInfo): string {
  const drift = info.volumeDeltaPct == null ? "" : `, volume ${info.volumeDeltaPct >= 0 ? "+" : ""}${info.volumeDeltaPct.toFixed(2)}% vs the raw mesh`;
  return `${info.fromTriangles} → ${info.toTriangles} triangles (mmgs, Hausdorff bound ${info.hausd.toPrecision(3)} = ${(info.hausdFraction * 100).toPrecision(3)}% of the bounding-box diagonal${drift})`;
}

/**
 * Whether an error is `meshHeal.ts`'s over-ceiling refusal (as opposed to a
 * corrupt file, an unparseable format, …). The `autoDecimate` call sites use
 * this to decide whether decimation applies at all — decimation is only a
 * sound answer to size, never to malformation. Pure string match on the
 * message `assertHealableSize` throws; `mcpTools.test.ts` pins the pairing
 * (a ceiling error decimates, any other error rethrows).
 */
export function isHealableSizeError(err: unknown): boolean {
  return err instanceof Error && /triangle ceiling/.test(err.message);
}

/**
 * Funnels any host-parseable mesh format into STL bytes plus a triangle count,
 * for the `autoDecimate` opt-in — STL passes through untouched (no pointless
 * re-serialization); every other format goes through the same shared
 * parse+weld+serialize path the repair/drawing consumers use. The resampling
 * itself happens in `coarsenStlBoundary` (mmgs).
 */
export function stlBytesForHeal(
  bytes: Uint8Array,
  format: MeshParseFormat,
  external?: GltfExternalBuffers
): { stlBytes: Uint8Array; fromTriangles: number } {
  if (format === "stl") {
    const mesh = parseToWeldedMesh(bytes, "stl");
    return { stlBytes: bytes, fromTriangles: Math.floor(mesh.indices.length / 3) };
  }
  const mesh = parseToWeldedMesh(bytes, format, external);
  return { stlBytes: weldedMeshToStlBytes(mesh), fromTriangles: Math.floor(mesh.indices.length / 3) };
}

export interface MeshioRegionSummary {  name: string;
  /** `"point"` | `"cell"` | `"side"` — see `@meshioplusplus/wasm`'s `Region.kind`. */
  kind: string;
  numEntries: number;
}

export interface MeshioMetadataSummary {
  regions: MeshioRegionSummary[];
  pointDataNames: string[];
  cellDataNames: string[];
  fieldDataNames: string[];
}

/**
 * Formats whose native, header-only `readMetadata()` path (added upstream in
 * v11.3.0) under-reports what the file declares. The 16.7.0 audit compared
 * every import format; the three affected formats were rechecked at 16.16.0
 * against full `readMesh()` results with region- and data-bearing fixtures. MED reports no regions and no
 * integer cell arrays (`two-material-tets.med`'s `MaterialA`/`MaterialB` and
 * `cell_tags` vanish); CGNS and GiD report no data arrays at all. Every other
 * import format either agreed or already fell back to a full read. For these
 * three the summary comes from a full read instead — the same read the colour-
 * field and region→Parts paths already pay. Remove a format once upstream's
 * cheap scan agrees with the full read (`npm run compat`'s MED row pins it).
 */
const LOSSY_METADATA_FORMATS: ReadonlySet<string> = new Set(["med", "cgns", "gid"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function summaryFromFullRead(mesh: any) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    regions: (mesh.regions ?? []).map((r: any) => ({ name: r.name, kind: r.kind, numEntries: r.entries?.length ?? 0 })),
    pointDataNames: Object.keys(mesh.point_data ?? {}),
    cellDataNames: Object.keys(mesh.cell_data ?? {}),
    fieldDataNames: Object.keys(mesh.field_data ?? {}),
  };
}

/**
 * Cheap, read-only visibility into what a meshio-only source file ACTUALLY
 * declares — region names (gmsh physical groups, Abaqus NSET/ELSET/SURFACE,
 * Exodus blocks/sets, MED families, Kratos SubModelParts) and named point/
 * cell/field data arrays — via `readMetadata()`, which `@meshioplusplus/wasm`
 * documents as loading a file's *shape* without its heavy geometry/data
 * arrays. **Deliberately informational only, not (yet) wired into the import
 * pipeline**: `convertToStlBoundary()` above still funnels every meshio-only
 * import through a plain STL boundary conversion with none of this attached
 * — see AGENTS.md's "meshio++ integration" section for the design. Region
 * names now auto-create real Parts on import (`convertToStlBoundaryWithRegions`
 * + `meshioRegionParts.ts`, correlated through `extractSurface(mesh, true)`'s
 * `cell_data["surface:parent_cell"]` provenance array). Never throws: a malformed or
 * genuinely unreadable file degrades to every field empty, since this is
 * pure supplementary information and must never block or fail an import
 * `convertToStlBoundary` might otherwise handle fine.
 *
 * `sourceName`/`companions` are the same optional, additive pair every
 * other entry point in this file now takes — see `stageMeshioSource`.
 */
export async function readMeshioMetadata(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioMetadataSummary> {
  const empty: MeshioMetadataSummary = { regions: [], pointDataNames: [], cellDataNames: [], fieldDataNames: [] };
  try {
    const m = await getMeshio();
    const { primaryPath, allPaths } = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const meta = LOSSY_METADATA_FORMATS.has(meshioFormat)
        ? summaryFromFullRead(m.readMesh(primaryPath, meshioFormat))
        : (m.readMetadata(primaryPath, meshioFormat) as any);
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        regions: (meta.regions ?? []).map((r: any) => ({ name: r.name, kind: r.kind, numEntries: r.numEntries })),
        pointDataNames: meta.pointDataNames ?? [],
        cellDataNames: meta.cellDataNames ?? [],
        fieldDataNames: meta.fieldDataNames ?? [],
      };
    } finally {
      unstageMeshioSource(m, allPaths);
    }
  } catch (err) {
    resetMeshioIfAbort(err);
    return empty;
  }
}

export interface MeshioRegionAssignment {
  /** Names of every `kind: "cell"` region that correlated to ≥1 boundary triangle. */
  regionNames: string[];
  /** One entry per triangle in the STL bytes returned alongside this (same
   * order), an index into {@link regionNames}, or `-1` if that triangle's
   * parent cell isn't covered by any `kind: "cell"` region. */
  triangleRegion: Int32Array;
}

export interface MeshioBoundaryResult {
  stlBytes: Uint8Array;
  /** Present only when the source declares ≥1 `kind: "cell"` region AND the
   * extracted boundary is pure triangles/quads (see
   * {@link convertToStlBoundaryWithRegions}'s doc comment for the full gate). */
  regions?: MeshioRegionAssignment;
}

/**
 * Like {@link convertToStlBoundary}, but additionally correlates the file's
 * declared `kind: "cell"` regions to the boundary triangles it returns — the
 * mechanism the roadmap's "auto-converting regions into Parts" item
 * identified but left unshipped, now verified against the live WASM (not
 * just a synthetic mesh): `readMesh()` a full `Mesh` (not the cheap
 * `readMetadata()`), `extractSurface(mesh, recordParentIds=true)`, and
 * read `cell_data["surface:parent_cell"]` — confirmed via a real probe
 * against `examples/MED/two-material-tets.med` (this repo's own permanent
 * fixture) to give each boundary triangle the **global, block-major** index
 * of its original parent cell, exactly matching what `Region.entries` (for
 * `kind: "cell"`) indexes — so membership is a plain `Set.has()` test, no
 * block-offset bookkeeping needed.
 *
 * **Builds the STL directly from `extractSurface`'s own boundary mesh**
 * (its `points`/`cells`), NOT from `convertSurface`'s separate file-to-file
 * output — even though a probe on the same fixture showed the two produce
 * byte-identical triangle geometry/order (meshio++'s C++ core very likely
 * shares one boundary-extraction routine under both entry points), relying
 * on that incidental match across two independently-callable APIs is
 * exactly the risk AGENTS.md's "meshio++ integration" section already
 * flagged. Building STL bytes from the SAME mesh object the correlation was
 * computed against makes the geometry/region-index correspondence correct
 * by construction, not by assumption.
 *
 * Quad/hex boundaries use the verified simplexify step below, preserving
 * parent-cell provenance. Explicit physical triangle groups in mixed volume
 * meshes are correlated by exact facet coordinates first; only unassigned
 * facets fall back to parent-cell membership. The display still admits one
 * region per facet (overlapping cell memberships survive in the source mesh).
 * Fallback for: no `kind: "cell"` regions at all,
 * `readMesh`/`extractSurface` throwing, or the correlation coming back
 * empty. Never throws — errors degrade to the plain STL boundary, since a
 * failed region correlation must never block an import `convertToStlBoundary`
 * alone would otherwise handle fine.
 *
 * `sourceName`/`companions` are the same optional, additive pair every
 * other entry point in this file now takes — see `stageMeshioSource`.
 */
export async function convertToStlBoundaryWithRegions(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioBoundaryResult> {
  const fallback = async (): Promise<MeshioBoundaryResult> => ({
    stlBytes: await convertToStlBoundary(sourceBytes, meshioFormat, sourceName, companions),
  });
  try {
    const m = await getMeshio();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let mesh: any;
    const { primaryPath, allPaths } = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    try {
      mesh = m.readMesh(primaryPath, meshioFormat);
    } finally {
      unstageMeshioSource(m, allPaths);
    }
    if (meshioFormat === "3mf") {
      const f = meshioLengthUnitScaleMm(mesh);
      if (f !== 1 && mesh.points) for (let i = 0; i < mesh.points.length; i++) mesh.points[i] *= f;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cellRegions = ((mesh.regions ?? []) as any[]).filter((r) => r.kind === "cell");
    if (cellRegions.length === 0) return fallback();

    // **The triangle-only gate is now a triangulation step, not a bail-out.**
    // A hexahedral volume's boundary is quads, which is why this used to fall
    // back to the plain path and silently lose region→Parts correlation for
    // every hex/quad-boundary mesh. `convertCells(…, "simplexify", true)` splits
    // those into triangles AND — verified against the live WASM — preserves the
    // `surface:parent_cell` provenance array the correlation below depends on
    // (a hexahedron's `quadx6` boundary becomes `trianglex12` with the array
    // intact). Only run when something is actually non-triangular, so the
    // already-triangular path stays byte-for-byte what it was.
    let boundary = m.extractSurface(mesh, true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let blocks = boundary.cells as any[];
    if (blocks.length > 0 && blocks.some((b) => b.type !== "triangle" || b.nodesPerCell !== 3)) {
      try {
        boundary = m.convertCells(boundary, "simplexify", true);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        blocks = boundary.cells as any[];
      } catch (err) {
        resetMeshioIfAbort(err);
        return fallback();
      }
    }
    if (blocks.length === 0 || blocks.some((b) => b.type !== "triangle" || b.nodesPerCell !== 3)) return fallback();
    const rawParentBlocks: ArrayLike<number | bigint>[] | undefined = boundary.cell_data?.["surface:parent_cell"];
    if (!rawParentBlocks) return fallback();
    const parentCellBlocks = rawParentBlocks.map(numericArray);

    const regionSets = cellRegions.map((r) => ({
      name: r.name as string,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ids: new Set<number>(Array.from(r.entries as any as Iterable<number>)),
    }));
    const regionNames = regionSets.map((r) => r.name);
    const surfaceRegions = explicitTriangleRegions(mesh, regionSets);

    const pts: Float64Array = boundary.points;
    const dim: number = boundary.dim;
    const triangleRegion: number[] = [];
    const lines: string[] = ["solid meshio"];
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b];
      const parentIds = parentCellBlocks[b];
      const n: number = block.nodesPerCell;
      const triCount = block.data.length / n;
      for (let t = 0; t < triCount; t++) {
        const i0 = block.data[t * n], i1 = block.data[t * n + 1], i2 = block.data[t * n + 2];
        const v0: [number, number, number] = [pts[i0 * dim], pts[i0 * dim + 1], pts[i0 * dim + 2]];
        const v1: [number, number, number] = [pts[i1 * dim], pts[i1 * dim + 1], pts[i1 * dim + 2]];
        const v2: [number, number, number] = [pts[i2 * dim], pts[i2 * dim + 1], pts[i2 * dim + 2]];
        const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
        const wx = v2[0] - v0[0], wy = v2[1] - v0[1], wz = v2[2] - v0[2];
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        lines.push(
          `facet normal ${nx} ${ny} ${nz}`,
          "outer loop",
          `vertex ${v0[0]} ${v0[1]} ${v0[2]}`,
          `vertex ${v1[0]} ${v1[1]} ${v1[2]}`,
          `vertex ${v2[0]} ${v2[1]} ${v2[2]}`,
          "endloop",
          "endfacet"
        );

        const parentId = parentIds ? parentIds[t] : undefined;
        let regionIdx = surfaceRegions.get(triangleCoordinateKey(pts, dim, [i0, i1, i2])) ?? -1;
        if (regionIdx === -1 && parentId !== undefined) {
          for (let r = 0; r < regionSets.length; r++) {
            if (regionSets[r].ids.has(parentId)) { regionIdx = r; break; }
          }
        }
        triangleRegion.push(regionIdx);
      }
    }
    lines.push("endsolid meshio");
    if (!triangleRegion.some((r) => r !== -1)) return fallback(); // nothing actually resolved to a region
    return {
      stlBytes: Buffer.from(lines.join("\n"), "utf8"),
      regions: { regionNames, triangleRegion: Int32Array.from(triangleRegion) },
    };
  } catch (err) {
    resetMeshioIfAbort(err);
    return fallback();
  }
}

/**
 * Why a field could not be read, so the caller can say which thing went wrong.
 *
 * This used to be a bare `null` shared by "field not found", "not a plain
 * scalar", "boundary isn't pure triangles" and "the WASM aborted" — so
 * `provider.ts` reconstituted a three-way *guess* and showed it to the user as
 * a fact. The reason now travels with the failure.
 */
export type MeshioFieldFailureReason =
  | "not-found"
  | "not-scalar"
  | "boundary-not-triangles"
  | "no-finite-values"
  | "empty"
  | "kernel-fault";

export interface MeshioFieldFailure {
  reason: MeshioFieldFailureReason;
}

/** True when the result is a failure rather than values. */
export function isMeshioFieldFailure(r: MeshioFieldValues | MeshioFieldFailure): r is MeshioFieldFailure {
  return (r as MeshioFieldFailure).reason !== undefined;
}

/** A user-facing sentence for each reason — one cause, never a disjunction. */
export function describeMeshioFieldFailure(reason: MeshioFieldFailureReason, field: string): string {
  switch (reason) {
    case "not-found":
      return `Field "${field}" is not present in this file.`;
    case "not-scalar":
      return `Field "${field}" is not a plain scalar (it has multiple components per entity), so it cannot be mapped to a colour ramp.`;
    case "boundary-not-triangles":
      return `Colour-by-field needs a purely triangular boundary; this model's boundary contains other cell types.`;
    case "no-finite-values":
      return `Field "${field}" contains no finite values (all NaN or infinite).`;
    case "empty":
      return `Field "${field}" produced no values for this model's boundary.`;
    case "kernel-fault":
      return `Reading field "${field}" failed inside meshio++; the kernel has been reset — try again.`;
  }
}

export interface MeshioFieldValues {
  /** One value per triangle CORNER, in the SAME file order as
   * `convertToStlBoundaryWithRegions`'s STL bytes (one entry per vertex of
   * the non-indexed triangle soup) — ready to become a `THREE.js` vertex-
   * colour attribute with no further reordering. */
  values: Float32Array;
  min: number;
  max: number;
}

/**
 * Reads one named scalar field's VALUES (not just its name — see
 * `readMeshioMetadata` above for that) for the "colour by scalar field"
 * roadmap item, correlated onto the SAME boundary triangle soup
 * `convertToStlBoundaryWithRegions` produces (verified deterministic: the
 * same `readMesh` → `extractSurface` call sequence on the same bytes always
 * yields byte-identical boundary geometry/order). Returns `null` (never
 * throws) when the field doesn't exist, isn't a plain scalar (a
 * multi-component vector/tensor field isn't colour-mappable without a
 * component-selection UI this feature doesn't have), or the boundary isn't
 * pure triangles — same graceful-degradation convention as every other
 * meshio path in this codebase.
 *
 * **`kind: "point"` needs no correlation math at all — verified against the
 * live WASM, a genuinely surprising simplification.** `extractSurface`
 * already subsets AND reorders `point_data` to match its own output
 * `points` array: probed with a deliberately-interior point (excluded from
 * every boundary face) carrying a distinctive value, and `boundary.
 * point_data[field]` came back with that value correctly DROPPED and the
 * remaining values correctly re-indexed to the 4 real boundary points, not
 * just naively truncated to the first N. So `boundary.point_data[field]`
 * is read directly, then expanded from per-POINT to per-CORNER by indexing
 * through each triangle's own point indices (`block.data`).
 *
 * **`kind: "cell"` reuses the exact `cell_data["surface:parent_cell"]`
 * provenance array `convertToStlBoundaryWithRegions` already established**
 * for region correlation: the ORIGINAL mesh's `cell_data[field]` (one array
 * per original cell block) is flattened into one global, block-major array
 * — the same indexing convention `Region.entries` (`kind: "cell"`) already
 * uses — then each boundary triangle's parent-cell value is looked up and
 * broadcast to its 3 corners (a cell-data field is constant across a whole
 * original cell, hence across every boundary face descended from it).
 *
 * `sourceName`/`companions` are the same optional, additive pair every
 * other entry point in this file now takes — see `stageMeshioSource`.
 */
export async function readMeshioFieldValues(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  fieldName: string,
  kind: "point" | "cell",
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshioFieldValues | MeshioFieldFailure> {
  try {
    const m = await getMeshio();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let mesh: any;
    const { primaryPath, allPaths } = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    try {
      mesh = m.readMesh(primaryPath, meshioFormat);
    } finally {
      unstageMeshioSource(m, allPaths);
    }

    const boundary = m.extractSurface(mesh, true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blocks = boundary.cells as any[];
    if (blocks.length === 0 || blocks.some((b) => b.type !== "triangle" || b.nodesPerCell !== 3)) {
      return { reason: "boundary-not-triangles" };
    }

    const perCorner: number[] = [];
    if (kind === "point") {
      const rawArr: ArrayLike<number | bigint> | undefined = boundary.point_data?.[fieldName];
      if (!rawArr) return { reason: "not-found" };
      const arr = numericArray(rawArr);
      if ((boundary.point_data_components?.[fieldName] ?? 1) !== 1) return { reason: "not-scalar" };
      for (const block of blocks) {
        for (let i = 0; i < block.data.length; i++) perCorner.push(arr[block.data[i]]);
      }
    } else {
      const rawCellBlocks: ArrayLike<number | bigint>[] | undefined = mesh.cell_data?.[fieldName];
      const rawParentBlocks: ArrayLike<number | bigint>[] | undefined = boundary.cell_data?.["surface:parent_cell"];
      if (!rawCellBlocks || !rawParentBlocks) return { reason: "not-found" };
      const cellArrBlocks = rawCellBlocks.map(numericArray);
      const parentCellBlocks = rawParentBlocks.map(numericArray);
      if ((mesh.cell_data_components?.[fieldName] ?? 1) !== 1) return { reason: "not-scalar" };
      const flat: number[] = [];
      for (const blockArr of cellArrBlocks) for (let i = 0; i < blockArr.length; i++) flat.push(blockArr[i]);
      for (let b = 0; b < blocks.length; b++) {
        const n: number = blocks[b].nodesPerCell;
        const triCount = blocks[b].data.length / n;
        const parentIds = parentCellBlocks[b];
        for (let t = 0; t < triCount; t++) {
          const v = flat[parentIds[t]];
          perCorner.push(v, v, v);
        }
      }
    }
    if (perCorner.length === 0) return { reason: "empty" };
    // Over FINITE values only, matching meshio++'s own `dataInfo` convention.
    // A single NaN previously poisoned both bounds, which then made every
    // colour in the legend meaningless.
    let min = Infinity, max = -Infinity;
    for (const v of perCorner) { if (!Number.isFinite(v)) continue; if (v < min) min = v; if (v > max) max = v; }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { reason: "no-finite-values" };
    return { values: Float32Array.from(perCorner), min, max };
  } catch (err) {
    resetMeshioIfAbort(err);
    return { reason: "kernel-fault" };
  }
}

/**
 * Per-component surface diagnostics from meshio++, complementing the OCCT
 * sewing report `meshHeal.ts` already produces.
 *
 * **The genuinely new signal is `inconsistentPairCount`.** `meshTopology.ts`
 * keys every edge through `edgeKey(a, b)`, which SORTS the pair — so
 * orientation is discarded before counting and two adjacent triangles wound
 * oppositely still register as a clean manifold edge. Verified against a
 * hand-built tetrahedron with one face reversed: meshio reports
 * `inconsistentPairs: 3` while boundary and non-manifold edges are both 0,
 * i.e. geometry the existing analyzer calls perfectly clean.
 *
 * `boundaryEdgeCount`/`nonManifoldEdgeCount`/`degenerateTriangleCount`
 * deliberately overlap with fields `meshTopology.ts` already computes. That
 * overlap is the point: two independent implementations agreeing is a
 * cross-check (`cube.stl` → 0, `holed-cube.stl` → 3 from both), and a
 * disagreement is a finding rather than noise.
 *
 * **No MEMFS staging.** Unlike every other entry point in this file, this one
 * takes an already-parsed welded soup and hands meshio++ a `Mesh` built in JS.
 * Verified to work: these three functions accept a plain object literal, so
 * there is no file to write, no `readMesh` to run and no re-serialization —
 * and it can therefore run per connected component, matching
 * `MeshHealthReport`'s existing per-component shape.
 *
 * **Never throws**, per this file's convention for supplementary information
 * (`readMeshioMetadata`, `readMeshioFieldValues`): a component that meshio++
 * cannot analyze degrades to `null` rather than failing a `check_mesh_health`
 * that works today. Diagnostics about possibly-broken meshes are the input
 * class most likely to trip a WASM abort, so the catch still calls
 * `resetMeshioIfAbort` — leaving a corrupt singleton in place would silently
 * degrade every later meshio call in the window.
 */
export interface MeshioSurfaceAnalysis {
  boundaryEdgeCount: number;
  nonManifoldEdgeCount: number;
  /** Adjacent triangles wound in opposite directions — the signal `meshTopology.ts` cannot produce. */
  inconsistentPairCount: number;
  degenerateTriangleCount: number;
  watertight: boolean;
  /** meshio++'s own area, independent of `areaOfTriangles`. */
  area: number;
  /**
   * The oppositely-wound edges themselves, as pairs of WELDED-mesh vertex
   * indices (`featureEdges`' `feature:kind === 4`), capped at
   * `MAX_REPORTED_INCONSISTENT_EDGES`. `inconsistentPairCount` stays the true
   * total; `inconsistentEdgesTruncated` says when the list is shorter.
   */
  inconsistentEdges: Array<[number, number]>;
  /** Midpoint of each edge in `inconsistentEdges` (same order), in model coordinates. */
  inconsistentEdgePoints: Array<[number, number, number]>;
  inconsistentEdgesTruncated: boolean;
  /** Set when `featureEdges` and `surfaceWatertightCheck` disagreed about the inconsistent count; the edge-list count wins. */
  inconsistentDisagreement?: string;
  /** Cells whose orientation is flipped relative to the rest. */
  invertedCellCount: number;
  /**
   * Triangle-shape quality, folded through the SAME `summarizeQuality` the
   * FE-mesh panel uses, as **normalized minimum angle** (`min_angle / 60`):
   * 1.0 is equilateral, →0 is a sliver. That matches `summarizeQuality`'s
   * documented "1 is perfect, <= 0 is degenerate" convention and its [0,1]
   * bucketing exactly.
   *
   * NOT scaled-Jacobian, which the roadmap originally suggested: verified
   * against the live WASM that `quality:scaled_jacobian` — along with
   * `skewness`, `warpage` and both dihedral metrics — is **NaN for every
   * triangle cell**, because those apply to volume cells only. Since every
   * mesh this path analyzes is a surface, using it would have summarized
   * nothing at all. `aspect_ratio` does apply but is unbounded above and
   * inverted (1 = best, higher = worse), so it would clamp into
   * `summarizeQuality`'s last bucket rather than spreading.
   */
  quality: QualitySummary | null;
}

/** Cap on `MeshioSurfaceAnalysis.inconsistentEdges`; the true total stays in `inconsistentPairCount`. */
export const MAX_REPORTED_INCONSISTENT_EDGES = 200;

/** `featureEdges`' `feature:kind` code for an inconsistently wound edge. */
const FEATURE_KIND_INCONSISTENT = 4;

/**
 * Builds a meshio++ `Mesh` holding only `triangles`, with points compacted and
 * reindexed. `original[local]` is the welded-mesh vertex index of local point
 * `local`, so a result expressed in the compact space can be reported in the
 * space the rest of `check_mesh_health` uses.
 */
export function componentMesh(
  positions: Float32Array,
  indices: Uint32Array,
  triangles: readonly number[]
): { mesh: MeshioMesh; original: number[] } {
  const remap = new Map<number, number>();
  const original: number[] = [];
  const points: number[] = [];
  const data = new Int32Array(triangles.length * 3);
  let w = 0;
  for (const t of triangles) {
    for (let k = 0; k < 3; k++) {
      const src = indices[t * 3 + k];
      let mapped = remap.get(src);
      if (mapped === undefined) {
        mapped = remap.size;
        remap.set(src, mapped);
        original.push(src);
        points.push(positions[src * 3], positions[src * 3 + 1], positions[src * 3 + 2]);
      }
      data[w++] = mapped;
    }
  }
  return { mesh: { points: new Float64Array(points), dim: 3, cells: [{ type: "triangle", nodesPerCell: 3, data }] }, original };
}

/**
 * Pulls the inconsistently wound edges out of a `featureEdges` result. Pure
 * (no WASM) so the BigInt handling and index mapping are unit-testable:
 * meshio >= 11.2 hands integer cell data over as `BigInt64Array`, so the kind
 * code must be compared through `Number()`.
 */
export function inconsistentEdgesFromFeatureEdges(
  lines: { data: ArrayLike<number> } | undefined,
  kinds: ArrayLike<number | bigint> | undefined,
  original: readonly number[],
  positions: Float32Array,
  cap = MAX_REPORTED_INCONSISTENT_EDGES
): { edges: Array<[number, number]>; points: Array<[number, number, number]>; total: number } {
  const edges: Array<[number, number]> = [];
  const points: Array<[number, number, number]> = [];
  let total = 0;
  const n = lines ? Math.floor(lines.data.length / 2) : 0;
  for (let i = 0; i < n; i++) {
    if (Number(kinds?.[i]) !== FEATURE_KIND_INCONSISTENT) continue;
    total++;
    if (edges.length >= cap) continue;
    const a = original[lines!.data[i * 2]];
    const b = original[lines!.data[i * 2 + 1]];
    if (a === undefined || b === undefined) continue;
    edges.push([a, b]);
    points.push([
      (positions[a * 3] + positions[b * 3]) / 2,
      (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2,
      (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2,
    ]);
  }
  return { edges, points, total };
}

export async function analyzeMeshioSurfaces(
  positions: Float32Array,
  indices: Uint32Array,
  components: readonly (readonly number[])[]
): Promise<Array<MeshioSurfaceAnalysis | null>> {
  let m: MeshioApi;
  try {
    m = await getMeshio();
  } catch {
    return components.map(() => null);
  }

  return components.map((triangles) => {
    try {
      const { mesh, original } = componentMesh(positions, indices, triangles);
      const check = m.surfaceWatertightCheck(mesh);
      // Only the inconsistent class (angle 180 = no sharp-edge scan to pay for).
      const fe = m.featureEdges(mesh, 180, false, false, false, true);
      const found = inconsistentEdgesFromFeatureEdges(
        fe.mesh?.cells?.[0],
        fe.mesh?.cell_data?.["feature:kind"]?.[0],
        original,
        positions
      );
      // The edge list is the primary source; the older count is a cross-check,
      // and a disagreement is reported rather than silently resolved.
      const inconsistentPairCount = typeof fe.numInconsistent === "number" ? fe.numInconsistent : found.total;
      const disagreement =
        inconsistentPairCount !== check.inconsistentPairs
          ? `featureEdges found ${inconsistentPairCount} inconsistently wound edge(s) but surfaceWatertightCheck found ${check.inconsistentPairs}; the featureEdges count is reported.`
          : undefined;
      const stats = m.stats(mesh);
      // meshio++ reports NaN where a metric does not apply to a cell type, and
      // `summarizeQuality` compares with `<` and accumulates a mean — a single
      // NaN would poison the mean and land in bucket 0 via its clamp. Filter
      // first; an all-NaN array yields `null` rather than a fabricated summary.
      // (That guard is not theoretical: it is what caught scaled-Jacobian being
      // entirely NaN on triangles — see `quality`'s doc comment.)
      const raw: number[] = Array.from(m.attachQuality(mesh).cell_data?.["quality:min_angle"]?.[0] ?? []);
      const finite = raw.filter((v) => Number.isFinite(v)).map((deg) => deg / 60);
      return {
        boundaryEdgeCount: check.boundaryEdges,
        nonManifoldEdgeCount: check.nonManifoldEdges,
        inconsistentPairCount,
        inconsistentEdges: found.edges,
        inconsistentEdgePoints: found.points,
        inconsistentEdgesTruncated: found.total > found.edges.length,
        ...(disagreement ? { inconsistentDisagreement: disagreement } : {}),
        degenerateTriangleCount: check.degenerateTriangles,
        watertight: check.watertight,
        area: typeof stats.totalArea === "number" ? stats.totalArea : 0,
        invertedCellCount: typeof stats.numInverted === "number" ? stats.numInverted : 0,
        quality: finite.length > 0 ? summarizeQuality(finite) : null,
      };
    } catch (err) {
      resetMeshioIfAbort(err);
      return null;
    }
  });
}

/**
 * OpenFOAM polyMesh import — the one meshio format that is NOT a single file.
 * A `.foam` document is an (usually empty) marker file — the ParaView
 * convention — whose real mesh lives in sibling files
 * (`points`/`faces`/`owner`/`neighbour`/`boundary`) under
 * `<marker's parent>/constant/polyMesh/`. meshio++'s C++ reader resolves that
 * directory itself via `std::filesystem`, so unlike every other format in
 * this file (bytes-in → STL-out), the whole case must be staged into MEMFS at
 * the same relative layout before `convertSurface` can read it. This function
 * takes the MARKER'S REAL FILESYSTEM PATH (a plain string, so it crosses the
 * kernel-worker IPC boundary untouched), locates and copies the polyMesh
 * siblings itself, converts to an ASCII STL boundary, and cleans up.
 *
 * Directory resolution mirrors meshio++'s own `_resolve_polymesh` for the two
 * forms a marker-file open can encounter: `<parent>/constant/polyMesh` (the
 * real case layout), then `<parent>/polyMesh` (a bare polyMesh directory kept
 * beside the marker). A missing directory throws a clear, actionable error —
 * an application error (not a WASM abort), thrown BEFORE any WASM work so it
 * cannot corrupt the singleton.
 *
 * Deliberately geometry-only: meshio++'s OpenFOAM reader reads no point/cell/
 * field data arrays (time-directory field files like `U`/`p`/`T` are not read)
 * and carries patch names through a C++ side-channel struct (`OpenFoamInfo`)
 * that is not surfaced to the JS binding — so there are no regions to
 * correlate (`convertToStlBoundaryWithRegions`'s machinery has nothing to
 * consume) and no metadata to report (`readMeshioMetadata`'s shape is
 * structurally empty for this format; call sites skip both rather than pay a
 * staging round trip for a guaranteed-empty answer).
 *
 * Throws on failure (unlike this file's graceful-degradation readers): a
 * malformed case must surface as a load error naming what's wrong, exactly
 * like every other unparseable source format.
 */
export async function convertFoamCaseToStlBoundary(markerPath: string): Promise<Uint8Array> {
  // 1. Locate the polyMesh directory beside the marker on the REAL filesystem.
  const parent = path.dirname(path.resolve(markerPath));
  let polyMeshDir: string | null = null;
  for (const candidate of [path.join(parent, "constant", "polyMesh"), path.join(parent, "polyMesh")]) {
    try {
      if ((await fs.promises.stat(candidate)).isDirectory()) { polyMeshDir = candidate; break; }
    } catch { /* try the next candidate */ }
  }
  if (!polyMeshDir) {
    throw new Error(
      "OpenFOAM case error: no constant/polyMesh directory found beside the .foam marker — " +
      `${path.basename(markerPath)} is a marker file; the mesh must live in its sibling constant/polyMesh/ (${parent}).`
    );
  }

  const m = await getMeshio();
  const caseRoot = "/foamcase";
  const markerMemPath = `${caseRoot}/case.foam`;
  const stagedFiles: string[] = [];
  const rmTree = (p: string): void => {
    try { m.FS.unlink(p); } catch { /* ignore */ }
    try { m.FS.rmdir(p); } catch { /* ignore */ }
  };
  try {
    // 2. Stage <case>/constant/polyMesh/* into MEMFS. FS.mkdir creates one
    // level at a time (no -p semantics), so each level is attempted and its
    // already-exists failure ignored.
    for (const dir of [caseRoot, `${caseRoot}/constant`, `${caseRoot}/constant/polyMesh`]) {
      try { m.FS.mkdir(dir); } catch { /* exists or fatal — writeFile below will say which */ }
    }
    // The marker itself is content-free by convention; copy whatever bytes the
    // real file has anyway so the staged case mirrors the source on disk.
    m.FS.writeFile(markerMemPath, new Uint8Array(await fs.promises.readFile(markerPath)));
    stagedFiles.push(markerMemPath);
    const entries = await fs.promises.readdir(polyMeshDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const memPath = `${caseRoot}/constant/polyMesh/${entry.name}`;
      m.FS.writeFile(memPath, new Uint8Array(await fs.promises.readFile(path.join(polyMeshDir, entry.name))));
      stagedFiles.push(memPath);
    }
    if (stagedFiles.length === 1) {
      throw new Error(
        `OpenFOAM case error: ${polyMeshDir} contains no files — expected points/faces/owner/neighbour/boundary.`
      );
    }

    // 3. Convert. Deliberately NOT `m.convertSurface`: that call linearizes
    // higher-ORDER cells (tri6→tri3) but does NOT split multi-node boundary
    // FACES — and meshio++'s STL writer then silently emits zero facets for a
    // quad-only boundary (verified live against a single-hex case: extractSurface
    // returns one `quad` block, convertSurface's STL is `solid endsolid`). Hex-
    // dominant meshes are THE typical OpenFOAM content, so an all-quad boundary
    // is the common case, not an edge case. Instead: readMesh + extractSurface +
    // fan-triangulate every boundary face here — the same hand-built-STL shape
    // `convertToStlBoundaryWithRegions` uses, generalized from its
    // triangle-only fast path to arbitrary polygons.
    let mesh;
    try {
      mesh = m.readMesh(markerMemPath, "openfoam");
    } catch (err) {
      throw wrapMeshioFault(err);
    }
    const boundary = m.extractSurface(mesh, false);
    const stl = boundaryTrianglesToAsciiStl(boundary.points, boundary.dim, boundary.cells);
    if (!stl) {
      throw new Error(
        "OpenFOAM case error: the mesh produced an empty boundary — no faces to display."
      );
    }
    return stl;
  } finally {
    for (const p of stagedFiles) rmTree(p);
    rmTree(`${caseRoot}/constant/polyMesh`);
    rmTree(`${caseRoot}/constant`);
    rmTree(caseRoot);
  }
}

/**
 * Builds ASCII STL bytes from a meshio++ boundary mesh, fan-triangulating every
 * polygonal face (`triangle`, `quad`, ragged `polygon*`) about its first vertex.
 * Returns `null` when no triangle came out. Normals are recomputed from the
 * post-triangulation winding via cross product — never trusted from the source,
 * the same convention `scaleStlBytes` established. Accepts exactly the two
 * `CellBlock` shapes a SURFACE boundary can contain (rectangular + CSR polygon);
 * a polyhedron block on a boundary is structurally unexpected and throws rather
 * than silently dropping faces.
 */
function boundaryTrianglesToAsciiStl(
  points: Float64Array,
  dim: number,
  cells: unknown[],
  label = "OpenFOAM case error"
): Uint8Array | null {
  const lines: string[] = ["solid meshio"];
  let count = 0;
  const emitTriangle = (i0: number, i1: number, i2: number): void => {
    const v0 = [points[i0 * dim], points[i0 * dim + 1], points[i0 * dim + 2]];
    const v1 = [points[i1 * dim], points[i1 * dim + 1], points[i1 * dim + 2]];
    const v2 = [points[i2 * dim], points[i2 * dim + 1], points[i2 * dim + 2]];
    const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
    const wx = v2[0] - v0[0], wy = v2[1] - v0[1], wz = v2[2] - v0[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) return; // degenerate triangle — skip, never emit NaN normals
    nx /= len; ny /= len; nz /= len;
    lines.push(
      `facet normal ${nx} ${ny} ${nz}`,
      "outer loop",
      `vertex ${v0[0]} ${v0[1]} ${v0[2]}`,
      `vertex ${v1[0]} ${v1[1]} ${v1[2]}`,
      `vertex ${v2[0]} ${v2[1]} ${v2[2]}`,
      "endloop",
      "endfacet"
    );
    count++;
  };
  for (const block of cells) {
    const b = block as { type?: string; data?: Int32Array; nodesPerCell?: number; rowOffsets?: Int32Array };
    const data = b.data;
    if (!data) throw new Error(`${label}: unexpected boundary block "${b.type}" (no connectivity).`);
    if (b.rowOffsets) {
      // Ragged polygon block (CSR): fan-triangulate each variable-length row.
      const rows = b.rowOffsets.length - 1;
      for (let c = 0; c < rows; c++) {
        const start = b.rowOffsets[c], end = b.rowOffsets[c + 1];
        for (let i = start + 1; i + 1 < end; i++) {
          emitTriangle(data[start], data[i], data[i + 1]);
        }
      }
    } else if (typeof b.nodesPerCell === "number") {
      const n = b.nodesPerCell;
      const cellCount = data.length / n;
      if (n < 3 || !Number.isInteger(cellCount)) {
        throw new Error(`${label}: unexpected boundary block "${b.type}" (${n} nodes/cell).`);
      }
      for (let c = 0; c < cellCount; c++) {
        for (let i = 1; i + 1 < n; i++) {
          emitTriangle(data[c * n], data[c * n + i], data[c * n + i + 1]);
        }
      }
    } else {
      throw new Error(`${label}: unexpected boundary block "${b.type}".`);
    }
  }
  lines.push("endsolid meshio");
  return count > 0 ? Buffer.from(lines.join("\n"), "utf8") : null;
}

/**
 * Re-encodes an already-generated Gmsh mesh into a format Gmsh's own writers
 * can't produce — MED and CGNS are the roadmap's explicit motivating case
 * (`doc/gmsh-integration.md` documents both as unsupported in the bundled
 * gmsh-wasm build: "compiled without CGNS/MED support"). Bridges the two
 * independent WASM modules' virtual filesystems via a plain
 * `Buffer`/`Uint8Array` round trip — no browser, no shared memory, just
 * read-bytes-from-one/write-bytes-to-other.
 *
 * **`gmshMshText` is Gmsh's modern MSH 4.1 output — `generateMesh()`'s own
 * `mshText` — since `@meshioplusplus/wasm` 9.7.0.** Before 9.7.0 the C++
 * reader threw `"Gmsh $Entities not supported by the C++ reader"` on every
 * real 4.1 file, so this bridge had to route through a legacy MSH 2.2
 * re-export (`exportMeshFormat(..., "msh2")`). 9.7.0 parses `$Entities`
 * natively and — the load-bearing part — resolves physical-group membership
 * from it, so a 4.1 read now yields **named `regions`** (one per physical
 * group, i.e. per CAD-Preview part) that 2.2 never carried. The 2.2 detour
 * is gone.
 *
 * **Every format, MED included, is now a plain `convert()` call — since
 * `@meshioplusplus/wasm` 9.8.0.** Two gaps this bridge used to work around
 * were both closed upstream in 9.8.0 (re-verified against the live WASM with
 * a real Gmsh-generated 4.1 file carrying named volume + surface physical
 * groups, not just unit-tested): `write_med` now bridges
 * `cell_data["gmsh:physical"]` to MED families natively in C++ instead of
 * throwing `"MED: gmsh physical groups handled by Python fallback"`, and it
 * now consolidates MSH 4.1's per-*entity* cell blocks into one section per
 * type itself instead of throwing `"MED files cannot have two sections of
 * the same cell type"` — so the old `readMesh` → `merge([mesh])` →
 * rebuild-without-`cell_data` → `writeMesh` two-step (which needed the
 * `merge` purely to satisfy that same-type-block restriction) is gone. A box
 * with `MyVolume`/`MySurface` physical groups round-trips both region names
 * through a direct `convert(..., {outFormat: "med"})` with no special-casing.
 *
 * **The pure-surface CGNS read-back gap is also closed in 9.8.0** — CGNS was
 * rewritten from a private tetrahedra-only encoding (whose writer emitted
 * only the first `tetra` block it found, so any 2D-dimension FE-mesh
 * generate wrote a file this same WASM's own reader rejected with
 * `"HDF5: missing dataset ' data'"`) to a genuine CGNS/SIDS-compliant
 * unstructured-mesh subset, one section per cell block. Re-verified against
 * a real Gmsh 2D-dimension generate: the CGNS round-trips clean.
 *
 * **XDMF writes an HDF5 companion file, like `.geo_unrolled`'s `.xao`
 * companion** — confirmed against the live WASM: `convert(..., "/out.xdmf",
 * ...)` also writes `/out.h5` (same basename, swapped extension) and the
 * `.xdmf` XML's `<DataItem>` elements reference it by that bare filename
 * (e.g. `out.h5:/data0`). `bytes`/`companion` are returned separately (not
 * concatenated) so the caller can write both under the *chosen save
 * filename's* basename and rewrite the embedded reference to match —
 * `provider.ts`'s `meshingExport` handler does this the same way it already
 * rewrites `.geo_unrolled`'s `Merge "...xao"` stub.
 *
 * **`extension` and `companionExtension` come from `meshExportFormats.ts`'s
 * registry entry, not from `outMeshioFormat`.** For most formats the two
 * coincide, which is why this used to derive the MEMFS path as
 * `/out.${outMeshioFormat}` — but GiD breaks that assumption twice over: its
 * format name is `gid` while its extension is the COMPOUND `post.msh`, and its
 * ascii writer emits a `.post.res` results sibling rather than XDMF's `.h5`.
 * Both are now registry-supplied, so a future companion-bearing format needs no
 * edit here at all. `companionExtension` is looked up best-effort — a format
 * whose companion is conditional (XDMF's `.h5` exists only for the `"HDF"` data
 * format, not `"XML"`/`"Binary"`) simply reports none when the file isn't there.
 *
 * **Provenance (`source`) is recorded via an explicit scope** — `withProvenance`
 * rather than the raw `provenanceBegin`/`provenanceEnd` pair, since it closes
 * the scope even if the body throws. Without a scope meshio++ writes only a
 * one-line credit; with one it also records where the mesh came from, what was
 * written, and any conversion assumptions raised along the way. **This is a
 * no-op for MED/CGNS/XDMF** — verified by inspecting raw output bytes, not just
  * `readProvenance`: those three (and `hmf`/`wkt`) embed nothing at all, because
  * their containers have no header slot meshio++ renders a provenance block
  * into. It genuinely lands for `vtu`/`avsucd`/`mphtxt`/`netgen`/`flac3d`/`flux`
  * and the new `gid`. Passing `source` is therefore harmless everywhere and
  * useful for most of the registry — but the coverage split must not be
  * described as universal. `options.notes` (built by
  * `src/meshProvenanceNotes.ts`) rides the same scope as extra `Note:`
  * lines, where the block exists at all.
  */

/**
 * Runs meshio++'s quality gate over a Gmsh MSH 4.1 text. `spec` is the
 * CALLER's threshold text (empty → only the inverted/degenerate counts);
 * `maxInverted`/`maxDegenerate` default to 0, negative disables. A malformed
 * spec or unknown metric throws meshio++'s own message (not an abort, so it
 * passes through `wrapMeshioFault` unchanged).
 */
export async function checkMeshQuality(
  gmshMshText: string,
  spec: string,
  options: { maxInverted?: number; maxDegenerate?: number } = {}
): Promise<QualityGateResult> {
  const m = await getMeshio();
  const inPath = "/q.msh";
  m.FS.writeFile(inPath, Buffer.from(gmshMshText, "utf8"));
  try {
    const mesh = m.readMesh(inPath, "gmsh");
    const gate = normalizeQualityGate(m.checkQuality(mesh, spec, options.maxInverted ?? 0, options.maxDegenerate ?? 0));
    const quadAdj = applyQuadraticScaledJacobian(gate, mesh, options);
    if (mesh.field_data && Object.keys(mesh.field_data).length > 0 && mesh.cell_data?.["gmsh:physical"]) {
      try {
        const qmesh = m.attachQuality(mesh, []);
        const cellData: Record<string, ArrayLike<number | bigint>[]> = { ...(qmesh.cell_data ?? {}) };
        if (quadAdj.scaledJacobianOverrides.size > 0) {
          const sjBlocks = cellData["quality:scaled_jacobian"] ? [...cellData["quality:scaled_jacobian"]] : [];
          const invBlocks = cellData["quality:inverted"] ? [...cellData["quality:inverted"]] : [];
          const degBlocks = cellData["quality:degenerate"] ? [...cellData["quality:degenerate"]] : [];
          for (const [b, overrides] of quadAdj.scaledJacobianOverrides) {
            sjBlocks[b] = overrides;
            const prevInv = invBlocks[b];
            const prevDeg = degBlocks[b];
            const nextInv = new Array<number>(overrides.length);
            const nextDeg = new Array<number>(overrides.length);
            for (let i = 0; i < overrides.length; i++) {
              const v = overrides[i];
              nextInv[i] = Number.isFinite(v) && v < 0 ? 1 : Number(prevInv?.[i] ?? 0);
              nextDeg[i] = Number.isFinite(v) && v === 0 ? 1 : Number(prevDeg?.[i] ?? 0);
            }
            invBlocks[b] = nextInv;
            degBlocks[b] = nextDeg;
          }
          cellData["quality:scaled_jacobian"] = sjBlocks;
          cellData["quality:inverted"] = invBlocks;
          cellData["quality:degenerate"] = degBlocks;
        }
        const parts = computePartQualityGates({
          fieldData: qmesh.field_data ?? mesh.field_data,
          physicalBlocks: qmesh.cell_data?.["gmsh:physical"] ?? mesh.cell_data["gmsh:physical"],
          cellData,
          checks: gate.checks,
          maxInverted: options.maxInverted,
          maxDegenerate: options.maxDegenerate,
        });
        if (parts.length > 0) gate.parts = parts;
      } catch {
        /* per-Part attachQuality unavailable — whole-mesh gate stands */
      }
    }
    return gate;
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    try { m.FS.unlink(inPath); } catch { /* ignore */ }
  }
}

/** Facts `checkConformity` reports (meshio++ 17.23); `mesh` is dropped — the input is not modified. */
export interface MeshConformityFacts {
  /** 3 for volume cells, 2 for 2-D cells, 0 when nothing was examined. */
  dimension: number;
  /** Points on a volume cell's face or edge that the cell does not use. */
  numHangingNodes: number;
  /** Points on a 2-D cell's edge that the cell does not use. */
  numTJunctions: number;
  /** Pairs of unmatched facets in one plane that overlap over a positive area. */
  numPartialOverlaps: number;
  /** Pairs of coincident unmatched facets with different point ids. */
  numUnweldedFacets: number;
  numBoundaryFacets: number;
  numNonManifoldFacets: number;
  /** None of the four defects above. */
  conforming: boolean;
  /** The `findInterface` mode that suits the mesh. */
  interfaceMode: string;
  warnings: string[];
}

/**
 * meshio++ `checkConformity` over a meshio-readable source: hanging nodes,
 * T-junctions, partial overlaps and unwelded facets, facts only. `tolerance`
 * is a fraction of the examined facets' bbox diagonal (meshio++ default 1e-9).
 */
export async function checkMeshConformity(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[],
  options?: { tolerance?: number } | null
): Promise<MeshConformityFacts> {
  const m = await getMeshio();
  let allPaths: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    const mesh = m.readMesh(staged.primaryPath, meshioFormat);
    const call: { attachFlags: boolean; tolerance?: number } = { attachFlags: false };
    // `undefined` crosses the kernel IPC as `null`, so a default parameter would not catch it.
    if (options?.tolerance !== undefined && options.tolerance !== null) call.tolerance = options.tolerance;
    const r = m.checkConformity(mesh, call) as unknown as Record<string, unknown>;
    const n = (k: string): number => Number(r[k] ?? 0);
    return {
      dimension: n("dimension"),
      numHangingNodes: n("numHangingNodes"),
      numTJunctions: n("numTJunctions"),
      numPartialOverlaps: n("numPartialOverlaps"),
      numUnweldedFacets: n("numUnweldedFacets"),
      numBoundaryFacets: n("numBoundaryFacets"),
      numNonManifoldFacets: n("numNonManifoldFacets"),
      conforming: r.conforming === true,
      interfaceMode: String(r.interfaceMode ?? ""),
      warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(String) : [],
    };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths);
  }
}

/** Facts `checkTetrahedra` reports (meshio++ 19.0). */
export interface TetrahedraCheckFacts {
  numTetrahedra: number;
  numInverted: number;
  numDegenerate: number;
  /** Face-sharing tetrahedron pairs whose opposite nodes lie on the same side. */
  numOverlaps: number;
  minVolume: number;
  maxVolume: number;
  valid: boolean;
  warnings: string[];
}

/**
 * meshio++ `checkTetrahedra` over a meshio-readable source: inverted,
 * degenerate and overlapping tetrahedra, facts only (the mesh is not changed).
 */
export async function checkTetrahedra(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  sourceName?: string,
  companions?: readonly MeshioCompanion[],
  options?: { zeroVolumeFactor?: number } | null
): Promise<TetrahedraCheckFacts> {
  const m = await getMeshio();
  let allPaths: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    const mesh = m.readMesh(staged.primaryPath, meshioFormat);
    // `undefined` crosses the kernel IPC as `null`: pass the options object only when a factor is set.
    const f = options?.zeroVolumeFactor;
    const r = (f !== undefined && f !== null ? m.checkTetrahedra(mesh, { zeroVolumeFactor: f }) : m.checkTetrahedra(mesh)) as unknown as Record<string, unknown>;
    const n = (k: string): number => Number(r[k] ?? 0);
    return {
      numTetrahedra: n("numTetrahedra"),
      numInverted: n("numInverted"),
      numDegenerate: n("numDegenerate"),
      numOverlaps: n("numOverlaps"),
      minVolume: n("minVolume"),
      maxVolume: n("maxVolume"),
      valid: r.valid === true,
      warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(String) : [],
    };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths);
  }
}

/**
 * meshio++ 18.0 surface analyses over a triangle surface given as STL bytes
 * (the same boundary every mesh-format source already funnels through).
 * Facts only; the caller decides what is acceptable. One kernel function for
 * the whole family so the `Pipeline` grows by one entry.
 */
export type SurfaceAnalysisSpec =
  | {
      kind: "thickness";
      direction?: "auto" | "inward" | "outward";
      maxDistance?: number;
      threshold?: number;
      /** meshio++ 20: the probe — `ray` (default), `sphere` (largest inscribed ball) or `cone`. */
      method?: "ray" | "sphere" | "cone";
      /** `cone`: half-angle in degrees and ray count. */
      coneAngle?: number;
      coneRays?: number;
      /** Rays both ways, either face of a triangle counting. */
      twoSided?: boolean;
      /** Skip triangles more edge-on to the ray than this many degrees. */
      maxNormalDeviation?: number;
      /** Also return the distance of every triangle, in input order (NaN for a miss). */
      perTriangle?: boolean;
      /** Measure toward a second surface instead of the mesh itself. */
      useOther?: boolean;
    }
  | { kind: "intersections"; useOther?: boolean; maxPairs?: number; segments?: boolean }
  | {
      kind: "select";
      name: string;
      selectKind?: "cell" | "point";
      mode?: "all" | "any" | "centroid";
      box?: number[];
      plane?: number[];
      sphere?: number[];
      where?: [string, string, number];
      quality?: [string, string, number];
      component?: number;
      seed?: number[];
      featureAngle?: number;
      normalTolerance?: number;
    };

export interface SurfaceAnalysisResult {
  kind: SurfaceAnalysisSpec["kind"];
  numTriangles: number;
  /** `thickness`. */
  thickness?: {
    direction: string;
    numHit: number;
    numMissed: number;
    numBelow: number;
    min: number | null;
    max: number | null;
    mean: number | null;
    minCell: number;
    minPoint: number[];
    maxDistance: number;
    /** meshio++ 20: the method used and the 2nd / 95th percentiles of the hits (null with no hit). */
    method: string;
    p2: number | null;
    p95: number | null;
    /** Present with `perTriangle`. */
    values?: number[];
  };
  /** `intersections`. */
  intersections?: {
    numPairs: number;
    numTrianglePairs: number;
    numCoplanar: number;
    numSegments: number;
    clean: boolean;
    truncated: boolean;
    /** (triangle of the mesh, triangle of the other) index pairs, flattened. */
    pairs: number[];
    /** Intersection segments as flat xyz endpoint pairs (6 numbers each), when requested. */
    segments: number[];
  };
  /** `select`. */
  selection?: {
    selectKind: string;
    numCandidates: number;
    numSelected: number;
    numGrown: number;
    numComponents: number;
    /** Selected triangle (cell) or vertex (point) indices in the surface's own order. */
    entries: number[];
  };
  warnings: string[];
}

/** Largest index/segment payload returned inline; the true counts are always reported. */
export const SURFACE_ANALYSIS_MAX_ENTRIES = 5000;

/** The values of a cell-data array over every block, as plain numbers. */
function perCell(mesh: unknown, name: string): number[] {
  const data = (mesh as { cell_data?: Record<string, unknown> }).cell_data?.[name];
  const blocks = Array.isArray(data) ? data : data ? [data] : [];
  return blocks.flatMap((b) => Array.from(((b as { data?: ArrayLike<number> }).data ?? b) as ArrayLike<number>, Number));
}

export async function analyzeSurfaceMesh(
  stlBytes: Uint8Array,
  spec: SurfaceAnalysisSpec,
  otherStlBytes?: Uint8Array | null
): Promise<SurfaceAnalysisResult> {
  const m = await getMeshio();
  const paths: string[] = [];
  const read = (bytes: Uint8Array, p: string): any => {
    // A Node Buffer may be a view into a pool: copy before handing it to MEMFS.
    m.FS.writeFile(p, bytes.slice());
    paths.push(p);
    return m.readMesh(p, "stl");
  };
  const num = (v: unknown): number => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  const finite = (v: unknown): number | null => {
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  };
  try {
    const mesh = read(stlBytes, "/sa0.stl");
    const other = otherStlBytes ? read(otherStlBytes, "/sa1.stl") : undefined;
    let numTriangles = 0;
    for (const b of mesh.cells as Array<{ type: string; data: ArrayLike<unknown>; nodesPerCell?: number }>) {
      if (b.type === "triangle") numTriangles += Math.floor(b.data.length / 3);
    }
    const base: Pick<SurfaceAnalysisResult, "numTriangles" | "warnings"> = { numTriangles, warnings: [] };
    if (spec.kind === "thickness") {
      const o: Record<string, unknown> = {};
      if (spec.direction !== undefined) o.direction = spec.direction;
      if (spec.maxDistance !== undefined) o.maxDistance = spec.maxDistance;
      if (spec.threshold !== undefined) o.threshold = spec.threshold;
      if (spec.method !== undefined) o.method = spec.method;
      if (spec.coneAngle !== undefined) o.coneAngle = spec.coneAngle;
      if (spec.coneRays !== undefined) o.coneRays = spec.coneRays;
      if (spec.twoSided !== undefined) o.twoSided = spec.twoSided;
      if (spec.maxNormalDeviation !== undefined) o.maxNormalDeviation = spec.maxNormalDeviation;
      if (spec.useOther && other) o.other = other;
      const r = m.thickness(mesh, o) as unknown as Record<string, unknown>;
      return {
        kind: "thickness",
        ...base,
        thickness: {
          direction: String(r.direction),
          numHit: num(r.numHit),
          numMissed: num(r.numMissed),
          numBelow: num(r.numBelow),
          // With no hit the kernel reports 0 (minCell -1), which would read as zero
          // thickness: a statistic without a measurement is null.
          min: num(r.numHit) > 0 ? finite(r.min) : null,
          max: num(r.numHit) > 0 ? finite(r.max) : null,
          mean: num(r.numHit) > 0 ? finite(r.mean) : null,
          minCell: num(r.minCell),
          minPoint: Array.from((r.minPoint as ArrayLike<number>) ?? []).map(Number),
          maxDistance: num(r.maxDistance),
          method: typeof r.method === "string" ? r.method : "ray",
          p2: num(r.numHit) > 0 ? finite(r.p2) : null,
          p95: num(r.numHit) > 0 ? finite(r.p95) : null,
          ...(spec.perTriangle ? { values: perCell(r.mesh, "thickness:distance") } : {}),
        },
        warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(String) : [],
      };
    }
    if (spec.kind === "intersections") {
      const o: Record<string, unknown> = { segments: spec.segments !== false };
      if (spec.useOther && other) o.other = other;
      if (spec.maxPairs !== undefined) o.maxPairs = spec.maxPairs;
      const r = m.findIntersections(mesh, o) as unknown as Record<string, any>;
      const pairs = Array.from((r.pairs as ArrayLike<number>) ?? []).map(Number).slice(0, SURFACE_ANALYSIS_MAX_ENTRIES * 2);
      const segments: number[] = [];
      const seg = r.segments as { points: ArrayLike<number>; cells: Array<{ data: ArrayLike<unknown> }> } | null;
      if (seg) {
        for (const b of seg.cells) {
          const d = b.data;
          for (let i = 0; i < d.length && segments.length < SURFACE_ANALYSIS_MAX_ENTRIES * 6; i++) {
            const v = Number(d[i]);
            segments.push(seg.points[v * 3], seg.points[v * 3 + 1], seg.points[v * 3 + 2]);
          }
        }
      }
      return {
        kind: "intersections",
        ...base,
        intersections: {
          numPairs: num(r.numPairs),
          numTrianglePairs: num(r.numTrianglePairs),
          numCoplanar: num(r.numCoplanar),
          numSegments: num(r.numSegments),
          clean: r.clean === true,
          truncated: r.truncated === true,
          pairs,
          segments,
        },
        warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(String) : [],
      };
    }
    const { kind: _k, name, selectKind, ...criteria } = spec;
    const o: Record<string, unknown> = { kind: selectKind ?? "cell" };
    for (const [k, v] of Object.entries(criteria)) if (v != null) o[k] = v;
    const r = m.selectRegion(mesh, name, o) as unknown as Record<string, any>;
    const region = (r.mesh.regions as Array<{ name: string; entries: ArrayLike<unknown> }> | undefined)?.find((x) => x.name === name);
    const entries = Array.from(region?.entries ?? []).map(Number);
    const warnings: string[] = [];
    if (entries.length > SURFACE_ANALYSIS_MAX_ENTRIES) warnings.push(`Selection has ${entries.length} entries; only the first ${SURFACE_ANALYSIS_MAX_ENTRIES} are listed (numSelected is the true count).`);
    return {
      kind: "select",
      ...base,
      selection: {
        selectKind: String(o.kind),
        numCandidates: num(r.numCandidates),
        numSelected: num(r.numSelected),
        numGrown: num(r.numGrown),
        numComponents: num(r.numComponents),
        entries: entries.slice(0, SURFACE_ANALYSIS_MAX_ENTRIES),
      },
      warnings,
    };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    for (const p of paths) {
      try { m.FS.unlink(p); } catch { /* already gone */ }
    }
  }
}

// ---------------------------------------------------------------------------
// meshio++ 18.1: read-only surface geometry, graph adjacency, rigid registration

export type SurfaceGeometrySpec =
  | { kind: "geodesic"; sources?: number[]; sourceRegion?: string; timeFactor?: number }
  | { kind: "parameterize"; padding?: number; maxDepth?: number; maxStretch?: number }
  | { kind: "eigenmodes"; numModes?: number };

export interface SurfaceGeometryResult {
  kind: SurfaceGeometrySpec["kind"];
  numTriangles: number;
  numPoints: number;
  geodesic?: {
    numSources: number;
    numUnreached: number;
    numDegenerate: number;
    maxDistance: number;
    meanDistance: number | null;
    /** 0-based point id of the point farthest from every source, or -1 when nothing was reached. */
    farthestPoint: number;
    converged: boolean;
    heatIterations: number;
    poissonIterations: number;
  };
  parameterization?: {
    numCharts: number;
    numFlipped: number;
    stretch: number;
    packingEfficiency: number;
    numSeamPoints: number;
  };
  eigenmodes?: {
    eigenvalues: number[];
    iterations: number;
    maxResidual: number;
    converged: boolean;
  };
  warnings: string[];
}

/** Largest `numModes` / source count a caller can ask for through the headless tool. */
export const SURFACE_GEOMETRY_MAX_MODES = 64;

/** Facts about a triangle surface (STL boundary in): geodesic distance, UV atlas quality, Laplace-Beltrami eigenvalues. */
export async function analyzeSurfaceGeometry(stlBytes: Uint8Array, spec: SurfaceGeometrySpec): Promise<SurfaceGeometryResult> {
  const m = await getMeshio();
  const path = "/sg0.stl";
  try {
    // A Node Buffer may be a view into a pool: copy before handing it to MEMFS.
    m.FS.writeFile(path, stlBytes.slice());
    const mesh = m.readMesh(path, "stl");
    let numTriangles = 0;
    for (const b of mesh.cells as Array<{ type: string; data: ArrayLike<unknown> }>) {
      if (b.type === "triangle") numTriangles += Math.floor(b.data.length / 3);
    }
    const base = { numTriangles, numPoints: mesh.points.length / mesh.dim };
    const warnings = (w: unknown): string[] => (Array.isArray(w) ? (w as unknown[]).map(String) : []);
    if (spec.kind === "geodesic") {
      const o: Record<string, unknown> = {};
      if (spec.sourceRegion) o.sourceRegion = spec.sourceRegion;
      if (spec.timeFactor !== undefined) o.timeFactor = spec.timeFactor;
      const r = m.geodesicDistance(mesh, spec.sources ?? [], o);
      const d = r.mesh.point_data?.["geodesic:distance"] as ArrayLike<number> | undefined;
      let sum = 0, count = 0, farthest = -1, far = -Infinity;
      for (let i = 0; d && i < d.length; i++) {
        const v = Number(d[i]);
        if (!Number.isFinite(v)) continue;
        sum += v; count++;
        if (v > far) { far = v; farthest = i; }
      }
      const out: string[] = [];
      if (!r.converged) out.push("A geodesic solve did not converge; the distances are approximate.");
      return { kind: "geodesic", ...base, geodesic: {
        numSources: Number(r.numSources), numUnreached: Number(r.numUnreached), numDegenerate: Number(r.numDegenerate),
        maxDistance: Number(r.maxDistance), meanDistance: count > 0 ? sum / count : null, farthestPoint: farthest,
        converged: r.converged === true, heatIterations: Number(r.heatIterations), poissonIterations: Number(r.poissonIterations),
      }, warnings: out };
    }
    if (spec.kind === "parameterize") {
      const o: Record<string, unknown> = {};
      for (const key of ["padding", "maxDepth", "maxStretch"] as const) if (spec[key] !== undefined) o[key] = spec[key];
      const r = m.parameterize(mesh, o);
      return { kind: "parameterize", ...base, parameterization: {
        numCharts: Number(r.numCharts), numFlipped: Number(r.numFlipped), stretch: Number(r.stretch),
        packingEfficiency: Number(r.packingEfficiency), numSeamPoints: Number(r.numSeamPoints ?? 0),
      }, warnings: warnings((r as { warnings?: unknown }).warnings) };
    }
    const r = m.laplacianEigenmodes(mesh, spec.numModes === undefined ? {} : { numModes: spec.numModes });
    return { kind: "eigenmodes", ...base, eigenmodes: {
      eigenvalues: Array.from(r.eigenvalues as ArrayLike<number>).map(Number), iterations: Number(r.iterations),
      maxResidual: Number(r.maxResidual), converged: r.converged === true,
    }, warnings: r.converged === true ? [] : ["The eigensolver did not converge; the eigenvalues are approximate."] };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    try { m.FS.unlink(path); } catch { /* already gone */ }
  }
}

export type MeshAdjacencyKind = "node" | "clique" | "cell";

export interface MeshAdjacencyResult {
  kind: MeshAdjacencyKind;
  numVertices: number;
  /** Undirected edges (each stored both ways in the CSR graph). */
  numEdges: number;
  minDegree: number;
  maxDegree: number;
  meanDegree: number;
  numIsolated: number;
  /** The METIS / Scotch graph file, only when one was asked for. */
  graph?: { format: "metis" | "scotch"; bytes: Uint8Array; numVertices: number; numEdges: number; maxDegree: number };
}

/** The mesh's graph as degree facts, and optionally as a METIS (`.graph`) or Scotch (`.grf`) partitioner input. */
export async function meshAdjacency(
  sourceBytes: Uint8Array,
  meshioFormat: string,
  kind: MeshAdjacencyKind,
  graphFormat: "metis" | "scotch" | undefined,
  sourceName?: string,
  companions?: readonly MeshioCompanion[]
): Promise<MeshAdjacencyResult> {
  const m = await getMeshio();
  const graphPath = graphFormat === "scotch" ? "/adj.grf" : "/adj.graph";
  let allPaths: string[] = [];
  try {
    const staged = stageMeshioSource(m, sourceBytes, meshioFormat, sourceName, companions);
    allPaths = staged.allPaths;
    const mesh = m.readMesh(staged.primaryPath, meshioFormat);
    const { indptr, indices } = m.adjacency(mesh, kind);
    const n = indptr.length - 1;
    let min = Infinity, max = 0, isolated = 0;
    for (let i = 0; i < n; i++) {
      const d = indptr[i + 1] - indptr[i];
      if (d < min) min = d;
      if (d > max) max = d;
      if (d === 0) isolated++;
    }
    const result: MeshAdjacencyResult = {
      kind, numVertices: n, numEdges: indices.length / 2,
      minDegree: n > 0 ? min : 0, maxDegree: max, meanDegree: n > 0 ? indices.length / n : 0, numIsolated: isolated,
    };
    if (graphFormat) {
      const w = m.writeGraph(mesh, graphPath, kind, graphFormat);
      result.graph = { format: graphFormat, bytes: m.FS.readFile(graphPath) as Uint8Array, numVertices: Number(w.numVertices), numEdges: Number(w.numEdges), maxDegree: Number(w.maxDegree) };
    }
    return result;
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, allPaths, [graphPath]);
  }
}

export interface RegisterMeshesOptions {
  method?: "point_to_point" | "point_to_plane";
  maxIterations?: number;
  tolerance?: number;
  maxDistance?: number;
  /** Row-major 4x4 starting pose (16 numbers), or `"auto"` (meshio++ 20): the best of the 24 principal-frame candidates. */
  initial?: number[] | "auto";
  /** meshio++ 20: named cell regions restricting the matched pairs. */
  sourceRegion?: string;
  targetRegion?: string;
  /** meshio++ 20: drop pairs beyond this multiple of the median pair distance (0 keeps all). */
  adaptiveTrim?: number;
}

export interface RegisterMeshesResult {
  /** Row-major 4x4 rigid transform that lays the source on the target. */
  matrix: number[];
  initialRms: number;
  rms: number;
  iterations: number;
  numPairs: number;
  converged: boolean;
  /** meshio++ 20: pairs dropped by `adaptiveTrim`; with `initial: "auto"` the RMS of each of the 24 candidates and the chosen one. */
  numRejected?: number;
  candidateRms?: number[];
  chosenCandidate?: number;
  /** The source with the transform applied, only when an output extension was given. */
  bytes?: Uint8Array;
  warnings: string[];
}

/** Rigid ICP registration of one STL-boundary surface onto another; optionally writes the moved source. */
export async function registerMeshes(
  sourceStl: Uint8Array,
  targetStl: Uint8Array,
  options: RegisterMeshesOptions,
  outExtension?: string
): Promise<RegisterMeshesResult> {
  const m = await getMeshio();
  const outPath = outExtension ? `/rg.${outExtension}` : undefined;
  const paths = ["/rg0.stl", "/rg1.stl"];
  try {
    m.FS.writeFile(paths[0], sourceStl.slice());
    m.FS.writeFile(paths[1], targetStl.slice());
    const source = m.readMesh(paths[0], "stl");
    const target = m.readMesh(paths[1], "stl");
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(options)) if (v !== undefined) o[k] = v;
    const r = m.registerRigid(source, target, o);
    const matrix = Array.from(r.matrix as ArrayLike<number>).map(Number);
    const warnings: string[] = [];
    if (r.converged !== true) warnings.push("ICP did not converge within the iteration limit; the pose is the best found, not a fit.");
    for (const w of Array.isArray(r.warnings) ? (r.warnings as unknown[]) : []) warnings.push(String(w));
    const result: RegisterMeshesResult = {
      matrix, initialRms: Number(r.initialRms), rms: Number(r.rms), iterations: Number(r.iterations),
      numPairs: Number(r.numPairs), converged: r.converged === true, warnings,
    };
    if (r.numRejected !== undefined) result.numRejected = Number(r.numRejected);
    if (options.initial === "auto" && r.candidateRms) {
      result.candidateRms = Array.from(r.candidateRms as ArrayLike<number>, Number);
      result.chosenCandidate = Number(r.chosenCandidate);
    }
    if (outPath) {
      const dim = source.dim as number;
      const p = source.points as ArrayLike<number>;
      const moved = new Float64Array(p.length);
      for (let i = 0; i < p.length; i += dim) {
        const x = p[i], y = p[i + 1], z = dim > 2 ? p[i + 2] : 0;
        moved[i] = matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3];
        moved[i + 1] = matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7];
        if (dim > 2) moved[i + 2] = matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11];
      }
      m.writeMesh(outPath, { ...source, points: moved });
      result.bytes = m.FS.readFile(outPath) as Uint8Array;
    }
    return result;
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unstageMeshioSource(m, paths, outPath ? [outPath] : []);
  }
}

export interface MeshioExportOptions {
  /** MEMFS write extension, from the registry entry. Defaults to `outMeshioFormat`. */
  extension?: string;
  /** Extension of the second file this format's writer emits, if any. */
  companionExtension?: string;
  /** Origin recorded in the written file's provenance block, where the format has one. */
  source?: { name: string; format: string };
  /**
   * Conversion-chain notes (`src/meshProvenanceNotes.ts`'s
   * `buildMeshProvenanceNotes`), each recorded as a `Note [category]:
   * detail` line inside the same scope — the "how was this FE mesh made"
   * audit trail. Omitted rather than fabricated when the caller has nothing
   * factual to record.
   */
  notes?: Array<{ category: string; detail: string }>;
  /**
   * Byte-reproducible output (roadmap "Reproducible exports"). meshio++ stamps
   * the export time into every text format's provenance block (`Timestamp:
   * <ISO>Z`) and HDF5 containers (MED/CGNS/XDMF's `.h5`/HMF) carry object
   * timestamps and the checksums over them. Rewriting binary containers by
   * hand would risk corrupting them, so the clock is pinned instead: `Date.now`
   * — which the WASM module's `time()`/`clock_gettime` resolve to — reads the
   * epoch for the duration of the synchronous `convert` call and is restored in
   * a `finally`. The call is synchronous (no await inside the pinned span) in a
   * single-threaded worker, so nothing else can observe the patched clock.
   */
  deterministic?: boolean;
}

/** The instant a `deterministic` meshio++ export is stamped with (the epoch, like STEP's fixed header). */
export const DETERMINISTIC_EXPORT_TIME_MS = 0;

/**
 * Strips Gmsh's `$Parametrizations` section from a Gmsh MSH 4.1 text before
 * meshio++ reads it.
 *
 * The mesh-source pipeline builds Gmsh geometry through
 * `classifySurfaces`+`createGeometry` (`gmshService.ts`), which gives every
 * discrete surface a parametrization; Gmsh's writer then adds a
 * `$Parametrizations` section. meshio++'s gmsh reader stores unknown sections
 * under `gmsh:section:<Name>` metadata, and since the 21.0.0 bump the NETGEN
 * `.vol` writer maps every reader metadata name into its own name-table,
 * which expects `[id, dimension]` — so a raw section name aborts the write:
 * `Netgen: name-table field 'gmsh:section:Parametrizations' must hold [id,
 * dimension]` (probed live, `scripts/probe/examples/meshio-2100-netgen.ts`).
 * The section is CAD-reconstruction metadata, not mesh data, so dropping it
 * before the `convert` is lossless for every FE-mesh export; MED and the
 * other writers tolerated it either way, and `readMesh` (quality gate,
 * remesh adaptation) still sees the section — only this writer-side bridge
 * strips.
 */
export function stripGmshParametrizationsSection(mshText: string): string {
  if (!mshText.includes("$Parametrizations")) return mshText;
  return mshText.replace(/\$Parametrizations[\s\S]*?\$EndParametrizations\r?\n?/g, "");
}

export async function exportViaMeshio(
  gmshMshText: string,
  outMeshioFormat: string,
  options: MeshioExportOptions = {}
): Promise<{ bytes: Uint8Array; companion?: { name: string; bytes: Uint8Array } }> {
  const m = await getMeshio();
  const extension = options.extension || outMeshioFormat;
  const inPath = "/in.msh";
  const outPath = `/out.${extension}`;
  const companionName = options.companionExtension ? `out.${options.companionExtension}` : undefined;
  const companionPath = companionName ? `/${companionName}` : undefined;
  const handoff = stripGmshParametrizationsSection(gmshMshText);
  const notes = handoff.length !== gmshMshText.length
    ? [...(options.notes ?? []), { category: "export", detail: "Gmsh $Parametrizations section stripped (meshio++ 21.0's Netgen writer rejects section-metadata names in its name-table)." }]
    : options.notes;
  m.FS.writeFile(inPath, Buffer.from(handoff, "utf8"));
  try {
    const convertNow = () => m.convert(inPath, outPath, { inFormat: "gmsh", outFormat: outMeshioFormat });
    const convert = options.deterministic
      ? () => {
          const realNow = Date.now;
          Date.now = () => DETERMINISTIC_EXPORT_TIME_MS;
          try {
            convertNow();
          } finally {
            Date.now = realNow;
          }
        }
      : convertNow;
    // The scope opens for a source, for notes, or both — notes without a
    // source (a document with no route) still record the conversion chain.
    if (options.source || (notes && notes.length > 0)) {
      const { name, format } = options.source ?? { name: "unknown", format: "unknown" };
      m.withProvenance(1, () => {
        m.provenanceSetSource(name, format);
        m.provenanceSetTarget(outMeshioFormat);
        for (const note of notes ?? []) m.provenanceNote(note.category, note.detail);
        convert();
      });
    } else {
      convert();
    }
    const bytes = m.FS.readFile(outPath);
    if (!companionPath || !companionName) return { bytes };
    try {
      return { bytes, companion: { name: companionName, bytes: m.FS.readFile(companionPath) } };
    } catch {
      return { bytes }; // a conditional companion this write didn't produce (e.g. XDMF's "XML"/"Binary" data formats)
    }
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    try { m.FS.unlink(inPath); } catch { /* ignore */ }
    try { m.FS.unlink(outPath); } catch { /* ignore */ }
    if (companionPath) { try { m.FS.unlink(companionPath); } catch { /* ignore */ } }
  }
}
