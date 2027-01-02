import { describe, it, expect, vi } from "vitest";
import { EditsModel } from "./editsModel";
import type { EditOp } from "../editOps";

const T = (x: number): EditOp => ({ op: "translate", targets: ["solid-0"], vec: [x, 0, 0] });

describe("EditsModel.setState", () => {
  it("suppresses, relabels, refuses the save point, and no-ops when unchanged", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2)], 1);
    expect(m.setState(0, { suppressed: true })).toBe(false); // baked
    expect(m.setState(1, { suppressed: true, label: " Slide " })).toBe(true);
    expect(m.list()[1]).toMatchObject({ suppressed: true, label: "Slide" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(m.setState(1, { suppressed: true })).toBe(false);
    expect(m.setState(1, { suppressed: false, label: null })).toBe(true);
    expect(m.list()[1]).toEqual(T(2));
  });
});

describe("EditsModel.setFolder", () => {
  it("tags a range with one onChange, clears it, trims, and no-ops when unchanged", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)]);
    expect(m.setFolder(0, 1, "  Hinge ")).toBe(true);
    expect(m.list().map((o) => o.folder)).toEqual(["Hinge", "Hinge", undefined]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(m.setFolder(0, 1, "Hinge")).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(m.setFolder(1, 1, null)).toBe(true);
    expect(m.list().map((o) => o.folder)).toEqual(["Hinge", undefined, undefined]);
    expect(m.setFolder(0, 0, "")).toBe(true);
    expect(m.list()).toEqual([T(1), T(2), T(3)]);
  });

  it("refuses the save point, reversed and out-of-range ranges", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)], 1);
    expect(m.setFolder(0, 1, "x")).toBe(false);
    expect(m.setFolder(2, 1, "x")).toBe(false);
    expect(m.setFolder(1, 3, "x")).toBe(false);
    expect(m.setFolder(1.5, 2, "x")).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.setFolder(1, 2, "x")).toBe(true);
  });
});

describe("EditsModel.move", () => {
  it("reorders in one onChange, clears redo and returns the mapping", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)]);
    m.undo(); // one pending redo
    onChange.mockClear();
    const r = m.move(1, 0);
    expect(r).toEqual({ ok: true, mapping: [1, 0] });
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([2, 1]);
    expect(m.canRedo).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("refuses without changing anything or firing onChange", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    const box = (x: number) => ({ op: "addBox", center: [x, 0, 0], size: [1, 1, 1] }) as never;
    m.load([box(0), box(5), T(1)], 1);
    expect(m.move(1, 0)).toMatchObject({ ok: false }); // into the saved prefix
    expect(m.move(2, 1, [1])).toMatchObject({ ok: false }); // a Part pins op 1
    expect(onChange).not.toHaveBeenCalled();
    expect(m.list().map((o) => o.op)).toEqual(["addBox", "addBox", "translate"]);
    expect(m.move(2, 1)).toMatchObject({ ok: true });
  });
});

