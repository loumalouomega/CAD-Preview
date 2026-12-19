import { describe, it, expect } from "vitest";
import type { Part } from "./protocol";
import {
  appendPoseOps,
  findNamedPose,
  poseOpsForPart,
  poseSweepSamples,
  resolveNamedPose,
  validateNamedPose,
  validateNamedPoses,
  validatePoseMap,
  validatePoseSweep,
} from "./poseTransforms";

const part = (name: string, volumes: string[]): Part => ({
  name,
  color: "#abcdef",
  volumes,
  surfaces: [],
  lines: [],
  points: [],
});

describe("validatePoseMap", () => {
  it("normalizes rotate/translate entries and copies their vectors", () => {
    const raw = {
      Lid: { rotate: { axisPoint: [0, 0, 10], axisDir: [1, 0, 0], angleDeg: 90 }, translate: [0, 0, 5] },
      Base: { translate: [1, 2, 3] },
    };
    const result = validatePoseMap(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pose).toEqual(raw);
    expect(result.pose.Lid.rotate?.axisPoint).not.toBe(raw.Lid.rotate.axisPoint);
    expect(result.pose.Lid.translate).not.toBe(raw.Lid.translate);
  });

  it("rejects non-objects, unknown keys, zero axes and empty poses before any kernel work", () => {
    for (const bad of [null, [], "x", 3, { A: null }, { A: [] }]) {
      expect(validatePoseMap(bad).ok).toBe(false);
    }
    expect(validatePoseMap({ A: { scale: [1, 1, 1] } })).toMatchObject({ ok: false, message: expect.stringMatching(/unknown key "scale"/) });
    expect(validatePoseMap({ A: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 0], angleDeg: 10 } } })).toMatchObject({ ok: false, message: expect.stringMatching(/non-zero/) });
    expect(validatePoseMap({ A: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: "x" } } })).toMatchObject({ ok: false, message: expect.stringMatching(/angleDeg/) });
    expect(validatePoseMap({ A: { translate: [1, 2] } })).toMatchObject({ ok: false, message: expect.stringMatching(/three finite numbers/) });
    expect(validatePoseMap({ A: {} })).toMatchObject({ ok: false, message: expect.stringMatching(/rotate and\/or translate/) });
  });
});

describe("poseOpsForPart / appendPoseOps", () => {
  it("emits rotate before translate, targeting copies of the Part's volumes", () => {
    const p = part("Lid", ["solid-1", "solid-2"]);
    const ops = poseOpsForPart(p, {
      rotate: { axisPoint: [0, 0, 1], axisDir: [0, 1, 0], angleDeg: 45 },
      translate: [2, 0, 0],
    });
    expect(ops).toEqual([
      { op: "rotate", targets: ["solid-1", "solid-2"], axisPoint: [0, 0, 1], axisDir: [0, 1, 0], angleDeg: 45 },
      { op: "translate", targets: ["solid-1", "solid-2"], vec: [2, 0, 0] },
    ]);
    const rotateOp = ops[0];
    if (rotateOp.op !== "rotate") throw new Error("expected rotate op");
    expect(rotateOp.targets).not.toBe(p.volumes);
  });

  it("appends to a copy without mutating the base list, and warns/skips unresolved Parts", () => {
    const base = [{ op: "addBox" as const, center: [0, 0, 0] as [number, number, number], size: [1, 1, 1] as [number, number, number] }];
    const parts = [part("Lid", ["solid-1"]), part("Empty", [])];
    const posed = appendPoseOps(base, parts, {
      Lid: { translate: [0, 0, 10] },
      Ghost: { translate: [1, 0, 0] },
      Empty: { translate: [0, 1, 0] },
    });
    expect(base).toHaveLength(1);
    expect(posed.ops).toHaveLength(2);
    expect(posed.ops[1]).toEqual({ op: "translate", targets: ["solid-1"], vec: [0, 0, 10] });
    expect(posed.movedParts).toEqual(["Lid"]);
    expect(posed.warnings).toEqual([
      'Pose: Part "Ghost" not found — skipped.',
      'Pose: Part "Empty" has no assigned solids (volumes) — skipped.',
    ]);
  });
});

