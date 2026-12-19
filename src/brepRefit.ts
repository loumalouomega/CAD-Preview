/**
 * B-rep repair by refit (roadmap "B-rep repair by refit"): a dirty or invalid
 * B-rep source is tessellated to its `fine` skin on host OCCT, the skin is
 * healed into a watertight/manifold surface by fTetWild (`repairMesh`), and
 * meshio++ `fitCad` fits analytic and freeform faces back onto it and checks
 * the result with the full artifact's OpenCASCADE. The rebuilt solid is
 * returned as NEW STEP bytes — the source is never overwritten (the
 * no-silent-CAD-source-writes invariant).
 *
 * Probe-recorded behaviour: `daratech.stp` (7 BRepCheck issues) rebuilds to a
 * valid solid whose volume is within 0.5 % of the source, but fTetWild
 * re-triangulates without respect for the original face boundaries, so the
 * fitted solid is mostly faceted triangles plus freeform B-splines (2 912
 * faces vs 175 analytic source faces) — this is an explicit "rebuild solid
 * from surface" export, NOT an analytic repair. `piston.stp` (an open shell)
 * heals non-manifold and `fitCad` refuses it by name. See AGENTS.md for the
 * recorded facts.
 */
import { checkBrepHealth } from "./brepHealth";
import { brepSkinStlBytes } from "./octreeService";
import { repairMesh } from "./gmshService";
import { fitMeshToCad, type FitMeshToCadReport } from "./meshFitCad";
import type { BrepHealthReport } from "./brepHealthReport";
import type { BRepFormat } from "./massProperties";
import type { EditOp } from "./editOps";

export interface RebuildBrepOptions {
  /** Refine the patches with variational shape approximation inside fitCad (default false; slower, reduces faceted area). */
  refineSegmentation?: boolean | null;
  /** Refinement tolerance as a fraction of the bbox diagonal, only with `refineSegmentation`. */
  refineTolerance?: number | null;
  /** Largest distance an analytic face may lie from the skin; ≤ 0 is automatic. */
  cadTolerance?: number | null;
  /** Rounds of demoting failed faces before every patch is faceted (default 8). */
  maxDemotionRounds?: number | null;
}

export interface RebuildBrepReport {
  /** BRepCheck facts of the input model (edited shape when ops were replayed). */
  baseline: BrepHealthReport;
  /** Size of the welded ASCII-STL skin sent to fTetWild (bytes). */
  skinStlBytes: number;
  /** fTetWild repair result facts. */
  repair: { nodeCount: number; elementCount: number; stlBytes: number };
  /** meshio++ fitCad's own report (validity, face counts, volume ratio, deviation). */
  fit: FitMeshToCadReport;
  /** BRepCheck facts of the rebuilt STEP — the same checker as `check_brep_health`. */
  rebuilt: BrepHealthReport;
  /** True when fit.volumeRatio is within 0.5 % of 1; null when fitCad reported no volume ratio. */
  volumeRatioWithinHalfPercent: boolean | null;
  elapsedMs: number;
}

export interface RebuildBrepResult {
  /** The rebuilt solid as AP214 STEP bytes, ready for a NEW file. */
  stepBytes: Uint8Array;
  report: RebuildBrepReport;
}

function finiteNumber(name: string, value: number | null | undefined, check: (n: number) => boolean, expectation: string): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || !check(value)) {
    throw new Error(`${name} ${expectation} (got ${String(value)})`);
  }
  return value;
}

function fitOptionsFor(options: RebuildBrepOptions | null | undefined): Parameters<typeof fitMeshToCad>[2] {
  const refineSegmentation = options?.refineSegmentation === true;
  const refineTolerance = finiteNumber("refineTolerance", options?.refineTolerance, (n) => n > 0 && n <= 1, "must be a fraction of the diagonal within (0, 1]");
  if (refineTolerance !== undefined && !refineSegmentation) {
    throw new Error("refineTolerance only applies with refineSegmentation: true.");
  }
  const cadTolerance = finiteNumber("cadTolerance", options?.cadTolerance, () => true, "must be a finite number");
  const maxDemotionRounds = finiteNumber(
    "maxDemotionRounds",
    options?.maxDemotionRounds,
    (n) => Number.isInteger(n) && n >= 0,
    "must be a non-negative integer"
  );
  return {
    backend: "occt",
    faceDeviation: true,
    ...(refineSegmentation ? { refineSegmentation: true } : {}),
    ...(refineTolerance !== undefined ? { refineTolerance } : {}),
    ...(cadTolerance !== undefined ? { cadTolerance } : {}),
    ...(maxDemotionRounds !== undefined ? { maxDemotionRounds } : {}),
  };
}

/** Full refit chain, run in the kernel worker: B-rep -> fine skin -> fTetWild -> fitCad -> new STEP. */
export async function rebuildBrepFromSurface(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[] = [],
  options?: RebuildBrepOptions | null
): Promise<RebuildBrepResult> {
  // Validate options up front: a bad call must fail before the expensive kernels run.
  const fitOptions = fitOptionsFor(options);
  const t0 = Date.now();
  const baseline = await checkBrepHealth(extensionPath, bytes, format, ops);
  const skin = await brepSkinStlBytes(extensionPath, bytes, format, ops);
  const repaired = await repairMesh(extensionPath, skin, "stl");
  const fitted = await fitMeshToCad(repaired.stlBytes, "stl", fitOptions);
  const rebuilt = await checkBrepHealth(extensionPath, fitted.stepBytes, "step", []);
  const ratio = fitted.report.volumeRatio;
  return {
    stepBytes: fitted.stepBytes,
    report: {
      baseline,
      skinStlBytes: skin.length,
      repair: {
        nodeCount: repaired.nodeCount,
        elementCount: repaired.elementCount,
        stlBytes: repaired.stlBytes.length,
      },
      fit: fitted.report,
      rebuilt,
      volumeRatioWithinHalfPercent: typeof ratio === "number" ? Math.abs(ratio - 1) <= 0.005 : null,
      elapsedMs: Date.now() - t0,
    },
  };
}
