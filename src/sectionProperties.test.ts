import { describe, it, expect } from "vitest";
import { sectionPropertiesFromInertia } from "./sectionProperties";

describe("sectionPropertiesFromInertia", () => {
  it("axis-aligned rectangle tensor: principals are the two centroidal moments, angle 90 (max axis along e2)", () => {
    // 40x20 rectangle about its centroid: Ixx = ∫y² = 26666.7, Iyy = ∫x² = 106666.7, Izz = sum.
    const s = sectionPropertiesFromInertia(800, [20, 10, 0], {
      ixx: 26666.666666666668, iyy: 106666.66666666667, izz: 133333.33333333334, ixy: 0, ixz: 0, iyz: 0,
    }, [0, 0, 1]);
    expect(s.principalMinMm4).toBeCloseTo(26666.666666666668, 6);
    expect(s.principalMaxMm4).toBeCloseTo(106666.66666666667, 6);
    expect(s.principalAngleDeg).toBeCloseTo(90, 9);
    expect(s.principalAngleDeg).toBeGreaterThan(0);
    expect(s.torsionEstimateMm4).toBeNull();
  });

  it("circle tensor: equal principals, angle ~0", () => {
    const I = (Math.PI * 10 ** 4) / 4;
    const s = sectionPropertiesFromInertia(Math.PI * 100, [0, 0, 5], {
      ixx: I, iyy: I, izz: 2 * I, ixy: 0, ixz: 0, iyz: 0,
    }, [0, 0, 1]);
    expect(s.principalMinMm4).toBeCloseTo(I, 6);
    expect(s.principalMaxMm4).toBeCloseTo(I, 6);
    expect(Math.abs(s.principalAngleDeg)).toBeLessThan(1e-9);
  });

  it("rotated rectangle tensor (30 deg): eigenvalues preserved, angle -60 (== 30 mod 90)", () => {
    // Rotate the axis-aligned tensor [[26666.7, 0],[0, 106666.7]] by 30 deg in-plane:
    // T' = R T R^T with R = [[c, -s],[s, c]] acting on the (Iuu, Ivv, Iuv) triple via
    // the standard tensor rotation.
    const a = 26666.666666666668, b = 106666.66666666667;
    const th = Math.PI / 6, c = Math.cos(th), s = Math.sin(th);
    const tuu = a * c * c + b * s * s;
    const tvv = a * s * s + b * c * c;
    const tuv = (a - b) * s * c; // tensor off-diagonal after rotation (sign per R T R^T with T=diag(a,b): (a-b)sc... verified below by eigenvalues)
    const izz = a + b;
    const sec = sectionPropertiesFromInertia(800, [0, 0, 0], {
      ixx: tuu, iyy: tvv, izz, ixy: tuv, ixz: 0, iyz: 0,
    }, [0, 0, 1]);
    expect(sec.principalMinMm4).toBeCloseTo(a, 6);
    expect(sec.principalMaxMm4).toBeCloseTo(b, 6);
    const ang = ((sec.principalAngleDeg % 90) + 90) % 90;
    expect(Math.min(Math.abs(ang - 30), Math.abs(ang + 60) % 90 < 1e-9 ? 0 : 999)).toBeLessThan(1e-9);
  });

  it("normal sign does not matter (basis flips consistently)", () => {
    const inertia = { ixx: 26666.666666666668, iyy: 106666.66666666667, izz: 133333.33333333334, ixy: 0, ixz: 0, iyz: 0 };
    const s1 = sectionPropertiesFromInertia(800, [20, 10, 0], inertia, [0, 0, 1]);
    const s2 = sectionPropertiesFromInertia(800, [20, 10, 0], inertia, [0, 0, -1]);
    expect(s2.principalMinMm4).toBeCloseTo(s1.principalMinMm4, 6);
    expect(s2.principalMaxMm4).toBeCloseTo(s1.principalMaxMm4, 6);
  });
});
