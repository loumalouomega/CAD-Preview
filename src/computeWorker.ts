/** Thread entry of `computePool.ts`, bundled as `dist/compute-worker.js`. */
import { parentPort } from "worker_threads";
import { runComputeJob, type ComputeJob, type ComputeReply } from "./computeJobs";

parentPort?.on("message", ({ id, job }: { id: number; job: ComputeJob }) => {
  let reply: ComputeReply;
  try {
    reply = { id, result: runComputeJob(job) };
  } catch {
    reply = { id };
  }
  parentPort!.postMessage(reply);
});
