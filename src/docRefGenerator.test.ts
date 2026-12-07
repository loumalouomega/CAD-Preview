import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  extractGeneratedIsland,
  generateEditOpsIsland,
  generateMcpToolsIsland,
} from "./docRefGenerator";
import { MCP_WRITE_TOOLS, REGISTERED_TOOLS } from "./mcpServer";
import { OP_PARAM_DOCS } from "./opCommands";

const ROOT = path.resolve(__dirname, "..");

describe("generated operation and tool reference", () => {
  it("doc/edit-ops-reference.md EDIT_OPS island matches live OP_PARAM_DOCS and opCatalog", () => {
    const doc = fs.readFileSync(path.join(ROOT, "doc", "edit-ops-reference.md"), "utf8");
    const committed = extractGeneratedIsland(doc, "EDIT_OPS");
    expect(committed).not.toBeNull();
    const fresh = generateEditOpsIsland();
    expect(committed).toBe(fresh);
    const kindCount = Object.keys(OP_PARAM_DOCS).length;
    expect(committed).toContain(`Total edit op kinds: **${kindCount}**.`);
  });

  it("doc/mcp-server.md MCP_TOOLS island matches live REGISTERED_TOOLS", () => {
    const doc = fs.readFileSync(path.join(ROOT, "doc", "mcp-server.md"), "utf8");
    const committed = extractGeneratedIsland(doc, "MCP_TOOLS");
    expect(committed).not.toBeNull();
    const fresh = generateMcpToolsIsland(REGISTERED_TOOLS, MCP_WRITE_TOOLS);
    expect(committed).toBe(fresh);
    expect(committed).toContain(`Total registered MCP tools: **${REGISTERED_TOOLS.length}**.`);
  });

  it("REGISTERED_TOOLS count matches mcp-smoke tools/list expectation and every write tool is registered", () => {
    const registeredNames = new Set(REGISTERED_TOOLS.map((t) => t.name));
    expect(registeredNames.size).toBe(REGISTERED_TOOLS.length);
    expect([...MCP_WRITE_TOOLS].filter((w) => !registeredNames.has(w))).toEqual([]);
    const smoke = fs.readFileSync(path.join(ROOT, "scripts", "mcp-smoke", "run.mjs"), "utf8");
    const m = smoke.match(/tools\.length\s*===\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(REGISTERED_TOOLS.length).toBe(Number(m![1]));
  });
});
