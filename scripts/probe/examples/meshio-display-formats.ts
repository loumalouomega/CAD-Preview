/** meshio-display-formats (roadmap 4.17) — can meshio++ read the display-only formats?
 * For each fixture: availableFormats membership + readMesh attempt via the
 * shipped singleton (variant seq, full) -> points/cells/bbox.
 * Webview reference: all cube fixtures display as a 12-triangle cube.
 */
import { getMeshio, convertToStlBoundary } from "../../../src/meshioService";
import { parseStl } from "../../../src/stlParser";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 220);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const formats = m.availableFormats();
  out({ formatsKeys: Object.keys(formats ?? {}), formatsHead: JSON.stringify(formats).slice(0, 400) });
  // Unit metadata probe for the inch 3MF (raw dims were [1,1,1]).
  try {
    const m2: any = m;
    const stagedPath = "/u.3mf";
    m2.FS.writeFile(stagedPath, new Uint8Array(fs.readFileSync("examples/3MF/cube-inch.3mf")));
    const mesh: any = m2.readMesh(stagedPath, "3mf");
    out({ unitProbe: { keys: Object.keys(mesh), info: mesh.info ?? null, metadata: mesh.metadata ?? null, field_data: mesh.field_data ?? null, propertySets: mesh.propertySets ?? null } });
    try { m2.FS.unlink(stagedPath); } catch { /* ignore */ }
  } catch (e) { out({ unitProbe: { error: trunc(e) } }); }
  const candidates: Array<[string, string]> = [
    ["3MF/cube.3mf", "examples/3MF/cube.3mf"],
    ["3MF/cube-inch.3mf", "examples/3MF/cube-inch.3mf"],
    ["Collada/cube.dae", "examples/Collada/cube.dae"],
    ["Collada/cube-metre.dae", "examples/Collada/cube-metre.dae"],
    ["AMF/cube.amf", "examples/AMF/cube.amf"],
    ["USD/cube.usda", "examples/USD/cube.usda"],
    ["USD/cube.usdz", "examples/USD/cube.usdz"],
    ["VRML/cube.wrl", "examples/VRML/cube.wrl"],
    ["FBX/cube.fbx", "examples/FBX/cube.fbx"],
    ["FBX/cube-cm.fbx", "examples/FBX/cube-cm.fbx"],
  ];
  for (const [label, path] of candidates) {
    const bytes = fs.readFileSync(path);
    const fmt = path.split(".").pop();
    try {
      const stl = await convertToStlBoundary(bytes, fmt);
      const soup = parseStl(stl);
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let k = 0; k < soup.length; k += 3) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], soup[k + i]); mx[i] = Math.max(mx[i], soup[k + i]); }
      out({ [label]: { ok: true, triangles: soup.length / 9, dims: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] } });
    } catch (e) {
      out({ [label]: { ok: false, error: trunc(e) } });
    }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
