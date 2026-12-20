/**
 * TS-only baselines for the second-expansion candidates that were NOT ported
 * (skip numbers in AGENTS.md's Rust/WASM core section): `volumeOfTriangles`
 * (~11 ms vs 8 ms WASM, 1.3-1.4x), `triangleFactColumnsTs` (~40 ms vs 28 ms
 * WASM, 1.4x; the 57 MB output copy dominates), `buildPreviewPage` (~9 ms at
 * the 200k cap), `deviationPly` (~330 ms at 300k triangles; returns a JS
 * string whose decode/copy dominates a byte writer), and the full
 * `analyzePrintability`/`analyzeDraft` orchestrators (their typed-array TS
 * layouts and per-triangle/face loops are still TS; `wasm.bench.ts` prints
 * their dispatching times). `npm run bench:wasm -- expanded`.
 */
import { torusSoup, time } from "./fixtures";
import { weldTriangleSoup, volumeOfTriangles } from "../../src/meshComponents";
import { triangleFactColumnsTs } from "../../src/printability";
import { buildPreviewPage } from "../../src/mcpAppPreview";
import { deviationPly } from "../../src/meshDeviation";

const soup = torusSoup(1000, 500); // 1,000,000 triangles
const welded = weldTriangleSoup(soup);
const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
console.log(`triangles: ${all.length}`);

time("volumeOfTriangles TS (1M)", () => volumeOfTriangles(welded.positions, welded.indices, all), 3);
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
  const n = 300_000;
  const idx = welded.indices.subarray(0, n * 3);
  const corners = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const v = idx[t * 3 + k] * 3;
    corners[t * 9 + k * 3] = welded.positions[v];
    corners[t * 9 + k * 3 + 1] = welded.positions[v + 1];
    corners[t * 9 + k * 3 + 2] = welded.positions[v + 2];
  }
  const dist = new Float32Array(n * 3).map((_, i) => (i % 1000) / 1000);
  const mesh = { positions: corners, indices: Array.from({ length: n * 3 }, (_, i) => i) };
  time("deviationPly (TS, 300k)", () => deviationPly(mesh, dist).length, 1);
}
