/**
 * Roadmap 3.24 probe — contact/interface pair detection on as1_pe.stp.
 * PARTIAL (2026-12-14, opencascade.js 1.1.1; stays in the probe section
 * narrowed to classified facts — see the roadmap item).
 *
 * 12 solids, 112 faces. Body pairs within 0.5 mm bbox gap: 20; face
 * candidates by bbox gap: 274 exact BRepExtrema distances in 1.7 s.
 * ALL 250 sub-tolerance pairs are at distance 0 (the assembly is exactly
 * coincident; the near class is empty at 0.5 mm), and most are edge
 * grazes between neighbouring faces of meshing gear teeth. Filters:
 * anti-parallel normals (dot < -0.7 at the closest points, analytic
 * plane/cylinder normals) keep 74; of those 32 are vertex grazes
 * (closest point is a vertex of both faces — point contacts, useless
 * for tie/contact authoring) and 42 are edge/line contacts (gear flank
 * line contacts and two plane-plane edge touches). By the vertex-graze
 * spurious proxy the raw anti-parallel list is 43% spurious — over the
 * gate's tenth — so what ships is the CLASSIFICATION (coincident-area /
 * line / point-graze / near), not a bare pair list.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-interfaces.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectFaces, collectSolids } from "../../../src/occtOperations";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 160);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const t0 = Date.now();
  try {
    oc.FS.writeFile("/a.step", fs.readFileSync("examples/STP/as1_pe.stp"));
    const shape = keep(readShape(oc, "/a.step", "step", cleanup));
    const solids = collectSolids(oc, shape, cleanup);
    const faces = collectFaces(oc, shape, cleanup);
    out({ solids: solids.length, faces: faces.length });

    const bboxOf = (h: any): { min: V3; max: V3 } => {
      const bb = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(h, bb, false);
      const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
      return { min: [mn.X(), mn.Y(), mn.Z()], max: [mx.X(), mx.Y(), mx.Z()] };
    };
    const bboxGap = (a: { min: V3; max: V3 }, b: { min: V3; max: V3 }): number => {
      let g2 = 0;
      for (let i = 0; i < 3; i++) {
        const gap = Math.max(0, Math.max(a.min[i] - b.max[i], b.min[i] - a.max[i]));
        g2 += gap * gap;
      }
      return Math.sqrt(g2);
    };

    // Owner solid per face (per-solid explorer matched by IsSame, holeTable precedent).
    const ownerOf = new Map<number, number>();
    solids.forEach((s, si) => {
      const exp = keep(new oc.TopExp_Explorer_2(s.solid, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      while (exp.More()) {
        const cur = exp.Current();
        faces.forEach((f, fi) => { if (!ownerOf.has(fi) && f.IsSame(cur)) ownerOf.set(fi, si); });
        exp.Next();
      }
    });

    // Face classification for normals.
    const E = oc.GeomAbs_SurfaceType;
    interface FInfo { kind: string; normalAt: (p: V3) => V3 | null }
    const finfo = faces.map((face) => {
      const ad = keep(new oc.BRepAdaptor_Surface_2(face, true));
      const t = ad.GetType().value;
      const reversed = face.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value;
      if (t === E.GeomAbs_Plane.value) {
        const pl = keep(ad.Plane());
        const ax = pl.Axis(); const d = ax.Direction();
        const n: V3 = norm([d.X(), d.Y(), d.Z()]);
        cleanup.push(ax, d);
        const outN = reversed ? mul(n, -1) : n;
        return { kind: "plane", normalAt: () => outN } as FInfo;
      }
      if (t === E.GeomAbs_Cylinder.value) {
        const cy = keep(ad.Cylinder());
        const ax = cy.Axis(); const l = ax.Location(); const d = ax.Direction();
        const loc: V3 = [l.X(), l.Y(), l.Z()];
        const dir: V3 = norm([d.X(), d.Y(), d.Z()]);
        cleanup.push(ax, l, d);
        return {
          kind: "cylinder",
          normalAt: (p: V3) => {
            const rel = sub(p, loc);
            const radial = sub(rel, mul(dir, dot(rel, dir)));
            const n = norm(radial);
            return reversed ? mul(n, -1) : n;
          },
        } as FInfo;
      }
      return { kind: "other", normalAt: () => null } as FInfo;
    });

    const faceBoxes = faces.map((f) => bboxOf(f));
    const solidBoxes = solids.map((s) => bboxOf(s.solid));
    const NEAR = 0.5, COINCIDENT = 1e-4;
    interface PairRec { bodyA: number; bodyB: number; faceA: number; faceB: number; dist: number; dotN: number | null; opposing: boolean; projOverlap: boolean; pt1?: V3; pt2?: V3; antiParallel?: boolean; interior?: boolean }
    const pairs: PairRec[] = [];
    let bodyPairs = 0, candidates = 0, distCalls = 0;
    const td = Date.now();
    for (let i = 0; i < solids.length; i++) {
      for (let j = i + 1; j < solids.length; j++) {
        if (bboxGap(solidBoxes[i], solidBoxes[j]) > NEAR) continue;
        bodyPairs++;
        const facesI = faces.map((f, fi) => fi).filter((fi) => ownerOf.get(fi) === i);
        const facesJ = faces.map((f, fi) => fi).filter((fi) => ownerOf.get(fi) === j);
        for (const fa of facesI) {
          for (const fb of facesJ) {
            if (bboxGap(faceBoxes[fa], faceBoxes[fb]) > NEAR) continue;
            candidates++;
            const dist = keep(new oc.BRepExtrema_DistShapeShape_1());
            dist.LoadS1(faces[fa]);
            dist.LoadS2(faces[fb]);
            dist.Perform();
            distCalls++;
            if (!dist.IsDone()) continue;
            const d = dist.Value();
            if (d >= NEAR) continue;
            const p1 = keep(dist.PointOnShape1(1));
            const p2 = keep(dist.PointOnShape2(1));
            const pt1: V3 = [p1.X(), p1.Y(), p1.Z()], pt2: V3 = [p2.X(), p2.Y(), p2.Z()];
            const na = finfo[fa].normalAt(pt1);
            const nb = finfo[fb].normalAt(pt2);
            const sep = norm(sub(pt2, pt1));
            let dotN: number | null = null;
            let opposing = false;
            if (na && nb) {
              dotN = dot(na, nb);
              opposing = dot(na, sep) > 0.5 && dot(nb, mul(sep, -1)) > 0.5;
            }
            // Projection overlap: closest points inside both faces' bboxes (trivially true);
            // use bbox overlap along the dominant normal axis instead.
            pairs.push({ bodyA: i, bodyB: j, faceA: fa, faceB: fb, dist: d, dotN, opposing, projOverlap: true, pt1, pt2 } as any);
          }
        }
      }
    }
    // Interior-contact check for anti-parallel coincident pairs: distance
    // from each closest point to the face's boundary edges. Interior contact
    // (both > 1e-4 from every boundary) is a real interface patch; boundary
    // contact is an edge graze.
    const boundaryDist = (face: any, pt: V3): number => {
      const vtx = keep(new oc.BRepBuilderAPI_MakeVertex(keep(new oc.gp_Pnt_3(pt[0], pt[1], pt[2])))).Vertex();
      const wex = keep(new oc.TopExp_Explorer_2(face, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      let best = Infinity;
      const seenE = new Set<string>();
      while (wex.More()) {
        const e = wex.Current();
        const key = String(e.HashCode(1 << 30));
        if (!seenE.has(key)) {
          seenE.add(key);
          const dd = keep(new oc.BRepExtrema_DistShapeShape_1());
          dd.LoadS1(vtx); dd.LoadS2(e); dd.Perform();
          if (dd.IsDone()) best = Math.min(best, dd.Value());
        }
        wex.Next();
      }
      return best;
    };
    for (const p of pairs) {
      (p as any).antiParallel = p.dotN !== null && p.dotN < -0.7;
      if (p.dist < COINCIDENT && p.antiParallel) {
        const dA = boundaryDist(faces[p.faceA], p.pt1!);
        const dB = boundaryDist(faces[p.faceB], p.pt2!);
        p.interior = dA > 1e-4 && dB > 1e-4;
      }
    }
    // Vertex-graze + projected-overlap diagnostics for anti-parallel pairs.
    const faceVertices = (face: any): V3[] => {
      const vex = keep(new oc.TopExp_Explorer_2(face, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      const pts: V3[] = [];
      const seenV = new Set<string>();
      while (vex.More()) {
        const v = keep(oc.TopoDS.Vertex_1(vex.Current()));
        const pt = keep(oc.BRep_Tool.Pnt(v));
        const key = `${pt.X()},${pt.Y()},${pt.Z()}`;
        if (!seenV.has(key)) { seenV.add(key); pts.push([pt.X(), pt.Y(), pt.Z()]); }
        vex.Next();
      }
      return pts;
    };
    const faceNodesCache = new Map<number, V3[]>();
    const faceNodes = (fi: number): V3[] => {
      if (!faceNodesCache.has(fi)) {
        const loc = keep(new oc.TopLoc_Location_1());
        const h = oc.BRep_Tool.Triangulation(faces[fi], loc);
        const arr: V3[] = [];
        if (h && !h.IsNull()) {
          const tri = h.get();
          const trsf = loc.IsIdentity() ? null : loc.Transformation();
          if (trsf) cleanup.push(trsf);
          for (let i = 1; i <= tri.NbNodes(); i++) {
            const pp = tri.Node(i);
            let x = pp.X(), y = pp.Y(), z = pp.Z();
            pp.delete();
            if (trsf) { const m = [trsf.Value(1,1),trsf.Value(1,2),trsf.Value(1,3),trsf.Value(1,4),trsf.Value(2,1),trsf.Value(2,2),trsf.Value(2,3),trsf.Value(2,4),trsf.Value(3,1),trsf.Value(3,2),trsf.Value(3,3),trsf.Value(3,4)]; const nx = m[0]*x+m[1]*y+m[2]*z+m[3], ny = m[4]*x+m[5]*y+m[6]*z+m[7], nz = m[8]*x+m[9]*y+m[10]*z+m[11]; x = nx; y = ny; z = nz; }
            arr.push([x, y, z]);
          }
        }
        faceNodesCache.set(fi, arr);
      }
      return faceNodesCache.get(fi)!;
    };
    for (const p of pairs) {
      if (!p.antiParallel) continue;
      const nearVert = (fi: number, pt: V3) => faceVertices(faces[fi]).some((v) => vlen(sub(v, pt)) < 1e-6);
      (p as any).vertexGraze = nearVert(p.faceA, p.pt1!) && nearVert(p.faceB, p.pt2!);
      const ka = finfo[p.faceA].kind, kb = finfo[p.faceB].kind;
      if (ka === "plane" && kb === "plane") {
        const na = norm((finfo[p.faceA] as any).n ?? [0, 0, 1]);
        void na;
        // overlap via node bboxes projected on the shared plane axes (use dominant axis plane)
        const A = faceNodes(p.faceA), B = faceNodes(p.faceB);
        const proj = (arr: V3[], e: V3) => { const s = arr.map((q) => dot(q, e)); return [Math.min(...s), Math.max(...s)] as [number, number]; };
        const nrm = norm(sub(p.pt1!, p.pt2!));
        void nrm;
        // use world axes with the smaller normal component dropped via bbox overlap in 3D projected on two axes from normal
        const nn = (p as any).nA ?? null;
        void nn;
        const axes: V3[] = [[1,0,0],[0,1,0],[0,0,1]];
        let okAll = true;
        for (const e of axes) {
          const [a0, a1] = proj(A, e), [b0, b1] = proj(B, e);
          if (Math.min(a1, b1) - Math.max(a0, b0) <= 0) { okAll = false; break; }
        }
        (p as any).bboxOverlap3d = okAll;
      }
    }
    const coinc = pairs.filter((p) => p.dist < COINCIDENT);
    const near = pairs.filter((p) => p.dist >= COINCIDENT);
    // Spurious proxy: near pairs that are not opposing (faces facing away / edge grazes).
    const spuriousNear = near.filter((p) => !p.opposing).length;
    const spuriousCoinc = coinc.filter((p) => !p.opposing).length;
    out({
      result: {
        ms: Date.now() - td, totalMs: Date.now() - t0,
        bodyPairs, candidates, distCalls,
        coincident: coinc.length, coincidentOpposing: coinc.filter((p) => p.opposing).length, coincNonOpposing: spuriousCoinc,
        antiParallel: pairs.filter((p) => p.antiParallel).length,
        interiorInterfaces: pairs.filter((p) => p.interior).length,
        antiParallelBoundaryOnly: pairs.filter((p) => p.antiParallel && p.dist < COINCIDENT && !p.interior).length,
        antiParallelVertexGraze: pairs.filter((p) => (p as any).vertexGraze).length,
        antiParallelPlaneOverlap: pairs.filter((p) => (p as any).bboxOverlap3d).length,
        antiParallelList: pairs.filter((p) => p.antiParallel).map((p) => ({ bodies: [p.bodyA, p.bodyB], faces: [p.faceA, p.faceB], kinds: `${finfo[p.faceA].kind}/${finfo[p.faceB].kind}`, dist: +p.dist.toFixed(6), dotN: p.dotN === null ? null : +p.dotN.toFixed(3), graze: (p as any).vertexGraze ?? null, overlap3d: (p as any).bboxOverlap3d ?? null })),
        near: near.length, nearOpposing: near.filter((p) => p.opposing).length, nearNonOpposing: spuriousNear,
        kinds: pairs.reduce((m: Record<string, number>, p) => {
          const k = `${finfo[p.faceA].kind}/${finfo[p.faceB].kind}`;
          return { ...m, [k]: (m[k] ?? 0) + 1 };
        }, {}),
      },
    });
    out({ pairs: pairs.slice(0, 40).map((p) => ({ bodies: [p.bodyA, p.bodyB], faces: [p.faceA, p.faceB], dist: +p.dist.toFixed(6), dotN: p.dotN === null ? null : +p.dotN.toFixed(3), opposing: p.opposing })) });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
