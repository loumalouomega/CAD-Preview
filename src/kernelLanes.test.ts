import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pipeline } from "./mcpTools";

const fake = vi.hoisted(() => ({ calls: [] as unknown[][], result: undefined as unknown, disposed: 0, options: undefined as unknown, job: undefined as unknown }));
vi.mock("./kernelClient", () => {
  class KernelMemoryLimitError extends Error {}
  return {
    KernelMemoryLimitError,
    createKernelClient: (_path: string, options: unknown) => {
      fake.options = options;
      return {
        withJob: (job: unknown) => {
          fake.job = job;
          return {
            loadBRep: async (...args: unknown[]) => {
              fake.calls.push(args);
              if (fake.result instanceof Error) throw fake.result;
              return fake.result;
            },
          };
        },
        dispose: () => void fake.disposed++,
      };
    },
  };
});
const { createKernelLanes, laneLimit } = await import("./kernelLanes");
const { KernelMemoryLimitError } = await import("./kernelClient");

describe("laneLimit", () => {
  const roomy = { items: 10, setting: 0, cores: 16, availableMb: 64_000 };
  it("is capped by the setting, the items, the cores and free memory, and is at least 1", () => {
    expect(laneLimit(roomy)).toBe(4);
    expect(laneLimit({ ...roomy, setting: 2 })).toBe(2);
    expect(laneLimit({ ...roomy, setting: 1 })).toBe(1);
    expect(laneLimit({ ...roomy, setting: 99 })).toBe(4);
    expect(laneLimit({ ...roomy, setting: NaN })).toBe(4);
    expect(laneLimit({ ...roomy, items: 3 })).toBe(3);
    expect(laneLimit({ ...roomy, cores: 4 })).toBe(3);
    expect(laneLimit({ ...roomy, availableMb: 5000 })).toBe(2);
    expect(laneLimit({ ...roomy, cores: 1, availableMb: 100 })).toBe(1);
  });
});

describe("createKernelLanes", () => {
  const mainCalls: unknown[][] = [];
  const main = { loadBRep: async (...a: unknown[]) => (mainCalls.push(a), "from main") } as unknown as Pipeline;
  const signal = new AbortController().signal;
  const lanes = createKernelLanes({ extensionPath: "/ext", main, setting: () => 0, memoryLimitMb: 3000, jobOptions: () => ({ signal }) });
  const load = (p: Pipeline) => (p.loadBRep as unknown as (a: string) => Promise<unknown>)("x");
  beforeEach(() => {
    mainCalls.length = fake.calls.length = fake.disposed = 0;
  });

  it("shares the run's cancellation, splits the memory limit and turns compute threads off", () => {
    lanes.open(3);
    expect(fake.job).toEqual({ signal });
    expect(fake.options).toEqual({ memoryLimitMb: 1000, env: { CAD_PREVIEW_THREADS: "1" } });
  });

  it("reruns a call on the caller's pipeline when its process was lost, and only then", async () => {
    const { pipeline, close } = lanes.open(2);
    fake.result = "from lane";
    expect(await load(pipeline)).toBe("from lane");
    for (const lost of [new Error("kernel worker exited unexpectedly (code=null, signal=SIGKILL)"), new KernelMemoryLimitError("too big")]) {
      fake.result = lost;
      expect(await load(pipeline)).toBe("from main");
    }
    expect(mainCalls).toEqual([["x"], ["x"]]);
    fake.result = new Error("STEP ReadFile failed");
    await expect(load(pipeline)).rejects.toThrow("STEP ReadFile failed");
    expect(mainCalls.length).toBe(2);
    close();
    expect(fake.disposed).toBe(1);
  });
});
