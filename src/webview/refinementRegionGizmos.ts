/**
 * Pure geometry/transform helpers for interactive viewport refinement region
 * gizmos (sphere, box, cylinder). DOM-free and Three.js-free so vitest can
 * unit-test gizmo drag math directly.
 */
import type { Vec3 } from "../editOps";
import type { RefinementRegion } from "../meshOptions";

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

/** World-space anchor point where the TransformControls gizmo attaches. */
export function regionCenter(r: RefinementRegion): Vec3 {
  if (r.kind === "box") {
    return [
      (r.min[0] + r.max[0]) * 0.5,
      (r.min[1] + r.max[1]) * 0.5,
      (r.min[2] + r.max[2]) * 0.5,
    ];
  }
  return [...r.center];
}

/**
 * Applies a TransformControls delta (`positionDelta` translation and
 * `scaleDelta` scaling around the region's centre) to `base`, returning a
 * new `RefinementRegion` with coordinates rounded to 4 decimal places.
 */
export function applyGizmoDeltaToRegion(
  base: RefinementRegion,
  delta: { positionDelta: Vec3; scaleDelta: Vec3 }
): RefinementRegion {
  const [dx, dy, dz] = delta.positionDelta;
  const sx = Math.max(1e-3, Math.abs(delta.scaleDelta[0]));
  const sy = Math.max(1e-3, Math.abs(delta.scaleDelta[1]));
  const sz = Math.max(1e-3, Math.abs(delta.scaleDelta[2]));

  if (base.kind === "sphere") {
    const s = Math.max(sx, sy, sz);
    return {
      ...base,
      center: [round4(base.center[0] + dx), round4(base.center[1] + dy), round4(base.center[2] + dz)],
      radius: Math.max(1e-4, round4(base.radius * s)),
    };
  }
  if (base.kind === "box") {
    const cx = (base.min[0] + base.max[0]) * 0.5 + dx;
    const cy = (base.min[1] + base.max[1]) * 0.5 + dy;
    const cz = (base.min[2] + base.max[2]) * 0.5 + dz;
    const hx = Math.max(1e-4, ((base.max[0] - base.min[0]) * 0.5) * sx);
    const hy = Math.max(1e-4, ((base.max[1] - base.min[1]) * 0.5) * sy);
    const hz = Math.max(1e-4, ((base.max[2] - base.min[2]) * 0.5) * sz);
    return {
      ...base,
      min: [round4(cx - hx), round4(cy - hy), round4(cz - hz)],
      max: [round4(cx + hx), round4(cy + hy), round4(cz + hz)],
    };
  }
  const sRad = Math.max(sx, sy, sz);
  return {
    ...base,
    center: [round4(base.center[0] + dx), round4(base.center[1] + dy), round4(base.center[2] + dz)],
    axis: [round4(base.axis[0] * sx), round4(base.axis[1] * sy), round4(base.axis[2] * sz)],
    radius: Math.max(1e-4, round4(base.radius * sRad)),
  };
}

/** Short label for the FE Mesh panel's region selector dropdown. */
export function formatRegionLabel(r: RefinementRegion, index: number, outside: boolean): string {
  const tag = r.name ? `${r.name} (${r.kind})` : `#${index + 1} ${r.kind}`;
  return outside ? `${tag} [outside]` : tag;
}
