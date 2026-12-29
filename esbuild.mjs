import * as esbuild from "esbuild";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
// wasmPathPlugin, the shared `external` list and the import.meta.url shim live
// in scripts/nodeBundleConfig.mjs so the script-side bundles (screenshot
// fixtures, probes) can never drift from these configs again.
import {
  wasmPathPlugin,
  WASM_EXTERNALS,
  IMPORT_META_URL_BANNER,
  IMPORT_META_URL_DEFINE,
  kernelVersionsDefine,
} from "./scripts/nodeBundleConfig.mjs";

import { runtimePackages } from "./scripts/runtimeAssets.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const commonWasm = JSON.stringify(fs.readFileSync(path.join(__dirname, "node_modules/kkss-common/common.wasm"), "base64"));
const watch = process.argv.includes("--watch");

/** Extension host bundle: Node/CJS.  opencascade.js is bundled (not external)
 *  so esbuild converts its ESM to CJS. `vscode` stays external.
 *
 *  `banner` + `define` restore a real `import.meta.url` for bundled ESM deps.
 *  esbuild's ESM→CJS conversion replaces `import.meta` with an empty stub
 *  object, so any bundled code that reads `import.meta.url` (e.g.
 *  @loumalouomega/gmsh-wasm's emscripten-generated gmsh-core.mjs, which uses
 *  it to locate its own script directory under Node) gets `undefined` and
 *  throws. This is esbuild's documented workaround: inject a real file URL
 *  for the bundle's own location, and substitute every `import.meta.url`
 *  reference in the bundle (including inside third-party deps) with it.
 *  opencascade.js has no `import.meta` references, so this is a no-op there. */
// Exact installed kernel versions, stamped into the Node bundles as
// `__KERNEL_VERSIONS__` (read by `src/kernelVersions.ts`) — see
// kernelVersionsDefine() in scripts/nodeBundleConfig.mjs.
const KERNEL_VERSIONS_DEFINE = kernelVersionsDefine();

const extensionConfig = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  outfile: "dist/extension.js",
  // @loumalouomega/gmsh-wasm must NEVER be bundled — see the long comment in
  // gmshService.ts. Its Emscripten pthread pool spawns Node worker_threads
  // that re-execute whatever file they believe is their own script; bundled
  // into dist/extension.js, that's the whole VS Code extension, which crashes
  // every spawned worker on `require("vscode")` and hangs mesh generation
  // forever. Left external + shipped as real node_modules files (see the
  // `!node_modules/...` carve-out in .vscodeignore), its workers correctly
  // re-execute the real, standalone, vscode-free gmsh-core.cjs instead.
  // meshio++ and fTetWild use runtimePackage.ts's opaque native import.
  // Their ESM glue stays on disk, staged beside these bundles by copyWasm().
  // Keep them external as well for any future direct package imports.
  // "playwright" joined this list once modelComparePanel.ts's visual-diff
  // feature (roadmap item, closed) started importing src/renderService.ts
  // directly — previously only mcpServer.ts (a separate bundle, see
  // mcpConfig below) ever reached it. Same reason as mcpConfig's own
  // "playwright" entry: it's a devDependency, dynamically `import()`ed by
  // renderService.ts, and must resolve via real node_modules at runtime (or
  // fail gracefully, caught there) rather than getting inlined — inlining it
  // is what broke the build in the first place (playwright-core's own
  // optional chromium-bidi sub-dependency isn't resolvable by esbuild).
  // "node-hid" (src/spaceMouse.ts, the "Native 6-DOF SpaceMouse input" feature) is the fifth
  // external, on extensionConfig ONLY: a native NAPI addon (.node
  // prebuilds) that cannot bundle — esbuild would inline its JS loader
  // while leaving the .node binary behind, producing a bundle that
  // crashes on require. It is loaded via a lazy require() inside
  // connectSpaceMouse() (never top-level), so the extension activates
  // and runs fine where it is absent or unloadable. The MCP/kernel
  // bundles never import the HID path and need no entry.
  external: [...WASM_EXTERNALS, "node-hid"],
  plugins: [wasmPathPlugin],
  banner: { js: IMPORT_META_URL_BANNER },
  define: {
    __KKSS_COMMON_WASM__: commonWasm,
    ...IMPORT_META_URL_DEFINE,
    __KERNEL_VERSIONS__: KERNEL_VERSIONS_DEFINE,
  },
  sourcemap: true,
  logLevel: "info",
};

