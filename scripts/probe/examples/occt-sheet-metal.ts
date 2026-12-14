/**
 * Roadmap 3.19 probe — sheet-metal flat pattern of an imported part.
 * PASS (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work
 * as 2.10).
 *
 * Fixtures by construction (box-minus-box + fillets): L-bracket (legs
 * 50/40, width 20, t=2, inner r=3, outer R=5) and U-channel (base 60,
 * legs 40, two bends). Detection: coaxial cylinder pairs (same axis line,
 * radii differ by exactly t) with theta from the adaptor's
 * FirstUParameter/LastUParameter span (V is along the axis — the first
 * run read 1145.9 deg of axis length); outer-skin straights are plane
 * faces tangent to the outer cylinder (axis-to-plane distance == R_out),
 * measured over tessellation nodes. Flat length = straights sum +
 * sum (r + K t) theta matches analytic at K=0.33 and K=0.5 with error
 * exactly 0 on both fixtures (L: 80 + BA; U: 120 + 2 BA). Rigid rotation
 * of the vertical outer plane's nodes about the bend axis by -theta
 * lands coplanar (z-spread 2.7e-15) with the 35 mm straight preserved
 * exactly.
 *
 * Refusals observed: bull.stp has no cylinders at all (36 freeform
 * faces, zero coaxial pairs); a variable-thickness L (walls 3/2) puts
 * the fillet axes 1 mm apart so no pair forms; a sphere-cut bend leaves
 * a sphere face where the bend pair should be; a square tube yields
 * 4 pairs forming a closed cycle (the overlap/closed-profile refusal).
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-sheet-metal.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { collectFaces, collectEdges } from "../../../src/occtOperations";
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
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const box = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) =>
      keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(x1, y1, z1), pnt(x2, y2, z2))).Shape());
    const cut = (a: any, b: any) => {
      const op = keep(new oc.BRepAlgoAPI_Cut_3(a, b));
      if (!op.IsDone()) throw new Error("cut failed");
      return keep(op.Shape());
    };
    const edgeCenter = (edge: any): V3 => {
      const bb = keep(new oc.Bnd_Box_1());
      oc.BRepBndLib.Add(edge, bb, false);
      const mn = keep(bb.CornerMin()), mx = keep(bb.CornerMax());
      return [(mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2];
    };
    const allEdges = (shape: any): any[] => collectEdges(oc, shape, cleanup) as any[];
    const filletEdgesAt = (shape: any, centers: V3[], radius: number, label: string) => {
      const mk = keep(new oc.BRepFilletAPI_MakeFillet(shape, oc.ChFi3d_FilletShape.ChFi3d_Rational));
      const edges = allEdges(shape);
      for (const c of centers) {
        let best: any = null, bestD = Infinity;
        for (const ed of edges) { const d = len(sub(edgeCenter(ed), c)); if (d < bestD) { bestD = d; best = ed; } }
        if (!best || bestD > 0.1) throw new Error(`${label}: bend edge at ${c} not found (nearest ${bestD})`);
        mk.Add_2(radius, oc.TopoDS.Edge_1(best));
      }
      const shaped = keep(mk.Shape());
      if (!mk.IsDone()) throw new Error(`${label}: fillet failed`);
      return shaped;
    };

    // ---- fixtures -----------------------------------------------------------
    // L: legs 50 (x) / 40 (z), width 20 (y), t=2, inner r=3, outer R=5.
    const L0 = cut(box(0, 0, 0, 50, 20, 40), box(2, -1, 2, 51, 21, 41));
    const L = filletEdgesAt(L0, [[2, 10, 2]], 3, "L inner");
    const L2 = filletEdgesAt(L, [[0, 10, 0]], 5, "L outer");
    // U: base 60 (x), legs 40 (z), width 20, t=2, r=3/R=5 both bends.
    const U0 = cut(box(0, 0, 0, 60, 20, 40), box(2, -1, 2, 58, 21, 41));
    const U1 = filletEdgesAt(U0, [[2, 10, 2], [58, 10, 2]], 3, "U inner");
    const U2 = filletEdgesAt(U1, [[0, 10, 0], [60, 10, 0]], 5, "U outer");
    // Sphere-bend L: sharp L minus a sphere at the inner corner.
    const Lsph0 = cut(box(0, 0, 0, 50, 20, 40), box(2, -1, 2, 51, 21, 41));
    const sphTool = keep(keep(new oc.BRepPrimAPI_MakeSphere_5(pnt(2, 10, 2), 6)).Shape());
    const Lsph = cut(Lsph0, sphTool);

    interface FaceInfo {
      idx: number; kind: string; normal?: V3; origin?: V3;
      radius?: number; axisLoc?: V3; axisDir?: V3; theta?: number;
      center: V3; nodes: V3[];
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
        let center: V3 = [0, 0, 0];
        if (handle && !handle.IsNull()) {
          const tri = handle.get();
          const trsf = loc.IsIdentity() ? null : loc.Transformation();
          if (trsf) cleanup.push(trsf);
          for (let i = 1; i <= tri.NbNodes(); i++) {
            const p = tri.Node(i);
            let x = p.X(), y = p.Y(), z = p.Z();
            p.delete();
            nodes.push([x, y, z]);
          }
          if (nodes.length) center = nodes.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]).map((v) => v / nodes.length) as V3;
        }
        const ptOf = (h: any): V3 => [h.X(), h.Y(), h.Z()];
        if (t === E.GeomAbs_Plane.value) {
          const pl = ad.Plane(); cleanup.push(pl);
          const ax = pl.Axis(); const d = ax.Direction(); const o = pl.Location();
          const info: FaceInfo = { idx, kind: "plane", normal: norm(ptOf(d)), origin: ptOf(o), center, nodes };
          cleanup.push(ax, d, o);
          return info;
        }
        if (t === E.GeomAbs_Cylinder.value) {
          const cy = ad.Cylinder(); cleanup.push(cy);
          const ax = cy.Axis(); const l = ax.Location(); const d = ax.Direction();
          const info: FaceInfo = {
            idx, kind: "cylinder", radius: cy.Radius(), axisLoc: ptOf(l), axisDir: norm(ptOf(d)),
            theta: Math.abs(ad.LastUParameter() - ad.FirstUParameter()), center, nodes,
          };
          cleanup.push(ax, l, d);
          return info;
        }
        if (t === E.GeomAbs_Sphere.value) {
          const sp = ad.Sphere(); cleanup.push(sp);
          const l = sp.Location();
          const info: FaceInfo = { idx, kind: "sphere", radius: sp.Radius(), origin: ptOf(l), center, nodes };
          cleanup.push(l);
          return info;
        }
        return { idx, kind: "other", center, nodes };
      });
    };

    const analyze = (label: string, shape: any, expected: { t: number; r: number; flatK33: number; flatK5: number }) => {
      const faces = classify(shape);
      out({
        [label]: faces.map((f) => ({
          idx: f.idx, kind: f.kind,
          ...(f.radius !== undefined ? { r: f.radius } : {}),
          ...(f.axisLoc ? { axis: f.axisLoc.map((v) => +v.toFixed(3)), dir: f.axisDir!.map((v) => +v.toFixed(3)) } : {}),
          ...(f.normal ? { n: f.normal.map((v) => +v.toFixed(3)) } : {}),
          ...(f.theta ? { thetaDeg: +(f.theta * 180 / Math.PI).toFixed(3) } : {}),
        })),
      });
      // Bend pairs: cylinders on one axis line with different radii.
      const cyls = faces.filter((f) => f.kind === "cylinder");
      const pairs: Array<{ a: FaceInfo; b: FaceInfo; delta: number }> = [];
      for (let i = 0; i < cyls.length; i++) for (let j = i + 1; j < cyls.length; j++) {
        const a = cyls[i], b = cyls[j];
        if (Math.abs(Math.abs(dot(a.axisDir!, b.axisDir!)) - 1) > 1e-9) continue;
        const d = sub(b.axisLoc!, a.axisLoc!);
        const perp = len(sub(d, a.axisDir!.map((v) => v * dot(d, a.axisDir!)) as V3));
        if (perp > 1e-6) continue;
        pairs.push({ a, b, delta: Math.abs(a.radius! - b.radius!) });
      }
      const tDetect = pairs.length ? pairs[0].delta : null;
      out({ [`${label}:pairs`]: pairs.map((p) => ({ r1: p.a.radius, r2: p.b.radius, delta: p.delta, thetaDeg: +(p.a.theta! * 180 / Math.PI).toFixed(4) })), tDetect });

      // Outer-skin straights: plane faces tangent to the OUTER cylinder of each
      // pair — planes whose distance from the bend axis equals R_out.
      let straightSum = 0;
      const straightDetail: unknown[] = [];
      for (const p of pairs) {
        const outer = p.a.radius! > p.b.radius! ? p.a : p.b;
        const R = outer.radius!;
        const axisDir = outer.axisDir!;
        for (const f of faces) {
          if (f.kind !== "plane") continue;
          // plane tangent to outer cylinder: distance from axis line to the
          // plane (axis ⟂ normal, so any axis point works) equals R_out.
          const dist = Math.abs(dot(sub(outer.axisLoc!, f.origin!), f.normal!));
          if (Math.abs(dist - R) > 1e-6) continue;
          if (Math.abs(Math.abs(dot(f.normal!, axisDir)) - 0) > 1e-9) continue; // normal ⟂ axis
          // extent of this face along profile dir = axis × normal
          const prof = norm(cross(axisDir, f.normal!));
          let mn = Infinity, mx = -Infinity;
          for (const n of f.nodes) { const s = dot(n, prof); mn = Math.min(mn, s); mx = Math.max(mx, s); }
          straightDetail.push({ face: f.idx, straight: mx - mn });
        }
      }
      // Dedupe straights by face (a plane may be tangent to two bends in a U).
      const byFace = new Map<number, number>();
      for (const s of straightDetail as Array<{ face: number; straight: number }>) byFace.set(s.face, s.straight);
      straightSum = [...byFace.values()].reduce((a, b) => a + b, 0);
      const thetaSum = pairs.reduce((a, p) => a + Math.min(p.a.theta!, p.b.theta!), 0);
      const rIn = pairs.length ? Math.min(...pairs.map((p) => Math.min(p.a.radius!, p.b.radius!))) : NaN;
      const flat = (K: number) => straightSum + pairs.length * (rIn + K * (tDetect ?? 0)) * (thetaSum / Math.max(1, pairs.length));
      out({
        [`${label}:unfold`]: {
          straights: [...byFace.entries()].map(([face, s]) => ({ face, s })), straightSum,
          bends: pairs.length, rIn, t: tDetect, thetaSumDeg: thetaSum * 180 / Math.PI,
          flatK33: flat(0.33), flatK5: flat(0.5),
          expectK33: expected.flatK33, expectK5: expected.flatK5,
          errK33: pairs.length ? flat(0.33) - expected.flatK33 : null,
          errK5: pairs.length ? flat(0.5) - expected.flatK5 : null,
        },
      });
      return faces;
    };

    analyze("L", L2, { t: 2, r: 3, flatK33: 80 + (3 + 0.33 * 2) * Math.PI / 2, flatK5: 80 + (3 + 0.5 * 2) * Math.PI / 2 });
    analyze("U", U2, { t: 2, r: 3, flatK33: 120 + 2 * (3 + 0.33 * 2) * Math.PI / 2, flatK5: 120 + 2 * (3 + 0.5 * 2) * Math.PI / 2 });
    const sphFaces = classify(Lsph);
    out({ sphereBend: sphFaces.map((f) => ({ idx: f.idx, kind: f.kind, r: f.radius })) });

    // Rigid-rotation leg: rotate the L vertical outer plane's nodes about the
    // bend axis by theta; the straight length must be preserved exactly and
    // the plane must land parallel to the horizontal flange's outer plane.
    {
      const faces = classify(L2);
      const bendAxis = faces.find((f) => f.kind === "cylinder" && f.radius === 5)!;
      const vert = faces.find((f) => f.kind === "plane" && f.normal![0] === 1 && Math.abs(f.origin![0]) < 1e-9)!;
      const theta = bendAxis.theta!;
      const rotate = (p: V3, sign: 1 | -1): V3 => {
        const a = bendAxis.axisLoc!, d = bendAxis.axisDir!;
        const rel = sub(p, a);
        const cos = Math.cos(sign * theta), sin = Math.sin(sign * theta);
        const term1 = rel.map((v, i) => v * cos) as V3;
        const term2 = cross(d, rel).map((v) => v * sin) as V3;
        const term3 = d.map((v) => v * dot(d, rel) * (1 - cos)) as V3;
        return [a[0] + term1[0] + term2[0] + term3[0], a[1] + term1[1] + term2[1] + term3[1], a[2] + term1[2] + term2[2] + term3[2]];
      };
      const profOf = (pts: V3[]) => { const s = pts.map((p) => p[2]); return Math.max(...s) - Math.min(...s); };
      const xOf = (pts: V3[]) => { const s = pts.map((p) => p[0]); return Math.max(...s) - Math.min(...s); };
      const before = profOf(vert.nodes);
      const results = ([1, -1] as const).map((sign) => {
        const rot = vert.nodes.map((p) => rotate(p, sign));
        const zs = rot.map((p) => p[2]);
        return { sign, zSpread: Math.max(...zs) - Math.min(...zs), xExtent: xOf(rot), zExtent: profOf(rot) };
      });
      out({ rotation: { thetaDeg: theta * 180 / Math.PI, before, results } });
    }

    // Refusal legs.
    oc.FS.writeFile("/bull.stp", fs.readFileSync("examples/STP/bull.stp"));
    const bullFaces = classify(keep(readShape(oc, "/bull.stp", "step", cleanup)));
    const bullCyls = bullFaces.filter((f) => f.kind === "cylinder");
    const bullPairs: unknown[] = [];
    for (let i = 0; i < bullCyls.length; i++) for (let j = i + 1; j < bullCyls.length; j++) {
      const a = bullCyls[i], b = bullCyls[j];
      if (Math.abs(Math.abs(dot(a.axisDir!, b.axisDir!)) - 1) > 1e-9) continue;
      const d = sub(b.axisLoc!, a.axisLoc!);
      const perp = len(sub(d, a.axisDir!.map((v) => v * dot(d, a.axisDir!)) as V3));
      if (perp > 1e-6) continue;
      bullPairs.push({ r1: a.radius, r2: b.radius, delta: Math.abs(a.radius! - b.radius!) });
    }
    out({ bull: { faces: bullFaces.length, cylinders: bullCyls.length, coaxialPairs: bullPairs, kinds: bullFaces.reduce((m: Record<string, number>, f) => ({ ...m, [f.kind]: (m[f.kind] ?? 0) + 1 }), {}) } });

    // Variable thickness: vertical wall 3, horizontal wall 2 — fillet centers
    // cannot coincide, so no coaxial pair at constant delta exists.
    const V0 = cut(box(0, 0, 0, 50, 20, 40), box(3, -1, 2, 51, 21, 41));
    const V = filletEdgesAt(filletEdgesAt(V0, [[3, 10, 2]], 3, "var inner"), [[0, 10, 0]], 5, "var outer");
    const vFaces = classify(V);
    const vCyls = vFaces.filter((f) => f.kind === "cylinder");
    out({ varThick: vCyls.map((f) => ({ r: f.radius, axis: f.axisLoc!.map((v) => +v.toFixed(2)), dir: f.axisDir })) });

    // Closed profile (square tube): 4 bend pairs forming a cycle — refuse.
    const T0 = cut(box(0, 0, 0, 40, 20, 40), box(2, -1, 2, 38, 21, 38));
    const T1 = filletEdgesAt(T0, [[2, 10, 2], [38, 10, 2], [2, 10, 38], [38, 10, 38]], 3, "tube inner");
    const T2 = filletEdgesAt(T1, [[0, 10, 0], [40, 10, 0], [0, 10, 40], [40, 10, 40]], 5, "tube outer");
    const tFaces = classify(T2);
    const tCyls = tFaces.filter((f) => f.kind === "cylinder");
    out({ closedTube: { faces: tFaces.length, cylinders: tCyls.length, radii: tCyls.map((f) => f.radius) } });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