describe("validatePoseSweep / poseSweepSamples", () => {
  it("requires exactly one of rotate/translate and 2–64 integer steps", () => {
    const rotate = { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], fromDeg: 0, toDeg: 90 };
    const translate = { from: [0, 0, 0], to: [0, 0, 10] };
    expect(validatePoseSweep({}, 5)).toMatchObject({ ok: false, message: expect.stringMatching(/exactly one/) });
    expect(validatePoseSweep({ rotate, translate }, 5)).toMatchObject({ ok: false, message: expect.stringMatching(/exactly one/) });
    expect(validatePoseSweep({ rotate }, 1)).toMatchObject({ ok: false, message: expect.stringMatching(/steps/) });
    expect(validatePoseSweep({ rotate }, 65)).toMatchObject({ ok: false, message: expect.stringMatching(/steps/) });
    expect(validatePoseSweep({ rotate }, 2.5)).toMatchObject({ ok: false, message: expect.stringMatching(/steps/) });
    expect(validatePoseSweep({ rotate })).toMatchObject({ ok: true, steps: 5 });
    expect(validatePoseSweep({ rotate: { ...rotate, axisDir: [0, 0, 0] } }, 5)).toMatchObject({ ok: false, message: expect.stringMatching(/non-zero/) });
    expect(validatePoseSweep({ rotate: { ...rotate, fromDeg: NaN } }, 5)).toMatchObject({ ok: false, message: expect.stringMatching(/finite/) });
    expect(validatePoseSweep({ translate: { from: [0, 0, 0], to: [1, 2] } }, 5)).toMatchObject({ ok: false, message: expect.stringMatching(/three finite numbers/) });
  });

  it("samples rotation degrees and translation vectors inclusively and evenly", () => {
    const rot = validatePoseSweep({ rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], fromDeg: 0, toDeg: 90 } }, 4);
    expect(rot.ok).toBe(true);
    if (!rot.ok) return;
    const r = poseSweepSamples(rot.sweep, rot.steps);
    expect(r.map((s) => s.index)).toEqual([0, 1, 2, 3]);
    expect(r.map((s) => s.t)).toEqual([0, 1 / 3, 2 / 3, 1]);
    expect(r.map((s) => s.parameter)).toEqual([0, 30, 60, 90]);
    expect(r[3].pose).toEqual({ rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 } });
    expect(r[0].pose).not.toBe(r[1].pose);

    const tr = validatePoseSweep({ translate: { from: [0, 0, 0], to: [0, 0, 20] } }, 3);
    expect(tr.ok).toBe(true);
    if (!tr.ok) return;
    const t = poseSweepSamples(tr.sweep, tr.steps);
    expect(t.map((s) => s.parameter)).toEqual([[0, 0, 0], [0, 0, 10], [0, 0, 20]]);
    expect(t.map((s) => s.pose)).toEqual([
      { translate: [0, 0, 0] },
      { translate: [0, 0, 10] },
      { translate: [0, 0, 20] },
    ]);
  });
});

describe("named poses", () => {
  it("validates entries, trims names, filters partIds and tolerantly parses duplicate names last-wins", () => {
    const good = validateNamedPose({
      name: "  open  ",
      pose: { Lid: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 } } },
      partIds: { Lid: "id-lid", bad: 3 },
    });
    expect(good).toEqual({
      ok: true,
      entry: {
        name: "open",
        pose: { Lid: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 } } },
        partIds: { Lid: "id-lid" },
      },
    });
    expect(validateNamedPose({ name: "", pose: {} }).ok).toBe(false);
    expect(validateNamedPose({ name: "x", pose: { A: {} } }).ok).toBe(false);
    const parsed = validateNamedPoses([
      { name: "open", pose: { A: { translate: [0, 0, 1] } } },
      { name: "bad", pose: {} },
      { name: "open", pose: { A: { translate: [0, 0, 2] } }, partIds: { A: "a-id" } },
      "nope",
    ]);
    expect(parsed).toEqual([
      { name: "open", pose: { A: { translate: [0, 0, 2] } }, partIds: { A: "a-id" } },
    ]);
    expect(findNamedPose(parsed, " open ")?.partIds).toEqual({ A: "a-id" });
  });

  it("resolves by stable Part id across renames, falls back to legacy names, and skips deleted mapped ids", () => {
    const parts: Part[] = [
      { ...part("LidRenamed", ["solid-1"]), id: "lid-id" },
      { ...part("Base", ["solid-0"]), id: "base-id" },
      { ...part("NewWithOldName", ["solid-2"]), id: "new-id" },
    ];
    const entry = {
      name: "open",
      pose: {
        Lid: { translate: [0, 0, 10] as [number, number, number] },
        Base: { translate: [1, 0, 0] as [number, number, number] },
        Deleted: { translate: [2, 0, 0] as [number, number, number] },
        NewWithOldName: { translate: [3, 0, 0] as [number, number, number] },
      },
      partIds: { Lid: "lid-id", Base: "base-id", Deleted: "deleted-id" },
    };
    const resolved = resolveNamedPose(entry, parts);
    expect(resolved.pose).toEqual({
      LidRenamed: { translate: [0, 0, 10] },
      Base: { translate: [1, 0, 0] },
      NewWithOldName: { translate: [3, 0, 0] },
    });
    expect(resolved.warnings).toEqual([
      'Named pose "open": Part id "deleted-id" (key "Deleted") no longer exists — skipped.',
    ]);
  });
});
