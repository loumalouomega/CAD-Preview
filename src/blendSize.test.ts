import { describe, expect, it } from "vitest";
import { answerBlendSize } from "./blendSizeRequest";
import { roundDown, searchBlendSize, takeBlendSize, type BlendOp } from "./blendSize";

const fillet = (more: object = {}): BlendOp => ({ op: "fillet", edges: ["edge-1"], radius: 12, ...more }) as BlendOp;
const limits = (by: Record<string, number>) => async (op: BlendOp): Promise<boolean> =>
  op.edges.every((e) => (op.op === "fillet" ? op.radius : op.distance) < by[e]!);

describe("searchBlendSize", () => {
  it("offers a size just under the limit, and names the edge that sets it", async () => {
    const r = await searchBlendSize(fillet({ edges: ["edge-1", "edge-2"] }), limits({ "edge-1": 10, "edge-2": 40 }), () => true);
    expect(r.size).toBeLessThan(10);
    expect(r.size).toBeGreaterThan(9.9);
    expect(r.failingEdges).toEqual(["edge-1"]);
    expect(r.stopped).toBeUndefined();
  });

  it("names no edge when they only fail together", async () => {
    const r = await searchBlendSize(fillet({ edges: ["edge-1", "edge-2"] }), async (op) => op.edges.length === 1 || (op as { radius: number }).radius < 5, () => true);
    expect(r.failingEdges).toEqual([]);
    expect(r.size).toBeGreaterThan(4.9);
  });

  it("offers only sizes that were tried, and none when nothing worked", async () => {
    const tried: number[] = [];
    const r = await searchBlendSize(fillet(), async (op) => { tried.push((op as { radius: number }).radius); return tried[tried.length - 1]! < 0.7; }, () => true);
    expect(tried).toContain(r.size);
    expect((await searchBlendSize(fillet(), async () => false, () => true)).size).toBeUndefined();
  });

  it("stops when the time is up and says so", async () => {
    let left = 2;
    const r = await searchBlendSize(fillet(), limits({ "edge-1": 10 }), () => left-- > 0);
    expect(r).toMatchObject({ trials: 2, stopped: true });
  });
});

describe("takeBlendSize", () => {
  it("replaces a formula and keeps the proportion of a second size", async () => {
    const op = fillet({ radius2: 6, exprs: { radius: "R", radius2: "R/2" } });
    const r = await searchBlendSize(op, limits({ "edge-1": 10 }), () => true);
    expect(r.size2).toBeCloseTo(r.size! / 2, 1);
    expect(takeBlendSize(op, r)).toEqual({ op: "fillet", edges: ["edge-1"], radius: r.size, radius2: r.size2 });
  });
  it("rounds down", () => expect([9.999, 0.12345, 1234].map(roundDown)).toEqual([9.99, 0.123, 1230]));
});

describe("answerBlendSize", () => {
  it("counts from the unbaked part of the history, and answers also when the search fails", async () => {
    const posted: unknown[] = [], ops = [fillet()];
    const deps = { tailOps: () => ops, bakedThrough: 3, post: (m: unknown) => void posted.push(m) };
    await answerBlendSize({ requestId: "a", index: 3 }, { ...deps, find: async (given, index) => ({ size: given === ops && index === 0 ? 9 : 0, failingEdges: [], trials: 1 }) });
    await answerBlendSize({ requestId: "b", index: 3 }, { ...deps, find: async () => { throw new Error("x"); } });
    expect(posted).toEqual([{ type: "blendSizeResult", requestId: "a", found: { size: 9, failingEdges: [], trials: 1 } }, { type: "blendSizeResult", requestId: "b" }]);
  });
});
