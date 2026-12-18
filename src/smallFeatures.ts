/**
 * Small-feature report (roadmap "Small-feature detection feeding defeature")
 * — the pure ranking half over facts the kernel reads off the edited B-rep.
 *
 * The report lists candidates a mesh may have to resolve far more finely than
 * the requested global size: small cylindrical faces (hole/cylinder rows,
 * same grouping as the hole table), small toroidal fillets, small faces and
 * short edges. It is facts-only — no removal claim, no element-saving promise
 * and no automatic defeature: the `defeature` op still takes faces the caller
 * explicitly picks. Candidates carry a size ratio and a transparent
 * element-count proxy (face area / requestedSize², minimum 1) so a caller can
 * rank them without mistaking the proxy for a measured mesh cost.
 */
import type { Vec3 } from "./editOps";
import {
  groupCylindricalFaces,
  type CylindricalFaceFacts,
  type NearestHoleDesignation,
} from "./holeTable";

export type SmallFeatureKind = "hole" | "fillet" | "smallFace" | "shortEdge";

export interface SmallFeatureFaceFact {
  id: string;
  solidIds: string[];
  kind: "plane" | "cylinder" | "cone" | "sphere" | "torus" | "other";
  /** Cylinder radius or torus minor radius (when applicable). */
  radius?: number;
  /** Cylinder axis direction (world coordinates). */
  axisDirection?: Vec3;
  area: number;
  bboxDiagonal: number;
}

export interface SmallFeatureEdgeFact {
  id: string;
  length: number;
}

export interface SmallFeatureCandidate {
  /** Stable within this report: kind plus the first member id. */
  id: string;
  kind: SmallFeatureKind;
  faceIds: string[];
  edgeIds: string[];
  solidIds: string[];
  /** Faces or edges in the group (1 for per-face candidates). */
  count: number;
  /** Defining dimension: hole diameter, fillet minor radius, sqrt(area) or edge length. */
  characteristicSize: number;
  /** requestedSize / characteristicSize — >1 means smaller than the requested size. */
  sizeRatio: number;
  /** Geometric proxy only: max(1, ceil(area / requestedSize²)) for faces,
   * max(1, ceil(totalLength / requestedSize)) for the short-edge group. */
  estimatedElements: number;
  area?: number;
  length?: number;
  radius?: number;
  diameter?: number;
  axis?: Vec3;
  nearest?: NearestHoleDesignation;
}

export interface ShortEdgeSummary {
  count: number;
  /** Capped list of the shortest edge ids; `truncated` says more exist. */
  edgeIds: string[];
  truncated: boolean;
  minLength: number | null;
  maxLength: number | null;
  totalLength: number;
  threshold: number;
}

export interface SmallFeatureReport {
  requestedSizeMode: "explicit" | "default";
  requestedSize: number;
  bboxDiagonal: number;
  thresholds: {
    holeDiameterLessThan: number;
    filletRadiusLessThan: number;
    smallFaceAreaLessThan: number;
    shortEdgeLengthLessThan: number;
  };
  faceCount: number;
  edgeCount: number;
  counts: Record<SmallFeatureKind, number>;
  /** Ranked candidates, largest sizeRatio first. */
  candidates: SmallFeatureCandidate[];
  candidateCount: number;
  shortEdges: ShortEdgeSummary;
  /** Candidates beyond the cap are counted, not dropped silently. */
  reported: number;
  truncatedCandidates: number;
  warnings: string[];
}

export interface BuildSmallFeatureReportOptions {
  /** Explicit mesh size (model units); omitted = bboxDiagonal / 20. */
  sizeMax?: number;
  /** Cap on reported candidates (default 200). */
  maxCandidates?: number;
  /** Cap on short-edge ids returned (default 200). */
  maxShortEdges?: number;
}

export const SMALL_FEATURE_DEFAULT_DIVISOR = 20;
export const SMALL_FEATURE_MAX_CANDIDATES = 200;
export const SMALL_FEATURE_MAX_SHORT_EDGES = 200;

