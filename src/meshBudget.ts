/**
 * Mesh size and memory budget preview (roadmap "Mesh size and memory budget
 * preview") — a cheap, pre-generation estimate of element/node counts and a
 * memory range for the FE Mesh panel and `estimate_mesh_budget`. Pure (no
 * vscode, no WASM, no THREE): host and webview share it.
 *
 * The model is EMPIRICAL, not a formula copied from elsewhere. Gmsh's
 * `elementCount` counts every dimension's elements (`Mesh.SaveAll` keeps the
 * boundary triangles, lines and points), so a volume-only formula undercounts
 * at coarse sizes. Least-squares over real Gmsh 0.3.0 runs on three committed
 * fixtures (block/bull/angle1, sizes spanning ~8×; raw rows in
 * `scripts/perf/mesh-budget-calibration.json`):
 *
 *   3D: elements ≈ a·V/h³ + b·A/h²      2D: elements ≈ a·A/h² + b·√A/h
 *
 * fits every row within 0.83–1.24×, so the band below is ×0.8–×1.25. Nodes
 * are a measured ratio per element. The ONE regime outside the band: a size
 * approaching the part's smallest dimension (block at h ≈ its 3 mm side ran
 * 2.6× over) — reported as low confidence with a widened upper bound, never
 * silently. Local Part sizing/grading, hex-dominant output and fTetWild are
 * uncalibrated and say so.
 *
 * Memory is an order-of-magnitude range, stated as such: per-element bytes for
 * the kernel's own mesh, the MSH text the pipeline builds (measured per
 * element above), and the host/viewport overlay copies.
 */
import { regionOutsideBounds, type MeshElementShape, type MeshEngine, type RefinementRegion } from "./meshOptions";
import type { Vec3 } from "./editOps";

export interface MeshBudgetInput {
  /** Closed volume in mm³ (null/undefined when unknown or not watertight). */
  volume?: number | null;
  /** Surface area in mm². */
  area?: number | null;
  /** Bounding-box extents in mm — the fallback when volume/area are unknown. */
  bboxSize: [number, number, number];
  /** Optional world-space bounding-box corners in mm — used to clip/screen refinement regions. */
  bboxMin?: Vec3;
  bboxMax?: Vec3;
  /** Target (max) element size in mm. */
  sizeMax: number;
  dimension: 1 | 2 | 3;
  elementOrder?: 1 | 2;
  elementShape?: MeshElementShape;
  engine?: MeshEngine;
  /** Any Part carries meshSize/meshGrading (local refinement). */
  localSizing?: boolean;
  /** Optional geometry-free refinement regions (Gmsh Ball/Box/Cylinder fields). */
  refinementRegions?: readonly RefinementRegion[];
}

export type BudgetConfidence = "calibrated" | "rough" | "uncertain";

/** Share of total estimated elements above which a refinement region is flagged high-impact. */
export const REGION_WARN_SHARE = 0.25;
/** Absolute estimated added elements above which a refinement region is flagged high-impact. */
export const REGION_WARN_ELEMENTS = 100_000;

export interface RegionBudgetEstimate {
  /** 0-based index in `refinementRegions`. */
  index: number;
  kind: RefinementRegion["kind"];
  name?: string;
  /** True when the region lies wholly outside the model's bounding box. */
  outsideBounds: boolean;
  /** Effective volume (3D, mm³) or area proxy (2D, mm²) contributing to the estimate. */
  regionVolume: number;
  /** Estimated added elements (region at `sizeIn` minus background at `sizeMax`), clamped ≥ 0. */
  addedElements: { low: number; high: number; mid: number };
  /** Fraction of total estimated mid elements (`addedMid / totalMid`, in `[0, 1]`). */
  share: number;
  /** True when `share >= REGION_WARN_SHARE` or `addedElements.mid >= REGION_WARN_ELEMENTS`. */
  highImpact: boolean;
}

