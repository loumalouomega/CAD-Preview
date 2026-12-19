/**
 * Kinematic pose transforms for checking-only assembly analysis (roadmap
 * "Kinematic mates, named poses and pose-swept clearance"): a pose is a map
 * from Part name to an optional rigid rotation about an axis plus an optional
 * translation, appended to a copy of the op list as ordinary `rotate` /
 * `translate` ops targeting that Part's volumes. Nothing is stored, nothing
 * mutates the document's op list, and solid ids keep their enumeration order
 * across rigid transforms — so collision/clearance tools can evaluate another
 * pose without rewriting the model.
 *
 * Pure (no WASM, no vscode, no DOM) so validation, op building and sweep
 * sampling are unit-testable headless.
 */
import type { EditOp, Vec3 } from "./editOps";
import type { Part } from "./protocol";

export interface PoseRotation {
  axisPoint: Vec3;
  axisDir: Vec3;
  angleDeg: number;
}

export interface PoseSpec {
  /** Applied after `rotate` when both are present. */
  translate?: Vec3;
  /** Right-handed rotation about the point/axis, degrees. */
  rotate?: PoseRotation;
}

export type PoseMap = Record<string, PoseSpec>;

export type PoseValidation = { ok: true; pose: PoseMap; warnings: string[] } | { ok: false; message: string };

const isFiniteVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function validatePoseMap(raw: unknown): PoseValidation {
  if (!isPlainObject(raw)) return { ok: false, message: "pose must be an object mapping Part names to {rotate?, translate?}." };
  const pose: PoseMap = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!isPlainObject(value)) return { ok: false, message: `pose["${name}"] must be an object with rotate and/or translate.` };
    for (const key of Object.keys(value)) {
      if (key !== "rotate" && key !== "translate") {
        return { ok: false, message: `pose["${name}"] has unknown key "${key}" (only rotate and translate are accepted).` };
      }
    }
    let rotate: PoseRotation | undefined;
    if (value.rotate !== undefined) {
      const r = value.rotate;
      if (!isPlainObject(r)) return { ok: false, message: `pose["${name}"].rotate must be {axisPoint, axisDir, angleDeg}.` };
      if (!isFiniteVec3(r.axisPoint)) return { ok: false, message: `pose["${name}"].rotate.axisPoint must be three finite numbers.` };
      if (!isFiniteVec3(r.axisDir)) return { ok: false, message: `pose["${name}"].rotate.axisDir must be three finite numbers.` };
      if (Math.hypot(r.axisDir[0], r.axisDir[1], r.axisDir[2]) <= 1e-12) {
        return { ok: false, message: `pose["${name}"].rotate.axisDir must be non-zero.` };
      }
      if (typeof r.angleDeg !== "number" || !Number.isFinite(r.angleDeg)) {
        return { ok: false, message: `pose["${name}"].rotate.angleDeg must be a finite number.` };
      }
      rotate = { axisPoint: [...r.axisPoint] as Vec3, axisDir: [...r.axisDir] as Vec3, angleDeg: r.angleDeg };
    }
    let translate: Vec3 | undefined;
    if (value.translate !== undefined) {
      if (!isFiniteVec3(value.translate)) return { ok: false, message: `pose["${name}"].translate must be three finite numbers.` };
      translate = [...value.translate] as Vec3;
    }
    if (!rotate && !translate) {
      return { ok: false, message: `pose["${name}"] must include rotate and/or translate.` };
    }
    pose[name] = { ...(rotate ? { rotate } : {}), ...(translate ? { translate } : {}) };
  }
  return { ok: true, pose, warnings: [] };
}

/** Rigid transform ops for one Part in a fixed order: rotate, then translate. */
export function poseOpsForPart(part: Part, spec: PoseSpec): EditOp[] {
  const ops: EditOp[] = [];
  const targets = [...part.volumes];
  if (spec.rotate) {
    ops.push({
      op: "rotate",
      targets,
      axisPoint: [...spec.rotate.axisPoint] as Vec3,
      axisDir: [...spec.rotate.axisDir] as Vec3,
      angleDeg: spec.rotate.angleDeg,
    });
  }
  if (spec.translate) {
    ops.push({ op: "translate", targets, vec: [...spec.translate] as Vec3 });
  }
  return ops;
}

/**
 * Returns a NEW ops array with pose transforms appended for each named Part.
 * Parts that do not resolve (unknown name / no assigned volumes) are skipped
 * with a warning, the same graceful convention as the interference tools.
 */
