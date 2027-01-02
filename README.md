# CAD-Preview

[![CI](https://github.com/loumalouomega/CAD-Preview/actions/workflows/ci.yml/badge.svg)](https://github.com/loumalouomega/CAD-Preview/actions/workflows/ci.yml) [![Docs](https://img.shields.io/badge/docs-online-blue)](https://loumalouomega.github.io/CAD-Preview/) [![VS Code Engine](https://img.shields.io/badge/VS%20Code-%5E1.80-blue?logo=visualstudiocode)](https://code.visualstudio.com/) [![Three.js](https://img.shields.io/badge/Three.js-r160-black?logo=threedotjs)](https://threejs.org/) [![OpenCascade.js](https://img.shields.io/badge/OpenCascade.js-1.x-orange)](https://ocjs.org/) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/) [![Rust](https://img.shields.io/badge/Rust-WASM-orange?logo=rust)](https://www.rust-lang.org/)

<a href="https://github.com/loumalouomega/meshioplusplus">
  <img src="https://raw.githubusercontent.com/loumalouomega/meshioplusplus/master/doc/logo/powered-by-meshioplusplus.png" alt="Powered by meshio++" width="240">
</a>

[![Set local mesh sizes, generate and inspect a Gmsh mesh, shell an enclosure, pattern flange holes, and fillet and counterbore a bracket.](images/workflow.gif)](https://loumalouomega.github.io/CAD-Preview/tutorials/)

**Tutorials** · [FE meshing](https://loumalouomega.github.io/CAD-Preview/tutorials/fea-prep) · [Enclosure](https://loumalouomega.github.io/CAD-Preview/tutorials/enclosure) · [Bolt-circle flange](https://loumalouomega.github.io/CAD-Preview/tutorials/bolt-circle-flange) · [Bracket](https://loumalouomega.github.io/CAD-Preview/tutorials/bracket)

A Visual Studio Code extension that previews and edits 3D CAD and mesh files directly in the editor. Open a supported file and CAD-Preview renders an interactive 3D view (orbit / pan / zoom); every edit persists to sidecars beside the source, and the source itself is written only by an explicit, confirmed save (Ctrl+S on a dirty tab, or an Export/Save-in-place pick).

B-rep (boundary-representation) formats are parsed and tessellated with [OpenCascade.js](https://ocjs.org/) (the OCCT CAD kernel compiled to WebAssembly). Already-triangulated mesh formats are loaded with native [Three.js](https://threejs.org/) loaders. Rendering is always Three.js.

## Supported formats

| Format      | Extensions      | Pipeline                                   |
| ----------- | --------------- | ------------------------------------------ |
| STEP        | `.step`, `.stp` | OpenCascade.js → `BRepMesh` tessellation   |
| IGES        | `.iges`, `.igs` | OpenCascade.js → `BRepMesh` tessellation   |
| BREP        | `.brep`         | OpenCascade.js → `BRepMesh` tessellation   |
| FreeCAD     | `.FCStd`        | stored shapes → OpenCascade.js → `BRepMesh` |
| SALOME      | `.xao`          | stored shape and groups → OpenCascade.js → `BRepMesh` |
| OpenSCAD CSG | `.csg`         | CSG parse → OCCT build → `BRepMesh`        |
| OpenSCAD Src | `.scad`        | bundled OpenSCAD WASM → `.csg` → same as above (user-installed `openscad` binary as fallback)   |
| STL         | `.stl`          | Three.js `STLLoader`                       |
| OBJ         | `.obj`          | Three.js `OBJLoader`                       |
| PLY         | `.ply`          | Three.js `PLYLoader`                       |
| glTF        | `.gltf`, `.glb` | Three.js `GLTFLoader`                      |
| 3MF         | `.3mf`          | Three.js `3MFLoader`; meshio++ on the host (meshing/compare/mass/measure/drawings/printability/draft/health/snapshots/shrinkwrap) |
| Collada     | `.dae`          | Three.js `ColladaLoader` (viewer + host; import-only) |
| AMF         | `.amf`          | Three.js `AMFLoader` (viewer + host; import-only) |
| USD         | `.usd` `.usda` `.usdc` `.usdz` | Three.js `USDLoader` (viewer + host; import-only) |
| VRML        | `.wrl` | Three.js `VRMLLoader` (mesh viewer + host, import-only; B-rep sources can export VRML 2.0) |
| FBX         | `.fbx` | Three.js `FBXLoader` (viewer + host; import-only) |
| VTK         | `.vtk`, `.vtu`  | meshio++ → STL boundary surface → Three.js |
| MED         | `.med`          | meshio++ → STL boundary surface → Three.js |
| CGNS        | `.cgns`         | meshio++ → STL boundary surface → Three.js |
| Exodus      | `.exo`, `.e`    | meshio++ → STL boundary surface → Three.js |
| XDMF        | `.xdmf`         | meshio++ → STL boundary surface → Three.js |
| Kratos MDPA | `.mdpa`         | meshio++ → STL boundary surface → Three.js |
| OpenFOAM    | `.foam`         | meshio++ (case staging) → STL boundary surface → Three.js |
| Gmsh Mesh   | `.msh`, `.msh2` | meshio++ → STL boundary surface → Three.js |
| Abaqus      | `.inp`          | meshio++ → STL boundary surface → Three.js |
| I-DEAS Universal | `.unv`     | meshio++ → STL boundary surface → Three.js |
| SU2         | `.su2`          | meshio++ → STL boundary surface → Three.js |
| INRIA Medit | `.mesh`         | meshio++ → STL boundary surface → Three.js |
| GiD Postprocess | `.post.msh` (+ its `.post.res` sibling) | meshio++ → STL boundary surface → Three.js |
| libMesh       | `.xda`, `.xdr`, `.xda.gz`, `.xda.bz2` | meshio++ → STL boundary surface → Three.js |
| Kratos CAD JSON | `.cad.json` | meshio++ → in-place linearization → Three.js; exact NURBS via the `iga_*` MCP tools |
| Tecplot binary | `.plt`    | meshio++ → STL boundary surface → Three.js |
| FEBio plot    | `.xplt`    | meshio++ → STL boundary surface → Three.js |
| INRIA Medit binary | `.meshb` | meshio++ → STL boundary surface → Three.js (the ASCII `.mesh` above and the binary share one reader) |
| MSC Marc post file | `.t19` | meshio++ → STL boundary surface → Three.js |
| Abaqus results | `.fil`    | meshio++ → STL boundary surface → Three.js |
| Ansys MAPDL results | `.rst` | meshio++ → STL boundary surface → Three.js (ReStructuredText caveat on open) |
| LS-DYNA d3plot | `.d3plot` | meshio++ → STL boundary surface → Three.js |
| Nastran OP2 results | `.op2` | meshio++ → STL boundary surface → Three.js |
| Nastran Bulk Data | `.bdf`   | detected as Nastran; a bulk-data deck this extension's own Gmsh export writes, hand-authored fixed/free/large-field decks, and a real MSC.Nastran/MSC.Patran-emitted deck open and mesh |

<details>
<summary>Format details and limitations</summary>

> The **Pipeline** column is how each format is *rendered*. STL, OBJ, PLY, glTF/GLB and the five host three.js-loader formats (Collada, AMF, USD, VRML, FBX) also have host-side triangle parsers (no webview, no OCCT) — `src/hostMeshLoaders.ts` runs three's own loaders under Node with the viewer's unit/axis normalization for the five — which is what lets **Compare Models**, **Mesh Health / Promote to B-rep**, **Repair**, drawings and headless meshing work on them as well as interactively. The glTF parser is geometry-only and cross-validated against three.js's own `GLTFLoader`; it also decodes Draco- and meshopt-compressed files (geometry only). **3MF** sits between: it displays through `3MFLoader` (colours kept), and meshio++ reads it host-side (scaled by its declared unit) for headless meshing, `compare_models`, boundary mass/measure, drawings, printability/draft, mesh health/promote/repair, software snapshots and shrinkwrap; `load_model` still reports route info only, `save_model` refuses it, and headless edit baking does not apply to 3MF sources.
>
> The last fifteen formats (VTK/VTU through Kratos CAD JSON, plus the seven meshio++ 17.3.0 rows below it — Nastran below is its own detection path) are imported as a triangulated **boundary surface** (meshio++, host-side) — same capabilities as an STL open (Parts, Edits, Export, Mass Properties, Measurement all work identically). Named cell regions in the source file now auto-become real, selectable/colourable Parts on first import (for a tetrahedral/triangular boundary); scalar-field and multi-material data beyond that still isn't preserved. OpenFOAM (`.foam`) is a case marker, not a mesh file — its real mesh lives in sibling files under `<parent>/constant/polyMesh/`, and import is geometry-only (no patch names or field data preserved). Gmsh Mesh / Abaqus / I-DEAS Universal / SU2 / INRIA Medit close a real export/import asymmetry — CAD-Preview's own FE Meshing panel already wrote these formats but couldn't re-open them. Nastran is detected as a bulk-data deck and works for `.bdf` files this extension's own Gmsh export writes (they open, preview, mesh and round-trip), hand-authored fixed/free/large-field decks, and a real MSC.Nastran/MSC.Patran 13.1-emitted `solid-bending.bdf` fixture (1×2×3 tetrahedral solid, volume 6). `.msh`/`.inp`/`.bdf` are ambiguous extensions (also used by ANSYS/FreeFem, and `.bdf` by X11 bitmap fonts) and are assumed to be this extension's own Gmsh/Abaqus/Nastran output, with a one-line status caveat on open. GiD Postprocess (`.post.msh`) is a sibling pair — geometry in the `.post.msh`, results in a `.post.res` found by stem convention — and is both importable and exportable; only the `.post.msh` is opened directly. **Kratos CAD JSON (`.cad.json`) holds an exact NURBS B-rep**: the view shows its stored sampling linearized, and the `iga_sample` / `iga_refine` / `iga_evaluate` MCP tools read the exact surfaces (re-sample at any density, refine exactly — geometry unchanged — writing a new `.cad.json`, and evaluate faces at (u, v) with derivatives/normals; a STEP/IGES source works too, since the full artifact attaches the same side channel to those reads). This is separate from the FE Meshing feature's own export path below, which writes a newly generated mesh, not the source file. The meshio++ 17.3.0 rows (Tecplot `.plt`, FEBio `.xplt`, Medit binary `.meshb`, Marc `.t19`, Abaqus `.fil`, Ansys `.rst`, LS-DYNA `.d3plot`) are the binary writers meshio++ 17.3.0 learned (PR #163): each was verified live before routing (the writer ran on this codebase's own FE-mesh output and the result re-opened and re-meshed), and both import and FE-mesh export reach them through the extension. Not adopted: Tecplot SZL (`.szplt`, needs TecIO this build does not link), DOLFINx VTX (`.bp`, needs ADIOS2), `nastran_h5` (`.h5` route collision), and lzma-compressed `.vtu` (refused by the published build). meshio++ 17.4.0's **Nastran OP2 results writer** (`.op2`) joined them with the 17.7.0 bump — verified to the same bar, and re-openable through this build's own OP2 reader (`lsdyna_binout` from the same PR stays unclaimed — no consumer).

</details>

## Features

CAD-Preview combines an interactive 3D viewer with non-destructive editing, sidecar-based project state, and optional engineering workflows. Its main capabilities are:

- **Explore models** — orbit, pan, zoom, projection, clipping, snapping, display controls, and saved viewpoints.
- **Model non-destructively** — transforms, booleans, features, sketches, curves, wireframe operations, and patterns.
- **Organize and reuse** — Parts, Standard Parts, BOM and hole tables, blank models, and portable sidecar state.
- **Export and mesh** — compatible 3D exports, SVG/DXF drawings, drawing sheets, and Gmsh/fTetWild/octree/octree-mesh/mesh-CAD FE meshing.
- **Inspect and automate** — measurements, annotations, mass properties, health checks, reports, batch operations, comparisons, and an MCP server.

<details>
<summary>Detailed feature reference</summary>

- **File menu**: a top menu bar with a **File ▾** dropdown — **New Blank Model…** (start an empty model and build it from scratch, see below), **Open…** (open another CAD/mesh file), **Save** (flush the parts/annotations/edits/mesh sidecars now; the CAD file itself stays read-only), **Save As…** and **Export…** (both run the Export flow), **Save Preprocess…** / **Load Preprocess…** (bundle/restore the CAD file plus whichever parts/annotations/edits/mesh sidecars exist as a single portable, checksummed `.zip` — restoring rejects a tampered archive or a destination whose extension doesn't match the archive's own format), **Import SVG…** / **Import DXF…** (import a traced `.svg`'s shape elements — with ancestor `transform`s composed in, so a real "convert text to outlines" export lands correctly — or a DXF's model-space `LINE`/`LWPOLYLINE`/`CIRCLE`/`ARC`/`ELLIPSE`/`SPLINE` entities (including `BLOCKS`/`INSERT` transforms and `$INSUNITS` unit scaling) as B-rep sketch ops, ready to Build → Surface, which now accepts an outer loop plus its holes as one op, / Extrude), **Export Silhouette SVG…** / **Export Silhouette DXF…** (write a 2D outline of the model as SVG or DXF — see [Export](#export) below), **Export Technical Drawing…** (the same outline WITH hidden-line removal — occluded edges dashed), and **Export Drawing Sheet…** (several views on one sheet at a shared scale with a title block — see [Export](#export) below). Every item is also a VS Code command; most have a keyboard shortcut (Ctrl+O / Ctrl+S / Ctrl+Shift+S / Ctrl+E / Ctrl+Alt+S / Ctrl+Alt+O, scoped to a focused CAD Preview tab). You can also drag a file onto the 3D view to open it, falling back to the **Open…** dialog if the drop doesn't expose a filesystem path.
- Interactive camera: orbit, pan, zoom (OrbitControls with damping); an **Ortho/Persp** toggle switches between orthographic and perspective projection at any time
- View-manipulation panel: stepped rotate (15° / 45° / 90°), pan, zoom, **Fit** (reframe in place) and **Ctr** (reset to the default isometric view); a **Clip** group with a live, solid-capped section plane — along **X/Y/Z**, or along an arbitrary normal derived from a selected planar face (**Face**) or three selected points (**3 Pts**); an **Appearance** group for a session-only background colour override, whole-model opacity, the ortho/perspective toggle, a **Units** selector (mm/cm/m/in/ft) that rescales Mass Properties/Measurement readouts — display-only, seeded from a STEP file's own declared unit when present (geometry itself is always internally consistent in millimetres regardless of the source file's unit) — and a **Grid size** field controlling the Transform Gizmo's grid-snap increment. The panel is collapsible — use the **⌄ / ⌃** button to hide or show it.
- Grid and entity-point snapping: **View ▾ → Snap to grid / Snap to points** make a Transform Gizmo Translate drag round to the Grid size increment and/or snap onto nearby existing vertices — both off by default, and can be combined.
- **Orientation cube** — use the labeled faces, bevels and corners for 26 standard views. The surrounding arrows turn or roll the view.
- Fit-to-view on open and on demand
- Shaded / wireframe toggle; edges can be shown/hidden independently of faces
- Axes and grid helpers
- Loading status indicator and error reporting — opening a STEP/IGES/BREP file for the first time (or after an external change) also shows a native, cancellable progress notification while it parses/tessellates; Cancel discards the result rather than interrupting the (uninterruptible) underlying computation. Routine edit-triggered re-tessellation stays on the lightweight status line only.
- **Samples and a walkthrough**: **CAD Preview: Open Sample…** copies one of three small bundled models (STEP, STL, OpenSCAD `.csg`) into a folder you pick and opens the copy; a *Get started* walkthrough on VS Code's Welcome page covers open, edit, mesh and connect-an-agent.
- **Start from scratch**: **File ▾ → New Blank Model…** (also a command, and a button in the Models view) creates an empty `.brep` document and opens it, so the whole Edits creation vocabulary — primitives, 2D sketch profiles, bottom-up wireframe modeling, booleans, fillets, patterns — can be used with no source file at all. The blank file stays empty and the geometry lives in its `.edits.json` sidecar, exactly as for an edited STEP; **Export…** bakes it into a standalone file.
- **Safe concurrency**: every kernel job is owned by its document — Cancel (or closing a tab) interrupts only that document's work, never another tab's, and an MCP client's `notifications/cancelled` cancels exactly that request's kernel work. An external write to a sidecar that lands while you have an unsaved change is a **conflict prompt** (reload or keep yours), never a silent overwrite either way.
- **Collapsible sidebar**: every sidebar section (Components, Parts, Edits, FE Mesh, Mass Properties, B-rep Health, Mesh Health, Region fit, Macros, Standard Parts) collapses to its header with a click, independently, so the panel can be reduced to what you're using. The layout is remembered per document in the `<model>.view.json` sidecar.
- **Parts**: define named groups by clicking volumes / surfaces / lines / points in the 3D view and assigning them to a part; assignments are colour-highlighted, listed in a tree panel, and saved to a `<model>.parts.json` sidecar — never written into the CAD source. Each part has a per-row eye-toggle, and a panel-level **⊙ Isolate** button shows only the selected part; both are display-only and compose with each other (never persisted). The Components tree has a matching per-row eye-toggle and a name filter. The Parts header can copy the BOM or the hole table (hole sizes, counts and nearest thread designation) as tab-separated text.
- **Standard Parts**: search the hosted [step.parts](https://www.step.parts) catalog (fasteners, bearings, connectors, extrusions, …) from a sidebar panel and insert a result as a new STEP document with one click (checksum-verified against the catalog's own recorded SHA-256, when present).
- **Edits**: apply non-destructive operations — **transforms** (move / rotate / scale / mirror, with a draggable 3D **Transform Gizmo** live-previewing the drag and optional grid/entity-point snapping), **booleans** (unite / subtract / intersect), **fillet/chamfer**, **feature modeling** (extrude / revolve / sweep / loft), **assembly** (explode / mate / **align** / **linear & circular pattern**), **primitive creation** (box/cube, sphere, cylinder, cone, torus, N-sided prism, wedge, holes/counterbore/countersink), **2D profile sketches** (circle, rectangle, N-sided polygon, ellipse, rounded rectangle, slot, trapezoid — pick one later as an extrude/revolve/sweep/loft profile), curves (polyline, 3-point arc, spline, Bézier, elliptical arc, helix), **modify** (shell, draft, split, section), **construction geometry** (any 2D sketch/curve can be marked reference-only — dimmed and excluded from feature profiles), and **bottom-up wireframe modeling** (points, lines, arcs → build a surface from a set of lines → build a volume from a set of surfaces); Explode has a live-preview slider that spreads the bodies as you drag before you commit it with Apply; operations are undoable, replayable, and saved to a `<model>.edits.json` sidecar — the CAD file is otherwise untouched, and edits are baked in on **Export** or a confirmed same-format **save in place** (which marks the baked prefix so replay continues after it; undo cannot cross the save point). (Transforms, booleans, explode, primitive creation, align, and pattern work on both B-rep and mesh; fillet/chamfer, feature modeling, mate, 2D profile sketches, curves, modify ops, and the wireframe/build ops are B-rep only.)
- **Command bar**: a one-line bar above the status bar runs edit operations by typing — `<command> [<json-body>]`, e.g. `addBox {"center":[0,0,0],"size":[10,5,3]}` or `translate {"targets":$sel,"vec":[5,0,0]}` (`$sel` is the live selection). Typed and panel-built ops share one validation and history, panel Applies echo their command back into the bar, Tab completes command names and entity ids, and a bare command opens its form.
- **Export**: convert the open model to a compatible format and save it via a native Save dialog, or write a 2D **silhouette SVG** outline of it — see [Export](#export) below
- **FE Meshing**: generate a finite-element mesh (nodes + triangles/tetrahedra) of the open model with [Gmsh](https://gmsh.info) compiled to WebAssembly, shown as an overlay on top of the existing view. Options (dimension, element size, algorithm, element order) are set in the **FE Mesh** panel and autosaved to a `<model>.mesh.json` sidecar alongside a generated, editable `<model>.geo` script; a generate also reports an element-quality summary (min/mean `minSICN` plus a histogram) alongside the node/element counts; **📤 Export** saves the mesh to disk in any format the panel's dropdown offers, defaulting to **Kratos MDPA** (hand-written, in either an Elements+Conditions or a Geometries layout, preserving named Parts as Kratos SubModelParts), or Gmsh `.msh`/`.msh2`/`.geo_unrolled`, VTK, **MED**, **CGNS**, **XDMF**, **VTU**, **HDF Mesh Format**, **AVS UCD**, **COMSOL Mphtxt**, **Netgen**, **FLAC3D**, **Well-Known Text**, **Flux**, **libMesh**, **Tecplot binary (.plt)**, **FEBio plot (.xplt)**, **Medit binary (.meshb)**, **MSC Marc post (.t19)**, **Abaqus results (.fil)**, **Ansys MAPDL results (.rst)**, **LS-DYNA d3plot (.d3plot)**, **Nastran OP2 results (.op2)** (the bolded formats all bridged through [meshio++](https://github.com/loumalouomega/meshioplusplus), since this Gmsh build has no writer for any of them), I-DEAS Universal, Abaqus, Nastran, SU2, INRIA Medit, STL, Diffpack, OFF. The CAD file stays read-only. For a dirty mesh-format source (holes, self-intersections, non-manifold edges) that Gmsh's own meshing rejects, an **Engine** choice in the panel switches to [fTetWild](https://github.com/wildmeshing/fTetWild), a tetrahedralizer built to survive exactly that input; the same `engine` option is available on `generate_mesh`/`export_mesh`, and a `repair_mesh` MCP tool writes a repaired, watertight STL from a dirty source. Named **saved presets** (global options only, with explicit units and a pinned engine) are shareable between the panel and the `save_mesh_preset` / `list_mesh_presets` / `apply_mesh_preset` MCP tools. Before meshing, the size readout shows a **calibrated element range and memory estimate** from the model's real volume and area (±25% on the calibration corpus; an advisory element budget warns, never blocks — `estimate_mesh_budget` headless), and the **Passages** panel measures annular gaps and slots against the requested size, suggesting a local Part size where a channel would get too few cells across (`analyze_passages`). After meshing, **Deviation** colours the mesh boundary by its distance from the CAD surface — geometric fidelity that element quality can't show (`measure_mesh_deviation`). See [GMSH Integration](https://loumalouomega.github.io/CAD-Preview/gmsh-integration) for details. A **Refinement sweep** meshes at several sizes and tabulates nodes, elements, time and element quality side by side.
- **MCP server**: a standalone [Model Context Protocol](https://modelcontextprotocol.io) server (`dist/mcp-server.js`) exposes the same load/edit/mesh/export pipeline to AI agents (e.g. Claude Code) headless, persisting to the same sidecar files the extension reads — see [MCP Server](#mcp-server) below. The server ships an `instructions` block injected by conforming clients before any tool call, read-only resources (`cad-preview://capabilities`, `cad-preview://op/{kind}`) for the full op catalog, and a distributable `skills/CAD-Preview/SKILL.md` skill that fires on tool availability — so agents receive the invariants (absolute paths, sidecar-only state, facts-not-verdicts) without spending a tool call. VS Code lists the server automatically, and **CAD Preview: Connect an agent…** copies a ready registration snippet for other clients.
- **Measurement tools**: measure distance, edge length, angle, and circle/arc radius directly in the 3D view — a display-only overlay, never an edit operation; a completed 2-point result renders as an actual **dimension** (arrowheads, witness marks, value label), and a result can optionally be **pinned** (📌) as a persisted, topology-anchored **annotation**, saved to a `<model>.annotations.json` sidecar and automatically re-matched to its anchored entity across topology-changing edits — the same best-effort geometric rebinding Parts already get. An optional **tolerance band** (nominal ± allowance) can be recorded on a pin; an out-of-band measurement is flagged by colour, and pinned annotations appear as dimension glyphs in Export Silhouette SVG/DXF drawings. Right-click any entity and choose **Pin note…** to pin a free-text note the same way (also headless via `pin_annotation` with `tool: "note"`). **Pin weld or finish symbol…** puts a weld or surface-finish symbol on an edge or face for drawings.
- **Printability facts**: the Advanced ▸ Analysis **Printability** panel (and the `check_printability` MCP tool) reports body closure, overhang area / plate contact / a support-volume upper bound per build direction, **sampled** wall thickness, and build-plate fit, with optional bundled FDM/SLA/SLS/MJF starter limits that name their sources. Facts only — rules it cannot measure are listed as not checked, and the overhang faces are coloured in the view.
- **Mass properties**: volume, surface area, length, center of mass, and moments of inertia for the whole model or a single selected entity — computed via OpenCascade.js's `BRepGProp` for B-rep sources, or entirely client-side for mesh sources.
- **B-rep validity report**: the **B-rep Health** panel (or the `check_brep_health` MCP tool) runs OpenCascade's own validity checker on the edited model and lists every flagged solid, shell, face and edge with its named status (e.g. `UnorientableShape`, `NotClosed`), plus open-boundary edge counts — read-only, facts only.
- **Screenshot**: save the current 3D view as a PNG via a native Save dialog.
- **Saved view bookmarks**: named inspection viewpoints per document (View ▾ menu) — save the current camera, display mode, and clip plane, restore any of them later into the focused pane, rename/replace/delete; persisted to `<model>.view.json` alongside the latest view.
- **Settings**: a handful of `cadPreview.*` VS Code settings (default background, mesh-size preset, grid/axes visibility, up-axis, opt-in single-letter command keys) for newly opened documents.
- **Simulation handoff manifest**: tick **Handoff manifest** on the FE Mesh export (or pass `manifest: true` to `export_mesh`) to also write `<mesh>.handoff.json` — source and edit-history fingerprints, options, unit, engine and kernel versions, output hashes, and how every Part landed in the mesh (empty and unresolved Parts, surfaces in no group, overlaps). `check_handoff_manifest` says later whether it still describes the model.
- **Preparation report**: **CAD Preview: Preparation Report…** (or `generate_prep_report`) writes `report.json` and a self-contained, script-free `report.html` gathering mass properties, BOM, hole table, mesh health, passages, the budget estimate vs the generated mesh, deviation and more — each section marked ok, partial, unavailable (with why) or skipped.
- **Batch export**: **CAD Preview: Batch Export…** (or the `batch_export` MCP tool) exports many files to STEP/IGES/BREP, technical drawings or drawing sheets in one go, one result row per file — a bad file never aborts the batch, sources are never written, and existing outputs are skipped unless you choose otherwise.
- **Compare Models**: diff two files solid-by-solid — matched by bounding-box-centroid proximity and volume similarity, reporting added/removed/matched solids with each match's raw centre displacement and volume delta (never a hidden moved/unchanged guess). STEP/IGES/BREP/CSG/SCAD, STL, OBJ, PLY, glTF/GLB, Collada/AMF/USD/VRML/FBX, meshio++ bridge formats and 3MF are supported, in any combination (meshio++/3MF compare their extracted boundary surface, reported surface-derived); display-only.

</details>

## Export

The **File ▸ Export…** menu item (or Ctrl+E) converts the currently displayed model to a compatible format. Available targets depend on the source file's pipeline:

| Source pipeline | Export targets |
| --- | --- |
| B-rep (STEP/IGES/BREP/CSG/SCAD) | the other B-rep formats (true OCCT writers) **+** STL/OBJ/PLY/glTF/3MF, XAO with Parts as groups (`.xao`) and VRML 2.0 (`.wrl`) |
| Mesh (STL/OBJ/PLY/glTF/3MF/Collada/AMF/USD/VRML/FBX) | the other mesh formats only (Collada, AMF, USD, VRML and FBX are never export targets for mesh sources) |

The source format itself is never offered. B-rep targets are written entirely in the extension host via OCCT; mesh targets are serialized in the webview from the already-tessellated Three.js model (there is no way to promote a triangle mesh back into a B-rep). glTF export always produces a single binary `.glb` file; 3MF export writes geometry only, with the chosen export unit applied to the coordinates *and* declared in the file (`unit="inch"` etc.). A B-rep → STL export can instead be **mesh-aware**: give the downstream volume-mesh cell size and a chordal fraction, and the STL is tessellated host-side at that tolerance (independent of the viewport) with the sampled chordal error reported — also headless as `export_tessellated_stl`. See [File Formats → Export](https://loumalouomega.github.io/CAD-Preview/file-formats#export) for details.

<details>
<summary>2D drawing exports and implementation notes</summary>

**File ▸ Export Silhouette SVG…** (and its **Export Silhouette DXF…** sibling) is a separate flow (a drawing, not a 3D model, so it never appears in the target list above): pick a view — **Current view**, or Front/Back/Top/Bottom/Left/Right/Iso — then an export unit, then a destination, and CAD-Preview writes a 2D **outline** of the model as a self-contained SVG (one `<path>`, no external references, 1 SVG user unit = 1 model unit with a physical size in mm, so it prints 1:1) or as a minimal DXF (`LWPOLYLINE`/`LINE`/`CIRCLE` entities over the same outline — tessellated circular runs are fitted back to true arcs and circles). Both menu items share the flow; only the serializer and default extension differ. Works for STEP/IGES/BREP/CSG/SCAD (edits baked in, from the current tessellation), STL/OBJ/PLY/glTF (pending edits baked in by the same mesh-edit engine the viewer uses) and meshio++/3MF sources (their extracted boundary surface).

> It is an **outline — no hidden-line removal**. Back-facing geometry isn't drawn, but neither are interior feature edges that don't lie on a silhouette. For a drawing that also shows what's behind the part (interior feature edges, occluded runs dashed), use **File ▸ Export Technical Drawing…** instead — same view/unit picks, no separate menu of its own. Neither draws OpenCascade's hidden-line machinery, which is unavailable in the bundled WASM build; both derive from triangle adjacency instead, which is also why they work for mesh files and not just B-rep. Accuracy depends on consistent triangle winding; a mixed-winding mesh draws spurious interior lines.

**File ▸ Export Drawing Sheet…** places several views (front/top/right/iso by default) on ONE sheet at a shared scale — the ordinary drafting-workflow output the single-view exports above don't give you. A settings form picks views, projection, paper (**Fit**, or A4–A0 with the largest standard scale that fits), scale and the title-block fields, then a destination — no unit pick, since a sheet's scale ratio is only meaningful in the model's native millimetres. Views are laid out orthographically (first-angle/ISO by default: top below front, right view to its left; third-angle mirrors both) inside a frame with a title block, and a pinned measurement is drawn once, in whichever view shows it at true length. Scale can be automatic, a standard ratio or any custom ratio; title-block fields cover drawn by, drawing number, revision and material; reusable **templates** are shared with the `export_drawing_sheet` MCP tool.

</details>

## MCP Server

**Remesh existing FE meshes:** **FE Mesh → Remesh (MMG)**, closed until you click it (also the
`remesh_mesh` MCP tool) refines/coarsens a linear triangle/tetra mesh or a mesh
generated with the current settings. It writes a new `.med` mesh and rebound
Parts sidecar, preserves named cell regions, and warns that result fields are
dropped. See [MMG remeshing](doc/gmsh-integration.md#mmg-remeshing) for sizes,
memory limits and unsupported inputs. It is not an automatic quality optimiser.

CAD-Preview ships a standalone MCP (Model Context Protocol) stdio server so AI agents can drive the same pipeline headless — load models, apply edit operations, manage parts and parametric variables, and generate/export FE meshes — with no VS Code involved. It persists to the same `.edits.json`/`.parts.json`/`.mesh.json` sidecars the extension reads, so agent edits show up when you open the file (and never touches the CAD source file). After `npm run build`, register it with e.g. Claude Code:

```bash
claude mcp add cad-preview -- node /absolute/path/to/CAD-Preview/dist/mcp-server.js
```

<details>
<summary>Capabilities and limitations</summary>

B-rep sources (STEP/IGES/BREP) get the full pipeline; mesh-format sources are more limited headless. See [MCP Server](https://loumalouomega.github.io/CAD-Preview/mcp-server) for the tool reference and capability matrix.

</details>

## Architecture

OpenCascade.js (the WASM kernel) runs in the **Node extension host**, not in the webview. The host reads the file, tessellates B-rep shapes, and sends plain geometry buffers (base64-encoded typed arrays) to the webview. The webview runs only Three.js and is responsible for rendering and camera interaction. This keeps the WASM out of the webview (no CSP issues), keeps activation fast (the kernel is lazy-loaded only on the first B-rep open), and means pure-mesh files never load the WASM at all.

<details>
<summary>Runtime data flow</summary>

```
Extension host (Node)                    Webview (Chromium)
  read file bytes                          Three.js scene + OrbitControls
  OpenCascade.js parse + tessellate  ───▶  build BufferGeometry from buffers
  → base64 {positions, indices}            render, orbit/pan/zoom, toolbar
             — or —
  asWebviewUri(file)                 ───▶  STL/OBJ/PLY/GLTFLoader.loadAsync(url)
```

</details>

## Development

```bash
npm install        # install dependencies
npm run build      # build extension host + webview bundles (esbuild) and type-check
npm run watch      # rebuild on change
npm test           # run unit tests (vitest)
```

<details>
<summary>Contributing and local fixtures</summary>

Questions or fixes welcome: see [doc/contributing.md](doc/contributing.md) for the development workflow, and use the **issue forms** (bug report / feature request) and the **PR checklist** that GitHub surfaces when opening an item — carrying your reproduction steps and a possible non-confidential fixture is what makes a report actionable.

Press **F5** in VS Code to launch an Extension Development Host, then open any supported file from `examples/`:

| Fixture                   | Format                      |
| ------------------------- | --------------------------- |
| `examples/STP/bull.stp`   | STEP (B-rep, OCCT pipeline) |
| `examples/STL/cube.stl`   | STL mesh                    |
| `examples/OBJ/cube.obj`   | OBJ mesh                    |
| `examples/PLY/cube.ply`   | PLY mesh                    |
| `examples/GLTF/cube.gltf` | glTF mesh                   |

</details>

## Packaging

<details>
<summary>Build and install a VSIX</summary>

```bash
npm run package    # produces cad-preview.vsix
code --install-extension cad-preview.vsix
```

</details>

## Documentation

Full documentation is available at **https://loumalouomega.github.io/CAD-Preview/**

Source lives in the [`doc/`](doc/) folder, built with [VitePress](https://vitepress.dev/) and deployed automatically to GitHub Pages on every push to `master`. See [`.github/workflows/docs.yml`](.github/workflows/docs.yml).

Non-goals and known constraints are recorded in the [Roadmap](doc/roadmap.md).

## CI

<details>
<summary>CI and dependency maintenance</summary>

GitHub Actions runs on every push and pull request to `master`: builds the extension, runs unit tests, and uploads a `.vsix` artifact. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

Dependencies are kept current and vetted by two mechanisms in `.github/`: [Dependabot](.github/dependabot.yml) opens weekly update PRs (and raises security alerts) for `npm` and GitHub Actions dependencies, and the [Dependency Review](.github/workflows/dependency-review.yml) workflow blocks any pull request that introduces a package with a known moderate-or-worse vulnerability.

</details>

## Licensing

[kkss-common](https://www.npmjs.com/package/kkss-common) 1.1.0 supplies batched loop areas and the interface modules shared with Mesh, under MIT. The bundles include the Wasm bytes for offline use and ship the notice in `dist/kkss-common-LICENSE.txt`. Small inputs and calls before initialization use the scalar implementation.

CAD-Preview's own source code is distributed under the **MIT License** — see [LICENSE](LICENSE). The packaged VS Code extension (`.vsix`) also ships separately loaded WebAssembly modules and other third-party components (including GPL- and LGPL-licensed kernels) that retain their respective licenses, notices, and source/relinking obligations; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (included in the `.vsix`).

<details>
<summary>Dependency licenses and licensing history</summary>

CAD-Preview bundles [`@loumalouomega/gmsh-wasm`](https://github.com/loumalouomega/GMSH-JS), which compiles the Gmsh mesh generator and statically links it (together with OpenCASCADE Technology) into a single WebAssembly binary. Gmsh is distributed under the **GNU General Public License, version 2 or later** (GPL-2.0-or-later), with a linking exception that covers Netgen, METIS, OpenCASCADE, and ParaView.

The packaged `.vsix` ships these WASM modules as separate runtime files rather than linking them into CAD-Preview's own source code, so CAD-Preview itself is licensed **MIT** (restored from `GPL-3.0-or-later`, which it used for the combined distribution starting 2026-09-24 when the OpenSCAD WASM port landed). The **combined `.vsix` distribution** still carries GPL-3.0-compatible obligations for the shipped [`@loumalouomega/openscad-wasm`](https://github.com/loumalouomega/openscad-wasm) (GPL-3.0-or-later), [`@loumalouomega/gmsh-wasm`](https://github.com/loumalouomega/GMSH-JS) (GPL-2.0-or-later), and LGPL-3.0-or-later MMG/meshio++ binaries; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

OpenCASCADE Technology (OCCT) is used in two places in this extension: directly, via [`opencascade.js`](https://github.com/donalffons/opencascade.js), for the native B-rep read/export pipeline, and indirectly, inside gmsh-wasm's meshing pipeline. OCCT is licensed under the **GNU Lesser General Public License, version 2.1**, with an additional exception granted by its authors.

Anyone who needs to use Gmsh under terms other than the GPL can obtain a separate commercial license directly from its authors at [gmsh.info](https://gmsh.info).

The MCP server bundle additionally includes [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) and [`zod`](https://github.com/colinhacks/zod), both distributed under the **MIT License** — GPL-compatible, so bundling them into the shipped extension is fine. [`@xmldom/xmldom`](https://github.com/xmldom/xmldom) (the DOMParser shim the host triangle readers use for Collada and AMF, bundled into the extension/MCP/kernel-worker bundles) is also **MIT**-licensed — GPL-compatible. [`fflate`](https://github.com/101arrowz/fflate) (used to build/read the Save/Load Preprocess `.zip` archives, in both the extension and MCP server bundles) is also **MIT**-licensed. [`@meshioplusplus/wasm`](https://github.com/loumalouomega/meshioplusplus) (mesh I/O for VTK/MED/CGNS/Exodus/XDMF/MDPA and more, compiled to WebAssembly, used to import those formats and to export generated FE meshes to MED/CGNS) is **MIT**-licensed — but since v17.2.0 the npm package ships two artifact pairs, and this extension stages and loads the **FULL** one (`meshioplusplus_wasm_full`, `dist/meshio/`), because it is a strict superset of the lean pair: the same core plus OpenCASCADE 7.6.3 (STEP/IGES reading and the `fit_cad` mesh-to-CAD fit), zstd, lz4 and bzip2. The package's own licence expression for that pair is `MIT AND (LGPL-2.1-only WITH OCCT-exception-1.0)`: the compiled full `.wasm` statically links OpenCASCADE Technology under its **LGPL-2.1 with the OCCT exception**, which is compatible with the combined work's **GPL-3.0-or-later** (LGPL-2.1 §3 permits GPLv2-or-later relicensing). The LGPL's relinking obligation is met the way upstream documents it in the package's `THIRD_PARTY_NOTICES.md` (staged beside the artifact at `dist/meshio/THIRD_PARTY_NOTICES.md`): the artifact is reproducible from the meshio++ source at this version's tag via `build/build-wasm-deps.sh --full` (which pins OpenCASCADE to tag `V7_6_3`, commit `b079fb9877ef64d4a8158a60fa157f59b096debb`, unmodified) and `build/configure-wasm.sh --full-only --build`, so a modified OpenCASCADE can be substituted and relinked. The lean pair is deliberately not shipped.

Since 18.0.0 the FULL `@meshioplusplus/wasm` artifact additionally links **MMG 5.8** (LGPL-3.0-or-later) and **Netgen** (LGPL-2.1-only) statically; both are compatible with the combined work's GPL-3.0-or-later terms (LGPL-2.1 §3 permits relicensing to the GPL), and the artifact's staged `THIRD_PARTY_NOTICES.md` carries their texts. Its ELAS library (GPL-3.0) is deliberately not linked. The extension currently calls neither linked library (see the 18.0.0 triage in `doc/roadmap.md`).

[`manifold-3d`](https://github.com/elalish/manifold) (mesh booleans and holes whose output is closed and manifold; `manifold.wasm` is staged at `dist/manifold/` with its licence text) is **Apache-2.0**-licensed, compatible with the combined work's **GPL-3.0-or-later**.

[`float-tetwild-wasm`](https://github.com/loumalouomega/fTetWild) (the optional, alternative volume-mesh engine for dirty triangle meshes — see [Features](#features) below) is **MPL-2.0**-licensed, including the compiled `.wasm` binaries as shipped in its npm package. MPL-2.0 is a weak, file-level copyleft license that is explicitly compatible with GPL relicensing (MPL-2.0 §3.3) — the "Incompatible With Secondary Licenses" notice that would block that is not attached to this codebase's source, confirmed by checking its actual license file. Bundling it does not, on its own, require any particular GPL version — fTetWild's own dependency set (geogram, libigl, Eigen, spdlog, fmt) is BSD-3/MPL-2.0/MIT throughout, with no CGAL or GMP in the compiled binary. CAD-Preview's own source is MIT while the combined `.vsix` distribution remains GPL-3.0-compatible; see `doc/roadmap.md`'s "Non-goals" for TetGen/CGAL/ParMmg.

[`@loumalouomega/mmg-wasm`](https://github.com/loumalouomega/MMG-WASM) **0.1.0**
(MMG **5.8.0**, the optional remesher) is **LGPL-3.0-or-later**, compatible with
the combined work's **GPL-3.0-or-later** licence. Its CJS glue remains external
under `node_modules/@loumalouomega/mmg-wasm/`, its binary is separately
replaceable at `dist/mmg-core.wasm`, and the VSIX includes the package's LGPL
text beside this project's GPL text. No library modifications are made; source
and build instructions are at [MMG-WASM](https://github.com/loumalouomega/MMG-WASM)
and [MMG](https://github.com/MmgTools/mmg). You may replace/rebuild these library
files and debug modifications; no restriction on reverse engineering for that
purpose is imposed. Redistribution must retain the notices and satisfy the
applicable source/relinking obligations, not merely copy the WASM binary.

[`@salusoft89/planegcs`](https://github.com/Salusoft89/planegcs) (FreeCAD's
PlaneGCS 2D constraint solver, compiled to WebAssembly; the sketch solver
behind `solve_sketch`) is **LGPL-2.0-or-later**, compatible with the combined
work's **GPL-3.0-or-later** licence. Its ESM glue + `.wasm` are staged under
`dist/planegcs/` (real files, located via `import.meta.url` like the other
kernels); the package's licence text ships beside its files. You may
replace/rebuild these library files and debug modifications; redistribution
must retain the notices and satisfy the applicable source/relinking
obligations.

[`@loumalouomega/openscad-wasm`](https://github.com/loumalouomega/openscad-wasm)
(OpenSCAD compiled to WebAssembly, Manifold backend by default, CGAL included —
evaluates `.scad` to the `.csg` this extension imports, with no `openscad`
binary on `PATH`) is **GPL-3.0-or-later**, compatible with the combined work's
**GPL-3.0-or-later**. Its CJS glue remains external under
`node_modules/@loumalouomega/openscad-wasm/`, its binary is separately
replaceable at `dist/openscad-core.wasm` (the package's own bundled copy is
dead weight and is not shipped), and the VSIX includes the package's `LICENSE`,
`NOTICE` and `THIRD_PARTY_NOTICES.md` obligations via the package itself.
No library modifications are made; source (the `openscad` submodule at the
pinned commit plus `scripts/build-deps.sh` / `scripts/build-wasm.sh`) and build
instructions are at [openscad-wasm](https://github.com/loumalouomega/openscad-wasm).
The user-installed `openscad` binary remains as a fallback for constructs the
WASM path declines (`import()`/`surface()`, missing includes, over the staging
caps). The 3D-text tool `add_text` bundles **Barlow Regular** (Copyright 2017
The Barlow Project Authors, <https://github.com/jpt/barlow>) under the **SIL
Open Font License 1.1**, staged at `dist/fonts/Barlow-Regular.ttf` with its
licence text at `dist/fonts/OFL.txt`; the font is separate data with no
copyleft effect on the combined work.

[`draco3d`](https://github.com/google/draco) (Google Draco, **Apache-2.0**; decodes `KHR_draco_mesh_compression` glTF) and [`meshoptimizer`](https://github.com/zeux/meshoptimizer) (**MIT**; decodes `EXT_meshopt_compression` glTF) are bundled for compressed glTF/GLB support. Apache-2.0 is compatible with the combined work's GPL-3.0-or-later (not with GPLv2, which is why this arrived with the relicense). The Draco decoder WebAssembly and its loader glue ship under `dist/draco/` beside the Apache-2.0 text (`dist/draco/LICENSE`); no modifications are made. Both decoders run only when a compressed file is opened.

The Rust/WASM `crates/cad-core` compute core (licensed **MIT** with CAD-Preview) statically links `kkss-common` (**MIT**), which holds the kernels CAD-Preview shares with Mesh, and `wasm-bindgen` and `ryu`, both dual-licensed **MIT / Apache-2.0** — compatible with both MIT and the combined `.vsix`'s GPL-3.0-compatible terms. `ryu` supplies shortest round-trip float digits for the ASCII STL writers (`weldedMeshToStlBytes`, `scaleStlBytes`).

[`node-hid`](https://github.com/node-hid/node-hid) (SpaceMouse 6DOF input — only the extension-host bundle, loaded lazily) is **MIT OR X11**-licensed, including the per-platform `.node` prebuilds as shipped in its npm package — GPL-compatible, so bundling the linux-x64 / darwin-arm64 / darwin-x64 / win32-x64 prebuilds is fine. Only those four prebuilds ship (other platforms get a clear message, not a crash); the package is never imported by the MCP/kernel bundles.

### Attribution

- **Gmsh** — C. Geuzaine and J.-F. Remacle. <https://gmsh.info>
- **OpenCASCADE Technology (OCCT)** — <https://dev.opencascade.org>
- **meshio++** — V. Mataix Ferrándiz. <https://github.com/loumalouomega/meshioplusplus>
- **fTetWild** — Y. Hu, T. Schneider, B. Wang, D. Zorin, D. Panozzo. <https://github.com/wildmeshing/fTetWild>
- **Draco** — Google. <https://github.com/google/draco>; **meshoptimizer** — A. Kapoulkine. <https://github.com/zeux/meshoptimizer>
- **MMG** — MMG Consortium / MmgTools. <https://www.mmgtools.org>; WASM bindings: V. Mataix Ferrándiz. <https://github.com/loumalouomega/MMG-WASM>
- **OpenSCAD** — The OpenSCAD Authors. <https://openscad.org>; WASM build: V. Mataix Ferrándiz. <https://github.com/loumalouomega/openscad-wasm>
- **Barlow font** — The Barlow Project Authors. <https://github.com/jpt/barlow> (SIL Open Font License 1.1)

</details>

## License

This extension's own source code is licensed under the **MIT License** — see [LICENSE](LICENSE). Bundled WebAssembly modules and other third-party components in the generated `.vsix` keep their own licenses and notices — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<details>
<summary>Planar Kratos exports</summary>

Planar Kratos workflows can export 2D domain elements and line boundary conditions
with named Parts; see [planar exports](doc/gmsh-integration.md#planar-simulation-exports).

</details>

## Shared problem types

Configure a simulation on named Parts. Save a draft and export a matching case with a single MDPA element mesh.

KKSS provides `../problemtypes` as a sibling of this viewer. For a standalone build, run `git clone https://github.com/loumalouomega/KKSS-Problemtypes.git ../problemtypes` from the viewer root if that checkout is absent. Edit shared sources in [KKSS-Problemtypes](https://github.com/loumalouomega/KKSS-Problemtypes). See the [Problemtypes roadmap](https://github.com/loumalouomega/KKSS-Problemtypes/blob/master/doc/roadmap.md) for open solver and case work.
