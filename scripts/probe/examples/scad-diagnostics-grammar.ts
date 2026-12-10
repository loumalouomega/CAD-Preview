/** Roadmap 1.1 `openscad-diagnostics-grammar`: re-capture the bundled OpenSCAD
 * WASM's real stderr grammar — the lines `parseScadStderr` must parse.
 * Run: npm run probe -- scripts/probe/examples/scad-diagnostics-grammar.ts --run
 * Prints one JSON object per source. The `src/scadService.test.ts` case
 * "parses the live bundled-WASM grammar" pins these exact lines; the
 * `test:integration` case "a .scad model's engine diagnostics reach the host
 * with file and line" proves they reach the host status line end to end. */
import * as fs from "fs";
import { createRequire } from "module";
console.log = console.error.bind(console);
async function main() {
  const req = createRequire(process.cwd() + "/package.json");
  const mod: any = req("@loumalouomega/openscad-wasm");
  const wasmBinary = fs.readFileSync("node_modules/@loumalouomega/openscad-wasm/dist/openscad-core.wasm");
  const cases: Array<[string, string]> = [
    ["echo-warn", 'echo("mark-echo-42", 1 + 2);\nunknown_module_xyz();\ncube([10, 10, 10]);\n'],
    ["syntax", "cube([10,10,10]\n"],
  ];
  for (const [name, scad] of cases) {
    try {
      const r = await mod.render(scad, { format: "csg", backend: "manifold", wasmBinary });
      const out = typeof r.output === "string" ? r.output : Buffer.from(r.output ?? "").toString("utf8");
      console.error(JSON.stringify({ name, ok: true, outLen: out.length, stderr: (r.stderr ?? []).map(String) }));
    } catch (e: any) {
      console.error(JSON.stringify({ name, ok: false, error: String(e?.message ?? e), stderr: (e?.stderr ?? []).map(String) }));
    }
  }
}
main();
