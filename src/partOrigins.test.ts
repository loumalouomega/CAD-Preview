import { describe, expect, it } from "vitest";
import { effectiveOrigins, originText, parseOriginRecord, serializeOriginRecord, stepHeaderOrigin } from "./partOrigins";
import { parsePartsJson, serializePartsJson } from "./partsSidecar";
import { bomTsv } from "./bomExport";

describe("part origins", () => {
  it("survive the sidecar, rename included, and old sidecars still load", () => {
    const old = parsePartsJson(JSON.stringify({ version: 1, parts: [{ name: "bolt", color: "#fff" }] }));
    expect(old[0].origins).toBeUndefined();
    const parts = [{ ...old[0], name: "renamed", origins: [{ source: "https://step.parts/p/1", author: "A" }] }];
    expect(parsePartsJson(serializePartsJson("m.stp", parts))[0].origins).toEqual(parts[0].origins);
  });

  it("read unknown for missing data and show sources that disagree", () => {
    expect(originText([], "licence")).toBe("unknown");
    const all = effectiveOrigins([{ licence: "CC-BY 3.0" }], [{ licence: "All rights reserved" }, { licence: "CC-BY 3.0" }]);
    expect(originText(all, "licence")).toBe("CC-BY 3.0 / All rights reserved");
    expect(bomTsv([{ name: "p", color: "#fff", solidCount: 1, surfaceCount: 0, lineCount: 0, pointCount: 0, volume: 1, area: 1, density: null, mass: null, unresolvedIds: [] }])).toContain("unknown\tunknown\tunknown");
  });

  it("takes the author and organisation a STEP header states, never a licence", () => {
    const header = "HEADER;\nFILE_NAME('a.step','2026-01-01',('Jo O''Neil'),('ACME'),'x','y','z');";
    expect(stepHeaderOrigin(header)).toEqual({ source: "STEP file header", author: "Jo O'Neil, ACME" });
    expect(stepHeaderOrigin("FILE_NAME('a','b',(''),('Unknown'),'x','y','');")).toBeUndefined();
  });

  it("round-trips a download record", () => {
    expect(parseOriginRecord(serializeOriginRecord([{ source: "u" }]))).toEqual([{ source: "u" }]);
    expect(parseOriginRecord("not json")).toEqual([]);
  });
});
