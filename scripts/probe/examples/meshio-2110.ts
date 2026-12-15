/** meshio++ 21.1.0 probe: the one runtime addition over 21.0.1 is the `openscad`
 * reader (typings, exports and has* flags identical; readers 99 -> 100, writers
 * unchanged at 98). `.scad` evaluation needs an external openscad process, so it
 * refuses in WebAssembly; an evaluated `.csg` reads through the FULL artifact's
 * OCCT kernel. CAD-Preview does not route through it: `.csg` already builds an
 * analytic B-rep in csgModel.ts (colours -> Parts) and `.scad` converts via
 * openscad-wasm / the installed binary first — recorded, not adopted.
 * Run: npm run probe -- scripts/probe/examples/meshio-2110.ts --run */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const formats = m.availableFormats() as { readers: string[]; writers: string[] };
  console.error("readers", formats.readers.length, "writers", formats.writers.length,
    "openscad reader:", formats.readers.includes("openscad"),
    "openscad writer:", formats.writers.includes("openscad"));
  console.error("detect x.scad", JSON.stringify(m.detect("x.scad")));
  console.error("detect x.csg", JSON.stringify(m.detect("x.csg")));

  m.FS.writeFile("/mixed.csg", new Uint8Array(fs.readFileSync("examples/OpenSCAD/mixed.csg")));
  try {
    const mesh = m.readMesh("/mixed.csg");
    console.error("mixed.csg read:", mesh.points.length / mesh.dim, "points,",
      mesh.cells.map((c: any) => `${c.type}:${c.data.length}`).join(","));
  } catch (e) { console.error("mixed.csg read FAIL:", (e as Error)?.message ?? e); }
  m.FS.unlink("/mixed.csg");

  m.FS.writeFile("/minimal.scad", new Uint8Array(fs.readFileSync("examples/OpenSCAD/minimal.scad")));
  try {
    const mesh = m.readMesh("/minimal.scad");
    console.error("minimal.scad read:", mesh.points.length / mesh.dim, "points (unexpected in WASM)");
  } catch (e) { console.error("minimal.scad read refused (expected):", (e as Error)?.message ?? e); }
  m.FS.unlink("/minimal.scad");
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
