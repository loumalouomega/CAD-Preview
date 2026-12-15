/** Debug MSH token parsing against a real generateMesh mshText. */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS, type SizeFieldSample } from "../../../src/meshOptions";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const samples: SizeFieldSample[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        samples.push({ point: [x, y, z], size: Math.hypot(x + 1.5, y + 2, z + 2.5) < 2.5 ? 0.35 : 2.0 });
      }
  const stepBytes = fs.readFileSync("examples/STP/bull.stp");
  const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 10, sizeMin: 0, sizeField: samples };
  const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, []);
  const sfText = res.mshText as string;
  const sfNodes = new Map<number, number[]>();
  {
    const toks = (sfText.split("$Nodes")[1]?.split("$EndNodes")[0] ?? "").trim().split(/\s+/).map(Number);
    let i = 4;
    while (i + 3 < toks.length) {
      const dim = toks[i];
      const parametric = toks[i + 2] === 1;
      const numNodes = toks[i + 3];
      i += 4;
      const stride = 4 + (parametric ? dim : 0);
      for (let k = 0; k < numNodes; k++, i += stride) sfNodes.set(toks[i], [toks[i + 1], toks[i + 2], toks[i + 3]]);
    }
    console.error(JSON.stringify({ nodesParsed: sfNodes.size, expected: res.nodeCount, endIdx: i, toksLen: toks.length }));
    {
      let j = 4;
      const heads: unknown[] = [];
      while (j + 3 < toks.length && heads.length < 40) {
        const dim = toks[j], par = toks[j + 2] === 1, nn = toks[j + 3];
        heads.push([j, dim, toks[j + 1], par ? 1 : 0, nn]);
        j += 4 + nn * (4 + (par ? dim : 0));
      }
      const allTags: number[] = [];
      { let j2 = 4; while (j2 + 3 < toks.length) { const nn2 = toks[j2 + 3]; j2 += 4; for (let k = 0; k < nn2; k++, j2 += 4) allTags.push(toks[j2]); } }
      console.error(JSON.stringify({ heads, endJ: j, tagCount: allTags.length, distinct: new Set(allTags).size, dupSample: allTags.filter((v, ix) => allTags.indexOf(v) !== ix).slice(0, 8) }));
      console.error(JSON.stringify({ block272: toks.slice(272, 272 + 40), block108: toks.slice(108, 108 + 40) }));
    }
  }
  const sfTets: number[][] = [];
  {
    const toks = (sfText.split("$Elements")[1]?.split("$EndElements")[0] ?? "").trim().split(/\s+/).map(Number);
    const nodesPerCell: Record<number, number> = { 1: 2, 8: 3, 2: 3, 9: 6, 3: 4, 16: 8, 10: 9, 4: 4, 11: 10, 5: 8, 17: 20, 12: 27, 6: 6, 18: 15, 13: 18, 7: 5, 19: 13, 14: 14, 15: 1 };
    const parseWith = (numTags: number) => {
      const out: number[][] = [];
      let i = 4;
      while (i + 3 < toks.length) {
        const type = toks[i + 2];
        const count = toks[i + 3];
        i += 4;
        const npc = nodesPerCell[type] ?? 0;
        for (let k = 0; k < count; k++) {
          const node0 = i + 2 + numTags;
          if (type === 4) out.push([toks[node0], toks[node0 + 1], toks[node0 + 2], toks[node0 + 3]]);
          i = node0 + npc;
        }
      }
      return { out, end: i };
    };
    for (const n of [-1, 0, 2, 1]) {
      const r = parseWith(n);
      console.error(JSON.stringify({ numTags: n, tets: r.out.length, end: r.end, toksLen: toks.length }));
    }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
