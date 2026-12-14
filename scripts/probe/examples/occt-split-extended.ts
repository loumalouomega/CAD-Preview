/**
 * Roadmap 3.29 probe — split a solid by an extended face / extruded edges.
 * PARTIAL (2026-12-14, opencascade.js 1.1.1; narrowed to planar faces).
 *
 * L1 extended plane face: the L-bracket inner-bottom plane (z=2) extended
 * to a 200x200 face by wire + MakeFace_15, split via
 * BRepAlgoAPI_Splitter_1 (SetArguments/SetTools TopTools lists, Append_1,
 * Build): two solids [1911.82, 1539.50] summing to the original
 * 3451.3274074225933 within 8e-6 abs (2.4e-9 rel).
 * L3 extruded-edge curtain: a rectangle face swept from a picked top edge
 * (extended past the solid ends, swept diagonally inward) splits
 * block.stp into [22.5, 37.5] = 60. A flush, boundary-coincident curtain
 * does not split (single solid back) — the tool must cut the interior.
 * L2 extended cylinder face FAILS at the splitter: the bounded face
 * itself construction from MakeFace_21(surfaceHandle, on-surface wire)
 * succeeds, but BRepAlgoAPI_Splitter aborts the WASM module
 * (___cxa_can_catch is not defined) on the periodic face tool. Recorded
 * as the failing call; gate therefore partial = planar faces only.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-split-extended.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectSolids, collectFaces, collectEdges } from "../../../src/occtOperations";
import { volumePropertiesAdaptive } from "../../../src/brepGProp";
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
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const dir3 = (x: number, y: number, z: number) => keep(new oc.gp_Dir_4(x, y, z));
    const vec3 = (x: number, y: number, z: number) => keep(new oc.gp_Vec_4(x, y, z));
    const volume = (s: any) => { const p = keep(new oc.GProp_GProps_1()); volumePropertiesAdaptive(oc, s, p); return p.Mass() as number; };
    const wireFromPts = (pts: V3[]) => {
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        mw.Add_1(keep(keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Edge()));
      }
      return keep(mw.Wire());
    };
    const faceFromWire = (w: any) => keep(keep(new oc.BRepBuilderAPI_MakeFace_15(w, true)).Face());
    const splitWithTool = (shape: any, toolFace: any) => {
      const splitter = keep(new oc.BRepAlgoAPI_Splitter_1());
      const args = keep(new oc.TopTools_ListOfShape_1());
      args.Append_1(shape);
      const tools = keep(new oc.TopTools_ListOfShape_1());
      tools.Append_1(toolFace);
      splitter.SetArguments(args);
      splitter.SetTools(tools);
      splitter.Build();
      if (!splitter.IsDone()) return null;
      return keep(splitter.Shape());
    };
    const solidVolumes = (shape: any) => collectSolids(oc, shape, cleanup).map((s: any) => volume(s.solid));

    // ---- L1: extended plane face (L-bracket inner bottom plane z=2) ----
    oc.FS.writeFile("/k.step", fs.readFileSync("examples/STP/block.stp"));
    const block = keep(readShape(oc, "/k.step", "step", cleanup));
    const blockVol = volume(block);
    oc.FS.writeFile("/l.step", fs.readFileSync("examples/STP/sheet-l-bracket.stp"));
    const lShape = keep(readShape(oc, "/l.step", "step", cleanup));
    const lVol = volume(lShape);
    {
      const faces = collectFaces(oc, lShape, cleanup);
      // Inner bottom face: plane z=2 with normal ~Z and origin z=2.
      let sideFace: any = null, sideInfo: any = null;
      for (const f of faces) {
        const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
        if (ad.GetType().value !== oc.GeomAbs_SurfaceType.GeomAbs_Plane.value) continue;
        const pl = keep(ad.Plane());
        const ax = keep(pl.Axis()); const d = ax.Direction();
        const n: V3 = norm([d.X(), d.Y(), d.Z()]);
        const lo = keep(pl.Location());
        cleanup.push(ax, d, lo);
        if (Math.abs(Math.abs(n[2]) - 1) < 1e-9 && Math.abs(lo.Z() - 2) < 1e-6) { sideFace = f; sideInfo = { n, origin: [lo.X(), lo.Y(), lo.Z()] as V3, pln: pl }; break; }
      }
      const L = 100;
      const n: V3 = sideInfo.n;
      const seed: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e1 = norm(sub(seed, mul(n, dot(seed, n))));
      const e2 = norm(cross(n, e1));
      const o: V3 = sideInfo.origin;
      const corners: V3[] = [
        add(o, add(mul(e1, -L), mul(e2, -L))),
        add(o, add(mul(e1, L), mul(e2, -L))),
        add(o, add(mul(e1, L), mul(e2, L))),
        add(o, add(mul(e1, -L), mul(e2, L))),
      ];
      const tool = faceFromWire(wireFromPts(corners));
      const splitRes = splitWithTool(lShape, tool);
      out({
        L1: {
          volBefore: lVol,
          done: splitRes !== null,
          vols: splitRes ? solidVolumes(splitRes) : null,
          sumErr: splitRes ? Math.abs(solidVolumes(splitRes).reduce((a: number, b: number) => a + b, 0) - lVol) : null,
        },
      });
    }

    // ---- L3: curtain from a picked edge swept down ----
    {
      const edges = collectEdges(oc, block, cleanup);
      // Pick the longest line edge lying in a top horizontal plane (max z).
      let picked: any = null;
      let bestLen = -1;
      for (const e of edges) {
        const curve = keep(new oc.BRepAdaptor_Curve_2(e));
        if (curve.GetType().value !== oc.GeomAbs_CurveType.GeomAbs_Line.value) continue;
        const a = keep(curve.Value(curve.FirstParameter())), b = keep(curve.Value(curve.LastParameter()));
        const len = Math.hypot(b.X() - a.X(), b.Y() - a.Y(), b.Z() - a.Z());
        if (Math.abs(a.Z() - b.Z()) < 1e-9 && a.Z() > 1 && len > bestLen) { bestLen = len; picked = e; }
      }
      // Extend the picked edge past the solid ends: a flush curtain does not split.
      const pc = keep(new oc.BRepAdaptor_Curve_2(picked));
      const pa = keep(pc.Value(pc.FirstParameter())), pb = keep(pc.Value(pc.LastParameter()));
      const dEdge: V3 = norm(sub([pb.X(), pb.Y(), pb.Z()], [pa.X(), pa.Y(), pa.Z()]));
      const ext = (q: V3, s: number): V3 => [q[0] + dEdge[0] * s, q[1] + dEdge[1] * s, q[2] + dEdge[2] * s];
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      mw.Add_1(keep(keep(new oc.BRepBuilderAPI_MakeEdge_3(
        pnt(...ext([pa.X(), pa.Y(), pa.Z()], -10) as [number, number, number]),
        pnt(...ext([pb.X(), pb.Y(), pb.Z()], 10) as [number, number, number])
      )).Edge()));
      const wire = keep(mw.Wire());
      const edgeMid: V3 = [(pa.X() + pb.X()) / 2, (pa.Y() + pb.Y()) / 2, (pa.Z() + pb.Z()) / 2];
      const sweep: V3 = [-Math.sign(edgeMid[0]) * 4, -Math.sign(edgeMid[1]) * 4, -5];
      const eA = ext([pa.X(), pa.Y(), pa.Z()], -10), eB = ext([pb.X(), pb.Y(), pb.Z()], 10);
      const rectWire = wireFromPts([eA, eB, add(eB, sweep), add(eA, sweep)]);
      const curtain = faceFromWire(rectWire);
      const faceEx = keep(new oc.TopExp_Explorer_2(curtain, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      const curtainFace = faceEx.More() ? keep(oc.TopoDS.Face_1(faceEx.Current())) : curtain;
      out({ L3_curtain: { type: curtain.ShapeType(), value: curtain.ShapeType()?.value ?? curtain.ShapeType(), faceFound: faceEx.More() } });
      const splitRes = splitWithTool(block, curtainFace);
      out({
        L3: {
          picked: picked !== null,
          done: splitRes !== null,
          vols: splitRes ? solidVolumes(splitRes) : null,
          sumErr: splitRes ? Math.abs(solidVolumes(splitRes).reduce((a: number, b: number) => a + b, 0) - lVol) : null,
        },
      });
    }
    // ---- L2: extended cylinder (hole) face on a drilled plate ----
    {
      const plate = keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(0, 0, 0), pnt(40, 30, 6))).Shape());
      const ax2 = keep(new oc.gp_Ax2_3(pnt(20, 15, -1), dir3(0, 0, 1)));
      const holeTool = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(ax2, 5, 8)).Shape());
      const cutOp = keep(new oc.BRepAlgoAPI_Cut_3(plate, holeTool));
      const drilled = keep(cutOp.Shape());
      const volBefore = volume(drilled);
      const faces = collectFaces(oc, drilled, cleanup);
      let holeFace: any = null;
      for (const f of faces) {
        const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
        if (ad.GetType().value === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value) { holeFace = f; holeAd = ad; break; }
      }
      var holeAd: any;
      const surfHandle = oc.BRep_Tool.Surface_2(holeFace);
      cleanup.push(surfHandle);
      try {
        const probe2 = new oc.BRepBuilderAPI_MakeFace_2(surfHandle);
        const ms: string[] = [];
        let pr: any = probe2;
        while (pr && pr !== Object.prototype) { for (const nm of Object.getOwnPropertyNames(pr)) ms.push(nm); pr = Object.getPrototypeOf(pr); }
        out({ L2_makeFace2Methods: [...new Set(ms)].filter((m) => /init|bound|face/i.test(m)).sort() });
        cleanup.push(probe2);
      } catch (e) { out({ L2_makeFace2Methods: { error: trunc(e) } }); }
      const circAt = (z: number) => keep(new oc.gp_Circ_2(keep(new oc.gp_Ax2_3(pnt(20, 15, z), dir3(0, 0, 1))), 5));
      const arcEdge = (z: number, a1: number, a2: number) => keep(keep(new oc.BRepBuilderAPI_MakeEdge_9(circAt(z), a1, a2)).Edge());
      const lineEdge = (a: V3, b: V3) => keep(keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Edge());
      const cylWire = () => {
        const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
        mw.Add_1(arcEdge(-20, 0, Math.PI));
        mw.Add_1(lineEdge([15, 15, -20], [15, 15, 26]));
        mw.Add_1(arcEdge(26, Math.PI, 2 * Math.PI));
        mw.Add_1(lineEdge([25, 15, 26], [25, 15, -20]));
        return keep(mw.Wire());
      };
      const attempts: Array<[string, () => any]> = [
        ["MakeFace_21(surf,wire)", () => new oc.BRepBuilderAPI_MakeFace_21(surfHandle, cylWire(), true)],
      ];
      let toolFace: any = null, usedAttempt = "";
      for (const [name, make] of attempts) {
        out({ L2_step: `trying ${name}` });
        try {
          const mf = keep(make());
          const f = mf.Face ? mf.Face() : mf;
          out({ L2_step: `${name} built`, isNull: f?.IsNull?.() });
          if (f && !f.IsNull()) { toolFace = keep(f); usedAttempt = name; break; }
        } catch (e) { out({ L2_attempt: { name, error: trunc(e) } }); }
      }
      let res: unknown = null;
      out({ L2_step: `toolFace=${!!toolFace} attempt=${usedAttempt}` });
      if (toolFace) {
        const splitRes = splitWithTool(drilled, toolFace);
        res = {
          attempt: usedAttempt,
          volBefore,
          done: splitRes !== null,
          vols: splitRes ? solidVolumes(splitRes) : null,
          sumErr: splitRes ? Math.abs(solidVolumes(splitRes).reduce((a: number, b: number) => a + b, 0) - volBefore) : null,
        };
      }
      out({ L2: res });
    }

    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
