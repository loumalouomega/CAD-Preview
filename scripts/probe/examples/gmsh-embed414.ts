/** Roadmap 4.14 embedded points/curves probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-embed414.ts --run
 * A: occ.addPoint on a face interior (free point) -> node at the point?
 * B: occ.addPoint inside the volume -> node inside?
 * C: occ.addLine across the volume interior -> nodes/elements along it?
 * D: gmsh.model.mesh.embed(point, in face) / embed(line, in volume)
 * E: physical group on the embedded point/line entities -> MSH names?
 * Diagnostics JSON on stderr.
 */
import * as fs from "fs";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
const out: Record<string, unknown> = {};
const num = (r: unknown): number => (typeof r === "number" ? r : (r as { value: number }).value);

function nodes(gmsh: any): Array<[number, number, number]> {
  const n = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[]; coord: number[] };
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n.nodeTags.length; i++) pts.push([n.coord[3 * i], n.coord[3 * i + 1], n.coord[3 * i + 2]]);
  return pts;
}
function nearestDist(pts: Array<[number, number, number]>, p: [number, number, number]): number {
  let best = Infinity;
  for (const q of pts) best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
  return best;
}
function distToSegment(pts: Array<[number, number, number]>, a: [number, number, number], b: [number, number, number]): { onLine: number; total: number } {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  let on = 0;
  for (const q of pts) {
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1] + (q[2] - a[2]) * ab[2]) / len2));
    const proj = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
    if (Math.hypot(q[0] - proj[0], q[1] - proj[1], q[2] - proj[2]) < 1e-6) on++;
  }
  return { onLine: on, total: pts.length };
}
function elementCounts(gmsh: any): Record<string, number> {
  const els = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
  const counts: Record<string, number> = {};
  els.elementTypes.forEach((ty, k) => { counts[ty] = (counts[ty] ?? 0) + els.nodeTags[k].length / (ty === 5 ? 8 : ty === 6 ? 6 : ty === 4 ? 4 : ty === 3 ? 4 : ty === 1 ? 2 : 3); });
  return counts;
}

async function freshBlock(gmsh: any): Promise<{ faceTag: number; volTag: number }> {
  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", fs.readFileSync("examples/STP/block.stp"));
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  const dt = gmsh.model.getEntities(2).dimTags as number[];
  let faceTag = -1;
  for (let i = 1; i < dt.length; i += 2) {
    const bb = gmsh.model.getBoundingBox(2, dt[i]) as any;
    if (Math.abs(num(bb.zmin) + 2.5) < 1e-5 && Math.abs(num(bb.zmax) + 2.5) < 1e-5) faceTag = dt[i];
  }
  const vols = gmsh.model.getEntities(3).dimTags as number[];
  gmsh.option.setNumber("Mesh.MeshSizeMax", 1);
  gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
  return { faceTag, volTag: vols[1] };
}

async function partA(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "A-face-point-occ" };
  try {
    const { volTag } = await freshBlock(gmsh);
    const pt = gmsh.model.occ.addPoint(0.3, -0.7, -2.5, 1);
    gmsh.model.occ.synchronize();
    r.pointTag = pt;
    gmsh.model.mesh.generate(3);
    const pts = nodes(gmsh);
    r.nearestNodeDist = nearestDist(pts, [0.3, -0.7, -2.5]);
    r.counts = elementCounts(gmsh);
    void volTag;
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partB(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "B-volume-point-occ" };
  try {
    await freshBlock(gmsh);
    const pt = gmsh.model.occ.addPoint(0.4, 0.6, 0.8, 1);
    gmsh.model.occ.synchronize();
    r.pointTag = pt;
    gmsh.model.mesh.generate(3);
    const pts = nodes(gmsh);
    r.nearestNodeDist = nearestDist(pts, [0.4, 0.6, 0.8]);
    r.counts = elementCounts(gmsh);
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partC(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "C-volume-line-occ" };
  try {
    await freshBlock(gmsh);
    const p1 = gmsh.model.occ.addPoint(-1, -1, 0, 1);
    const p2 = gmsh.model.occ.addPoint(1, 1, 0, 1);
    const line = gmsh.model.occ.addLine(p1, p2);
    gmsh.model.occ.synchronize();
    r.lineTag = line;
    gmsh.model.mesh.generate(3);
    const pts = nodes(gmsh);
    r.along = distToSegment(pts, [-1, -1, 0], [1, 1, 0]);
    r.counts = elementCounts(gmsh);
    // line elements on the embedded curve entity
    const els = gmsh.model.mesh.getElements(1, line) as { elementTypes: number[]; nodeTags: number[][] };
    r.lineElements = els.elementTypes.map((ty, k) => ({ ty, n: els.nodeTags[k].length / 2 }));
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partD(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "D-mesh.embed" };
  try {
    const { faceTag, volTag } = await freshBlock(gmsh);
    const pt = gmsh.model.occ.addPoint(0.3, -0.7, -2.5, 1);
    const p1 = gmsh.model.occ.addPoint(-1, -1, 0, 1);
    const p2 = gmsh.model.occ.addPoint(1, 1, 0, 1);
    const line = gmsh.model.occ.addLine(p1, p2);
    gmsh.model.occ.synchronize();
    r.faceTag = faceTag; r.volTag = volTag; r.pt = pt; r.line = line;
    try { gmsh.model.mesh.embed(0, [pt], 2, faceTag); r.embedPoint = "ok"; } catch (e) { r.embedPoint = (e as Error).message; }
    try { gmsh.model.mesh.embed(1, [line], 3, volTag); r.embedLine = "ok"; } catch (e) { r.embedLine = (e as Error).message; }
    gmsh.model.mesh.generate(3);
    const pts = nodes(gmsh);
    r.pointDist = nearestDist(pts, [0.3, -0.7, -2.5]);
    r.along = distToSegment(pts, [-1, -1, 0], [1, 1, 0]);
    r.counts = elementCounts(gmsh);
  } catch (e) { r.error = (e as Error).message ?? String(e); }
  return r;
}

async function partE(gmsh: any): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { part: "E-physical-groups" };
  try {
    await freshBlock(gmsh);
    const pt = gmsh.model.occ.addPoint(0.4, 0.6, 0.8, 1);
    const p1 = gmsh.model.occ.addPoint(-1, -1, 0, 1);
    const p2 = gmsh.model.occ.addPoint(1, 1, 0, 1);
    const line = gmsh.model.occ.addLine(p1, p2);
    gmsh.model.occ.synchronize();
    const g0 = gmsh.model.addPhysicalGroup(0, [pt], -1, "SensorPt");
    gmsh.model.setPhysicalName(0, g0, "SensorPt");
    const g1 = gmsh.model.addPhysicalGroup(1, [line], -1, "WeldLine");
    gmsh.model.setPhysicalName(1, g1, "WeldLine");
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3);
    gmsh.write("/e.msh");
    const text = gmsh.FS.readFile("/e.msh", { encoding: "utf8" }) as string;
    r.physicalNames = [...text.matchAll(/^\d+ \d+ "[^"]*"/gm)].map((m) => m[0]);
    r.hasSensor = text.includes("SensorPt");
    r.hasWeld = text.includes("WeldLine");
    const pts = nodes(gmsh);
    r.pointDist = nearestDist(pts, [0.4, 0.6, 0.8]);
    r.along = distToSegment(pts, [-1, -1, 0], [1, 1, 0]);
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
