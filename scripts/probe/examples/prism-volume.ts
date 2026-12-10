/** Roadmap 4.11 probe — a volume behind the prism-layer shell.
 *
 * Hypothesis: the interior enclosed by the meshio++ `boundaryLayer` outer cap
 * can be tetrahedralized by Gmsh from that cap ALONE, keeping the cap triangles
 * fixed (zero hanging nodes), so wedges + tets merge into one conformal mesh
 * whose volume is the solid's, to 1e-6 relative.
 *
 * Route A: merge the cap as a discrete surface (MSH 4.1, dim 2 tag 1),
 *          addSurfaceLoop + addVolume, generate(3) — Gmsh's "mesh a volume from
 *          a surface mesh" workflow, surface mesh not remeshed.
 * Route B: the shipped mesh-source route (classifySurfaces + createGeometry) —
 *          control: it reparametrizes the surface and moves cap nodes.
 * Route C: mesh.createTopology(true, true) — control: no volume was meshed.
 *
 * Run: npm run probe -- scripts/probe/examples/prism-volume.ts --run
 * Facts are JSON on stderr. Exit 0 means the probe completed, not that a route passed.
 *
 * Facts that matter (round 1-3, 2026-12-10):
 *  - `reverse: true` grows INTO the solid (the default grows outward; the cap
 *    area went 94 -> 176.6 on block.stp with area grow).
 *  - The result has one wedge block + TWO closed triangle blocks; the base block
 *    is the input skin's own triangles, the cap is the other one.
 *  - Route A preserved the cap EXACTLY on block.stp: 252/252 triangles, same
 *    triangle set, 128/128 cap nodes at identical coordinates; all 252 boundary
 *    triangles were faces of the 319 tets, and the tets' signed volume was the
 *    cap's enclosed volume (22.939337489).
 *  - meshio++ massProperties(wedge block) = 37.06066251063629, the exact surface
 *    difference 60 - 22.939337489... — a 3-tet split of the same prisms gives
 *    37.037877 (0.06 % low): the linear prism's true volume is NOT the 3-tet
 *    split when the top triangle is rotated relative to the bottom. Use
 *    meshio++ massProperties for wedge volumes, never the 3-tet formula.
 */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 300);

type Block = { type: string; data: ArrayLike<number | bigint>; nodesPerCell?: number };
const counts = (cells: readonly Block[]): Record<string, number> => {
  const c: Record<string, number> = {};
  for (const b of cells) c[b.type] = (c[b.type] ?? 0) + Math.floor(b.data.length / (b.nodesPerCell ?? 1));
  return c;
};

const triKey = (x: number, y: number, z: number): string => `${Math.round(x * 1e9)},${Math.round(y * 1e9)},${Math.round(z * 1e9)}`;
const nodeKey = (pts: ArrayLike<number>, i: number): string => triKey(Number(pts[i * 3]), Number(pts[i * 3 + 1]), Number(pts[i * 3 + 2]));
const faceKey = (pts: ArrayLike<number>, ids: number[]): string => ids.map((i) => nodeKey(pts, i)).sort().join(" ");

function triArea(pts: ArrayLike<number>, data: ArrayLike<number | bigint>): number {
  const P = (i: number): number[] => [Number(pts[i * 3]), Number(pts[i * 3 + 1]), Number(pts[i * 3 + 2])];
  let total = 0;
  for (let i = 0; i + 2 < data.length; i += 3) {
    const [a, b, c] = [P(Number(data[i])), P(Number(data[i + 1])), P(Number(data[i + 2]))];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    total += Math.hypot(cr[0], cr[1], cr[2]) / 2;
  }
  return total;
}

function closure(pts: ArrayLike<number>, data: ArrayLike<number | bigint>): { edges: number; boundary: number; nonManifold: number } {
  const m = new Map<string, number>();
  for (let i = 0; i + 2 < data.length; i += 3) {
    const k = [faceKey(pts, [Number(data[i]), Number(data[i + 1]), Number(data[i + 2])])];
    void k;
    const ids = [Number(data[i]), Number(data[i + 1]), Number(data[i + 2])];
    for (let e = 0; e < 3; e++) {
      const a = nodeKey(pts, ids[e]), b = nodeKey(pts, ids[(e + 1) % 3]);
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      m.set(edge, (m.get(edge) ?? 0) + 1);
    }
  }
  let boundary = 0, nonManifold = 0;
  for (const n of m.values()) {
    if (n === 1) boundary++;
    else if (n > 2) nonManifold++;
  }
  return { edges: m.size, boundary, nonManifold };
}

