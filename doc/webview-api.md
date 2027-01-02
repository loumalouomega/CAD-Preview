# Webview API

The webview runs in a Chromium browser context. These modules are bundled into `media/viewer.js` (IIFE) and have no access to Node.js APIs.

## Module Index

| Module | Responsibility |
| --- | --- |
| `src/webview/main.ts` | Entry point, VS Code API, message routing, UI wiring |
| `src/webview/dropdownMenu.ts` | Shared open/close/outside-click/Escape plumbing for the File ▾ and toolbar dropdown menus |
| `src/localeFormat.ts` | Active display-locale state + `Intl.NumberFormat` grouped/fixed formatters shared by webview display text (default `en-US`; seeded by `viewerDefaults.uiLocale`; unit-tested) |
| `src/webviewI18n.ts` | Webview string localisation: English-source catalogue lookup (`webviewStrings.en.json`/`.es.json`), exact keys + anchored `{n}` template patterns, DOM localiser (`localizeWebviewDom`, MutationObserver self-write guard) and `setWebviewLocale`; English renders source strings byte-identically, `viewerDefaults.uiLocale` switches `es` and back. Structural gate `webviewStrings.test.ts` |
| `src/webview/dockStats.ts` | Pure text formatters for the status bar and chip — entity counts, FE-mesh stats (full and the FE Mesh header's short `1,248 el`), live cursor position, and the chip's `N unsaved edits` (unit-tested; counts/quality follow the active display locale, cursor stays dot-decimal for pasting) |
| `src/uiGlyphs.ts` | Hand-authored `currentColor` line glyphs (chevron, search, eye, copy, trash, layers, …) for the sidebar, status bar and dock — deliberately separate from the generated `toolbarIcons.ts` (unit-tested) |
| `src/kernelActivity.ts` | Pure kernel-readiness rules behind the status bar's `OCCT ready · Gmsh ready`: which kernels each pipeline call touches, the state reducer, and the display text (unit-tested) |
| `src/webview/collapsiblePanels.ts` | The sidebar-section registry, its `.view.json` sanitizer, and the chevron wiring (partly unit-tested) |
| `src/webview/sidebarResizer.ts` | The sidebar's width clamps and its drag/keyboard resize handle: `--side-width` on `<body>` is the single shared fact `#side{width}` and `#view-controls`' centring both read (partly unit-tested) |
| `src/webview/viewer.ts` | Three.js scene, camera, rendering, orientation + transform gizmos |
| `src/webview/cameraControls.ts` | Pure camera math utilities (unit-testable) |
| `src/webview/spaceMouseDispatch.ts` | Pure SpaceMouse event → camera-call dispatch (deadzone is upstream in `motionToVelocity`; dt-scaled per-second speeds; Fit/Reset on button rising edges; zero calls at rest so the render loop stays asleep — unit-tested) |
| `src/webview/viewerPanes.ts` | Pure split-view pane-layout math: pane rects, pointer→pane mapping, pane-relative NDC, GL-viewport conversion (unit-tested) |
| `src/webview/gizmoTransform.ts` | Pure per-target delta math (translate/rotate-about-pivot/scale-about-pivot, axis-angle decomposition, grid/point snapping) for the Transform Gizmo (unit-tested) |
| `src/webview/orientationCube.ts` | Orientation gizmo (no own renderer) |
| `src/webview/geometryBuilder.ts` | Decode and build per-face meshes + per-edge lines from encoded buffers |
| `src/webview/palette.ts` | The 3D scene's theme-reactive colour palette, read from `--cad-*` CSS custom properties (unit-tested) |
| `src/webview/entityExplain.ts` | Pure content for the hover tooltip and the geometry inspector card — which fields a classification gives meaning to (unit-tested) |
| `src/webview/selectionGroups.ts` | Pure computed selection groups for the right-click menu, composed from `selectFilters.ts`'s predicates (unit-tested) |
| `src/webview/macrosPanel.ts` | Macros sidebar panel — saved parameterized scripts (DOM-only, F5-verified) |
| `src/webview/meshLoaders.ts` | Dispatch to Three.js loaders by format; for OBJ also fetches the `mtllib` `.mtl` (and its textures) from beside the model and reports a missing one through an `onNote` callback |
| `src/webview/meshObject.ts` | The loader objects shared with the headless bake: `meshFromGeometry` (marks a vertex-coloured PLY material native), `parseObjObject`/`convertObjMaterials` (`.mtl` Phong → native standard material) |
| `src/webview/nativeColor.ts` | "This material carries its own colour" seam: `markNativeColor`, `applyNativeColor` (Part colour replaces, none restores), `cloneNativeColor`, `nativeBaseHex` — the stash lives in a `WeakMap`, since `Material.clone()` cannot carry a `Texture` through `userData` |
| `src/webview/meshExporters.ts` | Dispatch to Three.js exporters by format |
| `src/webview/treePanel.ts` | Component tree panel DOM management |
| `src/webview/picking.ts` | Resolve a raycast hit + selection mode to an entity, plus mode-unfiltered measurement picking (unit-testable). Both collectors walk with `traverseVisible`, not `traverse` — **load-bearing**: three's `Raycaster` tests only `layers` and ignores `.visible` entirely, so plain traversal would let clicks (and measurements, and `collectSnapPoints()`'s gizmo-drag snap candidates) land on geometry the user explicitly hid — a Part hidden by its eye-toggle, anything outside an active Isolate, or the model's faces under an FE-mesh/colour-field overlay. `traverseVisible` prunes such a subtree at the invisible ancestor, exactly the unit of hiding in all four cases. |
| `src/webview/selection.ts` | Transient (not-yet-assigned) entity selection set |
| `src/webview/selectionBounds.ts` | Pure world-space bounds of a transient selection — union over matching objects plus a model-relative minimum-size pad for degenerate (point/short-edge) selections (THREE-yes/DOM-no, unit-tested) |
| `src/webview/measurement.ts` | Pure distance/length/angle/radius math over plain tuples (unit-tested) |
| `src/webview/measurementState.ts` | 0–2-pick buffer for the in-progress measurement, DOM-free (unit-tested) |
| `src/webview/measurementOverlay.ts` | Lazily-built marker/dimension-glyph/label Three.js objects for the measurement overlay |
| `src/webview/dimensionGlyph.ts` | Pure dimension-glyph math — arrowheads, witness/extension lines, value formatting (shared with the SVG/DXF export path) |
| `src/webview/annotationsModel.ts` | Persisted, topology-anchored annotations (pinned measurements) data model, DOM-free (unit-tested) |
| `src/webview/massPropertiesPanel.ts` | Mass Properties panel DOM — label/value readout, error/status messages |
| `src/webview/clashPanel.ts` | Clash panel DOM — Part-vs-Part/check-all interference readout plus the classified Interfaces table (Find interfaces, per-kind counts/rows, Create Parts) |
| `src/webview/rulesPanel.ts` | Design Rules panel DOM: the list of rules with their results, the form for a rule or a measurement, and the tolerance analysis (range strip, share of each dimension). Posts `designRulesChanged`, `designRulesCheck` and `toleranceRequest`; the host side is `src/rulesHost.ts` |
| `src/webview/assemblyPanel.ts` | Assembly Steps panel DOM: the question whether a part comes out, the plan, the step rows with their slider, and the saved exploded views. Posts `removalRequest`, `disassemblyRequest` and `explodedViewsChanged`; the host side is `src/assemblyHost.ts`, and `previewExploded` in `main.ts` moves the solids |
| `src/webview/smallFeaturesPanel.ts` | Small features panel DOM — requested-size input, Find, ranked small-feature rows with hover highlight; pure size parser `parseSmallFeatureSizeInput` |
| `src/webview/featureSizesPanel.ts` | Feature sizes panel DOM: entity choice, log-scale bar chart with the mesh size marked, highlight and Save as Part; pure `fullAxis`/`binIndex` |
| `src/webview/brepHealthPanel.ts` | B-rep Health panel DOM — Check button, **Rebuild valid solid…** button (posts `rebuildBrepButtonClicked`; host owns save dialog/refit), OCCT verdict summary, per-solid shell/open-boundary rows, and one row per flagged subshape with its named statuses; hovering a face/edge/solid row highlights it through `renderSelection` without touching the working selection (roadmap "B-rep validity report" + "B-rep repair by refit") |
| `src/webview/surfaceToolsPanel.ts` | Surface Tools panel DOM (STEP/IGES sources): the `project_to_cad` and `grow_prism_layers` actions and their label/value result card; the request/result round trip and `requestId` guard live in `main.ts` (`surfaceToolRequest` / `surfaceToolResult`) |
| `src/webview/meshHealthPanel.ts` | Mesh Health panel DOM (roadmap "Mesh → B-rep promotion, diagnostic-first", Phase 1 — read-only report, no promotion) |
| `src/webview/regionFitPanel.ts` | Region Fit panel DOM — Pick seed one-shot capture, per-candidate plane/cylinder/sphere rows with residuals, Save plane / Add cylinder / Add sphere actions (gated on which candidates fitted) |
| `src/webview/draftPanel.ts` | Draft panel DOM — Check (pull, minimum draft, two-sided), facts rows by face id with hover highlight; the draft angle colours the view through the colour-field overlay |
| `src/webview/curvaturePanel.ts` | Curvature panel DOM — Check, field select, iso-line toggle, per-face minimum-radius rows with hover highlight; the colour/iso payload is cached in `main.ts` so field switches recolour locally |
| `src/webview/sheetMetalPanel.ts` | Sheet-metal panel DOM — K-factor field + Check/Clear, bend fact rows and an inline SVG of the developed outline (bend lines dashed); B-rep-gated like Curvature |
| `src/webview/symmetryPanel.ts` | Symmetry panel DOM — Check/Clear, per-plane named ratio rows; exact planes (ratio ≥ 0.999) offer Cut-to-half via a `splitByPlane` op over all volumes, after which `main.ts`'s one-shot `pendingSymmetryCut` hook creates a symmetry-role Part named for the plane over the op bucket's `cutFace` faces with the cumulative `symmetryFraction` |
| `src/webview/sketchPanel.ts` | Sketch panel DOM — constraint rows with solve state, **Solve**, **Trim**/**Extend** + Start/End selector, the Dimension row (`#sketch-dim-value`, `#sketch-dim-variable`, `#sketch-dimension`), the B-rep-gated draw row (`#sketch-draw-tool` Tool picker: Off/Drag point/Point/Line/Circle/Rectangle; `#sketch-plane` World XY + saved planes) the **Use edge** and **From face** row (`#sketch-edge`, `#sketch-face`, `#sketch-face-dims`), and reference-image row (`#sketch-underlay-load`/`-clear`/`-width`/`-u`/`-v`/`-opacity`/`-status`); posts `sketchSolveRequest`/`sketchCreateRequest`/`sketchFromFaceRequest`/`sketchUseEdgeRequest`/`sketchUnderlayRequest`/`sketchTrimExtendRequest`/`sketchDimensionRequest` through `main.ts` |
| `src/webview/printabilityPanel.ts` | Printability panel DOM — Check (build direction, overhang limit, process, plate), per-body sampled wall rows, orientation overhang rows, "Not checked" rows; the overhang overlay is drawn by `main.ts` through the colour-field slot (roadmap "Printability facts report") |
| `src/webview/passagesPanel.ts` | Passages panel DOM — Analyze (cells across), per-finding rows (width, estimated cells across, suggested size; hover highlights the face pair), "Apply local size" through `PartsModel` (roadmap "Narrow-gap and passage resolution preflight") |
| `src/webview/primitivePanel.ts` | Primitives panel DOM — per-solid recognition report + apply/export/save-macro actions (Tier 1 "Primitive-recognition panel") |
| `src/webview/scadCustomizerPanel.ts` | OpenSCAD Customizer panel DOM — per-parameter number/checkbox/select/text fields grouped by `[Group]`, Apply/Reset actions (roadmap "OpenSCAD Customizer panel in the viewer") |
| `src/webview/units.ts` | Display-unit conversion for Mass Properties/Measurement (mm/cm/m/in/ft), presentation-layer only (vscode/DOM-free, unit-tested) |
| `src/webview/meshMassProperties.ts` | Client-side volume/area/centroid for mesh sources (Three.js triangle math, unit-tested) |
| `src/webview/partsModel.ts` | Parts data model + operations, colour resolution (unit-testable); `createMany` inserts a batch with one `onChange` (one sidecar write), optionally carrying a `PartRole` |
| `src/webview/partsPanel.ts` | Editable Parts panel DOM management, including the per-row Material picker (`onPickMaterial` → `PartsModel.setMaterial`: density only, palette-colour-guarded colour offer; the shown name is session-only) |
| `src/webview/layersModel.ts` | Layers data model + operations (visibility/lock/assign/move semantics, never-reused id counter adopted from the sidecar; unit-tested) |
| `src/webview/layersPanel.ts` | Layers panel DOM management (reuses the Parts row classes; eye = persisted visibility, lock = operand refusal) |
| `src/webview/standardPartsPanel.ts` | Standard Parts (step.parts) search/insert panel DOM management, no dedicated data model — request/response state is tracked directly in `main.ts`. Rows render text-first; `setThumbnails()` decorates listed rows with fetched images by part id (unknown ids dropped, errors hide the image) |
| `src/webview/editsModel.ts` | Edit op-stack (push/undo/redo/clear + redo buffer + save-point gates), DOM-free (unit-tested); `pushMany` appends a batch with one `onChange` (one replay) and no per-op `onPush`; `follow` takes new numbers for the same ops and keeps the redo buffer |
| `src/webview/nacaDialog.ts` | NACA Section / Wing-from-sections modal dialogs (File menu + ribbon Sketch group): expression-aware numeric fields baked to literals, validated through the shared pure emitters; DOM-only |
| `src/webview/variablesModel.ts` | Parametric variables store (add/rename/setExpr/remove), DOM-free (unit-tested) |
| `src/webview/configurationsModel.ts` | Configurations (design table) store over the pure `src/configurations.ts` helpers, DOM-free |
| `src/webview/configTablePanel.ts` | Config Table: collapsible grid (configurations x variables) built into `#variables-section` at construction |
| `src/webview/variablesPanel.ts` | Variables table DOM inside the Edits panel (inline name/expr inputs, computed values, Used-by disclosure) |
| `src/webview/expressionAutocomplete.ts` | Suggestion popup for expression inputs (`attachExpressionAutocomplete`); logic in the pure `src/expressionCompletion.ts` |
| `src/variableUsage.ts` | Pure Used-by collection: `collectVariableUsage`, `usageSummary`, `deleteTooltip` (unit-tested) |
| `src/webview/opCatalog.ts` | Op catalog: GEOMETRY/EDIT tab structure + `describeOp`, DOM-free (unit-tested) |
| `src/planeFrame.ts` | Deterministic 2D frame for plane-authored profiles: `planeBasis` + `profilePlacementFromPlane` (vscode/OCCT/THREE-free, unit-tested; `occtOperations.ts` delegates its own copy here) |
| `src/webview/opIcons.ts` | Generated per-op SVG icons (`icons/build-op-icons.mjs`) |
| `src/webview/pipeNetworkForm.ts` | The table of the Pipe network form: text box, file button, and what is wrong on which line or what the network comes to (`pipeTableField`, `pipeTableReport`) |
| `src/webview/editsPanel.ts` | Edits panel DOM — GEOMETRY (2D/3D) / EDIT tabs, op grids, param forms, op list; its Frame form's Profile select is driven by the host's `frameProfiles` message (starters ∪ configured caller libraries, empty list falls back to starters) |
| `src/webview/commandSearch.ts` | Command search, pure half: `fuzzyScore`/`rankItems`, `opSearchItems`, `resolveKey` (the key table), `LastCommandTracker` |
| `src/webview/commandPalette.ts` | Command search overlay (Ctrl+K, `/`), the opt-in single-key commands, and the always-on Ctrl+Z / Ctrl+Y / `?` keys |
| `src/webview/shortcutSheet.ts` | The Keyboard shortcuts sheet (`?`): DOM only, rows from `shortcutSections()` in `commandSearch.ts` |
| `src/webview/ribbonTabs.ts` | Ribbon tab ids, labels, default and `sanitizeRibbonTab` (tiny and pure so the host-side `viewStateSidecar.ts` can import it) |
| `src/webview/ribbon.ts` | Ribbon command strip, pure half: the tab/group/item tables (the Model tab is generated from `opCatalog.ts`), `planOverflow`, `RibbonState` (unit-tested) |
| `src/webview/ribbonStrip.ts` | Ribbon command strip, DOM half: builds `#ribbon`, mirrors target state, fits the overflow ▸ menu |
| `kkss-common/ribbonTools` | Section lists, pins, Essential/Full, search and the Customize window; shared with VSCode-MDPA-Preview |
| `kkss-common/menuFolds` | Folding groups inside a toolbar menu: remembers which are open, and tells `dropdownMenu.ts` which entries the arrow keys may reach |
| `src/webview/panelReveal.ts` | `revealPanel`: expand a sidebar section (and the Advanced group above it) and scroll it into view; shared by the command search and the ribbon |
| `src/webview/commandBar.ts` | Lower command bar (`#cmdbar`) — typed `<command> [<json>]` lines, history, Tab completion, panel echo |
| `src/webview/meshEdits.ts` | Webview edit engine for mesh formats (Three.js transforms; unit-tested) |
| `src/webview/meshFacets.ts` | Segment a mesh into coplanar facets → per-face sub-meshes (unit-tested); carries `color`/`uv` and native materials into each facet and gates multi-material meshes by material |
| `src/webview/meshingModel.ts` | Current FE-mesh `MeshOptions` store, DOM-free (unit-tested) |
| `src/webview/meshingPanel.ts` | FE Mesh panel DOM — size slider/presets, Physics size ladder select (general/flow), Recommended handoff-manifest pick/Apply, Acoustic size row, part sizes (Divisions + optional Grading), Advanced settings (Growth rate, Curvature elements, Narrow-region cells), Generate/Export/Cancel/Clear, quality histogram |
| `src/mmgOptions.ts` | Shared strict MMG per-call options validation (`hausd` relative by default, `hmin`, `hmax`, `hgrad`); no WASM/VS Code imports |
| `src/webview/meshSizeHeuristics.ts` | Pure size-slider math: bbox default, log mapping, element-count estimate (unit-tested) |
| `src/webview/visibilityState.ts` | Transient Parts hide/isolate + Tree per-node hide state, DOM-free (unit-tested) |
| `src/webview/treeFilter.ts` | Pure Components-tree label-substring filter + ancestor inclusion (unit-tested) |
| `src/webview/explodePreview.ts` | Live exploded-view preview math (capture/apply/reset base positions), DOM-free but THREE-typed (unit-tested) |
| `src/webview/clipping.ts` | Pure clip-plane-from-bounding-box math (unit-tested) |
| `src/webview/clipCap.ts` | Stencil-buffer solid cap over a clip plane's cross-section (not unit-tested — THREE-mesh-building code) |

---

## `src/webview/main.ts`

Entry point for the webview bundle. Not exported — all logic runs at module level.

**Startup sequence:**

1. Acquire VS Code API: `const vscode = acquireVsCodeApi()`.
2. Instantiate `Viewer(document.getElementById('canvas'))`.
3. Instantiate `TreePanel(document.getElementById('tree-panel'))`, `PartsPanel`, `EditsPanel`, `MeshingPanel(document.getElementById('meshing-panel'), ...)`, `MassPropertiesPanel(document.getElementById('mass-panel'), ...)`, and `MeshHealthPanel(document.getElementById('mesh-health-panel'), ...)`.
4. Call `setupViewControls(viewer)`, `setupViewMenu()`, `setupSelectionControls()`, `setupMeasureControls()`, `setupFileMenu()`, `setupDragAndDrop()`, `setupAppearanceControls()`, `setupClippingControls()`, `setupMarkupControls()` (in a shared `try/catch` — a UI wiring failure must not block the ready handshake).
5. Wire toolbar buttons. Only `#fit`, `#tree-toggle`, and `#meshing-toggle` sit directly on the strip; everything else lives inside one of four dropdown panels (`#view-dropdown`, `#select-dropdown`, `#measure-dropdown`, `#markup-dropdown`) wired by `dropdownMenu.ts` (see below). `#screenshot` (in **View ▾**) posts `{ type: "screenshotButtonClicked" }` — it shows no UI itself, the host owns the save dialog. `#meshing-toggle` (in its own `try/catch`, same rule as the view controls) only shows/clears the FE-mesh overlay — the panel itself is always visible. The measure mode toggle / `.measure-tool-btn` row / Clear drive `viewer.setMeasureMode()`/`MeasurementState` (see below) — entirely webview-side, no message posted, **except** the `#measure-exact-btn` (⟟ Exact) that appears next to a completed distance/edge-length/radius result, which round-trips a `measureExactRequest` to the host for a true B-rep-precision value (see below), and `#measure-pin-btn` (📌 Pin), which posts `annotationsChanged` to persist the result (see `annotationsModel.ts` below). `#grid`, `#edges`, `#hide-smooth-edges` and `#hide-detail-edges` are `menuitemcheckbox`es whose `aria-checked` reflects `viewer.toggleGrid()`'s return value and `setupAppearanceControls()`'s `edgesVisible`/`smoothEdgesShown`/`detailEdgesShown` flags respectively, purely session-side. There is no standalone `#wireframe` toolbar button — Wireframe is one of seven mutually exclusive **Display mode** states (`#display-mode-group` in the view-controls Appearance area, `setupAppearanceControls()`) driving `viewer.setDisplayMode()`; see below.
6. Register `window.addEventListener('message', ...)` for host messages.
7. Post `{ type: 'ready' }` to the host.

**Additional setup functions** (same guarded-`try` bank as step 4 above):

- `setupDragAndDrop()` — `dragover`/`drop` on `#app`; posts `{type:"openPath", path}` when the dropped `File` exposes a real fs path, else falls back to `{type:"openFile"}`.
- `setupViewMenu()` — wires the toolbar's **View ▾** dropdown: `#grid` (calling `viewer.toggleGrid()` and reflecting its returned visibility into the item's `aria-checked` tick — the initial state comes from the `cadPreview.showGridAndAxesOnOpen` setting via `applyDefaults()`, so it can't be assumed on) and dismissing the menu after the one-shot `#screenshot` action.
- `setupAppearanceControls()` — wires `#edges`/`#hide-smooth-edges`/`#hide-detail-edges` (View ▾ menu), `#vc-background`/`#vc-opacity`/`#vc-ortho` (`#view-controls`' "Appearance" group) to `viewer.setEdgesVisible`/`setSmoothEdgesVisible`/`setDetailEdgesVisible`/`setBackground`/`setOpacity`/`setOrthographic`, and `#vc-unit` to `setDisplayUnit()` (`src/webview/units.ts` — see below); also wires the Display mode button group to `viewer.setDisplayMode()` + `refreshColors()`. Returns an `AppearanceControlsHandle { applyOrtho(enabled), applyDisplayMode(mode) }` — the SAME functions the click handlers call, reused by `applyInitialViewIfNeeded()`/`applyViewState()` (below) to restore persisted ortho/display-mode state through one code path instead of two that could drift. Ortho and display mode are persisted (`ViewState`, roadmap "View-state persistence", closed); Edges/hide-smooth-edges/hide-detail-edges/background/opacity/units stay session-only.
- `setupClippingControls()` — wires `#view-controls`' "Clip" group (`.clip-axis` buttons, `#clip-offset` slider, `#clip-toggle`) to `viewer.setClippingPlane()`, computing a `THREE.Plane` via `clipping.ts`'s `planeForAxis()` from `viewer.getModel()`'s current bounding box on every change. Returns a `ClippingControlsHandle { applyState(clip), getState() }` (`clip: {axis, offsetFrac} | null`) so persisted view state can restore the clip plane and the view-state save can read its current settings — `clipAxis`/`clipEnabled`/the offset slider's value are this function's own closure state, with no other way to read them from outside.

**Message handler (host → webview):**

| `type` | Action |
| --- | --- |
| `"geometry"` | `buildGroupFromEncoded(msg.meshes, msg.edges, msg.points)` → `viewer.setModel(group)`, recolour, enable all pick modes (`volume`/`surface`/`line`/`point`), `viewer.setGuideIds(msg.guideIds ?? [])` (construction geometry dimmed; ids kept in `guideEntityIds` for the feature ops' operand refusal), `MeshingPanel.setSourceKind("brep")`/`setModelExtents(...)` + `syncMeshSizeSeed()` + `applyInitialViewIfNeeded()` (below) |
| `"tree"` | `TreePanel.render(msg.root)` |
| `"loadUrl"` | `loadMeshObjectFromUrl(msg.url, msg.format, msg.format.toUpperCase())` — see below |
| `"loadMeshBytes"` | base64-decode → `Blob` → `blob:` object URL (`URL.createObjectURL`) → decode `msg.regionAssignment` (if present, base64 `Int32Array` → `regionInfo`) → `loadMeshObjectFromUrl(blobUrl, "stl", msg.sourceFormat.toUpperCase(), regionInfo)`, then `URL.revokeObjectURL(blobUrl)`. A meshio++-imported document (`doc/file-formats.md`'s "meshio++ Bridge Formats") — always loaded via the STL loader regardless of the true source format, which only picks the Components tree root's label. `regionInfo` seeds a module-level `importedRegionInfo`, fed into `splitMeshesIntoFacets` **only while the edit-op list is empty** (see `rebuildMeshModel` below) so the webview's own facet split reproduces the same `node-0/face-K` ids the host may have auto-created Parts against. `applyAvailableColorFields(msg.meshioMetadata)` populates (and shows/hides) the "Colour by field" `<select>` from `pointDataNames`/`cellDataNames`. When `msg.meshioMetadata` is present, it's also shown as a `setStatus()` line AFTER the load succeeds, deliberately outside the try/finally that owns the blob URL, so it can't race with `loadMeshObjectFromUrl`'s own status sequence — a region that correlated (has `regionAssignment`) is worded "(see Parts)", uncorrelated regions "not imported as Parts/geometry", point/cell data names `(see "Colour by field")`, and `fieldDataNames` (whole-mesh, not spatially varying — nothing to colour by) "not imported". |
| `"parts"` | `PartsModel.load(msg.parts)` → recolour model → `PartsPanel.render()` + `MeshingPanel.renderParts()` |
| `"layers"` | `LayersModel.load(msg.layers, msg.nextId)` (silent) → `LayersPanel.render()` → `applyVisibilityState()` (hidden layers hide at once) + `refreshGizmoAttachment()` (a lock change arms/disarms the target) |
| `"annotations"` | `AnnotationsModel.load(msg.annotations)` (silent) → `renderAnnotationsList()` (rebuilds the Saved list under Measure ▾, recomputing each row's "detached" status via `viewer.hasEntity()`) |
| `"planes"` | `PlanesModel.load(msg.planes)` (silent) → `renderPlanesList()` (rebuilds the Planes group in the view-controls panel) |
| `"edits"` | `EditsModel.load(msg.ops)` → (mesh sources) `rebuildMeshModel()` → `EditsPanel.render()` |
| `"status"` | Set `#status-text` content |
| `"error"` | Show `#error-overlay` with message |
| `"editError"` | Show `#error-overlay` with message (same rendering as `"error"`, distinct only by intent) |
| `"exportMesh"` | `exportModel(viewer.getModel(), msg.format)` → posts back `"exportResult"` (with `data`/`binary`) or `"exportError"` on failure, correlated by `msg.requestId` |
| `"meshingOptions"` | `MeshingModel.load(msg.options)` (hydration only) → `syncMeshSizeSeed()` → `MeshingPanel.render()` |
| `"meshingPresets"` | `MeshingPanel.renderPresets(msg.presets)` (hydration only — the merged user + bundled-starter library, silent like `meshingOptions`; sent on `ready` and after every preset save/delete) |
| `"viewState"` | Stores `msg.view` (`ViewState \| null`) as `pendingViewState`. Applies it (or the default isometric, if `null`) once geometry has ALSO arrived, via `applyInitialViewIfNeeded()` — a no-op after the document's first load. A LATER `"viewState"` (an external `.view.json` change reconciled by the host) applies immediately instead, via the shared `applyViewState()` helper |
| `"meshingResult"` | `viewer.setMeshOverlay(buildFEMesh(msg.positions, msg.indices, msg.edges, msg.elementGroups))`; if `msg.constraintLinks` is present, `viewer.setConstraintLinksOverlay(buildConstraintLinks(msg.positions, msg.constraintLinks))` (hidden until the links button is toggled); if `msg.worstElements` is present, `viewer.setWorstElementsOverlay(buildWorstElementsHighlight(msg.positions, msg.worstElements.indices))` and auto-show it (else clear it) → `MeshingPanel.render(..., { nodeCount, elementCount, elapsedMs, quality: msg.quality, worstElements: msg.worstElements })` |
| `"meshingError"` | `MeshingPanel.render(..., { error: msg.message })` |
| `"remeshResult"` / `"remeshError"` | Guarded by `remeshRequestId`; `MeshingPanel.finishRemesh` renders counts, output path, warnings or cancellation/error and releases Run. The existing `meshingJobSettled` releases FE progress/Cancel |
| `"viewerDefaults"` | `viewer.applyDefaults(msg)` (background/grid-axes apply immediately; up-axis stored for the next `setModel()`) → `meshSizePreset` feeds `syncMeshSizeSeed()`; `singleKeyCommands` goes to `CommandPalette.setSingleKeys()` (the opt-in letter keys); `uiLocale` seeds both `setDisplayLocale` (numbers/plurals) and `setWebviewLocale` + `localizeWebviewDom` (the source-string catalogue, translating existing DOM and dynamic mutations). Order-independent relative to `"geometry"`/`"loadUrl"` — arrives in the `ready` handshake alongside `"parts"`/`"meshingOptions"` |
| `"frameProfiles"` | `editsPanel.setFrameProfiles(msg.profiles)` — the merged frame-profile table for the Frame form's Profile select; an empty list falls back to `STARTER_FRAME_PROFILES` |
| `"screenshotRequest"` | `viewer.render()` (force a fresh frame) → `viewer.captureScreenshotBase64()` → posts back `"screenshotResult"`/`"screenshotError"`, correlated by `msg.requestId` |
| `"massPropertiesResult"` | `renderMassProperties(msg.properties)` — caches the raw (mm) result and renders it converted to `currentDisplayUnit` (see `src/webview/units.ts` below); ignored if `msg.requestId` doesn't match the latest request |
| `"massPropertiesError"` | `MassPropertiesPanel.renderMessage(msg.message, true)` (same stale-request guard) |
| `"bomResult"` | Renders `bomTsv(msg.rows)` (`src/bomExport.ts`, zero-import pure) and copies it with `navigator.clipboard.writeText`, then `setStatus("BOM copied (N rows)")`; a denied clipboard write surfaces as an error status, never a silent no-copy. Ignored if `msg.requestId` doesn't match the latest click (`bomRequestId`). Host `warnings` are posted as status lines first |
| `"holeTableResult"` | Renders `holeTableTsv(msg.rows)` (`src/holeTable.ts`) and copies it through the same clipboard helper as the BOM (`copyTextToClipboard`, which falls back to `execCommand("copy")`), then `setStatus("Hole table copied (N rows, M faces).")`. Latched by `holeTableRequestId`; the Parts header's **Copy hole table** button (`PartsPanel.setHoleTableEnabled`) is enabled for any B-rep source |
| `"meshSweepResult"` / `"meshSweepError"` | Latched by `meshSweepRequestId`; routed to `MeshingPanel.renderSweepResult` / `renderSweepStatus` |
| `"bomError"` | `setStatus(msg.message, true)` (same stale-request guard) |
| `"colorFieldResult"` | `viewer.setColorFieldOverlay(buildColorFieldOverlay(pristineMeshPositions(), msg.values, msg.min, msg.max))`, then updates the legend (`#vc-colorfield-gradient`'s CSS background from `viridisCssGradientStops()`, `#vc-colorfield-min`/`-max` via the plain `formatMeasure` — no length-unit suffix, a scalar field isn't length-dimensioned) and unhides it; ignored if `msg.requestId` doesn't match the latest selection (`colorFieldRequestId`) |
| `"colorFieldError"` | `setStatus(msg.message, true)` + resets the `<select>` to `""`, same stale-request guard |
| `"documentInfo"` / `"kernelStatus"` / `"planes"` | Hydration only: document chip (`documentInfo`), kernel-readiness readout (`kernelStatus`), `PlanesModel.load` + planes list (`planes`) — silent, no requestId round trip |
| `"clashCheckResult"` / `"clashCheckAllResult"` / `"entityFactsResult"` / `"selectorSynthesizeResult"` / `"measureExactResult"` / `"meshHealResult"` / `"brepHealthResult"` / `"bomResult"` / `"holeTableResult"` / `"fitRegionResult"` / `"primitiveRecognizeResult"` / `"passagesResult"` / `"meshDeviationResult"` / `"opPreviewResult"` / `"renderViewResult"` (+ each `*Error`) | Request/response pairs latched by `requestId` like `"massPropertiesResult"` above: the matching panel renders the report or message and ignores stale replies; see `doc/protocol.md` for each payload shape |

The webview also posts `{ type: "partsChanged", parts }` whenever the user edits parts, `{ type: "annotationsChanged", annotations }` whenever the user pins/renames/deletes an annotation, `{ type: "editsChanged", ops }` whenever the op-stack mutates, `{ type: "meshingChanged", options }` whenever a mesh-option control changes, `{ type: "meshPresetApply", name }` / `{ type: "meshPresetSaveCurrent" }` / `{ type: "meshPresetDelete", name }` for the FE Mesh panel's Saved-presets row (the host owns each flow end to end and reports through the generic `status`/`error` messages — no requestId round trip), and `{ type: "viewChanged", view }` whenever the user changes the view (camera orbit/pan/zoom/fit/reset/gizmo, ortho toggle, display mode, or the clip controls) — now also carrying the current bookmark list (see below); the host debounces each independently and writes the matching sidecar(s). See `meshingModel.ts`/`meshingPanel.ts` below for the FE-mesh wiring, including `currentStlIfMeshSource()` — the helper that snapshots the displayed model to base64 STL (via `meshExporters.ts`'s `exportModel`) for `meshingGenerate`/ `meshingExport` on mesh-format documents, since the host has no B-rep to re-export for those.

**View-state persistence (roadmap "View-state persistence", closed).** `applyViewState(state: ViewState): void` is the one place that applies a full `ViewState` to the viewer + Appearance/Clip controls (`viewer.setCameraUp` → `AppearanceControlsHandle.applyOrtho`/`applyDisplayMode` → `viewer.frameFromDirection` → `ClippingControlsHandle.applyState`), shared by initial restoration and by a post-initial external-change reconciliation of `.view.json`. `applyInitialViewIfNeeded(): void` applies it (or `viewer.resetView()` if no persisted state exists) exactly once — gated on `pendingViewState !== undefined` (the `"viewState"` message has arrived) AND `viewer.getModel() !== null` (geometry has arrived) — mirroring `syncMeshSizeSeed()`'s "whichever lands last performs the actual application" idiom, since the two have no deterministic arrival order. It's called from the `"geometry"` handler, `rebuildMeshModel()` (covers both the first mesh load and every mesh edit), and the `"viewState"` handler itself; every call after the first is a no-op via a module-level `hasAppliedInitialView` flag, set only AFTER the initial framing completes — `frameFromDirection`/`resetView`/`applyOrtho`/`applyState` all end in `controls.update()`, which synchronously fires `viewer.onViewChanged()`'s callback, so setting the flag afterward (not before) is what keeps merely OPENING a file from immediately creating a `.view.json` it never had. `scheduleViewSave(): void` (debounced ~500 ms) gathers the current state (`viewer.getViewDirection()`/`getCameraUp()`/`isOrthographic()`/`getDisplayMode()` + `ClippingControlsHandle.getState()`) and posts `viewChanged`; it's wired to `viewer.onViewChanged()` plus the ortho/display-mode/clip control click handlers, and no-ops while `hasAppliedInitialView` is still `false`. Deliberately excludes explode-preview state (session-only by design; the committed `explode` op already persists via `.edits.json`).

**Saved view bookmarks (roadmap "Saved view bookmarks", closed).** `ViewState.bookmarks?: ViewBookmark[]` is the document's named viewpoint collection (`{name, viewDirection, cameraUp, orthographic, displayMode, clip}` — the orientation/fit subset, never raw position/distance, so a bookmark stays meaningful after an edit changes the model's extents; split layout is never stored). The webview is the single writer: `setupViewMenu()`'s bookmark group (Save-current + per-row restore/Replace/Rename/Delete) mutates module-level `viewBookmarks`, and `scheduleViewSave()` carries the list on every post (omitted when empty). `applyViewState()` hydrates the rows silently (never applied as a camera, never echoed); `applyBookmark()` restores one into the focused pane through the linked-camera triple of calls (`setCameraUp` → `applyOrtho` → `frameFromDirection`, reframing from the current bbox) plus the shared display/clip handles, then posts one deliberate `scheduleViewSave()` so the restored view becomes the persisted latest view. The synchronous `controls.update()` echo mid-restore is suppressed by an `applyingBookmark` flag — the `applyingLinkedCamera` precedent. Module state the setup try-block reads (`viewBookmarks`, `applyingBookmark`) is declared BEFORE it: `renderBookmarkList()` runs at the end of `setupViewMenu()`, and a `let` declared further down reads as uninitialized there (esbuild's `var` conversion makes it silent-`undefined` rather than a TDZ error), throwing inside `setupViewMenu()` and silently killing every setup after it — caught by `test:webview`'s setup case, which fails on exactly that shape.

**`loadMeshObjectFromUrl(url, loaderFormat, treeLabel, regionInfo = null)`** — the shared load path both `"loadUrl"` and `"loadMeshBytes"` funnel through (extracted once `"loadMeshBytes"` needed the exact same post-load sequence from a different URL source): sets the module-level `importedRegionInfo = regionInfo` → `loadMeshFromUrl(url, loaderFormat)` → `tagMeshEntities(obj)` → `extractObjectTree(obj, treeLabel)` (builds the Components tree from the pristine hierarchy, before facet-splitting) → caches `obj` as `pristineMesh` → `rebuildMeshModel()` (applies current edits, facet-splits, `viewer.setModel`) → pick modes `volume`+`surface` → `sourceKind = "mesh"` → `MeshingPanel.setSourceKind("mesh")`/`setModelExtents(...)` + `syncMeshSizeSeed()` → `showTree(root)` if there's more than one node. Also resets the display-unit selector to `"mm"` (`setDisplayUnit("mm")`) and clears any cached raw Mass Properties result, since mesh sources (native or meshio-imported) carry no unit metadata and a stale result would refer to the just-replaced model. `loaderFormat` is always `"stl"` for a `"loadMeshBytes"` call regardless of the document's true source format — only `treeLabel` reflects that (e.g. `"VTK"` for a `.vtk` import, shown as the tree root's label, exactly as `"STL"`/`"OBJ"`/etc. already are for native mesh opens). `regionInfo` is only ever non-null from `"loadMeshBytes"`; `"loadUrl"` always passes the default `null` so a prior meshio import's region data can't leak into an unrelated native file opened later in the same session.

**`rebuildMeshModel()`** — clones `pristineMesh`, applies the current resolved edit-op list via `applyEditsMesh`, then calls `splitMeshesIntoFacets(edited, triangleRegion)` where `triangleRegion` is `importedRegionInfo.triangleRegion` **only when the edit-op list is currently empty**, else `undefined`. The gate exists because `importedRegionInfo` indexes `pristineMesh`'s ORIGINAL triangle order, which a topology-changing mesh edit (boolean/hole/primitive-add) invalidates — reapplying it to a since-edited geometry would silently misassign regions to unrelated triangles. Region-aware splitting resumes automatically once undo brings the op list back to empty, since `pristineMesh` itself is never mutated. See `src/meshFacets.ts`'s `segmentCoplanarFacets` for what "region-aware" changes (a purely restrictive additional merge constraint — every other caller, which omits the parameter, is unaffected). Also calls `resetColorFieldSelection()` — a colour-field view is invalidated by the same "correlated against the pristine triangle order" reasoning `importedRegionInfo` is, so ANY edit resets the "Colour by field" selector/legend/overlay, requiring the user to deliberately re-pick a field afterward rather than silently showing a now-mismatched overlay.

**Helper functions:**

```typescript
function tagMeshEntities(obj: THREE.Object3D): void
```

Assigns **stable** traversal-order ids (`node-N`, not `uuid`) as `userData.groupId` to every object, and additionally tags each `THREE.Mesh` as a pickable whole-object volume entity (`entityType: "surface"`, `entityId: node-N`). Stable ids let mesh-format part assignments round-trip across reopen; the shared id keeps `viewer.highlightGroup()` working for the component tree.

```typescript
function extractObjectTree(obj: THREE.Object3D, rootLabel: string): TreeNode
```

Builds a `TreeNode` hierarchy from a Three.js `Object3D` tree. Uses `obj.name` (or a fallback label) for `label`; the stable `userData.groupId` for `id`.

```typescript
function hasMultipleNodes(root: TreeNode): boolean
```

Returns `true` if the root has more than one child (or any grandchild). The tree panel is shown only when this is true.

---

## `src/webview/collapsiblePanels.ts`

Collapses any sidebar section down to just its header, so the interface can be reduced to the panels actually in use. State persists per document in `<model>.view.json` (`ViewState.collapsedPanels`).

```typescript
const COLLAPSIBLE_PANELS: readonly { panel: string; header: string }[]   // the twelve sections, in #side order
const ADVANCED_CHILDREN: readonly string[]                               // the seven the Advanced group wraps

function sanitizeCollapsedPanels(ids: unknown): string[]
function setupCollapsiblePanels(onChange: () => void): CollapsiblePanelsHandle | null
function advancedCountLabel(available: number, total: number): string    // "7" | "5 of 7"
function setupAdvancedGroupCount(): void

interface CollapsiblePanelsHandle {
  getCollapsed(): string[];
  setCollapsed(ids: string[]): void;   // restore path — never fires `onChange`
}
```

- **Markup contract**: every section is `#x-panel > #x-header.panel-header > button.panel-chevron`, with the chevron as the header's first child. It must be a **sibling** of `#x-title`, never nested inside it — `TreePanel` overwrites `#tree-title.textContent` on every render and would wipe a nested chevron.
- **A dedicated chevron button, not a click-anywhere header.** Every header already holds action buttons (Isolate/New, Undo/Redo/Clear, Generate/Export/Clear plus two `<select>`s, Compute, Check/Promote/Repair, …) and `#tree-header` additionally holds `<input id="tree-filter">`, which a header-wide handler would toggle on every keystroke's click. A button is also focusable and carries `aria-expanded`.
- **Three independent visibility mechanisms act on these panels and must not fight**: `#tree-panel.visible` (whether the Components tree is shown at all), the `hidden` property on `#mesh-health-panel`/`#region-fit-panel`/`#primitives-panel`/`#clash-panel` (source-format eligibility), and `.collapsed`. The first two set `display` on the *panel*; the collapse CSS therefore never does — it only hides the panel's own non-header children (`#side .side-section.collapsed > :not(.panel-header)`) and drops the panel to `flex: 0 0 auto`. That last part is load-bearing for `#parts-panel`/`#edits-panel`, the two `flex: 1` panels, where a collapsed header would otherwise still claim its share of the column.
- The `:not(.panel-header)` child selector rather than `#x-body` because the panels are not uniform: `#meshing-panel` has four body siblings (progress/body/status/quality) and `#standard-parts-panel` three (search-row/body/status).
- **The Advanced group** (`#advanced-group`) wraps the seven read-only/library sections in `#advanced-body`, under two `.advanced-subhead` labels (Analysis, Library). It is a registry entry like any other, so collapsing it persists the same way; it ships **collapsed**, which is the point of the group. Its children keep their own entries and stay independently collapsible.
- **Why the collapse CSS keys off `.side-section` rather than `#side > .collapsed`**: nesting seven sections one level deeper broke the direct-child selector, and loosening it to `#side .collapsed` would have caught `.tree-list.collapsed` and `.part-entities.collapsed` too, hiding the tree and the per-part entity lists. The `#side` prefix on the class rule is also required, not decoration — `#parts-panel`/`#edits-panel` set `flex: 1` by id at (1,0,0), which beats a bare `.side-section.collapsed` at (0,2,0), leaving a "collapsed" panel still claiming its share of the column.
- **`setupAdvancedGroupCount` observes the `hidden` attribute** rather than exposing a refresh the four gating panels must each call: eligibility is recomputed from several sites at times this module does not control, and a hand-maintained call list drifts. `advancedCountLabel` is the pure half, so the wording is testable apart from the DOM.
- **Returns `null`, never throws**, when the sidebar is missing — same reason as `setupDropdown` below.
- `setCollapsed` is the restore path and deliberately does not fire `onChange`, the same silent-`load()` contract `PartsModel`/`PlanesModel` follow, so reopening a document cannot rewrite the sidecar it just read.
- `#variables-section` is deliberately **not** collapsible here: it is nested inside the already-scrolling `#edits-scroll`, and the FE Mesh panel's "Advanced settings" chevron is the precedent to copy if nested collapse is ever wanted.
- Module scope holds only the registry array; all DOM access is inside the exported functions, per this repo's no-DOM-at-import rule (vitest runs without jsdom).

## `src/webview/sidebarResizer.ts`

The resizable sidebar (roadmap "Sidebar layout and keyboard usability"). Pure constants + clamping are unit-tested; the DOM wiring is `test:webview`/F5 territory.

```typescript
const SIDEBAR_MIN_PX  // 176 — below this the FE Mesh / Standard Parts rows wrap badly
const SIDEBAR_MAX_PX  // 420
const SIDEBAR_DEFAULT_PX // 220 — the pre-resizer fixed width; equal values are never serialized
const SIDEBAR_KEYBOARD_STEP_PX // 16 — ArrowLeft/ArrowRight on the handle

function clampSidebarWidth(value: unknown): number | null   // null = "not persisted", never 0px
function setupSidebarResizer(onChange: (width: number) => void): SidebarResizerHandle | null

interface SidebarResizerHandle {
  getWidth(): number;
  setWidth(width: number): void;   // restore path — deliberately never fires `onChange`
}
```

- **One `--side-width` custom property on `<body>` is the single shared fact** for `#side{width}` AND `#view-controls`' centring rule (`left: calc((100% + var(...)) / 2)` → centred on the canvas, not the editor pane) — the resizer is the only writer, so the two can never disagree.
- **The handle is a real `<button id="sidebar-resize" role="separator">`** at `#side`'s right edge, so the resize is keyboard-operable: ArrowLeft/Right step by `SIDEBAR_KEYBOARD_STEP_PX`, Home/End jump to the clamps. A plain hover strip would not be.
- `onChange` (the user-facing path: every drag move, every keyboard step) fires AFTER the CSS var is applied; `main.ts`'s callback calls `viewer.notifyResize()` (a sidebar drag does NOT produce a `window.resize` event) and `scheduleViewSave()` — the 500 ms debounce coalesces a whole drag into one sidecar write. `setWidth` (the restore path, from `applyViewState`) never fires it, the same silent-restore contract as `setCollapsed`.
- The DOM wiring mirrors `setupDropdown`/`setupCollapsiblePanels`: `null` on a missing element (never a throw that could block the `ready` handshake), pointers captured on `pointerdown` so the canvas's pane-gate/orbit listeners never see the drag, and no DOM access at module scope.

## `src/webview/dropdownMenu.ts`

Shared plumbing for every dropdown in the webview: the **File ▾** menubar menu and the toolbar's **View ▾** / **Select ▾** / **Measure ▾** / **Markup ▾** menus. The markup contract is a `.tb-menu-wrap` (`position: relative`) containing a `.tb-menu` trigger button (`aria-haspopup`, `aria-expanded`) and a sibling `.tb-dropdown.hidden[role=menu]` panel.

```typescript
interface DropdownHandle {
  readonly trigger: HTMLElement;
  readonly panel: HTMLElement;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
}

function setupDropdown(triggerId: string, panelId: string): DropdownHandle | null
function closeAllDropdowns(): void
```

- **Returns `null`, never throws**, when either element is missing — callers run inside `main.ts`'s shared setup `try` block, where a throw must not block the `ready` handshake.
- **Mutual exclusion**: `open()` closes every other registered handle first.
- **Two global listeners total**, registered lazily on the first `setupDropdown()` call regardless of how many menus exist: a capture-phase `pointerdown` on `window` that closes the open menu when the click landed outside every registered trigger *and* panel, and a `keydown` for `Escape`. The containment test is `trigger.contains(target) || panel.contains(target)` — an identity comparison against the trigger fails, because every trigger wraps its icon in a `<span class="toolbar-icon"><svg>` that becomes the event target.
- The dismissing `pointerdown` calls `preventDefault()` + `stopPropagation()`, so the click that closes a menu does not also reach whatever is underneath. This matters because `#markup-canvas` is `pointer-events: auto` while markup mode is on — without it, clicking away from the Markup menu would draw a stroke.
- **Keyboard (roadmap "Sidebar layout and keyboard usability")**: Escape closes AND returns focus to the trigger that opened the menu (`display:none` would otherwise dump focus into the body with no way back). ArrowUp/ArrowDown cycle the panel's *buttons* with wrapping, Home/End jump — registered on the **trigger** as well as the panel, because right after keyboard-opening focus is still on the trigger (a *sibling* of the panel, so a panel-only listener never sees the first step). `<input>`/`<select>` are deliberately excluded from arrow navigation (a text field owns its arrows; a `<select>` owns up/down) and remain Tab-reachable. Tab itself stays native.
- **Clicks inside a panel deliberately leave it open** (toggling a mode, picking a tool, and choosing a colour are one visit). One-shot items — the `#menu-*` File actions and `#screenshot` — call `close()` themselves.

Module scope holds only a `Set<DropdownHandle>` and a `boolean`; all DOM access happens inside the exported functions, per this repo's no-DOM-at-import rule (vitest runs without jsdom).

---

## `src/webview/viewer.ts`

### `Viewer`

The main Three.js controller. Owns the scene, renderer, lights, controls, helpers, and gizmos.

```typescript
class Viewer {
  constructor(canvas: HTMLCanvasElement)
}
```

The constructor creates:

- `PerspectiveCamera` (FOV 45, near 0.001, far 10000) **and** a second `OrthographicCamera`, both kept alive the whole session — see `setOrthographic()` below for why there are two.
- `WebGLRenderer` with antialiasing and device pixel ratio
- `OrbitControls` with damping (factor 0.1), initially targeting the perspective camera
- Two lights: `AmbientLight(0xffffff, 0.6)` + `DirectionalLight(0xffffff, 0.8)`
- `GridHelper` and `AxesHelper` (hidden by default)
- `OrientationCube` instance
- **On-demand rendering** (roadmap "Render on demand, not every frame"): no unconditional `requestAnimationFrame` loop. `renderScheduler` (`src/webview/renderScheduler.ts` — pure, injectable timers) coalesces `requestRender()` calls into one scheduled frame; the `tick` callback drains `OrbitControls` damping and draws only when something actually changed. `onViewChanged` (all panes' `"change"`) and `TransformControls` `"change"` both drive `requestRender()`; `onResize`/`dispose()` schedule/cancel through it. `setModel(object, {autoFit})` gates its auto-reframe through `reframePolicy.shouldSkipAutoReframe` (padded sphere containment: `dist + r ≤ R`) — `autoFit: false` (a genuine file load) always reframes, edit-driven rebuilds skip when contained so the camera stops twitching; `framePane` records the padded sphere (`rawRadius * 1.5`) for the next check.

#### Split view (roadmap "Split view", Phases 1+2)

The viewer supports four pane layouts — `"1x1"` (default), `"1x2"` (two side-by-side columns), `"2x1"` (two stacked rows), and `"2x2"` (quad) — over the **single** scene, renderer, and canvas: panes are `setViewport`/`setScissor` regions, never separate WebGL contexts. Each pane owns its own camera pair (perspective + orthographic — projection is per-pane) and its own `OrbitControls`; only camera state (direction/up/ortho) is per-pane — model, overlays, selection, clip plane, and display mode stay global.

```typescript
getPaneLayout(): PaneLayoutId
setPaneLayout(layout: PaneLayoutId): void
setFocusedPane(index: number): void
onFocusChanged(callback: (index: number) => void): void
getPaneViewStates(): PaneViewState[]
applyPaneCameraState(index: number, state: PaneViewState): void
```

- `PaneLayoutId = "1x1" | "1x2" | "2x1" | "2x2"` — see `src/webview/viewerPanes.ts` for the pure, unit-tested layout math.
- `setPaneLayout` creates/disposes panes: the **focused** pane's state survives in both directions — collapsing keeps exactly what the user was looking at; expanding seeds every new pane with a copy of the focused view (all panes start identical, then orbit independently).
- `getPaneViewStates` / `applyPaneCameraState` are the per-pane persistence primitives `main.ts`'s `scheduleViewSave`/`applyViewState` use for `.view.json` — one `PaneViewState` (direction/up/ortho) per pane, row-major.
- **Every no-argument camera API** (`fitView`/`resetView`/`rotateView`/`panView`/`zoomView`/`setViewDirection`/`setOrthographic`/`getViewDirection`/`getCameraUp`/`isOrthographic`/`setCameraUp`/`frameFromDirection`) targets the **focused pane**, so all pre-existing call sites keep their exact semantics.
- Focus moves on a `pointerdown` inside another pane (the capture-phase gate listener, which also enables only that pane's `OrbitControls` so N instances never fight over one drag); `onFocusChanged` lets `main.ts` re-sync UI that mirrors focused-pane state (the Persp/Ortho button label).
- An edit-driven model rebuild (`setModel`) re-frames **every** pane along its own current direction.
- The orientation cube renders into (and is clickable within) the focused pane's corner only; the transform gizmo retargets `TransformControls.camera` and its `viewport` (a native three.js property for sub-viewport pointer math, verified against the installed source) to the focused pane.
- A fresh `Viewer` always starts at `"1x1"` — this is what keeps the headless render harness (`renderService.ts`, which posts no layout message) rendering one full-canvas view.
- The View ▾ **layout picker** (`#layout-group`, four icon buttons `1×1`/`1×2`/`2×1`/`2×2`) replaces the Phase 1 checkbox; `reflectLayoutPicker(layout)` mirrors the current layout, and `setPaneDividersForLayout(layout)` shows the vertical divider for `1×2`/`2×2` and the horizontal one for `2×1`/`2×2`. A layout change calls `scheduleViewSave` so it persists (Phase 2: `layout` + per-pane `panes` as siblings of `view` in `<model>.view.json`, tolerant-parse — see [File Formats](./file-formats.md)).
- OrbitControls has no viewport awareness (its drag sensitivity divides by the full canvas height), so per-pane `rotateSpeed`/`panSpeed` are compensated by `canvasHeight / paneHeight` — exact for `1×1`/`2×2` and for rotation + perspective pan in the `1×2` variants (both divide by `clientHeight`). Stops being exact for **orthographic pan** in non-square pane layouts (ortho's horizontal pan divides by `clientWidth` while the factor only corrects for height: `1×2` leaves ortho horizontal pan ~2× slow; `2×1` leaves it ~2× fast). One `panSpeed` scalar cannot express per-axis factors — the height-based factor stays the best single compromise.
- Interaction with the transform gizmo inside a split view (drag begun in the focused pane) is the one piece verified against the installed three.js source but **not** by an automated probe — see AGENTS.md's "Verify a change" for the manual F5 steps.
- **Linked cameras (Phase 3):** one View ▾ checkbox `#link-cameras` (`role="menuitemcheckbox"`, `aria-checked`) flips `setCamerasLinked`; `linkedCamera`/`camerasLinked` messages come from the host relay. Receiver applies via `setCameraUp`/`applyOrtho`/`frameFromDirection` from its own bbox; loop-suppressed via `applyingLinkedCamera` + `viewSaveTimer` clear, gated on `hasAppliedInitialView`.

**Model management:**

```typescript
getModel(): THREE.Object3D | null
```

Returns the currently displayed model, or `null` if none has loaded yet. Used by `main.ts`'s `"exportMesh"` handler to hand the model to `exportModel()`.

```typescript
getModelExtents(): { size: [number, number, number]; diagonal: number } | null
```

The current model's world-space bounding-box dimensions and diagonal, or `null` if no model is loaded (or its box is empty). Recomputed on demand with the same `Box3` math `frame()` uses, so it automatically tracks edit-driven model rebuilds. Feeds the FE Mesh panel's bbox-derived default size and element-count estimate (`meshSizeHeuristics.ts`) — display-only, never mutates geometry.

```typescript
setSketchInteraction(handler: SketchInteractionHandler | null): void
planePointFromClient(clientX: number, clientY: number, plane: { origin: Vec3; normal: Vec3 }): Vec3 | null
projectModelPoint(point: Vec3): { x: number; y: number } | null
setSketchPreview(segments: ReadonlyArray<[Vec3, Vec3]>, points: ReadonlyArray<Vec3>): void
getSketchPreviewCounts(): { segments: number; points: number }
setReferenceUnderlay(opts: ReferenceUnderlayOptions | null): void
clearReferenceUnderlay(): void
hasReferenceUnderlay(): boolean
getReferenceUnderlayInfo(): { width: number; height: number; opacity: number; offsetU: number; offsetV: number } | null
```

Sketch interaction lives in `src/webview/viewer.ts` and is driven by `main.ts`'s draw/drag state machine. `setSketchInteraction(handler)` installs capture-phase pointer listeners on the WebGL canvas (so an active sketch gesture owns the pointer before OrbitControls and entity picking); the handler receives client coordinates and a model-space plane hit (`planePointFromClient` undoes the up-axis display rotation, returning `null` when the ray misses the plane), and `projectModelPoint` maps a model-space point back to focused-pane client coordinates (used for the 14 px drag hit test). `setSketchPreview(segments, points)` replaces a scene-sibling overlay group (`LineSegments` + `Points`, unlit, `depthTest: false`) used for the local rubber-band / drag preview — pointer moves only rebuild this overlay, never a kernel call; `setModel` clears it while a loaded reference underlay survives geometry rebuilds (it is cleared only by `clearReferenceUnderlay`, `setReferenceUnderlay(null)`, or `dispose()`), and `setUpAxis` re-orients both overlays with the model. `setReferenceUnderlay` places a double-sided, translucent textured quad on a sketch plane at `origin + offsetU·u + offsetV·v` with explicit width/height/opacity, stores its summary for `getReferenceUnderlayInfo`, and disposes its texture/geometry/material on replacement or clear. None of these overlays is part of `model`, so picking ignores them.

```typescript
setModel(object: THREE.Object3D, opts?: { autoFit?: boolean }): void
```

Replaces the current model. Calls `clearModel()`, adds the new object to the scene, applies the current display mode to all meshes (`applyDisplayMode()`, see below), then frames it: `fitAllPanes()` (preserving every pane's CURRENT view direction) on every call after the document's first — gated through `shouldSkipAutoReframe()` when `opts.autoFit !== false` (the edit path: the rebuild's new bounds are tested against the last padded fit sphere `R = rawRadius * 1.5`; when contained the reframe is skipped so the camera stops twitching on every small edit — roadmap "Render on demand"). `opts.autoFit === false` (a genuine file load / file swap, threaded from `provider.ts`'s `loadModel(!showProgress)` via `HostToWebview.geometry.autoFit` and `main.ts`'s `rebuildMeshModel({autoFit})`) always reframes; the very first call (`hasModelEverLoaded` `false`) still frames nothing at all — tracked via a private `hasModelEverLoaded` flag, `false` until this method's first invocation for the webview's session (a fresh webview page is created per open document tab, so this reliably distinguishes "genuine first load" from an edit-driven re-tessellation/mesh rebuild). On first load, the CALLER (`main.ts`'s `applyInitialViewIfNeeded`) is responsible for framing — either restoring a persisted `ViewState` or falling back to `resetView()`'s default isometric — once the `"viewState"` sidecar message has also arrived (roadmap "View-state persistence", closed; see AGENTS.md). Before this feature, `setModel()` unconditionally called `resetView()` on EVERY call, resetting the camera on every single edit, not just on reopen — a bigger, more-repeated friction than the roadmap item's literal framing.

```typescript
clearModel(): void
```

Removes the current model from the scene, disposes all geometries and materials (recursive), and resets the root reference.

```typescript
applyDefaults(d: { background: string; showGridAndAxes: boolean; upAxis: 'y' | 'z' }): void
render(): void
captureScreenshotBase64(): string
```

`applyDefaults` handles the `"viewerDefaults"` message: sets `scene.background` and `grid`/`axes.visible` immediately (scene-level, independent of whether a model is loaded), and stores `upAxis` to apply at the *next* `setModel()` call — `setModel()` rotates the loaded model **root** (`object.rotation.x = -π/2` for `upAxis === "z"`), never `THREE.Object3D.DEFAULT_UP` (a static shared by every `Object3D` including the gizmo/helpers). `resetView()`'s isometric direction is defined in the camera's fixed Y-up world frame and is unaffected either way. `render()` forces an immediate `renderer.render()` call and `captureScreenshotBase64()` reads `renderer.domElement.toDataURL("image/png")` (minus the `data:` prefix) — together they back the `"screenshotRequest"` handler, avoiding a persistent `preserveDrawingBuffer: true` renderer flag.

```typescript
setMeshOverlay(obj: THREE.Object3D | null): void
```

Replaces the generated FE-mesh overlay (from `geometryBuilder.buildFEMesh()`). Disposes the previous overlay's geometries/materials and removes it from the scene — the overlay is a **sibling of `model`**, never one of its children, so toggling it off leaves the original geometry completely untouched. Pass `null` to just clear the overlay. `setModel()` calls `this.setMeshOverlay(null)` as its very first line: a previously-generated overlay was computed from the *old* geometry and must not linger looking valid over a newly-loaded model.

`setMeshOverlay()` also toggles the model's shaded faces via the private `refreshModelFacesVisibility()` helper: faces are hidden whenever the mesh overlay OR the colour-field overlay (below) exists and is visible, restored only once neither is. This was refactored from an earlier version that had `setMeshOverlay` unconditionally decide visibility itself (`setModelFacesVisible(this.meshOverlay === null)`) — that stopped composing correctly once a second, independent overlay (`colorFieldOverlay`) also wanted to hide the same faces, since either one's own set/clear/toggle would stomp on the other's state. Two opaque solids/overlays occupying the same space are illegible layered on top of each other; this is display-only (`Object3D.visible`), never touches geometry.

```typescript
setMeshOverlayVisible(visible: boolean): void
```

Shows/hides the *current* overlay in place (`Object3D.visible`) without disposing it, calling `refreshModelFacesVisibility()` the same way `setMeshOverlay` does. This is what the toolbar's FE Mesh toggle calls — switching it off then back on must redisplay the same generated mesh instantly, with no re-run of Generate needed. A no-op when `meshOverlay` is `null` (nothing generated yet). Distinct from `setMeshOverlay(null)`, which actually disposes the overlay and is reserved for a new model loading, the panel's Clear button, or a fresh Generate replacing it with a new one.

```typescript
setWorstElementsOverlay(obj: THREE.Object3D | null): void
setWorstElementsOverlayVisible(visible: boolean): void
```

Same dispose/replace and show/hide-in-place pair as `setMeshOverlay`/ `setMeshOverlayVisible` above, for the worst-quality-elements highlight overlay (from `geometryBuilder.buildWorstElementsHighlight()`) — but deliberately **independent** of `meshOverlay`'s own lifecycle: clearing/ replacing the FE-mesh overlay does NOT implicitly clear this one; `main.ts`'s wiring calls both explicitly at every site that needs to (a fresh `"meshingResult"`, the panel's Clear button), the same way it already keeps `meshingEnabled`'s toggle state in sync alongside `setMeshOverlay` rather than `Viewer` inferring it internally. `setModel()` does clear it unconditionally (alongside `setMeshOverlay(null)`) as part of the "a previous overlay was computed from the old geometry" rule above. Unlike the base FE-mesh overlay, this one does **not** toggle the model's face visibility — it's meant to be seen *through* whatever else is displayed (see `buildWorstElementsHighlight` below), so there's nothing to hide/restore.

```typescript
setConstraintLinksOverlay(obj: THREE.Object3D | null, opts?: { followModel?: boolean }): void
setConstraintLinksVisible(visible: boolean): void
getConstraintLinksInfo(): { segments: number; visible: boolean } | null
```

The hanging-node constraint links (slave→master segments, from `geometryBuilder.buildConstraintLinks()` for a generated octree or `buildFileConstraintLinks()` for an opened `.mdpa`): the same dispose/replace and show/hide-in-place pair as the worst-elements overlay, independent of `meshOverlay`'s lifecycle and cleared by `setModel()`. `followModel` is for links in a source file's coordinates, which copy the model's up-axis position/rotation/scale exactly as the Geometry overlay does; links of a generated mesh share the FE-mesh overlay's positions and do not. Drawn through the model (`depthTest: false`) in `--cad-constraint-link` amber, re-coloured by `applyTheme()`. `main.ts` keeps the `#meshing-links-toggle` button (hidden until links exist, off by default) in step; its Clear only disposes links it created.

```typescript
setColorFieldOverlay(obj: THREE.Object3D | null): void
```

The "colour by scalar field" overlay (roadmap item, closed) — same dispose/replace pattern as `setMeshOverlay`, built from `geometryBuilder.buildColorFieldOverlay()`. Pass `null` to clear it (picking "None" in the field selector, or `setModel()`'s own unconditional clear on every fresh model load/edit rebuild — a colour-field view is only ever meaningful for the exact pristine geometry its values were correlated against, so any model change invalidates it the same way `importedRegionInfo` is invalidated by an edit). Composes with `setMeshOverlay`/`setMeshOverlayVisible` via `refreshModelFacesVisibility()` (see above) rather than hiding/showing faces itself.

**Camera operations:**

```typescript
fitView(): void
```

Computes the bounding sphere of the model and repositions the camera to frame it while keeping the current view direction. Also adjusts `OrbitControls.target` to the sphere center and updates near/far clip planes.

```typescript
frameFromDirection(direction: THREE.Vector3): void
```

Frames the model along an arbitrary view direction — computes distance/target from the model's current bounding box, same math `fitView()`/`resetView()` use, but for a caller-supplied direction rather than the current or hardcoded-isometric one. Used by `main.ts`'s `applyInitialViewIfNeeded()` to restore a persisted `ViewState.viewDirection` on first load.

```typescript
frameSelection(entities: SelectedEntity[]): "framed" | "empty" | "hidden-or-stale"
```

Frames the transient selection in the focused pane, keeping the pane's current viewing orientation — roadmap Tier 1 "Zoom to selection". Goes through `frameBox` (same ortho/perspective split and 1.5x margin `screenshot_shape` uses headless) over `selectionBounds.ts`'s union, so it touches none of the model-scoped state `framePane` owns (`pickThreshold`, `pointSpriteScale`, `lastFitSphere`). `"empty"` (nothing selected, or no model) and `"hidden-or-stale"` (every selected object hidden, or its ids renumbered away) are distinct so the caller can say which happened. Driven from `main.ts`'s `zoomToSelection()` — one choke point for the Select menu's **Zoom to selection** button and the `zoomToSelection` host message behind the `cad-preview.zoomToSelection` focused-editor command.

```typescript
resetView(): void
```

Resets the view direction to the default isometric `(1, 0.8, 1)` (normalized) — a thin wrapper around `frameFromDirection()`. Called by `main.ts`'s `applyInitialViewIfNeeded()` on a document's first load when no persisted `ViewState` exists (see `setModel()` above) — no longer called unconditionally by `setModel()` itself.

```typescript
rotateView(azimuthDeg: number, polarDeg: number): void
```

Orbits the camera by the given azimuth and polar increments (degrees) via `cameraControls.orbit()`. Then calls `controls.update()`.

```typescript
panView(dxFrac: number, dyFrac: number): void
```

Pans both the camera and `OrbitControls.target` by fractions of the viewport via `cameraControls.pan()`. Then calls `controls.update()`.

```typescript
zoomView(factor: number): void
```

Dollies the camera toward/away from the target by the given multiplier via `cameraControls.dolly()`. Then calls `controls.update()`.

```typescript
setViewDirection(dir: THREE.Vector3): void
```

Repositions the camera along `dir` (from the current target) without changing the orbit distance. Uses `cameraControls.setDirection()`.

```typescript
getViewDirection(): THREE.Vector3
```

Returns the normalized vector from the current OrbitControls target to the camera.

```typescript
getCameraUp(): THREE.Vector3
```

Returns `camera.up` (the "up" vector used by OrbitControls).

```typescript
isOrthographic(): boolean
```

Whether `activeCamera` is currently the orthographic camera — `this.activeCamera instanceof THREE.OrthographicCamera`. The single source of truth `main.ts`'s Persp/Ortho toggle and the view-state save/restore both read, rather than each maintaining their own boolean that could drift from the real camera in use.

```typescript
onViewChanged(callback: () => void): void
```

Registers a callback fired on every camera movement — `controls.addEventListener("change", callback)`. Covers orbit/pan/dolly (drag or the stepped toolbar buttons), `fitView`/`resetView`/`frameFromDirection`, `setViewDirection`/`setCameraUp`, and `setOrthographic`'s own re-frame, since every one of those ends in `controls.update()`, which `OrbitControls` only actually dispatches `"change"` for when the camera genuinely moved. `main.ts`'s view-state autosave (roadmap "View-state persistence", closed) is the one caller; it gates on its own `hasAppliedInitialView` flag so a document's initial framing (restored or default-isometric) doesn't itself trigger a save — see the protocol reference's [`viewChanged`](./protocol.md#viewchanged) entry.

```typescript
setOrthographic(enabled: boolean): void
```

Toggles between perspective and orthographic projection. **Not a reconstruction** — swaps which of the two camera objects created in the constructor is `activeCamera` (and `controls.object`; three.js's `OrbitControls` supports retargeting at runtime, and its own dolly/zoom logic already branches on `camera.isPerspectiveCamera`/`isOrthographicCamera`, so mouse-wheel zoom keeps working correctly across the swap with no extra code). Copies position/near/far from the outgoing camera so the view doesn't jump, then calls the private `frame()` along the same view direction to size the newly-active camera correctly — `frame()` already branches per camera type (fov-based distance for perspective; frustum `left/right/top/bottom`/`zoom` for orthographic, `this.orthoHalfHeight` tracking the last-framed half-height so `onResize` can recompute the frustum for a new aspect ratio without a full reframe). `cameraControls.ts`'s `pan`/`dolly` (the two FOV/zoom-dependent functions) also branch per camera type — see that module's section below. `rotateView`/`panView`/`zoomView`/`setViewDirection`/`getViewDirection`/ `getCameraUp` above all operate on `this.activeCamera`, not a hardcoded field, so they work unchanged after a toggle.

**Scene state:**

**Point rendering:** each `frame()` call (via `fitView`/`resetView`/`frameFromDirection`/`setOrthographic`) computes `pointSpriteScale = radius * 0.01` (the model's bounding-sphere radius, same input `pickThreshold` already uses) and applies it to every `THREE.Sprite`'s `.scale` in the model — this keeps point markers a roughly constant fraction of model size regardless of scale. This is a separate mechanism from `raycaster.params.Line.threshold` (Line-only); sprites have their own hit-testing via `THREE.Sprite`'s native raycasting.

```typescript
highlightGroup(groupId: string | null): void
highlightGroups(groupIds: string[] | null): void
```

If `groupId` is non-null, dims all meshes in the model except the one whose `userData.groupId` matches — opacity set to `baseOpacity * 0.08` for dimmed meshes, `baseOpacity` for the selected one (`transparent` follows whether the result is `< 1`). If `groupId` is null, restores all meshes to `baseOpacity`. **Composes with `setOpacity()` below rather than clobbering it**: `baseOpacity` is read from each material's `userData.baseOpacity` (defaulting to 1) — the same slot `setOpacity` writes — so dragging the Appearance panel's opacity slider to 0.5 and then spotlighting a tree node keeps the rest of the model at 0.5×0.08, not a hardcoded 0.08 that would silently ignore the slider, and the spotlighted group stays at 0.5, not a hardcoded 1.0 that would override it. `highlightedGroupId` remembers the last call so `setOpacity` can re-apply the same spotlight on top of a new baseline. `highlightGroups` is the multi-id form — an assembly tree row's descendant leaves in one traversal with a `Set` lookup; `highlightGroup` delegates to it. `highlightedGroupIds` carries the set so `setOpacity`/`setGuideIds`/`applyDisplayMode` re-apply without losing a group selection.

```typescript
setWireframe(on: boolean): void
```

Sets `material.wireframe` on every mesh in the scene. Memoizes the state so `setModel()` can re-apply it. Also the low-level primitive `setDisplayMode("wireframe")` drives internally, and that `render_snapshot`'s per-call `wireframe` override (`renderService.ts`) calls directly, bypassing display mode entirely — a disposable headless page has no interactive display-mode state to preserve.

```typescript
toggleGrid(): void
```

Toggles the visibility of the `GridHelper` and `AxesHelper`.

```typescript
getDisplayMode(): DisplayMode
setDisplayMode(mode: DisplayMode): void
```

`DisplayMode = "shaded" | "wireframe" | "xray" | "hiddenLines" | "flat" | "geometry" | "zebra"` (`src/webview/displayMode.ts`, DOM/Three.js-free — shared by `viewer.ts` and the `#display-mode-group` button wiring so they can't drift). Session-only, re-applied to every fresh material on `setModel()`. **Zebra** swaps each surface mesh to a cached clone of its standard material (`userData.zebraMaterial`) whose fragment shader gets a stripe term injected through `onBeforeCompile` — `step(fract(dot(reflect(viewDir, normal), axis) · count/2 + ¼))`, lit colour vs the 0.12-darkened colour. The colour stays in `color`/`userData.baseColor` (Part colours are never re-themed) and `emissive` selection still works; `Viewer.setZebra({count, axis})` only mutates shared uniforms and calls `requestRender()`. Internally:

- **shaded/wireframe/xray**: the mesh's original `MeshStandardMaterial` (`userData.standardMaterial`, captured once on this method's first run per mesh); wireframe drives `setWireframe(mode === "wireframe")`; xray folds an extra `0.35` multiplier into `highlightGroup()`'s existing `baseOpacity` composition (see `displayOpacityFactor()`) rather than being a separate opacity writer.
- **flat**: swaps `mesh.material` to a lazily-built, cached unlit `MeshBasicMaterial` (`userData.flatMaterial`) — a genuine material-class swap, the one exception to this codebase's "materials built once, only properties mutated" convention. Since `MeshBasicMaterial` has no `.emissive`, `renderSelection()`'s face branch falls back to a direct `.color` swap (the same technique edges/points already use) when `"emissive" in mat` is false. **Callers MUST call `setEntityColors()` + `renderSelection()` (or `main.ts`'s `refreshColors()`, which does both) right after `setDisplayMode()`** — the newly-active material starts at its default colour/no highlight, since colours/selection aren't tracked per-material internally.
- **geometry**: faces fold `GEOMETRY_FACE_OPACITY` (0.12) into `displayOpacityFactor()`; `buildGeometryOverlay()` builds `geometryOverlay`, a scene-sibling `THREE.Group` (like `hiddenLineGhosts`, so unpickable) of `depthTest:false` copies of every edge line in `--cad-geometry-edge` plus one `Box3Helper` shell per solid coloured by `solidColor(solidIndexOf(groupId))` (`src/webview/geometryStyle.ts`, pure). Point sprites are enlarged by `GEOMETRY_POINT_SCALE` and drawn without depth test (`applyGeometryPoints()`). `main.ts` shows/hides `#geometry-legend`. `getGeometryOverlayCounts()` is the test accessor. Webview-only: not in `render_snapshot`'s mode enum.
- **hiddenLines**: builds/tears down `hiddenLineGhosts`, a `THREE.Group` of dimmed, `depthTest:false`/`depthWrite:false`, `transparent:true` copies of every edge line (sharing geometry with the real edge, never disposing it) — a scene sibling of `model` like `meshOverlay`, so `collectTargets` (which only ever traverses `model`) never picks them. The layering trick needs no per-pixel occlusion logic: `transparent:true` objects always render in a pass strictly after every opaque object (faces + the real, depth-tested edges), so a ghost paints faintly everywhere its line passes regardless of true depth, while the real edge — drawn first, depth-tested — already painted full-strength wherever it's genuinely visible, staying visually dominant there even though the ghost technically also draws a faint tint on top.

**Live operation preview (`setOpPreview`)**:

`setOpPreview(group: THREE.Group | null, tint?: "add" | "cut" | "ref", bandFaceIds?: Set<string> | null): void`

Replaces the current model with a live preview of the in-progress edit operation, rendering the preview group as a scene sibling of `model` (never a child). While a preview is active, the model is hidden (`model.visible = false`). The preview group carries an intent tint via material lerp: green for additive ops (fuse/add*), red for subtractive ops (cut/holes/shell/split), blue for wire/reference ops (profiles/curves/section/surface-from-lines), and neutral (no tint) for transforms/fillet/chamfer — per kind, documented below. The preview respects `baseOpacity` composition convention, so it never overrides the existing dimming from `highlightGroup()`. Callers must ensure the preview group is properly disposed when the operation is applied or cancelled — `main.ts` handles this via `cancelGizmoPreview()` before every real op commit and on selection/model rebuild. The preview is **not** persisted across document reloads; it resets on every new model load.

- **green** (additive): fuse, add*, feature modeling, patterns
- **red** (subtractive): cut, hole, shell, split
- **blue** (wire/reference): profile, curve, section, surface-from-lines
- **neutral** (transforms/fillet/chamfer): untinted at the whole-overlay level, with the produced band highlighted per-face instead (roadmap Tier 1 "Per-band operation-preview colouring", closed)

**Per-band colouring** (the "Per-band operation-preview colouring" feature, closed): pass the draft op's band face ids and produced faces keep the full-strength intent treatment while retained context recedes (desaturated grey, opacity ×0.45 vs ×0.75 — both via `baseOpacity`, never raw writes). The tint math lives in `src/webview/opPreviewBands.ts` (`applyPreviewTint`, pure THREE, unit-tested headless); `main.ts` looks the band up off `opPreviewResult.opBuckets` by replay-tail index with a status-line legend (`Preview op N — green: …; grey: retained`, N in full-history numbering). A null/empty set keeps the uniform treatment — the neutral fallback for ambiguous roles, missing buckets, and the mesh path (no buckets client-side).

**Appearance (session-only, never persisted — mirrors `toggleGrid`'s "always wins once set"):**

```typescript
setBackground(hex: string): void
setEdgesVisible(visible: boolean): void
setSmoothEdgesVisible(visible: boolean): void
setDetailEdgesVisible(visible: boolean): void
setOpacity(value: number): void
```

`setBackground` is a live override on top of `applyDefaults`' initial `cadPreview.background` value — same split as `showGridAndAxes` (default) vs. `toggleGrid()` (session toggle). `setEdgesVisible`/`setSmoothEdgesVisible`/`setDetailEdgesVisible` compose through one shared private `applyEdgeVisibility()` rather than each writing `.visible` directly — `edgesVisible`/`smoothEdgesHidden`/`detailEdgesHidden` are `Viewer` instance fields (`line.visible = line.userData.edgeBaseVisible !== false && !edgeToggleHides(...)`), so the three toggles can't stomp on each other regardless of click order and never resurrect a line hidden by a Part/layer (`applyPartVisibility` stores its base visibility in `userData.edgeBaseVisible`). `setSmoothEdgesVisible(false)` hides only edges tagged `userData.smooth` (set by `geometryBuilder.ts`'s `buildEdgeLine` from `EncodedEdge.smooth`) — tangent patch-seam continuations, not genuine feature edges — leaving everything else alone; the default is `true` (shown), so an existing document looks unchanged until the user opts in via the View ▾ menu's "Hide smooth edges" item. `setDetailEdgesVisible(false)` likewise hides only `userData.detail` edges (host-classified straight edges between two small faces; `EncodedEdge.detail` / `detailEdges.ts`), leaving circular hole rims and large-face edges untouched. `setModel()` calls `applyEdgeVisibility()` after swapping in the fresh model, so all three toggles survive edits/rebuilds. `setOpacity` writes `value` to every current face material's `userData.baseOpacity` (and to a `modelOpacity` field re-applied to fresh materials on the next `setModel()`, since a model rebuild after an edit creates brand-new materials with no baseline), then re-invokes `highlightGroup()` with whatever spotlight was last active so the two compose correctly (see `highlightGroup` above).

**Clipping (display-only, distinct from the `section` edit op — never touches the model):**

```typescript
setClippingPlane(plane: THREE.Plane | null): void
```

Sets/clears the live clipping plane, toggling `renderer.localClippingEnabled` and assigning `material.clippingPlanes = plane ? [plane] : []` across every material on `model`, `meshOverlay`, `worstElementsOverlay`, and `hiddenLineGhosts` (each needs the same plane — re-applied automatically from `setModel()`/`setMeshOverlay()`/`setWorstElementsOverlay()` too, since fresh materials from any rebuild start with no clipping state). Callers compute `plane` via `clipping.ts`'s `planeForAxis()` from the model's current bounding box.

The cut face is a real solid cap, not see-through — `clipCap.ts`'s stencil-buffer technique (see `AGENTS.md`'s clipping section for the full write-up). `setClippingPlane` takes one of two paths depending on whether the change is structural: `rebuildClipCap()` (dispose+recreate the stencil-marker meshes) only when clipping just turned on, `model`/overlay content changed, or Part/assembly-group visibility changed (via the coalesced `requestClipCapRebuild`, which batches `applyPartVisibility` + `setGroupsVisible` into one rebuild and supersedes queued rebuilds on fresh geometry); `updateClipCapPlane()` (mutate the shared `Plane` instance in place, reposition the cap) for every other call — in particular the `#clip-offset` slider's `input`-per-tick firing, which a full rebuild every tick would make visibly janky. Target collection uses `traverseVisible` so a hidden ancestor's whole subtree is excluded from the stencil marks.

**Visibility (Parts hide/isolate, Tree per-node hide — display-only, transient, never persisted):**

```typescript
setGroupVisible(groupId: string, visible: boolean): void
setGroupsVisible(groupIds: string[], visible: boolean): void
applyPartVisibility(hiddenEntities: SelectedEntity[], isolatedEntities: SelectedEntity[] | null): void
```

`setGroupVisible` fully hides/shows every object tagged with `groupId` (a solid — the Components tree's per-node eye-toggle operates at this whole-solid granularity, the only depth the tree currently has). `setGroupsVisible` is the multi-id form — an assembly tree row's descendant leaves in one traversal; `setGroupVisible` delegates to it. Distinct from `highlightGroup`'s opacity-dimming: `Object3D.visible = false`, gone entirely, not translucent. `applyPartVisibility` applies the Parts panel's hide/isolate state in one pass: `hiddenEntities` are forced invisible; if `isolatedEntities` is non-null, ONLY those entities are visible, overriding `hiddenEntities` for this call. Handles surfaces (matching either the face's own id or its owning solid's `groupId`, same membership check `renderSelection` uses), lines, and points — unlike `highlightGroup`, which only ever touches `THREE.Mesh`. Composition across repeated calls (e.g. "hide part A, then isolate part B, then clear isolate — A is still hidden") is the **caller's** job: `main.ts` recomputes both sets fresh from `VisibilityState` + `PartsModel.entitiesOf()` on every hide/isolate change, so this method itself needs no memory of prior calls.

**Construction geometry (`setGuideIds(ids: string[]): void`):** marks which entity ids are guide (reference-only) geometry and re-applies the dim. Faces go through `highlightGroup()`'s opacity composition as a `GUIDE_DIM = 0.35` multiplicand (never a raw opacity write — the one-writer rule); edges and points get a direct, safe opacity write (nothing else writes their opacity — `renderSelection` only touches colour). Guides stay visible, pickable, and measurable; `main.ts` keeps the id set (`guideEntityIds`) to refuse them as operands for the six profile-resolution ops, mirroring the host-side enforcement.

```typescript
dispose(): void
```

Full cleanup: disposes model, renderer, and removes the resize observer.

**Measurement (display-only, never an edit op, never persisted):**

```typescript
setMeasureMode(on: boolean): void
setOnMeasurePick(onPick: ((pick: MeasurementPick) => void) | null): void
showMeasurementMarker(point: THREE.Vector3): void
showMeasurementOverlay(linePoints: THREE.Vector3[], anchor: THREE.Vector3, text: string, opts?: { tone?: "normal" | "fail" }): void
clearMeasurementOverlay(): void
showCentreOfMassMarker(local: THREE.Vector3): void   // Mass Properties "Show in view": local = model frame, mapped via model.localToWorld; scene sibling, never picked
clearCentreOfMassMarker(): void                       // also called by setModel()
getCentreOfMassMarkerWorld(): [number, number, number] | null
```

`measureMode` is a **parallel interaction mode**, deliberately independent of `selectionMode`/`SelectionSet` — a click takes measurement priority over the normal Parts/Edits pick when both happen to be active (`onSelectPointerUp`). On a measure-mode hit, `buildMeasurementPick()` (private) assembles a `MeasurementPick` (`src/webview/measurementState.ts`) from the raycast intersection: the world-space hit point (available in the hit loop but normally discarded — the ordinary `onEntityPick` path only forwards the resolved `{entityType, entityId}`), a world-space direction for a `surface`/`line` hit (face normal via the intersection's local `face.normal` + normal matrix, or edge tangent from the two polyline points straddling the hit — used by the "angle" tool), and the picked edge's full world-space polyline (used by "edgeLength"/"radius"). `showMeasurementMarker`/ `showMeasurementOverlay`/`clearMeasurementOverlay` manage a `measurementOverlay` scene-sibling `THREE.Object3D` (same pattern as `meshOverlay`); a 2-point `linePoints` input builds the dimension-glyph group (arrowheads + witness stubs via `buildMeasureDimensionGroup`, sized off `getModelExtents()?.diagonal`) instead of the old bare line. The overlay's label sprite is rescaled every `animate()` frame (`distance-to-camera × 0.06`) to stay a constant on-screen size while zooming — unlike the point-sprite scale in `frame()`, which only updates on fit/reset. `setModel()` clears any measurement overlay, same as it clears the FE-mesh overlay — both refer to geometry that's about to be replaced. `tone: "fail"` recolors the label frame for an out-of-tolerance toleranced pin — a presentation choice derived at render time from the annotation's frozen facts (see [Protocol](./protocol.md)'s `Annotation.tolerance`).

**Transform Gizmo (live drag preview for Move/Rotate/Scale, never itself an edit op):**

```typescript
attachTransformGizmo(pivot: THREE.Vector3, mode: "translate" | "rotate" | "scale"): void
detachTransformGizmo(): void
isGizmoDragging(): boolean
getGizmoDelta(): { positionDelta: THREE.Vector3; quaternionDelta: THREE.Quaternion; scaleDelta: THREE.Vector3; pivot: THREE.Vector3 }
setGizmoHandlers(onChange: () => void, onDraggingChanged: (dragging: boolean) => void): void
```

Wraps three.js's own `TransformControls` (from `three/examples/jsm/controls/TransformControls.js`, already part of the `three` dependency — no new package), attached to a dedicated, permanently-scene-resident, geometry-free proxy `Object3D` (`gizmoProxy`) rather than directly to a real model object — a drag typically needs to move a WHOLE multi-solid selection as one rigid group about their shared bbox centroid, a capability the native single-object `attach()` doesn't have. `attachTransformGizmo(pivot, mode)` resets the proxy to `position = pivot, quaternion = identity, scale = (1,1,1)` on every (re)attach, which is what makes `getGizmoDelta()` trivial — the proxy's CURRENT transform after any drag directly IS the delta (only `positionDelta` needs the pivot subtracted back out). Per-target delta application (`applyTranslateDelta`/`applyRotateDelta`/`applyScaleDelta`/`quaternionToAxisAngle`, `gizmoTransform.ts` below) is pure, DOM-free math the caller (`main.ts`) runs once per selected object on every `onChange` callback. `setGizmoHandlers`' `onDraggingChanged` fires from the underlying `"dragging-changed"` event — genuinely dispatched despite not appearing as a literal string anywhere in the installed three.js source (`TransformControls`' generic `defineProperty` reactive-property setter constructs the event name dynamically) — and is what suspends/resumes `OrbitControls` for the duration of a drag. `onSelectPointerDown`/`onSelectPointerUp` both early-return while `isGizmoDragging()` is true, so a gizmo-handle drag never also triggers entity picking.

**Internal:**

```typescript
private renderGizmo(): void
```

Draws the `OrientationCube` into a 120×120 scissor viewport in the top-left corner using the main renderer. Called at the end of each `animate` frame.

```typescript
private onGizmoPointerDown(event: PointerEvent): void
```

Capture-phase handler on the canvas. If the pointer is within the gizmo rectangle, calls `orientationCube.pick(ndcX, ndcY)` to get a snap direction and calls `setViewDirection()`. Calls `event.stopImmediatePropagation()` to prevent OrbitControls from firing.

### `meshFromGeometry`

```typescript
function meshFromGeometry(geometry: THREE.BufferGeometry): THREE.Mesh
```

Creates a `THREE.Mesh` with a standard grey `MeshStandardMaterial` (color `0xc0c4cc`, metalness `0.1`, roughness `0.7`, `DoubleSide`).

---

## `src/webview/cameraControls.ts`

Pure math functions — no DOM, no renderer, no OrbitControls dependency. Unit-tested headlessly via Vitest.

All functions operate on a `ViewerCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera` union and a `THREE.Vector3` target, mutating `camera.position` and/or `target` in place — `Viewer` keeps both camera types alive and swaps which is active for the ortho/perspective toggle (`Viewer.setOrthographic`). `orbit`/`setDirection`/`viewDirection` are pure position math and work identically on either camera type; `pan`/`dolly` are NOT — perspective's "how far is one pan/dolly unit" derives from FOV (meaningless for an orthographic projection, which has no FOV), so both branch on `camera instanceof THREE.OrthographicCamera`.

```typescript
function orbit(
  camera: ViewerCamera,
  target: THREE.Vector3,
  azimuthDeg: number,
  polarDeg: number
): void
```

Rotates the camera around the target using spherical coordinates. `azimuthDeg` rotates in the horizontal plane; `polarDeg` rotates vertically. Clamps polar angle to `[1°, 179°]` to avoid gimbal lock at the poles.

```typescript
function pan(
  camera: ViewerCamera,
  target: THREE.Vector3,
  dxFrac: number,
  dyFrac: number
): void
```

Translates both camera and target by `dxFrac`/`dyFrac` fractions of the framed extent, in the camera's right/up directions. The "pan unit" (how much world space one fractional unit covers) is `distance-to-target × tan(fov/2)` for a perspective camera; for orthographic, FOV doesn't exist, so it's `(camera.top - camera.bottom) / camera.zoom / 2` instead (the frustum half-height divided by the current zoom). Maintains the camera-to-target distance either way.

```typescript
function dolly(
  camera: ViewerCamera,
  target: THREE.Vector3,
  factor: number
): void
```

Perspective: moves the camera toward (`factor < 1`) or away from (`factor > 1`) the target, scaling the distance by `factor`; does not move the target. Orthographic: moving position has **no** visual zoom effect under a parallel projection, so the equivalent is scaling `camera.zoom` by `1/factor` instead (position untouched) — matches how three.js's own `OrbitControls` dollies an orthographic camera on mouse-wheel.

```typescript
function setDirection(
  camera: ViewerCamera,
  target: THREE.Vector3,
  dir: THREE.Vector3
): void
```

Repositions the camera along the direction `dir` (normalized) from the target, maintaining the current camera-to-target distance.

```typescript
function viewDirection(
  camera: ViewerCamera,
  target: THREE.Vector3
): THREE.Vector3
```

Returns the normalized vector from the target to the camera (`camera.position.clone().sub(target).normalize()`).

---

## `src/webview/viewerPanes.ts`

Pure pane-layout math for split view (roadmap "Split view", Phases 1+2) — DOM-free and unit-tested (`viewerPanes.test.ts`), following the `clipping.ts`/`cameraControls.ts` precedent of keeping the math testable and leaving only the three.js application in `viewer.ts`. All coordinates are CSS pixels (the space `getBoundingClientRect()` reports).

```typescript
type PaneLayoutId = "1x1" | "1x2" | "2x1" | "2x2"
interface PaneRect { x: number; y: number; width: number; height: number } // top-left origin
function paneCount(layout: PaneLayoutId): number
function computePaneRects(layout: PaneLayoutId, cssWidth: number, cssHeight: number): PaneRect[]
function paneAtPoint(rects: PaneRect[], cssX: number, cssY: number): number // -1 if outside
function ndcInPane(rect: PaneRect, cssX: number, cssY: number): { x: number; y: number }
function glViewportForPane(rect: PaneRect, cssHeight: number): { x: number; y: number; width: number; height: number }
```

- `computePaneRects` orders panes row-major (0 = top-left … 3 = bottom-right). The split point rounds and the last row/column absorbs the remainder, so rects always tile the canvas exactly — no gaps, no overlaps, integer edges for odd pixel counts (unit-tested).
- `paneAtPoint` gives boundary points to exactly one pane (right/bottom edges are exclusive), so a click can never pick two panes.
- `ndcInPane` is the pane-relative NDC (`-1..1`, +Y up) that feeds `Raycaster.setFromCamera` when picking inside a scissored viewport.
- `glViewportForPane` converts to the bottom-left-origin rect `renderer.setViewport`/`setScissor` and `TransformControls.viewport` expect.

---

## `src/webview/gizmoTransform.ts`

Pure math — no DOM, no THREE renderer, no `TransformControls` dependency (only `THREE.Vector3`/`THREE.Quaternion`). Unit-tested headlessly via Vitest. Backs the Transform Gizmo (`Viewer.attachTransformGizmo`/`getGizmoDelta`, above) and its grid/entity-point snapping.

```typescript
interface GizmoDelta {
  positionDelta: THREE.Vector3
  quaternionDelta: THREE.Quaternion
  scaleDelta: THREE.Vector3
  pivot: THREE.Vector3
}
interface TransformBase {
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: THREE.Vector3
}
```

`GizmoDelta` is what `Viewer.getGizmoDelta()` returns — the gizmo proxy's own transform after a drag, reinterpreted as a delta since the proxy always starts each attach at identity. `TransformBase` is one target object's transform captured fresh at drag START (`main.ts` snapshots one per selected volume when `onDraggingChanged(true)` fires).

```typescript
function applyTranslateDelta(base: TransformBase, delta: GizmoDelta): { position: THREE.Vector3 }
function applyRotateDelta(base: TransformBase, delta: GizmoDelta): { position: THREE.Vector3; quaternion: THREE.Quaternion }
function applyScaleDelta(base: TransformBase, delta: GizmoDelta): { position: THREE.Vector3; scale: THREE.Vector3 }
```

All three apply `delta` to `base` **about `delta.pivot`, not about the target's own position** — `applyRotateDelta`/`applyScaleDelta` move an off-centre target's position too, not just its orientation/size (verified in `gizmoTransform.test.ts` with a target exactly AT the pivot, where the position term correctly reduces to zero). `applyScaleDelta`'s formula (`pivot + scaleDelta·(basePosition − pivot)`, applied component-wise) is the identical affine transform `occtOperations.ts`'s non-uniform-scale edit op already computes server-side via `gp_GTrsf`, so the live gizmo preview and the eventual real B-rep replay agree on what "scale about a centre" means.

```typescript
function quaternionToAxisAngle(q: THREE.Quaternion): { axis: THREE.Vector3; angleRad: number }
```

Decomposes a rotation delta into the `axisDir`/`angleDeg` fields the `rotate` edit op actually needs (no THREE built-in does this) — handles both a single-axis ring drag and the free/screen-facing ring uniformly. Degenerates to the +Z axis at zero rotation (an arbitrary but stable choice, never NaN).

```typescript
function snapTranslateDelta(positionDelta: THREE.Vector3, gridSize: number): THREE.Vector3
function nearestSnapPoint(position: THREE.Vector3, candidates: THREE.Vector3[], tolerance: number): THREE.Vector3 | null
```

Grid and entity-point snapping (`main.ts`'s wiring for **View ▾ → Snap to grid / Snap to points**), applied only during a Translate drag. `snapTranslateDelta` rounds the SHARED drag delta to the nearest multiple of `gridSize` **once**, before any per-target loop, so a multi-target drag still moves as one rigid group with relative spacing exactly preserved (`gridSize <= 0` is a no-op passthrough, i.e. disabled). `nearestSnapPoint` instead runs **per target**, against each target's own candidate resulting position, against a plain array of `point-N` sprite world positions (`main.ts`'s `collectSnapPoints()`) — returns the closest candidate within `tolerance`, or `null`. Because it's per-target rather than shared, different targets in the same multi-selection drag may legitimately snap to different nearby points; when both toggles are on, point-snap wins for whichever target found a candidate within tolerance, grid-snap still applies to any target that didn't. For **exactly one** target, `main.ts` writes `snapped - basePosition` into the Move form's `vec`, so Apply commits the position the preview showed; a multi-target drag remains preview-only because one `translate.vec` cannot carry a per-target delta (the form hint says so).

---

## `src/webview/orientationCube.ts`

### `OrientationCube`

A labeled 3D orientation gizmo. Has its own `THREE.Scene` and `THREE.OrthographicCamera` but **no `WebGLRenderer`**. Drawn by `Viewer.renderGizmo()` via scissor viewport.

```typescript
class OrientationCube {
  readonly scene: THREE.Scene
  readonly viewCamera: THREE.Camera
  constructor()
}
```

The cube is a `THREE.BoxGeometry(1,1,1)` with six `MeshStandardMaterial`s, one per face. Each material uses a `CanvasTexture` with a drawn label:

| Face index | Label | Standard view |
| ---------- | ----- | ------------- |
| 0          | +X    | Right         |
| 1          | -X    | Left          |
| 2          | +Y    | Top           |
| 3          | -Y    | Bottom        |
| 4          | +Z    | Front         |
| 5          | -Z    | Back          |

Three RGB axis arrows (`ArrowHelper`) are added to the scene alongside the cube.

```typescript
syncCamera(dir: THREE.Vector3, up: THREE.Vector3): void
```

Aligns the gizmo camera to match the main view. `dir` is the view direction (target → camera); `up` is `camera.up`.

```typescript
pick(ndcX: number, ndcY: number): THREE.Vector3 | null
```

Casts a ray from NDC coordinates `(ndcX, ndcY)` into the gizmo scene. Returns the face normal (in world space) of the first intersected face, or `null` if nothing was hit. The caller (`Viewer.onGizmoPointerDown`) converts NDC to the gizmo viewport's local coordinate space before calling this.

```typescript
dispose(): void
```

Disposes geometries, materials, and textures.

### `faceNormalToDirection`

```typescript
function faceNormalToDirection(n: THREE.Vector3): THREE.Vector3
```

Snaps a face normal (which may be slightly off-axis due to floating point) to the nearest cardinal axis direction (`±X`, `±Y`, `±Z`). Returns a unit vector along that axis.

### `makeLabelTexture`

```typescript
function makeLabelTexture(text: string): THREE.CanvasTexture
```

Draws `text` centered on a 64×64 `<canvas>` with a colored background matching the axis color convention (red for X, green for Y, blue for Z, grey for opposite faces). Returns a `THREE.CanvasTexture`.

---

## `src/webview/entityExplain.ts`

Pure, DOM-free content for the two "what am I pointing at?" affordances; `main.ts` owns the
elements (`#hover-tip`, `#inspector-card`, both inside `#app`).

```typescript
function inspectorContent(facts: EntityFacts): { title: string; entityId: string; rows: InspectorRow[] };
function hoverContent(entityId: string, opPositions: readonly number[] | undefined): { id: string; ops: string };
function num(v: number): string;
```

`inspectorContent` is the interesting half: it maps a classification to a title ("Cylindrical
face", "Circular edge") and emits **only the rows that classification gives meaning to**. A planar
face gets `Normal` and `On plane`; a cylindrical one gets neither, because `EntityFacts` returns
`null` for both — this is where that null becomes an absent row rather than a blank one. A vertex's
bbox diagonal is dropped too, since it is always 0.

`hoverContent` says **"mentioned by op N"**, never "used by". Entity ids are positional, so the
same string in two ops can denote different topology once an intervening op renumbers; claiming
otherwise would be unsupportable. Positions are 1-based op numbers, matching the Edits history.

### Wiring

`Viewer.setPointerWorldHandler(cb)` is a second consumer of the SAME hover listener, added for the
dock's cursor readout: `cb([x, y, z] | null)` receives the surface point under the pointer in the
**model's own frame** (the world hit is converted with `model.worldToLocal`, which undoes the
Z-up root rotation), in millimetres. It always raycasts against *surface* meshes whatever the pick
mode is — in Line or Point mode the nearest "hit" would be a snapped edge or vertex, and the
readout should say where the cursor is on the part. **It works with selection mode off** — the
listener used to bail out whenever no pick mode was set, which is the normal state — so
`onHoverPointerMove` now does one raycast and only proceeds to the entity-hover path when a pick
mode is active; the tooltip behaviour is unchanged. `null` means the pointer left the model.
`src/webview/dockStats.ts` (pure, unit-tested) formats what the status bar shows:
`formatEntityCounts`, `formatMeshStats` (`mesh 51,200 el · min SICN 0.412`; `formatMeshStatsLong` spells out the node count for its tooltip), and `formatCursor` (`x 142.06  y -18.40  z 27.00 mm`, converted to the Units dropdown's
unit), plus `formatMeshHeaderStat` (the FE Mesh section header's `1,248 el`) and `unsavedEditsLabel`
(the chip's `3 unsaved edits`). The spans live in the full-width `#statusbar` (a sibling of `#layout`,
so it never overlaps the canvas), which also holds `#kernel-status`; `main.ts` finds them by id, so
moving them out of the dock needed no wiring change.

`Viewer.stepHoverCandidate(delta)` steps the hovered entity through `distinctPicks(...)` (`picking.ts`: every distinct entity the ray crosses, front to back) and returns `false` unless more than one is under the cursor; `setCandidateStepHandler(cb)` receives `(index, count)` for the status line, and the next click picks the stepped entity only if the ray's stack is unchanged (`candidateSignature`).

`Viewer.setEntityHoverHandler(cb)` is a hover pick path parallel to
`setEntityPickHandler` — registering one is also what attaches the `pointermove`/`pointerleave`
listeners (there was no `pointermove` on the canvas at all before this). It reuses the click path's
exact pane-relative NDC resolution, so hover and click can never disagree about what is under the
cursor, and is suppressed entirely while a drag owns the pointer (`pointerDownPos` set, or
`transformControls.dragging`) so it neither fights OrbitControls nor disturbs
`onSelectPointerUp`'s 4px drag tolerance. It reports only a *change* of entity, throttled to
roughly one raycast per frame.

**The split between the two affordances is by cost, not preference.** `getEntityFacts` has no
shape cache — every call re-reads the source bytes and replays the whole op list — so hover stays
pure-webview and the host round trip is driven by selection. `opCatalog.ts`'s
`buildEntityReferenceIndex(ops)` is rebuilt in `renderEditsUi()` (the one choke point every
op-list change funnels through: hydration, an edit, undo/redo/jump, external reconciliation) rather
than per hover event, because `EditsModel.list()` deep-clones on every call.

`opCatalog.ts` also gained `referencedEntities(op)`, an exhaustive `switch` with no `default`
mirroring `describeOp`'s, over the eleven operand field names (`targets`, `a`, `b`, `edges`,
`faces`, `profile`, `profiles`, `path`, `faceA`, `faceB`, `openingFaces`). A new `EditOpKind`
becomes a compile error there rather than silently reporting no references — verified by removing
a case and confirming `tsc` raises TS2366.

## `src/webview/selectionGroups.ts`

Computed "select everything like this one" groups for the right-click context menu.

```typescript
interface SelectionGroup { id: string; label: string; entities: SelectedEntity[] }
function selectionGroupsFor(targets: Object3D[], mode: EntityType, entityId: string, toleranceDeg?): SelectionGroup[];
function growSurfaceFacets(targets: Object3D[], seedEntityId: string, maxAngleDeg: number): SelectedEntity[];
function facesWithNormalLike(targets: Object3D[], reference: THREE.Vector3, toleranceDeg?): SelectedEntity[];
function edgesParallelTo(targets: Object3D[], reference: THREE.Vector3, toleranceDeg?): SelectedEntity[];
```

**The reuse of the query-filter vocabulary is exact, and the interesting part is
where the argument comes from.** "Area ≥ this" is literally `applyFaceFilter(targets, "areaGte", …)`
with the **clicked face's own area** as the threshold — the number the filter form otherwise makes
you type. Same for "Length ≥/≤ this" over `applyLineFilter`. No second predicate vocabulary was
introduced, which is what the roadmap required.

`facesWithNormalLike`/`edgesParallelTo` are the two that could not come from the registry directly:
"same as the one under the cursor" takes a **reference entity**, which `FilterOption`'s
`argKind: "none" | "value" | "count"` cannot express. They are composed from `selectFilters.ts`'s
own exported `faceNormal`/`edgeDirection` plus its `DEFAULT_DIRECTION_TOLERANCE_DEG`, so they stay
inside that module's vocabulary rather than forking it. Note the deliberate asymmetry: face
matching is sign-**sensitive** (the far side of a box points the other way and is not "the same
facing"), edge matching is sign-**insensitive** (an edge drawn end-to-start is still parallel),
matching the registry's own `alongX/Y/Z` convention.

A group matching only the clicked entity is dropped — a row reading "(1)" offers nothing a click
has not already done. Volume and point modes return `[]`, the same gate the filter form applies via
`filterSupportsMode`; `main.ts` renders that as an explanatory row rather than a blank menu.

### Wiring

`Viewer.setContextMenuHandler(cb)` reports the entity under a right-click plus the pointer's
**canvas-relative** position, and registering one is also what attaches the `contextmenu` listener
(there was none anywhere before this). `preventDefault()` is called **only once an entity actually
resolves** — right-click over empty space keeps the browser's own menu, since suppressing it there
would remove a capability without offering one.

The menu lives inside `setupSelectionControls`'s closure because it needs `selectMode`/`selecting`
and the same bulk-inject path `runFilter` uses — the same reason `runFilter` was never lifted out.
Hovering a row previews through `viewer.renderSelection()` **directly, never into the
`SelectionSet`**, so moving away restores the real selection with no bookkeeping to undo. Dismissal
is a capture-phase `pointerdown` that `preventDefault()`s, mirroring `dropdownMenu.ts`'s own
discipline: the click that closes the menu must not also reach the canvas and change the selection.

The menu's second row, **Copy reference** (roadmap "Quotable entity references for agent chats"), formats the right-clicked entity — or the whole selection when it contains it — with the pure `entityReference.ts` (`formatEntityReference`/`formatEntityReferences`): `<path>#<id> [— <descriptor>, <measure>] (valid for <N> ops)`, one line per entity. `<path>` is `documentInfo.relativePath` (falling back to `path`); `<N>` is the full op-list length, the index space `render_ops_prefix` uses. Facts come from a `knownEntityFacts` map filled by `entityFactsResult` and cleared on every `renderEditsUi()`; a copy never issues an `entityFactsRequest`. `producingBucketFor(lastOpBuckets, id)` picks the `(op, role)` of a face id found in the LAST op bucket only (earlier buckets' ids may be renumbered); each distinct group costs one `selectorSynthesizeRequest` (own `ref-…` requestId, 15 s timeout, an error or refusal just omits the query), and the line gains `— query <json>`.

The handler's fourth argument is the **world-space hit point**, used by the menu's first row,
**Pin note…** (roadmap Tier 1 "Parity gaps"), which appears in every pick mode. Clicking it
replaces the rows with an inline text field (webviews block `prompt()`): Enter pushes a
`tool: "note"` `Annotation` (anchored to the clicked entity, label at the hit point, no
`linePoints`, no band) onto `AnnotationsModel` — the same `annotationsChanged` path a pinned
measurement takes — and Escape closes the menu without writing anything. `renderAnnotationsList()`
shows notes as `Note: <text>`.

**Pin weld or finish symbol…** follows it on an edge or face of a B-rep source. `symbolForm()` replaces
the rows with the symbol's fields (`#ctx-symbol-type`, `-text`, `-side`, `-length`, `-tail`, `-around`),
checks them with the same `readSymbol` as `pin_annotation` (`src/drawingSymbols.ts`) and pushes a
`tool: "weld"` or `"finish"` `Annotation` with its `symbol`. The Saved list names it with `symbolLabel()`.

## `src/webview/palette.ts`

The 3D scene's colour palette, so the scene tracks VS Code's active theme instead of being
hardcoded for a dark one.

```typescript
interface Palette { face; edge; point; accent; accentFail; mesh; meshWire; worstElement;
                    hiddenLineGhost; background; gridCenter; gridDivision;
                    lightSky; lightGround; lightKey: number }

const PALETTE_FALLBACKS: Readonly<Palette>;
function parseCssColor(raw: string): number | null;
function refreshPalette(): Palette;   // re-reads every --cad-* off document.body
function palette(): Readonly<Palette>;
function paletteColor(key: keyof Palette): number;
```

Each key is backed by a `--cad-*` custom property declared in `media/viewer.css`. **`:root`'s
values must stay byte-identical to `PALETTE_FALLBACKS`** (the pre-theming constants): the default
dark theme has to render exactly as it did before theming existed, and the screenshot harness sets
no body theme class, so it resolves against `:root`. Only `.vscode-light` /
`.vscode-high-contrast*` override — and `.vscode-high-contrast-light` must stay *after*
`.vscode-high-contrast` in the file, since VS Code can set both classes and they have equal
specificity.

Values are explicit literals per theme rather than `var(--vscode-*)` derivations: the screenshot
harness defines only 12 of the 43 `--vscode-*` variables `viewer.css` consumes, so keying a scene
colour off an unset one would silently diverge between harness and real session.

`refreshPalette()` reads from `document.body`, not `documentElement`, because VS Code puts the
theme class on the body. It never throws — with no DOM (headless unit tests import this module
transitively via `geometryBuilder`/`viewer`) every key keeps its fallback. `paletteColor()` is a
plain field read, cheap enough to call per material or inside a `traverse`.

`accent` is deliberately **one** entry shared by the selection highlight and the measurement
overlay. Those were two constants holding the same value in two files, the second commented as
"matches the selection highlight" — exactly the drift a shared palette removes.

### Applying a theme change

`main.ts`'s `setupThemeReactivity()` observes `<body>`'s `class`/`data-vscode-theme-kind` with a
`MutationObserver` — VS Code signals a theme change by rewriting those and the `--vscode-*`
properties, with no message for it, so this is entirely webview-side with no host round trip.

On a change it calls `Viewer.applyTheme()` and then `refreshColors()`. That split matters:

- `applyTheme()` re-reads the palette and handles the surfaces with **no other re-apply path** —
  background (unless the user overrode it via the Appearance swatch, which always wins once set),
  the hemisphere/key lights (now held as fields; they used to be added to the scene with no
  reference kept, which was the real blocker for theming them), the grid (**rebuilt**, because
  `GridHelper` bakes its colours into a vertex buffer — there is no material colour to set), the
  FE mesh and worst-element overlays, the hidden-line ghosts, and the clip cap.
- `refreshColors()` re-themes faces/edges/points/selection through the existing
  `setEntityColors()`/`renderSelection()` path. This is the same "a material-affecting change must
  be followed by `refreshColors()`" contract `setDisplayMode()` already documents.

**Never re-theme by traversing materials and writing `mat.color` directly.** Going through
`setEntityColors()` is what makes a per-Part colour swatch structurally immune: it resolves
`map.faces.get(id) ?? map.solids.get(groupId) ?? default`, so a themed default is only ever
reached in the `else` branch. The FE mesh overlay applies the same rule via
`material.userData.themedDefault`, set false for any material built from a real
`MeshElementGroup.color`.

Two surfaces are deliberately excluded: `setOpPreview`'s intent tint (lerped destructively at
set-time, so the pre-tint colour is unrecoverable — and a preview is rebuilt on the next draft
change anyway) and `orientationCube.ts`'s R/G/B axis arrows (a cross-tool CAD convention, not
chrome).

`measurementOverlay.ts`'s marker canvas is memoized **keyed on the colour it was drawn with**,
because it bakes the accent into pixels — a theme change there invalidates a cache rather than
swapping a material. `geometryBuilder.ts`'s `dotTexture()` needs no such treatment: it is
white-filled and tinted per instance via `SpriteMaterial.color`.

## `src/webview/geometryBuilder.ts`

Decodes base64-encoded geometry from the host and builds a `THREE.Group`.

`defaultFaceColor()` / `defaultEdgeColor()` / `defaultPointColor()` are **functions**, not the
constants they replaced (`DEFAULT_FACE_COLOR` etc.): a constant is captured at module load and can
never track a theme change. See `palette.ts` above.

```typescript
function buildGroupFromEncoded(
  encodedMeshes: EncodedMesh[],
  encodedEdges: EncodedEdge[] = [],
  encodedPoints: EncodedPoint[] = []
): THREE.Group
```

Groups `encodedMeshes` by `groupId`. For each group, calls `mergeAndBuild()` to produce a `THREE.Mesh`. Sets `mesh.userData.groupId` so `Viewer.highlightGroup()` can identify it. Edges become a sibling `"edges"` group of `THREE.Line`s; points become a sibling `"points"` group of `THREE.Sprite`s (via `buildPointSprite`). Returns the root `THREE.Group`.

```typescript
function buildPointSprite(ep: EncodedPoint): THREE.Sprite
```

Builds a `THREE.Sprite` at the decoded position, tagged `userData = { entityType: "point", entityId: ep.pointId }`. Uses a single shared, lazily-built canvas dot texture (`dotTexture()` — memoized on first call, **not** built eagerly at module load: an earlier eager version broke `viewer.test.ts`, which imports this module transitively in a plain-Node vitest environment with no `document` available). `THREE.Sprite` was chosen over `THREE.Points`/`PointsMaterial` (which would raycast to a shared-buffer index, not a distinct `Object3D`, breaking the "one entity, one tagged object" invariant every other picking/colouring path relies on) and over per-vertex mesh geometry (real triangle cost × N, doesn't stay constant screen-size).

```typescript
function mergeAndBuild(meshes: { positions: Float32Array; indices: Uint32Array }[]): THREE.Mesh
```

Concatenates positions and remaps indices from multiple buffers into a single `THREE.BufferGeometry`. Calls `geometry.computeVertexNormals()`. Returns a `THREE.Mesh` via `meshFromGeometry()` (imported from `viewer.ts`).

```typescript
function buildFEMesh(positionsB64: string, indicesB64: string, edgesB64: string, elementGroups: MeshElementGroup[]): THREE.Group
```

Builds the display group for a generated FE-mesh surface (a `meshingResult` message's boundary triangulation), shown via `Viewer.setMeshOverlay()` — distinct from the model's own B-rep/native faces. Decodes the buffers, builds a `THREE.BufferGeometry`, and returns a `"feMesh"`-named `THREE.Group` containing: a shaded `THREE.Mesh` plus a `THREE.LineSegments` wireframe (built from the host's true element-edge `edges` buffer + `LineBasicMaterial`, color `0x1a3d66` — quad perimeters for hexes, triangle edges for tets, never the triangulated fill's diagonals). Both are tagged `userData.entityType = "mesh"` — deliberately **not** `"surface"`/`"line"`, so the existing picking/parts-colouring code (which only recognizes `"volume"|"surface"|"line"|"point"`) never tries to pick or colour the overlay. `elementGroups` partitions the triangle buffer into per-part colour ranges (`geometry.addGroup` per group) each with its own `MeshBasicMaterial` (color `g.color`, or `0x4ea1ff` for the trailing ungrouped/no-parts range — a distinct hue from the default face color so the overlay reads as separate from the model), so the shaded mesh renders multi-material. The shaded mesh uses an unlit `MeshBasicMaterial` (not `MeshStandardMaterial` like other face materials) — a tet-mesh boundary's many small, irregularly oriented triangles shade unevenly under scene lighting, which looks like scattered holes even on a complete, watertight mesh; flat color avoids that. It also sets `polygonOffset: true` (`polygonOffsetFactor`/`polygonOffsetUnits: 1`) because its wireframe is built from that exact same geometry — perfectly coincident triangles/lines z-fight without it.

```typescript
function buildWorstElementsHighlight(positionsB64: string, indicesB64: string): THREE.Object3D | null
```

Builds the worst-quality-elements highlight overlay (a `meshingResult` message's `worstElements.indices`, shown via `Viewer.setWorstElementsOverlay()`) — closes the roadmap gap where bad tets are frequently *interior* and invisible in `buildFEMesh`'s boundary-only overlay above. `indicesB64` is already the selected elements' own full boundary (computed host-side via `boundaryTriangles()`, see `src/gmshService.ts`'s `computeQualityAndWorstElements`), indexing into the SAME decoded `positionsB64` buffer `buildFEMesh` uses, so no extra geometry work happens here — only styling. Returns `null` for an empty index buffer (nothing scored below threshold), so `Viewer.setWorstElementsOverlay(null)` cleanly clears any prior overlay. The styling IS the actual fix for "invisible when interior": a single `THREE.Mesh` (tagged `userData.entityType = "mesh"`, same exclusion-from-picking rule as `buildFEMesh`) with a bright, distinct-hue (`0xff3b30`) `MeshBasicMaterial` set `transparent: true, depthTest: false, depthWrite: false` — mirroring `Viewer`'s Hidden Lines display mode's ghost-line technique (see above) — so it paints through occluding faces regardless of true 3D depth, with no clip plane or cutaway needed to see a bad element buried deep inside the model.

```typescript
function buildColorFieldOverlay(basePositions: Float32Array, valuesB64: string, min: number, max: number): THREE.Object3D
```

Builds the "colour by scalar field" overlay (roadmap item, closed; `colorFieldResult`, shown via `Viewer.setColorFieldOverlay()`) — a `"colorFieldOverlay"`-named `THREE.Group` wrapping one vertex-coloured `THREE.Mesh`. Deliberately built from `basePositions` (the caller's **unsplit** `pristineMesh` geometry, passed as a live `Float32Array` already in the browser — not base64, only the smaller per-corner `valuesB64` travels over postMessage) rather than recolouring the model's own per-facet split sub-meshes: `splitMeshesIntoFacets` regroups triangles by coplanarity into new geometries whose vertex order bears no relation to the original file's triangle order the host's `values` are correlated against (see `src/meshioService.ts`'s `readMeshioFieldValues`), so painting the field onto those directly would need re-deriving that mapping — building straight from the untouched triangle soup sidesteps it entirely. Decodes `valuesB64` (one value per triangle corner) and maps each through `colorMap.ts`'s `valueToColor(value, min, max)` into a `color` `BufferAttribute` alongside a **copy** of `basePositions` (`.slice()` — never mutates the caller's live geometry attribute). Material is an unlit `MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })`, same triangle-soup-shading-artifact reasoning as `buildFEMesh`; no `polygonOffset` needed since this overlay always fully replaces the model's own faces (`Viewer` hides them while it's shown), unlike `buildFEMesh`'s coincident wireframe case. The mesh is tagged `userData.entityType = "mesh"` (excluded from picking/parts-colouring, same convention as every other overlay here). Tolerates `values.length` being shorter than the position count (defensive — never throws), only colouring as many corners as it has values for.

```typescript
function viridis(t: number): [number, number, number]
function viridisHex(t: number): string
function valueToColor(value: number, min: number, max: number): [number, number, number]
function viridisCssGradientStops(steps?: number): string
```

`src/webview/colorMap.ts` — pure, DOM-free (unit-tested without jsdom). A small viridis-like ramp: 5 well-known control-point colours (`#440154`/`#3b528b`/`#21908d`/`#5dc963`/`#fde725`, the standard approximation used across many dataviz tools), linearly interpolated — no colour-science library dependency. `viridis(t)` clamps `t` to `[0, 1]` and returns `[r, g, b]` in `0–1` (for a `THREE.BufferAttribute`); `viridisHex(t)` is the same as a CSS `#rrggbb` string. `valueToColor(value, min, max)` maps a raw field value into `[0, 1]` via `(value - min) / (max - min)` before calling `viridis()` — degenerates to the ramp's exact midpoint (`t = 0.5`) for a constant field (`min === max`) rather than dividing by zero. `viridisCssGradientStops(steps = 8)` returns a comma-joined `"#hex N%"` list for a CSS `linear-gradient(to right, ...)` background — used by the "Colour by field" legend's gradient bar (`#vc-colorfield-gradient`).

**Decode helpers:**

```typescript
function decodeF32(b64: string): Float32Array
function decodeU32(b64: string): Uint32Array
```

Decode a base64 string (via `atob`) to a typed array. Browser-side counterparts to `encodeBuffer()` on the host.

---

## MMG FE-panel interaction

`MeshingPanel` builds `#meshing-remesh` for every geometry source, as a section
that starts closed (`foldedSection`, like Advanced settings). Its
`onRemesh(source, options)` callback receives strictly validated `MmgOptions`;
file mode is enabled only for a meshio source (not OpenFOAM), otherwise
generated mode is selected. Hausd is a bbox fraction in this UI; optional
edge sizes are in source units. `finishRemesh(text, error?)` releases Run and
renders the report/path/warnings inline. The action uses the same FE progress
and Cancel controls as Generate/Export, but a separate request id guards its
replies. Generated mesh sources supply freshly exported displayed STL;
generated CAD sources use the host's edited B-rep path. Neither result reply
replaces the old model or FE overlay. See [protocol](./protocol.md#remeshrequest-remeshresult-remesherror).

## `src/webview/meshLoaders.ts`

Dispatches to Three.js loaders by format.

```typescript
async function loadMeshFromUrl(
  url: string,
  format: CadFormat
): Promise<THREE.Object3D>
```

| `format` | Loader       | Post-processing                          |
| -------- | ------------ | ---------------------------------------- |
| `"stl"`  | `STLLoader`  | Wraps `BufferGeometry` in a `THREE.Mesh` |
| `"obj"`  | `OBJLoader`  | Calls `applyDefaultMaterial(group)`      |
| `"ply"`  | `PLYLoader`  | Calls `geometry.computeVertexNormals()`  |
| `"3mf"`  | `ThreeMFLoader` | Display route; also host-readable via meshio++ for meshing/compare/mass (see file-formats). `3MFLoader` (DOMParser) lives only in this module; the file's `basematerials`/`colorgroup` colours become native colours (`convertThreeMfMaterials`, `nativeColor.ts`) and everything else gets the default material; the model is scaled by `threeMfMmPerUnit` (the loader reads but never applies the `unit` attribute) and `userData.declaredUnit` (`threeMfDeclaredUnit`) lets `loadMeshObjectFromUrl` seed the Units dropdown |
| `"dae"`  | `ColladaLoader` | Display-only on the host and import-only. `ColladaLoader` (DOMParser) lives only in this module (`loadDae`); its own unit scale and `Z_UP` rotation are discarded (the viewer owns the root rotation) and the scene is scaled to millimetres by `colladaMmPerUnit`; flat material colours become native colours (`convertColladaMaterials`), textures are ignored; the declared unit is recorded on `userData.declaredUnit` to seed `#vc-unit`. |
| `"usd"`  | `USDLoader` | Display-only on the host and import-only. `loadUsd` reads the loader's root scale (= `metersPerUnit`), resets its scale/rotation (the viewer owns the up-axis) and applies `usdMmPerUnit`; colours become native colours via `convertColladaMaterials` (the unnamed white fallback is cleared); `usdDeclaredUnit` is recorded on `userData.declaredUnit` to seed `#vc-unit`. |
| `"wrl"`  | `VRMLLoader` | Display-only on the host and import-only. `loadWrl` resets the loader's scale/rotation (no unit is declared, so the geometry stays as authored) and converts `diffuseColor`s to native colours via `convertColladaMaterials`. |
| `"fbx"`  | `FBXLoader` | Display-only on the host and import-only. `loadFbx` applies `fbxMmPerUnit(userData.unitScaleFactor)` once (the loader never does), drops the Z-up compensating rotation, removes lights/cameras/animations, and converts materials to native colours via `convertColladaMaterials`; `fbxDeclaredUnit` seeds `#vc-unit`. |
| `"amf"`  | `AMFLoader` | Display-only on the host and import-only. `AMFLoader` (DOMParser, plain or zipped) lives only in this module (`loadAmf`); the loader already scales to millimetres from the `unit` attribute, so no scale is applied here; material and mesh colours become native colours (`convertAmfMaterials`, the `0xaaaaff` fallback is cleared); `amfDeclaredUnit` is recorded on `userData.declaredUnit` to seed `#vc-unit`. |
| `"gltf"` | `GLTFLoader` | Returns `gltf.scene`; fetches the bytes itself, and only for a Draco/meshopt-compressed file attaches `DRACOLoader` (decoder files from `dist/draco/`, found relative to the `viewer.js` script URL) and the lazily-imported `MeshoptDecoder` |

Every other `CadFormat` member (the meshio++-only formats — VTK/VTU/MED/CGNS/Exodus/XDMF/MDPA/OpenFOAM) throws via the `default` case — this function is never called with one of those. A meshio-imported document is converted to STL **host-side** first (`src/meshioService.ts`), so `loadMeshFromUrl` only ever sees `"stl"` for it (see `main.ts`'s `loadMeshObjectFromUrl` below).

```typescript
function applyDefaultMaterial(group: THREE.Group): void
```

Walks all `THREE.Mesh` children. For each mesh that has no material or has a `MeshBasicMaterial` (the OBJLoader default), replaces it with a `MeshStandardMaterial` (color `0x888888`).

---

## `src/webview/meshExporters.ts`

Dispatches to Three.js's bundled exporters (`three/examples/jsm/exporters/`) by format. Works on any loaded `THREE.Object3D`, regardless of whether it arrived via a native mesh loader or OCCT tessellation in the host — both end up as ordinary Three.js geometry in the scene.

```typescript
interface ExportedMesh { data: string; binary: boolean }

async function exportModel(model: THREE.Object3D, format: CadFormat, unit?: DisplayUnit): Promise<ExportedMesh>
```

| `format` | Exporter | Result |
| --- | --- | --- |
| `"stl"` | `STLExporter` (`{ binary: true }`) | `DataView` → base64 |
| `"obj"` | `OBJExporter` | text (OBJ has no binary form) |
| `"ply"` | `PLYExporter` (`{ binary: false }`, callback-based — wrapped in a `Promise`) | text |
| `"gltf"` | `GLTFExporter.parseAsync(model, { binary: true })` | `ArrayBuffer` (`.glb`) → base64 |

`unit` (optional, `DisplayUnit` from `../lengthUnits.ts`; `undefined`/`"mm"` is a no-op) is unit-conversion-on-export's mesh-target half — a REAL geometric scale, distinct from `units.ts`'s presentation-only display rescale. Implemented by a private `applyExportScale(model, unit)`: for a non-`"mm"` unit, `model.clone(true)` (children cloned too, but geometries/materials stay shared references — cheap, and the live displayed model is never mutated) has its root `.scale` multiplied by `unitScaleFactor(unit)`, then `updateMatrixWorld(true)` is force-called (the render loop never ticks for a parentless, off-scene clone, and every exporter above bakes `matrixWorld` into its output) before being handed to the exporter instead of `model`. Set on `provider.ts`'s `exportMesh` message field of the same name, which `main.ts`'s handler passes straight through.

```typescript
function arrayBufferToBase64(buf: ArrayBufferLike): string
```

Browser-side `btoa` counterpart to the `atob`-based decode in `geometryBuilder.ts`.

**3MF:** `case "3mf"` collects the displayed meshes in world space (meshes sharing a `userData.groupId` become one object) and hands them to `src/threeMf.ts`'s `build3mf`, which applies no scale of its own — `applyExportScale` has already scaled the model — and writes the matching `unit` label. Each mesh's `userData.baseColor` (the Part or native colour `Viewer.setEntityColors` resolved; the theme default and a missing value mean "none") is passed as the object's per-triangle `colors`. Pure `fflate`, so it is Node-safe at import (the kernel worker imports this file).

**Browser-only dependencies:** `GLTFExporter`'s binary path uses `FileReader`/`Blob`, and `PLYExporter.parse()` uses `requestAnimationFrame` — neither exists in plain Node, so they only run for real inside the webview. `meshExporters.test.ts` polyfills `requestAnimationFrame` to unit-test the PLY path and skips the glTF binary path entirely (covered by the manual F5 verification instead).

---

## `src/webview/browserTree.ts`

Pure model of the sidebar Browser (no DOM, no Three.js; unit-tested). `buildBrowser(inputs: BrowserInputs): BrowserGroup[]` turns the existing models' state — document facts (including `tessellation` from `viewerDefaults`), bookmark names, construction planes (with session-only visibility), tree leaves (split by `splitSketches`, which peels off any unmapped synthetic `Sketches` leaf), per-op sketch mappings (`sketchOps`), the edit history, Parts, Layers and per-axis/origin-plane/grid visibility — into the eight groups (`BROWSER_GROUPS`) of `BrowserRow`s. A row carries a typed id (`body:solid-0`, `view:2`, `op:3`, `part:1`, `layer:layer-1`, `plane:plane-1`, `origin:grid`, `origin:axis-x`, `origin:plane-xy`, `sketch:op:0`, `sketch:solid-5`) that `parseRowId` splits, an `eye` of `"on" | "off" | null`, an optional colour swatch and a muted flag (dimming guide sketches as well as suppressed/guide features); a group's `eye` is aggregated (`"mixed"` when rows differ). `filterBrowser` is a case-insensitive substring filter over titles, labels and details; `DEFAULT_COLLAPSED`, `collapseAll` and `expandAll` own the Expand/Collapse bookkeeping. The Browser holds no state: it is a function of its inputs.

## `src/webview/browserPanel.ts`

`class BrowserPanel` — the DOM half, constructed over `#browser-panel` with `onEye(rowId)` and `onActivate(rowId)` callbacks. It keeps only display state (the collapsed group set, the filter text, the last groups) and re-renders through `render(groups)`. `main.ts` builds the groups in `buildBrowserGroups()`, refreshes on every model change hook (`refreshBrowser()`), and routes actions in `browserToggle`/`browserActivate` to the same functions the mirrored panels call: the Components eye's `visibilityState` + `viewer.setGroupsVisible` sequence for bodies and synthetic sketches, `visibilityState.toggleSketchOpHidden` + `applyVisibilityState` for per-op sketch rows, `visibilityState.toggleHiddenPart` + `applyVisibilityState` for Parts, `layersModel.setVisible`, `editsModel.setState({suppressed})` for features, `viewer.setGridVisible`/`setAxisVisible`/`setOriginPlaneVisible`/`setConstructionPlaneVisible` for Origin items and construction planes, `applyBookmark` for named views and `planesClipHandle.applyDerivedPlane` for activating construction planes.

## `src/webview/treePanel.ts`

### `TreePanel`

Manages the `#tree-panel` DOM element. Renders a collapsible tree from `TreeNode` data.

```typescript
class TreePanel {
  constructor(container: HTMLElement)
  onSelect: ((id: string | null) => void) | null  // callback set by main.ts
}
```

**`render(root: TreeNode): void`** — Clears the panel, builds the DOM tree from `root`, and shows the panel. Each node is rendered as an `<li>` with a chevron button for expand/collapse and a label span. The root node is not rendered as a row (its children are the top level).

**`hide(): void`** — Hides and clears the panel container.

**`toggle(): void`** — Toggles panel visibility.

**Private `buildList(nodes, depth): HTMLUListElement`** — Recursively builds `<ul>/<li>` elements. Each leaf `<li>` has a `data-group-id` attribute matching `TreeNode.id`. Click handlers call `this.onSelect(id)`.

**`private updateSelection(): void`** — Adds/removes the `selected` CSS class from rows based on `this._selectedId`. Called after each click.

The `onSelect` callback is wired in `main.ts` to expand the row id to its descendant leaves (`TreePanel.leafIdsFor`, via `src/webview/treeGroups.ts`'s `descendantLeafIds` — `[id]` for a leaf) and call `viewer.highlightGroups(leaves)`; the eye-toggle path expands the same way into `viewer.setGroupsVisible(leaves, visible)`, and `applyVisibilityState()` expands every stored hidden group id on each rebuild. `TreePanel.leafIdsFor` reads the panel's own cached root, so callers never duplicate tree state; an unknown id (or a tree not yet loaded) falls back to `[id]`, preserving the old single-id behavior exactly.

## `src/webview/editsModel.ts`

### `EditsModel`

The in-webview **op-stack** for the replayable edit list. Pure data (no DOM), mirroring `PartsModel`. Owns both the applied list and a redo buffer; the host stays dumb and just persists / re-tessellates whatever list this produces.

```typescript
class EditsModel {
  constructor(onChange: () => void)
  load(ops: EditOp[], bakedThrough?: number): void   // hydrate from sidecar — does NOT fire onChange
  list(): EditOp[]            // deep copies, in order
  redoList(): EditOp[]        // the redo buffer in CHRONOLOGICAL order (deep copies) — the order pending ops re-apply
  push(op: EditOp): boolean   // append; clears the redo buffer (always legal — tail only)
  onPush: ((op: EditOp) => void) | null   // fired after each successful push (the command bar echoes panel-built ops through it)
  undo(): boolean             // pop last → redo buffer (refused at/inside the save point)
  redo(): boolean             // re-apply most recently undone (always legal)
  clear(): boolean            // empty both stacks (refused past a save point)
  remove(index: number): boolean // splice out a single op from anywhere in the list; clears the redo buffer (refused inside the save point)
  jumpTo(index: number): boolean // op-history scrubbing: move the stack boundary straight to timeline position `index` in ONE splice, firing one onChange (a no-change jump fires none; a jump to at/inside the save point is refused)
  get size(): number
  get canUndo(): boolean      // ops.length > savePoint, not > 0
  get canRedo(): boolean
  get savePoint(): number     // leading ops already saved into the source file
}
```

Tier 0 Phase 2 — the save point: `bakedThrough` leading ops live in the source file itself, so `undo`/`remove`/`jumpTo`/`clear` refuse targets at or inside it (`false`, no `onChange` — `main.ts` shows the save-point guidance); `push`/`redo` only touch the unbaked tail and stay always-legal. Baked rows render locked (`edit-row-baked` + 🔒, no ✕) via `render(…, bakedThrough)`.

`jumpTo` addresses the full chronological timeline — applied ops at `0..size-1`, then `redoList()`'s pending ops after them. Clicking timeline position k makes the state "after op k applied": an applied row rolls back past itself; a pending row re-applies through itself. Redo-buffer ORDER is preserved across any jump (demoted ops are prepended reversed so ↷ reapplies them in original order; promoted ops come off the buffer's end in exactly `redo()`'s order) — both orderings are pinned by worked-example tests in `editsModel.test.ts`. Known perf caveat: `loadBRepCached` only reuses its cached replay for a pure append of `previous.ops`, so a backward jump pays a full `applyEditsBRep` replay from the still-cached base shape — fine for click-to-jump; do not build a continuous-drag scrubber on top without revisiting that.

Every mutation fires `onChange`, wired in `main.ts` to the shared `syncEdits()`: resolve the ops against the current variables, post `editsChanged` (resolved ops and variables), render the panels, and (for mesh files) rebuild the displayed model. `load` does **not** fire — it is the initial sidecar load and must not echo back as a write.

**Resolve-on-read:** `EditsModel` itself is deliberately not variables-aware. `main.ts`'s `currentResolvedOps()` re-runs `resolveEditOps` (`src/editVariables.ts`) over `list()` at every consumption point, so ops sitting in the redo buffer can never resurface with stale numbers — no eager patch pass could reach them.

## `src/webview/selectFilters.ts`

A registry-driven geometric filter vocabulary for **Select ▾** (closed roadmap item, client-side Phase 1). Pure, THREE-yes/DOM-no, unit-tested in `selectFilters.test.ts`.

- `FilterOption {id, label, argKind: "none"|"value"|"count"}` — `FACE_FILTERS`/`LINE_FILTERS`/`VOLUME_FILTERS`/`POINT_FILTERS` drive both the dropdown contents and the arg-field enable/disable (`main.ts`'s `filtersForMode`). Every pick mode has a vocabulary now; the right-click context menu is still Surf/Line-only (its rows are reference-driven, and neither new mode has reference-shaped rows yet).
- Face predicates: `Normal ±X/±Y/±Z` (area-weighted mean normal within `DIRECTION_TOLERANCE_DEG = 5°`), `Planar` (every triangle normal within the tolerance of the mean), `Area ≥/≤`, `Largest/Smallest N`.
- Line predicates: `Along X/Y/Z` (chord direction, sign-insensitive), `Length ≥/≤`, `Longest/Shortest N`, plus a `No seams` toggle (`userData.smooth === true` lines dropped before any other test).
- Volume predicates: `Size ≥/≤` (group bbox diagonal), `Center ±X/±Y/±Z` (bbox-center coordinate), `Largest/Smallest N` (by bbox volume — the named metric, ties by `groupId`). Volumes are deduplicated by `groupId` first (`groupVolumes`) — a faceted mesh solid is one entry, not one per facet. Deliberately no mm³ threshold: a display-triangle volume is approximate and meaningless on an open mesh, while a bbox is honest. World-space boxes throughout (unlike the local-geometry face/line helpers).
- Point predicates: `Near XY/XZ/YZ` (coordinate-plane distance), `Near selection ≤` / `In selection box ×` (against the live selection's centroid — an empty selection is guidance, never a match-all). Positions are world-space (`getWorldPosition`).
- `faceArea`, `faceNormal`, `faceIsPlanar`, `edgeLength`, `edgeDirection` helpers; `applyFaceFilter(targets, id, arg)` / `applyLineFilter(targets, id, arg, excludeSmooth)` / `applyVolumeFilter(targets, id, arg)` / `applyPointFilter(targets, id, arg, reference)` return `SelectedEntity[]` ready for bulk injection into `SelectionSet`. `collectTargets` already `traverseVisible`s hidden-subtree exclusion, so a filter never matches a hidden part. Deliberately the curated vocabulary future items must reuse — the selection-groups context menu and the closed selector-synthesis predicate AST are both specified to reuse this vocabulary rather than invent a second.

## `src/webview/variablesModel.ts`, `src/webview/variablesPanel.ts`

`VariablesModel` mirrors `PartsModel`/`EditsModel` (pure data, `onChange` on every mutation, `load()` silent): `add()` (auto-names `L1, L2, …`, expr `"0"`), `rename(i, name)` (returns `false` for an invalid/duplicate name so the panel restores the input), `setExpr(i, expr)`, `remove(i)`, `setComment(i, text)`, `toggleFavourite(i)`, `move(i, delta)` (returns the refusal message when the move would break the define-above rule, else `null`), `importRows(rows)` (validated through `importVariableRows`; rejected rows are returned, never half-imported), deferred apply (`setDeferred`/`commit`/`revert`: changes accumulate and one `commit()` fires a single `onChange`), `list()` (clones). Variable mutations are **not** undoable ops — they live outside the `EditsModel` stack; undone/redone ops re-resolve against the current values.

`VariablesPanel` renders the `#variables-section` table (static markup from `provider.ts` `getHtml`, above the op composer): one row per variable with inline name/expression `<input>`s (webviews block `prompt()`), a computed `= value` span (or an ⚠ with the evaluation error and the retained last-good value in its tooltip), and a delete button whose tooltip warns when any op expression or other variable references the variable, and a `▸ N` Used-by toggle (open state kept in the panel across re-renders). Usage is `collectVariableUsage(ops, vars)` from the pure `src/variableUsage.ts` (op fields by path via `extractIdentifiers`, plus other variables); the tooltip (`deleteTooltip`) and the disclosure (`usageSummary`) quote one `VariableUsage`, so their counts cannot disagree. An op row click calls `onSelectOp`, wired to `EditsPanel.revealRow(i)` — selects and scrolls to the history row without `onJumpTo` (a row click scrubs the timeline; this must not). The expression inputs (and every numeric op field, through `EditsPanel.numericInput()`) call `attachExpressionAutocomplete(input, getNames)`: one shared `#expr-suggest` popup (`position:fixed`, so `offsetParent` is null — test with `checkVisibility()`); suggestions come from `completeExpression(text, caret, names)` in `src/expressionCompletion.ts` (variables first, then `EXPR_FUNCTION_NAMES`/`EXPR_CONSTANT_NAMES` from `paramExpr.ts`); the variable-expression hook passes only the names above the row. Keys are handled on the input itself and stop propagation only while the list is open. The command bar's Tab completion (`opCommands.completeCommands`/`completeEntityId`) completes command names and entity ids, a different vocabulary, so only its prefix-filter-then-Tab behaviour is shared, not its source. Rows also carry a favourite star (pinned in the view only), a Unit selector, a comment input and ▲/▼ buttons; `renderModelParams(ops, savePoint)` renders the Model parameters list (numeric fields from `enumerateNumericFields`, edit in place via `EditsModel.replaceAt`, **→ var** via `promoteField`; rows below the save point are read-only). Stateless — the wiring re-calls `render(vars, values, errors, usage)` after every change.

### Config Table (`configurationsModel.ts`, `configTablePanel.ts`)

`ConfigurationsModel` holds the `ConfigurationState` (`configurations` + `activeConfiguration`) and delegates every mutation (`add`, `remove`, `rename`, `activate`, `setCell`, `renameVariable`) to the immutable helpers in the pure `src/configurations.ts`; each returns the refusal text or `null` and fires `onChange` (`syncEdits`), while `load()` replaces the state silently (the `edits` message). `ConfigTablePanel` builds its own `#config-section` (toggle, add field, `#config-grid`) and inserts it before `#model-params-title` — the shipped markup in `viewerDom.ts` is unchanged. Rows come from `configurationTable(variables, state)` (a Base row plus one per configuration, each evaluated on cloned variables so a failing cell is flagged and frozen); a row's radio activates it, a cell input edits one override (empty or equal to the base expression clears it). Resolution stays on-read: `main.ts` calls `evaluateEffective(variablesModel.list(), configurationsModel.state)` where it used to call `evaluateVariables`, so the overlay is applied before `resolveEditOps` and stored ops never change; `editsChanged` carries `configurations` / `activeConfiguration`. The collapsed body needs `#config-body[hidden]{display:none}` (author `display` beats `[hidden]`), asserted by rendered visibility in the `configurations:` webview test.

## `src/webview/opCatalog.ts`

The **op catalog** — the single source of truth for the Edits panel's tab structure. Pure and DOM-free (unit-tested in `opCatalog.test.ts`).

```typescript
type PanelOpId = "translate" | "booleanUnion" | ... | "buildVolume"  // one id per op BUTTON
interface CatalogEntry { id: PanelOpId; label: string; brepOnly: boolean; kinds: EditOpKind[] }
interface CatalogCategory { title: string; ops: CatalogEntry[] }
const OP_CATALOG: { geometry2d: CatalogCategory[]; geometry3d: CatalogCategory[]; edit: CatalogCategory[] }
function allCatalogEntries(): CatalogEntry[]
function describeOp(op: EditOp): string   // moved here from editsPanel.ts (re-exported there);
                                          // parametric ops get a "[field = expr, …]" suffix
```

A `PanelOpId` is one op **button** — usually 1:1 with an `EditOpKind`, but the three booleans are separate buttons over the single `boolean` op kind, and the Build buttons emit `addSurfaceFromLines`/`addVolumeFromSurfaces`/`addEdgeSlot` (the Edge Slot button slots a stadium face around one selected edge). Each entry's `kinds` lists the EditOp kind(s) the button can emit; `brepOnly` is derived from `BREP_ONLY_OPS` over `kinds` and the agreement is locked by a test, as are icon completeness (every id keyed in `OP_ICONS`) and full `EditOpKind` reachability.

## `src/webview/opIcons.ts`

**GENERATED — never hand-edit.** `OP_ICONS: Record<PanelOpId, string>`, one inline-SVG value per Edits-panel op button, produced by `icons/build-op-icons.mjs` from `icons/tikz/*.tex` (`cd icons && make ops-ts`) — the same `currentColor`-based pipeline `src/toolbarIcons.ts` uses (see `icons/README.md`). `editsPanel.ts`'s `buildTabContent()` sets each value via `innerHTML` on the button's `<span class="op-icon">`, not `textContent`.

## `src/webview/commandBar.ts`

### `CommandBar`

The lower command bar (`#cmdbar`, a body-level row above `#statusbar`, outside `#app`). Plain DOM, no unit test (the panel convention); everything testable lives in the pure `src/opCommands.ts` (`COMMAND_TABLE`, `parseCommandLine`, `buildCommandOp`, `completeCommands`, `completeEntityId`, `echoCommandText`).

`new CommandBar(root, callbacks)` takes `getSelection()` / `getInventory()` (ids by type, for `$sel` and Tab), `sourceKind()`, `commit(op, row)` and `openForm(row, body)`. `main.ts` supplies them: `commit` is the shared tail (layer-lock refusal, gizmo/op-preview cancellation, one `editsModel.push`), so a typed op and a panel Apply persist identical ops; `openForm` expands a collapsed Edits section, calls `EditsPanel.openOp(id)` and, with a body, `prefillFromBody` (numbers and 3-vectors only; it reports what it skipped) after selecting body ids the model confirms. `run()` is the whole execution path: parse, B-rep-only gate against `sourceKind()`, `buildCommandOp` (with `$sel` typing), `validateEditOp`, and on a null result `explainEditOpRejection` (the expected shape). `echo(op)` writes a panel-built op's command text; `main.ts` calls it from `EditsModel.onPush`, except while the bar itself is committing. `showMessage(text, error?)` drives the message line, and `main.ts` uses it to report a typed op that the next replay's `OpOutcome` shows as skipped.

Typing in the bar stops key propagation so shortcuts and open dropdowns never see it. The row's height is `--ui-cmdbar-h`; the dock and the status toast both lift by it.

## `src/webview/commandSearch.ts` and `src/webview/commandPalette.ts`

Command search and keyboard-first commands. `commandSearch.ts` is pure (no DOM, no `three`) and unit-tested in `commandSearch.test.ts`; `commandPalette.ts` is the DOM half and has no unit test of its own (it is covered by the `command search` and `single-key commands` `test:webview` cases).

```ts
// commandSearch.ts
interface SearchItem { id; kind: "op" | "action" | "panel"; label; group; keywords: string[]; shortcut?; disabled? }
function fuzzyScore(query: string, text: string): number | null   // every whitespace token must match; prefix > word start > mid-word > subsequence; shorter text wins a tie
function rankItems(items, query, { limit?, recent? }): SearchItem[] // best of label (1.0) / keywords (0.7) / group (0.4); empty query = recents first
function opSearchItems(): SearchItem[]                              // one per catalog button; keywords = panel id, COMMAND_TABLE name + aliases, op kinds
function buildKeymapTable(keymap?): { table: Map<string, KeyCommand>; problems: string[] }
function resolveKey(e, singleKeys, table?): KeyCommand | null       // search | op | action | repeat
class LastCommandTracker { opened(id); applied(op); get(); recent(); touch(id) }
```

`resolveKey` is the one decision point for keys: Ctrl/Cmd+K opens the search anywhere, `/` only outside a text field; the letters and Shift+R need `singleKeys` and are ignored while typing (`isTextEntryTarget`), with Ctrl/Cmd/Alt held, on auto-repeat and for the view snaps (`viewShortcuts.ts`). The letters come from `CatalogEntry.key` and `ACTION_KEYS` in `opCatalog.ts` — the only place a shortcut is declared — and `buildKeymapTable` layers `cadPreview.keymap` overrides on top, reporting unknown ids, built-in shortcut collisions, and duplicate keys (omitting ambiguous keys rather than picking a winner).

`new CommandPalette(host)` takes `openOp(id, body?)`, `isOpAvailable(id)` and `setStatus(text, isError?)`; `main.ts` supplies them (`openOp` is the same `openEditForm` the command bar uses: expand the Edits section, `EditsPanel.openOp`, `prefillFromBody`). `install()` adds one capture-phase `keydown` listener on `window`. `setSingleKeys(on)` and `setKeymap(keymap)` are fed from the `"viewerDefaults"` message; `noteApplied(op)` is called from `EditsModel.onPush` so the last applied op's values are what Shift+R refills. The overlay (`#cmd-palette`) is built lazily on first open — no DOM at module scope — and has an explicit `#cmd-palette[hidden]` rule. Toolbar and panel entries are read from the live DOM each time the search opens (every `button` with an id in `#toolbar`, `#file-dropdown` and the dropdown menus, and every visible `#side .side-section` with a `.panel-title`), so a new menu item or panel is searchable with no second list; running one clicks the same element. It draws no canvas (the single WebGL context is untouched), closes any open dropdown when it opens, and on Escape returns focus to the element that had it.

## `src/webview/ribbon.ts`, `src/webview/ribbonStrip.ts` and `src/webview/ribbonTabs.ts`

The ribbon command strip: five tabs (**View · Model · Inspect · Mesh · Export**) of large icon-over-label buttons in labelled groups, between the menu bar and the canvas. It adds no feature surface: every button opens something that already exists. `ribbon.ts` is pure (no DOM, no `three`, unit-tested in `ribbon.test.ts` and, for the catalog coupling, `opCatalog.test.ts`); `ribbonStrip.ts` is the DOM half and has no unit test of its own (the `test:webview` ribbon cases drive it); `ribbonTabs.ts` holds only the tab ids so the host can import them.

```ts
// ribbon.ts
type RibbonTarget =
  | { type: "op"; opId: PanelOpId }          // opens the op's form, as the Edits panel's button does
  | { type: "click"; selector: string }      // clicks a toolbar / menu element, as the user would
  | { type: "panel"; panelId: string }       // expands a sidebar section (revealPanel)
type RibbonIcon = { kind: "op" | "toolbar" | "glyph"; id } | { kind: "panel" } | { kind: "none" }   // existing icons only
interface RibbonItem { id; label; title; target: RibbonTarget; icon: RibbonIcon; brepOnly?; toggle?; more?; section? }   // more: behind the section's arrow
interface RibbonGroup { title: string; items: RibbonItem[] }
function ribbonGroups(tab: RibbonTabId): RibbonGroup[]
function modelGroups(): RibbonGroup[]         // generated from OP_CATALOG, never a hand-kept op list
function ribbonOpIds(): Set<PanelOpId>        // the reachability set the tests compare to the catalog
function planOverflow(rights, groupStart, available, moreWidth): number   // items kept on the strip
const RIBBON_ADOPTED                         // toolbar elements with real controls, moved into a section's list
interface RibbonState { tab: RibbonTabId; compact: boolean; editsGridOpen: boolean; hidden: boolean }
```

**Single source.** The Model tab is generated from the catalog: each of its six sections merges some of the catalog's categories, whose names become the headings of the section's list. An operation not named as an everyday one lands behind the arrow, so a new one can never vanish. The other tabs come from a small table of non-op actions: click targets name an existing element by selector, panel targets name a `COLLAPSIBLE_PANELS` id. `opCatalog.test.ts` and `ribbon.test.ts` lock that every catalog op is reachable from the strip, that no op button lacks an entry and an icon, and that every click selector and panel id exists in `viewerBodyHtml()`. A new Edits-panel op button therefore appears on the strip with no second list; a new toolbar action needs one row in the table in `ribbon.ts`.

```ts
// ribbonStrip.ts
function setupRibbon(host: RibbonHost): RibbonHandle | null
interface RibbonHost { openOp(id); isOpAvailable(id); activeOp(): PanelOpId | null; setStatus(text, isError?); onChange(state: RibbonState) }
interface RibbonHandle { getState(); setState(partial | null); refresh(); fit() }
```

**Bar and lists.** `kkss-common/ribbonTools` (shared with VSCode-MDPA-Preview; it takes its translations through `host.text`) splits each section into the bar and the list its name opens, and owns pins, the Essential/Full choice, the order and the hidden sections. They live in `localStorage` under `viewer.ribbon.cad.*`; `version` marks the migration that turned stars into pins and old category names into the merged sections. Menu contents that are more than buttons (saved views, the selection filter, pinned measurements, STEP PMI, markup colour) are the toolbar's own elements: `RIBBON_ADOPTED` moves them into a list while the ribbon is shown and back when it is hidden, so ids stay unique. `body.ribbon-replaces-toolbar` hides `#toolbar` with CSS only, since the ribbon clicks its buttons and reads their state.

**State is mirrored, never stored.** A button's pressed and disabled states are read from its target: `aria-checked` or `.active` on a click target, `hidden` on a panel, `isOpAvailable`/`activeOp()` for an op. A `MutationObserver` over `#toolbar`, `#menubar`, `#view-controls` and `#side` (never over `#ribbon` itself, so it cannot feed back) schedules a coalesced refresh, so a change made through the View menu reaches the strip.

**Overflow.** The strip is a single non-wrapping row. `fit()` shows everything, measures each button's right edge, and `planOverflow` keeps the longest prefix that fits beside the **More ▸** button, backed off to a group boundary so a group is never split (unless the first group alone is wider than the window). Hidden buttons move to the **More** menu under their group headings; the menu is wired by `setupDropdown`, so it gets single-open, outside-click dismissal and Escape-returns-focus for free. A `ResizeObserver` on `#ribbon` re-plans on every width change.

**Layout contract.** The strip is in normal flow between `#menubar` and `#layout`, with a fixed height (`--ribbon-h`: 89px with labels, 63px in compact mode). `#toolbar` (seen only while the ribbon is hidden) and `#measure-readout-row`, which are absolutely positioned from the viewport, add `--ribbon-h` to their `top`. Every toggled element carries an explicit `#id[hidden]` override.

**Persistence.** The tab, the compact preference, the hidden flag and the Edits-grid toggle ride `ViewState` (`ribbonTab`, `ribbonCompact`, `ribbonHidden`, `editsGridOpen`; additive, omitted at their defaults, see [Protocol](./protocol.md#viewstate)). `setState` is the silent restore path and never calls `onChange`. When `editsGridOpen` is false, `#edits-panel` carries `.grid-collapsed`, which hides the Edits panel's GEOMETRY/EDIT tab rows and op button grids; the parameter form and the history stay.

## `src/webview/editsPanel.ts`

### `EditsPanel`

Every open form is wrapped by `wrapFormInHeader` after `renderParams`: a `.edits-form-header` (title from `allCatalogEntries()`, a tint chip from the optional `EditsPanelCallbacks.opTint`, and a collapse chevron) followed by `.edits-form-body`, into which the already-built fields are *moved* (so collapse keeps values). `.compose-footer` stays a direct child of `#edits-params`. Collapse sets `[hidden]` on the body (with an explicit `.edits-form-body[hidden]` override), calls `onPreviewCancel`; expand calls `onPreviewDraftChanged`.

**Docked placement.** `EditsPanel.setDocked(on)` moves the ONE `#edits-params` node between `#edits-compose` and `#form-dock` (an overlay at the top right of `#app`; the orientation cube is top left, so it never covers it). The node is moved, never copied, so typed values, the draft reader and the live preview survive. `#form-dock` is hidden by `:not(:has(#edits-params > *))`, so it needs no `[hidden]` override and shows only while a form is open; it owns the scrolling, so the sticky `.compose-footer` pins against it. `setDocked` is silent; only the `#edits-dock-toggle` click fires `EditsPanelCallbacks.onFormDockChange` (main.ts saves `ViewState.formsDocked`). A restore with `formsDocked` absent undocks.

**History folders and reorder.** An op may carry a display-only `folder`; `render` puts a `.edit-folder-header` above each run of consecutive ops sharing a name and marks the rows `.edit-row-in-folder` (collapse toggles `.edit-folder-hidden` on the rows, which stay in the DOM so `revealRow` can open the folder). `EditsPanelCallbacks.onSetFolder(from, to, name|null)` wires `EditsModel.setFolder`. Applied unsaved rows are `draggable` and focusable: a drop calls `onMoveOp(from, to)` (`to` = the index the op ends up at), as does Alt+↑/↓ (focus follows the row after the re-render). `EditsModel.move` delegates the decision to the pure `planOpMove` in `src/reorderOps.ts` and returns the old→new mapping, which `ConfigurationsModel.opsMoved` applies to each configuration's suppressed indices.

Manages the `#edits-panel` DOM: two top-level tabs — **GEOMETRY** (creation ops, split into **2D**/**3D** subtabs) and **EDIT** (modification ops, one categorized list) — each rendered from `OP_CATALOG` as grids of icon op-buttons (`.op-grid`/`.op-btn`), a single shared parameter-form area (`#edits-params`) under the grids, the Undo/Redo/Clear control row, and the ordered op-history list with a one-line summary each (`describeOp`). Clicking an op button renders its parameter form; clicking it again collapses it. There is only one op stack regardless of which tab an op came from. VS Code webviews block `prompt()`, so all input is via inline fields.