/** MCP server bundle: same Node/CJS recipe as the extension host (it reuses
 *  the exact same OCCT/GMSH pipeline modules, so it needs the same wasm-path
 *  plugin and `import.meta.url` restoration), but entered from the stdio
 *  server instead of `activate()`. Ships to `dist/` so the WASM binaries
 *  copied by `copyWasm()` sit beside it. */
const mcpConfig = {
  entryPoints: ["src/mcpServer.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  outfile: "dist/mcp-server.js",
  // See the matching comment in extensionConfig above (gmsh-wasm,
  // @meshioplusplus/wasm, and float-tetwild-wasm). "playwright" is a
  // devDependency, dynamically `import()`ed by src/renderService.ts for the
  // render_snapshot MCP tool — it must resolve via real node_modules at
  // runtime (or fail gracefully, caught there), never get inlined into the
  // bundle.
  external: [...WASM_EXTERNALS],
  plugins: [wasmPathPlugin],
  banner: { js: IMPORT_META_URL_BANNER },
  define: {
    __KKSS_COMMON_WASM__: commonWasm,
    ...IMPORT_META_URL_DEFINE,
    __KERNEL_VERSIONS__: KERNEL_VERSIONS_DEFINE,
  },
  sourcemap: true,
  logLevel: "info",
};

/** Kernel-worker bundle: the child-process entry for the OCCT/Gmsh/meshio++
 *  fault-isolation work (roadmap "OCCT in a forked child process", Phase
 *  0+1 — see AGENTS.md). Same Node/CJS recipe as mcpConfig (it bundles the
 *  identical pipeline modules), forked by `kernelClient.ts` rather than
 *  invoked as its own top-level process. Ships to `dist/` so `copyWasm()`'s
 *  binaries sit beside it too. */
const kernelConfig = {
  entryPoints: ["src/kernelWorker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  outfile: "dist/kernel-worker.js",
  // See the matching comment in extensionConfig/mcpConfig above.
  external: [...WASM_EXTERNALS],
  plugins: [wasmPathPlugin],
  banner: { js: IMPORT_META_URL_BANNER },
  define: {
    __KKSS_COMMON_WASM__: commonWasm,
    ...IMPORT_META_URL_DEFINE,
    __KERNEL_VERSIONS__: KERNEL_VERSIONS_DEFINE,
  },
  sourcemap: true,
  logLevel: "info",
};

/** Thread bundle for `src/computePool.ts`: pure drawing calculations only, no
 *  kernel. It loads `dist/cad-core/` like every other Node bundle. */
const computeConfig = {
  entryPoints: ["src/computeWorker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  outfile: "dist/compute-worker.js",
  sourcemap: true,
  logLevel: "info",
};

/** The webview cannot load `cad-core`'s Node-target glue (roadmap 6.5): resolve
 *  any `cadCoreWasm` import to its lazy browser loader; the shared host modules
 *  (`meshComponents.ts` via `triangleMassProperties.ts`, `webview/meshFacets.ts`) run TypeScript until it is ready. */
const cadCoreWebviewPlugin = {
  name: "cad-core-webview",
  setup(build) {
    build.onResolve({ filter: /^(\.\.?\/)+cadCoreWasm$/ }, () => ({ path: path.join(__dirname, "src", "cadCoreWasm.webview.ts") }));
  },
};

/** Webview bundle: browser/IIFE, Three.js bundled in.  No OCCT here. */
const webviewConfig = {
  plugins: [cadCoreWebviewPlugin],
  entryPoints: ["src/webview/main.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  outfile: "media/viewer.js",
  // three's DRACOLoader reads `import.meta.url` at module scope to default its
  // decoder URL. An iife build turns that into `{}` and the load dies with
  // `Invalid URL` — taking the WHOLE webview down at startup, not just glTF.
  // The default is never used: `meshLoaders.ts` always calls `setDecoderPath`.
  // (Not the Node `IMPORT_META_URL_DEFINE` above, which is `require("url")`.)
  define: { __KKSS_COMMON_WASM__: commonWasm, "import.meta.url": JSON.stringify("https://decoder.invalid/") },
  // manifold-3d's glue imports `node:module` only inside its Node branch, which
  // never runs in a webview; keep it as an unresolved dynamic import.
  external: ["node:module"],
  sourcemap: true,
  logLevel: "info",
};

/** Copy the WASM binaries to dist/ so they ship with the packaged extension. */
function copyWasm() {
  for (const { name, directory, files } of runtimePackages) {
    const destination = path.join(__dirname, "dist", directory);
    fs.rmSync(destination, { recursive: true, force: true });
    for (const file of files) {
      const target = path.join(destination, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(__dirname, "node_modules", name, file), target);
    }
  }
  const binaries = [
    ["node_modules/opencascade.js/dist/opencascade.wasm.wasm", "dist/opencascade.wasm.wasm"],
    ["node_modules/@loumalouomega/gmsh-wasm/dist/gmsh-core.wasm", "dist/gmsh-core.wasm"],
    ["node_modules/@loumalouomega/mmg-wasm/dist/mmg-core.wasm", "dist/mmg-core.wasm"],
    ["node_modules/@loumalouomega/openscad-wasm/dist/openscad-core.wasm", "dist/openscad-core.wasm"],
  ];
  for (const [srcRel, dstRel] of binaries) {
    const src = path.join(__dirname, srcRel);
    const dst = path.join(__dirname, dstRel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    console.log(`Copied ${srcRel.split("/").pop()} → ${dstRel} (${(fs.statSync(dst).size / 1e6).toFixed(1)} MB)`);
  }
}

/**
 * Copy the bundled starter macro library to dist/ so it ships with the
 * packaged extension AND is beside `dist/mcp-server.js` for headless use
 * (roadmap Tier 1 "A bundled starter macro library"). Same recipe as
 * `copyWasm()` above — a real file on disk, resolved at runtime via
 * `starterMacros.ts`'s `bundledMacrosPath(extensionPath)`, never bundled
 * into the JS (it is data an agent/panel reads as JSON, and bundling it
 * would fork a second copy that could drift from the reviewed source).
 */
function copyMacros() {
  const src = path.join(__dirname, "macros", "starter-library.json");
  const dst = path.join(__dirname, "dist", "macros", "starter-library.json");
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`Copied starter-library.json → dist/macros/starter-library.json (${(fs.statSync(dst).size / 1e3).toFixed(1)} KB)`);
}

/**
 * Copy the bundled starter meshing presets to dist/ so they ship with the
 * packaged extension AND are beside `dist/mcp-server.js` for headless use
 * (roadmap Tier 1 "Reusable meshing presets"). Same recipe as `copyMacros()`
 * above — data read as JSON at runtime, never bundled into the JS.
 */
function copyMeshPresets() {
  const src = path.join(__dirname, "mesh-presets", "starter-presets.json");
  const dst = path.join(__dirname, "dist", "mesh-presets", "starter-presets.json");
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`Copied starter-presets.json → dist/mesh-presets/starter-presets.json (${(fs.statSync(dst).size / 1e3).toFixed(1)} KB)`);
}

/** Bundled process limits + build plates for `check_printability`, resolved via `bundledProcessLimitsPath`. */
function copyProcessLimits() {
  const src = path.join(__dirname, "process-limits", "starter-limits.json");
  const dst = path.join(__dirname, "dist", "process-limits", "starter-limits.json");
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`Copied starter-limits.json → dist/process-limits/starter-limits.json (${(fs.statSync(dst).size / 1e3).toFixed(1)} KB)`);
}

// Same for the bundled drawing-sheet templates (roadmap "Drawing-sheet
// settings and reusable templates"), resolved via `bundledSheetTemplatesPath`.
function copySheetTemplates() {
  const src = path.join(__dirname, "sheet-templates", "starter-templates.json");
  const dst = path.join(__dirname, "dist", "sheet-templates", "starter-templates.json");
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`Copied starter-templates.json → dist/sheet-templates/starter-templates.json (${(fs.statSync(dst).size / 1e3).toFixed(1)} KB)`);
}

/**
 * Stage the bundled sample models ("Open Sample…") into dist/samples/. The
 * single source of truth is samples/index.json; each entry's `from` file is
 * copied under its `file` name. Samples ship from dist/, never from examples/
 * (the VSIX forbids examples/), and `.vscodeignore` carve-outs list each file.
 */
function copySamples() {
  const indexSrc = path.join(__dirname, "samples", "index.json");
  const outDir = path.join(__dirname, "dist", "samples");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const index = JSON.parse(fs.readFileSync(indexSrc, "utf8"));
  let bytes = 0;
  for (const s of index.samples) {
    const dst = path.join(outDir, s.file);
    fs.copyFileSync(path.join(__dirname, s.from), dst);
    bytes += fs.statSync(dst).size;
  }
  // The index shipped to dist/ omits the repo-only `from` paths.
  fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify({ version: index.version, samples: index.samples.map(({ file, label, description }) => ({ file, label, description })) }, null, 2) + "\n");
  console.log(`Copied ${index.samples.length} samples → dist/samples/ (${(bytes / 1e3).toFixed(1)} KB)`);
}

