import { describe, expect, it, vi } from "vitest";
import type { DesignRule } from "./designRules";
import type { HostToWebview, Part } from "./protocol";
import { QUICK_CHECK_MS, RulesHost, type RulesHostDeps } from "./rulesHost";
import type { RuleReadings } from "./ruleMeasure";

const light: DesignRule = { name: "light", quantity: "mass", max: 50 };
const read = (value: number, ms = 1): RuleReadings => ({ readings: [{ value }], skipped: [], counts: { solids: 1, faces: 6, edges: 12 }, ms });
function host(measure: RulesHostDeps["measure"]) {
  const sent: HostToWebview[] = [], save = vi.fn(async () => {});
  const h = new RulesHost({
    post: (m) => void sent.push(m), measure, save,
    variables: () => [{ name: "L", expr: "60", value: 60, tol: { plus: 1, minus: 1 } }],
    progress: (task) => task(() => {}, () => false),
  });
  return { h, sent, save, types: () => sent.map((m) => m.type), settle: () => new Promise((r) => setTimeout(r, 5)) };
}

const last = <T>(list: T[]): T => list[list.length - 1]!;

describe("design rules of an open document", () => {
  it("saves and checks a rule the panel adds, and drops one that does not read", async () => {
    const { h, sent, save } = host(async () => read(47.1));
    await h.change([light, { name: "broken" }]);
    expect(save).toHaveBeenCalledOnce();
    expect(h.rules).toEqual([light]);
    expect(last(sent)).toMatchObject({ type: "designRulesResult", results: [{ name: "light", status: "met", value: 47.1 }] });
  });
  it("checks again after an edit on a quick model", async () => {
    let mass = 47.1;
    const { h, sent, settle } = host(async () => read(mass));
    h.adopt([light]);
    await settle();
    mass = 51.8;
    h.edited();
    await settle();
    expect(sent.slice(-2)).toMatchObject([{ type: "designRulesOutdated", checking: true }, { type: "designRulesResult", results: [{ status: "broken" }] }]);
  });
  it("only marks a slow model as out of date until the person asks", async () => {
    const measure = vi.fn(async () => read(1, QUICK_CHECK_MS + 1)), { h, sent, settle, types } = host(measure);
    h.adopt([light]);
    await settle();
    h.edited();
    await settle();
    expect(measure).toHaveBeenCalledOnce();
    expect(last(sent)).toEqual({ type: "designRulesOutdated", checking: false });
    await h.check();
    expect(last(types())).toBe("designRulesResult");
  });
  it("checks again when a Part gets another density or other solids, not for its colour", async () => {
    const measure = vi.fn(async () => read(47.1)), { h, settle } = host(measure);
    const steel: Part = { id: "p1", name: "Bar", color: "#f00", volumes: ["solid-0"], surfaces: [], lines: [], points: [], density: 7.85 };
    h.adopt([light]);
    await settle();
    h.partsEdited([steel], [{ ...steel, color: "#0f0", meshSize: 2 }]);
    await settle();
    expect(measure).toHaveBeenCalledTimes(1);
    h.partsEdited([steel], [{ ...steel, density: 2.7 }]);
    await settle();
    h.partsEdited([steel], [{ ...steel, volumes: ["solid-0", "solid-1"] }]);
    await settle();
    expect(measure).toHaveBeenCalledTimes(3);
  });
  it("never shows the answer of an older model", async () => {
    const waiting: Array<(r: RuleReadings) => void> = [];
    const { h, sent, settle } = host(() => new Promise((r) => waiting.push(r)));
    h.adopt([light]);
    h.edited();
    waiting[0]!(read(1));
    await settle();
    expect(sent.some((m) => m.type === "designRulesResult")).toBe(false);
    waiting[1]!(read(2));
    await settle();
    expect(sent.filter((m) => m.type === "designRulesResult")).toMatchObject([{ results: [{ value: 2 }] }]);
  });
  it("does nothing without rules, and repeats nothing for the same file", async () => {
    const measure = vi.fn(async () => read(1)), { h, sent, settle } = host(measure);
    h.adopt([]);
    h.edited();
    await settle();
    expect([measure.mock.calls.length, sent.length]).toEqual([0, 0]);
    h.adopt([light]);
    h.adopt([{ ...light }]);
    await settle();
    expect(measure).toHaveBeenCalledOnce();
  });
  it("says why a check failed", async () => {
    const { h, sent } = host(async () => { throw new Error("kernel stopped"); });
    await h.change([light]);
    expect(last(sent)).toEqual({ type: "designRulesError", message: "kernel stopped" });
  });
  it("writes moved ids into the rules the edit started with, and keeps one added meanwhile", async () => {
    const { h, settle } = host(async () => read(1));
    const gap = (id: string): DesignRule => ({ name: "g", quantity: "gap", a: { id }, b: { id: "face-9" }, min: 1 });
    h.adopt([gap("face-3")]);
    const before = h.rules;
    await h.change([...before, light]);
    expect(h.moved(before, [gap("face-4")])).toBe(true);
    expect(h.rules).toEqual([gap("face-4"), light]);
    expect(h.moved([light], [light])).toBe(false);
    await settle();
  });
  it("analyses tolerances on rebuilt models", async () => {
    const { h, sent } = host(async (_rules, at) => read(at!.L!));
    await h.analyse({ type: "toleranceRequest", requestId: "1", rule: { ...light, max: 60.5 }, limited: true });
    const reply = last(sent) as Extract<HostToWebview, { type: "toleranceResult" }>;
    expect(reply).toMatchObject({ type: "toleranceResult", requestId: "1", quantity: "mass", report: { nominal: 60, worst: { min: 59, max: 61 }, rebuilds: 5 } });
    expect(reply.report.outside).toBeCloseTo(0.0668072, 6);
    await h.analyse({ type: "toleranceRequest", requestId: "2", rule: light, limited: false });
    expect((last(sent) as typeof reply).report).not.toHaveProperty("outside");
  });
  it("answers an analysis that fails or is cancelled", async () => {
    const { h, sent } = host(async () => ({ ...read(1), readings: [{ reason: "no density" }] }));
    await h.analyse({ type: "toleranceRequest", requestId: "1", rule: light, limited: true });
    expect(last(sent)).toEqual({ type: "toleranceError", requestId: "1", message: "At nominal size: no density" });
    await h.analyse({ type: "toleranceRequest", requestId: "2", rule: { name: "x" } as DesignRule, limited: true });
    expect(last(sent)).toMatchObject({ type: "toleranceError", requestId: "2" });
  });
});
