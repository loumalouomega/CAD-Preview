/** meshio++ 21.0.1 probe, round 4: CutCells is in the build (hasCutcells() true) —
 * cutLevelSet / cutQuadrature on a tet mesh, plus the format counts.
 * Run: npm run probe -- scripts/probe/examples/meshio-2100d.ts --run */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);
const show = (label: string, v: unknown): void =>
  console.error(label, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? Array.from(x as never as number[]).slice(0, 8) : x), 1).slice(0, 600));
const attempt = async (label: string, f: () => unknown): Promise<any> => {
  const t0 = Date.now();
  try { const r = await f(); show(`OK   ${label} (${Date.now() - t0} ms)`, r); return r; }
  catch (e) { console.error(`FAIL ${label} (${Date.now() - t0} ms):`, (e as Error)?.message ?? e); return undefined; }
};
const brief = (mm: any) => ({ pts: mm.points.length / mm.dim, cells: mm.cells.map((b: any) => [b.type, b.data.length / (b.nodesPerCell ?? 1)]), pd: Object.keys(mm.point_data ?? {}), cd: Object.keys(mm.cell_data ?? {}) });
const r = (x: any) => (x?.mesh ? { ...x, mesh: brief(x.mesh) } : x);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const formats = m.availableFormats() as { readers: string[]; writers: string[] };
  show("format counts", { readers: formats.readers.length, writers: formats.writers.length });

  // A tet volume mesh: octreemesh's graded tets on the cube skin (the proven route).
  m.FS.writeFile("/c.stl", new Uint8Array(fs.readFileSync("examples/STL/cube.stl")));
  const cube = m.readMesh("/c.stl", "stl");
  m.FS.unlink("/c.stl");
  // A mixed hex/pyramid/tet volume mesh via the shipped octree call shape
  // (octreeService.ts) — cube.stp pins 1000 cells at level 4.
  const skin = m.refine(cube, 1, false);
  const oc = m.octree(
    skin, null, 0, 4, null, undefined, undefined, 3, undefined,
    "face", "inside", undefined, undefined, undefined, undefined, undefined, "templates", 0
  );
  const tets = oc.mesh ?? oc;
  show("octree mesh", brief(tets));

  // Plane level set through the middle: the two halves' cells with parent ids.
  await attempt("cutLevelSet plane z=5 (origin,normal)", () => r(m.cutLevelSet(tets, { planes: [[5, 5, 5, 0, 0, 1]], recordParentIds: true })));
  await attempt("cutQuadrature order 2", () => r(m.cutQuadrature(tets, { planes: [[5, 5, 5, 0, 0, 1]], order: 2, recordParentIds: true })));
  const cut = m.cutLevelSet(tets, { planes: [[5, 5, 5, 0, 0, 1]], recordParentIds: true });
  const cutMesh = cut.mesh ?? cut;
  const pd = cutMesh.cell_data?.["quadrature:parent_cell"] ?? cutMesh.cell_data?.["cut:parent_cell"];
  show("cut cell_data", pd ? "present" : Object.keys(cutMesh.cell_data ?? {}));
  // Volume check: the cut pieces' parent cells should reproduce the whole (a parity fact, not certified).
  try { m.FS.writeFile("/cut.vtu", m.writeMesh ? m.writeMesh(cutMesh, "/cut.vtu", "vtu") : new Uint8Array(0)); } catch (e) { console.error("write cut:", (e as Error).message); }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
