import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { brepVersion, readableBrep } from "./brepText";

const v3 = new Uint8Array(fs.readFileSync(path.join(__dirname, "../examples/BREP/topology-v3.brep")));
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

describe("readableBrep", () => {
  it("rewrites version 3 as version 1, changing only the version line and the normals flag", () => {
    expect(brepVersion(v3)).toBe(3);
    const out = text(readableBrep(v3));
    expect(brepVersion(bytes(out))).toBe(1);
    const source = text(v3);
    expect(out.slice(out.indexOf("TShapes"))).toBe(source.slice(source.indexOf("TShapes")));
    expect(out.slice(out.indexOf("Curve2ds"), out.indexOf("Triangulations"))).toBe(source.slice(source.indexOf("Curve2ds"), source.indexOf("Triangulations")));
    expect(source).toContain("\n4 2 1 0 0\n");
    expect(out).toContain("\n4 2 1 0\n");
  });
  it("drops the normals of a triangulation that has them", () => {
    const one = "CASCADE Topology V3, (c) Open Cascade\nTriangulations 2\n3 1 0 1 0.5\n0 0 0 1 0 0 0 1 0 1 2 3 0 0 1 0 0 1 0 0 1\n3 1 1 0 0.25\n0 0 0 1 0 0 0 1 0 0 0 1 0 0 1 1 2 3 \n\nTShapes 1\n";
    expect(text(readableBrep(bytes(one))).split("\n").map((l) => l.trim()).filter(Boolean)).toEqual([
      "CASCADE Topology V1, (c) Matra-Datavision", "Triangulations 2", "3 1 0 0.5", "0 0 0 1 0 0 0 1 0 1 2 3", "3 1 1 0.25", "0 0 0 1 0 0 0 1 0 0 0 1 0 0 1 1 2 3", "TShapes 1",
    ]);
  });
  it("returns older files untouched and refuses what it cannot convert", () => {
    const old = bytes("DBRep_DrawableShape\n\nCASCADE Topology V1, (c) Matra-Datavision\nLocations 0\n");
    expect(readableBrep(old)).toBe(old);
    expect(() => readableBrep(bytes("CASCADE Topology V4, (c) Open Cascade\n"))).toThrow(/version 4/);
    expect(() => readableBrep(bytes("Open CASCADE Topology V4 (c)\n\0\0"))).toThrow(/binary/);
    expect(() => readableBrep(v3.slice(0, 9000))).toThrow(/incomplete/);
  });
});
