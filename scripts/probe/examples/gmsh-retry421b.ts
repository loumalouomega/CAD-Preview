/** Roadmap 4.21 probe step 2.
 * Run: npm run probe -- scripts/probe/examples/gmsh-retry421b.ts --run
 * A: shipped generateMesh on piston/turbine at unbounded size (throws? empty?).
 * B: daratech — detect crossings on the host tessellation (meshio++
 *    findIntersections), cluster midpoints, retry generate(3) in raw Gmsh
 *    with Ball fields at the centres.
 */
import * as fs from "fs";
import { getOcct, readShape } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { weldTriangleSoup } from "../../../src/meshComponents";
import { getMeshio } from "../../../src/meshioService";
import { getGmsh } from "../../../src/gmshService";
import { generateMesh } from "../../../src/gmshService";
import { addRegionField, setBackgroundMin } from "../../../src/gmshSizingFields";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";
import { TESSELLATION_PRESETS } from "../../../src/tessellationQuality";

console.log = console.error.bind(console);
const origError = console.error.bind(console);
const captured: string[] = [];
console.error = (...args: unknown[]) => { captured.push(args.map(String).join(" ")); };
const say = (o: unknown) => origError(JSON.stringify(o));

async function shippedUnbounded(file: string): Promise<Record<string, unknown>> {
  const r: Record<string, unknown> = { file };
  try {
    const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes: fs.readFileSync(file), format: "step" } as any,
      { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const } as any, []);
    r.ok = true; r.nodes = res.nodeCount; r.elements = res.elementCount; r.warnings = (res.warnings ?? []).slice(0, 3);
  } catch (e) { r.ok = false; r.error = (e as Error).message?.slice(0, 220); }
  r.logTail = captured.slice(-14);
  captured.length = 0;
  return r;
}

async function crossingPoints(file: string): Promise<Array<[number, number, number]>> {
  const oc: any = await getOcct(process.cwd());
  oc.FS.writeFile("/d.step", fs.readFileSync(file));
  const cleanup: Array<{ delete(): void }> = [];
  const shape = readShape(oc, "/d.step", "step", cleanup);
  for (const preset of ["standard", "draft"] as const) {
    const groups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS[preset]);
    const positions: number[] = [];
    const data: number[] = [];
    const triVerts: number[][] = [];
    for (const g of groups) {
      for (const f of g.faces) {
        const p = f.buffers.positions;
        const ix = f.buffers.indices;
        const base = positions.length / 3;
        for (let i = 0; i < p.length; i++) positions.push(p[i]);
        for (let t = 0; t < ix.length; t += 3) {
          const vv = [base + ix[t], base + ix[t + 1], base + ix[t + 2]];
          data.push(...vv);
          triVerts.push(vv);
        }
      }
    }
    origError(JSON.stringify({ preset, tris: triVerts.length }));
    if (triVerts.length > 50000) continue;
    const m: any = await getMeshio();
    const mesh = {
      points: Float64Array.from(positions),
      dim: 3,
      cells: [{ type: "triangle", nodesPerCell: 3, data: Int32Array.from(data) }],
    };
    const res = m.findIntersections(mesh, { segments: false });
    const pairs: ArrayLike<number> = res.pairs ?? [];
    const centres: Array<[number, number, number]> = [];
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const mid: [number, number, number] = [0, 0, 0];
      for (const t of [Number(pairs[i]), Number(pairs[i + 1])]) {
        for (const vi of triVerts[t]) {
          mid[0] += positions[vi * 3] / 6; mid[1] += positions[vi * 3 + 1] / 6; mid[2] += positions[vi * 3 + 2] / 6;
        }
      }
      centres.push(mid);
    }
    return centres;
  }
  return [];
}

function cluster(points: Array<[number, number, number]>, cell: number, cap: number): Array<[number, number, number]> {
  const buckets = new Map<string, Array<[number, number, number]>>();
  for (const p of points) {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
    const arr = buckets.get(k);
    if (arr) arr.push(p); else buckets.set(k, [p]);
  }
  const clusters = [...buckets.values()]
    .map((arr) => arr.reduce<[number, number, number]>((s, p) => [s[0] + p[0] / arr.length, s[1] + p[1] / arr.length, s[2] + p[2] / arr.length], [0, 0, 0]))
    .sort(() => 0);
  return clusters.slice(0, cap);
}

async function retryRaw(file: string, centres: Array<[number, number, number]>, size0: number, label: string): Promise<Record<string, unknown>> {
  const gmsh: any = await getGmsh(process.cwd());
  const r: Record<string, unknown> = { label, centres: centres.length, size0 };
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync(file));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    const fieldTags: number[] = [];
    for (const c of centres) {
      fieldTags.push(addRegionField(gmsh, { name: "retry", kind: "sphere", center: c, radius: size0 * 3, sizeIn: size0 / 2, thickness: size0 }));
    }
    setBackgroundMin(gmsh, fieldTags);
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.model.mesh.generate(3);
    const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    r.tets = els.elementTypes.reduce((s, ty, k) => s + (ty === 4 ? els.nodeTags[k].length / 4 : 0), 0);
    const all = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
    const tc: Record<number, number> = {};
    all.elementTypes.forEach((ty, k) => { tc[ty] = (tc[ty] ?? 0) + all.nodeTags[k].length; });
    r.allTypeNodeCounts = tc;
    r.volumes = gmsh.model.getEntities(3).length;
    r.ok = true;
  } catch (e) { r.ok = false; r.error = (e as Error).message?.slice(0, 220); }
  return r;
}

async function main(): Promise<void> {
  const gmsh0: any = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh0.option.setNumber(k, 1); } catch { /* ignore */ } }
  const out: Record<string, unknown> = {};
  out.pistonShipped = await shippedUnbounded("examples/STP/piston.stp");
  out.turbineShipped = await shippedUnbounded("examples/STP/turbine.stp");
  const centresAll = await crossingPoints("examples/STP/daratech.stp");
  out.daratechCrossingPairs = centresAll.length;
  // diag of daratech via gmsh bbox
  gmsh0.clear(); gmsh0.model.add("m");
  gmsh0.FS.writeFile("/model.step", fs.readFileSync("examples/STP/daratech.stp"));
  gmsh0.model.occ.importShapes("/model.step");
  gmsh0.model.occ.synchronize();
  const bb = gmsh0.model.getBoundingBox(-1, -1) as any;
  const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
  const diag = Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin));
  const size0 = diag / 20;
  out.diag = diag; out.size0 = size0;
  const centres = cluster(centresAll, size0, 8);
  out.clusterCentres = centres;
  out.daratechRetryUnbounded = await retryRaw("examples/STP/daratech.stp", centres, size0, "daratech+balls");
  const tCentresAll = await crossingPoints("examples/STP/turbine.stp");
  out.turbineCrossingPairs = tCentresAll.length;
  const tCentres = cluster(tCentresAll, size0, 8);
  out.turbineRetryUnbounded = await retryRaw("examples/STP/turbine.stp", tCentres, size0, "turbine+balls");
  out.turbineControlUnbounded = await retryRaw("examples/STP/turbine.stp", [], size0, "turbine-control");
  say(out);
}
main().then(() => process.exit(0), (e) => { origError("fatal", (e as Error).stack ?? e); process.exit(1); });
