/** Roadmap 4.12 probe step 2: growth field h(d) = h + (g-1)*d as MathEval over
 * a Distance field from all walls, on bull.stp.
 * Run: npm run probe -- scripts/probe/examples/gmsh-growth412.ts --run
 * Arms: (A) uniform sizeMax=diag/15 control; (B) growth g=1.3 h=sizeMax/... see
 * code; (C) growth g=1.6. Report element counts, minSICN, mean edge by
 * distance-to-boundary band (nearest boundary node).
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
type Gmsh = any;

function measure(gmsh: Gmsh): Record<string, unknown> {
  const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
  const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const pos = new Map<number, number[]>();
  nodes.nodeTags.forEach((t, i) => pos.set(t, [nodes.coord[3 * i], nodes.coord[3 * i + 1], nodes.coord[3 * i + 2]]));
  const bNodes = gmsh.model.mesh.getNodes(2, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const bPts: number[][] = [];
  for (let i = 0; i < bNodes.nodeTags.length; i++) bPts.push([bNodes.coord[3 * i], bNodes.coord[3 * i + 1], bNodes.coord[3 * i + 2]]);
  const distToBoundary = (c: number[]): number => {
    let best = Infinity;
    for (const p of bPts) {
      const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  let tets = 0;
  const bands: Record<string, { count: number; edgeSum: number; edges: number }> = {
    near: { count: 0, edgeSum: 0, edges: 0 },
    mid: { count: 0, edgeSum: 0, edges: 0 },
    far: { count: 0, edgeSum: 0, edges: 0 },
  };
  const tetTags: number[] = [];
  els.elementTypes.forEach((ty, k) => {
    if (ty !== 4) return;
    const flat = els.nodeTags[k];
    for (let i = 0; i + 4 <= flat.length; i += 4) {
      tetTags.push(els.elementTags[k][i / 4]);
      const P = [0, 1, 2, 3].map((j) => pos.get(flat[i + j])!);
      const c = [0, 1, 2].map((a) => (P[0][a] + P[1][a] + P[2][a] + P[3][a]) / 4);
      const d = distToBoundary(c);
      const band = d < 3 ? bands.near : d < 9 ? bands.mid : bands.far;
      band.count++;
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { band.edgeSum += Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]); band.edges++; }
    }
  });
  tets = tetTags.length;
  let minQ: number | null = null;
  if (tets > 0) {
    const q = gmsh.model.mesh.getElementQualities(tetTags, "minSICN") as { elementsQuality: number[] };
    minQ = Math.min(...q.elementsQuality);
  }
  const summ = (b: { count: number; edgeSum: number; edges: number }) => ({ tets: b.count, meanEdge: b.edges ? Math.round((b.edgeSum / b.edges) * 1000) / 1000 : null });
  return { tets, minSICN: minQ, near: summ(bands.near), mid: summ(bands.mid), far: summ(bands.far) };
}

async function load(gmsh: Gmsh, sizeMax: number): Promise<void> {
  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/bull.stp"));
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  gmsh.option.setNumber("Mesh.Algorithm3D", 1);
  gmsh.option.setNumber("Mesh.SaveAll", 1);
  gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
  gmsh.option.setNumber("Mesh.MeshSizeMax", sizeMax);
}

async function main(): Promise<void> {
  const gmsh: Gmsh = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  const out: Record<string, unknown> = {};

  // diag via a scratch load
  await load(gmsh, 5);
  const bb = gmsh.model.getBoundingBox(-1, -1) as any;
  const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
  const diag = Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin));
  const h = diag / 15;
  out.diag = diag; out.h = h;

  // A: uniform control
  try {
    await load(gmsh, h);
    gmsh.model.mesh.generate(3);
    out.Auniform = measure(gmsh);
  } catch (e) { out.Auniform = { error: (e as Error).message?.slice(0, 200) }; }

  // B/C: growth fields. Distance from all surfaces; MathEval h + (g-1)*F<distTag>;
  // background = Min(MathEval, Constant h*4?) — cap at 4h. No MeshSizeMax cap effect
  // (set large), no ExtendFromBoundary (field only), FromPoints off.
  for (const g of [1.3, 1.6]) {
    try {
      await load(gmsh, h * 40);
      const F = gmsh.model.mesh.field;
      const surfTags: number[] = [];
      for (let i = 0; i < (gmsh.model.getEntities(2).dimTags as number[]).length; i += 2) surfTags.push(gmsh.model.getEntities(2).dimTags[i + 1]);
      const distTag = F.add("Distance");
      F.setNumbers(distTag, "SurfacesList", surfTags);
      F.setNumber(distTag, "Sampling", 200);
      const mathTag = F.add("MathEval");
      F.setString(mathTag, "F", `${h / 4} + ${g - 1} * F${distTag}`);
      const capTag = F.add("Constant");
      F.setNumber(capTag, "VIn", h * 4);
      const minTag = F.add("Min");
      F.setNumbers(minTag, "FieldsList", [mathTag, capTag]);
      F.setAsBackgroundMesh(minTag);
      gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
      gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
      gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
      gmsh.model.mesh.generate(3);
      out[`growth${g}`] = measure(gmsh);
    } catch (e) { out[`growth${g}`] = { error: (e as Error).message?.slice(0, 200) }; }
  }
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
