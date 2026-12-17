/**
 * TS vs Rust/WASM probe for every admitted `cad-core` kernel (the Rust/WASM core):
 * ~1M-triangle torus, median of 3 (1 run for the slow text paths), and an
 * equality check on every result. `npm run bench:wasm -- wasm`.
 */
import { torusSoup, binaryStl, asciiStl, time, ratio } from "./fixtures";
import { loadCadCore } from "../../src/cadCoreWasm";
import { parseStlTs } from "../../src/stlParser";
import { weldTriangleSoupTs, weldTriangleSoupWasm, connectedComponentsTs, connectedComponentsWasm } from "../../src/meshComponents";
import { analyzeMeshTopologyTs, analyzeMeshTopologyWasm } from "../../src/meshTopology";
import { measureDeviationTs, measureDeviationWasm } from "../../src/meshDeviation";
import { analyzePrintability } from "../../src/printability";
import { isDeepStrictEqual } from "node:util";

const mod = loadCadCore();
if (!mod) throw new Error("cad-core is not built: npm run build:cad-wasm");
const check = (label: string, a: unknown, b: unknown) => {
  if (!isDeepStrictEqual(a, b)) throw new Error(`${label}: TS and WASM differ`);
};

const soup = torusSoup(1000, 500);
console.log(`triangles: ${soup.length / 9}`);
const bin = binaryStl(soup);
void bin;
const asc = asciiStl(soup);
const a1 = time("parseStl ascii TS", () => parseStlTs(asc), 1);
const a2 = time("parseStl ascii WASM", () => mod.parseStlAscii!(asc), 3);
check("parseStl", a1.value, a2.value);
ratio("parseStl ascii", a1.ms, a2.ms);

const w1 = time("weldTriangleSoup TS", () => weldTriangleSoupTs(soup));
const w2 = time("weldTriangleSoup WASM", () => weldTriangleSoupWasm(mod, soup));
check("weld", w1.value, w2.value);
ratio("weld", w1.ms, w2.ms);
const welded = w1.value;

const c1 = time("connectedComponents TS (packed key)", () => connectedComponentsTs(welded.indices));
const c2 = time("connectedComponents WASM", () => connectedComponentsWasm(mod, welded.indices));
check("components", c1.value, c2.value);
ratio("connectedComponents", c1.ms, c2.ms);

const tris = c1.value[0];
const t1 = time("analyzeMeshTopology TS (packed key)", () => analyzeMeshTopologyTs(welded.positions, welded.indices, tris));
const t2 = time("analyzeMeshTopology WASM", () => analyzeMeshTopologyWasm(mod, welded.positions, welded.indices, tris));
check("topology", t1.value, t2.value);
ratio("analyzeMeshTopology", t1.ms, t2.ms);

const other = weldTriangleSoupTs(torusSoup(500, 250, 10, 3, 0.01));
for (const perCorner of [false, true]) {
  const opts = { tolerance: 0.01, perCorner };
  const d1 = time(`measureDeviation TS perCorner=${perCorner}`, () => measureDeviationTs(welded, other, opts), 1);
  const d2 = time(`measureDeviation WASM perCorner=${perCorner}`, () => measureDeviationWasm(mod, welded, other, opts), 3);
  check("deviation", d1.value, d2.value);
  ratio("measureDeviation", d1.ms, d2.ms);
}

time("analyzePrintability (dispatching)", () => analyzePrintability(welded), 1);

// --- edge walks (phase 2) ---
import { analyzeDraft } from "../../src/draftAnalysis";
import { growRegionTs, growRegionWasm } from "../../src/meshRegionGrow";
import { segmentFacetsTs, segmentFacetsWasm, triangleNormals as facetNormals } from "../../src/meshFacetMerge";
import { silhouetteEdgesTs, silhouetteEdgesWasm } from "../../src/silhouetteEdges";
{
  const cosTol = Math.cos((89 * Math.PI) / 180);
  const g1 = time("growRegion TS", () => growRegionTs(welded.positions, welded.indices, 0, cosTol, 2_000_000));
  const g2 = time("growRegion WASM", () => growRegionWasm(mod, welded.positions, welded.indices, 0, cosTol, 2_000_000));
  check("growRegion", g1.value, g2.value);
  ratio("growRegion", g1.ms, g2.ms);
  const s1 = time("silhouetteEdges TS", () => silhouetteEdgesTs(welded.positions, welded.indices, [0.3, 0.5, 0.8]));
  const s2 = time("silhouetteEdges WASM", () => silhouetteEdgesWasm(mod, welded.positions, welded.indices, [0.3, 0.5, 0.8]));
  check("silhouette", s1.value, s2.value);
  ratio("silhouetteEdges", s1.ms, s2.ms);
  const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
  const f1 = time("segmentFacets TS", () => segmentFacetsTs(welded, all, facetNormals(welded, all), 5), 1);
  const f2 = time("segmentFacets WASM", () => segmentFacetsWasm(mod, welded, all, 5));
  check("segmentFacets", f1.value, f2.value);
  ratio("segmentFacets", f1.ms, f2.ms);
  time("analyzeDraft (dispatching)", () => analyzeDraft(welded), 1);
}
