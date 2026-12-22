/**
 * Probe 3.2 — Multi-way frame junctions (T-joint, 3D corner, 4-way truss node).
 *
 *   node scripts/probe/run.mjs --no-build scripts/probe/examples/frame-multiway.ts
 *
 * Builds hollow rectangular tubes meeting at degree-3 and degree-4 vertices,
 * copes each branch member against the continuous through-member using
 * `BRepAlgoAPI_Cut`, and checks `BRepCheck_Analyzer` validity, volume, and time.
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { kernelVersions } from "../../../src/kernelVersions";

function makeBox(oc: any, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, cleanup: Array<{ delete(): void }>) {
  const p1 = new oc.gp_Pnt_3(x0, y0, z0); cleanup.push(p1);
  const p2 = new oc.gp_Pnt_3(x1, y1, z1); cleanup.push(p2);
  const m = new oc.BRepPrimAPI_MakeBox_3(p1, p2); cleanup.push(m);
  const s = m.Shape(); cleanup.push(s);
  return s;
}

function cut(oc: any, a: any, b: any, cleanup: Array<{ delete(): void }>) {
  const op = new oc.BRepAlgoAPI_Cut_3(a, b); cleanup.push(op);
  op.Build();
  const s = op.Shape(); cleanup.push(s);
  return s;
}

function makeHollowTubeX(oc: any, x0: number, x1: number, w: number, t: number, cleanup: Array<{ delete(): void }>) {
  const outer = makeBox(oc, x0, -w / 2, -w / 2, x1, w / 2, w / 2, cleanup);
  const inner = makeBox(oc, x0 - 1, -w / 2 + t, -w / 2 + t, x1 + 1, w / 2 - t, w / 2 - t, cleanup);
  return cut(oc, outer, inner, cleanup);
}

function makeHollowTubeY(oc: any, y0: number, y1: number, w: number, t: number, cleanup: Array<{ delete(): void }>) {
  const outer = makeBox(oc, -w / 2, y0, -w / 2, w / 2, y1, w / 2, cleanup);
  const inner = makeBox(oc, -w / 2 + t, y0 - 1, -w / 2 + t, w / 2 - t, y1 + 1, w / 2 - t, cleanup);
  return cut(oc, outer, inner, cleanup);
}

function makeHollowTubeZ(oc: any, z0: number, z1: number, w: number, t: number, cleanup: Array<{ delete(): void }>) {
  const outer = makeBox(oc, -w / 2, -w / 2, z0, w / 2, w / 2, z1, cleanup);
  const inner = makeBox(oc, -w / 2 + t, -w / 2 + t, z0 - 1, w / 2 - t, w / 2 - t, z1 + 1, cleanup);
  return cut(oc, outer, inner, cleanup);
}

function checkSolid(oc: any, s: any, cleanup: Array<{ delete(): void }>) {
  const chk = new oc.BRepCheck_Analyzer(s, true); cleanup.push(chk);
  const props = new oc.GProp_GProps_1(); cleanup.push(props);
  oc.BRepGProp.VolumeProperties_1(s, props, false, false, false);
  return { valid: Boolean(chk.IsValid_2()), volume: Math.round(props.Mass() * 100) / 100 };
}

async function main(): Promise<void> {
  const oc = await getOcct(process.cwd());
  const cleanup: Array<{ delete(): void }> = [];
  const W = 40, T = 4; // 40x40x4 mm RHS tube (section area = 1600 - 1024 = 576 mm^2)
  try {
    const t0 = performance.now();
    // 1. T-joint: X through-member (-200..200), Y branch (0..150) coped by outer box of X
    const thruX = makeHollowTubeX(oc, -200, 200, W, T, cleanup);
    const thruXOuter = makeBox(oc, -200, -W / 2, -W / 2, 200, W / 2, W / 2, cleanup);
    const branchYRaw = makeHollowTubeY(oc, 0, 150, W, T, cleanup);
    const branchY = cut(oc, branchYRaw, thruXOuter, cleanup);
    const tJoint = {
      ms: Math.round((performance.now() - t0) * 100) / 100,
      thru: checkSolid(oc, thruX, cleanup),
      branch: checkSolid(oc, branchY, cleanup),
      expectedBranchVolume: 576 * (150 - W / 2), // 130 mm clear length
    };

    const t1 = performance.now();
    // 2. 3D orthogonal corner: X through, Y + Z branches coped
    const branchZRaw = makeHollowTubeZ(oc, 0, 150, W, T, cleanup);
    const branchZ = cut(oc, branchZRaw, thruXOuter, cleanup);
    const corner3d = {
      ms: Math.round((performance.now() - t1) * 100) / 100,
      branchZ: checkSolid(oc, branchZ, cleanup),
      expectedBranchZVolume: 576 * (150 - W / 2),
    };

    const t2 = performance.now();
    // 3. 4-way node: X through, +Y, -Y, +Z branches coped
    const branchNegYRaw = makeHollowTubeY(oc, -150, 0, W, T, cleanup);
    const branchNegY = cut(oc, branchNegYRaw, thruXOuter, cleanup);
    const node4way = {
      ms: Math.round((performance.now() - t2) * 100) / 100,
      branchNegY: checkSolid(oc, branchNegY, cleanup),
      expectedBranchNegYVolume: 576 * (150 - W / 2),
    };

    console.log(JSON.stringify({ versions: kernelVersions(), tube: { W, T, sectionArea: 576 }, tJoint, corner3d, node4way }, null, 2));
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
