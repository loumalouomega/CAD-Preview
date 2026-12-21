/**
 * Probe 3.1 — Interactive 3D draft-angle and wall-thickness heatmaps.
 *
 *   node scripts/probe/run.mjs --no-build scripts/probe/examples/heatmaps-timing.ts
 *
 * Benchmarks per-triangle draft angle classification and inward ray-cast wall
 * thickness via `cad-core`'s uniform ray grid on `bull.stp`, `turbine.stp`,
 * and an analytic stepped-thickness block fixture.
 */
import * as fs from "fs";
import * as path from "path";
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { TESSELLATION_PRESETS } from "../../../src/tessellationQuality";
import { buildTriangleGrid, castRay, disposeTriangleGrid } from "../../../src/triangleRay";
import { cadCoreBackend } from "../../../src/cadCoreWasm";
import { kernelVersions } from "../../../src/kernelVersions";

function buildSteppedBlock(): { positions: Float32Array; indices: Uint32Array; analyticWalls: Array<{ xMin: number; xMax: number; expected: number }> } {
  // Three side-by-side slabs of thickness 2 mm, 5 mm, 10 mm along Z, each 20 mm wide (X) x 20 mm tall (Y).
  const boxes = [
    { x0: 0, x1: 20, y0: 0, y1: 20, z0: 0, z1: 2 },
    { x0: 25, x1: 45, y0: 0, y1: 20, z0: 0, z1: 5 },
    { x0: 50, x1: 70, y0: 0, y1: 20, z0: 0, z1: 10 },
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  for (const b of boxes) {
    const base = pos.length / 3;
    const v = [
      [b.x0, b.y0, b.z0], [b.x1, b.y0, b.z0], [b.x1, b.y1, b.z0], [b.x0, b.y1, b.z0],
      [b.x0, b.y0, b.z1], [b.x1, b.y0, b.z1], [b.x1, b.y1, b.z1], [b.x0, b.y1, b.z1],
    ];
    for (const p of v) pos.push(p[0], p[1], p[2]);
    // Outward CCW faces
    const faces = [
      [0, 2, 1], [0, 3, 2], // z0 (-Z)
      [4, 5, 6], [4, 6, 7], // z1 (+Z)
      [0, 1, 5], [0, 5, 4], // y0 (-Y)
      [2, 3, 7], [2, 7, 6], // y1 (+Y)
      [0, 4, 7], [0, 7, 3], // x0 (-X)
      [1, 2, 6], [1, 6, 5], // x1 (+X)
    ];
    for (const f of faces) idx.push(base + f[0], base + f[1], base + f[2]);
  }
  return {
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx),
    analyticWalls: [
      { xMin: 0, xMax: 20, expected: 2 },
      { xMin: 25, xMax: 45, expected: 5 },
      { xMin: 50, xMax: 70, expected: 10 },
    ],
  };
}

function measureMesh(positions: Float32Array | Float64Array, indices: Uint32Array | Int32Array) {
  const triCount = Math.floor(indices.length / 3);
  const t0 = performance.now();
  const grid = buildTriangleGrid(positions, indices);
  const gridMs = performance.now() - t0;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const eps = Math.max(1e-4, diag * 1e-5);

  const quantisedDraft = new Uint8Array(triCount);
  const quantisedThick = new Uint8Array(triCount);
  const thickSamples = new Float32Array(triCount);
  let hits = 0;
  let misses = 0;

  const t1 = performance.now();
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    const ex = bx - ax, ey = by - ay, ez = bz - az;
    const fx = cx - ax, fy = cy - ay, fz = cz - az;
    let nx = ey * fz - ez * fy;
    let ny = ez * fx - ex * fz;
    let nz = ex * fy - ey * fx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) {
      quantisedDraft[t] = 128;
      quantisedThick[t] = 255;
      thickSamples[t] = NaN;
      misses++;
      continue;
    }
    nx /= len; ny /= len; nz /= len;
    // Draft angle against +Z pull direction
    const draftRad = Math.asin(Math.max(-1, Math.min(1, nz)));
    quantisedDraft[t] = Math.round(((draftRad + Math.PI / 2) / Math.PI) * 255);

    const px = (ax + bx + cx) / 3 - nx * eps;
    const py = (ay + by + cy) / 3 - ny * eps;
    const pz = (az + bz + cz) / 3 - nz * eps;
    const d = castRay(grid, [px, py, pz], [-nx, -ny, -nz]);
    if (d !== null && Number.isFinite(d) && d > 0) {
      hits++;
      thickSamples[t] = d;
      quantisedThick[t] = Math.max(0, Math.min(254, Math.round((d / Math.max(diag * 0.25, 1e-6)) * 254)));
    } else {
      misses++;
      thickSamples[t] = NaN;
      quantisedThick[t] = 255;
    }
  }
  const castMs = performance.now() - t1;
  disposeTriangleGrid(grid);

  return {
    triCount,
    gridMs: Math.round(gridMs * 100) / 100,
    castMs: Math.round(castMs * 100) / 100,
    totalMs: Math.round((gridMs + castMs) * 100) / 100,
    hits,
    misses,
    missPct: triCount > 0 ? Math.round((misses / triCount) * 10000) / 100 : 0,
    draftPayloadBytes: quantisedDraft.byteLength,
    thickPayloadBytes: quantisedThick.byteLength,
    bytesPerTriEach: 1,
    thickSamples,
  };
}

