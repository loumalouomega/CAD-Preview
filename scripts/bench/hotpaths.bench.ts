/**
 * Raw `cad-core` kernel times (no TS marshalling around them) for the inputs
 * `wasm.bench.ts` does not cover: vertex orders without locality, a high-valence
 * fan, far-apart deviation surfaces, fine section cuts and hidden lines at
 * drawing sizes. `npm run bench:wasm -- hotpaths [filter]`; run it before and
 * after a kernel change on the same machine.
 */
import { torusSoup, median } from "./fixtures";
import { loadCadCore, type CadCoreModule } from "../../src/cadCoreWasm";
import { weldTriangleSoup } from "../../src/meshComponents";
import { triangleNormals } from "../../src/silhouetteEdges";
import { fitArcsInChain } from "../../src/dxfArcFit";
import { segmentsToPolylines } from "../../src/svgSilhouette";
import { hiddenLineDrawingTs, hiddenLineDrawingWasm } from "../../src/hiddenLineRemoval";
import { measureDeviationTs, measureDeviationWasm } from "../../src/meshDeviation";

const mod = loadCadCore() as Required<CadCoreModule>;
if (!mod) throw new Error("cad-core is not built: npm run build:cad-wasm");
const filter = process.argv[2] ?? "";
type Freeable = { free?: () => void } | undefined;
function bench(label: string, fn: () => unknown, runs = 7): void {
  if (!label.includes(filter)) return;
  const xs: number[] = [];
  for (let i = 0; i < runs; i++) {
    (globalThis as { gc?: () => void }).gc?.();
    const t0 = performance.now();
    const v = fn() as Freeable;
    xs.push(performance.now() - t0);
    v?.free?.();
  }
  console.log(`${label.padEnd(44)} ${median(xs).toFixed(2).padStart(9)} ms`);
}

/** Renumber vertices and reorder triangles pseudo-randomly: the edge keys lose all locality. */
function shuffled(m: { positions: Float32Array; indices: Uint32Array }) {
  let s = 12345;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  const perm = (n: number) => {
    const p = Uint32Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
    return p;
  };
  const nv = m.positions.length / 3, nt = m.indices.length / 3;
  const pv = perm(nv), pt = perm(nt);
  const positions = new Float32Array(nv * 3), indices = new Uint32Array(nt * 3);
  for (let v = 0; v < nv; v++) for (let a = 0; a < 3; a++) positions[pv[v] * 3 + a] = m.positions[v * 3 + a];
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) indices[pt[t] * 3 + k] = pv[m.indices[t * 3 + k]];
  return { positions, indices };
}

/** `n` triangles round one hub vertex: valence `n`. */
function fan(n: number) {
  const positions = new Float32Array((n + 1) * 3), indices = new Uint32Array(n * 3);
  for (let i = 0; i < n; i++) {
    positions[(i + 1) * 3] = Math.cos((i / n) * 2 * Math.PI);
    positions[(i + 1) * 3 + 1] = Math.sin((i / n) * 2 * Math.PI);
    indices.set([0, i + 1, ((i + 1) % n) + 1], i * 3);
  }
  return { positions, indices };
}

const soup = torusSoup(1000, 500);
const ordered = weldTriangleSoup(soup);
const allTris = Uint32Array.from({ length: ordered.indices.length / 3 }, (_, i) => i);
bench("weldSoup", () => mod.weldSoup(soup, 1e6));
for (const [name, m] of [["ordered", ordered], ["shuffled", shuffled(ordered)], ["fan 200k", fan(200_000)]] as const) {
  const tris = allTris.subarray(0, m.indices.length / 3);
  const normals = triangleNormals(m.positions, m.indices);
  const cos = Math.cos(Math.PI / 3);
  bench(`${name}: connectedComponents`, () => { const h = mod.connectedComponents(m.indices); h.order(); h.offsets(); return h; });
  bench(`${name}: topologyCounts`, () => { mod.topologyCounts(m.positions, m.indices, tris); });
  bench(`${name}: massPropertiesIndexed`, () => mod.massPropertiesIndexed(m.positions, m.indices, tris, true, 1e6));
  bench(`${name}: growRegion`, () => { const h = mod.growRegion(m.indices, normals, 0, cos, 1e9); h.triangles(); return h; });
  bench(`${name}: silhouetteEdges`, () => { mod.silhouetteEdges(m.positions, m.indices, 0, 0, 1); });
  bench(`${name}: segmentFacets`, () => { const h = mod.segmentFacets(m.positions, m.indices, tris, cos); h.order(); h.offsets(); return h; });
  if (name !== "fan 200k") bench(`${name}: planFacetMerge`, () => mod.planFacetMerge(m.positions, m.indices, tris, Math.cos(Math.PI / 36), 0.01));
}

