import { describe, expect, it } from "vitest";
import { pipeTeeParts } from "./pipeTeeParts";

const op = {
  op: "addPipeTee" as const, start: [0, 0, 0] as [number, number, number], end: [200, 0, 0] as [number, number, number],
  branchEnd: [100, 80, 0] as [number, number, number], radius: 20, thickness: 3, branchRadius: 15, branchThickness: 2, junction: "sharp" as const,
};
const face = (faceId: string, points: number[][]) => ({ faceId, buffers: { positions: new Float32Array(points.flat()) } });

describe("pipeTeeParts", () => {
  it("names the wall, both ends, the branch end and the bore", () => {
    const specs = pipeTeeParts(op, [
      face("wall", [[0, 20, 0], [50, 0, 20], [50, -20, 0]]),
      face("end1", [[0, 17, 0], [0, 20, 0], [0, 0, 20]]),
      face("end2", [[200, 17, 0], [200, 20, 0], [200, 0, 20]]),
      face("branch", [[113, 80, 0], [115, 80, 0], [100, 80, 15]]),
      face("bore", [[0, 17, 0], [50, 0, 17], [50, -17, 0]]),
      face("elsewhere", [[500, 0, 0], [501, 0, 0], [500, 1, 0]]),
    ]);
    expect(specs.map((s) => [s.name, s.surfaces])).toEqual([
      ["Tee wall", ["wall"]], ["Tee end 1", ["end1"]], ["Tee end 2", ["end2"]], ["Tee branch end", ["branch"]], ["Tee bore", ["bore"]],
    ]);
  });
  it("makes nothing for a tee that cannot be built", () => {
    expect(pipeTeeParts({ ...op, branchRadius: 25 }, [face("wall", [[0, 20, 0]])])).toEqual([]);
  });
});
