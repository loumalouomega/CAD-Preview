/**
 * Regenerates the marked documentation islands in `doc/edit-ops-reference.md`
 * and `doc/mcp-server.md` from the live TypeScript registries.
 *
 * Usage: `npm run docs:gen`
 */
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { createRequire } from "module";
import * as esbuild from "esbuild";
import { WASM_EXTERNALS, wasmPathPlugin } from "./nodeBundleConfig.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

async function loadModules() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-doc-gen-"));
  const entry = path.join(tmpDir, "entry.ts");
  const outfile = path.join(tmpDir, "bundle.cjs");
  fs.writeFileSync(
    entry,
    [
      `export { generateEditOpsIsland, generateMcpToolsIsland, replaceGeneratedIsland } from ${JSON.stringify(path.join(ROOT, "src", "docRefGenerator.ts"))};`,
      `export { REGISTERED_TOOLS, MCP_WRITE_TOOLS } from ${JSON.stringify(path.join(ROOT, "src", "mcpServer.ts"))};`,
    ].join("\n")
  );
  try {
    await esbuild.build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node20",
      external: [...WASM_EXTERNALS, "playwright", "playwright-core"],
      plugins: [wasmPathPlugin],
      logLevel: "silent",
    });
    const req = createRequire(import.meta.url);
    return req(outfile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  process.env.CAD_PREVIEW_MCP_NO_START = "1";
  const {
    generateEditOpsIsland,
    generateMcpToolsIsland,
    replaceGeneratedIsland,
    REGISTERED_TOOLS,
    MCP_WRITE_TOOLS,
  } = await loadModules();

  const editOpsPath = path.join(ROOT, "doc", "edit-ops-reference.md");
  const editOpsDoc = fs.readFileSync(editOpsPath, "utf8");
  const nextEditOps = replaceGeneratedIsland(editOpsDoc, "EDIT_OPS", generateEditOpsIsland());
  fs.writeFileSync(editOpsPath, nextEditOps, "utf8");

  const mcpPath = path.join(ROOT, "doc", "mcp-server.md");
  const mcpDoc = fs.readFileSync(mcpPath, "utf8");
  const nextMcp = replaceGeneratedIsland(
    mcpDoc,
    "MCP_TOOLS",
    generateMcpToolsIsland(REGISTERED_TOOLS, MCP_WRITE_TOOLS)
  );
  fs.writeFileSync(mcpPath, nextMcp, "utf8");

  console.log(`Updated doc/edit-ops-reference.md and doc/mcp-server.md (${REGISTERED_TOOLS.length} MCP tools).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
