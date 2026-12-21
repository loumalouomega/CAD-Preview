/**
 * Probe 4.2 — Mesh quality-driven local repair loop.
 *
 *   node scripts/probe/run.mjs --no-build scripts/probe/examples/quality-repair-loop.ts
 *
 * Generates a baseline Gmsh volume mesh on `bull.stp` and `boeing_part.stp`,
 * identifies elements below a `minSICN` threshold, clusters them into a Gmsh
 * `Ball` size field (local refinement pass), and compares before/after
 * `minSICN`, mean SICN, invalid count, element count ratio, and wall time.
 */
import * as fs from "fs";
import * as path from "path";
import { getGmsh, resetGmsh } from "../../../src/gmshService";
import { kernelVersions } from "../../../src/kernelVersions";

interface QualityStats {
  tets: number;
  minSicn: number;
  meanSicn: number;
  sub02: number;
  worstCentroids: Array<[number, number, number]>;
}

function measureQuality(gmsh: any, threshold = 0.25): QualityStats {
  const elRes = gmsh.model.mesh.getElements(3);
  const types: number[] = Array.from(elRes.elementTypes);
  const elemTags = elRes.elementTags;
  const nodeTags = elRes.nodeTags;
  const tetIdx = types.indexOf(4);
  if (tetIdx < 0) return { tets: 0, minSicn: 0, meanSicn: 0, sub02: 0, worstCentroids: [] };
  const tags: number[] = Array.from(elemTags[tetIdx]);
  const qRes = gmsh.model.mesh.getElementQualities(tags, "minSICN");
  const q: number[] = Array.from(Array.isArray(qRes) ? qRes : (qRes.elementsQuality ?? []));
  const nodes: number[] = Array.from(nodeTags[tetIdx]);

  let minSicn = Infinity, sum = 0, sub02 = 0;
  const bad: Array<{ q: number; tagIdx: number }> = [];
  for (let i = 0; i < q.length; i++) {
    const val = q[i];
    if (val < minSicn) minSicn = val;
    sum += val;
    if (val < 0.2) sub02++;
    if (val < threshold) bad.push({ q: val, tagIdx: i });
  }
  bad.sort((a, b) => a.q - b.q);
  const top = bad.slice(0, 10);

  const nRes = gmsh.model.mesh.getNodes();
  const allNodeTags: number[] = Array.from(nRes.nodeTags);
  const allCoords: number[] = Array.from(nRes.coord);
  const coordMap = new Map<number, [number, number, number]>();
  for (let i = 0; i < allNodeTags.length; i++) {
    coordMap.set(allNodeTags[i], [allCoords[i * 3], allCoords[i * 3 + 1], allCoords[i * 3 + 2]]);
  }

  const worstCentroids: Array<[number, number, number]> = [];
  for (const item of top) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 4; k++) {
      const p = coordMap.get(nodes[item.tagIdx * 4 + k]);
      if (p) { cx += p[0]; cy += p[1]; cz += p[2]; }
    }
    worstCentroids.push([cx / 4, cy / 4, cz / 4]);
  }

  return {
    tets: tags.length,
    minSicn: Math.round(minSicn * 1e6) / 1e6,
    meanSicn: Math.round((sum / Math.max(1, q.length)) * 1e6) / 1e6,
    sub02,
    worstCentroids,
  };
}

async function runFixture(gmsh: any, fixtureRel: string) {
  const fullPath = path.join(process.cwd(), fixtureRel);
  const tmpPath = "/q.step";
  gmsh.FS.writeFile(tmpPath, fs.readFileSync(fullPath));
  gmsh.model.add("base");
  gmsh.model.occ.importShapes(tmpPath, true);
  gmsh.model.occ.synchronize();

  const bb = gmsh.model.getBoundingBox(-1, -1);
  const [xmin, ymin, zmin, xmax, ymax, zmax] = Array.isArray(bb)
    ? bb
    : [bb.xmin, bb.ymin, bb.zmin, bb.xmax, bb.ymax, bb.zmax];
  const diag = Math.hypot(xmax - xmin, ymax - ymin, zmax - zmin);
  const baseSize = diag * 0.08;
  gmsh.option.setNumber("Mesh.MeshSizeMin", baseSize * 0.5);
  gmsh.option.setNumber("Mesh.MeshSizeMax", baseSize);

  const t0 = performance.now();
  gmsh.model.mesh.generate(3);
  const baseMs = Math.round((performance.now() - t0) * 100) / 100;
  const before = measureQuality(gmsh, Math.max(0.25, 0.25));

  // Add Ball fields around worst-element centroids
  gmsh.model.mesh.clear();
  const fieldIds: number[] = [];
  const radius = baseSize * 1.25;
  for (const [cx, cy, cz] of before.worstCentroids) {
    const f = gmsh.model.mesh.field.add("Ball");
    gmsh.model.mesh.field.setNumber(f, "XCenter", cx);
    gmsh.model.mesh.field.setNumber(f, "YCenter", cy);
    gmsh.model.mesh.field.setNumber(f, "ZCenter", cz);
    gmsh.model.mesh.field.setNumber(f, "Radius", radius);
    gmsh.model.mesh.field.setNumber(f, "VIn", baseSize * 0.35);
    gmsh.model.mesh.field.setNumber(f, "VOut", baseSize);
    gmsh.model.mesh.field.setNumber(f, "Thickness", radius * 0.5);
    fieldIds.push(f);
  }
  if (fieldIds.length > 0) {
    const minF = gmsh.model.mesh.field.add("Min");
    gmsh.model.mesh.field.setNumbers(minF, "FieldsList", fieldIds);
    gmsh.model.mesh.field.setAsBackgroundMesh(minF);
    gmsh.option.setNumber("Mesh.MeshSizeMin", baseSize * 0.25);
  }

  const t1 = performance.now();
  gmsh.model.mesh.generate(3);
  const refineMs = Math.round((performance.now() - t1) * 100) / 100;
  const after = measureQuality(gmsh, 0.25);

  gmsh.model.remove();

  return {
    diag: Math.round(diag * 100) / 100,
    baseSize: Math.round(baseSize * 100) / 100,
    baseMs,
    refineMs,
    before: { tets: before.tets, minSicn: before.minSicn, meanSicn: before.meanSicn, sub02: before.sub02 },
    after: { tets: after.tets, minSicn: after.minSicn, meanSicn: after.meanSicn, sub02: after.sub02 },
    minSicnRatio: before.minSicn > 0 ? Math.round((after.minSicn / before.minSicn) * 100) / 100 : null,
    elemGrowthPct: Math.round(((after.tets - before.tets) / Math.max(1, before.tets)) * 10000) / 100,
  };
}

async function main(): Promise<void> {
  const gmsh = await getGmsh(process.cwd());
  const results: Record<string, unknown> = {};
  for (const fixture of ["examples/STP/bull.stp", "examples/STP/boeing_part.stp"]) {
    results[fixture] = await runFixture(gmsh, fixture);
  }
  resetGmsh();
  console.log(JSON.stringify({ versions: kernelVersions(), fixtures: results }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
