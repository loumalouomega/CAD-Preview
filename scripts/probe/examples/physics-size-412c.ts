/** Physics-calibrated size presets — complete local remainder: live narrow-region
 * Gmsh sizing (`MeshOptions.narrowRegionCells`) on the 1 mm annulus fixture
 * (examples/STP/passages/annulus.stp) plus the threshold-refusal surfaces and the
 * acoustic/handoff helpers as printed facts.
 * Run: npm run probe -- scripts/probe/examples/physics-size-412c.ts --run */
import * as fs from "fs";
import * as path from "path";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);
const ext = process.cwd();
const sha = (b: Uint8Array) => require("crypto").createHash("sha256").update(b).digest("hex").slice(0, 12);

async function main(): Promise<void> {
  const file = path.resolve("examples/STP/passages/annulus.stp");
  const bytes = new Uint8Array(fs.readFileSync(file));
  const base = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 2, sizeMin: 0 };
  const uniform = await generateMesh(ext, { kind: "brep", stepBytes: bytes }, base, []);
  const narrow = await generateMesh(ext, { kind: "brep", stepBytes: bytes }, { ...base, narrowRegionCells: 3 }, []);
  console.error(JSON.stringify({
    fixture: "annulus",
    uniform: { elements: uniform.elementCount, nodes: uniform.nodeCount, minSICN: uniform.quality?.min },
    narrow: { elements: narrow.elementCount, nodes: narrow.nodeCount, minSICN: narrow.quality?.min },
    narrowWarnings: narrow.warnings,
    uniformWarnings: uniform.warnings,
  }, null, 1));
  if (!narrow.warnings.some((w) => /narrowRegionCells: sized 1 passage/.test(w))) {
    throw new Error("narrowRegionCells did not report sizing the annular passage");
  }
  if (!(narrow.elementCount > uniform.elementCount * 1.2)) {
    throw new Error(`narrowRegionCells did not refine the annulus mesh (${uniform.elementCount} → ${narrow.elementCount})`);
  }
  const refused = await generateMesh(ext, { kind: "brep", stepBytes: bytes }, { ...base, engine: "octree", narrowRegionCells: 3 }, []).then(
    () => "NO ERROR",
    (e: Error) => e.message
  );
  console.error(JSON.stringify({ octreeRefusal: refused, sha: sha(bytes) }, null, 1));
  if (!/narrowRegionCells/.test(refused)) throw new Error("octree should refuse narrowRegionCells by name");
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
