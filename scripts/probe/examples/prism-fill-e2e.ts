/** End-to-end probe: the shipped `meshcad` + `prismLayers` route, now with the
 * volume behind the inward cap filled (roadmap 4.11).
 *
 * Run: npm run probe -- scripts/probe/examples/prism-fill-e2e.ts --run
 * Facts are JSON on stderr.
 */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 400);

async function run(label: string, firstHeight: number, numLayers: number, sizeMax: number, file = "examples/STP/block.stp"): Promise<void> {
  const t0 = Date.now();
  try {
    const r = await generateMesh(
      process.cwd(),
      { kind: "brep", stepBytes: new Uint8Array(fs.readFileSync(file)) },
      { ...DEFAULT_MESH_OPTIONS, engine: "meshcad", dimension: 3, sizeMax, prismLayers: { firstHeight, numLayers, growth: 1.2 } },
      []
    );
    const mc = r.meshcad;
    out({
      label,
      ms: Date.now() - t0,
      engineUsed: r.engineUsed,
      nodes: r.nodeCount,
      elements: r.elementCount,
      groups: r.elementGroups.map((g) => [g.name, g.indexCount]),
      prismLayers: mc?.prismLayers && {
        wedges: mc.prismLayers.numWedges,
        pyramids: mc.prismLayers.numPyramids,
        tets: mc.prismLayers.numTetrahedra,
        capClosed: mc.prismLayers.capClosed,
        minScaledJacobian: mc.prismLayers.minScaledJacobian,
      },
      prismFill: mc?.prismFill,
      quality: r.quality && { min: r.quality.min, mean: r.quality.mean },
      warnings: r.warnings,
      mshBytes: r.mshText.length,
    });
    // The .msh Gmsh wrote must carry both cell classes and the full volume.
    const typeCounts: Record<string, number> = {};
    const blockHeaders: string[] = [];
    let section = false;
    for (const line of r.mshText.split("\n")) {
      if (line === "$Elements") { section = true; continue; }
      if (line === "$EndElements") break;
      if (!section) continue;
      if (/^\d+ \d+ \d+ \d+$/.test(line.trim())) blockHeaders.push(line.trim());
      const m = /^3 \d+ (\d+) (\d+)$/.exec(line.trim());
      if (m) typeCounts[`dim3-type-${m[1]}`] = (typeCounts[`dim3-type-${m[1]}`] ?? 0) + Number(m[2]);
    }
    fs.writeFileSync(`/tmp/prism-${label}.msh`, r.mshText);
    out({ label, mshTypeCounts: typeCounts, blockHeaders: blockHeaders.slice(0, 20) });
  } catch (e) {
    out({ label, ms: Date.now() - t0, error: trunc(e) });
  }
}

async function main(): Promise<void> {
  await run("block-0.05", 0.05, 3, 1);
  await run("block-0.2", 0.2, 3, 1);
  await run("bull-1.0", 1, 3, 4, "examples/STP/bull.stp");
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
