/**
 * Playwright screenshot harness for the CAD-Preview docs.
 *
 * Loads the REAL webview bundle (`media/viewer.js` + `media/viewer.css`) into a
 * headless Chromium page, stubs `acquireVsCodeApi`, and posts the JSON message
 * fixtures produced by `make-fixtures.mjs` (genuine OCCT geometry + a real Gmsh
 * mesh) so the UI shows real content. It then drives each panel and writes one
 * PNG per feature to `doc/public/screenshots/`.
 *
 * Run `node scripts/screenshots/make-fixtures.mjs` first (the `docs:screenshots`
 * npm script chains build → fixtures → this). See scripts/screenshots/README.md.
 */
import { chromium } from "playwright";
import * as fs from "fs";
import * as path from "path";
// The server, harness page, Chromium flags and the load-bearing `populate()`
// ordering live in `harness.mjs`, shared with `../webview-test/run.mjs` — see
// that module's header for why this one is factored out when `mcp-smoke`/`perf`
// deliberately are not.
import { ROOT, LAUNCH_ARGS, fixture, sleep, startServer, openHarness, post, postMeshingResult, populate } from "./harness.mjs";

const OUT = path.join(ROOT, "doc", "public", "screenshots");
const IMAGES = path.join(ROOT, "images");

async function shoot(page, target, file) {
  const outPath = path.join(OUT, file);
  if (target.clip) {
    await page.screenshot({ path: outPath, clip: target.clip });
  } else if (target.sel) {
    await page.locator(target.sel).screenshot({ path: outPath });
  } else {
    await page.screenshot({ path: outPath, fullPage: false });
  }
  const kb = (fs.statSync(outPath).size / 1024).toFixed(0);
  console.log(`  ✓ ${file} (${kb} KB)`);
}

/**
 * The two hero shots show the document chip and the status bar's kernel
 * readiness, which the shared `populate()` deliberately does not post (the
 * webview tests assert the chip is NOT rendered before its first message). The
 * values are what a real session of this fixture would show: `bull.stp` opened
 * with its three sidecar edits unsaved, OCCT having loaded it and — once a mesh
 * exists — Gmsh having generated one.
 */
async function heroChrome(page, { gmsh }) {
  await post(page, { type: "documentInfo", name: "bull.stp", path: "/work/bull.stp", format: "step", dirty: true, unsavedEdits: 3 });
  await post(page, {
    type: "kernelStatus",
    state: { occt: "ready", gmsh: gmsh ? "ready" : "idle", meshio: "idle", ftetwild: "idle", mmg: "idle", openscad: "idle" },
  });
  // The same library the fe-mesh-panel shot posts, so the Preset picker reads
  // like a session that has the built-in starters rather than the pre-hydration
  // placeholder. Display only: nothing is applied or written.
  await post(page, {
    type: "meshingPresets",
    presets: [
      { name: "balanced", description: null, unit: "mm", engine: "gmsh", readOnly: true },
      { name: "my-coarse", description: "Shop preset", unit: "mm", engine: "gmsh" },
    ],
  });
  await sleep(150);
}

/**
 * Sum of triangle areas for one face of the fixture geometry, in the fixture's
 * own units — what a real `entityFactsResult` would report for a planar face
 * (exact for a plane, which is the only kind the hero shot asks about).
 */
function fixtureFaceArea(faceId) {
  const geo = fixture("geometry");
  const mesh = geo.meshes.find((m) => m.faceId === faceId);
  if (!mesh) return null;
  // Copy out of the Buffer: a small Buffer's `.buffer` is the process-wide 8KB
  // pool, so viewing it directly reads unrelated bytes (and a non-4-aligned
  // offset throws) — the same trap gltfParser.ts documents.
  const bytes = (b64) => {
    const b = Buffer.from(b64, "base64");
    return new Uint8Array(b).buffer;
  };
  const pos = new Float32Array(bytes(mesh.positions));
  const idx = new Uint32Array(bytes(mesh.indices));
  let area = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = u[1] * v[2] - u[2] * v[1];
    const cy = u[2] * v[0] - u[0] * v[2];
    const cz = u[0] * v[1] - u[1] * v[0];
    area += 0.5 * Math.hypot(cx, cy, cz);
  }
  return area;
}

/**
 * Stages the main hero shot like the design mockup: Edits collapsed, and a face
 * selected so the selection pill shows. Harness-only — nothing here is persisted.
 * The pill is driven the way a real session drives it: a genuine click on the
 * canvas posts a real `entityFactsRequest`, and the reply carries that request's
 * own id and the picked face's own area (summed from the fixture triangles), so
 * the picture is the real card with real numbers, not a mock-up.
 */
