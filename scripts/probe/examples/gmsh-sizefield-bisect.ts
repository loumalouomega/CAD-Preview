/** 4.15 bisect: raw PostView sequence vs shipped generateMesh, same samples/options.
 * Run: npm run probe -- scripts/probe/examples/gmsh-sizefield-bisect.ts --run
 */
import * as fs from "fs";
import { generateMesh, getGmsh } from "../../../src/gmshService";
import { addPostViewField, setBackgroundMin } from "../../../src/gmshSizingFields";
import { DEFAULT_MESH_OPTIONS, type SizeFieldSample } from "../../../src/meshOptions";

console.log = console.error.bind(console);

function makeSamples(): SizeFieldSample[] {
  const samples: SizeFieldSample[] = [];
  for (let x = -1.5; x <= 1.51; x += 0.5)
    for (let y = -2; y <= 2.01; y += 0.5)
      for (let z = -2.5; z <= 2.51; z += 0.5) {
        const r = Math.hypot(x, y, z);
        samples.push({ point: [x, y, z], size: r <= 1 ? 0.5 : 2.0 });
      }
  return samples;
}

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
  const samples = makeSamples();
  const stepBytes = fs.readFileSync("examples/STP/block.stp");

  // Raw sequence A: shipped options replication
  {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const created = addPostViewField(gmsh, samples);
    setBackgroundMin(gmsh, created ? [created.fieldTag] : []);
    for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) gmsh.option.setNumber(k, 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeMax", 4);
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3);
    console.error(JSON.stringify({ rawA: bands(gmsh) }));
    if (created) { try { gmsh.view.remove(created.viewTag); } catch { /* ignore */ } }
  }

  // Raw sequence B: raw-probe style (no FromPoints=0, no MeshSizeMax=4)
  {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const created = addPostViewField(gmsh, samples);
    setBackgroundMin(gmsh, created ? [created.fieldTag] : []);
    for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) gmsh.option.setNumber(k, 1);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.model.mesh.generate(3);
    console.error(JSON.stringify({ rawB: bands(gmsh) }));
  }

  // Raw sequence C: samples at coarse-mesh nodes (view-sizing probe method)
  {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.model.mesh.generate(3);
    const cn = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    const csamples: SizeFieldSample[] = [];
    for (let i = 0; i < cn.nodeTags.length; i++) {
      const x = cn.coord[3 * i], y = cn.coord[3 * i + 1], z = cn.coord[3 * i + 2];
      csamples.push({ point: [x, y, z], size: Math.hypot(x, y, z) <= 1 ? 0.5 : 2.0 });
    }
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const created = addPostViewField(gmsh, csamples);
    setBackgroundMin(gmsh, created ? [created.fieldTag] : []);
    for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) gmsh.option.setNumber(k, 1);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
    gmsh.model.mesh.generate(3);
    const dbgEls = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    const dbgNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    out_dbg: {
      const pos0 = new Map<number, number[]>();
      dbgNodes.nodeTags.forEach((tt, ii) => pos0.set(tt, [dbgNodes.coord[3 * ii], dbgNodes.coord[3 * ii + 1], dbgNodes.coord[3 * ii + 2]]));
      const k0 = dbgEls.elementTypes.indexOf(4);
      const P0 = [0,1,2,3].map((j) => pos0.get(dbgEls.nodeTags[k0][j]));
      console.error(JSON.stringify({ dbg: { types: dbgEls.elementTypes.slice(0,5), tags0: dbgEls.nodeTags[k0], P0 } }));
    }
    const elsC = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
    const tc: Record<string, number> = {};
    elsC.elementTypes.forEach((ty, k) => { tc[ty] = (tc[ty] ?? 0) + elsC.nodeTags[k].length / (ty === 5 ? 8 : ty === 6 ? 6 : ty === 4 ? 4 : ty === 3 ? 4 : ty === 1 ? 2 : 3); });
    console.error(JSON.stringify({ rawC: { samples: csamples.length, types: tc, ...bands(gmsh) } }));
  }

  // Raw D/E: SS view from coarse tets; node sizes directly (D) or nearest grid sample (E)
  for (const mode of ["D-direct", "E-nearest-grid"] as const) {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.model.mesh.generate(3);
    const cEls = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    const cNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    const pos = new Map<number, number[]>();
    cNodes.nodeTags.forEach((tt, ii) => pos.set(tt, [cNodes.coord[3 * ii], cNodes.coord[3 * ii + 1], cNodes.coord[3 * ii + 2]]));
    const tets: number[][] = [];
    cEls.elementTypes.forEach((ty, k) => { if (ty === 4) { const f = cEls.nodeTags[k]; for (let i = 0; i + 4 <= f.length; i += 4) tets.push([f[i], f[i+1], f[i+2], f[i+3]]); } });
    const sizeAtNode = (p: number[]): number => {
      if (mode === "D-direct") return Math.hypot(p[0], p[1], p[2]) <= 1 ? 0.5 : 2.0;
      let best = Infinity, bs = 2.0;
      for (const s of samples) { const d = (s.point[0]-p[0])**2 + (s.point[1]-p[1])**2 + (s.point[2]-p[2])**2; if (d < best) { best = d; bs = s.size; } }
      return bs;
    };
    const data: number[] = [];
    for (const tet of tets) {
      const P = tet.map((tt) => pos.get(tt)!);
      for (let a = 0; a < 3; a++) for (let n = 0; n < 4; n++) data.push(P[n][a]);
      for (let n = 0; n < 4; n++) data.push(sizeAtNode(P[n]));
    }
    gmsh.model.mesh.clear();
    const viewTag = gmsh.view.add("target-size") as number;
    gmsh.view.addListData(viewTag, "SS", tets.length, data);
    const F = gmsh.model.mesh.field;
    const ftag = F.add("PostView");
    try { F.setNumber(ftag, "ViewTag", viewTag); } catch { F.setNumber(ftag, "ViewIndex", gmsh.view.getIndex(viewTag)); }
    F.setAsBackgroundMesh(ftag);
    gmsh.option.setNumber("Mesh.MeshSizeMax", 10);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
    gmsh.model.mesh.generate(3);
    console.error(JSON.stringify({ [mode]: { coarseTets: tets.length, ...bands(gmsh) } }));
  }

  // Raw F: full model rebuild between coarse capture and SS generate (view-sizing method)
  {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", stepBytes);
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.model.mesh.generate(3);
    const cEls = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    const cNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    const pos = new Map<number, number[]>();
    cNodes.nodeTags.forEach((tt, ii) => pos.set(tt, [cNodes.coord[3 * ii], cNodes.coord[3 * ii + 1], cNodes.coord[3 * ii + 2]]));
    const tets: number[][] = [];
    cEls.elementTypes.forEach((ty, k) => { if (ty === 4) { const f = cEls.nodeTags[k]; for (let i = 0; i + 4 <= f.length; i += 4) tets.push([f[i], f[i+1], f[i+2], f[i+3]]); } });
    const data: number[] = [];
    for (const tet of tets) {
      const P = tet.map((tt) => pos.get(tt)!);
      for (let a = 0; a < 3; a++) for (let n = 0; n < 4; n++) data.push(P[n][a]);
      for (let n = 0; n < 4; n++) data.push(Math.hypot(P[n][0], P[n][1], P[n][2]) <= 1 ? 0.5 : 2.0);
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
    gmsh.option.setNumber("Mesh.MeshSizeMax", 10);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0);
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0);
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
    gmsh.model.mesh.generate(3);
    console.error(JSON.stringify({ F_rebuild: { coarseTets: tets.length, ...bands(gmsh) } }));
  }

  // Raw G: verbatim view-sizing sequence (corner ramp), then H: sphere step
  for (const mode of ["G-ramp", "H-sphere"] as const) {
    const loadG = () => {
      gmsh.clear(); gmsh.model.add("m");
      gmsh.FS.writeFile("/model.step", stepBytes);
      gmsh.model.occ.importShapes("/model.step");
      gmsh.model.occ.synchronize();
      for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) gmsh.option.setNumber(k, 1);
      gmsh.option.setNumber("Mesh.Algorithm3D", 1);
      gmsh.option.setNumber("Mesh.SaveAll", 1);
      gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    };
    loadG();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 2);
    gmsh.model.mesh.generate(3);
    const cEls = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    const cNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
    const pos = new Map<number, number[]>();
    cNodes.nodeTags.forEach((tt, ii) => pos.set(tt, [cNodes.coord[3 * ii], cNodes.coord[3 * ii + 1], cNodes.coord[3 * ii + 2]]));
    const tets: number[][] = [];
    cEls.elementTypes.forEach((ty, k) => { if (ty === 4) { const f = cEls.nodeTags[k]; for (let i = 0; i + 4 <= f.length; i += 4) tets.push([f[i], f[i+1], f[i+2], f[i+3]]); } });
    const sizeAt = (x: number, y: number, z: number): number => mode === "G-ramp"
      ? 0.35 + (2.0 - 0.35) * Math.min(1, Math.hypot(x + 1.5, y + 2, z + 2.5) / 5)
      : (Math.hypot(x, y, z) <= 1 ? 0.5 : 2.0);
    const data: number[] = [];
    for (const tet of tets) {
      const P = tet.map((tt) => pos.get(tt)!);
      for (let a = 0; a < 3; a++) for (let n = 0; n < 4; n++) data.push(P[n][a]);
      for (let n = 0; n < 4; n++) data.push(sizeAt(P[n][0], P[n][1], P[n][2]));
    }
    loadG();
    const viewTag = gmsh.view.add("target-size") as number;
    gmsh.view.addListData(viewTag, "SS", tets.length, data);
    const F = gmsh.model.mesh.field;
    const ftag = F.add("PostView");
    let used = "ViewTag";
    try { F.setNumber(ftag, "ViewTag", viewTag); } catch { used = "ViewIndex"; F.setNumber(ftag, "ViewIndex", gmsh.view.getIndex(viewTag)); }
    F.setAsBackgroundMesh(ftag);
    for (const [k, v] of [["Mesh.MeshSizeFromPoints", 0], ["Mesh.MeshSizeExtendFromBoundary", 0], ["Mesh.MeshSizeFromCurvature", 0], ["Mesh.MeshSizeMax", 10]] as const) gmsh.option.setNumber(k, v);
    gmsh.model.mesh.generate(3);
    console.error(JSON.stringify({ [mode]: { viewTag, used, coarseTets: tets.length, ...bands(gmsh) } }));
  }

  // Shipped generateMesh
  {
    const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 4, sizeMin: 0, sizeField: samples };
    const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, []);
    console.error(JSON.stringify({ shipped: { nodeCount: res.nodeCount, elementCount: res.elementCount, warnings: res.warnings } }));
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
