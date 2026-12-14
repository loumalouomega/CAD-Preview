/**
 * Roadmap 3.22 probe — small-feature detection feeding defeature.
 * PARTIAL (2026-12-14, opencascade.js 1.1.1 + Gmsh 0.4.0; stays in the
 * probe section narrowed to a report — see the roadmap item).
 *
 * At sizeMax = bboxDiagonal/20: bull.stp proposes 0 holes / 0 fillets and
 * 3 small faces (all 3 defeature cleanly: applied, valid, face count
 * drops); daratech.stp proposes 13 hole rows (60 faces, diameters
 * 4–12 mm vs size 19.8), 83 small faces and 276 short edges. Per-face
 * defeature trials on daratech: 10/12 hole faces removed (builder
 * applied + face count drops), 2 applied-but-unchanged (silent no-ops);
 * "cleanly" is unjudgeable there because the baseline itself is invalid
 * (IsValid_2 false before and after). Mesh saving at this size is
 * negligible where measurable (bull nodes 887 -> 884 after batch
 * defeature) and daratech is unmeshable before (Gmsh PLC error) and
 * empty after — no element-saving claim survives.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-small-features.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectFaces, collectEdges, applyEditsBRep } from "../../../src/occtOperations";
import { computeHoleTable } from "../../../src/massProperties";
import { generateMesh } from "../../../src/gmshService";
import { writeShape } from "../../../src/occtService";
import { surfacePropertiesAdaptive } from "../../../src/brepGProp";
import { DEFAULT_MESH_OPTIONS, type MeshOptions } from "../../../src/meshOptions";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 160);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;

async function main(): Promise<void> {
  const ext = process.cwd();
  const oc: Oc = await getOcct(ext);
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const classifyFaces = (shape: any, cl: Cleanup) => {
      keep(new oc.BRepMesh_IncrementalMesh_2(shape, 0.5, false, 0.5, true));
      const faces = collectFaces(oc, shape, cl);
      const E = oc.GeomAbs_SurfaceType;
      return faces.map((face, idx) => {
        const ad = keep(new oc.BRepAdaptor_Surface_2(face, true));
        const t = ad.GetType().value;
        const props = keep(new oc.GProp_GProps_1());
        surfacePropertiesAdaptive(oc, face, props);
        const bb = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(face, bb, false);
        const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
        const diag = Math.hypot(mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z());
        let kind = "other", radius: number | null = null;
        if (t === E.GeomAbs_Cylinder.value) { kind = "cylinder"; const cy = keep(ad.Cylinder()); radius = cy.Radius(); }
        else if (t === E.GeomAbs_Torus.value) { kind = "torus"; const tor = keep(ad.Torus()); radius = tor.MinorRadius(); }
        else if (t === E.GeomAbs_Plane.value) kind = "plane";
        else if (t === E.GeomAbs_Sphere.value) kind = "sphere";
        else if (t === E.GeomAbs_Cone.value) kind = "cone";
        return { faceId: `face-${idx}`, kind, radius, area: props.Mass() as number, diag };
      });
    };

    for (const fixture of ["bull.stp", "daratech.stp"]) {
      const bytes = fs.readFileSync(`examples/STP/${fixture}`);
      const tmp = `/s.${fixture.slice(-3)}`;
      oc.FS.writeFile(tmp, bytes);
      const cl: Cleanup = [];
      const shape = readShape(oc, tmp, "step", cl);
      const bb = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(shape, bb, false);
      const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
      const diag = Math.hypot(mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z());
      const sizeMax = diag / 20;
      const holes = await computeHoleTable(ext, new Uint8Array(bytes), "step", []);
      const holeRows = holes.rows.filter((r) => r.diameter < sizeMax);
      const holeFaces = new Set(holeRows.flatMap((r) => r.faceIds));
      const faces = classifyFaces(shape, cl);
      const holeCands = [...holeFaces];
      const filletCands = faces.filter((f) => !holeFaces.has(f.faceId) && f.radius !== null && ((f.kind === "cylinder" && f.radius < sizeMax / 2) || (f.kind === "torus" && f.radius < sizeMax))).map((f) => f.faceId);
      const smallCands = faces.filter((f) => !holeFaces.has(f.faceId) && !filletCands.includes(f.faceId) && f.area < sizeMax * sizeMax).map((f) => f.faceId);
      const edges = collectEdges(oc, shape, cl);
      let shortEdges = 0;
      for (const e of edges) {
        const props = keep(new oc.GProp_GProps_1());
        oc.BRepGProp.LinearProperties(e, props, false, false);
        if ((props.Mass() as number) < sizeMax / 2) shortEdges++;
      }
      out({
        [fixture]: {
          diag: +diag.toFixed(2), sizeMax: +sizeMax.toFixed(3),
          faces: faces.length, edges: edges.length, shortEdges,
          holeRows: holeRows.length, holeFaces: holeCands.length,
          filletCands, smallCands,
          holeDiameters: holeRows.map((r) => +r.diameter.toFixed(2)),
        },
      });

      // Per-face defeature trials (first 12 candidates, fresh shape each).
      const candidates = [...holeCands, ...filletCands, ...smallCands].slice(0, 12);
      let removed = 0;
      const trialLog: unknown[] = [];
      for (const fid of candidates) {
        const cl2: Cleanup = [];
        const keep2 = <T extends { delete(): void }>(h: T): T => { cl2.push(h); return h; };
        try {
          const s2 = keep2(readShape(oc, tmp, "step", cl2));
          const outcomes: any[] = [];
          const beforeFaces = collectFaces(oc, s2, cl2).length;
          const after = keep2(applyEditsBRep(oc, s2, [{ op: "defeature", faces: [fid] } as never], cl2, outcomes));
          const ok = outcomes[0]?.applied === true;
          const afterFaces = collectFaces(oc, after, cl2).length;
          let validAfter = false;
          try { validAfter = new oc.BRepCheck_Analyzer(after, true).IsValid_2(); } catch { /* ignore */ }
          // "Removed cleanly": builder applied AND the face count actually dropped
          // (daratech's baseline is invalid, so IsValid alone cannot judge it).
          if (ok && afterFaces < beforeFaces) removed++;
          trialLog.push({ fid, applied: ok, valid: validAfter, facesBefore: beforeFaces, facesAfter: afterFaces, diag: outcomes[0]?.diagnostic ?? null });
        } catch (e) {
          trialLog.push({ fid, error: trunc(e) });
        } finally {
          for (let i = cl2.length - 1; i >= 0; i--) { try { cl2[i].delete(); } catch { /* owned */ } }
        }
      }
      out({ [`${fixture}:trials`]: { tried: candidates.length, removed, log: trialLog } });

      // Mesh saving: Gmsh at sizeMax before vs after batch-defeaturing candidates.
      const options: MeshOptions = { ...DEFAULT_MESH_OPTIONS, dimension: 3, sizeMax, sizeMin: 0 };
      const countMesh = async (label: string, inputBytes: Uint8Array) => {
        try {
          const res = await generateMesh(ext, { kind: "brep", stepBytes: inputBytes }, options, []);
          const nodes = res.positions.length / 3;
          out({ [`${fixture}:mesh`]: { label, nodes } });
          return nodes;
        } catch (e) {
          out({ [`${fixture}:mesh`]: { label, error: trunc(e) } });
          return null;
        }
      };
      const before = await countMesh("before", new Uint8Array(bytes));
      if (candidates.length) {
        const cl3: Cleanup = [];
        const keep3 = <T extends { delete(): void }>(h: T): T => { cl3.push(h); return h; };
        const s3 = keep3(readShape(oc, tmp, "step", cl3));
        const outcomes3: any[] = [];
        const def = keep3(applyEditsBRep(oc, s3, [{ op: "defeature", faces: candidates } as never], cl3, outcomes3));
        writeShape(oc, def, "/d.step", "step", cl3);
        const defBytes = oc.FS.readFile("/d.step");
        out({ [`${fixture}:batchDefeature`]: { applied: outcomes3[0]?.applied, diag: outcomes3[0]?.diagnostic ?? null } });
        const after = await countMesh("after", defBytes);
        if (before !== null && after !== null) out({ [`${fixture}:saving`]: { beforeNodes: before, afterNodes: after, deltaPct: before > 0 ? ((before - after) / before) * 100 : null } });
        for (let i = cl3.length - 1; i >= 0; i--) { try { cl3[i].delete(); } catch { /* owned */ } }
      }
      for (let i = cl.length - 1; i >= 0; i--) { try { cl[i].delete(); } catch { /* owned */ } }
      try { oc.FS.unlink(tmp); } catch { /* ignore */ }
    }
    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
