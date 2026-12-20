/**
 * TS vs Rust/WASM probe for every admitted `cad-core` kernel (the Rust/WASM core):
 * ~1M-triangle torus, median of 3 (1 run for the slow text paths), and an
 * equality check on every result. `npm run bench:wasm -- wasm`.
 */
import { torusSoup, binaryStl, asciiStl, time, ratio } from "./fixtures";
import { loadCadCore } from "../../src/cadCoreWasm";
import { parseStlTs, scaleStlBytesTs, scaleStlBytesWasm } from "../../src/stlParser";
import { weldTriangleSoupTs, weldTriangleSoupWasm, connectedComponentsTs, connectedComponentsWasm, boundsOfTrianglesTs, boundsOfTrianglesWasm, areaOfTrianglesTs, areaOfTrianglesWasm, weldedMeshToStlBytesTs, weldedMeshToStlBytesWasm } from "../../src/meshComponents";
import { analyzeMeshTopologyTs, analyzeMeshTopologyWasm } from "../../src/meshTopology";
import { measureDeviationTs, measureDeviationWasm, sampleSurfaceTs, sampleSurfaceWasm } from "../../src/meshDeviation";
import { analyzePrintability } from "../../src/printability";
import { triangleMassPropertiesTs, triangleMassPropertiesWasm, indexedTriangleMassPropertiesTs, indexedTriangleMassPropertiesWasm } from "../../src/triangleMassProperties";
import { crossedTetFacesTs, crossedTetFacesWasm } from "../../src/crinkleCut";
import { clipTrianglesToPlaneTs, clipTrianglesToPlaneWasm } from "../../src/drawingSection";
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
import { segmentFacetsTs, segmentFacetsWasm, planFacetMergeTs, planFacetMergeWasm, triangleNormals as facetNormals } from "../../src/meshFacetMerge";
import { buildTriangleGridTs, castRayTs } from "../../src/triangleRay";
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

// --- second expansion: mass properties, indexed stats, crinkle cut, section clip ---
{
  const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
  const b1 = time("boundsOfTriangles TS", () => boundsOfTrianglesTs(welded.positions, welded.indices, all));
  const b2 = time("boundsOfTriangles WASM", () => boundsOfTrianglesWasm(mod, welded.positions, welded.indices, all));
  check("bounds", b1.value, b2.value);
  ratio("boundsOfTriangles", b1.ms, b2.ms);
  const ar1 = time("areaOfTriangles TS", () => areaOfTrianglesTs(welded.positions, welded.indices, all));
  const ar2 = time("areaOfTriangles WASM", () => areaOfTrianglesWasm(mod, welded.positions, welded.indices, all));
  check("area", ar1.value, ar2.value);
  ratio("areaOfTriangles", ar1.ms, ar2.ms);

  const m1 = time("triangleMassProperties TS", () => triangleMassPropertiesTs(soup), 1);
  const m2 = time("triangleMassProperties WASM", () => triangleMassPropertiesWasm(mod, soup));
  check("mass", m1.value, m2.value);
  ratio("triangleMassProperties", m1.ms, m2.ms);
  const im1 = time("indexedTriangleMassProperties TS", () => indexedTriangleMassPropertiesTs(welded.positions, welded.indices, undefined), 1);
  const im2 = time("indexedTriangleMassProperties WASM", () => indexedTriangleMassPropertiesWasm(mod, welded.positions, welded.indices, undefined));
  check("indexed mass", im1.value, im2.value);
  ratio("indexedTriangleMassProperties", im1.ms, im2.ms);

  const n = 40;
  const positions = new Float32Array((n + 1) * (n + 1) * (n + 1) * 3);
  let o = 0;
  for (let k = 0; k <= n; k++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    positions[o++] = i * 0.1; positions[o++] = j * 0.1; positions[o++] = k * 0.1;
  }
  const id = (i: number, j: number, k: number) => i + (n + 1) * (j + (n + 1) * k);
  const tets = new Uint32Array(n * n * n * 6 * 4);
  let t = 0;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = [id(i,j,k), id(i+1,j,k), id(i+1,j+1,k), id(i,j+1,k), id(i,j,k+1), id(i+1,j,k+1), id(i+1,j+1,k+1), id(i,j+1,k+1)];
    for (const tet of [[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]]) for (const v of tet) tets[t++] = c[v];
  }
  const q = new Float32Array(tets.length / 4).map((_, i) => (i % 97) / 97);
  const cr1 = time("crossedTetFaces TS", () => crossedTetFacesTs(positions, tets, q, [2, 2, 0.2], [0.001, 0.001, 1]));
  const cr2 = time("crossedTetFaces WASM", () => crossedTetFacesWasm(mod, positions, tets, q, [2, 2, 0.2], [0.001, 0.001, 1]));
  check("crinkle", cr1.value, cr2.value);
  ratio("crossedTetFaces", cr1.ms, cr2.ms);

  const face = new Uint32Array(welded.indices.length / 3);
  for (let i = 0; i < face.length; i++) face[i] = i;
  const plane = { origin: [0, 0, 0] as [number, number, number], normal: [0.2, 0.3, 1] as [number, number, number] };
  const cl1 = time("clipTrianglesToPlane TS", () => clipTrianglesToPlaneTs(welded.positions, welded.indices, face, plane), 1);
  const cl2 = time("clipTrianglesToPlane WASM", () => clipTrianglesToPlaneWasm(mod, welded.positions, welded.indices, face, plane));
  check("clip", cl1.value, cl2.value);
  ratio("clipTrianglesToPlane", cl1.ms, cl2.ms);
}

