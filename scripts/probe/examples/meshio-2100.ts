/** Live probe of the meshio++ 21.0.1 additions (mesh booleans, rays/queries, field/CRS metadata,
 * point-cloud ops, IGA extras, solver-transfer operators).
 * Run: npm run probe -- scripts/probe/examples/meshio-2100.ts --run */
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
  regions: (mm.regions ?? []).length,
});
const r = (x: any) => (x?.mesh ? { ...x, mesh: brief(x.mesh) } : x);
const shift = (mm: any, d: number) => ({
  ...mm,
  points: Float64Array.from(mm.points, (v: number, i: number) => (i % 3 === 0 ? v + d : v)),
});

async function main(): Promise<void> {
  const m: any = await getMeshio();
  console.error("version facts");
  show("gates", {
    hasBooleanProvider: m.hasBooleanProvider(),
    hasCutcells: m.hasCutcells(),
    hasNetgen: m.hasNetgen(),
    hasMmg: m.hasMmg(),
    hasKahip: m.hasKahip(),
    partitioners: m.graphPartitionerNames(),
  });
  const formats: string[] = m.availableFormats();
  const reads: string[] = m.readableFormats ? m.readableFormats() : formats;
  show("formats", { total: formats.length, detectable: formats.length });

  m.FS.writeFile("/c.stl", new Uint8Array(fs.readFileSync("examples/STL/cube.stl")));
  const cube = m.readMesh("/c.stl", "stl");
  m.FS.unlink("/c.stl");
  const fine = m.refine(cube, 2, false); // 10 mm cube, ~3× refined skin
  show("cube skin", brief(fine));

  // ── booleans ─────────────────────────────────────────────────────────
  await attempt("meshBoolean union(cube, shifted cube) — expect 11000-ish volume", () => {
    const x = m.meshBoolean(fine, shift(fine, 5), { op: "union" });
    return { ...r(x), note: x.mesh };
  });
  await attempt("meshBoolean intersection — expect a 5 mm slab", () => r(m.meshBoolean(fine, shift(fine, 5), { op: "intersection" })));
  await attempt("meshBoolean difference", () => r(m.meshBoolean(fine, shift(fine, 5), { op: "difference" })));

  // ── queries on the skin ──────────────────────────────────────────────
  await attempt("castRays from above, 1 ray down — expect a hit", () => m.castRays(fine, [5, 5, 20], [0, 0, -1], 100));
  await attempt("castRays allHits from inside", () => m.castRays(fine, [5, 5, 5], [0, 0, 1], 100, undefined, true));
  await attempt("closestPoints cube corner set", () => m.closestPoints([0, 0, 0, 10, 10, 10]));
  await attempt("locatePoints origin + mid + outside", () => m.locatePoints(fine, [5, 5, 5, 15, 5, 5, 50, 0, 0], 1e-6));
  await attempt("createSurfaceQuery", () => m.createSurfaceQuery(fine));
  const q = m.createSurfaceQuery(fine);
  await attempt("castRays through the query object", () => m.castRays(q, [5, 5, 20], [0, 0, -1], 100));

  // ── mass/units/metadata ──────────────────────────────────────────────
  await attempt("massProperties skin (shell)", () => m.massProperties(fine));
  await attempt("massProperties density 7.85 about centroid", () => m.massProperties(fine, 7.85, undefined, undefined, undefined, "centroid"));
  await attempt("fieldUnit nonexistent (expect null)", () => m.fieldUnit(fine, "nope"));
  await attempt("setFieldUnit + fieldUnit round trip", () => {
    const withUnit = m.setFieldUnit(fine, "deviation:distance" in (fine.point_data ?? {}) ? "deviation:distance" : Object.keys(fine.point_data ?? {})[0] ?? "x", "mm");
    return m.fieldUnit(withUnit, Object.keys(fine.point_data ?? {})[0] ?? "x");
  });
  await attempt("convertUnits mm -> cm", () => r(m.convertUnits(fine, { system: "cm-g-s" })));
  await attempt("changeBasis default", () => r(m.changeBasis(fine, {})));
  await attempt("meshCrs (expect null/empty)", () => m.meshCrs(fine));
  await attempt("setMeshCrs EPSG:4326 + read back", () => m.meshCrs(m.setMeshCrs(fine, "EPSG:4326")));

  // ── point-cloud ops ──────────────────────────────────────────────────
  const cloud = m.subdivideSurface(fine, { levels: 1 });
  await attempt("subdivideSurface loop 1", () => r(cloud));
  await attempt("subsamplePoints farthest 100", () => r(m.subsamplePoints(cloud.mesh ?? cloud, { count: 100, method: "farthest", recordIds: true })));
  const cloudMesh = cloud.mesh ?? cloud;
  const noisy = { ...cloudMesh, points: Float64Array.from(cloudMesh.points, (v: number, i: number) => v + (i % 3 === 2 && Math.random() < 0.1 ? 0.2 : 0)) };
  await attempt("filterPoints statistical", () => r(m.filterPoints(noisy, { statisticalK: 8 })));
  await attempt("denoiseSurface bilateral", () => r(m.denoiseSurface(noisy, { method: "bilateral", vertexIterations: 2 })));
  await attempt("smoothField (no array, expect throw)", () => m.smoothField(fine, { array: "nope" }));

  // ── path/geodesic/analysis ───────────────────────────────────────────
  await attempt("shortestPath corner to corner", () => r(m.shortestPath(fine, { source: 0, target: 3 })));
  await attempt("geodesicVoronoi 2 sources", () => r(m.geodesicVoronoi(fine, { sources: [0, 100], attachCellLabels: true })));
  await attempt("extractSkeleton", () => r(m.extractSkeleton(fine, { maxIterations: 3 })));
  await attempt("spectralDescriptors HKS 4 modes", () => r(m.spectralDescriptors(fine, { numModes: 4 })));
  await attempt("criticalPoints (no array, expect throw)", () => m.criticalPoints(fine, { array: "nope" }));
  await attempt("streamlines (no array, expect throw)", () => m.streamlines(fine, { array: "nope" }));

  // ── deformation ──────────────────────────────────────────────────────
  await attempt("deformRbf lift one corner", () =>
    r(m.deformRbf(fine, { controlPoints: [0, 0, 10, 10, 0, 10], displacements: [0, 0, 2, 0, 0, 2] }))
  );
  await attempt("deformFfd uniform bulge", () => r(m.deformFfd(fine, { gridDims: [2, 2, 2], displacements: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] })));

  // ── solver/transfer/partition ────────────────────────────────────────
  const coarseMesh = m.refine(cube, 1, false);
  await attempt("meshOperator coarse->fine P1", () => m.meshOperator(coarseMesh, { kind: "P1" }));
  await attempt("transferOperator coarse→fine", () => m.transferOperator(coarseMesh, fine, { mode: "prolongation" }));
  await attempt("mergePartitions two halves", () => r(m.mergePartitions([fine, shift(fine, 10)], true)));
  await attempt("attachFvmQuality (plain skin)", () => r(m.attachFvmQuality(fine)));
  await attempt("undoGreenFine (plain skin, expect throw/no-op)", () => r(m.undoGreenFine(fine)));

  // ── format detection ─────────────────────────────────────────────────
  m.FS.writeFile("/x.msh", fs.readFileSync("examples/MED/../STL/cube.stl"));
  await attempt("detect(cube bytes as .msh)", () => m.detect("/x.msh"));
  m.FS.writeFile("/x.nastran", fs.readFileSync("examples/Nastran/box-tets.bdf"));
  await attempt("detect(bdf bytes, wrong name)", () => m.detect("/x.nastran"));
  m.FS.writeFile("/x.bdf", fs.readFileSync("examples/Nastran/box-tets.bdf"));
  await attempt("detect(bdf bytes, right name)", () => m.detect("/x.bdf"));
  try { m.FS.unlink("/x.msh"); m.FS.unlink("/x.nastran"); m.FS.unlink("/x.bdf"); } catch { /* ignore */ }

  // ── OpenFOAM cloud + IGA extras (side-channel dependent) ─────────────
  await attempt("readOpenfoamCloud (expect throw, no case)", () => m.readOpenfoamCloud("/no-case", "U"));

  const cadJson = "examples/CadJson/block-refined.cad.json";
  if (fs.existsSync(cadJson)) {
    m.FS.writeFile("/cad.json", fs.readFileSync(cadJson));
    await attempt("readMesh cad_json (side channel)", () => brief(m.readMesh("/cad.json", "cad_json")));
    const info = m.readCadInfo ? m.readCadInfo("/cad.json") : undefined;
    await attempt("igaBezierExtract patch 0", () => (info ? brief(m.igaBezierExtract(info, 0)) : "no readCadInfo"));
    await attempt("igaClosestPoint patch 0 at (5,5,5)", () => (info ? m.igaClosestPoint(info, 0, [5, 5, 5]) : "no readCadInfo"));
    await attempt("igaRemoveKnots", () => (info ? r(m.igaRemoveKnots(info, {})) : "no readCadInfo"));
    try { m.FS.unlink("/cad.json"); } catch { /* ignore */ }
  } else {
    console.error("no cad_json fixture at", cadJson);
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
