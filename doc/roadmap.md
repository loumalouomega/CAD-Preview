# Roadmap

Candidate features for future CAD-Preview releases, prioritized by value versus effort given what the extension already ships:

- **Host WASM kernels and native-speed modules,** running in one forked child process (`src/kernelWorker.ts`): OCCT (through `opencascade.js`), Gmsh, meshio++, fTetWild, MMG, OpenSCAD (bundled OpenSCAD WASM; a user-installed `openscad` binary is the fallback, not a prerequisite), PlaneGCS (`@salusoft89/planegcs` for 2D sketch constraints), `manifold-3d` (mesh booleans/holes), and `crates/cad-core` (Rust/WASM host kernels for hot triangle, STL, facet-merge, ray-grid and plane-clip paths).
- **The rest of the pipeline:** a full picking/selection pipeline in the webview, a seven-sidecar persistence model, a shared token/recipe UI layer, and an MCP server (140+ tools) mirroring the pipeline headless.

Many high-value features are cheap precisely because that infrastructure exists.

This page is aspirational, not a release commitment — items may be re-ordered, re-scoped, or dropped. Effort is a rough order of magnitude including implementation, documentation and focused verification: **S** (a day or two), **M** (roughly a week), **L** (multi-week). Estimates assume the stated dependencies hold; a short wiring change can still require substantial verification.

**Planning review: 2026-12-21.** Every open item was re-checked against the tree at 4.9.0 (after constrained 2D sketches, multilingual UI, MCP App inline preview, physics-calibrated size presets, B-rep repair by refit, checking-only kinematic poses/joints/sweeps, meshio++ 21.3 scan/repair/deformation ops, meshio++/3MF boundary parity, and expanded `cad-core` Rust/WASM kernels all shipped). Remaining items were clarified against current code, historical verification-debt narratives were condensed into a grouped status summary, section numbering gaps left by closed probes were renumbered gaplessly, and new candidate items were admitted across sections 1–5. Heading anchors are unchanged, so name-based links survive the renumbering. Previous full reviews: 2026-12-16 (4.1.0) and 2026-09-24.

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

