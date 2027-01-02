/**
 * The host-side integration suite — the half `scripts/webview-test/` cannot
 * reach.
 *
 * Playwright drives the webview and nothing else: quick-picks, save dialogs,
 * `vscode.workspace.fs`, custom-editor registration, the file watchers and the
 * command palette all live in the extension host process. This suite runs
 * INSIDE a real VS Code instance (launched by `../runTest.ts` via
 * `@vscode/test-electron`), so it can call the `vscode` API directly.
 *
 * **No mocha.** `@vscode/test-electron` only requires this module to export a
 * `run(): Promise<void>` that rejects on failure — it does not mandate a test
 * framework. Hand-rolled `assert`/`fail` and a `CASES` list keep this
 * consistent with `scripts/mcp-smoke/run.mjs`, `scripts/perf/run.mjs` and
 * `scripts/webview-test/run.mjs`, and avoid a second framework beside vitest.
 *
 * **Modal UI is driven by stubbing `vscode.window.*`** — see `modalStubs.ts`
 * for why that is the right seam and why it needs no production change.
 *
 * **Nothing here writes inside the repo.** Every case that produces output
 * copies its fixture into a fresh temp dir first, mirroring
 * `scripts/mcp-smoke/run.mjs`'s discipline, and the CAD source is byte-compared
 * afterwards to hold this codebase's read-only invariant.
 *
 * **What is still F5-only** (narrower than it was — the quick-pick/save-dialog
 * chains above are now covered): the Export command's mesh targets end to end
 * through the save dialog (the serialization itself IS covered by the webview
 * harness; the host's save/write half is covered for B-rep targets — but the
 * join of the two, in one VS Code, is not); FE-mesh export for mesh-format
 * sources (the command covers B-rep sources; a mesh source's geometry lives in
 * the webview); whether the render looks *right* (framing invariants catch a
 * blank/off-screen/full-bleed viewport, not shading/colour); and anything
 * needing a real user gesture through VS Code chrome (menus, drag-and-drop,
 * the orientation gizmo).
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { installModalStubs, setInfoButtonAnswer, pick, save, cancel, input, open as openAnswer, waitForFile, waitFor, labelOffered, messageIncludes, type ModalAnswer } from "./modalStubs";
import { unzipSync, strFromU8 } from "fflate";
import { spawn } from "child_process";
import { writeParts } from "../../../src/partsStore";
import { serializeEditsJson } from "../../../src/editsSidecar";
import { hashBytes, serializeSaveJournal } from "../../../src/saveJournal";
import { writePlanes } from "../../../src/planesStore";
import { writeCustomBackup, restoreCustomBackup } from "../../../src/customBackup";
import { ModelsTreeDataProvider } from "../../../src/modelsView";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";
import { parsePartsJson } from "../../../src/partsSidecar";

const EXTENSION_ID = "kratos-multiphysics.cad-preview";
const VIEW_TYPE = "cad-preview.mesh";

/**
 * The `ExtensionMode.Test` seam (`src/extension.ts`) — the only way to reach
 * `saveCustomDocument`/`revertCustomDocument` joins from the host side. The
 * suite cannot push ops through the webview, so without this the Ctrl+S path
 * (as opposed to the Export-menu path) would be entirely uncovered.
 */
interface SaveTestApi {
  onDidPostMessage?: vscode.Event<{ type: string }>;
  saveDocument?: (uri: vscode.Uri) => Promise<void>;
  revertDocument?: (uri: vscode.Uri) => Promise<void>;
  markDirtyDocument?: (uri: vscode.Uri) => void;
  simulateWebviewMessage?: (uri: vscode.Uri, msg: unknown) => Promise<void>;
  setExportMeshStub?: (stub: ((format: string) => Uint8Array | undefined) | undefined) => void;
  setOpenExternalStub?: (stub: ((url: string) => void) | undefined) => void;
  setSheetFormAnswer?: (answer: ((opts: unknown) => Promise<unknown>) | undefined) => void;
}

async function saveTestApi(): Promise<SaveTestApi | undefined> {
  // The activation case normally runs first, but a filtered run
  // (`/tmp/cad-preview-test-only`) may reach here without it — activate
  // explicitly so the seam is available either way.
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  if (ext && !ext.isActive) await ext.activate();
  return ext?.exports as SaveTestApi | undefined;
}

/**
 * Calls one headless MCP tool from a freshly spawned `dist/mcp-server.js`
 * through the real IDE executable with `ELECTRON_RUN_AS_NODE=1` (the launch
 * recipe the registration snippet uses), so a live-WASM tool can be asserted
 * end to end from inside the extension host without touching any UI state.
 */
async function callMcpToolFromExtensionHost(extensionPath: string, name: string, args: Record<string, unknown>): Promise<any> {
  const server = path.join(extensionPath, "dist", "mcp-server.js");
  const child = spawn(process.execPath, [server], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  let stderr = "";
  child.stderr.on("data", (c) => { stderr = (stderr + c.toString("utf8")).slice(-4000); });
  let buffer = "";
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        for (const p of pending.values()) p.reject(new Error(`non-JSON stdout from mcp-server: ${line.slice(0, 200)}`));
        pending.clear();
        continue;
      }
      if (msg.id != null && pending.has(msg.id)) {
        const waiter = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(`MCP error: ${JSON.stringify(msg.error)}`));
        else waiter.resolve(msg.result);
      }
    }
  });
  const request = (method: string, params: unknown, timeoutMs = 120000): Promise<any> => {
    const id = nextId++;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out after ${timeoutMs} ms${stderr ? ` — ${stderr}` : ""}`)), timeoutMs);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
  };
  try {
    await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "cad-preview-integration", version: "0" },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const result = await request("tools/call", { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.[0]?.text ?? `${name} returned isError`);
    return JSON.parse(result.content?.[0]?.text ?? "null");
  } finally {
    try { child.kill(); } catch { /* already gone */ }
  }
}

/** Smallest x-coordinate across every mesh of the last `geometry` post seen. */
function minXOfPosts(seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }>): number | null {
  const last = [...seen].reverse().find((m) => m.type === "geometry" && Array.isArray(m.meshes));
  if (!last?.meshes) return null;
  let min = Infinity;
  for (const mesh of last.meshes) {
    if (!mesh.positions) continue;
    const buf = Buffer.from(mesh.positions, "base64");
    const arr = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    for (let i = 0; i < arr.length; i += 3) if (arr[i] < min) min = arr[i];
  }
  return min === Infinity ? null : min;
}

/**
 * The world-space bounding box of the last `geometry` post seen, as
 * `{min, max}` in millimetres.
 *
 * The viewer's own unit is millimetres and the host posts model-space
 * millimetres, so an extent here is directly comparable with a fixture's
 * documented size — which is what makes it usable as an *assertion* rather
 * than a smoke signal ("the model changed" proves nothing; "the plate is now
 * 60 mm wide" does).
 */
function extentOfPosts(seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }>): { min: number[]; max: number[] } | null {
  const last = [...seen].reverse().find((m) => m.type === "geometry" && Array.isArray(m.meshes));
  if (!last?.meshes) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of last.meshes) {
    if (!mesh.positions) continue;
    const buf = Buffer.from(mesh.positions, "base64");
    const arr = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    for (let i = 0; i < arr.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = arr[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
  }
  if (min.some((v) => !Number.isFinite(v))) return null;
  return { min, max };
}

/** Opens a document with the post observer attached from before the open. */
async function openAndWaitGeometry(
  file: string,
  api: SaveTestApi | undefined,
  seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }>
): Promise<boolean> {
  const sub = api?.onDidPostMessage?.((m) => {
    seen.push(m as { type: string });
  });
  try {
    if (!(await openDocument(file))) return false;
    return await waitFor(() => seen.some((m) => m.type === "geometry"), 60000);
  } finally {
    sub?.dispose();
  }
}

function readSidecarJson(file: string): { ops?: unknown[]; bakedThrough?: unknown } {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Reads a JSON file, or `null` when it is missing or unreadable.
 *
 * Distinct from `readSidecarJson` on purpose: a case that ASSERTS a file was
 * written must fail as a clean assertion, not as an ENOENT exception thrown
 * half-way through the case (which would hide every later assertion and make
 * the failure read like a harness problem).
 */
function readJsonIfExists(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Marks the open CAD document dirty through the Test seam — what a webview
 * `editsChanged` post does in production and the suite cannot do any other
 * way. Beyond fidelity, a dirty tab is LOAD-BEARING for every save test:
 * the save's temp-sibling rename-overwrite momentarily reads as a file
 * delete, and VS Code auto-closes a *clean* tab on delete — the panel dies
 * mid-save and every later post throws "Webview is disposed". A real save
 * always runs on a dirty tab, so it never meets that path.
 */
function markDirty(api: SaveTestApi | undefined, file: string): void {
  api?.markDirtyDocument?.(vscode.Uri.file(file));
}

/**
 * Clears VS Code's dirty dot after a seam-driven save (which bypasses the
 * platform save flow that would clear it): a real save that bakes nothing
 * because the tail is empty. Without this, `closeAll` prompts to save.
 * Guarded on an active editor — with nothing open the platform save throws
 * "No custom document found", which is harness noise, not a product signal.
 */
async function clearDirtyViaNoopSave(): Promise<void> {
  if (!vscode.window.activeTextEditor && !vscode.window.tabGroups.activeTabGroup.activeTab) return;
  try {
    await vscode.commands.executeCommand("workbench.action.files.save");
  } catch {
    /* nothing dirty or nothing open — either way the dot is clear */
  }
  await sleep(500);
}

let failures = 0;
let checks = 0;

function assert(cond: boolean, message: string): void {
  checks++;
  if (cond) {
    console.log(`  ✓ ${message}`);
  } else {
    failures++;
    console.error(`  ✗ ${message}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repo root — this bundle runs from `test/integration/.build/`. */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const GID_FIXTURE = path.join(ROOT, "examples", "GiD", "two-tets.post.msh");
const GID_SIBLING = path.join(ROOT, "examples", "GiD", "two-tets.post.res");
const STEP_FIXTURE = path.join(ROOT, "examples", "STP", "block.stp");
const STL_FIXTURE = path.join(ROOT, "examples", "STL", "cube.stl");

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-preview-integration-"));
  tempDirs.push(dir);
  return dir;
}

/** Copies a fixture (and any siblings) into a temp dir; returns the copy's path. */
function stage(fixture: string, siblings: string[] = []): string {
  const dir = tempDir();
  const dest = path.join(dir, path.basename(fixture));
  fs.copyFileSync(fixture, dest);
  for (const s of siblings) fs.copyFileSync(s, path.join(dir, path.basename(s)));
  return dest;
}

/** Opens a document in the custom editor and waits for it to become the active tab. */
async function openDocument(file: string): Promise<boolean> {
  await vscode.commands.executeCommand("vscode.openWith", vscode.Uri.file(file), VIEW_TYPE);
  const ok = await waitFor(
    () => vscode.window.tabGroups.activeTabGroup.activeTab?.label === path.basename(file),
    20000
  );
  // The provider resolves the webview and loads geometry asynchronously; the
  // export commands need `activeSession` set and the model loaded.
  await sleep(4000);
  return ok;
}

async function closeAll(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await sleep(500);
}

/**
 * Runs `body` with modal answers scripted. Always restores the stubs, and fails
 * the case if answers were scripted but never consumed (which means the flow
 * took a different path than the test assumed).
 */
async function withModals(answers: ModalAnswer[], body: (session: ReturnType<typeof installModalStubs>) => Promise<void>): Promise<ReturnType<typeof installModalStubs>["record"]> {
  const session = installModalStubs(answers);
  try {
    await body(session);
  } finally {
    session.restore();
  }
  return session.record;
}

// ── Cases ─────────────────────────────────────────────────────────────────
const CASES: Array<{ name: string; run: () => Promise<void> }> = [];
const test = (name: string, run: () => Promise<void>) => CASES.push({ name, run });

test("the extension is installed, activates, and registers its commands", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert(!!ext, `the extension is installed (${EXTENSION_ID})`);
  if (ext && !ext.isActive) await ext.activate();
  assert(ext?.isActive === true, "the extension activates without throwing");

  const commands = await vscode.commands.getCommands(true);
  for (const id of [
    "cad-preview.open", "cad-preview.compareModels", "cad-preview.whatsNew",
    "cad-preview.export", "cad-preview.saveAs", "cad-preview.exportSvg",
    "cad-preview.exportDxf", "cad-preview.savePreprocess", "cad-preview.loadPreprocess",
    "cad-preview.refreshModels", "cad-preview.new", "cad-preview.connectAgent", "cad-preview.openSample",
  ]) {
    assert(commands.includes(id), `command ${id} is registered`);
  }
});

test("l10n: host bundle and manifest resolve in the launched locale (multilingual UI probe step 2)", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert(!!ext, "the extension is installed");
  if (ext && !ext.isActive) await ext.activate();
  // The es branch runs when the launcher was asked for es
  // (CAD_PREVIEW_TEST_LOCALE=es with `ms-ceintl.vscode-language-pack-es`
  // installed under .vscode-test/extensions; see test/integration/runTest.ts
  // for the languagepacks.json seed); elsewhere the English source strings are
  // the expected resolution and keep the suite runnable without a pack.
  const wantEs = process.env.CAD_PREVIEW_TEST_LOCALE === "es";
  assert(
    vscode.env.language === (wantEs ? "es" : "en"),
    `vscode.env.language is "${wantEs ? "es" : "en"}" (got "${vscode.env.language}")`
  );
  // `vscode.l10n` is bound to the calling extension, so the test runner's own
  // namespace cannot resolve this extension's l10n bundle — drive the real
  // command handler in the extension (spaceMouseDisconnect calls l10n.t) and
  // assert the notification text the user would see.
  const record = await withModals([], async () => {
    await vscode.commands.executeCommand("cad-preview.spaceMouseDisconnect");
  });
  const wantText = wantEs ? "SpaceMouse desconectado." : "SpaceMouse disconnected.";
  assert(
    record.infos.includes(wantText),
    `l10n.t resolves in the extension's bundle (expected ${JSON.stringify(wantText)}; got ${JSON.stringify(record.infos)})`
  );
  // Manifest localisation: package.nls resolves to a {value, original} pair
  // under a non-default locale (plain string when the value is not localised).
  const cmd = ext?.packageJSON?.contributes?.commands?.find((c: { command: string }) => c.command === "cad-preview.openSample");
  const title = typeof cmd?.title === "string" ? cmd.title : cmd?.title?.value;
  const wantTitle = wantEs ? "CAD Preview: Abrir muestra…" : "CAD Preview: Open Sample…";
  assert(title === wantTitle, `manifest title resolves through package.nls (expected ${JSON.stringify(wantTitle)}, got ${JSON.stringify(cmd?.title)})`);
});

test("kratos: exported MDPA decks load in real Kratos 10.4.2 ModelPartIO (hanging constraints, prism volume, partition union)", async () => {
  // Environment-gated: CI has no Kratos build, so set KRATOS_PYTHONPATH to a
  // built Kratos bin/Release directory (python3 must import KratosMultiphysics)
  // to run the real-deck import check. The runner builds the three decks from
  // the real MCP server and imports each through Kratos' own ModelPartIO.
  const kratosPath = process.env.KRATOS_PYTHONPATH;
  if (!kratosPath || !fs.existsSync(kratosPath)) {
    console.log("kratos verification skipped: set KRATOS_PYTHONPATH to a built Kratos bin/Release directory");
    return;
  }
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert(!!ext, "the extension is installed");
  const script = path.join(ext!.extensionPath, "scripts", "verify-kratos", "run.mjs");
  assert(fs.existsSync(script), `the Kratos verification runner ships (${script})`);
  const result = await new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", KRATOS_PYTHONPATH: kratosPath },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => { out += c.toString("utf8"); });
    child.stderr.on("data", (c) => { err += c.toString("utf8"); });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, out, err }));
  });
  assert(
    result.code === 0,
    `the Kratos verification runner exits 0 (got ${result.code}): ${result.err.slice(-800)}\n${result.out.slice(-800)}`
  );
  assert(
    /2163-node hanging octree \(1134 constraints\), 756 wedges \+ 367 tets \(volume 59\.9\d*\), 4-rank partition \(1282 cells, volume 60\) imported/.test(result.out),
    `Kratos imported all three MDPA decks (got ${result.out.slice(-600)})`
  );
});

test("inspect_step_pmi reads committed NIST AP242 CTC-01 PMI facts end to end", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert(!!ext, "the extension is installed");
  if (ext && !ext.isActive) await ext.activate();
  const fixture = path.join(ext!.extensionPath, "examples", "STP", "nist-ctc-01-ap242.stp");
  assert(fs.existsSync(fixture), `the committed NIST CTC-01 AP242 fixture ships (${fixture})`);
  const before = fs.readFileSync(fixture);
  const result = await callMcpToolFromExtensionHost(ext!.extensionPath, "inspect_step_pmi", { path: fixture });
  assert(result.supported === true, `inspect_step_pmi supports the AP242 fixture (got ${JSON.stringify(result).slice(0, 300)})`);
  assert(result.dimensionCount === 12, `CTC-01 carries 12 PMI dimensions (got ${result.dimensionCount})`);
  assert(result.datumCount === 11, `CTC-01 carries 11 datum labels (got ${result.datumCount})`);
  assert(
    Array.isArray(result.datums) && ["A", "B", "C"].every((d) => result.datums.includes(d)),
    `datum names resolve through the datum object (got ${JSON.stringify(result.datums)})`
  );
  assert(result.geometricToleranceCount === 6, `CTC-01 carries 6 geometric-tolerance labels (got ${result.geometricToleranceCount})`);
  const texts = (result.dimensions as Array<{ text: string }>).map((d) => d.text);
  assert(texts.includes("60 +0.5/0.5"), `the angular dimension reads its tolerance band (got ${JSON.stringify(texts)})`);
  assert(texts.includes("35 +0/0.2 mm"), `the 35 mm diameter dimension reads its band (got ${JSON.stringify(texts)})`);
  assert(texts.includes("25 +0.15/0.15 mm"), `the 25 mm diameter dimension reads its band (got ${JSON.stringify(texts)})`);
  assert(texts.filter((t) => t === "unclassified dimension").length === 4, `the four value-0/type-0 dimensions report unclassified (got ${JSON.stringify(texts)})`);
  assert(Buffer.compare(before, fs.readFileSync(fixture)) === 0, "the AP242 fixture is untouched");
});

test("Connect an agent copies a registration snippet naming the installed MCP server", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert(!!ext, "the extension is installed");
  const record = await withModals([pick("Cursor")], async () => {
    await vscode.commands.executeCommand("cad-preview.connectAgent");
  });
  assert(
    (record.quickPicks[0]?.labels ?? []).some((l) => l.includes("Claude Code")),
    `the picker offers Claude Code (offered ${JSON.stringify(record.quickPicks[0]?.labels)})`
  );
  const text = await vscode.env.clipboard.readText();
  const doc = JSON.parse(text) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
  const server = doc.mcpServers["cad-preview"];
  assert(!!server && server.args[0]?.endsWith("mcp-server.js"), `the snippet points at dist/mcp-server.js (${text})`);
  assert(
    server.args[0] === path.join(ext!.extensionPath, "dist", "mcp-server.js"),
    "the path is the installed extension's own dist/mcp-server.js"
  );
  assert(server.env.ELECTRON_RUN_AS_NODE === "1", "the snippet sets ELECTRON_RUN_AS_NODE=1");
});

/**
 * The linchpin for every case below it: if `vscode.window.*` were not writable,
 * no modal flow could be driven at all and this whole phase would need a
 * production seam instead.
 */
test("vscode.window modal functions are stubbable from the suite", async () => {
  const original = vscode.window.showQuickPick;
  const record = await withModals([pick("B")], async () => {
    assert(vscode.window.showQuickPick !== original, "assigning to vscode.window.showQuickPick takes effect");
    const chosen = await vscode.window.showQuickPick(["A", "B", "C"], { placeHolder: "probe" });
    assert(chosen === "B", `the stub selects from the REAL offered list (got ${JSON.stringify(chosen)})`);
  });
  assert(vscode.window.showQuickPick === original, "restore() puts the original back");
  assert(record.quickPicks[0]?.labels.join(",") === "A,B,C", "the stub records what the user was offered");
});

test("the modal stub fails loudly when an answer is not scripted", async () => {
  // A silently-undefined answer reads as "user cancelled", which would turn
  // missing setup into a passing no-op — the false-pass class this guards.
  let threw = false;
  const session = installModalStubs([]);
  try {
    await vscode.window.showQuickPick(["X"], { placeHolder: "unscripted" });
  } catch {
    threw = true;
  } finally {
    session.restore();
  }
  assert(threw, "an exhausted answer queue throws instead of returning undefined");
});

test("a .post.msh opens through the real provider, and routes to GiD not Gmsh", async () => {
  // `.post.msh` is a COMPOUND extension whose tail (`.msh`) is registered to a
  // DIFFERENT format, so this exercises routeFile's longest-suffix matching
  // through the REAL provider rather than a unit test.
  const staged = stage(GID_FIXTURE, [GID_SIBLING]);
  const before = fs.readFileSync(staged);
  assert(await openDocument(staged), "a .post.msh document opens in the custom editor");
  assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "the CAD source is byte-identical after opening");
  await closeAll();
});

/**
 * The GiD export chain, end to end — this is what `cad-preview.exportMesh`
 * exists to make reachable. FE-mesh export used to be driven only by the
 * webview's own Export button, and a test cannot post into another extension's
 * webview, so this flow was the last of the GiD manual-verification debt.
 *
 * The sibling MUST be `<stem>.post.res`. A last-segment strip — rather than
 * `companionSaveName`'s full compound-extension strip — would yield
 * `<stem>.post.post.res`, which is the specific bug this pins.
 */
test("Export FE Mesh… → GiD writes the .post.msh AND its .post.res sibling", async () => {
  const staged = stage(STEP_FIXTURE);
  const out = path.join(path.dirname(staged), "beam.post.msh");
  const sibling = path.join(path.dirname(staged), "beam.post.res");
  const sourceBefore = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STEP fixture opens");

  const record = await withModals([pick("GiD Postprocess"), pick("Native"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.exportMesh");
    await waitForFile(out, 120000); // a real Gmsh generate runs first
  });

  const offered = record.quickPicks[0]?.labels ?? [];
  assert(offered.includes("GiD Postprocess (.post.msh)"), `the FE-mesh picker offers GiD (offered ${offered.length} formats)`);
  assert(offered[0] === "Kratos MDPA — Elements + Conditions (.mdpa)", "the picker preserves the registry's order");
  assert(fs.existsSync(out) && fs.statSync(out).size > 0, "the .post.msh geometry file is written");
  assert(await waitForFile(sibling, 20000), "the .post.res sibling is written beside it");
  assert(
    !fs.existsSync(path.join(path.dirname(staged), "beam.post.post.res")),
    "the sibling's stem strips the FULL compound extension (not beam.post.post.res)"
  );
  assert(fs.readFileSync(out, "utf8").includes("MESH"), "the .post.msh is a real GiD mesh document");
  assert(Buffer.compare(sourceBefore, fs.readFileSync(staged)) === 0, "the CAD source is untouched");
  await closeAll();
});

/**
 * Mesh-format sources through the same command (roadmap Tier 1 "Parity
 * gaps"). The command used to refuse them — the geometry lived in the
 * webview — and now resolves it host-side through `meshSourceInput.ts`, the
 * resolver `export_mesh` uses. Covers both halves of that resolver: a native
 * STL (parsed host-side) and a meshio++ source (converted by the kernel worker).
 */
for (const [label, fixture, siblings] of [
  ["STL", STL_FIXTURE, [] as string[]],
  ["GiD (meshio)", GID_FIXTURE, [GID_SIBLING]],
] as const) {
  test(`Export FE Mesh… meshes a ${label} source host-side`, async () => {
    const staged = stage(fixture, [...siblings]);
    const out = path.join(path.dirname(staged), "from-mesh.msh");
    const before = fs.readFileSync(staged);
    assert(await openDocument(staged), `the ${label} fixture opens`);
    await withModals([pick("Gmsh Mesh (.msh)"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.exportMesh");
      await waitForFile(out, 120000);
    });
    assert(fs.existsSync(out) && fs.statSync(out).size > 0, `the ${label} source exports a .msh`);
    assert(fs.readFileSync(out, "utf8").includes("$Elements"), `the ${label} export is a real Gmsh mesh`);
    assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "the source is byte-identical");
    await closeAll();
  });
}

/**
 * Headless mesh-edit replay through the same command: a pending translate in
 * the STL's sidecar is baked by the kernel worker before meshing, so the
 * exported FE mesh sits where the viewer displays the edited cube.
 */
test("Export FE Mesh… bakes a mesh source's pending edits", async () => {
  const minX = (msh: string): number => {
    const lines = msh.split(/\r?\n/);
    let i = lines.indexOf("$Nodes") + 2;
    let min = Infinity;
    while (lines[i] !== "$EndNodes") {
      const count = Number(lines[i].split(/\s+/)[3]);
      i += 1 + count;
      for (let k = 0; k < count; k++, i++) min = Math.min(min, Number(lines[i].split(/\s+/)[0]));
    }
    return min;
  };
  const exportOnce = async (staged: string, name: string): Promise<number> => {
    const out = path.join(path.dirname(staged), name);
    assert(await openDocument(staged), "the STL fixture opens");
    await withModals([pick("Gmsh Mesh (.msh)"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.exportMesh");
      await waitForFile(out, 120000);
    });
    await closeAll();
    return minX(fs.readFileSync(out, "utf8"));
  };
  const raw = await exportOnce(stage(STL_FIXTURE), "raw.msh");
  const edited = stage(STL_FIXTURE);
  fs.writeFileSync(
    `${edited}.edits.json`,
    serializeEditsJson(path.basename(edited), [{ op: "translate", targets: ["node-0"], vec: [100, 0, 0] }])
  );
  const before = fs.readFileSync(edited);
  const api = await saveTestApi();
  const statuses: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string; message?: string };
    if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
  });
  let baked: number;
  try {
    baked = await exportOnce(edited, "baked.msh");
  } finally {
    sub?.dispose();
  }
  assert(
    Math.abs(baked - (raw + 100)) < 1e-3,
    `the exported mesh moved by the pending translate (min x ${raw} -> ${baked}; statuses ${JSON.stringify(statuses.filter((t) => /bake|Bake|edit/.test(t)))})`
  );
  assert(Buffer.compare(before, fs.readFileSync(edited)) === 0, "the source is byte-identical");
});

/**
 * Roadmap 1.5, "Recoverable mesh source saves" — recovery on open, driven
 * through a REAL save-in-place interruption.
 *
 * Each case stages the exact on-disk state a process death at one write
 * boundary would leave — the baked source, the one-deep `.bak`, the sidecar
 * with a STALE watermark, and (where relevant) the transaction marker — then
 * opens the document for real. Nothing here pushes ops through the webview or
 * reaches into `provider.ts`.
 *
 * **The geometric assertion is the whole point, so it goes through geometry.**
 * The staged source is the PRISTINE cube and the journal's `bakedSha256` is its
 * hash, which is a valid transaction whose baked output happened to equal its
 * input. That isolates the watermark as the only variable:
 *   - recovered   → the tail is empty  → the exported mesh sits at `raw`
 *   - not recovered → the tail replays → the exported mesh sits at `raw + 100`
 * `cad-preview.exportMesh` bakes the tail through the kernel worker
 * (`meshSourceInput.ts`), so the exported `.msh` node coordinates ARE the
 * geometry the user would be looking at. The un-recovered case doubles as the
 * sensitivity control: it proves this harness can see the double-apply at all.
 */
const mshMinX = (msh: string): number => {
  const lines = msh.split(/\r?\n/);
  let i = lines.indexOf("$Nodes") + 2;
  let min = Infinity;
  while (lines[i] !== "$EndNodes") {
    const count = Number(lines[i].split(/\s+/)[3]);
    i += 1 + count;
    for (let k = 0; k < count; k++, i++) min = Math.min(min, Number(lines[i].split(/\s+/)[0]));
  }
  return min;
};

/**
 * The fixture is an ASCII STL, so appending a space to its header line yields
 * a byte-different but geometrically IDENTICAL — and still valid, still
 * meshable — variant. That is what lets the three hashes a journal carries be
 * made genuinely distinct without hand-authoring any geometry: `PRE_BYTES` and
 * `OTHER_BYTES` differ from each other and from the pristine file, so each
 * recovery branch can be reached with a real, working mesh on disk.
 */
const preSaveBytes = (fixture: string): Buffer => Buffer.from(fs.readFileSync(fixture).toString("utf8").replace("solid cube", "solid cube "), "utf8");
const otherBytes = (fixture: string): Buffer => Buffer.from(fs.readFileSync(fixture).toString("utf8").replace("solid cube", "solid cube  "), "utf8");

/** Stages an interrupted mesh save-in-place at one of its write boundaries. */
function stageInterruptedSave(
  fixture: string,
  opts: { bakedThrough?: number; withJournal?: boolean; sourceBytes?: Buffer; preSave?: Buffer } = {}
): string {
  const staged = stage(fixture);
  const source = opts.sourceBytes ?? fs.readFileSync(fixture);
  fs.writeFileSync(staged, source);
  fs.writeFileSync(`${staged}.bak`, opts.preSave ?? preSaveBytes(fixture));
  fs.writeFileSync(
    `${staged}.edits.json`,
    serializeEditsJson(path.basename(staged), [{ op: "translate", targets: ["node-0"], vec: [100, 0, 0] }], [], opts.bakedThrough ?? 0)
  );
  if (opts.withJournal !== false) {
    fs.writeFileSync(
      `${staged}.save-journal.json`,
      serializeSaveJournal({
        version: 1,
        source: path.basename(staged),
        saveId: "save-1",
        startedAt: "2026-09-26T00:00:00.000Z",
        format: "stl",
        bakedThrough: 1,
        preSaveSha256: hashBytes(opts.preSave ?? preSaveBytes(fixture)),
        // The pristine fixture IS this transaction's baked output, so the
        // journal describes a real save whose result happened to equal its
        // input. That isolates the watermark as the only variable.
        bakedSha256: hashBytes(fs.readFileSync(fixture)),
      })
    );
  }
  return staged;
}

