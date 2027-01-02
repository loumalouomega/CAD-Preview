import { describe, expect, it } from "vitest";
import { balanceEdgeCounts } from "./structuredBalance";

describe("balanceEdgeCounts", () => {
  it("two-box fixture shape: shared-loop component picks the median, changes reported", () => {
    // Edges: A-half requested 4, B-half requested 6, shared loop requested by both.
    const requests = new Map<string, readonly number[]>([
      ["a1", [4]], ["a2", [4]], ["s1", [4, 6]], ["s2", [4, 6]], ["b1", [6]], ["b2", [6]],
    ]);
    const equalities: Array<[string, string]> = [
      ["a1", "s1"], ["s1", "b1"], ["a2", "s2"], ["s2", "b2"], ["s1", "s2"],
    ];
    const out = balanceEdgeCounts({ requests, equalities });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // One component (all linked): requests [4,4,4,6,6,6] → lower median 4.
    expect(new Set(out.counts.values())).toEqual(new Set([4]));
    expect(out.changed.map((c) => c.edge)).toEqual(["b1", "b2"]);
    expect(out.changed.every((c) => c.from[0] === 6 && c.to === 4)).toBe(true);
    // L1 cost over every (edge, request) pair: b1,b2 move 6->4 (2+2) and the
    // shared edges each shed their 6-request (2+2) = 8 — the lp_solve optimum.
    const cost = [...requests.entries()].reduce((s, [e, rs]) => s + rs.reduce((a, r) => a + Math.abs(r - (out.counts.get(e) ?? 0)), 0), 0);
    expect(cost).toBe(8);
  });

  it("keeps separate components at their own requests", () => {
    const out = balanceEdgeCounts({
      requests: new Map([["a", [3]], ["b", [7]]]),
      equalities: [],
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.counts.get("a")).toBe(3);
    expect(out.counts.get("b")).toBe(7);
    expect(out.changed).toEqual([]);
  });

  it("a pin wins over requests", () => {
    const out = balanceEdgeCounts({
      requests: new Map([["a", [4]], ["b", [4]]]),
      equalities: [["a", "b"]],
      pinned: new Map([["b", 9]]),
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.counts.get("a")).toBe(9);
    expect(out.changed.map((c) => c.edge)).toEqual(["a", "b"]);
  });

  it("conflicting pins in one component are infeasible and name the edges", () => {
    const out = balanceEdgeCounts({
      requests: new Map([["a", [4]], ["b", [6]], ["c", [6]]]),
      equalities: [["a", "b"], ["b", "c"]],
      pinned: new Map([["a", 4], ["c", 6]]),
    });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.edges).toEqual(["a", "b", "c"]);
    expect(out.reason).toMatch(/pinned to different counts/);
  });

  it("follows a mesh size only where nobody asked for a count, without reporting it", () => {
    const sized = new Map([["a", [5]], ["b", [9]], ["c", [7]], ["d", [4]]]);
    const r = balanceEdgeCounts({ requests: new Map([["d", [12]]]), sized, equalities: [["a", "b"], ["b", "c"], ["d", "e"]] });
    expect(r.ok && Object.fromEntries(r.counts)).toEqual({ a: 7, b: 7, c: 7, d: 12, e: 12 });
    expect(r.ok && r.changed).toEqual([]);
  });

  it("never below 2 nodes", () => {
    const out = balanceEdgeCounts({
      requests: new Map([["a", [1]]]),
      equalities: [],
      pinned: new Map([["a", 1]]),
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.counts.get("a")).toBe(2);
  });
});
