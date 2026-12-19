/**
 * Kinematic-pose 20-pose sweep cost on the largest committed assembly fixture
 * (roadmap 6.2 "Kinematic mates, named poses and pose-swept clearance",
 * remaining timing item): `examples/STP/rear.stp` (5.6 MB, REAR_LEFT_QUARTER_ASM).
 *
 * Copies the fixture to a temp dir, splits its solids into two Parts (one
 * moving solid + the rest of the assembly) and runs `check_pose_sweep` for
 * 20 evenly spaced translation poses through the real kernel worker. Records
 * load time, sweep wall time, elapsedMs, pose/pair counts and whether every
 * pose was complete. Exits non-zero if the sweep fails, returns partial poses
 * or exceeds the kernel watchdog budget (5 minutes).
 *
 * Run: npm run probe -- scripts/probe/examples/kinematic-pose-sweep-large.ts --run [--steps 20]
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createKernelClient } from "../../../src/kernelClient";
import { checkPoseSweepTool, loadModel, setPart, type ToolContext } from "../../../src/mcpTools";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const ext = process.cwd();
  const stepsArg = process.argv.indexOf("--steps");
  const steps = stepsArg >= 0 && process.argv[stepsArg + 1] ? Number(process.argv[stepsArg + 1]) : 20;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-pose-large-"));
  try {
    const model = path.join(dir, "rear.stp");
    fs.copyFileSync(path.join(ext, "examples", "STP", "rear.stp"), model);
    const ctx: ToolContext = { extensionPath: ext, pipeline: createKernelClient(ext) };
    const tLoad = Date.now();
    const loaded = await loadModel(ctx, { path: model });
    const loadMs = Date.now() - tLoad;
    const ids = loaded.solids.map((s) => s.id);
    if (ids.length < 2) throw new Error(`rear.stp yielded ${ids.length} solid(s); need at least 2 to pose-sweep`);
    const movingId = ids[ids.length - 1];
    const fixedIds = ids.slice(0, -1);
    await setPart({ path: model, name: "FixedAssembly", volumes: fixedIds });
    await setPart({ path: model, name: "MovingSolid", volumes: [movingId] });

    const tSweep = Date.now();
    const sweep = await checkPoseSweepTool(ctx, {
      path: model,
      movingPart: "MovingSolid",
      translate: { from: [0, 0, 0], to: [0, 0, 50] },
      steps,
      parts: ["FixedAssembly", "MovingSolid"],
    });
    const sweepWallMs = Date.now() - tSweep;
    const partial = sweep.poses?.some((p) => p.partial) ?? true;
    const report = {
      fixture: "examples/STP/rear.stp",
      steps,
      solids: ids.length,
      movingSolid: movingId,
      loadMs,
      sweepWallMs,
      elapsedMs: sweep.elapsedMs,
      poseCount: sweep.poseCount,
      pairCountPerPose: sweep.poses?.[0]?.pairs.length ?? null,
      partial,
      firstCollision: sweep.firstCollision,
      warnings: sweep.warnings,
      watchdogBudgetMs: 5 * 60 * 1000,
    };
    console.error(JSON.stringify(report, null, 1));
    if (!sweep.supported) throw new Error(`pose sweep unsupported: ${sweep.warnings.join(" ")}`);
    if (sweep.poseCount !== steps || sweep.poses?.length !== steps) throw new Error(`expected ${steps} poses, got ${sweep.poseCount}`);
    if (partial) throw new Error("one or more poses were partial (unchecked pairs)");
    if ((sweep.elapsedMs ?? Infinity) >= report.watchdogBudgetMs) {
      throw new Error(`20-pose sweep took ${sweep.elapsedMs} ms, not below the 5-minute kernel watchdog`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
