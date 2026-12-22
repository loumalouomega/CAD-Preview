/**
 * Webview twin of `cadCoreWasm.ts` (roadmap 6.5). The webview bundle reaches
 * host modules that dispatch to `cad-core` (`meshComponents.ts` through
 * `triangleMassProperties.ts`, and `webview/meshFacets.ts`), but it cannot load
 * the Node-target glue, so `esbuild.mjs` aliases `./cadCoreWasm` to this file
 * for the webview build only. The export list must match `cadCoreWasm.ts`
 * (`cadCoreWasm.test.ts` checks it).
 *
 * The browser build is **lazy and optional**: nothing is fetched until
 * `prepareCadCoreWeb()` runs (a mesh with at least `CAD_CORE_MIN_WORK`
 * triangles is being opened), so opening a small or pure-mesh file never loads
 * a WASM. Until it resolves, `loadCadCore()` is null and every dispatch runs
 * its TypeScript twin. A refused fetch, a failed compile or a trap retires the
 * module for the session, as in the Node loader. The `.wasm` URL is derived
 * from this bundle's own script URL (`…/media/viewer.js` →
 * `../dist/cad-core/cad_core_bg.wasm`), the way `manifoldBrowser.ts` does, and
 * needs `'wasm-unsafe-eval'` + `connect-src ${cspSource}`, both already in the CSP.
 */
import * as glue from "./wasm/cad-core-web/cad_core.js";
import type { CadCoreModule, WasmHandle } from "./cadCoreWasm";

export type { CadCoreModule, WasmHandle };
export const CAD_CORE_MIN_WORK = 20_000;

// Captured at module load: `document.currentScript` is only set while the script first runs.
const WASM_URL: string | null = (() => {
  try {
    const src = typeof document !== "undefined" ? (document.currentScript as HTMLScriptElement | null)?.src : undefined;
    return src ? new URL("../dist/cad-core/cad_core_bg.wasm", src).toString() : null;
  } catch {
    return null;
  }
})();

let ready: CadCoreModule | null = null;
let pending: Promise<void> | null = null;
let retiredReason: string | undefined;
let failed = false;

/**
 * Fetch and instantiate the module once (idempotent, never throws). `bytes` is
 * for tests, which hand the `.wasm` over instead of fetching it.
 */
export function prepareCadCoreWeb(bytes?: BufferSource): Promise<void> {
  if (ready || failed || retiredReason !== undefined) return Promise.resolve();
  if (!pending) {
    pending = (async () => {
      let source = bytes;
      if (!source) {
        if (!WASM_URL) throw new Error("no script URL to resolve the cad-core wasm against");
        const res = await fetch(WASM_URL);
        if (!res.ok) throw new Error(`cad-core wasm: HTTP ${res.status}`);
        source = await res.arrayBuffer();
      }
      glue.initSync({ module: source });
      ready = glue as unknown as CadCoreModule;
    })().catch((error) => {
      failed = true;
      console.warn("[cad-core] wasm unavailable, using TypeScript:", (error as Error).message);
    });
  }
  return pending;
}

export function loadCadCore(): CadCoreModule | null {
  return ready;
}
export function cadCoreFor(work: number): CadCoreModule | null {
  return work >= CAD_CORE_MIN_WORK ? ready : null;
}
export function cadCoreBackend(): "rust-wasm" | "typescript" {
  return ready ? "rust-wasm" : "typescript";
}
export function isCadCoreFault(err: unknown): boolean {
  if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) return true;
  const msg = err instanceof Error ? err.message : "";
  return /ownership of Rust value while it was borrowed|recursive use of an object/.test(msg);
}
export function retireCadCore(err: unknown): void {
  retiredReason = err instanceof Error ? err.message : String(err);
  ready = null;
}
export function cadCoreRetiredReason(): string | undefined {
  return retiredReason;
}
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
export function freeQuietly(handle: WasmHandle | undefined): void {
  try {
    handle?.free();
  } catch {
    // A handle whose method trapped stays borrowed; nothing to free.
  }
}
export function wasmOrFallback<T>(run: () => T, fallback: () => T): T {
  try {
    return run();
  } catch (err) {
    if (!isCadCoreFault(err)) throw err;
    retireCadCore(err);
    return fallback();
  }
}
export function resetCadCoreForTests(): void {
  ready = null;
  pending = null;
  retiredReason = undefined;
  failed = false;
}