function finitePositive(v: number | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/**
 * Builds the report from raw kernel facts. Strict `<` thresholds match the
 * probe's classification: at `requestedSize = diag / 20`, a hole row is
 * proposed when diameter < requestedSize, a torus fillet when minor radius <
 * requestedSize, a face when area < requestedSize² and an edge when length <
 * requestedSize / 2.
 */
export function buildSmallFeatureReport(
  faces: readonly SmallFeatureFaceFact[],
  edges: readonly SmallFeatureEdgeFact[],
  bboxDiagonal: number,
  options: BuildSmallFeatureReportOptions = {}
): SmallFeatureReport {
  const warnings: string[] = [];
  const explicit = finitePositive(options.sizeMax);
  const requestedSize = explicit ? options.sizeMax! : finitePositive(bboxDiagonal) ? bboxDiagonal / SMALL_FEATURE_DEFAULT_DIVISOR : 0;
  if (!(requestedSize > 0)) {
    throw new Error("Small-feature report needs a positive sizeMax or a non-degenerate bounding box.");
  }
  const maxCandidates = Math.max(1, Math.floor(options.maxCandidates ?? SMALL_FEATURE_MAX_CANDIDATES));
  const maxShortEdges = Math.max(1, Math.floor(options.maxShortEdges ?? SMALL_FEATURE_MAX_SHORT_EDGES));
  const areaMap = new Map(faces.map((f) => [f.id, Number.isFinite(f.area) && f.area > 0 ? f.area : 0]));
  const areaOf = (ids: readonly string[]): number => ids.reduce((sum, id) => sum + (areaMap.get(id) ?? 0), 0);
  const elementsForArea = (area: number): number => Math.max(1, Math.ceil(area / (requestedSize * requestedSize)));

  // Holes/cylinders: exact same grouping as the hole table, filtered by
  // diameter < requestedSize (shaft ODs and hole IDs alike — no convexity
  // filter exists in this kernel).
  const cylinderFacts: CylindricalFaceFacts[] = faces
    .filter((f) => f.kind === "cylinder")
    .map((f) => ({
      id: f.id,
      solidIds: f.solidIds,
      radius: Number.isFinite(f.radius) ? (f.radius as number) : Number.NaN,
      axisDirection: f.axisDirection ?? ([0, 0, 0] as Vec3),
    }));
  const grouped = groupCylindricalFaces(cylinderFacts);
  for (const id of grouped.dropped) warnings.push(`${id} has non-physical cylinder parameters and was excluded.`);
  const holeFaces = new Set<string>();
  const candidates: SmallFeatureCandidate[] = [];
  for (const row of grouped.rows) {
    if (!(row.diameter < requestedSize)) continue;
    for (const id of row.faceIds) holeFaces.add(id);
    const area = areaOf(row.faceIds);
    candidates.push({
      id: `hole:${row.faceIds[0]}`,
      kind: "hole",
      faceIds: [...row.faceIds],
      edgeIds: [],
      solidIds: [...row.solidIds],
      count: row.count,
      characteristicSize: row.diameter,
      sizeRatio: requestedSize / row.diameter,
      estimatedElements: elementsForArea(area),
      area,
      radius: row.radius,
      diameter: row.diameter,
      axis: row.axis,
      nearest: row.nearest,
    });
  }

  // Torus fillets: the probe's second face branch; cylinders with a small
  // radius are already represented by the cylinder/hole row above.
  const filletFaces = new Set<string>();
  for (const face of faces) {
    if (face.kind !== "torus" || !finitePositive(face.radius) || face.radius >= requestedSize) continue;
    if (holeFaces.has(face.id)) continue;
    filletFaces.add(face.id);
    const area = Math.max(0, Math.min(face.area, Number.MAX_VALUE));
    candidates.push({
      id: `fillet:${face.id}`,
      kind: "fillet",
      faceIds: [face.id],
      edgeIds: [],
      solidIds: [...face.solidIds],
      count: 1,
      characteristicSize: face.radius,
      sizeRatio: requestedSize / face.radius,
      estimatedElements: elementsForArea(area),
      area,
      radius: face.radius,
    });
  }

  // Small faces not already covered by a hole/cylinder row or a torus fillet.
  for (const face of faces) {
    if (holeFaces.has(face.id) || filletFaces.has(face.id)) continue;
    if (!(face.area > 0) || face.area >= requestedSize * requestedSize) continue;
    const characteristic = Math.sqrt(face.area);
    candidates.push({
      id: `smallFace:${face.id}`,
      kind: "smallFace",
      faceIds: [face.id],
      edgeIds: [],
      solidIds: [...face.solidIds],
      count: 1,
      characteristicSize: characteristic,
      sizeRatio: requestedSize / characteristic,
      estimatedElements: elementsForArea(face.area),
      area: face.area,
    });
  }

  // Short edges: one aggregate ranked candidate plus the capped detail list.
  const shortThreshold = requestedSize / 2;
  const short = edges
    .filter((e) => Number.isFinite(e.length) && e.length >= 0 && e.length < shortThreshold)
    .slice()
    .sort((a, b) => a.length - b.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const shortTotal = short.reduce((sum, e) => sum + e.length, 0);
  const shortEdges: ShortEdgeSummary = {
    count: short.length,
    edgeIds: short.slice(0, maxShortEdges).map((e) => e.id),
    truncated: short.length > maxShortEdges,
    minLength: short.length ? short[0].length : null,
    maxLength: short.length ? short[short.length - 1].length : null,
    totalLength: shortTotal,
    threshold: shortThreshold,
  };
  if (short.length > 0) {
    const average = shortTotal / short.length;
    candidates.push({
      id: "shortEdge:group",
      kind: "shortEdge",
      faceIds: [],
      edgeIds: shortEdges.edgeIds,
      solidIds: [],
      count: short.length,
      characteristicSize: average,
      sizeRatio: average > 0 ? requestedSize / average : requestedSize,
      estimatedElements: Math.max(1, Math.ceil(shortTotal / requestedSize)),
      length: shortTotal,
    });
  }
  if (shortEdges.truncated) {
    warnings.push(`${short.length - shortEdges.edgeIds.length} short edge id(s) were omitted from the list (count ${short.length}).`);
  }

  candidates.sort((a, b) => b.sizeRatio - a.sizeRatio || b.estimatedElements - a.estimatedElements || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const reported = Math.min(candidates.length, maxCandidates);
  const truncatedCandidates = candidates.length - reported;
  if (truncatedCandidates > 0) {
    warnings.push(`Report lists the top ${reported} of ${candidates.length} candidate(s); ${truncatedCandidates} more are omitted.`);
  }
  const counts: Record<SmallFeatureKind, number> = {
    hole: candidates.filter((c) => c.kind === "hole").reduce((n, c) => n + c.count, 0),
    fillet: candidates.filter((c) => c.kind === "fillet").reduce((n, c) => n + c.count, 0),
    smallFace: candidates.filter((c) => c.kind === "smallFace").reduce((n, c) => n + c.count, 0),
    shortEdge: short.length,
  };
  if (candidates.length === 0) warnings.push("No small features found at this requested size.");

  return {
    requestedSizeMode: explicit ? "explicit" : "default",
    requestedSize,
    bboxDiagonal,
    thresholds: {
      holeDiameterLessThan: requestedSize,
      filletRadiusLessThan: requestedSize,
      smallFaceAreaLessThan: requestedSize * requestedSize,
      shortEdgeLengthLessThan: shortThreshold,
    },
    faceCount: faces.length,
    edgeCount: edges.length,
    counts,
    candidates: candidates.slice(0, reported),
    candidateCount: candidates.length,
    shortEdges,
    reported,
    truncatedCandidates,
    warnings,
  };
}
