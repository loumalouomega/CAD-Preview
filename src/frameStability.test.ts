import { expect, it } from "vitest";
import { looseHinges, MAX_STABILITY_JOINTS, type StabilityMember } from "./frameStability";
import type { V3 } from "./frameMembers";

const joints: V3[] = [[0, 0, 0], [3000, 0, 0], [3000, 0, 2000], [0, 0, 2000]];
const both = (...ends: ("start" | "end")[]): StabilityMember["releases"] => ends.flatMap((end) => [{ end, axis: 3 as const }]);
const member = (start: number, end: number, releases: StabilityMember["releases"] = []): StabilityMember => {
  const span = joints[end].map((x, k) => x - joints[start][k]) as V3, l = Math.hypot(...span);
  // Local axis 3 is global Y, so releasing it lets the frame move in its own plane.
  return { start, end, span, axis2: [-span[2] / l, 0, span[0] / l], releases };
};

it("finds the sway of a rectangle with four pinned corners", () => {
  const pinned = [member(0, 1), member(1, 2, both("start", "end")), member(3, 2), member(0, 3, both("start", "end"))];
  expect(looseHinges(pinned, 4)).toEqual([{ member: 1, end: "start" }, { member: 1, end: "end" }, { member: 3, end: "start" }, { member: 3, end: "end" }]);
});

it("accepts the rectangle with one stiff corner, or with a diagonal", () => {
  expect(looseHinges([member(0, 1), member(1, 2, both("start", "end")), member(3, 2), member(0, 3, both("end"))], 4)).toEqual([]);
  expect(looseHinges([member(0, 1), member(1, 2, both("start", "end")), member(3, 2), member(0, 3, both("start", "end")), member(0, 2)], 4)).toEqual([]);
});

it("counts separate frames on their own and ignores frames without hinges", () => {
  expect(looseHinges([member(0, 1), member(2, 3)], 4)).toEqual([]);
  expect(looseHinges([], 0)).toEqual([]);
});

it("reports a member hinged at a joint it alone holds", () => {
  // Two members in a row: the hinge between them lets one turn on the other.
  expect(looseHinges([member(0, 1), member(1, 2, both("start"))], 3)).toEqual([{ member: 1, end: "start" }]);
});

it("leaves very large frames unchecked and says so", () => {
  expect(looseHinges([member(0, 1, both("start"))], MAX_STABILITY_JOINTS + 1)).toBeNull();
});
