/**
 * Small-detail edge classification (roadmap "Optional small-detail edge
 * suppression" Phase 1) — the pure decision rule, kept separate from the OCCT
 * walk so its boundary cases unit-test without WASM.
 *
 * A `detail` edge is a DISPLAY classification only (like `smooth`): it is
 * never filtered out server-side and never renumbers `edge-N`. The criterion
 * was probed on bull/4pinplug/gear/as1_pe (`occt-detail-edges.ts`):
 *   - straight edge (GeomAbs_Line) with exactly two adjacent faces;
 *   - both adjacent faces are small in extent: bbox diagonal ≤ 10 % of the
 *     model bbox diagonal (the extent guard that keeps large spline faces' edges);
 *   - the smaller adjacent face's area / modelDiag² is below the threshold τ
 *     (default 0.01 = the probe's useful seam-removal threshold).
 * Requiring straight edges is the safety-by-construction half: circular hole
 * rims can never be classified detail, and spline-bodied models simply get none.
 */
export const DEFAULT_DETAIL_EDGE_AREA_RATIO = 0.01;
/** Both adjacent faces must have a bbox diagonal no larger than this fraction of the model diagonal. */
export const DETAIL_EDGE_MAX_FACE_EXTENT_RATIO = 0.1;

/** Tolerant parse of the `cadPreview.detailEdgeAreaRatio` setting (or a stored threshold). */
export function normalizeDetailEdgeAreaRatio(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_DETAIL_EDGE_AREA_RATIO;
}

export interface DetailEdgeFacts {
  straight: boolean;
  faceAreaA: number;
  faceAreaB: number;
  faceDiagA: number;
  faceDiagB: number;
  modelDiag: number;
}

/** Pure verdict for one edge — see the module comment for the criterion. */
export function isDetailEdgeFacts(facts: DetailEdgeFacts, areaRatio = DEFAULT_DETAIL_EDGE_AREA_RATIO): boolean {
  if (!(areaRatio > 0) || !(facts.modelDiag > 0)) return false;
  if (!facts.straight) return false;
  if (!Number.isFinite(facts.faceDiagA) || !Number.isFinite(facts.faceDiagB)) return false;
  const maxDiag = DETAIL_EDGE_MAX_FACE_EXTENT_RATIO * facts.modelDiag;
  if (facts.faceDiagA > maxDiag || facts.faceDiagB > maxDiag) return false;
  if (!Number.isFinite(facts.faceAreaA) || !Number.isFinite(facts.faceAreaB)) return false;
  const minArea = Math.min(facts.faceAreaA, facts.faceAreaB);
  return minArea / (facts.modelDiag * facts.modelDiag) < areaRatio;
}
