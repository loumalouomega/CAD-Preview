/**
 * Opens FreeCAD documents through the shipped loader and prints what a user
 * would get: the tree, the Parts and the total volume.
 * Run: npm run probe -- scripts/probe/examples/fcstd.ts file.FCStd [more…]
 */
import * as fs from "node:fs";
import { loadBRep, exportBRep } from "../../../src/occtService";
import { computeMassProperties } from "../../../src/massProperties";

const out = (o: unknown): void => console.error(JSON.stringify(o));

async function main() {
  for (const f of process.argv.slice(2).filter((a) => /\.fcstd$/i.test(a))) {
    const bytes = new Uint8Array(fs.readFileSync(f));
    const t = Date.now();
    try {
      const r = await loadBRep(process.cwd(), bytes, "brep");
      out({ file: f.split("/").pop(), ms: Date.now() - t, groups: r.groups.length, tree: r.tree, warnings: r.warnings, parts: r.csgColors });
      const step = await exportBRep(process.cwd(), bytes, "brep", "step", []);
      const a: any = await computeMassProperties(process.cwd(), bytes, "brep", [], null);
      const b: any = await computeMassProperties(process.cwd(), step, "step", [], null);
      out({ volume: a.volume, stepVolume: b.volume, bbox: a.bbox ?? a.centreOfMass, stepBbox: b.bbox ?? b.centreOfMass });
    } catch (err) {
      out({ file: f.split("/").pop(), ms: Date.now() - t, error: (err as Error).message });
    }
  }
  process.exit(0);
}
void main();