// --- second expansion, wave two: serializers, facet merge, ray grid, sampler ---
{
  const st1 = time("weldedMeshToStlBytes TS", () => weldedMeshToStlBytesTs(welded), 1);
  const st2 = time("weldedMeshToStlBytes WASM", () => weldedMeshToStlBytesWasm(mod, welded), 1);
  check("weldedMeshToStlBytes", Buffer.from(st1.value), Buffer.from(st2.value));
  ratio("weldedMeshToStlBytes", st1.ms, st2.ms);

  const n = 300_000;
  const subSoup = soup.subarray(0, n * 9);
  const binBytes = (() => {
    const buf = new Uint8Array(84 + n * 50);
    const view = new DataView(buf.buffer);
    view.setUint32(80, n, true);
    let off = 84;
    for (let t = 0; t < n; t++) {
      off += 12;
      for (let k = 0; k < 9; k++) { view.setFloat32(off, subSoup[t * 9 + k], true); off += 4; }
      off += 2;
    }
    return buf;
  })();
  const parsedSoup = parseStlTs(binBytes);
  const sc1 = time("scaleStlBytes TS (300k)", () => scaleStlBytesTs(binBytes, 0.5), 1);
  const sc2 = time("scaleStlBytes WASM (300k)", () => scaleStlBytesWasm(mod, parsedSoup, 0.5));
  check("scaleStlBytes", Buffer.from(sc1.value), Buffer.from(sc2.value));
  ratio("scaleStlBytes", sc1.ms, sc2.ms);

  const subMesh = { positions: welded.positions, indices: welded.indices.subarray(0, n * 3) };
  const subAll = Array.from({ length: n }, (_, i) => i);
  const pm1 = time("planFacetMerge TS (300k)", () => planFacetMergeTs(subMesh, subAll, 1, 0.01), 1);
  const pm2 = time("planFacetMerge WASM (300k)", () => planFacetMergeWasm(mod, subMesh, subAll, 1, 0.01));
  check("planFacetMerge", pm1.value, pm2.value);
  ratio("planFacetMerge", pm1.ms, pm2.ms);

  const sm1 = time("sampleSurface TS (20k samples)", () => sampleSurfaceTs(welded, 20_000), 1);
  const sm2 = time("sampleSurface WASM (20k samples)", () => sampleSurfaceWasm(mod, welded, 20_000));
  check("sampleSurface", sm1.value, sm2.value);
  ratio("sampleSurface", sm1.ms, sm2.ms);

  const gridTs = time("buildTriangleGrid TS", () => buildTriangleGridTs(welded.positions, welded.indices), 1);
  const gridWasm = time("buildTriangleGrid WASM", () => new mod.WasmRayGrid!(welded.positions, welded.indices), 3);
  const handle = gridWasm.value;
  check("triangleRay fields", [[...handle.min()], [...handle.cell()], [...handle.dims()]], [[...gridTs.value.min], [...gridTs.value.cell], [...gridTs.value.dims]]);
  const origins = Array.from({ length: 2000 }, (_, i) => [10 + Math.cos(i) * 0.3, Math.sin(i) * 0.3, 0]);
  const dirs = Array.from({ length: 2000 }, (_, i) => [Math.cos(i * 0.1), Math.sin(i * 0.1), 0.5]);
  const rayTs = time("castRay TS x2k", () => origins.map((o, i) => castRayTs(gridTs.value, o, dirs[i])), 1);
  const rayWasm = time("castRay WASM x2k", () => origins.map((o, i) => {
    const t = handle.castRay(o[0], o[1], o[2], dirs[i][0], dirs[i][1], dirs[i][2]);
    return Number.isNaN(t) ? null : t;
  }), 3);
  check("castRay", rayTs.value, rayWasm.value);
  ratio("buildTriangleGrid", gridTs.ms, gridWasm.ms);
  ratio("castRay", rayTs.ms, rayWasm.ms);
  handle.free();
}
