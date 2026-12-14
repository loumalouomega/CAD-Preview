import { describe, expect, it } from "vitest";
import { analyticNacaArea, nacaSectionOps, nacaSectionPoints, parseNacaCode } from "./nacaSection";

describe("parseNacaCode", () => {
  it("parses 0012 and 2412", () => {
    expect(parseNacaCode("0012")).toEqual({ m: 0, p: 0, t: 0.12 });
    expect(parseNacaCode("2412")).toEqual({ m: 0.02, p: 0.4, t: 0.12 });
  });
  it("keeps leading zeros significant (number 12 is not a code)", () => {
    expect(parseNacaCode("12" as unknown as string)).toBeNull();
    expect(parseNacaCode("0012")).not.toBeNull();
  });
  it("refuses zero thickness and camber without position", () => {
    expect(parseNacaCode("0000")).toBeNull();
    expect(parseNacaCode("0010")).not.toBeNull();
    expect(parseNacaCode("2042")).toBeNull(); // m > 0 but p = 0
    expect(parseNacaCode("2100")).toBeNull(); // zero thickness
    expect(parseNacaCode("29012" as unknown as string)).toBeNull();
    expect(parseNacaCode("2512")).not.toBeNull(); // m > 0, p = 5: fine
  });
  it("accepts a mid camber position", () => {
    expect(parseNacaCode("4415")).toEqual({ m: 0.04, p: 0.4, t: 0.15 });
  });
});

describe("nacaSectionPoints", () => {
  it("emits cosine-spaced stations with exact endpoints", () => {
    const r = nacaSectionPoints({ code: "0012", chord: 1000, points: 60 });
    expect("points" in r).toBe(true);
    if (!("points" in r)) return;
    const { upper, lower } = r.points;
    expect(upper).toHaveLength(60);
    expect(lower).toHaveLength(60);
    // Leading edge at the origin, trailing edge at x = chord (closed TE: yt = 0 there).
    expect(upper[0][0]).toBeCloseTo(0, 9);
    expect(upper[0][2]).toBeCloseTo(0, 9);
    expect(lower[0][0]).toBeCloseTo(0, 9);
    expect(upper[59][0]).toBeCloseTo(1000, 6);
    expect(lower[59][0]).toBeCloseTo(1000, 6);
    expect(upper[59][2]).toBeCloseTo(0, 6);
  });
  it("is symmetric for 0012 and cambered for 2412", () => {
    const s = nacaSectionPoints({ code: "0012", chord: 1000, points: 60 });
    const c = nacaSectionPoints({ code: "2412", chord: 1000, points: 60 });
    if (!("points" in s) || !("points" in c)) throw new Error("unexpected");
    const mid = 30;
    expect(s.points.upper[mid][2]).toBeCloseTo(-s.points.lower[mid][2], 9);
    expect(c.points.upper[mid][2] + c.points.lower[mid][2]).toBeGreaterThan(0);
  });
  it("places the section at position with twist about the quarter chord", () => {
    const r = nacaSectionPoints({ code: "0012", chord: 1000, points: 60, twistDeg: 0, position: [10, 5, 3] });
    if (!("points" in r)) throw new Error("unexpected");
    expect(r.points.upper[0]).toEqual([10, 5, 3]);
  });
  it("refuses bad params by name", () => {
    expect(nacaSectionPoints({ code: "nope", chord: 1000, points: 60 })).toEqual({
      error: "code must be a four-digit NACA section with nonzero thickness (e.g. \"0012\")",
    });
    expect(nacaSectionPoints({ code: "0012", chord: -1, points: 60 })).toHaveProperty("error");
    expect(nacaSectionPoints({ code: "0012", chord: 1000, points: 5 })).toHaveProperty("error");
    expect(nacaSectionPoints({ code: "0012", chord: 1000, points: 60, teGap: 0.5 })).toHaveProperty("error");
  });
});

describe("nacaSectionOps", () => {
  it("emits upper/lower splines with shared-endpoint reuse, closed TE has no line", () => {
    const r = nacaSectionOps({ code: "0012", chord: 1000, points: 30 });
    if (!("ops" in r)) throw new Error("unexpected");
    expect(r.ops.map((o) => o.op)).toEqual(["addSpline", "addSpline"]);
    expect(r.ops[1]).toMatchObject({ op: "addSpline", coincident: "reuse" });
  });
  it("emits a reusing closing line for a blunt TE", () => {
    const r = nacaSectionOps({ code: "0012", chord: 1000, points: 30, teGap: 0.01 });
    if (!("ops" in r)) throw new Error("unexpected");
    expect(r.ops.map((o) => o.op)).toEqual(["addSpline", "addSpline", "addLine"]);
    expect(r.ops[2]).toMatchObject({ op: "addLine", coincident: "reuse" });
  });
  it("is byte-stable for identical inputs", () => {
    const a = nacaSectionOps({ code: "2412", chord: 500, points: 40, teGap: 0.01 });
    const b = nacaSectionOps({ code: "2412", chord: 500, points: 40, teGap: 0.01 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("analyticNacaArea", () => {
  it("matches the known 0012 area constant", () => {
    // Integral of the published thickness distribution at unit chord.
    const a = analyticNacaArea("0012", 1);
    expect(a).not.toBeNull();
    expect(a!).toBeGreaterThan(0.08);
    expect(a!).toBeLessThan(0.085);
  });
  it("scales with chord squared", () => {
    const a1 = analyticNacaArea("0012", 1)!;
    const a1000 = analyticNacaArea("0012", 1000)!;
    expect(a1000 / a1).toBeCloseTo(1e6, 6);
  });
});
