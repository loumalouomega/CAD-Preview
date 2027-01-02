import { describe, expect, it } from "vitest";
import { leaderEnd, nearestOnPolyline, readSymbol, symbolGlyph, symbolLabel, symbolText, type DrawingSymbol } from "./drawingSymbols";

const ys = (symbol: DrawingSymbol, text = ""): number[] => symbolGlyph(symbol, text, 1).lines.flat().map((p) => p[1]);

describe("drawing symbols", () => {
  it("keeps what belongs to a symbol and says why another cannot be one", () => {
    expect(readSymbol("weld", { type: "fillet", side: "arrow", length: " 3x50(100)\n", allAround: true, tail: "135", other: 1 })).toEqual({ type: "fillet", length: "3x50(100)", allAround: true, tail: "135" });
    expect(readSymbol("weld", { type: "v", side: "both", allAround: "yes" })).toEqual({ type: "v", side: "both" });
    expect(readSymbol("finish", { type: "as-is", side: "both", tail: "x" })).toEqual({ type: "as-is" });
    for (const [tool, raw] of [["weld", undefined], ["weld", { type: "machined" }], ["finish", { type: "fillet" }]] as const) {
      expect(readSymbol(tool, raw)).toEqual({ problem: expect.stringContaining("needs a type") });
    }
    expect(readSymbol("weld", { type: "v", side: "left" })).toEqual({ problem: expect.stringContaining("side") });
    expect(symbolText(undefined)).toBe("");
    expect(symbolText("x".repeat(100)).length).toBeLessThanOrEqual(40);
  });

  it("names a symbol in plain words", () => {
    expect(symbolLabel({ type: "fillet", side: "other", length: "3x50(100)", allAround: true, tail: "135" }, "a5")).toBe("Fillet weld a5 3x50(100), other side, all around, 135");
    expect(symbolLabel({ type: "machined" }, "Ra 3.2")).toBe("Machined finish Ra 3.2");
    expect(symbolLabel({ type: "square" }, "")).toBe("Square butt weld");
  });

  it("puts a weld above its line for the arrow side and under the dashed line for the other", () => {
    expect(Math.min(...ys({ type: "fillet" }))).toBeCloseTo(-1.4);
    expect(Math.max(...ys({ type: "fillet" }))).toBeCloseTo(0.6); // the dashed line
    expect(Math.min(...ys({ type: "fillet", side: "other" }))).toBe(0);
    expect(Math.max(...ys({ type: "fillet", side: "other" }))).toBeCloseTo(2);
    const both = ys({ type: "fillet", side: "both" });
    expect([Math.min(...both), Math.max(...both)]).toEqual([-1.4, 1.4]);
    expect(both).not.toContain(0.6); // no dashed line
  });

  it("writes the size left of a weld, the length right of it and the process in the tail", () => {
    const { texts, width } = symbolGlyph({ type: "fillet", length: "3x50(100)", tail: "135" }, "a5", 2);
    expect(texts.map((t) => t.text)).toEqual(["a5", "3x50(100)", "135"]);
    expect(texts[0].x).toBeLessThan(texts[1].x);
    expect(texts[1].x).toBeLessThan(texts[2].x);
    expect(width).toBeGreaterThan(texts[2].x);
    expect(symbolGlyph({ type: "v", side: "both" }, "s8", 2).texts.map((t) => t.text)).toEqual(["s8", "s8"]);
  });

  it("tells the three finish symbols apart: open, closed by a bar, with a circle", () => {
    const count = (type: DrawingSymbol["type"]) => symbolGlyph({ type }, "", 1).lines.length;
    expect([count("basic"), count("machined"), count("as-is")]).toEqual([3, 4, 27]);
    const { lines } = symbolGlyph({ type: "basic" }, "", 1);
    for (const [[x, y], [u, v]] of lines.slice(1)) expect((Math.atan2(y - v, Math.abs(u - x)) * 180) / Math.PI).toBeCloseTo(60);
    // The circle touches both legs without crossing them or the top of the short one.
    const circle = symbolGlyph({ type: "as-is" }, "", 1).lines.slice(3).flat();
    expect(Math.min(...circle.map((p) => p[1]))).toBeCloseTo(-1.4);
  });

  it("stays inside the size it reports, whatever it says", () => {
    const welds: DrawingSymbol[] = (["fillet", "square", "v"] as const).flatMap((type) => (["arrow", "other", "both"] as const).flatMap((side) => [{ type, side }, { type, side, length: "4x20(40)", allAround: true, tail: "111" }]));
    for (const symbol of [...welds, ...(["basic", "machined", "as-is"] as const).map((type) => ({ type }))]) {
      for (const text of ["", "a5", "Ra 3.2"]) {
        const g = symbolGlyph(symbol, text, 2.5);
        for (const [x, y] of g.lines.flat()) {
          expect(x).toBeLessThanOrEqual(g.width + 1e-9);
          expect(y).toBeGreaterThanOrEqual(-g.above - 1e-9);
          expect(y).toBeLessThanOrEqual(g.below + 1e-9);
        }
        for (const t of g.texts) expect([t.y <= g.below + 1e-9, t.y - 2.5 * 0.7 >= -g.above - 1e-9, t.x < g.width]).toEqual([true, true, true]);
      }
    }
  });

  it("ends a leader at its point with an arrowhead or a dot", () => {
    const [arrow] = leaderEnd([0, 0], [10, 0], "arrow", 2);
    expect(arrow[0]).toEqual([0, 0]);
    expect([arrow[1][0], arrow[2][0]]).toEqual([2, 2]);
    expect(leaderEnd([1, 1], [1, 1], "arrow", 2)).toEqual([]);
    for (const [, a] of leaderEnd([3, 4], [10, 0], "dot", 2)) expect(Math.hypot(a[0] - 3, a[1] - 4)).toBeCloseTo(0.4);
  });

  it("finds the nearest point of a polyline, ends included", () => {
    const line = [0, 0, 0, 10, 0, 0, 10, 10, 0];
    expect(nearestOnPolyline(line, [4, 3, 2])).toEqual([4, 0, 0]);
    expect(nearestOnPolyline(line, [14, 20, 0])).toEqual([10, 10, 0]);
    expect(nearestOnPolyline([1, 2, 3], [0, 0, 0])).toEqual([1, 2, 3]);
  });
});
