/**
 * Section properties of a planar face (roadmap "Section properties for
 * profiles and frame members", probe 3.25): principal second moments and
 * axis angle derived from the centroidal inertia tensor `GProp_GProps`
 * already returns. Pure — the kernel passes (area, centre of mass, 3D
 * tensor, face normal) and gets the 2D decomposition back.
 *
 * Probe-verified facts this relies on: `MatrixOfInertia()` is CENTROIDAL
 * in this build (no parallel-axis shift may be applied), and the 2D
 * tensor is the projection e_aᵀ M e_b onto a face-plane basis. The
 * principal angle is the direction of the MAX principal axis from e1,
 * raw in (−90°, 90°].
 */

export type V3 = [number, number, number];

export interface SectionProperties {
  areaMm2: number;
  centroid: V3;
  /** Face-plane basis the principal angle is measured from (right-handed with `normal`). */
  basisE1: V3;
  basisE2: V3;
  normal: V3;
  /** Smaller principal second moment (mm⁴). */
  principalMinMm4: number;
  /** Larger principal second moment (mm⁴). */
  principalMaxMm4: number;
  /** Direction of the MAX principal axis from basisE1, degrees in (−90°, 90°]. */
  principalAngleDeg: number;
  /** Thin-walled torsion estimate — not computed for a bare face (needs a built-up section decomposition); always null here. */
  torsionEstimateMm4: null;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

/** Face-plane basis: e1 from the global-X seed projection (global-Y fallback), e2 = n × e1. */
export function sectionPlaneBasis(normal: V3): { e1: V3; e2: V3 } {
  const n = norm(normal);
  const seed: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(sub(seed, mul(n, dot(seed, n))));
  const e2 = norm(cross(n, e1));
  return { e1, e2 };
}

export interface Inertia3 {
  ixx: number; iyy: number; izz: number;
  ixy: number; ixz: number; iyz: number;
}

/**
 * Decompose a planar face's centroidal inertia tensor into principal
 * section properties. `normal` is the face's geometric plane normal
 * (either sign — the result is sign-independent).
 */
export function sectionPropertiesFromInertia(
  area: number,
  centroid: V3,
  inertia: Inertia3,
  normal: V3
): SectionProperties {
  const n = norm(normal);
  const { e1, e2 } = sectionPlaneBasis(n);
  const M: number[][] = [
    [inertia.ixx, inertia.ixy, inertia.ixz],
    [inertia.ixy, inertia.iyy, inertia.iyz],
    [inertia.ixz, inertia.iyz, inertia.izz],
  ];
  const proj = (ea: V3, eb: V3): number => {
    let s = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += ea[i] * M[i][j] * eb[j];
    return s;
  };
  const tuu = proj(e1, e1);
  const tvv = proj(e2, e2);
  const tuv = proj(e1, e2);
  const trace = tuu + tvv;
  const disc = Math.hypot(tuu - tvv, 2 * tuv);
  const principalMaxMm4 = trace / 2 + disc / 2;
  const principalMinMm4 = trace / 2 - disc / 2;
  const principalAngleDeg = (0.5 * Math.atan2(2 * tuv, tuu - tvv) * 180) / Math.PI;
  return {
    areaMm2: area,
    centroid,
    basisE1: e1,
    basisE2: e2,
    normal: n,
    principalMinMm4,
    principalMaxMm4,
    principalAngleDeg,
    torsionEstimateMm4: null,
  };
}