export interface MeshBudget {
  status: "ok" | "unavailable";
  reason?: string;
  elements: { low: number; high: number; mid: number };
  nodes: { low: number; high: number };
  memoryBytes: { low: number; high: number };
  basis: "volume+area" | "area" | "bbox";
  confidence: BudgetConfidence;
  assumptions: string[];
  /** Per-region breakdown when `refinementRegions` was non-empty. */
  regions?: RegionBudgetEstimate[];
}

/** Least-squares coefficients (see the module comment). */
const COEF = {
  "3/simplex": { a: 3.967, b: 2.738, nodesPerEl: [0.207, 0.322] },
  "3/subdivided": { a: 15.868, b: 10.954, nodesPerEl: [1.149, 1.306] },
  "2/simplex": { a: 2.447, b: 10.536, nodesPerEl: [0.496, 0.502] },
  "2/subdivided": { a: 1.193, b: 5.14, nodesPerEl: [0.972, 1.004] },
} as const;
/** Quadratic elements add mid-side nodes; measured node ratios for order 2. */
const ORDER2_NODES = { 3: [1.505, 1.936], 2: [1.996, 2.002] } as const;
/**
 * Element-count band around the mid estimate, calibrated against the recorded
 * Gmsh corpus (`scripts/perf/mesh-budget-calibration.json`). The low edge is
 * 0.75, not 0.8: the solid-ball refinement scenario (a sphere region fully
 * inside a solid box) measures actual/mid ≈ 0.798 — inside the old low edge
 * by one Gmsh element, outside it by rounding noise — and a refinement
 * region's transition zone dilutes the pure-ball count the same way on every
 * fixture, so the corpus itself never exercised this profile.
 */
const BAND = [0.75, 1.25] as const;
/** Bytes per element: kernel mesh + MSH text (measured 40–190/el) + host/viewport copies. */
const BYTES_PER_ELEMENT = { 1: [350, 900], 2: [700, 1800] } as const;

const EMPTY: Omit<MeshBudget, "status" | "reason" | "assumptions"> = {
  elements: { low: 0, high: 0, mid: 0 },
  nodes: { low: 0, high: 0 },
  memoryBytes: { low: 0, high: 0 },
  basis: "bbox",
  confidence: "uncertain",
};

function regionAabb(r: RefinementRegion): { min: Vec3; max: Vec3 } {
  if (r.kind === "box") return { min: r.min, max: r.max };
  if (r.kind === "sphere") {
    return {
      min: [r.center[0] - r.radius, r.center[1] - r.radius, r.center[2] - r.radius],
      max: [r.center[0] + r.radius, r.center[1] + r.radius, r.center[2] + r.radius],
    };
  }
  const e = [Math.abs(r.axis[0]) + r.radius, Math.abs(r.axis[1]) + r.radius, Math.abs(r.axis[2]) + r.radius];
  return {
    min: [r.center[0] - e[0], r.center[1] - e[1], r.center[2] - e[2]],
    max: [r.center[0] + e[0], r.center[1] + e[1], r.center[2] + e[2]],
  };
}

function aabbIntersectionVolume(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3): number {
  const dx = Math.max(0, Math.min(aMax[0], bMax[0]) - Math.max(aMin[0], bMin[0]));
  const dy = Math.max(0, Math.min(aMax[1], bMax[1]) - Math.max(aMin[1], bMin[1]));
  const dz = Math.max(0, Math.min(aMax[2], bMax[2]) - Math.max(aMin[2], bMin[2]));
  return dx * dy * dz;
}

function regionGeometricVolume(r: RefinementRegion): number {
  if (r.kind === "box") {
    return Math.max(0, (r.max[0] - r.min[0]) * (r.max[1] - r.min[1]) * (r.max[2] - r.min[2]));
  }
  if (r.kind === "sphere") {
    return (4 / 3) * Math.PI * r.radius ** 3;
  }
  // Cylinder `axis` is the half-length vector from the centre.
  const halfLen = Math.hypot(r.axis[0], r.axis[1], r.axis[2]);
  return Math.PI * r.radius ** 2 * (2 * halfLen);
}

