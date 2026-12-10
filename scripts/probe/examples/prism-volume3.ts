/** Roadmap 4.11 probe, round 3 — where is the missing 0.02 mm³: the prism shell
 * or the Gmsh fill? Computes each closed surface's enclosed volume (divergence
 * theorem), the wedge sum, and whether the cap triangles are the wedges' top faces.
 *
 * Run: npm run probe -- scripts/probe/examples/prism-volume3.ts --run
 */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 300);

type Block = { type: string; data: ArrayLike<number | bigint>; nodesPerCell?: number };

function det(a: number[], b: number[], c: number[]): number {
  return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
}

/** Signed enclosed volume of a triangle surface (divergence theorem). */
function surfaceVolume(pts: ArrayLike<number>, data: ArrayLike<number | bigint>): number {
  const P = (i: number): number[] => [Number(pts[i * 3]), Number(pts[i * 3 + 1]), Number(pts[i * 3 + 2])];
  let v = 0;
  for (let i = 0; i + 2 < data.length; i += 3) {
    const a = P(Number(data[i])), b = P(Number(data[i + 1])), c = P(Number(data[i + 2]));
    v += det(a, b, c) / 6;
  }
  return v;
}

function tetVolume(pts: ArrayLike<number>, a: number, b: number, c: number, d: number): number {
  const P = (i: number): number[] => [Number(pts[i * 3]), Number(pts[i * 3 + 1]), Number(pts[i * 3 + 2])];
  const [p0, p1, p2, p3] = [P(a), P(b), P(c), P(d)];
  const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const w = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
  return det(u, v, w) / 6;
}

function wedgeStats(pts: ArrayLike<number>, data: ArrayLike<number | bigint>): { total: number; abs: number; neg: number; n: number } {
  let total = 0, abs = 0, neg = 0, n = 0;
  for (let i = 0; i + 5 < data.length; i += 6) {
    const p = [0, 1, 2, 3, 4, 5].map((k) => Number(data[i + k]));
    const v = tetVolume(pts, p[0], p[1], p[2], p[3]) + tetVolume(pts, p[1], p[2], p[3], p[4]) + tetVolume(pts, p[2], p[3], p[4], p[5]);
    total += v; abs += Math.abs(v); n++; if (v <= 0) neg++;
  }
  return { total, abs, neg, n };
}

