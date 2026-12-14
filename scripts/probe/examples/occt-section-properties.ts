/**
 * Roadmap 3.25 probe — section properties for profiles and frame members.
 * PASS (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work
 * as 2.13).
 *
 * Rectangle 40x20, circle r10 (cylinder cap), I-profile (40x30, flanges 5,
 * web 4) and the rectangle rotated 30 deg, all vs closed forms:
 * errors <= 4e-16 relative on every principal value; rotated rectangle
 * recovers its eigenvalues exactly with principal angle -60 deg
 * (== 30 deg mod 90, the max-inertia axis direction from e1).
 *
 * Key trap: `GProp_GProps.MatrixOfInertia()` is CENTROIDAL in this build
 * (the unrotated rectangle reads T00 = 26666.7 = centroidal integral, not
 * the about-origin 106666.7) — applying a parallel-axis shift on top
 * corrupts the values (first run: Iu = -53333). The 2D tensor is the
 * projection e_a^T M e_b onto a face-plane basis; principal values are
 * its eigenvalues, angle = 0.5*atan2(2*Tuv, Tuu-Tvv) (direction of the
 * MAX principal axis from e1, raw in (-90, 90]).
 *
 * Torsion: thin-walled open-section estimate J = sum(b*t^3)/3 only
 * (I-profile: 3760 mm4) — labelled an estimate; warping/shear centre
 * out of scope.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-section-properties.ts --run
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { collectFaces } from "../../../src/occtOperations";
import { surfacePropertiesAdaptive } from "../../../src/brepGProp";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const faceFromPolygon = (pts: V3[]) => {
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        mw.Add_1(keep(keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Edge()));
      }
      return keep(keep(new oc.BRepBuilderAPI_MakeFace_15(keep(mw.Wire()), true)).Face());
    };
    const capFace = (shape: any, normal: V3) => {
      const faces = collectFaces(oc, shape, cleanup);
      for (const f of faces) {
        const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
        if (ad.GetType().value !== oc.GeomAbs_SurfaceType.GeomAbs_Plane.value) continue;
        const pl = keep(ad.Plane());
        const ax = keep(pl.Axis()); const d = ax.Direction();
        const n: V3 = [d.X(), d.Y(), d.Z()];
        if (Math.abs(dot(norm(n), normal)) > 0.999) return f;
      }
      throw new Error("cap face not found");
    };

    interface SectionResult {
      area: number; centroid: V3;
      centroidal: { Iu: number; Iv: number; IuvTensor: number };
      principal: { min: number; max: number; angleDeg: number };
      expected?: unknown;
    }
    const sectionProps = (face: any): SectionResult => {
      const ad = keep(new oc.BRepAdaptor_Surface_2(face, true));
      const pl = keep(ad.Plane());
      const ax = keep(pl.Axis()); const d = ax.Direction();
      const n: V3 = norm([d.X(), d.Y(), d.Z()]);
      cleanup.push(ax, d);
      const seed: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e1 = norm(sub(seed, mul(n, dot(seed, n))));
      const e2 = norm(cross(n, e1));
      const props = keep(new oc.GProp_GProps_1());
      surfacePropertiesAdaptive(oc, face, props);
      const area = props.Mass() as number;
      const comH = keep(props.CentreOfMass());
      const com: V3 = [comH.X(), comH.Y(), comH.Z()];
      const mat = keep(props.MatrixOfInertia());
      // 3D inertia about origin -> 2D in (e1,e2) about origin, then centroidal shift.
      // M = ∫(|x|²I − xxᵀ)dA. In-plane tensor components:
      // Iuu = ∫v², Ivv = ∫u², Iuv_tensor = −∫uv where u = x·e1, v = x·e2.
      // M(e1,e1) = ∫(x²+y² in 3D − u²)... easier: project the 3x3 matrix:
      // T_ab = e_aᵀ M e_b with a,b in {e1,e2} gives the 2D tensor [[∫v², −∫uv],[−∫uv, ∫u²]].
      const M = (i: number, j: number) => mat.Value(i, j) as number;
      const basis = [e1, e2];
      const T = basis.map((ea) => basis.map((eb) => {
        let s = 0;
        for (let i = 1; i <= 3; i++) for (let j = 1; j <= 3; j++) s += ea[i - 1] * M(i, j) * eb[j - 1];
        return s;
      }));
      // MatrixOfInertia is CENTROIDAL in this build (the unrotated rectangle
      // reads T00 = 26666.7 = centroidal ∫v², not the about-origin 106666.7),
      // so no parallel-axis shift is applied — applying one was the first
      // run's bug (Iu went to -53333).
      void area;
      const Iu = T[0][0];
      const Iv = T[1][1];
      const IuvTensor = T[0][1];
      const trace = Iu + Iv;
      const disc = Math.hypot(Iu - Iv, 2 * IuvTensor);
      const l1 = trace / 2 + disc / 2, l2 = trace / 2 - disc / 2;
      const angleDeg = (0.5 * Math.atan2(2 * IuvTensor, Iu - Iv) * 180) / Math.PI;
      return {
        area, centroid: com,
        centroidal: { Iu, Iv, IuvTensor },
        principal: { min: l2, max: l1, angleDeg },
      };
    };

    // Rectangle 40 (x) by 20 (y) in z=0.
    const rect = faceFromPolygon([[0, 0, 0], [40, 0, 0], [40, 20, 0], [0, 20, 0]]);
    const rRes = sectionProps(rect);
    out({
      rectangle: {
        ...rRes,
        expected: { area: 800, centroid: [20, 10, 0], Iu: (40 * 20 ** 3) / 12, Iv: (20 * 40 ** 3) / 12 },
        errIu: Math.abs(rRes.centroidal.Iu - (40 * 20 ** 3) / 12) / ((40 * 20 ** 3) / 12),
        errIv: Math.abs(rRes.centroidal.Iv - (20 * 40 ** 3) / 12) / ((20 * 40 ** 3) / 12),
      },
    });

    // Circle r=10: bottom cap of a cylinder solid.
    const ax2 = keep(new oc.gp_Ax2_3(pnt(0, 0, 0), keep(new oc.gp_Dir_4(0, 0, 1))));
    const cylShape = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(ax2, 10, 5)).Shape());
    const disk = capFace(cylShape, [0, 0, 1]);
    const cRes = sectionProps(disk);
    const expectC = (Math.PI * 10 ** 4) / 4;
    out({
      circle: {
        ...cRes,
        expectedI: expectC,
        errMin: Math.abs(cRes.principal.min - expectC) / expectC,
        errMax: Math.abs(cRes.principal.max - expectC) / expectC,
      },
    });

    // I-profile: width 40 (x -20..20), height 30 (y -15..15), flanges t=5, web t=4.
    const hw = 20, hh = 15, ft = 5, wt = 2;
    const iPts: V3[] = [
      [-hw, -hh, 0], [hw, -hh, 0], [hw, -hh + ft, 0], [wt, -hh + ft, 0],
      [wt, hh - ft, 0], [hw, hh - ft, 0], [hw, hh, 0], [-hw, hh, 0],
      [-hw, hh - ft, 0], [-wt, hh - ft, 0], [-wt, -hh + ft, 0], [-hw, -hh + ft, 0],
    ];
    const iFace = faceFromPolygon(iPts);
    const iRes = sectionProps(iFace);
    const expIy = 2 * (5 * 40 ** 3) / 12 + (20 * 4 ** 3) / 12; // about vertical axis (x=0): 2 flanges + web
    const expIx = 2 * ((40 * 5 ** 3) / 12 + 200 * 12.5 ** 2) + (4 * 20 ** 3) / 12; // about horizontal axis
    out({
      iprofile: {
        ...iRes,
        expected: { area: 480, Iu: expIx, Iv: expIy, torsionEst: (40 * 125 + 40 * 125 + 20 * 64) / 3 },
        errIu: Math.abs(iRes.centroidal.Iu - expIx) / expIx,
        errIv: Math.abs(iRes.centroidal.Iv - expIy) / expIy,
      },
    });
    out({ torsionNote: "thin-walled open-section J = sum(b*t^3)/3 labelled estimate only; warping/shear centre out of scope" });

    // Rotated rectangle 30 deg about Z (principal angle recovery).
    const t = keep(new oc.gp_Trsf_1());
    const axr = keep(new oc.gp_Ax1_2(pnt(0, 0, 0), keep(new oc.gp_Dir_4(0, 0, 1))));
    t.SetRotation_1(axr, Math.PI / 6);
    const rotRect = keep(keep(new oc.BRepBuilderAPI_Transform_2(rect, t, true)).Shape());
    const rotRes = sectionProps(collectFaces(oc, rotRect, cleanup)[0]);
    out({
      rotatedRect: {
        principal: rotRes.principal,
        note: "expected eigenvalues same as rectangle, angle 30 (mod 90)",
        errMin: Math.abs(rotRes.principal.min - (40 * 20 ** 3) / 12) / ((40 * 20 ** 3) / 12),
        errMax: Math.abs(rotRes.principal.max - (20 * 40 ** 3) / 12) / ((20 * 40 ** 3) / 12),
      },
    });
    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
