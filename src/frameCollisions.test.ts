import { describe, expect, it } from "vitest";
import { describeCollisions, frameCollisions } from "./frameCollisions";
import { frameCutList, planFrameMembers, STARTER_FRAME_PROFILES, type FrameEdgeInput, type FramePlanOptions, type FramePlanRecord, type FrameProfile, type V3 } from "./frameMembers";

const profile = (name: string): FrameProfile => STARTER_FRAME_PROFILES.find((p) => p.name === name)!;
const record = (skeleton: FrameEdgeInput[], section: FrameProfile, opts: FramePlanOptions, opIndex = 0): FramePlanRecord => {
  const plan = planFrameMembers(skeleton, section, opts);
  if (!plan.ok) throw new Error(plan.reason);
  return { opIndex, edgeIds: skeleton.map((e) => e.id), profile: section, angleDeg: opts.angleDeg ?? 0, corner: opts.corner ?? "mitre", skeleton, plan };
};
const P = { A: [0, 0, 0], M: [3000, 0, 0], B: [6000, 0, 0], T: [3000, 0, 4000] } satisfies Record<string, V3>;
const edge = (id: string, start: V3, end: V3): FrameEdgeInput => ({ id, start, end });
const truss = [edge("left", P.A, P.M), edge("right", P.M, P.B), edge("rafter-1", P.A, P.T), edge("rafter-2", P.B, P.T), edge("post", P.M, P.T)];

describe("frameCollisions", () => {
  it("measures two bars that cross, and names no joint because they have none", () => {
    const bar = profile("bar-20x20");
    const found = frameCollisions([
      record([edge("x", [-100, 0, 0], [100, 0, 0])], bar, {}, 1),
      record([edge("y", [0, -100, 5], [0, 100, 5])], bar, {}, 4),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ a: { opIndex: 1, edgeId: "x" }, b: { opIndex: 4, edgeId: "y" }, joint: null });
    expect(found[0].volumeMm3).toBeCloseTo(20 * 20 * 15, 6);
    found[0].centre.forEach((x, k) => expect(x).toBeCloseTo([0, 0, 2.5][k], 9));
    expect(describeCollisions(found, false)).toMatch(/x and y share 6 cm³ near \(0, 0, 2\.5\)\. .*Split the skeleton where they cross/);
  });

  it("leaves the empty inside of a tube alone, and members that only touch", () => {
    const inside = [edge("core", [0, 0, 0], [1000, 0, 0])];
    const sleeve = record(inside, profile("tube-40x40x3"), {}, 0);
    expect(frameCollisions([sleeve, record(inside, profile("bar-20x20"), {}, 1)])).toEqual([]);
    const beside = [edge("beside", [0, 30, 0], [1000, 30, 0])];
    expect(frameCollisions([sleeve, record(beside, profile("bar-20x20"), {}, 1)])).toEqual([]);
  });

  it("finds every square-cut end that enters a neighbour, and none at right angles or mitres", () => {
    for (const section of STARTER_FRAME_PROFILES) {
      const square = frameCollisions([record(truss, section, { corner: "butt" })]);
      expect(square.length, section.name).toBeGreaterThan(0);
      expect(square.every((c) => c.joint !== null), section.name).toBe(true);
      const portal = [edge("c1", [0, 0, 0], [0, 0, 1000]), edge("beam", [0, 0, 1000], [1500, 0, 1000]), edge("c2", [1500, 0, 1000], [1500, 0, 0])];
      for (const corner of ["butt", "mitre"] as const) expect(frameCollisions([record(portal, section, { corner })]), `${section.name} ${corner}`).toEqual([]);
    }
  });
});

