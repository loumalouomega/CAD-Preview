/**
 * Spreads independent pieces of kernel work over "lanes" (`kernelLanes.ts` opens
 * the real processes). Pure and Node-free: `meshSweep.ts` is also in the webview.
 */
import type { Pipeline } from "./mcpTools";

/** Estimated work still waiting (ms) from which another lane pays for its start. */
const OPEN_LANE_MS = 2500;
/** The first item also loads the kernels: its first seconds say nothing about the others. */
const WARM_UP_MS = 1250;
const CHECK_MS = 250;

export interface Lane {
  pipeline: Pipeline;
  close(): void;
}

export interface KernelLanes {
  /** The most lanes (the caller's own included) to use for `items` pieces of work. */
  limit(items: number): number;
  open(lanes: number): Lane;
}

/**
 * Runs `run(i, pipeline)` for `i` in `0..count`, starting in index order, on the
 * caller's pipeline and as many extra lanes as pay off. `run` handles its own
 * errors; if it throws, no further item starts and the error is rethrown once
 * the running items are done. `isCancelled` stops new items from starting.
 */
export async function runInLanes(
  count: number,
  main: Pipeline,
  lanes: KernelLanes | undefined,
  run: (index: number, pipeline: Pipeline) => Promise<void>,
  isCancelled: () => boolean = () => false
): Promise<void> {
  const max = lanes && count > 1 ? lanes.limit(count) : 1;
  const opened: Lane[] = [];
  const loops: Promise<void>[] = [];
  const started = Date.now();
  let next = 0;
  let done = 0;
  let failure: { error: unknown } | undefined;
  const loop = async (pipeline: Pipeline): Promise<void> => {
    while (next < count && !failure && !isCancelled()) {
      const i = next++;
      try {
        await run(i, pipeline);
      } catch (error) {
        failure ??= { error };
      }
      done++;
    }
  };
  const openIfWorthIt = (): void => {
    const waiting = count - next;
    const elapsed = Date.now() - started;
    if (elapsed < (done === 0 ? 1.4 : 1) * WARM_UP_MS) return;
    // Nothing finished yet: the first item is clearly longer than a warm-up, so take it at face value.
    const perItem = done === 0 ? elapsed : ((elapsed - WARM_UP_MS) * (1 + opened.length)) / done;
    if (1 + opened.length >= max || waiting === 0 || failure || isCancelled() || perItem * waiting < OPEN_LANE_MS) return;
    const lane = lanes!.open(max);
    opened.push(lane);
    loops.push(loop(lane.pipeline));
  };
  const timer = max > 1 ? setInterval(openIfWorthIt, CHECK_MS) : undefined;
  try {
    await loop(main);
    clearInterval(timer);
    await Promise.all(loops);
  } finally {
    clearInterval(timer);
    for (const lane of opened) lane.close();
  }
  if (failure) throw failure.error;
}
