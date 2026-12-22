import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as esbuild from "esbuild";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeComputePool, computePoolForTests, computeThreadCount, runComputeJobs, shareArray } from "./computePool";
import { hiddenLineDrawing, joinHiddenLineSlices } from "./hiddenLineRemoval";
import { runComputeJob, type FitArcsJob, type HiddenLineJob } from "./computeJobs";

let dir = "";
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-preview-pool-"));
  await esbuild.build({ entryPoints: [path.join(__dirname, "computeWorker.ts")], bundle: true, platform: "node", format: "cjs", outfile: path.join(dir, "compute-worker.js"), logLevel: "error" });
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(async () => {
  vi.unstubAllEnvs();
  await closeComputePool();
});

/** The real worker, or `source` as the worker's whole code. */
function useWorker(source?: string): void {
  vi.stubEnv("CAD_PREVIEW_THREADS", "3");
  const file = path.join(dir, source === undefined ? "compute-worker.js" : `fake-${Math.random()}.js`);
  if (source !== undefined) fs.writeFileSync(file, source);
  computePoolForTests.setWorkerPath(file);
}

const arc = (n: number, r: number): FitArcsJob => ({
  kind: "fitArcs",
  chains: [{ closed: false, points: Array.from({ length: n }, (_, i): [number, number] => [r * Math.cos(i / n), r * Math.sin(i / n)]) }],
});
const jobs = [arc(400, 10), arc(5, 2), arc(300, 7), arc(6, 3), arc(200, 5), arc(7, 4)];
const expected = jobs.map((j) => runComputeJob(j));

describe("computeThreadCount", () => {
  it("leaves one core free, caps at 4 and obeys CAD_PREVIEW_THREADS", () => {
    expect([1, 2, 4, 32].map((c) => computeThreadCount({}, c))).toEqual([1, 1, 3, 4]);
    expect(computeThreadCount({ CAD_PREVIEW_THREADS: "1" }, 8)).toBe(1);
    expect(computeThreadCount({ CAD_PREVIEW_THREADS: "64" }, 8)).toBe(4);
    expect(computeThreadCount({ CAD_PREVIEW_THREADS: "x" }, 8)).toBe(4);
  });
});

describe("runComputeJobs", () => {
  it("returns the caller's own results in job order, from threads", async () => {
    useWorker();
    expect(await runComputeJobs(jobs, true)).toEqual(expected);
    expect(computePoolForTests.liveThreads()).toBe(3);
    const both = await Promise.all([runComputeJobs(jobs, true), runComputeJobs([...jobs].reverse(), true)]);
    expect(both).toEqual([expected, [...expected].reverse()]);
  });

  it("starts no thread for small work, one thread or a missing bundle", async () => {
    useWorker();
    expect(await runComputeJobs(jobs, false)).toEqual(expected);
    vi.stubEnv("CAD_PREVIEW_THREADS", "1");
    expect(await runComputeJobs(jobs, true)).toEqual(expected);
    vi.stubEnv("CAD_PREVIEW_THREADS", "3");
    computePoolForTests.setWorkerPath(path.join(dir, "absent.js"));
    expect(await runComputeJobs(jobs, true)).toEqual(expected);
    expect(computePoolForTests.liveThreads()).toBe(0);
  });

  it.each([
    ["crashes on a job", `require("worker_threads").parentPort.on("message", () => { throw new Error("dead"); });`],
    ["exits on a job", `require("worker_threads").parentPort.on("message", () => process.exit(1));`],
    ["cannot start", `throw new Error("no");`],
    ["reports a failed job", `const p = require("worker_threads").parentPort; p.on("message", (m) => p.postMessage({ id: m.id }));`],
  ])("falls back to the caller when a thread %s", async (_label, source) => {
    useWorker(source);
    expect(await runComputeJobs(jobs, true)).toEqual(expected);
  });

  it("throws the first failing job's own error, in job order", async () => {
    useWorker();
    const bad = (chains: unknown): FitArcsJob => ({ kind: "fitArcs", chains: chains as FitArcsJob["chains"] });
    await expect(runComputeJobs([arc(5, 1), bad([{}]), bad(null)], true)).rejects.toThrow(/length/);
  });

  it("closes idle threads", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      useWorker();
      await runComputeJobs(jobs, true);
      expect(computePoolForTests.liveThreads()).toBe(3);
      vi.advanceTimersByTime(31_000);
      expect(computePoolForTests.liveThreads()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("hidden-line slices", () => {
  /** A bumpy closed grid surface: plenty of creases, partly hiding each other. */
  const n = 40;
  const positions = new Float32Array(n * n * 3);
  const indices: number[] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      positions.set([i, j, 4 * Math.sin(i * 1.3) * Math.cos(j * 0.9)], (i * n + j) * 3);
      if (i + 1 < n && j + 1 < n) indices.push(i * n + j, (i + 1) * n + j, (i + 1) * n + j + 1, i * n + j, (i + 1) * n + j + 1, i * n + j + 1);
    }
  const mesh = { positions, indices: new Uint32Array(indices) };
  const basis = { right: [1, 0, 0], up: [0, 0.6, 0.8], forward: [0, -0.8, 0.6] } as HiddenLineJob["basis"];

  it("join to the whole drawing, run in the caller and on threads over shared memory", async () => {
    const whole = hiddenLineDrawing(mesh, basis, {});
    expect(whole.visible.length).toBeGreaterThan(100);
    expect(whole.hidden.length).toBeGreaterThan(100);
    useWorker();
    const shared = { positions: shareArray(positions), indices: shareArray(mesh.indices) };
    expect(shared.positions.buffer).toBeInstanceOf(SharedArrayBuffer);
    for (const parts of [1, 2, 3, 7, 100_000]) {
      if (parts > 100) {
        // More slices than edges: most are empty.
        const some = [0, 1, parts - 1].map((part) => hiddenLineDrawing(mesh, basis, { slice: { part, parts } }));
        expect(some.every((s) => s.featureEdgeCount === whole.featureEdgeCount)).toBe(true);
        continue;
      }
      const slices = Array.from({ length: parts }, (_, part): HiddenLineJob => ({ kind: "hiddenLine", mesh: shared, basis, options: { slice: { part, parts } } }));
      expect(joinHiddenLineSlices(await runComputeJobs(slices, true)), `${parts} slices`).toEqual(whole);
    }
  });
});
