import { describe, it, expect, vi } from "vitest";
import type { KernelLanes } from "./laneRunner";
import type { Pipeline } from "./mcpTools";
import { sweepTsv, sweepOutputName, runMeshSweep, parseSweepSizes, validateSweepSizes, MAX_SWEEP_RUNS, type MeshSweepRun } from "./meshSweep";
import { DEFAULT_MESH_OPTIONS, type MeshOptions } from "./meshOptions";

const okRow: MeshSweepRun = {
  size: 2,
  status: "ok",
  nodeCount: 421,
  elementCount: 1893,
  elapsedMs: 3217,
  engineUsed: "gmsh",
  quality: { min: 0.043, mean: 0.71, histogram: [1, 2, 3] },
  outputPaths: ["/tmp/bull-size-2.msh"],
  error: null,
};

const errRow: MeshSweepRun = {
  size: 0.25,
  status: "error",
  nodeCount: null,
  elementCount: null,
  elapsedMs: null,
  engineUsed: null,
  quality: null,
  outputPaths: [],
  error: "Gmsh crashed while meshing (boom).",
};

/** Never called: the kernel work in these tests is a stub. */
const pipeline = {} as Pipeline;

describe("sweepTsv", () => {
  it("emits a header plus one tab-separated line per run", () => {
    const lines = sweepTsv([okRow, errRow]).split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      "size_mm\tstatus\tnodes\telements\telapsed_ms\tengine\tquality_min\tquality_mean\toutputs\terror"
    );
    expect(lines[1]).toBe("2\tok\t421\t1893\t3217\tgmsh\t0.043\t0.71\t/tmp/bull-size-2.msh\t");
    expect(lines[2]).toBe("0.25\terror\t\t\t\t\t\t\t\tGmsh crashed while meshing (boom).");
  });

  it("rounds display numbers to 4 decimals without touching the row", () => {
    const lines = sweepTsv([{ ...okRow, size: 1 / 3, quality: { min: 0.123456, mean: 0.987654, histogram: [] } }]).split(
      "\n"
    );
    expect(lines[1].startsWith("0.3333\t")).toBe(true);
    expect(lines[1]).toContain("\t0.1235\t0.9877\t");
    expect(okRow.size).toBe(2);
  });

  it("joins multiple outputs with semicolons", () => {
    const lines = sweepTsv([{ ...okRow, outputPaths: ["/tmp/a.msh", "/tmp/a.msh.xao"] }]).split("\n");
    expect(lines[1]).toContain("/tmp/a.msh;/tmp/a.msh.xao\t");
  });
});

describe("sweepOutputName", () => {
  it("encodes the stem, size, and extension with no directory", () => {
    expect(sweepOutputName("bull", 2, "msh")).toBe("bull-size-2.msh");
    expect(sweepOutputName("bull.stp", 0.5, "msh")).toBe("bull.stp-size-0.5.msh");
  });
});

