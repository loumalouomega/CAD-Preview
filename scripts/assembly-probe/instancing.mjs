/**
 * Roadmap large-assembly instancing prototype measure: the same 5,000 boxes as
 * per-mesh (shared geometry) vs one InstancedMesh pair (fill + wireframe),
 * in one page under headless SwiftShader. Records draw calls, orbit fps
 * over 3 s per mode, and raycast picking exactness (instanceId + point
 * vs a lone Mesh at the same transform).
 *
 * Run: node scripts/assembly-probe/instancing.mjs   (needs `npm run build`? No —
 * imports three module straight from node_modules via the harness server.)
 *      CAD_PREVIEW_GPU=1 node scripts/assembly-probe/instancing.mjs   (headed hardware GL; needs a display)
 */
import { chromium } from "playwright";
import { ROOT, LAUNCH_ARGS, startServer } from "../screenshots/harness.mjs";

const USE_GPU = process.env.CAD_PREVIEW_GPU === "1";
const GPU_ARGS = ["--use-gl=angle", "--use-angle=gl", "--ignore-gpu-blocklist", "--enable-gpu"];

async function rendererName(page) {
  return page.evaluate(() => {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return null;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
}

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: !USE_GPU, args: USE_GPU ? GPU_ARGS : LAUNCH_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.error("pageerror:", String(e)));
  try {
    await page.goto(`${base}/scripts/assembly-probe/instancing-page.html`, { waitUntil: "load", timeout: 60000 });
    await page.waitForFunction(() => window.__probe !== undefined, null, { timeout: 60000 });
    const renderer = await rendererName(page);
    const standard = await page.evaluate(() => window.__probe.run("standard"));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.__probe !== undefined, null, { timeout: 60000 });
    const basic = await page.evaluate(() => window.__probe.run("basic"));
    console.log(JSON.stringify({ renderer, mode: USE_GPU ? "headed hardware GL" : "headless SwiftShader", standard, basic }, null, 1));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
