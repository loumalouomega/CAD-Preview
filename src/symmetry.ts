/**
 * Symmetry-plane candidates (roadmap "Symmetry detection and cut", probe
 * 3.26): the principal planes through the centre of mass, from the
 * eigenvectors of the centroidal volume inertia tensor. Pure — the
 * kernel reflects and measures the common volume per candidate; this
 * module only computes the axes (Jacobi eigen-decomposition of a
 * symmetric 3×3), so panel, tool and tests agree on the candidates.
 *
 * `MatrixOfInertia()` is centroidal in this build (probe 3.25/3.26), so
 * no parallel-axis shift is applied — the tensor passed in here is
 * already about the centre of mass.
 */

export type V3 = [number, number, number];
export type Mat3 = [V3, V3, V3];

const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

export interface PrincipalAxis {
  /** Eigenvalue (mm⁵ for a volume tensor), ascending order in the result list. */
  value: number;
  /** Unit eigenvector; sign canonicalized (first significant component positive) for stable reporting. */
  vector: V3;
}

/** Jacobi eigenvalue iteration for a symmetric 3×3. Returns ascending [value, vector] pairs. */
export function jacobiEigen(m: Mat3): PrincipalAxis[] {
  const a: number[][] = m.map((r) => [...r]);
  const v: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off = Math.max(off, Math.abs(a[p][q]));
    if (off < 1e-15) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      const apq = a[p][q];
      if (Math.abs(apq) < 1e-18) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * apq);
      const t = Math.sign(theta) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.hypot(1, t), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const canon = (vec: V3): V3 => {
    const n = norm(vec);
    for (const x of n) {
      if (x > 1e-12) return n;
      if (x < -1e-12) return mul(n, -1);
    }
    return n;
  };
  return [0, 1, 2]
    .map((i) => ({ value: a[i][i], vector: canon([v[0][i], v[1][i], v[2][i]]) }))
    .sort((x, y) => x.value - y.value);
}

export interface SymmetryPlaneCandidate {
  /** Unit plane normal (a principal axis). */
  normal: V3;
  /** A point on the plane (the centre of mass). */
  point: V3;
  /** The inertia eigenvalue for this axis (mm⁵). */
  eigenvalue: number;
}

/** A plane counts as an exact symmetry for Cut-to-half at this common-volume ratio (facts below are still reported). */
export const SYMMETRY_CUT_RATIO = 0.999;

/** Deterministic human-readable name for a symmetry plane: `Symmetry X/Y/Z` for axis-aligned normals, else `Symmetry plane N`. */
export function symmetryPlaneName(normal: V3, ordinal = 1, used?: Set<string>): string {
  const n = norm(normal);
  let base = `Symmetry plane ${ordinal}`;
  const ax = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
  const best = ax.indexOf(Math.max(...ax));
  if (Math.max(...ax) >= 1 - 1e-6) base = `Symmetry ${["X", "Y", "Z"][best]}`;
  if (!used) return base;
  let name = base;
  for (let k = 2; used.has(name); k++) name = `${base} ${k}`;
  used.add(name);
  return name;
}

/** The three principal planes through `centreOfMass` for a centroidal inertia tensor. */
export function symmetryPlaneCandidates(centreOfMass: V3, inertia: Mat3): SymmetryPlaneCandidate[] {
  return jacobiEigen(inertia).map((ax) => ({
    normal: ax.vector,
    point: [...centreOfMass] as V3,
    eigenvalue: ax.value,
  }));
}
