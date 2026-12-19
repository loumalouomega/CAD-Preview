import { describe, expect, it } from "vitest";
import { findJoint, jointPoseAt, jointSweepSamples, resolveJointPart, validateJoint, validateJoints, type Joint } from "./joints";
import type { Part } from "./protocol";

const base = {
  name: "hinge",
  type: "revolute" as const,
  part: "Lid",
  axisPoint: [0, 0, 0],
  axisDir: [0, 0, 1],
  min: 0,
  max: 110,
};

function part(name: string, id?: string): Part {
  return { ...(id ? { id } : {}), name, color: "#fff", volumes: ["solid-0"], surfaces: [], lines: [], points: [] };
}

describe("joints", () => {
  it("validates revolute and slider joints, defaults axisPoint, and rejects malformed definitions", () => {
    const rev = validateJoint(base);
    expect(rev.ok && rev.joint).toMatchObject({ name: "hinge", type: "revolute", axisPoint: [0, 0, 0], axisDir: [0, 0, 1], min: 0, max: 110 });
    const slider = validateJoint({ ...base, name: " slide ", type: "slider", axisPoint: undefined, axisDir: [2, 0, 0], min: -5, max: 25, axisFace: "face-3" });
    expect(slider.ok && slider.joint).toMatchObject({ name: "slide", type: "slider", min: -5, max: 25, axisFace: "face-3" });
    expect(slider.ok && slider.joint.axisPoint).toEqual([0, 0, 0]);
    for (const bad of [
      null,
      { ...base, name: "" },
      { ...base, name: "x".repeat(129) },
      { ...base, type: "cylindrical" },
      { ...base, part: "" },
      { ...base, axisPoint: [0, 0] },
      { ...base, axisDir: [0, 0, 0] },
      { ...base, min: 10, max: -1 },
      { ...base, min: Number.NaN },
      { ...base, partId: "" },
      { ...base, axisFace: 3 },
      { ...base, extra: true },
    ]) {
      expect(validateJoint(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("tolerantly parses joint lists with last-wins duplicate names", () => {
    const parsed = validateJoints([
      base,
      { ...base, name: "bad", min: 5, max: 1 },
      { ...base, name: "hinge", max: 90 },
      "nope",
    ]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].max).toBe(90);
    expect(validateJoints(undefined)).toEqual([]);
    expect(validateJoints({})).toEqual([]);
  });

  it("builds pose specs: degrees for revolute, normalised-direction distance for slider", () => {
    const rev = validateJoint(base).ok ? (validateJoint(base) as { ok: true; joint: Joint }).joint : ({} as Joint);
    expect(jointPoseAt(rev, 45)).toEqual({ rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 45 } });
    const slid = (validateJoint({ ...base, type: "slider", axisDir: [3, 4, 0], min: -10, max: 10 }) as { ok: true; joint: Joint }).joint;
    expect(jointPoseAt(slid, 10)).toEqual({ translate: [6, 8, 0] });
    expect(jointPoseAt(slid, -5)).toEqual({ translate: [-3, -4, 0] });
  });

  it("samples inclusive limits and validates steps", () => {
    const joint = (validateJoint(base) as { ok: true; joint: Joint }).joint;
    const sampled = jointSweepSamples(joint, 3);
    expect(sampled.ok).toBe(true);
    if (sampled.ok) {
      expect(sampled.samples.map((s) => s.parameter)).toEqual([0, 55, 110]);
      expect(sampled.samples.map((s) => s.t)).toEqual([0, 0.5, 1]);
      expect(sampled.samples[1].pose).toEqual({ rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 55 } });
    }
    expect(jointSweepSamples(joint).ok).toBe(true);
    for (const bad of [1, 65, 2.5, "3"]) {
      const r = jointSweepSamples(joint, bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/steps/);
    }
    const zero = (validateJoint({ ...base, min: 5, max: 5 }) as { ok: true; joint: Joint }).joint;
    const staticSweep = jointSweepSamples(zero, 2);
    expect(staticSweep.ok && staticSweep.samples.map((s) => s.parameter)).toEqual([5, 5]);
  });

  it("finds joints and resolves their Part id-first, never falling back to a same-named Part after a mapped deletion", () => {
    const joints = validateJoints([base, { ...base, name: "slide", type: "slider", partId: "lid-id" }]);
    expect(findJoint(joints, " slide ")?.name).toBe("slide");
    expect(findJoint(joints, "missing")).toBeUndefined();
    const lid = part("Lid", "lid-id");
    const renamed = part("Lid Renamed", "lid-id");
    expect(resolveJointPart(joints[0], [lid])?.name).toBe("Lid");
    expect(resolveJointPart(joints[1], [renamed])?.name).toBe("Lid Renamed");
    // legacy name-only joint follows current name; mapped id wins over a reused name
    expect(resolveJointPart(joints[0], [part("Other"), part("Lid")])?.name).toBe("Lid");
    expect(resolveJointPart(joints[1], [part("Slide")])).toBeUndefined();
  });
});