function capToMsh41(pts: ArrayLike<number>, data: ArrayLike<number | bigint>, usedNodes: readonly number[]): string {
  const remap = new Map<number, number>();
  usedNodes.forEach((old, k) => remap.set(old, k + 1));
  const lines = ["$MeshFormat", "4.1 0 8", "$EndMeshFormat", "$Nodes", `1 ${usedNodes.length} 1 ${usedNodes.length}`, `2 1 0 ${usedNodes.length}`];
  for (let i = 1; i <= usedNodes.length; i++) lines.push(String(i));
  for (const old of usedNodes) lines.push(`${pts[old * 3]} ${pts[old * 3 + 1]} ${pts[old * 3 + 2]}`);
  lines.push("$EndNodes", "$Elements");
  const per = Math.floor(data.length / 3);
  lines.push(`1 ${per} 1 ${per}`, `2 1 2 ${per}`);
  let id = 1;
  for (let i = 0; i < per * 3; i += 3) lines.push(`${id++} ${remap.get(Number(data[i]))} ${remap.get(Number(data[i + 1]))} ${remap.get(Number(data[i + 2]))}`);
  lines.push("$EndElements", "");
  return lines.join("\n");
}

function tetVolume(pts: ArrayLike<number>, a: number, b: number, c: number, d: number): number {
  const P = (i: number): number[] => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
  const [p0, p1, p2, p3] = [P(a), P(b), P(c), P(d)];
  const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const w = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
  return (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
}

interface RawRoute { gPts: number[]; gNodeTags: number[]; gTris: number[]; gTetNodes: number[] }

async function gmshRoute(name: string, g: any, setup: () => void, opts: Record<string, number>): Promise<{ facts: Record<string, unknown>; raw?: RawRoute }> {
  const t0 = Date.now();
  try {
    g.clear();
    g.model.add("fill");
    for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) {
      g.option.setNumber(k, 1);
      const raw: unknown = g.option.getNumber(k);
      const actual = typeof raw === "number" ? raw : (raw as { value?: number })?.value;
      if (actual !== 1) throw new Error(`could not enforce ${k}=1`);
    }
    g.option.setNumber("Mesh.ElementOrder", 1);
    for (const [k, v] of Object.entries(opts)) g.option.setNumber(k, v);
    setup();
    g.model.mesh.generate(3);
    const n = g.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    const e2 = g.model.mesh.getElements(2) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
    const e3 = g.model.mesh.getElements(3) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
    const nodeIndex = new Map<number, number>();
    for (let i = 0; i < n.nodeTags.length; i++) nodeIndex.set(Number(n.nodeTags[i]), i);
    const tetAt = e3.elementTypes.indexOf(4);
    const nt = tetAt >= 0 ? e3.nodeTags[tetAt] : [];
    let vol = 0;
    const tetFaces = new Map<string, number>();
    for (let i = 0; i + 3 < nt.length; i += 4) {
      const idx = [0, 1, 2, 3].map((j) => nodeIndex.get(Number(nt[i + j])) ?? -1);
      if (idx.some((x) => x < 0)) continue;
      vol += tetVolume(n.coord, idx[0], idx[1], idx[2], idx[3]);
      for (const f of [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]]) {
        const k = f.map((j) => idx[j]).sort((a, b) => a - b).join(",");
        tetFaces.set(k, (tetFaces.get(k) ?? 0) + 1);
      }
    }
    const triAt = e2.elementTypes.indexOf(2);
    const tris = triAt >= 0 ? e2.nodeTags[triAt] : [];
    let matched = 0, total = 0;
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const k = [0, 1, 2].map((j) => nodeIndex.get(Number(tris[i + j])) ?? -1).sort((a, b) => a - b).join(",");
      total++;
      if (tetFaces.has(k)) matched++;
    }
    let minSicn: number | null = null;
    if (tetAt >= 0) {
      const q = g.model.mesh.getElementQualities(e3.elementTags[tetAt], "minSICN") as { elementsQuality: number[] };
      minSicn = Infinity;
      for (const v of q.elementsQuality) if (v < minSicn) minSicn = v;
      minSicn = +minSicn.toPrecision(6);
    }
    return {
      facts: {
        route: name,
        ms: Date.now() - t0,
        nodes: n.nodeTags.length,
        tets: Math.floor(nt.length / 4),
        tetVolume: +vol.toFixed(9),
        surfaceTris: total,
        boundaryTrisAreTetFaces: `${matched}/${total}`,
        minSICN: minSicn,
      },
      raw: { gPts: n.coord, gNodeTags: n.nodeTags, gTris: tris, gTetNodes: nt },
    };
  } catch (e) {
    return { facts: { route: name, ms: Date.now() - t0, error: trunc(e) } };
  }
}

