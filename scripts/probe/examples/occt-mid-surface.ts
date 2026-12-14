/**
 * Roadmap 3.21 probe — mid-surface extraction for thin-walled solids.
 * PASS on the gate (2026-12-14, opencascade.js 1.1.1; admitted to Ready
 * product work as 2.12). Tube junctions are the partial leg.
 *
 * Pairing is analytic over classified faces (no sampling): plane pairs in
 * one canonical-normal group accepted only under the thin rule
 * t < 0.25 * min(in-plane extents) (rejects the block's t=3/4 pair and the
 * L-bracket end faces at t=20 against extent 40), multi-wire faces
 * excluded (tube end annuli), coaxial cylinder pairs by axis line + delta r.
 * The inner face of a pair is the one whose centre lies strictly inside
 * the solid bbox. `BRepClass3d_SolidClassifier` did NOT bind in any tried
 * ctor form (returns null) — do not build on it.
 *
 * Mid-face route: `BRepOffsetAPI_MakeOffsetShape_1.PerformByJoin(face, d)`
 * (the wrap call shape) on the INNER plane face by t/2 toward the partner
 * for planes; for cylinders the OUTER face offset inward by t/2 (Skin or
 * Pipe mode on the inner cylinder trims to half the arc: 62.83 of 125.66;
 * outerSkin gives the full r+t/2 arc exactly). Sign validated against the
 * computed expected area (rMid * theta_Uspan * axialSpan).
 *
 * Results: plate mid area 1200 = pair mean exactly. L-bracket sews to ONE
 * shell (freeEdges 8 = sheet boundary only) at 1725.6637061436 = mean pair
 * area exactly. Box tube: four wall mids exact from inner faces (1080
 * each) but corners gap ~1 mm diagonal (freeEdges 16; inner-offset faces
 * end at inner corners) — junction extension to the corner midlines is
 * the remaining work. Variable thickness (walls 2 and 3): both plane
 * pairs found at their own t with correct mids; bend cylinders unpaired
 * (fillet axes 1 mm apart) leaving the bend gap. block.stp: no pairs
 * under the thin rule — the refusal leg.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-mid-surface.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectFaces, collectSolids, collectEdges } from "../../../src/occtOperations";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "../../../src/brepGProp";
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
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const canon = (n: V3): V3 => {
  const c = norm(n);
  for (const v of c) { if (v > 1e-12) return c; if (v < -1e-12) return mul(c, -1); }
  return c;
};

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const boxShape = (a: V3, b: V3) => keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Shape());
    const cut = (a: any, b: any) => { const o = keep(new oc.BRepAlgoAPI_Cut_3(a, b)); if (!o.IsDone()) throw new Error("cut failed"); return keep(o.Shape()); };

    interface FaceInfo {
      idx: number; face: any; kind: string; normal?: V3; origin?: V3;
      radius?: number; axisLoc?: V3; axisDir?: V3; nodes: V3[]; center: V3; area: number; wires: number;
      extentMin: number;
      thetaRad?: number;
    }
    const classify = (shape: any): FaceInfo[] => {
      keep(new oc.BRepMesh_IncrementalMesh_2(shape, 0.25, false, 0.5, true));
      const faces = collectFaces(oc, shape, cleanup);
      const E = oc.GeomAbs_SurfaceType;
      return faces.map((face, idx) => {
        const ad = keep(new oc.BRepAdaptor_Surface_2(face, true));
        const t = ad.GetType().value;
        const loc = keep(new oc.TopLoc_Location_1());
        const handle = oc.BRep_Tool.Triangulation(face, loc);
        const nodes: V3[] = [];
        if (handle && !handle.IsNull()) {
          const tri = handle.get();
          const trsf = loc.IsIdentity() ? null : loc.Transformation();
          if (trsf) cleanup.push(trsf);
          const m = trsf ? [trsf.Value(1,1),trsf.Value(1,2),trsf.Value(1,3),trsf.Value(1,4),trsf.Value(2,1),trsf.Value(2,2),trsf.Value(2,3),trsf.Value(2,4),trsf.Value(3,1),trsf.Value(3,2),trsf.Value(3,3),trsf.Value(3,4)] : null;
          for (let i = 1; i <= tri.NbNodes(); i++) {
            const p = tri.Node(i);
            let x = p.X(), y = p.Y(), z = p.Z();
            p.delete();
            if (m) { const nx = m[0]*x+m[1]*y+m[2]*z+m[3], ny = m[4]*x+m[5]*y+m[6]*z+m[7], nz = m[8]*x+m[9]*y+m[10]*z+m[11]; x=nx;y=ny;z=nz; }
            nodes.push([x, y, z]);
          }
        }
        const center = nodes.length ? nodes.reduce((a, p) => add(a, p), [0,0,0] as V3).map((v) => v / nodes.length) as V3 : [0,0,0] as V3;
        const props = keep(new oc.GProp_GProps_1());
        surfacePropertiesAdaptive(oc, face, props);
        const area = props.Mass() as number;
        const wex = keep(new oc.TopExp_Explorer_2(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        let wires = 0;
        while (wex.More()) { wires++; wex.Next(); }
        const ptOf = (h: any): V3 => [h.X(), h.Y(), h.Z()];
        const base = { idx, face, nodes, center, area, wires, extentMin: 0 };
        if (t === E.GeomAbs_Plane.value) {
          const pl = ad.Plane(); cleanup.push(pl);
          const o = pl.Location(); const ax = pl.Axis(); const d = ax.Direction();
          const info: FaceInfo = { ...base, kind: "plane", normal: norm(ptOf(d)), origin: ptOf(o) };
          cleanup.push(o, ax, d);
          // in-plane extents from nodes
          const n = info.normal!;
          const seed: V3 = Math.abs(n[0]) < 0.9 ? [1,0,0] : [0,1,0];
          const e1 = norm(sub(seed, mul(n, dot(seed, n))));
          const e2 = norm(cross(n, e1));
          const proj = (arr: V3[]) => { const s = arr.map((p) => dot(p, e1)); const s2 = arr.map((p) => dot(p, e2)); return [Math.max(...s)-Math.min(...s), Math.max(...s2)-Math.min(...s2)]; };
          const [a1, a2] = proj(nodes);
          info.extentMin = Math.min(a1, a2);
          return info;
        }
        if (t === E.GeomAbs_Cylinder.value) {
          const cy = ad.Cylinder(); cleanup.push(cy);
          const ax = cy.Axis(); const l = ax.Location(); const d = ax.Direction();
          const info: FaceInfo = { ...base, kind: "cylinder", radius: cy.Radius(), axisLoc: ptOf(l), axisDir: norm(ptOf(d)), thetaRad: Math.abs(ad.LastUParameter() - ad.FirstUParameter()) };
          cleanup.push(ax, l, d);
          return info;
        }
        return { ...base, kind: t === E.GeomAbs_Sphere.value ? "sphere" : "other" };
      });
    };

    // Point-in-solid via classifier enumeration (first form that binds).
    const insideSolid = (shape: any, p: V3): boolean | null => {
      const solids = collectSolids(oc, shape, cleanup);
      const s = solids.length ? solids[0].solid : shape;
      const pt = pnt(p[0], p[1], p[2]);
      const inState = oc.TopAbs_State?.TopAbs_IN?.value;
      const attempts: Array<() => any> = [
        () => new oc.BRepClass3d_SolidClassifier_1(s, pt, 1e-7),
        () => new oc.BRepClass3d_SolidClassifier_2(s, pt, 1e-7),
        () => new oc.BRepClass3d_SolidClassifier(s, pt, 1e-7),
        () => new oc.BRepClass3d_SolidClassifier_1(s, pt),
        () => new oc.BRepClass3d_SolidClassifier(s, pt),
      ];
      for (const make of attempts) {
        try {
          const clf = make();
          const st = clf.State();
          return (st?.value ?? st) === inState || st?.value === inState;
        } catch { /* next candidate */ }
      }
      return null;
    };

    interface Pair { a: FaceInfo; b: FaceInfo; t: number; inner: FaceInfo }
    const pairFaces = (shape: any, faces: FaceInfo[], label: string): Pair[] => {
      const pairs: Pair[] = [];
      const used = new Set<number>();
      const planes = faces.filter((f) => f.kind === "plane" && f.wires === 1);
      for (let i = 0; i < planes.length; i++) {
        if (used.has(planes[i].idx)) continue;
        const a = planes[i];
        let best: FaceInfo | null = null, bestT = Infinity;
        for (const b of planes) {
          if (b.idx === a.idx || used.has(b.idx)) continue;
          if (vlen(sub(canon(b.normal!), canon(a.normal!))) > 1e-9) continue;
          const t = Math.abs(dot(sub(b.origin!, a.origin!), canon(a.normal!)));
          if (t <= 0 || t >= bestT) continue;
          if (!(t < 0.25 * Math.min(a.extentMin, b.extentMin))) continue; // thin-wall rule
          const mid = mul(add(a.center, b.center), 0.5);
          const inside = insideSolid(shape, mid);
          if (inside === false) continue;
          best = b; bestT = t;
        }
        if (best) {
          used.add(a.idx); used.add(best.idx);
          pairs.push({ a, b: best, t: bestT, inner: a });
        }
      }
      const cyls = faces.filter((f) => f.kind === "cylinder");
      for (let i = 0; i < cyls.length; i++) for (let j = i + 1; j < cyls.length; j++) {
        const a = cyls[i], b = cyls[j];
        if (Math.abs(Math.abs(dot(a.axisDir!, b.axisDir!)) - 1) > 1e-9) continue;
        const d = sub(b.axisLoc!, a.axisLoc!);
        const perp = vlen(sub(d, mul(a.axisDir!, dot(d, a.axisDir!))));
        if (perp > 1e-6) continue;
        pairs.push({ a, b, t: Math.abs(a.radius! - b.radius!), inner: a.radius! < b.radius! ? a : b });
      }
      out({ [`${label}:pairs`]: pairs.map((p) => ({ a: p.a.idx, b: p.b.idx, t: +p.t.toFixed(4), inner: p.inner.idx, kinds: `${p.a.kind}/${p.b.kind}` })) });
      return pairs;
    };

    const offsetFace = (face: any, d: number): any => {
      const mk = keep(new oc.BRepOffsetAPI_MakeOffsetShape_1());
      mk.PerformByJoin(face, d, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin.value, false, false, oc.GeomAbs_JoinType.GeomAbs_Arc.value, false);
      if (!mk.IsDone()) return null;
      const exp = keep(new oc.TopExp_Explorer_2(keep(mk.Shape()), oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      let found: any = null; let n = 0;
      while (exp.More()) { n++; found = exp.Current(); exp.Next(); }
      return n === 1 ? keep(found) : null;
    };

    const sewAndMeasure = (label: string, midFaces: any[]) => {
      // Open sheet: success = ONE shell in the sewn result (its boundary
      // edges stay free by design); NbFreeEdges==0 is the closed-shell signal.
      for (const tol of [1e-6, 1e-5, 1e-4, 1e-3]) {
        const sew = keep(new oc.BRepBuilderAPI_Sewing(tol, true, true, true, false));
        for (const f of midFaces) sew.Add(f);
        sew.Perform(keep(new oc.Handle_Message_ProgressIndicator_1()));
        const shape = keep(sew.SewedShape());
        const shexp = keep(new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        let shells = 0;
        while (shexp.More()) { shells++; shexp.Next(); }
        const props = keep(new oc.GProp_GProps_1());
        surfacePropertiesAdaptive(oc, shape, props);
        out({ [`${label}:sewn`]: { tol, freeEdges: sew.NbFreeEdges(), shells, area: props.Mass() } });
        if (shells === 1) return;
      }
    };

    const run = (label: string, shape: any) => {
      const faces = classify(shape);
      const pairs = pairFaces(shape, faces, label);
      {
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(shape, bb, false);
        const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
        const lo: V3 = [mn.X(), mn.Y(), mn.Z()], hi: V3 = [mx.X(), mx.Y(), mx.Z()];
        const strictInside = (c: V3) => c.every((v, i) => v > lo[i] + 1e-6 && v < hi[i] - 1e-6);
        for (const p of pairs) {
          if (p.a.kind !== "plane") continue;
          const aIn = strictInside(p.a.center), bIn = strictInside(p.b.center);
          p.inner = aIn && !bIn ? p.a : bIn && !aIn ? p.b : p.a;
        }
      }
      out({ [`${label}:faces`]: faces.map((f) => ({ idx: f.idx, kind: f.kind, wires: f.wires, area: +f.area.toFixed(2), extMin: +f.extentMin.toFixed(2) })) });
      const midFaces: any[] = [];
      const meanArea = pairs.reduce((acc, p) => acc + (p.a.area + p.b.area) / 2, 0);
      for (const p of pairs) {
        let f = p.inner;
        let dSigned = 0;
        if (p.a.kind === "cylinder") {
          // Inner-cylinder Skin offset trims to half the arc (probed); the
          // OUTER cylinder offset inward by t/2 gives the full mid-arc.
          // Sign is validated by the result's distance from the axis.
          const outerF = p.inner === p.a ? p.b : p.a;
          const rMid = Math.min(p.a.radius!, p.b.radius!) + p.t / 2;
          let chosen: any = null;
          for (const dtry of [-p.t / 2, p.t / 2]) {
            const cand = offsetFace(outerF.face, dtry);
            if (!cand) continue;
            const bb = keep(new oc.Bnd_Box_1());
            oc.BRepBndLib.Add(cand, bb, false);
            const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
            const cc: V3 = [(mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2];
            const rel = sub(cc, outerF.axisLoc!);
            const distAxis = vlen(sub(rel, mul(outerF.axisDir!, dot(rel, outerF.axisDir!))));
            // bbox centre of an arc face is inside the arc chord — use area instead below.
            void distAxis;
            const mp2 = keep(new oc.GProp_GProps_1());
            surfacePropertiesAdaptive(oc, cand, mp2);
            const axialSpan = (() => { const s = outerF.nodes.map((n) => dot(n, outerF.axisDir!)); return Math.max(...s) - Math.min(...s); })();
            const expect = (Math.min(p.a.radius!, p.b.radius!) + p.t / 2) * (outerF.thetaRad ?? 0) * axialSpan;
            if (Math.abs((mp2.Mass() as number) - expect) < 1) { chosen = cand; dSigned = dtry; break; }
            if (!chosen) { chosen = cand; dSigned = dtry; }
          }
          f = outerF;
          const mf2 = chosen;
          out({ [`${label}:mid`]: { pair: [p.a.idx, p.b.idx], route: "outerCyl", d: dSigned, built: mf2 !== null } });
          if (mf2) midFaces.push(mf2);
          continue;
        }
        const dirToPartner = sub(p.inner === p.a ? p.b.center : p.a.center, f.center);
        const nrm = f.normal!;
        const s = dot(dirToPartner, nrm) >= 0 ? 1 : -1;
        const mf = offsetFace(f.face, (s * p.t) / 2);
        let midInfo: unknown = null;
        if (mf) {
          const mp = keep(new oc.GProp_GProps_1());
          surfacePropertiesAdaptive(oc, mf, mp);
          const bb = keep(new oc.Bnd_Box_1());
          oc.BRepBndLib.Add(mf, bb, false);
          const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
          midInfo = { area: mp.Mass(), bbox: [[mn.X(), mn.Y(), mn.Z()], [mx.X(), mx.Y(), mx.Z()]] };
        }
        out({ [`${label}:mid`]: { pair: [p.a.idx, p.b.idx], inner: f.idx, d: (s * p.t) / 2, built: mf !== null, midInfo } });
        if (mf) midFaces.push(mf);
      }
      // Cylinder-pair offset variants: inner+Skin (used above), outer+Skin, inner+Pipe.
      for (const p of pairs.filter((x) => x.a.kind === "cylinder")) {
        const variants: Array<[string, any, number, string]> = [
          ["innerSkin", p.inner.face, 1, "skin"],
          ["outerSkin", (p.inner === p.a ? p.b : p.a).face, -1, "skin"],
          ["innerPipe", p.inner.face, 1, "pipe"],
        ];
        for (const [vname, face, d, mode] of variants) {
          try {
            const mk = keep(new oc.BRepOffsetAPI_MakeOffsetShape_1());
            mk.PerformByJoin(face, d, 1e-6, mode === "skin" ? oc.BRepOffset_Mode.BRepOffset_Skin.value : oc.BRepOffset_Mode.BRepOffset_Pipe.value, false, false, oc.GeomAbs_JoinType.GeomAbs_Arc.value, false);
            if (!mk.IsDone()) { out({ [`${label}:variant`]: { vname, done: false } }); continue; }
            const mp = keep(new oc.GProp_GProps_1());
            surfacePropertiesAdaptive(oc, keep(mk.Shape()), mp);
            const bb = keep(new oc.Bnd_Box_1());
            oc.BRepBndLib.Add(keep(mk.Shape()), bb, false);
            const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
            out({ [`${label}:variant`]: { vname, area: mp.Mass(), bbox: [[mn.X(), mn.Y(), mn.Z()], [mx.X(), mx.Y(), mx.Z()]] } });
          } catch (e) { out({ [`${label}:variant`]: { vname, error: trunc(e) } }); }
        }
      }
      if (midFaces.length) sewAndMeasure(label, midFaces);
      out({ [`${label}:meanPairArea`]: meanArea });
      return { faces, pairs };
    };

    const plate = boxShape([0, 0, 0], [40, 30, 2]);
    out({ classifierProbe: { inside: insideSolid(plate, [20, 15, 1]), outside: insideSolid(plate, [20, 15, 5]) } });
    run("plate", plate);

    oc.FS.writeFile("/l.step", fs.readFileSync("examples/STP/sheet-l-bracket.stp"));
    const lShape = keep(readShape(oc, "/l.step", "step", cleanup));
    run("Lbracket", lShape);

    const tubeShape = cut(boxShape([0, 0, 0], [40, 40, 30]), boxShape([2, 2, -1], [38, 38, 31]));
    run("tube", tubeShape);

    // Variable thickness L: vertical wall 3, horizontal wall 2 (fillet axes offset).
    {
      const edgeCenter2 = (edge: any): V3 => {
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(edge, bb, false);
        const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
        return [(mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2];
      };
      const filletAt = (shape: any, center: V3, radius: number) => {
        const mk = keep(new oc.BRepFilletAPI_MakeFillet(shape, oc.ChFi3d_FilletShape.ChFi3d_Rational));
        const edges = collectEdges(oc, shape, cleanup) as any[];
        let best: any = null, bestD = Infinity;
        for (const ed of edges) { const d = vlen(sub(edgeCenter2(ed), center)); if (d < bestD) { bestD = d; best = ed; } }
        mk.Add_2(radius, oc.TopoDS.Edge_1(best));
        const shaped = keep(mk.Shape());
        if (!mk.IsDone()) throw new Error("var fillet failed");
        return shaped;
      };
      const v0 = cut(boxShape([0, 0, 0], [50, 20, 40]), boxShape([3, -1, 2], [51, 21, 41]));
      const vShape = filletAt(filletAt(v0, [3, 10, 2], 3), [0, 10, 0], 5);
      run("varThick", vShape);
    }

    oc.FS.writeFile("/b.step", fs.readFileSync("examples/STP/block.stp"));
    const blockShape = keep(readShape(oc, "/b.step", "step", cleanup));
    const bf = classify(blockShape);
    const bpairs = pairFaces(blockShape, bf, "block");
    out({ blockRatios: bpairs.map((p) => ({ t: p.t, ratioToMinExtent: p.t / Math.min(p.a.extentMin, p.b.extentMin) })) });
    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
