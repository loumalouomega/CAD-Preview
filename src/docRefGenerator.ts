/**
 * Pure doc-island generator for `doc/edit-ops-reference.md` and `doc/mcp-server.md`
 * (roadmap "Generated operation and tool reference").
 *
 * Reads the live registries (`OP_PARAM_DOCS`, `opCatalog.ts`, `BREP_ONLY_OPS`,
 * `TOPOLOGY_CHANGING_OPS`, and the MCP tool registrations) and emits deterministic
 * markdown tables bounded by `<!-- GENERATED:<NAME>:START -->` / `<!-- GENERATED:<NAME>:END -->`
 * markers so `docRefGenerator.test.ts` fails whenever code and docs drift.
 */
import { BREP_ONLY_OPS, TOPOLOGY_CHANGING_OPS, type EditOpKind } from "./editOps";
import { OP_PARAM_DOCS } from "./opCommands";
import { allCatalogEntries } from "./webview/opCatalog";

export interface RegisteredToolParam {
  name: string;
  type: string;
  required: boolean;
  defaultValue?: string;
}

export interface RegisteredToolMeta {
  name: string;
  description: string;
  params: RegisteredToolParam[];
}

const escapeCell = (s: string): string =>
  s
    .replace(/\|/g, "\\|")
    .replace(/\r?\n+/g, " ")
    .trim()
    .split(/(`[^`]*`)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/</g, "&lt;").replace(/>/g, "&gt;")))
    .join("");

const firstSentence = (s: string): string => {
  const clean = s.replace(/\s+/g, " ").trim();
  const m = clean.match(/^(.+?[.!?])(?:\s|$)/);
  return m ? m[1] : clean;
};

interface ZodDefLike {
  type?: string;
  innerType?: unknown;
  defaultValue?: unknown;
  entries?: Record<string, unknown>;
  element?: unknown;
  options?: unknown[];
  values?: unknown[];
  value?: unknown;
}

function zodDef(schema: unknown): ZodDefLike | null {
  if (!schema || typeof schema !== "object") return null;
  const s = schema as { _zod?: { def?: ZodDefLike }; _def?: ZodDefLike };
  return s._zod?.def ?? s._def ?? null;
}

/** Extracts a concise, human-readable type + required flag from a Zod v4 schema. */
export function summarizeZodParam(schema: unknown): { type: string; required: boolean; defaultValue?: string } {
  let required = true;
  let defaultValue: string | undefined;
  let cur: unknown = schema;
  for (let i = 0; i < 8; i++) {
    const d = zodDef(cur);
    if (!d) break;
    if (d.type === "optional" || d.type === "nullable") {
      required = false;
      cur = d.innerType;
      continue;
    }
    if (d.type === "default") {
      required = false;
      const dv = typeof d.defaultValue === "function" ? (d.defaultValue as () => unknown)() : d.defaultValue;
      if (dv !== undefined) defaultValue = JSON.stringify(dv);
      cur = d.innerType;
      continue;
    }
    break;
  }
  const type = describeZodCore(cur);
  return { type, required, ...(defaultValue !== undefined ? { defaultValue } : {}) };
}

function describeZodCore(schema: unknown, depth = 0): string {
  if (depth > 4) return "unknown";
  const d = zodDef(schema);
  if (!d || !d.type) return "unknown";
  switch (d.type) {
    case "string":
    case "number":
    case "boolean":
    case "any":
    case "unknown":
      return d.type;
    case "int":
      return "integer";
    case "literal":
      return d.value !== undefined ? JSON.stringify(d.value) : Array.isArray(d.values) ? d.values.map((v) => JSON.stringify(v)).join("\\|") : "literal";
    case "enum": {
      const vals = d.entries ? Object.keys(d.entries) : Array.isArray(d.values) ? d.values.map(String) : [];
      return vals.length > 0 ? vals.map((v) => `\`${v}\``).join(" \\| ") : "enum";
    }
    case "array":
      return `${describeZodCore(d.element, depth + 1)}[]`;
    case "tuple":
      return "tuple";
    case "object":
      return "object";
    case "record":
      return "record";
    case "union": {
      const opts = Array.isArray(d.options) ? d.options.map((o) => describeZodCore(o, depth + 1)) : [];
      return opts.length > 0 ? opts.join(" \\| ") : "union";
    }
    default:
      return d.type;
  }
}

