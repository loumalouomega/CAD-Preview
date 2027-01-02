import { describe, expect, it } from "vitest";
import { candidateAxes, checkRemoval, directionLabel, planDisassembly, RemovalCheck, stepsBefore, type PlanUnit } from "./disassembly";
import { block, prism, turned } from "./disassemblyFixtures";
import { solidOf } from "./partRemoval";

const ALLOWANCE = 0.1;
const ask = (units: PlanUnit[], name: string, allowance = ALLOWANCE) => checkRemoval(new RemovalCheck(units, allowance), units.findIndex((u) => u.id === name));
const plan = (units: PlanUnit[], allowance = ALLOWANCE, base?: string) => planDisassembly(new RemovalCheck(units, allowance), { ...(base ? { base } : {}) });

// A pin of Ø10 that stands 2 above the floor of a blind hole. Its facets do not line up with those of the hole.
const pin = turned("pin", [[0, 2], [5, 2], [5, 40], [0, 40]], [0, 0, 0], 32, 0.05);
const body = turned("body", [[0, 0], [30, 0], [30, 30], [5, 30], [5, 2], [0, 2]]);
const cover = block("cover", [-30, -30, 40], [30, 30, 45]);

describe("can this part come out", () => {
  it("lets a pin leave a blind hole only through the open end", () => {
    const a = ask([pin, body], "pin");
    expect(a.ways.map((w) => w.label)).toEqual(["+Z"]);
    expect(a.ways[0]!.travel).toBeCloseTo(28, 3);
    expect(a.blocked.map((b) => b.label).sort()).toEqual(["+X", "+Y", "−X", "−Y", "−Z"]);
    expect(a.blocked.every((b) => b.by[0]!.id === "body")).toBe(true);
    expect(a.overlapping).toEqual([]);
  });

  it("names the cover that closes the hole, and says that it goes first", () => {
    const a = ask([pin, body, cover], "pin");
    expect(a.ways).toEqual([]);
    expect(a.blocked.find((b) => b.label === "+Z")!.by.map((b) => b.id)).toEqual(["cover"]);
    const check = new RemovalCheck([pin, body, cover], ALLOWANCE), after = stepsBefore(check, planDisassembly(check), "pin");
    expect(after.before.map((s) => [s.label, s.ids])).toEqual([["+Z", ["cover"]]]);
    expect(after.then).toMatchObject({ label: "+Z", ids: ["pin"] });
    expect(a.blocked.find((b) => b.label === "+Z")!.by[0]!.free).toBeCloseTo(0, 3);
  });

  it("does not take two parts that rub for an obstacle", () => {
    const table = block("table", [0, 0, 0], [50, 50, 10]), box = block("box", [10, 10, 10], [20, 20, 20]);
    expect(ask([table, box], "box").ways.map((w) => w.label)).toEqual(["+Z", "−X", "−Y", "+X", "+Y"]);
    expect(ask([table, box], "box").blocked.map((b) => b.label)).toEqual(["−Z"]);
  });

  it("calls a press fit an overlap, and still finds its way out", () => {
    const tight = turned("pin", [[0, 2], [5.5, 2], [5.5, 40], [0, 40]], [0, 0, 0], 32, 0.05);
    const a = ask([tight, body], "pin");
    expect(a.ways.map((w) => w.label)).toEqual(["+Z"]);
    expect(a.overlapping).toHaveLength(1);
    expect(a.overlapping[0]!.depth).toBeGreaterThan(0.4);
    expect(a.overlapping[0]!.depth).toBeLessThan(0.6);
  });

  it("measures how wide a collision is, so that a larger allowance can pass a thread", () => {
    const collar = turned("bolt", [[0, 2], [4.7, 2], [4.7, 10], [5.3, 10], [5.3, 20], [4.7, 20], [4.7, 40], [0, 40]], [0, 0, 0], 32);
    const nut = turned("nut", [[5, 30], [8, 30], [8, 38], [5, 38]]);
    const up = ask([collar, nut], "bolt").blocked.find((b) => b.label === "+Z")!;
    expect(up.by[0]!.width).toBeGreaterThan(0.2);
    expect(up.by[0]!.width).toBeLessThan(0.35);
    expect(up.by[0]!.free).toBeCloseTo(10, 3);
    const eased = ask([collar, nut], "bolt", 0.5).ways.find((w) => w.label === "+Z")!;
    expect(eased.ignored[0]!.id).toBe("nut");
  });

  it("slides a dovetail along its groove and nowhere else", () => {
    // Groove along a line that is no axis of the model, no face normal and no hole axis: 30° off X in the plane.
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const turn = (u: PlanUnit): PlanUnit => {
      const p = u.positions.slice();
      for (let i = 0; i < p.length; i += 3) [p[i], p[i + 1]] = [c * p[i]! - s * p[i + 1]!, s * p[i]! + c * p[i + 1]!];
      const wall = Math.SQRT1_2;
      return { ...u, positions: p, hints: [[0, 0, 1], [s * wall, -c * wall, wall], [-s * wall, c * wall, wall]] };
    };
    const tail = turn(prism("tail", [[[-5, 0], [5, 0], [15, 10], [-15, 10]].map(([y, z]) => [y!, 10 - z!] as [number, number]).reverse()], 0, 60));
    const side = (sign: number): Array<[number, number]> => {
      const o: Array<[number, number]> = [[15 * sign, 0], [30 * sign, 0], [30 * sign, 10], [5 * sign, 10]];
      return sign > 0 ? o : o.reverse();
    };
    const groove = turn(prism("groove", [[[-30, -10], [30, -10], [30, 0], [-30, 0]], side(1), side(-1)], 0, 60));
    const a = ask([tail, groove], "tail");
    expect(a.ways).toHaveLength(2);
    for (const w of a.ways) expect(Math.abs(w.direction[0] * c + w.direction[1] * s)).toBeCloseTo(1, 6);
  });
});

