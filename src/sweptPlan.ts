import type { Vec3 } from "./editOps";

/**
 * Pure sweep-detection planner for `Part.meshSwept` (roadmap "Swept
 * hexahedral meshes", probe 4.13). Given one solid's classified faces, find
 * the two congruent planar end faces joined by walls ruled along one
 * direction: every other face must be a plane containing that direction or a
 * cylinder whose axis is parallel to it (a drilled hole). Anything else is
 * refused by name — never guessed.
 */
export interface SweepFaceFact {
  /** Display id for refusal messages (`face-N` of the solid-local enumeration is fine). */
  id: string;
  type: string;
  area: number;
  centre: Vec3;
  plane?: { origin: Vec3; normal: Vec3 };
  cylinderAxis?: Vec3;
}

export type SweepPlan =
  | { ok: true; endFaceIndex: number; farFaceIndex: number; dir: Vec3; length: number }
  | { ok: false; reason: string };

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  const z = (v: number): number => (v === 0 ? 0 : v);
  return l > 0 ? [z(a[0] / l), z(a[1] / l), z(a[2] / l)] : a;
};

const NORMAL_TOL = 1e-6;
const AREA_REL_TOL = 1e-7;

/** Why face `f` cannot be a wall of a sweep along `dir`, or null when it can. */
function wallProblem(f: SweepFaceFact, dir: Vec3): string | null {
  if (f.type === "plane" && f.plane) {
    return Math.abs(dot(unit(f.plane.normal), dir)) > NORMAL_TOL ? `face ${f.id} is a plane that does not contain the sweep direction` : null;
  }
  if (f.type === "cylinder" && f.cylinderAxis) {
    return Math.abs(Math.abs(dot(unit(f.cylinderAxis), dir)) - 1) > NORMAL_TOL
      ? `face ${f.id} is a cylinder whose axis is not parallel to the sweep direction`
      : null;
  }
  return `face ${f.id} is a ${f.type} surface, not a ruled wall along the sweep direction`;
}

export type Sweep = Omit<Extract<SweepPlan, { ok: true }>, "ok">;

/** Every direction the solid can be swept along, or why there is none. */
export function planSweeps(faces: readonly SweepFaceFact[]): { sweeps: Sweep[]; refusal: string } {
  const planes = faces
    .map((f, index) => ({ f, index }))
    .filter(({ f }) => f.type === "plane" && f.plane !== undefined);
  const sweeps: Sweep[] = [];
  let refusal: string | null = null;
  for (let i = 0; i < planes.length; i++) {
    for (let j = i + 1; j < planes.length; j++) {
      const A = planes[i].f;
      const B = planes[j].f;
      const na = unit(A.plane!.normal);
      const nb = unit(B.plane!.normal);
      // Surface normals, not outward ones: a cut can leave both ends pointing the same way.
      if (Math.abs(Math.abs(dot(na, nb)) - 1) > NORMAL_TOL) continue;
      const areaScale = Math.max(A.area, B.area);
      if (!(areaScale > 0) || Math.abs(A.area - B.area) > AREA_REL_TOL * areaScale) continue;
      const offset = sub(B.centre, A.centre);
      const axial = dot(offset, na);
      if (Math.abs(axial) < 1e-12) continue;
      const inPlane = Math.abs(axial) * NORMAL_TOL * 1000;
      const perpLen = Math.hypot(offset[0] - na[0] * axial, offset[1] - na[1] * axial, offset[2] - na[2] * axial);
      if (perpLen > Math.max(inPlane, 1e-7)) continue;
      const startIsA = axial > 0; // start = smaller projection on na (axial = projB − projA)
      const [start, far] = startIsA ? [planes[i].index, planes[j].index] : [planes[j].index, planes[i].index];
      const dir = unit(startIsA ? offset : [-offset[0], -offset[1], -offset[2]]);
      let problem: string | null = null;
      for (let k = 0; k < faces.length && problem === null; k++) {
        if (k !== start && k !== far) problem = wallProblem(faces[k], dir);
      }
      if (problem === null) sweeps.push({ endFaceIndex: start, farFaceIndex: far, dir, length: Math.abs(axial) });
      else refusal ??= problem;
    }
  }
  return {
    sweeps,
    refusal: refusal ?? "no pair of congruent parallel planar end faces (the solid must be a prismatic extrusion or revolution-free sweep of one face)",
  };
}

/** The first direction the solid can be swept along; a box drilled along Z is refused along X and accepted along Z. */
export function planSweep(faces: readonly SweepFaceFact[]): SweepPlan {
  const { sweeps, refusal } = planSweeps(faces);
  return sweeps.length > 0 ? { ok: true, ...sweeps[0] } : { ok: false, reason: refusal };
}