/**
 * Stage the Draco decoders (roadmap "Compressed glTF"). Two different sets, for
 * two different runtimes:
 *  - `dist/draco/` — three's glTF-variant WEB decoder (wrapper + wasm, ~250 KB),
 *    fetched by the webview's `DRACOLoader` through `asWebviewUri`.
 *  - `dist/draco/node/` — the `draco3d` package's Node decoder wasm, read by
 *    `gltfDecode.ts` in the kernel worker and handed to the emscripten loader
 *    as `wasmBinary` (the loader cannot locate its own file once bundled).
 * Plus the Apache-2.0 text, which the Draco sources carry no header for.
 * Real files on disk, not bundled into the JS, for the same reason as the
 * other WASM binaries: they are separately replaceable and `.vscodeignore`
 * carves each one in by exact path.
 */
function copyDracoDecoders() {
  const dist = path.join(__dirname, "dist", "draco");
  fs.rmSync(dist, { recursive: true, force: true });
  const web = path.join(__dirname, "node_modules", "three", "examples", "jsm", "libs", "draco", "gltf");
  const files = [
    [path.join(web, "draco_wasm_wrapper.js"), path.join(dist, "draco_wasm_wrapper.js")],
    [path.join(web, "draco_decoder.wasm"), path.join(dist, "draco_decoder.wasm")],
    [path.join(__dirname, "node_modules", "draco3d", "draco_decoder.wasm"), path.join(dist, "node", "draco_decoder.wasm")],
    [path.join(__dirname, "third-party", "LICENSE-draco.txt"), path.join(dist, "LICENSE")],
  ];
  for (const [src, dst] of files) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  console.log(`Copied Draco decoders → dist/draco/ (${files.length} files)`);
}

