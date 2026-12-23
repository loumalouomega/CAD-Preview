import { describe, it, expect } from "vitest";
import { normalizeViewerDefaults, DEFAULT_VIEWER_DEFAULTS } from "./viewerDefaults";

describe("normalizeViewerDefaults", () => {
  it("returns defaults for garbage/missing input", () => {
    expect(normalizeViewerDefaults(undefined)).toEqual(DEFAULT_VIEWER_DEFAULTS);
    expect(normalizeViewerDefaults(null)).toEqual(DEFAULT_VIEWER_DEFAULTS);
    expect(normalizeViewerDefaults("nope")).toEqual(DEFAULT_VIEWER_DEFAULTS);
    expect(normalizeViewerDefaults(42)).toEqual(DEFAULT_VIEWER_DEFAULTS);
    expect(normalizeViewerDefaults([])).toEqual(DEFAULT_VIEWER_DEFAULTS);
    expect(normalizeViewerDefaults({})).toEqual(DEFAULT_VIEWER_DEFAULTS);
  });

  it("accepts a well-formed object unchanged", () => {
    const opts = { background: "#000000", meshSizePreset: "fine" as const, showGridAndAxes: false, upAxis: "z" as const, singleKeyCommands: true, navigationPreset: "fusion" as const, ribbon: false, ribbonCommands: "full" as const, tessellationQuality: "fine" as const, keymap: { extrude: "x" } };
    expect(normalizeViewerDefaults(opts)).toEqual(opts);
  });

  it("defaults ribbonCommands unless exactly full", () => {
    for (const bad of ["Full", "", 1, true, null]) expect(normalizeViewerDefaults({ ribbonCommands: bad }).ribbonCommands).toBe("essential");
  });

  it("accepts a 3-digit hex background", () => {
    expect(normalizeViewerDefaults({ background: "#fff" }).background).toBe("#fff");
  });

  it("defaults background unless a valid CSS hex color", () => {
    expect(normalizeViewerDefaults({ background: "red" }).background).toBe(DEFAULT_VIEWER_DEFAULTS.background);
    expect(normalizeViewerDefaults({ background: "#12" }).background).toBe(DEFAULT_VIEWER_DEFAULTS.background);
    expect(normalizeViewerDefaults({ background: 123 }).background).toBe(DEFAULT_VIEWER_DEFAULTS.background);
  });

  it("defaults meshSizePreset unless exactly coarse/medium/fine", () => {
    expect(normalizeViewerDefaults({ meshSizePreset: "coarse" }).meshSizePreset).toBe("coarse");
    expect(normalizeViewerDefaults({ meshSizePreset: "extra-fine" }).meshSizePreset).toBe(
      DEFAULT_VIEWER_DEFAULTS.meshSizePreset
    );
  });

  it("defaults showGridAndAxes unless a boolean", () => {
    expect(normalizeViewerDefaults({ showGridAndAxes: false }).showGridAndAxes).toBe(false);
    expect(normalizeViewerDefaults({ showGridAndAxes: "false" }).showGridAndAxes).toBe(
      DEFAULT_VIEWER_DEFAULTS.showGridAndAxes
    );
  });

  it("defaults upAxis unless exactly y/z", () => {
    expect(normalizeViewerDefaults({ upAxis: "z" }).upAxis).toBe("z");
    expect(normalizeViewerDefaults({ upAxis: "x" }).upAxis).toBe(DEFAULT_VIEWER_DEFAULTS.upAxis);
  });

  it("singleKeyCommands is off by default and only true for a real boolean", () => {
    expect(DEFAULT_VIEWER_DEFAULTS.singleKeyCommands).toBe(false);
    expect(normalizeViewerDefaults({ singleKeyCommands: true }).singleKeyCommands).toBe(true);
    expect(normalizeViewerDefaults({ singleKeyCommands: "true" }).singleKeyCommands).toBe(false);
    expect(normalizeViewerDefaults({ singleKeyCommands: 1 }).singleKeyCommands).toBe(false);
  });

  it("defaults tessellationQuality unless draft/standard/fine", () => {
    expect(normalizeViewerDefaults({ tessellationQuality: "draft" }).tessellationQuality).toBe("draft");
    expect(normalizeViewerDefaults({ tessellationQuality: "fine" }).tessellationQuality).toBe("fine");
    expect(normalizeViewerDefaults({ tessellationQuality: "ultra" }).tessellationQuality).toBe(
      DEFAULT_VIEWER_DEFAULTS.tessellationQuality
    );
  });

  it("normalizes keymap to string-valued entries only", () => {
    expect(normalizeViewerDefaults({ keymap: "bad" }).keymap).toEqual({});
    expect(normalizeViewerDefaults({ keymap: ["e"] }).keymap).toEqual({});
    expect(normalizeViewerDefaults({ keymap: { extrude: "x", fillet: 42, hole: "" } }).keymap).toEqual({
      extrude: "x",
      hole: "",
    });
  });

  it("DEFAULT_VIEWER_DEFAULTS is itself valid", () => {
    expect(normalizeViewerDefaults(DEFAULT_VIEWER_DEFAULTS)).toEqual(DEFAULT_VIEWER_DEFAULTS);
  });
});
