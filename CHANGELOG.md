# Changelog

All notable changes to the "CAD Preview" extension are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/); this project does not yet strictly follow Semantic Versioning (pre-1.0 releases moved fast and bundled multiple features per bump).

## [Unreleased]

## [4.4.0] - 2026-12-19

### Added

- **Checking-only kinematic joints and joint sweeps (roadmap 6.2).** `<model>.parts.json` gains an additive top-level `joints` list (`src/joints.ts`: `{name, type:"revolute"|"slider", part, partId?, axisPoint, axisDir, min, max, axisFace?}`, omitted when empty, tolerant last-wins parse; both stores preserve stored joints when a Part write omits them). New revision-guarded MCP tools `set_joint` and `delete_joint` (one moving Part, resolved authoritative axis vectors with `axisFace` provenance only, inclusive limits in degrees for revolute and normalised-direction model units for slider, stable `partId` captured so renames follow); `get_state` reports `joints`; `check_pose_sweep` accepts `joint` XOR `movingPart`/`rotate`/`translate`, resolves the moving Part by stable id first, samples the joint limits and reports `joint`. A renamed Part keeps its joint; a deleted mapped id refuses the sweep instead of guessing a same-named Part. `mcp:smoke` pins set → rename → joint sweep parameters `[0,10,20]` and first collision overlap 700 → mixed-argument refusal → delete; unit tests cover validation, id-first resolution, upsert/delete and the tool branch. The interactive twin is the Parts panel's display-only joint picker/limit scrubber below.
- **Viewer pose and joint pickers in the Parts panel (roadmap 6.2).** Named poses and checking-only joints stored in `<model>.parts.json` are posted to the webview as `namedPoses`/`joints` (with the parts hydration and sidecar watcher). The Parts panel shows a **Named pose** dropdown and a **Joint** dropdown plus a **Value** range scrubber adopting the joint's `[min, max]` limits; both previews move only the affected Part's top-level solid groups for inspection, share one pristine-base snapshot, are mutually exclusive with **Assembled** restoring the original view, clear on model rebuild/Parts change, resolve joints by stable Part id first (a deleted Part reports the missing reference), and never post `editsChanged`/`partsChanged` or write a sidecar. Pure `src/webview/posePreview.ts` tests plus two `test:webview` cases cover the viewport movement, mutual state, status text, no-write guarantee and picker visibility.
- **Sketch trim/extend (roadmap 6.3, Phase 2 slice).** New pure `src/sketchTrimExtend.ts` performs coplanar line/arc/circle intersection maths and trims or extends an `addLine`/`addArc` target to the nearest valid cutter intersection on the chosen side (explicit `end`, else model-space `pick`, else midpoint default). Only the target op's numeric fields change — other ops, expression bindings elsewhere and sketch-constraint indices stay put, and the CAD source is untouched. New revision-guarded MCP tool `trim_extend_sketch` (`action`, `targetOp`, `cutterOps`, optional `end`/`pick`/`dryRun`) returns `supported:false` with the reason for no intersection, full-circle target, non-coplanar curves, expression-/pointRef-bound or suppressed target, unresolved circle placement, unsupported curve kind or a baked-prefix target; trimming the middle span refuses instead of splitting the op. The Sketch panel now shows whenever the edits sidecar has constraints or sketch curve ops, adds **Trim**/**Extend** buttons with a Start/End selector, and sends selected target/cutter sketch edges via `sketchTrimExtendRequest`; `sketchState` carries the eligible curve ops. 12 analytic unit tests, `mcpTools.test.ts`, `mcp:smoke` (trim `[0,0,0]→[4,0,0]`, extend to `[15,0,0]`, refusal after the intersection is consumed, source byte-identical) and a `test:webview` panel case cover it.

### Changed

