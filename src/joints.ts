/**
 * Checking-only kinematic joints (roadmap 6.2 "Kinematic mates, named poses and
 * pose-swept clearance"): a joint connects one Part to a fixed frame by a
 * revolute rotation about `axisPoint`/`axisDir` or a slider translation along
 * `axisDir`, with limits `[min, max]` (degrees for revolute, model units for
 * slider). Joints ride the parts sidecar as an additive top-level `joints` list
 * beside `poses` — never an eighth sidecar; they reference Parts by stable id
 * first, so a Part rename follows the id while a deleted Part is reported by
 * name instead of being guessed.
 *
 * The resolved `axisPoint`/`axisDir` vectors are authoritative and stored in
 * the sidecar, so the joint stays stable across edits and topology renumbering
 * — optional `axisFace` is provenance only (it is never re-read or
 * re-projected, so a later face-id renumbering can never move a joint's axis
 * silently).
 *
 * Pure (no WASM, no vscode, no DOM), unit-testable headless.
 */
import type { Vec3 } from "./editOps";
import type { Part } from "./protocol";
import type { PoseSpec } from "./poseTransforms";

export type JointType = "revolute" | "slider";

export interface Joint {
  name: string;
  type: JointType;
  /** Authored Part name (resolved by `partId` first when present). */
  part: string;
  /** Stable Part.id when the Part existed at authoring time. */
  partId?: string;
  /** Rotation centre (revolute) / translation origin (slider; unused mathematically). */
  axisPoint: Vec3;
  /** Rotation axis or translation direction; non-zero. For a slider, limits are distances along the normalised direction. */
  axisDir: Vec3;
  /** Limits: degrees for revolute, model units for slider; min <= max. */
  min: number;
  max: number;
  /** Optional provenance face id; never re-resolved, so it cannot move the axis. */
  axisFace?: string;
}

export type JointValidation = { ok: true; joint: Joint } | { ok: false; message: string };

const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isFiniteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => isFiniteNum(n));
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Validates one joint definition; rejects unknown keys so typos fail loudly at authoring time. */
export function validateJoint(raw: unknown): JointValidation {
  if (!isPlainObject(raw)) return { ok: false, message: "joint must be an object." };
  for (const key of Object.keys(raw)) {
    if (!["name", "type", "part", "partId", "axisPoint", "axisDir", "min", "max", "axisFace"].includes(key)) {
      return { ok: false, message: `joint has unknown key "${key}".` };
    }
  }
  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    return { ok: false, message: "joint name must be a non-empty string." };
  }
  const name = raw.name.trim();
  if (name.length > 128) return { ok: false, message: "joint name must be at most 128 characters." };
  if (raw.type !== "revolute" && raw.type !== "slider") {
    return { ok: false, message: `joint type must be "revolute" or "slider" (got ${JSON.stringify(raw.type)}).` };
  }
  if (typeof raw.part !== "string" || raw.part.trim() === "") {
    return { ok: false, message: "joint part must name a Part (non-empty string)." };
  }
  const part = raw.part.trim();
  if (raw.partId !== undefined && (typeof raw.partId !== "string" || raw.partId.length === 0)) {
    return { ok: false, message: "joint partId must be a non-empty string when present." };
  }
  const axisPoint = raw.axisPoint === undefined ? ([0, 0, 0] as Vec3) : raw.axisPoint;
  if (!isFiniteVec3(axisPoint)) return { ok: false, message: "joint axisPoint must be three finite numbers." };
  if (!isFiniteVec3(raw.axisDir)) return { ok: false, message: "joint axisDir must be three finite numbers." };
  const axisLen = Math.hypot(raw.axisDir[0], raw.axisDir[1], raw.axisDir[2]);
  if (axisLen <= 1e-12) return { ok: false, message: "joint axisDir must be non-zero." };
  if (!isFiniteNum(raw.min) || !isFiniteNum(raw.max)) {
    return { ok: false, message: "joint min and max must be finite numbers (degrees for revolute, length for slider)." };
  }
  if (raw.min > raw.max) return { ok: false, message: `joint min (${raw.min}) must not exceed max (${raw.max}).` };
  if (raw.axisFace !== undefined && (typeof raw.axisFace !== "string" || raw.axisFace.trim() === "")) {
    return { ok: false, message: "joint axisFace must be a non-empty string when present." };
  }
  return {
    ok: true,
    joint: {
      name,
      type: raw.type,
      part,
      ...(raw.partId ? { partId: raw.partId } : {}),
      axisPoint: [...axisPoint] as Vec3,
      axisDir: [...raw.axisDir] as Vec3,
      min: raw.min,
      max: raw.max,
      ...(raw.axisFace ? { axisFace: raw.axisFace.trim() } : {}),
    },
  };
}

