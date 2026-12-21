/**
 * Pure solid classification and read-only overlay payload builder for the
 * Visual 3D Model Diff Overlay (roadmap "Visual 3D model diff overlay").
 *
 * Classifies solids from model A and model B into `unchanged`, `modified`,
 * `added`, and `removed`, assigning consistent colours and opacities for both
 * the interactive viewer toggle and headless `compare_models` snapshots.
 */

import type { ModelDiff } from "./modelDiff";

export type DiffSolidStatus = "unchanged" | "modified" | "added" | "removed";

export interface DiffSolidSummary {
  id: string;
  volume: number;
  bbox: { min: readonly [number, number, number]; max: readonly [number, number, number] };
}

export interface DiffOverlayStyle {
  color: string;
  opacity: number;
}

export const DIFF_OVERLAY_STYLES: Readonly<Record<DiffSolidStatus, DiffOverlayStyle>> = {
  unchanged: { color: "#8892a0", opacity: 0.35 },
  modified: { color: "#d29922", opacity: 0.85 },
  added: { color: "#2ea043", opacity: 0.9 },
  removed: { color: "#d1242f", opacity: 0.9 },
};

export interface DiffOverlayEntry {
  source: "A" | "B";
  id: string;
  status: DiffSolidStatus;
  style: DiffOverlayStyle;
  matchedId?: string;
  volumeDelta?: number;
}

export interface DiffOverlayPlan {
  entries: DiffOverlayEntry[];
  counts: Record<DiffSolidStatus, number>;
}

function bboxMaxDelta(a: DiffSolidSummary["bbox"], b: DiffSolidSummary["bbox"]): number {
  let worst = 0;
  for (let i = 0; i < 3; i++) {
    worst = Math.max(worst, Math.abs(a.min[i] - b.min[i]), Math.abs(a.max[i] - b.max[i]));
  }
  return worst;
}

function bboxIoU(a: DiffSolidSummary["bbox"], b: DiffSolidSummary["bbox"]): number {
  const ix = Math.max(0, Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]));
  const iy = Math.max(0, Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]));
  const iz = Math.max(0, Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]));
  const inter = ix * iy * iz;
  if (inter <= 0) return 0;
  const volA = Math.max(0, a.max[0] - a.min[0]) * Math.max(0, a.max[1] - a.min[1]) * Math.max(0, a.max[2] - a.min[2]);
  const volB = Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
  const union = volA + volB - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Matches solids between A and B by exact ID first (when bboxes overlap),
 * then by highest bbox IoU (> 0.2), classifying every solid as unchanged,
 * modified, added, or removed.
 */
export function buildDiffOverlayPlan(
  solidsA: readonly DiffSolidSummary[],
  solidsB: readonly DiffSolidSummary[],
  opts: { volumeRelTol?: number; bboxTol?: number } = {},
): DiffOverlayPlan {
  const volRelTol = opts.volumeRelTol ?? 1e-4;
  const bboxTol = opts.bboxTol ?? 1e-3;

  const matchedA = new Set<string>();
  const matchedB = new Set<string>();
  const pairs: Array<{ a: DiffSolidSummary; b: DiffSolidSummary }> = [];
  const byIdB = new Map(solidsB.map((s) => [s.id, s]));

  // Pass 1: exact ID match with overlapping bbox
  for (const a of solidsA) {
    const b = byIdB.get(a.id);
    if (b && bboxIoU(a.bbox, b.bbox) > 0.2) {
      matchedA.add(a.id);
      matchedB.add(b.id);
      pairs.push({ a, b });
    }
  }

  // Pass 2: greedy highest-IoU spatial match for remaining solids
  const candidates: Array<{ a: DiffSolidSummary; b: DiffSolidSummary; iou: number }> = [];
  for (const a of solidsA) {
    if (matchedA.has(a.id)) continue;
    for (const b of solidsB) {
      if (matchedB.has(b.id)) continue;
      const iou = bboxIoU(a.bbox, b.bbox);
      if (iou > 0.2) candidates.push({ a, b, iou });
    }
  }
  candidates.sort((x, y) => y.iou - x.iou);
  for (const c of candidates) {
    if (matchedA.has(c.a.id) || matchedB.has(c.b.id)) continue;
    matchedA.add(c.a.id);
    matchedB.add(c.b.id);
    pairs.push({ a: c.a, b: c.b });
  }

  const entries: DiffOverlayEntry[] = [];
  const counts: Record<DiffSolidStatus, number> = { unchanged: 0, modified: 0, added: 0, removed: 0 };

  for (const { a, b } of pairs) {
    const volDelta = b.volume - a.volume;
    const denom = Math.max(Math.abs(a.volume), Math.abs(b.volume), 1e-12);
    const sameVol = Math.abs(volDelta) / denom <= volRelTol;
    const sameBox = bboxMaxDelta(a.bbox, b.bbox) <= bboxTol;
    const status: DiffSolidStatus = sameVol && sameBox ? "unchanged" : "modified";
    counts[status]++;
    entries.push({
      source: "B",
      id: b.id,
      status,
      style: DIFF_OVERLAY_STYLES[status],
      matchedId: a.id,
      volumeDelta: volDelta,
    });
  }

  for (const a of solidsA) {
    if (matchedA.has(a.id)) continue;
    counts.removed++;
    entries.push({ source: "A", id: a.id, status: "removed", style: DIFF_OVERLAY_STYLES.removed });
  }

  for (const b of solidsB) {
    if (matchedB.has(b.id)) continue;
    counts.added++;
    entries.push({ source: "B", id: b.id, status: "added", style: DIFF_OVERLAY_STYLES.added });
  }

  return { entries, counts };
}

/**
 * Converts an existing `ModelDiff` (matched/added/removed solid signatures)
 * directly into a colour-coded read-only overlay plan for `compare_models`
 * (`includeDiffOverlay: true`).
 */
export function diffOverlayFromModelDiff(
  diff: ModelDiff,
  opts: { centreTol?: number; volumeDeltaPctTol?: number } = {},
): DiffOverlayPlan {
  const centreTol = opts.centreTol ?? 1e-3;
  const volPctTol = opts.volumeDeltaPctTol ?? 0.01;
  const entries: DiffOverlayEntry[] = [];
  const counts: Record<DiffSolidStatus, number> = { unchanged: 0, modified: 0, added: 0, removed: 0 };

  for (const m of diff.matched) {
    const status: DiffSolidStatus = m.centreDistance <= centreTol && m.volumeDeltaPct <= volPctTol ? "unchanged" : "modified";
    counts[status]++;
    entries.push({
      source: "B",
      id: m.b.id,
      status,
      style: DIFF_OVERLAY_STYLES[status],
      matchedId: m.a.id,
      volumeDelta: m.b.volume - m.a.volume,
    });
  }
  for (const r of diff.removed) {
    counts.removed++;
    entries.push({ source: "A", id: r.id, status: "removed", style: DIFF_OVERLAY_STYLES.removed });
  }
  for (const a of diff.added) {
    counts.added++;
    entries.push({ source: "B", id: a.id, status: "added", style: DIFF_OVERLAY_STYLES.added });
  }

  return { entries, counts };
}
