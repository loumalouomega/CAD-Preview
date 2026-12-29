import { createCommon } from "kkss-common/web";
import type { Loop2d } from "./loopNesting";

// esbuild supplies the same offline bytes to the extension, MCP and webview.
// No work at activation. Synchronous callers use the scalar path during startup.
declare const __KKSS_COMMON_WASM__: string;
type Kernel = Awaited<ReturnType<typeof createCommon>>["signedDoubleAreas"];
let ready: Kernel | null | undefined;
function load(): Kernel | null {
  if (ready !== undefined) return ready;
  ready = null;
  if (typeof __KKSS_COMMON_WASM__ === "string") {
    const bytes = Uint8Array.from(atob(__KKSS_COMMON_WASM__), c => c.charCodeAt(0));
    void createCommon(bytes).then(api => { ready = api.signedDoubleAreas; }).catch(() => {});
  }
  return null;
}

/** Shoelace signed area, positive for a counter-clockwise loop. */
export function signedArea2d(loop: Loop2d): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x1, y1] = loop[i];
    const [x2, y2] = loop[(i + 1) % loop.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function absoluteAreas(loops: readonly Loop2d[], kernel?: Kernel): number[] {
  const count = loops.reduce((n, loop) => n + loop.length, 0);
  if (count >= 20000 && loops.length > 1 && loops.every(loop => loop.length >= 3)) {
    try {
      const areas = kernel ?? load();
      if (areas) {
        const xy = new Float64Array(2 * count);
        const offsets = new Uint32Array(loops.length + 1);
        let k = 0;
        for (let i = 0; i < loops.length; i++) {
          for (const point of loops[i]) {
            xy[k++] = point[0];
            xy[k++] = point[1];
          }
          offsets[i + 1] = k / 2;
        }
        return Array.from(areas(xy, offsets), a => Math.abs(a / 2));
      }
    } catch (error) {
      // Bad coordinates are local to this batch. Retire a trapped instance.
      if (!(error instanceof RangeError)) ready = null;
    }
  }
  return loops.map(loop => Math.abs(signedArea2d(loop)));
}
