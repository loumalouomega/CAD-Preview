/**
 * Roadmap 5.5 handles probe: drive the REAL extrude-form parameter handle in
 * the harness viewer — select the front face, open Extrude, grab the knob
 * (discovery drags around the face centre; failed grabs orbit, so the known
 * fixture view is re-posted between attempts), then CONTINUE the successful
 * grab as a timed drag. An in-page 4 ms poll timestamps every length-field
 * change and value-box sighting during the drag (the handler writes the
 * field synchronously per pointermove — no kernel round trip). Finally
 * Apply must commit the dragged length through the existing form path.
 *
 * Run (needs build + fixtures): npm run build && node scripts/screenshots/make-fixtures.mjs && node scripts/probe/examples/handle55.mjs
 */
import { chromium } from "playwright";
import { ROOT, LAUNCH_ARGS, startServer, openHarness, post, populate, sleep } from "../../screenshots/harness.mjs";

const VIEW = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: LAUNCH_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.error("pageerror:", String(e)));
  const out = {};
  try {
    await openHarness(page, base);
    await populate(page);
    await post(page, { type: "viewState", view: VIEW });
    await sleep(600);

    const canvasBox = await page.locator("#app").boundingBox();
    const cx = canvasBox.x + canvasBox.width / 2;
    const cy = canvasBox.y + canvasBox.height / 2;

    // Enable surface selection (same clicks the webview suite uses), then
    // select the front face (centre click, <4px = pick not orbit).
    await page.click("#select-menu");
    await page.click("#sel-toggle");
    await page.click('.sel-mode[data-mode="surface"]');
    await page.click("#select-menu");
    await sleep(200);
    await page.mouse.click(cx, cy);
    await sleep(400);
    out.selectionStatus = await page.evaluate(() => document.getElementById("status")?.textContent ?? "");

    // Open the Extrude form.
    await page.evaluate(() => {
      [...document.querySelectorAll(".op-btn")].find((b) => b.querySelector(".op-name")?.textContent === "Extrude")?.click();
    });
    await sleep(500);
    out.lengthBefore = await page.evaluate(
      () => document.querySelector('#edits-params input[data-name="length"]')?.value ?? null
    );

    // Install the recorder BEFORE any dragging: poll the length field + the
    // value box every 4 ms with in-page timestamps.
    await page.evaluate(() => {
      window.__samples = [];
      const inp = document.querySelector('#edits-params input[data-name="length"]');
      let last = inp?.value ?? null;
      let boxShown = false;
      window.__poll = setInterval(() => {
        const v = document.querySelector('#edits-params input[data-name="length"]')?.value ?? null;
        const box = document.getElementById("param-handle-value");
        const shown = !!box && box.style.display !== "none" && box.style.display !== "";
        if (v !== last) {
          last = v;
          window.__samples.push({ t: performance.now(), kind: "value", v });
        }
        if (shown !== boxShown) {
          boxShown = shown;
          window.__samples.push({ t: performance.now(), kind: shown ? "box-show" : "box-hide", v: box?.textContent ?? null });
        }
      }, 4);
    });

    // Discovery: try grabbing the knob near the face centre. On success keep
    // the button DOWN and continue as the timed drag (the knob is under the
    // cursor); on failure release + reset the known view.
    const offsets = [0, 18, -18, 36, -36, 54, -54];
    let grabbed = null;
    outer: for (const dy of offsets) {
      for (const dx of offsets) {
        const before = await page.evaluate(
          () => document.querySelector('#edits-params input[data-name="length"]')?.value ?? null
        );
        if (before === null) break outer;
        await page.mouse.move(cx + dx, cy + dy);
        await page.mouse.down();
        await page.mouse.move(cx + dx + 70, cy + dy + 40, { steps: 5 });
        const during = await page.evaluate(
          () => document.querySelector('#edits-params input[data-name="length"]')?.value ?? null
        );
        if (during !== before) {
          grabbed = { dx, dy, before, during };
          break outer; // button still down — timed drag continues below
        }
        await page.mouse.up();
        await sleep(120);
        await post(page, { type: "viewState", view: VIEW });
        await sleep(250);
      }
    }
    out.grab = grabbed;

    if (grabbed) {
      const sx = cx + grabbed.dx + 70;
      const sy = cy + grabbed.dy + 40;
      const moveTimes = [];
      for (let i = 1; i <= 10; i++) {
        moveTimes.push(performance.now());
        await page.mouse.move(sx + i * 9, sy + i * 3, { steps: 2 });
      }
      await page.mouse.up();
      await sleep(400);
      const samples = await page.evaluate(() => {
        clearInterval(window.__poll);
        return window.__samples ?? [];
      });
      const values = samples.filter((s) => s.kind === "value");
      out.timedDrag = {
        cdpMoves: moveTimes.length,
        valueUpdates: values.length,
        updates: values.map((s) => s.v),
        maxGapMs: values.length > 1 ? Math.max(...values.slice(1).map((s, i) => Math.round(s.t - values[i].t))) : null,
        boxEvents: samples.filter((s) => s.kind.startsWith("box")).map((s) => `${s.kind}:${s.v}`),
      };
      out.lengthAfterDrag = await page.evaluate(
        () => document.querySelector('#edits-params input[data-name="length"]')?.value ?? null
      );
      // Apply must commit the dragged length via the existing form path.
      await page.evaluate(() => {
        [...document.querySelectorAll("#edits-params .compose-apply")].find((b) => b.textContent === "Apply")?.click();
      });
      await sleep(500);
      out.committed = await page.evaluate(() => {
        const msgs = (window.__sent ?? []).filter((m) => m.type === "editsChanged");
        const last = msgs.at(-1)?.ops?.at(-1);
        return last ? { op: last.op, length: last.length } : null;
      });
    }
    console.log(JSON.stringify(out, null, 1));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