function regionAreaProxy(r: RefinementRegion): number {
  if (r.kind === "box") {
    const dx = Math.max(0, r.max[0] - r.min[0]);
    const dy = Math.max(0, r.max[1] - r.min[1]);
    const dz = Math.max(0, r.max[2] - r.min[2]);
    return 2 * (dx * dy + dy * dz + dz * dx);
  }
  if (r.kind === "sphere") return 4 * Math.PI * r.radius ** 2;
  const halfLen = Math.hypot(r.axis[0], r.axis[1], r.axis[2]);
  return 2 * Math.PI * r.radius * (2 * halfLen + r.radius);
}

export function estimateMeshBudget(input: MeshBudgetInput): MeshBudget {
  const h = input.sizeMax;
  const order = input.elementOrder ?? 1;
  const shape = input.elementShape ?? "simplex";
  const engine = input.engine ?? "gmsh";
  const assumptions: string[] = [];
  if (!(Number.isFinite(h) && h > 0 && h < 1e20)) {
    return { ...EMPTY, status: "unavailable", reason: "No explicit target size yet (sizeMax is unbounded).", assumptions };
  }
  const [x, y, z] = input.bboxSize;
  if (![x, y, z].every((v) => Number.isFinite(v) && v >= 0) || x + y + z === 0) {
    return { ...EMPTY, status: "unavailable", reason: "The model has no extent to estimate from.", assumptions };
  }
  let confidence: BudgetConfidence = "calibrated";
  const downgrade = (to: BudgetConfidence) => {
    if (to === "uncertain" || (to === "rough" && confidence === "calibrated")) confidence = to;
  };

  let mid: number;
  let basis: MeshBudget["basis"];
  let effectiveVolume = 0;
  let effectiveArea = 0;
  const dim = input.dimension;
  if (dim === 1) {
    mid = Math.hypot(x, y, z) / h;
    basis = "bbox";
    downgrade("rough");
    assumptions.push("1D: segments along the bounding-box diagonal.");
  } else {
    const key = `${dim}/${shape === "subdivided" ? "subdivided" : "simplex"}` as keyof typeof COEF;
    const c = COEF[key];
    let area = input.area ?? null;
    let volume = input.volume ?? null;
    if (!(area !== null && Number.isFinite(area) && area > 0)) {
      area = 2 * (x * y + y * z + z * x);
      downgrade("rough");
      assumptions.push("Surface area unknown — using the bounding box's (overestimates non-boxy parts).");
    }
    effectiveArea = area;
    if (dim === 3) {
      if (!(volume !== null && Number.isFinite(volume) && volume > 0)) {
        if (input.volume === null) {
          return {
            ...EMPTY,
            status: "unavailable",
            reason: "The geometry is not a closed volume — a 3D element count cannot be estimated for it.",
            assumptions,
          };
        }
        volume = x * y * z;
        downgrade("rough");
        assumptions.push("Volume unknown — using the bounding box's (overestimates non-boxy parts).");
      }
      effectiveVolume = volume;
      mid = c.a * (volume / h ** 3) + c.b * (area / h ** 2);
      basis = input.volume ? "volume+area" : "bbox";
    } else {
      mid = c.a * (area / h ** 2) + c.b * (Math.sqrt(area) / h);
      basis = input.area ? "area" : "bbox";
    }
    // Outside the calibrated regime: the target size approaches the part's
    // smallest dimension, where boundary/feature constraints dominate.
    const minDim = Math.min(...[x, y, z].filter((v) => v > 0));
    if (h > minDim / 4) {
      downgrade("rough");
      assumptions.push(`Target size ${fmt(h)} mm is coarse relative to the part's smallest extent (${fmt(minDim)} mm) — counts can run several times higher.`);
    }
  }

  if (shape === "hexDominant") {
    downgrade("uncertain");
    assumptions.push("Hex-dominant output is uncalibrated (mixed tet/hex/transition elements).");
  }
  if (engine === "ftetwild") {
    downgrade("uncertain");
    assumptions.push("fTetWild sizes by its own edge-length rule — uncalibrated here.");
  }
  if (engine === "octree") {
    downgrade("uncertain");
    assumptions.push("Octree sizes by octreeMaxLevel, not by the target size — this estimate does not model it.");
  }
  if (engine === "meshcad") {
    downgrade("uncertain");
    assumptions.push("Mesh-CAD triangulates the B-rep's surface faces to the target size (a 2D mesh) — this volumetric estimate does not model it.");
  }
  if (engine === "octreemesh") {
    downgrade("uncertain");
    assumptions.push("Octree-mesh sizes by octreeMeshMaxSize and octreeMeshLevels, not by the target size — this estimate does not model it.");
  }
  if (engine === "meshiopp") {
    downgrade("uncertain");
    assumptions.push("meshio++ meshes its target size but grades the interior up to sizeMax × 2^octreeMeshLevels, and adaptation can add or remove tetrahedra — this uniform estimate does not model it.");
  }
  const hasRegions = (input.refinementRegions?.length ?? 0) > 0;
  if (input.localSizing) {
    downgrade("uncertain");
    assumptions.push("Part sizing/grading refines locally — the uniform estimate is a lower bound.");
  }

  const coarse = assumptions.some((a) => a.includes("coarse relative"));
  const lowFactor = BAND[0];
  const highFactor = confidence === "calibrated" ? BAND[1] : coarse || input.localSizing || hasRegions ? 3 : 2;

  // Per-region added cell breakdown (roadmap 2.58): region volume at its
  // achieved size (~1.4× sizeIn) minus what the background sizeMax would place
  // there, clamped to the model's bounds/volume.
  let regions: RegionBudgetEstimate[] | undefined;
  if (hasRegions && input.refinementRegions) {
    const c = dim >= 2 ? COEF[`${dim}/${shape === "subdivided" ? "subdivided" : "simplex"}` as keyof typeof COEF] : null;
    const rawAdded: Array<{
      index: number;
      kind: RefinementRegion["kind"];
      name?: string;
      outsideBounds: boolean;
      regionVolume: number;
      addedMid: number;
    }> = [];
    let totalAddedMid = 0;

    for (let i = 0; i < input.refinementRegions.length; i++) {
      const r = input.refinementRegions[i];
      const outside =
        input.bboxMin && input.bboxMax ? regionOutsideBounds(r, input.bboxMin, input.bboxMax) : false;
      if (outside || engine !== "gmsh" || !c) {
        rawAdded.push({ index: i, kind: r.kind, ...(r.name ? { name: r.name } : {}), outsideBounds: outside, regionVolume: 0, addedMid: 0 });
        continue;
      }
      let measure = 0;
      let addedMid = 0;
      const hIn = r.sizeIn;
      if (dim === 3) {
        let vol = regionGeometricVolume(r);
        if (input.bboxMin && input.bboxMax) {
          const aabb = regionAabb(r);
          const overlapVol = aabbIntersectionVolume(aabb.min, aabb.max, input.bboxMin, input.bboxMax);
          vol = Math.min(vol, overlapVol);
        }
        if (effectiveVolume > 0) vol = Math.min(vol, effectiveVolume);
        measure = vol;
        if (hIn > 0 && hIn < h) {
          addedMid = Math.max(0, c.a * vol * (1 / hIn ** 3 - 1 / h ** 3));
        }
      } else if (dim === 2) {
        let areaEst = regionAreaProxy(r);
        if (effectiveArea > 0) areaEst = Math.min(areaEst, effectiveArea);
        measure = areaEst;
        if (hIn > 0 && hIn < h) {
          addedMid = Math.max(0, c.a * areaEst * (1 / hIn ** 2 - 1 / h ** 2));
        }
      }
      totalAddedMid += addedMid;
      rawAdded.push({
        index: i,
        kind: r.kind,
        ...(r.name ? { name: r.name } : {}),
        outsideBounds: false,
        regionVolume: measure,
        addedMid,
      });
    }

    if (engine === "gmsh" && totalAddedMid > 0) {
      mid += totalAddedMid;
      assumptions.push(
        "Per-region estimates model each refinement region's volume at sizeIn minus the background density (overlap between regions is not subtracted)."
      );
    }

    const totalMidForShare = mid > 0 ? mid : 1;
    regions = rawAdded.map((entry) => {
      const added = {
        low: Math.round(entry.addedMid * lowFactor),
        high: Math.round(entry.addedMid * highFactor),
        mid: Math.round(entry.addedMid),
      };
      const share = entry.addedMid > 0 ? Math.min(1, entry.addedMid / totalMidForShare) : 0;
      const highImpact = share >= REGION_WARN_SHARE || added.mid >= REGION_WARN_ELEMENTS;
      return {
        index: entry.index,
        kind: entry.kind,
        ...(entry.name ? { name: entry.name } : {}),
        outsideBounds: entry.outsideBounds,
        regionVolume: entry.regionVolume,
        addedElements: added,
        share,
        highImpact,
      };
    });
  }

  const elements = { low: Math.round(mid * lowFactor), high: Math.round(mid * highFactor), mid: Math.round(mid) };

  let npe: readonly number[];
  if (dim === 1) npe = [1, 1];
  else if (order === 2) npe = ORDER2_NODES[dim];
  else npe = COEF[`${dim}/${shape === "subdivided" ? "subdivided" : "simplex"}` as keyof typeof COEF].nodesPerEl;
  const nodes = { low: Math.round(elements.low * npe[0]), high: Math.round(elements.high * npe[1]) };
  const bpe = BYTES_PER_ELEMENT[order];
  const memoryBytes = { low: Math.round(elements.low * bpe[0]), high: Math.round(elements.high * bpe[1]) };
  assumptions.push("Memory is an order-of-magnitude range (kernel mesh + MSH text + host/viewport copies), not a measurement.");
  return { status: "ok", elements, nodes, memoryBytes, basis, confidence, assumptions, ...(regions ? { regions } : {}) };
}

