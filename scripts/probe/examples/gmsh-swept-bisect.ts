/** Bisect: which post-extrude step kills the swept mesh?
 * Sequence A (probe D): extrude -> generate(3)              [known good]
 * Sequence B: extrude -> addPhysicalGroup+synchronize -> generate(3)
 * Sequence C: extrude -> set options (RecombineAll=0, Algorithm=2) -> generate(3)
 * Sequence D: extrude -> occ.synchronize() again -> generate(3)
 * Run: npm run probe -- scripts/probe/examples/gmsh-swept-bisect.ts --run
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out: Record<string, unknown> = {};

function counts(gmsh: any): { nodes: number; byType: Record<string, number> } {
  const els = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
  const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[] };
  const byType: Record<string, number> = {};
  els.elementTypes.forEach((ty, k) => { byType[ty] = (byType[ty] ?? 0) + els.nodeTags[k].length / (ty === 5 ? 8 : ty === 6 ? 6 : ty === 4 ? 4 : ty === 3 ? 4 : ty === 1 ? 2 : 3); });
  return { nodes: nodes.nodeTags.length, byType };
}

function setup(gmsh: any): { faceTag: number; volTag: number } {
  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/block.stp"));
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  const dt = gmsh.model.getEntities(2).dimTags as number[];
  const faces = dt.filter((_: number, i: number) => i % 2 === 1);
  let faceTag = -1;
  for (const ft of faces) {
    const bb = gmsh.model.getBoundingBox(2, ft) as any;
    const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
    if (Math.abs(num(bb.zmin) + 2.5) < 1e-5 && Math.abs(num(bb.zmax) + 2.5) < 1e-5) faceTag = ft;
  }
  const vols = gmsh.model.getEntities(3).dimTags as number[];
  const volTag = vols[1];
  gmsh.option.setNumber("Mesh.MeshSizeMax", 2);
  gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
  gmsh.option.setNumber("Mesh.RecombineAll", 1);
  gmsh.option.setNumber("Mesh.Algorithm", 8);
  gmsh.model.mesh.generate(2);
  gmsh.model.occ.remove([3, volTag], false);
  gmsh.model.occ.synchronize();
  const extr = gmsh.model.occ.extrude([2, faceTag], 0, 0, 5, [3], [1], true);
  gmsh.model.occ.synchronize();
  return { faceTag, volTag: (extr.outDimTags as number[])[1] };
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads2D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }

  // A: baseline
  { const s = setup(gmsh); gmsh.model.mesh.generate(3); out.A = { ...counts(gmsh), newVol: s.volTag }; }
  // B: physical group + synchronize between extrude and generate
  {
    const s = setup(gmsh);
    try {
      const g = gmsh.model.addPhysicalGroup(3, [s.volTag], -1, "Block");
      gmsh.model.occ.synchronize();
      gmsh.model.setPhysicalName(3, g, "Block");
    } catch (e) { out.Berror = (e as Error).message; }
    gmsh.model.mesh.generate(3); out.B = counts(gmsh);
  }
  // C: option changes between extrude and generate
  {
    setup(gmsh);
    gmsh.option.setNumber("Mesh.RecombineAll", 0);
    gmsh.option.setNumber("Mesh.Algorithm", 2);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3); out.C = counts(gmsh);
  }
  // D: extra synchronize
  { setup(gmsh); gmsh.model.occ.synchronize(); gmsh.model.mesh.generate(3); out.D = counts(gmsh); }

  // E: physical group created on the ORIGINAL volume, re-pointed after extrude
  {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/block.stp"));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const gtag = gmsh.model.addPhysicalGroup(3, [1], -1, "Block");
    gmsh.model.setPhysicalName(3, gtag, "Block");
    const dt = gmsh.model.getEntities(2).dimTags as number[];
    const faces = dt.filter((_: number, i: number) => i % 2 === 1);
    let faceTag = -1;
    for (const ft of faces) {
      const bb = gmsh.model.getBoundingBox(2, ft) as any;
      const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
      if (Math.abs(num(bb.zmin) + 2.5) < 1e-5 && Math.abs(num(bb.zmax) + 2.5) < 1e-5) faceTag = ft;
    }
    gmsh.option.setNumber("Mesh.MeshSizeMax", 2);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(2);
    gmsh.model.occ.remove([3, 1], false);
    gmsh.model.occ.synchronize();
    const extr = gmsh.model.occ.extrude([2, faceTag], 0, 0, 5, [3], [1], true);
    gmsh.model.occ.synchronize();
    const newVol = (extr.outDimTags as number[])[1];
    let repointError = "";
    try { gmsh.model.addPhysicalGroup(3, [newVol], gtag, "Block"); } catch (e) { repointError = (e as Error).message; }
    const groupsRaw = gmsh.model.getPhysicalGroups();
    const groups: number[][] = Array.isArray(groupsRaw) ? groupsRaw : (() => { const flat = (groupsRaw as any).dimTags as number[]; const o: number[][] = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; })();
    const ents = groups.map((g) => { try { return gmsh.model.getEntitiesForPhysicalGroup(g[0], g[1]); } catch (e) { return String((e as Error).message); } });
    gmsh.model.mesh.generate(3);
    out.E = { groupTag: gtag, newVol, repointError, groups, ents, counts: counts(gmsh) };
  }

  // F: extrude -> change options away -> restore sweep options -> generate(3)
  {
    setup(gmsh);
    gmsh.option.setNumber("Mesh.RecombineAll", 0);
    gmsh.option.setNumber("Mesh.Algorithm", 2);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(3);
    out.F = counts(gmsh);
  }
  // G: extrude -> generate(3) -> change options -> generate(3) again
  {
    setup(gmsh);
    gmsh.model.mesh.generate(3);
    const mid = counts(gmsh);
    gmsh.option.setNumber("Mesh.RecombineAll", 0);
    gmsh.option.setNumber("Mesh.Algorithm", 2);
    gmsh.model.mesh.generate(3);
    out.G = { mid, after: counts(gmsh) };
  }
  // H: extrude -> generate(3) -> set same sweep options again -> generate(3)
  {
    setup(gmsh);
    gmsh.model.mesh.generate(3);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(3);
    out.H = counts(gmsh);
  }

  // I: extrude -> full shipped options set -> restore RecombineAll/Algorithm -> generate(3)
  {
    setup(gmsh);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeMax", 2);
    gmsh.option.setNumber("Mesh.Algorithm", 2);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.ElementOrder", 1);
    gmsh.option.setNumber("Mesh.RecombineAll", 0);
    gmsh.option.setNumber("Mesh.SubdivisionAlgorithm", 0);
    gmsh.option.setNumber("Mesh.Recombine3DAll", 0);
    gmsh.option.setNumber("Mesh.Optimize", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 1);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1);
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(3);
    out.I = counts(gmsh);
  }
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).message ?? e); process.exit(1); });
