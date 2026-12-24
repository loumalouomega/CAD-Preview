# Roadmap

Candidate features for future CAD-Preview releases, prioritized by value versus effort given what the extension already ships:

- **Host WASM kernels and native-speed modules,** running in one forked child process (`src/kernelWorker.ts`): OCCT (through `opencascade.js`), Gmsh, meshio++, fTetWild, MMG, OpenSCAD (bundled OpenSCAD WASM; a user-installed `openscad` binary is the fallback, not a prerequisite), PlaneGCS (`@salusoft89/planegcs` for 2D sketch constraints), `manifold-3d` (mesh booleans/holes), and `crates/cad-core` (Rust/WASM host kernels for hot triangle, STL, facet-merge, ray-grid and plane-clip paths).
- **The rest of the pipeline:** a full picking/selection pipeline in the webview, a seven-sidecar persistence model, a shared token/recipe UI layer, and an MCP server (140+ tools) mirroring the pipeline headless.

Many high-value features are cheap precisely because that infrastructure exists.

This page is aspirational, not a release commitment — items may be re-ordered, re-scoped, or dropped. Effort is a rough order of magnitude including implementation, documentation and focused verification: **S** (a day or two), **M** (roughly a week), **L** (multi-week). Estimates assume the stated dependencies hold; a short wiring change can still require substantial verification.

