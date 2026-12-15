/** Roadmap 4.20 quad-dominant shell probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-quad-shell420.ts --run
 * Two mid-surface geometries built in the geo kernel (L-bracket: two planes
 * at a bend; ribbed plate: base plane + vertical rib sharing an edge strip),
 * meshed 2D at three sizes via three routes, measuring quad fraction and
 * scaled-Jacobian (minSICN) stats + inverted counts.
 * Gate: quad fraction > 95% and no inverted quads.
 */
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
type Gmsh = any;

function buildL(gmsh: Gmsh): void {
  gmsh.clear(); gmsh.model.add("m");
  const P = (x: number, y: number, z: number) => gmsh.model.geo.addPoint(x, y, z, 1);
  // bend along Y at x=0: horizontal leg x[-12,0] z=0 width y[-4,4]; vertical leg z[0,9] x=0.
  const a = P(-12, -4, 0), b = P(0, -4, 0), c = P(0, 4, 0), d = P(-12, 4, 0);
  const e = P(0, -4, 9), f = P(0, 4, 9);
  const l1 = gmsh.model.geo.addLine(a, b), l2 = gmsh.model.geo.addLine(b, c), l3 = gmsh.model.geo.addLine(c, d), l4 = gmsh.model.geo.addLine(d, a);
  const s1 = gmsh.model.geo.addPlaneSurface([gmsh.model.geo.addCurveLoop([l1, l2, l3, l4])]);
  const l5 = gmsh.model.geo.addLine(b, e), l6 = gmsh.model.geo.addLine(e, f), l7 = gmsh.model.geo.addLine(f, c);
  gmsh.model.geo.addPlaneSurface([gmsh.model.geo.addCurveLoop([l5, l6, l7, -l2])]);
  void s1;
  gmsh.model.geo.synchronize();
}

function buildRibbed(gmsh: Gmsh): void {
  gmsh.clear(); gmsh.model.add("m");
  const P = (x: number, y: number, z: number) => gmsh.model.geo.addPoint(x, y, z, 1);
  // base 20(x) x 12(y) at z=0; rib along x at y=0 rising z[0,4], sharing the segment y=0,z=0,x[-8,8]... rib plane x[-8,8]?? rib along x direction: rectangle x[-8,8], z[0,4] at y=0.
  const a = P(-10, -6, 0), b = P(10, -6, 0), c = P(10, 6, 0), d = P(-10, 6, 0);
  const r1 = P(-8, 0, 0), r2 = P(8, 0, 0), r3 = P(8, 0, 4), r4 = P(-8, 0, 4);
  // Base plane + rib plane: the rib's bottom curve coincides geometrically with
  // a segment of the base interior (Gmsh geo meshes them independently; the
  // shared-edge mismatch is part of what a real mid-surface carries too).
  const l1 = gmsh.model.geo.addLine(a, b), l2 = gmsh.model.geo.addLine(b, c), l3 = gmsh.model.geo.addLine(c, d), l4 = gmsh.model.geo.addLine(d, a);
  gmsh.model.geo.addPlaneSurface([gmsh.model.geo.addCurveLoop([l1, l2, l3, l4])]);
  const bl = gmsh.model.geo.addLine(r1, r2), br = gmsh.model.geo.addLine(r2, r3), bt = gmsh.model.geo.addLine(r3, r4), bl2 = gmsh.model.geo.addLine(r4, r1);
  gmsh.model.geo.addPlaneSurface([gmsh.model.geo.addCurveLoop([bl, br, bt, bl2])]);
  gmsh.model.geo.synchronize();
}

function measure(gmsh: Gmsh): Record<string, unknown> {
  const els = gmsh.model.mesh.getElements(2) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
  let tris = 0, quads = 0;
  const quadTags: number[] = [];
  els.elementTypes.forEach((ty, k) => {
    if (ty === 2) tris += els.elementTags[k].length;
    if (ty === 3) { quads += els.elementTags[k].length; quadTags.push(...els.elementTags[k]); }
  });
  let minQ: number | null = null, meanQ: number | null = null, inverted = 0;
  if (quadTags.length > 0) {
    const q = gmsh.model.mesh.getElementQualities(quadTags, "minSICN") as { elementsQuality: number[] };
    minQ = Math.min(...q.elementsQuality);
    meanQ = q.elementsQuality.reduce((s, v) => s + v, 0) / q.elementsQuality.length;
    inverted = q.elementsQuality.filter((v) => v <= 0).length;
  }
  const total = tris + quads;
  return { tris, quads, quadFrac: total ? Math.round((quads / total) * 1000) / 1000 : 0, quadMinSICN: minQ, quadMeanSICN: meanQ, invertedQuads: inverted };
}

async function main(): Promise<void> {
  const gmsh: Gmsh = await getGmsh(process.cwd());
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) { try { gmsh.option.setNumber(k, 1); } catch { /* ignore */ } }
  const out: Record<string, unknown> = {};
  const routes: Array<{ name: string; algorithm: number; recombine: number }> = [
    { name: "frontal-diag-quads(8)+recombine", algorithm: 8, recombine: 1 },
    { name: "frontal-diag(6)+recombine", algorithm: 6, recombine: 1 },
    { name: "automatic(2)+recombine", algorithm: 2, recombine: 1 },
  ];
  for (const [label, build] of [["L-bracket", buildL], ["ribbed", buildRibbed]] as const) {
    out[label] = {};
    for (const size of [2, 1, 0.5]) {
      for (const route of routes) {
        try {
          build(gmsh);
          gmsh.option.setNumber("Mesh.MeshSizeMax", size);
          gmsh.option.setNumber("Mesh.MeshSizeMin", 0);
          gmsh.option.setNumber("Mesh.Algorithm", route.algorithm);
          gmsh.option.setNumber("Mesh.RecombineAll", route.recombine);
          gmsh.model.mesh.generate(2);
          (out[label] as Record<string, unknown>)[`s${size}:${route.name}`] = measure(gmsh);
        } catch (e) {
          (out[label] as Record<string, unknown>)[`s${size}:${route.name}`] = { error: (e as Error).message?.slice(0, 160) };
        }
      }
    }
  }
  console.error(JSON.stringify(out, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
