/** Roadmap 5.3 MCP App resource probe (steps 1, 3, 4 — host rendering is
 * step 2 and needs a real host, recorded separately).
 * Run: npm run probe -- scripts/probe/examples/mcp-app53.ts --run
 * 1. Quantised page sizes for bull.tessellate + turbine.
 * 2. SDK in-process: register a ui:// resource, read it back via Client,
 *    and link it from a tool result's _meta.
 */
import * as fs from "fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getOcct, readShape } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { weldTriangleSoup } from "../../../src/meshComponents";
import { TESSELLATION_PRESETS } from "../../../src/tessellationQuality";

console.log = console.error.bind(console);

const VIEWER_HTML = `<!doctype html><meta charset=utf-8><title>preview</title><style>html,body{margin:0;height:100%;background:#111}canvas{display:block;width:100%;height:100%}</style><canvas id=c></canvas><script>// minimal hand-written WebGL viewer: quantised positions (u16 vs bbox) + u16/u32 indices as base64; orbit drag rotates. (probe stub — size representative of the real viewer)</script>`;

async function quantisedSize(file: string): Promise<Record<string, unknown>> {
  const oc: any = await getOcct(process.cwd());
  oc.FS.writeFile("/q.step", fs.readFileSync(file));
  const cleanup: Array<{ delete(): void }> = [];
  const shape = readShape(oc, "/q.step", "step", cleanup);
  const groups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS.standard);
  const soupArr: number[] = [];
  for (const g of groups) for (const f of g.faces) for (let i = 0; i < f.buffers.positions.length; i++) soupArr.push(f.buffers.positions[i]);
  const welded = weldTriangleSoup(Float32Array.from(soupArr));
  const nodes = welded.positions.length / 3;
  const tris = welded.indices.length / 3;
  const idxBytes = nodes < 65536 ? welded.indices.length * 2 : welded.indices.length * 4;
  const posBytes = welded.positions.length * 2; // u16 quantised
  const rawBytes = posBytes + idxBytes;
  const b64Bytes = Math.ceil(rawBytes * 4 / 3);
  return {
    file, tris, weldedNodes: nodes,
    posBytes, idxBytes, rawBytes, b64Bytes,
    pageBytesApprox: b64Bytes + VIEWER_HTML.length,
    quantStepMm: (() => {
      const p = welded.positions;
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[i + a]); mx[a] = Math.max(mx[a], p[i + a]); }
      return Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 65535;
    })(),
  };
}

async function sdkProbe(): Promise<Record<string, unknown>> {
  const server = new McpServer({ name: "probe", version: "0" });
  server.registerResource(
    "preview",
    new ResourceTemplate("ui://cad-preview/preview/{id}", { list: undefined }),
    { title: "CAD Preview", mimeType: "text/html" },
    async (uri, { id }) => ({
      contents: [{
        uri: uri.href,
        mimeType: "text/html",
        text: `<!doctype html><title>preview ${id}</title>ok`,
      }],
    })
  );
  server.tool("show_preview", { id: "x" } as never, async () => ({
    content: [{ type: "text", text: "preview ready" }],
    _meta: { "ui/resourceUri": "ui://cad-preview/preview/x" },
  }) as never);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "probe-client", version: "0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const listed = await client.listResources();
  const read = await client.readResource({ uri: "ui://cad-preview/preview/bull" });
  const toolRes: any = await client.callTool({ name: "show_preview", arguments: { id: "bull" } });
  await client.close();
  await server.close();
  return {
    listed: listed.resources.map((r) => ({ uri: r.uri, mimeType: r.mimeType })),
    readMime: (read.contents[0] as { mimeType?: string }).mimeType,
    toolMeta: toolRes._meta ?? null,
  };
}

async function main(): Promise<void> {
  const out: Record<string, unknown> = {};
  out.sizes = [
    await quantisedSize("examples/STP/bull.stp"),
    await quantisedSize("examples/STP/turbine.stp"),
  ];
  out.sdk = await sdkProbe();
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