describe("runMeshSweep (shared by compare_mesh_refinement and the FE Mesh panel)", () => {
  it("refuses an octree-mesh sweep up front too", async () => {
    const generate = vi.fn();
    await expect(runMeshSweep([4, 2], { ...DEFAULT_MESH_OPTIONS, engine: "octreemesh" }, generate, { warnings: [], pipeline })).rejects.toThrow(/octreeMeshMaxSize/);
    expect(generate).not.toHaveBeenCalled();
  });

  it("refuses an octree sweep up front — the sizes it varies are ignored by that engine", async () => {
    const generate = vi.fn();
    await expect(runMeshSweep([4, 2], { ...DEFAULT_MESH_OPTIONS, engine: "octree" }, generate, { warnings: [], pipeline })).rejects.toThrow(/octreeMaxLevel/);
    expect(generate).not.toHaveBeenCalled();
  });

  const fakeResult = (o: MeshOptions) => ({
    nodeCount: Math.round(100 / o.sizeMax),
    elementCount: Math.round(400 / o.sizeMax),
    engineUsed: "gmsh" as const,
    quality: { min: 0.3, mean: 0.7, histogram: [] },
    warnings: [`w${o.sizeMax}`],
  });

  it("meshes each size uniformly over the same base options, in order", async () => {
    const seen: MeshOptions[] = [];
    const warnings: string[] = [];
    const { runs, cancelled } = await runMeshSweep([4, 2], { ...DEFAULT_MESH_OPTIONS, dimension: 2 }, async (o) => {
      seen.push(o);
      return fakeResult(o);
    }, { warnings, pipeline });
    expect(seen.map((o) => [o.sizeMin, o.sizeMax, o.dimension])).toEqual([[4, 4, 2], [2, 2, 2]]);
    expect(runs.map((r) => [r.size, r.status, r.nodeCount, r.elementCount])).toEqual([[4, "ok", 25, 100], [2, "ok", 50, 200]]);
    expect(warnings).toEqual(["w4", "w2"]);
    // The control for every cancellation case below: an un-cancelled sweep is
    // never flagged, so the new field cannot quietly become always-true.
    expect(cancelled).toBe(false);
  });

  it("turns a failed generate or output write into a row, never a thrown sweep", async () => {
    const { runs, cancelled } = await runMeshSweep(
      [3, 2, 1],
      DEFAULT_MESH_OPTIONS,
      async (o) => {
        if (o.sizeMax === 2) throw new Error("PLC Error");
        return fakeResult(o);
      },
      {
        warnings: [],
        pipeline,
        writeOutputs: async (size) => {
          if (size === 1) throw new Error("disk full");
          return [`/out-${size}.msh`];
        },
      }
    );
    expect(runs.map((r) => [r.status, r.error, r.outputPaths])).toEqual([
      ["ok", null, ["/out-3.msh"]],
      ["error", "PLC Error", []],
      ["error", "disk full", []],
    ]);
    // A genuine failure is NOT a cancellation: the loop still ran every size.
    expect(cancelled).toBe(false);
  });

  // ── Cancellation (roadmap "Cancel a mesh refinement sweep mid-run") ─────
  describe("cancellation", () => {
    it("stops before the first run when already cancelled — no generate call at all", async () => {
      const generate = vi.fn(async (o: MeshOptions) => fakeResult(o));
      const { runs, cancelled } = await runMeshSweep([4, 2, 1], DEFAULT_MESH_OPTIONS, generate, {
        warnings: [],
        pipeline,
        isCancelled: () => true,
      });
      expect(generate).not.toHaveBeenCalled();
      expect(runs).toEqual([]);
      expect(cancelled).toBe(true);
    });

    it("returns exactly the completed rows when cancelled after a run — the loop never starts the next one", async () => {
      // Cancels once the first run has been recorded, i.e. the click lands
      // between runs — the roadmap's "cancelling after the first run returns
      // exactly one row".
      let done = 0;
      const generate = vi.fn(async (o: MeshOptions) => {
        done++;
        return fakeResult(o);
      });
      const { runs, cancelled } = await runMeshSweep([4, 2, 1], DEFAULT_MESH_OPTIONS, generate, {
        warnings: [],
        pipeline,
        isCancelled: () => done >= 1,
      });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(runs.map((r) => [r.size, r.status])).toEqual([[4, "ok"]]);
      expect(cancelled).toBe(true);
    });

    it("gives a run interrupted MID-generate no row, and stops instead of erroring", async () => {
      // The kernel call is killed by the cancel, so it rejects. That rejection
      // must NOT become an `status: "error"` row reading as a meshing failure,
      // and the remaining sizes must not be attempted.
      let aborted = false;
      const generate = vi.fn(async (o: MeshOptions) => {
        if (o.sizeMax === 2) {
          aborted = true;
          throw new Error('kernel-worker: "generateMesh" was cancelled');
        }
        return fakeResult(o);
      });
      const { runs, cancelled } = await runMeshSweep([4, 2, 1], DEFAULT_MESH_OPTIONS, generate, {
        warnings: [],
        pipeline,
        isCancelled: () => aborted,
      });
      expect(generate).toHaveBeenCalledTimes(2);
      expect(runs.map((r) => [r.size, r.status])).toEqual([[4, "ok"]]);
      expect(cancelled).toBe(true);
    });

    it("keeps a genuine failure as an error row and carries on when not cancelled", async () => {
      // The discriminator: the SAME rejection, with no cancel pending, is still
      // an error row and does not stop the sweep.
      const { runs, cancelled } = await runMeshSweep(
        [4, 2, 1],
        DEFAULT_MESH_OPTIONS,
        async (o) => {
          if (o.sizeMax === 2) throw new Error("PLC Error");
          return fakeResult(o);
        },
        { warnings: [], pipeline, isCancelled: () => false }
      );
      expect(runs.map((r) => r.status)).toEqual(["ok", "error", "ok"]);
      expect(cancelled).toBe(false);
    });
  });
});

