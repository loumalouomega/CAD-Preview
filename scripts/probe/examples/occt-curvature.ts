/**
 * Roadmap 3.18 probe — curvature, minimum radius and isocurve overlays.
 * PASS (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work
 * as the curvature-analysis item).
 *
 * SLProps curvature accessors (`MaxCurvature`/`MinCurvature`/
 * `MeanCurvature`/`GaussianCurvature`/`IsCurvatureDefined`) are live and
 * exact on analytic fixtures (medians over tessellation vertices):
 * plane 0/0; cylinder r5 {0, -0.2}; sphere r10 {-0.1, -0.1} (signs follow
 * the surface's own orientation — spheres/faces can read negative);
 * torus R20/r5 spot checks match |1/r| and |cos v/(R + r cos v)| at
 * v = 0, pi/2, pi. UVs come from `Poly_Triangulation.UVNode(i)` (exists;
 * `BRep_Tool.UVs` is not a function in this build). Sphere poles: 4 of 233
 * vertices undefined — an overlay leaves those uncoloured. Iso-lines:
 * `Geom_Surface.UIso/VIso` curves lie on the sphere to 2e-15.
 *
 * Timing (per-vertex SLProps eval incl. tessellation, deflection 0.5;
 * two runs, machine load varies): as1_pe 6,532 verts in 116-816 ms;
 * bull 840 verts in 50-312 ms (per-face overhead dominates there).
 * Budget ~1 s holds for typical documents; denser tessellations need
 * the overlay computed once and cached, not per frame.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-curvature.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectFaces } from "../../../src/occtOperations";
import { kernelVersions } from "../../../src/kernelVersions";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;

function methodsOf(obj: Oc): string[] {
  if (!obj) return [];
  const names = new Set<string>();
  let p = obj;
  while (p && p !== Object.prototype) { for (const n of Object.getOwnPropertyNames(p)) names.add(n); p = Object.getPrototypeOf(p); }
  return [...names].sort();
}

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  out({ versions: kernelVersions() });
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const t0 = Date.now();
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const dirZ = () => keep(new oc.gp_Dir_4(0, 0, 1));
    const meshShape = (shape: any, defl: number) => {
      const m = keep(new oc.BRepMesh_IncrementalMesh_2(shape, defl, false, 0.5, true));
      void m;
    };
    const median = (xs: number[]): number => {
      if (!xs.length) return NaN;
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };

    interface FaceStats { type: string; n: number; undef: number; medMax: number; medMin: number; medMean: number; medGauss: number }
    const evalShape = (label: string, shape: any, defl: number, quiet = false): FaceStats[] => {
      meshShape(shape, defl);
      const faces = collectFaces(oc, shape, cleanup);
      const E = oc.GeomAbs_SurfaceType;
      const stats: FaceStats[] = [];
      faces.forEach((face, fi) => {
        const adaptor = keep(new oc.BRepAdaptor_Surface_2(face, true));
        const tv = adaptor.GetType().value;
        const typeName = tv === E.GeomAbs_Plane.value ? "plane" : tv === E.GeomAbs_Cylinder.value ? "cylinder" : tv === E.GeomAbs_Sphere.value ? "sphere" : tv === E.GeomAbs_Torus.value ? "torus" : tv === E.GeomAbs_Cone.value ? "cone" : "other";
        const loc = keep(new oc.TopLoc_Location_1());
        const handle = oc.BRep_Tool.Triangulation(face, loc);
        if (handle.IsNull()) { stats.push({ type: typeName, n: 0, undef: 0, medMax: NaN, medMin: NaN, medMean: NaN, medGauss: NaN }); return; }
        const tri = handle.get();
        const uvOf = (i: number): [number, number] | null => {
          try { const p = tri.UVNode(i); return [p.X(), p.Y()]; } catch { /* fall through */ }
          try {
            const uvs = oc.BRep_Tool.UVs(face, handle);
            const u = uvs?.get ? uvs.get() : uvs;
            const p = u.Value(1, i);
            return [p.X(), p.Y()];
          } catch { return null; }
        };
        const surface = oc.BRep_Tool.Surface_2(face);
        cleanup.push(surface);
        const maxs: number[] = [], mins: number[] = [], means: number[] = [], gausses: number[] = [];
        let undef = 0;
        const n = tri.NbNodes();
        for (let i = 1; i <= n; i++) {
          const uv = uvOf(i);
          if (!uv) { undef++; continue; }
          try {
            const pr = keep(new oc.GeomLProp_SLProps_1(surface, uv[0], uv[1], 1, 1e-6));
            if (!pr.IsCurvatureDefined()) { undef++; continue; }
            maxs.push(pr.MaxCurvature());
            mins.push(pr.MinCurvature());
            means.push(pr.MeanCurvature());
            gausses.push(pr.GaussianCurvature());
          } catch { undef++; }
        }
        stats.push({ type: typeName, n, undef, medMax: median(maxs), medMin: median(mins), medMean: median(means), medGauss: median(gausses) });
      });
      if (!quiet) out({ [label]: stats });
      return stats;
    };

    const box = keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(-5, -5, -5), pnt(5, 5, 5))).Shape());
    evalShape("box(plane)", box, 0.5);
    const cylAx = keep(new oc.gp_Ax2_3(pnt(0, 0, 0), dirZ()));
    const cyl = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(cylAx, 5, 30)).Shape());
    evalShape("cylinder r5", cyl, 0.25);
    const sph = keep(keep(new oc.BRepPrimAPI_MakeSphere_5(pnt(0, 0, 0), 10)).Shape());
    evalShape("sphere r10", sph, 0.25);

    // Torus analytic spot checks at specific (u,v).
    {
      const ax2 = keep(new oc.gp_Ax2_3(pnt(0, 0, 0), dirZ()));
      const tor = keep(keep(new oc.BRepPrimAPI_MakeTorus_5(ax2, 20, 5)).Shape());
      meshShape(tor, 0.25);
      const faces = collectFaces(oc, tor, cleanup);
      const face = faces[0];
      const surface = oc.BRep_Tool.Surface_2(face);
      cleanup.push(surface);
      const R = 20, r = 5;
      const rows: unknown[] = [];
      for (const [u, v] of [[0, 0], [1, 0], [0, Math.PI], [0.7, Math.PI / 2]] as Array<[number, number]>) {
        try {
          const pr = keep(new oc.GeomLProp_SLProps_1(surface, u, v, 1, 1e-6));
          rows.push({
            u, v,
            defined: pr.IsCurvatureDefined(),
            max: pr.IsCurvatureDefined() ? pr.MaxCurvature() : null,
            min: pr.IsCurvatureDefined() ? pr.MinCurvature() : null,
            expectTube: 1 / r,
            expectRing: Math.cos(v) / (R + r * Math.cos(v)),
          });
        } catch (e) { rows.push({ u, v, error: trunc(e) }); }
      }
      out({ torusSpot: rows });
    }

    // Iso-lines on the sphere face: UIso/VIso sampled points satisfy |p|=10.
    {
      const faces = collectFaces(oc, sph, cleanup);
      // Re-mesh sphere fresh handle surface (collectFaces above already meshed; reuse first face).
      const surface = oc.BRep_Tool.Surface_2(faces[0]);
      cleanup.push(surface);
      const surf = surface.get ? surface.get() : surface;
      out({ surfMethods: methodsOf(surf).filter((m) => /iso|value|bounds/i.test(m)) });
      const tryIso = (label: string, make: () => any) => {
        try {
          const curve = make();
          const c = curve?.get ? curve.get() : curve;
          cleanup.push(curve);
          const first = c.FirstParameter();
          const last = c.LastParameter();
          let maxErr = 0;
          for (let k = 0; k <= 8; k++) {
            const p = keep(c.Value(first + ((last - first) * k) / 8));
            const rad = Math.hypot(p.X(), p.Y(), p.Z());
            maxErr = Math.max(maxErr, Math.abs(rad - 10));
          }
          out({ iso: label, maxRadialErr: maxErr });
        } catch (e) { out({ iso: label, error: trunc(e) }); }
      };
      tryIso("UIso(0.7)", () => surf.UIso(0.7));
      tryIso("VIso(1.1)", () => surf.VIso(1.1));
    }

    // Timing legs: bull + as1_pe per-vertex evaluation.
    for (const fixture of ["bull.stp", "as1_pe.stp"]) {
      const c2: Cleanup = [];
      void c2;
      oc.FS.writeFile("/t.stp", fs.readFileSync(`examples/STP/${fixture}`));
      const shape = keep(readShape(oc, "/t.stp", "step", cleanup));
      const t1 = Date.now();
      const stats = evalShape(`timing:${fixture}`, shape, 0.5, true);
      const verts = stats.reduce((a, s) => a + s.n, 0);
      out({ timing: fixture, ms: Date.now() - t1, vertices: verts, msPer10k: verts ? ((Date.now() - t1) / verts) * 10000 : null });
      try { oc.FS.unlink("/t.stp"); } catch { /* not written */ }
    }
    out({ done: true, ms: Date.now() - t0 });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
