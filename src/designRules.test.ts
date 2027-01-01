import { describe, expect, it } from "vitest";
import { carryRules, CLOSED, describeRule, judgeRule, measurementFromDraft, parseTarget, ruleFromDraft, validateRule, validateRules, type DesignRule } from "./designRules";
import { parsePartsFile, serializePartsFile } from "./partsSidecar";
import type { Part } from "./protocol";

const part = (name: string, id: string, volumes: string[] = []): Part => ({ name, id, color: "#fff", volumes, surfaces: [], lines: [], points: [] });
const lid = part("Lid", "p1", ["solid-0"]), box = part("Box", "p2", ["solid-1"]);
const gap: DesignRule = { name: "room", quantity: "gap", a: { id: "face-3" }, b: { part: "Lid", partId: "p1" }, min: 0.1 };

describe("design rules", () => {
  it("keeps a rule and says what it means", () => {
    expect(validateRule({ ...gap, name: " room " })).toEqual(gap);
    expect(describeRule(gap, [lid])).toBe("gap between face-3 and Lid: at least 0.1 mm");
    expect(describeRule({ name: "m", quantity: "mass", max: 50 })).toBe("mass of the model: at most 50 g");
    expect(describeRule({ name: "m", quantity: "volume", a: { id: "solid-0" }, min: 1, max: 2 })).toBe("volume of solid-0: 1 to 2 mm³");
  });
  it.each([
    [{ ...gap, name: "" }, "needs a name"], [{ ...gap, quantity: "weight" }, "not \"weight\""], [{ ...gap, min: undefined }, "a lowest value, a highest value"],
    [{ ...gap, max: 0.05 }, "above the highest"], [{ ...gap, min: "0.1" }, "must be a number"], [{ ...gap, b: undefined }, "two things"],
    [{ name: "m", quantity: "mass", b: { id: "solid-0" }, max: 1 }, "one Part or of the whole model"], [{ name: "m", quantity: "mass", a: { id: "face-0" }, max: 1 }, "Only a solid has a mass"],
    [{ ...gap, a: { id: "wire-3" } }, "an id such as face-3"], [{ ...gap, tol: 1 }, 'no "tol"'],
  ])("refuses %j", (raw, why) => expect(() => validateRule(raw)).toThrow(why));
  it("drops what it cannot read from a file, and the last of two equal names wins", () =>
    expect(validateRules([gap, 3, { name: "x" }, { ...gap, min: 0.2 }])).toEqual([{ ...gap, min: 0.2 }]));

  it("judges a value against its limits with a margin for rounding", () => {
    const of = (value: number, limits: Partial<DesignRule>) => judgeRule({ name: "r", quantity: "gap", ...limits }, { value }).status;
    expect([of(5 - 1e-9, { min: 5 }), of(4.999, { min: 5 }), of(5.001, { max: 5 }), of(3, { min: 1, max: 5 })]).toEqual(["met", "broken", "broken", "met"]);
  });
  it("judges a closed gap only where any closed gap has the same answer", () => {
    const of = (limits: Partial<DesignRule>) => judgeRule({ name: "r", quantity: "gap", ...limits }, { value: 0, closed: true });
    expect(of({ min: 0.1 }).status).toBe("broken");
    expect(of({ max: 1 }).status).toBe("met");
    expect(of({ min: 0 })).toMatchObject({ status: "unchecked", reason: CLOSED });
    expect(of({ max: -0.1 }).status).toBe("unchecked");
  });
  it("names why there is no value", () => expect(judgeRule(gap, { reason: "gone" })).toMatchObject({ status: "unchecked", reason: "gone", min: 0.1 }));

  it("reads targets as a person writes them", () => {
    expect(parseTarget(" face-3 ", [lid])).toEqual({ id: "face-3" });
    expect(parseTarget("Lid", [lid])).toEqual({ part: "Lid", partId: "p1" });
    expect(() => parseTarget("Cover", [lid])).toThrow('no part "Cover"');
    expect(ruleFromDraft("room", { quantity: "gap", a: "face-3", b: "Lid", min: 0.1 }, [lid])).toEqual(gap);
  });
  it("needs no limits for an analysis alone", () => {
    expect(measurementFromDraft({ quantity: "gap", a: "face-3", b: "Lid" }, [lid]).limits).toEqual({});
    expect(measurementFromDraft({ quantity: "gap", a: "face-3", b: "Lid", min: 0.1 }, [lid]).limits).toEqual({ min: 0.1 });
  });
  it("rides the parts file, and an empty list leaves no trace", () => {
    expect(parsePartsFile(serializePartsFile("a.step", [], [], [], [gap])).rules).toEqual([gap]);
    expect(serializePartsFile("a.step", [lid])).not.toContain("rules");
    expect(parsePartsFile("{").rules).toEqual([]);
  });
});

describe("rules follow their entities through an edit", () => {
  const edges: DesignRule = { name: "span", quantity: "distance", a: { id: "edge-1" }, b: { id: "point-2" }, max: 9 };
  const renumber = (map: Record<string, string>) => (p: Part): Part => {
    const to = (ids: string[]) => ids.flatMap((id) => (id in map ? (map[id] ? [map[id]!] : []) : [id]));
    return { ...p, volumes: to(p.volumes), surfaces: to(p.surfaces), lines: to(p.lines), points: to(p.points) };
  };
  it("moves every id with the parts, and leaves part names alone", () => {
    const carried = carryRules([lid, box], [gap, edges]);
    expect(carried.parts).toHaveLength(5);
    const back = carried.back(carried.parts.map(renumber({ "face-3": "face-8", "edge-1": "edge-4", "solid-0": "solid-1" })));
    expect(back.parts.map((p) => p.volumes)).toEqual([["solid-1"], ["solid-1"]]);
    expect(back.rules).toEqual([{ ...gap, a: { id: "face-8" } }, { ...edges, a: { id: "edge-4" } }]);
  });
  it("keeps the name of an entity that is gone", () => {
    const carried = carryRules([], [gap]);
    const [rule] = carried.back(carried.parts.map(renumber({ "face-3": "" }))).rules;
    expect(rule!.a).toEqual({ lost: "face-3" });
    expect(validateRules([rule])).toEqual([rule]);
    expect(describeRule(rule!)).toContain("face-3");
  });
  it("gives the same lists back when nothing moved", () => {
    const parts = [lid], rules = [gap], carried = carryRules(parts, rules);
    expect(carried.back(carried.parts).parts).toBe(parts);
    expect(carried.back(carried.parts).rules).toBe(rules);
    expect(carried.back(carried.parts.map((p, i) => (i ? renumber({ "face-3": "face-4" })(p) : p))).parts).toBe(parts);
    expect(carryRules(parts, []).parts).toBe(parts);
  });
});