describe("parseSweepSizes / validateSweepSizes", () => {
  it("accepts commas, spaces and semicolons", () => {
    expect(parseSweepSizes(" 4, 2 1;0.5 ")).toEqual([4, 2, 1, 0.5]);
  });
  it("refuses empty, non-numeric, non-positive and over-cap input", () => {
    expect(() => parseSweepSizes("  ")).toThrow(/Enter one or more/);
    expect(() => parseSweepSizes("4, x")).toThrow(/"x" is not a number/);
    expect(() => parseSweepSizes("4, 0")).toThrow(/finite positive/);
    expect(() => validateSweepSizes(Array.from({ length: MAX_SWEEP_RUNS + 1 }, () => 1))).toThrow(/capped at/);
  });
});

describe("runMeshSweep over lanes", () => {
  const lanes: KernelLanes = { limit: () => 2, open: () => ({ pipeline, close: () => {} }) };
  /** Size 5 takes 6 s, the others 1 s, on two lanes: 5 finishes last. */
  const generate = async (o: MeshOptions) => {
    await new Promise((r) => setTimeout(r, o.sizeMax === 5 ? 6000 : 1000));
    return { nodeCount: o.sizeMax, elementCount: 1, engineUsed: "gmsh" as const, quality: null, warnings: [`w${o.sizeMax}`] };
  };
  const sweep = async (cancelAt?: number) => {
    vi.useFakeTimers();
    try {
      let cancelled = false;
      if (cancelAt) setTimeout(() => (cancelled = true), cancelAt);
      const warnings: string[] = [];
      const finished: number[] = [];
      const p = runMeshSweep([5, 4, 3, 2], DEFAULT_MESH_OPTIONS, async (o) => {
        const r = await generate(o);
        if (cancelled) throw new Error("cancelled");
        return r;
      }, { warnings, pipeline, lanes, isCancelled: () => cancelled, onRunDone: (_i, run) => finished.push(run.size) });
      await vi.runAllTimersAsync();
      return { ...(await p), warnings, finished };
    } finally {
      vi.useRealTimers();
    }
  };

  it("keeps rows and warnings in size order when a coarse size finishes last", async () => {
    const r = await sweep();
    expect(r.finished).toEqual([4, 3, 2, 5]);
    expect(r.runs.map((x) => x.size)).toEqual([5, 4, 3, 2]);
    expect(r.warnings).toEqual(["w5", "w4", "w3", "w2"]);
    expect(r.cancelled).toBe(false);
  });

  it("a cancel keeps the finished sizes, even when an earlier size was still running", async () => {
    const r = await sweep(4200);
    expect(r.runs.map((x) => x.size)).toEqual([4, 3]);
    expect(r.cancelled).toBe(true);
  });
});
