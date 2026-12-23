// Builds the README animation, images/workflow.gif, from the screenshots that
// capture.mjs writes. Run it after `npm run docs:screenshots`.
//
//   npm run docs:workflow-gif      # needs ffmpeg on PATH
//
// Each step is one screenshot with a caption below it, held long enough to
// read, then a short fade to the next.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHOTS = path.join(ROOT, "doc", "public", "screenshots");
const OUT = path.join(ROOT, "images", "workflow.gif");

const WIDTH = 1020;
const SHOT_HEIGHT = 675;
const CAPTION_HEIGHT = 65;
/** Seconds each step is held, and seconds of fade between two steps. */
const HOLD = 2;
const FADE = 0.3;
const FPS = 10;

/** `zoom` enlarges the picture about a point, in percent of its size. */
const STEPS = [
  { group: "FE mesh", text: "Select a face and set the local element size", shot: "viewer-main" },
  { group: "FE mesh", text: "Generate a 10,000-element mesh with Gmsh", shot: "mesh-overlay" },
  { group: "FE mesh", text: "Inspect the mesh around the holes", shot: "mesh-overlay", zoom: { by: 2.6, x: 63, y: 53 } },
  { group: "Enclosure", text: "Sketch an 80 × 60 mm rectangle", shot: "tutorial-enclosure-sketch" },
  { group: "Enclosure", text: "Extrude the profile by 48 mm", shot: "tutorial-enclosure-extruded" },
  { group: "Enclosure", text: "Shell inward to create 6 mm walls", shot: "tutorial-enclosure-done" },
  { group: "Flange", text: "Pattern eight cylinders around the disc", shot: "tutorial-flange-tools" },
  { group: "Flange", text: "Subtract the cylinders to cut the bolt holes", shot: "tutorial-flange-done" },
  { group: "Bracket", text: "Fuse the base plate and upright wall", shot: "tutorial-bracket-fused" },
  { group: "Bracket", text: "Fillet the corner and add two counterbored holes", shot: "tutorial-bracket-done" },
];

const page = ({ group, text, shot, zoom }, index) => {
  const png = fs.readFileSync(path.join(SHOTS, `${shot}.png`)).toString("base64");
  const style = zoom ? `transform:scale(${zoom.by});transform-origin:${zoom.x}% ${zoom.y}%` : "";
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; width: ${WIDTH}px; background: #111a22; font-family: "DejaVu Sans", sans-serif; font-weight: 700; }
    .shot { width: ${WIDTH}px; height: ${SHOT_HEIGHT}px; overflow: hidden; }
    img { display: block; width: 100%; }
    .caption { position: relative; height: ${CAPTION_HEIGHT}px; display: flex; align-items: center; font-size: 20px; color: #fff; }
    .group { width: 192px; padding-left: 24px; color: #56b6f7; text-transform: uppercase; }
    .bar { position: absolute; left: 0; bottom: 0; height: 4px; width: ${((index + 1) / STEPS.length) * 100}%; background: #56b6f7; }
  </style><div class="shot"><img style="${style}" src="data:image/png;base64,${png}"></div>
  <div class="caption"><span class="group">${group}</span><span>${text}</span><span class="bar"></span></div>`;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-gif-"));
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
try {
  const tab = await browser.newPage({ viewport: { width: WIDTH, height: SHOT_HEIGHT + CAPTION_HEIGHT } });
  for (const [index, step] of STEPS.entries()) {
    await tab.setContent(page(step, index), { waitUntil: "load" });
    await tab.screenshot({ path: path.join(dir, `${index}.png`) });
  }
  const inputs = STEPS.flatMap((_, i) => ["-loop", "1", "-t", String(HOLD + FADE), "-r", String(FPS), "-i", path.join(dir, `${i}.png`)]);
  let last = "0:v";
  const fades = STEPS.slice(1).map((_, i) => {
    const chain = `[${last}][${i + 1}:v]xfade=transition=fade:duration=${FADE}:offset=${((i + 1) * HOLD).toFixed(2)}[f${i}]`;
    last = `f${i}`;
    return chain;
  });
  const palette = `[${last}]split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
  const run = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", [...fades, palette].join(";"), "-loop", "0", OUT], { encoding: "utf8" });
  if (run.error) throw new Error(`ffmpeg could not start: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`ffmpeg failed: ${run.stderr}`);
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
