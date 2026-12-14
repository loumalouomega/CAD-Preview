import { getOcct, wrapOcctFault, readShape, writeShape } from "./occtService";
import { applyEditsBRep, bboxCenter, collectFaces, collectSolids } from "./occtOperations";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "./brepGProp";
import { matchSigIndices, type XcafSig } from "./xcafLayerParts";
import { PALETTE } from "./webview/partsModel";
import type { Part, PartRole } from "./protocol";
import type { EditOp, OpOutcome } from "./editOps";
import type { CadFormat } from "./fileRouter";

type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;
type Cleanup = Array<{ delete(): void }>;

export type FlowVolumeMode = "box" | "cshape" | "internal";

export interface FlowVolumeOptions {
  mode: FlowVolumeMode;
  /** Upstream enclosure margin, in body diagonals (external modes; default 1). */
  upstream?: number;
  /** Downstream enclosure margin, in body diagonals (external modes; default 3). */
  downstream?: number;
  /** Lateral enclosure margin, in body diagonals (external modes; default 0.75). */
  lateral?: number;
}

export interface FlowVolumeFacts {
  mode: FlowVolumeMode;
  solids: number;
  faces: number;
  volume: number;
  openingsFound?: number;
  enclosure?: { upstream: number; downstream: number; lateral: number };
  classified: Partial<Record<PartRole, number>>;
}

export interface FlowVolumeResult {
  bytes: Uint8Array;
  parts: Part[];
  facts: FlowVolumeFacts;
  warnings: string[];
}

const ROLE_ORDER: PartRole[] = ["inlet", "outlet", "wall", "far-field"];
const ROLE_NAMES: Partial<Record<PartRole, string>> = {
  inlet: "Inlet",
  outlet: "Outlet",
  wall: "Wall",
  "far-field": "Far field",
};

/** Groups result face indices by role into role-set Parts (surfaces only — the new file's face-N ids). */
function partsFromRoles(faceRoles: PartRole[]): Part[] {
  const parts: Part[] = [];
  for (const role of ROLE_ORDER) {
    const surfaces = faceRoles.flatMap((r, i) => (r === role ? [`face-${i}`] : []));
    if (surfaces.length === 0) continue;
    parts.push({
      name: ROLE_NAMES[role] ?? role,
      color: PALETTE[parts.length % PALETTE.length],
      volumes: [],
      surfaces,
      lines: [],
      points: [],
      role,
    });
  }
  return parts;
}

function countedRoles(faceRoles: PartRole[]): Partial<Record<PartRole, number>> {
  const out: Partial<Record<PartRole, number>> = {};
  for (const r of faceRoles) out[r] = (out[r] ?? 0) + 1;
  return out;
}

/**
 * Extracts a flow volume from a B-rep source (roadmap "Flow volume
 * extraction", admitted on probe `occt-flow-volume.ts`): replays `ops` over
 * the parsed source, derives the fluid region with shipped booleans, and
 * writes it as a NEW STEP body (the source is never touched) with role-set
 * Parts classifying the result's faces. External modes subtract every solid
 * from a bbox-multiple enclosure (box, or half-cylinder + box C-shape);
 * internal mode caps each opening loop of each hollow solid and sews the
 * cavity. Throws a plain Error naming the failure (no openings / cavity did
 * not sew closed) — callers surface it, never a half-written file.
 */
