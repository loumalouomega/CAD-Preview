/** 4.20 real-fixture check: shipped midSurface op on sheet-l-bracket, then
 * dimension-2 quad routes; report quad fraction + inverted counts.
 * Run: npm run probe -- scripts/probe/examples/gmsh-quad-shell-real420.ts --run
 */
import * as fs from "fs";
import { exportBRep } from "../../../src/occtService";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function countTypes(mshText: string): Record<string, number> {
  const toks = (mshText.split("$Elements")[1]?.split("$EndElements")[0] ?? "").trim().split(/\s+/).map(Number);
  const npc: Record<number, number> = { 1: 2, 8: 3, 2: 3, 9: 6, 3: 4, 16: 8, 10: 9, 4: 4, 11: 10, 5: 8, 17: 20, 12: 27, 6: 6, 18: 15, 13: 18, 7: 5, 19: 13, 14: 14, 15: 1 };
  const parseWith = (numTags: number) => {
    const counts: Record<number, number> = {};
    let i = 4;
    while (i + 3 < toks.length) {
      const type = toks[i + 2], count = toks[i + 3];
      i += 4;
      counts[type] = (counts[type] ?? 0) + count;
      i += count * (2 + numTags + (npc[type] ?? 0));
    }
    return { counts, end: i };
  };
  for (const n of [-1, 0, 2, 1]) {
    const r = parseWith(n);
    if (r.end === toks.length) return Object.fromEntries(Object.entries(r.counts).map(([k, v]) => [String(k), v]));
  }
  return { unparsed: toks.length };
}

async function main(): Promise<void> {
  const ext = process.cwd();
  const bytes = fs.readFileSync("examples/STP/sheet-l-bracket.stp");
  const stepBytes = await exportBRep(ext, bytes, "step", "step", [{ op: "midSurface" } as never], "mm", false);
  const out: Record<string, unknown> = {};
  for (const [name, algorithm2D, elementShape] of [
    ["alg8+subdivided", 8, "subdivided"],
    ["alg6+recombine(subdivided)", 6, "subdivided"],
    ["alg2+simplex(control)", 2, "simplex"],
  ] as const) {
    try {
      const res: any = await generateMesh(ext, { kind: "brep", stepBytes, format: "step" } as any,
        { ...DEFAULT_MESH_OPTIONS, dimension: 2 as const, sizeMax: 1, sizeMin: 0, algorithm2D, elementShape } as any, []);
      const counts = countTypes(res.mshText as string);
      const tris = counts["2"] ?? 0, quads = counts["3"] ?? 0;
      out[name] = { nodes: res.nodeCount, types: counts, quadFrac: tris + quads > 0 ? Math.round((quads / (tris + quads)) * 1000) / 1000 : null, minSICN: res.quality?.min ?? null };
    } catch (e) { out[name] = { error: (e as Error).message?.slice(0, 180) }; }
  }
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
