/** Roadmap 4.11 probe 2 — the FINAL mixed MSH shape.
 *
 * Findings so far (2026-12-10):
 *  - ONE MSH without `$Entities` can only create entities of ONE dimension: a
 *    dim-2 block plus a dim-3 block fails ("Unknown entity 1 of dimension 2/3")
 *    whichever dimension the node block names. So the final full mesh is
 *    VOLUME-ONLY (wedges + pyramids + tets on (3,1)) — exactly the shape the
 *    shipped wedge shell already uses; Gmsh derives boundary faces from the
 *    cells and the webview/MDPA readers already accept it.
 *  - A cap with several disconnected shells cannot be one surface loop. This
 *    probe checks that merging each shell as its OWN surface MSH creates one
 *    discrete surface entity per merge, so each can become its own volume.
 *  - The volume-only wedge+tet mix must round-trip through Gmsh's writer and
 *    meshio++ (`readMesh`) with both cell classes intact.
 *
 * Run: npm run probe -- scripts/probe/examples/prism-merge.ts --run
 */
import { getGmsh } from "../../../src/gmshService";
import { getMeshio } from "../../../src/meshioService";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 220);

const fmt = (nodes: string[], elems: string[]): string =>
  ["$MeshFormat", "4.1 0 8", "$EndMeshFormat", "$Nodes", ...nodes, "$EndNodes", "$Elements", ...elems, "$EndElements", ""].join("\n");

/** A closed surface MSH over `pts` (3 per node), one dim-2 entity. */
function surfaceMsh(pts: number[][], tris: number[][]): string {
  const nodes = [`1 ${pts.length} 1 ${pts.length}`, `2 1 0 ${pts.length}`, ...pts.map((_, i) => String(i + 1)), ...pts.map((p) => p.join(" "))];
  const elems = [`1 ${tris.length} 1 ${tris.length}`, `2 1 2 ${tris.length}`, ...tris.map((t, i) => `${i + 1} ${t.map((x) => x + 1).join(" ")}`)];
  return fmt(nodes, elems);
}

/** A closed surface MSH holding two disconnected tetrahedra as ONE block. */
function twoTetraSurfaceMsh(): string {
  const pts = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [3, 0, 0], [4, 0, 0], [3, 1, 0], [3, 0, 1],
  ];
  const tris = [
    [0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3],
    [4, 6, 5], [4, 5, 7], [4, 7, 6], [5, 6, 7],
  ];
  return surfaceMsh(pts, tris);
}

function boundaryOfTets(): string {
  // Kept simple: a wedge (type 6) plus a tet (type 4) on the ONE volume entity.
  const nodes = ["1 8 1 8", "3 1 0 8", ...Array.from({ length: 8 }, (_, i) => String(i + 1))];
  for (const p of ["0 0 0", "1 0 0", "0 1 0", "1 1 0", "0 0 1", "1 0 1", "0 1 1", "1 1 1"]) nodes.push(p);
  const elems = ["2 2 1 2", "3 1 6 1", "1 1 2 3 5 6 7", "3 1 4 1", "2 2 4 3 8"];
  return fmt(nodes, elems);
}

