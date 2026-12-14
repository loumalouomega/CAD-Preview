import { describe, it, expect } from "vitest";
import { analyzeSheetMetal, type SheetFaceFact, type V3 } from "./sheetMetal";

const plane = (normal: V3, origin: V3, nodes: V3[], faceId: string): SheetFaceFact =>
  ({ faceId, kind: "plane", normal, origin, nodes });
const cyl = (radius: number, axisLoc: V3, thetaRad: number, faceId: string, yMax = 20): SheetFaceFact => ({
  faceId, kind: "cylinder", radius, axisLoc, axisDir: [0, 1, 0], thetaRad,
  nodes: [[axisLoc[0], 0, axisLoc[2]], [axisLoc[0], yMax, axisLoc[2]]],
});
/** Flat nodes on a plane span: x range × y range at fixed z (or z range at fixed x via swap). */
const rect = (fixed: "z" | "x", at: number, u0: number, u1: number, v0: number, v1: number): V3[] =>
  fixed === "z"
    ? [[u0, v0, at], [u1, v0, at], [u1, v1, at], [u0, v1, at]]
    : [[at, v0, u0], [at, v1, u0], [at, v1, u1], [at, v0, u1]];

/** L-bracket facts: legs 50/40, width 20, t=2, inner r=3 / outer R=5, bend axis (5,·,5). */
function lFacts(): SheetFaceFact[] {
  const H = Math.PI / 2;
  return [
    plane([0, 0, 1], [0, 0, 0], rect("z", 0, 5, 50, 0, 20), "face-0"), // bottom outer
    plane([0, 0, 1], [0, 0, 2], rect("z", 2, 5, 50, 0, 20), "face-1"), // bottom inner
    plane([1, 0, 0], [0, 0, 0], rect("x", 0, 5, 40, 0, 20), "face-2"), // vertical outer
    plane([1, 0, 0], [2, 0, 0], rect("x", 2, 5, 40, 0, 20), "face-3"), // vertical inner
    cyl(5, [5, 0, 5], H, "face-4"),
    cyl(3, [5, 0, 5], H, "face-5"),
  ];
}

describe("analyzeSheetMetal", () => {
  it("develops the L-bracket: exact straights (45+35) plus bend allowance at the caller's K", () => {
    const r = analyzeSheetMetal(lFacts(), 0.5);
    expect(r.supported).toBe(true);
    if (!r.supported) return;
    expect(r.facts.thicknessMm).toBe(2);
    expect(r.facts.bends).toHaveLength(1);
    expect(r.facts.bends[0]).toMatchObject({ innerRadiusMm: 3, outerRadiusMm: 5, angleDeg: 90 });
    expect(r.facts.flangeCount).toBe(2);
    const ba = (3 + 0.5 * 2) * Math.PI / 2;
    expect(r.facts.flatLengthMm).toBeCloseTo(80 + ba, 12);
    expect(r.facts.flatWidthMm).toBe(20);
    // Outline spans the full developed length and width.
    const xs = r.outline.map((p) => p[0]), ys = r.outline.map((p) => p[1]);
    expect(Math.max(...xs)).toBeCloseTo(80 + ba, 12);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(20);
    // The two bend tangent lines are exactly one bend allowance apart, and
    // the first sits at a straight's end (35 from one end, 45 from the other).
    const lineXs = [...new Set(r.bendLines.map((seg) => seg[0][0]))].sort((a, b) => a - b);
    expect(lineXs).toHaveLength(2);
    expect(lineXs[1] - lineXs[0]).toBeCloseTo(ba, 12);
    expect(lineXs[0] === 35 || lineXs[0] === 45).toBe(true);
    // K=0.33 shrinks only the bend strip.
    const r33 = analyzeSheetMetal(lFacts(), 0.33);
    expect(r33.supported).toBe(true);
    if (r33.supported) expect(r33.facts.flatLengthMm).toBeCloseTo(80 + (3 + 0.33 * 2) * Math.PI / 2, 12);
  });

  it("refuses variable thickness (inconsistent radii differences)", () => {
    const facts = lFacts();
    // A second bend whose radii differ by 3 (not 2): variable thickness.
    const extra = [
      plane([0, 0, 1], [0, 0, 0], rect("z", 0, 105, 150, 0, 20), "face-6"),
      cyl(6, [105 - 5, 0, 5], Math.PI / 2, "face-7"),
      cyl(3, [105 - 5, 0, 5], Math.PI / 2, "face-8"),
    ];
    const r = analyzeSheetMetal([...facts, ...extra], 0.5);
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toMatch(/variable thickness/);
  });

  it("refuses when no bend pairs exist", () => {
    const r = analyzeSheetMetal([plane([0, 0, 1], [0, 0, 0], rect("z", 0, 0, 50, 0, 20), "face-0")], 0.5);
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toMatch(/no sheet-metal bends/);
  });

  it("refuses a sphere face by name (non-cylindrical bend)", () => {
    const facts = [...lFacts(), { faceId: "face-9", kind: "sphere" as const, radius: 6, nodes: [] }];
    const r = analyzeSheetMetal(facts, 0.5);
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toMatch(/face-9 is a sphere/);
  });

  it("refuses a closed profile (four bends in a cycle)", () => {
    // Square tube profile in xz (width along y): outer planes x=0, x=40, z=0, z=40;
    // inner planes offset t=2; bend axes at the four corners (5,5),(35,5),(5,35),(35,35).
    const H = Math.PI / 2;
    const faces: SheetFaceFact[] = [];
    let n = 0;
    const P = (nn: V3, o: V3, nodes: V3[]) => faces.push(plane(nn, o, nodes, `face-${n++}`));
    const C = (r: number, loc: V3) => faces.push(cyl(r, loc, H, `face-${n++}`));
    P([0, 0, 1], [0, 0, 0], rect("z", 0, 5, 35, 0, 20));
    P([0, 0, 1], [0, 0, 40], rect("z", 40, 5, 35, 0, 20));
    P([1, 0, 0], [0, 0, 0], rect("x", 0, 5, 35, 0, 20));
    P([1, 0, 0], [40, 0, 0], rect("x", 40, 5, 35, 0, 20));
    P([0, 0, 1], [0, 0, 2], rect("z", 2, 5, 35, 0, 20));
    P([0, 0, 1], [0, 0, 38], rect("z", 38, 5, 35, 0, 20));
    P([1, 0, 0], [2, 0, 0], rect("x", 2, 5, 35, 0, 20));
    P([1, 0, 0], [38, 0, 0], rect("x", 38, 5, 35, 0, 20));
    for (const [ax, az] of [[5, 5], [35, 5], [5, 35], [35, 35]] as Array<[number, number]>) {
      C(5, [ax, 0, az]);
      C(3, [ax, 0, az]);
    }
    const r = analyzeSheetMetal(faces, 0.5);
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toMatch(/closes on itself|single chain/);
  });

  it("rejects an out-of-range K factor before touching geometry", () => {
    expect(() => analyzeSheetMetal(lFacts(), 1.5)).toThrow(/between 0 and 1/);
    expect(() => analyzeSheetMetal(lFacts(), -0.1)).toThrow(/between 0 and 1/);
  });
});