/**
 * Exports the focused STL's FE mesh and returns its minimum node x.
 *
 * `leading` scripts any modals raised BEFORE the export's own — notably the
 * recovery prompt, which fires while the document opens. The stub queue is
 * FIFO across every modal, so the whole flow is one flat script; nesting
 * `withModals` would return the inner *record* rather than the body value,
 * which is exactly the bug this shape avoids.
 */
async function exportMinX(staged: string, name: string, leading: ModalAnswer[] = []): Promise<number> {
  const out = path.join(path.dirname(staged), name);
  await withModals([...leading, pick("Gmsh Mesh (.msh)"), pick("Native"), save(out)], async () => {
    assert(await openDocument(staged), "the staged STL fixture opens");
    await vscode.commands.executeCommand("cad-preview.exportMesh");
    await waitForFile(out, 120000);
  });
  await closeAll();
  return mshMinX(fs.readFileSync(out, "utf8"));
}

test("An interrupted mesh save is completed on open, not replayed over the baked geometry", async () => {
  const raw = await exportMinX(stage(STL_FIXTURE), "raw.msh");
  const staged = stageInterruptedSave(STL_FIXTURE);
  const before = fs.readFileSync(staged);
  const api = await saveTestApi();
  const statuses: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string; message?: string; bakedThrough?: number };
    if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
  });
  let recovered: number;
  try {
    recovered = await exportMinX(staged, "recovered.msh");
  } finally {
    sub?.dispose();
  }
  assert(
    Math.abs(recovered - raw) < 1e-3,
    `the pending translate is NOT replayed over the already-baked geometry (min x ${raw} vs ${recovered})`
  );
  assert(
    statuses.some((t) => /interrupted save/i.test(t) && /completed/i.test(t)),
    `the user is told the save was completed (saw ${JSON.stringify(statuses)})`
  );
  assert(!fs.existsSync(`${staged}.save-journal.json`), "the transaction marker is cleared");
  assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "recovery never rewrites the source");
});

test("An interrupted mesh save with no marker double-applies — the sensitivity control", async () => {
  // The staged file is byte-identical to the recovered case above MINUS the
  // journal. If this does not show the +100 double-apply, the assertion above
  // is vacuous.
  const raw = await exportMinX(stage(STL_FIXTURE), "raw2.msh");
  const staged = stageInterruptedSave(STL_FIXTURE, { withJournal: false });
  const doubled = await exportMinX(staged, "doubled.msh");
  assert(
    Math.abs(doubled - (raw + 100)) < 1e-3,
    `a stale watermark with no marker replays the baked +100 op a second time (min x ${raw} -> ${doubled})`
  );
});

test("An interrupted save whose source was never rewritten leaves the pending edits alone", async () => {
  const raw = await exportMinX(stage(STL_FIXTURE), "raw3.msh");
  // The source holds the journal's PRE-SAVE bytes, so the transaction is
  // discarded: the stale watermark was already correct and the tail still
  // applies. This is end state 1 of the two the item allows — not a
  // double-apply, and not a silent change either.
  const staged = stageInterruptedSave(STL_FIXTURE, { sourceBytes: preSaveBytes(STL_FIXTURE) });
  const api = await saveTestApi();
  const statuses: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string; message?: string };
    if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
  });
  let applied: number;
  try {
    applied = await exportMinX(staged, "discarded.msh");
  } finally {
    sub?.dispose();
  }
  assert(
    Math.abs(applied - (raw + 100)) < 1e-3,
    `the pending edit still applies exactly once (min x ${raw} -> ${applied}, expected ${raw + 100})`
  );
  assert(
    statuses.some((t) => /interrupted save/i.test(t) && /never rewritten/i.test(t)),
    `the user is told the file was never rewritten (saw ${JSON.stringify(statuses)})`
  );
  assert(!fs.existsSync(`${staged}.save-journal.json`), "the stale marker is cleared");
});

test("An unrecognised source is reported, never silently overwritten, and does not prompt twice", async () => {
  const raw = await exportMinX(stage(STL_FIXTURE), "raw4.msh");
  // The source matches NEITHER hash: a torn write, or an external edit landing
  // inside the crash window. Headless this is a warning; interactively it is a
  // prompt, and "keep the file" must change nothing at all.
  const torn = otherBytes(STL_FIXTURE);
  const staged = stageInterruptedSave(STL_FIXTURE, { sourceBytes: torn });
  const api = await saveTestApi();
  const statuses: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string; message?: string };
    if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
  });
  let applied: number;
  try {
    applied = await exportMinX(staged, "kept.msh", [pick("Keep the current file")]);
  } finally {
    sub?.dispose();
  }
  assert(Buffer.compare(torn, fs.readFileSync(staged)) === 0, "the unrecognised source is left byte-identical");
  assert(
    statuses.some((t) => /interrupted save/i.test(t) && /Nothing has been changed/i.test(t)),
    `the unrecognised state is reported as an ERROR, not silently ignored (saw ${JSON.stringify(statuses)})`
  );
  assert(fs.existsSync(`${staged}.save-journal.json`), "the marker survives so the evidence is not destroyed");
  // The tail still applies — nothing was treated as baked.
  assert(Math.abs(applied - (raw + 100)) < 1e-3, `the pending edit still applies (min x ${raw} -> ${applied})`);
  // A second open asks nothing.
  const again = await exportMinX(staged, "kept2.msh");
  assert(Math.abs(again - applied) < 1e-6, "a second recovery is a no-op (and asks nothing)");
});

test("The unrecognised source can be rolled back to the pre-save backup", async () => {
  const staged = stageInterruptedSave(STL_FIXTURE, { sourceBytes: otherBytes(STL_FIXTURE) });
  const record = await withModals([pick("Restore the pre-save backup")], async () => {
    assert(await openDocument(staged), "the staged STL fixture opens");
  });
  const offered = record.warnings[0]?.buttons ?? [];
  assert(
    labelOffered(offered, "Restore the pre-save backup") && labelOffered(offered, "Keep the current file"),
    `the prompt offers both repairs by name (offered ${JSON.stringify(offered)})`
  );
  assert(
    Buffer.compare(preSaveBytes(STL_FIXTURE), fs.readFileSync(staged)) === 0,
    "the source is restored to the pre-save backup's bytes"
  );
  // The decision is recorded, so this cannot prompt again.
  assert(fs.existsSync(`${staged}.save-journal.json`), "the marker survives, carrying the recorded decision");
  await closeAll();
  const leftover = await withModals([], async () => {
    assert(await openDocument(staged), "the document reopens with no modal scripted");
  });
  assert(leftover.warnings.length === 0, `a second open asks nothing (saw ${JSON.stringify(leftover.warnings)})`);
  await closeAll();
});

test("Recovery is a no-op when the watermark already landed, and still cleans up", async () => {
  const staged = stageInterruptedSave(STL_FIXTURE, { bakedThrough: 1 });
  const before = fs.readFileSync(staged);
  const record = await withModals([], async () => {
    assert(await openDocument(staged), "the staged STL fixture opens");
  });
  assert(
    !record.warnings.some((w) => /interrupted save/i.test(w.message)),
    `a save that completed is not reported as an interruption (saw ${JSON.stringify(record.warnings)})`
  );
  assert(!fs.existsSync(`${staged}.save-journal.json`), "the leftover marker is swept");
  assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "the source is untouched");
  await closeAll();
});

/** Stages an interrupted B-rep save whose source already holds the baked bytes. */
function stageBRepInterruptedSave(modelPath: string, format: "step" | "iges" | "brep"): Buffer {
  const before = fs.readFileSync(modelPath);
  // The pre-save variant only needs to be byte-distinct so the two hashes
  // identify different states; recovery never reads it in the `finish` branch.
  const preSave = Buffer.concat([before, Buffer.from("\n", "utf8")]);
  fs.writeFileSync(`${modelPath}.bak`, preSave);
  fs.writeFileSync(
    `${modelPath}.edits.json`,
    serializeEditsJson(
      path.basename(modelPath),
      [{ op: "translate", targets: ["solid-0"], vec: [100, 0, 0] }],
      [],
      0
    )
  );
  fs.writeFileSync(
    `${modelPath}.save-journal.json`,
    serializeSaveJournal({
      version: 1,
      source: path.basename(modelPath),
      saveId: `save-${format}-1`,
      startedAt: "2026-09-26T00:00:00.000Z",
      format,
      bakedThrough: 1,
      preSaveSha256: hashBytes(preSave),
      bakedSha256: hashBytes(before),
    })
  );
  return before;
}

/** Exports the STEP fixture to IGES or BREP, for the recovery loop below. */
async function exportBRepFixture(label: "IGES" | "BREP", ext: string): Promise<string> {
  const staged = stage(STEP_FIXTURE);
  const out = path.join(path.dirname(staged), `recover-source.${ext}`);
  assert(await openDocument(staged), "the STEP fixture opens for export");
  await withModals([pick(label), pick("Native"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await waitForFile(out);
  });
  await closeAll();
  return out;
}

test("An interrupted B-rep save is completed on open, not replayed over the baked geometry", async () => {
  const staged = stage(STEP_FIXTURE);
  const before = stageBRepInterruptedSave(staged, "step");
  const api = await saveTestApi();
  const statuses: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string; message?: string };
    if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
  });
  let record: Awaited<ReturnType<typeof withModals>> | undefined;
  try {
    record = await withModals([], async () => {
      assert(await openDocument(staged), "the STEP fixture opens");
    });
  } finally {
    sub?.dispose();
  }
  assert(
    !record?.warnings.some((w) => /interrupted save/i.test(w.message)),
    `a recoverable B-rep save does not ask the user to guess (saw ${JSON.stringify(record?.warnings)})`
  );
  assert(
    statuses.some((t) => /interrupted save/i.test(t) && /completed/i.test(t)),
    `the user is told the B-rep save was completed (saw ${JSON.stringify(statuses)})`
  );
  assert(
    statuses.some((t) => /verify them/i.test(t)),
    `the B-rep id-rebind caveat is surfaced (saw ${JSON.stringify(statuses)})`
  );
  assert(!fs.existsSync(`${staged}.save-journal.json`), "the transaction marker is cleared");
  assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "recovery never rewrites the source");
  await closeAll();
});

test("An interrupted B-rep save is completed for IGES and BREP too", async () => {
  for (const [label, ext, format] of [["IGES", "iges", "iges"], ["BREP", "brep", "brep"]] as const) {
    const staged = await exportBRepFixture(label, ext);
    const before = stageBRepInterruptedSave(staged, format);
    const api = await saveTestApi();
    const statuses: string[] = [];
    const sub = api?.onDidPostMessage?.((m) => {
      const msg = m as { type: string; text?: string; message?: string };
      if (msg.type === "status" || msg.type === "error") statuses.push(msg.text ?? msg.message ?? "");
    });
    let record: Awaited<ReturnType<typeof withModals>> | undefined;
    try {
      record = await withModals([], async () => {
        assert(await openDocument(staged), `the exported ${label} fixture opens`);
      });
    } finally {
      sub?.dispose();
    }
    assert(
      !record?.warnings.some((w) => /interrupted save/i.test(w.message)),
      `${label}: recovery does not prompt (saw ${JSON.stringify(record?.warnings)})`
    );
    assert(
      statuses.some((t) => /interrupted save/i.test(t) && /completed/i.test(t)),
      `${label}: the save is completed (saw ${JSON.stringify(statuses)})`
    );
    assert(!fs.existsSync(`${staged}.save-journal.json`), `${label}: the transaction marker is cleared`);
    assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, `${label}: recovery never rewrites the source`);
    await closeAll();
  }
});

test("Export… offers the real export targets and writes the chosen one", async () => {
  const staged = stage(STEP_FIXTURE);
  // BREP here: B-rep targets are written HOST-side by `exportBRep` (OCCT),
  // whereas the mesh targets (STL/OBJ/PLY/glTF) are serialized in the WEBVIEW by
  // `meshExporters.ts` and posted back — that join is the next two cases, which
  // reuse THIS case's open document (see `sharedExportDoc`).
  const out = path.join(path.dirname(staged), "exported.brep");
  assert(await openDocument(staged), "the STEP fixture opens");

  const record = await withModals([pick("BREP"), pick("Native"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await waitForFile(out);
  });

  const offered = record.quickPicks[0]?.labels ?? [];
  assert(offered.length > 0, `the export command opened a format quick-pick (offered ${JSON.stringify(offered)})`);
  assert(offered.includes("STL") && offered.includes("BREP"), "the format quick-pick offers the real target set");
  // Tier 0 Phase 1: a B-rep source offers its OWN format first — a confirmed
  // save-in-place, not an export. Mesh sources keep the exclusion.
  assert(offered[0] === "STEP", `the source's own B-rep format leads the quick-pick (save in place), offered ${JSON.stringify(offered)}`);
  assert(record.quickPicks.length >= 2, "a second quick-pick asked for the export unit");
  assert(fs.existsSync(out) && fs.statSync(out).size > 0, "the chosen format is written to the chosen path");
  // Deliberately NOT closed: the two mesh-export cases below run against this
  // same live webview. The suite can only hold a limited number of live
  // webviews (a standalone case here made the unrelated "Save modal
  // cancellation" case never see its webview post `ready`, twice in CI), so new
  // assertions piggyback on an existing document lifecycle instead of opening a
  // fresh one.
  sharedExportDoc = staged;
});

/** The STEP document the "Export… offers the real export targets" case leaves open. */
let sharedExportDoc: string | undefined;

/** That document if its tab is still the active one, else a freshly staged + opened one. */
async function exportDocument(): Promise<string> {
  if (sharedExportDoc && vscode.window.tabGroups.activeTabGroup.activeTab?.label === path.basename(sharedExportDoc)) {
    return sharedExportDoc;
  }
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  return staged;
}

// Mesh-target export — the join `test:webview` cannot reach. The serializers
// (`meshExporters.ts`) are asserted structurally in `test:webview`, and the
// host's save/write half is asserted above for B-rep targets; what no harness
// had ever driven is the two together in ONE VS Code: command → format pick →
// unit pick → the REAL webview serializes its Three.js scene → `exportResult`
// posts back → save dialog → bytes on disk. This VS Code now gets software GL
// (`--enable-unsafe-swiftshader` in `runTest.ts`), so the scene exists.
// No `setExportMeshStub` here — the stub would defeat the very join under test.
test("Export… writes a structurally valid binary STL serialized by the real webview", async () => {
  const staged = await exportDocument();
  const out = path.join(path.dirname(staged), "exported.stl");
  const before = fs.readFileSync(staged);

  await withModals([pick("STL"), pick("Native"), pick("As displayed"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await waitForFile(out);
  });

  const buf = fs.readFileSync(out);
  assert(buf.length > 84, `the STL has a header and at least one triangle (${buf.length} bytes)`);
  const count = buf.readUInt32LE(80);
  assert(count > 0, `the header declares a non-zero triangle count (${count})`);
  assert(buf.length === 84 + count * 50, `the byte length is exactly 84 + 50 x triangles (${buf.length} vs ${84 + count * 50}) — an empty or truncated scene would not satisfy this`);
  assert(fs.readFileSync(staged).equals(before), "the source file is byte-identical — an export never writes it");
});

test("Export… writes a glTF Binary (.glb) serialized by the real webview", async () => {
  const staged = await exportDocument();
  const out = path.join(path.dirname(staged), "exported.glb");

  await withModals([pick("glTF Binary"), pick("Native"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await waitForFile(out);
  });

  const buf = fs.readFileSync(out);
  assert(buf.length > 20, `the .glb has a header and chunks (${buf.length} bytes)`);
  assert(buf.toString("latin1", 0, 4) === "glTF", "the file starts with the glTF binary magic");
  assert(buf.readUInt32LE(4) === 2, "glTF container version 2");
  assert(buf.readUInt32LE(8) === buf.length, "the header's declared total length equals the file size");
  await closeAll();
});

// Compressed glTF under the REAL webview CSP (roadmap "Compressed glTF").
// `test:webview` serves the viewer with no Content-Security-Policy, so it
// proves the decoder logic and staged paths but cannot prove the two
// directives a real webview needs — `script-src 'wasm-unsafe-eval'` (both
// decoders compile WebAssembly) and `worker-src blob:` (DRACOLoader's Blob
// Worker). Observed the way the mesh-export cases above are: export what the
// webview DISPLAYS. A load blocked by the CSP leaves an empty scene, so an STL
// with exactly the cube's 12 triangles proves the decode ran inside the CSP.
test("Compressed glTF (Draco and meshopt) loads under the real webview CSP", async () => {
  await closeAll();
  for (const name of ["cube-draco.glb", "cube-meshopt.glb"]) {
    const staged = stage(path.join(ROOT, "examples", "GLTF", name));
    const out = path.join(path.dirname(staged), "from-compressed.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count}) — a decoder blocked by the CSP leaves an empty scene`);
    assert(buf.length === 84 + count * 50, `${name}: a well-formed binary STL (${buf.length} bytes)`);
    await closeAll();
  }

  // 3MF rides this case rather than getting its own: the suite holds a limited
  // number of live webviews (see `sharedExportDoc`), and what it proves is the
  // same shape — three's `3MFLoader` (DOMParser) and `fflate` run under the
  // real CSP, and the displayed scene is non-empty. The inch file also pins the
  // unit scaling (`3MFLoader` reads `unit` but never applies it).
  for (const [name, edge] of [["cube.3mf", 10], ["cube-inch.3mf", 25.4]] as const) {
    const staged = stage(path.join(ROOT, "examples", "3MF", name));
    const out = path.join(path.dirname(staged), "from-3mf.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count})`);
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < count; i++) {
      for (let v = 0; v < 3; v++) {
        const x = buf.readFloatLE(84 + i * 50 + 12 + v * 12);
        max = Math.max(max, x);
        min = Math.min(min, x);
      }
    }
    assert(Math.abs(max - min - edge) < 1e-3, `${name}: the cube measures ${edge} mm along x (got ${max - min})`);
    await closeAll();
  }

  // Collada rides the same case for the same reason: `ColladaLoader` needs
  // `DOMParser`, and the unit scale (metres in the loader, mm in the viewer) is
  // what the metre and inch files pin.
  for (const [name, edge] of [["cube.dae", 10], ["cube-metre.dae", 10], ["cube-inch.dae", 25.4]] as const) {
    const staged = stage(path.join(ROOT, "examples", "Collada", name));
    const out = path.join(path.dirname(staged), "from-dae.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count})`);
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < count; i++) {
      for (let v = 0; v < 3; v++) {
        const x = buf.readFloatLE(84 + i * 50 + 12 + v * 12);
        max = Math.max(max, x);
        min = Math.min(min, x);
      }
    }
    assert(Math.abs(max - min - edge) < 1e-3, `${name}: the cube measures ${edge} mm along x (got ${max - min})`);
    await closeAll();
  }

  // AMF rides the same case too: `AMFLoader` needs `DOMParser`, and (unlike
  // 3MF/Collada) it already scales to mm itself, so the inch file pins that the
  // viewer does not scale a second time.
  for (const [name, edge] of [["cube.amf", 10], ["cube-inch.amf", 25.4], ["cube-zip.amf", 10]] as const) {
    const staged = stage(path.join(ROOT, "examples", "AMF", name));
    const out = path.join(path.dirname(staged), "from-amf.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count})`);
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < count; i++) {
      for (let v = 0; v < 3; v++) {
        const x = buf.readFloatLE(84 + i * 50 + 12 + v * 12);
        max = Math.max(max, x);
        min = Math.min(min, x);
      }
    }
    assert(Math.abs(max - min - edge) < 1e-3, `${name}: the cube measures ${edge} mm along x (got ${max - min})`);
    await closeAll();
  }

  // USD rides it too: `USDLoader` scales by metersPerUnit itself, so the viewer
  // resets that scale and applies millimetres once (the cm file pins it).
  for (const [name, edge] of [["cube.usda", 10], ["cube-cm.usda", 10], ["cube.usdz", 10]] as const) {
    const staged = stage(path.join(ROOT, "examples", "USD", name));
    const out = path.join(path.dirname(staged), "from-usd.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count})`);
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < count; i++) {
      for (let v = 0; v < 3; v++) {
        const x = buf.readFloatLE(84 + i * 50 + 12 + v * 12);
        max = Math.max(max, x);
        min = Math.min(min, x);
      }
    }
    assert(Math.abs(max - min - edge) < 1e-3, `${name}: the cube measures ${edge} mm along x (got ${max - min})`);
    await closeAll();
  }

  // FBX: `FBXLoader` (fflate + text parser) must parse under the real webview CSP,
  // and UnitScaleFactor is applied once (the cm file pins it).
  for (const name of ["cube.fbx", "cube-cm.fbx"]) {
    const staged = stage(path.join(ROOT, "examples", "FBX", name));
    const out = path.join(path.dirname(staged), "from-fbx.stl");
    assert(await openDocument(staged), `${name} opens`);
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `${name}: the displayed model carries the cube's 12 triangles (got ${count})`);
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < count; i++) {
      for (let v = 0; v < 3; v++) {
        const x = buf.readFloatLE(84 + i * 50 + 12 + v * 12);
        max = Math.max(max, x);
        min = Math.min(min, x);
      }
    }
    assert(Math.abs(max - min - 10) < 1e-3, `${name}: the cube measures 10 mm along x (got ${max - min})`);
    await closeAll();
  }

  // VRML: `VRMLLoader` (chevrotain) must parse under the real webview CSP.
  {
    const staged = stage(path.join(ROOT, "examples", "VRML", "cube.wrl"));
    const out = path.join(path.dirname(staged), "from-wrl.stl");
    assert(await openDocument(staged), "cube.wrl opens");
    await withModals([pick("STL"), pick("Native"), save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(out);
    });
    const buf = fs.readFileSync(out);
    const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
    assert(count === 12, `cube.wrl: the displayed model carries the cube's 12 triangles (got ${count})`);
    await closeAll();
  }
});

test("Report Issue… drafts the failed op, redacted, and hands the prefilled URL to the browser only on a click", async () => {
  const api = await saveTestApi();
  assert(!!api?.setOpenExternalStub && !!api.simulateWebviewMessage, "the open-external seam is available");
  const staged = stage(STEP_FIXTURE);
  // An op whose target does not exist: replay skips it with a diagnostic (a forced failure).
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({ version: 1, source: path.basename(staged), ops: [{ op: "translate", targets: ["solid-99"], vec: [5, 0, 0] }] })
  );
  assert(await openDocument(staged), "the STEP fixture opens with a failing op");
  const urls: string[] = [];
  api!.setOpenExternalStub!((u) => urls.push(u));
  try {
    setInfoButtonAnswer("Open on GitHub");
    const record = await withModals([], async () => {
      await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "reportIssueRequest" });
      // The handler is fire-and-forget and opens an editor tab before it prompts: wait for its outcome
      // INSIDE the stub window, or the stubs are restored before the prompt ever appears.
      await waitFor(() => urls.length >= 1, 15000);
    });
    assert(record.infos.some((m) => messageIncludes(m, "Nothing is sent until you do")), "the review prompt was shown first");
    assert(urls.length === 1, `exactly one URL was handed to the browser (got ${urls.length})`);
    const decoded = decodeURIComponent(urls[0]);
    assert(/translate/.test(decoded), "the draft names the failed op");
    assert(!decoded.includes(path.dirname(staged)), "the draft carries no absolute directory");
    // Declining the button sends nothing.
    setInfoButtonAnswer(undefined);
    await withModals([], async () => {
      await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "reportIssueRequest", opIndex: 0 });
      await sleep(3000); // long enough for the draft tab and the (dismissed) prompt to have happened
    });
    assert(urls.length === 1, "dismissing the prompt opens nothing");
  } finally {
    setInfoButtonAnswer(undefined);
    api!.setOpenExternalStub!(undefined);
    await closeAll();
  }
});

test("Export beams… writes the saved frame with its hinges, and never over an existing file", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api?.onDidPostMessage, "the webview seams are available");
  const staged = stage(path.join(ROOT, "examples", "BREP", "blank.brep"));
  const line = (start: number[], end: number[]) => ({ op: "addLine", start, end });
  const ops = [
    line([0, 0, 0], [0, 0, 1000]), line([0, 0, 1000], [1500, 0, 1000]), line([1500, 0, 1000], [1500, 0, 0]),
    { op: "frameMembers", edgeIds: ["edge-0", "edge-1", "edge-2"], profile: { section: "tube", widthMm: 40, heightMm: 40, wallMm: 3 }, corner: "butt", fitEnds: true, hinges: ["point-1"], hingeAxis: 3 },
  ];
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify({ version: 1, source: path.basename(staged), ops }));
  const seen: Array<{ type: string; text?: string; message?: string; ops?: unknown[] }> = [];
  const sub = api!.onDidPostMessage!((m) => void seen.push(m as never));
  try {
    assert(await openDocument(staged), "the blank model opens with a frame");
    assert(await waitFor(() => seen.some((m) => m.type === "edits" && m.ops?.length === ops.length), 30000), "the saved frame is loaded");
    const out = path.join(path.dirname(staged), "portal.mdpa");
    const exportTo = (answered: () => boolean) => withModals([save(out)], async () => {
      await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "exportFrameBeams" });
      assert(await waitFor(answered, 120000), `the host answers (saw ${JSON.stringify(seen.slice(-3))})`);
    });
    const record = await exportTo(() => seen.some((m) => m.type === "status" && /^Exported 3 beam/.test(m.text ?? "")));
    assert((record.saveDialogs[0]?.defaultPath ?? "").endsWith("blank-beams.mdpa"), `the dialog defaults beside the source (got ${record.saveDialogs[0]?.defaultPath})`);
    const mdpa = fs.readFileSync(out, "utf8");
    assert(/CrLinearBeamElement3D2N/.test(mdpa) && /CONDENSED_DOF_LIST/.test(mdpa), "the mesh holds beams and the hinge");
    assert(fs.existsSync(`${out}.handoff.json`), "the handoff manifest is written beside it");
    await exportTo(() => seen.some((m) => m.type === "error" && /already exists/.test(m.message ?? "")));
    assert(fs.readFileSync(out, "utf8") === mdpa, "an existing mesh is left as it was");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("Copy BOM host half: a simulated bomRequest returns the Part rows; a mesh source is refused", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api?.onDidPostMessage, "the webview seams are available");
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.parts.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      parts: [{ name: "Body", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }],
    })
  );
  assert(await openDocument(staged), "the STEP fixture opens with a Part");
  const replies: Array<{ type: string; requestId?: string; rows?: Array<{ name: string; volume: number | null; solidCount: number }>; message?: string }> = [];
  const sub = api!.onDidPostMessage!((m) => {
    if (m.type === "bomResult" || m.type === "bomError") replies.push(m as never);
  });
  try {
    await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "bomRequest", requestId: "bom-it-1" });
    assert(await waitFor(() => replies.some((m) => m.type === "bomResult" && m.requestId === "bom-it-1"), 30000), `the host answers the bomRequest (saw ${JSON.stringify(replies.map((m) => m.type))})`);
    const result = replies.find((m) => m.type === "bomResult");
    assert(result?.rows?.length === 1, `one BOM row for the one Part (got ${JSON.stringify(result?.rows)})`);
    assert(result.rows[0]?.name === "Body" && result.rows[0]?.solidCount === 1, `the row names the Part and its solid (got ${JSON.stringify(result.rows[0])})`);
    assert(result.rows[0]?.volume != null && Math.abs(result.rows[0].volume - 60) / 60 < 1e-9, `the 3x4x5 block reads volume 60 (got ${result.rows[0]?.volume})`);
  } finally {
    sub.dispose();
    await closeAll();
  }

  const meshStaged = stage(STL_FIXTURE);
  assert(await openDocument(meshStaged), "the STL fixture opens");
  const meshReplies: Array<{ type: string; requestId?: string; message?: string }> = [];
  const sub2 = api!.onDidPostMessage!((m) => {
    if (m.type === "bomResult" || m.type === "bomError") meshReplies.push(m as never);
  });
  try {
    await api!.simulateWebviewMessage!(vscode.Uri.file(meshStaged), { type: "bomRequest", requestId: "bom-it-2" });
    assert(await waitFor(() => meshReplies.length >= 1, 30000), "the host answers on a mesh source too");
    const err = meshReplies.find((m) => m.requestId === "bom-it-2");
    assert(err?.type === "bomError" && /B-rep/.test(err.message ?? ""), `a mesh source is refused by name (got ${JSON.stringify(err)})`);
  } finally {
    sub2.dispose();
    await closeAll();
  }
});

test("FE Mesh recommended-size host half: a simulated recommendedSizeRequest reads the manifest and answers native mm", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api?.onDidPostMessage, "the webview seams are available");
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  const manifest = path.join(tempDir(), "recommended.handoff.json");
  fs.writeFileSync(
    manifest,
    JSON.stringify({ recommendedElementSize: 0.005, recommendedSizeRule: "wall-y-plus", unit: { unit: "m", scaleFactor: 0.001 } })
  );
  const replies: Array<{ type: string; requestId?: string; ok?: boolean; value?: number; rawValue?: number; rule?: string; unit?: string; scaleFactor?: number; path?: string }> = [];
  const sub = api!.onDidPostMessage!((m) => {
    if (m.type === "recommendedSizeResult") replies.push(m as never);
  });
  try {
    const record = await withModals([openAnswer(manifest)], async () => {
      await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "recommendedSizeRequest", requestId: "rec-it-1" });
    });
    assert(record.openDialogs[0]?.openLabel === "Use recommended size", `the host opens a manifest picker (got ${JSON.stringify(record.openDialogs[0])})`);
    assert(await waitFor(() => replies.length >= 1, 30000), "the host answers the recommendedSizeRequest");
    const result = replies[0];
    assert(
      result.ok === true && result.value === 5 && result.rawValue === 0.005 && result.rule === "wall-y-plus" && result.unit === "m" && result.scaleFactor === 0.001 && result.path === manifest,
      `0.005 m converts to 5 mm with the manifest's unit metadata (got ${JSON.stringify(result)})`
    );
  } finally {
    sub.dispose();
    await closeAll();
  }
});