async function main(): Promise<void> {
  const m: any = await getMeshio();
  m.FS.writeFile("/pv.stp", new Uint8Array(fs.readFileSync("examples/STP/block.stp")));
  const info: any = (m.readMeshSelective("/pv.stp", { format: "step", info: true }) as any).info;
  const skin: any = m.meshCadSurface(info, { targetSize: 1, edges: false }).mesh;
  const r: any = m.boundaryLayer(skin, { firstHeight: 0.2, numLayers: 3, growth: 1.2, reverse: true });
  const pts: ArrayLike<number> = r.mesh.points;
  out({ step: "points", count: pts.length / 3, cells: r.mesh.cells.map((b: Block) => b.type) });

  const box = { x: 1.5, y: 2, z: 2.5 };
  const dist = (x: number, y: number, z: number): number => Math.min(box.x - Math.abs(x), box.y - Math.abs(y), box.z - Math.abs(z));
  const triBlocks: Array<{ index: number; mean: number; vol: number; tris: number }> = [];
  r.mesh.cells.forEach((b: Block, index: number) => {
    if (b.type !== "triangle") return;
    let sum = 0, n = 0;
    for (let i = 0; i + 2 < b.data.length; i += 3) {
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < 3; j++) {
        const id = Number(b.data[i + j]);
        cx += pts[id * 3]; cy += pts[id * 3 + 1]; cz += pts[id * 3 + 2];
      }
      sum += dist(cx / 3, cy / 3, cz / 3); n++;
    }
    triBlocks.push({ index, mean: sum / n, vol: surfaceVolume(pts, b.data), tris: n });
  });
  out({ step: "triangle-surfaces", blocks: triBlocks.map((t) => ({ ...t, vol: +t.vol.toFixed(9), mean: +t.mean.toFixed(6) })) });
  const base = triBlocks.slice().sort((a, b) => a.mean - b.mean)[0];
  const cap = triBlocks.slice().sort((a, b) => b.mean - a.mean)[0];

  const wedge = r.mesh.cells.find((b: Block) => b.type === "wedge") as Block | undefined;
  if (!wedge) throw new Error("no wedge block");
  const ws = wedgeStats(pts, wedge.data);
  out({ step: "wedge", total: +ws.total.toFixed(9), abs: +ws.abs.toFixed(9), neg: ws.neg, n: ws.n });
  const vBase = Math.abs(base.vol), vCap = Math.abs(cap.vol);
  out({
    step: "balance",
    vBase: +vBase.toFixed(9),
    vCap: +vCap.toFixed(9),
    shellFromSurfaces: +(vBase - vCap).toFixed(9),
    wedgeTotal: +ws.total.toFixed(9),
    wedgeMinusShell: +(ws.total - (vBase - vCap)).toFixed(9),
    solidMinusSum: +(60 - (vBase - vCap) - vCap).toFixed(9),
  });

  // Are the cap triangles the wedges' top faces (nodes 3,4,5)?
  const key = (ids: number[]): string => ids.map((i) => `${Math.round(pts[i * 3] * 1e9)},${Math.round(pts[i * 3 + 1] * 1e9)},${Math.round(pts[i * 3 + 2] * 1e9)}`).sort().join(" ");
  const topFaces = new Set<string>();
  const bottomFaces = new Set<string>();
  for (let i = 0; i + 5 < wedge.data.length; i += 6) {
    topFaces.add(key([3, 4, 5].map((k) => Number(wedge.data[i + k]))));
    bottomFaces.add(key([0, 1, 2].map((k) => Number(wedge.data[i + k]))));
  }
  const capFaces = new Set<string>();
  const baseFaces = new Set<string>();
  const capBlk = r.mesh.cells[cap.index] as Block;
  const baseBlk = r.mesh.cells[base.index] as Block;
  for (let i = 0; i + 2 < capBlk.data.length; i += 3) capFaces.add(key([0, 1, 2].map((k) => Number(capBlk.data[i + k]))));
  for (let i = 0; i + 2 < baseBlk.data.length; i += 3) baseFaces.add(key([0, 1, 2].map((k) => Number(baseBlk.data[i + k]))));
  let capShared = 0; for (const f of capFaces) if (topFaces.has(f)) capShared++;
  let baseShared = 0; for (const f of baseFaces) if (bottomFaces.has(f)) baseShared++;
  out({ step: "faces", capFaces: capFaces.size, capFoundAmongWedgeTops: capShared, baseFaces: baseFaces.size, baseFoundAmongWedgeBottoms: baseShared });

  // What does meshio++ itself account for the layer cells?
  for (const [label, cells] of [
    ["wedges-only", [{ type: "wedge", data: wedge.data, nodesPerCell: 6 }]],
    ["wedges+both-surfaces", [
      { type: "wedge", data: wedge.data, nodesPerCell: 6 },
      { type: "triangle", data: baseBlk.data, nodesPerCell: 3 },
      { type: "triangle", data: capBlk.data, nodesPerCell: 3 },
    ]],
  ] as Array<[string, any[]]>) {
    try {
      const mp: any = m.massProperties({ points: pts, dim: 3, cells }, 1);
      out({ step: "mass", label, kind: mp.kind, measure: mp.total?.measure ?? null, numCells: mp.total?.numCells });
    } catch (e) {
      out({ step: "mass", label, error: trunc(e) });
    }
  }

  // meshio++ mass properties of the cap (density is positional).
  try {
    const capMesh = { points: pts, dim: 3, cells: [{ type: "triangle", data: capBlk.data, nodesPerCell: 3 }] };
    const mp: any = m.massProperties(capMesh, 1);
    out({ step: "cap-mass", kind: mp.kind, total: mp.total ? { measure: mp.total.measure, kind: mp.total.kind } : null });
  } catch (e) {
    out({ step: "cap-mass", error: trunc(e) });
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
