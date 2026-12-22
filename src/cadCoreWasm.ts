/**
 * Runtime loader for the `cad-core` Rust/WASM crate (roadmap 6.5,
 * `crates/cad-core`), the same recipe as VSCode-MDPA-Preview's `mdpaWasm.ts`.
 *
 * The `wasm-bindgen --target nodejs` glue is CJS and instantiates its 65 KB
 * binary synchronously, so the TypeScript callers stay synchronous. It is
 * resolved from disk at first use: `dist/cad-core/` beside the bundles
 * (`esbuild.mjs` `copyCadCore()`), or the committed `src/wasm/cad-core/` under
 * vitest and the probes. Never loaded in `activate()`, and only for inputs of
 * at least `CAD_CORE_MIN_WORK` items (`cadCoreFor`): a small or freshly opened
 * mesh never loads a WASM (AGENTS.md "Architecture invariants"), and below
 * that size the TypeScript is as fast as a boundary copy.
 *
 * Every export is optional on `CadCoreModule`, and each TS twin stays as the
 * oracle and the fallback (`*Ts`). A fault inside the instance (a Rust panic is
 * `unreachable` under `panic = "abort"`, including allocation failure at
 * wasm32's 4 GB) retires the module for the process and reruns the TS path.
 */

import * as fs from "fs";
import * as path from "path";
import { createRequire } from "module";

export interface WasmHandle {
  free(): void;
}

export interface CadCoreModule {
  weldSoup?: (soup: Float32Array, inv: number) => WasmHandle & { positions(): Float32Array; indices(): Uint32Array };
  parseStlAscii?: (bytes: Uint8Array) => Float32Array;
  connectedComponents?: (indices: Uint32Array) => WasmHandle & { order(): Uint32Array; offsets(): Uint32Array };
  topologyCounts?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array | number[]) => Uint32Array;
  parseObjBytes?: (bytes: Uint8Array) => (WasmHandle & { positions(): Float32Array; indices(): Uint32Array }) | undefined;
  parsePlyBody?: (bytes: Uint8Array, bodyStart: number, format: number, layout: Int32Array, counts: Float64Array) => (WasmHandle & { positions(): Float32Array; indices(): Uint32Array }) | undefined;
  coplanarFacets?: (indices: Uint32Array, normals: Float64Array, valid: Uint8Array, cosTol: number) => Int32Array;
  growRegion?: (indices: Uint32Array, normals: Float32Array, seed: number, cosTol: number, maxTriangles: number) => WasmHandle & { triangles(): Uint32Array; capped(): boolean };
  segmentFacets?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array, cosTol: number) => WasmHandle & { order(): Uint32Array; offsets(): Uint32Array };
  silhouetteEdges?: (positions: Float32Array, indices: Uint32Array, dx: number, dy: number, dz: number) => Uint32Array;
  hiddenLineDrawing?: (positions: Float32Array, indices: Uint32Array, triangleFace: Uint32Array, hasFace: boolean, basis: Float64Array, creaseCos: number, tangentCos: number, depthEpsilon: number | undefined, part: number, parts: number) => WasmHandle & { visible(): Float64Array; hidden(): Float64Array; counts(): Uint32Array };
  canonFacets?: (pos: Float64Array, corners: Uint32Array, eps: number, cosTol: number, region: Float64Array) => Int32Array;
  massPropertiesF32?: (soup: Float32Array, inv: number) => (WasmHandle & { volume(): number; area(): number; volumeCentroid(): Float64Array; areaCentroid(): Float64Array; watertight(): boolean }) | undefined;
  massPropertiesF64?: (soup: Float64Array, inv: number) => (WasmHandle & { volume(): number; area(): number; volumeCentroid(): Float64Array; areaCentroid(): Float64Array; watertight(): boolean }) | undefined;
  massPropertiesIndexed?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array | number[], all: boolean, inv: number) => (WasmHandle & { volume(): number; area(): number; volumeCentroid(): Float64Array; areaCentroid(): Float64Array; watertight(): boolean }) | undefined;
  crossedTetFaces?: (positions: Float32Array, tetIndices: Uint32Array, tetQualities: Float32Array, hasQualities: boolean, px: number, py: number, pz: number, nx: number, ny: number, nz: number) => (WasmHandle & { soup(): Float32Array; values(): Float32Array; crossed(): number }) | undefined;
  clipTrianglesToPlane?: (positions: Float32Array, indices: Uint32Array, triangleFace: Uint32Array, hasFace: boolean, ox: number, oy: number, oz: number, nx: number, ny: number, nz: number, flip: boolean) => (WasmHandle & { positions(): Float32Array; indices(): Uint32Array; triangleFace(): Uint32Array; cutSegments(): Float64Array; crossed(): boolean }) | undefined;
  triangleBounds?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array | number[]) => Float64Array;
  triangleArea?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array | number[]) => number;
  weldedMeshToStlBytes?: (positions: Float32Array, indices: Uint32Array) => Uint8Array | undefined;
  scaleStlBytes?: (soup: Float32Array, factor: number) => Uint8Array;
  sampleSurfaceF32?: (positions: Float32Array, indices: Uint32Array, count: number, a1: number, a2: number) => (WasmHandle & { points(): Float64Array; triangles(): Uint32Array }) | undefined;
  sampleSurfaceF64?: (positions: Float64Array, indices: Uint32Array, count: number, a1: number, a2: number) => (WasmHandle & { points(): Float64Array; triangles(): Uint32Array }) | undefined;
  planFacetMerge?: (positions: Float32Array, indices: Uint32Array, triangles: Uint32Array | number[], cosTol: number, planarityTolerance: number) => (WasmHandle & { mergedTriangles(): Uint32Array; mergedTriangleOffsets(): Uint32Array; mergedNormals(): Float64Array; mergedOuter(): Uint32Array; mergedOuterOffsets(): Uint32Array; mergedHoles(): Uint32Array; mergedHoleLoopOffsets(): Uint32Array; mergedHoleCounts(): Uint32Array; singles(): Uint32Array; rejected(): number }) | undefined;
  WasmRayGrid?: new (positions: Float32Array, indices: Uint32Array) => WasmHandle & {
    min(): Float64Array;
    cell(): Float64Array;
    dims(): Int32Array;
    castRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number;
  };
  WasmTriangleGrid?: new (positions: Float64Array, indices: Uint32Array, maxCells: number) => WasmHandle & {
    triangleCount(): number;
    nearestDistances(points: Float64Array): Float64Array;
  };
}

