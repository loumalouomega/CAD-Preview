/**
 * Roadmap 3.10 probe — loft takeoff by resampled intermediates. PASS
 * (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work as the
 * loft-takeoff item).
 *
 * Hypothesis: one extra near-end station, displaced along the start
 * section's normal by delta, measurably steers the takeoff angle that
 * plain ThruSections(true, false, 1e-6) produces, instead of smoothing
 * it away. Measurement is the surface tangent at the start rim (SLProps
 * normal x rim tangent, angle to the section plane, averaged over the
 * lateral faces' rim samples) — not volume, whose guides-fallback signal
 * (+0.83%) sits in SetSmoothing's own band (-0.711%).
 *
 * Results (delta 0 -> 2, takeoff angle to section plane, monotonic every
 * fixture, 1 solid + 0 free edges throughout):
 * - symmetric circles r10@z0 -> r6@z20, station t=0.05: 78.69 -> 87.44 (span 8.75 deg)
 * - offset circles (centre x 0 -> 5):                    79.01 -> 87.37 (span 8.35 deg)
 * - circle -> rectangle 16x12 (64-gon lerp station):     83.34 -> 88.45 (span 5.12 deg)
 * Saturation: with no offset, takeoff is identical (78.690 deg) for 1, 6
 * and 12 evenly spaced intermediates — station count alone steers
 * nothing; only the displaced near-end station does. Start wires return
 * unchanged at both ends (bboxMinZ = -1e-7, the OCC bbox padding).
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-loft-takeoff.ts --run
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { collectFaces, collectSolids } from "../../../src/occtOperations";
import { volumePropertiesAdaptive } from "../../../src/brepGProp";
import { kernelVersions } from "../../../src/kernelVersions";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;
type Vec3 = [number, number, number];

function attempt<T>(label: string, f: () => T): T | undefined {
  try { const r = f(); out({ step: label, ok: true }); return r; }
  catch (e) { out({ step: label, ok: false, error: typeof e === "number" ? `raw ${e}` : trunc(e) }); return undefined; }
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
    const circleWire = (cx: number, cy: number, cz: number, r: number) => {
      const ax2 = keep(new oc.gp_Ax2_3(pnt(cx, cy, cz), dirZ()));
      const circ = keep(new oc.gp_Circ_2(ax2, r));
      const edge = keep(keep(new oc.BRepBuilderAPI_MakeEdge_8(circ)).Edge());
      const mk = keep(new oc.BRepBuilderAPI_MakeWire_1());
      mk.Add_1(edge);
      if (!mk.IsDone()) throw new Error("circle wire not done");
      return keep(mk.Wire());
    };
    const polygonWire = (pts: Vec3[]) => {
      const mk = keep(new oc.BRepBuilderAPI_MakeWire_1());
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < 1e-12) continue;
        mk.Add_1(keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2])).Edge()));
      }
      if (!mk.IsDone()) throw new Error("polygon wire not done");
      return keep(mk.Wire());
    };
    const rectWire = (cz: number, hw: number, hh: number) =>
      polygonWire([[-hw, -hh, cz], [hw, -hh, cz], [hw, hh, cz], [-hw, hh, cz]]);

    const loftOf = (wires: any[]): any => {
      const ts = keep(new oc.BRepOffsetAPI_ThruSections(true, false, 1.0e-6));
      for (const w of wires) ts.AddWire(w);
      ts.Build();
      if (!ts.IsDone()) throw new Error("ThruSections IsDone() false");
      return keep(ts.Shape());
    };
    const volumeOf = (s: any): number => {
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, s, props);
      return props.Mass();
    };
    const childShapes = (parent: any): any[] => {
      const it = keep(new oc.TopoDS_Iterator_2(parent, true, true));
      const vals: any[] = [];
      for (; it.More(); it.Next()) vals.push(keep(it.Value()));
      return vals;
    };
    const bboxOf = (s: any) => {
      const box = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(s, box, false);
      const mn = keep(box.CornerMin());
      const mx = keep(box.CornerMax());
      return { min: [mn.X(), mn.Y(), mn.Z()] as Vec3, max: [mx.X(), mx.Y(), mx.Z()] as Vec3 };
    };

    // Takeoff angle on the lateral face at its start rim, averaged over samples.
    const takeoffDeg = (shape: any): number | undefined => {
      const faces = collectFaces(oc, shape, cleanup);
      const shapeBB = bboxOf(shape);
      const startZ = shapeBB.min[2];
      const normalAt = (face: any, edge: any): Vec3 | null => {
        try {
          const c2 = keep(new oc.BRepAdaptor_Curve2d_2(edge, face));
          const mid = (c2.FirstParameter() + c2.LastParameter()) / 2;
          const uv = keep(c2.Value(mid));
          const surf = oc.BRep_Tool.Surface_2(face);
          cleanup.push(surf);
          const pr = keep(new oc.GeomLProp_SLProps_1(surf, uv.X(), uv.Y(), 1, 1e-6));
          if (!pr.IsNormalDefined()) return null;
          const n = keep(pr.Normal());
          return [n.X(), n.Y(), n.Z()];
        } catch { return null; }
      };
      const lateralFaces: any[] = [];
      for (const f of faces) {
        const fEdges: any[] = [];
        for (const w of childShapes(f).filter((v) => v.ShapeType().value === oc.TopAbs_ShapeEnum.TopAbs_WIRE.value)) {
          for (const e of childShapes(w).filter((v) => v.ShapeType().value === oc.TopAbs_ShapeEnum.TopAbs_EDGE.value)) {
            fEdges.push(keep(oc.TopoDS.Edge_1(e)));
          }
        }
        const rimEdge = fEdges.find((e) => Math.abs(bboxOf(e).min[2] - startZ) < 1e-6 && Math.abs(bboxOf(e).max[2] - startZ) < 1e-6);
        if (!rimEdge) continue;
        const n = normalAt(f, rimEdge);
        if (!n) continue;
        if (Math.abs(n[2]) > 0.9) continue; // horizontal cap, not the lateral wall
        lateralFaces.push(f);
      }
      if (!lateralFaces.length) return undefined;
      const faceMeans: number[] = [];
      for (const best of lateralFaces) {
      const rimEdgesAll: any[] = [];
      for (const w of childShapes(best).filter((v) => v.ShapeType().value === oc.TopAbs_ShapeEnum.TopAbs_WIRE.value)) {
        for (const e of childShapes(w).filter((v) => v.ShapeType().value === oc.TopAbs_ShapeEnum.TopAbs_EDGE.value)) {
          rimEdgesAll.push(keep(oc.TopoDS.Edge_1(e)));
        }
      }
      const rim = rimEdgesAll.find((e) => Math.abs(bboxOf(e).min[2] - startZ) < 1e-6 && Math.abs(bboxOf(e).max[2] - startZ) < 1e-6);
      if (!rim) continue;
      const curve3 = keep(new oc.BRepAdaptor_Curve_2(rim));
      const curve2 = keep(new oc.BRepAdaptor_Curve2d_2(rim, best));
      const surface = oc.BRep_Tool.Surface_2(best);
      cleanup.push(surface);
      const angles: number[] = [];
      for (const frac of [0.125, 0.375, 0.625, 0.875]) {
        const u0 = curve2.FirstParameter() + frac * (curve2.LastParameter() - curve2.FirstParameter());
        const uv = keep(curve2.Value(u0));
        const props = keep(new oc.GeomLProp_SLProps_1(surface, uv.X(), uv.Y(), 1, 1e-6));
        if (!props.IsNormalDefined()) continue;
        const n = keep(props.Normal());
        const nv: Vec3 = [n.X(), n.Y(), n.Z()];
        const pA = keep(curve3.Value(curve3.FirstParameter() + Math.max(0, frac - 0.01) * (curve3.LastParameter() - curve3.FirstParameter())));
        const pB = keep(curve3.Value(curve3.FirstParameter() + Math.min(1, frac + 0.01) * (curve3.LastParameter() - curve3.FirstParameter())));
        const tu: Vec3 = [pB.X() - pA.X(), pB.Y() - pA.Y(), pB.Z() - pA.Z()];
        // v-tangent = n x tu, oriented away from the start section (+Z-ish).
        let tv: Vec3 = [
          nv[1] * tu[2] - nv[2] * tu[1],
          nv[2] * tu[0] - nv[0] * tu[2],
          nv[0] * tu[1] - nv[1] * tu[0],
        ];
        const tl = Math.hypot(tv[0], tv[1], tv[2]);
        if (tl < 1e-12) continue;
        tv = [tv[0] / tl, tv[1] / tl, tv[2] / tl];
        if (tv[2] < 0) tv = [-tv[0], -tv[1], -tv[2]];
        angles.push((Math.asin(Math.min(1, Math.abs(tv[2]))) * 180) / Math.PI);
      }
      if (angles.length) faceMeans.push(angles.reduce((a, b) => a + b, 0) / angles.length);
      }
      if (!faceMeans.length) return undefined;
      return faceMeans.reduce((a, b) => a + b, 0) / faceMeans.length;
    };

    const integrity = (shape: any) => {
      const solids = collectSolids(oc, shape, cleanup).length;
      const vol = volumeOf(shape);
      const faces = collectFaces(oc, shape, cleanup);
      const sew = keep(new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false));
      for (const f of faces) sew.Add(f);
      sew.Perform(keep(new oc.Handle_Message_ProgressIndicator_1()));
      return { solids, volume: vol, freeEdges: sew.NbFreeEdges(), faces: faces.length, bboxMinZ: bboxOf(shape).min[2] };
    };

    const runSweep = (label: string, stationsFor: (delta: number) => any[], deltas: number[]) => {
      const angles: Record<string, number | null> = {};
      for (const d of deltas) {
        const got = attempt(`${label}:delta=${d}`, () => {
          const shape = loftOf(stationsFor(d));
          const ang = takeoffDeg(shape);
          out({ [`${label}:delta=${d}`]: { takeoff: ang, ...integrity(shape) } });
          return ang ?? null;
        });
        angles[String(d)] = got ?? null;
      }
      const vals = deltas.map((d) => angles[String(d)]);
      const span = vals[0] !== null && vals[vals.length - 1] !== null ? Math.abs((vals[vals.length - 1] as number) - (vals[0] as number)) : null;
      out({ [`${label}:summary`]: { angles, spanDeg: span } });
    };

    // A. Symmetric circles r10@0 -> r6@20, extra station t=0.05 offset +delta in z.
    runSweep("symmetric", (d) => [
      circleWire(0, 0, 0, 10),
      circleWire(0, 0, 1 + d, 9.8),
      circleWire(0, 0, 20, 6),
    ], [0, 0.5, 1, 2]);

    // B. Offset circles: centres (0,0,0) -> (5,0,20).
    runSweep("offset", (d) => [
      circleWire(0, 0, 0, 10),
      circleWire(0.25, 0, 1 + d, 9.8),
      circleWire(5, 0, 20, 6),
    ], [0, 0.5, 1, 2]);

    // C. Circle -> rectangle 16x12 @20; extra station = 64-gon pointwise lerp + z offset.
    const rectPointAt = (theta: number, cz: number): Vec3 => {
      const c = Math.cos(theta), s = Math.sin(theta);
      const t = Math.min(Math.abs(8 / (c || 1e-12)), Math.abs(6 / (s || 1e-12)));
      return [c * t, s * t, cz];
    };
    runSweep("circleRect", (d) => {
      const pts: Vec3[] = [];
      for (let i = 0; i < 64; i++) {
        const th = (i / 64) * Math.PI * 2;
        const a: Vec3 = [10 * Math.cos(th), 10 * Math.sin(th), 0];
        const b = rectPointAt(th, 20);
        const tt = 0.05;
        pts.push([a[0] + tt * (b[0] - a[0]), a[1] + tt * (b[1] - a[1]), a[2] + tt * (b[2] - a[2]) + d]);
      }
      return [circleWire(0, 0, 0, 10), polygonWire(pts), rectWire(20, 8, 6)];
    }, [0, 1, 2]);

    // D. Saturation: symmetric pair with 1 vs 6 vs 12 evenly spaced intermediates (delta=0).
    for (const n of [1, 6, 12]) {
      attempt(`saturation:n=${n}`, () => {
        const wires: any[] = [circleWire(0, 0, 0, 10)];
        for (let k = 1; k <= n; k++) {
          const t = k / (n + 1);
          wires.push(circleWire(0, 0, 20 * t, 10 - 4 * t));
        }
        wires.push(circleWire(0, 0, 20, 6));
        const shape = loftOf(wires);
        out({ [`saturation:n=${n}`]: { takeoff: takeoffDeg(shape), ...integrity(shape) } });
        return true;
      });
    }

    out({ done: true, ms: Date.now() - t0 });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
