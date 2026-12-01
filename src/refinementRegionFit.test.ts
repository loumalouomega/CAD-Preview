import { describe, it, expect } from "vitest";
import { fitRegionAroundBounds } from "./refinementRegionFit";
import { validateRefinementRegions } from "./meshOptions";
import type { Vec3 } from "./editOps";

function boxCorners(min: Vec3, max: Vec3): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]])
      for (const z of [min[2], max[2]])
        out.push([x, y, z]);
  return out;
}

describe("fitRegionAroundBounds", () => {
  it("fits a box enclosing every vertex of a 3D Part with margin", () => {
    const min: Vec3 = [1, -2, 3];
    const max: Vec3 = [5, 8, 6];
    const reg = fitRegionAroundBounds({ min, max }, { kind: "box", sizeIn: 0.5, marginMm: 1, name: "Bracket" });
    expect(reg.kind).toBe("box");
    expect(reg.name).toBe("Bracket");
    if (reg.kind === "box") {
      for (const c of boxCorners(min, max)) {
        expect(c[0]).toBeGreaterThan(reg.min[0]);
        expect(c[1]).toBeGreaterThan(reg.min[1]);
        expect(c[2]).toBeGreaterThan(reg.min[2]);
        expect(c[0]).toBeLessThan(reg.max[0]);
        expect(c[1]).toBeLessThan(reg.max[1]);
        expect(c[2]).toBeLessThan(reg.max[2]);
      }
    }
    expect(validateRefinementRegions([reg])).toHaveLength(1);
  });

  it("fits a cylinder along the Part's longest axis enclosing every corner", () => {
    const min: Vec3 = [0, 10, -4];
    const max: Vec3 = [4, 30, 0]; // longest axis is Y (length 20)
    const reg = fitRegionAroundBounds({ min, max }, { kind: "cylinder", sizeIn: 0.5, marginMm: 0.5 });
    expect(reg.kind).toBe("cylinder");
    if (reg.kind === "cylinder") {
      expect(reg.axis[0]).toBe(0);
      expect(reg.axis[1]).toBeGreaterThan(10); // half-length > 20/2
      expect(reg.axis[2]).toBe(0);
      const axisLen = Math.hypot(...reg.axis);
      const unitAxis: Vec3 = [reg.axis[0] / axisLen, reg.axis[1] / axisLen, reg.axis[2] / axisLen];
      for (const c of boxCorners(min, max)) {
        const rel: Vec3 = [c[0] - reg.center[0], c[1] - reg.center[1], c[2] - reg.center[2]];
        const axial = rel[0] * unitAxis[0] + rel[1] * unitAxis[1] + rel[2] * unitAxis[2];
        const radSq = rel[0] ** 2 + rel[1] ** 2 + rel[2] ** 2 - axial ** 2;
        expect(Math.abs(axial)).toBeLessThanOrEqual(axisLen + 1e-6);
        expect(Math.sqrt(Math.max(0, radSq))).toBeLessThanOrEqual(reg.radius + 1e-6);
      }
    }
    expect(validateRefinementRegions([reg])).toHaveLength(1);
  });

  it("pads a flat planar Part so the fitted region is valid and encloses every vertex", () => {
    const min: Vec3 = [0, 0, 5];
    const max: Vec3 = [10, 4, 5]; // flat in Z
    const boxReg = fitRegionAroundBounds({ min, max }, { kind: "box", sizeIn: 0.5, marginMm: 0 });
    expect(validateRefinementRegions([boxReg])).toHaveLength(1);
    if (boxReg.kind === "box") {
      expect(boxReg.max[2]).toBeGreaterThan(5);
      expect(boxReg.min[2]).toBeLessThan(5);
    }
    const cylReg = fitRegionAroundBounds({ min, max }, { kind: "cylinder", sizeIn: 0.5, marginMm: 0 });
    expect(validateRefinementRegions([cylReg])).toHaveLength(1);
  });
});
