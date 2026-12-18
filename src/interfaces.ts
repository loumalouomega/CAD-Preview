/**
 * Contact/interface pair detection (roadmap "Contact and interface pair
 * detection") — pure classification and report assembly. The kernel half
 * (`interfaceDetection.ts`) measures exact face-pair distances and gathers
 * normals/contact geometry; this module turns those facts into the four
 * classes the roadmap promises: coincident-area, line, point-graze and near.
 *
 * Facts only: `kind` is a classification of the measured contact geometry,
 * and `contactArea` is only computed (by an exact face-face common) for
 * coincident-area pairs. Nothing here creates Parts, sets roles or meshes —
 * those are explicit follow-up actions.
 */
import type { Vec3 } from "./editOps";

export type InterfaceKind = "coincident-area" | "line" | "point-graze" | "near";

export const INTERFACE_COINCIDENT_EPS = 1e-4;
/** Normals must oppose at least this strongly (dot <= -0.7) to be a facing
 * interface; two faces facing the same way are not a contact candidate. */
export const INTERFACE_ANTIPARALLEL_DOT = -0.7;
export const DEFAULT_INTERFACE_TOLERANCE = 0.5;
export const DEFAULT_INTERFACE_MAX_FACE_PAIRS = 20000;

export interface InterfacePair {
  /** Indices into the group list handed to `findInterfaces`; the caller owns names. */
  groupA: number;
  groupB: number;
  faceA: string;
  faceB: string;
  gap: number;
  kind: InterfaceKind;
  /** Exact face-face common area for coincident-area pairs, null otherwise. */
  contactArea: number | null;
  /** Closest measured gap witness points (faceA/faceB). */
  witnessA: Vec3;
  witnessB: Vec3;
  /** Normal dot at the closest points, null when one surface has no normal. */
  normalDot: number | null;
  /** False when normals were known and not opposing (filtered out before
   * classification); true/null on reported pairs. */
  opposing: boolean | null;
}

export interface InterfaceReport {
  tolerance: number;
  groupPairsConsidered: number;
  facePairsScreened: number;
  facePairsTested: number;
  maxFacePairs: number;
  truncated: boolean;
  ignoredNonOpposing: number;
  counts: Record<InterfaceKind, number>;
  pairs: InterfacePair[];
  warnings: string[];
}

export interface ClassifyContactInput {
  gap: number;
  /** null when normals could not be evaluated for the surface kinds. */
  antiParallel: boolean | null;
  /** Both closest points are away from each face's boundary edges. */
  interior: boolean;
  /** Closest point lands on a vertex of both faces. */
  bothVertices: boolean;
  coincidentEps?: number;
}

/**
 * Classifies one candidate face pair, or returns null when the pair is known
 * to be non-opposing (facing the same way) and should be filtered out. The
 * two ranges are separated by the coincident epsilon: <= eps is a touching
 * contact (area/line/point), > eps within tolerance is `near`.
 */
export function classifyInterfaceContact(input: ClassifyContactInput): InterfaceKind | null {
  if (input.antiParallel === false) return null;
  if (!(input.gap >= 0)) return null;
  const eps = input.coincidentEps ?? INTERFACE_COINCIDENT_EPS;
  if (input.gap <= eps) {
    if (input.interior) return "coincident-area";
    if (input.bothVertices) return "point-graze";
    return "line";
  }
  return "near";
}

const KIND_ORDER: Record<InterfaceKind, number> = {
  "coincident-area": 0,
  line: 1,
  near: 2,
  "point-graze": 3,
};

/** Assembles the final report: deterministic order, per-kind counts, warnings. */
export function summarizeInterfaceReport(
  pairs: InterfacePair[],
  opts: {
    tolerance: number;
    groupPairsConsidered: number;
    facePairsScreened: number;
    facePairsTested: number;
    maxFacePairs: number;
    truncated: boolean;
    ignoredNonOpposing: number;
    warnings?: string[];
  }
): InterfaceReport {
  const warnings = [...(opts.warnings ?? [])];
  if (opts.truncated) {
    warnings.push(
      `Face-pair budget reached (${opts.maxFacePairs} exact distance queries); results are partial — increase maxFacePairs or narrow the Parts subset.`
    );
  }
  const sorted = pairs.slice().sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.gap - b.gap ||
      a.groupA - b.groupA ||
      a.groupB - b.groupB ||
      (a.faceA < b.faceA ? -1 : a.faceA > b.faceA ? 1 : 0) ||
      (a.faceB < b.faceB ? -1 : a.faceB > b.faceB ? 1 : 0)
  );
  const counts: Record<InterfaceKind, number> = {
    "coincident-area": 0,
    line: 0,
    "point-graze": 0,
    near: 0,
  };
  for (const p of sorted) counts[p.kind]++;
  return {
    tolerance: opts.tolerance,
    groupPairsConsidered: opts.groupPairsConsidered,
    facePairsScreened: opts.facePairsScreened,
    facePairsTested: opts.facePairsTested,
    maxFacePairs: opts.maxFacePairs,
    truncated: opts.truncated,
    ignoredNonOpposing: opts.ignoredNonOpposing,
    counts,
    pairs: sorted,
    warnings,
  };
}