test("Save in place bakes ops into the source with .bak + watermark", async () => {
  // Tier 0 Phase 1: picking the source's own B-rep format writes back to the
  // open document instead of exporting. Pre-write a one-op sidecar so there
  // is something to bake (the webview cannot push ops in this harness).
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STEP fixture opens with a sidecar op");
  // Dirty like production (see `markDirty`): keeps the tab alive across the
  // save's rename-overwrite and the post-save reload's posts deliverable.
  markDirty(await saveTestApi(), staged);
  const record = await withModals([pick("STEP"), pick("Save in place")], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    const settled = await waitFor(() => {
      try {
        return JSON.parse(fs.readFileSync(`${staged}.edits.json`, "utf8")).bakedThrough === 1;
      } catch {
        return false;
      }
    });
    assert(settled, "the sidecar watermark lands after the save");
  });
  // No save dialog and no unit pick for a save-in-place — the destination IS
  // the source, at the file's own declared unit.
  assert(record.saveDialogs.length === 0, "save-in-place shows no save dialog");
  assert(record.quickPicks.length === 1, "save-in-place shows no unit quick-pick");
  assert(
    record.warnings.length === 1 && /re-emitted|se regenera/i.test(record.warnings[0]?.message ?? ""),
    "the modal confirmation names the data-loss contract"
  );
  assert(!fs.readFileSync(staged).equals(before), "the source file itself is rewritten");
  assert(fs.existsSync(`${staged}.bak`) && fs.readFileSync(`${staged}.bak`).equals(before), "a one-deep .bak holds the pre-save bytes");
  const sidecar = JSON.parse(fs.readFileSync(`${staged}.edits.json`, "utf8"));
  assert(
    sidecar.bakedThrough === 1 && sidecar.ops.length === 1,
    `the sidecar keeps the full list with the watermark (got bakedThrough=${sidecar.bakedThrough}, ops=${sidecar.ops?.length})`
  );
  await clearDirtyViaNoopSave();
  await closeAll();
});

/**
 * The Ctrl+S join (`saveCustomDocument` → `savers.save()`), as opposed to the
 * Export-menu path above. Same kernel bake, `.bak` and watermark — reached
 * through the Test seam because the suite cannot dirty a document any other
 * way (dirty fires only on webview `editsChanged`, and nothing here can post
 * into the webview).
 */
test("Ctrl+S bakes through the same join as Export save-in-place", async () => {
  const api = await saveTestApi();
  assert(!!api?.saveDocument, "the test-only saveDocument seam is exposed");
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens and posts geometry");

  // The menubar's document chip, host side (`syncDocumentInfo` in provider.ts).
  // Asserted HERE rather than in a standalone case on purpose: this test already
  // opens a document with a pending sidecar op and then bakes it — exactly the
  // lifecycle the chip must track — and every webview the suite opens is a
  // cumulative cost. A standalone case that opened two extra documents pushed a
  // LATER case past whatever resource ceiling the suite sits under (its webview
  // never posted `ready`), a regression untouched HEAD does not have.
  type DocInfo = { type: string; name?: string; path?: string; relativePath?: string; format?: string | null; dirty?: boolean; unsavedEdits?: number };
  const infosOf = (posts: Array<{ type: string }>) => (posts as DocInfo[]).filter((m) => m.type === "documentInfo");
  const openInfos = infosOf(seen);
  assert(openInfos.length >= 1, "a documentInfo is posted on open");
  assert(
    openInfos[0]?.name === path.basename(staged) && openInfos[0]?.path === staged && openInfos[0]?.format === "step",
    `it names the file and its routed format (got ${JSON.stringify(openInfos[0])})`
  );
  // Copy reference quotes this (roadmap "Quotable entity references for agent chats").
  assert(
    typeof openInfos[0]?.relativePath === "string" && openInfos[0].relativePath.endsWith(path.basename(staged)),
    `it carries the workspace-relative path a copied entity reference quotes (got ${JSON.stringify(openInfos[0]?.relativePath)})`
  );
  // Deliberate: the sidecar holds an unbaked op, so the SOURCE FILE does not
  // contain what is on screen — even though VS Code shows the tab clean until
  // the next edit. The chip answers a different question from the tab dot.
  assert(
    openInfos.at(-1)?.dirty === true,
    `an unbaked sidecar tail reports dirty at open (got ${JSON.stringify(openInfos.at(-1))})`
  );
  // The chip's "N unsaved edits": the same predicate, so the sidecar's single
  // unbaked op reads as exactly one.
  assert(
    openInfos.at(-1)?.unsavedEdits === 1,
    `the chip counts the unbaked tail (got ${JSON.stringify(openInfos.at(-1))})`
  );
  // Kernel readiness (status bar): the ready handshake posts a state, and opening
  // a B-rep document must end with OCCT reported ready — inferred from the load
  // call actually succeeding in the worker, not from a flag.
  assert(
    (seen as Array<{ type: string }>).some((m) => m.type === "kernelStatus"),
    "a kernelStatus is posted in the ready handshake"
  );
  assert(
    await waitFor(() =>
      (seen as Array<{ type: string; state?: { occt?: string } }>).some(
        (m) => m.type === "kernelStatus" && m.state?.occt === "ready"
      )
    ),
    "opening a B-rep document leaves OCCT reported ready once the load has succeeded"
  );

  markDirty(api, staged);

  const uri = vscode.Uri.file(staged);
  const later: DocInfo[] = [];
  const infoSub = api.onDidPostMessage?.((m) => void later.push(m as DocInfo));
  const record = await withModals([pick("Save in place")], async () => {
    await api.saveDocument!(uri);
    const settled = await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1);
    assert(settled, "the sidecar watermark lands after Ctrl+S");
  });
  const cleared = await waitFor(() => infosOf(later).some((i) => i.dirty === false), 10000);
  infoSub?.dispose();
  assert(cleared, `the chip is told the document is clean once the bake lands (saw ${JSON.stringify(infosOf(later))})`);
  assert(
    infosOf(later).find((i) => i.dirty === false)?.unsavedEdits === 0,
    "and its unsaved-edit count drops to zero with it"
  );
  // The poster is called at every op-list/watermark transition and deduplicates
  // against the last value it actually sent: no two ADJACENT posts may match.
  const serialized = [...openInfos, ...infosOf(later)].map((i) => JSON.stringify(i));
  assert(
    serialized.every((s, i) => i === 0 || s !== serialized[i - 1]),
    `documentInfo is deduplicated — no back-to-back identical posts (${serialized.length} posts)`
  );
  assert(
    record.warnings.length === 1 && /re-emitted|se regenera/i.test(record.warnings[0]?.message ?? ""),
    "the first Ctrl+S still confirms with the data-loss modal"
  );
  assert(!fs.readFileSync(staged).equals(before), "the source file itself is rewritten");
  assert(fs.existsSync(`${staged}.bak`) && fs.readFileSync(`${staged}.bak`).equals(before), "a one-deep .bak holds the pre-save bytes");
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("Save modal cancellation writes nothing", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);

  const record = await withModals([cancel()], async () => {
    await api.saveDocument!(vscode.Uri.file(staged));
    await sleep(1500);
  });
  assert(record.warnings.length === 1, "the confirmation modal was shown before cancelling");
  assert(fs.readFileSync(staged).equals(before), "a cancelled save leaves the source byte-identical");
  // Compared parsed, not byte-for-byte: `saveDocumentSource` flushes the
  // sidecars (normalizing JSON formatting) BEFORE the modal, so the file's
  // bytes may be re-serialized even though nothing was baked.
  const sidecarAfterCancel = readSidecarJson(`${staged}.edits.json`);
  assert(
    sidecarAfterCancel.bakedThrough !== 1 && (sidecarAfterCancel.ops as unknown[])?.length === 1,
    "a cancelled save advances no watermark and drops no op"
  );
  assert(!fs.existsSync(`${staged}.bak`), "a cancelled save creates no .bak");
  // Still dirty (nothing baked): revert-and-close discards the dot without a save prompt.
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await sleep(500);
  await closeAll();
});

test("A second save advances the watermark without rotating .bak or re-asking", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  const op1 = { op: "translate", targets: ["solid-0"], vec: [5, 0, 0] };
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify({ version: 1, source: path.basename(staged), ops: [op1] }));
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);
  const uri = vscode.Uri.file(staged);

  await withModals([pick("Save in place")], async () => {
    await api.saveDocument!(uri);
    assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1), "the first save lands");
  });
  const bakAfterFirst = fs.readFileSync(`${staged}.bak`);
  const sourceAfterFirst = fs.readFileSync(staged);

  // A new op arrives the way an MCP agent's would — an external sidecar write
  // the watcher reconciles (the suite cannot push ops through the webview).
  seen.length = 0;
  const externalFroms: Array<number | undefined> = [];
  const sub = api.onDidPostMessage?.((m) => {
    if (m.type === "edits") externalFroms.push((m as unknown as { externalFrom?: number }).externalFrom);
    seen.push(m.type === "status" ? (m as unknown as { text: string }).text : m.type);
  });
  try {
    const op2 = { op: "translate", targets: ["solid-0"], vec: [0, 5, 0] };
    fs.writeFileSync(
      `${staged}.edits.json`,
      JSON.stringify({ version: 1, source: path.basename(staged), ops: [op1, op2], bakedThrough: 1 })
    );
    assert(
      await waitFor(() => seen.includes("Edits updated externally"), 15000),
      "the external op is reconciled before the second save"
    );
    // Mark agent-made edits: a pure append by another writer reaches the
    // webview with the index of the first appended op (1 = after op1).
    assert(externalFroms.includes(1), `the reconciled append is posted with externalFrom=1 (saw ${JSON.stringify(externalFroms)})`);
  } finally {
    sub?.dispose();
  }

  // No modal scripted: the second save in a session must not re-confirm, and
  // an unscripted modal would throw via the stub — so reaching the watermark
  // also proves the suppression.
  await withModals([], async () => {
    await api.saveDocument!(uri);
    assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 2, 60000), "the second save advances the watermark to 2");
  });
  const sidecar = readSidecarJson(`${staged}.edits.json`);
  assert((sidecar.ops as unknown[])?.length === 2, "the sidecar keeps both ops after the second save");
  assert(fs.readFileSync(`${staged}.bak`).equals(bakAfterFirst), ".bak stays one-deep (pre-first-save bytes)");
  assert(!fs.readFileSync(staged).equals(sourceAfterFirst), "the source is re-baked with the second op");
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("Reopening a save is stable; a stale watermark double-applies (sensitivity control)", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  const op1 = { op: "translate", targets: ["solid-0"], vec: [5, 0, 0] };
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify({ version: 1, source: path.basename(staged), ops: [op1] }));
  const uri = vscode.Uri.file(staged);

  let seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }> = [];
  assert(await openAndWaitGeometry(staged, api, seen), "the STEP fixture opens");
  markDirty(api, staged);
  await withModals([pick("Save in place")], async () => {
    await api.saveDocument!(uri);
    assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1), "the save lands");
  });
  await sleep(1500); // let the post-save reload's geometry post land
  const g1 = minXOfPosts(seen);
  assert(g1 !== null, "a post-save geometry baseline is recorded");
  await clearDirtyViaNoopSave();
  await closeAll();

  // Clean reopen: the baked tail must NOT replay again.
  seen = [];
  assert(await openAndWaitGeometry(staged, api, seen), "the saved file reopens");
  await sleep(1500);
  const g2 = minXOfPosts(seen);
  assert(g1 !== null && g2 !== null && Math.abs(g2 - g1) < 1e-6, `reopening is geometrically stable (Δx ${g1} → ${g2})`);
  // Same reopen, seen by the menubar's document chip: the watermark now equals
  // the op count, so nothing is unbaked and the chip must NOT claim unsaved
  // edits. Pairs with the "dirty at open" assertion in the Ctrl+S case above.
  const reopenInfos = (seen as Array<{ type: string; name?: string; dirty?: boolean; unsavedEdits?: number }>).filter(
    (m) => m.type === "documentInfo"
  );
  assert(
    reopenInfos.length >= 1 &&
      reopenInfos.at(-1)?.dirty === false &&
      reopenInfos.at(-1)?.unsavedEdits === 0 &&
      reopenInfos.at(-1)?.name === path.basename(staged),
    `a saved document (watermark == op count) reopens reporting clean (got ${JSON.stringify(reopenInfos.at(-1))})`
  );
  await closeAll();

  // Negative control: forge a stale watermark and confirm this harness CAN
  // see the double-apply — otherwise the stability assertion above is vacuous.
  const forged = JSON.parse(fs.readFileSync(`${staged}.edits.json`, "utf8"));
  forged.bakedThrough = 0;
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify(forged));
  seen = [];
  assert(await openAndWaitGeometry(staged, api, seen), "the forged-watermark file reopens");
  await sleep(1500);
  const g3 = minXOfPosts(seen);
  assert(
    g1 !== null && g3 !== null && g3 - g1 > 4 && g3 - g1 < 6,
    `a stale watermark replays the baked +5 op a second time (Δx ${g1} → ${g3})`
  );
  await closeAll();

  // Restore the true watermark: stability returns, proving the file itself
  // was never corrupted by the experiment.
  forged.bakedThrough = 1;
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify(forged));
  seen = [];
  assert(await openAndWaitGeometry(staged, api, seen), "the repaired file reopens");
  await sleep(1500);
  const g4 = minXOfPosts(seen);
  assert(g1 !== null && g4 !== null && Math.abs(g4 - g1) < 1e-6, "the repaired file is stable again");
  await closeAll();
});

test("Save As copies source and sidecars; cross-format is refused", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocumentAs) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
      bakedThrough: 1,
    })
  );
  fs.writeFileSync(
    `${staged}.parts.json`,
    JSON.stringify({ version: 1, source: path.basename(staged), parts: [] })
  );
  assert(await openDocument(staged), "the STEP fixture opens");

  // The workbench's own Save As dialog is native UI the modal stubs cannot
  // intercept, so the Test seam calls the copy join directly — the dialog
  // itself is not what's under test here.
  const dest = path.join(path.dirname(staged), "copy.stp");
  await api.saveDocumentAs(vscode.Uri.file(staged), vscode.Uri.file(dest));
  assert(fs.readFileSync(dest).equals(fs.readFileSync(staged)), "Save As copies the source bytes verbatim");
  assert(fs.existsSync(`${dest}.edits.json`), "the edits sidecar lands beside the destination");
  const copied = readSidecarJson(`${dest}.edits.json`);
  assert(copied.bakedThrough === 1 && (copied.ops as unknown[])?.length === 1, "the copy keeps the watermark verbatim");
  assert(fs.existsSync(`${dest}.parts.json`), "present sidecars copy alongside");

  const crossDest = path.join(path.dirname(staged), "copy.stl");
  let threw = false;
  try {
    await api.saveDocumentAs(vscode.Uri.file(staged), vscode.Uri.file(crossDest));
  } catch (err) {
    threw = /keeps the source format/.test((err as Error).message);
  }
  assert(!fs.existsSync(crossDest), "a cross-format Save As writes nothing");
  assert(threw, "a cross-format Save As fails loudly naming Export instead");
  await closeAll();
});

test("Revert drops the op list to the save point", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument || !api?.revertDocument) return;

  const staged = stage(STEP_FIXTURE);
  const op1 = { op: "translate", targets: ["solid-0"], vec: [5, 0, 0] };
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify({ version: 1, source: path.basename(staged), ops: [op1] }));
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);
  const uri = vscode.Uri.file(staged);

  await withModals([pick("Save in place")], async () => {
    await api.saveDocument!(uri);
    assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1), "the save lands");
  });

  // An unbaked op arrives externally, then File: Revert File must drop it.
  seen.length = 0;
  const sub = api.onDidPostMessage?.((m) =>
    void seen.push(m.type === "status" ? (m as unknown as { text: string }).text : m.type)
  );
  try {
    const op2 = { op: "translate", targets: ["solid-0"], vec: [0, 5, 0] };
    fs.writeFileSync(
      `${staged}.edits.json`,
      JSON.stringify({ version: 1, source: path.basename(staged), ops: [op1, op2], bakedThrough: 1 })
    );
    assert(await waitFor(() => seen.includes("Edits updated externally"), 15000), "the external op is reconciled");
  } finally {
    sub?.dispose();
  }

  seen.length = 0;
  const sub2 = api.onDidPostMessage?.((m) =>
    void seen.push(m.type === "status" ? (m as unknown as { text: string }).text : m.type)
  );
  try {
    await api.revertDocument!(uri);
    const reverted = await waitFor(() => {
      const s = readSidecarJson(`${staged}.edits.json`);
      return s.bakedThrough === 1 && (s.ops as unknown[])?.length === 1;
    });
    assert(reverted, "revert truncates the sidecar to the watermark");
    assert(await waitFor(() => seen.includes("geometry"), 30000), "revert re-tessellates the saved state");
    assert(seen.includes("Reverted to the last save."), "revert reports itself on the status line");
  } finally {
    sub2?.dispose();
  }
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("Hot-exit backup round-trips through the real filesystem and reopens", async () => {
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const sourceUri = vscode.Uri.file(staged);
  const dest = vscode.Uri.file(path.join(tempDir(), "backup"));
  const backup = await writeCustomBackup(sourceUri, [vscode.Uri.file(`${staged}.edits.json`)], dest);
  assert(!!backup.id, "a backup snapshot is written");

  // Mutate past the snapshot (an unsaved tail plus a dirty sidecar edit).
  fs.writeFileSync(staged, Buffer.from("MUTATED SOURCE — MUST BE RESTORED OVER"));
  fs.writeFileSync(`${staged}.edits.json`, JSON.stringify({ version: 1, source: "x", ops: [] }));
  await restoreCustomBackup(backup.id, sourceUri);
  assert(fs.readFileSync(staged).toString("utf8").startsWith("ISO-10303-21"), "restore brings back the real STEP source");
  const restored = readSidecarJson(`${staged}.edits.json`);
  assert((restored.ops as unknown[])?.length === 1, "restore brings back the snapshotted sidecar");
  backup.delete();

  const api = await saveTestApi();
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the restored file opens and posts geometry");
  await closeAll();
});

test("Source-write failure preserves bytes and advances nothing", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);
  const uri = vscode.Uri.file(staged);

  // Fail exactly the temp-sibling write: `vscode.workspace.fs` is a frozen
  // API object (assignment throws), so the fault is injected with the real
  // filesystem instead — a directory where the temp file would land makes
  // `writeFile` fail, and every other path still works.
  const tmpPath = path.join(path.dirname(staged), `${path.basename(staged, ".stp")}.save-tmp.step`);
  fs.mkdirSync(tmpPath);
  const errors: string[] = [];
  const sub = api.onDidPostMessage?.((m) => {
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "");
  });
  try {
    await withModals([pick("Save in place")], async () => {
      await api.saveDocument!(uri);
      await sleep(1500);
    });
  } finally {
    fs.rmSync(tmpPath, { recursive: true, force: true });
    sub?.dispose();
  }
  assert(fs.readFileSync(staged).equals(before), "a failed source write leaves the source byte-identical");
  assert(readSidecarJson(`${staged}.edits.json`).bakedThrough !== 1, "a failed source write advances no watermark");
  assert(fs.existsSync(`${staged}.bak`) && fs.readFileSync(`${staged}.bak`).equals(before), ".bak (written before the temp file) still holds the pre-save bytes");
  assert(errors.some((e) => /Save in place failed/.test(e)), "the failure surfaces instead of reading as a save");
  // Still dirty (nothing baked): revert-and-close discards the dot without a save prompt.
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await sleep(500);
  await closeAll();
});

test("Watermark-write failure rolls the source back; retry then succeeds", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);
  const uri = vscode.Uri.file(staged);

  // Fail exactly the watermark write: the source IS rewritten first, so
  // without the rollback this would leave a baked file with a stale sidecar.
  // `vscode.workspace.fs` is frozen (assignment throws), so the fault is
  // injected with the real filesystem: a directory where the sidecar lives
  // makes its `writeFile` fail. Note the save's own `flushSidecars()` also
  // fails on it first — that posts "Save failed" but does not stop the bake,
  // which is exactly the partial state under test.
  const sidecarPath = `${staged}.edits.json`;
  const sidecarContent = fs.readFileSync(sidecarPath);
  fs.rmSync(sidecarPath);
  fs.mkdirSync(sidecarPath);
  const errors: string[] = [];
  const reconciles: string[] = [];
  const sub = api.onDidPostMessage?.((m) => {
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "");
    if (m.type === "status") reconciles.push((m as unknown as { text: string }).text);
  });
  try {
    await withModals([pick("Save in place")], async () => {
      await api.saveDocument!(uri);
      await sleep(1500);
    });
  } finally {
    fs.rmSync(sidecarPath, { recursive: true, force: true });
    fs.writeFileSync(sidecarPath, sidecarContent);
    sub?.dispose();
  }
  assert(fs.readFileSync(staged).equals(before), "the source is rolled back to its pre-save bytes");
  assert(readSidecarJson(sidecarPath).bakedThrough !== 1, "the watermark stays down after the rollback");
  assert(
    errors.some((e) => /watermark write failed/.test(e) && /restored to its pre-save bytes/.test(e)),
    "the rollback reports itself loudly instead of claiming a save"
  );

  // While the sidecar was a directory, the edits watcher read it as
  // unreadable — and `readEdits` degrades an unreadable file to an EMPTY op
  // list, so the session's in-memory ops were wiped (a retry right now would
  // see an empty tail and correctly no-op). Restoring the file re-fires the
  // watcher; the retry must wait for that reconcile first. This is genuine
  // coverage of recovery-through-reconciliation, not test choreography.
  const reconciledBefore = reconciles.filter((t) => t === "Edits updated externally").length;
  const sub2 = api.onDidPostMessage?.((m) => {
    if (m.type === "status" && (m as unknown as { text: string }).text === "Edits updated externally") reconciles.push("Edits updated externally");
  });
  try {
    // Best-effort (no assert): if the wipe happened, this restores the ops
    // before the retry; if it didn't, the retry works immediately and the
    // final watermark assertion below discriminates either way.
    await waitFor(
      () => reconciles.filter((t) => t === "Edits updated externally").length > reconciledBefore,
      15000
    );
  } finally {
    sub2?.dispose();
  }

  // The documented recovery is simply saving again: no modal (the `.bak`
  // already exists from the failed attempt), watermark lands, source bakes.
  await withModals([], async () => {
    await api.saveDocument!(uri);
    assert(await waitFor(() => readSidecarJson(sidecarPath).bakedThrough === 1, 60000), "retrying the save after the rollback succeeds");
  });
  assert(!fs.readFileSync(staged).equals(before), "the retried save rewrites the source");
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("A dirty edits sidecar fails the save before any write or modal", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);

  const sidecar = vscode.Uri.file(`${staged}.edits.json`);
  const doc = await vscode.workspace.openTextDocument(sidecar);
  const editor = await vscode.window.showTextDocument(doc);
  await editor.edit((e) => e.insert(new vscode.Position(0, 0), " "));
  assert(doc.isDirty, "the edits sidecar is open with unsaved changes");

  const errors: string[] = [];
  const sub = api.onDidPostMessage?.((m) => {
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "");
  });
  // No modal scripted: the pre-check must trip before the confirmation, and
  // an unscripted modal would throw via the stub.
  const record = await withModals([], async () => {
    await api.saveDocument!(vscode.Uri.file(staged));
    await sleep(1500);
  });
  sub?.dispose();
  assert(record.warnings.length === 0, "no confirmation modal opens when the sidecar is dirty");
  assert(fs.readFileSync(staged).equals(before), "the source is untouched");
  assert(!fs.existsSync(`${staged}.bak`), "no .bak is created for a pre-check refusal");
  assert(errors.some((e) => /unsaved changes/i.test(e)), "the refusal names the dirty sidecar");

  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await sleep(300);
  await withModals([pick("Save in place")], async () => {
    await api.saveDocument!(vscode.Uri.file(staged));
    assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1, 60000), "the save goes through once the buffer is clean");
  });
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("Save-time rebind keeps Part and annotation ids on a translated save", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument) return;

  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    })
  );
  fs.writeFileSync(
    `${staged}.parts.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      parts: [{ name: "Body", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }],
    })
  );
  fs.writeFileSync(
    `${staged}.annotations.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      annotations: [
        {
          id: "ann-1",
          tool: "distance",
          text: "5 mm",
          anchorPoint: [0, 0, 0],
          linePoints: [],
          volumes: ["solid-0"],
          surfaces: [],
          lines: [],
          points: [],
        },
      ],
    })
  );
  const seen: Array<{ type: string }> = [];
  const errors: string[] = [];
  assert(await openAndWaitGeometry(staged, api, seen as never), "the STEP fixture opens");
  markDirty(api, staged);
  const sub = api.onDidPostMessage?.((m) => {
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "");
  });
  try {
    await withModals([pick("Save in place")], async () => {
      await api.saveDocument!(vscode.Uri.file(staged));
      assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1, 60000), "the save lands");
    });
    await sleep(2000); // the two-byte rebind runs after the watermark write
  } finally {
    sub?.dispose();
  }
  const parts = JSON.parse(fs.readFileSync(`${staged}.parts.json`, "utf8"));
  assert(
    parts.parts?.[0]?.volumes?.join(",") === "solid-0",
    `the Part still references solid-0 after the save (got ${JSON.stringify(parts.parts?.[0]?.volumes)})`
  );
  const annotations = JSON.parse(fs.readFileSync(`${staged}.annotations.json`, "utf8"));
  assert(
    annotations.annotations?.[0]?.volumes?.join(",") === "solid-0",
    "the annotation anchor survives the save"
  );
  assert(!errors.some((e) => /Could not rebind/.test(e)), "no rebind-failure warning is posted for an identical-shape save");
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("Mesh save-in-place (STL) bakes with .bak + watermark; second save is a no-op", async () => {
  const api = await saveTestApi();
  if (!api?.saveDocument || !api?.setExportMeshStub) return;

  const staged = stage(STL_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "translate", targets: ["node-0"], vec: [5, 0, 0] }],
    })
  );
  const before = fs.readFileSync(staged);
  const stubBytes = fs.readFileSync(STL_FIXTURE);
  api.setExportMeshStub(() => stubBytes);
  const seen: Array<{ type: string; bakedThrough?: number }> = [];
  const sub = api.onDidPostMessage?.((m) => void seen.push(m as never));
  try {
    // Mesh sources post `loadUrl`, never `geometry` (see `loadModel`'s route
    // branch) — so this waits for the tab plus sidecar hydration, not a
    // geometry post. The stub covers the serialization the harness cannot
    // reach (no code here can answer a webview `exportMesh` round trip).
    assert(await openDocument(staged), "the STL fixture opens");
    await sleep(4000);
    markDirty(api, staged);
    // Tier 0 Phase 3: a mesh source offers its OWN format first, like B-rep.
    const record = await withModals([pick("STL"), pick("Save in place")], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1, 60000), "the mesh watermark lands");
    });
    const offered = record.quickPicks[0]?.labels ?? [];
    assert(offered[0] === "STL", `the source's own mesh format leads the quick-pick (offered ${JSON.stringify(offered)})`);
    assert(record.saveDialogs.length === 0, "mesh save-in-place shows no save dialog");
    assert(fs.readFileSync(staged).equals(stubBytes), "the source is replaced by the serialized bytes");
    assert(fs.existsSync(`${staged}.bak`) && fs.readFileSync(`${staged}.bak`).equals(before), "a one-deep .bak holds the pre-save bytes");
    const editsPost = [...seen].reverse().find((m) => m.type === "edits");
    assert(editsPost?.bakedThrough === 1, "the webview is told the new save point so its replay slices the tail");

    // Empty tail: no modal (unscripted would throw), no rewrite.
    const savedOnce = fs.readFileSync(staged);
    await withModals([], async () => {
      await api.saveDocument!(vscode.Uri.file(staged));
      await sleep(1500);
    });
    assert(fs.readFileSync(staged).equals(savedOnce), "a second save with an empty tail rewrites nothing");
  } finally {
    sub?.dispose();
    api.setExportMeshStub(undefined);
  }
  await clearDirtyViaNoopSave();
  await closeAll();
});

/**
 * A real asymmetry in `provider.ts` that nothing checked: Escape on the FORMAT
 * pick cancels the whole export, but Escape on the UNIT pick must NOT — it
 * falls back to "mm", because declining an optional step should never discard
 * the export.
 */
test("Escape cancels on the format pick, but not on the unit pick", async () => {
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");

  const cancelledOut = path.join(path.dirname(staged), "cancelled.brep");
  await withModals([cancel()], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await sleep(1500);
  });
  assert(!fs.existsSync(cancelledOut), "Escape on the format pick writes nothing");

  const unitOut = path.join(path.dirname(staged), "unit-escaped.brep");
  await withModals([pick("BREP"), cancel(), save(unitOut)], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await waitForFile(unitOut);
  });
  assert(fs.existsSync(unitOut), "Escape on the unit pick still exports (falls back to mm)");
  await closeAll();
});

test("Export Silhouette SVG… offers the view list and writes a parseable drawing", async () => {
  const staged = stage(STEP_FIXTURE);
  const out = path.join(path.dirname(staged), "silhouette.svg");
  assert(await openDocument(staged), "the STEP fixture opens");

  const record = await withModals([pick("Front"), pick("Native"), save(out)], async () => {
    await vscode.commands.executeCommand("cad-preview.exportSvg");
    await waitForFile(out);
  });

  const views = record.quickPicks[0]?.labels ?? [];
  assert(views.length > 0, `the view quick-pick opened (offered ${JSON.stringify(views)})`);
  assert(fs.existsSync(out), "the SVG is written");
  if (fs.existsSync(out)) {
    const svg = fs.readFileSync(out, "utf8");
    assert(svg.startsWith("<svg") || svg.includes("<svg"), "the output is an SVG document");
    assert(!/NaN|Infinity/.test(svg), "the SVG contains no NaN/Infinity coordinates");
  }
  await closeAll();
});

/**
 * Roadmap "Batch export with per-file results": the session-free command runs
 * over files on disk — a good STEP exports, a corrupt one and an STL (no
 * B-rep) become failed rows, sources stay byte-identical, and no editor tab
 * is ever opened for any of them.
 */
