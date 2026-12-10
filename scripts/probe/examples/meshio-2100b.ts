/** meshio++ 21.0.1 probe, round 2: surface-query handle, meshOperator/transferOperator modes,
 * geodesicVoronoi in range, IGA extras over the real CAD JSON side channel, format detection.
 * Run: npm run probe -- scripts/probe/examples/meshio-2100b.ts --run */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);

const show = (label: string, v: unknown): void =>
  console.error(
    label,
    JSON.stringify(
      v,
      (_k, x) => (typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? (Array.from(x as never as number[]).length <= 16 ? Array.from(x as never as number[]) : `${(x as { length?: number }).constructor.name}[${(x as { length?: number }).length}]`) : x),
      1
    ).slice(0, 700)
  );

const attempt = async (label: string, f: () => unknown): Promise<any> => {
  const t0 = Date.now();
  try {
    const r = await f();
    show(`OK   ${label} (${Date.now() - t0} ms)`, r);
    return r;
  } catch (e) {
    console.error(`FAIL ${label} (${Date.now() - t0} ms):`, (e as Error)?.message ?? e);
    return undefined;
  }
};

const brief = (mm: any) => ({
  pts: mm.points.length / mm.dim,
  cells: mm.cells.map((b: any) => [b.type, b.data.length / (b.nodesPerCell ?? 1)]),
  pd: Object.keys(mm.point_data ?? {}),
  cd: Object.keys(mm.cell_data ?? {}),
});
const r = (x: any) => (x?.mesh ? { ...x, mesh: brief(x.mesh) } : x);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  m.FS.writeFile("/c.stl", new Uint8Array(fs.readFileSync("examples/STL/cube.stl")));
  const cube = m.readMesh("/c.stl", "stl");
  m.FS.unlink("/c.stl");
  const fine = m.refine(cube, 2, false);
  const nVerts = fine.points.length / fine.dim;

  // The surface query handle: built once, queried many times (its own castRays/closestPoints).
  await attempt("createSurfaceQuery + free", () => {
    const q = m.createSurfaceQuery(fine);
    const down = q.castRays([5, 5, 20], [0, 0, -1], 100);
    const inside = q.castRays([5, 5, 5], [0, 0, 1], 100, true);
    const near = q.closestPoints([20, 20, 20]);
    const out = { numTriangles: q.numTriangles, downHits: down.numHits, insideHits: inside.numHits, firstDist: Array.from(down.distance.slice(0, 2)), nearDist: Array.from(near.distance.slice(0, 2)) };
    q.free();
    return out;
  });
  await attempt("locatePoints outside tolerance", () => m.locatePoints(fine, [5, 5, 5, 50, 0, 0], 1e-9));

  await attempt("geodesicVoronoi vertices 0 and 1", () => r(m.geodesicVoronoi(fine, { sources: [0, 1], attachCellLabels: true })));
  await attempt("shortestPath 0→1 (edge exists, expect ~edge length)", () => r(m.shortestPath(fine, { source: 0, target: 1 })));
  await attempt("meshOperator kind=mass", () => m.meshOperator(fine, { kind: "mass" }));
  await attempt("meshOperator kind=adjacency", () => m.meshOperator(fine, { kind: "adjacency" }));
  const coarseMesh = m.refine(cube, 1, false);
  await attempt("transferOperator mode=nested", () => m.transferOperator(coarseMesh, fine, { mode: "nested" }));
  await attempt("transferOperator mode=auto", () => m.transferOperator(coarseMesh, fine, { mode: "auto" }));

  // Format detection over real fixtures: ambiguous extensions are a shipped
  // caveat today (.msh/.inp/.bdf/.rst), so `detect` deciding by CONTENT is
  // the adoption question.
  m.FS.writeFile("/a.bdf", fs.readFileSync("examples/Nastran/block-tets.bdf"));
  await attempt("detect(bdf bytes at .bdf)", () => m.detect("/a.bdf"));
  m.FS.writeFile("/b.dat", fs.readFileSync("examples/Nastran/block-tets.bdf"));
  await attempt("detect(bdf bytes at .dat)", () => m.detect("/b.dat"));
  const vtkBytes = fs.readFileSync("examples/VTK/cube.vtk");
  m.FS.writeFile("/c.dat", vtkBytes);
  await attempt("detect(vtk bytes at .dat)", () => m.detect("/c.dat"));
  m.FS.writeFile("/d.msh", fs.readFileSync("examples/MDPA/simple-cube.mdpa").length ? fs.readFileSync("examples/MDPA/simple-cube.mdpa") : vtkBytes);
  await attempt("detect(mdpa bytes at .msh)", () => m.detect("/d.msh"));
  try { m.FS.unlink("/a.bdf"); m.FS.unlink("/b.dat"); m.FS.unlink("/c.dat"); m.FS.unlink("/d.msh"); } catch { /* ignore */ }

  // OpenFOAM cloud: no case here, but confirm the error shape.
  await attempt("readOpenfoamCloud missing case", () => m.readOpenfoamCloud("/no-case", "U", { lenient: true }));

  // IGA extras over the real CAD JSON side channel (the same route iga_* uses).
  m.FS.writeFile("/cad.json", fs.readFileSync("examples/CadJson/cube.cad.json"));
  const selective = m.readMeshSelective("/cad.json", { format: "cad_json", info: true });
  const info = selective.info;
  show("cad_json info keys", info ? Object.keys(info) : null);
  if (info?.format === "cad_json") {
    await attempt("igaBezierExtract patch 0", () => brief(m.igaBezierExtract(info, 0)));
    await attempt("igaClosestPoint patch 0 at (5,5,5)", () => m.igaClosestPoint(info, 0, [5, 5, 5]));
    await attempt("igaRemoveKnots whole model", () => r(m.igaRemoveKnots(info, { tolerance: 1e-9 })));
    const patches = (info.faces ?? info.patches ?? []).length;
    show("info faces/patches", patches);
    await attempt("igaRemoveKnots aggressive", () => r(m.igaRemoveKnots(info, { tolerance: 1e-4 })));
  } else {
    console.error("no cad_json side channel from cube.cad.json");
  }
  try { m.FS.unlink("/cad.json"); } catch { /* ignore */ }

  show("vertices on fine cube", nVerts);
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
