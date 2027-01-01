import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeTolerances, checkDesignRules, deleteDesignRule, setDesignRule } from "./mcpRuleTools";
import { getState, setVariables, type Pipeline, type ToolContext } from "./mcpTools";

let dir: string, model: string, ctx: ToolContext;
const measureRules = vi.fn();
const file = (kind: string) => JSON.parse(fs.readFileSync(`${model}.${kind}.json`, "utf8"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rules-"));
  model = path.join(dir, "box.step");
  fs.writeFileSync(model, "STEP");
  fs.writeFileSync(`${model}.edits.json`, JSON.stringify({ version: 1, variables: [{ name: "L", expr: "60" }], ops: [{ op: "addBox", center: [0, 0, 0], size: [60, 10, 10], exprs: { "size[0]": "L" } }] }));
  fs.writeFileSync(`${model}.parts.json`, JSON.stringify({ version: 1, source: "box.step", parts: [{ id: "p1", name: "Bar", color: "#fff", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }], poses: [{ name: "open", pose: { Bar: { translate: [0, 0, 5] } } }] }));
  measureRules.mockReset().mockImplementation(async (_e, _b, _f, ops: Array<{ size: number[] }>, rules: unknown[]) => ({ readings: rules.map(() => ({ value: ops[0]!.size[0]! * 0.785 })), skipped: [], counts: { solids: 1, faces: 6, edges: 12 }, ms: 1 }));
  ctx = { extensionPath: dir, pipeline: { measureRules } as unknown as Pipeline };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("design rule tools", () => {
  it("adds, replaces and deletes a rule without touching the rest of the parts file", async () => {
    const before = file("parts");
    const added = await setDesignRule({ path: model, name: "light", quantity: "mass", a: "Bar", max: 50 });
    expect(added).toMatchObject({ created: true, means: "mass of Bar: at most 50 g", rules: ["light"] });
    expect(file("parts").rules).toEqual([{ name: "light", quantity: "mass", a: { part: "Bar", partId: "p1" }, max: 50 }]);
    expect((await setDesignRule({ path: model, name: "light", quantity: "mass", max: 40 })).created).toBe(false);
    expect(file("parts").rules).toHaveLength(1);
    expect((await deleteDesignRule({ path: model, name: "light" })).deleted).toBe(true);
    expect({ ...file("parts"), rules: undefined }).toEqual({ ...before, rules: undefined });
    expect((await deleteDesignRule({ path: model, name: "light" })).warnings).toEqual(['There is no design rule "light".']);
  });
  it("says what a rule lacks and writes nothing", async () => {
    const before = fs.readFileSync(`${model}.parts.json`, "utf8");
    await expect(setDesignRule({ path: model, name: "r", max: 1 })).rejects.toThrow("Say what to measure");
    await expect(setDesignRule({ path: model, name: "r", quantity: "mass", a: "Lid", max: 1 })).rejects.toThrow('no part "Lid"');
    expect(fs.readFileSync(`${model}.parts.json`, "utf8")).toBe(before);
  });
  it("checks every rule and counts them", async () => {
    await setDesignRule({ path: model, name: "light", quantity: "mass", max: 50 });
    await setDesignRule({ path: model, name: "lighter", quantity: "mass", max: 40 });
    expect(await checkDesignRules(ctx, { path: model })).toMatchObject({ met: 1, broken: 1, unchecked: 0, results: [{ status: "met", unit: "g" }, { status: "broken", means: "mass of the model: at most 40 g" }] });
    expect((await getState({ path: model })).designRules).toHaveLength(2);
  });
  it("says when an edit did not apply, when there are no rules, and when the model is a mesh", async () => {
    expect((await checkDesignRules(ctx, { path: model })).warnings[0]).toContain("no design rules");
    await setDesignRule({ path: model, name: "light", quantity: "mass", max: 50 });
    measureRules.mockResolvedValue({ readings: [{ value: 1 }], skipped: ["1 (fillet): too large"], counts: { solids: 1, faces: 6, edges: 12 }, ms: 1 });
    expect((await checkDesignRules(ctx, { path: model })).warnings).toEqual(["Edit 1 (fillet): too large. The rules were measured without it."]);
    const mesh = path.join(dir, "a.stl");
    fs.writeFileSync(mesh, "");
    expect(await checkDesignRules(ctx, { path: mesh })).toMatchObject({ supported: false });
    expect(await analyzeTolerances(ctx, { path: mesh, quantity: "mass" })).toMatchObject({ supported: false });
  });
  it("rebuilds the model at the limits of a toleranced variable, and writes nothing", async () => {
    await setVariables({ path: model, variables: [{ name: "L", expr: "60", tolerance: "±2" }] });
    expect(file("edits").variables[0].tol).toEqual({ plus: 2, minus: 2 });
    await setDesignRule({ path: model, name: "light", quantity: "mass", max: 48 });
    const before = fs.readFileSync(`${model}.edits.json`, "utf8");
    const r = await analyzeTolerances(ctx, { path: model, rule: "light" });
    expect(r).toMatchObject({ unit: "g", rebuilds: 5, shares: [{ name: "L", share: 1 }] });
    expect(r).toHaveProperty("outside");
    expect((r as { worst: { max: number } }).worst.max).toBeCloseTo(62 * 0.785, 9);
    expect(await analyzeTolerances(ctx, { path: model, quantity: "mass" })).not.toHaveProperty("outside");
    await expect(analyzeTolerances(ctx, { path: model, rule: "heavy" })).rejects.toThrow('no design rule "heavy"');
    expect(fs.readFileSync(`${model}.edits.json`, "utf8")).toBe(before);
  });
});