test("Batch Export… writes one row per file, never aborts on a bad file, and opens no editors", async () => {
  await closeAll();
  const good = stage(STEP_FIXTURE);
  const dir = path.dirname(good);
  const corrupt = path.join(dir, "corrupt.stp");
  fs.writeFileSync(corrupt, "ISO-10303-21;\nnot really a step file\n");
  const mesh = path.join(dir, "cube.stl");
  fs.copyFileSync(STL_FIXTURE, mesh);
  const outDir = path.join(dir, "out");
  const goodBefore = fs.readFileSync(good);
  const tabsBefore = vscode.window.tabGroups.all.reduce((n, g) => n + g.tabs.length, 0);

  let batchResult: { rows?: Array<{ input?: string; status?: string; error?: string }> } | undefined;
  const record = await withModals(
    [openAnswer(good, corrupt, mesh), pick("BREP (.brep)"), openAnswer(outDir), pick("Skip existing outputs")],
    async () => {
      fs.mkdirSync(outDir, { recursive: true });
      batchResult = await vscode.commands.executeCommand("cad-preview.batchExport");
    }
  );
  assert(labelOffered(record.quickPicks[0]?.labels ?? [], "Drawing sheet — SVG"), "the target pick offers drawing sheets too");
  const written = fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : [];
  // On failure, name every row and its error. `saw []` on its own is what made
  // this test undiagnosable when it began failing on CI: the per-row results
  // live only in the report panel, and nothing observed them. Two of the three
  // inputs are SUPPOSED to fail (a corrupt STEP, and an STL that cannot become
  // a BREP), so this is a claim about the third row — and the rows say exactly
  // which one went wrong and why. `runBatchExportCommand` returns its result
  // and the registration forwards it, purely so this is observable.
  const rows = (batchResult?.rows ?? [])
    .map((r) => `${path.basename(String(r.input))}=${r.status}${r.error ? `(${r.error})` : ""}`)
    .join(", ");
  assert(
    JSON.stringify(written) === JSON.stringify(["block.brep"]),
    `exactly the good file was exported (saw ${JSON.stringify(written)}) — rows: ${rows || "(no result)"}`
  );
  assert(Buffer.compare(goodBefore, fs.readFileSync(good)) === 0, "the source file is byte-identical");
  // tabGroups updates asynchronously after createWebviewPanel returns, so
  // poll briefly instead of reading once (a single read raced in the full run).
  const countTabs = () => vscode.window.tabGroups.all.reduce((n, g) => n + g.tabs.length, 0);
  for (let i = 0; i < 40 && countTabs() < tabsBefore + 1; i++) await sleep(100);
  const tabsAfter = countTabs();
  // The report panel is the only new tab (a webview panel, not a CAD editor).
  const cadTabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputCustom);
  assert(cadTabs.length === 0, `no CAD editor was opened (saw ${cadTabs.length})`);
  assert(tabsAfter === tabsBefore + 1, `one report panel opened (tabs ${tabsBefore} → ${tabsAfter})`);
  await closeAll();
});

/**
 * Roadmap "Preparation report bundle": with no tab focused, the command asks
 * for a model and a folder, and writes report.json + a script-free report.html
 * whose every section carries a status — none dropped.
 */
test("Preparation Report… writes report.json and a self-contained report.html with a status per section", async () => {
  await closeAll();
  const model = stage(STEP_FIXTURE);
  const outDir = path.join(path.dirname(model), "report");
  fs.mkdirSync(outDir, { recursive: true });
  await withModals([openAnswer(model), openAnswer(outDir)], async () => {
    await vscode.commands.executeCommand("cad-preview.prepReport");
  });
  const json = path.join(outDir, "report.json");
  const html = path.join(outDir, "report.html");
  assert(fs.existsSync(json) && fs.existsSync(html), "report.json and report.html are written");
  if (fs.existsSync(json)) {
    const report = JSON.parse(fs.readFileSync(json, "utf8"));
    const statuses = Object.fromEntries(report.sections.map((s: { id: string; status: string }) => [s.id, s.status]));
    assert(report.sections.length === 14 && report.sections.every((s: { status: string }) => ["ok", "partial", "unavailable", "skipped"].includes(s.status)), `every section carries a status (${JSON.stringify(statuses)})`);
    assert(statuses.identity === "ok" && statuses.mass === "ok" && statuses.smallFeatures === "ok" && statuses.mesh === "ok", `identity, mass, small-features and mesh sections ran (${JSON.stringify(statuses)})`);
    assert(statuses.meshHealth === "unavailable" && statuses.snapshots === "skipped", "inapplicable and opt-in sections are listed, not omitted");
  }
  if (fs.existsSync(html)) {
    const text = fs.readFileSync(html, "utf8");
    assert(!/<script/i.test(text) && !/(src|href)="https?:/.test(text), "report.html has no scripts and no network references");
  }
  await closeAll();
});

/**
 * Roadmap "Drawing-sheet settings and reusable templates": the form replaces
 * the two quick-picks. The suite answers it through the Test seam (the form is
 * a webview it cannot click) and checks that every setting reaches the sheet.
 */
test("Export Drawing Sheet applies the form's settings: views, scale, projection and title-block fields", async () => {
  const api = await saveTestApi();
  if (!api?.setSheetFormAnswer) return;
  const staged = stage(STEP_FIXTURE);
  const out = path.join(path.dirname(staged), "sheet.svg");
  assert(await openDocument(staged), "the STEP fixture opens");
  let offeredTemplates: string[] = [];
  api.setSheetFormAnswer(async (opts) => {
    const o = opts as { templates: () => Promise<Array<{ name: string }>> };
    offeredTemplates = (await o.templates()).map((t) => t.name);
    return { views: ["front", "top"], projection: "third", paper: "fit", scale: "2:1", format: "svg", title: "Bracket", fields: { author: "Ann", drawingNumber: "D-7" }, holeCallouts: true };
  });
  try {
    await withModals([save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.exportSheet");
      await waitForFile(out);
    });
  } finally {
    api.setSheetFormAnswer(undefined);
  }
  assert(offeredTemplates.includes("iso-a3-first"), `the form is offered the bundled templates (got ${JSON.stringify(offeredTemplates)})`);
  const svg = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  assert(/id="view-front"/.test(svg) && /id="view-top"/.test(svg) && !/id="view-right"/.test(svg), "exactly the chosen views are drawn");
  assert(/Scale 2:1/.test(svg) && /Third-angle projection/.test(svg), "scale and projection reach the title block");
  assert(!/need a B-rep source/.test(svg), "hole callouts on a B-rep source are accepted without a mesh-source warning");
  assert(/Bracket/.test(svg) && /Drawn Ann/.test(svg) && /Dwg D-7/.test(svg), "the title and fields are drawn");
  await closeAll();
});

/**
 * Feasibility probe for covering `provider.ts`'s six external-change watchers.
 *
 * Those watchers reconcile by `webview.postMessage` with NO host-side
 * observable, so asserting on them would need a test-only seam in production
 * code. Before building one, this checks the cheaper precondition: does
 * `createFileSystemWatcher` with a `RelativePattern` on a temp dir deliver
 * events at all when that dir is NOT covered by any open workspace folder?
 * (The test host always opens with `runTest.ts`'s deliberately-empty launch
 * root; the watched dir here is a different temp dir outside it.) If it does
 * not, the whole sub-item is moot and no seam is worth adding.
 */
test("file-system watchers deliver events for files outside the open workspace", async () => {
  const dir = tempDir();
  const target = path.join(dir, "probe.json");
  let fired = 0;
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(dir), "probe.json")
  );
  watcher.onDidCreate(() => { fired++; });
  watcher.onDidChange(() => { fired++; });
  try {
    await sleep(500); // let the watcher register with the file-watching service
    fs.writeFileSync(target, JSON.stringify({ a: 1 }));
    await waitFor(() => fired > 0, 8000);
    assert(fired > 0, `an external write is delivered to a RelativePattern watcher (fired ${fired}x)`);
  } finally {
    watcher.dispose();
  }
});

/**
 * The external-change watchers, via the `ExtensionMode.Test`-gated seam
 * `extension.ts` exposes. These reconcile by posting to the webview and nothing
 * else, so this is the only way to observe them from the host side.
 *
 * The reconciliation is content-COMPARED, not event-triggered: writing content
 * identical to what the extension already holds is by design a no-op. So the
 * test writes something genuinely different and waits out the 300 ms debounce.
 */
test("an external .parts.json edit is reconciled into the webview", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  const api = ext?.exports as { onDidPostMessage?: vscode.Event<{ type: string }> } | undefined;
  assert(!!api?.onDidPostMessage, "the test-only API is exposed under ExtensionMode.Test");
  if (!api?.onDidPostMessage) return;

  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");

  const seen: string[] = [];
  const sub = api.onDidPostMessage((m) => { seen.push(m.type); });
  try {
    fs.writeFileSync(
      `${staged}.parts.json`,
      JSON.stringify({ version: 1, source: path.basename(staged), parts: [{ name: "FromDisk", color: "#ff0000", volumes: [], surfaces: [], lines: [], points: [] }] })
    );
    const got = await waitFor(() => seen.includes("parts"), 15000); // 300ms debounce + async read
    assert(got, `the .parts.json watcher posts a "parts" message (saw ${JSON.stringify(seen.slice(-8))})`);
    assert(
      seen.includes("status"),
      "the reconciliation also reports itself on the status line"
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * The sixth watcher. Same mechanism as the .parts.json case above; worth its
 * own test because a new watcher is easy to add to the list and forget to
 * register, and nothing else in the suite would notice.
 */
test("an external .planes.json edit is reconciled into the webview", async () => {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  const api = ext?.exports as { onDidPostMessage?: vscode.Event<{ type: string }> } | undefined;
  if (!api?.onDidPostMessage) return;

  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens for the planes watcher");

  const seen: string[] = [];
  const sub = api.onDidPostMessage((m) => { seen.push(m.type); });
  try {
    fs.writeFileSync(
      `${staged}.planes.json`,
      JSON.stringify({
        version: 1,
        source: path.basename(staged),
        planes: [{ id: "plane-0", name: "FromDisk", point: [1, 2, 3], normal: [0, 0, 1] }],
      })
    );
    const got = await waitFor(() => seen.includes("planes"), 15000); // 300ms debounce + async read
    assert(got, `the .planes.json watcher posts a "planes" message (saw ${JSON.stringify(seen.slice(-8))})`);
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `author-profiles-on-a-named-construction-pl`): a
 * profile authored on a named construction plane, across reopen — the
 * picker half is covered over the real bundle by test:webview; what had no
 * case is the HOST resolution (resolvePlaneRefs on load): the sketch lands
 * on its plane, follows a plane move (overwriting a stale persisted
 * cache), and freezes on the last-good cache when the plane is deleted.
 * Sidecars are staged directly on disk (the state a real session leaves;
 * seam-fed editsChanged state does not survive editor close in this
 * harness). Staged analytically: `block.stp` is 3×4×5 centred on the
 * origin; a 4×4 square profile on plane (10,0,0)/+Z extruded 5 along +Z
 * unions to x[-1.5,12] y[-2,2] z[-2.5,5]; moving the plane to (20,6,0)
 * shifts the union to x[-1.5,22] y[-2,8] z[-2.5,5]; deleting the plane
 * freezes exactly that bbox.
 */
test("a profile on a named plane lands, follows a plane move, and freezes when the plane is deleted", async () => {
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const uri = vscode.Uri.file(staged);
  const sourceBefore = fs.readFileSync(staged);
  type Seen = Array<{ type: string; meshes?: Array<{ positions?: string }> }>;
  const plane = (point: [number, number, number]) => ({ id: "plane-0", name: "Datum", point, normal: [0, 0, 1] as [number, number, number] });
  const rectOp = (centre: [number, number, number]) => ({
    op: "addRectangleProfile", width: 4, height: 4, planeId: "plane-0",
    offsetU: 0, offsetV: 0, rotationDeg: 0,
    center: centre, normal: [0, 0, 1], up: [1, 0, 0],
  });
  const extrudeOp = { op: "extrude", profile: "face-6", dir: [0, 0, 1], length: 5 };
  const writeEdits = (centre: [number, number, number]) =>
    fs.writeFileSync(
      `${staged}.edits.json`,
      JSON.stringify({ version: 1, source: path.basename(staged), ops: [rectOp(centre), extrudeOp] })
    );
  const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
  const bboxIs = (seen: Seen, min: number[], max: number[]) => {
    const e = extentOfPosts(seen);
    return e !== null && near(e.min, min) && near(e.max, max);
  };
  // One open cycle: attach the observer, open, and wait until the geometry
  // post carries the phase's analytic bbox (the load may post geometry
  // before the replayed result settles).
  const phase = async (label: string, min: number[], max: number[]) => {
    const seen: Seen = [];
    const sub = api.onDidPostMessage((m) => seen.push(m as { type: string }));
    try {
      assert(await openDocument(staged), `${label}: the staged STEP opens`);
      assert(await waitFor(() => bboxIs(seen, min, max), 60000), `${label}: geometry posts with the analytic bbox`);
      assert(bboxIs(seen, min, max), `${label}: bbox is exactly x[${min[0]},${max[0]}] y[${min[1]},${max[1]}] z[${min[2]},${max[2]}] (got ${JSON.stringify(extentOfPosts(seen))})`);
    } finally {
      sub.dispose();
    }
    await closeAll();
  };

  await writePlanes(uri, [plane([10, 0, 0])]);
  writeEdits([10, 0, 0]);
  await phase("phase A (lands on the plane)", [-1.5, -2, -2.5], [12, 2, 5]);

  // Move the plane, leaving the persisted cache stale at A: resolution on
  // load must overwrite it (the bbox follows the plane, not the cache).
  await writePlanes(uri, [plane([20, 6, 0])]);
  writeEdits([10, 0, 0]);
  await phase("phase B (follows the plane move)", [-1.5, -2, -2.5], [22, 8, 5]);

  // Delete the plane, persisting the B cache a resolved session would have
  // stored: the op replays from the frozen placement.
  await writePlanes(uri, []);
  writeEdits([20, 6, 0]);
  await phase("phase C (frozen cache)", [-1.5, -2, -2.5], [22, 8, 5]);

  assert(Buffer.compare(sourceBefore, fs.readFileSync(staged)) === 0, "the source stays byte-identical throughout");
});

test("MMG host remesh writes a new mesh and rebound material Parts without touching the source", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api.onDidPostMessage, "MMG host test seams are available");
  const staged = stage(path.join(ROOT, "examples/MED/two-material-tets.med"));
  const sourceBytes = fs.readFileSync(staged);
  assert(await openDocument(staged), "MMG MED source opens");
  const dest = path.join(path.dirname(staged), "mmg-host.med");
  const seen: Array<{ type: string; written?: string; warnings?: string[] }> = [];
  const sub = api!.onDidPostMessage!(m => seen.push(m));
  try {
    const record = await withModals([save(dest)], async () => {
      await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "remeshRequest", requestId: "mmg-host", source: "file", options: { hmax: 0.6 }, meshOptions: DEFAULT_MESH_OPTIONS });
    });
    assert(record.saveDialogs[0]?.filters?.["MED mesh (named regions)"]?.[0] === "med", "MMG save dialog offers its region-preserving format");
    assert(seen.some(m => m.type === "remeshResult" && m.written === dest), "MMG handler posts the actual output path");
    assert(fs.existsSync(dest) && fs.statSync(dest).size > 0, "MMG handler writes the remeshed FE file");
    const parts = parsePartsJson(fs.readFileSync(`${dest}.parts.json`, "utf8"));
    assert(parts.length === 2 && parts.every(p => p.surfaces.length > 0), "MMG handler rebinds both material Parts to new facet ids");
    assert(fs.readFileSync(staged).equals(sourceBytes), "MMG host flow leaves the source unchanged");
    assert(seen.some(m => m.warnings?.some(w => /data was dropped/.test(w))), "MMG host flow reports dropped field data");
  } finally { sub.dispose(); await closeAll(); }
});

test("MMG host generated mode preserves a CAD boundary Part", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api.onDidPostMessage, "MMG generated host seams are available");
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(`${staged}.parts.json`, JSON.stringify({ version: 1, source: path.basename(staged), parts: [{ name: "Wall", color: "#ff0000", volumes: [], surfaces: ["face-0"], lines: [], points: [] }] }));
  assert(await openDocument(staged), "MMG CAD source opens");
  const dest = path.join(path.dirname(staged), "mmg-generated.med");
  await withModals([save(dest)], async () => {
    await api!.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "remeshRequest", requestId: "mmg-generated", source: "generated", options: { hmax: 1 }, meshOptions: { ...DEFAULT_MESH_OPTIONS, sizeMax: 2 } });
  });
  assert(fs.existsSync(dest), "MMG generated host flow writes its remeshed result");
  const parts = parsePartsJson(fs.readFileSync(`${dest}.parts.json`, "utf8"));
  assert(parts.some(p => p.name === "Wall" && p.color === "#ff0000" && p.surfaces.length > 0), "MMG generated host flow preserves boundary Part name, colour and membership");
  await closeAll();
});

test("MMG host dismissal and source-path refusal do not write", async () => {
  const api = await saveTestApi();
  assert(!!api?.simulateWebviewMessage && !!api.onDidPostMessage, "MMG refusal host seams are available");
  const staged = stage(path.join(ROOT, "examples/MED/two-material-tets.med"));
  const bytes = fs.readFileSync(staged);
  assert(await openDocument(staged), "MMG source opens for dismissal/refusal");
  const seen: Array<{ type: string; cancelled?: boolean; message?: string }> = [];
  const sub = api!.onDidPostMessage!(m => seen.push(m));
  const message = { type: "remeshRequest", requestId: "mmg-dismiss", source: "file", options: {}, meshOptions: DEFAULT_MESH_OPTIONS };
  try {
    await withModals([cancel()], () => api!.simulateWebviewMessage!(vscode.Uri.file(staged), message));
    assert(seen.some(m => m.type === "remeshResult" && m.cancelled), "MMG dismissed save is explicitly cancelled");
    await withModals([save(staged)], () => api!.simulateWebviewMessage!(vscode.Uri.file(staged), { ...message, requestId: "mmg-refuse" }));
    assert(seen.some(m => m.type === "remeshError" && /new file/.test(m.message ?? "")), "MMG refuses the original source as output");
    assert(fs.readFileSync(staged).equals(bytes), "MMG dismissal/refusal leaves the source byte-identical");
  } finally { sub.dispose(); await closeAll(); }
});

/**
 * Roadmap "Explicit external-change conflict handling": an external sidecar
 * write that lands while this editor has an UNSAVED (debounce-pending)
 * change is a conflict, never a silent last-writer-wins. The suite injects
 * the local change through the Test seam (it cannot post into a webview),
 * then races an external write inside the 500 ms autosave window.
 */
test("a parts conflict prompts, and 'Keep mine' overwrites the disk version", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens for the parts conflict");
  await sleep(1500); // let the open settle (initial fingerprints, ready hydration)
  const partsFile = `${staged}.parts.json`;
  const part = (name: string) => ({ name, color: "#ff0000", volumes: [], surfaces: [], lines: [], points: [] });
  const record = await withModals([pick("Keep mine")], async () => {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "partsChanged", parts: [part("Mine")] });
    fs.writeFileSync(partsFile, JSON.stringify({ version: 1, source: path.basename(staged), parts: [part("Theirs"), part("Theirs2")] }));
    const settled = await waitFor(() => {
      try {
        return JSON.parse(fs.readFileSync(partsFile, "utf8")).parts?.[0]?.name === "Mine";
      } catch {
        return false;
      }
    }, 15000);
    assert(settled, "choosing 'Keep mine' writes this editor's parts over the external version");
  });
  assert(record.warnings.length === 1, `exactly one conflict prompt was shown (saw ${record.warnings.length})`);
  const msg = record.warnings[0]?.message ?? "";
  assert(/Parts for .*changed on disk|(Piezas|Partes) de .*cambió en disco/.test(msg), `the prompt names the kind and file (got "${msg}")`);
  assert(
    (msg.includes("disk now has 2 parts") || msg.includes("el disco tiene ahora 2 piezas")) &&
      (msg.includes("this editor has 1 part") || msg.includes("este editor tiene 1 pieza")),
    `the prompt summarizes both sides (got "${msg}")`
  );
  await closeAll();
});

test("an edits conflict prompts, and 'Reload from disk' adopts the disk version without overwriting it", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens for the edits conflict");
  await sleep(1500);
  const editsFile = `${staged}.edits.json`;
  const box = (x: number) => ({ op: "addBox", center: [x, 0, 0], size: [1, 1, 1] });
  const diskOps = [box(10), box(20)];
  const seen: Array<{ type: string; ops?: unknown[] }> = [];
  const sub = api.onDidPostMessage((m) => seen.push(m as { type: string; ops?: unknown[] }));
  try {
    const record = await withModals([pick("Reload from disk")], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "editsChanged", ops: [box(5)], variables: [] });
      fs.writeFileSync(editsFile, JSON.stringify({ version: 1, source: path.basename(staged), ops: diskOps }));
      const adopted = await waitFor(() => seen.some((m) => m.type === "edits" && Array.isArray(m.ops) && m.ops.length === 2), 15000);
      assert(adopted, "choosing 'Reload from disk' posts the disk's two ops to the webview");
    });
    assert(record.warnings.length === 1, `exactly one conflict prompt was shown (saw ${record.warnings.length})`);
    assert(
      /disk now has 2 ops|el disco tiene ahora 2 operaciones/.test(record.warnings[0]?.message ?? ""),
      "the prompt counts the disk ops"
    );
    await sleep(1500); // past the autosave debounce: the local op must NOT land on disk
    const onDisk = readSidecarJson(editsFile).ops ?? [];
    assert(onDisk.length === 2, `the external version survives on disk (found ${onDisk.length} ops)`);
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});


test("an external layers write reconciles, a dirty layers buffer refuses the write, and a filtered export draws one group", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens for the layers round trip");
  await sleep(1500); // let the open settle (initial fingerprints, ready hydration)
  const layersFile = `${staged}.layers.json`;
  const layer = (id: string, name: string) => ({ id, name, color: "#ff0000", visible: true, locked: false, volumes: [], surfaces: [], lines: [], points: [] });
  const seen: string[] = [];
  const sub = api.onDidPostMessage?.((m) => {
    void seen.push(m.type === "status" ? (m as unknown as { text: string }).text : m.type);
  });
  try {
    // An MCP agent's write lands the way edits/parts do — content-compared,
    // then posted to the webview with a status line.
    fs.writeFileSync(
      layersFile,
      JSON.stringify({ version: 1, source: path.basename(staged), nextId: 2, layers: [layer("layer-0", "Default"), layer("layer-1", "Dims")] })
    );
    assert(await waitFor(() => seen.includes("Layers updated externally"), 15000), "the external layers write is reconciled");
  } finally {
    sub?.dispose();
  }

  // A dirty layers buffer refuses the debounced write instead of clobbering
  // hand-typed JSON — the same DirtyBufferError seam every other sidecar has.
  const before = fs.readFileSync(layersFile);
  const sidecar = vscode.Uri.file(layersFile);
  const doc = await vscode.workspace.openTextDocument(sidecar);
  const editor = await vscode.window.showTextDocument(doc);
  await editor.edit((e) => e.insert(new vscode.Position(0, 0), " "));
  assert(doc.isDirty, "the layers sidecar is open with unsaved changes");
  const errors: string[] = [];
  const sub2 = api.onDidPostMessage?.((m) => {
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "");
  });
  try {
    await withModals([], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "layersChanged",
        layers: [layer("layer-0", "Default"), layer("layer-1", "Renamed")],
        nextId: 2,
      });
      await sleep(1500); // past the autosave debounce
    });
  } finally {
    sub2?.dispose();
  }
  assert(fs.readFileSync(layersFile).equals(before), "the dirty buffer's disk bytes are untouched");
  assert(errors.some((e) => /unsaved changes/i.test(e)), "the refusal names the dirty sidecar");
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await sleep(300);

  // Filtered drawing export through the real provider (same session, so this
  // adds no second open): the view/layers/unit picks, the save dialog, and
  // the real kernel-worker export — the host half no webview harness can
  // reach. block.stp is one 3×4×5 box (face-0..5).
  //
  // Positioned late on purpose: this suite's live-webview/kernel budget is
  // order-sensitive (bisected — this same flow placed early deterministically
  // starved the save/reopen block's kernel windows here, while late it is
  // green), so young heavyweight flows live down here with the other
  // kernel-touching tail tests rather than up front.
  const out = path.join(path.dirname(staged), "layer-one.svg");
  const sourceBefore = fs.readFileSync(staged);
  const one = { id: "layer-1", name: "One", color: "#ff0000", visible: true, locked: false, volumes: [], surfaces: ["face-0"], lines: [], points: [] };
  const none = { id: "layer-0", name: "Default", color: "#b8b8b8", visible: true, locked: false, volumes: [], surfaces: [], lines: [], points: [] };
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "layersChanged", layers: [none, one], nextId: 2 });
  const record = await withModals([pick("Front"), pick("One"), pick("Native"), save(out)], async () => {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "exportSvgRequest" });
    await waitForFile(out, 120000); // a real OCCT tessellation + projection runs first
  });
  const layersPick = record.quickPicks.find((q) => labelOffered([q.placeHolder ?? ""], "Drawing layers…"));
  assert(
    layersPick !== undefined &&
      layersPick.labels.includes("One") &&
      labelOffered([layersPick.labels[0] ?? ""], "All layers"),
    `the layers pick offers All layers first plus the named layer (got ${JSON.stringify(layersPick?.labels)})`
  );
  const svg = fs.readFileSync(out, "utf8");
  assert(svg.includes('<g id="layer-1">'), "the filtered drawing groups its output per layer");
  assert(!svg.includes('<g id="layer-0">'), "only the picked layer is drawn, not Default");
  assert(Buffer.compare(sourceBefore, fs.readFileSync(staged)) === 0, "the CAD source is untouched");
  await closeAll();
});

test("replacing the source while unsaved edits exist asks instead of silently reloading", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens for the source-replacement prompt");
  await sleep(1500);
  const uri = vscode.Uri.file(staged);
  await api.simulateWebviewMessage(uri, { type: "editsChanged", ops: [{ op: "addBox", center: [5, 0, 0], size: [1, 1, 1] }], variables: [] });
  await sleep(1500); // the autosave lands — the tail is unsaved (not baked), not pending
  const record = await withModals([pick("Keep editing")], async () => {
    fs.writeFileSync(staged, fs.readFileSync(path.join(ROOT, "examples", "STP", "bull.stp")));
    await sleep(3000); // watcher debounce + prompt
  });
  assert(record.warnings.length === 1, `the replacement prompted once (saw ${record.warnings.length})`);
  assert(
    /replaced on disk while it has 1 unsaved edit|se reemplazó en disco mientras .* tiene 1 edición/.test(record.warnings[0]?.message ?? ""),
    "the prompt counts the unsaved edits"
  );
  await api.revertDocument?.(uri);
  await closeAll();
});

test("a splitFace op pushed through the provider replays in the host, persists, and renumbers face ids", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE); // block.stp: one 3x4x5 box; face-0 is the top (z = 2.5)
  assert(await openDocument(staged), "the STEP fixture opens for the splitFace replay");
  await sleep(1500);
  let geometryPosts = 0;
  const errors: string[] = [];
  const sub = api.onDidPostMessage((m) => {
    if (m.type === "geometry") geometryPosts++;
    if (m.type === "error") errors.push((m as { message?: string }).message ?? "error");
  });
  try {
    const before = geometryPosts;
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "editsChanged",
      ops: [{ op: "splitFace", face: "face-0", points: [[-1.5, 0, 2.5], [1.5, 0, 2.5]] }],
      variables: [],
    });
    assert(await waitFor(() => geometryPosts > before, 30000), "the host replay reposts geometry");
    assert(errors.length === 0, `no error is posted for the split (saw ${JSON.stringify(errors)})`);
    await sleep(1500); // past the edits autosave debounce
    const onDisk = readSidecarJson(`${staged}.edits.json`).ops ?? [];
    assert(onDisk.length === 1 && (onDisk[0] as { op?: string }).op === "splitFace", `the splitFace op persists to the sidecar (found ${JSON.stringify(onDisk)})`);
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});

/**
 * Roadmap "OpenSCAD include tracking and conversion cache": a `.scad` model that
 * `use`s another file must reload when THAT file changes. Two tests, one per
 * conversion path (roadmap "Build and bundle an OpenSCAD WASM port"):
 *
 * - WASM-first: no binary configured at all (a nonexistent path) — the model
 *   must still open and must repost geometry when the include changes, with
 *   the watcher fed by the WASM path's own dependency list. This is the
 *   no-install headline; it needs no stub.
 * - Binary fallback: a model with `import()` (which the WASM path declines)
 *   converts through the committed counting stub (`openscad-deps-stub.sh`)
 *   because no real openscad exists on CI; the stub writes the same Make-style
 *   dependency list real OpenSCAD 2021.01 does. The spawn count is the second
 *   assertion: the edit's reload must really re-evaluate (a cache hit would
 *   show the stale geometry), and the open itself must have spawned exactly
 *   once.
 */
test("a .scad model opens with no binary and editing an include reloads it (WASM-first)", async () => {
  const api = await saveTestApi();
  const hook = (vscode.extensions.getExtension(EXTENSION_ID)?.exports as { onDidPostMessage?: vscode.Event<{ type: string }> } | undefined)
    ?.onDidPostMessage;
  if (!hook || !api) return;
  const dir = tempDir();
  const model = path.join(dir, "model.scad");
  const lib = path.join(dir, "lib.scad");
  fs.writeFileSync(lib, "module m() { cube(1); }\n");
  fs.writeFileSync(model, "include <lib.scad>\nm();\n");
  const config = vscode.workspace.getConfiguration("cadPreview");
  const previous = config.inspect<string>("openscadBinary")?.globalValue;
  await config.update("openscadBinary", "/nonexistent-openscad-binary-for-tests", vscode.ConfigurationTarget.Global);
  let geometryPosts = 0;
  const sub = hook((m) => {
    if (m.type === "geometry") geometryPosts++;
  });
  try {
    assert(await openDocument(model), "the .scad model opens through the bundled WASM with no binary installed");
    assert(await waitFor(() => geometryPosts >= 1, 30000), "the open posts geometry");
    const before = geometryPosts;
    fs.writeFileSync(lib, "module m() { cube(2); }\n");
    assert(await waitFor(() => geometryPosts > before, 30000), "editing the included file reposts geometry (the WASM dependency watcher fired)");
  } finally {
    sub.dispose();
    await config.update("openscadBinary", previous, vscode.ConfigurationTarget.Global);
  }
  await closeAll();
});

