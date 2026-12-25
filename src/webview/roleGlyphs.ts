import type { PartRole } from "../protocol";

export type RoleGlyphKind =
  | "inward-arrow"
  | "outward-arrow"
  | "support"
  | "wall"
  | "symmetry"
  | "interface";

export interface RoleGlyphCandidate {
  position: [number, number, number];
  normal: [number, number, number];
  role: PartRole;
  screenX: number;
  screenY: number;
}

export interface RoleGlyphSpec {
  position: [number, number, number];
  normal: [number, number, number];
  role: PartRole;
  kind: RoleGlyphKind;
  color: number;
}

export function roleGlyphKind(role: PartRole): RoleGlyphKind {
  switch (role) {
    case "inlet":
    case "loaded":
      return "inward-arrow";
    case "outlet":
    case "far-field":
    case "free":
      return "outward-arrow";
    case "fixed":
      return "support";
    case "wall":
      return "wall";
    case "symmetry":
      return "symmetry";
    case "interface":
    case "contact-primary":
    case "contact-secondary":
      return "interface";
    case "keep-solid":
      return "support";
    case "keep-empty":
      return "wall";
  }
}

export function roleGlyphColor(role: PartRole): number {
  switch (role) {
    case "inlet":
      return 0x22c55e;
    case "outlet":
      return 0xf97316;
    case "loaded":
      return 0xef4444;
    case "fixed":
      return 0x3b82f6;
    case "wall":
      return 0x94a3b8;
    case "symmetry":
      return 0x06b6d4;
    case "interface":
    case "contact-primary":
      return 0xa855f7;
    case "contact-secondary":
      return 0xec4899;
    case "far-field":
    case "free":
      return 0x14b8a6;
    case "keep-solid":
      return 0x65a30d;
    case "keep-empty":
      return 0x78716c;
  }
}

/**
 * Declutters role glyph candidates on a screen-space grid so dense faces keep
 * at most one glyph per `cellPx × cellPx` screen cell.
 */
export function declutterRoleGlyphs(
  candidates: readonly RoleGlyphCandidate[],
  cellPx = 40
): RoleGlyphSpec[] {
  const step = Math.max(8, cellPx);
  const occupied = new Set<string>();
  const out: RoleGlyphSpec[] = [];
  for (const c of candidates) {
    const key = `${Math.floor(c.screenX / step)},${Math.floor(c.screenY / step)}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    out.push({
      position: c.position,
      normal: c.normal,
      role: c.role,
      kind: roleGlyphKind(c.role),
      color: roleGlyphColor(c.role),
    });
  }
  return out;
}
