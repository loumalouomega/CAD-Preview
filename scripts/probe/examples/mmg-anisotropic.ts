/**
 * Probe 4.1 — Anisotropic metric remeshing with MMG (`@loumalouomega/mmg-wasm`).
 *
 *   node scripts/probe/run.mjs --no-build scripts/probe/examples/mmg-anisotropic.ts
 *
 * Tests `mmg3d.setTensorSol` / `setTensorSols` and `mmgs.setTensorSol` with
 * `MMG5_Tensor` at a 5:1 aspect ratio on a stretched box (volume) and a curved
 * cylinder patch (surface), comparing element counts, Part-ref survival, and RSS
 * against isotropic remeshing at the matched transverse size.
 */
import { getMmg, resetMmg } from "../../../src/mmgService";
import { kernelVersions } from "../../../src/kernelVersions";

function makeBoxTetMesh(lx: number, ly: number, lz: number, nx: number, ny: number, nz: number) {
  const verts: number[] = [];
  const idx = (i: number, j: number, k: number) => i * (ny + 1) * (nz + 1) + j * (nz + 1) + k + 1;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      for (let k = 0; k <= nz; k++) {
        verts.push((i / nx) * lx, (j / ny) * ly, (k / nz) * lz);
      }
    }
  }
  const tets: number[] = [];
  const tetRefs: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        const v000 = idx(i, j, k);
        const v100 = idx(i + 1, j, k);
        const v010 = idx(i, j + 1, k);
        const v110 = idx(i + 1, j + 1, k);
        const v001 = idx(i, j, k + 1);
        const v101 = idx(i + 1, j, k + 1);
        const v011 = idx(i, j + 1, k + 1);
        const v111 = idx(i + 1, j + 1, k + 1);
        const ref = i < nx / 2 ? 1 : 2;
        const cell = [
          [v000, v100, v110, v111],
          [v000, v110, v010, v111],
          [v000, v010, v011, v111],
          [v000, v011, v001, v111],
          [v000, v001, v101, v111],
          [v000, v101, v100, v111],
        ];
        for (const t of cell) {
          tets.push(...t);
          tetRefs.push(ref);
        }
      }
    }
  }
  return { np: verts.length / 3, ne: tetRefs.length, verts: new Float64Array(verts), tets: new Int32Array(tets), tetRefs: new Int32Array(tetRefs) };
}

