/** Run with npm run bench:wasm -- outlines. Exclude SVG parsing from timings. */
import assert from "node:assert/strict";
import { time } from "./fixtures";
import { parseSvgDocument } from "../../src/svgImport";
import { nestLoops } from "../../src/loopNesting";

for (const count of [150, 320, 640]) {
  const circles = Array.from({ length: count }, (_, i) => {
    const x = (i % 40) * 20, y = Math.floor(i / 40) * 20;
    return `<circle cx="${x}" cy="${y}" r="2"/><circle cx="${x}" cy="${y}" r="${6 + i % 3}"/>`;
  });
  const { subpaths, warnings } = parseSvgDocument(`<svg>${circles.join("")}</svg>`);
  assert.deepEqual(warnings, []);
  const loops = subpaths.map(path => path.points);
  const vertices = loops.reduce((n, loop) => n + loop.length, 0);
  const { value } = time(`SVG nesting, ${vertices} vertices`, () => nestLoops(loops), 5);
  assert.deepEqual(value, circles.map((_, i) => ({ outer: 2 * i + 1, holes: [2 * i] })));
}
