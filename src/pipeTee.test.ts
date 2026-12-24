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
