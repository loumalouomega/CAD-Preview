export interface MmgAnisotropicMetric {
  /** Principal direction 1 (normalized automatically). */
  dir1: [number, number, number];
  /** Principal direction 2 (orthogonalized against dir1; dir3 = dir1 × dir2). */
  dir2: [number, number, number];
  /** Target edge lengths along (dir1, dir2, dir3), all finite and > 0. */
  h1: number;
  h2: number;
  h3: number;
}

/** Shared, WASM-free MMG boundary: lengths are in source units except hausd
 * when hausdRelative is true (the default: 0.5% of the bbox diagonal). */
export interface MmgOptions {
  hausd?: number;
  hausdRelative?: boolean;
  hmin?: number;
  hmax?: number;
  hgrad?: number;
  /** Name of a scalar `point_data` array of the source: refine where its ZZ error indicator is large
   * (file mode, linear tetrahedra only), and carry the field to the new mesh conservatively. */
  adaptField?: string;
  /** α in `h = base / (1 + α·e/ē)`; larger refines harder. Default 6. Only with `adaptField`. */
  adaptStrength?: number;
  /** Optional uniform anisotropic 3×3 metric tensor (principal directions + target sizes).
   * Cannot be combined with `adaptField`. Verified on both `mmg3d` and `mmgs`. */
  anisotropic?: MmgAnisotropicMetric;
}

export const MMG_MEMORY_MB = 128;

function isVec3(v: unknown): v is [number, number, number] {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
}

/** Builds MMG's symmetric 3×3 metric tensor `(m11, m12, m13, m22, m23, m33)` = R diag(1/h₁², 1/h₂², 1/h₃²) Rᵀ. */
export function buildAnisotropicTensor(metric: MmgAnisotropicMetric): [number, number, number, number, number, number] {
  const l1 = Math.hypot(metric.dir1[0], metric.dir1[1], metric.dir1[2]);
  if (!(l1 > 1e-12)) throw new Error("MMG anisotropic dir1 must be non-zero");
  const e1: [number, number, number] = [metric.dir1[0] / l1, metric.dir1[1] / l1, metric.dir1[2] / l1];
  const dot = e1[0] * metric.dir2[0] + e1[1] * metric.dir2[1] + e1[2] * metric.dir2[2];
  const o2: [number, number, number] = [metric.dir2[0] - dot * e1[0], metric.dir2[1] - dot * e1[1], metric.dir2[2] - dot * e1[2]];
  const l2 = Math.hypot(o2[0], o2[1], o2[2]);
  if (!(l2 > 1e-12)) throw new Error("MMG anisotropic dir2 must not be parallel to dir1");
  const e2: [number, number, number] = [o2[0] / l2, o2[1] / l2, o2[2] / l2];
  const e3: [number, number, number] = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const w1 = 1 / (metric.h1 * metric.h1);
  const w2 = 1 / (metric.h2 * metric.h2);
  const w3 = 1 / (metric.h3 * metric.h3);
  const m = (i: number, j: number) => w1 * e1[i] * e1[j] + w2 * e2[i] * e2[j] + w3 * e3[i] * e3[j];
  return [m(0, 0), m(0, 1), m(0, 2), m(1, 1), m(1, 2), m(2, 2)];
}

export function validateMmgOptions(value: unknown): MmgOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("MMG options must be an object");
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!["hausd", "hausdRelative", "hmin", "hmax", "hgrad", "adaptField", "adaptStrength", "anisotropic"].includes(key)) throw new Error(`Unknown MMG option: ${key}`);
  const result: MmgOptions = {};
  for (const key of ["hausd", "hmin", "hmax", "hgrad"] as const) {
    const n = raw[key];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || (key === "hgrad" && n < 1)) throw new Error(`MMG ${key} must be finite and ${key === "hgrad" ? ">= 1" : "positive"}`);
    result[key] = n;
  }
  if (raw.adaptField !== undefined) {
    if (typeof raw.adaptField !== "string" || !raw.adaptField.trim() || raw.adaptField.length > 200) throw new Error("MMG adaptField must be a non-empty array name");
    result.adaptField = raw.adaptField;
  }
  if (raw.adaptStrength !== undefined) {
    if (raw.adaptField === undefined) throw new Error("MMG adaptStrength needs adaptField");
    const n = raw.adaptStrength;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n > 1000) throw new Error("MMG adaptStrength must be finite, positive and at most 1000");
    result.adaptStrength = n;
  }
  if (raw.anisotropic !== undefined) {
    if (raw.adaptField !== undefined) throw new Error("MMG anisotropic cannot be combined with adaptField");
    if (!raw.anisotropic || typeof raw.anisotropic !== "object" || Array.isArray(raw.anisotropic)) throw new Error("MMG anisotropic must be an object");
    const a = raw.anisotropic as Record<string, unknown>;
    if (!isVec3(a.dir1) || !isVec3(a.dir2)) throw new Error("MMG anisotropic dir1 and dir2 must be finite [x, y, z] vectors");
    for (const hk of ["h1", "h2", "h3"] as const) {
      const hv = a[hk];
      if (typeof hv !== "number" || !Number.isFinite(hv) || hv <= 0) throw new Error(`MMG anisotropic ${hk} must be finite and positive`);
    }
    const metric: MmgAnisotropicMetric = {
      dir1: [a.dir1[0], a.dir1[1], a.dir1[2]],
      dir2: [a.dir2[0], a.dir2[1], a.dir2[2]],
      h1: a.h1 as number,
      h2: a.h2 as number,
      h3: a.h3 as number,
    };
    buildAnisotropicTensor(metric);
    result.anisotropic = metric;
  }
  if (raw.hausdRelative !== undefined) {
    if (typeof raw.hausdRelative !== "boolean") throw new Error("MMG hausdRelative must be boolean");
    result.hausdRelative = raw.hausdRelative;
  }
  if (result.hmin !== undefined && result.hmax !== undefined && result.hmin > result.hmax) throw new Error("MMG hmin must not exceed hmax");
  return result;
}