describe("fitEnds", () => {
  it("changes nothing at right angles except that it says so", () => {
    const T = [edge("through", [-500, 0, 0], [500, 0, 0]), edge("stem", [0, 0, 0], [0, 0, 400])];
    const portal = [edge("c1", [0, 0, 0], [0, 0, 1000]), edge("beam", [0, 0, 1000], [1500, 0, 1000]), edge("c2", [1500, 0, 1000], [1500, 0, 0])];
    for (const skeleton of [portal, [edge("a", [-500, 0, 0], [0, 0, 0]), edge("b", [0, 0, 0], [500, 0, 0]), T[1]]]) {
      const lengths = (fitEnds: boolean): number[] => frameCutList([record(skeleton, profile("tube-40x40x3"), { corner: "butt", fitEnds })]).rows.map((r) => r.cutLengthMm);
      lengths(true).forEach((length, i) => expect(length).toBeCloseTo(lengths(false)[i], 9));
    }
  });

  it("gives a 3-4-5 truss the lengths worked out by hand", () => {
    const plan = planFrameMembers(truss, profile("tube-40x40x3"), { corner: "butt", fitEnds: true });
    if (!plan.ok) throw new Error(plan.reason);
    const expected = [3000 - 20 / 0.8, 3000 - 20 / 0.8, 5000 + 10 + 15, 5000 + 10 - 20 / 0.96, 4000 - 20 - 20 / 0.6];
    plan.members.forEach((m, i) => expect(m.cutLengthMm).toBeCloseTo(expected[i], 9));
    expect(plan.members[4].endCuts).toHaveLength(3); // the chord, the rafter it meets and the other rafter beside it
  });

  it("leaves no overlap at joints of any shape", () => {
    // Fixed pseudo-random directions, so a failure can be repeated.
    let seed = 12345;
    const random = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let checked = 0;
    for (let k = 0; k < 400; k++) {
      const skeleton = Array.from({ length: 3 + (k % 4) }, (_, i) => {
        const v = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1], length = 600 + 900 * random();
        const far = v.map((x) => (x / Math.hypot(...v)) * length) as V3;
        return i % 2 ? edge(`e${i}`, [0, 0, 0], far) : edge(`e${i}`, far, [0, 0, 0]);
      });
      const section = STARTER_FRAME_PROFILES[k % STARTER_FRAME_PROFILES.length], angleDeg = 90 * random();
      const plan = planFrameMembers(skeleton, section, { corner: "butt", fitEnds: true, angleDeg });
      if (!plan.ok) { expect(plan.reason).toMatch(/less than 10 degrees/); continue; }
      checked++;
      expect(frameCollisions([{ opIndex: 0, edgeIds: [], profile: section, angleDeg, corner: "butt", skeleton, plan }]), `joint ${k}`).toEqual([]);
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("refuses mitred corners and members that run almost side by side, by name", () => {
    const section = profile("bar-20x20");
    expect(planFrameMembers(truss, section, { corner: "mitre", fitEnds: true })).toMatchObject({ ok: false, reason: expect.stringContaining("fitEnds requires butt") });
    const narrow = [edge("long", [0, 0, 0], [1000, 0, 0]), edge("near", [0, 0, 0], [500, 0, 40])];
    expect(planFrameMembers(narrow, section, { corner: "butt", fitEnds: true })).toMatchObject({ ok: false, reason: expect.stringMatching(/long and near meet at \(0, 0, 0\) at less than 10 degrees/) });
  });
});

describe("hinges", () => {
  const plan = (points: V3[], corner: "butt" | "mitre" = "butt", skeleton = truss) =>
    planFrameMembers(skeleton, profile("tube-40x40x3"), { corner, hinges: points.map((point, i) => ({ id: `point-${i}`, point })) });

  it("frees the members that end at a joint, never the one that runs through", () => {
    const p = plan([P.A, P.M, P.B, P.T]);
    if (!p.ok) throw new Error(p.reason);
    expect(p.members.map((m) => m.hinges)).toEqual([["start"], ["end"], undefined, ["end"], ["start", "end"]]);
  });

  it("refuses free ends and points that are not joints", () => {
    const single = [edge("a", [0, 0, 0], [500, 0, 0]), edge("b", [500, 0, 0], [500, 0, 500])];
    expect(plan([[0, 0, 0]], "mitre", single)).toMatchObject({ ok: false, reason: expect.stringContaining("free end of one member") });
    expect(plan([[1, 2, 3]], "mitre", single)).toMatchObject({ ok: false, reason: expect.stringContaining("is not a joint of this frame") });
    expect(plan([[500, 0, 0]], "mitre", single)).toMatchObject({ ok: true, members: [{}, { hinges: ["start"] }] });
  });
});
