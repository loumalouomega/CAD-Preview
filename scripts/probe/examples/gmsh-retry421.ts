/** Roadmap 4.21 probe step 1: capture failure text on daratech/piston/turbine
 * at the unbounded automatic size, and look for parseable crossing points.
 * Run: npm run probe -- scripts/probe/examples/gmsh-retry421.ts --run
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

const captured: string[] = [];
const origError = console.error.bind(console);
console.error = (...args: unknown[]) => { captured.push(args.map(String).join(" ")); };

function attempt(gmsh: any, file: string, sizeMax: number | null): Record<string, unknown> {
  const r: Record<string, unknown> = { file, sizeMax };
  captured.length = 0;
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync(file));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    if (sizeMax !== null) gmsh.option.setNumber("Mesh.MeshSizeMax", sizeMax);
    const bb = gmsh.model.getBoundingBox(-1, -1) as any;
    const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
    r.diag = Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin));
    const t0 = Date.now();
    gmsh.model.mesh.generate(3);
    r.ms = Date.now() - t0;
    const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    r.tets = els.elementTypes.reduce((s, ty, k) => s + (ty === 4 ? els.nodeTags[k].length / 4 : 0), 0);
    r.ok = true;
  } catch (e) {
    r.ok = false;
    r.error = (e as Error).message?.slice(0, 300);
  }
  const interesting = captured.filter((l) => /error|PLC|cross|intersect|facet|segment|invalid/i.test(l));
  r.logTail = interesting.slice(-12);
  r.rawAroundError = captured.slice(Math.max(0, captured.findIndex((l) => /PLC/.test(l)) - 2), captured.findIndex((l) => /PLC/.test(l)) + 8);
  r.allLogLines = captured.length;
  return r;
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  const out: Record<string, unknown> = {};
  for (const f of ["examples/STP/daratech.stp", "examples/STP/piston.stp", "examples/STP/turbine.stp"]) {
    out[f] = attempt(gmsh, f, null);
  }
  origError(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { origError("fatal", (e as Error).stack ?? e); process.exit(1); });
