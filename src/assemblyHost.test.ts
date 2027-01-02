import { describe, expect, it } from "vitest";
import { AssemblyHost } from "./assemblyHost";
import type { ExplodedView } from "./explodedViews";
import type { PlanReport, RemovalReport, UnitSpec } from "./disassemblyHost";
import type { HostToWebview, Part } from "./protocol";

const part = (name: string, id: string, volumes: string[]): Part => ({ name, id, color: "#111111", volumes, surfaces: [], lines: [], points: [] });
const parts = [part("Lid", "p1", ["solid-1"]), part("Bolts", "p2", ["solid-2", "solid-3"]), part("Face only", "p3", [])];
const units: UnitSpec[] = [{ id: "p1", name: "Lid", solids: ["solid-1"] }, { id: "p2", name: "Bolts", solids: ["solid-2", "solid-3"] }];
const checked = { confirmed: true, exactChecks: 4, threshold: 0.1, units: [...units, { id: "solid-4", name: "solid-4", solids: ["solid-4"] }], warnings: [] };
const up = { direction: [0, 0, 1] as [number, number, number], label: "+Z", travel: 10, distance: 12, together: false };

function host() {
  const sent: HostToWebview[] = [], asked: unknown[][] = [];
  let saved = 0;
  const h = new AssemblyHost({
    post: (m) => void sent.push(m),
    parts: () => parts,
    check: async (...a) => { asked.push(a); return { ways: [], blocked: [], overlapping: [], after: { before: [{ ids: ["p2"], ...up }], then: { ids: ["solid-4"], ...up } }, ...checked } as RemovalReport; },
    plan: async (...a) => { asked.push(a); return { steps: [{ ids: ["p2", "solid-4"], ...up }], base: "p1", stuck: [], overlapping: [], ...checked } as PlanReport; },
    save: async () => { saved++; },
  });
  return { h, sent, asked, saved: () => saved };
}
const view = (id: string): ExplodedView => ({ name: "Service", steps: [{ move: [{ id }], direction: [0, 0, 1], distance: 5 }] });

describe("AssemblyHost", () => {
  it("asks about a Part by name or by one of its solids", async () => {
    const { h, asked, sent } = host();
    await h.removal({ type: "removalRequest", requestId: "1", part: "Lid", allowance: 0.2 });
    await h.removal({ type: "removalRequest", requestId: "2", part: "solid-3" });
    await h.removal({ type: "removalRequest", requestId: "3", part: "solid-9" });
    expect(asked).toEqual([[units, "p1", { allowance: 0.2 }], [units, "p2", {}], [units, "solid-9", {}]]);
    expect(sent[0]).toMatchObject({ type: "removalResult", requestId: "1", report: { after: { before: [{ move: [{ part: "Bolts", partId: "p2" }], direction: [0, 0, 1], distance: 12 }], then: { move: [{ id: "solid-4" }] } } } });
  });

  it("says why a question cannot be answered", async () => {
    const { h, sent } = host();
    await h.removal({ type: "removalRequest", requestId: "1", part: "Nut" });
    await h.removal({ type: "removalRequest", requestId: "2", part: "Face only" });
    await h.plan({ type: "disassemblyRequest", requestId: "3", base: "face-2" });
    expect(sent.map((m) => (m.type === "assemblyError" ? `${m.requestId} ${m.message}` : m.type))).toEqual([
      expect.stringContaining('1 There is no part "Nut"'), '2 The part "Face only" has no solids.', "3 Only parts and solids can move, not face-2.",
    ]);
  });

  it("turns a plan into steps that can be stored", async () => {
    const { h, sent, asked } = host();
    await h.plan({ type: "disassemblyRequest", requestId: "1", base: "Lid" });
    expect(asked[0]).toEqual([units, { base: "p1" }]);
    expect(sent[0]).toMatchObject({ type: "disassemblyResult", steps: [{ move: [{ part: "Bolts", partId: "p2" }, { id: "solid-4" }], distance: 12 }], report: { base: "p1" } });
  });

  it("keeps the list, saves a change, and follows renumbered solids", async () => {
    const { h, sent, saved } = host();
    h.adopt([view("solid-4")]);
    h.adopt([view("solid-4")]);
    expect(sent).toHaveLength(1);
    await h.change([view("solid-4"), { name: "broken" }]);
    expect(h.views).toEqual([view("solid-4")]);
    expect(saved()).toBe(1);
    expect(h.moved([view("solid-4")], [view("solid-7")])).toBe(true);
    expect(h.views).toEqual([view("solid-7")]);
    expect(h.moved([view("solid-4")], [view("solid-8")])).toBe(false);
  });
});
