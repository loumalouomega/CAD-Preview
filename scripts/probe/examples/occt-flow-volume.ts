/**
 * Roadmap 3.23 probe — flow-volume extraction from a B-rep body. PASS
 * (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work as the
 * flow-volume item).
 *
 * Hypothesis: the fluid region of a flow problem can be derived from the
 * solid model with shipped booleans — external enclosure minus body,
 * internal cavity capped from its openings — with faces groupable into
 * inlet caps, walls and far field.
 *
 * Leg 1 (external, bull.stp): box enclosure (upstream 1.0 diag, downstream
 *   3.0, lateral 0.75) cut by the body → 1 solid, 42 faces (6 box + 36
 *   body), volume error 4e-12 relative. Call-shape fact: `Cut_3` against
 *   the readShape COMPOUND returns IsDone() false — extract the solid
 *   (`collectSolids`) first.
 * Leg 2 (internal, authored pipe + tee): openings are the inner wires of
 *   outer faces (found via `TopoDS_Iterator_2(face, true, true)` direct
 *   children — `TopExp_Explorer_2(face, WIRE)` returned none here), capped
 *   with `BRepOffsetAPI_MakeFilling` (the addSurfaceFilling call shape),
 *   sewn with inner faces at tol 1e-6 (`NbFreeEdges() === 0`) → cavity
 *   volumes exact (40000 and 44000 mm3, straight pipe and tee).
 * Leg 3 (C-shape): half-cylinder upstream fused to a downstream box, minus
 *   the body → 1 solid; meshed at sizeMax = diag/8 it takes 37,937 elements
 *   against the box enclosure's 45,845 (−17 %) at the same inlet plane.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-flow-volume.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { volumePropertiesAdaptive, surfacePropertiesAdaptive } from "../../../src/brepGProp";
import { bboxCenter, collectFaces, collectSolids } from "../../../src/occtOperations";
import { generateMesh } from "../../../src/gmshService";
import { kernelVersions } from "../../../src/kernelVersions";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 220);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;

function attempt<T>(label: string, f: () => T): T | undefined {
  try { const r = f(); out({ step: label, ok: true }); return r; }
  catch (e) { out({ step: label, ok: false, error: typeof e === "number" ? `raw ${e}` : trunc(e) }); return undefined; }
}

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const t0 = Date.now();
  try {
    out({ versions: kernelVersions(), fixture: "examples/STP/bull.stp" });
    const SOLID = oc.TopAbs_ShapeEnum.TopAbs_SOLID.value;
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE.value;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE.value;

    const volumeOf = (shape: any): number => {
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, shape, props);
      return props.Mass();
    };
    const areaOf = (shape: any): number => {
      const props = keep(new oc.GProp_GProps_1());
      surfacePropertiesAdaptive(oc, shape, props);
      return props.Mass();
    };
    const bboxOf = (shape: any): { min: [number, number, number]; max: [number, number, number] } => {
      const box = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(shape, box, false);
      const mn = keep(box.CornerMin());
      const mx = keep(box.CornerMax());
      return { min: [mn.X(), mn.Y(), mn.Z()], max: [mx.X(), mx.Y(), mx.Z()] };
    };
    const explore = (shape: any, type: number): any[] => {
      const ex = keep(new oc.TopExp_Explorer_2(shape, type, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      const out2: any[] = [];
      for (; ex.More(); ex.Next()) out2.push(keep(ex.Current()));
      return out2;
    };
    const makeBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
      keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(x0, y0, z0)), keep(new oc.gp_Pnt_3(x1, y1, z1)))).Shape());
    const booleanShape = (label: string, ctor: string, a: any, b: any): boolean => {
      const ok = attempt(label, () => {
        const algo = keep(new oc[ctor](a, b));
        if (!algo.IsDone()) throw new Error("IsDone() false");
        const s = keep(algo.Shape());
        if (s.IsNull()) throw new Error("null result");
        return s;
      });
      return !!ok;
    };
    const boolOp = (ctor: string, a: any, b: any): any => {
      const algo = keep(new oc[ctor](a, b));
      if (!algo.IsDone()) throw new Error(`${ctor} IsDone() false`);
      const s = keep(algo.Shape());
      if (s.IsNull()) throw new Error(`${ctor} null result`);
      return s;
    };
    const writeStep = (shape: any, path: string): Uint8Array => {
      const done = oc.IFSelect_ReturnStatus.IFSelect_RetDone.value;
      const w = keep(new oc.STEPControl_Writer_1());
      const ts = w.Transfer(shape, oc.STEPControl_StepModelType.STEPControl_AsIs, true);
      if (ts.value !== done) throw new Error(`STEP Transfer failed (${ts.value})`);
      const ws = w.Write(path);
      if (ws.value !== done) throw new Error(`STEP Write failed (${ws.value})`);
      return Uint8Array.from(Buffer.from(oc.FS.readFile(path)));
    };

    // ------------------------------------------------------------ leg 1+3 body
    oc.FS.writeFile("/bull.stp", fs.readFileSync("examples/STP/bull.stp"));
    const body = keep(readShape(oc, "/bull.stp", "step", cleanup));
    const bodyFaces = collectFaces(oc, body, cleanup);
    const bodyVol = volumeOf(body);
    const bb = bboxOf(body);
    const ext: [number, number, number] = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]];
    const diag = Math.hypot(ext[0], ext[1], ext[2]);
    out({ leg1Body: { faces: bodyFaces.length, volume: bodyVol, bbox: bb, diag } });

    // Box enclosure: upstream (-X) 1.0*diag, downstream (+X) 3.0*diag, lateral 0.75*diag.
    const encMin: [number, number, number] = [bb.min[0] - 1.0 * diag, bb.min[1] - 0.75 * diag, bb.min[2] - 0.75 * diag];
    const encMax: [number, number, number] = [bb.max[0] + 3.0 * diag, bb.max[1] + 0.75 * diag, bb.max[2] + 0.75 * diag];
    const encBox = makeBox(encMin[0], encMin[1], encMin[2], encMax[0], encMax[1], encMax[2]);
    const encBoxVol = (encMax[0] - encMin[0]) * (encMax[1] - encMin[1]) * (encMax[2] - encMin[2]);
    const bodySolids0 = collectSolids(oc, body, cleanup);
    const boxFlow = attempt("leg1:cut(box,body)", () => boolOp("BRepAlgoAPI_Cut_3", encBox, body))
      ?? attempt("leg1:cut(box,solid0)", () => boolOp("BRepAlgoAPI_Cut_3", encBox, bodySolids0[0].solid));
    if (boxFlow) {
      const solids = explore(boxFlow, SOLID);
      const vol = volumeOf(boxFlow);
      const faces = collectFaces(oc, boxFlow, cleanup);
      const bodySigs = bodyFaces.map((f: any) => ({ centre: bboxCenter(oc, f, cleanup), area: areaOf(f) }));
      const identified = bodySigs.filter((bs) =>
        faces.some((f: any) => {
          const c = bboxCenter(oc, f, cleanup);
          const a = areaOf(f);
          return Math.hypot(c[0] - bs.centre[0], c[1] - bs.centre[1], c[2] - bs.centre[2]) <= 1e-3 * diag && Math.abs(a - bs.area) <= 1e-3 * Math.max(a, bs.area);
        })
      ).length;
      out({
        leg1: {
          solids: solids.length,
          faces: faces.length,
          volume: vol,
          expected: encBoxVol - bodyVol,
          relErr: Math.abs(vol - (encBoxVol - bodyVol)) / (encBoxVol - bodyVol),
          bodyFacesIdentified: identified,
        },
      });
    }

    // Leg 3: C-shape — half cylinder (upstream, axis X) fused with downstream box.
    let cFlow: any;
    attempt("leg3:cshape", () => {
      const radius = 0.75 * diag;
      const cylAx = keep(new oc.gp_Ax2_3(keep(new oc.gp_Pnt_3(encMin[0], (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2)), keep(new oc.gp_Dir_4(1, 0, 0))));
      const cyl = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(cylAx, radius, 1.6 * diag)).Shape());
      // Half: intersect cylinder with the box spanning its upstream half (same box as leg 1, upstream portion).
      const halfBox = makeBox(encMin[0], bb.min[1] - 0.75 * diag, bb.min[2] - 0.75 * diag, bb.min[0] + 0.6 * diag, bb.max[1] + 0.75 * diag, bb.max[2] + 0.75 * diag);
      const halfCyl = boolOp("BRepAlgoAPI_Common_3", cyl, halfBox);
      const downBox = makeBox(bb.min[0] + 0.4 * diag, bb.min[1] - 0.75 * diag, bb.min[2] - 0.75 * diag, encMax[0], encMax[1], encMax[2]);
      const enclosure = boolOp("BRepAlgoAPI_Fuse_3", halfCyl, downBox);
      const encSolids = explore(enclosure, SOLID).length;
      const encFaces = collectFaces(oc, enclosure, cleanup).length;
      cFlow = boolOp("BRepAlgoAPI_Cut_3", enclosure, bodySolids0[0].solid);
      const vol = volumeOf(cFlow);
      const flowSolids = explore(cFlow, SOLID).length;
      const cylFaces = collectFaces(oc, cFlow, cleanup).filter((f: any) => {
        try {
          const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
          return ad.GetType().value === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value;
        } catch { return false; }
      }).length;
      out({ leg3: { enclosureSolids: encSolids, enclosureFaces: encFaces, flowSolids, volume: vol, cylinderFaces: cylFaces, boxFlowVolumeWas: boxFlow ? volumeOf(boxFlow) : null } });
      return true;
    });

    // Mesh both enclosures at equal sizeMax and compare cell counts.
    const sizeMax = diag / 8;
    for (const [nm, shape] of [["box", boxFlow], ["cshape", cFlow]] as Array<[string, any]>) {
      if (!shape) { out({ mesh: nm, skipped: true }); continue; }
      const bytes = attempt(`mesh:${nm}:writeStep`, () => writeStep(shape, "/enc.stp"));
      if (!bytes) continue;
      const res = await attempt(`mesh:${nm}:generate`, () => generateMesh(process.cwd(), { kind: "brep", stepBytes: bytes }, { ...DEFAULT_MESH_OPTIONS, dimension: 3, sizeMax }));
      out({ mesh: nm, elements: (res as any)?.elementCount ?? null, nodes: (res as any)?.nodeCount ?? null, sizeMax });
    }

    // ------------------------------------------------------------ leg 2 internal
    const capAndCavity = (label: string, solid: any, half: [number, number, number]) => {
      return attempt(`leg2:${label}`, () => {
        const faces = collectFaces(oc, solid, cleanup);
        const isOuter = (f: any): boolean => {
          const c = bboxCenter(oc, f, cleanup);
          return Math.abs(Math.abs(c[0]) - half[0]) < 1e-4 || Math.abs(Math.abs(c[1]) - half[1]) < 1e-4 || Math.abs(Math.abs(c[2]) - half[2]) < 1e-4;
        };
        const innerFaces = faces.filter((f) => !isOuter(f));
        const outerFaces = faces.filter((f) => isOuter(f));
        // Opening loops: edges of outer faces whose centres are NOT on that face's outer rectangle.
        const capFaces: any[] = [];
        let openings = 0;
        for (const of_ of outerFaces) {
          const outerWire = keep(oc.BRepTools.OuterWire(of_));
          const childShapes = (parent: any): any[] => {
            const it = keep(new oc.TopoDS_Iterator_2(parent, true, true));
            const vals: any[] = [];
            for (; it.More(); it.Next()) vals.push(keep(it.Value()));
            return vals;
          };
          const wires = childShapes(of_).filter((v) => v.ShapeType().value === oc.TopAbs_ShapeEnum.TopAbs_WIRE.value).map((w) => keep(oc.TopoDS.Wire_1(w)));
          for (const w of wires) {
            if (w.IsSame(outerWire)) continue;
            const holeEdges = childShapes(w).filter((v) => v.ShapeType().value === EDGE).map((e) => keep(oc.TopoDS.Edge_1(e)));
            if (holeEdges.length === 0) continue;
            openings++;
            const pts = holeEdges.map((e) => {
              const b = bboxOf(e);
              return { e, min: b.min, max: b.max };
            });
            out({ [`leg2:${label}:opening`]: { edges: holeEdges.length, centres: pts.map((q) => bboxCenter(oc, q.e, cleanup)) } });
            const ordered: any[] = [];
            const used = new Set<number>();
            let cur = pts[0];
            ordered.push(cur.e);
            used.add(0);
            const dist = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            const ends = (q: (typeof pts)[number]) => [q.min, q.max];
            while (ordered.length < pts.length) {
              let best = -1; let bestD = Infinity;
              pts.forEach((q, i) => {
                if (used.has(i)) return;
                for (const e2 of ends(q)) { const d = Math.min(dist(e2, cur.min), dist(e2, cur.max)); if (d < bestD) { bestD = d; best = i; } }
              });
              if (best < 0) break;
              used.add(best);
              ordered.push(pts[best].e);
              cur = pts[best];
            }
            const filling = keep(new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 1e-2, 0.1, 8, 9));
            for (const e of ordered) filling.Add_1(e, oc.GeomAbs_Shape.GeomAbs_C0, true);
            filling.Build();
            if (!filling.IsDone()) throw new Error("filling not done");
            const cap = keep(filling.Shape());
            if (cap.IsNull()) throw new Error("cap null");
            capFaces.push(keep(oc.TopoDS.Face_1(cap)));
          }
        }
        // Sew inner faces + caps; fresh instance per tolerance rung.
        let cavity: any = null;
        let sewTolUsed = 0;
        for (const tol of [1e-6, 1e-5, 1e-4, 1e-3]) {
          const sew = keep(new oc.BRepBuilderAPI_Sewing(tol, true, true, true, false));
          for (const f of [...innerFaces, ...capFaces]) sew.Add(f);
          sew.Perform(keep(new oc.Handle_Message_ProgressIndicator_1()));
          if (sew.NbFreeEdges() === 0) {
            cavity = keep(sew.SewedShape());
            sewTolUsed = tol;
            break;
          }
        }
        if (!cavity) throw new Error("cavity did not sew closed");
        const shexp = keep(new oc.TopExp_Explorer_2(cavity, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        if (!shexp.More()) throw new Error("no shell");
        const solidMk = keep(new oc.BRepBuilderAPI_MakeSolid_3(keep(oc.TopoDS.Shell_1(shexp.Current()))));
        const cavSolid = keep(solidMk.Solid());
        const vol = Math.abs(volumeOf(cavSolid));
        out({ [`leg2:${label}:result`]: { openings, innerFaces: innerFaces.length, capFaces: capFaces.length, sewTol: sewTolUsed, cavityVolume: vol } });
        return vol;
      });
    };

    // Straight pipe: outer 100x40x40, channel 20x20 through X.
    {
      const outer = makeBox(-50, -20, -20, 50, 20, 20);
      const channel = makeBox(-51, -10, -10, 51, 10, 10);
      const pipe = boolOp("BRepAlgoAPI_Cut_3", outer, channel);
      const expected = 100 * 20 * 20; // cavity = channel ∩ outer
      const got = capAndCavity("straight-pipe", pipe, [50, 20, 20]) as unknown as number | undefined;
      out({ "leg2:straight-expected": expected, "leg2:straight-relErr": got !== undefined ? Math.abs(got - expected) / expected : null });
    }
    // Tee: channel X plus branch Z (opening on +Z face).
    {
      const outer = makeBox(-50, -20, -20, 50, 20, 20);
      const chX = makeBox(-51, -10, -10, 51, 10, 10);
      const chZ = makeBox(-10, -10, -10, 10, 10, 21);
      const voids = boolOp("BRepAlgoAPI_Fuse_3", chX, chZ);
      const tee = boolOp("BRepAlgoAPI_Cut_3", outer, voids);
      const expectedVoid = volumeOf(boolOp("BRepAlgoAPI_Common_3", voids, outer));
      const got = capAndCavity("tee", tee, [50, 20, 20]) as unknown as number | undefined;
      out({ "leg2:tee-expected": expectedVoid, "leg2:tee-relErr": got !== undefined ? Math.abs(got - expectedVoid) / expectedVoid : null });
    }

    out({ done: true, ms: Date.now() - t0 });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
    for (const p of ["/bull.stp", "/enc.stp"]) { try { oc.FS.unlink(p); } catch { /* not written */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
