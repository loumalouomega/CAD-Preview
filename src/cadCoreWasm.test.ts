import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as real from "./cadCoreWasm";
import * as webview from "./cadCoreWasm.webview";

describe("cadCoreWasm webview stand-in", () => {
  it("exports exactly what the Node loader exports, so the esbuild alias cannot drop a binding", () => {
    expect(Object.keys(webview).sort()).toEqual(Object.keys(real).sort());
    expect(webview.CAD_CORE_MIN_WORK).toBe(real.CAD_CORE_MIN_WORK);
  });

  it("offers no module until prepared, so every dispatch in the webview runs TypeScript", () => {
    webview.resetCadCoreForTests();
    expect(webview.loadCadCore()).toBeNull();
    expect(webview.cadCoreFor(1e9)).toBeNull();
    expect(webview.cadCoreBackend()).toBe("typescript");
  });

  it("a failed fetch leaves TypeScript in charge and never throws", async () => {
    webview.resetCadCoreForTests();
    await expect(webview.prepareCadCoreWeb(new Uint8Array([1, 2, 3]))).resolves.toBeUndefined();
    expect(webview.cadCoreFor(1e9)).toBeNull();
    webview.resetCadCoreForTests();
  });

  it("instantiates from the shipped bytes on demand, only offers it above the work threshold, and retires on a fault", async () => {
    webview.resetCadCoreForTests();
    const bytes = fs.readFileSync(path.join(__dirname, "wasm", "cad-core", "cad_core_bg.wasm"));
    await webview.prepareCadCoreWeb(bytes);
    expect(webview.cadCoreBackend()).toBe("rust-wasm");
    expect(webview.cadCoreFor(webview.CAD_CORE_MIN_WORK - 1)).toBeNull();
    expect(webview.cadCoreFor(webview.CAD_CORE_MIN_WORK)).not.toBeNull();
    webview.retireCadCore(new Error("trap"));
    expect(webview.cadCoreFor(1e9)).toBeNull();
    await webview.prepareCadCoreWeb(bytes); // a retired module is not resurrected
    expect(webview.cadCoreFor(1e9)).toBeNull();
    webview.resetCadCoreForTests();
  });
});

describe("committed cad-core binary", () => {
  // CI rebuilds the binary and compares bytes. The official wasm-bindgen release writes its
  // git hash into `producers`; a cargo-installed one of the same version does not.
  it("was written by the official wasm-bindgen release", async () => {
    const bytes = fs.readFileSync(path.join(__dirname, "wasm", "cad-core", "cad_core_bg.wasm"));
    const producers = WebAssembly.Module.customSections(await WebAssembly.compile(bytes), "producers");
    expect(producers.map((section) => Buffer.from(section).toString("latin1")).join()).toMatch(/wasm-bindgen.\d+\.\d+\.\d+ \([0-9a-f]+\)/s);
  });
});
