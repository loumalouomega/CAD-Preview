import { describe, it, expect } from "vitest";
import { parseViewStateJson, serializeViewStateJson, VIEW_STATE_SIDECAR_VERSION } from "./viewStateSidecar";
import type { ViewState } from "./protocol";
import { SIDEBAR_DEFAULT_PX } from "./webview/sidebarResizer";

const validView: ViewState = {
  viewDirection: [1, 0.8, 1],
  cameraUp: [0, 1, 0],
  orthographic: false,
  displayMode: "shaded",
  clip: { axis: "x", offsetFrac: 0.25 },
};

describe("parseViewStateJson", () => {
  it("parses a well-formed sidecar", () => {
    const text = JSON.stringify({ version: 1, source: "bull.stp", view: validView });
    expect(parseViewStateJson(text)).toEqual(validView);
  });

  it("returns null for invalid JSON or a missing view field", () => {
    expect(parseViewStateJson("not json")).toBeNull();
    expect(parseViewStateJson("{}")).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: "nope" }))).toBeNull();
  });

  it("rejects the whole record when viewDirection or cameraUp is missing/malformed", () => {
    const { viewDirection, ...withoutDirection } = validView;
    expect(parseViewStateJson(JSON.stringify({ view: withoutDirection }))).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, viewDirection: [1, 2] } }))).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, viewDirection: [1, "x", 1] } }))).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, cameraUp: [NaN, 1, 0] } }))).toBeNull();
  });

  it("rejects a degenerate (all-zero) viewDirection or cameraUp — can't orient a camera", () => {
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, viewDirection: [0, 0, 0] } }))).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, cameraUp: [0, 0, 0] } }))).toBeNull();
  });

  it("falls back to safe defaults for an invalid displayMode/orthographic", () => {
    const view = parseViewStateJson(JSON.stringify({ view: { ...validView, displayMode: "bogus", orthographic: "yes" } }));
    expect(view?.displayMode).toBe("shaded");
    expect(view?.orthographic).toBe(false);
  });

  it("drops a malformed clip and clamps a valid offsetFrac to [-1, 1]", () => {
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, clip: { axis: "w", offsetFrac: 0.1 } } }))?.clip).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, clip: { axis: "y", offsetFrac: "0.1" } } }))?.clip).toBeNull();
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, clip: { axis: "y", offsetFrac: 5 } } }))?.clip).toEqual({
      axis: "y",
      offsetFrac: 1,
    });
    expect(parseViewStateJson(JSON.stringify({ view: { ...validView, clip: null } }))?.clip).toBeNull();
  });
});

describe("serializeViewStateJson", () => {
  it("round-trips through parseViewStateJson", () => {
    const text = serializeViewStateJson("bull.stp", validView);
    expect(parseViewStateJson(text)).toEqual(validView);
  });

  it("includes the version and source name", () => {
    const text = serializeViewStateJson("bull.stp", validView);
    const parsed = JSON.parse(text);
    expect(parsed.version).toBe(VIEW_STATE_SIDECAR_VERSION);
    expect(parsed.source).toBe("bull.stp");
  });
});

describe("view-state clip: the optional arbitrary normal", () => {
  const withClip = (clip: unknown) =>
    parseViewStateJson(JSON.stringify({ version: 1, source: "bull.stp", view: { ...validView, clip } }));

  it("keeps a legacy axis-only clip byte-identical, writing no normal key", () => {
    // The overwhelmingly common on-disk shape. It must not gain a `normal`.
    const text = serializeViewStateJson("bull.stp", validView);
    expect(text).not.toContain("normal");
    expect(parseViewStateJson(text)).toEqual(validView);
  });

  it("normalizes a stored normal on read, so consumers can assume a unit vector", () => {
    const parsed = withClip({ axis: "x", offsetFrac: 0, normal: [2, 0, 0] });
    expect(parsed?.clip?.normal).toEqual([1, 0, 0]);
  });

  it("round-trips a custom normal", () => {
    const custom: ViewState = { ...validView, clip: { axis: "z", offsetFrac: -0.5, normal: [0, 0, 1] } };
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", custom))).toEqual(custom);
  });

  it("drops ONLY the normal when it is degenerate, keeping the clip as its axis form", () => {
    // Deliberately unlike a bad `axis`, which drops the whole clip (below).
    const zero = withClip({ axis: "x", offsetFrac: 0.25, normal: [0, 0, 0] });
    expect(zero?.clip).toEqual({ axis: "x", offsetFrac: 0.25 });
    const nan = withClip({ axis: "x", offsetFrac: 0.25, normal: [1, 0, Number.NaN] });
    expect(nan?.clip).toEqual({ axis: "x", offsetFrac: 0.25 });
    const short = withClip({ axis: "x", offsetFrac: 0.25, normal: [1, 0] });
    expect(short?.clip).toEqual({ axis: "x", offsetFrac: 0.25 });
    const wrongType = withClip({ axis: "x", offsetFrac: 0.25, normal: "x" });
    expect(wrongType?.clip).toEqual({ axis: "x", offsetFrac: 0.25 });
  });

  it("still drops the WHOLE clip for a bad axis, even when a valid normal is present", () => {
    // The forward-compat contract: `axis` is always required, so an older build
    // reading this file restores a sensible neighbouring clip rather than none.
    expect(withClip({ axis: "w", offsetFrac: 0, normal: [1, 0, 0] })?.clip).toBeNull();
  });
});

