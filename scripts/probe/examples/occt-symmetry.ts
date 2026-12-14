/**
 * Roadmap 3.26 probe — symmetry detection and cut.
 * PASS (2026-12-14, opencascade.js 1.1.1; admitted to Ready product work
 * as 2.14).
 *
 * Candidate planes are the principal planes through the centre of mass
 * (eigenvectors of the centroidal volume inertia tensor, Jacobi
 * iteration). Each is tested by reflecting the solid
 * (gp_Trsf.SetMirror_3 via gp_Ax2_3) and measuring
 * |volume(common)| / volume.
 *
 * - sheet-l-bracket: the width-mid plane (normal ~Y) ratios exactly 1;
 *   the other two principal planes ratio 0.14 / 0.05 — correctly rejected.
 * - block.stp (3x4x5): all three planes ratio exactly 1.
 * - bull.stp (asymmetric control): ratios 0 / ~0 / -0.054 (signed common
 *   volume goes slightly negative from the mirrored operand's flipped
 *   orientation — take abs) — no plane passes.
 * Timing: block 57 ms, L-bracket 310 ms, bull ~8 s per plane (spline
 * solid boolean common dominates).
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-symmetry.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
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
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

type Mat3 = [V3, V3, V3];
/** Jacobi eigenvalue iteration for a symmetric 3x3; returns [eigenvalue, eigenvector] ascending. */
function jacobiEigen(aIn: Mat3): Array<{ value: number; vector: V3 }> {
  const a: number[][] = aIn.map((r) => [...r]);
  const v: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off = Math.max(off, Math.abs(a[p][q]));
    if (off < 1e-15) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      const apq = a[p][q];
      if (Math.abs(apq) < 1e-18) continue;
      const app = a[p][p], aqq = a[q][q];
      const theta = (aqq - app) / (2 * apq);
      const t = Math.sign(theta) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.hypot(1, t), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  return [0, 1, 2]
    .map((i) => ({ value: a[i][i], vector: norm([v[0][i], v[1][i], v[2][i]]) as V3 }))
    .sort((x, y) => x.value - y.value);
}

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const pnt = (x: number, y: number, z: number) => keep(new oc.gp_Pnt_3(x, y, z));
    const volume = (s: any) => {
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, s, props);
      return props.Mass() as number;
    };
    const runFixture = (label: string, shape: any) => {
      const t0 = Date.now();
      const props = keep(new oc.GProp_GProps_1());
      volumePropertiesAdaptive(oc, shape, props);
      const vol = props.Mass() as number;
      const comH = keep(props.CentreOfMass());
      const com: V3 = [comH.X(), comH.Y(), comH.Z()];
      const mat = keep(props.MatrixOfInertia());
      const M: Mat3 = [
        [mat.Value(1, 1), mat.Value(1, 2), mat.Value(1, 3)],
        [mat.Value(2, 1), mat.Value(2, 2), mat.Value(2, 3)],
        [mat.Value(3, 1), mat.Value(3, 2), mat.Value(3, 3)],
      ];
      const axes = jacobiEigen(M);
      const results = axes.map((ax, i) => {
        const n = ax.vector;
        // Reflect about the plane through com with normal n.
        const ax2 = keep(new oc.gp_Ax2_3(pnt(com[0], com[1], com[2]), keep(new oc.gp_Dir_4(n[0], n[1], n[2]))));
        const t = keep(new oc.gp_Trsf_1());
        t.SetMirror_3(ax2);
        const mirrored = keep(keep(new oc.BRepBuilderAPI_Transform_2(shape, t, true)).Shape());
        const common = keep(new oc.BRepAlgoAPI_Common_3(shape, mirrored));
        const done = common.IsDone();
        const commonVol = done ? volume(keep(common.Shape())) : null;
        return {
          axis: i,
          eigenvalue: ax.value,
          normal: n.map((v) => +v.toFixed(4)),
          commonVolume: commonVol,
          ratio: commonVol === null ? null : commonVol / vol,
        };
      });
      out({ [label]: { volume: vol, com: com.map((v) => +v.toFixed(3)), ms: Date.now() - t0, planes: results } });
    };

    const load = (file: string, tmp: string) => {
      oc.FS.writeFile(tmp, fs.readFileSync(`examples/STP/${file}`));
      return keep(readShape(oc, tmp, "step", cleanup));
    };
    runFixture("Lbracket(sym-y)", load("sheet-l-bracket.stp", "/l.step"));
    runFixture("block(sym-all)", load("block.stp", "/k.step"));
    runFixture("bull(asym)", load("bull.stp", "/u.step"));
    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", trunc(e)); process.exit(1); });
