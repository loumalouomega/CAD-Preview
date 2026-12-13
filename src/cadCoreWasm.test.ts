import { describe, it, expect } from "vitest";
import * as real from "./cadCoreWasm";
import * as webview from "./cadCoreWasm.webview";

describe("cadCoreWasm webview stand-in", () => {
  it("exports exactly what the Node loader exports, so the esbuild alias cannot drop a binding", () => {
    expect(Object.keys(webview).sort()).toEqual(Object.keys(real).sort());
    expect(webview.CAD_CORE_MIN_WORK).toBe(real.CAD_CORE_MIN_WORK);
  });

  it("never offers a module, so every dispatch in the webview runs TypeScript", () => {
    expect(webview.loadCadCore()).toBeNull();
    expect(webview.cadCoreFor(1e9)).toBeNull();
    expect(webview.cadCoreBackend()).toBe("typescript");
  });
});
