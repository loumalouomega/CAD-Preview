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
export interface NamedPose {
  name: string;
  /** Rigid transform keyed by Part name at authoring time. */
  pose: PoseMap;
  /**
   * Optional stable Part-id map keyed by the same pose keys (Part.id when the
   * authoring Parts had one). On use, the id wins over the name, so a renamed
   * Part keeps its pose; if a mapped id was deleted the key is skipped rather
   * than guessed onto another same-named Part.
   */
  partIds?: Record<string, string>;
}

export type NamedPoseValidation = { ok: true; entry: NamedPose } | { ok: false; message: string };

/** Validates one named-pose sidecar entry (name + PoseMap + optional partIds). */
export function validateNamedPose(raw: unknown): NamedPoseValidation {
  if (!isPlainObject(raw)) return { ok: false, message: "named pose entry must be an object with name and pose." };
  const rawName = raw.name;
  if (typeof rawName !== "string" || rawName.trim() === "") {
    return { ok: false, message: "named pose name must be a non-empty string." };
  }
  const name = rawName.trim();
  if (name.length > 128) return { ok: false, message: "named pose name must be at most 128 characters." };
  const validated = validatePoseMap(raw.pose);
  if (!validated.ok) return { ok: false, message: validated.message };
  if (Object.keys(validated.pose).length === 0) return { ok: false, message: "named pose must contain at least one Part entry." };
  let partIds: Record<string, string> | undefined;
  if (raw.partIds !== undefined) {
    if (!isPlainObject(raw.partIds)) return { ok: false, message: "named pose partIds must be an object mapping pose keys to Part ids." };
    const ids: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw.partIds)) {
      if (typeof value === "string" && value.length > 0) ids[key] = value;
    }
    if (Object.keys(ids).length > 0) partIds = ids;
  }
  return { ok: true, entry: { name, pose: validated.pose, ...(partIds ? { partIds } : {}) } };
}

/** Tolerant parse of the sidecar's poses array: malformed entries are dropped, duplicates resolve last-wins. */
export function validateNamedPoses(raw: unknown): NamedPose[] {
  if (!Array.isArray(raw)) return [];
  const out: NamedPose[] = [];
  const indexByName = new Map<string, number>();
  for (const item of raw) {
    const result = validateNamedPose(item);
    if (!result.ok) continue;
    const at = indexByName.get(result.entry.name);
    if (at !== undefined) out[at] = result.entry;
    else {
      indexByName.set(result.entry.name, out.length);
      out.push(result.entry);
    }
  }
  return out;
}

/**
 * Resolves a stored named pose against the current Parts: stable ids win so a
 * rename survives; legacy name-only keys fall back to the current Part name;
 * deleted/unresolved parts are skipped with a warning. Output is keyed by
 * current Part names ready for `appendPoseOps`.
 */
export function resolveNamedPose(entry: NamedPose, parts: readonly Part[]): { pose: PoseMap; warnings: string[] } {
  const pose: PoseMap = {};
  const warnings: string[] = [];
  for (const [key, spec] of Object.entries(entry.pose)) {
    const id = entry.partIds?.[key];
    const part = id ? parts.find((p) => p.id === id) : parts.find((p) => p.name === key);
    if (!part) {
      warnings.push(
        id
          ? `Named pose "${entry.name}": Part id "${id}" (key "${key}") no longer exists — skipped.`
          : `Named pose "${entry.name}": Part "${key}" not found — skipped.`
      );
      continue;
    }
    pose[part.name] = spec;
  }
  return { pose, warnings };
}

/** Finds a named pose by exact trimmed name. */
export function findNamedPose(poses: readonly NamedPose[], name: string): NamedPose | undefined {
  const wanted = name.trim();
  return poses.find((p) => p.name === wanted);
}
