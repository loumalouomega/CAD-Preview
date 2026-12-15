/** Roadmap 5.12 probe step 2: VmSize vs VmRSS of the kernel worker at each
 * kernel-use stage (address-space limits trip on WASM reservations if VmSize
 * is far above RSS).
 * Run: npm run probe -- scripts/probe/examples/kernel-vmsize512.ts --run
 */
import * as fs from "fs";
import { createKernelClient } from "../../../src/kernelClient";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function workerPid(): number {
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const cmdline = fs.readFileSync(`/proc/${name}/cmdline`, "utf8");
      if (Number(stat.split(" ")[3]) === process.pid && cmdline.includes("kernel-worker")) return Number(name);
    } catch { /* raced */ }
  }
  return -1;
}
function vm(pid: number): Record<string, number> {
  const text = fs.readFileSync(`/proc/${pid}/status`, "utf8");
  const grab = (k: string): number => {
    const m = text.match(new RegExp(`^${k}:\\s+(\\d+) kB`, "m"));
    return m ? Number(m[1]) / 1024 : -1;
  };
  return { VmSizeMB: grab("VmSize"), VmRSSMB: grab("VmRSS"), VmPeakMB: grab("VmPeak") };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const ext = process.cwd();
  const c = createKernelClient(ext);
  const bull = fs.readFileSync("examples/STP/bull.stp");
  const block = fs.readFileSync("examples/STP/block.stp");
  const med = fs.readFileSync("examples/MED/two-material-tets.med");
  const out: Record<string, unknown> = {};
  await c.loadBRep(ext, bull, "step", []);
  await sleep(300);
  out.afterOcct = vm(workerPid());
  await c.generateMesh(ext, { kind: "brep", stepBytes: block, format: "step" } as never, { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 2 } as never, []);
  await sleep(300);
  out.afterGmsh = vm(workerPid());
  try { await c.convertToStlBoundary(med, "med", "two-material-tets.med", []); } catch { /* probe only */ }
  await sleep(300);
  out.afterMeshio = vm(workerPid());
  console.error(JSON.stringify(out, null, 1));
  const pid = workerPid();
  if (pid > 0) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
