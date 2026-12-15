/** Verify generateMesh tet extraction: indices in range, count vs MSH type-4 count. */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const stepBytes = fs.readFileSync("examples/STP/block.stp");
  const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 1, sizeMin: 0 };
  const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, []);
  const tetIdx: Uint32Array = res.tetIndices;
  let maxIdx = -1;
  for (const v of tetIdx ?? []) if (v > maxIdx) maxIdx = v;
  // MSH type-4 count via token scan of $Elements entity headers.
  const toks = (res.mshText as string).split("$Elements")[1]?.split("$EndElements")[0]?.trim().split(/\s+/).map(Number) ?? [];
  const npc: Record<number, number> = { 1: 2, 8: 3, 2: 3, 9: 6, 3: 4, 16: 8, 10: 9, 4: 4, 11: 10, 5: 8, 17: 20, 12: 27, 6: 6, 18: 15, 13: 18, 7: 5, 19: 13, 14: 14, 15: 1 };
  let mshTets = 0;
  {
    let i = 4;
    while (i + 3 < toks.length) {
      const type = toks[i + 2], count = toks[i + 3];
      i += 4;
      if (type === 4) mshTets += count;
      i += count * (2 + (npc[type] ?? 0) - 1);
    }
  }
  console.error(JSON.stringify({
    nodeCount: res.nodeCount,
    tetIndicesLen: tetIdx?.length ?? null,
    tetQualitiesLen: res.tetQualities?.length ?? null,
    maxTetIdx: maxIdx,
    mshTet4Count: mshTets,
    match: tetIdx ? tetIdx.length === mshTets * 4 : false,
    qualityRange: res.tetQualities ? [Math.min(...res.tetQualities.slice(0, 1000)), Math.max(...res.tetQualities.slice(0, 1000))] : null,
  }));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