function surfaceMatch(capPts: ArrayLike<number>, capData: ArrayLike<number | bigint>, raw: RawRoute): Record<string, unknown> {
  const capNodeKeys = new Set<string>();
  const capTriSorted = new Set<string>();
  for (let i = 0; i + 2 < capData.length; i += 3) {
    const ids = [Number(capData[i]), Number(capData[i + 1]), Number(capData[i + 2])];
    for (const x of ids) capNodeKeys.add(nodeKey(capPts, x));
    capTriSorted.add(faceKey(capPts, ids));
  }
  const gNodeKeys = new Set<string>();
  const idToKey = new Map<number, string>();
  for (let i = 0; i < raw.gNodeTags.length; i++) {
    const k = triKey(raw.gPts[i * 3], raw.gPts[i * 3 + 1], raw.gPts[i * 3 + 2]);
    idToKey.set(raw.gNodeTags[i], k);
    gNodeKeys.add(k);
  }
  const outSet = new Set<string>();
  for (let i = 0; i + 2 < raw.gTris.length; i += 3) {
    outSet.add([idToKey.get(raw.gTris[i]), idToKey.get(raw.gTris[i + 1]), idToKey.get(raw.gTris[i + 2])].sort().join(" "));
  }
  let same = capTriSorted.size === outSet.size;
  if (same) for (const k of capTriSorted) if (!outSet.has(k)) { same = false; break; }
  let found = 0;
  for (const k of capNodeKeys) if (gNodeKeys.has(k)) found++;
  return {
    capTris: capTriSorted.size,
    outputTris: Math.floor(raw.gTris.length / 3),
    capNodes: capNodeKeys.size,
    capNodesFound: found,
    outputNodes: gNodeKeys.size,
    sameTriangleSet: same,
  };
}

/** Merge layer cells + Gmsh tets by exact coordinate weld; report conformity and volume sum. */
function mergeAndCheck(m: any, baseVolume: number, shellVolume: number, layerPts: ArrayLike<number>, layerCells: readonly Block[], raw: RawRoute): Record<string, unknown> {
  const pts: number[] = Array.from(layerPts as ArrayLike<number>);
  const index = new Map<string, number>();
  for (let i = 0; i < pts.length / 3; i++) index.set(triKey(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]), i);
  const cells: Array<{ type: string; data: number[]; nodesPerCell: number }> = [];
  for (const b of layerCells) {
    if (b.type === "triangle") continue;
    const nodesPerCell = b.type === "wedge" ? 6 : b.type === "tetra" ? 4 : b.type === "pyramid" ? 5 : 8;
    cells.push({ type: b.type, data: Array.from(b.data as ArrayLike<number | bigint>, Number), nodesPerCell });
  }
  const idToCoord = new Map<number, [number, number, number]>();
  for (let i = 0; i < raw.gNodeTags.length; i++) idToCoord.set(raw.gNodeTags[i], [raw.gPts[i * 3], raw.gPts[i * 3 + 1], raw.gPts[i * 3 + 2]]);
  const tetData: number[] = [];
  let appended = 0;
  for (const id of raw.gTetNodes) {
    const c = idToCoord.get(id);
    if (!c) continue;
    let at = index.get(triKey(c[0], c[1], c[2]));
    if (at === undefined) {
      at = pts.length / 3;
      pts.push(c[0], c[1], c[2]);
      index.set(triKey(c[0], c[1], c[2]), at);
      appended++;
    }
    tetData.push(at);
  }
  cells.push({ type: "tetra", data: tetData, nodesPerCell: 4 });
  let tetVol = 0;
  for (let i = 0; i + 3 < tetData.length; i += 4) tetVol += tetVolume(pts, tetData[i], tetData[i + 1], tetData[i + 2], tetData[i + 3]);
  let conf: Record<string, unknown>;
  try {
    const r: any = m.checkConformity({ points: pts, dim: 3, cells }, { attachFlags: false });
    conf = {
      conforming: r.conforming === true,
      hanging: r.numHangingNodes, tjunctions: r.numTJunctions, partialOverlaps: r.numPartialOverlaps,
      unweldedFacets: r.numUnweldedFacets, boundaryFacets: r.numBoundaryFacets, nonManifoldFacets: r.numNonManifoldFacets,
    };
  } catch (e) {
    conf = { error: trunc(e) };
  }
  const sum = shellVolume + tetVol;
  return {
    mergedCells: cells.map((c) => [c.type, Math.floor(c.data.length / c.nodesPerCell)]),
    appendedTetNodes: appended,
    shellVolume: +shellVolume.toFixed(9),
    tetVolume: +tetVol.toFixed(9),
    sumVolume: +sum.toFixed(9),
    referenceVolume: +baseVolume.toFixed(9),
    relativeDrift: +((sum - baseVolume) / baseVolume).toExponential(3),
    ...conf,
  };
}

