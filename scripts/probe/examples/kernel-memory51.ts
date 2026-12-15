/** Roadmap 5.1 per-document kernel isolation probe.
 * Run: npm run probe -- scripts/probe/examples/kernel-memory51.ts --run
 * Measures: spawn+first-call startup, idle RSS after OCCT/Gmsh/meshio++ each
 * used once in one worker, and 4 workers each holding one perf fixture.
 * Gate proposal: <= 1.5 GB for four documents.
 */
import * as fs from "fs";
import { createKernelClient, type KernelClient } from "../../../src/kernelClient";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function workerPids(): number[] {
  const out: number[] = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const cmdline = fs.readFileSync(`/proc/${name}/cmdline`, "utf8");
      const parts = stat.split(" ");
      const ppid = Number(parts[3]);
      if (ppid === process.pid && cmdline.includes("kernel-worker")) out.push(Number(name));
    } catch { /* raced exit */ }
  }
  return out;
}
function rssMb(pid: number): number {
  const text = fs.readFileSync(`/proc/${pid}/status`, "utf8");
  const m = text.match(/^VmRSS:\s+(\d+) kB/m);
  return m ? Number(m[1]) / 1024 : -1;
}
function totalRssMb(): { pids: number[]; each: number[]; sum: number } {
  const pids = workerPids();
  const each = pids.map(rssMb);
  return { pids, each, sum: each.reduce((s, v) => s + v, 0) };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const ext = process.cwd();
  const bull = fs.readFileSync("examples/STP/bull.stp");
  const block = fs.readFileSync("examples/STP/block.stp");
  const med = fs.readFileSync("examples/MED/two-material-tets.med");
  const out: Record<string, unknown> = {};

  // 1. One worker lifecycle.
  {
    const c = createKernelClient(ext);
    const t0 = Date.now();
    await c.loadBRep(ext, bull, "step", []);
    const startupMs = Date.now() - t0;
    await sleep(300);
    const afterOcct = totalRssMb();
    await c.generateMesh(ext, { kind: "brep", stepBytes: block, format: "step" } as never, { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 2 } as never, []);
    await sleep(300);
    const afterGmsh = totalRssMb();
    try {
      await c.convertToStlBoundary(med, "med", "two-material-tets.med", []);
    } catch { /* probe only */ }
    await sleep(300);
    const afterMeshio = totalRssMb();
    out.single = { startupMs, afterOcct, afterGmsh, afterMeshio };
    for (const pid of workerPids()) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
    await sleep(500);
  }

  // 2. Four workers, one fixture each (cached OCCT handles held per document).
  {
    const fixtures: Array<[string, string]> = [
      ["bull", "examples/STP/bull.stp"],
      ["piston", "examples/STP/piston.stp"],
      ["turbine", "examples/STP/turbine.stp"],
      ["daratech", "examples/STP/daratech.stp"],
    ];
    const clients: KernelClient[] = [];
    const t0 = Date.now();
    for (const [name, file] of fixtures) {
      const c = createKernelClient(ext);
      clients.push(c);
      const ts = Date.now();
      await c.loadBRepCachedForDocument(`doc-${name}`, ext, fs.readFileSync(file), "step", []);
      out[name] = { firstLoadMs: Date.now() - ts };
    }
    out.fourTotalMs = Date.now() - t0;
    await sleep(500);
    out.fourWorkers = totalRssMb();
    for (const c of clients) { try { (c as unknown as { dispose?: () => void }).dispose?.(); } catch { /* ignore */ } }
  }
  console.error(JSON.stringify(out, null, 1));
  for (const pid of workerPids()) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
