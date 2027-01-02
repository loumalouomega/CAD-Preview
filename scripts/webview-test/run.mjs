/**
 * Webview assertion harness — the automated half of `doc/roadmap.md`'s Tier 1
 * "close the F5-only verification gap".
 *
 * Drives the REAL shipped `media/viewer.js` over `viewerDom.ts`'s own markup in
 * headless Chromium (the same harness `scripts/screenshots/capture.mjs` uses —
 * see `../screenshots/harness.mjs`) and **asserts** against it. That harness
 * has existed for a long time but only ever captured PNGs, which is precisely
 * why an exit-0 run could coexist with every 3D shot being silently misframed.
 *
 * **What this can and cannot cover, stated plainly.** It covers the webview:
 * DOM, panels, picking, overlays, and the messages the webview posts back
 * (`window.__sent`, populated by the harness's `acquireVsCodeApi` stub). It
 * covers **nothing** host-side — quick-picks, save dialogs,
 * `vscode.workspace.fs`, custom-editor registration and the file watchers all
 * live in the extension host, which Playwright cannot reach at all. That half
 * is `test/integration/` (`@vscode/test-electron`).
 *
 * Every case below is tied to a REAL, documented bug or invariant from
 * `AGENTS.md`, not to coverage for its own sake — see each case's comment.
 *
 * Run: `npm run test:webview` (chains build → fixtures → this).
 */
import * as fs from "fs";
import * as path from "path";
import { unzipSync, strFromU8 } from "fflate";
import {
  ROOT,
  FIX,
  LAUNCH_ARGS,
  nodeSupportsPlaywright,
  MIN_NODE_MAJOR_FOR_PLAYWRIGHT,
  fixture,
  sleep,
  startServer,
  openHarness,
  post,
  postMeshingResult,
  populate,
} from "../screenshots/harness.mjs";

// ── Reporting (mirrors scripts/mcp-smoke/run.mjs's conventions) ────────────
let failures = 0;
let checks = 0;

function assert(cond, message) {
  checks++;
  if (cond) {
    console.log(`  ✓ ${message}`);
  } else {
    failures++;
    console.error(`  ✗ ${message}`);
  }
}

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The 3D viewport's screen rect.
 *
 * Deliberately measured from `#app`, not from a canvas selector: `#app` holds
 * TWO stacked canvases (the WebGL one and `#markup-canvas`, which is
 * `position:absolute; inset:0` over it), so `#app canvas` is ambiguous. `#app`
 * is the shared container and is positionally identical to both.
 */
const viewportBox = (page) => page.locator("#app").boundingBox();

/**
 * Takes a screenshot with the transient `#status` toast masked.
 *
 * Every pixel helper in this file measures the CANVAS — camera framing, cap
 * coverage, scene colours — and the toast is not part of any of those. It used
 * to be harmless by accident: it was centred on the whole body while the dock
 * centres on the canvas, and sat directly behind the dock, so it painted over
 * pixels that were already non-background and changed no count. Once it was
 * moved clear of the dock (so it is actually readable) it started adding ~7,000
 * real pixels to whichever capture happened to be taken while it was showing,
 * and `zoom to selection: empty selection…` — which deliberately triggers a
 * "No selection" toast — tripped its `< 0.001` tolerance on it.
 *
 * `visibility: hidden` rather than `display: none` so layout, and therefore
 * every other element's position, is untouched by the mask.
 */
async function shotWithoutToast(page, take) {
  await page.evaluate(() => {
    const el = document.getElementById("status");
    if (!el) return;
    el.dataset.prevVis = el.style.visibility;
    el.style.visibility = "hidden";
  });
  try {
    return await take();
  } finally {
    await page.evaluate(() => {
      const el = document.getElementById("status");
      if (!el) return;
      el.style.visibility = el.dataset.prevVis ?? "";
      delete el.dataset.prevVis;
    });
  }
}

/** A dropdown is open when its panel has lost the `hidden` CLASS (not the attribute). */
const dropdownOpen = (page, id) =>
  page.evaluate((i) => {
    const panel = document.getElementById(i);
    return panel ? !panel.classList.contains("hidden") : null;
  }, id);

/**
 * Selects in Surf mode, clicks the middle of the viewport, assigns whatever was
 * picked to a NEW Part, and returns just that part's entity ids.
 *
 * **Reads only the newly-created part, never the whole list** — the `parts`
 * fixture pre-creates three Parts that already reference real `face-N`/`edge-N`
 * ids, so an assertion over `parts.flatMap(...)` passes whether or not the
 * click selected anything. A first version of this harness did exactly that and
 * gave a false pass; the hidden-geometry case below is what exposed it.
 */
async function pickCentreIntoNewPart(page) {
  await page.click("#select-menu");
  // `#sel-toggle` is a SEPARATE enable switch from the mode buttons —
  // `main.ts`'s `apply()` is `setSelectionMode(selecting ? selectMode : null)`,
  // so picking stays off until this is clicked no matter which mode is active.
  // Omitting it made both picking cases pass for the wrong reason: nothing was
  // selectable at all, so "hidden geometry selects nothing" was trivially true.
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  // Close via the trigger, not the canvas: the dropdown's own capture-phase
  // dismissal swallows the first click that lands on the viewport.
  await page.click("#select-menu");
  await sleep(150);

  const before = await page.evaluate(() => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    return m ? m.parts.length : 0;
  });

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  // `#parts-new` only CREATES a part — assignment is a separate per-row "＋"
  // button (`partsPanel.ts`'s `onAssign(index)`). Create, then assign into the
  // row that was just added (the last one).
  await page.click("#parts-new");
  await sleep(250);
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#parts-body .part-row");
    const row = rows[rows.length - 1];
    const assign = [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"));
    assign?.click();
  });
  await sleep(250);

  return page.evaluate((n) => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    if (!m || m.parts.length === 0) return null;
    const added = m.parts[m.parts.length - 1];
    if (m.parts.length <= n) return null; // no part was actually created
    return [...(added.volumes ?? []), ...(added.surfaces ?? []), ...(added.lines ?? []), ...(added.points ?? [])];
  }, before);
}

// ── Cases ─────────────────────────────────────────────────────────────────
// Each is { name, run(page) }. A fresh page per case (capture.mjs's own
// convention) so one case's UI state can never leak into the next.
const CASES = [];
// Optional development filter: CAD_PREVIEW_WEBVIEW_FILTER=<substring> runs only
// matching test titles (unset in CI, where every case runs).
const CASE_FILTER = process.env.CAD_PREVIEW_WEBVIEW_FILTER ?? "";
const test = (name, run) => {
  if (CASE_FILTER === "" || name.includes(CASE_FILTER)) CASES.push({ name, run });
};

/**
 * A. Bootstrap. The webview posts `ready` and mounts a canvas. `openHarness`
 * already waits on both, so reaching here proves them; this also asserts the
 * canvas has real pixels, which catches a WebGL context that failed to create
 * (headless Chromium silently renders nothing without the SwiftShader flags).
 */
test("bootstrap: ready posted, canvas mounted with real dimensions", async (page) => {
  const size = await page.evaluate(() => {
    const c = document.querySelector("#app canvas");
    return c ? { w: c.width, h: c.height } : null;
  });
  assert(size !== null, "a canvas is mounted under #app");
  assert(size && size.w > 0 && size.h > 0, `canvas has non-zero size (got ${JSON.stringify(size)})`);
});

test("MCP App preview shell: handshake, tool-result geometry and WebGL paint in a sandboxed iframe", async (page) => {
  const shell = fs.readFileSync(path.join(ROOT, "scripts", "webview-test", "preview-shell.html"), "utf8");
  await page.setContent('<body style="margin:0;background:#111"><iframe id="app-frame" sandbox="allow-scripts allow-same-origin" style="width:640px;height:420px;border:0"></iframe></body>');
  const data = {
    positionsBase64: Buffer.from(new Uint16Array([0, 0, 0, 65535, 0, 0, 0, 65535, 0, 0, 0, 65535]).buffer).toString("base64"),
    indicesBase64: Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer).toString("base64"),
    indexType: "u16",
    vertexCount: 4,
    triangleCount: 2,
    min: [0, 0, 0],
    extent: [10, 20, 5],
  };
  await page.evaluate((html) => {
    window.__appMessages = [];
    const frame = document.getElementById("app-frame");
    window.addEventListener("message", (ev) => {
      const m = ev.data;
      if (!m || m.jsonrpc !== "2.0") return;
      window.__appMessages.push(m);
      if (m.method === "ui/initialize") {
        frame.contentWindow.postMessage({
          jsonrpc: "2.0",
          id: m.id,
          result: { protocolVersion: "2026-01-26", hostCapabilities: {}, hostInfo: { name: "webview-test-host", version: "1" }, hostContext: { theme: "dark", platform: "web" } },
        }, "*");
      }
    });
    frame.srcdoc = html;
  }, shell);
  await page.waitForFunction(() => window.__appMessages.some((m) => m.method === "ui/notifications/initialized"), null, { timeout: 10000 });
  const appCapabilities = await page.evaluate(() => window.__appMessages.find((m) => m.method === "ui/notifications/size-changed")?.params ?? null);
  assert(appCapabilities && appCapabilities.width > 0 && appCapabilities.height > 0, `the shell requests an app size after initialize (got ${JSON.stringify(appCapabilities)})`);
  await page.evaluate((payload) => {
    const frame = document.getElementById("app-frame");
    frame.contentWindow.postMessage({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: { content: [{ type: "text", text: "{}" }], _meta: { "cad-preview/preview-data": JSON.stringify(payload) } },
    }, "*");
  }, data);
  await page.waitForFunction(() => {
    const doc = document.getElementById("app-frame")?.contentDocument;
    return /2 triangles · drag to orbit/.test(doc?.getElementById("preview-hud")?.textContent ?? "");
  }, null, { timeout: 10000 });
  const hud = await page.evaluate(() => document.getElementById("app-frame").contentDocument.getElementById("preview-hud").textContent);
  assert(/2 triangles/.test(hud), `the shell renders the tool-result payload (HUD ${JSON.stringify(hud)})`);
  const shot = (await page.locator("#app-frame").screenshot()).toString("base64");
  const bright = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 60 && data[i + 1] > 60 && data[i + 2] > 60) n++;
    return n;
  }, shot);
  assert(bright > 500, `the shell paints the mesh from the tool result (${bright} bright pixels)`);
});

/**
 * B. Panel inventory. Every id the screenshot harness selects, plus the panels
 * `viewerDom.ts` provides — the screenshot harness assumes all of these exist
 * and has never checked. A renamed or dropped id currently surfaces only as a
 * failed shot, and only if a shot happens to target it.
 */
test("panels: every documented panel id exists and is populated", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const ids = [
    "menubar", "toolbar", "app", "view-controls",
    "tree-panel", "tree-body",
    "parts-panel", "parts-body",
    "layers-panel", "layers-body",
    "edits-panel", "variables-section",
    "meshing-panel", "standard-parts-panel",
    "clash-panel", "clash-body",
    "rules-panel", "rules-body",
    "assembly-panel", "assembly-body",
  ];
  const missing = await page.evaluate((list) => list.filter((id) => !document.getElementById(id)), ids);
  assert(missing.length === 0, `all ${ids.length} panel ids present (missing: ${JSON.stringify(missing)})`);

  // Populated, not merely present — the tree and parts panels are fed by real
  // fixtures, so an empty body means the message handler silently no-oped.
  const filled = await page.evaluate(() => ({
    tree: (document.getElementById("tree-body")?.children.length ?? 0) > 0,
    parts: (document.getElementById("parts-body")?.children.length ?? 0) > 0,
  }));
  assert(filled.tree, "the Components tree rendered rows from the `tree` message");
  assert(filled.parts, "the Parts panel rendered rows from the `parts` message");
});

/**
 * C. The export `<select>` reflects the registry. This is the webview half of
 * the GiD verification gap: `meshExportFormats.ts` gained a `gid` entry, and
 * nothing checked that a registry entry actually reaches the picker. Compared
 * against `registry.json`, emitted by `fixtures-entry.ts` from the REAL
 * `MESH_EXPORT_FORMATS` — never a hand-copied list, which would drift.
 */
test("export picker: options equal the real MESH_EXPORT_FORMATS registry", async (page) => {
  await populate(page);
  const { meshExportFormats } = fixture("registry");
  const options = await page.evaluate(() =>
    Array.from(document.getElementById("meshing-export-format").options).map((o) => ({ id: o.value, label: o.textContent }))
  );
  assert(
    eq(options.map((o) => o.id), meshExportFormats.map((f) => f.id)),
    `picker lists exactly the registry's ${meshExportFormats.length} ids in order`
  );
  assert(options[0]?.id === "mdpaElements", "mdpaElements is first, keeping it the default-selected export");
  const gid = options.find((o) => o.id === "gid");
  assert(!!gid, "the GiD entry reaches the picker");
  assert(gid?.label?.includes(".post.msh"), `the GiD option is labelled with its compound extension (got ${JSON.stringify(gid?.label)})`);
});

/**
 * C2. Every `<select>` the FE Mesh panel builds has a resolved value.
 *
 * This case exists because a stale fixture caught one for real: the Engine
 * picker rendered BLANK in a screenshot run, because `meshingOptions.json`
 * predated `MeshOptions.engine` and `select.value = undefined` silently
 * degrades to "". Nothing failed — the run exited 0 with a subtly wrong image.
 * An empty select is always a defect, whether the cause is a stale fixture or
 * a real regression.
 */
test("form state: no FE Mesh <select> is left with an unresolved value", async (page) => {
  await populate(page);
  const blanks = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#meshing-panel select"))
      // The Saved-presets picker legitimately starts unselected: its "No saved
      // presets" placeholder (value "") is a real third state — "nothing to
      // pick yet" — not a stale-fixture blank like the Engine case above.
      // Apply/Delete stay disabled/hidden until a real preset arrives.
      // The Physics size picker is a one-shot action preset: it deliberately
      // shows "Choose a level…" (value "") and resets to it after applying.
      .filter((s) => s.id !== "meshing-preset-select" && s.id !== "meshing-physics-size")
      .filter((s) => s.options.length > 0 && s.value === "")
      .map((s) => s.id || s.previousElementSibling?.textContent || "(unlabelled)")
  );
  assert(blanks.length === 0, `every populated FE Mesh select resolved a value (blank: ${JSON.stringify(blanks)})`);
});

/**
 * D. Picking. Selection is transient webview state and is never posted to the
 * host, so it cannot be read off `window.__sent` directly — but assigning a
 * selection to a NEW Part does post `partsChanged`, which carries the real
 * entity ids. That makes the whole pick → resolve → assign path assertable
 * without hardcoding a fixture id or a screen coordinate.
 */
test("picking: a canvas click in Surf mode resolves to a real surface entity", async (page) => {
  await populate(page);
  const picked = await pickCentreIntoNewPart(page);
  assert(picked !== null, "assigning a selection creates a new Part and posts partsChanged");
  assert(
    Array.isArray(picked) && picked.length > 0 && picked.every((id) => /^face-\d+$/.test(id)),
    `the click resolved to real face-N id(s) and nothing else (got ${JSON.stringify(picked)})`
  );
});

/**
 * D2. Hidden geometry is not pickable.
 *
 * `THREE.Raycaster` tests only `layers` — it ignores `.visible` entirely — so
 * `collectTargets` had to switch from `traverse` to `traverseVisible`. That fix
 * shipped with unit coverage of the collector but was never exercised through a
 * real click on a real canvas. Hiding every group via the tree's eye toggles
 * keeps this positional-free: after hiding, a centre click must select nothing.
 */
test("picking: geometry hidden via the tree is not pickable", async (page) => {
  await populate(page);

  const toggled = await page.evaluate(() => {
    const eyes = document.querySelectorAll("#tree-body [data-visible-toggle], #tree-body .tree-eye");
    eyes.forEach((e) => e.click());
    return eyes.length;
  });
  assert(toggled > 0, `the tree exposes per-group visibility toggles (found ${toggled})`);
  await sleep(250);

  const picked = await pickCentreIntoNewPart(page);
  assert(
    picked !== null && picked.length === 0,
    `clicking hidden geometry selects nothing (got ${JSON.stringify(picked)})`
  );
});

/**
 * D3. Assembly group rows select and hide their descendant solids.
 *
 * The `tree` fixture is bull.stp, whose XCAF structure is a real assembly
 * group (`xcaf-asm-1`) over one leaf (`solid-0`) — so this exercises the
 * production group path with no synthetic posts. Before the fix the group
 * row's eye toggled state but called `setGroupVisible` with the synthetic id,
 * which matches nothing in the scene: the model stayed visible. Hiding via
 * the GROUP eye must therefore leave a centre click selecting nothing (the
 * same positional-free technique as D2).
 */
test("tree: assembly group rows select and hide their descendant solids", async (page) => {
  await populate(page);

  const eyeTitle = await page.evaluate(
    () => document.querySelector("#tree-body .tree-eye")?.getAttribute("title") ?? ""
  );
  assert(
    /assembly \(1 solids\)/i.test(eyeTitle),
    `the group eye names its descendant count (got ${JSON.stringify(eyeTitle)})`
  );

  await page.evaluate(() => {
    document.querySelector("#tree-body .tree-row")?.click();
  });
  await sleep(250);
  const groupSelected = await page.evaluate(
    () => document.querySelector("#tree-body .tree-row")?.classList.contains("selected") ?? false
  );
  assert(groupSelected, "clicking the assembly row marks it selected without error");

  await page.click("#tree-body .tree-eye");
  await sleep(250);
  const picked = await pickCentreIntoNewPart(page);
  assert(
    picked !== null && picked.length === 0,
    `hiding via the group eye hides its descendant solid (got ${JSON.stringify(picked)})`
  );
});

/**
 * D4. The assembly tree arrives in a SECOND `tree` message (roadmap "Post
 * geometry before the XCAF assembly tree"): the geometry goes out with the flat
 * per-solid list, then the deferred XCAF read upgrades it in place. The upgrade
 * must (a) swap flat for nested, (b) keep an existing leaf selection and an
 * active filter, and (c) NOT reset a display unit the user changed meanwhile —
 * an upgrade is the same load, not a new document.
 */
test("tree: a second `tree` message upgrades flat to nested without losing state", async (page) => {
  await populate(page);
  const nestedMsg = fixture("tree");
  const leaf = nestedMsg.root.children?.[0]?.children?.[0];
  assert(leaf && leaf.id, "precondition: the tree fixture is a group over a leaf");

  // The flat list the host posts with the geometry.
  await post(page, { type: "tree", root: { id: "root", label: "STEP", children: [{ id: leaf.id, label: leaf.label, faceCount: leaf.faceCount }] }, sourceUnit: "MILLIMETRE" });
  await sleep(200);
  const flat = await page.evaluate(() => ({
    rows: document.querySelectorAll("#tree-body .tree-row").length,
    groups: [...document.querySelectorAll("#tree-body .tree-eye")].filter((e) => /assembly/i.test(e.getAttribute("title") ?? "")).length,
  }));
  assert(flat.rows === 1 && flat.groups === 0, `precondition: flat tree is one plain leaf row (got ${JSON.stringify(flat)})`);

  // User state set while the assembly read is still pending.
  await page.evaluate(() => {
    document.querySelector("#tree-body .tree-row")?.click();
    const unit = document.getElementById("vc-unit");
    unit.value = "in";
    unit.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(200);

  await post(page, { ...nestedMsg, upgrade: true, sourceUnit: "MILLIMETRE" });
  await sleep(300);
  const after = await page.evaluate((leafId) => ({
    groups: [...document.querySelectorAll("#tree-body .tree-eye")].filter((e) => /assembly/i.test(e.getAttribute("title") ?? "")).length,
    selectedLeaf: [...document.querySelectorAll("#tree-body .tree-item")].some(
      (li) => li.dataset.id === leafId && li.querySelector(":scope > .tree-row")?.classList.contains("selected")
    ),
    unit: document.getElementById("vc-unit").value,
  }), leaf.id);
  assert(after.groups === 1, `the upgrade replaced the flat list with the assembly hierarchy (got ${JSON.stringify(after)})`);
  assert(after.selectedLeaf, "the leaf selection survived the upgrade");
  assert(after.unit === "in", `the upgrade did not reset the user's display unit (got ${after.unit})`);

  // Control: a fresh (non-upgrade) tree DOES reset the unit — proving the
  // assertion above can fail.
  await post(page, { ...nestedMsg, sourceUnit: "MILLIMETRE" });
  await sleep(300);
  const reset = await page.evaluate(() => document.getElementById("vc-unit").value);
  assert(reset === "mm", `a fresh tree resets the unit to the detected one (got ${reset})`);
});

/**
 * E. The FE mesh overlay and its toolbar toggle stay truthful about each other.
 * `AGENTS.md`: the toggle "must never claim on for content that isn't shown",
 * and showing an overlay hides the model's own shaded faces so two opaque
 * solids don't stack.
 */
test("overlays: meshingResult lights the toggle and hides model faces; Clear reverses both", async (page) => {
  await populate(page);
  const before = await page.evaluate(() => document.getElementById("meshing-toggle")?.classList.contains("active"));
  assert(before === false, "the FE Mesh toggle starts inactive");

  await postMeshingResult(page);
  await sleep(700);
  const on = await page.evaluate(() => document.getElementById("meshing-toggle")?.classList.contains("active"));
  assert(on === true, "posting meshingResult lights the FE Mesh toggle");

  await page.click("#meshing-clear");
  await sleep(400);
  const off = await page.evaluate(() => document.getElementById("meshing-toggle")?.classList.contains("active"));
  assert(off === false, "Clear disposes the overlay and unlights the toggle");
});

/**
 * E2. Hanging-node constraint links (octree `hanging` transition). The links
 * button is the only way to see them, so it must (a) stay hidden until a result
 * carries links, (b) be OFF by default, (c) toggle truthfully, and (d) retire
 * with a plain generate or Clear. `[hidden]` hazard (AGENTS.md): assert RENDERED
 * visibility (`offsetParent`), never the attribute.
 */
test("overlays: hanging-node constraint links toggle is hidden until a result has links, off by default, and truthful", async (page) => {
  await populate(page);
  const state = () =>
    page.evaluate(() => {
      const b = document.getElementById("meshing-links-toggle");
      return b ? { rendered: b.offsetParent !== null, active: b.classList.contains("active"), pressed: b.getAttribute("aria-pressed"), title: b.title } : null;
    });
  const before = await state();
  assert(before && before.rendered === false, "the links button exists but is not rendered before any result");

  // Slave→master index pairs into the fixture's 2685 points, far apart so the segments cross the model: 4 segments.
  const links = Buffer.from(new Uint32Array([5, 2000, 100, 2500, 300, 2600, 700, 1900]).buffer).toString("base64");
  const octree = {
    maxLevel: 4, snap: false, transition: "hanging", numLeaves: 1450, numHanging: 378, finestLevel: 4, numSnapped: 0, numRefused: 0,
    elementMix: { hexahedra: 1450, pyramids: 0, tetrahedra: 0 },
    constraints: { hangingNodes: 378, constraints: 1134, chained: 0, variables: ["DISPLACEMENT_X", "DISPLACEMENT_Y", "DISPLACEMENT_Z"] },
  };
  const sentBefore = await page.evaluate(() => window.__sent?.length ?? 0);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent?.slice(n).some((m) => m.type === "meshingGenerate"), sentBefore, { timeout: 5000 });
  const requestId = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sentBefore);
  await post(page, { ...fixture("meshingResult"), requestId, octree, constraintLinks: links });
  await post(page, { type: "meshingJobSettled", requestId });
  await sleep(500);

  const shown = await state();
  assert(shown && shown.rendered === true && shown.active === false && shown.pressed === "false", `a result with links renders the button, off by default (got ${JSON.stringify(shown)})`);
  assert(/378 hanging nodes/.test(shown.title), `...and its title names the count (got ${JSON.stringify(shown.title)})`);
  const status = await page.evaluate(() => document.getElementById("meshing-status")?.textContent ?? document.querySelector(".meshing-status")?.textContent ?? "");
  assert(/378 hanging nodes tied by 1134 MPCs/.test(status), `...and the panel status line carries the constraint counts (got ${JSON.stringify(status)})`);

  // The overlay is real geometry, not just a button: count --cad-constraint-link amber pixels in the viewport.
  const amber = async () => {
    await setPanelHidden(page, true);
    const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 235 && data[i + 1] > 145 && data[i + 1] < 175 && data[i + 2] < 35) n++;
      return n;
    }, shot);
  };
  const offPixels = await amber();
  await page.click("#meshing-links-toggle");
  const on = await state();
  assert(on.active === true && on.pressed === "true", "clicking the button turns the links on");
  await sleep(300);
  const onPixels = await amber();
  assert(onPixels > 40 && onPixels > offPixels + 40, `...and amber link pixels appear in the viewport (off ${offPixels}, on ${onPixels})`);
  await page.click("#meshing-links-toggle");
  assert((await state()).active === false, "clicking again turns them off");
  await sleep(300);
  const afterPixels = await amber();
  assert(afterPixels <= offPixels + 10, `...and the amber pixels go away again (before ${offPixels}, on ${onPixels}, after ${afterPixels})`);

  // A plain generate (no links) retires the button.
  const sent2 = await page.evaluate(() => window.__sent?.length ?? 0);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent?.slice(n).some((m) => m.type === "meshingGenerate"), sent2, { timeout: 5000 });
  const requestId2 = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sent2);
  await post(page, { ...fixture("meshingResult"), requestId: requestId2 });
  await post(page, { type: "meshingJobSettled", requestId: requestId2 });
  await sleep(400);
  assert((await state()).rendered === false, "a result without links hides the button again");
});

test("overlays: crinkle cut checkbox enables only with tet data, and crossed cells appear at the clip plane", async (page) => {
  await populate(page);
  const crinkleState = () =>
    page.evaluate(() => {
      const c = document.getElementById("meshing-crinkle");
      return c ? { disabled: c.disabled, checked: c.checked } : null;
    });
  const before = await crinkleState();
  assert(before && before.disabled === true, "the Crinkle cut checkbox starts disabled (no tet data yet)");

  // Drive Generate and answer with the fixture mesh PLUS tet connectivity
  // (sequential node quads over the fixture's own positions + alternating
  // qualities) — the crinkle selection only needs crossed faces to exist.
  const fixtureResult = fixture("meshingResult");
  const nodeCount = Buffer.from(fixtureResult.positions, "base64").length / 12;
  const tetCount = Math.floor(nodeCount / 4);
  const tetIdx = new Uint32Array(tetCount * 4);
  const tetQual = new Float32Array(tetCount);
  for (let i = 0; i < tetCount; i++) {
    tetIdx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 4);
    tetQual[i] = i % 2 === 0 ? 0.25 : 0.85;
  }
  const tetIndicesB64 = Buffer.from(tetIdx.buffer).toString("base64");
  const tetQualitiesB64 = Buffer.from(tetQual.buffer).toString("base64");
  const sentBefore = await page.evaluate(() => window.__sent?.length ?? 0);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent?.slice(n).some((m) => m.type === "meshingGenerate"), sentBefore, { timeout: 5000 });
  const requestId = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sentBefore);
  await post(page, { ...fixtureResult, requestId, tetIndices: tetIndicesB64, tetQualities: tetQualitiesB64 });
  await post(page, { type: "meshingJobSettled", requestId });
  await sleep(500);
  const enabled = await crinkleState();
  assert(enabled && enabled.disabled === false && enabled.checked === false, `a tet result enables Crinkle cut, off by default (got ${JSON.stringify(enabled)})`);

  const shot = async () => {
    await setPanelHidden(page, true);
    const s = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return s;
  };
  const diffPixels = async (a, b) =>
    page.evaluate(async ([b64a, b64b]) => {
      const load = async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = [await load(b64a), await load(b64b)];
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) > 12 || Math.abs(da[i + 1] - db[i + 1]) > 12 || Math.abs(da[i + 2] - db[i + 2]) > 12) n++;
      }
      return n;
    }, [a, b]);

  // Clip on (default axis), crinkle off: baseline.
  await page.evaluate(() => document.getElementById("clip-toggle")?.click());
  await sleep(400);
  const clipOnly = await shot();
  // Crinkle on: crossed-cell faces appear at the plane.
  await page.evaluate(() => {
    const c = document.getElementById("meshing-crinkle");
    c.checked = true;
    c.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(400);
  const withCrinkle = await shot();
  const gained = await diffPixels(clipOnly, withCrinkle);
  assert(gained > 100, `enabling Crinkle cut draws crossed cells at the clip plane (${gained} changed pixels)`);

  // Off again: back to the clip-only frame.
  await page.evaluate(() => {
    const c = document.getElementById("meshing-crinkle");
    c.checked = false;
    c.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(400);
  const afterOff = await shot();
  const reverted = await diffPixels(clipOnly, afterOff);
  assert(reverted < 30, `unchecking Crinkle cut removes the crossed cells (${reverted} changed pixels vs clip-only)`);

  // A fresh result without tet data disables the checkbox again.
  const sent2 = await page.evaluate(() => window.__sent?.length ?? 0);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent?.slice(n).some((m) => m.type === "meshingGenerate"), sent2, { timeout: 5000 });
  const requestId2 = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sent2);
  await post(page, { ...fixtureResult, requestId: requestId2 });
  await post(page, { type: "meshingJobSettled", requestId: requestId2 });
  await sleep(400);
  const afterPlain = await crinkleState();
  assert(afterPlain && afterPlain.disabled === true, "a result without tets disables Crinkle cut again");
});

test("touch/pen: one-finger orbit, tap pick, pinch zoom (roadmap 5.10)", async (page) => {
  await populate(page);
  const shot = async () => (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const diffPixels = async (a, b) =>
    page.evaluate(async ([b64a, b64b]) => {
      const load = async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = [await load(b64a), await load(b64b)];
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) > 12 || Math.abs(da[i + 1] - db[i + 1]) > 12 || Math.abs(da[i + 2] - db[i + 2]) > 12) n++;
      }
      return n;
    }, [a, b]);
  // Real touch pointers via CDP (synthetic PointerEvents die at
  // OrbitControls' setPointerCapture — the id is not an active pointer).
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
  const firePointer = async (type, x, y, _pointerType, pointerId = 1) => {
    if (type === "pointerdown") await touch("touchStart", [[x, y, pointerId]]);
    else if (type === "pointermove") await touch("touchMove", [[x, y, pointerId]]);
    else await touch("touchEnd", []);
  };
  const centre = await page.evaluate(() => {
    for (const cnv of document.querySelectorAll("#app canvas")) {
      if (cnv.getContext("webgl2")) {
        const r = cnv.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }
    }
    const r = document.querySelector("#app canvas")?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : [0, 0];
  });

  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);
  // Tap picks: a touch down/up at one point selects (inspector card appears).
  // Centre of the default frame — the same point the mouse pick tests use.
  // (Selection mode must be on first, same as for a mouse click.)
  await page.evaluate(() => { window.__sent.length = 0; });
  await touch("touchStart", [[centre[0], centre[1], 1]]);
  await sleep(80);
  await touch("touchEnd", []);
  await sleep(600);
  const picked = await page.evaluate(() =>
    (window.__sent || []).some((m) => m.type === "entityFactsRequest" || m.type === "selectionChanged"));
  assert(picked === true, "a touch tap picks the entity under it");

  // Long-press opens the context menu (the touch equivalent of right-click).
  await touch("touchStart", [[centre[0], centre[1], 1]]);
  await sleep(900);
  const ctxOpen = await page.evaluate(() => {
    const m = document.getElementById("context-menu");
    return m ? m.offsetParent !== null : false;
  });
  await touch("touchEnd", []);
  assert(ctxOpen === true, "a touch long-press opens the context menu");
  await page.keyboard.press("Escape");
  await sleep(150);
  await setPanelHidden(page, true);

  // One-finger drag orbits.
  const beforeDrag = await shot();
  await firePointer("pointerdown", centre[0], centre[1], "touch");
  await firePointer("pointermove", centre[0] + 90, centre[1] + 30, "touch");
  await firePointer("pointerup", centre[0] + 90, centre[1] + 30, "touch");
  await sleep(500);
  const afterDrag = await shot();
  const dragDiff = await diffPixels(beforeDrag, afterDrag);
  assert(dragDiff > 1000, `a one-finger touch drag orbits (${dragDiff} changed pixels)`);

  // Pen shares the mouse path in OrbitControls (pointerType !== 'touch' ->
  // _onMouseDown); a CDP mouse drag stands in for it (synthetic pen pointers
  // die at setPointerCapture like synthetic touch).
  const beforePen = await shot();
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: centre[0], y: centre[1], button: "left", buttons: 1, clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: centre[0] - 80, y: centre[1], button: "left", buttons: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: centre[0] - 80, y: centre[1], button: "left", buttons: 0, clickCount: 1 });
  await sleep(500);
  const penDiff = await diffPixels(beforePen, await shot());
  assert(penDiff > 1000, `a pen-equivalent drag orbits (${penDiff} changed pixels)`);

  // Pinch: two touches moving apart zoom (frame changes materially).
  const beforePinch = await shot();
  await touch("touchStart", [[centre[0] - 40, centre[1], 1]]);
  await touch("touchStart", [[centre[0] - 40, centre[1], 1], [centre[0] + 40, centre[1], 2]]);
  await touch("touchMove", [[centre[0] - 110, centre[1], 1], [centre[0] + 110, centre[1], 2]]);
  await touch("touchEnd", []);
  await sleep(600);
  const pinchDiff = await diffPixels(beforePinch, await shot());
  assert(pinchDiff > 1000, `a two-finger pinch changes the frame (${pinchDiff} changed pixels)`);
  await setPanelHidden(page, false);
});

test("edges: Hide detail edges hides only detail edges and all three edge toggles survive a model rebuild", async (page) => {
  await populate(page);
  await setPanelHidden(page, true);
  const shot = async () => {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.getElementById("hover-tip")?.classList.add("hidden");
    });
    await page.mouse.move(5, 705); // leave toolbar buttons (hover background) before capturing
    await sleep(80);
    return shotWithoutToast(page, () => page.locator("#app").screenshot());
  };
  const diffPixels = async (a, b) =>
    page.evaluate(async ([b64a, b64b]) => {
      const load = async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = [await load(b64a), await load(b64b)];
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) > 12 || Math.abs(da[i + 1] - db[i + 1]) > 12 || Math.abs(da[i + 2] - db[i + 2]) > 12) n++;
      }
      return n;
    }, [a, b]);
  // Re-post the fixture geometry with alternating detail/smooth classifications
  // so each toggle has a distinct, sizable edge set to hide.
  const base = fixture("geometry");
  const withFlags = {
    ...base,
    edges: base.edges.map((e, i) => ({ ...e, detail: i % 2 === 0, smooth: i % 2 === 1 })),
  };
  await post(page, withFlags);
  await sleep(900);
  const full = (await shot()).toString("base64");

  const toggle = async (id) => {
    await page.click("#view-menu");
    await page.click(`#${id}`);
    await page.click("#view-menu"); // close without touching the canvas
    await sleep(350);
  };

  await toggle("hide-detail-edges");
  assert((await page.getAttribute("#hide-detail-edges", "aria-checked")) === "true", "Hide detail edges reads checked");
  const detailHidden = (await shot()).toString("base64");
  const detailDiff = await diffPixels(full, detailHidden);
  assert(detailDiff > 200, `hiding detail edges changes the rendered edge pixels (${detailDiff} changed pixels)`);

  await toggle("hide-smooth-edges");
  const allHidden = (await shot()).toString("base64");
  const allDiff = await diffPixels(detailHidden, allHidden);
  assert(allDiff > 200, `hiding smooth edges too removes the remaining classified edges (${allDiff} changed pixels)`);

  // A model rebuild (fresh Object3D) must keep every edge toggle applied.
  await toggle("edges"); // all edges off as well; still hidden
  await post(page, withFlags);
  await sleep(900);
  const rebuiltHidden = (await shot()).toString("base64");
  const rebuiltHiddenDiff = await diffPixels(rebuiltHidden, allHidden);
  const rebuiltVsFull = await diffPixels(rebuiltHidden, full);
  assert(rebuiltHiddenDiff < 120, `edge toggles survive a rebuilt model (still hidden; diff ${rebuiltHiddenDiff}, vs full ${rebuiltVsFull})`);
  assert(rebuiltVsFull > 400, `a rebuild with edge toggles off does not restore the hidden edges (diff ${rebuiltVsFull})`);

  // Un-toggle each in turn: Edges back on still leaves both classifications
  // hidden; smooth back on leaves detail hidden; detail back on restores all.
  await toggle("edges");
  const edgesBack = (await shot()).toString("base64");
  const edgesBackDiff = await diffPixels(edgesBack, allHidden);
  assert(edgesBackDiff < 120, `Edges back on keeps the classified edges hidden (diff ${edgesBackDiff})`);
  await toggle("hide-smooth-edges");
  const smoothBack = (await shot()).toString("base64");
  const smoothBackDiff = await diffPixels(smoothBack, detailHidden);
  assert(smoothBackDiff < 120, `showing smooth edges again matches the detail-only-hidden frame (diff ${smoothBackDiff})`);
  await toggle("hide-detail-edges");
  const restored = (await shot()).toString("base64");
  const restoredDiff = await diffPixels(restored, full);
  const detailRevealed = await diffPixels(restored, smoothBack);
  assert(restoredDiff < 120, `showing detail edges again restores the full frame (diff vs full ${restoredDiff}, vs detail-hidden ${detailRevealed})`);

  // Part hide composes with the edge toggles: hiding the fixture's "Feature
  // edges" Part (edge-0..edge-5) then cycling Hide detail edges must not
  // resurrect those lines — an edge toggle only owns the lines it itself hid.
  await page.locator("#parts-body .part-row", { has: page.locator('input.part-name[aria-label="Part name (Feature edges)"]') }).locator(".part-eye").click();
  await sleep(350);
  const partHidden = (await shot()).toString("base64");
  const partHiddenDiff = await diffPixels(full, partHidden);
  assert(partHiddenDiff > 100, `hiding the Feature edges Part removes its edge lines (${partHiddenDiff} changed pixels)`);
  await toggle("hide-detail-edges");
  await toggle("hide-detail-edges");
  const afterCycle = (await shot()).toString("base64");
  const cycleDiff = await diffPixels(partHidden, afterCycle);
  assert(cycleDiff < 120, `cycling Hide detail edges leaves Part-hidden lines hidden (diff ${cycleDiff})`);
});

test("presentation: Record turntable posts a WebM of the full orbit (roadmap 5.11)", async (page) => {
  await populate(page);
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#view-menu");
  await sleep(200);
  await page.click("#record-turntable");
  const t0 = Date.now();
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "recordTurntable"),
    null, { timeout: 20000 });
  const msg = await page.evaluate(() => (window.__sent || []).findLast((m) => m.type === "recordTurntable"));
  const elapsed = Date.now() - t0;
  const bytes = Buffer.from(msg.dataB64, "base64").length;
  assert(msg.mime.includes("webm") || msg.mime.includes("mp4"), `recorded mime is a movie type (got ${msg.mime})`);
  assert(bytes > 10000, `the recording is a real movie (${bytes} bytes in ${elapsed} ms)`);
  assert(elapsed < 15000, `the 120-frame turntable finishes within budget (${elapsed} ms)`);
});

test("presentation: Record explode animates opening, posts a movie and commits no edit op; click again stops early", async (page) => {
  await populate(page);
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#view-menu");
  await page.click("#record-explode");
  assert((await page.getAttribute("#record-explode", "aria-checked")) === "true", "Record explode shows as active while recording");
  const t0 = Date.now();
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "recordTurntable"),
    null, { timeout: 20000 });
  const msg = await page.evaluate(() => (window.__sent || []).findLast((m) => m.type === "recordTurntable"));
  const elapsed = Date.now() - t0;
  const bytes = Buffer.from(msg.dataB64, "base64").length;
  assert(msg.kind === "explode", `the movie is tagged as an explode recording (got ${JSON.stringify(msg.kind)})`);
  assert(msg.mime.includes("webm") || msg.mime.includes("mp4"), `recorded mime is a movie type (got ${msg.mime})`);
  assert(bytes > 10000, `the explode recording is a real movie (${bytes} bytes in ${elapsed} ms)`);
  assert(elapsed < 20000, `the explode opening finishes within budget (${elapsed} ms)`);
  assert((await page.getAttribute("#record-explode", "aria-checked")) === "false", "the button clears once the movie is posted");
  const committed = await page.evaluate(() => (window.__sent || []).some((m) => m.type === "editsChanged"));
  assert(!committed, "the explode preview recording commits no edit op");

  // Stop early: second click while recording still finishes and posts the partial movie.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#record-explode");
  // Let MediaRecorder emit at least one 200 ms chunk under SwiftShader before
  // stopping early, while still cutting off well before the 90-frame animation.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  await sleep(600);
  await page.click("#record-explode");
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "recordTurntable"),
    null, { timeout: 10000 });
  const early = await page.evaluate(() => (window.__sent || []).findLast((m) => m.type === "recordTurntable"));
  const earlyBytes = Buffer.from(early.dataB64, "base64").length;
  assert(early.kind === "explode" && earlyBytes > 0, `an early-stopped explode recording still posts a non-empty movie (kind=${JSON.stringify(early.kind)}, bytes=${earlyBytes})`);
  assert((await page.getAttribute("#record-explode", "aria-checked")) === "false", "the early-stopped button clears");
});

test("presentation: Record configuration sweep walks Base + each configuration, restores the active one, and handles empty/cancel", async (page) => {
  await populate(page);
  // No configurations yet: refuses cleanly with no movie and no edits write.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#view-menu");
  await page.click("#record-config-sweep");
  await sleep(150);
  const emptyStatus = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/No configurations to sweep/i.test(emptyStatus), `a document with no configurations explains itself (status ${JSON.stringify(emptyStatus)})`);
  assert((await page.getAttribute("#record-config-sweep", "aria-checked")) === "false", "the empty sweep does not arm the recording button");
  assert(!(await page.evaluate(() => (window.__sent || []).some((m) => m.type === "editsChanged"))), "the empty sweep posts no editsChanged");
  await page.keyboard.press("Escape"); // close the View menu before reopening it below

  await post(page, {
    type: "edits",
    ops: [],
    variables: [
      { name: "L", expr: "20", value: 20 },
      { name: "H", expr: "L / 2", value: 10 },
    ],
    configurations: [
      { name: "M6", overrides: { L: "12" } },
      { name: "M8", overrides: { L: "16" } },
    ],
    activeConfiguration: "M6",
  });
  await sleep(150);

  // Full sweep: host posts reloaded geometry in reply to each editsChanged.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#view-menu");
  await page.click("#record-config-sweep");
  const seen = [];
  for (let i = 0; i < 3; i++) {
    await page.waitForFunction(
      (n) => (window.__sent || []).filter((m) => m.type === "editsChanged").length > n,
      i, { timeout: 10000 });
    const editMsg = await page.evaluate(() => (window.__sent || []).filter((m) => m.type === "editsChanged").at(-1));
    seen.push(editMsg.activeConfiguration);
    await post(page, fixture("geometry")); // stand-in for the host's config-replay geometry
    await sleep(40);
  }
  assert(eq(seen, [null, "M6", "M8"]), `the sweep activates Base then each named configuration in order (got ${JSON.stringify(seen)})`);
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "recordTurntable"),
    null, { timeout: 25000 });
  const msg = await page.evaluate(() => (window.__sent || []).findLast((m) => m.type === "recordTurntable"));
  const bytes = Buffer.from(msg.dataB64, "base64").length;
  assert(msg.kind === "configuration-sweep", `the movie is tagged as a configuration sweep (got ${JSON.stringify(msg.kind)})`);
  assert(msg.mime.includes("webm") || msg.mime.includes("mp4"), `recorded mime is a movie type (got ${msg.mime})`);
  assert(bytes > 10000, `the configuration-sweep recording is a real movie (${bytes} bytes)`);
  await sleep(100);
  const restored = await page.evaluate(() => (window.__sent || []).filter((m) => m.type === "editsChanged").at(-1)?.activeConfiguration ?? "MISSING");
  assert(restored === "M6", `the original active configuration is restored after the sweep (got ${JSON.stringify(restored)})`);
  assert((await page.getAttribute("#record-config-sweep", "aria-checked")) === "false", "the sweep button clears after finishing");

  // Early cancel during the first dwell also restores the active configuration.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#record-config-sweep");
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "editsChanged" && m.activeConfiguration === null),
    null, { timeout: 10000 });
  await sleep(300); // let MediaRecorder capture at least a few frames
  await page.click("#record-config-sweep"); // stop while waiting/dwelling on Base
  await page.waitForFunction(
    () => (window.__sent || []).some((m) => m.type === "recordTurntable"),
    null, { timeout: 10000 });
  const early = await page.evaluate(() => (window.__sent || []).findLast((m) => m.type === "recordTurntable"));
  const earlyBytes = early ? Buffer.from(early.dataB64, "base64").length : -1;
  assert(early?.kind === "configuration-sweep" && earlyBytes > 0, `the cancelled sweep still posts its partial movie (kind ${JSON.stringify(early?.kind)}, ${earlyBytes} bytes)`);
  const earlyRestored = await page.evaluate(() => (window.__sent || []).filter((m) => m.type === "editsChanged").at(-1)?.activeConfiguration ?? "MISSING");
  assert(earlyRestored === "M6", `cancelling restores the original active configuration (got ${JSON.stringify(earlyRestored)})`);
});

test("overlays: WebGL context loss and restore brings the scene back (roadmap 5.7)", async (page) => {
  await populate(page);
  await setPanelHidden(page, true);
  const shot = async () => shotWithoutToast(page, () => page.locator("#app").screenshot());
  const diffPixels = async (a, b) =>
    page.evaluate(async ([b64a, b64b]) => {
      const load = async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = [await load(b64a), await load(b64b)];
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) > 12 || Math.abs(da[i + 1] - db[i + 1]) > 12 || Math.abs(da[i + 2] - db[i + 2]) > 12) n++;
      }
      return n;
    }, [a, b]);
  const before = (await shot()).toString("base64");
  const lost = await page.evaluate(() => {
    const canvases = [...document.querySelectorAll("canvas")];
    if (canvases.length === 0) return "no-canvas";
    let gl = null;
    for (const cnv of canvases) {
      gl = cnv.getContext("webgl2");
      if (gl) break;
    }
    if (!gl) return "no-gl:" + canvases.length + " canvases";
    if (!gl) return "no-gl";
    const ext = gl.getExtension("WEBGL_lose_context");
    if (!ext) {
      const probe = document.createElement("canvas");
      const gl1 = probe.getContext("webgl");
      return "no-extension(webgl=" + (gl1 ? gl1.getExtension("WEBGL_lose_context") !== null : "none") + ",webgl2ext=" + (gl.getExtensionNames?.().includes("WEBGL_lose_context") ?? "?") + ")";
    }
    window.__loseCtxExt = ext;
    ext.loseContext();
    return "lost";
  });
  assert(lost === "lost", `forced a WebGL context loss (got ${lost})`);
  await sleep(600);
  await page.evaluate(() => window.__loseCtxExt?.restoreContext());
  await sleep(900);
  const after = (await shot()).toString("base64");
  const diff = await diffPixels(before, after);
  assert(diff < 2000, `the scene is back after context restore (changed pixels ${diff} of frame)`);
  await setPanelHidden(page, false);
});

test("meshio mdpa: a file's constraint links render a button, off by default, and the summary reaches the status line", async (page) => {
  await populate(page);
  const stl = Buffer.from(
    "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n"
  ).toString("base64");
  const points = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 0, 0]).buffer).toString("base64");
  const indices = Buffer.from(new Uint32Array([2, 0, 2, 1]).buffer).toString("base64");
  await post(page, {
    type: "loadMeshBytes", sourceFormat: "mdpa", dataBase64: stl,
    meshConstraints: { points, indices, constraintCount: 1, slaveCount: 1, variables: ["DISPLACEMENT_X"], truncated: 0, summary: "1 constraint on 1 slave node (DISPLACEMENT_X)" },
  });
  await sleep(900);
  const r = await page.evaluate(() => {
    const b = document.getElementById("meshing-links-toggle");
    return { rendered: !!b && b.offsetParent !== null, active: !!b && b.classList.contains("active"), title: b?.title ?? "" };
  });
  assert(r.rendered === true && r.active === false, `an opened .mdpa with constraints shows the links button, off by default (got ${JSON.stringify(r)})`);
  assert(/1 constraint on 1 slave node/.test(r.title), `...its title carries the file's summary (got ${JSON.stringify(r.title)})`);
  // Opening a deck WITHOUT constraints afterwards retires it.
  await post(page, { type: "loadMeshBytes", sourceFormat: "mdpa", dataBase64: stl });
  await sleep(900);
  assert(await page.evaluate(() => document.getElementById("meshing-links-toggle")?.offsetParent === null), "the next document without constraints hides the button again");
});

const GATE_RESULT = {
  passed: false,
  numCells: 1966,
  numInverted: 0,
  numDegenerate: 0,
  vacuousChecks: 1,
  summary: "",
  checks: [
    { name: "scaled_jacobian >= 0.99", metric: "quality:scaled_jacobian", min: 0.99, max: null, maxFraction: 0, evaluated: 1282, violations: 1282, fraction: 1, worst: 0.2011, worstCell: 1918, passed: false, vacuous: false },
    { name: "volume >= 1", metric: "volume", min: 1, max: null, maxFraction: 0, evaluated: 0, violations: 0, fraction: 0, worst: null, worstCell: null, passed: true, vacuous: true },
  ],
};

test("quality gate: row appears with a mesh, Run posts the typed text, the reply renders facts, a stale reply is ignored, Clear hides it", async (page) => {
  await populate(page);
  const hiddenBefore = await page.evaluate(() => document.getElementById("meshing-gate")?.offsetParent === null);
  assert(hiddenBefore, "the quality gate row is not rendered before a mesh exists");
  await postMeshingResult(page);
  await sleep(700);
  const shown = await page.evaluate(() => document.getElementById("meshing-gate")?.offsetParent !== null);
  assert(shown, "the quality gate row is genuinely rendered once a mesh is shown");
  await page.fill("#meshing-gate-spec", "scaled_jacobian >= 0.99");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#meshing-gate-run");
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "qualityGateRequest").at(-1) ?? null);
  assert(req !== null && req.require === "scaled_jacobian >= 0.99", `Run posts a qualityGateRequest with the typed text (got ${JSON.stringify(req)})`);
  await page.evaluate(([r]) => window.postMessage({ type: "qualityGateResult", requestId: "stale", result: r }, "*"), [GATE_RESULT]);
  await sleep(150);
  const stale = await page.evaluate(() => document.getElementById("meshing-gate-result")?.textContent ?? "");
  assert(/Checking/.test(stale), `a stale reply renders nothing (got ${JSON.stringify(stale.slice(0, 60))})`);
  await page.evaluate(([id, r]) => window.postMessage({ type: "qualityGateResult", requestId: id, result: r }, "*"), [req.requestId, GATE_RESULT]);
  await sleep(200);
  const view = await page.evaluate(() => ({
    head: document.querySelector(".meshing-gate-head")?.textContent ?? "",
    lines: [...document.querySelectorAll(".meshing-gate-check")].map((e) => e.textContent),
    runEnabled: !document.getElementById("meshing-gate-run").disabled,
  }));
  assert(/Outside your thresholds/.test(view.head) && /1966 cells/.test(view.head), `the header states the outcome against the caller's thresholds (got ${JSON.stringify(view.head)})`);
  assert(view.lines.length === 2 && /1282 of 1282 cells violate/.test(view.lines[0]) && /cell 1918/.test(view.lines[0]), `the failing clause lists violations and the worst cell (got ${JSON.stringify(view.lines[0])})`);
  assert(/vacuous/.test(view.lines[1]), `a clause that applied to no cell is named vacuous (got ${JSON.stringify(view.lines[1])})`);
  assert(view.runEnabled, "Run is re-enabled after the reply");
  await page.click("#meshing-clear");
  await sleep(400);
  const hiddenAfter = await page.evaluate(() => document.getElementById("meshing-gate")?.offsetParent === null);
  assert(hiddenAfter, "Clear hides the quality gate row again");
});

/**
 * F. Render-on-demand: the webview must draw only when something changed.
 *
 * `renderScheduler.ts` takes an injectable frame source that `viewer.ts`
 * resolves to the global `requestAnimationFrame`, so counting rAF calls counts
 * exactly the frames the scheduler asked for — no production hook needed. The
 * failure mode this guards is SILENT in both directions: a viewer that renders
 * every frame regardless (the regression the feature removed), and one that
 * freezes mid-interaction because a mutation forgot its `requestRender()`.
 */
test("render-on-demand: frames are flat while idle, and resume on interaction", async (page) => {
  await populate(page);
  await sleep(900); // let any settling animation finish

  const idleStart = await page.evaluate(() => window.__rafCount);
  await sleep(1000);
  const idleEnd = await page.evaluate(() => window.__rafCount);
  assert(
    idleEnd - idleStart <= 2,
    `idle for 1s schedules ~no frames (got ${idleEnd - idleStart}; a per-frame loop would be ~60)`
  );

  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 12 });
  await page.mouse.up();
  await sleep(400);
  const afterDrag = await page.evaluate(() => window.__rafCount);
  assert(afterDrag > idleEnd, `an orbit drag schedules frames (${idleEnd} -> ${afterDrag})`);
});

/**
 * H. Mesh-target export — the half the VS Code host harness structurally cannot
 * reach.
 *
 * STL/OBJ/PLY/glTF are serialized by `meshExporters.ts` IN THE WEBVIEW and
 * posted back; the integration harness runs a VS Code with WebGL2 blocklisted,
 * so it has no Three.js scene to serialize and a mesh export never completes
 * there. This harness has working WebGL (SwiftShader), so it is the only place
 * that path can be exercised.
 *
 * Driven by posting the host's own `exportMesh` message rather than clicking
 * the FE Mesh panel's Export button: that button serializes via
 * `currentStlIfMeshSource()`, which requires `pristineMesh` (set only on the
 * mesh-loading path, not by this harness's B-rep `geometry` fixture), and it
 * only ever produces STL. The message route uses `viewer.getModel()` — which
 * the geometry fixture does set — and reaches all four formats.
 */
test("mesh export: every target serializes real geometry from the live scene", async (page) => {
  await populate(page);

  // STL is exported BINARY (`STLExporter().parse(target, {binary: true})`), so
  // it gets a structural check rather than a substring one: bytes 80..83 are the
  // triangle count and the file must be exactly 84 + count*50 bytes. That
  // verifies real triangle data, which a length check alone would not.
  const targets = [
    {
      format: "stl",
      binary: true,
      check: (buf) => {
        const tris = buf.readUInt32LE(80);
        return { ok: tris > 0 && buf.length === 84 + tris * 50, detail: `${tris} triangles, ${buf.length} bytes` };
      },
    },
    { format: "obj", binary: false, check: (b) => ({ ok: b.toString("latin1").includes("\nf "), detail: "has f-lines" }) },
    { format: "ply", binary: false, check: (b) => ({ ok: b.toString("latin1").startsWith("ply"), detail: "ply header" }) },
    { format: "gltf", binary: true, check: (b) => ({ ok: b.toString("latin1", 0, 4) === "glTF", detail: "GLB magic" }) },
    {
      format: "3mf",
      binary: true,
      check: (b) => {
        // A zip (PK) whose model part really holds triangles, not just a well-formed shell.
        const model = b.toString("latin1", 0, 2) === "PK" ? strFromU8(unzipSync(new Uint8Array(b))["3D/3dmodel.model"] ?? new Uint8Array()) : "";
        const tris = (model.match(/<triangle /g) ?? []).length;
        return { ok: tris > 0 && model.includes("<model unit="), detail: `${tris} triangles` };
      },
    },
  ];

  for (const { format, binary, check } of targets) {
    const requestId = `t-${format}`;
    await post(page, { type: "exportMesh", requestId, format });
    const result = await page
      .waitForFunction(
        (rid) => window.__sent?.find((m) => m.requestId === rid && (m.type === "exportResult" || m.type === "exportError")) ?? null,
        requestId,
        { timeout: 30000 }
      )
      .then((h) => h.jsonValue())
      .catch(() => null);

    assert(result?.type === "exportResult", `${format}: the webview answers with exportResult (got ${result?.type ?? "nothing"})`);
    if (result?.type !== "exportResult") continue;
    assert(result.binary === binary, `${format}: the binary flag is ${binary} (got ${result.binary})`);

    // Length alone is a weak check — an empty but well-formed export (a bare
    // `solid`/`endsolid`, or a zero-triangle binary STL header) is exactly the
    // failure mode that would otherwise pass. Each format is checked for real
    // geometry instead.
    const buf = Buffer.from(result.data, result.binary ? "base64" : "utf8");
    assert(buf.length > 200, `${format}: the payload is not empty (${buf.length} bytes)`);
    const { ok, detail } = check(buf);
    assert(ok, `${format}: the payload contains real geometry (${detail})`);
  }
});

test("manifold: a hole in a mesh source replays through manifold and exports a closed, smaller solid", async (page) => {
  await populate(page);
  await post(page, { type: "loadUrl", url: "/examples/STL/cube.stl", format: "stl" });
  await sleep(2500); // manifold.wasm is fetched before the first mesh load
  await post(page, {
    type: "edits",
    variables: [],
    ops: [{ op: "addHole", targets: ["node-0"], position: [0, 0, 5], axis: [0, 0, -1], radius: 1, depth: 12 }],
  });
  await sleep(1500);
  await post(page, { type: "exportMesh", requestId: "t-manifold", format: "stl" });
  const result = await page
    .waitForFunction(() => window.__sent?.find((m) => m.requestId === "t-manifold" && m.type === "exportResult") ?? null, null, { timeout: 30000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(result?.type === "exportResult", "the edited cube exports");
  if (result?.type !== "exportResult") return;
  const buf = Buffer.from(result.data, "base64");
  const tris = buf.readUInt32LE(80);
  const verts = new Map();
  const edges = new Map();
  let volume = 0;
  for (let t = 0; t < tris; t++) {
    const o = 84 + t * 50 + 12;
    const p = [0, 1, 2].map((v) => [0, 1, 2].map((c) => buf.readFloatLE(o + v * 12 + c * 4)));
    const ids = p.map((q) => {
      const k = q.map((x) => x.toFixed(3)).join(",");
      if (!verts.has(k)) verts.set(k, verts.size);
      return verts.get(k);
    });
    for (let e = 0; e < 3; e++) {
      const a = ids[e], b = ids[(e + 1) % 3];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
    volume += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
  }
  const open = [...edges.values()].filter((n) => n !== 2).length;
  // 1000 minus a radius-1, 10-deep, 32-gon bore: area = 0.5*32*sin(2π/32) = 3.1214 -> 31.214
  assert(open === 0, `the holed cube has no free or over-used edges (got ${open})`);
  assert(Math.abs(Math.abs(volume) - (1000 - 31.2145)) < 0.05, `the holed cube's volume is the analytic one (got ${Math.abs(volume)})`);
});

/**
 * H2. Mesh-ops section — the interactive half of the mesh-operations-panel item.
 *
 * `transform_mesh` was MCP-only with zero webview callers; the FE Mesh panel
 * grew a Mesh-ops section driving the same `runMeshioOps` pipeline entry via
 * `meshioOpsRequest`/`meshioOpsResult`. This covers the webview half the host
 * harness cannot: section visibility per source kind, a well-formed request,
 * and the stale-response guard. The host half (save dialog → write) is
 * F5-only, like every other `provider.ts` save flow.
 */
test("MMG remesh: validated options, source eligibility, guarded replies and owned cancellation", async (page) => {
  await populate(page);
  const fileDisabled = () => page.locator('#meshing-remesh-source option[value="file"]').evaluate(el => el.disabled);
  assert(await fileDisabled(), "MMG raw-file mode is disabled for CAD; generated mode is available");
  assert(!(await page.locator("#meshing-remesh-run").isVisible()), "MMG is an expert tool: its section starts closed");
  await page.click("#meshing-remesh .meshing-section-header");
  assert(await page.locator("#meshing-remesh-run").isVisible() && (await page.getAttribute("#meshing-remesh .meshing-section-header", "aria-expanded")) === "true", "…and one click opens it");
  const runStyle = await page.locator("#meshing-remesh-run").evaluate(el => {
    const style = getComputedStyle(el);
    return { color: style.color, background: style.backgroundColor, font: style.fontFamily };
  });
  assert(runStyle.color !== "rgb(0, 0, 0)" && runStyle.background === "rgba(0, 0, 0, 0)" && !runStyle.font.includes("Arial"), "MMG action uses the panel's themed button style, not a browser default");
  await page.fill("#meshing-remesh-hausd", "-1");
  await page.click("#meshing-remesh-run");
  assert(!(await page.evaluate(() => window.__sent.some(m => m.type === "remeshRequest"))), "MMG refuses invalid options before posting");
  await page.fill("#meshing-remesh-hausd", "0.005");
  await page.fill("#meshing-remesh-hmax", "1");
  await page.click("#meshing-remesh-run");
  const request = await page.waitForFunction(() => window.__sent.findLast(m => m.type === "remeshRequest")).then(h => h.jsonValue());
  assert(request.source === "generated" && request.options.hmax === 1 && request.options.hausd === 0.005, "MMG posts current generation settings and validated remesh sizes");
  await post(page, { type: "remeshResult", requestId: "stale", warnings: [], cancelled: true });
  assert(await page.locator("#meshing-remesh-run").isDisabled(), "MMG ignores a stale reply");
  await page.click("#meshing-cancel");
  assert(await page.evaluate(id => window.__sent.some(m => m.type === "meshingCancel" && m.requestId === id), request.requestId), "MMG Cancel carries its owned request id");
  await post(page, { type: "remeshResult", requestId: request.requestId, cancelled: true, warnings: [] });
  await post(page, { type: "meshingJobSettled", requestId: request.requestId });
  await page.waitForFunction(() => document.getElementById("meshing-remesh-status")?.textContent.includes("no file written"));
  assert(!(await page.locator("#meshing-remesh-run").isDisabled()), "MMG cancelled result releases its Run button");
  assert((await page.locator("#meshing-remesh-status").textContent()).includes("no file written"), "MMG reports cancellation rather than success");
  await post(page, {
    type: "loadMeshBytes", sourceFormat: "med", dataBase64: fs.readFileSync(path.join(ROOT, "examples/STL/cube.stl")).toString("base64"),
    meshioMetadata: {
      pointDataNames: ["Temperature", "Velocity"], cellDataNames: ["Material"],
      arrays: [
        { name: "Temperature", location: "point", numComponents: 1, min: 0, max: 1, numNan: 0, consistent: true },
        { name: "Velocity", location: "point", numComponents: 3, min: 0, max: 1, numNan: 0, consistent: true },
      ],
    },
  });
  await sleep(800);
  assert(!(await fileDisabled()), "MMG file mode is available for a meshio source");
  const adaptOptions = await page.locator("#meshing-remesh-adapt-field option").evaluateAll(els => els.map(e => e.textContent));
  assert(adaptOptions.length === 2 && adaptOptions.includes("Temperature") && !adaptOptions.includes("Velocity") && !adaptOptions.includes("Material"), `Adapt to field offers scalar point arrays only (got ${JSON.stringify(adaptOptions)})`);
  await page.click("#meshing-remesh-run");
  const raw = await page.waitForFunction(id => window.__sent.findLast(m => m.type === "remeshRequest" && m.requestId !== id), request.requestId).then(h => h.jsonValue());
  assert(raw.source === "file" && !raw.stl, "MMG file mode uses the original FE file, not a displayed STL skin");
  assert(raw.options.adaptField === undefined && raw.options.adaptStrength === undefined, "no field chosen: the request carries no adaptation");
  await post(page, { type: "remeshError", requestId: raw.requestId, message: "MMG does not accept hexahedron" });
  await post(page, { type: "meshingJobSettled", requestId: raw.requestId });
  await page.waitForFunction(() => document.getElementById("meshing-remesh-status")?.textContent.includes("hexahedron"));
  assert((await page.locator("#meshing-remesh-status").textContent()).includes("hexahedron"), "MMG surfaces unsupported-cell errors inline");
  await page.selectOption("#meshing-remesh-adapt-field", "Temperature");
  await page.fill("#meshing-remesh-adapt-strength", "3");
  await page.click("#meshing-remesh-run");
  const adapted = await page.waitForFunction(id => window.__sent.findLast(m => m.type === "remeshRequest" && m.requestId !== id), raw.requestId).then(h => h.jsonValue());
  assert(adapted.options.adaptField === "Temperature" && adapted.options.adaptStrength === 3, "the chosen field and strength ride the remesh request");
  await post(page, { type: "remeshResult", requestId: adapted.requestId, report: { module: "mmg3d", inputCells: 10, outputCells: 40 }, adapt: { field: "Temperature", sizeRange: [0.1, 2], conservation: { relError: 1e-15 } }, written: "/w/a.med", warnings: [] });
  await post(page, { type: "meshingJobSettled", requestId: adapted.requestId });
  await page.waitForFunction(() => document.getElementById("meshing-remesh-status")?.textContent.includes("Adapted to Temperature"));
  assert((await page.locator("#meshing-remesh-status").textContent()).includes("conservation error 1.0e-15"), "the adapt result reports its achieved sizes and conservation error");
});

test("mesh ops: section tracks source kind and posts a guarded request", async (page) => {
  await populate(page);

  const hiddenOf = () =>
    page.evaluate(() => document.getElementById("meshing-meshops")?.hidden ?? null);
  assert((await hiddenOf()) === true, "mesh ops section is hidden for a B-rep source");

  // A meshio++-imported document arrives as STL bytes + its real format name.
  const tet = [
    "solid tet",
    "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0", "endloop", "endfacet",
    "facet normal 0 -1 0", "outer loop", "vertex 0 0 0", "vertex 0 0 1", "vertex 1 0 0", "endloop", "endfacet",
    "facet normal -1 0 0", "outer loop", "vertex 0 0 0", "vertex 0 1 0", "vertex 0 0 1", "endloop", "endfacet",
    "facet normal 0.577 0.577 0.577", "outer loop", "vertex 1 0 0", "vertex 0 0 1", "vertex 0 1 0", "endloop", "endfacet",
    "endsolid tet",
  ].join("\n");
  const dataBase64 = Buffer.from(tet, "utf8").toString("base64");
  await post(page, { type: "loadMeshBytes", sourceFormat: "vtu", dataBase64 });
  await sleep(800);
  assert((await hiddenOf()) === false, "mesh ops section is shown for a meshio++ source");

  await page.click("#meshing-ops-run");
  const req = await page
    .waitForFunction(
      () => window.__sent?.findLast((m) => m.type === "meshioOpsRequest") ?? null,
      null,
      { timeout: 10000 }
    )
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(
    req && Array.isArray(req.ops) && req.ops.length === 1 && req.ops[0].op === "clean",
    `Run posts one validated op (got ${JSON.stringify(req?.ops)})`
  );

  // A stale reply (superseded requestId) must not touch the status line.
  await post(page, { type: "meshioOpsResult", requestId: "stale-id", steps: [], warnings: [] });
  await sleep(150);
  const kept = await page.evaluate(() => document.getElementById("meshing-ops-status")?.textContent);
  assert(kept === "Running…", `a stale reply is ignored (status still "Running…", got ${JSON.stringify(kept)})`);

  await post(page, {
    type: "meshioOpsResult",
    requestId: req.requestId,
    steps: [{ op: "clean", applied: true, detail: "welded 4, dropped 0 degenerate / 0 duplicate" }],
    warnings: [],
  });
  await sleep(150);
  const shown = await page.evaluate(() => document.getElementById("meshing-ops-status")?.textContent);
  assert(
    (shown ?? "").includes("welded 4"),
    `the real reply renders the kernel's step detail (got ${JSON.stringify(shown)})`
  );

  // A new B-rep load hides the section again (no stale UI for the next file).
  await populate(page);
  assert((await hiddenOf()) === true, "mesh ops section hides again on a B-rep load");
});

test("mesh ops: the meshio++ 18.1 operations show their own rows and post validated specs", async (page) => {
  await populate(page);
  const stl = ["solid t", "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0", "endloop", "endfacet", "endsolid t"].join("\n");
  await post(page, { type: "loadMeshBytes", sourceFormat: "vtu", dataBase64: Buffer.from(stl, "utf8").toString("base64") });
  await sleep(800);
  const visibleLabels = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("#meshing-meshops label.ui-field")]
        .filter((l) => l.offsetParent !== null)
        .map((l) => l.querySelector(".meshing-label")?.textContent ?? "")
    );
  const requests = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length);
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "meshioOpsRequest")?.ops?.[0] ?? null);
  const pick = (op) => page.selectOption("#meshing-meshops select >> nth=0", op);
  const setField = (label, value) =>
    page.evaluate(([text, v]) => {
      const row = [...document.querySelectorAll("#meshing-meshops label.ui-field")].find((l) => l.querySelector(".meshing-label")?.textContent === text);
      const input = row?.querySelector("input,select");
      if (!input) throw new Error(`no field ${text}`);
      input.value = v;
    }, [label, value]);
  const status = () => page.evaluate(() => document.getElementById("meshing-ops-status")?.textContent ?? "");
  const settle = async () => {
    const r = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "meshioOpsRequest")?.requestId ?? null);
    if (r) await post(page, { type: "meshioOpsResult", requestId: r, steps: [], warnings: [] });
    await sleep(120);
  };

  await pick("geodesicDistance");
  let labels = await visibleLabels();
  assert(labels.includes("Source points") && !labels.includes("Keep ratio") && !labels.includes("Array(s)"), `geodesic distance shows only its Source points row (got ${JSON.stringify(labels)})`);
  const before = await requests();
  await setField("Source points", "");
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === before && /source point ids/.test(await status()), `an empty source list is refused in the panel without a request (status ${JSON.stringify(await status())})`);
  await setField("Source points", "0, 3");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, before);
  let spec = await lastOp();
  assert(spec.op === "geodesicDistance" && JSON.stringify(spec.sources) === "[0,3]", `geodesic posts the parsed ids (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("morph");
  labels = await visibleLabels();
  assert(labels.includes("Array(s)") && !labels.includes("Source points"), `morph shows the array row (got ${JSON.stringify(labels)})`);
  const beforeMorph = await requests();
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeMorph && /displacement/.test(await status()), "a morph without its displacement array is refused in the panel");
  await setField("Array(s)", "disp");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeMorph);
  spec = await lastOp();
  assert(spec.op === "morph" && spec.array === "disp", `morph posts the array name (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("convexHull");
  await setField("Hull in", "2");
  const beforeHull = await requests();
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeHull);
  spec = await lastOp();
  assert(spec.op === "convexHull" && spec.dimension === 2, `convex hull posts its dimension (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("convertCoordinates");
  await setField("Axis", "0,0,0");
  const beforeAxis = await requests();
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeAxis && /axis/i.test(await status()), "an all-zero axis is refused in the panel");

  // meshio++ 21 scan cleanup: filterPoints refuses an empty step list, then posts its outlier k;
  // subsamplePoints posts count/method/recordIds; denoiseSurface posts method and iterations.
  await pick("filterPoints");
  labels = await visibleLabels();
  assert(labels.includes("Outlier k") && labels.includes("Voxel size") && !labels.includes("Points to keep"), `filterPoints shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeFilter = await requests();
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeFilter && /filtering does nothing/.test(await status()), "filterPoints with no step enabled is refused in the panel");
  await setField("Outlier k", "4");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeFilter);
  spec = await lastOp();
  assert(spec.op === "filterPoints" && spec.statisticalK === 4, `filterPoints posts its statistical k (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("subsamplePoints");
  labels = await visibleLabels();
  assert(labels.includes("Points to keep") && labels.includes("Sampling") && !labels.includes("Outlier k"), `subsamplePoints shows its own rows (got ${JSON.stringify(labels)})`);
  await setField("Points to keep", "12");
  const beforeSubsample = await requests();
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeSubsample);
  spec = await lastOp();
  assert(spec.op === "subsamplePoints" && spec.count === 12 && spec.method === "farthest" && spec.recordIds === false, `subsamplePoints posts count, method and recordIds (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("denoiseSurface");
  labels = await visibleLabels();
  assert(labels.includes("Denoise method") && labels.includes("Vertex iterations") && !labels.includes("Points to keep"), `denoiseSurface shows its own rows (got ${JSON.stringify(labels)})`);
  await setField("Vertex iterations", "2");
  const beforeDenoise = await requests();
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeDenoise);
  spec = await lastOp();
  assert(spec.op === "denoiseSurface" && spec.method === "bilateral" && spec.vertexIterations === 2 && spec.fixBoundary === true && spec.guardFoldover === true, `denoiseSurface posts method, iterations and guards (got ${JSON.stringify(spec)})`);
  await settle();

  // meshio++ surface repair / field smoothing / skeleton / FFD + RBF rows.
  await pick("repair");
  labels = await visibleLabels();
  assert(labels.includes("Fix winding") && labels.includes("Hole fill style") && !labels.includes("Vertex iterations"), `repair shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeRepair = await requests();
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeRepair);
  spec = await lastOp();
  assert(spec.op === "repair" && !("fixOrientation" in spec), `repair posts its op with upstream defaults (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("smoothField");
  labels = await visibleLabels();
  assert(labels.includes("Array(s)") && labels.includes("Smooth iterations") && !labels.includes("Fix winding"), `smoothField shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeSmooth = await requests();
  await setField("Array(s)", "");
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeSmooth && /point-data array/.test(await status()), `smoothField without an array is refused in the panel (status ${JSON.stringify(await status())})`);
  await setField("Array(s)", "temp");
  await setField("Smooth iterations", "3");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeSmooth);
  spec = await lastOp();
  assert(spec.op === "smoothField" && spec.array === "temp" && spec.maxIterations === 3, `smoothField posts its array and iteration cap (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("extractSkeleton");
  labels = await visibleLabels();
  assert(labels.includes("Skeleton iterations") && !labels.includes("Array(s)"), `extractSkeleton shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeSkeleton = await requests();
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeSkeleton);
  spec = await lastOp();
  assert(spec.op === "extractSkeleton", `extractSkeleton posts its op (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("deformFfd");
  labels = await visibleLabels();
  assert(labels.includes("FFD grid") && labels.includes("Displacements") && !labels.includes("Skeleton iterations"), `deformFfd shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeFfd = await requests();
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeFfd && /Displacements/.test(await status()), "deformFfd without displacements is refused in the panel");
  await setField("Displacements", "0,0,0.1");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeFfd);
  spec = await lastOp();
  assert(spec.op === "deformFfd" && JSON.stringify(spec.gridDims) === "[2,2,2]" && JSON.stringify(spec.displacements) === "[0,0,0.1]", `deformFfd posts gridDims and displacements (got ${JSON.stringify(spec)})`);
  await settle();

  await pick("deformRbf");
  labels = await visibleLabels();
  assert(labels.includes("RBF control points") && labels.includes("Displacements") && !labels.includes("FFD grid"), `deformRbf shows its own rows (got ${JSON.stringify(labels)})`);
  const beforeRbf = await requests();
  await page.click("#meshing-ops-run");
  await sleep(150);
  assert((await requests()) === beforeRbf && /control points/.test(await status()), "deformRbf without control points is refused in the panel");
  await setField("RBF control points", "0,0,0");
  await setField("Displacements", "0,0,0.1");
  await page.click("#meshing-ops-run");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "meshioOpsRequest").length > n, beforeRbf);
  spec = await lastOp();
  assert(spec.op === "deformRbf" && JSON.stringify(spec.controlPoints) === "[0,0,0]" && JSON.stringify(spec.displacements) === "[0,0,0.1]", `deformRbf posts control points and displacements (got ${JSON.stringify(spec)})`);
  await settle();
});

/**
 * H3. BOM Copy button — the interactive half of the BOM-copy item.
 *
 * `generate_bom` was MCP-only with nothing in the webview importing `bomTsv`;
 * the Parts header grew a Copy BOM button driving the same `computeBom`
 * pipeline entry via `bomRequest`/`bomResult`. This covers the webview half
 * the host harness cannot: button presence/eligibility, a well-formed request,
 * the stale-response guard, and the copy + status confirmation. The host half
 * (rows computed over a real parse/replay) is F5-only, like every other
 * `provider.ts` save/compute flow. Status text — not a clipboard read-back —
 * is the copy assertion: headless Chromium grants no `clipboard-read`
 * permission, but a denied/failed `writeText` would surface the error status
 * instead of the confirmation, so the confirmation proves the write resolved.
 */
test("bom: Copy BOM posts a guarded request and copies the TSV", async (page) => {
  await populate(page);

  const btn = await page.evaluate(() => {
    const el = document.getElementById("parts-copy-bom");
    return el ? { present: true, disabled: el.disabled } : { present: false, disabled: null };
  });
  assert(btn.present, "Copy BOM button is present in the Parts header");
  assert(btn.disabled === false, "Copy BOM is enabled for a B-rep source with parts (3-part fixture)");

  await page.click("#parts-copy-bom");
  const req = await page
    .waitForFunction(
      () => window.__sent?.findLast((m) => m.type === "bomRequest") ?? null,
      null,
      { timeout: 10000 }
    )
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(
    req && typeof req.requestId === "string" && Object.keys(req).length === 2,
    `click posts a well-formed bomRequest (got ${JSON.stringify(req)})`
  );

  // A stale reply (superseded requestId) must copy nothing.
  await post(page, { type: "bomResult", requestId: "stale-id", rows: [], warnings: [] });
  await sleep(150);
  const noCopy = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(!/BOM copied/.test(noCopy), `a stale reply copies nothing (status: ${JSON.stringify(noCopy)})`);

  const rows = [
    { name: "Bracket", color: "#ff8800", solidCount: 1, surfaceCount: 0, lineCount: 0, pointCount: 0, volume: 1000, area: 600, unresolvedIds: [] },
    { name: "Plate", color: "#38c172", solidCount: 2, surfaceCount: 0, lineCount: 0, pointCount: 0, volume: null, area: null, unresolvedIds: ["solid-9"] },
  ];
  await post(page, { type: "bomResult", requestId: req.requestId, rows, warnings: ["Part \"Plate\" has 1 unresolved id."] });
  await sleep(250);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(status === "BOM copied (2 rows).", `the real reply copies and confirms the row count (status: ${JSON.stringify(status)})`);

  // Warnings travel as status lines first — the copy confirmation lands last.
  await page.click("#parts-copy-bom");
  const req2 = await page
    .waitForFunction(
      () => window.__sent?.filter((m) => m.type === "bomRequest").length === 2 ?? null,
      null,
      { timeout: 10000 }
    )
    .catch(() => null);
  assert(req2 !== null, "a second click posts a second request (no latch wedging)");

  // An error reply surfaces as an error status, never a copy confirmation.
  await post(page, { type: "bomError", requestId: "stale-id", message: "boom" });
  await sleep(150);
  const stillCopy = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(!/boom/.test(stillCopy), `a stale error reply changes nothing (status: ${JSON.stringify(stillCopy)})`);

  // Empty parts disable the button with a reason (no header-only copy).
  await post(page, { type: "parts", parts: [] });
  await sleep(150);
  const emptyState = await page.evaluate(() => {
    const el = document.getElementById("parts-copy-bom");
    return el ? { disabled: el.disabled, title: el.title } : null;
  });
  assert(emptyState?.disabled === true, "Copy BOM disables with zero parts");
  assert(
    (emptyState?.title ?? "").length > 0,
    `the disabled button explains why (title: ${JSON.stringify(emptyState?.title)})`
  );

  // A mesh source disables it too — rows need a B-rep parse/replay.
  const tet = [
    "solid tet",
    "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0", "endloop", "endfacet",
    "endsolid tet",
  ].join("\n");
  await post(page, { type: "loadMeshBytes", sourceFormat: "stl", dataBase64: Buffer.from(tet, "utf8").toString("base64") });
  await sleep(800);
  const meshState = await page.evaluate(() => {
    const el = document.getElementById("parts-copy-bom");
    return el ? { disabled: el.disabled, title: el.title } : null;
  });
  assert(meshState?.disabled === true, "Copy BOM disables on a mesh source");
  assert(
    /B-rep/.test(meshState?.title ?? ""),
    `the mesh-source tooltip names the B-rep requirement (title: ${JSON.stringify(meshState?.title)})`
  );
});

test("parts: carry Parts from the previous revision asks about what moved, then applies", async (page) => {
  await populate(page);
  const click = (text) => page.evaluate((t) => [...document.querySelectorAll("#parts-revision button")].find((b) => b.textContent === t)?.click(), text);
  const panel = () => page.evaluate(() => { const e = document.getElementById("parts-revision"); return { hidden: e.hidden, text: e.innerText, apply: e.querySelector("button.panel-primary-btn")?.disabled }; });
  const request = async () => {
    await page.click("#parts-carry");
    return page.evaluate(() => window.__sent.findLast((m) => m.type === "carryPartsRequest"));
  };
  const dismissed = await request();
  assert(typeof dismissed.requestId === "string", "the button posts a carryPartsRequest");
  await post(page, { type: "carryPartsError", requestId: dismissed.requestId });
  // The message arrives asynchronously, so wait for its effect.
  const closed = await page.waitForFunction(() => document.getElementById("parts-revision").hidden, null, { timeout: 10000 }).then(() => true, () => false);
  assert(closed, "dismissing the file dialog closes the panel");

  const req = await request();
  const part = (name, surfaces) => ({ name, color: "#3cb44b", volumes: [], surfaces, lines: [], points: [], density: 7.85 });
  const parts = [part("Mounting face", ["face-0"]), part("Bolt 4", ["face-1"]), part("Rib", ["face-2"])];
  const revision = {
    frame: { kind: "converted", scale: 1, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], text: "the new file reads inches as millimetres" },
    parts: [
      { name: "Mounting face", status: "kept", entities: [{ id: "face-0", status: "changed", newIds: ["face-3"], text: "area 5799 → 5771" }] },
      { name: "Bolt 4", status: "review", entities: [{ id: "face-1", status: "review", newIds: [], text: "2 candidates", options: [{ ids: ["face-4"], text: "moved by 4, 0, 0" }, { ids: ["face-5"], text: "moved by 4, -30, 0" }] }] },
      { name: "Rib", status: "lost", entities: [{ id: "face-2", status: "lost", newIds: [], text: "nothing like it in the new file" }] },
    ],
  };
  await post(page, { type: "carryPartsResult", requestId: req.requestId, previousName: "bracket-A.step", parts, revision, warnings: [] });
  await page.waitForSelector("#parts-revision select", { timeout: 10000 });
  const shown = await panel();
  assert(!shown.hidden && /bracket-A\.step/.test(shown.text) && /inches/.test(shown.text) && /1 to decide/.test(shown.text) && shown.apply === true, `the review lists the Parts and waits for an answer (got ${JSON.stringify(shown)})`);
  if (process.env.PARTS_REVISION_SHOT) await page.screenshot({ path: process.env.PARTS_REVISION_SHOT });
  await page.selectOption("#parts-revision select", { index: 2 });
  assert((await panel()).apply === false, "answering every question enables Carry Parts");
  await click("Carry Parts");
  const written = await page.waitForFunction(() => window.__sent.findLast((m) => m.type === "partsChanged") ?? null, null, { timeout: 10000 }).then((h) => h.jsonValue());
  const byName = Object.fromEntries(written.parts.map((p) => [p.name, p]));
  assert(byName["Mounting face"]?.surfaces.join() === "face-3" && byName["Mounting face"].density === 7.85 && byName["Bolt 4"]?.surfaces.join() === "face-5" && !byName.Rib, `the Parts move onto the chosen faces (got ${JSON.stringify(written.parts)})`);
  assert((await panel()).hidden && /Left out: Rib/.test(await page.evaluate(() => document.getElementById("status")?.textContent ?? "")), "the panel closes and the lost Part is named");
});

/**
 * H3b. Copy hole table (roadmap Tier 1 "Parity gaps") — the interactive half
 * of `generate_hole_table`. The rows below are exactly what `mcp:smoke`'s
 * hole-table block asserts for its plate fixture (40×40×10 plate, M6 tap-drill
 * d=5.0 and M5 clearance d=5.5 blind holes), so this pins that the webview
 * renders the SAME TSV the tool returns. `navigator.clipboard.writeText` is
 * wrapped to capture the text, since headless Chromium grants no clipboard-read.
 */
test("holes: Copy hole table copies the plate fixture's TSV", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    window.__clip = null;
    navigator.clipboard.writeText = async (t) => { window.__clip = t; };
  });
  const btn = await page.evaluate(() => {
    const el = document.getElementById("parts-copy-holes");
    return el ? { present: true, disabled: el.disabled } : { present: false, disabled: null };
  });
  assert(btn.present, "Copy hole table button is present in the Parts header");
  assert(btn.disabled === false, "Copy hole table is enabled for a B-rep source");

  await page.click("#parts-copy-holes");
  const req = await page
    .waitForFunction(() => window.__sent?.findLast((m) => m.type === "holeTableRequest") ?? null, null, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(
    req && typeof req.requestId === "string" && Object.keys(req).length === 2,
    `click posts a well-formed holeTableRequest (got ${JSON.stringify(req)})`
  );

  await post(page, { type: "holeTableResult", requestId: "stale-id", rows: [], warnings: [] });
  await sleep(150);
  assert((await page.evaluate(() => window.__clip)) === null, "a stale reply copies nothing");

  const rows = [
    { radius: 2.5, diameter: 5, axis: [0, 0, 1], count: 1, faceIds: ["face-40"], solidIds: ["solid-0"],
      nearest: { designation: "M6", standard: "iso-metric-coarse", column: "tapDrill", delta: 0 } },
    { radius: 2.75, diameter: 5.5, axis: [0, 0, 1], count: 1, faceIds: ["face-41"], solidIds: ["solid-0"],
      nearest: { designation: "M5", standard: "iso-metric-coarse", column: "clearance", delta: 0 } },
  ];
  await post(page, { type: "holeTableResult", requestId: req.requestId, rows, warnings: ["2 of 16 face(s) are cylindrical."] });
  await sleep(250);
  const clip = await page.evaluate(() => window.__clip);
  const lines = (clip ?? "").split("\n");
  assert(lines.length === 3 && lines[0].startsWith("Diameter_mm\tAxis\t"), `copied TSV has a header plus one line per row (got ${JSON.stringify(clip)})`);
  assert(lines.some((l) => l.includes("\tM6\ttapDrill\t0")), "the M6 tap-drill row is carried through");
  assert(lines.some((l) => l.includes("\tM5\tclearance\t0")), "the M5 clearance row is carried through");
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(status === "Hole table copied (2 rows, 2 faces).", `status confirms the copy (got ${JSON.stringify(status)})`);

  // A mesh source disables it — hole tables need analytic cylinder faces.
  const tet = [
    "solid tet",
    "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0", "endloop", "endfacet",
    "endsolid tet",
  ].join("\n");
  await post(page, { type: "loadMeshBytes", sourceFormat: "stl", dataBase64: Buffer.from(tet, "utf8").toString("base64") });
  await sleep(800);
  const meshState = await page.evaluate(() => {
    const el = document.getElementById("parts-copy-holes");
    return el ? { disabled: el.disabled, title: el.title } : null;
  });
  assert(meshState?.disabled === true && /B-rep/.test(meshState.title), `disabled with a B-rep reason on a mesh source (${JSON.stringify(meshState)})`);
});

/**
 * H3c. Refinement sweep (roadmap Tier 1 "Parity gaps") — the FE Mesh panel's
 * interactive half of `compare_mesh_refinement`. Both run the shared
 * `runMeshSweep` loop (unit-tested), so this pins the webview half: input
 * validation, a well-formed request, the stale guard, and that the rendered
 * table and copied TSV carry exactly the rows the host returned, with the
 * tool's "not convergence" note.
 */
test("sweep: the FE Mesh refinement sweep renders the host's rows and note", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    window.__clip = null;
    navigator.clipboard.writeText = async (t) => { window.__clip = t; };
    document.querySelector("#meshing-sweep .meshing-section-header")?.click();
  });
  const sweepPosts = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshSweepRequest").length);

  await page.fill("#meshing-sweep-sizes", "4, 0");
  await page.click("#meshing-sweep-run");
  await sleep(100);
  const bad = await page.evaluate(() => document.getElementById("meshing-sweep-status")?.textContent ?? "");
  assert(/positive/.test(bad) && (await sweepPosts()) === 0, `an invalid size list is refused with no host traffic (status ${JSON.stringify(bad)})`);

  await page.fill("#meshing-sweep-sizes", "4, 2");
  await page.click("#meshing-sweep-run");
  const req = await page
    .waitForFunction(() => window.__sent?.findLast((m) => m.type === "meshSweepRequest") ?? null, null, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(
    req && JSON.stringify(req.sizes) === "[4,2]" && typeof req.options?.dimension === "number" && req.writeOutputs === undefined,
    `Run posts the sizes with the current options (got ${JSON.stringify(req && { sizes: req.sizes, writeOutputs: req.writeOutputs })})`
  );

  const runs = [
    { size: 4, status: "ok", nodeCount: 381, elementCount: 1282, elapsedMs: 88, engineUsed: "gmsh", quality: { min: 0.412, mean: 0.73, histogram: [] }, outputPaths: [], error: null },
    { size: 2, status: "error", nodeCount: null, elementCount: null, elapsedMs: null, engineUsed: null, quality: null, outputPaths: [], error: "PLC Error" },
  ];
  const note = "Mesh-density/quality trends across swept sizes do NOT establish FE-solution convergence.";
  await post(page, { type: "meshSweepResult", requestId: "stale-id", runs: [], cancelled: false, warnings: [], note, outputDir: null });
  await sleep(100);
  assert((await page.evaluate(() => document.querySelectorAll("#meshing-sweep-table tr").length)) === 0, "a stale reply renders nothing");

  await post(page, { type: "meshSweepResult", requestId: req.requestId, runs, cancelled: false, warnings: [], note, outputDir: null });
  await sleep(150);
  const table = await page.evaluate(() =>
    [...document.querySelectorAll("#meshing-sweep-table tr")].map((tr) => [...tr.children].map((c) => c.textContent))
  );
  assert(
    JSON.stringify(table[1]) === JSON.stringify(["4", "381", "1,282", "88", "0.412", "0.730"]),
    `the ok row shows the host's numbers (got ${JSON.stringify(table[1])})`
  );
  assert(table[2]?.[0] === "2" && /PLC Error/.test(table[2]?.[1] ?? ""), `the failed run is a row with its error (got ${JSON.stringify(table[2])})`);
  const shownNote = await page.evaluate(() => {
    const el = document.getElementById("meshing-sweep-note");
    return el && !el.hidden ? el.textContent : null;
  });
  assert(shownNote === note, `the convergence note is shown (got ${JSON.stringify(shownNote)})`);
  const fullStatus = await page.evaluate(() => document.getElementById("meshing-sweep-status")?.textContent ?? "");
  assert(!/cancel/i.test(fullStatus), `an uncancelled sweep never mentions cancellation (got ${JSON.stringify(fullStatus)})`);

  await page.click("#meshing-sweep-copy");
  await sleep(150);
  const clip = (await page.evaluate(() => window.__clip)) ?? "";
  const lines = clip.split("\n");
  assert(
    lines.length === 3 && lines[0].startsWith("size_mm\tstatus\t") && lines[1].startsWith("4\tok\t381\t1282\t88\tgmsh\t0.412\t0.73"),
    `Copy TSV copies the tool's TSV shape (got ${JSON.stringify(clip)})`
  );
});

/**
 * H3d. Cancelling a refinement sweep (roadmap "Cancel a mesh refinement
 * sweep mid-run"). The panel half: the sweep
 * section's own **Cancel** posts the SAME `meshingCancel` message the toolbar's
 * Cancel uses, carrying the sweep's OWN request id (not a fresh one), and the
 * host's `cancelled: true` reply renders as a partial table with an explicit
 * "cancelled" status — never a short table that reads like a complete
 * comparison. The host half (the loop stopping, nothing queued after the abort)
 * is covered by `meshSweep.test.ts` and `mcpTools.test.ts`.
 */
test("sweep: Cancel stops the running sweep by its own request id, and the partial result says so", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    document.querySelector("#meshing-sweep .meshing-section-header")?.click();
  });

  const cancelBtnState = () =>
    page.evaluate(() => {
      const b = document.getElementById("meshing-sweep-cancel");
      return b ? { present: true, disabled: b.disabled } : { present: false, disabled: null };
    });

  // Before any sweep there is nothing to cancel.
  assert((await cancelBtnState()).disabled === true, "Cancel starts disabled — no sweep is in flight");

  await page.fill("#meshing-sweep-sizes", "4, 2, 1");
  await page.click("#meshing-sweep-run");
  const req = await page
    .waitForFunction(() => window.__sent?.findLast((m) => m.type === "meshSweepRequest") ?? null, null, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(!!req, "Run sweep posts a request");

  // The button is armed by the wiring the moment it mints the id.
  await sleep(100);
  assert((await cancelBtnState()).disabled === false, "Cancel is enabled once the sweep is in flight");

  const cancelsBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingCancel").length);
  await page.click("#meshing-sweep-cancel");
  await sleep(150);
  const cancelMsg = await page
    .waitForFunction(() => window.__sent?.findLast((m) => m.type === "meshingCancel") ?? null, null, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  assert(
    cancelMsg && cancelMsg.requestId === req.requestId,
    `Cancel posts meshingCancel with the SWEEP's own request id (got ${JSON.stringify(cancelMsg && cancelMsg.requestId)} vs ${JSON.stringify(req.requestId)})`
  );
  assert(
    (await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingCancel").length)) === cancelsBefore + 1,
    "one click posts exactly one cancel"
  );
  // A second click must not re-post (the host has nothing left to cancel).
  assert((await cancelBtnState()).disabled === true, "Cancel disables itself after firing, so a double-click cannot re-post");

  // The host's cancelled reply: one completed row, explicitly labelled partial.
  const note = "Mesh-density/quality trends across swept sizes do NOT establish FE-solution convergence.";
  await post(page, {
    type: "meshSweepResult",
    requestId: req.requestId,
    runs: [{ size: 4, status: "ok", nodeCount: 381, elementCount: 1282, elapsedMs: 88, engineUsed: "gmsh", quality: { min: 0.412, mean: 0.73, histogram: [] }, outputPaths: [], error: null }],
    cancelled: true,
    warnings: [],
    note,
    outputDir: null,
  });
  await sleep(150);
  const rows = await page.evaluate(() => document.querySelectorAll("#meshing-sweep-table tr").length);
  assert(rows === 2, `a cancelled sweep renders header + only the completed row (got ${rows} rows)`);
  const status = await page.evaluate(() => document.getElementById("meshing-sweep-status")?.textContent ?? "");
  assert(
    /cancelled/i.test(status) && /1 of 1 run meshed/.test(status) && /only the 1 completed run was meshed/.test(status),
    `the status states the sweep was cancelled and how much ran (got ${JSON.stringify(status)})`
  );
  // The first version of this feature had the host push a warning saying the
  // same thing the flag already says, which rendered the sentence twice. Pinned
  // so it cannot come back.
  const cancelMentions = (status.match(/cancelled/gi) ?? []).length;
  assert(cancelMentions === 1, `the cancellation is stated once, not duplicated by a host warning (got ${cancelMentions} in ${JSON.stringify(status)})`);
  assert((await cancelBtnState()).disabled === true, "Cancel stays disarmed once the sweep has settled");
  // A cancelled sweep is a RESULT, not a lockout.
  assert(
    (await page.evaluate(() => document.getElementById("meshing-sweep-run")?.disabled)) === false,
    "Run sweep is re-enabled after a cancelled sweep"
  );
  // A later reply for the same (now settled) request is stale and renders nothing.
  await post(page, { type: "meshSweepResult", requestId: req.requestId, runs: [], cancelled: false, warnings: [], note, outputDir: null });
  await sleep(100);
  assert(
    (await page.evaluate(() => document.querySelectorAll("#meshing-sweep-table tr").length)) === 2,
    "a second reply for the same (now settled) request is ignored"
  );
});

/**
 * I. Framing invariants — the automated half of "visual correctness is nobody's
 * job".
 *
 * Deliberately NOT a baseline-image diff. `capture.mjs` settles on fixed
 * `sleep()` calls rather than waiting for a render-quiescent state, and the FE
 * mesh fixture comes from a real Gmsh run, so a byte/perceptual baseline has no
 * reason to be stable and a gate that cries wolf gets switched off.
 *
 * What IS stable is the invariant that was actually violated when every 3D shot
 * silently became a giant misframed close-up: the model has to occupy a sane
 * fraction of the viewport. The scene background is a known constant
 * (`viewer.ts`'s `0x1e1e1e`), so "model pixels" is just "not the background" —
 * and the screenshot is decoded IN-PAGE via an Image + a 2D canvas, so this
 * needs no PNG decoder and no new dependency.
 */
test("framing: the model occupies a sane fraction of the viewport", async (page) => {
  await populate(page);

  // Turn the grid off so the measurement is the model, not the helper.
  await page.click("#view-menu");
  await page.click("#grid");
  await page.keyboard.press("Escape");
  await sleep(400);

  const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const stats = await page.evaluate(
    async (b64) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error("decode failed"));
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, c.width, c.height);
          const isBg = (i) => Math.abs(data[i] - 0x1e) < 6 && Math.abs(data[i + 1] - 0x1e) < 6 && Math.abs(data[i + 2] - 0x1e) < 6;
          let model = 0;
          for (let i = 0; i < data.length; i += 4) if (!isBg(i)) model++;
          // A centre patch: the default framing centres the model, so an empty
          // centre means it is framed off-screen entirely.
          let centre = 0;
          const cx = (c.width / 2) | 0, cy = (c.height / 2) | 0, r = 40;
          for (let y = cy - r; y < cy + r; y++) {
            for (let x = cx - r; x < cx + r; x++) {
              if (!isBg((y * c.width + x) * 4)) centre++;
            }
          }
          resolve({ fraction: model / (c.width * c.height), centre, w: c.width, h: c.height });
        };
        img.src = `data:image/png;base64,${b64}`;
      }),
    shot
  );

  assert(stats.w > 0 && stats.h > 0, `the viewport screenshot decoded (${stats.w}x${stats.h})`);
  assert(stats.fraction > 0.02, `the viewport is not blank — a failed render or an off-screen model (fraction ${stats.fraction.toFixed(3)})`);
  assert(stats.fraction < 0.80, `the model is not a full-bleed close-up — the documented misframing regression (fraction ${stats.fraction.toFixed(3)})`);
  assert(stats.centre > 0, "the centre of the viewport contains model pixels");
});

/**
 * I2. Zoom to selection (the "Zoom to selection" feature). The camera work itself
 * (`Viewer.frameSelection` → `frameBox`) is the already-verified placement
 * path `screenshot_shape` uses headless, so what needs checking here is the
 * wiring: a real selection frames (fill increases, stays centred), explicit
 * Fit still restores the whole model, and the two non-framing outcomes say
 * so on the status line instead of silently doing nothing. Screenshots
 * decode in-page via the framing-invariant helper above.
 */
async function viewportModelStats(page) {
  const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  return page.evaluate(
    async (b64) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error("decode failed"));
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, c.width, c.height);
          const isBg = (i) => Math.abs(data[i] - 0x1e) < 6 && Math.abs(data[i + 1] - 0x1e) < 6 && Math.abs(data[i + 2] - 0x1e) < 6;
          let model = 0;
          for (let i = 0; i < data.length; i += 4) if (!isBg(i)) model++;
          let centre = 0;
          const cx = (c.width / 2) | 0, cy = (c.height / 2) | 0, r = 40;
          for (let y = cy - r; y < cy + r; y++) {
            for (let x = cx - r; x < cx + r; x++) {
              if (!isBg((y * c.width + x) * 4)) centre++;
            }
          }
          resolve({ fraction: model / (c.width * c.height), centre });
        };
        img.src = `data:image/png;base64,${b64}`;
      }),
    shot
  );
}

async function gridOff(page) {
  await page.click("#view-menu");
  await page.click("#grid");
  await page.keyboard.press("Escape");
  await sleep(400);
}

/**
 * Expands the Advanced group.
 *
 * It ships COLLAPSED — that is the whole point of the group, so the sidebar's
 * top level holds only the four sections that edit the document. Every test
 * touching Mass Properties, Clash, Mesh Health, Region fit, Primitives, Macros
 * or Standard Parts must open it first, or the element it wants is inside a
 * `display: none` subtree and Playwright waits out its timeout on a node that
 * will never be actionable.
 *
 * Idempotent, so a test may call it without knowing whether an earlier step
 * already opened the group.
 */
/**
 * Opens the dock's "⋯" overflow popover if it is not already open.
 *
 * Rotate/Pan, Clip ▸ Face / 3 Pts, the whole Planes authoring UI, background,
 * opacity, Grid size and Colour by field live behind it, so a test that issues a
 * REAL Playwright click or fill on one of them needs it open first — otherwise
 * Playwright waits out its 30s actionability timeout on a `display: none`
 * subtree. Only real interactions need this: a read or click done inside
 * `page.evaluate` bypasses actionability and works whether or not it is open,
 * which is why only two existing tests needed it.
 *
 * Idempotent, because any `Escape` closes every registered dropdown and a test
 * may have pressed one since it last opened this.
 */
async function openDockMore(page) {
  if (!(await dropdownOpen(page, "vc-more-dropdown"))) await page.click("#vc-more");
  await sleep(80);
}

async function openAdvanced(page) {
  const collapsed = await page.evaluate(
    () => document.getElementById("advanced-group")?.classList.contains("collapsed") ?? false
  );
  if (collapsed) await page.click("#advanced-header > .panel-chevron");
  await sleep(120);
}

/** Selects the single smallest face via the filter form; returns the status text. */
async function selectSmallestFace(page) {
  await page.click("#select-menu");
  await page.selectOption("#filter-pred", "smallestN");
  await page.fill("#filter-arg", "1");
  await page.click("#filter-replace");
  await sleep(250);
  return page.evaluate(() => document.getElementById("status")?.textContent ?? "");
}

test("zoom to selection: framing a small face increases its fill and stays centred; Fit restores the whole model", async (page) => {
  await populate(page);
  await gridOff(page);
  const before = await viewportModelStats(page);
  const filterStatus = await selectSmallestFace(page);
  assert(/matched 1 of/.test(filterStatus), `the filter selected exactly one face, so the zoom acts on a real selection (got ${JSON.stringify(filterStatus)})`);
  await page.click("#select-zoom"); // one-shot: runs, then dismisses the menu itself
  await sleep(400);
  const after = await viewportModelStats(page);
  assert(after.centre > 0, "the framed selection is centred in the viewport");
  assert(
    after.fraction > before.fraction,
    `framing a subset fills more of the viewport (${before.fraction.toFixed(3)} -> ${after.fraction.toFixed(3)})`
  );
  // Explicit Fit still frames the whole model — zoom-to-selection never replaces that path.
  await page.click("#fit");
  await sleep(400);
  const fit = await viewportModelStats(page);
  assert(
    Math.abs(fit.fraction - before.fraction) < 0.05,
    `Fit restores the whole-model framing (${before.fraction.toFixed(3)} -> ${fit.fraction.toFixed(3)})`
  );
});

test("zoom to selection: empty selection shows guidance and moves nothing", async (page) => {
  await populate(page);
  await gridOff(page);
  const before = await viewportModelStats(page);
  await page.click("#select-menu");
  await page.click("#select-zoom");
  await sleep(250);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/No selection/.test(status), `an empty selection explains itself (got ${JSON.stringify(status)})`);
  const after = await viewportModelStats(page);
  assert(Math.abs(after.fraction - before.fraction) < 0.001, "nothing framed means nothing moved");
});

test("zoom to selection: hidden selection is reported, not framed", async (page) => {
  await populate(page);
  await gridOff(page);
  const filterStatus = await selectSmallestFace(page);
  assert(/matched 1 of/.test(filterStatus), "precondition: one face selected");
  // Close the Select menu first: an open menu's capture-phase dismissal would
  // swallow the first tree click below.
  await page.click("#select-menu");
  const toggled = await page.evaluate(() => {
    const eyes = document.querySelectorAll("#tree-body [data-visible-toggle], #tree-body .tree-eye");
    eyes.forEach((e) => e.click());
    return eyes.length;
  });
  assert(toggled > 0, "precondition: the tree exposes visibility toggles");
  await sleep(250);
  const before = await viewportModelStats(page);
  await page.click("#select-menu");
  await page.click("#select-zoom");
  await sleep(250);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/hidden or no longer/.test(status), `a hidden selection says so (got ${JSON.stringify(status)})`);
  const after = await viewportModelStats(page);
  assert(Math.abs(after.fraction - before.fraction) < 0.001, "a hidden selection moves nothing");
});

test("zoom to selection: works under orthographic projection", async (page) => {
  await populate(page);
  await gridOff(page);
  await page.click("#vc-ortho");
  await sleep(250);
  const before = await viewportModelStats(page);
  const filterStatus = await selectSmallestFace(page);
  assert(/matched 1 of/.test(filterStatus), "precondition: one face selected");
  await page.click("#select-zoom");
  await sleep(400);
  const after = await viewportModelStats(page);
  assert(after.centre > 0, "the framed selection is centred in ortho");
  assert(
    after.fraction > before.fraction,
    `ortho framing also closes in (${before.fraction.toFixed(3)} -> ${after.fraction.toFixed(3)})`
  );
});

/**
 * I3. Volume and point selection predicates (the same-named feature). The pure
 * predicates are unit-covered; what needs the real bundle is the form
 * wiring per mode (registry population, Select/Add, status nouns) and the
 * point reference flow. Selection is read back via `partsChanged` assignment
 * (the D-case precedent) rather than hardcoded ids.
 */
async function runModeFilter(page, mode, predId, arg) {
  await page.click("#select-menu");
  await page.click(`.sel-mode[data-mode="${mode}"]`);
  await page.selectOption("#filter-pred", predId);
  if (arg !== null) await page.fill("#filter-arg", arg);
  await page.click("#filter-replace");
  await sleep(250);
  return page.evaluate(() => document.getElementById("status")?.textContent ?? "");
}

test("filters: Vol mode smallestN selects exactly one solid", async (page) => {
  await populate(page);
  const status = await runModeFilter(page, "volume", "smallestN", "1");
  assert(/matched 1 of \d+ solids\./.test(status), `Vol filter reports one solid (got ${JSON.stringify(status)})`);
  await page.click("#select-menu"); // close: the sidebar assign click needs a dismissed menu
  await sleep(150);
  const before = await page.evaluate(() => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    return m ? m.parts.length : 0;
  });
  await page.click("#parts-new");
  await sleep(250);
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#parts-body .part-row");
    const row = rows[rows.length - 1];
    const assign = [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"));
    assign?.click();
  });
  await sleep(250);
  const vols = await page.evaluate((n) => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    if (!m || m.parts.length <= n) return null;
    return m.parts[m.parts.length - 1].volumes ?? null;
  }, before);
  assert(
    Array.isArray(vols) && vols.length === 1 && /^solid-\d+$/.test(vols[0]),
    `the Vol selection assigns one real solid-N id (got ${JSON.stringify(vols)})`
  );
});

test("filters: Point mode nearXY matches a strict subset; an empty reference explains itself", async (page) => {
  await populate(page);
  // Reference predicates with nothing selected are guidance, not a match-all —
  // check first, while the fresh page's selection is still empty.
  await page.click("#select-menu");
  await page.click('.sel-mode[data-mode="point"]');
  await page.selectOption("#filter-pred", "nearSelectionLte");
  await page.fill("#filter-arg", "10");
  const sentBefore = await page.evaluate(() => (window.__sent ?? []).length);
  await page.click("#filter-replace");
  await sleep(250);
  const guidance = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Select something first/.test(guidance), `empty reference explains itself (got ${JSON.stringify(guidance)})`);
  const sentAfter = await page.evaluate(() => (window.__sent ?? []).length);
  assert(sentAfter === sentBefore, "guidance posts no host traffic");
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  const status = await runModeFilter(page, "point", "nearXY", "5");
  const m = status.match(/matched (\d+) of (\d+) points\./);
  assert(m !== null, `Point filter reports points (got ${JSON.stringify(status)})`);
  assert(m && Number(m[1]) > 0 && Number(m[1]) < Number(m[2]), `Near XY matches a strict subset (got ${JSON.stringify(status)})`);
});

test("filters: hidden geometry matches nothing in Vol mode", async (page) => {
  await populate(page);
  const toggled = await page.evaluate(() => {
    const eyes = document.querySelectorAll("#tree-body [data-visible-toggle], #tree-body .tree-eye");
    eyes.forEach((e) => e.click());
    return eyes.length;
  });
  assert(toggled > 0, "precondition: the tree exposes visibility toggles");
  await sleep(250);
  const status = await runModeFilter(page, "volume", "smallestN", "1");
  assert(status === "Filter matched nothing.", `hidden solids never match (got ${JSON.stringify(status)})`);
});

/**
 * J. Plane-authored profiles (the "Author profiles on a named construction plane" feature). Kernel resolution is
 * unit-covered (`planeRefs.test.ts`) and live-verified (`mcp:smoke`'s
 * analytic block); what needs the real bundle is the form: the Plane
 * picker lists saved planes, picking one fills + disables the placement
 * inputs, offsets shift the fill, and Apply attaches `planeId` + cache
 * (read back off `editsChanged` — preview ≡ Apply through the one choke
 * point, so the attached op IS what the preview replayed).
 */
async function openProfileForm(page, name) {
  await page.evaluate((n) => {
    const btn = [...document.querySelectorAll(".op-btn")].find(
      (b) => b.querySelector(".op-name")?.textContent === n
    );
    btn?.click();
  }, name);
  await sleep(200);
}

async function postPlanes(page) {
  await page.evaluate(() =>
    window.postMessage(
      { type: "planes", planes: [{ id: "plane-0", name: "Datum A", point: [10, 0, 0], normal: [0, 0, 1] }] },
      "*"
    )
  );
  await sleep(250);
}

test("profile planes: picker lists saved planes; picking fills and disables placement", async (page) => {
  await populate(page);
  await postPlanes(page);
  await openProfileForm(page, "Circle");
  const options = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params select[data-name="planeId"] option')].map((o) => o.value)
  );
  assert(options.includes("plane-0"), `the Plane picker lists the saved plane (got ${JSON.stringify(options)})`);
  await page.selectOption('#edits-params select[data-name="planeId"]', "plane-0");
  await sleep(200);
  const filled = await page.evaluate(() => ({
    center: [...document.querySelectorAll('#edits-params input[data-name="center"]')].map((i) => i.value),
    disabled: [...document.querySelectorAll('#edits-params input[data-name="center"]')].every((i) => i.disabled),
    normal: [...document.querySelectorAll('#edits-params input[data-name="normal"]')].map((i) => i.value),
  }));
  assert(eq(filled.center, ["10", "0", "0"]), `center fills from the plane point (got ${JSON.stringify(filled.center)})`);
  assert(filled.disabled, "filled placement inputs disable while a plane is picked");
  assert(eq(filled.normal, ["0", "0", "1"]), `normal fills from the plane normal (got ${JSON.stringify(filled.normal)})`);
});

test("profile planes: offsets shift the fill; Apply attaches planeId + cache", async (page) => {
  await populate(page);
  await postPlanes(page);
  await openProfileForm(page, "Rectangle");
  await page.selectOption('#edits-params select[data-name="planeId"]', "plane-0");
  await sleep(200);
  await page.fill('#edits-params input[data-name="offsetU"]', "2");
  await sleep(400); // delegated input refreshes the fill, then the preview debounce runs
  const center = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params input[data-name="center"]')].map((i) => i.value)
  );
  // +Z-plane frame is U=(0,−1,0): offsetU 2 shifts y by −2.
  assert(eq(center, ["10", "-2", "0"]), `offsets shift the filled center (got ${JSON.stringify(center)})`);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("#edits-params button")].find((b) => b.textContent === "Sketch");
    btn?.click();
  });
  await sleep(250);
  const op = await page.evaluate(() => {
    const m = (window.__sent || []).findLast((x) => x.type === "editsChanged");
    return m ? m.ops[m.ops.length - 1] : null;
  });
  assert(op && op.op === "addRectangleProfile", `a rectangle op was pushed (got ${JSON.stringify(op?.op)})`);
  assert(
    op.planeId === "plane-0" && op.offsetU === 2 && op.offsetV === 0,
    `the op carries its plane reference (got ${JSON.stringify({ planeId: op.planeId, offsetU: op.offsetU, offsetV: op.offsetV })})`
  );
  assert(eq(op.center, [10, -2, 0]), `the op carries the resolved cache (got ${JSON.stringify(op.center)})`);
  assert(eq(op.up, [1, 0, 0]), `up resolves from the untilted frame (got ${JSON.stringify(op.up)})`);
});

test("profile planes: Custom restores hand typing", async (page) => {
  await populate(page);
  await postPlanes(page);
  await openProfileForm(page, "Circle");
  await page.selectOption('#edits-params select[data-name="planeId"]', "plane-0");
  await sleep(200);
  await page.selectOption('#edits-params select[data-name="planeId"]', "");
  await sleep(200);
  const enabled = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params input[data-name="center"]')].every((i) => !i.disabled)
  );
  assert(enabled, "Custom re-enables the placement inputs");
});

/**
 * I4. Per-band operation preview (the "Per-band operation-preview colouring" feature). The tint math itself is
 * unit-covered against real THREE materials; what needs the real bundle is
 * the wiring: the draft-bucket lookup off a genuine `opPreviewRequest`
 * round trip, the status-line legend (with full-history op numbering), its
 * retirement on a uniform supersede, stale-reply discipline, and cancel
 * clearing it. Host replies are faked by posting `opPreviewResult`
 * directly (the clash/context-menu precedent) with hand-built two-triangle
 * meshes — the payload shape, not the geometry, is what's under test.
 */
async function openBoxForm(page) {
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".op-btn")].find(
      (b) => b.querySelector(".op-name")?.textContent === "Box"
    );
    btn?.click();
  });
  await sleep(700); // past the 250ms preview debounce, with margin
}

async function lastPreviewRequest(page) {
  return page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "opPreviewRequest").at(-1) ?? null
  );
}

async function postBandedPreviewReply(page, requestId, withBucket) {
  await page.evaluate(
    ({ id, banded }) =>
      window.postMessage(
        {
          type: "opPreviewResult",
          requestId: id,
          meshes: (() => {
            const toB64 = (arr) => {
              const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
              let s = "";
              for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
              return btoa(s);
            };
            const tri = (x) => ({
              positions: toB64(new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0])),
              indices: toB64(new Uint32Array([0, 1, 2])),
              groupId: "solid-9",
            });
            return [
              { ...tri(0), faceId: "face-10" },
              { ...tri(5), faceId: "face-11" },
            ];
          })(),
          edges: [],
          points: [],
          opOutcomes: [{ index: 0, kind: "addBox", applied: true }],
          ...(banded ? { opBuckets: [{ op: 0, kind: "addBox", roles: { body: ["face-10"] } }] } : {}),
        },
        "*"
      ),
    { id: requestId, banded: withBucket }
  );
  await sleep(250);
}

const previewStatus = (page) =>
  page.evaluate(() => document.getElementById("status")?.textContent ?? "");

test("op preview bands: a bucket reply shows a legend; a uniform reply retires it", async (page) => {
  await populate(page);
  await openBoxForm(page);
  const req = await lastPreviewRequest(page);
  assert(req !== null && typeof req?.requestId === "string", "opening the Box form posts an opPreviewRequest");
  await postBandedPreviewReply(page, req.requestId, true);
  const legend = await previewStatus(page);
  assert(
    /Preview op 1 — green: new body ×1; grey: retained/.test(legend),
    `the band legend names the full-history op, tint word and roles (got ${JSON.stringify(legend)})`
  );
  // A uniform supersede (no bucket, e.g. a non-topology-changing draft) must
  // retire the legend, not leave it describing unhighlighted faces.
  await page.evaluate(() => {
    const input = document.querySelector("#edits-params input");
    if (input) {
      input.focus();
      document.execCommand("selectAll", false, undefined);
    }
  });
  await page.fill("#edits-params input", "2");
  await sleep(700);
  const req2 = await lastPreviewRequest(page);
  assert(req2 !== null && req2.requestId !== req.requestId, "typing schedules a second preview request");
  await postBandedPreviewReply(page, req2.requestId, false);
  assert((await previewStatus(page)) === "", "a uniform preview retires the band legend");
});

test("op preview bands: a stale band reply is ignored", async (page) => {
  await populate(page);
  await openBoxForm(page);
  const req = await lastPreviewRequest(page);
  assert(req !== null, "precondition: a preview request is in flight");
  await postBandedPreviewReply(page, "stale-id", true);
  assert(
    !(await previewStatus(page)).includes("Preview op"),
    "a stale reply stages no legend"
  );
  await postBandedPreviewReply(page, req.requestId, true);
  assert(
    /Preview op 1 — green/.test(await previewStatus(page)),
    "the current generation still renders once its own reply lands"
  );
});

test("op preview bands: switching forms clears the legend", async (page) => {
  await populate(page);
  await openBoxForm(page);
  const req = await lastPreviewRequest(page);
  assert(req !== null, "precondition: a preview request is in flight");
  await postBandedPreviewReply(page, req.requestId, true);
  assert(/Preview op 1/.test(await previewStatus(page)), "precondition: the legend is shown");
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".op-btn")].find(
      (b) => b.querySelector(".op-name")?.textContent === "Sphere"
    );
    btn?.click();
  });
  await sleep(200);
  assert(
    !(await previewStatus(page)).includes("Preview op"),
    "leaving the form clears the band legend with the overlay"
  );
});

/**
 * G. Dropdown menus — both of these are previously-FIXED real bugs with no
 * regression test, recorded in `AGENTS.md`'s "Toolbar dropdown menus":
 *  1. The containment test used `e.target !== btn`, but every trigger wraps its
 *     icon in a `<span><svg>`, so clicking an open menu's own icon closed then
 *     immediately reopened it — the menu could not be dismissed by its icon.
 *  2. The dismissing `pointerdown` runs in the CAPTURE phase and calls
 *     `preventDefault()`, so the click that closes a menu does not also reach
 *     the markup canvas underneath and draw a stray stroke.
 */
test("dropdowns: clicking an open trigger's inner icon closes it", async (page) => {
  await populate(page);
  const isOpen = () => dropdownOpen(page, "view-dropdown");

  await page.click("#view-menu");
  assert((await isOpen()) === true, "the View menu opens on trigger click");

  // Click the trigger's inner <svg>, not the button itself — the exact target
  // that used to close-then-reopen.
  const icon = page.locator("#view-menu svg").first();
  if ((await icon.count()) > 0) {
    await icon.click();
  } else {
    await page.click("#view-menu");
  }
  assert((await isOpen()) === false, "clicking the trigger's inner icon closes it (does not reopen)");
});

/**
 * Clip-drift guards for the two FIXED-clip documentation screenshots.
 *
 * `scripts/screenshots/capture.mjs` shoots the File menu with a hardcoded
 * `clip {x:0, y:0, width:320, height:530}` and the four toolbar dropdowns with a
 * shared `clip {x:750, y:30, width:610, height:660}`. A dropdown that grows, or
 * a toolbar that moves, silently CUTS the last entry off — the run still exits
 * 0 and still prints `✓ file-menu.png`. That failure has been realised three
 * times already (250 → 285 → 342 → 371 → 410 → 439 → 474 → 508 → 530, and 830 → 770 → 750 / 300 → 500 → 560 → 660).
 *
 * These mirror those two rectangles exactly, so any change that would mis-crop
 * a PNG now fails a test instead. Each assertion message prints the MEASURED
 * box, so re-measuring a clip after a deliberate layout change is a read of the
 * failure text rather than a guess. If one of these fails: measure, then update
 * BOTH this test and the clip in `capture.mjs` together.
 */
const FILE_MENU_CLIP = { x: 0, y: 0, width: 320, height: 530 };
const TOOLBAR_MENU_CLIP = { x: 750, y: 30, width: 610, height: 660 };

const panelBox = (page, id) =>
  page.evaluate((i) => {
    const r = document.getElementById(i)?.getBoundingClientRect();
    return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  }, id);

const fits = (box, clip) =>
  box !== null &&
  box.left >= clip.x &&
  box.top >= clip.y &&
  box.right <= clip.x + clip.width &&
  box.bottom <= clip.y + clip.height;

const fmtBox = (b) =>
  b === null
    ? "missing"
    : `left ${b.left.toFixed(1)}, top ${b.top.toFixed(1)}, right ${b.right.toFixed(1)}, bottom ${b.bottom.toFixed(1)}`;

test("chrome: the File menu panel fits file-menu.png's fixed clip", async (page) => {
  await populate(page);
  await page.click("#file-menu");
  await sleep(150);
  const box = await panelBox(page, "file-dropdown");
  const c = FILE_MENU_CLIP;
  assert(
    fits(box, c),
    `#file-dropdown must sit inside clip {x:${c.x}, y:${c.y}, w:${c.width}, h:${c.height}} ` +
      `(measured: ${fmtBox(box)}) — update capture.mjs's file-menu clip if this is deliberate`
  );
});

for (const name of ["view", "select", "measure", "markup"]) {
  test(`chrome: the ${name} dropdown fits the shared toolbar-menu clip`, async (page) => {
    await populate(page);
    await page.click(`#${name}-menu`);
    await sleep(150);
    const box = await panelBox(page, `${name}-dropdown`);
    const c = TOOLBAR_MENU_CLIP;
    assert(
      fits(box, c),
      `#${name}-dropdown must sit inside clip {x:${c.x}, y:${c.y}, w:${c.width}, h:${c.height}} ` +
        `(measured: ${fmtBox(box)}) — update the shared clip in capture.mjs if this is deliberate`
    );
  });
}

/**
 * `hidden` on these three carried no effect for a long time, and the assertion
 * style is the whole reason it went unnoticed: checking `el.hidden === true`
 * passes while the element is plainly on screen. Each has an author `display`
 * rule (`.vc-row` / `.vc-group` are `display: flex`) that beats the UA's
 * `[hidden] { display: none }` regardless of specificity — origin is checked
 * before specificity. `offsetParent === null` is what "genuinely not rendered"
 * looks like, so that is what this asserts.
 *
 * A B-rep document is the right fixture: Colour by field is meshio++-only, and
 * the Midplane… row only appears after its toggle is clicked.
 */
test("dock: elements carrying `hidden` are genuinely not rendered", async (page) => {
  await populate(page);
  const state = await page.evaluate(() =>
    Object.fromEntries(
      ["plane-entry", "plane-mid", "vc-colorfield-group", "vc-colorfield-legend"].map((id) => {
        const el = document.getElementById(id);
        return [id, { hasHidden: el?.hidden === true, rendered: el ? el.offsetParent !== null : null }];
      })
    )
  );
  for (const [id, s] of Object.entries(state)) {
    assert(s.hasHidden, `#${id} still carries the hidden attribute (precondition)`);
    assert(s.rendered === false, `#${id} is genuinely not rendered while hidden (rendered: ${s.rendered})`);
  }
});

/**
 * The menubar's document chip. The host half (which transitions post, and the
 * dirty predicate) is covered by the integration suite; this covers what only
 * a real DOM can: that it is genuinely NOT rendered before the first message
 * (the `[hidden]` override — an empty pill in the menubar is the failure), that
 * a hostile filename is text and never markup, that it fits the 34px menubar
 * every fixed screenshot clip is derived from, and that it does not shift the
 * File menu (`file-menu.png`'s clip assumes it sits at the viewport origin).
 */
/**
 * The dock's status row: entity counts, FE-mesh stats and the live cursor position.
 *
 * The cursor readout is the piece with a real trap in it — `Viewer.onHoverPointerMove`
 * used to bail out whenever no pick mode was set, which is the NORMAL state, so a
 * readout wired to it would have stayed blank for exactly the users who never turn
 * selection on. Every assertion below therefore runs with selection OFF.
 */
test("dock status: counts follow the geometry, the mesh stat follows the overlay", async (page) => {
  await populate(page);
  const geo = fixture("geometry");
  const text = (id) =>
    page.evaluate((i) => {
      const el = document.getElementById(i);
      return el && el.offsetParent !== null ? el.textContent : null;
    }, id);

  const expected = `${geo.meshes.length.toLocaleString("en-US")} face${geo.meshes.length === 1 ? "" : "s"} · ${geo.edges.length.toLocaleString("en-US")} edge${geo.edges.length === 1 ? "" : "s"} · ${(geo.points?.length ?? 0).toLocaleString("en-US")} point${(geo.points?.length ?? 0) === 1 ? "" : "s"}`;
  assert((await text("vc-count-entities")) === expected, `the counts read straight off the geometry message (want ${JSON.stringify(expected)}, got ${JSON.stringify(await text("vc-count-entities"))})`);
  assert((await text("vc-count-mesh")) === null, "no FE-mesh stat is rendered before a mesh exists (the [hidden] override holds)");

  await postMeshingResult(page);
  await sleep(500);
  assert(
    (await text("vc-count-mesh")) === "mesh 10,000 el",
    `the mesh stat reports the result's own element count in the short form, and the node count lives in the tooltip (got ${JSON.stringify(await text("vc-count-mesh"))})`
  );

  // Display locale comes from the host (vscode.env.language) on viewerDefaults:
  // switching to es re-renders already-written dock text with Spanish grouping
  // ("10.000"), and back to en-US restores it without touching the data.
  const defaultsWithLocale = (uiLocale) => ({
    type: "viewerDefaults",
    background: "#1e1e1e",
    meshSizePreset: "medium",
    showGridAndAxes: true,
    upAxis: "y",
    singleKeyCommands: false,
    ribbon: false,
    tessellationQuality: "standard",
    keymap: {},
    uiLocale,
  });
  await post(page, defaultsWithLocale("es"));
  await sleep(150);
  assert(
    (await text("vc-count-mesh")) === "malla 10.000 el",
    `viewerDefaults.uiLocale switches display number formatting and webview catalogue text to Spanish and re-renders existing dock text (got ${JSON.stringify(await text("vc-count-mesh"))})`
  );
  await post(page, defaultsWithLocale("en-US"));
  await sleep(150);
  assert(
    (await text("vc-count-mesh")) === "mesh 10,000 el",
    `switching back to en-US restores comma grouping (got ${JSON.stringify(await text("vc-count-mesh"))})`
  );

  await page.click("#meshing-clear");
  await sleep(300);
  assert((await text("vc-count-mesh")) === null, "Clear removes the stat along with the overlay it described");

  // Regenerating and then loading a new model must also drop it: the overlay is
  // disposed by setModel(), so a surviving stat would describe a mesh that is gone.
  await postMeshingResult(page);
  await sleep(500);
  assert((await text("vc-count-mesh")) !== null, "the stat comes back with a new result");
  await post(page, geo);
  await sleep(400);
  assert((await text("vc-count-mesh")) === null, "loading a model drops the stat of the overlay it disposed");
});

test("l10n: viewerDefaults.uiLocale translates the webview catalogues in Spanish and restores English on switch", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [], canDraw: true });
  await sleep(150);
  const defaults = (uiLocale) => ({
    type: "viewerDefaults",
    background: "#1e1e1e",
    meshSizePreset: "medium",
    showGridAndAxes: true,
    upAxis: "y",
    singleKeyCommands: false,
    ribbon: false,
    tessellationQuality: "standard",
    keymap: {},
    uiLocale,
  });
  const titleOf = (sel) => page.evaluate((s) => document.querySelector(s)?.getAttribute("title") ?? null, sel);
  const textOf = (id) => page.evaluate((i) => document.getElementById(i)?.textContent ?? "", id);
  const before = {
    underlay: await textOf("sketch-underlay-load"),
    underlayTitle: await titleOf("#sketch-underlay-load"),
    collapse: await titleOf("#sketch-header .panel-chevron"),
  };
  assert(before.underlay === "Reference image…" && before.collapse === "Collapse section", `precondition: English static UI (got ${JSON.stringify(before)})`);

  await post(page, defaults("es"));
  await sleep(200);
  const spanish = {
    underlay: await textOf("sketch-underlay-load"),
    underlayTitle: await titleOf("#sketch-underlay-load"),
    collapse: await titleOf("#sketch-header .panel-chevron"),
  };
  assert(spanish.underlay === "Imagen de referencia…", `static button text translates in Spanish (got ${JSON.stringify(spanish)})`);
  assert(spanish.collapse === "Contraer sección", `static title attribute translates in Spanish (got ${JSON.stringify(spanish)})`);
  assert(/^Elige una imagen de referencia/.test(spanish.underlayTitle ?? ""), `static long title attribute translates in Spanish (got ${JSON.stringify(spanish.underlayTitle)})`);

  await page.selectOption("#sketch-draw-tool", "point");
  await sleep(150);
  const pointHint = await textOf("status");
  assert(/^Punto de croquis:/.test(pointHint), `dynamic status text translates in Spanish (got ${JSON.stringify(pointHint)})`);
  // A second dynamic update proves the observer retranslates changed text rather than restoring the stale source.
  await page.selectOption("#sketch-draw-tool", "line");
  await sleep(150);
  const lineHint = await textOf("status");
  assert(/^Línea de croquis:/.test(lineHint), `a changed dynamic status line retranslates (got ${JSON.stringify(lineHint)})`);

  await post(page, defaults("en-US"));
  await sleep(200);
  const restored = {
    underlay: await textOf("sketch-underlay-load"),
    underlayTitle: await titleOf("#sketch-underlay-load"),
    collapse: await titleOf("#sketch-header .panel-chevron"),
  };
  assert(eq(restored, before), `switching back to en-US restores English static UI byte-for-byte (got ${JSON.stringify(restored)})`);
  const restoredStatus = await textOf("status");
  assert(
    restoredStatus === "Sketch line: click the start point, then the end point (inferred coincident/horizontal/vertical constraints).",
    `switching back to en-US restores the dynamic status line (got ${JSON.stringify(restoredStatus)})`
  );
  await page.selectOption("#sketch-draw-tool", "none");
});

test("dock status: the cursor readout works with selection OFF, follows the Units dropdown, and clears when the pointer leaves", async (page) => {
  await populate(page);
  const selActive = await page.evaluate(() => document.getElementById("sel-toggle")?.classList.contains("active") ?? false);
  assert(selActive === false, "precondition: selection mode is off (the normal state, and the one the old hover path ignored)");

  const cursor = () =>
    page.evaluate(() => {
      const el = document.getElementById("vc-cursor");
      return el && el.offsetParent !== null && el.textContent ? el.textContent : null;
    });
  assert((await cursor()) === null, "no coordinates before the pointer enters the model");

  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width / 2 - 20, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await sleep(250);
  const mm = await cursor();
  assert(
    mm !== null && /^x -?\d+\.\d{2}  y -?\d+\.\d{2}  z -?\d+\.\d{2} mm$/.test(mm),
    `hovering the model shows X/Y/Z in mm with selection off (got ${JSON.stringify(mm)})`
  );

  // The Units dropdown drives it like Mass Properties: 25.4 mm is one inch, so the
  // same point read back in inches must be the mm value / 25.4. Reading it WITHOUT
  // moving the pointer also proves the readout re-renders on a unit change instead
  // of waiting for the next mouse-move.
  await page.selectOption("#vc-unit", "in");
  await sleep(150);
  const inch = await cursor();
  const nums = (t) => [...t.matchAll(/-?\d+\.\d{3}/g)].map((m) => parseFloat(m[0]));
  assert(inch !== null && inch.endsWith(" in"), `the unit suffix follows the dropdown (got ${JSON.stringify(inch)})`);
  const [mmN, inN] = [nums(mm), nums(inch)];
  assert(
    mmN.every((v, i) => Math.abs(v - inN[i] * 25.4) < 0.05),
    `the inch readout is the mm readout / 25.4 (mm ${JSON.stringify(mmN)}, in ${JSON.stringify(inN)})`
  );
  await page.selectOption("#vc-unit", "mm");

  // Leaving the model must clear it — stale coordinates beside a pointer that is
  // no longer there read as a live measurement of nothing.
  await page.mouse.move(box.x + box.width / 2, box.y - 40);
  await sleep(250);
  assert((await cursor()) === null, "leaving the viewport clears the readout");
});

test("doc chip: hidden until fed, then renders name/format/dirty inside the menubar", async (page) => {
  await populate(page);
  const rects = () =>
    page.evaluate(() => {
      const box = (id) => {
        const b = document.getElementById(id)?.getBoundingClientRect();
        return b ? { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height } : null;
      };
      return {
        chip: box("doc-chip"),
        menubar: box("menubar"),
        fileMenu: box("file-menu"),
        body: document.body.getBoundingClientRect().width,
        chipRendered: document.getElementById("doc-chip")?.offsetParent !== null,
        dotRendered: document.getElementById("doc-chip-dirty")?.offsetParent !== null,
        badgeRendered: document.getElementById("doc-chip-format")?.offsetParent !== null,
        name: document.getElementById("doc-chip-name")?.textContent ?? null,
        format: document.getElementById("doc-chip-format")?.textContent ?? null,
        title: document.getElementById("doc-chip")?.title ?? null,
        badgeTransform: getComputedStyle(document.getElementById("doc-chip-format")).textTransform,
      };
    });

  const before = await rects();
  assert(before.chipRendered === false, "the chip is genuinely not rendered before any documentInfo arrives");

  await post(page, { type: "documentInfo", name: "bracket.step", path: "/tmp/parts/bracket.step", format: "step", dirty: true });
  await sleep(80);
  const shown = await rects();
  assert(shown.chipRendered === true, "the chip renders once documentInfo arrives");
  assert(shown.name === "bracket.step", `it shows the file name (got ${JSON.stringify(shown.name)})`);
  assert(shown.format === "step" && shown.badgeTransform === "uppercase", "the format badge carries the code and displays uppercase");
  assert(shown.title === "/tmp/parts/bracket.step", "hovering the chip reveals the full path");
  assert(shown.dotRendered === true, "the unsaved-edits dot renders when dirty");

  assert(
    shown.chip.top >= shown.menubar.top && shown.chip.bottom <= shown.menubar.bottom,
    `the chip sits inside the menubar (chip ${shown.chip.top.toFixed(1)}–${shown.chip.bottom.toFixed(1)}, menubar ${shown.menubar.top.toFixed(1)}–${shown.menubar.bottom.toFixed(1)})`
  );
  // Compare to the MEASURED baseline, not a hardcoded 34: the bar is `height: 34px`
  // plus a 1px border, so it is 35px outer, and a first version of this
  // assertion that assumed 34 failed on the untouched layout. What matters is
  // that the chip does not change it — #toolbar's `top: 42px` and every fixed
  // screenshot clip are derived from this height.
  assert(
    Math.abs(shown.menubar.height - before.menubar.height) < 0.5,
    `the chip did not grow the menubar (${before.menubar.height} -> ${shown.menubar.height})`
  );
  assert(
    Math.abs(shown.fileMenu.left - before.fileMenu.left) < 0.5,
    `the File menu did not move when the chip appeared (${before.fileMenu.left} -> ${shown.fileMenu.left})`
  );

  await post(page, { type: "documentInfo", name: "bracket.step", path: "/tmp/parts/bracket.step", format: "step", dirty: false });
  await sleep(80);
  assert((await rects()).dotRendered === false, "the dot is genuinely not rendered once the document is clean");

  await post(page, { type: "documentInfo", name: "mystery.xyz", path: "/tmp/mystery.xyz", format: null, dirty: false });
  await sleep(80);
  const unrouted = await rects();
  assert(unrouted.badgeRendered === false, "a null format leaves no empty badge behind");
  assert(unrouted.name === "mystery.xyz", "an unrouted file still shows its name");

  // A file NAME is untrusted, document-derived text.
  const hostile = '<img src=x onerror="window.__chipPwned=1">';
  await post(page, { type: "documentInfo", name: hostile, path: "/tmp/x", format: "stl", dirty: false });
  await sleep(120);
  const inj = await page.evaluate(() => ({
    imgs: document.querySelectorAll("#doc-chip img").length,
    pwned: window.__chipPwned ?? null,
    text: document.getElementById("doc-chip-name")?.textContent,
  }));
  assert(inj.imgs === 0 && inj.pwned === null, "a filename containing markup is rendered as text, never parsed");
  assert(inj.text === hostile, "the raw string is preserved verbatim as text");

  // A very long name must ellipsize, not push the chip past half the bar.
  await post(page, { type: "documentInfo", name: "a-really-quite-long-assembly-file-name-".repeat(8) + ".step", path: "/x", format: "step", dirty: true });
  await sleep(80);
  const long = await rects();
  assert(
    long.chip.width <= long.body * 0.5 + 2,
    `a long name is capped at half the menubar (chip ${long.chip.width.toFixed(0)}px of ${long.body.toFixed(0)}px)`
  );
  assert(
    Math.abs(long.menubar.height - before.menubar.height) < 0.5,
    `a long name does not wrap the menubar taller (${before.menubar.height} -> ${long.menubar.height})`
  );
});

/**
 * The one-row dock and its "⋯" overflow popover.
 *
 * The restructure's whole safety argument is that every control KEPT ITS ID: the
 * four setup functions (view controls, appearance, clipping, planes) query
 * globally by id/class, so moving a node is invisible to them and renaming one
 * silently kills its control (`getElementById` returns null, the wiring is
 * skipped, and nothing throws). That is the first thing pinned here.
 */
const DOCK_MORE_CLIP = { x: 700, y: 400, width: 660, height: 500 }; // mirrors capture.mjs view-controls-more.png

test("dock: every control keeps its id — inline ones render, moved ones sit inside the closed popover", async (page) => {
  await populate(page);
  const MOVED = [
    "rot-up", "rot-left", "rot-right", "rot-down",
    "pan-up", "pan-left", "pan-right", "pan-down",
    "clip-from-face", "clip-from-points",
    "plane-save", "plane-add", "plane-mid-toggle",
    "plane-entry", "plane-entry-point", "plane-entry-normal", "plane-entry-ok",
    "plane-mid", "plane-mid-a", "plane-mid-b", "plane-mid-ok", "planes-list",
    "vc-background", "vc-opacity", "vc-grid-size",
    "vc-colorfield-group", "vc-colorfield-select", "vc-colorfield-legend",
    "vc-colorfield-gradient", "vc-colorfield-min", "vc-colorfield-max",
  ];
  const INLINE = [
    "vc-toggle", "display-mode-group", "clip-offset", "clip-toggle",
    "vc-ortho", "vc-unit", "view-fit", "view-reset", "zoom-in", "zoom-out", "vc-more",
  ];
  const state = await page.evaluate(
    ({ moved, inline }) => {
      const dd = document.getElementById("vc-more-dropdown");
      const probe = (id) => {
        const el = document.getElementById(id);
        return { exists: el !== null, inPopover: !!el && !!dd && dd.contains(el), rendered: !!el && el.offsetParent !== null };
      };
      return {
        moved: Object.fromEntries(moved.map((id) => [id, probe(id)])),
        inline: Object.fromEntries(inline.map((id) => [id, probe(id)])),
        // `#clip-custom` is `hidden` until a custom normal exists, so it is only checked for existence.
        clipCustom: probe("clip-custom"),
        popoverOpen: dd ? !dd.classList.contains("hidden") : null,
      };
    },
    { moved: MOVED, inline: INLINE }
  );
  assert(state.popoverOpen === false, "the popover starts closed");
  const missing = [...MOVED, ...INLINE].filter((id) => !(state.moved[id] ?? state.inline[id]).exists);
  assert(missing.length === 0, `no control lost its id (missing: ${JSON.stringify(missing)})`);
  assert(state.clipCustom.exists, "#clip-custom still exists (hidden until a custom normal is derived)");
  const notInside = MOVED.filter((id) => !state.moved[id].inPopover);
  assert(notInside.length === 0, `every moved control lives inside #vc-more-dropdown (not: ${JSON.stringify(notInside)})`);
  const leaked = MOVED.filter((id) => state.moved[id].rendered);
  assert(leaked.length === 0, `no moved control is rendered while the popover is closed (rendered: ${JSON.stringify(leaked)})`);
  const hidden = INLINE.filter((id) => !state.inline[id].rendered);
  assert(hidden.length === 0, `every inline control is rendered in the bar (hidden: ${JSON.stringify(hidden)})`);
});

test("dock: one compact row at a normal width; wraps rather than overflows when the editor is narrow", async (page) => {
  await populate(page);
  const measure = () =>
    page.evaluate(() => {
      const box = (id) => {
        const b = document.getElementById(id)?.getBoundingClientRect();
        return b ? { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height, width: b.width } : null;
      };
      const mid = (id) => {
        const b = box(id);
        return b ? (b.top + b.bottom) / 2 : null;
      };
      const INLINE = ["display-mode-group", "clip-toggle", "vc-ortho", "vc-unit", "view-fit", "zoom-in", "vc-more"];
      const dock = box("view-controls");
      // The dock now also holds the status row (counts / cursor), which is always
      // present, so "one row or wrapped" is a property of the CONTROLS row, not of
      // the whole dock's height.
      const rowEl = document.querySelector(".vc-dock-row")?.getBoundingClientRect();
      return {
        dock,
        row: rowEl ? { height: rowEl.height } : null,
        side: box("side"),
        centres: ["display-mode-group", "clip-toggle", "vc-ortho", "vc-unit", "view-fit", "vc-more"].map(mid),
        // Controls whose box pokes OUT of the dock's own box. A `nowrap` row keeps
        // the dock's rect capped while its contents spill past the edge, so the
        // dock's height/left alone cannot detect that — this is the check that can.
        overflowing: INLINE.filter((id) => {
          const b = box(id);
          return b && (b.right > dock.right + 1 || b.left < dock.left - 1);
        }),
      };
    });
  const wide = await measure();
  assert(wide.overflowing.length === 0, `no control pokes out of the dock at 1360px (${JSON.stringify(wide.overflowing)})`);
  // The old dock was ~330px tall (eight column groups). One controls row is ~30px;
  // two would be ~60, so 46 separates "one row" from "it wrapped" with room.
  assert(wide.row && wide.row.height < 46, `the controls row is one line at 1360px (height ${wide.row?.height.toFixed(0)}px)`);
  const spread = Math.max(...wide.centres) - Math.min(...wide.centres);
  assert(spread < 6, `the inline controls share a line (vertical centres span ${spread.toFixed(1)}px)`);

  await page.setViewportSize({ width: 820, height: 900 });
  await sleep(250);
  const narrow = await measure();
  assert(
    narrow.dock.left >= narrow.side.right - 1,
    `at 820px the bar still clears the sidebar (bar ${narrow.dock.left.toFixed(0)} vs sidebar ${narrow.side.right.toFixed(0)})`
  );
  assert(
    narrow.overflowing.length === 0,
    `at 820px no control pokes out of the dock — it wraps instead (overflowing: ${JSON.stringify(narrow.overflowing)})`
  );
  assert(
    narrow.row.height > wide.row.height + 10,
    `at 820px the row WRAPPED (${wide.row.height.toFixed(0)}px -> ${narrow.row.height.toFixed(0)}px) — the guarantee engaged rather than the bar overflowing`
  );
});

test("dock: the #status toast clears the dock at a normal width AND when the dock wraps", async (page) => {
  await populate(page);
  // An EMPTY toast collapses to a zero rect at (0,0), which trivially clears
  // anything — the first version of this test passed with "toast bottom 0". Give it
  // real text and assert it actually rendered before measuring.
  await post(page, { type: "status", text: "Exported to /tmp/some/long/path/file.step" });
  await sleep(150);
  const gap = () =>
    page.evaluate(() => {
      const st = document.getElementById("status").getBoundingClientRect();
      const dk = document.getElementById("view-controls").getBoundingClientRect();
      return { statusBottom: st.bottom, statusH: st.height, dockTop: dk.top, dockH: dk.height, overlapsX: st.left < dk.right && st.right > dk.left };
    });
  const wide = await gap();
  assert(wide.statusH > 10, `precondition: the toast actually rendered (height ${wide.statusH})`);
  assert(
    wide.statusBottom <= wide.dockTop,
    `at 1360px the toast sits above the dock (toast bottom ${wide.statusBottom.toFixed(0)}, dock top ${wide.dockTop.toFixed(0)})`
  );
  await page.setViewportSize({ width: 820, height: 900 });
  await sleep(250);
  const narrow = await gap();
  assert(narrow.dockH > wide.dockH + 10, `precondition: the dock wrapped at 820px (${wide.dockH.toFixed(0)} -> ${narrow.dockH.toFixed(0)}px)`);
  assert(
    narrow.statusBottom <= narrow.dockTop,
    `at 820px, with the dock wrapped, the toast still clears it (toast bottom ${narrow.statusBottom.toFixed(0)}, dock top ${narrow.dockTop.toFixed(0)})`
  );
});

test("dock: the overflow popover opens upward, clears the dock and the sidebar, and fits its screenshot clip", async (page) => {
  await populate(page);
  const rects = () =>
    page.evaluate(() => {
      const r = (id) => {
        const b = document.getElementById(id)?.getBoundingClientRect();
        return b ? { left: b.left, top: b.top, right: b.right, bottom: b.bottom, height: b.height } : null;
      };
      return { dd: r("vc-more-dropdown"), dock: r("view-controls"), side: r("side"), body: document.body.getBoundingClientRect().width };
    });
  const closed = await rects();
  await page.click("#vc-more");
  await sleep(150);
  const open = await rects();
  const fmt = (b) => (b ? `${b.left.toFixed(0)},${b.top.toFixed(0)}–${b.right.toFixed(0)},${b.bottom.toFixed(0)}` : "missing");

  assert(
    Math.abs(open.dock.height - closed.dock.height) < 0.5,
    `opening the popover does not resize the dock (${closed.dock.height} -> ${open.dock.height})`
  );
  assert(
    open.dd.bottom <= open.dock.top,
    `the popover clears the dock's top rim instead of overlapping it (popover ${fmt(open.dd)}, dock ${fmt(open.dock)})`
  );
  assert(
    open.dd.left >= open.side.right - 1 && open.dd.right <= open.body - 4,
    `the popover stays on the canvas at 1360px (popover ${fmt(open.dd)}, sidebar right ${open.side.right.toFixed(0)})`
  );
  const c = DOCK_MORE_CLIP;
  assert(
    open.dd.left >= c.x && open.dd.top >= c.y && open.dd.right <= c.x + c.width && open.dd.bottom <= c.y + c.height,
    `the popover fits view-controls-more.png's fixed clip {x:${c.x}, y:${c.y}, w:${c.width}, h:${c.height}} ` +
      `(measured ${fmt(open.dd)}) — update capture.mjs's clip if this is deliberate`
  );

  // Narrow editor: a popover wider than the room left of the "⋯" would run under the sidebar.
  await page.setViewportSize({ width: 820, height: 900 });
  await sleep(250);
  const narrow = await rects();
  assert(
    narrow.dd.left >= narrow.side.right - 1 && narrow.dd.right <= narrow.body - 4,
    `at 820px the popover still clears the sidebar and stays on screen (popover ${fmt(narrow.dd)}, sidebar right ${narrow.side.right.toFixed(0)}, body ${narrow.body.toFixed(0)})`
  );
});

test("keyboard: the dock overflow opens on click, arrows move focus inside it, Escape closes and refocuses the trigger", async (page) => {
  await populate(page);
  const state = () =>
    page.evaluate(() => ({
      expanded: document.getElementById("vc-more").getAttribute("aria-expanded"),
      inPanel: document.getElementById("vc-more-dropdown").contains(document.activeElement),
      activeId: document.activeElement?.id ?? "",
    }));
  await page.click("#vc-more");
  assert((await state()).expanded === "true", "clicking the trigger opens the popover (aria-expanded=true)");
  await page.keyboard.press("ArrowDown");
  assert((await state()).inPanel, "ArrowDown moves focus into the popover");
  // Every popover button is disabled, hidden or a real control — arrow nav skips the hidden ones.
  const focused = await page.evaluate(() => {
    const el = document.activeElement;
    return { rendered: el?.offsetParent !== null, disabled: el?.hasAttribute("disabled") ?? true };
  });
  assert(focused.rendered && !focused.disabled, "focus lands on a rendered, enabled control (hidden/disabled ones are skipped)");
  await page.keyboard.press("Escape");
  const after = await state();
  assert(after.expanded === "false", "Escape closes the popover");
  assert(after.activeId === "vc-more", `Escape returns focus to the trigger (got "${after.activeId}")`);
});

test("dock: collapsing the bar closes an open popover and keeps the toggle's aria-label truthful", async (page) => {
  await populate(page);
  const read = () =>
    page.evaluate(() => ({
      expanded: document.getElementById("vc-more").getAttribute("aria-expanded"),
      label: document.getElementById("vc-toggle").getAttribute("aria-label"),
      collapsed: document.getElementById("view-controls").classList.contains("collapsed"),
    }));
  await page.click("#vc-more");
  assert((await read()).expanded === "true", "the popover is open before collapsing");
  await page.click("#vc-toggle");
  const collapsed = await read();
  assert(collapsed.collapsed, "the bar collapsed");
  assert(collapsed.expanded === "false", "collapsing closed the popover — no stale aria-expanded left over a display:none subtree");
  assert(collapsed.label === "Show controls", `the toggle's aria-label follows its title (got "${collapsed.label}")`);
  await page.click("#vc-toggle");
  assert((await read()).label === "Hide controls", "and flips back when expanded");
});

test("dropdowns: dismissing a menu over the markup canvas draws no stroke", async (page) => {
  await populate(page);
  await page.click("#markup-menu");
  await page.click("#markup-toggle"); // markup mode on -> #markup-canvas takes pointer events
  await page.click("#markup-menu"); // reopen, so the next canvas click is a dismissal
  await sleep(150);

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);

  const drew = await page.evaluate(() => {
    const c = document.getElementById("markup-canvas");
    if (!c) return null;
    const ctx = c.getContext("2d");
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
    return false;
  });
  assert(drew === false, `the dismissing click drew no markup stroke (got ${JSON.stringify(drew)})`);
});

/**
 * Dominant rendered colours in the viewport, most-frequent first.
 *
 * Screenshots through Playwright's compositor rather than reading the WebGL
 * canvas back with `getImageData`: the renderer is created without
 * `preserveDrawingBuffer`, so a direct readback returns all-black. (Confirmed
 * the hard way while building this — a first attempt reported a uniform
 * `0,0,0` histogram for a scene that was plainly rendering.)
 */
async function dominantColors(page, topN = 6) {
  const box = await viewportBox(page);
  const shot = await shotWithoutToast(page, () =>
    page.screenshot({
      clip: { x: box.x + 8, y: box.y + 8, width: box.width - 16, height: box.height - 16 },
    })
  );
  return page.evaluate(
    async ({ b64, topN }) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      const hist = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
        hist.set(k, (hist.get(k) ?? 0) + 1);
      }
      return [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN);
    },
    { b64: shot.toString("base64"), topN }
  );
}

/** Swaps the body's theme class the way VS Code does (the page's own classes stay), and lets the observer run. */
async function setTheme(page, cls) {
  await page.evaluate((c) => {
    document.body.classList.remove("vscode-light", "vscode-dark", "vscode-high-contrast", "vscode-high-contrast-light");
    document.body.classList.add(...c.split(" "));
    document.body.setAttribute("data-vscode-theme-kind", c);
  }, cls);
  await sleep(400);
}

/**
 * L. Theme-reactive scene colours.
 *
 * The screenshot suite CANNOT cover this on its own: every visible face in the
 * fixture is Part-assigned, so the default face colour is never reached there
 * (verified by histogram — the model renders in Part swatch colours). That is
 * the "Part swatches win over the default" property working correctly, but it
 * makes the fixture blind to `--cad-face`. Hence the explicit checks below,
 * which drive the palette directly rather than through a Part-covered model.
 */
test("theme: the scene background follows the active theme class", async (page) => {
  await populate(page);
  await sleep(300);

  const dark = await dominantColors(page, 1);
  assert(dark[0][0] === "30,30,30", `dark theme renders the #1e1e1e background (got ${dark[0][0]})`);

  await setTheme(page, "vscode-light");
  const light = await dominantColors(page, 1);
  assert(
    light[0][0] === "243,243,243",
    `switching to vscode-light repaints the background to #f3f3f3 (got ${light[0][0]})`
  );

  await setTheme(page, "vscode-high-contrast");
  const hc = await dominantColors(page, 1);
  assert(hc[0][0] === "0,0,0", `high contrast renders a pure black background (got ${hc[0][0]})`);

  await setTheme(page, "vscode-dark");
  const back = await dominantColors(page, 1);
  assert(back[0][0] === "30,30,30", `switching back restores the dark background (got ${back[0][0]})`);
});

test("theme: changing the default face colour cannot repaint Part-assigned faces", async (page) => {
  // The invariant that matters: `setEntityColors` resolves a Part swatch in the
  // `map.faces.get(...) ?? default` branch, so a default-colour change is
  // structurally unable to reach a Part-assigned face. Every visible face in
  // this fixture IS Part-assigned, which makes the model a precise probe.
  //
  // Asserts on the rendered image rather than material colours because the
  // viewer is deliberately not exposed on `window` (production code should not
  // grow test-only surface). Note this asserts PIXELS are unchanged, which is
  // only meaningful while nothing else in the render changes — hence the
  // default-colour swap below rather than a full theme switch, which also
  // re-tints the lights and so legitimately shifts every shaded pixel.
  await populate(page);
  await sleep(300);
  const before = await dominantColors(page, 8);

  // An inline custom property on <body> outranks both `:root` and the theme
  // class rules, and re-stamping the class is what makes the MutationObserver
  // re-read the palette.
  await page.evaluate(() => document.body.style.setProperty("--cad-face", "#cc4444"));
  await setTheme(page, "vscode-dark");
  const afterFaceChange = await dominantColors(page, 8);

  assert(
    eq(before, afterFaceChange),
    "a wildly different --cad-face leaves the Part-covered render pixel-identical"
  );

  // Control: the same mechanism DOES repaint when it reaches something no Part
  // covers. Without this, the assertion above would also pass if the palette
  // were simply never read at all.
  await page.evaluate(() => document.body.style.setProperty("--cad-background", "#6a1e5e"));
  await setTheme(page, "vscode-dark");
  const afterBgChange = await dominantColors(page, 1);
  assert(
    afterBgChange[0][0] === "106,30,94",
    `the same path DOES repaint the unassigned background (got ${afterBgChange[0][0]})`
  );

  await page.evaluate(() => {
    document.body.style.removeProperty("--cad-face");
    document.body.style.removeProperty("--cad-background");
  });
  await setTheme(page, "vscode-dark");
});

test("ribbon: the selection label sits right under the bar", async (page) => {
  const gap = (upper) => page.evaluate((id) => {
    const card = document.getElementById("inspector-card");
    const hidden = card.classList.contains("hidden");
    card.classList.remove("hidden");
    const top = card.getBoundingClientRect().top;
    card.classList.toggle("hidden", hidden);
    return top - document.getElementById(id).getBoundingClientRect().bottom;
  }, upper);
  await openHarness(page, new URL(page.url()).origin, { ribbon: false });
  await populate(page);
  const besideToolbar = await gap("toolbar");
  assert(besideToolbar > 0 && besideToolbar < 60, `under the floating toolbar (gap ${besideToolbar}px)`);
  await openHarness(page, new URL(page.url()).origin);
  await populate(page);
  const besideRibbon = await gap("ribbon");
  assert(besideRibbon > 0 && besideRibbon < 60, `under the ribbon when it replaces the toolbar (gap ${besideRibbon}px)`);
});

test("theme: no control falls back to the browser's own colours", async (page) => {
  await populate(page);
  for (const theme of ["vscode-dark", "vscode-light", "vscode-high-contrast"]) {
    await setTheme(page, theme);
    const unstyled = await page.evaluate(() => {
      const selector = "button, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file])";
      const natural = new Map();
      const browserDefault = (el) => {
        const key = `${el.tagName}:${el.type}:${el.disabled}`;
        if (!natural.has(key)) {
          const probe = document.createElement(el.tagName);
          if (el.tagName === "INPUT") probe.type = el.type;
          probe.disabled = el.disabled;
          probe.style.all = "revert";
          document.body.append(probe);
          natural.set(key, getComputedStyle(probe).backgroundColor);
          probe.remove();
        }
        return natural.get(key);
      };
      const all = [...document.querySelectorAll(selector)];
      const bad = all.filter((el) => {
        const bg = getComputedStyle(el).backgroundColor;
        return bg !== "rgba(0, 0, 0, 0)" && bg === browserDefault(el);
      });
      return { count: all.length, bad: bad.map((el) => el.id || el.className || el.textContent.trim()).slice(0, 10) };
    });
    assert(unstyled.count > 200 && unstyled.bad.length === 0, `[${theme}] all ${unstyled.count} controls take their colours from the theme (browser defaults: ${unstyled.bad.join(", ") || "none"})`);
  }
});

test("theme: the default entity colour itself tracks the palette", async (page) => {
  // Drives the palette module directly — the one path the Part-covered fixture
  // cannot exercise. Asserts the CSS variable resolves per theme AND that the
  // module reads it, so a stylesheet/module mismatch is caught either way.
  const read = () =>
    page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--cad-face").trim());

  await setTheme(page, "vscode-dark");
  const dark = await read();
  await setTheme(page, "vscode-light");
  const light = await read();
  await setTheme(page, "vscode-high-contrast");
  const hc = await read();
  await setTheme(page, "vscode-dark");

  assert(dark === "#c0c4cc", `dark --cad-face equals the pre-theming constant (got ${dark})`);
  assert(light !== dark && light !== "", `light theme defines a different --cad-face (got ${light})`);
  assert(hc !== dark && hc !== "", `high contrast defines a different --cad-face (got ${hc})`);
});

/**
 * M. Explain the geometry under the cursor.
 *
 * The hover tooltip is pure webview and fully checkable here. The inspector
 * card's host round trip is faked by posting `entityFactsResult` directly —
 * the real `getEntityFacts` is covered against live OCCT in `npm run mcp:smoke`
 * via `inspect`, so what needs checking here is the RENDERING decision: only
 * the fields that apply to the classification.
 */
test("hover: moving over geometry shows the entity id and which ops mention it", async (page) => {
  await populate(page);
  await page.click("#select-menu");
  await page.click("#sel-toggle"); // picking is a separate enable switch from the mode buttons
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu"); // close, or its capture-phase dismissal eats the next canvas event
  await sleep(150);

  const box = await viewportBox(page);
  // Checks RENDERED visibility (offsetParent is null for a display:none
  // element), not `classList.contains("hidden")`. There is no global `.hidden`
  // rule in viewer.css — each consumer defines its own — so a class-only
  // assertion passes while the element is plainly visible on screen. That
  // exact bug shipped here once and was caught only by inspecting a screenshot.
  const tipText = async () =>
    page.evaluate(() => {
      const el = document.getElementById("hover-tip");
      return el && el.offsetParent !== null ? el.textContent : null;
    });

  assert((await tipText()) === null, "no tooltip before the pointer enters the model");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  const overModel = await tipText();
  assert(
    overModel !== null && /^(face|edge|point|solid)-\d+/.test(overModel),
    `hovering geometry shows its entity id (got ${JSON.stringify(overModel)})`
  );
  assert(
    overModel !== null && /mention/.test(overModel),
    `the tooltip states op MENTIONS, not "acts on" — ids are positional (got ${JSON.stringify(overModel)})`
  );

  // Leaving the canvas must retract it, or it strands over the UI.
  await page.mouse.move(box.x + box.width / 2, box.y - 40);
  await sleep(250);
  assert((await tipText()) === null, "leaving the viewport hides the tooltip");

  // The fixture's third op is `translate targets:["solid-0"]`, so Vol mode
  // exercises the branch that actually matters — and pins the numbering as
  // 1-based op POSITIONS, not 0-based indices.
  await page.click("#select-menu");
  await page.click('.sel-mode[data-mode="volume"]');
  await page.click("#select-menu");
  await sleep(150);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  const overSolid = await tipText();
  assert(
    overSolid === "solid-0\nmentioned by op 3",
    `a referenced entity lists the 1-based op positions mentioning it (got ${JSON.stringify(overSolid)})`
  );
});

test("hover tooltip: near the right edge it flips to the cursor's other side instead of overflowing the viewport", async (page) => {
  // Registry `explain-the-geometry-under-the-cursor`: the tooltip's content
  // is covered above; its PLACEMENT near a border was F5-only. The flip rule
  // (main.ts showHoverTip: `x + 14 + w > hostW` → place left of the cursor)
  // is geometry — decidable from the tip's own rect against its host.
  await populate(page);
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);
  const box = await viewportBox(page);
  const tipRect = () =>
    page.evaluate(() => {
      const el = document.getElementById("hover-tip");
      if (!el || el.offsetParent === null) return null;
      const host = el.parentElement;
      const r = el.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      return { left: r.left - hr.left, width: r.width, hostW: hr.width };
    });
  // showHoverTip reads lastHoverPointer, which the #app bubble listener
  // updates AFTER the canvas handler has already placed the tip from the
  // previous move — a single-step move therefore positions the tip from the
  // stale point. Move twice per target so the measured placement is the
  // target's own.
  const moveTo = async (x, y) => {
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.move(x, y);
    await sleep(120);
  };
  // Control: mid-model there is room to the right, so the tip sits right of
  // the cursor (left = x + 14), unflipped.
  const midX = box.x + box.width / 2;
  await moveTo(midX, box.y + box.height / 2);
  await sleep(150);
  const mid = await tipRect();
  assert(mid !== null, "precondition: the tooltip shows over the model");
  assert(mid !== null && mid.left > box.width / 2, `control: mid-model the tip sits right of the cursor (left ${mid?.left?.toFixed(0)})`);
  // Zoom in until the model reaches toward the right edge, then scan
  // rightwards along the mid-height row for the flipped placement: tip
  // entirely LEFT of the cursor, yet still inside the host.
  let flipped = null;
  for (let round = 0; round < 6 && !flipped; round++) {
    await moveTo(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -350);
    await sleep(250);
    for (let frac = 0.55; frac <= 0.98 && !flipped; frac += 0.03) {
      const x = box.x + box.width * frac;
      await moveTo(x, box.y + box.height / 2);
      const st = await tipRect();
      if (st && st.left + st.width < box.width * frac - 5) flipped = { ...st, frac };
    }
  }
  assert(flipped !== null, "hovering near the right edge over geometry flips the tip to the cursor's left");
  if (flipped) {
    assert(
      flipped.left + flipped.width <= flipped.hostW + 1,
      `the flipped tip stays inside the viewport (right edge ${(flipped.left + flipped.width).toFixed(0)} of ${flipped.hostW.toFixed(0)})`
    );
    // And the flip was necessary there: unflipped, the tip would have
    // overflowed the host by construction of the scan position.
    assert(
      flipped.frac * flipped.hostW + 14 + flipped.width > flipped.hostW,
      "control: at the scanned position an unflipped tip would have overflowed — the flip is what keeps it in"
    );
  }
});

test("hover: stepping under the cursor reaches the face behind and the next click picks it", async (page) => {
  await populate(page);
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);
  const box = await viewportBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const tip = () =>
    page.evaluate(() => {
      const el = document.getElementById("hover-tip");
      return el && el.offsetParent !== null ? (el.textContent ?? "").split("\n")[0] : null;
    });
  const status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");

  await page.mouse.move(cx - 3, cy);
  await page.mouse.move(cx, cy);
  await sleep(250);
  const front = await tip();
  const m = /^1 of (\d+) under the cursor/.exec(await status());
  assert(front !== null && m !== null && Number(m[1]) >= 2, `a solid's centre ray crosses at least two faces and says so (tip ${front}, status ${JSON.stringify(await status())})`);

  await page.keyboard.press("ArrowDown");
  await sleep(150);
  const behind = await tip();
  assert(behind !== null && behind !== front, `ArrowDown steps to a different face (${front} -> ${behind})`);
  assert(/^2 of \d+ under the cursor/.test(await status()), "the status counts 2 of n after one step");

  await page.keyboard.press("ArrowUp");
  await sleep(150);
  assert((await tip()) === front, "ArrowUp steps back to the front face");
  await page.keyboard.press("ArrowDown");
  await sleep(150);

  // The click at the same spot picks the stepped face, not the front one.
  await page.mouse.click(cx, cy);
  await sleep(250);
  await page.click("#parts-new");
  await sleep(250);
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#parts-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"))?.click();
  });
  await sleep(250);
  const picked = await page.evaluate(() => {
    const msg = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    const added = msg?.parts[msg.parts.length - 1];
    return added ? [...(added.surfaces ?? [])] : null;
  });
  assert(JSON.stringify(picked) === JSON.stringify([behind]), `the click picked the stepped face (got ${JSON.stringify(picked)}, wanted ${behind})`);
});

test("hover: the hovered face is tinted by whether a click would add it or remove it, and the tint clears on leave", async (page) => {
  await populate(page);
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);
  const box = await viewportBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // Sum of (red - blue) over the viewport: --cad-accent is blue (0x3b82f6), --cad-accent-fail
  // is red (0xe5484d), so the add tint lowers it and the remove tint raises it.
  const redness = async () => {
    await setPanelHidden(page, true);
    const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] - data[i + 2];
      return sum;
    }, shot);
  };
  const away = () => page.mouse.move(box.x + box.width / 2, box.y - 40);

  await away();
  await sleep(250);
  const base = await redness();
  await page.mouse.move(cx - 3, cy);
  await page.mouse.move(cx, cy);
  await sleep(300);
  const addTint = await redness();
  assert(addTint < base - 2000, `hovering an unselected face tints it toward the accent blue (base ${base}, hovered ${addTint})`);

  await page.mouse.click(cx, cy);
  await sleep(300);
  const removeTint = await redness();
  assert(removeTint > addTint + 2000, `once selected, hovering the same face tints it toward the fail red (add ${addTint}, remove ${removeTint})`);

  await away();
  await sleep(300);
  const selectedOnly = await redness();
  assert(selectedOnly < removeTint - 2000, `leaving the face clears the tint, leaving the plain selection look (hover ${removeTint}, left ${selectedOnly})`);
});

test("hover: the tooltip never intercepts a click meant for the geometry", async (page) => {
  // It tracks the cursor, so without pointer-events:none it would sit directly
  // under the pointer and swallow the very click it is describing.
  await populate(page);
  const pe = await page.evaluate(() => {
    const el = document.getElementById("hover-tip");
    return el ? getComputedStyle(el).pointerEvents : null;
  });
  assert(pe === "none", `#hover-tip is pointer-events:none (got ${pe})`);
});

test("parts: Rule ▸ plane stores a scene selector from the selected face's exact facts, and refuses a non-planar one", async (page) => {
  await populate(page);
  await sleep(200);
  await page.click("#parts-new");
  await sleep(150);
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  const pickedId = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "entityFactsRequest").at(-1)?.entityId ?? null
  );
  assert(typeof pickedId === "string", "a face is selected");

  const chooseRule = async (value) => {
    await page.evaluate(() => (window.__sent.length = 0));
    await page.hover(".part-row");
    await page.selectOption(".part-rule", value);
    await sleep(200);
  };
  const factsFor = (over) => ({
    entityId: pickedId, kind: "face", bbox: { min: [-50, -5, -5], max: [-50, 5, 5], diagonal: 100 },
    center: [-50, 0, 0], area: 100, length: null, normal: [-1, 0, 0], planeOrigin: [-50, 0, 0],
    surfaceType: "plane", surfaceParams: { kind: "plane", origin: [-50, 0, 0], normal: [-1, 0, 0] },
    curveType: null, ...over,
  });
  const replyToRuleRequests = async (facts) => {
    const ids = await page.evaluate(() =>
      window.__sent.filter((m) => m.type === "entityFactsRequest" && String(m.requestId).startsWith("rule-")).map((m) => m.requestId)
    );
    for (const requestId of ids) await post(page, { type: "entityFactsResult", requestId, facts });
    await sleep(300);
    return ids.length;
  };
  const lastParts = () =>
    page.evaluate(() => window.__sent.filter((m) => m.type === "partsChanged").at(-1)?.parts ?? null);

  // Non-planar: refused, nothing stored.
  await chooseRule("plane");
  assert((await replyToRuleRequests(factsFor({ normal: null, planeOrigin: null, surfaceType: "cylinder", surfaceParams: null }))) >= 1, "the rule asks the host for the selected face's facts");
  const refused = await lastParts();
  assert(refused === null || refused[0]?.selector === undefined, "a non-planar face stores no plane rule");

  // Planar: the plane leaf lands on the Part with the scene tag.
  await chooseRule("plane");
  await replyToRuleRequests(factsFor({}));
  const parts = await lastParts();
  const filter = parts?.[0]?.selector?.source?.filter;
  assert(parts?.[0]?.selectorOpKind === "scene" && parts[0].selector.source.kind === "scene", "the Part carries a scene selector");
  assert(filter?.kind === "plane" && filter.point[0] === -50, `the plane leaf is on x = -50 (got ${JSON.stringify(filter)})`);
  assert(parts[0].surfaces.includes(pickedId), "the selected face stays the cached membership");
});

test("parts: material picker stores only the density, offers the colour, and a hand-edited density clears the name", async (page) => {
  await populate(page);
  await sleep(200);
  await page.click("#parts-new");
  await sleep(150);
  await page.click("#parts-new");
  await sleep(150);
  const lastParts = () =>
    page.evaluate(() => window.__sent.filter((m) => m.type === "partsChanged").at(-1)?.parts ?? null);

  // Part 0 keeps its auto palette colour: picking Steel stores 7.85 and offers steel's colour.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.hover(".part-item:nth-last-child(2) .part-row");
  await page.selectOption(".part-item:nth-last-child(2) .part-material", "steel");
  await sleep(200);
  const picked = await lastParts();
  assert(picked?.at(-2)?.density === 7.85, `Steel stores density 7.85 (got ${picked?.at(-2)?.density})`);
  assert(picked.at(-2).color === "#8d939b", `the suggested colour is applied to a never-recoloured Part (got ${picked.at(-2).color})`);
  assert(picked.at(-2).material?.name === "steel" && picked.at(-2).material?.density === 7.85, "the saved Part records material intent snapshot");
  const shown = await page.evaluate(() => document.querySelector(".part-item:nth-last-child(2) .part-material").value);
  assert(shown === "steel", `the row shows the picked name (got ${shown})`);
  // BOM mass for a 1000 mm3 solid at the stored density is volume x 7.85 / 1000.
  assert(Math.abs((1000 / 1000) * picked.at(-2).density - 7.85) < 1e-12, "1000 mm3 at the stored density = 7.85 g");

  // Part 1 was recoloured by the user first: its colour must survive the pick.
  await page.evaluate(() => {
    const sw = document.querySelector(".part-item:last-child .part-swatch");
    sw.value = "#123456";
    sw.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await sleep(150);
  await page.hover(".part-item:last-child .part-row");
  await page.selectOption(".part-item:last-child .part-material", "copper");
  await sleep(200);
  const second = await lastParts();
  assert(second?.at(-1)?.density === 8.96, "Copper stores 8.96");
  assert(second.at(-1).color === "#123456", `a user-chosen colour is not overwritten (got ${second.at(-1).color})`);

  // Editing the density by hand clears the shown name.
  await page.hover(".part-item:nth-last-child(2) .part-row");
  await page.fill(".part-item:nth-last-child(2) .part-density", "7.5");
  await page.press(".part-item:nth-last-child(2) .part-density", "Enter");
  await sleep(200);
  const after = await page.evaluate(() => document.querySelector(".part-item:nth-last-child(2) .part-material").value);
  assert(after === "", `hand-editing the density clears the shown name (got "${after}")`);
  assert((await lastParts())?.at(-2)?.density === 7.5, "the hand-typed density is what is stored");
});

test("inspector card: selection requests facts, and the reply renders per classification", async (page) => {
  await populate(page);
  await sleep(200);

  // Rendered-visibility check, for the same reason as the tooltip's above.
  const cardShown = () =>
    page.evaluate(() => document.getElementById("inspector-card")?.offsetParent !== null);
  assert((await cardShown()) === false, "the inspector card is genuinely not rendered before any selection");

  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);

  // The request is a real host round trip, so it shows up on the harness's
  // recorded outbound-message list — which is also where its requestId lives.
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "entityFactsRequest").at(-1) ?? null
  );
  assert(req !== null, "clicking a face posts an entityFactsRequest");
  assert((await cardShown()) === true, "selecting a face renders the inspector card");

  // It lives top-right with the other selection-state chrome, so the property
  // worth pinning is that it CLEARS its neighbours: the toolbar above it, the
  // measurement readout row that shares the corner, and the sidebar. Nothing
  // else measured this — a card that overlapped the toolbar would pass every
  // other assertion in this test, because they all read text, not geometry.
  const rects = await page.evaluate(() => {
    const r = (id) => {
      const b = document.getElementById(id)?.getBoundingClientRect();
      return b ? { left: b.left, top: b.top, right: b.right, bottom: b.bottom } : null;
    };
    return { card: r("inspector-card"), toolbar: r("toolbar"), readout: r("measure-readout-row"), side: r("side") };
  });
  const fmt = (b) => (b ? `${b.left.toFixed(0)},${b.top.toFixed(0)}–${b.right.toFixed(0)},${b.bottom.toFixed(0)}` : "missing");
  assert(
    rects.card !== null && rects.toolbar !== null && rects.card.top >= rects.toolbar.bottom,
    `the inspector card sits below the toolbar (card ${fmt(rects.card)}, toolbar ${fmt(rects.toolbar)})`
  );
  assert(
    rects.card !== null && rects.side !== null && rects.card.left >= rects.side.right,
    `the inspector card does not cover the sidebar (card ${fmt(rects.card)}, sidebar ${fmt(rects.side)})`
  );
  // The readout row collapses to zero size until a measurement exists, so this is
  // satisfied by its top edge alone today — but it is the collision this
  // placement was chosen to avoid, and it starts guarding in earnest the moment
  // the row has content (its bottom edge is then ~26px below its top).
  assert(
    rects.readout === null || rects.readout.bottom <= rects.card.top,
    `the inspector card clears the measurement readout row (card ${fmt(rects.card)}, readout ${fmt(rects.readout)})`
  );
  assert(
    req !== null && typeof req.requestId === "string" && /^(face|solid)-\d+$/.test(req.entityId),
    `the request carries a requestId and the picked entity id (got ${JSON.stringify(req)})`
  );

  const cardKeys = () =>
    page.evaluate(() => [...document.querySelectorAll("#inspector-card .insp-key")].map((e) => e.textContent));
  const cardTitle = () =>
    page.evaluate(() => document.querySelector("#inspector-card .insp-title span")?.textContent ?? null);

  const reply = (facts, requestId) =>
    page.evaluate(
      ({ f, id }) => window.postMessage({ type: "entityFactsResult", requestId: id, facts: f }, "*"),
      { f: facts, id: requestId }
    );

  const planar = {
    entityId: req.entityId, kind: "face",
    bbox: { min: [0, 0, 0], max: [1, 1, 0], diagonal: Math.SQRT2 },
    center: [0.5, 0.5, 0], area: 1, length: null,
    normal: [0, 0, 1], planeOrigin: [0, 0, 0], surfaceType: "plane",
    surfaceParams: { kind: "plane", origin: [0, 0, 0], normal: [0, 0, 1] }, curveType: null,
  };
  await reply(planar, req.requestId);
  await sleep(120);
  assert((await cardTitle()) === "Planar face", `a plane renders as "Planar face" (got ${await cardTitle()})`);
  assert((await cardKeys()).includes("Normal"), "a planar face shows its Normal row");

  // The pill: one line up front — id · descriptor · the one measure — with the
  // fact rows behind a disclosure. The rows are built either way (the assertions
  // around this block read them while collapsed), so what changes is what shows.
  {
    const pill = () =>
      page.evaluate(() => ({
        text: document.querySelector("#inspector-card .insp-summary")?.textContent?.trim() ?? null,
        detailsShown: document.querySelector("#inspector-card .insp-details")?.offsetParent !== null,
        expanded: document.querySelector("#inspector-card .insp-toggle")?.getAttribute("aria-expanded") ?? null,
      }));
    const p0 = await pill();
    assert(
      p0.text !== null && p0.text.includes(req.entityId) && p0.text.includes("planar") && p0.text.includes("1.00 mm²"),
      `the pill's summary line names the entity, its class and its area (got ${JSON.stringify(p0.text)})`
    );
    assert(p0.detailsShown === false && p0.expanded === "false", "the fact rows are collapsed behind the pill's disclosure by default");
    await page.click("#inspector-card .insp-toggle");
    const p1 = await pill();
    assert(p1.detailsShown === true && p1.expanded === "true", "the disclosure reveals the fact rows");
    await page.click("#inspector-card .insp-toggle");
    assert((await pill()).detailsShown === false, "and hides them again");
  }

  // A cylinder has no single normal — EntityFacts returns null and the row must
  // be ABSENT, not blank. This is the whole point of the card.
  await reply({ ...planar, surfaceType: "cylinder", normal: null, planeOrigin: null }, req.requestId);
  await sleep(120);
  assert((await cardTitle()) === "Cylindrical face", `a cylinder renders as "Cylindrical face" (got ${await cardTitle()})`);
  assert(!(await cardKeys()).includes("Normal"), "a curved face shows NO Normal row");

  // The analytic parameters behind the classification. Before the "analytic
  // surface parameters on inspect" feature, the card could say "Cylindrical face" and nothing more — the
  // radius and axis were computed in the same OCCT call and thrown away.
  await reply(
    {
      ...planar,
      surfaceType: "cylinder",
      normal: null,
      planeOrigin: null,
      surfaceParams: { kind: "cylinder", radius: 3, axisLocation: [1, 2, 3], axisDirection: [0, 0, 1] },
    },
    req.requestId
  );
  await sleep(120);
  {
    const k = await cardKeys();
    assert(k.includes("Radius"), "a cylindrical face shows its Radius row");
    assert(k.includes("Axis"), "a cylindrical face shows its Axis row");
    assert(!k.includes("Normal"), "the parameters do not resurrect a Normal row for a curved face");
  }

  // Stale replies must be dropped, or a slow answer for a previous selection
  // would overwrite the current one.
  await reply({ ...planar, surfaceType: "torus" }, "a-stale-request-id");
  await sleep(120);
  assert(
    (await cardTitle()) === "Cylindrical face",
    `a reply with a stale requestId is ignored (got ${await cardTitle()})`
  );
});

/**
 * O. Pin-as-query row (selector-synthesis interactive half).
 *
 * The kernel half (`synthesizeSelector`) is covered against live OCCT in
 * `npm run mcp:smoke`; what needs checking here is the panel↔host wiring over
 * the real bundle: the row renders with the buckets the `geometry` message
 * carried, Synthesize posts a well-formed `selectorSynthesizeRequest`, the
 * faked reply stages, and Apply attaches `targetQueries` to the pushed op.
 * Buckets are injected by re-posting the harness's own captured geometry —
 * the shared fixture's ops are rigid transforms that record no buckets, so
 * without injection the picker would be legitimately empty.
 */
test("pin as query: synthesize stages a query and Apply attaches it", async (page) => {
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  assert(
    await page.evaluate(() => window.__lastGeometry !== null),
    "captured the harness geometry payload for bucket injection"
  );
  await page.evaluate(() =>
    window.postMessage(
      {
        ...window.__lastGeometry,
        opBuckets: [{ op: 0, kind: "extrude", roles: { endCap: ["face-1"], side: ["face-2", "face-3"] } }],
      },
      "*"
    )
  );
  await sleep(250);

  // Open the Extrude form (DOM click — the EDIT tab need not be active).
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".op-btn")].find(
      (b) => b.querySelector(".op-name")?.textContent === "Extrude"
    );
    btn?.click();
  });
  await sleep(200);
  assert(
    await page.evaluate(() => document.querySelector("#edits-params .compose-query-row") !== null),
    "the Extrude form renders the pin-as-query row"
  );
  const bucketOptions = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params select[data-name="queryBucket"] option')].map((o) => o.textContent)
  );
  assert(
    bucketOptions.some((t) => /op 0.*extrude/.test(t ?? "")),
    `the bucket picker lists the injected bucket (got ${JSON.stringify(bucketOptions)})`
  );

  // Pick exactly one face, then synthesize.
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  await page.evaluate(() => {
    document.querySelector("#edits-params .compose-query-row button")?.click();
  });
  await sleep(200);
  const req = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "selectorSynthesizeRequest").at(-1) ?? null
  );
  assert(req !== null, "Synthesize posts a selectorSynthesizeRequest");
  assert(
    req !== null &&
      typeof req.requestId === "string" &&
      typeof req.op === "number" &&
      typeof req.role === "string" &&
      Array.isArray(req.entityIds) &&
      req.entityIds.length === 1 &&
      /^face-\d+$/.test(req.entityIds[0]),
    `the request carries op/role and exactly one picked face id (got ${JSON.stringify(req)})`
  );

  // A stale reply must stage nothing.
  await page.evaluate(() =>
    window.postMessage({ type: "selectorSynthesizeResult", requestId: "stale-id", results: [] }, "*")
  );
  await sleep(150);
  const staleText = await page.evaluate(
    () => document.querySelector('#edits-params [data-name="queryResult"]')?.textContent ?? null
  );
  assert(
    staleText !== null && !/Pinned/.test(staleText),
    `a stale reply stages nothing (got ${JSON.stringify(staleText)})`
  );

  // The real reply stages; Apply attaches.
  const query = { version: 1, source: { kind: "bucket", op: 0, role: "endCap" } };
  await page.evaluate(
    ({ id, q, eid }) =>
      window.postMessage(
        {
          type: "selectorSynthesizeResult",
          requestId: id,
          results: [{ entityId: eid, query: q, kind: "extrude" }],
        },
        "*"
      ),
    { id: req.requestId, q: query, eid: req.entityIds[0] }
  );
  await sleep(200);
  const stagedText = await page.evaluate(
    () => document.querySelector('#edits-params [data-name="queryResult"]')?.textContent ?? null
  );
  assert(
    stagedText !== null && new RegExp(`Pinned ${req.entityIds[0]}`).test(stagedText),
    `the reply stages a summary naming the face (got ${JSON.stringify(stagedText)})`
  );

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("#edits-params .compose-apply")].find(
      (b) => b.textContent === "Apply"
    );
    btn?.click();
  });
  await sleep(300);
  const applyBtns = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params .compose-apply")].map((b) => b.textContent)
  );
  assert(
    applyBtns.includes("Apply"),
    `the extrude form still offers its Apply button at click time (got ${JSON.stringify(applyBtns)})`
  );
  const pushed = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "editsChanged").at(-1) ?? null
  );
  const lastOp = pushed?.ops?.at(-1);
  assert(
    lastOp?.op === "extrude" &&
      lastOp?.targetQueries?.profile !== undefined &&
      lastOp?.targetQueryKinds?.profile === "extrude",
    `Apply attaches targetQueries/targetQueryKinds to the pushed extrude (got ${JSON.stringify(lastOp?.targetQueries)})`
  );
});

/**
 * Drill composer + Regions row — the pick/drill item's panel surface. Guards
 * the dead-surface class (a catalog button whose form never renders, or an
 * Apply that crashes on an empty selection instead of refusing it).
 */
test("drill form renders with regions row; extrude form carries one too", async (page) => {
  await populate(page);
  const openForm = async (name) => {
    await page.evaluate((n) => {
      const btn = [...document.querySelectorAll(".op-btn")].find(
        (b) => b.querySelector(".op-name")?.textContent === n
      );
      btn?.click();
    }, name);
    await sleep(200);
  };
  const paramNames = () =>
    page.evaluate(() => [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name));

  await openForm("Drill");
  const drillNames = await paramNames();
  for (const f of ["dir", "length", "pick"]) {
    assert(drillNames.includes(f), `the Drill form has a ${f} field (got ${JSON.stringify(drillNames)})`);
  }
  const drillApply = await page.evaluate(
    () => [...document.querySelectorAll("#edits-params .compose-apply")].map((b) => b.textContent)
  );
  assert(drillApply.includes("Apply"), "the Drill form offers its Apply button");

  // Apply with nothing selected must refuse gracefully — an explanatory
  // status (not a silent no-op), no editsChanged, no crash (an uncaught
  // throw would fail the run via pageerror).
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")]
      .find((b) => b.textContent === "Apply")
      ?.click();
  });
  await sleep(300);
  const drillStatus = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(
    /volumes.*Vol mode/i.test(drillStatus),
    `drill Apply with no selection explains itself (got ${JSON.stringify(drillStatus)})`
  );
  const sentAfter = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  assert(sentAfter === 0, "drill Apply with no selection posts no editsChanged");

  await openForm("Extrude");
  const extrudeNames = await paramNames();
  assert(extrudeNames.includes("pick"), `the Extrude form carries the Regions row (got ${JSON.stringify(extrudeNames)})`);
});

test("loft form: takeoff fields validate range before selection, then post through Apply", async (page) => {
  await populate(page);
  const openForm = async (name) => {
    await page.evaluate((n) => {
      const btn = [...document.querySelectorAll(".op-btn")].find(
        (b) => b.querySelector(".op-name")?.textContent === n
      );
      btn?.click();
    }, name);
    await sleep(200);
  };
  const clickApply = () =>
    page.evaluate(() => {
      [...document.querySelectorAll("#edits-params .compose-apply")]
        .find((b) => b.textContent === "Apply")
        ?.click();
    });
  const status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  const editsPosted = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);

  await openForm("Loft");
  const names = await page.evaluate(() => [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name));
  assert(names.includes("takeoffStart") && names.includes("takeoffEnd"), `the Loft form carries both takeoff fields (got ${JSON.stringify(names)})`);

  await page.fill('#edits-params input[data-name="takeoffStart"]', "120");
  await page.evaluate(() => (window.__sent.length = 0));
  await clickApply();
  await sleep(300);
  assert(/takeoff.*between 0 and 90/i.test(await status()), `an out-of-range takeoff refuses by name (got ${JSON.stringify(await status())})`);
  assert((await editsPosted()) === 0, "the refused Apply posts no editsChanged");

  await page.fill('#edits-params input[data-name="takeoffStart"]', "85");
  await clickApply();
  await sleep(300);
  assert(/Select 2\+ profile faces/.test(await status()), `a valid takeoff passes validation and reaches the selection check (got ${JSON.stringify(await status())})`);
});

test("thin wall: Extrude Wall/Outward fields post thin/thinOuter, and Wall 0 omits both", async (page) => {
  await populate(page);
  const status0 = await runModeFilter(page, "surface", "largestN", "1");
  assert(/matched 1 of \d+/.test(status0), `precondition: one face is selected (got ${JSON.stringify(status0)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Extrude")?.click();
  });
  await sleep(250);
  const fields = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name)
  );
  assert(fields.includes("thin") && fields.includes("thinOuter"), `the Extrude form carries Wall and Outward fields (got ${JSON.stringify(fields)})`);
  const apply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));

  await page.fill('#edits-params input[data-name="thin"]', "2");
  await page.fill('#edits-params input[data-name="thinOuter"]', "0.5");
  await page.evaluate(() => (window.__sent.length = 0));
  await apply();
  await sleep(300);
  let op = await lastOp();
  assert(op?.op === "extrude" && op.thin === 2 && op.thinOuter === 0.5, `Wall 2 / Outward 0.5 post thin/thinOuter (got ${JSON.stringify(op)})`);

  await page.fill('#edits-params input[data-name="thin"]', "0");
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.op === "extrude" && !("thin" in op) && !("thinOuter" in op), `Wall 0 posts a filled extrude with no thin fields, even with Outward set (got ${JSON.stringify(op)})`);
});

test("loft guide rail: Set rail captures the selected edge and Apply posts it as guides", async (page) => {
  await populate(page);
  const lineStatus = await runModeFilter(page, "line", "longestN", "1");
  assert(/matched 1 of \d+/.test(lineStatus), `precondition: one edge is selected (got ${JSON.stringify(lineStatus)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Loft")?.click();
  });
  await sleep(250);
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params button")].find((b) => b.textContent === "Set rail")?.click();
  });
  await sleep(200);
  const railText = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params span")].map((s) => s.textContent ?? "").find((t) => t.startsWith("rail:")) ?? ""
  );
  const railId = /^rail: (edge-\d+)$/.exec(railText)?.[1];
  assert(!!railId, `Set rail captures the selected edge (got ${JSON.stringify(railText)})`);

  const surfStatus = await runModeFilter(page, "surface", "largestN", "2");
  assert(/matched 2 of \d+/.test(surfStatus), `precondition: two profile faces are selected (got ${JSON.stringify(surfStatus)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "loft" && Array.isArray(op.guides) && op.guides.length === 1 && op.guides[0] === railId, `Apply posts the captured rail as guides (got ${JSON.stringify(op)})`);
  assert(Array.isArray(op?.profiles) && op.profiles.length === 2, `Apply posts both selected profiles (got ${JSON.stringify(op?.profiles)})`);
});

test("wrap composer: Target/Axis/Radius/Half-angle/Thick/Variant fields post a wrap op", async (page) => {
  await populate(page);
  const status0 = await runModeFilter(page, "surface", "largestN", "1");
  assert(/matched 1 of \d+/.test(status0), `precondition: one sketch face is selected (got ${JSON.stringify(status0)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Wrap")?.click();
  });
  await sleep(250);
  const fields = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name)
  );
  for (const f of ["target", "axisPoint", "axisDir", "radius", "halfAngleDeg", "thickness", "variant"]) {
    assert(fields.includes(f), `the Wrap form has a ${f} field (got ${JSON.stringify(fields)})`);
  }
  await page.selectOption('#edits-params select[data-name="target"]', "cone");
  await page.fill('#edits-params input[data-name="radius"]', "7");
  await page.fill('#edits-params input[data-name="halfAngleDeg"]', "30");
  await page.fill('#edits-params input[data-name="thickness"]', "3");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "wrap" && op.target === "cone" && op.radius === 7 && op.halfAngleDeg === 30 && op.thickness === 3 && op.variant === "standalone",
    `the composer fields post verbatim (got ${JSON.stringify(op)})`);
  assert(JSON.stringify(op?.axisDir) === JSON.stringify([0, 0, 1]), `the default axis posts (got ${JSON.stringify(op?.axisDir)})`);
});

test("open profile: Set path and Add section captures post edge operands", async (page) => {
  await populate(page);
  const openForm = async (name) => {
    await page.evaluate((n) => {
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click();
    }, name);
    await sleep(250);
  };
  const clickNamedButton = (text) => page.evaluate((t) => {
    [...document.querySelectorAll("#edits-params button")].find((b) => b.textContent === t)?.click();
  }, text);
  const statusSpan = (prefix) => page.evaluate((p) =>
    [...document.querySelectorAll("#edits-params span")].map((s) => s.textContent ?? "").find((t) => t.startsWith(p)) ?? "", prefix);
  const clickApply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));

  // Sweep half: capture one edge as the path, then pick the profile edges.
  let st = await runModeFilter(page, "line", "longestN", "1");
  assert(/matched 1 of \d+/.test(st), `precondition: one path edge is selected (got ${JSON.stringify(st)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await openForm("Sweep");
  await clickNamedButton("Set path");
  await sleep(200);
  const pathId = /^path: (edge-\d+)$/.exec(await statusSpan("path:"))?.[1];
  assert(!!pathId, `Set path captures the selected edge (got ${JSON.stringify(await statusSpan("path:"))})`);

  st = await runModeFilter(page, "line", "longestN", "2");
  assert(/matched 2 of \d+/.test(st), `precondition: two profile edges are selected (got ${JSON.stringify(st)})`);
  await page.fill('#edits-params input[data-name="thin"]', "1");
  await page.evaluate(() => (window.__sent.length = 0));
  await clickApply();
  await sleep(300);
  let op = await lastOp();
  assert(op?.op === "sweep" && op.path === pathId, `the captured edge posts as the sweep path (got ${JSON.stringify(op)})`);
  assert(Array.isArray(op?.profileEdges) && op.profileEdges.length === 1 && op.profileEdges[0] !== pathId && op.thin === 1,
    `the remaining picked edge posts as the open profile with its wall (got ${JSON.stringify(op)})`);

  // Loft half: capture two edge sections one at a time (Apply above reset the captures).
  await page.click("#select-menu"); // dismiss: the profile filter left it open, and runModeFilter assumes it closed
  await sleep(150);
  await openForm("Loft");
  st = await runModeFilter(page, "line", "longestN", "1");
  assert((await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "selectionChanged")?.counts?.line ?? 0)) === 1, `precondition: first section edge selected (status ${JSON.stringify(st)})`);
  await page.click("#select-menu"); // dismiss before the next filter
  await sleep(150);
  await clickNamedButton("Add section");
  await sleep(200);
  assert((await statusSpan("sections:")) === "sections: 1", `the first Add section captures one section (got ${JSON.stringify(await statusSpan("sections:"))})`);
  st = await runModeFilter(page, "line", "shortestN", "1");
  assert((await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "selectionChanged")?.counts?.line ?? 0)) === 1, `precondition: second section edge selected (status ${JSON.stringify(st)})`);
  await clickNamedButton("Add section");
  await sleep(200);
  assert((await statusSpan("sections:")) === "sections: 2", `the second Add section captures a second section (got ${JSON.stringify(await statusSpan("sections:"))})`);
  await page.fill('#edits-params input[data-name="thin"]', "1");
  await page.evaluate(() => (window.__sent.length = 0));
  await clickApply();
  await sleep(300);
  op = await lastOp();
  assert(op?.op === "loft" && !("profiles" in op) && op.thin === 1, `edge sections post as profileEdgeSets, not face profiles (got ${JSON.stringify(op)})`);
  assert(Array.isArray(op?.profileEdgeSets) && op.profileEdgeSets.length === 2 && op.profileEdgeSets.every((s) => Array.isArray(s) && s.length === 1),
    `both captured sections post, one edge each (got ${JSON.stringify(op?.profileEdgeSets)})`);
  assert(op.profileEdgeSets[0][0] !== op.profileEdgeSets[1][0], `the two sections are the two different picks (got ${JSON.stringify(op.profileEdgeSets)})`);
});

test("drill composer: typed Dir/Length and Regions pick post on the drill op; a bad pick refuses", async (page) => {
  await populate(page);
  let st = await runModeFilter(page, "volume", "smallestN", "1");
  assert(/matched 1 of \d+/.test(st), `precondition: one volume is selected (got ${JSON.stringify(st)})`);
  await page.click("#select-menu"); // dismiss: the next filter assumes the menu closed
  await sleep(150);
  // Additive face pick: a REPLACE here would drop the volume (the drill needs both).
  await page.click("#select-menu");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.selectOption("#filter-pred", "largestN");
  await page.fill("#filter-arg", "1");
  await page.click("#filter-add");
  await sleep(250);
  const counts = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "selectionChanged")?.counts ?? null);
  assert(counts?.volume === 1 && counts?.surface === 1, `precondition: volume and face both selected (got ${JSON.stringify(counts)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Drill")?.click();
  });
  await sleep(250);
  const clickApply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  const status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");

  // A malformed Regions value refuses by name and posts nothing.
  await page.fill('#edits-params input[data-name="pick"]', "1,x");
  await page.evaluate(() => (window.__sent.length = 0));
  await clickApply();
  await sleep(300);
  assert(/Regions must be/.test(await status()), `a malformed Regions value refuses by name (got ${JSON.stringify(await status())})`);
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length)) === 0, "the refused Apply posts no editsChanged");

  // Dir = +X (typed into the vec field), Length 25, Regions "0".
  const dirInputs = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params input[data-name="dir"]')].map((i) => i.value));
  assert(dirInputs.length === 3, `the Dir vec field renders three inputs (got ${JSON.stringify(dirInputs)})`);
  await page.fill('#edits-params input[data-name="dir"] >> nth=0', "1");
  await page.fill('#edits-params input[data-name="dir"] >> nth=1', "0");
  await page.fill('#edits-params input[data-name="dir"] >> nth=2', "0");
  await page.fill('#edits-params input[data-name="length"]', "25");
  await page.fill('#edits-params input[data-name="pick"]', "0");
  await clickApply();
  await sleep(300);
  const op = await lastOp();
  assert(op?.op === "drill" && typeof op.profile === "string" && /^face-\d+$/.test(op.profile), `the drill adopts the picked face as profile (got ${JSON.stringify(op)})`);
  assert(Array.isArray(op?.targets) && op.targets.length === 1 && /^solid-\d+$/.test(op.targets[0]), `the picked volume is the drill target (got ${JSON.stringify(op?.targets)})`);
  assert(JSON.stringify(op?.dir) === JSON.stringify([1, 0, 0]) && op.length === 25, `typed Dir/Length post verbatim (got dir=${JSON.stringify(op?.dir)} length=${op?.length})`);
  assert(JSON.stringify(op?.pick) === JSON.stringify([0]), `Regions "0" posts pick [0] (got ${JSON.stringify(op?.pick)})`);
});

test("import SVG downstream: paths become placed sketch polyline ops (Y-flip applied)", async (page) => {
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => window.postMessage({
    type: "importSvgResult",
    text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><path d="M0 0 L30 0 L0 10 Z"/></svg>',
  }, "*"));
  await sleep(400);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "addPolyline" && op.closed === true, `the imported triangle posts one closed polyline (got ${JSON.stringify(op)})`);
  const pts = op?.points ?? [];
  assert(Array.isArray(pts) && pts.length >= 3 && pts.every((p) => Array.isArray(p) && p.every(Number.isFinite)), `every placed point is finite (got ${JSON.stringify(pts)})`);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  assert(Math.max(...xs) === 30 && Math.min(...ys) === -10,
    `placement is unscaled with Y flipped (xMax=${Math.max(...xs)}, yMin=${Math.min(...ys)})`);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Imported 1 path/.test(status), `the import confirms in the status line (got ${JSON.stringify(status)})`);
});

test("import SVG full flow: transformed text-derived O builds a surface and extrudes from its edges", async (page) => {
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));
  // A text-derived "O" (outer boundary + counter) inside a transformed group —
  // the shape the shipped ancestor-transform composition and multi-loop
  // Build Surface exist for.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><g transform="translate(10,10) scale(2)"><path d="M -4,-4 L 4,-4 L 4,4 L -4,4 Z M -2,-2 L -2,2 L 2,2 L 2,-2 Z"/></g></svg>';
  await page.evaluate((text) => window.postMessage({ type: "importSvgResult", text }, "*"), svg);
  await sleep(400);
  const imported = (await sentOf(page, "editsChanged")).pop();
  const importedOps = (imported?.ops ?? []).slice(-2);
  assert(
    importedOps.length === 2 && importedOps.every((o) => o.op === "addPolyline" && o.closed === true),
    `the transformed O imports as two closed polyline ops (got ${JSON.stringify(imported?.ops?.map((o) => o.op))})`
  );
  const outer = importedOps[0]?.points ?? [];
  const inner = importedOps[1]?.points ?? [];
  const bounds = (pts) => ({
    minX: Math.min(...pts.map((p) => p[0])), maxX: Math.max(...pts.map((p) => p[0])),
    minY: Math.min(...pts.map((p) => p[1])), maxY: Math.max(...pts.map((p) => p[1])),
  });
  const ob = bounds(outer), ib = bounds(inner);
  assert(ob.minX === 2 && ob.maxX === 18 && ob.minY === -18 && ob.maxY === -2 && ib.minX === 6 && ib.maxX === 14 && ib.minY === -14 && ib.maxY === -6,
    `ancestor translate+scale and Y-flip land both loops correctly (outer ${JSON.stringify(ob)}, inner ${JSON.stringify(ib)})`);

  const b64f = (arr) => Buffer.from(new Float32Array(arr).buffer).toString("base64");
  const b64u = (arr) => {
    const a = new Uint32Array(arr);
    return Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
  };
  const seg = (i, x0, y0, x1, y1) => ({
    positions: b64f([x0, y0, 0, x1, y1, 0]),
    edgeId: `edge-${i}`,
    smooth: false,
    detail: false,
  });
  // The host replay of the two closed polylines: 8 sketch edges (outer 4 + inner 4).
  const loops = [
    [2, -2, 18, -2], [18, -2, 18, -18], [18, -18, 2, -18], [2, -18, 2, -2],
    [6, -6, 14, -6], [14, -6, 14, -14], [14, -14, 6, -14], [6, -14, 6, -6],
  ];
  await post(page, {
    type: "geometry",
    meshes: [],
    edges: loops.map((l, i) => seg(i, ...l)),
    points: [],
    tree: { id: "root", label: "STEP", children: [] },
    opOutcomes: (imported?.ops ?? []).map((o, i) => ({ index: i, kind: o.op, applied: true })),
    sketchEntities: [],
    guideIds: [],
  });
  await sleep(300);
  await page.evaluate(() => {
    document.getElementById("select-ids-input").value = "edge-0..7";
    document.getElementById("select-ids-replace").click();
  });
  await sleep(200);
  const selStatus = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Selected 8 entities\./.test(selStatus), `all 8 imported edges select by id list (got ${JSON.stringify(selStatus)})`);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Surface")?.click());
  await sleep(200);
  await page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Build")?.click());
  await sleep(300);
  let sent = (await sentOf(page, "editsChanged")).pop();
  const built = sent?.ops?.at(-1);
  assert(
    built?.op === "addSurfaceFromLines" && JSON.stringify(built.edges) === JSON.stringify(Array.from({ length: 8 }, (_, i) => `edge-${i}`)),
    `Build posts one surface from every edge of both loops (got ${JSON.stringify(built)})`
  );

  // The host replay produces face-0; select it and Extrude from the built surface.
  const face = {
    positions: b64f([2, -2, 0, 18, -2, 0, 18, -18, 0, 2, -18, 0, 6, -6, 0, 6, -14, 0, 14, -14, 0, 14, -6, 0]),
    indices: b64u([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    groupId: "solid-0",
    faceId: "face-0",
  };
  await post(page, {
    type: "geometry",
    meshes: [face],
    edges: [],
    points: [],
    tree: { id: "root", label: "STEP", children: [{ id: "solid-0", label: "SOLID", children: [] }] },
    opOutcomes: (sent?.ops ?? []).map((o, i) => ({ index: i, kind: o.op, applied: true })),
    sketchEntities: [],
    guideIds: [],
  });
  await sleep(300);
  await page.evaluate(() => {
    document.getElementById("select-ids-input").value = "face-0";
    document.getElementById("select-ids-replace").click();
  });
  await sleep(200);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Extrude")?.click());
  await sleep(200);
  await page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click());
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  const extruded = sent?.ops?.at(-1);
  assert(extruded?.op === "extrude" && extruded.profile === "face-0" && extruded.length === 10, `Extrude posts the built surface as its profile (got ${JSON.stringify(extruded)})`);
});

/** Turns picking on in the given mode and closes the dropdown behind it. */
async function enablePicking(page, mode) {
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click(`.sel-mode[data-mode="${mode}"]`);
  await page.click("#select-menu");
  await sleep(150);
}

test("coincident point: Add at an existing point's coordinates asks Collapse / Keep independent and records the choice", async (page) => {
  await populate(page);
  await enablePicking(page, "point");
  const status = await runModeFilter(page, "point", "nearXY", "5");
  assert(/matched (\d+) of/.test(status), `precondition: points were picked (got ${JSON.stringify(status)})`);
  await page.click("#select-menu");
  await sleep(150);
  const openForm = async (name, marker) => {
    await page.evaluate(([n, m]) => {
      if (document.querySelector(m)) return;
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click();
    }, [name, marker]);
    await sleep(200);
  };
  // Borrow a real point's coordinates through the Line form's pick binding.
  await openForm("Line", "#edits-params .point-ref-bar");
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(250);
  const pos = await page.evaluate(() => [...document.querySelectorAll('#edits-params input[data-name="start"]')].map((i) => Number(i.value)));
  assert(pos.length === 3 && pos.every(Number.isFinite), `precondition: an existing point's position was read (got ${JSON.stringify(pos)})`);
  // Switch to the Point form (a second click collapses Line first, then open Point).
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Line")?.click());
  await sleep(150);
  await openForm("Point", '#edits-params input[data-name="position"]');
  await page.evaluate((p) => {
    [...document.querySelectorAll('#edits-params input[data-name="position"]')].forEach((inp, k) => {
      inp.value = String(p[k]);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }, pos);
  const addAt = async () => page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Add")?.click());
  const before = await sentCount(page, "editsChanged");
  await addAt();
  await sleep(300);
  const shown = await page.evaluate(() => {
    const el = document.getElementById("coincident-prompt");
    return { visible: !!el && el.offsetParent !== null, text: el?.textContent ?? "", status: document.getElementById("status")?.textContent ?? "", pos: [...document.querySelectorAll('#edits-params input[data-name="position"]')].map((i) => i.value) };
  });
  assert(shown.visible && /Coincides with point-\d+/.test(shown.text), `the coincident prompt is rendered and names the point (got ${JSON.stringify(shown)})`);
  assert((await sentCount(page, "editsChanged")) === before, "nothing is pushed until a choice is made");
  await page.evaluate(() => [...document.querySelectorAll("#coincident-prompt button")].find((b) => b.textContent === "Collapse")?.click());
  await sleep(300);
  let op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert((await sentCount(page, "editsChanged")) === before + 1 && op?.op === "addPoint" && op.coincident === "reuse", `Collapse pushes addPoint with coincident:"reuse" (got ${JSON.stringify(op)})`);
  assert(await page.evaluate(() => document.getElementById("coincident-prompt") === null), "the prompt is dismissed after a choice");
  await addAt();
  await sleep(300);
  await page.evaluate(() => [...document.querySelectorAll("#coincident-prompt button")].find((b) => b.textContent === "Keep independent")?.click());
  await sleep(300);
  op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "addPoint" && op.coincident === "independent", `Keep independent pushes coincident:"independent" (got ${JSON.stringify(op)})`);
  // Control: a point far from every existing one is pushed straight away, no prompt.
  await page.evaluate(() => {
    [...document.querySelectorAll('#edits-params input[data-name="position"]')].forEach((inp, k) => {
      inp.value = String([9000, 9000, 9000][k]);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
  const mid = await sentCount(page, "editsChanged");
  await addAt();
  await sleep(300);
  op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert((await sentCount(page, "editsChanged")) === mid + 1 && op?.coincident === undefined && (await page.evaluate(() => document.getElementById("coincident-prompt") === null)), `a non-coincident point is pushed directly with no field (got ${JSON.stringify(op)})`);
});

test("f(s) Curve form: pushes addParametricCurve with the typed expressions, the close flag and a placed plane; a bad expression pushes nothing", async (page) => {
  await populate(page);
  const open = async () => {
    await page.evaluate(() => {
      if (document.querySelector('#edits-params input[data-name="sMax"]')) return;
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "f(s) Curve")?.click();
    });
    await sleep(250);
  };
  const setField = (name, value, i) => page.evaluate(([n, v, k]) => {
    const sel = k === undefined ? `#edits-params input[data-name="${n}"]` : `#edits-params input[data-name="${n}"][data-i="${k}"]`;
    const inp = document.querySelector(sel);
    if (inp.type === "checkbox") inp.checked = v; else inp.value = v;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }, [name, value, i]);
  const add = () => page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Add")?.click());
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  await open();
  const shown = await page.evaluate(() => ["x", "y", "z", "sMin", "sMax", "samples", "close", "origin", "normal", "up"].map(
    (n) => { const el = document.querySelector(`#edits-params [data-name="${n}"]`); return [n, !!el && el.offsetParent !== null]; }));
  assert(shown.every(([, v]) => v), `every curve control is rendered visible (got ${JSON.stringify(shown)})`);
  // Defaults: one period of the roadmap's example, no close, no plane.
  const before = await sentCount(page, "editsChanged");
  await add();
  await sleep(300);
  let op = await lastOp();
  assert(
    (await sentCount(page, "editsChanged")) === before + 1 && op?.op === "addParametricCurve" && op.x === "s" && op.y === "0.1*sin(360*s)"
      && op.sMin === 0 && op.sMax === 1 && op.samples === 41 && op.close === undefined && op.plane === undefined && op.z === undefined,
    `defaults push the plain curve (got ${JSON.stringify(op)})`
  );
  // Typed expressions, a closing request and a non-default frame all land on the op.
  await setField("y", "0.2*sin(360*s)");
  await setField("sMax", "0.5");
  await setField("samples", "21");
  await setField("close", true);
  await setField("normal", "1", 0);
  await setField("normal", "0", 2);
  await setField("up", "0", 0);
  await setField("up", "1", 2);
  const mid = await sentCount(page, "editsChanged");
  await add();
  await sleep(300);
  op = await lastOp();
  assert(
    (await sentCount(page, "editsChanged")) === mid + 1 && op?.op === "addParametricCurve" && op.y === "0.2*sin(360*s)" && op.sMax === 0.5
      && op.samples === 21 && op.close === true && JSON.stringify(op.plane) === JSON.stringify({ origin: [0, 0, 0], normal: [1, 0, 0], up: [0, 0, 1] }),
    `typed expression, close and plane are pushed (got ${JSON.stringify(op)})`
  );
  // Control: an expression that cannot evaluate is reported inline and nothing is pushed.
  await setField("y", "sin(360*");
  const bad = await sentCount(page, "editsChanged");
  await add();
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === bad, "an unparsable y(s) pushes nothing");
  const err = await page.evaluate(() => document.querySelector("#edits-params")?.textContent ?? "");
  assert(/y\(s\)/.test(err), `the failing expression is named inline (got ${JSON.stringify(err.slice(-200))})`);
});

test("coincident curve endpoint: a raw Line start on an existing point asks Collapse / Keep independent and records the choice", async (page) => {
  await populate(page);
  await enablePicking(page, "point");
  const status = await runModeFilter(page, "point", "nearXY", "5");
  assert(/matched (\d+) of/.test(status), `precondition: points were picked (got ${JSON.stringify(status)})`);
  await page.click("#select-menu");
  await sleep(150);
  const openLine = async () => {
    await page.evaluate(() => {
      if (document.querySelector("#edits-params .point-ref-bar")) return;
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Line")?.click();
    });
    await sleep(200);
  };
  await openLine();
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(250);
  const pos = await page.evaluate(() => [...document.querySelectorAll('#edits-params input[data-name="start"]')].map((i) => Number(i.value)));
  assert(pos.length === 3 && pos.every(Number.isFinite), `precondition: an existing point's position was read (got ${JSON.stringify(pos)})`);
  // Re-open the Line form fresh so both slots are raw coordinates, not point chips.
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Line")?.click());
  await sleep(150);
  await openLine();
  const fill = (name, v) => page.evaluate(([n, vv]) => {
    [...document.querySelectorAll(`#edits-params input[data-name="${n}"]`)].forEach((inp, k) => {
      inp.value = String(vv[k]);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }, [name, v]);
  const addLine = () => page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Add")?.click());
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  await fill("start", pos);
  await fill("end", [pos[0] + 9000, pos[1] + 9000, pos[2] + 9000]);
  const before = await sentCount(page, "editsChanged");
  await addLine();
  await sleep(300);
  const shown = await page.evaluate(() => { const el = document.getElementById("coincident-prompt"); return { visible: !!el && el.offsetParent !== null, text: el?.textContent ?? "" }; });
  assert(shown.visible && /Coincides with point-\d+/.test(shown.text), `the prompt is rendered for a raw coincident endpoint (got ${JSON.stringify(shown)})`);
  assert((await sentCount(page, "editsChanged")) === before, "nothing is pushed until a choice is made");
  await page.evaluate(() => [...document.querySelectorAll("#coincident-prompt button")].find((b) => b.textContent === "Collapse")?.click());
  await sleep(300);
  let op = await lastOp();
  assert(op?.op === "addLine" && op.coincident === "reuse", `Collapse pushes addLine with coincident:"reuse" (got ${JSON.stringify(op)})`);
  await addLine();
  await sleep(300);
  await page.evaluate(() => [...document.querySelectorAll("#coincident-prompt button")].find((b) => b.textContent === "Keep independent")?.click());
  await sleep(300);
  op = await lastOp();
  assert(op?.op === "addLine" && op.coincident === "independent", `Keep independent pushes coincident:"independent" (got ${JSON.stringify(op)})`);
  // Control: both endpoints far from every point -> pushed directly, no field.
  await fill("start", [8000, 8000, 8000]);
  const mid = await sentCount(page, "editsChanged");
  await addLine();
  await sleep(300);
  op = await lastOp();
  assert((await sentCount(page, "editsChanged")) === mid + 1 && op?.coincident === undefined && (await page.evaluate(() => document.getElementById("coincident-prompt") === null)), `a non-coincident line is pushed directly with no field (got ${JSON.stringify(op)})`);
});

/**
 * Point references on curve ops (the "Define lines, arcs and curves from
 * preexisting points" feature). Kernel resolution is live-verified in
 * `mcp:smoke`; what needs the real bundle is the form: picked points fill the
 * slots in pick order, lock the inputs behind a `point-N` chip, travel on the
 * posted op as `pointRefs` (with `at` = the position shown), and clearing the
 * chip hands the slot back to raw typing.
 */
test("curve forms: Use picked points binds slots to point ids and posts pointRefs", async (page) => {
  await populate(page);
  await enablePicking(page, "point");
  const status = await runModeFilter(page, "point", "nearXY", "5");
  const m = status.match(/matched (\d+) of (\d+) points\./);
  assert(m !== null && Number(m[1]) >= 2, `precondition: the point filter picked at least two points (got ${JSON.stringify(status)})`);
  await page.click("#select-menu"); // close the menu
  await sleep(150);

  // A second click on an op button COLLAPSES its form, so open only when the
  // wanted form is not already showing.
  const openForm = async (name) => {
    await page.evaluate((n) => {
      if (document.querySelector("#edits-params .point-ref-bar")) return;
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click();
    }, name);
    await sleep(200);
  };
  await openForm("Line");
  const before = await sentCount(page, "editsChanged");
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(250);
  const bound = await page.evaluate(() => ({
    chips: [...document.querySelectorAll("#edits-params .point-ref-chip")].map((c) => c.firstChild?.textContent),
    startDisabled: [...document.querySelectorAll('#edits-params input[data-name="start"]')].every((i) => i.disabled),
    endDisabled: [...document.querySelectorAll('#edits-params input[data-name="end"]')].every((i) => i.disabled),
    start: [...document.querySelectorAll('#edits-params input[data-name="start"]')].map((i) => Number(i.value)),
    end: [...document.querySelectorAll('#edits-params input[data-name="end"]')].map((i) => Number(i.value)),
  }));
  assert(bound.chips.length === 2 && bound.chips.every((c) => /^point-\d+$/.test(c ?? "")), `both slots show a point-N chip (got ${JSON.stringify(bound.chips)})`);
  assert(bound.startDisabled && bound.endDisabled, "bound slots lock their coordinate inputs");
  assert(!eq(bound.start, bound.end), "the two slots hold different points' positions");

  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Add")?.click();
  });
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === before + 1, "Add posts exactly one editsChanged");
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "addLine" && op.pointRefs?.start && op.pointRefs?.end, `the posted addLine carries pointRefs (got ${JSON.stringify(op)})`);
  assert(op.pointRefs.start.id === bound.chips[0] && op.pointRefs.end.id === bound.chips[1], "refs follow pick order");
  assert(eq(op.start, bound.start) && eq(op.pointRefs.start.at, bound.start) && eq(op.end, bound.end), "the op's coordinate cache and each ref's `at` equal the positions the form showed");

  // Clearing a chip hands the slot back to raw typing and drops its ref.
  await openForm("Line");
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(250);
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-clear")?.click());
  await sleep(200);
  const cleared = await page.evaluate(() => ({
    chips: document.querySelectorAll("#edits-params .point-ref-chip").length,
    startEnabled: [...document.querySelectorAll('#edits-params input[data-name="start"]')].every((i) => !i.disabled),
  }));
  assert(cleared.chips === 1 && cleared.startEnabled, "clearing a chip re-enables that slot and leaves the other bound");
});

test("curve forms: a polyline takes exactly the picked points; nothing picked explains itself", async (page) => {
  await populate(page);
  const openForm = async (name) => {
    await page.evaluate((n) => {
      if (document.querySelector("#edits-params .point-ref-bar")) return;
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click();
    }, name);
    await sleep(200);
  };
  await openForm("Polyline");
  const sentBefore = await sentCount(page, "editsChanged");
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(250);
  const hint = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Pick points first/.test(hint), `with nothing picked the button explains itself (got ${JSON.stringify(hint)})`);
  assert((await sentCount(page, "editsChanged")) === sentBefore, "…and adds no edit");

  await enablePicking(page, "point");
  const status = await runModeFilter(page, "point", "nearXY", "5");
  const picked = Number(status.match(/matched (\d+) of/)?.[1] ?? 0);
  assert(picked >= 2, `precondition: ${picked} points picked`);
  await page.click("#select-menu");
  await sleep(150);
  await openForm("Polyline");
  await page.evaluate(() => document.querySelector("#edits-params .point-ref-use")?.click());
  await sleep(300);
  const rows = await page.evaluate(() => ({
    rows: document.querySelectorAll("#edits-params .point-row").length,
    chips: document.querySelectorAll("#edits-params .point-row .point-ref-chip").length,
  }));
  assert(rows.rows === Math.max(2, picked) && rows.chips === picked, `the list holds one bound row per picked point (rows ${rows.rows}, chips ${rows.chips}, picked ${picked})`);
});

/**
 * Lower command bar (roadmap "Lower command bar"). The parser, table, `$sel`
 * typing and echo are unit-tested in `opCommands.test.ts`; what needs the real
 * bundle is that a typed line reaches the SAME op stack as a panel Apply, that
 * the selection feeds `$sel`, that a rejected line says why and posts nothing,
 * and that the row takes space off the viewport without covering the dock.
 */
const typeCommand = async (page, text) => {
  await page.fill("#cmdbar-input", text);
  await page.press("#cmdbar-input", "Enter");
  await sleep(300);
};
const cmdMessage = (page) => page.evaluate(() => document.getElementById("cmdbar-message")?.textContent ?? "");
const lastOp = (page) => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));

test("command bar: a typed addBox equals the panel-built op, and a panel Apply echoes into the bar", async (page) => {
  await populate(page);
  const before = await sentCount(page, "editsChanged");
  // Panel twin first: open Box, Apply the defaults.
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Box")?.click();
  });
  await sleep(200);
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Add")?.click();
  });
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === before + 1, "the panel Add posts one editsChanged");
  const panelOp = await lastOp(page);
  const echoed = await page.inputValue("#cmdbar-input");
  assert(echoed.startsWith("addBox "), `a panel-built op echoes its command line into the bar (got ${JSON.stringify(echoed)})`);

  // Typing that echo back must reproduce the op exactly.
  await typeCommand(page, echoed);
  assert((await sentCount(page, "editsChanged")) === before + 2, `the typed line posts exactly one more editsChanged (message: ${JSON.stringify(await cmdMessage(page))})`);
  const typedOp = await lastOp(page);
  assert(JSON.stringify(typedOp) === JSON.stringify(panelOp), `typed op equals panel op (typed ${JSON.stringify(typedOp)} vs panel ${JSON.stringify(panelOp)})`);
  assert((await page.inputValue("#cmdbar-input")) === "", "a successful command clears the input");
});

test("Unify faces: the Modify button applies a parameter-free unifySameDomain op, and the typed command posts the same op", async (page) => {
  await populate(page);
  const before = await sentCount(page, "editsChanged");
  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
  await sleep(150);
  const opened = await page.evaluate(() => {
    const b = [...document.querySelectorAll(".op-btn")].find((x) => x.querySelector(".op-name")?.textContent === "Unify faces");
    if (!b) return false;
    b.click();
    return true;
  });
  assert(opened, "the EDIT tab lists a Unify faces button");
  await sleep(200);
  const applied = await page.evaluate(() => {
    const a = [...document.querySelectorAll("#edits-params .compose-apply")].find((x) => x.textContent === "Apply");
    if (!a) return false;
    a.click();
    return true;
  });
  assert(applied, "the Unify faces form renders an Apply button (no operands needed)");
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === before + 1, "Apply posts exactly one editsChanged");
  const panelOp = await lastOp(page);
  assert(JSON.stringify(panelOp) === JSON.stringify({ op: "unifySameDomain" }), `the panel op is {op:"unifySameDomain"} (got ${JSON.stringify(panelOp)})`);
  await typeCommand(page, "unifySameDomain {}"); // a bare command name opens the form; an empty body commits
  assert((await sentCount(page, "editsChanged")) === before + 2, `the typed command posts one more editsChanged (message: ${JSON.stringify(await cmdMessage(page))})`);
  assert(JSON.stringify(await lastOp(page)) === JSON.stringify(panelOp), "the typed op equals the panel op");
});

test("a fillet that is too large offers a size that works, and one click takes it", async (page) => {
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  await post(page, { type: "edits", ops: [{ op: "fillet", edges: ["edge-1", "edge-2"], radius: 12 }], variables: [] });
  const fails = { index: 0, kind: "fillet", applied: false, sizeFault: true, diagnostic: "the fillet build threw" };
  const outcome = (o) => page.evaluate((o) => window.postMessage({ ...window.__lastGeometry, opOutcomes: [o] }, "*"), o);
  await outcome(fails);
  await sleep(300);
  const asked = () => page.evaluate(() => window.__sent.filter((m) => m.type === "blendSizeRequest"));
  const [request] = await asked();
  assert(request?.index === 0, `the failed fillet is looked at (got ${JSON.stringify(request)})`);
  await outcome(fails);
  await sleep(300);
  assert((await asked()).length === 1, "the same failure is not searched twice");
  await post(page, { type: "blendSizeResult", requestId: request.requestId, found: { size: 9.96, failingEdges: ["edge-1"], trials: 10 } });
  await sleep(200);
  const button = await page.evaluate(() => { const b = document.querySelector('.edit-row[data-op-index="0"] .edit-use-size'); return b && { text: b.textContent, title: b.title }; });
  assert(button?.text === "Use 9.96" && /fails only at edge-1/.test(button.title), `the row offers the size and names the edge (got ${JSON.stringify(button)})`);
  const before = await sentCount(page, "editsChanged");
  await page.click(".edit-use-size");
  await sleep(300);
  const op = await lastOp(page);
  assert((await sentCount(page, "editsChanged")) === before + 1 && op.radius === 9.96, `one click takes it (got ${JSON.stringify(op)})`);
  assert(await page.evaluate(() => !document.querySelector(".edit-use-size")), "the offer is gone once taken");
});

test("Unify faces: a nothing-to-merge apply marks its history row skipped, and applied/suppressed rows stay unmarked", async (page) => {
  // Registry `unify-same-domain-faces`: the message flow (the op posts) is
  // covered by the case above; what had no case is the history row's skipped
  // marking for the kernel's nothing-to-merge refusal (applied:false with a
  // diagnostic — the face-count guard in occtOperations). Host outcome
  // replies are faked by re-posting the captured geometry with `opOutcomes`
  // swapped, the report-issue case's precedent.
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  await post(page, { type: "edits", ops: [{ op: "unifySameDomain" }], variables: [] });
  await sleep(300);
  const rowState = () =>
    page.evaluate(() => {
      const li = document.querySelector('.edit-row[data-op-index="0"]');
      return {
        skipped: li?.classList.contains("edit-row-skipped") ?? false,
        warn: li?.querySelector(".edit-skip-warning")?.textContent ?? null,
        title: li?.title ?? "",
      };
    });
  const control = await rowState();
  assert(!control.skipped && control.warn === null, "control: before any outcome lands the row is unmarked");
  const postOutcome = async (outcome) => {
    await page.evaluate((o) => window.postMessage({ ...window.__lastGeometry, opOutcomes: o }, "*"), [outcome]);
    await sleep(300);
  };
  await postOutcome({
    index: 0, kind: "unifySameDomain", applied: false,
    diagnostic: "nothing to merge — face count unchanged", hint: "the model has no same-domain adjacent faces",
  });
  const skipped = await rowState();
  assert(skipped.skipped, "the nothing-to-merge row is marked skipped (edit-row-skipped)");
  assert(skipped.warn === "⚠", `the ⚠ marker renders on the row (got ${JSON.stringify(skipped.warn)})`);
  assert(
    /Did not apply — nothing to merge/.test(skipped.title) && /Hint: the model has no same-domain/.test(skipped.title),
    `the row tooltip carries the diagnostic and the hint (got ${JSON.stringify(skipped.title)})`
  );
  // The exclusion rule: a suppressed outcome reads as "not applied" everywhere
  // EXCEPT the failure markings — it must never show as a ⚠.
  await postOutcome({ index: 0, kind: "unifySameDomain", applied: false, suppressed: true, note: "suppressed" });
  const suppressed = await rowState();
  assert(!suppressed.skipped && suppressed.warn === null, "a suppressed outcome is never shown as a failure");
  await postOutcome({ index: 0, kind: "unifySameDomain", applied: true });
  const applied = await rowState();
  assert(!applied.skipped && applied.warn === null, "an applied outcome leaves the row unmarked");
});

test("Split face form renders P1/P2 fields; Apply with one face + points posts a splitFace op, and refuses an empty selection", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Split face")?.click();
  });
  await sleep(200);
  const names = await page.evaluate(() => [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name));
  for (const f of ["p1", "p2"]) {
    assert(names.includes(f), `the Split face form has a ${f} field (got ${JSON.stringify(names)})`);
  }
  const before = await sentCount(page, "editsChanged");
  const clickApply = () =>
    page.evaluate(() => {
      const a = [...document.querySelectorAll("#edits-params .compose-apply")].find((x) => x.textContent === "Apply");
      if (!a) return false;
      a.click();
      return true;
    });
  assert(await clickApply(), "the Split face form renders an Apply button");
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === before, "Apply with nothing selected posts no editsChanged");

  // One face + two distinct points posts the op.
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  await page.fill('input.compose-num[data-name="p2"][data-i="0"]', "1");
  assert(await clickApply(), "Apply is still offered after picking a face");
  await sleep(300);
  assert((await sentCount(page, "editsChanged")) === before + 1, "Apply posts exactly one editsChanged");
  const panelOp = await lastOp(page);
  assert(
    panelOp?.op === "splitFace" && /^face-\d+$/.test(panelOp?.face ?? "") && JSON.stringify(panelOp?.points) === JSON.stringify([[0, 0, 0], [1, 0, 0]]),
    `the panel op is splitFace with the picked face and P1→P2 (got ${JSON.stringify(panelOp)})`
  );

  // The typed command with $sel posts the same shape.
  await typeCommand(page, 'splitFace {"face":$sel,"points":[[-1,0,0],[1,0,0]]}');
  assert((await sentCount(page, "editsChanged")) === before + 2, `the typed command posts one more editsChanged (message: ${JSON.stringify(await cmdMessage(page))})`);
  const typedOp = await lastOp(page);
  assert(
    typedOp?.op === "splitFace" && typedOp?.face === panelOp?.face && JSON.stringify(typedOp?.points) === JSON.stringify([[-1, 0, 0], [1, 0, 0]]),
    `the typed op carries the selected face and the typed points (got ${JSON.stringify(typedOp)})`
  );
});

test("Load area form: starts at the face's centre, shows the fields of the chosen shape and posts the op", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Load area")?.click());
  await sleep(200);
  const visible = () => page.evaluate(() => [...new Set([...document.querySelectorAll("#edits-params input[data-name]")].filter((e) => e.offsetParent).map((e) => e.dataset.name))].join());
  const centre = await page.evaluate(() => [...document.querySelectorAll('#edits-params input[data-name="center"]')].map((e) => Number(e.value)));
  assert(centre.length === 3 && centre.some((v) => v !== 0), `the centre is that of the selected face (got ${JSON.stringify(centre)})`);
  assert((await visible()) === "center,radius", `a circle has a centre and a radius (got ${await visible()})`);
  if (process.env.LOAD_AREA_SHOT) await page.screenshot({ path: process.env.LOAD_AREA_SHOT });
  await page.selectOption('#edits-params select[data-name="areaShape"]', "rectangle");
  assert((await visible()) === "center,width,height,direction", `a rectangle has its own fields (got ${await visible()})`);
  await page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((x) => x.textContent === "Apply").click());
  await sleep(300);
  const op = await lastOp(page);
  assert(op?.op === "addFaceArea" && op.shape === "rectangle" && /^face-\d+$/.test(op.face) && op.width === 10 && op.height === 5 && !("direction" in op) && !("radius" in op), `the op carries only its shape's fields (got ${JSON.stringify(op)})`);
});

test("Divided: a cylinder and a circle carry the pattern and the core; a core out of range says the limits; mesh files have no such option", async (page) => {
  await populate(page);
  const open = async (name) => {
    await page.evaluate((n) => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click(), name);
    await sleep(200);
  };
  const apply = async () => {
    await page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-apply")].find((x) => ["Add", "Sketch"].includes(x.textContent)).click());
    await sleep(300);
  };
  const shown = () => page.evaluate(() => document.querySelector('#edits-params input[data-name="core"]')?.offsetParent != null);
  await open("Cylinder");
  assert((await shown()) === false, "the core shows only once a pattern is chosen");
  await apply();
  const plain = await lastOp(page);
  assert(plain?.op === "addCylinder" && !("divided" in plain) && !("core" in plain), `a plain cylinder carries neither field (got ${JSON.stringify(plain)})`);

  await page.selectOption('#edits-params select[data-name="divided"]', "hexagonal");
  assert(await shown(), "choosing a pattern shows its core");
  if (process.env.DIVIDED_SHOT) await page.locator("#edits-params").screenshot({ path: process.env.DIVIDED_SHOT });
  const setCore = (v) => page.evaluate((value) => {
    const input = document.querySelector('#edits-params input[data-name="core"]');
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, v);
  await setCore("0.95");
  const before = await sentCount(page, "editsChanged");
  await apply();
  const error = await page.evaluate(() => document.body.textContent.includes("Core must be between 0.2 and 0.8."));
  assert(error && (await sentCount(page, "editsChanged")) === before, "a core out of range is refused with its limits");
  await setCore("0.4");
  await apply();
  const divided = await lastOp(page);
  assert(divided?.op === "addCylinder" && divided.divided === "hexagonal" && divided.core === 0.4, `the cylinder carries the pattern and the core (got ${JSON.stringify(divided)})`);

  await openProfileForm(page, "Circle");
  await page.selectOption('#edits-params select[data-name="divided"]', "square");
  await apply();
  const circle = await lastOp(page);
  assert(circle?.op === "addCircleProfile" && circle.divided === "square" && circle.core === 0.45, `a circle sketch too (got ${JSON.stringify(circle)})`);

  await openStl(page);
  await page.evaluate(() => { if (!document.querySelector('#edits-params input[data-name="height"]')) [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Cylinder")?.click(); });
  await sleep(200);
  const meshForm = await page.evaluate(() => ({ radius: !!document.querySelector('#edits-params input[data-name="radius"]'), divided: !!document.querySelector('#edits-params select[data-name="divided"]') }));
  assert(meshForm.radius && !meshForm.divided, `a mesh file's cylinder form has no Divided (got ${JSON.stringify(meshForm)})`);
});

test("command bar: $sel expands to the selection by field type; wrong kinds explain themselves", async (page) => {
  await populate(page);
  const none = await sentCount(page, "editsChanged");
  await typeCommand(page, 'translate {"targets":$sel,"vec":[1,0,0]}');
  assert(/needs selected volumes \(Vol mode\)/.test(await cmdMessage(page)), `$sel with nothing selected names what is missing (got ${JSON.stringify(await cmdMessage(page))})`);
  assert((await sentCount(page, "editsChanged")) === none, "…and posts nothing");

  await enablePicking(page, "volume");
  const status = await runModeFilter(page, "volume", "smallestN", "1");
  assert(/matched 1 of \d+ solids\./.test(status), `precondition: one solid selected (got ${JSON.stringify(status)})`);
  await page.click("#select-menu");
  await sleep(150);
  await typeCommand(page, 'translate {"targets":$sel,"vec":[1,2,3]}');
  assert((await sentCount(page, "editsChanged")) === none + 1, `translate with $sel posts one editsChanged (message ${JSON.stringify(await cmdMessage(page))})`);
  const op = await lastOp(page);
  assert(op?.op === "translate" && Array.isArray(op.targets) && op.targets.length === 1 && /^solid-\d+$/.test(op.targets[0]) && eq(op.vec, [1, 2, 3]), `the op carries the selected solid (got ${JSON.stringify(op)})`);

  // A face field must NOT take the solid selection.
  await typeCommand(page, 'extrude {"profile":$sel,"dir":[0,0,1],"length":2}');
  assert(/selected faces/.test(await cmdMessage(page)), `a face field refuses a solids-only selection (got ${JSON.stringify(await cmdMessage(page))})`);
  assert((await sentCount(page, "editsChanged")) === none + 1, "…and posts nothing");
});

test("command bar: rejection shows the expected shape and posts nothing; a bare command opens its form", async (page) => {
  await populate(page);
  const before = await sentCount(page, "editsChanged");
  await typeCommand(page, 'addBox {"center":[0,0,0],"size":[1,1]}');
  const msg = await cmdMessage(page);
  assert(/addBox|size/i.test(msg) && msg.length > 20, `a malformed body explains the expected shape (got ${JSON.stringify(msg)})`);
  assert((await sentCount(page, "editsChanged")) === before, "a rejected line posts no editsChanged");
  await typeCommand(page, "addBxo");
  assert(/Did you mean "addBox"/.test(await cmdMessage(page)), `an unknown command suggests the nearest (got ${JSON.stringify(await cmdMessage(page))})`);

  await typeCommand(page, "addCylinder");
  const open = await page.evaluate(() => ({
    form: document.querySelector("#edits-params")?.children.length ?? 0,
    active: document.querySelector(".op-btn.active .op-name")?.textContent ?? null,
  }));
  assert(open.active === "Cylinder" && open.form > 0, `a bare command opens that op's form (got ${JSON.stringify(open)})`);
  assert((await sentCount(page, "editsChanged")) === before, "…without pushing an op");
});

test("command bar: a B-rep-only command is refused on a mesh source", async (page) => {
  await openStl(page);
  const before = await sentCount(page, "editsChanged");
  await typeCommand(page, 'fillet {"edges":["edge-0"],"radius":1}');
  const msg = await cmdMessage(page);
  assert(/B-rep only/.test(msg), `the refusal names the reason (got ${JSON.stringify(msg)})`);
  assert((await sentCount(page, "editsChanged")) === before, "…and posts nothing");
});

test("command bar: history recalls earlier lines and Tab completes a command", async (page) => {
  await populate(page);
  await typeCommand(page, "addBxo");
  await typeCommand(page, "addSphereX");
  // A rejected line stays in the input so it can be corrected, so the draft
  // has to be set deliberately: it is whatever the user had typed before the
  // first ArrowUp, and that is what ArrowDown past the newest must restore.
  await page.fill("#cmdbar-input", "addCyl");
  await page.focus("#cmdbar-input");
  await page.press("#cmdbar-input", "ArrowUp");
  assert((await page.inputValue("#cmdbar-input")) === "addSphereX", "ArrowUp recalls the most recent line");
  await page.press("#cmdbar-input", "ArrowUp");
  assert((await page.inputValue("#cmdbar-input")) === "addBxo", "a second ArrowUp goes further back");
  await page.press("#cmdbar-input", "ArrowDown");
  assert((await page.inputValue("#cmdbar-input")) === "addSphereX", "ArrowDown walks forward again");
  await page.press("#cmdbar-input", "ArrowDown");
  assert((await page.inputValue("#cmdbar-input")) === "addCyl", "ArrowDown past the newest restores the draft");
  await page.fill("#cmdbar-input", "addCyl");
  await page.press("#cmdbar-input", "Tab");
  assert((await page.inputValue("#cmdbar-input")).startsWith("addCylinder"), `Tab completes a unique prefix (got ${JSON.stringify(await page.inputValue("#cmdbar-input"))})`);
  await page.press("#cmdbar-input", "Escape");
  assert((await page.inputValue("#cmdbar-input")) === "", "Escape clears the line");
});

/**
 * Command search and keyboard-first commands (roadmap "Command search and
 * keyboard-first commands"). The matcher and key table are unit-tested in
 * `commandSearch.test.ts`; what needs the real bundle is the overlay (it must
 * actually become visible and take focus), Enter reaching the same form a
 * button click opens, the DOM-derived toolbar/panel sources, and the opt-in
 * keys staying inert while the setting is off or focus is in a field.
 */
const paletteVisible = (page) => page.evaluate(() => {
  const el = document.getElementById("cmd-palette");
  return !!el && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none"; // position:fixed has no offsetParent
});
const activeOpName = (page) => page.evaluate(() => document.querySelector(".op-btn.active .op-name")?.textContent ?? null);
const blurAll = (page) => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const setSingleKeys = async (page, on) => { await post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: true, upAxis: "y", singleKeyCommands: on }); await sleep(100); };
const paletteRows = (page) => page.evaluate(() => [...document.querySelectorAll("#cmd-palette-list .cmd-row")].map((r) => ({
  id: r.dataset.id, kind: r.dataset.kind, label: r.querySelector(".cmd-label")?.textContent, group: r.querySelector(".cmd-group")?.textContent,
  key: r.querySelector(".cmd-key")?.textContent ?? null, keyOff: !!r.querySelector(".cmd-key.off"), hasIcon: !!r.querySelector(".cmd-icon svg"), selected: r.classList.contains("selected"),
})));

test("command search: Ctrl+K, 'fil' finds Fillet, Enter opens its form, Shift+R reopens it without applying", async (page) => {
  await populate(page);
  await setSingleKeys(page, true);
  await blurAll(page);
  const before = await sentCount(page, "editsChanged");
  assert(!(await paletteVisible(page)), "the search starts closed");
  await page.keyboard.press("Control+K");
  assert(await paletteVisible(page), "Ctrl+K opens the command search");
  assert(await page.evaluate(() => document.activeElement?.id === "cmd-palette-input"), "…and focuses its input");
  await page.keyboard.type("fil");
  const rows = await paletteRows(page);
  assert(rows[0]?.label === "Fillet" && rows[0].selected, `'fil' ranks Fillet first and selects it (got ${JSON.stringify(rows.slice(0, 3).map((r) => r.label))})`);
  assert(rows[0].group === "Refine" && rows[0].key === "F" && rows[0].hasIcon, `the row shows group, shortcut and icon (got ${JSON.stringify(rows[0])})`);
  await page.keyboard.press("Enter");
  await sleep(200);
  assert(!(await paletteVisible(page)), "Enter closes the search");
  assert((await activeOpName(page)) === "Fillet", `Enter opens the Fillet form (got ${await activeOpName(page)})`);
  assert((await page.evaluate(() => document.querySelector("#edits-params")?.children.length ?? 0)) > 0, "…with its parameter form rendered");
  assert((await sentCount(page, "editsChanged")) === before, "…without pushing an op");

  // Move on to another form, then repeat.
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Box")?.click());
  await sleep(150);
  assert((await activeOpName(page)) === "Box", "another form is open now");
  await blurAll(page);
  await page.keyboard.press("Shift+R");
  await sleep(200);
  assert((await activeOpName(page)) === "Fillet", `Shift+R reopens the last command's form (got ${await activeOpName(page)})`);
  assert((await sentCount(page, "editsChanged")) === before, "…and applies nothing");
});

const opCountFromHost = (page) => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.length ?? 0);
const lastHistory = (page) => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "historyState") ?? null);

test("undo/redo keys: Ctrl+Z twice and Ctrl+Y once leave one op; historyState reports flags and labels; a field keeps its own undo; the host messages do the same", async (page) => {
  await populate(page);
  await blurAll(page);
  // The fixture may arrive with ops of its own and posts no editsChanged until the first edit, so
  // the baseline is read after the first command (minus that one op).
  await typeCommand(page, 'addBox {"center":[0,0,0],"size":[3,4,5]}');
  const base = (await opCountFromHost(page)) - 1;
  await typeCommand(page, 'addSphere {"center":[10,0,0],"radius":2}');
  await blurAll(page);
  assert((await opCountFromHost(page)) === base + 2, "two ops applied");
  let h = await lastHistory(page);
  assert(h && h.canUndo === true && h.canRedo === false && typeof h.undoLabel === "string" && h.undoLabel.length > 0, `historyState reports undo possible with a label (got ${JSON.stringify(h)})`);
  await page.keyboard.press("Control+Z");
  await page.keyboard.press("Control+Z");
  await sleep(150);
  assert((await opCountFromHost(page)) === base, `Ctrl+Z twice removes both ops (got ${await opCountFromHost(page) - base} left)`);
  h = await lastHistory(page);
  assert(h.canRedo === true && typeof h.redoLabel === "string" && h.redoLabel.length > 0, `historyState reports redo possible with the undone op's label (got ${JSON.stringify(h)})`);
  await page.keyboard.press("Control+Y");
  await sleep(150);
  assert((await opCountFromHost(page)) === base + 1, "Ctrl+Y re-applies exactly one op");
  await page.keyboard.press("Control+Shift+Z");
  await sleep(150);
  assert((await opCountFromHost(page)) === base + 2, "Ctrl+Shift+Z re-applies the next one");

  // Control: inside a text field the chord is the field's own, not ours.
  await page.focus("#cmdbar-input");
  await page.keyboard.press("Control+Z");
  await sleep(150);
  assert((await opCountFromHost(page)) === base + 2, "Ctrl+Z inside a text field does not undo an op");

  // The embedder messages drive the same path.
  await blurAll(page);
  await post(page, { type: "undo" });
  await sleep(150);
  assert((await opCountFromHost(page)) === base + 1, "the host 'undo' message undoes one op");
  await post(page, { type: "redo" });
  await sleep(150);
  assert((await opCountFromHost(page)) === base + 2, "the host 'redo' message redoes it");
});

test("keyboard shortcuts sheet: '?' opens it (setting off too), lists every bound key, Escape closes and restores focus; not in a field", async (page) => {
  await populate(page);
  await setSingleKeys(page, false);
  await blurAll(page);
  const visible = () => page.evaluate(() => { const el = document.getElementById("shortcut-sheet"); return !!el && el.getClientRects().length > 0; });
  assert(!(await visible()), "the sheet starts closed");
  await page.keyboard.press("Shift+?");
  assert(await visible(), "'?' opens the sheet");
  const rows = await page.evaluate(() => [...document.querySelectorAll("#shortcut-body .shortcut-row")].map((r) => ({ key: r.querySelector(".shortcut-key").textContent, off: r.querySelector(".shortcut-key").classList.contains("off") })));
  for (const k of ["Ctrl+K", "?", "Ctrl+Z", "Shift+R", "E", "F", "Q"]) assert(rows.some((r) => r.key === k), `the sheet lists ${k} (got ${rows.map((r) => r.key).join(" ")})`);
  assert(rows.find((r) => r.key === "E").off && !rows.find((r) => r.key === "Ctrl+K").off, "bare letters read as inactive while the setting is off; chords do not");
  // A key meant for the viewer does not leak through the open sheet.
  const before = await sentCount(page, "editsChanged");
  await page.keyboard.press("Control+Z");
  assert((await sentCount(page, "editsChanged")) === before, "the open sheet owns the keyboard");
  await page.keyboard.press("Escape");
  assert(!(await visible()), "Escape closes the sheet");
  // Control: in a text field '?' types a question mark and opens nothing.
  await page.focus("#cmdbar-input");
  await page.keyboard.press("Shift+?");
  assert(!(await visible()), "'?' inside a field does not open the sheet");
  assert((await page.inputValue("#cmdbar-input")) === "?", "…and types normally");
  await page.fill("#cmdbar-input", "");
  // The command search finds it too.
  await blurAll(page);
  await page.keyboard.press("Control+K");
  await page.keyboard.type("keyboard short");
  const found = await paletteRows(page);
  assert(found[0]?.id === "keyboard-shortcuts", `command search finds the sheet (got ${JSON.stringify(found.slice(0, 2).map((r) => r.id))})`);
  await page.keyboard.press("Enter");
  assert(await visible() && !(await paletteVisible(page)), "Enter on that row opens the sheet and closes the search");
  await page.keyboard.press("Escape");
});

test("keymap remapping: remapped key fires, old key does not, and conflicts show in the shortcuts sheet", async (page) => {
  await populate(page);
  await post(page, {
    type: "viewerDefaults",
    background: "#1e1e1e",
    meshSizePreset: "medium",
    showGridAndAxes: true,
    upAxis: "y",
    singleKeyCommands: true,
    keymap: { extrude: "x" },
  });
  await sleep(100);
  await blurAll(page);
  await page.keyboard.press("e");
  await sleep(150);
  assert(!(await activeOpName(page)), "old key 'e' no longer opens Extrude after remapping");
  await page.keyboard.press("x");
  await sleep(150);
  assert((await activeOpName(page)) === "Extrude", `remapped key 'x' opens Extrude (got ${await activeOpName(page)})`);

  // Conflict + unknown command id: reported in the '?' shortcuts sheet and ambiguous key does not fire.
  await post(page, {
    type: "viewerDefaults",
    background: "#1e1e1e",
    meshSizePreset: "medium",
    showGridAndAxes: true,
    upAxis: "y",
    singleKeyCommands: true,
    keymap: { fillet: "e", "unknown-cmd": "k" },
  });
  await sleep(100);
  await blurAll(page);
  await page.keyboard.press("Shift+?");
  const problemsText = await page.evaluate(() => document.querySelector("#shortcut-body .shortcut-problems")?.textContent ?? "");
  assert(problemsText.includes("unknown-cmd"), `shortcuts sheet reports unknown id (got ${JSON.stringify(problemsText)})`);
  assert(problemsText.includes("extrude") && problemsText.includes("fillet"), `shortcuts sheet reports duplicate key conflict (got ${JSON.stringify(problemsText)})`);
  await page.keyboard.press("Escape");
});

test("keyboard path: open, select a face, apply a fillet, undo and export by keyboard only across all themes, with accessible names", async (page) => {
  await populate(page);
  // Every interactive element in the viewer must have a non-empty accessible name.
  const missingNames = await page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="treeitem"], [tabindex]:not([tabindex="-1"])';
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest('[aria-hidden="true"]') || el.getAttribute("aria-hidden") === "true") continue;
      if (el.id === "app") continue;
      const ariaLabel = el.getAttribute("aria-label")?.trim();
      const labelledBy = el.getAttribute("aria-labelledby")?.trim();
      const labelText = labelledBy
        ? labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim()
        : "";
      const forLabel = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() : "";
      const wrapLabel = el.closest("label")?.textContent?.trim();
      const text = el.textContent?.replace(/\s+/g, " ").trim();
      const title = el.getAttribute("title")?.trim();
      const placeholder = el.getAttribute("placeholder")?.trim();
      const alt = el.getAttribute("alt")?.trim();
      if (!(ariaLabel || labelText || forLabel || wrapLabel || text || title || placeholder || alt)) {
        out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className ? "." + String(el.className).trim().split(/\s+/).join(".") : ""}`);
      }
    }
    return out;
  });
  assert(missingNames.length === 0, `every interactive element has an accessible name (missing: ${missingNames.join(", ")})`);

  const themes = ["vscode-dark", "vscode-light", "vscode-high-contrast", "vscode-high-contrast vscode-high-contrast-light"];
  for (const theme of themes) {
    await setTheme(page, theme);
    await blurAll(page);

    const hasVisibleFocus = () => page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return false;
      const s = getComputedStyle(el);
      return (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none" || el.tagName === "INPUT" || el.tagName === "TEXTAREA";
    });

    // 1. Open via keyboard (Ctrl+K -> Open…)
    const sentBeforeOpen = await page.evaluate(() => (window.__sent ?? []).length);
    await page.keyboard.press("Control+K");
    assert(await hasVisibleFocus(), `[${theme}] Ctrl+K focuses search input with visible focus`);
    await page.keyboard.type("Open…");
    await page.keyboard.press("Enter");
    await sleep(100);
    const openMsg = await page.evaluate((n) => (window.__sent ?? []).slice(n).find((m) => m.type === "open" || m.type === "openFile"), sentBeforeOpen);
    assert(!!openMsg, `[${theme}] keyboard Open… posts open message`);

    // 2. Select a face via keyboard (Ctrl+K -> select face-0)
    await page.keyboard.press("Control+K");
    await page.keyboard.type("select face-0");
    await page.keyboard.press("Enter");
    await sleep(150);
    const selText = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
    assert(/Selected 1 entity/i.test(selText), `[${theme}] keyboard select face-0 selects 1 face (got ${JSON.stringify(selText)})`);

    // 3. Open Fillet (switches to edge mode), select an edge, and apply via keyboard only
    await page.keyboard.press("Control+K");
    await page.keyboard.type("fillet");
    await page.keyboard.press("Enter");
    await sleep(150);
    await page.keyboard.press("Control+K");
    await page.keyboard.type("select edge-0");
    await page.keyboard.press("Enter");
    await sleep(150);
    await page.keyboard.press("Control+K");
    await page.keyboard.type("fillet");
    await page.keyboard.press("Enter");
    await sleep(200);
    assert((await activeOpName(page)) === "Fillet", `[${theme}] keyboard opens Fillet form`);
    assert(await hasVisibleFocus(), `[${theme}] Fillet form receives focus on open`);
    // Tab until focus lands on the Apply button, verifying visible focus at each step
    let reachedApply = false;
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        return { isApply: !!el?.classList.contains("compose-apply"), id: el?.id ?? "", cls: el?.className ?? "" };
      });
      assert(await hasVisibleFocus(), `[${theme}] Tab step ${i + 1} has visible focus (${info.id || info.cls})`);
      if (info.isApply) { reachedApply = true; break; }
    }
    assert(reachedApply, `[${theme}] Tab reaches Fillet Apply button`);
    const editsBefore = await sentCount(page, "editsChanged");
    await page.keyboard.press("Enter");
    for (let t = 0; t < 30 && (await sentCount(page, "editsChanged")) === editsBefore; t++) await sleep(50);
    const afterApply = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops ?? []);
    assert((await sentCount(page, "editsChanged")) > editsBefore && afterApply.at(-1)?.op === "fillet", `[${theme}] Enter on Apply commits fillet`);

    // 4. Undo with Ctrl+Z (blur out of any field first)
    const editsBeforeUndo = await sentCount(page, "editsChanged");
    await blurAll(page);
    await page.keyboard.press("Control+Z");
    for (let t = 0; t < 30 && (await sentCount(page, "editsChanged")) === editsBeforeUndo; t++) await sleep(50);
    const afterUndo = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops ?? []);
    assert((await sentCount(page, "editsChanged")) > editsBeforeUndo && afterUndo.length === afterApply.length - 1, `[${theme}] Ctrl+Z undoes the fillet`);

    // 5. Export via keyboard (Ctrl+K -> Export…)
    const sentBeforeExport = await page.evaluate(() => (window.__sent ?? []).length);
    await page.keyboard.press("Control+K");
    await page.keyboard.type("Export…");
    await page.keyboard.press("Enter");
    await sleep(100);
    const exportMsg = await page.evaluate((n) => (window.__sent ?? []).slice(n).find((m) => m.type === "exportRequest" || m.type === "saveAsRequest"), sentBeforeExport);
    assert(!!exportMsg, `[${theme}] keyboard Export… posts exportRequest message`);
  }
});

test("command search: Shift+R refills the last applied op's values", async (page) => {
  await populate(page);
  await setSingleKeys(page, true);
  await blurAll(page);
  // Apply a Box with a distinctive size through the command bar, then move to another form.
  await typeCommand(page, 'addBox {"center":[0,0,0],"size":[13,14,15]}');
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Sphere")?.click());
  await sleep(150);
  await blurAll(page);
  await page.keyboard.press("Shift+R");
  await sleep(250);
  assert((await activeOpName(page)) === "Box", `Shift+R reopens Box (got ${await activeOpName(page)})`);
  const values = await page.evaluate(() => [...document.querySelectorAll("#edits-params input[data-name]")].map((i) => i.value).join("|"));
  assert(/13/.test(values) && /14/.test(values) && /15/.test(values), `the form carries the last values (got ${JSON.stringify(values)})`);
});

test("command search: '/' opens it outside a field only; Escape closes and restores focus; toolbar and panel results run", async (page) => {
  await populate(page);
  await blurAll(page);
  await page.keyboard.press("/");
  assert(await paletteVisible(page), "'/' opens the search when focus is not in a field");
  await page.keyboard.press("Escape");
  assert(!(await paletteVisible(page)), "Escape closes it");

  await page.focus("#cmdbar-input");
  await page.keyboard.press("/");
  assert(!(await paletteVisible(page)), "'/' inside a field does not open it");
  assert((await page.inputValue("#cmdbar-input")) === "/", "…and types the slash normally");
  await page.fill("#cmdbar-input", "");
  await page.keyboard.press("Control+K");
  assert(await paletteVisible(page), "Ctrl+K opens it even from a field");
  await page.keyboard.press("Escape");
  assert(await page.evaluate(() => document.activeElement?.id === "cmdbar-input"), "Escape returns focus to where it was");

  // A toolbar action: the Grid toggle.
  const gridBefore = await page.evaluate(() => document.getElementById("grid")?.getAttribute("aria-checked"));
  await blurAll(page);
  await page.keyboard.press("Control+K");
  await page.keyboard.type("hide smooth");
  const smooth = (await paletteRows(page))[0];
  assert(smooth?.kind === "action" && /Hide smooth edges/.test(smooth.label) && smooth.group === "View" && smooth.hasIcon, `a dropdown action is listed with its menu as the group (got ${JSON.stringify(smooth)})`);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+K");
  await page.keyboard.type("grid");
  const gridRow = (await paletteRows(page)).find((r) => r.id === "grid");
  assert(!!gridRow, "the Grid toggle is searchable");
  await page.keyboard.press("Enter");
  await sleep(150);
  const gridAfter = await page.evaluate(() => document.getElementById("grid")?.getAttribute("aria-checked"));
  assert(gridBefore !== gridAfter, `choosing a toolbar action runs it (aria-checked ${gridBefore} -> ${gridAfter})`);

  // A panel in the collapsed Advanced group.
  const advancedCollapsed = await page.evaluate(() => document.getElementById("advanced-group")?.classList.contains("collapsed"));
  await blurAll(page);
  await page.keyboard.press("Control+K");
  await page.keyboard.type("mass prop");
  const mass = (await paletteRows(page))[0];
  assert(mass?.kind === "panel" && mass.label === "Mass Properties" && mass.group === "Advanced", `an Advanced panel is listed (got ${JSON.stringify(mass)})`);
  await page.keyboard.press("Enter");
  await sleep(250);
  const shown = await page.evaluate(() => {
    const panel = document.getElementById("mass-panel");
    const r = panel.getBoundingClientRect();
    return {
      advancedCollapsed: document.getElementById("advanced-group").classList.contains("collapsed"),
      panelCollapsed: panel.classList.contains("collapsed"),
      visible: panel.offsetParent !== null && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight,
    };
  });
  assert(advancedCollapsed === true, "(precondition) Advanced starts collapsed");
  assert(!shown.advancedCollapsed && !shown.panelCollapsed && shown.visible, `choosing a panel expands it and brings it into view (got ${JSON.stringify(shown)})`);
});

test("single-key commands: off by default ('e' does nothing); on, E opens Extrude, never from a field", async (page) => {
  await populate(page);
  await blurAll(page);
  await page.keyboard.press("e");
  await sleep(150);
  assert((await activeOpName(page)) === null, `with the setting off, 'e' opens nothing (got ${await activeOpName(page)})`);
  await page.keyboard.press("Shift+R");
  await page.keyboard.press("q");
  assert((await page.evaluate(() => document.getElementById("measure-toggle")?.getAttribute("aria-checked"))) === "false", "…and 'q' does not toggle Measure mode");
  // The reference still shows the key, marked as inactive.
  await page.keyboard.press("Control+K");
  await page.keyboard.type("extrude");
  const off = (await paletteRows(page))[0];
  assert(off?.label === "Extrude" && off.key === "E" && off.keyOff, `the search lists the key but marks it off (got ${JSON.stringify(off)})`);
  await page.keyboard.press("Escape");

  await setSingleKeys(page, true);
  await blurAll(page);
  await page.keyboard.press("Shift+R");
  assert(/No previous command/.test(await page.evaluate(() => document.getElementById("status")?.textContent ?? "")), "Shift+R with nothing to repeat says so");
  await page.keyboard.press("e");
  await sleep(200);
  assert((await activeOpName(page)) === "Extrude", `with the setting on, 'e' opens the Extrude form (got ${await activeOpName(page)})`);

  await page.focus("#cmdbar-input");
  await page.keyboard.press("f");
  await sleep(150);
  assert((await page.inputValue("#cmdbar-input")) === "f" && (await activeOpName(page)) === "Extrude", "typing 'f' in a field types it and opens no form");
  await page.fill("#cmdbar-input", "");
  await blurAll(page);

  await page.keyboard.press("Control+e");
  assert((await activeOpName(page)) === "Extrude", "Ctrl+E is not a command key");
  await page.keyboard.press("f");
  await sleep(150);
  assert((await activeOpName(page)) === "Fillet", `'f' opens Fillet (got ${await activeOpName(page)})`);
  await page.keyboard.press("q");
  assert((await page.evaluate(() => document.getElementById("measure-toggle")?.getAttribute("aria-checked"))) === "true", "'q' toggles Measure mode");
  await page.keyboard.press("q");

  // The view snaps are not letter commands: digits and 'i' open no form.
  await page.keyboard.press("3");
  await page.keyboard.press("i");
  await sleep(150);
  assert((await activeOpName(page)) === "Fillet", "the view-snap keys (3, i) open no form and change no command");
});

test("command search: a B-rep-only op is refused on a mesh source", async (page) => {
  await openStl(page);
  await setSingleKeys(page, true);
  await blurAll(page);
  await page.keyboard.press("f");
  await sleep(150);
  assert((await activeOpName(page)) === null, "'f' opens no Fillet form on a mesh source");
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/not available/i.test(status), `…and says why (got ${JSON.stringify(status)})`);
  await page.keyboard.press("Control+K");
  await page.keyboard.type("fillet");
  const row = (await paletteRows(page))[0];
  assert(row?.label === "Fillet", "Fillet is still listed");
  assert(await page.evaluate(() => document.querySelector("#cmd-palette-list .cmd-row")?.classList.contains("disabled") ?? false), "…marked disabled");
});

test("command bar: a typed op the kernel skips reports it on the bar", async (page) => {
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  const before = await sentCount(page, "editsChanged");
  await typeCommand(page, 'translate {"targets":["solid-0"],"vec":[1,0,0]}');
  assert((await sentCount(page, "editsChanged")) === before + 1, "precondition: the op was pushed");
  const count = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged").ops.length);
  // The host's replay reports a graceful skip for exactly that op.
  const outcomes = Array.from({ length: count }, (_, i) =>
    i === count - 1
      ? { index: i, kind: "translate", applied: false, diagnostic: "none of the target ids resolve to a solid" }
      : { index: i, kind: "x", applied: true }
  );
  await page.evaluate((o) => window.postMessage({ ...window.__lastGeometry, opOutcomes: o }, "*"), outcomes);
  await sleep(500);
  const msg = await cmdMessage(page);
  assert(/translate was skipped: none of the target ids/.test(msg), `a skipped typed op is reported on the bar (got ${JSON.stringify(msg)})`);
});

test("report issue: a ⚠ row button, the File menu and a kernel-crash error all post reportIssueRequest", async (page) => {
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  await typeCommand(page, 'translate {"targets":["solid-0"],"vec":[1,0,0]}');
  const count = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged").ops.length);
  const outcomes = Array.from({ length: count }, (_, i) =>
    i === count - 1 ? { index: i, kind: "translate", applied: false, diagnostic: "none of the target ids resolve to a solid" } : { index: i, kind: "x", applied: true });
  await page.evaluate((o) => window.postMessage({ ...window.__lastGeometry, opOutcomes: o }, "*"), outcomes);
  await sleep(400);
  const buttons = await page.evaluate(() => document.querySelectorAll(".edit-report").length);
  assert(buttons === 1, `exactly the one skipped row offers Report… (got ${buttons})`);
  await page.evaluate(() => document.querySelector(".edit-report").click());
  const req = await lastSent(page, "reportIssueRequest");
  assert(req && req.opIndex === count - 1, `the row button names its op (got ${JSON.stringify(req)})`);

  const before = await sentCount(page, "reportIssueRequest");
  await page.evaluate(() => document.getElementById("menu-report-issue").click());
  const menuReq = await lastSent(page, "reportIssueRequest");
  assert((await sentCount(page, "reportIssueRequest")) === before + 1 && menuReq.opIndex === undefined, "the File-menu entry posts a bare request");

  await post(page, { type: "error", message: "Fillet radius too large" });
  await sleep(100);
  assert(await page.evaluate(() => document.getElementById("status-report-issue") === null), "an ordinary error offers no report button");
  await post(page, { type: "error", message: "kernel worker exited unexpectedly (code=1, signal=null)" });
  await sleep(100);
  assert(await page.evaluate(() => document.getElementById("status-report-issue")?.offsetParent !== null), "a kernel crash shows the Report issue… button");
  await page.evaluate(() => document.getElementById("status-report-issue").click());
  const crash = await lastSent(page, "reportIssueRequest");
  assert(/kernel worker exited/.test(crash?.error ?? ""), `...which carries the crash message (got ${JSON.stringify(crash)})`);
});

test("command bar: the row sits above the status bar, the canvas ends above it, and the dock and toast clear it", async (page) => {
  await populate(page);
  const geo = () =>
    page.evaluate(() => {
      const r = (id) => { const b = document.getElementById(id)?.getBoundingClientRect(); return b ? { top: b.top, bottom: b.bottom, height: b.height } : null; };
      return { cmd: r("cmdbar"), status: r("statusbar"), app: r("app"), dock: r("view-controls"), vh: window.innerHeight, rendered: document.getElementById("cmdbar")?.offsetParent !== null };
    });
  for (const width of [1360, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await sleep(250);
    const g = await geo();
    assert(g.rendered, "the command bar is genuinely rendered");
    assert(Math.abs(g.cmd.bottom - g.status.top) < 1.5, `at ${width}px the bar sits directly above the status bar (cmd bottom ${g.cmd.bottom.toFixed(1)}, status top ${g.status.top.toFixed(1)})`);
    assert(g.app.bottom <= g.cmd.top + 1, `at ${width}px the canvas ends where the command bar begins (app bottom ${g.app.bottom.toFixed(1)}, cmd top ${g.cmd.top.toFixed(1)})`);
    assert(g.dock.bottom <= g.cmd.top, `at ${width}px the dock clears the command bar (dock bottom ${g.dock.bottom.toFixed(1)}, cmd top ${g.cmd.top.toFixed(1)})`);
  }
});

/**
 * N. Selection-groups context menu — the query-filter predicates reached by
 * right-click instead of by composing a query.
 */
test("context menu: right-clicking geometry offers groups with member counts", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");

  const menuShown = () =>
    page.evaluate(() => document.getElementById("context-menu")?.offsetParent !== null);
  assert((await menuShown()) === false, "the context menu is not rendered before a right-click");

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);

  assert((await menuShown()) === true, "right-clicking a face opens the context menu");

  const rows = await page.evaluate(() =>
    [...document.querySelectorAll("#context-menu button:not(#ctx-pin-note):not(#ctx-pin-symbol):not(#ctx-copy-reference):not(#ctx-look-at-face):not(#ctx-grow-face):not(#ctx-similar-face)")].map((b) => b.textContent)
  );
  assert(rows.length > 0, `the menu offers at least one group (got ${JSON.stringify(rows)})`);
  assert(
    rows.every((r) => /\d+$/.test(r ?? "")),
    `every group row carries a member count (got ${JSON.stringify(rows)})`
  );
  // The counts are what make the menu worth having over the filter form: a
  // group of one would be indistinguishable from the click itself.
  assert(
    rows.every((r) => Number((r ?? "").match(/(\d+)$/)?.[1] ?? "0") > 1),
    `no group offers a count of 1 (got ${JSON.stringify(rows)})`
  );

  // Escape dismisses without selecting.
  await page.keyboard.press("Escape");
  await sleep(150);
  assert((await menuShown()) === false, "Escape closes the context menu");
});

test("context menu: choosing a group selects exactly the members it advertised", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);

  const advertised = await page.evaluate(() => {
    const b = document.querySelector("#context-menu button:not(#ctx-pin-note):not(#ctx-pin-symbol):not(#ctx-copy-reference):not(#ctx-look-at-face):not(#ctx-grow-face):not(#ctx-similar-face)");
    return b ? Number(b.textContent.match(/(\d+)$/)?.[1] ?? "0") : null;
  });
  assert(advertised !== null && advertised > 1, `the first group advertises a count (got ${advertised})`);

  await page.evaluate(() => document.querySelector("#context-menu button:not(#ctx-pin-note):not(#ctx-pin-symbol):not(#ctx-copy-reference):not(#ctx-look-at-face):not(#ctx-grow-face):not(#ctx-similar-face)")?.click());
  await sleep(300);

  // The status line reports what was actually selected — it must agree with
  // the count the row promised, or the preview is lying about the outcome.
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(
    status.includes(`Selected ${advertised}`),
    `selecting the group selects exactly the advertised ${advertised} (status: ${JSON.stringify(status)})`
  );
  const closed = await page.evaluate(() => document.getElementById("context-menu")?.offsetParent === null);
  assert(closed, "choosing a group closes the menu");
});

test("context menu: volume mode says why it has no groups instead of showing a blank menu", async (page) => {
  // Volume/point HAVE a filter-form vocabulary now, but the menu's rows are
  // reference-driven and neither mode has reference-shaped rows yet.
  // An empty menu would read as a bug.
  await populate(page);
  await enablePicking(page, "volume");

  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);

  const text = await page.evaluate(() => {
    const el = document.getElementById("context-menu");
    return el && el.offsetParent !== null ? el.textContent : null;
  });
  assert(
    text !== null && /Surf and Line/.test(text),
    `volume mode explains that groups apply to Surf/Line (got ${JSON.stringify(text)})`
  );
});

/**
 * N2. Pin note (roadmap Tier 1 "Parity gaps") — the interactive half of
 * pin_annotation's `tool: "note"`. A note pinned here must post the same
 * sidecar record shape the MCP tool writes (so get_state reads it back), and a
 * note the tool wrote must render in the Saved list (the reverse direction).
 */
test("context menu: Pin note writes a note annotation and the Saved list shows it", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  const rightClick = async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    await sleep(250);
  };
  const noteCount = () =>
    page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "annotationsChanged").length);

  await rightClick();
  const hasRow = await page.evaluate(() => document.getElementById("ctx-pin-note")?.textContent ?? null);
  assert(hasRow === "Pin note…", `the context menu offers Pin note… (got ${JSON.stringify(hasRow)})`);

  // Escape cancels: no annotation written.
  const before = await noteCount();
  await page.evaluate(() => document.getElementById("ctx-pin-note")?.click());
  await sleep(100);
  assert(await page.evaluate(() => document.activeElement?.id === "ctx-note-input"), "the note field takes focus");
  await page.keyboard.type("discard me");
  await page.keyboard.press("Escape");
  await sleep(150);
  assert((await noteCount()) === before, "Escape cancels without writing an annotation");

  await rightClick();
  await page.evaluate(() => document.getElementById("ctx-pin-note")?.click());
  await sleep(100);
  await page.keyboard.type("Check this fillet");
  await page.keyboard.press("Enter");
  await sleep(200);
  const posted = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "annotationsChanged") ?? null);
  const note = posted?.annotations?.find((a) => a.tool === "note");
  assert(note && note.text === "Check this fillet", `Enter posts a note annotation (got ${JSON.stringify(note)})`);
  assert(
    note && note.linePoints.length === 0 && note.surfaces.length === 1 && /^face-\d+$/.test(note.surfaces[0]) &&
      note.anchorPoint.every((n) => Number.isFinite(n)) && note.tolerance === undefined,
    `the note anchors to the clicked face at a finite point, with no line or band (got ${JSON.stringify(note)})`
  );
  const closed = await page.evaluate(() => document.getElementById("context-menu")?.offsetParent === null);
  assert(closed, "pinning closes the menu");
  const listed = await page.evaluate(() => [...document.querySelectorAll("#annotations-list .annotation-row-text")].map((e) => e.textContent));
  assert(listed.includes("Note: Check this fillet"), `the Saved list shows the note (got ${JSON.stringify(listed)})`);

  // Reverse direction: a note the MCP tool wrote renders too (silent load).
  const mcpNote = {
    id: "ann-mcp-1", tool: "note", text: "From the agent", anchorPoint: [0, 0, 0], linePoints: [],
    volumes: [], surfaces: [note.surfaces[0]], lines: [], points: [],
  };
  await post(page, { type: "annotations", annotations: [note, mcpNote] });
  await sleep(200);
  const listed2 = await page.evaluate(() => [...document.querySelectorAll("#annotations-list .annotation-row-text")].map((e) => e.textContent));
  assert(listed2.includes("Note: From the agent"), `an MCP-pinned note renders in the Saved list (got ${JSON.stringify(listed2)})`);
});

/**
 * N2b. Pin symbol (roadmap "Weld and surface-finish symbols") — the interactive
 * half of pin_annotation's `weld` and `finish` tools: same record, and the Saved
 * list names a symbol that the tool wrote.
 */
test("context menu: Pin weld or finish symbol writes the symbol and the Saved list names it", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  const openForm = async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    await sleep(250);
    await page.evaluate(() => document.getElementById("ctx-pin-symbol")?.click());
    await sleep(100);
  };
  const posted = () => page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "annotationsChanged")?.annotations ?? []);
  const shown = () => page.evaluate(() => ["side", "length", "tail", "around"].map((f) => document.getElementById(`ctx-symbol-${f}`).offsetParent !== null));

  await openForm();
  assert(await page.evaluate(() => document.activeElement?.id === "ctx-symbol-type"), "the symbol field takes focus");
  assert((await page.inputValue("#ctx-symbol-type")) === "machined", "a face starts with a machined finish");
  assert((await shown()).every((v) => !v), "a finish has no weld fields");
  await page.keyboard.press("Escape");
  await sleep(150);
  assert((await posted()).length === 0, "Escape cancels without writing an annotation");

  await openForm();
  await page.fill("#ctx-symbol-text", "Ra 3.2");
  await page.keyboard.press("Enter");
  await sleep(200);
  const finish = (await posted()).find((a) => a.tool === "finish");
  assert(
    finish && finish.text === "Ra 3.2" && JSON.stringify(finish.symbol) === '{"type":"machined"}' && finish.surfaces.length === 1 && finish.linePoints.length === 0,
    `Enter pins the finish to the clicked face (got ${JSON.stringify(finish)})`
  );

  await openForm();
  await page.selectOption("#ctx-symbol-type", "fillet");
  assert((await shown()).every((v) => v), "a weld shows its own fields");
  await page.fill("#ctx-symbol-text", "a5");
  await page.selectOption("#ctx-symbol-side", "both");
  await page.fill("#ctx-symbol-tail", "135");
  await page.check("#ctx-symbol-around");
  await page.click("#ctx-symbol-pin");
  await sleep(200);
  const weld = (await posted()).find((a) => a.tool === "weld");
  assert(
    weld && weld.text === "a5" && JSON.stringify(weld.symbol) === '{"type":"fillet","side":"both","allAround":true,"tail":"135"}',
    `the button pins the weld with its side, tail and circle (got ${JSON.stringify(weld)})`
  );
  assert(await page.evaluate(() => document.getElementById("context-menu")?.offsetParent === null), "pinning closes the menu");
  const listed = () => page.evaluate(() => [...document.querySelectorAll("#annotations-list .annotation-row-text")].map((e) => e.textContent));
  assert(
    JSON.stringify(await listed()) === JSON.stringify(["Machined finish Ra 3.2", "Fillet weld a5, both sides, all around, 135"]),
    `the Saved list names both symbols (got ${JSON.stringify(await listed())})`
  );

  const fromTool = { id: "ann-mcp-2", tool: "weld", text: "", symbol: { type: "v" }, anchorPoint: [0, 0, 0], linePoints: [], volumes: [], surfaces: finish.surfaces, lines: [], points: [] };
  await post(page, { type: "annotations", annotations: [fromTool] });
  await sleep(200);
  assert(JSON.stringify(await listed()) === '["V-groove weld"]', `an MCP-pinned symbol renders in the Saved list (got ${JSON.stringify(await listed())})`);
});

/**
 * N3. Copy reference (roadmap "Quotable entity references for agent chats"). The
 * MCP server cannot see the selection, so the context menu puts a paste-ready
 * line on the clipboard: workspace-relative file, the entity id, and the length
 * of the op list the id is valid against. Facts ride along only when the
 * inspector already fetched them for THIS entity at THIS op count.
 */
test("context menu: Copy reference quotes file#id and the op count it is valid for", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  await page.evaluate(() => {
    window.__clip = null;
    navigator.clipboard.writeText = async (t) => { window.__clip = t; };
  });
  await post(page, { type: "documentInfo", name: "bull.stp", path: "/abs/work/examples/STP/bull.stp", relativePath: "examples/STP/bull.stp", format: "step", dirty: false, unsavedEdits: 0 });
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);
  const label = await page.evaluate(() => document.getElementById("ctx-copy-reference")?.textContent ?? null);
  assert(label === "Copy reference", `the menu offers Copy reference (got ${JSON.stringify(label)})`);
  await page.evaluate(() => document.getElementById("ctx-copy-reference")?.click());
  await sleep(250);
  const clip = await page.evaluate(() => window.__clip);
  assert(
    typeof clip === "string" && /^examples\/STP\/bull\.stp#face-\d+ \(valid for \d+ ops?\)$/.test(clip),
    `the copied line is file#id plus the op count (got ${JSON.stringify(clip)})`
  );
  assert(!clip.includes("/abs/work"), "the reference quotes the workspace-relative path, not the absolute one");
  const closed = await page.evaluate(() => document.getElementById("context-menu")?.offsetParent === null);
  assert(closed, "copying closes the menu");
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Copied reference/.test(status), `the status line confirms the copy (got ${JSON.stringify(status)})`);
});

test("context menu: Copy reference appends a stored query for a face produced by the last op", async (page) => {
  await page.evaluate(() => {
    window.__lastGeometry = null;
    window.addEventListener("message", (e) => {
      if (e.data?.type === "geometry") window.__lastGeometry = e.data;
    });
  });
  await populate(page);
  await enablePicking(page, "surface");
  await page.evaluate(() => {
    window.__clip = null;
    navigator.clipboard.writeText = async (t) => { window.__clip = t; };
  });
  await post(page, { type: "documentInfo", name: "bull.stp", path: "/abs/work/a.stp", relativePath: "a.stp", format: "step", dirty: false, unsavedEdits: 0 });
  const box = await viewportBox(page);
  const copyOnce = async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    await sleep(250);
    await page.evaluate(() => document.getElementById("ctx-copy-reference")?.click());
    await sleep(400);
    return page.evaluate(() => window.__clip);
  };
  const plain = await copyOnce();
  const id = /#(face-\d+)/.exec(plain ?? "")?.[1];
  assert(!!id && !/ query /.test(plain), `control: with no bucket the reference has no query (got ${JSON.stringify(plain)})`);
  // Inject a bucket naming the clicked face, and answer the synthesize request like the host would.
  await page.evaluate(() => {
    const seen = new Set();
    setInterval(() => {
      for (const m of window.__sent ?? []) {
        if (m.type !== "selectorSynthesizeRequest" || seen.has(m.requestId)) continue;
        seen.add(m.requestId);
        window.postMessage({ type: "selectorSynthesizeResult", requestId: m.requestId, results: m.entityIds.map((entityId) => ({ entityId, query: { kind: "bucket", op: m.op, role: m.role, index: 0 }, kind: "extrude" })) }, "*");
      }
    }, 30);
  });
  await page.evaluate((faceId) => window.postMessage({ ...window.__lastGeometry, opBuckets: [{ op: 0, kind: "extrude", roles: { side: [faceId] } }] }, "*"), id);
  await sleep(250);
  await page.evaluate(() => { window.__clip = null; });
  const withQuery = await copyOnce();
  assert(typeof withQuery === "string" && withQuery.includes(`#${id}`) && / — query \{.*"role":"side".*\}$/.test(withQuery), `the reference carries the stored query (got ${JSON.stringify(withQuery)})`);
  const req = await page.evaluate(() => window.__sent.findLast((x) => x.type === "selectorSynthesizeRequest"));
  assert(req?.op === 0 && req.role === "side" && req.entityIds.length === 1, `one synthesize request for the (op, role) group (got ${JSON.stringify(req)})`);
});

// ── Collapsible sidebar sections ──────────────────────────────────────────
//
// The chevrons, the collapse geometry, and the `.view.json` round trip. The
// geometry assertions are the point: a `.collapsed` rule that hid the header
// too, or one that left a `flex: 1` panel still claiming its share of the
// column, would both look "collapsed" to a class-name assertion.

test("collapse: every sidebar section has a working chevron", async (page) => {
  await populate(page);
  const panels = [
    "tree-panel", "parts-panel", "simulation-panel", "edits-panel", "scad-panel", "meshing-panel",
    "advanced-group",
    "mass-panel",
    "clash-panel", "rules-panel", "assembly-panel", "brep-health-panel", "small-features-panel", "feature-sizes-panel", "surface-tools-panel",
    "mesh-health-panel", "region-fit-panel", "primitives-panel", "macros-panel", "standard-parts-panel",
  ];
  const missing = await page.evaluate(
    (ids) => ids.filter((id) => !document.querySelector(`#${id} > .panel-header > .panel-chevron`)),
    panels
  );
  assert(missing.length === 0, `all ${panels.length} sections have a chevron (missing: ${JSON.stringify(missing)})`);

  // The chevron must be a SIBLING of the title, never a child — TreePanel
  // overwrites `#tree-title.textContent` on every render and would wipe it.
  const chevronSurvivesTreeRender = await page.evaluate(
    () => document.querySelector("#tree-header > .panel-chevron") !== null &&
          document.querySelector("#tree-title .panel-chevron") === null
  );
  assert(chevronSurvivesTreeRender, "the tree chevron is a sibling of #tree-title, not nested inside it");
});

test("collapse: collapsing hides the body but keeps the header, and frees the column", async (page) => {
  await populate(page);
  // #parts-panel is one of the two `flex: 1` panels — the case where a
  // missing `flex: 0 0 auto` would leave a collapsed header still eating
  // vertical space even though its body is hidden.
  const before = await page.evaluate(() => document.getElementById("parts-panel").getBoundingClientRect().height);
  await page.click("#parts-header > .panel-chevron");
  const after = await page.evaluate(() => {
    const panel = document.getElementById("parts-panel");
    const header = document.getElementById("parts-header");
    const body = document.getElementById("parts-body");
    return {
      panelH: panel.getBoundingClientRect().height,
      headerH: header.getBoundingClientRect().height,
      bodyH: body.getBoundingClientRect().height,
      collapsed: panel.classList.contains("collapsed"),
      chevron: header.querySelector(".panel-chevron").getAttribute("aria-expanded"),
    };
  });
  assert(after.collapsed, "the panel gained the .collapsed class");
  assert(after.headerH > 0, `the header stays visible (${after.headerH.toFixed(1)}px)`);
  assert(after.bodyH === 0, `the body is hidden (${after.bodyH.toFixed(1)}px)`);
  assert(
    after.panelH < before && Math.abs(after.panelH - after.headerH) < 2,
    `the panel shrank to just its header (${before.toFixed(1)} → ${after.panelH.toFixed(1)}px, header ${after.headerH.toFixed(1)}px)`
  );
  assert(after.chevron === "false", "aria-expanded reflects the collapsed state");

  await page.click("#parts-header > .panel-chevron");
  const restored = await page.evaluate(() => ({
    bodyH: document.getElementById("parts-body").getBoundingClientRect().height,
    collapsed: document.getElementById("parts-panel").classList.contains("collapsed"),
  }));
  assert(!restored.collapsed && restored.bodyH > 0, "clicking again expands it back");
});

test("collapse: hides EVERY body sibling, not just #x-body", async (page) => {
  await populate(page);
  // #meshing-panel has four (progress/body/status/quality) and is the reason
  // the CSS uses `> :not(.panel-header)` rather than naming `#x-body`.
  await page.click("#meshing-header > .panel-chevron");
  const visible = await page.evaluate(() =>
    Array.from(document.getElementById("meshing-panel").children)
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => el.id || el.className)
  );
  assert(
    visible.length === 1 && visible[0] === "meshing-header",
    `only the header remains visible (got ${JSON.stringify(visible)})`
  );
});

test("advanced: the group ships collapsed, hides its eleven children, and opens on its chevron", async (page) => {
  await populate(page);

  // Collapsed by default is the entire point: the sidebar's top level should
  // hold only the four sections that EDIT the document.
  const shut = await page.evaluate(() => {
    const ids = [
      "mass-panel", "clash-panel", "rules-panel", "assembly-panel", "brep-health-panel", "small-features-panel", "feature-sizes-panel", "mesh-health-panel", "surface-tools-panel", "region-fit-panel",
      "primitives-panel", "passages-panel", "printability-panel", "draft-panel", "curvature-panel", "sheet-panel", "symmetry-panel", "macros-panel", "standard-parts-panel",
    ];
    return {
      collapsed: document.getElementById("advanced-group").classList.contains("collapsed"),
      bodyShown: document.getElementById("advanced-body").offsetParent !== null,
      headerShown: document.getElementById("advanced-header").offsetParent !== null,
      anyChildShown: ids.some((id) => document.getElementById(id)?.offsetParent != null),
      // The four that stay top-level must NOT have been swept into the group.
      topLevel: ["tree-panel", "parts-panel", "edits-panel", "meshing-panel"].every(
        (id) => !document.getElementById("advanced-body").contains(document.getElementById(id))
      ),
    };
  });
  assert(shut.collapsed, "the group starts collapsed");
  assert(shut.headerShown, "its header is still visible while collapsed");
  assert(!shut.bodyShown, "its body is hidden while collapsed");
  assert(!shut.anyChildShown, "none of the children render while it is collapsed");
  assert(shut.topLevel, "Components/Parts/Edits/FE Mesh stayed OUT of the group");

  // The badge must report availability, not the raw child count: on this
  // B-rep fixture Mesh Health and Region fit gate themselves out (Surface Tools shows for STEP).
  const badge = await page.evaluate(() => document.getElementById("advanced-count").textContent.trim());
  assert(badge === "17 of 20", `the badge counts only the available children (got ${JSON.stringify(badge)})`);

  await openAdvanced(page);
  const open = await page.evaluate(() => ({
    collapsed: document.getElementById("advanced-group").classList.contains("collapsed"),
    mass: document.getElementById("mass-panel").offsetParent !== null,
    macros: document.getElementById("macros-panel").offsetParent !== null,
    // Still gated — opening the group must not reveal an ineligible section.
    meshHealth: document.getElementById("mesh-health-panel").offsetParent !== null,
    subheads: Array.from(document.querySelectorAll("#advanced-body .advanced-subhead")).map((n) =>
      n.textContent.trim()
    ),
  }));
  assert(!open.collapsed, "the chevron expands the group");
  assert(open.mass && open.macros, "its eligible children render once open");
  assert(!open.meshHealth, "a source-gated child stays hidden even with the group open");
  assert(
    eq(open.subheads, ["Analysis", "Library"]),
    `the children are grouped under two subheads (got ${JSON.stringify(open.subheads)})`
  );
});

test("collapse: state is saved to and restored from view state", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await sleep(700); // let the group's own autosave land before __sent is cleared
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#mass-header > .panel-chevron");
  await sleep(900); // VIEW_SAVE_DEBOUNCE_MS is 500

  const saved = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1) ?? null
  );
  assert(saved !== null, "collapsing posts a viewChanged (no camera moved, so the toggle must ask for it)");
  assert(
    saved !== null && eq(saved.view.collapsedPanels, ["mass-panel"]),
    `the saved view state names the collapsed section (got ${JSON.stringify(saved?.view?.collapsedPanels)})`
  );

  // Restore: a viewState post must apply the set wholesale — and must NOT
  // echo a save back, or reopening a document would rewrite the sidecar it
  // just read.
  await page.evaluate(() => (window.__sent.length = 0));
  await post(page, {
    type: "viewState",
    view: {
      viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false,
      displayMode: "shaded", clip: null, collapsedPanels: ["edits-panel", "macros-panel"],
    },
  });
  await sleep(900);
  const state = await page.evaluate(() => ({
    mass: document.getElementById("mass-panel").classList.contains("collapsed"),
    edits: document.getElementById("edits-panel").classList.contains("collapsed"),
    macros: document.getElementById("macros-panel").classList.contains("collapsed"),
    // `applyViewState` also reframes the camera, and that legitimately fires
    // `onViewChanged` → `scheduleViewSave` — an echo that predates collapse
    // state entirely. So the property worth asserting is not "no echo" but
    // that any echo carries the JUST-RESTORED set: `getCollapsed()` reads the
    // live DOM, so a handle that cached a stale list (or a `setCollapsed`
    // that only moved the class) would write the OLD set straight back over
    // the sidecar it just read.
    echo: ((window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1) ?? null)?.view?.collapsedPanels ?? null,
  }));
  assert(state.edits && state.macros, "the restored sections collapsed");
  assert(!state.mass, "a section absent from the restored set expanded again");
  assert(
    state.echo === null || eq(state.echo, ["edits-panel", "macros-panel"]),
    `any autosave echoed after a restore carries the restored set, never the pre-restore one (got ${JSON.stringify(state.echo)})`
  );
});

// ── Ribbon command strip (roadmap "Ribbon command strip") ─────────────────
//
// The pure half (single source with the op catalog, overflow planning, the
// sidecar fields) is unit-tested in `ribbon.test.ts` / `opCatalog.test.ts` /
// `viewStateSidecar.test.ts`. What needs the real bundle is RENDERED visibility:
// every group of every tab actually on screen at a wide width, the More menu
// carrying whatever does not fit at a narrow one, the overflow never leaving a
// button half-clipped, and the persisted state round trip. Visibility is
// asserted through `offsetParent` + a real box, never the `hidden` attribute:
// `#ribbon-more-wrap`, `.ribbon-btn` and `.ribbon-group` all carry an author
// `display` rule that would silently beat the UA's `[hidden]`.

const RIBBON_GROUPS = {
  view: ["Navigate", "Display", "Show", "Layout", "Markup", "Capture"],
  model: ["Primitives", "Sketch", "Features", "Modify", "Combine", "Arrange"],
  inspect: ["Measure", "Analysis"],
  mesh: ["Repair", "FE mesh", "Repair & fit", "Surface"],
  export: ["Model", "Drawings", "Mesh"],
};

/** What is on screen in the ribbon right now: per-group and per-button rendered state, the More menu, geometry. */
const ribbonSnapshot = (page) => page.evaluate(() => {
  const rendered = (el) => { if (!el || el.offsetParent === null) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const ribbon = document.getElementById("ribbon");
  const groupsEl = document.getElementById("ribbon-groups");
  const gr = groupsEl.getBoundingClientRect();
  const groups = [...document.querySelectorAll("#ribbon-groups .ribbon-group")].map((g) => ({
    title: g.dataset.group, visible: rendered(g),
    visibleButtons: [...g.querySelectorAll(".ribbon-btn")].filter(rendered).length,
    buttons: g.querySelectorAll(".ribbon-btn").length,
  }));
  const strip = [...document.querySelectorAll("#ribbon-groups .ribbon-btn")];
  const menuRows = [...document.querySelectorAll("#ribbon-more-dropdown .ribbon-more-item:not(.ribbon-more-section)")];
  return {
    tab: document.querySelector("#ribbon-tabs .ribbon-tab.active")?.dataset.tab ?? null,
    selected: [...document.querySelectorAll("#ribbon-tabs .ribbon-tab")].filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.dataset.tab),
    groups,
    stripVisible: strip.filter(rendered).map((b) => b.dataset.item),
    stripTotal: strip.length,
    // A rendered button must lie wholly inside the strip: a half-clipped one is a planner bug.
    clipped: strip.filter(rendered).filter((b) => b.getBoundingClientRect().right > gr.right + 1).map((b) => b.dataset.item),
    menuItems: menuRows.map((b) => b.dataset.item),
    moreRendered: rendered(document.getElementById("ribbon-more-wrap")) && rendered(document.getElementById("ribbon-more")),
    menuOpen: rendered(document.getElementById("ribbon-more-dropdown")),
    height: Math.round(ribbon.getBoundingClientRect().height),
    labelsRendered: strip.filter(rendered).some((b) => rendered(b.querySelector(".ribbon-label"))),
    // The ribbon's OWN overflow. (The whole page overflows at 360px for reasons that predate the strip:
    // the status bar and dock are wider than that.)
    ribbonOverflowX: ribbon.scrollWidth > ribbon.clientWidth + 1 || [...ribbon.querySelectorAll("*")].some((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > document.documentElement.clientWidth + 1),
  };
});
const openRibbonTab = async (page, tab) => { await page.click(`#ribbon-tab-${tab}`); await sleep(120); };

test("ribbon: every tab's groups are rendered at a wide width, and the More menu takes the rest when narrow", async (page) => {
  await populate(page);
  await page.setViewportSize({ width: 1900, height: 900 });
  await sleep(250);
  const first = await ribbonSnapshot(page);
  assert(first.tab === "model" && eq(first.selected, ["model"]), `the strip opens on Model with exactly one tab selected (got ${JSON.stringify(first.selected)})`);
  assert(first.height === 89, `the strip is a fixed 89px tall with labels (got ${first.height})`);

  // Wide: every tab fits completely — every group on screen, no More button.
  for (const [tab, titles] of Object.entries(RIBBON_GROUPS)) {
    await openRibbonTab(page, tab);
    const s = await ribbonSnapshot(page);
    assert(s.tab === tab && eq(s.selected, [tab]), `${tab}: the tab is selected (got ${JSON.stringify(s.selected)})`);
    assert(eq(s.groups.map((g) => g.title), titles), `${tab}: renders its groups ${JSON.stringify(titles)} (got ${JSON.stringify(s.groups.map((g) => g.title))})`);
    assert(s.groups.every((g) => g.visible && g.visibleButtons === g.buttons && g.buttons > 0), `${tab}: every group and every button is rendered at 1900px (got ${JSON.stringify(s.groups.filter((g) => !g.visible || g.visibleButtons !== g.buttons))})`);
    assert(!s.moreRendered && s.menuItems.length === 0, `${tab}: no More button when everything fits`);
    assert(s.clipped.length === 0, `${tab}: nothing is half-clipped (got ${JSON.stringify(s.clipped)})`);
    assert(s.labelsRendered, `${tab}: buttons show their labels`);
  }

  // The short bar: Model carries its everyday ops only, and fits an ordinary window.
  await page.setViewportSize({ width: 1280, height: 900 });
  await sleep(250);
  await openRibbonTab(page, "model");
  const model = await ribbonSnapshot(page);
  assert(model.stripTotal === 18 && !model.moreRendered, `model: 18 everyday ops fit at 1280px (got ${model.stripTotal}, More ${model.moreRendered})`);

  // Narrow: every tab overflows (Mesh needs ~400px) and the partition invariant holds on each.
  await page.setViewportSize({ width: 360, height: 900 });
  await sleep(300);
  for (const tab of ["view", "model", "inspect", "mesh", "export"]) {
    await openRibbonTab(page, tab);
    const s = await ribbonSnapshot(page);
    if (tab === "mesh" || tab === "export") { assert(!s.clipped.length && s.stripVisible.length + s.menuItems.length === s.stripTotal, `${tab} @360px: the short bar needs little or no More menu`); continue; }
    assert(s.moreRendered, `${tab} @360px: the More ▸ button is rendered`);
    assert(s.menuItems.length > 0 && s.stripVisible.length + s.menuItems.length === s.stripTotal, `${tab} @360px: every button is in the strip XOR the menu (${s.stripVisible.length} + ${s.menuItems.length} vs ${s.stripTotal})`);
    assert(s.clipped.length === 0, `${tab} @360px: nothing is half-clipped (got ${JSON.stringify(s.clipped)})`);
    assert(!s.ribbonOverflowX, `${tab} @360px: nothing in the strip runs past the window edge`);
    assert(!s.groups.some((g) => g.visible && g.visibleButtons === 0), `${tab} @360px: no empty group is left on the strip`);
  }

  const covered = await page.evaluate(() => ["ribbon-tab-view", "ribbon-tab-model", "ribbon-tab-inspect", "ribbon-tab-mesh", "ribbon-tab-export", "select-menu", "ribbon-compact"].filter((id) => {
    const el = document.getElementById(id);
    el.scrollIntoView({ inline: "nearest" });
    const r = el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }));
  assert(covered.length === 0, `@360px: nothing in the tab row covers anything else (covered: ${covered.join(", ")})`);

  // The menu itself: opens visibly, lists the overflowed items under group headings, Escape closes and returns focus.
  await openRibbonTab(page, "inspect");
  await page.click("#ribbon-more");
  await sleep(100);
  const open = await ribbonSnapshot(page);
  assert(open.menuOpen, "clicking More opens the menu (rendered)");
  assert(await page.evaluate(() => document.querySelectorAll("#ribbon-more-dropdown .ribbon-more-head").length > 0 && [...document.querySelectorAll("#ribbon-more-dropdown .ribbon-more-item")].every((b) => b.getBoundingClientRect().width > 0)), "…with group headings and rendered rows");
  await page.keyboard.press("Escape");
  await sleep(80);
  assert(!(await ribbonSnapshot(page)).menuOpen, "Escape closes it");
  assert(await page.evaluate(() => document.activeElement?.id === "ribbon-more"), "…and returns focus to the More button");

  // Back to wide: the overflow dissolves again (resize re-plans, not just the first layout).
  await page.setViewportSize({ width: 1900, height: 900 });
  await sleep(300);
  const back = await ribbonSnapshot(page);
  assert(!back.moreRendered && back.stripVisible.length === back.stripTotal, `Inspect fits again at 1900px (strip ${back.stripVisible.length}/${back.stripTotal}, More ${back.moreRendered})`);
});

test("ribbon: every catalog op is reachable from the strip and opens its form; the Edits grid sits behind its toggle", async (page) => {
  await populate(page);
  await page.setViewportSize({ width: 1900, height: 900 });
  await sleep(250);

  // Reachability: the Edits panel's own button grid is the independent oracle for "every op".
  // Each op is on the bar or in a section list; the Model tab's lists exist from its first drawing.
  const gridLabels = await page.evaluate(() => [...document.querySelectorAll(".op-btn .op-name")].map((n) => n.textContent).sort());
  const ribbonOps = await page.evaluate(() => [...document.querySelectorAll('#ribbon [data-item^="op:"]')].map((b) => [b.dataset.item, b.getAttribute("aria-label") ?? b.querySelector(".ribbon-section-label").textContent]));
  const ribbonIds = [...new Set(ribbonOps.map(([id]) => id))];
  assert(gridLabels.length > 50 && ribbonIds.length === gridLabels.length && ribbonOps.length === ribbonIds.length, `the strip and its lists name each catalog op once (${ribbonOps.length}, ${ribbonIds.length} vs ${gridLabels.length})`);
  const uniq = (a) => [...new Set(a)].sort();
  const ribbonLabels = ribbonOps.map(([, label]) => label);
  assert(eq(uniq(ribbonLabels), uniq(gridLabels)), `…with the same labels (diff ${JSON.stringify(uniq(gridLabels).filter((l) => !ribbonLabels.includes(l)))})`);

  // A wide strip button opens the form without applying anything.
  const before = await sentCount(page, "editsChanged");
  await page.click('#ribbon-groups [data-item="op:addBox"]');
  await sleep(200);
  assert((await activeOpName(page)) === "Box", `clicking Box on the strip opens the Box form (got ${await activeOpName(page)})`);
  assert(await page.evaluate(() => { const p = document.getElementById("edits-params"); return p.children.length > 0 && p.getBoundingClientRect().height > 0; }), "…the parameter form is rendered although the button grid is collapsed");
  assert(await page.evaluate(() => document.querySelector('#ribbon [data-item="op:addBox"]').classList.contains("active") && document.querySelector('#ribbon [data-item="op:addBox"]').getAttribute("aria-pressed") === "true"), "…and the strip button shows pressed");
  assert((await sentCount(page, "editsChanged")) === before, "…without pushing an op");

  // An op behind a section's arrow.
  await page.click('.ribbon-section[data-section="model/Sketch"]');
  await page.click('.ribbon-section-menu:not(.hidden) [data-item="op:addTrapezoidProfile"]');
  await sleep(200);
  assert((await activeOpName(page)) === "Trapezoid", `an op from a section's list opens its form too (got ${await activeOpName(page)})`);
  assert(await page.evaluate(() => document.querySelector(".ribbon-section-menu:not(.hidden)") === null), "…and choosing a row closes the list");

  // A section too narrow for the strip: More opens that section's own list.
  await page.setViewportSize({ width: 360, height: 900 });
  await sleep(300);
  await page.click("#ribbon-more");
  await page.click('#ribbon-more-dropdown .ribbon-more-section[data-section="Modify"]');
  await sleep(150);
  const fromMore = await page.evaluate(() => { const m = document.querySelector(".ribbon-section-menu:not(.hidden)"); const r = m?.getBoundingClientRect(); return { section: m?.dataset.section, inside: !!r && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, focus: m?.contains(document.activeElement) }; });
  assert(fromMore.section === "model/Modify" && fromMore.inside && fromMore.focus, `More leads to a hidden section's list, on screen and focused (got ${JSON.stringify(fromMore)})`);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1900, height: 900 });
  await sleep(250);

  // The grid: collapsed by default (no tab row, no grids), toggle shows it, toggle hides it.
  const gridState = () => page.evaluate(() => {
    const r = (sel) => { const el = document.querySelector(sel); return !!el && el.offsetParent !== null && el.getBoundingClientRect().height > 0; };
    return { tabs: r("#edits-panel .edits-tabs"), grid: r("#edits-panel .edits-tab-content .op-btn"), pressed: document.getElementById("edits-grid-toggle").getAttribute("aria-pressed"), toggle: r("#edits-grid-toggle") };
  });
  let g = await gridState();
  assert(!g.tabs && !g.grid && g.toggle && g.pressed === "false", `the Edits button grid is collapsed by default behind a visible toggle (got ${JSON.stringify(g)})`);
  await page.click("#edits-grid-toggle");
  await sleep(120);
  g = await gridState();
  assert(g.tabs && g.grid && g.pressed === "true", `the toggle brings the tab row and the grid back (got ${JSON.stringify(g)})`);
  await page.click("#edits-grid-toggle");
  await sleep(120);
  g = await gridState();
  assert(!g.tabs && !g.grid && g.pressed === "false", `…and hides them again (got ${JSON.stringify(g)})`);
});

test("ribbon: a toggle button mirrors and drives its target; the canvas clears the strip", async (page) => {
  await populate(page);
  await openRibbonTab(page, "view");
  const gridPressed = () => page.evaluate(() => ({
    target: document.getElementById("grid").getAttribute("aria-checked"),
    btn: document.querySelector('#ribbon [data-item="click:grid"]').getAttribute("aria-pressed"),
  }));
  const start = await gridPressed();
  await page.click('#ribbon [data-item="click:grid"]');
  await sleep(250);
  const after = await gridPressed();
  assert(after.target !== start.target, `clicking Grid on the strip toggles the real #grid control (${start.target} -> ${after.target})`);
  assert(after.btn === after.target, `…and the strip button mirrors it (aria-pressed ${after.btn} vs aria-checked ${after.target})`);
  // Driving the target elsewhere (the View menu) is mirrored too.
  await page.evaluate(() => document.getElementById("grid").click());
  await sleep(250);
  const again = await gridPressed();
  assert(again.btn === again.target && again.target === start.target, `a change made through the View menu reaches the strip (${JSON.stringify(again)})`);

  // Display modes are a 1-of-N segment: the strip's pressed state follows `.active`.
  await page.click('#ribbon [data-item="click:mode-wireframe"]');
  await sleep(250);
  const modes = await page.evaluate(() => ["shaded", "wireframe"].map((m) => document.querySelector(`#ribbon [data-item="click:mode-${m}"]`).getAttribute("aria-pressed")));
  assert(eq(modes, ["false", "true"]), `Wire is pressed and Shaded is not after choosing Wire (got ${JSON.stringify(modes)})`);

  const boxes = await page.evaluate(() => ({ ribbon: document.getElementById("ribbon").getBoundingClientRect().bottom, menubar: document.getElementById("menubar").getBoundingClientRect().bottom, ribbonTop: document.getElementById("ribbon").getBoundingClientRect().top, appTop: document.getElementById("app").getBoundingClientRect().top }));
  assert(Math.abs(boxes.ribbonTop - boxes.menubar) <= 1, `the strip sits directly under the menu bar (${boxes.ribbonTop} vs ${boxes.menubar})`);
  assert(Math.abs(boxes.appTop - boxes.ribbon) <= 1, `the canvas starts at the strip's bottom edge (${boxes.appTop} vs ${boxes.ribbon})`);

  // A target that is unavailable greys its button: the Tree toggle is hidden outside assemblies.
  const tree = await page.evaluate(() => { const t = document.getElementById("tree-toggle"); return { targetHidden: t.style.display === "none", disabled: document.querySelector('#ribbon [data-item="click:tree-toggle"]').disabled }; });
  assert(!tree.targetHidden || tree.disabled, "a button whose target is hidden is disabled");
});

test("ribbon: tab, compact and the Edits grid persist additively in view state and restore from it", async (page) => {
  await populate(page);
  await sleep(700);
  await page.evaluate(() => (window.__sent.length = 0));
  const lastView = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);

  await openRibbonTab(page, "inspect");
  await page.click("#ribbon-compact");
  await page.click("#edits-grid-toggle");
  await sleep(900); // VIEW_SAVE_DEBOUNCE_MS is 500
  let saved = await lastView();
  assert(saved?.ribbonTab === "inspect", `choosing a tab posts a viewChanged naming it (got ${JSON.stringify(saved?.ribbonTab)})`);
  assert(saved?.ribbonCompact === true && saved?.editsGridOpen === true, `…with the compact and open-grid flags (got ${JSON.stringify([saved?.ribbonCompact, saved?.editsGridOpen])})`);

  // Compact is real: labels and group titles are not rendered, the strip is shorter, the toolbar moved up with it.
  const compact = await ribbonSnapshot(page);
  const titles = await page.evaluate(() => [...document.querySelectorAll("#ribbon-groups .ribbon-group-title:not(.ribbon-section), #ribbon-groups .ribbon-section span")].filter((t) => t.offsetParent !== null && t.getBoundingClientRect().height > 0).length);
  assert(!compact.labelsRendered && titles === 0, "compact: button labels and group titles are not rendered");
  assert(compact.height === 63, `compact: the strip is 63px tall (got ${compact.height})`);
  assert(await page.evaluate(() => document.querySelector("#ribbon-groups .ribbon-btn").getAttribute("aria-label")?.length > 0 && document.querySelector("#ribbon-groups .ribbon-btn").title.length > 0), "compact: buttons keep an accessible name and a tooltip");
  assert(await page.evaluate(() => [...document.querySelectorAll("#ribbon-groups .ribbon-section")].every((t) => t.getBoundingClientRect().width > 8)), "compact: each section keeps its arrow");

  // The default tab writes nothing: back to Model, compact and grid off.
  await openRibbonTab(page, "model");
  await page.click("#ribbon-compact");
  await page.click("#edits-grid-toggle");
  await sleep(900);
  saved = await lastView();
  assert(saved && !("ribbonTab" in saved) && !("ribbonCompact" in saved) && !("editsGridOpen" in saved), `defaults are omitted so an untouched sidecar stays byte-stable (got ${JSON.stringify([saved?.ribbonTab, saved?.ribbonCompact, saved?.editsGridOpen])})`);

  // Restore: a viewState post applies tab, compact and grid silently.
  await page.evaluate(() => (window.__sent.length = 0));
  const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };
  await post(page, { type: "viewState", view: { ...baseView, ribbonTab: "mesh", ribbonCompact: true, editsGridOpen: true } });
  await sleep(900);
  const restored = await ribbonSnapshot(page);
  assert(restored.tab === "mesh" && eq(restored.selected, ["mesh"]), `a restored tab is selected (got ${JSON.stringify(restored.selected)})`);
  assert(restored.height === 63 && !restored.labelsRendered, "…and the restored compact preference applies");
  assert(await page.evaluate(() => document.getElementById("edits-grid-toggle").getAttribute("aria-pressed") === "true" && document.querySelector("#edits-panel .edits-tabs").offsetParent !== null), "…and the restored open grid is rendered");
  const echo = await lastView();
  assert(echo === null || (echo.ribbonTab === "mesh" && echo.ribbonCompact === true && echo.editsGridOpen === true), `any autosave echoed after a restore carries the restored state, never the pre-restore one (got ${JSON.stringify([echo?.ribbonTab, echo?.ribbonCompact, echo?.editsGridOpen])})`);

  // A sidecar from a newer build with a tab this build lacks falls back to the default; absent flags reset.
  await post(page, { type: "viewState", view: { ...baseView, ribbonTab: "sketch" } });
  await sleep(500);
  const fallback = await ribbonSnapshot(page);
  assert(fallback.tab === "model" && fallback.height === 89, `an unknown tab id falls back to Model and absent flags reset (got ${fallback.tab}, ${fallback.height}px)`);
});

test("ribbon: two-tone icons paint their accent from the theme in dark and light, and stay monochrome in high contrast", async (page) => {
  await populate(page);
  await page.setViewportSize({ width: 1900, height: 900 });
  await openRibbonTab(page, "model");
  // What the accent resolves to (a probe element reads the custom property) and what the first accent path really paints.
  const read = () => page.evaluate(() => {
    const btn = document.querySelector('#ribbon [data-item="op:extrude"]');
    const svg = btn?.querySelector("svg");
    const path = svg ? [...svg.querySelectorAll("path")].find((p) => (p.getAttribute("fill") ?? "").includes("--ui-icon-accent")) : null;
    const probe = document.createElement("i");
    probe.style.color = "var(--ui-icon-accent)";
    svg?.appendChild(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return {
      hasAccentPath: !!path,
      painted: path ? getComputedStyle(path).fill : null,
      accent,
      text: svg ? getComputedStyle(svg).color : null,
      // A neutral (gray) path must NOT take the accent.
      neutralPainted: svg ? getComputedStyle([...svg.querySelectorAll("path")].find((p) => p.getAttribute("fill") === "currentColor")).fill : null,
    };
  });
  for (const theme of ["vscode-dark", "vscode-light"]) {
    await setTheme(page, theme);
    const r = await read();
    assert(r.hasAccentPath, `${theme}: the Extrude ribbon icon carries an accent path`);
    assert(r.painted === r.accent && r.accent !== r.text, `${theme}: the accent path paints --ui-icon-accent (${r.painted}), distinct from the text colour ${r.text}`);
    assert(r.neutralPainted === r.text, `${theme}: a neutral path keeps the text colour (${r.neutralPainted})`);
  }
  for (const theme of ["vscode-high-contrast", "vscode-high-contrast vscode-high-contrast-light"]) {
    await setTheme(page, theme);
    const r = await read();
    assert(r.painted === r.text && r.accent === r.text, `${theme}: the accent collapses to the text colour (painted ${r.painted}, accent ${r.accent}, text ${r.text})`);
  }
  await setTheme(page, "vscode-dark");
});

// ── Source-format gating of the two eligibility-gated panels ──────────────
//
// `#mesh-health-panel { display: flex }` beat the UA's `[hidden]` rule, so
// `panel.hidden = !eligible` was completely inert and both panels rendered for
// every source format. Nothing covered this.

test("gated panels: Mesh Health and Region fit stay hidden for a B-rep source", async (page) => {
  await populate(page); // the fixture is bull.stp — a B-rep, so both are ineligible
  await openAdvanced(page); // open the group, so this tests [hidden] and not the collapse
  const shown = await page.evaluate(() => ({
    meshHealth: document.getElementById("mesh-health-panel").getBoundingClientRect().height,
    regionFit: document.getElementById("region-fit-panel").getBoundingClientRect().height,
    hiddenAttr: document.getElementById("mesh-health-panel").hidden,
  }));
  assert(shown.hiddenAttr, "the host marked #mesh-health-panel hidden for a B-rep source");
  assert(shown.meshHealth === 0, `#mesh-health-panel renders nothing (got ${shown.meshHealth}px)`);
  assert(shown.regionFit === 0, `#region-fit-panel renders nothing (got ${shown.regionFit}px)`);
});

// ── Design rules and tolerances ("Will it still fit?") ────────────────────
//
// The measurements and the rebuilt stack run against live OCCT in
// `npm run mcp:smoke`. Here: what the panel posts, and what it draws.

test("design rules: a rule is saved with the picked faces, shows its result, and says when it breaks", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#rules-pick");
  assert((await page.textContent("#rules-analysis")).includes("Select one or two"), "picking nothing asks for a selection");
  await page.fill("#rules-a", "face-3");
  await page.fill("#rules-b", "Body");
  await page.click("#rules-save");
  assert((await page.textContent("#rules-analysis")).includes("a lowest value"), "a rule without a limit is refused with the reason");
  assert((await lastSent(page, "designRulesChanged")) === null, "and nothing is posted");
  await page.fill("#rules-min", "0,1");
  await page.fill("#rules-name", "room");
  await page.click("#rules-save");
  const { rules } = await lastSent(page, "designRulesChanged");
  const body = await page.evaluate(() => window.__sent.filter((m) => m.type === "partsChanged").at(-1)?.parts?.find((p) => p.name === "Body")?.id);
  assert(rules.length === 1 && rules[0].quantity === "gap" && rules[0].a.id === "face-3" && rules[0].min === 0.1, `the rule holds both sides and the limit (got ${JSON.stringify(rules)})`);
  assert(rules[0].b.part === "Body" && body !== undefined && rules[0].b.partId === body, `the rule holds the part by an id that is saved with the part (got ${body})`);
  assert((await page.inputValue("#rules-name")) === "", "the form is empty for the next rule");

  const light = { name: "light", quantity: "mass", max: 50 }, gone = { name: "wall", quantity: "distance", a: { lost: "face-9" }, b: { id: "face-3" }, min: 2 };
  const all = [rules[0], light, gone];
  const show = (value, status) => page.evaluate(([all, value, status]) => {
    window.postMessage({ type: "designRules", rules: all }, "*");
    window.postMessage({ type: "designRulesResult", skipped: [], results: [
      { name: "room", quantity: "gap", min: 0.1, value: 0.2, status: "met", note: "between facing planes" },
      { name: "light", quantity: "mass", max: 50, value, status },
      { name: "wall", quantity: "distance", min: 2, status: "unchecked", reason: "face-9 was removed by an edit. Choose what the rule measures again." },
    ] }, "*");
  }, [all, value, status]);
  await show(47.1, "met");
  await sleep(150);
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".rule-row")].map((r) => ({ status: r.dataset.status, text: r.textContent })));
  const before = await rows();
  assert(eq(before.map((r) => r.status), ["met", "met", "unchecked"]), `each row has its status (got ${JSON.stringify(before)})`);
  assert(before[0].text.includes("0.2 mm") && before[0].text.includes("≥ 0.1 mm"), "a row shows the value and the limit");
  assert(before[2].text.includes("face-9 was removed"), "a rule that cannot be checked names what is missing");
  await show(51.81, "broken");
  await sleep(150);
  assert((await rows())[1].status === "broken", "the lengthened bar breaks the rule");
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(status.includes('"light"'), `the status line names the rule that broke (got ${JSON.stringify(status)})`);

  await page.evaluate(() => window.postMessage({ type: "designRulesOutdated", checking: false }, "*"));
  await sleep(100);
  assert((await page.textContent("#rules-state")).includes("Out of date"), "a slow model is marked as out of date");
  await page.click("#rules-check");
  assert((await lastSent(page, "designRulesCheck")) !== null, "Check asks the host to measure again");
  await page.click('.rule-row[data-rule="light"] .rule-tool[title^="Delete"]');
  assert(eq((await lastSent(page, "designRulesChanged")).rules.map((r) => r.name), ["room", "wall"]), "a deleted rule leaves the others");
});

// ── Assembly steps ────────────────────────────────────────────────────────
//
// What blocks what, the order and the exploded sheet run against live OCCT in
// `npm run mcp:smoke`. The answers here come from the kernel too: the fixture
// is as1_pe.stp, two brackets bolted to a plate, and a rod with its nuts.

async function openAssembly(page) {
  const fix = fixture("assembly");
  await post(page, fix.geometry);
  await post(page, { type: "viewState", view: null });
  await sleep(700);
  await post(page, fix.tree);
  await post(page, fix.parts);
  await openAdvanced(page);
  await sleep(200);
  const answer = async (type, message) => {
    const sent = await lastSent(page, type);
    await post(page, { ...message, requestId: sent.requestId });
    await sleep(200);
    return sent;
  };
  return { fix, answer };
}
/** What the 3D view shows, as a count of pixels that differ from another look at it. */
async function look(page) {
  const box = await page.evaluate(() => { const r = document.querySelector("#app canvas").getBoundingClientRect(); return { x: r.x + r.width * 0.25, y: r.y + r.height * 0.15, width: r.width * 0.7, height: r.height * 0.65 }; });
  return (await page.screenshot({ clip: box })).toString("base64");
}
const changedPixels = (page, a, b) => page.evaluate(async ([a, b]) => {
  const load = async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  };
  const [da, db] = await Promise.all([load(a), load(b)]);
  let n = 0;
  for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 12) n++;
  return n;
}, [a, b]);

test("assembly steps: a part that is held names what has to go first, and the way out plays in the view", async (page) => {
  const { fix, answer } = await openAssembly(page);
  await page.click("#assembly-check");
  assert((await page.textContent("#assembly-state")).includes("Choose the part"), "an empty field asks for a part");
  assert((await lastSent(page, "removalRequest")) === null, "and nothing is posted");
  await page.fill("#assembly-part", "Left bracket");
  await page.fill("#assembly-allowance", "-1");
  await page.click("#assembly-check");
  assert((await page.textContent("#assembly-state")).includes("0 or more") && (await lastSent(page, "removalRequest")) === null, "an overlap below 0 is refused");
  await page.fill("#assembly-allowance", "0,5");
  await page.click("#assembly-check");
  const ask = await lastSent(page, "removalRequest");
  assert(ask.part === "Left bracket" && ask.allowance === 0.5, `the request names the part and the overlap to ignore (got ${JSON.stringify(ask)})`);
  await post(page, { ...fix.removal, requestId: "stale" });
  await sleep(100);
  assert((await page.textContent("#assembly-answer")) === "", "an answer to an older question is not shown");
  const before = await look(page);
  await answer("removalRequest", fix.removal);
  const text = await page.textContent("#assembly-answer");
  assert(/Left bracket comes out along \+Y, after: Rod, Bolts/.test(text), `the answer names the parts in the way, in order (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(text.includes("What is in the way, and how far off"), "what blocks each direction can be opened");
  await page.click(".assembly-show");
  await sleep(300);
  assert((await page.locator(".assembly-step").count()) === fix.removal.report.after.before.length + 1, "the steps are listed, the part itself last");
  const apart = await changedPixels(page, before, await look(page));
  assert(apart > 2000, `the parts move in the view (${apart} pixels)`);
  assert((await lastSent(page, "explodedViewsChanged")) === null && (await lastSent(page, "editsChanged")) === null, "looking at it saves nothing and edits nothing");
});

test("assembly steps: a plan plays step by step, takes changes, and is saved as an exploded view", async (page) => {
  const { fix, answer } = await openAssembly(page);
  assert([...fix.geometry.edges, ...fix.geometry.points].every((e) => /^solid-\d+$/.test(e.solid)), "the host names the solid of every edge and point");
  const start = await look(page);
  await page.fill("#assembly-base", "Plate");
  await page.click("#assembly-plan");
  const ask = await answer("disassemblyRequest", fix.plan);
  assert(ask.base === "Plate" && ask.allowance === undefined, `the request names the part that stays (got ${JSON.stringify(ask)})`);
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".assembly-step")].map((r) => [r.querySelector(".assembly-name").textContent, ...[...r.querySelectorAll("input")].map((i) => i.value)]));
  const plan = await rows();
  assert(plan.length === 4 && plan[0][0] === "Rod" && plan[3][0].startsWith("Left bracket"), `the rod goes first and the brackets last (got ${JSON.stringify(plan)})`);
  const cut = await page.evaluate(() => [...document.querySelectorAll(".assembly-step input")].filter((i) => i.scrollWidth > i.clientWidth).map((i) => i.value));
  assert(cut.length === 0, `directions and distances fit into their fields (cut: ${JSON.stringify(cut)})`);

  const slide = async (v) => { await page.evaluate((v) => { const s = document.getElementById("assembly-slider"); s.value = String(v); s.dispatchEvent(new Event("input")); }, v); await sleep(250); return look(page); };
  const all = await slide(4), two = await slide(2);
  assert((await page.textContent("#assembly-progress")) === "Step 2 of 4" && (await changedPixels(page, all, two)) > 1000, "the slider goes back to the second step");
  const home = await slide(0), left = await changedPixels(page, start, home);
  assert((await page.textContent("#assembly-progress")) === "Assembled" && left < 200, `at 0 everything is back, with its edges and points (${left} pixels differ)`);

  const dir = page.locator(".assembly-step").nth(0).locator("input").nth(0);
  await dir.fill("sideways"); await dir.press("Enter");
  assert((await dir.inputValue()) === "−X" && (await page.textContent("#assembly-state")) !== "", "a direction that does not read keeps the old one and says so");
  const far = page.locator(".assembly-step").nth(0).locator("input").nth(1);
  await far.fill("3000"); await far.press("Enter");
  await page.locator(".assembly-step").nth(1).locator('.rule-tool[title^="Move"]').click();
  const changed = await rows();
  assert(eq(changed.map((r) => r[0]).slice(0, 2), [plan[1][0], plan[0][0]]) && changed[1][2] === "3000", `a step moves up, and a distance can be typed (got ${JSON.stringify(changed)})`);

  await page.click("#assembly-save");
  assert((await page.textContent("#assembly-state")).includes("name") && (await lastSent(page, "explodedViewsChanged")) === null, "a view needs a name");
  await page.fill("#assembly-name", "Service");
  await page.click("#assembly-save");
  const { views } = await lastSent(page, "explodedViewsChanged");
  assert(views.length === 1 && views[0].name === "Service" && views[0].steps.length === 4 && views[0].steps[1].distance === 3000, `the steps are saved as they are shown (got ${JSON.stringify(views[0]).slice(0, 200)})`);
  assert(views[0].steps.every((s) => s.move.every((t) => t.partId)), "each step holds its Part by id, so that it follows a rename");
  await post(page, { type: "explodedViews", views });
  await sleep(100);
  await page.locator(".assembly-step").nth(0).locator('.rule-tool[title^="Delete"]').click();
  assert((await rows()).length === 3, "a step can be deleted from the list");
  await page.click('.assembly-view[data-view="Service"] .rule-name');
  await sleep(200);
  assert((await rows()).length === 4 && (await page.inputValue("#assembly-name")) === "Service", "the saved view comes back");
  await page.click('.assembly-view[data-view="Service"] .rule-tool');
  assert(eq((await lastSent(page, "explodedViewsChanged")).views, []), "a saved view can be deleted");
});

test("assembly steps: a step by hand takes the selected part, and a failure is told", async (page) => {
  const { fix, answer } = await openAssembly(page);
  await page.click("#assembly-pick");
  assert((await page.textContent("#assembly-state")).includes("Select a part"), "nothing selected asks for a selection");
  await page.fill("#assembly-part", "Bolt");
  await page.click("#assembly-add");
  assert((await page.textContent("#assembly-state")).includes('no part "Bolt"') && (await page.locator(".assembly-step").count()) === 0, "a name that no part has is refused");
  await page.fill("#assembly-part", "solid-11");
  await page.click("#assembly-add");
  assert((await page.locator(".assembly-step").count()) === 1, "a solid can move too");
  await page.click("#assembly-plan");
  await answer("disassemblyRequest", { type: "assemblyError", message: "All solids are in one Part, so nothing can be taken apart. Give the parts of the assembly a Part each." });
  assert((await page.textContent("#assembly-state")).includes("All solids are in one Part") && (await page.getAttribute("#assembly-state", "class")).includes("error"), "a refusal is shown as such");
  // A rebuilt model may number its solids differently, so steps that name them go.
  await post(page, fix.geometry);
  await sleep(500);
  assert((await page.locator(".assembly-step").count()) === 0, "unsaved steps that name solids do not outlive the model");
});

test("design rules: the tolerance analysis draws the range and each dimension's share", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.fill("#rules-a", "face-3");
  await page.fill("#rules-b", "face-7");
  await page.fill("#rules-min", "0");
  await page.click("#rules-analyse");
  const req = await lastSent(page, "toleranceRequest");
  assert(req.limited === true && req.rule.a.id === "face-3" && req.rule.min === 0, `the request carries the measurement (got ${JSON.stringify(req)})`);
  const report = {
    nominal: 0.2, worst: { min: -0.05, max: 0.45 }, likely: { min: 0.0677, max: 0.3323 }, rebuilt: { min: -0.05, max: 0.45 }, rebuilds: 11, outside: 0.0000057,
    shares: [{ name: "D", atLower: -0.1, atUpper: 0.1, share: 4 / 7 }, ...["A", "B", "C"].map((name) => ({ name, atLower: 0.05, atUpper: -0.05, share: 1 / 7 }))],
    dimensions: [{ name: "D", nominal: 30.2, tolerance: "±0.1", lower: -0.1, upper: 0.1 }, ...["A", "B", "C"].map((name) => ({ name, nominal: 10, tolerance: "±0.05", lower: -0.05, upper: 0.05 }))],
    corners: { min: {}, max: {} },
  };
  const reply = (requestId) => page.evaluate(([requestId, report]) => window.postMessage({ type: "toleranceResult", requestId, quantity: "gap", report }, "*"), [requestId, report]);
  await reply("stale");
  await sleep(100);
  assert((await page.locator(".fit-share").count()) === 0, "a reply to an older request is ignored");
  await reply(req.requestId);
  await sleep(150);
  const text = await page.textContent("#rules-analysis");
  assert(text.includes("-0.05 … 0.45 mm") && text.includes("0.0677 … 0.3323 mm") && text.includes("57.1%") && text.includes("0.00057%"), `worst case, likely range, share and misses are written out (got ${JSON.stringify(text)})`);
  const x = await page.evaluate(() => Object.fromEntries(["worst", "likely", "nominal", "limit"].map((c) => { const r = document.querySelector(`.fit-${c}`).getBoundingClientRect(); return [c, { left: r.left, right: r.right }]; })));
  assert(x.worst.left < x.likely.left && x.likely.right < x.worst.right && x.nominal.left > x.likely.left && x.limit.left < x.likely.left && x.limit.left > x.worst.left, `the likely band lies inside the worst case, and the limit at 0 cuts it (got ${JSON.stringify(x)})`);
  assert((await page.locator(".fit-share").count()) === 4, "each dimension has a row");
});

test("design rules: a variable takes a tolerance as typed, and keeps the old one when it does not read", async (page) => {
  await populate(page);
  await page.evaluate(() => window.postMessage({ type: "edits", ops: [], variables: [{ name: "L", expr: "20", value: 20 }], configurations: [], activeConfiguration: null }, "*"));
  await sleep(200);
  const fits = await page.evaluate(() => { const row = document.querySelector(".variable-row").getBoundingClientRect(), tol = document.querySelector(".variable-tol").getBoundingClientRect(); return tol.bottom <= row.bottom && tol.top >= row.top; });
  assert(fits, "the tolerance lies within its row");
  const width = await page.evaluate(() => Math.min(...["name", "expr"].map((c) => document.querySelector(`.variable-${c}`).getBoundingClientRect().width)));
  assert(width >= 40, `the name and the expression stay readable beside it (got ${width}px)`);
  const type = async (text) => { await page.fill(".variable-tol", text); await page.press(".variable-tol", "Enter"); await sleep(100); };
  await type("h7");
  assert(eq((await lastSent(page, "editsChanged"))?.variables?.[0]?.tol, { fit: "h7" }), "an ISO class is stored with the variable");
  await type("about 1");
  assert((await page.inputValue(".variable-tol")) === "h7", "text that is no tolerance leaves the old one in the field");
  await type("");
  assert((await lastSent(page, "editsChanged")).variables[0].tol === undefined, "an empty field removes the tolerance");
});

// ── Clash panel (roadmap Tier 1 "Clash panel") ────────────────────────────
//
// The kernel side (`checkInterference`/`checkInterferenceAll`) is covered
// against live OCCT in `npm run mcp:smoke`, so what needs checking here is the
// panel: eligibility gating, the request it posts, and the rendering decision.
// Host replies are faked by posting `clashCheckResult`/`clashCheckAllResult`
// directly (the inspector-card precedent above).

test("clash: B-rep source shows the section with Part dropdowns populated", async (page) => {
  await populate(page); // bull.stp — B-rep, so the section is eligible
  await openAdvanced(page);
  const state = await page.evaluate(() => ({
    shown: document.getElementById("clash-panel")?.offsetParent !== null,
    a: Array.from(document.getElementById("clash-a").options).map((o) => o.value),
    b: Array.from(document.getElementById("clash-b").options).map((o) => o.value),
  }));
  assert(state.shown, "the Clash section is genuinely rendered for a B-rep source");
  // The fixture pre-creates "Body" (volumes), "Contact faces" (surfaces) and
  // "Feature edges" (lines) — dropdowns list all three by name.
  assert(eq(state.a, ["Body", "Contact faces", "Feature edges"]), `operand A lists the fixture Parts (got ${JSON.stringify(state.a)})`);
  assert(eq(state.b, ["Body", "Contact faces", "Feature edges"]), `operand B lists the fixture Parts (got ${JSON.stringify(state.b)})`);
});

test("clash: Check posts clashCheckRequest; the reply renders; a stale reply is ignored", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.selectOption("#clash-a", "Body");
  await page.selectOption("#clash-b", "Contact faces");
  await page.click("#clash-check");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "clashCheckRequest").at(-1) ?? null
  );
  assert(req !== null, "clicking Check posts a clashCheckRequest");
  assert(
    req !== null && req.partA === "Body" && req.partB === "Contact faces" && typeof req.requestId === "string",
    `the request names both Parts with a requestId (got ${JSON.stringify(req)})`
  );

  await page.evaluate((id) =>
    window.postMessage(
      { type: "clashCheckResult", requestId: id, result: { hasOverlap: true, overlapVolume: 12.5, unresolvedA: [], unresolvedB: [] } },
      "*"
    ),
    req.requestId
  );
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(text.includes("Body") && text.includes("Contact faces"), `the row names both Parts (got ${JSON.stringify(text)})`);
  assert(text.includes("12.5"), `the row shows the overlap volume (got ${JSON.stringify(text)})`);

  // A superseded reply (e.g. from a Check since replaced) must not repaint.
  await page.evaluate((id) =>
    window.postMessage(
      { type: "clashCheckResult", requestId: id, result: { hasOverlap: false, overlapVolume: 0, unresolvedA: [], unresolvedB: [] } },
      "*"
    ),
    "stale-id"
  );
  await sleep(200);
  const after = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(after === text, "a stale-requestId reply is ignored");
});

test("clash: Check-all posts one request and renders named pairs with the screened badge", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#clash-check-all");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "clashCheckAllRequest").at(-1) ?? null
  );
  assert(req !== null && typeof req?.requestId === "string", "clicking Check all posts a clashCheckAllRequest");
  await page.evaluate((id) =>
    window.postMessage(
      {
        type: "clashCheckAllResult",
        requestId: id,
        pairs: [
          { partA: "Body", partB: "Bracket", a: ["solid-0"], b: ["solid-1"], hasOverlap: true, overlapVolume: 3, unresolvedA: [], unresolvedB: [] },
          { partA: "Body", partB: "Far", a: ["solid-0"], b: ["solid-2"], hasOverlap: false, overlapVolume: 0, screenedByBbox: true, unresolvedA: [], unresolvedB: [] },
        ],
        warnings: [],
        totalPairs: 2,
        checkedPairs: 2,
        screenedPairs: 1,
        partial: false,
      },
      "*"
    ),
    req.requestId
  );
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(text.includes("Bracket") && text.includes("overlap"), `the overlapping pair renders (got ${JSON.stringify(text)})`);
  assert(text.includes("AABB-screened"), `the pre-filtered pair carries its badge (got ${JSON.stringify(text)})`);
});

test("clash: a partial all-pairs result labels itself partial and never as clash-free", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#clash-check-all");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "clashCheckAllRequest").at(-1) ?? null
  );
  assert(req !== null && typeof req?.requestId === "string", "clicking Check all posts a clashCheckAllRequest");
  await page.evaluate((id) =>
    window.postMessage(
      {
        type: "clashCheckAllResult",
        requestId: id,
        pairs: [
          { partA: "Body", partB: "Bracket", a: ["solid-0"], b: ["solid-1"], hasOverlap: false, overlapVolume: 0, unresolvedA: [], unresolvedB: [] },
          { partA: "Body", partB: "Far", a: ["solid-0"], b: ["solid-2"], hasOverlap: false, overlapVolume: 0, unresolvedA: [], unresolvedB: [], unchecked: true },
        ],
        warnings: ["Partial result: 1 of 2 pair(s) unchecked (maxPairs=1). Unchecked pairs are NOT clash-free — re-run with a larger budget or an explicit parts subset."],
        totalPairs: 2,
        checkedPairs: 1,
        screenedPairs: 0,
        partial: true,
      },
      "*"
    ),
    req.requestId
  );
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(/Partial result/i.test(text), `a partial banner renders (got ${JSON.stringify(text)})`);
  assert(/not checked/i.test(text), `the unchecked row never reads as "no overlap" (got ${JSON.stringify(text)})`);
});

// ── Clearance (roadmap "Clearance (near-miss) reporting in interference checks") ──

test("clash: the clearance field rides both requests in mm, and is absent when empty", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const last = (type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t).at(-1) ?? null, type);
  // The panel disables Check and Check all while a request is in flight, so
  // each request is answered (with its own requestId) before the next click.
  const answer = (req) =>
    page.evaluate((r) => {
      const reply =
        r.type === "clashCheckRequest"
          ? { type: "clashCheckResult", requestId: r.requestId, result: { hasOverlap: false, overlapVolume: 0, unresolvedA: [], unresolvedB: [] } }
          : { type: "clashCheckAllResult", requestId: r.requestId, pairs: [], warnings: [], totalPairs: 0, checkedPairs: 0, screenedPairs: 0, partial: false };
      window.postMessage(reply, "*");
    }, req);
  await page.selectOption("#clash-a", "Body");
  await page.selectOption("#clash-b", "Contact faces");

  await page.click("#clash-check");
  const plain = await last("clashCheckRequest");
  assert(plain !== null && !("minClearance" in plain), `an empty field sends no minClearance (got ${JSON.stringify(plain)})`);
  await answer(plain);
  await sleep(200);

  await page.fill("#clash-clearance", "0,2"); // decimal comma accepted
  await page.click("#clash-check");
  const withCheck = await last("clashCheckRequest");
  assert(withCheck?.minClearance === 0.2, `Check carries minClearance 0.2 (got ${JSON.stringify(withCheck)})`);
  await answer(withCheck);
  await sleep(200);

  await page.click("#clash-check-all");
  const withAll = await last("clashCheckAllRequest");
  assert(withAll?.minClearance === 0.2, `Check all carries minClearance 0.2 (got ${JSON.stringify(withAll)})`);
  await answer(withAll);
});

test("clash: an invalid clearance is refused with guidance and posts nothing", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.selectOption("#clash-a", "Body");
  await page.selectOption("#clash-b", "Contact faces");
  const count = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "clashCheckRequest" || m.type === "clashCheckAllRequest").length);
  const before = await count();
  for (const bad of ["abc", "-1"]) {
    await page.fill("#clash-clearance", bad);
    await page.click("#clash-check");
    await page.click("#clash-check-all");
  }
  await sleep(200);
  assert((await count()) === before, "no request is posted for a non-numeric or negative clearance");
  const text = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(/clearance must be a number/i.test(text), `a guidance message explains why (got ${JSON.stringify(text)})`);
});

test("clash: near-miss rows render as their own state and rescale with the display unit", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.fill("#clash-clearance", "0.2");
  await page.click("#clash-check-all");
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "clashCheckAllRequest").at(-1) ?? null);
  await page.evaluate((id) =>
    window.postMessage(
      {
        type: "clashCheckAllResult",
        requestId: id,
        pairs: [
          { partA: "Body", partB: "Near", a: ["solid-0"], b: ["solid-1"], hasOverlap: false, overlapVolume: 0, clearance: 25.4, witnessA: [0, 0, 0], witnessB: [25.4, 0, 0], withinClearance: true, unresolvedA: [], unresolvedB: [] },
          { partA: "Body", partB: "Mid", a: ["solid-0"], b: ["solid-2"], hasOverlap: false, overlapVolume: 0, clearance: 50.8, witnessA: [0, 0, 0], witnessB: [50.8, 0, 0], withinClearance: false, unresolvedA: [], unresolvedB: [] },
          { partA: "Body", partB: "Far", a: ["solid-0"], b: ["solid-3"], hasOverlap: false, overlapVolume: 0, screenedByBbox: true, withinClearance: false, unresolvedA: [], unresolvedB: [] },
        ],
        warnings: [],
        totalPairs: 3,
        checkedPairs: 3,
        screenedPairs: 1,
        partial: false,
      },
      "*"
    ),
    req.requestId
  );
  await sleep(200);
  const rows = () =>
    page.evaluate(() => Array.from(document.querySelectorAll("#clash-results .mass-row")).map((r) => ({ text: r.textContent ?? "", near: r.classList.contains("clash-near") })));
  const mm = await rows();
  const near = mm.find((r) => r.text.includes("Near"));
  const mid = mm.find((r) => r.text.includes("Mid"));
  const far = mm.find((r) => r.text.includes("Far"));
  assert(near && /clearance 25\.4 mm · within limit/.test(near.text) && near.near, `the within-limit pair is a near-miss row (got ${JSON.stringify(near)})`);
  assert(mid && /clearance 50\.8 mm/.test(mid.text) && !/within limit/.test(mid.text) && !mid.near, `a measured pair beyond the limit shows its gap only (got ${JSON.stringify(mid)})`);
  assert(far && /beyond clearance limit/.test(far.text) && !/clearance \d/.test(far.text), `a screened pair says it is beyond the limit without inventing a gap (got ${JSON.stringify(far)})`);

  await page.selectOption("#vc-unit", "in");
  await sleep(200);
  const inch = await rows();
  assert(/clearance 1 in · within limit/.test(inch.find((r) => r.text.includes("Near"))?.text ?? ""), `switching to inches rescales the cached gap (got ${JSON.stringify(inch)})`);
  await page.selectOption("#vc-unit", "mm");
});

test("clash: the same Part twice is refused without a host round trip", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const before = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "clashCheckRequest").length);
  await page.selectOption("#clash-a", "Body");
  await page.selectOption("#clash-b", "Body");
  await page.click("#clash-check");
  await sleep(200);
  const after = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "clashCheckRequest").length);
  assert(after === before, "no clashCheckRequest is posted for A === B");
  const text = await page.evaluate(() => document.getElementById("clash-results")?.textContent ?? "");
  assert(/different/i.test(text), `a guidance message explains why (got ${JSON.stringify(text)})`);
});

test("clash: the hidden attribute genuinely hides the section", async (page) => {
  // Regression shape of the mesh-health `[hidden]` defect: the attribute was
  // set while an author `display` rule beat it, so the "hidden" panel still
  // rendered. Assert RENDERED height, not the attribute.
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("clash-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#clash-panel[hidden] renders nothing (got ${height}px)`);
});

test("clash: Find interfaces posts the tolerance, renders classified rows, and creates contact-role Parts", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.fill("#clash-interface-tolerance", "0.25");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#clash-find-interfaces");
  const req = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "interfacesRequest") ?? null);
  assert(req !== null && req.tolerance === 0.25 && typeof req.requestId === "string", `Find interfaces posts interfacesRequest with the tolerance (got ${JSON.stringify(req)})`);
  const report = {
    tolerance: 0.25,
    groupPairsConsidered: 1,
    facePairsScreened: 0,
    facePairsTested: 5,
    maxFacePairs: 20000,
    truncated: false,
    ignoredNonOpposing: 2,
    counts: { "coincident-area": 1, line: 1, "point-graze": 0, near: 1 },
    warnings: [],
    pairs: [
      { groupA: 0, groupB: 1, faceA: "face-0", faceB: "face-1", gap: 0, kind: "coincident-area", contactArea: 12, witnessA: [0, 0, 0], witnessB: [0, 0, 0], normalDot: -1, opposing: true },
      { groupA: 0, groupB: 1, faceA: "face-2", faceB: "face-3", gap: 0.1, kind: "near", contactArea: null, witnessA: [0, 0, 0], witnessB: [0, 0, 0], normalDot: -1, opposing: true },
    ],
  };
  await post(page, { type: "interfacesResult", requestId: req.requestId, report, parts: ["Body", "Contact faces"] });
  await sleep(250);
  const state = await page.evaluate(() => ({
    summary: document.querySelector("#clash-interfaces .clash-interface-summary")?.textContent ?? "",
    rows: Array.from(document.querySelectorAll("#clash-interfaces .clash-interface-row")).map((r) => ({
      kind: r.dataset.kind,
      partA: r.dataset.partA,
      text: r.textContent ?? "",
      button: r.querySelector("button")?.textContent ?? "",
    })),
  }));
  assert(state.summary.includes("1 area") && state.summary.includes("1 near") && state.summary.includes("2 non-opposing ignored"), `the summary reports classified counts (got ${JSON.stringify(state.summary)})`);
  assert(state.rows.length === 2 && state.rows[0].kind === "coincident-area" && state.rows[0].partA === "Body", `classified rows render in report order (got ${JSON.stringify(state.rows)})`);
  assert(state.rows[0].text.includes("face-0") && state.rows[0].text.includes("area 12"), `the area row shows both faces and the contact area (got ${JSON.stringify(state.rows[0].text)})`);

  await page.click("#clash-interfaces .clash-interface-create");
  await sleep(150);
  const created = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "partsChanged") ?? null);
  const added = created?.parts?.slice(-2) ?? [];
  assert(
    added.length === 2 &&
      added[0].name.includes("Body") && added[0].role === "contact-primary" && eq(added[0].surfaces, ["face-0"]) &&
      added[1].name.includes("Contact faces") && added[1].role === "contact-secondary" && eq(added[1].surfaces, ["face-1"]),
    `Create Parts adds the two role-set contact Parts (got ${JSON.stringify(added)})`
  );
  assert((await page.locator("#clash-interfaces .clash-interface-create").first().textContent()) === "Parts created", "the row button marks the pair created");
});

test("feature sizes: Show posts the entity, bars highlight and Save as Part holds exactly them", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.selectOption("#feature-sizes-entity", "edge");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#feature-sizes-show");
  const req = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "featureSizesRequest") ?? null);
  assert(req !== null && req.entity === "edge", `Show posts featureSizesRequest (got ${JSON.stringify(req)})`);
  const histogram = {
    total: 3,
    bins: [
      { from: 2.82, to: 3.16, count: 1, min: 3, max: 3, ids: ["edge-0"] },
      { from: 4.47, to: 5.01, count: 1, min: 5, max: 5, ids: ["edge-1"] },
    ],
    unmeasured: ["edge-2"],
  };
  await post(page, { type: "featureSizesResult", requestId: "stale", entity: "edge", histogram });
  await sleep(100);
  assert(await page.evaluate(() => document.querySelectorAll(".feature-sizes-bar").length === 0), "a stale reply is ignored");
  await post(page, { type: "featureSizesResult", requestId: req.requestId, entity: "edge", histogram });
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("feature-sizes-body").textContent ?? "");
  assert(text.includes("3 edges") && text.includes("1 with no measurable size"), `the counts add up (got ${JSON.stringify(text)})`);
  assert(await page.locator(".feature-sizes-bar").count() === 2, "one bar per non-empty bin");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.locator(".feature-sizes-bar").nth(1).click();
  await page.click(".feature-sizes-detail button");
  await sleep(200);
  const saved = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "partsChanged") ?? null);
  const part = saved?.parts?.at(-1);
  assert(part && eq(part.lines, ["edge-1"]) && eq(part.surfaces, []), `Save as Part holds exactly the bar's edges (got ${JSON.stringify(part)})`);
});

test("small features: panel posts a size, renders ranked rows, ignores stale replies, and validates input", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const shown = await page.evaluate(() => document.getElementById("small-features-panel")?.offsetParent !== null);
  assert(shown, "the Small features section is rendered for a B-rep source");

  await page.fill("#small-features-size", "0");
  await page.click("#small-features-check");
  const invalid = await page.evaluate(() => ({
    req: (window.__sent ?? []).filter((m) => m.type === "smallFeaturesRequest").length,
    msg: document.getElementById("small-features-body")?.textContent ?? "",
  }));
  assert(invalid.req === 0 && /positive number/.test(invalid.msg), `a non-positive size is refused with guidance (got ${JSON.stringify(invalid)})`);

  await page.fill("#small-features-size", "5");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#small-features-check");
  const req = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "smallFeaturesRequest") ?? null);
  assert(req !== null && req.sizeMax === 5 && typeof req.requestId === "string", `Find posts smallFeaturesRequest with sizeMax (got ${JSON.stringify(req)})`);
  const report = {
    requestedSizeMode: "explicit",
    requestedSize: 5,
    bboxDiagonal: 100,
    thresholds: { holeDiameterLessThan: 5, filletRadiusLessThan: 5, smallFaceAreaLessThan: 25, shortEdgeLengthLessThan: 2.5 },
    faceCount: 10,
    edgeCount: 20,
    counts: { hole: 2, fillet: 1, smallFace: 1, shortEdge: 3 },
    reported: 2,
    truncatedCandidates: 0,
    candidateCount: 2,
    warnings: [],
    shortEdges: { count: 3, edgeIds: [], truncated: false, minLength: 0.5, maxLength: 1, totalLength: 2, threshold: 2.5 },
    candidates: [
      { id: "hole:face-10", kind: "hole", faceIds: ["face-10", "face-11"], edgeIds: [], solidIds: ["solid-0"], count: 2, characteristicSize: 4, sizeRatio: 1.25, estimatedElements: 1, diameter: 4, nearest: { designation: "M6", standard: "iso-metric-coarse", column: "tapDrill", delta: 0 } },
      { id: "fillet:face-12", kind: "fillet", faceIds: ["face-12"], edgeIds: [], solidIds: ["solid-0"], count: 1, characteristicSize: 1, sizeRatio: 5, estimatedElements: 1, radius: 1 },
    ],
  };
  await post(page, { type: "smallFeaturesResult", requestId: "stale", report });
  await sleep(100);
  assert(await page.evaluate(() => document.querySelectorAll("#small-features-body .small-feature-row").length === 0), "a stale reply is ignored");
  await post(page, { type: "smallFeaturesResult", requestId: req.requestId, report });
  await sleep(200);
  const rows = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#small-features-body .small-feature-row")).map((r) => ({ kind: r.dataset.kind, text: r.textContent ?? "" }))
  );
  assert(rows.length === 2 && rows[0].kind === "hole" && rows[1].kind === "fillet", `ranked candidate rows render (got ${JSON.stringify(rows)})`);
  assert(rows[0].text.includes("face-10, face-11") && rows[0].text.includes("nearest M6"), `the hole row shows its faces and nearest designation (got ${JSON.stringify(rows[0].text)})`);
  assert(rows[1].text.includes("ratio 5× requested"), `the fillet row shows its size ratio (got ${JSON.stringify(rows[1].text)})`);
  const summary = await page.evaluate(() => document.getElementById("small-features-body")?.textContent ?? "");
  assert(summary.includes("holes 2") && summary.includes("fillets 1") && summary.includes("short edges 3"), `the summary lists per-kind counts (got ${JSON.stringify(summary)})`);
});

// ── Primitives panel (Tier 1 "Primitive-recognition panel") ───────────────
//
// The kernel side (`recognizePrimitives`/`buildPrimitivesFile` +
// `emitPrimitiveOps`) is covered against live OCCT in `npm run mcp:smoke` and
// by `primitiveEmit` unit tests, so what needs checking here is the panel:
// B-rep-only eligibility, the request it posts, the rendering decision
// (recognized rows show candidate + residual, unrecognized rows show
// inventory + reason — never a guess), and that Apply pushes emitted ops.
// Host replies are faked by posting `primitiveRecognizeResult` directly (the
// inspector-card / clash precedent).

const PRIMITIVE_BOX_REPORT = {
  solidCount: 2,
  solids: [
    {
      solidId: "solid-0",
      faceCount: 6,
      inventory: { plane: 6, cylinder: 0, cone: 0, sphere: 0, torus: 0, other: 0 },
      candidate: {
        kind: "box",
        center: [0, 0, 0],
        size: [10, 20, 30],
        xAxis: [1, 0, 0],
        yAxis: [0, 1, 0],
        zAxis: [0, 0, 1],
      },
      fitResidual: 0.00001,
      fitResidualFrac: 0.0000003,
    },
    {
      solidId: "solid-1",
      faceCount: 7,
      inventory: { plane: 6, cylinder: 1, cone: 0, sphere: 0, torus: 0, other: 0 },
      candidate: null,
      fitResidual: null,
      fitResidualFrac: null,
    },
  ],
};

test("primitives: B-rep source shows the section; Recognize posts a well-formed request", async (page) => {
  await populate(page); // bull.stp — B-rep, so the section is eligible
  await openAdvanced(page);
  const shown = await page.evaluate(() => document.getElementById("primitives-panel")?.offsetParent !== null);
  assert(shown, "the Primitives section is genuinely rendered for a B-rep source");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#primitives-recognize");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "primitiveRecognizeRequest").at(-1) ?? null
  );
  assert(req !== null && typeof req.requestId === "string", `clicking Recognize posts a primitiveRecognizeRequest with a requestId (got ${JSON.stringify(req)})`);
});

const PASSAGE_REPORT = {
  targetCells: 3,
  facesAnalyzed: 12,
  rejected: [],
  findings: [
    { kind: "annular", faceA: "face-3", faceB: "face-4", width: 1, overlap: 8, requestedSize: 2, sizeSource: "global", cellsAcross: 0.5, suggestedSize: 1 / 3, underResolved: true },
    { kind: "slot", faceA: "face-5", faceB: "face-10", width: 12, overlap: 6, requestedSize: 2, sizeSource: "global", cellsAcross: 6, suggestedSize: 4, underResolved: false },
  ],
};

test("passages: Analyze posts targetCells; the reply renders findings; Apply creates a sized Part; a stale reply is ignored", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const shown = await page.evaluate(() => document.getElementById("passages-panel")?.offsetParent != null);
  assert(shown, "the Passages section is available for a B-rep source");
  await page.fill("#passages-cells", "4");
  await page.click("#passages-analyze");
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "passagesRequest").at(-1) ?? null);
  assert(req !== null && req.targetCells === 4, `Analyze posts a passagesRequest with the typed cells (got ${JSON.stringify(req)})`);
  await page.evaluate(([report]) => window.postMessage({ type: "passagesResult", requestId: "stale", report, sizeMax: 2 }, "*"), [PASSAGE_REPORT]);
  await sleep(150);
  const stale = await page.evaluate(() => document.getElementById("passages-body")?.textContent ?? "");
  assert(/Analyzing/.test(stale), `a stale reply renders nothing (got ${JSON.stringify(stale.slice(0, 80))})`);
  await page.evaluate(([id, report]) => window.postMessage({ type: "passagesResult", requestId: id, report, sizeMax: 2 }, "*"), [req.requestId, PASSAGE_REPORT]);
  await sleep(200);
  const view = await page.evaluate(() => ({
    rows: [...document.querySelectorAll(".passage-row")].map((r) => ({ under: r.classList.contains("under"), text: r.textContent, apply: !!r.querySelector(".passage-apply") })),
    head: document.querySelector("#passages-body .passages-message")?.textContent ?? "",
  }));
  assert(view.rows.length === 2, `both findings render (got ${view.rows.length})`);
  assert(view.rows[0].under && view.rows[0].apply && /Annular gap 1 mm/.test(view.rows[0].text), `the under-resolved annulus is flagged with an Apply action (got ${JSON.stringify(view.rows[0])})`);
  assert(!view.rows[1].under && !view.rows[1].apply, "a resolved slot offers no Apply");
  assert(/estimates/.test(view.head), "the header labels the numbers as estimates");
  const before = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "partsChanged").length);
  await page.click(".passage-row.under .passage-apply");
  await sleep(200);
  const parts = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "partsChanged").at(-1)?.parts ?? []);
  const after = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "partsChanged").length);
  const made = parts.find((p) => p.name === "Passage face-3/face-4");
  assert(after > before && made, `Apply posts partsChanged with a passage Part (got ${JSON.stringify(parts.map((p) => p.name))})`);
  assert(made && made.surfaces.includes("face-3") && made.surfaces.includes("face-4") && Math.abs(made.meshSize - 1 / 3) < 1e-12, `the Part carries both faces and the suggested size (got ${JSON.stringify(made)})`);
});

const PRINTABILITY_REPORT = {
  triangles: 12,
  vertices: 8,
  bodyCount: 2,
  bodies: [
    { index: 0, triangles: 12, closed: true, freeEdges: 0, nonManifoldEdges: 0, volume: 1000, bounds: null, wall: { samples: 100, noHit: 0, min: 1, p5: 1, median: 10, belowMinWall: 7 } },
    { index: 1, triangles: 12, closed: false, freeEdges: 4, nonManifoldEdges: 0, volume: 8, bounds: null, wall: { samples: 0, noHit: 0, min: null, p5: null, median: null } },
  ],
  bounds: null,
  unitsSuspect: { suspect: false, diagonal: 17 },
  overhangLimitDeg: 45,
  orientations: ["+X", "-X", "+Y", "-Y", "+Z", "-Z"].map((up, i) => ({
    up, overhangArea: i === 4 ? 200 : 0, plateContactArea: 100, overhangTriangles: 4, supportVolumeUpperBound: 123, buildHeight: 10, footprint: [10, 10], fitsPlate: i !== 0,
  })),
  sampling: { requested: 2000, used: 100, capped: false, note: "sampled" },
  process: { name: "fdm", minWallMm: 0.8, maxOverhangDeg: 45, source: "typical FDM guidance" },
  notChecked: [{ rule: "bridge span", checked: false, reason: "span length between supports is not measured" }],
  warnings: ["At least one body is not a closed manifold"],
};

test("printability: Check posts the typed options; the reply renders facts + not-checked rows and colours the view; a stale reply and Clear are honoured", async (page) => {
  await populate(page);
  await openAdvanced(page);
  assert(await page.evaluate(() => document.getElementById("printability-panel")?.offsetParent != null), "the Printability section is available for a B-rep source");
  await page.selectOption("#printability-process", "fdm");
  await page.selectOption("#printability-plate", "prusa-mk4");
  await page.selectOption("#printability-up", "+Z");
  await page.fill("#printability-limit", "30");
  await page.click("#printability-check");
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "printabilityRequest").at(-1) ?? null);
  assert(req !== null && req.process === "fdm" && req.plate === "prusa-mk4" && req.up === "+Z" && req.overhangLimitDeg === 30, `Check posts the typed options (got ${JSON.stringify(req)})`);
  // Check is disabled while a request is in flight: answer the first one with an error (which also proves the error path re-enables it).
  await page.evaluate((id) => window.postMessage({ type: "printabilityError", requestId: id, message: "boom" }, "*"), req.requestId);
  await sleep(200);
  assert(/boom/.test(await page.evaluate(() => document.getElementById("printability-body").textContent)) && !(await page.evaluate(() => document.getElementById("printability-check").disabled)), "an error reply is shown and re-enables Check");
  await page.fill("#printability-limit", "95");
  await page.click("#printability-check");
  assert(/between 0 and 90/.test(await page.evaluate(() => document.getElementById("printability-body").textContent)), "an out-of-range limit is refused in the panel, not sent");
  const sentBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "printabilityRequest").length);
  assert(sentBefore === 1, `the refused click posted nothing (got ${sentBefore} requests)`);

  // 12 triangles x 3 corners; a flat overlay is enough for the plumbing check.
  const positions = Buffer.from(new Float32Array(12 * 9).fill(1).buffer).toString("base64");
  const values = Buffer.from(new Float32Array(12 * 3).fill(1).buffer).toString("base64");
  await page.evaluate(([report, positions, values]) => window.postMessage({ type: "printabilityResult", requestId: "stale", report, up: "+Z", positions, values }, "*"), [PRINTABILITY_REPORT, positions, values]);
  await sleep(150);
  assert(!/Body 0/.test(await page.evaluate(() => document.getElementById("printability-body").textContent)), "a stale reply renders nothing");

  await page.fill("#printability-limit", "30");
  await page.click("#printability-check");
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "printabilityRequest").at(-1));
  await page.evaluate(([id, report, positions, values]) => window.postMessage({ type: "printabilityResult", requestId: id, report, up: "+Z", positions, values }, "*"), [req2.requestId, PRINTABILITY_REPORT, positions, values]);
  await sleep(250);
  const view = await page.evaluate(() => ({
    rows: [...document.querySelectorAll(".printability-row")].map((r) => ({ warn: r.classList.contains("warn"), text: r.textContent })),
    head: document.querySelector("#printability-body .printability-message")?.textContent ?? "",
  }));
  const text = view.rows.map((r) => r.text).join("\n");
  assert(/Body 0 · closed/.test(text) && /wall min 1 · p5 1 · median 10 mm \(100 samples\) · 7 under the process minimum/.test(text), `the closed body shows its sampled wall facts (got ${JSON.stringify(text.slice(0, 260))})`);
  assert(view.rows.find((r) => /Body 1 · open \(4 free/.test(r.text))?.warn === true, "an open body is flagged");
  assert(/Build \+Z .*overhang 200 mm² .*fits the plate/.test(text), "the chosen direction's overhang and plate fit render");
  assert(/Not checked: bridge span/.test(text), "an unmeasured rule is listed as not checked, not passed");
  assert(/sampled/.test(view.head) && /fdm/.test(view.head), "the header labels the wall figures as sampled and names the process");
  // Show heatmap toggle reveals the wall-thickness legend bar and Clear hides it.
  await page.click("#printability-heatmap");
  await sleep(100);
  const heatOn = await page.evaluate(() => ({
    checked: document.getElementById("printability-heatmap")?.checked === true,
    legendVisible: document.getElementById("printability-heatmap-legend")?.hidden === false,
    rangeText: document.getElementById("printability-heatmap-range")?.textContent ?? "",
  }));
  assert(heatOn.checked && heatOn.legendVisible && /mm/.test(heatOn.rangeText), `Printability heatmap toggle shows legend (got ${JSON.stringify(heatOn)})`);
  // The overlay took the colour-field slot; Clear releases it (a later stale reply must not re-arm it).
  await page.click("#printability-clear");
  await sleep(150);
  assert(await page.evaluate(() => document.getElementById("printability-heatmap-legend")?.hidden === true && !document.getElementById("printability-heatmap")?.checked), "Clear hides the printability heatmap legend and unchecks the toggle");
  assert(!(await page.evaluate(() => window.__sent.some((m) => m.type === "error"))), "Clear raises no error");
});

const DRAFT_REPORT = {
  pull: [0, 0, 1], twoSided: false, minDraftDeg: 2, capToleranceDeg: 5, faceCount: 6, capFaceCount: 2,
  zeroDraft: [{ id: "face-1", triangles: 2, area: 20, minDraftDeg: 0, maxDraftDeg: 0 }],
  negativeDraft: [{ id: "face-2", triangles: 2, area: 12, minDraftDeg: -3, maxDraftDeg: -3 }],
  undercut: [{ id: "face-3", triangles: 2, area: 15, minDraftDeg: 0, maxDraftDeg: 0, shadowedFraction: 0.5 }],
  counts: { zeroDraft: 1, negativeDraft: 1, undercut: 1 },
  minWallDraftDeg: -3, maxWallDraftDeg: 0, projectedArea: 12,
  sampling: { requested: 2000, used: 2000, capped: false, note: "sampled" }, truncated: false, warnings: [],
};

test("draft: Check posts the typed options; the reply renders fact rows and colours the view; a stale reply and a bad minimum are refused", async (page) => {
  await populate(page);
  await openAdvanced(page);
  assert(await page.evaluate(() => document.getElementById("draft-panel")?.offsetParent != null), "the Draft section is available for a B-rep source");
  await page.selectOption("#draft-pull", "-Z");
  await page.fill("#draft-min", "2");
  await page.check("#draft-two-sided");
  await page.click("#draft-check");
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "draftRequest").at(-1) ?? null);
  assert(req !== null && req.pull === "-Z" && req.minDraftDeg === 2 && req.twoSided === true, `Check posts the typed options (got ${JSON.stringify(req)})`);
  await page.evaluate((id) => window.postMessage({ type: "draftError", requestId: id, message: "boom" }, "*"), req.requestId);
  await sleep(200);
  assert(/boom/.test(await page.evaluate(() => document.getElementById("draft-body").textContent)) && !(await page.evaluate(() => document.getElementById("draft-check").disabled)), "an error reply is shown and re-enables Check");
  await page.fill("#draft-min", "95");
  await page.click("#draft-check");
  assert(/from 0 up to/.test(await page.evaluate(() => document.getElementById("draft-body").textContent)), "an out-of-range minimum is refused in the panel");
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "draftRequest").length)) === 1, "the refused click posted nothing");
  const positions = Buffer.from(new Float32Array(12 * 9).fill(1).buffer).toString("base64");
  const values = Buffer.from(new Float32Array(12 * 3).fill(2).buffer).toString("base64");
  await page.evaluate(([report, positions, values]) => window.postMessage({ type: "draftResult", requestId: "stale", report, positions, values }, "*"), [DRAFT_REPORT, positions, values]);
  await sleep(150);
  assert(!/Wall draft/.test(await page.evaluate(() => document.getElementById("draft-body").textContent)), "a stale reply renders nothing");
  await page.fill("#draft-min", "2");
  await page.click("#draft-check");
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "draftRequest").at(-1));
  await page.evaluate(([id, report, positions, values]) => window.postMessage({ type: "draftResult", requestId: id, report, positions, values }, "*"), [req2.requestId, DRAFT_REPORT, positions, values]);
  await sleep(250);
  const view = await page.evaluate(() => ({
    rows: [...document.querySelectorAll("#draft-body .printability-row")].map((r) => ({ warn: r.classList.contains("warn"), text: r.textContent })),
    head: document.querySelector("#draft-body .printability-message")?.textContent ?? "",
  }));
  const text = view.rows.map((r) => r.text).join("\n");
  assert(/Wall draft-3° … 0° · projected area 12 mm²/.test(text), `the wall draft range renders (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(/face-2-3° · 12 mm²/.test(text) && /face-3.*50% of samples shadowed/.test(text), "listed faces carry their draft and shadowed fraction");
  assert(view.rows.find((r) => /^face-2/.test(r.text))?.warn === true, "a face lacking draft is flagged");
  assert(/sampled/.test(view.head) && /one-sided|two-sided/.test(view.head), "the header labels undercuts as sampled");
  await page.click("#draft-heatmap");
  await sleep(100);
  const heatOn = await page.evaluate(() => ({
    checked: document.getElementById("draft-heatmap")?.checked === true,
    legendVisible: document.getElementById("draft-heatmap-legend")?.hidden === false,
    rangeText: document.getElementById("draft-heatmap-range")?.textContent ?? "",
  }));
  assert(heatOn.checked && heatOn.legendVisible && /°/.test(heatOn.rangeText), `Draft heatmap toggle shows legend (got ${JSON.stringify(heatOn)})`);
  await page.click("#draft-clear");
  await sleep(150);
  assert(await page.evaluate(() => document.getElementById("draft-heatmap-legend")?.hidden === true && !document.getElementById("draft-heatmap")?.checked), "Clear hides the draft heatmap legend and unchecks the toggle");
  assert(!(await page.evaluate(() => window.__sent.some((m) => m.type === "error"))), "Clear raises no error");
});

test("curvature: Check posts a request; the reply renders min-radius rows, field/iso changes recolour locally, a stale reply and an error are honoured", async (page) => {
  await populate(page);
  await openAdvanced(page);
  assert(await page.evaluate(() => document.getElementById("curvature-panel")?.offsetParent != null), "the Curvature section is available for a B-rep source");
  const b64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString("base64");
  const faces = [
    { faceId: "face-0", minRadiusMm: 10, samples: 503, undefinedSamples: 4 },
    { faceId: "face-1", minRadiusMm: null, samples: 4, undefinedSamples: 0 },
  ];
  const payload = {
    faces,
    positions: b64(new Array(12 * 9).fill(1)),
    gaussian: b64(new Array(12 * 3).fill(0.01)),
    mean: b64(new Array(12 * 3).fill(-0.1)),
    max: b64(new Array(12 * 3).fill(-0.1)),
    min: b64(new Array(12 * 3).fill(-0.1)),
    isoLines: b64(new Array(6).fill(0.5)),
  };
  await page.click("#curvature-check");
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "curvatureRequest").at(-1) ?? null);
  assert(req !== null && typeof req.requestId === "string" && req.requestId.length > 0, `Check posts a curvatureRequest (got ${JSON.stringify(req)})`);
  await page.evaluate((id) => window.postMessage({ type: "curvatureError", requestId: id, message: "boom" }, "*"), req.requestId);
  await sleep(200);
  assert(/boom/.test(await page.evaluate(() => document.getElementById("curvature-body").textContent)) && !(await page.evaluate(() => document.getElementById("curvature-check").disabled)), "an error reply is shown and re-enables Check");
  await page.evaluate(([p]) => window.postMessage({ type: "curvatureResult", requestId: "stale", ...p }, "*"), [payload]);
  await sleep(150);
  assert(!/min radius/.test(await page.evaluate(() => document.getElementById("curvature-body").textContent)), "a stale reply renders nothing");
  await page.click("#curvature-check");
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "curvatureRequest").at(-1));
  await page.evaluate(([id, p]) => window.postMessage({ type: "curvatureResult", requestId: id, ...p }, "*"), [req2.requestId, payload]);
  await sleep(250);
  const view = await page.evaluate(() => ({
    rows: [...document.querySelectorAll("#curvature-body .printability-row")].map((r) => r.textContent),
    head: document.querySelector("#curvature-body .printability-message")?.textContent ?? "",
  }));
  const text = view.rows.join("\n");
  assert(/face-0.*min radius 10 mm.*503 samples.*4 undefined/.test(text), `the sphere face row carries its radius and undefined count (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(/face-1.*min radius — \(planar\)/.test(text), `the planar face row reports no radius (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(/2 faces · 1 with a defined minimum radius · 4 undefined sample/.test(view.head), `the header counts defined faces and undefined samples (got ${JSON.stringify(view.head)})`);
  assert(view.rows[0]?.startsWith("face-0") && view.rows[1]?.startsWith("face-1"), "rows sort by minimum radius with planar faces last");
  const sentBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "curvatureRequest").length);
  await page.selectOption("#curvature-field", "mean");
  await sleep(150);
  const sentAfterField = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "curvatureRequest").length);
  assert(sentAfterField === sentBefore, "switching field recolours from the cache without a new request");
  await page.check("#curvature-iso");
  await sleep(150);
  const sentAfterIso = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "curvatureRequest").length);
  assert(sentAfterIso === sentBefore, "the iso toggle applies locally without a new request");
  assert(!(await page.evaluate(() => window.__sent.some((m) => m.type === "error"))), "field/iso changes raise no error");
  await page.click("#curvature-clear");
  await sleep(150);
  assert(!(await page.evaluate(() => window.__sent.some((m) => m.type === "error"))), "Clear raises no error");
});

test("curvature: the hidden attribute genuinely hides the section", async (page) => {
  // Same regression shape as the clash/primitives `[hidden]` tests: an
  // author `display` rule beating the UA's `[hidden]` would leave the
  // "hidden" panel rendered (and every sidebar screenshot taller).
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("curvature-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#curvature-panel[hidden] renders nothing (got ${height}px)`);
});

test("sheet metal: Check posts the K-factor; facts and outline render; bad K, stale and refusal are honoured", async (page) => {
  await populate(page);
  await openAdvanced(page);
  assert(await page.evaluate(() => document.getElementById("sheet-panel")?.offsetParent != null), "the Sheet metal section is available for a B-rep source");
  const payload = {
    supported: true,
    kFactor: 0.5,
    facts: {
      thicknessMm: 2,
      bends: [{ innerRadiusMm: 3, outerRadiusMm: 5, angleDeg: 90 }],
      flangeCount: 2,
      flatLengthMm: 86.2831853071796,
      flatWidthMm: 20,
    },
    outline: [[0, 0], [86.2831853071796, 0], [86.2831853071796, 20], [0, 20]],
    bendLines: [[[45, 0], [45, 20]], [[51.2831853071796, 0], [51.2831853071796, 20]]],
  };
  // A malformed K refuses in the panel and posts nothing.
  await page.fill("#sheet-k", "2");
  await page.click("#sheet-check");
  await sleep(200);
  assert(/between 0 and 1/.test(await page.evaluate(() => document.getElementById("sheet-body").textContent)), "an out-of-range K is refused in the panel");
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sheetRequest").length)) === 0, "the refused click posted nothing");

  await page.fill("#sheet-k", "0.5");
  await page.click("#sheet-check");
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sheetRequest").at(-1) ?? null);
  assert(req !== null && req.kFactor === 0.5, `Check posts the K-factor (got ${JSON.stringify(req)})`);
  await page.evaluate((id) => window.postMessage({ type: "sheetError", requestId: id, message: "boom" }, "*"), req.requestId);
  await sleep(200);
  assert(/boom/.test(await page.evaluate(() => document.getElementById("sheet-body").textContent)) && !(await page.evaluate(() => document.getElementById("sheet-check").disabled)), "an error reply is shown and re-enables Check");

  await page.evaluate(([p]) => window.postMessage({ type: "sheetResult", requestId: "stale", ...p }, "*"), [payload]);
  await sleep(150);
  assert(!/flat 86/.test(await page.evaluate(() => document.getElementById("sheet-body").textContent)), "a stale reply renders nothing");

  await page.click("#sheet-check");
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sheetRequest").at(-1));
  await page.evaluate(([id, p]) => window.postMessage({ type: "sheetResult", requestId: id, ...p }, "*"), [req2.requestId, payload]);
  await sleep(250);
  const view = await page.evaluate(() => ({
    head: document.querySelector("#sheet-body .printability-message")?.textContent ?? "",
    bendRow: document.querySelector("#sheet-body .printability-row .printability-facts")?.textContent ?? "",
    hasSvg: document.querySelector("#sheet-body svg.sheet-outline-svg polygon") !== null,
    dashLines: document.querySelectorAll("#sheet-body svg line").length,
  }));
  assert(/2 flanges · 1 bend · wall 2 mm — flat 86\.28 × 20 mm at K=0\.5/.test(view.head), `the header reports the flat size for this K (got ${JSON.stringify(view.head)})`);
  assert(/inner r3 · outer r5 · 90°/.test(view.bendRow), `the bend row carries its radii and angle (got ${JSON.stringify(view.bendRow)})`);
  assert(view.hasSvg && view.dashLines === 2, `the outline SVG renders with both bend lines (got svg=${view.hasSvg} lines=${view.dashLines})`);

  // A refusal renders as an error message naming the reason.
  await page.click("#sheet-check");
  const req3 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sheetRequest").at(-1));
  await page.evaluate((id) => window.postMessage({ type: "sheetResult", requestId: id, supported: false, reason: "no sheet-metal bends detected", kFactor: 0.5 }, "*"), req3.requestId);
  await sleep(200);
  assert(/no sheet-metal bends detected/.test(await page.evaluate(() => document.getElementById("sheet-body").textContent)), "a refusal renders its reason");

  await page.click("#sheet-clear");
  await sleep(150);
  assert(!(await page.evaluate(() => window.__sent.some((m) => m.type === "error"))), "Clear raises no error");
});

test("sheet metal: the hidden attribute genuinely hides the section", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("sheet-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#sheet-panel[hidden] renders nothing (got ${height}px)`);
});

test("symmetry: Check posts; exact planes render with a Cut button that posts splitByPlane; stale/error honoured", async (page) => {
  await populate(page);
  await openAdvanced(page);
  assert(await page.evaluate(() => document.getElementById("symmetry-panel")?.offsetParent != null), "the Symmetry section is available for a B-rep source");
  const payload = {
    supported: true,
    volumeMm3: 3451.33,
    centreOfMass: [14.923, 10, 9.823],
    planes: [
      { name: "Symmetry plane 1", normal: [0.8386, 0, -0.5447], point: [14.923, 10, 9.823], commonRatio: 0.1394 },
      { name: "Symmetry Y", normal: [0, 1, 0], point: [14.923, 10, 9.823], commonRatio: 1 },
    ],
  };
  await page.click("#symmetry-check");
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "symmetryRequest").at(-1) ?? null);
  assert(req !== null, `Check posts a symmetryRequest (got ${JSON.stringify(req)})`);
  await page.evaluate((id) => window.postMessage({ type: "symmetryError", requestId: id, message: "boom" }, "*"), req.requestId);
  await sleep(200);
  assert(/boom/.test(await page.evaluate(() => document.getElementById("symmetry-body").textContent)) && !(await page.evaluate(() => document.getElementById("symmetry-check").disabled)), "an error reply is shown and re-enables Check");

  await page.evaluate(([p]) => window.postMessage({ type: "symmetryResult", requestId: "stale", ...p }, "*"), [payload]);
  await sleep(150);
  assert(!/principal planes/.test(await page.evaluate(() => document.getElementById("symmetry-body").textContent)), "a stale reply renders nothing");

  await page.click("#symmetry-check");
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "symmetryRequest").at(-1));
  await page.evaluate(([id, p]) => window.postMessage({ type: "symmetryResult", requestId: id, ...p }, "*"), [req2.requestId, payload]);
  await sleep(250);
  const view = await page.evaluate(() => ({
    head: document.querySelector("#symmetry-body .printability-message")?.textContent ?? "",
    rows: [...document.querySelectorAll("#symmetry-body .printability-row")].map((r) => r.textContent),
    cutButtons: document.querySelectorAll("#symmetry-body .symmetry-cut").length,
  }));
  assert(/2 principal planes/.test(view.head), `the header counts the planes (got ${JSON.stringify(view.head)})`);
  assert(view.rows.some((t) => /Symmetry Y/.test(t ?? "")), `plane names render in the rows (got ${JSON.stringify(view.rows)})`);
  assert(view.rows.some((t) => /ratio 1 — exact symmetry/.test(t ?? "")), `the exact plane is marked (got ${JSON.stringify(view.rows)})`);
  assert(view.cutButtons === 1, `only the exact plane offers Cut (got ${view.cutButtons})`);

  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#symmetry-body .symmetry-cut");
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "splitByPlane" && op.keep === "positive" && JSON.stringify(op.planeNormal) === JSON.stringify([0, 1, 0]),
    `Cut posts splitByPlane on the exact plane keeping the positive side (got ${JSON.stringify(op)})`);
  assert(Array.isArray(op?.targets) && op.targets.length >= 1, `Cut targets the model's volumes (got ${JSON.stringify(op?.targets)})`);

  // The next replay carries the splitByPlane bucket: its cutFace role becomes a
  // symmetry-role Part named for the plane with fraction 0.5.
  const ops1 = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops ?? []);
  const cutOpIndex = ops1.length - 1;
  await post(page, {
    ...fixture("geometry"),
    autoFit: false,
    opOutcomes: [{ index: cutOpIndex, kind: "splitByPlane", applied: true }],
    opBuckets: [{ op: cutOpIndex, kind: "splitByPlane", roles: { cutFace: ["face-0", "face-1"], produced: ["face-2"] } }],
  });
  await sleep(250);
  const part1 = await page.evaluate(() => {
    const m = (window.__sent ?? []).findLast((x) => x.type === "partsChanged");
    return m?.parts?.find((p) => p.role === "symmetry") ?? null;
  });
  assert(part1?.name === "Symmetry Y" && part1?.symmetryFraction === 0.5 && eq(part1?.surfaces, ["face-0", "face-1"]),
    `the cut creates a symmetry Part named for the plane over the cut faces (got ${JSON.stringify(part1)})`);

  // A second half cut halves the cumulative fraction again (0.25). Cut resets
  // the panel to a one-line message, so re-run Check first as the UI expects.
  await page.click("#symmetry-check");
  await sleep(150);
  const req3 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "symmetryRequest").at(-1));
  await page.evaluate(([id, p]) => window.postMessage({ type: "symmetryResult", requestId: id, ...p }, "*"), [req3.requestId, payload]);
  await sleep(200);
  await page.click("#symmetry-body .symmetry-cut");
  await sleep(250);
  const ops2 = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops ?? []);
  const cutOpIndex2 = ops2.length - 1;
  await post(page, {
    ...fixture("geometry"),
    autoFit: false,
    opOutcomes: [{ index: cutOpIndex2, kind: "splitByPlane", applied: true }],
    opBuckets: [{ op: cutOpIndex2, kind: "splitByPlane", roles: { cutFace: ["face-3"] } }],
  });
  await sleep(250);
  const parts2 = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "partsChanged")?.parts?.filter((p) => p.role === "symmetry") ?? []);
  assert(parts2.length === 2 && parts2[1].symmetryFraction === 0.25 && eq(parts2[1].surfaces, ["face-3"]),
    `a second cut halves the symmetry fraction to 0.25 (got ${JSON.stringify(parts2)})`);
});

test("symmetry: the hidden attribute genuinely hides the section", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("symmetry-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#symmetry-panel[hidden] renders nothing (got ${height}px)`);
});

test("splitByPlane sources: Extended face captures the terminator face and posts extendFace", async (page) => {
  await populate(page);
  let st = await runModeFilter(page, "volume", "smallestN", "1");
  assert(/matched 1 of \d+/.test(st), `precondition: one volume selected (got ${JSON.stringify(st)})`);
  await page.click("#select-menu");
  await sleep(150);
  await page.click("#select-menu");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.selectOption("#filter-pred", "largestN");
  await page.fill("#filter-arg", "1");
  await page.click("#filter-add");
  await sleep(250);
  await page.click("#select-menu"); // dismiss
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Split")?.click();
  });
  await sleep(250);
  const fields = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name));
  assert(fields.includes("splitSource") && fields.includes("curtainDir"), `the Split form carries source and curtain fields (got ${JSON.stringify(fields)})`);
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params button")].find((b) => b.textContent === "Set terminator")?.click();
  });
  await sleep(200);
  const termText = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params span")].map((s) => s.textContent ?? "").find((x) => x.startsWith("to: ")) ?? "");
  const faceId = /^to: (face-\d+)$/.exec(termText)?.[1];
  assert(!!faceId, `Set terminator captures the selected face (got ${JSON.stringify(termText)})`);
  await page.selectOption('#edits-params select[data-name="splitSource"]', "extendFace");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "splitByPlane" && op.extendFace === faceId && !("planePoint" in op),
    `Apply posts extendFace with the captured face (got ${JSON.stringify(op)})`);
});

test("pipe network form: a table with its faults by line, and Edit table replaces the network", async (page) => {
  await populate(page);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Pipe network")?.click());
  await sleep(500);
  const report = () => page.evaluate(() => ({ wrong: document.querySelector(".pipe-table-report").classList.contains("pipe-table-wrong"), lines: [...document.querySelectorAll(".pipe-table-report div")].map((d) => d.textContent) }));
  const press = (name) => page.evaluate((n) => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === n)?.click(), name);
  const sent = (type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t), type);
  let r = await report();
  assert(!r.wrong && /runs?, \d+ nodes/.test(r.lines[0]) && r.lines.some((l) => l.startsWith("Open ends: ")), `the form opens with an example that can be built (got ${JSON.stringify(r)})`);
  assert((await sent("opPreviewRequest")).at(-1)?.op.op === "pipeNetwork", "and it is previewed");

  await page.fill(".pipe-table-text", "node,A,,0,0,0\nnode,B,,25,0,0,30\nnode,C,,25,80,0\nrun,,,A,B,C");
  r = await report();
  assert(r.wrong && r.lines[0] === "Line 2: the pipe A–B is 25 long, but its bend needs 30 at B.", `a bend too tight for its leg is named with its line (got ${JSON.stringify(r)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await press("Add");
  await sleep(200);
  assert((await sent("editsChanged")).length === 0, "and Add adds nothing");

  await page.setInputFiles('.pipe-table input[type="file"]', { name: "net.csv", mimeType: "text/csv", buffer: Buffer.from("node;A;;0;0;0\nnode;B;;100,5;0;0;30\nnode;C;B;0;80;0\nrun;;;A;B;C\n") });
  await page.waitForFunction(() => document.querySelector(".pipe-table-text").value.startsWith("node;A"));
  r = await report();
  assert(!r.wrong && r.lines[0] === "1 run, 3 nodes, 1 bend" && r.lines.includes("Open ends: A, C"), `a file fills the table (got ${JSON.stringify(r)})`);
  await press("Add");
  await sleep(300);
  const first = (await sent("editsChanged")).at(-1)?.ops;
  assert(first?.at(-1)?.op === "pipeNetwork" && first.at(-1).positions[1][0] === 100.5 && first.at(-1).diameter === 48.3, `Add posts the network (got ${JSON.stringify(first?.at(-1))})`);

  const listed = await page.evaluate(() => [...document.querySelectorAll(".mp-name")].map((e) => e.textContent));
  assert(listed.slice(-2).join() === "diameter,thickness" && !listed.some((n) => n.startsWith("positions[")), `Model parameters lists the sizes and leaves the nodes to the table (got ${JSON.stringify(listed)})`);

  await page.evaluate(() => { window.__sent.length = 0; document.querySelector(".edit-table").click(); });
  await sleep(500);
  const table = await page.inputValue(".pipe-table-text");
  assert(table.includes("node,B,,100.5,0,0,30\n"), `Edit table opens the same table (got ${JSON.stringify(table)})`);
  await page.fill(".pipe-table-text", table.replace("100.5", "200"));
  await page.fill('#edits-params input[data-name="thickness"]', "4");
  await sleep(500);
  assert((await sent("opPreviewRequest")).length === 0, "no preview on top of the network that will be replaced");
  await press("Replace");
  await sleep(300);
  const second = (await sent("editsChanged")).at(-1)?.ops;
  assert(second?.length === first.length && second.at(-1).positions[1][0] === 200 && second.at(-1).thickness === 4, `Replace changes the same edit (got ${JSON.stringify(second?.at(-1))})`);
  assert(await page.evaluate(() => document.querySelector(".pipe-table") === null), "and closes the form");
});

test("pipe network form: hexahedra divides the network into blocks, and Edit table keeps them", async (page) => {
  await populate(page);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Pipe network")?.click());
  await sleep(500);
  const report = () => page.evaluate(() => ({ wrong: document.querySelector(".pipe-table-report").classList.contains("pipe-table-wrong"), lines: [...document.querySelectorAll(".pipe-table-report div")].map((d) => d.textContent) }));
  const press = (name) => page.evaluate((n) => [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === n)?.click(), name);
  const sent = (type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t), type);
  const hinted = () => page.evaluate(() => [...document.querySelectorAll("#edits-params .compose-hint")].some((h) => !h.hidden && h.textContent.startsWith("Creates Parts for the blocks")));
  assert(!(await hinted()), "tetrahedra need no blocks, so nothing is said about them");
  await page.selectOption('#edits-params select[data-name="divided"]', "square");
  await sleep(100);
  let r = await report();
  assert(r.wrong && r.lines[0].includes("blocks for hexahedra need equal ones there"), `a narrower branch is refused with its node (got ${JSON.stringify(r)})`);
  await page.fill(".pipe-table-text", "node,A,,-50,0,0\nnode,O,,0,0,0\nnode,B,,50,0,0\nnode,T,,0,60,0\nrun,24,2,A,O,B\nrun,24,2,O,T");
  r = await report();
  assert(!r.wrong && r.lines.includes("18 blocks for hexahedra") && (await hinted()), `a tee of equal pipes is counted in blocks (got ${JSON.stringify(r)})`);
  await press("Add");
  await sleep(300);
  const first = (await sent("editsChanged")).at(-1)?.ops.at(-1);
  assert(first?.op === "pipeNetwork" && first.divided === "square" && !("core" in first), `Add posts the divided network (got ${JSON.stringify(first)})`);

  await page.evaluate(() => document.querySelector(".edit-table").click());
  await sleep(500);
  assert((await page.inputValue('#edits-params select[data-name="divided"]')) === "square", "Edit table opens with hexahedra chosen");
  await page.selectOption('#edits-params select[data-name="divided"]', "");
  await press("Replace");
  await sleep(300);
  const second = (await sent("editsChanged")).at(-1)?.ops.at(-1);
  assert(second?.op === "pipeNetwork" && !("divided" in second), `and Tetrahedra takes the blocks away (got ${JSON.stringify(second)})`);
});

test("frame form: picked edges post a frameMembers op with the chosen profile snapshot", async (page) => {
  await populate(page);
  const st = await runModeFilter(page, "line", "longestN", "4");
  assert(/matched 4 of \d+/.test(st), `precondition: four edges are selected (got ${JSON.stringify(st)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Frame")?.click();
  });
  await sleep(250);
  const fields = await page.evaluate(() =>
    [...document.querySelectorAll("#edits-params [data-name]")].map((el) => el.dataset.name));
  for (const f of ["frameProfile", "angleDeg", "corner"]) {
    assert(fields.includes(f), `the Frame form has a ${f} field (got ${JSON.stringify(fields)})`);
  }
  const profileOptions = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params select[data-name="frameProfile"] option')].map((o) => o.value));
  assert(profileOptions.includes("tube-20x20x2") && profileOptions.length >= 5, `the profile select lists the starter table (got ${JSON.stringify(profileOptions)})`);
  const apply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));

  await page.evaluate(() => (window.__sent.length = 0));
  await apply();
  await sleep(300);
  let op = await lastOp();
  assert(op?.op === "frameMembers" && Array.isArray(op.edgeIds) && op.edgeIds.length === 4, `Apply posts the frame over the picked edges (got ${JSON.stringify(op)})`);
  assert(op?.profile?.section === "tube" && op.profile.widthMm === 20 && op.profile.heightMm === 20 && op.profile.wallMm === 2 && op.corner === "mitre",
    `the default profile snapshot posts (got ${JSON.stringify(op?.profile)})`);

  await page.selectOption('#edits-params select[data-name="frameProfile"]', "tube-40x40x3");
  await page.selectOption('#edits-params select[data-name="corner"]', "butt");
  await page.fill('#edits-params input[data-name="angleDeg"]', "45");
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.profile?.widthMm === 40 && op.profile.wallMm === 3 && op.corner === "butt" && op.angleDeg === 45,
    `profile/corners/orientation choices post verbatim (got ${JSON.stringify(op)})`);

  await page.selectOption('#edits-params select[data-name="corner"]', "first");
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.corner === "butt" && op.throughFirst === true && op.edgeIds.length === 4,
    "the first-edge option persists the through-member preference");
  assert(op?.fitEnds === true && !op.hinges, `butt joints are cut to fit unless told otherwise (got ${JSON.stringify(op)})`);
  await page.selectOption('#edits-params select[data-name="corner"]', "butt");

  // Hinges: the joints are picked as points beside the members.
  await page.selectOption('#edits-params select[data-name="hinges"]', "3");
  await page.evaluate(() => (window.__sent.length = 0));
  await apply();
  await sleep(300);
  assert((await lastOp()) === undefined && /joints to hinge/.test(await page.evaluate(() => document.body.textContent)),
    "hinges without a selected point are refused with what to do");
  await page.click("#select-menu");
  await page.click('.sel-mode[data-mode="point"]');
  await page.selectOption("#filter-pred", "nearXY");
  await page.fill("#filter-arg", "5");
  await page.click("#filter-add");
  await sleep(250);
  await page.click("#select-menu");
  await sleep(150);
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.edgeIds?.length === 4 && op.hinges?.length > 0 && op.hinges.every((id) => /^point-\d+$/.test(id)) && op.hingeAxis === 3,
    `the members and the joints picked in Point mode post together (got ${JSON.stringify(op)})`);
  await page.selectOption('#edits-params select[data-name="hinges"]', "none");
  await page.evaluate(() => [...document.querySelectorAll("#edits-params button")].find((b) => b.textContent === "Export beams…")?.click());
  assert(await page.evaluate(() => window.__sent.at(-1)?.type === "exportFrameBeams"), "Export beams… asks the host for the beam mesh");

  // The host's frameProfiles message replaces the starter table with the
  // merged caller-library view (and an empty table falls back to starters).
  await post(page, {
    type: "frameProfiles",
    profiles: [
      { name: "custom-bar", section: "bar", widthMm: 12, heightMm: 8, wallMm: 0 },
      { name: "tube-20x20x2", section: "tube", widthMm: 20, heightMm: 20, wallMm: 2 },
    ],
  });
  await sleep(100);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Mid-surface")?.click();
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Frame")?.click();
  });
  await sleep(250);
  const mergedOptions = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params select[data-name="frameProfile"] option')].map((o) => o.value));
  assert(eq(mergedOptions, ["custom-bar", "tube-20x20x2"]), `frameProfiles drives the Frame profile select (got ${JSON.stringify(mergedOptions)})`);
  await page.selectOption('#edits-params select[data-name="frameProfile"]', "custom-bar");
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.profile?.section === "bar" && op.profile.widthMm === 12 && op.profile.heightMm === 8 && op.profile.wallMm === 0,
    `a caller-library profile posts its snapshot (got ${JSON.stringify(op?.profile)})`);

  await post(page, { type: "frameProfiles", profiles: [] });
  await sleep(100);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Mid-surface")?.click();
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Frame")?.click();
  });
  await sleep(250);
  const fallbackOptions = await page.evaluate(() =>
    [...document.querySelectorAll('#edits-params select[data-name="frameProfile"] option')].map((o) => o.value));
  assert(fallbackOptions.includes("tube-20x20x2") && fallbackOptions.length >= 5, `an empty frameProfiles table falls back to starters (got ${JSON.stringify(fallbackOptions)})`);
});

test("mid-surface form: Apply posts the parameter-free midSurface op", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Mid-surface")?.click();
  });
  await sleep(250);
  const hint = await page.evaluate(() => document.querySelector("#edits-params .compose-hint")?.textContent ?? "");
  assert(/thin-walled/.test(hint), `the form explains the thin-walled scope (got ${JSON.stringify(hint)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  assert(op?.op === "midSurface" && Object.keys(op).length === 1, `Apply posts exactly {op:"midSurface"} (got ${JSON.stringify(op)})`);
});

test("primitives: reply renders recognized + unrecognized rows; a stale reply is ignored", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#primitives-recognize");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "primitiveRecognizeRequest").at(-1) ?? null
  );
  assert(req !== null, "clicking Recognize posts a primitiveRecognizeRequest");
  // Playwright evaluate takes a single argument — pack both values.
  await page.evaluate(([id, report]) =>
    window.postMessage({ type: "primitiveRecognizeResult", requestId: id, report }, "*"),
    [req.requestId, PRIMITIVE_BOX_REPORT]
  );
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("primitives-body")?.textContent ?? "");
  assert(text.includes("solid-0") && text.includes("box"), `the recognized solid renders with its candidate (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(text.includes("solid-1") && /not a recognized primitive/i.test(text), `the unrecognized solid renders its honest reason (got ${JSON.stringify(text.slice(0, 200))})`);
  const buttons = await page.evaluate(() => ({
    apply: document.getElementById("primitives-apply")?.disabled ?? null,
    export: document.getElementById("primitives-export")?.disabled ?? null,
    macro: document.getElementById("primitives-save-macro")?.disabled ?? null,
  }));
  assert(buttons.apply === false && buttons.export === false && buttons.macro === false, `the action buttons enable with ≥1 recognized solid (got ${JSON.stringify(buttons)})`);

  await page.evaluate(([id, report]) =>
    window.postMessage({ type: "primitiveRecognizeResult", requestId: id, report }, "*"),
    ["stale-id", { solidCount: 0, solids: [] }]
  );
  await sleep(200);
  const after = await page.evaluate(() => document.getElementById("primitives-body")?.textContent ?? "");
  assert(after === text, "a stale-requestId reply is ignored");
});

test("primitives: Apply pushes the emitted ops via editsChanged", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#primitives-recognize");
  const req = await page.evaluate(() =>
    (window.__sent ?? []).filter((m) => m.type === "primitiveRecognizeRequest").at(-1) ?? null
  );
  await page.evaluate(([id, report]) =>
    window.postMessage({ type: "primitiveRecognizeResult", requestId: id, report }, "*"),
    [req.requestId, PRIMITIVE_BOX_REPORT]
  );
  await sleep(200);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#primitives-apply");
  await sleep(300);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged"));
  assert(sent.length > 0, "clicking Apply as edits posts an editsChanged");
  // The fixture pre-populates the history (an addBox/addCylinder/translate
  // with variables L, H), so the emission lands at the END, not alone.
  const ops = sent.at(-1).ops ?? [];
  const last = ops.at(-1) ?? null;
  assert(
    last !== null && last.op === "addBox" && eq(last.center, [0, 0, 0]) && eq(last.size, [10, 20, 30]),
    `the appended op is the emitted box creation op (got ${JSON.stringify(last)?.slice(0, 200)})`
  );
  const vars = sent.at(-1).variables ?? [];
  const names = vars.map((v) => v.name);
  assert(
    names.includes("box1_x") && names.includes("box1_y") && names.includes("box1_z"),
    `the box dimensions arrive as named variables alongside the pre-existing ones (got ${JSON.stringify(names)})`
  );
});

test("primitives: the hidden attribute genuinely hides the section", async (page) => {
  // Same regression shape as the clash `[hidden]` test above.
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("primitives-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#primitives-panel[hidden] renders nothing (got ${height}px)`);
});

test("scad customizer: .scad documentInfo shows the section; other formats keep it hidden", async (page) => {
  await populate(page);
  const hiddenInitially = await page.evaluate(() => document.getElementById("scad-panel")?.offsetParent !== null);
  assert(!hiddenInitially, "the Customizer section starts hidden before any documentInfo arrives");
  await post(page, { type: "documentInfo", name: "model.scad", path: "/tmp/model.scad", format: "scad", dirty: false, unsavedEdits: 0 });
  await sleep(150);
  const shown = await page.evaluate(() => document.getElementById("scad-panel")?.offsetParent !== null);
  assert(shown, "the Customizer section is genuinely rendered for a .scad source");
  await post(page, { type: "documentInfo", name: "bull.stp", path: "/tmp/bull.stp", format: "step", dirty: false, unsavedEdits: 0 });
  await sleep(150);
  const hiddenAgain = await page.evaluate(() => document.getElementById("scad-panel")?.offsetParent !== null);
  assert(!hiddenAgain, "the Customizer section hides again for a non-scad source");
});

test("scad customizer: params + overrides render grouped fields; Apply posts the form values", async (page) => {
  await populate(page);
  await post(page, { type: "documentInfo", name: "model.scad", path: "/tmp/model.scad", format: "scad", dirty: false, unsavedEdits: 0 });
  await sleep(150);
  await post(page, {
    type: "scadParams",
    params: [
      { name: "width", kind: "number", default: 40, group: "Dimensions", hidden: false, line: 3, min: 10, max: 100 },
      { name: "chamfer", kind: "boolean", default: false, group: "Dimensions", hidden: false, line: 4 },
      { name: "corner", kind: "string", default: "round", group: "", hidden: false, line: 5, options: [{ value: "round" }, { value: "square", label: "Square corners" }] },
    ],
  });
  await post(page, { type: "scadOverrides", overrides: { width: 60 } });
  await sleep(200);
  const view = await page.evaluate(() => ({
    groups: [...document.querySelectorAll("#scad-body .scad-group")].map((e) => e.textContent),
    rows: [...document.querySelectorAll("#scad-body .scad-row")].map((r) => r.querySelector(".scad-label")?.textContent ?? ""),
    widthValue: document.querySelector('[data-scad-name="width"]')?.value ?? null,
    chamferChecked: document.querySelector('[data-scad-name="chamfer"]')?.checked ?? null,
    cornerOptions: [...document.querySelectorAll('[data-scad-name="corner"] option')].map((o) => o.textContent),
    status: document.getElementById("scad-status")?.textContent ?? "",
  }));
  assert(view.groups.includes("Dimensions") && view.groups.includes("Parameters"), `params group by [Group] with an ungrouped header (got ${JSON.stringify(view.groups)})`);
  assert(view.rows.includes("width") && view.rows.includes("chamfer") && view.rows.includes("corner"), `one row per parameter (got ${JSON.stringify(view.rows)})`);
  assert(view.widthValue === "60", `the persisted override fills the field (got ${JSON.stringify(view.widthValue)})`);
  assert(view.chamferChecked === false, "a boolean renders as an unchecked checkbox at its default");
  assert(view.cornerOptions.some((t) => /Square corners/.test(t ?? "")), `option labels render (got ${JSON.stringify(view.cornerOptions)})`);
  assert(/1 override/.test(view.status), `the status counts the active override (got ${JSON.stringify(view.status)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.fill('[data-scad-name="width"]', "70");
  await page.click("#scad-apply");
  await sleep(150);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "scadApplyOverrides").at(-1) ?? null);
  assert(req !== null && req.overrides.width === 70 && req.overrides.chamfer === false, `Apply posts the form values (got ${JSON.stringify(req)})`);
});

test("scad customizer: Reset posts empty overrides; the hidden attribute genuinely hides the section", async (page) => {
  await populate(page);
  await post(page, { type: "documentInfo", name: "model.scad", path: "/tmp/model.scad", format: "scad", dirty: false, unsavedEdits: 0 });
  await sleep(150);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#scad-reset");
  await sleep(150);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "scadApplyOverrides").at(-1) ?? null);
  assert(req !== null && Object.keys(req.overrides).length === 0, `Reset posts empty overrides (got ${JSON.stringify(req)})`);
  const height = await page.evaluate(() => {
    const el = document.getElementById("scad-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#scad-panel[hidden] renders nothing (got ${height}px)`);
});

test("layers: section renders beside Parts with its own glyph; New posts with the counter", async (page) => {
  await populate(page);
  const markup = await page.evaluate(() => ({
    panel: !!document.getElementById("layers-panel"),
    body: !!document.getElementById("layers-body"),
    btn: !!document.getElementById("layers-new"),
    tile: document.querySelector("#layers-header > .panel-icon")?.innerHTML ?? null,
    partsTile: document.querySelector("#parts-header > .panel-icon")?.innerHTML ?? null,
    rows: document.querySelectorAll("#layers-body .part-row").length,
  }));
  assert(markup.panel && markup.body && markup.btn, "the Layers section markup exists beside Parts");
  assert(markup.tile !== null && markup.tile !== markup.partsTile, "the Layers tile carries its own glyph, not Parts'");
  assert(markup.rows === 0, "no rows render before the layers hydration arrives");
  // Hydration renders the stored layers silently (no layersChanged echo).
  const sentBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").length);
  await post(page, {
    type: "layers",
    nextId: 2,
    layers: [
      { id: "layer-0", name: "Default", color: "#b8b8b8", visible: true, locked: false, volumes: [], surfaces: [], lines: [], points: [] },
      { id: "layer-1", name: "Dims", color: "#ff0000", visible: true, locked: false, volumes: [], surfaces: ["face-1"], lines: [], points: [] },
    ],
  });
  await sleep(250);
  const after = await page.evaluate(() => ({
    rows: document.querySelectorAll("#layers-body .part-row").length,
    names: [...document.querySelectorAll("#layers-body .part-name")].map((i) => i.value),
    posts: (window.__sent ?? []).filter((m) => m.type === "layersChanged").length,
  }));
  assert(after.rows === 2, `hydration renders both rows (got ${after.rows})`);
  assert(eq(after.names, ["Default", "Dims"]), `row names come from the message (got ${JSON.stringify(after.names)})`);
  assert(after.posts === sentBefore, "hydration is silent — no layersChanged echo");
  // New allocates past the adopted counter, never recycling an id.
  await page.click("#layers-new");
  await sleep(250);
  const created = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").at(-1) ?? null);
  assert(created !== null && created.layers.length === 3, "New posts the grown list");
  assert(created.nextId === 3 && created.layers[2].id === "layer-2", `New allocates layer-2 at counter 3 (got ${JSON.stringify(created?.layers?.[2]?.id)}/${created?.nextId})`);
});

test("layers: Assign posts the picked face; hiding it makes it unpickable", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  await page.click("#layers-new");
  await sleep(250);
  // Assign the live selection into the just-created row (the last one).
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"))?.click();
  });
  await sleep(250);
  const assigned = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").at(-1) ?? null);
  const picked = assigned?.layers?.at(-1)?.surfaces?.[0] ?? null;
  assert(typeof picked === "string" && /^face-\d+$/.test(picked), `the picked face lands on the new layer (got ${JSON.stringify(picked)})`);
  assert(assigned?.nextId === 2, "assigning allocates nothing — the counter is untouched");
  // Hiding the layer hides the member: the same centre click must not
  // re-select it (whatever it hits instead, if anything, is a different id).
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => (b.title ?? "").startsWith("Hide"))?.click();
  });
  await sleep(250);
  const hidden = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").at(-1) ?? null);
  assert(hidden?.layers?.at(-1)?.visible === false, "the eye posts persisted visibility, not session state");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    [...rows[0].querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"))?.click();
  });
  await sleep(250);
  const reassign = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").at(-1) ?? null);
  const members = [...(reassign?.layers?.[0]?.surfaces ?? [])];
  assert(!members.includes(picked), `the hidden face is unpickable — assigning the centre click did not reselect it (Default now holds ${JSON.stringify(members)})`);
  // Re-showing restores pickability of the same face.
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => (b.title ?? "").startsWith("Show"))?.click();
  });
  await sleep(250);
  const shown = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "layersChanged").at(-1) ?? null);
  assert(shown?.layers?.at(-1)?.visible === true, "re-showing posts visible:true again");
});

test("layers: a locked member refuses Extrude Apply, then applies once unlocked", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  await page.click("#layers-new");
  await sleep(250);
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"))?.click();
  });
  await sleep(250);
  // Lock the layer holding the picked face.
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => (b.title ?? "").startsWith("Lock"))?.click();
  });
  await sleep(250);
  // Re-pick (assign cleared the selection) and open the Extrude form.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Extrude")?.click();
  });
  await sleep(250);
  const editsBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/locked layer/.test(status), `Apply on a locked member explains itself (got ${JSON.stringify(status)})`);
  const editsAfter = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  assert(editsAfter === editsBefore, "the refused op posts no editsChanged");
  // Unlocking restores Apply — the control proving the form and selection
  // were fine and only the lock refused.
  await page.evaluate(() => {
    const rows = document.querySelectorAll("#layers-body .part-row");
    const row = rows[rows.length - 1];
    [...row.querySelectorAll("button.part-btn")].find((b) => (b.title ?? "").startsWith("Unlock"))?.click();
  });
  await sleep(250);
  await page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const editsUnlocked = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  assert(editsUnlocked === editsBefore + 1, "Apply posts exactly one editsChanged once unlocked");
});

test("fillet form: a blank End radius posts a constant fillet, a filled one posts radius2", async (page) => {
  await populate(page);
  const status = await runModeFilter(page, "line", "longestN", "1");
  assert(/matched 1 of \d+/.test(status), `precondition: one edge is selected (got ${JSON.stringify(status)})`);
  await page.click("#select-menu"); // dismiss: runModeFilter opens the menu itself
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Fillet")?.click();
  });
  await sleep(250);
  const blank = await page.evaluate(() => document.querySelector('#edits-params input[data-name="amount2"]')?.value);
  assert(blank === "", `the End radius field starts blank (got ${JSON.stringify(blank)})`);
  const apply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  await apply();
  await sleep(300);
  let op = await lastOp();
  assert(op?.op === "fillet" && op.radius === 1 && !("radius2" in op), `blank End radius posts a constant fillet (got ${JSON.stringify(op)})`);
  await page.evaluate(() => {
    const set = (n, v) => { const i = document.querySelector(`#edits-params input[data-name="${n}"]`); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); };
    set("amount", "0.5");
    set("amount2", "2");
  });
  await apply();
  await sleep(300);
  op = await lastOp();
  assert(op?.op === "fillet" && op.radius === 0.5 && op.radius2 === 2, `a filled End radius posts radius2 (got ${JSON.stringify(op)})`);
});

test("numeric fields: a decimal comma reads as a dot in a plain number and is refused inside an expression", async (page) => {
  await populate(page);
  const status = await runModeFilter(page, "line", "longestN", "1");
  assert(/matched 1 of \d+/.test(status), `precondition: one edge is selected (got ${JSON.stringify(status)})`);
  await page.click("#select-menu");
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Fillet")?.click();
  });
  await sleep(250);
  const set = (v) => page.evaluate((v) => {
    const i = document.querySelector('#edits-params input[data-name="amount"]');
    i.value = v;
    i.dispatchEvent(new Event("input", { bubbles: true }));
  }, v);
  const apply = () => page.evaluate(() => {
    [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
  });
  const sentCount = () => page.evaluate(() => (window.__sent ?? []).filter((x) => x.type === "editsChanged").length);
  const lastOp = () => page.evaluate(() => (window.__sent ?? []).findLast((x) => x.type === "editsChanged")?.ops.at(-1));
  await set("0,5");
  await apply();
  await sleep(300);
  const op = await lastOp();
  assert(op?.op === "fillet" && op.radius === 0.5 && !op.exprs, `"0,5" posts radius 0.5 with no expression (got ${JSON.stringify(op)})`);
  const before = await sentCount();
  await set("1,5+2");
  await apply();
  await sleep(300);
  assert((await sentCount()) === before, "a bare comma inside an expression posts no op");
  const msg = await page.evaluate(() => document.querySelector("#edits-params")?.textContent ?? "");
  assert(/decimal separator/.test(msg), "the refusal names the decimal-comma rule");
});

const BREP_HEALTH_REPORT = {
  valid: false,
  counters: { solids: 1, shells: 1, faces: 36, edges: 98, looseEdges: 0, looseFaces: 0, looseWires: 0, solidsWithVoids: 0 },
  openBoundaryEdgeCount: 0,
  freeBoundaries: [],
  freeBoundaryCount: 0,
  solids: [{ solidId: "solid-0", valid: false, shellCount: 1, openShellCount: 0, openBoundaryEdgeCount: 0, signedVolume: 24 }],
  issues: [
    { id: "solid-0", statuses: [], valid: false },
    { id: "face-3", statuses: ["UnorientableShape"], valid: false },
  ],
  issueCount: 2,
  analyzedSubshapes: 135,
  selfIntersection: null,
  elapsedMs: 120,
};

const BREP_HEALTH_REPORT_SELFX = {
  ...BREP_HEALTH_REPORT,
  selfIntersection: {
    sampled: true,
    linearDeflection: 0.1,
    checkedTriangles: 1708,
    rawPairs: 2998,
    counts: { meshNeighbours: 107, sameFace: 2891, sharedEdge: 0, crossSolid: 0, coplanarIntra: 0, transverseIntra: 0 },
    facePairs: ["face-0<->face-0(same-face)"],
    facePairCount: 1,
    conformity: { conforming: true, numPartialOverlaps: 0, numUnweldedFacets: 0, numBoundaryFacets: 0, numNonManifoldFacets: 0 },
  },
};

test("brep health: Check posts a request; the reply renders named statuses; a stale reply is ignored", async (page) => {
  await populate(page); // bull.stp — B-rep, eligible
  await openAdvanced(page);
  const shown = await page.evaluate(() => document.getElementById("brep-health-panel")?.offsetParent !== null);
  assert(shown, "the B-rep Health section is genuinely rendered for a B-rep source");
  assert(await page.evaluate(() => document.getElementById("brep-health-rebuild")?.offsetParent !== null), "the Rebuild valid solid… button is rendered beside Check");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#brep-health-rebuild");
  assert(await page.evaluate(() => (window.__sent ?? []).some((m) => m.type === "rebuildBrepButtonClicked")), "Rebuild valid solid… posts rebuildBrepButtonClicked (host owns the save dialog and refit)");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#brep-health-check");
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "brepHealthRequest").at(-1) ?? null);
  assert(req !== null && typeof req.requestId === "string", `Check posts a brepHealthRequest (got ${JSON.stringify(req)})`);
  const busy = await page.evaluate(() => document.getElementById("brep-health-check").disabled);
  assert(busy, "Check disables while a request is in flight");
  assert(await page.evaluate(() => document.getElementById("brep-health-rebuild").disabled), "Rebuild also disables while a Check request is in flight");
  await page.evaluate(([report]) => window.postMessage({ type: "brepHealthResult", requestId: "stale", report }, "*"), [BREP_HEALTH_REPORT]);
  await sleep(150);
  const stale = await page.evaluate(() => document.getElementById("brep-health-body")?.textContent ?? "");
  assert(/Checking/.test(stale), `a stale reply renders nothing (got ${JSON.stringify(stale.slice(0, 80))})`);
  await page.evaluate(([id, report]) => window.postMessage({ type: "brepHealthResult", requestId: id, report }, "*"), [req.requestId, BREP_HEALTH_REPORT]);
  await sleep(200);
  const view = await page.evaluate(() => ({
    text: document.getElementById("brep-health-body")?.textContent ?? "",
    issues: [...document.querySelectorAll(".brep-health-issue")].map((r) => r.dataset.entityId),
    enabled: !document.getElementById("brep-health-check").disabled,
  }));
  assert(/INVALID per BRepCheck/.test(view.text), `the summary states OCCT's verdict (got ${JSON.stringify(view.text.slice(0, 120))})`);
  assert(/UnorientableShape/.test(view.text), "the named status renders");
  assert(JSON.stringify(view.issues) === JSON.stringify(["solid-0", "face-3"]), `one row per issue (got ${JSON.stringify(view.issues)})`);
  assert(view.enabled, "Check re-enables after the reply");
  // Hover highlights through renderSelection only — nothing enters the SelectionSet.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.hover('.brep-health-issue[data-entity-id="face-3"]');
  await sleep(100);
  const leaked = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "partsChanged" || m.type === "editsChanged").length);
  assert(leaked === 0, "hovering an issue row posts nothing to the host");
});

test("brep health: the hidden attribute genuinely hides the section", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const height = await page.evaluate(() => {
    const el = document.getElementById("brep-health-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#brep-health-panel[hidden] renders nothing (got ${height}px)`);
});

test("brep health: the Self-intersection checkbox opts into the sampled fact and the row renders", async (page) => {
  await populate(page); // bull.stp — B-rep, eligible
  await openAdvanced(page);
  // Opt in: the flag follows the checkbox.
  await page.check("#brep-health-selfx");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#brep-health-check");
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "brepHealthRequest").at(-1) ?? null);
  assert(req !== null && req.selfIntersection === true, `Check posts selfIntersection:true when checked (got ${JSON.stringify(req)})`);
  await page.evaluate(([id, report]) => window.postMessage({ type: "brepHealthResult", requestId: id, report }, "*"), [req.requestId, BREP_HEALTH_REPORT_SELFX]);
  await sleep(200);
  const text = await page.evaluate(() => document.getElementById("brep-health-body")?.textContent ?? "");
  assert(/Self-intersection \(sampled 0\.1 mm\)/.test(text), `the sampled row renders its tolerance (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(/1 pair\(s\): face-0<->face-0\(same-face\)/.test(text), `the row names the crossing pair (got ${JSON.stringify(text.slice(0, 300))})`);
  // Opt out again: the flag follows, and a report without the fact renders no row.
  await page.uncheck("#brep-health-selfx");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#brep-health-check");
  const plain = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "brepHealthRequest").at(-1) ?? null);
  assert(plain !== null && plain.selfIntersection === false, `Check posts selfIntersection:false when unchecked (got ${JSON.stringify(plain)})`);
  await page.evaluate(([id, report]) => window.postMessage({ type: "brepHealthResult", requestId: id, report }, "*"), [plain.requestId, BREP_HEALTH_REPORT]);
  await sleep(200);
  const plain2 = await page.evaluate(() => document.getElementById("brep-health-body")?.textContent ?? "");
  assert(!/Self-intersection/.test(plain2), "a report without the fact renders no sampled row");
});

test("surface tools: each action posts a typed request, replies render facts, stale/cancelled replies behave, hidden hides", async (page) => {
  await populate(page); // bull.stp — B-rep, eligible
  await openAdvanced(page);
  const shown = await page.evaluate(() => document.getElementById("surface-tools-panel")?.offsetParent !== null);
  assert(shown, "the Surface Tools section is genuinely rendered for a B-rep source");
  // Project
  await page.evaluate(() => (window.__sent.length = 0));
  await page.fill("#surface-project-maxdist", "0.25");
  await page.click("#surface-project");
  const proj = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "surfaceToolRequest").at(-1) ?? null);
  assert(proj && proj.tool === "projectToCad" && proj.maxDistance === 0.25 && typeof proj.requestId === "string", `Project posts a typed request (got ${JSON.stringify(proj)})`);
  const busy = await page.evaluate(() => document.getElementById("surface-project").disabled && document.getElementById("surface-prism").disabled);
  assert(busy, "both actions disable while a request is in flight");
  const rows = [["Projected", "128"], ["Max move", "0.0128 mm"]];
  await page.evaluate(([rows]) => window.postMessage({ type: "surfaceToolResult", requestId: "stale", tool: "projectToCad", rows, written: "/x.vtu", warnings: [] }, "*"), [rows]);
  await sleep(150);
  assert(/Working/.test(await page.evaluate(() => document.getElementById("surface-tools-result").textContent)), "a stale reply renders nothing");
  await page.evaluate(([id, rows]) => window.postMessage({ type: "surfaceToolResult", requestId: id, tool: "projectToCad", rows, written: "/tmp/out.vtu", warnings: ["2 point(s) could not be projected"] }, "*"), [proj.requestId, rows]);
  await sleep(200);
  const view = await page.evaluate(() => ({
    text: document.getElementById("surface-tools-result").textContent,
    rowCount: document.querySelectorAll(".surface-result-row").length,
    enabled: !document.getElementById("surface-project").disabled && !document.getElementById("surface-prism").disabled,
  }));
  assert(view.rowCount === 2 && /Projected128/.test(view.text) && /Wrote \/tmp\/out\.vtu/.test(view.text) && /could not be projected/.test(view.text), `the reply renders its rows, path and warning (got ${JSON.stringify(view.text)})`);
  assert(view.enabled, "both actions re-enable after the reply");
  // Prism: validation happens in the webview, no request for a bad value
  await page.evaluate(() => (window.__sent.length = 0));
  await page.fill("#surface-prism-layers", "0");
  await page.click("#surface-prism");
  const none = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "surfaceToolRequest").length);
  assert(none === 0, "an out-of-range layer count posts nothing");
  assert(/Layers must be an integer/.test(await page.evaluate(() => document.getElementById("surface-tools-result").textContent)), "...and says why");
  await page.fill("#surface-prism-layers", "4");
  await page.fill("#surface-prism-height", "0.05");
  await page.fill("#surface-prism-growth", "1.5");
  await page.check("#surface-prism-reverse");
  await page.click("#surface-prism");
  const prism = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "surfaceToolRequest").at(-1) ?? null);
  assert(
    prism && prism.tool === "prismLayers" && prism.targetSize === 1 && prism.firstHeight === 0.05 && prism.numLayers === 4 && prism.growth === 1.5 && prism.reverse === true,
    `Grow layers posts every field (got ${JSON.stringify(prism)})`
  );
  // A cancelled dialog clears the "Working…" message without an error; a real error is shown
  await page.evaluate(([id]) => window.postMessage({ type: "surfaceToolError", requestId: id, tool: "prismLayers", message: "Cancelled.", cancelled: true }, "*"), [prism.requestId]);
  await sleep(150);
  assert((await page.evaluate(() => document.getElementById("surface-tools-result").textContent)) === "", "a cancelled dialog leaves no message");
  await page.click("#surface-prism");
  const again = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "surfaceToolRequest").at(-1));
  await page.evaluate(([id]) => window.postMessage({ type: "surfaceToolError", requestId: id, tool: "prismLayers", message: "boom" }, "*"), [again.requestId]);
  await sleep(150);
  assert(/boom/.test(await page.evaluate(() => document.querySelector("#surface-tools-result .mesh-health-message-error")?.textContent ?? "")), "an error renders as an error message");
  const height = await page.evaluate(() => {
    const el = document.getElementById("surface-tools-panel");
    el.hidden = true;
    return el.getBoundingClientRect().height;
  });
  assert(height === 0, `#surface-tools-panel[hidden] renders nothing (got ${height}px)`);
});

// ── Tier 0 Phase 2: save-point-locked history ─────────────────────────────
//
// Baked rows (ops already saved into the source file) render locked and
// refuse timeline interaction; the unit-testable gates live in
// `editsModel.test.ts` — what needs the real bundle here is the rendering
// (locked class, lock marker, no ✕) and that a refused jump posts nothing.

const sentOf = (page, type) => page.evaluate((t) => window.__sent.filter((m) => m.type === t), type);

test("parameters table: reorder is refused across a dependency, import reports the bad row, favourite pins", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [],
    variables: [
      { name: "L", expr: "10", value: 10 },
      { name: "W", expr: "L/2", value: 5 },
    ],
  });
  await sleep(300);
  // Moving W above L breaks the define-above rule: refused, nothing posted.
  const before = (await sentOf(page, "editsChanged")).length;
  await page.evaluate(() => document.querySelectorAll(".variable-row")[1].querySelector(".variable-move").click());
  await sleep(200);
  const names = await page.evaluate(() => [...document.querySelectorAll(".variable-row .variable-name")].map((i) => i.value));
  assert(names.join() === "L,W", `reorder across a dependency is refused (got ${names})`);
  assert((await sentOf(page, "editsChanged")).length === before, "a refused move writes nothing");
  // Import: five CSV rows, one invalid -> four land, the bad one is reported.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["Name,Expression,Comment\nA,1,one\nB,A+1,\n1bad,3,\nC,B*2,\nD,C+1,note\n"], "v.csv", { type: "text/csv" }));
    const input = document.getElementById("variables-import-file");
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
  });
  await sleep(500);
  const preview = await page.evaluate(() => [...document.querySelectorAll("#variables-import-list li")].map((li) => li.textContent));
  assert(preview.length === 5 && preview[0] === "add A = 1", `the import is previewed before anything changes (got ${preview.join(" | ")})`);
  assert((await page.evaluate(() => document.querySelectorAll(".variable-row").length)) === 2, "a preview writes nothing");
  await page.evaluate(() => document.getElementById("variables-import-confirm").click());
  await sleep(300);
  const after = await page.evaluate(() => [...document.querySelectorAll(".variable-row .variable-name")].map((i) => i.value));
  assert(after.join() === "L,W,A,B,C,D", `four valid rows imported, the invalid one dropped (got ${after})`);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/4 added/.test(status) && /1 rejected/.test(status) && preview.some((l) => l.startsWith("row 3 rejected")), `the rejected row is reported (status: ${status})`);
  // Favourite pins to the top of the view but not the evaluation order.
  await page.evaluate(() => [...document.querySelectorAll(".variable-row")].find((r) => r.querySelector(".variable-name").value === "D").querySelector(".variable-star").click());
  await sleep(300);
  const view = await page.evaluate(() => [...document.querySelectorAll(".variable-row .variable-name")].map((i) => i.value));
  assert(view[0] === "D", `a favourite renders first (got ${view})`);
  const sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.variables.map((v) => v.name).join() === "L,W,A,B,C,D" && sent.variables[5].favourite === true, "the stored order is unchanged and carries favourite");
});

test("navigation presets: Fusion pans on middle-drag and orbits on Shift+middle-drag; Default orbits on left-drag", async (page) => {
  await populate(page);
  await sleep(900); // let any settling animation finish
  const box = await viewportBox(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  // How many canvas pixels a drag changes (pointer parked afterwards, so hover tint is not counted).
  const pixelsMoved = async (button, shift) => {
    const before = await parkedShot(page);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button });
    await page.mouse.move(cx + 120, cy + 60, { steps: 12 });
    await page.mouse.up({ button });
    if (shift) await page.keyboard.up("Shift");
    await sleep(900); // damping settles
    return canvasDiffCount(page, before, await parkedShot(page));
  };
  const defaults = (navigationPreset) => ({ type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: true, upAxis: "y", singleKeyCommands: false, navigationPreset });
  // A real camera move changes >100k canvas pixels; hover-tint residue changes a few thousand at most.
  const MOVED = 60000, STILL = 25000;
  const base = await pixelsMoved("left", false);
  assert(base > MOVED, `Default: a left-drag orbits (${base} pixels changed)`);
  await post(page, defaults("fusion"));
  await sleep(900);
  const fusionLeft = await pixelsMoved("left", false);
  assert(fusionLeft < STILL, `Fusion: a left-drag does not move the camera (${fusionLeft} pixels changed)`);
  const fusionRight = await pixelsMoved("right", false);
  assert(fusionRight < STILL, `Fusion: a right-drag does not move the camera (${fusionRight} pixels changed)`);
  const fusionMiddle = await pixelsMoved("middle", false);
  assert(fusionMiddle > MOVED, `Fusion: a middle-drag pans (${fusionMiddle} pixels changed)`);
  const fusionOrbit = await pixelsMoved("middle", true);
  assert(fusionOrbit > MOVED, `Fusion: Shift+middle-drag orbits (${fusionOrbit} pixels changed)`);
  await post(page, defaults("default"));
  await sleep(900);
  const back = await pixelsMoved("left", false);
  assert(back > MOVED, `Default again: the left-drag that did nothing under Fusion orbits (${back} pixels changed)`);
});

test("navigation presets: Touchpad pans on a two-finger scroll and zooms on a pinch; Default zooms on any wheel", async (page) => {
  await populate(page);
  const defaults = (navigationPreset) => ({ type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: false, upAxis: "y", singleKeyCommands: false, navigationPreset });
  await post(page, defaults("touchpad"));
  await sleep(900);
  const box = await viewportBox(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  // Centroid and area of everything that is not the flat background: the model alone (grid and axes are off).
  const bounds = (b64) => page.evaluate(async (b) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    const bg = [data[0], data[1], data[2]];
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 24) { n++; sx += x; sy += y; }
    }
    return { cx: n ? sx / n : 0, cy: n ? sy / n : 0, area: n };
  }, b64);
  const base = await bounds(await parkedShot(page));
  assert(base.area > 2000, `precondition: the model is visible (${JSON.stringify(base)})`);
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 60); // plain wheel = two-finger scroll
  await sleep(700);
  const panned = await bounds(await parkedShot(page));
  assert(Math.abs(panned.cy - base.cy) > 8 && Math.abs(panned.area - base.area) < base.area * 0.08,
    `Touchpad: a plain scroll pans — the model moves (${base.cy.toFixed(1)} → ${panned.cy.toFixed(1)}) without changing size (area ${base.area} → ${panned.area})`);
  assert(panned.cy < base.cy, `...scrolling down moves the content up (${base.cy.toFixed(1)} → ${panned.cy.toFixed(1)})`);
  // Pinch = a wheel event with ctrlKey: OrbitControls zooms it.
  await page.evaluate(([x, y]) => {
    const canvas = document.querySelector("#app canvas:last-of-type") ?? document.querySelector("canvas");
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, [cx, cy]);
  await sleep(700);
  const zoomed = await bounds(await parkedShot(page));
  assert(zoomed.area > panned.area * 1.15, `Touchpad: a pinch (Ctrl-wheel) zooms in (area ${panned.area} → ${zoomed.area})`);
  // Default: the same plain wheel zooms.
  await post(page, defaults("default"));
  await sleep(900);
  const before = await bounds(await parkedShot(page));
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -200);
  await sleep(700);
  const after = await bounds(await parkedShot(page));
  assert(Math.abs(after.area - before.area) > before.area * 0.1, `Default: a plain wheel zooms (area ${before.area} → ${after.area})`);
});

test("navigation cube: isometric, face and roll targets follow the camera", async (page) => {
  await populate(page);
  const box = await viewportBox(page);
  // Click the drawing's 280-unit coordinates in the actual 112 CSS pixel inset.
  const click = async (x, y) => {
    await page.evaluate(() => (window.__sent.length = 0));
    await page.mouse.click(box.x + 10 + x * 112 / 280, box.y + 10 + y * 112 / 280);
    await page.waitForFunction(() => window.__sent.some(m => m.type === "viewChanged"), null, { timeout: 5000 });
    return page.evaluate(() => window.__sent.filter(m => m.type === "viewChanged").at(-1).view);
  };
  const iso = await click(226, 230);
  assert(iso.viewDirection.every(v => Math.abs(v - 1 / Math.sqrt(3)) < 1e-4), "small cube returns to isometric");
  const front = await click(106, 164);
  assert(front.viewDirection[2] > 0.999, "FRONT still looks from +Z");
  const rolled = await click(75, 46);
  assert(rolled.viewDirection[2] > 0.999 && rolled.cameraUp[0] > 0.999, "roll changes up by 90 degrees without orbiting");
});

test("look at face: the context-menu entry fetches the face normal and turns the camera onto it", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);
  const shown = await page.evaluate(() => { const b = document.getElementById("ctx-look-at-face"); return !!b && b.getClientRects().length > 0; });
  assert(shown, "right-clicking a B-rep face offers Look at face");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => document.getElementById("ctx-look-at-face").click());
  await sleep(250);
  const req = await page.evaluate(() => (window.__sent ?? []).find((m) => m.type === "entityFactsRequest" && String(m.requestId).startsWith("lookat-")) ?? null);
  assert(req !== null, "choosing it issues its own entityFactsRequest");
  // A non-planar reply refuses by name and does not move the camera.
  await post(page, { type: "entityFactsResult", requestId: req.requestId, facts: { entityId: req.entityId, entityType: "surface", surfaceType: "cylinder" } });
  await sleep(200);
  const refused = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/cylinder face — pick a planar face/.test(refused), `a non-planar face is refused by name (got ${JSON.stringify(refused)})`);
  // A planar reply turns the camera to ±normal (the sign follows the current side).
  await page.evaluate(() => (window.__sent.length = 0));
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await sleep(250);
  await page.evaluate(() => document.getElementById("ctx-look-at-face").click());
  await sleep(250);
  const req2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "entityFactsRequest" && String(m.requestId).startsWith("lookat-")).at(-1));
  await post(page, { type: "entityFactsResult", requestId: req2.requestId, facts: { entityId: req2.entityId, entityType: "surface", normal: [1, 0, 0], planeOrigin: [0, 0, 0] } });
  await sleep(700);
  const dir = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view?.viewDirection ?? null);
  assert(Array.isArray(dir) && Math.abs(Math.abs(dir[0]) - 1) < 1e-6 && Math.abs(dir[1]) < 1e-6 && Math.abs(dir[2]) < 1e-6, `the camera looks along ±X (got ${JSON.stringify(dir)})`);
});

test("form ergonomics: stacked Simulation and FE Mesh leave room for Edits", async (page) => {
  await populate(page);
  for (const [width, height] of [[1360, 900], [820, 640]]) {
    await page.setViewportSize({ width, height });
    const report = await page.evaluate(() => {
      const area = document.getElementById("edits-scroll");
      area.scrollIntoView({ block: "nearest" });
      const rect = area.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        reachable: area.contains(hit),
        height: rect.height,
        simulation: document.getElementById("pt-section").clientHeight,
        meshing: document.getElementById("meshing-body").clientHeight,
      };
    });
    assert(report.reachable && report.height >= 80 && report.simulation > 0 && report.meshing > 0,
      `stacked panels retain usable bodies at ${width}×${height} (got ${JSON.stringify(report)})`);
  }
});

test("form ergonomics: the Apply row stays inside the scrolling Edits area on a long form at a short height", async (page) => {
  await populate(page);
  await page.setViewportSize({ width: 820, height: 640 });
  // Give the Edits section the sidebar: the tree and Parts sections would otherwise take all of it.
  await page.evaluate(() => { for (const id of ["tree-panel", "parts-panel"]) document.getElementById(id)?.classList.add("collapsed"); });
  await sleep(300);
  const names = ["Loft", "Sweep", "Wrap", "Extrude"];
  let report = null;
  for (const n of names) {
    await page.evaluate((name) => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === name)?.click(), n);
    await sleep(250);
    report = await page.evaluate(() => {
      const scroll = document.getElementById("edits-scroll");
      const row = document.querySelector("#edits-params > .compose-footer");
      if (!scroll || !row) return null;
      // Scroll the form's top to the top of the area (how a user reaches a long form).
      const top = document.getElementById("edits-params").getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
      scroll.scrollTop = top;
      const sr = scroll.getBoundingClientRect();
      const rr = row.getBoundingClientRect();
      return { name: document.querySelector(".op-btn.active .op-name")?.textContent ?? "?", formHeight: document.getElementById("edits-params").getBoundingClientRect().height, scrollHeight: sr.height, rowBottom: rr.bottom, scrollBottom: sr.bottom, shown: row.getClientRects().length > 0 };
    });
    if (report && report.formHeight > report.scrollHeight) break;
    await page.evaluate((name) => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === name)?.click(), n); // collapse
    await sleep(150);
  }
  assert(report !== null, "a form with an Apply footer was opened");
  assert(report.formHeight > report.scrollHeight, `precondition: the form (${report.name}) is taller than the scroll area (${Math.round(report.formHeight)} vs ${Math.round(report.scrollHeight)})`);
  assert(report.shown && report.rowBottom <= report.scrollBottom + 1, `the Apply row is pinned inside the scroll area while the form fills it (row bottom ${report.rowBottom}, area bottom ${report.scrollBottom})`);
  // Control: without the sticky class the same row sits below the fold.
  const unpinned = await page.evaluate(() => {
    const row = document.querySelector("#edits-params > .compose-footer");
    row.classList.remove("compose-footer");
    const sc = document.getElementById("edits-scroll");
    return row.getBoundingClientRect().bottom > sc.getBoundingClientRect().bottom;
  });
  assert(unpinned, "control: an unpinned Apply row is below the fold on the same form");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("form ergonomics: the form header collapses the fields and keeps every typed value", async (page) => {
  await populate(page);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Box")?.click());
  await sleep(200);
  const hdr = await page.evaluate(() => ({
    title: document.querySelector("#edits-params > .edits-form-header .edits-form-title")?.textContent,
    tint: document.querySelector("#edits-params .edits-form-tint")?.className ?? "",
    footerDirect: !!document.querySelector("#edits-params > .compose-footer"),
  }));
  assert(hdr.title === "Box", `the header names the op (got ${JSON.stringify(hdr.title)})`);
  assert(/edits-form-tint-add/.test(hdr.tint), `Box carries the add tint (got ${hdr.tint})`);
  assert(hdr.footerDirect, "the Apply row is still a direct child of #edits-params");
  const field = await page.evaluate(() => {
    const el = document.querySelector("#edits-params .edits-form-body input");
    el.value = "37.5";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.getAttribute("data-name") ?? el.name ?? "";
  });
  const visible = () => page.evaluate(() => document.querySelector("#edits-params .edits-form-body input")?.offsetParent !== null);
  assert(await visible(), "precondition: the field is rendered");
  await page.click("#edits-params .edits-form-toggle");
  await sleep(150);
  assert(!(await visible()), "collapsing hides the fields (rendered, not just the attribute)");
  assert(await page.evaluate(() => document.querySelector("#edits-params > .compose-footer") !== null), "the Apply row survives the collapse");
  await page.click("#edits-params .edits-form-toggle");
  await sleep(150);
  assert(await visible(), "expanding shows them again");
  const kept = await page.evaluate(() => document.querySelector("#edits-params .edits-form-body input").value);
  assert(kept === "37.5", `the typed value survives collapse and expand (got ${JSON.stringify(kept)}, field ${field})`);
});

test("ribbon: the menubar Ribbon button hides the strip, the toolbar takes over, state persists and restores", async (page) => {
  await populate(page);
  const geo = () => page.evaluate(() => ({
    ribbonShown: document.getElementById("ribbon").getClientRects().length > 0,
    toolbarShown: document.getElementById("toolbar").getClientRects().length > 0,
    pressed: document.getElementById("ribbon-toggle").getAttribute("aria-pressed"),
    btnShown: document.getElementById("ribbon-toggle").getClientRects().length > 0,
    viewGap: Math.abs(document.querySelector("#app canvas:not([id])").height / devicePixelRatio - document.getElementById("app").clientHeight),
  }));
  const shown = await geo();
  assert(shown.ribbonShown && shown.pressed === "true" && shown.btnShown, `control: the ribbon is shown when viewerDefaults carries no ribbon field (harness fallback, not the product default) (got ${JSON.stringify(shown)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#ribbon-toggle");
  await sleep(300);
  const hidden = await geo();
  assert(!hidden.ribbonShown && hidden.pressed === "false" && hidden.btnShown, `clicking hides the strip (rendered) and the button stays reachable (got ${JSON.stringify(hidden)})`);
  assert(shown.viewGap <= 1 && hidden.viewGap <= 1, `the 3D view takes the room the strip gave up (off by ${shown.viewGap} → ${hidden.viewGap} px)`);
  assert(!shown.toolbarShown && hidden.toolbarShown, `the floating toolbar is off while the strip shows and on when it does not (${shown.toolbarShown} → ${hidden.toolbarShown})`);
  await sleep(900);
  const saved = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);
  assert(saved?.ribbonHidden === true, `hiding is persisted (got ${JSON.stringify(saved?.ribbonHidden)})`);
  await page.click("#ribbon-toggle");
  await sleep(400);
  const back = await geo();
  assert(back.ribbonShown && !back.toolbarShown, `clicking again restores the strip and hides the toolbar (got ${JSON.stringify(back)})`);
  const buttons = await page.evaluate(() => [...document.querySelectorAll("#ribbon-groups .ribbon-btn")].filter((b) => b.getClientRects().length > 0).length);
  assert(buttons > 5, `the strip's buttons lay out again after being shown (got ${buttons} rendered)`);
  await sleep(900);
  const cleared = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);
  assert(cleared && !("ribbonHidden" in cleared), "the default writes nothing");
  const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };
  await post(page, { type: "viewState", view: { ...baseView, ribbonHidden: true } });
  await sleep(500);
  assert(!(await geo()).ribbonShown, "a restored viewState with ribbonHidden hides the strip");
  await post(page, { type: "viewState", view: baseView });
  await sleep(500);
  assert((await geo()).ribbonShown, "…and a sidecar without it shows it again");
});

// Controls that are more than a button (saved views, markup tools, pinned
// measurements, the Select menu) are MOVED into the ribbon and back, so each
// must work from there, exist once, and return to its own toolbar menu.
test("ribbon: the toolbar's richer controls work from the ribbon and go back when it is hidden", async (page) => {
  await populate(page);
  const homes = () => page.evaluate(() => Object.fromEntries(
    ["select-menu", "bookmark-group", "markup-tool", "markup-color-field", "annotations-list", "step-pmi-section"].map((id) => {
      const all = document.querySelectorAll(`[id="${id}"]`);
      return [id, all.length === 1 ? (all[0].closest("#toolbar") ? "toolbar" : all[0].closest("#ribbon") ? "ribbon" : "?") : `x${all.length}`];
    })));
  const order = () => page.evaluate(() => [...document.querySelectorAll("#toolbar [id]")].map((e) => e.id).join());
  assert(Object.values(await homes()).every((h) => h === "ribbon"), `all sit in the ribbon, once each (got ${JSON.stringify(await homes())})`);

  // Select works on the Model tab: what a click picks changes in the middle of modelling.
  await openRibbonTab(page, "model");
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="line"]');
  await page.click("#select-menu");
  assert(await page.evaluate(() => document.getElementById("sel-toggle").getAttribute("aria-checked") === "true" && document.querySelector('.sel-mode[data-mode="line"]').classList.contains("active")), "Select picks edges from the Model tab");

  // Save a view, then restore it from the Navigate list.
  await openRibbonTab(page, "view");
  await page.click('.ribbon-section[data-section="view/Navigate"]');
  await page.click("#bookmark-save");
  await page.fill("#bookmark-name-input", "Front left");
  await page.click("#bookmark-name-ok");
  await sleep(150);
  assert(await page.evaluate(() => document.getElementById("bookmark-list").textContent.includes("Front left") && document.getElementById("bookmark-list").getClientRects().length > 0), "a saved view is listed under Navigate");
  await page.keyboard.press("Escape");

  // Draw with a chosen markup tool.
  await page.click('#ribbon [data-item="click:markup-toggle"]');
  await page.click('.ribbon-section[data-section="view/Markup"]');
  await page.click('.markup-tool-btn[data-tool="arrow"]');
  assert(await page.evaluate(() => document.querySelector('.markup-tool-btn[data-tool="arrow"]').classList.contains("active")), "a markup tool is chosen from the Markup list");
  await page.keyboard.press("Escape");
  await page.click('#ribbon [data-item="click:markup-toggle"]');

  await page.click("#ribbon-toggle");
  await sleep(200);
  const home = await homes();
  assert(Object.values(home).every((h) => h === "toolbar"), `hiding the ribbon sends them back (got ${JSON.stringify(home)})`);
  const before = await order();
  await page.click("#ribbon-toggle"); await page.click("#ribbon-toggle");
  await sleep(150);
  assert((await order()) === before, "…each to its own place in its menu");
  await page.click("#view-menu");
  assert(await page.evaluate(() => document.getElementById("bookmark-list").getClientRects().length > 0 && document.getElementById("bookmark-list").textContent.includes("Front left")), "…where the saved view is still listed");
});

test("ribbon: pinning puts a command on the bar and keeps it; Full shows everything; earlier choices carry over", async (page) => {
  const reload = async (seed) => {
    if (seed) await page.evaluate((v) => { localStorage.clear(); for (const [k, x] of Object.entries(v)) localStorage.setItem(`viewer.ribbon.cad${k}`, JSON.stringify(x)); }, seed);
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.__sent?.some((m) => m.type === "ready"));
    await populate(page);
    await page.setViewportSize({ width: 1360, height: 900 });
    await sleep(200);
  };
  const onBar = (id) => page.evaluate((i) => !!document.querySelector(`#ribbon-groups [data-item="${i}"]`), id);
  const titles = () => page.evaluate(() => [...document.querySelectorAll("#ribbon-groups .ribbon-group")].map((g) => g.dataset.group));
  await reload({});
  assert(!(await onBar("op:loft")), "Loft starts off the bar");
  // Keyboard only: open the list, walk to Loft's pin, press it.
  await page.focus('.ribbon-section[data-section="model/Features"]');
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  assert(await page.evaluate(() => document.activeElement?.dataset.item === "op:sweep"), "Enter opens a section's list and ArrowDown enters it");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  assert(await page.evaluate(() => document.activeElement?.getAttribute("aria-labelledby")?.split(" ").map((i) => document.getElementById(i)).map((e) => e.getAttribute("aria-label") ?? e.textContent).join() === "Pin to the bar,Loft"), "arrows reach each row's pin");
  await page.keyboard.press("Enter");
  await sleep(120);
  const pinned = await page.evaluate(() => ({ open: !!document.querySelector(".ribbon-section-menu:not(.hidden)"), title: document.activeElement?.title }));
  assert((await onBar("op:loft")) && pinned.open && pinned.title === "Unpin from the bar", `pinning adds it to the bar, with the list open and the focus kept (got ${JSON.stringify(pinned)})`);
  await page.keyboard.press("Escape");
  assert(await page.evaluate(() => document.activeElement?.dataset.section === "model/Features"), "Escape returns to the section's name");
  await reload();
  assert(await onBar("op:loft"), "the pin survives a reload");

  // The setting, and Customize over it.
  const defaults = (ribbonCommands) => post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: true, upAxis: "y", ribbon: true, ribbonCommands });
  await defaults("full");
  await sleep(150);
  assert((await onBar("op:rib")) || (await page.evaluate(() => !!document.querySelector('#ribbon-more-dropdown [data-item="op:rib"]'))), "ribbonCommands: full puts every command on the bar");
  await page.evaluate(() => document.dispatchEvent(new Event("find-ribbon-command")));
  await page.fill(".ribbon-settings input", "rib");
  assert(await page.evaluate(() => [...document.querySelectorAll(".ribbon-results button")].some((b) => b.textContent === "Rib")), "search finds a command");
  await page.click('.ribbon-settings button[title="Toggle ribbon customization"]');
  await page.click('.ribbon-bar-choice button:has-text("Essential")');
  await page.click('.ribbon-settings button[title="Close"]');
  assert(!(await onBar("op:rib")) && (await onBar("op:loft")), "choosing Essential in Customize wins over the setting, pins kept");

  // Stored by the version with 14 Model groups: stars are pins, hidden groups stay off the bar.
  await reload({ ".favorites": ["op:addHelix"], ".hidden": ["model/Curves", "model/Boolean", "model/Refine"], ".order": ["model/Features", "model/Primitives"] });
  assert(await onBar("op:addHelix"), "an earlier favorite is a pin");
  const t = await titles();
  assert(t[0] === "Features" && t[1] === "Primitives" && !t.includes("Combine"), `order kept, and a section whose sources were all hidden stays hidden (got ${JSON.stringify(t)})`);
  assert(!(await onBar("op:fillet")) && (await onBar("op:shell")), "a partly hidden section keeps that part off the bar");
  assert(await page.evaluate(() => !!document.querySelector('.ribbon-section-menu[data-section="model/Modify"] [data-item="op:fillet"]')), "…but still lists it");
  await reload({ ".favorites": "broken", ".hidden": { a: 1 }, ".order": [3, "nope"] });
  assert(eq(await titles(), RIBBON_GROUPS.model), "damaged stored values fall back to the default bar");
  await page.evaluate(() => localStorage.clear());
});

test("ribbon: Ctrl+K still finds what the toolbar held, and Spanish covers the new texts", async (page) => {
  await populate(page);
  for (const [query, label] of [["save current view", "Save current view"], ["turntable", "turntable"], ["selection mode", "Selection mode"]]) {
    await page.keyboard.press("Control+k");
    await page.keyboard.type(query);
    await sleep(120);
    const top = await page.evaluate(() => document.querySelector("#command-palette, .command-palette, [role=dialog]")?.textContent ?? document.body.innerText);
    assert(top.toLowerCase().includes(label.toLowerCase()), `Ctrl+K lists "${label}" with the ribbon on`);
    await page.keyboard.press("Escape");
  }
  await post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: true, upAxis: "y", ribbon: true, uiLocale: "es" });
  await sleep(200);
  const es = await page.evaluate(() => { const b = document.querySelector('.ribbon-section[data-section="model/Features"]'); return { title: b.title, pin: document.querySelector('.ribbon-section-menu[data-section="model/Features"] .ribbon-pin').title }; });
  assert(!/^More /.test(es.title) && !/^Pin /.test(es.pin), `section and pin texts are translated (got ${JSON.stringify(es)})`);
});

test("form ergonomics: the docked placement moves the one form over the viewport, keeps values, Apply and the cube clear", async (page) => {
  await populate(page);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Box")?.click());
  await sleep(200);
  await page.evaluate(() => {
    const el = document.querySelector("#edits-params .edits-form-body input");
    el.value = "41.5";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const dockState = () => page.evaluate(() => {
    const dock = document.getElementById("form-dock");
    const params = document.getElementById("edits-params");
    const app = document.getElementById("app").getBoundingClientRect();
    const dr = dock.getBoundingClientRect();
    const footer = document.querySelector("#edits-params > .compose-footer");
    const fr = footer?.getBoundingClientRect();
    return {
      inDock: params.parentElement === dock,
      dockRendered: dock.offsetParent !== null && dr.height > 0,
      paramCount: document.querySelectorAll("#edits-params").length,
      value: document.querySelector("#edits-params .edits-form-body input")?.value,
      clearOfCube: dr.left >= app.left + 112 + 10,
      insideApp: dr.right <= app.right + 0.5 && dr.top >= app.top - 0.5 && dr.bottom <= app.bottom + 0.5,
      footerShown: !!fr && fr.height > 0 && fr.bottom <= dr.bottom + 1,
      pressed: document.getElementById("edits-dock-toggle").getAttribute("aria-pressed"),
    };
  });
  const before = await dockState();
  assert(!before.inDock && !before.dockRendered && before.pressed === "false", `control: undocked, the dock is not rendered (got ${JSON.stringify(before)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#edits-dock-toggle");
  await sleep(300);
  const docked = await dockState();
  assert(docked.inDock && docked.dockRendered && docked.paramCount === 1, `the same form node now lives in the rendered dock (got ${JSON.stringify(docked)})`);
  assert(docked.value === "41.5", `the typed value survives the move (got ${JSON.stringify(docked.value)})`);
  assert(docked.clearOfCube && docked.insideApp, `the dock stays inside the viewport and clear of the orientation cube (got ${JSON.stringify(docked)})`);
  assert(docked.footerShown && docked.pressed === "true", "the Apply row is visible inside the dock and the toggle reads pressed");
  await sleep(900);
  const saved = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);
  assert(saved?.formsDocked === true, `docking is persisted in the view state (got ${JSON.stringify(saved?.formsDocked)})`);
  // A field edited while docked is the same field after undocking.
  await page.evaluate(() => {
    const el = document.querySelector("#form-dock .edits-form-body input");
    el.value = "42";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.click("#edits-dock-toggle");
  await sleep(200);
  const back = await dockState();
  assert(!back.inDock && !back.dockRendered && back.value === "42", `undocking returns the form (and its edited value) to the panel (got ${JSON.stringify(back)})`);
  await sleep(900);
  const cleared = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);
  assert(cleared && !("formsDocked" in cleared), "the default placement writes nothing (byte-stable sidecar)");
  // Restore is silent and applies the placement.
  await page.evaluate(() => (window.__sent.length = 0));
  const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };
  await post(page, { type: "viewState", view: { ...baseView, formsDocked: true } });
  await sleep(500);
  assert((await dockState()).inDock, "a restored viewState with formsDocked docks the form");
  await post(page, { type: "viewState", view: baseView });
  await sleep(500);
  assert(!(await dockState()).inDock, "…and a sidecar without it returns the form to the panel");
});

test("history rows: suppress toggles replay state, rename commits/cancels, delete warns about dependents", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [{ op: "addBox", center: [0, 0, 0], size: [4, 5, 6] }, { op: "addSphere", center: [9, 0, 0], radius: 2 }],
    variables: [],
  });
  await sleep(300);
  const visible = (sel) => page.evaluate((q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }, sel);
  assert(await visible('.edit-row[data-op-index="1"] .edit-suppress'), "the suppress button renders on an unbaked row");
  await page.evaluate(() => document.querySelector('.edit-row[data-op-index="1"] .edit-suppress').click());
  await sleep(300);
  let sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.ops[1].suppressed === true && sent.ops[0].suppressed === undefined, `suppress posts suppressed:true on that op only (got ${JSON.stringify(sent.ops)})`);
  assert(await page.evaluate(() => document.querySelector('.edit-row[data-op-index="1"]').classList.contains("edit-row-suppressed") && !document.querySelector('.edit-row[data-op-index="1"]').classList.contains("edit-row-skipped")), "a suppressed row is struck through, not shown as a failure");
  await page.evaluate(() => document.querySelector('.edit-row[data-op-index="1"] .edit-suppress').click());
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.ops[1].suppressed === undefined, "unsuppress removes the flag again");
  // Rename: Escape cancels, Enter commits.
  const dbl = () => page.evaluate(() => document.querySelector('.edit-row[data-op-index="0"] .edit-label').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  await dbl();
  await page.evaluate(() => { const i = document.querySelector(".edit-rename"); i.value = "Nope"; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await sleep(200);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.ops[0].label === undefined, "Escape cancels the rename");
  await dbl();
  await page.evaluate(() => { const i = document.querySelector(".edit-rename"); i.value = "Base block"; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.ops[0].label === "Base block", `Enter commits the label (got ${sent.ops[0].label})`);
  assert(await page.evaluate(() => document.querySelector('.edit-row[data-op-index="0"] .edit-label').textContent === "Base block"), "the row shows the label");
});

test("parameters table: promoting a model parameter makes the op follow the variable", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: [{ op: "addBox", center: [0, 0, 0], size: [4, 5, 6] }], variables: [] });
  await sleep(300);
  const rows = await page.evaluate(() => [...document.querySelectorAll("#model-params-body .mp-row")].map((r) => r.querySelector(".mp-name").textContent));
  assert(rows.includes("size[1]"), `model parameters list the box size (got ${rows})`);
  await page.evaluate(() => [...document.querySelectorAll("#model-params-body .mp-row")].find((r) => r.querySelector(".mp-name").textContent === "size[1]").querySelector(".mp-promote").click());
  await sleep(300);
  let sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.variables.length === 1 && sent.variables[0].value === 5, "a variable holding 5 was created");
  const v = sent.variables[0].name;
  // Changing the variable re-resolves the op the host receives.
  await page.evaluate((name) => {
    const e = document.querySelector(".variable-row .variable-expr");
    e.value = "9";
    e.dispatchEvent(new Event("change"));
  }, v);
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.ops[0].size[1] === 9, `the op follows the variable (size ${JSON.stringify(sent.ops[0].size)})`);
});

test("parameter handles: hole depth drags live on a literal, and variable-bound drag asks before changing the variable", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [
      { op: "addHole", targets: ["solid-0"], position: [0, 0, 0], axis: [0, 0, -1], radius: 2, depth: 10, exprs: { depth: "d" } },
      { op: "addHole", targets: ["solid-0"], position: [5, 0, 0], axis: [0, 0, -1], radius: 2, depth: 10, exprs: { depth: "d" } },
    ],
    variables: [{ name: "d", expr: "10", value: 10 }],
  });
  await sleep(250);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Hole")?.click();
  });
  await sleep(300);
  const depthInput = '#edits-params input[data-name="depth"]';
  // The populated fixture is bull.stp (bbox centre ~[79.4, 15.9, 40.5]);
  // put the hole mouth at its centre so the knob projects near screen centre.
  await page.evaluate(() => {
    const set = (name, vals) => {
      vals.forEach((v, i) => {
        const el = document.querySelector(`#edits-params input[data-name="${name}"][data-i="${i}"]`);
        el.value = String(v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    set("position", [79.375, 15.875, 40.513]);
    set("axis", [1, 0, 0]);
  });
  await sleep(200);
  assert((await page.inputValue(depthInput)) === "10", "the Hole form starts with the literal depth 10");
  const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };
  await post(page, { type: "viewState", view: baseView });
  await sleep(300);
  const box = await page.locator("#app").boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const probeDrag = async (dx, dy, variableMode) => {
    const before = await page.evaluate(() => document.querySelector('#edits-params input[data-name="depth"]').value);
    await page.mouse.move(cx + dx, cy + dy);
    await page.mouse.down();
    await page.mouse.move(cx + dx + 40, cy + dy + 25, { steps: 4 });
    const snap = await page.evaluate(([varMode, beforeVal]) => {
      const binding = document.querySelector('.compose-binding[data-binding-for="depth"]')?.textContent ?? "";
      const val = document.querySelector('#edits-params input[data-name="depth"]')?.value;
      const boxText = document.getElementById("param-handle-value")?.textContent ?? "";
      return { found: varMode ? binding.includes("→") : val !== beforeVal, binding, val, boxText };
    }, [variableMode, before]);
    if (snap.found) {
      await sleep(80);
      return snap;
    }
    await page.mouse.up();
    await sleep(80);
    await post(page, { type: "viewState", view: baseView });
    await sleep(180);
    return null;
  };
  let grab = null;
  let literalSnap = null;
  outer: for (const dy of [0, 18, -18, 36, -36, 54, -54, 72, -72]) {
    for (const dx of [0, 18, -18, 36, -36, 54, -54, 72, -72]) {
      const snap = await probeDrag(dx, dy, false);
      if (snap) { grab = { dx, dy }; literalSnap = snap; break outer; }
    }
  }
  assert(!!grab && !!literalSnap, "the hole depth handle knob is grabbable around the model centre");
  if (!grab || !literalSnap) return;
  await page.mouse.up();
  await sleep(250);
  assert(Number(literalSnap.val) !== 10 && Number.isFinite(Number(literalSnap.val)), `dragging a literal depth updates the field live (got ${literalSnap.val})`);
  assert(/Depth .*mm/.test(literalSnap.boxText), `the value box shows the depth with units (got ${JSON.stringify(literalSnap.boxText)})`);
  assert(await page.evaluate(() => document.querySelector(".param-handle-confirm") === null), "a literal drag commits no confirmation row");

  // Bind the form's depth field to the shared variable d (value 10, same knob
  // position as the literal default so the same grab point still finds it).
  await page.fill(depthInput, "d");
  await sleep(250);
  const badge = await page.evaluate(() => {
    const b = document.querySelector('.compose-binding[data-binding-for="depth"]');
    return b ? { text: b.textContent, hidden: b.hidden, rects: b.getClientRects().length } : null;
  });
  assert(!!badge && !badge.hidden && badge.rects > 0 && badge.text === "= d", `the bound row shows its variable (got ${JSON.stringify(badge)})`);
  assert((await page.inputValue(depthInput)) === "d", "filling an expression leaves the field as typed");
  await post(page, { type: "viewState", view: baseView });
  await sleep(250);

  // Drag → propose variable change; cancel leaves variables, ops and the field text untouched.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.mouse.move(cx + grab.dx, cy + grab.dy);
  await page.mouse.down();
  await page.mouse.move(cx + grab.dx + 40, cy + grab.dy + 25, { steps: 4 });
  const varSnap = await page.evaluate(() => ({
    binding: document.querySelector('.compose-binding[data-binding-for="depth"]')?.textContent ?? "",
    boxText: document.getElementById("param-handle-value")?.textContent ?? "",
    val: document.querySelector('#edits-params input[data-name="depth"]')?.value,
  }));
  await page.mouse.up();
  await sleep(300);
  assert(varSnap.binding.includes("→") && varSnap.val === "d", `a variable-bound drag proposes without overwriting the expression (got ${JSON.stringify(varSnap)})`);
  assert(/Depth .*mm/.test(varSnap.boxText) && /d/.test(varSnap.boxText), `the value box names the proposed depth and binding (got ${JSON.stringify(varSnap.boxText)})`);
  const confirm = await page.evaluate(() => {
    const panel = document.querySelector(".param-handle-confirm");
    if (!panel) return null;
    return {
      title: panel.querySelector(".param-confirm-title")?.textContent ?? "",
      message: panel.querySelector(".param-confirm-message")?.textContent ?? "",
      refs: [...panel.querySelectorAll(".param-confirm-ref")].map((r) => r.textContent),
      focusable: [...panel.querySelectorAll(".param-confirm-ref")].every((r) => r.tabIndex === 0),
      confirm: panel.querySelector(".param-confirm-confirm")?.textContent ?? "",
    };
  });
  assert(!!confirm && confirm.title === "Change variable d?", `the confirmation names the variable (got ${JSON.stringify(confirm)})`);
  assert(
    !!confirm && confirm.refs.length === 2 && confirm.refs[0].includes("#1 addHole") && confirm.refs[1].includes("#2 addHole") && confirm.focusable,
    `the confirmation lists both referencing ops as focusable rows (got ${JSON.stringify(confirm)})`
  );
  // Focusing a reference row only inspects the pending proposal: nothing changes.
  const pendingBefore = await page.evaluate(() => {
    const r = document.querySelector(".param-confirm-ref");
    r?.focus();
    return { focused: document.activeElement === r, val: document.querySelector('#edits-params input[data-name="depth"]')?.value };
  });
  assert(pendingBefore.focused && pendingBefore.val === "d", "focusing a reference row leaves the pending proposal untouched");
  await page.evaluate(() => document.querySelector(".param-confirm-cancel")?.click());
  await sleep(250);
  assert((await sentOf(page, "editsChanged")).length === 0, "Cancel posts no editsChanged (variable and sidecar untouched)");
  assert((await page.inputValue(depthInput)) === "d", "Cancel leaves the field expression d intact");
  assert(await page.evaluate(() => document.querySelector(".param-handle-confirm") === null), "Cancel removes the confirmation row");

  // Drag again and confirm: one variable write re-resolves both referencing holes.
  await page.mouse.move(cx + grab.dx, cy + grab.dy);
  await page.mouse.down();
  await page.mouse.move(cx + grab.dx + 55, cy + grab.dy + 30, { steps: 4 });
  await page.mouse.up();
  await sleep(300);
  assert(await page.evaluate(() => document.querySelector(".param-handle-confirm") !== null), "a second variable-bound drag asks again");
  const confirmLabel = await page.evaluate(() => document.querySelector(".param-confirm-confirm")?.textContent ?? "");
  await page.evaluate(() => document.querySelector(".param-confirm-confirm")?.click());
  await sleep(450);
  const sent = (await sentOf(page, "editsChanged")).pop();
  const proposed = Number(/=\s*(-?[\d.]+)/.exec(confirmLabel)?.[1] ?? "NaN");
  const actual = Number(sent?.variables?.[0]?.expr ?? "NaN");
  assert(!!sent && Number.isFinite(proposed) && proposed !== 10 && Math.abs(actual - proposed) < 0.001, `Confirm changes the variable to the proposed value (label ${JSON.stringify(confirmLabel)}, expr ${sent?.variables?.[0]?.expr})`);
  assert(
    !!sent && sent.variables[0].expr !== "10" && sent.ops[0].depth === actual && sent.ops[1].depth === actual && sent.ops[0].exprs?.depth === "d" && sent.ops[1].exprs?.depth === "d",
    `both referencing hole depths re-resolve while their expression binding stays (got ${JSON.stringify(sent?.ops)})`
  );
  assert((await page.inputValue(depthInput)) === "d", "Confirm leaves the field expression d in place");
});

const CONFIG_OPS = [{ op: "addBox", center: [0, 0, 0], size: [1, 1, 1], exprs: { "size[0]": "D" } }];
const CONFIG_VARS = [{ name: "D", expr: "6", value: 6 }];

test("configurations: Suppress ops stores 0-based indices per configuration and never touches the posted ops", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: CONFIG_OPS,
    variables: CONFIG_VARS,
    configurations: [{ name: "M6", overrides: {} }, { name: "M8", overrides: { D: "8" } }],
    activeConfiguration: null,
  });
  await sleep(300);
  await page.evaluate(() => document.getElementById("config-toggle").click());
  await sleep(150);
  const exists = await page.evaluate(() => ({
    m8: document.querySelector('.config-row[data-config="M8"] .config-suppress') !== null,
    base: document.querySelector('.config-row[data-base="1"] .config-suppress') === null,
  }));
  assert(exists.m8 && exists.base, `every configuration row has a Suppress ops field, the Base row does not (got ${JSON.stringify(exists)})`);
  await page.evaluate(() => {
    const input = document.querySelector('.config-row[data-config="M8"] .config-suppress');
    input.value = "1, 1";
    input.dispatchEvent(new Event("change"));
  });
  await sleep(300);
  let sent = (await sentOf(page, "editsChanged")).pop();
  const m8 = sent.configurations.find((c) => c.name === "M8");
  assert(JSON.stringify(m8.suppressed) === "[0]", `row number 1 is stored as index 0, de-duplicated (got ${JSON.stringify(m8.suppressed)})`);
  assert(sent.configurations.find((c) => c.name === "M6").suppressed === undefined, "an untouched configuration stays byte-identical (no field)");
  assert(sent.ops.every((o) => o.suppressed === undefined), "the posted ops are never stamped with the suppression");
  const shown = await page.evaluate(() => document.querySelector('.config-row[data-config="M8"] .config-suppress').value);
  assert(shown === "1", `the field shows the 1-based row (got ${JSON.stringify(shown)})`);
  const before = await sentCount(page, "editsChanged");
  await page.evaluate(() => {
    const input = document.querySelector('.config-row[data-config="M8"] .config-suppress');
    input.value = "abc";
    input.dispatchEvent(new Event("change"));
  });
  await sleep(250);
  assert((await sentCount(page, "editsChanged")) === before, "a non-numeric entry is refused without writing");
  await page.evaluate(() => {
    const input = document.querySelector('.config-row[data-config="M8"] .config-suppress');
    input.value = "";
    input.dispatchEvent(new Event("change"));
  });
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.configurations.find((c) => c.name === "M8").suppressed === undefined, "clearing the field removes the list again");
});

test("configurations: the Config Table switches the active configuration through the overlay, a failing cell freezes, no-configuration documents are unchanged", async (page) => {
  await populate(page);
  // A document with no configurations: the section exists, collapsed, with no rows to pick.
  await post(page, { type: "edits", ops: CONFIG_OPS, variables: CONFIG_VARS });
  await sleep(300);
  const bare = await page.evaluate(() => ({
    toggle: document.getElementById("config-toggle") !== null,
    bodyShown: document.getElementById("config-body").offsetParent !== null,
    count: document.getElementById("config-count").textContent,
    rows: document.querySelectorAll(".config-row").length,
  }));
  assert(bare.toggle && !bare.bodyShown && bare.count === "", `the Config Table is collapsed and empty without configurations (got ${JSON.stringify(bare)})`);
  assert(bare.rows === 1, `only the Base row exists (got ${bare.rows})`);

  await post(page, {
    type: "edits",
    ops: CONFIG_OPS,
    variables: CONFIG_VARS,
    configurations: [
      { name: "M6", overrides: {} },
      { name: "M8", overrides: { D: "8" } },
    ],
    activeConfiguration: null,
  });
  await sleep(300);
  await page.evaluate(() => document.getElementById("config-toggle").click());
  await sleep(150);
  const shown = await page.evaluate(() => ({
    bodyShown: document.getElementById("config-body").offsetParent !== null,
    names: [...document.querySelectorAll(".config-row")].map((r) => r.dataset.config),
    m8Cell: document.querySelector('.config-row[data-config="M8"] .config-cell[data-variable="D"] .config-input').value,
    m8Value: document.querySelector('.config-row[data-config="M8"] .config-cell[data-variable="D"] .config-value').textContent,
    m6Placeholder: document.querySelector('.config-row[data-config="M6"] .config-input').placeholder,
  }));
  assert(shown.bodyShown, "the opened Config Table is actually rendered (offsetParent)");
  assert(shown.names.join("|") === "|M6|M8", `Base + two configuration rows (got ${shown.names})`);
  assert(shown.m8Cell === "8" && shown.m8Value === "8" && shown.m6Placeholder === "6", `the M8 override and the inherited placeholder show (got ${JSON.stringify(shown)})`);

  // Picking M8 posts the overlay-resolved op; the stored op, exprs and base variable are untouched.
  await page.evaluate(() => document.querySelector('.config-row[data-config="M8"] .config-radio').click());
  await sleep(300);
  let sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.activeConfiguration === "M8", `M8 is the posted active configuration (got ${sent.activeConfiguration})`);
  assert(sent.ops[0].size[0] === 8, `the op resolves with D = 8 (size ${JSON.stringify(sent.ops[0].size)})`);
  assert(sent.ops[0].exprs["size[0]"] === "D" && sent.variables[0].expr === "6", "the op's expression and the base variable are unchanged");
  assert(sent.configurations.length === 2, "both configurations ride along");
  const activeRow = await page.evaluate(() => document.querySelector(".config-row.active")?.dataset.config);
  assert(activeRow === "M8", `the M8 row is marked active (got ${activeRow})`);

  // Back to the plain variables.
  await page.evaluate(() => document.querySelector('.config-row[data-base="1"] .config-radio').click());
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.activeConfiguration === null && sent.ops[0].size[0] === 6, `Base restores D = 6 (got ${sent.activeConfiguration}, ${sent.ops[0].size[0]})`);

  // A cell that cannot evaluate freezes at the cached value and is flagged; nothing crashes.
  await page.evaluate(() => {
    const input = document.querySelector('.config-row[data-config="M6"] .config-input');
    input.value = "oops(";
    input.dispatchEvent(new Event("change"));
  });
  await sleep(250);
  await page.evaluate(() => document.querySelector('.config-row[data-config="M6"] .config-radio').click());
  await sleep(300);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.activeConfiguration === "M6" && sent.ops[0].size[0] === 6, `a failing cell freezes at the cached 6 (got ${sent.ops[0].size[0]})`);
  assert(sent.configurations.find((c) => c.name === "M6").overrides.D === "oops(", "the bad expression is stored as typed");
  const flagged = await page.evaluate(() => document.querySelector('.config-row[data-config="M6"] .config-cell[data-variable="D"]').classList.contains("error"));
  assert(flagged, "the failing cell is flagged");

  // Add a configuration (copies the active one's overrides), then delete it.
  await page.evaluate(() => {
    const input = document.getElementById("config-new-name");
    input.value = "M10";
    document.getElementById("config-add").click();
  });
  await sleep(250);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.configurations.map((c) => c.name).join() === "M6,M8,M10", `M10 was added (got ${sent.configurations.map((c) => c.name)})`);
  await page.evaluate(() => document.querySelector('.config-row[data-config="M10"] .config-delete').click());
  await sleep(250);
  sent = (await sentOf(page, "editsChanged")).pop();
  assert(sent.configurations.map((c) => c.name).join() === "M6,M8", "M10 was removed again");
});

const USEDBY_OPS = [
  { op: "addBox", center: [0, 0, 0], size: [4, 5, 6], exprs: { "size[0]": "len*2", "size[1]": "len" } },
  { op: "translate", targets: ["solid-0"], vec: [1, 0, 0] },
  { op: "translate", targets: ["solid-0"], vec: [0, 1, 0], exprs: { "vec[1]": "len+width" } },
];
const USEDBY_VARS = [
  { name: "len", expr: "10", value: 10 },
  { name: "width", expr: "len/2", value: 5 },
  { name: "zed", expr: "width*2", value: 10 },
];

test("variable used-by: the disclosure lists referencing ops and variables, its count matches the delete tooltip", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: USEDBY_OPS, variables: USEDBY_VARS });
  await sleep(300);
  const row = (name) => `[...document.querySelectorAll(".variable-row")].find((r) => r.querySelector(".variable-name").value === "${name}")`;
  const info = await page.evaluate(`(() => { const r = ${row("len")}; return { toggle: r.querySelector(".variable-used")?.textContent ?? null, del: r.querySelector(".part-btn").title, open: document.querySelector(".variable-usedby") !== null }; })()`);
  assert(info.toggle !== null && !info.open, `a Used-by toggle shows while the list is closed (got ${JSON.stringify(info)})`);
  // len: 3 op fields (size[0], size[1], vec[1]) + variable width.
  assert(/referenced by 3 edit fields and 1 variable/.test(info.del), `delete tooltip quotes 3 fields + 1 variable (got ${info.del})`);
  await page.evaluate(`${row("len")}.querySelector(".variable-used").click()`);
  await sleep(250);
  const list = await page.evaluate(() => ({
    ops: [...document.querySelectorAll(".variable-usedby .usedby-op")].map((b) => b.textContent),
    vars: [...document.querySelectorAll(".variable-usedby .usedby-var")].map((b) => b.textContent),
    shown: document.querySelector(".variable-usedby")?.offsetParent !== null,
  }));
  assert(list.shown, "the open Used-by list is rendered");
  assert(list.ops.length === 2 && /^#1 addBox/.test(list.ops[0]) && /size\[0\], size\[1\]/.test(list.ops[0]) && /^#3 translate.*vec\[1\]/.test(list.ops[1]), `op rows with their fields (got ${JSON.stringify(list.ops)})`);
  const fieldTotal = list.ops.reduce((n, t) => n + t.split("—")[1].split(",").length, 0);
  assert(fieldTotal === 3, `listed fields (${fieldTotal}) equal the delete tooltip's 3`);
  assert(list.vars.length === 1 && /width/.test(list.vars[0]), `the referencing variable is listed (got ${JSON.stringify(list.vars)})`);
  // The disclosure survives the re-render a variable edit causes.
  await page.evaluate(() => {
    const c = document.querySelector(".variable-row .variable-comment");
    c.value = "x";
    c.dispatchEvent(new Event("change"));
  });
  await sleep(300);
  assert(await page.evaluate(() => document.querySelector(".variable-usedby") !== null), "the open disclosure stays open across a re-render");
  // Clicking an op row selects that history row and does not jump the timeline.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => [...document.querySelectorAll(".usedby-op")].find((b) => b.dataset.opIndex === "2").click());
  await sleep(250);
  const sel = await page.evaluate(() => [...document.querySelectorAll("#edits-body .edit-row")].map((li) => li.classList.contains("edit-row-selected")));
  assert(sel.join() === "false,false,true", `history row 3 is selected (got ${sel})`);
  assert((await sentOf(page, "editsChanged")).length === 0, "selecting a row posts no edit (no timeline jump)");
  // A variable nobody uses has no toggle and the plain tooltip.
  const unused = await page.evaluate(`(() => { const r = ${row("zed")}; return { toggle: r.querySelector(".variable-used") !== null, del: r.querySelector(".part-btn").title }; })()`);
  assert(!unused.toggle && unused.del === "Delete variable", `an unused variable has no toggle (got ${JSON.stringify(unused)})`);
});

test("variable sweep: Run posts variableSweepRequest, Cancel posts variableSweepCancel, and reply renders table + CSV/TSV actions", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: [{ op: "addBox", center: [0, 0, 0], size: [10, 10, 10], exprs: { "size[0]": "L" } }], variables: [{ name: "L", expr: "10" }], bakedThrough: 0 });
  await sleep(150);
  await page.fill("#variables-sweep-min", "10");
  await page.fill("#variables-sweep-max", "30");
  await page.fill("#variables-sweep-steps", "3");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#variables-sweep-run");
  await sleep(100);
  const reqs = await sentOf(page, "variableSweepRequest");
  assert(reqs.length === 1 && reqs[0].axisName === "L" && reqs[0].points.length === 3, `Run posts variableSweepRequest with 3 points (got ${JSON.stringify(reqs)})`);
  const rid = reqs[0].requestId;
  assert(await page.evaluate(() => document.getElementById("variables-sweep-cancel")?.hidden === false), "Cancel button shows while sweep is running");
  await post(page, {
    type: "variableSweepResult",
    requestId: rid,
    axisName: "L",
    cancelled: false,
    rows: [
      { index: 0, overrides: { L: 10 }, volume: 1000 },
      { index: 1, overrides: { L: 20 }, volume: 2000 },
      { index: 2, overrides: { L: 30 }, volume: 3000 },
    ],
  });
  await sleep(100);
  const rendered = await page.evaluate(() => ({
    cancelHidden: document.getElementById("variables-sweep-cancel")?.hidden === true,
    actionsVisible: document.getElementById("variables-sweep-actions")?.hidden === false,
    tableText: document.querySelector(".variables-sweep-table")?.textContent ?? "",
  }));
  assert(rendered.cancelHidden && rendered.actionsVisible && /1000/.test(rendered.tableText) && /3000/.test(rendered.tableText), `variableSweepResult renders table and CSV/TSV buttons (got ${JSON.stringify(rendered)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#variables-sweep-run");
  await sleep(50);
  await page.click("#variables-sweep-cancel");
  await sleep(50);
  const cancels = await sentOf(page, "variableSweepCancel");
  assert(cancels.length === 1, `Cancel posts variableSweepCancel (got ${JSON.stringify(cancels)})`);
});

test("variable range: the row button asks the host and the answer shows under the row until the model changes", async (page) => {
  await populate(page);
  const edits = (value) => ({ type: "edits", ops: [{ op: "addBox", center: [0, 0, 0], size: [10, 10, 10], exprs: { "size[0]": "L" } }], variables: [{ name: "L", expr: value }], bakedThrough: 0 });
  await post(page, edits("10"));
  await sleep(150);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => document.querySelector(".variable-range-btn").click());
  const [req] = await sentOf(page, "variableRangeRequest");
  assert(req?.variable === "L", `the button posts variableRangeRequest (got ${JSON.stringify(req)})`);
  await post(page, { type: "variableRangeResult", requestId: req.requestId, current: 10, lower: { lastWorking: 2, failsAt: 1.99, reason: "#0 (fillet) did not apply" }, upper: { lastWorking: 40 } });
  await sleep(100);
  const line = await page.evaluate(() => document.querySelector(".variable-range")?.textContent ?? "");
  assert(line === "Works from 2 (1.99 fails: #0 (fillet) did not apply) to 40 or higher", `the range shows under the row (got ${JSON.stringify(line)})`);
  if (process.env.RANGE_SHOT_DIR) await page.screenshot({ path: path.join(process.env.RANGE_SHOT_DIR, "variable-range.png") });
  await post(page, edits("12"));
  await sleep(150);
  assert(await page.evaluate(() => document.querySelector(".variable-range") === null), "a changed model drops the old range");
});

async function openFilletForm(page) {
  const status = await runModeFilter(page, "line", "longestN", "1");
  assert(/matched 1 of \d+/.test(status), `precondition: one edge is selected (got ${JSON.stringify(status)})`);
  await page.click("#select-menu");
  await sleep(150);
  await page.evaluate(() => {
    [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Fillet")?.click();
  });
  await sleep(250);
}
const suggestState = (page) => page.evaluate(() => {
  const ul = document.getElementById("expr-suggest");
  return {
    // position:fixed has no offsetParent, so ask the engine whether it renders.
    visible: !!ul && !ul.hidden && ul.checkVisibility(),
    items: ul && !ul.hidden ? [...ul.querySelectorAll("li")].map((li) => li.firstChild.textContent) : [],
    active: ul?.querySelector("li.active")?.firstChild.textContent ?? null,
  };
});
const AC_VARS = [
  { name: "len", expr: "10", value: 10 },
  { name: "width", expr: "len/2", value: 5 },
];

test("expression autocomplete: Tab and Enter accept, arrows move, Escape leaves the field unchanged (op field)", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: [], variables: [...AC_VARS, { name: "sz", expr: "1", value: 1 }] });
  await sleep(300);
  await openFilletForm(page);
  const sel = '#edits-params input[data-name="amount"]';
  const val = () => page.evaluate((s) => document.querySelector(s).value, sel);
  await page.fill(sel, "");
  await page.focus(sel);
  await page.keyboard.type("2*l");
  let st = await suggestState(page);
  assert(st.visible && st.items.join() === "len", `typing a prefix lists the matching variable (got ${JSON.stringify(st)})`);
  await page.keyboard.press("Tab");
  assert((await val()) === "2*len" && !(await suggestState(page)).visible, `Tab accepts (got ${await val()})`);
  assert(await page.evaluate((s) => document.activeElement === document.querySelector(s), sel), "Tab kept focus in the field");

  await page.fill(sel, "");
  await page.keyboard.type("w");
  st = await suggestState(page);
  assert(st.items[0] === "width", `variables first (got ${JSON.stringify(st.items)})`);
  await page.keyboard.press("Enter");
  assert((await val()) === "width", `Enter accepts (got ${await val()})`);
  assert((await sentOf(page, "editsChanged")).length === 0, "Enter on an open list does not apply the form");

  await page.fill(sel, "");
  await page.keyboard.type("s");
  st = await suggestState(page);
  assert(st.items.join() === "sz,sqrt,sin" && st.active === "sz", `functions are offered (got ${JSON.stringify(st)})`);
  await page.keyboard.press("ArrowDown");
  const second = (await suggestState(page)).active;
  assert(second === st.items[1], `ArrowDown moves the highlight (got ${second})`);
  await page.keyboard.press("ArrowUp");
  assert((await suggestState(page)).active === st.items[0], "ArrowUp moves back");
  await page.keyboard.press("ArrowUp");
  assert((await suggestState(page)).active === st.items.at(-1), "ArrowUp wraps");
  await page.keyboard.press("Escape");
  assert(!(await suggestState(page)).visible && (await val()) === "s", `Escape dismisses and leaves the text unchanged (got ${await val()})`);
  await page.keyboard.type("q");
  assert((await suggestState(page)).items.join() === "sqrt", "typing reopens it");
  await page.keyboard.press("Tab");
  assert((await val()) === "sqrt(", `a function gains its parenthesis (got ${await val()})`);
});

test("expression autocomplete: a variable expression offers only variables defined above", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: [], variables: [...AC_VARS, { name: "wall", expr: "1", value: 1 }] });
  await sleep(300);
  const sel = (i) => `.variable-row:nth-child(${i}) .variable-expr`;
  // width (2nd row) may use len but not wall (defined below) and not itself.
  await page.focus(sel(2));
  await page.keyboard.press("Control+A");
  await page.keyboard.type("l");
  let st = await suggestState(page);
  assert(st.visible && st.items.join() === "len", `row 2 sees len (got ${JSON.stringify(st.items)})`);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("w");
  st = await suggestState(page);
  assert(!st.items.includes("wall") && !st.items.includes("width"), `row 2 does not see wall/width (got ${JSON.stringify(st.items)})`);
  await page.keyboard.press("Escape");
  assert((await page.evaluate((s) => document.querySelector(s).value, sel(2))) === "w", "Escape left the typed text, not the stored expression");
  await page.fill(sel(2), "len/2");
  await page.keyboard.press("Escape");
  await page.focus(sel(3)); // leaving row 2 commits it and re-renders the table
  await sleep(300);
  await page.focus(sel(3));
  await page.keyboard.press("Control+A");
  await page.keyboard.type("w");
  st = await suggestState(page);
  assert(st.visible && st.items.includes("width"), `row 3 sees width (got ${JSON.stringify(st.items)})`);
  await page.keyboard.press("Enter");
  assert((await page.evaluate((s) => document.querySelector(s).value, sel(3))) === "width", "Enter accepts in a variable expression");
});

const SAVE_POINT_OPS = [
  { op: "translate", targets: ["solid-0"], vec: [1, 0, 0] },
  { op: "translate", targets: ["solid-0"], vec: [0, 1, 0] },
];

test("save point: baked rows render locked with no remove button", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 1 });
  await sleep(300);
  const rows = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#edits-panel .edit-row")).map((li) => ({
      baked: li.classList.contains("edit-row-baked"),
      lock: li.querySelector(".edit-baked-mark")?.textContent ?? null,
      remove: li.querySelector(".edit-remove") !== null,
    }))
  );
  assert(rows.length === 2, `two history rows render (got ${rows.length})`);
  assert(rows[0].baked && rows[0].lock === "🔒" && !rows[0].remove, `the baked row is locked with no ✕ (got ${JSON.stringify(rows[0])})`);
  assert(!rows[1].baked && rows[1].remove, `the tail row is a normal removable row (got ${JSON.stringify(rows[1])})`);
});

test("save point: clicking a baked row drops only to the save, never below it", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 1 });
  await sleep(300);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#edits-panel .edit-row:first-child");
  await sleep(300);
  // Timeline position 0 with watermark 1 means "the saved state": the unbaked
  // tail op is demoted (exactly one editsChanged, one op left) — legal, since
  // no baked op is unapplied.
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged"));
  assert(sent.length === 1 && sent[0].ops.length === 1, `clicking a baked row drops just the tail (got ${sent.length} post(s))`);

  // Fully baked stack: the same click would unbake — refused with guidance.
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 2 });
  await sleep(300);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#edits-panel .edit-row:first-child");
  await sleep(300);
  const sent2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  assert(sent2 === 0, "clicking into a fully-baked stack posts no editsChanged");
  const guidance = await page.evaluate(() => (document.getElementById("status")?.textContent ?? ""));
  assert(/already saved into the file/i.test(guidance), `guidance names the save point (got ${JSON.stringify(guidance)})`);
});

test("edits: deleting a row tells the host where the other ops went, and undo does not", async (page) => {
  await populate(page);
  const sent = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged"));
  await post(page, { type: "edits", ops: [...SAVE_POINT_OPS, { op: "translate", targets: ["solid-0"], vec: [0, 0, 1] }], variables: [] });
  await sleep(300);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#edits-undo");
  await sleep(300);
  let posts = await sent();
  assert(posts.length === 1 && posts[0].ops.length === 2 && !("indexMap" in posts[0]), `undo reports no index map (got ${JSON.stringify(posts.map((m) => m.indexMap))})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#edits-panel .edit-row:first-child .edit-remove");
  await sleep(300);
  posts = await sent();
  assert(posts.length === 1 && posts[0].ops.length === 1, `one click removes the row (got ${posts.length} post(s))`);
  assert(JSON.stringify(posts[0].indexMap) === "[-1,0]", `the deleted op is gone, the second one moved up (got ${JSON.stringify(posts[0].indexMap)})`);
});

test("save point: undo is disabled when only baked ops remain", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS.slice(0, 1), variables: [], bakedThrough: 1 });
  await sleep(300);
  const disabled = await page.evaluate(() => document.getElementById("edits-undo")?.disabled ?? null);
  assert(disabled === true, "the Undo button disables when the stack is at the save point");
});

// ── Mark agent-made edits (roadmap "Mark agent-made edits in the viewer") ────
//
// The host's edits watcher posts `externalFrom` only for a pure append by
// another writer. Rows from that index on carry a transient "external" badge
// (webview memory only); the next local edit clears it.

test("external edits: appended rows are badged, earlier rows are not, a local edit clears it", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 0 });
  await sleep(300);
  const badgeRows = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll("#edits-panel .edit-row")).map((li) => !!li.querySelector(".edit-external-badge"))
    );
  let rows = await badgeRows();
  assert(rows.length === 2 && rows.every((b) => !b), `a plain edits post marks nothing (got ${JSON.stringify(rows)})`);

  const appended = [...SAVE_POINT_OPS, { op: "translate", targets: ["solid-0"], vec: [0, 0, 1] }];
  await post(page, { type: "edits", ops: appended, variables: [], bakedThrough: 0, externalFrom: 2 });
  await sleep(300);
  rows = await badgeRows();
  assert(
    rows.length === 3 && !rows[0] && !rows[1] && rows[2],
    `only the externally appended row is badged (got ${JSON.stringify(rows)})`
  );

  // A local edit (Undo here) ends the marking.
  await page.click("#edits-undo");
  await sleep(300);
  rows = await badgeRows();
  assert(rows.every((b) => !b), `a local edit clears the badges (got ${JSON.stringify(rows)})`);

  // A later plain edits post (no externalFrom) also leaves nothing marked.
  await post(page, { type: "edits", ops: appended, variables: [], bakedThrough: 0 });
  await sleep(300);
  rows = await badgeRows();
  assert(rows.every((b) => !b), "an edits post without externalFrom clears the badges");
});

test("external edits: the appended op flashes its produced faces once, then restores", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 0 });
  await sleep(300);
  const appended = [...SAVE_POINT_OPS, { op: "translate", targets: ["solid-0"], vec: [0, 0, 1] }];
  await post(page, { type: "edits", ops: appended, variables: [], bakedThrough: 0, externalFrom: 2 });
  await sleep(200);

  // The flash fires from the geometry handler, against the produced faces the
  // host classified for the appended op. Reuse the fixture's model so the
  // entity ids exist; the second, identical post has no pending flash and
  // gives the same model WITHOUT the highlight as a control.
  const geometry = fixture("geometry");
  const opBuckets = [{ op: 2, kind: "translate", roles: { body: ["face-0", "face-1", "face-2", "face-3"] } }];
  await post(page, { ...geometry, autoFit: false, opBuckets });
  await sleep(300);
  const flashing = await canvasShot(page);
  await sleep(2000); // the one-shot restore timer is 1500 ms, plus a frame
  const restored = await canvasShot(page);
  await post(page, { ...geometry, autoFit: false, opBuckets });
  await sleep(300);
  const control = await canvasShot(page);

  const flashDiff = await canvasDiffCount(page, flashing, control);
  const restoredDiff = await canvasDiffCount(page, restored, control);
  assert(flashDiff > 100, `the produced faces are visibly highlighted (${flashDiff} pixels differ)`);
  // A few hundred pixels can survive as antialiasing/hover noise between two
  // independently rebuilt models; a missed restore leaves the whole highlight
  // (tens of thousands here). The absolute bound keeps the noise case honest
  // without letting a partial restore through.
  assert(restoredDiff < 1000, `the highlight restores after the one-shot window (${restoredDiff} pixels vs control; a missed restore would differ by ${flashDiff})`);
});

test("history folders: group rows, collapse without touching the timeline, prefill from the row above, ungroup", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [{ op: "addBox", center: [0, 0, 0], size: [4, 5, 6] }, { op: "addSphere", center: [9, 0, 0], radius: 2 }, { op: "addBox", center: [20, 0, 0], size: [1, 1, 1] }],
    variables: [],
  });
  await sleep(300);
  const rendered = (sel) => page.evaluate((q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }, sel);
  const lastOps = async () => (await sentOf(page, "editsChanged")).pop()?.ops;
  const folderOf = async () => (await lastOps()).map((o) => o.folder ?? null);
  const nameRow = async (i, text, key) => {
    await page.evaluate((idx) => document.querySelector(`.edit-row[data-op-index="${idx}"] .edit-folder-btn`).click(), i);
    await page.evaluate(([t, k]) => { const inp = document.querySelector(".edit-folder-input"); if (t !== null) inp.value = t; inp.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }, [text, key]);
    await sleep(300);
  };
  // Escape cancels: nothing is posted for it.
  const before = (await sentOf(page, "editsChanged")).length;
  await nameRow(1, "Nope", "Escape");
  assert((await sentOf(page, "editsChanged")).length === before, "Escape on the folder field posts nothing");
  assert(await rendered('.edit-row[data-op-index="1"] .edit-folder-btn'), "…and the folder button is back");
  await nameRow(1, "Pins", "Enter");
  assert(eq(await folderOf(), [null, "Pins", null]), `Enter files only that row in the folder (got ${JSON.stringify(await folderOf())})`);
  // Row 2's field is prefilled with the folder of the row above, so one Enter joins it.
  await page.evaluate(() => document.querySelector('.edit-row[data-op-index="2"] .edit-folder-btn').click());
  assert(await page.evaluate(() => document.querySelector(".edit-folder-input").value) === "Pins", "the field is prefilled with the folder above");
  await page.evaluate(() => document.querySelector(".edit-folder-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await sleep(300);
  assert(eq(await folderOf(), [null, "Pins", "Pins"]), `…and Enter joins it (got ${JSON.stringify(await folderOf())})`);
  const heads = await page.evaluate(() => [...document.querySelectorAll(".edit-folder-header")].map((h) => [h.querySelector(".edit-folder-name").textContent, h.querySelector(".edit-folder-count").textContent]));
  assert(eq(heads, [["Pins", "2"]]), `one header names the folder and counts its rows (got ${JSON.stringify(heads)})`);
  // Collapse: rows leave the rendering, others stay, and the timeline is not scrubbed.
  const posted = (await sentOf(page, "editsChanged")).length;
  await page.click(".edit-folder-toggle");
  await sleep(200);
  assert(!(await rendered('.edit-row[data-op-index="1"]')) && !(await rendered('.edit-row[data-op-index="2"]')), "collapsing hides the folder's rows (rendered, not just the class)");
  assert(await rendered('.edit-row[data-op-index="0"]'), "control: a row outside the folder stays rendered");
  assert((await sentOf(page, "editsChanged")).length === posted, "collapsing posts nothing (no timeline jump, no replay)");
  await page.click(".edit-folder-toggle");
  await sleep(200);
  assert(await rendered('.edit-row[data-op-index="1"]'), "expanding shows them again");
  // Ungroup clears the whole run.
  await page.click(".edit-folder-ungroup");
  await sleep(300);
  assert(eq(await folderOf(), [null, null, null]), `Ungroup takes every row out (got ${JSON.stringify(await folderOf())})`);
  assert(await page.evaluate(() => document.querySelectorAll(".edit-folder-header").length === 0), "…and the header goes away");
});

test("history reorder: drag a row, refuse a swap of two shape-changing ops with the reason, Alt+Arrow moves and keeps focus", async (page) => {
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [{ op: "addBox", center: [0, 0, 0], size: [4, 5, 6] }, { op: "addSphere", center: [9, 0, 0], radius: 2 }, { op: "translate", targets: ["solid-0"], vec: [0, 1, 0] }],
    variables: [],
  });
  await sleep(300);
  const kinds = async () => (await sentOf(page, "editsChanged")).pop()?.ops.map((o) => o.op);
  const count = async () => (await sentOf(page, "editsChanged")).length;
  const row = (i) => `.edit-row[data-op-index="${i}"]`;
  // Drag the transform onto the TOP half of row 0: it lands first.
  await page.dragAndDrop(row(2), row(0), { targetPosition: { x: 30, y: 2 } });
  await sleep(400);
  assert(eq(await kinds(), ["translate", "addBox", "addSphere"]), `dropping on the top half of row 0 puts the transform first (got ${JSON.stringify(await kinds())})`);
  // Refusal: the sphere may not cross the box (both reshape the model).
  const posted = await count();
  await page.dragAndDrop(row(2), row(1), { targetPosition: { x: 30, y: 2 } });
  await sleep(400);
  assert(await count() === posted && eq(await kinds(), ["translate", "addBox", "addSphere"]), "a refused move posts nothing and leaves the list as it was");
  const msg = await page.evaluate(() => document.getElementById("status").textContent);
  assert(/both reshape the model/.test(msg), `…and the status names the reason (got ${JSON.stringify(msg)})`);
  // Control: dropping a row onto its own slot is a no-op, not a refusal.
  await page.dragAndDrop(row(0), row(0), { targetPosition: { x: 30, y: 2 } });
  await sleep(300);
  assert(await count() === posted, "dropping on its own slot posts nothing");
  // Keyboard: Alt+ArrowDown on the focused transform row moves it down one and keeps focus on it.
  await page.focus(row(0));
  await page.keyboard.press("Alt+ArrowDown");
  await sleep(400);
  assert(eq(await kinds(), ["addBox", "translate", "addSphere"]), `Alt+ArrowDown moves the row down (got ${JSON.stringify(await kinds())})`);
  assert(await page.evaluate(() => document.activeElement?.getAttribute("data-op-index")) === "1", "…and focus follows the moved row");
});

test("history rows: hovering a row tints the faces its op produced and leaving restores", async (page) => {
  await populate(page);
  await post(page, { type: "edits", ops: SAVE_POINT_OPS, variables: [], bakedThrough: 0 });
  await sleep(300);
  const geometry = fixture("geometry");
  const opBuckets = [{ op: 1, kind: "translate", roles: { body: ["face-0", "face-1", "face-2", "face-3"] } }];
  await post(page, { ...geometry, autoFit: false, opBuckets });
  await sleep(400);
  const baseline = await parkedShot(page);
  const row = (i) => page.locator(`#edits-body li[data-op-index="${i}"], .edit-row[data-op-index="${i}"]`).first();
  const hoverRow = async (i) => {
    await row(i).hover({ position: { x: 20, y: 8 } }); // scrolls the row into view first
    await sleep(300);
  };
  await hoverRow(1);
  const hovered = await canvasShot(page);
  const tinted = await canvasDiffCount(page, baseline, hovered);
  assert(tinted > 100, `hovering the op's row tints its produced faces (${tinted} pixels differ)`);
  await hoverRow(0); // op 0 has no bucket: the row offers no preview
  const other = await canvasShot(page);
  const stillTinted = await canvasDiffCount(page, baseline, other);
  assert(stillTinted < 1000, `a row without a bucket tints nothing and the previous tint is gone (${stillTinted} pixels differ)`);
  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y - 40);
  await sleep(300);
  const left = await canvasShot(page);
  const restored = await canvasDiffCount(page, baseline, left);
  assert(restored < 1000, `leaving restores the real rendering (${restored} pixels vs baseline; a missed restore would differ by ${tinted})`);
});

test("bucket chips: the chip names its faces and staleness, click pins the highlight without jumping the timeline, click again clears", async (page) => {
  // Registry `build-time-classification-buckets`: the row-HOVER tint is
  // covered by the case above, but the chip itself — its rendering, the
  // tooltip layout, and the click-to_PIN path (vs hover's transient tint) —
  // had no case. Same fixture flow: edits rows, then geometry re-posted with
  // `opBuckets`.
  await populate(page);
  await post(page, {
    type: "edits",
    ops: [{ op: "addBox", center: [0, 0, 0], size: [4, 5, 6] }, { op: "addSphere", center: [9, 0, 0], radius: 2 }],
    variables: [],
    bakedThrough: 0,
  });
  await sleep(300);
  const geometry = fixture("geometry");
  await post(page, { ...geometry, autoFit: false, opBuckets: [{ op: 1, kind: "addSphere", roles: { body: ["face-0", "face-1", "face-2", "face-3"] } }] });
  await sleep(400);
  const chip = page.locator('.edit-row[data-op-index="1"] .edit-bucket');
  assert((await chip.count()) === 1, "the producing row renders exactly one bucket chip");
  assert((await page.locator('.edit-row[data-op-index="0"] .edit-bucket').count()) === 0, "a row with no bucket renders no chip");
  const chipText = (await chip.textContent())?.trim();
  assert(chipText === "+4", `the chip counts the bucket's faces (got ${JSON.stringify(chipText)})`);
  const chipTitle = (await chip.getAttribute("title")) ?? "";
  assert(
    /Produced: new body ×4/.test(chipTitle) && /face-0, face-1, face-2, face-3/.test(chipTitle) && /renumber/.test(chipTitle),
    `the chip tooltip is role summary + ids + the staleness note (got ${JSON.stringify(chipTitle)})`
  );
  const baseline = await parkedShot(page);
  const posted = (await sentOf(page, "editsChanged")).length;
  await chip.click();
  await sleep(300);
  assert(await chip.evaluate((el) => el.classList.contains("active")), "clicking the chip pins it active");
  const tinted = await canvasDiffCount(page, baseline, await canvasShot(page));
  assert(tinted > 100, `the pinned chip highlights its faces (${tinted} pixels differ)`);
  assert((await sentOf(page, "editsChanged")).length === posted, "the chip click does not jump the timeline (no editsChanged posted)");
  await chip.click();
  await sleep(300);
  assert(!(await chip.evaluate((el) => el.classList.contains("active"))), "clicking again unpins the chip");
  const restored = await canvasDiffCount(page, baseline, await canvasShot(page));
  assert(restored < 1000, `unpinning restores the real rendering (${restored} pixels vs baseline; a missed restore would differ by ${tinted})`);
});

// ── Saved view bookmarks (roadmap Tier 1 "Saved view bookmarks") ─────────────
//
// A named collection of inspection viewpoints persisted as a top-level
// `bookmarks` sibling of `view` in `<model>.view.json`. What needs the real
// bundle here: hydrating rows from a `viewState` post, saving the live camera
// through the menu, restoring without a save loop, and the silent-restore /
// rename-collision contracts. The tolerant sidecar parse itself is covered by
// `viewStateSidecar.test.ts`.
//
// Regression anchor for a real incident: module state the setup try-block
// reads must be initialized before it runs — `renderBookmarkList()` once read
// a `let` declared further down, throwing inside `setupViewMenu()` and
// silently killing selection/measure/appearance/clipping setup behind it
// (one `log` post, zero pageerrors, 60+ downstream failures). The first case
// below fails on exactly that shape.

const BOOKMARK_VIEW = {
  viewDirection: [1, 0.8, 1],
  cameraUp: [0, 1, 0],
  orthographic: false,
  displayMode: "shaded",
  clip: null,
};

test("setup: view controls initialize with no error (a setup throw kills later panels silently)", async (page) => {
  await populate(page);
  const logs = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "log").map((m) => m.message));
  assert(
    !logs.some((m) => /failed to initialize/i.test(m)),
    `no setup failure is logged (got ${JSON.stringify(logs)})`
  );
  // Spot-check that setup past the View ▾ menu ran: clipping + selection.
  const wired = await page.evaluate(() => ({
    clipFace: document.getElementById("clip-from-face")?.disabled ?? "missing",
    selToggle: !!document.getElementById("sel-toggle"),
  }));
  assert(wired.clipFace === true, `clip derive buttons start gated (got ${wired.clipFace})`);
  assert(wired.selToggle === true, "the selection toggle exists");
});

async function postBookmarks(page, bookmarks) {
  await post(page, { type: "viewState", view: { ...BOOKMARK_VIEW, bookmarks } });
  await sleep(700);
}

/** Like `populate`, but the FIRST `viewState` post already carries bookmarks —
 * the real initial-hydration path (`applyInitialViewIfNeeded`), which must
 * render the rows silently (no viewChanged echo back to the host). A second,
 * post-initial `viewState` always re-applies the camera and echoes, so
 * `postBookmarks` above cannot test silence. */
async function populateWithBookmarks(page, bookmarks) {
  await post(page, fixture("geometry"));
  await post(page, { type: "viewState", view: { ...BOOKMARK_VIEW, bookmarks } });
  await sleep(700);
  await post(page, fixture("tree"));
  await post(page, fixture("meshingOptions"));
  await post(page, fixture("parts"));
  await post(page, fixture("edits"));
  await sleep(700);
}

test("handoff manifest: the Export checkbox adds manifest:true to meshingExport, and its absence adds nothing", async (page) => {
  await populate(page);
  const sent = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingExport").at(-1) ?? null);
  await page.evaluate(() => document.getElementById("meshing-export").click());
  await page.waitForTimeout(150);
  const plain = await sent();
  assert(plain && !("manifest" in plain), `an unchecked export posts no manifest key (got ${JSON.stringify(plain && Object.keys(plain))})`);
  const visible = await page.evaluate(() => {
    const l = document.getElementById("meshing-export-manifest-label");
    return !!l && l.offsetParent !== null && !!document.getElementById("meshing-export-row")?.contains(l);
  });
  assert(visible, "the Handoff manifest toggle renders inside the export row");
  // Export now owns a request-scoped busy state; settle the first host request
  // before starting the second one so the button is enabled just as it would
  // be after a real export completes.
  if (typeof plain?.requestId === "string") {
    await post(page, { type: "meshingJobSettled", requestId: plain.requestId });
  }
  await page.evaluate(() => {
    document.getElementById("meshing-export-manifest").checked = true;
    document.getElementById("meshing-export").click();
  });
  await page.waitForTimeout(150);
  const withManifest = await sent();
  assert(withManifest?.manifest === true, `a checked export posts manifest: true (got ${JSON.stringify(withManifest?.manifest)})`);
  await page.evaluate(() => (document.getElementById("meshing-export-manifest").checked = false));
});

test("mesh deviation: the Deviation button posts a request with the typed tolerance; the reply colours an overlay and summarizes it; a stale reply is ignored", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    const t = document.getElementById("meshing-deviation-tol");
    if (t) t.value = "0.05";
  });
  await page.evaluate(() => document.getElementById("meshing-deviation").click());
  await sleep(200);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshDeviationRequest").at(-1) ?? null);
  assert(req && req.tolerance === 0.05 && req.options && typeof req.requestId === "string", `Deviation posts a request with the tolerance and the current options (got ${JSON.stringify(req && { tolerance: req.tolerance })})`);
  const b64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString("base64");
  const report = {
    tolerance: 0.05,
    forward: { max: 0.24, mean: 0.1, p50: 0.1, p95: 0.2, p99: 0.23, samples: 8000, withinTolerance: 700, coverage: 0.0875 },
    reverse: { max: 0.01, mean: 0.005, p50: 0.005, p95: 0.009, p99: 0.01, samples: 8000, withinTolerance: 8000 },
    filtered: { max: 0.24, mean: 0.1, p50: 0.1, p95: 0.2, p99: 0.23, samples: 8000, excluded: 0 },
    regionFailures: [{ region: "face-0", maxDeviation: 0.24, fractionOver: 0.91, samples: 8000 }],
    extraneousFraction: 0,
  };
  const reply = (id) => ({ type: "meshDeviationResult", requestId: id, report, positions: b64([0, 0, 0, 10, 0, 0, 0, 10, 0]), distances: b64([0, 0.1, 0.24]), max: 0.24 });
  await page.evaluate((m) => window.postMessage(m, "*"), reply("stale"));
  await sleep(150);
  const staleText = await page.evaluate(() => document.getElementById("meshing-status")?.textContent ?? "");
  assert(/measuring deviation/.test(staleText), `a stale reply changes nothing (got ${JSON.stringify(staleText)})`);
  await page.evaluate((m) => window.postMessage(m, "*"), reply(req.requestId));
  await sleep(250);
  const text = await page.evaluate(() => document.getElementById("meshing-status")?.textContent ?? "");
  assert(/Deviation: max 0\.24 mm/.test(text) && /worst face-0/.test(text) && /9% within 0\.05 mm/.test(text), `the summary names max, coverage and the worst face (got ${JSON.stringify(text)})`);
  assert(/sampled estimate/.test(text), "the summary is labelled an estimate");
});

test("mesh budget: the FE Mesh readout shows a calibrated element range with its basis, and the advisory budget warns", async (page) => {
  await populate(page);
  const read = () =>
    page.evaluate(() => {
      const r = document.querySelector(".meshing-slider-readout");
      const w = document.getElementById("meshing-warning") ?? document.querySelector(".meshing-warning");
      return { text: r?.textContent ?? "", title: r?.getAttribute("title") ?? "", warning: w && !w.hidden ? w.textContent ?? "" : "" };
    });
  const before = await read();
  assert(/\d.*–.*el$/.test(before.text), `the readout shows an element RANGE (got ${JSON.stringify(before.text)})`);
  assert(/basis: volume\+area/.test(before.title), `the displayed tessellation supplies real volume+area (got ${JSON.stringify(before.title)})`);
  assert(/memory/.test(before.title) && /(calibrated|rough|uncertain)/.test(before.title), "the tooltip carries memory and confidence");
  // A tiny advisory budget must WARN (never block) through the same readout.
  const budget = await page.$("#meshing-budget");
  assert(!!budget, "the Advanced settings carry an advisory element budget field");
  await post(page, { type: "meshingOptions", options: { ...fixture("meshingOptions").options, budgetElements: 10 } });
  await sleep(300);
  const after = await read();
  assert(/budget/.test(after.warning), `a budget below the estimate shows the budget warning (got ${JSON.stringify(after.warning)})`);
});

test("MDPA ranks: the rank controls follow the export format and a typed count is posted (1 or empty posts none)", async (page) => {
  await populate(page);
  const state = () =>
    page.evaluate(() => ({
      format: document.getElementById("meshing-export-format").value,
      ranksDisabled: document.getElementById("meshing-mdpa-ranks").disabled,
      methodDisabled: document.getElementById("meshing-mdpa-method").disabled,
    }));
  const change = (id, value) =>
    page.evaluate(
      ([i, v]) => {
        const el = document.getElementById(i);
        el.value = v;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      [id, value]
    );
  const lastOptions = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options ?? null);
  const base = fixture("meshingOptions").options;

  await change("meshing-export-format", "mdpaElements");
  let st = await state();
  assert(st.ranksDisabled === false, `the rank count is live for a Kratos MDPA target (got ${JSON.stringify(st)})`);
  assert(st.methodDisabled === true, "the partitioner stays greyed until a rank count of 2 or more is set");

  await page.evaluate(() => (window.__sent.length = 0));
  await change("meshing-mdpa-ranks", "4");
  assert((await lastOptions())?.mdpaRanks === 4, `typing 4 posts mdpaRanks 4 (got ${JSON.stringify(await lastOptions())})`);
  await post(page, { type: "meshingOptions", options: { ...base, mdpaRanks: 4 } });
  await sleep(150);
  st = await state();
  assert(st.methodDisabled === false, `a rank count of 4 enables the partitioner (got ${JSON.stringify(st)})`);
  assert(await page.evaluate(() => document.getElementById("meshing-mdpa-ranks").value === "4"), "the echoed count is shown");

  await change("meshing-mdpa-method", "sfc");
  assert((await lastOptions())?.mdpaPartitionMethod === "sfc", "choosing the space-filling curve posts it");
  await change("meshing-mdpa-method", "auto");
  assert(!(await lastOptions())?.mdpaPartitionMethod, "Auto posts no explicit method (the default stays absent)");

  await change("meshing-mdpa-ranks", "1");
  assert(!(await lastOptions())?.mdpaRanks, "a count of 1 means one file, so no mdpaRanks is posted");

  await change("meshing-export-format", "vtk");
  st = await state();
  assert(st.ranksDisabled === true && st.methodDisabled === true, `a non-MDPA format greys both controls (got ${JSON.stringify(st)})`);
});

test("refinement regions: typed lines post parsed regions, a bad line posts nothing and says why, and other engines grey the field with a note", async (page) => {
  await populate(page);
  const change = (value) =>
    page.evaluate((v) => {
      const el = document.getElementById("meshing-regions");
      el.value = v;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
  const lastOptions = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options ?? null);
  const note = () =>
    page.evaluate(() => {
      const n = document.getElementById("meshing-regions-note");
      return n && !n.hidden && getComputedStyle(n).display !== "none" ? n.textContent ?? "" : "";
    });
  const base = fixture("meshingOptions").options;

  await page.evaluate(() => (window.__sent.length = 0));
  await change("sphere 0 0 0 1.5 0.4 1 # wake\nbox -1 -1 -1 1 1 1 0.5");
  let o = await lastOptions();
  assert(o?.refinementRegions?.length === 2, `two lines post two regions (got ${JSON.stringify(o?.refinementRegions)})`);
  assert(o.refinementRegions[0].kind === "sphere" && o.refinementRegions[0].name === "wake" && o.refinementRegions[0].thickness === 1, "the sphere keeps its radius, size, thickness and name");
  assert(o.refinementRegions[1].kind === "box" && o.refinementRegions[1].thickness === 0, "the box thickness defaults to 0");

  await page.evaluate(() => (window.__sent.length = 0));
  await change("sphere 0 0 0 -3 0.4");
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").length)) === 0, "a malformed line posts no change");
  assert(/Line 1/.test(await note()), `the problem is shown with its line number (got ${JSON.stringify(await note())})`);
  assert(await page.evaluate(() => document.getElementById("meshing-regions").value === "sphere 0 0 0 -3 0.4"), "the typed text is kept so it can be fixed");

  await change("");
  assert(!(await lastOptions())?.refinementRegions, "clearing the field posts no regions (the key stays absent)");

  await post(page, { type: "meshingOptions", options: { ...base, engine: "octree", refinementRegions: [{ kind: "sphere", center: [0, 0, 0], radius: 1, sizeIn: 0.5, thickness: 0 }] } });
  await sleep(200);
  assert(await page.evaluate(() => document.getElementById("meshing-regions").disabled), "the octree engine greys the field");
  assert(/octree/.test(await note()), `and says why (got ${JSON.stringify(await note())})`);
  await post(page, { type: "meshingOptions", options: { ...base, engine: "gmsh", refinementRegions: [{ kind: "sphere", center: [0, 0, 0], radius: 1, sizeIn: 0.5, thickness: 0 }] } });
  await sleep(200);
  assert(!(await page.evaluate(() => document.getElementById("meshing-regions").disabled)), "the Gmsh engine re-enables it");
  assert((await note()) === "", "and clears the note");
  assert(await page.evaluate(() => /^sphere 0 0 0\s+1\s+0\.5$/.test(document.getElementById("meshing-regions").value)), "the stored region is shown as text");
});

test("wake behind Part: +X posts the exact box, custom flow posts a cylinder, and bad input says why", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("#meshing-panel .meshing-section.collapsed")) el.classList.remove("collapsed");
  });
  await sleep(200);
  const lastOptions = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options ?? null);
  const note = () =>
    page.evaluate(() => {
      const n = document.getElementById("meshing-regions-note");
      return n && !n.hidden && getComputedStyle(n).display !== "none" ? n.textContent ?? "" : "";
    });
  assert(await page.isVisible("#meshing-wake-row"), "the wake row is visible when Parts exist");
  assert(await page.isVisible("#meshing-region-fit-row"), "the fit row is visible when Parts exist");

  await page.evaluate(() => (window.__sent.length = 0));
  await page.selectOption("#meshing-wake-part", "0");
  await page.selectOption("#meshing-wake-flow", "1,0,0");
  await page.fill("#meshing-wake-lengths", "4");
  await page.fill("#meshing-wake-margin", "1");
  await page.fill("#meshing-wake-thickness", "");
  await page.click("#meshing-wake-btn");
  await sleep(200);
  let o = await lastOptions();
  assert(o?.refinementRegions?.length === 1, `one click posts one region (got ${JSON.stringify(o?.refinementRegions)})`);
  assert(o.refinementRegions[0].kind === "box" && o.refinementRegions[0].name === "Wake behind Body", "the wake is a named box");

  await page.evaluate(() => (window.__sent.length = 0));
  await page.selectOption("#meshing-wake-flow", "custom");
  await page.fill("#meshing-wake-flow-x", "1");
  await page.fill("#meshing-wake-flow-y", "1");
  await page.fill("#meshing-wake-flow-z", "0");
  await page.fill("#meshing-wake-lengths", "4");
  await page.fill("#meshing-wake-margin", "1");
  await page.click("#meshing-wake-btn");
  await sleep(200);
  o = await lastOptions();
  assert(o?.refinementRegions?.length === 2, `a second click appends (got ${JSON.stringify(o?.refinementRegions)})`);
  assert(o.refinementRegions[1].kind === "cylinder", "a skew flow posts a cylinder");

  await page.evaluate(() => (window.__sent.length = 0));
  await page.fill("#meshing-wake-lengths", "-2");
  await page.click("#meshing-wake-btn");
  await sleep(200);
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").length)) === 0, "a bad length posts nothing");
  assert(/body lengths/i.test(await note()), `and says why (got ${JSON.stringify(await note())})`);

  await post(page, { type: "parts", parts: [] });
  await sleep(200);
  assert(!(await page.isVisible("#meshing-wake-row")), "the wake row hides with no Parts");
  assert(!(await page.isVisible("#meshing-region-fit-row")), "the fit row hides with no Parts");
});

test("flow volume row: mode switch hides margins for internal, click posts the extract request", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("#meshing-panel .meshing-section.collapsed")) el.classList.remove("collapsed");
  });
  await sleep(200);
  assert(await page.isVisible("#meshing-flow-volume-row"), "the flow volume row is visible for a B-rep source");
  assert(await page.isVisible("#meshing-flow-upstream"), "upstream margin shows for the box mode");
  await page.selectOption("#meshing-flow-volume-mode", "internal");
  await sleep(100);
  assert(!(await page.isVisible("#meshing-flow-upstream")), "margins hide for the internal cavity mode");
  await page.selectOption("#meshing-flow-volume-mode", "cshape");
  await page.fill("#meshing-flow-upstream", "2");
  await page.fill("#meshing-flow-downstream", "4");
  await page.fill("#meshing-flow-lateral", "0.5");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#meshing-flow-volume-btn");
  await sleep(200);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "flowVolumeExtract").at(-1) ?? null);
  assert(
    sent && sent.mode === "cshape" && sent.upstream === 2 && sent.downstream === 4 && sent.lateral === 0.5,
    `the click posts the extract request with the typed margins (got ${JSON.stringify(sent)})`
  );
  await page.fill("#meshing-flow-upstream", "-1");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#meshing-flow-volume-btn");
  await sleep(200);
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "flowVolumeExtract").length)) === 0, "a bad margin posts nothing");
});

test("bookmarks: hydrating two bookmarks renders two rows with their names", async (page) => {
  await populate(page);
  await postBookmarks(page, [
    { name: "Front door", viewDirection: [0, -1, 0], cameraUp: [0, 0, -1], orthographic: false, displayMode: "shaded", clip: null },
    { name: "Top down", viewDirection: [0, 0, 1], cameraUp: [0, 1, 0], orthographic: true, displayMode: "xray", clip: null },
  ]);
  const names = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#bookmark-list .bookmark-row .bookmark-name")).map((b) => b.textContent)
  );
  assert(eq(names, ["Front door", "Top down"]), `two bookmark rows render with their names (got ${JSON.stringify(names)})`);
});

test("bookmarks: hydration posts no viewChanged (silent restore, not an echo)", async (page) => {
  await page.evaluate(() => (window.__sent.length = 0));
  await populateWithBookmarks(page, [
    { name: "Front door", viewDirection: [0, -1, 0], cameraUp: [0, 0, -1], orthographic: false, displayMode: "shaded", clip: null },
  ]);
  const rows = await page.evaluate(() => document.querySelectorAll("#bookmark-list .bookmark-row").length);
  assert(rows === 1, `the hydrated row renders (got ${rows})`);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").length);
  assert(sent === 0, `initial hydration posts no viewChanged (got ${sent})`);
});

test("bookmarks: saving the current view posts viewChanged carrying the bookmark", async (page) => {
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));
  // The name row must be GENUINELY hidden (no layout box), not just
  // carrying the class — the `#hover-tip.hidden` incident proved a class-only
  // assertion passes while the element is plainly visible. Checked with the
  // menu OPEN, so a closed panel can't make it trivially true.
  await page.click("#view-menu");
  const hidden = await page.evaluate(() => {
    const el = document.getElementById("bookmark-name-row");
    if (!el) return "missing";
    return el.offsetParent === null;
  });
  assert(hidden === true, "the bookmark name row is genuinely hidden before opening");
  await page.click("#bookmark-save");
  await page.fill("#bookmark-name-input", "Side elevation");
  await page.click("#bookmark-name-ok");
  await sleep(800);
  const posts = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged"));
  assert(posts.length >= 1, `saving posts at least one viewChanged (got ${posts.length})`);
  const last = posts[posts.length - 1].view;
  assert(
    Array.isArray(last.bookmarks) && last.bookmarks.length === 1 && last.bookmarks[0].name === "Side elevation",
    `the posted view carries the new bookmark (got ${JSON.stringify(last.bookmarks?.map((b) => b.name))})`
  );
  const dir = last.bookmarks?.[0]?.viewDirection;
  assert(
    Array.isArray(dir) && dir.length === 3 && dir.every((c) => Number.isFinite(c)),
    `the bookmark carries a real camera direction (got ${JSON.stringify(dir)})`
  );
  const rows = await page.evaluate(() => document.querySelectorAll("#bookmark-list .bookmark-row").length);
  assert(rows === 1, `the menu shows the new row (got ${rows})`);
});

test("spacemouse: synthetic motion posted to the webview moves the camera; rest and malformed payloads do not", async (page) => {
  await populate(page);
  const lastDir = async () =>
    page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view?.viewDirection ?? null);
  const moved = (a, b) => Array.isArray(a) && Array.isArray(b) && a.some((c, i) => Math.abs(c - b[i]) > 1e-3);
  const burst = async (motion, buttons) => {
    for (let i = 0; i < 8; i++) {
      await page.evaluate(([m, b]) => window.postMessage({ type: "spacemouse", motion: m, buttons: b }, "*"), [motion, buttons]);
      await sleep(25);
    }
    await sleep(800);
  };
  // Establish a baseline direction (the first view post can lag the first frame).
  await burst({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 200, rz: 0 });
  const base = await lastDir();
  assert(Array.isArray(base), "a baseline camera direction was reported");

  await page.evaluate(() => (window.__sent.length = 0));
  await burst({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 });
  await burst({ tx: 3, ty: -4, tz: 2, rx: 1, ry: -5, rz: 300 }); // all inside the dead-zone; twist (rz) is unmapped
  assert((await lastDir()) === null, "rest and sub-dead-zone motion post no view change (render-on-demand stays idle)");

  await burst({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 300, rz: 0 });
  const orbited = await lastDir();
  assert(moved(orbited, base), `a deflected ry orbits the camera (${JSON.stringify(base)} -> ${JSON.stringify(orbited)})`);

  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.evaluate(() => (window.__sent.length = 0));
  for (const bad of [{}, { motion: null }, { motion: "x" }, { motion: { ry: NaN, tx: Infinity } }]) {
    await page.evaluate((m) => window.postMessage({ type: "spacemouse", ...m }, "*"), bad);
  }
  await sleep(600);
  assert((await lastDir()) === null, "malformed payloads move nothing");
  assert(errors.length === 0, `malformed payloads never throw in the handler (got ${JSON.stringify(errors)})`);
});

test("view snaps: 5 looks from the top, 3 from the right, and typing in a text field never moves the camera", async (page) => {
  await populate(page);
  const lastDir = async () =>
    page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view?.viewDirection ?? null);
  const near = (d, want) => Array.isArray(d) && d.every((c, i) => Math.abs(c - want[i]) < 1e-3);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => document.body.focus());
  await page.keyboard.press("5");
  await sleep(800);
  const top = await lastDir();
  assert(near(top, [0, 1, 0]), `key 5 snaps to the top view (got ${JSON.stringify(top)})`);
  await page.keyboard.press("3");
  await sleep(800);
  const right = await lastDir();
  assert(near(right, [1, 0, 0]), `key 3 snaps to the right view (got ${JSON.stringify(right)})`);
  // Typing digits into a text field must leave the camera alone.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "text";
    input.id = "snap-probe-input";
    document.body.append(input);
    input.focus();
  });
  await page.keyboard.press("1");
  await page.evaluate(() => document.getElementById("snap-probe-input")?.remove());
  await sleep(500);
  const typed = await lastDir();
  assert(typed === null, `typing 1 in a text field does not snap the view (got ${JSON.stringify(typed)})`);
});

test("bookmarks: restoring reframes and persists exactly one viewChanged matching the bookmark", async (page) => {
  await populate(page);
  await postBookmarks(page, [
    { name: "Top down", viewDirection: [0, 0, 1], cameraUp: [0, 1, 0], orthographic: true, displayMode: "shaded", clip: null },
  ]);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#view-menu");
  await page.click("#bookmark-list .bookmark-row .bookmark-name");
  await sleep(800);
  const posts = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged"));
  assert(posts.length === 1, `a restore persists exactly one viewChanged (got ${posts.length})`);
  const dir = posts[0]?.view?.viewDirection;
  const close = Array.isArray(dir) && dir.length === 3 && dir.every((c, i) => Math.abs(c - [0, 0, 1][i]) < 1e-6);
  assert(close, `the persisted view matches the bookmark direction (got ${JSON.stringify(dir)})`);
  assert(posts[0]?.view?.orthographic === true, "the persisted view matches the bookmark projection");
});

test("bookmarks: rename collision is refused with guidance and posts nothing", async (page) => {
  await populate(page);
  await postBookmarks(page, [
    { name: "Alpha", viewDirection: [1, 0, 0], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null },
    { name: "Beta", viewDirection: [0, 1, 0], cameraUp: [0, 0, 1], orthographic: false, displayMode: "shaded", clip: null },
  ]);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#view-menu");
  const rows = page.locator("#bookmark-list .bookmark-row");
  await rows.first().locator(".bookmark-act", { hasText: "Rename" }).click();
  await page.fill("#bookmark-list .bookmark-row input.bookmark-rename-input", "Beta");
  await page.keyboard.press("Enter");
  await sleep(800);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/already exists/i.test(status), `the collision names the existing bookmark (got ${JSON.stringify(status)})`);
  const names = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#bookmark-list .bookmark-row .bookmark-name")).map((b) => b.textContent)
  );
  assert(eq(names, ["Alpha", "Beta"]), `no rename landed (got ${JSON.stringify(names)})`);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").length);
  assert(sent === 0, `a refused rename posts no viewChanged (got ${sent})`);
});

test("bookmarks: delete removes the row and persists the removal", async (page) => {
  await populate(page);
  await postBookmarks(page, [
    { name: "Alpha", viewDirection: [1, 0, 0], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null },
    { name: "Beta", viewDirection: [0, 1, 0], cameraUp: [0, 0, 1], orthographic: false, displayMode: "shaded", clip: null },
  ]);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#view-menu");
  const rows = page.locator("#bookmark-list .bookmark-row");
  await rows.first().locator(".bookmark-act", { hasText: "✕" }).click();
  await sleep(800);
  const names = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#bookmark-list .bookmark-row .bookmark-name")).map((b) => b.textContent)
  );
  assert(eq(names, ["Beta"]), `only the surviving row renders (got ${JSON.stringify(names)})`);
  const posts = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged"));
  const last = posts[posts.length - 1]?.view?.bookmarks ?? null;
  assert(
    Array.isArray(last) && last.length === 1 && last[0].name === "Beta",
    `the removal persists (got ${JSON.stringify(last?.map((b) => b.name))})`
  );
});

// ── Reusable meshing presets (roadmap Tier 1 "Reusable meshing presets") ─────
//
// A "Saved presets" picker in the FE Mesh panel over the host-posted merged
// (user + bundled) library. What needs the real bundle here: the picker
// populating from `meshingPresets`, Apply posting the name (the host owns
// resolution/conversion/write from there), and Delete hiding for a bundled
// starter. Conversion math itself is covered by `meshPresets.test.ts`.

async function postPresets(page, presets) {
  await post(page, { type: "meshingPresets", presets });
  await sleep(300);
}

const PRESET_A = { name: "coarse-preview", description: null, unit: "mm", engine: "gmsh", readOnly: true };
const PRESET_B = { name: "mine", description: "Mine", unit: "in", engine: "ftetwild" };

test("presets: the picker lists the posted library with built-in marked", async (page) => {
  await populate(page);
  await postPresets(page, [PRESET_A, PRESET_B]);
  const options = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#meshing-panel select")).map((s) =>
      Array.from(s.options).map((o) => o.textContent)
    )
  );
  const flat = options.flat();
  assert(flat.includes("coarse-preview (built-in)"), `the bundled starter is marked built-in (got ${JSON.stringify(flat)})`);
  assert(flat.includes("mine"), `the user preset is listed (got ${JSON.stringify(flat)})`);
});

test("presets: Apply posts meshPresetApply with the picked name and nothing else", async (page) => {
  await populate(page);
  await postPresets(page, [PRESET_A, PRESET_B]);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const selects = Array.from(document.querySelectorAll("#meshing-panel select"));
    const preset = selects.find((s) => Array.from(s.options).some((o) => o.value === "mine"));
    if (preset) preset.value = "mine";
  });
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("#meshing-panel button"));
    btns.find((b) => b.textContent === "Apply")?.click();
  });
  await sleep(300);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshPresetApply"));
  assert(sent.length === 1 && sent[0].name === "mine", `Apply posts exactly one meshPresetApply naming the pick (got ${JSON.stringify(sent)})`);
});

test("presets: Delete hides for a bundled starter and shows for a user preset", async (page) => {
  await populate(page);
  await postPresets(page, [PRESET_A, PRESET_B]);
  const hiddenForBundled = await page.evaluate(() => {
    const selects = Array.from(document.querySelectorAll("#meshing-panel select"));
    const preset = selects.find((s) => Array.from(s.options).some((o) => o.value === "coarse-preview"));
    if (preset) {
      preset.value = "coarse-preview";
      preset.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const btns = Array.from(document.querySelectorAll("#meshing-panel button"));
    return btns.find((b) => b.textContent === "Delete")?.hidden ?? "missing";
  });
  assert(hiddenForBundled === true, "Delete hides for a bundled starter");
  const hiddenForUser = await page.evaluate(() => {
    const selects = Array.from(document.querySelectorAll("#meshing-panel select"));
    const preset = selects.find((s) => Array.from(s.options).some((o) => o.value === "mine"));
    if (preset) {
      preset.value = "mine";
      preset.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const btns = Array.from(document.querySelectorAll("#meshing-panel button"));
    return btns.find((b) => b.textContent === "Delete")?.hidden ?? "missing";
  });
  assert(hiddenForUser === false, "Delete shows for a user preset");
});

// ── New Blank Model ───────────────────────────────────────────────────────

test("new blank: the File menu item posts newBlank", async (page) => {
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#file-menu");
  await page.click("#menu-new");
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "newBlank"));
  assert(sent.length === 1, `clicking New Blank Model posts exactly one newBlank (got ${sent.length})`);
  assert(await dropdownOpen(page, "file-dropdown") === false, "the menu closes after the click");
});

test("drawing sheet: the File menu item posts exportSheetRequest", async (page) => {
  // The multi-view sheet-layout feature's File ▸ Export Drawing Sheet… entry
  // — the host owns the format/paper picks and the save dialog from here, so
  // (like exportSvg/exportDxf/exportDrawing) there is nothing else to assert
  // client-side beyond "the menu item posts the right message and closes".
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#file-menu");
  await page.click("#menu-export-sheet");
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "exportSheetRequest"));
  assert(sent.length === 1, `clicking Export Drawing Sheet posts exactly one exportSheetRequest (got ${sent.length})`);
  assert(await dropdownOpen(page, "file-dropdown") === false, "the menu closes after the click");
});

test("new blank: an EMPTY geometry message yields a usable blank document", async (page) => {
  // The blank-document webview contract, host-free: `handleBRep` posts a
  // `geometry` with no meshes/edges/points for a document whose source is an
  // empty compound, and the webview must treat that as a real B-rep model —
  // sidebar shown, B-rep-only edit ops enabled — not as a failed load.
  await post(page, { type: "geometry", meshes: [], edges: [], points: [], autoFit: false });
  await post(page, { type: "viewState", view: null });
  await sleep(700);
  await post(page, { type: "tree", root: { id: "root", label: "BREP", children: [] } });
  await sleep(400);

  const state = await page.evaluate(() => ({
    sidebar: document.getElementById("side").classList.contains("visible"),
    status: (document.getElementById("status")?.textContent ?? "").trim(),
    opButtons: document.querySelectorAll("#edits-panel .op-btn").length,
    // `setBRepOnly(true)` clears `.disabled` from every B-rep-only op button
    // and empties the 2D subtab's "Requires a B-rep source" tooltip. A blank
    // document that never reached that call would leave the sketch/fillet half
    // of the catalog greyed out — usable for nothing.
    disabledOps: document.querySelectorAll("#edits-panel .op-btn.disabled").length,
    subtab2dTitle: (document.querySelector("#edits-panel .edits-subtab[title]")?.getAttribute("title") ?? "").trim(),
  }));
  assert(state.sidebar, "the sidebar is shown for an empty B-rep document");
  assert(!/failed|error/i.test(state.status), `no error status (got ${JSON.stringify(state.status)})`);
  assert(state.opButtons > 0, `the Edits panel rendered its op catalog (${state.opButtons} buttons)`);
  assert(
    state.disabledOps === 0,
    `every op button is enabled — setBRepOnly(true) ran for the empty B-rep (got ${state.disabledOps} disabled)`
  );
  assert(state.subtab2dTitle === "", `the 2D sketch subtab is not greyed (got ${JSON.stringify(state.subtab2dTitle)})`);
});

// ── Transform gizmo (roadmap Tier 1 "Verification-debt burn-down") ────────
//
// The gizmo's per-target delta MATH is unit-tested (`gizmoTransform.test.ts`);
// what was never exercised is the real drag: TransformControls' pointer
// handling, `OrbitControls` suspension, the live push into the Move/Rotate/
// Scale form, and the "preview only — Apply commits" contract.
//
// No production hook is needed to find the handle. TransformControls' materials
// are unlit and `toneMapped: false`, so its X/Y/Z handles render as the exact
// pure colours (255,0,0)/(0,255,0)/(0,0,255), which no shaded model pixel
// reaches. The handle is located by screenshot, then dragged with real mouse
// events.

/** Selects the volume under the viewport centre (Vol mode) and opens an Edit-tab op form. */
async function openGizmoForm(page, opName) {
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="volume"]');
  await page.click("#select-menu"); // close via the trigger — see pickCentreIntoNewPart
  await sleep(150);
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
  await sleep(150);
  await page.evaluate(
    (n) => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === n)?.click(),
    opName
  );
  await sleep(500);
}

/**
 * Finds a gizmo handle by its pure colour. Returns the gizmo centre (centroid of
 * all three pure-colour sets), the farthest pixel of the wanted colour, and a
 * grab point 75% of the way out — on the shaft/ring, not on the arrow tip's
 * edge, where a one-pixel miss would fall through to OrbitControls.
 */
async function gizmoHandle(page, axis, frac = 0.75, region = null) {
  const want = { x: [255, 0, 0], y: [0, 255, 0], z: [0, 0, 255] }[axis];
  const box = await viewportBox(page);
  const shot = await shotWithoutToast(page, () => page.locator("#app").screenshot());
  const found = await page.evaluate(
    async ({ b64, want, region }) => {
      const dpr = window.devicePixelRatio || 1;
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      const cubeLimit = 110 * dpr;
      let sx = 0, sy = 0, n = 0;
      const mine = [];
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          // Skip the orientation cube's corner — it draws axis arrows too.
          if (x < cubeLimit && y < cubeLimit) continue;
          // Pane-scoped scans (split view draws one gizmo per pane): only
          // pixels inside the requested CSS-px region count.
          if (region && (x / dpr < region.x0 || x / dpr >= region.x1 || y / dpr < region.y0 || y / dpr >= region.y1)) continue;
          const i = (y * c.width + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const pure = (r === 255 && !g && !b) || (g === 255 && !r && !b) || (b === 255 && !r && !g);
          if (!pure) continue;
          sx += x / dpr; sy += y / dpr; n++;
          if (r === want[0] && g === want[1] && b === want[2]) mine.push([x / dpr, y / dpr]);
        }
      }
      return { n, cx: sx / Math.max(n, 1), cy: sy / Math.max(n, 1), mine };
    },
    { b64: shot.toString("base64"), want, region }
  );
  if (found.n === 0 || found.mine.length === 0) return null;
  let far = found.mine[0], best = -1;
  for (const [x, y] of found.mine) {
    const d = (x - found.cx) ** 2 + (y - found.cy) ** 2;
    if (d > best) { best = d; far = [x, y]; }
  }
  const dx = far[0] - found.cx, dy = far[1] - found.cy;
  return {
    centre: [box.x + found.cx, box.y + found.cy],
    tip: [box.x + far[0], box.y + far[1]],
    grab: [box.x + found.cx + dx * frac, box.y + found.cy + dy * frac],
    dir: [dx / Math.hypot(dx, dy), dy / Math.hypot(dx, dy)],
  };
}

async function dragFromTo(page, from, to) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
    await sleep(30);
  }
  await page.mouse.up();
  await sleep(250);
}

const formVec = (page, name) =>
  page.evaluate(
    (n) => [...document.querySelectorAll(`#edits-params input[data-name="${n}"]`)].map((i) => Number(i.value)),
    name
  );
const sentCount = (page, type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t).length, type);

test("gizmo: dragging the X arrow previews a Move along X only; Apply commits it once", async (page) => {
  await populate(page);
  await openGizmoForm(page, "Move");
  const h = await gizmoHandle(page, "x");
  assert(h !== null, "the translate gizmo's X handle is visible after selecting a volume and opening Move");
  if (!h) return;
  const edits0 = await sentCount(page, "editsChanged");
  const view0 = await sentCount(page, "viewChanged");
  const before = await frameSignature(page);
  await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * 70, h.grab[1] + h.dir[1] * 70]);

  const vec = await formVec(page, "vec");
  assert(Math.abs(vec[0]) > 0.5, `the live drag wrote a non-zero X delta into the form (got ${JSON.stringify(vec)})`);
  assert(Math.abs(vec[1]) < 1e-3 && Math.abs(vec[2]) < 1e-3, "the X-arrow drag is constrained: Y and Z stay 0");
  assert((await sentCount(page, "editsChanged")) === edits0, "a drag is a PREVIEW — it pushes no op until Apply");
  assert((await sentCount(page, "viewChanged")) === view0, "the gizmo drag did not also orbit the camera");
  const during = await frameSignature(page);
  assert(during.hash !== before.hash, "the model visibly moved during the drag");

  await page.click("#edits-params .compose-apply");
  await sleep(300);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").at(-1) ?? null);
  const op = sent?.ops?.at(-1);
  assert((await sentCount(page, "editsChanged")) === edits0 + 1, "Apply pushes exactly one editsChanged");
  assert(op?.op === "translate" && Math.abs(op.vec[0] - vec[0]) < 1e-3, `the committed op carries the dragged delta (got ${JSON.stringify(op)})`);
});

test("gizmo under z-up: dragging the blue (world Z) arrow writes a model -Y vec", async (page) => {
  // z-up posted BEFORE populate so setModel rotates the root as in a real
  // z-up document; axes off so the pure-colour handle search stays clean.
  await post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: false, upAxis: "z", singleKeyCommands: false });
  await populate(page);
  await openGizmoForm(page, "Move");
  const h = await gizmoHandle(page, "z");
  assert(h !== null, "the translate gizmo's blue (world Z) handle is visible under z-up");
  if (!h) return;
  await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * 70, h.grab[1] + h.dir[1] * 70]);
  const vec = await formVec(page, "vec");
  assert(vec[1] < -0.5, `the world-Z drag writes a negative model-Y delta into the form (got ${JSON.stringify(vec)})`);
  assert(Math.abs(vec[0]) < 1e-3 && Math.abs(vec[2]) < 1e-3, "the drag is constrained: model X and Z stay 0");
});

test("gizmo in split view: dragging the X arrow in a non-focused pane previews and commits along X only", async (page) => {
  // Registry `split-view`: the gizmo-in-split-view drag was F5-only. The
  // designed mechanism is the pane gate focusing the dragged pane on
  // capture-phase pointerdown plus `syncTransformControlsToFocus`
  // retargeting TransformControls' camera+viewport per pane — this case
  // drives exactly that path: select in pane 0, drag in pane 3.
  await populate(page);
  await post(page, {
    type: "viewState",
    view: { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null, layout: "2x2" },
  });
  await sleep(500);
  const box = await viewportBox(page);
  // Select the volume in pane 0 (its centre — the canvas centre is the
  // four-pane junction, which no pane owns cleanly).
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="volume"]');
  await page.click("#select-menu");
  await sleep(150);
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await sleep(300);
  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
  await sleep(150);
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Move")?.click());
  await sleep(500);
  // Bottom-right pane (row-major index 3), never focused yet.
  const region = { x0: box.width / 2, y0: box.height / 2, x1: box.width, y1: box.height };
  const h = await gizmoHandle(page, "x", 0.75, region);
  assert(h !== null, "the translate gizmo's X handle is findable in the bottom-right pane");
  if (!h) return;
  assert(
    h.grab[0] >= box.x + region.x0 && h.grab[0] < box.x + region.x1 && h.grab[1] >= box.y + region.y0 && h.grab[1] < box.y + region.y1,
    `the grab point sits inside pane 3 (got ${JSON.stringify(h.grab)})`
  );
  const edits0 = await sentCount(page, "editsChanged");
  const view0 = await sentCount(page, "viewChanged");
  await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * 55, h.grab[1] + h.dir[1] * 55]);
  const vec = await formVec(page, "vec");
  assert(Math.abs(vec[0]) > 0.5, `the pane-3 drag wrote a non-zero X delta into the form (got ${JSON.stringify(vec)})`);
  assert(Math.abs(vec[1]) < 1e-3 && Math.abs(vec[2]) < 1e-3, "the pane-3 X-arrow drag is constrained: Y and Z stay 0");
  assert((await sentCount(page, "editsChanged")) === edits0, "a split-pane drag is a PREVIEW — it pushes no op until Apply");
  assert((await sentCount(page, "viewChanged")) === view0, "the pane-3 drag did not also orbit a camera");
  // Evaluate-click, not page.click: in the 2x2 layout the sticky compose
  // footer lands under a neighbouring sidebar section and Playwright's
  // hit-test refuses the point (the Unify case's precedent). The behaviour
  // under test is the commit post, not the hit-test.
  await page.evaluate(() => document.querySelector("#edits-params .compose-apply")?.click());
  await sleep(300);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").at(-1) ?? null);
  const op = sent?.ops?.at(-1);
  assert((await sentCount(page, "editsChanged")) === edits0 + 1, "Apply pushes exactly one editsChanged");
  assert(op?.op === "translate" && Math.abs(op.vec[0] - vec[0]) < 1e-3, `the committed op carries the pane-3 dragged delta (got ${JSON.stringify(op)})`);
});

test("gizmo: rotate ring and scale handle drive their forms; nothing commits until Apply", async (page) => {
  await populate(page);
  await openGizmoForm(page, "Rotate");
  const ring = await gizmoHandle(page, "x", 1); // grab ON the ring (its farthest pixel), not inside it
  assert(ring !== null, "the rotate gizmo's X ring is visible");
  if (!ring) return;
  const edits0 = await sentCount(page, "editsChanged");
  // A ring is dragged along its TANGENT: perpendicular to the radial direction.
  const tangent = [-ring.dir[1], ring.dir[0]];
  await dragFromTo(page, ring.grab, [ring.grab[0] + tangent[0] * 60, ring.grab[1] + tangent[1] * 60]);
  const angle = (await formVec(page, "angleDeg"))[0];
  const axisDir = await formVec(page, "axisDir");
  assert(Math.abs(angle) > 1, `the ring drag wrote a non-zero angle into the form (got ${angle}°)`);
  assert(
    Math.abs(Math.abs(axisDir[0]) - 1) < 1e-3 && Math.abs(axisDir[1]) < 1e-3 && Math.abs(axisDir[2]) < 1e-3,
    `the X ring rotates about the X axis (got axisDir ${JSON.stringify(axisDir)})`
  );
  assert((await sentCount(page, "editsChanged")) === edits0, "a rotate drag is a preview — no op until Apply");

  // Switching form discards the preview and re-attaches for the next mode.
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Scale")?.click());
  await sleep(500);
  const handle = await gizmoHandle(page, "x", 0.92);
  assert(handle !== null, "the scale gizmo's X handle is visible after switching form");
  if (!handle) return;
  await dragFromTo(page, handle.grab, [handle.grab[0] + handle.dir[0] * 50, handle.grab[1] + handle.dir[1] * 50]);
  const factors = await formVec(page, "factors");
  assert(factors[0] > 1.05, `dragging the X handle outward scales up along X (got ${JSON.stringify(factors)})`);
  assert(Math.abs(factors[1] - 1) < 1e-3 && Math.abs(factors[2] - 1) < 1e-3, "the X-handle scale leaves Y and Z at 1");
  assert((await sentCount(page, "editsChanged")) === edits0, "a scale drag is a preview too");
  await page.click("#edits-params .compose-apply");
  await sleep(300);
  const op = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").at(-1)?.ops?.at(-1) ?? null);
  assert(op?.op === "scale" && Math.abs(op.factors[0] - factors[0]) < 1e-3, `Apply commits the dragged scale (got ${JSON.stringify(op)})`);
});

test("gizmo: leaving the form discards an uncommitted drag (no stranded preview)", async (page) => {
  await populate(page);
  // Reference render: the model selected, no gizmo, nothing dragged. Closing the form detaches the gizmo.
  await openGizmoForm(page, "Move");
  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Geometry")?.click());
  await sleep(400);
  const pristine = await frameSignature(page);

  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
  await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Move")?.click());
  await sleep(500);
  const h = await gizmoHandle(page, "x");
  if (!h) { assert(false, "gizmo handle visible"); return; }
  await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * 90, h.grab[1] + h.dir[1] * 90]);
  // Control: the drag really moved something (otherwise "restored" below would be vacuous).
  const dragged = (await formVec(page, "vec"))[0];
  assert(Math.abs(dragged) > 5, `precondition: the drag produced a real delta (got ${dragged})`);
  await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Geometry")?.click());
  await sleep(500);
  const afterLeaving = await frameSignature(page);
  assert(afterLeaving.hash === pristine.hash, "switching away without Apply restores the model exactly (pixel-identical to the undragged render)");
  assert((await sentCount(page, "editsChanged")) === 0, "nothing was committed");
});

test("gizmo: grid snap quantises the drag to the grid size; turning it off frees the drag", async (page) => {
  await populate(page);
  await page.click("#view-menu");
  await page.click("#snap-grid");
  await page.click("#view-menu"); // close via the trigger
  await openDockMore(page);
  await page.fill("#vc-grid-size", "5");
  await page.click("#vc-more"); // close the popover
  await sleep(100);
  assert((await page.getAttribute("#snap-grid", "aria-checked")) === "true", "precondition: Snap to grid is on");

  await openGizmoForm(page, "Move");
  const h = await gizmoHandle(page, "x");
  if (!h) { assert(false, "gizmo handle visible"); return; }
  // Several different drag lengths — a continuous drag would land on non-multiples for most of them.
  const lengths = [37, 61, 83];
  const dxs = [];
  for (const len of lengths) {
    await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * len, h.grab[1] + h.dir[1] * len]);
    dxs.push((await formVec(page, "vec"))[0]);
    // Re-grab from where the gizmo now sits: a fresh form selection resets the proxy.
    await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Geometry")?.click());
    await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
    await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Move")?.click());
    await sleep(400);
  }
  assert(dxs.every((d) => Math.abs(d) > 1), `each drag produced a real delta (got ${JSON.stringify(dxs)})`);
  assert(
    dxs.every((d) => Math.abs(d / 5 - Math.round(d / 5)) < 1e-6),
    `every drag lands on a multiple of the grid size 5 (got ${JSON.stringify(dxs)})`
  );

  // Control: with snapping off the same kind of drag is NOT quantised — otherwise the assertion above proves nothing.
  await page.click("#view-menu");
  await page.click("#snap-grid");
  await page.click("#view-menu");
  const h2 = await gizmoHandle(page, "x");
  if (!h2) { assert(false, "gizmo handle visible after snap off"); return; }
  await dragFromTo(page, h2.grab, [h2.grab[0] + h2.dir[0] * 47, h2.grab[1] + h2.dir[1] * 47]);
  const free = (await formVec(page, "vec"))[0];
  assert(Math.abs(free / 5 - Math.round(free / 5)) > 0.01, `with snap off the delta is continuous (got ${free})`);
});

/** A capture of the WebGL canvas only — the sidebar is not part of the question. */
/** A canvas capture with the pointer parked off the canvas, so the hover tint (a transient, pointer-driven recolour) is not part of the geometry being measured. */
const parkedShot = async (page) => {
  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y - 40);
  await sleep(250);
  return canvasShot(page);
};
const canvasShot = (page) => page.locator("#app canvas").last().screenshot().then((b) => b.toString("base64"));

/** How many pixels differ between two canvas captures. */
async function canvasDiffCount(page, aB64, bB64) {
  return page.evaluate(async ([a, b]) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    };
    const [da, db] = await Promise.all([load(a), load(b)]);
    let diff = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2]) diff++;
    }
    return diff;
  }, [aB64, bB64]);
}

/**
 * Entity-point snapping ("Snap to points") is the one gizmo feature with no
 * end-to-end coverage, and the reason is quantitative rather than accidental:
 * its tolerance is 1% of the model diagonal, so a drag has to land within
 * ~1.8 mm of an existing vertex before the snap can fire at all — "drag about
 * 70 px" lands nowhere near that.
 *
 * The fixture makes it deterministic: the model's origin IS a vertex
 * (`point-37` at (0,0,0) in `fixtures/geometry.json`), so a drag of ~1 mm
 * along the world X axis lands inside the tolerance of it, and the snap holds
 * the model on that vertex instead of letting it drift.
 *
 * The measurement is "how many canvas pixels changed during the drag". Two
 * captures of the same state differ by ZERO pixels (the viewer renders on
 * demand), so the count is geometry, not rasterisation noise — and the two
 * runs differ by an order of magnitude: with the snap on the model is held
 * (only the gizmo's own highlight changes), with it off the model drifts.
 *
 * WHAT THIS CASE NOW PINS — 2.25 closed the gap this test used to record. For
 * a SINGLE target, the form's `vec` is the snapped delta (`snapped - base`),
 * so Apply commits the position the preview showed. Multi-target dragging
 * still snaps per target in the preview only, because one `translate.vec`
 * cannot carry a different delta per target; the form hint says so.
 */
test("gizmo: entity-point snap holds the preview on an existing point; the committed op carries the snapped delta", async (page) => {
  await populate(page);
  await openGizmoForm(page, "Move");
  const h = await gizmoHandle(page, "x");
  assert(h !== null, "the translate gizmo's X handle is visible");
  if (!h) return;

  // Zoom in before measuring: the snap's largest possible correction is the
  // tolerance (1% of the diagonal), which at the default framing is a couple
  // of pixels against ~150 000 drawn ones — too diluted to measure. Eight
  // clicks of the shipped Zoom in button (0.8x each) multiply the
  // millimetre-per-pixel, and with it the signal.
  for (let i = 0; i < 8; i++) {
    await page.click("#zoom-in");
    await sleep(60);
  }
  await sleep(400);

  // The snap tolerance, computed from the fixture rather than hard-coded:
  // it is 1% of the model diagonal, so the drag has to be sized against it.
  const geo = fixture("geometry");
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (const m of geo.meshes ?? []) {
    const buf = Buffer.from(m.positions, "base64");
    const arr = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    for (let i = 0; i < arr.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (arr[i + k] < lo[k]) lo[k] = arr[i + k];
        if (arr[i + k] > hi[k]) hi[k] = arr[i + k];
      }
    }
  }
  const diagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const tolerance = diagonal * 0.01;
  assert(tolerance > 0.5 && tolerance < 5, `the snap tolerance is a usable ~1% of the diagonal (got ${tolerance} mm)`);

  // Calibration: how many world millimetres does one screen pixel buy?
  const h0 = await gizmoHandle(page, "x");
  if (!h0) { assert(false, "gizmo handle visible after zooming in"); return; }
  await dragFromTo(page, h0.grab, [h0.grab[0] + h0.dir[0] * 30, h0.grab[1] + h0.dir[1] * 30]);
  const trial = (await formVec(page, "vec"))[0];
  assert(Math.abs(trial) > 0.05, `precondition: the calibration drag produced a real delta (got ${trial})`);
  const px = Math.max(1, Math.round(tolerance / 2 / (Math.abs(trial) / 30)));

  const reopenMove = async () => {
    await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Geometry")?.click());
    await page.evaluate(() => [...document.querySelectorAll(".edits-tab")].find((b) => b.textContent === "Edit")?.click());
    await page.evaluate(() => [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Move")?.click());
    await sleep(400);
  };
  const setPointSnap = async (on) => {
    await page.click("#view-menu");
    await page.click("#snap-points");
    await page.click("#view-menu"); // close via the trigger
    await sleep(100);
    const checked = await page.getAttribute("#snap-points", "aria-checked");
    assert(checked === (on ? "true" : "false"), `the Snap to points toggle reads ${on ? "on" : "off"} (got ${checked})`);
  };

  // 1) Snap ON: the drag lands on the model's origin vertex, so the preview
  //    holds the model where it started instead of letting it drift.
  await reopenMove();
  await setPointSnap(true);
  const hOn = await gizmoHandle(page, "x");
  if (!hOn) { assert(false, "gizmo handle visible with the point snap on"); return; }
  const beforeOn = await parkedShot(page);
  await dragFromTo(page, hOn.grab, [hOn.grab[0] + hOn.dir[0] * px, hOn.grab[1] + hOn.dir[1] * px]);
  const vecOn = await formVec(page, "vec");
  assert(
    Math.hypot(vecOn[0], vecOn[1], vecOn[2]) < 1e-6,
    `the form shows the SNAPPED delta, not the raw one (got ${JSON.stringify(vecOn)}; the target is the origin vertex)`
  );
  const afterOn = await parkedShot(page);
  // The instrument's own control: two captures of the SAME state differ by
  // zero pixels, so the counts below are geometry and not noise.
  const noise = await canvasDiffCount(page, afterOn, await canvasShot(page));
  assert(noise === 0, `two captures of the same state are pixel-identical (got ${noise} differing pixels)`);
  const diffOn = await canvasDiffCount(page, beforeOn, afterOn);

  // 2) The same drag with the snap OFF: the model drifts by the raw delta.
  await reopenMove();
  await setPointSnap(false);
  const hOff = await gizmoHandle(page, "x");
  if (!hOff) { assert(false, "gizmo handle visible with the point snap off"); return; }
  const beforeOff = await parkedShot(page);
  await dragFromTo(page, hOff.grab, [hOff.grab[0] + hOff.dir[0] * px, hOff.grab[1] + hOff.dir[1] * px]);
  const vecOff = await formVec(page, "vec");
  const afterOff = await parkedShot(page);
  const diffOff = await canvasDiffCount(page, beforeOff, afterOff);
  assert(Math.abs(vecOff[0]) > 0 && Math.abs(vecOff[0]) < tolerance,
    `the same drag without the snap is a real raw delta inside the tolerance (got ${vecOff[0]} mm, tolerance ${tolerance} mm)`);
  assert(Math.abs(vecOff[0] - vecOn[0]) > 1e-3,
    `the raw and snapped deltas differ — the form is not ignoring the drag (got ${vecOff[0]} vs ${vecOn[0]})`);
  assert(
    diffOff > diffOn * 4,
    `the snap held the model on the vertex — with it on the drag changed ${diffOn} pixels, with it off ${diffOff}`
  );

  // 3) The committed op: for one target, the snap reaches it.
  await reopenMove();
  await setPointSnap(true);
  const hApply = await gizmoHandle(page, "x");
  if (!hApply) { assert(false, "gizmo handle visible before Apply"); return; }
  await dragFromTo(page, hApply.grab, [hApply.grab[0] + hApply.dir[0] * px, hApply.grab[1] + hApply.dir[1] * px]);
  await page.click("#edits-params .compose-apply");
  await sleep(300);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").at(-1) ?? null);
  const op = sent?.ops?.at(-1);
  assert(op?.op === "translate", `Apply commits a translate (got ${JSON.stringify(op)})`);
  assert(
    Math.abs(op.vec[0] - vecOn[0]) < 1e-3,
    `the committed op carries the SNAPPED delta, the position the preview showed (got ${JSON.stringify(op.vec)} vs form ${vecOn[0]})`
  );
  assert(
    Math.abs(op.vec[0] - vecOff[0]) > 1e-3,
    `and not the raw delta from the same drag without snapping (raw ${vecOff[0]})`
  );
});

// ── Mesh Health panel ─────────────────────────────────────────────────────
//
// The kernel half (`checkMeshHealth`, promote, repair) is covered live by
// `mcp:smoke`. What had never been exercised in a real webview is the panel's
// own contract: eligibility, the request it posts (including the opt-in
// auto-decimate flag), how a report renders, the Promote/Repair gates (which
// are deliberate mirror images of each other) and the stale-reply guard.

async function openStl(page) {
  await populate(page);
  await post(page, { type: "loadUrl", url: "/examples/STL/cube.stl", format: "stl" });
  await sleep(700);
  await openAdvanced(page);
}

const healReport = (components) => ({ componentCount: components.length, components });
const healComp = (over) => ({
  index: 0, triangleCount: 12, freeEdgeCount: 0, nonManifoldEdgeCount: 0, degenerateFaceCount: 0,
  requiredTolerance: 1e-6, areaDeltaPct: 0, volumeDeltaPct: 0, ...over,
});
const lastSent = (page, type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t).at(-1) ?? null, type);

test("mesh health: a native STL shows the panel, Check posts a request, the report renders", async (page) => {
  await openStl(page);
  const shown = await page.evaluate(() => document.getElementById("mesh-health-panel")?.offsetParent !== null);
  assert(shown, "the Mesh Health section is genuinely rendered for a native STL source");
  const promote0 = await page.evaluate(() => document.getElementById("mesh-health-promote").disabled);
  const fit0 = await page.evaluate(() => document.getElementById("mesh-health-fit").disabled);
  const repair0 = await page.evaluate(() => document.getElementById("mesh-health-repair").disabled);
  assert(promote0 && fit0 && repair0, "Promote, Fit to CAD and Repair all start disabled — no report yet");

  await page.click("#mesh-health-check");
  const req = await lastSent(page, "meshHealRequest");
  assert(req !== null && typeof req.requestId === "string", "Check posts a meshHealRequest with a requestId");
  assert(req?.autoDecimate === false, "auto-decimate is off by default and rides the request as false");

  await post(page, { type: "meshHealResult", requestId: req.requestId, report: healReport([healComp({})]) });
  await sleep(150);
  const text = await page.evaluate(() => document.getElementById("mesh-health-body").textContent);
  assert(text.includes("Free edges") && text.includes("1e-6"), `the report row shows the free-edge count and the required tolerance (got ${JSON.stringify(text)})`);
  assert(!text.includes("Component 0"), "a single-component report is not titled as a numbered component");
  const gates = await page.evaluate(() => ({
    promote: document.getElementById("mesh-health-promote").disabled,
    fit: document.getElementById("mesh-health-fit").disabled,
    repair: document.getElementById("mesh-health-repair").disabled,
  }));
  assert(gates.promote === false, "a component that closed enables Promote to B-rep");
  assert(gates.fit === false, "…and Fit to CAD, which shares the closed gate");
  assert(gates.repair === true, "…and leaves Repair disabled — there is nothing to repair");
  await page.click("#mesh-health-fit");
  assert((await lastSent(page, "fitMeshToCadButtonClicked")) !== null, "Fit to CAD posts fitMeshToCadButtonClicked");

  // Merge facets: a session-only checkbox, off by default, whose state rides the promote message.
  const mergeBox = await page.evaluate(() => {
    const el = document.getElementById("mesh-health-merge");
    return { present: !!el, checked: el?.checked, visible: el?.offsetParent !== null };
  });
  assert(mergeBox.present && mergeBox.checked === false && mergeBox.visible, `Merge facets is a visible, unticked checkbox by default (got ${JSON.stringify(mergeBox)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#mesh-health-promote");
  assert((await lastSent(page, "promoteToBrepButtonClicked"))?.mergeFacets === false, "Promote posts mergeFacets:false while the box is unticked");
  await page.check("#mesh-health-merge");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#mesh-health-promote");
  assert((await lastSent(page, "promoteToBrepButtonClicked"))?.mergeFacets === true, "ticking Merge facets makes Promote post mergeFacets:true");
});

test("mesh health: Repair and Promote are mirror-image gates; stale replies and the decimate flag", async (page) => {
  await openStl(page);
  await page.check("#mesh-health-decimate");
  await page.click("#mesh-health-check");
  const req = await lastSent(page, "meshHealRequest");
  assert(req?.autoDecimate === true, "ticking Auto-decimate sets the flag on the request");

  // A component that never closed: Repair enabled, Promote disabled.
  const open = healComp({ freeEdgeCount: 3, requiredTolerance: null, areaDeltaPct: null, volumeDeltaPct: null });
  await post(page, {
    type: "meshHealResult", requestId: req.requestId,
    report: { ...healReport([open]), decimated: { fromTriangles: 99904, toTriangles: 1000, ratio: 0.01, method: "mmgs", hausd: 0.15, hausdFraction: 0.0043, volumeDeltaPct: -1.5 } },
  });
  await sleep(150);
  const gates = await page.evaluate(() => ({
    promote: document.getElementById("mesh-health-promote").disabled,
    fit: document.getElementById("mesh-health-fit").disabled,
    repair: document.getElementById("mesh-health-repair").disabled,
    text: document.getElementById("mesh-health-body").textContent,
  }));
  assert(gates.repair === false && gates.promote === true && gates.fit === true, "a component that did NOT close enables Repair and disables Promote and Fit");
  assert(gates.text.includes("did not close"), "the unclosed component says so rather than showing a tolerance");
  assert(gates.text.includes("99904") && gates.text.includes("auto-decimated") && gates.text.includes("mmgs") && gates.text.includes("-1.50%"), "a decimated report names the resampling, its bound and the volume change — never silent");

  // The two buttons post the parameter-free messages.
  await page.click("#mesh-health-repair");
  assert((await lastSent(page, "repairMeshButtonClicked")) !== null, "Repair posts repairMeshButtonClicked");

  // A reply carrying a superseded requestId must not repaint.
  const before = await page.evaluate(() => document.getElementById("mesh-health-body").textContent);
  await post(page, { type: "meshHealResult", requestId: "stale", report: healReport([healComp({ triangleCount: 777 })]) });
  await sleep(150);
  assert((await page.evaluate(() => document.getElementById("mesh-health-body").textContent)) === before, "a stale-requestId reply is ignored");

  // An error reply renders as an error message and disables both actions.
  await page.click("#mesh-health-check");
  const req2 = await lastSent(page, "meshHealRequest");
  await post(page, { type: "meshHealError", requestId: req2.requestId, message: "mesh too large" });
  await sleep(150);
  const err = await page.evaluate(() => ({
    cls: document.querySelector("#mesh-health-body .mesh-health-message")?.className ?? "",
    text: document.getElementById("mesh-health-body").textContent,
    promote: document.getElementById("mesh-health-promote").disabled,
    fit: document.getElementById("mesh-health-fit").disabled,
    repair: document.getElementById("mesh-health-repair").disabled,
  }));
  assert(err.cls.includes("error") && err.text.includes("mesh too large"), "an error reply is shown as an error message");
  assert(err.promote && err.fit && err.repair, "an error reply disables all three actions");
});

// ── Region fit panel ──────────────────────────────────────────────────────
//
// Pick seed arms a ONE-SHOT world-point capture; the click posts
// `fitRegionRequest`; the fit itself is host-computed (covered by `mcp:smoke`),
// so the reply is faked. What this pins is the interactive contract: the gating
// of the three "use this fit" buttons on which candidates exist, and that
// "Save plane"/"Add cylinder" land in the right model (planes sidecar vs op stack).

const planeCand = { kind: "plane", primitive: { kind: "plane", point: [1, 2, 3], normal: [0, 0, 1] }, residual: 1e-9, residualFrac: 1e-9 };
const cylCand = { kind: "cylinder", primitive: { kind: "cylinder", base: [0, 0, 0], axis: [0, 0, 1], radius: 4, height: 10 }, residual: 2e-2, residualFrac: 5e-3 };
const regionFit = (candidates, over = {}) => ({
  seedTriangle: 0, triangleCount: 2, capped: false, regionArea: 100, regionDiagonal: 14, freeEdgeCount: 0, nonManifoldEdgeCount: 0,
  candidates, simplest: candidates[0]?.kind ?? null, simplestRule: "residual < 1e-3", warnings: [], ...over,
});

test("region fit: Pick seed is one-shot, posts a world point, and the reply gates the three actions", async (page) => {
  await openStl(page);
  const shown = await page.evaluate(() => document.getElementById("region-fit-panel")?.offsetParent !== null);
  assert(shown, "the Region fit section is rendered for a native mesh source");
  const gates0 = await page.evaluate(() => ["save-plane", "add-cylinder", "add-sphere"].map((k) => document.getElementById(`region-fit-${k}`).disabled));
  assert(gates0.every(Boolean), "all three actions start disabled — there is no fit yet");

  await page.click("#region-fit-pick");
  assert(await page.evaluate(() => document.getElementById("region-fit-pick").disabled), "Pick seed disables itself while armed");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  const req = await lastSent(page, "fitRegionRequest");
  assert(req !== null && typeof req.requestId === "string", "the surface click posts a fitRegionRequest");
  assert(Array.isArray(req?.point) && req.point.length === 3 && req.point.every(Number.isFinite), `the request carries a finite world-space point (got ${JSON.stringify(req?.point)})`);
  assert(!(await page.evaluate(() => document.getElementById("region-fit-pick").disabled)), "Pick seed re-enables once the click is consumed");

  // One-shot: a second click on the model must NOT post a second request.
  await page.mouse.click(box.x + box.width / 2 + 5, box.y + box.height / 2 + 5);
  await sleep(250);
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "fitRegionRequest").length)) === 1, "the capture is one-shot — later clicks post nothing");

  // A plane + cylinder reply: plane and cylinder actions enable, sphere stays off.
  await post(page, { type: "fitRegionResult", requestId: req.requestId, fit: regionFit([planeCand, cylCand]) });
  await sleep(150);
  const gates = await page.evaluate(() => ({
    plane: document.getElementById("region-fit-save-plane").disabled,
    cyl: document.getElementById("region-fit-add-cylinder").disabled,
    sph: document.getElementById("region-fit-add-sphere").disabled,
    text: document.getElementById("region-fit-body").textContent,
  }));
  assert(gates.plane === false && gates.cyl === false && gates.sph === true, "actions enable exactly for the candidates that exist");
  assert(gates.text.includes("plane") && gates.text.includes("cylinder") && gates.text.includes("residual"), "candidates render with their residuals — facts, not a verdict");

  // A stale reply is ignored.
  await post(page, { type: "fitRegionResult", requestId: "stale", fit: regionFit([planeCand], { triangleCount: 999 }) });
  await sleep(150);
  assert(!(await page.evaluate(() => document.getElementById("region-fit-body").textContent)).includes("999"), "a stale-requestId reply is ignored");

  // Save plane → planes sidecar write; Add cylinder → op stack.
  await page.click("#region-fit-save-plane");
  await sleep(200);
  const planes = await lastSent(page, "planesChanged");
  const saved = planes?.planes?.at(-1);
  assert(saved && eq(saved.point, [1, 2, 3]) && eq(saved.normal, [0, 0, 1]), `Save plane persists the fitted plane (got ${JSON.stringify(saved)})`);
  assert(typeof saved?.derivedFrom === "string" && saved.derivedFrom.includes("mesh region fit"), "the saved plane records its provenance");

  await page.click("#region-fit-add-cylinder");
  await sleep(200);
  const op = (await lastSent(page, "editsChanged"))?.ops?.at(-1);
  assert(op?.op === "addCylinder" && op.radius === 4 && op.height === 10, `Add cylinder pushes an addCylinder op with the fitted size (got ${JSON.stringify(op)})`);
});

test("region fit: an error reply is shown and disables the actions; a B-rep source hides the section", async (page) => {
  await openStl(page);
  await page.click("#region-fit-pick");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  const req = await lastSent(page, "fitRegionRequest");
  await post(page, { type: "fitRegionError", requestId: req.requestId, message: "seed triangle is degenerate" });
  await sleep(150);
  const st = await page.evaluate(() => ({
    text: document.getElementById("region-fit-body").textContent,
    off: ["save-plane", "add-cylinder", "add-sphere"].every((k) => document.getElementById(`region-fit-${k}`).disabled),
  }));
  assert(st.text.includes("degenerate") && st.off, "the error is shown and every action is disabled");

  // Loading a B-rep supersedes the mesh: the section must go away again.
  await populate(page);
  await sleep(300);
  assert(!(await page.evaluate(() => document.getElementById("region-fit-panel")?.offsetParent !== null)), "a B-rep source hides the Region fit section");
});

// ── Macros panel ──────────────────────────────────────────────────────────
//
// The compile/run machinery is covered by `mcpTools.test.ts` and `mcp:smoke`
// (a saved macro run with an overridden parameter produces different geometry).
// What was never exercised is the panel: rows from a `macros` hydration, the
// per-parameter fields, what Run posts, the read-only rule for bundled starters,
// and that `macroApplyOps` lands on the SAME undoable op stack as hand edits.

const macroList = [
  { name: "bolt-circle", description: "A ring of holes", parameters: [{ name: "N", expr: "4" }, { name: "R", expr: "30" }] },
  { name: "spring", description: "Helical spring (bundled)", parameters: [{ name: "P", expr: "5" }], readOnly: true },
];

test("macros: rows, parameter fields, Run payload, and the bundled-starter read-only rule", async (page) => {
  await populate(page);
  await openAdvanced(page); // Macros live in the collapsed Advanced group
  await post(page, { type: "macros", macros: macroList });
  await sleep(150);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll("#macros-body .macro-item")].map((r) => ({
      name: r.querySelector(".macro-name")?.textContent,
      params: [...r.querySelectorAll(".macro-param-input")].map((i) => i.value),
      buttons: [...r.querySelectorAll(".macro-btn")].map((b) => b.textContent),
    }))
  );
  assert(eq(rows.map((r) => r.name), ["bolt-circle", "spring"]), `both macros are listed (got ${JSON.stringify(rows.map((r) => r.name))})`);
  assert(eq(rows[0].params, ["4", "30"]), "parameter fields are seeded with the saved defaults");
  assert(eq(rows[0].buttons, ["Run", "✕"]), "a caller-owned macro has Run and Delete");
  assert(eq(rows[1].buttons, ["Run"]), "a bundled starter has Run and NO Delete button at all");

  // Edit a parameter, then Run: the payload carries the EDITED value, as strings.
  await page.fill('#macros-body .macro-item:nth-child(1) .macro-param:nth-of-type(1) .macro-param-input', "8");
  await page.click("#macros-body .macro-item:nth-child(1) .macro-btn");
  const run = await lastSent(page, "macroRun");
  assert(run?.name === "bolt-circle", "Run names the macro");
  assert(run?.parameters?.N === "8" && run?.parameters?.R === "30", `the edited value rides along; untouched ones keep their default (got ${JSON.stringify(run?.parameters)})`);

  // An edited value survives a re-render of the list (a host refresh must not eat typing).
  await post(page, { type: "macros", macros: macroList });
  await sleep(150);
  const kept = await page.evaluate(() => document.querySelector("#macros-body .macro-item .macro-param-input")?.value);
  assert(kept === "8", `a typed parameter survives a list refresh (got ${kept})`);

  await page.click("#macros-body .macro-item:nth-child(1) .macro-btn:nth-of-type(2)");
  assert((await lastSent(page, "macroDelete"))?.name === "bolt-circle", "Delete posts macroDelete for that macro");
  await page.click("#macros-save");
  assert((await lastSent(page, "macroSaveCurrent")) !== null, "Save current posts macroSaveCurrent");
});

test("macros: macroApplyOps lands on the same undoable op stack as hand edits", async (page) => {
  await populate(page);
  // The hydrated fixture history is not an `editsChanged` post (hydration is silent), so count it from the fixture.
  const before = fixture("edits").ops.length;
  const ops = [
    { op: "addBox", center: [0, 0, 0], size: [1, 2, 3] },
    { op: "addBox", center: [10, 0, 0], size: [1, 2, 3] },
  ];
  await post(page, { type: "macroApplyOps", ops });
  await sleep(300);
  const after = (await lastSent(page, "editsChanged"))?.ops ?? [];
  assert(after.length === before + 2, `both macro ops are pushed onto the stack (had ${before}, now ${after.length})`);
  assert(after.at(-1)?.op === "addBox" && eq(after.at(-1).center, [10, 0, 0]), "in order, verbatim");

  await page.click("#edits-undo");
  await sleep(300);
  const undone = (await lastSent(page, "editsChanged"))?.ops ?? [];
  assert(undone.length === before + 1, `a macro's ops are undoable one by one (now ${undone.length})`);
});

// ── Mass Properties panel ─────────────────────────────────────────────────
//
// OCCT's `BRepGProp` numbers are covered live by `mcp:smoke`. The panel's own
// contract is what had no automated coverage: what Compute posts for each
// selection shape, the "exactly one entity" guard, that a B-rep never computes
// locally, and that a Units change re-renders the CACHED raw (mm) result
// without another host round trip (the `lastRawMassProperties` design).

const massReply = (over = {}) => ({
  volume: 25.4 ** 3, area: 6 * 25.4 ** 2, length: null, centerOfMass: [0, 0, 0],
  momentsOfInertia: { ixx: 1, iyy: 1, izz: 1, ixy: 0, ixz: 0, iyz: 0 }, ...over,
});
const massText = (page) => page.evaluate(() => document.getElementById("mass-body")?.textContent ?? "");

test("mass properties: Compute posts for the whole model; the reply renders; Units rescales without a request", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#mass-refresh");
  const req = await lastSent(page, "massPropertiesRequest");
  assert(req !== null && req.entityId === null, `Compute with nothing selected asks for the WHOLE model (got ${JSON.stringify(req)})`);

  await post(page, { type: "massPropertiesResult", requestId: req.requestId, properties: massReply() });
  await sleep(150);
  let text = await massText(page);
  assert(text.includes("Volume") && text.includes("mm"), `the reply renders with the default unit label (got ${JSON.stringify(text.slice(0, 80))})`);

  // A planar-face reply carries section properties: principals + angle rows render.
  await page.click("#mass-refresh");
  const reqS = await lastSent(page, "massPropertiesRequest");
  await post(page, {
    type: "massPropertiesResult", requestId: reqS.requestId,
    properties: massReply({
      volume: null, area: 1200,
      section: {
        areaMm2: 1200, centroid: [20, 15, 1], basisE1: [1, 0, 0], basisE2: [0, 1, 0], normal: [0, 0, 1],
        principalMinMm4: 90000, principalMaxMm4: 160000, principalAngleDeg: 90, torsionEstimateMm4: null,
      },
    }),
  });
  await sleep(150);
  text = await massText(page);
  assert(/Section Imin\/Imax \(mm⁴\)/.test(text) && text.includes("90000") && text.includes("160000"), `section principals render (got ${JSON.stringify(text.slice(0, 200))})`);
  assert(/Section principal angle°/.test(text) && text.includes("90"), `section angle renders (got ${JSON.stringify(text.slice(0, 200))})`);
  // Restore the volume reply as the cached result for the Units leg below.
  await page.click("#mass-refresh");
  const reqBack = await lastSent(page, "massPropertiesRequest");
  await post(page, { type: "massPropertiesResult", requestId: reqBack.requestId, properties: massReply() });
  await sleep(150);

  const requests0 = await sentCount(page, "massPropertiesRequest");
  await page.selectOption("#vc-unit", "in");
  await sleep(150);
  text = await massText(page);
  assert(/Volume \(in³\)/.test(text), "switching Units relabels the cached result in inches");
  assert(/\b1\b/.test(text.replace(/[^0-9. ]/g, " ")) || text.includes("1.000"), `25.4³ mm³ reads as 1 in³ (got ${JSON.stringify(text.slice(0, 120))})`);
  assert((await sentCount(page, "massPropertiesRequest")) === requests0, "a Units change re-renders locally — no new host request");

  // Stale replies and error replies.
  const shownBefore = await massText(page);
  await post(page, { type: "massPropertiesResult", requestId: "stale", properties: massReply({ volume: 3 * 25.4 ** 3 }) });
  await sleep(150);
  assert((await massText(page)) === shownBefore, "a stale-requestId reply does not repaint the panel");
  await page.click("#mass-refresh");
  const req2 = await lastSent(page, "massPropertiesRequest");
  await post(page, { type: "massPropertiesError", requestId: req2.requestId, message: "kernel unavailable" });
  await sleep(150);
  assert((await massText(page)).includes("kernel unavailable"), "an error reply is shown");
});

test("mass properties: more than one selected entity is refused locally with guidance", async (page) => {
  await populate(page);
  await openAdvanced(page);
  // Surf mode + the Planar filter selects several faces at once.
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.selectOption("#filter-pred", "planar");
  await page.click("#filter-replace");
  await sleep(200);
  await page.click("#select-menu");
  const before = await sentCount(page, "massPropertiesRequest");
  await page.click("#mass-refresh");
  await sleep(150);
  assert((await massText(page)).includes("exactly one"), `the guidance names the rule (got ${JSON.stringify((await massText(page)).slice(0, 100))})`);
  assert((await sentCount(page, "massPropertiesRequest")) === before, "no request is sent for a multi-entity selection");
});

test("mass properties: a mesh source computes locally and never posts a request", async (page) => {
  await openStl(page);
  await page.click("#mass-refresh");
  await sleep(300);
  assert((await sentCount(page, "massPropertiesRequest")) === 0, "a mesh source posts zero massPropertiesRequest messages");
  const text = await massText(page);
  assert(/Volume/.test(text) && /1,?000/.test(text), `the cube's volume is computed client-side (got ${JSON.stringify(text.slice(0, 120))})`);
});

test("mass properties: Show centre of mass in view draws a marker at the centroid and removes it again", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await page.click("#mass-refresh");
  const req = await lastSent(page, "massPropertiesRequest");
  await post(page, { type: "massPropertiesResult", requestId: req.requestId, properties: massReply() });
  await sleep(150);
  assert(await page.evaluate(() => !!document.getElementById("mass-show-com")), "a result with a centre of mass offers the Show-in-view box");
  const grab = async () => {
    await setPanelHidden(page, true);
    const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return shot;
  };
  const diff = (a, b) => page.evaluate(async ([x, y]) => {
    const px = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    };
    const [A, B] = [await px(x), await px(y)];
    let n = 0;
    for (let i = 0; i < A.length; i += 4)
      if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 30) n++;
    return n;
  }, [a, b]);
  const off = await grab();
  await page.click("#mass-show-com");
  await sleep(300);
  const on = await grab();
  const drawn = await diff(off, on);
  assert(drawn > 20, `ticking the box draws a marker (differing pixels ${drawn})`);
  await page.click("#mass-show-com");
  await sleep(300);
  const after = await grab();
  const left = await diff(off, after);
  assert(left < drawn / 4, `unticking removes it (before ${drawn}, after ${left})`);
});

test("zebra: the mode draws reflection stripes that follow the count and axis controls, persists only non-defaults, and restores shaded", async (page) => {
  await post(page, fixture("tutorial-bracket-done-geometry"));
  await post(page, { type: "viewState", view: null });
  await sleep(900);
  const grab = async () => {
    await setPanelHidden(page, true);
    const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return shot;
  };
  // Pixels that differ, and the number of near-black / bright model pixels
  // (stripes are a two-level pattern: lit colour vs the 0.12-darkened colour).
  const stats = (a, b) => page.evaluate(async ([x, y]) => {
    const px = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    };
    const [A, B] = [await px(x), await px(y)];
    let diff = 0, dark = 0, light = 0;
    for (let i = 0; i < A.length; i += 4) {
      if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 30) diff++;
      const l = (B[i] + B[i + 1] + B[i + 2]) / 3;
      if (l < 25) dark++; else if (l > 110) light++;
    }
    return { diff, dark, light };
  }, [a, b]);
  const shaded = await grab();
  assert(await page.evaluate(() => document.getElementById("vc-zebra-group").hidden), "the stripe controls are hidden outside zebra mode");
  await page.click('.display-mode-btn[data-mode="zebra"]');
  await sleep(400);
  assert(await page.evaluate(() => { const g = document.getElementById("vc-zebra-group"); return g.hidden; }) === false, "zebra mode reveals the stripe controls");
  const zebra = await grab();
  const s1 = await stats(shaded, zebra);
  assert(s1.diff > 5000, `zebra mode repaints the model (differing pixels ${s1.diff})`);
  assert(s1.light > 5000 && s1.dark > 5000, `the image is a two-level stripe pattern (light ${s1.light}, dark ${s1.dark})`);
  // Count control: a different stripe count must change the pattern.
  await page.evaluate(() => { const r = document.getElementById("vc-zebra-count"); r.value = "20"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(300);
  const dense = await grab();
  assert((await stats(zebra, dense)).diff > 3000, "changing the stripe count changes the stripes");
  // Axis control.
  await page.evaluate(() => { const r = document.getElementById("vc-zebra-axis"); r.value = "x"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(300);
  const alongX = await grab();
  assert((await stats(dense, alongX)).diff > 3000, "changing the stripe axis changes the stripes");
  // Persistence: non-default settings ride viewChanged; defaults leave the field out.
  await sleep(900);
  const views = await sentOf(page, "viewChanged");
  const last = views[views.length - 1].view;
  assert(last.displayMode === "zebra" && last.zebra && last.zebra.count === 20 && last.zebra.axis === "x", `viewChanged carries the zebra settings (${JSON.stringify(last.zebra)})`);
  await page.evaluate(() => {
    const r = document.getElementById("vc-zebra-count"); r.value = "8"; r.dispatchEvent(new Event("input", { bubbles: true }));
    const a = document.getElementById("vc-zebra-axis"); a.value = "y"; a.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await sleep(900);
  const views2 = await sentOf(page, "viewChanged");
  assert(views2[views2.length - 1].view.zebra === undefined, "default settings are omitted from the saved view");
  // Back to shaded restores the original image and hides the controls again.
  await page.click('.display-mode-btn[data-mode="shaded"]');
  await sleep(400);
  const back = await grab();
  assert((await stats(shaded, back)).diff < 200, "returning to Shaded restores the original pixels");
  assert(await page.evaluate(() => document.getElementById("vc-zebra-group").hidden), "the stripe controls hide again");
});

test("zebra: stripes run unbroken across a tangent seam and jump across a crease", async (page) => {
  const R = 10, N = 12, deg = Math.PI / 180;
  const b64 = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
  // A strip along Z whose cross-section is the polyline `pts` (x, y), one
  // face per consecutive run; winding gives the outward normal (sin φ, -cos φ).
  const strip = (pts) => {
    const pos = [], idx = [];
    pts.forEach(([x, y], i) => { pos.push(x, y, 0, x, y, 20); });
    for (let i = 0; i < pts.length - 1; i++) {
      const a = 2 * i, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    return { positions: b64(new Float32Array(pos)), indices: b64(new Uint32Array(idx)) };
  };
  const arcPts = (a0, a1) => Array.from({ length: N + 1 }, (_, i) => {
    const phi = a0 + ((a1 - a0) * i) / N;
    return [R * Math.sin(phi), -R * Math.cos(phi)];
  });
  const linePts = (phi, from, to) => [[from * Math.cos(phi), from * Math.sin(phi)], [to * Math.cos(phi), to * Math.sin(phi)]];
  const load = async (faces, count) => {
    await post(page, { type: "geometry", meshes: faces.map((f, k) => ({ ...strip(f), groupId: "solid-0", faceId: `face-${k}` })), edges: [], points: [] });
    await post(page, { type: "viewState", view: { viewDirection: [0, -1, 0], cameraUp: [0, 0, 1], orthographic: true, displayMode: "zebra", clip: null, zebra: { count, axis: "x" } } });
    await sleep(700);
    await setPanelHidden(page, true);
    const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
    await setPanelHidden(page, false);
    return shot;
  };
  // One luminance row through the model middle: model span + values.
  const row = (b64png) => page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d");
    g.drawImage(bmp, 0, 0);
    const y = Math.round(bmp.height * 0.45);
    const d = g.getImageData(0, y, bmp.width, 1).data;
    const lum = []; for (let i = 0; i < bmp.width; i++) lum.push((d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3);
    return lum;
  }, b64png);
  const span = (lum) => {
    const bg = lum[40]; // empty scene background, left of the model
    const on = lum.map((v, i) => [v, i]).filter(([v, i]) => i > 60 && Math.abs(v - bg) > 6).map(([, i]) => i);
    return [on[0], on[on.length - 1]];
  };
  // Smooth: two faces of ONE cylinder arc split at φ = 0, where the stripe
  // function is neutral, so the seam sits inside a stripe. Equal widths put the
  // seam on the model's centre column.
  const stepAtSeam = (lum) => {
    const [l, r] = span(lum);
    const c = Math.round((l + r) / 2);
    return { c, left: lum[c - 4], right: lum[c + 4], w: r - l };
  };
  const smooth = stepAtSeam(await row(await load([arcPts(-40 * deg, 0), arcPts(0, 40 * deg)], 6)));
  assert(smooth.w > 150, `the smooth strip renders (width ${smooth.w}px)`);
  assert(Math.abs(smooth.left - smooth.right) <= 3, `stripes continue across the tangent seam (left ${smooth.left}, right ${smooth.right})`);
  // Crease: two planar faces (normals -10° and +50°) meeting at x = 0, equal
  // projected widths. Same seam column, but the reflection jumps there.
  const w = 10;
  const crease = stepAtSeam(await row(await load([linePts(-10 * deg, -w / Math.cos(10 * deg), 0), linePts(50 * deg, 0, w / Math.cos(50 * deg))], 5)));
  assert(crease.w > 150, `the creased strip renders (width ${crease.w}px)`);
  assert(Math.abs(crease.left - crease.right) >= 15, `stripes break across the sharp crease (left ${crease.left}, right ${crease.right})`);
});

// ── Browser (unified view over the existing models) ────────────────────────

const openBrowser = (page) => page.evaluate(() => { if (document.getElementById("browser-panel").hidden) document.getElementById("browser-toggle").click(); });
const browserGroups = (page) => page.evaluate(() => [...document.querySelectorAll("#browser-body .browser-group")].map((g) => g.dataset.group));
const browserRowIds = (page) => page.evaluate(() => [...document.querySelectorAll("#browser-body .browser-row")].map((r) => r.dataset.id));

test("browser: the section starts hidden and takes no layout until View ▸ Browser turns it on", async (page) => {
  await populate(page);
  assert(await page.evaluate(() => document.getElementById("browser-panel").offsetParent === null), "hidden by default (not rendered)");
  assert(await page.evaluate(() => document.getElementById("browser-toggle").getAttribute("aria-checked")) === "false", "the menu item is unchecked");
  await openBrowser(page);
  assert(await page.evaluate(() => document.getElementById("browser-panel").offsetParent !== null), "the menu item shows it");
  assert(await page.evaluate(() => document.getElementById("browser-toggle").getAttribute("aria-checked")) === "true", "and checks the item");
});

test("browser: eight groups render from the existing models, and Expand/Collapse All and the filter work", async (page) => {
  await populate(page);
  await openBrowser(page);
  assert(await page.evaluate(() => document.getElementById("browser-panel").hidden) === false, "the View menu item opens the Browser");
  await sleep(900);
  const opened = (await sentOf(page, "viewChanged")).at(-1);
  assert(opened?.view?.browserOpen === true, `opening the Browser persists browserOpen (got ${JSON.stringify(opened?.view?.browserOpen)})`);
  await post(page, {
    type: "layers",
    nextId: 2,
    layers: [
      { id: "layer-0", name: "Default", color: "#b8b8b8", visible: true, locked: false, volumes: [], surfaces: [], lines: [], points: [] },
      { id: "layer-1", name: "Dims", color: "#ff0000", visible: false, locked: false, volumes: [], surfaces: ["face-1"], lines: [], points: [] },
    ],
  });
  await sleep(300);
  assert((await browserRowIds(page)).every((id) => id.startsWith("body:")), "only Bodies is open by default");
  await page.click("#browser-expand-all");
  assert(eq(await browserGroups(page), ["document", "views", "origin", "bodies", "sketches", "features", "parts", "layers"]), "all eight groups render");
  const ids = await browserRowIds(page);
  assert(ids.includes("body:solid-0"), `Bodies lists the tree's solid (got ${JSON.stringify(ids)})`);
  assert(ids.includes("layer:layer-1") && ids.includes("origin:grid"), "Layers and the Origin grid row render");
  const dimsEye = await page.evaluate(() => document.querySelector('[data-id="layer:layer-1"] .tree-eye')?.classList.contains("hidden-off"));
  assert(dimsEye === true, "a hidden layer shows a closed eye");
  // Collapse All hides every group's rows; Expand All restores them.
  await page.click("#browser-collapse-all");
  assert((await browserRowIds(page)).length === 0, "Collapse All hides every row");
  await page.click("#browser-expand-all");
  assert((await browserRowIds(page)).length === ids.length, "Expand All restores them");
  // Filter keeps only matching rows (and expands groups so matches show).
  await page.click("#browser-search");
  await page.fill("#browser-filter", "dims");
  await sleep(150);
  assert(eq(await browserRowIds(page), ["layer:layer-1"]), `the filter keeps only the matching row (got ${JSON.stringify(await browserRowIds(page))})`);
  assert(await page.evaluate(() => document.getElementById("browser-filter").offsetParent !== null), "the filter field is rendered visible");
});

test("browser: hiding a body from the Browser hides it in the viewport and the Components tree reflects it", async (page) => {
  await populate(page);
  await openBrowser(page);
  const treeLeafHidden = () => page.evaluate(() => {
    const eyes = [...document.querySelectorAll("#tree-body .tree-eye")];
    const leaf = eyes.find((e) => /component/i.test(e.getAttribute("title") ?? ""));
    return leaf ? leaf.classList.contains("hidden-off") : null;
  });
  assert((await treeLeafHidden()) === false, "the Components leaf starts visible");
  await page.click('[data-id="body:solid-0"] .tree-eye');
  await sleep(250);
  assert((await treeLeafHidden()) === true, "the Components tree's leaf eye closes");
  const picked = await pickCentreIntoNewPart(page);
  assert(picked !== null && picked.length === 0, `the body is gone from the viewport (got ${JSON.stringify(picked)})`);
  assert(await page.evaluate(() => document.querySelector('[data-id="body:solid-0"] .tree-eye').classList.contains("hidden-off")), "the Browser row shows the closed eye too");
  // And the other direction: the Components eye drives the Browser row.
  await page.evaluate(() => [...document.querySelectorAll("#tree-body .tree-eye")].find((e) => /component/i.test(e.getAttribute("title") ?? ""))?.click());
  await sleep(250);
  assert(await page.evaluate(() => !document.querySelector('[data-id="body:solid-0"] .tree-eye').classList.contains("hidden-off")), "showing it from the tree reopens the Browser eye");
});

test("browser: a layer eye posts layersChanged like the Layers panel, and a feature eye suppresses the op", async (page) => {
  await populate(page);
  await openBrowser(page);
  await post(page, {
    type: "layers",
    nextId: 1,
    layers: [{ id: "layer-0", name: "Default", color: "#b8b8b8", visible: true, locked: false, volumes: [], surfaces: [], lines: [], points: [] }],
  });
  await sleep(250);
  await page.click("#browser-expand-all");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click('[data-id="layer:layer-0"] .tree-eye');
  await sleep(250);
  const sent = await sentOf(page, "layersChanged");
  assert(sent.length === 1 && sent[0].layers[0].visible === false, `the Browser eye hides the layer through the model (got ${JSON.stringify(sent.map((m) => m.layers[0]?.visible))})`);
  assert((await browserRowIds(page)).includes("op:0"), "the fixture's history rows appear under Features");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click('[data-id="op:0"] .tree-eye');
  await sleep(300);
  const edits = await sentOf(page, "editsChanged");
  assert(edits.length >= 1 && edits.at(-1).ops[0].suppressed === true, "the feature eye suppresses the op through EditsModel");
});

test("browser: restoring a named view from the Browser lands on the same camera as View ▾", async (page) => {
  await populate(page);
  await openBrowser(page);
  const bm = (name, d) => ({ name, viewDirection: d, cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null });
  await postBookmarks(page, [bm("A", [0, 0, 1]), bm("B", [1, 0, 0])]);
  await page.evaluate(() => document.getElementById("browser-expand-all").click());
  const lastView = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1)?.view ?? null);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#view-menu");
  await page.click("#bookmark-list .bookmark-row .bookmark-name");
  await sleep(800);
  const viaMenu = await lastView();
  await page.keyboard.press("Escape");
  // Move away, then restore the same bookmark through the Browser.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#view-menu");
  await page.locator("#bookmark-list .bookmark-row .bookmark-name").nth(1).click();
  await sleep(800);
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window.__sent.length = 0));
  // A scripted click: with the FE Mesh panel open the 900px sidebar is already
  // squeezed to zero height above it, so Playwright's visibility wait would hang.
  await page.evaluate(() => document.querySelector('[data-id="view:0"] .tree-row').click());
  await sleep(800);
  const viaBrowser = await lastView();
  assert(viaMenu !== null && viaBrowser !== null, "both restores persist a view");
  const near = (a, b) => a.every((c, i) => Math.abs(c - b[i]) < 1e-6);
  assert(near(viaMenu.viewDirection, viaBrowser.viewDirection) && near(viaMenu.cameraUp, viaBrowser.cameraUp), `same camera (menu ${JSON.stringify(viaMenu.viewDirection)}, browser ${JSON.stringify(viaBrowser.viewDirection)})`);
});

test("browser: Document shows tessellationQuality from viewerDefaults", async (page) => {
  await populate(page);
  await post(page, {
    type: "viewerDefaults",
    background: "#1e1e1e",
    meshSizePreset: "medium",
    showGridAndAxes: true,
    upAxis: "y",
    singleKeyCommands: false,
    navigationPreset: "default",
    ribbon: true,
    tessellationQuality: "fine",
  });
  await openBrowser(page);
  await page.click("#browser-expand-all");
  const row = await page.evaluate(() => {
    const el = document.querySelector('[data-id="doc:tessellation"]');
    if (!el) return null;
    return {
      label: el.querySelector(".tree-label")?.textContent ?? null,
      detail: el.querySelector(".tree-badge")?.textContent ?? null,
    };
  });
  assert(row?.label === "Tessellation" && row?.detail === "fine", `Document shows tessellationQuality from viewerDefaults (got ${JSON.stringify(row)})`);
});

test("browser: Origin splits grid, X/Y/Z axes, origin planes and construction planes with individual eyes", async (page) => {
  await populate(page);
  await post(page, {
    type: "planes",
    planes: [{ id: "plane-0", name: "Mid", point: [0, 0, 0], normal: [0, 0, 1] }],
  });
  await openBrowser(page);
  await page.click("#browser-expand-all");
  const ids = await browserRowIds(page);
  for (const expected of ["origin:grid", "origin:axis-x", "origin:axis-y", "origin:axis-z", "origin:plane-xy", "origin:plane-xz", "origin:plane-yz", "plane:plane-0"]) {
    assert(ids.includes(expected), `Origin lists ${expected}`);
  }
  // Compares two viewport shots and counts the pixels that differ. Counting
  // non-background pixels cannot see an overlay drawn over pixels that are
  // already covered: the origin XY plane and the construction plane both lie on
  // z = 0, so toggling one of them can leave the count unchanged while the image
  // changes.
  const snap = async () => (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const changedPixels = (a, b) =>
    page.evaluate(
      ([aB64, bB64]) =>
        new Promise((resolve, reject) => {
          const load = (b64) =>
            new Promise((res, rej) => {
              const img = new Image();
              img.onerror = () => rej(new Error("decode failed"));
              img.onload = () => res(img);
              img.src = `data:image/png;base64,${b64}`;
            });
          Promise.all([load(aB64), load(bB64)]).then(([ia, ib]) => {
            if (ia.width !== ib.width || ia.height !== ib.height) return reject(new Error("shot sizes differ"));
            const c = document.createElement("canvas");
            c.width = ia.width;
            c.height = ia.height;
            const ctx = c.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(ia, 0, 0);
            const da = ctx.getImageData(0, 0, c.width, c.height).data;
            ctx.clearRect(0, 0, c.width, c.height);
            ctx.drawImage(ib, 0, 0);
            const db = ctx.getImageData(0, 0, c.width, c.height).data;
            let count = 0;
            for (let i = 0; i < da.length; i += 4) {
              if (Math.abs(da[i] - db[i]) >= 4 || Math.abs(da[i + 1] - db[i + 1]) >= 4 || Math.abs(da[i + 2] - db[i + 2]) >= 4) count++;
            }
            resolve(count);
          }, reject);
        }),
      [a, b]
    );
  // Hide the body so only Origin helpers contribute to the viewport pixels.
  await page.click('[data-id="body:solid-0"] .tree-eye');
  await sleep(200);
  // Toggling Grid does not hide X axis, and keeps #grid in sync.
  await page.click('[data-id="origin:grid"] .tree-eye');
  await sleep(150);
  const gridState = await page.evaluate(() => ({
    gridEyeOff: document.querySelector('[data-id="origin:grid"] .tree-eye')?.classList.contains("hidden-off") ?? null,
    axisXEyeOff: document.querySelector('[data-id="origin:axis-x"] .tree-eye')?.classList.contains("hidden-off") ?? null,
    menuChecked: document.getElementById("grid")?.getAttribute("aria-checked") ?? null,
  }));
  assert(gridState.gridEyeOff === true && gridState.axisXEyeOff === false && gridState.menuChecked === "false", `toggling Grid leaves axes visible and updates #grid (got ${JSON.stringify(gridState)})`);

  // Toggling X axis alone leaves Y/Z on and changes the canvas.
  const withAxes = await snap();
  await page.click('[data-id="origin:axis-x"] .tree-eye');
  await sleep(150);
  const withoutX = await snap();
  const axisYOff = await page.evaluate(() => document.querySelector('[data-id="origin:axis-y"] .tree-eye')?.classList.contains("hidden-off"));
  const xChanged = await changedPixels(withAxes, withoutX);
  assert(axisYOff === false && xChanged > 0, `hiding X axis leaves Y axis on and changes canvas (${xChanged} px changed)`);

  // Origin plane XY starts hidden; showing it draws the quad.
  const xyStartOff = await page.evaluate(() => document.querySelector('[data-id="origin:plane-xy"] .tree-eye')?.classList.contains("hidden-off"));
  assert(xyStartOff === true, "XY origin plane starts hidden");
  const beforeXy = await snap();
  await page.click('[data-id="origin:plane-xy"] .tree-eye');
  await sleep(150);
  const afterXy = await snap();
  const xyChanged = await changedPixels(beforeXy, afterXy);
  assert(xyChanged > 0, `showing XY plane renders it in the viewport (${xyChanged} px changed)`);

  // Construction plane eye hides its quad without posting planesChanged.
  await page.evaluate(() => (window.__sent.length = 0));
  const beforePlane = await snap();
  await page.click('[data-id="plane:plane-0"] .tree-eye');
  await sleep(150);
  const afterPlane = await snap();
  const planeChanged = await changedPixels(beforePlane, afterPlane);
  const planeOff = await page.evaluate(() => document.querySelector('[data-id="plane:plane-0"] .tree-eye')?.classList.contains("hidden-off"));
  const planesWrites = await sentOf(page, "planesChanged");
  assert(planeOff === true && planeChanged > 0 && planesWrites.length === 0, `hiding construction plane changes the viewport with no sidecar write (${planeChanged} px changed, writes ${planesWrites.length})`);
});

test("browser: Sketches shows per-op sketch rows, dims guide geometry and toggles visibility", async (page) => {
  await populate(page);
  const geom = fixture("geometry");
  const firstFace = geom.meshes[0]?.faceId ?? "face-0";
  const firstEdge = geom.edges[0]?.edgeId ?? "edge-0";
  const secondEdge = geom.edges[1]?.edgeId ?? firstEdge;
  await post(page, {
    type: "edits",
    ops: [
      { op: "addCircleProfile", center: [0, 0, 0], normal: [0, 0, 1], radius: 5 },
      { op: "addLine", start: [0, 0, 0], end: [5, 0, 0], guide: true },
    ],
    variables: [],
    bakedThrough: 0,
  });
  await post(page, {
    ...geom,
    guideIds: [secondEdge],
    sketchEntities: [
      { op: 0, faceIds: [firstFace], edgeIds: [firstEdge] },
      { op: 1, faceIds: [], edgeIds: [secondEdge] },
    ],
  });
  await sleep(300);
  await openBrowser(page);
  await page.click("#browser-expand-all");
  const rows = await page.evaluate(() => {
    const r0 = document.querySelector('[data-id="sketch:op:0"]');
    const r1 = document.querySelector('[data-id="sketch:op:1"]');
    return {
      has0: !!r0,
      has1: !!r1,
      muted0: r0?.classList.contains("browser-muted") ?? null,
      muted1: r1?.classList.contains("browser-muted") ?? null,
      label1: r1?.querySelector(".tree-label")?.textContent ?? null,
      detail0: r0?.querySelector(".tree-badge")?.textContent ?? null,
      detail1: r1?.querySelector(".tree-badge")?.textContent ?? null,
    };
  });
  assert(rows.has0 && rows.has1, `individual sketch rows render (got ${JSON.stringify(rows)})`);
  assert(rows.muted0 === false && rows.muted1 === true && rows.label1?.includes("(guide)"), `guide sketch row is dimmed and labelled (got ${JSON.stringify(rows)})`);
  assert(rows.detail0 === "1 f" && rows.detail1 === "1 e", `sketch rows report face and edge counts (got ${JSON.stringify(rows)})`);

  await page.click('[data-id="sketch:op:0"] .tree-eye');
  await sleep(150);
  const eye0Off = await page.evaluate(() => document.querySelector('[data-id="sketch:op:0"] .tree-eye')?.classList.contains("hidden-off"));
  assert(eye0Off === true, "toggling a sketch op eye closes it");
});

// ── Pin + tolerance fields (measurement annotations) ──────────────────────
//
// The tolerance maths is unit-tested (`toleranceBand.test.ts`) and the
// sidecar parse/round trip too. The interactive contract was not: the inline
// nom/+/− fields exist only while a measurement is pinnable, a band needs
// Nominal AND +, a half-filled band must SAY so rather than silently pin
// without one, and an out-of-band row is flagged from frozen facts.

async function completeDistanceMeasurement(page) {
  await page.click("#measure-menu");
  await page.click("#measure-toggle");
  await page.click("#measure-menu"); // close via the trigger (see pickCentreIntoNewPart)
  await sleep(150);
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2 - 40, box.y + box.height / 2);
  await sleep(200);
  await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10);
  await sleep(300);
}

const lastAnnotation = (page) => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "annotationsChanged").at(-1)?.annotations?.at(-1) ?? null);

test("pin: the tolerance fields exist only while pinnable; a band pins with its frozen measurement", async (page) => {
  await populate(page);
  const hidden0 = await page.evaluate(() => ({
    group: document.getElementById("measure-tol-group").offsetParent === null,
    pin: document.getElementById("measure-pin-btn").offsetParent === null,
  }));
  assert(hidden0.group && hidden0.pin, "before any measurement, Pin and the tolerance fields are not rendered");

  await completeDistanceMeasurement(page);
  const shown = await page.evaluate(() => ({
    group: document.getElementById("measure-tol-group").offsetParent !== null,
    pin: document.getElementById("measure-pin-btn").offsetParent !== null,
    readout: document.getElementById("measure-readout").textContent,
  }));
  assert(shown.pin && shown.group, `a completed measurement reveals Pin and the nom/+/− fields (readout ${JSON.stringify(shown.readout)})`);

  await page.fill("#measure-tol-nominal", "10");
  await page.fill("#measure-tol-plus", "0.05");
  await page.click("#measure-pin-btn");
  await sleep(300);
  const ann = await lastAnnotation(page);
  assert(ann !== null && ann.tool === "distance", `Pin persists a distance annotation (got ${JSON.stringify(ann?.tool)})`);
  assert(ann?.tolerance?.nominal === 10 && ann.tolerance.plus === 0.05, "the band carries Nominal and +");
  assert(ann?.tolerance?.minus === 0.05, "− defaults to + (symmetric ±)");
  assert(Number.isFinite(ann?.tolerance?.measured), "the RAW numeric measurement is frozen into the band (never re-parsed from text)");
  const row = await page.evaluate(() => document.getElementById("annotations-list")?.textContent ?? "");
  assert(row.includes("[10 ±0.05]"), `the Saved row shows the decorated label (got ${JSON.stringify(row)})`);
});

test("pin: Nominal without + pins WITHOUT a band and says so; Clear removes the fields again", async (page) => {
  await populate(page);
  await completeDistanceMeasurement(page);
  await page.fill("#measure-tol-nominal", "10");
  await page.click("#measure-pin-btn");
  await sleep(300);
  const ann = await lastAnnotation(page);
  assert(ann !== null && ann.tolerance === undefined, "an incomplete band is not persisted");
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(status.includes("without a tolerance band"), `the status line says the band was dropped (got ${JSON.stringify(status)})`);

  await page.click("#measure-menu");
  await page.click("#measure-clear");
  await page.click("#measure-menu");
  await sleep(150);
  const gone = await page.evaluate(() => document.getElementById("measure-tol-group").offsetParent === null && document.getElementById("measure-pin-btn").offsetParent === null);
  assert(gone, "Clear hides Pin and the tolerance fields again");
});

test("pin: a saved annotation outside its band is flagged from the frozen facts", async (page) => {
  await populate(page);
  const mk = (id, measured) => ({
    id, tool: "distance", text: `${measured} mm`, anchorPoint: [0, 0, 0], linePoints: [[0, 0, 0], [measured, 0, 0]],
    volumes: [], surfaces: ["face-0"], lines: [], points: [], tolerance: { nominal: 10, plus: 0.05, minus: 0.05, measured },
  });
  await post(page, { type: "annotations", annotations: [mk("ann-in", 10.02), mk("ann-out", 12)] });
  await sleep(250);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll("#annotations-list .annotation-row-text")].map((e) => ({ text: e.textContent, out: e.classList.contains("annotation-out-of-tolerance") }))
  );
  assert(rows.length === 2, `both annotations are listed (got ${rows.length})`);
  assert(rows[0].out === false && !rows[0].text.includes("outside"), "an in-band annotation is not flagged");
  assert(rows[1].out === true && rows[1].text.includes("outside tolerance"), "an out-of-band annotation is flagged and says so");
});

// ── Colour by field (meshio++ imports) ────────────────────────────────────
//
// Values come from `readMeshioFieldValues` (live-WASM verified in `mcp:smoke`);
// the picker's contract is webview-only: non-scalar arrays are disabled UP
// FRONT with the reason, a pick posts `colorFieldRequest`, the reply draws an
// overlay + legend, and a FAILED pick must clear the overlay and legend rather
// than leave the previous field's colours under a "None" dropdown.

const tetStl = [
  "solid tet",
  "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0", "endloop", "endfacet",
  "facet normal 0 -1 0", "outer loop", "vertex 0 0 0", "vertex 0 0 1", "vertex 1 0 0", "endloop", "endfacet",
  "facet normal -1 0 0", "outer loop", "vertex 0 0 0", "vertex 0 1 0", "vertex 0 0 1", "endloop", "endfacet",
  "facet normal 0.577 0.577 0.577", "outer loop", "vertex 1 0 0", "vertex 0 0 1", "vertex 0 1 0", "endloop", "endfacet",
  "endsolid tet",
].join("\n");

const fieldMeta = {
  regions: [], fieldDataNames: [], pointDataNames: ["Temperature", "Grad"], cellDataNames: ["cell_tags"],
  arrays: [
    { name: "Temperature", location: "point", numComponents: 1, min: 1, max: 5, numNan: 0, consistent: true },
    { name: "Grad", location: "point", numComponents: 3, min: 0, max: 1, numNan: 0, consistent: true },
    { name: "cell_tags", location: "cell", numComponents: 1, min: -2, max: -1, numNan: 0, consistent: true },
  ],
};

async function loadFieldMesh(page) {
  await populate(page);
  await post(page, { type: "loadMeshBytes", sourceFormat: "vtu", dataBase64: Buffer.from(tetStl, "utf8").toString("base64"), meshioMetadata: fieldMeta });
  await sleep(800);
  await openDockMore(page);
}

test("colour by field: non-scalar arrays are disabled up front; a pick posts a request and the reply draws a legend", async (page) => {
  await loadFieldMesh(page);
  const opts = await page.evaluate(() =>
    [...document.querySelectorAll("#vc-colorfield-select option")].map((o) => ({ value: o.value, disabled: o.disabled, text: o.textContent }))
  );
  assert(eq(opts.map((o) => o.value), ["", "point:Temperature", "point:Grad", "cell:cell_tags"]), `the picker lists None plus every declared array (got ${JSON.stringify(opts.map((o) => o.value))})`);
  const grad = opts.find((o) => o.value === "point:Grad");
  assert(grad.disabled && grad.text.includes("3 components"), "a 3-component array is disabled with its width in the label — not offered and failed after the click");
  assert(opts.filter((o) => o.disabled).length === 1, "only the non-scalar array is disabled");

  const before = await frameSignature(page);
  await page.selectOption("#vc-colorfield-select", "point:Temperature");
  const req = await lastSent(page, "colorFieldRequest");
  assert(req?.field === "Temperature" && req?.kind === "point", `the pick posts the field name and kind (got ${JSON.stringify(req)})`);

  const values = Buffer.from(new Float32Array([1, 2, 3, 1, 4, 5, 2, 3, 4, 5, 1, 2]).buffer).toString("base64");
  await post(page, { type: "colorFieldResult", requestId: "stale", values, min: 1, max: 5 });
  await sleep(150);
  assert(await page.evaluate(() => document.getElementById("vc-colorfield-legend").hidden), "a stale-requestId reply draws nothing");

  await post(page, { type: "colorFieldResult", requestId: req.requestId, values, min: 1, max: 5 });
  await sleep(400);
  const legend = await page.evaluate(() => ({
    hidden: document.getElementById("vc-colorfield-legend").hidden,
    min: document.getElementById("vc-colorfield-min").textContent,
    max: document.getElementById("vc-colorfield-max").textContent,
  }));
  assert(!legend.hidden && legend.min === "1" && legend.max === "5", `the legend shows the field's range (got ${JSON.stringify(legend)})`);
  assert((await frameSignature(page)).hash !== before.hash, "the model is recoloured by the overlay");
});

test("colour by field: setColorField picks like the picker does, and answers with the choices", async (page) => {
  await loadFieldMesh(page);
  await post(page, { type: "setColorField", requestId: "a", field: "Temperature" });
  const picked = await lastSent(page, "colorFieldSelection");
  assert(picked?.ok === true && picked.kind === "point", `a known field is picked (got ${JSON.stringify(picked)})`);
  assert((await lastSent(page, "colorFieldRequest"))?.field === "Temperature", "its values are asked for");
  await post(page, { type: "setColorField", requestId: "b", field: "Grad" });
  const refused = await lastSent(page, "colorFieldSelection");
  assert(refused?.ok === false && eq(refused.available.map((a) => a.field), ["Temperature", "cell_tags"]), `a vector array is refused with the choices (got ${JSON.stringify(refused)})`);
  await post(page, { type: "setColorField", requestId: "c", field: "" });
  const value = await page.evaluate(() => document.querySelector("#vc-colorfield-select").value);
  assert(value === "" && (await lastSent(page, "colorFieldSelection"))?.ok === true, "an empty field clears the colouring");
});

test("colour by field: a failed pick clears the overlay and legend, not just the dropdown", async (page) => {
  await loadFieldMesh(page);
  const base = await frameSignature(page);
  await page.selectOption("#vc-colorfield-select", "point:Temperature");
  const req1 = await lastSent(page, "colorFieldRequest");
  const values = Buffer.from(new Float32Array([1, 2, 3, 1, 4, 5, 2, 3, 4, 5, 1, 2]).buffer).toString("base64");
  await post(page, { type: "colorFieldResult", requestId: req1.requestId, values, min: 1, max: 5 });
  await sleep(400);
  const coloured = await frameSignature(page);
  assert(coloured.hash !== base.hash, "precondition: the first field is on screen");

  await page.selectOption("#vc-colorfield-select", "cell:cell_tags");
  const req2 = await lastSent(page, "colorFieldRequest");
  await post(page, { type: "colorFieldError", requestId: req2.requestId, message: "no finite values" });
  await sleep(400);
  const st = await page.evaluate(() => ({
    sel: document.getElementById("vc-colorfield-select").value,
    legendHidden: document.getElementById("vc-colorfield-legend").hidden,
  }));
  assert(st.sel === "" && st.legendHidden, "the dropdown snaps back to None AND the legend is hidden");
  assert((await frameSignature(page)).hash === base.hash, "the PREVIOUS field's colours are gone — the render matches the uncoloured model");
});

// ── Linked cameras ────────────────────────────────────────────────────────
//
// The host relay is covered nowhere (it needs two live tabs), but the webview
// half carries the documented hazard: `frameFromDirection`/`setOrthographic`
// end in `controls.update()` → "change" → `viewChanged` → host relay →
// `linkedCamera` → … an infinite ping-pong unless applying a linked camera is
// suppressed. A control (a real local orbit DOES post `viewChanged`) keeps the
// "posted nothing" assertion from being vacuous.

test("linked cameras: the toggle posts setCamerasLinked; applying a relayed camera moves the view WITHOUT echoing viewChanged", async (page) => {
  await populate(page);
  await page.click("#view-menu");
  await page.click("#link-cameras");
  await page.click("#view-menu");
  const sent = await lastSent(page, "setCamerasLinked");
  assert(sent?.enabled === true, "ticking Link cameras posts setCamerasLinked{enabled:true}");

  // The host's authoritative answer drives the tick.
  await post(page, { type: "camerasLinked", enabled: false });
  await sleep(150);
  assert((await page.getAttribute("#link-cameras", "aria-checked")) === "false", "camerasLinked{enabled:false} un-ticks the menu row (last host write wins)");

  // A relayed camera: re-aims the view, switches projection, and must stay silent.
  // (Done BEFORE any local orbit: a prior drag leaves OrbitControls damping residual that
  // would legitimately fire "change" later and muddy what is being asserted.)
  const v0 = await sentCount(page, "viewChanged");
  const before = await frameSignature(page);
  await post(page, { type: "linkedCamera", camera: { viewDirection: [0, 0, 1], cameraUp: [0, 1, 0], orthographic: true } });
  await sleep(1500); // longer than the 500 ms view-save debounce, several frames for damping to settle
  const after = await frameSignature(page);
  assert(after.hash !== before.hash, "the relayed camera visibly changed the view");
  assert((await sentCount(page, "viewChanged")) === v0, "applying a relayed camera posts NO viewChanged — no relay ping-pong");

  // Control: a real local orbit DOES post viewChanged (after the 500 ms debounce) —
  // otherwise the silence above could simply mean viewChanged never fires in this harness.
  const box = await viewportBox(page);
  await dragFromTo(page, [box.x + box.width / 2 - 60, box.y + box.height / 2 + 80], [box.x + box.width / 2 + 20, box.y + box.height / 2 + 60]);
  // Damping keeps firing "change" (re-arming the debounce) until the orbit settles, so wait for the post rather than for a fixed time.
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "viewChanged").length > n, v0, { timeout: 8000 }).catch(() => {});
  const v1 = await sentCount(page, "viewChanged");
  assert(v1 > v0, `control: a local orbit posts viewChanged (${v0} → ${v1})`);
});

// ── Runner ────────────────────────────────────────────────────────────────

// ── Clip plane and the stencil clip cap ───────────────────────────────────
//
// `clipCap.ts` had NO test of any kind and a documented SILENT failure mode:
// get the stencil state wrong and the model simply renders uncapped, with no
// error anywhere. These cases close that, and they gate the arbitrary-normal
// work (the "arbitrary clip planes" feature) — everything below `Viewer.setClippingPlane` was
// "already plane-generic", but that was an inference from reading the code.
//
// The lever is `main.ts`'s `case "viewState"`, which re-applies a posted view
// state after hydration straight into `clippingControls.applyState`. That
// drives the whole sidecar-shape → UI → `planeForClip` → `setClippingPlane`
// path with NO test-only production surface.
//
// TWO non-obvious things, both established empirically here rather than
// assumed, because each produced a confidently wrong result first:
//
//  1. **The camera must sit on the CLIPPED-AWAY side to see the cut.** A
//     three.js clipping plane keeps the half its normal points INTO, so
//     viewing along `+normal` shows the outside of the surviving half with
//     the cut facing away — no cap is visible and everything looks broken.
//     Every case below therefore views along `-normal`. Verified against a
//     standalone three.js scene: flipping the plane's normal is exactly what
//     turns "no cap" into "cap".
//  2. **The cap is LIT** (`MeshStandardMaterial`), so it never renders as the
//     raw `--cad-face` value, and its shade changes with orientation. Colour
//     matching is therefore by HUE, not by proximity to a fixed RGB.

const CLIP_SETTLE = 1600;

/** A `ViewState` with clipping configured. Orthographic throughout: it removes
 *  perspective-dependent cross-section area from every measurement. */
const clipView = (clip, viewDirection, cameraUp = [0, 1, 0]) => ({
  type: "viewState",
  view: { viewDirection, cameraUp, orthographic: true, displayMode: "shaded", clip },
});

/** Turns the grid off so a measurement is of the model, not the helper. */
async function hideGrid(page) {
  await page.click("#view-menu");
  await page.click("#grid");
  await page.keyboard.press("Escape");
  await sleep(300);
}

/**
 * Hides the view-controls panel for the duration of a pixel comparison.
 *
 * **Required for any exact comparison, and the reason is a real trap:**
 * Playwright's element screenshot captures the VIEWPORT REGION the element
 * occupies, so an absolutely-positioned sibling painted over `#app` — which
 * `#view-controls` is — lands in the shot. Deriving a clip plane reveals the
 * `N` segment, and that button alone accounted for a reproducible 816-pixel
 * difference that looked exactly like a rendering discrepancy.
 */
const setPanelHidden = (page, hidden) =>
  page.evaluate((h) => {
    // Everything painted over `#app` that carries live, pointer- or reply-driven
    // content: the dock (which also holds the cursor readout), the selection pill,
    // and the measurement readout line.
    for (const id of ["view-controls", "inspector-card", "measure-readout-row"]) {
      const el = document.getElementById(id);
      if (el) el.style.display = h ? "none" : "";
    }
  }, hidden);

/**
 * A full-frame signature: an FNV-1a hash over every RGB byte, plus the
 * non-background pixel count.
 *
 * `dominantColors` is too weak to support a pixel-IDENTITY claim — two
 * genuinely different renders can share a top-N histogram. Decoded in-page
 * via createImageBitmap, the same path `dominantColors` uses (a direct WebGL
 * readback returns all-black without `preserveDrawingBuffer`).
 */
async function frameSignature(page) {
  const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    let hash = 0x811c9dc5;
    let nonBg = 0;
    for (let i = 0; i < data.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        hash ^= data[i + k];
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      const bg =
        Math.abs(data[i] - 0x1e) < 6 && Math.abs(data[i + 1] - 0x1e) < 6 && Math.abs(data[i + 2] - 0x1e) < 6;
      if (!bg) nonBg++;
    }
    return { hash, nonBg };
  }, shot);
}

/**
 * The fraction of the viewport that is magenta-HUED.
 *
 * Hue rather than a fixed RGB because the cap is lit: with `--cad-face` set to
 * `#ff00ff` it renders around `(219,31,219)` head-on and `(173,17,173)` at a
 * shallower angle. The predicate (`r` and `b` both high, `g` far below both)
 * accepts every such shade and — checked against this fixture's actual
 * histogram — rejects all of its Part swatches (`195,106,50`, `52,93,171`,
 * `14,99,156`), the background, and every grey.
 */
async function magentaFraction(page) {
  const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    let hits = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 60 && b > 60 && g < 0.5 * Math.min(r, b)) hits++;
    }
    return hits / (c.width * c.height);
  }, shot);
}

/**
 * Floor for "a real cap is present", as a fraction of the viewport.
 *
 * Calibrated against the ACTUAL measured cross-sections rather than guessed:
 * the tilted cut covers ~0.04 and the axis-aligned one ~0.016 of a 1000x800
 * viewport (~9,700 px) — both inspected visually as solid, correctly-shaped
 * cross-sections. 0.008 (~4,800 px) sits well below either and far above any
 * stray antialiasing, and every case also checks the value against its own
 * clipping-off control, so the floor alone is never what carries an assertion.
 */
const CAP_FLOOR = 0.008;

/**
 * P2's OWN, tighter floor for the tilted case — deliberately separate from
 * `CAP_FLOOR`, because a real bug injection showed the shared floor isn't
 * enough here. Breaking `repositionClipCap`'s reorientation (so the cap stays
 * at its default identity orientation, facing +Z, instead of the tilted
 * normal) produced a visibly WRONG, misaligned cap — but its magenta area
 * (0.0126) still cleared `CAP_FLOOR` (0.008), because a misoriented flat cap
 * still has plausible area, just the wrong shape/position. Measured the
 * CORRECT cap across a full offset sweep (-0.4..0.4): 0.024-0.038, comfortably
 * above the broken 0.0126. P3's axis-z case doesn't need this: an identity
 * quaternion IS the correct orientation for a +Z normal, so a broken
 * `repositionClipCap` wouldn't even manifest as a defect there.
 */
const TILTED_CAP_FLOOR = 0.02;

/** Tags the cap by making `--cad-face` magenta. Sound because every visible
 *  face in this fixture is Part-assigned (established by the palette case
 *  above), so `--cad-face` reaches the cap and nothing else. */
async function tagCapColour(page) {
  await page.evaluate(() => document.body.style.setProperty("--cad-face", "#ff00ff"));
  await setTheme(page, "vscode-dark"); // re-stamp -> palette re-read -> cap rebuilt
}

/**
 * P0 — determinism control. MUST come before P1.
 *
 * Without it a passing P1 proves nothing (the comparison could be vacuous)
 * and a failing P1 is unattributable — a genuine widened-path bug looks
 * exactly like SwiftShader nondeterminism or an unsettled camera. Posting a
 * view state re-frames the camera, and at short settle times the captured
 * frame is genuinely path-dependent (measured: 16k differing pixels at 600ms,
 * 0 at 1600ms), which is why CLIP_SETTLE is as generous as it is.
 */
test("clip P0: the same posted view state renders identically twice", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);

  const dir = [-1, -0.8, -1];
  await post(page, clipView({ axis: "x", offsetFrac: 0.2 }, dir));
  await sleep(CLIP_SETTLE);
  const a = await frameSignature(page);
  await post(page, clipView({ axis: "y", offsetFrac: -0.4 }, dir)); // force a real change between
  await sleep(CLIP_SETTLE);
  await post(page, clipView({ axis: "x", offsetFrac: 0.2 }, dir));
  await sleep(CLIP_SETTLE);
  const b = await frameSignature(page);

  assert(a.nonBg > 0, `the clipped render is not blank (${a.nonBg} model px)`);
  assert(
    a.hash === b.hash,
    `rendering returns to an identical frame, so P1 can assert exact identity (${a.hash} vs ${b.hash})`
  );
  await setPanelHidden(page, false);
});

/**
 * P1 — behaviour preservation, EXACT.
 *
 * An explicit `[1,0,0]` normal must render pixel-identically to the `"x"`
 * preset. Exact rather than tolerant is justified: the generalized offset
 * formula reduces bit-for-bit to the original for a unit axis normal, pinned
 * independently by `clipping.test.ts`'s `toBe` assertion on the plane
 * constant.
 *
 * Division of labour worth keeping straight: `clipping.test.ts` pins the
 * ABSOLUTE position of the axis planes; this pins that the custom-normal
 * branch AGREES with them. Neither alone is sufficient.
 */
test("clip P1: an explicit axis normal renders identically to the axis preset", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);

  const cases = [
    ["x", [1, 0, 0], [-1, -0.8, -1]],
    ["z", [0, 0, 1], [0, 0, -1]],
  ];
  for (const [axis, normal, dir] of cases) {
    await post(page, clipView({ axis, offsetFrac: 0.2 }, dir));
    await sleep(CLIP_SETTLE);
    const preset = await frameSignature(page);
    await post(page, clipView({ axis, offsetFrac: 0.2, normal }, dir));
    await sleep(CLIP_SETTLE);
    const explicit = await frameSignature(page);

    assert(
      preset.hash === explicit.hash,
      `an explicit [${normal}] normal is pixel-identical to the "${axis}" preset (${preset.hash} vs ${explicit.hash})`
    );
  }
  await setPanelHidden(page, false);
});

/**
 * P2 — a tilted normal genuinely CAPS. The crux of the whole feature.
 */
test("clip P2: a tilted clip normal produces a real stencil cap", async (page) => {
  await populate(page);
  await hideGrid(page);
  await tagCapColour(page);

  const k = 0.5773502691896258;
  const normal = [k, k, k];
  const facing = [-k, -k, -k]; // on the clipped-away side, looking AT the cut

  // Control: with clipping off there must be no cap colour at all. Without
  // this the case would pass if --cad-face leaked onto any ordinary face.
  await post(page, clipView(null, facing));
  await sleep(CLIP_SETTLE);
  const off = await magentaFraction(page);
  assert(off < 0.002, `no cap-coloured pixels while clipping is off (got ${off.toFixed(4)})`);

  await post(page, clipView({ axis: "x", offsetFrac: 0, normal }, facing));
  await sleep(CLIP_SETTLE);
  const on = await magentaFraction(page);

  // A BAND, not a floor. A floor alone would pass for `stencilFunc: Always`,
  // where the cap paints over the entire viewport (measured at ~0.42 when the
  // stencil test is disabled, so 0.5 genuinely separates the two).
  assert(on > TILTED_CAP_FLOOR, `a tilted clip is capped, not see-through/misoriented (got ${on.toFixed(4)})`);
  assert(on > off * 5, `the cap appears because of the clip, not the colour tag (${on.toFixed(4)} vs ${off.toFixed(4)})`);
  assert(on < 0.35, `the cap is bounded by the solid, not painted everywhere (got ${on.toFixed(4)})`);

  // Edge-on: the cap plane is now parallel to the view direction, so it
  // projects to a thin line. This is the ONLY assertion that catches a broken
  // `repositionClipCap` quaternion — the one function in clipCap.ts the
  // arbitrary-normal work actually depends on. A cap left facing +Z would
  // still show a large, plausible blob head-on.
  await post(page, clipView({ axis: "x", offsetFrac: 0, normal }, [1, -1, 0]));
  await sleep(CLIP_SETTLE);
  const edge = await magentaFraction(page);
  assert(
    edge < on / 5,
    `the cap is oriented to its plane — edge-on it nearly vanishes (${edge.toFixed(4)} vs ${on.toFixed(4)})`
  );

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
});

/**
 * P3 — the PRE-EXISTING axis-aligned cap, which this codebase has never had a
 * regression test for. Also disambiguates a P2 failure: P3 green + P2 red
 * means the new arbitrary-normal path is at fault; both red means the cap is
 * broken generally.
 */
test("clip P3: an axis-aligned clip is capped too", async (page) => {
  await populate(page);
  await hideGrid(page);
  await tagCapColour(page);

  const facing = [0, 0, -1]; // +Z normal keeps the +Z half; view it from -Z
  await post(page, clipView(null, facing));
  await sleep(CLIP_SETTLE);
  const off = await magentaFraction(page);

  await post(page, clipView({ axis: "z", offsetFrac: 0 }, facing));
  await sleep(CLIP_SETTLE);
  const on = await magentaFraction(page);

  assert(off < 0.002, `no cap colour before clipping (got ${off.toFixed(4)})`);
  assert(on > CAP_FLOOR, `the axis-aligned clip is capped (got ${on.toFixed(4)})`);
  assert(on > off * 5, `the cap appears because of the clip, not the colour tag (${on.toFixed(4)} vs ${off.toFixed(4)})`);
  assert(on < 0.35, `the axis cap is bounded by the solid (got ${on.toFixed(4)})`);

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
});

/**
 * R1 — headless snapshots' section + display mode (roadmap "Section plane and
 * display presets for render_snapshot"). `renderViewRequest` is what
 * `renderService.ts` posts per view; its `clip` and `displayMode` must reach the
 * SAME handles the interactive viewer uses, so the cap and the mode are the
 * real ones rather than a second implementation. Driven with the genuine
 * message and answered by the genuine `renderViewResult`, not a faked reply.
 */
test("render snapshot R1: renderViewRequest applies a section clip and a display mode", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);
  await tagCapColour(page);

  const facing = [0, 0, -1]; // +Z normal keeps the +Z half; look from -Z at the cut
  await post(page, clipView(null, facing)); // orthographic, framed, no clip
  await sleep(CLIP_SETTLE);

  const renderView = async (id, extra) => {
    await post(page, { type: "renderViewRequest", requestId: id, direction: facing, up: [0, 1, 0], label: id, ...extra });
    const reply = await page.waitForFunction(
      (rid) => window.__sent?.find((m) => m.requestId === rid && (m.type === "renderViewResult" || m.type === "renderViewError")) ?? null,
      id,
      { timeout: 10000 }
    );
    const msg = await reply.jsonValue();
    assert(msg.type === "renderViewResult", `${id}: the view renders (got ${msg.type}${msg.message ? `: ${msg.message}` : ""})`);
    await sleep(CLIP_SETTLE);
  };

  await renderView("r1-plain", {});
  const off = await magentaFraction(page);

  await renderView("r1-clip", { clip: { axis: "z", offsetFrac: 0 } });
  const on = await magentaFraction(page);
  assert(off < 0.002, `no cap colour without a clip (got ${off.toFixed(4)})`);
  assert(on > CAP_FLOOR, `a clip carried by renderViewRequest is capped (got ${on.toFixed(4)})`);
  assert(on > off * 5, `the cap comes from the clip, not the colour tag (${on.toFixed(4)} vs ${off.toFixed(4)})`);

  // Display mode: shaded (explicit) differs from xray, and the Display group's
  // own button reflects it — proof it went through applyDisplayMode.
  await renderView("r1-shaded", { displayMode: "shaded" });
  const shaded = await frameSignature(page);
  await renderView("r1-xray", { displayMode: "xray" });
  const xray = await frameSignature(page);
  assert(xray.hash !== shaded.hash, "x-ray renders differently from shaded");
  const active = await page.evaluate(() => document.querySelector(".display-mode-btn.active")?.dataset.mode);
  assert(active === "xray", `the Display group reflects the requested mode (got ${active})`);

  // Heatmap overlays: draft and thickness render distinct colour overlays on renderViewRequest.
  await renderView("r1-draft-heatmap", { displayMode: "shaded", heatmap: "draft" });
  const draftHeat = await frameSignature(page);
  assert(draftHeat.hash !== shaded.hash, "heatmap: draft renders differently from shaded");
  await renderView("r1-thickness-heatmap", { displayMode: "shaded", heatmap: "thickness" });
  const thickHeat = await frameSignature(page);
  assert(thickHeat.hash !== shaded.hash, "heatmap: thickness renders differently from shaded");

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
  await setPanelHidden(page, false);
});

/**
 * Geometry display mode (roadmap "GiD-style geometry structure view"): the
 * sixth Display button renders the B-rep skeleton (near-transparent faces,
 * opaque edge overlay, enlarged points, solid shells) and shows its legend.
 * Asserts RENDERED visibility (offsetParent), a frame that differs from
 * shaded, and that switching back restores the shaded frame exactly.
 */
test("display mode Geometry: legend shows, frame differs from shaded, shaded restores", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);
  const legendShown = () => page.evaluate(() => document.getElementById("geometry-legend")?.offsetParent !== null);
  const click = async (mode) => {
    await page.evaluate((m) => document.querySelector(`.display-mode-btn[data-mode="${m}"]`)?.click(), mode);
    await sleep(CLIP_SETTLE);
  };
  await click("shaded");
  const shaded = await frameSignature(page);
  assert(!(await legendShown()), "the legend is not rendered in shaded mode");
  await click("geometry");
  const geom = await frameSignature(page);
  assert(await legendShown(), "the legend is rendered in Geometry mode");
  assert(geom.hash !== shaded.hash, "Geometry renders differently from shaded");
  const active = await page.evaluate(() => document.querySelector(".display-mode-btn.active")?.dataset.mode);
  assert(active === "geometry", `the Geometry button is active (got ${active})`);
  await click("shaded");
  const back = await frameSignature(page);
  assert(back.hash === shaded.hash, "switching back to shaded restores the shaded frame");
  assert(!(await legendShown()), "the legend is hidden again after leaving Geometry");
  await setPanelHidden(page, false);
});

/**
 * P4 — the widened persisted shape survives the webview round trip.
 *
 * `getState()`'s widened output is otherwise untested anywhere: the sidecar
 * parser is covered by vitest, but nothing checks that the webview actually
 * GATHERS a custom normal back out for saving.
 */
test("clip P4: a custom normal round-trips back out through viewChanged", async (page) => {
  await populate(page);
  const k = 0.5773502691896258;

  await page.evaluate(() => (window.__sent.length = 0));
  await post(page, clipView({ axis: "x", offsetFrac: -0.25, normal: [k, k, k] }, [-k, -k, -k]));
  await sleep(900); // past VIEW_SAVE_DEBOUNCE_MS (500)

  const saved = await page.evaluate(() => {
    const msgs = (window.__sent || []).filter((m) => m.type === "viewChanged");
    return msgs.length ? msgs[msgs.length - 1].view : null;
  });

  assert(saved !== null, "the webview posted a viewChanged after the clip was applied");
  const n = saved?.clip?.normal;
  assert(Array.isArray(n) && n.length === 3, `the saved clip carries a normal (got ${JSON.stringify(n)})`);
  if (Array.isArray(n)) {
    const len = Math.hypot(n[0], n[1], n[2]);
    assert(Math.abs(len - 1) < 1e-6, `the saved normal is unit length (got ${len.toFixed(6)})`);
    // `axis` is written BESIDE the normal so an OLDER build reading this
    // sidecar restores a sensible neighbouring clip instead of none at all.
    assert(saved.clip.axis === "x", `the dominant axis is stored beside it (got ${saved.clip.axis})`);
  }
});

/**
 * P5 — the derive buttons' gating. Deliberately NOT a click-three-of-64-point-
 * sprites test: positional clicks on sprites would be fragile, and an
 * intermittently-red suite is worse than no test. The 3-point maths is covered
 * exhaustively in `clipping.test.ts`; only the gate is a DOM concern.
 */
test("clip P5: the derive buttons gate on the selection", async (page) => {
  await populate(page);

  const state = () =>
    page.evaluate(() => ({
      face: document.getElementById("clip-from-face")?.disabled,
      pts: document.getElementById("clip-from-points")?.disabled,
      customHidden: document.getElementById("clip-custom")?.hidden,
    }));

  const initial = await state();
  assert(initial.face === true, "Clip ▸ Face is disabled with nothing selected");
  assert(initial.pts === true, "Clip ▸ 3 Pts is disabled with nothing selected");
  assert(initial.customHidden === true, "the custom-normal segment is hidden until one is derived");

  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.keyboard.press("Escape");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);

  const afterPick = await state();
  assert(afterPick.face === false, "Clip ▸ Face enables once exactly one face is selected");
  assert(afterPick.pts === true, "Clip ▸ 3 Pts stays disabled for a face selection");
});

/**
 * P6 — Clip ▸ Face end to end, driven by a SYNTHETIC reply.
 *
 * Reuses the established shape: click, read the real request off
 * `window.__sent` so the reply carries a genuine request id, then post the
 * reply. Covers the non-planar branch too — the one most likely to be written
 * wrong, and it must leave clipping untouched rather than applying a garbage
 * plane.
 */
test("clip P6: Clip ▸ Face applies a plane, and refuses a non-planar face", async (page) => {
  await populate(page);

  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.keyboard.press("Escape");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);

  const facts = (over) => ({
    entityId: "face-7",
    kind: "face",
    bbox: null,
    center: [0, 0, 0],
    area: 1,
    length: null,
    normal: null,
    planeOrigin: null,
    surfaceType: "plane",
    curveType: null,
    ...over,
  });
  const clickAndReply = async (over) => {
    await page.evaluate(() => (window.__sent.length = 0));
    await openDockMore(page);
    await page.click("#clip-from-face");
    await sleep(250);
    const requestId = await page.evaluate(() => {
      const r = window.__sent.filter((m) => m.type === "entityFactsRequest");
      return r.length ? r[r.length - 1].requestId : null;
    });
    if (typeof requestId !== "string") return null;
    await post(page, { type: "entityFactsResult", requestId, facts: facts(over) });
    await sleep(900);
    return requestId;
  };

  // Non-planar first: a cylindrical face reports normal/planeOrigin as null.
  const id1 = await clickAndReply({ surfaceType: "cylinder" });
  assert(typeof id1 === "string", "clicking Face issues its own entityFactsRequest");
  const afterNonPlanar = await page.evaluate(() => ({
    hidden: document.getElementById("clip-custom")?.hidden,
    toggle: document.getElementById("clip-toggle")?.textContent,
  }));
  assert(afterNonPlanar.hidden === true, "a non-planar face derives no custom normal");
  assert(
    afterNonPlanar.toggle === "Off",
    "a non-planar face leaves clipping off rather than applying a garbage plane"
  );

  // Now a planar reply, with the face's genuine OUTWARD normal.
  await clickAndReply({ normal: [0, 1, 0], planeOrigin: [0, 1000, 0] });
  const applied = await page.evaluate(() => {
    const msgs = (window.__sent || []).filter((m) => m.type === "viewChanged");
    return {
      hidden: document.getElementById("clip-custom")?.hidden,
      toggle: document.getElementById("clip-toggle")?.textContent,
      clip: msgs.length ? msgs[msgs.length - 1].view.clip : null,
    };
  });
  assert(applied.hidden === false, "a planar face reveals the custom-normal segment");
  assert(applied.toggle === "On", "deriving a plane turns clipping on, so the click visibly does something");
  assert(applied.clip?.axis === "y", `the derived plane stores its dominant axis (got ${applied.clip?.axis})`);
  // The invariant that stops the model vanishing: an outward normal at the
  // model's extreme must come back oriented so the plane keeps the bulk.
  assert(
    typeof applied.clip?.offsetFrac === "number" && applied.clip.offsetFrac <= 0,
    `the derived plane keeps at least half the model (offsetFrac ${applied.clip?.offsetFrac})`
  );
  assert(
    Array.isArray(applied.clip?.normal) && applied.clip.normal[1] < 0,
    `a normal pointing off the top of the model is flipped inward (got ${JSON.stringify(applied.clip?.normal)})`
  );
});

/**
 * V1 — hiding via the Components tree removes the cap; restoring brings it back.
 *
 * The discriminating assertion is the HIDE step: before the visibility hook,
 * no visibility mutation rebuilt the cap, so the stale cross-section stayed
 * painted (`hidden` measured the same as `on`). `traverseVisible` vs a plain
 * `traverse` + `obj.visible` check is covered structurally (a hidden ancestor
 * prunes its whole subtree); what this pins is the missing rebuild.
 */
test("clip V1: hiding every tree group removes the cap, restoring brings it back", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);
  await tagCapColour(page);

  const facing = [0, 0, -1]; // +Z normal keeps the +Z half; view it from -Z
  await post(page, clipView({ axis: "z", offsetFrac: 0 }, facing));
  await sleep(CLIP_SETTLE);
  const on = await magentaFraction(page);
  const onSig = await frameSignature(page);
  assert(on > CAP_FLOOR, `the clip is capped before hiding (got ${on.toFixed(4)})`);

  const toggled = await page.evaluate(() => {
    const eyes = document.querySelectorAll("#tree-body [data-visible-toggle], #tree-body .tree-eye");
    eyes.forEach((e) => e.click());
    return eyes.length;
  });
  assert(toggled > 0, `the tree exposes visibility toggles (found ${toggled})`);
  await sleep(600); // queued cap rebuild (microtask) + a scheduled frame
  const hidden = await magentaFraction(page);
  const hiddenSig = await frameSignature(page);
  assert(hidden < 0.002, `no cap-coloured pixels once everything is hidden (got ${hidden.toFixed(4)})`);
  assert(hiddenSig.hash !== onSig.hash, "hiding rebuilds the cap instead of leaving it stale");

  await page.evaluate(() => {
    document.querySelectorAll("#tree-body [data-visible-toggle], #tree-body .tree-eye").forEach((e) => e.click());
  });
  await sleep(600);
  const restored = await magentaFraction(page);
  const restoredSig = await frameSignature(page);
  assert(restored > CAP_FLOOR, `the cap returns once visibility is restored (got ${restored.toFixed(4)})`);
  assert(restoredSig.hash === onSig.hash, "restoring rebuilds the identical cap, not an approximation");

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
  await setPanelHidden(page, false);
});

/**
 * V2 — hiding via the Parts panel also rebuilds the cap (face-level hide, as
 * distinct from V1's group-level hide). Asserts a strict decrease rather than
 * an exact zero: the fixture's three Parts may not cover every face, so
 * unassigned faces can legitimately keep a small cap.
 */
test("clip V2: hiding Parts shrinks the cap instead of leaving it stale", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);
  await tagCapColour(page);

  const facing = [0, 0, -1];
  await post(page, clipView({ axis: "z", offsetFrac: 0 }, facing));
  await sleep(CLIP_SETTLE);
  const on = await magentaFraction(page);
  const onSig = await frameSignature(page);
  assert(on > CAP_FLOOR, `the clip is capped before hiding (got ${on.toFixed(4)})`);

  const toggled = await page.evaluate(() => {
    const eyes = document.querySelectorAll("#parts-body .part-eye");
    eyes.forEach((e) => e.click());
    return eyes.length;
  });
  assert(toggled > 0, `the Parts panel exposes eye toggles (found ${toggled})`);
  await sleep(600);
  const hidden = await magentaFraction(page);
  const hiddenSig = await frameSignature(page);
  assert(hidden < on, `hiding Parts shrinks the cap (got ${hidden.toFixed(4)} vs ${on.toFixed(4)})`);
  assert(hiddenSig.hash !== onSig.hash, "hiding Parts rebuilds the cap instead of leaving it stale");

  await page.evaluate(() => {
    document.querySelectorAll("#parts-body .part-eye").forEach((e) => e.click());
  });
  await sleep(600);
  const restoredSig = await frameSignature(page);
  assert(restoredSig.hash === onSig.hash, "restoring Parts rebuilds the identical cap");

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
  await setPanelHidden(page, false);
});

/**
 * V3 — the FE-mesh overlay toggle keeps a cap in every state (no regression
 * from moving the overlay rebuild into `refreshModelFacesVisibility`).
 * Overlay shown: the cap comes from the overlay boundary. Overlay hidden
 * again: the cap comes back from the model faces.
 */
test("clip V3: the overlay toggle preserves the cap in both states", async (page) => {
  await populate(page);
  await hideGrid(page);
  await setPanelHidden(page, true);
  await tagCapColour(page);

  const facing = [0, 0, -1];
  await post(page, clipView({ axis: "z", offsetFrac: 0 }, facing));
  await sleep(CLIP_SETTLE);
  const onModel = await magentaFraction(page);
  assert(onModel > CAP_FLOOR, `the model clip is capped (got ${onModel.toFixed(4)})`);

  await postMeshingResult(page);
  await sleep(700);
  const onOverlay = await magentaFraction(page);
  assert(onOverlay > CAP_FLOOR, `the overlay clip is capped too (got ${onOverlay.toFixed(4)})`);

  await page.click("#meshing-toggle"); // hide the overlay in place; model faces return
  await sleep(600);
  const restored = await magentaFraction(page);
  assert(restored > CAP_FLOOR, `the model cap returns after the overlay is hidden (got ${restored.toFixed(4)})`);

  await page.evaluate(() => document.body.style.removeProperty("--cad-face"));
  await setPanelHidden(page, false);
});


test("planes P1: a stored plane renders, and Use applies it as the clip", async (page) => {
  await populate(page);

  // Hydrate the panel exactly as the host does on `ready` — a silent load that
  // must NOT echo back as a planesChanged write.
  await page.evaluate(() => (window.__sent.length = 0));
  await post(page, {
    type: "planes",
    planes: [
      { id: "plane-0", name: "Datum A", point: [0, 1000, 0], normal: [0, 1, 0], derivedFrom: "face-7" },
    ],
  });
  await sleep(300);

  const rendered = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#planes-list .plane-row"));
    return {
      count: rows.length,
      name: rows[0]?.querySelector(".plane-row-name")?.textContent ?? null,
      title: rows[0]?.querySelector(".plane-row-name")?.getAttribute("title") ?? null,
      echoed: window.__sent.filter((m) => m.type === "planesChanged").length,
    };
  });
  assert(rendered.count === 1, `the stored plane renders one row (got ${rendered.count})`);
  assert(rendered.name === "Datum A", `the row shows the plane's name (got ${rendered.name})`);
  assert(
    typeof rendered.title === "string" && rendered.title.includes("from face-7"),
    `the row's tooltip carries its provenance (got ${rendered.title})`
  );
  // The load/echo contract: hydrating from disk must not post a write back.
  assert(rendered.echoed === 0, `load() does not echo back as a write (saw ${rendered.echoed} planesChanged)`);

  // "Use" must drive the SAME path the Face button does, so a saved plane and
  // a derived clip cannot diverge — assert the applied clip, not just a click.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("#planes-list .plane-row button"));
    btns.find((b) => b.textContent === "Use")?.click();
  });
  await sleep(900);

  const applied = await page.evaluate(() => {
    const msgs = (window.__sent || []).filter((m) => m.type === "viewChanged");
    return {
      toggle: document.getElementById("clip-toggle")?.textContent,
      clip: msgs.length ? msgs[msgs.length - 1].view.clip : null,
    };
  });
  assert(applied.toggle === "On", "Use turns clipping on, so the click visibly does something");
  assert(applied.clip?.axis === "y", `the applied plane keeps its dominant axis (got ${applied.clip?.axis})`);
  // Same orientation invariant the Face path has: a normal pointing off the
  // top of the model must be flipped inward or the model appears to vanish.
  assert(
    Array.isArray(applied.clip?.normal) && applied.clip.normal[1] < 0,
    `Use orients the stored normal toward the bulk (got ${JSON.stringify(applied.clip?.normal)})`
  );

  // Numeric entry — the only way to author a plane with no geometry to pick.
  await page.evaluate(() => (window.__sent.length = 0));
  await openDockMore(page);
  await page.click("#plane-add");
  await page.fill("#plane-entry-point", "1, 2, 3");
  await page.fill("#plane-entry-normal", "0,0,0");
  await page.click("#plane-entry-ok");
  await sleep(250);
  const rejected = await page.evaluate(() => ({
    rows: document.querySelectorAll("#planes-list .plane-row").length,
    posted: window.__sent.filter((m) => m.type === "planesChanged").length,
  }));
  assert(rejected.rows === 1, "a zero-length normal adds no plane");
  assert(rejected.posted === 0, "a rejected entry posts no write");

  await page.fill("#plane-entry-normal", "1, 0, 0");
  await page.click("#plane-entry-ok");
  await sleep(250);
  const added = await page.evaluate(() => {
    const posts = window.__sent.filter((m) => m.type === "planesChanged");
    return {
      rows: document.querySelectorAll("#planes-list .plane-row").length,
      last: posts.length ? posts[posts.length - 1].planes : null,
    };
  });
  assert(added.rows === 2, `a valid entry adds a row (got ${added.rows})`);
  assert(
    added.last?.length === 2 && added.last[1].id === "plane-1",
    `the new plane gets the next free id and is posted for persisting (got ${JSON.stringify(added.last?.map((p) => p.id))})`
  );
});

/**
 * Distance-graded mesh sizing (roadmap "Boundary-layer and distance-threshold
 * mesh sizing", Phase 1) — the FE Mesh panel's "Part sizes" Grade toggle.
 *
 * This case exists because of a REAL, live-caught regression: the grading
 * row's own CSS (`.meshing-part-grading { display: flex; ... }`) is an
 * unconditional author rule, which beats the `[hidden]` UA default regardless
 * of specificity — the exact "gated panel never actually hides" hazard
 * AGENTS.md's "Collapsible sidebar sections" section already documents twice.
 * Without the `[hidden]` override this case pins, the row never actually
 * collapses, which in a real session pushes the sidebar's flex:1 panels
 * (Parts, Edits) past their squeeze point (`#side` clips overflow rather than
 * scrolling) — caught only by inspecting the SCREENSHOTS, not by a green
 * `npm run docs:screenshots` exit code, per this repo's own standing lesson.
 */
test("FE Mesh Part sizes: Grade toggle starts collapsed, expands, commits, and clears", async (page) => {
  await populate(page);

  // The "Contact faces" fixture part already carries a meshGrading band
  // (fixtures-entry.ts) — its toggle should read as ACTIVE (a band exists)
  // while its row stays collapsed by default (the fix this case pins).
  const initial = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")];
    // Struct rows share the grading row's layout classes (same collapse
    // hazard) but carry their own marker — exclude them here.
    const gradingRows = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-grading:not(.meshing-part-structured):not(.meshing-part-layer):not(.meshing-part-swept)")];
    const structRows = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-structured")];
    return {
      rowCount: rows.length,
      toggles: rows.map((r) => {
        const t = r.querySelector(".meshing-part-grade-toggle");
        return { active: t.classList.contains("active"), ariaExpanded: t.getAttribute("aria-expanded") };
      }),
      gradingRowCount: gradingRows.length,
      allHiddenAndInvisible: gradingRows.every((r) => r.hidden && r.offsetParent === null),
      structRowCount: structRows.length,
      structHiddenAndInvisible: structRows.every((r) => r.hidden && r.offsetParent === null),
      structToggles: rows.map((r) => {
        const t = r.querySelector(".meshing-part-struct-toggle");
        return { present: !!t, active: t?.classList.contains("active") ?? false, ariaExpanded: t?.getAttribute("aria-expanded") ?? null };
      }),
    };
  });
  assert(initial.rowCount === 3, `three part rows rendered (got ${initial.rowCount})`);
  assert(initial.toggles[1]?.active === true, "the part with a meshGrading band shows an active Grade toggle");
  assert(initial.toggles[0]?.active === false && initial.toggles[2]?.active === false, "parts with no band show an inactive toggle");
  assert(initial.toggles.every((t) => t.ariaExpanded === "false"), "every Grade toggle starts aria-expanded=false, regardless of whether a band exists");
  assert(
    initial.gradingRowCount === 3 && initial.allHiddenAndInvisible,
    `every grading row starts genuinely invisible, not just [hidden]-attributed-but-still-rendered (got ${JSON.stringify(initial)})`
  );
  assert(
    initial.structRowCount === 3 && initial.structHiddenAndInvisible,
    `every Struct row starts genuinely invisible too (got ${JSON.stringify(initial)})`
  );
  assert(
    initial.structToggles.every((t) => t.present && t.active === false && t.ariaExpanded === "false"),
    `every Struct toggle starts present, inactive and collapsed (got ${JSON.stringify(initial.structToggles)})`
  );

  // Expand the active (Contact faces) row and confirm it pre-fills with the
  // fixture's real band values, not blank inputs.
  await page.click(".meshing-part-grade-toggle.active");
  await sleep(150);
  const expanded = await page.evaluate(() => {
    const row = document.querySelector(".meshing-part-grade-toggle.active");
    const gradingRow = row.closest(".meshing-part-row").nextElementSibling;
    const inputs = [...gradingRow.querySelectorAll("input")].map((i) => i.value);
    return { hidden: gradingRow.hidden, visible: gradingRow.offsetParent !== null, ariaExpanded: row.getAttribute("aria-expanded"), inputs };
  });
  assert(expanded.hidden === false && expanded.visible === true, "clicking Grade reveals the row");
  assert(expanded.ariaExpanded === "true", "aria-expanded now reflects the row's real visibility");
  assert(
    expanded.inputs.length === 4 && expanded.inputs.every((v) => v !== ""),
    `the row pre-fills from the part's existing band (got ${JSON.stringify(expanded.inputs)})`
  );

  // Commit a valid edit — a real MeshGrading object must reach partsChanged.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = document.querySelector(".meshing-part-grade-toggle.active");
    const gradingRow = row.closest(".meshing-part-row").nextElementSibling;
    const input = gradingRow.querySelectorAll("input")[0]; // Wall
    input.value = "1";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const committed = await page.evaluate(() => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    const p = m?.parts?.find((p) => p.name === "Contact faces");
    return { grading: p?.meshGrading ?? null, errorText: document.querySelector(".meshing-part-grading-error")?.textContent ?? "" };
  });
  assert(committed.grading?.sizeAtWall === 1, `a valid wall-size edit posts partsChanged with the new value (got ${JSON.stringify(committed.grading)})`);
  assert(committed.errorText === "", "no inline error for a valid band");

  // Commit an invalid edit (sizeFar < sizeAtWall) — must NOT post, and the
  // part's existing (still-valid) band must survive untouched.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = document.querySelector(".meshing-part-grade-toggle.active");
    const gradingRow = row.closest(".meshing-part-row").nextElementSibling;
    const farInput = gradingRow.querySelectorAll("input")[1]; // Far
    farInput.value = "0.1"; // < the wall size of 1 just committed above
    farInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const rejected = await page.evaluate(() => {
    const row = document.querySelector(".meshing-part-grade-toggle.active");
    const gradingRow = row.closest(".meshing-part-row").nextElementSibling;
    return {
      posted: (window.__sent || []).some((x) => x.type === "partsChanged"),
      errorText: gradingRow.querySelector(".meshing-part-grading-error")?.textContent ?? "",
    };
  });
  assert(rejected.posted === false, "an invalid band (far < wall) posts nothing");
  assert(rejected.errorText.length > 0, "an invalid band shows an inline error instead");

  // Clearing all four fields removes the band entirely.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = document.querySelector(".meshing-part-grade-toggle.active");
    const gradingRow = row.closest(".meshing-part-row").nextElementSibling;
    for (const input of gradingRow.querySelectorAll("input")) {
      input.value = "";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await sleep(150);
  const cleared = await page.evaluate(() => {
    const m = (window.__sent || []).findLast((x) => x.type === "partsChanged");
    const p = m?.parts?.find((p) => p.name === "Contact faces");
    // No `??` sentinel here on purpose: `undefined` (the correct cleared
    // value) must reach the assertion below unchanged, not get masked into
    // a truthy placeholder string that would defeat the `== null` check.
    return p ? p.meshGrading : "no-such-part";
  });
  assert(cleared == null, `clearing every field removes the band (got ${JSON.stringify(cleared)})`);
});

test("FE Mesh Part sizes: Swept toggle expands, commits layers, rejects, and clears", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    document.querySelectorAll("#meshing-part-sizes .meshing-part-row")[0]
      .querySelector(".meshing-part-swept-toggle").click();
  });
  await sleep(150);
  const expanded = await page.evaluate(() => {
    const sweptRow = document.querySelector("#meshing-part-sizes .meshing-part-swept");
    const toggle = document.querySelector("#meshing-part-sizes .meshing-part-swept-toggle");
    return {
      exists: sweptRow !== null,
      hidden: sweptRow?.hidden,
      visible: sweptRow ? sweptRow.offsetParent !== null : false,
      ariaExpanded: toggle?.getAttribute("aria-expanded"),
    };
  });
  assert(expanded.exists && expanded.hidden === false && expanded.visible === true, `clicking Swept reveals the row (got ${JSON.stringify(expanded)})`);
  assert(expanded.ariaExpanded === "true", "aria-expanded reflects the row's real visibility");

  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const input = document.querySelector("#meshing-part-sizes .meshing-part-swept input");
    input.value = "4";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const committed = await page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    const firstName = document.querySelector("#meshing-part-sizes .meshing-part-row .meshing-part-name")?.textContent;
    return parts.find((p) => p.name === firstName)?.meshSwept ?? null;
  });
  assert(committed?.layers === 4, `valid layers post partsChanged with the count (got ${JSON.stringify(committed)})`);

  for (const bad of ["0", "2.5"]) {
    await page.evaluate(() => (window.__sent.length = 0));
    await page.evaluate((value) => {
      const input = document.querySelector("#meshing-part-sizes .meshing-part-swept input");
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, bad);
    await sleep(150);
    const rejected = await page.evaluate(() => ({
      posted: (window.__sent || []).some((x) => x.type === "partsChanged"),
      errorText: document.querySelector("#meshing-part-sizes .meshing-part-swept .meshing-part-grading-error")?.textContent ?? "",
    }));
    assert(rejected.posted === false, `layers ${bad} posts nothing`);
    assert(rejected.errorText.length > 0, `layers ${bad} shows an inline error instead`);
  }

  await page.evaluate(() => {
    const input = document.querySelector("#meshing-part-sizes .meshing-part-swept input");
    input.value = "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const cleared = await page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    const firstName = document.querySelector("#meshing-part-sizes .meshing-part-row .meshing-part-name")?.textContent;
    return parts.find((p) => p.name === firstName)?.meshSwept ?? null;
  });
  assert(cleared === null, `blank layers clears the sweep (got ${JSON.stringify(cleared)})`);
});

test("FE Mesh Struct row: Check asks the host, names each solid's verdict, selects the faces at fault, and an edit clears it", async (page) => {
  await populate(page);
  await post(page, { type: "parts", parts: [{ name: "Body", color: "#00ff00", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }] });
  await sleep(200);
  await page.click("#meshing-part-sizes .meshing-part-struct-toggle");
  await page.click("#meshing-part-sizes .meshing-part-hex-check");
  const view = () => page.evaluate(() => ({
    lines: [...document.querySelectorAll(".meshing-part-hex-result > div")].map((e) => [e.className, e.textContent]),
    text: document.querySelector(".meshing-part-hex-result").textContent,
    busy: document.querySelector(".meshing-part-hex-check").disabled,
    shown: document.querySelector(".meshing-part-hex-check").offsetParent !== null,
    counts: (window.__sent ?? []).findLast((m) => m.type === "selectionChanged")?.counts ?? null,
  }));
  const ask = () => page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "hexReadinessRequest") ?? null);
  const req = await ask();
  let v = await view();
  assert(req && v.shown && v.busy && /Checking/.test(v.text), `Check posts a hexReadinessRequest and waits (got ${JSON.stringify([req, v])})`);

  const report = {
    edgeGroups: [],
    solids: [
      { id: "solid-0", block: false, reasons: ["7 faces, not six", "face-0 has a hole", "face-1 has a hole"], faultFaces: ["face-0", "face-1"], neighbours: [], sweep: { sweepable: true, from: "face-1", to: "face-0", length: 5 } },
      { id: "solid-1", block: false, reasons: ["5 faces, not six"], faultFaces: ["face-2"], neighbours: [], sweep: { sweepable: false, reason: "no pair" } },
    ],
  };
  await post(page, { type: "hexReadinessResult", requestId: "stale", report });
  await sleep(100);
  assert(/Checking/.test((await view()).text), "a stale reply renders nothing");
  await post(page, { type: "hexReadinessResult", requestId: req.requestId, report });
  await sleep(200);
  v = await view();
  assert(
    JSON.stringify(v.lines) === JSON.stringify([
      ["is-refused", "solid-0: not a block. 7 faces, not six; face-0 has a hole; face-1 has a hole."],
      ["is-ready", "solid-0: can be swept from face-1 to face-0."],
    ]) && !v.busy,
    `only the Part's own solid is reported, with the reasons and the sweep (got ${JSON.stringify(v)})`
  );
  assert(v.counts?.surface === 2, `both holed faces are selected, and not the other solid's (got ${JSON.stringify(v.counts)})`);

  await page.click("#meshing-part-sizes .meshing-part-hex-check");
  await post(page, { type: "hexReadinessError", requestId: (await ask()).requestId, message: "no kernel" });
  await sleep(100);
  v = await view();
  assert(v.text === "no kernel" && !v.busy, `an error is shown and Check can be used again (got ${JSON.stringify(v)})`);
  await post(page, fixture("geometry"));
  await sleep(700);
  assert((await view()).text === "", "new geometry clears the verdict");
});

test("FE Mesh Part sizes: Struct toggle expands, commits divisions, rejects, and clears", async (page) => {
  await populate(page);

  // Expand the first part's Struct row (no fixture part carries divisions,
  // so every Struct toggle starts inactive — expand by position, not class).
  await page.evaluate(() => {
    document.querySelectorAll("#meshing-part-sizes .meshing-part-row")[0]
      .querySelector(".meshing-part-struct-toggle").click();
  });
  await sleep(150);
  const expanded = await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
      .querySelector(".meshing-part-struct-toggle");
    const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
    return {
      isStruct: structRow.classList.contains("meshing-part-structured"),
      hidden: structRow.hidden,
      visible: structRow.offsetParent !== null,
      ariaExpanded: row.getAttribute("aria-expanded"),
    };
  });
  assert(expanded.isStruct === true, "the Struct toggle reveals the structured row (the sibling after the grading row)");
  assert(expanded.hidden === false && expanded.visible === true, "clicking Struct reveals the row");
  assert(expanded.ariaExpanded === "true", "aria-expanded reflects the row's real visibility");

  // Commit valid divisions — a real {divisions} must reach partsChanged.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
      .querySelector(".meshing-part-struct-toggle");
    const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
    const input = structRow.querySelector("input");
    input.value = "6";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const committed = await page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    const firstName = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
      .querySelector(".meshing-part-name")?.textContent;
    return parts.find((p) => p.name === firstName)?.meshStructured ?? null;
  });
  assert(committed?.divisions === 6, `valid divisions post partsChanged with the count (got ${JSON.stringify(committed)})`);

  // Invalid divisions (1, then fractional) post nothing and show inline errors.
  for (const bad of ["1", "2.5"]) {
    await page.evaluate(() => (window.__sent.length = 0));
    await page.evaluate((value) => {
      const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
        .querySelector(".meshing-part-struct-toggle");
      const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
      const input = structRow.querySelector("input");
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, bad);
    await sleep(150);
    const rejected = await page.evaluate(() => {
      const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
        .querySelector(".meshing-part-struct-toggle");
      const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
      return {
        posted: (window.__sent || []).some((x) => x.type === "partsChanged"),
        errorText: structRow.querySelector(".meshing-part-grading-error")?.textContent ?? "",
      };
    });
    assert(rejected.posted === false, `divisions ${bad} posts nothing`);
    assert(rejected.errorText.length > 0, `divisions ${bad} shows an inline error instead`);
  }

  // Clearing the field removes the structuring entirely.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
      .querySelector(".meshing-part-struct-toggle");
    const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
    const input = structRow.querySelector("input");
    input.value = "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const clearedStruct = await page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    const firstName = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0]
      .querySelector(".meshing-part-name")?.textContent;
    const p = parts.find((p) => p.name === firstName);
    return p ? p.meshStructured : "no-such-part";
  });
  assert(clearedStruct == null, `clearing the field removes the structuring (got ${JSON.stringify(clearedStruct)})`);

  // Optional non-uniform edge grading: Divisions + Grading commits both, a
  // grading alone is refused inline, and clearing both removes the struct.
  const setStruct = (divs, grad) =>
    page.evaluate(([d, g]) => {
      const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0].querySelector(".meshing-part-struct-toggle");
      const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
      const inputs = structRow.querySelectorAll("input");
      inputs[0].value = d;
      inputs[1].value = g;
      inputs[1].dispatchEvent(new Event("change", { bubbles: true }));
    }, [divs, grad]);
  await page.evaluate(() => (window.__sent.length = 0));
  await setStruct("6", "1.5");
  await sleep(150);
  const graded = await page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    const firstName = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0].querySelector(".meshing-part-name")?.textContent;
    return parts.find((p) => p.name === firstName)?.meshStructured ?? null;
  });
  assert(graded?.divisions === 6 && graded?.grading === 1.5, `Grading commits with divisions (got ${JSON.stringify(graded)})`);
  const followSize = async (on) => {
    await page.evaluate((v) => {
      window.__sent.length = 0;
      const row = document.querySelector("#meshing-part-sizes .meshing-part-row").nextElementSibling.nextElementSibling, box = row.querySelector(".meshing-part-structured-size input");
      box.checked = v;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }, on);
    await sleep(150);
    return page.evaluate(() => (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts.find((p) => p.name === document.querySelector("#meshing-part-sizes .meshing-part-name").textContent)?.meshStructured ?? null);
  };
  const following = await followSize(true), fixedAgain = await followSize(false);
  assert(following?.bySize === true && following.divisions === 6 && !("bySize" in fixedAgain), `Follow mesh size is stored beside the divisions, and leaves no trace when it is off (got ${JSON.stringify([following, fixedAgain])})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await setStruct("", "1.5");
  await sleep(150);
  const gradOnly = await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")][0].querySelector(".meshing-part-struct-toggle");
    const structRow = row.closest(".meshing-part-row").nextElementSibling.nextElementSibling;
    return { posted: (window.__sent || []).some((x) => x.type === "partsChanged"), error: structRow.querySelector(".meshing-part-grading-error")?.textContent ?? "" };
  });
  assert(!gradOnly.posted && /Divisions are required/.test(gradOnly.error), "grading without divisions is refused inline");
  await setStruct("", "");
  await sleep(150);
});

test("FE Mesh: the physics size ladder posts model-relative sizes (flow halves them), and Curvature elements posts", async (page) => {
  await populate(page);
  const lastOptions = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options ?? null);
  const choose = (value) => page.evaluate((v) => {
    const s = document.getElementById("meshing-physics-size");
    s.value = v;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await page.evaluate(() => (window.__sent.length = 0));
  await choose("general:normal");
  const normal = (await lastOptions())?.sizeMax;
  assert(typeof normal === "number" && normal > 0, `choosing Normal posts a positive Size max (got ${normal})`);
  assert(await page.evaluate(() => document.getElementById("meshing-physics-size").value === ""), "the select resets to its placeholder after applying");
  await choose("flow:normal");
  const flow = (await lastOptions())?.sizeMax;
  assert(Math.abs(flow - normal / 2) < 1e-9, `Flow halves the Normal size (${normal} → ${flow})`);
  await choose("general:fine");
  const fine = (await lastOptions())?.sizeMax;
  assert(Math.abs(normal / fine - 1.5) < 1e-9, `Fine is one 1.5× ladder step from Normal (${normal} / ${fine})`);

  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const el = document.getElementById("meshing-curvature-elements");
    el.value = "21";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert((await lastOptions())?.curvatureElements === 21, `Curvature elements posts 21 (got ${JSON.stringify(await lastOptions())})`);
  await page.evaluate(() => {
    const el = document.getElementById("meshing-curvature-elements");
    el.value = "";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert(!(await lastOptions())?.curvatureElements, "clearing Curvature elements omits the option");
});

test("FE Mesh: recommended handoff size, acoustic wavelength preset and narrow-region cells round-trip", async (page) => {
  await populate(page);
  const lastOptions = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options ?? null);
  const recStatus = () => page.evaluate(() => {
    const note = document.getElementById("meshing-recommended-status");
    const apply = document.getElementById("meshing-recommended-apply");
    return {
      text: note?.textContent ?? "",
      title: note?.title ?? "",
      isError: note?.classList.contains("meshing-status-error") ?? false,
      hidden: apply?.hidden ?? null,
      rendered: apply ? apply.offsetParent !== null : null,
    };
  });
  const initial = await recStatus();
  assert(initial.hidden === true && initial.rendered === false, `the recommended Apply button starts genuinely invisible (got ${JSON.stringify(initial)})`);

  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#meshing-recommended-pick");
  await page.waitForFunction(() => (window.__sent ?? []).some((m) => m.type === "recommendedSizeRequest"), null, { timeout: 5000 });
  const req1 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "recommendedSizeRequest"));
  assert(typeof req1.requestId === "string", "the recommended pick posts a requestId");

  // Stale reply is ignored.
  await post(page, { type: "recommendedSizeResult", requestId: "stale-id", ok: true, path: "/tmp/stale.handoff.json", value: 1, rawValue: 1, rule: "ladder" });
  await sleep(100);
  const afterStale = await recStatus();
  assert(afterStale.hidden === true && afterStale.rendered === false && afterStale.text === "", `a stale recommendedSizeResult is ignored (got ${JSON.stringify(afterStale)})`);

  // Error surfaces inline with no Apply.
  await post(page, { type: "recommendedSizeResult", requestId: req1.requestId, ok: false, message: "No positive recommendedElementSize found" });
  await sleep(100);
  const errored = await recStatus();
  assert(errored.isError && /No positive recommendedElementSize/.test(errored.text) && errored.hidden === true, `an error shows inline without enabling Apply (got ${JSON.stringify(errored)})`);

  // Cancelled dialog resets quietly.
  await page.click("#meshing-recommended-pick");
  await page.waitForFunction(() => (window.__sent ?? []).filter((m) => m.type === "recommendedSizeRequest").length >= 2, null, { timeout: 5000 });
  const req2 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "recommendedSizeRequest"));
  await post(page, { type: "recommendedSizeResult", requestId: req2.requestId, ok: false, cancelled: true, message: "No handoff manifest chosen." });
  await sleep(100);
  const cancelled = await recStatus();
  assert(!cancelled.isError && cancelled.hidden === true && cancelled.text === "", `a cancelled dialog returns to the empty state (got ${JSON.stringify(cancelled)})`);

  // A real recommendation: native-mm conversion (0.005 m -> 5 mm), provenance in the tooltip, visible Apply.
  await page.click("#meshing-recommended-pick");
  await page.waitForFunction(() => (window.__sent ?? []).filter((m) => m.type === "recommendedSizeRequest").length >= 3, null, { timeout: 5000 });
  const req3 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "recommendedSizeRequest"));
  await post(page, {
    type: "recommendedSizeResult",
    requestId: req3.requestId,
    ok: true,
    path: "/work/flex.handoff.json",
    value: 5,
    rawValue: 0.005,
    rule: "wall-y-plus",
    source: "case",
    unit: "m",
    scaleFactor: 0.001,
  });
  await sleep(120);
  const offered = await recStatus();
  assert(!offered.isError && /Recommended: 5 mm/.test(offered.text) && /wall-y-plus/.test(offered.text) && /0\.005/.test(offered.text), `the row shows the converted recommendation and rule (got ${JSON.stringify(offered)})`);
  assert(offered.title.includes("/work/flex.handoff.json") && /source case/.test(offered.title), "the tooltip carries the manifest path and source");
  assert(offered.hidden === false && offered.rendered === true, `Apply becomes genuinely visible once a recommendation exists (got ${JSON.stringify(offered)})`);

  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#meshing-recommended-apply");
  await sleep(120);
  assert(Math.abs((await lastOptions())?.sizeMax - 5) < 1e-9, `Apply sets Size max to the recommended 5 mm without generating (got ${JSON.stringify(await lastOptions())})`);
  const applied = await recStatus();
  assert(applied.hidden === true && applied.rendered === false && /Applied recommended size 5 mm/.test(applied.text), `Apply hides itself and reports what it wrote (got ${JSON.stringify(applied)})`);

  // Acoustic rule h = c / (5 f_max): invalid input is refused inline without posting, valid sets Size max.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.evaluate(() => {
    document.getElementById("meshing-acoustic-speed").value = "0";
    document.getElementById("meshing-acoustic-freq").value = "1000";
    document.getElementById("meshing-acoustic-apply").click();
  });
  await sleep(120);
  const acBad = await page.evaluate(() => ({
    posted: (window.__sent ?? []).some((m) => m.type === "meshingChanged"),
    text: document.getElementById("meshing-acoustic-status")?.textContent ?? "",
    isError: document.getElementById("meshing-acoustic-status")?.classList.contains("meshing-status-error") ?? false,
  }));
  assert(!acBad.posted && acBad.isError && /wave speed > 0/.test(acBad.text), `an invalid acoustic input posts nothing and explains the requirement (got ${JSON.stringify(acBad)})`);
  await page.evaluate(() => {
    document.getElementById("meshing-acoustic-speed").value = "1500";
    document.getElementById("meshing-acoustic-freq").value = "1000";
    document.getElementById("meshing-acoustic-apply").click();
  });
  await sleep(120);
  assert(Math.abs((await lastOptions())?.sizeMax - 300) < 1e-9, `Acoustic Apply writes c/(5·f_max) = 300 mm for 1500 m/s at 1000 Hz (got ${JSON.stringify(await lastOptions())})`);
  const acNote = await page.evaluate(() => document.getElementById("meshing-acoustic-status")?.textContent ?? "");
  assert(/300/.test(acNote) && /1500/.test(acNote) && /1000/.test(acNote), `the acoustic row states the applied size and inputs (got ${JSON.stringify(acNote)})`);

  // Narrow-region cells field: integer 1–100 posts the option, clearing removes it.
  // Open Advanced settings if the field is inside a collapsed section.
  await page.evaluate(() => {
    const adv = [...document.querySelectorAll("#meshing-body .meshing-section-header")].find((b) => /Advanced settings/.test(b.textContent ?? ""));
    adv?.click();
  });
  await sleep(120);
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.evaluate(() => {
    const el = document.getElementById("meshing-narrow-region-cells");
    el.value = "3";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(120);
  assert((await lastOptions())?.narrowRegionCells === 3, `Narrow-region cells posts 3 (got ${JSON.stringify(await lastOptions())})`);
  await page.evaluate(() => {
    const el = document.getElementById("meshing-narrow-region-cells");
    el.value = "101";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(120);
  assert((await lastOptions())?.narrowRegionCells === undefined, "an out-of-range narrow-region count omits the option");
  await page.evaluate(() => {
    const el = document.getElementById("meshing-narrow-region-cells");
    el.value = "3";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(80);
  await page.evaluate(() => {
    const el = document.getElementById("meshing-narrow-region-cells");
    el.value = "";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(120);
  assert((await lastOptions())?.narrowRegionCells === undefined, "clearing Narrow-region cells omits the option");
});

test("FE Mesh Part sizes: Layer toggle (edge parts only) expands, commits a boundary layer with its plan, rejects, and clears", async (page) => {
  await populate(page);

  // A layer grows along a part's wall EDGES: only the fixture part that lists edges ("Feature edges") has the toggle.
  const initial = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-row")];
    const layerRows = [...document.querySelectorAll("#meshing-part-sizes .meshing-part-layer")];
    return {
      names: rows.map((r) => r.querySelector(".meshing-part-name")?.textContent),
      withToggle: rows.map((r) => !!r.querySelector(".meshing-part-layer-toggle")),
      toggle: (() => { const t = document.querySelector(".meshing-part-layer-toggle"); return { active: t?.classList.contains("active"), ariaExpanded: t?.getAttribute("aria-expanded") }; })(),
      layerRowCount: layerRows.length,
      allHiddenAndInvisible: layerRows.every((r) => r.hidden && r.offsetParent === null),
    };
  });
  assert(
    initial.withToggle.filter(Boolean).length === 1 && initial.names[initial.withToggle.indexOf(true)] === "Feature edges",
    `only the part that lists edges has a Layer toggle (got ${JSON.stringify({ names: initial.names, withToggle: initial.withToggle })})`
  );
  assert(initial.toggle.active === false && initial.toggle.ariaExpanded === "false", `the Layer toggle starts inactive and collapsed (got ${JSON.stringify(initial.toggle)})`);
  assert(initial.layerRowCount === 1 && initial.allHiddenAndInvisible, `its Layer row starts genuinely invisible (got ${JSON.stringify(initial)})`);

  const layerRowOf = `(() => {
    const row = document.querySelector(".meshing-part-layer-toggle").closest(".meshing-part-row");
    return row.nextElementSibling.nextElementSibling.nextElementSibling.nextElementSibling; // row -> grading -> struct -> swept -> layer
  })()`;
  await page.click(".meshing-part-layer-toggle");
  await sleep(150);
  const expanded = await page.evaluate((expr) => {
    const layerRow = eval(expr);
    return { isLayer: layerRow.classList.contains("meshing-part-layer"), visible: layerRow.offsetParent !== null, inputs: layerRow.querySelectorAll("input").length };
  }, layerRowOf);
  assert(expanded.isLayer && expanded.visible && expanded.inputs === 4, `clicking Layer reveals the row with wall/ratio/thickness/quads inputs (got ${JSON.stringify(expanded)})`);

  const fill = (wall, ratio, thick) => page.evaluate(({ expr, wall, ratio, thick }) => {
    const layerRow = eval(expr);
    const [w, r, t] = [...layerRow.querySelectorAll("input[type=number]")];
    for (const [inp, v] of [[w, wall], [r, ratio], [t, thick]]) inp.value = v;
    t.dispatchEvent(new Event("change", { bubbles: true }));
  }, { expr: layerRowOf, wall, ratio, thick });
  const layerOfPart = () => page.evaluate(() => {
    const parts = (window.__sent || []).findLast((x) => x.type === "partsChanged")?.parts ?? [];
    return parts.find((p) => p.name === "Feature edges");
  });

  await page.evaluate(() => (window.__sent.length = 0));
  await fill("0.05", "1.2", "0.5");
  await sleep(150);
  const committed = await layerOfPart();
  const plan = await page.evaluate((expr) => eval(expr).querySelector(".meshing-part-layer-plan")?.textContent ?? "", layerRowOf);
  assert(
    committed?.meshBoundaryLayer?.wallSize === 0.05 && committed.meshBoundaryLayer.growthRatio === 1.2 && committed.meshBoundaryLayer.thickness === 0.5 && committed.meshBoundaryLayer.quads === true,
    `a valid layer posts partsChanged (got ${JSON.stringify(committed?.meshBoundaryLayer)})`
  );
  assert(/^6 rows, last 0\.12\d*, total 0\.49\d*/.test(plan), `the plan line shows the analytic 6 rows (got "${plan}")`);

  // Invalid layers (ratio below 1, thickness below the wall) post nothing and show an inline error.
  for (const [wall, ratio, thick] of [["0.05", "0.5", "0.5"], ["0.5", "1.2", "0.1"]]) {
    await page.evaluate(() => (window.__sent.length = 0));
    await fill(wall, ratio, thick);
    await sleep(150);
    const rejected = await page.evaluate((expr) => ({
      posted: (window.__sent || []).some((x) => x.type === "partsChanged"),
      errorText: eval(expr).querySelector(".meshing-part-grading-error")?.textContent ?? "",
    }), layerRowOf);
    assert(rejected.posted === false && rejected.errorText.length > 0, `layer ${wall}/${ratio}/${thick} posts nothing and shows an inline error (got ${JSON.stringify(rejected)})`);
  }

  // Clearing all three removes the layer.
  await page.evaluate(() => (window.__sent.length = 0));
  await fill("", "", "");
  await sleep(150);
  const cleared = await layerOfPart();
  assert(cleared && cleared.meshBoundaryLayer == null, `clearing every field removes the layer (got ${JSON.stringify(cleared?.meshBoundaryLayer)})`);
});

/**
 * Standard-parts thumbnails (the "Standard-parts thumbnails" feature). Search stays text-first: rows
 * render immediately, and a second fire-and-forget round trip decorates them
 * with host-fetched data-URL thumbnails. Host replies are faked by posting
 * `standardPartsSearchResult`/`standardPartsThumbsResult` directly (the
 * clash/context-menu precedent); the fetch itself — timeouts, caps,
 * content types — is unit-covered in `standardPartsThumbs.test.ts`.
 */
const THUMB_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function thumbItem(id, name) {
  return {
    id,
    name,
    description: `${name} desc`,
    category: "Fasteners",
    standard: { body: "", number: "", designation: "ISO 1234" },
    tags: [],
    aliases: [],
    attributes: {},
    stepUrl: "https://x/y.step",
    glbUrl: "",
    pngUrl: `https://x/${id}.png`,
    byteSize: 1,
    sha256: null,
    pageUrl: "",
    apiUrl: "",
  };
}

async function runPartsSearch(page, q) {
  await page.fill("#standard-parts-query", q);
  await page.click("#standard-parts-search-btn");
  await sleep(150);
  return page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "standardPartsSearchRequest").at(-1) ?? null
  );
}

test("thumbs: fetched thumbnails render beside the right rows; missing ones keep text", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const req = await runPartsSearch(page, "bolt");
  assert(req !== null && typeof req?.requestId === "string", "search posts a standardPartsSearchRequest");
  await post(page, {
    type: "standardPartsSearchResult",
    requestId: req.requestId,
    items: [thumbItem("p1", "Bolt A"), thumbItem("p2", "Bolt B")],
    page: 1,
    totalPages: 1,
    total: 2,
  });
  await sleep(250);
  const thumbsReq = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "standardPartsThumbsRequest").at(-1) ?? null
  );
  assert(
    thumbsReq !== null && thumbsReq.searchId === req.requestId,
    `rendered rows post a thumbs request for that search (got ${JSON.stringify(thumbsReq)})`
  );
  assert(
    eq([...thumbsReq.ids].sort(), ["p1", "p2"]),
    `the thumbs request names the rendered page's ids (got ${JSON.stringify(thumbsReq?.ids)})`
  );
  await post(page, {
    type: "standardPartsThumbsResult",
    searchId: req.requestId,
    thumbs: [{ id: "p1", dataUrl: THUMB_PNG }],
  });
  await sleep(250);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll(".standard-part-row")].map((r) => ({
      id: r.dataset.partId,
      img: r.querySelector("img.standard-part-thumb")?.getAttribute("src") ?? null,
      name: r.querySelector(".standard-part-name")?.textContent ?? null,
    }))
  );
  const r1 = rows.find((r) => r.id === "p1");
  const r2 = rows.find((r) => r.id === "p2");
  assert(r1?.img === THUMB_PNG, "the fetched thumbnail lands on its own row");
  assert(r1?.name === "Bolt A", "text stays beside the thumbnail");
  assert(r2?.img === null && r2?.name === "Bolt B", "a row with no thumbnail keeps the text-only rendering");
});

test("thumbs: a stale-generation reply decorates nothing", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const reqA = await runPartsSearch(page, "bolt");
  await post(page, {
    type: "standardPartsSearchResult",
    requestId: reqA.requestId,
    items: [thumbItem("p1", "Bolt A")],
    page: 1,
    totalPages: 1,
    total: 1,
  });
  await sleep(250);
  // A second search is issued but its results have NOT landed — the rows on
  // screen still show A's p1, so id-matching alone would accept A's late
  // thumbnails. The generation guard must refuse them anyway: a newer search
  // superseded them.
  const reqB = await runPartsSearch(page, "nut");
  await post(page, {
    type: "standardPartsThumbsResult",
    searchId: reqA.requestId,
    thumbs: [{ id: "p1", dataUrl: THUMB_PNG }],
  });
  await sleep(250);
  const stale = await page.evaluate(() => document.querySelectorAll("img.standard-part-thumb").length);
  assert(stale === 0, `superseded thumbnails never decorate, even with a matching id (got ${stale} images)`);
  // Then B's results land and B's thumbnails apply normally.
  await post(page, {
    type: "standardPartsSearchResult",
    requestId: reqB.requestId,
    items: [thumbItem("p9", "Nut Z")],
    page: 1,
    totalPages: 1,
    total: 1,
  });
  await sleep(250);
  await post(page, {
    type: "standardPartsThumbsResult",
    searchId: reqB.requestId,
    thumbs: [{ id: "p9", dataUrl: THUMB_PNG }],
  });
  await sleep(250);
  const now = await page.evaluate(() =>
    [...document.querySelectorAll(".standard-part-row")].map((r) => ({
      id: r.dataset.partId,
      img: !!r.querySelector("img.standard-part-thumb"),
    }))
  );
  assert(
    now.length === 1 && now[0].id === "p9" && now[0].img === true,
    `the current generation still decorates (got ${JSON.stringify(now)})`
  );
});

test("thumbs: a thumbnail for an unknown id is dropped silently", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const req = await runPartsSearch(page, "bolt");
  await post(page, {
    type: "standardPartsSearchResult",
    requestId: req.requestId,
    items: [thumbItem("p1", "Bolt A")],
    page: 1,
    totalPages: 1,
    total: 1,
  });
  await sleep(250);
  await post(page, {
    type: "standardPartsThumbsResult",
    searchId: req.requestId,
    thumbs: [{ id: "ghost", dataUrl: THUMB_PNG }],
  });
  await sleep(250);
  const imgs = await page.evaluate(() => document.querySelectorAll("img.standard-part-thumb").length);
  assert(imgs === 0, "a thumbnail naming no listed row creates no image");
});

// ── Sidebar layout and keyboard usability ─────────────────────────────────
//
// These six cases are the automated half of the item's "done when" list —
// each one pinned to its documented failure class. The "feel" of a live drag
// in a real VS Code theme at actual editor zoom stays F5-only, stated in
// AGENTS.md as the standing gap, as for every webview-touching feature.

test("sidebar: dragging the handle clamps the width and one debounced viewChanged carries sidebarWidth", async (page) => {
  await populate(page);
  const box = await page.locator("#sidebar-resize").boundingBox();
  assert(box, "the resize handle has a hit zone on #side's right edge");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.mouse.move(box.x + 2, box.y + 200);
  await page.mouse.down();
  // Drag 120px right from the handle → width should land clamped within [176, 420].
  await page.mouse.move(box.x + 120, box.y + 200, { steps: 6 });
  await page.mouse.up();
  const dragged = await page.evaluate(() => ({
    // clientWidth excludes the 1px border-right, so it IS the var the resizer set.
    w: document.getElementById("side").clientWidth,
  }));
  assert(dragged.w >= 176 && dragged.w <= 420, `the dragged width is clamped (got ${dragged.w}px)`);

  await sleep(900); // VIEW_SAVE_DEBOUNCE_MS is 500; the drag coalesces into ONE save
  const saved = await page.evaluate(
    () => (window.__sent ?? []).filter((m) => m.type === "viewChanged").at(-1) ?? null
  );
  assert(saved !== null, "the drag posts a debounced viewChanged");
  assert(
    saved !== null && saved.view.sidebarWidth === dragged.w,
    `the saved width matches the applied width (view=${JSON.stringify(saved?.view?.sidebarWidth)}, dom=${dragged.w})`
  );
  // Exactly ONE viewChanged for the whole drag — the debouncer coalesced it.
  const count = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "viewChanged").length);
  assert(count === 1, `a whole drag coalesces into one sidecar write (got ${count})`);
});

test("sidebar: a viewState post restores and clamps the width, and a garbage value falls back to default", async (page) => {
  await populate(page);
  const apply = (sidebarWidth) =>
    post(page, {
      type: "viewState",
      view: {
        viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false,
        displayMode: "shaded", clip: null, sidebarWidth,
      },
    });
  await apply(300);
  await sleep(120);
  const wide = await page.evaluate(() => document.getElementById("side").clientWidth);
  assert(wide === 300, `a persisted width is applied (got ${wide}px)`);

  await apply(9999); // out-of-range restores to the CLAMP, not the raw value
  await sleep(120);
  const clamped = await page.evaluate(() => document.getElementById("side").clientWidth);
  assert(clamped === 420, `an out-of-range width clamps to the max (got ${clamped}px)`);

  await apply("garbage");
  await sleep(120);
  const fallback = await page.evaluate(() => document.getElementById("side").clientWidth);
  assert(fallback === 272, `a non-numeric width falls back to the SIDEBAR_DEFAULT_PX default (got ${fallback}px)`);
});

test("sidebar: #view-controls never covers the sidebar's clickable panels", async (page) => {
  await populate(page);
  const rects = async () =>
    page.evaluate(() => ({
      side: document.getElementById("side").getBoundingClientRect(),
      vc: document.getElementById("view-controls").getBoundingClientRect(),
      body: document.body.getBoundingClientRect(),
    }));
  let r = await rects();
  assert(
    r.vc.left >= r.side.right - 1,
    `view-controls' left edge clears the sidebar (vc ${r.vc.left.toFixed(0)} vs sidebar right ${r.side.right.toFixed(0)})`
  );
  assert(
    r.vc.width <= r.body.width - r.side.width - 4,
    `view-controls fits inside the app region (bar ${r.vc.width.toFixed(0)}px vs app ${(r.body.width - r.side.width).toFixed(0)}px)`
  );
  // Narrow editor: the six controls-groups bar (historically 866–1290px wide)
  // is wider than the canvas at ~800px, so plain centring CANNOT clear the
  // sidebar here — the max-width + #vc-body wrap must actually engage. This
  // is the branch that catches a reverted `max-width` cap: a 50%-centred
  // wide bar's left half paints over the sidebar's bottom panels and
  // intercepts their clicks (a documented real incident from the
  // collapsible-sections work).
  await page.setViewportSize({ width: 820, height: 900 });
  await sleep(200);
  r = await rects();
  assert(
    r.vc.left >= r.side.right - 1,
    `at an 820px editor the bar still clears the sidebar (vc ${r.vc.left.toFixed(0)} vs sidebar right ${r.side.right.toFixed(0)})`
  );
  assert(
    r.vc.left + r.vc.width <= r.body.width - 4,
    `at 820px the bar stays on the canvas, not overflowing right (right edge ${(r.vc.left + r.vc.width).toFixed(0)} vs body ${r.body.width.toFixed(0)})`
  );
});

test("menus: the View menu folds into named groups, arrow keys skip what is folded, and the state is remembered", async (page) => {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.__sent?.some((m) => m.type === "ready"));
  await post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: true, upAxis: "y", ribbon: false });
  await populate(page);
  const folds = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#view-dropdown details")].map((d) => [d.querySelector("summary").textContent, d.open])));
  assert(eq(await folds(), { Navigate: false, Show: true, Layout: false, Capture: false }), `only Show starts open (got ${JSON.stringify(await folds())})`);
  await page.click("#view-menu");
  const walk = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press("ArrowDown"); walk.push(await page.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim())); }
  assert(eq(walk, ["Navigate", "Show", "grid", "edges", "hide-smooth-edges", "hide-detail-edges", "role-glyphs", "snap-grid", "snap-points", "Layout", "Capture", "Navigate"]), `arrows visit group names and open groups only (got ${JSON.stringify(walk)})`);
  await page.keyboard.press("ArrowUp"); // Capture
  await page.keyboard.press("Enter");
  await sleep(100);
  await page.keyboard.press("ArrowDown");
  assert(await page.evaluate(() => document.activeElement.id === "screenshot"), "Enter unfolds a group and ArrowDown enters it");
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.__sent?.some((m) => m.type === "ready"));
  assert((await folds()).Capture === true, "a group left open is open next time");
  await page.evaluate(() => localStorage.clear());
});

test("keyboard: dropdown arrows move focus along menu items; Escape closes and restores focus to the trigger", async (page) => {
  await populate(page);
  const trigger = await page.locator("#view-menu");
  await trigger.click();
  assert(await page.evaluate(() => !document.getElementById("view-dropdown").classList.contains("hidden")), "the menu opened");
  const first = await page.evaluate(() => document.activeElement?.textContent ?? "");
  // ArrowDown steps onto the first *menu item* from the trigger.
  await page.keyboard.press("ArrowDown");
  const afterDown1 = await page.evaluate(() => ({
    focused: document.activeElement?.textContent ?? "", inPanel: document.getElementById("view-dropdown").contains(document.activeElement),
  }));
  assert(afterDown1.inPanel, `ArrowDown moves focus into the open panel (first: ${JSON.stringify(first)})`);
  assert(afterDown1.focused !== "", "the target is a real labelled item");
  // Home returns to the first item; five ArrowDowns then five ArrowUps cycle the same loop.
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowUp");
  const cycled = await page.evaluate(() => document.getElementById("view-dropdown").contains(document.activeElement));
  assert(cycled, "arrow cycling stays inside the panel at the wrap boundary");
  const openBefore = await page.evaluate(() => !document.getElementById("view-dropdown").classList.contains("hidden"));
  assert(openBefore, "the menu is still open before Escape");
  await page.keyboard.press("Escape");
  const after = await page.evaluate(() => ({
    closed: document.getElementById("view-dropdown").classList.contains("hidden"),
    focus: document.activeElement?.id ?? "",
  }));
  assert(after.closed, "Escape closes the menu");
  assert(after.focus === "view-menu", `Escape returns focus to the trigger (got ${JSON.stringify(after.focus)})`);
});

test("aria: every icon-only title-carrying control carries an aria-label mirror", async (page) => {
  await populate(page);
  const missing = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button, select, input")).filter(
      (el) => el.getAttribute("title") !== null && el.getAttribute("aria-label") === null &&
              (el.textContent ?? "").trim() === ""
    ).map((el) => el.id || el.className || el.type)
  );
  assert(missing.length === 0, `every icon-only control has an aria-label (missing: ${JSON.stringify(missing)})`);
  // Spot-check the resize handle explicitly — it carries no title-derived text.
  const handle = await page.evaluate(() => ({
    role: document.getElementById("sidebar-resize").getAttribute("role"),
    label: document.getElementById("sidebar-resize").getAttribute("aria-label"),
  }));
  assert(handle.role === "separator", `the resize handle is a separator (got ${JSON.stringify(handle)})`);
  assert(
    handle.label !== null && handle.label.length > 3,
    `the resize handle is screen-reader labelled (got ${JSON.stringify(handle.label)})`
  );
});

test("keyboard: Escape cancels an inline Parts rename without committing the half-typed value", async (page) => {
  await populate(page);
  // Rename the first Part with a distinct value, then Escape mid-edit.
  const original = await page.evaluate(() => document.querySelector(".part-name").value);
  await page.evaluate(() => document.querySelector(".part-name").focus());
  await page.keyboard.type("ESC-SHOULD-NOT-STICK");
  await page.keyboard.press("Escape");
  await sleep(900); // outlive the parts autosave debounce, if one were to fire
  const after = await page.evaluate(() => ({
    dom: document.querySelector(".part-name").value,
    posted: (window.__sent ?? []).some((m) => m.type === "partsChanged"),
  }));
  assert(after.dom === original, `Escape restored the original name (got ${JSON.stringify(after.dom)})`);
  assert(!after.posted, "an Escape-cancelled rename posts no partsChanged (no spurious push/rename)");
  // And Enter styles the commit path: type, press Enter → partsChanged posted.
  await page.evaluate(() => document.querySelector(".part-name").focus());
  await page.keyboard.type("Z");
  await page.keyboard.press("Enter");
  await sleep(300);
  const committed = await page.evaluate(
    () => (window.__sent ?? []).findLast((m) => m.type === "partsChanged") ?? null
  );
  assert(committed !== null, "Enter commits the rename");
  // Restore for later cases: undo the Z suffix via the same Escape path.
  await page.evaluate(() => document.querySelector(".part-name").focus());
  await page.keyboard.press("Escape");
});

/**
 * Chrome redesign, pass 3 — the sidebar, status bar and chip changes that the
 * mockup asked for. Each assertion is about RENDERED state (offsetParent, boxes),
 * never a class name: the file documents an instance where every class-based
 * check passed while the element was plainly visible.
 */
test("doc chip: reports how many unsaved edits, and nothing when clean", async (page) => {
  await populate(page);
  const read = () =>
    page.evaluate(() => {
      const el = document.getElementById("doc-chip-unsaved");
      const chip = document.getElementById("doc-chip").getBoundingClientRect();
      const bar = document.getElementById("menubar").getBoundingClientRect();
      return { text: el.textContent, rendered: el.offsetParent !== null, inside: chip.top >= bar.top && chip.bottom <= bar.bottom };
    });
  await post(page, { type: "documentInfo", name: "bracket.step", path: "/x/bracket.step", format: "step", dirty: true, unsavedEdits: 3 });
  await sleep(80);
  const three = await read();
  assert(three.text === "3 unsaved edits" && three.rendered, `the chip counts the unsaved edits (got ${JSON.stringify(three.text)}, rendered ${three.rendered})`);
  assert(three.inside, "the longer chip still fits inside the menubar");

  await post(page, { type: "documentInfo", name: "bracket.step", path: "/x/bracket.step", format: "step", dirty: true, unsavedEdits: 1 });
  await sleep(80);
  assert((await read()).text === "1 unsaved edit", "singular for one");

  await post(page, { type: "documentInfo", name: "bracket.step", path: "/x/bracket.step", format: "step", dirty: false, unsavedEdits: 3 });
  await sleep(80);
  const clean = await read();
  assert(clean.text === "" && clean.rendered === false, "a clean document shows no count, even if a stale number rides along (the dirty flag wins)");

  await post(page, { type: "documentInfo", name: "old-host.step", path: "/x", format: "step", dirty: true });
  await sleep(80);
  assert((await read()).rendered === false, "a payload from a host without the field renders no count rather than 'undefined'");
});

test("status bar: sits below the canvas, holds the facts, and clears the dock", async (page) => {
  await populate(page);
  const geo = () =>
    page.evaluate(() => {
      const r = (id) => {
        const b = document.getElementById(id)?.getBoundingClientRect();
        return b ? { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height } : null;
      };
      return {
        bar: r("statusbar"),
        app: r("app"),
        dock: r("view-controls"),
        side: r("side"),
        kernel: r("kernel-status"),
        vh: window.innerHeight,
        factsInside: ["vc-count-entities", "vc-count-mesh", "vc-cursor"].every((id) => document.getElementById("statusbar")?.contains(document.getElementById(id))),
        oldRowGone: document.getElementById("vc-status") === null,
      };
    });
  const g = await geo();
  assert(g.factsInside, "the counts, mesh stat and cursor readout live in the status bar");
  assert(g.oldRowGone, "the dock no longer carries its own status row");
  assert(Math.abs(g.bar.bottom - g.vh) < 1.5, `the bar is the bottom edge of the window (bottom ${g.bar.bottom.toFixed(1)} of ${g.vh})`);
  assert(g.app.bottom <= g.bar.top + 1, `the canvas ends where the bar begins — the bar never overlaps it (app bottom ${g.app.bottom.toFixed(1)}, bar top ${g.bar.top.toFixed(1)})`);
  assert(g.dock.bottom <= g.bar.top, `the dock floats clear of the bar (dock bottom ${g.dock.bottom.toFixed(1)}, bar top ${g.bar.top.toFixed(1)})`);
  assert(Math.abs(g.kernel.width - g.side.width) < 1.5, `kernel readiness sits under the sidebar's own width (${g.kernel.width.toFixed(0)} vs ${g.side.width.toFixed(0)})`);

  const kernel = () =>
    page.evaluate(() => ({
      text: document.getElementById("kernel-status-text").textContent,
      tone: document.getElementById("kernel-status").dataset.tone,
    }));
  const idle = { occt: "idle", gmsh: "idle", meshio: "idle", ftetwild: "idle", mmg: "idle", openscad: "idle" };
  await post(page, { type: "kernelStatus", state: idle });
  await sleep(60);
  let k = await kernel();
  assert(k.text === "Kernels idle" && k.tone === "idle", `idle kernels read as such, not as a fault (got ${JSON.stringify(k)})`);
  await post(page, { type: "kernelStatus", state: { ...idle, occt: "ready", gmsh: "loading" } });
  await sleep(60);
  k = await kernel();
  assert(k.text === "OCCT ready · Gmsh loading…" && k.tone === "loading", `only active kernels are listed, and a loading one sets the tone (got ${JSON.stringify(k)})`);
  await post(page, { type: "kernelStatus", state: { ...idle, occt: "ready", gmsh: "ready" } });
  await sleep(60);
  k = await kernel();
  assert(k.text === "OCCT ready · Gmsh ready" && k.tone === "ready", `both ready (got ${JSON.stringify(k)})`);

  // Narrow editor: the dock wraps, the bar must still clear it.
  await page.setViewportSize({ width: 820, height: 900 });
  await sleep(250);
  const n = await geo();
  assert(n.dock.bottom <= n.bar.top, `at 820px the wrapped dock still clears the bar (dock bottom ${n.dock.bottom.toFixed(1)}, bar top ${n.bar.top.toFixed(1)})`);
  assert(n.bar.right <= 820.5 && n.bar.width >= 819, "the bar spans the narrow window without overflowing it");
});

test("components: the filter box is behind a search button and clears when closed", async (page) => {
  await populate(page);
  const state = () =>
    page.evaluate(() => ({
      inputShown: document.getElementById("tree-filter").offsetParent !== null,
      expanded: document.getElementById("tree-search").getAttribute("aria-expanded"),
      rows: document.querySelectorAll("#tree-body .tree-row").length,
    }));
  const s0 = await state();
  assert(s0.inputShown === false && s0.expanded === "false", "the filter input is genuinely not rendered until asked for");
  assert(s0.rows > 0, "precondition: the tree has rows");

  await page.click("#tree-search");
  const s1 = await state();
  assert(s1.inputShown === true && s1.expanded === "true", "the search button reveals the filter input");
  const focused = await page.evaluate(() => document.activeElement?.id);
  assert(focused === "tree-filter", `and focuses it (focus on ${focused})`);

  await page.fill("#tree-filter", "zzz-no-such-component");
  await sleep(80);
  assert((await state()).rows === 0, "a filter that matches nothing empties the list");

  await page.keyboard.press("Escape");
  await sleep(80);
  const s2 = await state();
  assert(s2.inputShown === false, "Escape closes the filter box");
  assert(s2.rows === s0.rows, `closing it clears the filter, so no hidden box keeps hiding rows (${s2.rows} vs ${s0.rows})`);
  const back = await page.evaluate(() => document.activeElement?.id);
  assert(back === "tree-search", `and returns focus to the search button (focus on ${back})`);
});

test("parts: compact rows — no size field, quiet actions, entity lists start collapsed", async (page) => {
  await populate(page);
  const rows = () =>
    page.evaluate(() => {
      const shown = (el) => !!el && el.offsetParent !== null;
      return [...document.querySelectorAll("#parts-body .part-item")].map((item) => {
        const row = item.querySelector(".part-row");
        const btns = [...row.querySelectorAll("button.part-btn")];
        const list = item.querySelector(".part-entities");
        return {
          hasSizeField: !!row.querySelector(".part-meshsize"),
          badge: row.querySelector(".part-badge")?.textContent ?? null,
          eyeShown: shown(row.querySelector(".part-eye")),
          roleShown: shown(row.querySelector(".part-role")),
          axesPresent: !!row.querySelector(".part-axes"),
          axesShown: shown(row.querySelector(".part-axes")),
          actionsShown: btns.filter((b) => !b.classList.contains("part-eye")).map(shown),
          actionCount: btns.filter((b) => !b.classList.contains("part-eye")).length,
          listCollapsed: list ? getComputedStyle(list).display === "none" : null,
        };
      });
    });
  const before = await rows();
  assert(before.length >= 3, `precondition: the fixture defines Parts (got ${before.length})`);
  for (const r of before) {
    assert(r.hasSizeField === false, "a row has no size field — that lives in FE Mesh › Part sizes");
    assert(/^\d+ · \d+ · \d+( · \d+)?$/.test(r.badge), `the count reads 'v · s · l' (got ${JSON.stringify(r.badge)})`);
    assert(r.eyeShown, "the eye is always visible");
    assert(r.roleShown === false, "the unset Role picker stays hidden at rest");
    assert(r.axesPresent === false, "the Axes picker is not rendered for a 3D case");
    assert(r.actionCount === 2 && r.actionsShown.every((v) => v === false), "assign and delete are not rendered at rest — but exist, so tests and keyboard can reach them");
    assert(r.listCollapsed !== false, "an entity list, when present, starts collapsed");
  }
  await page.hover("#parts-body .part-row");
  await sleep(60);
  const hovered = await page.evaluate(() =>
    [...document.querySelector("#parts-body .part-row").querySelectorAll("button.part-btn:not(.part-eye)")].map((b) => b.offsetParent !== null)
  );
  assert(hovered.length === 2 && hovered.every(Boolean), "hovering a row reveals its assign and delete actions");
  assert(
    await page.evaluate(() => document.querySelector("#parts-body .part-row .part-role")?.offsetParent !== null),
    "hovering a row reveals Role"
  );
  assert(
    await page.evaluate(() => document.querySelector("#parts-body .part-row .part-axes") === null),
    "hovering does not bring an Axes picker into a 3D case"
  );

  // Switching the FE Mesh dimension to 1D renders the local-axes picker, still hover-revealed until assigned.
  const options = fixture("meshingOptions").options;
  await page.mouse.move(5, 5);
  await post(page, { type: "meshingOptions", options: { ...options, dimension: 1 } });
  await sleep(120);
  const oneD = await page.evaluate(() => {
    const row = document.querySelector("#parts-body .part-row");
    const axes = row?.querySelector(".part-axes");
    return {
      hasRole: !!row?.querySelector(".part-role"),
      axesPresent: !!axes,
      axesShown: !!axes && axes.offsetParent !== null,
    };
  });
  assert(oneD.hasRole, "a 1D case still carries the Role picker");
  assert(oneD.axesPresent && oneD.axesShown === false, "a 1D case renders Axes hidden at rest");
  await page.hover("#parts-body .part-row");
  await sleep(60);
  assert(
    await page.evaluate(() => document.querySelector("#parts-body .part-row .part-axes")?.offsetParent !== null),
    "hovering reveals Axes in a 1D case"
  );
});

test("edits and FE Mesh headers: a count badge, a stat, and the actions moved into the body", async (page) => {
  await populate(page);
  const opCount = fixture("edits").ops.length;
  const edits = await page.evaluate(() => {
    const el = document.getElementById("edits-count");
    return { text: el.textContent, rendered: el.offsetParent !== null };
  });
  assert(edits.text === String(opCount) && edits.rendered, `the Edits header shows the history length (want ${opCount}, got ${JSON.stringify(edits.text)})`);
  await post(page, { type: "edits", ops: [], variables: [], bakedThrough: 0 });
  await sleep(120);
  assert(
    await page.evaluate(() => document.getElementById("edits-count").offsetParent === null),
    "an empty history leaves no badge behind"
  );

  const layout = await page.evaluate(() => {
    const panel = document.getElementById("meshing-panel");
    const body = document.getElementById("meshing-body");
    const gen = document.getElementById("meshing-generate");
    const kids = [...body.children].map((c) => c.id || c.className);
    return {
      generateInBody: body.contains(gen),
      generateInHeader: document.getElementById("meshing-header").contains(gen),
      generateWidth: gen.getBoundingClientRect().width,
      bodyWidth: body.getBoundingClientRect().width,
      exportAfterParts: (() => {
        const row = document.getElementById("meshing-export-row");
        const parts = document.getElementById("meshing-part-sizes");
        return !!row && !!parts && !!(parts.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING);
      })(),
      exportInBody: body.contains(document.getElementById("meshing-export")),
      kids,
      panelOk: !!panel,
    };
  });
  assert(layout.generateInBody && !layout.generateInHeader, "Generate lives in the body now, not the header");
  assert(layout.generateWidth > layout.bodyWidth * 0.6, `Generate is the full-width primary button (${layout.generateWidth.toFixed(0)} of ${layout.bodyWidth.toFixed(0)}px)`);
  assert(layout.exportInBody && layout.exportAfterParts, "the export row sits below the Part sizes");

  const stat = () =>
    page.evaluate(() => {
      const el = document.getElementById("meshing-header-stat");
      return { text: el.textContent.trim(), rendered: el.offsetParent !== null };
    });
  assert((await stat()).rendered === false, "no header stat before a mesh exists");
  await postMeshingResult(page);
  await sleep(500);
  const s1 = await stat();
  assert(s1.rendered && s1.text === "10,000 el", `the header stat reports the element count (got ${JSON.stringify(s1)})`);
  await page.click("#meshing-clear");
  await sleep(300);
  assert((await stat()).rendered === false, "Clear removes the header stat with the overlay");
});


/**
 * Chrome redesign, pass 4 — the remaining gaps to the mockup. As in pass 3, every
 * assertion reads RENDERED state (boxes, computed style), never a class name.
 */
test("components: the title stays 'Components', and an assembly row counts its solids", async (page) => {
  await populate(page);
  const read = () =>
    page.evaluate(() => ({
      title: document.getElementById("tree-title").textContent,
      tip: document.getElementById("tree-title").title,
      rows: [...document.querySelectorAll("#tree-body .tree-row")].map((r) => ({
        label: r.querySelector(".tree-label")?.textContent,
        badge: r.querySelector(".tree-badge")?.textContent ?? null,
        badgeTitle: r.querySelector(".tree-badge")?.title ?? null,
        hasKids: !!r.parentElement.querySelector(":scope > .tree-list"),
      })),
    }));
  const r = await read();
  assert(r.title === "Components", `the section title is not replaced by the root's label (got ${JSON.stringify(r.title)})`);
  assert(r.tip.length > 0, `the root's label moved to the title's tooltip (got ${JSON.stringify(r.tip)})`);
  const group = r.rows.find((x) => x.hasKids);
  assert(group && group.badge !== null && /^\d+$/.test(group.badge) && group.badgeTitle === "Solids in this assembly",
    `an assembly row shows how many solids it holds (got ${JSON.stringify(group)})`);
  const leaf = r.rows.find((x) => !x.hasKids);
  assert(leaf && leaf.badgeTitle === "Faces", `a leaf row's count is its face count (got ${JSON.stringify(leaf)})`);
});

test("named poses: the Parts picker previews a stored pose display-only and restores Assembled", async (page) => {
  await populate(page);
  const boxState = () =>
    page.evaluate(() => {
      const box = document.getElementById("poses-box");
      const sel = document.getElementById("pose-select");
      return {
        hidden: box?.hidden ?? null,
        rendered: !!box && box.offsetParent !== null,
        options: sel ? [...sel.options].map((o) => o.textContent) : [],
        value: sel?.value ?? null,
      };
    });
  const before = await boxState();
  assert(before.hidden === true && before.rendered === false, `no named poses hides the picker (got ${JSON.stringify(before)})`);

  await post(page, {
    type: "namedPoses",
    poses: [
      { name: "Lifted", pose: { Body: { translate: [120, 0, 0] } } },
      { name: "Tilted", pose: { Body: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 35 } } } },
    ],
  });
  await sleep(250);
  const shown = await boxState();
  assert(shown.hidden === false && shown.rendered === true, "stored poses show the picker");
  assert(eq(shown.options, ["Assembled", "Lifted", "Tilted"]) && shown.value === "", `the picker lists Assembled plus every pose (got ${JSON.stringify(shown.options)})`);

  const sentBefore = await page.evaluate(() => (window.__sent ?? []).length);
  const shot = async () =>
    (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const difference = async (a, b) =>
    page.evaluate(async ([a64, b64]) => {
      const load = async (x) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${x}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = await Promise.all([load(a64), load(b64)]);
      let changed = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 12) changed++;
      }
      return changed;
    }, [a, b]);

  const assembled = await shot();
  await page.selectOption("#pose-select", "Lifted");
  await sleep(400);
  const status = await page.textContent("#status");
  assert(/Previewing pose "Lifted" — 1 part\(s\) moved, display only/.test(status ?? ""), `choosing a pose previews it with a display-only status (got ${JSON.stringify(status)})`);
  const lifted = await shot();
  const movedPixels = await difference(assembled, lifted);
  assert(movedPixels > 500, `the preview actually moves the pose's solid in the viewport (${movedPixels} changed pixels)`);
  assert(
    !(await page.evaluate((n) => (window.__sent ?? []).slice(n).some((m) => m.type === "editsChanged" || m.type === "partsChanged"), sentBefore)),
    "previewing a pose posts no editsChanged or partsChanged — it never writes geometry or a sidecar"
  );

  await page.selectOption("#pose-select", "Tilted");
  await sleep(400);
  assert((await page.inputValue("#pose-select")) === "Tilted", "switching poses selects the new one");
  const tilted = await shot();
  assert((await difference(lifted, tilted)) > 500, "switching to another pose replaces the previous transform from the pristine base");

  await page.selectOption("#pose-select", "");
  await sleep(400);
  const restored = await shot();
  const residual = await difference(assembled, restored);
  assert(residual < 200, `choosing Assembled restores the original view (${residual} residual changed pixels)`);
  assert((await page.inputValue("#pose-select")) === "", "the picker returns to Assembled");

  await post(page, { type: "namedPoses", poses: [] });
  await sleep(200);
  const after = await boxState();
  assert(after.hidden === true && after.rendered === false, "clearing named poses hides the picker again");
});

test("sketch panel: sketch curves show trim/extend controls even without constraints, and constraints enable Solve", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const state = () =>
    page.evaluate(() => {
      const panel = document.getElementById("sketch-panel");
      const button = (id) => document.getElementById(id);
      return {
        hidden: panel?.hidden ?? null,
        body: document.getElementById("sketch-body")?.textContent ?? "",
        trimDisabled: button("sketch-trim")?.disabled ?? null,
        extendDisabled: button("sketch-extend")?.disabled ?? null,
        endDisabled: button("sketch-end")?.disabled ?? null,
        solveDisabled: button("sketch-solve")?.disabled ?? null,
        dimDisabled: button("sketch-dimension")?.disabled ?? null,
        dimValue: button("sketch-dim-value") !== null && button("sketch-dim-variable") !== null,
        dimRendered: button("sketch-dim-row")?.offsetParent !== null,
        drawRendered: button("sketch-draw-row")?.offsetParent !== null,
        underlayRendered: button("sketch-underlay-row")?.offsetParent !== null,
        endOptions: [...(button("sketch-end")?.options ?? [])].map((o) => o.value),
      };
    });
  const before = await state();
  assert(before.hidden === true, "no constraints and no sketch curves keeps the sketch panel hidden");

  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 0, kind: "addLine" }, { op: 1, kind: "addArc" }] });
  await sleep(100);
  const curves = await state();
  assert(curves.hidden === false, "sketch curves show the sketch panel without constraints");
  assert(/2 sketch curve\(s\).*Trim or Extend/.test(curves.body), `the panel explains trim/extend selection (got ${JSON.stringify(curves.body)})`);
  assert(eq(curves.endOptions, ["start", "end"]), "the end selector offers start and end");
  assert(curves.trimDisabled === false && curves.extendDisabled === false && curves.endDisabled === false, "trim/extend controls are enabled when curves exist");
  assert(curves.solveDisabled === true, "Solve stays disabled with no constraints");
  assert(curves.dimDisabled === false && curves.dimValue === true, "the Dimension controls exist and enable with sketch curves");
  assert(curves.dimRendered === true, "the Dimension row renders when sketch curves exist");
  assert(curves.drawRendered === false && curves.underlayRendered === false, "draw/underlay rows stay genuinely hidden without canDraw");

  await post(page, {
    type: "sketchState",
    constraints: [{ index: 0, description: "fixed op0.start" }],
    report: null,
    skipped: [],
    curves: [{ op: 0, kind: "addLine" }, { op: 1, kind: "addArc" }],
  });
  await sleep(100);
  const constrained = await state();
  assert(constrained.hidden === false && constrained.solveDisabled === false, "constraints enable Solve alongside trim/extend");
  assert(constrained.body.includes("0: fixed op0.start"), "the constraint row is listed in the panel");

  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [] });
  await sleep(100);
  assert((await state()).hidden === true, "clearing constraints and sketch curves hides the panel again");
});

test("sketch panel: Dimension posts a variable-bound request over the selected sketch line", async (page) => {
  await populate(page);
  const geom = fixture("geometry");
  const firstEdge = geom.edges[0]?.edgeId ?? "edge-0";
  await post(page, {
    type: "edits",
    ops: [{ op: "addLine", start: [0, 0, 0], end: [5, 0, 0] }],
    variables: [],
    bakedThrough: 0,
  });
  await post(page, { ...geom, sketchEntities: [{ op: 0, faceIds: [], edgeIds: [firstEdge] }] });
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 0, kind: "addLine" }] });
  await sleep(250);
  // Select the sketch line through the Browser's sketch row (Line mode).
  await openBrowser(page);
  await page.click("#browser-expand-all");
  await page.evaluate(() => document.querySelector('[data-id="sketch:op:0"] .tree-row')?.click());
  await sleep(150);
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 0, kind: "addLine" }] });
  await sleep(100);

  // Empty value: no request is posted, and the status explains.
  await page.evaluate(() => {
    document.getElementById("sketch-dim-value").value = "";
    document.getElementById("sketch-dim-variable").value = "";
    document.getElementById("sketch-dimension").click();
  });
  await sleep(100);
  const noRequest = await page.evaluate(() => (window.__sent ?? []).some((m) => m.type === "sketchDimensionRequest"));
  assert(noRequest === false, "an empty dimension value posts no request");
  assert(/Enter a dimension value/.test(await page.evaluate(() => document.getElementById("status")?.textContent ?? "")), "the status explains the missing value");

  await page.evaluate(() => {
    document.getElementById("sketch-dim-value").value = "20";
    document.getElementById("sketch-dim-variable").value = "W";
    document.getElementById("sketch-dimension").click();
  });
  await sleep(150);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sketchDimensionRequest").at(-1) ?? null);
  assert(req?.request?.kind === "distance" && req.request.value === "20" && req.request.variable === "W", `Dimension posts a distance request with value + variable (got ${JSON.stringify(req)})`);
  assert(req?.request?.a?.op === 0 && req.request.a.at === "start" && req.request.b?.op === 0 && req.request.b.at === "end",
    `the selected sketch line becomes the start/end distance operand (got ${JSON.stringify(req?.request)})`);
  assert(await page.evaluate(() => document.getElementById("sketch-dimension").disabled) === true, "posting a dimension disables the button while waiting for the host");
});

test("sketch panel: From face redraws the selected flat face and selects the new curves", async (page) => {
  await populate(page);
  const geom = fixture("geometry"), edges = geom.edges.slice(0, 3).map((e) => e.edgeId);
  await post(page, geom);
  await openAdvanced(page);
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [], canDraw: true });
  await sleep(200);
  const asked = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sketchFromFaceRequest"));
  const status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  const shown = await page.evaluate(() => document.getElementById("sketch-face-row").offsetParent !== null);
  assert(shown, "the row shows for a model with exact surfaces, before there is any sketch");
  await page.evaluate(() => document.getElementById("sketch-face").click());
  assert((await asked()).length === 0 && /Select one flat face first/.test(await status()), `without a face it says what to do (got "${await status()}")`);

  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(200);
  const picked = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "selectionChanged").at(-1)?.sample.map((e) => e.entityId) ?? []);
  const [face] = await picked();
  await page.evaluate(() => document.getElementById("sketch-face").click());
  await sleep(50);
  const first = await asked();
  assert(eq(first, [{ type: "sketchFromFaceRequest", face, dimensions: true }]), `it asks for the selected face with its dimensions (got ${JSON.stringify(first)})`);
  assert(await page.evaluate(() => document.getElementById("sketch-face").disabled), "the button waits for the answer");

  await post(page, { type: "sketchFromFaceResult", ops: [4, 5] });
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 4, kind: "addLine" }], canDraw: true });
  await post(page, { ...geom, sketchEntities: [{ op: 3, faceIds: [], edgeIds: [edges[0]] }, { op: 4, faceIds: [], edgeIds: [edges[1]] }, { op: 5, faceIds: [], edgeIds: [edges[2]] }] });
  const sent = await page.waitForFunction(() => {
    const ids = (window.__sent ?? []).filter((m) => m.type === "selectionChanged").at(-1)?.sample.map((e) => e.entityId) ?? [];
    return ids.some((id) => id.startsWith("edge-")) && ids;
  }, null, { timeout: 5000 }).then((h) => h.jsonValue(), picked);
  assert(eq([...sent].sort(), [edges[1], edges[2]].sort()), `only the curves of the new sketch are selected (got ${sent})`);
  assert(!(await page.evaluate(() => document.getElementById("sketch-face").disabled)), "the button is free again");
});

test("sketch panel: Use edge takes the selected edges, and a dimension from a circle to one is a distance", async (page) => {
  await populate(page);
  const geom = fixture("geometry"), edges = geom.edges.slice(0, 3).map((e) => e.edgeId);
  const edgeRef = { edge: edges[0], origin: [0, 0, 10], normal: [0, 0, 1], at: [[100, 0, 10], [100, 60, 10]], of: "m" };
  const ops = [
    { op: "addBox", center: [50, 30, 5], size: [100, 60, 10] },
    { op: "addLine", start: [100, 0, 10], end: [100, 60, 10], guide: true, edgeRef },
    { op: "addCircleProfile", center: [84, 27, 10], normal: [0, 0, 1], radius: 5 },
  ];
  const state = { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 1, kind: "addLine" }, { op: 2, kind: "addCircleProfile" }], canDraw: true };
  await post(page, { type: "edits", ops, variables: [], bakedThrough: 0 });
  await openAdvanced(page);
  await post(page, state);
  const sent = (type) => page.evaluate((t) => (window.__sent ?? []).filter((m) => m.type === t), type), status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  await page.evaluate(() => document.getElementById("sketch-edge").click());
  assert((await sent("sketchUseEdgeRequest")).length === 0 && /Select one or more straight or round edges first/.test(await status()), `without an edge it says what to do (got "${await status()}")`);
  const row = await page.evaluate(() => [...document.querySelectorAll(".edit-row, .edits-row, #edits-list > *")].map((e) => e.textContent).find((t) => /Line/.test(t ?? "")) ?? "");
  assert(row.includes(`(${edges[0]})`), `the history names the edge that the line follows (got "${row}")`);

  /** Selects the edges of these ops, as the answer of the host does. */
  const select = async (...list) => {
    await post(page, { type: "sketchFromFaceResult", ops: list });
    await post(page, { ...geom, sketchEntities: [{ op: 1, faceIds: [], edgeIds: [edges[1]] }, { op: 2, faceIds: [], edgeIds: [edges[2]] }] });
    await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "selectionChanged").at(-1)?.sample.length === n, list.length, { timeout: 5000 });
    await post(page, state);
    await sleep(50);
  };
  await select(1, 2);
  await page.evaluate(() => document.getElementById("sketch-edge").click());
  const asked = await sent("sketchUseEdgeRequest");
  assert(asked.length === 1 && eq([...asked[0].edges].sort(), [edges[1], edges[2]].sort()) && !("planeId" in asked[0]), `it asks for the selected edges, on the plane of the sketch (got ${JSON.stringify(asked)})`);
  assert(await page.evaluate(() => document.getElementById("sketch-edge").disabled), "the button waits for the answer");
  await post(page, state);
  const dimension = async () => {
    await page.evaluate(() => { document.getElementById("sketch-dim-value").value = "10"; document.getElementById("sketch-dimension").click(); });
    await sleep(100);
    return (await sent("sketchDimensionRequest")).at(-1)?.request;
  };
  const want = { kind: "pointLineDistance", a: { op: 2, at: "center" }, line: { op: 1 }, value: "10" };
  assert(eq(await dimension(), want), `a line and a circle give the distance from its centre (got ${JSON.stringify(await dimension())})`);
});

test("edits: a sketch that follows its variable takes new numbers and keeps what was undone", async (page) => {
  await populate(page);
  const line = (x) => ({ op: "addLine", start: [x, 0, 0], end: [x, 60, 0] }), edits = (ops, more = {}) => post(page, { type: "edits", ops, variables: [{ name: "L", expr: "100" }, { name: "gap", expr: "10" }], bakedThrough: 0, ...more });
  const sent = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged")), last = async () => (await sent()).at(-1)?.ops;
  /** As the host does: with the number of changes that it has seen. */
  const follow = async (x, seen = undefined) => { await edits([line(x)], { followed: seen ?? (await sent()).length }); await sleep(150); };
  await edits([line(100)]);
  await openAdvanced(page);
  await blurAll(page);
  await typeCommand(page, 'addSphere {"center":[10,0,0],"radius":2}');
  await blurAll(page);
  await page.keyboard.press("Control+Z");
  await sleep(150);
  assert((await lastHistory(page)).canRedo === true, "one edit is undone");

  // The answer to a changed variable arrives while the next one is being typed.
  const typed = () => page.evaluate(() => { const el = document.activeElement; return [el?.value, el?.isConnected]; });
  await page.evaluate(() => { const f = [...document.querySelectorAll("#variables-body input")].find((i) => i.value === "10"); f.focus(); f.value = "12"; });
  await follow(140);
  assert(eq(await typed(), ["12", true]), `a variable that is being typed stays as it is (got ${JSON.stringify(await typed())})`);
  await page.evaluate(() => { document.activeElement.value = "10"; });
  await blurAll(page);

  await page.keyboard.press("Control+Y");
  await sleep(150);
  assert(eq((await last()).map((o) => o.op), ["addLine", "addSphere"]) && (await last())[0].start[0] === 140, `it can still be redone, on the new numbers (got ${JSON.stringify(await last())})`);
  await follow(170);
  await page.keyboard.press("Control+Z");
  await sleep(150);
  assert((await last())[0].start[0] === 140, "numbers for a list of another length are not taken");
  await follow(200, (await sent()).length - 1);
  await page.keyboard.press("Control+Y");
  await sleep(150);
  assert((await last())[0].start[0] === 140, "nor are numbers from before the last change of this window");
});

test("sketch draw: click-to-place posts plane-projected requests with inferred-snap tolerance and saved-plane selection", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await post(page, {
    type: "sketchState",
    constraints: [],
    report: null,
    skipped: [],
    curves: [],
    canDraw: true,
  });
  await post(page, {
    type: "planes",
    planes: [{ id: "plane-0", name: "Top plane", point: [0, 0, 10], normal: [0, 0, 1], derivedFrom: "entered" }],
  });
  await sleep(200);
  const panel = await page.evaluate(() => {
    const draw = document.getElementById("sketch-draw-row");
    const underlay = document.getElementById("sketch-underlay-row");
    const plane = document.getElementById("sketch-plane");
    return {
      panelHidden: document.getElementById("sketch-panel")?.hidden ?? null,
      drawHidden: draw?.hidden ?? null,
      drawRendered: !!draw && draw.offsetParent !== null,
      underlayRendered: !!underlay && underlay.offsetParent !== null,
      dimRendered: document.getElementById("sketch-dim-row")?.offsetParent !== null,
      tools: [...(document.getElementById("sketch-draw-tool")?.options ?? [])].map((o) => o.value),
      planes: [...(plane?.options ?? [])].map((o) => ({ value: o.value, text: o.textContent })),
    };
  });
  assert(panel.panelHidden === false && panel.drawHidden === false && panel.drawRendered && panel.underlayRendered, `canDraw shows the Sketch panel draw and reference-image rows (got ${JSON.stringify(panel)})`);
  assert(panel.dimRendered === false, `the Dimension row stays genuinely hidden when there are no sketch curves (got ${JSON.stringify(panel)})`);
  assert(eq(panel.tools, ["none", "drag", "point", "line", "circle", "rectangle", "threePointArc", "arc", "spline"]), `the sketch tool picker lists every click-to-place/drag tool (got ${JSON.stringify(panel.tools)})`);
  assert(eq(panel.planes.map((x) => x.value), ["xy", "plane-0"]) && panel.planes[1].text === "Top plane", `saved construction planes populate the sketch plane picker (got ${JSON.stringify(panel.planes)})`);

  const box = await viewportBox(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const requests = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sketchCreateRequest"));
  const status = () => page.evaluate(() => document.getElementById("status")?.textContent ?? "");

  await page.selectOption("#sketch-draw-tool", "point");
  await sleep(100);
  assert(/Sketch point: click on the sketch plane/.test(await status()), `selecting Point shows its click-to-place hint (got ${JSON.stringify(await status())})`);
  await page.mouse.click(cx, cy);
  await page.waitForFunction(() => (window.__sent ?? []).some((m) => m.type === "sketchCreateRequest"));
  let reqs = await requests();
  let req = reqs.at(-1)?.request;
  assert(req?.tool === "point" && req.points?.length === 1 && req.plane?.normal?.[2] === 1 && req.tolerance > 0, `Point posts one world-space point on the selected plane with a snap tolerance (got ${JSON.stringify(req)})`);

  // Saved plane selection drives both tool and underlay plane.
  await page.selectOption("#sketch-plane", "plane-0");
  await sleep(100);
  await page.selectOption("#sketch-draw-tool", "line");
  await page.mouse.click(cx - 40, cy);
  await page.mouse.click(cx + 40, cy + 20);
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "sketchCreateRequest").length >= n, reqs.length + 1);
  reqs = await requests();
  req = reqs.at(-1)?.request;
  assert(req?.tool === "line" && req.points?.length === 2 && eq(req.plane, { origin: [0, 0, 10], normal: [0, 0, 1] }), `Line posts two points on the saved Top plane (got ${JSON.stringify(req)})`);

  // Escape cancels an incomplete click-to-place gesture without posting.
  await page.selectOption("#sketch-draw-tool", "rectangle");
  const beforeEsc = reqs.length;
  await page.mouse.click(cx, cy);
  await sleep(100);
  await page.keyboard.press("Escape");
  await sleep(100);
  assert(/Sketch gesture cancelled/.test(await status()), `Escape cancels the pending rectangle gesture (got ${JSON.stringify(await status())})`);
  assert((await requests()).length === beforeEsc, "the cancelled gesture posts no create request");

  // 3-Pt Arc posts three clicks as one sketchCreateRequest.
  await page.selectOption("#sketch-draw-tool", "threePointArc");
  await page.mouse.click(cx - 40, cy);
  await page.mouse.click(cx, cy - 30);
  await page.mouse.click(cx + 40, cy);
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "sketchCreateRequest").length >= n, reqs.length + 1);
  reqs = await requests();
  req = reqs.at(-1)?.request;
  assert(req?.tool === "threePointArc" && req.points?.length === 3, `3-Pt Arc posts three points (got ${JSON.stringify(req)})`);

  // Arc (C-S-E) posts three clicks (center, start, end).
  await page.selectOption("#sketch-draw-tool", "arc");
  await page.mouse.click(cx, cy);
  await page.mouse.click(cx + 40, cy);
  await page.mouse.click(cx, cy - 40);
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "sketchCreateRequest").length >= n, reqs.length + 1);
  reqs = await requests();
  req = reqs.at(-1)?.request;
  assert(req?.tool === "arc" && req.points?.length === 3, `Arc (C-S-E) posts three points (got ${JSON.stringify(req)})`);

  // Spline collects multiple clicks and commits on Enter.
  await page.selectOption("#sketch-draw-tool", "spline");
  await page.mouse.click(cx - 40, cy);
  await page.mouse.click(cx, cy - 25);
  await page.mouse.click(cx + 40, cy + 10);
  await page.keyboard.press("Enter");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "sketchCreateRequest").length >= n, reqs.length + 1);
  reqs = await requests();
  req = reqs.at(-1)?.request;
  assert(req?.tool === "spline" && req.points?.length === 3, `Spline commits three points on Enter (got ${JSON.stringify(req)})`);

  // Escape cancels a pending spline gesture without posting.
  const beforeSplineEsc = reqs.length;
  await page.mouse.click(cx - 20, cy);
  await page.mouse.click(cx + 20, cy);
  await page.keyboard.press("Escape");
  await sleep(100);
  assert(/Sketch gesture cancelled/.test(await status()), `Escape cancels the pending spline gesture (got ${JSON.stringify(await status())})`);
  assert((await requests()).length === beforeSplineEsc, "cancelled spline posts no create request");

  // Corner fillet/chamfer row is present with mode, size, and apply controls.
  const cornerRow = await page.evaluate(() => ({
    row: !!document.getElementById("sketch-corner-row"),
    mode: !!document.getElementById("sketch-corner-mode"),
    size: !!document.getElementById("sketch-corner-size"),
    apply: !!document.getElementById("sketch-corner-apply"),
  }));
  assert(cornerRow.row && cornerRow.mode && cornerRow.size && cornerRow.apply, `Corner fillet/chamfer controls are rendered (got ${JSON.stringify(cornerRow)})`);

  await page.selectOption("#sketch-draw-tool", "none");
  await sleep(100);
});

test("sketch drag: viewer drag previews locally inside the 16 ms frame budget and posts one solver request on release", async (page) => {
  await populate(page);
  const geom = fixture("geometry");
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of geom.meshes) {
    const buf = Buffer.from(mesh.positions, "base64");
    const f = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    for (let i = 0; i < f.length; i += 3) {
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], f[i + k]); max[k] = Math.max(max[k], f[i + k]); }
    }
  }
  const center = min.map((v, i) => (v + max[i]) / 2);
  const ops = [{ op: "addLine", start: center, end: [center[0] + 2, center[1], center[2]] }];
  await post(page, { type: "edits", ops, variables: [], bakedThrough: 0 });
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [{ op: 0, kind: "addLine" }], canDraw: true });
  await openAdvanced(page);
  await page.selectOption("#sketch-draw-tool", "drag");
  await sleep(150);
  const box = await viewportBox(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await sleep(150);
  const dragging = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/Dragging op0\.start/.test(dragging), `clicking the projected sketch start vertex starts a drag (got ${JSON.stringify(dragging)})`);

  const timings = await page.evaluate(([x, y]) => {
    const canvas = document.querySelector("#app canvas:last-of-type");
    const out = [];
    for (let i = 1; i <= 25; i++) {
      const ev = new PointerEvent("pointermove", { clientX: x + i * 3, clientY: y + i * 1.5, button: 0, buttons: 1, pointerId: 1, bubbles: true, cancelable: true });
      const t0 = performance.now();
      canvas.dispatchEvent(ev);
      out.push(performance.now() - t0);
    }
    return out;
  }, [cx, cy]);
  const sorted = [...timings].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const maxMs = Math.max(...timings);
  assert(median < 16, `local drag preview stays inside the 16 ms handles budget (median ${median.toFixed(2)} ms, max ${maxMs.toFixed(2)} ms over ${timings.length} moves)`);
  await page.mouse.move(cx + 48, cy + 24);
  await sleep(80);
  await page.mouse.up();
  await page.waitForFunction(() => (window.__sent ?? []).some((m) => m.type === "sketchSolveRequest"));
  const solveReqs = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "sketchSolveRequest"));
  assert(solveReqs.length === 1, `one drag release posts exactly one solver request (got ${solveReqs.length})`);
  const drag = solveReqs[0].drag;
  assert(drag?.at?.op === 0 && drag.at.at === "start" && Array.isArray(drag.target) && drag.target.length === 3, `the solver request carries at: {op,at} and a 3-D target (got ${JSON.stringify(drag)})`);
  const moved = Math.hypot(drag.target[0] - center[0], drag.target[1] - center[1], drag.target[2] - center[2]);
  assert(moved > 0.2, `the drag target actually followed the pointer (moved ${moved.toFixed(3)} model units)`);
  await page.selectOption("#sketch-draw-tool", "none");
});

test("sketch underlay: reference image loads session-only, scales and clears from the sketch panel", async (page) => {
  await populate(page);
  await openAdvanced(page);
  await post(page, { type: "sketchState", constraints: [], report: null, skipped: [], curves: [], canDraw: true });
  await sleep(150);
  const shot = async () => (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const difference = async (a, b) =>
    page.evaluate(async ([a64, b64]) => {
      const load = async (x) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${x}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = await Promise.all([load(a64), load(b64)]);
      let changed = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 12) changed++;
      }
      return changed;
    }, [a, b]);
  const before = await shot();
  await page.click("#sketch-underlay-load");
  await page.waitForFunction(() => (window.__sent ?? []).some((m) => m.type === "sketchUnderlayRequest"));
  const request = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "sketchUnderlayRequest"));
  assert(typeof request?.requestId === "string", "Reference image… posts a sketchUnderlayRequest with a request id");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#ff0000"/></svg>`;
  await post(page, { type: "sketchUnderlayResult", requestId: request.requestId, name: "ref.svg", mime: "image/svg+xml", dataBase64: Buffer.from(svg, "utf8").toString("base64") });
  await sleep(500);
  const loadedText = await page.evaluate(() => document.getElementById("sketch-underlay-status")?.textContent ?? "");
  assert(loadedText.includes("Reference: ref.svg"), `the loaded image is named in the panel (got ${JSON.stringify(loadedText)})`);
  assert(await page.evaluate(() => document.getElementById("sketch-underlay-clear")?.disabled) === false, "Clear image enables once an underlay is loaded");
  const during = await shot();
  const painted = await difference(before, during);
  assert(painted > 500, `the reference underlay paints on the sketch plane (${painted} changed pixels)`);
  await page.evaluate(() => {
    const w = document.getElementById("sketch-underlay-width");
    w.value = "40";
    w.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(250);
  const resized = await shot();
  assert((await difference(during, resized)) > 100, "changing Width mm rescales the underlay on the plane");
  await page.click("#sketch-underlay-clear");
  await sleep(300);
  assert(await page.evaluate(() => document.getElementById("sketch-underlay-clear")?.disabled) === true, "Clear disables itself after clearing");
  assert((await page.evaluate(() => document.getElementById("sketch-underlay-status")?.textContent ?? "")) === "", "clearing empties the underlay status line");
  const cleared = await shot();
  assert((await difference(before, cleared)) < 200, "clearing the underlay restores the view");
});

test("joints: the Parts picker scrubs a stored joint across its limits display-only and restores Assembled", async (page) => {
  await populate(page);
  const boxState = () =>
    page.evaluate(() => {
      const box = document.getElementById("joints-box");
      const sel = document.getElementById("joint-select");
      const range = document.getElementById("joint-value");
      return {
        hidden: box?.hidden ?? null,
        rendered: !!box && box.offsetParent !== null,
        options: sel ? [...sel.options].map((o) => o.textContent) : [],
        value: sel?.value ?? null,
        rangeDisabled: range?.disabled ?? null,
        rangeMin: range?.min ?? null,
        rangeMax: range?.max ?? null,
        rangeValue: range?.value ?? null,
        label: document.getElementById("joint-value-label")?.textContent ?? null,
      };
    });
  const before = await boxState();
  assert(before.hidden === true && before.rendered === false, `no stored joints hides the joint picker (got ${JSON.stringify(before)})`);

  await post(page, {
    type: "joints",
    joints: [{ name: "Hinge", type: "revolute", part: "Body", axisPoint: [0, 0, 0], axisDir: [0, 0, 1], min: 0, max: 90 }],
  });
  await sleep(250);
  const shown = await boxState();
  assert(shown.hidden === false && shown.rendered === true, "stored joints show the joint picker");
  assert(eq(shown.options, ["Assembled", "Hinge"]) && shown.value === "" && shown.rangeDisabled === true, `the picker lists Assembled plus every joint (got ${JSON.stringify(shown)})`);

  const sentBefore = await page.evaluate(() => (window.__sent ?? []).length);
  const shot = async () =>
    (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const difference = async (a, b) =>
    page.evaluate(async ([a64, b64]) => {
      const load = async (x) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${x}`)).blob());
        const c = document.createElement("canvas");
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = await Promise.all([load(a64), load(b64)]);
      let changed = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 12) changed++;
      }
      return changed;
    }, [a, b]);

  const assembled = await shot();
  await page.selectOption("#joint-select", "Hinge");
  await sleep(400);
  const startStatus = await page.textContent("#status");
  assert(/Previewing joint "Hinge" at 0° — 1 part\(s\) moved, display only/.test(startStatus ?? ""), `choosing a joint previews it at its lower limit with a display-only status (got ${JSON.stringify(startStatus)})`);
  const controls = await boxState();
  assert(controls.rangeDisabled === false && controls.rangeMin === "0" && controls.rangeMax === "90" && controls.rangeValue === "0" && controls.label === "0°", `the joint range adopts the joint limits (got ${JSON.stringify(controls)})`);
  await page.evaluate(() => {
    const range = document.getElementById("joint-value");
    range.value = "90";
    range.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await sleep(400);
  const rotatedStatus = await page.textContent("#status");
  assert(/Previewing joint "Hinge" at 90° — 1 part\(s\) moved, display only/.test(rotatedStatus ?? ""), `scrubbing the range previews the new joint angle (got ${JSON.stringify(rotatedStatus)})`);
  const rotated = await shot();
  const movedPixels = await difference(assembled, rotated);
  assert(movedPixels > 500, `scrubbing the joint actually moves the joint's solid in the viewport (${movedPixels} changed pixels)`);
  assert(
    !(await page.evaluate((n) => (window.__sent ?? []).slice(n).some((m) => m.type === "editsChanged" || m.type === "partsChanged"), sentBefore)),
    "previewing a joint posts no editsChanged or partsChanged — it never writes geometry or a sidecar"
  );

  await page.selectOption("#joint-select", "");
  await sleep(400);
  const restored = await shot();
  const residual = await difference(assembled, restored);
  assert(residual < 200, `choosing Assembled restores the original view (${residual} residual changed pixels)`);
  const after = await boxState();
  assert(after.value === "" && after.rangeDisabled === true && after.label === "—", `Assembled disables the range and resets the readout (got ${JSON.stringify(after)})`);

  await post(page, { type: "joints", joints: [] });
  await sleep(200);
  const hiddenAgain = await boxState();
  assert(hiddenAgain.hidden === true && hiddenAgain.rendered === false, "clearing stored joints hides the joint picker again");
});

test("parts: the panel hugs its rows instead of leaving an empty gap", async (page) => {
  await populate(page);
  const m = await page.evaluate(() => {
    const panel = document.getElementById("parts-panel").getBoundingClientRect();
    const head = document.getElementById("parts-header").getBoundingClientRect();
    const rows = [...document.querySelectorAll("#parts-body .part-row")].map((r) => r.getBoundingClientRect());
    const rowsH = rows.reduce((a, r) => a + r.height, 0);
    return { panel: panel.height, head: head.height, rowsH, n: rows.length };
  });
  assert(m.n >= 3, `precondition: three parts (got ${m.n})`);
  // Header + rows, with generous allowance for borders and the list's own padding —
  // the failure being pinned is a panel that is HUNDREDS of pixels taller than that.
  assert(m.panel <= m.head + m.rowsH + 40, `Parts is as tall as its content, not the spare column (panel ${m.panel.toFixed(0)}px vs header+rows ${(m.head + m.rowsH).toFixed(0)}px)`);
});

test("edits body: Variables + New is a ghost button, and the tabs are segmented tracks", async (page) => {
  await populate(page);
  const st = await page.evaluate(() => {
    const bg = (el) => getComputedStyle(el).backgroundColor;
    const isClear = (c) => c === "rgba(0, 0, 0, 0)" || c === "transparent";
    const active = document.querySelector(".edits-tab.active");
    const idle = document.querySelector(".edits-tab:not(.active)");
    const btn = document.getElementById("variables-add");
    const track = document.querySelector(".edits-tabs");
    return {
      addClear: isClear(bg(btn)),
      addBorder: getComputedStyle(btn).borderTopWidth,
      idleClear: isClear(bg(idle)),
      activeBg: bg(active),
      trackBg: bg(track),
      // a solid VS Code button blue would equal the primary button's colour
      primaryBg: bg(document.getElementById("parts-new")),
    };
  });
  assert(st.addClear && st.addBorder !== "0px", `Variables + New is transparent with a thin border, not a browser-default white button (bg clear ${st.addClear}, border ${st.addBorder})`);
  assert(st.idleClear, "an inactive tab is transparent inside the track");
  assert(st.activeBg !== st.primaryBg, `the active tab is a lifted segment, not the solid primary-button blue (${st.activeBg} vs ${st.primaryBg})`);
  assert(st.trackBg !== "rgba(0, 0, 0, 0)", "the tabs sit on an inset track");
});

test("FE Mesh: a Part size reads to three figures, with no locale comma", async (page) => {
  await populate(page);
  const vals = await page.evaluate(() =>
    [...document.querySelectorAll("#meshing-part-sizes .meshing-part-size")].map((i) => ({ v: i.value, type: i.type, tip: i.title }))
  );
  assert(vals.length === 3, `three Part size fields (got ${vals.length})`);
  assert(vals.every((x) => x.type === "text"), "they are text fields — a number input renders through the OS locale");
  const sized = vals.find((x) => x.v !== "");
  assert(sized && sized.v === "4.02", `the sized part shows 3 significant figures with a dot (got ${JSON.stringify(sized)})`);
  assert(sized.tip.includes("4.0231"), "the exact stored value stays available in the tooltip");
  assert(vals.every((x) => !x.v.includes(",")), "no value contains a locale comma");
});

test("dock: the collapse control sits at the end of the bar, after the overflow button", async (page) => {
  await populate(page);
  const m = await page.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect();
    const toggle = r("vc-toggle");
    const more = r("vc-more");
    const modes = [...document.querySelectorAll(".display-mode-btn .toolbar-icon")].map((e) => e.offsetParent !== null);
    return { toggleLeft: toggle.left, moreRight: more.right, modesShowIcon: modes.some(Boolean), modeCount: modes.length };
  });
  assert(m.toggleLeft >= m.moreRight - 1, `the collapse control follows ⋯ (toggle left ${m.toggleLeft.toFixed(0)}, ⋯ right ${m.moreRight.toFixed(0)})`);
  assert(m.modeCount === 7 && !m.modesShowIcon, "the display modes are text-only segments");
  await page.click("#vc-toggle");
  await sleep(80);
  const collapsedRendered = await page.evaluate(() => document.getElementById("vc-toggle").offsetParent !== null);
  assert(collapsedRendered, "the collapse control is still reachable once the bar is collapsed");
});

test("toolbar: sidebar-sized type and line glyphs on the buttons", async (page) => {
  await populate(page);
  const m = await page.evaluate(() => {
    const fs = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
    return {
      toolbar: fs("#toolbar"),
      side: fs("#side"),
      fitGlyph: document.querySelectorAll("#fit .ui-glyph svg").length,
      viewGlyphs: document.querySelectorAll("#view-menu .ui-glyph svg").length,
      fitIcon: document.querySelectorAll("#fit .toolbar-icon").length,
      h: document.getElementById("fit").getBoundingClientRect().height,
    };
  });
  assert(m.toolbar <= m.side + 1, `the toolbar is no larger than the sidebar's type (toolbar ${m.toolbar}px, sidebar ${m.side}px) — it used to inherit the browser's 16px`);
  assert(m.fitGlyph === 1 && m.fitIcon === 0, "Fit uses the line glyph, not the generated icon");
  assert(m.viewGlyphs === 2, "a trigger carries its own glyph and a chevron");
  assert(m.h >= 26 && m.h <= 32, `toolbar buttons are a compact 28px (got ${m.h})`);
});


/**
 * Chrome redesign, pass 5 — the last gaps to the mockup. Rendered state, not class names.
 */
test("glyphs: line glyphs inherit the theme text colour in dark, light and both high-contrast themes", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const read = () =>
    page.evaluate(() => {
      const one = (sel) => {
        const svg = document.querySelector(sel);
        const mark = svg?.querySelector("path, circle, rect");
        const host = svg?.closest("button, .panel-icon, .ui-glyph") ?? svg;
        if (!svg || !mark || !host) return null;
        return {
          color: getComputedStyle(host).color,
          svgColor: getComputedStyle(svg).color,
          stroke: getComputedStyle(mark).stroke,
        };
      };
      return { fit: one("#fit .ui-glyph svg"), tile: one("#advanced-icon .ui-glyph svg") };
    });
  const seen = new Set();
  const foreground = {
    "vscode-dark": "#e6e6e6",
    "vscode-light": "#1f1f1f",
    "vscode-high-contrast": "#ffffff",
    "vscode-high-contrast vscode-high-contrast-light": "#000000",
  };
  for (const [theme, fg] of Object.entries(foreground)) {
    await page.evaluate((c) => document.body.style.setProperty("--vscode-foreground", c), fg);
    await setTheme(page, theme);
    const r = await read();
    for (const [label, g] of Object.entries(r)) {
      assert(g !== null, `${theme}: the ${label} line glyph is rendered`);
      assert(g.stroke === g.svgColor && g.svgColor === g.color, `${theme}: the ${label} glyph stroke follows the host text colour (${g.stroke} vs ${g.color})`);
    }
    seen.add(r.fit.color);
  }
  assert(seen.size === 4, `the glyph colour follows each theme's --vscode-foreground (saw ${seen.size} distinct colours)`);
  await page.evaluate(() => document.body.style.removeProperty("--vscode-foreground"));
  await setTheme(page, "vscode-dark");
});

test("selection: a selected Part-coloured face keeps its hue family, with a visible tint", async (page) => {
  await populate(page);
  await gridOff(page);
  // Nothing hovering over the model, no dock/pill/readout over the canvas.
  await setPanelHidden(page, true);
  const orange = (colors) => colors.find(([k]) => {
    const [r, g, b] = k.split(",").map(Number);
    return r > 150 && r > b + 60 && r >= g; // the fixture's orange Part, shaded
  });
  const before = await dominantColors(page, 12);
  const base = orange(before);
  assert(base, `precondition: an orange Part-coloured face is on screen (top colours ${JSON.stringify(before.slice(0, 4))})`);
  await setPanelHidden(page, false);

  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  // The big orange top face sits just off the viewport centre in the framed fixture.
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
  await sleep(400);
  assert(
    await page.evaluate(() => (window.__sent ?? []).some((m) => m.type === "entityFactsRequest")),
    "precondition: the click selected a face"
  );
  await page.mouse.move(box.x + 4, box.y + box.height - 4); // off the model
  await sleep(150);
  await setPanelHidden(page, true);
  const after = await dominantColors(page, 12);
  await setPanelHidden(page, false);

  const [br, , bb] = base[0].split(",").map(Number);
  const tinted = after.find(([k]) => {
    const [r, g, b] = k.split(",").map(Number);
    return !before.some(([bk]) => bk === k) && r > b && b > bb - 5 && r > br - 10;
  });
  assert(
    tinted,
    `a selected orange face stays orange-family (red still above blue) rather than turning lilac (before ${JSON.stringify(before.slice(0, 3))}, after ${JSON.stringify(after.slice(0, 4))})`
  );
  const [tr, , tb] = tinted[0].split(",").map(Number);
  assert(tb > bb, `and it is visibly tinted toward the accent (blue ${bb} -> ${tb})`);
  assert(tr > tb, `never past the point where blue overtakes red (red ${tr}, blue ${tb}) — the failure was a lilac (200,160,250)`);
});

test("selection: the Part-coloured face tint keeps its hue family in light and high-contrast themes too", async (page) => {
  for (const theme of ["vscode-light", "vscode-high-contrast"]) {
    if (theme !== "vscode-light") {
      await openHarness(page, new URL(page.url()).origin, { ribbon: false });
    }
    await populate(page);
    await setTheme(page, theme);
    await gridOff(page);
    await setPanelHidden(page, true);
    const orange = (colors) => colors.find(([k]) => {
      const [r, g, b] = k.split(",").map(Number);
      return r > 120 && r > b + 40 && r >= g;
    });
    const before = await dominantColors(page, 12);
    const base = orange(before);
    assert(base, `[${theme}] precondition: an orange Part-coloured face is on screen (top colours ${JSON.stringify(before.slice(0, 4))})`);
    await setPanelHidden(page, false);

    await enablePicking(page, "surface");
    await page.evaluate(() => (window.__sent.length = 0));
    const box = await viewportBox(page);
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
    await sleep(400);
    assert(
      await page.evaluate(() => (window.__sent ?? []).some((m) => m.type === "entityFactsRequest")),
      `[${theme}] precondition: the click selected a face`
    );
    await page.mouse.move(box.x + 4, box.y + box.height - 4);
    await sleep(150);
    await setPanelHidden(page, true);
    const after = await dominantColors(page, 12);
    await setPanelHidden(page, false);
    const [br, , bb] = base[0].split(",").map(Number);
    const tinted = after.find(([k]) => {
      const [r, g, b] = k.split(",").map(Number);
      return !before.some(([bk]) => bk === k) && r > b && b > bb - 5 && r > br - 20 && r >= g;
    });
    assert(tinted, `[${theme}] the selected orange face stays in its hue family (before ${JSON.stringify(before.slice(0, 3))}, after ${JSON.stringify(after.slice(0, 4))})`);
    const [tr, , tb] = tinted[0].split(",").map(Number);
    assert(tb >= bb - 1, `[${theme}] and is tinted toward the accent (blue ${bb} → ${tb})`);
    assert(tr >= tb, `[${theme}] never past lilac (red ${tr}, blue ${tb})`);
  }
  await setTheme(page, "vscode-dark");
});

test("dock and toolbar: a lifted grey display mode, a blue clip axis, and a divider", async (page) => {
  await populate(page);
  const m = await page.evaluate(() => {
    const bg = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const div = document.querySelector("#toolbar .tb-div");
    const fe = r("#meshing-toggle");
    const view = r("#view-menu");
    const d = div?.getBoundingClientRect();
    return {
      mode: bg(".display-mode-btn.active"),
      axis: bg(".clip-axis.active"),
      primary: bg("#parts-new"),
      divRendered: !!div && div.offsetParent !== null,
      divBetween: !!d && d.left >= fe.right - 1 && d.right <= view.left + 1,
    };
  });
  assert(m.mode !== m.primary, `the active display mode is not the solid button-blue (${m.mode} vs ${m.primary})`);
  assert(m.axis === m.primary, `the active clip axis keeps the button-blue (${m.axis} vs ${m.primary})`);
  assert(m.divRendered && m.divBetween, "a hairline divides the plain buttons from the menu triggers");
});

test("sidebar: a collapsed section stacks no double rule, and the Advanced card has its tile", async (page) => {
  await populate(page);
  await page.click("#edits-header > .panel-chevron");
  await sleep(100);
  const m = await page.evaluate(() => {
    const w = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
    const tile = document.getElementById("advanced-icon");
    const count = document.getElementById("advanced-count");
    return {
      collapsedBottom: w("#edits-header", "borderBottomWidth"),
      tileBg: getComputedStyle(tile).backgroundColor,
      tileW: tile.getBoundingClientRect().width,
      countBg: getComputedStyle(count).backgroundColor,
      countMono: getComputedStyle(count).fontFamily.toLowerCase().includes("mono") || getComputedStyle(count).fontFamily.includes("ui-monospace"),
    };
  });
  assert(m.collapsedBottom === "0px", `a collapsed header has no bottom border, so it cannot double the next section's rule (got ${m.collapsedBottom})`);
  assert(m.tileW >= 22 && m.tileBg !== "rgba(0, 0, 0, 0)", `the Advanced icon sits in a filled tile (width ${m.tileW}, bg ${m.tileBg})`);
  assert(m.countBg === "rgba(0, 0, 0, 0)", `the 5-of-7 badge is an outline, not a solid pill (bg ${m.countBg})`);
});


test("sidebar: every section header carries the same rounded icon tile, between chevron and title", async (page) => {
  await populate(page);
  await openAdvanced(page);
  const headers = await page.evaluate(() => {
    const ids = [
      "tree-header", "parts-header", "layers-header", "edits-header", "scad-header", "meshing-header", "advanced-header", "mass-header",
      "clash-header", "brep-health-header", "mesh-health-header", "region-fit-header", "primitives-header", "macros-header", "standard-parts-header",
    ];
    return ids.map((id) => {
      const h = document.getElementById(id);
      const chev = h?.querySelector(".panel-chevron");
      const icon = h?.querySelector(":scope > .panel-icon");
      const title = h?.querySelector(".panel-title");
      const b = icon?.getBoundingClientRect();
      return {
        id,
        present: !!h && !!icon,
        hasGlyph: !!icon?.querySelector("svg path, svg circle, svg rect"),
        ordered: !!chev && !!icon && !!title &&
          !!(chev.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          !!(icon.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING),
        ariaHidden: icon?.getAttribute("aria-hidden") === "true",
        // A source-gated section (Clash, Mesh Health, Region fit, Primitives) is
        // legitimately not rendered for some formats — size is only checked for a
        // tile that is actually on screen.
        rendered: !!icon && icon.offsetParent !== null,
        w: b?.width ?? 0,
        h: b?.height ?? 0,
        svgMarkup: icon?.innerHTML ?? "",
      };
    });
  });
  for (const x of headers) {
    assert(x.present, `#${x.id} has an icon tile`);
    assert(x.hasGlyph && x.ariaHidden, `#${x.id}'s tile holds a drawn glyph and is hidden from assistive tech (it is decoration — the title names the section)`);
    assert(x.ordered, `#${x.id}: chevron, then icon, then title`);
    if (x.rendered) assert(Math.abs(x.w - 22) < 0.6 && Math.abs(x.h - 22) < 0.6, `#${x.id}'s tile is the shared 22px (got ${x.w}x${x.h})`);
  }
  assert(headers.filter((x) => x.rendered).length >= 8, `most tiles are on screen for a B-rep document (rendered: ${headers.filter((x) => x.rendered).length})`);
  const glyphs = headers.map((x) => x.svgMarkup);
  assert(new Set(glyphs).size === glyphs.length, "every section has its OWN glyph — no two headers share an icon");
});


/**
 * Chrome redesign, pass 7 — the last visible gaps. Rendered state, not class names.
 */
test("FE Mesh: preset actions share the PRESET label's line, and the export row closes the panel", async (page) => {
  await populate(page);
  const m = await page.evaluate(() => {
    const r = (el) => el.getBoundingClientRect();
    const section = document.querySelector(".meshing-pair .meshing-section");
    const label = section.querySelector(".meshing-label");
    const actions = section.querySelector(".meshing-preset-actions");
    const apply = [...actions.querySelectorAll("button")].find((b) => b.textContent === "Apply");
    // The label's BOX stretches the whole column (a flex item in a column), so
    // horizontal collision is measured against its TEXT, via a Range.
    const range = document.createRange();
    range.selectNodeContents(label);
    const [l, a] = [range.getBoundingClientRect(), r(actions)];
    const overlapV = Math.min(l.bottom, a.bottom) - Math.max(l.top, a.top);
    const select = section.querySelector("select");
    const body = document.getElementById("meshing-body");
    const visibleKids = [...body.children].filter((c) => c.offsetParent !== null);
    return {
      overlapV, labelH: l.height,
      overlapH: Math.min(l.right, a.right) - Math.max(l.left, a.left),
      actionsAboveSelect: a.bottom <= r(select).top + 1,
      applyShown: apply.offsetParent !== null,
      lastId: visibleKids.at(-1)?.id ?? null,
      exportInside: !!document.getElementById("meshing-export-row")?.contains(document.getElementById("meshing-export")),
    };
  });
  assert(m.overlapV >= m.labelH * 0.5, `the actions sit on the PRESET label's line (vertical overlap ${m.overlapV.toFixed(1)}px of ${m.labelH.toFixed(1)}px)`);
  assert(m.overlapH <= 0, `and do not collide with the label (horizontal overlap ${m.overlapH.toFixed(1)}px)`);
  assert(m.actionsAboveSelect && m.applyShown, "above the select, still rendered and clickable");
  assert(m.lastId === "meshing-export-row" && m.exportInside, `the export row is the last thing in the panel body (last visible child: ${m.lastId})`);
});

test("FE Mesh size map: file pick round-trips clamped samples into options, shows provenance, handles stale/error/cancel, and clears", async (page) => {
  await populate(page);
  // Open the collapsed Advanced settings section.
  await page.evaluate(() => {
    const header = [...document.querySelectorAll("#meshing-body .meshing-section-header")].find((b) => /Advanced settings/.test(b.textContent ?? ""));
    header?.click();
  });
  await sleep(150);
  const status = () => page.evaluate(() => ({
    text: document.getElementById("meshing-size-map-status")?.textContent ?? "",
    title: document.getElementById("meshing-size-map-status")?.title ?? "",
    isError: document.getElementById("meshing-size-map-status")?.classList.contains("meshing-status-error") ?? false,
    pickDisabled: document.getElementById("meshing-size-map-pick")?.disabled ?? null,
    pickText: document.getElementById("meshing-size-map-pick")?.textContent ?? "",
    clearDisabled: document.getElementById("meshing-size-map-clear")?.disabled ?? null,
    rendered: (document.getElementById("meshing-size-map-pick")?.offsetParent ?? null) !== null,
  }));
  const initial = await status();
  assert(initial.rendered && initial.pickDisabled === false && initial.clearDisabled === true, `the size-map picker is rendered, enabled and clear disabled at zero samples (got ${JSON.stringify(initial)})`);

  // Pick → host request with the current options' bounds.
  await page.evaluate(() => { window.__sent.length = 0; });
  await page.click("#meshing-size-map-pick");
  await page.waitForFunction(() => (window.__sent ?? []).some((m) => m.type === "sizeMapFileRequest"), null, { timeout: 5000 });
  const req1 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "sizeMapFileRequest"));
  assert(typeof req1.requestId === "string" && req1.sizeMin === 0 && req1.sizeMax === 12.9313, `the request carries the document's Size min/Size max bounds (got ${JSON.stringify(req1)})`);
  assert((await status()).pickDisabled === true && (await status()).pickText === "Reading size map…", "the picker is busy while the host reads the file");

  // A stale reply is ignored.
  await post(page, { type: "sizeMapFileResult", requestId: "stale-id", ok: true, path: "/tmp/stale.vtk", field: "size", samples: 1, totalPoints: 1, sha256: "0".repeat(64), sizeField: [{ point: [0, 0, 0], size: 1 }], warnings: [] });
  await sleep(100);
  const stale = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").length);
  assert(stale === 0 && (await status()).pickText === "Reading size map…", "a stale sizeMapFileResult leaves the request busy and posts nothing");

  // An error surfaces under the row and re-enables the picker.
  await post(page, { type: "sizeMapFileResult", requestId: req1.requestId, ok: false, message: "size-field file declares no point_data arrays" });
  await sleep(100);
  const errored = await status();
  assert(errored.isError && /no point_data/.test(errored.text) && errored.pickDisabled === false, `an error is shown inline and the picker re-enables (got ${JSON.stringify(errored)})`);

  // Cancel dismisses quietly (no error, no options change).
  await page.click("#meshing-size-map-pick");
  await page.waitForFunction(() => (window.__sent ?? []).filter((m) => m.type === "sizeMapFileRequest").length >= 2, null, { timeout: 5000 });
  const req2 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "sizeMapFileRequest"));
  await post(page, { type: "sizeMapFileResult", requestId: req2.requestId, ok: false, cancelled: true, message: "No size map file chosen." });
  await sleep(100);
  const cancelled = await status();
  assert(!cancelled.isError && cancelled.pickDisabled === false && cancelled.clearDisabled === true, `a cancelled dialog returns to the empty state (got ${JSON.stringify(cancelled)})`);

  // Successful pick: samples stored in options (what .mesh.json persists and
  // the handoff manifest hashes), provenance visible.
  await page.click("#meshing-size-map-pick");
  await page.waitForFunction(() => (window.__sent ?? []).filter((m) => m.type === "sizeMapFileRequest").length >= 3, null, { timeout: 5000 });
  const req3 = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "sizeMapFileRequest"));
  const samples = [
    { point: [0, 0, 0], size: 0.2 },
    { point: [1, 0, 0], size: 2 },
  ];
  const sha = "a".repeat(64);
  await post(page, {
    type: "sizeMapFileResult", requestId: req3.requestId, ok: true,
    path: "/work/sizemap.vtk", field: "targetSize", samples: 2, totalPoints: 3, sha256: sha,
    sizeField: samples, warnings: ["sizeFieldFile: 2 sample size(s) clamped to [0.2, 2]."],
  });
  await sleep(150);
  const changed = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(JSON.stringify(changed?.options?.sizeField) === JSON.stringify(samples), `the resolved samples are stored in MeshOptions.sizeField (got ${JSON.stringify(changed?.options?.sizeField)})`);
  const shown = await status();
  assert(!shown.isError && /sizemap\.vtk/.test(shown.text) && /targetSize/.test(shown.text) && /2 sample\(s\)/.test(shown.text) && /1 note/.test(shown.text), `the row shows the file, field, count and notes (got ${JSON.stringify(shown.text)})`);
  assert(shown.title.includes(sha) && shown.title.includes("/work/sizemap.vtk"), "the tooltip carries the provenance path and file SHA-256");
  assert(shown.clearDisabled === false, "Clear is enabled once samples exist");

  // A stale-mismatch on reload drops provenance (the sidecar stores samples, not the path).
  await post(page, { type: "meshingOptions", options: { ...changed.options, sizeField: samples, sizeMin: 0, sizeMax: 12.9313 } });
  await sleep(120);
  const reloaded = await status();
  assert(!/sizemap\.vtk/.test(reloaded.text) && /2 sample\(s\)/.test(reloaded.text), `a sidecar reload shows the stored samples without stale file provenance (got ${JSON.stringify(reloaded.text)})`);

  // Clear writes sizeField away and returns to the uniform state.
  await page.click("#meshing-size-map-clear");
  await sleep(150);
  const clearedMsg = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(!("sizeField" in (clearedMsg?.options ?? {})) || clearedMsg.options.sizeField === undefined, `Clear removes sizeField from the options (got ${JSON.stringify(clearedMsg?.options?.sizeField)})`);
  const cleared = await status();
  assert(!cleared.isError && /None/.test(cleared.text) && cleared.clearDisabled === true, `Clear returns the row to the empty state (got ${JSON.stringify(cleared)})`);
});

test("FE Mesh: the Octree engine greys the Gmsh-only fields, enables its own, and the result row names the mix and the Parts loss", async (page) => {
  await populate(page);
  // Open the collapsed Advanced section so its fields are rendered.
  await page.evaluate(() => {
    const adv = [...document.querySelectorAll("#meshing-body details, #meshing-body .meshing-advanced")];
    for (const d of adv) d.open = true;
  });
  const fields = () =>
    page.evaluate(() => {
      const byLabel = (text) => {
        const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === text);
        return row?.querySelector("input, select") ?? null;
      };
      const engine = byLabel("Engine");
      return {
        options: engine ? [...engine.options].map((o) => o.value) : null,
        value: engine?.value ?? null,
        sizeMinDisabled: byLabel("Size min")?.disabled ?? null,
        sizeMaxDisabled: byLabel("Size max")?.disabled ?? null,
        levelDisabled: byLabel("Octree max level")?.disabled ?? null,
        snapDisabled: byLabel("Octree snap to skin")?.disabled ?? null,
        epsDisabled: byLabel("fTetWild envelope (eps)")?.disabled ?? null,
        orderDisabled: byLabel("Element order")?.disabled ?? null,
      };
    });
  const before = await fields();
  assert(before.options?.includes("octree"), `the Engine select offers octree (got ${JSON.stringify(before.options)})`);
  assert(before.levelDisabled === true && before.snapDisabled === true, "under Gmsh the octree-only fields are greyed");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === "Engine");
    const sel = row.querySelector("select");
    sel.value = "octree";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const after = await fields();
  assert(after.value === "octree", `the select reflects the change (got ${after.value})`);
  assert(after.levelDisabled === false && after.snapDisabled === false, "under Octree its own fields are enabled");
  assert(after.sizeMinDisabled === true && after.sizeMaxDisabled === true && after.orderDisabled === true && after.epsDisabled === true,
    `and the Gmsh-only fields, Size max (it sizes by level) and the fTetWild field are greyed (got ${JSON.stringify(after)})`);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(sent?.options?.engine === "octree" && sent.options.octreeMaxLevel === 4 && sent.options.octreeSnap === true,
    `the change posts engine octree with the default level and snap (got ${JSON.stringify(sent?.options)})`);
  // A result carrying octree facts renders them, with the loss of Parts stated.
  const sentBefore = await page.evaluate(() => window.__sent.length);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent.slice(n).some((m) => m.type === "meshingGenerate"), sentBefore, { timeout: 5000 });
  const requestId = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sentBefore);
  await post(page, {
    type: "meshingResult", requestId, positions: "", indices: "", edges: "", nodeCount: 2393, elementCount: 3522, elementGroups: [], elapsedMs: 900,
    octree: { maxLevel: 4, snap: true, numLeaves: 1450, numHanging: 0, finestLevel: 4, numSnapped: 433, numRefused: 81, elementMix: { hexahedra: 1372, pyramids: 542, tetrahedra: 1608 } },
  });
  await post(page, { type: "meshingJobSettled", requestId });
  await sleep(300);
  const text = await page.evaluate(() => document.getElementById("meshing-status")?.textContent ?? "");
  assert(
    text.includes("Octree L4: 1372 hex · 542 pyramid · 1608 tet · snapped 433, refused 81 · Parts not preserved"),
    `the result row names the element mix, the snap counts and the loss of Parts (got ${JSON.stringify(text)})`
  );
});

test("FE Mesh: the Mesh-CAD engine enables its own fields, keeps Element order live, posts its options and renders its facts", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    const adv = [...document.querySelectorAll("#meshing-body details, #meshing-body .meshing-advanced")];
    for (const d of adv) d.open = true;
  });
  const fields = () =>
    page.evaluate(() => {
      const byLabel = (text) => {
        const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === text);
        return row?.querySelector("input, select") ?? null;
      };
      const engine = byLabel("Engine");
      const own = ["Mesh-CAD min angle (°)", "Mesh-CAD smoothing passes", "Mesh-CAD curvature deviation (mm)", "Mesh-CAD cells across gaps", "Mesh-CAD grading"];
      return {
        options: engine ? [...engine.options].map((o) => o.value) : null,
        value: engine?.value ?? null,
        ownDisabled: own.map((l) => byLabel(l)?.disabled ?? null),
        sizeMinDisabled: byLabel("Size min")?.disabled ?? null,
        sizeMaxDisabled: byLabel("Size max")?.disabled ?? null,
        shapeDisabled: byLabel("Element shape")?.disabled ?? null,
        orderDisabled: byLabel("Element order")?.disabled ?? null,
        levelDisabled: byLabel("Octree max level")?.disabled ?? null,
      };
    });
  const before = await fields();
  assert(before.options?.includes("meshcad"), `the Engine select offers meshcad (got ${JSON.stringify(before.options)})`);
  assert(before.ownDisabled.length === 5 && before.ownDisabled.every((d) => d === true), `under Gmsh the five Mesh-CAD fields are greyed (got ${JSON.stringify(before.ownDisabled)})`);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === "Engine");
    const sel = row.querySelector("select");
    sel.value = "meshcad";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const after = await fields();
  assert(after.value === "meshcad", `the select reflects the change (got ${after.value})`);
  assert(after.ownDisabled.every((d) => d === false), `under Mesh-CAD its own fields are enabled (got ${JSON.stringify(after.ownDisabled)})`);
  assert(
    after.sizeMinDisabled === true && after.shapeDisabled === true && after.levelDisabled === true && after.orderDisabled === false && after.sizeMaxDisabled === false,
    `Size max and Element order stay live (it sizes by Size max and writes triangle6), the Gmsh-only Size min / Element shape and the octree field are greyed (got ${JSON.stringify(after)})`
  );
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === "Mesh-CAD min angle (°)");
    const input = row.querySelector("input");
    input.value = "25";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(
    sent?.options?.engine === "meshcad" && sent.options.meshcadMinAngle === 25 && sent.options.meshcadSmoothIterations === 0,
    `the change posts engine meshcad with the typed min angle and the default smoothing (got ${JSON.stringify(sent?.options)})`
  );
  // A bound the model cannot reach is rejected back to off rather than posted.
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === "Mesh-CAD min angle (°)");
    const input = row.querySelector("input");
    input.value = "75";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const sent2 = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(sent2?.options?.meshcadMinAngle === 0, `a min angle of 75° (no triangulation can guarantee it) is posted as off (got ${JSON.stringify(sent2?.options?.meshcadMinAngle)})`);
  // A result carrying mesh-CAD facts renders them, naming the missed bound and the loss of Parts.
  const sentBefore = await page.evaluate(() => window.__sent.length);
  await page.evaluate(() => document.getElementById("meshing-generate")?.click());
  await page.waitForFunction((n) => window.__sent.slice(n).some((m) => m.type === "meshingGenerate"), sentBefore, { timeout: 5000 });
  const requestId = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sentBefore);
  await post(page, {
    type: "meshingResult", requestId, positions: "", indices: "", edges: "", nodeCount: 148, elementCount: 292, elementGroups: [], elapsedMs: 56,
    meshcad: {
      targetSize: 1, order: 1, numFaces: 6, numFailed: 0, numTriangles: 292, numPoints: 148, numOpenEdges: 0, numNonManifoldEdges: 0, numMisorientedEdges: 0,
      minAngleDeg: 26.565, maxAngleDeg: 111.5, minEdge: 0.5, maxEdge: 1.36, numRefinementPoints: 30, numFacesBelowBound: 2, numSmoothed: 0, numCurvedStraightened: 0, warnings: [],
    },
  });
  await post(page, { type: "meshingJobSettled", requestId });
  await sleep(300);
  const text = await page.evaluate(() => document.getElementById("meshing-status")?.textContent ?? "");
  assert(
    text.includes("Mesh-CAD surface: 292 tri · min angle 26.6° · closed · 2 face(s) below the angle bound · Parts not preserved"),
    `the result row names the triangle count, the closure, the missed bound and the loss of Parts (got ${JSON.stringify(text)})`
  );
});

test("FE Mesh: the fTetWild engine enables its own fields, greys the Gmsh-only ones, and posts the engine", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    const adv = [...document.querySelectorAll("#meshing-body details, #meshing-body .meshing-advanced")];
    for (const d of adv) d.open = true;
  });
  const fields = () =>
    page.evaluate(() => {
      const byLabel = (text) => {
        const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === text);
        return row?.querySelector("input, select") ?? null;
      };
      const engine = byLabel("Engine");
      return {
        options: engine ? [...engine.options].map((o) => o.value) : null,
        value: engine?.value ?? null,
        sizeMinDisabled: byLabel("Size min")?.disabled ?? null,
        sizeMaxDisabled: byLabel("Size max")?.disabled ?? null,
        algorithm2DDisabled: byLabel("2D algorithm")?.disabled ?? null,
        orderDisabled: byLabel("Element order")?.disabled ?? null,
        epsDisabled: byLabel("fTetWild envelope (eps)")?.disabled ?? null,
        manifoldDisabled: byLabel("fTetWild manifold surface")?.disabled ?? null,
        coarsenDisabled: byLabel("fTetWild coarsen")?.disabled ?? null,
        noFilterDisabled: byLabel("fTetWild no interior filter")?.disabled ?? null,
      };
    });
  const before = await fields();
  assert(before.options?.includes("ftetwild"), `the Engine select offers fTetWild (got ${JSON.stringify(before.options)})`);
  assert(
    before.epsDisabled === true && before.manifoldDisabled === true && before.coarsenDisabled === true && before.noFilterDisabled === true,
    "under Gmsh the fTetWild fields are greyed"
  );
  await page.evaluate(() => (window.__sent.length = 0));
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#meshing-body .ui-field")].find((r) => r.querySelector(".meshing-label")?.textContent === "Engine");
    const sel = row.querySelector("select");
    sel.value = "ftetwild";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(150);
  const after = await fields();
  assert(after.value === "ftetwild", `the select reflects the change (got ${after.value})`);
  assert(
    after.epsDisabled === false && after.manifoldDisabled === false && after.coarsenDisabled === false && after.noFilterDisabled === false,
    "under fTetWild its own fields are enabled"
  );
  assert(
    after.sizeMinDisabled === true && after.sizeMaxDisabled === false && after.algorithm2DDisabled === true && after.orderDisabled === true,
    `and Size min, the 2D algorithm and Element order are greyed while Size max still sizes the mesh (got ${JSON.stringify(after)})`
  );
  const sent = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1) ?? null);
  assert(sent?.options?.engine === "ftetwild", `the change posts engine ftetwild (got ${JSON.stringify(sent?.options?.engine)})`);
});

test("toolbar and tree: a selected item is a quiet lifted background, not the saturated blue", async (page) => {
  await populate(page);
  // Turn selection mode on so the Select trigger is `.active`, and select a tree row.
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click("#select-menu");
  await page.click("#tree-body .tree-row >> nth=0");
  await sleep(120);
  const m = await page.evaluate(() => {
    const cs = (sel) => getComputedStyle(document.querySelector(sel));
    return {
      triggerActive: document.getElementById("select-menu").classList.contains("active"),
      triggerBg: cs("#select-menu").backgroundColor,
      triggerOutline: cs("#select-menu").outlineStyle,
      treeBg: cs("#tree-body .tree-row.selected").backgroundColor,
      primary: getComputedStyle(document.getElementById("parts-new")).backgroundColor,
      toggleBg: cs("#sel-toggle").backgroundColor,
    };
  });
  assert(m.triggerActive, "precondition: the Select trigger is active");
  assert(m.triggerOutline === "none" && m.triggerBg !== "rgba(0, 0, 0, 0)", `an active trigger is a lifted background without an outline (bg ${m.triggerBg}, outline ${m.triggerOutline})`);
  assert(m.treeBg !== m.primary && m.treeBg !== "rgb(9, 71, 113)", `a selected tree row is not the saturated selection blue (${m.treeBg})`);
});


// ── Mesh display fidelity (roadmap "Mesh display fidelity": OBJ materials, PLY colours) ──
//
// A file's own colours must reach the screen, survive the facet split, yield to
// a Part colour and come back when it is removed, and keep working in Flat
// mode. Asserted as HUE CLASSES over the central region of the viewport (not
// exact RGB: the faces are lit), which also leaves out the orientation cube's
// coloured axis arrows in the corner and the dock along the bottom.

/** Counts viewport pixels by dominant hue, in the central 60% of the canvas. */
async function hueCounts(page) {
  await setPanelHidden(page, true);
  const shot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  await setPanelHidden(page, false);
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    const x0 = Math.floor(c.width * 0.2), y0 = Math.floor(c.height * 0.2);
    const { data } = c.getContext("2d").getImageData(x0, y0, Math.floor(c.width * 0.6), Math.floor(c.height * 0.6));
    const n = { red: 0, green: 0, blue: 0, yellow: 0, cyan: 0, magenta: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const mx = Math.max(r, g, b);
      if (mx < 16) continue; // pure shadow carries no hue (the background, 30,30,30, is a grey and falls out below)
      const lo = Math.min(r, g, b);
      if (mx - lo < 0.45 * mx) continue; // greys and edge blends
      const hi = (v) => v > 0.75 * mx;
      const low = (v) => v < 0.45 * mx;
      if (hi(r) && low(g) && low(b)) n.red++;
      else if (hi(g) && low(r) && low(b)) n.green++;
      else if (hi(b) && low(r) && low(g)) n.blue++;
      else if (hi(r) && hi(g) && low(b)) n.yellow++;
      else if (hi(g) && hi(b) && low(r)) n.cyan++;
      else if (hi(r) && hi(b) && low(g)) n.magenta++;
    }
    return n;
  }, shot);
}

const ISO_FRONT = [1, 0.8, 1];
const ISO_BACK = [-1, -0.8, -1];
const lookFrom = async (page, viewDirection) => {
  await post(page, { type: "viewState", view: { viewDirection, cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null } });
  await sleep(700);
};
const MIN_PX = 15000;
const MAX_STRAY = 1500;

async function openColoured(page, url, format) {
  await populate(page);
  // populate() leaves the B-rep fixture's edits and Parts in place; a mesh
  // document opens with neither, and a fixture primitive would hide the model.
  await post(page, { type: "edits", ops: [], variables: [], bakedThrough: 0 });
  await post(page, { type: "parts", parts: [] });
  await post(page, { type: "loadUrl", url, format });
  await sleep(1200);
  await hideGrid(page);
}

test("mesh colours: a vertex-coloured PLY renders its own colours (front three faces, then the back three)", async (page) => {
  await openColoured(page, "/examples/PLY/colored-cube.ply", "ply");
  await lookFrom(page, ISO_FRONT);
  const front = await hueCounts(page);
  assert(front.red > MIN_PX && front.green > MIN_PX && front.blue > MIN_PX, `the +X/+Y/+Z faces show red, green and blue (got ${JSON.stringify(front)})`);
  assert(front.cyan < MAX_STRAY && front.magenta < MAX_STRAY && front.yellow < MAX_STRAY, `no back-face colours leak into the front view (got ${JSON.stringify(front)})`);
  await lookFrom(page, ISO_BACK);
  const back = await hueCounts(page);
  assert(back.cyan > MIN_PX && back.magenta > MIN_PX && back.yellow > MIN_PX, `the opposite faces show cyan, magenta and yellow (got ${JSON.stringify(back)})`);
  assert(back.red < MAX_STRAY && back.green < MAX_STRAY && back.blue < MAX_STRAY, `and none of the front colours (got ${JSON.stringify(back)})`);
});

test("STEP face colours: a faceColours message paints the faces, a Part colour wins, an empty list clears", async (page) => {
  await populate(page); // bull.stp — B-rep, face-0 … face-35
  await post(page, { type: "parts", parts: [] });
  await lookFrom(page, ISO_FRONT);
  await sleep(400);
  const before = await hueCounts(page);
  assert(before.magenta < MAX_STRAY, `no magenta before any file colour (got ${JSON.stringify(before)})`);
  const colours = Array.from({ length: 36 }, (_, i) => ({ faceId: `face-${i}`, rgb: 0xff00ff }));
  await post(page, { type: "faceColours", colours });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `the file colour covers the visible faces (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#00ff00", volumes: ["solid-0"], surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const part = await hueCounts(page);
  assert(part.green > 3 * MIN_PX && part.magenta < MAX_STRAY, `a Part colour beats the file colour (got ${JSON.stringify(part)})`);
  await post(page, { type: "parts", parts: [] });
  await post(page, { type: "faceColours", colours: [] });
  await sleep(600);
  const cleared = await hueCounts(page);
  assert(cleared.magenta < MAX_STRAY && cleared.green < MAX_STRAY, `an empty list clears the file colours (got ${JSON.stringify(cleared)})`);
});

test("STEP PMI: a stepPmi message renders the read-only list, an empty report clears it", async (page) => {
  await populate(page);
  const rows = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll("#step-pmi-list .annotation-row-text")).map((el) => el.textContent)
    );
  const sectionVisible = () => page.evaluate(() => {
    const s = document.getElementById("step-pmi-section");
    return !!s && !s.hidden && s.getClientRects().length > 0;
  });
  assert(!(await sectionVisible()), "the PMI section starts hidden (no PMI posted)");
  await post(page, {
    type: "stepPmi",
    dimensions: [{ text: "60 ±0.5 mm" }, { text: "35 +0/-0.2 mm" }],
    datums: ["A"],
    datumCount: 2,
    geometricToleranceCount: 3,
  });
  await sleep(200);
  await page.click("#measure-menu"); // the list lives inside the Measure dropdown
  await sleep(200);
  assert(await sectionVisible(), "the PMI section shows when facts arrive");
  const got = await rows();
  assert(
    JSON.stringify(got) === JSON.stringify(["60 ±0.5 mm", "35 +0/-0.2 mm", "Datum A", "+ 1 unnamed datum(s)", "Geometric tolerances: 3 (values not readable)"]),
    `the list renders dimensions, datums and the geom-tolerance count (got ${JSON.stringify(got)})`
  );
  await post(page, { type: "stepPmi", dimensions: [], datums: [], datumCount: 0, geometricToleranceCount: 0 });
  await sleep(200);
  assert(!(await sectionVisible()), "an empty report clears and hides the list");
});

test("mesh colours: a Part colour replaces the file colours and removing it brings them back", async (page) => {
  await openColoured(page, "/examples/PLY/colored-cube.ply", "ply");
  await lookFrom(page, ISO_FRONT);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ["node-0"], surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `the Part colour covers the visible faces (got ${JSON.stringify(painted)})`);
  assert(painted.red < MAX_STRAY && painted.green < MAX_STRAY && painted.blue < MAX_STRAY, `and replaces the vertex colours rather than tinting them (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > MIN_PX && restored.green > MIN_PX && restored.blue > MIN_PX, `removing the Part restores the file colours (got ${JSON.stringify(restored)})`);
  assert(restored.magenta < MAX_STRAY, `with no Part colour left over (got ${JSON.stringify(restored)})`);
});

test("mesh colours: Flat display mode keeps the file colours", async (page) => {
  await openColoured(page, "/examples/PLY/colored-cube.ply", "ply");
  await lookFrom(page, ISO_FRONT);
  await page.click('.display-mode-btn[data-mode="flat"]');
  await sleep(600);
  const flat = await hueCounts(page);
  assert(flat.red > MIN_PX && flat.green > MIN_PX && flat.blue > MIN_PX, `Flat mode still shows the vertex colours (got ${JSON.stringify(flat)})`);
  // Unlit, so the +X face must be the file's own colour EXACTLY (220,40,40) —
  // a hue-class check alone also passes when the palette grey multiplies in.
  const top = await dominantColors(page, 12);
  const near = (key, want) => {
    const [r, g, b] = key.split(",").map(Number);
    return Math.abs(r - want[0]) <= 4 && Math.abs(g - want[1]) <= 4 && Math.abs(b - want[2]) <= 4;
  };
  assert(top.some(([k, n]) => near(k, [220, 40, 40]) && n > MIN_PX), `Flat shows the +X face as exactly the file's (220,40,40) (got ${JSON.stringify(top.slice(0, 6))})`);
  await page.click('.display-mode-btn[data-mode="shaded"]');
  await sleep(600);
  const shaded = await hueCounts(page);
  assert(shaded.red > MIN_PX && shaded.green > MIN_PX && shaded.blue > MIN_PX, `and switching back to Shaded still does (got ${JSON.stringify(shaded)})`);
});

/** Posts the host's own `exportMesh` message and returns the decoded payload. */
async function exportBytes(page, format, unit) {
  const requestId = `x-${format}-${Math.random().toString(36).slice(2)}`;
  await post(page, { type: "exportMesh", requestId, format, ...(unit ? { unit } : {}) });
  const result = await page
    .waitForFunction((rid) => window.__sent?.find((m) => m.requestId === rid && (m.type === "exportResult" || m.type === "exportError")) ?? null, requestId, { timeout: 30000 })
    .then((h) => h.jsonValue());
  assert(result?.type === "exportResult", `${format} export answers with exportResult (got ${result?.type})`);
  return Buffer.from(result.data, result.binary ? "base64" : "utf8");
}
const stlExtent = (buf) => {
  const tris = buf.readUInt32LE(80);
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < tris; t++) for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) {
    const x = buf.readFloatLE(84 + t * 50 + 12 + v * 12 + a * 4);
    lo[a] = Math.min(lo[a], x); hi[a] = Math.max(hi[a], x);
  }
  return { tris, size: hi.map((h, i) => h - lo[i]) };
};
const threeMfTriangles = (buf) => (strFromU8(unzipSync(new Uint8Array(buf))["3D/3dmodel.model"]).match(/<triangle /g) ?? []).length;

test("3MF: a committed cube opens, renders and exports back to 3MF with the same triangle count", async (page) => {
  await openColoured(page, "/examples/3MF/cube.3mf", "3mf");
  const status = await page.evaluate(() => document.getElementById("status").textContent);
  assert(!/fail|error/i.test(status), `no load error is reported (status ${JSON.stringify(status)})`);
  const stats = await viewportModelStats(page);
  assert(stats.fraction > 0.01 && stats.centre > 0, `the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);

  const first = await exportBytes(page, "3mf");
  const n = threeMfTriangles(first);
  assert(n === 12, `exporting the loaded cube writes its 12 triangles (got ${n})`);

  // Reopen the EXPORTED bytes (a data: URL through the same loader) and export again.
  await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "3mf" });
  await sleep(1200);
  const again = await exportBytes(page, "3mf");
  assert(threeMfTriangles(again) === 12, `reopening the exported 3MF and exporting again keeps the triangle count (got ${threeMfTriangles(again)})`);
});

test("3MF: the declared unit is applied on load and written on export", async (page) => {
  // A 1 inch cube declared unit="inch": three's 3MFLoader ignores the unit, so
  // the viewer (millimetres) must scale it to 25.4.
  await openColoured(page, "/examples/3MF/cube-inch.3mf", "3mf");
  const stl = stlExtent(await exportBytes(page, "stl"));
  assert(stl.tris === 12, `12 triangles (got ${stl.tris})`);
  assert(stl.size.every((s) => Math.abs(s - 25.4) < 1e-3), `the inch cube measures 25.4 mm per side (got ${JSON.stringify(stl.size)})`);

  // Exporting at a non-mm unit scales AND labels, so the file keeps its size.
  const inch = await exportBytes(page, "3mf", "in");
  const model = strFromU8(unzipSync(new Uint8Array(inch))["3D/3dmodel.model"]);
  assert(model.includes('unit="inch"'), "an inch export is labelled unit=\"inch\"");
  const xs = [...model.matchAll(/<vertex x="([^"]+)"/g)].map((m) => Number(m[1]));
  assert(Math.max(...xs) - Math.min(...xs) > 0.99 && Math.max(...xs) - Math.min(...xs) < 1.01, `with coordinates in inches (span ${Math.max(...xs) - Math.min(...xs)})`);
});

test("3MF: the declared unit seeds the Units dropdown (inch file → in, millimetre file → mm)", async (page) => {
  const unit = () => page.evaluate(() => document.getElementById("vc-unit").value);
  await openColoured(page, "/examples/3MF/cube-inch.3mf", "3mf");
  assert((await unit()) === "in", `a unit="inch" file selects inches (got ${await unit()})`);
  await openColoured(page, "/examples/3MF/cube.3mf", "3mf");
  assert((await unit()) === "mm", `a unit="millimeter" file selects millimetres (got ${await unit()})`);
  // The selector is presentation only: the inch cube is still 25.4 mm of geometry.
  await openColoured(page, "/examples/3MF/cube-inch.3mf", "3mf");
  const stl = stlExtent(await exportBytes(page, "stl"));
  assert(stl.size.every((v) => Math.abs(v - 25.4) < 1e-3), `and seeding it leaves the geometry at 25.4 mm (got ${JSON.stringify(stl.size)})`);
});

const threeMfModel = (buf) => strFromU8(unzipSync(new Uint8Array(buf))["3D/3dmodel.model"]);
const threeMfColours = (buf) => [...threeMfModel(buf).matchAll(/displaycolor="(#[0-9A-F]{6})"/g)].map((m) => m[1]).sort();

test("3MF colour: a coloured file renders its own colours and an uncoloured one stays the palette grey", async (page) => {
  await openColoured(page, "/examples/3MF/cube-colour.3mf", "3mf");
  await lookFrom(page, ISO_FRONT);
  const coloured = await hueCounts(page);
  assert(coloured.red > MIN_PX && coloured.blue > MIN_PX, `the red and blue triangles show their file colours (got ${JSON.stringify(coloured)})`);
  assert(coloured.green < MAX_STRAY && coloured.magenta < MAX_STRAY && coloured.cyan < MAX_STRAY, `with no stray hues (got ${JSON.stringify(coloured)})`);

  // Control: the geometry-only fixture carries no colour, so none appears.
  await openColoured(page, "/examples/3MF/cube.3mf", "3mf");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured 3MF shows no file colour (got ${JSON.stringify(plain)})`);
});

test("3MF colour: a Part colour replaces the file colours and removing it brings them back", async (page) => {
  await openColoured(page, "/examples/3MF/cube-colour.3mf", "3mf");
  await lookFrom(page, ISO_FRONT);
  // The loader builds one mesh per distinct colour, so the cube is node-2 and node-3.
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ["node-2", "node-3"], surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `the Part colour covers the visible faces (got ${JSON.stringify(painted)})`);
  assert(painted.red < MAX_STRAY && painted.blue < MAX_STRAY, `and replaces the file colours rather than tinting them (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > MIN_PX && restored.blue > MIN_PX, `removing the Part restores the file colours (got ${JSON.stringify(restored)})`);
  assert(restored.magenta < MAX_STRAY, `with no Part colour left over (got ${JSON.stringify(restored)})`);
});

test("3MF colour: export writes the file colours and Part colours, and an uncoloured model stays colourless", async (page) => {
  await openColoured(page, "/examples/3MF/cube-colour.3mf", "3mf");
  const same = await exportBytes(page, "3mf");
  assert(threeMfTriangles(same) === 12, `the coloured cube exports its 12 triangles (got ${threeMfTriangles(same)})`);
  assert(JSON.stringify(threeMfColours(same)) === JSON.stringify(["#0000FF", "#FF0000"]), `with exactly its red and blue colours (got ${JSON.stringify(threeMfColours(same))})`);

  // A Part colour wins over the file colour in the export.
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ["node-2", "node-3"], surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await exportBytes(page, "3mf");
  assert(JSON.stringify(threeMfColours(painted)) === JSON.stringify(["#FF00FF"]), `a Part colour replaces the file colours (got ${JSON.stringify(threeMfColours(painted))})`);

  await post(page, { type: "parts", parts: [] });
  await sleep(400);

  // Reopen the export through the loader: the colours survive a full round trip.
  await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${same.toString("base64")}`, format: "3mf" });
  await sleep(1200);
  await lookFrom(page, ISO_FRONT);
  const again = await hueCounts(page);
  assert(again.red > MIN_PX && again.blue > MIN_PX, `the exported file reopens with both colours (got ${JSON.stringify(again)})`);

  // Control: nothing coloured in, nothing coloured out.
  await openColoured(page, "/examples/3MF/cube.3mf", "3mf");
  const plain = await exportBytes(page, "3mf");
  assert(!threeMfModel(plain).includes("basematerials"), "an uncoloured model exports with no basematerials");
  assert(threeMfTriangles(plain) === 12, `and still its 12 triangles (got ${threeMfTriangles(plain)})`);
});

const stlBounds = (buf) => {
  const tris = buf.readUInt32LE(80);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < tris; t++) for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) {
    const x = buf.readFloatLE(84 + t * 50 + 12 + v * 12 + a * 4);
    lo[a] = Math.min(lo[a], x); hi[a] = Math.max(hi[a], x);
  }
  return { tris, lo, size: hi.map((h, i) => h - lo[i]) };
};

test("Collada: a committed cube opens, renders and exports to STL, and the export reopens with the same triangle count", async (page) => {
  await openColoured(page, "/examples/Collada/cube.dae", "dae");
  const status = await page.evaluate(() => document.getElementById("status").textContent);
  assert(!/fail|error/i.test(status), `no load error is reported (status ${JSON.stringify(status)})`);
  const stats = await viewportModelStats(page);
  assert(stats.fraction > 0.01 && stats.centre > 0, `the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);

  const first = await exportBytes(page, "stl");
  const b = stlBounds(first);
  assert(b.tris === 12, `exporting the loaded cube writes its 12 triangles (got ${b.tris})`);
  assert(b.size.every((v) => Math.abs(v - 10) < 1e-3), `a unit="millimeter" cube measures 10 mm per side (got ${JSON.stringify(b.size)})`);

  await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "stl" });
  await sleep(1200);
  assert(stlBounds(await exportBytes(page, "stl")).tris === 12, "reopening the exported STL and exporting again keeps the triangle count");
});

test("Collada: the declared unit is applied (millimetre, metre and inch files all measure their real size)", async (page) => {
  // The loader multiplies by the raw <unit meter> (metres); the viewer works in mm.
  for (const [file, want] of [["cube.dae", 10], ["cube-metre.dae", 10], ["cube-inch.dae", 25.4]]) {
    await openColoured(page, `/examples/Collada/${file}`, "dae");
    const b = stlBounds(await exportBytes(page, "stl"));
    assert(b.tris === 12, `${file}: 12 triangles (got ${b.tris})`);
    assert(b.size.every((v) => Math.abs(v - want) < 1e-3), `${file} measures ${want} mm per side (got ${JSON.stringify(b.size)})`);
  }
});

test("Collada: the declared unit seeds the Units dropdown (inch → in, metre → m, millimetre → mm)", async (page) => {
  const unit = () => page.evaluate(() => document.getElementById("vc-unit").value);
  for (const [file, want] of [["cube-inch.dae", "in"], ["cube-metre.dae", "m"], ["cube.dae", "mm"], ["cube-inch.dae", "in"]]) {
    await openColoured(page, `/examples/Collada/${file}`, "dae");
    assert((await unit()) === want, `${file} selects ${want} (got ${await unit()})`);
  }
  // Presentation only: seeding inches leaves the geometry at 25.4 mm.
  assert(stlBounds(await exportBytes(page, "stl")).size.every((v) => Math.abs(v - 25.4) < 1e-3), "seeding the selector leaves the geometry at 25.4 mm");
});

test("Collada: a Z_UP file is shown raw (the loader's own Y-up rotation is dropped), like STL/OBJ/glTF", async (page) => {
  // cube.dae is Z_UP and spans [0,10]^3. ColladaLoader would rotate it -90deg
  // about X (z range [-10,0] after export); the viewer owns that rotation.
  await openColoured(page, "/examples/Collada/cube.dae", "dae");
  const z = stlBounds(await exportBytes(page, "stl"));
  assert(z.lo.every((v) => Math.abs(v) < 1e-3), `the Z_UP cube's minimum corner stays at the origin (got ${JSON.stringify(z.lo)})`);
  // Control: the Y_UP fixture is raw too, so both agree.
  await openColoured(page, "/examples/Collada/cube-metre.dae", "dae");
  const y = stlBounds(await exportBytes(page, "stl"));
  assert(y.lo.every((v) => Math.abs(v) < 1e-3), `and so is the Y_UP cube (got ${JSON.stringify(y.lo)})`);
});

test("Collada colour: a material colour renders, an unbound file stays the palette grey, and a Part colour wins and is undone", async (page) => {
  await openColoured(page, "/examples/Collada/cube-colour.dae", "dae");
  await lookFrom(page, ISO_FRONT);
  const red = await hueCounts(page);
  assert(red.red > 3 * MIN_PX, `the red Phong material shows (got ${JSON.stringify(red)})`);
  assert(red.green < MAX_STRAY && red.blue < MAX_STRAY, `with no stray hues (got ${JSON.stringify(red)})`);

  // Control: the material-less fixture gets the loader's plain white default,
  // which must NOT show as a file colour.
  await openColoured(page, "/examples/Collada/cube.dae", "dae");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.green < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured Collada file shows no file colour (got ${JSON.stringify(plain)})`);

  await openColoured(page, "/examples/Collada/cube-colour.dae", "dae");
  await lookFrom(page, ISO_FRONT);
  const ids = Array.from({ length: 8 }, (_, i) => `node-${i}`);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ids, surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `a Part colour covers the visible faces (got ${JSON.stringify(painted)})`);
  assert(painted.red < MAX_STRAY, `and replaces the file colour rather than tinting it (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > 3 * MIN_PX && restored.magenta < MAX_STRAY, `removing the Part restores the file colour (got ${JSON.stringify(restored)})`);
});

test("AMF: a committed cube (plain and zipped) opens, renders and exports to STL, and the export reopens with the same triangle count", async (page) => {
  for (const file of ["cube.amf", "cube-zip.amf"]) {
    await openColoured(page, `/examples/AMF/${file}`, "amf");
    const status = await page.evaluate(() => document.getElementById("status").textContent);
    assert(!/fail|error/i.test(status), `${file}: no load error is reported (status ${JSON.stringify(status)})`);
    const stats = await viewportModelStats(page);
    assert(stats.fraction > 0.01 && stats.centre > 0, `${file}: the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);
    const first = await exportBytes(page, "stl");
    const b = stlBounds(first);
    assert(b.tris === 12, `${file}: exporting the loaded cube writes its 12 triangles (got ${b.tris})`);
    assert(b.size.every((v) => Math.abs(v - 10) < 1e-3), `${file}: a unit="millimeter" cube measures 10 mm per side (got ${JSON.stringify(b.size)})`);
    await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "stl" });
    await sleep(1200);
    assert(stlBounds(await exportBytes(page, "stl")).tris === 12, `${file}: reopening the exported STL keeps the triangle count`);
  }
});

test("AMF: the declared unit is applied once (the loader already scales to mm) and seeds the Units dropdown", async (page) => {
  const unit = () => page.evaluate(() => document.getElementById("vc-unit").value);
  for (const [file, wantSize, wantUnit] of [["cube-inch.amf", 25.4, "in"], ["cube.amf", 10, "mm"], ["cube-inch.amf", 25.4, "in"]]) {
    await openColoured(page, `/examples/AMF/${file}`, "amf");
    const b = stlBounds(await exportBytes(page, "stl"));
    assert(b.size.every((v) => Math.abs(v - wantSize) < 1e-3), `${file} measures ${wantSize} mm per side, not double-scaled (got ${JSON.stringify(b.size)})`);
    assert((await unit()) === wantUnit, `${file} selects ${wantUnit} (got ${await unit()})`);
  }
});

test("AMF colour: a material colour renders, an unbound file stays the palette grey, and a Part colour wins and is undone", async (page) => {
  await openColoured(page, "/examples/AMF/cube-colour.amf", "amf");
  await lookFrom(page, ISO_FRONT);
  const red = await hueCounts(page);
  assert(red.red > 3 * MIN_PX, `the red material shows (got ${JSON.stringify(red)})`);
  assert(red.green < MAX_STRAY && red.blue < MAX_STRAY, `with no stray hues (got ${JSON.stringify(red)})`);

  // Control: the material-less fixture gets the loader's 0xaaaaff fallback,
  // which must NOT show as a file colour (it is blue-ish).
  await openColoured(page, "/examples/AMF/cube.amf", "amf");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.green < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured AMF file shows no file colour (got ${JSON.stringify(plain)})`);

  await openColoured(page, "/examples/AMF/cube-colour.amf", "amf");
  await lookFrom(page, ISO_FRONT);
  const ids = Array.from({ length: 8 }, (_, i) => `node-${i}`);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ids, surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `a Part colour covers the visible faces (got ${JSON.stringify(painted)})`);
  assert(painted.red < MAX_STRAY, `and replaces the file colour rather than tinting it (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > 3 * MIN_PX && restored.magenta < MAX_STRAY, `removing the Part restores the file colour (got ${JSON.stringify(restored)})`);
});

// Compressed glTF (roadmap "Compressed glTF"). This harness serves the repo
// tree with NO Content-Security-Policy, so it proves the decoder logic and the
// staged file paths (dist/draco/…, derived from the viewer.js script URL) but
// NOT the two CSP directives a real webview needs — `test:integration`'s
// "Compressed glTF … under the real CSP" case covers those.
for (const [file, label] of [
  ["cube-draco.glb", "Draco"],
  ["cube-meshopt.glb", "meshopt"],
  ["cube.glb", "uncompressed"],
]) {
  test(`compressed glTF: a ${label} GLB loads and renders the unit cube`, async (page) => {
    await openColoured(page, `/examples/GLTF/${file}`, "gltf");
    await sleep(800); // the decoder worker / wasm instantiate after the fetch
    const status = await page.evaluate(() => document.getElementById("status").textContent);
    assert(!/fail|error|DRACO|meshopt/i.test(status), `no load error is reported (status ${JSON.stringify(status)})`);
    const stats = await viewportModelStats(page);
    assert(stats.fraction > 0.01, `the model renders (non-background fraction ${stats.fraction.toFixed(3)})`);
    assert(stats.centre > 0, "and sits at the centre of the viewport");
  });
}

test("FBX: a committed cube opens, renders, UnitScaleFactor is applied once, a Z-up file keeps its Z extent, and the export reopens with the same triangle count", async (page) => {
  const unit = () => page.evaluate(() => document.getElementById("vc-unit").value);
  for (const [file, wantSize, wantUnit] of [["cube.fbx", [10, 10, 10], "mm"], ["cube-cm.fbx", [10, 10, 10], "mm"], ["cube-zup.fbx", [10, 10, 30], "mm"]]) {
    await openColoured(page, `/examples/FBX/${file}`, "fbx");
    const status = await page.evaluate(() => document.getElementById("status").textContent);
    assert(!/fail|error/i.test(status), `${file}: no load error is reported (status ${JSON.stringify(status)})`);
    const stats = await viewportModelStats(page);
    assert(stats.fraction > 0.01 && stats.centre > 0, `${file}: the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);
    const first = await exportBytes(page, "stl");
    const b = stlBounds(first);
    assert(b.tris === 12, `${file}: exporting the loaded cube writes its 12 triangles (got ${b.tris})`);
    assert([...b.size].sort((a, c) => a - c).every((v, i) => Math.abs(v - [...wantSize].sort((a, c) => a - c)[i]) < 1e-3), `${file} measures ${JSON.stringify(wantSize)} mm, not double-scaled or squashed (got ${JSON.stringify(b.size)})`);
    assert((await unit()) === wantUnit, `${file} leaves/selects ${wantUnit} (got ${await unit()})`);
    if (file === "cube.fbx") {
      await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "stl" });
      await sleep(1200);
      assert(stlBounds(await exportBytes(page, "stl")).tris === 12, `${file}: reopening the exported STL keeps the triangle count`);
    }
  }
});

test("FBX colour: a Lambert diffuse renders, an unbound file stays the palette grey, and a Part colour wins and is undone", async (page) => {
  await openColoured(page, "/examples/FBX/cube-colour.fbx", "fbx");
  await lookFrom(page, ISO_FRONT);
  const red = await hueCounts(page);
  assert(red.red > 3 * MIN_PX, `the red diffuse colour shows (got ${JSON.stringify(red)})`);
  assert(red.green < MAX_STRAY && red.blue < MAX_STRAY, `with no stray hues (got ${JSON.stringify(red)})`);

  // Control: the colour-less fixture gets the loader's __DEFAULT fallback, which must NOT show as a file colour.
  await openColoured(page, "/examples/FBX/cube.fbx", "fbx");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.green < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured FBX file shows no file colour (got ${JSON.stringify(plain)})`);

  await openColoured(page, "/examples/FBX/cube-colour.fbx", "fbx");
  await lookFrom(page, ISO_FRONT);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: Array.from({ length: 8 }, (_, i) => `node-${i}`), surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX && painted.red < MAX_STRAY, `a Part colour replaces the file colour (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > 3 * MIN_PX && restored.magenta < MAX_STRAY, `removing the Part restores the file colour (got ${JSON.stringify(restored)})`);
});

test("VRML: a committed cube opens, renders at 10 mm, DEF/USE places it twice, and the export reopens with the same triangle count", async (page) => {
  await openColoured(page, "/examples/VRML/cube.wrl", "wrl");
  const status = await page.evaluate(() => document.getElementById("status").textContent);
  assert(!/fail|error/i.test(status), `no load error is reported (status ${JSON.stringify(status)})`);
  const stats = await viewportModelStats(page);
  assert(stats.fraction > 0.01 && stats.centre > 0, `the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);
  const first = await exportBytes(page, "stl");
  const b = stlBounds(first);
  assert(b.tris === 12, `exporting the loaded cube writes its 12 triangles (got ${b.tris})`);
  assert(b.size.every((v) => Math.abs(v - 10) < 1e-3), `a VRML cube authored at 10 units measures 10 mm per side, no unit assumed (got ${JSON.stringify(b.size)})`);
  await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "stl" });
  await sleep(1200);
  assert(stlBounds(await exportBytes(page, "stl")).tris === 12, "reopening the exported STL keeps the triangle count");

  await openColoured(page, "/examples/VRML/cube-twice.wrl", "wrl");
  const twice = stlBounds(await exportBytes(page, "stl"));
  assert(twice.tris === 24, `DEF/USE yields two cubes: 24 triangles (got ${twice.tris})`);
  assert(Math.abs(twice.size[0] - 30) < 1e-3, `the translated copy spans 30 mm along x (got ${JSON.stringify(twice.size)})`);

  // Roadmap 2.2: a real B-rep exported to .wrl by OCCT's VrmlAPI_Writer (at
  // inch scale by exportBRep) reads back through the viewer's own VRMLLoader
  // at the exported size — proven by exporting it to STL and measuring the
  // bounds in the viewer's mm scene. block.stp is 3×4×5 mm.
  await openColoured(page, "/scripts/screenshots/fixtures/block-in.wrl", "wrl");
  const exported = stlBounds(await exportBytes(page, "stl"));
  const expectedIn = [3, 4, 5].map((v) => v / 25.4);
  assert(exported.tris === 12, `the exported block.wrl writes its 12 triangles (got ${exported.tris})`);
  assert(
    exported.size.every((s, i) => Math.abs(s - expectedIn[i]) / expectedIn[i] < 1e-3),
    `the exported wrl read-back measures the inch-converted block (got ${JSON.stringify(exported.size)}, want ${JSON.stringify(expectedIn)})`
  );
});

test("VRML colour: a diffuseColor renders and an unbound file stays the palette grey", async (page) => {
  await openColoured(page, "/examples/VRML/cube-colour.wrl", "wrl");
  await lookFrom(page, ISO_FRONT);
  const red = await hueCounts(page);
  assert(red.red > 3 * MIN_PX, `the red diffuseColor shows (got ${JSON.stringify(red)})`);
  assert(red.green < MAX_STRAY && red.blue < MAX_STRAY, `with no stray hues (got ${JSON.stringify(red)})`);
  await openColoured(page, "/examples/VRML/cube.wrl", "wrl");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.green < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured VRML file shows no file colour (got ${JSON.stringify(plain)})`);
});

test("USD: a committed cube (usda and usdz) opens, renders and exports to STL, and the export reopens with the same triangle count", async (page) => {
  for (const file of ["cube.usda", "cube.usdz"]) {
    await openColoured(page, `/examples/USD/${file}`, "usd");
    const status = await page.evaluate(() => document.getElementById("status").textContent);
    assert(!/fail|error/i.test(status), `${file}: no load error is reported (status ${JSON.stringify(status)})`);
    const stats = await viewportModelStats(page);
    assert(stats.fraction > 0.01 && stats.centre > 0, `${file}: the model renders and is centred (fraction ${stats.fraction.toFixed(3)})`);
    const first = await exportBytes(page, "stl");
    const b = stlBounds(first);
    assert(b.tris === 12, `${file}: exporting the loaded cube writes its 12 triangles (got ${b.tris})`);
    assert(b.size.every((v) => Math.abs(v - 10) < 1e-3), `${file}: a metersPerUnit = 0.001 cube measures 10 mm per side (got ${JSON.stringify(b.size)})`);
    await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${first.toString("base64")}`, format: "stl" });
    await sleep(1200);
    assert(stlBounds(await exportBytes(page, "stl")).tris === 12, `${file}: reopening the exported STL keeps the triangle count`);
  }
});

test("USD: metersPerUnit is applied once (loader scale reset, then mm) and a Z-up stage keeps its Z extent", async (page) => {
  const unit = () => page.evaluate(() => document.getElementById("vc-unit").value);
  for (const [file, wantSize, wantUnit] of [["cube-cm.usda", [10, 10, 10], "cm"], ["cube.usda", [10, 10, 10], "mm"], ["cube-zup.usda", [10, 10, 30], "mm"]]) {
    await openColoured(page, `/examples/USD/${file}`, "usd");
    const b = stlBounds(await exportBytes(page, "stl"));
    assert([...b.size].sort((a, c) => a - c).every((v, i) => Math.abs(v - wantSize[i]) < 1e-3), `${file} measures ${JSON.stringify(wantSize)} mm, not double-scaled or squashed (got ${JSON.stringify(b.size)})`);
    assert((await unit()) === wantUnit, `${file} selects ${wantUnit} (got ${await unit()})`);
  }
});

test("USD colour: a displayColor renders, an unbound file stays the palette grey, and a Part colour wins and is undone", async (page) => {
  await openColoured(page, "/examples/USD/cube-colour.usda", "usd");
  await lookFrom(page, ISO_FRONT);
  const red = await hueCounts(page);
  assert(red.red > 3 * MIN_PX, `the red displayColor shows (got ${JSON.stringify(red)})`);
  assert(red.green < MAX_STRAY && red.blue < MAX_STRAY, `with no stray hues (got ${JSON.stringify(red)})`);

  // Control: the colour-less fixture gets the loader's plain-white fallback,
  // which must NOT show as a file colour.
  await openColoured(page, "/examples/USD/cube.usda", "usd");
  await lookFrom(page, ISO_FRONT);
  const plain = await hueCounts(page);
  assert(plain.red < MAX_STRAY && plain.green < MAX_STRAY && plain.blue < MAX_STRAY, `an uncoloured USD file shows no file colour (got ${JSON.stringify(plain)})`);

  await openColoured(page, "/examples/USD/cube-colour.usda", "usd");
  await lookFrom(page, ISO_FRONT);
  const ids = Array.from({ length: 8 }, (_, i) => `node-${i}`);
  await post(page, { type: "parts", parts: [{ name: "Skin", color: "#ff00ff", volumes: ids, surfaces: [], lines: [], points: [] }] });
  await sleep(600);
  const painted = await hueCounts(page);
  assert(painted.magenta > 3 * MIN_PX, `a Part colour covers the visible faces (got ${JSON.stringify(painted)})`);
  assert(painted.red < MAX_STRAY, `and replaces the file colour rather than tinting it (got ${JSON.stringify(painted)})`);
  await post(page, { type: "parts", parts: [] });
  await sleep(600);
  const restored = await hueCounts(page);
  assert(restored.red > 3 * MIN_PX && restored.magenta < MAX_STRAY, `removing the Part restores the file colour (got ${JSON.stringify(restored)})`);
});

test("mesh colours: an OBJ renders the colours of its .mtl, one per usemtl", async (page) => {
  await openColoured(page, "/examples/OBJ/colored-cube.obj", "obj");
  await lookFrom(page, ISO_FRONT);
  const front = await hueCounts(page);
  assert(front.red > 3 * MIN_PX, `the +X/+Y/+Z faces use the "red" material (got ${JSON.stringify(front)})`);
  assert(front.blue < MAX_STRAY, `and none show the "blue" one (got ${JSON.stringify(front)})`);
  await lookFrom(page, ISO_BACK);
  const back = await hueCounts(page);
  assert(back.blue > 3 * MIN_PX && back.red < MAX_STRAY, `the opposite faces use the "blue" material (got ${JSON.stringify(back)})`);
  assert((await page.evaluate(() => document.getElementById("status").textContent)) === "", "a found .mtl leaves no status note");
});

test("mesh colours: an OBJ .mtl diffuse texture is applied", async (page) => {
  await openColoured(page, "/examples/OBJ/textured-quad.obj", "obj");
  await sleep(1500); // the texture decodes after the geometry
  await lookFrom(page, [0, 0, 1]);
  const t = await hueCounts(page);
  assert(t.red > 300 && t.green > 300 && t.blue > 300 && t.yellow > 300, `all four texture quadrants appear on the quad (got ${JSON.stringify(t)})`);
});

test("mesh colours: a missing .mtl falls back to the default material and says so", async (page) => {
  await openColoured(page, "/examples/OBJ/missing-mtl.obj", "obj");
  const status = await page.evaluate(() => document.getElementById("status").textContent);
  assert(/no-such-file\.mtl/.test(status) && /not found/.test(status), `the status line names the missing library (got ${JSON.stringify(status)})`);
  const stats = await viewportModelStats(page);
  assert(stats.fraction > 0.01, `the model still renders (non-background fraction ${stats.fraction.toFixed(3)})`);
});

test("dpr: off-centre picking, pinned label anchor, and orientation cube align with CSS pixels", async (page) => {
  await populate(page);
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  const box = await viewportBox(page);

  // 1. Orientation cube draws inside its scissored CSS viewport [10..122, 10..122]
  //    (plus 2 px AA margin) and a click on it snaps the view.
  await page.click("#view-menu");
  await page.click("#grid");
  await page.keyboard.press("Escape");
  await sleep(300);

  const cubeShot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const cubeStats = await page.evaluate(
    async ({ b64, ratio }) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error("decode failed"));
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const { data } = ctx.getImageData(0, 0, c.width, c.height);
          // The cube's neutral face fill is #d2d2d2 before texture filtering.
          const isCubeFace = (i) => data[i] >= 205 && data[i] <= 215 &&
            Math.abs(data[i] - data[i + 1]) < 3 && Math.abs(data[i] - data[i + 2]) < 3;
          const minPx = Math.floor(8 * ratio);
          const maxPx = Math.ceil(124 * ratio);
          const cornerPx = Math.ceil(130 * ratio);
          let inside = 0;
          let outside = 0;
          let modelLeftCss = Infinity;
          let modelRightCss = -Infinity;
          const midY = Math.round(c.height / 2);
          for (let y = 0; y < c.height; y++) {
            for (let x = 0; x < c.width; x++) {
              const i = (y * c.width + x) * 4;
              if (x < cornerPx && y < cornerPx && isCubeFace(i)) {
                if (x >= minPx && x <= maxPx && y >= minPx && y <= maxPx) inside++;
                else outside++;
              }
              if (Math.abs(y - midY) <= 2) {
                const isBg = Math.abs(data[i] - 0x1e) < 6 && Math.abs(data[i + 1] - 0x1e) < 6 && Math.abs(data[i + 2] - 0x1e) < 6;
                if (!isBg && (x > maxPx || y > maxPx)) {
                  const cssX = x / ratio;
                  if (cssX < modelLeftCss) modelLeftCss = cssX;
                  if (cssX > modelRightCss) modelRightCss = cssX;
                }
              }
            }
          }
          resolve({ inside, outside, modelLeftCss, modelRightCss, imgW: c.width, imgH: c.height });
        };
        img.src = `data:image/png;base64,${b64}`;
      }),
    { b64: cubeShot, ratio: dpr }
  );
  assert(cubeStats.inside > 40 && cubeStats.outside === 0, `DPR ${dpr}: orientation cube renders inside its 112×112 CSS viewport (inside=${cubeStats.inside}, outside=${cubeStats.outside})`);

  // Snap to Front ('1') first so the isometric control changes the view.
  await page.keyboard.press("1");
  await sleep(250);
  // View changes are debounced. Wait for the new direction, not a fixed delay.
  const viewBeforeCube = await sentCount(page, "viewChanged");
  await page.mouse.click(box.x + 10 + 226 * 112 / 280, box.y + 10 + 230 * 112 / 280);
  await page.waitForFunction(count => {
    const views = window.__sent.filter(m => m.type === "viewChanged");
    return views.length > count && views.at(-1).view.viewDirection.every(v => Math.abs(v - 1 / Math.sqrt(3)) < 1e-4);
  }, viewBeforeCube, { timeout: 5000 });
  assert((await sentCount(page, "viewChanged")) > viewBeforeCube, `DPR ${dpr}: clicking the orientation cube snaps the camera`);

  // 2. Off-centre picking: click near the model's right edge and left edge so
  //    an unscaled pick coordinate (x * dpr or x / dpr) misses the model at DPR != 1.
  await page.keyboard.press("i"); // restore iso view
  await sleep(300);
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu");
  await sleep(150);

  const pickAt = async (cssX, cssY) => {
    await page.mouse.click(box.x + cssX, box.y + cssY);
    await sleep(200);
    await page.click("#parts-new");
    await sleep(200);
    await page.evaluate(() => {
      const rows = document.querySelectorAll("#parts-body .part-row");
      const row = rows[rows.length - 1];
      const assign = [...row.querySelectorAll("button.part-btn")].find((b) => b.title?.startsWith("Assign"));
      assign?.click();
    });
    await sleep(200);
    const parts = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "partsChanged")?.parts ?? null);
    return parts?.at(-1)?.surfaces ?? [];
  };
  const rightPick = await pickAt(cubeStats.modelRightCss - 12, box.height / 2);
  const leftPick = await pickAt(cubeStats.modelLeftCss + 12, box.height / 2);
  assert(rightPick.length > 0 && rightPick.every((id) => /^face-\d+$/.test(id)), `DPR ${dpr}: off-centre right-edge click resolves to a face (got ${JSON.stringify(rightPick)})`);
  assert(leftPick.length > 0 && leftPick.every((id) => /^face-\d+$/.test(id)), `DPR ${dpr}: off-centre left-edge click resolves to a face (got ${JSON.stringify(leftPick)})`);

  // 3. Pinned dimension label sits on its anchor within a pixel:
  //    Switch to orthographic so the 3D midpoint of two symmetric clicks
  //    projects to the exact 2D midpoint (box.width/2, box.height/2).
  await page.click("#vc-ortho");
  await sleep(200);
  const beforeMeasureShot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  await page.click("#measure-menu");
  await page.click("#measure-toggle");
  await page.click("#measure-menu");
  await sleep(150);
  const cx = box.width / 2;
  const cy = box.height / 2;
  await page.mouse.click(box.x + cx - 40, box.y + cy);
  await sleep(200);
  await page.mouse.click(box.x + cx + 40, box.y + cy);
  await sleep(250);
  await page.click("#measure-pin-btn");
  await sleep(250);

  const labelShot = (await shotWithoutToast(page, () => page.locator("#app").screenshot())).toString("base64");
  const labelPos = await page.evaluate(
    async ({ b64Before, b64After, ratio, targetX, targetY }) => {
      const load = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onerror = () => reject(new Error("decode failed"));
          img.onload = () => {
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const ctx = c.getContext("2d");
            ctx.drawImage(img, 0, 0);
            resolve({ w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data });
          };
          img.src = `data:image/png;base64,${b64}`;
        });
      const [before, after] = await Promise.all([load(b64Before), load(b64After)]);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, count = 0;
      const searchR = Math.ceil(60 * ratio);
      const tx = Math.round(targetX * ratio);
      const ty = Math.round(targetY * ratio);
      for (let y = Math.max(0, ty - searchR); y <= Math.min(after.h - 1, ty + searchR); y++) {
        for (let x = Math.max(0, tx - searchR); x <= Math.min(after.w - 1, tx + searchR); x++) {
          const i = (y * after.w + x) * 4;
          const changed =
            Math.abs(after.data[i] - before.data[i]) +
            Math.abs(after.data[i + 1] - before.data[i + 1]) +
            Math.abs(after.data[i + 2] - before.data[i + 2]);
          // Any changed pixel within 60 CSS px of the anchor belongs to the
          // label sprite (dark box, accent border, white text) or the
          // symmetric dimension line between the two clicks.
          if (changed > 40) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            count++;
          }
        }
      }
      const centerCssX = count > 0 ? ((minX + maxX) / 2) / ratio : null;
      const centerCssY = count > 0 ? ((minY + maxY) / 2) / ratio : null;
      return {
        count,
        centerCssX,
        centerCssY,
        dx: centerCssX !== null ? Math.abs(centerCssX - targetX) : null,
        dy: centerCssY !== null ? Math.abs(centerCssY - targetY) : null,
      };
    },
    { b64Before: beforeMeasureShot, b64After: labelShot, ratio: dpr, targetX: cx, targetY: cy }
  );
  assert(
    labelPos.count > 20 && labelPos.dx <= 1.0 && labelPos.dy <= 1.0,
    `DPR ${dpr}: pinned dimension label sits on its anchor within 1 CSS px (dx=${labelPos.dx?.toFixed(2)}, dy=${labelPos.dy?.toFixed(2)}, pixels=${labelPos.count})`
  );
});

test("context menu: smooth surface grow (with remembered angle) and same type and radius", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  assert(box, "canvas boundingBox exists");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  await page.mouse.click(cx, cy, { button: "right" });
  await sleep(150);
  assert(await page.isVisible("#ctx-grow-face"), "Smooth surface row is visible on face right-click");
  assert(await page.isVisible("#ctx-similar-face"), "Same type and radius row is visible on B-rep face right-click");
  assert((await page.inputValue("#ctx-grow-angle")) === "20", "grow angle defaults to 20°");

  // Edit angle to 35 and trigger grow via click.
  await page.evaluate(() => (window.__sent.length = 0));
  await page.fill("#ctx-grow-angle", "35");
  await page.click("#ctx-grow-face");
  await sleep(150);
  const growReq = await page.evaluate(() =>
    window.__sent.find((m) => m.type === "selectEntitiesRequest" && m.mode === "grow")
  );
  assert(growReq && growReq.maxAngleDeg === 35, `sent grow request with maxAngleDeg=35 (got ${JSON.stringify(growReq)})`);
  await post(page, { type: "selectEntitiesReply", requestId: growReq.requestId, entityIds: [growReq.entityId, "face-2"] });
  await sleep(150);
  const growStatus = await page.textContent("#status");
  assert(growStatus && /Added 2 smooth faces/.test(growStatus), `status reports added smooth faces (got "${growStatus}")`);

  // Re-open context menu: angle 35 is remembered; test Same type and radius.
  await page.mouse.click(cx, cy, { button: "right" });
  await sleep(150);
  assert((await page.inputValue("#ctx-grow-angle")) === "35", "grow angle 35° is remembered per session");
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#ctx-similar-face");
  await sleep(150);
  const simReq = await page.evaluate(() =>
    window.__sent.find((m) => m.type === "selectEntitiesRequest" && m.mode === "similar")
  );
  assert(Boolean(simReq), "sent similar request");
  await post(page, { type: "selectEntitiesReply", requestId: simReq.requestId, entityIds: [simReq.entityId, "face-4", "face-5"] });
  await sleep(150);
  const simStatus = await page.textContent("#status");
  assert(simStatus && /Added 3 similar faces/.test(simStatus), `status reports added similar faces (got "${simStatus}")`);
});

test("entity id labels: Select > Labels shows decluttered face ids, clicking selects, hiding Part hides its labels", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  await page.click("#select-menu");
  await sleep(100);
  await page.click("#select-labels-toggle");
  await sleep(250);

  const labels = await page.evaluate(() =>
    [...document.querySelectorAll("#entity-labels-layer .entity-label")].map((el) => el.textContent)
  );
  assert(labels.length > 0 && labels.every((id) => /^face-\d+$/.test(id ?? "")), `face labels rendered (got ${JSON.stringify(labels.slice(0, 6))})`);

  // Clicking a label selects that face.
  const firstId = labels[0];
  await page.click(`#entity-labels-layer .entity-label[data-entity-id="${firstId}"]`);
  await sleep(150);
  const status = await page.textContent("#status");
  assert(status && status.includes(`Selected ${firstId}`), `clicking label selects face (status="${status}")`);

  // Hide a Part containing a labelled face and verify its label disappears.
  await page.click("#parts-new");
  await sleep(150);
  await page.hover(".part-row");
  await page.click(".part-eye");
  await sleep(250);
  const afterHide = await page.evaluate(() =>
    [...document.querySelectorAll("#entity-labels-layer .entity-label")].map((el) => el.textContent)
  );
  assert(!afterHide.includes(firstId), `hidden face ${firstId} has no label`);
});

test("role glyphs: View > Role glyphs draws on Parts with roles, hides with Part, and is not pickable", async (page) => {
  await populate(page);
  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(150);

  await page.click("#parts-new");
  await sleep(150);
  await page.hover(".part-row");
  await page.selectOption(".part-role", "fixed");
  await sleep(150);

  await page.click("#view-menu");
  await sleep(100);
  await page.click("#role-glyphs");
  await sleep(200);
  assert((await page.getAttribute("#role-glyphs", "aria-checked")) === "true", "Role glyphs toggle is checked");

  // Hiding the Part hides its glyphs without error, and clicking the viewport still picks the underlying model (glyphs are non-pickable).
  await page.hover(".part-row");
  await page.click(".part-eye");
  await sleep(150);
  await page.hover(".part-row");
  await page.click(".part-eye");
  await sleep(150);

  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(150);
  const status = await page.textContent("#status");
  assert(status && !status.includes("role"), `role glyph overlay is not pickable (status="${status}")`);
});

test("embedder events: commandCatalogue, runCommand, selectionChanged, panelFocused, and cameraChanged", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    window.__sent.length = 0;
    window.dispatchEvent(new MessageEvent("message", { data: { type: "requestCommandCatalogue", requestId: "cat-1" } }));
  });
  await sleep(100);
  const catMsg = await page.evaluate(() => window.__sent.find((m) => m.type === "commandCatalogue" && m.requestId === "cat-1"));
  assert(catMsg && Array.isArray(catMsg.commands) && catMsg.commands.length > 20, "commandCatalogue returns all Ctrl+K commands");
  assert(catMsg.commands.some((c) => c.id === "addBox" && c.available), "addBox is in commandCatalogue");

  await page.evaluate(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "runCommand", requestId: "run-1", id: "meshing-panel" } }));
  });
  await sleep(100);
  const runRes = await page.evaluate(() => window.__sent.find((m) => m.type === "runCommandResult" && m.requestId === "run-1"));
  assert(runRes && runRes.ok === true, "runCommand runs meshing-panel by id");

  await page.click("#meshing-header");
  await sleep(100);
  const focused = await page.evaluate(() => window.__sent.filter((m) => m.type === "panelFocused"));
  assert(focused.some((m) => m.panelId === "meshing-panel"), "panelFocused emits meshing-panel");

  await enablePicking(page, "surface");
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(150);
  await page.click("#parts-new");
  await sleep(150);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(200);
  const selEvents = await page.evaluate(() => window.__sent.filter((m) => m.type === "selectionChanged"));
  assert(selEvents.length > 0 && selEvents[selEvents.length - 1].counts.surface >= 1, "selectionChanged emits entity counts");
});

test("refinement regions: translucent viewport overlay, outside-bounds dimmed, and Move/Resize gizmo", async (page) => {
  await populate(page);
  await page.evaluate(() => {
    const el = document.getElementById("meshing-regions");
    let cur = el;
    while (cur) {
      if (cur.tagName === "DETAILS") cur.open = true;
      cur.classList?.remove("collapsed");
      cur = cur.parentElement;
    }
    el.value = "sphere 0 0 0 5 0.5\nsphere 9999 9999 9999 2 0.5";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(200);

  const handlesVisible = await page.isVisible("#meshing-regions-handles");
  assert(handlesVisible, "region handles row is visible when refinement regions exist");
  const optionCount = await page.locator("#meshing-region-select option").count();
  assert(optionCount === 2, `region select lists 2 regions (got ${optionCount})`);

  await page.click("#meshing-region-move");
  await sleep(150);
  assert(await page.isVisible("#meshing-region-done"), "Done button appears when Move gizmo attaches");

  await page.click("#meshing-region-done");
  await sleep(150);
  assert(!(await page.isVisible("#meshing-region-done")), "Done button hides after detaching gizmo");
});

test("refinement region gizmo under z-up: a world-Z drag moves the region along model -Y", async (page) => {
  // z-up must be posted BEFORE the geometry so setModel rotates the root the
  // same way a real z-up document arrives.
  await post(page, { type: "viewerDefaults", background: "#1e1e1e", meshSizePreset: "medium", showGridAndAxes: false, upAxis: "z", singleKeyCommands: false });
  await populate(page);
  await page.evaluate(() => {
    const el = document.getElementById("meshing-regions");
    let cur = el;
    while (cur) {
      if (cur.tagName === "DETAILS") cur.open = true;
      cur.classList?.remove("collapsed");
      cur = cur.parentElement;
    }
    el.value = "sphere 80 17 42 30 0.5";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(200);
  await page.evaluate(() => (window.__sent.length = 0));
  await page.click("#meshing-region-move");
  await sleep(250);
  const h = await gizmoHandle(page, "z");
  assert(h !== null, "the region Move gizmo's blue (world Z) handle is visible under z-up");
  if (!h) return;
  await dragFromTo(page, h.grab, [h.grab[0] + h.dir[0] * 70, h.grab[1] + h.dir[1] * 70]);
  await page.click("#meshing-region-done");
  await sleep(300);
  const region = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "meshingChanged").at(-1)?.options?.refinementRegions?.[0] ?? null);
  assert(region?.kind === "sphere", `the committed region is the sphere (got ${JSON.stringify(region)})`);
  assert(
    region.center[1] < 16 && Math.abs(region.center[0] - 80) < 0.01 && Math.abs(region.center[2] - 42) < 0.01,
    `world-Z drag moved the region along model -Y only (got centre ${JSON.stringify(region.center)})`
  );
});

test("clip multi-plane and section box: adds up to 3 planes, toggles section box, and persists in viewChanged", async (page) => {
  await populate(page);
  await page.evaluate(() => (window.__sent.length = 0));

  await page.click("#vc-more");
  await sleep(100);
  await page.click("#clip-add-plane");
  await sleep(200);
  const slotCount = await page.locator("#clip-slots .clip-slot").count();
  assert(slotCount === 2, `adding a second plane shows 2 slot buttons (got ${slotCount})`);

  await page.click("#clip-box-toggle");
  await sleep(700); // wait for 500ms debounced viewChanged
  const saved = await page.evaluate(() =>
    window.__sent.filter((m) => m.type === "viewChanged").at(-1)?.view ?? null
  );
  assert(saved && Array.isArray(saved.clipPlanes) && saved.clipPlanes.length === 2, `viewChanged carries 2 clipPlanes (got ${JSON.stringify(saved?.clipPlanes)})`);
  assert(saved && saved.clipBox && Array.isArray(saved.clipBox.minFrac), `viewChanged carries clipBox (got ${JSON.stringify(saved?.clipBox)})`);
});

const DPR_ACCEPTANCE_NAMES = new Set([
  "framing: the model occupies a sane fraction of the viewport",
  "picking: a canvas click in Surf mode resolves to a real surface entity",
  "gizmo: dragging the X arrow previews a Move along X only; Apply commits it once",
  "clip P3: an axis-aligned clip is capped too",
  "dpr: off-centre picking, pinned label anchor, and orientation cube align with CSS pixels",
]);
const DPR_RATIOS = process.env.WEBVIEW_DPR ? [Number(process.env.WEBVIEW_DPR)] : [1, 1.25, 1.5, 2];

async function runCaseList(browser, base, list, dpr) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: dpr });
  // Count every frame the render scheduler asks for. Installed before any page
  // script runs, so `viewer.ts`'s injected frame source picks up the wrapper.
  await context.addInitScript(() => {
    window.__rafCount = 0;
    const original = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      window.__rafCount++;
      return original(cb);
    };
  });
  try {
    for (const c of list) {
      console.log(`\n${c.name} [DPR=${dpr}]`);
      const page = await context.newPage();
      // An uncaught exception in the webview is a failure even if every
      // assertion below still happens to pass — the screenshot harness never
      // noticed these at all.
      page.on("pageerror", (err) => {
        failures++;
        console.error(`  ✗ uncaught page error: ${err.message}`);
      });
      try {
        // Every other case drives the floating toolbar, which the ribbon replaces.
        await openHarness(page, base, { ribbon: c.name.startsWith("ribbon:") });
        // Menu items are what these cases drive; "menus:" cases cover the folding.
        if (!c.name.startsWith("menus:")) await page.evaluate(() => { for (const f of document.querySelectorAll("details.tb-fold")) f.open = true; });
        await c.run(page);
      } catch (err) {
        failures++;
        console.error(`  ✗ ${c.name}: ${err.message}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await context.close();
  }
}

/**
 * `WEBVIEW_SHARD=i/n` (1-based) runs every n-th case. Cases are dealt out one
 * by one, so the slow families, which sit together in this file, spread evenly.
 * Give each part a machine of its own: some cases time an animation, and the
 * browser draws on the CPU, so they fail when several browsers share it.
 */
function shardOf(list) {
  const raw = process.env.WEBVIEW_SHARD;
  if (!raw) return list;
  const [, i, n] = (/^(\d+)\/(\d+)$/.exec(raw) ?? []).map(Number);
  if (!(i >= 1 && i <= n)) throw new Error(`WEBVIEW_SHARD must be i/n with 1 <= i <= n (got "${raw}")`);
  return list.filter((_, k) => k % n === i - 1);
}

async function main() {
  if (!nodeSupportsPlaywright()) {
    // Not a failure: playwright-core would `process.exit(1)` at module load, so
    // the only safe response is to never import it. Same guard/reason as
    // src/renderService.ts's `nodeSupportsPlaywright()`.
    console.log(
      `Skipping webview tests: Node ${process.versions.node} is below Playwright's minimum (${MIN_NODE_MAJOR_FOR_PLAYWRIGHT}).`
    );
    process.exit(0);
  }
  for (const f of ["body.html", "geometry.json", "registry.json"]) {
    if (!fs.existsSync(path.join(FIX, f))) {
      console.error(`Missing fixture ${f} — run \`node scripts/screenshots/make-fixtures.mjs\` first.`);
      process.exit(1);
    }
  }
  if (!fs.existsSync(path.join(ROOT, "media", "viewer.js"))) {
    console.error("Missing media/viewer.js — run `npm run build` first.");
    process.exit(1);
  }

  const { chromium } = await import("playwright");
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Harness server: ${base}`);

  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS, ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}) });

  try {
    const only = process.env.WEBVIEW_TEST_ONLY; // substring filter for iterating on one case
    const filtered = shardOf(CASES.filter((x) => !only || x.name.includes(only)));
    if (!process.env.WEBVIEW_DPR) {
      await runCaseList(browser, base, filtered, 1);
    }
    const dprCases = filtered.filter((x) => DPR_ACCEPTANCE_NAMES.has(x.name));
    if (dprCases.length > 0) {
      for (const dpr of DPR_RATIOS) {
        if (!process.env.WEBVIEW_DPR && dpr === 1) continue; // already ran at DPR=1 above
        console.log(`\n── DPR acceptance pass (devicePixelRatio = ${dpr}) ──`);
        await runCaseList(browser, base, dprCases, dpr);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  console.log(
    failures
      ? `\nWebview tests FAILED: ${failures} of ${checks} checks (DPRs tested: ${DPR_RATIOS.join(", ")}).`
      : `\nWebview tests passed (${checks} checks, DPRs tested: ${DPR_RATIOS.join(", ")}).`
  );
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// Rust/WASM core in the webview (roadmap 6.5). The wasm is fetched lazily, only
// for a mesh at or above CAD_CORE_MIN_WORK (20 000) triangles; a small mesh must
// never request it. This harness serves the repo with no CSP, so it proves the
// staged path and the lazy trigger, not the CSP directives (`test:integration`).
test("cad-core wasm: fetched for a 26k-triangle mesh, never for a cube, and the model still opens", async (page) => {
  const wasmRequests = [];
  const errors = [];
  page.on("request", (r) => { if (r.url().includes("cad_core_bg.wasm")) wasmRequests.push(r.url()); });
  page.on("pageerror", (e) => errors.push(String(e)));

  await openColoured(page, "/examples/STL/cube.stl", "stl");
  assert(wasmRequests.length === 0, `opening a cube loads no WASM (requests: ${JSON.stringify(wasmRequests)})`);

  // A bumpy 80 x 163 height field: 25 920 triangles, thousands of facets (kept whole).
  const nx = 80, nz = 163;
  const h = (i, j) => Math.sin(i * 0.9) * Math.cos(j * 0.7);
  const lines = ["solid grid"];
  const tri = (a, b, c) => {
    lines.push("facet normal 0 1 0", "outer loop", ...[a, b, c].map((p) => `vertex ${p[0]} ${p[1]} ${p[2]}`), "endloop", "endfacet");
  };
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const p = (a, b) => [a, h(a, b), b];
    tri(p(i, j), p(i, j + 1), p(i + 1, j));
    tri(p(i + 1, j), p(i, j + 1), p(i + 1, j + 1));
  }
  lines.push("endsolid grid");
  await post(page, { type: "loadUrl", url: `data:application/octet-stream;base64,${Buffer.from(lines.join("\n")).toString("base64")}`, format: "stl" });
  await sleep(4000);
  assert(wasmRequests.length >= 1 && wasmRequests[0].includes("/dist/cad-core/cad_core_bg.wasm"), `a large mesh fetches the staged module (requests: ${JSON.stringify(wasmRequests)})`);
  const status = await page.evaluate(() => document.getElementById("status").textContent);
  assert(!/fail|error/i.test(status), `the large mesh opens without an error (status ${JSON.stringify(status)})`);
  assert(errors.length === 0, `no page errors (got ${JSON.stringify(errors)})`);
  const b = stlBounds(await exportBytes(page, "stl"));
  assert(b.tris === nx * nz * 2, `the export keeps every triangle (got ${b.tris})`);
});

/**
 * NACA four-digit sections and lofted wings (roadmap 2.4): the File-menu
 * dialogs, the one-batch insert (sections + loft in a single `editsChanged`
 * post), and the one-shot post-geometry hook (edge selection for a section,
 * wing Parts for a wing). The ribbon Sketch items click these same menu rows,
 * so driving the menu covers both.
 *
 * Every assertion is bug-injected before trusting: a dialog that posted
 * per-op, a hook that fired twice, and a Parts step that guessed all turn
 * the suite red (verified by mutating `pushMany`, the hook consumption, and
 * `classifyWingFaces` respectively).
 */
test("sheet form panel: real standalone webview markup applies templates, filters layers, and saves a template", async (page) => {
  const fix = fixture("sheet-form");
  // Inject the VS Code API stub inside the panel's own CSP nonce, before its
  // generated script runs; the real HTML/script then drives everything.
  const html = fix.html.replace(
    "<head>",
    `<head><script nonce="${fix.nonce}">window.__sent=[];window.acquireVsCodeApi=()=>({postMessage(m){window.__sent.push(m);},getState(){},setState(){}});</script>`
  );
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "ready"), null, { timeout: 5000 });
  const templates = [
    {
      name: "company-a3",
      readOnly: true,
      views: ["front", "top"],
      projection: "third",
      paper: "A3",
      scale: "1:2",
      format: "dxf",
      title: "Default title",
      fields: { author: "A. Drafter", drawingNumber: "D-42" },
      layers: ["layer-1"],
      holeCallouts: true,
    },
  ];
  await page.evaluate((t) => window.postMessage({ type: "templates", templates: t }, "*"), templates);
  await sleep(150);
  const options = await page.evaluate(() => [...document.querySelectorAll("#template option")].map((o) => o.textContent));
  assert(options.some((t) => t.startsWith("company-a3") && t.includes("built-in")), `the panel lists host templates (got ${JSON.stringify(options)})`);
  const layerBoxes = await page.evaluate(() =>
    [...document.querySelectorAll(".layer")].map((c) => ({ value: c.value, label: c.parentElement.textContent.trim(), checked: c.checked }))
  );
  assert(
    layerBoxes.length === 2 && layerBoxes.every((c) => c.checked) && layerBoxes[0].label.includes("Walls") && layerBoxes[1].label.includes("Bolt holes"),
    `the standalone Layers fieldset renders both checkboxes checked by default (got ${JSON.stringify(layerBoxes)})`
  );

  await page.selectOption("#template", "company-a3");
  await sleep(100);
  const applied = await page.evaluate(() => ({
    projection: document.getElementById("projection").value,
    paper: document.getElementById("paper").value,
    scale: document.getElementById("scale").value,
    format: document.getElementById("format").value,
    author: document.getElementById("author").value,
    drawingNumber: document.getElementById("drawingNumber").value,
    holeCallouts: document.getElementById("holeCallouts").checked,
    views: [...document.querySelectorAll(".view")].filter((c) => c.checked).map((c) => c.value),
    layers: [...document.querySelectorAll(".layer")].filter((c) => c.checked).map((c) => c.value),
  }));
  assert(
    applied.projection === "third" && applied.paper === "A3" && applied.scale === "1:2" && applied.format === "dxf" &&
      applied.author === "A. Drafter" && applied.drawingNumber === "D-42" && applied.holeCallouts === true &&
      JSON.stringify(applied.views) === JSON.stringify(["front", "top"]) && JSON.stringify(applied.layers) === JSON.stringify(["layer-1"]),
    `applying a template updates views, sheet settings, title block and layer checkboxes (got ${JSON.stringify(applied)})`
  );

  // Manual layer toggle + Export: all-checked stays minimal (no layers field);
  // restricting to a subset returns exactly that list.
  await page.evaluate(() => document.querySelector('.layer[value="layer-2"]').click());
  await page.evaluate(() => document.getElementById("export").click());
  let sent = await page.evaluate(() => window.__sent.findLast((m) => m.type === "export") ?? null);
  assert(!!sent && sent.settings.layers === undefined, `all layers checked stays minimal (got ${JSON.stringify(sent?.settings?.layers)})`);
  await page.evaluate(() => document.querySelector('.layer[value="layer-1"]').click());
  await page.evaluate(() => document.getElementById("export").click());
  sent = await page.evaluate(() => window.__sent.filter((m) => m.type === "export").at(-1));
  assert(!!sent && JSON.stringify(sent.settings.layers) === JSON.stringify(["layer-2"]), `Export returns the restricted layer list (got ${JSON.stringify(sent?.settings?.layers)})`);

  // Hole dimensions: a form alone stays a plain word; holes, origin and
  // direction make it a set, further sets come from the JSON field, and a
  // template puts each back where it was.
  const exported = async () => {
    await page.evaluate(() => document.getElementById("export").click());
    return page.evaluate(() => window.__sent.filter((m) => m.type === "export").at(-1).settings.holeDimensions);
  };
  assert((await exported()) === undefined, "hole dimensions are off by default");
  await page.selectOption("#holeDimensions", "chain");
  assert((await exported()) === "chain", "a form alone is sent as its name");
  await page.click("#dimSelected");
  await page.fill("#dimFrom", "10, 20.5 0");
  await page.selectOption("#dimAlong", "row");
  const set = { form: "chain", holes: ["face-7", "face-9"], from: [10, 20.5, 0], along: "row" };
  let dims = await exported();
  assert(JSON.stringify(dims) === JSON.stringify(set), `the selected faces, a point and a direction make one set (got ${JSON.stringify(dims)})`);
  const pulled = async () => { await page.evaluate(() => document.getElementById("export").click()); return page.evaluate(() => { const s = window.__sent.filter((m) => m.type === "export").at(-1).settings; return [s.exploded, s.views]; }); };
  await page.selectOption("#exploded", "Service");
  let [exploded, drawn] = await pulled();
  assert(eq(exploded, { "iso-ftr": "Service" }) && drawn.includes("iso-ftr"), `an exploded view goes to the isometric view, which is added to the sheet (got ${JSON.stringify([exploded, drawn])})`);
  await page.fill("#explodedStep", "2");
  await page.selectOption("#explodedIn", "front");
  assert(eq((await pulled())[0], { front: { name: "Service", step: 2 } }), "it can stop at a step, and sit in another view");
  await page.selectOption("#exploded", "");
  assert((await pulled())[0] === undefined, "without one nothing is sent");
  const second = { form: "baseline", view: "top", from: "top-left" };
  await page.fill("#dimMore", JSON.stringify(second));
  dims = await exported();
  assert(JSON.stringify(dims) === JSON.stringify([set, second]), `a further set is added to the first (got ${JSON.stringify(dims)})`);
  await page.evaluate((t) => window.postMessage({ type: "templates", templates: t }, "*"), [{ name: "sets", holeDimensions: [second, set] }, { name: "one", holeDimensions: [set, "coordinate"] }]);
  await sleep(100);
  for (const [name, want] of [["sets", [second, set]], ["one", [set, "coordinate"]]]) {
    await page.selectOption("#template", name);
    dims = await exported();
    assert(JSON.stringify(dims) === JSON.stringify(want), `a template's sets survive the form (got ${JSON.stringify(dims)})`);
  }

  // A straight section has its own fields. Everything else about sections is JSON.
  const sections = async () => {
    await page.evaluate(() => document.getElementById("export").click());
    return page.evaluate(() => window.__sent.filter((m) => m.type === "export").at(-1).settings.sections);
  };
  assert((await sections()) === undefined, "no section by default");
  await page.selectOption("#cutAxis", "y");
  await page.fill("#cutAt", "2,5");
  await page.selectOption("#cutView", "top");
  const cut = { id: "A", view: "top", origin: [0, 2.5, 0], normal: [0, 1, 0] };
  let cuts = await sections();
  assert(JSON.stringify(cuts) === JSON.stringify([cut]), `the fields make one section (got ${JSON.stringify(cuts)})`);
  await page.fill("#cutAt", "middle");
  await sections();
  assert((await page.textContent("#warn")) === "Cut at needs a number.", "a position that is not a number is reported, not read as zero");
  await page.evaluate(() => { document.getElementById("warn").textContent = ""; });
  const stepped = { id: "B", view: "top", points: [[0, 0, 0], [5, 0, 0], [5, 0, 2]] }, slanted = { id: "C", view: "front", origin: [0, 0, 0], normal: [1, 1, 0] };
  await page.evaluate((t) => window.postMessage({ type: "templates", templates: t }, "*"), [{ name: "two", sections: [cut, stepped] }, { name: "slanted", sections: [slanted] }]);
  await sleep(100);
  for (const [name, want, axis] of [["two", [cut, stepped], "y"], ["slanted", [slanted], ""]]) {
    await page.selectOption("#template", name);
    cuts = await sections();
    assert(JSON.stringify(cuts) === JSON.stringify(want) && (await page.inputValue("#cutAxis")) === axis, `a template's sections survive the form (got ${JSON.stringify(cuts)})`);
  }

  // Breaks are JSON: sent as given, put back by a template, and a typing error
  // is reported instead of exported.
  const breaks = [{ axis: "x", from: 500, to: 5500, view: "front" }];
  const exports = () => page.evaluate(() => window.__sent.filter((m) => m.type === "export").map((m) => m.settings.breaks ?? null));
  assert((await exports()).every((b) => b === null), "views are whole by default");
  await page.fill("#breaks", "[{");
  const before = (await exports()).length;
  await page.evaluate(() => document.getElementById("export").click());
  assert((await exports()).length === before && /Breaks is not valid JSON/.test(await page.textContent("#warn")), "broken JSON for breaks is reported and nothing is exported");
  await page.evaluate((t) => window.postMessage({ type: "templates", templates: t }, "*"), [{ name: "beam", breaks }]);
  await sleep(100);
  await page.selectOption("#template", "beam");
  await page.evaluate(() => document.getElementById("export").click());
  assert(JSON.stringify((await exports()).at(-1)) === JSON.stringify(breaks), `a template's breaks fill the form and are exported (got ${JSON.stringify((await exports()).at(-1))})`);

  // Hatch patterns: the host picks and reads the file, the panel names what is in
  // it, and the pattern field gives one for the rest and others by Part.
  const hatches = async () => {
    await page.evaluate(() => document.getElementById("export").click());
    return page.evaluate(() => window.__sent.filter((m) => m.type === "export").at(-1).settings.hatchPatterns);
  };
  assert((await hatches()) === undefined, "the usual hatches are the default");
  await page.click("#hatchPick");
  assert(await page.evaluate(() => window.__sent.some((m) => m.type === "pickHatchFile")), "Browse asks the host for a file");
  await page.evaluate(() => window.postMessage({ type: "hatchFile", file: "/shop/a.pat", names: ["ANSI31", "ANSI33"], skipped: ['"BAD": line 9 has a spacing of zero'] }, "*"));
  await sleep(100);
  assert((await page.textContent("#hatchNames")) === "ANSI31, ANSI33" && /"BAD": line 9/.test(await page.textContent("#warn")), "the panel lists the patterns and says which cannot be drawn");
  let hatch = await hatches();
  assert(JSON.stringify(hatch) === '{"file":"/shop/a.pat"}', `a file alone is enough (got ${JSON.stringify(hatch)})`);
  await page.fill("#hatchUse", "ANSI31; Bush = ANSI33 ;");
  await page.fill("#hatchScale", "25.4");
  const wantedHatch = { file: "/shop/a.pat", scale: 25.4, use: { "*": "ANSI31", Bush: "ANSI33" } };
  hatch = await hatches();
  assert(JSON.stringify(hatch) === JSON.stringify(wantedHatch), `patterns by Part and a scale are exported (got ${JSON.stringify(hatch)})`);
  await page.evaluate((t) => window.postMessage({ type: "templates", templates: t }, "*"), [{ name: "shop", hatchPatterns: { ...wantedHatch, scale: 2 } }]);
  await sleep(100);
  await page.selectOption("#template", "shop");
  hatch = await hatches();
  assert(JSON.stringify(hatch) === JSON.stringify({ ...wantedHatch, scale: 2 }), `a template's patterns survive the form (got ${JSON.stringify(hatch)})`);
  await page.evaluate(() => window.postMessage({ type: "hatchFile", problem: "Not a pattern file." }, "*"));
  await sleep(100);
  assert((await page.textContent("#warn")) === "Not a pattern file.", "a file that cannot be read is reported");

  // Save as template sends the current settings to the host and leaving the
  // panel posts cancel.
  await page.fill("#title", "Assembly sheet");
  await page.evaluate(() => document.getElementById("save").click());
  const saved = await page.evaluate(() => window.__sent.findLast((m) => m.type === "saveTemplate") ?? null);
  assert(!!saved && saved.settings.title === "Assembly sheet" && saved.settings.projection === "third", `Save as template posts the current settings (got ${JSON.stringify(saved?.settings)})`);
  await page.evaluate(() => document.getElementById("cancel").click());
  assert(await page.evaluate(() => window.__sent.some((m) => m.type === "cancel")), "Cancel posts the cancel message");
});

const nacaB64F32 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString("base64");
const nacaB64U32 = (arr) => {
  const a = new Uint32Array(arr);
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
};
const nacaEdge = (i) => ({ positions: nacaB64F32([0, 0, 0, 1, 0, 0]), edgeId: `edge-${i}`, smooth: false });

test("naca: the section dialog refuses a bad code with no host traffic, then inserts two splines in one batch", async (page) => {
  await populate(page);
  const baseEdges = fixture("geometry").edges.length;
  await page.click("#file-menu");
  await sleep(150);
  await page.click("#menu-naca");
  await sleep(200);
  const rendered = await page.evaluate(() => document.getElementById("naca-sheet")?.getClientRects().length ?? 0);
  assert(rendered > 0, "the NACA dialog is genuinely rendered (non-zero client rects, not just the attribute)");

  const editsCount = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  const before = await editsCount();
  await page.fill('#naca-sheet input[name="code"]', "0000");
  await page.click("#naca-sheet .naca-foot .compose-apply");
  await sleep(150);
  const err = await page.evaluate(() => document.querySelector("#naca-sheet .naca-error")?.textContent ?? "");
  assert(/four-digit/.test(err), `an invalid code is refused in the dialog (got ${JSON.stringify(err)})`);
  assert((await editsCount()) === before, "a refused dialog posts no editsChanged");

  await page.fill('#naca-sheet input[name="code"]', "0012");
  await page.click("#naca-sheet .naca-foot .compose-apply");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length > n, before);
  const batches = await page.evaluate((n) => (window.__sent ?? []).filter((m) => m.type === "editsChanged").slice(n), before);
  assert(batches.length === 1, `one batch = one editsChanged, not one per section op (got ${batches.length})`);
  const ops = batches[0].ops;
  const tail = ops.slice(-2);
  assert(
    tail.length === 2 && tail[0].op === "addSpline" && tail[1].op === "addSpline" && tail[1].coincident === "reuse",
    `the batch ends in upper/lower splines with shared-endpoint reuse (got ${JSON.stringify(ops.map((o) => o.op))})`
  );
  const hidden = await page.evaluate(() => document.getElementById("naca-sheet")?.hidden ?? null);
  assert(hidden === true, "the dialog closes on insert");

  // The replayed geometry selects the predicted edges (base + 2).
  const geom = fixture("geometry");
  const n = ops.length;
  await post(page, {
    ...geom,
    edges: Array.from({ length: baseEdges + 2 }, (_, i) => nacaEdge(i)),
    opOutcomes: Array.from({ length: n }, (_, i) => ({ index: i, kind: ops[i].op, applied: true })),
    opBuckets: [],
    sketchEntities: [],
  });
  await sleep(400);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/2 sketch edges selected/.test(status), `the new section edges are selected on arrival (status ${JSON.stringify(status)})`);
  const sel = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "selectionChanged" && m.counts?.line === 2) ?? null);
  assert(sel && JSON.stringify(sel).includes(`edge-${baseEdges}`), `the selection names the predicted edge ids (got ${JSON.stringify(sel)?.slice(0, 200)})`);
});

test("naca: a stale insert hook (undone before geometry arrives) is dropped, never applied to the wrong ops", async (page) => {
  await populate(page);
  await page.click("#file-menu");
  await sleep(150);
  await page.click("#menu-naca");
  await sleep(200);
  const before = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  await page.fill('#naca-sheet input[name="code"]', "0012");
  await page.click("#naca-sheet .naca-foot .compose-apply");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length > n, before);
  // Undo before any geometry arrives: the pending hook's op indices are stale.
  await page.click("#edits-undo");
  await sleep(200);
  const geom = fixture("geometry");
  await post(page, { ...geom, opOutcomes: [], opBuckets: [], sketchEntities: [] });
  await sleep(400);
  const sel = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "selectionChanged") ?? null);
  assert(!sel || sel.counts?.line === 0, `no section edges are selected from a stale hook (got ${JSON.stringify(sel)?.slice(0, 200)})`);
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(!/sketch edges selected/.test(status), `no success status from a stale hook (got ${JSON.stringify(status)})`);
});

test("naca: the wing dialog inserts sections plus loft in one batch and names the four wing Parts", async (page) => {
  await populate(page);
  // Start from an empty Parts list: the wing flow only auto-creates into one.
  await post(page, { type: "parts", parts: [] });
  await sleep(150);
  const baseEdges = fixture("geometry").edges.length;
  await page.click("#file-menu");
  await sleep(150);
  await page.click("#menu-wing");
  await sleep(200);
  const rendered = await page.evaluate(() => document.getElementById("naca-sheet")?.getClientRects().length ?? 0);
  assert(rendered > 0, "the wing dialog is genuinely rendered");
  const rows = await page.evaluate(() => document.querySelectorAll("#naca-sheet .naca-station").length);
  assert(rows === 3, `the wing dialog opens with 3 default stations (got ${rows})`);

  const editsBefore = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length);
  await page.fill('#naca-sheet .naca-grid input[name="points"]', "60");
  await page.click("#naca-sheet .naca-foot .compose-apply");
  await sleep(150);
  const wingErr = await page.evaluate(() => document.querySelector("#naca-sheet .naca-error")?.textContent ?? "");
  assert(/10, 30/.test(wingErr), `denser wing sections are refused in the dialog (got ${JSON.stringify(wingErr)})`);
  assert((await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length)) === editsBefore, "a refused wing dialog posts no editsChanged");
  await page.fill('#naca-sheet .naca-grid input[name="points"]', "30");
  await page.click("#naca-sheet .naca-foot .compose-apply");
  await page.waitForFunction((n) => (window.__sent ?? []).filter((m) => m.type === "editsChanged").length > n, editsBefore);
  const batches = await page.evaluate((n) => (window.__sent ?? []).filter((m) => m.type === "editsChanged").slice(n), editsBefore);
  assert(batches.length === 1, `the wing is one batch = one editsChanged (got ${batches.length})`);
  const ops = batches[0].ops;
  const wtail = ops.slice(-7);
  assert(
    wtail.length === 7 && wtail.filter((o) => o.op === "addSpline").length === 6 && wtail[6].op === "loft",
    `the batch ends in 6 section splines plus one loft (got ${JSON.stringify(ops.map((o) => o.op))})`
  );
  const loft = wtail[6];
  const wn = ops.length;
  const expectedSets = [0, 1, 2].map((s) => [`edge-${baseEdges + s * 2}`, `edge-${baseEdges + s * 2 + 1}`]);
  assert(
    JSON.stringify(loft.profileEdgeSets) === JSON.stringify(expectedSets),
    `the loft predicts contiguous edge ids from the live edge count (got ${JSON.stringify(loft.profileEdgeSets)}, want ${JSON.stringify(expectedSets)})`
  );

  // The replayed wing: 4 produced faces with known normals, 104 edges.
  const face = (faceId, tri) => ({ positions: nacaB64F32(tri.flat()), indices: nacaB64U32([0, 1, 2]), groupId: "solid-0", faceId });
  const wingMeshes = [
    face("face-0", [[400, 500, 70], [600, 500, 70], [500, 600, 74]]), // upper (+Z)
    face("face-1", [[400, 500, 30], [500, 600, 26], [600, 500, 30]]), // lower (-Z)
    face("face-2", [[0, 0, 0], [1, 0, 0], [0, 0, 1]]), // root cap (-Y at span 0)
    face("face-3", [[0, 1000, 0], [0, 1000, 1], [1, 1000, 0]]), // tip cap (+Y at span 1000)
  ];
  await post(page, {
    type: "geometry",
    meshes: wingMeshes,
    edges: Array.from({ length: baseEdges + 6 }, (_, i) => nacaEdge(i)),
    points: [],
    tree: { id: "root", label: "STEP", children: [] },
    opOutcomes: Array.from({ length: wn }, (_, i) => ({ index: i, kind: ops[i].op, applied: true })),
    opBuckets: [{ op: wn - 1, kind: "loft", roles: { produced: ["face-0", "face-1", "face-2", "face-3"] } }],
    sketchEntities: [],
    guideIds: [],
  });
  await sleep(400);
  const partsMsg = await page.evaluate(() => (window.__sent ?? []).findLast((m) => m.type === "partsChanged") ?? null);
  assert(partsMsg && partsMsg.parts.length === 4, `one Parts write with 4 wing Parts (got ${JSON.stringify(partsMsg?.parts?.map((p) => p.name))})`);
  const byName = Object.fromEntries((partsMsg?.parts ?? []).map((p) => [p.name, p.surfaces]));
  assert(
    JSON.stringify(byName) === JSON.stringify({ Root: ["face-2"], Tip: ["face-3"], "Upper skin": ["face-0"], "Lower skin": ["face-1"] }),
    `Parts are Root/Tip/Upper/Lower on the right faces (got ${JSON.stringify(byName)})`
  );
  const status = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(/3-station wing/.test(status) && /Root, Tip, Upper skin, Lower skin/.test(status), `the status names the wing and its Parts (got ${JSON.stringify(status)})`);
  // The hook is one-shot: a second identical geometry arrival must not re-run it.
  const partsWrites = () => page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "partsChanged").length);
  const writesBefore = await partsWrites();
  await post(page, {
    type: "geometry",
    meshes: wingMeshes,
    edges: Array.from({ length: baseEdges + 6 }, (_, i) => nacaEdge(i)),
    points: [],
    tree: { id: "root", label: "STEP", children: [] },
    opOutcomes: Array.from({ length: wn }, (_, i) => ({ index: i, kind: ops[i].op, applied: true })),
    opBuckets: [{ op: wn - 1, kind: "loft", roles: { produced: ["face-0", "face-1", "face-2", "face-3"] } }],
    sketchEntities: [],
    guideIds: [],
  });
  await sleep(400);
  assert((await partsWrites()) === writesBefore, "a second geometry arrival writes no more Parts (one-shot hook)");

  const status2 = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");
  assert(status2 === "", `a second geometry arrival leaves a clean status (got ${JSON.stringify(status2)})`);
});