describe("view-state: sidebar width (resizable sidebar)", () => {
  it("round-trips through serialize → parse, as a top-level sibling of `view`", () => {
    const view: ViewState = { ...validView, sidebarWidth: 300 };
    const file = JSON.parse(serializeViewStateJson("bull.stp", view));
    expect(file.sidebarWidth).toBe(300);
    expect(file.view.sidebarWidth).toBeUndefined();
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
  });

  it("omits the field entirely at the default — an untouched document's sidecar stays byte-stable", () => {
    // Symbolic, not a literal: the default moved 220 → 272 once and a pinned
    // number here would have gone on asserting byte-stability at a width that
    // is no longer the default, i.e. testing nothing.
    const file = JSON.parse(serializeViewStateJson("bull.stp", { ...validView }));
    expect("sidebarWidth" in file).toBe(false);
    expect("sidebarWidth" in file.view).toBe(false);
    expect(serializeViewStateJson("bull.stp", validView)).toBe(
      serializeViewStateJson("bull.stp", { ...validView, sidebarWidth: SIDEBAR_DEFAULT_PX })
    );
  });

  it("clamps a hand-edited or out-of-range value; garbage falls back to default (absent)", () => {
    const parse = (sidebarWidth: unknown) =>
      parseViewStateJson(
        JSON.stringify({ version: 1, source: "bull.stp", view: validView, sidebarWidth })
      );
    expect(parse(10)?.sidebarWidth).toBe(176);
    expect(parse(99999)?.sidebarWidth).toBe(420);
    expect(parse(297.6)?.sidebarWidth).toBe(298);
    expect("sidebarWidth" in (parse("220px") ?? {})).toBe(false);
    expect("sidebarWidth" in (parse(NaN) ?? {})).toBe(false);
    expect("sidebarWidth" in (parse(undefined) ?? {})).toBe(false);
  });
});

describe("view-state: collapsed sidebar sections", () => {
  it("round-trips through serialize → parse", () => {
    const view: ViewState = { ...validView, collapsedPanels: ["parts-panel", "mass-panel"] };
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
  });

  it("writes collapsedPanels as a TOP-LEVEL sibling of `view`, never inside it", () => {
    // The serialize destructure is what enforces this; if it regressed, the
    // field would land inside `view` and the parse below would never find it.
    const file = JSON.parse(
      serializeViewStateJson("bull.stp", { ...validView, collapsedPanels: ["parts-panel"] })
    );
    expect(file.collapsedPanels).toEqual(["parts-panel"]);
    expect(file.view.collapsedPanels).toBeUndefined();
  });

  it("survives a SINGLE-PANE sidecar — the case the layout early-return would swallow", () => {
    // `parseViewStateJson` returns early for `layout: "1x1"`/absent, which is
    // the overwhelmingly common shape. Parsing collapsedPanels after that
    // return would silently drop it for almost every real document.
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      collapsedPanels: ["edits-panel"],
    });
    expect(parseViewStateJson(text)?.collapsedPanels).toEqual(["edits-panel"]);

    const withLayout = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      layout: "1x1",
      collapsedPanels: ["edits-panel"],
    });
    expect(parseViewStateJson(withLayout)?.collapsedPanels).toEqual(["edits-panel"]);
  });

  it("survives alongside a real split-view layout too", () => {
    const view: ViewState = {
      ...validView,
      layout: "1x2",
      panes: [
        { viewDirection: [1, 0, 0], cameraUp: [0, 1, 0], orthographic: false },
        { viewDirection: [0, 0, 1], cameraUp: [0, 1, 0], orthographic: true },
      ],
      collapsedPanels: ["macros-panel"],
    };
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))?.collapsedPanels).toEqual(["macros-panel"]);
  });

  it("omits the key entirely when nothing is collapsed, so an untouched sidecar stays byte-stable", () => {
    const text = serializeViewStateJson("bull.stp", validView);
    expect(JSON.parse(text)).not.toHaveProperty("collapsedPanels");
    expect(parseViewStateJson(text)?.collapsedPanels).toBeUndefined();
    expect(serializeViewStateJson("bull.stp", { ...validView, collapsedPanels: [] })).toBe(text);
  });

  it("sanitizes a hand-edited list rather than trusting it", () => {
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      collapsedPanels: ["app", "parts-panel", 7],
    });
    expect(parseViewStateJson(text)?.collapsedPanels).toEqual(["parts-panel"]);
  });

  it("ignores a non-array collapsedPanels without dropping the rest of the record", () => {
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      collapsedPanels: "parts-panel",
    });
    const parsed = parseViewStateJson(text);
    expect(parsed).not.toBeNull();
    expect(parsed?.collapsedPanels).toBeUndefined();
    expect(parsed?.displayMode).toBe("shaded");
  });

  it("an older sidecar with no collapsedPanels parses exactly as before", () => {
    const text = JSON.stringify({ version: 1, source: "bull.stp", view: validView });
    expect(parseViewStateJson(text)).toEqual(validView);
  });
});

