import { describe, expect, it } from "vitest";
import { DEFECT_LABELS, verdictText } from "./repairPanel";

describe("repair panel wording", () => {
  it("never leaves the verdict to colour alone", () => {
    expect(verdictText({ verdict: "clean", watertight: true }).text).toMatch(/^✓/);
    expect(verdictText({ verdict: "repairable", watertight: false }).text).toMatch(/^⚠/);
    expect(verdictText({ verdict: "defective", watertight: false }).text).toMatch(/^✕/);
  });
  it("labels every defect kind with a hint", () => {
    for (const [kind, v] of Object.entries(DEFECT_LABELS)) {
      expect(v.label, kind).not.toBe("");
      expect(v.hint, kind).not.toBe("");
    }
  });
});