bench("clipTrianglesToPlane x=0", () => {
  const h = mod.clipTrianglesToPlane(ordered.positions, ordered.indices, new Uint32Array(0), false, 0, 0, 0, 1, 0, 0, false)!;
  h.positions(); h.indices(); h.triangleFace(); h.cutSegments();
  return h;
});
// A slab of thin strips crossing z=0: nearly every triangle is cut, so the cut-segment set dominates.
{
  const n = 150_000;
  const positions = new Float32Array(n * 9), indices = Uint32Array.from({ length: n * 3 }, (_, i) => i);
  for (let i = 0; i < n; i++) positions.set([(i % 500) / 8, Math.floor(i / 500) / 8, -1, (i % 500) / 8 + 0.1, Math.floor(i / 500) / 8, 1, (i % 500) / 8, Math.floor(i / 500) / 8 + 0.1, 1], i * 9);
  bench("clipTrianglesToPlane 150k cuts", () => mod.clipTrianglesToPlane(positions, indices, new Uint32Array(0), false, 0, 0, 0, 0, 0, 1, false));
}

bench("WasmRayGrid build", () => new mod.WasmRayGrid(ordered.positions, ordered.indices));
const p64 = new Float64Array(ordered.positions);
bench("WasmTriangleGrid build", () => new mod.WasmTriangleGrid(p64, ordered.indices, 2_000_000));
{
  const grid = new mod.WasmTriangleGrid(p64, ordered.indices, 2_000_000);
  const near = new Float64Array(p64.subarray(0, 60_000)).map((v) => v + 1e-3);
  const far = new Float64Array(p64.subarray(0, 600)).map((v) => v * 0.8);
  bench("nearestDistances 20k near", () => { grid.nearestDistances(near); });
  bench("nearestDistances 200 far", () => { grid.nearestDistances(far); });
  grid.free();
}
{
  const a = weldTriangleSoup(torusSoup(200, 100)), b = weldTriangleSoup(torusSoup(200, 100, 10, 2.5));
  bench("measureDeviation apart TS", () => { measureDeviationTs(a, b, { tolerance: 0.01 }); }, 3);
  bench("measureDeviation apart WASM", () => { measureDeviationWasm(mod, a, b, { tolerance: 0.01 }); }, 3);
  bench("measureDeviation 1M perCorner WASM", () => { measureDeviationWasm(mod, ordered, ordered, { tolerance: 0.01, perCorner: true }); }, 3);
}

{
  // Isometric view; "wireframe" draws every edge, so the occlusion test dominates.
  const s2 = Math.SQRT1_2, s3 = 1 / Math.sqrt(3), s6 = 1 / Math.sqrt(6);
  const basis = { right: [s2, -s2, 0], up: [-s6, -s6, 2 * s6], forward: [s3, s3, s3] } as const;
  for (const [n, m] of [[50, 50], [100, 100], [400, 200]] as const) {
    const mesh = weldTriangleSoup(torusSoup(n, m));
    for (const [name, options] of [["default", {}], ["wireframe", { creaseAngleDeg: 0 }]] as const) {
      const label = `hiddenLineDrawing ${2 * n * m} ${name}`;
      bench(`${label} TS`, () => { hiddenLineDrawingTs(mesh, basis, options); }, 3);
      bench(`${label} WASM`, () => { hiddenLineDrawingWasm(mod, mesh, basis, options); }, 3);
    }
  }
}

// TypeScript-only drawing loops: a chain grown from its head, and one long run of shallow arcs.
{
  const chain = Array.from({ length: 100_000 }, (_, i): [[number, number], [number, number]] => [[i, i % 7], [i + 1, (i + 1) % 7]]).reverse();
  bench("segmentsToPolylines 100k head-grown", () => { segmentsToPolylines(chain); }, 5);
  const points = Array.from({ length: 4000 }, (_, i): [number, number] => [1000 * Math.cos(i * 7.5e-4), 1000 * Math.sin(i * 7.5e-4) + (i % 400 === 0 ? 20 : 0)]);
  bench("fitArcsInChain 4k shallow", () => { fitArcsInChain({ points, closed: false }); }, 3);
}