async function heroSelection(page) {
  await page.click("#edits-header > .panel-chevron");
  await page.click("#select-menu");
  await page.click("#sel-toggle");
  await page.click('.sel-mode[data-mode="surface"]');
  await page.click("#select-menu"); // close it, so the next canvas click is a pick
  await sleep(150);
  const box = await page.locator("#app").boundingBox();
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
  await sleep(300);
  const req = await page.evaluate(() => (window.__sent ?? []).filter((m) => m.type === "entityFactsRequest").at(-1) ?? null);
  if (!req) throw new Error("heroSelection: the click did not select a face (no entityFactsRequest)");
  const area = fixtureFaceArea(req.entityId);
  await post(page, {
    type: "entityFactsResult",
    requestId: req.requestId,
    facts: {
      entityId: req.entityId, kind: "face",
      bbox: { min: [0, 0, 0], max: [1, 1, 0], diagonal: Math.SQRT2 },
      center: [0, 0, 0], area, length: null,
      normal: [0, 0, 1], planeOrigin: [0, 0, 0], surfaceType: "plane",
      surfaceParams: { kind: "plane", origin: [0, 0, 0], normal: [0, 0, 1] }, curveType: null,
    },
  });
  // The pointer is still over the model, so the readout in the status bar keeps
  // showing (as in the mockup), but the hover tooltip that follows a pick mode would
  // sit on top of the orientation cube — drop just that.
  await page.evaluate(() => document.getElementById("hover-tip")?.classList.add("hidden"));
  await sleep(200);
}

/** The Advanced group ships collapsed; open it so its panels are visible. */
async function openAdvanced(page) {
  const collapsed = await page.evaluate(() => document.getElementById("advanced-group")?.classList.contains("collapsed") ?? false);
  if (collapsed) await page.click("#advanced-header > .panel-chevron");
  await sleep(150);
}

/** Answer the panel's last `requestType` message with a fixture, keyed to its requestId. */
async function answer(page, requestType, fixtureName) {
  const requestId = await page.waitForFunction((t) => {
    const req = (window.__sent || []).findLast((m) => m.type === t);
    return req ? req.requestId : false;
  }, requestType).then((h) => h.jsonValue());
  await post(page, { ...fixture(fixtureName), requestId });
  await sleep(250);
}

// ── Shot list ────────────────────────────────────────────────────────────
async function populateMmg(page) {
  // A new MED document has no bull.stp tree/op history. Hydrate the same
  // fresh state the real host sends, rather than carrying populate()'s edits.
  await post(page, { type: "edits", ops: [], variables: [] });
  await post(page, { type: "viewState", view: null });
  await post(page, fixture("mmg-mesh"));
  await sleep(800);
  await post(page, fixture("mmg-parts"));
  await page.click("#edits-header > .panel-chevron");
  await page.click("#meshing-remesh .meshing-section-header"); // the section starts closed
  await page.fill("#meshing-remesh-hmax", "0.6");
  await page.locator("#meshing-remesh").scrollIntoViewIfNeeded();
  await sleep(300);
}