test("editing an included .scad file reloads the open document (binary fallback)", async () => {
  const api = await saveTestApi();
  const hook = (vscode.extensions.getExtension(EXTENSION_ID)?.exports as { onDidPostMessage?: vscode.Event<{ type: string }> } | undefined)
    ?.onDidPostMessage;
  if (!hook || !api) return;
  const dir = tempDir();
  const model = path.join(dir, "model.scad");
  const lib = path.join(dir, "lib.scad");
  fs.writeFileSync(lib, "module m() { cube(1); }\n");
  // import() is declined by the WASM path, so this model converts through the
  // stub binary below — exercising the fallback, its depfile-driven watcher
  // and the spawn-counted cache assertions.
  fs.writeFileSync(model, "import(\"mesh.stl\");\ninclude <lib.scad>\nm();\n");
  const stub = path.join(ROOT, "src", "test-fixtures", "openscad-deps-stub.sh");
  fs.chmodSync(stub, 0o755);
  const config = vscode.workspace.getConfiguration("cadPreview");
  const previous = config.inspect<string>("openscadBinary")?.globalValue;
  const savedEnv = { STUB_COUNT: process.env.STUB_COUNT, STUB_DEPS: process.env.STUB_DEPS };
  const count = path.join(dir, "count.txt");
  process.env.STUB_COUNT = count;
  process.env.STUB_DEPS = lib;
  await config.update("openscadBinary", stub, vscode.ConfigurationTarget.Global);
  let geometryPosts = 0;
  const sub = hook((m) => {
    if (m.type === "geometry") geometryPosts++;
  });
  try {
    assert(await openDocument(model), "the .scad model opens through the stub binary");
    assert(await waitFor(() => geometryPosts >= 1, 30000), "the open posts geometry");
    const spawnsAfterOpen = fs.existsSync(count) ? fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0;
    assert(spawnsAfterOpen === 1, `opening evaluated the model exactly once (saw ${spawnsAfterOpen})`);
    const before = geometryPosts;
    fs.writeFileSync(lib, "module m() { cube(2); }\n");
    const reloaded = await waitFor(() => geometryPosts > before, 30000); // 300 ms debounce + conversion
    assert(reloaded, "editing the included file reposts geometry (the dependency watcher fired)");
    const spawnsAfterEdit = fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length;
    assert(spawnsAfterEdit === 2, `the reload re-evaluated rather than serving a stale cache hit (saw ${spawnsAfterEdit})`);
  } finally {
    sub.dispose();
    await config.update("openscadBinary", previous, vscode.ConfigurationTarget.Global);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  await closeAll();
});

/**
 * Roadmap 1.1 / registry `openscad-backend-and-libraries`: the three
 * `cadPreview.openscad*` settings are read by `readScadSettings()` and must
 * reach the BINARY conversion path, not just the compiled argv helper. A
 * recording stub captures the real child argv and environment; the model uses
 * `import()`, which the WASM path declines, so the fallback is the only path
 * that can have produced the geometry.
 */
test("the OpenSCAD backend and library-path settings reach the fallback binary and never write the source", async () => {
  const api = await saveTestApi();
  if (!api) return;
  const dir = tempDir();
  const libs = path.join(dir, "libs");
  fs.mkdirSync(libs);
  const model = path.join(dir, "settings.scad");
  fs.writeFileSync(model, 'import("mesh.stl");\n');
  const stub = path.join(ROOT, "src", "test-fixtures", "openscad-deps-stub.sh");
  fs.chmodSync(stub, 0o755);
  const argsFile = path.join(dir, "args.txt");
  const config = vscode.workspace.getConfiguration("cadPreview");
  const previousBinary = config.inspect<string>("openscadBinary")?.globalValue;
  const previousBackend = config.inspect<string>("openscadBackend")?.globalValue;
  const previousLibraries = config.inspect<string[]>("openscadLibraryPaths")?.globalValue;
  const savedArgsEnv = process.env.STUB_ARGS;
  process.env.STUB_ARGS = argsFile;
  const sourceBefore = fs.readFileSync(model);
  await config.update("openscadBinary", stub, vscode.ConfigurationTarget.Global);
  await config.update("openscadBackend", "manifold", vscode.ConfigurationTarget.Global);
  await config.update("openscadLibraryPaths", [libs], vscode.ConfigurationTarget.Global);
  try {
    assert(await openDocument(model), "the .scad model opens through the configured fallback binary");
    assert(await waitFor(() => fs.existsSync(argsFile), 30000), "the configured fallback binary ran");
    const lines = fs.readFileSync(argsFile, "utf8").split("\n").filter(Boolean);
    const argsLine = lines.find((l) => l.startsWith("args=")) ?? "";
    assert(argsLine.includes("--backend=manifold"), `the backend setting reaches argv (got ${JSON.stringify(argsLine)})`);
    assert(
      /\s-o\s/.test(` ${argsLine} `) && /\s-d\s/.test(` ${argsLine} `),
      `the conversion still asks for -o and a depfile (got ${JSON.stringify(argsLine)})`
    );
    const pathLine = lines.find((l) => l.startsWith("openscadpath=")) ?? "";
    const first = pathLine.slice("openscadpath=".length).split(path.delimiter).filter(Boolean)[0];
    assert(first === libs, `the library folder is first on OPENSCADPATH (got ${JSON.stringify(pathLine)})`);
    assert(fs.readFileSync(model).equals(sourceBefore), "opening the model does not write the .scad source");
  } finally {
    await config.update("openscadBinary", previousBinary, vscode.ConfigurationTarget.Global);
    await config.update("openscadBackend", previousBackend, vscode.ConfigurationTarget.Global);
    await config.update("openscadLibraryPaths", previousLibraries, vscode.ConfigurationTarget.Global);
    if (savedArgsEnv === undefined) delete process.env.STUB_ARGS;
    else process.env.STUB_ARGS = savedArgsEnv;
  }
  await closeAll();
});

/**
 * Roadmap "OpenSCAD `color()` and top-level objects become Parts": opening a
 * `.csg` with coloured solids creates one Part per distinct colour — through
 * the real provider, kernel worker and parts sidecar — exactly once.
 * `two-colour.csg` is real OpenSCAD 2021.01 output (red = solid-0 + solid-4,
 * blue = solid-1 + solid-2, solid-3 uncoloured).
 */
test("opening a coloured .csg creates one Part per colour, once", async () => {
  const hook = (vscode.extensions.getExtension(EXTENSION_ID)?.exports as { onDidPostMessage?: vscode.Event<{ type: string; parts?: Array<{ name: string; volumes: string[] }> }> } | undefined)
    ?.onDidPostMessage;
  if (!hook) return;
  const staged = stage(path.join(ROOT, "examples", "OpenSCAD", "two-colour.csg"));
  let announced: Array<{ name: string; volumes: string[] }> | undefined;
  const sub = hook((m) => {
    if (m.type === "parts" && m.parts && m.parts.length > 0) announced = m.parts;
  });
  try {
    assert(await openDocument(staged), "the coloured .csg opens");
    assert(await waitFor(() => announced !== undefined, 30000), "the webview is told about the new Parts");
    assert(
      JSON.stringify(announced?.map((p) => [p.name, p.volumes])) ===
        JSON.stringify([["Part red", ["solid-0", "solid-4"]], ["Part blue", ["solid-1", "solid-2"]]]),
      `one Part per colour, listing the right solids (got ${JSON.stringify(announced)})`
    );
    const onDisk = JSON.parse(fs.readFileSync(`${staged}.parts.json`, "utf8")) as { parts: unknown[] };
    assert(onDisk.parts.length === 2, `the Parts are persisted (got ${onDisk.parts.length})`);
  } finally {
    sub.dispose();
  }
  await closeAll();
  assert(await openDocument(staged), "the coloured .csg reopens");
  await sleep(2000);
  const again = JSON.parse(fs.readFileSync(`${staged}.parts.json`, "utf8")) as { parts: unknown[] };
  assert(again.parts.length === 2, `a reopen does not duplicate the Parts (got ${again.parts.length})`);
  await closeAll();
});

/**
 * File ▸ New Blank Model… — the whole point of the feature is that the file it
 * creates is an ORDINARY document, so this drives the real command through the
 * real provider rather than checking the write in isolation.
 *
 * Deliberately NOT added to the session-gated list below: like `open`, it
 * creates a document and so must work with no editor focused. This case runs
 * after `closeAll()` for exactly that reason.
 */
test("New Blank Model creates a readable .brep and opens it", async () => {
  await closeAll();
  const dest = path.join(tempDir(), "blank.brep");

  // Watch what the provider posts while the new document loads. This is what
  // proves the blank document actually TESSELLATES: its source shape is an
  // empty compound, which aborted the whole OCCT WASM instance inside
  // `BRepMesh_IncrementalMesh_2` until `tessellateByGroup` learned to return
  // early for a shape with no sub-shapes at all. Without that guard this posts
  // an `error` and never a `geometry`, and the tab would still open — so the
  // tab assertion alone would not catch it.
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  const api = ext?.exports as { onDidPostMessage?: vscode.Event<{ type: string }> } | undefined;
  const posted: string[] = [];
  const sub = api?.onDidPostMessage?.((m) => { posted.push(m.type); });

  let openedByCommand = false;
  let gotGeometry = false;
  await withModals([save(dest)], async () => {
    await vscode.commands.executeCommand("cad-preview.new");
    await waitForFile(dest);
    // Wait for the command's OWN `vscode.openWith` rather than issuing a
    // second one: a duplicate open on the same URI races the first and can
    // leave a tab behind that `closeAll()` has already run past, which then
    // wedges a later `updateWorkspaceFolders`. Waiting here also makes this a
    // stronger assertion — that the COMMAND opens the document, not just that
    // the file it wrote happens to be openable.
    openedByCommand = await waitFor(
      () => vscode.window.tabGroups.activeTabGroup.activeTab?.label === path.basename(dest),
      20000
    );
    // Wait for the actual `geometry` post, not a fixed sleep: a fixed sleep
    // turns a slow load into a flake and, worse, reports "no geometry"
    // identically for "webview never became ready" and "kernel failed to
    // tessellate" — two unrelated failures with unrelated fixes.
    gotGeometry = await waitFor(() => posted.includes("geometry"), 60000);
  });

  assert(fs.existsSync(dest), `a file was created at the chosen path (${dest})`);
  const bytes = fs.existsSync(dest) ? fs.readFileSync(dest) : Buffer.alloc(0);
  assert(bytes.byteLength > 0, `the blank model is non-empty (${bytes.byteLength} bytes)`);
  // Not just "some bytes": OCCT's own BREP serialization has a fixed header,
  // so this catches a zero-filled or half-written file that would still pass a
  // length check and then fail opaquely on open.
  assert(
    bytes.toString("latin1").startsWith("DBRep_DrawableShape"),
    "the bytes are a real OCCT BREP document, not a placeholder"
  );
  assert(openedByCommand, "the command opened the created file in the CAD Preview custom editor");

  sub?.dispose();
  // `posted` empty (not just missing `geometry`) means the webview never sent
  // `ready` at all — in CI that was a dead WebGL context (the webview module
  // dies in `new THREE.WebGLRenderer(...)` before posting `ready`), not a
  // tessellation failure; see `runTest.ts`'s `--enable-unsafe-swiftshader`.
  assert(
    gotGeometry,
    posted.length === 0
      ? `the empty document tessellated and posted geometry — saw NO posts at all (the webview never sent "ready"; suspect WebGL unavailable)`
      : `the empty document tessellated and posted geometry (saw ${JSON.stringify(posted.slice(-8))})`
  );
  assert(
    !posted.includes("error"),
    `no error was posted while loading the blank document (saw ${JSON.stringify(posted.slice(-8))})`
  );
  await closeAll();
});

test("New Blank Model refuses to overwrite an existing file", async () => {
  await closeAll();
  const dest = path.join(tempDir(), "existing.brep");
  const original = Buffer.from("PRE-EXISTING CONTENT, MUST NOT BE TOUCHED");
  fs.writeFileSync(dest, original);

  await withModals([save(dest)], async () => {
    await vscode.commands.executeCommand("cad-preview.new");
    await sleep(1500);
  });

  // Blanking an existing model would leave its own `.edits.json` replaying
  // against an empty base — geometry that looks plausible and is silently
  // wrong. The refusal must leave the file byte-identical.
  assert(
    fs.readFileSync(dest).equals(original),
    "the pre-existing file is byte-identical after the refused create"
  );
});

test("Open Sample… copies the chosen sample into the chosen folder, opens the copy, and never touches the bundled original", async () => {
  await closeAll();
  const bundled = path.join(ROOT, "dist", "samples");
  const listing = () => fs.readdirSync(bundled).sort().join(",");
  const before = listing();
  const folder = tempDir();
  const record = await withModals([pick("10 mm cube (STL)"), openAnswer(folder)], async () => {
    await vscode.commands.executeCommand("cad-preview.openSample");
    await sleep(1500);
  });
  assert(record.quickPicks[0]?.labels.length === 3, `the gallery offers the three samples (got ${JSON.stringify(record.quickPicks[0]?.labels)})`);
  const copy = path.join(folder, "cube.stl");
  assert(fs.existsSync(copy), "the sample was copied into the chosen folder");
  assert(fs.readFileSync(copy).equals(fs.readFileSync(path.join(bundled, "cube.stl"))), "the copy is byte-identical to the bundled sample");
  assert(listing() === before, "no sidecar or other file appeared beside the bundled original");
  const active = vscode.window.tabGroups.activeTabGroup.activeTab?.label;
  assert(active === "cube.stl", `the copy is the opened document (active tab ${JSON.stringify(active)})`);
  await closeAll();

  // A second run into the same folder is refused and leaves the (now edited) copy alone.
  fs.writeFileSync(copy, "EDITED");
  const again = await withModals([pick("10 mm cube (STL)"), openAnswer(folder)], async () => {
    await vscode.commands.executeCommand("cad-preview.openSample");
    await sleep(800);
  });
  assert(fs.readFileSync(copy, "utf8") === "EDITED", "an existing file is never overwritten");
  assert(again.errors.some((m) => /already exists|ya existe/.test(m)), `the refusal names the reason (got ${JSON.stringify(again.errors)})`);
});

test("session-gated commands are silent no-ops with no editor focused", async () => {
  await closeAll();
  // No active session: these must do nothing at all — in particular they must
  // not open a modal, which the stub would catch by throwing on an empty queue.
  const session = installModalStubs([]);
  let threw = false;
  try {
    for (const id of ["cad-preview.export", "cad-preview.saveAs", "cad-preview.exportSvg", "cad-preview.savePreprocess", "cad-preview.zoomToSelection"]) {
      await vscode.commands.executeCommand(id);
    }
    await sleep(800);
  } catch {
    threw = true;
  } finally {
    session.restore();
  }
  assert(!threw, "no session-gated command opened a modal without an active editor");
});

// ── Runner ────────────────────────────────────────────────────────────────
export async function run(): Promise<void> {
  console.log("CAD Preview integration suite\n");

test("a sidecar write is refused while the user has unsaved changes to it open", async () => {
  // The one check that genuinely needs a real VS Code: it depends on
  // `vscode.workspace.textDocuments` actually being populated with a dirty
  // buffer, which no unit test or Playwright harness can produce.
  const model = stage(STEP_FIXTURE);
  const sidecar = vscode.Uri.file(`${model}.parts.json`);
  fs.writeFileSync(sidecar.fsPath, '{"version":1,"source":"block.stp","parts":[]}\n', "utf8");

  const doc = await vscode.workspace.openTextDocument(sidecar);
  const editor = await vscode.window.showTextDocument(doc);
  await editor.edit((e) => e.insert(new vscode.Position(0, 0), " "));
  assert(doc.isDirty, "the sidecar is open with unsaved changes");

  const before = fs.readFileSync(sidecar.fsPath, "utf8");
  let refused = false;
  let message = "";
  try {
    await writeParts(vscode.Uri.file(model), [
      { name: "Clobber", color: "#ff0000", volumes: [], surfaces: [], lines: [], points: [] },
    ]);
  } catch (err) {
    refused = true;
    message = (err as Error).message;
  }

  assert(refused, "writing the sidecar threw rather than overwriting unsaved work");
  assert(
    /unsaved changes/i.test(message) && /Save or revert/i.test(message),
    `the refusal says what happened AND what to do (got: ${message})`
  );
  assert(
    fs.readFileSync(sidecar.fsPath, "utf8") === before,
    "the file on disk is byte-identical — nothing was written"
  );

  // Fails OPEN: once the buffer is clean again, the write proceeds.
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await new Promise((r) => setTimeout(r, 300));
  await writeParts(vscode.Uri.file(model), [
    { name: "Now allowed", color: "#00ff00", volumes: [], surfaces: [], lines: [], points: [] },
  ]);
  assert(
    fs.readFileSync(sidecar.fsPath, "utf8").includes("Now allowed"),
    "with no dirty buffer the write goes through normally"
  );
});

/**
 * The guard lives in each store module — the seam it was designed around — so
 * every store needs its own coverage: a new sidecar that forgets the guard
 * would otherwise clobber unsaved work with nothing to catch it.
 */
test("the dirty-buffer guard also protects .planes.json", async () => {
  const model = stage(STEP_FIXTURE);
  const sidecar = vscode.Uri.file(`${model}.planes.json`);
  fs.writeFileSync(sidecar.fsPath, '{"version":1,"source":"block.stp","planes":[]}\n', "utf8");

  const doc = await vscode.workspace.openTextDocument(sidecar);
  const editor = await vscode.window.showTextDocument(doc);
  await editor.edit((e) => e.insert(new vscode.Position(0, 0), " "));
  assert(doc.isDirty, "the planes sidecar is open with unsaved changes");

  const before = fs.readFileSync(sidecar.fsPath, "utf8");
  let refused = false;
  try {
    await writePlanes(vscode.Uri.file(model), [
      { id: "plane-0", name: "Clobber", point: [0, 0, 0], normal: [0, 0, 1] },
    ]);
  } catch {
    refused = true;
  }
  assert(refused, "writing .planes.json threw rather than overwriting unsaved work");
  assert(
    fs.readFileSync(sidecar.fsPath, "utf8") === before,
    "the planes file on disk is byte-identical — nothing was written"
  );

  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await new Promise((r) => setTimeout(r, 300));
  await writePlanes(vscode.Uri.file(model), [
    { id: "plane-0", name: "Now allowed", point: [0, 0, 0], normal: [0, 0, 1] },
  ]);
  assert(
    fs.readFileSync(sidecar.fsPath, "utf8").includes("Now allowed"),
    "with no dirty buffer the planes write goes through normally"
  );
});

/**
 * The Models activity-bar view — the only way to reach a CAD document without
 * the file dialog or an already-open editor. Drives a second provider instance
 * directly (the class is exported, so no production seam is needed for that),
 * pointed at a temp workspace folder added for exactly this case.
 */
test("Models view lists workspace CAD files, skips the rest, and opens on click", async () => {
  const dir = tempDir();
  fs.copyFileSync(STEP_FIXTURE, path.join(dir, "block.stp"));
  fs.writeFileSync(path.join(dir, "notes.txt"), "not a model");
  fs.mkdirSync(path.join(dir, "sub", "deep"), { recursive: true });
  fs.copyFileSync(STEP_FIXTURE, path.join(dir, "sub", "deep", "nested.stp"));
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.copyFileSync(STEP_FIXTURE, path.join(dir, "node_modules", "evil.stp"));

  const added = vscode.workspace.updateWorkspaceFolders(0, null, { uri: vscode.Uri.file(dir) });
  assert(added, "the temp folder joins the workspace for this case");
  // Wait for THIS folder, not just "length > 0": the test host always opens
  // with a (deliberately empty) launch root — see `runTest.ts` — so a bare
  // length check would pass without this case's folder ever propagating.
  // Generous timeout on purpose: CI's first attempt runs this after npm ci +
  // build + Playwright install + the full webview suite on a cold runner, and
  // failed twice there on a 10s timeout (both v1.10.0 runs' attempt #1;
  // retries passed). A slow propagation is not a product defect worth failing
  // the job over.
  assert(
    await waitFor(
      () => (vscode.workspace.workspaceFolders ?? []).some((f) => f.uri.fsPath === dir),
      30000
    ),
    "the workspace change propagates before the tree is read"
  );
  const provider = new ModelsTreeDataProvider(VIEW_TYPE);
  try {
    // Other cases stage their own temp dirs, so the workspace may hold
    // several roots — descend from this case's folder node explicitly (which
    // also covers the multi-root path).
    const roots = await provider.getChildren();
    const mine = roots.find(
      (e) => e.kind === "folder" && (e.uri.fsPath === dir || e.uri.toString() === vscode.Uri.file(dir).toString())
    );
    assert(!!mine, `this case's folder node resolves (got ${JSON.stringify(roots.map((e) => e.label))})`);
    const root = await provider.getChildren(mine);
    const labels = root.map((e) => (e.kind === "file" ? e.label : `dir:${e.label}`));
    assert(labels.includes("block.stp"), `the root model is listed (got ${JSON.stringify(labels)})`);
    assert(!labels.some((l) => l.includes("notes.txt")), "a non-model file is not listed");
    assert(!labels.some((l) => l.includes("evil.stp")), "node_modules is never descended into");
    assert(labels.some((l) => l.includes("sub")), "a subfolder is listed");

    const sub = root.find((e) => e.kind === "folder" && e.label === "sub");
    assert(!!sub, "the sub folder node resolves");
    const deep = (await provider.getChildren(sub)).find((e) => e.kind === "folder" && e.label === "deep");
    assert(!!deep, "a nested folder node resolves");
    const nested = await provider.getChildren(deep);
    assert(nested.some((e) => e.kind === "file" && e.label === "nested.stp"), "a model three levels down is listed");

    const file = root.find((e) => e.kind === "file" && e.label === "block.stp");
    assert(!!file, "the file node resolves");
    const item = provider.getTreeItem(file!);
    const cmd = item.command as { command: string; arguments: unknown[] } | undefined;
    assert(cmd?.command === "vscode.openWith", "a file opens via vscode.openWith");
    assert(
      (cmd?.arguments?.[1] as string) === VIEW_TYPE &&
        ((cmd?.arguments?.[0] as vscode.Uri)?.fsPath ?? "").endsWith("block.stp"),
      "openWith targets the CAD Preview custom editor with the file's URI"
    );

    await vscode.commands.executeCommand("cad-preview.refreshModels");
    assert(true, "cad-preview.refreshModels runs without throwing");
  } finally {
    provider.dispose();
    vscode.workspace.updateWorkspaceFolders(0, 1);
  }
  await closeAll();
});

/**
 * Roadmap 1.1 "Verification-debt burn-down", first increment: ten host-side
 * entries with the highest data-loss or write-path risk, each closed by one
 * `test:integration` case below (the webview harness structurally cannot
 * reach quick-picks, save dialogs, `provider.ts` handlers or the file
 * watchers). Every case runs inside the real VS Code instance and asserts on
 * bytes/sidecars/posts, never on "did not throw".
 */

test("Empty-tail Export save-in-place still confirms and stays consistent", async () => {
  // Tier 0 Phase 1: the Export flow always confirms a same-format save — even
  // when the op tail is empty. Skipping the modal on an empty tail would be
  // a silent path around the data-loss contract, so this pins the modal AND
  // the consistency (watermark stays 0, .bak matches the source it copied).
  const staged = stage(STEP_FIXTURE);
  const before = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STEP fixture opens with no sidecar");
  const record = await withModals([pick("STEP"), pick("Save in place"), pick("Save in place")], async () => {
    await vscode.commands.executeCommand("cad-preview.export");
    await sleep(2000);
  });
  assert(
    record.warnings.length === 1 && /0 edit ops|0 operaciones de edición/.test(record.warnings[0]?.message ?? ""),
    `the empty tail still confirms by name (saw ${JSON.stringify(record.warnings.map((w) => w.message))})`
  );
  assert(record.saveDialogs.length === 0, "save-in-place shows no save dialog");
  assert(fs.existsSync(`${staged}.bak`) && fs.readFileSync(`${staged}.bak`).equals(before), "a one-deep .bak holds the pre-save bytes");
  assert((readSidecarJson(`${staged}.edits.json`).bakedThrough ?? 0) === 0, "the watermark stays 0 with nothing baked");
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("The tab dirties on an op and the chip clears on save", async () => {
  // Tier 0 Phase 2: the tab dot is the user's unsaved signal (it lights here
  // through the real platform event), and the menubar chip is the host's —
  // `syncDocumentInfo` is the only writer both consumers share, so the chip
  // going clean with zero unsaved edits is the save-settled proof. (Tab-dot
  // clearing itself is VS Code platform behavior this suite has never pinned
  // and does not assert.)
  const api = await saveTestApi();
  if (!api?.saveDocument || !api?.simulateWebviewMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  const isDirty = () => vscode.window.tabGroups.activeTabGroup.activeTab?.isDirty === true;
  assert(!isDirty(), "the tab starts clean");
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
    type: "editsChanged",
    ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    variables: [],
  });
  assert(await waitFor(() => isDirty(), 15000), "an unbaked op dirties the tab");
  // Through the platform save flow (the real Ctrl+S join).
  type DocInfo = { type: string; dirty?: boolean; unsavedEdits?: number };
  const later: DocInfo[] = [];
  const infoSub = api.onDidPostMessage?.((m) => void later.push(m as DocInfo));
  const before = fs.readFileSync(staged);
  try {
    await withModals([pick("Save in place")], async () => {
      await vscode.commands.executeCommand("workbench.action.files.save");
      assert(await waitFor(() => readSidecarJson(`${staged}.edits.json`).bakedThrough === 1, 30000), "the watermark lands");
    });
    assert(
      await waitFor(() => later.some((i) => i.type === "documentInfo" && i.dirty === false && i.unsavedEdits === 0), 15000),
      "the chip reports clean with zero unsaved edits once the bake lands"
    );
    assert(!fs.readFileSync(staged).equals(before), "the source file itself is rewritten");
  } finally {
    infoSub?.dispose();
  }
  await clearDirtyViaNoopSave();
  await closeAll();
});

test("A glTF source is never written by save", async () => {
  // Tier 0 Phase 3: glTF has no same-format writer (its exporter emits only
  // `.glb`), so even a pending edit tail must never reach the source file —
  // no modal, no .bak, bytes identical.
  const api = await saveTestApi();
  if (!api?.saveDocument || !api?.simulateWebviewMessage) return;
  const staged = stage(path.join(ROOT, "examples", "GLTF", "cube.glb"));
  const before = fs.readFileSync(staged);
  assert(await openDocument(staged), "the glTF fixture opens");
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
    type: "editsChanged",
    ops: [{ op: "translate", targets: ["node-0"], vec: [1, 0, 0] }],
    variables: [],
  });
  await sleep(1000);
  await withModals([], async () => {
    await api.saveDocument!(vscode.Uri.file(staged));
    await sleep(1500);
  });
  assert(fs.readFileSync(staged).equals(before), "the glTF source is byte-identical — nothing was written");
  assert(!fs.existsSync(`${staged}.bak`), "no .bak beside a glTF source");
  await closeAll();
});

test("Promote to B-rep writes a new STEP file and leaves the source alone", async () => {
  // Roadmap "Mesh → B-rep promotion" Phase 2 host half: the panel button's
  // quick-picks + save dialog + one-shot write, driven through the same
  // seam the button uses. The source keeps its mesh identity (never
  // reclassified in place).
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage) return;
  const staged = stage(STL_FIXTURE);
  const before = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STL fixture opens");
  const out = path.join(path.dirname(staged), "promoted.step");
  await withModals([pick("STEP"), pick("Native"), save(out)], async () => {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "promoteToBrepButtonClicked", mergeFacets: false });
    assert(await waitForFile(out, 120000), "the promoted STEP is written");
  });
  assert(fs.readFileSync(out, "utf8").startsWith("ISO-10303-21;"), "the output is a STEP file");
  assert(fs.readFileSync(staged).equals(before), "the STL source is byte-identical");
  assert(!fs.existsSync(`${staged}.edits.json`), "promotion creates no sidecar");
  await closeAll();
});