/** Advisory budget check — never blocks; `null` when within budget or no budget set. */
export function budgetWarning(budget: MeshBudget, budgetElements: number | undefined): string | null {
  if (budget.status !== "ok" || !budgetElements || !(budgetElements > 0)) return null;
  if (budget.elements.low > budgetElements) {
    return `Estimated ${formatCountRange(budget.elements)} elements — above your ${formatCount(budgetElements)}-element budget.`;
  }
  if (budget.elements.high > budgetElements) {
    return `Estimated ${formatCountRange(budget.elements)} elements — may exceed your ${formatCount(budgetElements)}-element budget.`;
  }
  return null;
}

function fmt(n: number): string {
  return String(Number(n.toPrecision(3)));
}

export function formatCount(n: number): string {
  if (n >= 1e6) return `${trim(n / 1e6)}M`;
  if (n >= 1e3) return `${trim(n / 1e3)}k`;
  return `${Math.round(n)}`;
}

export function formatCountRange(r: { low: number; high: number }): string {
  return `${formatCount(r.low)}–${formatCount(r.high)}`;
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${trim(n / 1e9)} GB`;
  if (n >= 1e6) return `${trim(n / 1e6)} MB`;
  if (n >= 1e3) return `${trim(n / 1e3)} kB`;
  return `${Math.round(n)} B`;
}

function trim(v: number): string {
  return v >= 100 ? String(Math.round(v)) : String(Number(v.toFixed(1)));
}