async function main(): Promise<void> {
  const g: any = await getGmsh(process.cwd());
  const m: any = await getMeshio();
  const files: string[] = [];

  // 1. Volume-only wedge+tet MSH: merge, count, writer round trip, meshio read.
  try {
    g.clear();
    g.model.add("mix");
    g.option.setNumber("Mesh.SaveAll", 1);
    files.push("/pm-mix.msh");
    g.FS.writeFile("/pm-mix.msh", boundaryOfTets());
    g.merge("/pm-mix.msh");
    const e3 = g.model.mesh.getElements(3) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
    out({ step: "volume-only", types: e3.elementTypes, counts: e3.nodeTags.map((t) => t.length / 3) });
    g.write("/pm-mix-out.msh");
    files.push("/pm-mix-out.msh");
    const outText = g.FS.readFile("/pm-mix-out.msh", { encoding: "utf8" }) as string;
    m.FS.writeFile("/pm-mix-read.msh", outText);
    files.push("/pm-mix-read.msh");
    const rm: any = m.readMesh("/pm-mix-read.msh", "gmsh");
    const per = (c: { type: string; data: ArrayLike<number> }): number => Math.floor(c.data.length / (c.type === "triangle" ? 3 : c.type === "tetra" ? 4 : c.type === "wedge" ? 6 : c.type === "pyramid" ? 5 : c.type === "hexahedron" ? 8 : 1));
    out({ step: "meshio-read", cells: (rm.cells as Array<{ type: string; data: ArrayLike<number> }>).map((c) => [c.type, per(c)]), points: rm.points.length / 3 });
  } catch (e) {
    out({ step: "volume-only", error: trunc(e) });
  }

  // 2. One surface MSH holding two disconnected shells: ONE entity, one loop.
  try {
    g.clear();
    g.model.add("two-in-one");
    g.option.setNumber("Mesh.SaveAll", 1);
    files.push("/pm-two.msh");
    g.FS.writeFile("/pm-two.msh", twoTetraSurfaceMsh());
    g.merge("/pm-two.msh");
    const ent = (g.model.getEntities(2).dimTags as number[]) ?? [];
    const tags = ent.filter((_: number, i: number) => i % 2 === 1);
    out({ step: "two-in-one", surfaceTags: tags });
    for (const t of tags) {
      try {
        const loop = g.model.geo.addSurfaceLoop([t]);
        g.model.geo.addVolume([loop]);
        g.model.geo.synchronize();
        g.model.mesh.generate(3);
        const e3 = g.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
        out({ step: "two-in-one", tag: t, tets: e3.nodeTags.reduce((a, t2) => a + t2.length / 4, 0) });
      } catch (e) {
        out({ step: "two-in-one", tag: t, error: trunc(e) });
      }
    }
  } catch (e) {
    out({ step: "two-in-one", error: trunc(e) });
  }

  // 3. Two separate merges, one shell each: entity per merge?
  try {
    g.clear();
    g.model.add("two-merges");
    g.option.setNumber("Mesh.SaveAll", 1);
    const one = (dx: number): string =>
      surfaceMsh(
        [[dx, 0, 0], [dx + 1, 0, 0], [dx, 1, 0], [dx, 0, 1]],
        [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
      );
    files.push("/pm-a.msh", "/pm-b.msh");
    g.FS.writeFile("/pm-a.msh", one(0));
    g.FS.writeFile("/pm-b.msh", one(3));
    g.merge("/pm-a.msh");
    g.merge("/pm-b.msh");
    const ent = (g.model.getEntities(2).dimTags as number[]) ?? [];
    const tags = ent.filter((_: number, i: number) => i % 2 === 1);
    out({ step: "two-merges", surfaceTags: tags });
    for (const t of tags) {
      const loop = g.model.geo.addSurfaceLoop([t]);
      g.model.geo.addVolume([loop]);
    }
    g.model.geo.synchronize();
    g.model.mesh.generate(3);
    const e3 = g.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
    out({ step: "two-merges", types: e3.elementTypes, tets: e3.nodeTags.reduce((a, t2) => a + t2.length / 4, 0) });
  } catch (e) {
    out({ step: "two-merges", error: trunc(e) });
  }

  // 4. Exact float round trip through the cap MSH: `weldFillMesh` welds by
  //    exact coordinate string, so a single changed bit would duplicate nodes.
  try {
    const pts = [[Math.PI / 7, 0.1, 1 / 3], [1e-13, -2.718281828459045, 1234.5678901234567], [0.30000000000000004, 1e22, -0.0]];
    g.clear();
    g.model.add("roundtrip");
    g.FS.writeFile("/pm-rt.msh", surfaceMsh(pts, [[0, 1, 2]]));
    files.push("/pm-rt.msh");
    g.merge("/pm-rt.msh");
    const n = g.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
    const byTag = new Map<number, [number, number, number]>();
    for (let i = 0; i < n.nodeTags.length; i++) byTag.set(Number(n.nodeTags[i]), [n.coord[i * 3], n.coord[i * 3 + 1], n.coord[i * 3 + 2]]);
    const back = [...byTag.values()];
    const want = new Set(pts.map((p) => p.join(",")));
    out({ step: "roundtrip", exact: back.every((p) => want.has(p.join(","))), coords: back });
  } catch (e) {
    out({ step: "roundtrip", error: trunc(e) });
  }

  for (const p of files) {
    try { g.FS.unlink(p); } catch { /* ignore */ }
    try { m.FS.unlink(p); } catch { /* ignore */ }
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
