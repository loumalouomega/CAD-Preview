/** B-rep repair by refit — live check of the shipped
 * rebuildBrepFromSurface chain on a clean fixture (`block.stp`, volume 60):
 * verifies the default STEP path end to end (tessellate -> fTetWild ->
 * fitCad -> BRepCheck) without waiting for the 2-minute daratech probe.
 * Run: npm run probe -- scripts/probe/examples/brep-refit-tool.ts --run */
import * as fs from "fs";
import { rebuildBrepFromSurface } from "../../../src/brepRefit";
import { checkBrepHealth } from "../../../src/brepHealth";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const ext = process.cwd();
  const bytes = new Uint8Array(fs.readFileSync("examples/STP/block.stp"));
  const result = await rebuildBrepFromSurface(ext, bytes, "step", [], {});
  const r = result.report;
  const health = await checkBrepHealth(ext, result.stepBytes, "step", []);
  console.error(JSON.stringify({
    stepBytes: result.stepBytes.byteLength,
    baselineValid: r.baseline.valid,
    rebuiltValid: r.rebuilt.valid,
    healthValid: health.valid,
    volume: r.fit.volume,
    volumeRatio: r.fit.volumeRatio,
    maxDeviation: r.fit.maxDeviation,
    numFaces: r.fit.numFaces,
    numFaceted: r.fit.numFacetedFaces,
    repair: r.repair,
    elapsedMs: r.elapsedMs,
  }, null, 1));
  if (!health.valid) throw new Error("rebuilt block failed BRepCheck");
  if (r.fit.volume === null || Math.abs(r.fit.volume - 60) > 0.6) throw new Error(`rebuilt volume off: ${r.fit.volume}`);
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