describe("view-state: named view bookmarks", () => {
  const bookmark = {
    name: "Top inspection",
    viewDirection: [0, -1, 0] as [number, number, number],
    cameraUp: [0, 0, -1] as [number, number, number],
    orthographic: true,
    displayMode: "xray" as const,
    clip: { axis: "y" as const, offsetFrac: 0.1 },
  };

  it("round-trips through serialize → parse, as a top-level sibling of `view`", () => {
    const view: ViewState = { ...validView, bookmarks: [bookmark] };
    const file = JSON.parse(serializeViewStateJson("bull.stp", view));
    expect(file.bookmarks).toEqual([bookmark]);
    expect(file.view.bookmarks).toBeUndefined();
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
  });

  it("survives a SINGLE-PANE sidecar — the case the layout early-return would swallow", () => {
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      bookmarks: [bookmark],
    });
    expect(parseViewStateJson(text)?.bookmarks).toEqual([bookmark]);

    const withLayout = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      layout: "1x1",
      bookmarks: [bookmark],
    });
    expect(parseViewStateJson(withLayout)?.bookmarks).toEqual([bookmark]);
  });

  it("omits the key entirely when there are no bookmarks, so an untouched sidecar stays byte-stable", () => {
    const text = serializeViewStateJson("bull.stp", validView);
    expect(JSON.parse(text)).not.toHaveProperty("bookmarks");
    expect(parseViewStateJson(text)?.bookmarks).toBeUndefined();
    expect(serializeViewStateJson("bull.stp", { ...validView, bookmarks: [] })).toBe(text);
  });

  it("drops malformed entries individually, keeping the valid ones and the rest of the record", () => {
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      bookmarks: [
        bookmark,
        { name: "", viewDirection: [1, 0, 0], cameraUp: [0, 1, 0] },
        { name: "no vectors" },
        { name: "degenerate", viewDirection: [0, 0, 0], cameraUp: [0, 1, 0] },
        "not an object",
        { name: "bad clip", viewDirection: [1, 0, 0], cameraUp: [0, 1, 0], clip: { axis: "w", offsetFrac: 0 } },
      ],
    });
    const parsed = parseViewStateJson(text);
    expect(parsed).not.toBeNull();
    expect(parsed?.bookmarks?.map((b) => b.name)).toEqual(["Top inspection", "bad clip"]);
    // A bad axis drops the bookmark's clip (same rule as view.clip), not the bookmark.
    expect(parsed?.bookmarks?.[1].clip).toBeNull();
    expect(parsed?.displayMode).toBe("shaded");
  });

  it("trims names, keeps the first of two duplicates, and falls back displayMode", () => {
    const text = JSON.stringify({
      version: VIEW_STATE_SIDECAR_VERSION,
      source: "bull.stp",
      view: validView,
      bookmarks: [
        { ...bookmark, name: "  Padded  " },
        { ...bookmark, name: "Padded", displayMode: "bogus", orthographic: "yes" },
      ],
    });
    const parsed = parseViewStateJson(text)?.bookmarks;
    expect(parsed?.length).toBe(1);
    expect(parsed?.[0].name).toBe("Padded");
  });

  it("an older sidecar with no bookmarks parses exactly as before", () => {
    const text = JSON.stringify({ version: 1, source: "bull.stp", view: validView });
    expect(parseViewStateJson(text)).toEqual(validView);
  });
});

