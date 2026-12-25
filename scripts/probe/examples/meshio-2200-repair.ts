/** meshio++ 22.0.0 probe: diagnose + repair ladder + single steps on a broken cube. */
import * as fs from "fs";
import { getMeshio } from "../../../src/meshioService";
console.log = console.error.bind(console);
const show = (label: string, v: unknown): void =>
  console.error(label, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : ArrayBuffer.isView(x) ? `${(x as any).constructor.name}[${(x as any).length}]` : x)).slice(0, 1600));
const attempt = async (label: string, f: () => unknown): Promise<any> => {
  try { const r = await f(); show(`OK ${label}`, r); return r; } catch (e) { console.error(`FAIL ${label}:`, (e as Error)?.message ?? e); return undefined; }
};
const brief = (mm: any) => ({ pts: mm.points.length / mm.dim, cells: mm.cells.map((b: any) => [b.type, b.data.length / (b.nodesPerCell ?? 1)]) });
async function main(): Promise<void> {
  const m: any = await getMeshio();
  m.FS.writeFile("/c.stl", new Uint8Array(fs.readFileSync("examples/STL/cube.stl")));
  const good = m.readMesh("/c.stl", "stl");
  show("good", brief(good));
  await attempt("diagnose good", () => m.diagnose(good));
  // Break it: drop two triangles (a hole).
  const blk = good.cells.find((b: any) => b.type === "triangle");
  const npc = 3;
  const n = blk.data.length / npc;
  const broken = { ...good, cells: good.cells.map((b: any) => (b === blk ? { ...b, data: Uint32Array.from(Array.from(b.data as ArrayLike<number>).slice(0, (n - 2) * npc)) } : b)) };
  show("broken", brief(broken));
  await attempt("diagnose broken", () => m.diagnose(broken));
  await attempt("diagnose options", () => m.diagnose(broken, { checkIntersections: false, quality: false }));
  await attempt("fillHoles", () => { const x = m.fillHoles(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("stitch", () => { const x = m.stitch(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("splitNonManifold", () => { const x = m.splitNonManifold(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("removeDegenerateFaces", () => { const x = m.removeDegenerateFaces(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("resolveSelfIntersections", () => { const x = m.resolveSelfIntersections(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("fixCellOrientation", () => { const x = m.fixCellOrientation(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("wrap", () => { const x = m.wrap(broken, {}); return { mesh: brief(x.mesh), report: x.report }; });
  await attempt("repairLadder", () => { const x = m.repairLadder(broken, {}); return { mesh: brief(x.mesh), report: { ...x.report, before: x.report.before?.verdict, after: x.report.after?.verdict } }; });
  await attempt("repairLadder fallback local", () => { const x = m.repairLadder(broken, { fallback: "local" }); return { mesh: brief(x.mesh), fully: x.report.fully_repaired, steps: x.report.steps.map((s: any) => s.step) }; });
  await attempt("repairLadder bad option", () => m.repairLadder(broken, { nope: 1 }));
  await attempt("recognizeHoles typeof", () => typeof m.recognizeHoles);
  await attempt("intrinsicDelaunay typeof", () => typeof m.intrinsicDelaunay);
}
main().then(() => process.exit(0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
