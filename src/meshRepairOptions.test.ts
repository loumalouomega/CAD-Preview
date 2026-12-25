import { describe, expect, it } from "vitest";
import { sanitizeMeshRepairOptions } from "./meshRepairOptions";

describe("sanitizeMeshRepairOptions", () => {
  it("keeps known well-typed fields", () => {
    expect(sanitizeMeshRepairOptions({ closeLargeHoles: true, fillStyle: "flat", fallback: "local", weldTolerance: 1e-6 })).toEqual({
      closeLargeHoles: true,
      fillStyle: "flat",
      fallback: "local",
      weldTolerance: 1e-6,
    });
  });
  it("drops unknown keys, wrong types and out-of-range values", () => {
    expect(sanitizeMeshRepairOptions({ nope: 1, fillStyle: "wavy", fallback: 3, weldTolerance: -1, removeIslands: "yes" })).toEqual({});
    expect(sanitizeMeshRepairOptions(null)).toEqual({});
    expect(sanitizeMeshRepairOptions("x")).toEqual({});
  });
});