/**
 * True when every entry of `ids` is an integer in `[0, bound)`. The Rust
 * kernels index `positions`/`indices` without the TypeScript's tolerance for a
 * hole (`undefined` reads as NaN), so a caller checks first and sends anything
 * else down the TypeScript path.
 */
export function allBelow(ids: ArrayLike<number>, bound: number, length = ids.length): boolean {
  if (ids instanceof Uint32Array && length <= ids.length) {
    // Always non-negative integers: only the maximum matters.
    let max = -1;
    for (let i = 0; i < length; i++) if (ids[i] > max) max = ids[i];
    return max < bound;
  }
  for (let i = 0; i < length; i++) {
    const v = ids[i];
    if (!(Number.isInteger(v) && v >= 0 && v < bound)) return false;
  }
  return true;
}

/** Smallest input (triangles, or bytes for a text parser / 32) worth a WASM call. */
export const CAD_CORE_MIN_WORK = 20_000;

let cached: CadCoreModule | null | undefined;
let retiredReason: string | undefined;

function candidatePaths(): string[] {
  return [
    // Bundled extension / MCP server / kernel worker: dist/cad-core/ beside dist/*.js.
    path.join(__dirname, "cad-core", "cad_core.js"),
    // src/*.ts under vitest.
    path.join(__dirname, "wasm", "cad-core", "cad_core.js"),
    // Probe bundles in out/bench/.
    path.resolve(__dirname, "..", "..", "src", "wasm", "cad-core", "cad_core.js"),
  ];
}

/** The module, loading it on first call; null when it is absent, disabled or retired. */
export function loadCadCore(): CadCoreModule | null {
  if (cached !== undefined) return cached;
  if (process.env.CAD_PREVIEW_CAD_CORE === "off") return (cached = null);
  const modPath = candidatePaths().find((p) => fs.existsSync(p));
  if (!modPath) return (cached = null);
  try {
    cached = createRequire(modPath)(modPath) as CadCoreModule;
  } catch {
    cached = null;
  }
  return cached;
}

/** The module when `work` reaches `CAD_CORE_MIN_WORK`, else null (the caller runs TypeScript). */
export function cadCoreFor(work: number): CadCoreModule | null {
  return work >= CAD_CORE_MIN_WORK ? loadCadCore() : null;
}

/** `"rust-wasm"` when the module is available (and not retired), else `"typescript"`. */
export function cadCoreBackend(): "rust-wasm" | "typescript" {
  return loadCadCore() ? "rust-wasm" : "typescript";
}

/**
 * True for a fault inside the WASM instance: a trap (`WebAssembly.RuntimeError`)
 * or wasm-bindgen's borrow guard tripping on a handle whose method trapped.
 * Ordinary errors are not.
 */
export function isCadCoreFault(err: unknown): boolean {
  const RuntimeError = (globalThis as { WebAssembly?: { RuntimeError?: new (...a: never[]) => Error } }).WebAssembly?.RuntimeError;
  if (RuntimeError && err instanceof RuntimeError) return true;
  const msg = err instanceof Error ? err.message : "";
  return /ownership of Rust value while it was borrowed|recursive use of an object/.test(msg);
}

/** Stop using the module for the rest of the process: a trapped instance's allocator is not trustworthy. */
export function retireCadCore(err: unknown): void {
  retiredReason = err instanceof Error ? err.message : String(err);
  cached = null;
}

/** Why the module was retired, when it was. */
export function cadCoreRetiredReason(): string | undefined {
  return retiredReason;
}

/** `handle.free()` that cannot replace an error already propagating. */
export function freeQuietly(handle: WasmHandle | undefined): void {
  try {
    handle?.free();
  } catch {
    // A handle whose method trapped stays borrowed; nothing to free.
  }
}

/** Run a WASM path; on a WASM fault retire the module and run the TypeScript fallback. */
export function wasmOrFallback<T>(run: () => T, fallback: () => T): T {
  try {
    return run();
  } catch (err) {
    if (!isCadCoreFault(err)) throw err;
    retireCadCore(err);
    return fallback();
  }
}

/**
 * Webview-only hook (`cadCoreWasm.webview.ts` fetches its `.wasm` here). The
 * Node loader is synchronous and always ready, so this is a no-op that keeps
 * the two export lists identical.
 */
export function prepareCadCoreWeb(_bytes?: BufferSource): Promise<void> {
  return Promise.resolve();
}

/** Test hook: forget the cached module (and any retirement) so the next call reloads it. */
export function resetCadCoreForTests(): void {
  cached = undefined;
  retiredReason = undefined;
}
