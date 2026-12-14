import { describe, it, expect } from "vitest";
import { applyGizmoDeltaToRegion, formatRegionLabel, regionCenter, modelToWorldVector, worldToModelVector, worldScaleToModelScale } from "./refinementRegionGizmos";

describe("refinementRegionGizmos", () => {
  it("translates and scales sphere, box, and cylinder regions around their centres", () => {
    const sph = { kind: "sphere" as const, center: [1, 2, 3] as [number, number, number], radius: 5, sizeIn: 0.5, thickness: 1 };
    expect(regionCenter(sph)).toEqual([1, 2, 3]);
    expect(
      applyGizmoDeltaToRegion(sph, { positionDelta: [2, -1, 0], scaleDelta: [2, 1, 1] })
    ).toMatchObject({ center: [3, 1, 3], radius: 10 });

    const box = { kind: "box" as const, min: [0, 0, 0] as [number, number, number], max: [4, 2, 2] as [number, number, number], sizeIn: 0.5, thickness: 0 };
    expect(regionCenter(box)).toEqual([2, 1, 1]);
    expect(
      applyGizmoDeltaToRegion(box, { positionDelta: [1, 0, 0], scaleDelta: [2, 1, 1] })
    ).toMatchObject({ min: [-1, 0, 0], max: [7, 2, 2] });

    const cyl = { kind: "cylinder" as const, center: [0, 0, 0] as [number, number, number], axis: [0, 0, 5] as [number, number, number], radius: 2, sizeIn: 0.5 };
    expect(
      applyGizmoDeltaToRegion(cyl, { positionDelta: [0, 3, 0], scaleDelta: [1, 1, 2] })
    ).toMatchObject({ center: [0, 3, 0], axis: [0, 0, 10], radius: 4 });
  });

  it("formats region labels with optional outside marker", () => {
    const sph = { kind: "sphere" as const, center: [0, 0, 0] as [number, number, number], radius: 1, sizeIn: 0.2, thickness: 0, name: "core" };
    expect(formatRegionLabel(sph, 0, false)).toBe("core (sphere)");
    expect(formatRegionLabel(sph, 0, true)).toBe("core (sphere) [outside]");
  });

  it("converts gizmo vectors between world and model space under z-up", () => {
    // Identity under y-up.
    expect(worldToModelVector([1, 2, 3], "y")).toEqual([1, 2, 3]);
    expect(modelToWorldVector([1, 2, 3], "y")).toEqual([1, 2, 3]);
    expect(worldScaleToModelScale([2, 3, 4], "y")).toEqual([2, 3, 4]);
    // Root rotation.x = -PI/2: model (x,y,z) -> world (x, z, -y); inverse maps back.
    expect(modelToWorldVector([1, 2, 3], "z")).toEqual([1, 3, -2]);
    expect(worldToModelVector([1, 3, -2], "z")).toEqual([1, 2, 3]);
    expect(worldToModelVector(modelToWorldVector([4, -5, 6], "z"), "z")).toEqual([4, -5, 6]);
    // A world-Y drag is a model +Z move; a world-Z drag is a model -Y move.
    expect(worldToModelVector([0, 5, 0], "z")).toEqual([0, 0, 5]);
    expect(worldToModelVector([0, 0, 5], "z")).toEqual([0, -5, 0]);
    // Scale factors permute with the axes: world Y scale lands on model Z.
    expect(worldScaleToModelScale([1, 2, 1], "z")).toEqual([1, 1, 2]);
    expect(worldScaleToModelScale([1, 1, 3], "z")).toEqual([1, 3, 1]);
    expect(worldScaleToModelScale([4, 1, 1], "z")).toEqual([4, 1, 1]);
  });
});
