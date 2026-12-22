import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInLanes, type KernelLanes } from "./laneRunner";
import type { Pipeline } from "./mcpTools";

const main = { name: "main" } as unknown as Pipeline;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function fakeLanes(max: number) {
  const state = { opened: 0, closed: 0 };
  const lanes: KernelLanes = {
    limit: () => max,
    open: () => ({ pipeline: { name: `lane-${++state.opened}` } as unknown as Pipeline, close: () => void state.closed++ }),
  };
  return { lanes, state };
}

/** Runs to the end under fake timers. */
async function finish<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  await vi.runAllTimersAsync();
  return p;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("runInLanes", () => {
  it("opens lanes for long work, up to the limit, starts items in order and closes every lane", async () => {
    const { lanes, state } = fakeLanes(3);
    const starts: number[] = [];
    const t0 = Date.now();
    await finish(runInLanes(9, main, lanes, async (i) => { starts.push(i); await wait(3000); }));
    expect(starts).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(state).toEqual({ opened: 2, closed: 2 });
    expect(Date.now() - t0).toBeLessThan(14_000);
  });

  it("stays on the caller's pipeline when the remaining work would not repay a lane", async () => {
    const { lanes, state } = fakeLanes(3);
    await finish(runInLanes(20, main, lanes, () => wait(60)));
    expect(state.opened).toBe(0);
  });

  it("does not take the first item's kernel start-up for the cost of every item", async () => {
    const { lanes, state } = fakeLanes(3);
    await finish(runInLanes(12, main, lanes, (i) => wait(i === 0 ? 1200 : 90)));
    expect(state.opened).toBe(0);
  });

  it("opens nothing for one item, a limit of 1, or no lanes", async () => {
    const { lanes, state } = fakeLanes(1);
    await finish(runInLanes(5, main, lanes, () => wait(5000)));
    const many = fakeLanes(4);
    await finish(runInLanes(1, main, many.lanes, () => wait(50_000)));
    await finish(runInLanes(3, main, undefined, () => wait(5000)));
    expect(state.opened + many.state.opened).toBe(0);
  });

  it("starts nothing more after a cancel, and still closes the lanes", async () => {
    const { lanes, state } = fakeLanes(2);
    let cancelled = false;
    const starts: number[] = [];
    setTimeout(() => (cancelled = true), 4000);
    await finish(runInLanes(10, main, lanes, async (i) => { starts.push(i); await wait(3000); }, () => cancelled));
    expect(starts.length).toBeLessThan(6);
    expect(state.closed).toBe(state.opened);
  });

  it("rethrows a failure of `run` after the running items ended, with every lane closed", async () => {
    const { lanes, state } = fakeLanes(3);
    let ended = 0;
    const p = runInLanes(10, main, lanes, async (i) => {
      await wait(3000);
      ended++;
      if (i === 1) throw new Error("boom");
    });
    await expect(finish(p)).rejects.toThrow("boom");
    expect(ended).toBeLessThan(10);
    expect(state).toEqual({ opened: 2, closed: 2 });
  });
});
