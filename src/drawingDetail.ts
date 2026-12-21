/**
 * Circular detail-view cropping and magnification for multi-view drawing sheets
 * (roadmap "Drawing-sheet section views and detail callouts").
 *
 * Pure and DOM-free: clips projected 2D visible/hidden segments against a
 * circular crop region `(cx, cy, r)` on a parent view using exact analytic
 * line–circle intersection, translates the origin to `(cx, cy)`, and scales
 * every clipped segment by the detail magnification factor.
 */

export interface DetailSeg2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hidden?: boolean;
}

export interface DetailCalloutSpec {
  /** Label printed on the parent circle and detail title, e.g. `"B"`. */
  label: string;
  /** Crop circle center in parent-view 2D coordinates. */
  center: readonly [number, number];
  /** Crop circle radius (> 0) in parent-view 2D coordinates. */
  radius: number;
  /** Magnification relative to parent view (> 0), e.g. `2` for 2:1. */
  magnification: number;
}

export interface DetailViewResult {
  label: string;
  title: string;
  center: [number, number];
  radius: number;
  magnification: number;
  /** Clipped, re-centered, and magnified segments in detail-view coordinates. */
  segments: DetailSeg2D[];
  /** Number of input segments that intersected or lay inside the crop circle. */
  clippedCount: number;
}

/**
 * Clips a 2D line segment `(x1, y1) -> (x2, y2)` to the closed circle
 * centered at `(cx, cy)` with radius `r`. Returns `null` if wholly outside.
 */
export function clipSegmentToCircle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number,
): [number, number, number, number] | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a <= 1e-18) {
    return fx * fx + fy * fy <= r * r ? [x1, y1, x2, y2] : null;
  }
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  const t0 = Math.max(0, (-b - sqrtD) / (2 * a));
  const t1 = Math.min(1, (-b + sqrtD) / (2 * a));
  if (t1 < t0 - 1e-12) return null;
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
}

/** Formats a detail view title such as `DETAIL B — SCALE 2:1` or `DETAIL A — SCALE 3:2`. */
export function formatDetailTitle(label: string, magnification: number): string {
  const clean = label.trim() || "B";
  if (Math.abs(magnification - Math.round(magnification)) < 1e-6 && magnification >= 1) {
    return `DETAIL ${clean} — SCALE ${Math.round(magnification)}:1`;
  }
  const rounded = Math.round(magnification * 100) / 100;
  return `DETAIL ${clean} — SCALE ${rounded}:1`;
}

/** Builds a magnified circular detail view from a parent view's projected 2D segments. */
export function extractDetailView(
  segments: readonly DetailSeg2D[],
  spec: DetailCalloutSpec,
): DetailViewResult {
  if (!(spec.radius > 0) || !Number.isFinite(spec.radius)) {
    throw new Error("Detail callout radius must be finite and positive.");
  }
  if (!(spec.magnification > 0) || !Number.isFinite(spec.magnification)) {
    throw new Error("Detail callout magnification must be finite and positive.");
  }
  const [cx, cy] = spec.center;
  const r = spec.radius;
  const k = spec.magnification;
  const out: DetailSeg2D[] = [];

  for (const s of segments) {
    const clipped = clipSegmentToCircle(s.x1, s.y1, s.x2, s.y2, cx, cy, r);
    if (!clipped) continue;
    out.push({
      x1: (clipped[0] - cx) * k,
      y1: (clipped[1] - cy) * k,
      x2: (clipped[2] - cx) * k,
      y2: (clipped[3] - cy) * k,
      ...(s.hidden ? { hidden: true } : {}),
    });
  }

  return {
    label: spec.label.trim() || "B",
    title: formatDetailTitle(spec.label, k),
    center: [cx, cy],
    radius: r * k,
    magnification: k,
    segments: out,
    clippedCount: out.length,
  };
}
