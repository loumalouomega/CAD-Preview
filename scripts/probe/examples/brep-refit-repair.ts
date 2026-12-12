/**
 * Roadmap 3.15 probe — B-rep repair by refit (tessellate -> heal -> fitCad).
 *
 * Hypothesis: a dirty STEP that `ShapeFix_*` cannot clear (daratech.stp,
 * piston.stp — see the Non-goal entry's recorded probe) can be replaced by a
 * valid solid through `repairMesh` (fTetWild tetrahedralize + boundary
 * extract) + `fitMeshToCad` (segment -> fitPrimitives -> fitCad, sewn and
 * checked with the FULL artifact's OpenCASCADE).
 *
 * Run: npm run probe -- scripts/probe/examples/brep-refit-repair.ts --run
 * Facts are JSON on stderr. Exit 0 means the probe completed, not that it passed.
 */
import * as fs from "fs";
import { checkBrepHealth } from "../../../src/brepHealth";
import { repairMesh } from "../../../src/gmshService";
import { brepSkinStlBytes } from "../../../src/octreeService";
import { fitMeshToCad } from "../../../src/meshFitCad";
import { kernelVersions } from "../../../src/kernelVersions";

console.log = console.error.bind(console);
const out = (o: unknown): void => {
  console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
};
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 400);

interface Fixture { name: string; path: string }

function summarizeHealth(r: {
  valid: boolean; issueCount: number; openBoundaryEdgeCount: number | null;
  counters: { faces: number; solids: number } | null;
  solids: Array<{ solidId: string; signedVolume: number | null }>;
  issues: Array<{ id: string; statuses: string[]; valid: boolean }>;
}): Record<string, unknown> {
  return {
    valid: r.valid,
    issueCount: r.issueCount,
    openBoundaryEdges: r.openBoundaryEdgeCount,
    faces: r.counters?.faces ?? null,
    solids: r.solids.map((s) => ({ id: s.solidId, volume: s.signedVolume })),
    issuesSample: r.issues.slice(0, 12).map((i) => `${i.id}:${i.statuses.join("+") || (i.valid ? "ok" : "invalid")}`),
  };
}

async function main(): Promise<void> {
  const extensionPath = process.cwd();
  out({ versions: kernelVersions() });
  const fixtures: Fixture[] = [
    { name: "daratech.stp", path: "examples/STP/daratech.stp" },
    { name: "piston.stp", path: "examples/STP/piston.stp" },
  ];
  for (const f of fixtures) {
    const bytes = new Uint8Array(fs.readFileSync(f.path));
    try {
      const t0 = Date.now();
      const baseline = await checkBrepHealth(extensionPath, bytes, "step", []);
      out({ fixture: f.name, step: "baseline", ms: Date.now() - t0, ...summarizeHealth(baseline) });

      const t1 = Date.now();
      let stlBytes: Uint8Array;
      try {
        // repairMesh takes a MESH source: B-rep -> skin STL first, through
        // the shipped brepSkinStlBytes route (host OCCT, fine tessellation).
        const skin = await brepSkinStlBytes(extensionPath, bytes);
        const repaired = await repairMesh(extensionPath, skin, "stl");
        stlBytes = repaired.stlBytes;
        out({
          fixture: f.name, step: "repairMesh", ms: Date.now() - t1,
          stlBytes: stlBytes.length, nodeCount: repaired.nodeCount, elementCount: repaired.elementCount,
        });
      } catch (e) {
        out({ fixture: f.name, step: "repairMesh", ms: Date.now() - t1, error: trunc(e) });
        continue;
      }

      const t2 = Date.now();
      let stepBytes: Uint8Array;
      let report: Record<string, unknown>;
      try {
        const fit = await fitMeshToCad(stlBytes, "stl", { backend: "occt", faceDeviation: true });
        stepBytes = fit.stepBytes;
        report = fit.report as unknown as Record<string, unknown>;
        out({
          fixture: f.name, step: "fitCad", ms: Date.now() - t2,
          valid: report.valid, volume: report.volume, skinVolume: report.skinVolume,
          volumeRatio: report.volumeRatio, maxDeviation: report.maxDeviation,
          numFaces: report.numFaces, numBspline: report.numBspline,
          numFacetedFaces: report.numFacetedFaces,
          byKind: {
            plane: report.numPlane, cylinder: report.numCylinder, cone: report.numCone,
            sphere: report.numSphere, torus: report.numTorus, fillet: report.numFillet,
            blend: report.numBlend, chamfer: report.numChamfer,
          },
          numPatches: report.numPatches, numDemoted: report.numDemoted,
          numExactEdges: report.numExactEdges, numApproxEdges: report.numApproxEdges,
          numSolids: report.numSolids, explainedArea: report.explainedAreaFraction,
          faceHausdorffMax: report.faceHausdorffMax, faceHausdorffRms: report.faceHausdorffRms,
          warnings: report.warnings,
        });
      } catch (e) {
        out({ fixture: f.name, step: "fitCad", ms: Date.now() - t2, error: trunc(e) });
        continue;
      }

      const t3 = Date.now();
      try {
        const rebuilt = await checkBrepHealth(extensionPath, stepBytes!, "step", []);
        const base = (await checkBrepHealth(extensionPath, bytes, "step", [])).issueCount;
        const vr = (report!.volumeRatio as number | null) ?? null;
        out({
          fixture: f.name, step: "rebuilt-health", ms: Date.now() - t3,
          ...summarizeHealth(rebuilt),
          baselineIssueCount: base,
          volumeRatioWithinHalfPct: typeof vr === "number" ? Math.abs(vr - 1) <= 0.005 : null,
        });
      } catch (e) {
        out({ fixture: f.name, step: "rebuilt-health", ms: Date.now() - t3, error: trunc(e) });
      }
    } catch (e) {
      out({ fixture: f.name, fatal: trunc(e) });
    }
  }
  out({ done: true });
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
