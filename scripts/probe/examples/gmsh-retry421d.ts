/** 4.21 probe part 2 (fresh attempts with resetGmsh between):
 * piston + turbine crossing detection and Ball retry.
 * Run: npm run probe -- scripts/probe/examples/gmsh-retry421d.ts --run
 */
import * as fs from "fs";
import { getOcct, readShape } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { TESSELLATION_PRESETS } from "../../../src/tessellationQuality";
import { getMeshio } from "../../../src/meshioService";
import { getGmsh, resetGmsh } from "../../../src/gmshService";
import { addRegionField, setBackgroundMin } from "../../../src/gmshSizingFields";

console.log = console.error.bind(console);
const say = (o: unknown) => console.error(JSON.stringify(o));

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
    if (triVerts.length > 50000) continue;
    const m: any = await getMeshio();
    const mesh = { points: Float64Array.from(positions), dim: 3, cells: [{ type: "triangle", nodesPerCell: 3, data: Int32Array.from(data) }] };
    const res = m.findIntersections(mesh, { segments: false });
    const pairs: ArrayLike<number> = res.pairs ?? [];
    const centres: Array<[number, number, number]> = [];
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const mid: [number, number, number] = [0, 0, 0];
      for (const t of [Number(pairs[i]), Number(pairs[i + 1])]) {
        for (const vi of triVerts[t]) { mid[0] += positions[vi * 3] / 6; mid[1] += positions[vi * 3 + 1] / 6; mid[2] += positions[vi * 3 + 2] / 6; }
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
  return [...buckets.values()]
    .map((arr) => arr.reduce<[number, number, number]>((s, p) => [s[0] + p[0] / arr.length, s[1] + p[1] / arr.length, s[2] + p[2] / arr.length], [0, 0, 0]))
    .slice(0, cap);
}

async function attempt(file: string, centres: Array<[number, number, number]>, size0: number): Promise<Record<string, unknown>> {
  resetGmsh();
  const gmsh: any = await getGmsh(process.cwd());
  const r: Record<string, unknown> = { centres: centres.length };
  try {
    gmsh.clear(); gmsh.model.add("m");
    gmsh.FS.writeFile("/model.step", fs.readFileSync(file));
    gmsh.model.occ.importShapes("/model.step");
    gmsh.model.occ.synchronize();
    if (centres.length > 0) {
      const tags: number[] = [];
      for (const c of centres) tags.push(addRegionField(gmsh, { name: "retry", kind: "sphere", center: c, radius: size0 * 3, sizeIn: size0 / 2, thickness: size0 }));
      setBackgroundMin(gmsh, tags);
    }
    gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
    gmsh.option.setNumber("Mesh.Algorithm3D", 1);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    gmsh.model.mesh.generate(3);
    const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    r.tets = els.elementTypes.reduce((s, ty, k) => s + (ty === 4 ? els.nodeTags[k].length / 4 : 0), 0);
    r.ok = true;
  } catch (e) { r.ok = false; r.error = (e as Error).message?.slice(0, 160); }
  return r;
}

async function diagOf(file: string): Promise<number> {
  resetGmsh();
  const gmsh: any = await getGmsh(process.cwd());
  gmsh.clear(); gmsh.model.add("m");
  gmsh.FS.writeFile("/model.step", fs.readFileSync(file));
  gmsh.model.occ.importShapes("/model.step");
  gmsh.model.occ.synchronize();
  const bb = gmsh.model.getBoundingBox(-1, -1) as any;
  const num = (v: unknown) => (typeof v === "number" ? v : (v as any).value);
  return Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin));
}

async function main(): Promise<void> {
  const out: Record<string, unknown> = {};
  for (const f of ["examples/STP/piston.stp", "examples/STP/turbine.stp"]) {
    const diag = await diagOf(f);
    const size0 = diag / 20;
    const all = await crossingPoints(f);
    const centres = cluster(all, size0, 8);
    out[f] = {
      diag, size0, crossingPairs: all.length, clusters: centres.length,
      control: await attempt(f, [], size0),
      withBalls: await attempt(f, centres, size0),
    };
  }
  say(out);
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
