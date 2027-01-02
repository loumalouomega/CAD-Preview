import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sweepVariablesTool, type Pipeline, type ToolContext } from "./mcpTools";

let dir: string;
let ctx: ToolContext;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sweep-vars-"));
  const model = path.join(dir, "box.stp");
  fs.writeFileSync(model, "STEP");
  fs.writeFileSync(
    model + ".edits.json",
    JSON.stringify({
      version: 1,
      variables: [{ name: "L", expr: "10" }],
      ops: [
        {
          op: "addBox",
          center: [0, 0, 0],
          size: [10, 10, 10],
          exprs: { "size[0]": "L" },
        },
      ],
    }),
  );

  ctx = {
    extensionPath: dir,
    pipeline: {
      computeMassProperties: vi.fn(async (_ext: string, _bytes: Uint8Array, _fmt: string, ops: Array<{ size: [number, number, number] }>) => {
        const len = ops[0]?.size?.[0] ?? 10;
        return { volume: len * 10 * 10, surfaceArea: 6 * len * 10, length: null, centerOfMass: [0, 0, 0], momentsOfInertia: null };
      }),
      loadBRep: vi.fn(async (_ext: string, _bytes: Uint8Array, _fmt: string, ops: Array<{ size: [number, number, number] }>) => {
        const len = ops[0]?.size?.[0] ?? 10;
        return {
          groups: [
            {
              id: "solid-0",
              label: "solid-0",
              faceCount: 6,
              faces: [
                {
                  faceId: "face-0",
                  buffers: {
                    positions: new Float32Array([0, 0, 0, len, 10, 10]),
                    normals: new Float32Array([0, 0, 1, 0, 0, 1]),
                    indices: new Uint32Array([]),
                  },
                },
              ],
            },
          ],
          edges: [],
          points: [],
          tree: { id: "root", label: "STEP", children: [] },
          opOutcomes: [],
          opBuckets: [],
          guideIds: [],
        };
      }),
    } as unknown as Pipeline,
  };
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("sweepVariablesTool", () => {
  it("sweeps a numeric variable read-only and returns monotonic volumes and TSV/CSV", async () => {
    const model = path.join(dir, "box.stp");
    const sidecarBefore = fs.readFileSync(model + ".edits.json", "utf8");

    const res = await sweepVariablesTool(ctx, {
      path: model,
      axes: [{ name: "L", min: 10, max: 30, steps: 3 }],
      metrics: ["volume", "bbox"],
      format: "csv",
    });

    expect(res.supported).toBe(true);
    expect(res.varNames).toEqual(["L"]);
    expect(res.rows.map((r) => r.error)).toEqual([undefined, undefined, undefined]);
    expect(res.rows.map((r) => r.volume)).toEqual([1000, 2000, 3000]);
    expect(res.rows.map((r) => r.bbox?.x)).toEqual([10, 20, 30]);
    expect(res.table).toBe("L,volume,bbox_x,bbox_y,bbox_z\n10,1000,10,10,10\n20,2000,20,10,10\n30,3000,30,10,10");
    // Read-only invariant: sidecar is untouched byte-for-byte
    expect(fs.readFileSync(model + ".edits.json", "utf8")).toBe(sidecarBefore);
  });

  it("moves the variables computed from the swept one", async () => {
    const model = path.join(dir, "box.stp");
    const sidecar = JSON.parse(fs.readFileSync(model + ".edits.json", "utf8"));
    sidecar.variables = [{ name: "H", expr: "10" }, { name: "L", expr: "2*H" }];
    fs.writeFileSync(model + ".edits.json", JSON.stringify(sidecar));
    const res = await sweepVariablesTool(ctx, { path: model, axes: [{ name: "H", values: [10, 20] }], metrics: ["volume"] });
    expect(res.rows.map((r) => r.volume)).toEqual([2000, 4000]);
  });

  it("refuses unknown variables and grids exceeding 32 points", async () => {
    const model = path.join(dir, "box.stp");
    await expect(
      sweepVariablesTool(ctx, { path: model, axes: [{ name: "NOPE", values: [1, 2] }] }),
    ).rejects.toThrow(/Unknown variable/);
    await expect(
      sweepVariablesTool(ctx, { path: model, axes: [{ name: "L", min: 1, max: 40, steps: 33 }] }),
    ).rejects.toThrow(/32/);
  });
});
