import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { Part } from "./protocol";
import { isXao, partsAsXaoGroups, readXao, writeXao } from "./xao";

const sample = new Uint8Array(fs.readFileSync(path.join(__dirname, "../examples/XAO/blocks.xao")));
const bytes = (s: string) => new TextEncoder().encode(s);
const file = (shape: string, rest = "") => bytes(`<?xml version="1.0"?>\n<XAO version="1.0" author="me"><geometry name="g">${shape}</geometry>${rest}</XAO>`);

describe("readXao", () => {
  it("reads a file Gmsh wrote", () => {
    expect(isXao(sample)).toBe(true);
    const doc = readXao(sample);
    expect(Buffer.from(doc.brep).toString().startsWith("CASCADE Topology V1")).toBe(true);
    expect(doc.counts).toEqual({ vertex: 14, edge: 23, face: 12, solid: 2 });
    expect(doc.groups).toContainEqual({ name: "Interface & co", kind: "face", elements: [5] });
    expect(doc.groups.map((g) => g.kind)).toEqual(["vertex", "edge", "face", "face", "face", "solid"]);
    expect(doc.fields).toEqual([]);
  });
  it("lists the values stored on the geometry, whose elements are not group elements", () => {
    const doc = readXao(file('<shape format="BREP">CASCADE &lt;x&gt;</shape>', '<groups count="1"><group dimension="face" count="0"/></groups><fields count="1"><field name="color" type="integer" dimension="face"><steps count="1"><step number="0"><element index="0"><value component="0">1</value></element></step></steps></field></fields>'));
    expect(Buffer.from(doc.brep).toString()).toBe("CASCADE <x>");
    expect(doc.groups).toEqual([{ name: "Group 1", kind: "face", elements: [] }]);
    expect(doc.fields).toEqual(["color"]);
  });
  it("says why a file cannot be read", () => {
    expect(() => readXao(bytes("<html/>"))).toThrow(/not an XAO file/);
    expect(() => readXao(file(""))).toThrow(/holds no shape/);
    expect(() => readXao(file('<shape format="BREP"/>'))).toThrow(/holds no shape/);
    expect(() => readXao(file('<shape format="STEP"><![CDATA[x]]></shape>'))).toThrow(/STEP/);
    expect(() => readXao(file('<shape format="BREP" file="wing.brep"/>'))).toThrow(/"wing.brep"/);
  });
});

describe("writing", () => {
  const part = (name: string, on: Partial<Part>): Part => ({ name, color: "#fff", volumes: [], surfaces: [], lines: [], points: [], ...on });
  it("gives each Part a group, and one per kind when it mixes them; ids that are gone are left out", () => {
    const find = (_: string, id: string) => (id === "face-9" ? undefined : Number(id.split("-")[1]));
    expect(partsAsXaoGroups([part("A", { surfaces: ["face-3", "face-1", "face-9"] }), part("B", { volumes: ["solid-0"], points: ["point-2"] }), part("C", { surfaces: ["face-9"] })], find)).toEqual([
      { name: "A", kind: "face", elements: [1, 3] }, { name: "B (solids)", kind: "solid", elements: [0] }, { name: "B (points)", kind: "vertex", elements: [2] },
    ]);
  });
  it("is read back as written", () => {
    const groups = [{ name: 'a "b" <c> & d', kind: "face" as const, elements: [0, 1] }];
    const doc = readXao(bytes(writeXao("\nCASCADE Topology V1\nx", { vertex: [3, 4], edge: [2], face: [1, 5], solid: [] }, groups)));
    expect(doc.groups).toEqual(groups);
    expect(doc.counts).toEqual({ vertex: 2, edge: 1, face: 2, solid: 0 });
    expect(Buffer.from(doc.brep).toString()).toBe("CASCADE Topology V1\nx");
  });
});