/** Stage the `cad-core` Rust/WASM kernels (roadmap 6.5, `crates/cad-core`)
 *  beside the bundles: `src/cadCoreWasm.ts` loads `dist/cad-core/cad_core.js`
 *  (the `wasm-bindgen --target nodejs` glue, which reads its `.wasm` sibling
 *  synchronously) from the extension host, the MCP server and the kernel
 *  worker. The build output under `src/wasm/cad-core/` is committed, so this
 *  needs no Rust; if it is missing every caller simply runs its TypeScript twin. */
function copyCadCore() {
  fs.copyFileSync(path.join(__dirname, "node_modules/kkss-common/LICENSE"), path.join(__dirname, "dist/kkss-common-LICENSE.txt"));
  const src = path.join(__dirname, "src", "wasm", "cad-core");
  const dst = path.join(__dirname, "dist", "cad-core");
  fs.rmSync(dst, { recursive: true, force: true });
  if (!fs.existsSync(path.join(src, "cad_core_bg.wasm"))) {
    console.warn("[cad-core] src/wasm/cad-core/ not built (npm run build:cad-wasm); shipping TypeScript kernels only");
    return;
  }
  fs.mkdirSync(dst, { recursive: true });
  for (const file of ["cad_core.js", "cad_core_bg.wasm"]) fs.copyFileSync(path.join(src, file), path.join(dst, file));
}

