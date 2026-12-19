import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import {
  buildPreviewAppShell,
  buildPreviewPage,
  clearPreviewPages,
  flattenPreviewGroups,
  listPreviewPages,
  readPreviewPage,
  storePreviewPage,
  PREVIEW_MAX_TRIANGLES,
} from "./mcpAppPreview";

function decode(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

describe("flattenPreviewGroups", () => {
  it("concatenates faces with index offsets and skips empty faces", () => {
    const mesh = flattenPreviewGroups([
      {
        faces: [
          { buffers: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) } },
          { buffers: { positions: new Float32Array([2, 2, 2, 3, 2, 2, 2, 3, 2]), indices: new Uint32Array([0, 1, 2]) } },
        ],
      },
      { faces: [{ buffers: { positions: new Float32Array([9, 9, 9]), indices: new Uint32Array() } }] },
    ]);
    expect(Array.from(mesh.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 2, 2, 3, 2, 2, 2, 3, 2, 9, 9, 9]);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("buildPreviewPage", () => {
  const cube = (): { positions: Float32Array; indices: Uint32Array } => ({
    positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 5]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });

  it("quantises positions relative to the bbox and reports the step exactly", () => {
    const page = buildPreviewPage(cube());
    expect(page.vertexCount).toBe(4);
    expect(page.triangleCount).toBe(2);
    expect(page.min).toEqual([0, 0, 0]);
    expect(page.extent).toEqual([10, 20, 5]);
    expect(page.quantStep).toBeCloseTo(20 / 65535, 12);
    const q = new Uint16Array(decode(page.positionsBase64).buffer);
    expect(q.length).toBe(12);
    expect([q[3], q[4], q[5]]).toEqual([65535, 0, 0]);
    expect([q[6], q[7], q[8]]).toEqual([0, 65535, 0]);
    expect([q[9], q[10], q[11]]).toEqual([0, 0, Math.round((5 / 5) * 65535)]);
    const idx = new Uint16Array(decode(page.indicesBase64).buffer);
    expect(Array.from(idx)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(page.indexType).toBe("u16");
  });

  it("builds the static MCP Apps shell used by the tool-level ui/resourceUri and keeps the webview fixture in sync", () => {
    const shell = buildPreviewAppShell();
    expect(shell).toContain("ui/initialize");
    expect(shell).toContain("ui/notifications/initialized");
    expect(shell).toContain("ui/notifications/tool-result");
    expect(shell).toContain("cad-preview/preview-data");
    expect(shell).toContain("__cadPreviewStart");
    expect(shell).not.toMatch(/https?:\/\//);
    const fixture = readFileSync(path.resolve(__dirname, "..", "scripts", "webview-test", "preview-shell.html"), "utf8");
    expect(fixture).toBe(shell);
  });

  it("encodes self-contained HTML with the data block and a WebGL viewer, within the cap", () => {
    const page = buildPreviewPage(cube());
    expect(page.html).toContain('<!doctype html>');
    expect(page.html).toContain('id="preview-data"');
    expect(page.html).toContain(page.positionsBase64);
    expect(JSON.parse(page.dataJson)).toMatchObject({ vertexCount: 4, triangleCount: 2, indexType: "u16" });
    expect(page.html).toContain("getContext(\"webgl\"");
    expect(page.html).toContain("drawElements");
    expect(page.html).not.toMatch(/https?:\/\//);
    expect(page.pageBytes).toBe(Buffer.byteLength(page.html, "utf8"));
    expect(() => buildPreviewPage(cube(), { maxPageBytes: 512 })).toThrow(/above the 512-byte ceiling/);
  });

  it("switches to u32 indices when the vertex count exceeds 65535", () => {
    const n = 65536;
    const positions = new Float32Array(n * 3);
    const indices = new Uint32Array([0, 1, n - 1]);
    const page = buildPreviewPage({ positions, indices });
    expect(page.indexType).toBe("u32");
    const idx = new Uint32Array(decode(page.indicesBase64).buffer);
    expect(Array.from(idx)).toEqual([0, 1, n - 1]);
  });

  it("refuses empty and above-ceiling meshes", () => {
    expect(() => buildPreviewPage({ positions: new Float32Array(0), indices: new Uint32Array(0) })).toThrow(/no triangles/);
    const indices = new Uint32Array((PREVIEW_MAX_TRIANGLES + 1) * 3);
    expect(() => buildPreviewPage({ positions: new Float32Array([0, 0, 0]), indices })).toThrow(/above the inline preview ceiling/);
  });
});

describe("preview resource store", () => {
  beforeEach(() => clearPreviewPages());

  it("stores content-addressed pages, refreshes LRU on read and lists them", () => {
    const id1 = storePreviewPage("<html>a</html>");
    const id2 = storePreviewPage("<html>b</html>", "B");
    expect(id1).not.toBe(id2);
    expect(readPreviewPage(id1)).toBe("<html>a</html>");
    // Reading id1 refreshes it to most-recently-used.
    expect(listPreviewPages().map((p) => p.uri)).toEqual([`ui://cad-preview/preview/${id2}`, `ui://cad-preview/preview/${id1}`]);
    expect(readPreviewPage("missing")).toBeUndefined();
  });

  it("evicts the oldest page past the cap", () => {
    const first = storePreviewPage("<html>first</html>");
    for (let i = 0; i < 40; i++) storePreviewPage(`<html>${i}</html>`);
    expect(readPreviewPage(first)).toBeUndefined();
    expect(listPreviewPages().length).toBe(32);
  });
});
