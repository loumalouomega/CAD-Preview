/** meshio++ 23.0.0 probe: adaptSurface, delaunay2d options, delaunay3d, octreeMesh hexBalance/hexRetries. */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";
console.log = console.error.bind(console);
const show = (label: string, v: unknown): void =>
  console.error(label, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? `${(x as any).constructor.name}[${(x as any).length}]` : x)).slice(0, 1200));
const attempt = async (label: string, f: () => unknown): Promise<any> => {
  try { const r = await f(); show(`OK ${label}`, r); return r; } catch (e) { console.error(`FAIL ${label}:`, (e as Error)?.message ?? e); return undefined; }
};
const brief = (mm: any) => ({ pts: mm.points.length / mm.dim, cells: mm.cells.map((b: any) => [b.type, b.data.length / (b.nodesPerCell ?? 1)]) });

async function main(): Promise<void> {
  const m: any = await getMeshio();
  m.FS.writeFile("/c.stl", new Uint8Array(fs.readFileSync("examples/STL/cube.stl")));
  const cube = m.readMesh("/c.stl", "stl");
  show("cube", brief(cube));

  await attempt("adaptSurface", () => {
    const r = m.adaptSurface(cube, { hmax: 5, hmin: 1, hausd: 0.1 });
    return { mesh: brief(r.mesh), numTrianglesBefore: r.numTrianglesBefore, numTrianglesAfter: r.numTrianglesAfter, maxDeviation: r.maxDeviation, warnings: r.warnings };
  });

  await attempt("delaunay2d default", () => {
    const pts = { dim: 3, points: new Float64Array([0,0,0, 10,0,0, 10,10,0, 0,10,0, 5,5,0]), cells: [] };
    const r = m.delaunay2d(pts);
    return { mesh: brief(r.mesh), numTriangles: r.numTriangles, numAdded: r.numAdded, numTrimmed: r.numTrimmed, leastAngle: r.leastAngle, warnings: r.warnings };
  });

  await attempt("delaunay2d refined", () => {
    const pts = { dim: 3, points: new Float64Array([0,0,0, 10,0,0, 10,10,0, 0,10,0]), cells: [{ type: "line", nodesPerCell: 2, data: new Int32Array([0,1, 1,2, 2,3, 3,0]) }] };
    const r = m.delaunay2d(pts, { maxSize: 4, minAngle: 20, constraints: true });
    return { mesh: brief(r.mesh), numTriangles: r.numTriangles, numConstraintEdges: r.numConstraintEdges, numAdded: r.numAdded, leastAngle: r.leastAngle, warnings: r.warnings };
  });

  await attempt("delaunay3d", () => {
    const r = m.delaunay3d(cube);
    return { mesh: brief(r.mesh), numTetrahedra: r.numTetrahedra, numHullFacets: r.numHullFacets, volume: r.volume, warnings: r.warnings };
  });

  await attempt("octreeMesh hex weak+retries", () => {
    const r = m.octreeMesh(cube, { output: "hex", hexGrading: "graded", hexBalance: "weak", hexRetries: 2, maxSize: 5, minSize: 2.5 });
    return { mesh: brief(r.mesh), numHexahedra: r.numHexahedra, numHexRetries: r.numHexRetries, numInverted: r.numInverted, minScaledJacobian: r.minScaledJacobian, warnings: r.warnings };
  });
}
main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
