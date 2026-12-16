#!/usr/bin/env node
/**
 * TS-vs-Rust/WASM probe runner (the Rust/WASM core). Bundles one TypeScript bench
 * entry under `scripts/bench/` with esbuild into `out/bench/` and runs it with
 * `--expose-gc`, so the entry imports the real `src/` modules (and, through
 * `src/cadCoreWasm.ts`, the committed `src/wasm/cad-core/` build). Not part of
 * `npm test`; numbers go into AGENTS.md's Rust/WASM core section.
 *
 *   node scripts/bench/run.mjs <entry>   # e.g. weld, stl, topology, deviation
 */
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const name = process.argv[2];
if (!name) {
  console.error("usage: node scripts/bench/run.mjs <entry> [args...]");
  process.exit(2);
}
const outfile = path.join(root, "out", "bench", `${name}.cjs`);
await esbuild.build({
  entryPoints: [path.join(here, `${name}.bench.ts`)],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile,
  logLevel: "warning",
  // src/cadCoreWasm.ts finds the committed glue from out/bench/ (../../src/wasm/cad-core/).
});
const res = spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=8192", outfile, ...process.argv.slice(3)], { stdio: "inherit" });
process.exit(res.status ?? 1);
