/** 4.15 clean SS arm: coarse capture -> mesh.clear() -> SS PostView -> regenerate.
 * Run: npm run probe -- scripts/probe/examples/gmsh-sizefield-ss.ts --run
 * Node sizes from nearest grid sample (0.5 inside unit sphere, 2.0 outside).
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";
import type { SizeFieldSample } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function bands(gmsh: any): Record<string, unknown> {
  const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
  const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const pos = new Map<number, number[]>();
  nodes.nodeTags.forEach((t, i) => pos.set(t, [nodes.coord[3 * i], nodes.coord[3 * i + 1], nodes.coord[3 * i + 2]]));
  const stats = (test: (c: number[]) => boolean) => {
    let sum = 0, edges = 0, count = 0;
    els.elementTypes.forEach((ty, k) => {
      if (ty !== 4) return;
      const flat = els.nodeTags[k];
      for (let i = 0; i + 4 <= flat.length; i += 4) {
        const P = [0, 1, 2, 3].map((j) => pos.get(flat[i + j])!);
        const c = [0, 1, 2].map((a) => (P[0][a] + P[1][a] + P[2][a] + P[3][a]) / 4);
        if (!test(c)) continue;
        count++;
        for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { sum += Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]); edges++; }
      }
    });
    return { tets: count, meanEdge: edges ? sum / edges : 0 };
  };
  return {
    nodes: nodes.nodeTags.length,
    inside: stats((c) => Math.hypot(c[0], c[1], c[2]) < 0.8),
    outside: stats((c) => Math.hypot(c[0], c[1], c[2]) > 1.4),
  };
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  const stepBytes = fs.readFileSync("examples/STP/block.stp");
  const samples: SizeFieldSample[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        samples.push({ point: [x, y, z], size: Math.hypot(x + 1.5, y + 2, z + 2.5) < 2.5 ? 0.35 : 2.0 });
      }
  const nearestSize = (p: number[]): number => {
    let best = Infinity, bs = 2.0;
    for (const s of samples) {
      const d = (s.point[0] - p[0]) ** 2 + (s.point[1] - p[1]) ** 2 + (s.point[2] - p[2]) ** 2;
      if (d < best) { best = d; bs = s.size; }
    }
    return bs;
  };

  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", stepBytes);
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) gmsh.option.setNumber(k, 1);
  gmsh.option.setNumber("Mesh.Algorithm3D", 1);
  gmsh.option.setNumber("Mesh.SaveAll", 1);
  gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 1);
  gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1);
  gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
  gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
  gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
  gmsh.model.mesh.generate(3);

  const cEls = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
  const cNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const pos = new Map<number, number[]>();
  cNodes.nodeTags.forEach((tt, ii) => pos.set(tt, [cNodes.coord[3 * ii], cNodes.coord[3 * ii + 1], cNodes.coord[3 * ii + 2]]));
  const tets: number[][] = [];
  cEls.elementTypes.forEach((ty, k) => { if (ty === 4) { const f = cEls.nodeTags[k]; for (let i = 0; i + 4 <= f.length; i += 4) tets.push([f[i], f[i + 1], f[i + 2], f[i + 3]]); } });
  const coarse = bands(gmsh);

  const data: number[] = [];
  for (const tet of tets) {
    const P = tet.map((tt) => pos.get(tt)!);
    for (let a = 0; a < 3; a++) for (let n = 0; n < 4; n++) data.push(P[n][a]);
    for (let n = 0; n < 4; n++) data.push(nearestSize(P[n]));
  }

  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", stepBytes);
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  const viewTag = gmsh.view.add("target-size") as number;
  gmsh.view.addListData(viewTag, "SS", tets.length, data);
  const F = gmsh.model.mesh.field;
  const ftag = F.add("PostView");
  try { F.setNumber(ftag, "ViewTag", viewTag); } catch { F.setNumber(ftag, "ViewIndex", gmsh.view.getIndex(viewTag)); }
  F.setAsBackgroundMesh(ftag);
  gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
  gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
  gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
  gmsh.option.setNumber("Mesh.MeshSizeMax", 10);
  gmsh.model.mesh.generate(3);
  const after = bands(gmsh);
  const rel = (m: number, want: number) => (m > 0 ? Math.abs(m - want) / want : null);
  let fieldViewTag: unknown = "n/a";
  try { fieldViewTag = gmsh.model.mesh.field.getNumber(ftag, "ViewTag"); } catch (e) { fieldViewTag = (e as Error).message; }
  console.error(JSON.stringify({ viewTag, tags: gmsh.view.getTags(), fieldViewTag }));
  console.error(JSON.stringify({
    coarseTets: tets.length, coarse,
    after,
    insideRelErr: rel(after.inside.meanEdge as number, 0.35),
    outsideRelErr: rel(after.outside.meanEdge as number, 2.0),
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
