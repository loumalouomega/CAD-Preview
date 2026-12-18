/**
 * Roadmap 5.8 large-assembly probe: 5,000 synthetic box solids posted as a
 * geometry message through the real harness; measures load-to-first-frame,
 * orbit frame rate (in-page rAF counter while viewState rotations stream),
 * and structural draw-call counts (one fill + one wireframe per solid today).
 *
 * Run: node scripts/assembly-probe/run.mjs
 *      CAD_PREVIEW_GPU=1 node scripts/assembly-probe/run.mjs   (headed hardware GL; needs a display)
 */
import { chromium } from "playwright";
import * as fs from "fs";
import * as path from "path";
import { ROOT, LAUNCH_ARGS, startServer, openHarness, post, sleep } from "../screenshots/harness.mjs";

const N = 5000;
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

function boxMesh(i) {
  // 10mm box on a 71x71 grid (100mm pitch), 12 triangles, local coords.
  const gx = i % 71;
  const gz = Math.floor(i / 71);
  const ox = gx * 100 - 3500;
  const oz = gz * 100 - 3500;
  const h = 5;
  const c = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ].map(([x, y, z]) => [x + ox, y, z + oz]);
  const tris = [
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1,
    1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ];
  const pos = new Float32Array(c.flat());
  const idx = new Uint32Array(tris);
  return {
    positions: Buffer.from(pos.buffer).toString("base64"),
    indices: Buffer.from(idx.buffer).toString("base64"),
    groupId: `solid-${i}`,
    faceId: `face-${i * 6}`,
  };
}

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: !USE_GPU, args: USE_GPU ? GPU_ARGS : LAUNCH_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await openHarness(page, base);
    const renderer = await rendererName(page);
    // Post the assembly as one geometry message (the same shape the host sends).
    const meshes = [];
    for (let i = 0; i < N; i++) meshes.push(boxMesh(i));
    const t0 = Date.now();
    await post(page, { type: "geometry", meshes, edges: [], points: [] });
    // Wait for the first presented frame after the load.
    await page.waitForFunction(
      (start) => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now() - start))),
      t0, { timeout: 30000 }
    ).catch(() => null);
    const tLoad = Date.now() - t0;
    await sleep(500);

    // Orbit FPS: rotate via viewState stream from inside the page, count rAFs.
    const fps = await page.evaluate(async () => {
      const baseView = { viewDirection: [1, 0.8, 1], cameraUp: [0, 1, 0], orthographic: false, displayMode: "shaded", clip: null };
      let frames = 0;
      let raf = 0;
      const loop = () => { frames++; raf = requestAnimationFrame(loop); };
      raf = requestAnimationFrame(loop);
      const post = window.__post;
      const t0 = performance.now();
      for (let i = 0; i < 90; i++) {
        const a = (i / 90) * Math.PI * 2;
        post({ type: "viewState", view: { ...baseView, viewDirection: [Math.cos(a) * 1.28, 0.8, Math.sin(a) * 1.28] } });
        await new Promise((r) => setTimeout(r, 33));
      }
      cancelAnimationFrame(raf);
      const elapsed = performance.now() - t0;
      return { frames, elapsedMs: Math.round(elapsed), fps: Math.round(frames / (elapsed / 1000)) };
    });
    console.log(JSON.stringify({ solids: N, renderer, loadMs: tLoad, orbit: fps, drawCallsStructural: N * 2, note: USE_GPU ? "headed hardware GL; per-solid fill+wire draws" : "headless SwiftShader; per-solid fill+wire draws" }, null, 1));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
