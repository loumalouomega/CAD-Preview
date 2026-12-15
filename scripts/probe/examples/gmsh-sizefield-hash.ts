/** Debug: readSizeFieldSamples output vs smoke-side reconstruction (hash equality). */
import * as fs from "fs";
import { createHash } from "node:crypto";
import { readSizeFieldSamples } from "../../../src/meshioService";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const pts: number[][] = [];
  const sizes: number[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        pts.push([x, y, z]);
        sizes.push(Math.hypot(x + 1.5, y + 2, z + 2.5) < 2.5 ? 0.35 : 2.0);
      }
  const vtk = [
    "# vtk DataFile Version 3.0", "size map", "ASCII", "DATASET UNSTRUCTURED_GRID",
    `POINTS ${pts.length} float`, ...pts.map((p) => p.join(" ")),
    "CELLS 0 0", `POINT_DATA ${pts.length}`, "SCALARS targetSize float 1", "LOOKUP_TABLE default",
    ...sizes.map(String), "",
  ].join("\n");
  fs.writeFileSync("/tmp/opencode/sizemap-dbg.vtk", vtk);
  const bytes = fs.readFileSync("/tmp/opencode/sizemap-dbg.vtk");
  const r = await readSizeFieldSamples(bytes, "vtk", undefined, "sizemap-dbg.vtk", []);
  const expected = pts.map((point, i) => ({ point, size: sizes[i] }));
  const h1 = createHash("sha256").update(JSON.stringify(r.samples)).digest("hex");
  const h2 = createHash("sha256").update(JSON.stringify(expected)).digest("hex");
  let firstDiff = -1;
  for (let i = 0; i < Math.min(r.samples.length, expected.length); i++) {
    if (JSON.stringify(r.samples[i]) !== JSON.stringify(expected[i])) { firstDiff = i; break; }
  }
  console.error(JSON.stringify({
    field: r.fieldName, total: r.totalPoints, got: r.samples.length,
    hWorker: h1, hSmoke: h2, firstDiff,
    gotSample: firstDiff >= 0 ? r.samples[firstDiff] : null,
    expSample: firstDiff >= 0 ? expected[firstDiff] : null,
  }));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
