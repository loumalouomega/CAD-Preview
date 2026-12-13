/**
 * Webview stand-in for `cadCoreWasm.ts` (roadmap 6.5). The webview bundle
 * reaches some host modules that dispatch to `cad-core` (`meshComponents.ts`
 * through `triangleMassProperties.ts`), but it cannot load the Node-target
 * glue, so `esbuild.mjs` aliases `./cadCoreWasm` to this file for the webview
 * build only: every dispatch sees no module and runs its TypeScript twin.
 * The export list must match `cadCoreWasm.ts` (`cadCoreWasm.test.ts` checks it).
 */
import type { CadCoreModule, WasmHandle } from "./cadCoreWasm";

export type { CadCoreModule, WasmHandle };
export const CAD_CORE_MIN_WORK = 20_000;
export function loadCadCore(): CadCoreModule | null {
  return null;
}
export function cadCoreFor(_work: number): CadCoreModule | null {
  return null;
}
export function cadCoreBackend(): "rust-wasm" | "typescript" {
  return "typescript";
}
export function isCadCoreFault(_err: unknown): boolean {
  return false;
}
export function retireCadCore(_err: unknown): void {}
export function cadCoreRetiredReason(): string | undefined {
  return undefined;
}
export function freeQuietly(handle: WasmHandle | undefined): void {
  try {
    handle?.free();
  } catch {
    // nothing to free
  }
}
export function wasmOrFallback<T>(run: () => T, _fallback: () => T): T {
  return run();
}
export function resetCadCoreForTests(): void {}
