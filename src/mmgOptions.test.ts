import { describe, expect, it } from "vitest";
import { buildAnisotropicTensor, validateMmgOptions } from "./mmgOptions";

describe("MMG options", () => {
  it("keeps omission distinct from an explicit absolute bound", () => {
    expect(validateMmgOptions({})).toEqual({});
    expect(validateMmgOptions({ hausd: 0.01, hausdRelative: false, hgrad: 1 })).toEqual({ hausd: 0.01, hausdRelative: false, hgrad: 1 });
  });
  it("accepts a field to adapt to, with an optional strength, and rejects the nonsensical", () => {
    expect(validateMmgOptions({ adaptField: "Temperature", adaptStrength: 3 })).toEqual({ adaptField: "Temperature", adaptStrength: 3 });
    for (const value of [{ adaptField: "" }, { adaptField: 5 }, { adaptStrength: 3 }, { adaptField: "f", adaptStrength: 0 }, { adaptField: "f", adaptStrength: 5000 }]) expect(() => validateMmgOptions(value)).toThrow();
  });
  it("validates anisotropic tensor metrics and builds symmetric 3x3 entries", () => {
    const metric = { dir1: [1, 0, 0] as [number, number, number], dir2: [0, 1, 0] as [number, number, number], h1: 10, h2: 2, h3: 2 };
    expect(validateMmgOptions({ anisotropic: metric })).toEqual({ anisotropic: metric });
    const t = buildAnisotropicTensor(metric);
    expect(t[0]).toBeCloseTo(1 / 100, 10);
    expect(t[1]).toBeCloseTo(0, 10);
    expect(t[2]).toBeCloseTo(0, 10);
    expect(t[3]).toBeCloseTo(1 / 4, 10);
    expect(t[4]).toBeCloseTo(0, 10);
    expect(t[5]).toBeCloseTo(1 / 4, 10);
    expect(() => validateMmgOptions({ adaptField: "f", anisotropic: metric })).toThrow();
    expect(() => validateMmgOptions({ anisotropic: { ...metric, dir2: [2, 0, 0] } })).toThrow();
    expect(() => validateMmgOptions({ anisotropic: { ...metric, h1: 0 } })).toThrow();
  });
  it("rejects invalid, unknown and contradictory options", () => {
    for (const value of [null, [], { hausd: NaN }, { hmax: Infinity }, { hmin: -1 }, { hgrad: 0.9 }, { hausdRelative: 1 }, { optimOnly: true }, { memoryMb: 1000 }, { hmin: 2, hmax: 1 }]) expect(() => validateMmgOptions(value)).toThrow();
  });
});