/**
 * Stage `manifold.wasm` (roadmap "Manifold mesh booleans"): fetched by the
 * webview (`manifoldBrowser.ts`, URL derived from the bundle's own script URL)
 * and read as `wasmBinary` by the kernel worker (`manifoldNode.ts`). A real
 * file for the same reason as the other WASM binaries; Apache-2.0 text beside it.
 */
function copyManifold() {
  const dist = path.join(__dirname, "dist", "manifold");
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const pkg = path.join(__dirname, "node_modules", "manifold-3d");
  fs.copyFileSync(path.join(pkg, "manifold.wasm"), path.join(dist, "manifold.wasm"));
  fs.copyFileSync(path.join(pkg, "LICENSE"), path.join(dist, "LICENSE"));
  console.log("Copied manifold.wasm → dist/manifold/ (2 files)");
}

/** Stage the bundled OFL font for `add_text` / OpenSCAD `text()` (roadmap
 * "3D text through OpenSCAD"): `dist/fonts/` beside the OpenSCAD WASM; the
 * kernel worker reads it as `fonts: { … }` bytes. The SIL OFL licence text
 * ships beside it. */
function copyFonts() {
  const dist = path.join(__dirname, "dist", "fonts");
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const src = path.join(__dirname, "fonts");
  for (const file of ["Barlow-Regular.ttf", "OFL.txt"]) {
    fs.copyFileSync(path.join(src, file), path.join(dist, file));
  }
  console.log("Copied Barlow font (OFL) → dist/fonts/ (2 files)");
}

if (watch) {
  const ctxExt = await esbuild.context(extensionConfig);
  const ctxMcp = await esbuild.context(mcpConfig);
  const ctxKernel = await esbuild.context(kernelConfig);
  const ctxCompute = await esbuild.context(computeConfig);
  const ctxWv = await esbuild.context(webviewConfig);
  await Promise.all([ctxExt.watch(), ctxMcp.watch(), ctxKernel.watch(), ctxCompute.watch(), ctxWv.watch()]);
  copyWasm();
  copyMacros();
  copyMeshPresets();
  copyProcessLimits();
  copySheetTemplates();
  copySamples();
  copyDracoDecoders();
  copyManifold();
  copyFonts();
  copyCadCore();
  console.log("esbuild: watching…");
} else {
  await Promise.all([
    esbuild.build(extensionConfig),
    esbuild.build(mcpConfig),
    esbuild.build(kernelConfig),
    esbuild.build(computeConfig),
    esbuild.build(webviewConfig),
  ]);
  copyWasm();
  copyMacros();
  copyMeshPresets();
  copyProcessLimits();
  copySheetTemplates();
  copySamples();
  copyDracoDecoders();
  copyManifold();
  copyFonts();
  copyCadCore();
}
