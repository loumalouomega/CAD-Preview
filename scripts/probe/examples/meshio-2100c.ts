/** meshio++ 21.0.1 probe, round 3: content-vs-extension detection on ambiguous decks, MDPA, IGA extras.
 * Run: npm run probe -- scripts/probe/examples/meshio-2100c.ts --run */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);
const show = (label: string, v: unknown): void =>
  console.error(label, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? Array.from(x as never as number[]).slice(0, 8) : x), 1).slice(0, 500));
const attempt = async (label: string, f: () => unknown): Promise<any> => {
  try { const r = await f(); show(`OK   ${label}`, r); return r; }
  catch (e) { console.error(`FAIL ${label}:`, (e as Error)?.message ?? e); return undefined; }
};
const brief = (mm: any) => ({ pts: mm.points.length / mm.dim, cells: mm.cells.map((b: any) => [b.type, b.data.length / (b.nodesPerCell ?? 1)]), pd: Object.keys(mm.point_data ?? {}), cd: Object.keys(mm.cell_data ?? {}) });
const r = (x: any) => (x?.mesh ? { ...x, mesh: brief(x.mesh) } : x);

async function main(): Promise<void> {
  const m: any = await getMeshio();
  const stage = (name: string, file: string): string => {
    m.FS.writeFile(`/${name}`, fs.readFileSync(file));
    return `/${name}`;
  };
  const bdfFull = stage("a.dat", "examples/Nastran/box-fixed-field.bdf");
  await attempt("detect(full BDF with CEND/BULK at .dat)", () => m.detect(bdfFull));
  const mdpa = stage("b.msh", "examples/MDPA/hanging-two-level.mdpa");
  await attempt("detect(mdpa bytes at .msh)", () => m.detect(mdpa));
  const rst = stage("c.dat", "examples/AnsysRST/two-tets.rst");
  await attempt("detect(ansys rst bytes at .dat)", () => m.detect(rst));
  const fil = stage("d.dat", "examples/AbaqusFIL/two-tets.fil");
  await attempt("detect(abaqus fil bytes at .dat)", () => m.detect(fil));
  try { for (const p of [bdfFull, mdpa, rst, fil]) m.FS.unlink(p); } catch { /* ignore */ }

  // IGA extras over the real CAD JSON side channel.
  m.FS.writeFile("/cad.json", fs.readFileSync("examples/CadJson/cube.cad.json"));
  const selective = m.readMeshSelective("/cad.json", { format: "cad_json", info: true });
  const info = selective.info;
  show("cad_json info keys", info ? Object.keys(info).slice(0, 12) : null);
  if (info?.format === "cad_json") {
    await attempt("igaBezierExtract patch 0", () => brief(m.igaBezierExtract(info, 0)));
    await attempt("igaClosestPoint patch 0 at (5,5,5)", () => m.igaClosestPoint(info, 0, [5, 5, 5]));
    await attempt("igaRemoveKnots tol 1e-9", () => r(m.igaRemoveKnots(info, { tolerance: 1e-9 })));
    await attempt("igaRemoveKnots tol 1e-4", () => r(m.igaRemoveKnots(info, { tolerance: 1e-4 })));
    const patches = ((info.faces ?? []) as unknown[]).length;
    if (patches > 1) await attempt("igaBezierExtract patch 1", () => brief(m.igaBezierExtract(info, 1)));
  } else {
    console.error("no cad_json side channel");
  }
  try { m.FS.unlink("/cad.json"); } catch { /* ignore */ }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
