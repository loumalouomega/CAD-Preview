# Roadmap

Candidate features for future CAD-Preview releases, prioritized by value versus effort given what the extension already ships:

- **Six WASM kernels in the extension host,** all in one forked child process (`src/kernelWorker.ts`): OCCT (through `opencascade.js`), Gmsh, meshio++, fTetWild, MMG, and OpenSCAD (through the bundled OpenSCAD WASM; a user-installed `openscad` binary is the fallback, not a prerequisite).
- **The rest of the pipeline:** a full picking/selection pipeline in the webview, a seven-sidecar persistence model, and an MCP server mirroring the pipeline headless.

Many high-value features are cheap precisely because that infrastructure exists.

This page is aspirational, not a release commitment — items may be re-ordered, re-scoped, or dropped. Effort is a rough order of magnitude including implementation, documentation and focused verification: **S** (a day or two), **M** (roughly a week), **L** (multi-week). Estimates assume the stated dependencies hold; a short wiring change can still require substantial verification.

**Planning review: 2026-12-16.** Every open item was re-checked against the tree at 4.1.0. Items whose scope had shipped were removed (their history is in `CHANGELOG.md` and git; only what a future change could break is in `AGENTS.md`); partially shipped items were trimmed to their remainder; two probes that failed their gates (per-document kernel isolation, a newer gmsh-wasm build) moved to Non-goals with their numbers; and the survivors were renumbered gaplessly, per the rule under "How this file works". Heading anchors are unchanged, so name-based links survive the renumbering. The previous full review was 2026-09-24, extended by reviews of outside projects (kept, shrunk, under Reviews below).

## How this file works

- **Sections are ordered, and the order is the recommendation.** Each section states an *admission criterion*; an item that doesn't meet it belongs in a different section or in Non-goals, not at the top because it sounds exciting. An empty section is removed from the file entirely rather than kept as a placeholder.
  - **1. Upkeep and defects:** no design question, only work. (Called "Tier 0" in older changelog and `AGENTS.md` text.)
  - **2. Ready product work:** no kernel unknown remains, whether because a probe passed or because the work only reuses shipped machinery. The estimate is firm. (Called "Tier 1" in older text.)
  - **3–5. Probe-gated:** a hypothesis with a discriminating experiment, grouped by area — geometry, meshing and platform.
  - **6. Strategic:** multi-phase bets that gate other items or reopen Non-goals.
- **Each item carries an area tag** — *Geometry*, *Meshing*, *Formats*, *Drawings*, *Parity*, *Interface*, *Platform* or *Ecosystem* — so the file can be read by area as well as by tier.
- **A closed item is removed from this list entirely**, not struck through — only what a future change could break (invariants, traps, verified call shapes) moves to `AGENTS.md`; the write-up and verification narrative stay in the commit message, `CHANGELOG.md` and git. **Every item has a task ID `S.N`** (section, then position within it — `1.1`, `2.1`, `2.2`), shown in its heading and in the order tables, so a task can be named in an issue, a commit or a conversation. **IDs are renumbered at each planning review**, when items close and sections shift, so an ID is only meaningful against the review date at the top of this page. Positions within a section run without gaps after each renumbering. Code and other documents therefore still cite an item by **name** (the `docRoadmapRefs` gate enforces this), and headings keep an explicit `{#anchor}` so name-based links survive the numbering.
- **Probe-gated items are hypotheses, not implementation-ready work.** Evidence may be a binding-manifest entry, an upstream API, or a proposed geometric construction. Green in `node_modules/opencascade.js/dist/Supported APIs.md` is **necessary but not sufficient** — both the STEP-unit and the IGES-writer findings started green and only resolved (one negative, one positive) under a real probe, and `HLRAppli_ReflectLines` was green, functional, *and still the wrong tool*. Each probe carries a firm **S** estimate of its own; the implementation phases listed under an item's *If admitted* are conditional, tagged provisionally, and re-estimated once the probe establishes useful output, failure behaviour and cost.
- **Non-goals are not one thing.** They are split into three groups below because each has a different revival rule, and each group says plainly **what would change our mind**. A rejection nobody re-checks is how a capability stays "permanently out of reach" long after it stopped being — four entries in this file were found stale exactly that way.
- **An item that corresponds to a known GitHub issue names it inline.** The issue is the request and discussion thread; this file is the proposed scope. Reconcile disagreements against current code and the issue before implementation; neither document automatically overrides a newer decision.
- **Cite by feature name and heading link from outside this file; use the task ID inside it.** Each candidate states its first useful increment, dependencies or decisions, and evidence needed to close it. New features belong here only when they have a concrete user workflow and an observable completion criterion.
- **Shared capabilities must reach both consumers.** A new headless-capable operation includes MCP schemas/capabilities and sidecar compatibility; a purely visual interaction can remain webview-only. Reuse the existing pipeline and registries rather than adding parallel implementations.
- **Cross-repo items say which repository owns each half.** Several items below exist because KKSS (which embeds this repository as its `cad/` submodule) or VSCode-MDPA-Preview asked for them. Only this repository's half is scoped here; the other half is named so that it is not forgotten.

