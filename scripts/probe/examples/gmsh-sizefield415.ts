/** Roadmap 4.15 size-field-from-solution probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-sizefield415.ts --run
 * Coarse block mesh size request: 0.5 inside a unit sphere at the origin,
 * 2.0 outside, sampled on a 0.5 grid fed through MeshOptions.sizeField
 * (the shipped PostView SP route). Measure achieved mean tet edge length
 * by centroid region (inside r<0.8, outside r>1.4 to skip the transition).
 * Gate: within 25% of the request in both regions.
 */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS, type SizeFieldSample } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function parseMsh(text: string): { nodes: Map<number, [number, number, number]>; tets: number[][] } {
  const nodes = new Map<number, [number, number, number]>();
  const nodeSection = text.split("$Nodes")[1]?.split("$EndNodes")[0] ?? "";
  const nLines = nodeSection.trim().split("\n").filter((l) => l.trim() !== "");
  // MSH4.1 ascii: header line then entity blocks (dim tag parametric numNodes) then node lines.
  let i = 1;
  while (i < nLines.length) {
    const head = nLines[i].trim().split(/\s+/).map(Number);
    if (head.length !== 4) break;
    i++;
    for (let k = 0; k < head[3]; k++, i++) {
      const p = nLines[i].trim().split(/\s+/).map(Number);
      nodes.set(p[0], [p[1], p[2], p[3]]);
    }
  }
  const tets: number[][] = [];
  const elSection = text.split("$Elements")[1]?.split("$EndElements")[0] ?? "";
  const eLines = elSection.trim().split("\n").filter((l) => l.trim() !== "");
  let j = 1;
  while (j < eLines.length) {
    const head = eLines[j].trim().split(/\s+/).map(Number);
    if (head.length !== 4) break;
    j++;
    for (let k = 0; k < head[3]; k++, j++) {
      const p = eLines[j].trim().split(/\s+/).map(Number);
      if (head[2] === 4) tets.push([p[2], p[3], p[4], p[5]]);
    }
  }
  return { nodes, tets };
}

async function main(): Promise<void> {
  const samples: SizeFieldSample[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        const r = Math.hypot(x, y, z);
        samples.push({ point: [x, y, z], size: r <= 1 ? 0.5 : 2.0 });
      }
  const stepBytes = fs.readFileSync("examples/STP/block.stp");
  const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 4, sizeMin: 0, sizeField: samples };
  const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, []);
  const { nodes, tets } = parseMsh(res.mshText as string);
  const stats = (test: (c: [number, number, number]) => boolean) => {
    let edges = 0;
    let sum = 0;
    let count = 0;
    for (const tet of tets) {
      const P = tet.map((t) => nodes.get(t)!);
      if (!P.every(Boolean)) continue;
      const c: [number, number, number] = [0, 1, 2].map((a) => (P[0][a] + P[1][a] + P[2][a] + P[3][a]) / 4) as [number, number, number];
      if (!test(c)) continue;
      count++;
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
        sum += Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]);
        edges++;
      }
    }
    return { tets: count, meanEdge: edges ? sum / edges : 0 };
  };
  const inside = stats((c) => Math.hypot(c[0], c[1], c[2]) < 0.8);
  const outside = stats((c) => Math.hypot(c[0], c[1], c[2]) > 1.4);
  console.error("NODESSEC", JSON.stringify((res.mshText as string).split("$Nodes")[1]?.slice(0, 200)));
  console.error("ELSECS", JSON.stringify((res.mshText as string).split("$Elements")[1]?.slice(0, 200)));
  console.error("MSHHEAD", JSON.stringify((res.mshText as string).slice(0, 300)));
  console.error(JSON.stringify({
    samples: samples.length,
    nodeCount: res.nodeCount, elementCount: res.elementCount,
    warnings: (res.warnings ?? []).slice(0, 3),
    inside: { ...inside, requested: 0.5, relErr: Math.abs(inside.meanEdge - 0.5) / 0.5 },
    outside: { ...outside, requested: 2.0, relErr: Math.abs(outside.meanEdge - 2.0) / 2 },
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? (e as Error).message ?? e); process.exit(1); });
