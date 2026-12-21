/**
 * Probe 5.3 — Progressive tessellation for large assemblies.
 *
 *   node scripts/probe/run.mjs --no-build scripts/probe/examples/progressive-tess.ts
 *
 * Measures STEP parse time vs `draft` tessellation vs `standard` tessellation
 * vs two-pass (`draft` then `standard`) re-tessellation, checking final entity
 * IDs, triangle counts, and peak worker RSS on `rear.stp` and `boeing_part.stp`.
 */
import * as fs from "fs";
import * as path from "path";
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { TESSELLATION_PRESETS } from "../../../src/tessellationQuality";
import { kernelVersions } from "../../../src/kernelVersions";

function summarize(groups: ReturnType<typeof tessellateByGroup>) {
  let tris = 0;
  const ids: string[] = [];
  for (const g of groups) {
    ids.push(g.id);
    for (const f of g.faces) {
      ids.push(f.faceId);
      tris += Math.floor(f.buffers.indices.length / 3);
    }
  }
  return { solids: groups.length, tris, ids };
}

async function main(): Promise<void> {
  const extensionPath = process.cwd();
  const oc = await getOcct(extensionPath);
  const fixtures = ["examples/STP/boeing_part.stp", "examples/STP/rear.stp"];
  const results: Record<string, unknown> = {};

  for (const fixture of fixtures) {
    const memPath = "/pg.stp";
    const cleanup: Array<{ delete(): void }> = [];
    const rssStartMb = Math.round(process.memoryUsage().rss / 1e6);
    try {
      const bytes = fs.readFileSync(path.join(extensionPath, fixture));
      oc.FS.writeFile(memPath, bytes);

      // Single-pass baseline (read + standard)
      const tParse0 = performance.now();
      const shape = readShape(oc, memPath, "step", cleanup);
      const parseMs = Math.round((performance.now() - tParse0) * 100) / 100;

      const tDraft0 = performance.now();
      const draftGroups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS.draft);
      const draftMs = Math.round((performance.now() - tDraft0) * 100) / 100;
      const draftSum = summarize(draftGroups);
      const rssAfterDraftMb = Math.round(process.memoryUsage().rss / 1e6);

      const tStdAfter0 = performance.now();
      const stdAfterGroups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS.standard);
      const stdAfterMs = Math.round((performance.now() - tStdAfter0) * 100) / 100;
      const stdAfterSum = summarize(stdAfterGroups);
      const rssAfterStdMb = Math.round(process.memoryUsage().rss / 1e6);

      // Fresh read for clean single-pass standard comparison
      const cleanup2: Array<{ delete(): void }> = [];
      let freshStdSum: { solids: number; tris: number; ids: string[] } | null = null;
      let freshStdMs = 0;
      try {
        const shape2 = readShape(oc, memPath, "step", cleanup2);
        const tFresh0 = performance.now();
        const freshGroups = tessellateByGroup(oc, shape2, TESSELLATION_PRESETS.standard);
        freshStdMs = Math.round((performance.now() - tFresh0) * 100) / 100;
        freshStdSum = summarize(freshGroups);
      } finally {
        for (let i = cleanup2.length - 1; i >= 0; i--) {
          try { cleanup2[i].delete(); } catch { /* ignore */ }
        }
      }

      const idsIdentical = JSON.stringify(stdAfterSum.ids) === JSON.stringify(freshStdSum?.ids);
      const trisIdentical = stdAfterSum.tris === freshStdSum?.tris;
      const ttffSingle = parseMs + freshStdMs;
      const ttffDraft = parseMs + draftMs;
      const parseSharePct = Math.round((parseMs / Math.max(0.01, ttffSingle)) * 10000) / 100;

      results[fixture] = {
        fileMb: Math.round((bytes.byteLength / 1e6) * 100) / 100,
        parseMs,
        draftMs,
        stdAfterDraftMs: stdAfterMs,
        freshStdMs,
        parseShareOfTotalPct: parseSharePct,
        ttffSingleMs: Math.round(ttffSingle * 100) / 100,
        ttffDraftMs: Math.round(ttffDraft * 100) / 100,
        ttffSpeedup: Math.round((ttffSingle / Math.max(0.01, ttffDraft)) * 100) / 100,
        solids: freshStdSum?.solids,
        draftTris: draftSum.tris,
        stdAfterDraftTris: stdAfterSum.tris,
        freshStdTris: freshStdSum?.tris,
        idsIdentical,
        trisIdentical,
        rssStartMb,
        rssAfterDraftMb,
        rssAfterStdMb,
        rssGrowthPct: Math.round(((rssAfterStdMb - rssStartMb) / Math.max(1, rssStartMb)) * 10000) / 100,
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

  console.log(JSON.stringify({ versions: kernelVersions(), fixtures: results }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