test("A clean-tail external source rewrite reloads silently", async () => {
  // Sidecar/source reconciliation, the no-conflict branch: with no pending
  // edits the extension's own write is impossible (nothing was written), so
  // an external rewrite must reload — content-compared, no prompt. An
  // unscripted modal throws, so reaching the repost proves the silence.
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const seen: string[] = [];
  const sub = api.onDidPostMessage((m) => {
    seen.push((m as { type: string }).type);
  });
  try {
    assert(await openDocument(staged), "the STEP fixture opens");
    assert(await waitFor(() => seen.includes("geometry"), 30000), "the initial geometry posts");
    const n = seen.filter((t) => t === "geometry").length;
    await withModals([], async () => {
      fs.copyFileSync(path.join(ROOT, "examples", "STP", "cylcub.stp"), staged);
      assert(await waitFor(() => seen.filter((t) => t === "geometry").length > n, 30000), "the external rewrite reposts geometry with no prompt");
    });
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("View state persists to .view.json and replays on reopen", async () => {
  // View-state persistence host half: the `viewChanged` post debounces into
  // the sidecar, and the stored view replays on the next open. No unit-test
  // path exists (`vscode`-API-dependent throughout), so this is the coverage.
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
    type: "viewChanged",
    view: { viewDirection: [1, 0, 0], cameraUp: [0, 1, 0], orthographic: true, displayMode: "wireframe", clip: null },
  });
  const sidecar = `${staged}.view.json`;
  assert(await waitForFile(sidecar, 15000), "the view sidecar is written");
  const saved = JSON.parse(fs.readFileSync(sidecar, "utf8"));
  assert(saved.view?.displayMode === "wireframe" && saved.view?.orthographic === true, `the sidecar carries the posted view (got ${JSON.stringify(saved.view)})`);
  await closeAll();
  const seen: Array<{ type: string; view?: { displayMode?: string } }> = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as never));
  try {
    assert(await openDocument(staged), "the document reopens");
    assert(
      await waitFor(() => seen.some((m) => m.type === "viewState" && m.view?.displayMode === "wireframe"), 30000),
      `the stored view replays on open (saw ${JSON.stringify(seen.map((m) => m.type).slice(-8))})`
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("A Nastran .bdf opens through the meshio bridge with the right extents", async () => {
  // meshio++ Nastran route, host half: the deck converts to an STL boundary
  // the viewer loads (`loadMeshBytes`), and those posted bytes span the
  // independently known 3×4×5 extents — the same pin `mcp:smoke` asserts
  // headlessly, here through the real provider and webview posts.
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "Nastran", "block-tets.bdf"));
  const seen: Array<{ type: string; dataBase64?: string }> = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as never));
  let minX = Infinity;
  let maxX = -Infinity;
  try {
    assert(await openDocument(staged), "the Nastran deck opens");
    assert(
      await waitFor(() => seen.some((m) => m.type === "loadMeshBytes" && !!m.dataBase64), 120000),
      `the meshio boundary posts for the Nastran source (saw ${JSON.stringify(seen.map((m) => m.type).slice(-6))})`
    );
    const stl = [...seen].reverse().find((m) => m.type === "loadMeshBytes" && !!m.dataBase64)!;
    const text = Buffer.from(stl.dataBase64!, "base64").toString("utf8");
    assert(/^solid/.test(text) && /endsolid/.test(text), "the posted boundary is an STL document");
    for (const m of text.matchAll(/^\s*vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/gm)) {
      const x = Number(m[1]);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    assert(Math.abs(minX - -1.5) < 1e-3 && Math.abs(maxX - 1.5) < 1e-3, `the boundary spans x in [-1.5, 1.5] (got [${minX}, ${maxX}])`);
  } finally {
    sub.dispose();
  }
  assert(fs.readFileSync(staged).equals(fs.readFileSync(path.join(ROOT, "examples", "Nastran", "block-tets.bdf"))), "the deck source is byte-identical");
  await closeAll();
});

test("A Kratos .mdpa with hanging-node constraints opens, with its links and without the interface wall", async () => {
  // Host half of the multi-point-constraint read-back: meshio++ refuses a
  // `Begin Constraints` block, so the provider strips it for meshio++, parses it
  // back from the original bytes (`src/mdpaConstraints.ts`) and removes the
  // coarse/fine interface facets from the surface it posts. The fixture is one
  // coarse 2x2x2 hexahedron beside eight unit hexahedra: 25 outer quads = 50
  // triangles (60 with the five interface quads meshio++ cannot cancel).
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const source = path.join(ROOT, "examples", "MDPA", "hanging-two-level.mdpa");
  const staged = stage(source);
  type MeshBytes = {
    type: string;
    dataBase64?: string;
    meshConstraints?: { points: string; indices: string; constraintCount: number; slaveCount: number; variables: string[]; truncated: number; summary: string };
  };
  const seen: MeshBytes[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as MeshBytes));
  try {
    assert(await openDocument(staged), "the constrained .mdpa opens");
    assert(
      await waitFor(() => seen.some((m) => m.type === "loadMeshBytes" && !!m.dataBase64), 120000),
      `the boundary posts for the constrained deck (saw ${JSON.stringify(seen.map((m) => m.type).slice(-6))})`
    );
    const msg = [...seen].reverse().find((m) => m.type === "loadMeshBytes" && !!m.dataBase64)!;
    const stl = Buffer.from(msg.dataBase64!, "base64").toString("utf8");
    assert((stl.match(/facet normal/g) ?? []).length === 50, `the interface wall is gone: 50 triangles (got ${(stl.match(/facet normal/g) ?? []).length})`);
    const c = msg.meshConstraints;
    assert(!!c, "the message carries the deck's constraints");
    assert(c!.constraintCount === 15 && c!.slaveCount === 5 && c!.variables.join() === "DISPLACEMENT_X,DISPLACEMENT_Y,DISPLACEMENT_Z", `15 rows on 5 slave nodes over three variables (got ${JSON.stringify(c)})`);
    const idx = Buffer.from(c!.indices, "base64");
    assert(idx.byteLength / 4 === 24, `12 distinct slave→master links as index pairs (got ${idx.byteLength / 4} indices)`);
    assert(/15 constraints on 5 slave nodes/.test(c!.summary), `the summary reads as a status line (got ${JSON.stringify(c!.summary)})`);
  } finally {
    sub.dispose();
  }
  assert(fs.readFileSync(staged).equals(fs.readFileSync(source)), "the deck source is byte-identical");
  await closeAll();
});

test("Hole-table copy data comes from the host pipeline", async () => {
  // Parity gaps, hole-table half: the panel's Copy button reads the host's
  // `holeTableResult`, so this drives the request and pins the rows + TSV
  // the button would copy — over the same kernel key as `generate_hole_table`.
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [{ op: "addHole", targets: ["solid-0"], position: [0, 0, 2.5], axis: [0, 0, -1], radius: 1, depth: 5 }],
    })
  );
  assert(await openDocument(staged), "the STEP fixture opens with a hole op");
  const seen: Array<{ type: string; rows?: unknown; requestId?: string }> = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as never));
  try {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "holeTableRequest", requestId: "holes-1" });
    assert(
      await waitFor(() => seen.some((m) => m.type === "holeTableResult"), 120000),
      `a holeTableResult posts (saw ${JSON.stringify(seen.map((m) => m.type).slice(-6))})`
    );
    const res = [...seen].reverse().find((m) => m.type === "holeTableResult") as unknown as { rows: Array<{ diameter?: number; count?: number }> };
    assert(
      Array.isArray(res.rows) && res.rows.length === 1 && Math.abs((res.rows[0].diameter ?? 0) - 2) < 1e-9 && res.rows[0].count === 1,
      `one Ø2 hole group with count 1 (got ${JSON.stringify(res.rows)})`
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("Refinement sweep with outputs asks for a folder and writes one mesh per size", async () => {
  // Parity gaps, sweep half: the folder dialog (`showOpenDialog`) is the one
  // branch of the sweep flow no harness had ever driven — a write-path
  // prompt, so it belongs here rather than in the webview suite.
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  const outDir = path.join(path.dirname(staged), "sweep");
  fs.mkdirSync(outDir, { recursive: true });
  const seen: Array<{ type: string; runs?: Array<{ size?: number }>; outputDir?: string | null }> = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as never));
  try {
    const record = await withModals([openAnswer(outDir)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "meshSweepRequest",
        requestId: "sweep-1",
        sizes: [4, 2],
        options: { ...DEFAULT_MESH_OPTIONS },
        writeOutputs: true,
      });
      assert(
        await waitFor(() => seen.some((m) => m.type === "meshSweepResult"), 300000),
        `a meshSweepResult posts (saw ${JSON.stringify(seen.map((m) => m.type).slice(-6))})`
      );
    });
    assert(record.openDialogs.length === 1 && /sweep/i.test(record.openDialogs[0]?.openLabel ?? ""), `the sweep asked for an output folder (saw ${JSON.stringify(record.openDialogs)})`);
    const res = [...seen].reverse().find((m) => m.type === "meshSweepResult")!;
    assert(res.runs?.length === 2, `two runs, one per size (got ${JSON.stringify(res.runs?.map((r) => r.size))})`);
    for (const size of [4, 2]) {
      const f = path.join(outDir, `block-size-${size}.msh`);
      assert(fs.existsSync(f) && fs.statSync(f).size > 0, `size ${size} wrote ${path.basename(f)}`);
    }
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("Preparation Report covers a mesh source end to end", async () => {
  // Preparation-report bundle, mesh half: the existing case runs a B-rep
  // source; a mesh source takes different sections (mesh health available,
  // B-rep-only facts unavailable) through the same model+folder command.
  await closeAll();
  const model = stage(STL_FIXTURE);
  const outDir = path.join(path.dirname(model), "report-mesh");
  fs.mkdirSync(outDir, { recursive: true });
  await withModals([openAnswer(model), openAnswer(outDir)], async () => {
    await vscode.commands.executeCommand("cad-preview.prepReport");
  });
  const json = path.join(outDir, "report.json");
  const html = path.join(outDir, "report.html");
  assert(fs.existsSync(json) && fs.existsSync(html), "report.json and report.html are written for a mesh source");
  if (fs.existsSync(json)) {
    const report = JSON.parse(fs.readFileSync(json, "utf8"));
    assert(
      report.sections.length > 0 && report.sections.every((s: { status: string }) => ["ok", "partial", "unavailable", "skipped"].includes(s.status)),
      "every section carries a status"
    );
    const statuses = Object.fromEntries(report.sections.map((s: { id: string; status: string }) => [s.id, s.status]));
    assert(statuses.identity === "ok", `identity ran (got ${JSON.stringify(statuses)})`);
  }
  if (fs.existsSync(html)) {
    const text = fs.readFileSync(html, "utf8");
    assert(!/<script/i.test(text) && !/(src|href)="https?:/.test(text), "report.html has no scripts and no network references");
  }
  await closeAll();
});

test("FE-mesh export with a handoff manifest records Parts and coverage", async () => {
  // Handoff-manifest bundle: the panel export with `manifest: true` writes
  // `<output>.handoff.json` beside the mesh and reports the Part/coverage
  // line — the status text IS the product surface for unresolved parts.
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
    type: "partsChanged",
    parts: [{ name: "Body", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }],
  });
  await sleep(1500);
  const statuses: string[] = [];
  const sub = api.onDidPostMessage?.((m) => {
    const msg = m as { type: string; text?: string };
    if (msg.type === "status" && msg.text) statuses.push(msg.text);
  });
  const out = path.join(path.dirname(staged), "body.msh");
  const manifestPath = `${out}.handoff.json`;
  try {
    await withModals([save(out)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "meshingExport",
        requestId: "handoff-1",
        target: "msh",
        options: { ...DEFAULT_MESH_OPTIONS, sizeMax: 2 },
        manifest: true,
      });
      assert(await waitForFile(manifestPath, 180000), "the handoff manifest is written beside the mesh");
    });
    assert(
      statuses.some((t) => /Handoff manifest written/.test(t) && /1 Part\(s\)/.test(t)),
      `the Part/coverage line is reported (saw ${JSON.stringify(statuses)})`
    );
    const handoff = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert(handoff.parts?.length === 1 && handoff.parts[0]?.name === "Body", `the manifest carries the Part (got ${JSON.stringify(handoff.parts)})`);
    assert(typeof handoff.coverage?.unassignedSurfaceCount === "number", "the manifest carries boundary coverage");
  } finally {
    sub?.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Embedded points and curves" / registry
 * `free-points-and-lines-are-meshed-on`: the host half of the panel flow.
 * `test:webview` drives the Point/Line composers and the Part assignment;
 * this case proves the real kernel puts nodes exactly on the free entities,
 * which is the claim the feature exists for.
 *
 * The fixture is the one `gmshEmbed.ts` measured: `block.stp` + one
 * `addPoint` (point-8) + one `addLine` (edge-12). The line's own endpoints
 * are interior coordinates with exact half-millimetre values, so a Float32
 * mesh node can be compared without a tolerance debate.
 */
test("a free point and a free line assigned to a Part become mesh nodes at their own coordinates", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const point: [number, number, number] = [1.5, 2, 2.5];
  const lineStart: [number, number, number] = [0.5, 0.5, 0.5];
  const lineEnd: [number, number, number] = [2.5, 3.5, 4.5];
  fs.writeFileSync(
    `${staged}.edits.json`,
    JSON.stringify({
      version: 1,
      source: path.basename(staged),
      ops: [
        { op: "addPoint", position: point },
        { op: "addLine", start: lineStart, end: lineEnd },
      ],
    })
  );
  await writeParts(vscode.Uri.file(staged), [
    {
      name: "Free",
      color: "#ff0000",
      volumes: ["solid-0"],
      surfaces: [],
      lines: ["edge-12"],
      points: ["point-8"],
    },
  ]);
  const sourceBefore = fs.readFileSync(staged);
  const geometry: Array<{ type: string }> = [];
  assert(await openAndWaitGeometry(staged, api, geometry), "the STEP fixture opens with the free point and line ops");
  type MeshMsg = {
    type: string;
    requestId?: string;
    message?: string;
    positions?: string;
    nodeCount?: number;
    elementCount?: number;
    elementGroups?: Array<{ name?: string | null }>;
  };
  const posted: MeshMsg[] = [];
  const sub = api.onDidPostMessage((m) => posted.push(m as MeshMsg));
  try {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "meshingGenerate",
      requestId: "free-1",
      options: { ...DEFAULT_MESH_OPTIONS, sizeMax: 1 },
    });
    assert(
      await waitFor(
        () => posted.some((m) => (m.type === "meshingResult" || m.type === "meshingError") && m.requestId === "free-1"),
        180000
      ),
      "Generate answers"
    );
    const error = posted.find((m) => m.type === "meshingError" && m.requestId === "free-1");
    assert(error === undefined, `Generate reports no error (got ${JSON.stringify(error?.message)})`);
    const result = posted.find((m) => m.type === "meshingResult" && m.requestId === "free-1");
    assert((result?.nodeCount ?? 0) > 0 && (result?.elementCount ?? 0) > 0, `the volume is meshed (${result?.nodeCount} nodes, ${result?.elementCount} elements)`);
    assert(
      result?.elementGroups?.some((g) => g.name === "Free"),
      `the Part survives as a physical group (got ${JSON.stringify(result?.elementGroups)})`
    );
    const buf = Buffer.from(result?.positions ?? "", "base64");
    const positions = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    const hasNode = (p: [number, number, number]): boolean => {
      for (let i = 0; i + 2 < positions.length; i += 3) {
        if (
          Math.abs(positions[i] - p[0]) < 1e-5 &&
          Math.abs(positions[i + 1] - p[1]) < 1e-5 &&
          Math.abs(positions[i + 2] - p[2]) < 1e-5
        ) {
          return true;
        }
      }
      return false;
    };
    assert(hasNode(point), `a mesh node sits exactly on the free point (${JSON.stringify(point)})`);
    assert(hasNode(lineStart) && hasNode(lineEnd), "mesh nodes sit on both endpoints of the free line");
    assert(fs.readFileSync(staged).equals(sourceBefore), "meshing never writes the source");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Robust volumetric meshing from a skin mesh" / registry
 * `ftetwild-robust-volume-meshing`: the FE Mesh panel's Engine select is
 * covered by `test:webview`; this is the host half — the real fTetWild WASM
 * tetrahedralizing the one-facet-holed cube that Gmsh's own path renders as
 * zero elements. If the engine choice is ignored, the gate fails on an empty
 * mesh rather than passing on a Gmsh result.
 */
test("the FE Mesh fTetWild engine generates a tetrahedral mesh from a holed skin", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "STL", "holed-cube.stl"));
  const stl = fs.readFileSync(staged).toString("base64");
  assert(await openDocument(staged), "the holed-cube STL opens");
  type MeshMsg = {
    type: string;
    requestId?: string;
    message?: string;
    nodeCount?: number;
    elementCount?: number;
    positions?: string;
    indices?: string;
    quality?: { min?: number } | null;
  };
  const posted: MeshMsg[] = [];
  const sub = api.onDidPostMessage((m) => posted.push(m as MeshMsg));
  try {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "meshingGenerate",
      requestId: "ftw-1",
      stl,
      options: { ...DEFAULT_MESH_OPTIONS, engine: "ftetwild", ftetwildEpsRel: 5e-3 },
    });
    assert(
      await waitFor(
        () => posted.some((m) => (m.type === "meshingResult" || m.type === "meshingError") && m.requestId === "ftw-1"),
        180000
      ),
      "fTetWild Generate answers"
    );
    const error = posted.find((m) => m.type === "meshingError" && m.requestId === "ftw-1");
    assert(error === undefined, `fTetWild reports no error (got ${JSON.stringify(error?.message)})`);
    const result = posted.find((m) => m.type === "meshingResult" && m.requestId === "ftw-1");
    assert(
      (result?.nodeCount ?? 0) > 0 && (result?.elementCount ?? 0) > 0,
      `the holed cube tetrahedralizes (${result?.nodeCount} nodes, ${result?.elementCount} elements)`
    );
    assert((result?.quality?.min ?? 0) > -1e-6, `the elements are non-inverted (min quality ${result?.quality?.min})`);
    assert(Buffer.from(result?.indices ?? "", "base64").length > 0, "the result carries element indices");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "OpenSCAD Customizer panel in the viewer": Apply is a HOST flow.
 * The provider validates the form's values against the SOURCE TEXT, persists
 * the validated set to `<model>.scad-params.json` and reloads the model with
 * those values as `-D` overrides — the source itself is never written.
 *
 * `examples/OpenSCAD/parametric.scad` is analytic: a `width × depth ×
 * thickness` plate minus a hole, so widening it by 20 mm moves the X extent
 * by exactly 20 and leaves everything else alone. The width is the assertion
 * (a "the model changed" signal would prove nothing).
 */
test("the OpenSCAD Customizer's Apply persists the overrides, reloads the model wider and never writes the source", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "OpenSCAD", "parametric.scad"));
  const sourceBefore = fs.readFileSync(staged);
  const sidecar = `${staged}.scad-params.json`;

  const seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }> = [];
  const statuses: string[] = [];
  // Attached BEFORE the open: the WASM conversion is fast enough to post the
  // first geometry inside `openDocument`'s own settle wait, and a listener
  // attached afterwards would miss it entirely.
  const sub = api.onDidPostMessage((m) => {
    seen.push(m as { type: string });
    const msg = m as { type: string; text?: string };
    if (msg.type === "status" && msg.text) statuses.push(msg.text);
  });
  try {
    assert(await openDocument(staged), "the parametric .scad opens through the bundled WASM");
    // The WASM conversion plus the first tessellation is not instant — wait
    // for the geometry instead of guessing a delay (a fixed sleep reports
    // "no geometry" identically for "still converting" and "failed").
    assert(await waitFor(() => seen.some((m) => m.type === "geometry"), 60000), "the open posts geometry");
    const before = extentOfPosts(seen);
    assert(before !== null, "the open posted geometry");
    assert(
      before !== null && Math.abs(before.max[0] - before.min[0] - 40) < 1e-3,
      `the plate is 40 mm wide at the defaults (got ${JSON.stringify(before && [before.min[0], before.max[0]])})`
    );

    const geometryBefore = seen.filter((m) => m.type === "geometry").length;
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "scadApplyOverrides",
      overrides: { width: 60, notAParameter: 7 },
    });
    assert(
      await waitFor(() => seen.filter((m) => m.type === "geometry").length > geometryBefore, 60000),
      "Apply reloads the model with the override"
    );
    const after = extentOfPosts(seen);
    assert(
      after !== null && Math.abs(after.max[0] - after.min[0] - 60) < 1e-3,
      `the plate is 60 mm wide after the override (got ${JSON.stringify(after && [after.min[0], after.max[0]])})`
    );
    assert(fs.existsSync(sidecar), "the overrides sidecar is written beside the model");
    const persisted = (readJsonIfExists(sidecar) ?? {}) as { overrides?: Record<string, unknown> };
    assert(persisted.overrides?.width === 60, `the validated override is persisted (got ${JSON.stringify(persisted.overrides)})`);
    assert(
      !("notAParameter" in (persisted.overrides ?? {})),
      `an unknown parameter never reaches the -D set (got ${JSON.stringify(persisted.overrides)})`
    );
    assert(
      statuses.some((s) => /notAParameter/.test(s) && /ignored/i.test(s)),
      `the dropped parameter is reported to the user (saw ${JSON.stringify(statuses)})`
    );
    assert(fs.readFileSync(staged).equals(sourceBefore), "the .scad source is byte-identical — Apply never writes it");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Saved parametric scripts — the macro library": saving a macro is a
 * HOST flow with a text prompt, and the library it writes is a real file
 * beside the model — the thing a user can lose. Three facts matter: the
 * prompt is the naming step, the recorded script is the document's op list,
 * and a dismissed prompt writes NOTHING (a silent write would be worse than
 * no write).
 */
test("saving a macro writes the library beside the model, records the op list, and a dismissed prompt writes nothing", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const library = path.join(path.dirname(staged), "cad-preview-macros.json");
  assert(await openDocument(staged), "the STEP fixture opens");
  await sleep(1500);

  // One op, so "the recorded script IS the op list" is checkable.
  await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
    type: "editsChanged",
    ops: [{ op: "translate", targets: ["solid-0"], vec: [5, 0, 0] }],
    variables: [],
  });
  await sleep(1500);

  const record = await withModals([input("my-macro")], async () => {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "macroSaveCurrent" });
    await waitForFile(library, 15000);
  });
  assert(record.inputBoxes.length === 1, `the name prompt opened once (saw ${JSON.stringify(record.inputBoxes)})`);
  assert(/name|nombre/i.test(record.inputBoxes[0]?.prompt ?? ""), `the prompt asks for a name (got ${JSON.stringify(record.inputBoxes[0])})`);
  assert(fs.existsSync(library), "the macro library is written beside the model");  const saved = (readJsonIfExists(library) ?? {}) as {
    scripts?: Record<string, { name?: string; script?: { steps?: Array<{ op?: { op?: string } }> } }>;
  };
  const entry = saved.scripts?.["my-macro"];
  assert(entry !== undefined, `the macro is stored under its name (got ${JSON.stringify(Object.keys(saved.scripts ?? {}))})`);
  assert(entry?.name === "my-macro", `the entry carries its name (got ${JSON.stringify(entry?.name)})`);
  assert(
    entry?.script?.steps?.[0]?.op?.op === "translate",
    `the recorded script IS the document's op list (got ${JSON.stringify(entry?.script?.steps)})`
  );

  // A dismissed prompt is a quiet no-op — and must not write.
  const before = fs.readFileSync(library);
  const dismissed = await withModals([cancel()], async () => {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "macroSaveCurrent" });
    await sleep(1500);
  });
  assert(dismissed.inputBoxes.length === 1, "the dismissed save still opened the prompt");
  assert(fs.existsSync(library) && fs.readFileSync(library).equals(before), "a dismissed prompt writes nothing");
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});

/**
 * Roadmap 1.1 / registry `primitive-recognition-panel`: the host half of the
 * panel's click-through. `test:webview` already drives Recognize's request
 * shape and Apply's emitted ops; what it cannot reach is the real kernel
 * report, the Export quick-picks/save dialog, and the Save-macro prompt. The
 * source must stay byte-identical throughout.
 */
test("the primitives panel recognizes a box, exports it as STEP, and saves it as a macro", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const out = path.join(path.dirname(staged), "recognized.step");
  const library = path.join(path.dirname(staged), "cad-preview-macros.json");
  const sourceBefore = fs.readFileSync(staged);
  type PrimitiveMsg = {
    type: string;
    requestId?: string;
    report?: { solidCount?: number; solids?: Array<{ candidate?: { kind?: string } | null }> };
    message?: string;
  };
  const seen: PrimitiveMsg[] = [];
  const sub = api.onDidPostMessage((m) => seen.push(m as PrimitiveMsg));
  try {
    assert(await openDocument(staged), "the STEP fixture opens");
    await sleep(2000);
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "primitiveRecognizeRequest", requestId: "prim-1" });
    assert(
      await waitFor(() => seen.some((m) => m.type === "primitiveRecognizeResult" || m.type === "primitiveRecognizeError"), 60000),
      "Recognize answers"
    );
    const error = seen.find((m) => m.type === "primitiveRecognizeError");
    assert(error === undefined, `Recognize reports no error (got ${JSON.stringify(error?.message)})`);
    const result = seen.find((m) => m.type === "primitiveRecognizeResult");
    assert(result?.report?.solidCount === 1, `the box fixture reports one solid (got ${JSON.stringify(result?.report?.solidCount)})`);
    assert(
      result?.report?.solids?.[0]?.candidate?.kind === "box",
      `and recognizes it as a box (got ${JSON.stringify(result?.report?.solids?.[0]?.candidate)})`
    );

    const exportRecord = await withModals([pick("STEP"), pick("Native (mm)"), save(out)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "decomposeExportClicked" });
      assert(await waitForFile(out, 60000), "Export writes the chosen STEP file");
    });
    assert(
      labelOffered([exportRecord.quickPicks[0]?.placeHolder ?? ""], "Export recognized primitives as…"),
      `Export offers the format picker (got ${JSON.stringify(exportRecord.quickPicks[0])})`
    );
    assert(fs.existsSync(out) && fs.statSync(out).size > 0, "the exported file is non-empty");
    assert(/^ISO-10303-21;/.test(fs.readFileSync(out, "latin1").slice(0, 32)), "the export is a real STEP file");
    assert(fs.readFileSync(staged).equals(sourceBefore), "Export does not write the source");

    const macroRecord = await withModals([input("recognized-block")], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "decomposeSaveMacroClicked" });
      assert(await waitForFile(library, 30000), "Save macro writes the library");
    });
    assert(
      labelOffered([macroRecord.inputBoxes[0]?.title ?? ""], "Save primitives as macro"),
      `Save macro asks for a name (got ${JSON.stringify(macroRecord.inputBoxes[0])})`
    );
    const saved = readJsonIfExists(library) as {
      scripts?: Record<string, { name?: string; script?: { steps?: Array<{ op?: { op?: string } }> } }>;
    } | null;
    const entry = saved?.scripts?.["recognized-block"];
    assert(entry !== undefined, `the macro is stored under its name (got ${JSON.stringify(Object.keys(saved?.scripts ?? {}))})`);
    assert(
      entry?.script?.steps?.[0]?.op?.op === "addBox",
      `the macro records the emitted addBox (got ${JSON.stringify(entry?.script?.steps)})`
    );
    assert(fs.readFileSync(staged).equals(sourceBefore), "Save macro does not write the source");

    const beforeDismiss = fs.readFileSync(library);
    const dismissed = await withModals([cancel()], async (session) => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "decomposeSaveMacroClicked" });
      assert(await waitFor(() => session.record.inputBoxes.length === 1, 30000), "the dismissed save still opened the prompt");
    });
    assert(dismissed.inputBoxes.length === 1, "the dismissed save still opened the prompt");
    assert(fs.readFileSync(library).equals(beforeDismiss), "a dismissed prompt writes nothing");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Bundled starter macro library": a bundled starter is READ-ONLY.
 * Two halves, both host-side: Run pushes the macro's ops onto the same op
 * stack as hand edits (so the model really changes), and Delete is refused
 * for a bundled name — a refusal that must not touch the shipped library
 * file.
 *
 * The starter's own description says it is "designed for a blank model" (its
 * pattern and boolean reference the solids its first two steps create on an
 * empty base), so the run happens on a blank model.
 */
test("a bundled starter macro runs on a blank model and cannot be deleted", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const dest = path.join(tempDir(), "blank.brep");
  const bundled = path.join(ROOT, "dist", "macros", "starter-library.json");
  const bundledBefore = fs.existsSync(bundled) ? fs.readFileSync(bundled) : null;

  const seen: Array<{ type: string; meshes?: Array<{ positions?: string }> }> = [];
  const statuses: string[] = [];
  const errors: string[] = [];
  const sub = api.onDidPostMessage((m) => {
    seen.push(m as { type: string });
    const msg = m as { type: string; text?: string; message?: string };
    if (msg.type === "status" && msg.text) statuses.push(msg.text);
    if (msg.type === "error" && msg.message) errors.push(msg.message);
  });
  try {
    await withModals([save(dest)], async () => {
      await vscode.commands.executeCommand("cad-preview.new");
      await waitForFile(dest, 20000);
      assert(
        await waitFor(() => vscode.window.tabGroups.activeTabGroup.activeTab?.label === path.basename(dest), 20000),
        "the blank model is open"
      );
      await sleep(1500);
      const geometryBefore = seen.filter((m) => m.type === "geometry").length;
      await api.simulateWebviewMessage!(vscode.Uri.file(dest), { type: "macroRun", name: "bolt-circle-flange" });
      assert(
        await waitFor(() => seen.filter((m) => m.type === "geometry").length > geometryBefore, 60000),
        "running the macro rebuilds the model"
      );
      assert(
        statuses.some((s) => /Ran "bolt-circle-flange"/.test(s)),
        `the run is reported (saw ${JSON.stringify(statuses)})`
      );
      const extent = extentOfPosts(seen);
      // The starter's first step is a r=40, h=10 cylinder centred on the
      // origin. The extent is a TESSELLATED one: a 32-facet cylinder's
      // extreme point sits a chord-error inside the true radius (39.95 mm
      // here), so the tolerance is a fraction of a millimetre, not exact.
      assert(
        extent !== null && Math.abs(extent.max[0] - extent.min[0] - 80) < 0.5,
        `the flange is 80 mm across (got ${JSON.stringify(extent && [extent.min[0], extent.max[0]])})`
      );
      assert(
        extent !== null && Math.abs(extent.max[2] - extent.min[2] - 10) < 1e-2,
        `the flange is 10 mm tall (got ${JSON.stringify(extent && [extent.min[2], extent.max[2]])})`
      );

      // Delete is refused for a bundled starter — and the shipped file is untouched.
      await api.simulateWebviewMessage!(vscode.Uri.file(dest), { type: "macroDelete", name: "bolt-circle-flange" });
      await sleep(1000);
      assert(
        errors.some((e) => /bundled starter macro and cannot be deleted/.test(e)),
        `the delete is refused by name (saw ${JSON.stringify(errors)})`
      );
      if (bundledBefore) {
        assert(fs.readFileSync(bundled).equals(bundledBefore), "the shipped starter library is untouched");
      }
    });
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(dest));
  await closeAll();
});

/**
 * Roadmap "Reusable meshing presets": the preset library is a real file beside
 * the model, and Apply is what makes it worth having — it must put the
 * preset's options back on the document (the `.mesh.json` sidecar AND the
 * generated `.geo`), not merely acknowledge the name.
 */