/**
 * Generates the markdown table for `doc/edit-ops-reference.md` from
 * `OP_PARAM_DOCS`, `opCatalog.ts`, `BREP_ONLY_OPS`, and `TOPOLOGY_CHANGING_OPS`.
 */
export function generateEditOpsIsland(): string {
  const catalogByKind = new Map<EditOpKind, { labels: string[]; keys: string[] }>();
  for (const e of allCatalogEntries()) {
    for (const k of e.kinds) {
      let slot = catalogByKind.get(k);
      if (!slot) {
        slot = { labels: [], keys: [] };
        catalogByKind.set(k, slot);
      }
      slot.labels.push(e.label);
      if (e.key) slot.keys.push(e.key);
    }
  }

  const kinds = Object.keys(OP_PARAM_DOCS) as EditOpKind[];
  const lines: string[] = [
    `Total edit op kinds: **${kinds.length}**.`,
    "",
    "| Op kind | Catalogue button | Key | Engines | Topology-changing | Parameters |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const kind of kinds) {
    const cat = catalogByKind.get(kind);
    const button = cat ? cat.labels.join(" / ") : "Agent-only";
    const key = cat && cat.keys.length > 0 ? cat.keys.map((k) => `\`${k}\``).join(" / ") : "—";
    const engines = BREP_ONLY_OPS.has(kind) ? "B-rep only" : "B-rep + Mesh";
    const topo = TOPOLOGY_CHANGING_OPS.has(kind) ? "yes" : "no";
    const params = `\`${OP_PARAM_DOCS[kind].replace(/`/g, "'").replace(/\|/g, "\\|").replace(/\r?\n+/g, " ").trim()}\``;
    lines.push(`| \`${kind}\` | ${escapeCell(button)} | ${key} | ${engines} | ${topo} | ${params} |`);
  }
  return lines.join("\n");
}

/**
 * Generates the markdown table for `doc/mcp-server.md` from the live
 * `REGISTERED_TOOLS` list collected in `src/mcpServer.ts`.
 */
export function generateMcpToolsIsland(
  tools: readonly RegisteredToolMeta[],
  writeTools: ReadonlySet<string>
): string {
  const lines: string[] = [
    `Total registered MCP tools: **${tools.length}**.`,
    "",
    "| Tool | Writes | Parameters | Summary |",
    "| --- | --- | --- | --- |",
  ];
  for (const tool of tools) {
    const writes = writeTools.has(tool.name) ? "yes" : "no";
    const params =
      tool.params.length === 0
        ? "*(none)*"
        : tool.params
            .map((p) => {
              const req = p.required ? "" : "?";
              const def = p.defaultValue !== undefined ? ` = ${p.defaultValue}` : "";
              return `\`${p.name}${req}\` (${p.type}${def})`;
            })
            .join(", ");
    lines.push(`| \`${tool.name}\` | ${writes} | ${escapeCell(params)} | ${escapeCell(firstSentence(tool.description))} |`);
  }
  return lines.join("\n");
}

const startMarker = (name: string): string => `<!-- GENERATED:${name}:START -->`;
const endMarker = (name: string): string => `<!-- GENERATED:${name}:END -->`;

export function extractGeneratedIsland(markdown: string, name: string): string | null {
  const start = startMarker(name);
  const end = endMarker(name);
  const i = markdown.indexOf(start);
  if (i === -1) return null;
  const j = markdown.indexOf(end, i + start.length);
  if (j === -1) return null;
  return markdown.slice(i + start.length, j).trim();
}

export function replaceGeneratedIsland(markdown: string, name: string, body: string): string {
  const start = startMarker(name);
  const end = endMarker(name);
  const i = markdown.indexOf(start);
  if (i === -1) throw new Error(`Missing start marker ${start}`);
  const j = markdown.indexOf(end, i + start.length);
  if (j === -1) throw new Error(`Missing end marker ${end}`);
  return `${markdown.slice(0, i + start.length)}\n${body.trim()}\n${markdown.slice(j)}`;
}