describe("EditsModel", () => {
  it("push appends in order and fires onChange", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.push(T(2));
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("pushMany appends a batch with one onChange, clears redo, and fires no onPush", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    const pushed: unknown[] = [];
    m.onPush = (op) => { pushed.push(op); };
    expect(m.pushMany([])).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.pushMany([T(1), T(2), T(3)])).toBe(true);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 3]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(pushed).toEqual([]);
    m.undo();
    m.pushMany([T(4)]);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 4]);
  });

  it("undo/redo move ops across the redo buffer", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    expect(m.canUndo).toBe(true);
    expect(m.canRedo).toBe(false);

    m.undo();
    expect(m.size).toBe(1);
    expect(m.canRedo).toBe(true);

    m.redo();
    expect(m.size).toBe(2);
    expect(m.canRedo).toBe(false);
  });

  it("push clears the redo buffer (new branch)", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.undo();
    expect(m.canRedo).toBe(true);
    m.push(T(9));
    expect(m.canRedo).toBe(false);
    expect(m.list()).toEqual([T(9)]);
  });

  it("clear empties both stacks and load does not fire onChange", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2)]);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.size).toBe(2);

    m.clear();
    expect(m.size).toBe(0);
    expect(m.canUndo).toBe(false);
    expect(m.canRedo).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("no-op mutations on an empty model do not fire onChange", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.undo();
    m.redo();
    m.clear();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("list returns deep copies (no aliasing)", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    const a = m.list()[0] as { vec: number[] };
    a.vec[0] = 999;
    expect((m.list()[0] as { vec: number[] }).vec[0]).toBe(1);
  });

  it("remove splices out a single op from anywhere in the list", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.remove(1); // the middle one
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 3]);
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("remove clears the redo buffer", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.undo();
    expect(m.canRedo).toBe(true);
    m.remove(0);
    expect(m.canRedo).toBe(false);
    expect(m.list()).toEqual([]);
  });

  it("remove is a no-op for an out-of-range index", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    onChange.mockClear();
    m.remove(-1);
    m.remove(5);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.list()).toEqual([T(1)]);
  });

  it("redoList returns the buffer in chronological order (deep copies)", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.undo(); // pops 3 → redo [T3]
    m.undo(); // pops 2 → redo [T3, T2]
    expect(m.redoList().map((o) => (o as { vec: number[] }).vec[0])).toEqual([2, 3]);
    const a = m.redoList()[0] as { vec: number[] };
    a.vec[0] = 999;
    expect((m.redoList()[0] as { vec: number[] }).vec[0]).toBe(2);
  });

  it("jumpTo backward keeps the prefix and demotes the rest in redo order", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    onChange.mockClear();
    m.jumpTo(0); // timeline position 0 → only op 1 applied
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1]);
    // Chronologically-first demoted op (T2) must be the next one redo() applies.
    expect(m.redoList().map((o) => (o as { vec: number[] }).vec[0])).toEqual([2, 3]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("jumpTo forward re-applies through the pending row in one splice", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.undo();
    m.undo(); // ops=[T1], redo=[T3,T2]
    onChange.mockClear();
    m.jumpTo(2); // timeline: T1 applied, T2 pos 1, T3 pos 2 → apply through T3
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 3]);
    expect(m.canRedo).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("jumpTo forward partially leaves the rest of the buffer intact and in order", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.undo();
    m.undo(); // ops=[T1], redo=[T3,T2]
    m.jumpTo(1); // apply through T2 only
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2]);
    expect(m.redoList().map((o) => (o as { vec: number[] }).vec[0])).toEqual([3]);
  });

  it("jumpTo to the last applied row is a no-op (no onChange)", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.push(T(2));
    onChange.mockClear();
    m.jumpTo(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.list()).toEqual([T(1), T(2)]);
  });

  it("jumpTo is a no-op for out-of-range indices", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.push(T(1));
    m.undo(); // one pending
    onChange.mockClear();
    m.jumpTo(-1);
    m.jumpTo(5);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.size).toBe(0);
    expect(m.canRedo).toBe(true);
  });

  it("jump back then jump forward restores the identical list", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.jumpTo(0);
    m.jumpTo(2);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 3]);
    expect(m.canRedo).toBe(false);
  });

  it("undo/redo keep working correctly after a jump", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.push(T(3));
    m.jumpTo(0); // demote [T2,T3] in order
    m.redo();
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2]);
    m.undo();
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1]);
    m.jumpTo(2); // apply both again via one jump
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 3]);
  });

  it("jumping back twice, or after an undo, keeps the undone ops in order", () => {
    const m = new EditsModel(() => {});
    m.load([T(1), T(2), T(3), T(4)]);
    m.undo();
    m.jumpTo(1);
    m.jumpTo(0);
    expect(m.redoList()).toEqual([T(2), T(3), T(4)]);
    m.redo();
    expect(m.list()).toEqual([T(1), T(2)]);
  });

  it("push after a jump still clears the redo buffer (new branch)", () => {
    const m = new EditsModel(() => {});
    m.push(T(1));
    m.push(T(2));
    m.jumpTo(0);
    expect(m.canRedo).toBe(true);
    m.push(T(9));
    expect(m.canRedo).toBe(false);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 9]);
  });
});