test("a meshing preset saves beside the model and Apply restores its options", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const library = path.join(path.dirname(staged), "cad-preview-mesh-presets.json");
  assert(await openDocument(staged), "the STEP fixture opens");
  await sleep(1500);

  const statuses: string[] = [];
  const sub = api.onDidPostMessage((m) => {
    const msg = m as { type: string; text?: string };
    if (msg.type === "status" && msg.text) statuses.push(msg.text);
  });
  try {
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "meshingChanged",
      options: { ...DEFAULT_MESH_OPTIONS, sizeMax: 3 },
    });
    await sleep(1500);

    const record = await withModals([input("my-preset")], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "meshPresetSaveCurrent" });
      await waitForFile(library, 15000);
    });
    assert(record.inputBoxes.length === 1, `the name prompt opened once (saw ${JSON.stringify(record.inputBoxes)})`);
    assert(fs.existsSync(library), "the preset library is written beside the model");
    const saved = (readJsonIfExists(library) ?? {}) as {
      presets?: Record<string, { name?: string; unit?: string; options?: { sizeMax?: number } }>;
    };
    const preset = saved.presets?.["my-preset"];
    assert(preset !== undefined, `the preset is stored under its name (got ${JSON.stringify(Object.keys(saved.presets ?? {}))})`);
    assert(preset?.options?.sizeMax === 3, `the preset carries the options at save time (got ${JSON.stringify(preset?.options?.sizeMax)})`);
    assert(preset?.unit === "mm", `the preset is stored in mm (got ${JSON.stringify(preset?.unit)})`);

    // Change the options, then Apply the preset: the preset's values must win.
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "meshingChanged",
      options: { ...DEFAULT_MESH_OPTIONS, sizeMax: 9 },
    });
    await sleep(1500);
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "meshPresetApply", name: "my-preset" });
    await sleep(1500);
    assert(
      statuses.some((s) => /Applied mesh preset "my-preset"/.test(s)),
      `the apply is reported (saw ${JSON.stringify(statuses)})`
    );
    const applied = (readJsonIfExists(`${staged}.mesh.json`) ?? {}) as { options?: { sizeMax?: number } };
    assert(applied.options?.sizeMax === 3, `the preset's sizeMax is back on the document (got ${JSON.stringify(applied.options?.sizeMax)})`);
    const geo = fs.existsSync(`${staged}.geo`) ? fs.readFileSync(`${staged}.geo`, "utf8") : "";
    assert(/Mesh\.MeshSizeMax = 3;/.test(geo), `the generated .geo carries the preset's size (got ${/Mesh\.MeshSizeMax = [^;]+;/.exec(geo)?.[0]})`);
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Mesh operations panel for meshio sources": the Run action is a host
 * flow that ends in a real file. Two facts matter — the operation's output
 * lands in a NEW file (the source is never the target), and the source stays
 * byte-identical afterwards.
 */
test("a meshio operation writes a new mesh and leaves the source untouched", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "MED", "two-material-tets.med"));
  const sourceBefore = fs.readFileSync(staged);
  const out = path.join(path.dirname(staged), "smoothed.med");
  assert(await openDocument(staged), "the MED fixture opens through the meshio bridge");
  await sleep(2000);

  let result: { steps?: Array<{ op?: string; applied?: boolean }> } | undefined;
  const sub = api.onDidPostMessage((m) => {
    const msg = m as { type: string; steps?: Array<{ op?: string; applied?: boolean }> };
    if (msg.type === "meshioOpsResult") result = { steps: msg.steps };
  });
  try {
    await withModals([save(out)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "meshioOpsRequest",
        requestId: "meshio-ops-1",
        ops: [{ op: "smooth", iterations: 1 }],
      });
      await waitForFile(out, 60000);
    });
    assert(fs.existsSync(out), "the operation's output is written to the chosen path");
    const written = fs.readFileSync(out);
    // The output keeps the SOURCE's format (the save dialog's extension
    // follows the routed one), and MED is an HDF5 container — so this is the
    // real file header, not a text mesh.
    assert(
      written.length > 8 && written.subarray(0, 4).toString("latin1") === "\x89HDF",
      `the output is a real MED (HDF5) document (got ${written.subarray(0, 8).toString("latin1")})`
    );
    assert(result?.steps?.some((s) => s.op === "smooth"), `the op is reported back (got ${JSON.stringify(result?.steps)})`);
    assert(fs.readFileSync(staged).equals(sourceBefore), "the source mesh is byte-identical — the op wrote a new file");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Snapshot display modes, section clip, compare_models quality and
 * clearance": the Clash panel's Clearance field is a HOST value — the provider
 * validates it and forwards it to the kernel, which answers with the exact
 * gap between the two operands.
 *
 * The fixture is analytic: `block.stp` is a 3×4×5 box centred on the origin
 * (x −1.5…1.5) and the added box is 3×4×5 centred at x = 10 (x 8.5…11.5), so
 * the gap between them is exactly 7 mm.
 */
test("the clash check validates the clearance, forwards it to the kernel and reports the exact gap", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  await sleep(1500);

  const results: Array<{ requestId?: string; result?: { hasOverlap?: boolean; overlapVolume?: number; clearance?: number; withinClearance?: boolean } }> = [];
  const errors: Array<{ requestId?: string; message?: string }> = [];
  const statuses: string[] = [];
  const sub = api.onDidPostMessage((m) => {
    const msg = m as { type: string; requestId?: string; text?: string; result?: { hasOverlap?: boolean; overlapVolume?: number; clearance?: number; withinClearance?: boolean }; message?: string };
    if (msg.type === "clashCheckResult") results.push({ requestId: msg.requestId, result: msg.result });
    if (msg.type === "clashCheckError") errors.push({ requestId: msg.requestId, message: msg.message });
    if (msg.type === "status" && msg.text) statuses.push(msg.text);
  });
  try {
    // A second solid, 7 mm clear of the box.
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "editsChanged",
      ops: [{ op: "addBox", center: [10, 0, 0], size: [3, 4, 5] }],
      variables: [],
    });
    await sleep(2000);
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "partsChanged",
      parts: [
        { name: "A", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] },
        { name: "B", color: "#00ff00", volumes: ["solid-1"], surfaces: [], lines: [], points: [] },
      ],
    });
    await sleep(1500); // the parts sidecar is debounced — the tool reads it from disk

    const ask = async (requestId: string, minClearance: unknown) => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "clashCheckRequest",
        requestId,
        partA: "A",
        partB: "B",
        minClearance,
      });
      return waitFor(
        () => results.some((r) => r.requestId === requestId) || errors.some((e) => e.requestId === requestId),
        60000
      );
    };

    assert(await ask("clash-wide", 8), "the check answers");
    const wide = results.find((r) => r.requestId === "clash-wide")?.result;
    assert(wide?.hasOverlap === false, `the two boxes do not overlap (got ${JSON.stringify(wide)})`);
    assert(
      wide?.clearance !== undefined && Math.abs(wide.clearance - 7) < 1e-3,
      `the exact gap is 7 mm (got ${JSON.stringify(wide?.clearance)})`
    );
    assert(wide?.withinClearance === true, "a 7 mm gap is inside an 8 mm clearance");

    // Control: the same pair with a clearance the gap already satisfies.
    assert(await ask("clash-narrow", 1), "the narrow check answers");
    const narrow = results.find((r) => r.requestId === "clash-narrow")?.result;
    assert(narrow?.withinClearance === false, `a 7 mm gap is outside a 1 mm clearance (got ${JSON.stringify(narrow)})`);

    // A bad value never reaches the kernel.
    assert(await ask("clash-bad", -1), "the invalid check answers");
    const bad = errors.find((e) => e.requestId === "clash-bad");
    assert(
      bad?.message !== undefined && /clearance/i.test(bad.message),
      `the invalid clearance is refused by name (got ${JSON.stringify(bad?.message)})`
    );
    assert(!results.some((r) => r.requestId === "clash-bad"), "the refused request produces no result");

    // Empty-side short-circuit (registry `clash-panel`): an operand naming
    // no Part degrades to a named warning + a clean no-overlap result —
    // never an error, and the kernel is not consulted (the short-circuit
    // returns before `checkInterference`).
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "clashCheckRequest",
      requestId: "clash-unknown",
      partA: "A",
      partB: "NoSuchPart",
    });
    assert(
      await waitFor(
        () => results.some((r) => r.requestId === "clash-unknown") || errors.some((e) => e.requestId === "clash-unknown"),
        60000
      ),
      "the unknown-operand check answers"
    );
    const unknown = results.find((r) => r.requestId === "clash-unknown")?.result;
    assert(
      unknown?.hasOverlap === false && unknown?.overlapVolume === 0,
      `an empty side short-circuits to a clean no-overlap result (got ${JSON.stringify(unknown)})`
    );
    assert(
      statuses.some((t) => /Part "NoSuchPart" \(operand B\) not found/.test(t)),
      `the warning names the missing Part and operand (saw ${JSON.stringify(statuses)})`
    );
    assert(!errors.some((e) => e.requestId === "clash-unknown"), "an unknown operand is a warning, not an error");
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});

/**
 * Roadmap "Interactive half — pin-as-query row": the synthesis is SERVER-side
 * — the provider replays the op's prefix in the kernel and asks for a query
 * bound to the picked face. The host half is what the webview cannot prove:
 * that a face produced by an op really does synthesize a query, and that an
 * op index the host cannot replay is refused rather than answered.
 */
test("pinning a produced face as a query synthesizes it server-side", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  await sleep(1500);

  const results: Array<{ requestId?: string; results?: Array<{ entityId?: string; query?: unknown; kind?: string | null; reason?: string }> }> = [];
  const errors: Array<{ requestId?: string; message?: string }> = [];
  const sub = api.onDidPostMessage((m) => {
    const msg = m as { type: string; requestId?: string; results?: Array<{ entityId?: string; query?: unknown; kind?: string | null; reason?: string }>; message?: string };
    if (msg.type === "selectorSynthesizeResult") results.push({ requestId: msg.requestId, results: msg.results });
    if (msg.type === "selectorSynthesizeError") errors.push({ requestId: msg.requestId, message: msg.message });
  });
  try {
    // One op that produces faces (an added box → six new faces, ids 6…11).
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "editsChanged",
      ops: [{ op: "addBox", center: [10, 0, 0], size: [3, 4, 5] }],
      variables: [],
    });
    await sleep(2000);

    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "selectorSynthesizeRequest",
      requestId: "pin-1",
      op: 0,
      role: "body",
      entityIds: ["face-6", "face-7", "face-8", "face-9", "face-10", "face-11"],
    });
    assert(
      results.find((r) => r.requestId === "pin-1") !== undefined,
      "the synthesis answers"
    );
    assert(
      errors.length === 0,
      `a well-formed request is answered, not refused wholesale (saw ${JSON.stringify(errors)})`
    );
    const entries = results.find((r) => r.requestId === "pin-1")?.results ?? [];
    assert(entries.length === 6, `every picked face is answered (got ${entries.length})`);
    const synthesized = entries.filter((e) => e.query);
    assert(synthesized.length > 0, `at least one face synthesizes a query (got ${JSON.stringify(entries)})`);
    assert(
      synthesized.every((e) => e.kind === "addBox"),
      `the query is stamped with the producing op (got ${JSON.stringify(synthesized.map((e) => e.kind))})`
    );

    // An op index the host cannot replay is refused per face, not answered
    // with a query: the reply carries the reason instead.
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "selectorSynthesizeRequest",
      requestId: "pin-2",
      op: 99,
      role: "body",
      entityIds: ["face-6"],
    });
    assert(
      await waitFor(() => results.some((r) => r.requestId === "pin-2"), 30000),
      "the impossible op index is answered"
    );
    const refused = results.find((r) => r.requestId === "pin-2")?.results ?? [];
    assert(refused.length === 1, `the refused request answers per face (got ${JSON.stringify(refused)})`);
    assert(refused[0]?.query === null, `no query is synthesized for an op the host cannot replay (got ${JSON.stringify(refused[0])})`);
    assert(
      /Bucket op 99/.test(refused[0]?.reason ?? ""),
      `the refusal names the op it cannot replay (got ${JSON.stringify(refused[0]?.reason)})`
    );
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `surface-tools-dialogs`): the Surface Tools panel's
 * host half — the real `showOpenDialog`/`showSaveDialog` chain in
 * `provider.ts handleSurfaceTool`, which `test:webview` covers only up to the
 * request post and `mcp:smoke` covers only kernel-side.
 *
 * - `prismLayers` on `block.stp` (targetSize 1, firstHeight 0.05, 3 layers):
 *   the save dialog defaults to `<stem>-layers.vtu` beside the source with
 *   the Layered-mesh filter, the kernel grows the same 756 wedges over the
 *   252-triangle skin `mcp:smoke` pins, and the result posts the written path
 *   plus the report rows. A wrong default or filter would only show here.
 * - `projectToCad`: the open dialog's label/filter, the refusal of a picked
 *   file that is not a meshio++-readable surface mesh, and a dismissed dialog
 *   answering as a quiet cancellation — the rest of that tool's success path
 *   stays with `mcp:smoke` (it needs a `cad:face`-carrying mesh).
 */
test("Surface Tools: the host dialog chain grows prisms and refuses a non-surface mesh", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const sourceBefore = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STEP fixture opens");
  type ToolMsg = {
    type: string; requestId?: string; tool?: string; written?: string;
    rows?: Array<[string, string]>; warnings?: string[]; message?: string; cancelled?: boolean;
  };
  const seen: ToolMsg[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as ToolMsg));
  try {
    const out = path.join(path.dirname(staged), "block-layers.vtu");
    const record = await withModals([save(out)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "surfaceToolRequest", requestId: "prism-1",
        tool: "prismLayers", targetSize: 1, firstHeight: 0.05, numLayers: 3, growth: 1.2, reverse: false,
      });
      assert(
        await waitFor(() => seen.some((m) => m.type === "surfaceToolResult" && m.requestId === "prism-1"), 300000),
        `the prism run answers (saw ${JSON.stringify(seen.map((m) => m.type).slice(-4))})`
      );
    });
    assert(record.saveDialogs.length === 1, `one save dialog (saw ${JSON.stringify(record.saveDialogs)})`);
    assert(
      (record.saveDialogs[0]?.defaultPath ?? "").endsWith("block-layers.vtu"),
      `the save dialog defaults beside the source (got ${record.saveDialogs[0]?.defaultPath})`
    );
    assert(
      JSON.stringify(record.saveDialogs[0]?.filters) === JSON.stringify({ "Layered mesh": ["vtu", "vtk", "msh"] }),
      `the save dialog filters to layered-mesh formats (got ${JSON.stringify(record.saveDialogs[0]?.filters)})`
    );
    const res = seen.find((m) => m.type === "surfaceToolResult" && m.requestId === "prism-1")!;
    assert(res.tool === "prismLayers", `the result names its tool (got ${res.tool})`);
    assert(res.written === out, `the result names the written file (got ${res.written})`);
    const rows = Object.fromEntries(res.rows ?? []);
    assert(
      /756 over 252/.test(rows["Wedges"] ?? ""),
      `756 wedges over the 252-triangle skin (got ${JSON.stringify(rows["Wedges"])})`
    );
    assert(rows["Cap closed"] === "yes", `the cap closes (got ${JSON.stringify(rows)})`);
    assert(fs.existsSync(out) && fs.statSync(out).size > 0, "the layered mesh is written to disk");
    assert(fs.readFileSync(staged).equals(sourceBefore), "the CAD source is byte-identical");

    // Open-dialog half: a picked file the meshio bridge cannot read as a
    // surface mesh is refused by name, and a dismissed dialog cancels quietly.
    const meshStaged = stage(STL_FIXTURE);
    const errRecord = await withModals([openAnswer(meshStaged)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "surfaceToolRequest", requestId: "proj-1", tool: "projectToCad", maxDistance: 0,
      });
      assert(
        await waitFor(() => seen.some((m) => m.type === "surfaceToolError" && m.requestId === "proj-1"), 60000),
        "the non-surface mesh is answered"
      );
    });
    assert(
      errRecord.openDialogs.length === 1 && /Project this mesh/.test(errRecord.openDialogs[0]?.openLabel ?? ""),
      `the open dialog asks for the mesh to snap (got ${JSON.stringify(errRecord.openDialogs)})`
    );
    assert(
      JSON.stringify(errRecord.openDialogs[0]?.filters) === JSON.stringify({ "Surface mesh": ["msh", "vtk", "vtu"] }),
      `the open dialog filters to surface-mesh formats (got ${JSON.stringify(errRecord.openDialogs[0]?.filters)})`
    );
    const refused = seen.find((m) => m.type === "surfaceToolError" && m.requestId === "proj-1")!;
    assert(
      /meshio\+\+-readable surface mesh/.test(refused.message ?? ""),
      `the refusal names the requirement (got ${JSON.stringify(refused.message)})`
    );
    await withModals([cancel()], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
        type: "surfaceToolRequest", requestId: "proj-2", tool: "projectToCad", maxDistance: 0,
      });
      assert(
        await waitFor(() => seen.some((m) => m.type === "surfaceToolError" && m.requestId === "proj-2"), 60000),
        "the dismissed dialog is answered"
      );
    });
    const cancelled = seen.find((m) => m.type === "surfaceToolError" && m.requestId === "proj-2")!;
    assert(
      cancelled.cancelled === true && /Cancelled/.test(cancelled.message ?? ""),
      `a dismissed dialog cancels quietly (got ${JSON.stringify(cancelled)})`
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `configurations-batch-command`): the Batch Export
 * command's design-table branch — the one quick-pick no headless test can
 * drive. The pick appears only when a picked model stores configurations;
 * answering it writes one file per configuration through the same writers,
 * each under its own variable overlay, without changing the stored active
 * configuration.
 */
test("Batch Export offers one file per configuration only for a model that stores them", async () => {
  await closeAll();
  const staged = stage(STEP_FIXTURE);
  fs.writeFileSync(
    `${staged}.edits.json`,
    serializeEditsJson(
      path.basename(staged),
      [{ op: "addBox", center: [10, 0, 0], size: [10, 4, 5], exprs: { "size[0]": "L" } }],
      [{ name: "L", expr: "10", value: 10 }],
      0,
      {
        configurations: [
          { name: "short", overrides: { L: "6" } },
          { name: "tall", overrides: { L: "14" } },
        ],
        activeConfiguration: null,
      }
    )
  );
  const outDir = path.join(path.dirname(staged), "out");
  fs.mkdirSync(outDir, { recursive: true });
  type BatchResult = { rows?: Array<{ input?: string; status?: string; configuration?: string; error?: string }>; summary?: { ok?: number; failed?: number } };
  let batchResult: BatchResult | undefined;
  const record = await withModals(
    [openAnswer(staged), pick("BREP (.brep)"), openAnswer(outDir), pick("Skip existing outputs"), pick("One file per configuration")],
    async () => {
      batchResult = await vscode.commands.executeCommand("cad-preview.batchExport") as BatchResult | undefined;
    }
  );
  assert(
    record.quickPicks.some((q) => labelOffered(q.labels, "One file per configuration")),
    `the per-configuration pick is offered (saw ${JSON.stringify(record.quickPicks.map((q) => q.labels))})`
  );
  const short = path.join(outDir, "block-short.brep");
  const tall = path.join(outDir, "block-tall.brep");
  assert(fs.existsSync(short) && fs.existsSync(tall), "one BREP file per configuration is written");
  const shortBytes = fs.existsSync(short) ? fs.readFileSync(short) : Buffer.alloc(0);
  const tallBytes = fs.existsSync(tall) ? fs.readFileSync(tall) : Buffer.alloc(0);
  assert(shortBytes.length > 0 && tallBytes.length > 0, "both outputs are non-empty");
  assert(!shortBytes.equals(tallBytes), "the two configurations overlay different sizes");
  const rows = (batchResult?.rows ?? []).map((r) => `${r.configuration}=${r.status}${r.error ? `(${r.error})` : ""}`).sort().join(",");
  assert(rows === "short=ok,tall=ok", `both configuration rows report ok (got ${rows || "(no result)"})`);
  const after = JSON.parse(fs.readFileSync(`${staged}.edits.json`, "utf8")) as { activeConfiguration?: string | null };
  assert(after.activeConfiguration === null || after.activeConfiguration === undefined, "the stored active configuration is unchanged");
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `mesh-display-fidelity`): the host-decidable half of
 * OBJ material fidelity — through the REAL VS Code webview, whose CSP
 * (`connect-src`/`img-src` `cspSource`, `localResourceRoots`)
 * `test:webview`'s CSP-free harness cannot exercise.
 *
 * - `colored-cube.obj` + its sibling `.mtl`: the displayed model carries both
 *   diffuse colours into a 3MF export's `<basematerials>` (which the writer
 *   builds from `userData.baseColor` — a CSP-blocked `.mtl` fetch would leave
 *   every triangle uncoloured).
 * - `missing-mtl.obj` (names a library that does not exist): the same export
 *   carries NO basematerials — the loader's plain-white fallback is not marked
 *   native, so graceful degradation is observable, not just asserted.
 * - `textured-quad.obj` + `.mtl` + `.png`: a texture-bearing file loads intact
 *   (2 triangles, 1×1 mm extent) instead of breaking the scene.
 *
 * How the file colours READ in light/high-contrast themes stays F5-only.
 */
test("an OBJ's .mtl colours reach the displayed model under the real webview CSP", async () => {
  await closeAll();
  const isReddish = (hex: string): boolean => {
    const n = Number.parseInt(hex.slice(1, 7), 16);
    return (n >> 16) > 0x80 && (n & 0xff) < 0x60;
  };
  const isBluish = (hex: string): boolean => {
    const n = Number.parseInt(hex.slice(1, 7), 16);
    return (n & 0xff) > 0x80 && (n >> 16) < 0x60;
  };
  const export3mf = async (obj: string): Promise<string> => {
    const out = path.join(path.dirname(obj), `${path.basename(obj, ".obj")}.3mf`);
    assert(await openDocument(obj), `${path.basename(obj)} opens`);
    const api2 = await saveTestApi();
    // Export-before-load races a cold start ("No model loaded" answers as an
    // `exportError`, not a throw), so retry boundedly instead of sleeping
    // blindly: a genuine serialization failure errors differently every time.
    let attempts = 0;
    let lastErrors: string[] = [];
    while (attempts < 3 && !fs.existsSync(out)) {
      attempts++;
      const errs: string[] = [];
      const sub2 = api2?.onDidPostMessage((m) => {
        const t = (m as { type?: string; message?: string }).type;
        if (t === "error" || t === "exportError") errs.push(`${t}: ${(m as { message?: string }).message}`);
      });
      try {
        await withModals([pick("3MF"), pick("Native"), save(out)], async () => {
          await vscode.commands.executeCommand("cad-preview.export");
          await waitForFile(out);
        });
      } finally {
        sub2?.dispose();
      }
      lastErrors = errs;
      if (!fs.existsSync(out)) await sleep(5000);
    }
    assert(
      fs.existsSync(out),
      `the 3MF export lands within ${attempts} attempt(s) (last errors: ${JSON.stringify(lastErrors)})`
    );
    await closeAll();
    return out;
  };
  const dir = tempDir();
  const coloured = path.join(dir, "colored-cube.obj");
  fs.copyFileSync(path.join(ROOT, "examples", "OBJ", "colored-cube.obj"), coloured);
  fs.copyFileSync(path.join(ROOT, "examples", "OBJ", "colored-cube.mtl"), path.join(dir, "colored-cube.mtl"));
  const colouredOut = await export3mf(coloured);
  const colouredModel = strFromU8(unzipSync(fs.readFileSync(colouredOut))["3D/3dmodel.model"]);
  const colours = [...colouredModel.matchAll(/displaycolor="([^"]+)"/g)].map((m) => m[1].toUpperCase());
  assert(colours.length >= 2, `the 3MF carries at least two basematerials (got ${JSON.stringify(colours)})`);
  assert(colours.some(isReddish), `the red .mtl colour survives (got ${JSON.stringify(colours)})`);
  assert(colours.some(isBluish), `the blue .mtl colour survives (got ${JSON.stringify(colours)})`);
  assert((colouredModel.match(/<triangle /g) ?? []).length === 12, "the cube keeps its 12 triangles");

  // Negative half: no `.mtl` beside the file — the fallback stays uncoloured.
  const missing = path.join(dir, "missing-mtl.obj");
  fs.copyFileSync(path.join(ROOT, "examples", "OBJ", "missing-mtl.obj"), missing);
  const missingOut = await export3mf(missing);
  const missingModel = strFromU8(unzipSync(fs.readFileSync(missingOut))["3D/3dmodel.model"]);
  assert(!/<basematerials/.test(missingModel), "a missing .mtl exports with no basematerials, not a whitewash");

  // Texture-bearing half: the `.mtl` + `.png` siblings load without breaking
  // the scene (2 triangles spanning exactly 1×1 mm).
  const textured = path.join(dir, "textured-quad.obj");
  for (const f of ["textured-quad.obj", "textured-quad.mtl", "textured-quad.png"]) {
    fs.copyFileSync(path.join(ROOT, "examples", "OBJ", f), path.join(dir, f));
  }
  assert(await openDocument(textured), "the textured quad opens");
  const stlOut = path.join(dir, "textured.stl");
  let stlAttempts = 0;
  while (stlAttempts < 3 && !fs.existsSync(stlOut)) {
    stlAttempts++;
    await withModals([pick("STL"), pick("Native"), save(stlOut)], async () => {
      await vscode.commands.executeCommand("cad-preview.export");
      await waitForFile(stlOut);
    });
    if (!fs.existsSync(stlOut)) await sleep(5000);
  }
  assert(fs.existsSync(stlOut), `the textured STL export lands (after ${stlAttempts} attempt(s))`);
  await closeAll();
  const buf = fs.readFileSync(stlOut);
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  assert(count === 2, `the textured quad carries its 2 triangles (got ${count})`);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let t = 0; t < count; t++) {
    for (let v = 0; v < 3; v++) {
      const x = buf.readFloatLE(84 + t * 50 + 12 + v * 12);
      const y = buf.readFloatLE(84 + t * 50 + 16 + v * 12);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  assert(
    Math.abs(maxX - minX - 1) < 1e-6 && Math.abs(maxY - minY - 1) < 1e-6,
    `the quad spans 1×1 mm (got x ${minX}…${maxX}, y ${minY}…${maxY})`
  );
});

/**
 * Roadmap 1.1 (registry `complete-the-openscad-csg-node-coverage`): the
 * extrude-bearing `.csg` path through the real editor — `linear_extrude` and
 * `rotate_extrude` of polygon/square/circle children, plus the twisted
 * `linear_extrude` and `polygon(paths=)` washer, become analytic solids.
 * `examples/OpenSCAD/extrude.csg` documents the analytic total:
 * 300 + 128 + 96π + 48π + 135 + 305.7944 + 320 = 1641.1837 across 7 solids.
 */
test("an extrude-bearing .csg opens to its analytic solids, holes and twist", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "OpenSCAD", "extrude.csg"));
  type CsgMsg = {
    type: string; requestId?: string; text?: string;
    meshes?: Array<{ positions?: string; groupId?: string }>;
    properties?: { volume?: number | null }; message?: string;
  };
  const seen: CsgMsg[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as CsgMsg));
  try {
    assert(await openDocument(staged), "the extrude-bearing .csg opens");
    assert(
      await waitFor(() => seen.some((m) => m.type === "geometry"), 180000),
      `geometry posts (saw ${JSON.stringify(seen.map((m) => m.type).slice(-4))})`
    );
    const last = [...seen].reverse().find((m) => m.type === "geometry")!;
    const solids = new Set((last.meshes ?? []).map((m) => m.groupId));
    assert(solids.size === 7, `seven solids — including the twisted and holed extrusions (got ${solids.size})`);
    const ext = extentOfPosts(seen as Array<{ type: string; meshes?: Array<{ positions?: string }> }>);
    assert(
      ext !== null && Math.abs(ext.min[0] + 34) < 0.6 && Math.abs(ext.max[0] - 90) < 0.6,
      `x spans the full revolve to the translated paths washer (got ${JSON.stringify(ext)})`
    );
    assert(
      ext !== null && Math.abs(ext.max[2] - 8) < 0.6,
      `z reaches the 8 mm square (got ${JSON.stringify(ext?.max)})`
    );
    const statuses = seen.filter((m) => m.type === "status").map((m) => m.text ?? "");
    assert(
      statuses.some((t) => /faceted in OpenSCAD/.test(t) && /12 segments/.test(t)),
      `the faceted-circle warning is named (saw ${JSON.stringify(statuses.slice(-6))})`
    );
    assert(
      !statuses.some((t) => /twist=30|later phase|paths=/.test(t)),
      `twist and paths build without refusal warnings (saw ${JSON.stringify(statuses.slice(-6))})`
    );
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "massPropertiesRequest", requestId: "mp-csg", entityId: null,
    });
    assert(
      await waitFor(() => seen.some((m) => m.type === "massPropertiesResult" && m.requestId === "mp-csg"), 120000),
      "mass properties answer"
    );
    const volume = seen.find((m) => m.type === "massPropertiesResult" && m.requestId === "mp-csg")?.properties?.volume;
    assert(
      typeof volume === "number" && Math.abs(volume - 1641.1837) < 0.1,
      `the volume is the analytic total including twist and holes (got ${volume})`
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `import-svg`): the File ▸ Import SVG host half — the
 * dialog filter, the file read, and the `importSvgResult` post carrying the
 * file's bytes verbatim — plus the quiet no-op on dismissal. The source is
 * never written. (The downstream Build → Surface → Extrude webview flow stays
 * open in the registry.)
 */
