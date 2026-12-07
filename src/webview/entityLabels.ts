/**
 * Pure screen-space decluttering and canvas rendering for viewport entity id
 * labels (`face-12`, `edge-40`, `solid-0`, `vertex-3`).
 *
 * Kept DOM/canvas-free at module scope so vitest (no jsdom) can unit-test
 * `declutterEntityLabels`; `drawEntityLabelsCanvas` is only called at runtime
 * inside `renderViewRequest` when `entityLabels` is enabled.
 */
import type { EntityType } from "../protocol";

export interface EntityLabelCandidate {
  entityId: string;
  entityType: EntityType;
  /** CSS pixels relative to the viewport container's top-left. */
  x: number;
  y: number;
  /** Normalized device coordinate z in [-1, 1] (smaller = closer to camera). */
  depth: number;
}

export interface DeclutteredLabels {
  labels: EntityLabelCandidate[];
  total: number;
  capped: boolean;
}

export const DEFAULT_MAX_ENTITY_LABELS = 40;

/**
 * Sorts candidates front-to-back, drops off-screen entries, keeps at most one
 * label per `(cellW × cellH)` screen grid cell, and caps at `maxLabels`.
 */
export function declutterEntityLabels(
  candidates: readonly EntityLabelCandidate[],
  width: number,
  height: number,
  maxLabels = DEFAULT_MAX_ENTITY_LABELS,
  cellW = 72,
  cellH = 22
): DeclutteredLabels {
  const marginX = 16;
  const marginY = 12;
  const inBounds = candidates.filter(
    (c) =>
      Number.isFinite(c.x) &&
      Number.isFinite(c.y) &&
      Number.isFinite(c.depth) &&
      c.x >= marginX &&
      c.x <= width - marginX &&
      c.y >= marginY &&
      c.y <= height - marginY
  );
  const sorted = [...inBounds].sort((a, b) =>
    a.depth !== b.depth ? a.depth - b.depth : a.entityId.localeCompare(b.entityId)
  );
  const occupied = new Set<string>();
  const placed: EntityLabelCandidate[] = [];
  for (const c of sorted) {
    const gx = Math.floor(c.x / cellW);
    const gy = Math.floor(c.y / cellH);
    const key = `${gx},${gy}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    placed.push(c);
    if (placed.length >= maxLabels) break;
  }
  return {
    labels: placed,
    total: candidates.length,
    capped: placed.length < candidates.length,
  };
}

/**
 * Renders `labels` onto a transparent Canvas2D matching `pixelWidth × pixelHeight`
 * (scaled by `dpr`) for compositing into `render_snapshot` PNGs.
 */
export function renderEntityLabelsCanvas(
  labels: readonly EntityLabelCandidate[],
  cssWidth: number,
  cssHeight: number,
  dpr = 1
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cssWidth * dpr));
  canvas.height = Math.max(1, Math.round(cssHeight * dpr));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(dpr, dpr);
  ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (const l of labels) {
    const padX = 5;
    const boxH = 16;
    const textW = ctx.measureText(l.entityId).width;
    const boxW = textW + padX * 2;
    const left = l.x - boxW / 2;
    const top = l.y - boxH / 2;
    ctx.fillStyle = "rgba(24, 24, 28, 0.84)";
    ctx.fillRect(left, top, boxW, boxH);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, boxW - 1, boxH - 1);
    ctx.fillStyle = "#f4f4f5";
    ctx.fillText(l.entityId, l.x, l.y + 0.5);
  }
  return canvas;
}
