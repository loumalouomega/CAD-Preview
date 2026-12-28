import { frameVertexKey, type FrameEdgeInput, type V3 } from "./frameMembers";

interface Tip {
  opIndex: number;
  edgeId: string;
  end: "start" | "end";
  point: V3;
}

/** Inspect skeleton vertices before any manufacturing extensions or cutbacks. */
export function reviewFrameEnds(records: { opIndex: number; skeleton: FrameEdgeInput[] }[], maxGapMm: number, groundZMm?: number) {
  if (!Number.isFinite(maxGapMm) || maxGapMm <= 0) throw new Error("maxGapMm must be positive and finite.");
  if (groundZMm !== undefined && !Number.isFinite(groundZMm)) throw new Error("groundZMm must be finite.");
  const rising = new Map<string, Tip[]>();
  let lowest = Infinity;
  const tips: Tip[] = [];
  const degree = new Map<string, number>();
  for (const { opIndex, skeleton } of records) {
    for (const edge of skeleton) {
      for (const end of ["start", "end"] as const) {
        const point = edge[end];
        const key = frameVertexKey(point);
        degree.set(key, (degree.get(key) ?? 0) + 1);
        const tip = { opIndex, edgeId: edge.id, end, point };
        tips.push(tip);
        lowest = Math.min(lowest, point[2]);
        const opposite = end === "start" ? edge.end : edge.start;
        if (opposite[2] > point[2] && opposite[2].toFixed(4) !== point[2].toFixed(4)) {
          const members = rising.get(key) ?? [];
          members.push(tip);
          rising.set(key, members);
        }
      }
    }
  }
  const openEnds = [];
  for (const tip of tips) {
    if (degree.get(frameVertexKey(tip.point)) !== 1) continue;
    let nearest: Tip | null = null;
    let distance = Infinity;
    for (const other of tips) {
      if (other.opIndex === tip.opIndex && other.edgeId === tip.edgeId) continue;
      const gap = Math.hypot(other.point[0] - tip.point[0], other.point[1] - tip.point[1], other.point[2] - tip.point[2]);
      if (gap <= maxGapMm && gap < distance) {
        nearest = other;
        distance = gap;
      }
    }
    openEnds.push({ ...tip, nearest, suggestedDistanceMm: nearest ? distance : null });
  }
  // Group by the same joint key as beam export, independently of the gap search.
  const level = groundZMm ?? (tips.length ? lowest : null);
  const supportCandidates = [...rising.values()]
    .filter(([tip]) => tip.point[2].toFixed(4) === level?.toFixed(4))
    .map(members => ({ point: members[0].point, members }));
  return { maxGapMm, openEnds, groundZMm: level, supportCandidates };
}
