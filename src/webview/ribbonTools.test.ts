import { describe, expect, it } from "vitest";
import { migrateLayout, splitItems, type RibbonToolItem, type RibbonToolTab } from "./ribbonTools";

interface Item extends RibbonToolItem { id: string }
const item = (id: string, more = false, section?: string): Item => ({ id, label: id, title: id, ...(more ? { more } : {}), ...(section ? { section } : {}) });
const names = (items: Item[]) => items.map((i) => i.id).join(" ");
const items = [item("box"), item("sphere"), item("cone", true), item("torus", true)];
const split = (pins: string[], full: boolean, hidden?: (i: Item) => boolean) => {
  const s = splitItems(items, (i) => i.id, new Set(pins), full, hidden);
  return [names(s.bar), names(s.more)];
};

describe("splitItems", () => {
  it("keeps everyday commands on the bar and the rest behind the arrow", () => {
    expect(split([], false)).toEqual(["box sphere", "cone torus"]);
  });
  it("puts a pinned command on the bar and leaves it in the list, to be unpinned", () => {
    expect(split(["torus"], false)).toEqual(["box sphere torus", "cone torus"]);
  });
  it("shows everything on the full bar, with no list", () => {
    expect(split([], true)).toEqual(["box sphere cone torus", ""]);
  });
  it("keeps a hidden part off either bar but listed, unless pinned", () => {
    const hidden = (i: Item) => i.id === "box";
    expect(split([], false, hidden)).toEqual(["sphere", "box cone torus"]);
    expect(split([], true, hidden)).toEqual(["sphere cone torus", "box"]);
    expect(split(["box"], true, hidden)).toEqual(["box sphere cone torus", "box"]);
  });
  it("ignores a pin for a command that no longer exists", () => {
    expect(split(["gone"], false)).toEqual(["box sphere", "cone torus"]);
  });
});

describe("migrateLayout", () => {
  const group = (name: string, from?: string[]) => ({ name, items: [], ...(from ? { from } : {}) });
  const tabs: RibbonToolTab<Item>[] = [
    { name: "model", groups: [group("Modify", ["Refine", "Modify"]), group("Combine", ["Boolean"]), group("Features")] },
    { name: "view", groups: [group("Markup", ["Pick"]), group("Capture", ["Pick"])] },
  ];
  it("starts empty when nothing was stored", () => {
    expect(migrateLayout(tabs, [], [])).toEqual({ order: [], hidden: [], hiddenParts: [] });
  });
  it("hides a merged section only when all it replaced was hidden", () => {
    expect(migrateLayout(tabs, [], ["model/Modify"])).toMatchObject({ hidden: [], hiddenParts: ["model/Modify"] });
    expect(migrateLayout(tabs, [], ["model/Modify", "model/Refine"])).toMatchObject({ hidden: ["model/Modify"], hiddenParts: [] });
    expect(migrateLayout(tabs, [], ["model/Boolean", "model/Features"]).hidden).toEqual(["model/Combine", "model/Features"]);
  });
  it("hides both halves of a section that was split", () => {
    expect(migrateLayout(tabs, [], ["view/Pick"]).hidden).toEqual(["view/Markup", "view/Capture"]);
  });
  it("places a merged section where its first source stood and drops unknown names", () => {
    expect(migrateLayout(tabs, ["model/Features", "gone", "model/Refine", "model/Boolean", "model/Modify"], []).order)
      .toEqual(["model/Features", "model/Modify", "model/Combine"]);
  });
});