interface Fixture { name: string; file: string; targetSize: number; firstHeight: number; layers: number; volume: number | null }

async function runFixture(m: any, g: any, f: Fixture): Promise<void> {
  m.FS.writeFile("/pv.stp", new Uint8Array(fs.readFileSync(f.file)));
  const info: any = (m.readMeshSelective("/pv.stp", { format: "step", info: true }) as any).info;
  const skin: any = m.meshCadSurface(info, { targetSize: f.targetSize, edges: false }).mesh;
  const skinMP: any = m.massProperties({ points: skin.points, dim: 3, cells: [{ type: "triangle", data: skin.cells.find((b: Block) => b.type === "triangle").data, nodesPerCell: 3 }] }, 1);
  const baseVolume = Number(skinMP.total.measure);
  out({ fixture: f.name, skin: { cells: counts(skin.cells), volume: baseVolume } });

  const r: any = m.boundaryLayer(skin, { firstHeight: f.firstHeight, numLayers: f.layers, growth: 1.2, reverse: true });
  const layerPts: ArrayLike<number> = r.mesh.points;
  const report = {
    fixture: f.name, step: "layers",
    cells: counts(r.mesh.cells),
    capClosed: r.capClosed, numShrunk: r.numShrunk, numCollapsed: r.numCollapsed, numFewerLayers: r.numFewerLayers,
    numFrontCrossings: r.numFrontCrossings, minScaledJacobian: r.minScaledJacobian,
    thickness: [r.minThickness, r.maxThickness], warnings: r.warnings,
  };
  out(report);

  // Base block = the triangle block whose faces are the input skin's; cap = the other.
  const skinFaces = new Set<string>();
  const skinBlk = skin.cells.find((b: Block) => b.type === "triangle") as Block;
  for (let i = 0; i + 2 < skinBlk.data.length; i += 3) skinFaces.add(faceKey(skin.points, [Number(skinBlk.data[i]), Number(skinBlk.data[i + 1]), Number(skinBlk.data[i + 2])]));
  const triBlocks: Array<{ index: number; tris: number; area: number; closure: ReturnType<typeof closure>; isSkin: boolean }> = [];
  r.mesh.cells.forEach((b: Block, index: number) => {
    if (b.type !== "triangle") return;
    let matched = 0, n = 0;
    const faces = new Set<string>();
    for (let i = 0; i + 2 < b.data.length; i += 3) {
      const fk = faceKey(layerPts, [Number(b.data[i]), Number(b.data[i + 1]), Number(b.data[i + 2])]);
      faces.add(fk); n++;
      if (skinFaces.has(fk)) matched++;
    }
    triBlocks.push({ index, tris: n, area: +triArea(layerPts, b.data).toFixed(6), closure: closure(layerPts, b.data), isSkin: matched === n });
  });
  out({ fixture: f.name, step: "triangle-blocks", blocks: triBlocks });
  const capEntry = triBlocks.find((t) => !t.isSkin);
  if (!capEntry) throw new Error(`${f.name}: no cap triangle block distinct from the skin`);
  const capBlk = r.mesh.cells[capEntry.index] as Block;
  const volumeCells = r.mesh.cells.filter((b: Block) => b.type !== "triangle");
  let shellVolume = 0;
  {
    const blocks = volumeCells.map((b) => ({ type: b.type, data: b.data, nodesPerCell: b.type === "wedge" ? 6 : b.type === "tetra" ? 4 : b.type === "pyramid" ? 5 : 8 }));
    const mp: any = m.massProperties({ points: layerPts, dim: 3, cells: blocks }, 1);
    shellVolume = Number(mp.total.measure);
  }
  let capVolume: number | null = null;
  try {
    const mp: any = m.massProperties({ points: layerPts, dim: 3, cells: [{ type: "triangle", data: capBlk.data, nodesPerCell: 3 }] }, 1);
    capVolume = Number(mp.total.measure);
  } catch { /* reported as null */ }
  out({ fixture: f.name, step: "volumes", base: +baseVolume.toFixed(9), shell: +shellVolume.toFixed(9), cap: capVolume === null ? null : +capVolume.toFixed(9), expectInterior: capVolume === null ? null : +capVolume.toFixed(9) });

  const used = new Set<number>();
  for (let i = 0; i < capBlk.data.length; i++) used.add(Number(capBlk.data[i]));
  const capMsh = capToMsh41(layerPts, capBlk.data, Array.from(used).sort((a, b) => a - b));
  try { g.FS.unlink("/pv-cap.msh"); } catch { /* ignore */ }
  g.FS.writeFile("/pv-cap.msh", capMsh);
  out({ fixture: f.name, step: "cap", tris: capEntry.tris, area: capEntry.area, closure: capEntry.closure, mshBytes: capMsh.length });

  const opts: Record<string, number> = {
    "Mesh.Algorithm3D": 1, "Mesh.MeshSizeMin": f.targetSize * 0.2, "Mesh.MeshSizeMax": f.targetSize,
    "Mesh.MeshSizeFromPoints": 1, "Mesh.MeshSizeExtendFromBoundary": 1, "Mesh.MeshSizeFromCurvature": 0,
  };
  const routes: Array<{ facts: Record<string, unknown>; raw?: RawRoute }> = [];
  routes.push(await gmshRoute("A-discrete-raw", g, () => {
    g.merge("/pv-cap.msh");
    const tags = (g.model.getEntities(2).dimTags as number[]).filter((_: number, i: number) => i % 2 === 1);
    const loop = g.model.geo.addSurfaceLoop(tags);
    g.model.geo.addVolume([loop]);
    g.model.geo.synchronize();
  }, opts));
  routes.push(await gmshRoute("B-classify-createGeometry", g, () => {
    g.merge("/pv-cap.msh");
    g.model.mesh.classifySurfaces((40 * Math.PI) / 180);
    g.model.mesh.createGeometry();
    const tags: number[] = [];
    const dimTags = g.model.getEntities(2).dimTags as number[];
    for (let i = 0; i < dimTags.length; i += 2) tags.push(dimTags[i + 1]);
    const loop = g.model.geo.addSurfaceLoop(tags);
    g.model.geo.addVolume([loop]);
    g.model.geo.synchronize();
  }, opts));
  routes.push(await gmshRoute("C-createTopology", g, () => {
    g.merge("/pv-cap.msh");
    g.model.mesh.createTopology(true, true);
  }, opts));

  for (const { facts, raw } of routes) {
    if (raw) {
      facts.surface = surfaceMatch(layerPts, capBlk.data, raw);
      facts.merged = mergeAndCheck(m, baseVolume, shellVolume, layerPts, r.mesh.cells, raw);
      if (capVolume !== null) facts.fillAccuracy = +((Number(facts.tetVolume) - capVolume) / capVolume).toExponential(3);
    }
    out({ fixture: f.name, step: "route", ...facts });
  }
  try { g.FS.unlink("/pv-cap.msh"); } catch { /* ignore */ }
}

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const g: any = await getGmsh(process.cwd());
  const fixtures: Fixture[] = [
    { name: "block.stp", file: "examples/STP/block.stp", targetSize: 1, firstHeight: 0.2, layers: 3, volume: 60 },
    { name: "bull.stp", file: "examples/STP/bull.stp", targetSize: 4, firstHeight: 1, layers: 3, volume: null },
  ];
  for (const f of fixtures) {
    try {
      await runFixture(m, g, f);
    } catch (e) {
      out({ fixture: f.name, fatal: trunc(e) });
    }
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