**Planning review: 2026-12-21.** Every open item was re-checked against the tree at 4.9.0 (after constrained 2D sketches, multilingual UI, MCP App inline preview, physics-calibrated size presets, B-rep repair by refit, checking-only kinematic poses/joints/sweeps, meshio++ 21.3 scan/repair/deformation ops, meshio++/3MF boundary parity, and expanded `cad-core` Rust/WASM kernels all shipped). Remaining items were clarified against current code, historical verification-debt narratives were condensed into a grouped status summary, section numbering gaps left by closed probes were renumbered gaplessly, and new candidate items were admitted across sections 1–5. Heading anchors are unchanged, so name-based links survive the renumbering. Previous full reviews: 2026-12-16 (4.1.0) and 2026-09-24. **Added 2026-12-23:** the [FreeCAD review](#freecad-review) admitted 2.3–2.13 and reopened section 3 (3.1–3.4), and its second pass admitted 2.14–2.23. The [SALOME review](#salome-review) of the same day admitted 2.24–2.31 and 3.5–3.6, and its second pass admitted 2.32–2.33 and 3.7–3.8. [Ideas of our own](#own-ideas-review) admitted 2.34–2.36. The [second ElmerStudio, PrePoMax and SimWB review](#solver-apps-review) admitted 2.37–2.43 and 4.3–4.4. No existing ID changed.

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

### FreeCAD review — 2026-12-23 {#freecad-review}

Read [FreeCAD](https://github.com/FreeCAD/FreeCAD) at `85822bc` (LGPL-2.1-or-later) and the community [FreeCAD-library](https://github.com/FreeCAD/FreeCAD-library) at `abe9eaf`, module by module, against this repository at 4.9.0. FreeCAD was not built or run. One probe was run: `opencascade.js` 1.1.1, outside the repository, on the shapes stored in the library's documents. Ideas and file formats transfer; no FreeCAD code is proposed for copying.

| Source evidence | Opportunity here |
| --- | --- |
| A `.FCStd` file is a zip holding `Document.xml` and one `.brp` per shape | [Open FreeCAD documents](#open-freecad-documents) (2.3) |
| `TechDraw/TechDrawTools/TaskHoleShaftFit.py` | [ISO 286 fits](#iso-286-fits) (2.4) |
| `TechDraw/App/DrawViewBalloon.h`, `DrawBrokenView.h`, `DrawWeldSymbol.h`; `TechDraw/Gui/TaskSurfaceFinishSymbols.cpp` | [Balloons and parts list](#sheet-balloons) (2.5), [broken views](#broken-views) (2.6), [weld and surface-finish symbols](#sheet-symbols) (2.7) |
| `Sketcher/App/SketchAnalysis.h` | [Sketch check for missing constraints](#sketch-missing-constraints) (2.8) |
| `BIM/Presets/profiles.csv`: 1,268 named sections | [Standard steel sections](#standard-steel-sections) (2.9) |
| `Spreadsheet` and `App::VarSet` objects drive dimensions; 568 library documents carry a spreadsheet | [Import variables](#import-variables) (2.10) |
| `Draft/draftobjects/patharray.py` | [Pattern along a path](#pattern-along-a-path) (2.11) |
| FreeCAD-library: 3,237 documents plus about 2,900 STEP files | [FreeCAD parts library](#freecad-parts-library) (2.12) and [author and licence per Part](#part-provenance) (2.13) |
| `Fem::FemAnalysis` stores each support as a face reference | [FreeCAD FEM set-ups](#freecad-fem-setups) (3.1) |
| `App/ElementMap.cpp`, `App/MappedName.cpp`: element names derived from modelling history | [History-derived references](#history-derived-references) (3.2) |
| `BIM/importers/importIFC.py`, `BIM/nativeifc/` | [Open IFC](#open-ifc) (3.3) |
| `Surface/App/Blending/BlendCurve.cpp` | [Curvature-continuous blend curves](#blend-curves) (3.4) |
| `Assembly/JointObject.py`: thirteen joint types over a constraint solver | Evidence for the open scope decision in [Kinematic mates](#kinematic-mates-and-pose-sweeps) (6.2); no new item |

**Probe result (2026-12-23).** All 3,237 library documents opened as zips. Taking the largest shape from each, 3,219 of 3,219 loaded through `BRepTools.Read_2`, the call the `.brep` route already uses, across FreeCAD versions 0.14 to 1.1. Eight documents store only empty shapes and ten were skipped because the shape exceeded 6 MB. Every non-empty shape is headed `CASCADE Topology V1`.

**Already covered here, so not proposed:** scan deviation, mesh segmentation and primitive fitting, defeaturing, box/cylinder refinement regions, transfinite meshing, section and detail views, sheet-metal unfolding, configurations and constraint solving (which already uses FreeCAD's PlaneGCS). **Considered and not adopted:** CAM toolpaths and robot simulation (manufacturing execution, see [Rejected scope](#rejected-scope)), and re-running FreeCAD's own feature history (it needs FreeCAD itself).

**Second pass (2026-12-23).** The same two revisions, read again through every menu command FreeCAD's workbenches register, then its part modelling, drawing extensions, assembly views and building tools. Each idea was checked against this repository's code before it was admitted; nothing further was run.

| Source evidence | Opportunity here |
| --- | --- |
| `PartDesign/App/FeaturePad.cpp`, `FeaturePipe.cpp` | [Extrude both ways, with taper](#extrude-both-ways) (2.14), [sweep along several edges](#multi-edge-sweep) (2.15) |
| `Sketcher/App/SketchObject.cpp`: external geometry | [Model edges in a sketch](#sketch-model-edges) (2.16) |
| `Draft/draftobjects/pointarray.py` | [Pattern at picked points](#pattern-at-points) (2.17) |
| `BIM/ArchTruss.py` | [Joints with three or more members](#multi-member-joints) (2.18) |
| `TechDraw/Gui/CommandExtensionDims.cpp`, `TechDraw/App/DrawComplexSection.cpp`, `TechDraw/PAT/`, `TechDraw/Gui/PagePrinter.h` | [Dimension chains](#sheet-dimension-chains) (2.19), [stepped sections](#stepped-sections) (2.20), [section hatching](#section-hatching) (2.21), [PDF sheets](#sheet-pdf) (2.23) |
| `Assembly/CommandCreateView.py` | [Exploded view on a sheet](#exploded-sheet-view) (2.22) |

**Already shipped, so not proposed:** stepping through overlapping picks, named views, the exploded-view preview, switching edits off, extrude to a face, hole callouts with centre marks, and unit suffixes in expressions. **Considered and not adopted:** cutting plans for sheet and bar stock (manufacturing execution) and a material-cost column in the parts list (outside this tool's engineering scope).

### SALOME review — 2026-12-23 {#salome-review}

Read the public [SALOME](https://github.com/SalomePlatform) modules for geometry and meshing against this repository at 4.9.0: GEOM at `eda1cc9`, SHAPER at `a27c069`, SMESH at `0caf79e` and `top_ii_vol` at `4624ffa`. This was source and documentation reading plus keyword searches here; SALOME was not built or run, and no probe was run. SALOME is LGPL-2.1-or-later. Ideas and file formats transfer; no SALOME code is proposed for copying.

| Source evidence | Opportunity here |
| --- | --- |
| GEOM `check_compound_of_blocks.doc`, `propagate_operation.doc` | [Hex-readiness check](#hex-readiness) (2.24) |
| GEOM `creating_divideddisk.doc`, `creating_dividedcylinder.doc`: square and hexagonal patterns | [Disks and cylinders divided for hexahedra](#divided-cylinders) (2.25) |
| GEOM `creating_pipetshape.doc` | [Pipe tee with chamfer or fillet](#pipe-tee) (2.26) |
| SHAPER macro `pipeNetwork`: a text file of nodes, connections and bends | [Pipe network from a table](#pipe-network) (2.27) |
| GEOM `transfer_data.doc`: names and materials copied to matching sub-shapes | [Keep Parts when the model file is revised](#parts-on-revision) (2.28) |
| SHAPER `sketchDrawer.rst` | [Editable sketch from a flat face](#sketch-from-face) (2.29) |
| GEOM `archimede.doc` | [Waterline and displaced volume](#waterline) (2.30) |
| SHAPER `FiltersPlugin`: `RelativeToSolid`, `OppositeToEdge` | [Select by solid and by opposite edge](#select-by-solid) (2.31) |
| GEOM `src/XAO`, SHAPER's XAO import and export | [Open and export XAO](#open-xao) (3.5) |
| `top_ii_vol`: volume meshes from `.xyz` terrain points | [Terrain surface from a point grid](#terrain-surface) (3.6) |

**Already covered here, so not proposed:** a shared mesh across touching solids (`conformal`), structured and swept hexahedra, mid-surfaces, defeaturing, merging same-domain faces, flow-volume extraction, interface detection, rule-defined Parts and surface reconstruction from points. **Considered and not adopted:** outlines recognised from a photograph (SALOME's own documentation calls it not fully operational), macro-block 2D meshing (`MacMesh`; structured Parts cover the common cases), and values stored on faces and edges (loads and results belong to the sibling extension).

**Second pass (2026-12-23).** The remaining GEOM, SHAPER and SMESH operations were read, together with HexaBlock at `a3e8d28`. Each idea was checked against this repository's code before it was listed. Again nothing was run.

| Source evidence | Opportunity here |
| --- | --- |
| SMESH `prism_3d_algo.rst`: stacks of prisms, sides split lengthways | [Swept hexahedra through a stack of solids](#stacked-sweeps) (2.32) |
| GEOM `shape_statistics_operation.doc` | [Chart of feature sizes](#size-chart) (2.33) |
| SMESH `use_existing_algos.rst` | [Mesh a part to match an existing mesh](#match-existing-mesh) (3.7) |
| HexaBlock `block_method.rst`, `intro_association.rst` | [Fit a block model to curved geometry](#fitted-blocks) (3.8) |

Wrapping a profile onto a cylinder already ships. **Also set aside:** reducing a study to the objects a result needs (the edit history already warns which later edits mention what is being removed), and all-quadrilateral meshing along a face's centre line.

### Own ideas — 2026-12-23 {#own-ideas-review}

These came from reading the existing tools together with the KKSS and Mesh roadmaps, not from another program. No probe was run. The common gap is that many checks answer once and are then forgotten.

| Gap found here | Item |
| --- | --- |
| Checks are not saved with the model, and pinned values are frozen | [Design rules that stay with the model](#saved-design-rules) (2.34) |
| A sweep row does not say when an operation was skipped | [Find how far a variable can go](#variable-range) (2.35) |
| A failed fillet does not say which size or edge is the problem | [Offer a fillet or chamfer size that works](#working-fillet-size) (2.36) |

### Second ElmerStudio, PrePoMax and SimWB review — 2026-12-23 {#solver-apps-review}

Second look at the three programs, limited to what is new or was missed before, against this repository at 4.9.0: PrePoMax at `d93bd03`, SimWB at `6667701` and ElmerStudio at `66295c7`. This was source and documentation reading plus keyword searches here. None of the programs was run, and no probe was run. All three are GPL. Ideas transfer; no code is proposed for copying.

| Source evidence | Opportunity here |
| --- | --- |
| SimWB `simwb/qt/facepatch.py`: rectangle, circle or polygon drawn on a flat face | [Draw a load area on a face](#face-load-area) (2.37) |
| PrePoMax `CaeMesh/Meshing/`: submapped and ring faces | [Structured quads on stepped and ring-shaped faces](#stepped-structured-faces) (2.38) |
| PrePoMax `GmshMirrorDetector` | [Mirror-symmetric mesh for a symmetric part](#mirror-symmetric-mesh) (2.39) |
| SimWB `docs/MESHING_GUIDE.md`: edge refinement with a cell limit | [Refine an edge or face within an element limit](#refine-within-limit) (2.40) |
| SimWB `simwb/localgeom.py`: layers at most half the local thickness | [Check that wall layers fit before meshing](#wall-layers-fit) (2.41) |
| PrePoMax `CaeMesh/ExplodedView/DirectionalDisassemblyPlanner.cs` | [Can these parts come apart?](#parts-come-apart) (2.42) |
| SimWB topology optimisation: keep-solid and keep-empty shapes | [Mark keep and keep-empty regions for optimisation](#keep-regions) (2.43) |
| QuadWild-BiMDF 0.0.2 (GPL-3.0), used by PrePoMax | [Quads that follow the shape](#shape-following-quads) (4.3) |
| HiGHS 1.16.0 (MIT), used by PrePoMax to choose edge counts | [Edge divisions that agree across a whole part](#matching-edge-divisions) (4.4) |
| PrePoMax `CadOperationHistory` | More evidence for [Entity references from modelling history](#history-derived-references) (3.2) |
| PrePoMax ships OCCT 8.0.1 beside OCCT 7.7.0 | More evidence for [Self-built OCCT WASM](#self-built-occt-wasm) (6.1) |

**Already covered here, so not proposed:** wake regions, narrow-gap sizing, a mesh size and memory estimate, layered wall meshes, consistent counts inside a structured Part, laying a face flat, and axes taken from round features. **Considered and not adopted:** element sizes that differ by direction on curved faces (PrePoMax patches Gmsh for it, and this extension uses an unpatched build), thickening a shell mesh into solids (the mid-surface workflow goes the other way), and repair with a preview (the OCCT repair calls it needs are [kernel-blocked](#kernel-blocked)).

### What the GPL-3.0 relicense unlocks {#relicense-unlocks}

CAD-Preview moved from `GPL-2.0-or-later` to `GPL-3.0-or-later` on 2026-09-24. Besides the OpenSCAD port it was made for, this admits Apache-2.0 dependencies: `manifold-3d` shipped for mesh booleans/holes (`three-bvh-csg` remains the fallback), and `draco3d` shipped with compressed glTF. It does **not** admit AGPL code, so TetGen stays rejected. Every new bundled dependency still gets the licence check the Definition of done asks for.

## Open items

### Suggested implementation sequence

| Wave | Outcome | Start with | Exit signal |
| --- | --- | --- | --- |
| Upkeep (1.1–1.4) | The base stays honest, verified and doc-synced | Parts emptied by a second save (1.2), then Parts lost after a scale and split (1.3) and the export overflow (1.4); verification-debt burn-down (1.1, 10 open claims) | The three defects each have a regression test; verification debt stays ratcheted and drops only by closure |
| Ready product work (2.1–2.43) | High-value user & agent workflows on shipped kernels | Cantilever cross-repo check (2.1); additional UI locales (2.2); open FreeCAD documents (2.3), then its dependents (2.10, 2.12); drawing-sheet items (2.4–2.7, 2.19–2.23) in any order; extrude both ways (2.14) and picked-point patterns (2.17) as short modelling wins; frame joints (2.18) with standard sections (2.9); hex-readiness check (2.24), then the shapes it verifies (2.25, 2.26); Parts on a revised file (2.28); chart of feature sizes (2.33) as a short win; swept stacks (2.32) after 2.24; variable range (2.35), then a working fillet size (2.36), which can reuse its search; saved design rules (2.34); load areas on a face (2.37), because every load and support benefits; wall layers that fit (2.41) as a short win; structured stepped and ring faces (2.38) after 2.24 | Each ships with unit/smoke/webview coverage and MCP + interactive parity |
| Geometry & meshing probes (3.1–3.8, 4.2–4.4) | Decide the hypotheses from the FreeCAD, SALOME and second PrePoMax reviews; track failed probes with revival gates | History-derived references (3.2), because every stored reference benefits; FreeCAD FEM set-ups (3.1) after 2.3; XAO (3.5), because KKSS needs it to bring in SALOME studies; matching an existing mesh (3.7) before fitted blocks (3.8), which is the larger bet; edge divisions that agree (4.4) before quads that follow the shape (4.3), which needs a new WASM build; quality-driven local repair loop (4.2, failed) | Each probe passes its discriminating gate and moves to Section 2 or Non-goals |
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

#### 1.2 Saving a model twice empties its Parts {#save-rebind-replays-baked-ops}

*Area: Geometry. Effort: S.*

- **Symptom:** the second `save_model` on a B-rep file silently drops every id from Parts, annotations and layers whose geometry the saved ops moved. The first save is correct.
- **Reproduction (at `bc2ee26`, headless):** on `examples/STP/block.stp`, give a Part `face-0`, `face-1` and `face-2`. Apply a `translate` by `[5, 0, 0]` and call `save_model`: the Part keeps its three faces. Apply the same `translate` and save again: the Part has no faces. The tool reports no warning about it.
- **Likely cause:** `save_model` (`src/mcpTools.ts`) and the viewer's save (`src/provider.ts`) pass the full op list to `rebindPartsAcrossSave` together with the pre-save bytes, which already contain the ops saved earlier. Those ops are applied a second time, so no old signature matches. The viewer path was read, not run.
- **Fix direction:** pass only the ops after the previous `bakedThrough` watermark for the old side.
- **Done when:** a test saves twice through both paths and the Part keeps its faces.

#### 1.3 A non-uniform scale followed by a split loses volume Parts {#nonuniform-scale-split-parts}

*Area: Geometry, Meshing. Effort: S–M.*

- **Symptom:** the exported mesh has no SubModelParts, and `export_mesh` returns no warning.
- **Reproduction (at `bc2ee26`, headless):** on `examples/STP/block.stp`, apply `scale` with factors `[6, 1, 1]` about the origin, then `splitByPlane` at `x = 0` keeping both sides. Name `solid-0` and `solid-1` as two Parts and export `mdpaElements`: neither Part is in the file. The split reports both solids.
- **What works:** the split alone, the non-uniform scale alone, a uniform scale or a translation before the split, and the scale after the split all keep both Parts.
- **Not yet known:** why. Start by checking how the volume Parts resolve against the solids of a `BRepBuilderAPI_GTransform` result after a split.
- **Done when:** the case above exports both SubModelParts, and a volume Part that cannot be resolved is named in the export warnings.

#### 1.4 MDPA export overflows the call stack on a large Part {#mdpa-export-stack-overflow}

*Area: Formats. Effort: S.*

- **Symptom:** the export fails with `Maximum call stack size exceeded`.
- **Reproduction (at `bc2ee26`):** call `writeMdpa` with one group of 150,000 node tags. 100,000 succeeds.
- **Likely cause:** `writeMdpa` (`src/mdpaWriter.ts`) still spreads `writeSubModelPartBlock(...)` into `lines.push` for each group, while the other blocks use `pushAll`.
- **Done when:** a test writes a Part with several hundred thousand entries.

### 2. Ready product work {#tier-1-—-ready-product-work}

*Admission: no kernel unknown remains. Either a probe passed and its call shapes are in `AGENTS.md`, or the work only reuses shipped machinery. The estimate is firm.*

| ID | Item | Area | Effort | Depends on |
| --- | --- | --- | --- | --- |
| 2.1 | [Canonical worked example for the simulation tutorial](#canonical-worked-example-for-the-simulation-tutorial) | Ecosystem | S | VSCode-MDPA-Preview + KKSS |
| 2.2 | [Additional UI locales beyond Spanish](#additional-ui-locales) | Interface, Platform | S / locale | Shipped l10n gates |
| 2.3 | [Open FreeCAD documents](#open-freecad-documents) | Formats | M | Shipped `.brep` route |
| 2.4 | [ISO 286 hole and shaft fits](#iso-286-fits) | Drawings | S | — |
| 2.5 | [Balloons and parts list on drawing sheets](#sheet-balloons) | Drawings | S–M | Shipped BOM |
| 2.6 | [Broken views for long parts](#broken-views) | Drawings | M | — |
| 2.7 | [Weld and surface-finish symbols](#sheet-symbols) | Drawings | M | — |
| 2.8 | [Sketch check for missing constraints](#sketch-missing-constraints) | Geometry | S | Shipped sketch constraints |
| 2.9 | [Standard steel sections for frames](#standard-steel-sections) | Geometry | M | Shipped `frameMembers` |
| 2.10 | [Import variables from a table](#import-variables) | Interface | S | 2.3 for the FreeCAD half |
| 2.11 | [Pattern along a path](#pattern-along-a-path) | Geometry | S | — |
| 2.12 | [FreeCAD parts library as a second source](#freecad-parts-library) | Ecosystem | M | 2.13; 2.3 for documents without STEP |
| 2.13 | [Author and licence per Part](#part-provenance) | Ecosystem | S | — |
| 2.14 | [Extrude both ways, with taper](#extrude-both-ways) | Geometry | S | — |
| 2.15 | [Sweep along several connected edges](#multi-edge-sweep) | Geometry | M | — |
| 2.16 | [Use model edges in a sketch](#sketch-model-edges) | Geometry | M | Shipped sketch constraints; 3.2 improves it |
| 2.17 | [Pattern at picked points](#pattern-at-points) | Geometry | S | — |
| 2.18 | [Frames and trusses with three or more members at a joint](#multi-member-joints) | Geometry | M | Shipped `frameMembers`; pairs with 2.9 |
| 2.19 | [Chain, baseline and coordinate dimensions](#sheet-dimension-chains) | Drawings | S–M | — |
| 2.20 | [Stepped section views](#stepped-sections) | Drawings | M | Shipped section views |
| 2.21 | [Section hatching by material and Part](#section-hatching) | Drawings | S | — |
| 2.22 | [Exploded assembly view on a sheet](#exploded-sheet-view) | Drawings | M | 2.5 for balloons |
| 2.23 | [Save drawing sheets as PDF](#sheet-pdf) | Drawings | S | — |
| 2.24 | [Hex-readiness check](#hex-readiness) | Meshing | M | Shipped structured and swept Parts |
| 2.25 | [Disks and cylinders divided for hexahedra](#divided-cylinders) | Geometry, Meshing | M | 2.24 to verify the result |
| 2.26 | [Pipe tee with chamfer or fillet](#pipe-tee) | Geometry | M | 2.24 for the later split into blocks |
| 2.27 | [Pipe network from a table](#pipe-network) | Geometry | M | 2.15 for runs with several legs |
| 2.28 | [Keep Parts when the model file is revised](#parts-on-revision) | Geometry, Ecosystem | M | Shipped rebinding |
| 2.29 | [Editable sketch from a flat face](#sketch-from-face) | Geometry | M | Shipped sketch constraints |
| 2.30 | [Waterline and displaced volume](#waterline) | Geometry | S–M | — |
| 2.31 | [Select by solid and by opposite edge](#select-by-solid) | Interface | S–M | Shipped selector rules |
| 2.32 | [Swept hexahedra through a stack of solids](#stacked-sweeps) | Meshing | M | 2.24 to find the stacks |
| 2.33 | [Chart of feature sizes](#size-chart) | Interface, Meshing | S | Shipped small-feature report |
| 2.34 | [Design rules that stay with the model](#saved-design-rules) | Interface, MCP | M | Shipped measurement checks |
| 2.35 | [Find how far a variable can go](#variable-range) | Modeling, MCP | S–M | Shipped variable sweep |
| 2.36 | [Offer a fillet or chamfer size that works](#working-fillet-size) | Modeling | S–M | Easier after 2.35 |
| 2.37 | [Draw a load area on a face](#face-load-area) | Geometry | M | Shipped face split |
| 2.38 | [Structured quads on stepped and ring-shaped faces](#stepped-structured-faces) | Meshing | M | 2.24 to find the faces |
| 2.39 | [Mirror-symmetric mesh for a symmetric part](#mirror-symmetric-mesh) | Meshing | M | Shipped symmetry search |
| 2.40 | [Refine an edge or face within an element limit](#refine-within-limit) | Meshing, MCP | S–M | Shipped mesh estimate |
| 2.41 | [Check that wall layers fit before meshing](#wall-layers-fit) | Meshing | S | Shipped prism layers |
| 2.42 | [Can these parts come apart?](#parts-come-apart) | Geometry | L, first step M | Feeds 2.22 |
| 2.43 | [Mark keep and keep-empty regions for optimisation](#keep-regions) | Ecosystem | S | Mesh “Keep or empty regions in topology optimisation” |

#### 2.1 Canonical worked example for the simulation tutorial {#canonical-worked-example-for-the-simulation-tutorial}

*Area: Ecosystem. Effort: S.*

- **Done so far:** [A cantilever beam](/tutorials/cantilever) — a 100 × 10 × 10 box, `FixedEnd` and `LoadFace` Parts, an optional steel density, and an MDPA export with a handoff manifest. `mcp:smoke` pins it on the live kernel: the beam's volume is exactly 10 000 mm³, and every node of each `SubModelPart` sits exactly on its end plane (x = −50 / +50).
- **What is left (S):** the cross-repository check — open the exported `.mdpa` and its handoff manifest in VSCode-MDPA-Preview, confirm both `FixedEnd` and `LoadFace` SubModelParts populate with matching node counts, and link KKSS's end-to-end tutorial to `/tutorials/cantilever`.
- **Parity:** already verified headless via `mcp:smoke`; the remaining step is the sibling extension check.
- **Done when:** the VSCode-MDPA-Preview check passes and KKSS's tutorial links to the page.

#### 2.2 Additional UI locales beyond Spanish {#additional-ui-locales}

*Area: Interface, Platform. Effort: S per locale.*

- **Done so far (2026-12-21):** French (`fr`) and German (`de`) VS Code manifest and host l10n catalogues shipped (`package.nls.fr.json`, `package.nls.de.json`, `l10n/bundle.l10n.fr.json`, `l10n/bundle.l10n.de.json`) and are gated by `src/l10n.test.ts` (zero missing keys or placeholder mismatches across `en`, `es`, `fr`, `de`).
- **What is left:** add `src/webviewStrings.fr.json` and `src/webviewStrings.de.json` (2,554 keys each, plus wire them into `src/webviewI18n.ts` and `src/webviewStrings.test.ts`) and a `test:webview` locale-switch clipping assertion.
- **Parity:** interactive VS Code manifest and host notifications/quick-picks are now localised in `es`/`fr`/`de`. MCP server tool messages and schemas stay English by contract.

#### 2.3 Open FreeCAD documents {#open-freecad-documents}

*Area: Formats. Effort: M.*

- **Outcome:** open a `.FCStd` file directly and see the parts its author left visible, with their names and colours, without installing FreeCAD.
- **Evidence today:** `fileRouter.ts` has no `fcstd` entry. The kernel question is settled: the [FreeCAD review](#freecad-review) loaded 3,219 of 3,219 stored shapes through the shipped `.brep` call. `fflate` and the zip-bomb limits in `preprocessArchive.ts` already exist.
- **First increment:** read `Document.xml` and `GuiDocument.xml`; show only visible, top-level results (a Body's final shape, not each Pad and Pocket under it); compose `App::Part` and `App::Link` placements; map `Label` to the tree name and `ShapeAppearance` (1.x) or `ShapeColor`/`DiffuseColor` (older) to colours.
- **Traps:** each feature stores its own shape, so loading every `.brp` would stack intermediate solids on top of the result. Length is always millimetres. Object names are unique, labels are not.
- **First test:** `data/examples/AssemblyExample.FCStd` from FreeCAD: thirteen source shapes, with all thirteen linked instances at its assembled position. Compare total volume with the STEP export of the same assembly.
- **Failure case:** a document with no stored shapes (eight in the library) says so by name. A linked external document that is missing is listed, never silently skipped. State plainly that feature history is not imported and cannot be edited.
- **Parity:** `load_model`, `list_workspace_models` and every B-rep tool inherit the route; `describe_capabilities` lists it. Read-only: `.FCStd` is never an export target.
- **Done when:** `npm run compat` opens a FreeCAD document from 0.15, 0.18 and 1.x, and edits persist to sidecars exactly as for STEP.

#### 2.4 ISO 286 hole and shaft fits {#iso-286-fits}

*Area: Drawings. Effort: S.*

- **Outcome:** type `H7` or `g6` instead of working out ± limits by hand.
- **Evidence today:** `check_tolerance`, pinned measurements and sheet dimensions accept a numeric band only (`toleranceBand.ts`); there is no fit table. FreeCAD's `TaskHoleShaftFit.py` shows the workflow: choose a pairing, read whether it is loose, snug or press.
- **First increment:** a pure table for the common classes, giving `plus` and `minus` from nominal size and class, plus the minimum and maximum clearance of a hole/shaft pair. Extend `ToleranceBand` so it can hold signed limits: `g6` lies entirely below nominal, and both fields must be ≥ 0 today.
- **First test:** Ø20 H7/g6 gives a hole of +0.021/0 and a shaft of −0.007/−0.020, so clearance runs from 0.007 to 0.041 mm.
- **Failure case:** an unknown class, or a size outside the table, is refused by name rather than rounded to a neighbour.
- **Parity:** `check_tolerance` and `pin_annotation` gain an optional `fit`; the sheet prints class and limits together.
- **Done when:** limits match the published standard for every admitted class at both ends of each size range.

#### 2.5 Balloons and parts list on drawing sheets {#sheet-balloons}

*Area: Drawings. Effort: S–M.*

- **Outcome:** an assembly sheet whose numbered balloons match its parts list.
- **Evidence today:** `generate_bom` produces one row per Part and `export_drawing_sheet` produces the views, but nothing connects them. FreeCAD has `DrawViewBalloon`.
- **First increment:** an optional parts-list block numbered in BOM order, and one leader per Part in one chosen view, placed with the existing hole-callout layout.
- **First test:** a three-Part assembly: balloon numbers equal BOM rows, no leaders cross, and SVG and DXF agree.
- **Failure case:** a Part hidden in the chosen view is reported and stays in the list without a balloon. A sheet with no Parts explains why there is no list.
- **Parity:** options on `export_drawing_sheet` and the sheet form.
- **Done when:** adding or renaming a Part and exporting again updates the list and balloons together.

#### 2.6 Broken views for long parts {#broken-views}

*Area: Drawings. Effort: M.*

- **Outcome:** draw a 6 m beam legibly by leaving out its uniform middle.
- **Evidence today:** sheets offer section and detail views (`drawingSection.ts`, `drawingDetail.ts`) but no break. FreeCAD has `DrawBrokenView`.
- **First increment:** one or more breaks along a view's horizontal or vertical axis, applied to the projected segments the way detail views already crop them, with break lines drawn at the gap.
- **First test:** a dimension across the break prints the true length, and the view takes the shortened width in the layout.
- **Failure case:** a break that crosses a hole or another feature warns and names it. Breaks that overlap, or remove the whole view, are refused.
- **Parity:** a per-view option on `export_drawing_sheet` and the sheet form.
- **Done when:** true dimensions hold in SVG and DXF, with one and two breaks.

#### 2.7 Weld and surface-finish symbols {#sheet-symbols}

*Area: Drawings. Effort: M.*

- **Outcome:** put a fillet-weld or Ra 3.2 symbol on a drawing where it applies.
- **Evidence today:** neither symbol exists here. FreeCAD offers both (`DrawWeldSymbol`, `TaskSurfaceFinishSymbols`).
- **First increment:** a small symbol set (fillet, square and V-groove welds; the basic, machined and as-is finish marks) anchored to an edge or face and stored as a new annotation kind.
- **First test:** a symbol keeps its anchor and text through save, reopen, SVG and DXF.
- **Failure case:** when an edit removes the anchor, the symbol is flagged as detached and left off the sheet with a warning, never moved to a nearby edge.
- **Parity:** `pin_annotation` gains the two kinds. The symbols are notes only: they do not affect mass, meshing or a solver case.
- **Done when:** the admitted symbols match ISO 2553 and ISO 21920-1 drawings side by side.

#### 2.8 Sketch check for missing constraints {#sketch-missing-constraints}

*Area: Geometry. Effort: S.*

- **Outcome:** find out why a profile that looks closed will not extrude.
- **Evidence today:** click-to-place sketching infers constraints for new entities, and `solve_sketch` reports degrees of freedom and conflicts. Nothing examines existing or imported geometry. FreeCAD's `SketchAnalysis` detects missing coincident, horizontal/vertical and equal constraints, plus degenerate geometry.
- **First increment:** a read-only report within a given tolerance: endpoint pairs that nearly touch, lines nearly on an axis, nearly equal lengths and radii, and zero-length curves. Each row offers the constraint that would fix it.
- **First test:** an imported DXF outline with one 0.01 mm gap reports exactly that pair; accepting the row closes it and the surface builds.
- **Failure case:** suggestions are never applied automatically, and one that would conflict with an existing constraint is marked as such.
- **Parity:** a dry-run mode on `solve_sketch` and a list in the Sketch panel.
- **Done when:** the gap, axis, equality and degenerate cases each have a fixture.

#### 2.9 Standard steel sections for frames {#standard-steel-sections}

*Area: Geometry. Effort: M.*

- **Outcome:** build a frame from IPE, HEA, UPN or round tube by name.
- **Evidence today:** `FrameSectionKind` is `tube`, `bar` or `angle`, so an I-beam cannot be described even in a caller's own library. FreeCAD's `profiles.csv` lists 1,268 sections, of which 493 are I/H, 168 round tube and 61 U.
- **First increment:** add the `i`, `u` and `round-tube` kinds to `frameMembers`, with their section properties, cut lists and handoff `sections`. Then import a CSV in FreeCAD's column layout as a profile library.
- **First test:** IPE 100 area and both second moments match published tables. State the difference caused by leaving out root fillets instead of hiding it.
- **Failure case:** a row with an unsupported class (T, slotted) is listed as skipped.
- **Parity:** `list_frame_profiles`, `frame_cut_list` and the Frame form read the same kinds. Bundling the table needs the LGPL notice; importing the user's copy does not.
- **Done when:** one frame using each new kind builds, meshes as beams and carries correct properties in the handoff manifest.

#### 2.10 Import variables from a table {#import-variables}

*Area: Interface. Effort: S.*

- **Outcome:** bring dimensions from a spreadsheet into the Variables panel.
- **Evidence today:** the panel exports CSV and JSON but imports neither. In the FreeCAD library, 568 of 3,237 documents carry a spreadsheet and 32 a `VarSet`.
- **First increment:** read `name, value, unit` rows from CSV with a preview of what is added, changed or left alone. Once 2.3 lands, offer a FreeCAD document's spreadsheet aliases and `VarSet` properties in the same preview.
- **First test:** `width, 2, in` becomes 50.8 mm, and an existing `width` shows its old and new values before anything is written.
- **Failure case:** reserved names, duplicates and formulas this evaluator cannot read are listed row by row. Imported values do not drive a FreeCAD shape, because its history is not re-run, and the preview says so.
- **Parity:** a headless import with the same preview, approval-gated like `set_variables`.
- **Done when:** export followed by import reproduces the same variables.

#### 2.11 Pattern along a path {#pattern-along-a-path}

*Area: Geometry. Effort: S.*

- **Outcome:** space bolts, ribs or posts evenly along a curve.
- **Evidence today:** `patternLinear` and `patternCircular` ship; FreeCAD's `patharray.py` adds a path.
- **First increment:** `patternPath`, taking target solids, connected path edges, a count or spacing, and whether copies turn with the path.
- **First test:** eleven copies along a quarter circle sit at equal arc length, checked against the exact positions.
- **Failure case:** disconnected edges, or a spacing longer than the path, are refused. Turning copies on a path with a sharp corner names the corner.
- **Parity:** a new `EditOp`, so MCP, macros and undo inherit it; it needs its `OP_PARAM_DOCS` entry.
- **Done when:** aligned and unaligned copies pass on a line, an arc and a spline.

#### 2.12 FreeCAD parts library as a second source {#freecad-parts-library}

*Area: Ecosystem. Effort: M.*

- **Outcome:** search motors, bearings, electronics and architectural parts alongside step.parts.
- **Evidence today:** Standard Parts searches step.parts only. FreeCAD-library is one public Git repository of about 2.9 GB with STEP beside many documents, in folders by family.
- **First increment:** a small generated index pinned to a library commit (path, family, size, SHA-256, author, licence), browsed in the existing panel, with single-file downloads that are checked against the index.
- **Licences:** the repository states CC-BY 3.0 for its content, yet 1,778 of 3,237 documents carry "All rights reserved" in their own metadata and twelve a non-commercial licence. Show both statements and warn when they disagree. Bundle no parts.
- **First test:** insert one STEP part offline from cache, with its author and licence recorded by 2.13.
- **Failure case:** a changed or missing file fails its checksum by name. No network reads as "could not check", never as "no matching parts".
- **Parity:** `search_standard_parts` and `download_standard_part` gain a `source`.
- **Done when:** both sources share one results list, and the index can be regenerated from a script.

#### 2.13 Author and licence per Part {#part-provenance}

*Area: Ecosystem. Effort: S.*

- **Outcome:** know who made each bought-in or downloaded part, and what you may do with it.
- **Evidence today:** Parts store geometry, role, material and density but no source. A downloaded part loses its origin on insertion.
- **First increment:** optional `source`, `author` and `licence` on a Part, filled in by Standard Parts and by STEP or FreeCAD headers, kept through rename and copy, and added to `generate_bom`, the preparation report and the handoff manifest.
- **First test:** insert a library part, rename it and export the BOM: its author and licence are still there.
- **Failure case:** missing data reads "unknown", never a default licence. Two sources that disagree are both shown.
- **Parity:** `set_part`, `get_state` and `generate_bom`. The extension reports what files state and gives no legal verdict.
- **Done when:** an older sidecar without the fields loads unchanged.

#### 2.14 Extrude both ways, with taper {#extrude-both-ways}

*Area: Geometry. Effort: S.*

- **Outcome:** extrude a sketch to both sides of its plane, and give moulded or cast walls their draft in the same step.
- **Evidence today:** `ExtrudeOp` takes one direction with a length or an end face. Two-sided parts need two operations and a union, and taper needs a separate `draft`. FreeCAD's Pad has both (`SideType`, `Length2`, `TaperAngle`).
- **First increment:** an optional second length and a **Symmetric** switch, then an optional taper angle per side. Confirm on the live kernel how the tapered wall is built before choosing the call.
- **First test:** a 20 × 20 mm square extruded 10 mm at 5° matches the frustum volume formula, and a symmetric extrusion has its centroid on the sketch plane.
- **Failure case:** a taper that would close the profile before the end is refused with the largest angle that works. Taper on an open or holed profile is refused until it is tested.
- **Parity:** optional fields on the existing `extrude` op, so MCP, scripts and undo inherit them; older sidecars replay unchanged.
- **Done when:** one-sided, symmetric, two-length and tapered extrusions each have a volume check.

#### 2.15 Sweep along several connected edges {#multi-edge-sweep}

*Area: Geometry. Effort: M.*

- **Outcome:** sweep a pipe or seal along a real route, not one edge at a time.
- **Evidence today:** `SweepOp.path` names a single edge. The kernel call behind it, `BRepOffsetAPI_MakePipe`, already takes a wire, and `rib` already accepts several spine edges. FreeCAD's pipe follows a chain of edges and offers corner choices (`FeaturePipe.cpp`: `Spine`, `Transition`).
- **First increment:** accept an ordered or unordered set of connected edges that meet smoothly. Sharp corners come second, with a mitred corner first.
- **First test:** a ring profile along line, arc, line gives section area times path length within 0.1%.
- **Failure case:** unconnected or branching edges are named and refused. Until corners are supported, a sharp corner is refused with its position, and a bend tighter than the profile is refused as self-intersecting.
- **Parity:** `path` accepts one id or several; rebinding must handle each edge separately.
- **Done when:** open and closed smooth routes replay after an upstream edit.

#### 2.16 Use model edges in a sketch {#sketch-model-edges}

*Area: Geometry. Effort: M.*

- **Outcome:** dimension a new sketch from the part it belongs to, and have it follow when the part changes.
- **Evidence today:** sketch constraints relate sketch entities to one another only, so a hole 10 mm from an edge must be typed as absolute coordinates. FreeCAD projects model edges into the sketch as fixed reference geometry (`SketchObject::addExternal`).
- **First increment:** project selected straight and circular edges onto the sketch plane as fixed, non-building reference geometry that constraints can use, and refresh them when the operations before the sketch change.
- **First test:** a hole held 10 mm from a block's edge stays 10 mm from it after the block is widened.
- **Failure case:** a reference edge that no longer exists is flagged and keeps its last position; it is never swapped for a nearby edge. A sketch cannot reference geometry made after it.
- **Parity:** `solve_sketch` accepts model-edge references and reports lost ones.
- **Done when:** line and circle references pass replay, reopen and lost-edge tests.

#### 2.17 Pattern at picked points {#pattern-at-points}

*Area: Geometry. Effort: S.*

- **Outcome:** put the same boss, hole or part at every point of an irregular layout.
- **Evidence today:** patterns are linear or circular. `addPoint` already creates points that a pattern could use. FreeCAD's `pointarray.py` copies an object to the vertices of a sketch or shape.
- **First increment:** `patternPoints`: target solids, a base point and a list of point ids or coordinates. Orientation stays fixed.
- **First test:** one drilled boss copied to seven sketch points lands on each within the kernel tolerance.
- **Failure case:** duplicate points are reported and used once. Copies that overlap each other are named, not silently merged.
- **Parity:** a new `EditOp` with its `OP_PARAM_DOCS` entry; variables can drive coordinates.
- **Done when:** moving a source point moves its copy on replay.

#### 2.18 Frames and trusses with three or more members at a joint {#multi-member-joints}

*Area: Geometry. Effort: M.*

- **Outcome:** build a truss, a braced frame or a table with a cross-rail.
- **Evidence today:** `frameMembers.ts` refuses any vertex where three or more members meet, because no single mitre plane exists. That rules out every truss. FreeCAD generates trusses from height, angle and slant type (`ArchTruss.py`).
- **First increment:** at such a joint, one member runs through and the others are cut back to its faces; the user can choose which. Then add a starter macro that draws the wireframe of a simple truss.
- **First test:** a triangulated truss builds with no overlapping solids, and its cut list matches lengths worked out by hand.
- **Failure case:** a member left with no length, or two cut members that still collide, is named at its joint. Gussets, welds and copes on round tube are out of scope and stated.
- **Parity:** the `frameMembers` op, `frame_cut_list` and the Frame form share the joint plan, as today.
- **Done when:** planar and spatial joints with three to six members pass, and the beam mesh still connects at each joint.

#### 2.19 Chain, baseline and coordinate dimensions {#sheet-dimension-chains}

*Area: Drawings. Effort: S–M.*

- **Outcome:** dimension a row of holes the way a workshop expects.
- **Evidence today:** sheet dimensions are placed one at a time, with no chain, baseline or coordinate form. FreeCAD offers all three (`TechDraw/Gui/CommandExtensionDims.cpp`).
- **First increment:** pick features in one view and choose chain, baseline or coordinates from an origin; the layout spaces the rows evenly.
- **First test:** a five-hole plate: the chain adds up to the overall length, and baseline and coordinate values agree with it.
- **Failure case:** text that cannot fit is moved outside with a leader, or reported. A chain that repeats the overall dimension marks one of them as reference.
- **Parity:** options on `export_drawing_sheet`, shared by SVG and DXF.
- **Done when:** all three forms pass on horizontal, vertical and angled rows.

#### 2.20 Stepped section views {#stepped-sections}

*Area: Drawings. Effort: M.*

- **Outcome:** show features that do not lie on one plane in a single section.
- **Evidence today:** `drawingSection.ts` cuts with one plane. FreeCAD's `DrawComplexSection` follows a stepped line and offers offset and aligned projection.
- **First increment:** a cutting line made of parallel steps, projected onto one plane, with the usual line and arrows in the parent view.
- **First test:** two holes on different centre lines both appear at full diameter, and the step itself draws no edge.
- **Failure case:** a cutting line that crosses itself or misses the part is refused. Aligned sections, where the line bends by an angle, come later and are refused until then.
- **Parity:** a list of points in place of a plane on `export_drawing_sheet`.
- **Done when:** hatching, hidden edges and dimensions are right on both sides of a step.

#### 2.21 Section hatching by material and Part {#section-hatching}

*Area: Drawings. Effort: S.*

- **Outcome:** tell neighbouring parts, and their materials, apart in an assembly section.
- **Evidence today:** every cut face gets the same lines: `drawingSheet.ts` fixes them at 45° and 1.5 mm. FreeCAD reads standard `.PAT` pattern files.
- **First increment:** give neighbouring Parts different angles or spacing, then a few original patterns chosen by the Part's material. Later, read a `.PAT` file the user selects.
- **First test:** a section through a bolt, washer and plate shows three distinguishable hatches, identical in SVG and DXF.
- **Failure case:** an unknown material keeps the plain hatch. A pattern too dense for the paper scale is widened and reported.
- **Parity:** `export_drawing_sheet` option; default sheets stay byte-identical.
- **Done when:** neighbouring Parts never share a hatch on the compat assemblies.

#### 2.22 Exploded assembly view on a sheet {#exploded-sheet-view}

*Area: Drawings. Effort: M.*

- **Outcome:** an assembly drawing that shows how the parts go together.
- **Evidence today:** the viewer can preview and record an exploded view, but only by one overall factor, and `explode` as an edit really moves the solids. Sheets cannot show either form without changing the model. FreeCAD stores exploded views as separate steps with lines back to the assembled position (`Assembly/CommandCreateView.py`).
- **First increment:** store named steps, each moving chosen Parts along a direction, and let a sheet view use one, with trail lines.
- **First test:** a bolted joint in two steps: each trail line ends at the assembled position, and the model's volume and mass are unchanged.
- **Failure case:** a step naming a deleted Part is skipped and reported.
- **Parity:** named steps are saved and listed like named poses; `export_drawing_sheet` accepts one.
- **Done when:** balloons from 2.5 follow the exploded Parts.

#### 2.23 Save drawing sheets as PDF {#sheet-pdf}

*Area: Drawings. Effort: S.*

- **Outcome:** send a drawing to someone who cannot open SVG or DXF.
- **Evidence today:** sheets export to SVG and DXF only. FreeCAD writes PDF directly.
- **First increment:** convert the finished sheet SVG to a vector PDF at true paper size, in the extension host. Choose a library whose licence is compatible with GPL-3.0-or-later and that needs no network or browser.
- **First test:** an A3 sheet at 1:1: the page is 420 × 297 mm, and a 100 mm edge measures 100 mm.
- **Failure case:** characters the embedded font lacks are named, not dropped. The export fails rather than turn the drawing into an image.
- **Parity:** `export_drawing_sheet` gains a PDF format.
- **Done when:** every sheet template round-trips its text and line weights, and repeated exports are identical.

#### 2.24 Hex-readiness check {#hex-readiness}

*Area: Meshing. Effort: M.*

- **Outcome:** know before meshing which solids can take structured hexahedra, and why the others cannot.
- **Evidence today:** a structured Part that does not fit fails when the mesh is generated, with a message such as `Surface 1 is transfinite but has 16 corners`. GEOM checks this on the geometry: each solid needs six four-sided faces, and solids may touch only through whole faces or whole edges. Its Propagate command lists the edges that must carry the same division count.
- **First increment:** a read-only report over the edited B-rep: per solid, block or not, with the faces and edges at fault; per model, the groups of opposite edges linked through shared faces. A solid that is not a block but passes the shipped swept check is reported as sweepable.
- **First test:** a 2 × 2 stack of boxes gives four blocks and the expected edge groups. A box with a drilled hole is refused, and both holed faces are named.
- **Failure case:** two boxes that touch over part of a face are reported as not connected by a whole face, not as two good blocks. Tangent edges that together form one side count as one only when the caller asks for it.
- **Parity:** a facts-only MCP tool, and a **Check** action beside the Struct row that selects the faces at fault.
- **Done when:** every solid the report calls a block meshes as structured hexahedra on the test models, and every one it refuses names a reason.

#### 2.25 Disks and cylinders divided for hexahedra {#divided-cylinders}

*Area: Geometry, Meshing. Effort: M.*

- **Outcome:** shafts, pins and pipes that mesh as hexahedra without cutting them up by hand.
- **Evidence today:** the swept route meshes a cylinder in layers from an unstructured face mesh, and a plain cylinder has no four-sided end faces for the structured route. GEOM builds a disk and a cylinder already split into blocks, with a square or a hexagonal core; its documentation says the hexagonal one gives fewer sharp or wide angles.
- **First increment:** a **Divided** option on the circle profile and the cylinder, with the square core first. The result is several solids that share faces.
- **First test:** a cylinder of radius 10 and height 30 passes the hex-readiness check (2.24), its total volume equals πr²h to modelling tolerance, and a structured mesh of it holds only hexahedra.
- **Failure case:** a core so large or small that it folds a block is refused with the allowed range. Booleans applied afterwards can destroy the blocks, so the check has to be run again; the panel says so.
- **Parity:** the option is part of the edit operation, so `apply_edit_ops` carries it.
- **Done when:** both patterns mesh as hexahedra at three densities, and their worst-element quality is recorded side by side.

#### 2.26 Pipe tee with chamfer or fillet {#pipe-tee}

*Area: Geometry. Effort: M.*

- **Outcome:** build the most common pressure-piping part in one step.
- **Evidence today:** a tee takes two hollow cylinders, a union, a bore cut and a fillet on an edge found by hand. GEOM offers it as one shape: radius, thickness and length for each pipe, a chamfer or a fillet at the junction, thinner ends, and an optional split into blocks.
- **First increment:** one operation for the tee with sharp, chamfered or filleted junction, placed by the three end points. Create Parts for the wall, the three ends and the inner surface, ready for boundary conditions. Thinner ends come second.
- **First test:** a sharp tee's volume equals the same tee built from existing cylinders and booleans, and the inner surface is one connected region.
- **Failure case:** a branch as wide as the main pipe, or a fillet larger than the space beside the junction, is refused with the limiting size. The junction is never left sharp without saying so.
- **Parity:** a new edit operation, available to `apply_edit_ops` and the dialog alike.
- **Out of scope for the first increment:** the split into blocks. It follows once 2.24 can check it.
- **Done when:** sharp, chamfered and filleted tees survive save, reload and variable changes with their Parts intact.

#### 2.27 Pipe network from a table {#pipe-network}

*Area: Geometry. Effort: M.*

- **Outcome:** turn a list of points and connections into a pipe run with bends and branches.
- **Evidence today:** each run needs its own path curve and sweep. SHAPER's `pipeNetwork` macro reads a text file with three sections: nodes (absolute, or relative to another node), connections, and either a bend radius or a sharp angle at each joint. Its option for hexahedral division is switched off in the revision read.
- **First increment:** import such a table (CSV, or SHAPER's text layout), preview the centrelines, then create the outer and inner solids, or the fluid volume alone. Bends use the given radius; branches are joined with a union.
- **First test:** SHAPER's own example files import with every node at its documented position. A straight run has volume π(R² − r²)L.
- **Failure case:** an unknown node name, a relative node that refers to itself in a loop, or a bend radius too large for its two legs is reported with the line number, and nothing is created.
- **Parity:** the table expands into ordinary edit operations, so an agent can produce the same result.
- **Done when:** a branched network with bends opens as one valid solid, and editing one node in the table updates it.

#### 2.28 Keep Parts when the model file is revised {#parts-on-revision}

*Area: Geometry, Ecosystem. Effort: M.*

- **Outcome:** receive a new revision of a supplier's STEP file without naming every Part again.
- **Evidence today:** Parts follow edits made here, and rule-defined Parts re-evaluate, but `provider.ts` states that a changed source file is outside what entity rebinding repairs. The matcher that compares two versions of a file already exists (`rebindPartsAcrossSave`). GEOM's Transfer Data copies names and materials to the matching parts of another shape and reports how many it could copy.
- **First increment:** an explicit **Carry Parts from the previous revision…** step that compares the two files, lists each Part as kept, partly kept or lost, and applies only after review. Colours, roles and materials travel with the Part.
- **First test:** a bracket with four named Parts whose revision moves one hole: three Parts are kept, and the Part on the moved hole is listed for review.
- **Failure case:** two equally good candidates are shown as a choice, never decided silently. A revision in other units or another orientation is recognised as such before any matching.
- **Parity:** a read-only comparison tool, plus a write that takes the reviewed mapping.
- **Done when:** no Part ends up on a different face without being reported, on a set of real revision pairs that includes one with near-identical holes.

#### 2.29 Editable sketch from a flat face {#sketch-from-face}

*Area: Geometry. Effort: M.*

- **Outcome:** redraw an imported part parametrically, starting from its own outline.
- **Evidence today:** sketches are solved from constraints, but always start empty. SHAPER's Sketch Drawer copies the straight and circular edges lying in a chosen plane into a new sketch, adds lengths, radii, horizontal, vertical and coincidence constraints, and keeps no link to the source.
- **First increment:** **Sketch from face** on one planar face, with lines, arcs and circles, and the constraints that already hold on it. Dimensions are optional.
- **First test:** a plate with two holes gives a closed outline and two circles. Extruding the sketch by the plate's thickness reproduces its volume.
- **Failure case:** edges of other kinds are listed and left out, and the sketch is marked open where they were. A constraint that would conflict with the others is left out and named.
- **Parity:** the result is an ordinary sketch operation, so MCP and scripts read it as such.
- **Not the same as [model edges in a sketch](#sketch-model-edges) (2.16):** that keeps a live reference to the model, this deliberately keeps none.
- **Done when:** the source file can be removed and the sketch still rebuilds and accepts a changed dimension.

#### 2.30 Waterline and displaced volume {#waterline}

*Area: Geometry. Effort: S–M.*

- **Outcome:** see how deep a hull or float sits for a given weight, and mesh the wetted part.
- **Evidence today:** plane cuts, volumes and centres of mass are all available, but nothing finds the plane. GEOM's Archimede command does, from weight, water density and a mesh deflection.
- **First increment:** search for the height at which the volume below a horizontal plane equals weight divided by density. Report draught, displaced volume and its centre, and offer the plane to the existing split.
- **First test:** a box with half the density of water floats at half its height, and a horizontal cylinder of the same density at its axis.
- **Failure case:** a body too heavy to float is reported as sinking, with the missing volume. A hull modelled as a thin shell displaces only its own material, so an open or hollow body asks for the outer volume first.
- **Parity:** a facts-only MCP tool; the cut uses the existing split operation.
- **Out of scope:** tilt and stability. The body keeps the orientation it was drawn in, and the result says so.
- **Done when:** both reference cases agree within the stated tolerance, in millimetre and metre models.

#### 2.31 Select by solid and by opposite edge {#select-by-solid}

*Area: Interface. Effort: S–M.*

- **Outcome:** pick "every face inside this envelope" or "every edge across from this one" without clicking each.
- **Evidence today:** rules cover plane, box, surface type, normal, area, similar faces and growth by angle. SHAPER also selects entities on, inside or outside a chosen solid, and edges opposite a given edge.
- **First increment:** two more selection rules. Opposite edges follow four-sided faces. The solid rule tests sample points against that solid's triangles.
- **First test:** on a 3 × 3 × 3 block grid, one edge selects exactly its propagation group. A box envelope selects the same faces as the shipped box rule.
- **Failure case:** a face that crosses the envelope is reported as crossing, not counted as inside or outside. Opposite-edge selection stops at a face without four sides and says where.
- **Parity:** both rules join `resolve_selector`, and the solid rule can define a Part.
- **Known limit:** `BRepClass3d_SolidClassifier`, the exact test, did not bind in any form tried (`scripts/probe/examples/occt-mid-surface.ts`). Points closer to the surface than the tessellation error are therefore reported as on it.
- **Done when:** both rules re-evaluate after an edit, and curved envelopes agree with exact volumes from the interference check on the test models.

#### 2.32 Swept hexahedra through a stack of solids {#stacked-sweeps}

*Area: Meshing. Effort: M.*

- **Outcome:** a layered plate, a flange on a pipe or a pile through soil meshes as hexahedra from one face to the other, with shared nodes where the solids meet.
- **Evidence today:** a swept Part holds one solid with two flat matching ends (`src/sweptPlan.ts`), and `src/sweptMesh.ts` handles each solid separately. Nothing plans a stack, and whether two touching swept Parts share nodes has not been tested. SMESH's *Extrusion 3D* carries one face mesh through a stack of prisms and into neighbouring stacks. It also accepts side walls split lengthways, and refuses walls split across the sweep.
- **First increment:** solids stacked along one direction, where each shared face matches as a whole. Mesh the first end once, carry it through the stack, and let each solid keep its own number of layers.
- **First test:** three stacked blocks with 2, 3 and 4 layers give nine layers of hexahedra. Both interfaces share every node, and the total volume is exact.
- **Failure case:** a solid that covers only part of the next one's face breaks the stack. The report names the two faces and suggests splitting the larger one; it does not leave unmatched nodes.
- **Parity:** the same `meshSwept` setting through `set_part`, accepting several solids in one Part.
- **Done when:** the stack meshes with no tetrahedra, no unmatched face between solids, and Parts that still name the right faces.

#### 2.33 Chart of feature sizes {#size-chart}

*Area: Interface, Meshing. Effort: S.*

- **Outcome:** see how large the edges, faces and solids of a model are before choosing a mesh size, and turn any range into a Part.
- **Evidence today:** the small-feature report lists what falls below one threshold, and selection rules can filter faces by area. Nothing shows the whole distribution, and no rule selects edges by length. GEOM's *Shape Statistics* plots edge lengths, face areas and solid volumes, and creates one group per interval.
- **First increment:** a histogram with a logarithmic size axis for edges, faces or solids, with the current mesh size marked. Clicking a bar highlights its entities, and a button saves them as a Part.
- **First test:** a 10 × 20 × 30 box shows four edges at each of the three lengths. After a 1 mm fillet on one edge, the new short arcs appear in a bar of their own.
- **Failure case:** entities with no measurable size are counted beside the chart, never placed in the lowest bar. The bar totals always add up to the entity count.
- **Parity:** one read-only tool returns the intervals, counts and entity IDs.
- **Done when:** the counts match the model on the compat files, and a Part made from a bar holds exactly the highlighted entities.

#### 2.34 Design rules that stay with the model {#saved-design-rules}

*Area: Interface, MCP. Effort: M.*

- **Outcome:** write down what the part must satisfy, such as a wall of at least 3 mm, a mass under 2 kg or a 1 mm gap between two Parts, and see at once when an edit breaks it.
- **Evidence today:** `check_tolerance`, `check_printability`, `check_interference_all` and mass properties each answer once and forget the question. A pinned measurement can store a tolerance band, but its measured value is frozen when it is pinned.
- **First increment:** a list of rules saved in a sidecar, each naming one existing measurement, a limit and a unit. Start with mass, volume, exact distance and Part clearance, checked again after every edit. Slower checks such as wall thickness run on request and show the revision they belong to.
- **First test:** a 10 × 20 × 30 mm steel box passes "mass below 50 g" at about 47 g. Making it 40 mm long takes it to about 63 g, and the rule turns red. Undo turns it green again.
- **Failure case:** a rule whose face or Part no longer exists reads "cannot be checked" with its name, never "passed". A value from before the last edit is marked as out of date.
- **Parity:** one tool lists the rules with their current values and one edits them, so an agent can check its own work against the same list. The rules travel with the handoff to KKSS.
- **Done when:** rules survive close and reopen, follow their entities through the edits that annotations already follow, and give the same values in the panel and through MCP.

#### 2.35 Find how far a variable can go {#variable-range}

*Area: Modeling, MCP. Effort: S–M.*

- **Outcome:** learn that `r` works from 1 to 9.9 mm before a sweep or an optimiser finds out the hard way.
- **Evidence today:** `sweep_variables` evaluates up to 32 chosen points. A row records an error only when the evaluation throws. An operation that is skipped at some value leaves a warning that the row does not carry, so the row can look normal.
- **First increment:** first add skipped operations to the sweep rows. Then search outward from the current value of one variable, and narrow down to the first value where an operation is skipped, the number of solids changes, or a Part loses all its entities. Report both ends of the range and the reason for each.
- **First test:** on a 10 × 20 × 30 box with a fillet of radius `r` on one 30 mm edge, the upper end is found just below 10 mm, and the reason names the fillet.
- **Failure case:** the search finds the nearest limit only, so the report says that values further out were not tried. It never writes the variable, and stops at a fixed number of rebuilds with the range found so far.
- **Parity:** one read-only tool, and a button beside the variable that calls it.
- **Done when:** a KKSS geometry sweep can be warned about rows outside the range before it creates any studies.

#### 2.36 Offer a fillet or chamfer size that works {#working-fillet-size}

*Area: Modeling. Effort: S–M.*

- **Outcome:** when a 5 mm fillet fails, see "3.8 mm works here" and accept it with one click.
- **Evidence today:** the message says that the radius is likely too large and suggests a smaller value or fewer edges. The user has to guess which. Two-radius fillets already compare each radius with the size of the neighbouring faces.
- **First increment:** after a failure, try smaller sizes on a copy, within a few seconds, and report the largest that worked. If several edges were picked, test them one at a time and name the ones that cause the failure.
- **First test:** on the 10 × 20 × 30 box, a 12 mm fillet on one 30 mm edge fails and the offered size is just under 10 mm. With a second, easily rounded edge selected as well, only the first is named.
- **Failure case:** some oversized radii crash the geometry engine instead of returning an error. Trials therefore run where a crash costs only the trial, never the open model. If nothing works within the time limit, say so and offer no number.
- **Parity:** the per-operation report that agents already receive gains the suggested size and the failing edges.
- **Done when:** the suggested size builds on every compat model where a smaller fillet is possible, and nothing is applied without the user's click.

#### 2.37 Draw a load area on a face {#face-load-area}

*Area: Geometry. Effort: M.*

- **Outcome:** draw a rectangle, circle or polygon on a flat face and get a separate face there, so that a load or support covers only that area.
- **Evidence today:** **Split face** needs a line that reaches the edge of the face, so an area in the middle cannot be cut out. The usual workaround adds a thin pad, which changes the part. SimWB has a tool for this and keeps the area editable.
- **First increment:** the three shapes, on flat faces, with typed size and position. The area is one entry in the edit history. Confirm on the live kernel that a closed outline inside a face splits it; only open lines have been proven here.
- **First test:** a circle of radius 5 mm in the middle of a 20 × 30 mm face gives two faces of 78.54 and 521.46 mm². The volume does not change, and a mesh has nodes along the circle.
- **Failure case:** an outline that crosses the face's edge, overlaps another area or lies on a curved face is refused with the reason.
- **Parity:** one new edit operation, available to agents like the others. It returns the ID of the new face.
- **Done when:** changing the size keeps the Part on the area, and a Part on the whole face keeps what is left of it.

#### 2.38 Structured quads on stepped and ring-shaped faces {#stepped-structured-faces}

*Area: Meshing. Effort: M.*

- **Outcome:** an L-shaped plate or a flange face gets a regular grid of quads, not only a plain four-sided face.
- **Evidence today:** structured Parts need faces with three or four corners. `bull.stp` is refused because one face has 16. PrePoMax recognises L, U, T and staircase outlines, and rings, and gives each a grid.
- **First increment:** offer to cut such a face into four-sided pieces with the shipped face split: straight cuts from each inward corner, and four radial cuts for a ring. The user sees the cuts before accepting. All edges keep one shared number of divisions.
- **First test:** an L-shaped plate becomes three rectangles and meshes with quads only, with its area exact. A ring of radii 10 and 20 mm becomes four pieces.
- **Failure case:** a face that would need a cut through a hole or across a curved boundary is named and left unstructured. Nothing is cut without the user's click.
- **Parity:** the proposed cuts are a read-only report, and applying them uses the existing edit operation.
- **Done when:** solids whose stepped ends match also mesh as hexahedra through the swept route. Different counts per edge wait for [edge divisions that agree](#matching-edge-divisions) (4.4).

#### 2.39 Mirror-symmetric mesh for a symmetric part {#mirror-symmetric-mesh}

*Area: Meshing. Effort: M.*

- **Outcome:** a symmetric part gets a symmetric mesh, so a symmetric load gives a symmetric result.
- **Evidence today:** `find_symmetry` finds the planes and **Cut to half** keeps one side, but the full part is meshed without regard to symmetry. Small left-right differences in the result then come from the mesh and look like physics. PrePoMax meshes such parts as mirror images.
- **First increment:** mesh one half, mirror it and join the two along the plane. One plane, linear elements, Gmsh engine.
- **First test:** a plate with a centred hole: every node has a partner across the plane, the volume matches the solid's mesh, and both halves have the same element quality.
- **Failure case:** if the part is only nearly symmetric, for example because one hole is larger, say where it differs and mesh it normally. Nodes on the plane must join exactly; a gap is an error, not a warning.
- **Parity:** one new mesh option, reported in the generate result.
- **Done when:** Parts on both sides, and Parts that cross the plane, hold the right elements after the halves are joined.

#### 2.40 Refine an edge or face within an element limit {#refine-within-limit}

*Area: Meshing, MCP. Effort: S–M.*

- **Outcome:** before refining an edge, see "about 40,000 more elements". If that is too many, get the finest size that fits the limit.
- **Evidence today:** `estimate_mesh_budget` counts the extra elements of box, ball and cylinder regions. For sizes set on Parts it only notes that they exist. SimWB found that a fine edge can spread over the whole face beside it: in one wing example that added 154,000 cells.
- **First increment:** add each Part's own size to the estimate, including how far it spreads, and a limit that the user can set. Offer the size that fits; never apply it without a click.
- **First test:** on `block.stp`, refine one edge by 2, 4 and 8 times. Each estimate is within the error band the estimate already states, and the offered size stays under the limit when meshed.
- **Failure case:** if the global size alone breaks the limit, say that this edge is not the cause.
- **Parity:** new fields in the existing estimate, for the panel and for agents.
- **Done when:** the calibration table includes edge and face refinement, measured on the current Gmsh build.

#### 2.41 Check that wall layers fit before meshing {#wall-layers-fit}

*Area: Meshing. Effort: S.*

- **Outcome:** a warning before generating that the requested wall layers are thicker than the space they grow into.
- **Evidence today:** layers that do not fit are shrunk, and this is reported only after the mesh is made. `measure_mesh_thickness` can already measure the local thickness. SimWB keeps all layers together under half the local thickness.
- **First increment:** add up the layer heights and compare them with half the thickness measured from each surface triangle. Show the share of the surface that is too thin, mark it in the view and offer a total height that fits.
- **First test:** a plate 2 mm thick with layers of 1.5 mm per side is flagged over its two large faces. With 0.8 mm per side it is not.
- **Failure case:** near sharp edges the measured thickness goes to zero and would flag every part. Leave out triangles next to sharp edges, and say how many were left out.
- **Parity:** the same figures in the mesh estimate that agents read before generating.
- **Done when:** the warning agrees with the shortfall reported after meshing on the fixtures used for prism layers.

#### 2.42 Can these parts come apart? {#parts-come-apart}

*Area: Geometry. Effort: L, first step M.*

- **Outcome:** learn whether a part can be pulled out in a straight line, and if not, which part is in the way.
- **Evidence today:** `check_interference_all` finds parts that overlap where they stand, but nothing checks the path out. The exploded preview moves parts straight away from the centre, through each other if necessary. PrePoMax plans a removal order from the contact faces and accepts a move only when its path is clear.
- **First increment (M):** one part, tried along the main axes, its hole axes and the normals of its flat faces. Answer with the clear directions, or the parts that block each one.
- **Then:** a removal order for the whole assembly, moving small groups together where no single part can move. The steps feed the [exploded view on a sheet](#exploded-sheet-view) (2.22).
- **First test:** a pin in a blind hole can leave only along the open end. With a cover plate added it cannot leave at all, and the plate is named.
- **Failure case:** parts that touch or fit tightly are not blocked just because they rub: sliding along a shared face counts as clear. Overlapping parts are reported as overlapping, not as blocked. "No straight way out" does not mean that assembly is impossible, and the answer says so.
- **Parity:** a read-only tool that returns directions, distances and blocking Parts.
- **Done when:** the plan for a bolted flange removes the bolts first, and playing it back shows no overlap at any step.

#### 2.43 Mark keep and keep-empty regions for optimisation {#keep-regions}

*Area: Ecosystem. Effort: S.*

- **Outcome:** mark the bolt holes that must stay solid and the space for a tool that must stay empty, together with the model.
- **Evidence today:** Parts already carry a role, such as fixed or loaded, into the handoff file, but the list of roles has nothing for optimisation. SimWB lets the user add closed shapes as **keep solid** or **keep empty**.
- **First increment:** two new roles for solid Parts, shown in the Parts panel and written to the handoff file.
- **First test:** a bracket with two marked rings around its holes reaches Mesh with both SubModelParts and their roles, and existing files stay byte-identical.
- **Failure case:** a solid marked keep-empty that also carries a load or support is refused, and the conflict is named.
- **Parity:** `set_part` accepts the new roles.
- **Done when:** Mesh reads the roles as suggestions, as it does for the others. Until Mesh can use them, the panel says that they have no effect yet.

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

| ID | Item | Provisional effort if admitted | Why here |
| --- | --- | --- | --- |
| 3.1 | [FreeCAD FEM set-ups as Parts, roles and materials](#freecad-fem-setups) | M | Face numbering agrees on a box only; needs harder shapes |
| 3.2 | [Entity references from modelling history](#history-derived-references) | L | Needs live proof that this OCCT build reports history |
| 3.3 | [Open IFC and turn members into frame parts](#open-ifc) | L | New WASM dependency with unknown memory cost |
| 3.4 | [Curvature-continuous blend curves](#blend-curves) | S | The result has to be measured, not assumed |
| 3.5 | [Open and export XAO](#open-xao) | M | The BREP text version and group numbering are unproven |
| 3.6 | [Terrain surface from a point grid](#terrain-surface) | M | The surface-fitting call is untested in this OCCT build |
| 3.7 | [Mesh a part to match an existing mesh](#match-existing-mesh) | M | Gmsh's calls for supplying a face mesh are declared but never used here |
| 3.8 | [Fit a block model to curved geometry](#fitted-blocks) | L | Element quality on curved parts is unknown |

##### 3.1 FreeCAD FEM set-ups as Parts, roles and materials {#freecad-fem-setups}

*Area: Formats, Ecosystem.*

- **Hypothesis:** a FreeCAD analysis can open here as named Parts with roles and materials, because each constraint stores plain references such as `Box` / `Face1`.
- **Evidence today:** in FreeCAD's `FEMExample.FCStd`, `ConstraintFixed` refers to `Face1` of `Box` with normal (−1, 0, 0). Reading that shape with this repository's OCCT build and first-visit face order puts face 1 at x = 0, which agrees. The file also stores the material card and a `.unv` mesh. One box does not prove the numbering in general.
- **Probe (S), after 2.3:** compare face and edge numbering on shapes with seams, shared faces and compounds, using each constraint's stored `Normals` and `Points` as an independent check.
- **Gate:** every reference in at least three real analyses resolves to a face whose position and normal match the stored values.
- **If admitted (M):** create Parts named after the constraints; map fixed supports to `fixed`, forces and pressures to `loaded`, and contact pairs to the contact roles; read density from the card; keep load values as facts in the handoff manifest.
- **Failure case:** a reference whose stored normal disagrees is reported and left unassigned. Constraint kinds with no matching role are listed by name.
- **Out of scope:** writing a load or solver setting here. The sibling extension and KKSS own that meaning.

##### 3.2 Entity references from modelling history {#history-derived-references}

*Area: Geometry.*

- **Hypothesis:** asking each operation which faces it modified, generated or deleted gives steadier references than matching by position and size.
- **Evidence today:** `entityRebind.ts` pairs entities by centroid distance, then size, so two similar faces that trade places can swap. FreeCAD derives names from history (`App/ElementMap.cpp`) and saves the map next to each shape. No call to `Modified`, `Generated` or `IsDeleted` exists in this repository. PrePoMax now records this history for its own CAD operations, with a mark for operations whose history is incomplete (`CadOperationHistory`).
- **Probe (S):** call the three history methods on live boolean, fillet, extrude and draft operations. Fixture: a plate with two identical bosses, where an edit moves each one near the other's old position.
- **Gate:** history identifies both bosses correctly where the current matcher swaps or drops one, and adds under 20% to replay time on the largest compat fixture.
- **If admitted (L):** use history first and the current matcher as a labelled fallback, one operation at a time. Report which method resolved each reference.
- **Failure case:** an entity that splits into several is reported as split, with all candidates; it is never assigned to one of them silently.
- **Out of scope:** changing the `face-N` identifiers or the sidecar format.

##### 3.3 Open IFC and turn members into frame parts {#open-ifc}

*Area: Formats.*

- **Hypothesis:** `web-ifc` can read a building model in the kernel worker, and beams and columns can become `frameMembers` with a real section and axis instead of triangles.
- **Evidence today:** there is no IFC route here. FreeCAD supports IFC through `BIM/importers/` and `BIM/nativeifc/`. `web-ifc` 0.0.81 is MPL-2.0, compatible with this project's GPL-3.0-or-later, and unpacks to about 26 MB.
- **Probe (S):** load a small and a large public IFC4 file. Record package size, worker memory and time, and how many beams and columns expose a standard profile and a straight axis.
- **Gate:** worker memory grows by less than 500 MB on the large file, and at least 90% of straight members in the small file give a usable section and axis.
- **If admitted (L):** first a read-only view with the building tree, names and layers; then a separate, reviewed step that creates frame members using 2.9's sections.
- **Failure case:** curved or tapered members, and profiles outside 2.9, are listed and shown as geometry only.
- **Out of scope:** IFC export, building-data editing, and walls or slabs as analysis parts.

##### 3.4 Curvature-continuous blend curves {#blend-curves}

*Area: Geometry.*

- **Hypothesis:** a pure-maths curve can join two edges with matching position, tangent and curvature, and pass through the shipped spline operation unchanged.
- **Evidence today:** `addSpline` and `addBezier` have no end conditions. FreeCAD's `BlendCurve` builds a Bézier curve from the derivatives at both ends. Loft takeoff conditions stay [kernel-blocked](#kernel-blocked); this does not revive them.
- **Probe (S):** compute the control points for position (G0), tangent (G1) and curvature (G2) joins, build the curve, and measure it with the existing curvature analysis.
- **Gate:** at both ends the angle error is below 0.01° and relative curvature error below 0.1% on line–arc and spline–spline joins.
- **If admitted (S):** an operation taking two edge ends, a continuity level and a tension for each side.
- **Failure case:** edges that already touch, or an end with undefined curvature, are refused.

##### 3.5 Open and export XAO {#open-xao}

*Area: Formats.*

- **Hypothesis:** an XAO file can open here as a model with its groups as Parts, and a model with Parts can be written back for SALOME.
- **Evidence today:** XAO is one XML file holding a BREP shape plus named groups of points, edges, faces and solids (GEOM `src/XAO`). GEOM and SHAPER read and write it, and Gmsh already writes one here beside a `.geo_unrolled` export. Nothing here opens it. Newer OCCT versions can write a BREP text version that this repository's OCCT 7.4 may not read.
- **Probe (S):** take XAO files from Gmsh and from a current SALOME. Load the shape with the shipped `.brep` route, and compare each group's faces with the numbering used here.
- **Gate:** shapes from both writers load, and every group resolves to faces of the same area and centre as in the writer.
- **If admitted (M):** open `.xao` with groups as Parts, and export the edited model with its Parts as groups. Point groups, and values stored on the geometry, are listed but not converted.
- **Failure case:** an unsupported BREP version is refused by its header line. A group that refers to a missing entity is reported, and the rest still open.
- **Out of scope:** SALOME study files (`.hdf`), which need SALOME itself.

##### 3.6 Terrain surface from a point grid {#terrain-surface}

*Area: Geometry, Formats.*

- **Hypothesis:** a survey grid of heights can become a smooth B-rep surface with the box of ground or air around it, instead of a heavy triangle mesh.
- **Evidence today:** point clouds become triangle surfaces only. `top_ii_vol` builds volume meshes directly from `.xyz` terrain points, with tools to thin large files first. Whether the surface-through-a-grid call (`GeomAPI_PointsToBSplineSurface`) works in this OCCT build has not been tested.
- **Probe (S):** fit surfaces to a sloped plane, an analytical hill and a public elevation tile, thinned to several sizes. Record fit error, time and memory.
- **Gate:** the plane is exact to modelling tolerance, the hill's error falls as points are added, and a 200 × 200 grid fits in under 10 s and meshes in Gmsh.
- **If admitted (M):** import `.xyz` or a height grid, choose a tolerance, and create the terrain and its closed volume with top, bottom and side Parts.
- **Failure case:** scattered points that do not form a grid, and gaps in the grid, are reported with their positions. They are never filled in silently.
- **Out of scope:** map projections and downloading elevation data.

##### 3.7 Mesh a part to match an existing mesh {#match-existing-mesh}

*Area: Meshing.*

- **Hypothesis:** Gmsh can be given a finished mesh for one face and fill the solid behind it without changing that face, so a revised part fits a neighbour that is already meshed.
- **Evidence today:** nodes match only when both sides are meshed together, through `conformal` or periodic Parts. SMESH's *Import Elements from Another Mesh* meshes a face or edge with elements copied from another file. Its documentation requires them to cover the face completely, and suggests it for meshing a complex model part by part. gmsh-wasm declares `addDiscreteEntity`, `addNodes` and `addElements`, but nothing here calls them.
- **Probe (S):** split a block in two and mesh the left half. Give its interface triangles to the right half as that face's mesh, then generate the volume.
- **Gate:** every interface node and triangle is unchanged, the right half fills with valid elements, and joining the two meshes leaves no open face. Repeat with a curved interface.
- **If admitted (M):** a Part setting that names a mesh file and the group to copy from it.
- **Failure case:** if the imported elements do not cover the face, or lie off it by more than the tolerance, the mesh is refused and the uncovered area is reported.
- **Out of scope:** meshes that need not match. Mesh tying in the sibling extension covers those.

##### 3.8 Fit a block model to curved geometry {#fitted-blocks}

*Area: Meshing.*

- **Hypothesis:** a few hand-placed blocks, fitted to a part's real faces, can give an all-hexahedral mesh where the part cannot be split into blocks or swept.
- **Evidence today:** structured Parts need a solid that is already six-sided, and swept Parts need two matching flat ends. SALOME's HexaBlock leaves the part alone. The user builds a separate block model, ties its corners to points on the part and, where needed, ties edges and faces too. The rest is worked out before meshing. Its own worked examples include a connecting rod.
- **Probe (S):** without any interface, describe an elbow pipe as a ring of blocks in a text file, with corners given on the part. Project the mesh lines onto the real faces and measure the result.
- **Gate:** every element is valid, the boundary error falls as divisions increase, and the volume agrees with the solid within 1% at the finest of three densities.
- **If admitted (L):** a block editor that starts from boxes and rings, snaps corners to the part, and shows which corners are still free. The [hex-readiness check](#hex-readiness) (2.24) says first whether a part needs it.
- **Failure case:** a block that folds over is named and shown. A mesh with inverted elements is not exported.
- **Out of scope:** finding the blocks automatically. HexaBlock leaves that to the user as well.

#### 4. Meshing probes {#meshing-probes}

| ID | Item | Status | Verdict |
| --- | --- | --- | --- |
| 4.2 | [Mesh quality-driven local repair loop](#mesh-quality-repair-loop) | Probed 2026-12-21 (`scripts/probe/examples/quality-repair-loop.ts`) | **FAIL** — moved to [Rejected scope](#rejected-scope) |
| 4.3 | [Quads that follow the shape](#shape-following-quads) | Not started | L if admitted; needs a new WASM build |
| 4.4 | [Edge divisions that agree across a whole part](#matching-edge-divisions) | Not started | M if admitted; do this one first |

##### 4.2 Mesh quality-driven local repair loop {#mesh-quality-repair-loop}

*Area: Meshing.*

- **Probe result — FAIL (2026-12-21, `scripts/probe/examples/quality-repair-loop.ts`):** One-pass Gmsh `Ball`-field local refinement around the 10 worst `minSICN` element centroids (`Radius = 1.25 * baseSize`, `VIn = 0.35 * baseSize`) failed both the `< 30%` element-growth gate and the monotonic worst-element gate:
  - `bull.stp`: `minSICN` 0.015804 → 0.066066 (4.18×), mean 0.708 → 0.758, sub-0.2 32 → 19, **elements 1,368 → 3,431 (+150.8%)**, 511 ms → 727 ms.
  - `boeing_part.stp`: `minSICN` **0.039363 → 0.010433 (0.27×, worse)**, mean 0.541 → 0.669, sub-0.2 280 → 106, **elements 4,419 → 8,767 (+98.4%)**, 1,003 ms → 1,667 ms.
- **Decision:** rejected under the `< 30%` growth / automatic-repair framing (same failure mode as `Relocate3D` and `setCompound`: mean improves while slivers relocate and cell counts double). **Revive only** with an alternative strategy that holds element growth under 30% and raises worst-element `minSICN` on `boeing_part.stp`.

##### 4.3 Quads that follow the shape {#shape-following-quads}

*Area: Meshing.*

- **Hypothesis:** QuadWild-BiMDF, compiled to WebAssembly, can give shell parts an all-quad mesh whose lines follow the edges and curvature.
- **Evidence today:** quads come from pairing triangles, so on free-form faces they run in no clear direction and some triangles stay. meshio++'s `remeshQuads` needs an installed program and always fails in WebAssembly. PrePoMax ships QuadWild-BiMDF (GPL-3.0, compatible with this extension's licence) for shells and as the start of swept solids.
- **Probe (S):** native build first. Run it on the tessellated skins of `block.stp`, `bull.stp` and a filleted bracket. Count the quads, measure the angles and the distance to the real surface, and check that sharp edges survive.
- **Gate:** only quads, no inverted element, sharp edges kept, a distance to the surface no larger than today's mesh of the same size, and less than a minute on `bull.stp`. Its solver libraries must also be available for WebAssembly under a compatible licence; find this out before building anything.
- **If admitted (L):** publish the WASM build like the other kernels, then add it as a surface engine. Swept solids can use its faces afterwards.
- **Failure case:** if the sharp edges move, the mesh loses the Parts on its faces. That fails the probe, however good the quads look.
- **Out of scope:** replacing the structured route, which is exact where it applies.

##### 4.4 Edge divisions that agree across a whole part {#matching-edge-divisions}

*Area: Meshing.*

- **Hypothesis:** the number of divisions on every edge of a part can be chosen together by a small integer problem, close to the size the user asked for.
- **Evidence today:** a structured Part has one number of divisions for all its edges, so a long thin block gets either stretched or far too many elements. Opposite edges must match, and on stepped faces one side equals the sum of two others. PrePoMax solves this for the whole part with HiGHS (MIT).
- **Probe (S):** write the rules for six parts, from a plain block to a stepped flange. Solve them with a WebAssembly build of HiGHS, and with a small solver of our own for comparison. Then mesh with the result.
- **Gate:** every part meshes without a mismatch, no edge is more than a third away from the requested size unless a rule forces it, and solving takes under a second.
- **If admitted (M):** offer **Match divisions to size** for structured Parts, and use it for [stepped and ring-shaped faces](#stepped-structured-faces) (2.38).
- **Failure case:** when the user fixes counts that cannot agree, name the edges in conflict and change nothing.
- **Out of scope:** cutting the part into blocks.

#### 5. Platform probes {#platform-probes}

| ID | Item | Needs | Why here |
| --- | --- | --- | --- |
| 5.1 | [Part rename and delete events for embedders](#part-rename-and-delete-events) | KKSS's check | This repo's half shipped; the carry-over check is KKSS's |
| 5.2 | [One design layer shared with VSCode-MDPA-Preview and KKSS](#shared-design-layer) | Sibling PRs + icon polish | Token + 11-recipe generator landed here; adoption is cross-repo |
| 5.3 | [Progressive tessellation for large assemblies](#progressive-large-assembly-loading) | Probed 2026-12-21 (`scripts/probe/examples/progressive-tess.ts`) | **FAIL** — moved to [Rejected scope](#rejected-scope) |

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
  - **Here (done 2026-12-22):** audited all icons — `src/toolbarIcons.ts` (46/46) and `src/webview/opIcons.ts` (62/62) are already two-tone, and `Cut Plane` → `Clip` / `REAR` → `BACK` are converged with `VSCode-MDPA-Preview`.
  - **Cross-repo (VSCode-MDPA-Preview & KKSS):** land one PR in each repository adopting `design/ui-tokens.json`, `design/ui-recipes.json`, `scripts/ui-tokens.mjs` and the marker drift gates, then follow the same route for shared line glyphs.
- **First visual comparison:** use the [FElupe Studio tree and viewport toolbar](https://github.com/adtzlr/felupe-studio/blob/main/docs/images/engine-mount.png) as a reference. In the cantilever example, align Part names on the left and muted entity counts on the right; give the active row a tinted surface and visible focus outline; compare light, dark and high-contrast captures with the mesh viewer; verify `FixedEnd` and `LoadFace` remain distinguishable without colour.
- **Done when:** a token or recipe change lands in all three products with one PR each and no manual copying, and the drift gate fails on any local divergence.
- **Out of scope:** the scene palette (`--cad-*`), which is this viewer's own, and any change to what a control does.

##### 5.3 Progressive tessellation for large assemblies {#progressive-large-assembly-loading}

*Area: Platform, Interface.*

- **Probe result — FAIL (2026-12-21, `scripts/probe/examples/progressive-tess.ts`):** STEP parse time dominates open latency, so two-pass (`draft` → `standard`) re-tessellation fails both the `≥ 2×` TTFF speedup gate and the `< 15%` RSS growth gate (even though final entity IDs and triangle counts are bit-identical):
  - `boeing_part.stp` (0.19 MB, 1 solid): parse **2,856 ms (90.5% of total)**, `draft` 471 ms, `standard` 299 ms → TTFF speedup **0.95×** (slower), RSS 423 → 635 MB (+50.1%).
  - `rear.stp` (5.79 MB, 40 solids): parse **27,573 ms (67.3% of total)**, `draft` 10,012 ms, `standard` 13,377 ms → TTFF speedup **1.09×**, RSS 644 → 930 MB (+44.4%).
- **Decision:** dropped / not pursued — OCCT's `STEPControl_Reader` is whole-file and dominates latency; progressive tessellation buys at most ~9% on a 40-solid assembly. **Revive only** if a faster streaming STEP parser replaces `STEPControl_Reader`.

### 6. Strategic — multi-phase bets {#strategic-—-multi-phase-bets}

*Admission: an L-sized, multi-phase effort that gates other items or reopens Non-goals. Each starts with its own probe, and nothing below it is estimated until that probe reports.*

#### 6.1 Self-built OCCT WASM {#self-built-occt-wasm}

*Area: Platform.*

- **Hypothesis:** a WASM build of OCCT 7.8, built by this project the way `@loumalouomega/gmsh-wasm`, `mmg-wasm` and `float-tetwild-wasm` were, can replace `opencascade.js` 1.1.1 with this codebase's call shapes unchanged. Its bindings list would be chosen for this codebase, and that could make kernel-blocked APIs reachable.
- **Evidence today:**
  - **The pin is old and alone.** `opencascade.js` 1.1.1 references OCCT `V7_4_0`, and its 2.0 beta has had no release since 2023. The Gmsh binary in the same extension already carries OCC 7.8.1. PrePoMax moved its CAD work to OCCT 8.0.1, natively, so check whether 8.0 is a better target than 7.8 before starting.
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
  - FreeCAD shows the cost of the full version ([FreeCAD review](#freecad-review)): thirteen joint types (fixed, revolute, cylindrical, slider, ball, distance, parallel, perpendicular, angle, rack and pinion, screw, gears, belt) and a dedicated constraint solver. This informs the decision below without making it.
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

- **One-pass Ball-field mesh quality-driven local repair loop** — rejected after probe (`scripts/probe/examples/quality-repair-loop.ts`, 2026-12-21): refining around the 10 worst `minSICN` element centroids (`Radius = 1.25 * baseSize`, `VIn = 0.35 * baseSize`) inflated elements by +150.8% on `bull.stp` (1,368 → 3,431) and +98.4% on `boeing_part.stp` (4,419 → 8,767) while making `boeing_part.stp` worst-element `minSICN` *worse* (0.039363 → 0.010433, 0.27×). **Revive only** with an alternative strategy that holds element growth under 30% and raises worst-element `minSICN` on `boeing_part.stp`.

- **Two-pass progressive tessellation for large assemblies (`draft` → `standard`)** — rejected after probe (`scripts/probe/examples/progressive-tess.ts`, 2026-12-21): OCCT's `STEPControl_Reader` is whole-file and dominates open latency (90.5% on `boeing_part.stp`, 67.3% on 40-solid `rear.stp`), yielding only 0.95× / 1.09× TTFF speedup while raising worker RSS by +50.1% / +44.4%. **Revive only** if a streaming STEP parser replaces `STEPControl_Reader`.
