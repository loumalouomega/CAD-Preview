/** 5.12 verification: memoryLimitMb=100 kills a loadBRep job with
 * KernelMemoryLimitError; unlimited control succeeds.
 * Run: npm run probe -- scripts/probe/examples/kernel-memlimit512.ts --run
 */
import * as fs from "fs";
import { createKernelClient } from "../../../src/kernelClient";

console.log = console.error.bind(console);

function workerPids(): number[] {
  const out: number[] = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const cmdline = fs.readFileSync(`/proc/${name}/cmdline`, "utf8");
      if (Number(stat.split(" ")[3]) === process.pid && cmdline.includes("kernel-worker")) out.push(Number(name));
    } catch { /* raced */ }
  }
  return out;
}

async function main(): Promise<void> {
  const ext = process.cwd();
  const bull = fs.readFileSync("examples/STP/bull.stp");
  const limited = createKernelClient(ext, { memoryLimitMb: 100 });
  let limitedResult: Record<string, unknown>;
  try {
    await limited.loadBRep(ext, bull, "step", []);
    limitedResult = { ok: true };
  } catch (e) {
    limitedResult = { ok: false, name: (e as Error).name, message: (e as Error).message.slice(0, 200) };
  }
  const control = createKernelClient(ext);
  let controlResult: Record<string, unknown>;
  try {
    await control.loadBRep(ext, bull, "step", []);
    controlResult = { ok: true };
  } catch (e) {
    controlResult = { ok: false, error: (e as Error).message?.slice(0, 160) };
  }
  console.error(JSON.stringify({ limited: limitedResult, control: controlResult }));
  for (const pid of workerPids()) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
