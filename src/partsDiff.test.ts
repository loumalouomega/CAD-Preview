import { describe, expect, it } from "vitest";
import { diffParts } from "./partsDiff";
import type { Part } from "./protocol";

const part = (name: string, extra: Partial<Part> = {}): Part => ({
  name, color: "#123456", volumes: [], surfaces: [], lines: [], points: [], ...extra,
});

describe("diffParts", () => {
  it("a rename by stable id is one renamed event, not delete+add", () => {
    const before = [part("Inlet", { id: "p1", surfaces: ["face-0"] })];
    const after = [part("Inlet-2", { id: "p1", surfaces: ["face-0"] })];
    expect(diffParts(before, after)).toEqual({
      renamed: [{ id: "p1", from: "Inlet", to: "Inlet-2" }],
      deleted: [], added: [], membershipChanged: [],
    });
  });

  it("without ids a rename still reads as delete+add (the legacy ambiguity)", () => {
    const before = [part("Inlet")];
    const after = [part("Inlet-2")];
    const out = diffParts(before, after);
    expect(out.renamed).toEqual([]);
    expect(out.deleted).toEqual([{ name: "Inlet" }]);
    expect(out.added).toEqual([{ name: "Inlet-2" }]);
  });

  it("membership change on the same id is reported, name unchanged", () => {
    const before = [part("Wall", { id: "p9", surfaces: ["face-0"] })];
    const after = [part("Wall", { id: "p9", surfaces: ["face-0", "face-1"] })];
    const out = diffParts(before, after);
    expect(out.membershipChanged).toEqual([{ id: "p9", name: "Wall" }]);
    expect(out.renamed).toEqual([]);
    expect(out.deleted).toEqual([]);
    expect(out.added).toEqual([]);
  });

  it("identical lists diff to nothing (order-insensitive membership)", () => {
    const before = [part("A", { id: "p1", surfaces: ["face-0", "face-1"] })];
    const after = [part("A", { id: "p1", surfaces: ["face-1", "face-0"] })];
    expect(diffParts(before, after)).toEqual({ renamed: [], deleted: [], added: [], membershipChanged: [] });
  });

  it("delete and add in one step are both reported by name", () => {
    const out = diffParts([part("Old", { id: "p1" })], [part("New", { id: "p2" })]);
    expect(out.deleted).toEqual([{ id: "p1", name: "Old" }]);
    expect(out.added).toEqual([{ id: "p2", name: "New" }]);
  });
});