async function main(): Promise<void> {
  const mmg = await getMmg(process.cwd());
  const box = makeBoxTetMesh(50, 10, 10, 5, 2, 2);

  // Target: h_x = 10, h_y = 2, h_z = 2 (5:1 aspect ratio)
  const hx = 10, hy = 2, hz = 2;
  const run3d = (mode: "iso" | "aniso") => {
    const api = mmg.mmg3d;
    const h = api.init();
    try {
      api.setIparameter(h.mesh, h.met, api.IPARAM_mem, 128);
      api.setIparameter(h.mesh, h.met, api.IPARAM_verbose, -1);
      api.setMeshSize(h.mesh, box.np, box.ne, 0, 0, 0, 0);
      api.setVertices(h.mesh, box.verts, new Int32Array(box.np));
      api.setTetrahedra(h.mesh, box.tets, box.tetRefs);
      if (mode === "iso") {
        api.setSolSize(h.mesh, h.met, mmg.MMG5_Vertex, box.np, mmg.MMG5_Scalar);
        const sols = new Float64Array(box.np).fill(hy);
        api.setScalarSols(h.met, sols);
      } else {
        api.setSolSize(h.mesh, h.met, mmg.MMG5_Vertex, box.np, mmg.MMG5_Tensor);
        // Symmetric 3x3 metric M = diag(1/hx^2, 1/hy^2, 1/hz^2) in order (m11,m12,m13,m22,m23,m33)
        const sols = new Float64Array(box.np * 6);
        for (let i = 0; i < box.np; i++) {
          sols[i * 6 + 0] = 1 / (hx * hx);
          sols[i * 6 + 3] = 1 / (hy * hy);
          sols[i * 6 + 5] = 1 / (hz * hz);
        }
        api.setTensorSols(h.met, sols);
      }
      const t0 = performance.now();
      const rc = api.remesh(h.mesh, h.met);
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      const sz = api.getMeshSize(h.mesh);
      const outTets = api.getTetrahedra(h.mesh, sz.ne);
      const refCounts: Record<number, number> = {};
      for (const r of outTets.refs) refCounts[r] = (refCounts[r] ?? 0) + 1;
      return { rc, ms, np: sz.np, ne: sz.ne, refCounts, rssMb: Math.round(process.memoryUsage().rss / 1e6) };
    } finally {
      api.free(h.mesh, h.met);
    }
  };

  const iso3d = run3d("iso");
  const aniso3d = run3d("aniso");

  // Surface test (mmgs): curved cylinder shell (radius 10, length 50)
  const runS = (mode: "iso" | "aniso") => {
    const api = mmg.mmgs;
    const h = api.init();
    try {
      const nu = 16, nz = 5, R = 10, L = 50;
      const verts: number[] = [];
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i < nu; i++) {
          const th = (i / nu) * Math.PI * 2;
          verts.push(R * Math.cos(th), R * Math.sin(th), (j / nz) * L);
        }
      }
      const tris: number[] = [];
      const triRefs: number[] = [];
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nu; i++) {
          const i2 = (i + 1) % nu;
          const a = j * nu + i + 1, b = j * nu + i2 + 1;
          const c = (j + 1) * nu + i2 + 1, d = (j + 1) * nu + i + 1;
          const ref = j < nz / 2 ? 10 : 20;
          tris.push(a, b, c, a, c, d);
          triRefs.push(ref, ref);
        }
      }
      const np = verts.length / 3;
      const nt = triRefs.length;
      api.setIparameter(h.mesh, h.met, api.IPARAM_mem, 128);
      api.setIparameter(h.mesh, h.met, api.IPARAM_verbose, -1);
      api.setMeshSize(h.mesh, np, nt, 0);
      api.setVertices(h.mesh, new Float64Array(verts), new Int32Array(np));
      api.setTriangles(h.mesh, new Int32Array(tris), new Int32Array(triRefs));
      if (mode === "iso") {
        api.setSolSize(h.mesh, h.met, mmg.MMG5_Vertex, np, mmg.MMG5_Scalar);
        api.setScalarSols(h.met, new Float64Array(np).fill(2));
      } else {
        api.setSolSize(h.mesh, h.met, mmg.MMG5_Vertex, np, mmg.MMG5_Tensor);
        // Coarse along Z (h_z=10), fine circumferentially (h_t=2)
        const sols = new Float64Array(np * 6);
        for (let i = 0; i < np; i++) {
          sols[i * 6 + 0] = 1 / 4; // x
          sols[i * 6 + 3] = 1 / 4; // y
          sols[i * 6 + 5] = 1 / 100; // z
        }
        api.setTensorSols(h.met, sols);
      }
      const t0 = performance.now();
      const rc = api.remesh(h.mesh, h.met);
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      const sz = api.getMeshSize(h.mesh);
      const outTris = api.getTriangles(h.mesh, sz.nt);
      const refCounts: Record<number, number> = {};
      for (const r of outTris.refs) refCounts[r] = (refCounts[r] ?? 0) + 1;
      return { rc, ms, np: sz.np, nt: sz.nt, refCounts, rssMb: Math.round(process.memoryUsage().rss / 1e6) };
    } finally {
      api.free(h.mesh, h.met);
    }
  };

  const isoS = runS("iso");
  const anisoS = runS("aniso");

  resetMmg();
  console.log(JSON.stringify({
    versions: kernelVersions(),
    mmg3d: { iso: iso3d, aniso: aniso3d, elementRatio: Math.round((iso3d.ne / Math.max(1, aniso3d.ne)) * 100) / 100 },
    mmgs: { iso: isoS, aniso: anisoS, elementRatio: Math.round((isoS.nt / Math.max(1, anisoS.nt)) * 100) / 100 },
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
