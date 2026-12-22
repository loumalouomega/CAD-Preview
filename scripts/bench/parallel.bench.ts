/**
 * How much time the pure analyses that COULD be split over threads take on a
 * 100k-triangle mesh (`npm run bench:wasm -- parallel`): the upper limit of what
 * a compute pool could save. Kernel-side numbers (batch, sweep, sheets) come
 * from a real kernel worker, not from here.
 */
import { torusSoup, median } from "./fixtures";
import { loadCadCore } from "../../src/cadCoreWasm";
import { weldTriangleSoup } from "../../src/meshComponents";
import { measureDeviation } from "../../src/meshDeviation";
import { analyzePrintability } from "../../src/printability";
import { analyzeDraft } from "../../src/draftAnalysis";

loadCadCore();
function bench(label: string, fn: () => unknown, runs = 5): void {
  const xs: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    xs.push(performance.now() - t0);
  }
  console.log(`${label.padEnd(44)} ${median(xs).toFixed(1).padStart(9)} ms`);
}
const mesh = weldTriangleSoup(torusSoup(316, 158));
const moved = { positions: mesh.positions.map((v) => v * 1.001), indices: mesh.indices };
bench("deviation, 100k tris, 20k samples", () => measureDeviation(mesh, moved, { tolerance: 0.1 }));
bench("deviation, 100k tris, 200k samples", () => measureDeviation(mesh, moved, { tolerance: 0.1, samples: 200_000, perCorner: true }));
bench("printability, default options", () => analyzePrintability(mesh, {}));
bench("draft, default options", () => analyzeDraft(mesh, {}));