/** Tolerant parse of the sidecar's joints array: malformed entries dropped, duplicate names resolve last-wins. */
export function validateJoints(raw: unknown): Joint[] {
  if (!Array.isArray(raw)) return [];
  const out: Joint[] = [];
  const byName = new Map<string, number>();
  for (const item of raw) {
    const result = validateJoint(item);
    if (!result.ok) continue;
    const at = byName.get(result.joint.name);
    if (at !== undefined) out[at] = result.joint;
    else {
      byName.set(result.joint.name, out.length);
      out.push(result.joint);
    }
  }
  return out;
}

export function findJoint(joints: readonly Joint[], name: string): Joint | undefined {
  const wanted = name.trim();
  return joints.find((j) => j.name === wanted);
}

/**
 * Resolves a joint's Part: stable `partId` first (renames survive), then the
 * authored Part name for legacy entries. A deleted mapped id returns undefined
 * rather than guessing a same-named Part.
 */
export function resolveJointPart(joint: Joint, parts: readonly Part[]): Part | undefined {
  if (joint.partId) return parts.find((p) => p.id === joint.partId);
  return parts.find((p) => p.name === joint.part);
}

/** PoseSpec for one parameter value: rotation in degrees for revolute, distance along the normalised axisDir for slider. */
export function jointPoseAt(joint: Joint, parameter: number): PoseSpec {
  if (!isFiniteNum(parameter)) throw new Error("joint parameter must be a finite number.");
  if (joint.type === "revolute") {
    return {
      rotate: {
        axisPoint: [...joint.axisPoint] as Vec3,
        axisDir: [...joint.axisDir] as Vec3,
        angleDeg: parameter,
      },
    };
  }
  const len = Math.hypot(joint.axisDir[0], joint.axisDir[1], joint.axisDir[2]);
  const clean = (n: number): number => (n === 0 ? 0 : n);
  return {
    translate: [
      clean((joint.axisDir[0] / len) * parameter),
      clean((joint.axisDir[1] / len) * parameter),
      clean((joint.axisDir[2] / len) * parameter),
    ],
  };
}

export interface JointSweepSample {
  index: number;
  t: number;
  parameter: number;
  pose: PoseSpec;
}

/** Samples `steps` evenly spaced parameter values across `[joint.min, joint.max]`, inclusive endpoints. */
export function jointSweepSamples(joint: Joint, stepsRaw?: unknown): { ok: true; steps: number; samples: JointSweepSample[] } | { ok: false; message: string } {
  const steps = stepsRaw === undefined ? 5 : stepsRaw;
  if (typeof steps !== "number" || !Number.isInteger(steps) || steps < 2 || steps > 64) {
    return { ok: false, message: `steps must be an integer between 2 and 64 (got ${String(stepsRaw)}).` };
  }
  const samples: JointSweepSample[] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const parameter = joint.min + (joint.max - joint.min) * t;
    samples.push({ index: i, t, parameter, pose: jointPoseAt(joint, parameter) });
  }
  return { ok: true, steps, samples };
}
