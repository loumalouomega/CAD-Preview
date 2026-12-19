/** Inline 3D preview as an MCP App resource: the shipped inline preview page — quantised sizes and a real
 * browser render/interaction check (canvas paints, drag orbits, wheel zooms,
 * double-click resets) for bull.stp/turbine.stp. Run:
 * npm run probe -- scripts/probe/examples/mcp-app-preview-page.ts --run */
import * as fs from "fs";
import { loadBRep } from "../../../src/occtService";
import { flattenPreviewGroups, buildPreviewPage } from "../../../src/mcpAppPreview";

console.log = console.error.bind(console);

async function makePage(file: string) {
  const result = await loadBRep(process.cwd(), new Uint8Array(fs.readFileSync(file)), "step", []);
  const mesh = flattenPreviewGroups(result.groups);
  return buildPreviewPage(mesh);
}

async function main(): Promise<void> {
  const out: Record<string, unknown> = {};
  const pages = [];
  for (const file of ["examples/STP/bull.stp", "examples/STP/turbine.stp"]) {
    const page = await makePage(file);
    pages.push({ file, page });
    out[file] = { pageBytes: page.pageBytes, triangles: page.triangleCount, vertices: page.vertexCount, quantStep: page.quantStep };
  }
  let browser: any;
  try {
    browser = await (await import("playwright")).chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    const p = await browser.newPage({ viewport: { width: 420, height: 320 } });
    const errors: string[] = [];
    p.on("pageerror", (e: Error) => errors.push(String(e)));
    await p.setContent(pages[0].page.html);
    await p.waitForTimeout(700);
    const canvas = p.locator("#preview-canvas");
    const shot = async () => (await canvas.screenshot()).toString("base64");
    const diffCount = async (a: string, b: string) =>
      p.evaluate(async ([x, y]: [string, string]) => {
        const dec = async (s: string) => {
          const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
          const c = document.createElement("canvas");
          c.width = bmp.width; c.height = bmp.height;
          c.getContext("2d")!.drawImage(bmp, 0, 0);
          return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        };
        const A = await dec(x), B = await dec(y);
        let changed = 0, nonBg = 0;
        for (let i = 0; i < A.length; i += 4) {
          if (A[i] !== B[i] || A[i + 1] !== B[i + 1] || A[i + 2] !== B[i + 2]) changed++;
          if (A[i] > 30 || A[i + 1] > 30 || A[i + 2] > 30) nonBg++;
        }
        return { changed, nonBg };
      }, [a, b]);
    const bg = await p.evaluate(async (s) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 30 || d[i + 1] > 30 || d[i + 2] > 30) n++;
      return n;
    }, await shot());
    const initial = await shot();
    const box = await canvas.boundingBox();
    await p.mouse.move(box!.x + 140, box!.y + 140);
    await p.mouse.down();
    await p.mouse.move(box!.x + 240, box!.y + 190, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(250);
    const dragged = await shot();
    await p.mouse.wheel(0, -600);
    await p.waitForTimeout(250);
    const zoomed = await shot();
    await p.mouse.dblclick(box!.x + 200, box!.y + 150);
    await p.waitForTimeout(250);
    const reset = await shot();
    const dragDiff = await diffCount(initial, dragged);
    const zoomDiff = await diffCount(dragged, zoomed);
    const resetDiff = await diffCount(initial, reset);
    out.render = {
      nonBackgroundPixels: bg,
      dragChanged: dragDiff.changed,
      zoomChanged: zoomDiff.changed,
      resetChanged: resetDiff.changed,
      errors,
      hud: await p.locator("#preview-hud").textContent(),
    };
    await p.close();
  } catch (e) {
    out.render = { error: String((e as Error).message ?? e) };
  } finally {
    if (browser) await browser.close();
  }
  console.error(JSON.stringify(out, null, 1));
  if (out.render && "error" in (out.render as object)) throw new Error(String((out.render as { error: string }).error));
  const r = out.render as { nonBackgroundPixels: number; dragChanged: number; zoomChanged: number; resetChanged: number; errors: string[] };
  if (r.errors.length > 0) throw new Error(`page errors: ${r.errors.join("; ")}`);
  if (r.nonBackgroundPixels < 1000) throw new Error("preview canvas painted no model pixels");
  if (r.dragChanged < 500) throw new Error("dragging did not orbit the preview");
  if (r.zoomChanged < 500) throw new Error("wheel did not zoom the preview");
  if (r.resetChanged > 200) throw new Error("double-click did not reset the preview");
  for (const file of ["examples/STP/bull.stp", "examples/STP/turbine.stp"]) {
    if ((out[file] as { pageBytes: number }).pageBytes > 2_000_000) throw new Error(`${file} page exceeds 2 MB`);
  }
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
