/**
 * Visual-regression scenes (roadmap: Visual-regression scenes): render five committed-reference
 * scenes in the shared screenshot harness and compare pixels against
 * `doc/public/render-references/`, tolerating the measured run-to-run
 * rasterisation churn (~0.01% AA noise). A deliberate break (wrong display
 * mode, missing cap) differs by orders of magnitude more.
 *
 *   npm run test:render            compare against references (CI gate)
 *   node scripts/render-regression/run.mjs --update   regenerate references
 *
 * Pixel comparison runs in-page (canvas), like the webview tests' diffs.
 */
import { chromium } from "playwright";
import * as fs from "fs";
import * as path from "path";
import { ROOT, LAUNCH_ARGS, startServer, openHarness, post, postMeshingResult, populate, sleep } from "../screenshots/harness.mjs";

const REFS = path.join(ROOT, "doc", "public", "render-references");
const UPDATE = process.argv.includes("--update");
/** Fraction of pixels allowed to differ by >8 per channel. Run-to-run churn
 * measured ~0.01–0.05% in this harness; 1% catches real breaks (a missing
 * cap/mode shifts whole regions) with wide headroom. */
const TOLERANCE_FRAC = 0.01;

const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };

const SCENES = [
  {
    name: "shaded",
    drive: async (page) => { await post(page, { type: "viewState", view: { ...baseView } }); },
  },
  {
    name: "zebra",
    drive: async (page) => {
      await post(page, { type: "viewState", view: { ...baseView, displayMode: "zebra", zebra: { count: 24, axis: "y" } } });
    },
  },
  {
    name: "wireframe",
    drive: async (page) => { await post(page, { type: "viewState", view: { ...baseView, displayMode: "wireframe" } }); },
  },
  {
    name: "cut-cap",
    drive: async (page) => {
      await post(page, { type: "viewState", view: { ...baseView, clip: { axis: "z", offsetFrac: 0 } } });
    },
  },
  {
    name: "fe-mesh",
    drive: async (page) => {
      await post(page, { type: "viewState", view: { ...baseView } });
      await postMeshingResult(page);
    },
  },
];

async function diffFrac(page, aB64, bB64) {
  return page.evaluate(async ([b64a, b64b]) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    };
    const [da, db] = [await load(b64a), await load(b64b)];
    if (da.length !== db.length) return 1;
    let n = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (Math.abs(da[i] - db[i]) > 8 || Math.abs(da[i + 1] - db[i + 1]) > 8 || Math.abs(da[i + 2] - db[i + 2]) > 8) n++;
    }
    return n / (da.length / 4);
  }, [aB64, bB64]);
}

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: LAUNCH_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  let failures = 0;
  try {
    for (const scene of SCENES) {
      await openHarness(page, base);
      await populate(page);
      await scene.drive(page);
      await sleep(900);
      const shot = (await page.locator("#app").screenshot()).toString("base64");
      const refPath = path.join(REFS, `${scene.name}.png`);
      if (UPDATE) {
        fs.mkdirSync(REFS, { recursive: true });
        fs.writeFileSync(refPath, Buffer.from(shot, "base64"));
        console.log(`  ✓ reference written: ${scene.name}.png`);
        continue;
      }
      if (!fs.existsSync(refPath)) {
        console.log(`  ✗ ${scene.name}: missing reference (run with --update)`);
        failures++;
        continue;
      }
      const ref = fs.readFileSync(refPath).toString("base64");
      const frac = await diffFrac(page, ref, shot);
      const ok = frac <= TOLERANCE_FRAC;
      if (!ok) failures++;
      console.log(`  ${ok ? "✓" : "✗"} ${scene.name}: ${(frac * 100).toFixed(3)}% pixels differ (tolerance ${TOLERANCE_FRAC * 100}%)`);
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(failures ? `Render regression FAILED (${failures} scene(s))` : "Render regression passed");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
