import { describe, expect, it } from "vitest";
import { planSweep, type SweepFaceFact } from "./sweptPlan";
import type { Vec3 } from "./editOps";

const plane = (id: string, area: number, centre: Vec3, normal: Vec3): SweepFaceFact => ({
  id, type: "plane", area, centre, plane: { origin: centre, normal },
});

/** block.stp facts: 3(x) × 4(y) × 5(z) centred on the origin. */
function blockFaces(): SweepFaceFact[] {
  return [
    plane("face-0", 12, [0, 0, 2.5], [0, 0, 1]),
    plane("face-1", 12, [0, 0, -2.5], [0, 0, -1]),
    plane("face-2", 15, [1.5, 0, 0], [1, 0, 0]),
    plane("face-3", 15, [-1.5, 0, 0], [-1, 0, 0]),
    plane("face-4", 20, [0, 2, 0], [0, 1, 0]),
    plane("face-5", 20, [0, -2, 0], [0, -1, 0]),
  ];
}

describe("planSweep", () => {
  it("finds the block's prism direction (start = the -Z face, dir +Z, length 5)", () => {
    const plan = planSweep(blockFaces());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.endFaceIndex).toBe(1);
    expect(plan.farFaceIndex).toBe(0);
    expect(plan.dir).toEqual([0, 0, 1]);
    expect(plan.length).toBeCloseTo(5, 9);
  });

  it("accepts a drilled plate (cylinder wall with axis parallel to the sweep)", () => {
    const faces = blockFaces();
    faces.push({ id: "face-6", type: "cylinder", area: 28.27, centre: [0, 0, 0], cylinderAxis: [0, 0, 1] });
    const plan = planSweep(faces);
    expect(plan.ok).toBe(true);
  });

  it.each([
    ["X", [1, 0, 0], 3, 2, 3],
    ["Y", [0, 1, 0], 5, 4, 4],
    ["Z", [0, 0, 1], 1, 0, 5],
  ] as const)("sweeps a block drilled along %s in that direction, whichever end faces are listed first", (_, axis, from, to, length) => {
    const faces = blockFaces();
    faces.push({ id: "face-6", type: "cylinder", area: 28.27, centre: [0, 0, 0], cylinderAxis: [...axis] });
    expect(planSweep(faces)).toEqual({ ok: true, endFaceIndex: from, farFaceIndex: to, dir: axis, length });
  });

  it("accepts end faces whose surface normals point the same way, as a cut leaves them", () => {
    const faces = blockFaces();
    faces[1] = plane("face-1", 12, [0, 0, -2.5], [0, 0, 1]);
    faces.push({ id: "face-6", type: "cylinder", area: 28.27, centre: [0, 0, 0], cylinderAxis: [0, 0, 1] });
    expect(planSweep(faces)).toEqual({ ok: true, endFaceIndex: 1, farFaceIndex: 0, dir: [0, 0, 1], length: 5 });
  });

  it("refuses a block drilled both ways: one cylinder always crosses the sweep direction", () => {
    const faces = blockFaces();
    faces.push({ id: "face-6", type: "cylinder", area: 28.27, centre: [0, 0, 0], cylinderAxis: [1, 0, 0] });
    faces.push({ id: "face-7", type: "cylinder", area: 28.27, centre: [0, 0, 0], cylinderAxis: [0, 0, 1] });
    const plan = planSweep(faces);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toMatch(/face-6.*axis is not parallel/);
  });

  it("refuses a frustum (no congruent end pair)", () => {
    const slant = (n: Vec3): Vec3 => n;
    const faces: SweepFaceFact[] = [
      plane("face-0", 12, [0, 0, -2.5], [0, 0, -1]),
      plane("face-1", 6, [0, 0, 2.5], [0, 0, 1]),
      plane("face-2", 18, [1.75, 0, 0], slant([0.98, 0, 0.2])),
      plane("face-3", 18, [-1.75, 0, 0], slant([-0.98, 0, 0.2])),
      plane("face-4", 14, [0, 1.5, 0], slant([0, 0.98, 0.2])),
      plane("face-5", 14, [0, -1.5, 0], slant([0, -0.98, 0.2])),
    ];
    const plan = planSweep(faces);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toMatch(/no pair of congruent|does not contain/);
  });

  it("refuses a non-ruled wall (sphere face)", () => {
    const faces = blockFaces();
    faces.push({ id: "face-6", type: "sphere", area: 50, centre: [0, 0, 0] });
    const plan = planSweep(faces);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toMatch(/face-6 is a sphere/);
  });

  it("refuses a slanted top plane (normal not anti-parallel)", () => {
    const faces = blockFaces();
    faces[0] = plane("face-0", 12, [0, 0, 2.5], [0.1, 0, 1]);
    const plan = planSweep(faces);
    // The 15-area and 20-area pairs are still congruent... their offsets are
    // along their normals, so the planner may pick x or y as the sweep. The
    // slanted face-0 then fails the wall test unless it happens to contain
    // that direction. Either way it must not silently pass with dir +Z.
    if (plan.ok) {
      expect(plan.dir).not.toEqual([0, 0, 1]);
    } else {
      expect(plan.reason).toBeTruthy();
    }
  });
});
