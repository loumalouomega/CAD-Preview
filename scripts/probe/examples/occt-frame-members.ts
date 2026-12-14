/**
 * Roadmap 3.20 probe — frame members along wireframe edges.
 * PASS for two-member joints (2026-12-14, opencascade.js 1.1.1; admitted
 * to Ready product work as 2.11). Three-member corners fuse validly as
 * raw overlaps (no mitre trim possible) — recorded as the partial leg.
 *
 * Fixture: closed 100x60 skeleton, 20x20x2 square tube (section 144 mm2)
 * swept per edge (outer pipe minus extended inner pipe). Analytic frame
 * volume 46080 = outer ring (120x80 - 80x40) x 20 − void ring
 * ((116x76) - (84x44)) x 16.
 *
 * - Mitre: bisector half-space per corner via the shipped splitByPlane
 *   construction (gp_Trsf.SetDisplacement Ax3 pair, box top face on the
 *   plane). The two members keep OPPOSITE sides: incoming =
 *   Common(member, tool), outgoing = Cut(member, tool), largest solid
 *   kept. Fused volume 46080 (relErr 6e-16), members exactly
 *   [14400, 8640, 14400, 8640] = section x centreline length, valid.
 * - Butt: through members extended +-10, abutting members terminated at
 *   the through member's face. Fused 46080 (relErr 2e-16), valid.
 * - Cube skeleton (60^3, 12 members extended +-10): member sum 138240,
 *   fused union 100352, IsValid_2 true — raw overlaps resolve into a
 *   valid solid with a correct exterior corner and stepped interior;
 *   no planar mitre exists at a three-member joint.
 *
 * Traps found: gp_Trsf.SetTranslation_1 after SetRotation_1 discards the
 * rotation in this build (compose via SetDisplacement or two transforms);
 * an unbounded half-space applied to every member overcuts mid-member —
 * per-corner opposite-side keeps are required.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-frame-members.ts --run
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { collectSolids } from "../../../src/occtOperations";
import { volumePropertiesAdaptive } from "../../../src/brepGProp";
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
const norm = (a: V3): V3 => { const l = vlen(a); return [a[0] / l, a[1] / l, a[2] / l]; };
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const boxShape = (a: V3, b: V3) =>
      keep(keep(new oc.BRepPrimAPI_MakeBox_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2]))).Shape());
    const bool3 = (ctor: string, a: any, b: any) => {
      const op = keep(new oc[ctor](a, b));
      if (!op.IsDone()) throw new Error(`${ctor} failed`);
      return keep(op.Shape());
    };
    const cut = (a: any, b: any) => bool3("BRepAlgoAPI_Cut_3", a, b);
    const fuse = (a: any, b: any) => bool3("BRepAlgoAPI_Fuse_3", a, b);
    const fuseAll = (shapes: any[]): any => shapes.reduce((acc, s) => (acc ? fuse(acc, s) : s), null as any);

    const squareFace = (center: V3, dir: V3, half: number) => {
      const seed: V3 = Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e1 = norm(sub(seed, mul(dir, dot(seed, dir))));
      const e2 = norm(cross(dir, e1));
      const corners: V3[] = [
        add(center, add(mul(e1, half), mul(e2, half))),
        add(center, add(mul(e1, -half), mul(e2, half))),
        add(center, add(mul(e1, -half), mul(e2, -half))),
        add(center, add(mul(e1, half), mul(e2, -half))),
      ];
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        const e = keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2])));
        mw.Add_1(keep(e.Edge()));
      }
      const wire = keep(mw.Wire());
      const mf = keep(new oc.BRepBuilderAPI_MakeFace_15(wire, true));
      return keep(mf.Face());
    };
    const spineWire = (a: V3, b: V3) => {
      const e = keep(new oc.BRepBuilderAPI_MakeEdge_3(pnt(a[0], a[1], a[2]), pnt(b[0], b[1], b[2])));
      const mw = keep(new oc.BRepBuilderAPI_MakeWire_1());
      mw.Add_1(keep(e.Edge()));
      return keep(mw.Wire());
    };
    // Tube member along a->b: outer pipe minus inner pipe (extended 2 mm).
    const tube = (a: V3, b: V3, outerHalf = 10, innerHalf = 8) => {
      const dir = norm(sub(b, a));
      const outer = keep(keep(new oc.BRepOffsetAPI_MakePipe_1(spineWire(a, b), squareFace(a, dir, outerHalf))).Shape());
      const ai = add(a, mul(dir, -2)), bi = add(b, mul(dir, 2));
      const inner = keep(keep(new oc.BRepOffsetAPI_MakePipe_1(spineWire(ai, bi), squareFace(ai, dir, innerHalf))).Shape());
      return cut(outer, inner);
    };
    const volume = (shape: any): number => {
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, shape, props);
      return props.Mass();
    };
    const valid = (shape: any): boolean => {
      try { return new oc.BRepCheck_Analyzer(shape, true).IsValid_2(); } catch { return false; }
    };
    // Analytic: outer ring (120x80 - 80x40) x 20 tall = 128000; void ring
    // ((116x76) - (84x44)) x 16 tall (tube interior) = 81920; frame = 46080.
    const EXPECTED = 46080;
    // Half-space tool occupying the NEGATIVE side of the plane through
    // `corner` with `normal` — the shipped splitByPlane construction
    // (gp_Trsf.SetDisplacement between Ax3 frames, box top face on the plane).
    const halfSpaceTool = (corner: V3, normal: V3) => {
      const d = 400;
      const local = boxShape([-d / 2, -d / 2, -d], [d / 2, d / 2, 0]);
      const t = keep(new oc.gp_Trsf_1());
      t.SetDisplacement(
        keep(new oc.gp_Ax3_4(pnt(0, 0, 0), keep(new oc.gp_Dir_4(0, 0, 1)))),
        keep(new oc.gp_Ax3_4(pnt(corner[0], corner[1], corner[2]), keep(new oc.gp_Dir_4(normal[0], normal[1], normal[2]))))
      );
      const b = keep(new oc.BRepBuilderAPI_Transform_2(local, t, true));
      return keep(b.Shape());
    };
    const largestSolid = (shape: any): any => {
      const solids = (collectSolids(oc, shape, cleanup) as Array<{ solid: any }>).map((s) => s.solid);
      if (solids.length <= 1) return shape;
      return solids.reduce((best: any, s: any) => (volume(s) > volume(best) ? s : best), solids[0]);
    };

    const W = 100, D = 60, EXT = 15;
    const edges: Array<[V3, V3]> = [
      [[-EXT, 0, 0], [W + EXT, 0, 0]],
      [[W, -EXT, 0], [W, D + EXT, 0]],
      [[W + EXT, D, 0], [-EXT, D, 0]],
      [[0, D + EXT, 0], [0, -EXT, 0]],
    ];

    // --- mitre leg ---
    // At each corner the incoming member keeps the dot<0 side of the
    // bisector plane and the outgoing member keeps dot>0 (the tool occupies
    // the negative side): incoming = Common(member, tool),
    // outgoing = Cut(member, tool) then largest piece.
    const t0 = Date.now();
    const mitreMembers = edges.map(([a, b]) => tube(a, b));
    const cornerPairs: Array<{ c: V3; n: V3; incoming: number; outgoing: number }> = [
      { c: [0, 0, 0], n: norm([1, -1, 0]), incoming: 3, outgoing: 0 },
      { c: [W, 0, 0], n: norm([1, 1, 0]), incoming: 0, outgoing: 1 },
      { c: [W, D, 0], n: norm([-1, 1, 0]), incoming: 1, outgoing: 2 },
      { c: [0, D, 0], n: norm([-1, -1, 0]), incoming: 2, outgoing: 3 },
    ];
    for (const { c, n, incoming, outgoing } of cornerPairs) {
      const tool = halfSpaceTool(c, n);
      mitreMembers[incoming] = largestSolid(bool3("BRepAlgoAPI_Common_3", mitreMembers[incoming], tool));
      mitreMembers[outgoing] = largestSolid(cut(mitreMembers[outgoing], tool));
    }
    const mitreFrame = fuseAll(mitreMembers);
    out({
      mitre: {
        ms: Date.now() - t0,
        volume: volume(mitreFrame),
        expected: EXPECTED,
        relErr: Math.abs(volume(mitreFrame) - EXPECTED) / EXPECTED,
        valid: valid(mitreFrame),
        memberVolumes: mitreMembers.map((m) => volume(m)),
      },
    });

    // --- butt leg: horizontals through (extended +-10), verticals between (y 10..50) ---
    const buttMembers = [
      tube([-10, 0, 0], [W + 10, 0, 0]),
      tube([W, 10, 0], [W, D - 10, 0]),
      tube([W + 10, D, 0], [-10, D, 0]),
      tube([0, D - 10, 0], [0, 10, 0]),
    ];
    const buttFrame = fuseAll(buttMembers);
    out({
      butt: {
        volume: volume(buttFrame),
        expected: EXPECTED,
        relErr: Math.abs(volume(buttFrame) - EXPECTED) / EXPECTED,
        valid: valid(buttFrame),
      },
    });

    // --- three-member cube leg: 60^3 skeleton, spines extended +-10, fused raw ---
    const S = 60;
    const cv: V3[] = [];
    for (const x of [0, S]) for (const y of [0, S]) for (const z of [0, S]) cv.push([x, y, z]);
    const cubeEdges: Array<[V3, V3]> = [];
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
      const d = Math.abs(cv[i][0] - cv[j][0]) + Math.abs(cv[i][1] - cv[j][1]) + Math.abs(cv[i][2] - cv[j][2]);
      if (d === S) cubeEdges.push([cv[i], cv[j]]);
    }
    const cubeMembers = cubeEdges.map(([a, b]) => {
      const dir = norm(sub(b, a));
      return tube(add(a, mul(dir, -10)), add(b, mul(dir, 10)));
    });
    const cubeFrame = fuseAll(cubeMembers);
    out({
      cube: {
        edges: cubeEdges.length,
        memberVolumeSum: cubeMembers.reduce((acc, m) => acc + volume(m), 0),
        fusedVolume: volume(cubeFrame),
        valid: valid(cubeFrame),
        ms: Date.now() - t0,
      },
    });
    out({ done: true, totalMs: Date.now() - t0 });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
