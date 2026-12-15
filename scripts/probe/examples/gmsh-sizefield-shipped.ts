/** 4.15 shipped-path verification: corner-step sizeField through generateMesh.
 * Run: npm run probe -- scripts/probe/examples/gmsh-sizefield-shipped.ts --run
 * Samples: 0.35 within 2.5 of the min corner (-1.5,-2,-2.5), else 2.0 (grid 0.5).
 * Achieved: mean tet edge by centroid distance from that corner.
 */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS, type SizeFieldSample } from "../../../src/meshOptions";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const samples: SizeFieldSample[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        const d = Math.hypot(x + 1.5, y + 2, z + 2.5);
        samples.push({ point: [x, y, z], size: d < 2.5 ? 0.35 : 2.0 });
      }
  const stepBytes = fs.readFileSync("examples/STP/block.stp");
  const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 10, sizeMin: 0, sizeField: samples };
  const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, []);
  const pos: Float32Array = res.positions;
  const idx: Uint32Array = res.indices;
  // Dump MSH section heads for parser debugging.
  const mshText = res.mshText as string;
  console.error(JSON.stringify({
    nodesHead: mshText.split("$Nodes")[1]?.slice(0, 160),
    elementsHead: mshText.split("$Elements")[1]?.slice(0, 160),
    hasBinaryFlag: mshText.slice(0, 60),
  }));
  const stats = (test: (c: number[]) => boolean) => {
    let sum = 0, edges = 0, count = 0;
    for (let i = 0; i + 4 <= idx.length; i += 4) {
      const P = [0, 1, 2, 3].map((j) => [pos[idx[i + j] * 3], pos[idx[i + j] * 3 + 1], pos[idx[i + j] * 3 + 2]]);
      const c = [0, 1, 2].map((a) => (P[0][a] + P[1][a] + P[2][a] + P[3][a]) / 4);
      if (!test(c)) continue;
      count++;
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { sum += Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]); edges++; }
    }
    return { tets: count, meanEdge: edges ? sum / edges : 0 };
  };
  const distC = (c: number[]) => Math.hypot(c[0] + 1.5, c[1] + 2, c[2] + 2.5);
  const near = stats((c) => distC(c) < 2);
  const far = stats((c) => distC(c) > 4);
  console.error(JSON.stringify({
    nodeCount: res.nodeCount, elementCount: res.elementCount,
    near: { ...near, requested: 0.35, relErr: Math.abs(near.meanEdge - 0.35) / 0.35 },
    far: { ...far, requested: 2.0, relErr: Math.abs(far.meanEdge - 2.0) / 2 },
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
