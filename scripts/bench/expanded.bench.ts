/**
 * TS-only baselines for the second Rust/WASM core expansion candidates that
 * were NOT ported (skip numbers in AGENTS.md's Rust/WASM core section):
 * `volumeOfTriangles` (~11 ms vs 8 ms WASM, 1.3x), `triangleFactColumnsTs`
 * (~40 ms vs 28 ms WASM, 1.4x; the 57 MB output copy dominates), signed
 * volume (~12 ms vs 8 ms WASM, 1.5x), `sampleSurface` at 20k samples (~30 ms,
 * tied to the 1M-triangle area scan), `buildPreviewPage` (~9 ms at the 200k
 * cap) and the `triangleRay` grid build / ray cast (~84 ms / ~35 ms for 20k
 * rays, previously skipped). `npm run bench:wasm -- expanded`.
 */
import { torusSoup, time } from "./fixtures";
import { weldTriangleSoup, areaOfTriangles, volumeOfTriangles } from "../../src/meshComponents";
import { sampleSurface } from "../../src/meshDeviation";
import { triangleFactColumnsTs } from "../../src/printability";
import { buildPreviewPage } from "../../src/mcpAppPreview";
import { buildTriangleGrid, castRay } from "../../src/triangleRay";

const soup = torusSoup(1000, 500); // 1,000,000 triangles
const welded = weldTriangleSoup(soup);
const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
console.log(`triangles: ${all.length}`);

time("areaOfTriangles (dispatches on 1M)", () => areaOfTriangles(welded.positions, welded.indices, all), 1);
time("volumeOfTriangles TS", () => volumeOfTriangles(welded.positions, welded.indices, all), 3);

sampleSurface(welded, 20_000);
time("sampleSurface 20k (TS)", () => sampleSurface(welded, 20_000), 1);

{
  const flip = new Uint8Array(all.length);
  time("triangleFactColumnsTs (TS, 1M)", () => triangleFactColumnsTs(welded, flip), 1);
}

{
  const small = weldTriangleSoup(torusSoup(400, 250));
  const idx = small.indices.subarray(0, Math.min(small.indices.length, 200_000 * 3));
  let maxV = 0;
  for (let i = 0; i < idx.length; i++) if (idx[i] > maxV) maxV = idx[i];
  const positions = small.positions.subarray(0, (maxV + 1) * 3);
  time("buildPreviewPage (TS, 200k tris)", () => buildPreviewPage({ positions, indices: idx }, { maxPageBytes: 5_000_000 }), 1);
}

{
  time("buildTriangleGrid (triangleRay, TS)", () => buildTriangleGrid(welded.positions, welded.indices), 1);
  const grid = buildTriangleGrid(welded.positions, welded.indices);
  time("castRay x 20k (triangleRay, TS)", () => { for (let i = 0; i < 20000; i++) castRay(grid, [10 + Math.cos(i), Math.sin(i), 0], [1, 0, 0]); }, 3);
}
