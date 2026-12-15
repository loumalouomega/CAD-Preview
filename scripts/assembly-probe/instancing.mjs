/**
 * Roadmap 5.8 instancing prototype measure: the same 5,000 boxes as
 * per-mesh (shared geometry) vs one InstancedMesh pair (fill + wireframe),
 * in one page under headless SwiftShader. Records draw calls, orbit fps
 * over 3 s per mode, and raycast picking exactness (instanceId + point
 * vs a lone Mesh at the same transform).
 *
 * Run: node scripts/assembly-probe/instancing.mjs   (needs `npm run build`? No —
 * imports three module straight from node_modules via the harness server.)
 */
import { chromium } from "playwright";
import { ROOT, LAUNCH_ARGS, startServer } from "../screenshots/harness.mjs";

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: LAUNCH_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.error("pageerror:", String(e)));
  try {
    await page.goto(`${base}/scripts/assembly-probe/instancing-page.html`, { waitUntil: "load", timeout: 60000 });
    await page.waitForFunction(() => window.__probe !== undefined, null, { timeout: 60000 });
    const standard = await page.evaluate(() => window.__probe.run("standard"));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.__probe !== undefined, null, { timeout: 60000 });
    const basic = await page.evaluate(() => window.__probe.run("basic"));
    console.log(JSON.stringify({ renderer: "SwiftShader (software; integrated-GPU numbers will differ)", standard, basic }, null, 1));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
