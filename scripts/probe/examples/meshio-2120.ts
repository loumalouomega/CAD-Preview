/** meshio++ 21.2.0 probe: runtime-only bump over 21.1.0. `index.d.ts`, the JS
 * wrapper, README and THIRD_PARTY_NOTICES.md are byte-identical; only the FULL
 * wasm grows (44,319,460 -> 44,358,792 bytes) with upstream's speed/memory work
 * on interpolate, conservative_interpolate, tet_to_poly, tet_flips, render and
 * the allocation gate (plus the separate `meshioplusplus-gui` Python package).
 * Format surface and has* flags are expected unchanged at read 100 / write 98.
 * Run: npm run probe -- scripts/probe/examples/meshio-2120.ts --run */
import * as fs from "fs";
import { createRequire } from "module";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

function wasmBytes(): number {
  const req = createRequire(import.meta.url);
  const pkg = req.resolve("@meshioplusplus/wasm/package.json");
  const dir = pkg.slice(0, pkg.lastIndexOf("/") + 1);
  return fs.statSync(`${dir}dist/meshioplusplus_wasm_full.wasm`).size;
}

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const formats = m.availableFormats() as { readers: string[]; writers: string[] };
  console.error("flavour", m.buildFlavour(), "backend", m.parallelBackend(),
    "FULL wasm bytes", wasmBytes());
  console.error("readers", formats.readers.length, "writers", formats.writers.length,
    "step reader:", formats.readers.includes("step"),
    "iges reader:", formats.readers.includes("iges"),
    "openscad reader:", formats.readers.includes("openscad"));
  console.error("hasCutcells", m.hasCutcells(),
    "hasBooleanProvider", m.hasBooleanProvider(),
    "hasKahip", m.hasKahip());

  m.FS.writeFile("/block.stp", new Uint8Array(fs.readFileSync("examples/STP/block.stp")));
  try {
    const mesh = m.readMesh("/block.stp");
    console.error("block.stp read:", mesh.points.length / mesh.dim, "points,",
      mesh.cells.map((c: any) => `${c.type}:${c.data.length}`).join(","));
  } catch (e) { console.error("block.stp read FAIL:", (e as Error)?.message ?? e); }
  m.FS.unlink("/block.stp");
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