export async function extractFlowVolumeModel(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  options: FlowVolumeOptions
): Promise<FlowVolumeResult> {
  const oc: any = await getOcct(extensionPath);
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const tmp = `/fv.${format === "step" ? "step" : format}`;
  const outPath = "/fo.step";
  try {
    const upstream = options.upstream ?? 1;
    const downstream = options.downstream ?? 3;
    const lateral = options.lateral ?? 0.75;
    for (const [nm, v] of [["upstream", upstream], ["downstream", downstream], ["lateral", lateral]] as Array<[string, number]>) {
      if (!Number.isFinite(v) || v <= 0) throw new Error(`Flow-volume ${nm} margin must be a positive number of body diagonals.`);
    }

    oc.FS.writeFile(tmp, bytes.slice());
    const base = keep(readShape(oc, tmp, format, cleanup));
    const outcomes: OpOutcome[] = [];
    const shape = keep(applyEditsBRep(oc, base, ops, cleanup, outcomes));
    const warnings: string[] = [];
    for (const o of outcomes) {
      if (!o.applied && !o.suppressed) warnings.push(`op ${o.index} (${(ops[o.index] as { op?: string })?.op}) did not apply: ${o.diagnostic ?? "no reason"}`);
    }

    const volumeOf = (s: any): number => {
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, s, props);
      return props.Mass();
    };
    const bboxOf = (s: any): { min: [number, number, number]; max: [number, number, number] } => {
      const box = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(s, box, false);
      const mn = keep(box.CornerMin());
      const mx = keep(box.CornerMax());
      return { min: [mn.X(), mn.Y(), mn.Z()], max: [mx.X(), mx.Y(), mx.Z()] };
    };
    const sigOfFace = (f: any): XcafSig => {
      const props = keep(new oc.GProp_GProps_1());
      surfacePropertiesAdaptive(oc, f, props);
      return { centre: bboxCenter(oc, f, cleanup), area: props.Mass() };
    };
    const boolOp = (ctor: string, a: any, b: any): any => {
      const algo = keep(new oc[ctor](a, b));
      if (!algo.IsDone()) throw new Error(`${ctor} did not complete (IsDone() false)`);
      const s = keep(algo.Shape());
      if (s.IsNull()) throw new Error(`${ctor} produced a null shape`);
      return s;
    };
    const makeBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
      keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(x0, y0, z0)), keep(new oc.gp_Pnt_3(x1, y1, z1)))).Shape());
    const childShapes = (parent: any): any[] => {
      const it = keep(new oc.TopoDS_Iterator_2(parent, true, true));
      const vals: any[] = [];
      for (; it.More(); it.Next()) vals.push(keep(it.Value()));
      return vals;
    };

    const WIRE = oc.TopAbs_ShapeEnum.TopAbs_WIRE.value;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE.value;
    const CYLINDER = oc.GeomAbs_SurfaceType.GeomAbs_Cylinder.value;

    let resultShape: any;
    let faceRoles: PartRole[] = [];
    let openingsFound: number | undefined;

    if (options.mode === "internal") {
      const solids = collectSolids(oc, shape, cleanup);
      if (solids.length === 0) throw new Error("The source has no solids to extract a cavity from.");
      const cavitySolids: any[] = [];
      const innerSigs: XcafSig[] = [];
      const capSigs: XcafSig[] = [];
      const capCentres: Array<[number, number, number]> = [];
      let totalOpenings = 0;
      for (const { id, solid } of solids) {
        const sbb = bboxOf(solid);
        const sdiag = Math.hypot(sbb.max[0] - sbb.min[0], sbb.max[1] - sbb.min[1], sbb.max[2] - sbb.min[2]);
        const tol = Math.max(1e-4, 1e-6 * sdiag);
        const faces = collectFaces(oc, solid, cleanup);
        const isOuter = (f: any): boolean => {
          const c = bboxCenter(oc, f, cleanup);
          return [0, 1, 2].some((a) => Math.abs(c[a] - sbb.min[a]) < tol || Math.abs(c[a] - sbb.max[a]) < tol);
        };
        const innerFaces = faces.filter((f) => !isOuter(f));
        const outerFaces = faces.filter((f) => isOuter(f));
        const caps: any[] = [];
        const capCentreList: Array<[number, number, number]> = [];
        for (const oface of outerFaces) {
          const outerWire = keep(oc.BRepTools.OuterWire(oface));
          const wires = childShapes(oface).filter((v) => v.ShapeType().value === WIRE).map((w) => keep(oc.TopoDS.Wire_1(w)));
          for (const w of wires) {
            if (w.IsSame(outerWire)) continue;
            const holeEdges = childShapes(w).filter((v) => v.ShapeType().value === EDGE).map((e) => keep(oc.TopoDS.Edge_1(e)));
            if (holeEdges.length === 0) continue;
            // Order the loop end-to-start by shared bbox endpoints.
            const pts = holeEdges.map((e) => ({ e, bb: bboxOf(e) }));
            const ordered: any[] = [];
            const used = new Set<number>();
            let cur = pts[0];
            ordered.push(cur.e);
            used.add(0);
            const dist = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            while (ordered.length < pts.length) {
              let best = -1;
              let bestD = Infinity;
              pts.forEach((q, i) => {
                if (used.has(i)) return;
                for (const e2 of [q.bb.min, q.bb.max]) {
                  const d = Math.min(dist(e2, cur.bb.min), dist(e2, cur.bb.max));
                  if (d < bestD) { bestD = d; best = i; }
                }
              });
              if (best < 0) break;
              used.add(best);
              ordered.push(pts[best].e);
              cur = pts[best];
            }
            const filling = keep(new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 1e-2, 0.1, 8, 9));
            for (const e of ordered) filling.Add_1(e, oc.GeomAbs_Shape.GeomAbs_C0, true);
            filling.Build();
            if (!filling.IsDone()) throw new Error(`Opening cap on solid ${id} could not be filled (MakeFilling IsDone() false).`);
            const capShape = keep(filling.Shape());
            if (capShape.IsNull()) throw new Error(`Opening cap on solid ${id} is null.`);
            const capFace = keep(oc.TopoDS.Face_1(capShape));
            caps.push(capFace);
            capCentreList.push(bboxCenter(oc, capFace, cleanup));
          }
        }
        if (caps.length === 0) continue; // solid carries no openings — not a hollow body
        totalOpenings += caps.length;
        let cavity: any = null;
        for (const sewTol of [1e-6, 1e-5, 1e-4, 1e-3, 1e-2]) {
          const sew = keep(new oc.BRepBuilderAPI_Sewing(sewTol, true, true, true, false));
          for (const f of [...innerFaces, ...caps]) sew.Add(f);
          sew.Perform(keep(new oc.Handle_Message_ProgressIndicator_1()));
          if (sew.NbFreeEdges() === 0) { cavity = keep(sew.SewedShape()); break; }
        }
        if (!cavity) {
          const centres = capCentreList.map((c) => `(${c.map((v) => Number(v.toPrecision(4))).join(", ")})`).join(" ");
          throw new Error(
            `Cavity of solid ${id} did not sew closed at any tolerance (openings at ${centres}). The body is not a closable cavity — report and stop, per the flow-volume scope.`
          );
        }
        const shexp = keep(new oc.TopExp_Explorer_2(cavity, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        if (!shexp.More()) throw new Error(`Cavity of solid ${id} produced no shell when sewn.`);
        const solidMk = keep(new oc.BRepBuilderAPI_MakeSolid_3(keep(oc.TopoDS.Shell_1(keep(shexp.Current())))));
        let cavSolid = keep(solidMk.Solid());
        const vol = volumeOf(cavSolid);
        if (!Number.isFinite(vol) || Math.abs(vol) < 1e-9) throw new Error(`Cavity of solid ${id} collapsed to zero volume.`);
        if (vol < 0) cavSolid = keep(cavSolid.Reversed());
        cavitySolids.push(cavSolid);
        for (const f of innerFaces) innerSigs.push(sigOfFace(f));
        for (const cf of caps) {
          capSigs.push(sigOfFace(cf));
          capCentres.push(bboxCenter(oc, cf, cleanup));
        }
      }
      if (cavitySolids.length === 0) {
        throw new Error("No capped openings found in any solid — an internal flow volume needs a hollow solid whose outer faces carry opening loops.");
      }
      openingsFound = totalOpenings;
      if (cavitySolids.length === 1) {
        resultShape = cavitySolids[0];
      } else {
        const comp = keep(new oc.TopoDS_Compound());
        const builder = keep(new oc.BRep_Builder());
        builder.MakeCompound(comp);
        for (const s of cavitySolids) builder.Add(comp, s);
        resultShape = comp;
      }
      // Classify result faces against the pre-sew inner/cap signatures.
      const resultFaces = collectFaces(oc, resultShape, cleanup);
      const resultSigs = resultFaces.map((f) => sigOfFace(f));
      const rbb = bboxOf(resultShape);
      const allDiag = Math.max(1e-6, Math.hypot(rbb.max[0] - rbb.min[0], rbb.max[1] - rbb.min[1], rbb.max[2] - rbb.min[2]));
      const innerHit = new Set(matchSigIndices(resultSigs, innerSigs, allDiag));
      const capHit = matchSigIndices(resultSigs, capSigs, allDiag);
      // Inlet = cap first along the axis its centres spread most; the rest outlet.
      const spread = [0, 1, 2].map((a) => {
        const xs = capCentres.map((c) => c[a]);
        return xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
      });
      const axis = spread.indexOf(Math.max(...spread));
      const inletCap = capCentres.length
        ? capCentres.reduce((bi, c, i) => (c[axis] < capCentres[bi][axis] ? i : bi), 0)
        : -1;
      faceRoles = resultFaces.map((_, i) => {
        if (innerHit.has(i)) return "wall";
        const ci = capHit.indexOf(i);
        if (ci >= 0) return ci === inletCap ? "inlet" : "outlet";
        return "wall";
      });
    } else {
      const solids = collectSolids(oc, shape, cleanup);
      if (solids.length === 0) throw new Error("The source has no solids to enclose.");
      const bodyBB = bboxOf(shape);
      const diag = Math.hypot(bodyBB.max[0] - bodyBB.min[0], bodyBB.max[1] - bodyBB.min[1], bodyBB.max[2] - bodyBB.min[2]);
      if (!(diag > 0)) throw new Error("The source has zero extent — cannot size an enclosure.");
      const encMin: [number, number, number] = [
        bodyBB.min[0] - upstream * diag,
        bodyBB.min[1] - lateral * diag,
        bodyBB.min[2] - lateral * diag,
      ];
      const encMax: [number, number, number] = [
        bodyBB.max[0] + downstream * diag,
        bodyBB.max[1] + lateral * diag,
        bodyBB.max[2] + lateral * diag,
      ];
      let enclosure: any;
      if (options.mode === "box") {
        enclosure = makeBox(encMin[0], encMin[1], encMin[2], encMax[0], encMax[1], encMax[2]);
      } else {
        const cy = (bodyBB.min[1] + bodyBB.max[1]) / 2;
        const cz = (bodyBB.min[2] + bodyBB.max[2]) / 2;
        const ax2 = keep(new oc.gp_Ax2_3(keep(new oc.gp_Pnt_3(encMin[0], cy, cz)), keep(new oc.gp_Dir_4(1, 0, 0))));
        const cyl = keep(keep(new oc.BRepPrimAPI_MakeCylinder_3(ax2, lateral * diag, (upstream + 0.6) * diag)).Shape());
        const halfBox = makeBox(encMin[0], bodyBB.min[1] - lateral * diag, bodyBB.min[2] - lateral * diag, bodyBB.min[0] + 0.6 * diag, bodyBB.max[1] + lateral * diag, bodyBB.max[2] + lateral * diag);
        const halfCyl = boolOp("BRepAlgoAPI_Common_3", cyl, halfBox);
        const downBox = makeBox(bodyBB.min[0] + 0.4 * diag, bodyBB.min[1] - lateral * diag, bodyBB.min[2] - lateral * diag, encMax[0], encMax[1], encMax[2]);
        enclosure = boolOp("BRepAlgoAPI_Fuse_3", halfCyl, downBox);
      }
      let flow = enclosure;
      for (const { solid } of solids) {
        flow = boolOp("BRepAlgoAPI_Cut_3", flow, solid);
      }
      resultShape = flow;
      const resultFaces = collectFaces(oc, resultShape, cleanup);
      const resultSigs = resultFaces.map((f) => sigOfFace(f));
      const bodyFaces = collectFaces(oc, shape, cleanup);
      const bodySigs = bodyFaces.map((f) => sigOfFace(f));
      const wallIdx = new Set(matchSigIndices(resultSigs, bodySigs, diag).filter((i) => i >= 0));
      const planeTol = 1e-3 * diag;
      faceRoles = resultFaces.map((f, i) => {
        if (wallIdx.has(i)) return "wall";
        try {
          const ad = keep(new oc.BRepAdaptor_Surface_2(f, true));
          if (ad.GetType().value === CYLINDER) return "inlet";
        } catch { /* fall through to plane classification */ }
        const c = bboxCenter(oc, f, cleanup);
        if (Math.abs(c[0] - encMin[0]) <= planeTol) return "inlet";
        if (Math.abs(c[0] - encMax[0]) <= planeTol) return "outlet";
        return "far-field";
      });
    }

    const resultSolids = collectSolids(oc, resultShape, cleanup);
    const resultFaces2 = collectFaces(oc, resultShape, cleanup);
    if (faceRoles.length !== resultFaces2.length) {
      // Classification ran on an earlier collectFaces pass; lengths must agree
      // (same deterministic enumeration) — re-derive by truncating guardedly.
      faceRoles = faceRoles.slice(0, resultFaces2.length);
      while (faceRoles.length < resultFaces2.length) faceRoles.push("far-field");
    }
    let volume = 0;
    for (const { solid } of resultSolids) volume += Math.abs(volumeOf(solid));

    writeShape(oc, resultShape, outPath, "step", cleanup, "mm", []);
    const outBytes = Uint8Array.from(Buffer.from(oc.FS.readFile(outPath) as Uint8Array));

    const facts: FlowVolumeFacts = {
      mode: options.mode,
      solids: resultSolids.length,
      faces: resultFaces2.length,
      volume,
      ...(openingsFound !== undefined ? { openingsFound } : {}),
      ...(options.mode !== "internal"
        ? { enclosure: { upstream, downstream, lateral } }
        : {}),
      classified: countedRoles(faceRoles),
    };
    return { bytes: outBytes, parts: partsFromRoles(faceRoles), facts, warnings };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* already freed with its owner */ }
    }
    for (const p of [tmp, outPath]) {
      try { oc.FS.unlink(p); } catch { /* not written */ }
    }
  }
}
