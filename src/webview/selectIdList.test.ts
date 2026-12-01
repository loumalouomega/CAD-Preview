import { describe, it, expect } from "vitest";
import { parseSelectIdList, parseSelectCommand, MAX_ID_RANGE_SPAN } from "./selectIdList";
import { formatEntityReference, formatEntityReferences } from "./entityReference";

describe("parseSelectIdList", () => {
  it("parses single ids of every kind", () => {
    const r = parseSelectIdList("solid-0 face-3 edge-12 point-4 node-2");
    expect(r.invalid).toEqual([]);
    expect(r.refs).toEqual([
      { entityId: "solid-0", entityType: "volume" },
      { entityId: "face-3", entityType: "surface" },
      { entityId: "edge-12", entityType: "line" },
      { entityId: "point-4", entityType: "point" },
      { entityId: "node-2", entityType: "volume" },
    ]);
  });

  it("expands ascending and descending ranges and deduplicates", () => {
    const r = parseSelectIdList("face-3, face-5..7; edge-2..0 face-6");
    expect(r.invalid).toEqual([]);
    expect(r.refs.map((x) => x.entityId)).toEqual([
      "face-3",
      "face-5",
      "face-6",
      "face-7",
      "edge-2",
      "edge-1",
      "edge-0",
    ]);
  });

  it("reports unrecognized tokens and oversized ranges in invalid", () => {
    const r = parseSelectIdList(`face-1 bogus face-abc face-0..${MAX_ID_RANGE_SPAN + 10}`);
    expect(r.refs).toEqual([{ entityId: "face-1", entityType: "surface" }]);
    expect(r.invalid).toEqual(["bogus", "face-abc", `face-0..${MAX_ID_RANGE_SPAN + 10}`]);
  });

  it("parses a pasted Copy-reference block with opCount and stored SelectorQuery", () => {
    const query = { version: 1 as const, source: { kind: "bucket" as const, op: 2, role: "endCap" as const } };
    const block = formatEntityReferences([
      { path: "examples/STP/bull.stp", entityId: "face-12", opCount: 3, query },
      { path: "examples/STP/bull.stp", entityId: "edge-4", opCount: 3 },
    ]);
    const r = parseSelectIdList(block);
    expect(r.invalid).toEqual([]);
    expect(r.refs).toEqual([
      { entityId: "face-12", entityType: "surface", opCount: 3, query },
      { entityId: "edge-4", entityType: "line", opCount: 3 },
    ]);
  });

  it("parses a single-op Copy-reference line without a query", () => {
    const line = formatEntityReference({ path: "part.step", entityId: "face-0", opCount: 1 });
    const r = parseSelectIdList(line);
    expect(r.invalid).toEqual([]);
    expect(r.refs).toEqual([{ entityId: "face-0", entityType: "surface", opCount: 1 }]);
  });
});

describe("parseSelectCommand", () => {
  it("recognizes 'select face-3 face-7..9'", () => {
    const cmd = parseSelectCommand("select face-3 face-7..9");
    expect(cmd).not.toBeNull();
    expect(cmd!.parsed.refs.map((x) => x.entityId)).toEqual(["face-3", "face-7", "face-8", "face-9"]);
  });

  it("returns null for non-select queries or queries with no valid ids", () => {
    expect(parseSelectCommand("fillet")).toBeNull();
    expect(parseSelectCommand("select")).toBeNull();
    expect(parseSelectCommand("select nothing-here")).toBeNull();
  });
});