async function main(): Promise<void> {
  const extensionPath = process.cwd();
  const versions = kernelVersions();
  const backend = cadCoreBackend();

  // 1. Analytic stepped-thickness block
  const stepped = buildSteppedBlock();
  const steppedRes = measureMesh(stepped.positions, stepped.indices);
  const wallErrors: Array<{ expected: number; measured: number[]; maxRelErrPct: number }> = [];
  for (const w of stepped.analyticWalls) {
    const measured: number[] = [];
    for (let t = 0; t < stepped.indices.length / 3; t++) {
      const a = stepped.indices[t * 3] * 3;
      const b = stepped.indices[t * 3 + 1] * 3;
      const c = stepped.indices[t * 3 + 2] * 3;
      const cx = (stepped.positions[a] + stepped.positions[b] + stepped.positions[c]) / 3;
      const nz_z0 = stepped.positions[a + 2];
      const nz_z1 = stepped.positions[b + 2];
      const nz_z2 = stepped.positions[c + 2];
      const flatZ = Math.abs(nz_z0 - nz_z1) < 1e-6 && Math.abs(nz_z1 - nz_z2) < 1e-6;
      if (flatZ && cx >= w.xMin && cx <= w.xMax) {
        measured.push(steppedRes.thickSamples[t]);
      }
    }
    const maxRelErrPct = Math.max(...measured.map((m) => (Math.abs(m - w.expected) / w.expected) * 100));
    wallErrors.push({ expected: w.expected, measured: measured.map((x) => Math.round(x * 1e5) / 1e5), maxRelErrPct: Math.round(maxRelErrPct * 1e5) / 1e5 });
  }

  // 2. Real STEP fixtures: bull.stp & turbine.stp
  const oc = await getOcct(extensionPath);
  const fixtures = ["examples/STP/bull.stp", "examples/STP/turbine.stp"];
  const fixtureResults: Record<string, unknown> = {};

  for (const fixture of fixtures) {
    const memPath = "/hm.stp";
    const cleanup: Array<{ delete(): void }> = [];
    try {
      oc.FS.writeFile(memPath, fs.readFileSync(path.join(extensionPath, fixture)));
      const shape = readShape(oc, memPath, "step", cleanup);
      const tTess0 = performance.now();
      const groups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS.standard);
      let totalPos = 0, totalIdx = 0;
      for (const g of groups) {
        for (const f of g.faces) { totalPos += f.buffers.positions.length; totalIdx += f.buffers.indices.length; }
      }
      const positions = new Float32Array(totalPos);
      const indices = new Uint32Array(totalIdx);
      let pOff = 0, iOff = 0, vBase = 0;
      for (const g of groups) {
        for (const f of g.faces) {
          positions.set(f.buffers.positions, pOff);
          for (let k = 0; k < f.buffers.indices.length; k++) indices[iOff + k] = f.buffers.indices[k] + vBase;
          vBase += f.buffers.positions.length / 3;
          pOff += f.buffers.positions.length;
          iOff += f.buffers.indices.length;
        }
      }
      const tessMs = Math.round((performance.now() - tTess0) * 100) / 100;
      const res = measureMesh(positions, indices);
      fixtureResults[fixture] = {
        tessMs,
        triCount: res.triCount,
        gridMs: res.gridMs,
        castMs: res.castMs,
        totalMs: res.totalMs,
        hits: res.hits,
        misses: res.misses,
        missPct: res.missPct,
        payloadBytesEach: res.draftPayloadBytes,
      };
    } catch (err) {
      throw wrapOcctFault(err);
    } finally {
      for (let i = cleanup.length - 1; i >= 0; i--) {
        try { cleanup[i].delete(); } catch { /* ignore */ }
      }
      try { oc.FS.unlink(memPath); } catch { /* ignore */ }
    }
  }

  console.log(JSON.stringify({ versions, cadCoreBackend: backend, steppedBlock: { ...steppedRes, thickSamples: undefined, wallErrors }, fixtures: fixtureResults }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
