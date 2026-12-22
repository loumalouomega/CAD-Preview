/**
 * Extra kernel processes ("lanes") for work made of independent kernel calls: a
 * batch export's files, a refinement sweep's sizes. The caller's own pipeline is
 * always the first lane; the others are separate `createKernelClient` instances
 * that live only for one run. Every client still runs one job at a time.
 *
 * A lane costs about a second to start and several hundred MB, so one is opened
 * only while the work still waiting is clearly worth more than that
 * (`laneRunner.ts`), and never more than CPU cores and free memory allow (`laneLimit`). A lane that dies or
 * hits its memory limit hands its call to the caller's own pipeline, which then
 * gives the answer a run without lanes would have given.
 */
import * as fs from "fs";
import * as os from "os";
import { createKernelClient, KernelMemoryLimitError, type JobOptions } from "./kernelClient";
import type { KernelLanes } from "./laneRunner";
import type { Pipeline } from "./mcpTools";

export const MAX_LANES = 4;
/** Free memory set aside per lane: a kernel process idles at 0.5-1.3 GB and grows with the model. */
const LANE_MEMORY_MB = 2048;

/** How many lanes to allow. `setting`: 0 = automatic, 1 = off, else an upper limit. */
export function laneLimit(q: { items: number; setting: number; cores: number; availableMb: number }): number {
  const wanted = Number.isInteger(q.setting) && q.setting >= 1 ? Math.min(q.setting, MAX_LANES) : MAX_LANES;
  return Math.max(1, Math.min(wanted, q.items, q.cores - 1, Math.floor(q.availableMb / LANE_MEMORY_MB)));
}

/** Memory a new process could use, in MB. `os.freemem()` ignores reclaimable cache on Linux. */
function availableMemoryMb(): number {
  if (process.platform === "linux") {
    try {
      const m = /^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync("/proc/meminfo", "utf8"));
      if (m) return Number(m[1]) / 1024;
    } catch {
      // Fall through to the portable figure.
    }
  }
  return os.freemem() / (1024 * 1024);
}

/** The process was lost under the call, as opposed to the call itself failing. */
function laneLost(err: unknown): boolean {
  return err instanceof KernelMemoryLimitError || (err instanceof Error && /^kernel worker exited unexpectedly/.test(err.message));
}

export function createKernelLanes(options: {
  extensionPath: string;
  /** The caller's own pipeline: takes over a call whose lane was lost. */
  main: Pipeline;
  setting: () => number;
  memoryLimitMb?: number;
  /** Cancellation and timeout of the current run; read when a lane opens. */
  jobOptions: () => JobOptions | undefined;
}): KernelLanes {
  return {
    limit: (items) =>
      laneLimit({ items, setting: options.setting(), cores: os.availableParallelism?.() ?? os.cpus().length, availableMb: availableMemoryMb() }),
    open(lanes) {
      const client = createKernelClient(options.extensionPath, {
        memoryLimitMb: options.memoryLimitMb ? Math.floor(options.memoryLimitMb / lanes) : 0,
        // The lanes already use the cores; compute threads on top would only compete.
        env: { CAD_PREVIEW_THREADS: "1" },
      });
      const scoped = client.withJob(options.jobOptions() ?? {});
      const pipeline = new Proxy(scoped, {
        get(target, key, receiver) {
          const fn = Reflect.get(target, key, receiver);
          if (typeof fn !== "function") return fn;
          return async (...args: unknown[]) => {
            try {
              return await fn(...args);
            } catch (err) {
              if (!laneLost(err)) throw err;
              return (options.main as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[key](...args);
            }
          };
        },
      });
      return { pipeline, close: () => client.dispose() };
    },
  };
}
