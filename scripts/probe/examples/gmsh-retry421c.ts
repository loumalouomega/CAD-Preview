/** 4.21 fresh-process retry: daratech unbounded + Ball fields at the 3 known
 * crossing clusters (from gmsh-retry421b.ts), and a no-Ball control.
 * Run: npm run probe -- scripts/probe/examples/gmsh-retry421c.ts --run
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";
import { addRegionField, setBackgroundMin } from "../../../src/gmshSizingFields";

console.log = console.error.bind(console);

const CENTRES: Array<[number, number, number]> = [
  [-28.597706295195085, -35.67410541716076, 64.4327385312035],
  [-11.326823075612388, -34.377862294514976, 11.047852516174316],
  [-27.50896631876628, -39.38435071309408, 11.075216293334961],
];
const SIZE0 = 396.1018858596744 / 20;

async function attempt(gmsh: any, withBalls: boolean): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { withBalls };
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/daratech.stp"));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    r.volumesBefore = gmsh.model.getEntities(3).length;
    if (withBalls) {
      const tags: number[] = [];
      for (const c of CENTRES) tags.push(addRegionField(gmsh, { name: "retry", kind: "sphere", center: c, radius: SIZE0 * 3, sizeIn: SIZE0 / 2, thickness: SIZE0 }));
      setBackgroundMin(gmsh, tags);
    }
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3);
    const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    r.tets = els.elementTypes.reduce((s, ty, k) => s + (ty === 4 ? els.nodeTags[k].length / 4 : 0), 0);
    const all = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
    const tc: Record<number, number> = {};
    all.elementTypes.forEach((ty, k) => { tc[ty] = (tc[ty] ?? 0) + all.nodeTags[k].length; });
    r.allTypes = tc;
    r.nodeCount = (gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[] }).nodeTags.length;
    r.ok = true;
  } catch (e) { r.ok = false; r.error = (e as Error).message?.slice(0, 200); }
  return r;
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  const out: Record<string, unknown> = {};
  out.withBalls = await attempt(gmsh, true);
  out.control = await attempt(gmsh, false);
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
