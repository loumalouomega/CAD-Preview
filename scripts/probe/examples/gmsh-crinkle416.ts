/** Roadmap 4.16 crinkle-cut probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-crinkle416.ts --run
 * Generate ~1M tets on block.stp, then time crossed-cell selection per plane
 * move (full recompute, JS over typed arrays) + quality readback cost.
 * Gate: <150 ms per move ships as a live toggle; partial = on release only.
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/block.stp"));
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  gmsh.option.setNumber("Mesh.MeshSizeMax", 0.09);
  gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
  const t0 = Date.now();
  gmsh.model.mesh.generate(3);
  const genMs = Date.now() - t0;

  const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const tagToIdx = new Map<number, number>(nodes.nodeTags.map((t, i) => [t, i] as const));
  const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
  const tetTags: number[] = [];
  const tetNodes: number[] = [];
  els.elementTypes.forEach((ty, k) => {
    if (ty !== 4) return;
    const flat = els.nodeTags[k];
    for (let i = 0; i + 4 <= flat.length; i += 4) {
      tetTags.push(els.elementTags[k][i / 4]);
      for (let j = 0; j < 4; j++) tetNodes.push(tagToIdx.get(flat[i + j])!);
    }
  });
  const tets = tetNodes.length / 4;
  const coords = Float64Array.from(nodes.coord);

  const tq0 = Date.now();
  const qualities = gmsh.model.mesh.getElementQualities(tetTags, "minSICN") as { elementsQuality: number[] };
  const qualityMs = Date.now() - tq0;

  // Per-move selection: plane z = z0 (normal +Z), crossed = tet nodes straddle.
  const measure = (z0: number): { crossed: number; faces: number; ms: number } => {
    const t = Date.now();
    let crossed = 0;
    const faceSet = new Set<number>();
    for (let tet = 0; tet < tets; tet++) {
      const base = tet * 4;
      let mn = Infinity, mx = -Infinity;
      for (let j = 0; j < 4; j++) {
        const z = coords[tetNodes[base + j] * 3 + 2] - z0;
        if (z < mn) mn = z;
        if (z > mx) mx = z;
      }
      if (mn <= 0 && mx >= 0) {
        crossed++;
        // boundary faces of the crossed tet (4 faces, deduplicated by sorted node triple key)
        const idx = [tetNodes[base], tetNodes[base + 1], tetNodes[base + 2], tetNodes[base + 3]];
        const faces4 = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
        for (const f of faces4) {
          const key = [idx[f[0]], idx[f[1]], idx[f[2]]].sort((a, b) => a - b).join(",");
          faceSet.add(hashCode(key));
        }
      }
    }
    return { crossed, faces: faceSet.size, ms: Date.now() - t };
  };
  function hashCode(s: string): number { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  const moves: Array<{ crossed: number; faces: number; ms: number }> = [];
  for (let i = 0; i < 20; i++) moves.push(measure(-2.4 + i * 0.25));
  const msList = moves.map((m) => m.ms).sort((a, b) => a - b);
  console.error(JSON.stringify({
    genMs, nodes: nodes.nodeTags.length, tets,
    tetArrayMB: (tetNodes.length * 8) / 1e6,
    qualityMs, qualityCount: qualities.elementsQuality.length,
    moveMedianMs: msList[Math.floor(msList.length / 2)],
    moveMaxMs: msList[msList.length - 1],
    sampleMove: moves[10],
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
