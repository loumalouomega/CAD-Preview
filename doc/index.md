---
layout: home

hero:
  name: CAD Preview
  text: Interactive 3D CAD and mesh previews in VS Code
  tagline: Open a STEP, IGES, BREP, STL, OBJ, PLY, glTF, 3MF, Collada, AMF, USD, VRML, or FBX file — CAD Preview renders it instantly inside the editor with full orbit, pan, and zoom.
  actions:
    - theme: brand
      text: Get Started
      link: /getting-started
    - theme: alt
      text: Tutorials
      link: /tutorials/
    - theme: alt
      text: Architecture
      link: /architecture
    - theme: alt
      text: GitHub
      link: https://github.com/loumalouomega/CAD-Preview

features:
  - icon: 🏗️
    title: B-rep Tessellation via OpenCascade.js
    details: STEP, IGES, and BREP files are parsed and tessellated by the OCCT kernel (compiled to WebAssembly). The WASM runs in the Node extension host — never in the webview — so there are no CSP issues and pure-mesh files never pay the WASM startup cost. A cancellable progress notification appears for a cold-cache load (initial open, external reload); routine edits stay near-instant thanks to base-shape caching.

  - icon: 🎨
    title: Native Three.js Mesh Loading
    details: STL, OBJ, PLY, and glTF/GLB files are loaded directly by Three.js loaders via a webview URI. No host round-trip, no tessellation — just fast native parsing.

  - icon: 🧭
    title: Orientation Cube & View Controls
    details: A labeled orientation gizmo mirrors the current camera direction. Click any face to snap to that standard view. The collapsible view-controls panel lets you step-rotate, pan, zoom, fit, or reset the view without touching the mouse — plus a live, solid-capped clipping plane along an axis or any face-derived normal, a background/opacity Appearance group, and a perspective/orthographic toggle.

  - icon: 🌲
    title: Component Tree Panel
    details: For multi-solid B-rep assemblies or multi-mesh glTF files, a component tree panel shows the hierarchy. Click any node to highlight that solid in the 3D view.

  - icon: 🏷️
    title: Define Parts (Volumes / Surfaces / Lines / Points)
    details: Click solids, faces, edges, or vertices in the 3D view and assign them to named parts (FEM sub-model-parts). Assignments are colour-highlighted, listed in a panel, and autosaved to a `<model>.parts.json` sidecar, never into the CAD source. Per-part eye-toggles and a panel-level Isolate button (plus a matching filter/eye-toggle on the Components tree) let you focus on just the geometry you're working on, display-only and never persisted.

  - icon: 🔩
    title: Standard Parts Catalog
    details: Search the hosted step.parts catalog (fasteners, bearings, connectors, extrusions, …) from a sidebar panel and insert a result as a new STEP document with one click — checksum-verified against the catalog's own recorded SHA-256 when present.

  - icon: ✏️
    title: Non-destructive Editing
    details: Apply transforms (move / rotate / scale / mirror — with a draggable 3D Transform Gizmo live-previewing the drag, plus optional grid/entity-point snapping), booleans (unite / subtract / intersect), fillet/chamfer, feature modeling (extrude / revolve / sweep / loft), assembly ops (explode / mate / align / linear & circular pattern), primitive creation (box/cube, sphere, cylinder, cone, torus, prism, wedge, holes/counterbore/countersink), 2D profile sketches and curves (circle, rectangle, polygon, ellipse, rounded rectangle, slot, trapezoid, spline, Bézier, helix, …) for use as extrude/revolve/sweep/loft profiles, modify ops (shell, draft, split, section), construction geometry (guide-marked reference-only sketches), edge slots, SVG import (trace a `.svg`'s paths into sketch polylines), and bottom-up wireframe modeling (points, lines, arcs → surfaces from lines → volumes from surfaces). Edits are undoable, replayable, and autosaved to a `<model>.edits.json` sidecar — the CAD file is otherwise untouched, and edits are baked in on Export or a confirmed same-format save in place.

  - icon: 🔬
    title: Display Modes & Grid Helpers
    details: Six rendering modes — Shaded, Wireframe, X-Ray, Hidden Lines, Flat/unlit, and a GiD-style Geometry structure view — plus world-space axes and a reference grid, all from the view-controls panel and toolbar.

  - icon: 🚀
    title: Lazy WASM, Fast Activation
    details: The OpenCascade.js kernel is initialized only on the first B-rep open and then memoized. Opening STL or glTF files never loads the WASM at all. Extension activation is instant.

  - icon: 💾
    title: Export to a Compatible Format
    details: Convert the open model and save it via a native dialog. B-rep files (STEP/IGES/BREP/CSG/SCAD) can export to each other (true OCCT writers) or to any mesh format; mesh files can export to other mesh formats.

  - icon: 📐
    title: Silhouette SVG/DXF Export
    details: Write a 2D outline of the model as a self-contained SVG or a minimal DXF — pick the current view or a standard one (Front/Back/Top/Bottom/Left/Right/Iso), pick a unit, save. Works for STEP/IGES/BREP/CSG/SCAD (edits baked in) and STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX, and prints 1:1 at 1 unit per model unit. An outline, not a dimensioned technical drawing — there is no hidden-line removal.

  - icon: 📄
    title: Multi-View Drawing Sheets
    details: Export a technical drawing sheet with several views (front/top/right/iso by default) laid out at one shared scale, orthographically aligned per first- or third-angle projection, inside a frame with a title block. "Fit" sizes the sheet to the views at 1:1; a named ISO paper size (A4–A0) picks the largest standard scale that fits. A pinned measurement is drawn once, in whichever view shows it at true length.

  - icon: 🧮
    title: FE Mesh Generation and Remeshing
    details: Generate a finite-element mesh of the open model with Gmsh compiled to WebAssembly, shown as an overlay on top of the existing geometry, alongside a quality summary (min/mean element quality plus a histogram). Options autosave to a `<model>.mesh.json` sidecar plus a generated `<model>.geo` script; export the result as hand-written Kratos MDPA (the default, preserving named Parts as SubModelParts) or any Gmsh format the panel offers (.msh, .msh2, .geo_unrolled, VTK, I-DEAS Universal, Abaqus, Nastran, SU2, INRIA Medit, STL, Diffpack, OFF). For a dirty mesh-format source Gmsh's own meshing rejects, an Engine choice switches to fTetWild, a tetrahedralizer built to survive holes/self-intersections/non-manifold edges. The CAD file stays read-only.

  - icon: 🔁
    title: MMG Remeshing
    details: Refine/coarsen linear triangle or tetrahedral FE meshes with MMG, from an original meshio-readable file or freshly generated edited geometry. Writes a new MED mesh with named cell regions and rebound Parts. Result fields are dropped with warnings; hex/quad/quadratic input is refused. Not an automatic quality optimiser.

  - icon: 🤖
    title: MCP Server for AI Agents
    details: A standalone Model Context Protocol stdio server (`dist/mcp-server.js`) exposes the same load/edit/mesh/export pipeline headless — no VS Code required. Agents like Claude Code can apply edit operations, manage parts and parametric variables, generate/export FE meshes, and query mass properties, persisting to the same sidecar files the extension reads. See the MCP Server reference page.

  - icon: 📏
    title: Measurement & Mass Properties
    details: Measure distance, edge length, angle, and circle/arc radius directly in the 3D view — a display-only overlay, never persisted. The Mass Properties panel computes volume, area, length, center of mass, and moments of inertia for the whole model or a single selected entity, via OpenCascade.js's BRepGProp for B-rep sources or client-side triangle math for mesh sources.

  - icon: 📷
    title: Screenshot & Settings
    details: Save the current view as a PNG via the toolbar or Command Palette. A handful of cadPreview.* VS Code settings (background colour, mesh-size preset, grid/axes visibility, up-axis) set cross-document defaults for newly opened files.
---

## See It in Action

[![The CAD Preview editor — 3D viewer, orientation cube, Components/Parts/Edits/FE Mesh sidebar, toolbar, and view controls.](/screenshots/viewer-main.png)](/getting-started)

<p style="text-align:center; opacity:0.75; margin-top:-0.5rem;"><em>Previewing a STEP model with colour-coded parts, parametric variables, and every panel live. The <a href="/tutorials/">tutorials</a> build a real part start to finish; <a href="/getting-started">Getting Started</a> is the panel-by-panel reference.</em></p>

<div style="display:flex; gap:1rem; flex-wrap:wrap; justify-content:center; margin-top:1.5rem;">
  <img src="/screenshots/edits-geometry.png" alt="Geometry creation ops" style="max-width:240px; flex:0 1 220px;" />
  <img src="/screenshots/parts-panel.png" alt="Named colour-coded parts" style="max-width:240px; flex:0 1 220px;" />
  <img src="/screenshots/mesh-overlay.png" alt="Generated FE mesh overlay" style="max-width:400px; flex:0 1 360px;" />
</div>

## Supported Formats

| Format | Extensions      | Pipeline                               |
| ------ | --------------- | -------------------------------------- |
| STEP   | `.step`, `.stp` | OpenCascade.js → BRepMesh tessellation |
| IGES   | `.iges`, `.igs` | OpenCascade.js → BRepMesh tessellation |
| BREP   | `.brep`         | OpenCascade.js → BRepMesh tessellation |
| FreeCAD | `.FCStd`       | Stored shapes → OpenCascade.js → BRepMesh |
| SALOME | `.xao`          | Stored shape and groups → OpenCascade.js → BRepMesh |
| OpenSCAD CSG | `.csg`     | CSG parse → OCCT build → BRepMesh       |
| OpenSCAD Src | `.scad`    | bundled OpenSCAD WASM → `.csg` → same as above (binary fallback) |
| STL    | `.stl`          | Three.js `STLLoader`                   |
| OBJ    | `.obj`          | Three.js `OBJLoader`                   |
| PLY    | `.ply`          | Three.js `PLYLoader`                   |
| glTF   | `.gltf`, `.glb` | Three.js `GLTFLoader`                  |
| 3MF    | `.3mf`          | Three.js `3MFLoader`; meshio++ on the host (meshing/compare/mass) |
| Collada | `.dae`         | Three.js `ColladaLoader` (viewer + host; import-only) |
| AMF | `.amf`         | Three.js `AMFLoader` (viewer + host; import-only) |
| USD | `.usd` `.usda` `.usdc` `.usdz` | Three.js `USDLoader` (viewer + host; import-only) |
| VRML | `.wrl` | Three.js `VRMLLoader` (mesh viewer + host, import-only; B-rep sources can export VRML 2.0) |
| FBX | `.fbx` | Three.js `FBXLoader` (viewer + host; import-only) |

Plus [VTK (`.vtk`), VTU (`.vtu`), MED (`.med`), CGNS (`.cgns`), Exodus (`.exo`, `.e`), XDMF (`.xdmf`), Kratos MDPA (`.mdpa`), OpenFOAM (`.foam`), Gmsh Mesh (`.msh`, `.msh2`), Abaqus (`.inp`), I-DEAS Universal (`.unv`), SU2 (`.su2`), INRIA Medit (`.mesh`), GiD Postprocess (`.post.msh`), libMesh (`.xda`, `.xdr` and their `.gz`/`.bz2` pairings), Kratos CAD JSON (`.cad.json` — an exact NURBS B-rep the `iga_sample`/`iga_refine`/`iga_evaluate` tools read), Nastran Bulk Data (`.bdf`), and the meshio++ 17.3.0 binary writers Tecplot (`.plt`), FEBio plot (`.xplt`), Medit binary (`.meshb`), MSC Marc post (`.t19`), Abaqus results (`.fil`), Ansys MAPDL results (`.rst`), LS-DYNA d3plot (`.d3plot`), plus 17.4.0's Nastran OP2 results (`.op2`)](/file-formats#meshio-bridge-formats-vtk-med-cgns-exodus-xdmf-kratos-mdpa-openfoam-and-more) via the host-side meshio++ bridge — Gmsh Mesh, Abaqus, I-DEAS Universal, SU2, INRIA Medit and Nastran close a real export/import asymmetry (this codebase's own FE Meshing panel wrote them but couldn't reopen them). SVG and DXF are not rendering formats but appear at both ends of the pipeline: **Import SVG…**/**Import DXF…** trace a 2D drawing's geometry into sketch polylines/profile ops, and **Export Silhouette SVG…/…DXF…** write a 2D outline of the model back out.

## Badges

[![CI](https://github.com/loumalouomega/CAD-Preview/actions/workflows/ci.yml/badge.svg)](https://github.com/loumalouomega/CAD-Preview/actions/workflows/ci.yml) [![Docs](https://img.shields.io/badge/docs-online-blue)](https://loumalouomega.github.io/CAD-Preview/) [![VS Code Engine](https://img.shields.io/badge/VS%20Code-%5E1.80-blue?logo=visualstudiocode)](https://code.visualstudio.com/) [![Three.js](https://img.shields.io/badge/Three.js-r160-black?logo=threedotjs)](https://threejs.org/) [![OpenCascade.js](https://img.shields.io/badge/OpenCascade.js-1.x-orange)](https://ocjs.org/) [![License](https://img.shields.io/badge/license-GPL--2.0--or--later-blue)](https://github.com/loumalouomega/CAD-Preview/blob/master/LICENSE) [![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