Several past items were identified by comparing against [SketchForge-3D](https://github.com/Formsmith746/SketchForge-3D), a browser-based direct-manipulation CAD editor over the same OCCT kernel, and [FluidCAD](https://github.com/nkarasiak/fluidcad). Their *capability* gaps transferred well; most of their *interaction* model deliberately did not — see Non-goals. The same holds for the two agent-oriented projects in the [agent-CAD comparison](#agent-cad-comparison): their agent contracts and analysis facts transfer; their manufacturing hand-offs and their language reimplementation do not.

## Reviews

Dated reviews that produced the items below. A review stays here while any item it produced is still open; once all of its items have closed, it shrinks to a pointer. Shipped outcomes are recorded in `CHANGELOG.md`, `AGENTS.md` and the probe scripts under `scripts/probe/examples/` — the tables below keep only the rows that still point at open work.

### Magnusim review — 2026-09-21

Closed. All four transferable gaps it found have shipped: narrow-passage preflight (`analyze_passages`), the mesh size and memory budget preview (`estimate_mesh_budget`), the CAD-to-mesh deviation map (`measure_mesh_deviation`) and mesh-aware tessellation export (`export_tessellated_stl`). The review of [Magnusim](https://github.com/Lilmill2000/Magnusim) at `af8d059`, and the implementation details of each feature, are in `AGENTS.md`.

### Meshing library review — 2026-09-24 {#meshing-library-review}

**Licence decision, recorded:** MMG is LGPL-3.0-or-later, directly compatible with CAD-Preview's own `GPL-3.0-or-later` (relicensed from `GPL-2.0-or-later` on 2026-09-24 — see the README's "Licensing" section). It ships as an `external` package loaded from its own `.wasm` file (separately replaceable, as LGPL §4 expects), with a `.vscodeignore` carve-out and its own attribution.

| Library / capability | Outcome |
| --- | --- |
| MMG (`@loumalouomega/mmg-wasm`) | Shipped: reference-preserving volume/surface remeshing, Hausdorff-bounded coarsening (`autoDecimate`) and metric-driven **Adapt to field** (`doc/gmsh-integration.md#mmg-remeshing`); the traps that matter are in `AGENTS.md` |
| Gmsh `optimize`, transfinite constraints, partitioned MDPA | All shipped (`MeshOptions.optimize`, `Part.meshStructured`, KaHIP-partitioned MDPA); `Relocate3D` and `setCompound` were probed no-ops/reversals — see Rejected scope |
| Gmsh `setSizeCallback` | Probed and recorded: works, and nothing ships on it — no sizing source here outgrows Gmsh's declarative fields |
| TetGen, CGAL meshers, ParMmg, standalone Netgen | Rejected — see [Rejected scope](#rejected-scope) |

The per-version meshio++ triage (16.7 through 21.2: what each bump adopted, what it probed and did not adopt, and the call shapes behind both) is recorded in `AGENTS.md`'s kernel facts, `CHANGELOG.md`, and the `scripts/probe/examples/meshio-*.ts` probes; the adopted surface is what `doc/mcp-server.md` describes. The deliberately-not-adopted items worth remembering: meshio++'s clustering `remesh` (MMG covers it), `edit_regions` (a second concept beside `Part`), `tessellate` (no curved-cell display workflow), the `MfemInfo` NURBS side channel (`mfem` is not routed), and — since 21.0.1 — `meshBoolean` (no BooleanProvider in the WASM build; headless mesh booleans stay on manifold), the unit/CRS metadata family, and `transferOperator` (solver transfer is the sibling extension's). `cutLevelSet`/`cutQuadrature` were verified working in 21.0.1 but not wired — no cut-cell workflow here consumes them.

### Kernel capability review — 2026-09-24 {#kernel-capability-review}

Every capability bound in a shipped kernel but never called, checked against the tree. "Bound" (green in the OCCT manifest, or declared in gmsh-wasm's typings) is necessary but not sufficient; the proven-dead bindings are listed under [Kernel-blocked](#kernel-blocked) and `AGENTS.md`'s dead-API list, and are not to be re-probed.

**The OCCT build is old.** `opencascade.js` 1.1.1 references OCCT `V7_4_0`; its 2.0 beta dates from 2023 and has seen no release since. The bundled gmsh-wasm 0.4.0 (the same Gmsh commit as 0.3.0) statically links OCC 7.8.1, so one extension carries two OCCT versions three minor releases apart, and the kernel-blocked Non-goals are blocked by the older one. The [self-built OCCT WASM](#self-built-occt-wasm) strategic item addresses this.

Since the review, the probed rows have closed: `BRepOffsetAPI_MakeFilling` shipped as `addSurfaceFilling`, `ChFi2d_*` as profile fillets/chamfers, `BRepProj_Projection` as `splitFace.projectDir`, the XCAF colour/PMI/layer/material reads as the STEP increments (colours 2026-12-12, layers/materials and PMI facts 2026-12-14 — see `AGENTS.md`), and `ShapeAnalysis_FreeBounds` inside `check_brep_health`. One row is still open:

| Classes | Would enable | Item |
| --- | --- | --- |
| `VrmlAPI_Writer` | B-rep → VRML export, the one extra B-rep writer in the binding | [VRML export](#vrml-export) (2.2) |

Gmsh side: every `model.occ`/`model.mesh` row has closed likewise — `mesh.embed` was probed and deliberately not used (it degrades the mesh; free entities are created in the model instead), `occ.fragment` shipped as the `conformal` option, `mesh.optimize` as the `optimize` enum, `setPeriodic` as `MeshOptions.periodic`, `getJacobians` as `QualitySummary.invalidElements`, and `occ.healShapes`/`setCompound` were probed and rejected (see Rejected scope and the [gmsh-wasm checklist](#gmsh-wasm-upstream)). `plugin.run` and `onelab` remain unused; `view.*` is called by `MeshOptions.sizeField`.

### Ecosystem review — 2026-09-24 {#ecosystem-review}

CAD-Preview is embedded in [KKSS](https://github.com/loumalouomega/KKSS) as its `cad/` submodule, and shares design patterns with [VSCode-MDPA-Preview](https://github.com/loumalouomega/VSCode-MDPA-Preview). Rows still open here:

| Ask | From | Status here |
| --- | --- | --- |
| A small, reproducible structural example that a geometry-to-results tutorial can reuse | KKSS roadmap | [Canonical worked example](#canonical-worked-example-for-the-simulation-tutorial) (2.1) — the page ships; the cross-repo check remains |
| Menu commands reachable by an embedder; Part identity across renames | KKSS roadmap | Embedder commands shipped; [Part rename and delete events](#part-rename-and-delete-events) (5.3) — this repo's half shipped, KKSS's carry-over check remains |
| One UI vocabulary across both extensions | VSCode-MDPA-Preview | View snaps and renames shipped here; [one shared design layer](#shared-design-layer) (5.5) decides the mechanism for the rest |
| KKSS staging of the Rust core (`dist/cad-core/`, two files) | KKSS | This repo's half shipped (see `AGENTS.md`'s Rust/WASM core section); the staging change is KKSS's |

Shipped since the review: dependency watch, performance baselines beyond OCCT/Gmsh, the handoff-manifest contract (consuming half is the sibling's), and every MCP-reachability ask (the house rule above). The repository had no open GitHub issue at the review; #35 "OpenSCAD" closed 2026-09-26 when the port it asked for shipped.

### Agent-CAD comparison — 2026-10-12 {#agent-cad-comparison}

Two agent-oriented projects were read for this extension: [ReOpenSCAD](https://github.com/Matvey-Kuk/reopenscad) (GPL-3.0-or-later; a from-scratch Rust reimplementation of the OpenSCAD language) and [text-to-cad](https://github.com/earthtojake/text-to-cad) (MIT; build123d skills plus a viewer-bridge MCP server). Everything transferable has shipped — OpenSCAD evaluation through the real engine, Customizer parameters, structured diagnostics, the compile cache keyed on dependencies, `color()` Parts, clearance checks, the MCP revision guard, coded errors, agent-edit marking, quotable references, printability and draft facts, hole callouts, reproducible exports, 3MF colour export, and per-solid signed volume (details in `CHANGELOG.md`).

| Source feature | From | Status here |
| --- | --- | --- |
| `ui://` MCP-App inline viewer | Both | [Inline 3D preview as an MCP App resource](#mcp-app-inline-preview) (5.2, probe) |
| Kinematic mates, poses, animation | text-to-cad | [Kinematic mates and pose-swept clearance](#kinematic-mates-and-pose-sweeps) (6.2, strategic) |
| Slicing, printer hand-off, supplier ordering, URDF/SDF; hosted workspaces, HTTP transport, in-browser editor | Both | [Rejected](#rejected-scope) |

### ElmerStudio review — 2026-10-31 {#elmerstudio-review}

[ElmerStudio](https://github.com/loumalouomega/ElmerStudio) (GPL-2.0-or-later, read at source level at `b1be253`) is a COMSOL-style Qt model builder for Elmer FEM. Its unit-aware expressions, fixed-point parameters, signature-matched selections, box selections, parametric curves, work planes, mapped meshes, boundary layers, mesh statistics and remeshing all have shipped equivalents here (details in `CHANGELOG.md`). Rows still open:

| Source feature | Status here |
| --- | --- |
| Physics-controlled mesh (nine size levels, flow halving, acoustic c/(5·f_max)), maximum element growth rate, COMSOL's curvature factor and narrow-region resolution | [Physics-calibrated size presets](#physics-calibrated-size-presets) (4.1) — the growth-rate field shipped as `MeshOptions.growthRate`; the ladder and the embedder contract remain |
| Graded (non-uniform) mapped divisions | A phase of [physics-calibrated size presets](#physics-calibrated-size-presets) (4.1) |
| Model-tree "Used By" links and delete-in-use warnings | [Part rename and delete events](#part-rename-and-delete-events) (5.3); the cross-mode report itself is KKSS's |
| Acceptance checks at 100–200 % display scaling | Shipped: the `test:webview` DPR pass (1/1.25/1.5/2) |
| A labelled contact sheet of the icon set, failing on a missing name, a blank at 16 px or an unparsable SVG | [Icon contact sheet and validation](#icon-contact-sheet) (1.3) |

### SolidCraft review — 2026-11-01 {#solidcraft-review}

[SolidCraft](https://github.com/tangency-labs/solidcraft) (MIT OR Apache-2.0) is a parametric modeller in Rust. What transferred was the interface, not the modelling scope: the parameters table, configurations, command search, ribbon, two-tone icons, history folders/reorder, Browser tree, navigation upgrades, zebra/centre-of-mass, docked forms, named materials, issue drafts and the welcome walkthrough have all shipped. Rows still open:

| Source feature | Status here |
| --- | --- |
| Sheet metal: unfold and flat pattern | Shipped (`unfold_sheet_metal` + Advanced ▸ Analysis panel) — framing kept: unfolding an *imported* part, not authoring flanges |
| Curvature map, isocurves, minimum radius | Shipped (Advanced ▸ Analysis Curvature panel + `check_curvature`); continuity is out of that scope |
| Weldments: frame members along a skeleton | Shipped as the `frameMembers` op; caller profile-library *files* are parseable/mergeable but host file loading is not wired (profiles are the bundled constants for now) |
| On-canvas drag handles with value boxes | [On-canvas parameter handles](#on-canvas-parameter-handles) (5.4) — shipped for the extrude length; the per-op follow-ups remain |
| Joints, motion studies, contact sets | [Kinematic mates and pose-swept clearance](#kinematic-mates-and-pose-sweeps) (6.2) |
| Sketch with geometric constraints; render workspace; URDF export | [Rejected](#rejected-scope), unchanged after re-reading |

### Coverage and cross-extension review — 2026-11-10 {#coverage-and-cross-extension-review}

Read this repository at 3.41.0 beside VSCode-MDPA-Preview 5.38.0 and KKSS 2.36.0. Most of what it queued has since shipped (simulation intent on Parts, refinement regions, named coordinate systems, mid-surface, flow volume, symmetry, section properties). Rows still open:

| Evidence | Opportunity and owner |
| --- | --- |
| `gmshSizingFields.ts` uses Constant/Distance/Threshold/BoundaryLayer/PostView/Min fields only | [Size field from a previous solution](#size-field-from-solution) (4.2) — the headless half shipped; the panel file pick remains |
| `media/viewer.css` had duplicated redesign sections; `ui-drift-check` only informs | [One design layer shared with VSCode-MDPA-Preview and KKSS](#shared-design-layer) (5.5) — mechanism decided (generated copies), adoption is cross-repo |
| No measured limits for large assemblies in the guide | [Large-assembly rendering](#large-assembly-rendering) (5.6) — integration decision waits on a GPU measurement |

Solver-side meaning (which condition a role maps to, which element a section property feeds) stays with VSCode-MDPA-Preview: nothing here authors a boundary condition, a load or a solver setting.

### PrePoMax and SimWB review — 2026-11-24 {#prepomax-simwb-review}

Read [PrePoMax](https://github.com/PrePoMax/PrePoMax) and the Open Mechanical Simulation Workbench (SimWB). Closed: every item this review produced has shipped — grow/similar face selection, axis from a round feature, splitting a solid by an extended face or extruded edges (shipped as `splitByPlane` sources), consistent structured edge counts, the quad-dominant `shell-quads` preset, mesh retry with local refinement (shipped partial: daratech recovers, turbine/piston recorded), the kernel memory ceiling (shipped partial, Linux RSS sampler), role glyphs on Parts, cell estimates per refinement region, and Fit around Part. The probe scripts and `CHANGELOG.md` hold the numbers.

### SimWB examples review — 2026-12-12 {#simwb-examples-review}

Read SimWB's worked examples for KKSS's tier of self-checking tutorials. Closed: NACA four-digit sections and lofted wings (`naca_section` / `wing_from_sections`), the wake refinement region behind a Part (`create_wake_region`), flow-volume extraction (box/C-shape/internal cavity), and the symmetry grazing-plane guard — all shipped 2026-12-12…14, numbers in `CHANGELOG.md` and `AGENTS.md`.

### What the GPL-3.0 relicense unlocks {#relicense-unlocks}

CAD-Preview moved from `GPL-2.0-or-later` to `GPL-3.0-or-later` on 2026-09-24. Besides the OpenSCAD port it was made for, this admits Apache-2.0 dependencies: `manifold-3d` shipped for mesh booleans/holes (`three-bvh-csg` remains the fallback), and `draco3d` shipped with compressed glTF. It does **not** admit AGPL code, so TetGen stays rejected. Every new bundled dependency still gets the licence check the Definition of done asks for.

## Open items

### Suggested implementation sequence

| Wave | Outcome | Start with | Exit signal |
| --- | --- | --- | --- |
| Upkeep | The base stays current and trustworthy | Verification-debt burn-down (1.1, 21 open claims); the Nastran deck (1.2, needs one external file); the icon contact sheet (1.3) | The verification debt count keeps falling by closure; a real-tool deck loads at the right volume |
| Ready product work | Close the two items with no kernel unknown | VRML export (2.2, probe passed, low value); the canonical example's cross-repo check (2.1, needs VSCode-MDPA-Preview) | A `.wrl` exports and reads back; both SubModelParts populate in the sibling |
| Geometry probes | Decide which narrowed hypotheses ship | Small-feature report (3.5) and classified interface facts (3.6) — detection is proven, the deliverable is the report; small-detail suppression (3.1); then the maintainer calls: B-rep refit rebuild (3.2), the 3D-text font (3.3) | Each probe filed with measured results and a decision |
| Meshing remainders | Finish what partial shipments left | Panel size-field pick (4.2, S); the physics ladder + `recommendedSize` contract (4.1, needs the MDPA/KKSS embedder half) | A size map picks in the panel; ladder sizes match the tutorials' hand-picked ones |
| Platform remainders | Close the environment-gated checks | One `--locale=es` CI run (5.1); one MCP-App host check (5.2); one integrated-GPU measurement (5.6); explode/configuration recordings (5.7) | Each gate decided on a real environment |
| Strategic | Remove the kernel ceiling; widen the modelling scope deliberately | Self-built OCCT WASM (6.1, unscheduled: no OCCT checkout exists); kinematic-mates scope decision (6.2); constrained-sketch Phase 2 (6.3) | The existing test suites pass unchanged against the new build; Phase 2's drag latency measured |

These are outcome groupings, not release numbers. Independent small items can ship between waves; a failed probe must not block unrelated work.

### 1. Upkeep and defects {#tier-0-—-upkeep-and-defects}

*Admission: the work is known and has no design question. These items keep the base current, honest and cheap to verify; they rank first because every other item depends on them.*

#### 1.1 Verification-debt burn-down {#verification-debt-burn-down}

*Area: Platform.*

- **Done so far:** the gate shipped — `src/verificationGaps.ts`, run by `npm test`, over `scripts/verification-gaps/registry.json` and a checked-in baseline (`{"open": 21}`). The registry is the single list of unverified claims, and its baseline ratchets the unresolved count so debt cannot grow silently; an entry closes only by naming harness test titles that literally exist, so rewording cannot close it and renaming the test re-opens it. Eight increments (2026-10-19…2026-12-16) took it from 71 to 21: host halves of the panels into `test:integration` (modal stubs, Test seams), panel-form claims into `test:webview`, every assertion bug-injected before it was trusted. The increment-by-increment account is in git history.
- **Still open (21 entries):**
  - **The host halves** of nearly every panel — quick-picks, save dialogs, `provider.ts` handlers — are what `test:webview` structurally cannot reach. They belong in `test:integration`, using the modal stubs and Test seams already there. What remains is the *feel* of a panel and the parts of a flow the stubs still cannot reach.
  - **The remainder is mostly look-and-feel.** What is left in the registry is dominated by claims no harness can assert — how a panel reads in the light and high-contrast themes, how a toast feels, how a render looks after a recovery. Those are the F5 checklist, and each one says so in its own text.
  - Three entries assessed and deliberately left open for want of a seam: `import-svg` (its Build-to-Surface→Extrude click-through needs host geometry the harness cannot supply) and `layers-sheet-form` (the Export Drawing Sheet panel's checkboxes, which neither harness can drive), both 2026-12-14; and `drawing-sheet-settings-and-reusable-templa` (template apply/save lives in that same standalone panel; assessed 2026-12-16 — its settings half is already decided by the sheet integration cases).
- **Seventh increment: done (2026-12-16).** **Six entries closed, baseline 29 → 23.** Three by naming existing cases after a clause-by-clause audit against the original claims: `saved-view-bookmarks` (six webview cases decide save/restore/rename/delete/hydrate-silence; the rename-collision guard spot bug-injected), `clash-panel` (the two clauses no case asserted — the empty-side short-circuit and the `<2`-usable-Parts refusal — added to the existing clearance and Check-all integration cases, each bug-injected red; bypassing the short-circuit alone is not observable, the kernel path returning the identical clean result) and `recoverable-mesh-save-in-place` (the integration recovery cases including the double-apply sensitivity control). Three by new `test:webview` cases: `unify-same-domain-faces` (a nothing-to-merge apply's ⚠ marking with diagnostic+hint tooltip; suppressed/applied exclusions), `build-time-classification-buckets` (chip rendering and tooltip, click-pin pixel-decided with no timeline jump, unpin restore; the hover tint pre-existed) and `explain-the-geometry-under-the-cursor` (tooltip edge-flip measured against its host rect — and a harness trap found: `showHoverTip` places from the previous `pointermove`, the canvas handler running before the `#app` listener updates `lastHoverPointer`, so cases must move twice per target). `drawing-sheet-settings-and-reusable-templa` was assessed and left open with its note recording the settings-half coverage (see the seam bullet above).
- **Eighth increment: done (2026-12-16).** **Two entries closed, baseline 23 → 21.** `split-view` through one new `test:webview` case: select in pane 0, then drag the Move gizmo's X arrow in pane 3 of a 2×2 layout — the pane gate focuses pane 3 and `syncTransformControlsToFocus` retargets the viewport, the form previews an X-only delta with no op or `viewChanged` posted, and Apply commits it (`gizmoHandle` gained a pane-region scan; Apply is evaluate-clicked because the sticky compose footer sits under a neighbouring section in 2×2). Bug-injected by pinning the viewport sync to pane 0 (the pane-3 drag wrote `[0,0,0]`) and restored. `author-profiles-on-a-named-construction-pl` through one new `test:integration` case with sidecars staged directly on disk — land on the plane, follow a move over a stale persisted cache, freeze on delete, each phase pinned to its analytic bbox — plus the three pre-existing webview picker cases. Two staging facts were found by sidecar dump after red runs: seam-fed `editsChanged` state does not survive editor close in the harness (`closeAllEditors` flushes `ops: []`), so integration staging writes `.edits.json`/`.planes.json` directly; and the frozen-cache phase is unaffected by a resolution injection, correctly (no plane left to resolve). Bug-injected by ignoring `plane.point[0]` in `profilePlacementFromPlane` and restored.
- **Next increment (9):** the panel-seam trio if a seam for the standalone sheet-form panel is worth building (`import-svg`, `layers-sheet-form`, `drawing-sheet-settings-and-reusable-templa` — the last's settings half is already decided). The rest of the 21 are F5 feel, external-blocked (Kratos ×3, the AP242 fixture, live network, GitHub render, a real trackpad, a third-party MCP client), or pure look-and-feel umbrellas — do not force closures from those by rewording. The rule the increments followed stays the one to keep: **rewrite an entry's claim to the part a harness can decide, then close it by a test that decides exactly that part, and leave the residual in the note.**
- **Done when:** the unresolved count keeps falling **by closure** (not by rewording).

#### 1.2 Nastran bulk-deck import {#nastran-bulk-deck-import}

*Area: Formats. Effort: S (needs one external file).*

- **Done so far:** meshio++'s Nastran reader accepts this extension's own Gmsh-written deck, and the geometry is pinned rather than inferred from counts: `examples/Nastran/block-tets.bdf` reads to 60 boundary facets spanning exactly 3×4×5 at volume 60, and hand-authored decks (`box-fixed-field.bdf`, `box-free-field.bdf`, `box-large-field.bdf`, `box-hex.bdf`, `box-wedge.bdf`, `plate-shell.bdf`) all read to their known volumes/areas. `scripts/probe/examples/nastran-deck.ts` pins the reader-level extent and volume; `mcp:smoke` exports each as `.msh` and pins the extent and summed tetrahedron volume from the mesh itself; `npm run compat` has a `load` row per deck. Two real defects in the shared meshio import path were found and fixed this way (the native surface converter dropping quad boundary faces, and shell-only extraction returning free edges).
- **What is left:** the decks follow the Nastran reference's card layout but were **not emitted by a Nastran tool** (none is available to this project). Still unexercised: `CBAR`/`CROD`, higher-order `CHEXA`/`CPENTA`, and anything a real tool writes that a hand-authored deck does not.
- **First useful increment (S):** commit one real tool-emitted deck (a user-contributed or openly licensed one, with its provenance recorded) and add it to the probe, the smoke volume pins and the corpus. If meshio++ reads it with the right extent and volume, this item closes with no product code; if not, the gap is a genuine reader limitation and moves to the probe-gated section, scoped to the card coverage meshio++ actually has.
- **Done when:** a deck emitted by a real Nastran-family tool loads, meshes and matches an independently known volume. Do not infer solver cards or follow `INCLUDE` files.

#### 1.3 Icon contact sheet and validation {#icon-contact-sheet}

*Area: Interface, Platform. Effort: S. From the [ElmerStudio review](#elmerstudio-review)'s fourth pass.*

- **Hypothesis:** a generated contact sheet of the whole icon set — every toolbar icon, op icon and line glyph, rendered at 16 px and at 1 em — catches the failures the id-level checks cannot: a missing name, an icon that renders blank at small size, an unparsable SVG.
- **Evidence today:** `scripts/ui-drift-check.mjs` already extracts and compares the icon id union against the sibling extension, and `ui-drift-check.test.mjs` pins that extraction — but nothing renders the icons. The sets are generated (`src/toolbarIcons.ts`, `src/webview/opIcons.ts` from TikZ via `pdftocairo`) plus the hand-authored `src/uiGlyphs.ts`, so a bad regeneration or a hand-edit can ship an invisible or broken glyph with every id check green.
- **What to build (S):** a script (run in `npm test` or CI) that renders each icon at 16 px into labelled cells (the ElmerStudio `tools/icon_sheet.py` shape), fails on a missing/duplicate name, an unparsable SVG, or a cell with no ink; the sheet itself is a build artifact, inspected when a failure fires — not committed as a golden image.
- **Done when:** the check runs in the normal gate, passes on the current sets, and a deliberately blanked icon turns it red.

### 2. Ready product work {#tier-1-—-ready-product-work}

*Admission: no kernel unknown remains. Either a probe passed and its call shapes are in `AGENTS.md`, or the work only reuses shipped machinery. The estimate is firm.*

#### 2.1 Canonical worked example for the simulation tutorial {#canonical-worked-example-for-the-simulation-tutorial}

*Area: Ecosystem. Effort: S.*

- **Done so far:** [A cantilever beam](/tutorials/cantilever) — a 100 × 10 × 10 box, `FixedEnd` and `LoadFace` Parts, an optional steel density, and an MDPA export with a handoff manifest. `mcp:smoke` pins it on the live kernel: the beam's volume is exactly 10 000 mm³, and every node of each `SubModelPart` sits exactly on its end plane (x = −50 / +50).
- **What is left (S):** the cross-repository check — open the exported `.mdpa` in VSCode-MDPA-Preview and confirm both SubModelParts populate. It needs that extension and is not exercised from this repository.
- **Done when:** that check passes, and KKSS's tutorial links to the page.

#### 2.2 VRML export {#vrml-export}

*Area: Formats. Effort: M. Low value — deliberately unscheduled; listed here because the kernel question is answered.*

- **Probe passed (2026-11-01, `scripts/probe/examples/occt-vrml.ts` and `vrml-readback.ts`; opencascade.js 1.1.1):** `new oc.VrmlAPI_Writer()` then `writer.Write(shape, "/o.wrl", 2)` after `BRepMesh_IncrementalMesh_2(shape, 0.1, false, 0.5, true)` returns `true` and writes `#VRML V2.0 utf8` (the `_1`/`_2` suffixes and the static `VrmlAPI.Write` overloads do not exist). `block.stp`: 8 069 bytes, 6 `IndexedFaceSet`s; three's `VRMLLoader` reads it back as 6 meshes and exactly 12 triangles (the viewer's own count). `bull.stp`: 182 336 bytes in 110 ms, 36 face sets, read back as 36 meshes and 1 756 triangles against 1 854 coordIndex polygons (the loader drops degenerate ones; not yet reconciled with the viewer's tessellation).
- **What ships (M):** the writer is host-side OCCT, so it cannot ride the webview's mesh exporters. It needs a `wrl` B-rep export target through `exportBRep`/`writeShape` (unit scaling by the same `scaleShapeForExport` rule), `exportTargetsFor`, the headless `export_model` path, and an `mcp:smoke` round trip. Low value: VRML is legacy and glTF already covers display exchange, so this stays unscheduled until a consumer appears.
- **Done when:** a B-rep exports to `.wrl` and reads back in the viewer at the exported size; the headless path agrees.

### Probe-gated — establish feasibility before estimating

*Admission: a specific hypothesis with a discriminating experiment. Each probe below is a small, self-contained piece of work with a firm **S** estimate of its own; the phases under "If admitted" are what ships if the probe passes, tagged provisionally. A method that accepts arguments but changes nothing is a failed probe.*

**Probe protocol.** Every probe write-up records:

- **Installed artifact versions.** At the time of writing: `opencascade.js` 1.1.1, `@loumalouomega/gmsh-wasm` 0.4.0 (Gmsh `5.0.0-git-29726e7`, the same commit as 0.3.0; it adds only the `view` namespace) and `@meshioplusplus/wasm` 21.2.0 (adopted 2026-12-17; the MMG probes install `@loumalouomega/mmg-wasm` 0.1.0 first).
- **The fixture path.**
- **The exact call shapes that worked:** overload suffix and argument count. There is no `.d.ts` for OCCT, so signatures are found by enumerating a prototype and trying suffixes, the same way every other OCCT call site here was found.
- **The output facts.**
- **Cleanup behaviour:** `.delete()` in `finally`, and a kernel reset after a deliberate abort.
- **Wall-clock timing** on the largest fixture that fits.

MEMFS paths stay at 10 characters or fewer; the 11+ cliff silently corrupts STEP writes. Every probe runs through the committed harness — `npm run probe -- <entry.ts>`, with the skeleton, protocol and scratch convention in [`scripts/probe/README.md`](https://github.com/loumalouomega/CAD-Preview/blob/master/scripts/probe/README.md).

**Where a result goes.**

- **Pass:** the item's "If admitted" phases move into section 2 with firm estimates, and the probe's call shapes move to `AGENTS.md` as the feature's verified facts.
- **Fail:** the item moves to Non-goals, with the exact calls that failed and what would change our mind. It goes under Kernel-blocked for a dead binding, or Rejected scope for a product judgement.
- **Partial:** the item stays here, narrowed to the surviving hypothesis, with the negative half recorded under Non-goals.

Probes are grouped by area. Each group has its own order table. The order is the recommendation within that group, and the groups can proceed in parallel.

#### 3. Geometry and B-rep probes {#geometry-and-b-rep-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 3.1 | Small-detail edge suppression | screenshot pipeline | Webview-side and independent; the risk is judgement, not bindings |
| 3.2 | B-rep repair by refit | full meshio++ artifact | Re-opens the ShapeFix entry; the decision gate is a real fixture |
| 3.3 | 3D text through OpenSCAD | a font decision | Re-opens the font entry; the SVG route is proven, the font is not chosen |
| 3.4 | OpenSCAD library staging | — | Re-opens part generators as sourced libraries, not kernel primitives |
| 3.5 | Small-feature detection feeding `defeature` | — | The op exists; finding its input is the missing half |
| 3.6 | Contact and interface pair detection | — | Reuses the clash machinery; cross-repo, the sibling consumes the pairs |
| 3.7 | Kernel-blocked facts through meshio++'s OpenCASCADE | a meshio++ release | Re-opens Kernel-blocked entries without waiting for the self-built OCCT |

None of these depends on another's result.

##### 3.1 Optional small-detail edge suppression {#optional-small-detail-edge-suppression}

*Area: Geometry.*

- **Hypothesis (narrowed by probe):** a per-edge `detail` flag, restricted to **straight edges between small faces**, hides post-treatment clutter (fillet-band seams, cosmetic chamfers) on analytic bodies without hiding drilled-hole rims or thin features.
- **Evidence today:** the `smooth` flag is the exact plumbing template: `EdgeLine`/`EncodedEdge.smooth`, `buildEdgeLine`'s `userData`, `Viewer.applyEdgeVisibility` as the single visibility writer, the `#hide-smooth-edges` menu item, and `applyLineFilter`'s seam exclusion. No per-face facts travel to the webview (`FaceMesh` is id plus buffers), but host-side `collectAllEntitySignatures` already computes every face's area in `face-N` order, `faceSurfaceInfo` gives the surface type, and `bboxDiagonal` is the codebase's relative-scale denominator.
- **Probe result (2026-12-14, `scripts/probe/examples/occt-detail-edges.ts`): PARTIAL, narrowed to uncurved edges.** The area-only criterion **fails** the gate: at τ=1e-3 it hides circular hole rims on 4pinplug (13) and as1_pe (4–8 by matching method), and extent-guarding does not fix that (rim faces are small) — at τ=1e-2 it also hides large-extent faces' edges on bull (53/53 of its marked set), gear (72) and as1_pe (68). The extent-guarded + straight-edge-only variant is safe by construction (0 circular, 0 large-extent on all four fixtures) and removes real seam classes where they exist: 4pinplug cylinder|plane straight seams 12/20 (60 %) and as1_pe cylinder|cylinder straight seams 44/58 (76 %) at τ=1e-2, plus 24 plane|plane seams there. But it removes nothing on bull.stp (every face and curve is a spline; guarded hides 0 at every τ) or gear.stp (no small straight seams), so the surviving scope is clutter cleanup for analytic bodies only. The visual leg is discharged by construction: the safe variant cannot hide a circular edge, and on the harness-renderable fixture (bull) it hides nothing at all. The area-only criterion is recorded under Rejected scope.
- **If admitted:** Phase 1 (**S**) — `detail: boolean` beside `smooth` on the wire format (never a filter: `edge-N` enumeration untouched), a `#hide-detail-edges` View item through `applyEdgeVisibility`, opt-in, the threshold a `cadPreview.*` setting defaulting to the probe's τ (straight edges only, extent-guarded); and fix the documented "edge visibility does not survive a model rebuild" limitation for *both* flags in the same change, since a second toggle would double that bug's surface.
- **Out of scope:** any default-on suppression; area alone as the criterion — surface type and extent are part of the test.

##### 3.2 B-rep repair by refit {#brep-repair-by-refit}

*Area: Geometry.*

- **Hypothesis (narrowed by probe):** a dirty STEP that `ShapeFix_*` cannot clear (`daratech.stp`, `piston`) can be replaced by a valid solid through tessellate → heal the triangle surface → fit analytic faces back with meshio++ `fitCad`, which sews and checks with the full artifact's OpenCASCADE — shipped, if at all, as an explicit "rebuild solid from surface" export, never as "repair".
- **Evidence today:**
  - `fit_mesh_to_cad` ships the last step (planes, cylinders, cones, spheres, tori, freeform B-splines; `faceDeviation` measures the result against the skin), and `repair_mesh` (fTetWild) plus MMG ship the healing step.
  - The ShapeFix probe failed on exactly these fixtures, with its findings recorded (see Kernel-blocked), so the gate has a ready-made baseline.
- **Probe result (2026-12-12, `scripts/probe/examples/brep-refit-repair.ts`; meshio++ 21.0.1): PARTIAL, stays here narrowed.** Route correction: `repairMesh` takes mesh bytes, so a B-rep goes through `brepSkinStlBytes` (host OCCT, fine preset) before healing — no new binding. `daratech.stp`: baseline invalid with the recorded 7 issues (faces 13/54/58/70/71 `UnorientableShape`, volume 340 324.78) → healed skin (fTetWild, 20 s, 5 274 nodes / 18 109 elements) → `fitCad` (113 s) → rebuilt STEP valid with 0 issues and volume 340 297.43 (ratio 0.99905, inside 0.5 %) — but 2 912 faces, of which 2 824 are faceted triangles and 26 freeform B-splines, against 175 analytic source faces (`maxDeviation` 2.06, RMS 0.17): fTetWild re-triangulates without regard to the original face boundaries, so segmentation finds only 95 patches (27 demoted, 12 unfitted) and analyticity is destroyed. The repair step is load-bearing: fitting the raw skin refuses in 205 ms with upstream's own `facet 466 is degenerate (zero area)`. `piston.stp` (baseline valid but 48 open edges, zero solids — an open shell, not a solid): the healed skin is non-manifold (27 edges), so `fitCad` refuses it with upstream's own open-edge error. So the surviving scope is the gate's partial: an explicit "rebuild solid from surface" export, never "repair" — and it is NOT admitted to section 2: a 97 %-faceted STEP has no analytic consumer (the repaired STL already meshes directly), so shipping it is the maintainer's call against a real workflow, not this probe's.
- **If admitted (S–M):** a Mesh Health / B-rep Health action "Rebuild valid solid…", which writes a **new** STEP and reports the deviation; the source is never overwritten (the No-silent-CAD-source-writes invariant).
- **Out of scope:** preserving the source's face ids, names or colours.

##### 3.3 3D text through OpenSCAD {#text-through-openscad}

*Area: Geometry.*

- **Probe result (2026-11-01, `scripts/probe/examples/scad-text.ts`; `@loumalouomega/openscad-wasm`):** the package ships **no font** (its notices say so). Without a mounted font `text()` makes the render exit with status 1. With one mounted (`render(scad, {fonts: {"X.ttf": bytes}})`; an OFL face was used from disk and not bundled), `text("KKSS A", size=10)` evaluates in about 200 ms. **The `.csg` route cannot carry it:** `format: "csg"` writes the unevaluated `text(...)` node, which the `.csg` importer has no outline for. **The SVG route can:** `format: "svg"` on the 2D `text()` returns one `<path>` of 7 closed subpaths (6 contours reported for "KKSS A", counter of the A included), which is exactly what `svgImport.ts` and the multi-loop `addSurfaceFromLines` path already turn into holed faces.
- **Partial pass; stays here, narrowed:** text with counters is reachable as SVG outlines, so the whole feature is "render `text()` to SVG with a mounted font, then `import_svg`". What is not decided is the font: shipping one needs a choice (an OFL face is GPL-compatible as separate data, with its licence text beside the other notices) and a size budget in the VSIX. Until that choice is made, the SVG-outline import remains the supported route for text.
- **If admitted (S–M):** an `add_text` tool/macro that renders the SVG through the worker with the chosen bundled font and imports it, plus the font's licence notice. No kernel op, no system-font discovery.
- **Out of scope:** system-font discovery and text on curved paths.

##### 3.4 OpenSCAD library staging {#openscad-library-staging}

*Area: Geometry, Ecosystem.*

- **Hypothesis:** parametric part generators (gears, threads, springs) can be *sourced* rather than authored by staging a user-chosen OpenSCAD library such as BOSL2 into the WASM's MEMFS, if the 20-file / 1 MB staging caps are lifted for a declared library folder.
- **Evidence today:** the Rejected-scope entry on part generators rejects them as kernel geometry and keeps macros; the OpenSCAD WASM ships, and `AGENTS.md` records that its staging caps decline large libraries, after which the binary fallback is used — so the capability exists today only for users with `openscad` installed.
- **Probe (S):**
  1. With `cadPreview.openscadLibraryPaths` pointing at a BOSL2 checkout, measure what `use <BOSL2/std.scad>` + one gear call stages (file count, bytes) and the WASM evaluation time.
  2. Try a lazy loader (stage on `use`/`include` resolution) against a raised cap.
- **Decision gate:** *pass* — a BOSL2 gear evaluates through WASM within the kernel watchdog with a bounded staging cost. *Fail* — recorded; the binary stays the route for large libraries.
- **If admitted (S):** a cap that applies per declared library folder, reported in diagnostics; the Rejected-scope entry gains the pointer.
- **Out of scope:** bundling any library in the VSIX.

##### 3.5 Small-feature detection feeding `defeature` {#small-feature-detection}

*Area: Geometry, Meshing.*

- **Hypothesis (narrowed by probe):** the faces that force a mesh far finer than the user asked for (small holes, narrow fillets and chamfers, slivers, short edges) can be found from facts the kernel already reports and ranked by how much they would cost in elements — shipped as a **report that lists and prices candidates**, with no removal claims. The `defeature` op itself is unchanged and takes listed faces.
- **Evidence today:**
  - `defeature` removes a list of faces the user picks one by one.
  - `recognize_primitives` classifies cylindrical, conical and toroidal faces with radii; `generate_hole_table` finds holes; `estimate_mesh_budget` prices a size.
  - `BOPAlgo_RemoveFeatures` is red in this build, so the removal itself stays with `defeature`'s current route.
- **Probe result (2026-12-14, `scripts/probe/examples/occt-small-features.ts`): PARTIAL, stays here narrowed to a report.** At sizeMax = diag/20: bull proposes 0 holes / 0 fillets and 3 small faces (all 3 defeature cleanly — applied, valid, face count drops 36→35/34); daratech proposes 13 hole rows (60 faces, Ø4–12 mm vs size 19.8), 83 small faces and 276 short edges. Per-face trials: daratech 10/12 hole faces removed by face count, 2 applied-but-unchanged (silent no-ops: builder reports applied with the face count identical); "cleanly" is unjudgeable on daratech because its baseline is already invalid (`IsValid_2` false before and after). Mesh saving where measurable is negligible (bull nodes 887→884, +0.3 %); daratech is unmeshable before (Gmsh PLC error) and empty after batch defeature — no element-saving claim survives. Detection is reliable; removal mostly works but cleanliness and saving are unproven, so the surviving scope is the gate's partial: a report that lists and prices candidates (hole rows already priced by `generate_hole_table`) with no removal claims. Auto-removal stays out until a fixture shows a real saving.
- **If admitted (S–M):** the panel, a `find_small_features` tool returning the ranked list, and an option on `generate_prep_report`.
- **Out of scope:** automatic removal without review.

##### 3.6 Contact and interface pair detection {#contact-and-interface-pair-detection}

*Area: Geometry, Ecosystem. Cross-repository: VSCode-MDPA-Preview's structural contact authoring consumes the pairs.*

- **Hypothesis (narrowed by probe):** the face pairs of an assembly that touch, or lie within a tolerance of each other, can be listed from the clearance machinery already shipped and **classified** — coincident-area / line / point-graze / near, with counts — and exported as paired Parts. The deliverable is the classification, not a bare pair list.
- **Evidence today:**
  - `check_interference_all` screens body pairs and computes clearance with a budget for large assemblies.
  - The `conformal` mesh option fragments touching bodies so they share nodes, which is right for bonded parts and wrong for parts that may separate.
  - Nothing reports *which faces* face each other, so a contact definition is assembled by picking.
- **Probe result (2026-12-14, `scripts/probe/examples/occt-interfaces.ts`): PARTIAL, stays here narrowed to classified facts.** On `as1_pe.stp` (12 solids, 112 faces): 20 body pairs within tolerance, 274 candidate face pairs, 274 exact distances in 1.7 s — and every sub-tolerance pair sits at distance exactly 0 (the near class is empty at 0.5 mm; this assembly is exactly coincident). Anti-parallel-normal filtering keeps 74 pairs, of which 32 are vertex grazes (closest point a vertex of both faces) — a 43 % spurious rate on the raw filtered list, while the remaining 42 are edge/line contacts (gear-flank line contacts and two plane-plane edge touches) a person would accept. So detection works and is fast, but the deliverable is the classification (coincident-area / line / point-graze / near with counts), not a bare pair list; the ≤1/10-spurious gate is met only after graze filtering, which is exactly the narrowed scope.
- **If admitted (S–M):** an **Interfaces** table in the Clash panel (pair, gap, area, suggested kind), "create Parts" for a pair with the contact roles set, a `find_interfaces` tool, and a per-pair choice between a shared conformal face and separate matching faces at mesh time.
- **Out of scope:** contact formulation, friction and search settings (the case builder's).

##### 3.7 Kernel-blocked facts through meshio++'s OpenCASCADE {#facts-through-meshio-occ}

*Area: Geometry, Platform. Re-opens Kernel-blocked entries by a route that does not wait for the [self-built OCCT WASM](#self-built-occt-wasm).*

- **Hypothesis:** meshio++'s full artifact statically links a current OpenCASCADE for its STEP and IGES reads and for `fitCad`. A handful of narrow, purpose-built functions in that binding (not a general OCCT API) could return facts and shapes that `opencascade.js` 1.1.1 cannot: face self-intersection, shape healing, IGES and STEP names and colours, hidden-line edges.
- **Evidence today:**
  - Each of those is a Kernel-blocked entry whose probe failed on an unbound type or a red class, not on OCCT itself.
  - This extension already calls meshio++'s OpenCASCADE-backed functions (`fit_mesh_to_cad`, `mesh_cad_surface`, `project_to_cad`) and stages the full artifact.
  - meshio++ is maintained alongside this project, so a request for a specific function is practical.
- **Probe (S, mostly upstream):**
  1. Rank the blocked facts by user value: names and colours on IGES and STEP import first, then self-intersection for `check_brep_health`, then healing for dirty STEP that fails to mesh.
  2. Ask meshio++ for one function for the first (file bytes in, a tree of names, colours and layer names out) and measure it on the fixtures whose names are lost today.
  3. Check the cost: the full artifact is large and loaded lazily; a names-only read must not load it for every open.
- **Decision gate:** *pass* — names and colours arrive for IGES and for STEP entities where the current reader loses them; ships as a second pass that upgrades the tree, the way the deferred assembly tree does. *Fail* — recorded; the entry keeps pointing at the self-built kernel.
- **If admitted (S–M per fact):** the upgrade pass, then the self-intersection fact, then a heal-and-reimport route offered when meshing fails.
- **Out of scope:** exposing OpenCASCADE generally through meshio++, and moving modelling operations to it (two kernels editing one shape is the failure to avoid).

#### 4. Meshing probes {#meshing-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 4.1 | Physics-calibrated size presets | mesh problemtype handoff | Decides whether a physics-derived size is worth a preset; cross-repo |
| 4.2 | Size field from a previous solution | mesh adapt recipe | Closes the adapt loop on the geometry side; cross-repo |
| 4.3 | Triangles for display-only formats | meshio++ readers | Five formats can be viewed and nothing else |

##### 4.1 Physics-calibrated size presets {#physics-calibrated-size-presets}

*Area: Meshing, Ecosystem.*

- **Hypothesis:** a small set of named size presets derived from the physics the mesh is for — a wavelength rule (h ≤ λ/5 at the highest frequency), a wall rule (first size and growth for a target y⁺), and a model-relative ladder (extremely fine … extremely coarse) — gives better first meshes than one `size`, and can be handed in from the case rather than typed.
- **Evidence today:**
  - ElmerStudio's physics-controlled mesh (`core/meshing.py: SIZE_PRESETS`, nine levels as fractions of the largest side; flow halves sizes; acoustics uses c_min/(5·f_max)) and its maximum growth rate (`grow_from`, h(d) = h + (g−1)·d) are the model.
  - ElmerStudio also reproduces two of COMSOL's named controls, a *curvature factor* (element size as a fraction of the local radius) and a *resolution of narrow regions* (a minimum number of elements across a thin gap). Here `Mesh.MeshSizeFromCurvature` is forced to 0 on every run (`loadGeometryAndApplyOptions`) and nothing counts elements across a gap, although the passage facts already measure gap widths. Both belong in the ladder as named, optional controls.
  - Here, `estimate_mesh_budget`, `Part.meshGrading` (a distance band), `meshcadGrading` (meshcad engine only) and saved mesh presets exist; nothing derives a size from physics.
  - VSCode-MDPA-Preview already estimates time steps from the mesh and the case; the reverse direction (a size from the case) belongs to its problemtypes, and its roadmap tracks that half.
- **Probe result (2026-12-15, `scripts/probe/examples/gmsh-growth412.ts`): step 2 PASS, steps 1/3 blocked on the embedder contract.** The growth field `h(d) = h0 + (g-1)d` (Distance over all walls + MathEval, capped) tracks requests on `bull.stp`: near/mid bands within ~15% (near 4.03 vs ~3.5 requested at h0=3.04, g=1.3; far 6.8), minSICN improves (0.027 → 0.080), element count 1703 → 21189 at h0=sizeMax/4. Step 1 (ladder vs the MDPA tutorials' hand-picked sizes) needs the sibling repo's tutorial definitions extracted; step 3's `recommendedSize` field shape is the KKSS/MDPA embedder's to define (the reverse direction lives in its problemtypes) — neither is decidable from this repo alone.
- **Shipped 2026-12-15 (partial):** `MeshOptions.growthRate` (+ FE Mesh panel **Growth rate** field): dimensionless, gmsh engine, dimension 3, B-rep only; `h0 = sizeMin` when set else `sizeMax/4`, capped at the effective sizeMax; other engines refuse it by name, mesh sources and 2-D generates warn-ignore. Verified in `mcp:smoke` (uniform 1689 vs growth 33237 elements at sizeMax 12/sizeMin 3; bug-injected rate=1 → identical counts, caught).
- **What is left:**
  1. Compare the ladder's "normal" level against the MDPA tutorials' hand-picked sizes (element count, minimum quality) — needs the sibling definitions extracted.
  2. Define the handoff field (`recommendedSize`, `rule`, `source`) in the handoff manifest's v1 tolerance rules and check it round-trips — the field shape is the embedder's to define.
  3. The curvature-factor and narrow-region controls as named, optional ladder entries, and graded (non-uniform) `meshStructured` divisions.
- **Decision gate:** *pass* — the ladder matches or beats the hand-picked sizes. *Fail* — recorded; presets stay user-saved.
- **If admitted (M):** a "Size from physics…" preset source in the FE Mesh panel reading a `recommendedSize` the embedder (KKSS) hands in, the ladder as starter presets, and graded (non-uniform) `meshStructured` divisions.
- **Out of scope:** any automatic re-meshing loop; adaptation stays explicit (Adapt to field).

##### 4.2 Size field from a previous solution {#size-field-from-solution}

*Area: Meshing, Ecosystem. Cross-repository: VSCode-MDPA-Preview's adaptive remeshing recipe writes the size map; KKSS's adaptive-refinement study drives the loop.*

- **Hypothesis:** a target-size map computed from a solved result (an error indicator or a Hessian metric) can drive a fresh mesh of the *geometry*, not only an adaptation of the old mesh, so curved boundaries stay on the CAD surface through every refinement cycle.
- **Evidence today:**
  - `sizeField` takes sampled points with sizes and the PostView field is already composed into the size computation.
  - MMG **Adapt to field** adapts an existing mesh, whose boundary is the previous mesh's facets.
  - The [physics-calibrated size presets](#physics-calibrated-size-presets) item brings sizes from the case; this brings them from its result.
- **Probe result (2026-12-15, `scripts/probe/examples/gmsh-sizefield415.ts` + `gmsh-sizefield-bisect.ts` + `gmsh-sizefield-ss.ts`): PARTIAL, with a defect found.** The former `SP` list view does not steer at all (grid samples → uniform mesh, identical node counts with/without). `SS` scalar-on-tetrahedron list data built from a coarse mesh of the geometry DOES steer surface-adjacent sizing (far region within 25% of request; near/fine region under-refines ~3x — the field is a soft guide). A purely interior sphere does not refine: Gmsh evaluates the PostView field at surface meshing points, so interior-only features never reach the volume sizes. The roadmap's ±25%-both-regions gate therefore fails as written for absolute sizes.
- **Shipped 2026-12-15 (narrowed):** `addPostViewField` now builds `SS`/`ST` from a coarse capture (nearest-sample sizes), replacing `SP`; `generate_mesh`/`export_mesh` accept `sizeFieldFile {path, field?}` (a mesh file's points + one scalar point_data array read via meshio++, clamped to sizeMin/sizeMax, reported with the file's sha256), and the handoff manifest records `{samples, hash}` of the effective sample list. Absolute-size accuracy and interior-only features stay unclaimed.
- **What is left (S):** the FE Mesh panel file pick (`sizeFieldFile` round-trips in `.mesh.json` only via the sidecar today; there is no panel sizeField UI). The accuracy limits above are recorded facts, not a remainder — `sizeField` is a soft guide and is described as one.
- **Done when:** the panel can pick a size-map file and the manifest hash still identifies the effective samples.
- **Out of scope:** anisotropic maps (the tensor metric was probed for remeshing and not found worth shipping).

##### 4.3 Triangles for display-only formats {#triangles-for-display-only-formats}

*Area: Formats, Parity.*

- **Hypothesis:** the formats that open through three.js loaders only can also be reduced to triangles on the host, either by a meshio++ reader where one exists or by serialising the already-loaded scene from the webview, so measurement, mesh health, meshing and drawings stop refusing them.
- **Evidence today:** `DISPLAY_ONLY_MESH_FORMATS` exists precisely to refuse those operations by name. The viewer already serialises an edited STL back to the host for other mesh sources.
- **Probe result (2026-12-15, `scripts/probe/examples/meshio-display-formats.ts`): PARTIAL.** meshio++ 21.0 reads **3MF** (12 tris, dims 10 for the mm fixture; the inch fixture reads raw 1 with `field_data["meshio:length_unit"]` = 0.0254 m). The other five have **no reader** (`unknown or unsupported format 'dae'/'amf'/'usda'/'wrl'/'fbx'`), so the webview-serialisation fallback remains the only route for them — and it cannot serve headless tools (no webview exists there), so it stays unbuilt without a consumer.
- **Shipped 2026-12-15 (3MF scope):** `convertToStlBoundary`/`convertToStlBoundaryWithRegions` scale a 3MF read by its declared unit to mm; headless meshing, `compare_models` and boundary `get_mass_properties`/`measure` read it marked `surfaceDerived` (inch cube volume = 25.4³ within Float32 noise). Mesh Health, Promote, Repair, drawings, printability and headless edit baking still refuse 3MF by name, and the panel Compare Models still refuses it (like every meshio-only source). The remaining five stay display-only.
- **What is left:** a consumer for one of the five reader-less formats (Collada, AMF, USD, VRML, FBX) that justifies the webview-serialisation route for the panel tools, knowing headless tools still cannot read them; or a meshio++ reader landing upstream, at which point that format leaves the display-only list the way 3MF did.
- **Done when:** a format's host result matches its displayed triangle count and bounding box — per format.
- **Out of scope:** materials, textures and animation.

#### 5. Platform probes {#platform-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 5.1 | Multilingual user interface | CI with VS Code download | Partial; step 2 is the remaining gate |
| 5.2 | Inline 3D preview as an MCP App resource | two MCP-App hosts | Host support is the unknown |
| 5.3 | Part rename and delete events for embedders | KKSS's check | This repo's half shipped; the carry-over check is the sibling's |
| 5.4 | On-canvas parameter handles | — | Per-op anchors are the remaining design |
| 5.5 | One design layer shared with VSCode-MDPA-Preview and KKSS | sibling PRs | Three copies of the tokens exist; adoption is cross-repo |
| 5.6 | Large-assembly rendering | an integrated GPU | The fps gate cannot be measured under software rendering |
| 5.7 | Presentation captures | — | Explode/configuration recordings remain from the shipped turntable slice |

##### 5.1 Multilingual user interface {#multilingual-user-interface}

*Area: Platform.*

- **Hypothesis:** the interface can be translated, and numbers localised, without changing any machine-readable contract. Those contracts are the sidecar JSON, the expression grammar, the MCP outputs and the format writers. VS Code's own mechanisms can carry the host half: `package.nls.<locale>.json` for manifest strings and `vscode.l10n` bundles for runtime strings.
- **Evidence today:**
  - User-facing text was English literal throughout: about 165 status and notification call sites in `src/` (tests excluded), plus the static markup in `src/viewerDom.ts` and the panel classes.
  - Numbers are where the difficulty lies. `src/paramExpr.ts` treats `,` as the separator between function arguments (`paramExpr.ts:154`), so a decimal comma cannot be admitted naively inside an expression. The locale has already bitten once: the Part-size fields moved from `type="number"` to `type="text"`, because a number input renders through the OS locale.
  - Five files pin `en-US` explicitly (`tessellationExport.ts`, `provider.ts`, `dockStats.ts`, `entityExplain.ts` and `meshingPanel.ts`). A locale switch has to decide, file by file, whether each pin is a contract or a formatting choice.
- **Probe progress:**
  - **Step 1, grammar: done.** `src/localeNumber.ts` (`normalizeDecimalComma`) admits a decimal comma only where the whole field text is one number (`1,5` → `1.5`, a comma is never a thousands separator, so `1,234` → `1.234`), leaves `max(1,5)` untouched and rejects a bare comma inside an expression (`1,5+2`) with a message naming the rule. Unit-tested and bug-injected, and wired into the edit-op numeric fields (`parseNumeric`) with a `test:webview` case.
  - **Step 3, catalogue cost: measured (2026-10-23).** A throwaway Spanish-sized table of the 250 static `viewerDom.ts` text nodes and titles plus the 23 literal `show*Message` strings grew the bundles by +0.83 % (viewer) and +902 B (extension) per locale — far under the 10 % ceiling proposal; expect roughly 3–5 % for a complete catalogue including panel-class strings. Not committed; `test:webview` with a forced locale needs Phase 1's lookup and was not run.
  - **Step 2, `--locale=es`: attempted 2026-12-15, blocked on the language pack.** The launcher honours `CAD_PREVIEW_TEST_LOCALE` (argv.json + `workbench.displayLanguage` + `--locale`), and a pilot is shipped: one manifest title externalised (`package.nls.json`/`package.nls.es.json`), one notification through `vscode.l10n.t` with `l10n/bundle.l10n{,.es}.json`. In the sandbox the test VS Code still launches in `en` (`vscode.l10n.locale` undefined, `env.language=en`) — the es language pack is not present and cannot be downloaded there. The es assertion runs only when the env var is set; CI/local with the pack installed can complete it.
  - **Step 4, contract boundary: done.** Op kinds and panel ids are ASCII identifiers and the stored op JSON keeps its `op` kind, never `describeOp`'s display text (pinned in `opCatalog.test.ts`). The `en-US` pins: `tessellationExport.ts` (agent-read error text, contract, keep), `threeMf.ts` `xml:lang` (format contract, keep), `provider.ts`, `dockStats.ts`, `entityExplain.ts`, `meshingPanel.ts` (formatting choices, decided in Phase 2).
- **Decision gate:**
  - **Pass:** one unambiguous number-input rule (done), platform localisation resolves (step 2, pending), and growth stays inside the ceiling (measured, inside).
  - **Partial:** no safe input rule → localise display only, keep `.`-decimal input with a visible hint, and record that as the decision. Localised display alone is still a product.
  - **Fail:** platform localisation does not resolve under `--locale` → webview catalogue only, manifest strings stay English, recorded here.
- **What is left:** step 2 — one CI/local run with the es language pack installed, asserting the manifest title and the host notification resolve to Spanish. That single run decides the gate; Phases 1–3 below are admitted or reshaped by its result.
- **If admitted (L, provisional; each phase is verified on its own):**
  - **Phase 1 (M):** externalise every string into one English-source catalogue. A structural gate in `npm test` fails on a key used in source but missing from the catalogue, in the style of the documentation coverage gate. The English build must not change: `test:webview` stays green, and regenerated screenshots show no unintended text change.
  - **Phase 2 (S–M):** locale-aware number and unit display through `Intl.NumberFormat`, using the rule the probe chose. Plurals go through `Intl.PluralRules`, never string concatenation. Each of the five pinned `en-US` files is decided explicitly.
  - **Phase 3 (M):** manifest strings through `package.nls.<locale>.json`, host notifications through `vscode.l10n`, and the first translated locale. Which language comes first is the maintainer's decision. The phase includes a translator workflow and an English fallback for missing keys.
  - **Phase 4 (L, a separate decision):** documentation localisation through VitePress locales. Not part of Phases 1–3.
- **Out of scope:**
  - MCP tool descriptions, error text and output keys stay English. An agent consumes the contract, and translating the contract would mean a second surface to test.
  - Right-to-left layout.
  - Machine translation of shipped strings without a reviewer.
  - Locale-dependent sidecar or export formats. Every file this extension writes keeps `.` decimals.
- **Done when:** a second locale passes `test:webview` and `test:integration` with its own catalogue; the gate reports zero missing keys for that locale; English screenshots are unchanged apart from intentional text edits; and each of the five pinned `en-US` files has a recorded decision.

##### 5.2 Inline 3D preview as an MCP App resource {#mcp-app-inline-preview}

*Area: Platform, Ecosystem.*

- **Hypothesis:** an MCP App resource — a `ui://cad-preview/…` resource of type `text/html` carrying a quantised mesh and a minimal viewer — renders an interactive 3D preview inline in hosts that support MCP Apps (Claude Desktop, VS Code), instead of the four static PNGs `render_snapshot` returns today.
- **Evidence today:**
  - Both projects in the [agent-CAD comparison](#agent-cad-comparison) ship one. ReOpenSCAD's `ui://reopenscad/workspace/{id}` page embeds the mesh inline in a compact quantised form, because the page cannot fetch; text-to-cad's `cad_show` mounts a viewer card and its `cad_view`/`cad_screenshot` take the returned view token.
  - Here, an agent sees geometry only as PNGs (`render_snapshot`, which also needs Playwright and Chromium and reports `supported: false` without them) or as numbers.
  - Unknowns: whether the pinned `@modelcontextprotocol/sdk` can declare the resource and the tool-result link; which hosts actually render it; and how large a page `bull.stp` produces.
- **Probe result (2026-12-15, `scripts/probe/examples/mcp-app53.ts`): steps 1/3 PASS, step 2 (host rendering) NOT RUN.** SDK 1.32.2 declares and serves a `ui://cad-preview/preview/{id}` `text/html` resource in-process (read back via Client; tool-result `_meta.ui/resourceUri` link round-trips). Quantised page sizes are far under the 2 MB ceiling proposal: bull.stp ~11 KB (442 tris), turbine.stp ~135 KB (6989 tris), quantisation step ~0.002–0.004 mm. No MCP-Apps-capable host is available in this environment (no Claude Desktop; the test VS Code's app rendering is itself unverified), so the gate's "at least one host renders it" cannot be confirmed here — admission waits for one host check, after which the shipped slice is small (resource + link from a `show_preview`-style tool, PNGs unchanged). Stdout purity remains covered by `mcp:smoke` for the shipped server.
- **What is left:** open the resource in one MCP-Apps host (Claude Desktop or VS Code with app rendering) and record which renders it, under what CSP, and at what page size for `bull.stp`/`turbine.stp` against the 2 MB ceiling.
- **Decision gate:**
  - **Pass:** at least one host renders it within the ceiling → admitted.
  - **Fail:** no host renders it, or the SDK cannot declare it → recorded; PNGs remain the answer.
- **If admitted (M):** a `preview` resource offered beside `render_snapshot` (not replacing it — the PNGs are what an agent can *look at*), with a size cap that falls back to the images.
- **Out of scope:** reporting the user's camera or selection back to the agent through the page (the shipped Copy reference is the cheap version).

##### 5.3 Part rename and delete events for embedders {#part-rename-and-delete-events}

*Area: Platform, Ecosystem.*

- **Hypothesis:** an embedder can keep downstream references to Parts (a solver case's boundary conditions, saved monitors, sweep parameters) coherent if the host announces Part renames, deletions and membership changes as explicit events with stable Part ids, rather than leaving the embedder to diff exports.
- **Evidence today:**
  - KKSS keys a mesh case's boundary-condition assignments by SubModelPart path, i.e. by the Part *name* exported here; renaming a Part or deleting one silently orphans those assignments on the next export.
  - ElmerStudio's dependency graph (`core/deps.py`: "Used By" links, a warning before deleting a node in use, lost entities flagged) shows the user-facing half; KKSS's roadmap owns that report.
  - The handoff manifest already carries Part names and the source revision, so the receiving side can detect a change, but not distinguish a rename from a delete plus an add.
- **Shipped 2026-12-15 (this repo's steps 1–2):** Parts carry a stable `id` (`Part.id`, minted at creation by `set_part`/the panel, preserved by parse/rebind/clone, absent on legacy sidecars until next written). `set_part` gains `newName` (rename preserving id + membership) and every mutation returns `partEvents` — `{renamed, deleted, added, membershipChanged}` from the pure `diffParts` (id-matched, name fallback for legacy parts, where a rename still reads as delete+add). `get_state` parts and handoff-manifest parts carry the id, so successive manifests diff renames by id. Verified in `mcp:smoke` (create → rename → membership → delete all report by id, id stable across rename) and unit tests (bug-injected id matching → rename reads as delete+add, caught).
- **What is left (KKSS's half):** step 3 — KKSS's carry-over report checked against these ids: a rename keeps every assignment, a delete reports each orphan by name. Nothing is owed on this side unless that check finds a gap in the ids/events.
- **Done when:** KKSS confirms rename/delete are distinguishable end to end against the shipped ids.
- **Out of scope:** any knowledge of the embedder's case format here.

##### 5.4 On-canvas parameter handles {#on-canvas-parameter-handles}

*Area: Interface.*

- **Hypothesis:** a drag handle on the model edits *an existing op field or variable* (an extrude's length, a fillet's radius, a shell's thickness, a hole's depth, a pattern's spacing), with a value box beside it. It can stay responsive without becoming a sketcher.
- **Evidence today:**
  - The transform gizmo is the precedent. It is a live preview on a geometry-free proxy, it stays in sync with the form fields, and only Apply commits.
  - The op preview is a speculative replay with its own `::oppreview` cache key, debounced about 250 ms.
  - SolidCraft ships handles with automatic join or cut for extrude, fillet, shell, hole depth, move, pattern spacing and revolve.
- **Probe result (2026-12-15, `scripts/probe/examples/kernel-oppreview55.ts`): the kernel-replay route is borderline.** Preview round trips (`loadBRepCachedForDocument` with the preview key): warm medians 97–111 ms regardless of the edited op's position (first call per key ~350–400 ms) — the 100 ms budget is met only marginally and position-independently (tessellation + transfer dominate, not replay length). With the existing coalescing scheduler that is a ~10 Hz following handle: usable, not "follows the mouse".
- **Handles shipped for the extrude length (2026-12-15) via the gizmo route, superseding the kernel-preview assumption above.** The drag never replays: like the transform gizmo, the knob is a proxy preview (shaft + knob at the selected profile centre + `dir`×length, scene-resident, outside the pickable model), the pointer ray's closest-point parameter on the axis (`src/webview/handleDrag.ts`) writes the form's `length` field per step, grid snap rounds the shared value once, a value box tracks the knob during the drag, and Apply commits through the existing form path. Measured in the real viewer (`scripts/probe/examples/handle55.mjs`, CDP mouse on the bull fixture): a continuous drag produced 26 field updates tracking the mouse (max gap 21 ms at CDP cadence, 4 ms poll — the handler is synchronous O(1) math), the value box showed/hid with the drag, and Apply posted `extrude` with exactly the final field value; picking exactness is pinned by unit tests (axis parameter exact to 1e-9, parallel-ray refusal) and the knob only grabs within its radius (discovery drags elsewhere orbited).
- **What is left:** handles for the remaining length-along-axis fields — fillet radius, hole depth, shell thickness, pattern spacing. Their anchors/axes are per-op design, not one shared line, so each is its own small decision against the shipped extrude contract (proxy preview, field write per step, Apply commits, Escape cancels, a variable-bound field edits the variable with a confirmation, snap to the grid step).
- **Show what a drag will change.** Borrow the [FElupe Studio model browser’s](https://github.com/adtzlr/felupe-studio/blob/main/docs/guide.md) right-aligned detail for the active operation. For a hole driven by a depth variable, show the variable name in the row and the proposed depth with units beside the handle. Before confirming a shared variable change, list the other operations that reference it. Let the user focus a row to inspect the full binding without changing the pending value. Keep the same information available from the keyboard through the form.
- **Check a shared edit:** bind two hole depths to one variable. Drag one handle and cancel. Both depths and the sidecar must remain unchanged. Repeat and confirm, then verify both depths after replay and restore both with one undo. This uses the existing variable edit path.
- **Done when:** each remaining field either has a handle on the shipped contract or a recorded reason it stays form-only.
- **Out of scope:** handles that create geometry, which would be sketching (see [Rejected scope](#rejected-scope)), and handles on ops below the save point.

##### 5.5 One design layer shared with VSCode-MDPA-Preview and KKSS {#shared-design-layer}

*Area: Interface, Platform, Ecosystem. Cross-repository: the sibling's roadmap carries the same item; KKSS consumes the result in `kkss-ui.css`.*

- **Hypothesis:** the metric tokens (`--ui-*`), the control recipes that exist in all three products under different class names, the line-glyph set (`uiGlyphs.ts`) and the style rules can live in one source that each product consumes, so a change is made once and a local divergence fails a test.
- **Evidence today:**
  - `media/viewer.css` defines the tokens; the sibling has `webview/design-system.css` and a design document whose hoisting proposal was never executed; KKSS re-exports this repository's `uiGlyphs.ts` and keeps its own token copy.
  - `scripts/ui-drift-check.mjs` already fetches and compares, informationally.
  - Three icon systems exist here (two TikZ-generated sets and the hand-drawn glyphs) and the two-tone treatment covers seventeen op icons.
- **Probe result (2026-12-15): mechanism (a) generated copies chosen; adoption is cross-repo.** Trialled on the tokens alone: generating this repo's 29 `--ui-*` tokens into sibling/KKSS-shaped files diffs as — sibling (`VSCode-MDPA-Preview/webview/design-system.css`): 27/29 identical values, 0 changed, 2 CAD-only additions (`--ui-cmdbar-h`, `--ui-icon-accent`, already allow-listed in `ui-drift-check.mjs`); KKSS (`kkss-ui.css`): 26/27 identical, 3 only-here, 1 only-there, 1 changed (`--ui-elev-3`). The token sets have already converged by copying, so (a) costs one small generator per consumer repo plus the existing drift check as the gate; (b) a versioned package adds submodule/version overhead three repos must bump for ~29 values. **Decision: (a).**
- **What is left:** landing the generator in each repo (one PR each) — outside this repo's session; then recipes (button, icon button, field, segmented picker, section header, badge, toast, spinner) and glyphs follow the same route when admitted; the remaining one-tone op and toolbar icons redrawn two-tone so the sets match; the glossary differences settled with the sibling (`Cut Plane` and `Clip`, `REAR` and `BACK`) and applied in both.
- **First visual comparison:** use the [FElupe Studio tree and viewport toolbar](https://github.com/adtzlr/felupe-studio/blob/main/docs/images/engine-mount.png) as a reference. In the cantilever example, align Part names on the left and muted entity counts on the right. Give the active row a tinted surface and a visible focus outline. Group view tools on a compact strip with a fine border and keep the accent for the active tool. Compare light, dark and high-contrast captures with the mesh viewer. At narrow widths truncate secondary detail first and expose the full text on focus and hover. Verify that FixedEnd and LoadFace remain distinguishable without colour.
- **Done when:** a token change lands in all three products with one pull request each and no manual copying, and the drift gate fails on a local divergence.
- **Out of scope:** the scene palette (`--cad-*`), which is this viewer's own, and any change to what a control does.

##### 5.6 Large-assembly rendering {#large-assembly-rendering}

*Area: Platform.*

- **Hypothesis:** an assembly with thousands of bodies, many of them repeated instances, can stay interactive by drawing repeated components as instances, drawing small and distant bodies at reduced detail while the camera moves, and uploading geometry progressively.
- **Evidence today:**
  - `doc/getting-started.md` states that large assemblies are slow and nothing is streamed, with the measured ceiling recorded there.
  - The XCAF structure is read, so which bodies are instances of one prototype is known, but each is tessellated and uploaded separately.
- **Probe results (2026-12-15): baseline and prototype measured; the fps gate is unmeasurable here.**
  - Baseline (`scripts/assembly-probe/run.mjs`): 5,000 synthetic box solids through the real geometry path — load-to-first-frame 537 ms; orbiting at 18 fps under headless SwiftShader; structural draw calls ~10,000 (fill + wireframe per solid, before edges/points).
  - Instancing prototype (`scripts/assembly-probe/instancing.mjs` + `instancing-page.html`): same 5,000 boxes, one page, SwiftShader — per-mesh (shared geometry) 10,000 draws at 17–19 fps vs one `InstancedMesh` pair **2 draws** at 17–18 fps, with both the standard material (the viewer's) and a basic material, so the software ceiling is vertex/raster-bound (60k tris/frame), not submission-bound, and instancing cannot move it here. Picking is exact: raycasts return the correct `instanceId` (0/1234/2500/4999) and intersection points identical to a lone `Mesh` at the same transform (cross-check point equal to 0.001 mm).
- **What is left:** one integrated-GPU measurement (orbit fps on real hardware, per-mesh vs instanced), then the M-sized viewer change if it pays: instanced drawing with per-instance colour and visibility, motion-time proxies, progressive upload with the first frame shown early, and the measured limits in the guide. Per-face materials/colours (Part + file face colours), explode offsets, clip planes and display-mode swaps are all keyed on per-face `Mesh` objects today, and identical-buffer grouping only helps repeated prototypes — the host currently posts each solid's tessellation separately.
- **Decision gate:** *pass* — the synthetic assembly orbits above 30 frames per second on integrated graphics with picking still exact. *Partial* — ship instancing only for repeated prototypes. *Fail* — recorded with the measured ceiling, which goes in the guide (already there).
- **Out of scope:** out-of-core geometry.

##### 5.7 Presentation captures {#presentation-captures}

*Area: Interface. A narrow slice of the rejected render workspace, with consumers: documentation, KKSS's reports and an agent's replies.*

- **Hypothesis:** three things users want from a "render" can be had without a material model or a lighting editor: a turntable recording, a recording of the exploded view opening and of a configuration sweep, and one optional soft-shading mode (ambient occlusion with a ground shadow) for stills.
- **Evidence today:** screenshots and `render_snapshot` exist; the explode preview and configurations exist but only as still states; the sibling extension records WebM, GIF and PNG sequences from its own viewer.
- **Probe + shipped 2026-12-15 (recording part): PASS.** A 120-frame turntable encodes in ~2–4 s at ~0.6–1 MB (VP9/WebM via `canvas.captureStream` + `MediaRecorder`). Shipped: **View ▸ Record turntable…** — 360° orbit in 120 steps, click again to stop early, WebM (VP9) with MP4 fallback where supported. Bug-injected (poster disabled → no message within 20 s, caught).
- **What is left:** the explode-opening and configuration-sweep recordings, driving the existing explode preview / configuration states through the same capture route. The ambient-occlusion stills mode was not probed and stays dropped per the gate's otherwise-branch (see Rejected scope).
- **Done when:** explode and configuration-sweep recordings ship on the turntable machinery, or are recorded as declined with a reason.
- **Out of scope:** materials, environments, lights and path tracing, which stay rejected.

### 6. Strategic — multi-phase bets {#strategic-—-multi-phase-bets}

*Admission: an L-sized, multi-phase effort that gates other items or reopens Non-goals. Each starts with its own probe, and nothing below it is estimated until that probe reports.*

#### 6.1 Self-built OCCT WASM {#self-built-occt-wasm}

*Area: Platform.*

- **Hypothesis:** a WASM build of OCCT 7.8, built by this project the way `@loumalouomega/gmsh-wasm`, `mmg-wasm` and `float-tetwild-wasm` were, can replace `opencascade.js` 1.1.1 with this codebase's call shapes unchanged. Its bindings list would be chosen for this codebase, and that could make kernel-blocked APIs reachable.
- **Evidence today:**
  - **The pin is old and alone.** `opencascade.js` 1.1.1 references OCCT `V7_4_0`, and its 2.0 beta has had no release since 2023. The Gmsh binary in the same extension already carries OCC 7.8.1.
  - **Most Kernel-blocked Non-goals are binding gaps in this particular build**, not limits of OCCT:
    - `HLRBRep_*` is entirely red;
    - `Font_*` is entirely red;
    - `TCollection_ExtendedString` cannot become a JS string, which blocks XCAF names;
      - `IMeshTools_Parameters` is unbound;
    - `GeomAPI_Interpolate` and all of `BOPAlgo_*` are red;
    - `BRepOffsetAPI_MakePipeShell`'s `SetMode_4` returns `false`.
  - **The call surface is known.** Every OCCT call this codebase makes has its overload suffix and argument count recorded in `AGENTS.md`, and the committed probe harness can replay them.
  - **The regression net exists:** `npm run mcp:smoke`, `npm run compat`, `npm run perf`, and the unit tests that exercise OCCT through the kernel worker.
- **Environment check (2026-12-15): not started — no OCCT source checkout is present.** `~/src/GMSH-JS/gmsh` (the sibling build repo) is an uninitialised submodule (empty directory), so there is no local OCCT 7.8 tree to configure against Emscripten, and no published 7.8 WASM binding set for this codebase's call shapes exists to swap in instead (`opencascade.js` 2.0 remains unreleased). Step 1 is a multi-day build-and-bindings project (OCCT CMake/Emscripten shims, then embind generation for the recorded call surface, then suite-green verification); it has not been attempted and should be scheduled as its own effort, not squeezed into a probe session.
- **Probe (M), when scheduled:**
  1. Build OCCT 7.8 to WASM with Emscripten. Generate embind bindings for exactly the classes and overloads this codebase calls, keeping the suffix naming.
  2. Swap it in behind the existing `getOcct()` singleton, then run `mcp:smoke`, `compat` and `perf` unchanged. Record every failing call.
  3. Measure the `.wasm` size against the current binary.
  4. Add the kernel-blocked classes listed above, one at a time. Re-run each recorded probe, the HLR and `ColorTool` ones first.
- **Decision gate:**
  - **Pass:** the suites pass with call shapes unchanged, the build is no larger, and at least two kernel-blocked probes flip.
  - **Partial:** the suites pass but nothing flips. Adopt it for currency alone, and keep the Non-goals.
  - **Fail:** the build or the suites fail → stay on 1.1.1. Record the blockers, and re-check the upstream 2.x line yearly.
- **If admitted (L):**
  - Publish `@loumalouomega/occt-wasm` and switch the dependency. The licence is LGPL-2.1 with the OCCT exception, and the attribution stays as it is today.
  - Then re-open each Kernel-blocked Non-goal as a probe in its own right.
- **Out of scope:** changing any op's behaviour during the swap. The first milestone is identical output.

#### 6.2 Kinematic mates, named poses and pose-swept clearance {#kinematic-mates-and-pose-sweeps}

*Area: Geometry.*

- **Hypothesis:** revolute and slider joints between Parts, with limits and named poses, let the existing interference and clearance checks run across a motion range instead of at the one pose a file happens to be saved in.
- **Evidence today:**
  - Assembly support stops at static placement: `mate` aligns two faces once, and `explode` previews a spread. Nothing records that a lid rotates about a hinge axis between 0° and 110°.
  - SolidCraft (see the [SolidCraft review](#solidcraft-review)) ships joints with limits, as-built joints, rigid groups, motion links, contact sets and motion studies, which is the authoring side the scope question below must rule on.
  - text-to-cad models this directly — `revolute`, `slider`, `cylindrical` and `fastened` mates with required limits on anything that moves, couplings, and named poses — and its own validation guide says a static clearance check "proves only that pose".
  - The checking half is already here: `check_interference_all` and its `minClearance` near-miss reporting run on whatever geometry they are given. What is missing is a way to put a Part at a pose without rewriting the op list.
- **Probe (M — a design question as much as a kernel one):**
  1. **Scope.** Decide with the maintainer whether this is assembly *checking* (in scope: preparing a model for analysis) or assembly *authoring* (a modelling application, which the Non-goals reject). The answer bounds everything below.
  2. **Storage.** Joints and poses are neither geometry nor display state. Decide whether they are an eighth sidecar or ride the parts sidecar, and how they survive `entityRebind.ts` when the axis references a face.
  3. **Evaluation.** Prototype a pose as a rigid transform applied to one Part's solids after the op-list replay (`BRepBuilderAPI_Transform_2`, the verified call shape), and sample a hinge at N angles through `checkInterferenceAll`. Record the cost per sample on a real assembly.
- **Decision gate:**
  - **Pass:** a checking-only scope is agreed, the storage fits the sidecar rules, and a sweep of 20 poses costs less than the kernel watchdog on the largest assembly fixture.
  - **Fail:** recorded under Rejected scope with the scope answer.
- **If admitted (L, provisional):** joints and poses in the chosen sidecar, a `pose` parameter on the analysis tools, a sweep option reporting the first colliding pose, and a pose picker in the viewer.
- **Out of scope:** URDF/SDF export; animation authoring or video export; joint couplings and solvers.

#### 6.3 Constrained 2D sketches {#constrained-sketches}

*Area: Geometry, Interface. Re-opened "Interactive sketching with geometric constraints" from Rejected scope at the maintainer's request (2026-11-10), under a framing that keeps what the rejection protected.*

- **Why it was rejected, and what changed:** the entry's objections were that a sketcher makes this a modelling application, that no constraint solver existed in the stack, and that click-to-place drawing would trade away the expression-driven forms. The first is a scope decision the maintainer has now reversed for KKSS's sake: a pre-processor whose users must leave it to draw a profile is missing its first step. The second is no longer true: FreeCAD's PlaneGCS (LGPL-2.1-or-later) is available, a published WASM wrapper exists (`@salusoft89/planegcs` 1.3.0, LGPL-2.0-or-later), and the probe (2026-12-15, native PlaneGCS) solved a two-dimension rectangle (`FullyConstrained`, drag-step median 0.22 ms), a tangent-arc slot (redundant `Equal` named), and an over-constrained rectangle (return −3, `ConflictingConstraints` naming both) with geometry preserved to ~1e-9. The third remains a design constraint: constraints are added **over** the existing profile and curve ops, whose numeric fields and expressions stay the source of truth.
- **Framing that must hold:** a sketch is a named group of the existing 2-D ops on one construction plane plus a list of constraints between their points and segments (coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, distance, angle, radius). Solving writes numbers back into the ops' own fields; a field that holds an expression is treated as fixed, and a constraint that would change it is reported as a conflict. The replay kernel never sees a constraint: it replays the same ops as today, so a document with constraints opens identically in a build without the solver.
- **Phase 1 shipped (2026-12-15).** Constraints (coincident, horizontal/vertical, horizontal/vertical points, Δx/Δy/distance, equal length, fixed) live additively in the edits sidecar (`sketchConstraints`, indices into the FULL op list, tolerant parse; preserved by both `writeEdits` when omitted, `[]` clears). `solve_sketch` (revision-guarded like other edits writes) solves over `addLine`/`addPoint` points via `@salusoft89/planegcs` in the kernel worker (`src/sketchSolver.ts`, `Pipeline.solveSketch`): reports status/DOF/fully-constrained + conflicting/redundant indices by name; a clean solve writes numbers back into the ops (expression-bound components fixed, never overwritten) and persists; a conflicted solve writes nothing. `apply_edit_ops` carries the list. The Sketch constraints panel (Advanced, hidden with no constraints) lists constraints with last-solve state + a Solve button. Live-verified (`scripts/probe/examples/sketch-solve64.ts` + `mcp:smoke`): the off-geometry 10×6 rectangle solves DOF 0 anchored at its fixed corner (op0.end → [10.4, 0.3]); the 10-vs-12 Δx variant reports conflicts with ops byte-unchanged. Traps recorded in `AGENTS.md` (`difference` is param2−param1; `l_id`/`distance` field names). Phase 1 limits: one shared Z (XY-planar; plane-local solving later), line/point geometry only (arcs/circles/tangents/radius/angle are Phase 2 kinds), no dragging.
- **What is left:**
  - **Phase 2 (L):** click-to-place entity creation on the plane with inferred constraints, dragging (step 4 of the original probe: drag latency against the [on-canvas parameter handles](#on-canvas-parameter-handles) budget — the probe's native drag-step median was 0.22 ms, but the WASM-in-worker loop is unmeasured), trim and extend, a dimension tool that writes a variable, plane-local (non-XY) solving, and the remaining constraint kinds (arcs/circles, tangent, radius, angle).
  - **Phase 3:** the reference-image underlay, which the Rejected scope entry tied to the existence of a sketch workflow.
- **Decision gate for Phase 2:** *pass* — dragging stays inside the handles budget and conflicts are named as in Phase 1. *Partial* — solving works but dragging is too slow; constraints stay a table without direct manipulation. *Fail* — recorded; Phase 1 stands alone.
- **Out of scope:** 3-D sketches and constraints between sketches and model edges beyond projected reference geometry.

## Definition of done

- **Behaviour:** complete the stated workflow, including cancellation, stale replies, empty input and reopen where relevant. A successful API return or non-empty file is not enough.
- **Evidence:** pure math gets analytic fixtures; kernel changes get live-WASM checks; webview changes get real-bundle interaction/render assertions; save/watch flows get the real host where feasible. State any remaining manual verification gap precisely.
- **Compatibility:** preserve source-write confirmation, deterministic entity-id rules, tolerant sidecar parsing and lazy host-only kernels. New bundled dependencies require a GPL-compatibility check.
- **Parity:** name the item's MCP tool (or `supported: false` shape) and its interactive surface, or say why one side is deliberately absent. A capability reachable from only one side is a gap the next review will list.
- **Documentation:** update affected protocol, API, format and getting-started references together. Regenerate screenshots for viewer markup/panel changes and visually inspect a full 3D shot. Add a changelog entry when releasing a new version.
- **Known limitations:** re-read `doc/getting-started.md`'s Known limitations list whenever a release touches one of its entries.
- **Closure:** remove the completed scope from this backlog, record only the invariants and traps in `AGENTS.md`, and retain only a genuinely separate, scoped follow-up. An unverified branch is not closed merely because the happy path shipped.

## Non-goals / known constraints

Three groups, three different revival rules. Each says what would change our mind.

### Architectural invariants

*Not revivable as stated. These are design decisions enforced structurally rather than by convention — but "enforced structurally" is a claim about the code, not a licence to stop re-reading it, which is how the entry below came to be promoted.*

- **OCCT in the webview** — the kernel stays in the extension host; the webview runs only Three.js. Since the kernel-worker work this is *stronger* than the invariant requires: OCCT, Gmsh, meshio++ and fTetWild all run in a forked child process (`src/kernelWorker.ts`), one process further from the webview than the rule demands.

- **No silent CAD-source writes.** Explicit save-in-place already ships through the editable custom editor and headless `save_model`; this is not a read-only application. Sidecar autosave and external-change reconciliation must not silently bake edits into the source. Preserve the confirmed-save contract, `bakedThrough` replay watermark and backup/recovery behaviour. The seven sidecars retain state that has no home in the source format; see `AGENTS.md` for the implementation history.

- **Per-document kernel isolation** — probed 2026-12-15 (`scripts/probe/examples/kernel-memory51.ts`) and **failed its gate**: one worker's resident set is 720 MB after OCCT alone (spawn + first `loadBRep` 1.6 s), 1126 MB after Gmsh, 1270 MB after meshio++ — the three WASM heaps dominate before any document state. Four workers each holding one cached document (bull/piston/turbine/daratech, OCCT only): 759 + 703 + 826 + 734 MB = **3023 MB**, double the 1.5 GB ceiling proposal; with Gmsh/meshio in every worker it would approach 5 GB. The shared worker stays; the accepted trade-offs (a kill/cancel discards every document's cache; a kill is process-wide) stand, now with numbers. **Revive only** if the kernels' idle footprints shrink materially (e.g. OCCT arena behaviour changes upstream).

### Kernel-blocked

*Revivable only by a new OCCT WASM build, or by a genuinely new idea that routes around the kernel — as the hidden-line item below actually did. Every entry records its probe so it isn't re-run.*

**Every entry here is re-opened by the [Self-built OCCT WASM](#self-built-occt-wasm) item if it passes, and, since 2026-11-10, the facts among them (names and colours, self-intersection, healing) by [kernel-blocked facts through meshio++'s OpenCASCADE](#facts-through-meshio-occ), which needs no new OCCT build.** These are binding gaps in `opencascade.js` 1.1.1 (OCCT `V7_4_0`), not limits of OCCT itself, and that item's probe re-checks each one against a newer build.

- **Whole families red in the current manifest.** Nothing in them is reachable today, so no feature is proposed on top of them:
  - `BOPAlgo_*`: including `CellsBuilder`, `MakePeriodic`, `ArgumentAnalyzer` and `RemoveFeatures`.
  - `Geom2dAPI_*`: 2D interpolation, intersection and projection.
  - `IGESCAFControl_*`: so IGES names and colours cannot be read.
  - `BinXCAFDrivers`.
  - `XCAFDoc_GeomTolerance`: so GD&T tolerance values are unreadable (dimensions and datums are readable and shipped as read-only PMI facts, tolerances only counted); see `AGENTS.md`'s XCAF read facts.

  Recorded by the [kernel capability review](#kernel-capability-review).

- **`ShapeFix_Face` / `ShapeFix_Wire` / `ShapeFix_FixSmallFace` / `ShapeFix_FixSmallSolid` (B-rep repair).** Probed live (opencascade.js 1.1.1, 2026-10-25, `scripts/probe/examples/occt-shapefix.ts`). Call shapes: `ShapeFix_Face_2(face)` → `Perform()` → `Face()`; `ShapeFix_Wire_2(wire, face, prec)` → `Perform()`; `ShapeFix_FixSmallFace` and `ShapeFix_FixSmallSolid` have **no `_N` constructors, only the plain `new`** (`FixSmallFace`: `Init(shape)`/`Perform()`/`FixShape()`; `FixSmallSolid.Remove` takes 2 arguments). Results: on `daratech.stp` all five faces `check_brep_health` flags (`face-13/54/58/70/71`, `UnorientableShape`) stay invalid — `ShapeFix_Face.Perform()` returns `false` on each, `ShapeFix_Wire` reports nothing fixed, volume unchanged; fixing every face changes one face and still leaves five bad. On `piston.stp` `ShapeFix_FixSmallFace` leaves the 48 open-boundary edges and the face count untouched (`ShapeFix_Face` likewise). Control `bull.stp` is unchanged by every fixer (volume equal to 1e-8 relative, `FixSmallFace` BREP text identical), so the fixers are safe but inert here. `FixSmallSolid` was only constructed (no fixture contains a small solid). **Revive only** with a fixture where a fixer demonstrably clears a `check_brep_health` finding, or a build that binds `ShapeFix_Shell`/`ShapeFix_Shape`; `check_brep_health` stays facts-only. **Re-opened 2026-10-31 as a probe that routes around these fixers rather than reviving them:** [B-rep repair by refit](#brep-repair-by-refit).
- **`BRepExtrema_SelfIntersection` (face self-intersection).** Probed live (opencascade.js 1.1.1, 2026-10-25, `scripts/probe/examples/occt-brep-health-facts.ts`): the prototype is empty and both `_1(tol)` and `_2(shape, tol)` constructors throw `Cannot construct … due to unbound types: 25BRepExtrema_ElementFilter`, so a box with a face pushed through the opposite face cannot be tested. **Revive only** with a build that binds `BRepExtrema_ElementFilter` (the self-built OCCT probe re-checks it). **Routed around 2026-12-12 by the shipped sampled self-intersection fact in `check_brep_health` (facts in `AGENTS.md`); this entry stays the record of the dead exact API.
- **Hidden-line removal through OCCT's own `HLRBRep_*` family.** Every class is red in this build: `HLRBRep_Algo`, `HLRBRep_PolyAlgo`, `HLRBRep_HLRToShape`, `HLRBRep_PolyHLRToShape`. `HLRAlgo_Projector` is green but is a low-level internal only reachable through them.

  **The narrow survivor, `HLRAppli_ReflectLines`, was probed and is not the way in either — and it is this file's canonical example of green-but-useless.** The binding genuinely works: the unsuffixed constructor takes a `TopoDS_Shape`, and `SetAxes`/`Perform`/`GetResult` are all bound and functional (249 ms on `bull.stp`, returning a non-null compound this codebase's own `enumerateEdges` reads as 25 edges). It was rejected on the *drawing*, which is only visible by looking at it: rendered side by side against a tessellation-derived silhouette of the same view, `GetResult()` produced the outer boundary and a few fragments while missing the part's circular holes and interior cutout entirely. `GetResult()` returns reflect lines only; sharp feature edges live behind `GetCompoundOf3dEdges(type, …)`, whose `type` argument is an `HLRBRep_TypeOfResultingEdge` — from the entirely-red family above — so calling it throws. The one filter that would make the kernel path competitive is unreachable.

  **What routed around it, and what that leaves.** `export_svg_silhouette` (`src/silhouetteEdges.ts`) and then `export_technical_drawing` (`src/hiddenLineRemoval.ts`) both ship on triangle adjacency, calling no OCCT hidden-line API at all — so hidden-line *drawings*, visible edges solid and occluded runs dashed, exist today for B-rep **and** mesh sources alike, which the kernel path never could have handled. A local sibling project, HCAD, independently arrived at the same shape. Dimensions are covered too: `exportTechnicalDrawingTool` projects every pinned measurement through the export's own view basis and returns `dimensionCount` — in SVG *and* on DXF's `DIMENSIONS` layer, tolerance bands included. Multi-view sheet layout shipped likewise (`export_drawing_sheet`/File ▸ Export Drawing Sheet…, several views at a shared scale with a title block, first- or third-angle projection — see `AGENTS.md`'s "Multi-view drawing sheets"). Nothing is currently tracked as unshipped from this Non-goal.

- **Glyph → `TopoDS_Shape` via OCCT fonts.** Every `Font_*` class is red: `Font_BRepFont`, `Font_BRepTextBuilder`, `Font_FTFont`, `Font_FTLibrary`, `Font_FontMgr`, `Font_SystemFont`, `Font_TextFormatter`. There is no path from a font file to a shape inside this build. **Re-opened 2026-10-31 by a different route:** [3D text through OpenSCAD](#text-through-openscad), which needs a font inside the OpenSCAD WASM rather than OCCT's `Font_*` family.

  **Narrowed twice, and this entry used to overstate itself.** It was titled "3D text, engraving, and embossing" — but engraving and embossing **ship**, as `wrap`'s `emboss`/`engrave` variants, and have nothing to do with fonts. And the text half is not kernel-blocked either, only *font*-blocked: outlines that arrive as SVG paths become ordinary sketch geometry — `svgImport.ts` composes ancestor `transform`s, `addSurfaceFromLines` accepts several disjoint loops forming one outer boundary plus its holes (a letter with a counter, e.g. an "O", builds as one holed face), `wrap` develops a holed profile onto a cylinder/cone (each hole cut out of the shell), and `import_svg` exposes the whole pipeline headlessly. Nothing is currently tracked as unshipped from this Non-goal beyond the font choice itself.

- **Loft start/end (takeoff) conditions.** `BRepOffsetAPI_ThruSections` exposes no condition API — of its bound knobs only `SetSmoothing` moves geometry (`SetContinuity`/`SetParType`/`SetMaxDegree`/`SetCriteriumWeight` are accepted but byte-identical everywhere tried, so only smoothing is exposed) — and the pipe-shell conditions have no reachable consumer: `BRepOffsetAPI_MakePipeShell`'s `SetMode_4(wire)` returns `false` even for the spine itself, and `BRepFill_FaceAndOrder_2`/`EdgeFaceAndOrder_2` exist as signatures with no sweep to attach them to. Out of scope is only the *constraint*; steering a loft along a rail already ships via the resampled-intermediate `guides` fallback, which is a different feature, not a silent substitution. The shipped `takeoff` approximation (one displaced near-end station per requested end, labelled approximate — never an exact constraint) explores a separate route, not a revival of this dead API.

### What a new gmsh-wasm build must supply {#gmsh-wasm-upstream}

**Triaged 2026-12-15 on native Gmsh 4.15.2 and failed on all five rows** (`scripts/probe/examples/gmsh-native-triage415.py`): every gate below reproduces upstream, so a newer gmsh-wasm build buys nothing for them and building one for these rows was not admitted. The checklist stays as the record — and as the gate list to re-run if a new build is ever published for other reasons.

*Maintainer checklist for `@loumalouomega/gmsh-wasm` (0.4.0, Gmsh `5.0.0-git-29726e7`, OCC 7.8.1 — the same Gmsh commit as 0.3.0). Every item is a blocked or rejected entry elsewhere in this file whose "revive only" condition is a change to the Gmsh WASM build, collected so the work can be done in one pass. Nothing here can be fixed from this repository.*

**Do first, for every item: reproduce against a native Gmsh built from the same commit** (`29726e7`, same OCC) with the same script. If native Gmsh shows the same behaviour, it is Gmsh's, not the WASM build's, and the fix is a newer upstream commit or an upstream issue. If native differs, the bug is in the Emscripten build (flags, a missing option, a stubbed dependency). The 2026-12-15 triage ran the new-commit column instead (native 4.15.2): all five rows fail there too, which is the decision-relevant column.

| Priority | What is required | Why we need it | Gate that a new build must pass |
| --- | --- | --- | --- |
| 1 | **A usable 3D boundary layer on OCC-imported solids.** Either a `model.occ` twin of `geo.extrudeBoundaryLayer` (the typings have none), or confirmation that the `geo` version accepts an OCC-imported surface and yields prismatic layers that mesh with the volume. Today it accepts the surface and returns entities, but nothing shows the volume mesh uses them. | 3-D boundary layers: the shipped 2-D `Part.meshBoundaryLayer` does not extend to 3-D without it (a 3-D generate ignores the layer with a warning). The shipped workaround is [`MeshOptions.prismLayers` on the Mesh-CAD engine](/gmsh-integration#prism-layers). | On `block.stp`, extruding one face yields wedge/hex layers of the requested heights, `generate(3)` produces a conformal tet + prism mesh with no volume loss (sum equals 60), and the Part physical groups survive. |
| 2 | **Documented, closing type-140 geometry.** `getElementProperties(140)` throws, so the node layout of the hex-dominant trihedron connector cannot be confirmed; no reading of the 4-node cells closes the model volume (60 → 60.73 / 63.4). | Lets [hex-dominant Kratos MDPA export](#rejected-scope) revive, and lets `Recombine3DAll` meshes be exported at all. | `getElementProperties(140)` returns a name, dimension and node count; on `block.stp` (`Algorithm3D` 9, `Recombine3DAll`, size 1) tets + hexes + 140-cells sum to the model volume within 1e-6 with consistent orientation. |
| 3 | **`occ.healShapes` that does not delete a volume.** On `daratech.stp` it removes the only volume (1 → 0) instead of repairing the "segment and facet intersect" defect that stops 3D meshing. | A cheap pre-mesh repair for dirty STEP, in place of routing everything through fTetWild. | `daratech.stp` after `removeAllDuplicates` + `healShapes` still has 1 volume and meshes to its true volume; `block.stp` keeps 6 faces and volume 60. |
| 4 | **An `optimize("Relocate3D")` that changes the mesh.** The call is accepted and is bit-identical to no optimisation (minSICN 0.027591537627954913 on `bull.stp` both runs), while Netgen and HighOrderElastic move it. Likely a stubbed or unreachable pass in the build. | A third optimisation mode for the `optimize` enum. | `bull.stp` at the smoke-test size: worst-element minSICN and mean both increase, on two runs. |
| 5 | **`mesh.setCompound` that raises minimum quality.** It is accepted but lowered minSICN on `bull.stp` (0.0269 → 0.0104). Probably Gmsh behaviour rather than the build; reproduce natively first. | A "merge smooth patches" meshing option. | A fixture where compounding raises minimum quality with Parts intact (the `bull.stp` harness in `gmsh-section4.ts`). |

**Requirements that must not regress in any new build** (each is load-bearing in `AGENTS.md`):

- `General.BuildInfo` keeps listing `BoundaryLayers`, METIS (`partition` works), and OCC; add the build commit so the roadmap can name it.
- The CJS entry loads through `createRequire` with `wasmBinary`; no top-level `await` in the ESM chain (the extension bundles as CJS).
- `print` / `printErr` must be injectable (the default writes to fd 1, the MCP JSON-RPC channel).
- Single-threaded operation must remain enforceable: `General.NumThreads` and `Mesh.MaxNumThreads1D/2D/3D` set to 1 and read back (the extension throws if they are not).
- The binary stays a plain file next to the package (it is staged into `dist/gmsh-core.wasm`) and its licence stays GPL-compatible.

**Not a Gmsh build change, listed so it is not mistaken for one:** graph partitioning for per-rank MDPA export. It moved to meshio++ and KaHIP and has shipped (see [Partitioned MDPA](./gmsh-integration.md#partitioned-mdpa)); Gmsh's METIS `partition` passed its mechanism probe but renumbers entities and writes `$PartitionedEntities`, which no reader here consumes, so it was not used.

**Triage on native Gmsh 4.15.2, 2026-12-15** (`scripts/probe/examples/gmsh-native-triage415.py`, Python API):

- **Boundary layers (row 1)** — `geo.extrudeBoundaryLayer` on the OCC bottom face of `block.stp` returns entities (incl. a volume), but `generate(3)` produces 1284 tets and no wedges. Upstream behaviour, not the build.
- **Type 140 (row 2)** — `getElementProperties(140)` throws natively too. Upstream.
- **`healShapes` (row 3)** — `daratech.stp` 1 volume → 0 natively (175 faces unchanged); `block.stp` intact. Upstream.
- **`Relocate3D` (row 4)** — minSICN bit-identical before/after on `bull.stp` natively (mean +0.0015). Upstream no-op (or an unhooked pass upstream), not a stubbed WASM pass.
- **`setCompound` (row 5)** — whole-model compound errors natively; the precise smooth-group harness was never committed, so this row is untriaged in its exact form. No build-specific evidence either way.

Filing upstream Gmsh issues for rows 1–4 is the maintainer's call. **When a new build is published:** bump the dependency (`npm ci`, then `npm outdated` for the kernel packages), re-run `scripts/probe/examples/gmsh-section4.ts`, `gmsh-boundary-layer.ts` and `gmsh-relocate3d.ts`, file a dated result under each row above, and only then move an item out of Non-goals.

### Rejected scope

*Revivable only under a different framing — the objection is to what the feature would make this tool, not to whether it could be built. Narrower alternatives are identified below; some already ship.*

- **MMG `optim` as an unconditional quality improvement or automatic post-Generate pass.** The MMG core probe (0.1.0 / MMG 5.8.0, 2026-10-06) used `mmg3d.setIparameter(mesh,met,IPARAM_optim,1)` then `remesh(mesh,met)` on fTetWild output of `examples/STL/holed-cube.stl`. Gmsh independently measured minSICN falling **0.427485 → 0.271894**, then **0.345839 → 0.322069**; the repeat also changed **9,503 → 24,322 tets**. The binding works, but the quality-improvement promise does not. **What survives:** ordinary reference-preserving volume and surface remeshing (shipped; see `doc/gmsh-integration.md#mmg-remeshing`), without this guarantee. **Revive only** for a different explicit strategy that passes independent quality and geometry checks on the motivating fixture; do not silently substitute MMG's own metric for the Gmsh minSICN gate.

- **Gmsh `optimize("Relocate3D")` as a mesh optimisation mode.** Probed live (gmsh-wasm 0.3.0, `bull.stp` at the smoke-test size, two full runs): worst-element minSICN came back bit-identical (0.027591537627954913 both runs, mean +0.0017) — a no-op on what matters, while Netgen and HighOrderElastic measurably move the same numbers (shipped as the `optimize` enum; see `doc/gmsh-integration.md#mesh-optimisation`). **Revive only** with a measured min/mean gain on the same fixture from a newer Gmsh build. Re-checked 2026-10-19 on gmsh-wasm 0.4.0 (same Gmsh commit) and 2026-12-15 on native Gmsh 4.15.2: still a no-op upstream (`scripts/probe/examples/gmsh-relocate3d.ts`).

- **Compound meshing across sliver faces (`model.mesh.setCompound`).** Probed live (gmsh-wasm 0.3.0, `bull.stp` at the smoke-test size, three full runs, bit-identical): compounding the four smooth-linked face groups ([4, 3, 2, 2] faces from 9 smooth edges; all 36 faces bbox-correlated; Part physical group intact; valid `.msh`) repeatably *lowered* minimum quality (minSICN 0.0269 → 0.0104; mean 0.7289 → 0.7157; sub-0.2 count 31 → 30; elements 1700 → 1650) instead of raising it. The binding works — accepted without a throw — but the quality promise is backwards, so there is no "Merge smooth patches" option to offer. **Revive only** with a real fixture where compounding measurably raises minimum quality with Parts intact, on the same harness.

- **Interactive sketching with geometric constraints, as a replacement for the expression-driven forms** — **re-opened 2026-11-10 as [constrained 2D sketches](#constrained-sketches)**, at the maintainer's request and under a framing that keeps the expression-driven forms as the source of truth; **Phase 1 shipped 2026-12-15** (constraints over the existing ops, solved by PlaneGCS in the kernel worker), and Phase 2 remains in that item. The original rejection stands against the *replacement* framing: the numeric profile and curve forms are **not** a degraded mouse — they accept parametric variable expressions (`L*2`, `R*cos(i*360/N)`) that a click-to-place tool cannot express, so replacing them with drawing would trade away a distinguishing capability for a familiar one. SketchForge, a dedicated sketch application, still has no constraint solver either — building the weak two-thirds of the feature is what was rejected. **What survived the reframing beyond Phase 1:** authoring a profile *on a named construction plane* rather than in world coordinates (shipped — see `AGENTS.md`).

- **Reference-image tracing underlay** — rejected for the current preparation workflow; **conditionally re-opened** as phase 3 of [constrained 2D sketches](#constrained-sketches), since the stated objection was the absence of a sketch workflow to consume it (Phase 1 now exists). It would introduce image placement, calibration and tracing interactions without a sketch-authoring workflow to consume them. Tracing in a vector editor and importing through `svgImport.ts`/`dxfImport.ts` already yields editable geometry. Revisit only for a concrete calibrated inspection use case that does not require a constraint-based sketcher. This is a scope decision, not a CSP or “no image assets” invariant: data images are already allowed, and standard-parts thumbnails serve a different workflow.

- **Parametric part generators as kernel primitives (involute gears, thread forms, springs)** — rejected as *kernel geometry*. Standard parts are something this tool should mostly *source*, not author: `search_standard_parts`/`download_standard_part` fetch real, verified geometry from step.parts as ordinary STEP files the existing pipeline opens, and the interactive sidebar does the same. Authoring an involute tooth-flank generator in `occtOperations.ts` is modeling-application scope.

  **What survived the reframing:** the same shapes as *macros* — closed as the "bundled starter macro library" item (`spring`, `bolt-circle-flange`, `hex-bolt` in `macros/starter-library.json`, served when `libraryPath` is omitted). `addHelix` + `sweep` + `repeat` loops + degree trig already express a spring and a thread profile with no new kernel code — the gap was data and a path resolver, and step.parts will not hand you a spring at *your* wire diameter anyway. **Re-opened 2026-10-31 as sourced libraries, not kernel primitives:** [OpenSCAD library staging](#openscad-library-staging).

- **Other meshing kernels: TetGen, CGAL meshers, ParMmg, standalone Netgen** — rejected, recorded so they are not proposed again. The [meshing library review](#meshing-library-review) covers what is proposed instead.
  - **TetGen** is AGPL-3.0: a stronger copyleft than anything bundled so far. It adds nothing fTetWild (robust tets from dirty input) and Gmsh (constrained Delaunay, which already uses tetgen-derived boundary recovery) do not already cover.
  - **CGAL's Mesh_3 and Polygon_mesh_processing remeshers** are GPL-3.0-or-later — no longer a licence barrier now that CAD-Preview is itself `GPL-3.0-or-later`, so this is *not pursued* rather than *blocked*. There is no standalone WASM build of them, and their capabilities are covered by MMG (isotropic surface remeshing) and meshio++'s clustering `remesh`. (The shipped OpenSCAD WASM build does statically link CGAL internally; that does not expose CGAL's meshers to JS.)
  - **ParMmg** is MMG over MPI. A single-process WASM worker has no MPI, and the meshes this extension handles fit a sequential MMG.
  - **A standalone Netgen** would duplicate the copy already linked into the bundled Gmsh, which is reachable through the shipped `optimize: "netgen"` mode (see `doc/gmsh-integration.md#mesh-optimisation`).

  **What would change our mind:**
  - For TetGen: a relicensing decision to AGPL-3.0-or-later made for other reasons (its licence is a stronger copyleft than the project's own `GPL-3.0-or-later`).
  - For CGAL: a concrete capability MMG and meshio++ demonstrably cannot supply, plus a WASM build to consume — its licence no longer blocks it.
  - For ParMmg: a real mesh that sequential MMG cannot handle within the kernel watchdog.
  - For Netgen: a capability the shipped in-Gmsh Netgen demonstrably lacks that a standalone build supplies (the bundled copy passed its probe: repeatable min/mean gain on `bull.stp`).

- **Reimplementing the OpenSCAD language** — rejected, recorded from the [agent-CAD comparison](#agent-cad-comparison). ReOpenSCAD rewrote the lexer, parser, evaluator and CSG kernel from scratch to avoid OpenSCAD's code entirely. The cost is fidelity: no `import()`, `surface()` or `roof()`, no user library paths (so no BOSL2), one built-in stroke font, and a sampled fallback mesher with its own "will not match OpenSCAD" warning. This extension evaluates `.scad` through the real OpenSCAD engine — the bundled WASM port first, the installed `openscad` binary as the fallback — so the install is optional and the engine is not reimplemented. **Revive only** if both the WASM path and the binary path are ruled out.

- **A photoreal render workspace (lights, environments, PBR materials, image export)** — rejected; **a narrow slice re-opened** as [presentation captures](#presentation-captures): recordings, with no material model. The turntable recording shipped 2026-12-15; the optional ambient-occlusion stills mode was not probed and stays dropped. The workspace itself stays rejected, recorded from the [SolidCraft review](#solidcraft-review). SolidCraft ships one as its own workspace. Here the viewer's job is to show geometry truthfully for inspection: Part colours, the theme palette and the display modes. `render_snapshot` already gives an agent images. A renderer would add a second material model that meshing, export and the BOM never read. What survived is the Named materials picker in the Parts panel (shipped), which has a consumer in mass. **Revive only** for a concrete downstream consumer of rendered images that `render_snapshot`'s display modes cannot serve.

- **Hosted, shared workspaces and an HTTP MCP transport** — rejected. ReOpenSCAD serves its MCP over HTTP, with the workspace URL itself granting edit access. This extension's MCP server is a local stdio process that reads and writes files the user already owns; a network listener would be a new attack surface with nothing local to gain. What survives: registering the server with VS Code (shipped — the MCP server-definition provider and the **Connect an agent…** snippets) and copyable client snippets. **Revive only** for a concrete embedding request that cannot spawn a process (for example, a KKSS deployment that runs the server remotely), with authentication designed in from the start. **Status 2026-10-31:** the embedding case this entry anticipated (a KKSS deployment that cannot spawn the server locally) is served on the KKSS side — its bearer-token, Host-checked HTTP meta server re-exposes these tools over loopback — so nothing is owed here and the rejection stands.

- **Slicing, printer hand-off, supplier ordering and robot-description export** — rejected. text-to-cad ships skills that slice with OrcaSlicer, open Bambu Studio, preflight a SendCutSend order and write URDF/SDF. These are manufacturing and robotics execution, outside a tool for previewing, inspecting and preparing models. What survives is the fact-only analysis these skills start from: the printability facts report (shipped as `check_printability` and the Advanced ▸ Analysis **Printability** panel) and draft and undercut analysis (shipped as `check_draft` and the **Draft** panel). **Revive only** if a downstream tool needs a file format this extension cannot already export (3MF is tracked separately).

- **An in-viewer OpenSCAD editor with live re-evaluation** — rejected. ReOpenSCAD's workbench is a text area with syntax highlighting and live preview; here, VS Code is the editor and the viewer opens beside it. What survives: the Customizer panel (shipped), include tracking (shipped) so a saved edit reloads promptly, and structured diagnostics (shipped). **Revive only** if the side-by-side workflow turns out to be unworkable in practice.

- **Gmsh `occ.healShapes` as a pre-mesh repair for imported B-reps.** *Routes around it:* healing through meshio++'s OpenCASCADE ([kernel-blocked facts](#facts-through-meshio-occ)) and the refit probe ([B-rep repair by refit](#brep-repair-by-refit)); row 3 of the [gmsh-wasm checklist](#gmsh-wasm-upstream) was triaged on native Gmsh 4.15.2 and fails there too. The entry as probed: Probed live (gmsh-wasm 0.3.0, 2026-10-17): on `block.stp` it is harmless but changes the mesh (1 282 → 1 247 tets, same volume 60, 6 faces before and after); on `daratech.stp` — the model that fails 3D meshing with `PLC Error: A segment and a facet intersect` — `removeAllDuplicates` + `healShapes` **deletes the volume** (1 volume → 0, 175 faces unchanged), so "meshing succeeds" is an empty mesh (0 tets). fTetWild remains the answer for dirty input. **Revive only** with a newer Gmsh build where a healed `daratech.stp` meshes to its true volume. Re-checked 2026-10-19 on gmsh-wasm 0.4.0 (same Gmsh commit) and 2026-12-15 natively: `daratech.stp` still goes 1 volume → 0.

- **Hex-dominant (gmsh type 140) Kratos MDPA export.** *Routes around it:* swept hexahedral meshes shipped as `Part.meshSwept` for sweepable solids, and row 2 of the [gmsh-wasm checklist](#gmsh-wasm-upstream), triaged natively 2026-12-15 (throws there too). The entry as probed: Probed live (gmsh-wasm 0.3.0, 2026-10-17, `block.stp`, `Algorithm3D` 9 + `Recombine3DAll`, size 1): the mesh holds tet4 (26.22 volume), hex8 (33.31, all consistently oriented) and 4-node type-140 cells. The 140 cells' faces all mate with tet/140 faces and each hex quad is covered by exactly two of their triangles, so they look like tetrahedra — but no reading of them closes the volume to the model's 60: as tets with signed volume they sum to +1.20 (60.73 total), by absolute value 3.85 (63.4 total), and their orientations are mixed (2.52 positive, 1.33 negative). A conformal export (140 as tets, hexes cut into 12 tets about a centroid, quads split along the neighbours' diagonal) was built and measured at volume 63.48 with 384 faces shared by three or more cells, so it was reverted. `getElementProperties(140)` still throws, so the node layout cannot be confirmed. The explicit refusal in `collectCells` stays. **Revive only** with documented type-140 geometry (a newer Gmsh, or the element's node layout from upstream) that closes the volume. Re-checked 2026-10-19 on gmsh-wasm 0.4.0 (same Gmsh commit) and 2026-12-15 natively: `getElementProperties(140)` still throws.

- **Area-only small-detail edge suppression** — rejected as the criterion (the straight-only guarded narrowing survives as [small-detail edge suppression](#optional-small-detail-edge-suppression)). Probed 2026-12-14 (`occt-detail-edges.ts`): hiding every edge whose smaller adjacent face is under a τ·diag² threshold also hides drilled-hole rims (4pinplug 13, as1_pe 84, gear 32 circular edges at τ=1e-2) and edges of large-extent faces (bull.stp 53, gear 72), on every fixture where it removes anything. **Revive only** with a criterion that provably excludes both classes on spline-bodied models too, with fixture evidence at the gate's thresholds.
