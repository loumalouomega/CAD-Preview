import { describe, expect, it } from "vitest";
import { planPipeTee } from "./pipeTee";
import { validateEditOp, type AddPipeTeeOp } from "./editOps";

const tee: AddPipeTeeOp = {
  op: "addPipeTee", start: [0, 0, 0], end: [100, 0, 0], branchEnd: [50, 0, 40],
  radius: 10, thickness: 2, branchRadius: 8, branchThickness: 1.5, junction: "sharp",
};

describe("pipe tee layout", () => {
  it("places the branch from the three end points", () => {
    expect(planPipeTee(tee)).toEqual({ u: [1, 0, 0], v: [0, 0, 1], foot: [50, 0, 0], runLength: 100, branchLength: 40 });
  });

  it("refuses with the limiting size", () => {
    expect(planPipeTee({ ...tee, branchRadius: 10 })).toMatch(/radius must be below 10/);
    expect(planPipeTee({ ...tee, branchEnd: [50, 0, 9] })).toMatch(/more than 10/);
    expect(planPipeTee({ ...tee, branchEnd: [4, 0, 40] })).toMatch(/more than 8 from both ends/);
    expect(planPipeTee({ ...tee, junction: "fillet", junctionSize: 40 })).toMatch(/must be below 30/);
  });

  it("validates the op", () => {
    expect(validateEditOp(tee)).toEqual(tee);
    expect(validateEditOp({ ...tee, junction: undefined })).toEqual(tee);
    expect(validateEditOp({ ...tee, thickness: 10 })).toBeNull();
    expect(validateEditOp({ ...tee, junction: "fillet" })).toBeNull();
  });
});

describe("thinner pipe tee ends", () => {
  it("accepts a taper that stays clear of the junction", () => {
    expect(typeof planPipeTee({ ...tee, endThickness: 1, branchEndThickness: 1, endLength: 5 })).toBe("object");
  });
  it("refuses an end thicker than its wall by name", () => {
    expect(planPipeTee({ ...tee, endThickness: tee.thickness, endLength: 5 })).toMatch(/^endThickness must be below/);
    expect(planPipeTee({ ...tee, branchEndThickness: 99, endLength: 5 })).toMatch(/^branchEndThickness must be below/);
  });
  it("needs a length that stops before the junction", () => {
    expect(planPipeTee({ ...tee, endThickness: 1 })).toMatch(/needs endLength/);
    expect(planPipeTee({ ...tee, endThickness: 1, endLength: 99 })).toMatch(/endLength must be below/);
  });
});
