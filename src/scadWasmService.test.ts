import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  MAX_WASM_LIBRARY_FILES,
  ScadWasmFallbackError,
  convertScadViaWasm,
  renderScadTextSvg,
  libraryFolderFor,
} from "./scadWasmService";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cad-scad-wasm-test-"));
}

function writeChain(dir: string, prefix: string, count: number, insideName = path.basename(prefix)): void {
  fs.mkdirSync(path.join(dir, path.dirname(prefix)), { recursive: true });
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? `include <${insideName}${i + 1}.scad>\n` : "";
    fs.writeFileSync(path.join(dir, `${prefix}${i}.scad`), `${next}cube(${i + 1});\n`);
  }
}

describe("libraryFolderFor", () => {
  it("returns the longest containing declared root and null for local files", () => {
    const roots = ["/lib", "/lib/nested"];
    expect(libraryFolderFor("/lib/BOSL2/std.scad", roots)).toBe("/lib");
    expect(libraryFolderFor("/lib/nested/a.scad", roots)).toBe("/lib/nested");
    expect(libraryFolderFor("/work/model.scad", roots)).toBeNull();
    expect(libraryFolderFor("/library/other.scad", roots)).toBeNull();
  });
});

describe("convertScadViaWasm staging caps", () => {
  it("keeps the local include cap (20 files / 1 MB)", async () => {
    const dir = tempDir();
    try {
      const source = path.join(dir, "model.scad");
      writeChain(dir, "inc/local", 21);
      fs.writeFileSync(source, `include <inc/local0.scad>\ncube(1);\n`);
      const err = await convertScadViaWasm("/nonexistent-ext", source).catch((e) => e);
      expect(err).toBeInstanceOf(ScadWasmFallbackError);
      expect((err as Error).message).toMatch(/more than 20 include files/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gives each declared library folder its own budget, so two folders may exceed the local 20-file cap together", async () => {
    const dir = tempDir();
    try {
      const libRoot = path.join(dir, "libs");
      writeChain(libRoot, "A/part", 15);
      writeChain(libRoot, "B/part", 15);
      const source = path.join(dir, "model.scad");
      fs.writeFileSync(source, `include <A/part0.scad>\ninclude <B/part0.scad>\ncube(1);\n`);
      const err = await convertScadViaWasm("/nonexistent-ext", source, { libraryPaths: [libRoot] }).catch((e) => e);
      expect(err).toBeInstanceOf(ScadWasmFallbackError);
      expect((err as Error).message).not.toMatch(/include files|staging cap/);
      expect((err as Error).message).toMatch(/OpenSCAD WASM (binary missing|unavailable)/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails over the per-folder file cap with the folder named", async () => {
    const dir = tempDir();
    try {
      const libRoot = path.join(dir, "libs");
      writeChain(libRoot, "Big/part", MAX_WASM_LIBRARY_FILES + 1);
      const source = path.join(dir, "model.scad");
      fs.writeFileSync(source, `include <Big/part0.scad>\ncube(1);\n`);
      const err = await convertScadViaWasm("/nonexistent-ext", source, { libraryPaths: [libRoot] }).catch((e) => e);
      expect(err).toBeInstanceOf(ScadWasmFallbackError);
      expect((err as Error).message).toMatch(new RegExp(`more than ${MAX_WASM_LIBRARY_FILES} include files from library folder`));
      expect((err as Error).message).toContain(libRoot);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates add_text inputs before touching the WASM or bundled font", async () => {
    await expect(renderScadTextSvg("/nonexistent-ext", "   ")).rejects.toThrow(/non-empty/);
    await expect(renderScadTextSvg("/nonexistent-ext", "A", { size: 0 })).rejects.toThrow(/positive number/);
    await expect(renderScadTextSvg("/nonexistent-ext", "A")).rejects.toThrow(/Bundled text font missing/);
  });

  it("ignores surface() in comments and skips the conservative scan for declared library wrappers", async () => {
    const dir = tempDir();
    try {
      const libRoot = path.join(dir, "libs");
      fs.mkdirSync(path.join(libRoot, "L"), { recursive: true });
      fs.writeFileSync(path.join(libRoot, "L", "w.scad"), "// surface() in a comment\nmodule _surface(file) surface(file=file);\n");
      const source = path.join(dir, "model.scad");
      fs.writeFileSync(source, "// import(\"nope.stl\") and surface()\ninclude <L/w.scad>\ncube(1);\n");
      const err = await convertScadViaWasm("/nonexistent-ext", source, { libraryPaths: [libRoot] }).catch((e) => e);
      expect(err).toBeInstanceOf(ScadWasmFallbackError);
      expect((err as Error).message).toMatch(/OpenSCAD WASM binary missing|OpenSCAD WASM unavailable/);
      expect((err as Error).message).not.toMatch(/import\(\)\/surface\(\)/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
