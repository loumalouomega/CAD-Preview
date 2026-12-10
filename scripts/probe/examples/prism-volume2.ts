/** Roadmap 4.11 probe, round 2 — which Gmsh volume algorithm keeps the discrete
 * cap's triangles as TET FACES (boundary-conforming), and at what volume error?
 *
 * Round 1 (prism-volume.ts) facts: route A preserves the cap exactly (252/252
 * triangles, 128/128 nodes) but Algorithm3D=1 produced 319 tets whose signed
 * volume is 0.1 % below the cap's enclosed volume — a boundary-recovered mesh,
 * not a conforming one. Round 2 counts boundary triangles that are actual tet
 * faces and sweeps algorithm/size options.
 *
 * Run: npm run probe -- scripts/probe/examples/prism-volume2.ts --run
 */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 300);

type Block = { type: string; data: ArrayLike<number | bigint>; nodesPerCell?: number };
const triKey = (x: number, y: number, z: number): string => `${Math.round(x * 1e9)},${Math.round(y * 1e9)},${Math.round(z * 1e9)}`;

function tetVolume(pts: ArrayLike<number>, a: number, b: number, c: number, d: number): number {
  const P = (i: number): number[] => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
  const [p0, p1, p2, p3] = [P(a), P(b), P(c), P(d)];
  const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const w = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
  return (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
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

async function attempt(label: string, g: any, opts: Record<string, number>): Promise<Record<string, unknown>> {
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
    g.option.setNumber("Mesh.Optimize", 1);
    for (const [k, v] of Object.entries(opts)) g.option.setNumber(k, v);
    g.merge("/pv-cap.msh");
    const tags = (g.model.getEntities(2).dimTags as number[]).filter((_, i) => i % 2 === 1);
    const loop = g.model.geo.addSurfaceLoop(tags);
    g.model.geo.addVolume([loop]);
    g.model.geo.synchronize();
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
      label, ms: Date.now() - t0, opts,
      nodes: n.nodeTags.length,
      tets: Math.floor(nt.length / 4),
      vol: +vol.toFixed(9),
      surfaceTris: total,
      boundaryTrisAreTetFaces: `${matched}/${total}`,
      minSICN: minSicn,
    };
  } catch (e) {
    return { label, ms: Date.now() - t0, opts, error: trunc(e) };
  }
}

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const g: any = await getGmsh(process.cwd());

  m.FS.writeFile("/pv.stp", new Uint8Array(fs.readFileSync("examples/STP/block.stp")));
  const info: any = (m.readMeshSelective("/pv.stp", { format: "step", info: true }) as any).info;
  const skin: any = m.meshCadSurface(info, { targetSize: 1, edges: false }).mesh;
  const r: any = m.boundaryLayer(skin, { firstHeight: 0.2, numLayers: 3, growth: 1.2, reverse: true });

  // cap = the triangle block with the largest mean distance to the box surface.
  const box = { x: 1.5, y: 2, z: 2.5 };
  const dist = (x: number, y: number, z: number): number => Math.min(box.x - Math.abs(x), box.y - Math.abs(y), box.z - Math.abs(z));
  let cap: Block | null = null;
  let best = -Infinity;
  for (const b of r.mesh.cells as Block[]) {
    if (b.type !== "triangle") continue;
    let sum = 0, n = 0;
    for (let i = 0; i + 2 < b.data.length; i += 3) {
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < 3; j++) {
        const id = Number(b.data[i + j]);
        cx += r.mesh.points[id * 3]; cy += r.mesh.points[id * 3 + 1]; cz += r.mesh.points[id * 3 + 2];
      }
      sum += dist(cx / 3, cy / 3, cz / 3); n++;
    }
    const mean = sum / n;
    if (mean > best) { best = mean; cap = b; }
  }
  if (!cap) throw new Error("no cap block");
  const used = new Set<number>();
  for (let i = 0; i < cap.data.length; i++) used.add(Number(cap.data[i]));
  const capMsh = capToMsh41(r.mesh.points, cap.data, Array.from(used).sort((a, b) => a - b));
  try { g.FS.unlink("/pv-cap.msh"); } catch { /* ignore */ }
  g.FS.writeFile("/pv-cap.msh", capMsh);

  // The cap's enclosed volume from meshio++ (the reference the tets must fill).
  let capVolume: number | null = null;
  try {
    const capMesh = { points: r.mesh.points, dim: 3, cells: [{ type: "triangle", data: cap.data, nodesPerCell: 3 }] };
    const mp: any = m.massProperties(capMesh, { density: 1 });
    capVolume = mp?.total?.measure ?? mp?.measure ?? null;
    out({ step: "cap-mass", keys: Object.keys(mp ?? {}), total: mp?.total ? { measure: mp.total.measure, kind: mp.total.kind } : null });
  } catch (e) {
    out({ step: "cap-mass", error: trunc(e) });
  }
  out({ step: "cap-volume", capVolume });

  const configs: Array<[string, Record<string, number>]> = [
    ["A1-algo1-size1-fromPoints", { "Mesh.Algorithm3D": 1, "Mesh.MeshSizeMax": 1, "Mesh.MeshSizeMin": 0.2, "Mesh.MeshSizeFromPoints": 1, "Mesh.MeshSizeExtendFromBoundary": 1, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A2-algo4-frontal", { "Mesh.Algorithm3D": 4, "Mesh.MeshSizeMax": 1, "Mesh.MeshSizeMin": 0.2, "Mesh.MeshSizeFromPoints": 1, "Mesh.MeshSizeExtendFromBoundary": 1, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A3-algo10-hxt", { "Mesh.Algorithm3D": 10, "Mesh.MeshSizeMax": 1, "Mesh.MeshSizeMin": 0.2, "Mesh.MeshSizeFromPoints": 1, "Mesh.MeshSizeExtendFromBoundary": 1, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A4-algo1-size0.5-nopoints", { "Mesh.Algorithm3D": 1, "Mesh.MeshSizeMax": 0.5, "Mesh.MeshSizeMin": 0.1, "Mesh.MeshSizeFromPoints": 0, "Mesh.MeshSizeExtendFromBoundary": 0, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A5-algo1-size0.4-fromPoints", { "Mesh.Algorithm3D": 1, "Mesh.MeshSizeMax": 0.4, "Mesh.MeshSizeMin": 0.1, "Mesh.MeshSizeFromPoints": 1, "Mesh.MeshSizeExtendFromBoundary": 0, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A6-algo10-size0.5-nopoints", { "Mesh.Algorithm3D": 10, "Mesh.MeshSizeMax": 0.5, "Mesh.MeshSizeMin": 0.1, "Mesh.MeshSizeFromPoints": 0, "Mesh.MeshSizeExtendFromBoundary": 0, "Mesh.MeshSizeFromCurvature": 0 }],
    ["A7-algo1-size0.25-nopoints", { "Mesh.Algorithm3D": 1, "Mesh.MeshSizeMax": 0.25, "Mesh.MeshSizeMin": 0.05, "Mesh.MeshSizeFromPoints": 0, "Mesh.MeshSizeExtendFromBoundary": 0, "Mesh.MeshSizeFromCurvature": 0 }],
  ];
  const results: Record<string, unknown>[] = [];
  for (const [label, opts] of configs) results.push(await attempt(label, g, opts));
  out({ step: "configs", results });
  try { g.FS.unlink("/pv-cap.msh"); } catch { /* ignore */ }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
