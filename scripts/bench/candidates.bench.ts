/** TS-only baselines for every remaining 6.5 candidate (decides what is worth a Rust port). */
import * as THREE from "three";
import { torusSoup, plyAscii, plyBinary, objText, glb, time } from "./fixtures";
import { weldTriangleSoup } from "../../src/meshComponents";
import { parsePly } from "../../src/plyParser";
import { parseObj } from "../../src/objParser";
import { parseGltf } from "../../src/gltfParser";
import { analyzePrintability } from "../../src/printability";
import { analyzeDraft } from "../../src/draftAnalysis";
import { growRegion } from "../../src/meshRegionGrow";
import { planFacetMerge } from "../../src/meshFacetMerge";
import { silhouetteEdges, buildEdgeAdjacency } from "../../src/silhouetteEdges";
import { hiddenLineDrawing } from "../../src/hiddenLineRemoval";
import { writeMdpa, type MdpaMesh } from "../../src/mdpaWriter";
import { segmentCoplanarFacets } from "../../src/webview/meshFacets";
import { buildTriangleGrid, castRay } from "../../src/triangleRay";

const welded = weldTriangleSoup(torusSoup(1000, 500));
console.log(`triangles: ${welded.indices.length / 3}, vertices: ${welded.positions.length / 3}`);

time("parsePly ascii", () => parsePly(plyAscii(welded.positions, welded.indices)), 1);
const pa = plyAscii(welded.positions, welded.indices);
time("  (parse only) parsePly ascii", () => parsePly(pa), 1);
const pb = plyBinary(welded.positions, welded.indices);
time("parsePly binary", () => parsePly(pb), 3);
const ob = objText(welded.positions, welded.indices);
time("parseObj", () => parseObj(ob), 1);
const gl = glb(welded.positions, welded.indices);
time("parseGltf (uncompressed glb)", () => parseGltf(gl), 3);

time("analyzePrintability", () => analyzePrintability(welded), 3);
time("analyzeDraft", () => analyzeDraft(welded), 1);
time("growRegion (whole torus, flat gate)", () => growRegion(welded.positions, welded.indices, 0, { angleDeg: 89, maxTriangles: 2_000_000 }), 3);
const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
time("planFacetMerge", () => planFacetMerge(welded, all, 5, 0.01), 1);
time("buildEdgeAdjacency", () => buildEdgeAdjacency(welded.indices), 3);
time("silhouetteEdges", () => silhouetteEdges(welded.positions, welded.indices, [0, 0, 1]), 1);

const small = weldTriangleSoup(torusSoup(400, 200)); // 160k triangles
const basis = { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1] } as const;
time("hiddenLineDrawing (160k tris)", () => hiddenLineDrawing({ positions: small.positions, indices: small.indices }, basis as never), 1);

// mdpaWriter: a structured tet grid of ~600k tets.
{
  const n = 20, nodes: MdpaMesh["nodes"] = [], volumeCells: MdpaMesh["volumeCells"] = [];
  const id = (i: number, j: number, k: number) => 1 + i + (n + 1) * (j + (n + 1) * k);
  for (let k = 0; k <= n; k++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) nodes.push({ tag: id(i, j, k), x: i * 0.1, y: j * 0.1, z: k * 0.1 });
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = [id(i, j, k), id(i + 1, j, k), id(i + 1, j + 1, k), id(i, j + 1, k), id(i, j, k + 1), id(i + 1, j, k + 1), id(i + 1, j + 1, k + 1), id(i, j + 1, k + 1)];
    for (const t of [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]]) volumeCells.push({ kind: "tet4", nodeTags: t.map((x) => c[x]) });
  }
  const mesh: MdpaMesh = { nodes, volumeCells, surfaceCells: [], groups: [] };
  console.log(`mdpa tets: ${volumeCells.length}`);
  time("writeMdpa", () => writeMdpa(mesh, "elements"), 1);
}

// Webview facet segmentation over a THREE geometry.
{
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(small.positions, 3));
  g.setIndex(new THREE.BufferAttribute(small.indices, 1));
  time("webview segmentCoplanarFacets (160k tris)", () => segmentCoplanarFacets(g), 1);
}

const grid = buildTriangleGrid(welded.positions, welded.indices);
time("castRay x 20k", () => { for (let i = 0; i < 20000; i++) castRay(grid, [10 + Math.cos(i), Math.sin(i), 0], [1, 0, 0]); }, 3);
