/** Roadmap 4.13 swept-hexahedra probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-swept-hex.ts --run
 * Tests: (A) geo-kernel quad face meshed in 2D, extruded with layers +
 * recombine -> hex volume/entities vs analytic; (B) drilled plate (face
 * with a circular hole) the same way; (C) whether geo.extrude accepts an
 * OCC-imported surface entity (kernel mixing).
 * Diagnostics are JSON on stderr. Exit 0 = probes completed, not gate pass.
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out: Record<string, unknown> = {};
const num = (r: unknown): number => (typeof r === "number" ? r : (r as { value: number }).value);

function nodeMap(gmsh: any): Map<number, number[]> {
  const nodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const pos = new Map<number, number[]>();
  nodes.nodeTags.forEach((t, i) => pos.set(t, [nodes.coord[3 * i], nodes.coord[3 * i + 1], nodes.coord[3 * i + 2]]));
  return pos;
}
function hexVolume(nodes: Map<number, number[]>, tags: number[]): number {
  // signed volume via 12-triangle fan decomposition around node0? Use divergence
  // over 6 quad faces (each split in 2 tris): sum dot(a, cross(b,c))/6.
  const quads = [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  let vol = 0;
  for (const q of quads) {
    const P = q.map((i) => nodes.get(tags[i])!);
    for (const tri of [[0, 1, 2], [0, 2, 3]]) {
      const [a, b, c] = tri.map((i) => P[i]);
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return vol;
}
function wedgeVolume(nodes: Map<number, number[]>, tags: number[]): number {
  // wedge: bottom tri (0,1,2), top tri (3,4,5). Decompose into 3 tets.
  const P = tags.map((t) => nodes.get(t)!);
  const tets = [[0, 1, 2, 3], [1, 2, 3, 4], [2, 5, 3, 4]];
  let vol = 0;
  for (const tet of tets) {
    const [a, b, c, d] = tet.map((i) => P[i]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    vol += (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[0] * w[2]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
  }
  return vol;
}
function elementReport(gmsh: any): Record<string, unknown> {
  const els = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
  const pos = nodeMap(gmsh);
  const counts: Record<string, number> = {};
  let vol = 0;
  els.elementTypes.forEach((ty, k) => {
    counts[ty] = (counts[ty] ?? 0) + els.nodeTags[k].length / (ty === 5 ? 8 : ty === 6 ? 6 : ty === 4 ? 4 : ty === 3 ? 4 : ty === 1 ? 2 : 3);
    if (ty === 5) for (let i = 0; i + 8 <= els.nodeTags[k].length; i += 8) vol += hexVolume(pos, els.nodeTags[k].slice(i, i + 8));
    if (ty === 6) for (let i = 0; i + 6 <= els.nodeTags[k].length; i += 6) vol += wedgeVolume(pos, els.nodeTags[k].slice(i, i + 6));
  });
  return { counts, hexWedgeVolume: vol, nodes: pos.size };
}

async function partA(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "A-block" };
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.model.geo.addPoint(-1.5, -2, 0, 1); gmsh.model.geo.addPoint(1.5, -2, 0, 1);
    gmsh.model.geo.addPoint(1.5, 2, 0, 1); gmsh.model.geo.addPoint(-1.5, 2, 0, 1);
    const l1 = gmsh.model.geo.addLine(1, 2), l2 = gmsh.model.geo.addLine(2, 3);
    const l3 = gmsh.model.geo.addLine(3, 4), l4 = gmsh.model.geo.addLine(4, 1);
    const loop = gmsh.model.geo.addCurveLoop([l1, l2, l3, l4]);
    const surf = gmsh.model.geo.addPlaneSurface([loop]);
    gmsh.model.geo.synchronize();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 1);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(2);
    const before = elementReport(gmsh);
    r.surface2d = before;
    const extr = gmsh.model.geo.extrude([2, surf], 0, 0, 5, [5], [1], true);
    r.extrudeOut = extr;
    gmsh.model.geo.synchronize();
    gmsh.model.mesh.generate(3);
    const after = elementReport(gmsh);
    r.after3d = after;
    r.analyticVolume = 60;
    r.relErr = Math.abs(Math.abs((after.hexWedgeVolume as number)) - 60) / 60;
    r.entities3d = (gmsh.model.getEntities(3).dimTags as number[]).length / 2;
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partB(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "B-drilled-plate" };
  try {
    gmsh.clear(); gmsh.model.add("m");
    // plate 12x8, hole r=1.5 at (1,0.5), thickness 3 (z), analytic vol = (96 - pi*1.5^2)*3
    const P = (x: number, y: number) => gmsh.model.geo.addPoint(x, y, 0, 1);
    const p1 = P(-6, -4), p2 = P(6, -4), p3 = P(6, 4), p4 = P(-6, 4);
    const outer = gmsh.model.geo.addCurveLoop([gmsh.model.geo.addLine(p1, p2), gmsh.model.geo.addLine(p2, p3), gmsh.model.geo.addLine(p3, p4), gmsh.model.geo.addLine(p4, p1)]);
    const c1 = P(1 - 1.5, 0.5), c2 = P(1 + 1.5, 0.5), cc = P(1, 0.5);
    const a1 = gmsh.model.geo.addCircleArc(c1, cc, c2), a2 = gmsh.model.geo.addCircleArc(c2, cc, c1);
    const hole = gmsh.model.geo.addCurveLoop([a1, a2]);
    const surf = gmsh.model.geo.addPlaneSurface([outer, hole]);
    gmsh.model.geo.synchronize();
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0.5);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.model.mesh.generate(2);
    r.surface2dCounts = elementReport(gmsh).counts;
    gmsh.model.geo.extrude([2, surf], 0, 0, 3, [3], [1], true);
    gmsh.model.geo.synchronize();
    try {
      gmsh.model.mesh.generate(3);
    } catch (e) {
      r.layeredExtrudeError = (e as Error).message;
      r.afterLayeredError = elementReport(gmsh).counts;
    }
    const after = elementReport(gmsh);
    r.after3d = after;
    r.analyticVolume = (96 - Math.PI * 2.25) * 3;
    r.relErr = Math.abs(Math.abs(after.hexWedgeVolume as number) - (r.analyticVolume as number)) / (r.analyticVolume as number);
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partC(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "C-occ-face-geo-extrude" };
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/block.stp"));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const dt = gmsh.model.getEntities(2).dimTags as number[]; const faces = dt.filter((_: number, i: number) => i % 2 === 1);
    r.faceTags = faces;
    let bottom = -1;
    for (const t of faces) {
      const bb = gmsh.model.getBoundingBox(2, t) as { xmin: unknown; ymin: unknown; zmin: unknown; xmax: unknown; ymax: unknown; zmax: unknown };
      const b = [num(bb.xmin), num(bb.ymin), num(bb.zmin), num(bb.xmax), num(bb.ymax), num(bb.zmax)];
      r[`bb${t}`] = b;
      if (Math.abs(b[2] + 2.5) < 1e-5 && Math.abs(b[5] + 2.5) < 1e-5 && b[3] - b[0] > 2.9) bottom = t;
    }
    r.bottomFace = bottom;
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 1);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.model.mesh.generate(2);
    r.surface2dCounts = elementReport(gmsh).counts;
    try {
      const extr = gmsh.model.geo.extrude([2, bottom], 0, 0, 5, [5], [1], true);
      r.geoExtrudeResult = extr;
      gmsh.model.geo.synchronize();
      gmsh.model.mesh.generate(3);
      r.after3d = elementReport(gmsh);
    } catch (e) { r.geoExtrudeError = (e as Error).message ?? String(e); }
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partD(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "D-occ-mesh-then-extrude" };
  try {
    gmsh.clear(); gmsh.model.add("m");
    const box = gmsh.model.occ.addBox(-1.5, -2, -2.5, 3, 4, 5);
    gmsh.model.occ.synchronize();
    const dt = gmsh.model.getEntities(2).dimTags as number[]; const faces = dt.filter((_: number, i: number) => i % 2 === 1);
    let bottom = -1;
    for (const ft of faces) {
      const bb = gmsh.model.getBoundingBox(2, ft) as any;
      if (Math.abs(num(bb.zmin) + 2.5) < 1e-5 && Math.abs(num(bb.zmax) + 2.5) < 1e-5 && num(bb.xmax) - num(bb.xmin) > 2.9) bottom = ft;
    }
    r.bottomFace = bottom; r.boxTag = box;
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 1);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.option.setNumber("Mesh.Algorithm", 8);
    gmsh.model.mesh.generate(2);
    r.surface2dCounts = elementReport(gmsh).counts;
    // Remove the original volume (faces stay), then extrude the meshed bottom face.
    try { gmsh.model.occ.remove([3, box], false); r.removeVolume = "ok"; } catch (e) { r.removeVolume = (e as Error).message; }
    gmsh.model.occ.synchronize();
    try {
      const extr = gmsh.model.occ.extrude([2, bottom], 0, 0, 5, [5], [1], true);
      r.occExtrudeOut = extr;
      gmsh.model.occ.synchronize();
      gmsh.model.mesh.generate(3);
      const after = elementReport(gmsh);
      r.after3d = after;
      r.relErr = Math.abs(Math.abs(after.hexWedgeVolume as number) - 60) / 60;
      r.entities3d = (gmsh.model.getEntities(3).dimTags as number[]).length / 2;
    } catch (e) { r.occExtrudeError = (e as Error).message ?? String(e); }
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partE(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "E-occ-drilled-plate" };
  try {
    gmsh.clear(); gmsh.model.add("m");
    const box = gmsh.model.occ.addBox(-6, -4, 0, 12, 8, 3);
    const cyl = gmsh.model.occ.addCylinder(1, 0.5, -0.5, 0, 0, 4, 1.5);
    gmsh.model.occ.synchronize();
    r.boxTag = box; r.cylTag = cyl;
    const cut = gmsh.model.occ.cut([3, box], [3, cyl]);
    gmsh.model.occ.synchronize();
    r.cutOut = cut.outDimTags;
    const vol = (cut.outDimTags as number[])[1];
    const occVol = num(gmsh.model.occ.getMass(3, vol));
    r.occVolume = occVol;
    r.analyticVolume = (96 - Math.PI * 2.25) * 3;
    const dt = gmsh.model.getEntities(2).dimTags as number[];
    const faces = dt.filter((_: number, i: number) => i % 2 === 1);
    let bottom = -1;
    for (const ft of faces) {
      const bb = gmsh.model.getBoundingBox(2, ft) as any;
      if (Math.abs(num(bb.zmin)) < 1e-5 && Math.abs(num(bb.zmax)) < 1e-5 && num(bb.xmax) - num(bb.xmin) > 11) bottom = ft;
    }
    r.bottomFace = bottom; r.faceTags = faces;
    gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0.5);
    gmsh.option.setNumber("Mesh.RecombineAll", 1);
    gmsh.model.mesh.generate(2);
    r.surface2dCounts = elementReport(gmsh).counts;
    try { gmsh.model.occ.remove([3, vol], false); r.removeVolume = "ok"; } catch (e) { r.removeVolume = (e as Error).message; }
    gmsh.model.occ.synchronize();
    try {
      const extr = gmsh.model.occ.extrude([2, bottom], 0, 0, 3, [3], [1], true);
      r.occExtrudeOut = extr;
      gmsh.model.occ.synchronize();
      gmsh.model.mesh.generate(3);
      const after = elementReport(gmsh);
      r.after3d = after;
      r.relErr = Math.abs(Math.abs(after.hexWedgeVolume as number) - occVol) / occVol;
      r.entities3d = (gmsh.model.getEntities(3).dimTags as number[]).length / 2;
      // boundary correlation check: MSH round-trip entity tags survive? write+read counts by entity
      gmsh.option.setNumber("Mesh.SaveAll", 1);
      gmsh.write("/tmp/swept.msh");
      r.mshBytes = fs.statSync("/tmp/swept.msh").size;
    } catch (e) { r.occExtrudeError = (e as Error).message ?? String(e); }
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  out.A = await partA(gmsh);
  out.B = await partB(gmsh);
  out.C = await partC(gmsh);
  out.D = await partD(gmsh);
  out.E = await partE(gmsh);
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).message ?? e); process.exit(1); });