// Two flanges, a gasket, four bolts with heads and four nuts.
const spots: Array<[number, number]> = [[30, 0], [0, 30], [-30, 0], [0, -30]];
function drilled(name: string, z0: number, z1: number): PlanUnit {
  // A ring between r 15 and 45 whose four holes are kept out by leaving the sectors around them as washers.
  const ring = turned(name, [[15, z0], [20, z0], [20, z1], [15, z1]], [0, 0, 0], 64);
  const outer = turned(name, [[40, z0], [45, z0], [45, z1], [40, z1]], [0, 0, 0], 64);
  const washers = spots.map(([x, y]) => turned(name, [[5, z0], [10, z0], [10, z1], [5, z1]], [x, y, 0], 32));
  const all = [ring, outer, ...washers], positions: number[] = [], indices: number[] = [];
  for (const u of all) { const at = positions.length / 3; positions.push(...u.positions); indices.push(...Array.from(u.indices, (i) => i + at)); }
  return { ...ring, positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
const flange = (): PlanUnit[] => [
  drilled("lower", 0, 12),
  drilled("gasket", 12, 13),
  drilled("upper", 13, 23),
  ...spots.map(([x, y], i) => turned(`bolt${i}`, [[0, -12], [4.9, -12], [4.9, 23], [8, 23], [8, 29], [0, 29]], [x, y, 0], 24, 0.1)),
  ...spots.map(([x, y], i) => turned(`nut${i}`, [[4.9, -8], [8, -8], [8, 0], [4.9, 0]], [x, y, 0], 24, 0.2)),
];

describe("taking an assembly apart", () => {
  it("unbolts a flange before it lifts it", () => {
    const units = flange(), p = plan(units);
    expect(p.base).toBe("lower");
    expect(p.stuck).toEqual([]);
    expect(p.steps.map((s) => [s.label, s.ids.join(" ")])).toEqual([
      ["−Z", "nut0 nut1 nut2 nut3"],
      ["+Z", "bolt0 bolt1 bolt2 bolt3"],
      ["+Z", "upper"],
      ["+Z", "gasket"],
    ]);
  });

  it("waits only for what is in the way", () => {
    const check = new RemovalCheck(flange(), ALLOWANCE), p = planDisassembly(check);
    expect(stepsBefore(check, p, "upper").before.map((s) => s.ids.join(" "))).toEqual(["bolt0 bolt1 bolt2 bolt3"]);
    expect(stepsBefore(check, p, "bolt2").before).toEqual([]);
    expect(stepsBefore(check, p, "lower")).toEqual({ before: [] });
  });

  it("plays back without two parts meeting", () => {
    const units = flange(), p = plan(units), at = new Map<string, PlanUnit>(units.map((u) => [u.id, u]));
    for (const step of p.steps) {
      for (const share of [0.1, 0.25, 0.5, 0.75, 1]) {
        const now = units.map((u) => (step.ids.includes(u.id) ? moved(at.get(u.id)!, step.direction, step.distance * share) : at.get(u.id)!));
        const check = new RemovalCheck(now, 0.1);
        expect(now.flatMap((_, i) => now.slice(i + 1).map((__, j) => check.overlap(i, i + 1 + j))).filter((x) => x > 0)).toEqual([]);
      }
      for (const id of step.ids) at.set(id, moved(at.get(id)!, step.direction, step.distance));
    }
  });

  it("moves a group that holds itself together as one", () => {
    // The spool has a flange at both ends, and the ring sits between them.
    const ring = turned("ring", [[6, 30], [9, 30], [9, 40], [6, 40]]);
    const spool = turned("spool", [[0, 10], [5, 10], [5, 25], [8, 25], [8, 28], [5, 28], [5, 42], [8, 42], [8, 45], [0, 45]]);
    const base = turned("base", [[0, 0], [40, 0], [40, 24], [5, 24], [5, 10], [0, 10]]);
    const p = plan([ring, spool, base]);
    expect(p.steps).toHaveLength(1);
    expect(p.steps[0]!.together).toBe(true);
    expect(p.steps[0]!.ids.sort()).toEqual(["ring", "spool"]);
    expect(p.steps[0]!.label).toBe("+Z");
  });

  it("says what no straight move takes apart", () => {
    const ball = turned("ball", Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + (Math.PI * i) / 12; return [i % 12 === 0 ? 0 : 10 * Math.cos(a), 10 * Math.sin(a)] as [number, number]; }));
    const cage = turned("cage", [[0, -20], [20, -20], [20, 20], [0, 20], [0, 12], [12, 12], [12, -12], [0, -12]]);
    const p = plan([ball, cage]);
    expect(p.steps).toEqual([]);
    expect(p.stuck).toEqual([{ id: "ball", by: ["cage"] }]);
  });

  it("keeps the part that is asked to stay", () => {
    const table = block("table", [0, 0, 0], [50, 50, 10]), box = block("box", [10, 10, 10], [20, 20, 20]);
    expect(plan([table, box], 0.1, "box")).toMatchObject({ base: "box", steps: [{ ids: ["table"], label: "−Z" }] });
  });
});

it("reads the same axis once", () => {
  expect(candidateAxes([{ hints: [[0, 0, -2], [1, 1, 0], [1.0001, 1, 0]] }])).toHaveLength(5);
  expect(directionLabel([0, -1, 0])).toBe("−Y");
  expect(directionLabel([0.6, 0, 0.8])).toBe("(0.6, 0, 0.8)");
});

it("measures a body", () => {
  const { volume, centre } = solidOf(block("b", [1, 2, 3], [3, 5, 7]));
  expect(volume).toBeCloseTo(24, 9);
  expect(centre.map((x) => Number(x.toFixed(9)))).toEqual([2, 3.5, 5]);
});

function moved(u: PlanUnit, d: readonly number[], by: number): PlanUnit {
  const positions = u.positions.slice();
  for (let i = 0; i < positions.length; i++) positions[i] = positions[i]! + d[i % 3]! * by;
  return { ...u, positions };
}
