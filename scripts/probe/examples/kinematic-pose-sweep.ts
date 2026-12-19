/** Kinematic poses / pose-swept clearance probe (roadmap 6.2): live check of
 * temporary pose ops on the interference tools + 20-pose sweep cost on a
 * small assembly. Run: npm run probe -- scripts/probe/examples/kinematic-pose-sweep.ts --run */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createKernelClient } from "../../../src/kernelClient";
import { checkInterferenceAllTool, checkInterferenceTool, checkPoseSweepTool, applyEditOps, setPart, type ToolContext } from "../../../src/mcpTools";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const ext = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-pose-probe-"));
  try {
    const model = path.join(dir, "pose.stp");
    fs.copyFileSync(path.join(ext, "examples/STP/block.stp"), model);
    const ctx: ToolContext = { extensionPath: ext, pipeline: createKernelClient(ext) };
    // Two 4x4x4 boxes overlapping by 4x4x2 at the base pose.
    await applyEditOps(ctx, {
      path: model,
      ops: [
        { op: "addBox", center: [0, 0, 0], size: [4, 4, 4] },
        { op: "addBox", center: [0, 0, 2], size: [4, 4, 4] },
      ],
    });
    // Identify the two added solids by inspecting the inventory.
    const { loadModel } = await import("../../../src/mcpTools");
    const loaded = await loadModel(ctx, { path: model });
    const ids = loaded.solids.map((s) => s.id);
    // block.stp is solid-0; the two added boxes are the last two solids.
    const movingId = ids[ids.length - 1];
    const fixedId = ids[ids.length - 2];
    await setPart({ path: model, name: "Fixed", volumes: [fixedId] });
    await setPart({ path: model, name: "Moving", volumes: [movingId] });

    const base = await checkInterferenceAllTool(ctx, { path: model, parts: ["Fixed", "Moving"] });
    const posed = await checkInterferenceAllTool(ctx, {
      path: model,
      parts: ["Fixed", "Moving"],
      pose: { Moving: { translate: [0, 0, 20] } },
    });
    const single = await checkInterferenceTool(ctx, {
      path: model,
      partA: "Fixed",
      partB: "Moving",
      pose: { Moving: { translate: [0, 0, 20] } },
    });
    const t0 = Date.now();
    const sweep = await checkPoseSweepTool(ctx, {
      path: model,
      movingPart: "Moving",
      translate: { from: [0, 0, 0], to: [0, 0, 30] },
      steps: 20,
    });
    const sweepMs = Date.now() - t0;
    const rotation = await checkPoseSweepTool(ctx, {
      path: model,
      movingPart: "Moving",
      rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], fromDeg: 0, toDeg: 90 },
      steps: 3,
    });
    console.error(JSON.stringify({
      baseOverlap: base.pairs?.[0]?.overlapVolume,
      posedOverlap: posed.pairs?.[0]?.overlapVolume,
      singlePosedOverlap: single.overlapVolume,
      sweep: {
        poseCount: sweep.poseCount,
        firstCollision: sweep.firstCollision,
        overlapCounts: sweep.poses?.map((p) => p.pairs[0]?.overlapVolume ?? null),
        elapsedMs: sweep.elapsedMs,
        measuredMs: sweepMs,
      },
      rotation: {
        poseCount: rotation.poseCount,
        overlaps: rotation.poses?.map((p) => p.pairs[0]?.hasOverlap),
        firstCollision: rotation.firstCollision,
      },
    }, null, 1));
    if (!(base.pairs?.[0]?.overlapVolume && base.pairs[0].overlapVolume > 10)) throw new Error("base overlap missing");
    if (posed.pairs?.[0]?.hasOverlap || single.hasOverlap) throw new Error("pose did not clear overlap");
    if (!sweep.firstCollision || sweep.poseCount !== 20) throw new Error("sweep missing firstCollision/20 poses");
    if (sweep.firstCollision.index !== 0) throw new Error(`expected first collision at pose 0, got ${sweep.firstCollision.index}`);
    if (rotation.poseCount !== 3) throw new Error("rotation sweep wrong pose count");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
