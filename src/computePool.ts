/**
 * A small `worker_threads` pool for the pure drawing calculations. Threads live
 * inside the kernel worker process, so killing that process (cancel, watchdog)
 * ends them too. Each thread loads its own `cad-core` instance; nothing else is
 * shared but the input arrays (`shareArray`).
 *
 * A job is a pure function of its input (`computeJobs.ts`), and the pool only
 * ever saves time: with no worker bundle, one core, `CAD_PREVIEW_THREADS=1`, too
 * little work, or a worker that fails for ANY reason, the job runs in the caller
 * instead. An ordinary error is therefore thrown by the caller's own run, in job
 * order, exactly as the sequential code throws it.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Worker } from "worker_threads";
import { runComputeJob, type ComputeJob, type ComputeReply, type ComputeResult } from "./computeJobs";

export const MAX_COMPUTE_THREADS = 4;
/** An unused pool gives its threads (and their WASM heaps) back after this long. */
const IDLE_CLOSE_MS = 30_000;

/** How many threads a pool may use; 1 means "stay on the calling thread". */
export function computeThreadCount(env: NodeJS.ProcessEnv = process.env, cores = os.availableParallelism?.() ?? os.cpus().length): number {
  const wanted = Number(env.CAD_PREVIEW_THREADS);
  if (Number.isInteger(wanted) && wanted >= 1) return Math.min(wanted, MAX_COMPUTE_THREADS);
  return Math.max(1, Math.min(MAX_COMPUTE_THREADS, cores - 1));
}

/** Whether a large enough set of jobs would actually leave the calling thread. */
export function computePoolAvailable(): boolean {
  return computeThreadCount() > 1 && fs.existsSync(workerPath);
}

/** `values` on shared memory, so every thread reads one copy. */
export function shareArray<T extends Float32Array | Uint32Array>(values: T): T {
  if (typeof SharedArrayBuffer === "undefined" || values.buffer instanceof SharedArrayBuffer) return values;
  const Ctor = values.constructor as new (buffer: SharedArrayBuffer) => T;
  const shared = new Ctor(new SharedArrayBuffer(values.byteLength));
  shared.set(values);
  return shared;
}

let workers: Worker[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let running = 0;
let workerPath = path.join(__dirname, "compute-worker.js");

/** Ends every thread. The next large job starts new ones. */
export async function closeComputePool(): Promise<void> {
  clearTimeout(idleTimer);
  const old = workers;
  workers = [];
  await Promise.all(old.map((w) => w.terminate()));
}

/** Test hook: the worker bundle to start, and how many threads are alive. */
export const computePoolForTests = {
  setWorkerPath(p: string): void {
    workerPath = p;
  },
  liveThreads: () => workers.length,
};

function takeWorkers(count: number): Worker[] {
  while (workers.length < count) {
    const w = new Worker(workerPath);
    w.unref();
    const forget = () => {
      workers = workers.filter((x) => x !== w);
    };
    w.on("error", forget);
    w.on("exit", forget);
    workers.push(w);
  }
  return workers.slice(0, count);
}

/** One job on one thread; `undefined` when the thread could not finish it. */
function runOn(worker: Worker, id: number, job: ComputeJob): Promise<ComputeResult | undefined> {
  return new Promise((resolve) => {
    const done = (value: ComputeResult | undefined) => {
      worker.off("message", onMessage);
      worker.off("error", onGone);
      worker.off("exit", onGone);
      resolve(value);
    };
    const onMessage = (reply: ComputeReply) => {
      if (reply.id === id) done(reply.result);
    };
    const onGone = () => done(undefined);
    worker.on("message", onMessage);
    worker.on("error", onGone);
    worker.on("exit", onGone);
    try {
      worker.postMessage({ id, job });
    } catch {
      done(undefined);
    }
  });
}

let nextId = 1;

/**
 * Runs `jobs`, in parallel when `worthIt` and possible, and returns their
 * results in job order. The first failing job (in that order) throws.
 */
export async function runComputeJobs<J extends ComputeJob>(jobs: readonly J[], worthIt: boolean): Promise<ComputeResult<J>[]> {
  const threads = Math.min(computeThreadCount(), jobs.length);
  const results: Array<ComputeResult | undefined> = new Array(jobs.length).fill(undefined);
  if (worthIt && threads > 1 && computePoolAvailable()) {
    clearTimeout(idleTimer);
    running++;
    try {
      const pool = takeWorkers(threads);
      let next = 0;
      await Promise.all(
        pool.map(async (worker) => {
          while (next < jobs.length && workers.includes(worker)) {
            const i = next++;
            worker.ref(); // a pending job keeps the process alive; an idle thread must not
            results[i] = await runOn(worker, nextId++, jobs[i]);
            worker.unref();
          }
        })
      );
    } catch {
      // The pool could not start: everything still missing runs below.
    } finally {
      if (--running === 0) {
        idleTimer = setTimeout(() => void closeComputePool(), IDLE_CLOSE_MS);
        idleTimer.unref?.();
      }
    }
  }
  return jobs.map((job, i) => (results[i] ?? runComputeJob(job)) as ComputeResult<J>);
}
