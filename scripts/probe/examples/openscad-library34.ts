/**
 * Roadmap 3.4 probe: OpenSCAD library staging (BOSL2 through the bundled WASM).
 *
 * Requires a BOSL2 checkout whose parent is in BOSL2_PARENT (default /tmp, so
 * `/tmp/BOSL2/std.scad` is the library root). Facts go to stderr JSON; exit 0
 * means the probe ran (the 3D spur_gear abort is a recorded fact, not a crash).
 *
 * Run: npm run probe -- scripts/probe/examples/openscad-library34.ts --run
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));

async function main(): Promise<void> {
  const { convertScadViaWasm } = await import("../../../src/scadWasmService.js");
  const parent = process.env.BOSL2_PARENT || "/tmp";
  try {
    await fs.stat(path.join(parent, "BOSL2", "std.scad"));
  } catch {
    out({ skipped: true, reason: `no BOSL2 checkout under ${parent}/BOSL2` });
    return;
  }
  const dir = await fs.mkdtemp(path.join("/tmp", "cad-probe-bosl2-"));
  try {
    const cases: Array<[string, string]> = [
      ["std", "include <BOSL2/std.scad>\ncube(1);\n"],
      ["std+gears+cube", "include <BOSL2/std.scad>\ninclude <BOSL2/gears.scad>\ncube(1);\n"],
      ["spur_gear2d", "include <BOSL2/std.scad>\ninclude <BOSL2/gears.scad>\nspur_gear2d(mod=1, teeth=8);\n"],
      ["spur_gear3d", "include <BOSL2/std.scad>\ninclude <BOSL2/gears.scad>\nspur_gear(mod=5, teeth=12, thickness=5);\n"],
    ];
    for (const [name, text] of cases) {
      const model = path.join(dir, `${name}.scad`);
      await fs.writeFile(model, text);
      const t0 = Date.now();
      try {
        const r = await convertScadViaWasm(process.cwd(), model, { libraryPaths: [parent] });
        let bytes = 0;
        for (const dep of r.dependencies) bytes += (await fs.stat(dep)).size;
        out({ name, ok: true, ms: Date.now() - t0, files: r.dependencies.length, bytes, csgBytes: r.csgBytes.byteLength, warnings: r.warnings.slice(0, 2) });
      } catch (err) {
        out({ name, ok: false, ms: Date.now() - t0, error: String((err as Error)?.message ?? err).slice(0, 200) });
      }
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (err) => { console.error("fatal", err); process.exit(1); });
