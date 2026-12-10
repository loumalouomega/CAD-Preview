/** meshio++ bump diagnostic: is the smoke's 2.58 region-metadata assert deterministic?
 * Run: npm run probe -- scripts/probe/examples/meshio-2100-budget.ts --run
 * Prints the estimate row the smoke asserts on, for bull.stp at sizeMax 1.0.
 */
import * as fs from "fs";
import { computeMassProperties } from "../../../src/massProperties";
import { estimateMeshBudget } from "../../../src/meshBudget";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const mp = await computeMassProperties(process.cwd(), fs.readFileSync("examples/STP/bull.stp"), "step", [], null);
  const facts = {
    volume: mp.volume !== null && mp.volume > 0 ? mp.volume : null,
    area: mp.area ?? undefined,
    bboxSize: [0, 1, 2].map((a) => mp.bbox!.max[a] - mp.bbox!.min[a]) as [number, number, number],
    bboxMin: mp.bbox!.min,
    bboxMax: mp.bbox!.max,
  };
  const est = estimateMeshBudget({
    ...facts,
    sizeMax: 1.0,
    dimension: 3,
    elementOrder: 1,
    elementShape: "simplex",
    engine: "gmsh",
    localSizing: true,
    refinementRegions: [{ kind: "sphere", center: [0, 0, 0], radius: 1.2, sizeIn: 0.3, thickness: 0.3, name: "core" }],
  });
  console.log(JSON.stringify({ facts, total: est.elements.mid, region: est.regions?.[0] }, null, 1));
}

main().catch((err) => { console.error(String(err)); process.exit(1); });
