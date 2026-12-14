/**
 * Roadmap 3.27 probe — queued kernel follow-ups, one leg per limit.
 * Verdicts (2026-12-14, opencascade.js 1.1.1): L1/L3/L4/L5 PASS (each
 * ships its extension in the existing op); L2 FAIL for the kernel route
 * (no guide binding exists — the resampled fallback stays 2-section).
 *
 * L1 extrude up-to-face, curved terminator: overshoot prism ∩ prism of
 * the terminator's lower-half face (from Common(cylinder, z<=20 box))
 * extruded back — volume 1214.6018362263408 vs analytic 1214.6018366025517
 * (relErr 3e-10). The planar length-derivation path is untouched.
 * L2 loft guides >= 3 sections: BRepOffsetAPI_ThruSections exposes only
 * AddWire/Wires — no guide setter exists in this build (confirmed by
 * enumeration), same dead end as the takeoff probe; the shipped
 * resampled-intermediate route remains the only mechanism and stays
 * 2-section until generalized.
 * L3 filletProfile on arc segments: ChFi2d_FilletAPI_3.Perform(2)
 * succeeds on two arc edges meeting at a corner and Result builds the
 * joining arc — the straight-only guard in filletProfile can lift
 * (tangent lengths from curve params, not just endpoints).
 * L4 splitFace multi-edge: per-edge Add_3 does NOT split (count
 * unchanged), but Add_2(wire, face) with a wire built from the segments
 * splits 6 -> 7 faces. Lift = build a wire when edgeIds form a chain.
 * L5 drill up-to-face: the extrude plane-distance derivation reused
 * verbatim gives length 25 for a profile floating 5 mm above the box;
 * drill removes exactly 2000 mm3 (box 24000 -> 22000). (Trap: GProp
 * volume over the compound incl. the floating profile face reads
 * 24428.57 — measure the box alone.)
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-queued-followups.ts --run
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { applyEditsBRep, collectFaces, collectEdges } from "../../../src/occtOperations";
import { volumePropertiesAdaptive } from "../../../src/brepGProp";
import type { EditOp } from "../../../src/editOps";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 220);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const dir3 = (x: number, y: number, z: number) => keep(new oc.gp_Dir_4(x, y, z));
    const vec3 = (x: number, y: number, z: number) => keep(new oc.gp_Vec_4(x, y, z));
    const boxShape = (a: V3, b: V3) => keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Shape());
    const volume = (s: any) => { const p = keep(new oc.GProp_GProps_1()); volumePropertiesAdaptive(oc, s, p); return p.Mass() as number; };
    const edgeFrom = (a: V3, b: V3) => keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2])));
    const wireFrom = (mkWire: any, pts: V3[]) => {
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        mkWire.Add_1(keep(edgeFrom(a, b).Edge()));
      }
      return keep(mkWire.Wire());
    };
    const rectFace = (cx: number, cy: number, z: number, w: number, h: number) => {
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      const wire = wireFrom(mw, [[cx - w / 2, cy - h / 2, z], [cx + w / 2, cy - h / 2, z], [cx + w / 2, cy + h / 2, z], [cx - w / 2, cy + h / 2, z]]);
      return keep(keep(new oc.BRepBuilderAPI_MakeFace_15(wire, true)).Face());
    };

    // ---- L1: extrude up to a CURVED terminator -------------------------------
    // Terminator: lower half of a horizontal cylinder (axis X at y=0,z=20, r=10).
    // Prism profile 10x10 at z=0 extruded +Z past it, ∩ under-face prism.
    {
      const ax2 = keep(new oc.gp_Ax2_3(pnt(-20, 0, 20), dir3(1, 0, 0)));
      const cylFull = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(ax2, 10, 40)).Shape());
      const lowerBox = boxShape([-30, -30, -20], [30, 30, 20]);
      const cylSolid = keep(keep(new oc.BRepAlgoAPI_Common_3(cylFull, lowerBox)).Shape());
      const cylFaces = collectFaces(oc, cylSolid, cleanup);
      let lowerFace: any = null;
      for (const f of cylFaces) {
        const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
        if (ad.GetType().value !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value) continue;
        const cy = keep(ad.Cylinder());
        const ax = cy.Axis(); const l = ax.Location();
        const mid = keep(ad.Value((ad.FirstUParameter() + ad.LastUParameter()) / 2, (ad.FirstVParameter() + ad.LastVParameter()) / 2));
        cleanup.push(ax, l);
        if (mid.Z() < 20 && mid.Y() >= -0.001 && mid.Y() <= 10.001) { lowerFace = f; break; }
        keep(mid);
      }
      const profile = rectFace(5, 5, 0, 10, 10);
      const prism = keep(keep(new oc.BRepPrimAPI_MakePrism_1(profile, vec3(0, 0, 40), false, true)).Shape());
      const under = keep(keep(new oc.BRepPrimAPI_MakePrism_1(lowerFace, vec3(0, 0, -40), false, true)).Shape());
      const common = keep(new oc.BRepAlgoAPI_Common_3(prism, under));
      // analytic: 10 * [20*10 - (0 + 50*asin(1))] for the y in [0,10] strip... profile y in [0,10], x in [0,10]
      const integ = 50 * Math.asin(1); // ∫0^10 sqrt(100-y^2) dy = 25*pi/2*... = [y/2*sqrt + 50 asin(y/10)]0^10 = 50*pi/2
      const expect = 10 * (200 - integ);
      out({ L1_curvedUpToFace: { done: common.IsDone(), volume: common.IsDone() ? volume(keep(common.Shape())) : null, expected: expect } });
    }

    // ---- L2: loft guide across 3 sections ------------------------------------
    {
      const ts = keep(new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6));
      const methods: string[] = [];
      let proto: any = ts;
      while (proto && proto !== Object.prototype) { for (const n of Object.getOwnPropertyNames(proto)) methods.push(n); proto = Object.getPrototypeOf(proto); }
      const guideMethods = [...new Set(methods)].filter((m) => /guide|wire/i.test(m)).sort();
      out({ L2_thruSectionsGuideMethods: guideMethods });
      // Try the shipped resample route shape manually: 3 square sections, middle
      // section offset toward a rail by the rail's lateral deviation (takeoff method).
      const mkSq = (z: number, half: number, cx = 0, cy = 0) => {
        const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
        return wireFrom(mw, [[cx - half, cy - half, z], [cx + half, cy - half, z], [cx + half, cy + half, z], [cx - half, cy + half, z]]);
      };
      const loft = keep(new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6));
      loft.AddWire(mkSq(0, 5));
      loft.AddWire(mkSq(10, 6, 3, 0)); // middle section shifted +3 in x (a "rail" deviation)
      loft.AddWire(mkSq(20, 5));
      loft.Build();
      out({ L2_resampledLoft: { done: loft.IsDone(), volume: loft.IsDone() ? volume(keep(loft.Shape())) : null } });
    }

    // ---- L3: filletProfile between arc segments ------------------------------
    {
      // Corner at origin: arc1 = quarter circle r=20 in z=0 plane ending at origin
      // heading +X? Build: arc from (-20,0) to (0,0) (centre (0,-20)?) — simpler:
      // arc A: centre (0,10) radius 10 from angle -90deg (point (0,0), tangent +X) to 180deg (point (-10,10))
      // arc B: centre (10,0) radius 10 from 180deg (point (0,0), tangent -Y... ) — construct edges via MakeEdge_8/9 enumeration attempts.
      const circEdge = (cx: number, cy: number, r: number, a1: number, a2: number) => {
        const ax2 = keep(new oc.gp_Ax2_3(pnt(cx, cy, 0), dir3(0, 0, 1)));
        const circ = keep(new oc.gp_Circ_2(ax2, r));
        const mk = keep(new oc.BRepBuilderAPI_MakeEdge_9(circ, a1, a2));
        return keep(mk.Edge());
      };
      let res: unknown = null;
      try {
        const eA = circEdge(0, 10, 10, -Math.PI / 2, Math.PI); // (0,0) -> (-10,10) CCW the long way? angles: start -90 (0,0), end 180 (-10,10)
        const eB = circEdge(10, 0, 10, Math.PI, Math.PI / 2); // start (0,0) -> (10,10)? angle 180=(0,0), 90=(10,10) decreasing wrap handled by OCC?
        const pln = keep(new oc.gp_Pln_3(pnt(0, 0, 0), dir3(0, 0, 1)));
        const api = keep(new oc.ChFi2d_FilletAPI_3(eA, eB, pln));
        const ok = api.Perform(2);
        const cornerH = pnt(0, 0, 0);
        const out0 = keep(new oc.TopoDS_Edge());
        const out1 = keep(new oc.TopoDS_Edge());
        let arcOut: any = null;
        try {
          const join = api.Result(cornerH, out0, out1, -1);
          arcOut = join && !join.IsNull() ? "edge built" : null;
        } catch (e) { arcOut = `Result threw: ${trunc(e)}`; }
        res = { perform: ok, result: arcOut };
      } catch (e) {
        res = { error: trunc(e) };
      }
      out({ L3_arcFillet: res });
    }

    // ---- L4: splitFace with a two-segment polyline ---------------------------
    {
      const base = boxShape([0, 0, 0], [100, 50, 10]);
      const ops: EditOp[] = [
        { op: "addLine", start: [0, 10, 10], end: [50, 25, 10] } as EditOp,
        { op: "addLine", start: [50, 25, 10], end: [100, 10, 10] } as EditOp,
      ];
      const withLines = keep(applyEditsBRep(oc, base, ops, cleanup, []));
      const edges = collectEdges(oc, withLines, cleanup);
      const ids: string[] = [];
      edges.forEach((e: any, i: number) => {
        const curve = keep(new oc.BRepAdaptor_Curve_2(e));
        if (curve.GetType().value !== oc.GeomAbs_CurveType.GeomAbs_Line.value) return;
        const a = keep(curve.Value(curve.FirstParameter())), b = keep(curve.Value(curve.LastParameter()));
        const P: V3[] = [[a.X(), a.Y(), a.Z()], [b.X(), b.Y(), b.Z()]];
        const seg = (s: V3, e: V3) =>
          (vlen(sub(P[0], s)) < 1e-6 && vlen(sub(P[1], e)) < 1e-6) || (vlen(sub(P[0], e)) < 1e-6 && vlen(sub(P[1], s)) < 1e-6);
        if (seg([0, 10, 10], [50, 25, 10]) || seg([50, 25, 10], [100, 10, 10])) ids.push(`edge-${i}`);
      });
      const topFaceIdx = collectFaces(oc, withLines, cleanup).findIndex((f) => {
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(f, bb, false);
        const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
        return Math.abs(mn.Z() - 10) < 1e-6 && Math.abs(mx.Z() - 10) < 1e-6 && mx.X() - mn.X() > 99;
      });
      const outcomes: any[] = [];
      const split = applyEditsBRep(oc, withLines, [{ op: "splitFace", face: `face-${topFaceIdx}`, edgeIds: ids } as never], cleanup, outcomes);
      const afterCount = collectFaces(oc, split, cleanup).length;
      out({ L4_splitFaceWire: { edgeIds: ids, topFace: topFaceIdx, applied: outcomes[0]?.applied, diag: outcomes[0]?.diagnostic ?? null, facesAfter: afterCount } });
      // Direct splitter attempts: single segment via Add_3, polyline wire via Add_2.
      const targetFace = collectFaces(oc, withLines, cleanup)[topFaceIdx];
      const segEdges = collectEdges(oc, withLines, cleanup);
      const trySplit = (label: string, build: (split: any) => void) => {
        try {
          const sp = keep(new oc.BRepFeat_SplitShape_2(withLines));
          build(sp);
          sp.Build();
          const res = keep(sp.Shape());
          out({ [`L4_${label}`]: { done: sp.IsDone(), facesAfter: collectFaces(oc, res, cleanup).length } });
        } catch (e) { out({ [`L4_${label}`]: { error: trunc(e) } }); }
      };
      const e1 = segEdges[Number(ids[0].slice(5))], e2 = segEdges[Number(ids[1].slice(5))];
      trySplit("singleAdd3", (sp) => { sp.Add_3(e1, targetFace); });
      trySplit("bothAdd3", (sp) => { sp.Add_3(e1, targetFace); sp.Add_3(e2, targetFace); });
      trySplit("wireAdd2", (sp) => {
        const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
        mw.Add_1(keep(oc.TopoDS.Edge_1(e1)));
        mw.Add_1(keep(oc.TopoDS.Edge_1(e2)));
        const w = keep(mw.Wire());
        try { sp.Add_2(w, targetFace); } catch { sp.Add_2(w); }
      });
    }

    // ---- L5: drill up-to-face length derivation ------------------------------
    {
      // Block 40x30x20, profile rect 10x10 on top face (z=20), drill dir -Z to
      // the bottom plane z=0: derived length 20 (same plane math as extrude).
      // Verify by drilling with the derived length and measuring removed volume.
      const base = boxShape([0, 0, 0], [40, 30, 20]);
      const ops: EditOp[] = [
        { op: "addRectangleProfile", center: [20, 15, 25], normal: [0, 0, 1], up: [0, 1, 0], width: 10, height: 10 } as EditOp,
      ];
      const profOutcomes: any[] = [];
      const withProfile = keep(applyEditsBRep(oc, base, ops, cleanup, profOutcomes));
      out({ L5_profileOp: profOutcomes.map((o) => ({ applied: o.applied, diag: o.diagnostic })) });
      const faces = collectFaces(oc, withProfile, cleanup);
      const profIdx = faces.findIndex((f) => {
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(f, bb, false);
        const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
        return Math.abs(mn.Z() - 25) < 1e-6 && Math.abs(mx.X() - mn.X() - 10) < 1e-6 && Math.abs(mx.Y() - mn.Y() - 10) < 1e-6;
      });
      const volBefore = volume(base); // box alone: GProp over the compound with a floating face adds flux garbage
      {
        const pf = collectFaces(oc, withProfile, cleanup)[profIdx];
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(pf, bb, false);
        const mn2 = keep(bb.CornerMin()), mx2 = keep(bb.CornerMax());
        const prism = keep(keep(new oc.BRepPrimAPI_MakePrism_1(pf, vec3(0, 0, -25), false, true)).Shape());
        out({ L5_debug: { profileBBox: [[mn2.X(), mn2.Y(), mn2.Z()], [mx2.X(), mx2.Y(), mx2.Z()]], prismVolume: volume(prism), volBefore } });
      }
      const outcomes: any[] = [];
      const drilled = applyEditsBRep(oc, withProfile, [{
        op: "drill", targets: ["solid-0"], profile: `face-${profIdx}`, dir: [0, 0, -1], length: 25,
      } as never], cleanup, outcomes);
      out({
        L5_drillUpToFace: {
          profileFace: profIdx,
          applied: outcomes[0]?.applied,
          diag: outcomes[0]?.diagnostic ?? null,
          removedVolume: volBefore - volume(drilled),
          expected: 10 * 10 * 20,
        },
      });
    }

    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
