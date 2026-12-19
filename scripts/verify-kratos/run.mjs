#!/usr/bin/env node
/**
 * Real-Kratos validation runner for the MDPA decks CAD-Preview writes
 * (roadmap 1.1 verification-debt burn-down, increment 12).
 *
 * Generates the three decks from the real built MCP server (`examples/STP/block.stp`
 * as the known 3x4x5 block):
 *   - an all-hexahedra hanging-node octree with multi-point constraints,
 *   - meshcad + prismLayers (756 wedges + 367 fill tetrahedra),
 *   - a 4-rank KaHIP-partitioned MDPA,
 * then imports every deck through a real Kratos `ModelPartIO` via
 * `scripts/verify-kratos/check.py`.
 *
 * Usage:
 *   npm run build
 *   KRATOS_PYTHONPATH=/path/to/Kratos/bin/Release node scripts/verify-kratos/run.mjs
 *
 * Prerequisite: `python3` with `KratosMultiphysics` importable from
 * `KRATOS_PYTHONPATH` (a built Kratos `bin/Release` directory). The integration
 * suite runs this case when `KRATOS_PYTHONPATH` is set; CI without a Kratos
 * build skips it and reports the skip.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVER = path.join(ROOT, "dist", "mcp-server.js");
const CHECK = path.join(ROOT, "scripts", "verify-kratos", "check.py");

function kratosPythonPath() {
  const argIndex = process.argv.indexOf("--pythonpath");
  if (argIndex >= 0 && process.argv[argIndex + 1]) return process.argv[argIndex + 1];
  return process.env.KRATOS_PYTHONPATH ?? "";
}

const pythonPath = kratosPythonPath();
if (!pythonPath || !fs.existsSync(pythonPath)) {
  console.error(
    "KRATOS_UNAVAILABLE: set KRATOS_PYTHONPATH to a built Kratos bin/Release directory " +
      "(python3 must import KratosMultiphysics from it)."
  );
  process.exit(64);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-preview-kratos-verify-"));
let shuttingDown = false;

function killChild(child) {
  try {
    child?.kill();
  } catch {
    /* ignore */
  }
}

function fail(message, child) {
  console.error(`✗ ${message}`);
  shuttingDown = true;
  killChild(child);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}

const server = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
server.stderr.on("data", () => {});
server.on("exit", (code) => {
  if (!shuttingDown) fail(`mcp-server exited early (code ${code})`, server);
});

let nextId = 1;
const pending = new Map();
let buffer = "";
server.stdout.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let nl;
  while ((nl = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, nl);
    buffer = buffer.slice(nl + 1);
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      fail(`non-JSON line on server stdout: ${line.slice(0, 200)}`, server);
    }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  }
});

function request(method, params, timeoutMs = 300_000) {
  const id = nextId++;
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out after ${timeoutMs} ms`)), timeoutMs);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });
}

function notify(method, params) {
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: undefined, method, params }) + "\n");
}

async function call(name, args) {
  const result = await request("tools/call", { name, arguments: args });
  if (result.isError) throw new Error(`${name}: ${result.content?.[0]?.text ?? ""}`);
  return JSON.parse(result.content?.[0]?.text ?? "");
}

function runPython() {
  return new Promise((resolve, reject) => {
    const py = spawn("python3", [CHECK, dir], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PYTHONPATH: pythonPath },
    });
    let out = "";
    let err = "";
    py.stdout.on("data", (c) => { out += c.toString("utf8"); });
    py.stderr.on("data", (c) => { err += c.toString("utf8"); });
    py.on("error", reject);
    py.on("exit", (code) => resolve({ code, out, err }));
  });
}

try {
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "verify-kratos", version: "0" },
  });
  notify("notifications/initialized", {});

  const block = path.join(ROOT, "examples", "STP", "block.stp");
  await call("export_mesh", {
    path: block,
    format: "mdpaElements",
    outputPath: path.join(dir, "octree-hanging.mdpa"),
    options: { engine: "octree", octreeMaxLevel: 4, octreeTransition: "hanging" },
  });
  await call("export_mesh", {
    path: block,
    format: "mdpaElements",
    outputPath: path.join(dir, "part-kahip.mdpa"),
    options: { sizeMin: 0, sizeMax: 1, mdpaRanks: 4, mdpaPartitionMethod: "kahip" },
  });
  await call("export_mesh", {
    path: block,
    format: "mdpaElements",
    outputPath: path.join(dir, "meshcad-prism.mdpa"),
    options: { engine: "meshcad", sizeMax: 1, prismLayers: { firstHeight: 0.05, numLayers: 3, growth: 1.2 } },
  });

  shuttingDown = true;
  killChild(server);

  const result = await runPython();
  if (result.code !== 0) {
    process.stderr.write(result.err);
    process.stderr.write(result.out);
    fail(`Kratos check failed with exit code ${result.code}`, null);
  }
  const line = result.out.split("\n").find((l) => l.startsWith("KRATOS_VERIFY_RESULT:"));
  if (!line) fail(`Kratos check produced no result line:\n${result.out}\n${result.err}`, null);
  const facts = JSON.parse(line.slice("KRATOS_VERIFY_RESULT:".length));
  console.log(JSON.stringify(facts, null, 2));
  console.log(
    `✓ Kratos ${facts.hanging.nodes}-node hanging octree (${facts.hanging.constraints} constraints), ` +
      `${facts.prism.wedges} wedges + ${facts.prism.tets} tets (volume ${facts.prism.totalVolume}), ` +
      `${facts.partitioned.ranks}-rank partition (${facts.partitioned.uniqueElements} cells, volume ${facts.partitioned.totalVolume}) imported`
  );
} catch (err) {
  fail(err instanceof Error ? err.message : String(err), server);
} finally {
  shuttingDown = true;
  killChild(server);
  fs.rmSync(dir, { recursive: true, force: true });
}
