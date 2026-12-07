import type { EntityType, Part } from "../protocol";
import type { SelectedEntity } from "./selection";

export interface SelectionSummary {
  counts: Record<EntityType, number>;
  parts: string[];
  sample: Array<{ entityType: EntityType; entityId: string }>;
}

const SAMPLE_LIMIT = 16;

/**
 * Pure summary of the current selection for embedder `selectionChanged` events:
 * per-kind counts, unique Part names owning any selected entity, and a bounded
 * id sample.
 */
export function summarizeSelectionForEmbedder(
  selected: readonly SelectedEntity[],
  parts: readonly Part[]
): SelectionSummary {
  const counts: Record<EntityType, number> = { volume: 0, surface: 0, line: 0, point: 0 };
  const selectedKeys = new Set<string>();
  const sample: Array<{ entityType: EntityType; entityId: string }> = [];
  for (const s of selected) {
    counts[s.entityType] = (counts[s.entityType] ?? 0) + 1;
    selectedKeys.add(`${s.entityType}:${s.entityId}`);
    if (sample.length < SAMPLE_LIMIT) {
      sample.push({ entityType: s.entityType, entityId: s.entityId });
    }
  }
  const partNames: string[] = [];
  for (const p of parts) {
    const hit =
      p.volumes.some((id) => selectedKeys.has(`volume:${id}`)) ||
      p.surfaces.some((id) => selectedKeys.has(`surface:${id}`)) ||
      p.lines.some((id) => selectedKeys.has(`line:${id}`)) ||
      p.points.some((id) => selectedKeys.has(`point:${id}`));
    if (hit) partNames.push(p.name);
  }
  return { counts, parts: partNames, sample };
}
