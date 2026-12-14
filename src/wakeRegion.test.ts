import { describe, it, expect } from "vitest";
import { buildWakeRegion } from "./wakeRegion";
import { defaultRegionSizeIn } from "./refinementRegionFit";
import { validateRefinementRegions, MAX_REFINEMENT_REGIONS } from "./meshOptions";

// block.stp is a 3×4×5 box centred on the origin: x ∈ [-1.5, 1.5], y ∈ [-2, 2], z ∈ [-2.5, 2.5].
const BLOCK = { min: [-1.5, -2, -2.5] as const, max: [1.5, 2, 2.5] as const };

describe("defaultRegionSizeIn", () => {
  it("is a third of sizeMax when set, else a ninth of the model diagonal", () => {
    expect(defaultRegionSizeIn(6, 120)).toBeCloseTo(2, 12);
    expect(defaultRegionSizeIn(1e22, 120)).toBeCloseTo(120 / 12 / 3, 12);
    expect(defaultRegionSizeIn(1e22, 0)).toBe(1e-4);
  });
});

describe("buildWakeRegion", () => {
  it("+X flow on block.stp bounds builds the exact box", () => {
    const r = buildWakeRegion(
      { min: [...BLOCK.min], max: [...BLOCK.max] },
      { flow: [1, 0, 0], bodyLengths: 4, sizeIn: 0.5, marginMm: 1, partName: "Body" }
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shape).toBe("box");
    expect(r.direction).toEqual([1, 0, 0]);
    expect(r.bodyLengthMm).toBeCloseTo(3, 6);
    expect(r.lengthMm).toBeCloseTo(12, 6);
    expect(r.marginMm).toBe(1);
    expect(r.region).toEqual({
      kind: "box",
      min: [1.5, -3, -3.5],
      max: [13.5, 3, 3.5],
      sizeIn: 0.5,
      thickness: 0,
      name: "Wake behind Body",
    });
    expect(validateRefinementRegions([r.region])).toHaveLength(1);
  });

  it("−X flow starts at the upstream-face coordinate", () => {
    const r = buildWakeRegion(
      { min: [...BLOCK.min], max: [...BLOCK.max] },
      { flow: [-1, 0, 0], bodyLengths: 4, sizeIn: 0.5, marginMm: 1, partName: "Body" }
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.region).toMatchObject({ kind: "box", min: [-13.5, -3, -3.5], max: [-1.5, 3, 3.5] });
  });

  it("+Z flow sizes from the z extent", () => {
    const r = buildWakeRegion(
      { min: [...BLOCK.min], max: [...BLOCK.max] },
      { flow: [0, 0, 1], bodyLengths: 5, sizeIn: 0.5, marginMm: 0, partName: "Body" }
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bodyLengthMm).toBeCloseTo(5, 6);
    expect(r.lengthMm).toBeCloseTo(25, 6);
    expect(r.region).toMatchObject({ kind: "box", min: [-1.5, -2, 2.5], max: [1.5, 2, 27.5] });
  });

  it("skew [1,1,0] flow builds a cylinder with the exact centre, axis and radius", () => {
    const r = buildWakeRegion(
      { min: [...BLOCK.min], max: [...BLOCK.max] },
      { flow: [1, 1, 0], bodyLengths: 4, sizeIn: 0.5, marginMm: 1, thickness: 2, partName: "Body" }
    );
    expect(r.ok).toBe(true);
    if (!r.ok || r.region.kind !== "cylinder") return;
    expect(r.shape).toBe("cylinder");
    expect(r.thicknessIgnored).toBe(true);
    const s = Math.SQRT1_2;
    expect(r.direction[0]).toBeCloseTo(s, 6);
    expect(r.direction[1]).toBeCloseTo(s, 6);
    // Support width = (|dx|*3 + |dy|*4) = 7s; length = 28s; half-length = 14s.
    const halfLen = 14 * s;
    expect(r.region.axis[0]).toBeCloseTo(s * halfLen, 5);
    expect(r.region.axis[1]).toBeCloseTo(s * halfLen, 5);
    // Start disc on the downstream support plane (tmax = 3.5s), then half the length downstream.
    const tmax = 3.5 * s;
    expect(r.region.center[0]).toBeCloseTo(s * (tmax + halfLen), 5);
    expect(r.region.center[1]).toBeCloseTo(s * (tmax + halfLen), 5);
    expect(r.region.center[2]).toBeCloseTo(0, 6);
    // Radius = max corner perpendicular distance + margin.
    // Corners perpendicular to [s,s,0] through the centroid: max at (±1.5,∓2,±2.5) → hypot(3.5s, 2.5).
    const maxPerp = Math.hypot(3.5 * s, 2.5);
    expect(r.region.radius).toBeCloseTo(maxPerp + 1, 5);
  });

  it("near-axis flow snaps to the axis", () => {
    const r = buildWakeRegion(
      { min: [...BLOCK.min], max: [...BLOCK.max] },
      { flow: [1, 1e-7, 0], bodyLengths: 4, sizeIn: 0.5, partName: "Body" }
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shape).toBe("box");
    expect(r.direction).toEqual([1, 0, 0]);
  });

  it("a plate normal to the flow falls back to the cross-flow diameter", () => {
    const plate = { min: [0, -2, -2.5] as [number, number, number], max: [0, 2, 2.5] as [number, number, number] };
    const r = buildWakeRegion(plate, { flow: [1, 0, 0], bodyLengths: 2, sizeIn: 0.5, marginMm: 0, partName: "Plate" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bodyLengthMm).toBeCloseTo(Math.hypot(4, 5), 3);
    expect(r.lengthMm).toBeCloseTo(2 * Math.hypot(4, 5), 3);
  });

  it("refuses a zero flow, non-positive numbers and a point", () => {
    expect(buildWakeRegion({ min: [0, 0, 0], max: [1, 1, 1] }, { flow: [0, 0, 0], sizeIn: 0.5 }).ok).toBe(false);
    expect(buildWakeRegion({ min: [0, 0, 0], max: [1, 1, 1] }, { flow: [1, 0, 0], bodyLengths: 0, sizeIn: 0.5 }).ok).toBe(false);
    expect(buildWakeRegion({ min: [0, 0, 0], max: [1, 1, 1] }, { flow: [1, 0, 0], sizeIn: -1 }).ok).toBe(false);
    expect(buildWakeRegion({ min: [1, 1, 1], max: [1, 1, 1] }, { flow: [1, 0, 0], sizeIn: 0.5 }).ok).toBe(false);
  });

  it("the cap constant is 64", () => {
    expect(MAX_REFINEMENT_REGIONS).toBe(64);
  });
});