describe("view-state: hidden ribbon", () => {
  it("round-trips as a top-level sibling, only when true, and survives split view", () => {
    const view: ViewState = { ...validView, ribbonHidden: true };
    const file = JSON.parse(serializeViewStateJson("bull.stp", view));
    expect(file.ribbonHidden).toBe(true);
    expect(file.view.ribbonHidden).toBeUndefined();
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
    const split = JSON.stringify({ version: 1, source: "b.stp", view: validView, layout: "1x2", ribbonHidden: true });
    expect(parseViewStateJson(split)?.ribbonHidden).toBe(true);
  });

  it("is byte-identical at the default and ignores junk", () => {
    const plain = serializeViewStateJson("bull.stp", validView);
    // An explicit `false` IS written now (it overrides `cadPreview.ribbon: false`);
    // an absent value is what leaves the sidecar byte-identical.
    expect(serializeViewStateJson("bull.stp", validView)).toBe(plain);
    expect(JSON.parse(serializeViewStateJson("bull.stp", { ...validView, ribbonHidden: false })).ribbonHidden).toBe(false);
    expect(parseViewStateJson(JSON.stringify({ version: 1, source: "b.stp", view: validView, ribbonHidden: "yes" }))).toEqual(validView);
  });
});

describe("view-state: docked operation form", () => {
  it("round-trips as a top-level sibling of `view`, only when true", () => {
    const view: ViewState = { ...validView, formsDocked: true };
    const file = JSON.parse(serializeViewStateJson("bull.stp", view));
    expect(file.formsDocked).toBe(true);
    expect(file.view.formsDocked).toBeUndefined();
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
    // Also under a split-view layout (fold-before-the-1x1-return trap).
    const split = JSON.stringify({ version: 1, source: "b.stp", view: validView, layout: "1x2", formsDocked: true });
    expect(parseViewStateJson(split)?.formsDocked).toBe(true);
  });

  it("is byte-identical at the default and ignores non-boolean junk", () => {
    const plain = serializeViewStateJson("bull.stp", validView);
    expect(serializeViewStateJson("bull.stp", { ...validView, formsDocked: false })).toBe(plain);
    expect(JSON.parse(plain)).not.toHaveProperty("formsDocked");
    expect(parseViewStateJson(JSON.stringify({ version: 1, source: "b.stp", view: validView, formsDocked: "yes" }))).toEqual(validView);
  });
});

describe("view-state: ribbon strip state", () => {
  it("round-trips tab, compact and the open Edits grid as top-level siblings of `view`", () => {
    const view: ViewState = { ...validView, ribbonTab: "mesh", ribbonCompact: true, editsGridOpen: true };
    const file = JSON.parse(serializeViewStateJson("bull.stp", view));
    expect(file.ribbonTab).toBe("mesh");
    expect(file.ribbonCompact).toBe(true);
    expect(file.editsGridOpen).toBe(true);
    expect(file.view.ribbonTab).toBeUndefined();
    expect(file.view.ribbonCompact).toBeUndefined();
    expect(file.view.editsGridOpen).toBeUndefined();
    expect(parseViewStateJson(serializeViewStateJson("bull.stp", view))).toEqual(view);
  });

  it("survives a split-view sidecar as well as a single-pane one", () => {
    const text = JSON.stringify({ version: 1, source: "b.stp", view: validView, layout: "1x2", ribbonTab: "export", ribbonCompact: true });
    const parsed = parseViewStateJson(text);
    expect(parsed?.ribbonTab).toBe("export");
    expect(parsed?.ribbonCompact).toBe(true);
    const single = parseViewStateJson(JSON.stringify({ version: 1, source: "b.stp", view: validView, ribbonTab: "view" }));
    expect(single?.ribbonTab).toBe("view");
  });

  it("writes nothing at the defaults, so an untouched ribbon leaves the sidecar byte-identical", () => {
    const plain = serializeViewStateJson("bull.stp", validView);
    expect(serializeViewStateJson("bull.stp", { ...validView, ribbonTab: "model", ribbonCompact: false, editsGridOpen: false })).toBe(plain);
    expect(JSON.parse(plain)).not.toHaveProperty("ribbonTab");
    expect(parseViewStateJson(plain)?.ribbonTab).toBeUndefined();
  });

  it("drops an unknown tab and non-boolean flags without losing the rest of the record", () => {
    const text = JSON.stringify({ version: 1, source: "b.stp", view: validView, ribbonTab: "sketch", ribbonCompact: "yes", editsGridOpen: 1 });
    expect(parseViewStateJson(text)).toEqual(validView);
  });
});

