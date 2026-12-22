/**
 * The jobs `computePool.ts` can move to a thread: pure functions of plain data,
 * run by the same code on a thread (`computeWorker.ts`) and in the caller.
 */
import { hiddenLineDrawing, type HiddenLineMesh, type HiddenLineOptions, type HiddenLineResult, type ScreenBasis } from "./hiddenLineRemoval";
import { fitArcsInChains, type ArcChain } from "./dxfArcFit";

export interface HiddenLineJob {
  kind: "hiddenLine";
  mesh: HiddenLineMesh;
  basis: ScreenBasis;
  options: HiddenLineOptions;
}

export interface FitArcsJob {
  kind: "fitArcs";
  chains: ArcChain[];
}

export type ComputeJob = HiddenLineJob | FitArcsJob;
export type ComputeResult<J extends ComputeJob = ComputeJob> = J extends HiddenLineJob ? HiddenLineResult : ArcChain[];
/** `result` is absent when the job threw; the caller then runs it itself. */
export interface ComputeReply {
  id: number;
  result?: ComputeResult;
}

export function runComputeJob(job: ComputeJob): ComputeResult {
  if (job.kind === "hiddenLine") return hiddenLineDrawing(job.mesh, job.basis, job.options);
  return fitArcsInChains(job.chains);
}
