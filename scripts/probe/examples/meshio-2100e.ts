/** meshio++ 21.0.1 probe, round 5: the full reader/writer format lists.
 * Run: npm run probe -- scripts/probe/examples/meshio-2100e.ts --run */
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const formats = m.availableFormats() as { readers: string[]; writers: string[] };
  console.error("READERS", JSON.stringify(formats.readers));
  console.error("WRITERS", JSON.stringify(formats.writers));
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