const SHOTS = [
  {
    file: "viewer-main.png",
    setup: async (page) => {
      await populate(page);
      await heroChrome(page, { gmsh: false });
      await heroSelection(page);
    },
    target: {}, // full UI with model + panels
  },
  // The ribbon replaces the toolbar, so the toolbar shots need `ribbon: false`.
  { file: "toolbar.png", ribbon: false, setup: populate, target: { sel: "#toolbar" } },
  // The ribbon command strip, and one section's list hanging below it over the
  // canvas, which needs a fixed clip with the usual silent-cut hazard.
  { file: "ribbon.png", setup: populate, target: { sel: "#ribbon" } },
  {
    file: "ribbon-inspect.png",
    setup: async (page) => { await populate(page); await page.click("#ribbon-tab-inspect"); await sleep(200); },
    target: { sel: "#ribbon" },
  },
  {
    file: "ribbon-section.png",
    setup: async (page) => { await populate(page); await page.click('.ribbon-section[data-section="model/Features"]'); await sleep(200); },
    target: { clip: { x: 0, y: 35, width: 1100, height: 360 } },
  },
  {
    file: "file-menu.png",
    setup: async (page) => { await populate(page); await page.click("#file-menu"); await sleep(150); },
    // Height must cover every item in the dropdown — it grew by one row when
    // "Export Silhouette SVG…" was added, and a too-short clip silently cuts
    // the last entry off rather than failing the run. Two more rows landed
    // with Import/Export DXF (285 → 342), one more with Export Technical
    // Drawing (342 → 371), and one more plus a separator with New Blank Model
    // (371 → 410), and one more with Export Drawing Sheet (410 → 439).
    // (439 → 474 with Report Issue…), and two more with NACA Section /
    // Wing from Sections (474 → 508). 508 cut the last row; 530 clears it.
    target: { clip: { x: 0, y: 0, width: 320, height: 530 } },
  },
  // The toolbar's four dropdowns. `clip` rather than `sel: "#toolbar"` — a
  // locator screenshot clips to the element box, which would cut off the
  // panel hanging below it. The toolbar is right-anchored in a 1360px
  // viewport, so the region below/left of its right edge covers every panel.
  ...["view", "select", "measure", "markup"].map((name) => ({
    file: `${name}-menu.png`,
    ribbon: false,
    setup: async (page) => { await populate(page); await page.click(`#${name}-menu`); await sleep(150); },
    // Select menu grew two rows in Phase 1 of selection filters — the
    // shared clip must cover the tallest dropdown (now select-menu, not
    // view-menu). Silent-cut trap as before (file-menu.png 250→285, view-menu
    // 300→340). 400 then cut BOTH edges of view-menu after "Hide smooth
    // edges" + the layout picker + "Link cameras across tabs" landed: the
    // picker row made the panel wider (left-clipped at x=830) and the new
    // rows made it taller (Screenshot… half-cut at height 400) — now
    // x 830→770 / height 400→470 — plus one more row for Zoom to selection
    // (470→500). The trigger chevrons became icons (chrome redesign, pass 3),
    // which widened the toolbar and pushed the View panel's left edge to
    // x=766.9 — the clip went 770→750.
    // With the ribbon off the toolbar hangs from y 42. The View menu's groups
    // fold; the clip covers it with all of them open. Re-check when a menu grows a row.
    target: { clip: { x: 750, y: 30, width: 610, height: 660 } },
  })),
  { file: "view-controls.png", setup: populate, target: { sel: "#view-controls" } },
  {
    // The "⋯" overflow popover. It hangs ABOVE the dock and outside the dock's own
    // box, so `sel: "#view-controls"` would crop it away entirely — hence a fixed
    // `clip`, with the usual silent-cut hazard (a popover that grows just gets
    // cut off and the run still prints ✓). `webview-test/run.mjs` mirrors this
    // rectangle in "chrome: the overflow popover fits its screenshot clip", so
    // growing it fails a test instead. The dock is bottom-centred over the canvas
    // in a 1360x900 viewport and the popover is right-anchored to the "⋯" at its
    // end, so this covers the popover and the dock row beneath it.
    file: "view-controls-more.png",
    setup: async (page) => {
      await populate(page);
      await page.click("#vc-more");
      await sleep(200);
    },
    target: { clip: { x: 630, y: 470, width: 680, height: 430 } },
  },
  { file: "components-tree.png", setup: populate, target: { sel: "#tree-panel" } },
  {
    // The Browser is off by default (View ▾ ▸ Browser); open it and expand
    // every group so the shot shows what the tree is a view over.
    file: "browser-panel.png",
    setup: async (page) => {
      await populate(page);
      await page.evaluate(() => {
        document.getElementById("browser-toggle").click();
        document.getElementById("browser-expand-all").click();
        // Screenshot only: the shipped panel is height-capped and scrolls.
        const el = document.getElementById("browser-panel");
        el.style.maxHeight = "none";
        el.style.flex = "none";
        document.getElementById("browser-body").style.overflow = "visible";
      });
      await sleep(300);
    },
    target: { sel: "#browser-panel" },
  },
  {
    // The Standard Parts panel talks to the real step.parts network API in
    // production — there's no WASM fixture for it, so this fakes one
    // realistic `standardPartsSearchResult` round trip (matching the
    // requestId the real search click generates) rather than leaving the
    // panel in its empty pre-search state.
    file: "standard-parts-panel.png",
    setup: async (page) => {
      await populate(page);
      // Standard Parts lives inside the Advanced group, which ships collapsed
      // — without opening it the field is in a `display: none` subtree and
      // the fill below waits out its timeout.
      await page.click("#advanced-header > .panel-chevron");
      await page.waitForSelector("#standard-parts-query", { state: "visible" });
      await page.fill("#standard-parts-query", "hex bolt");
      await page.click("#standard-parts-search-btn");
      const requestId = await page.waitForFunction(() => {
        const req = (window.__sent || []).findLast((m) => m.type === "standardPartsSearchRequest");
        return req ? req.requestId : false;
      }).then((h) => h.jsonValue());
      await post(page, {
        type: "standardPartsSearchResult",
        requestId,
        items: [
          {
            id: "iso-4762-m6x20",
            name: "ISO 4762 Hex Socket Head Cap Screw M6x20",
            description: "Metric hex socket head cap screw, M6 thread, 20mm length, class 12.9 steel.",
            category: "Fasteners",
            standard: { body: "ISO", number: "4762", designation: "ISO 4762" },
          },
          {
            id: "din-931-m6x25",
            name: "DIN 931 Hex Head Bolt M6x25",
            description: "Partially threaded hexagon head bolt, M6 thread, 25mm length.",
            category: "Fasteners",
            standard: { body: "DIN", number: "931", designation: "DIN 931" },
          },
        ],
        page: 1,
        totalPages: 1,
        total: 2,
      });
      await sleep(200);
      // One inline thumbnail (a 1px PNG data URL — the host would fetch the
      // real `pngUrl` and pipe it as `data:`), so the shot shows the
      // thumbnail layout, not just the text fallback.
      await post(page, {
        type: "standardPartsThumbsResult",
        searchId: requestId,
        thumbs: [
          {
            id: "iso-4762-m6x20",
            dataUrl:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          },
        ],
      });
      await sleep(200);
    },
    target: { sel: "#standard-parts-panel" },
  },
  {
    file: "parts-panel.png",
    setup: async (page) => {
      await populate(page);
      // Expand the first part row to reveal its assigned entities.
      const exp = page.locator("#parts-body .part-row .part-expand, #parts-body .part-row").first();
      try { await exp.click({ timeout: 1500 }); } catch { /* layout may vary */ }
      await sleep(200);
    },
    target: { sel: "#parts-panel" },
  },
  {
    // Mesh Health needs a NATIVE STL source (the host triangle-soup parsers'
    // gate — a B-rep or meshio-converted document hides the panel), so this
    // loads the cube fixture over a real `loadUrl`, clicks Check Healability,
    // and answers with the report the real pipeline returns for that fixture:
    // one closed component at the tightest ladder rung with ~0 delta. That is
    // the state worth shooting — the rows render and Promote / Fit to CAD
    // (meshio++ 17.2.0's fitCad) are enabled while Repair correctly stays off.
    file: "mesh-health.png",
    setup: async (page) => {
      await populate(page);
      await post(page, { type: "loadUrl", url: "/examples/STL/cube.stl", format: "stl" });
      await sleep(700);
      // The Advanced group ships collapsed.
      const collapsed = await page.evaluate(
        () => document.getElementById("advanced-group")?.classList.contains("collapsed") ?? false
      );
      if (collapsed) await page.click("#advanced-header > .panel-chevron");
      await sleep(120);
      await page.click("#mesh-health-check");
      const requestId = await page.waitForFunction(() => {
        const req = (window.__sent || []).findLast((m) => m.type === "meshHealRequest");
        return req ? req.requestId : false;
      }).then((h) => h.jsonValue());
      await post(page, {
        type: "meshHealResult",
        requestId,
        report: {
          componentCount: 1,
          components: [
            {
              index: 0, triangleCount: 12, freeEdgeCount: 0, nonManifoldEdgeCount: 0, degenerateFaceCount: 0,
              requiredTolerance: 1e-6, areaDeltaPct: 0, volumeDeltaPct: 0,
            },
          ],
        },
      });
      await sleep(200);
    },
    target: { sel: "#mesh-health-panel" },
  },
  {
    // Surface Tools needs a STEP/IGES source (populate() loads bull.stp). Click "Grow layers…", then answer the
    // request with the facts the real pipeline returns for bull.stp at the panel's defaults (size 1, first
    // height 0.05, 3 layers, growth 1.2): 235389 wedges over 78472 surface triangles, 112 shrunk, 1 collapsed.
    file: "surface-tools.png",
    setup: async (page) => {
      await populate(page);
      const collapsed = await page.evaluate(
        () => document.getElementById("advanced-group")?.classList.contains("collapsed") ?? false
      );
      if (collapsed) await page.click("#advanced-header > .panel-chevron");
      await sleep(120);
      await page.fill("#surface-prism-height", "0.05");
      await page.click("#surface-prism");
      const requestId = await page.waitForFunction(() => {
        const req = (window.__sent || []).findLast((m) => m.type === "surfaceToolRequest");
        return req ? req.requestId : false;
      }).then((h) => h.jsonValue());
      await post(page, {
        type: "surfaceToolResult",
        requestId,
        tool: "prismLayers",
        rows: [
          ["Wedges", "235389 over 78472 surface triangles"],
          ["Shrunk / collapsed", "112 / 1"],
          ["Thickness", "0–0.182 mm of 0.182 planned"],
          ["Min scaled Jacobian", "0.08166"],
          ["Cap closed", "yes"],
        ],
        written: "bull-layers.vtu",
        warnings: [
          "1 points do not grow (their layers would fold or no direction sees all their faces); their cells are pyramids and tetrahedra",
          "Prism layers fell short of the plan (0.1820 total): 112 point(s) grew a thinner stack than planned; 1 point(s) collapsed to the surface. The reported thickness range is 0.000–0.1820.",
        ],
      });
      await sleep(200);
    },
    target: { sel: "#surface-tools-panel" },
  },
  // The next three answer a real panel click with the real host report from
  // fixtures-entry.ts (mass-properties / brep-health / primitives), keyed to the
  // requestId the click generated, like the Mesh Health and Surface Tools shots.
  {
    file: "mass-properties.png",
    setup: async (page) => {
      await populate(page);
      await openAdvanced(page);
      await page.click("#mass-refresh");
      await answer(page, "massPropertiesRequest", "mass-properties");
    },
    target: { sel: "#mass-panel" },
  },
  {
    // Design rules: the stack of `npm run mcp:smoke` (three blocks of 10, 12
    // and 8 mm in a housing of 30.2 mm) with the numbers the kernel gives there.
    file: "design-rules.png",
    setup: async (page) => {
      await page.setViewportSize({ width: 1360, height: 1500 });
      await populate(page);
      await openAdvanced(page);
      const room = { name: "Room for the lid", quantity: "gap", a: { id: "face-23" }, b: { id: "face-28" }, min: 0.1 };
      const mass = { name: "Light enough", quantity: "mass", max: 50 };
      await post(page, { type: "designRules", rules: [room, mass] });
      await post(page, { type: "designRulesResult", skipped: [], results: [{ name: room.name, quantity: "gap", min: 0.1, status: "met", value: 0.2 }, { name: mass.name, quantity: "mass", max: 50, status: "broken", value: 51.81 }] });
      await sleep(150);
      await page.click(".rule-row .rule-tool");
      const requestId = await page.evaluate(() => window.__sent.filter((m) => m.type === "toleranceRequest").at(-1).requestId);
      const blocks = [["A", 10], ["B", 12], ["C", 8]];
      await post(page, { type: "toleranceResult", requestId, quantity: "gap", report: {
        nominal: 0.2, worst: { min: -0.05, max: 0.45 }, likely: { min: 0.0677124, max: 0.3322876 }, rebuilt: { min: -0.05, max: 0.45 }, rebuilds: 11, outside: 0.0116711,
        shares: [{ name: "D", atLower: -0.1, atUpper: 0.1, share: 4 / 7 }, ...blocks.map(([name]) => ({ name, atLower: 0.05, atUpper: -0.05, share: 1 / 7 }))],
        dimensions: [{ name: "D", nominal: 30.2, tolerance: "±0.1", lower: -0.1, upper: 0.1 }, ...blocks.map(([name, nominal]) => ({ name, nominal, tolerance: "±0.05", lower: -0.05, upper: 0.05 }))],
        corners: { min: {}, max: {} } } });
      await page.evaluate(() => { document.getElementById("rules-panel").style.maxHeight = "none"; });
      await sleep(200);
    },
    target: { sel: "#rules-panel" },
  },
  {
    // Assembly steps: as1_pe.stp with the plan the kernel gives for it, two of its four steps done.
    file: "assembly-steps.png",
    setup: async (page) => {
      const fix = fixture("assembly");
      await post(page, fix.geometry);
      await post(page, { type: "viewState", view: null });
      await sleep(900);
      await post(page, fix.tree);
      await post(page, fix.parts);
      await openAdvanced(page);
      await page.click("#assembly-plan");
      const requestId = await page.evaluate(() => window.__sent.filter((m) => m.type === "disassemblyRequest").at(-1).requestId);
      await post(page, { ...fix.plan, requestId });
      await page.fill("#assembly-name", "Service");
      await page.click("#assembly-save");
      await post(page, { type: "explodedViews", views: await page.evaluate(() => window.__sent.filter((m) => m.type === "explodedViewsChanged").at(-1).views) });
      await page.evaluate(() => {
        for (const id of ["tree-panel", "parts-panel", "layers-panel", "edits-panel", "meshing-panel", "mass-panel", "clash-panel", "rules-panel"]) {
          const p = document.getElementById(id);
          if (p && !p.classList.contains("collapsed")) p.querySelector(".panel-chevron")?.click();
        }
        document.getElementById("assembly-panel").style.maxHeight = "none";
      });
      await page.keyboard.press("f");
      await sleep(300);
      await page.evaluate(() => { const s = document.getElementById("assembly-slider"); s.value = "2"; s.dispatchEvent(new Event("input")); document.getElementById("assembly-panel").scrollIntoView(); });
      await sleep(300);
    },
    target: { full: true },
  },
  {
    // From face: the upright leg of angle1.stp as a sketch, its curves selected.
    file: "sketch-from-face.png",
    setup: async (page) => {
      const fix = fixture("face-sketch");
      await post(page, fix.edits);
      await post(page, fix.result);
      await post(page, fix.geometry);
      await post(page, { type: "viewState", view: null });
      await sleep(900);
      await post(page, fix.tree);
      await post(page, fix.state);
      await post(page, fix.status);
      await openAdvanced(page);
      await page.evaluate(() => {
        for (const id of ["tree-panel", "parts-panel", "layers-panel", "meshing-panel", "mass-panel", "clash-panel", "rules-panel", "assembly-panel", "edits-panel"]) {
          const p = document.getElementById(id);
          if (p && !p.classList.contains("collapsed")) p.querySelector(".panel-chevron")?.click();
        }
        document.getElementById("sketch-panel").style.maxHeight = "none";
      });
      await page.keyboard.press("f");
      await sleep(300);
      await page.evaluate(() => document.getElementById("sketch-panel").scrollIntoView());
      await sleep(300);
    },
    target: { full: true },
  },
  {
    // A pipe network with its table open for a change.
    file: "pipe-network.png",
    setup: async (page) => {
      const fix = fixture("pipe-network");
      await post(page, fix.edits);
      await post(page, fix.geometry);
      await post(page, { type: "viewState", view: null });
      await sleep(900);
      await post(page, fix.tree);
      await post(page, fix.parts);
      await page.evaluate(() => {
        for (const id of ["tree-panel", "layers-panel", "meshing-panel", "mass-panel", "parts-panel"]) {
          const p = document.getElementById(id);
          if (p && !p.classList.contains("collapsed")) p.querySelector(".panel-chevron")?.click();
        }
        const edits = document.getElementById("edits-panel");
        if (edits.classList.contains("collapsed")) edits.querySelector(".panel-chevron").click();
        edits.style.maxHeight = "none";
        document.querySelector(".edit-table").click();
      });
      await page.keyboard.press("f");
      await sleep(600);
    },
    target: { full: true },
  },
  {
    // The same form with Hexahedra, and the mesh that fills the blocks.
    file: "pipe-blocks.png",
    setup: async (page) => {
      const fix = fixture("pipe-blocks");
      await post(page, fix.edits);
      await post(page, fix.geometry);
      await post(page, { type: "viewState", view: null });
      await sleep(900);
      await post(page, fix.tree);
      await post(page, fix.parts);
      await post(page, fix.options);
      await postMeshingResult(page, "pipe-blocks-mesh");
      await page.evaluate(() => {
        for (const id of ["tree-panel", "layers-panel", "meshing-panel", "mass-panel", "parts-panel"]) {
          const p = document.getElementById(id);
          if (p && !p.classList.contains("collapsed")) p.querySelector(".panel-chevron")?.click();
        }
        const edits = document.getElementById("edits-panel");
        if (edits.classList.contains("collapsed")) edits.querySelector(".panel-chevron").click();
        edits.style.maxHeight = "none";
        document.querySelector(".edit-table").click();
      });
      await page.evaluate(() => [...document.querySelectorAll("#edits-compose .compose-hint")].pop().scrollIntoView({ block: "end" }));
      await page.keyboard.press("f");
      await sleep(600);
    },
    target: { full: true },
  },
  {
    file: "brep-health.png",
    setup: async (page) => {
      await populate(page);
      await openAdvanced(page);
      await page.click("#brep-health-check");
      await answer(page, "brepHealthRequest", "brep-health");
    },
    target: { sel: "#brep-health-panel" },
  },
  {
    file: "primitives.png",
    setup: async (page) => {
      await populate(page);
      await openAdvanced(page);
      await page.click("#primitives-recognize");
      await answer(page, "primitiveRecognizeRequest", "primitives");
    },
    target: { sel: "#primitives-panel" },
  },
  {
    // Layers: the sidebar starts with no layers; post two realistic ones (one
    // locked, one hidden) over bull.stp's real face/edge ids.
    file: "layers-panel.png",
    setup: async (page) => {
      await populate(page);
      await post(page, {
        type: "layers",
        nextId: 3,
        layers: [
          { id: "layer-1", name: "Construction", color: "#3b82f6", visible: true, locked: true, volumes: [], surfaces: ["face-0", "face-1"], lines: [], points: [] },
          { id: "layer-2", name: "Centre lines", color: "#f59e0b", visible: false, locked: false, volumes: [], surfaces: [], lines: ["edge-0", "edge-1", "edge-2"], points: [] },
        ],
      });
      await sleep(250);
    },
    target: { sel: "#layers-panel" },
  },
  {
    // Configurations (design table): two named override sets over the two
    // shipped variables, "Tall" active.
    file: "configurations.png",
    setup: async (page) => {
      // Tall viewport: the section lives in the Edits scroller, which clips it otherwise.
      await page.setViewportSize({ width: 1360, height: 1400 });
      await populate(page);
      const edits = fixture("edits");
      await post(page, {
        ...edits,
        configurations: [
          { name: "Short", overrides: { L: "12" } },
          { name: "Tall", overrides: { L: "30", H: "L / 3" } },
        ],
        activeConfiguration: "Tall",
      });
      await sleep(250);
      // The Suppress ops column makes the grid wider than the default sidebar: widen it so the shot shows every column.
      await page.evaluate(() => document.body.style.setProperty("--side-width", "480px"));
      await page.click("#config-toggle");
      await sleep(250);
    },
    target: { sel: "#config-section" },
  },
  {
    file: "edits-geometry.png",
    setup: async (page) => {
      // The ribbon took 89px of height from the sidebar; give it back so the
      // panel is not squeezed below the form (an element shot clips to its box).
      await page.setViewportSize({ width: 1360, height: 989 });
      await populate(page);
      // The op button grid is collapsed behind a toggle now the ribbon covers it.
      await page.click("#edits-grid-toggle");
      await page.locator(".edits-tab", { hasText: "Geometry" }).click();
      await page.locator(".edits-subtab", { hasText: "3D" }).click();
      await page.locator(".op-btn", { hasText: "Box" }).first().click();
      await sleep(250);
    },
    target: { sel: "#edits-panel" },
  },
  {
    file: "edits-edit.png",
    setup: async (page) => {
      await page.setViewportSize({ width: 1360, height: 989 });
      await populate(page);
      await page.click("#edits-grid-toggle");
      await page.locator(".edits-tab", { hasText: "Edit" }).click();
      await sleep(200);
    },
    target: { sel: "#edits-panel" },
  },
  {
    file: "variables.png",
    setup: async (page) => {
      // The section lives in the Edits scroller, which clips it otherwise.
      await page.setViewportSize({ width: 1360, height: 1400 });
      await populate(page);
      await page.evaluate(() => document.getElementById("meshing-panel").classList.add("collapsed"));
      await sleep(150);
    },
    target: { sel: "#variables-section" },
  },
  { file: "edit-history.png", setup: populate, target: { sel: "#edits-body" } },
  {
    file: "mmg-remesh.png",
    setup: populateMmg,
    target: { sel: "#meshing-remesh" },
  },
  {
    file: "mmg-remesh-result.png",
    setup: async (page) => {
      await populateMmg(page);
      await post(page, { type: "documentInfo", name: "two-material-remeshed.med", path: "/work/two-material-remeshed.med", format: "med", dirty: false });
      await post(page, { type: "kernelStatus", state: { occt: "idle", gmsh: "idle", meshio: "ready", ftetwild: "idle", mmg: "ready" } });
      const { report, warnings } = fixture("mmg-report");
      await post(page, { type: "status", text: `Opened MMG result: ${report.inputCells} → ${report.outputCells} tetrahedra. ${warnings.join(" ")}` });
      await sleep(300);
    },
    target: {},
  },
  {
    file: "fe-mesh-panel.png",
    setup: async (page) => {
      await populate(page);
      // The Saved-presets picker starts as a placeholder until the host posts
      // the merged library — post one bundled starter + one user preset so
      // the shot documents the populated picker, not the pre-hydration state.
      await post(page, {
        type: "meshingPresets",
        presets: [
          { name: "balanced", description: null, unit: "mm", engine: "gmsh", readOnly: true },
          { name: "my-coarse", description: "Shop preset", unit: "mm", engine: "gmsh" },
        ],
      });
      // FE Mesh is height-capped (45%) while Edits is expanded, which scrolls
      // its last row (the Handoff manifest checkbox) out of the element shot.
      // Collapsing Edits relaxes the cap to 70%, the hero shot's own staging.
      await page.click("#edits-header > .panel-chevron");
      await sleep(250);
    },
    target: { sel: "#meshing-panel" },
  },
  {
    file: "fe-mesh-meshiopp.png",
    setup: async (page) => {
      await populate(page);
      // Pick the meshio++ volume chain through the real select, then answer the
      // Generate request with the fixture plus the engine's own facts (the
      // block.stp probe pins) so the status line documents the readout.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("#meshing-panel select")) {
          if ([...el.options].some((o) => o.value === "meshiopp")) {
            el.value = "meshiopp";
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return;
          }
        }
        throw new Error("engine select not found");
      });
      const sentBefore = await page.evaluate(() => window.__sent?.length ?? 0);
      await page.evaluate(() => document.getElementById("meshing-generate")?.click());
      await page.waitForFunction((n) => window.__sent?.slice(n).some((m) => m.type === "meshingGenerate"), sentBefore, { timeout: 5000 });
      const requestId = await page.evaluate((n) => window.__sent.slice(n).findLast((m) => m.type === "meshingGenerate").requestId, sentBefore);
      const surface = { source: "brep", targetSize: 2, numTriangles: 64, numPoints: 34, numFaces: 6, numFailed: 0, numOpenEdges: 0, numNonManifoldEdges: 0, numMisorientedEdges: 0, minAngleDeg: 23.79, maxAngleDeg: 105, warnings: [] };
      await post(page, {
        ...fixture("meshingResult"),
        requestId,
        meshiopp: {
          targetSize: 2, coarseSize: 8, levels: 2, surface,
          numTetrahedraBefore: 231, numTetrahedraAfter: 98, numPointsBefore: 89, numPointsAfter: 42,
          minDihedralBefore: 17.22, minDihedralAfter: 36.47, maxDihedralAfter: 123.78,
          meanQualityBefore: 42.04, meanQualityAfter: 47.84, maxBoundaryDeviation: 8.9e-16, hausdorff: 0.007071,
          numCollapsed: 49, numSplit: 2, numSwapped: 22, numSmoothed: 104, numRejected: 265, iterations: 5, warnings: [],
        },
      });
      await post(page, { type: "meshingJobSettled", requestId });
      await page.click("#edits-header > .panel-chevron");
      await sleep(250);
    },
    target: { sel: "#meshing-panel" },
  },
  {
    file: "fe-mesh-advanced.png",
    setup: async (page) => {
      await populate(page);
      // Collapse Edits so FE Mesh gets the taller flex share, then scroll the
      // panel's internal scroller to the Size map row in Advanced settings.
      await page.click("#edits-header > .panel-chevron");
      await page.locator(".meshing-section-header", { hasText: "Advanced settings" }).click();
      await page.locator("#meshing-size-map-row").scrollIntoViewIfNeeded();
      await sleep(250);
    },
    target: { sel: "#meshing-panel" },
  },
  {
    file: "part-sizes.png",
    setup: async (page) => {
      await populate(page);
      // Reveal one part's grading band — the row starts collapsed by design
      // (see meshingPanel.ts's renderParts) so a document with a band set
      // doesn't grow the sidebar past its overflow:hidden squeeze point on
      // load; click it open here so the shot documents the feature.
      await page.locator(".meshing-part-grade-toggle.active").first().click();
      await sleep(150);
    },
    target: { sel: "#meshing-part-sizes" },
  },
  {
    file: "export-formats.png",
    setup: async (page) => {
      await populate(page);
      await page.evaluate(() => {
        const s = document.getElementById("meshing-export-format");
        s.size = Math.min(s.options.length, 8);
        s.style.width = "280px";
      });
      await sleep(150);
    },
    target: { sel: "#meshing-export-format" },
  },
  {
    file: "mesh-overlay.png",
    setup: async (page) => {
      await populate(page);
      await postMeshingResult(page);
      await heroChrome(page, { gmsh: true });
      await sleep(900);
    },
    target: {},
  },
  // --- Tutorial per-step shots (the "per-step tutorial screenshots" feature)
  // Each posts its own cumulative-prefix geometry + tree with populate()'s
  // exact geometry → viewState(null) → sleep → tree → sleep ordering (the
  // viewState post is load-bearing for first-load framing). Full-page
  // targets avoid the fixed-clip silent-cut trap file-menu.png documents.
  ...[
    "tutorial-bracket-fused",
    "tutorial-bracket-done",
    "tutorial-flange-tools",
    "tutorial-flange-done",
    "tutorial-enclosure-sketch",
    "tutorial-enclosure-extruded",
    "tutorial-enclosure-done",
  ].map((name) => ({
    file: `${name}.png`,
    setup: async (page) => {
      await post(page, fixture(`${name}-geometry`));
      await post(page, { type: "viewState", view: null });
      await sleep(700);
      await post(page, fixture(`${name}-tree`));
      await sleep(700);
    },
    target: {},
  })),
  {
    file: "tutorial-fea-mesh.png",
    setup: async (page) => {
      await post(page, fixture("tutorial-bracket-done-geometry"));
      await post(page, { type: "viewState", view: null });
      await sleep(700);
      await post(page, fixture("tutorial-bracket-done-tree"));
      await sleep(700);
      await postMeshingResult(page, "tutorial-fea-meshingResult");
      await sleep(900);
    },
    target: {},
  },
];