describe("EditsModel.takeIndexMap", () => {
  /** The map each change reports, read as the wiring reads it: inside `onChange`. */
  const recorded = (n: number): { m: EditsModel; maps: Array<number[] | null> } => {
    const maps: Array<number[] | null> = [];
    const m: EditsModel = new EditsModel(() => maps.push(m.takeIndexMap()));
    m.load(Array.from({ length: n }, (_, i) => T(i)));
    return { m, maps };
  };

  it("says where the ops went after a delete, a move and a clear", () => {
    const { m, maps } = recorded(4);
    m.remove(1);
    m.move(2, 0);
    m.clear();
    expect(maps).toEqual([[0, -1, 1, 2], [1, 2, 0], []]);
  });

  it("is null while undone ops can still come back, and covers only the kept ops once they cannot", () => {
    const { m, maps } = recorded(3);
    m.undo();
    m.redo();
    m.jumpTo(0);
    m.jumpTo(1);
    expect(maps).toEqual([null, null, null, null]);
    m.push(T(9)); // op 3 is abandoned
    expect(maps[maps.length - 1]).toEqual([0, 1]);
    m.push(T(10));
    expect(maps[maps.length - 1]).toBeNull();
    m.undo();
    m.replaceAt(0, T(5));
    expect(maps[maps.length - 1]).toEqual([0, 1, 2]);
  });

  it("a fresh load forgets a map nobody read", () => {
    const m = new EditsModel(() => {});
    m.load([T(1), T(2)]);
    m.remove(0);
    m.load([T(3)]);
    expect(m.takeIndexMap()).toBeNull();
  });
});

describe("EditsModel save point (Tier 0 Phase 2)", () => {
  const loaded = (watermark: number) => {
    const m = new EditsModel(() => {});
    m.load([T(1), T(2), T(3)], watermark);
    return m;
  };

  it("load adopts and clamps the watermark", () => {
    expect(loaded(2).savePoint).toBe(2);
    expect(loaded(0).savePoint).toBe(0);
    expect(loaded(99).savePoint).toBe(3); // clamped to the list, never beyond it
    expect(loaded(-4).savePoint).toBe(0);
  });

  it("undo refuses at the save point without firing onChange", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)], 2);
    expect(m.canUndo).toBe(true);
    expect(m.undo()).toBe(true);
    expect(m.list()).toHaveLength(2);
    expect(m.canUndo).toBe(false);
    onChange.mockClear();
    expect(m.undo()).toBe(false); // would pop a baked op
    expect(onChange).not.toHaveBeenCalled();
    expect(m.list()).toHaveLength(2);
  });

  it("remove refuses a baked index but allows tail indices", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)], 2);
    expect(m.remove(0)).toBe(false);
    expect(m.remove(1)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.remove(2)).toBe(true);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2]);
  });

  it("jumpTo refuses targets inside the save point", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2), T(3)], 2);
    expect(m.jumpTo(0)).toBe(false); // target 1 < watermark 2
    expect(m.jumpTo(1)).toBe(true); // target 2 == watermark: unbaked tail dropped, saved state shown
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("clear refuses past a save point, and push/redo stay legal", () => {
    const onChange = vi.fn();
    const m = new EditsModel(onChange);
    m.load([T(1), T(2)], 2);
    expect(m.clear()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(m.push(T(9))).toBe(true);
    expect(m.undo()).toBe(true); // pops the pushed tail op
    expect(m.redo()).toBe(true);
    expect(m.list().map((o) => (o as { vec: number[] }).vec[0])).toEqual([1, 2, 9]);
  });
});

describe("EditsModel.replaceAt", () => {
  it("replaces in place, clears redo, and refuses inside the save point", () => {
    const m = new EditsModel(() => {});
    const box = (x: number) => ({ op: "addBox", center: [0, 0, 0], size: [x, 1, 1] }) as never;
    m.load([box(1), box(2), box(3)], 1);
    expect(m.replaceAt(0, box(9))).toBe(false);
    expect(m.replaceAt(5, box(9))).toBe(false);
    expect(m.replaceAt(2, box(7))).toBe(true);
    expect((m.list()[2] as unknown as { size: number[] }).size[0]).toBe(7);
  });

  it("follow takes new numbers for the same ops and keeps what was undone", () => {
    const line = (x: number) => ({ op: "addLine" as const, start: [x, 0, 0] as [number, number, number], end: [x, 9, 0] as [number, number, number] });
    let changes = 0;
    const m = new EditsModel(() => { changes++; });
    m.load([line(1)]);
    m.push({ op: "addSphere", center: [0, 0, 0], radius: 1 });
    m.undo();
    changes = 0;
    expect(m.follow([line(5)])).toBe(true);
    expect([m.list(), m.canRedo, changes]).toEqual([[line(5)], true, 0]);
    // Numbers for another list: one that has an op more, or another kind of op.
    expect(m.follow([line(7), line(8)])).toBe(false);
    expect(m.follow([{ op: "addSphere", center: [0, 0, 0], radius: 1 }])).toBe(false);
    expect(m.list()).toEqual([line(5)]);
    m.redo();
    expect(m.list()).toHaveLength(2);
  });
});