describe("view-state: zebra stripe settings", () => {
  it("round-trips a non-default setting as a top-level sibling of `view`", () => {
    const text = serializeViewStateJson("bull.stp", { ...validView, displayMode: "zebra", zebra: { count: 20, axis: "x" } });
    const file = JSON.parse(text);
    expect(file.zebra).toEqual({ count: 20, axis: "x" });
    expect(file.view.zebra).toBeUndefined();
    expect(parseViewStateJson(text)?.zebra).toEqual({ count: 20, axis: "x" });
    expect(parseViewStateJson(text)?.displayMode).toBe("zebra");
  });
  it("omits the default so an untouched sidecar stays byte-stable, and drops garbage", () => {
    expect(serializeViewStateJson("bull.stp", validView)).toBe(serializeViewStateJson("bull.stp", { ...validView }));
    expect(JSON.parse(serializeViewStateJson("bull.stp", validView)).zebra).toBeUndefined();
    const bad = JSON.stringify({ version: VIEW_STATE_SIDECAR_VERSION, source: "a.stp", view: validView, zebra: { count: "many", axis: "q" } });
    expect(parseViewStateJson(bad)?.zebra).toBeUndefined();
    const dflt = JSON.stringify({ version: VIEW_STATE_SIDECAR_VERSION, source: "a.stp", view: validView, zebra: { count: 8, axis: "y" } });
    expect(parseViewStateJson(dflt)?.zebra).toBeUndefined();
  });
});

describe("view-state: Browser section open flag", () => {
  it("round-trips true as a top-level sibling and omits the collapsed default", () => {
    const text = serializeViewStateJson("a.stp", { ...validView, browserOpen: true });
    const file = JSON.parse(text);
    expect(file.browserOpen).toBe(true);
    expect(file.view.browserOpen).toBeUndefined();
    expect(parseViewStateJson(text)?.browserOpen).toBe(true);
    expect(JSON.parse(serializeViewStateJson("a.stp", validView)).browserOpen).toBeUndefined();
    const bad = JSON.stringify({ version: VIEW_STATE_SIDECAR_VERSION, source: "a.stp", view: validView, browserOpen: "yes" });
    expect(parseViewStateJson(bad)?.browserOpen).toBeUndefined();
  });
});

describe("view-state: entityLabels flag", () => {
  it("round-trips true as a top-level sibling and omits when false", () => {
    const text = serializeViewStateJson("a.stp", { ...validView, entityLabels: true });
    const file = JSON.parse(text);
    expect(file.entityLabels).toBe(true);
    expect(file.view.entityLabels).toBeUndefined();
    expect(parseViewStateJson(text)?.entityLabels).toBe(true);
    expect(JSON.parse(serializeViewStateJson("a.stp", validView)).entityLabels).toBeUndefined();
  });
});

describe("view-state: roleGlyphs flag", () => {
  it("round-trips true as a top-level sibling and omits when false", () => {
    const text = serializeViewStateJson("a.stp", { ...validView, roleGlyphs: true });
    const file = JSON.parse(text);
    expect(file.roleGlyphs).toBe(true);
    expect(file.view.roleGlyphs).toBeUndefined();
    expect(parseViewStateJson(text)?.roleGlyphs).toBe(true);
    expect(JSON.parse(serializeViewStateJson("a.stp", validView)).roleGlyphs).toBeUndefined();
  });
});

describe("view-state: multi-plane clipPlanes and clipBox", () => {
  it("round-trips multiple section planes and section box as top-level siblings, omitting when absent", () => {
    const text = serializeViewStateJson("a.stp", {
      ...validView,
      clip: { axis: "x", offsetFrac: 0.2 },
      clipPlanes: [{ axis: "x", offsetFrac: 0.2 }, { axis: "y", offsetFrac: -0.3 }],
      clipBox: { minFrac: [-0.5, -0.5, -0.5], maxFrac: [0.5, 0.5, 0.5] },
    });
    const parsed = parseViewStateJson(text);
    expect(parsed?.clipPlanes).toEqual([{ axis: "x", offsetFrac: 0.2 }, { axis: "y", offsetFrac: -0.3 }]);
    expect(parsed?.clipBox).toEqual({ minFrac: [-0.5, -0.5, -0.5], maxFrac: [0.5, 0.5, 0.5] });
    const plain = JSON.parse(serializeViewStateJson("a.stp", validView));
    expect(plain.clipPlanes).toBeUndefined();
    expect(plain.clipBox).toBeUndefined();
  });
});