export function appendPoseOps(
  ops: readonly EditOp[],
  parts: readonly Part[],
  pose: PoseMap
): { ops: EditOp[]; movedParts: string[]; warnings: string[] } {
  const out = [...ops];
  const movedParts: string[] = [];
  const warnings: string[] = [];
  for (const [name, spec] of Object.entries(pose)) {
    const part = parts.find((p) => p.name === name);
    if (!part) {
      warnings.push(`Pose: Part "${name}" not found — skipped.`);
      continue;
    }
    if (part.volumes.length === 0) {
      warnings.push(`Pose: Part "${name}" has no assigned solids (volumes) — skipped.`);
      continue;
    }
    out.push(...poseOpsForPart(part, spec));
    movedParts.push(name);
  }
  return { ops: out, movedParts, warnings };
}

export interface PoseRotateSweep {
  axisPoint: Vec3;
  axisDir: Vec3;
  fromDeg: number;
  toDeg: number;
}

export interface PoseTranslateSweep {
  from: Vec3;
  to: Vec3;
}

export interface PoseSweepSpec {
  rotate?: PoseRotateSweep;
  translate?: PoseTranslateSweep;
}

export interface PoseSample {
  index: number;
  /** 0..1 interpolation fraction (0 at the first pose, 1 at the last). */
  t: number;
  /** Rotation angle in degrees, or translated vector for a translation sweep. */
  parameter: number | Vec3;
  pose: PoseSpec;
}

export function validatePoseSweep(raw: unknown, stepsRaw?: unknown): { ok: true; sweep: PoseSweepSpec; steps: number } | { ok: false; message: string } {
  if (!isPlainObject(raw)) return { ok: false, message: "sweep must be {rotate | translate}." };
  const hasRotate = raw.rotate !== undefined;
  const hasTranslate = raw.translate !== undefined;
  if (hasRotate === hasTranslate) return { ok: false, message: "sweep needs exactly one of rotate or translate." };
  let rotate: PoseRotateSweep | undefined;
  let translate: PoseTranslateSweep | undefined;
  if (hasRotate) {
    const r = raw.rotate;
    if (!isPlainObject(r)) return { ok: false, message: "sweep.rotate must be {axisPoint, axisDir, fromDeg, toDeg}." };
    if (!isFiniteVec3(r.axisPoint)) return { ok: false, message: "sweep.rotate.axisPoint must be three finite numbers." };
    if (!isFiniteVec3(r.axisDir)) return { ok: false, message: "sweep.rotate.axisDir must be three finite numbers." };
    if (Math.hypot(r.axisDir[0], r.axisDir[1], r.axisDir[2]) <= 1e-12) return { ok: false, message: "sweep.rotate.axisDir must be non-zero." };
    if (typeof r.fromDeg !== "number" || !Number.isFinite(r.fromDeg) || typeof r.toDeg !== "number" || !Number.isFinite(r.toDeg)) {
      return { ok: false, message: "sweep.rotate.fromDeg and toDeg must be finite numbers." };
    }
    rotate = { axisPoint: [...r.axisPoint] as Vec3, axisDir: [...r.axisDir] as Vec3, fromDeg: r.fromDeg, toDeg: r.toDeg };
  } else {
    const t = raw.translate;
    if (!isPlainObject(t)) return { ok: false, message: "sweep.translate must be {from, to}." };
    if (!isFiniteVec3(t.from) || !isFiniteVec3(t.to)) return { ok: false, message: "sweep.translate.from and to must be three finite numbers each." };
    translate = { from: [...t.from] as Vec3, to: [...t.to] as Vec3 };
  }
  const steps = stepsRaw === undefined ? 5 : stepsRaw;
  if (typeof steps !== "number" || !Number.isInteger(steps) || steps < 2 || steps > 64) {
    return { ok: false, message: `steps must be an integer between 2 and 64 (got ${String(stepsRaw)}).` };
  }
  return { ok: true, sweep: { ...(rotate ? { rotate } : {}), ...(translate ? { translate } : {}) }, steps };
}

export function poseSweepSamples(sweep: PoseSweepSpec, steps: number): PoseSample[] {
  const out: PoseSample[] = [];
  const n = Math.max(2, Math.round(steps));
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    if (sweep.rotate) {
      const deg = sweep.rotate.fromDeg + (sweep.rotate.toDeg - sweep.rotate.fromDeg) * t;
      out.push({
        index: i,
        t,
        parameter: deg,
        pose: { rotate: { axisPoint: [...sweep.rotate.axisPoint] as Vec3, axisDir: [...sweep.rotate.axisDir] as Vec3, angleDeg: deg } },
      });
    } else if (sweep.translate) {
      const { from, to } = sweep.translate;
      const vec: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
      out.push({ index: i, t, parameter: vec, pose: { translate: vec } });
    }
  }
  return out;
}
