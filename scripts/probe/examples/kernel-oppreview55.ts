/** Roadmap 5.5 probe: op-preview round-trip latency vs edited-op position.
 * Run: npm run probe -- scripts/probe/examples/kernel-oppreview55.ts --run
 * Via KernelClient.loadBRepCachedForDocument (the preview's own path):
 * bull.stp + an addBox early (15 ops replay after it) vs late (0 after).
 * Budget from the roadmap: 100 ms per drag step.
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
  const filler = (i: number) => ({ op: "addBox", center: [200 + i * 30, 0, 0], size: [10, 10, 10] });
  const edited = { op: "addBox", center: [0, 0, 120], size: [20, 20, 20] };
  const early = [edited, ...Array.from({ length: 15 }, (_, i) => filler(i))];
  const late = [...Array.from({ length: 15 }, (_, i) => filler(i)), edited];
  const fewEarly = [edited];
  fewEarly.push(filler(99));

  const client = createKernelClient(ext);
  const time = async (label: string, ops: unknown[], key: string): Promise<number> => {
    const t0 = Date.now();
    const res: any = await client.loadBRepCachedForDocument(key, ext, bull, "step", ops as never);
    const ms = Date.now() - t0;
    console.error(JSON.stringify({ label, ms, faces: res?.groups?.length ?? null }));
    return ms;
  };

  // Warm: parse bull once under the base key.
  await time("warm-base", [], "doc55");
  const out: Record<string, unknown> = {};
  for (const [label, ops] of [["late-0-after", late], ["early-15-after", early], ["early-1-after", fewEarly]] as const) {
    const times: number[] = [];
    for (let i = 0; i < 3; i++) times.push(await time(label, ops, `doc55::oppreview-${label}`));
    out[label] = { medianMs: times.sort((a, b) => a - b)[1], times };
  }
  console.error(JSON.stringify({ summary: out }));
  for (const pid of workerPids()) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