The per-version meshio++ triage (16.7 through 21.3: what each bump adopted, what it probed and did not adopt, and the call shapes behind both) is recorded in `AGENTS.md`'s kernel facts, `CHANGELOG.md`, and the `scripts/probe/examples/meshio-*.ts` probes; the adopted surface is what `doc/mcp-server.md` describes. The deliberately-not-adopted items worth remembering: meshio++'s clustering `remesh` (MMG covers it), `edit_regions` (a second concept beside `Part`), `tessellate` (no curved-cell display workflow), the `MfemInfo` NURBS side channel (`mfem` is not routed), and — since 21.0.1 — `meshBoolean` (no BooleanProvider in the WASM build; headless mesh booleans stay on manifold), the unit/CRS metadata family, and `transferOperator` (solver transfer is the sibling extension's). `cutLevelSet`/`cutQuadrature` were verified working in 21.0.1 but not wired — no cut-cell workflow here consumes them.

### Kernel capability review — 2026-09-24 {#kernel-capability-review}

Every capability bound in a shipped kernel but never called, checked against the tree. "Bound" (green in the OCCT manifest, or declared in gmsh-wasm's typings) is necessary but not sufficient; the proven-dead bindings are listed under [Kernel-blocked](#kernel-blocked) and `AGENTS.md`'s dead-API list, and are not to be re-probed.

**The OCCT build is old.** `opencascade.js` 1.1.1 references OCCT `V7_4_0`; its 2.0 beta dates from 2023 and has seen no release since. The bundled gmsh-wasm 0.4.0 (the same Gmsh commit as 0.3.0) statically links OCC 7.8.1, so one extension carries two OCCT versions three minor releases apart, and the kernel-blocked Non-goals are blocked by the older one. The [self-built OCCT WASM](#self-built-occt-wasm) strategic item addresses this.

Since the review, every probed row has closed: `BRepOffsetAPI_MakeFilling` shipped as `addSurfaceFilling`, `ChFi2d_*` as profile fillets/chamfers, `BRepProj_Projection` as `splitFace.projectDir`, the XCAF colour/PMI/layer/material reads as the STEP increments (colours 2026-12-12, layers/materials and PMI facts 2026-12-14 — see `AGENTS.md`), `ShapeAnalysis_FreeBounds` inside `check_brep_health`, and `VrmlAPI_Writer` as the B-rep-only VRML export target (`export_brep` / File ▸ Export… `wrl`).

Gmsh side: every `model.occ`/`model.mesh` row has closed likewise — `mesh.embed` was probed and deliberately not used (it degrades the mesh; free entities are created in the model instead), `occ.fragment` shipped as the `conformal` option, `mesh.optimize` as the `optimize` enum, `setPeriodic` as `MeshOptions.periodic`, `getJacobians` as `QualitySummary.invalidElements`, and `occ.healShapes`/`setCompound` were probed and rejected (see Rejected scope and the [gmsh-wasm checklist](#gmsh-wasm-upstream)). `plugin.run` and `onelab` remain unused; `view.*` is called by `MeshOptions.sizeField`.

### Ecosystem review — 2026-09-24 {#ecosystem-review}

CAD-Preview is embedded in [KKSS](https://github.com/loumalouomega/KKSS) as its `cad/` submodule, and shares design patterns with [VSCode-MDPA-Preview](https://github.com/loumalouomega/VSCode-MDPA-Preview). Rows still open here:

| Ask | From | Status here |
| --- | --- | --- |
| A small, reproducible structural example that a geometry-to-results tutorial can reuse | KKSS roadmap | [Canonical worked example](#canonical-worked-example-for-the-simulation-tutorial) (2.1) — the page ships; the cross-repo check remains |
| Menu commands reachable by an embedder; Part identity across renames | KKSS roadmap | Embedder commands shipped; [Part rename and delete events](#part-rename-and-delete-events) (5.1) — this repo's half shipped, KKSS's carry-over check remains |
| One UI vocabulary across both extensions | VSCode-MDPA-Preview | View snaps and renames shipped here; the [one shared design layer](#shared-design-layer) (5.2) token + recipe generator and local gates shipped here — sibling/KKSS adoption PRs remain |
| KKSS staging of the Rust core (`dist/cad-core/`, two files) | KKSS | This repo's half shipped (see `AGENTS.md`'s Rust/WASM core section); the staging change is KKSS's |

Shipped since the review: dependency watch, performance baselines beyond OCCT/Gmsh, the handoff-manifest contract (consuming half is the sibling's), and every MCP-reachability ask (the house rule above). The repository had no open GitHub issue at the review; #35 "OpenSCAD" closed 2026-09-26 when the port it asked for shipped.

### Agent-CAD comparison — 2026-10-12 {#agent-cad-comparison}

Two agent-oriented projects were read for this extension: [ReOpenSCAD](https://github.com/Matvey-Kuk/reopenscad) (GPL-3.0-or-later; a from-scratch Rust reimplementation of the OpenSCAD language) and [text-to-cad](https://github.com/earthtojake/text-to-cad) (MIT; build123d skills plus a viewer-bridge MCP server). Everything transferable has shipped — OpenSCAD evaluation through the real engine, Customizer parameters, structured diagnostics, the compile cache keyed on dependencies, `color()` Parts, clearance checks, the MCP revision guard, coded errors, agent-edit marking, quotable references, printability and draft facts, hole callouts, reproducible exports, 3MF colour export, and per-solid signed volume (details in `CHANGELOG.md`).

| Source feature | From | Status here |
| --- | --- | --- |
| Kinematic mates, poses, animation | text-to-cad | [Kinematic mates and pose-swept clearance](#kinematic-mates-and-pose-sweeps) (6.2, strategic — checking, revolute/slider joints, stored poses, sweeps, viewer pickers and timed large-assembly sweep shipped) |
| Slicing, printer hand-off, supplier ordering, URDF/SDF; hosted workspaces, HTTP transport, in-browser editor | Both | [Rejected](#rejected-scope) |

### ElmerStudio review — 2026-10-31 {#elmerstudio-review}

[ElmerStudio](https://github.com/loumalouomega/ElmerStudio) (GPL-2.0-or-later, read at source level at `b1be253`) is a COMSOL-style Qt model builder for Elmer FEM. Its unit-aware expressions, fixed-point parameters, signature-matched selections, box selections, parametric curves, work planes, mapped meshes, boundary layers, mesh statistics and remeshing all have shipped equivalents here (details in `CHANGELOG.md`). Rows still open:

| Source feature | Status here |
| --- | --- |
| Model-tree "Used By" links and delete-in-use warnings | [Part rename and delete events](#part-rename-and-delete-events) (5.1); the cross-mode report itself is KKSS's |
| Acceptance checks at 100–200 % display scaling | Shipped: the `test:webview` DPR pass (1/1.25/1.5/2) |

### SolidCraft review — 2026-11-01 {#solidcraft-review}

[SolidCraft](https://github.com/tangency-labs/solidcraft) (MIT OR Apache-2.0) is a parametric modeller in Rust. What transferred was the interface, not the modelling scope: the parameters table, configurations, command search, ribbon, two-tone icons, history folders/reorder, Browser tree, navigation upgrades, zebra/centre-of-mass, docked forms, named materials, issue drafts and the welcome walkthrough have all shipped. Rows still open:

| Source feature | Status here |
| --- | --- |
| Sheet metal: unfold and flat pattern | Shipped (`unfold_sheet_metal` + Advanced ▸ Analysis panel) — framing kept: unfolding an *imported* part, not authoring flanges |
| Curvature map, isocurves, minimum radius | Shipped (Advanced ▸ Analysis Curvature panel + `check_curvature`); continuity is out of that scope |
| Weldments: frame members along a skeleton | Shipped as the `frameMembers` op with host-loaded caller profile libraries (`cadPreview.frameProfileLibraryPaths` + `list_frame_profiles`), per-member cut lists with a 3-D centreline DXF (`frame_cut_list`, also appended to `generate_bom`), analytic profile section tables, and `sections` in the handoff manifest |
| On-canvas drag handles with value boxes | Shipped for extrude length, hole depth and linear-pattern spacing; fillet radius, shell thickness and circular-pattern angle stay form-only (see `AGENTS.md`) |
| Joints, motion studies, contact sets | [Kinematic mates and pose-swept clearance](#kinematic-mates-and-pose-sweeps) (6.2) — checking-only revolute/slider joints, named poses, sweeps and display-only pose/joint viewer pickers shipped; motion studies and contact sets remain out of scope |
| Sketch with geometric constraints; render workspace; URDF export | [Rejected](#rejected-scope), unchanged after re-reading |

### Coverage and cross-extension review — 2026-11-10 {#coverage-and-cross-extension-review}

Read this repository at 3.41.0 beside VSCode-MDPA-Preview 5.38.0 and KKSS 2.36.0. Most of what it queued has since shipped (simulation intent on Parts, refinement regions, named coordinate systems, mid-surface, flow volume, symmetry, section properties). Rows still open:

| Evidence | Opportunity and owner |
| --- | --- |
| `media/viewer.css` had duplicated redesign sections; `ui-drift-check` only informs | [One design layer shared with VSCode-MDPA-Preview and KKSS](#shared-design-layer) (5.2) — canonical `design/ui-tokens.json` + `design/ui-recipes.json` + `scripts/ui-tokens.mjs` generator/gates shipped here (all eleven shared recipes including keyframes); sibling/KKSS adoption PRs remain |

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
| Upkeep (1.1–1.2) | The base stays honest, verified and doc-synced | Known-limitations drift audit (1.2); verification-debt burn-down (1.1, 10 open claims) | Known limitations match 4.9.0; verification debt stays ratcheted and drops only by closure |
| Ready product work (2.1–2.6) | High-value user & agent workflows on shipped kernels | Cantilever cross-repo check (2.1); additional UI locales (2.2); interactive sketch curves (2.3); drawing-sheet section/detail views (2.4); visual 3D model diff (2.5); parametric sweep table (2.6) | Each ships with unit/smoke/webview coverage and MCP + interactive parity |
| Geometry & meshing probes (3.1–4.2) | Validate next analysis, frame, and adaptive-meshing capabilities | 3D draft/thickness heatmaps (3.1); multi-way frame junctions (3.2); MMG anisotropic remeshing (4.1); quality-driven local repair loop (4.2) | Each probe passes its discriminating gate and moves to Section 2 or Non-goals |
| Platform probes & remainders (5.1–5.3) | Close cross-repo contracts and improve large-assembly latency | Part rename/delete carry-over check (5.1, KKSS); shared design-layer adoption (5.2, sibling/KKSS + icon polish); progressive large-assembly tessellation probe (5.3) | Cross-repo checks verified; progressive loading gate decided |
| Strategic (6.1–6.2) | Remove the OCCT 7.4 ceiling; settle kinematic authoring scope | Self-built OCCT WASM (6.1, unscheduled: no OCCT checkout); kinematic-mates authoring scope decision (6.2 — checking-only shipped) | Suites pass unchanged against new OCCT build; kinematic authoring either admitted or closed to Rejected scope |

These are outcome groupings, not release numbers. Independent small items can ship between waves; a failed probe must not block unrelated work.

### 1. Upkeep and defects {#tier-0-—-upkeep-and-defects}

*Admission: the work is known and has no design question. These items keep the base current, honest and cheap to verify; they rank first because every other item depends on them.*

#### 1.1 Verification-debt burn-down {#verification-debt-burn-down}

*Area: Platform.*

- **Done so far:** `src/verificationGaps.ts` (run by `npm test`) checks `scripts/verification-gaps/registry.json` against a ratcheted baseline (`{"open": 10}`). An entry closes only by naming literal harness test titles in `test:webview` or `test:integration`, so rewording cannot close it and renaming a test re-opens it. Twelve completed increments (2026-10-19…2026-12-19, full log in git history and `CHANGELOG.md`) brought the count from 71 to 10 — closing panel host halves, split-view gizmo drags, SVG/drawing-sheet form flows, theme selection-tint/glyph checks, the NIST AP242 PMI fixture, the MCP Apps `basic-host` inline preview check, and live Kratos 10.4.2 `ModelPartIO` deck-import verification.
- **Still open (10 entries), grouped by blocker:**
  - **Live Extension Development Host look-and-feel / F5 subjective checks (5):** `verification`, `chrome-redesign-toolbar-dock-document-chip`, `sidebar-layout-and-keyboard-usability`, `two-tone-icons-f5`, `save-reopen-and-recovery-regression-covera`.
  - **External network, hardware, or third-party client gated (5):** `standard-parts-thumbnails` (live `api.step.parts` fetch + airplane-mode fallback), `touchpad-real-trackpad` (physical precision trackpad), `contribution-templates-and-durable-referen` (GitHub web rendering), `coded-mcp-errors-client` (third-party MCP client), `mcp-vscode-registration` (live VS Code agent mode).
- **Closure rule:** do **not** force closures from these 10 by rewording. Close an entry only by either (a) adding a harness seam that decides an objective clause (leaving any subjective feel residual in the note), or (b) recording a dated real-environment F5 / external verification pass.
- **Done when:** the unresolved count keeps falling **by closure** (not by rewording), and every new feature lands with zero unbudgeted verification gaps.

#### 1.2 Known-limitations and documentation drift audit {#known-limitations-drift-audit}

*Area: Platform, Parity. Effort: S.*

- **Why:** `doc/getting-started.md`'s **Known Limitations** section carries stale statements contradicted by 4.6–4.9 releases — for example, stating that OBJ `.mtl` material files are not loaded (shipped, documented in `doc/file-formats.md`) and that 3MF refuses Mesh Health, Promote to B-rep, Repair, drawings and printability (shipped in 4.6.0 via meshio++ boundary parity, noted eight lines later in the same list).
- **First useful increment:** reconcile every bullet in `doc/getting-started.md#known-limitations` against `doc/file-formats.md`, `doc/mcp-server.md`, and current code; remove contradicted claims and cross-link the canonical format/capability tables instead of duplicating matrices in prose.
- **Parity:** documentation-only; covers both interactive and headless MCP behaviour.
- **Done when:** every Known Limitations entry matches shipped 4.9.0+ behaviour, and `npm test` + `npm run docs:build` pass cleanly.

### 2. Ready product work {#tier-1-—-ready-product-work}

*Admission: no kernel unknown remains. Either a probe passed and its call shapes are in `AGENTS.md`, or the work only reuses shipped machinery. The estimate is firm.*

| ID | Item | Area | Effort | Depends on |
| --- | --- | --- | --- | --- |
| 2.1 | [Canonical worked example for the simulation tutorial](#canonical-worked-example-for-the-simulation-tutorial) | Ecosystem | S | VSCode-MDPA-Preview + KKSS |
| 2.2 | [Additional UI locales beyond Spanish](#additional-ui-locales) | Interface, Platform | S / locale | Shipped l10n gates |
| 2.3 | [Interactive sketch arc, spline and corner-fillet creation](#interactive-sketch-curves) | Geometry, Interface | M | Shipped `sketchCreate.ts` + PlaneGCS |
| 2.4 | [Drawing-sheet section views and detail callouts](#drawing-sheet-section-views) | Drawings, Parity | M | Shipped HLR + `cad-core` plane clip |
| 2.5 | [Visual 3D model diff overlay](#visual-3d-model-diff) | Interface, Geometry | M | Shipped `compare_models` + deviation ramp |
| 2.6 | [Parametric variable sweep and sensitivity table](#parametric-sweep-table) | Geometry, Meshing, Parity | M | Shipped `readEditsResolved` + mass/budget |

#### 2.1 Canonical worked example for the simulation tutorial {#canonical-worked-example-for-the-simulation-tutorial}

*Area: Ecosystem. Effort: S.*

- **Done so far:** [A cantilever beam](/tutorials/cantilever) — a 100 × 10 × 10 box, `FixedEnd` and `LoadFace` Parts, an optional steel density, and an MDPA export with a handoff manifest. `mcp:smoke` pins it on the live kernel: the beam's volume is exactly 10 000 mm³, and every node of each `SubModelPart` sits exactly on its end plane (x = −50 / +50).
- **What is left (S):** the cross-repository check — open the exported `.mdpa` and its handoff manifest in VSCode-MDPA-Preview, confirm both `FixedEnd` and `LoadFace` SubModelParts populate with matching node counts, and link KKSS's end-to-end tutorial to `/tutorials/cantilever`.
- **Parity:** already verified headless via `mcp:smoke`; the remaining step is the sibling extension check.
- **Done when:** the VSCode-MDPA-Preview check passes and KKSS's tutorial links to the page.

#### 2.2 Additional UI locales beyond Spanish {#additional-ui-locales}

*Area: Interface, Platform. Effort: S per locale.*

- **Why:** Multilingual UI infrastructure shipped in 4.3–4.7 (`package.nls.*.json`, `l10n/bundle.l10n.*.json`, `src/webviewStrings.*.json`, `Intl.NumberFormat`/`Intl.PluralRules`, plus the structural gates `src/l10n.test.ts` and `src/webviewStrings.test.ts`). Adding French (`fr`) and German (`de`) — the next highest-demand European engineering/CAD locales — reuses every existing gate with zero new runtime code.
- **First useful increment:** add `package.nls.fr.json`, `l10n/bundle.l10n.fr.json`, and `src/webviewStrings.fr.json` (followed by `de`), using standard engineering terminology for B-rep, mesh and drawing terms rather than literal machine translations.
- **Parity:** interactive VS Code manifest, host notifications/quick-picks, and webview panels. MCP server tool messages and schemas stay English by contract (agents rely on locale-independent `code` fields and schema keys).
- **Done when:** every added locale passes `src/l10n.test.ts` and `src/webviewStrings.test.ts` (zero missing keys or placeholder mismatches), and a `test:webview` locale-switch assertion verifies static labels, attributes and dynamic status messages render cleanly without clipping.

#### 2.3 Interactive sketch arc, spline and corner-fillet creation {#interactive-sketch-curves}

*Area: Geometry, Interface. Effort: M.*

- **Why:** Click-to-place sketch creation (`src/sketchCreate.ts`, shipped 4.7.0) covers Point, Line, Circle and Rectangle, while `addArc`, `addThreePointArc`, `addSpline` and `filletProfile` are already validated ops and PlaneGCS already solves arc constraints (`radius`, `tangent`, `equalRadius`, `arcLength`, `pointOnCircle`). Users sketching profiles with rounded corners or curved segments still have to drop back to numeric forms for those curves.
- **First useful increment:** extend `sketchCreate.ts` and the Sketch panel's draw row with **3-Pt Arc**, **Arc (centre-start-end)**, **Spline** (multi-click + Enter/double-click finish), and **Corner Fillet / Chamfer** (pick two adjacent sketch edges → posts `filletProfile`), reusing the existing capture-phase preview overlay and Escape cancellation.
- **Parity:** interactive webview conveniences posting the exact existing ops (`addThreePointArc`, `addArc`, `addSpline`, `filletProfile`) that headless `apply_edit_ops` already accepts.
- **Done when:** analytic unit tests in `sketchCreate.test.ts`, live `test:webview` click-sequence/cancel/single-commit assertions, `doc/getting-started.md` updated, and panel screenshots regenerated.

#### 2.4 Drawing-sheet section views and detail callouts {#drawing-sheet-section-views}

*Area: Drawings, Parity. Effort: M.*

- **Why:** Multi-view drawing sheets (`export_drawing_sheet` / `drawingSheetFormHtml.ts`), hidden-line removal (`src/hiddenLineRemoval.ts`), and the Rust/WASM plane clipper (`clipTrianglesToPlane` in `crates/cad-core`, 8–9× faster since 4.8.0) all ship today. Internal cavities, blind counterbores and wall thicknesses are still hard to document on a sheet without a cutting-plane section view or a zoomed detail callout.
- **First useful increment:** add optional `sectionViews` (cutting plane + view direction → clipped HLR projection plus 45° hatched cut loops on a `HATCH`/`SECTION` layer, with labelled `A–A` cutting-line arrows on the parent view) and `detailViews` (circular crop region on a parent view re-projected at a higher scale, e.g. `DETAIL B — SCALE 2:1`) to `export_drawing_sheet` and the Export Drawing Sheet form.
- **Parity:** both headless `export_drawing_sheet` (additive optional parameters, SVG + DXF output) and the interactive Export Drawing Sheet panel.
- **Done when:** analytic unit tests on a holed block (verified cut-face loop area, hatch segments and detail magnification), `mcp:smoke` SVG/DXF assertions, and a `test:webview` form-payload test.

#### 2.5 Visual 3D model diff overlay {#visual-3d-model-diff}

*Area: Interface, Geometry. Effort: M.*

- **Why:** Compare Models (`compare_models` + the Compare Models panel) currently produces a display-only table and static snapshots ("no 3D view, no merge"). The viewer already supports multi-mesh overlays, per-entity colour overrides, X-ray opacity, and `measure_mesh_deviation`'s signed-distance colour ramp.
- **First useful increment:** add a read-only **3D Diff Overlay** toggle in the Compare Models workflow that loads model B's tessellation alongside model A in the active viewport: unchanged matched solids muted/translucent, added solids in green, removed solids in red, and an optional surface-deviation colour ramp on modified matched solids. Exiting the overlay cleanly disposes model B's meshes and restores the original scene without touching any sidecar.
- **Parity:** interactive 3D overlay in the viewer; headless `compare_models` gains an optional `includeDiffOverlay` snapshot mode so agents can inspect the same colour-coded geometry without running two separate snapshots.
- **Done when:** unit-tested solid classification and overlay payload builder, `test:webview` pixel assertions for added/removed/unchanged colouring and clean teardown, and `mcp:smoke` coverage.

#### 2.6 Parametric variable sweep and sensitivity table {#parametric-sweep-table}

*Area: Geometry, Meshing, Parity. Effort: M.*

- **Why:** Document variables (`paramExpr.ts`), configurations (`readEditsResolved`), `get_mass_properties`, `check_interference_all`, and `estimate_mesh_budget` all ship, but exploring how a design responds across a parameter range (e.g. `wall = 2, 3, 4, 5 mm`) currently requires creating N configurations or scripting N separate tool calls.
- **First useful increment:** add a read-only `sweep_variables` MCP tool (1–2 numeric variables, explicit values or `min`/`max`/`steps`, hard-capped at 32 evaluation points, never mutating sidecars) that evaluates each point via `readEditsResolved` and returns a table of requested metrics (`mass`, `volume`, `bbox`, `minClearance`, `estimatedElements`) plus TSV/CSV text; pair it with a compact **Sweep** runner in the Variables panel with copyable CSV/TSV output and cancellation support.
- **Parity:** headless `sweep_variables` MCP tool and interactive Variables panel section sharing the same pure sweep-grid validator and formatter.
- **Done when:** unit tests for grid validation, step caps and TSV formatting; `mcp:smoke` sweeping a variable-driven solid verifying monotonic volume/mass and untouched sidecars; and a `test:webview` panel assertion.

### Probe-gated — establish feasibility before estimating

*Admission: a specific hypothesis with a discriminating experiment. Each probe below is a small, self-contained piece of work with a firm **S** estimate of its own; the phases under "If admitted" are what ships if the probe passes, tagged provisionally. A method that accepts arguments but changes nothing is a failed probe.*

**Probe protocol.** Every probe write-up records:

- **Installed artifact versions.** At the time of writing: `opencascade.js` 1.1.1, `@loumalouomega/gmsh-wasm` 0.4.0 (Gmsh `5.0.0-git-29726e7`, same commit as 0.3.0; adds `view`), `@meshioplusplus/wasm` 21.3.0, `@loumalouomega/mmg-wasm` 0.1.0, `float-tetwild-wasm` 0.2.0, `@loumalouomega/openscad-wasm` 0.3.1, `@salusoft89/planegcs` 1.3.0, and `manifold-3d` 4.0.0.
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

#### 3. Geometry probes {#geometry-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 3.1 | [Interactive 3D draft-angle and wall-thickness heatmaps](#3d-analysis-heatmaps) | `cad-core` ray-grid timing + payload probe | Per-triangle thickness ray-casting cost and IPC payload size on large meshes need measurement |
| 3.2 | [Multi-way frame junctions (T- and Y-joints)](#frame-multi-way-joints) | OCCT coping/cut probe | `frameMembers` currently refuses degree ≥ 3 vertices; coping booleans on hollow tubes need stability evidence |

##### 3.1 Interactive 3D draft-angle and wall-thickness heatmaps {#3d-analysis-heatmaps}

*Area: Geometry, Interface.*

- **Hypothesis:** computing per-triangle draft angles and inward ray-cast wall thickness host-side via `crates/cad-core`'s uniform ray grid (`castRay`, 4.3–5.3× faster since 4.8.0) and sending a quantised `Uint8Array` colour-ramp channel to the viewer produces responsive 3D heatmaps (< 500 ms on `bull.stp`, < 3 s on `turbine.stp`) without duplicating geometry buffers.
- **Evidence today:**
  - `check_draft` and `check_printability` already compute draft, overhang and thin-wall facts host-side, and `check_curvature` / `measure_mesh_deviation` already paint per-vertex/per-triangle scalar maps with legends in the viewer.
  - Draft and wall-thickness results are currently tables and counts only, forcing users to hunt for thin walls or undercuts by face ID.
- **Probe (S):** benchmark inward ray-cast thickness sampling (centroid normal ray + opposite-face guard) and draft-angle classification on `examples/STP/bull.stp`, `examples/STP/turbine.stp`, and a stepped-thickness block fixture; measure wall-clock time, payload bytes, and thickness accuracy against analytic wall widths.
- **Decision gate:**
  - **Pass:** < 500 ms on `bull.stp`, < 3 s on `turbine.stp`, analytic stepped-block thickness within 1% on flat walls, and payload < 1 byte/triangle.
  - **Fail / Partial:** if thin curved walls suffer ray-miss noise above 5%, narrow to draft-angle heatmap only (zero ray-casting) and record ray-thickness limitations.
- **If admitted (M, provisional):** add **Show heatmap** toggles + legend bars to the Draft and Printability panels, plus `displayMode` / heatmap overlay parity in `render_snapshot`.
- **Out of scope:** manufacturing pass/fail verdicts (keep facts-only ramps with user-chosen thresholds).

##### 3.2 Multi-way frame junctions (T- and Y-joints) {#frame-multi-way-joints}

*Area: Geometry.*

- **Hypothesis:** at a skeleton vertex joining 3 or more straight `frameMembers` edges, picking one continuous through-member (collinear pair first, else longest member) and coping each branch member against the through-member's outer solid with `BRepAlgoAPI_Cut` yields watertight solids and accurate cut lengths in `frame_cut_list`.
- **Evidence today:**
  - `frameMembers` (shipped 4.5.0) supports `tube`, `bar` and `angle` profiles with `mitre` and `butt` corners, cut lists, centreline DXF, and handoff section tables, but explicitly refuses any vertex of degree ≥ 3 (`doc/edit-ops-reference.md`).
  - Real trusses, spaceframes and equipment racks routinely contain T-joints and 3-way corner nodes.
- **Probe (S):** prototype T-joint (3 coplanar tubes), 3D orthogonal corner (3 mutually perpendicular tubes), and 4-way truss node coping in `npm run probe`, checking `BRepCheck` validity, wall-clock time, and exact cut-length agreement on hollow rectangular tubes and angles.
- **Decision gate:**
  - **Pass:** all three junction topologies produce valid closed solids with no self-intersections and cut lengths accurate to < 0.1 mm within 2 s.
  - **Fail / Partial:** if hollow-tube boolean coping fails on oblique angles, narrow to planar-butt coping against the through-member's bounding face planes and record oblique coping as unsupported.
- **If admitted (M, provisional):** lift the degree-2 restriction in `frameMembers` for `butt`/`cope` joints, extend `frame_cut_list` and `generate_bom` with end-cut annotations, and add `mcp:smoke` + unit tests.
- **Out of scope:** weld-prep bevels, gusset-plate authoring, or finite-element joint stiffness modelling.

#### 4. Meshing probes {#meshing-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 4.1 | [Anisotropic metric remeshing with MMG](#mmg-anisotropic-remeshing) | `@loumalouomega/mmg-wasm` tensor-metric probe | Tensor-metric bindings and memory behaviour in 0.1.0 have not been probed |
| 4.2 | [Mesh quality-driven local repair loop](#mesh-quality-repair-loop) | Gmsh `Ball` vs MMG localized refinement probe | Must prove measurable `minSICN` gain without runaway element growth |

##### 4.1 Anisotropic metric remeshing with MMG {#mmg-anisotropic-remeshing}

*Area: Meshing.*

- **Hypothesis:** `@loumalouomega/mmg-wasm` 0.1.0 exposes MMG's symmetric 3×3 tensor-metric API (`MMG3D_Set_tensorSol` / `MMGS_Set_tensorSol`), allowing directional remeshing (e.g. elongated ribs, thin shells, or field-Hessian-adapted meshes) with significantly fewer elements than isotropic refinement at the same geometric accuracy.
- **Evidence today:**
  - Isotropic MMG remeshing and scalar `adaptField` refinement already ship (`remesh_mesh`, `doc/gmsh-integration.md#mmg-remeshing`), bounded by `IPARAM_mem = 128` MiB.
  - Directional features currently force isotropic refinement in all three axes, inflating cell counts unnecessarily.
- **Probe (S):** verify whether `mmg3d` and `mmgs` in `@loumalouomega/mmg-wasm` 0.1.0 expose tensor-metric sizing; remesh a stretched box and curved shell at 5:1 target aspect ratio, recording element counts, Part-reference preservation, `minSICN`, Hausdorff error, and worker RSS.
- **Decision gate:**
  - **Pass:** tensor bindings work without abort, Part references survive, and element count drops ≥ 2× vs isotropic at matched transverse resolution within the 128 MiB target.
  - **Fail:** if tensor setters are unbound in 0.1.0, move to Kernel-blocked with the exact missing symbols and what a newer `@loumalouomega/mmg-wasm` build must export.
- **If admitted (M, provisional):** add an additive `anisotropic` metric option (principal directions + sizes, or scalar-field Hessian recovery) to `remesh_mesh` and the FE Mesh MMG controls.
- **Out of scope:** solver-specific anisotropic error estimators beyond standard field Hessian recovery.

##### 4.2 Mesh quality-driven local repair loop {#mesh-quality-repair-loop}

*Area: Meshing.*

- **Hypothesis:** extracting the locations of elements below a `minSICN` threshold from a generated Gmsh volume mesh and running one bounded localized refinement pass (either a Gmsh `Ball` size field around worst-element clusters or a targeted MMG local metric floor) measurably raises `minSICN` and eliminates inverted elements with < 30% total element growth.
- **Evidence today:**
  - `QualitySummary` already reports `minSICN`, `invalidElements` (`getJacobians`), and worst-element locations; the FE Mesh panel already highlights worst elements in 3D.
  - Mesh retry with local refinement shipped for failed meshes (`daratech.stp`), but a mesh that *succeeds* with poor sliver quality still requires manual global size reduction or engine switching.
- **Probe (S):** benchmark one-pass Gmsh `Ball`-field clustering vs localized MMG metric floor on `bull.stp` and `boeing_part.stp` at default sizes, recording before/after `minSICN`, `invalidElements`, element-count ratio, and wall-clock time.
- **Decision gate:**
  - **Pass:** at least one strategy raises `minSICN` by ≥ 2× (or eliminates all `invalidElements`) on both fixtures with < 30% element growth and no volume drift.
  - **Fail:** if localized refinement moves slivers elsewhere without raising worst-element `minSICN` (as `Relocate3D` and `setCompound` did), move to Rejected scope with the measured numbers.
- **If admitted (M, provisional):** add an opt-in, bounded (max 1–2 passes) **Improve low-quality elements** action in the FE Mesh panel and `improve_mesh_quality` / `MeshOptions.qualityTarget` in MCP, reporting before/after quality facts transparently.
- **Out of scope:** unbounded auto-retry loops or silent substitution of mesh quality gates.

#### 5. Platform probes {#platform-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 5.1 | [Part rename and delete events for embedders](#part-rename-and-delete-events) | KKSS's check | This repo's half shipped; the carry-over check is KKSS's |
| 5.2 | [One design layer shared with VSCode-MDPA-Preview and KKSS](#shared-design-layer) | Sibling PRs + icon polish | Token + 11-recipe generator landed here; adoption is cross-repo |
| 5.3 | [Progressive tessellation for large assemblies](#progressive-large-assembly-loading) | Draft-first vs per-solid IPC probe | Must prove ≥ 2× faster time-to-first-frame without entity-ID drift or RSS spike |

##### 5.1 Part rename and delete events for embedders {#part-rename-and-delete-events}

*Area: Platform, Ecosystem.*

- **Hypothesis:** an embedder can keep downstream references to Parts (a solver case's boundary conditions, saved monitors, sweep parameters) coherent if the host announces Part renames, deletions and membership changes as explicit events with stable Part ids, rather than leaving the embedder to diff exports.
- **Evidence today:**
  - KKSS keys a mesh case's boundary-condition assignments by SubModelPart path, i.e. by the Part *name* exported here; renaming a Part or deleting one silently orphans those assignments on the next export.
  - ElmerStudio's dependency graph (`core/deps.py`: "Used By" links, a warning before deleting a node in use, lost entities flagged) shows the user-facing half; KKSS's roadmap owns that report.
  - The handoff manifest already carries Part names and the source revision, so the receiving side can detect a change, but not distinguish a rename from a delete plus an add.
- **Shipped 2026-12-15 (this repo's half — complete):** Parts carry a stable `id` (`Part.id`, minted at creation by `set_part`/the panel, preserved by parse/rebind/clone, absent on legacy sidecars until next written). `set_part` supports `newName` (rename preserving id + membership) and every mutation returns `partEvents` — `{renamed, deleted, added, membershipChanged}` from pure `diffParts` (id-matched, name fallback for legacy parts). `get_state` parts and handoff-manifest parts carry `id`, so successive manifests diff renames by id. Verified in `mcp:smoke` and unit tests.
- **What is left (KKSS's half):** verify three acceptance cases in KKSS against the shipped ids/events: (1) renaming a Part preserves every bound BC/monitor by `Part.id`, (2) deleting a Part reports each orphaned assignment by name, and (3) a legacy id-less sidecar degrades explicitly as delete+add without silent misbinding. Nothing is owed on this side unless that check finds a gap.
- **Done when:** KKSS confirms those three cases end to end against the shipped ids.
- **Out of scope:** any knowledge of the embedder's case format here.

##### 5.2 One design layer shared with VSCode-MDPA-Preview and KKSS {#shared-design-layer}

*Area: Interface, Platform, Ecosystem. Cross-repository: the sibling's roadmap carries the same item; KKSS consumes the result in `kkss-ui.css`.*

- **Hypothesis:** the metric tokens (`--ui-*`), the control recipes that exist in all three products under different class names, the line-glyph set (`uiGlyphs.ts`) and the style rules can live in one source that each product consumes, so a change is made once and a local divergence fails a test.
- **Evidence today:**
  - `design/ui-tokens.json` (29 `--ui-*` tokens + high-contrast/light overrides) and `design/ui-recipes.json` (all eleven shared recipes including keyframes) are canonical here, generated into `GENERATED:UI_TOKENS` / `GENERATED:UI_RECIPES` markers in `media/viewer.css` by `scripts/ui-tokens.mjs` and gated by `scripts/ui-tokens.test.mjs` in `npm test`.
  - `scripts/ui-drift-check.mjs` exits non-zero on unallowed token drift against VSCode-MDPA-Preview and KKSS.
  - Recent UI polish (4.9.0 / PRs #234–#235) aligned panel icons, Variables controls, FE Mesh quality gate and sweep/ops buttons onto the shared recipes.
- **Probe result (2026-12-15):** mechanism (a) generated copies chosen over a shared npm package (27/29 tokens identical with sibling, 26/27 with KKSS).
- **What is left — split by owner:**
  - **Here (S):** redraw the remaining one-tone op and toolbar icons in the two-tone style so the icon sets match; settle the two glossary differences (`Cut Plane` vs `Clip`, `REAR` vs `BACK`) once agreed with the sibling.
  - **Cross-repo (VSCode-MDPA-Preview & KKSS):** land one PR in each repository adopting `design/ui-tokens.json`, `design/ui-recipes.json`, `scripts/ui-tokens.mjs` and the marker drift gates, then follow the same route for shared line glyphs.
- **First visual comparison:** use the [FElupe Studio tree and viewport toolbar](https://github.com/adtzlr/felupe-studio/blob/main/docs/images/engine-mount.png) as a reference. In the cantilever example, align Part names on the left and muted entity counts on the right; give the active row a tinted surface and visible focus outline; compare light, dark and high-contrast captures with the mesh viewer; verify `FixedEnd` and `LoadFace` remain distinguishable without colour.
- **Done when:** a token or recipe change lands in all three products with one PR each and no manual copying, and the drift gate fails on any local divergence.
- **Out of scope:** the scene palette (`--cad-*`), which is this viewer's own, and any change to what a control does.

##### 5.3 Progressive tessellation for large assemblies {#progressive-large-assembly-loading}

*Area: Platform, Interface.*

- **Hypothesis:** on large multi-solid B-rep assemblies (> 20 MB / dozens of solids), sending a coarse `draft`-deflection pass (or streaming completed solids in batches over kernel IPC) before upgrading to `standard` deflection cuts time-to-first-frame by ≥ 2× without changing final `solid-N`/`face-N`/`edge-N` IDs or doubling peak worker RSS.
- **Evidence today:**
  - `doc/getting-started.md` notes that STEP/IGES files above ~50 MB block for several seconds because tessellation runs synchronously in the single kernel worker with no streaming.
  - `tessellationQuality` (`draft`/`standard`/`fine`) already exists in `occtService.ts`; `draft` produces roughly half as many triangles as `standard`.
  - Earlier GPU instancing probes (`scripts/assembly-probe/instancing.mjs`) showed draw-call submission is not the primary bottleneck — initial host tessellation and payload transfer are.
- **Probe (S):** measure parse time vs `draft` tessellation vs `standard` tessellation vs per-solid incremental tessellation + peak RSS on `examples/STP/rear.stp`, `examples/STP/boeing_part.stp`, and a synthetic 50 MB multi-solid assembly; verify whether two-pass (`draft` → `standard`) re-tessellation in OCCT cleanly replaces triangulation without leaking memory or shifting entity enumeration order.
- **Decision gate:**
  - **Pass:** time-to-first-frame drops ≥ 2× on the large assembly, peak worker RSS rises < 15%, and final entity IDs and triangle counts are bit-identical to single-pass `standard`.
  - **Fail:** if STEP parse time dominates > 80% of total open latency (making tessellation streaming marginal), record the timing breakdown in Non-goals / Known Limitations and drop the item.
- **If admitted (L, provisional):** progressive load path in `provider.ts` + webview status chip ("Refining display…") with clean cancellation on close or edit; headless MCP calls remain single-pass and deterministic.
- **Out of scope:** streaming partial STEP parsing (OCCT's `STEPControl_Reader` is whole-file) or moving OCCT into the webview.

### 6. Strategic — multi-phase bets {#strategic-—-multi-phase-bets}

*Admission: an L-sized, multi-phase effort that gates other items or reopens Non-goals. Each starts with its own probe, and nothing below it is estimated until that probe reports.*

#### 6.1 Self-built OCCT WASM {#self-built-occt-wasm}

*Area: Platform.*

- **Hypothesis:** a WASM build of OCCT 7.8, built by this project the way `@loumalouomega/gmsh-wasm`, `mmg-wasm` and `float-tetwild-wasm` were, can replace `opencascade.js` 1.1.1 with this codebase's call shapes unchanged. Its bindings list would be chosen for this codebase, and that could make kernel-blocked APIs reachable.
- **Evidence today:**
  - **The pin is old and alone.** `opencascade.js` 1.1.1 references OCCT `V7_4_0`, and its 2.0 beta has had no release since 2023. The Gmsh binary in the same extension already carries OCC 7.8.1.
  - **The alternate route failed:** meshio++'s OpenCASCADE reader was probed on 2026-12-19 (`meshio-occ-facts.ts`, recorded under [Kernel-blocked](#kernel-blocked)) and exposes no entity names, colours, layers, hidden lines or exact self-intersection facts — so a self-built OCCT WASM remains the only route to reopen those bindings.
  - **Prioritized unlock targets** (binding gaps in `opencascade.js` 1.1.1, not limits of OCCT):
    1. `TCollection_ExtendedString` JS string marshalling (unlocks XCAF STEP entity names and IGESCAF reads);
    2. `HLRBRep_*` (exact analytic hidden-line removal for technical drawings);
    3. `XCAFDoc_GeomTolerance` (GD&T tolerance values in `inspect_step_pmi`);
    4. `BRepExtrema_SelfIntersection` + `BRepExtrema_ElementFilter` (exact face self-intersection in `check_brep_health`);
    5. `ShapeFix_Shape` / `ShapeFix_Shell` (analytic B-rep repair);
    6. `BOPAlgo_*` (`CellsBuilder`, `MakePeriodic`, `ArgumentAnalyzer`, `RemoveFeatures`), `IMeshTools_Parameters`, `GeomAPI_Interpolate`, `Font_*`, and `BRepOffsetAPI_MakePipeShell.SetMode_4`.
  - **The call surface and regression net exist:** every OCCT call and overload suffix is recorded in `AGENTS.md`, and `npm run mcp:smoke`, `npm run compat`, `npm run perf` plus the unit suite exercise OCCT through the kernel worker.
- **Environment check (2026-12-15): not started — no OCCT source checkout is present.** `~/src/GMSH-JS/gmsh` (the sibling build repo) is an uninitialised submodule (empty directory), so there is no local OCCT 7.8 tree to configure against Emscripten, and no published 7.8 WASM binding set for this codebase's call shapes exists to swap in instead (`opencascade.js` 2.0 remains unreleased). Step 1 is a multi-day build-and-bindings project (OCCT CMake/Emscripten shims, embind generation for the recorded call surface, suite-green verification); it should be scheduled as its own effort, not squeezed into a probe session.
- **Probe (M), when scheduled:**
  1. Build OCCT 7.8 to WASM with Emscripten and generate embind bindings for the exact classes and overload suffixes this codebase calls.
  2. Swap it in behind `getOcct()`, then run `mcp:smoke`, `compat` and `perf` unchanged. Record every failing call.
  3. Measure the `.wasm` size and worker RSS against `opencascade.js` 1.1.1.
  4. Add the prioritized unlock targets above one at a time, starting with `TCollection_ExtendedString` and `HLRBRep_*`, and re-run each recorded probe.
- **Decision gate:**
  - **Pass:** the suites pass with call shapes unchanged, the build is no larger, and at least two kernel-blocked probes flip.
  - **Partial:** the suites pass but nothing flips. Adopt it for currency alone, and keep the Non-goals.
  - **Fail:** the build or the suites fail → stay on 1.1.1. Record the blockers, and re-check the upstream 2.x line yearly.
- **If admitted (L):**
  - Publish `@loumalouomega/occt-wasm` and switch the dependency. The licence is LGPL-2.1 with the OCCT exception, and attribution stays as it is today.
  - Re-open each unlocked Kernel-blocked Non-goal as a probe in its own right.
- **Out of scope:** changing any op's behaviour during the swap. The first milestone is identical output.

#### 6.2 Kinematic mates, named poses and pose-swept clearance {#kinematic-mates-and-pose-sweeps}

*Area: Geometry.*

- **Hypothesis:** revolute and slider joints between Parts, with limits and named poses, let the existing interference and clearance checks run across a motion range instead of at the one pose a file happens to be saved in.
- **Evidence today:**
  - Static assembly tools (`mate`, `explode`) and `check_interference_all` / `minClearance` were already in place; the gap was evaluating Parts across a motion range without mutating the edit history.
  - SolidCraft and text-to-cad both separate checking (named poses, single-joint limit sweeps) from full assembly authoring (interactive mate builders, multi-joint couplings, contact sets, motion studies).
- **Shipped 2026-12-19 (checking-only scope — complete end to end):**
  - **Storage (decided):** additive top-level `poses` and `joints` lists in `<model>.parts.json` (no eighth sidecar; omitted when empty; tolerant parse; preserved across Part writes). Both resolve Parts by stable `Part.id` first so Part renames survive; joints store authoritative `axisPoint`/`axisDir` vectors with optional provenance-only `axisFace` so topology renumbering cannot move an axis.
  - **Headless MCP:** `set_named_pose` / `delete_named_pose`, `set_joint` / `delete_joint`, optional `pose`/`namedPose` on `check_interference`/`check_interference_all`, and `check_pose_sweep` (2–64 inclusive steps, backed by single-parse `Pipeline.checkInterferenceAllOverPoses`; `rear.stp` 40-solid 20-pose sweep runs in 89.9 s, well under the 300 s watchdog).
  - **Interactive viewer:** display-only **Named pose** and **Joint** pickers + limit-adopting range scrubber in the Parts panel, restoring on **Assembled** and never mutating `.edits.json`/`.parts.json`. Covered by unit tests, `mcp:smoke` and `test:webview`.
- **Decision gate: checking-only side PASS (2026-12-19).** The only remaining item is the **maintainer scope decision on assembly authoring**, which has two clean exit paths:
  - **Path A (close as checking-only):** accept the shipped checking-only scope as complete, close 6.2, and record interactive joint-authoring UI, multi-joint couplings and motion studies under [Rejected scope](#rejected-scope).
  - **Path B (admit bounded authoring, L provisional):** add an interactive **Create Joint** workflow (pick a cylindrical/planar axis face + moving Part + limits → writes to `<model>.parts.json` using the existing `set_joint` schema) and optional parent-child joint chains in `check_pose_sweep`, still keeping physics/contact solvers, video export and URDF/SDF out of scope.
- **Out of scope (under either path):** URDF/SDF export; animation authoring or video export; physics-based contact sets and dynamic motion solvers.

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

**Every entry here is re-opened by the [Self-built OCCT WASM](#self-built-occt-wasm) item if it passes.** These are binding gaps in `opencascade.js` 1.1.1 (OCCT `V7_4_0`), not limits of OCCT itself, and that item's probe re-checks each one against a newer build. Since 2026-12-19 the other proposed route — meshio++'s OpenCASCADE exposing facts — was probed and recorded immediately below; it failed.

- **Kernel-blocked facts through meshio++'s OpenCASCADE (names, colours/layers, hidden lines, exact self-intersection, healing).** *Failed probe 2026-12-19, recorded; the entries below keep pointing at the self-built kernel.* Installed artifact: `@meshioplusplus/wasm` 21.2.0 (FULL artifact, `getMeshio()`). Probe: `scripts/probe/examples/meshio-occ-facts.ts`. Exact call shapes: `readMeshSelective("/in.step", { format: "step", info: true })` returns `format: "cad_json"` with a `CadJsonInfo` of `{ format, patches, breps, faces, edges, vertices, extra }`; on `examples/STP/block.stp` (1 brep / 6 faces / 12 edges / 8 vertices / 36 triangles), `examples/STP/layered-material.stp` (1 / 12 / 24 / 16 / 72), `examples/STP/boeing_part.stp` (1 / 122 / 370 / 250 / 9384) and `examples/STP/as1_pe.stp` (1 / 112 / 246 / 164 / 10920) **every `name` in `breps`, `faces`, `edges` and `vertices` is empty** (`nameCount: 0`; `extra` is `""`). `CadJsonInfo` has no colour, layer, material or visible-through fields, and no module-level name/colour/layer export exists (`Object.keys(m)` name/colour/layer filter matches only unrelated `medMeshNames`, `readMedNamed`, `boundaryLayer`, `colorize`, `graphPartitionerNames`, `dataRename` — MED/mesh-data functions). `readMeshSelective("/hl.step", { format: "step", info: true, cadRead: { heal: true, sewTolerance: 0 } })` on `block.stp` works but yields only the heal counters in `JSON.parse(info.extra).heal` (`healed: true, fixed: true, sew_tolerance: 7.0710681512767314e-05, free_edges_before: 0, free_edges_after: 0, multiple_edges: 0, degenerated: 0`) — no names, colours or layers and no self-intersection or hidden-line output. **What would change our mind:** a meshio++ release whose `readMeshSelective`/`CadJsonInfo` (or a new facts function) returns non-empty STEP/IGES entity names and colour/layer/material records, or a hidden-line/exact-self-intersection result; re-run the probe script on the bumped full artifact, then ship a second pass that upgrades the tree/colours the way the deferred assembly/colour reads do. Until then the general OpenCASCADE route is out of scope (two kernels editing one shape).

- **Whole families red in the current manifest.** Nothing in them is reachable today, so no feature is proposed on top of them:
  - `BOPAlgo_*`: including `CellsBuilder`, `MakePeriodic`, `ArgumentAnalyzer` and `RemoveFeatures`.
  - `Geom2dAPI_*`: 2D interpolation, intersection and projection.
  - `IGESCAFControl_*`: so IGES names and colours cannot be read.
  - `BinXCAFDrivers`.
  - `XCAFDoc_GeomTolerance`: so GD&T tolerance values are unreadable (dimensions and datums are readable and shipped as read-only PMI facts, tolerances only counted); see `AGENTS.md`'s XCAF read facts.

  Recorded by the [kernel capability review](#kernel-capability-review).

- **`ShapeFix_Face` / `ShapeFix_Wire` / `ShapeFix_FixSmallFace` / `ShapeFix_FixSmallSolid` (B-rep repair).** Probed live (opencascade.js 1.1.1, 2026-10-25, `scripts/probe/examples/occt-shapefix.ts`). Call shapes: `ShapeFix_Face_2(face)` → `Perform()` → `Face()`; `ShapeFix_Wire_2(wire, face, prec)` → `Perform()`; `ShapeFix_FixSmallFace` and `ShapeFix_FixSmallSolid` have **no `_N` constructors, only the plain `new`** (`FixSmallFace`: `Init(shape)`/`Perform()`/`FixShape()`; `FixSmallSolid.Remove` takes 2 arguments). Results: on `daratech.stp` all five faces `check_brep_health` flags (`face-13/54/58/70/71`, `UnorientableShape`) stay invalid — `ShapeFix_Face.Perform()` returns `false` on each, `ShapeFix_Wire` reports nothing fixed, volume unchanged; fixing every face changes one face and still leaves five bad. On `piston.stp` `ShapeFix_FixSmallFace` leaves the 48 open-boundary edges and the face count untouched (`ShapeFix_Face` likewise). Control `bull.stp` is unchanged by every fixer (volume equal to 1e-8 relative, `FixSmallFace` BREP text identical), so the fixers are safe but inert here. `FixSmallSolid` was only constructed (no fixture contains a small solid). **Revive only** with a fixture where a fixer demonstrably clears a `check_brep_health` finding, or a build that binds `ShapeFix_Shell`/`ShapeFix_Shape`; `check_brep_health` stays facts-only. **Routed around 2026-12-19 by the shipped explicit rebuild export** (`rebuild_brep_from_surface`, B-rep Health **Rebuild valid solid…**; see `AGENTS.md`): it rebuilds a solid from a healed surface without these fixers, mostly faceted rather than analytic.
- **`BRepExtrema_SelfIntersection` (face self-intersection).** Probed live (opencascade.js 1.1.1, 2026-10-25, `scripts/probe/examples/occt-brep-health-facts.ts`): the prototype is empty and both `_1(tol)` and `_2(shape, tol)` constructors throw `Cannot construct … due to unbound types: 25BRepExtrema_ElementFilter`, so a box with a face pushed through the opposite face cannot be tested. **Revive only** with a build that binds `BRepExtrema_ElementFilter` (the self-built OCCT probe re-checks it). **Routed around 2026-12-12 by the shipped sampled self-intersection fact in `check_brep_health` (facts in `AGENTS.md`); this entry stays the record of the dead exact API.
- **Hidden-line removal through OCCT's own `HLRBRep_*` family.** Every class is red in this build: `HLRBRep_Algo`, `HLRBRep_PolyAlgo`, `HLRBRep_HLRToShape`, `HLRBRep_PolyHLRToShape`. `HLRAlgo_Projector` is green but is a low-level internal only reachable through them.

  **The narrow survivor, `HLRAppli_ReflectLines`, was probed and is not the way in either — and it is this file's canonical example of green-but-useless.** The binding genuinely works: the unsuffixed constructor takes a `TopoDS_Shape`, and `SetAxes`/`Perform`/`GetResult` are all bound and functional (249 ms on `bull.stp`, returning a non-null compound this codebase's own `enumerateEdges` reads as 25 edges). It was rejected on the *drawing*, which is only visible by looking at it: rendered side by side against a tessellation-derived silhouette of the same view, `GetResult()` produced the outer boundary and a few fragments while missing the part's circular holes and interior cutout entirely. `GetResult()` returns reflect lines only; sharp feature edges live behind `GetCompoundOf3dEdges(type, …)`, whose `type` argument is an `HLRBRep_TypeOfResultingEdge` — from the entirely-red family above — so calling it throws. The one filter that would make the kernel path competitive is unreachable.

  **What routed around it, and what that leaves.** `export_svg_silhouette` (`src/silhouetteEdges.ts`) and then `export_technical_drawing` (`src/hiddenLineRemoval.ts`) both ship on triangle adjacency, calling no OCCT hidden-line API at all — so hidden-line *drawings*, visible edges solid and occluded runs dashed, exist today for B-rep **and** mesh sources alike, which the kernel path never could have handled. A local sibling project, HCAD, independently arrived at the same shape. Dimensions are covered too: `exportTechnicalDrawingTool` projects every pinned measurement through the export's own view basis and returns `dimensionCount` — in SVG *and* on DXF's `DIMENSIONS` layer, tolerance bands included. Multi-view sheet layout shipped likewise (`export_drawing_sheet`/File ▸ Export Drawing Sheet…, several views at a shared scale with a title block, first- or third-angle projection — see `AGENTS.md`'s "Multi-view drawing sheets"). Nothing is currently tracked as unshipped from this Non-goal.

- **Glyph → `TopoDS_Shape` via OCCT fonts.** Every `Font_*` class is red: `Font_BRepFont`, `Font_BRepTextBuilder`, `Font_FTFont`, `Font_FTLibrary`, `Font_FontMgr`, `Font_SystemFont`, `Font_TextFormatter`. There is no path from a font file to a shape inside this build. **Re-opened 2026-10-31 and closed by a different route:** text is now outlined by the bundled OpenSCAD WASM with a shipped OFL font (`add_text` / Barlow Regular, see `CHANGELOG.md`), not by OCCT's `Font_*` family.

  **Narrowed twice, and this entry used to overstate itself.** It was titled "3D text, engraving, and embossing" — but engraving and embossing **ship**, as `wrap`'s `emboss`/`engrave` variants, and have nothing to do with fonts. And the text half is not kernel-blocked either, only *font*-blocked: outlines that arrive as SVG paths become ordinary sketch geometry — `svgImport.ts` composes ancestor `transform`s, `addSurfaceFromLines` accepts several disjoint loops forming one outer boundary plus its holes (a letter with a counter, e.g. an "O", builds as one holed face), `wrap` develops a holed profile onto a cylinder/cone (each hole cut out of the shell), and `import_svg` exposes the whole pipeline headlessly. The font choice is resolved too: `add_text` renders `text()` through the bundled OpenSCAD WASM with the shipped Barlow Regular (SIL OFL 1.1) font and imports the outlines through `import_svg`'s parser.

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

- **Interactive sketching with geometric constraints, as a replacement for the expression-driven forms** — **re-opened 2026-11-10 and shipped 2026-12-20 under a framing that kept the expression-driven forms as the source of truth** (constraints over the existing ops solved by PlaneGCS in the kernel worker, with click-to-place creation, viewer drag, trim/extend, dimensions and the reference-image underlay; see `doc/getting-started.md` and `CHANGELOG.md`). The original rejection stands against the *replacement* framing: the numeric profile and curve forms are **not** a degraded mouse — they accept parametric variable expressions (`L*2`, `R*cos(i*360/N)`) that a click-to-place tool cannot express, so replacing them with drawing would trade away a distinguishing capability for a familiar one. SketchForge, a dedicated sketch application, still has no constraint solver either — building the weak two-thirds of the feature is what was rejected.


- **Parametric part generators as kernel primitives (involute gears, thread forms, springs)** — rejected as *kernel geometry*. Standard parts are something this tool should mostly *source*, not author: `search_standard_parts`/`download_standard_part` fetch real, verified geometry from step.parts as ordinary STEP files the existing pipeline opens, and the interactive sidebar does the same. Authoring an involute tooth-flank generator in `occtOperations.ts` is modeling-application scope.

  **What survived the reframing:** the same shapes as *macros* — closed as the "bundled starter macro library" item (`spring`, `bolt-circle-flange`, `hex-bolt` in `macros/starter-library.json`, served when `libraryPath` is omitted). `addHelix` + `sweep` + `repeat` loops + degree trig already express a spring and a thread profile with no new kernel code — the gap was data and a path resolver, and step.parts will not hand you a spring at *your* wire diameter anyway. **Re-opened 2026-10-31 as sourced libraries, not kernel primitives, and closed by per-folder WASM staging:** declared `cadPreview.openscadLibraryPaths` folders get their own 256-file / 16 MB budget so BOSL2 and friends stage without the binary (see `CHANGELOG.md`).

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

- **A photoreal render workspace (lights, environments, PBR materials, image export)** — rejected; **a narrow slice re-opened** as presentation captures: recordings, with no material model — turntable, explode-opening and configuration-sweep recordings all shipped (see `CHANGELOG.md`), while the optional ambient-occlusion stills mode was not probed and stays dropped. The workspace itself stays rejected, recorded from the [SolidCraft review](#solidcraft-review). SolidCraft ships one as its own workspace. Here the viewer's job is to show geometry truthfully for inspection: Part colours, the theme palette and the display modes. `render_snapshot` already gives an agent images. A renderer would add a second material model that meshing, export and the BOM never read. What survived is the Named materials picker in the Parts panel (shipped), which has a consumer in mass. **Revive only** for a concrete downstream consumer of rendered images that `render_snapshot`'s display modes cannot serve.

- **Hosted, shared workspaces and an HTTP MCP transport** — rejected. ReOpenSCAD serves its MCP over HTTP, with the workspace URL itself granting edit access. This extension's MCP server is a local stdio process that reads and writes files the user already owns; a network listener would be a new attack surface with nothing local to gain. What survives: registering the server with VS Code (shipped — the MCP server-definition provider and the **Connect an agent…** snippets) and copyable client snippets. **Revive only** for a concrete embedding request that cannot spawn a process (for example, a KKSS deployment that runs the server remotely), with authentication designed in from the start. **Status 2026-10-31:** the embedding case this entry anticipated (a KKSS deployment that cannot spawn the server locally) is served on the KKSS side — its bearer-token, Host-checked HTTP meta server re-exposes these tools over loopback — so nothing is owed here and the rejection stands.

- **Slicing, printer hand-off, supplier ordering and robot-description export** — rejected. text-to-cad ships skills that slice with OrcaSlicer, open Bambu Studio, preflight a SendCutSend order and write URDF/SDF. These are manufacturing and robotics execution, outside a tool for previewing, inspecting and preparing models. What survives is the fact-only analysis these skills start from: the printability facts report (shipped as `check_printability` and the Advanced ▸ Analysis **Printability** panel) and draft and undercut analysis (shipped as `check_draft` and the **Draft** panel). **Revive only** if a downstream tool needs a file format this extension cannot already export (3MF export and host boundary reading already ship).

- **An in-viewer OpenSCAD editor with live re-evaluation** — rejected. ReOpenSCAD's workbench is a text area with syntax highlighting and live preview; here, VS Code is the editor and the viewer opens beside it. What survives: the Customizer panel (shipped), include tracking (shipped) so a saved edit reloads promptly, and structured diagnostics (shipped). **Revive only** if the side-by-side workflow turns out to be unworkable in practice.

- **Gmsh `occ.healShapes` as a pre-mesh repair for imported B-reps.** *Routes around it:* the shipped explicit rebuild export (meshio++'s OpenCASCADE facts route was probed 2026-12-19 and failed — see [Kernel-blocked](#kernel-blocked)) (`rebuild_brep_from_surface`); row 3 of the [gmsh-wasm checklist](#gmsh-wasm-upstream) was triaged on native Gmsh 4.15.2 and fails there too. The entry as probed: Probed live (gmsh-wasm 0.3.0, 2026-10-17): on `block.stp` it is harmless but changes the mesh (1 282 → 1 247 tets, same volume 60, 6 faces before and after); on `daratech.stp` — the model that fails 3D meshing with `PLC Error: A segment and a facet intersect` — `removeAllDuplicates` + `healShapes` **deletes the volume** (1 volume → 0, 175 faces unchanged), so "meshing succeeds" is an empty mesh (0 tets). fTetWild remains the answer for dirty input. **Revive only** with a newer Gmsh build where a healed `daratech.stp` meshes to its true volume. Re-checked 2026-10-19 on gmsh-wasm 0.4.0 (same Gmsh commit) and 2026-12-15 natively: `daratech.stp` still goes 1 volume → 0.

- **Hex-dominant (gmsh type 140) Kratos MDPA export.** *Routes around it:* swept hexahedral meshes shipped as `Part.meshSwept` for sweepable solids, and row 2 of the [gmsh-wasm checklist](#gmsh-wasm-upstream), triaged natively 2026-12-15 (throws there too). The entry as probed: Probed live (gmsh-wasm 0.3.0, 2026-10-17, `block.stp`, `Algorithm3D` 9 + `Recombine3DAll`, size 1): the mesh holds tet4 (26.22 volume), hex8 (33.31, all consistently oriented) and 4-node type-140 cells. The 140 cells' faces all mate with tet/140 faces and each hex quad is covered by exactly two of their triangles, so they look like tetrahedra — but no reading of them closes the volume to the model's 60: as tets with signed volume they sum to +1.20 (60.73 total), by absolute value 3.85 (63.4 total), and their orientations are mixed (2.52 positive, 1.33 negative). A conformal export (140 as tets, hexes cut into 12 tets about a centroid, quads split along the neighbours' diagonal) was built and measured at volume 63.48 with 384 faces shared by three or more cells, so it was reverted. `getElementProperties(140)` still throws, so the node layout cannot be confirmed. The explicit refusal in `collectCells` stays. **Revive only** with documented type-140 geometry (a newer Gmsh, or the element's node layout from upstream) that closes the volume. Re-checked 2026-10-19 on gmsh-wasm 0.4.0 (same Gmsh commit) and 2026-12-15 natively: `getElementProperties(140)` still throws.

- **Area-only small-detail edge suppression** — rejected as the criterion (the straight-only, extent-guarded narrowing shipped as View ▸ **Hide detail edges**; see `CHANGELOG.md` and `AGENTS.md`). Probed 2026-12-14 (`occt-detail-edges.ts`): hiding every edge whose smaller adjacent face is under a τ·diag² threshold also hides drilled-hole rims (4pinplug 13, as1_pe 84, gear 32 circular edges at τ=1e-2) and edges of large-extent faces (bull.stp 53, gear 72), on every fixture where it removes anything. **Revive only** with a criterion that provably excludes both classes on spline-bodied models too, with fixture evidence at the gate's thresholds.