- **Large-assembly pose-sweep timing and single-parse batch kernel (roadmap 6.2).** `Pipeline.checkInterferenceAllOverPoses` (`src/entityFacts.ts`, `kernelWorker.ts`, `kernelActivity.ts`, `fakePipeline`) parses/replays the base source once and applies each pose's ops to that in-memory base shape; `check_pose_sweep` now calls it and validates returned pose/pair counts before naming pairs. The new probe `scripts/probe/examples/kinematic-pose-sweep-large.ts` runs 20 poses on `rear.stp` (40 solids, 1 pair/pose): the pre-optimization 337,952 ms (20 full parses, over the 300 s watchdog) became 89,852 ms (load 68,350 ms; first collision pose 0, overlap 5,964.43; no partial poses), passing the large-assembly gate.
- **Verification debt — twelfth increment (roadmap 1.1).** Three Kratos deck-import registry entries (`hanging-octree-mpc-kratos`, `partitioned-mdpa-kratos`, `prism-layers-kratos`) closed; baseline 13 → 10. New `scripts/verify-kratos/run.mjs` + `check.py` generate hanging-octree, meshcad prism-layer and four-rank KaHIP MDPA decks through the built real MCP server and import them through Kratos 10.4.2 `ModelPartIO`: 2163 nodes / 1450 hexahedra / 1134 `LinearMasterSlaveConstraint` rows and the 1134-constraint `HangingNodes` SubModelPart; 520 nodes / 756 wedges + 367 tets with positive volumes summing to 60; per-rank counts, shared-node coordinates, `InterfaceNodes` union and the unique 1282-element union all agreeing. The `test:integration` case is environment-gated on `KRATOS_PYTHONPATH`; registry notes record the residual that a full structural/MPI solve needs `StructuralMechanicsApplication` or a parallel Kratos build.
- **Multilingual UI — manifest remainder, host quick-picks/dynamic warnings and plural polish (roadmap 5.1).** The 37 remaining configuration, walkthrough and view manifest strings moved to `%wildcard%` keys in `package.nls.json`/`package.nls.es.json`. Host quick-pick labels/placeholders, input-box titles/prompts/validation labels and open/save labels across `provider.ts`, `batchExportCommand.ts`, `mcpRegistration.ts`, `prepReportCommand.ts` and `modelComparePanel.ts` route through `vscode.l10n.t`, along with conflict summaries, the interrupted-save prompt, layer warnings (sharing `resolveLayerDrawFilter`'s `unknownLayers` facts) and the hanging-constraint warning (~111 bilingual keys). `src/localeFormat.ts` adds `pluralCategory` and `selectPlural` over `Intl.PluralRules`, wired into count-bearing conflict/save/macro/primitive/prep-report messages with singular/plural bundle keys; `src/l10n.test.ts` and `src/localeFormat.test.ts` pass. Webview static panel strings remain English (Phase 1).
- **Shared UI recipes completed + keyframes (roadmap 5.5).** `design/ui-recipes.json` gains the remaining seven recipes (`ui-button`, `ui-icon-button`, `ui-field`, `ui-segmented`, `ui-section-header`, `ui-toast`, `ui-spinner`); `scripts/ui-tokens.mjs` supports an optional per-recipe `keyframes` block (spinner animation) and emits all eleven recipes into the generated `GENERATED:UI_RECIPES` block of `media/viewer.css`, including the moved `.ui-field` declarations. `scripts/ui-tokens.test.mjs` pins the eleven names, keyframes validation and regeneration. Sibling/KKSS adoption PRs remain the open cross-repo part.

## [4.3.0] - 2026-12-19

### Added

- **Named-pose storage (roadmap 6.2).** `<model>.parts.json` gains an additive top-level `poses` list (`{name, pose, partIds?}`), omitted when empty so existing sidecars stay byte-identical; `src/partsSidecar.ts` parses it tolerantly and both `partsStore.ts` and `mcpSidecars.ts` preserve stored poses when a Part write omits them. New revision-guarded MCP tools `set_named_pose` and `delete_named_pose` (132 tools) upsert/delete by name; each pose key resolves to the current Part's stable id (`partIds`) so a rename keeps the pose. `get_state` reports `namedPoses`, and `check_interference`/`check_interference_all` accept `namedPose` XOR `pose`; a deleted mapped id is skipped with a warning rather than guessed onto a same-named Part. Unit tests (`poseTransforms.test.ts`, `partsSidecar.test.ts`, `mcpSidecars.test.ts`, `mcpTools.test.ts`) and `mcp:smoke` pin set → rename → clear → delete plus the pose/namedPose refusal. The viewer pose picker and joint definitions remain open (roadmap).
- **Constrained sketches — arc/circle constraints and solver drag (roadmap 6.3, Phase 2 arc/circle slice).** `sketchConstraints` gains `radius` (`{entity:{op},value}`), `equalRadius`/`tangent` (line/circle/arc pairs) and `pointOnCircle`, and `addArc`/`addCircleProfile` expose `center`/`start`/`end` slots. `solve_sketch` builds PlaneGCS circle/arc primitives (`arc_rules`, radius/tangency/equal-radius/point-on-circle mappings) and writes solved centers, radii and arc angles back through the exact OCCT `gp_Ax2` default X basis; expression-bound radii/angles stay fixed and only clean solves write back. Optional `drag: {point:{op,at}, target:[x,y,z]}` adds temporary coordinate constraints at the projected target, refuses fixed/expression-bound points, and reports an inconsistent drag as status 2 with conflicts and no op changes. Live probe `scripts/probe/examples/sketch-phase2b.ts` solves line-tangent-circle, line-tangent-arc, equal-radius, point-on-circle and drag endpoint/arc cases; `mcp:smoke` pins circle radius 3 + equal-radius arc 3 tangent to y=0 plus drag solve/conflict. Viewer-level drag, trim/extend and the dimension tool remain open.
- **Multilingual UI — Phase 3 command-title and host-notification slice (roadmap 5.1).** All 24 manifest command titles now resolve through `package.nls.json`/`package.nls.es.json` (English unchanged, Spanish titles added), and every literal `vscode.window.show*Message` host notification/button in `provider.ts`, `batchExportCommand.ts`, `drawingSheetForm.ts`, `mcpRegistration.ts`, `modelComparePanel.ts`, `prepReportCommand.ts` and `whatsNew.ts` routes through `vscode.l10n.t` with Spanish translations in `l10n/bundle.l10n.es.json` (English source keys in `l10n/bundle.l10n.json`). New `src/l10n.test.ts` fails `npm test` on a `%wildcard%` missing from either NLS file, a source `vscode.l10n.t` key missing from either bundle, or a Spanish translation that drops/adds a `{n}` placeholder; unit suite 288 files / 3 993 tests green. Settings/walkthrough descriptions, quick-pick labels/placeholders, dynamic warning payloads and webview panel strings remain open (roadmap).
- **MCP App inline preview — static shell and host rendering closed (roadmap 5.2).** `show_preview` now declares the static MCP App shell `ui://cad-preview/preview-app` in its tool metadata (`_meta.ui.resourceUri`, MIME `text/html;profile=mcp-app`) and carries the quantised geometry JSON string in the tool result's `_meta["cad-preview/preview-data"]`; the shell completes the MCP Apps `ui/initialize` → `ui/notifications/initialized` handshake, requests an app size, receives `ui/notifications/tool-result` and paints through the same hand-written WebGL viewer. The legacy per-call `ui://cad-preview/preview/{id}` page stays available beside it for result-link hosts. Host rendering verified in the stock MCP Apps `basic-host` 2.2.0 on `bull.stp`/`turbine.stp` (1 756 / 19 718 triangles; drag/zoom/reset pixels); new `test:webview` case drives the shell in a sandboxed iframe and scores painted mesh pixels, backed by unit coverage (`src/mcpAppPreview.test.ts` keeps `scripts/webview-test/preview-shell.html` in sync). Roadmap item removed and the `mcp-app-inline-preview-host` registry gap closed.
- **Shared UI recipe generator (roadmap 5.5).** `design/ui-recipes.json` is the canonical source for the first four shared control recipes (`ui-num`, `ui-glyph`, `ui-badge`, `ui-dot` with ok/accent states), generated into the `GENERATED:UI_RECIPES` block of `media/viewer.css` (`design/` remains dev-only, excluded from the VSIX). `scripts/ui-tokens.mjs` now checks/rewrites both token and recipe blocks, adds `--emit-recipes-css`/`--emit-recipes-json`, and rejects literal colours outside `var(--vscode-*)`/`var(--ui-*)`, duplicate names and malformed selectors/declarations; `scripts/ui-tokens.test.mjs` pins the canonical block, drift failure and regeneration. Sibling/KKSS adoption PRs and the remaining component recipes remain open (roadmap).
- **Physics-calibrated size presets — recommended-size channel, acoustic preset and live narrow-region sizing (roadmap 4.1, completed).** The FE Mesh panel gains **Recommended** (**Manifest…**, host dialog reading VSCode-MDPA-Preview's `recommendedElementSize`/`recommendedSizeRule` or nested `recommendedSize {value, rule, source}`, converting via the manifest's `unit.scaleFactor` to native mm, **Use size** sets Size max only) and **Acoustic size** (`c` m/s + `f_max` Hz → `c/(5·f_max)` mm, invalid input refused inline), plus headless `recommended_mesh_size`. `MeshOptions.narrowRegionCells` (1–100, Gmsh B-rep only) runs `analyze_passages` in `applyPartsToGmshModel` and adds `Constant` fields of `width / cells` on both passage faces into the shared `Min` background; live on `examples/STP/passages/annulus.stp` at Size max 2, uniform 2 011 → 176 696 elements at 3 cells, octree refuses by name, mesh sources/fTetWild warn-ignore. Panel fields and `.geo` comment included; `mcp:smoke`, probe `scripts/probe/examples/physics-size-412c.ts`, unit and webview tests cover it.
- **Kinematic poses and pose-swept clearance, checking-only slice (roadmap 6.2).** New pure `src/poseTransforms.ts`; optional `pose` on `check_interference`/`check_interference_all` (`{PartName: {rotate?: {axisPoint, axisDir, angleDeg}, translate?: [dx,dy,dz]}}`, rotate then translate) and new read-only MCP tool `check_pose_sweep` (2–64 evenly spaced rotation or translation poses, inclusive endpoints, default 5) return per-pose pair facts, `firstCollision` (first pose/pair with a real overlap, or null) and `elapsedMs`. Poses are temporary `rotate`/`translate` ops appended to a copy of the resolved op list for that kernel call only — never persisted to `.edits.json` or Parts, solid ids stable. Live probe `scripts/probe/examples/kinematic-pose-sweep.ts`: 32-volume overlap cleared by a +20 z pose, 20-pose sweep 582 ms, first collision at pose 0; `mcp:smoke` pins BoxA×BoxB (700 overlap) cleared by pose and sweep parameters `[0,10,20]`. The named-pose storage follow-up is recorded above; joint storage and the viewer pose picker remain open (roadmap).
- **B-rep repair by refit (roadmap 3.2).** New `rebuild_brep_from_surface` MCP tool and B-rep Health **Rebuild valid solid…** button rebuild a dirty or invalid B-rep as a **new** AP214 STEP file (the source is never modified): fine OCCT skin → fTetWild (repair engine) → meshio++ `fitCad` with the full artifact's OpenCASCADE sewn check, reporting baseline and rebuilt BRepCheck facts, fTetWild counts, fitCad's validity/volume/volumeRatio/maxDeviation/face counts and `volumeRatioWithinHalfPercent`. `src/brepRefit.ts` orchestrates the chain; `Pipeline.rebuildBrepFromSurface` runs in the kernel worker and `brepSkinStlBytes` accepts format/ops. Honest limitation: fTetWild re-triangulates without the source face boundaries, so a dirty model rebuilds mostly as faceted triangles plus freeform B-splines (live `daratech.stp`: valid, volume ratio 0.99905, 2 912 faces vs 175 analytic source faces; `block.stp` clean chain valid with 6 faces ≈ 60; `piston.stp`'s open shell heals non-manifold and `fitCad` refuses it by name) — an explicit rebuild from the healed surface, not an analytic repair.
- **Physics-calibrated size presets, local remainder (roadmap 4.1).** `src/physicsSizeLadder.ts` adds the pure nine-level model-relative ladder (Normal = largest bbox side / 20; flow levels halve), the acoustic rule `c/(5·f_max)`, curvature-factor→Gmsh element count, narrow-region `gap/cells` and a tolerant reader for the sibling's `recommendedElementSize`/`recommendedSizeRule` or nested `recommendedSize` handoff. The FE Mesh panel gains a **Physics size** select (general and Flow groups, writes Size max only, never generates) and **Curvature elements** (`MeshOptions.curvatureElements` → Gmsh `Mesh.MeshSizeFromCurvature`, reset to 0 when absent; refused by octree/mesh-CAD/meshio++ engines, warned under fTetWild); on `bull.stp` at Size max 20, curvature 21 refines 963 → 52 207 elements. Struct rows gain optional **Grading** (`Part.meshStructured.grading` → `setTransfiniteCurve` `"Progression"`; block 6 divisions/grading 1.5 stays 125 hexes with minSICN 0.918 → 0.272). The follow-up entry above adds the recommended-size channel, acoustic preset and live narrow-region field.
- **Multilingual UI — `--locale=es` gate passed and display-locale Phase 2 slice (roadmap 5.1).** The integration launcher now seeds `languagepacks.json` from an installed `ms-ceintl.vscode-language-pack-es` under `.vscode-test/extensions` and `package.json` carries the missing `"l10n": "./l10n"` field; `CAD_PREVIEW_TEST_LOCALE=es npm run test:integration` verifies `vscode.env.language=es`, the real `cad-preview.spaceMouseDisconnect` notification resolves `SpaceMouse desconectado.` and the manifest title resolves `CAD Preview: Abrir muestra…` (default English run unchanged). `src/localeFormat.ts` adds pure active display-locale state with cached `Intl.NumberFormat` grouped/fixed formatters; the additive `viewerDefaults.uiLocale` field (host `vscode.env.language`) drives grouped counts and quality decimals in the dock/FE-mesh stats, the entity pill and inspector numbers, sweep table cells and the host Mesh-aware STL triangle count; `tessellationExport.ts` error prose and `threeMf.ts` `xml:lang` stay `en-US` as contracts and the cursor readout stays dot-decimal for copy/paste. Unit tests, a `test:webview` locale re-render case and the l10n integration case cover it; the full string catalogue (Phase 1) and remaining Phase 3 surfaces remain open (the command-title/notification follow-up is recorded above).
- **Shared design tokens generator and local drift gate (roadmap 5.5).** `design/ui-tokens.json` is the canonical 29-token `--ui-*` source (base groups, high-contrast override, light elevation overrides). `scripts/ui-tokens.mjs` renders the CSS block into `media/viewer.css` between `GENERATED:UI_TOKENS` markers (`--check`/`--write`/`--emit-css`/`--emit-json`, `npm run ui:tokens`), and `scripts/ui-tokens.test.mjs` fails `npm test` on local divergence, duplicate tokens, colour leaks outside `--ui-icon-accent`/elevation shadows or unknown overrides. `ui:drift` keeps comparing against VSCode-MDPA-Preview (unallowed token drift exits 1). Sibling/KKSS adoption PRs remain open; the recipe generator follow-up is recorded above.
- **Inline 3D preview as an MCP App resource (roadmap 5.2, slice).** New `show_preview` tool (one of 130 tools) builds a self-contained `ui://cad-preview/preview/{id}` `text/html` page from the edited B-rep's quantised triangles (u16 positions relative to the bbox + u16/u32 indices, base64) with a hand-written WebGL viewer (drag orbit, wheel zoom, double-click reset), stores it in a bounded 32-page in-memory LRU and returns the URI in the tool result's `_meta["ui/resourceUri"]`; `_mcpMeta` is lifted by `wrap()` and stripped from the JSON payload. `bull.stp` is 31.7 KB / 1 756 triangles and `turbine.stp` 332.6 KB / 19 718 triangles; above the 2 MB page or 200 000-triangle ceiling it falls back to `render_snapshot` PNGs with a warning (the inline path itself needs no Playwright). B-rep sources only in this slice; rendering in a real MCP-Apps host was recorded as an open verification gap at the time of this slice, and the follow-up entry above closes it with the static shell and basic-host check.
- **Constrained 2D sketches, Phase 2 slice (roadmap 6.3).** Sketch constraints gain `parallel`, `perpendicular`, `angle` (stored in degrees, mapped to PlaneGCS radians) and `pointOnLine`; `solve_sketch` now solves tilted coplanar sketches in a canonical derived plane-local frame (`planeMode: "plane"`, u = world +X projected onto the plane, v = n×u with the normal sign chosen toward +Z; shared-Z sketches keep `"xy"`), writing solved coordinates back on the plane per unbound component. Live probe `scripts/probe/examples/sketch-phase2.ts` and `mcp:smoke` pin parallel+pointOnLine, angle-45 and a fully constrained tilted-plane sketch.

### Changed

- **Verification debt (1.1) — eleventh increment.** Two registry entries closed, baseline 15 → 13. `step-pmi-fixture` closed with the committed public-domain NIST MBE PMI CTC-01 AP242 fixture (`examples/STP/nist-ctc-01-ap242.stp`, 396 445 bytes, SHA-256 `85a5752d…`) and a `test:integration` case that spawns the built `dist/mcp-server.js` through the real Electron executable (`ELECTRON_RUN_AS_NODE=1`), calls `inspect_step_pmi` and pins 12 dimensions (including the 60 +0.5/0.5, 35 +0/0.2 mm and 25 +0.15/0.15 mm bands and 4 unclassified), 11 datum labels naming A/B/C and 6 geometric-tolerance labels while leaving the fixture untouched. `mcp-app-inline-preview-host` closed after the stock reference MCP Apps `basic-host` 2.2.0 rendered `show_preview` for `bull.stp` (1 756 triangles, 31.7 KB page) and `turbine.stp` (19 718 triangles, 332.6 KB page) in Chromium with drag/zoom/double-click-reset pixels verified, plus the new `test:webview` static-shell case; the hosted item is removed from the roadmap.
- **meshio++ OCC-facts probe recorded as a failed probe (roadmap 3.7).** New committed probe `scripts/probe/examples/meshio-occ-facts.ts` (`@meshioplusplus/wasm` 21.2.0 FULL artifact) checked `readMeshSelective("/in.step", { format: "step", info: true })` on `block.stp`, `layered-material.stp`, `boeing_part.stp` and `as1_pe.stp`: `CadJsonInfo` carries every entity `name` empty, no colour/layer/material/visible fields and no module-level facts export; `cadRead: { heal: true, sewTolerance: 0 }` returns only heal counters in `info.extra`. The route is recorded under Non-goals (Kernel-blocked) with what would change our mind, and the roadmap item is removed.
- **Verification debt (1.1).** Tenth increment closes four registry entries (baseline 18 → 14) and deliberately adds one new open claim for the MCP-App preview host check (baseline 14 → 15): `per-band-operation-preview-colouring`, `pass-3`, `pass-4` and `pass-5` were rewritten to their harness-decidable part and closed by the existing preview-legend, Part compact-row, toolbar-size and dock-order cases plus two new `test:webview` cases — line glyphs inherit the theme text colour in dark, light and both high-contrast themes, and the Part-coloured face selection tint keeps its hue family in light and high-contrast themes too (real canvas click, measured pixel hue). `test:webview` gains the dev-only `CAD_PREVIEW_WEBVIEW_FILTER` substring filter. (The eleventh increment above later closed that new claim and the AP242 fixture, baseline 15 → 13.)

## [4.2.0] - 2026-12-18

### Added

- **Host-side triangles for Collada, AMF, USD, VRML and FBX (roadmap "Triangles for display-only formats").** `src/hostMeshLoaders.ts` runs three's own `ColladaLoader`/`AMFLoader`/`USDLoader`/`VRMLLoader`/`FBXLoader` under Node with the viewer's unit/axis normalization (temporary `@xmldom/xmldom` DOM shim and inert image placeholders for the DOM-backed loaders; FBX lights/cameras stripped), so `COMPARABLE_MESH_FORMATS` now covers all five and `load_model`, `get_mass_properties`, `inspect`, `measure`, `compare_models`, `check_mesh_health`, `promote_mesh_to_brep`, `repair_mesh`, `generate_mesh`/`export_mesh`, `check_printability`/`check_draft`, the drawing/silhouette tools and headless edit baking accept them; `check_mesh_health` reads the 10 mm cube fixtures at volume 1000 and declared-unit files at 25.4 mm, and a new unit test pins host triangle count/bounding box against the webview loader for all 20 committed fixtures. 3MF remains the only display-only format on the triangle-soup path (meshio++ boundary for meshing/compare/mass); the five formats stay import-only with no same-format writer (`save_model` refuses). New runtime dependency: `@xmldom/xmldom` 0.9.12 (MIT, GPL-compatible).
- **VRML export for B-rep sources (roadmap 2.2).** File ▸ Export… and the headless `export_brep` tool gain a `wrl` target: OCCT's `VrmlAPI_Writer` tessellates the edited shape (0.1 mm linear / 0.5 rad angular deflection) and writes VRML 2.0 (`#VRML V2.0 utf8`), with the same real export-unit scaling as the other B-rep targets (VRML declares no unit). It carries triangles only — no Parts/assembly names — and stays B-rep-only; a `.wrl` mesh source remains display/import-only. Verified live: `bull.stp` exports as 36 `IndexedFaceSet`s, the inch export scales coordinates by 1/25.4, and a block exported at inch scale reopens through the viewer's own `VRMLLoader` at the converted size.
- **Hide detail edges (roadmap 3.1, Phase 1).** Edges gain a host-classified `detail` flag for straight edges between two small faces (both adjacent face bbox diagonals ≤ 10 % of the model diagonal and `min(area) / modelDiag² < cadPreview.detailEdgeAreaRatio`, default 0.01), and View ▸ **Hide detail edges** toggles them through the shared edge-visibility writer alongside Hide smooth edges and Edges. Off by default; circular hole rims and large-face edges are never classified detail. Edge visibility toggles now survive model rebuilds. Threshold is read on each load/edit; `0` disables flagging.
- **FE Mesh panel size-map pick (roadmap 4.2).** Advanced settings gains **Size map file ▸ Choose size map…**: the host opens a mesh file carrying one scalar `point_data` array (same shared `resolveSizeFieldFile` resolver and meshio++ reader as MCP `sizeFieldFile`), clamps the sizes to the current Size min/Size max and stores the resolved samples in `MeshOptions.sizeField`. The row shows the file, field, sample count and notes (path, point count and file SHA-256 in the tooltip); **Clear** drops the samples. Samples persist in `.mesh.json`, so the handoff manifest's `{samples, hash}` identifies the effective field; the picker is disabled for mesh sources and non-Gmsh engines.
- **Explode-opening and configuration-sweep recordings (roadmap 5.7).** View ▸ **Record explode…** animates the explode preview from assembled to factor 1.0 and View ▸ **Record configuration sweep…** steps through Base + each named configuration (waiting for each reloaded geometry), both on the turntable's capture route and posting a WebM/MP4 the host saves as `<model>-explode.*` / `<model>-config-sweep.*`. The explode recording commits no edit op and resets the preview; the sweep restores the originally active configuration at the end or on cancel. The ambient-occlusion stills mode remains declined as recorded in the roadmap.
- **3D text through OpenSCAD (roadmap 3.3).** New `add_text` MCP tool renders `text()` to SVG outlines in the bundled OpenSCAD WASM with a shipped **Barlow Regular** font (SIL OFL 1.1, `dist/fonts/Barlow-Regular.ttf` + `OFL.txt`), then imports the result through the same parser/edge-guard path as `import_svg` as `addPolyline` ops plus one `addSurfaceFromLines` per region — so a letter with a counter ("O") becomes one holed face ready to extrude. Text travels as a `-D` define; no system-font discovery or kernel font binding. Live: "O" produces 2 polylines and 1 surface on `block.stp`, with the OpenSCAD cache/summary lines filtered out of warnings.
- **OpenSCAD library staging (roadmap 3.4).** Declared `cadPreview.openscadLibraryPaths` folders now get their own per-folder WASM staging budget (256 files / 16 MB each) instead of sharing the local 20-file / 1 MB cap, with over-budget folders named in the fallback reason; local includes keep the original cap. The construct scan ignores comments and library-defined `surface()`/`import()` wrappers (BOSL2's `builtins.scad`/`shapes3d.scad`). Live BOSL2 probe: `std.scad` stages 32 files / 3.1 MB in ~1.2 s, `std.scad` + `gears.scad` stages 34 files / 4.0 MB in ~1.4 s, and a `spur_gear2d` evaluates to a 14 KB CSG in ~4.3 s; 3D `spur_gear` still aborts the WASM with `memory access out of bounds` (OpenSCAD-WASM limitation — record as such; the binary remains the route for that call).
- **Small-feature report (roadmap 3.5).** New `find_small_features` MCP tool, Advanced ▸ **Small features** panel and optional `generate_prep_report` `smallFeatures` section rank cylindrical/hole rows (same grouping as the hole table), torus fillets, small faces and short edges against an explicit `sizeMax` or bbox diagonal / 20. Each candidate lists ids, count, characteristic size, size ratio and a transparent geometric element proxy (area / size², minimum 1) — facts only, no removal or element-saving claim; `defeature` still takes picked faces. Live: the 3×4×5 block at `sizeMax 100` reports 6 small faces + 12 short edges (one grouped candidate), `bull.stp` at diag/20 reports 3 small faces and 9 short edges, `daratech.stp` 60 hole faces / 78 small faces / 276 short edges.
- **Contact and interface pair detection (roadmap 3.6).** New `find_interfaces` MCP tool and Clash panel **Interfaces** table classify face contacts between Parts as `coincident-area` (with exact face-face contact area when computable), `line`, `point-graze` or `near`, with per-kind counts, witness points, gap, normalDot and an optional face-pair budget; **Create Parts** adds two `contact-primary`/`contact-secondary` Parts on the two faces. Live: BoxA × Toucher reports gap 0 with contact area exactly 100 mm²; `as1_pe.stp` tests 274 face pairs in ~2.6 s (54 area / 8 line / 12 point-graze / 0 near, 176 non-opposing ignored). Mesh-time per-pair conformal-vs-separate choice remains the global **Conformal** option (not a per-pair override).

### Changed

- **Large-assembly rendering probe closed on integrated graphics.** `scripts/assembly-probe/run.mjs` and `scripts/assembly-probe/instancing.mjs` gain a `CAD_PREVIEW_GPU=1` headed hardware-GL mode that reports the WebGL renderer. On an integrated AMD Radeon 780M (ANGLE OpenGL ES 3.2), the 5,000-solid synthetic assembly loads in 515 ms and orbits at 27 fps (below the 30 fps gate; ~18 fps under software SwiftShader); the instancing prototype drops 10,000 draws to 2 with picking still exact, but both per-mesh and instanced modes sit at ~60 fps (59.7 vs 60.4, vsync-capped; basic material 59.8 vs 60.4), so draw submission is not the bottleneck and instancing is not shipped. The measured limits are in `doc/getting-started.md` and the roadmap item is removed.
- **On-canvas parameter handles for hole depth, linear-pattern spacing and variable-bound fields (roadmap 5.4).** Extend the shipped Extrude `Length` handle to the Hole / C'bore / C'sink `Depth` (at the mouth along `Axis`) and Linear Pattern `Spacing` (at the selected volume(s)' centre along `Direction`); the knob is still a proxy preview, writes the form field live with a label+unit value box, and Apply commits. A numeric field bound to a variable/expression now shows a focusable `= expr` badge and is protected from silent drag overwrite: dragging proposes the value, releasing opens an inline confirmation with the referencing ops/variables as focusable rows, Cancel/Escape keeps the field, variable and sidecar untouched, and Confirm updates the variable through the variable model (so every referencing op re-resolves on replay) or replaces an expression with the confirmed literal. Fillet radius, shell thickness and circular-pattern angle stay form-only with the recorded reason (no well-defined geometric axis); unit + webview tests cover the binding classifier, literal draft, cancel-no-sidecar and shared-variable replay.
- **Nastran bulk-deck import (roadmap 1.2).** Added `examples/Nastran/solid-bending.bdf`, a real unmodified MSC.Nastran / MSC.Patran 13.1.116-emitted tetrahedral deck from the BSD-licensed pyNastran fixtures (provenance and licence in `examples/Nastran/README.md`): 72 `GRID` nodes, 186 `CTETRA` elements, exact 1×2×3 extent, volume 6 (independently from the tets and the box), 124 boundary facets. The existing probe, `mcp:smoke` extent/volume pins and compat corpus now cover it, and the "real tool-emitted deck unverified" caveat is removed from the format docs.
- **Roadmap cleanup (1.3).** Removed the icon contact-sheet item from the roadmap after confirming the shipped gate: `npm run icons:check` validates 152 icons across 4 themes × 3 sizes (and a deliberately blanked icon fails).
- **Verification debt (1.1).** Ninth increment closes three panel-seam claims in `scripts/verification-gaps/registry.json` (baseline 21 → 18). A new `test:webview` case drives a transformed, text-derived "O" through the full Import SVG → select edges → Build Surface → Extrude flow; the standalone Export Drawing Sheet panel's markup and client script moved to vscode-free `src/drawingSheetFormHtml.ts` and a second case drives template apply, Layers fieldset restriction/minimal export and Save as template over that real markup, closing `import-svg`, `layers-sheet-form` and `drawing-sheet-settings-and-reusable-templa`.

## [4.1.1] - 2026-12-18

### Changed

- **`@meshioplusplus/wasm` upgraded from 21.1.0 to 21.2.0.** Runtime-only bump: `index.d.ts`, the JS wrapper, `README.md` and `THIRD_PARTY_NOTICES.md` are byte-identical, format lists and `has*` flags are unchanged (read 100 / write 98), and the FULL artifact grows from 44,319,460 to 44,358,792 bytes with upstream's speed/memory work on the volume and interpolation kernels (the separate `meshioplusplus-gui` Python package is not part of the wasm). No API surface to adopt; the compat corpus and `mcp:smoke` pins are unchanged.
- **`crates/cad-core` Rust/WASM is rebuilt in CI.** `rust-toolchain.toml` pins Rust 1.100.1 (the toolchain that produced the committed artifacts, shared with KKSS) and `scripts/build-cad-wasm.mjs` sets the reproducibility `RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"`, builds with `--locked`, and checks the `wasm-bindgen` CLI version against the `Cargo.toml` pin (0.2.130; the official prebuilt release CLI, which carries the producers git hash). `.github/actions/build-cad-core` downloads the official CLI and runs the build in both `build-and-test` and `release`, failing unless the committed `src/wasm/` output is byte-identical. The release job therefore packages a freshly compiled kernel rather than trusting the committed copy.
- **Dev-tooling security updates.** `vite` 6.4.5 → 6.4.6 (GHSA-p4f5-76q4-ffq7) and `semver` 7.8.5 → 7.8.6 (GHSA-rfgr-cjwv-66j6) via the existing override/dependency ranges, clearing the open Dependabot alerts; `npm audit` reports 0 vulnerabilities. Neither ships in the VSIX.
- **Dependency updates.** `manifold-3d` 3.5.5 → 4.0.0, `three-mesh-bvh` 0.10.0 → 0.10.1, `playwright` 1.65.2 → 1.66.0 and `@types/node` 26.6.11 → 26.6.12; `@types/vscode` stays at ^1.144.0 to match `engines.vscode` (the Dependabot bump to 1.150.0 is reverted).
- **Verification debt (1.1).** Two increments close eight open claims in `scripts/verification-gaps/registry.json` (baseline 29 → 21): saved-view-bookmarks, clash-panel, recoverable-mesh-save-in-place, unify-same-domain-faces, build-time-classification-buckets, explain-the-geometry-under-the-cursor, split-view and author-profiles. `test:webview` grew to 2 034 checks and `test:integration` to 677, with every new assertion bug-injected before trusting it.

## [4.1.0] - 2026-12-15

### Added

- **On-canvas parameter handle for extrude length (roadmap 5.5).** The Extrude form now shows a draggable knob on the extrusion axis at the selected profile: dragging it updates the `Length` field live (with a value box at the knob, grid snap honoured) and Apply commits the dragged value through the existing form path. Like the transform gizmo it is a proxy preview — no kernel replay per drag step (the 5.5 probe's ~100 ms round trip was the hosted-replay preview, now bypassed during the drag). Verified live against the bull fixture: 26 field updates tracking a continuous drag (max 21 ms gap at CDP cadence) and Apply posting exactly the dragged length.
- **Large-assembly instancing prototype measured (roadmap 5.8, partial).** `scripts/assembly-probe/instancing.mjs`: the 5,000-box synthetic assembly as one `InstancedMesh` pair draws in **2 calls instead of 10,000** with picking still exact (instanceIds correct, points identical to a lone mesh), but under software rendering both modes orbit at ~17–19 fps (vertex-bound), so the integrated-GPU gate is unmeasured and viewer instancing is not shipped. The guide ceiling now records both numbers.

### Changed

- **`@meshioplusplus/wasm` upgraded from 21.0.1 to 21.1.0.** The typings are byte-identical and the export/`has*` surface is unchanged; `availableFormats()` grows read 99 → 100 with a new `openscad` reader (writers unchanged at 98). That reader is not routed to: it refuses `.scad` in WebAssembly (evaluation needs an external openscad process) and `.csg` already loads as an analytic B-rep through `csgModel.ts`. The FULL artifact grows from 44,209,927 to 44,319,460 bytes with the same staged filenames, and `THIRD_PARTY_NOTICES.md` is byte-identical.

### Fixed

- **Compat corpus 3MF row.** `load-3mf-display-only` still expected a display-only warning on `load_model`, which host-readable 3MF (4.17) deliberately no longer emits (pinned by unit test); the row is now `load-3mf-host-readable` and excludes that warning. Pre-existing since 4.17 — surfaced while validating the meshio++ 21.1.0 bump, unrelated to it.

## [4.0.0] - 2026-12-15
### Added

- **Constrained sketches, Phase 1 (roadmap 6.4).** Sketch constraints (coincident, horizontal/vertical, horizontal/vertical points, Δx/Δy/distance, equal length, fixed) are stored additively in the edits sidecar, referencing sketched ops (`addLine`/`addPoint`) by index + point slot. `solve_sketch` (123 tools) runs FreeCAD's PlaneGCS (`@salusoft89/planegcs`, LGPL-2.0-or-later, staged like the other WASM kernels) in the kernel worker over the FULL op list and reports status, degrees of freedom, fully-constrained flag and the conflicting/redundant constraints named by description; a clean solve writes the solved numbers back into the ops' own fields (expression-bound components count as fixed and are never overwritten) and persists the sidecar, while a conflicting sketch is reported and left untouched. `apply_edit_ops` carries the constraint list. The Sketch constraints panel (Advanced ▸ Analysis, shown only when constraints exist) lists them with their last state and a Solve button. Phase 1 is XY-planar (one shared Z); plane-local solving, arcs/circles and click-to-place dragging are later phases. Verified live: a slightly-off 10×6 rectangle solves fully constrained (DOF 0) anchored at its fixed corner, and a 10-vs-12 Δx pair reports conflicts [8, 9] with ops unchanged (`mcp:smoke` pins both).
- **Localisation pilot (roadmap 5.2, partial).** One command title is externalised through `package.nls.json`/`package.nls.es.json` and one host notification goes through `vscode.l10n.t` with `l10n/bundle.l10n{,.es}.json` (English defaults unchanged). The `--locale=es` integration probe is wired (`CAD_PREVIEW_TEST_LOCALE=es`) but cannot complete in this sandbox — the test VS Code has no Spanish language pack and cannot download one — so the Spanish resolution remains to be verified where packs exist.
- **Record turntable (roadmap 5.11).** View ▸ **Record turntable…** captures a 360° orbit of the current view as a WebM movie (120 frames, ~2–4 s to encode in the harness, ~0.6 MB): click again to stop early; the host prompts for the save path (never overwrites the source). Explode/configuration-sweep recordings and the soft-shading stills mode are not included.
- **Touch and pen input (roadmap 5.10).** One-finger orbit, two-finger pinch (dolly/pan) and tap-to-pick already worked through OrbitControls and the pointer-agnostic pick handler — now pinned by a `test:webview` case driving real CDP touch pointers. New: a stationary 500 ms touch/pen long-press opens the same context menu as right-click (cancelled by movement or release, and the release doesn't also pick).
- **Visual-regression scenes (`npm run test:render`, roadmap 5.9).** Five committed reference renders (shaded, zebra, wireframe, cut-with-cap, FE-mesh overlay) compared pixel-wise against fresh harness renders at a 1% tolerance: run-to-run churn measured 0.000% here, while mode/cap breaks differ by 3.7–7.8%. Regenerate references with `node scripts/render-regression/run.mjs --update` (state the reason in the commit).
- **WebGL context-loss recovery (roadmap 5.7).** When the browser drops the WebGL context (driver reset, GPU switch), the viewer now recovers in place instead of staying blank: on restore it rebuilds the stencil clip cap and requests a frame (three.js re-uploads its own resources), and posts a `contextLost` message the host logs. Verified in `test:webview` by forcing a loss with `WEBGL_lose_context`: the restored frame is pixel-identical (0 changed pixels; removing the restore kick reproduces the blank frame).
- **Part rename/delete events with stable ids (roadmap 5.4).** Parts now carry a stable `id` (minted at creation, preserved across renames/rebinds; legacy sidecars gain one on their next write). `set_part` reports `partEvents` (`renamed`/`deleted`/`added`/`membershipChanged`, diffed by id) on every mutation and gains `newName` for renames that preserve id and membership — so downstream case builders can tell a rename from a delete+add instead of diffing exports by name. `get_state` and the handoff manifest carry the id.
- **Kernel memory ceiling (roadmap 5.12, partial).** New `cadPreview.kernelMemoryLimitPercent` setting (Linux; 0 = off): an RSS sampler in the kernel client watches the worker during each job and kills it past the ceiling (a percent of total system memory), settling with a distinct `kernel-memory` error that tells the user to coarsen the mesh. Address-space limits were probed unusable — the three WASM heaps reserve ~48 GB virtual — so RSS sampling is the mechanism; macOS/Windows have no sampler without a native module. MCP equivalent: `CAD_PREVIEW_KERNEL_MEMORY_LIMIT_MB`.
- **Growth-rate volume sizing (roadmap 4.12, probe step 2).** New `growthRate` mesh option (and FE Mesh panel **Growth rate** field): element size grows from the wall as `h0 + (growthRate − 1)·distance`, capped at Size max — a Gmsh Distance + MathEval field over all walls, gmsh engine, 3-D, B-rep only. On `bull.stp` it tracks the requested near/mid sizes within ~15% and improves minSICN (0.027 → 0.080 in the probe). The physics-calibrated ladder presets and the embedder-handed `recommendedSize` remain open — that contract belongs to KKSS/MDPA-Preview.
- **PLC retry with local refinement (roadmap 4.21, partial).** A 3-D generate that fails with Gmsh's PLC segment/facet-intersection error now retries once automatically: crossings are localised host-side (tessellation + meshio++ intersection pairs, clustered), Ball refinement regions are added at those points, and the mesh regenerates on a fresh Gmsh instance — `daratech.stp` recovers (7014 elements, warning names the 3 clusters; handoff facts record `retry.centres`). Turbine (no host-side crossings) and piston (silent empty mesh, no throw) do not recover this way. Separately, a PLC throw now resets the Gmsh singleton: probed, a PLC failure poisons the instance and later generates in the same process silently produced empty meshes.
- **Quad-dominant shell preset (roadmap 4.20).** New bundled `shell-quads` mesh preset (2-D, Frontal-Delaunay for Quads + recombination): on the shipped mid-surface of the sheet L-bracket it meshes 99.9% quads (3854 quads, 4 triangles, minSICN 0.195, none inverted) — probed on geo-built L/ribbed mid-surfaces too (100% quads, minSICN ≈ 1.0 on the rectangles). MDPA export carries the quads as `SurfaceCondition3D4N` / `Quadrilateral3D4`.
- **Consistent edge counts across structured Parts (roadmap 4.19).** When several Parts carry `meshStructured`, a balancer now runs before the transfinite constraints are applied: opposite edges of mapped quad faces (and edges shared between Parts) are unioned into components and given one conforming count each (per-component median of the requests — the exact LP optimum on the probe fixture, no solver dependency). Changed edges are warned by name (`Structured edge count balanced: edge-N requested 6 → 4`); on `examples/STP/twobox.step` with divisions 4 vs 6 the generate now succeeds where Gmsh previously failed with incompatible transfinite surfaces.
- **Crinkle cut — looking inside a volume mesh (roadmap 4.16).** FE Mesh ▸ **Crinkle cut** checkbox (enabled after a linear 3-D tetmesh generate): the whole tetrahedra the clip plane crosses are drawn at the cut, coloured by per-element quality (minSICN), recomputing live as the plane drags (~20 ms/move at 381k tets, probed). Tet connectivity + qualities ride the meshing result host-side; hex/order-2 meshes have no crinkle data.
- **Size field from a previous solution (roadmap 4.15, partial).** `generate_mesh`/`export_mesh` accept `sizeFieldFile {path, field?}`: a mesh file's points + one scalar point_data array (read through meshio++), clamped to the run's sizeMin/sizeMax, steering a fresh mesh of the geometry; the result reports the file facts (samples, sha256) and the handoff manifest records the effective sample count + hash. This also fixes the existing `sizeField` option, whose `SP` list view was measured not to steer at all — it now builds an `SS` field from a coarse capture of the model. Limits are reported, not hidden: Gmsh evaluates the field at surface points, so purely interior features don't refine, and absolute sizes land within ~25% in coarse regions but under-refine fine ones (`mcp:smoke` pins both).
- **Embedded points and curves, closed (roadmap 4.14).** The probe confirms the shipped free-entity route (a Part's free `point-N`/`edge-N` created in Gmsh's OCC model, never `mesh.embed`) lands nodes exactly on face- and volume-interior points and along volume-interior lines, with physical groups in the MSH and node SubModelParts in MDPA; `mcp:smoke` now pins the volume-interior cases with conformal on and off. A free point/line endpoint outside every solid's bounding box warns by name at generate instead of silently meshing in air.
- **Swept hexahedral meshing per Part (roadmap 4.13).** A Part with `meshSwept: { layers }` (new **Swept** toggle in the FE Mesh panel's Part sizes, or `set_part`) whose single solid is prismatic meshes as hexahedral layers swept from its source face along the detected prism direction — planar walls and axis-parallel hole cylinders only, anything else refused by name. B-rep, dimension 3, gmsh engine, linear only. Verified live: `block.stp` at size 2 with 3 layers → 120 hexes, 0 tets; a drilled plate sweeps with chordal hole walls. Two Gmsh traps handled: stale singleton shape options from a previous hex-dominant run abort the extrude (restated from this run's options), and changed recombine options after the extrude silently remesh the hexes away (restored before the final generate).
- **3MF host-side reads for meshing/compare/mass (roadmap 4.17, partial).** meshio++ reads 3MF, so headless meshing, `compare_models` and boundary `get_mass_properties`/`measure` now read a `.3mf` host-side (marked `surfaceDerived`), scaled by its declared unit to mm (an inch cube reads 25.4 mm / 16387 mm³). Mesh Health, Promote, Repair, drawings, printability and headless edit baking still refuse it by name. Collada/AMF/USD/VRML/FBX have no meshio++ reader (probed) and stay viewer-only.
- **Split by extended face / edge curtain (roadmap 3.29, planar scope).** `splitByPlane` gains two sources: `extendFace` (a planar face extended into a splitter tool — volumes conserved, verified live) and `extrudeEdges` (straight edges swept into a curtain face), with matching Split-form sources in the panel. Cylindrical extensions stay out: the splitter aborts the module on a periodic cylinder face tool (probed).
- **Queued op extensions (roadmap 3.27, probe passes L3/L4/L5).** `filletProfile` now rounds corners between straight or circular-arc segments (including a line and an arc sketched as separate edges sharing the corner). `splitFace` splits along a multi-edge polyline via the wire form (per-edge adds were silent no-ops). `drill` gains `upToFace` (planar terminator, length derived) as an alternative to explicit `length`, with a Set-terminator capture on the Drill form. Loft guides stay two-section: `ThruSections` has no guide binding in this build (probed). Curved up-to-face extrusion (L1) is wired into `extrude` via overshoot ∩ under-face prism (full-wrap cylinder terminators refuse by name).
- **Symmetry detection and cut (roadmap "Symmetry detection and cut").** The **Symmetry** panel (Advanced ▸ Analysis, B-rep only) tests the three principal planes through the centre of mass by reflection and reports the common-volume ratio per plane (1 = exact); exact planes offer **Cut to half** via the shipped `splitByPlane` op. Headless `find_symmetry` (122 tools) returns the same facts. Verified live: the L-bracket's width plane and all block planes ratio exactly 1; `bull.stp` none (max 0.054). Per-plane Part naming and the handoff fraction are deferred.
- **Section properties (roadmap "Section properties for profiles and frame members").** `get_mass_properties` on a single planar face now also returns `section` facts — principal second moments (min/max) and the principal axis angle, decomposed from the centroidal inertia tensor (probe-verified exact against closed forms: rectangle, circle, I-profile) — and the Mass Properties panel shows them as **Section principal Imin/Imax** and **Section principal angle°** rows. No torsion constant for a bare face (needs a built-up section decomposition); frame-member centreline export is deferred.
- **Mid-surface extraction (roadmap "Mid-surface extraction").** The **Mid-surface** form (Modify ▸ Mid-surface) appends the mid-surface sheet of a thin-walled part beside its solids: opposite faces are paired analytically (thin rule + coaxial cylinder pairs), each wall's mid-face is offset from the outer skin by half the wall thickness, junctions are trimmed flush and the sheet is sewn. Headless via the `midSurface {}` op. Thin-wall Parts, handoff-manifest thickness and the 2-D mesh of the result are deferred to a follow-up increment. On the probe fixtures the sheet area is exact (plate 1200 mm²; L-bracket 1725.66 mm² = mean pair area) and a thick block refuses by name.
- **Frame members (roadmap "Frame members along wireframe edges").** The **Frame** form (Build ▸ Frame) sweeps a standard profile — square/rectangular tube, solid bar or angle iron from the bundled table — along the selected straight skeleton edges, trims the joints (mitre bisector planes, or butt with the longer member running through) and fuses the frame. The profile dimensions are snapshotted into the `frameMembers` op, so replay is table-independent; headless via `apply_edit_ops`. Curved skeleton edges and vertices joining 3+ members refuse by name. On the probe's 100×60 rectangle both corner styles fuse to exactly 46080 mm³.
- **Sheet-metal flat pattern (roadmap "Sheet-metal flat pattern of an imported part").** A **Sheet metal** panel in Advanced ▸ Analysis (B-rep only) detects coaxial bend pairs (inner/outer skins differing by exactly the wall thickness) in a folded part and develops its flat pattern at your K-factor: bend radii/angles, flat length × width, and an inline outline with dashed bend lines. Non-folded parts, variable thickness, spherical blends, closed sections and non-parallel bends are refused by name. Headless `unfold_sheet_metal` (121 tools) returns the same facts and optionally writes the DXF (outline on `CUT`, bend lines on `BEND`) to a new file. On the authored L-bracket fixture the flat length is exact at K=0.33 and K=0.5.
- **Curvature, minimum radius and isocurve overlays (roadmap "Curvature, minimum radius and isocurve overlays").** A **Curvature** panel in Advanced ▸ Analysis (B-rep sources only) measures per-vertex principal curvatures from the analytic surfaces: a Gaussian/Mean/Max/Min colour map (undefined vertices — sphere poles, seams — shown uncoloured, signs as sampled), a per-face minimum-radius list (planar faces report none) with hover highlight, and a UV iso-line toggle. The payload is computed once host-side (`computeCurvature`) and cached in the viewer, so switching field or toggling iso-lines recolours locally. The same facts are available headless as `check_curvature` (120 tools): sphere r10 reads radius 10 with exactly its 4 pole vertices undefined, a cylinder r5 side reads 5 with planar caps null.
- **Edit-op transform gizmo under z-up.** The Move/Rotate/Scale form gizmo now converts its world-space drag delta to model space once at the handler (`upAxis: "z"` only; identity under y-up), before grid snap, per-target preview, and form-field writes — so a world-Z drag previews and commits along model −Y instead of permuted axes. The refinement-region gizmo got the same conversion in the previous change.
- **Refinement-region gizmo under z-up.** The meshing panel's Move/Resize gizmo on a refinement region now converts its pivot and drag deltas between world and model space when `cadPreview.upAxis: "z"` (pure helpers in `refinementRegionGizmos.ts`, identity under y-up), so dragging the blue world-Z handle moves the region along model −Y like the handles indicate. Closes the recorded wake-gizmo verification gap.
- **Loft takeoff steering (roadmap "Loft takeoff by resampled intermediates").** The `loft` op gains `takeoff?: { startDeg?, endDeg? }` — approximate rim angles to the section plane (open interval (0°, 90°)) reached by one displaced near-end resampled station per requested end, with **Takeoff start°/end°** fields on the Loft panel form. Labelled approximate everywhere: it steers the surface's departure angle (measured spans 5–9° over the probe's δ range) but is never an exact tangent constraint — the kernel conditions API stays dead. Closed sections only; refuses combination with a guide rail or thinning.

- **Flow volume extraction (roadmap "Flow volume extraction").** **Extract flow volume…** in the FE Mesh panel (and the headless `extract_flow_volume` tool, 119 tools) writes the fluid region around or inside a B-rep body as a **new** STEP file — the source is never touched — with a role-set `<output>.parts.json` sidecar (inlet/outlet/wall/far-field by face classification). Three shapes: a **box enclosure** minus the body, a **C-shape enclosure** (half-cylinder upstream fused to a downstream box; on `bull.stp` it meshes 17 % lighter than the box at the same inlet plane), or the **internal capped cavity** (openings capped from their loops and sewn; a body that is not a closable cavity is refused by name, nothing written). Margins are body-diagonal multiples (upstream 1 / downstream 3 / lateral 0.75 by default).
- **STEP PMI as read-only facts (roadmap "Read PMI, layers, materials and colours from STEP", PMI increment).** The PMI a STEP (AP242) file carries is read as facts about the source file: dimension values with their tolerance bands (unclassified dimensions reported, never dropped), datum names, and the geometric-tolerance count — their values cannot be read in this build (`XCAFDoc_GeomTolerance` is unbound), so they are counted, never valued. Headless `inspect_step_pmi` returns them structured (118 tools); the viewer shows them as a read-only list under the pinned annotations on an unedited document. Nothing is pinned, persisted, or written back. No AP242 fixture is committed — this build cannot author one (AP242 writing is dead) — so the read shapes rest on the NIST probe recorded in `AGENTS.md`, with the gap in the verification registry.
- **STEP layers and materials become Parts (roadmap "Read PMI, layers, materials and colours from STEP", layers/materials increment).** On first load of an unedited STEP file with no Parts yet, the extension creates one Part per STEP layer (plus one per material for materialled shapes on no layer), correlated onto the real `solid-N`/`face-N` ids by geometry like per-face colours. Material density from the file becomes the Part's `density` (and its BOM/`get_mass_properties` mass) and its material name a snapshot; a Part whose solids disagree on density gets none, with a warning saying so. A reopen never duplicates them, and an edited document creates none (ids renumber under ops). The headless `load_model` does the same, so panel and agent see identical Parts. Verified call shapes are in `AGENTS.md`'s XCAF facts (`LayerTool.IsSet_2`; `GetDensityForShape` returns g/mm³).
- **Wake refinement region behind a Part (roadmap 2.5).** The FE Mesh panel's refinement-region section gains a **Wake behind Part** row: pick a Part, a flow direction (`+X` … `−Z` presets or `Custom…` x/y/z in model coordinates), a length in body lengths (default 5), a margin (default 10 % of the Part diagonal) and a transition (default 0, box only). An axis-aligned flow builds a `box` starting exactly at the Part's downstream face; a skew flow builds a `cylinder` along the flow with no transition. Both are ordinary regions afterwards (handles, text field, budget row). The headless `create_wake_region` tool builds the same region through the same pure `buildWakeRegion` builder, so both surfaces agree (`tools/list` moves 116 → 117). Part bounds are model-space (geometry positions, ignoring the root display rotation, explode offsets and sprite sizes) and the overlay carries the same rotation as the model; the region gizmo stays world-space under z-up (recorded gap).
- **NACA four-digit sections and lofted wings (roadmap 2.4).** **File ▸ NACA Section…** inserts a NACA four-digit section (e.g. `0012`, `2412`) as two sketch splines (upper TE→LE, lower LE→TE with shared-endpoint reuse, plus a closing line for a blunt trailing edge); numeric fields accept document-variable expressions and bake literals. **File ▸ Wing from Sections…** lofts a tapered wing from 2+ stations (span, chord, twist, dihedral, code; at most 30 stations per surface — denser wires silently lose their loft end caps in `ThruSections`) in one batch — section splines plus a single `loft` — and names the loft's faces as Parts (`Root`, `Tip`, `Upper skin`, `Lower skin`, plus `Trailing edge` for a blunt edge) into an empty Parts list. Both dialogs also live in the ribbon's Sketch group. Nothing new is stored: a section replays, undoes and exports like any sketch. Measured fit at 60 points and 1 m chord: NACA 0012 area −0.004 %, max thickness +0.07 %, crest at x/c = 0.306 (analytic 0.30); NACA 2412 area +0.09 %. A three-station tapered wing lofts to one valid solid (4 faces closed, 5 blunt). Headless twins `naca_section` / `wing_from_sections` share the same emitters, so both surfaces produce byte-identical ops (`tools/list` moves 114 → 116).

## [3.47.0] - 2026-12-13

### Added

- **Sampled B-rep self-intersection check.** `check_brep_health` and the B-rep Health panel gain an opt-in `selfIntersection` flag (checkbox, off by default). The model is tessellated, welded and tested with meshio++ `findIntersections`; pairs are classified in a pure step that drops shared-vertex neighbours, B-rep-shared edges, cross-solid contacts (the clash domain) and coplanar contacts, leaving same-solid transverse crossings. The report lists at most 50 pairs beside the true total, and degrades to `null` with a reason above 50,000 triangles or when meshio++ is unavailable. The new `examples/STP/self-torus.stp` fixture has exactly one crossing pair.
- **STEP face colours.** Colours stored in a STEP file are read through XCAF in a second pass after the geometry and painted onto the matching `face-N` faces by geometry (bbox centre and area), never by sub-shape order. They are the lowest colour layer, below Part colours, and are cleared once edit ops are replayed. The new `cadPreview.showStepColors` setting (default on) turns them off.
- **Rust/WASM compute core (roadmap 6.5).** The heaviest host-side mesh loops now run in `crates/cad-core`, a small Rust crate (66 KB of WebAssembly, staged in `dist/cad-core/`). It covers the STL weld, connected components, the topology edge census, the ASCII STL parser and the triangle grids behind the CAD-to-mesh deviation map. On a 1,000,000-triangle mesh, welding runs 6.8× faster, component segmentation 7–8×, the topology census about 4×, ASCII STL parsing 2.25× and the deviation map 2.2–2.9×. `check_printability` end to end went from 9.5 s to 2.1 s. The results are identical to the TypeScript, which stays as the fallback. The module loads only for inputs of 20,000 triangles or more and never in the webview; a WASM fault retires it for the session and reruns the TypeScript. Set `CAD_PREVIEW_CAD_CORE=off` in the environment to disable it.
- **More of the Rust/WASM core (roadmap 6.5).** `analyzeDraft`, region growing, facet merging and silhouette extraction now run their edge walks in Rust (2.4× to 15× on a 1M-triangle mesh), `parseObj` and `parsePly` read bodies about 5× faster, and the viewer's facet splitting is 8× faster on a large mesh. The viewer fetches the 100 KB module only when it opens a mesh of 20,000 triangles or more; a cube loads nothing, and any failure keeps the TypeScript path. `analyzePrintability` also lost its per-triangle objects (1818 to 1281 ms in TypeScript).

### Changed

- **Faster edge maps.** `edgeKey` now packs an undirected edge into one number when both vertex ids are below 2^26, and falls back to the `lo_hi` string above that. Every edge map in the host benefits: components, topology, draft analysis, region growing and silhouette edges. On a 1M-triangle mesh this alone halved `connectedComponents` and `analyzeMeshTopology` before any Rust.

### Fixed

- **Exporting a very large mesh to MDPA no longer overflows the call stack.** `writeMdpa` appended whole node and cell blocks with a spread `push`, which failed with `Maximum call stack size exceeded` at roughly 130,000 nodes.

## [3.46.0] - 2026-12-11

### Added

- **Filled prism layers.** `MeshOptions.prismLayers` under the Mesh-CAD engine now produces a full volume mesh instead of only the layer shell: meshio++ grows the wedges inward and Gmsh fills the interior behind the inner cap with Delaunay tetrahedra at `sizeMax`, welded to the layer mesh by exact coordinate. A remeshed cap, a non-tetrahedral fill or an empty interior is refused by name; `MeshResult.meshcad.prismFill` reports the interior tets, kept cap triangles and fill/enclosed volumes with their drift. Measured on `block.stp` (size 1, three layers at 0.05 growing 1.2): 756 wedges + 367 tets, 252/252 cap triangles kept, total volume exactly 60; `bull.stp`: 15 015 wedges + 27 pyramids + 8 913 tets, 5 014/5 014 cap triangles kept. The FE Mesh panel drops the inward toggle (layers are always grown inward under meshcad, where the stored `reverse` is ignored). See `doc/gmsh-integration.md#prism-layers`.

### Changed

- **Ribbon hidden by default.** The `cadPreview.ribbon` setting now defaults to `false`, so a viewer opens with the viewport at full height and no command strip; the menubar **Ribbon** button shows it, and a per-document choice (or turning the setting on) still wins. KKSS keeps the ribbon on by default through its own default. A sidecar `ribbonHidden: false` written under the old default now reads as an explicit show, which is what it always meant.
- **`@meshioplusplus/wasm` upgraded from 20.1.0 to 21.0.1.** The typings diff is purely additive; `availableFormats()` now reports 99 read / 98 write formats, with STEP/IGES available as first-class `readMesh` formats (routing is unchanged — both still load through the host OCCT path, and the extension's 3MF stays display-only). The FULL artifact grows from 41.9 to 44.2 MB and `THIRD_PARTY_NOTICES.md` is byte-identical.
- **Refinement-budget estimate.** `estimate_mesh_budget`'s low edge widens from 80 % to 75 % of the mid estimate, calibrated against the measured 478/599 = 0.798 row; the recorded calibration corpus still passes.
- **Verification debt (1.1).** Third increment: ten host-side `test:integration` cases (Surface Tools dialog chains, batch per-configuration pick, OBJ `.mtl` colours and graceful degradation under the real webview CSP, `.csg` extrude geometry, SVG import host handoff, mesh sheet flow, live sweep cancellation, budgeted Check-all, batch progress/cancellation, WASM diagnostics grammar) plus one unit pin. The open claims in `scripts/verification-gaps/registry.json` fall from 51 to 40, and every new assertion was bug-injected before trusting it.
- **Dependency updates.** `fflate` 0.8.3 → 0.8.4 and `playwright` 1.65.1 → 1.65.2. fflate 0.8.4 adds archive-structure validation before the unzip filter, so a preprocess archive with inconsistent declared sizes is now rejected as invalid before decompression; the size-cap test fixture patches only the declared uncompressed sizes to stay structurally valid.

### Fixed

- **Netgen `.vol` export.** `export_mesh` to Netgen aborted with `Netgen: name-table field 'gmsh:section:Parametrizations' must hold [id, dimension]` after the meshio++ 21.0 bump: the mesh-source pipeline's `classifySurfaces` + `createGeometry` route makes Gmsh write a `$Parametrizations` section, meshio++ stores it as `gmsh:section:<Name>` reader metadata, and 21.0's Netgen writer maps every metadata name into a name table expecting `[id, dimension]`. `exportViaMeshio` now strips that section before the bridge (lossless for FE-mesh export); `readMesh` consumers such as the quality gate still see it.

## [3.45.0] - 2026-12-08

### Added

- **Editable refinement regions.** The FE Mesh panel's refinement regions now draw in the viewport: the selected region is amber, and one that lies wholly outside the model is grey. A region picker beside the field plus **Move** and **Resize** attaches the transform gizmo to a region — the drag previews live, commits to `refinementRegions` on release, and **Done** detaches it. **Fit around Part** builds a box or a cylinder along the Part's longest axis around its bounds, with a margin (default 10 % of the Part's bounding-box diagonal, or an explicit mm value) and a pad for a flat face so the region always validates. The per-region added-cell estimate and its 25 %/100k highlight sit under the field.
- **Simulation metadata on Parts.** A Part can carry a named `material` (`{name, density?}`), a simulation `role` from the closed list (inlet, outlet, wall, symmetry, fixed, loaded, interface, contact-primary, contact-secondary, far-field, free) and an `axes` reference to a named local coordinate system. The Parts panel edits all three, `set_part` writes them and the handoff manifest carries them; density still feeds mass. MDPA `Properties` parity is not part of this release.
- **Named local coordinate systems.** Construction planes can be Cartesian, cylindrical or spherical (`set_plane`'s `coordType`) with an explicit local X axis; the plane row shows the type and swaps X↔Y, a triad draws in the viewport and the Browser tree lists the systems. `measure` takes `coordSystem` and the handoff manifest carries `coordinateSystems`.
- **Several section planes and a section box.** Up to three global section planes (`MAX_CLIP_PLANES`) plus a six-plane section box, each plane with its own solid cap, all persisted in `ViewState`/`.view.json`. The controls moved into the View Controls dropdown; `render_snapshot` keeps its single `clip` parameter.
- **Entity id labels.** Select ▸ Labels draws each entity's id on the model, decluttered and depth-tested; clicking a label selects that entity. `render_snapshot` takes `entityLabels` (`true` or a single entity kind) to include them in snapshots.
- **Select by an id list.** The Select menu takes a typed or pasted list (`face-3 face-7..12`, or a pasted Copy-reference block) with **Select** and **Add**; a pasted reference re-resolves its stored query after topology changes, and entities on locked layers are refused. The new `select_entities` MCP tool grows a face selection across edges up to a dihedral angle (`growFrom`, `maxAngleDeg`, exact OCCT pcurve normals) or matches faces with the same surface type and analytic parameters (`similarTo`); it is the 114th MCP tool.
- **Simulation role glyphs.** Part roles draw as direction arrows (inlet/loaded inward, outlet/far-field/free outward), supports, wall, symmetry and interface glyphs; they can be toggled from View ▸ Role glyphs, and `render_snapshot` takes `roleGlyphs`.
- **Axis and centre from a round feature.** A cylindrical, conical or toroidal face or a circular edge yields its principal axis and centre in the entity inspector and the mesh Region Fit panel, from which a construction plane can be made normal to or through the axis, a Rotate started about it, or the axis aligned to X/Y/Z (`axisFromFeature.ts`).
- **Per-Part mesh quality gate.** `check_mesh_quality` now returns a `parts` breakdown when the mesh has named physical groups: cells, inverted/degenerate counts, worst scaled Jacobian and cell, a 10-bin scaled-Jacobian histogram, and each clause's per-Part violations. The FE Mesh panel lists one line per Part under the whole-mesh result.
- **Embedder contracts.** Additive webview messages let a host panel list and run palette commands (`requestCommandCatalogue`/`commandCatalogue`, `runCommand`/`runCommandResult`) and observe selection, focused panel and camera (`selectionChanged`, `panelFocused`, `cameraChanged`), plus `setCamera` to restore a view. See `doc/protocol.md`.
- **Remappable single-key commands.** The new `cadPreview.keymap` setting maps a command id to a single character, or `""` to unbind; an unknown id or a duplicate key is reported at the top of the `?` Keyboard shortcuts sheet instead of silently picking a winner.
- **Generated operation and tool reference.** `npm run docs:gen` regenerates `doc/edit-ops-reference.md` and the marked tool table in `doc/mcp-server.md` from the live op and MCP registries; `docRefGenerator.test.ts` fails when code and docs drift.

### Changed

- **Verification debt (1.1).** The open claims in `scripts/verification-gaps/registry.json` fell from 54 to 51 as three were closed, `test:webview` grew from 641 to 747 checks (including the keyboard-only workflow), and the "Pick seed" dead state was removed.
- **Stylesheet consolidation (1.8).** Panels share one `.ui-field` recipe; the duplicate `.meshing-field`, `.surface-field`, `.tb-field` and `.compose-field` rules are gone. `src/styleTokens.test.ts` pins the shared tokens, and the `npm run ui:drift` CI step now fails on token drift that is not explicitly allowed.
- **Keyboard-only acceptance test (1.9).** The webview harness now opens a file, selects a face, applies a fillet, undoes it and exports without a pointer, under every theme, asserting accessible names throughout.
- **Dependency updates.** `three-mesh-bvh` 0.9.18 → 0.10.0, `three-bvh-csg` 0.0.18 → 0.0.19, `@types/node` ^26.6.6 → ^26.6.11 and `vitest` ^5.1.0 → ^5.1.2; `@types/vscode` stays at ^1.144.0 to match `engines.vscode`. The lockfile moves `cross-spawn` (7.0.6 → 7.1.2), `minimatch` (11.0.4 → 11.0.10) and `@isaacs/nonrecursive-glob-match` (1.0.3 → 1.1.0), clearing the fixable Dependabot alerts.

### Fixed

- **"Fit around Part" Part picker.** It now defaults to the first Part when the list goes from empty to non-empty instead of staying blank.
- **Quadratic element validity count.** The Jacobian check now covers quadratic surface elements (triangles and quads) as well as tetrahedra, and a zero determinant counts as invalid, not only a negative one.

## [3.44.0] - 2026-11-27

### Added

- **Browser sketch rows and per-helper Origin visibility.** The unified Browser tree gives each unconsumed sketch/2D op its own row (face/edge count, guide geometry dimmed and labelled `(guide)`) with an eye that hides that sketch's faces and wires and a click that selects them, and splits the Origin group into Grid, X/Y/Z axis and XY/XZ/YZ plane eyes (the origin planes start hidden). The Document group gains the tessellation-quality row, carried by a new `tessellationQuality` field on `viewerDefaults`. The host posts the produced entity ids with `geometry` (`sketchEntities`, rebased like the rest of the tree), and a sketch row's hidden state is pruned when the op disappears. This closes the 2.38 Browser tree follow-ups; `test:webview` pins the rows, the guide dimming and the toggles.
- **Icon contact sheet validation.** `npm run icons:check` renders every toolbar, ribbon, glyph and operation icon at 14, 16 and 24 px on the dark, light and both high-contrast themes without LaTeX, and fails on an icon id with no icon, an icon that rasterises blank or below a lit-pixel threshold at 14 px on any theme, or two icons in a set that render identically. `npm run icons:sheet` regenerates `icons/icon-sheet.png` with the same checks. The check runs in CI; an icon touching the outer pixel ring at 24 px is a warning, not a failure.
- **Device-pixel-ratio acceptance in the webview harness.** `test:webview` repeats its off-centre picking, pinned-label and orientation-cube cases at DPR 1, 1.25, 1.5 and 2 (`WEBVIEW_DPR` narrows the run), so an unscaled CSS-pixel/buffer coordinate fails at 1.5 instead of passing only at 1. The ratio is printed in the run report.

### Changed

- **Dependency updates.** `manifold-3d` 3.5.4 → 3.5.5, `playwright` 1.65.0 → 1.65.1 and `@vscode/vsce` 4.1.0 → 4.1.1; `@types/vscode` stays at 1.144.0 to match `engines.vscode` (vsce refuses a newer types package). The `hono` (4.13.19), `@hono/node-server` (2.1.9) and `fast-xml-parser` (5.12.1) overrides move to their patched releases, clearing the fixable Dependabot alerts; the dev-only picomatch/vite chain has no patched release yet.
- **Contributor docs.** `CLAUDE.md` is now `AGENTS.md`, trimmed to invariants, traps and conventions; the per-feature design history remains in git (`git show eb454bc:CLAUDE.md`).

## [3.43.0] - 2026-11-15

### Added

- **Full meshio++ volume engine (`engine: "meshiopp"`).** A B-rep's exact faces (through `meshCadSurface`, no CAD kernel) or a mesh source's own skin go into `octreeMesh` and come out of `adaptVolume` as graded tetrahedra: `sizeMax` is the finest (target) size, `octreeMeshLevels` the coarsest interior size (`sizeMax × 2^levels`), and the meshcad sizing controls drive the surface stage. A failed face or any open/non-manifold/misoriented surface edge is refused by name before any volume work (a mesh-format skin is checked by exact-coordinate welding and edge incidence), so an open shell is never filled. Parts are not preserved; `elementOrder: 2`, a non-simplex shape, `periodic`, `sizeField` and `refinementRegions` are refused by name. `generate_mesh`/`export_mesh`/`transform_mesh` reach it with no new MCP tool (113 unchanged), refinement sweeps are allowed and `.geo_unrolled` is refused. Measured (`probe examples/meshiopp-engine.ts`): `block.stp` at size 2 / levels 2 gives 98 tets enclosing exactly 60, `cube.stl` 1 776 tets enclosing 1000. See `doc/gmsh-integration.md#meshiopp-engine`.
- **`adaptVolume` Mesh Op.** The new meshio++ 20.1 graded tetrahedral remesher is available as a `transform_mesh` / Mesh Ops step, with its size bounds, grading, Hausdorff bound, feature/corner angles, boundary handling and edit toggles.

### Changed

- **`@meshioplusplus/wasm` upgraded from 20.0.0 to 20.1.0.** The typings diff is exactly the new `adaptVolume`; 20.1.1 exists as a GitHub tag only, with no npm artifact. The octree-mesh engine is unchanged (a new optional `minSize` keeps its resolved sizing byte-identical), and the probe run reports no other API or format change.
- **Dependency updates.** `three-mesh-bvh` 0.9.17 → 0.9.18 and `playwright` 1.64.1 → 1.65.0. `@types/vscode` stays at 1.144.0 to match `engines.vscode`.

## [3.42.0] - 2026-11-12

### Added

- **Refinement regions.** `MeshOptions.refinementRegions` adds geometry-free box, sphere and cylinder size regions to the Gmsh background field (one `Ball`/`Box`/`Cylinder` field each, joined into the shared `Min`), set through `set_mesh_options` / `generate_mesh` or the new *Refinement regions* field in the FE Mesh panel. A region outside the model is reported and ignored; the octree, mesh-CAD and fTetWild engines and mesh sources refuse or warn by name; `estimate_mesh_budget` counts regions as local sizing. A sidecar without the field is unchanged. The achieved edge is about 1.4× the requested size (see `doc/gmsh-integration.md#refinement-regions`). Viewport drag handles are not built yet.
- **Scan and metrology tools (meshio++ 20.0.0).** Sixteen new MCP tools, all facts-only and read from a mesh-format source's triangle surface: `measure_mesh` (elements, dimensions and GD&T tolerances, datum alignment), `analyze_deviation` (signed deviation, histogram, excess/missing-material regions, exaggeration and colour output), `register_landmarks`, `find_symmetry_plane`, `auto_align_scan`, `mesh_sections`, `mesh_silhouette`, `fit_mesh_curves`, `clip_mesh`, `offset_mesh_surface` (offset / thicken / hollow), `flip_mesh_normals`, `remove_mesh_islands` (with a dry run), `constrain_primitives`, `write_step_elements`, `profile_to_solid` and `fit_cad_iterate` (with per-face scan support). Eleven of the operations are also Mesh Ops / `transform_mesh` steps (flipNormals, removeIslands, offsetSurface, thicken, hollow, clip, autoAlign, silhouette, thickness, colorize, exaggerate).
- **New options on existing tools.** `measure_mesh_thickness` takes `method` (`ray`, `sphere`, `cone`), `coneAngle`, `coneRays`, `twoSided`, `maxNormalDeviation` and reports `p2`/`p95`; `segment_mesh_surface` takes `usedPoints` and `criterion`; `register_meshes` takes `initial: "auto"`, `sourceRegion`, `targetRegion` and `adaptiveTrim` and reports `numRejected` and the candidate RMS values.
- **Undo and redo from the keyboard.** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y work in the viewport and panels (never inside a text field), and the host can send `undo` / `redo` messages; the webview answers with a `historyState` event (flags plus the label of the op each would affect). Undo still cannot cross the save point. The ownership decision is recorded in `doc/protocol.md`.
- **Keyboard shortcuts sheet.** `?` (or "Keyboard shortcuts" in the command search) lists every bound key, generated from the key table so it cannot drift.
- **DXF arcs.** Silhouette, technical-drawing and sheet DXF exports fit tessellated circular runs back to bulged `LWPOLYLINE` arcs and full `CIRCLE`s (0.5 % of the fitted radius by default), so a hole is no longer an N-gon in the receiving CAD; `export_svg_silhouette` / `export_technical_drawing` report `arcCount` / `circleCount`.
- **SVG `<use>`.** `Import SVG…` / `import_svg` resolve `<use>` (`href` and `xlink:href`, nested references, its own `transform` and `x`/`y`, a depth limit and a cycle check), so a symbol used six times imports six profiles.

### Changed

- **meshio++ upgraded to 20.0.0** (additive typings; the FULL artifact grows from 36 to 42 MB, the lean one from 18.1 to 18.9 MB).
- The progress sweep, the ribbon chevron's turn and camera drag damping honour `prefers-reduced-motion`.

## [3.41.0] - 2026-11-10

### Added

- **Browser.** A new first sidebar section is one tree over what the document already has — Document, Named Views, Origin (axes/grid and construction planes), Bodies, Sketches, Features (the edit history), Parts and Layers — with an eye per row and per group, Expand/Collapse All and a filter. It is a view over the existing models: it adds no sidecar and no state, and each row action calls the same function as the panel it mirrors (hide a body = the Components eye, restore a view = View ▾, feature eye = suppress). The section is off by default and is turned on from View ▾ ▸ Browser (its state is saved as the additive `browserOpen` view-state field) and only Bodies is open inside it. Not yet shown: tessellation quality, per-axis/plane visibility and individual sketch rows.
- **Zebra display mode.** A seventh Display mode draws reflection stripes to judge surface continuity (unbroken across a tangent fillet, broken across a sharp edge). It works on B-rep and mesh sources, composes with Part colours, and has a stripe-count slider and X/Y/Z direction selector in the ⋯ More menu; non-default settings persist as an additive `zebra` field of the `.view.json` sidecar. `render_snapshot`/`screenshot_shape` accept `displayMode: "zebra"` at the default settings. The stripes are computed from the tessellation's normals, so they are a sampled estimate, not a certification. In orthographic projection the stripes use the constant view direction rather than a per-fragment one, so a flat face is one uniform stripe state. A `test:webview` probe pins continuity: stripes run unbroken across the seam of two tangent faces and break across a sharp crease.
- **`check_tetrahedra` MCP tool** (meshio++ `checkTetrahedra`): inverted, degenerate and overlapping tetrahedra and the signed-volume extremes of a meshio++-readable mesh, facts only (`zeroVolumeFactor` optional).

### Changed

- **meshio++ upgraded to 19.0.0.** Upstream flips `modelTolerances` and `virtualFaces` to default **on** for `meshCadSurface`; `mesh_cad_surface` and the `meshcad` engine follow the new defaults (an explicit `false` still opts out; `block.stp` at size 1 stays 252 triangles). The `octreemesh` tet result now carries the 19.0 volume-fix counters as `octreeMesh.volumeFix` and the panel status line mentions repairs and overlaps.

## [3.40.0] - 2026-11-06

### Added

- **`cadPreview.ribbon` setting** (default on): whether the ribbon is visible when a viewer opens. Hiding or showing it in a document is saved in that model's `.view.json` (`ribbonHidden`, now also written as `false` when it overrides a turned-off setting) and wins over the setting.

## [3.39.0] - 2026-11-06
### Added

- **History folders.** A row's folder button files an edit in a named folder (the field starts with the folder of the row above, so one Enter extends it); consecutive rows with the same name show under one collapsible header with a count and **Ungroup**. Display only: replay, outcomes and ids never read it, and the tag is stored on the op itself (`folder`, omitted when unset, so existing `.edits.json` files are unchanged). `set_edit_op_state` takes `folder` and `toIndex` (a range), and `get_state` reports `folder` per op.
- **History drag reorder.** Drag an applied, unsaved row (or press Alt+↑/↓ on it) to move it; the new `move_edit_op` tool does the same headless (`{from, to}`, returns `order`). A move is refused, with the reason, when it touches the saved prefix, crosses an op a stored selector query names, or swaps two operations that both reshape the model (their positional `face-N`/`point-N`/solid ids would renumber under each other); rigid transforms move freely. Per-configuration suppression and folders follow the op.
- **Hide the ribbon.** A **Ribbon** button in the menu bar hides the whole command strip (and shows it again); the floating toolbar and measurement readout move up with it. Saved per document in `<model>.view.json` (`ribbonHidden`, written only when on).
- **Docked operation form.** A dock button in the Edits header moves the parameter form over the viewport (top right, clear of the orientation cube) and back, keeping typed values and the live preview. Saved per document in `<model>.view.json` (`formsDocked`, written only when on).

## [3.38.1] - 2026-11-06

### Changed

- **Dependency updates.** `three-mesh-bvh` 0.9.16 → 0.9.17; the dev-dependencies group to `@types/node` 26.6.6, `@types/vscode` 1.144.0, `@vscode/vsce` 4.1.0 and `vitest` 5.1.0.
- **VS Code 1.144 or newer is required.** `engines.vscode` rises from `^1.140.0` to `^1.144.0` to match `@types/vscode`; `doc/development.md` states the same floor.

### Fixed

- **The Report Issue… and Open Sample… host flows are verified.** Both `test:integration` cases ran green in CI on PR #171: Report Issue… (`reportIssueRequest` → untitled draft tab → Open on GitHub → prefilled URL) and Open Sample… (gallery quick-pick → folder chooser → copy → open the copy). Their verification-gap entries are closed (open gaps 56 → 54); the Get-started walkthrough's look and step completion on VS Code's Welcome page remains an F5-only check.

## [3.38.0] - 2026-11-05

### Added

- **Open Sample… and a Get-started walkthrough.** `CAD Preview: Open Sample…` (also a link in the empty Models view) copies one of three bundled models — `annulus.stp`, `cube.stl`, `bracket.csg`, 19.6 KB together, all repo-authored — into a folder you choose and opens the copy; it never opens the bundled original and never overwrites. A four-step walkthrough (open, edit and save, mesh, connect an agent) is contributed to the Welcome page. Samples ship from `dist/samples/` (index in `samples/index.json`); `compat:vsix` prints their size. The command-flow `test:integration` case is written but not yet seen green (registered gap).
- **`cadPreview.navigationPreset: touchpad`.** Left-drag orbits as before; a two-finger scroll (a plain wheel event) pans the pane under the pointer by `wheelPanOffset`, and a pinch (Ctrl-wheel) zooms. A physical mouse wheel sends the same plain events, so it pans too (stated in the setting). An OpenSCAD preset is declined: its mapping equals Default. `test:webview` pins pan (centroid moves, area stays), pinch zoom and Default's wheel zoom with scripted events; a real trackpad remains a registered verification gap.
- **Hovering an Edits history row tints the faces its op produced.** The same faces the `+N` chip pins, shown while the pointer is over the row and restored on leave (the real selection, or a pinned chip, comes back). B-rep sources only. Folders and drag reorder remain on the roadmap.
- **A configuration can suppress ops.** The Config Table gains a **Suppress ops** column (history row numbers) and `set_configuration` takes `suppress` / `unsuppress` (0-based indices): replay skips those ops under that configuration only — an M6 without the fillet an M8 keeps — while the stored ops, the user's own ● toggle and every other configuration are untouched. Applied at replay consumption in the host, the mesh rebuild and the headless readers (so `configuration` on the export and meshing tools, and `batch_export` per configuration, inherit it); deleting an op shifts the later indices; baked-prefix indices are refused; `save_model` / Save in place refuse while the active configuration suppresses an unsaved op. `mcp:smoke` pins 276 (suppressed) against 580 (kept).
- **Report an issue from the viewer.** **File ▸ Report Issue…**, a **Report…** link on every ⚠ history row (the draft is about that op) and a **Report issue…** button beside a kernel-crash or watchdog-timeout error. Webview message `reportIssueRequest`. The host-flow `test:integration` case is written but not yet seen green (registered in the verification-gap registry).
- **A collapsible header on every operation form.** The op name, an intent-tint dot and a chevron; collapsing hides the fields and cancels the preview, expanding restores the typed values and re-previews. The docked placement remains on the roadmap.
- **Mass Properties can mark the centre of mass in the view.** A **Show centre of mass in view** box under the result drops a ring at the computed centroid (B-rep and mesh sources; the area centroid for a non-watertight mesh selection). `test:webview` pins it by pixel diff on, off and after untick. Zebra stripes remain on the roadmap.

### Fixed

- **A rule-defined Part now keeps the faces an edit adds.** The geometric rebind pass ran after stored selectors were re-resolved, so it read the rule's new-state ids as pre-op ids and dropped them — a `plane` rule gained its new face and lost it again in the same replay. Rebind now runs first and the selectors re-resolve on its result, in the MCP handler and the interactive Edits path. A regression test pins the call order.

## [3.37.0] - 2026-11-05

### Added

- **`cadPreview.navigationPreset`: a Fusion-style mouse mapping.** `fusion` makes middle-drag pan and Shift+middle-drag orbit, leaving the left button free for selection; `default` keeps today's mapping. One table (`navigationPresets.ts`) drives every pane. The OpenSCAD preset (identical to Default) and a Touchpad preset (two-finger pan and pinch zoom) remain on the roadmap.
- **Look at face.** The right-click menu on a B-rep face turns the camera to view it head-on (the normal's sign follows the side the camera is already on); a curved face is refused by name.
- **An operation form's Apply button stays in view.** The Apply row of every Edits form is pinned to the bottom of the scrolling Edits area, so a long form (sweep, loft, wrap) no longer pushes it out of reach. The collapsible form header and the docked placement remain on the roadmap.
- **The orientation cube snaps to 26 views, and its axis arrows are clickable.** Edge strips and corner squares of the cube give the 12 edge and 8 corner view directions beside the 6 faces; clicking an axis arrow head looks along that axis. Pure `snapDirectionFromHit` in `orientationCube.ts`, covered by a 26-direction sweep. Look-at-selection and navigation presets remain on the roadmap.
- **Report Issue… and `diagnostics_report`.** A new command assembles a redacted issue draft for the first edit op that did not apply — the op and its parameters, the replay diagnostic, the extension, kernel-package, VS Code, Node and OS versions — and opens it in an editor tab for review; only an explicit click on **Open on GitHub** opens a prefilled `issues/new` URL. Absolute paths are reduced to basenames and no model bytes are attached. The MCP tool `diagnostics_report` returns the same text without opening anything. The File-menu entry and the ⚠ row button remain on the roadmap.
- **History rows can be suppressed and renamed (`set_edit_op_state`).** An op can carry `suppressed: true` — it stays in the list but replay skips it (B-rep, mesh and the operand-query fold alike), the outcome reads `suppressed` rather than a failure, and Parts rebind as for a removal — and a `label` shown instead of the generated description. The Edits panel gets a ● toggle and double-click rename; removing a row that later ops or Parts mention now asks for a confirming second click that names them. New MCP tool `set_edit_op_state`; `get_state` reports both fields. Folders, hover highlight and drag reorder remain on the roadmap.
- **Fit to CAD… asks how hard to try, and `fit_mesh_to_cad` takes `refineTolerance`.** The Mesh Health button used to fit with the kernel defaults only, which leave a rough or organic skin (a topology optimizer's output, a scan) almost entirely faceted: on a 22 236-triangle optimized hook 94.7 % of the area stayed facets. It now opens a quick pick — **kernel defaults** (first, so Enter changes nothing) or **refine the patches first** (`refineSegmentation` with tolerance 0.2 % of the diagonal), which on that hook left 41.9 % faceted (20 planes, 13 cylinders, 7 cones, 12 B-splines, a sphere and 3 tori) in about three minutes, with the solid up to ~0.4 % of the diagonal from the skin. The MCP tool gains `refineTolerance` (a fraction of the bounding-box diagonal in (0, 1], only with `refineSegmentation`) and its descriptions now say that refinement is the first thing to try on such skins and that `freeformMode` is slow (measured 8-12x the time with a larger skin deviation; with `refineSegmentation` it can exceed the kernel worker's five-minute watchdog on a few thousand triangles), so the freeform modes stay out of the pick. `segmentMethod: "primitive"`, `featureAngle` and `minPatchCells` were measured not to help on this skin.

- **meshio++ 18.3.0: `cadRead` on the `iga_sample` / `iga_refine` / `iga_evaluate` STEP/IGES reads.** A new optional `cadRead {deflection, angularDeflection, heal, sewTolerance}` sets how meshio++ reads a STEP/IGES source before the NURBS side channel is taken: the triangulation deflection (a length / radians; 0 or less is automatic), and `heal: true` (`ShapeFix_Shape`, then sewing) or a positive `sewTolerance` (sews without healing). When set, each response carries a `heal` report (`healed`, `fixed`, `sewTolerance`, `freeEdgesBefore/After`, `multipleEdges`, `degenerated`) — facts only. The argument is passed to meshio++ only when set, so a default call is byte-identical to 18.1, and it is ignored with a warning for `.cad.json`. Probe: `scripts/probe/examples/meshio-1830-cadread.ts` (`block.stp` heals with 0 free edges; `bull.stp` at deflection 5 / 1 rad reads 1 248 triangles against 3 180 by default); `mcp:smoke` pins the heal and sew reports.

### Changed

- **`@meshioplusplus/wasm` upgraded from 18.1.0 to 18.3.0** (18.2 was never published). The other 18.3 additions are not adopted because the WebAssembly artifacts cannot run them: `cutLevelSet` / `cutQuadrature` (CutCells is linked into neither artifact; `hasCutcells()` is false) and `remeshQuads` (needs an installed QuadriFlow / Instant Meshes process and always throws in WebAssembly). `tetrahedralize`'s `backend` change is documentation only.

## [3.36.1] - 2026-11-04

### Added

- **Five new documentation screenshots**, generated by `npm run docs:screenshots` from real host output: Mass Properties, B-rep Health and Primitives (reports from `computeMassProperties`, `checkBrepHealth` and `recognizePrimitives`, keyed to the panel click's request id), plus the Layers panel and the Configurations design table. Each is embedded in `doc/getting-started.md`.

### Changed

- **Every documentation screenshot and both README hero images regenerated** against the current UI.

## [3.36.0] - 2026-11-04

### Added

- **meshio++ 18.1.0: eleven Mesh Ops / `transform_mesh` operations and three tools.** The 13 new `Meshio` methods are all adopted. As operations (Mesh Ops panel and `transform_mesh`): `untangle` (tet/hex meshes), `prepareMetric`, `morph`, `convexHull` (the 3 × 4 × 5 block's tets give 8 vertices, area 94, volume 60), `delaunay2d`, `convertCoordinates` (cylindrical/spherical), `estimateNormals`, `reconstructSurface`, and `geodesicDistance` / `parameterize` / `laplacianEigenmodes`, which write their results as point data (`geodesic:distance`, `uv`, `laplacian:modes`) so the file opens with Colour by field. As tools: `analyze_surface_geometry` (geodesic distance, UV-atlas quality, Laplace-Beltrami eigenvalues — facts only), `mesh_adjacency` (node / clique / cell graph degree facts, optionally written as a METIS `.graph` or Scotch `.grf` file for a partitioner) and `register_meshes` (rigid ICP; a cube registered onto a copy shifted by 0.5 recovers the translation −0.5 and cuts the RMS from 0.354 to 7e-10). `validateMeshioOpSpec` refuses a `prepareMetric` with no `arrays`, a `morph` with no `array` and a `geodesicDistance` with no source up front; a step the kernel cannot run (an unknown array, a surface op on a volume mesh) is reported with `applied: false`. `tools/list` is now 93 tools. Probe: `scripts/probe/examples/meshio-1810-surface.ts`; `mcp:smoke` pins the analytic cases.

### Changed

- **`@meshioplusplus/wasm` upgraded from 18.0.0 to 18.1.0.** Purely additive in the typings; `npm test`, `npm run compat` (83/83) and `npm run mcp:smoke` were green on the bump alone.

## [3.35.0] - 2026-11-04

### Added

- **Two-tone op icons.** The icon pipeline gains one reserved accent: a TikZ `blue` fill becomes `var(--ui-icon-accent, currentColor)` (a `blue!N` tint keeps its tint as fill opacity; strokes never take it). `--ui-icon-accent` follows the VS Code button colour (then the focus colour) and is `currentColor` in the high-contrast themes, which stay monochrome. Seventeen Model-tab icons are redrawn filled with the accent on the part the command acts on: box, cylinder, sphere, extrude, revolve, fillet, chamfer, hole, shell, union, subtract, intersect, mirror, linear and circular pattern, move and rotate. The ribbon and the Edits panel pick them up; the list is in `icons/README.md`.
- **Parametric-curve profile: close into a face, and an Edits form.** `addParametricCurve` gains `close: true`: the kernel draws the curve, adds the straight segment from its last sample back to its first and builds the planar face that loop bounds through the `addSurfaceFromLines` path, so the result feeds `extrude`/`revolve` directly (3+ samples, not a `guide`; supersedes a polyline's `closed`; the sidecar still keeps the op and its expressions, never the expansion). A loop that touches or crosses its own closing segment (a full sine period) has zero net area and is skipped with a named diagnostic while the open curve stays drawn; `loopSelfIntersects` (pure) decides. The Edits panel gets an **f(s) Curve** button (Geometry 2D ▸ Curves, new generated icon) with `x(s)`/`y(s)`/`z(s)` expression inputs that suggest `s` and the variables, `s min`/`s max`/`Samples` (which accept expressions), Spline/Polyline, **Close into a face** and an Origin/Normal/Up sketch frame; the op is no longer agent-only (`AGENT_ONLY_OPS` is empty). `mcp:smoke` pins one lobe of `y = 0.1·sin(360 s)` on `s ∈ [0, 0.5]`: face area 0.1/π, 2 mm extrusion volume 0.2/π (within 5e-4), and the refused full period. Probe `occt-parametric-close.ts`.
- **Named materials in the Parts panel.** Each Part row gains a **Material…** picker over the same table headless `set_part` uses (`MATERIALS` in `materialDensity.ts`, now with a suggested colour per entry). Picking one stores the density only and offers the material's colour when the Part still has its automatically assigned palette colour; no material name is saved, and editing the density by hand clears the shown name. Webview-only; no protocol or sidecar change.
- **Configurations (design table).** A model can store named configurations: sparse variable-name to expression overrides plus an `activeConfiguration`, in `<model>.edits.json` (additive; a sidecar without them is unchanged byte for byte). The active one is overlaid onto the variables before resolve-on-read, so stored ops and their `exprs` never change. A collapsible **Configurations** grid under the Variables table has one row per configuration (plus Base) and one column per variable: a row's radio activates it, a cell edits its override, and a cell that cannot evaluate freezes at the last good value. MCP: new `set_configuration` tool (tool count 90), an optional `configuration` parameter on `export_brep`, `export_mesh`, `generate_mesh`, `export_tessellated_stl`, `estimate_mesh_budget`, `get_mass_properties`, `load_model`, `render_snapshot`, `screenshot_shape`, `export_technical_drawing` and `export_drawing_sheet` that evaluates a configuration without changing the stored one, `configurations` / `allConfigurations` on `batch_export` (one `<stem>-<config>.<ext>` per configuration, same writers), and `configurations` / `effectiveVariables` in `get_state`. The Batch Export command asks for "One file per configuration" only when a picked model has configurations. Feature suppression per configuration and configurations of Parts or mesh options stay out of scope.
- **Ribbon command strip.** A tabbed strip under the menu bar — **View · Model · Inspect · Mesh · Export** — of large icon-over-label buttons in labelled groups, so what the tool can do is visible without opening a panel. It is generated, not hand-listed: the Model tab is the op catalog's categories (every Edits-panel operation, so a new op button appears on the strip by itself) and the other tabs come from one small table of non-op actions (display modes, layouts, Measure and its tools, the analysis panels, FE mesh and Mesh Health, the export and drawing commands). A button opens the existing form, menu action or sidebar panel and adds no feature of its own; toggles mirror their target's live state (including changes made from the toolbar menus), and a B-rep-only operation dims on a mesh source. Buttons that do not fit move into a **More ▸** menu under their group headings (Escape closes it and returns focus), so every command stays reachable at any width. A **Compact** button hides labels and group titles. The tab and the compact choice are saved per document in `<model>.view.json` (`ribbonTab`, `ribbonCompact`; additive, omitted at their defaults, so an untouched document's sidecar is byte-identical). The Edits panel's GEOMETRY/EDIT tab rows and op button grids collapse behind a grid button in its header by default (`editsGridOpen`, same rules), keeping the parameter form and the history. The floating toolbar and the measurement readout moved down by the strip's fixed height. Existing icons only: where an action had none, the button uses a sidebar glyph or the panel's own icon. See [Getting Started](./doc/getting-started.md#the-ribbon).
- **Command search and single-key commands.** Ctrl+K (or `/` when focus is not in a text field) opens a fuzzy command search over every Edits-panel operation (labels plus their command-bar names), every toolbar and dropdown action, and every sidebar panel including the Advanced ones; each row shows its icon, group and shortcut. Choosing an operation opens its form, an action runs, a panel expands and scrolls into view. The new opt-in setting `cadPreview.singleKeyCommands` (off by default) turns on E Extrude, R Revolve, F Fillet, C Chamfer, H Hole, M Move, S Shell, P Linear Pattern and Q Measure mode, plus Shift+R to reopen the last command's form with its last values (it never applies); the keys never fire in a text field, with Ctrl/Cmd/Alt, or on the view snaps (`1`-`6`, `i`). Shortcuts are declared once beside the catalog entry and `opCatalog.test.ts` refuses duplicates and view-snap collisions. Webview-only. New `src/webview/commandSearch.ts` (pure matcher, ranking and key table) and `commandPalette.ts` (overlay); `viewerDefaults` carries `singleKeyCommands`.
- **Parameters table.** The Edits panel's Variables table gains a Unit selector (writes the bracket unit into a plain-number expression), a comment, a favourite star (pins the row in the view; evaluation order is unchanged), ▲/▼ reorder that refuses a move across a dependency, a Filter box, CSV/JSON import (every rejected row is named; a row is accepted whole or not at all) and export, and an "Apply each change as you leave its field" toggle with Apply/Revert. A **Model parameters** list shows every numeric field of each op, editable in place, and **→ var** promotes a field to a new variable. `ParamVariable` gains optional `comment`/`favourite` (additive; old sidecars round-trip byte-identically), `set_variables` accepts them (omitted keeps, empty/false clears) and `get_state` returns them.
- **Variable "Used by" list and expression autocomplete.** A variable that is referenced shows a `▸ N` toggle that lists the op rows (with the referencing field paths) and the other variables using it; clicking an op row selects that history row without moving the timeline, and N equals the count in the delete button's tooltip (which now also counts referencing variables). Every numeric op field and variable expression suggests variable names (a variable's expression only sees those defined above it) and the expression functions: arrow keys move, Enter or Tab accept, Escape dismisses without touching the text. Webview-only; pure logic in `variableUsage.ts` and `expressionCompletion.ts`.

### Changed

- **Three.js 0.186.1 → 0.187.0.** `@types/three` follows to 0.187.0. The r187 migration notes were reviewed: no API removed in this release is used here, and the `setViewport`/`setScissor` pixel-ratio change only affects a bound render target, which the viewer does not use. Validated with `npm ci`, the unit and webview suites, `npm run compat` (83/83), `npm run mcp:smoke`, and VSIX packaging + `compat:vsix`.
- **Dependency security refresh.** The `qs` override moves to 6.17.1 and `@vscode/vsce`'s `minimatch` is forced to 11, closing the remaining Dependabot alerts with no runtime API change.

## [3.34.0] - 2026-11-02

### Added

- **meshio++ 18's three surface analyses, as `find_mesh_intersections`, `measure_mesh_thickness` and `select_mesh_region`.** One `analyzeSurfaceMesh` kernel function (mesh-format sources only — pending mesh edits are baked, and a B-rep source answers `supported:false` with the "export it to STL first" reason) behind three facts-only tools. `find_mesh_intersections` runs exact triangle-triangle tests on a surface against itself or `otherPath` and reports `numPairs`, `numTrianglePairs`, `numCoplanar`, `numSegments`, `clean`, `truncated`, the capped triangle-pair list and the intersection segments; `maxPairs` (default 5000) caps the list, never the counts. `measure_mesh_thickness` casts a ray from each triangle's centroid along its normal (`direction` `auto`/`inward`/`outward`, `maxDistance`, `threshold`, optional `otherPath`) and reports `numHit`/`numMissed`/`numBelow`, `min`/`max`/`mean` and the least-distance triangle and point; with nothing hit the three statistics are `null`, never a misleading 0. `select_mesh_region` selects triangles (`kind: "cell"`, default) or vertices (`"point"`) by `box`, `plane` (inside is `(p - point)·normal ≥ 0`), `sphere`, the k-th node-connected `component` or a patch grown from a `seed` across edges no sharper than `featureAngle`, and returns the true counts plus capped `entries` in the surface's own order — the `mesh-triangle-N`/`mesh-vertex-N` ids headless tools use; it is read-only and refuses a call with no criterion. `mcp:smoke` pins the 10 mm cube: 10 mm thick on all 12 triangles (an outward ray hits nothing and reads `null`), clean against itself, 18 triangle pairs / 6 segments against a copy shifted by (5,5,5) with `maxPairs: 2` truncating the list and not the count, the 2 top triangles on the plane z ≥ 5 and 4 vertices in a bottom box; `tools/list` is now 89 tools.
- **Five more `transform_mesh` / Mesh Ops operations from meshio++ 18.0.0.** `tetToPoly` turns a tet mesh into its polyhedral median dual (one polyhedron per vertex; the result must be written to `.vtu`/ensight/cgns/med/openfoam — MDPA and the other writers refuse polyhedra by name), `polyToTet` goes back, `optimizeVolume` raises the worst dihedral angle of a tet mesh (`iterations`, `objective` `worst`/`energy`, `maxRingSize`; boundary blocks are dropped so their nodes do not dangle, and the step detail reports min dihedral before/after), `adapt` is MMG remeshing to a constant `hsiz` within `hausd` (source units) and `discretizeLevelset` inserts the `isovalue` interface of a point-data array `levelSet`. The Mesh Ops panel gains the five operations and their fields (**Objective**, **Target size**, **Hausdorff**, **Level set**, **Isovalue**), and the CAD source is never modified. On a 12-tet block `adapt` gives 113 / 742 / 5 542 tets at `hsiz` 2 / 1 / 0.5 and a sphere level set 12 093 tets; the same block's dual is 480 polyhedra + 120 polygons in VTU, and the probe finds MDPA refuses it. Probes `meshio-1800.ts` and `meshio-1800-verify.ts`.

### Changed

- **Adopted `@meshioplusplus/wasm` 18.0.0 (pinned; was 17.23.0).** The tarball diff against 17.23.0 is purely additive in the typings, the format count is unchanged (80 read / 75 written), and the FULL WASM now statically links MMG 5.8 (LGPL-3.0-or-later) and Netgen (LGPL-2.1-only) — both GPL-3.0-or-later compatible and recorded in README Licensing; ELAS (GPL-3.0) is excluded upstream, so `move` always throws. Probed and **not adopted**: `tetrahedralize` with Netgen keeps the boundary (Hausdorff 0) but ignores `maxSize`/`maxVolume`/`grading` and aborts the WASM module on `bull.stp`, so fTetWild and the octree engines stay; `meshDomain` runs but needs a 2-D boundary-line mesh no workflow here produces; `metricFromHessian` needs a 9-component Hessian per point that nothing here produces. The triage is recorded in `doc/roadmap.md`.

## [3.33.0] - 2026-11-01

### Added

- **Rule-defined Part membership, from the Parts panel or an agent.** A Part's scene `selector` can now use `plane`, `box` (inside / intersects, `null` = unbounded) and `surfaceType` + `radius` leaves. It is re-evaluated after every edit instead of rebound — a face the rule newly matches now survives the geometric rebind pass that follows — reports "N faces added, M lost" when its result changes, and the handoff manifest records the rule beside the resolved ids. Available through `set_part` / `resolve_selector`, and from the Parts panel: hover a part's row, choose **Rule…**, then **On the selected plane** (every face on that plane, either orientation), **Inside the selection's box** (every face whose bounding box lies inside the union box of the selection) or **Same surface type and radius** (every cylinder, sphere, cone or torus of that radius). The row shows the rule and **Clear rule** returns the Part to a plain list; a selection no single rule describes is refused with the reason on the status line. B-rep sources only; edge/vertex rules and mesh sources are not supported.
- **`addParametricCurve`: a curve given as functions of a parameter.** `x`/`y`/`z` are expressions in `s` and the document variables (trig in degrees, as everywhere), sampled over `sMin`…`sMax` (`samples`, 2–2000). The op is kept as written and re-evaluated on read into cached `points`, then drawn through the verified `addSpline` path or, with `as: "polyline"`, an `addPolyline` that may be `closed`; `plane: {origin, normal, up}` places the sketch on any frame (`origin + x·u + y·v + z·n`), otherwise the world axes are used. Changing a variable re-evaluates the curve on the next replay, a failing expression is warned about and the curve skipped, and a degenerate sample run is refused. Closing the curve into a face for `extrude`/`revolve` uses the ordinary `addLine`/`addPolyline` + `addSurfaceFromLines` ops; there is no panel form yet. `mcp:smoke` pins the area (0.5 + A/6) and its re-evaluation when A changes.
- **The hover tint says what a click would do.** Under a pick mode the hovered entity is tinted in the accent colour when a click would add it to the selection and in the fail hue when it would remove it, then restored exactly. The tint never touches the entity's stored colour and is dropped before a selection repaint, so a stale restore cannot undo a selection change.
- **Producer-agnostic `"spacemouse"` contract.** The `"spacemouse"` host→webview message is now a documented, producer-agnostic contract (axes, dead-zone, buttons) and its payload is sanitised: a malformed message from a foreign producer is dropped instead of throwing in the handler.
- **Step through the entities under the cursor.** When a view ray crosses several faces/edges/solids the status line shows `k of n under the cursor`; **↑/↓** (or **+/−**) step front to back and the next click picks the stepped entity.
- **Bracketed units and dimension checks in parametric expressions.** `2[in]`, `10[mm]`, `1.5[ft]`, `5[deg]`, `0.5[rad]` (`mm cm m in ft`, `deg rad`) convert to the pipeline's millimetres / degrees, so a value pasted from an inch drawing no longer reads as millimetres. Plain numbers keep their meaning and stored sidecars are unchanged; an unknown unit is a specific error. Each variable in `get_state` now carries a deduced `unit`, and `apply_edit_ops`, `set_variables` and the Edits panel report advisory `dimensionIssues` when an op field is driven by the wrong dimension (`5[deg]` on a length, or an expression mixing length and angle) — the value is still applied as written, so a mismatch never blocks a load.

### Fixed

- A `.mesh.json` written before `conformal` existed no longer silently meshes conformally when reopened. A key absent from an existing sidecar's `options` now takes its legacy value (`LEGACY_MESH_DEFAULTS`: `conformal` → `false`, the behaviour the file was written under) and the Meshing panel status line and MCP `generate_mesh` `warnings` say so. New sidecars keep today's defaults, and re-saving writes the field so the note disappears. A drift-guard test fails when a `MeshOptions` field is added without a legacy decision.

## [3.32.0] - 2026-10-30

### Added

- **`project_to_cad`: snap a surface mesh onto exact CAD faces** (meshio++ 17.23 `projectToCad`). `path` is the surface mesh — it must carry the `cad:face` cell data (and `cad:edge` lines for edge snapping) that `mesh_cad_surface` writes, so `.msh`/`.vtk`/`.vtu`; `cadPath` is the STEP/IGES/`.cad.json` supplying the NURBS faces. Writes a **new** mesh at `outputPath`; connectivity and cell data are unchanged. Facts only: `numProjected`, `numOnEdges`/`numOnCurves`/`numCorners`, `numAmbiguous`, `numTooFar` (beyond `maxDistance`, left in place), `numFailed`, `numOutsideTrim` (+ capped `outsideTrim` ids) and `maxMove`. `block.stp`'s own `mesh_cad_surface` skin projects 128 points (44 on edges, 8 corners) with ~1e-16 movement; against a different model with a small `maxDistance` the points stay put. A mesh-parser/STL input returns `supported:false`. Probes `meshio-prism-project.ts` and `meshio-1723.ts`.
- **`grow_prism_layers`: wedge layers over a closed triangle surface** (meshio++ 17.23 3-D `boundaryLayer`; *not* the Gmsh 2-D `Part.meshBoundaryLayer` field). `path` is a CAD source (STEP/IGES/`.cad.json`, meshed first at the required `targetSize`) or a closed triangle mesh (stl/obj/ply/meshio surface); it writes a **new** `.vtu`/`.vtk`/`.msh` of the wedges plus the base skin and outer cap — the interior is **not** meshed. `firstHeight` (required), `numLayers` (3), `growth` (1.2), `reverse` (inward on a closed skin), `collapse`, `collisionFraction`, `smoothIterations`, `maxShrink`, `normalSmoothIterations` and `frontCheck`. Facts only: `numWedges` (+ pyramids/tetrahedra where a point could not grow), `numShrunk`, `numCollapsed`, `numFewerLayers`, `numFrontCrossings`, `minScaledJacobian`, `minThickness`/`maxThickness` against `plannedThickness`, `capClosed` and the upstream warnings verbatim. `block.stp` at `targetSize` 1, `firstHeight` 0.05, 3 layers: 756 wedges over 252 triangles, thickness 0.182. The same layers feed an FE mesh through `options.prismLayers` with `engine: "meshcad"` (below). Probes `meshio-prism-project.ts` and `meshio-1723.ts`.
- **`check_mesh_conformity`: is this mesh node-for-node conforming?** (meshio++ 17.23 `checkConformity`.) Reads a meshio++-readable mesh file (the raw file; pending edits are not baked) and reports facts only: `dimension` (3 volume, 2 surface), `numHangingNodes`, `numTJunctions` (2-D), `numPartialOverlaps`, `numUnweldedFacets`, `numNonManifoldFacets`, `conforming` (none of the four defects) and the `interfaceMode` (`conforming`/`weld`/`proximity`) that suits the mesh; `tolerance` is a fraction of the examined facets' bounding-box diagonal (default 1e-9). A Gmsh or `octreemesh` tet mesh is conforming; the octree engine's `hanging` transition is non-conforming by design. A B-rep, mesh-parser or OpenFOAM source returns `supported:false`.
- **Advanced ▸ Surface Tools panel: the interactive `project_to_cad` and `grow_prism_layers`.** STEP/IGES sources only (the panel hides itself otherwise). `tool: "projectToCad"` opens a file dialog for the surface mesh to snap (`.msh`/`.vtk`/`.vtu` carrying `cad:face`) and a save dialog, then snaps the mesh onto the open document's exact faces (`maxDistance`, 0 = no limit); `tool: "prismLayers"` opens a save dialog, meshes the document's exact surface at `targetSize` and grows the wedge layers (`firstHeight`, `numLayers`, `growth`, `reverse`). Both answers travel as `surfaceToolRequest` / `surfaceToolResult` / `surfaceToolError` over the webview protocol; they run in the kernel worker, read the files as saved (pending edits are **not** baked — the panel says so), never write the CAD source or the picked mesh, ignore a reply whose `requestId` is not the latest, and clear their message instead of showing an error when a dialog is dismissed.
- **`MeshOptions.prismLayers`: wedge layers over the meshcad engine's surface.** The FE Mesh panel's **Prism layers** group (enabled for engine *Mesh-CAD*) grows meshio++ 17.23's 3-D `boundaryLayer` wedges over the surface the engine just meshed (`firstHeight`, `numLayers`, `growth`, `reverse`, `collapse`), so the layer **shell** goes through the same Gmsh merge seam as every other engine — quality, boundary display, `.msh`, MDPA (`Element3D6N`) and the handoff manifest all work unchanged. The interior is not meshed (base skin and outer cap dropped from the merge; boundary faces derive from the cells). Because it is a volume mesh, `validateMeshOptions` normalises `dimension` to 3 whenever `prismLayers` is set under `meshcad`; without prism layers the engine stays 2-D-only. Under any other engine, or a mesh-format source, `prismLayers` is ignored with a warning; `elementOrder: 2` is refused by name (layers grow over linear triangles). Verified live on 17.23.0: `block.stp` at size 1, `firstHeight` 0.05, 3 layers at growth 1.2 gives 756 wedges over the 252-triangle skin, thickness exactly 0.182 = 0.05·(1.2³−1)/0.2, least scaled Jacobian 0.27, every wedge positively oriented in Gmsh's prism node order; `reverse` grows inward — on the curved `bull.stp` the least scaled Jacobian is 0.016 with 113 shrunk points and one point that cannot grow (pyramids/tetrahedra fill its cell). Quality is reported, not promised: the panel status line and `MeshResult.meshcad.prismLayers` carry the wedge count, achieved against planned thickness, shrunk / collapsed / fewer-layer points, front crossings and the least scaled Jacobian, and a shortfall or a non-positive Jacobian becomes a warning.

### Changed

- **Adopted `@meshioplusplus/wasm` 17.23.0 (pinned; was 17.21.0).** `mesh_cad_surface` gains quad recombination — `quads` (`dominant`|`all`, quad9 at order 2, `.obj/.ply/.vtk/.vtu/.msh` only, counted in `numQuads`; `.stl` refused) and `quadPairs` (`matching`|`greedy`) — and `untangle` (order 2/3 fold repair), and `reparamConditionNumber` is now also accepted at orders 2/3. The `octreemesh` engine gains `octreeMeshHexGrading: "graded"` (hexahedral output only; absent = `"uniform"` and omitted from the sidecar): the octree's own grading survives the dual transition schemes instead of one grid at the skin's size — `block.stp` at max size 2 / levels 2 meshes 856 hexahedra uniform, 601 graded; on `bull.stp` at the automatic size 71 873 vs 53 208. Both still report meshio++'s non-positive-Jacobian and unrecovered-chain warnings. The meshcad *engine* stays triangle-only and takes none of the quad options. Probes `meshio-1723.ts`, plus the `project_to_cad` / `grow_prism_layers` / `check_mesh_conformity` tools of 17.23 (above).

## [3.31.0] - 2026-10-27

### Added

- **Partitioned Kratos MDPA export: one file per MPI rank, split by KaHIP.** `MeshOptions.mdpaRanks` (2–64; FE Mesh panel ▸ Advanced **MDPA ranks**, or `options.mdpaRanks` on `export_mesh`) splits the domain cells over that many ranks and writes `<stem>_<rank>.mdpa` plus a `<stem>.partition.json` manifest; `mdpaPartitionMethod` picks `auto` (KaHIP, falling back to the space-filling curve), `kahip` or `sfc`. Node and cell ids are those of the whole mesh in every file, each Part is restricted to its rank, and an `InterfaceNodes` SubModelPart lists the nodes a rank shares with another. Only the domain cells are partitioned (KaHIP given the whole `Mesh.SaveAll` mesh comes back 1.8× unbalanced). On `bull.stp` at 4 ranks KaHIP leaves 108 interface nodes at balance 1.018 against the space-filling curve's 297 at 1.000; every rank file was checked against the single-file export of the same mesh. A hanging-node octree and more ranks than cells are refused by name; existing sibling files are confirmed before the panel replaces them. It is **not** Kratos' native `CommunicatorData` layout and no Kratos reader has been run against it — the export warns, and the gap is registered.

- **All-hexahedra octree with multi-point constraints (MPCs) in Kratos MDPA.** `octreeTransition: "hanging"` on `engine: "octree"` keeps the graded octree all hexahedra and leaves the hanging nodes in place; each is tied to its parent corners (an edge midpoint to its two ends, a face centre to the four corners) by a `LinearMasterSlaveConstraint`. meshio++ reports only how many nodes hang, so the parents are recovered from the leaf grid (`src/hangingConstraints.ts`, the algorithm VSCode-MDPA-Preview's *Tie hanging nodes* uses): `block.stp` at level 4 is 1450 hexahedra with 378 hanging nodes (252 edge, 126 face), equal to the kernel's count and exact to 9e-16 on a linear-field patch test. The MDPA export writes one `Begin Constraints` block per tied variable and master count plus a `HangingNodes` SubModelPart (`mpcVariables`, default `DISPLACEMENT_X/Y/Z`); it never snaps, because a snapped hanging node leaves its parent edge. Every other export format (`.msh`, VTK, the meshio++-bridged ones) warns that the constraints are lost, in the panel and in `export_mesh`'s `warnings`, and the handoff manifest records it. The FE Mesh panel has an *Octree transition* select, an *MPC variables* field and an amber **links** button that draws the slave→master segments; the coarse/fine interface faces are removed from the displayed boundary (they never match each other's corner key). Probes: `meshio-octree-hanging.ts`, `octree-hanging-engine.ts`. The Kratos-side reading is VSCode-MDPA-Preview's and Kratos'.
- **A Kratos `.mdpa` with a `Begin Constraints` block now opens.** meshio++ refuses such a deck ("needs an MdpaInfo to be kept"), so the blocks are stripped from the bytes it reads and parsed back from the original text (`src/mdpaConstraints.ts`): the slave→master links are drawn, the status line counts them, `load_model` reports them as facts, and a hanging-node interface is taken out of the displayed surface. Rows that do not fit the layout are counted and named. Fixture: `examples/MDPA/hanging-two-level.mdpa`.

- **`engine: "meshcad"`: a kernel-free B-rep surface mesher, from meshio++'s `meshCadSurface`.** A fifth engine beside Gmsh, fTetWild and the two octrees, and the first that meshes a surface: with `dimension: 2` on a B-rep source it triangulates the exact faces (edges sampled once and shared, so the surface is watertight whenever the B-rep is) without OpenCASCADE or Gmsh geometry. Sized by `sizeMax` (unset = bbox diagonal / 20) and refined by `meshcadMinAngle`, `meshcadSmoothIterations`, `meshcadCurvatureDeviation`, `meshcadCellsAcrossGaps` and `meshcadGrading`; `elementOrder: 2` writes curved `triangle6`. `block.stp` at size 1 is 252 closed triangles of total area exactly 94; `meshcadMinAngle: 25` lifts the minimum angle from 23.8° to 26.6°. Quality is reported, not promised (on `bull.stp` the same bound stops after 16 rounds with 6 faces below it, and says so). Parts and physical groups are not preserved; `periodic`, `sizeField` and non-simplex shapes are refused by name; a mesh-format source or `dimension !== 2` falls back to Gmsh with a warning. Panel select + five fields, `generate_mesh`/`export_mesh`/handoff-manifest facts (`meshcad`), refinement sweeps supported. Pure `surfaceToMsh41` writes the ASCII MSH 4.1 (meshio++'s own `gmsh` writer is binary and unreadable by Gmsh's 32-bit WASM); probes `meshio-meshcad-1721.ts` and `meshcad-engine.ts`.
- **`mesh_cad_surface` gains the meshio++ 17.14–17.20 quality controls.** `minAngle`, `smoothIterations`/`smoothMethod`, `order` 1–3 (`triangle6`/`triangle10`, `.msh`/`.vtk`/`.vtu` only), `grading`, `curvatureDeviation`, `cellsAcrossGaps`, `poleRings`, `faceSizes`/`edgeSizes`, `metric`, `virtualEdges`, `virtualFaces`, `modelTolerances`, `reparamConditionNumber` and `lopCorners`, with the new report facts (`numRefinementPoints`, `numFacesBelowBound`, `numSmoothed`, `numCurvedStraightened`, `angleHistogram`, per-face `belowBound`/`boundDeg`, the capped virtual-edge / merged-face / tolerance / lopped-corner lists). A default call forwards exactly what it did on 17.13.

### Changed

- **Adopted `@meshioplusplus/wasm` 17.21.0 (pinned; was 17.13.0).** The API surface and the format list are identical apart from `meshCadSurface`'s options and report (every other export and `availableFormats()` verified equal); the FULL WASM grew 30.4 → 30.8 MB. Not adopted: `meshCadSurface`'s `background` size-field mesh (no clean file route yet).

## [3.30.0] - 2026-10-26

### Added

- **`splitFace.projectDir`: split a face along a curve that does not lie on it (roadmap project-a-curve probe).** An optional non-zero direction parallel-projects the splitting edge(s) onto the face (`BRepProj_Projection_1(wire, face, dir)`) before `BRepFeat_SplitShape`; the projection is trimmed to the face. Probe: a line over a sphere r = 10 lands within 2e-15 of the surface, a circle over a cylinder r = 5 within 6e-8 (a line crossing a cylinder yields several pieces — all are used), and a floating segment over a box top splits it 6 → 7 faces at unchanged volume/area. `mcp:smoke` pins the block.stp case with an unprojected control. A standalone `projectCurve` op was not added — the projection only matters as the splitting tool. Probes `occt-project-curve.ts`, `occt-project-curve-enum.ts`.
- **Fill Surface (`addSurfaceFilling`).** Build from selection ▸ Fill Surface fills a closed loop of 3+ picked edges with a smooth, generally non-planar face (`BRepOffsetAPI_MakeFilling`; an approximation — a quarter-cylinder boundary fills to within 0.7 % of its radius).
- **Round Corner panel button.** Build from selection ▸ Round Corner takes the two selected sketch segments and a Radius (or a Distance/Distance 2 bevel) and appends a `filletProfile` op.
- **`filletProfile` op: round or bevel a sketch corner.** Names the two adjacent straight segments of an `addPolyline` and a `radius` (arc) or a `chamfer` (with optional `chamfer2` for an asymmetric bevel); the segments are trimmed and the new edge is inserted into the same wire, so a following `extrude` gets the analytic area (10 × 6 rectangle: −(1 − π/4) for a unit fillet, −0.5 for a unit chamfer, −1 for a 2/1 chamfer, pinned in `mcp:smoke`). Sizes that don't fit the adjacent segments, non-adjacent edges, and edges that are not in a free sketch wire are skipped with a named diagnostic. Authored through the MCP tools and scripts — there is no panel button yet (it needs a generated TikZ icon). Probes `occt-profile-fillet.ts` and `occt-profile-fillet-replace.ts`.
- **Open profiles extrude and revolve into surfaces.** `extrude`/`revolve` accept an open `profileEdges` wire without `thin` and append a sheet — one face per segment, no caps, no volume (`MakePrism_1`/`MakeRevol_1` on the wire give a `TopAbs_SHELL`; area is exactly Σ length × extrude / Pappus). `sweep`, `loft` and `upToFace` still refuse an open profile by name. Bucket role is the generic `produced`/`side`; no new entity id kind. Probe `scripts/probe/examples/occt-open-profile-surface.ts`.
- **`check_brep_health` / B-rep Health panel: free boundaries and signed volume.** The open-boundary edges are now chained into wires (`ShapeAnalysis_FreeBounds`; `freeBoundaries` with `closed`, `edgeCount`, `length`, plus `freeBoundaryCount`) — `piston.stp`'s 48 open edges are 14 closed wires — and each solid carries a `signedVolume`, negative for a reversed solid that passes the topology checks (`block.stp` 60 / reversed −60). The summary line mentions both. `BRepExtrema_SelfIntersection` was probed and is unbound (`BRepExtrema_ElementFilter`), so no self-intersection fact ships; recorded under Kernel-blocked. Probe `scripts/probe/examples/occt-brep-health-facts.ts`.
- **Keyboard view snaps and the shared-vocabulary renames (VSCode-MDPA-Preview parity).** `1`–`6` snap to front / back / right / left / top / bottom and `i` to isometric (ignored while typing in a text field, and with Ctrl/Cmd/Alt held; `src/viewShortcuts.ts` over the named-view vocabulary). The view-controls **Clip** group is now labelled **Cut Plane** and the orientation cube's **BACK** face **REAR** — labels and titles only; the `clip` view-state key, protocol messages and the `back` named view are unchanged, so existing sidecars and agents are unaffected. `npm run ui:drift` (informational CI step) diffs the `--ui-*` tokens and icon ids against VSCode-MDPA-Preview.
- **`engine: "octreemesh"`: conforming graded tetrahedra or all-hexahedra, from meshio++ 17.13's `octreeMesh`.** A fourth volume engine beside Gmsh, fTetWild and the hex-dominant octree. It fits graded tets to the tessellated skin of any 3D source (a B-rep tessellated on host OCCT, or a mesh as-is) with stuffing, feature-edge and corner recovery and fit/untangle/optimise passes — or builds an all-hex mesh by the octree dual. New `MeshOptions.octreeMeshOutput` (`"tet"` default | `"hex"`), `octreeMeshMaxSize` (mm; 0 = bbox diagonal / 8) and `octreeMeshLevels` (1–4, default 2). `generate_mesh` reports `octreeMesh {output, maxSize, minSize, numLeaves, numTetrahedra, numHexahedra, numInverted, minDihedral, maxDihedral, minScaledJacobian, hausdorffToSkin, numFeatureChains, numFeatureChainsMissed, numWarpRefused, warnings}` and copies meshio++'s own warnings; the FE Mesh panel gets "Octree-mesh (graded tets / hex)" with output, max-size and levels fields and a quality readout; the handoff manifest records the facts. `block.stp` at max size 2 meshes to 6 512 tets (856 hex) enclosing exactly 60, `cube.stl` to 44 832 tets enclosing exactly 1000, every cell positively oriented in Gmsh's node order; MDPA export writes `Element3D4N`/`Element3D8N`. The output is a quality *fact*, not a promise: at the automatic size on `bull.stp` the minimum dihedral is 2.4° with 12 of 31 feature chains unrecovered. The castellated output (hanging nodes) is deliberately not offered; Parts are not preserved; `elementOrder: 2`, a non-simplex `elementShape`, `periodic` and `sizeField` are refused by name; refinement sweeps and `.geo_unrolled` refuse the engine. Probes `scripts/probe/examples/meshio-octreemesh.ts` and `octreemesh-engine.ts`. See `doc/gmsh-integration.md#octreemesh-engine`.
- **`mesh_cad_surface` MCP tool: a watertight surface mesh of a B-rep with no CAD kernel** (meshio++ `meshCadSurface`). STEP/IGES (full artifact) or `.cad.json` in, a NEW `.stl/.obj/.ply/.vtk/.vtu/.msh` out; every B-rep edge is sampled once and shared by its faces, so neighbouring faces meet node-for-node. `block.stp` at 0.5 closes with 0 open edges and encloses exactly 60; `bull.stp`'s 36 faces mesh in ~100 ms. Triangles carry `cad:face`, an optional line block carries `cad:edge`. Facts only: closure counts (open / non-manifold / misoriented edges), edge and angle extremes, and `{status, reason}` per face that did not mesh (never meshed wrong; `strict` throws). Mesh-format sources return `supported: false`.
- **`segment_mesh_surface` gains `method: "primitive"` and `refine`; `fit_mesh_to_cad` gains `backend`, `mergeFaces`, `refineSegmentation`, `freeformMode`, `faceDeviation` and `segmentMethod`.** `method: "primitive"` ends a patch where the surface its facets lie on changes (a tessellated `bull.stp`: 11 patches by angle, 29 by primitive); `refine` runs `refinePatches` and adds a `refinement` block. `refineSegmentation` on `bull.stp`: explained area 52 % → 97 %, volume ratio 0.955 → 1.0004, max deviation 1.75 → 0.144, faceted faces 4770 → 3778, for ~1.2x the time. `backend: "native"` builds the solid without OpenCASCADE and says so (`volume`/`volumeRatio` `null`, `brepChecked: false`). The report gains `backend`, `brepChecked`, `closed`, `refined`/`refinementKept`, the explained-area shares, `facetAreaFraction` and (with `faceDeviation`) `faceHausdorffMax`/`faceHausdorffRms`. Probe `scripts/probe/examples/meshio-fitcad-1713.ts`.

### Changed

- **Adopted `@meshioplusplus/wasm` 17.13.0 (pinned; was 17.8.0).** The loader is byte-identical apart from doc comments; the FULL WASM grew 27.4 → 30.4 MB (+11 %) and now links KaHIP. `npm test`, `mcp:smoke` and the packaged-VSIX check run against the new lockfile.
- **KaHIP partitioning is unblocked (roadmap 4.9), not yet shipped.** `hasKahip()` is true in the full artifact. On `bull.stp`'s tetrahedra it beats SFC on both axes (balance 1.011 / 1.025 / 1.018 and 34 / 109 / 167 interface nodes against SFC's 1.005 / 1.062 / 1.144 and 51 / 257 / 345 for 2 / 4 / 8 parts, reproducible for a fixed seed) — but handed the whole `Mesh.SaveAll` mesh it is 1.77+ unbalanced with empty parts, so a partitioner must pass the volume block alone. Recorded in the roadmap with the numbers.

## [3.29.0] - 2026-10-23

### Added

- **Plain numeric edit-op fields accept a decimal comma.** `0,5` reads as `0.5`; a comma is never a thousands separator, so `1,234` is `1.234`. Inside an expression a comma still separates function arguments (`max(1, 5)` is untouched), and a bare comma in an expression (`1,5+2`) is refused with a message naming the rule. The rule lives in the pure `normalizeDecimalComma` helper (`src/localeNumber.ts`) and is applied only by the Edits panel's `parseNumeric`, so persisted op JSON and machine-readable keys stay locale-independent.
- **FBX (`.fbx`) opens as a display-only, import-only mesh format** through three's `FBXLoader` (ASCII or binary, version 7000+): geometry, diffuse colours (a Part colour still wins) and the file's `UnitScaleFactor`, which is applied to millimetres once and seeds the Units dropdown; a Z-up file stays Z-up. Lights, cameras, textures and animation are ignored. Like VRML it exports to STL/OBJ/PLY/glTF/3MF and is refused by name by the host-side tools.
- **VRML (`.wrl`) opens as a display-only, import-only mesh format** through three's `VRMLLoader`: geometry, `DEF`/`USE` and `Transform` nodes, and `diffuseColor`s (a Part colour still wins). VRML declares no unit, so geometry is shown as authored. Like USD it exports to STL/OBJ/PLY/glTF/3MF and is refused by name by the host-side tools.
- **USD (`.usd`, `.usda`, `.usdc`, `.usdz`) opens as a display-only, import-only mesh format** through three's `USDLoader` (ASCII, binary crate and zipped packages): geometry, flat colours (a Part colour still wins) and the stage's `metersPerUnit`, which is applied to millimetres once and seeds the Units dropdown; a Z-up stage stays Z-up. Like AMF it exports to STL/OBJ/PLY/glTF/3MF and is refused by name by host-side tools. Textures, animation and skinning are ignored.

## [3.28.0] - 2026-10-22

### Added

- **Draft and undercut analysis (`check_draft` MCP tool).** Given a `pull` direction it reports, as facts, the walls with less than `minDraftDeg` of draft, the walls tilted away from the pull (or, with `twoSided`, each face judged against its own release side) and the faces shadowed along the pull (sampled rays, with the sample count and per-face fraction), naming `face-N` for B-rep and `facet-N` for mesh sources. Cap faces perpendicular to the pull are excluded, the projected area is included, and display-only/meshio-only formats return `supported: false`. The Advanced ▸ Analysis **Draft** panel runs the same report and colours the view by draft angle.
- **Hole callouts and centre marks on drawing sheets (`export_drawing_sheet` `holeCallouts: true`).** Every hole whose axis is a view's line of sight gets a centre cross, and each hole group (size, axis, through/blind) one leader callout — `4× Ø5 THRU`, `2× Ø5 ↧6` for a blind group — with the nearest standard designation appended when within 5 %. SVG carries a `CENTER` group per marked view; DXF a `CENTER` layer. B-rep sources only (a mesh source warns), default off so existing sheets stay byte-identical, and the result reports `holeMarkCount`. The Export Drawing Sheet form has a **Hole callouts** checkbox and sheet templates accept a `holeCallouts` key, resolved by the same `resolveSheetSettings` as the tool (explicit input beats the template).
- **Variable-radius fillets (`FilletOp.radius2`).** A fillet edge now takes a second radius: `radius2` is the end radius, so one edge applies through `Add_3(r1, r2, edge)` and a connected chain is ordered end-to-start and interpolated by cumulative length, one `Add_3` per edge. The first radius lands at the curve's first parameter, not the explorer's first vertex (probed on all 12 cube edges); an oversized radius is refused before the kernel call (it would abort the WASM instance) and constant fillets keep the untouched `Add_2` path. The Fillet form gains an optional **End radius** and `describeOp`/`OP_PARAM_DOCS` carry it. The smoke suite pins the analytic removed volume against constant controls, the oversized-radius refusal and radius-swap symmetry.

### Fixed

- **Entity-point snap now commits the snapped delta for one target.** The gizmo held the preview on the vertex but the Move form's `vec` kept the raw drag delta, so Apply landed the model off the point. For exactly one target, `snapped - basePosition` is written into `vec`; a multi-target drag stays preview-only because one `translate.vec` cannot carry a per-target delta, and the form hint and `OP_PARAM_DOCS` now say so.

## [3.27.0] - 2026-10-21

### Added

- **`engine: "octree"`: a hex-dominant volume mesher beside Gmsh and fTetWild.** meshio++ 17.8.0's `octree` turns the tessellated skin of any 3D source (a B-rep tessellated on host OCCT, or a mesh source as-is) into a conforming hexahedra + pyramids + tetrahedra volume (`transition: "templates"`, the only transition MDPA export accepts). New `MeshOptions.octreeMaxLevel` (1–6, default 4) and `octreeSnap` (default on); `generate_mesh` reports `octree {maxLevel, snap, numSnapped, numRefused, elementMix}`, the FE Mesh panel gets an "Octree (hex-dominant)" engine with those two fields and a status-line summary, and the handoff manifest records the facts. `block.stp` at level 4 meshes to 3522 cells (1372 hex / 542 pyramid / 1608 tet) enclosing exactly 60, every cell positively oriented in Gmsh's node order; `cube.stl` encloses exactly 1000; MDPA export writes all three cell classes. Parts and physical groups are not preserved (the engine has no face correlation) and Gmsh-only options are refused by name (`elementOrder: 2`, a non-simplex `elementShape`, `periodic`, `sizeField` throw; an optimizer pass and Part settings warn; `dimension !== 3` falls back to Gmsh). Refinement sweeps and `.geo_unrolled` export refuse the engine. See `doc/gmsh-integration.md#octree-engine`.

### Security

- **`vite` 6.4.3 → 6.4.5 closes the three `launch-editor` advisories the re-scan surfaced (GHSA-587h-7wmj-5pm high, GHSA-698v-4r3x-3vcv medium, GHSA-r825-w8mm-5pxw medium).** All three affect `vite` `<= 6.4.3` and are patched in **6.4.4**; the `vite` override moves `^6.4.3` → `^6.4.4` and the lockfile resolves 6.4.5. They are all in `launch-editor-middleware`, the helper behind vite's dev-server `/__open-in-editor` endpoint: `escapeCmdArgs()` omitted `%` escaping on Windows, the `fs.existsSync()` existence check could be bypassed on Windows, and an Editor CLI flag could be misinterpreted into arbitrary command execution for some editors. **Reachability:** `vite` is a **dev** dependency here — it enters only through `vitepress` (the docs site) and `vitest`, and `node_modules` is excluded from the `.vsix` — so none of the three is in a shipped extension, the extension-host bundle or the MCP-server bundle; the high one needs a Windows dev machine running the dev server against a crafted request. It is fixed anyway, for the same reason as every other advisory here: the lockfile pin was inside the vulnerable range, and that is a real supply-chain liability for anyone installing from source. **`npm audit` could not fix this one, and that is the trap the `fast-uri` advisory recorded in 3.11.0:** vite is not a direct dependency (vitepress 1.6.4 asks for `vite: ^5.4.14`), so `npm audit` reported "No fix available" and left the lockfile at 6.4.3 even though the patched release satisfied the manifest's own override — the override is what actually moves it. After this bump `npm audit` reports **0 vulnerabilities** and the Dependabot page has no open alert.
- **`hono` 4.13.7 → 4.13.13 closes the last open Dependabot alert (GHSA-5r4p-p66f-jhc7, moderate, CVSS 5.3) — and the same bug was live in the pinned adapter.** The advisory covers `hono` `>= 4.12.4, < 4.13.11`: `serveStatic` decoded the request path a *second* time after Hono had already decoded it for routing, so a crafted request could be routed as one path and served as another, skipping middleware mounted on that prefix (an auth check, say). The manifest's `hono` override moves `^4.13.7` → `^4.13.13` (4.13.11 is the patched release; 4.13.13 is the current 4.x), and the fix is the same guard in both packages — a request path that still contains `%` after the first decode is rejected, with `allowPercentInPath: true` as the opt-out. The **same** advisory class was live one level down: `@hono/node-server` `>= 1.19.10, < 2.1.3` (GHSA-rmxm-3fg6-px4f) shipped the vulnerable `serveStatic` of its own, and the manifest pinned 2.0.11 — inside the affected range — so the override moves `^2.0.11` → `^2.1.5`, the first line carrying the fix plus "serve only GET and HEAD" and an HTTP/2 stream-reset abort fix. 2.1.x widens the peer range to `hono: ^4 || ^5.0.0-0`; the manifest's own `hono` override keeps the tree on 4.13.13. **Reachability, measured rather than assumed:** `hono` enters this project only through `@modelcontextprotocol/sdk` → `@hono/node-server` (the SDK's Streamable-HTTP transport) and the SDK's own `hono` dependency — the extension host, the viewer and the six WASM kernels never import it, and nothing here mounts `serveStatic`. The shipped MCP server connects over **stdio** (`src/mcpServer.ts`), never the HTTP transport, so the vulnerable path was not reachable in a shipped configuration. It is fixed anyway: a lockfile pin inside the affected range is a real supply-chain liability for anyone installing from source, and the MCP server *can* be hosted over HTTP by a third party, who would then be running the vulnerable adapter. Verified against the new lockfile: `npm test` 3106/3106 (208 files), `mcp:smoke` green on the `hono` bump (the stdio transport it drives never touches `@hono/node-server`; that package's 2.1.3+ fix is a static-file middleware the shipped MCP server does not mount), and `npm audit` reports **0 vulnerabilities** — the last of them, the dev-only `vite`/`vitepress` pair, is closed by the `vite` bump above.

## [3.26.0] - 2026-10-20

### Added

- **OpenSCAD now evaluates in a bundled WASM build — no `openscad` install needed.** `.scad` sources are evaluated by the bundled [`@loumalouomega/openscad-wasm`](https://github.com/loumalouomega/openscad-wasm) 0.3.1 (OpenSCAD compiled to WebAssembly, Manifold backend by default) inside the kernel worker — `src/scadWasmService.ts`, the `convertScadViaWasm` Pipeline function — producing the same `.csg` bytes the binary path produced, so opening, editing, meshing, measuring and exporting a `.scad` file now work with nothing on `PATH`. The WASM output is byte-identical to the installed binary on every committed fixture (`minimal`, `parametric`, `colour-booleans`, `two-colour`, `include-main`) including `-D` overrides, and a runaway recursion is declined in ~65 ms with the kernel still usable afterwards. The user-installed `openscad` binary stays as the fallback and is used **only** for constructs the WASM path declines — an `import()`/`surface()` of a local mesh, a missing include, more than 20 staged files or 1 MB of staged source, or an unavailable WASM binary; every other WASM failure surfaces instead of silently retrying the binary. `cadPreview.openscadBinary` (headless twin `OPENSCAD_BINARY`) now configures that fallback only, and a `.scad` entry point returns `{supported: false}` with the install hint only when the WASM path declines *and* no binary is installed; `convert_scad` takes the same order. The Manifold engine also makes large boolean trees far faster than the CGAL default. Licence: GPL-3.0-or-later (OpenSCAD's GPL-2.0-or-later core plus the Apache-2.0 Manifold backend), compatible with this extension's own GPL-3.0-or-later — the README's "Licensing" section carries the attribution, the VSIX includes the package's own `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md`, and the WASM binary ships separately replaceable at `dist/openscad-core.wasm`. Closes issue #35. `npm test` 3090/3090 (207 files), compat corpus 78/78, `compat:vsix` clean.
- **B-rep save-in-place is now recoverable after a process death.** Both the interactive `bakeTailToSource` and headless `saveModelTool` now open the same `<model>.save-journal.json` transaction used by recoverable mesh saves before overwriting a STEP/IGES/BREP source, and close it only after the `bakedThrough` watermark lands. `load_model` and the interactive `ready`/save paths repair a pending transaction before replaying any edit: a source holding the baked bytes gets its watermark advanced (no double-apply), a source that was never rewritten has its stale marker dropped, and a source matching neither is reported and left alone (headlessly) or offered a verified `.bak` restore interactively. The shared implementation is now `src/saveRecovery.ts`; `SAVE_IN_PLACE_FORMATS` keeps recovery and both save paths on one format set. A recovered B-rep save warns that Part/annotation/layer highlights may still need re-checking, since the save-time id rebind follows the watermark and is not repeated by recovery. Unit tests cover the STEP/IGES/BREP headless recovery and the `save_model` no-op; the integration suite stages the interactive completion for STEP, IGES and BREP.
- **Boundary-layer rows are measured after a 2-D generate, not just planned.** `boundaryLayerPlan` still shows the analytic stack, but `generate_mesh` now reads the generated nodes back against every wall Part's layer and reports `boundaryLayers`: planned rows, the achieved minimum and median over sampled wall stations, and the fraction of the wall covered. A shortfall adds a warning; the FE Mesh panel appends the numbers to the Part's Layer row and highlights a shortfall; `export_mesh` with a manifest records the same facts, so a layer that silently degenerated travels with the receipt. The measurement is pure (`boundaryLayerMeasurement.ts`), read-only, and 2-D only. Verified on the committed 10×4 rectangle: a 6-row plan reports 6/6 with full coverage, and halving the thickness reports the 3 rows Gmsh actually produced; a plain or unresolved wall reports 0 rather than the plan.
- **meshio-only sources now have host-side geometry facts.** `get_mass_properties`, `measure` and `compare_models` read the boundary surface meshio++ already extracts for display, welded into the same triangle mesh the STL path measures (`src/meshioBoundarySide.ts`). Results are marked `surfaceDerived`, report the correlated cell-region count and a boundary-closure flag, and withhold volume when that boundary is open; `compare_models` reports each side's source kind in `sides`, so a `.vtk`/`.med` side is never mistaken for the exact B-rep or the source's own volume cells. `inspect`, `check_mesh_health`, `promote_mesh_to_brep`, `repair_mesh` and silhouette export still refuse these formats because they need the source's triangle soup, and the interactive Compare Models command keeps its existing format filter. The new `examples/VTK/cube.vtk` fixture is compared against the unit OBJ cube (exact match, watertight, `surfaceDerived`) and a two-triangle open surface reports area/bbox with `volume: null`; an empty/unreadable boundary degrades to `supported: false`.
- **Drawing sheets grow full section views.** `export_drawing_sheet` (and the Export Drawing Sheet form, through the same resolver) takes `sections: [{id, label?, view, origin, normal, flip?}]` plus per-view `viewSections`: each named section keeps one half-space of the source tessellation, is drawn looking along the plane normal with its cut loops hatched at 45° on a `SECTION` layer/group, and marks the cutting plane with arrows and the label in the parent view; an in-place cut draws the clipped half-space in the view itself. The response reports each section's parent view, cut-loop count and hatch count. Verified on a 3×4×5 box with a 4×2×2 through pocket: the mid-pocket section reports its outer-plus-pocket loops hatched in SVG and DXF alike, an STL tessellated off the same B-rep agrees on the loops, a missing plane is refused by name, and a no-section sheet stays byte-identical. Sections and layer filters cannot be combined in this version.
- **Adopted `@meshioplusplus/wasm` 17.8.0 (pinned) for the octree probe.** Compat corpus 78/78, `compat:vsix` clean, `mcp:smoke` green. The release adds the `octree` operation probed by roadmap item 4.10 (box tessellation → conforming hex-dominant volume, exactly 60 at level 4; MDPA round-trips the hexahedra/pyramids/tetrahedra) and keeps KaHIP out of the WASM build (4.9 stays blocked).

### Fixed

- **The dependency watch closes its tracking issue when the tree is current.** `scripts/dependency-watch.mjs --publish` used to return `current` without touching an existing issue, so #92 still advertised meshio++ 16.31.0 → 16.40.0 while `package.json` was on 17.7.0. `publishReport` now finds the issue by title plus marker, posts a dated comment, and closes only that issue with `state_reason: "completed"`; unrelated issues are left alone. Unit tests cover the close, no-issue and unrelated-issue paths. The next publish should update #92 from its stale 16.31.0 → 16.40.0 row to 17.7.0 → 17.8.0; the close path becomes live after that bump.

## [3.25.0] - 2026-10-19

### Added

- **`splitFace` edit op: split one face into two regions for boundary conditions.** A B-rep-only, topology-changing op taking a `face-N` plus exactly one splitting form — connected `edgeIds` on the face, or a straight `[p1, p2]` segment built with `BRepBuilderAPI_MakeEdge_3` — applied through `BRepFeat_SplitShape_2` + `Add_3(edge, face)` + `Build()` + `Shape()`. Verified call shape on `examples/STP/block.stp` (3×4×5, top face z = 2.5, area 12, split along y = 0): 6 → 7 faces, 1 solid, volume 60 and surface area 94 unchanged, halves 6 + 6. An edge that misses the face or stops short of its boundary skips with a diagnostic (face-count guard, like `unifySameDomain`); `face-N`/`edge-N` renumbering goes through the existing rebind. Ships with the panel form (P1/P2), `buildOpForPanel`/`tintForPanelOp` wiring, `opCatalog.ts` button, `OP_PARAM_DOCS` entry, TikZ icon, command-bar support (`splitFace {"face":$sel,"points":[...]}`) and headless raw ops; each split half is a `face-N` a Part can name and the FE mesh carries as a physical group with no meshing change.
- **`MeshOptions.sizeField`: view-driven mesh sizing for B-rep sources.** A list of `{point, size}` samples steering the background mesh through a list-based `SP` view + `PostView` field joined into the shared `Min` background (`addPostViewField` in `gmshSizingFields.ts`), with the view removed after `generate()` so no view is left behind. Headless `generate_mesh`/`export_mesh` input; the FE Mesh panel round-trips it through the stored `.mesh.json` (no editor yet — the first driver is a caller loop over `measure_mesh_deviation`). Verified live on gmsh-wasm 0.4.0 (`examples/STP/bull.stp` at `sizeMax` = diagonal/20 = 9.13): control 2 735 tets, one pass with 400 samples at `sizeMax`/3 over the worst-deviation region 31 957 tets (11.7× growth, reported), forward worst 1.057 → 0.324 (3.3× down), p95 0.370 → 0.082 (4.5× down); a Part on `face-1` keeps its physical group and `getTags()` is empty after the run. Tolerant per-entry validation with a 20 000-sample cap (first N win); sizes follow the export unit like every other mesh length; `Mesh.SearchSizeFromPoints`/`ExtendFromBoundary`/`FromCurvature` are set explicitly every run (1/1/0 without a view, 0/0/0 with one) so a refined run cannot poison the next uniform one. Mesh sources and `engine: "ftetwild"` ignore it with a warning.

### Documented

- **Roadmap**: 2.18 (View-driven mesh sizing) and 2.19 (Split a face into regions) closed as shipped; the wave table now records both as shipped with the `sizeField`/`splitFace` numbers above. `doc/mcp-server.md` gains the `sizeField` sentence on `generate_mesh` and a `splitFace` bullet beside `unifySameDomain`.

## [3.24.0] - 2026-10-19

### Added

- **Nastran OP2 results (`.op2`) opens, and is a new FE-mesh export target.** meshio++ 17.4.0's result writer (PR #164, CVISC dampers in #165), adopted with the 17.7.0 bump and reversing the earlier "no consumer here" triage — at 17.2.0 the writer did not exist, and the adoption's real gate was that this build now also **reads** OP2, so an exported file re-opens. Verified live to the same two-step bar as the 17.3.0 result writers (probe `scripts/probe/examples/op2-writer.ts`): this pipeline's own SaveAll-shaped MSH 4.1 (vertex/line/triangle/tetra blocks) wrote 95 KB and read back through the build's own OP2 reader with every cell class intact — blocks merged per type (the results-file convention) with `nastran:card/eid/pid/c1/c2` cell data attached. Fixture `examples/Nastran/two-tets.op2` (meshio++'s own writer; `scripts/gen-1740-fixtures.mjs`, which also pins the read-back shape and the reader's cell-data columns); compat rows `export-nastran-op2` + `load-op2-fixture` (78/78). `lsdyna_binout` from the same PR stays unadopted — no consumer workflow.

### Changed

- **Kernel and dev packages bumped: meshio++ 17.3.0 → 17.7.0, manifold-3d 3.5.3 → 3.5.4 (the exact pin lifted), draco3d 1.5.7 → 1.5.9, playwright 1.64.1, vitest 5.0.5.** The meshio++ 17.4–17.7 delta is writer-side only: the type declarations and the loader are byte-identical from 17.3.0 through 17.7.0 (verified by tarball diff), so esbuild, `.vscodeignore`, `runtimeAssets.mjs` and `compat:vsix` need no change — only the WASM grew (FULL artifact +537 KB, +2.0 %). Verified against the new lockfile: `npm test` (204 files), `mcp:smoke` end to end, the webview suite's 1 081 checks (which exercise manifold-in-webview under the real CSP and the Draco decoders the glTF path uses) and the compat corpus 78/78 with `verifiedAt` refreshed to 17.7.0. manifold-3d 3.5.4's one change is upstream #1851 — WASM bindings under a Content-Security-Policy without `'unsafe-eval'` — exactly this webview's situation (`manifoldBrowser.ts` initializes under `'wasm-unsafe-eval'`-only CSP; any failure keeps the three-bvh-csg fallback). KaHIP remains uncompiled into every published build (the declarations are identical throughout; the roadmap's KaHIP blockers are re-checked on 17.7.0), and 17.6.0's marc_t19/xplt *series* writes are recorded as not adopted (this exporter writes single-increment meshes).

### Documented

- **Roadmap**: the 16.43–17.2 triage's OP2 entry points at its reversal; a new 17.4–17.7 triage paragraph records the adoption with the probe's numbers, the `lsdyna_binout`/series non-adoptions and the byte-identical-declarations fact; the KaHIP item is re-checked on 17.7.0. The format tables (README, `doc/index.md`, `doc/getting-started.md`, `doc/file-formats.md`, `doc/mcp-server.md`) gain the OP2 rows and the results-file family's layout facts.

## [3.23.0] - 2026-10-19

### Added

- **`Part.meshBoundaryLayer`: anisotropic boundary layers on 2-D Gmsh meshes.** A Part's `edge-N` walls can now carry `{wallSize, growthRatio, thickness, quads}`: a Gmsh `BoundaryLayer` field registered through its own `setAsBoundaryLayer` (never in the shared Min background list), on `dimension: 2` B-rep generates. `set_part`, the FE Mesh panel (Layer row with the analytic row-count plan), the parts sidecar and the unit-scaled export all carry it. The roadmap's recorded blocker ("a background size field voids the layer") does not reproduce: on gmsh-wasm 0.3.0 and 0.4.0 alike a layer coexists with a Distance+Threshold+Min background in either call order (`scripts/probe/examples/gmsh-boundary-layer.ts`). Measured on a 10×4 rectangle (wall 0.05, ratio 1.2, thickness 0.5): rows at y = 0.05, 0.11, 0.182, 0.268, 0.372, 0.4965 (exact 1.2 growth, the analytic 6 rows), 54 quads. Algorithm matrix: 2/5/6/8 grade the wall (1 only without recombination); MeshAdapt+recombine and Packing of Parallelograms abort the WASM module, BAMG throws, 3/11 silently drop the layer — those are refused up front. A 3-D generate ignores the layer with a warning.
- **`mergeFacets` on `promote_mesh_to_brep`: one planar face per near-coplanar facet.** Promotion built one OCCT face per triangle and sewed them, so cost scaled with triangle count (49.9 s for a 19 200-triangle faceted cube) and anything above 50 000 triangles was refused. With `mergeFacets` (MCP param, and the Mesh Health panel's **Merge facets** checkbox) near-coplanar triangles are grouped into facets (`meshFacetMerge.ts`) and built as one planar face each: outer loop plus holes through MakeFace + Add. Probe (`scripts/probe/examples/promote-merge-facets.ts`, identical volumes in every row): cube 12 triangles → 6 faces, 730 → 25 ms; 32-gon prism 34 faces at its analytic 780.3613; plate with a through-hole 10 faces, 336; 19 200-triangle cube 49 870 → ~700 ms; 270 000 triangles (above the old ceiling) 5.5 s. The angle alone is not the guard: a facet is merged only if every vertex is within 1e-5 × bbox diagonal of its best-fit plane AND its boundary is one CCW outer loop plus CW simple holes; anything else keeps its triangles, so a curved surface is never flattened (bug-injected: removing the planarity check turns the curved-chain test red). The 50 000 ceiling then applies to the faces left.
- **CHEXA, CPENTA and shell Nastran decks open.** Hand-authored `box-hex.bdf` (two CHEXA), `box-wedge.bdf` (two CPENTA) and `plate-shell.bdf` (two CQUAD4 + a CTRIA3, area 15) join the probe (`nastran-deck.ts`, now also pinning area), the `mcp:smoke` volume pins and the compat corpus (76/76 rows pass). They are the "right counts, wrong mesh" class the roadmap feared — and they found the two import defects below.

### Fixed

- **Two silent-geometry meshio import defects, found by the Nastran decks and affecting every meshio format, not only Nastran.** Native `convertSurface` writes only the TRIANGULAR boundary faces and silently drops quad ones: the two-wedge box read as volume 8 instead of 24 (4 facets instead of 12), and the extent guard cannot see it because the triangular end caps already touch every vertex — a mesh holding a hexahedron/wedge/pyramid/polyhedron cell now takes the extractSurface + simplexify route (`hasQuadFaceVolumeCells`). And `extractSurface` on a SHELL-ONLY mesh returns its free edges, so the plate was refused as "lost part of the geometry": shell-only meshes (`isSurfaceOnlyMesh`) are linearized in place like cad_json, and a convertSurface fragment that fails the extent check is discarded, not refused.

### Changed

- **`@loumalouomega/gmsh-wasm` bumped to 0.4.0** — the same Gmsh commit as 0.3.0 (29726e7, OCC 7.8.1; General.BuildInfo now names it) plus a `gmsh.view.*` namespace. The wasm filename and the `.cjs` entries are unchanged, so esbuild, `.vscodeignore` and `compat:vsix` need no change. Every Gmsh-gated roadmap item was re-run against 0.4.0 rather than assumed (see Documented): Relocate3D is still a no-op on the worst element (bull.stp minSICN 0.0104 before and after; the Netgen control moves it to 0.0398), healShapes still collapses daratech.stp from 1 volume to 0, and the new view namespace passed its probe — a list-based view (`addListData 'SS'`) attached through a PostView field steers a regeneration from CAD (21.0 / 3.2 / 2.1 tets per unit volume across three distance bands, near/far 10.0×, 76 ms, no abort, composing with a Constant field in the Min list); a model-based view is refused by Gmsh itself.
- **The Layer toggle appears only for parts that list edges.** A boundary layer grows along a part's wall edges, so its toggle (and the extra button that squeezed part names, "Contact faces" reading "Contac…") now appears only on a part with `edge-N` ids or one that already carries a layer so it can still be cleared. The webview case asserts exactly one toggle (on "Feature edges"); bug-injecting an always-on toggle turns it red (3 checks). `mesh-health.png` is regenerated for the new Merge facets checkbox.

### Documented

- **The gmsh-wasm 0.4.0 re-gate is recorded.** The roadmap closes planar-facet merging, boundary layers and the Nastran decks, queues two new Ready items (View-driven mesh sizing; Split a face into regions — the latter probed: BRepFeat_SplitShape_2 + Add and BRepAlgoAPI_Splitter with an edge tool take block.stp's top face 6 → 7 faces at unchanged volume 60 and area 94, halves 6 + 6) and renumbers the upstream checklist with dated results; KaHIP remains never compiled into meshio++ 17.6.0's published declarations. CLAUDE.md gains the verified view/PostView and face-split call shapes, the boundary-layer and meshio boundary traps, and the mergeFacets guard.

## [3.22.0] - 2026-10-18

### Changed

- **Auto-decimate now coarsens with mmgs under a Hausdorff bound, and the coarsened mesh heals.** `check_mesh_health` / `promote_mesh_to_brep` `autoDecimate` and the Mesh Health panel's **Auto-decimate** used meshio++'s quadric `decimate`, which closed `examples/STL/large-sphere-100k.stl` at 1 000 triangles but healed it to volume exactly 0, so promotion was refused. They now run mmgs (surface remeshing, already bundled for remeshing) with `hausd` bisected in log space until the triangle count reaches ~1 000: the sphere (99 904 → 810–870 triangles) closes at 1e-6, has no non-manifold edge and heals to within 1.7 % of 4/3·π·10³; a refined cube keeps its edges (24 triangles, volume exact); `bull.stp` tessellated (9 022 → ~850) heals closed. The `decimated` block of the report is now `{fromTriangles, toTriangles, ratio, method: "mmgs", hausd, hausdFraction, volumeDeltaPct}` (new fields: the Hausdorff bound in source units and as a fraction of the bounding-box diagonal, and the signed volume change against the raw mesh) and the panel and warnings state them. Pipeline function `decimateStlBoundary` is replaced by `coarsenStlBoundary`. The earlier "all three candidates fail" probe result was a mis-scaled input: mmgs `hausd` is absolute source units, and 1 % of the bounding-box diagonal (0.346 on the 34.6 diagonal) over-coarsens to 391 open triangles; meshio++ clustering `remesh` (17.3.0, isotropic/quadric/anisotropic, with extra repair passes) still never closes (38–40 free edges) and QEM `decimate` still heals to 0 (placement `endpoint` heals but keeps 18 non-manifold edges and drifts −2.5 %). Probes: `scripts/probe/examples/heal-coarsen.ts` (candidates) and `heal-coarsen-product.ts` (the shipped path).

### Documented

- **Partitioning probe, re-pointed at KaHIP in meshio++.** The roadmap item is now "KaHIP partitioning for Kratos MPI export". meshio++ 17.3.0's `partition` works with its SFC method (balance ≤ 1.14, but 5.7 % / 28.7 % / 38.5 % of nodes on the interface for 2 / 4 / 8 parts of `bull.stp`) and refuses `method: "kahip"` because the published build is not compiled with `-DMESHIOPLUSPLUS_WITH_KAHIP=ON`; those SFC numbers are the baseline KaHIP must beat (`scripts/probe/examples/meshio-partition.ts`). Gmsh's METIS `partition` also passes its mechanism probe (`gmsh-partition.ts`) and is kept as the fallback. Nothing ships. Boundary layers stay blocked on a new Gmsh build (`@loumalouomega/gmsh-wasm` is still 0.3.0); the roadmap now lists what that build must supply.

## [3.21.0] - 2026-10-17

### Added

- **Periodic meshing.** `MeshOptions.periodic` takes Part-name pairs (`slave`, `master`, `translation` in native mm) so the slave face's mesh is a copy of the master's, offset by the translation — for representative-volume-element studies. Each Part must resolve to exactly one surface, B-rep sources only; malformed entries are dropped, never the whole list. Probed live on block.stp (every slave node matched at exactly the translation for Delaunay, HXT and Frontal) with smoke coverage and docs.
- **Mesh booleans and holes run through manifold-3d.** Mesh `boolean`/`hole` edit ops now evaluate with manifold-3d (closed, manifold output), falling back to three-bvh-csg; initialized in the webview and the kernel worker, with `manifold.wasm` staged to `dist/manifold` and carved into the VSIX.
- **Field-driven adaptive remeshing.** `remesh_mesh` / FE Mesh → Remesh (MMG) gain `adaptField` + `adaptStrength`: the named scalar `point_data` array's ZZ error indicator drives a per-vertex target-size map (`h = base / (1 + α·e/ē)`) fed to mmg3d as a scalar metric, and the field is carried onto the new mesh with `conservativeInterpolate`. The response reports the adaptation facts (field, strength, base/min sizes, size range, ZZ global error, cells before/after, source/target conservation integrals and relative error). Linear tetrahedra only; other point/cell/field data is dropped with a warning.

### Fixed

- **Hole/boolean on a single-mesh source left the unedited mesh displayed and exported.** When the mesh is the document root, it is now edited in place instead of leaving the original on screen and in exports.

## [3.20.0] - 2026-10-16

### Added

- **meshio++ 17.3.0's binary writers, adopted as both imports and FE-mesh export targets (six new two-way formats).** meshio++ 17.3.0 (upstream PR #163, "write support for multiple binary formats") learned to write several solver-result formats; this release routes all of them whose writer accepts the bridge's actual FE-mesh input and round-trips: **Tecplot binary (`.plt`)**, **FEBio plot (`.xplt`)**, **INRIA Medit binary (`.meshb`)** (shares the routed `.mesh` reader under one format name), **MSC Marc post file (`.t19`)**, **Abaqus results (`.fil`)**, **Ansys MAPDL results (`.rst`, with a one-line ReStructuredText caveat like `.bdf`'s bitmap-font one)** and **LS-DYNA d3plot (`.d3plot`)**. Each was verified live before claiming: the writer ran on this pipeline's real `generateMesh()` MSH 4.1 (including `Mesh.SaveAll`'s 0-D vertex cells), the output re-read through meshio++'s own reader with the tetra/triangle/line classes intact, and the extension exports → re-opens → re-meshes each one (`compat` rows `export-*` + `load-*-fixture`, 73/73). Fixtures are the writers' own output (`examples/{Tecplot,FEBio,Medit,Marc,AbaqusFIL,AnsysRST,LsDyna}/two-tets.*`; regenerate with `scripts/gen-1730-fixtures.mjs`, which also pins the build's refusal of every rejected format). Layout facts, stated per family: the `.plt`/`.xplt`/`.meshb` writers keep the per-region block layout but drop the 0-D vertex-only blocks; the results-file writers keep every cell class but merge blocks of one cell type. Deliberately not adopted, upstream-named: **Tecplot SZL (`.szplt`)** (no TecIO in this build — `convert` refuses by name), **DOLFINx VTX (`.bp`)** (no ADIOS2), **neuroglancer** (vertex-only round trip — no connectivity), **`nastran_h5`** (writable, but a `.h5` route would collide with the XDMF companion convention), and the **lzma VTU codec** (the published build's pipeline whitelist is `'none', 'zlib', 'lz4', 'zstd', 'lzf'` — no meshio++-authored fixture is possible, so the read side stays unverified and unclaimed).

### Changed

- **meshio++ updated 17.2.0 → 17.3.0.** The published package's loader surface is byte-identical (`package.json`, `index.d.ts` and `src/index.mjs` — ESM-only, no `exports` map, the dynamic `import()` and the `{variant:"seq", full:true}` FULL-artifact load unchanged); only the compiled WASM grew (+558 KB, +2.1 %, OpenCASCADE/HDF5/CGNS/zstd/lz4/bzip2 codec facts re-verified live). Everything the previous release claimed keeps working: the zstd/lz4 VTU corpus rows, all four libMesh flavours, Kratos CAD JSON's IGA side channel.

### Fixed

- **`build3mf` normalizes the ZIP DOS timestamps after zipping (a pre-existing, machine-dependent red).** fflate encodes its `mtime` option through the `Date`'s LOCAL-time getters, so the fixed 2000-01-01 00:00 stamp wrote `0x0800` DOS time one timezone east of UTC and dated 1999-12-31 west of it — the committed `examples/3MF/cube.3mf` byte-equality test passed only on a UTC machine (CI) and failed on any UTC+ one. The byte-exact fixture now holds on every timezone: after `zipSync`, every local-file-header and central-directory time+date is overwritten with the intended fixed value by walking the archive header-by-header (a `PK\x01\x02` sequence inside a deflate stream can never be mistaken for a header). Reproduced under `TZ=Europe/Madrid` (6 differing bytes), fixed under any TZ.
- **Seven pre-existing harness rows that could never pass, repaired (fail-identically on published 17.2.0, verified in a worktree before touching).** Headless `load_model` of a mesh-format source carries no `meshEntities` (the inventory is B-rep-only), so the corpus rows `load-vtu-zstd`/`load-vtu-lz4`, the four `load-libmesh-*` rows and `load-cad-json` asserted a `triangles` property that does not exist on any artifact; they now use the established `{format, remesh}` row shape (generate_mesh over the file's own boundary — still failing loudly on a codec/format refusal). The `compat` runner's `EXTENSIONS` lacked `libmesh → .xda`, so `export-libmesh` wrote `out.libmesh` and failed on the extension itself; the smoke's codec/libMesh blocks pin decompressed geometry via `generate_mesh`, and its two `cad_json` load asserts now check the format (the `iga_*` block right after already pins the geometry analytically). With these, `npm run compat` is 73/73 and `mcp:smoke` runs end to end — the first time past the codec block since 17.2.0 shipped.

## [3.19.0] - 2026-10-16

### Added

- **Kratos CAD JSON (`.cad.json`) opens, and three IGA MCP tools read its exact NURBS.** The format holds a trimmed NURBS B-rep; the view shows its stored sampling linearized in place (the one bridge format whose cells ARE the surface — `convertSurface`/`extractSurface` would end at free edges). **`iga_sample`** reports the B-rep inventory and re-samples every face at any density; **`iga_refine`** refines exactly (degree elevation + knot insertion, geometry provably unchanged via the response's before/after patch facts) writing a new `.cad.json`; **`iga_evaluate`** evaluates one face at (u, v) with derivatives, unit normals and the inside-of-trimming-loops flag. A STEP/IGES source carries the same side channel in the full artifact, so the tools accept B-rep sources too (refine always writes CAD JSON). Fixture `examples/CadJson/cube.cad.json` (meshio++'s own `fitCad` solid of the STL cube; `scripts/gen-cadjson-fixtures.mjs`); smoke and corpus row `load-cad-json` pin it.
- **libMesh (`.xda`/`.xdr`) opens, and is a new FE-mesh export target.** Import routes four flavours — ASCII `.xda`, XDR-binary `.xdr`, and their gzip (`.xda.gz`) and bzip2 (`.xda.bz2`) compressed pairings (bzip2 needs the full artifact) — through the normal meshio++ bridge (fixtures `examples/libMesh/two-tets.*`, meshio++'s own writer output; `compat` rows `load-libmesh-*`; `.xdr.gz`/`.xdr.bz2` deliberately unclaimed). `export_mesh`/the FE Mesh panel gain **libMesh (.xda)** (`via: "meshio"`, plain ASCII decks — the compressed pairings are read-only here).
- **`fit_mesh_to_cad` MCP tool and a Mesh Health panel "Fit to CAD…" button.** Mesh → analytic CAD in one call: everything `segment_mesh_surface` runs (weld → `segment` → `fitPrimitives`) followed by meshio++'s `fitCad`, which replaces the patches with an exact B-rep — one trimmed plane/sphere/cylinder/cone/torus face per accepted patch plus rolling-ball fillets and blends, chamfers, vertex blends, threads (tapered and variable-pitch included) and freeform B-spline faces where no primitive fits — sewn and checked by the OpenCASCADE now linked into the full WASM artifact, written as a brand-new AP214 STEP file. The response is `fitCad`'s own report (valid B-rep check, volume/skin volume/ratio, Hausdorff deviation, face counts by kind and blend family, exact/approx edges) plus the segmentation's own fit counts; with `cadJsonPath` it also writes the solid's B-rep side channel for the IGA tools. Same gate as `segment_mesh_surface`; the skin must be closed and consistently wound (`check_mesh_health` reads the facts, `repair_mesh` rebuilds one). The panel button shares Promote's closed gate, saves via dialog (always STEP), and reports `N faces (…), volume ratio, max deviation` — flagging a solid that failed OpenCASCADE's own check even though it is written.

### Changed

- **meshio++ updated 16.42.0 → 17.2.0, staged and loaded as its FULL artifact** (`meshioplusplus_wasm_full`, sequential). The full pair is a strict superset of the lean one: OpenCASCADE 7.6.3 statically linked (STEP/IGES reading through meshio++ and the `fitCad` fit), the zstd and lz4 VTK XML block codecs — so zstd- and lz4-compressed `.vtu` files now open where the lean build refused naming the codec's build flag (fixtures `examples/VTKXML/`, corpus rows `load-vtu-zstd`/`load-vtu-lz4`) — and bzip2 (libMesh `.xda.bz2`/`.xdr.bz2`). The lean pair and both threaded (`_mt`) flavours are deliberately not shipped (`scripts/runtimeAssets.mjs` + `compat/vsix-check` enforce it); the package's `THIRD_PARTY_NOTICES.md` ships beside the artifact and README's Licensing covers the `MIT AND (LGPL-2.1-only WITH OCCT-exception-1.0)` expression and the upstream relinking route.

## [3.18.0] - 2026-10-16

### Added

- **Printability panel** (Advanced ▸ Analysis): the interactive half of `check_printability` — build direction, overhang limit, bundled process and plate, per-body sampled wall facts, per-direction overhang / plate contact / support upper bound, a "Not checked" list, and the overhang faces coloured in the view.
- **`check_printability` MCP tool.** Facts-only printability report over the welded triangles any source reduces to: body closure and volume, overhang area, plate contact and a support-volume upper bound for each of the six build directions, sampled wall thickness per body (inward rays), build-plate fit, a units-suspect flag, and every rule it cannot measure listed as `checked: false`. Optional bundled process limits (`fdm`, `sla`, `sls`, `mjf`) and build plates state their source and are starting points, not standards.
- **AMF (`.amf`) opens as a display-only, import-only mesh format** (plain XML or the zipped container) through three's `AMFLoader`: geometry, material and mesh colours (a Part colour still wins) and the declared unit seed the Units dropdown. The loader already scales to millimetres, so no extra scale is applied. Like Collada it exports to STL/OBJ/PLY/glTF/3MF and is refused by name by host-side tools.
- **VS Code registers the MCP server itself, and a snippet command covers other clients.** The extension contributes an MCP server-definition provider (launching `dist/mcp-server.js` with the editor's own Node, `ELECTRON_RUN_AS_NODE=1`), so VS Code agent mode lists it with no setup. **CAD Preview: Connect an agent…** copies a ready snippet for Claude Code, `.mcp.json`, Claude Desktop, Cursor, VS Code, Windsurf or Codex with the installed path filled in.
- **Copy reference** appends a stored query (`— query {…}`) for a face produced by the last topology-changing edit, so a pasted reference survives renumbering (`resolve_selector`).
- Curve ops (`addLine`, `addThreePointArc`, `addPolyline`, `addSpline`, `addBezier`) take `coincident: "reuse" | "independent"` for raw endpoints that land on an existing point: the coincidence is reported, **Collapse** shares the existing vertex (no twin `point-N`), and the Edits panel asks inline.

## [3.17.0] - 2026-10-15

### Changed

- **meshio++ updated 16.31.0 → 16.42.0.** API-additive; the format tables are unchanged and the existing import/export/analysis paths pass `npm test`, `mcp:smoke` and `npm run compat` unmodified.

### Added

- **`segment_mesh_surface` MCP tool.** Splits a mesh's whole surface into smooth patches and fits each with a plane/sphere/cylinder/cone/torus (meshio++ `segment` + `fitPrimitives`), facts only: per-patch fit type, residuals, raw parameters, adjacency. Mesh sources only.
- **`render_snapshot` for stl/obj/ply/gltf sources**, software-rendered by meshio++ with no Playwright/Chromium (`engine: "meshio-software"`, raw triangles, edit ops not baked).
- **`check_mesh_quality` MCP tool and FE Mesh quality gate.** Facts-only gate over the generated mesh against caller-supplied thresholds (per-clause evaluated/violations/fraction/worst cell, vacuous clauses flagged), exposed as an FE Mesh panel row beside the Gmsh minSICN summary.
- **`addPoint` coincident-point choice.** Records `coincident: reuse|independent`; the replay fold detects a point coinciding with an existing point-N and reports it as an informational note — reuse adds no entity yet counts as applied. The point form asks inline (Collapse / Keep independent).

- **Geometry display mode (roadmap 2.9).** A sixth Display mode shows the B-rep structure GiD-style: faint faces, through-solid edges, enlarged point markers, a bounding shell per solid in a stable colour, and a legend. Webview-only; selection is unchanged.

- **Per-Part material density (roadmap 2.14).** `Part.density` (g/cm³; `set_part` `density` or bundled `material` name, Parts-panel field) gives `generate_bom` Density/Mass columns and a total, and `get_mass_properties` a `massGrams` for a solid inside a Part with density. A Part without density is reported as missing, never zero.

### Fixed

- **Copy BOM tolerates rows without density/mass.** BOM rows from older payloads that omit the numeric cells render as empty cells instead of throwing on `toFixed` and aborting the copy.

### Documentation

- **Cantilever beam tutorial (roadmap 2.3, in-repo half).** End-to-end worked example with `mcp:smoke` coverage.

## [3.16.0] - 2026-10-14

### Added

- **3MF as a display-only mesh source and an export target (roadmap 2.1).** `.3mf` files open through meshio++ as import-only meshes; export produces `.3mf` as well. Colour rides both directions, and the Units dropdown is seeded from the file's unit metadata.
- **Collada (`.dae`) as a display-only, import-only mesh format (roadmap 2.1).** `.dae` files open as triangulated meshes with per-file units (metre/centimetre/millimetre/inch) honoured on import.
- **OpenSCAD include tracking, conversion cache and `color()` Parts (roadmap 2.10, 2.11).** `convert_scad` tracks `include`/`use` dependencies and caches conversions; `color()` blocks in `.scad` sources arrive as Parts. A Customizer panel exposes the file's top-level parameters.
- **`unifySameDomain` edit op (roadmap 2.4).** Merges same-domain faces in B-rep models, with a typed form and icon.
- **Snapshot display modes, section clip and clearance in interference checks (roadmap 2.12, 2.13).** Snapshots carry display modes and a section clip; `check_interference` reports clearance. `compare_models` accepts `tessellationQuality` for `includeSnapshots` with a per-side tessellation block (roadmap 2.21).
- **`tessellationQuality` on `hit_test` (roadmap 2.5).** The picking call takes an optional quality and reports the mesh it picked against.
- **Optimistic revision guard for MCP sidecar writes, agent-made edits marked in the viewer (roadmap 2.19).** Concurrent sidecar writes are guarded by revision; edits made by agents are flagged in the Edits panel.
- **Copy reference in the context menu (roadmap 2.15, first increment).** Right-click an entity to copy a quotable reference.
- **Reproducible exports.** Opt-in deterministic STEP and drawing-sheet exports (NaN STEP output is refused rather than written); `export_mesh` and the handoff manifest are deterministic. The deviation map is cross-checked against meshio++ `hausdorffDistance` (roadmap 2.7).
- **Hand-authored Nastran fixtures with pinned geometry (roadmap 1.2).** Fixed-, free- and large-field `.bdf` decks covering hand-written cards, not just this extension's own output.
- **`check_mesh_health` reports inconsistently wound edges** from meshio++ `featureEdges`.

### Fixed

- **Named-Part STEP export writing no geometry in multi-file mode.** The export now carries the part's geometry.
- **Kernel abort vocabulary recognizes the funcref table trap**, so the worker resets instead of staying poisoned.

### Documentation

- New formats, mesh tools and viewer features documented; screenshots regenerated.
- `CLAUDE.md` trimmed from ~1.2 MB to ~55 KB; the verification-gap registry is the source of truth.

## [3.15.0] - 2026-10-12

### Added

- **Structured OpenSCAD diagnostics (roadmap 1.3).** `openscad` stderr is parsed into structured diagnostics (`echo` / `warning` / `deprecated` / `error` with file and line), capped by severity so a warning is never pushed out by `echo()` chatter, with the overflow counted. Document-derived text reaches prose only inside untrusted-text markers. `convert_scad` and `load_model` return the structured list; the `.csg` importer's notes (skipped nodes, faceting) join it as warnings. Responses for non-`.scad` sources and quiet conversions are unchanged.
- **Coded MCP tool errors and unknown-parameter warnings (roadmap 2.19).** `isError` tool results now carry `structuredContent` (`code`, `message`, plus `hint`/`retryable` where applicable); the text block still leads with the original message. OpenSCAD failures get a `ScadConvertError` kind so a timeout is distinguishable from a rejection. An undeclared tool parameter warns (never throws) naming the nearest declared key, applied through a single `registerTool` wrapper instead of per-tool edits.

### Documentation

- **Roadmap extension pass (no re-ranking).** New agent-CAD comparison review plus ~25 appended items (OpenSCAD include tracking/conversion cache, `color()` as Parts, render section/display presets, interference clearance, per-Part density, quotable entity references, VS Code MCP registration, MCP revision guard, agent-edit marking, printability facts, draft/undercut analysis, hole callouts, reproducible exports; probes for planar-facet merging and MCP App inline preview; strategic kinematic mates), evidence addenda to 2.1/3.3, and four rejected-scope entries. Existing IDs and anchors unchanged.

## [3.14.0] - 2026-10-12

### Added

- **Point-N references on curve ops.** The eight curve ops accept point-N ids (bare or `{id, at}`), resolved in the replay fold with a strict policy (re-anchor by position with a warning, else skip with a diagnostic), written back headlessly, and bound in the curve forms via Use picked points.
- **Typed command bar.** `<command> [<json>]` input with `$sel` by field type, history, Tab completion, panel echo through `EditsModel.onPush`, and skipped-op reporting. `OP_PARAM_DOCS` and the rejection explainer moved to the pure `src/opCommands.ts` (`mcpTools.ts` re-exports it).
- **OBJ `.mtl` materials and PLY vertex colours (roadmap 2.1).** An OBJ's `.mtl` (`Kd` and `map_Kd`) and a PLY's vertex colours now render, survive the facet split, yield to a Part colour and return when it is removed, and keep working in Flat mode. MTL loading is webview-only so the headless bake's `node-N` ids are unchanged; the `isSafeRelativePath` rule is shared with glTF buffers.
- **Draco and meshopt compressed glTF (roadmap 2.1).** `KHR_draco_mesh_compression` and `EXT_meshopt_compression` are decoded in the kernel worker into reserved `decoded:` entries consumed by the synchronous glTF parser; the webview attaches `DRACOLoader`/`MeshoptDecoder` under an updated CSP. Adds Draco/meshopt fixtures, packaging, tests and docs.

### Changed

- **Post geometry before the XCAF assembly tree.** The interactive STEP path posts geometry with the flat tree first; a second `tree` message (`upgrade: true`) swaps in the nested hierarchy once `resolveAssemblyTreeForDocument` finishes. MCP `loadBRep` is unchanged.
- **Handle-free deferred XCAF resolve with one retry after an OCCT reset.** `solidSigs` fingerprints solids at load time so the deferred resolve job never touches live shape handles; the kernel worker retries a handler once after an OCCT abort reset.

### Fixed

- **Treat `function signature mismatch` as a WASM abort.** The kernel child could stay poisoned after a save-in-place because the bare V8 phrase matched none of the abort vocabulary, so no reset ever happened. All kernel services now match it, and kernel error stacks are logged when tracing is on.
- **Opt-in kernel job queue tracing.** `CAD_PREVIEW_KERNEL_TRACE=1` (set by the integration harness) logs enqueue/start/settle/cancel/spawn/exit to stderr so a stuck queue shows up in CI logs instead of as a silent timeout.

## [3.13.0] - 2026-10-09

### Added

- **Layers, distinct from Parts.** A named presentation/drawing layer (`<model>.layers.json`, the seventh sidecar) answers which entities are shown, locked or drawn together — never which form a finite-element sub-model. Each entity sits on at most one layer; unassigned entities sit on the implicit Default layer, which cannot be deleted. Membership rebinds across topology-changing edits through the same geometric pass Parts use (reported, never silently repointed); layer ids are allocated off a persisted counter so a deleted id is never recycled. A locked entity stays selectable for measurement but refuses as an edit operand and Transform Gizmo target, host and webview alike, with a named diagnostic. The Layers panel sits beside Parts (persisted visibility eye, lock button, assign-selection); headless parity is `list_layers` / `set_layer` / `assign_layer` plus `layers` in `get_state` (`tools/list` 71 → 74). Meshing and mass properties never read layers — a hidden layer is still meshed. The drawing exports take an optional `layers` filter (one output group per layer: SVG `<g>`, DXF `LAYER` table with ACI colours and collision prefixes; absent = every layer; B-rep only). Verified with unit tests (2607 passed), `mcp:smoke` fully green (1111 checks), Playwright webview suite (789 checks), real-VS-Code integration suite (287 checks), compat corpus (43 rows), and a regenerated `viewer-main.png`. Closes roadmap 2.8.

## [3.12.0] - 2026-10-08

### Added

- **Conformal multi-body meshing.** `MeshOptions.conformal` (default on) calls `gmsh.model.occ.fragment` over every imported solid before meshing, so touching solids share interface nodes instead of meshing independently with duplicate, non-coincident nodes on the shared face. Parts resolve after the renumbering, so physical groups and Kratos SubModelParts survive per body. Probed live on gmsh-wasm 0.3.0: two touching 10 mm boxes go from 44 duplicate interface-node pairs to 0 shared nodes at an unchanged element count; a single solid is identical with and without (block.stp 381 nodes / 1282 elements either way), so default-on is safe. `generate_mesh` reports `conformalApplied`, the handoff manifest records it, and the FE Mesh panel gains a **Conformal** checkbox (B-rep multi-solid only; greyed for mesh sources and under fTetWild, which ignore it). A failed fragment refuses with no mesh produced — retry with `conformal: false` — rather than certifying a mesh that is neither the requested conformal result nor a clean fallback.
- **Mesh optimisation modes.** `MeshOptions.optimize` moves from boolean to `"none"` / `"default"` / `"netgen"` / `"highOrder"` (pre-enum `true`/`false` still parse as `default`/`none`, so every existing sidecar, preset and MCP caller keeps working). `"none"` skips even the generate-time `Mesh.Optimize` flag; `"default"` is today's behavior; `"netgen"` additionally runs `model.mesh.optimize("Netgen")` and `"highOrder"` runs `optimize("HighOrderElastic")`, order-2 only. Probed live on bull.stp: Netgen gives a repeatable min/mean gain but refines (+42% elements on the fixture) and linearizes a quadratic mesh (tet10 → tet4, warned, never silent); HighOrderElastic drops Jacobian invalids 9 → 4 on the same fixture (an improvement, not a guarantee), while a linear mesh warns and runs the default instead since that path is unprobed. `Relocate3D` was probed bit-identical worst-element minSICN and is deliberately not offered. The FE Mesh panel's Optimize checkbox becomes a dropdown (Off / Default / Netgen / High-order elastic), presets treat `optimize` as a Gmsh-only field, and the `.geo` script notes a post-pass mode in a comment since `model.mesh.optimize()` has no script equivalent.
- **Jacobian validity for high-order meshes.** Order-2 volume meshes now also report `QualitySummary.invalidElements`: elements with a negative Jacobian determinant at any tet10 node via `gmsh.model.mesh.getJacobians(11, <10 interpolation nodes>, -1)`. Probed live: 9/9 coincidence with `minSICN <= 0` on bull.stp (20/20 on 4pinplug.stp, none on a linear mesh), so the count is independent analytic certification rather than broader detection, and it drops 9 → 4 alongside minSICN under `"highOrder"`. A `getJacobians` throw or length mismatch omits the field rather than failing the generate; non-tet10 quadratic types are out of scope. The FE Mesh panel shows it as `N invalid (Jacobian < 0)`; the worst-elements overlay is unchanged since its 0.2 threshold already covers invalids.
- **Structured meshing per Part.** A Part can carry `meshStructured: { divisions }` (integer ≥ 2 nodes per meshed edge, a count never unit-converted) via `set_part` or the FE Mesh panel's **Struct** row. The kernel applies transfinite constraints — `setTransfiniteCurve` on every curve of the part's entities (volumes pull in their boundary surfaces and those surfaces' bounding curves), plus `setTransfiniteSurface`/`setRecombine` per surface and `setTransfiniteVolume`/`setRecombine` per volume — and a kernel rejection throws naming the part, never a silent unstructured fallback. Probed live: a whole-solid box at 6 divisions is exactly (6−1)³ = 125 hexahedra with zero tets, coexisting with unstructured neighbours through pyramid transitions, and MDPA carries `Element3D8N`/`Hexahedra3D8` with a populated SubModelPart; a non-regular region (bull.stp) fails loudly instead of hanging.
- **OpenSCAD: backend, library paths and Customizer parameters.** `cadPreview.openscadBackend` (`auto`/`cgal`/`manifold`, headless twin `OPENSCAD_BACKEND`) passes `--backend=<engine>`; `auto` passes no flag so a stock OpenSCAD keeps working, and a rejected flag names itself in the error. `cadPreview.openscadLibraryPaths` (headless twin `OPENSCADPATH`) prepends folders such as BOSL2/MCAD for the conversion child only. `list_scad_parameters` reads a `.scad` file's Customizer parameters from its text (top-level `name = literal;` before the first module/function, with type, default, group, description and range — no binary needed), and `convert_scad` re-evaluates with validated `-D` overrides into a new `.csg`, leaving the source untouched; unknown names and wrong types are reported, not applied. Includes `examples/OpenSCAD/parametric.scad`. Manifold was verified only through stub binaries here (no OpenSCAD binary available) and is registered as a verification gap.

### Fixed

- **Mesh booleans and holes on real files no longer throw inside the CSG evaluator.** `three-bvh-csg` interpolates position/uv/normal across every operand, so a geometry missing any of the three throws an uncaught `TypeError` in `evaluate()` — and no loader or tessellator here writes `uv` (only three.js primitives carry it, which is exactly what every unit test built with, so the suite stayed green while every real-file boolean and hole threw). Geometries now get a zero `uv` on the way into each `Brush`; uv-carrying meshes keep their interpolated uvs and the result stays exporter-safe. Found live by the manifold-booleans probe.

### Security

- **`@modelcontextprotocol/sdk` 1.30.1 → 1.31.0 closes Dependabot alert GHSA-6qxp-vccf-f47h (high, CVSS 7.5).** The advisory covers SDK releases from 1.12.0 up to, but not including, 1.31.0: the SDK's OAuth client could send credentials to an authorization server chosen by the MCP server. The MCP server bundle does not include that client code, and 1.31.0 changes only the OAuth/auth modules and their examples, so the server's tools are unchanged. 1.31.0 is the smallest patched release; 1.32.x also changes the server core and is left for a separate pass. `npm audit` reports no vulnerabilities after the change.

## [3.11.0] - 2026-10-06

### Added

- **MMG remeshing for FE meshes.** **FE Mesh → Mesh ops · Remesh (MMG)** and the headless `remesh_mesh` MCP tool refine/coarsen a linear triangle/tetra mesh under MMG control parameters (`hausd` defaulting to 0.5% of the bbox diagonal, plus `hmin`/`hmax`/`hgrad`). Two input modes: the original meshio-readable FE file, or freshly generated edited geometry with current settings/Parts. Output is always a new `.med` file plus a rebound `.parts.json` sidecar; the source is never overwritten and existing outputs are refused. Named cell regions survive through integer references (including overlaps); Parts are rebuilt against new facet ids with matching colours/sizes. Result fields and point/side groups are dropped with warnings; hex/quad/pyramid/prism/quadratic input is refused rather than converted. This is ordinary remeshing, not an automatic quality optimiser or post-Generate pass. Verified with `npm run build` + `tsc` clean, unit 2516 passed, webview 758 checks, host integration 277 checks, compat corpus 41 rows, packaged-VSIX asset and isolated-runtime MMG checks, live product probe (material volumes preserved, sphere error within bound), `docs:build` clean, and real-pipeline screenshots (`mmg-remesh.png`, `mmg-remesh-result.png`). Closes former roadmap task 4.17 (PR #93).

## [3.10.1] - 2026-09-30

### Fixed

- **Mesh generation no longer leaves Gmsh's thread count to chance — and checks the pin rather than assuming it took.** Every Gmsh prepare (Generate, every export format, `.geo_unrolled`) now sets `General.NumThreads` and `Mesh.MaxNumThreads1D`/`2D`/`3D` to `1` and then **re-reads all four**, throwing `Could not enforce <key>=1` if any of them came back as something else. The read-back is the point: a cap that silently failed to apply is indistinguishable from no cap, which is the same failure mode as the dead worker pool this extension already had to fix once — a bundled gmsh spawns its Emscripten pthread pool eagerly at `initialize()` (4 workers, confirmed), and each one re-executed the bundle and died on `require("vscode")`, leaving the main thread to block forever on a pool that could never come up. That is fixed at the packaging layer (the package stays `external`, so its workers start on a real standalone file); this is the second, cheaper layer — nothing now depends on that packaging rule alone to keep meshing single-threaded, which is the same posture fTetWild already has by loading its serial WASM build (`{ threads: false }`) and OCCT has by running only inside the one serialized kernel-queue call. **No visible mesh change, and that is measured rather than assumed:** against the shipped `@loumalouomega/gmsh-wasm` 0.3.0 (Gmsh 5.0.0-git-29726e7) the defaults were *already* `General.NumThreads=1` with the three `Mesh.MaxNumThreads*` at `0` (Gmsh's "unbounded", which a `General.NumThreads=1` build never actually reaches). So the `0`s becoming an explicit `1` changes what is *verified*, not what is produced — confirmed by reverting the hunk, rebuilding, and diffing the whole 1039-check live harness run against the capped build: every Gmsh-path result is identical (`generate_mesh` 610 nodes / 1712 elements in all three runs, the sweep's size-encoded outputs unchanged, the OCCT promote/repair byte counts unchanged), and the only lines that differ are the ones that differ between any two runs of the *same* build — the harness's random tmpdir, timestamp-derived annotation ids, elapsed-ms, and **fTetWild's own counts** (2406 vs 2376 nodes for the same holed cube, across two runs of one unchanged build, so that variance is the tetrahedralizer's and predates this change). Two details worth keeping: the live WASM returns `{value: 1}` from `option.getNumber`, not a bare number (the read accepts both shapes), and `General.Cpu` does not exist in this build, so it is not part of the check. Verified with `npm run compile` and `npm run build` clean, `npm run mcp:smoke` fully green (**1039 checks**, including every generate/export path this cap sits in), `npx vitest run` at 2474/2474, and CI green end to end on the release commit (unit, docs, the Playwright webview suite, the real-VS-Code integration suite, and `.vsix` packaging with its runtime-file check).

### Known issues

- **`@modelcontextprotocol/sdk` is still behind (1.30.1 → 1.31.0)**, unchanged from 3.10.0 and still left for a separate pass so this release's diff keeps a single variable. `three` remains current at 0.186.1.
- **`npm audit` reports one moderate advisory the manifest's own override does not actually close.** `fast-uri` is flagged for `GHSA-hrr3-gc8f-f4qj` (inconsistent host case normalization via percent-encoded octets) over the range `3.0.0 - 3.1.7` — and `package.json` pins exactly `fast-uri: ^3.1.7`, so the installed 3.1.7 is *inside* the vulnerable range and the patched release (4.2.1) is a major bump away. It is transitive and dev-only (`@modelcontextprotocol/sdk` → `ajv` → `fast-uri`), reached through the MCP server's schema validation rather than through the viewer or the kernel, so it is not on the shipped mesh/preview path — worth fixing, but as a deliberate dependency decision rather than a blind `npm audit fix`, which would move a major version under a transitive path.

### Note for whoever verifies this next

- **The two failures this release originally recorded here were not real — they were a stale local `node_modules`.** A pre-`npm ci` tree was serving `@meshioplusplus/wasm` **10.21.1** against a lockfile pin of 16.27.0 (and `three` 0.185.1 against `^0.186.1`, `@modelcontextprotocol/sdk` 1.30.0 against `^1.30.1`), which produced two convincing-looking reds: `scripts/compat/runtime-packages.test.mjs`'s `instanceof BigInt64Array` assertions (10.21.1 predates the v11.2.0 change that made integer arrays cross the WASM boundary as bigints, so they correctly fail there) and an `mcp:smoke` stop on `generate_mesh` of an exported `.xdmf` with `XDMF: unknown mixed topology index`. **After `npm ci`, both are green** — 2474/2474 unit and the full 1039-check smoke run. Both also looked pre-existing because each was reproducible by reverting the release's own hunk, which is exactly the trap: a stale tree reproduces identically with and without your change, so "not caused by this change" is not the same claim as "present upstream". Worth remembering that `npx vitest run` and `npm run mcp:smoke` only mean something against the lockfile, and that CI, which runs `npm ci`, was the only signal that disagreed.

## [3.10.0] - 2026-09-29

### Fixed

- **Opening a `.bdf` Nastran deck this extension exported now works end to end.** `.bdf` has been routed as a Nastran bulk-data deck for a while, with the missing `BEGIN BULK` line added on read — but the deck this extension's own Gmsh export produces, `examples/Nastran/block-tets.bdf`, was then rejected by the mesh reader, so the file opened as a route you could select and nothing more. It is not a limitation any more, and the smoke test had been pinned to the *failure* string rather than to success, which is how a stale expectation survives a fix. A normalized deck now reads, converts to a 60-facet boundary spanning exactly 3×4×5 (the source model's own extents), meshes (1255 elements), and round-trips through an exported `.bdf` that reopens and re-meshes. The smoke test now asserts the analytic volume 3×4×5 = 60 instead of the absence of an error, because "did not throw" is the kind of check that passes just as happily on wrong geometry. **The one remaining caveat is unchanged:** every `.bdf` fixture here is this project's own output, so a deck written by a real Nastran tool — `GRID`/`CQUAD`/`CTETRA` cards, free- or small-field formatting, continuation lines, a solver section — is still unverified. That is recorded as the rest of the roadmap item, not as something this change claims.
- **meshio++ upgraded from 16.22.0 to 16.27.0.** Five releases of drift, verified against the published packages rather than a changelog: the loader rules this extension depends on are unchanged (it is still ESM-only with no `require` condition, so the load stays a dynamic `import()`; the sequential build is still the one selected; its console output still cannot reach the MCP server's JSON-RPC stream; the four files staged into the packaged extension are byte-for-byte the same set), and the mesh data behaves identically on every committed fixture — MED/MDPA/GiD/Nastran/OpenFOAM all still load, mesh and export exactly as before, the region→Parts correlation still reads the same parent-cell array, and the CAD-to-mesh colour-by-field path returns the same values. The EnSight boundary defect that keeps `.case` un-routed is unchanged at exactly half the source extent, and is still caught by the guard that refuses it rather than displaying a wrong model. The bundled sequential WASM grows 257 KB (+2.2%).

### Known issues

- **`@modelcontextprotocol/sdk` is behind (1.30.1 → 1.31.0), along with three dev-only packages.** The weekly dependency watch reports it and it is left for a separate pass, so this release's verification diff has exactly one variable. `three` is already current at 0.186.1 and needed nothing.

## [3.9.0] - 2026-09-29

### Added

- **A point or straight line you place in the model can be meshed on exactly.** The **Point / Line / Arc** tool appends standalone wireframe geometry that belongs to no face, and assigning one to a Part previously had no effect on the mesh: Gmsh's STEP importer drops such free geometry when it reads the exported file that is the meshing input, so the load or sensor location you picked landed somewhere inside an element and a solver had no node to attach to. A Part's free point or straight line is now created in the mesher's model directly, so a node lands **exactly** on it — and the Part's own group holds that node, which is what makes it reachable through the Part's Kratos `SubModelPart`, the block a solver reads to apply a boundary condition. It needs no new setting and no new tool: the existing Part assignment is the entire trigger, so ▶ Generate in the viewer and headless `generate_mesh` / `export_mesh` / `export_mdpa` all get it identically, and a Part on an *existing* vertex or edge is left completely untouched (same mesh, 381 nodes, with and without). A **curved** free edge cannot be expressed as a two-endpoint line, so it is reported by name in the generate/export warnings and the model meshes normally without it, rather than being quietly replaced by its chord — the one deliberate narrowing, since a wrong chord is a wrong mesh that looks right.

### Fixed

- **Dependabot alert for `ip-address`** (CVE-2026-101910, medium) resolved by a lockfile bump, 10.4.0 → 10.7.2. It is transitive — `@modelcontextprotocol/sdk` → `express-rate-limit` — so no manifest changed. Worth recording that it was never reachable in the shipped extension: neither the extension bundle nor the MCP-server bundle inlines it, and `node_modules` is excluded from the `.vsix`. Still fixed, because a lockfile pin below a patched version is a real supply-chain liability for anyone installing from source.

### Known issues

- `npm run mcp:smoke` still has one stale assertion, unchanged from 3.7.0: it expects a Nastran bulk-data limitation that meshio++ removed several releases ago, so it fails with "unexpected success". The compatibility corpus was updated for this; the smoke assertion was not. CI does not run this harness, which is why it went unnoticed. Everything else in that harness passes (633 checks), including the 17 new ones for the feature above. Because a failed assertion stops the run, the new block is deliberately placed before it.

## [3.8.0] - 2026-09-28

### Added

- **A mesh refinement sweep can be cancelled while it runs.** A sweep meshes one model at several sizes to compare meshing cost and element quality, and until now it could be started but not stopped: the kernel already cancelled in-flight work on both surfaces, but the sweep loop itself never checked for it, so a long sweep had to be waited out. The sweep section of the FE Mesh panel now has its own **Cancel** button. It is deliberately not wired through the panel's existing busy state, which would also have disabled Generate and Export for the sweep's duration — a behaviour change well beyond making a sweep cancellable. A sweep stopped part-way through a size reports that size as a failed row rather than pretending it completed, and the option to persist one run's options as the document default is skipped for a cancelled sweep, so a cancelled run can never silently apply whichever size happened to be in progress.
- **The headless render tools can trade speed for picture quality, and now report which they used.** The `draft`/`standard`/`fine` tessellation presets already existed as a VS Code setting, but they reached only the interactive viewer: an agent calling `render_snapshot`, `screenshot_shape` or `render_ops_prefix` always got the one default density, with no way to ask for more and no way to find out what it had. All three now take an optional `tessellationQuality`, and the response reports a `tessellation` block naming the quality actually used together with its deflections and the resulting triangle count — without which "does `fine` really give me a denser picture?" has no answer at the call site, since comparing image bytes would prove *a* difference rather than density. Omitting the parameter is indistinguishable from passing `standard`, which is the density every render has always used, so no existing call changes. An unrecognized value warns and falls back to `standard` rather than quietly rendering at a density nobody asked for. This deliberately does not follow the `cadPreview.tessellationQuality` setting, which is an interactive-viewer preference: an agent's render stays reproducible regardless of a user's editor settings. `compare_models`' optional snapshots are not covered by this yet.

### Known issues

- `npm run mcp:smoke` still has one stale assertion, unchanged from 3.7.0: it expects a Nastran bulk-data limitation that meshio++ removed several releases ago, so it fails with "unexpected success". The compatibility corpus was updated for this; the smoke assertion was not. CI does not run this harness, which is why it went unnoticed. Everything else in that harness passes (616 checks), including the new render-quality assertions.

## [3.7.1] - 2026-09-27

### Changed

- **meshio++ upgraded from 16.21.0 to 16.22.0.** No user-visible behavior change: the upstream release is documentation-only — its own changelog states that no reader, writer or operation output changes. The published package's JavaScript API surface and loader are byte-identical to 16.21.0, and every loading rule this extension depends on was re-verified live against both versions: it remains ESM-only (so the load stays a dynamic `import()`), the sequential build is still the one selected, its console output still cannot reach the MCP server's JSON-RPC stream, and the four files staged into the packaged extension are unchanged. The release's larger advertised format count is a correction of an undercounted claim, not new format support, so nothing new becomes importable.
- Two inaccuracies in this repository's own notes about meshio++ were corrected: the EnSight fixture's write-up claimed the native surface conversion throws on that deck (it does not — it succeeds and silently returns the wrong geometry, which is the more serious behaviour the accompanying guard exists to catch), and the recorded WASM size and integer-array behaviour were stale.

## [3.7.0] - 2026-09-26

### Added

- **Recoverable mesh save-in-place.** Saving a mesh source (STL, OBJ, PLY) writes the geometry and *then* advances the edit history's save watermark. A process that stopped between those two writes left the file baked while the history still said otherwise, so reopening replayed the same edit over geometry that already contained it. A `<model>.save-journal.json` transaction marker now makes that recoverable: on the next open the save is completed, discarded, or — if the file matches neither expected state — reported and never guessed. A source edited by something else in the meantime is left byte-identical unless you explicitly choose to restore the backup.
- **Performance benchmarks for meshio++ and OpenSCAD loads.** `npm run perf` measured only the B-rep load and mesh paths, so a regression in either of the other two loaders would surface only as a user report. Both are now benchmarked, with a per-family warm-up so each is measured at steady state rather than paying its first-call initialisation.
- **The dependency monitor is verified against GitHub.** It ran once by manual dispatch, opened its tracking issue, and re-running reported no change — confirming the marker-based lookup works against the real API and not just the test double.

### Changed

- **meshio++ upgraded from 16.16.0 to 16.21.0; Three.js from 0.186.0 to 0.186.1.** Kernel loading is unchanged in every audited respect. The new release adds deck writers, an EnSight Gold reader fix, and broad read-path speedups (up to 3.5× on some text formats).
- **A meshio import's boundary surface is now checked against the mesh it came from.** A boundary that silently lost part of a model's geometry would display a wrong model with nothing warning — and one format does exactly that, so its import is refused rather than shown wrong. The check is exact rather than heuristic, and none of the supported formats trip it.

### Fixed

- **Batch export no longer fails a whole batch on a kernel reset.** An OCCT memory-access abort resets the kernel worker, which respawns on the next call; the export now retries once, exactly as the other export paths already did. Ordinary errors are never retried, and a second abort is reported as a failure.
- A batch export that produced fewer files than expected now names which input failed and why, instead of only listing what reached disk.

### Known issues

- `npm run mcp:smoke` has one stale assertion: it still expects a Nastran bulk-data limitation that meshio++ removed two releases ago, so it fails with "unexpected success". The compatibility corpus was updated for this; the smoke assertion was not. CI does not run this harness, which is why it went unnoticed.

## [3.6.0] - 2026-09-26

### Added

- **Embedded kernel runtime loading.** meshio++ and fTetWild runtime files are staged beside the CJS bundles, and their loaders resolve either installed packages or the staged layout used by embedded applications.
- **Weekly dependency watch.** A scheduled workflow checks OCCT, Gmsh, meshio++, fTetWild, Three.js and the MCP SDK, and creates or updates one issue when versions trail npm.

### Changed

- **meshio++ upgraded from 16.7.0 to 16.16.0; MCP SDK upgraded from 1.30.0 to 1.30.1.** Compatibility checks retained MED, CGNS and GiD metadata fallbacks, while the new meshio++ release fixes mixed-topology XDMF remeshing.

## [3.5.0] - 2026-09-25

### Added

- **Headless mesh-edit replay.** Edits made to a mesh-format model (STL, OBJ, PLY, glTF, or a meshio++ import) used to replay only in the viewer, so every headless tool saw the raw file. They are now baked by the same engine the viewer uses, so `generate_mesh`, `export_mesh`, `compare_mesh_refinement`, `measure_mesh_deviation`, `compare_models`, the drawing tools and `CAD Preview: Export Mesh` all mesh, compare and draw the edited model. A translated cube's exported mesh now moves by the translation.
- **`save_model` accepts STL, OBJ and PLY sources.** It bakes the pending edits into the file in its own format, keeps a one-deep `<model>.bak`, and records the save point, exactly as it does for STEP, IGES and BREP. glTF is still refused, because its exporter only writes binary `.glb`.

### Changed

- Where these tools used to warn that pending mesh edits were "NOT baked in", they now report the facts: `Baked N of M pending mesh edit op(s)`, plus one line for each edit that could not apply, with its index, kind and reason. If the bake itself fails, meshing falls back to the raw file and says why; `save_model` throws before writing anything.
- Mesh loading is shared between the viewer and the kernel worker (`src/webview/meshObject.ts`), so `node-N` edit targets mean the same object in both.
- `doc/roadmap.md` task IDs were renumbered after the headless mesh-edit replay item closed (section 2 is now `2.1`–`2.8`); headings keep their anchors, so existing links are unchanged.

### Not yet baked

Mesh `inspect`, `get_mass_properties` and `measure` (their ids are defined over the raw file), `promote_mesh_to_brep`, `repair_mesh`, and the inspection sections of the preparation report still read the raw file, and their responses say so.

## [3.4.0] - 2026-09-25

### Added

- **Refinement sweep in the FE Mesh panel.** A collapsed **Refinement sweep** section meshes the same model at several explicit sizes and shows nodes, elements, time and quality per run, with a note that density and quality trends do not establish solver convergence. It can write one `.msh` per run into a folder you pick, and **Copy TSV** copies the table. The panel and the `compare_mesh_refinement` MCP tool now run the same loop.
- **Copy hole table.** A Parts-header button copies the hole schedule (`generate_hole_table`'s TSV) for B-rep sources.
- **Free-text notes.** Right-click a face, edge or point and choose **Pin note…** to pin a short note, saved with the other annotations and baked into drawings as a label. `pin_annotation` accepts notes too.
- **Export FE mesh from mesh-format sources.** `CAD Preview: Export Mesh` now works for STL, OBJ, PLY, glTF and meshio++ sources, not only B-rep ones.

### Changed

- **Roadmap tasks are numbered.** `doc/roadmap.md` gives every item a task ID (`1.1`, `2.3`, `4.10`) in its heading and in the order tables, and its sections are numbered 1–6. IDs are renumbered at each planning review, so code and other docs still cite items by name; every heading keeps an explicit anchor, so existing links are unchanged.
- The KKSS source build renders `render_snapshot` images from its bundled MCP worker.

### Fixed

- Planar (2D) Kratos MDPA export now writes surface cells as Elements and curve cells as Conditions, with line boundaries, instead of the 3D layout.

## [3.3.0] - 2026-09-24

### Added

- **B-rep health report.** A new `check_brep_health` MCP tool and a **B-rep Health** panel (Advanced ▸ Analysis) report OCCT's own validity checks over the edited model: per-solid, shell, face and edge statuses (for example `UnorientableShape`, `NotClosed`), open-boundary edges, and loose wireframe edges, each tied to the entity ids the rest of the tool uses. Hovering an issue row highlights it in the viewer. It is read-only and repairs nothing, and it is an explicit action rather than something run on open (the analyzer alone takes about 9 s on a 2.3 MB STEP file).
- **Nastran `.bdf` import.** Bulk-data decks open as a triangulated boundary through meshio++ (routed as the `nastran` format), including the Gmsh-style decks this extension itself exports, which carry no `BEGIN BULK` line and are normalised on read. `.bdf` is an ambiguous extension, so opening one shows a status note saying it is assumed to be a Nastran mesh.
- **Probe harness.** `npm run probe -- <entry.ts>` bundles a TypeScript entry against the real WASM kernels and runs it under Node, so live-kernel findings can be reproduced instead of living in throwaway scripts. The Node/CJS bundling recipe is now shared in `scripts/nodeBundleConfig.mjs` by the extension, MCP server, kernel worker, screenshot fixtures and the probe runner.

### Changed

- **Relicensed from `GPL-2.0-or-later` to `GPL-3.0-or-later`.** `LICENSE` now carries the verbatim GPLv3 text, and `package.json`, `package-lock.json`, the README's Licensing section, the docs footer and the PR template match. Nothing bundled today requires more than `GPL-2.0-or-later` (Gmsh's own licence is still compatible with either); the change is made ahead of the "Build and bundle an OpenSCAD WASM port" roadmap item, because a real OpenSCAD build links CGAL (GPLv3-or-later / LGPLv3-or-later) and/or Manifold (Apache-2.0, GPLv3- but not GPLv2-compatible), which forces a `GPL-3.0-or-later` floor. Doing it now avoids a second licence change when that dependency lands. Versions already released remain available under `GPL-2.0-or-later`.
- **meshio++ upgraded from 10.21.1 to 16.7.0.** Integer point and cell data arrays now arrive from the WASM as `BigInt64Array`, which would silently break region-to-Parts correlation and integer colour fields if left unconverted, so they are converted on read. meshio++'s new native header-only metadata scan under-reports regions and data arrays for MED, CGNS and GiD files, so those three read metadata from a full read instead.
- The mesh handoff manifest now states plainly whether boundary coverage was checked. Physical-group coverage is reported as unavailable for mesh-format sources, and manifest notes are reported as warnings.

### Fixed

- `getGmshVersion` always returned "Gmsh version unavailable", because gmsh-wasm returns `option.getString` as an object rather than a bare string; both shapes are now read. Nothing consumed it yet (handoff manifests use build-stamped package versions), so no exported output was ever wrong.

### Documentation

- `doc/roadmap.md` is restructured into upkeep, ready work, probe-gated items grouped by area, and strategic bets. It gains a meshing-library review (MMG remeshing, meshio++ field transfer, untapped Gmsh features), a kernel-capability review, an ecosystem review, a note on what the relicense unlocks, and about thirty new evidence-backed items; the OpenSCAD WASM port replaces the old "Bundling `openscad-wasm`" Non-goal, and the CGAL Non-goal is reworded since its licence reason no longer applies.
- Two stale entries in the Known limitations list are corrected: hidden-line removal exists through **Export Technical Drawing**, and tessellation runs in the forked kernel worker, not in the extension host.

## [3.2.0] - 2026-09-23

### Added

- **Owned FE-mesh jobs.** The webview assigns one request UUID per Generate/Export; the extension host and the standalone MCP server attach stable owner/request IDs to the serialized kernel queue. Cancelling removes only that owner's queued work or terminates only its active worker call.
- **Durable mesh execution receipts.** Queue-managed `export_mesh` writes an atomic, versioned receipt before dispatch and exposes owner-checked `cad_job_status` / `cad_job_cancel`. After a restart, a receipt with no live kernel record reports `uncertain` and is never replayed automatically.
- **Versioned mesh handoff manifests** produced by the mesh export path.

### Changed

- The FE Mesh panel's Cancel button is hidden when there is nothing to cancel, and the mesh action row stays usable in narrow panels.
- A cancelled mesh export no longer writes its output file.

### Fixed

- The packaged `.vsix` now contains only CAD runtime assets.

## [3.1.0] - 2026-09-23

Eleven items closed, all headless-side or additive, plus two correctness fixes to how the kernel and the sidecars behave under concurrent access — no sidecar schema changes, no breaking MCP changes.

### Added

- **Meshing preparation tools.**
  - **Mesh-aware surface tessellation export** (`export_tessellated_stl`, and Export ▸ STL ▸ *Mesh-aware…*): derives the B-rep tessellation's linear deflection from a downstream target cell size instead of the viewport, and reports the sampled chordal error against the requested tolerance.
  - **Mesh size and memory budget preview** (`estimate_mesh_budget`, and a readout in the FE Mesh panel): a calibrated element-count/memory estimate from real volume/area, before you generate.
  - **Narrow-gap and passage resolution preflight** (`analyze_passages`, and a Passages panel under Advanced ▸ Analysis): finds annular passages between coaxial cylinders and thin slots between facing planes, reports cells-across against the requested size, and can apply a suggested local size as a Part.
  - **CAD-to-mesh deviation map** (`measure_mesh_deviation`, and a *Deviation* button in FE Mesh): samples distance from the CAD tessellation to the generated mesh boundary in both directions, with per-face failures and an optional PLY export carrying the distance field.
- **Drawing-sheet settings and reusable templates.** Title block fields (author, drawing number, revision, material), a `template`/`libraryPath` pair on `export_drawing_sheet`, `save_sheet_template`/`list_sheet_templates`, and a small webview form replacing the sheet export's two quick-picks.
- **Batch export** (`batch_export`, and a *Batch Export…* command): exports many files to one target in one run, with a per-file result row — a bad file becomes a failed row, never an aborted batch — and a read-only report panel.
- **Simulation handoff manifest** (`export_mesh {manifest: true}`, a *Handoff manifest* checkbox in FE Mesh, and `check_handoff_manifest`): a receipt beside a mesh export recording the source and edit-history hashes, resolved Part→physical-group mapping, boundary coverage, Kratos SubModelPart sizes, and the kernel versions used, so a later call can tell whether the export has gone stale.
- **Preparation report bundle** (`generate_prep_report`, and a *Preparation Report…* command): a self-contained HTML (plus JSON) report assembling mass properties, BOM/hole table or mesh health, mesh quality, deviation, passage findings, budget-vs-actual, and the handoff manifest — each section filled by the same tool an agent would call directly.
- **Dependency and format compatibility corpus** (`npm run compat`): a table-driven suite covering every import format, every meshio export writer, and known upstream limitations, plus a packaged-extension content check (`npm run compat:vsix`) now run in CI.

### Changed

- **Kernel jobs are now scoped to their owner** (a document tab, an MCP request, or a batch run). Cancelling one no longer risks killing another's in-flight kernel call; a queued-but-not-yet-sent job is dropped without ever reaching the kernel. There's a per-call timeout and a `cadPreview.kernelTimeoutMinutes` setting.
- **External sidecar/source changes while you have unsaved local edits now prompt** ("Reload from disk" / "Keep mine") instead of silently overwriting whichever side wrote last. A source-file replacement with unsaved edits pending prompts the same way instead of reloading unconditionally.

### Fixed

- **`compat:vsix`'s first run found two packaging leaks**: `scripts/reinstall-local.sh` and roughly 1,200 stray `.opencode/**` files were being included in the packaged `.vsix`. Both are now excluded.

## [3.0.0] - 2026-09-21

A ground-up redesign of the viewer's chrome. No CAD, meshing, MCP or file-format behaviour changed — every sidecar, tool and export reads and writes exactly what it did in 2.7.0 — but nearly everything you look at is different, and one control moved (see **Changed**), which is why this is a major version. It also covers the `2.7.1` version bump that was never released.

### Added

- **Status bar.** A full-width strip along the bottom of the window: **kernel readiness** (`OCCT ready · Gmsh ready`), entity counts (`36 faces · 98 edges · 64 points`), the generated FE mesh (`mesh 10,000 el · min SICN 0.412` — hover it for the node count) and the live cursor position on the model (`x 110.18  y 31.75  z 51.29 mm`, following the Units dropdown). Kernel readiness is inferred from calls, so a document that never needs a WebAssembly kernel — a plain STL open, say — honestly reads `Kernels idle`; a kernel shows *ready* only after a call that needed it has succeeded, and goes back to idle if the worker is cancelled or restarts.
- **Document chip.** The menu bar shows the open file, a format badge and, when the document has edits not yet saved into the source file, a dot and the count (`3 unsaved edits`).
- **Selection pill.** Selecting an entity shows a one-line summary (`face-0 · planar · 8,119.27 mm²`) with the full fact rows behind a disclosure arrow.
- **An icon on every sidebar section**, and line glyphs on the toolbar, dock and section headers, all theme-adaptive.
- **Components search.** The filter box is behind a search button in the header; Escape closes it and clears the filter. Assembly rows show how many solids they hold.
- **Edits count badge** beside the section title, so the history length reads while the section is collapsed; the FE Mesh header shows the element count once a mesh exists.
- **Preset highlighting.** The Coarse / Medium / Fine button nearest the current element size reads as selected.

### Changed

- **The sidebar is reorganised.** The four sections that edit the document (Components, Parts, Edits, FE Mesh) stay at the top; the read-only analysis sections and the two library sections fold into one collapsible **Advanced** group. The default sidebar width grew from 220 to 272 px.
- **Parts rows are compact:** swatch, name, a `1 · 0 · 0` count and an eye. The assign (＋) and delete buttons appear when you hover or focus a row, and entity lists start collapsed. **A part's target mesh size is no longer edited in the Parts panel — use FE Mesh › Part sizes.** The stored value is unchanged.
- **FE Mesh layout.** A full-width Generate button; the element-size readout above the slider; presets as a segmented control; Engine and Preset side by side; and the export row (format · unit · Export) closing the panel. Part-size fields are plain text fields, so `4.0231` reads `4.02` rather than following the OS locale.
- **Toolbar and dock.** The toolbar was inheriting the browser's 16px font and is now sidebar-sized, with a divider between the plain buttons and the menus. The floating dock is one compact row with icon navigation, text-only display modes and the collapse control at its end; the controls used less often sit behind a **⋯** popover.
- **A selected face keeps its Part colour** with a subtle tint; it used to turn lilac because the accent glow was added at full strength.
- **Colours follow your VS Code theme** throughout the chrome; only the model's own colours come from the separate scene palette.

### Fixed

- **Three view-control elements rendered even when they should be hidden:** the construction-plane midplane row and the Colour-by-field group and legend. An author `display` rule beat the `hidden` attribute, so they showed for every document instead of only when applicable.

## [2.7.0] - 2026-09-20

### Added

- **Saved view bookmarks.** Named camera bookmarks (orientation, display mode, clip plane) persist per document in `<model>.view.json`; save, restore, replace, rename, and delete them from the View menu.
- **Reusable meshing presets.** Named `MeshOptions` bundles with explicit units and a pinned engine (`save_mesh_preset` / `list_mesh_presets` / `apply_mesh_preset` MCP tools plus a Saved presets section in the FE Mesh panel), backed by a bundled starter library (`mesh-presets/starter-presets.json`).
- **Measured mesh-refinement comparison.** New `compare_mesh_refinement` MCP tool meshes the same model at several explicit sizes and compares cost vs quality (nodes/elements, elapsed time, quality summary, TSV output) before choosing one via `applyIndex`.

## [2.6.0] - 2026-09-20

Closes the last two Tier 1 roadmap items: all of Tier 1 is now empty, so the tier is dropped from `doc/roadmap.md` per its own rule.

### Added

- **Resizable sidebar.** A drag handle (also a keyboard-operable `role="separator"` button: ArrowLeft/Right step, Home/End jump) resizes the sidebar between 176 and 420 px; the width persists per document in `<model>.view.json` (`sidebarWidth`, omitted at the 220 default so untouched sidecars stay byte-stable).
- **View-controls placement.** The floating control bar is centred over the 3D canvas instead of the whole editor pane (the old position covered the sidebar's bottom panels at ordinary window widths), capped to the app region with row-wrapping at narrow editor sizes.
- **Keyboard usability.** Dropdown menus gain roving ArrowUp/Down/Home/End navigation and Escape closes while returning focus to the trigger; every icon-only control gets a screen-reader `aria-label`; Parts/Variables/plane inline renames commit on Enter and cancel on Escape — which also fixed a real defect where the planes rename's Escape path committed the half-typed value anyway.
- **GitHub issue and PR templates** (closes #30). Bug/feature forms carry the contributing guide's fields (VS Code/extension/OS, format + size, repro steps, a non-confidential fixture) and a "what were you doing?" surface selector; the PR template mirrors the repo's verification and docs-sync conventions.
- **Roadmap-citation gate.** `npm test` now fails on a new bare-ordinal `roadmap item N` citation (`src/docRoadmapRefs.ts`); every existing positional citation was rewritten to carry the feature name.

### Changed

- **`decompose_to_primitives` tool description** now names the feature and issue #34 instead of a roadmap item number.
- **`mcp:smoke` hardening.** The defeature block's ambient WASM-abort-prone calls now go through the established `callWithCleanRetry` convention (a read-only no-op-reset variant for `load_model`).

## [2.5.0] - 2026-09-18

### Added

- **Standard-parts thumbnails.** Search results in the Standard Parts panel now show a 48 px thumbnail beside the part text, fetched lazily by the host and delivered as `data:` URLs. Text stays the fallback; the checksum-verified STEP download path is untouched.
- **Author profiles on a named construction plane.** Circle/rectangle/polygon profile forms gained a Plane picker: choose a `plane-N` and the sketch is placed from the plane plus in-plane offsets (and rotation for rectangle/polygon). Changing a plane moves everything referencing it; deleting one freezes last-good caches.
- **Per-band operation-preview colouring.** The draft op's own produced faces now read distinctly from retained context: two-tone per intent (bucket faces saturated, context desaturated grey) with a status-line legend.
- **Volume and point selection predicates.** `Select ▾` filters now cover all four pick modes: volumes (`Size ≥/≤`, `Center ±X/±Y/±Z`, `Largest/Smallest N` by bbox volume) and points (`Near XY/XZ/YZ`, `Near selection`, `In selection box`).
- **Zoom to selection.** `Select ▾` grew a Zoom to selection button plus a `cad-preview.zoomToSelection` command, framing the current selection in the focused pane.
- **Bounded assembly interference checks.** `check_interference_all` (and the Clash panel's Check-all) accept `maxPairs`/`maxBooleans` budgets; pairs past the budget return as `unchecked` placeholders that are never reported as clash-free.

### Changed

- **Minimum supported VS Code engine raised to `^1.137.0`** to match `@types/vscode`.
- **Dependency updates.** `three`, `three-mesh-bvh` 0.9.15, `zod` 4.6.5, plus dev-dependency refreshes.

## [2.4.0] - 2026-09-17

Closes two more Tier 1 roadmap items — clip-cap visibility tracking and save/reopen/recovery regression coverage — plus assembly-tree group rows and a generated SVG icon set.

### Added

- **Clip caps follow visibility.** Hiding or isolating a Part (or a Components-tree/assembly group) now rebuilds the stencil-buffer cross-section instead of leaving a stale cap painted; mesh/color overlay toggles ride the same coalesced path. Target collection uses `traverseVisible` so a hidden ancestor's whole subtree is excluded. Covered by new `clip V1–V3` pixel cases in `test:webview`.
- **Assembly-tree group rows select and hide their descendant solids.** Clicking or eye-toggling a synthetic `Assembly N` header expands to its descendant `solid-N` leaves instead of doing nothing.
- **Save, reopen and recovery regression coverage.** Twelve new integration cases in a real VS Code host drive the Ctrl+S join, modal cancellation, a second save (watermark `1→2`, one-deep `.bak`), reopen stability (with a forged-watermark double-apply control), Save As copy + cross-format refusal, revert-to-watermark, hot-exit backup round trip, source-write and watermark-write failure injection with rollback + retry, dirty-sidecar pre-check refusal, save-time Part/annotation rebinding, and STL save-in-place.
- **In-memory `vscode` stub for unit tests** (`src/vscodeStub.ts`, vitest-only alias) with headless `customBackup` coverage — no unit test had ever imported `vscode` before.

### Changed

- **Toolbar/panel icons are generated SVG** (theme-adaptive, `currentColor`-based) instead of hand-maintained sources.
- **Save hardening.** Both bake paths fail fast on a dirty edits sidecar before any write or modal, and roll the source back to its pre-save bytes when the watermark write throws after the source was rewritten — the pair agrees again instead of double-applying on reopen; the documented recovery is simply saving again.

## [2.3.0] - 2026-09-15

Closes the roadmap Tier 1 tier: headless mesh inspection, hole-to-hole axis distance, plus the hole table, starter macros, drawing sheets, SVG import, CSG extrudes, and distance-graded mesh sizing.

### Added

- **Multi-view drawing sheets.** File ▸ Export Drawing Sheet… and the MCP tool `export_drawing_sheet` place several views (default front/top/right/iso) on one SVG or DXF sheet at a shared scale, orthographically aligned per first-angle (ISO, default) or third-angle (ASME) projection, inside a frame with a title block. `paper: "fit"` sizes the sheet to the content at 1:1 (or an explicit `scale`); a named ISO paper size (A4–A0) picks the largest ISO 5455 standard scale that fits. A pinned annotation is drawn once, in whichever orthographic view shows it at true length.
- **Headless mesh mass properties, inspect and measure.** `get_mass_properties`, `inspect`, and `measure` now serve STL/OBJ/PLY/glTF headlessly via a shared triangle integration (volume/area/centroid/`watertight`, raw file coordinates) — no analytic parameters, no moments of inertia. `load_model` returns a `meshEntities` inventory with discoverable `mesh-component-N` / `mesh-triangle-N` / `mesh-vertex-N` ids (deliberately not the webview's `node-N` object ids) and warns when pending mesh edits are not baked in. `measure_exact` stays B-rep-only.
- **`axisDistance` on `measure_exact`.** For two cylindrical faces, the shortest infinite-axis separation (hole-to-hole spacing) is reported alongside the finite-surface clearance — pure vector math over the already-verified cylinder accessors, zero new kernel surface.
- **Hole table / feature schedule.** New `generate_hole_table` MCP tool: one row per (diameter, axis-direction) group of cylindrical faces with the nearest standard designation and signed delta, plus a TSV string for spreadsheet handoff.
- **Bundled starter macro library.** `macros/starter-library.json` ships `spring`, `bolt-circle-flange`, and `hex-bolt` parameterized starters, served when `libraryPath` is omitted; the interactive Macros panel lists the bundled rows read-only.
- **SVG import.** File ▸ Import SVG… and the `import_svg` MCP tool parse `<path>`/`<rect>`/`<circle>`/`<ellipse>`/`<line>`/`<polyline>`/`<polygon>` with full ancestor-transform composition into `addPolyline` ops; multi-loop selections build one holed face via `addSurfaceFromLines`.
- **OpenSCAD `.csg` extrude coverage.** `polygon`/`square`/`circle` profiles with `linear_extrude` (incl. centered, twist/scale refusals) and `rotate_extrude` (full/partial angles) now build instead of skipping with a warning.
- **Distance-graded mesh sizing anchored on a Part.** `Part.meshGrading` (`sizeAtWall`/`sizeFar`/`distNear`/`distFar`) drives a Gmsh `Distance`+`Threshold` field pair (B-rep sources only), composed with per-part `meshSize` under one `Min` background field.

### Fixed

- **Technical drawings with pinned annotations were misaligned.** `export_technical_drawing`'s hidden-line engine returned coordinates in a model-centred frame while the dimension-glyph renderer worked in world coordinates, so a pinned dimension's glyph was offset from the geometry it measured by the model's own bounding-box centre. Fixed as part of the multi-view sheet work, since a sheet needs every view in one shared frame to align them at all.
- **DXF technical drawings and silhouettes were mirrored vertically** when opened in a real (Y-up) CAD viewer — every coordinate was written with the wrong sign for DXF's Y-up convention.
- **A raw OCCT exception pointer (no message text at all) could escape the kernel-fault detector unwrapped**, leaving the WASM singleton corrupt with no reset and no actionable error. `isOcctWasmAbort`'s vocabulary (and its siblings in the Gmsh/meshio++/fTetWild services) now also recognizes a bare all-digit exception message.

## [2.2.0] - 2026-09-10

### Changed

- **Dependency updates.** `@meshioplusplus/wasm` 10.20.2 → 10.21.1, `vitest` 4.1.11 → 5.0.0, `@types/node` 26.4.0 → 26.5.0, `@types/vscode` 1.134.0 → 1.136.0, `playwright` 1.62.1 → 1.63.0. Minimum supported VS Code engine raised to `^1.136.0` to match `@types/vscode`.

There are no user-facing changes in this release.

## [2.1.0] - 2026-09-10

Closes Tier 0 in full (mesh save-in-place + headless `save_model`) and adds the interactive counterpart of primitive recognition/decomposition.

### Added

- **Tier 0 Phase 3 — mesh save-in-place + headless `save_model`.** STL/OBJ/PLY now offer their own format first in File ▸ Export… as a confirmed save-in-place (modal data-loss confirmation, temp sibling + rename, one-deep `<model>.bak`, `bakedThrough` watermark with history preserved; the webview's mesh replay consumes only the tail after the save point, so no double-apply; glTF stays excluded since its exporter only emits binary `.glb`). Headless gains a `save_model` MCP tool (STEP→STEP, IGES→IGES, BREP→BREP only — mesh/meshio/CAD-text refused): bakes the unbaked op tail into the source itself, keeps the full history with the watermark, leaves a `.bak`, and rebinds Part/annotation ids across the save. Every other writer still refuses the source via `assertNotSourcePath`.
- **Primitive-recognition panel.** The interactive counterpart of `recognize_primitives` / `decompose_to_primitives` (previously MCP-only): a new Primitives sidebar section classifies B-rep solids with candidate type + fit residual, applies the emitted variable-bound ops onto `EditsModel` (undoable op-by-op), and exports the result to STEP/IGES/BREP or saves the emission as a macro. Unrecognized solids report their face inventory with a reason — facts only, never a guess. Zero kernel work (both pipeline functions were already `Pipeline` keys).

### Fixed

- **Dependabot alerts for hono and js-yaml** resolved via overrides.
- **Roadmap item numbering** updated for clarity and consistency.

## [2.0.0] - 2026-09-09

The major bump marks Tier 0: documents are now genuinely editable — the read-only invariant is narrowed to "never written silently" (every source write stays an explicit, confirmed action). All four Tier 2 headless↔interactive symmetry items also close in this release.

### Added

- **Editable documents (Tier 0, Phases 1–2).** Picking the source's own STEP/IGES/BREP format in File ▸ Export… is now a confirmed write back to the open document, and `Ctrl+S` bakes the unbaked op tail into it. A `bakedThrough` watermark on the edits sidecar keeps the full history visible while replaying only the tail; undo/remove/jump refuse to cross the save point, `File: Revert File` drops back to the watermark, Save-As copies source + sidecars, and hot-exit backs up both. Part/annotation ids are rebound across the save via a two-byte replay. Headless is unchanged (`assertNotSourcePath` still refuses). Mesh-format in-place save stays a later phase.
- **Mesh-operations panel for meshio sources.** The FE Mesh panel grew a Mesh ops section driving the existing `runMeshioOps` pipeline entry (clean/decimate/smooth/subdivide/refine/agglomerate/convertCells, one per Run) over VTK/MED/CGNS/… sources, writing a new file in the source's own format. No new kernel surface.
- **`inspect_meshio_fields` MCP tool.** Headless per-array facts (name, point/cell location, component width, finite-only min/max, NaN count) for meshio++ sources — summaries only, never raw values; multi-component arrays report their width. Read-only.
- **`pin_annotation` MCP tool.** Headless create + delete over the annotations sidecar (fail-fast structure, accept-and-warn anchors incl. mesh `node-N` ids) — closes end-to-end headless dimensioned drawings via `export_technical_drawing`.
- **BOM "Copy" button.** Parts-header action copying one TSV row per part (via a new `bomRequest` round trip over the existing `computeBom` kernel surface), enabled only for B-rep sources with ≥1 part.
- **Clash panel.** Part-vs-Part interference checks (single pair + check-all over `checkInterference`/`checkInterferenceAll`) as a sidebar section over the `massPropertiesRequest` message shape. Zero kernel work.
- **Mesh auto-decimate.** `check_mesh_health`/`promote_mesh_to_brep` accept `autoDecimate` for meshes over the 50,000-triangle ceiling (meshio++ quadric edge-collapse to ~1,000 triangles, resampling stated in the response, never silent); degenerate heals are reported/skipped, never promoted as wrong solids.
- **Defeature op.** Remove a recognized feature (fillet band, chamfer) by face selection via `BRepAlgoAPI_Defeaturing`, healing the solid behind it — B-rep only, topology-changing.
- **Hex-boundary region correlation.** `convertToStlBoundaryWithRegions` triangulates quad boundaries (verified provenance-preserving) instead of bailing to the plain path, so hexahedral volumes keep their region→Parts correlation.

### Fixed

- **`repair_mesh` unit tests now cover the stored-options pipeline arg** (the 5th `repairMesh` parameter never made it into the assertions — the only CI failure on the release branch).
- **OpenSCAD `.scad` conversion resolves relative paths** (a live-binary run caught argv carrying a relative caller path while `cwd` was already the source dir, so every relative `load_model` failed to open the input).

## [1.13.0] - 2026-09-06

### Added

- **Wrap sketch onto cylinder/cone (`wrap` edit op).** Develops a flat sketch face onto an analytic cylinder or cone target (true surface development — length-preserving, not projection), then thickens it symmetrically along the surface normal. Three variants: **Standalone** appends the wrapped shell as a new solid, **Emboss** fuses it into the target volumes, **Engrave** cuts it out. Available in the Edits panel's feature composer, through `apply_edit_ops` / `run_parametric_script` for agents, and recorded in the op history with per-op replay outcomes and classification buckets like every other topology-changing op (B-rep only).
- **Loft guide rails (`guides` on the `loft` op).** A loft between two closed sections can now be steered by a guide-rail wire — captured in the Edits panel with **Set rail** on one or more Line-mode edges, or passed as `guides: edgeId[]` through `apply_edit_ops` / `run_parametric_script`. The rail's lateral deviation from its own endpoint chord offsets resampled intermediate sections, which are then lofted through the same `ThruSections` builder as an unsteered loft. This is deliberately **not** the kernel's own rail wiring — `BRepOffsetAPI_MakePipeShell`'s guide API is unreachable in the bundled OCCT WASM build — so it is named as a resampling fallback everywhere it appears (the op docs, the panel row, the history label's `+rail` suffix) rather than presented as a kernel feature. Scoped to exactly two closed sections and no wall thinning; the rail's edges are never consumed and stay in the model, like a sweep's path. B-rep only.

## [1.12.0] - 2026-09-06

### Added

- **New Blank Model button in the Models view toolbar.** The Models view title bar now offers **Open…**, **Refresh**, and **New Blank Model…** — starting an empty session no longer requires an empty workspace (the welcome-view link), the Command Palette, or the webview File menu. Both `cad-preview.open` and `cad-preview.new` also gained explicit toolbar icons (`$(folder-opened)` / `$(new-file)`), since title-bar buttons without icons don't render inline. The creation flow itself is unchanged (save-first `.brep`, refuses to overwrite).

## [1.11.0] - 2026-09-05

### Fixed

- **Integration suite (`npm run test:integration`) no longer fails in CI.** Two independent harness defects, both fixed without touching product code: the test VS Code now launches with `--enable-unsafe-swiftshader`, because CI's GPU-less xvfb box left the webview's three.js renderer without WebGL2 — the webview module died before posting `ready`, so the blank-model `geometry` assertion failed with an empty log (`saw []`) rather than a real error; and the test window now opens with a workspace folder plus a fresh per-run user-data dir, because a window starting with no workspace at all never delivers `updateWorkspaceFolders` to the extension host (the call returns `true` yet no event ever fires), which flaked the Models-view case, while the previously reused profile accumulated dead workspace roots across runs.

There are no user-facing changes in this release.

## [1.10.0] - 2026-09-04

### Added

- **New Blank Model — start with no source file.** **File ▾ → New Blank Model…**, the `CAD Preview: New Blank Model…` command, and a second button in the Models view's welcome all create an empty `.brep` document and open it, so the Edits panel's whole creation vocabulary (primitives, 2D sketch profiles, bottom-up wireframe modeling, booleans, fillets, patterns) can be used from scratch rather than only on top of an existing model. A blank document is an ordinary B-rep document whose source is an empty compound: everything you author lives in the replayable `<model>.brep.edits.json` op-list exactly as it does for an edited STEP, and the CAD file stays read-only. It refuses to overwrite an existing file rather than blanking a model whose edit history would then replay against nothing. Export bakes the geometry into a standalone file.
- **Collapsible sidebar sections.** Every sidebar section — Components, Parts, Edits, FE Mesh, Mass Properties, Mesh Health, Region fit, Macros, Standard Parts — now has a chevron in its header that collapses it to just that header, independently, so the panel can be reduced to what you are actually using. Collapsing one of the two space-filling panels (Parts, Edits) hands its space back to the rest. The layout is remembered per document in the existing `<model>.view.json` sidecar (`collapsedPanels`, a purely additive field — an older sidecar restores exactly as before, and an untouched one stays byte-stable).

### Fixed

- **The Mesh Health and Region fit panels were visible for every source format**, including B-rep files where they have nothing to show. Both panels carried an unconditional `display: flex` rule, which beats the `hidden` attribute's effect, so the source-format eligibility check that was supposed to hide them was inert. They now appear only for a native STL/OBJ/PLY/glTF source, as documented.
- **An empty shape no longer crashes the OCCT kernel.** Handing a shape with no sub-shapes to `BRepMesh_IncrementalMesh_2` aborted the whole WebAssembly instance — a hard fault, not a recoverable error — leaving every later operation in that session failing until the extension host restarted. Tessellation now returns an empty result for such a shape instead. Reachable from any edit that reduces a model to nothing (a boolean that cuts the last solid away, or undoing past the last op that produced geometry), as well as from the new blank documents above.
- **The Region fit and Standard Parts panel headers rendered unstyled** — neither matched any rule in the stylesheet. All nine sidebar headers now share one class instead of a hand-maintained id list that had already drifted.

## [1.9.2] - 2026-09-04

### Fixed

- **`package-lock.json` no longer pins a nonexistent `ipaddr.js@1.9.2`.** The v1.9.2 version bump was applied as a blanket `1.9.1` → `1.9.2` text replacement, which also rewrote the only other place that literal appeared in the lockfile: the `ipaddr.js` entry and `proxy-addr`'s pinned dependency on it. That version has never been published (the registry goes 1.9.0 → 1.9.1 → 2.0.0), so `npm ci` failed with a 404 for every consumer and every CI job. The entry is back at `1.9.1` — the version its unchanged integrity hash always described; no dependency actually changed.

There are no user-facing changes in this release.

## [1.9.1] - 2026-09-04

### Fixed

- **Release job no longer loses the whole release to a Marketplace outage.** v1.9.0's `vsce publish` step failed on a transient HTTP 503 from `marketplace.visualstudio.com`, and because that step sat upstream of "Create GitHub Release", the tag was left with no release and no `.vsix` attached even though the build itself was fully green. The publish step now retries with backoff (matching the existing precedent for `update.code.visualstudio.com`), the PAT is passed via the `VSCE_PAT` environment variable instead of a `-p` flag so it never appears in the child process's argv, and the release step runs unconditionally on non-cancellation so a Marketplace hiccup can no longer cost the GitHub release.
- **`package-lock.json`'s embedded root-package version brought back in sync** with `package.json` — it had silently lagged one release behind since the v1.9.0 bump.

This release republishes v1.9.0's full changelog (below) unchanged; v1.9.0 itself never reached the Marketplace.

## [1.9.0] - 2026-09-04

### Added

- **Selector synthesis — persist a re-executable query instead of a positional entity id.** New `resolve_selector` and `synthesize_selector` MCP tools plus `targetQueries`/`targetQueryKinds` op annotations: a bucket query re-derives its producing op's recorded faces and re-matches them geometrically on every replay, a scene query filters/ranks the whole current model, and stale indices freeze instead of repointing (kind-tag guard) rather than silently resolving to the wrong entity. Parts carry the same mechanism (`Part.selector`, resolved on open and after every op-list change), and the Edits panel's extrude/revolve/shell/draft forms gained a **Pin query** row that synthesizes a query for the selected face through the same kernel path. Mesh sources replay on cached ids (no query resolution without exact topology), and queries are refused inside `repeat` bodies.
- **Rib feature op.** `rib` builds a thin-walled rib from an open spine sketch: wall extruded along `dir` until it meets the planar terminator `upTo` (plus one wall-thickness of embed so the contact penetrates for fusing), fused into the surrounding solids with debris-tolerant operand splitting, and the wall↔body junction blended at `blendRadius` (`0` = fuse only). `thin` is required and symmetric (`thinOuter` must be absent or exactly half, since an open wire has no inside/outside).
- **Extrude up-to-face terminator.** `extrude` accepts `upToFace` (a planar face) instead of `length`: the extrusion runs from the profile plane to the terminator plane along `dir`, derived with plain plane math (miss/parallel/non-planar skips gracefully). Thin-wall handling, start-cap identity, and bucket roles behave identically for both forms.
- **Loft smoothing.** `loft` accepts an optional strict-boolean `smoothing` through the shared loft-wires choke point (plain, open-band, and outer/inner-thin paths alike) — the only `ThruSections` knob with a measured effect in this build (`-0.64%` on the progressively-twisted 4-section fixture; continuity/parametrization/max-degree settings are accepted by the kernel but change nothing, so they stay unexposed). Omitted/`false` replays exactly like before.
- **Region pick + drill.** `extrude`/`revolve`/`sweep` take an optional `pick` narrowing which enclosed regions of a multi-region profile are consumed — region `0` is the outer boundary, `1..N` its inner loops in order: omitted (or `"outer"`) keeps the face as modeled with holes preserved, `"all"` (or any list containing `0`) fills every hole, and a list without `0` builds each picked inner loop as a standalone island body. Out-of-range indices skip with a diagnostic naming the loop count; an explicit `pick` refuses `thin`, and `loft`/`rib` reject `pick` at validation. The new `drill` op cuts the same picked regions through target solids — one prism per region down an explicit `dir` × `length`, subtracted from the targets. B-rep only, with a Regions row on the extrude/revolve/sweep forms and a Drill composer in the panel's Modify category.
- **Models activity-bar view.** A CAD Preview icon in the lateral bar lists every CAD/mesh file in the open workspace folder(s) — same routing rules, depth cap, and `.git`/`node_modules` exclusions as the headless `list_workspace_models` tool, over `vscode.workspace.fs` so it also works on Remote/SSH. Click a file to open it in the 3D viewer; the title bar offers the same **Open…** dialog plus **Refresh**, and file create/delete refreshes the tree automatically. With no folder open, or no models found, the view shows an **Open CAD File…** button instead.
- **Per-step generated screenshots for the tutorials.** The docs pipeline now tessellates each tutorial's cumulative op-list prefixes from `block.stp` (fused and finished bracket, patterned tools and finished flange, sketch/extruded/shelled enclosure, plus the finished bracket meshed at the FEA page's own size) and captures one shot per step — every tutorial step finally shows its own part instead of reusing the generic panel screenshots.

### Changed

- **`npm run docs:build` now also runs in CI** (one step after unit tests): the VitePress build is the only dead-link check over `doc/**`, which previously waited for the push-to-master docs workflow — a broken intra-doc link reached `master` before anything noticed. Deploy still lives in `docs.yml`.
- **New doc-coverage gate in `npm test`.** Every live op kind must now be named somewhere in `doc/**` (exact backticked/quoted token or `"op"` value — bare prose doesn't count), no op-position snippet may claim a removed kind (the rename-catcher), and the committed `doc/op-coverage-allowlist.txt` must contain no rotted opt-out. Its first run found a real gap (`rib` was documented nowhere user-facing) rather than passing clean.

## [1.8.0] - 2026-09-03

### Added

- **Thin-walled features.** `extrude`/`revolve`/`sweep`/`loft` accept an optional `thin` (total wall thickness) to build a thin-walled body — a tube, a hollow of revolution, a walled sweep or loft — instead of a filled one, plus `thinOuter` for how much of that wall sits outside the profile boundary (`0`, the default, grows it entirely inward; `thinOuter === thin` entirely outward; anything between straddles the outline). The profile's outline is offset into a band before the ordinary builder runs, so the result is an ordinary solid in every other respect; unlike a plain feature, a thin one does **not** consume its profile sketch, so the sketch stays available to reuse. A profile that already has a hole is refused rather than silently losing it, and a wall thicker than the profile's own narrowest half-width is skipped with an explanatory diagnostic. Both fields are ordinary numeric op fields a parametric variable can drive.
- **Open-profile (wire) operands for the same four ops.** `extrude`/`revolve`/`sweep`/`loft` can now build from a set of picked **edges** (`profileEdges`/`profileEdgeSets`) as well as a sketch face — closing the "closed face profiles only" limitation thin-walled features shipped with. A closed edge selection behaves like the equivalent face; an **open** edge chain (an open polyline's own segments, for instance) requires `thin` and produces a walled body whose ends are rounded off, since an open profile encloses no area to fill. The interactive panel gained **Set path** (sweep) and **Add section**/**Clear** (loft) capture buttons so the profile-vs-path and per-section ambiguity that a wire operand introduces can be resolved by clicking, the same way boolean operand A is already captured.
- **Three new narrative tutorials** under `doc/tutorials/` — building an L-bracket (primitives, booleans, fillets, holes), a shelled enclosure from a 2D profile sketch (extrude + shell), and preparing a part for finite-element analysis (naming regions, mesh refinement, exporting to Kratos MDPA) — each with numbered steps and a compiled, gated "Full operation list" block.

### Fixed

- **Three transitive dependencies carrying published high/moderate-severity advisories** (`fast-uri`, `nanoid`, `qs`, pulled in via `ajv`/`postcss`/`express`) bumped to their patched versions via `package.json` overrides; none of the three ship in the packaged `.vsix` (they're build/dev-time only), so this closes the alerts without any runtime behavior change.

## [1.7.0] - 2026-08-29

### Added

- **Explain the geometry under the cursor.** Hovering a face/edge/vertex shows a tooltip with its id and which edit ops mention it; selecting one opens an inspector card with the facts that actually apply to that shape — a plane gets its normal and a point on it, a circular edge its radius, and a row that would be blank is simply absent rather than empty. Right-clicking an entity offers **selection groups** built from the same predicate vocabulary the Select ▾ filters use — "same facing", "planar faces", "area ≥ this" — with each row's match count shown up front, and any group that would match only the entity you clicked omitted as pointless.
- **A macro library — saved, named, parameterized scripts.** A parametric script (the existing `{variables, steps}` document with its `repeat` loop and expression evaluator) can now be saved under a name and re-run later with different parameter values: `save_parametric_script`, `list_parametric_scripts`, and `run_saved_script` over MCP, plus a **Macros** panel that can save the ops you have already applied and re-run them with edited parameters. A script's own `variables` block *is* its parameter list — there is no second schema — and a macro that compiles to no ops is refused at save time rather than failing later against a real model. Running one pushes its ops onto the normal edit stack, so a macro is undoable and removable op-by-op exactly like a hand edit.
- **Hole Wizard — standard tapped and clearance hole presets.** ISO metric coarse/fine and UNC/UNF sizes, available as `list_standard_hole_sizes` and as a designation dropdown on the three hole ops that fills the existing radius/depth fields. Every diameter is in millimetres (imperial designations included, with the inch size carried separately), and each designation reports **two** diameters — tap-drill and clearance — as facts rather than one recommendation, since which applies depends on intent.
- **Camera-aware snapshots, and `hit_test` — the pixel → entity loop closed.** `render_snapshot` gained a 14-view vocabulary (six cardinal plus all eight isometric octants), an orbit offset from any of them, and an optional composite that stitches the tiles into one image rather than spending several. `screenshot_shape` frames a single entity — isolating it by default, because a face framed at its own scale usually puts the camera inside the parent solid. `hit_test` fires rays and reports the entity struck, with the point and (for a face) its normal: the inverse of `render_snapshot`, which previously had no counterpart. It runs host-side with no browser at all, so unlike the render tools it has no unavailable path.
- **2D technical drawings with hidden-line removal** (`export_technical_drawing`, and **File ▾ ▸ Export Technical Drawing…**) — feature edges with occluded runs dashed, in SVG or DXF, for B-rep *and* mesh sources. Visibility is computed exactly rather than sampled: under orthographic projection both an edge's depth and an occluding triangle's plane-depth are affine in the edge parameter, so each crossing is solved in closed form — there is no sample spacing to tune and no thin occluder to step over. This works on tessellated triangles and calls no OCCT hidden-line API, which is why it exists at all: that kernel machinery is entirely unavailable in this WebAssembly build.
- **Tolerance-band checks on exact measurements.** A pinned measurement can carry a nominal and plus/minus allowances, rendered as a real dimension in the 3D view — arrowheads, witness lines, the value — and baked into SVG/DXF exports (on a separate `DIMENSIONS` layer in DXF). `check_tolerance` reports the measured value, the signed deviation, and whether it sits inside the band, as facts rather than a pass/fail verdict.
- **Arbitrary clip planes, derived from geometry you can see.** The Clip group is no longer limited to X/Y/Z: **Face** clips along a selected planar face and **3 Pts** through three selected points, with a fourth `N` segment that keeps the derived normal selectable so you can flip to an axis and back without re-picking. A face's own outward normal points away from the solid, so the plane is oriented to keep the model rather than discard it — for a face on the outside of a part nothing is cut until you drag, which then sweeps inward from that face. Custom normals persist to `<model>.view.json`.
- **Live operation preview** — the result of an in-progress edit is shown before you click Apply, coloured by intent (green additive, red subtractive, blue wire/reference), with per-operation cancellation. A preview never enters the op stack.
- **GiD postprocess import and export** (`.post.msh` with its `.post.res` companion), including the first compound-extension route — `.post.msh` ends in `.msh`, which belongs to Gmsh, so file-type matching now prefers the longest registered suffix.
- **meshio++ capability adoption, phases A–C.** `check_mesh_health` gained meshio++'s own surface diagnostics per component, including **inconsistent winding** — a signal the existing analyzer structurally cannot see, since it sorts each edge's endpoints before counting and so reads two oppositely-wound neighbours as a clean manifold edge. The colour-by-field picker now disables a non-colourable array up front with its component count, instead of failing after the click. And a new `transform_mesh` tool exposes clean/decimate/smooth/subdivide/refine/agglomerate/convertCells as one declarative op list, with each step that cannot run reported and skipped rather than silently dropped.
- **Analytic surface parameters, and a per-solid primitive recognition report.** `inspect` now returns `surfaceParams` for a curved face — a cylinder's radius and axis, a cone's signed half-angle with its apex, a sphere's centre and radius, a torus's major/minor radii — all in world coordinates, verified against faces this codebase built itself and against a filleted edge (the case that stands in for imported STEP). `recognize_primitives` reports, per solid, the face inventory by surface type, a candidate primitive only when that inventory matches a signature *exactly* (so a filleted box correctly reports no match, not a wrong one), and a residual against the idealized shape. Facts only — nothing is reclassified.
- **Fit a plane, cylinder, or sphere to a region of a mesh** (`fit_mesh_region`) — the mesh-side analogue of primitive recognition, for scans and other geometry with no analytic surfaces at all. Growing a region from a seed point (a dihedral-angle gate loose enough to walk across a tessellated curve, capped by size) and least-squares fitting all three shapes, each published with its own residual rather than a single winner — a flat region genuinely is also fitted by an enormous sphere, and the simpler shape only wins when it fits well enough on its own terms.
- **Named, persisted construction planes.** A clip plane (from an axis preset, a picked face, or three picked points) can now be saved under a name, or one entered numerically, and reused later — including after closing and reopening the file. A plane stores its resolved point and normal rather than a reference to the face it came from, so unlike Parts and pinned measurements it is never re-matched after an edit; it simply stays where it was put. `set_plane` lets an agent record one headlessly, e.g. from `inspect`'s own reported normal.

### Changed

- **Mass properties now use OCCT's adaptive integration** rather than the fixed-order overload, which under-integrates B-spline-trimmed faces. Volumes and areas shift by up to ~0.02% on curved models (a box is unchanged to floating point); every consumer — `get_mass_properties`, `compare_models`' deltas, `check_interference`, mesh-health volume deltas, assembly-tree fingerprints — is affected identically.
- **The viewer draws only when something changed.** Idle with a static model it renders zero frames, instead of redrawing continuously; and an edit-driven rebuild no longer re-frames the camera when the new geometry still fits within the previous view, so the model stops twitching on every edit.
- **3D scene colours follow the VS Code theme.** Faces, edges, points, the grid, the background, selection and measurement accents, the FE-mesh and hidden-line overlays all track light/dark/high-contrast, where previously every colour was a constant tuned for a dark theme. Per-Part colours you have chosen are never overwritten.
- **Sidecar writes refuse to clobber an unsaved editor buffer.** If a `.edits.json`/`.parts.json`/`.annotations.json`/`.mesh.json` is open with unsaved changes, the extension declines to overwrite it and says which file and what to do, instead of silently discarding your edits on the next autosave. The guard fails open — a broken guard must not also break saving.
- **A rejected edit op now explains itself.** `apply_edit_ops` and the parametric-script tools report why an op was rejected, quoting the expected parameter shape for that kind, and suggest the nearest real op kind for a misspelling — but only for a genuine near-miss, since a confidently wrong suggestion is worse than none.

### Fixed

- **Colour-by-field could leave the previous field's colours on screen.** A failed field pick reset only the dropdown, not the overlay or its legend, so the viewport kept showing stale colours under a legend reading "None". The failure message also guessed among three possible causes; it now names the actual one.
- **Region → Parts correlation was silently skipped for hexahedral meshes.** A hex volume's boundary is quads, which the correlation path required to be triangles, so a two-material hex mesh imported with no Parts at all. The boundary is now triangulated with its provenance preserved.
- **Tolerance bands on pinned measurements were silently inert.** A copy step used internally by the Saved-measurements list dropped the band before it could reach the sidecar, so nothing pinned with a tolerance ever actually persisted or rendered one, despite every automated test passing.
- **A sixth control-panel group could grow wide enough to cover the sidebar and swallow clicks there**, caught while adding the construction-planes UI. The new controls now nest inside the existing Clip group instead.

### Internal

- **Two automated test harnesses, closing a zero-coverage gap.** `npm run test:webview` asserts against the real shipped viewer bundle in headless Chromium (panels, picking, overlays, export serialization, idle-frame behaviour, and framing invariants that catch a blank or wildly misframed viewport); `npm run test:integration` runs a suite *inside* a real VS Code, covering extension activation, command registration, the export quick-pick/save-dialog flows, and the external-change file watchers. Both run in CI. Every webview feature's write-up previously ended with "not exercised in a real session" — much less is F5-only now.

## [1.5.1] - 2026-08-28

### Added

- **5 new importable formats, closing a real export/import asymmetry**: Gmsh Mesh (`.msh`/`.msh2`), Abaqus (`.inp`), I-DEAS Universal (`.unv`), SU2 (`.su2`), and INRIA Medit (`.mesh`). The FE Mesh panel already wrote all five via Gmsh's own writer, but there was no way to reopen any of them — each is now round-trip-verified against the live meshio++ WASM. `.msh`/`.inp` are ambiguous extensions (also used by ANSYS/FreeFem) — CAD Preview assumes its own output format and shows a one-line status caveat on open.
- **8 new mesh export formats** reachable from the FE Mesh panel's export dropdown and the `export_mesh` MCP tool, none of which Gmsh's bundled writer can produce at all: VTK XML Unstructured (`.vtu`), HDF Mesh Format (`.hmf`), AVS UCD (`.avs`), COMSOL Mphtxt (`.mphtxt`), Netgen (`.vol`), FLAC3D (`.f3grid`), Well-Known Text (`.wkt`), and Flux (`.pf3`) — all bridged through meshio++, the same way MED/CGNS/XDMF already were.

### Fixed

- **A `.xdmf` file exported by CAD Preview could never be reopened.** The host used to stage only a source file's own bytes into meshio++'s virtual filesystem, so an XDMF's `.h5` companion (needed by the default "HDF" data format) was never found on import, always failing with `HDF5: could not open file`. Opening an `.xdmf` now locates and stages its referenced `.h5` sibling automatically. (A separate, pre-existing meshio++ limitation was found while fixing this — an XDMF whose mesh mixes cell types, which this extension's own meshing always produces, still can't be re-meshed after reimport; the file opens normally, only re-meshing it fails, with a clear error. This is upstream meshio++ behavior, not something this extension controls.)

### Changed

- **`kernelIpc.ts`'s host↔worker IPC wire format hardened.** An unrecognized typed-array type crossing the boundary (e.g. a `Float64Array`, meshio++'s own native array type) used to silently mismarshal as a `Uint8Array` of the wrong length instead of failing loudly; it now throws a clear error at the boundary. `NaN`/`Infinity`/`-Infinity` values now round-trip correctly instead of silently becoming `null`.

## [1.5.0] - 2026-08-25

### Added

- **DXF import and export** — the 2D drawing interchange format the CAM/laser-cutting/AutoCAD audience actually uses, at both ends of the pipeline. **File ▾ ▸ Import DXF…** reads a `.dxf` file's model-space `LINE` / `LWPOLYLINE` (bulge arcs sampled) / `POLYLINE` / `CIRCLE` / `ARC` / `SPLINE` entities into the existing sketch edit ops (B-rep sources only; blocks/INSERT/TEXT/DIMENSION/HATCH and paper space are skipped), and a new **File ▾ ▸ Export Silhouette DXF…** writes the silhouette outline as minimal model-space `ENTITIES` (`LWPOLYLINE` chains + `LINE` singletons) over the exact same segment list the SVG exporter serializes — so an SVG and a DXF of one view are geometrically consistent. The `export_svg_silhouette` MCP tool gained an optional `format: "svg" | "dxf"` param (plus `chainCount`/`lineCount` in the response) rather than a second tool.
- **Split view with per-pane cameras.** View ▾ now offers 1×1 / 1×2 / 2×1 / 2×2 viewport layouts over one scene — each pane its own orbitable camera, the orientation cube and gizmo following focus, selection/display modes/clip planes shared across all panes. Layouts and each pane's camera persist to `<model>.view.json`, so reopening restores exactly what you left.
- **Linked cameras across tabs** (View ▾): when enabled, orbiting/zooming one open CAD Preview tab drives every other open tab's camera in real time.
- **Query-based selection filters** (Select ▾): select faces by direction, planarity, area threshold, or largest/smallest N; lines by axis alignment, length, or longest/shortest N — with a seam-exclusion toggle and Select/Add buttons, instead of clicking entities one by one.
- **OpenFOAM case import** (`.foam` marker files) via the meshio++ bridge, and Kratos MDPA files with non-sequential node ids now load correctly (meshio++ ≥ 9.13).
- **Op-history scrubbing**: the Edits panel's history is now click-to-jump — applied ops render normally and redo-buffer ops render as dimmed pending rows; clicking any row moves the stack straight to that point in one step.
- **Five new MCP tools for agent workflows.** `list_workspace_models` walks a directory for CAD files and reports which sidecars each already has (a stateless discovery step that needs no kernel call at all); `check_interference_all` checks every Part against every other in one parse rather than one call per pair, with an axis-aligned bounding-box pre-filter and a `screenedByBbox` flag on pairs it separated without a real boolean; `generate_bom` emits one row per Part with volume, area and centroid, as TSV or JSON — volumes are deliberately **sum-of-parts**, so overlapping members each count in full, matching procurement convention; `render_ops_prefix` renders the model as of op N without mutating the edits sidecar, for bisecting which op broke something; and `measure_exact` gained `centreDistance` plus, for two planar faces, the angle between their normals and — when parallel — the perpendicular gap, with a `primary` field naming which of the two fits the pair's geometry.
- **Named views for silhouette export and snapshots**, shared from one vocabulary so an SVG and a snapshot of "the same view" genuinely agree.

### Changed

- **Mesh mass properties now warn when a mesh source isn't watertight**, since the computed volume may not be meaningful for an open surface.
- **Picking ignores hidden geometry** — clicks no longer land on entities hidden via a Part's eye toggle, Isolate, or an active FE-mesh overlay.
- **Edit replay outcomes are visible**: an op that silently skipped during replay (unresolved operands after an id shift, a fillet radius too large, …) is now marked ⚠ in the Edits history with a diagnostic and hint, surfaced as warnings by the MCP tools instead of looking like a quiet no-op.
- **Dense-mesh safety guard**: Boolean/hole operations on a webview-side mesh above ~150 k combined triangles are refused with guidance to promote to B-rep first, instead of freezing the UI.
- **Faster picking on large meshes**: kept-whole meshes (organic scans above the facet limit) build a BVH acceleration structure, turning raycasting from milliseconds to near-zero per move.
- **Document-derived text is sanitized** — meshio region/data-array names quoted in status lines, MCP warnings, and auto-created Part names are stripped of control/bidi/format characters and truncated, so a hostile file can't smuggle instructions through them.
- **`inspect` now reports `planeOrigin` for planar faces** (the plane's own origin, usable directly as `planePoint` for Split/Section/Mirror), alongside the existing normal.
- **Mirror rejects a zero-length `planeNormal` up front** (sidecar parse, MCP, and parametric scripts) instead of silently skipping during replay.
- Dependency refreshes: `@meshioplusplus/wasm` 10.x (OpenFOAM reader/writer, MDPA id preservation), `js-yaml` 4.3.1, dev-dependency group bumps.

## [1.4.0] - 2026-08-04

### Added

- **SVG silhouette export.** A new **File ▾ ▸ Export Silhouette SVG…** (and the `CAD Preview: Export Silhouette SVG…` command, and the `export_svg_silhouette` MCP tool) writes a 2D outline of the model as a vector drawing — from the view you're currently looking at, or from a named view (Front/Back/Top/Bottom/Left/Right/Iso). Works for every source with host-side geometry: STEP/IGES/BREP with edits baked in, plus STL/OBJ/PLY/glTF. 1 SVG unit = 1 model unit, so it prints 1:1, and the same mm/cm/m/in/ft conversion every other export offers applies here too. **It is an outline, not a dimensioned technical drawing** — there is no hidden-line removal, so interior feature edges that don't lie on a silhouette aren't drawn. (OCCT's hidden-line machinery is entirely unavailable in this WebAssembly build; the one remaining alternative was probed against the live kernel and produced a visibly worse drawing, missing holes and cutouts the shipped approach draws correctly.)
- **Compare Models, mesh health, and Mesh → B-rep promotion now support glTF/GLB**, the last format that was still excluded. `CAD Preview: Compare Models…` (and `compare_models`) can now diff `.gltf`/`.glb` against any other supported format, `check_mesh_health` reports on them, and `promote_mesh_to_brep` turns one into a real STEP/IGES/BREP solid. This is a new host-side glTF parser, cross-validated in the test suite against three.js's own loader — the same loader the 3D view already uses to display these files — which is what made hand-rolling it defensible after it was previously ruled out for lack of a way to validate it.

### Changed

- **Mesh health and promotion now refuse a mesh above 50 000 triangles** with a clear message instead of grinding to a halt. Both build one CAD face per triangle, which was always a risk for a large mesh and becomes a likely one now that glTF — a rendering format whose files are routinely far larger than hand-authored STL/OBJ/PLY — is accepted.

## [1.3.0] - 2026-08-03

### Added

- **STEP assembly structure.** The Components tree now shows a STEP file's real nested assembly/component hierarchy — matching how the file's author organized it — instead of always flattening every solid into one list; a source with no real assembly structure still falls back to the flat list as before. STEP export now also carries per-part names into the exported file's `PRODUCT` entities (per-label colors remain unsupported — confirmed non-functional in both directions in this OCCT build).
- **Standard Parts panel.** Search the hosted [step.parts](https://www.step.parts) catalog (fasteners, bearings, connectors, extrusions, …) and insert a result as a new STEP document with one click, from a new sidebar section — previously only available to AI agents via the `search_standard_parts`/`download_standard_part` MCP tools.
- **Align and Linear/Circular Pattern** edit ops, in the Edits panel's Assembly category.
- **Transform Gizmo.** Move/Rotate/Scale now show a draggable 3D handle that live-previews the edit before you click Apply, with optional **Snap to grid** / **Snap to points** (View ▾).
- **Import SVG…** (File ▾) traces a `.svg` file's paths into B-rep sketch polylines, ready to build into a surface or extrude.
- **A cancellable progress notification** for slow STEP/IGES/BREP loads (first open, or reopening after an external change) — clicking Cancel stops the result from being applied. Routine edits stay on the lightweight toolbar status line, since they're normally near-instant.
- **OCCT, Gmsh, and meshio++ now run in a forked child process**, both in the extension and in the standalone MCP server. A hung or crashed kernel operation no longer wedges the whole extension/server — it's killed and a fresh one takes over automatically for the next operation — and Cancel now genuinely interrupts a slow load instead of only discarding its result once it eventually finishes.

## [1.2.0] - 2026-07-31

### Added

- **Unit conversion on export, now everywhere it can be done correctly** — BREP, STL, OBJ, PLY, and glTF exports (and, separately, the FE Mesh panel's own Gmsh-format export: `.msh`, Kratos MDPA, VTK, and the rest) can now be scaled to mm/cm/m/in/ft on the way out, a real geometric transform applied to the exported file's coordinates, not just a display change. STEP/IGES exports deliberately stay native mm — this OCCT WASM build has no verified way to set those formats' own declared header unit, and shipping a file whose header disagrees with its geometry would be worse than not offering the option.
- **IGES unit detection** — the view-controls Units dropdown now auto-detects and selects an opened IGES file's declared unit, the same way it already did for STEP.
- **Compare Models now supports STL, OBJ, and PLY**, in addition to STEP/IGES/BREP — `CAD Preview: Compare Models…` (and the `compare_models` MCP tool) can diff any combination of these formats against each other, via new host-side parsers (glTF remains unsupported: a correct parser needs meaningfully more surface area than the others, with no realistic way to validate it against real-world exporter variety).
- **Exact-precision measurement** — a new "⟟ Exact" button next to a completed Distance / Edge Length / Radius measurement recomputes it against the true OCCT geometry instead of the displayed triangulation; also available headless as the new `measure_exact` MCP tool.
- **Best-effort entity-id rebinding** — a Part assigned to a face or edge now usually keeps pointing at the right geometry after a Boolean, Fillet, or feature-modeling edit applied elsewhere in the model, instead of silently losing that reference the next time the file reloads.
- **meshio++ import visibility** — opening a VTK/MED/CGNS/Exodus/XDMF/MDPA file now shows a status line (and a `load_model` warning via MCP) naming any named regions and data arrays the source file declares. Still geometry-only — nothing is converted into Parts or colourable data yet — but no longer silent about what's actually in the file.

### Fixed

- The MCP server (and its `render_snapshot` tool) no longer crashes outright on Node.js < 20. A routine Playwright dependency update started calling `process.exit()` at import time on older Node versions — not a catchable exception — so the server now checks the Node version before ever attempting that import, degrading gracefully instead.

### Changed

- Bumped `@meshioplusplus/wasm` to 9.9.0.

## [1.1.3] - 2026-07-30

### Added

- **Toolbar dropdown menus.** The toolbar had grown to ~21 controls in one strip; it's now three always-visible buttons (**Fit**, **Tree**, **FE&nbsp;Mesh**) plus four dropdowns — **View ▾** (Grid, Edges, Screenshot), **Select ▾** (selection mode + Point/Vol/Surf/Line), **Measure ▾** (measure mode + Distance/Length/Angle/Radius + Clear), and **Markup ▾** (markup mode + the six drawing tools, colour, Undo/Redo/Clear). A trigger stays highlighted while its mode is active, so you can still tell at a glance that Measure or Markup is live once the panel has closed. Measurement results moved to their own line below the toolbar.
- **A complete icon set.** Every remaining emoji (`▦ 📐 📷 ✎`) and unicode placeholder (`⊙ ＋ ↶ ↷`) is now a generated, monochrome SVG icon that tracks the VS Code theme — 41 icons in total, covering the toolbar, both tool pickers, the five Display modes, and the Parts/Edits/Variables/FE&nbsp;Mesh panel buttons. The Edits panel's 46 op buttons (Move, Box, Fillet, Boolean Subtract, and so on) are now real icons too, replacing their unicode placeholders.
- **Display modes** — five mutually exclusive whole-model rendering modes (Shaded, Wireframe, X-Ray, Hidden Lines, Flat), replacing the old standalone Wireframe toggle.
- **Markup annotations** — draw freehand/line/arrow/rectangle/circle review notes over the 3D view, with undo/redo and an eraser. Session-only, and baked into Screenshot exports.
- **Measurement tools** — distance, edge length, angle, and radius, shown as a live overlay in the view.
- **Mass properties** — volume, surface area, centre of mass, and moments of inertia for the whole model or a selected solid/face/edge.
- **Screenshot** — save the current view as a PNG from the toolbar, the File menu, or the `CAD Preview: Screenshot to PNG…` command.
- **Settings** — cross-document defaults under **CAD Preview** in the Settings UI: `background`, `showGridAndAxesOnOpen`, `upAxis`, and `defaultMeshSizePreset`.
- **Visualization and UX depth** — drag-and-drop to open, per-part isolate/hide plus a Components-tree filter, a live exploded-view slider, background/opacity controls, live clipping/section planes, FE mesh quality statistics, and an orthographic/perspective camera toggle.
- **Capped clipping planes.** The live clip/section plane now shows a real solid cross-section at the cut face instead of a see-through hollow.
- **Units handling** — the declared unit of a STEP file is detected and shown, and a display-unit selector (mm/cm/m/in/ft) rescales mass-properties and measurement readouts. Presentation only; stored geometry is unchanged.
- **Model comparison** — `CAD Preview: Compare Models…` diffs two B-rep documents and reports matched/added/removed solids with the centre displacement and volume delta behind each match.
- **meshio++ integration** — VTK/VTU, MED, CGNS, Exodus, XDMF, and Kratos MDPA files open as viewable boundary surfaces, and generated FE meshes can be exported to MED, CGNS, and XDMF (formats Gmsh's own writers can't produce). Geometry only — region names and field data are not preserved.
- **Hex-dominant meshing** — a third element shape alongside simplex and subdivided, producing a mixed tet/hex mesh.
- **Save / Load Preprocess** — bundle a CAD file and its sidecars into a single `.zip` and restore it later.
- **New MCP tools for agents** — `inspect` and `measure` (fact-only entity queries), `render_snapshot` (headless multi-view images), `get_mass_properties`, `compare_models`, `search_standard_parts` / `download_standard_part` (fasteners, bearings, and more from [step.parts](https://www.step.parts)), and `run_parametric_script` for declarative, re-runnable part scripts.

### Changed

- Default 3D meshing algorithm is now Gmsh's own Delaunay, after the wasm-stack-overflow bug that forced the Frontal workaround was fixed upstream in `@loumalouomega/gmsh-wasm` 0.3.0. Existing documents keep whatever is already saved in their `.mesh.json`.
- Bumped `@meshioplusplus/wasm` to 9.8.0, which closes two upstream gaps this extension previously had to work around: exporting a generated mesh to MED now preserves part names directly (no more MED-specific two-step), and exporting a 2D-dimension mesh to CGNS now produces a file that reads back correctly (it used to round-trip cleanly only for 3D volume meshes).

### Fixed

- The **File ▾** menu could not be dismissed by clicking its own icon — the click closed and immediately reopened it.
- Clicking away from an open menu no longer also acts on whatever is underneath; with markup mode on, that click used to draw a stroke.
- The measurement pick marker rendered at a fixed 1 world-unit size — massive and out of proportion on small (e.g. mm-scale) models. It now scales with the model, matching the existing point-mode vertex markers.

## [1.0.5] - 2026-07-19

### Changed

- Dependency maintenance: bumped `actions/setup-node` and `softprops/action-gh-release`, and added `package.json` overrides for `vite`, `fast-uri`, and `@hono/node-server`.

## [1.0.4] - 2026-07-18

### Added

- A "What's New" panel that opens automatically the first time you use the extension after an update, summarizing everything that changed since the version you last had installed. It won't show again until the next update; reopen it anytime via **CAD Preview: Show What's New** in the Command Palette (which always shows the full changelog).

## [1.0.3] - 2026-07-17

### Changed

- Dependency maintenance: bumped `esbuild`, `typescript`, `@types/node`, `@vscode/vsce`, `three` / `@types/three`, `vitest`, `three-bvh-csg`, and several GitHub Actions (`upload-pages-artifact`, `deploy-pages`, `upload-artifact`, `dependency-review-action`, `checkout`) to their latest compatible versions.

## [1.0.2] - 2026-07-13

### Fixed

- Adjusted gmsh-wasm handling in the esbuild config and `.vscodeignore` so the packaged extension bundles it correctly.

## [1.0.1] - 2026-07-13

### Fixed

- Marked `ws` as external in the esbuild config and adjusted gmsh-wasm initialization to fix packaging/runtime issues introduced in 1.0.0.

## [1.0.0] - 2026-07-13

### Changed

- First stable 1.0 release. Version and dependency bump; adjusted gmsh-wasm loading in `gmshService.ts` and fixed the MCP server's reported version.

## [0.9.0] - 2026-07-13

### Added

- Save/preprocessing improvements around the sidecar save pipeline (Save, Save As, Export flows).

## [0.8.0] - 2026-07-12

### Added

- **MCP server**: a standalone stdio MCP server (`dist/mcp-server.js`) exposing the load/edit/mesh/export pipeline to AI agents with no VS Code required — load models, apply edit operations, generate meshes, and export, all headless.

## [0.7.5] - 2026-07-08

### Added

- New automated screenshot-generation pipeline for documentation (`npm run docs:screenshots`), rendering the real shipped viewer DOM against live OCCT/Gmsh output instead of hand-captured images.

## [0.7.4] - 2026-07-08

### Added

- Top **File** menu (Open / Save / Save As / Export) with matching commands and keybindings (`Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+E`).

## [0.7.2] - 2026-07-07

### Added

- **Parametric variables**: named variables (e.g. `L = 20`) usable as expressions in edit-operation fields, with live re-resolution when a variable changes.
- Operation removal: a per-row control to remove a single op from the edit history without discarding everything applied after it.

## [0.7.0] - 2026-07-06

### Improved

- General meshing improvements to the GMSH-based FE meshing pipeline.

## [0.6.5] - 2026-07-06

### Added

- Redesigned Edits panel with **GEOMETRY** / **EDIT** top-level tabs (2D/3D subtabs under GEOMETRY) and 16 new modeling operations.
- Replaced emoji toolbar/panel icons with theme-adaptive, monochrome SVG icons that track VS Code's light/dark theme.

## [0.6.0] - 2026-07-03

### Added

- Meshing panel size controls (coarser→finer slider with bounding-box-derived default, Coarse/Medium/Fine presets) and a large-mesh warning.

## [0.5.6] - 2026-07-03

### Changed

- Meshing panel refinements: size controls and large-mesh warning follow-up.

## [0.5.5] - 2026-07-03

### Added

- VS Code Marketplace publishing step in the CI workflow.

### Fixed

- Documentation formatting corrections.

## [0.5.1] - 2026-07-03

### Added

- **FE meshing** via GMSH-WASM: generate finite-element meshes (nodes + triangles/tetrahedra) from the displayed model, shown as an overlay.
- Parts-preserving meshing (Gmsh physical groups) and multi-format mesh export, including Kratos MDPA.

## [0.4.0] - 2026-07-01

### Added

- **Non-destructive geometry editing**: transforms (move/rotate/scale/ mirror), booleans, fillet/chamfer, feature modeling (extrude/revolve/ sweep/loft), primitives, 2D profile sketches, and bottom-up wireframe modeling (points/lines/arcs → surfaces → volumes). Edits persist to a `<model>.edits.json` sidecar and are re-applied on every open; the source CAD file is never modified.

## [0.1.8] - 2026-06-30

### Added

- **Geometry parts**: assign volumes, surfaces, and lines to named parts by clicking in the view. Assignments persist to a `<model>.parts.json` sidecar.

## [0.1.5] - 2026-06-29

### Added

- View-manipulation panel (stepped rotate/pan/zoom, fit-to-view) and an orientation gizmo cube.
- VitePress-based documentation site.

## [0.1.2] - 2026-06-29

### Changed

- Updated the extension publisher id to `kratos-multiphysics`.

## [0.1.1] - 2026-06-29

### Added

- GitHub Actions workflow to build and package the extension (`.vsix`) for releases.

## [0.1.0] - 2026-06-29

### Added

- Initial release: read-only 3D preview for CAD and mesh files (STEP, IGES, BREP, STL, OBJ, PLY, glTF) inside a VS Code custom editor, using OpenCascade.js (OCCT WASM) in the extension host for B-rep formats and Three.js in the webview for rendering.

[Unreleased]: https://github.com/loumalouomega/CAD-Preview/compare/v4.4.0...HEAD
[4.4.0]: https://github.com/loumalouomega/CAD-Preview/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/loumalouomega/CAD-Preview/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/loumalouomega/CAD-Preview/compare/v4.1.1...v4.2.0
[4.1.1]: https://github.com/loumalouomega/CAD-Preview/compare/v4.1.0...v4.1.1
[4.1.0]: https://github.com/loumalouomega/CAD-Preview/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.47.0...v4.0.0
[3.47.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.46.0...v3.47.0
[3.46.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.45.0...v3.46.0
[3.45.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.44.0...v3.45.0
[3.44.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.43.0...v3.44.0
[3.43.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.42.0...v3.43.0
[3.42.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.41.0...v3.42.0
[3.41.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.40.0...v3.41.0
[3.40.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.39.0...v3.40.0
[3.39.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.38.1...v3.39.0
[3.38.1]: https://github.com/loumalouomega/CAD-Preview/compare/v3.38.0...v3.38.1
[3.38.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.37.0...v3.38.0
[3.37.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.36.1...v3.37.0
[3.36.1]: https://github.com/loumalouomega/CAD-Preview/compare/v3.36.0...v3.36.1
[3.36.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.35.0...v3.36.0
[3.35.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.34.0...v3.35.0
[3.34.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.33.0...v3.34.0
[3.33.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.32.0...v3.33.0
[3.32.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.31.0...v3.32.0
[3.31.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.30.0...v3.31.0
[3.30.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.29.0...v3.30.0
[3.29.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.28.0...v3.29.0
[3.28.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.27.0...v3.28.0
[3.27.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.26.0...v3.27.0
[3.26.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.25.0...v3.26.0
[3.25.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.24.0...v3.25.0
[3.24.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.23.0...v3.24.0
[3.23.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.22.0...v3.23.0
[3.22.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.21.0...v3.22.0
[3.17.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.16.0...v3.17.0
[3.16.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.15.0...v3.16.0
[3.15.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.14.0...v3.15.0
[3.14.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.13.0...v3.14.0
[3.13.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.12.0...v3.13.0
[3.12.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.11.0...v3.12.0
[3.11.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.10.1...v3.11.0
[3.10.1]: https://github.com/loumalouomega/CAD-Preview/compare/v3.10.0...v3.10.1
[3.10.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.9.0...v3.10.0
[3.9.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.8.0...v3.9.0
[3.8.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.7.1...v3.8.0
[3.7.1]: https://github.com/loumalouomega/CAD-Preview/compare/v3.7.0...v3.7.1
[3.7.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.6.0...v3.7.0
[3.6.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.5.0...v3.6.0
[3.5.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.4.0...v3.5.0
[3.4.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.3.0...v3.4.0
[3.3.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/loumalouomega/CAD-Preview/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.7.0...v3.0.0
[2.7.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/loumalouomega/CAD-Preview/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.13.0...v2.0.0
[1.13.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.9.2...v1.10.0
[1.9.2]: https://github.com/loumalouomega/CAD-Preview/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/loumalouomega/CAD-Preview/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.5.1...v1.7.0
[1.5.1]: https://github.com/loumalouomega/CAD-Preview/compare/v1.4.1...v1.5.1
[1.5.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.4.1...v1.5.0
[1.4.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.2.6...v1.3.0
[1.2.0]: https://github.com/loumalouomega/CAD-Preview/compare/v1.1.3...v1.2.0
[1.1.3]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.5...v1.1.3
[1.0.5]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/loumalouomega/CAD-Preview/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.7.5...v0.8.0
[0.7.5]: https://github.com/loumalouomega/CAD-Preview/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/loumalouomega/CAD-Preview/compare/v0.7.2...v0.7.4
[0.7.2]: https://github.com/loumalouomega/CAD-Preview/compare/v0.7.1...v0.7.2
[0.7.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.6.5...v0.7.0
[0.6.5]: https://github.com/loumalouomega/CAD-Preview/compare/v0.6.0...v0.6.5
[0.6.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.5.6...v0.6.0
[0.5.6]: https://github.com/loumalouomega/CAD-Preview/compare/v0.5.5...v0.5.6
[0.5.5]: https://github.com/loumalouomega/CAD-Preview/compare/v0.5.1...v0.5.5
[0.5.1]: https://github.com/loumalouomega/CAD-Preview/compare/v0.4.0...v0.5.1
[0.4.0]: https://github.com/loumalouomega/CAD-Preview/compare/v0.1.8...v0.4.0
[0.1.8]: https://github.com/loumalouomega/CAD-Preview/compare/v0.1.5...v0.1.8
[0.1.5]: https://github.com/loumalouomega/CAD-Preview/compare/v0.1.2...v0.1.5
[0.1.2]: https://github.com/loumalouomega/CAD-Preview/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/loumalouomega/CAD-Preview/compare/v0.1...v0.1.1
[0.1.0]: https://github.com/loumalouomega/CAD-Preview/releases/tag/v0.1
