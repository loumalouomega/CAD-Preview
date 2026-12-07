import { describe, it, expect } from "vitest";
import { declutterRoleGlyphs, roleGlyphColor, roleGlyphKind } from "./roleGlyphs";

describe("roleGlyphs", () => {
  it("maps every PartRole to a distinct visual glyph kind and colour", () => {
    expect(roleGlyphKind("inlet")).toBe("inward-arrow");
    expect(roleGlyphKind("loaded")).toBe("inward-arrow");
    expect(roleGlyphKind("outlet")).toBe("outward-arrow");
    expect(roleGlyphKind("fixed")).toBe("support");
    expect(roleGlyphKind("wall")).toBe("wall");
    expect(roleGlyphKind("symmetry")).toBe("symmetry");
    expect(roleGlyphKind("interface")).toBe("interface");
    expect(roleGlyphColor("inlet")).not.toBe(roleGlyphColor("loaded"));
  });

  it("declutters candidates on a screen-space grid", () => {
    const out = declutterRoleGlyphs([
      { position: [0, 0, 0], normal: [0, 0, 1], role: "inlet", screenX: 10, screenY: 10 },
      { position: [1, 0, 0], normal: [0, 0, 1], role: "inlet", screenX: 25, screenY: 25 },
      { position: [50, 0, 0], normal: [0, 0, 1], role: "fixed", screenX: 120, screenY: 10 },
    ], 40);
    expect(out).toHaveLength(2);
    expect(out[0].kind).toBe("inward-arrow");
    expect(out[1].kind).toBe("support");
  });
});
