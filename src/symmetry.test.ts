import { describe, it, expect } from "vitest";
import { jacobiEigen, symmetryPlaneCandidates, symmetryPlaneName, SYMMETRY_CUT_RATIO, type Mat3 } from "./symmetry";

describe("jacobiEigen", () => {
  it("diagonal tensor returns coordinate axes with the diagonal values", () => {
    const axes = jacobiEigen([[205, 0, 0], [0, 170, 0], [0, 0, 125]]);
    expect(axes.map((a) => a.value)).toEqual([125, 170, 205]);
    expect(axes[0].vector).toEqual([0, 0, 1]);
    expect(axes[2].vector).toEqual([1, 0, 0]);
  });

  it("rotated diagonal tensor recovers the rotated eigenvectors", () => {
    // diag(125, 170, 205) rotated 30 deg about z: R D R^T.
    const th = Math.PI / 6, c = Math.cos(th), s = Math.sin(th);
    const d = [125, 170, 205];
    const R = [[c, -s, 0], [s, c, 0], [0, 0, 1]];
    const D = [[d[0], 0, 0], [0, d[1], 0], [0, 0, d[2]]];
    const mul = (A: number[][], B: number[][]) =>
      A.map((row) => row.map((_, j) => row.reduce((acc, x, k) => acc + x * B[k][j], 0)));
    const Rt = [[c, s, 0], [-s, c, 0], [0, 0, 1]];
    const M = mul(mul(R, D), Rt) as Mat3;
    const axes = jacobiEigen(M);
    expect(axes.map((a) => a.value)).toEqual(expect.arrayContaining([125, 170, 205].map((v) => expect.closeTo(v, 6))));
    const v125 = axes.find((a) => Math.abs(a.value - 125) < 1e-6)!;
    // eigenvector for 125 is R*e1 = (cos30, sin30, 0) up to sign (canonicalized positive).
    expect(v125.vector[0]).toBeCloseTo(Math.cos(th), 9);
    expect(Math.abs(v125.vector[1])).toBeCloseTo(Math.sin(th), 9);
    expect(v125.vector[2]).toBeCloseTo(0, 12);
  });

  it("eigenvectors are unit and mutually orthogonal", () => {
    const axes = jacobiEigen([[4, 1, 0.5], [1, 3, 0.25], [0.5, 0.25, 2]]);
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const ax of axes) expect(Math.hypot(...ax.vector)).toBeCloseTo(1, 12);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      expect(Math.abs(dot(axes[i].vector, axes[j].vector))).toBeLessThan(1e-12);
    }
    // Eigen-relation residual M v = lambda v.
    const M = [[4, 1, 0.5], [1, 3, 0.25], [0.5, 0.25, 2]];
    for (const ax of axes) {
      for (let r = 0; r < 3; r++) {
        const got = M[r][0] * ax.vector[0] + M[r][1] * ax.vector[1] + M[r][2] * ax.vector[2];
        expect(got).toBeCloseTo(ax.value * ax.vector[r], 9);
      }
    }
  });
});

describe("symmetry plane naming", () => {
  it("names axis-aligned planes X/Y/Z (either sign) and disambiguates oblique/duplicate names", () => {
    expect(symmetryPlaneName([1, 0, 0])).toBe("Symmetry X");
    expect(symmetryPlaneName([0, -1, 0])).toBe("Symmetry Y");
    expect(symmetryPlaneName([0, 0, 1])).toBe("Symmetry Z");
    expect(symmetryPlaneName([0.7, 0.7, 0])).toBe("Symmetry plane 1");
    const used = new Set<string>();
    expect(symmetryPlaneName([1, 0, 0], 1, used)).toBe("Symmetry X");
    expect(symmetryPlaneName([1, 0, 0], 2, used)).toBe("Symmetry X 2");
    expect(SYMMETRY_CUT_RATIO).toBe(0.999);
  });
});

describe("symmetryPlaneCandidates", () => {
  it("planes pass through the centre of mass with principal normals", () => {
    const planes = symmetryPlaneCandidates([10, 20, 30], [[205, 0, 0], [0, 170, 0], [0, 0, 125]]);
    expect(planes).toHaveLength(3);
    for (const p of planes) expect(p.point).toEqual([10, 20, 30]);
    expect(planes.map((p) => p.eigenvalue)).toEqual([125, 170, 205]);
  });
});
