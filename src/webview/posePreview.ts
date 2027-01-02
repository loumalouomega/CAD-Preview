import * as THREE from "three";
import { outlinesOf } from "./explodePreview";
import type { Part } from "../protocol";
import type { PoseMap, PoseSpec, PoseRotation } from "../poseTransforms";

/**
 * Viewer-side named-pose preview (roadmap 6.2 "Kinematic mates, named poses
 * and pose-swept clearance"): applies a stored `PoseMap` to the top-level
 * solid groups of the displayed model for inspection only. Display-only and
 * session-only — nothing is written to `.edits.json`, no op is committed, and
 * any rebuild of the model (`setModel`) drops the preview. The geometric
 * transform is the exact affine `rotate` then `translate` a checking pose
 * uses (see `poseTransforms.ts`): p' = R(p − axisPoint) + axisPoint + translate.
 */
export interface PosePreviewBase {
  solidId: string;
  object: THREE.Object3D;
  basePosition: THREE.Vector3;
  baseQuaternion: THREE.Quaternion;
}

export interface PosePreviewResult {
  movedParts: string[];
  movedSolids: string[];
  warnings: string[];
}

/** Snapshots the pristine transform of every top-level solid group (`userData.groupId`) and of its edges and points. */
export function capturePosePreview(root: THREE.Object3D): PosePreviewBase[] {
  const bases: PosePreviewBase[] = [];
  for (const child of root.children) {
    const solidId = typeof child.userData?.groupId === "string" ? (child.userData.groupId as string) : null;
    if (!solidId) continue;
    for (const object of [child, ...outlinesOf(root, solidId)]) {
      bases.push({ solidId, object, basePosition: object.position.clone(), baseQuaternion: object.quaternion.clone() });
    }
  }
  return bases;
}

/** Restores every captured solid group to its pristine transform. */
export function resetPosePreview(bases: readonly PosePreviewBase[]): void {
  for (const base of bases) {
    base.object.position.copy(base.basePosition);
    base.object.quaternion.copy(base.baseQuaternion);
  }
}

function rotationQuaternion(rotate: PoseRotation): THREE.Quaternion {
  const axis = new THREE.Vector3(rotate.axisDir[0], rotate.axisDir[1], rotate.axisDir[2]);
  if (axis.lengthSq() <= 1e-24) return new THREE.Quaternion();
  axis.normalize();
  return new THREE.Quaternion().setFromAxisAngle(axis, (rotate.angleDeg * Math.PI) / 180);
}

/**
 * The left-multiplied affine of one PoseSpec: quaternion rotation plus a
 * translation that already contains the axis-point pivot compensation and the
 * optional translate delta (rotate first, then translate).
 */
export function poseAffine(spec: PoseSpec): { quaternion: THREE.Quaternion; translation: THREE.Vector3 } {
  const quaternion = spec.rotate ? rotationQuaternion(spec.rotate) : new THREE.Quaternion();
  const translation = new THREE.Vector3(0, 0, 0);
  if (spec.rotate) {
    const axisPoint = new THREE.Vector3(spec.rotate.axisPoint[0], spec.rotate.axisPoint[1], spec.rotate.axisPoint[2]);
    translation.add(axisPoint.clone().sub(axisPoint.clone().applyQuaternion(quaternion)));
  }
  if (spec.translate) {
    translation.add(new THREE.Vector3(spec.translate[0], spec.translate[1], spec.translate[2]));
  }
  return { quaternion, translation };
}

/**
 * Resets to the captured bases, then applies each Part entry of `pose` to the
 * top-level groups whose `groupId` is one of that Part's `volumes`. Parts with
 * no assigned solids are skipped with a warning (the same graceful convention
 * `appendPoseOps` follows kernel-side).
 */
export function applyPosePreview(
  bases: readonly PosePreviewBase[],
  parts: readonly Part[],
  pose: PoseMap
): PosePreviewResult {
  resetPosePreview(bases);
  const movedParts: string[] = [];
  const movedSolids = new Set<string>();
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
    const { quaternion, translation } = poseAffine(spec);
    let moved = false;
    for (const volume of part.volumes) {
      for (const base of bases) {
        if (base.solidId !== volume) continue;
        base.object.position.copy(base.basePosition).applyQuaternion(quaternion).add(translation);
        base.object.quaternion.copy(quaternion).multiply(base.baseQuaternion);
        movedSolids.add(volume);
        moved = true;
      }
    }
    if (moved) movedParts.push(name);
    else warnings.push(`Pose: Part "${name}" matched no displayed solid (volumes: ${part.volumes.join(", ")}).`);
  }
  return { movedParts, movedSolids: [...movedSolids], warnings };
}
