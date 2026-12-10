import { describe, it, expect } from "vitest";
import { stripGmshParametrizationsSection } from "./meshioService";

describe("stripGmshParametrizationsSection", () => {
  const MSH = [
    "$MeshFormat",
    "4.1 0 8",
    "$EndMeshFormat",
    "$Parametrizations",
    "2 12",
    "1 0 0 0 1 0 0 0 1 0 0 0",
    "$EndParametrizations",
    "$Entities",
    "0 0 0 1 1",
    "$EndEntities",
  ].join("\n");

  it("removes the section and leaves every other byte alone", () => {
    const out = stripGmshParametrizationsSection(MSH);
    expect(out).not.toContain("$Parametrizations");
    expect(out).toContain("$MeshFormat");
    expect(out).toContain("$Entities");
    expect(out).toContain("4.1 0 8");
  });

  it("is idempotent on already-stripped text", () => {
    const out = stripGmshParametrizationsSection(MSH);
    expect(stripGmshParametrizationsSection(out)).toBe(out);
  });

  it("strips every occurrence, not just the first", () => {
    const twice = MSH + "\n" + MSH;
    expect(twice.match(/\$Parametrizations/g)?.length).toBe(2);
    expect(stripGmshParametrizationsSection(twice).match(/\$Parametrizations/g)).toBeNull();
  });

  it("tolerates CRLF line endings", () => {
    const crlf = MSH.replace(/\n/g, "\r\n");
    expect(stripGmshParametrizationsSection(crlf)).not.toContain("$Parametrizations");
    expect(stripGmshParametrizationsSection(crlf)).toContain("$EndMeshFormat");
  });
});
