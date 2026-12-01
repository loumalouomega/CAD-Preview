/**
 * Pure geometry helpers for "Axis and centre from a round feature" (roadmap 2.57).
 *
 * Extracts an axis (point, unit direction, radius) from:
 * - B-rep cylindrical, conical, and toroidal faces (`EntityFacts.surfaceParams`)
 * - B-rep circular edges (`EntityFacts.curveParams`)
 * - Mesh region cylinder fits (`MeshRegionFit`, labelled `fitted: true` with residual)
 *
 * And derives the three actions offered by the inspector card / Region Fit panel:
 * 1. Construction plane normal to or containing the axis (`planeFromAxis`)
 * 2. Rotate op form prefill (`{ axisPoint, axisDir }`)
 * 3. Align this axis to X / Y / Z via a recorded `rotate` op (`alignAxisRotation`)
 *
 * Pure, DOM-free, OCCT-free, THREE-free.
 */

import type { RotateOp, Vec3 } from "./editOps";
import type { EntityFacts } from "./entityFacts";
import type { MeshRegionFit } from "./fitMapping";
import type { ConstructionPlane } from "./protocol";

export type PrincipalAxis = "X" | "Y" | "Z";

export interface FeatureAxis {
  /** A point on the axis (model mm). */
  point: Vec3;
  /** Unit axis direction. */
  direction: Vec3;
  /** Characteristic radius in mm (cylinder/circle radius, cone refRadius, torus majorRadius). */
  radius: number;
  /** Human-readable source label, e.g. "Cylindrical face", "Circular edge", "Fitted cylinder". */
  sourceLabel: string;
  /** True when derived from a mesh region fit rather than exact B-rep. */
  fitted: boolean;
  /** Residual in mm when `fitted === true`. */
  residual?: number | null;
  /** Relative residual fraction when `fitted === true`. */
  residualFrac?: number | null;
}

const PRINCIPAL_VECS: Record<PrincipalAxis, Vec3> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};

function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize(v: Vec3): Vec3 | null {
  const len = norm(v);
  if (!Number.isFinite(len) || len <= 1e-12) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Extracts an exact axis from B-rep `EntityFacts`, or `null` if the entity has no round axis. */
export function axisFromEntityFacts(facts: EntityFacts): FeatureAxis | null {
  if (facts.surfaceParams) {
    const p = facts.surfaceParams;
    if (p.kind === "cylinder") {
      const direction = normalize(p.axisDirection);
      if (!direction) return null;
      return { point: p.axisLocation, direction, radius: p.radius, sourceLabel: "Cylindrical face", fitted: false };
    }
    if (p.kind === "cone") {
      const direction = normalize(p.axisDirection);
      if (!direction) return null;
      return { point: p.axisLocation, direction, radius: p.refRadius, sourceLabel: "Conical face", fitted: false };
    }
    if (p.kind === "torus") {
      const direction = normalize(p.axisDirection);
      if (!direction) return null;
      return { point: p.axisLocation, direction, radius: p.majorRadius, sourceLabel: "Toroidal face", fitted: false };
    }
  }
  if (facts.curveParams && facts.curveParams.kind === "circle") {
    const direction = normalize(facts.curveParams.axisDirection);
    if (!direction) return null;
    return {
      point: facts.curveParams.center,
      direction,
      radius: facts.curveParams.radius,
      sourceLabel: "Circular edge",
      fitted: false,
    };
  }
  return null;
}

/** Extracts a fitted axis from a `MeshRegionFit` cylinder candidate, or `null` if none exists. */
export function axisFromMeshRegionFit(fit: MeshRegionFit): FeatureAxis | null {
  const c = fit.candidates.find((x) => x.kind === "cylinder");
  if (!c || c.primitive.kind !== "cylinder") return null;
  const direction = normalize(c.primitive.axis);
  if (!direction) return null;
  return {
    point: c.primitive.base,
    direction,
    radius: c.primitive.radius,
    sourceLabel: "Fitted cylinder",
    fitted: true,
    residual: c.residual,
    residualFrac: c.residualFrac,
  };
}

/**
 * Builds a construction plane either perpendicular to (`mode: "normal"`) or
 * containing (`mode: "through"`) `axis`.
 */
export function planeFromAxis(
  axis: FeatureAxis,
  mode: "normal" | "through",
  name: string,
  derivedFrom?: string
): Omit<ConstructionPlane, "id"> {
  const d = normalize(axis.direction) ?? [0, 0, 1];
  if (mode === "normal") {
    return {
      name,
      point: [...axis.point] as Vec3,
      normal: d,
      derivedFrom: derivedFrom ?? (axis.fitted ? "fitted axis (normal)" : "round feature axis (normal)"),
    };
  }
  // Choose the coordinate axis least parallel to `d` so `cross(d, ref)` is well-conditioned.
  const absX = Math.abs(d[0]);
  const absY = Math.abs(d[1]);
  const absZ = Math.abs(d[2]);
  const ref: Vec3 = absX <= absY && absX <= absZ ? [1, 0, 0] : absY <= absZ ? [0, 1, 0] : [0, 0, 1];
  const n = normalize(cross(d, ref)) ?? [0, 1, 0];
  return {
    name,
    point: [...axis.point] as Vec3,
    normal: n,
    derivedFrom: derivedFrom ?? (axis.fitted ? "fitted axis (through)" : "round feature axis (through)"),
  };
}

export type AlignAxisResult =
  | { alreadyAligned: true }
  | { alreadyAligned: false; op: RotateOp; angleDeg: number };

/**
 * Computes the minimal-angle `RotateOp` through `axis.point` that aligns
 * `axis.direction` with the nearest of `+target` or `-target`.
 *
 * Uses the right-hand rule matching OCCT's `gp_Trsf.SetRotation_1(gp_Ax1_2(pt, dir), rad)`:
 * rotating `d` about `normalize(cross(d, goal))` by `+acos(dot(d, goal))` maps `d` onto `goal`.
 */
export function alignAxisRotation(
  axis: FeatureAxis,
  target: PrincipalAxis,
  targets: string[]
): AlignAxisResult {
  const d = normalize(axis.direction);
  if (!d) return { alreadyAligned: true };
  const baseGoal = PRINCIPAL_VECS[target];
  const rawDot = dot(d, baseGoal);
  // Align the infinite axis line to the nearer of +target / -target (angle <= 90 deg).
  const goal: Vec3 = rawDot >= 0 ? baseGoal : [-baseGoal[0], -baseGoal[1], -baseGoal[2]];
  const cosAngle = Math.min(1, Math.max(-1, dot(d, goal)));
  const angleRad = Math.acos(cosAngle);
  if (angleRad <= 1e-9) return { alreadyAligned: true };

  const rotAxis = normalize(cross(d, goal));
  if (!rotAxis) return { alreadyAligned: true };
  const angleDeg = (angleRad * 180) / Math.PI;
  return {
    alreadyAligned: false,
    angleDeg,
    op: {
      op: "rotate",
      targets: [...targets],
      axisPoint: [...axis.point] as Vec3,
      axisDir: rotAxis,
      angleDeg,
    },
  };
}