```typescript
class EditsPanel {
  constructor(panel: HTMLElement, cb: EditsPanelCallbacks)
  render(ops: EditOp[], canUndo: boolean, canRedo: boolean, opOutcomes?: OpOutcome[] | null, redoOps?: EditOp[], opBuckets?: OpBucket[] | null): void
  setBRepOnly(enabled: boolean): void
  setVariables(values: Record<string, number>): void  // evaluated values for expression fields
  openOp(id: PanelOpId): boolean   // open a form like clicking its button (tab + subtab from the catalog); false when disabled
  prefillFromBody(body: Record<string, unknown>): { filled: string[]; skipped: string[] }  // numbers / 3-vectors into the open form
}
```

**Replay-outcome markers:** the optional `opOutcomes` (the most recent replay's per-op results — the B-rep path's arrive on the `"geometry"` message, the mesh path's are computed locally in `rebuildMeshModel()`; both feed `main.ts`'s shared `lastOpOutcomes` state) marks an op whose replay gracefully skipped: its history row gets a dimmed style plus a ⚠ marker whose tooltip carries the diagnostic and hint (`roadmap "A failed edit op is indistinguishable from one that did nothing", closed`). Rows with no matching outcome render unmarked.

**Produced-face bucket chips (roadmap "Selector synthesis" Phase 1):** the optional `opBuckets` (B-rep only — `rebuildMeshModel()` clears the state, since mesh sources have no host replay) gives an applied row whose op produced faces a small `+N` chip (`.edit-bucket`, revealed on hover): the tooltip lists the role summary (`bucketSummary` — e.g. `start cap ×1, end cap ×1, side walls ×4`) plus the recorded `face-N` ids and a note that ids are as of that op's own step; clicking a chip transiently highlights those faces in the viewport via the new `onHighlightBucket(ids | null)` callback — `main.ts` maps the ids to `{entityType: "surface"}` entities and goes through `viewer.renderSelection()` directly, **never** into the `SelectionSet`, so moving on restores the real selection by re-running `renderHighlight()` (the selection-groups context menu's hover-preview precedent). Clicking the active chip again clears. **Hover preview:** pointing at the same row (`pointerenter`/`pointerleave`) calls the optional `onHoverBucket(ids | null)` the same way (`renderSelection`, never the `SelectionSet`); leaving repaints the real selection, or the pinned chip's ids when one is active (`pinnedBucketIds()`), and a re-render while hovering sends the `null` itself because the destroyed row's `pointerleave` never fires. Only one chip highlights at a time; a re-render resets the toggle (most triggers coincide with a model rebuild + `refreshColors()`, which already restores the real selection's rendering).

**Pin-as-query row (selector-synthesis interactive half):** the Extrude/Revolve/Shell/Draft forms (`QUERYABLE_PANEL_FORMS` in `opCatalog.ts` — deliberately face-operand forms only, since `synthesizeSelector`'s universe is `faceFilterableFacts` and an edge/volume pick could never induce) each render a `.compose-query-row`: a producing-bucket picker (populated from the latest `geometry`'s `opBuckets` via `setQueryBuckets`, refreshed when buckets land after the form already opened), a role picker, a **Synthesize** button, and a result line. The panel owns only bucket coordinates; `main.ts`'s `onSynthesizeQuery(op, role)` reads the live selection through the same mapping `buildOpForPanel` uses (`querySourceForForm` — exactly one face, else an immediate status error naming why: nothing selected, more than one face, or an edge profile), posts one `selectorSynthesizeRequest` for the picked set, and stages the reply as a `PendingOpQuery` (one per form+field — a later synthesize replaces). `buildOpForPanel` attaches staged entries to the resolved op (one shared choke point, so preview and Apply agree), but only while the field's current ids still equal the synthesized set — otherwise the entry stays staged and both paths surface a `queryNote` naming the dormant field instead of silently attaching to moved-on ids. `pushResolvedOp` (the single commit helper every Apply shell uses) consumes attached entries and surfaces the note; a new `geometry` load clears all pending state, since every id was renumbered. The Synthesize button disables while a round trip is in flight (single-flight — the stale-response latch then only ever guards the geometry-reload race), and reopening a form re-shows its staged summary from `updateGizmoForForm` (the row itself re-renders blank; the state lives in `main.ts`, not the panel).

**Apply-button centralization:** `applyButtonDraft` registers the draft reader AND stashes the Apply row, which `renderParams` appends after every param row — centrally, not at each of the ~40 call sites. An earlier refactor had dropped the `f.appendChild(...)` wrapper from every call site at once, silently leaving every form without an Apply button (forms rendered, preview worked, nothing could commit) — a whole class of dead surface no test caught, since nothing asserted the button exists. Centralizing the append makes that unrepeatable, and `test:webview`'s pin-as-query case now asserts an Apply button is present (it would have caught the original regression: without a button the click silently no-ops and no `editsChanged` is ever posted).

**Expression fields:** every numeric input is `type="text"` (`inputmode= decimal`) and accepts either a plain number or an expression over the document's variables (`L*2`). The field readers (`readNum`/`readVec`/`rowVec`) evaluate non-numeric text against `setVariables`' values and side-collect the raw strings (keyed by op field path — `length`, `size[1]`, `points[2][0]`) into a pending `ExprMap`; the callbacks are **wrapped once in the constructor** so every apply transparently attaches the collected map to the outgoing draft as `draft.exprs` — or aborts with an inline `.expr-error-msg` when an expression failed — leaving the ~40 per-op apply closures untouched. `main.ts` copies `draft.exprs` onto the pushed op (remapping fillet/chamfer's shared `amount` field to the op's real `radius`/`distance` key).

**Callback-draft architecture:** each form's Apply handler builds a params-only draft and hands it to a callback; `main.ts` merges the live selection (target volumes, edges, faces) into it, applies a light client-side guard mirroring the matching `validateEditOp` rule (with a human status message), and pushes the `EditOp` into `EditsModel`. The callbacks:

- `onApplyTransform(TransformDraft)` — Move/Rotate/Scale/Mirror; targets = selected volumes.
- `onCaptureBooleanA()` / `onApplyBoolean(kind)` — the boolean two-step: **Set A** captures the selection (count echoed in the form; the panel mirrors it in `booleanACount` so it survives form re-renders), **Apply** uses the live selection as operand B. Three buttons (Unite/Subtract/Intersect) share one form.
- `onApplyFillet(kind, amount, exprs?)` — selected edges (B-rep only).
- `onApplyFeature(FeatureDraft)` — Extrude/Revolve/Sweep/Loft from the selected profile face(s)/path edge (B-rep only).
- `onApplyModify(ModifyDraft)` — Shell (opening faces = selected surfaces; the host derives each face's owning solid), Draft (faces = selected surfaces; the neutral-plane Point/Normal fields left at 0 mean each face's own plane), Split-by-plane and Section (targets = selected volumes). B-rep only.
- `onApplyExplode(factor, exprs?)` / `onApplyMate()` — assembly ops.
- `onApplyPrimitive(PrimitiveDraft)` — Box/Sphere/Cylinder/Cone/Torus/Prism/Wedge; self-contained placement, **no selection needed**. All-formats except Wedge (B-rep only).
- `onApplyHole(HoleDraft)` — Hole/Counterbore/Countersink; subtractive, cut into the selected volumes (all formats — the mesh engine cuts via CSG).
- `onApplyProfile(ProfileDraft)` — Circle/Rectangle/Polygon/Ellipse/Rounded rect/Slot/Trapezoid sketches; no selection needed, B-rep only. The rectangle-family drafts carry an explicit `up: Vec3` so in-plane orientation is user-controlled. A sketch is created to be picked afterward (Surf mode) and fed into a feature op's `profile`. Every 2D profile/curve form ends with a generic **Construction (guide)** checkbox (`boolField`), read by `applyButtonDraft`'s wrapped reader on BOTH the Apply and preview paths — one seam, 16 forms.
- `onApplyWireframe(WireframeDraft)` — Point/Line/Arc plus the curve family (Polyline/3-Pt Arc/Spline/Bezier/Ellipse Arc/Helix) and the **f(s) Curve** form (`addParametricCurve`: `x`/`y`/`z` are free-text expression inputs built by `exprTextField` that suggest `s` plus the variable names, checked once at `s = sMin` by `checkCurveExpr` so a typo is reported inline; `sMin`/`sMax`/`samples` are ordinary numeric fields and so can carry `exprs`; **Origin/Normal/Up** become `plane` only when they differ from the world frame; **Close into a face** sets `close`); typed coordinates or bound `point-N` references (`pointRefs` on the draft; the **Use picked points** button fills slots from the Point-mode selection via `onUsePickedPoints`), B-rep only. Polyline/Spline/Bezier use the panel's **dynamic point-list widget** (`pointListField`): `.point-row`s of vec triples with per-row `−` remove buttons (disabled at the minimum count) and a trailing `+ Add point`; `readPoints()` walks rows in DOM order at emit time.
- `onBuildSurfaceFromLines()` / `onBuildVolumeFromSurfaces()` — the Build buttons; no capture step — `main.ts` reads the live Line/Surf selection at click time and guards the minimum count (≥3 lines, ≥4 faces).
- `onBuildSurfaceFilling()` — the Fill Surface Build button: 3+ selected edges (Line mode, non-guide); appends an `addSurfaceFilling` op. B-rep only.
- `onBuildFilletProfile(radius?, chamfer?, chamfer2?)` — the Round Corner Build button: exactly two selected sketch segments (Line mode, non-guide); appends a `filletProfile` op. Radius XOR chamfer. B-rep only.
- `onBuildEdgeSlot(width)` — the Edge Slot Build button: exactly one selected edge (Line mode) + the form's `width`; appends the stadium slot face under "Sketches". B-rep only.
- `onRemoveOp(index)` — a small ✕ button on each history row (revealed on row hover), wired straight to `EditsModel.remove(index)`. Unlike **↶ Undo**, which only pops the last op, this splices a single op out of anywhere in the list — the only way to drop one specific op without discarding everything applied after it. Clears the redo buffer, same as `push`; topology-changing ops after the removed one carry the same accepted "entity-id drift" risk as undo/redo (see [File Formats](./file-formats.md#edits-sidecar-modeleditsjson)).
- `onJumpTo(index)` — clicking ANY history row (applied, or a dimmed pending-redo one; roadmap "Op-history scrubbing", closed) scrubs the stack straight to that timeline position via `EditsModel.jumpTo` in one splice. The ✕ `stopPropagation()`s so removing never also jumps.

**B-rep gating:** every `CatalogEntry.brepOnly` button is pushed into `brepOnlyEls`, plus the whole **2D subtab** (every 2D op is B-rep-only — locked by a catalog test) with a tooltip. `setBRepOnly(false)` also collapses an open B-rep-only form and auto-switches an active 2D subtab to 3D. Elements are held by reference, so the tab re-parenting is transparent to the mechanism.

## `src/webview/meshEdits.ts`

The webview edit engine for **mesh formats** (no OCCT in the host). Folds the op-list over a pristine `THREE.Object3D` clone so ops replay cleanly on every change.

```typescript
function applyEditsMesh(root: THREE.Object3D, ops: EditOp[], outcomes?: OpOutcome[]): THREE.Object3D
function transformMatrixForOp(op: EditOp): THREE.Matrix4 | null   // pure, unit-tested
function resolveMeshTargets(root: THREE.Object3D, ids: string[]): THREE.Object3D[]
```

When `outcomes` is given, one `OpOutcome` is pushed per op — the webview-side half of the applied/not-applied reporting (the host's `applyEditsBRep` is the other half; there is no shared shape handle to identity-compare against here, so each dispatch site reports explicitly). A skipped op (B-rep-only kind, unresolved boolean/hole/transform targets, a pattern whose count adds no copies, an align that moves nothing) reports `applied: false` with a diagnostic and hint.

`transformMatrixForOp` builds the world-space matrix for translate/rotate/scale/ mirror (rotation/scale/mirror conjugated about their point via `T(p)·M·T(−p)`; mirror is a Householder reflection). **Booleans** go through `applyMeshBoolean`, which resolves operand A/B to their first mesh, evaluates a CSG via **`three-bvh-csg`** (`Evaluator`/`Brush` with `ADDITION`/`SUBTRACTION`/`INTERSECTION`), and replaces both operands in the tree with the single result mesh (tagged with A's node id). Feature-modeling ops (`BREP_ONLY_OPS`) are skipped — meshes have no sketch/exact topology. `main.ts` caches the pristine tagged object and calls `applyEditsMesh` on a clone inside `rebuildMeshModel()`.

**Primitives** (`addBox`/`addSphere`/`addCylinder`/`addCone`/`addTorus`/`addPrism`) go through `buildPrimitiveMesh(op)`, which constructs a fresh `THREE.BufferGeometry` (`BoxGeometry`/`SphereGeometry`/`CylinderGeometry`/`TorusGeometry` — `CylinderGeometry (radius, radius, height, sides)` doubles as the N-gon prism) and attaches it under `root`. Because `applyEditsMesh` always folds over a **fresh clone** of the pristine object (primitives never pre-exist in it), this construction happens on every replay — tagged `userData.groupId = "prim-{K}"`, where `K` counts only `addX` ops seen so far in that fold pass (reset per call), so ids are deterministic by op-list position and never collide with the loaded file's `node-N` ids. `baseAlignedMatrix`/ `centerAlignedMatrix` rotate Three's canonical primitive orientation (cylinder/cone: +Y-centred; torus: XY-plane ring, +Z normal — verified from the Three.js source) onto the op's `axis` via `Quaternion.setFromUnitVectors`, then translate; get the rotate-then-translate order wrong and non-canonical-axis primitives land off-centre (regression-tested with a tilted-axis cylinder in `meshEdits.test.ts`).

**Holes** (`addHole`/`addCounterboreHole`/`addCountersinkHole`) go through `applyMeshHole`, which subtracts a cylinder tool brush — plus a second wider cylinder (counterbore) or cone (countersink) as a sequential second `SUBTRACTION` — from the first mesh of the resolved targets, then replaces the target with the result (tagged with the target's node id, mirroring `applyMeshBoolean`). Tool placement reuses `baseAlignedMatrix` (mouth at `position`, drilled along `axis`). **Dispatch-order invariant:** hole op names start with `add`, so `applyEditsMesh` must handle them *before* the generic `op.op.startsWith("add")` primitive branch, and they never increment the `prim-{K}` counter (they don't create a body) — both locked by regression tests in `meshEdits.test.ts`.

**Align and pattern** (`align`/`patternLinear`/`patternCircular`, neither B-rep only) go through `applyMeshAlign`/`applyMeshPattern`. `applyMeshAlign` moves each target's `THREE.Box3` extent onto the absolute `to` coordinate, independently per target — the same "no whole-shape fast path" rule `alignSolids()` follows host-side. `applyMeshPattern` clones each target (`Object3D.clone(true)` — geometry/materials shared by reference, transform independent) `count - 1` times and `applyMatrix4`s each copy into place, tagging every new object `userData.groupId = "pattern-{K}"` — a **separate** counter (`patternCount`) from primitives' `prim-{K}`, since one pattern OP can produce multiple new tagged objects where one `addX` op produces exactly one.

## `src/webview/meshingModel.ts`

### `MeshingModel`

The in-webview store for the current FE-mesh generation options. Pure data (no DOM), mirroring `EditsModel`/`PartsModel`'s pattern but simpler: since options are a single flat bag rather than a list, there is no undo/redo/redo-buffer — just a current value that `update()` patches in place.

```typescript
class MeshingModel {
  constructor(onChange: () => void)
  load(options: MeshOptions): void        // hydrate from host — does NOT fire onChange
  get(): MeshOptions                       // a copy; mutating it does not affect internal state
  update(patch: Partial<MeshOptions>): void // merge + fire onChange
}
```

Every `update()` fires `onChange`, wired in `main.ts` to post `meshingChanged` (persisting the sidecar host-side) and re-render the panel — clearing any stale stats/error readout, since changing options doesn't itself produce a new result until the next **Generate**. `load()` does **not** fire — it is the initial host→webview hydration (from the sidecar or `DEFAULT_MESH_OPTIONS`) and must not echo back as a write.

## `src/webview/meshingPanel.ts`

### `MeshingPanel`

Manages the `#meshing-panel` DOM, top to bottom: a large-mesh warning strip (`#meshing-warning`, its icon from `TOOLBAR_ICONS.warning` — see `doc/extension-host-api.md`'s `src/toolbarIcons.ts` section — set via `innerHTML` since it's mixed with formatted text, not `textContent`); the primary size control (an `Element size … 12.9 mm · ~1.2k el` readout above a coarser→finer log-scale slider driving `sizeMax`, with its COARSER/FINER ends beneath, the Coarse/Medium/Fine presets as a segmented control — the preset nearest the current size reads as selected — and, inside the captioned **Size helpers** block (`div.meshing-size-helpers`), the **Physics size** `<select id="meshing-physics-size">` with general and flow optgroups applying the nine ladder levels to `sizeMax` then resetting to its placeholder; the **Recommended** row (`#meshing-recommended-pick`/`#meshing-recommended-apply`/`#meshing-recommended-status` — `setRecommendedSize(info|null, error?)`, `Use size` and the status line hidden until a manifest recommendation arrives) and the **Acoustic size** row (`#meshing-acoustic-speed`/`#meshing-acoustic-freq`/`#meshing-acoustic-apply`, `c/(5·f_max)`)); Engine and Saved presets side by side; a "Part sizes" section — now the only place a Part's `meshSize` is edited, with per-part **Grade** (distance-graded band), **Struct** (transfinite divisions + optional Grading progression) and **Layer** (`buildPartBoundaryLayerRow`: wall / ratio / thickness / quads plus a read-only row-count plan from `boundaryLayerPlan`) rows (hidden while no parts exist); a collapsed-by-default "Advanced settings" section with the raw options form (dimension, size min/max, 2D/3D algorithm dropdowns, element shape, element order, optimize select (Off/Default/Netgen/High-order elastic), STL angle, Growth rate, Curvature elements — `#meshing-curvature-elements`, Narrow-region cells — `#meshing-narrow-region-cells`) — plus, in the body rather than the header, a full-width Generate button with Clear (and Worst) beside it at the top, and — relocated to the very END of the body by the constructor, after the Advanced settings and Mesh ops sections — an export row: an export-format `<select>` (populated from `MESH_EXPORT_FORMATS` in `src/meshExportFormats.ts` — one shared registry instead of one button per format), an export-**unit** `<select>` (`#meshing-export-unit`, populated from `DISPLAY_UNITS` in `src/lengthUnits.ts`, defaulting to `"mm"`) and an Export button; the header carries only the title and `#meshing-header-stat` (the element count, once a mesh exists); and a status line. Pure DOM, no business logic (size math delegates to `meshSizeHeuristics.ts` and `physicsSizeLadder.ts`), no `prompt()`/`alert()` (VS Code webviews block those — same constraint as the Parts/Edits panels).

```typescript
interface ModelExtents { size: [number, number, number]; diagonal: number }
interface MeshingStats {
  nodeCount: number
  elementCount: number
  elapsedMs?: number
  quality?: QualitySummary
  worstElements?: { threshold: number; shownCount: number; belowThresholdCount: number }
}
interface MeshingError { error: string }

interface MeshingPanelCallbacks {
  onOptionsChange: (patch: Partial<MeshOptions>) => void
  onPartMeshSize: (index: number, size: number | undefined) => void  // undefined = inherit global
  onGenerate: () => void
  onExport: (format: MeshExportFormatId, unit: DisplayUnit) => void  // format + unit currently picked in the two `<select>`s
  onCancel: (requestId: string) => void
  onClear: () => void
  onMeshOps: (ops: MeshioOpSpec[]) => void  // one validated op per Run (meshio++ sources only)
}

class MeshingPanel {
  constructor(panel: HTMLElement, cb: MeshingPanelCallbacks)
  render(options: MeshOptions, status?: MeshingStats | MeshingError): void
  renderParts(parts: Part[]): void
  setModelExtents(extents: ModelExtents | null): void
  setSourceKind(kind: "brep" | "mesh"): void
  setMeshioOpsAvailable(enabled: boolean): void
  renderMeshOpsResult(steps: Array<{ op: string; applied: boolean; detail: string }>, warnings: string[]): void
  renderMeshOpsStatus(text: string, isError: boolean): void
  renderSweepResult(runs: MeshSweepRun[], warnings: string[], note: string, outputDir: string | null): void
  renderSweepStatus(text: string, isError: boolean): void
  setBusy(busy: boolean, requestId?: string, message?: string): void
}
```

`render()` syncs every form control to `options` (including the slider position via `sizeToSlider`; a value outside the slider's range pegs the thumb at an end while the readout keeps the true number) and updates the status line: blank when `status` is omitted, `Nodes: N · Elements: M · 3.2 s` for a `MeshingStats` (time from `elapsedMs`, omitted when absent), or the error string (with an error CSS class) for a `MeshingError`. A `MeshingStats.quality` also renders a `min: … · mean: …` line plus a bar histogram below the status line (cleared, no row, when `quality` is `undefined`); a `MeshingStats.worstElements` (only ever alongside `quality`, for a 3D generate with something below threshold) adds one more line, e.g. `⚠ 42 elements below quality 0.20 (42)` or `(showing worst 2000 of 5300)` when the highlight overlay was capped — this is a readout only, rebuilt fresh on every `render()`; the actual on/off toggle for the highlight overlay itself lives outside this panel, in `main.ts`'s `#meshing-worst-toggle` wiring (see below), since a host-driven on/off state needs to survive across `render()` calls the same way `#meshing-toggle` does. When `options.sizeMax` is still the `SIZE_MAX_SENTINEL`, the Size max field shows an empty `auto` placeholder and the slider is disabled — the raw `1e+22` is never displayed. The 2D/3D algorithm dropdowns are populated from small curated, **not exhaustive**, lists of well-known GMSH algorithm ids (`Mesh.Algorithm`/`Mesh.Algorithm3D`) — e.g. Frontal-Delaunay (`6`) for 2D and Frontal (`4`, the default) for 3D — rather than every id GMSH supports.

The slider commits on `change` (release) only; `input` (mid-drag) refreshes the readout/warning locally so dragging never spams `meshingChanged`. Commits that would drop `sizeMax` below the current `sizeMin` include `sizeMin: 0` in the same patch (guarding `validateMeshOptions`' pair rule). `setModelExtents()` is pushed by `main.ts` on each model load and feeds the readout's element-count estimate and the presets; `setSourceKind("brep")` disables the STL angle field (it only feeds the STL reclassification path), mirroring `editsPanel.setBRepOnly`. `renderParts()` rebuilds the Part sizes rows — `onPartMeshSize` routes to the same `PartsModel.setMeshSize` the Parts panel uses, so the two inputs are views of one value.

`setBusy(true, requestId, message)` disables Generate/Export, enables a Cancel control bound to that request, and shows the indeterminate `#meshing-progress` bar (CSS keyframe sweep — GMSH's `generate()` is one opaque blocking call with no progress hook to report a real percentage from). The host echoes `requestId` on result/error and sends `meshingJobSettled` when an export finishes; stale messages cannot clear or replace another request's state. `main.ts` clears busy state only for the matching identity. Cancellation routes through the document-owned kernel worker job and cannot cancel another tab's mesh operation.

**Refinement sweep** (roadmap Tier 1 "Parity gaps") is a collapsed-by-default section above Mesh ops: a sizes field parsed by `meshSweep.ts`'s `parseSweepSizes` (commas/spaces, at most 8, each positive — a bad list shows its error and posts nothing), a **Write each mesh (.msh) to a folder** checkbox, **Run sweep**, **Cancel**, and **Copy TSV**. `onSweep(sizes, writeOutputs)` posts `meshSweepRequest` with the current options (and the displayed STL for a mesh source); `main.ts` latches `meshSweepRequestId` and routes `meshSweepResult`/`meshSweepError` to `renderSweepResult`/`renderSweepStatus`. The table shows size, nodes, elements, ms and min/mean quality per run (a failed run is one row carrying its error), with the tool's `note` below it; `onSweepCopy(sweepTsv(runs))` copies the same TSV `compare_mesh_refinement` returns.

**Cancel** (roadmap "Cancel a mesh refinement sweep mid-run", closed) is disabled until a sweep is actually in flight. `main.ts` mints the sweep's `requestId` and hands it straight back with `setSweepRequestId`, so the button posts the *existing* `meshingCancel` round trip with the very id the host registered the meshing job under — no second cancellation channel. It is deliberately **not** wired through `setBusy`, which would also disable Generate/Export for the sweep's duration; the sweep keeps its own local in-flight state. A cancelled sweep comes back as a `meshSweepResult` with `cancelled: true` and only the completed rows, so `renderSweepResult` prepends "Sweep cancelled — only the N completed runs above were meshed" rather than leaving a short table looking like a complete comparison. An uncancelled sweep's status line never mentions cancellation at all.

**Mesh ops** (roadmap Tier 1 "Mesh-operations panel for meshio sources") is a section at the bottom of the same panel body: an operation `<select>` (the 43 `MESHIO_OP_IDS` from `src/meshioOps.ts` with `MESHIO_OP_LABELS`), per-op parameter rows (keep-ratio / method / iterations / levels / group-size / mode, and for the meshio++ 18.1/20/21 ops the `meshOpsExtra` rows — array names, source points, neighbours, k, cell size, reach, modes, target points, min/max size, system, axis, orientation, hull dimension, repair switches, field smoothing length/tolerance, skeleton weights, FFD grid dims/degrees/displacements, RBF control points/kernel; `OPS_EXTRA_FIELDS` says which op shows which, and `buildExtraSpec()` turns them into the spec and returns a message for an unusable form; only the selected op's rows are shown, via `syncMeshOpsParams()`), a **Run op…** button, and a status line. `setMeshioOpsAvailable()` shows it only for a meshio++-imported source (`loadMeshBytes` with `sourceFormat !== "openfoam"` — OpenFOAM's case-staged reader has no `readMesh` path; `geometry` and `loadUrl` both hide it), and `main.ts` resets the `meshioOpsRequestId` latch on every new model load (same stale-response-guard idiom as `meshHealRequestId`). `onMeshOps` posts a one-element `meshioOpsRequest`; `renderMeshOpsResult()` renders the kernel's own per-step detail lines. Pure DOM like the rest of this panel (validation lives in `src/meshioOps.ts`, shared with the host) — no unit test, same convention as `partsPanel.ts`/`meshingPanel.ts` itself.

In `main.ts`, `onGenerate`/`onExport` each independently call an async `currentStlIfMeshSource()` helper before posting (returns `undefined` for B-rep documents, since the host re-exports STEP itself), then post `meshingGenerate`/`meshingExport` with the current `MeshingModel.get()` snapshot plus that optional `stl`; `onExport` additionally forwards its `unit` argument straight onto the outgoing `meshingExport` message's own `unit` field (a real geometric scale applied host-side before Gmsh sees the geometry — `unit` is `"mm"`-default and has no bearing on `meshingGenerate`, which always meshes at native mm; see AGENTS.md's Meshing section for the full mechanism). `onClear` calls `viewer.setMeshOverlay(null)` AND `viewer.setWorstElementsOverlay(null)` directly, resets both the toolbar toggle's `meshingEnabled`/`.active` state and `#meshing-worst-toggle`'s `worstElementsShown`/`.active`/`hidden` state (same toggle-truthfulness rule `meshingResult`/`meshingError` follow), and re-renders the panel with no status. `#meshing-worst-toggle` itself mirrors `#meshing-toggle`'s wiring pattern exactly (own `let worstElementsShown`/`worstToggle` pair, a click listener calling `viewer.setWorstElementsOverlayVisible()`), but with one difference in the `"meshingResult"` handler: rather than only ever reflecting reality like the base toggle does, it's also auto-shown whenever `msg.worstElements` is present (and auto-hidden — `hidden = true` — otherwise) on every fresh generate, the same "surface a warning by default" framing the large-mesh warning banner already uses; the user can still turn it back off via the toggle.

---

Each Generate/Export action sends a fresh UUID `requestId`; `onCancel` posts `meshingCancel` with that identity. The host returns correlated results and a `meshingJobSettled` notification, and the webview ignores stale messages after a newer operation starts.

## `src/webview/meshSizeHeuristics.ts`

The pure math behind the FE Mesh panel's primary size control. Plain numbers in/out — vscode-free, THREE-free, and (critically) gmsh-free, so rendering the panel can never trip the lazy-WASM-init invariant — and unit-tested headless (`meshSizeHeuristics.test.ts`), like `cameraControls.ts`.

```typescript
const DEFAULT_SIZE_DIVISOR = 20   // default target size = bbox diagonal / 20
const COARSE_DIVISOR = 5          // slider t=0 → diagonal / 5 (coarsest)
const FINE_DIVISOR = 200          // slider t=1 → diagonal / 200 (finest)
const PRESET_DIVISORS = { coarse: 10, medium: 20, fine: 50 }
const LARGE_ELEMENT_COUNT = 1_000_000  // estimate above this → panel warning

function defaultTargetSize(diagonal: number): number
function sliderToSize(t: number, diagonal: number): number   // log interp, t clamped [0,1]
function sizeToSlider(size: number, diagonal: number): number // inverse, clamped [0,1]
function estimateElementCount(bboxSize: [number, number, number],
                              targetSize: number, dimension: 1 | 2 | 3): number
function formatCount(n: number): string  // "~850", "~12k", "~1.2M"
function formatSize(n: number): string   // 3 significant digits
```

`estimateElementCount` is an **order-of-magnitude heuristic computed from the bounding box only** (3D ≈ 6 tets per h-cube of bbox volume; 2D ≈ 2 triangles per h-square of bbox surface area; 1D ≈ segments along the diagonal) — it knowingly overestimates non-boxy models and exists to power the readout and the large-mesh warning, not to predict Gmsh's real output. The bbox comes from `Viewer.getModelExtents()`, pushed into the panel by `main.ts` on each model load.

Also exports `targetSizeForPreset(diagonal, preset: keyof typeof PRESET_DIVISORS): number` — like `defaultTargetSize` but scaled by the `cadPreview.defaultMeshSizePreset` setting's divisor instead of the fixed `DEFAULT_SIZE_DIVISOR`; `"medium"` reproduces `defaultTargetSize` exactly since `PRESET_DIVISORS.medium === DEFAULT_SIZE_DIVISOR`. Used by `main.ts`'s `syncMeshSizeSeed()` to seed a model with no saved `.mesh.json` sidecar.

---

## `src/webview/massPropertiesPanel.ts`

The Mass Properties panel — a small bespoke DOM class following `MeshingPanel`'s status-line-readout convention, just with more than one line.

```typescript
interface MassPropertiesDisplay {
  volume: number | null
  area: number | null
  length: number | null
  centerOfMass: [number, number, number] | null
  momentsOfInertia: { ixx: number; iyy: number; izz: number } | null  // diagonal only; null for mesh sources
}

class MassPropertiesPanel {
  constructor(panel: HTMLElement, cb: { onRefresh: () => void })
  renderMessage(text: string, isError?: boolean): void
  render(props: MassPropertiesDisplay, unitLabel?: string): void
}
```

`main.ts`'s `onRefresh` reads the current `SelectionSet`: 0 entries → whole model (`entityId: null`), exactly 1 → that entity, 2+ → `renderMessage`s a "select exactly one, or none" guidance line without sending any request. For a B-rep source it posts `massPropertiesRequest` and awaits `massPropertiesResult`/ `massPropertiesError` (guarded by a `massPropertiesRequestId` so a stale reply from a superseded refresh is ignored); for a mesh source it calls `computeAndRenderMeshMassProperties()` (below) with **no host round trip at all**. `momentsOfInertia` only shows its diagonal terms (`ixx`/`iyy`/`izz`) — the off-diagonal products of inertia are near-zero for most axis-aligned bodies and not worth the panel's space; mesh sources never populate this field (client-side inertia isn't computed, out of scope for the first cut) — and, per `units.ts` below, moments of inertia are also the one field `render()` never rescales regardless of `unitLabel`.

Both call sites go through `main.ts`'s `renderMassProperties(raw)` wrapper, never `massPropertiesPanel.render()` directly: it caches `raw` (always millimetres) in a module-level `lastRawMassProperties`, then calls `massPropertiesPanel.render(convertLengthBasedProperties(raw, currentDisplayUnit), currentDisplayUnit)`. Caching the *raw* value (not the already-converted one) is what lets `setDisplayUnit()` (below) live-rescale an already-displayed result when the user changes the unit selector, without re-requesting anything from the host or recomputing the mesh-source case.

---

## `src/webview/clashPanel.ts`

The Clash panel — the interactive counterpart of the MCP-only `check_interference` / `check_interference_all` tools (roadmap Tier 1 "Clash panel"). A small DOM class following `MassPropertiesPanel`'s readout convention: two Part `<select>`s plus **Check**, and a header **Check all** over every Part with volumes.

```typescript
interface ClashPairDisplay {
  partA: string; partB: string
  hasOverlap: boolean
  overlapVolume: number | null  // already in the display unit; null renders as "—"
  screenedByBbox?: boolean
  unresolvedA: string[]; unresolvedB: string[]
}

interface InterfacePairDisplay {
  partA: string; partB: string; faceA: string; faceB: string
  gap: number; kind: "coincident-area" | "line" | "point-graze" | "near"
  contactArea: number | null; normalDot: number | null
}

class ClashPanel {
  constructor(panel: HTMLElement, cb: {
    onCheck: (partA: string, partB: string, minClearance: number | undefined) => void
    onCheckAll: (minClearance: number | undefined) => void
    onFindInterfaces: (tolerance: number) => void
    onCreateInterfaceParts: (pair: InterfacePairDisplay) => void
  })
  setEligible(eligible: boolean): void   // B-rep only — hides the section otherwise
  renderParts(names: string[]): void     // repopulates both dropdowns, preserving selections
  setBusy(busy: boolean): void
  renderMessage(text: string, isError?: boolean): void
  renderInterfacesMessage(text: string, isError?: boolean): void
  clear(): void
  renderPair(pair: ClashPairDisplay, unitLabel?: string): void
  renderAll(pairs: ClashPairDisplay[], unitLabel?: string): void
  renderInterfaces(pairs: InterfacePairDisplay[], summary: { tolerance: number; counts: Record<string, number>; ignoredNonOpposing: number; testedFacePairs: number; truncated: boolean }, unitLabel?: string): void
}
```

`main.ts` drives it with requestId latches (`clashCheckRequestId` / `clashCheckAllRequestId` / `interfacesRequestId`, same stale-response-guard idiom as `massPropertiesRequestId`) plus a remembered `clashLastPair` (the pair result carries geometry only, so the requested names are remembered to label the row). Raw mm volumes cache in `lastClashResults` so `setDisplayUnit()` re-renders via the existing `convertVolume()` without a new host round trip (the `lastRawMassProperties` precedent); everything clears on model rebuild (re-tessellation may renumber the ids results name). The section hides itself for non-B-rep sources (`setEligible`), with the `#clash-panel[hidden]` CSS override the `[hidden]` hazard demands. Rows reuse the `mass-row`/`mass-message` styles: `A × B` → `overlap <volume>` or `no overlap`, with an `AABB-screened` / unresolved-id note line where applicable. Bounded results render a partial banner (checked of total) plus per-row "not checked — not clash-free" notes for unchecked pairs, never as "no overlap". The **Clearance** field (`#clash-clearance`, mm) is parsed by the exported `parseClearanceInput` (empty ⇒ `undefined`, a number ≥ 0 ⇒ the value, anything else ⇒ `null` and a refusal message instead of a request); `ClashPairDisplay` gains `clearance` (display unit) and `withinClearance`, `main.ts` caches the raw `clearanceMm` beside `overlapVolumeMm3` and rescales with `convertLength` on a Units change, and a within-limit near-miss row carries the `clash-near` class. The **Interfaces** row (`#clash-interface-tolerance`, parsed by the exported `parseInterfaceToleranceInput`) and **Find interfaces** button post `interfacesRequest`; `renderInterfaces` appends a summary line plus classified rows (`data-kind`, `data-part-a`/`data-part-b`) with display-unit gap/area and a per-row **Create Parts** button that calls back into `main.ts`, which adds two `PartsModel.createMany` entries with `contact-primary` / `contact-secondary` roles. `clear()` clears both the clash and interfaces containers on rebuild.

---

## `src/webview/primitivePanel.ts`

The Primitives panel — the interactive counterpart of the MCP-only `recognize_primitives` / `decompose_to_primitives` tools (Tier 1 "Primitive-recognition panel", closed). A small DOM class following `MeshHealthPanel`'s report convention: **Recognize**, **Apply as edits**, **Export…**, **Save macro…**, plus a per-solid readout.

```typescript
class PrimitivePanel {
  constructor(panel: HTMLElement, cb: { onRecognize: () => void; onApply: () => void; onExport: () => void; onSaveMacro: () => void })
  setEligible(eligible: boolean): void   // B-rep only — hides the section otherwise
  setBusy(busy: boolean): void
  renderMessage(text: string, isError?: boolean): void
  render(report: PrimitiveReportDisplay): void
}
```

`main.ts` drives it with a `primitiveRecognizeRequestId` latch (same stale-response-guard idiom as `meshHealRequestId`) plus a remembered `lastPrimitiveReport` (the Apply path runs `emitPrimitiveOps` locally over the already-posted report — pure, no second round trip — then pushes variables silently + ops one by one onto `EditsModel`, the macro-apply precedent, so the result stays undoable; Export/Save-macro post parameter-free button messages and the host recomputes the emission itself, the Mesh Health Promote/Repair shape). Everything clears on model rebuild (re-tessellation may renumber the solids the report names). The section hides itself for non-B-rep sources (`setPrimitivesEligible`), with the `#primitives-panel[hidden]` CSS override the `[hidden]` hazard demands. Rows show face inventory, candidate + key dimensions, fit residual (absolute + frac), and an honest "not a recognized primitive" note for unrecognized solids — never a guess.

---

## `src/webview/meshHealthPanel.ts`

"Mesh → B-rep promotion" (roadmap item, closed — both phases). Same bespoke-DOM-class shape as `massPropertiesPanel.ts` above, no unit test (this codebase's established convention for DOM panel classes).

```typescript
interface ComponentHealthDisplay {
  index: number
  triangleCount: number
  freeEdgeCount: number
  nonManifoldEdgeCount: number
  degenerateFaceCount: number
  requiredTolerance: number | null
  areaDeltaPct: number | null
  volumeDeltaPct: number | null
}
interface MeshHealthDisplay {
  componentCount: number
  components: ComponentHealthDisplay[]
}

class MeshHealthPanel {
  constructor(panel: HTMLElement, cb: { onCheck: () => void; onPromote: () => void })
  setEligible(eligible: boolean): void   // shows/hides the whole panel, disables Promote
  renderMessage(text: string, isError?: boolean): void
  render(report: MeshHealthDisplay): void
}
```

`setEligible()` toggles `panel.hidden` and, when turning eligible, resets the body to a neutral "Click Check Healability…" prompt — the panel is visible ONLY for a genuinely native `.stl`/`.obj`/`.ply` file on disk, the same `COMPARABLE_MESH_FORMATS` gate the MCP tools' `check_mesh_health`/`promote_mesh_to_brep` apply to a real file path. `main.ts` tracks this via a module-level `meshHealthEligibleFormat: "stl" | "obj" | "ply" | null`, set from `case "loadUrl"`'s `msg.format` (a native mesh open) and reset to `null` on `case "geometry"` (B-rep — nothing to heal) and `case "loadMeshBytes"` (a meshio-converted document is not itself a real stl/obj/ply file, even though its bytes happen to be STL-shaped). `render()` renders one row-group per component — free/non-manifold edge counts, degenerate face count, the required sewing tolerance (or "did not close" for `null`), and area/volume delta percentages (blank when the component never closed).

**Promote to B-rep… (Phase 2)** — the `#mesh-health-promote` button, enabled only when `render()`'s report shows at least one component with `requiredTolerance !== null` (both `render()` and `renderMessage()` otherwise force it back to `disabled`). Clicking it fires `cb.onPromote()`, which posts a single parameter-free `{type: "promoteToBrepButtonClicked"}` message — deliberately NOT a request/response round trip (mirrors `screenshotButtonClicked`'s precedent): the host owns the entire format/unit-quick-pick + save-dialog + write flow (`provider.ts`'s `handlePromoteToBrep`, mirroring `handleExport`'s structure) and reports outcome via the plain `"status"`/`"error"` messages, so the panel needs no new message-handler case at all, just the button wiring. Promoting does NOT change anything about the currently-open document — it writes an independent new file the user opens separately (see AGENTS.md's "Mesh → B-rep promotion" section for why this is a one-shot export, not an in-place reclassification).

**Fit to CAD… (meshio++ 17.2.0's `fitCad`)** — the `#mesh-health-fit` button, gated identically to Promote (enabled only when `render()` shows a component with `requiredTolerance !== null`; `renderMessage()`/`setEligible()` force it back to `disabled`). Clicking it fires `cb.onFitCad()`, posting a single parameter-free `{type: "fitMeshToCadButtonClicked"}` message; the host owns the whole flow (`provider.ts`'s `handleFitMeshToCad`: save dialog defaulting to `.step` — always STEP, no format/unit quick-picks, since `fitCad` writes AP214 at the mesh's own coordinates — then `fitMeshToCad`) and reports through the generic `"status"`/`"error"` messages. Where promotion SEWS the triangles into a B-rep, this REPLACES them with exact analytic faces (planes/spheres/cylinders/cones/tori, fillets/blends/chamfers/threads and freeform B-splines, sewn and checked by the OpenCASCADE linked into the full WASM artifact) — so it additionally needs a closed, CONSISTENTLY WOUND skin (the report surfaces winding separately; the fit's own refusal names the open edges), and the success status carries the fit's own facts (`N faces (… planes, cylinders …), volume ratio, max deviation`), with a `valid: false` solid surfaced as an error even though it was written. One-shot export; the open document is never touched.

`onCheck` posts a `meshHealRequest` (guarded by a `meshHealRequestId`, the same stale-response-guard idiom `massPropertiesRequestId`/`measureExactRequestId` already use) and awaits `meshHealResult`/`meshHealError` — a genuine host round trip through `checkMeshHealth` (extension-host-api.md), since the sewing-tolerance-ladder check needs live OCCT, unlike Mass Properties' mesh-source path which computes entirely client-side.

---

## `src/lengthUnits.ts`

The shared, pure (vscode/DOM/THREE-free) length-unit table BOTH `src/webview/units.ts` (display conversion, below) and unit-conversion-on-export (`occtOperations.ts`'s `scaleShapeForExport`, this file's `meshExporters.ts` section above) build on, so the factor table can't drift between the two features. `mm: 1` is the identity/no-op case both default to.

```typescript
type DisplayUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft'
const DISPLAY_UNITS: readonly DisplayUnit[]

function unitScaleFactor(unit: DisplayUnit): number   // multiply a millimetre value by this
const UNIT_LABELS: Record<DisplayUnit, string>          // e.g. "Inches (in)" — for a unit picker
function displayUnitFromUnitName(name: string | undefined): DisplayUnit | undefined
```

## `src/webview/units.ts`

Display-unit conversion for Mass Properties and Measurement — pure, DOM-free (mirrors `measurement.ts`'s convention), built on `../lengthUnits.ts` above (re-exports `DisplayUnit`/`DISPLAY_UNITS`/`displayUnitFromUnitName` for backward-compatible imports). Presentation-layer only: every number this module touches is already in the model's one internal length unit (millimetres — OCCT's STEP/IGES readers auto-convert every shape to their cascade unit at read time; see `src/stepUnits.ts`'s doc comment for the live-WASM verification). Nothing stored — edit-op params, sidecars, mesh-size options — is ever rescaled; this only changes what a number *looks like*. Unit conversion on EXPORT (a real geometric transform) is a separate feature — see `meshExporters.ts`'s `exportModel` above and `occtOperations.ts`'s `scaleShapeForExport` (extension-host-api.md).

```typescript
function convertLength(mmValue: number, unit: DisplayUnit): number
function convertArea(mm2Value: number, unit: DisplayUnit): number
function convertVolume(mm3Value: number, unit: DisplayUnit): number

interface LengthBasedProperties {
  volume: number | null
  area: number | null
  length: number | null
  centerOfMass: [number, number, number] | null
}
function convertLengthBasedProperties<T extends LengthBasedProperties>(props: T, unit: DisplayUnit): T
```

`main.ts` holds the session-only `currentDisplayUnit` state (module-level, default `"mm"`, never persisted — same tier as every other Stage-2 Appearance control) and a `setDisplayUnit(unit)` helper that updates it, syncs the `#vc-unit` `<select>`'s value, and — if a Mass Properties result is currently shown — re-renders it converted to the new unit via the cached raw value (see `massPropertiesPanel.ts` above). `displayUnitFromUnitName(msg.sourceUnit)` (or `"mm"` if `undefined`) seeds the initial selection on every `"tree"` message (B-rep — `sourceUnit` is populated for both STEP and IGES sources now, via `src/stepUnits.ts`/`src/igesUnits.ts` respectively) and resets to `"mm"` unconditionally on every `"loadUrl"` message (mesh sources carry no unit metadata) — both are per-model-load resets, same spirit as `explodePreviewBases = null` on a new model. Measurement results (`computeMeasurementResult`'s `formatMeasureLength()` helper) rescale distance/edge-length/radius the same way, appending the unit as a suffix (`"12.700 mm"`); angle is degrees and is never touched by this module. The FE Mesh panel's size readout is a deliberate exception — it always shows a literal `"mm"` suffix, never `currentDisplayUnit`, since Gmsh's mesh-size options stay in the cascade unit regardless of the display-unit selector (see `meshingPanel.ts`'s `refreshSizeReadout()` comment).

---

## `src/webview/meshMassProperties.ts` + `src/triangleMassProperties.ts`

Client-side volume/area/centroid for mesh-format sources (STL/OBJ/PLY/glTF) — no host round trip (no OCCT shape to query). The integration lives in the shared `src/triangleMassProperties.ts` (`triangleMassProperties(soup)` and the indexed `indexedTriangleMassProperties`, also backing the headless `get_mass_properties`/`inspect`/`measure` mesh path via `src/meshInspection.ts`); `src/webview/meshMassProperties.ts` is only the world-transform adapter (`computeMeshMassProperties(meshes)` flattens world-space triangles, then calls the shared function). For meshes of 20,000 triangles or more the integration runs in the `cad-core` Rust/WASM kernel once the viewer has lazily prepared it; otherwise, and on any fault, the TypeScript twin runs.

```typescript
interface MeshMassProperties {
  volume: number                              // meaningful only if `meshes` is closed/watertight
  area: number
  volumeCentroid: [number, number, number]    // volume-weighted — the physically correct centroid for a closed body
  areaCentroid: [number, number, number]      // area-weighted — correct for a single open facet ("surface" pick)
}

function computeMeshMassProperties(meshes: THREE.Mesh[]): MeshMassProperties
```

Decomposes each triangle into a tetrahedron with an apex at the origin: signed volume `a·(b×c)/6`, tetra centroid `(a+b+c)/4` (apex contributes 0); summing `Σ(vᵢ·cᵢ)/Σvᵢ` across every mesh's every triangle gives the volume-weighted center of mass, independent of coordinate origin — the same standard result `BRepGProp.VolumeProperties` computes for a B-rep solid. Passing multiple meshes (e.g. every facet of one "volume" pick, via `buildMeshFacetGroup`'s `userData.groupId`) sums their triangles together, so per-entity results fall out of the same function with no special-casing — `main.ts`'s `computeAndRenderMeshMassProperties()` resolves the target `THREE.Mesh[]` by traversing `viewer.getModel()` for `entityType === "surface"` objects matching the selection's `groupId` (a "volume" pick) or `entityId` (a "surface" pick), or every such object for the whole-model case, then picks `volumeCentroid` (closed target: whole model or a "volume" pick) vs. `areaCentroid` (an open single-facet "surface" pick, where a signed volume has no physical meaning).

---

## `src/webview/measurement.ts`, `src/webview/measurementState.ts`, `src/webview/measurementOverlay.ts`

Measurement tools (distance, edge length, angle, circle/arc radius) — entirely webview-side, display-only overlay, never an edit op. Session-only by default (no protocol messages, no persistence) unless the user pins a result, which turns it into an `Annotation` — see `annotationsModel.ts` below. Client-side triangulated-approximation precision is a deliberate scope boundary (tied to the existing 0.1 tessellation deflection tolerance, `meshExtract.ts`) — exact BRep `BRepExtrema_DistShapeShape` entity-to-entity distance is out of scope for this cut (though available on demand via **⟟ Exact**, see below).

**`measurement.ts`** — pure math over plain `[x,y,z]` tuples, no DOM/THREE (unit-tested headless, same convention as `picking.ts`/`selection.ts`):

```typescript
type Vec3 = [number, number, number]
function pointDistance(a: Vec3, b: Vec3): number
function polylineLength(points: ArrayLike<number>): number       // flat [x0,y0,z0, x1,y1,z1, …]
function angleBetweenVectors(a: Vec3, b: Vec3): number            // degrees
function circleRadiusFromArcPoints(p0: Vec3, p1: Vec3, p2: Vec3): number | null  // 3-point circumradius
```

`polylineLength` operates directly on an edge's already-transmitted polyline (`EncodedEdge.positions`, world-transformed by `Viewer`) — no new host work for edge length. `circleRadiusFromArcPoints` samples the first/middle/last points of a picked edge's polyline for the "radius" tool.

**`measurementState.ts`** — a dedicated 0–2-pick buffer, deliberately **not** `SelectionSet` (measurement clicks must never pollute the Parts/Edits working selection):

```typescript
// MeasureTool now lives in src/protocol.ts (shared with the persisted
// Annotation.tool field) — measurementState.ts re-exports it.
type MeasureTool = 'distance' | 'edgeLength' | 'angle' | 'radius'

interface MeasurementPick {
  point: [number, number, number]
  entityType: EntityType | null
  entityId: string | null
  direction: [number, number, number] | null   // face normal / edge tangent — "angle" tool only
  polyline: Float32Array | null                // full world-space edge polyline — "edgeLength"/"radius" only
}

class MeasurementState {
  getTool(): MeasureTool
  setTool(tool: MeasureTool): void       // discards any in-progress pick
  getPicks(): MeasurementPick[]
  addPick(pick: MeasurementPick): { done: boolean; picks: MeasurementPick[] }  // done → picks reset for the next measurement
  clear(): void
}
```

Required pick counts: `distance`/`angle` need 2, `edgeLength`/`radius` need 1 (single-click tools resolve immediately).

**`measurementOverlay.ts`** — lazily-built Three.js objects:

```typescript
function makeMeasureLabelSprite(text: string, accent?: number): THREE.Sprite   // accent recolors the frame (out-of-tolerance pins pass MEASURE_FAIL_COLOR)
function makeMeasureMarkerSprite(): THREE.Sprite
function buildMeasureDimensionGroup(p0: THREE.Vector3, p1: THREE.Vector3, scale: number): THREE.Group
function disposeMeasureObject(obj: THREE.Object3D): void
```

Follows `geometryBuilder.ts`'s `dotTexture()` lazy-build discipline exactly — canvases are built on first *call*, never at module load, since this module is reachable from pure-function tests with zero DOM/jsdom available (a module-scope `document.createElement("canvas")` already broke tests once in this codebase, per the Points feature's history). Only one measurement overlay is ever live at a time (a new pick or mode toggle disposes the previous one first), so repainting the single shared label canvas and wrapping it in a fresh `CanvasTexture` per call is safe.

`buildMeasureDimensionGroup` renders a 2-point measurement as an actual **dimension glyph** (roadmap "Dimension-style rendering for pinned measurements", Phase 1): the measured line plus outward-pointing arrowhead cones and short perpendicular witness stubs, all geometry from the pure `dimensionGlyph.ts` math below. Arrowheads are oriented via `Quaternion.setFromUnitVectors(+Y → axis)` (the same alignment precedent `meshEdits.ts`'s primitive placement established) with tips exactly at the measured endpoints; everything uses `depthTest: false` + high `renderOrder`, matching the overlay's always-on-top convention. Deliberately **view-independent** (on-segment style): a pinned annotation's glyph must stay put while the camera orbits, so no screen-facing offset is computed — the classic offset-dimension drafting look belongs to the fixed-view SVG/DXF export path, which runs the SAME math with an offset direction.

**`dimensionGlyph.ts`** — pure dimension-glyph math (no DOM/THREE; unit-tested headless):

```typescript
interface ArrowheadSpec { tip: Vec3; axis: Vec3; length: number; halfWidth: number }
interface DimensionGlyph { line: [Vec3, Vec3]; extensionLines: Array<[Vec3, Vec3]>; witnesses: Array<[Vec3, Vec3]>; arrowheads: ArrowheadSpec[] }
function computeDistanceGlyph(p0: Vec3, p1: Vec3, options: { scale: number; offsetDir?: Vec3; upHint?: Vec3 }): DimensionGlyph
function formatMeasureValue(value: number): string
```

All sizes derive from `options.scale` (the model bbox diagonal) capped against the measured segment's own length, so two opposing arrowheads can never overlap on a short measurement. Degenerate input (coincident points, non-finite coordinates) yields a valid empty-bodied glyph — never NaN geometry. Passing `offsetDir` switches to the offset style (displaced dimension line + perpendicular extension lines overshooting it, per drafting convention) that the SVG/DXF export path uses. The same function also powers `svgSilhouette.ts`'s `dimensionDrawings()`, which projects pinned annotations into the export view basis and computes their glyphs IN PROJECTED 2D — one implementation shared by both renderers, so they cannot drift.

`main.ts`'s `setupMeasureControls()` wires the `#measure-dropdown` toolbar (toggle/tool `<select>`/Clear/readout span), dispatches completed picks to `measurement.ts`'s functions via `computeMeasurementResult()`, and calls `Viewer.showMeasurementMarker`/`showMeasurementOverlay`/`clearMeasurementOverlay` to display the result.

**Exact-precision measurement (`#measure-exact-btn`, ⟟).** The triangulated webview computation above is always approximate (tied to the 0.1 tessellation deflection tolerance) — for a B-rep source, a true OCCT-precision value is one click away. `main.ts` tracks the last completed measurement in module state (`lastMeasurement: { tool: MeasureTool; picks: MeasurementPick[]; result: MeasurementResult } | null` — `result` was added for the Pin button below; it was previously just `{tool, picks}`), set by the same `viewer.setOnMeasurePick()` callback that renders the approximate result, and cleared on Clear/tool-switch/mode-toggle/a pick that fails to resolve, and on every new model load (both the B-rep `geometry` handler and the mesh `loadUrl`/`loadMeshBytes` path — the latter also hides `#measure-exact-btn`, since mesh sources have no host-side B-rep to re-derive an exact value from). `refreshExactButton()` shows/enables the button only when `sourceKind === "brep"`, `exactMeasureKindFor(tool)` (which maps every `MeasureTool` straight through except `"angle"` → `null` — no OCCT call this codebase uses computes an exact face/edge angle, so the button never appears after an angle measurement) returns non-null, and the pick(s) resolved to real `entityId`s (both, for `"distance"`). Clicking it posts `{ type: "measureExactRequest", requestId, kind, entityIdA, entityIdB? }` (a fresh `measureExactRequestId`, same stale-response-guard pattern as `massPropertiesRequest`), disables the button, and appends "· computing exact…" to the current readout text. The host resolves the *live* entities (through the current edit-op stack, exactly like `inspect`/`measure`) via `BRepExtrema_DistShapeShape` (distance), `BRepGProp.LinearProperties` (edge length), or the edge's own `BRepAdaptor_Curve_2`/`Circle()` (radius — throws a clear, surfaced error for a non-circular edge) and replies with `measureExactResult`/`measureExactError` (see [Protocol](./protocol.md)). A successful result **replaces** the readout with `D_exact`/`L_exact`/`R_exact = <value>` (`formatMeasureLength()`, so it still tracks the Units dropdown); an error replaces it with the message instead, same as any other measurement error path. See [Extension Host API](./extension-host-api.md) for the host-side `measureExact()` implementation this now depends on.

---

## `src/webview/annotationsModel.ts`

Persisted, topology-anchored measurements (roadmap "Persisted, topology-anchored annotations", closed) — a "📌 Pin" action on a completed measurement result that survives closing the file, unlike the session-only overlay above. Pure data, no DOM, mirroring `PartsModel`'s push/rename/remove/`load()`(silent)/`onChange` contract:

```typescript
class AnnotationsModel {
  constructor(onChange: () => void)
  load(annotations: Annotation[]): void   // silent — no onChange echo, same as PartsModel.load
  list(): Annotation[]                    // deep clones
  push(annotation: Annotation): void
  rename(id: string, label: string): void // trims; empty label clears it
  remove(id: string): void
  static entitiesOf(a: Annotation): { entityType: EntityType; entityId: string }[]  // flattens the 4 id buckets
}
```

`main.ts` wires it: `#measure-pin-btn` (`#measure-readout-row`, beside `#measure-exact-btn`) is shown/enabled by `refreshPinButton()` whenever `lastMeasurement` has at least one resolved `entityId` — **on any `sourceKind`**, unlike `#measure-exact-btn` which is B-rep only (pinning only needs an entity id to anchor to, not exact OCCT geometry). Clicking it calls `annotationFromLastMeasurement()` (buckets `lastMeasurement.picks` by `entityType` into `volumes`/`surfaces`/`lines`/`points`, exactly like `PartsModel.assign`'s bucketing, and carries `lastMeasurement.result.text`/`.anchor`/`.linePoints` as the frozen `text`/`anchorPoint`/`linePoints`) and pushes it. `renderAnnotationsList()` rebuilds `#annotations-list` (the "Saved" section at the bottom of the `#measure-dropdown` panel) on every `AnnotationsModel` change and after every model rebuild (the `"geometry"` handler's B-rep branch and `rebuildMeshModel()`'s single choke point for mesh rebuilds) — each row shows the frozen `text`, a **Show** button (`viewer.showMeasurementOverlay(a.linePoints, a.anchorPoint, a.text)` — redisplays the frozen snapshot, no recompute, no host round trip), and a delete (✕, `TOOLBAR_ICONS.close`) button.

**"Detached" is computed reactively, not stored.** `Viewer.hasEntity(entityType, entityId): boolean` (a plain `model.traverse()` match against `userData.entityType`/`entityId`, mirroring `renderSelection`'s existing lookup) checks whether an annotation's anchor ids currently resolve in the loaded model. A row whose entities are empty, or where NONE resolve, renders with the `detached` CSS class (struck-through text) and a disabled **Show** button. This is what still reports honestly for a **mesh-format** source, which has no host-side rebind engine at all (same accepted limitation `Part` ids already have there) — a topology-changing mesh edit can leave stale ids with nothing to proactively correct them, so the webview's own live check is the only thing standing between the user and a silently-wrong overlay.

See [Extension Host API](./extension-host-api.md) for the sidecar (`annotationsStore.ts`/`annotationsSidecar.ts`) and the host-side rebinding this model's `load()` calls are ultimately driven by.

**A field-by-field `clone` is where a real defect hid**: it once omitted `tolerance`, and since it runs on both `push` and `list`, a pinned band never reached the sidecar and `renderAnnotationsList`'s `a.tolerance` was always `undefined` — the whole tolerance feature was inert while every test passed. Any field added to `Annotation` must be copied there.

---

## `src/webview/planesModel.ts` — named construction planes

```typescript
class PlanesModel {
  constructor(onChange: () => void)
  load(planes: ConstructionPlane[]): void          // silent — no onChange echo
  list(): ConstructionPlane[]                      // deep clones
  find(id: string): ConstructionPlane | undefined  // cloned
  add(plane: Omit<ConstructionPlane, "id">): ConstructionPlane  // assigns the next free id
  rename(id: string, name: string): void           // trims; a blank name is a no-op
  remove(id: string): void
}
```

The same silent-`load()` / firing-mutation contract as `PartsModel`/`AnnotationsModel`. Ids are `plane-N` and **never reused** (highest existing N plus one), so deleting one and adding another cannot resurrect the old id — that rule is re-implemented here rather than imported from `planesSidecar.ts`, to keep this module free of the sidecar's parse/serialize surface; both copies are separately tested.

`main.ts` wires it into the view-controls **Planes** group (`#planes-list`, below the Clip group): **Save clip** re-derives the current clip through `planeForClip` — the same function that built it, so a saved plane and the live clip cannot disagree about what "this plane" means — **Enter…** reveals a numeric point+normal entry (the only way to author a plane with no geometry to pick), and each row offers **Use**, rename (inline `<input>`, since webviews block `prompt()`), and delete. **Use** calls `ClippingControlsHandle.applyDerivedPlane` — the very same handle the Clip ▸ Face and 3 Pts buttons use, so a stored plane and a derived clip can never diverge into two implementations, and a stored normal is oriented toward the model's bulk on the way in exactly as a picked one is.

Nothing here participates in entity rebinding: a plane stores resolved vectors, never entity ids. See [Extension Host API](./extension-host-api.md) for the sidecar pair.

The circle/rectangle/polygon profile forms (roadmap Tier 1 "Author profiles on a named construction plane") each render a **Plane** picker (populated from the same `setPlanes()` list as the mirror/draft/split/section forms) plus **Offset U/V** — and **Rotation°** for rectangle/polygon — fields. Picking a plane fills + disables the form's center/normal/up inputs from `planeFrame.ts`'s placement (the mirror-form precedent); offset/rotation edits re-resolve while a plane is picked, and Custom restores hand typing. The draft carries `planeId` + offsets/rotation alongside the filled cache, so preview ≡ Apply through `buildOpForPanel`'s one choke point; the host re-resolves against the live plane on replay.

---

## `src/webview/visibilityState.ts`, `src/webview/treeFilter.ts`

Transient, session-only state for the Parts panel's eye-toggle/Isolate action and the Components tree's per-node eye-toggle/filter — display-only, **never** written to any sidecar (mirrors `SelectionSet`'s "transient, not persisted" precedent) and deliberately kept separate from `PartsModel`'s persisted `Part[]` list.

```typescript
class VisibilityState {
  toggleHiddenPart(index: number): void
  isPartHidden(index: number): boolean
  hiddenPartIndices(): number[]
  setIsolatedPart(index: number | null): void
  toggleIsolatedPart(index: number): void   // clicking the already-isolated part clears isolation
  isolatedPartIndex(): number | null
  isPartIsolated(index: number): boolean
  onPartCountChanged(count: number): void   // drops stale indices after a part delete
  toggleTreeGroupHidden(groupId: string): void
  isTreeGroupHidden(groupId: string): boolean
  hiddenTreeGroupIds(): string[]
}
```

Isolating a part clears no other state — hidden parts stay hidden once isolate is cleared, and vice versa; both compose because `main.ts`'s `applyVisibilityState()` recomputes the full `Viewer.applyPartVisibility()` input fresh from this state + `PartsModel.entitiesOf()` on every change (including after every model rebuild, via `refreshColors()`, since a fresh model's `THREE.Object3D`s start fully visible with no memory of prior hide/isolate calls).

```typescript
function filterTree(nodes: TreeNode[], query: string): Set<string>
```

Returns the ids of every node whose `label` case-insensitively contains `query`, plus every ancestor id needed to keep a match reachable when the tree renders filtered (auto-expand, not persisted-collapse-state — the simplest correct option, since `TreePanel.render()` already rebuilds `innerHTML` from scratch on every call with no collapse state to preserve). An empty/blank `query` matches everything.

`TreePanel`'s constructor now takes an `onToggleVisible: (id: string) => void` callback (alongside the existing `onSelect`) and a `VisibilityState` for read-only querying (rendering the eye icon's state); `filter(query: string)` re-runs the row builder against `filterTree()`'s result; `refreshVisibility()` re-renders eye icons without touching selection/filter state (called after a visibility change). `PartsPanel` similarly gains `onToggleVisible`/`onToggleIsolate` callbacks and a `VisibilityState` constructor param — a per-row eye button plus one panel-level "⊙ Isolate" button in `#parts-header` acting on the currently-selected part.

---

## `src/webview/explodePreview.ts`

Live exploded-view preview — lifts `meshEdits.ts`'s `applyMeshExplode()` math (already proven correct for the *committed* mesh-format explode op) into a format-agnostic, display-only preview usable on `viewer.getModel()`'s root directly, for **both** B-rep and mesh sources — genuinely new capability, since the authoritative `explode` op still requires a full OCCT host round-trip for B-rep, but the live preview needs none at all.

```typescript
interface ExplodeBase {
  object: THREE.Object3D
  basePosition: THREE.Vector3
  offsetFromCentre: THREE.Vector3   // groupCentre - modelCentre at capture time
}

function captureExplodeBase(root: THREE.Object3D): ExplodeBase[]
function applyExplodePreview(bases: ExplodeBase[], factor: number): void
function resetExplodePreview(bases: ExplodeBase[]): void
```

`captureExplodeBase` snapshots every `userData.groupId`-tagged top-level child's pristine position (deliberately excluding a B-rep root's untagged top-level "edges"/"points" groups — they stay in place during the live preview, a known limitation; the *committed* op still repositions everything correctly since OCCT re-tessellates the whole shape). `applyExplodePreview` computes every group's new position from the **cached** base every call — never compounding onto the previous frame's already-offset position, the correctness trap a dedicated test (`explodePreview.test.ts`) verifies directly. `resetExplodePreview` restores pristine positions.

`editsPanel.ts`'s Explode form gets a slider (`explodeSliderField()`, reusing `meshingPanel.ts`'s `.meshing-slider` CSS) alongside the existing `factor` number field: slider focus/mousedown → `captureExplodeBase`; every `input` event → `applyExplodePreview` (live, no gating — unlike the meshing slider, there's nothing to persist here) plus syncing the number field's value; Apply click → `resetExplodePreview` **then** the existing `editsModel.push({op:"explode", factor})` commit, so the preview transform is never left stacked on top of the authoritative replay. `editsPanel.ts`'s `selectOp()` (switching/collapsing op forms) also calls a new `onExplodePreviewCancel` callback unconditionally, so leaving the Explode form without applying always discards any in-progress preview.

---

## `src/webview/clipping.ts`

```typescript
type ClipAxis = 'x' | 'y' | 'z'
function planeForAxis(axis: ClipAxis, offsetFrac: number, box: THREE.Box3): THREE.Plane
```

Pure `THREE.Plane`/`THREE.Box3` math, no scene needed. Builds a world-space plane perpendicular to `axis` at a fractional offset across `box`'s extent along that axis (`-1` = min face, `0` = centre, `1` = max face, clamped). The plane's normal points in the **positive** `axis` direction — three.js clipping keeps geometry on the side the normal faces (`plane.distanceToPoint(point) >= 0`) and clips away the opposite side, so sweeping `offsetFrac` from `-1` toward `1` moves the cut plane from the box's min face toward its max face, progressively clipping away more of the model from the max-axis end.

`main.ts`'s `setupClippingControls()` recomputes the plane from `viewer.getModel()`'s current `THREE.Box3` on every axis-button click or slider `input` event and calls `viewer.setClippingPlane()` — see [`Viewer.setClippingPlane`](#src-webview-viewer-ts) for the solid-cap and FE-mesh-overlay-needs-the-same-plane behavior.

```typescript
function capCenterAndSize(plane: THREE.Plane, box: THREE.Box3): { center: THREE.Vector3; size: number }
```

Also pure. Where to centre the clip cap and how large to make it: projects `box`'s own centre onto `plane` (not the plane's closest point to the world origin, which could sit far from a model that isn't near the origin), sized to `box`'s full 3D diagonal so it safely covers any 2D cross-section through it. `Viewer.rebuildClipCap()`/`updateClipCapPlane()` are the only callers.

## `src/webview/clipCap.ts`

```typescript
function buildClipCap(targets: THREE.Mesh[], plane: THREE.Plane, center: THREE.Vector3, size: number, color: number): THREE.Group
function repositionClipCap(cap: THREE.Mesh, plane: THREE.Plane, center: THREE.Vector3, size: number): void
function disposeClipCap(group: THREE.Group): void
```

The stencil-buffer clip-cap technique (see `AGENTS.md`'s clipping section for the full write-up of how/why it works and the structural-rebuild-vs-cheap- move split). `buildClipCap` creates one back/front stencil-marking mesh pair per target (reusing each target's geometry, positioned via a frozen `matrix` copy of its `matrixWorld` rather than parenting) plus one cap quad, stashing `capMesh`/`capGeometry` in the returned group's `userData` so `repositionClipCap`/`disposeClipCap` can find them without a `traverse()`. `disposeClipCap` disposes every material plus the cap's own `PlaneGeometry` — never the marker meshes' geometry, which belongs to `model`/`meshOverlay` and is disposed there. Not unit-tested (THREE-mesh-building code with no realistic headless test, same class as `geometryBuilder.ts`'s builders) — verified via manual F5 and a throwaway Playwright script against the real `media/viewer.js` bundle.

## `src/webview/displayMode.ts`

Pure data: `DisplayMode = "shaded" | "wireframe" | "xray" | "hiddenLines" | "flat" | "geometry" | "zebra"`, `ZebraSettings`/`ZEBRA_DEFAULT`/`ZEBRA_COUNT_RANGE`/`parseZebra` (stripe count + world axis, shared by the viewer, the More-menu controls and the sidecar), `DISPLAY_MODES` (the array, in UI order), `DISPLAY_MODE_LABELS` (button label text), `isDisplayMode(value): value is DisplayMode` (a type guard used to validate `.dataset.mode` off `#display-mode-group`'s buttons). No DOM/Three.js — imported by both `viewer.ts` (behavior, see `Viewer.setDisplayMode`) and `main.ts` (the button-group wiring) so the two can't drift.

## `src/webview/labelOverlay.ts`

```typescript
function drawLabel(source: HTMLCanvasElement, label: string): HTMLCanvasElement
```

Draws a small dark-background/white-text label box in the top-left corner of a **copy** of `source`, returning the new canvas (`source` itself is untouched). Plain Canvas2D, only ever called at runtime from `Viewer.captureLabeledScreenshotBase64()` — used by the headless `render_snapshot` MCP tool's `renderViewRequest` handler so each of the packet's same-shaped images is self-identifying ("TOP", "ISO-A", ...).

## `src/webview/canvasComposite.ts`

```typescript
function compositeCanvas(base: HTMLCanvasElement, overlay: HTMLCanvasElement | null): HTMLCanvasElement
```

Draws `overlay` on top of a **copy** of `base` and returns the merged canvas (returns `base` itself, unmodified, if `overlay` is `null`). Used by `Viewer.captureScreenshotBase64()`/`captureLabeledScreenshotBase64()` to bake the Markup annotation layer into Screenshot exports. `overlay`'s backing resolution need not match `base`'s — `drawImage`'s destination-size form stretch-fits it, so no devicePixelRatio bookkeeping is needed.

## `src/webview/markupModel.ts`, `src/webview/markupCanvas.ts`

The Markup annotation overlay's data/rendering split (mirrors `partsSidecar.ts`/`partsStore.ts`'s pure-vs-DOM convention).

```typescript
type Point = { x: number; y: number }                       // CSS-pixel canvas coordinates
type DrawTool = "freehand" | "line" | "arrow" | "rectangle" | "circle"
type MarkupTool = DrawTool | "eraser"
interface MarkupStroke { tool: DrawTool; color: string; points: Point[] }

class MarkupModel {
  push(stroke: MarkupStroke): void
  undo(): void
  redo(): void
  clear(): void
  list(): readonly MarkupStroke[]
  canUndo(): boolean
  canRedo(): boolean
  eraseAt(pt: Point): boolean        // true if anything was removed
}
```

`markupModel.ts` is pure/DOM-free (unit-tested in `markupModel.test.ts`). **The eraser is deliberately NOT part of the undo/redo history** — `eraseAt()` removes any stroke with a point within a fixed pixel radius of `pt` immediately and permanently for the session, rather than trying to make an arbitrary (not necessarily most-recent) removal compose with a linear undo/redo stack the way `EditsModel`'s op stack does.

```typescript
function drawStroke(ctx: CanvasRenderingContext2D, stroke: MarkupStroke): void
function redrawAll(canvas: HTMLCanvasElement, strokes: readonly MarkupStroke[], preview?: MarkupStroke): void
```

`markupCanvas.ts` is the DOM-touching half — `redrawAll` clears then redraws every committed stroke plus an optional in-progress `preview` stroke on top (used for the live freehand/shape preview while the pointer is still down). Not realistically unit-testable under this repo's vitest setup (no jsdom/ canvas polyfill) — verified only via manual F5, same caveat as `labelOverlay.ts`.

`main.ts`'s `setupMarkupControls()` owns the `#markup-canvas` element (`viewerDom.ts`) and all pointer-event wiring: `pointerdown` starts a stroke (or, in eraser mode, calls `eraseAt` immediately); `pointermove` extends a freehand stroke or updates a shape stroke's second point, redrawing a live preview each time; `pointerup` commits the finished stroke via `model.push()`. The canvas is `pointer-events:none` by default (see `viewer.css`) so it never intercepts orbit/pick input — toggling **✎ Markup** flips it to `"auto"` for the duration markup mode is active. `viewer. setMarkupCanvas(canvas)` registers it once at setup so `captureScreenshotBase64()`/`captureLabeledScreenshotBase64()` can composite it into every future screenshot.

---

## Embedder Events & Stable Panel IDs

`src/webview/embedderEvents.ts` provides `summarizeSelectionForEmbedder()`, and `CommandPalette` exposes `getCatalogue()` / `runCommandById()`.

Stable `panelId` values emitted by `panelFocused` (from `COLLAPSIBLE_PANELS` in `src/webview/collapsiblePanels.ts`):
`tree-panel`, `parts-panel`, `layers-panel`, `edits-panel`, `scad-panel`, `meshing-panel`, `advanced-group`, `mass-panel`, `clash-panel`, `rules-panel`, `brep-health-panel`, `mesh-health-panel`, `surface-tools-panel`, `region-fit-panel`, `primitives-panel`, `passages-panel`, `printability-panel`, `draft-panel`, `macros-panel`, `standard-parts-panel`.