test("File Import SVG hands the picked file's text to the webview and writes nothing", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const sourceBefore = fs.readFileSync(staged);
  assert(await openDocument(staged), "the STEP fixture opens");
  const dir = path.dirname(staged);
  const svgPath = path.join(dir, "import-O.svg");
  // A square with a square hole (a text-derived "O" analogue) inside a
  // transformed group — the shape the shipped ancestor-transform composition
  // exists to land correctly.
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><g transform="translate(10,10) scale(2)"><path d="M -4,-4 L 4,-4 L 4,4 L -4,4 Z M -2,-2 L -2,2 L 2,2 L 2,-2 Z"/></g></svg>\n`;
  fs.writeFileSync(svgPath, svgText);
  type SvgMsg = { type: string; text?: string };
  const seen: SvgMsg[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as SvgMsg));
  try {
    const record = await withModals([openAnswer(svgPath)], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "importSvgRequest" });
      assert(
        await waitFor(() => seen.some((m) => m.type === "importSvgResult"), 30000),
        "the picked SVG's text posts back"
      );
    });
    assert(record.openDialogs.length === 1, `one open dialog (saw ${JSON.stringify(record.openDialogs)})`);
    assert(/Import SVG/.test(record.openDialogs[0]?.openLabel ?? ""), "the dialog is the SVG import");
    assert(
      JSON.stringify(record.openDialogs[0]?.filters) === JSON.stringify({ "SVG files": ["svg"] }),
      `the dialog filters to SVG (got ${JSON.stringify(record.openDialogs[0]?.filters)})`
    );
    assert(
      seen.some((m) => m.type === "importSvgResult" && m.text === svgText),
      "the result carries the file's bytes verbatim"
    );
    assert(fs.readFileSync(staged).equals(sourceBefore), "importing an SVG never writes the CAD source");
    const n = seen.length;
    await withModals([cancel()], async () => {
      await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "importSvgRequest" });
    });
    assert(!seen.slice(n).some((m) => m.type === "importSvgResult"), "a dismissed dialog posts no result");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `multi-view-drawing-sheets`): the sheet export flow
 * for a mesh source — the form seam plus the save dialog write the chosen
 * views through the host's mesh branch. (On-screen legibility of the rendered
 * sheet stays F5-only in the registry.)
 */
test("Export Drawing Sheet draws the chosen views for a mesh source too", async () => {
  const api = await saveTestApi();
  if (!api?.setSheetFormAnswer) return;
  const staged = stage(STL_FIXTURE);
  const sourceBefore = fs.readFileSync(staged);
  const out = path.join(path.dirname(staged), "sheet-mesh.svg");
  assert(await openDocument(staged), "the STL fixture opens");
  api.setSheetFormAnswer(async () => ({
    views: ["front", "top"], projection: "third", paper: "fit", scale: "2:1",
    format: "svg", title: "MeshCube", fields: {}, holeCallouts: false,
  }));
  try {
    await withModals([save(out)], async () => {
      await vscode.commands.executeCommand("cad-preview.exportSheet");
      await waitForFile(out);
    });
  } finally {
    api.setSheetFormAnswer(undefined);
  }
  const svg = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  assert(/id="view-front"/.test(svg) && /id="view-top"/.test(svg) && !/id="view-right"/.test(svg), "exactly the chosen views are drawn");
  assert(/Scale 2:1/.test(svg) && /Third-angle projection/.test(svg), "scale and projection reach the title block");
  assert(/MeshCube/.test(svg), "the title is drawn");
  assert(!/need a B-rep source/.test(svg), "no B-rep warning on a mesh source without callouts");
  assert(fs.readFileSync(staged).equals(sourceBefore), "the source is byte-identical");
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `measured-mesh-refinement-comparison`): a LIVE
 * cancelled sweep through the real host — the panel's Cancel posts
 * `meshingCancel` mid-run, and the sweep answers with its completed rows plus
 * `cancelled: true`, never an error row for the interrupted run. This is the
 * client machinery `mcp:smoke` cannot supply (`notifications/cancelled`).
 */
test("a cancelled refinement sweep reports its completed rows, never an error row", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  type SweepMsg = {
    type: string; requestId?: string; text?: string; message?: string;
    runs?: Array<{ size?: number; status?: string }>; cancelled?: boolean;
  };
  const seen: SweepMsg[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as SweepMsg));
  try {
    // Fire-and-forget: `simulateWebviewMessage` resolves only once the sweep
    // handler settles, so awaiting it here would serialize the cancel after
    // the result. The panel's Cancel posts `meshingCancel` mid-run instead.
    const sweepDone = api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "meshSweepRequest", requestId: "sw-cancel", sizes: [1, 0.5], options: { ...DEFAULT_MESH_OPTIONS },
    });
    assert(
      await waitFor(() => seen.some((m) => m.type === "status" && /Sweep: meshing at size/.test(m.text ?? "")), 180000),
      "the sweep starts meshing"
    );
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "meshingCancel", requestId: "sw-cancel" });
    await sweepDone;
    assert(
      await waitFor(() => seen.some((m) => m.type === "meshSweepResult" && m.requestId === "sw-cancel"), 300000),
      "the cancelled sweep still answers with a result"
    );
    const res = seen.find((m) => m.type === "meshSweepResult" && m.requestId === "sw-cancel")!;
    assert(res.cancelled === true, "the result is flagged cancelled");
    assert(
      (res.runs?.length ?? 99) < 2,
      `the interrupted run yields no row (got ${JSON.stringify(res.runs?.map((r) => r.size))})`
    );
    assert(
      (res.runs ?? []).every((r) => r.status === "ok"),
      "a completed row keeps its real outcome — the interruption is not an error row"
    );
    assert(
      !seen.some((m) => m.type === "meshSweepError" && m.requestId === "sw-cancel"),
      "no error is posted for a cancelled sweep"
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `bounded-assembly-interference-checks`): Check-all
 * through the real host — every pair named in deterministic i<j order, the
 * AABB pre-filter screening disjoint pairs without a boolean (reported, not
 * silent), and a budget truncating past pairs into explicit `unchecked` rows
 * (never a silent partial). Three disjoint solids give C(3,2) = 3 pairs, all
 * screened; exact gaps stay with the single-pair clash test.
 */
test("Check-all names every pair in C(n,2) order and truncates past the budget as unchecked", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  assert(await openDocument(staged), "the STEP fixture opens");
  await sleep(1500);
  type PairMsg = {
    type: string; requestId?: string; message?: string; warning?: string;
    pairs?: Array<{ partA?: string; partB?: string; hasOverlap?: boolean; clearance?: number; unchecked?: boolean; screenedByBbox?: boolean }>;
    totalPairs?: number; checkedPairs?: number; screenedPairs?: number; partial?: boolean; warnings?: string[];
  };
  const seen: PairMsg[] = [];
  const sub = api.onDidPostMessage((m) => {
    const t = m as PairMsg;
    if (t.type === "clashCheckAllResult" || t.type === "clashCheckAllError") seen.push(t);
  });
  try {
    // Two boxes 7 mm clear of the 3 mm-wide block, on opposite sides.
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "editsChanged",
      ops: [
        { op: "addBox", center: [10, 0, 0], size: [3, 4, 5] },
        { op: "addBox", center: [-10, 0, 0], size: [3, 4, 5] },
      ],
      variables: [],
    });
    await sleep(2000);
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "partsChanged",
      parts: [
        { name: "Body", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] },
        { name: "East", color: "#00ff00", volumes: ["solid-1"], surfaces: [], lines: [], points: [] },
        { name: "West", color: "#0000ff", volumes: ["solid-2"], surfaces: [], lines: [], points: [] },
      ],
    });
    await sleep(1500); // the parts sidecar is debounced — the tool reads it from disk
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "clashCheckAllRequest", requestId: "all-1" });
    assert(
      await waitFor(() => seen.some((m) => m.requestId === "all-1"), 180000),
      "check-all answers"
    );
    const full = seen.find((m) => m.requestId === "all-1")!;
    assert(full.type === "clashCheckAllResult", `check-all succeeds (got ${JSON.stringify(full)})`);
    assert(full.pairs?.length === 3, `C(3,2) pairs (got ${full.pairs?.length})`);
    assert(
      JSON.stringify(full.pairs?.map((p) => [p.partA, p.partB])) === JSON.stringify([["Body", "East"], ["Body", "West"], ["East", "West"]]),
      `pairs are named in i<j order (got ${JSON.stringify(full.pairs?.map((p) => [p.partA, p.partB]))})`
    );
    assert(full.totalPairs === 3 && full.partial === false, "unbudgeted: everything checked, not partial");
    assert(
      (full.pairs ?? []).every((p) => p.hasOverlap === false),
      "no pair overlaps"
    );
    assert(
      (full.pairs ?? []).every((p) => p.screenedByBbox === true) && full.screenedPairs === 3,
      `disjoint AABBs screen every pair without a boolean (got ${JSON.stringify(full.pairs?.map((p) => p.screenedByBbox))})`
    );
    // Budget half: one pair may run; the rest stay as explicit unchecked rows.
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "clashCheckAllRequest", requestId: "all-2", maxPairs: 1,
    });
    assert(
      await waitFor(() => seen.some((m) => m.requestId === "all-2"), 180000),
      "the budgeted check answers"
    );
    const bounded = seen.find((m) => m.requestId === "all-2")!;
    assert(
      bounded.type === "clashCheckAllResult" && bounded.partial === true,
      `the budget makes the result partial, not failed (got ${JSON.stringify(bounded)})`
    );
    assert(
      bounded.pairs?.length === 3 &&
      (bounded.pairs ?? []).filter((p) => p.unchecked === true).length === 2 &&
      bounded.checkedPairs === 1,
      `past-budget pairs stay as unchecked rows (got ${JSON.stringify(bounded.pairs?.map((p) => p.unchecked))})`
    );
    assert(
      (bounded.warnings ?? []).some((w) => /2 of 3 pair\(s\) unchecked/.test(w)),
      `the budget warning names the unchecked count (got ${JSON.stringify(bounded.warnings)})`
    );
    // The <2-usable-Parts refusal (registry `clash-panel`): with only one
    // Part carrying volumes, check-all refuses by name instead of returning
    // a zero-pair "result".
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), {
      type: "partsChanged",
      parts: [{ name: "Body", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }],
    });
    await sleep(1500); // debounced sidecar write, as above
    await api.simulateWebviewMessage!(vscode.Uri.file(staged), { type: "clashCheckAllRequest", requestId: "all-lonely" });
    assert(
      await waitFor(() => seen.some((m) => m.requestId === "all-lonely"), 180000),
      "the lonely check-all answers"
    );
    const lonely = seen.find((m) => m.requestId === "all-lonely")!;
    assert(
      lonely.type === "clashCheckAllError" && /Only one Part has assigned solids/.test(lonely.message ?? ""),
      `one usable Part is refused by name (got ${JSON.stringify(lonely)})`
    );
  } finally {
    sub.dispose();
  }
  await api.revertDocument?.(vscode.Uri.file(staged));
  await closeAll();
});

/**
 * Roadmap 1.1 (registry `progress-reporting-and-cancellation`): Batch Export
 * through the real command with the `vscode.window.withProgress` seam under
 * test control — the notification contract (location, title, cancellable),
 * one stage-boundary message per file on success, and a mid-run cancellation
 * marking the remaining rows `cancelled` instead of running them.
 *
 * The double replaces only VS Code's notification UI (unclickable headless);
 * the abort wiring — token → `AbortController` → tool signal → cancelled rows
 * — is the production code this pins.
 */
test("Batch Export reports per-file progress and honours cancellation", async () => {
  await closeAll();
  const dir = tempDir();
  const inputs = ["a", "b", "c"].map((n) => {
    const p = path.join(dir, `${n}.stp`);
    fs.copyFileSync(STEP_FIXTURE, p);
    return p;
  });
  const outDir = path.join(dir, "out");
  fs.mkdirSync(outDir, { recursive: true });

  type FakeToken = {
    isCancellationRequested: boolean;
    onCancellationRequested(cb: () => void): { dispose(): void };
  };
  const runWithProgress = async (
    answers: ModalAnswer[],
    cancelAfterReports: number | null
  ): Promise<{ options: unknown; messages: string[]; result: unknown; record: ReturnType<typeof installModalStubs>["record"] }> => {
    const realWithProgress = vscode.window.withProgress.bind(vscode.window);
    let options: unknown;
    const messages: string[] = [];
    const win = vscode.window as unknown as Record<string, unknown>;
    win.withProgress = async (o: unknown, task: (progress: { report(v: { message?: string }): void }, token: FakeToken) => Promise<unknown>) => {
      options = o;
      const subs: Array<() => void> = [];
      const token: FakeToken = {
        isCancellationRequested: false,
        onCancellationRequested: (cb: () => void) => {
          subs.push(cb);
          return { dispose() {} };
        },
      };
      const progress = {
        report: (v: { message?: string }) => {
          if (v?.message !== undefined) messages.push(v.message);
          if (cancelAfterReports !== null && messages.length === cancelAfterReports) {
            token.isCancellationRequested = true;
            subs.splice(0).forEach((cb) => cb());
          }
        },
      };
      return task(progress, token);
    };
    let result: unknown;
    let record: ReturnType<typeof installModalStubs>["record"];
    try {
      record = await withModals(answers, async () => {
        result = await vscode.commands.executeCommand("cad-preview.batchExport");
      });
    } finally {
      win.withProgress = realWithProgress;
    }
    return { options, messages, result: result as { rows?: Array<{ input?: string; status?: string; error?: string }>; summary?: { total?: number; ok?: number; failed?: number; skipped?: number; cancelled?: number } }, record: record! };
  };

  // Success half: the notification contract and one message per file.
  const clean = await runWithProgress(
    [openAnswer(...inputs), pick("BREP (.brep)"), openAnswer(outDir), pick("Skip existing outputs")],
    null
  );
  const cleanOpts = clean.options as { location?: unknown; title?: unknown; cancellable?: unknown } | undefined;
  assert(cleanOpts?.location === vscode.ProgressLocation.Notification, "the batch runs under a notification");
  assert(
    messageIncludes(String(cleanOpts?.title ?? ""), "Batch export"),
    `the notification is titled for the batch (got ${JSON.stringify(cleanOpts?.title)})`
  );
  assert(cleanOpts?.cancellable === true, "the notification is cancellable");
  assert(clean.messages.length === 3, `one stage-boundary message per file (got ${JSON.stringify(clean.messages)})`);
  assert(
    clean.messages.every((m) => /: ok$/.test(m)),
    `each message carries its row outcome (got ${JSON.stringify(clean.messages)})`
  );
  const cleanRows = ((clean.result as { rows?: Array<{ status?: string }> }).rows ?? []).map((r) => r.status).join(",");
  assert(cleanRows === "ok,ok,ok", `all three rows report ok (got ${cleanRows || "(no result)"})`);

  // Cancel half: aborting after the first file's message marks the rest
  // `cancelled` — they are never attempted, and their outputs never appear.
  const outDir2 = path.join(dir, "out-cancelled");
  fs.mkdirSync(outDir2, { recursive: true });
  const cancelled = await runWithProgress(
    [openAnswer(...inputs), pick("BREP (.brep)"), openAnswer(outDir2), pick("Skip existing outputs")],
    1
  );
  const cancelledResult = cancelled.result as { rows?: Array<{ status?: string; outputs?: string[] }>; summary?: { total?: number; ok?: number; cancelled?: number } };
  assert(
    cancelledResult.summary?.ok === 1 && cancelledResult.summary?.cancelled === 2,
    `one file completes, two are cancelled (got ${JSON.stringify(cancelledResult.summary)})`
  );
  assert(
    (cancelledResult.rows ?? []).map((r) => r.status).join(",") === "ok,cancelled,cancelled",
    `the remaining rows are cancelled, not failed (got ${JSON.stringify((cancelledResult.rows ?? []).map((r) => r.status))})`
  );
  assert(
    fs.existsSync(path.join(outDir2, "a.brep")) && !fs.existsSync(path.join(outDir2, "b.brep")) && !fs.existsSync(path.join(outDir2, "c.brep")),
    "the completed file is written and the cancelled ones are never attempted"
  );
  assert(
    (cancelled.record.infos.join("\n").match(/2 cancelled|2 cancelados/) ?? []).length > 0,
    `the tally names the cancelled files (got ${JSON.stringify(cancelled.record.infos)})`
  );
});

/**
 * Roadmap 1.1 (registry `openscad-diagnostics-grammar`): the bundled
 * OpenSCAD WASM's REAL stderr grammar, end to end through the real editor.
 * Probe `scripts/probe/examples/scad-diagnostics-grammar.ts` re-captured the
 * live lines (`ECHO: "…", 3`; `WARNING: … in file /in.scad, line 2`); this
 * case proves they reach the host status line structured — echo text intact,
 * the warning with its file and line — instead of degrading to plain text.
 * The conversion still succeeds (a warning is not a failure) and the `.scad`
 * source is never written. The parser-level pin of the same captured lines
 * rides `src/scadService.test.ts`.
 */
test("a .scad model's engine diagnostics reach the host with file and line", async () => {
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const dir = tempDir();
  const model = path.join(dir, "noisy.scad");
  fs.writeFileSync(model, 'echo("mark-echo-42", 1 + 2);\nunknown_module_xyz();\ncube([10, 10, 10]);\n');
  const sourceBefore = fs.readFileSync(model);
  const seen: Array<{ type: string; text?: string }> = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as { type: string; text?: string }));
  try {
    assert(await openDocument(model), "the noisy .scad opens through the bundled WASM");
    assert(
      await waitFor(() => seen.some((m) => m.type === "geometry"), 180000),
      "geometry posts despite the warnings"
    );
    const statuses = seen.filter((m) => m.type === "status").map((m) => m.text ?? "");
    assert(
      statuses.some((t) => /openscad echo:/.test(t) && t.includes("mark-echo-42")),
      `the echo reaches the status line (saw ${JSON.stringify(statuses)})`
    );
    assert(
      statuses.some((t) => /openscad warning:/.test(t) && t.includes("unknown_module_xyz") && /:2\)/.test(t)),
      `the warning names the module with file and line (saw ${JSON.stringify(statuses)})`
    );
    assert(fs.readFileSync(model).equals(sourceBefore), "opening never writes the .scad source");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * The ribbon default: the extension opens with the strip hidden
 * (`cadPreview.ribbon` defaults to `false`; KKSS keeps its own default on).
 * Pins the whole chain — setting default to the host's `viewerDefaults` post —
 * in a fresh profile, so a flipped default fails loudly instead of silently
 * reshowing the strip. A per-document `ribbonHidden` still wins either way.
 */
test("the ribbon starts hidden by default: viewerDefaults carries ribbon false", async () => {
  await closeAll();
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  type DefaultsMsg = { type: string; ribbon?: boolean };
  const seen: DefaultsMsg[] = [];
  const sub = api.onDidPostMessage((m) => void seen.push(m as DefaultsMsg));
  try {
    assert(await openDocument(staged), "the STEP fixture opens");
    assert(
      await waitFor(() => seen.some((m) => m.type === "viewerDefaults"), 60000),
      "viewerDefaults posts"
    );
    const defaults = seen.find((m) => m.type === "viewerDefaults")!;
    assert(
      defaults.ribbon === false,
      `a fresh profile opens with the ribbon off (got ${JSON.stringify(defaults.ribbon)})`
    );
  } finally {
    sub.dispose();
  }
  await closeAll();
});

/**
 * Roadmap "Post geometry before the XCAF assembly tree" — the host half the
 * webview case cannot reach: on an assembly STEP the geometry and the FLAT
 * tree post first, and the deferred second XCAF parse then posts the nested
 * tree with `upgrade: true` (the `void` follow-up in `handleBRep`). The
 * webview's handling of that second message is covered over the real bundle
 * ("tree: a second tree message upgrades flat to nested without losing
 * state"); this case decides the host post itself, in order.
 */
test("an assembly STEP posts geometry first, then the upgraded nested tree", async () => {
  const api = await saveTestApi();
  if (!api?.onDidPostMessage) return;
  const staged = stage(path.join(ROOT, "examples", "STP", "as1_pe.stp"));
  const sourceBefore = fs.readFileSync(staged);
  type TreeNodeLike = { label?: string; children?: TreeNodeLike[] };
  type PostMsg = { type: string; upgrade?: boolean; root?: TreeNodeLike };
  const seen: PostMsg[] = [];
  const sub = api.onDidPostMessage((m) => {
    if (m.type === "geometry" || m.type === "tree") seen.push(m as PostMsg);
  });
  const depthOf = (n: TreeNodeLike | undefined): number =>
    !n?.children?.length ? 0 : 1 + Math.max(...n.children.map((c) => depthOf(c)));
  try {
    assert(await openDocument(staged), "the assembly STEP fixture opens");
    assert(await waitFor(() => seen.some((m) => m.type === "geometry"), 60000), "geometry posts");
    assert(
      await waitFor(() => seen.some((m) => m.type === "tree" && m.upgrade === true), 60000),
      "the deferred XCAF read posts the upgraded tree"
    );
    const geoIdx = seen.findIndex((m) => m.type === "geometry");
    const upIdx = seen.findIndex((m) => m.type === "tree" && m.upgrade === true);
    assert(geoIdx >= 0 && upIdx > geoIdx, "geometry arrives before the tree upgrade");
    const flat = seen.find((m) => m.type === "tree" && m.upgrade !== true);
    assert(!!flat, "a flat tree posted with the geometry first");
    assert(depthOf(seen[upIdx]?.root) >= 2, `the upgraded tree is nested (got depth ${depthOf(seen[upIdx]?.root)})`);
    assert(Buffer.compare(sourceBefore, fs.readFileSync(staged)) === 0, "the CAD source is untouched");
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("sketch host half: click-to-place creation persists inferred ops/constraints and the reference picker returns a data URL", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE);
  const before = fs.readFileSync(staged);
  const seen: Array<{ type: string; requestId?: string; name?: string; mime?: string; dataBase64?: string }> = [];
  const sub = api.onDidPostMessage((m) => seen.push(m as never));
  try {
    assert(await openDocument(staged), "the STEP fixture opens for the sketch host flow");
    const uri = vscode.Uri.file(staged);
    await api.simulateWebviewMessage!(uri, {
      type: "sketchCreateRequest",
      request: {
        tool: "rectangle",
        points: [[0, 0, 0], [4, 2, 0]],
        plane: { origin: [0, 0, 0], normal: [0, 0, 1] },
        tolerance: 0.1,
      },
    });
    const created = await waitFor(() => {
      try {
        return (readSidecarJson(`${staged}.edits.json`).ops ?? []).length === 4;
      } catch {
        return false;
      }
    }, 30000);
    assert(created, "sketchCreateRequest appends the four rectangle ops to the edits sidecar");
    const sidecar = readSidecarJson(`${staged}.edits.json`) as { ops?: Array<{ op?: string }>; sketchConstraints?: Array<{ kind?: string }> };
    assert(
      sidecar.ops?.length === 4 && sidecar.ops.every((o) => o.op === "addLine"),
      `the created ops are four addLine lines (got ${JSON.stringify(sidecar.ops)})`
    );
    assert(
      sidecar.sketchConstraints?.length === 8 &&
        sidecar.sketchConstraints.filter((c) => c.kind === "coincident").length === 4 &&
        sidecar.sketchConstraints.filter((c) => c.kind === "horizontal").length === 2 &&
        sidecar.sketchConstraints.filter((c) => c.kind === "vertical").length === 2,
      `rectangle creation persists its eight inferred constraints (got ${JSON.stringify(sidecar.sketchConstraints)})`
    );
    await sleep(500); // let the post-create replay settle before the picker round trip

    const svgPath = path.join(path.dirname(staged), "ref-underlay.svg");
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"><rect width="4" height="2" fill="#ff0000"/></svg>';
    fs.writeFileSync(svgPath, svgText);
    const record = await withModals([openAnswer(svgPath)], async () => {
      await api.simulateWebviewMessage!(uri, { type: "sketchUnderlayRequest", requestId: "underlay-it-1" });
      await waitFor(() => seen.some((m) => m.type === "sketchUnderlayResult" && m.requestId === "underlay-it-1"), 15000);
    });
    const result = seen.find((m) => m.type === "sketchUnderlayResult" && m.requestId === "underlay-it-1");
    assert(
      result?.name === "ref-underlay.svg" && result?.mime === "image/svg+xml" &&
        Buffer.from(result?.dataBase64 ?? "", "base64").toString("utf8") === svgText,
      `sketchUnderlayRequest returns the picked image bytes as a data payload (got ${JSON.stringify({ name: result?.name, mime: result?.mime })})`
    );
    assert(
      record.openDialogs[0]?.filters?.Images?.includes("svg") === true,
      `the underlay picker offers the image formats (got ${JSON.stringify(record.openDialogs[0]?.filters)})`
    );
    assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "the CAD source is untouched by sketch creation/underlay");
    await api.revertDocument?.(uri);
  } finally {
    sub.dispose();
  }
  await closeAll();
});

test("live sketches: a circle dimensioned from a model edge follows it when a variable moves the part, and the save has both", async () => {
  const api = await saveTestApi();
  if (!api?.simulateWebviewMessage || !api.onDidPostMessage) return;
  const staged = stage(STEP_FIXTURE), uri = vscode.Uri.file(staged), before = fs.readFileSync(staged);
  type Point = [number, number, number];
  type Op = { op: string; start?: Point; end?: Point; center?: Point; edgeRef?: { edge: string } };
  const seen: Array<{ type: string; edges?: Array<{ edgeId: string; positions: string }>; followed?: number; ops?: Op[]; text?: string }> = [];
  const sub = api.onDidPostMessage((m) => seen.push(m as never));
  const saved = (): { ops?: Op[]; sketchConstraints?: Array<{ kind: string; value?: number }> } => { try { return readSidecarJson(`${staged}.edits.json`); } catch { return {}; } };
  const send = (m: object) => api.simulateWebviewMessage!(uri, m as never);
  try {
    assert(await openDocument(staged), "the STEP fixture opens");
    const move = { op: "translate", targets: ["solid-0"], vec: [0, 0, 0], exprs: { "vec[0]": "D" } };
    seen.length = 0;
    await send({ type: "editsChanged", ops: [move], variables: [{ name: "D", expr: "0" }] });
    assert(await waitFor(() => seen.some((m) => m.type === "geometry"), 60000), "the block is shown");
    // An edge along Y: moving the block in X moves it sideways.
    const ends = [...seen].reverse().find((m) => m.type === "geometry")!.edges!.map(({ edgeId, positions }) => {
      const b = Buffer.from(positions, "base64"), at = (i: number): Point => [b.readFloatLE(i), b.readFloatLE(i + 4), b.readFloatLE(i + 8)];
      return { edgeId, start: at(0), end: at(b.byteLength - 12) };
    });
    const along = ends.find(({ start, end }) => Math.abs(start[0] - end[0]) < 1e-4 && Math.abs(start[2] - end[2]) < 1e-4)!;
    await send({ type: "sketchUseEdgeRequest", edges: [along.edgeId] });
    assert(await waitFor(() => saved().ops?.[1]?.edgeRef?.edge === along.edgeId, 60000), `Use edge saves a curve that follows ${along.edgeId} (got ${JSON.stringify(saved().ops)})`);
    const line = saved().ops![1], middle = (line.start![1] + line.end![1]) / 2;
    const ops = [...saved().ops!, { op: "addCircleProfile", center: [line.start![0] + 1.5, middle, line.start![2]], normal: [0, 0, 1], radius: 0.25 }];
    await send({ type: "editsChanged", ops, variables: [{ name: "D", expr: "0" }] });
    await send({ type: "sketchDimensionRequest", request: { kind: "pointLineDistance", a: { op: 2, at: "center" }, line: { op: 1 }, value: "2", variable: "gap" } });
    assert(await waitFor(() => saved().sketchConstraints?.length === 1, 60000), "the distance from its centre is dimensioned");
    const gap = () => { const [, l, c] = saved().ops!; return Math.abs(c.center![0] - l.start![0]); };
    assert(Math.abs(gap() - 2) < 1e-6, `the circle is 2 mm from the edge (got ${gap()})`);

    const x = saved().ops![1].start![0];
    seen.length = 0;
    await send({ type: "editsChanged", ops: saved().ops!.map((o) => (o.op === "translate" ? { ...o, vec: [7, 0, 0] } : o)), variables: [{ name: "D", expr: "7" }, { name: "gap", expr: "2" }] });
    assert(await waitFor(() => Math.abs((saved().ops?.[1]?.start?.[0] ?? 0) - x - 7) < 1e-4, 60000), `the curve follows the edge by 7 mm (got ${JSON.stringify(saved().ops)})`);
    assert(Math.abs(gap() - 2) < 1e-6, `and the circle stays 2 mm from it (got ${gap()})`);
    const told = seen.filter((m) => m.type === "edits" && m.followed !== undefined);
    assert(told.length === 1 && told[0].followed! >= 3 && Math.abs(told[0].ops![1].start![0] - x - 7) < 1e-4, `the window gets the new numbers once, as a follow-up of its last change (got ${JSON.stringify(told)})`);
    assert(await waitFor(() => seen.some((m) => m.type === "geometry"), 60000), "and then the model");
    assert(Buffer.compare(before, fs.readFileSync(staged)) === 0, "the CAD source is untouched");
    await api.revertDocument?.(uri);
  } finally {
    sub.dispose();
  }
  await closeAll();
});

  // `/tmp/cad-preview-test-only` (a substring) runs only matching cases —
  // iterating on one kernel-slow case without paying for the whole suite
  // each time. The launcher does not forward env into the test VS Code, so a
  // file (written from the shell before spawning) is the channel. Absent file
  // runs everything; delete it afterwards. One substring PER LINE, so a
  // group of related cases can be run together.
  let only: string[] = [];
  try {
    only = fs
      .readFileSync("/tmp/cad-preview-test-only", "utf8")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    only = [];
  }
  for (const c of CASES) {
    if (only.length > 0 && !only.some((o) => c.name.includes(o))) continue;
    console.log(`\n${c.name}`);
    try {
      await c.run();
    } catch (err) {
      failures++;
      console.error(`  ✗ ${c.name}: ${(err as Error).message}`);
    }
  }

  // Nothing may be written inside the repo; the fixtures must be pristine.
  for (const f of [GID_FIXTURE, GID_SIBLING, STEP_FIXTURE]) {
    assert(fs.existsSync(f), `repo fixture still present: ${path.basename(f)}`);
  }
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  console.log(
    failures ? `\nIntegration suite FAILED: ${failures} of ${checks} checks.` : `\nIntegration suite passed (${checks} checks).`
  );
  if (failures) throw new Error(`${failures} of ${checks} integration checks failed`);
}