async function main() {
  // Names on the command line retake only those shots.
  const wanted = process.argv.slice(2).map((name) => name.replace(/\.png$/, ""));
  const shots = wanted.length ? SHOTS.filter((shot) => wanted.includes(shot.file.replace(/\.png$/, ""))) : SHOTS;
  if (wanted.length && shots.length !== wanted.length) throw new Error(`Unknown screenshot in: ${wanted.join(", ")}`);
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Harness server: ${base}`);

  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS, ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });

  let failures = 0;
  for (const shot of shots) {
    const page = await context.newPage();
    try {
      await openHarness(page, base, { ribbon: shot.ribbon ?? true });
      await shot.setup(page);
      await shoot(page, shot.target, shot.file);
    } catch (err) {
      failures++;
      console.error(`  ✗ ${shot.file}: ${err.message}`);
    } finally {
      await page.close();
    }
  }

  // Refresh the README hero images from the same real render.
  try {
    fs.mkdirSync(IMAGES, { recursive: true });
    fs.copyFileSync(path.join(OUT, "viewer-main.png"), path.join(IMAGES, "cad_preview.png"));
    fs.copyFileSync(path.join(OUT, "mesh-overlay.png"), path.join(IMAGES, "mesh_generation.png"));
    console.log("  ✓ refreshed images/cad_preview.png + images/mesh_generation.png");
  } catch (err) {
    console.error(`  ✗ hero refresh: ${err.message}`);
  }

  await browser.close();
  server.close();
  console.log(failures ? `Done with ${failures} failed shot(s).` : "All screenshots generated.");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
