# Edit Operations Reference

Every non-destructive edit operation in CAD Preview — whether applied from the Edits panel, the lower command bar, a parametric script, or the MCP server (`apply_edit_ops`) — validates against the same schema in `src/editOps.ts` and `src/opCommands.ts`.

For a step-by-step introduction, see [Getting Started](./getting-started.md) and [MCP Server](./mcp-server.md).

## Worked example

A `parametric` script combining a box primitive, a variable-driven fillet, and a linear pattern:

```parametric
[
  { "op": "addBox", "center": [0, 0, 0], "size": [20, 10, 10] },
  { "op": "fillet", "edges": ["edge-0"], "radius": 2 },
  { "op": "patternLinear", "targets": ["solid-0"], "direction": [1, 0, 0], "spacing": 30, "count": 2 }
]
```

## Operation catalog (generated)

The table below is generated from `OP_PARAM_DOCS` (`src/opCommands.ts`), `opCatalog.ts`, `BREP_ONLY_OPS`, and `TOPOLOGY_CHANGING_OPS`. Do not edit inside the markers by hand — run `npm run docs:gen` to update.

<!-- GENERATED:EDIT_OPS:START -->
Total edit op kinds: **60**.

| Op kind | Catalogue button | Key | Engines | Topology-changing | Parameters |
| --- | --- | --- | --- | --- | --- |
| `translate` | Move | `M` | B-rep + Mesh | no | `{targets: id[], vec: [x,y,z]} (the viewer's Move gizmo commits the snapped vec for a single target when "Snap to points" is on; a multi-target drag previews snapping only)` |
| `rotate` | Rotate | — | B-rep + Mesh | no | `{targets: id[], axisPoint: [x,y,z], axisDir: [x,y,z], angleDeg: n}` |
| `scale` | Scale | — | B-rep + Mesh | no | `{targets: id[], center: [x,y,z], factors: [sx,sy,sz]}` |
| `mirror` | Mirror | — | B-rep + Mesh | no | `{targets: id[], planePoint?: [x,y,z], planeNormal?: [x,y,z], planeId?: string (plane-N from planes sidecar — XOR with planePoint/planeNormal and midplaneFaces; planePoint/planeNormal may ride alongside as cache), midplaneFaces?: [faceId, faceId] (planar, parallel — XOR with planePoint/planeNormal)}` |
| `boolean` | Unite / Subtract / Intersect | — | B-rep + Mesh | yes | `{kind: "union"\|"subtract"\|"intersect", a: solidId[], b: solidId[]}` |
| `fillet` | Fillet | `F` | B-rep only | yes | `{edges: edgeId[], radius: n>0 (start radius), radius2?: n>0 (end radius: variable-radius fillet; a chain of edges is ordered end-to-start and interpolated by length)}` |
| `chamfer` | Chamfer | `C` | B-rep only | yes | `{edges: edgeId[], distance: n>0, distance2?: n>0 (asymmetric, needs face), angleDeg?: 0<n<90 (distance-angle, needs face), face?: faceId}` |
| `extrude` | Extrude | `E` | B-rep only | yes | `{profile: faceId \| profileEdges: edgeId[] (exactly one), dir: [x,y,z], length: n>0 \| upToFace: faceId (exactly one of length/upToFace; planar terminator — extrusion runs to its plane, miss/parallel skips), thin?: n>0, thinOuter?: 0<=n<=thin}` |
| `revolve` | Revolve | `R` | B-rep only | yes | `{profile: faceId \| profileEdges: edgeId[] (exactly one), axisPoint: [x,y,z], axisDir: [x,y,z], angleDeg: n, thin?: n>0, thinOuter?: 0<=n<=thin}` |
| `sweep` | Sweep | — | B-rep only | yes | `{profile: faceId \| profileEdges: edgeId[] (exactly one), path: edgeId, thin?: n>0, thinOuter?: 0<=n<=thin}` |
| `loft` | Loft | — | B-rep only | yes | `{profiles: faceId[] (>=2) \| profileEdgeSets: edgeId[][] (>=2, exactly one form), guides?: edgeId[] (one guide-rail wire steering the loft — resampled intermediates through plain ThruSections, NOT kernel rail wiring; exactly 2 closed sections, no thin; 3+ sections refuse — ThruSections has no guide binding in this build, probed 2026-12-14), takeoff?: {startDeg?: number, endDeg?: number} (approximate takeoff: rim angle in degrees to the section plane, in (0, 90), reached by ONE displaced near-end resampled station per requested end — never an exact tangent/curvature constraint; closed sections only, no thin, XOR guides), thin?: n>0, thinOuter?: 0<=n<=thin, smoothing?: boolean (surface smoothing across sections — the only loft quality knob with a measured effect; continuity/par-type/max-degree settings are accepted by the kernel but change nothing, so they are not exposed)}` |
| `explode` | Explode | — | B-rep + Mesh | no | `{factor: n}` |
| `mate` | Mate | — | B-rep only | no | `{faceA: faceId, faceB: faceId (both planar)}` |
| `shell` | Shell | `S` | B-rep only | yes | `{thickness: n!=0 (negative hollows inward), openingFaces: faceId[] (>=1), join?: "arc"\|"intersection"\|"tangent" (default arc)}` |
| `draft` | Draft | — | B-rep only | yes | `{faces: faceId[], angleDeg: 0<n<90, planePoint?: [x,y,z], planeNormal?: [x,y,z], planeId?: string (plane-N from planes sidecar; planePoint/planeNormal may ride alongside as cache) (neutral plane + pull direction; omitted = each face's own plane). NOTE: this WASM build's draft engine (BRepOffsetAPI_DraftAngle.Build) is kernel-broken — the op validates but reports applied:false with a diagnostic}` |
| `unifySameDomain` | Unify faces | — | B-rep only | yes | `{} (no parameters): merge adjacent faces and edges that lie on the same underlying surface/curve — e.g. the seam a boolean union leaves between coplanar faces — via ShapeUpgrade_UnifySameDomain. Acts on the whole model; a model with nothing to merge is left unchanged and reported as not applied. Renumbers face/edge ids (Parts are rebound or dropped, never repointed)` |
| `midSurface` | Mid-surface | — | B-rep only | yes | `{} (no parameters): extract the mid-surface of a thin-walled part — pairs opposite faces analytically (plane pairs under t < 0.25*min-extent, coaxial cylinder pairs), offsets each OUTER face inward by t/2 (cylinders from the outer skin; inner-cylinder offset trims to half the arc), trims plane-pair junctions to each other's mid-planes, sews the sheet and appends it beside the solids (the solids stay). A part with no thin-walled pairs is left unchanged and reported as not applied. Renumbers face/edge ids` |
| `defeature` | Defeature | — | B-rep only | yes | `{faces: faceId[] (>=1): faces to remove as recognized features (fillets, chamfers) via BRepAlgoAPI_Defeaturing; the solid heals behind them}` |
| `splitByPlane` | Split | — | B-rep only | yes | `{targets: solidId[], planePoint?: [x,y,z], planeNormal?: [x,y,z], planeId?: string (plane-N — XOR; cache may ride alongside), midplaneFaces?: [faceId, faceId] (XOR), extendFace?: faceId (planar face extended to a big tool face — XOR with the plane sources), extrudeEdges?: {edgeIds: edgeId[] (straight edges), dir: [x,y,z]} (curtain swept from the edges — XOR), keep: "both"\|"positive"\|"negative" (positive = the planeNormal side; for extendFace its face normal, for a curtain cross(edgeDir, dir))}` |
| `splitFace` | Split face | — | B-rep only | yes | `{face: faceId, edgeIds: edgeId[] (>=1, on the face; several edges forming one connected polyline split via the wire form), points: [[x,y,z],[x,y,z]] (straight segment, distinct — exactly one of edgeIds/points), projectDir?: [x,y,z] (non-zero; parallel-projects the splitting edge(s) onto the face along it first via BRepProj_Projection, so a curve floating above/over a curved face still splits it): splits the face into two regions along the splitting edge via BRepFeat_SplitShape; the edge must lie on the face and reach its boundary, else the op is skipped with a diagnostic. Renumbers face/edge ids (Parts/annotations rebind; a Part on a split half is dropped with a warning when its centroid no longer matches)}` |
| `rib` | Rib | — | B-rep only | yes | `{spineEdges: edgeId[] (open wire, assembled in any order), dir: [x,y,z], thin: n>0 (required; symmetric — thinOuter must be absent or exactly thin/2), upTo: faceId (planar terminator — wall runs to its plane plus one thin of embed, then fuses), blendRadius?: n>=0 (junction blend; default thin/4; 0 = fuse only)}` |
| `wrap` | Wrap | — | B-rep only | yes | `{profile: faceId (flat sketch face — face-only, no profileEdges form; holed profiles supported, e.g. a letter with a counter — each hole is cut out of the developed shell), target: "cylinder"\|"cone", axisPoint: [x,y,z], axisDir: [x,y,z], radius: n>0, halfAngleDeg?: 0<n<90 (cone only, required; refused on cylinder), thickness: n>0 (total, symmetric about the developed surface), variant: "emboss"\|"engrave"\|"standalone", targets?: solidId[] (required for emboss/engrave, refused for standalone)}` |
| `section` | Section | — | B-rep only | yes | `{targets: solidId[], planePoint?: [x,y,z], planeNormal?: [x,y,z], planeId?: string (plane-N — XOR; cache may ride alongside), midplaneFaces?: [faceId, faceId] (XOR)}` |
| `frameMembers` | Frame | — | B-rep only | yes | `{edgeIds: edgeId[] (straight skeleton edges only — a curved edge refuses), profile: {section: "tube"\|"bar"\|"angle", widthMm: n>0, heightMm: n>0, wallMm: n>=0} (snapshotted dimensions; tube needs 0<2*wall<min(w,h), angle 0<wall<min(w,h), bar wall=0), angleDeg?: n (profile rotation about each member axis, default 0), corner?: "mitre"\|"butt" (default "mitre"; "mitre" is degree-2 only — a 3+ member vertex refuses; "butt" supports degree-3+ T/cross/corner junctions by picking a collinear through-pair or longest member and terminating branches at its outer face). Sweeps the profile along every edge and trims the joints, then fuses all members into the model}` |
| `addBox` | Box | — | B-rep + Mesh | yes | `{center: [x,y,z], size: [dx,dy,dz] (full extents)}` |
| `addSphere` | Sphere | — | B-rep + Mesh | yes | `{center: [x,y,z], radius: n>0}` |
| `addCylinder` | Cylinder | — | B-rep + Mesh | yes | `{center: [x,y,z] (base), axis: [x,y,z], radius: n>0, height: n>0}` |
| `addCone` | Cone | — | B-rep + Mesh | yes | `{center: [x,y,z] (base), axis: [x,y,z], radius1: n>0, radius2: n>=0 (0 = apex), height: n>0}` |
| `addTorus` | Torus | — | B-rep + Mesh | yes | `{center: [x,y,z], axis: [x,y,z], majorRadius: n>0, minorRadius: n>0 (< majorRadius)}` |
| `addPrism` | Prism | — | B-rep + Mesh | yes | `{center: [x,y,z] (base), axis: [x,y,z], radius: n>0 (circumradius, or apothem when circumscribed), sides: int>=3, height: n>0, circumscribed?: boolean}` |
| `addWedge` | Wedge | — | B-rep only | yes | `{center: [x,y,z], axis: [x,y,z], up: [x,y,z], dx: n>0, dy: n>0, dz: n>0, ltx: n>=0}` |
| `addHole` | Hole | `H` | B-rep + Mesh | yes | `{targets: solidId[], position: [x,y,z] (mouth), axis: [x,y,z] (into material), radius: n>0, depth: n>0}` |
| `addCounterboreHole` | C'bore | — | B-rep + Mesh | yes | `{targets: solidId[], position: [x,y,z], axis: [x,y,z], radius: n>0, depth: n>0, cbRadius: n>radius, cbDepth: n<depth}` |
| `addCountersinkHole` | C'sink | — | B-rep + Mesh | yes | `{targets: solidId[], position: [x,y,z], axis: [x,y,z], radius: n>0, depth: n>0, csRadius: n>radius, csAngleDeg: 0<n<180}` |
| `addCircleProfile` | Circle | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], radius: n>0, planeId?: "plane-N" (with optional offsetU/offsetV in-plane offsets; center/normal then ride as resolved cache and may be omitted when authoring)}` |
| `addRectangleProfile` | Rectangle | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], width: n>0, height: n>0, planeId?: "plane-N" (with optional offsetU/offsetV and rotationDeg about the plane normal; center/normal/up then ride as resolved cache and may be omitted when authoring)}` |
| `addPolygonProfile` | Polygon | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], radius: n>0 (circumradius, or apothem when circumscribed), sides: int>=3, circumscribed?: boolean, planeId?: "plane-N" (with optional offsetU/offsetV and rotationDeg; center/normal/up then ride as resolved cache and may be omitted when authoring)}` |
| `addEllipseProfile` | Ellipse | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], radiusX: n>0, radiusY: n>0}` |
| `addRoundedRectangleProfile` | Rounded | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], width: n>0, height: n>0, cornerRadius: 0<2r<min(w,h)}` |
| `addSlotProfile` | Slot | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], length: n (> width), width: n>0}` |
| `addTrapezoidProfile` | Trapezoid | — | B-rep only | yes | `{center: [x,y,z], normal: [x,y,z], up: [x,y,z], bottomWidth: n>0, topWidth: n>0, height: n>0}` |
| `addPoint` | Point | — | B-rep only | yes | `{position: [x,y,z], coincident?: "reuse"\|"independent"} (coincident: what to do when position matches an existing point-N — reuse adds no entity, independent adds a second point; default independent, with a note)` |
| `addLine` | Line | — | B-rep only | yes | `{start: [x,y,z] \| "point-N", end: [x,y,z] \| "point-N", coincident?: "reuse"\|"independent"} — coincident (addLine/addThreePointArc/addPolyline/addSpline/addBezier): what to do when a RAW (non-point-N) first/last position matches an existing point-N — reuse snaps it there and shares that vertex (no new point), independent builds its own vertex (default, with a note). any position slot of the curve ops (addLine/addArc/addPolyline/addThreePointArc/addSpline/addBezier/addEllipseArc/addHelix) may be a point-N id (or {id: "point-N", at: [x,y,z]}) naming an existing point, resolved against the model as of that op; an id whose point has moved or been renumbered is re-anchored by its recorded position (a warning), else the op is skipped with a diagnostic` |
| `addArc` | Arc | — | B-rep only | yes | `{center: [x,y,z] \| "point-N", normal: [x,y,z], radius: n>0, startAngleDeg: n, endAngleDeg: n (CCW about normal)}` |
| `addPolyline` | Polyline | — | B-rep only | yes | `{points: ([x,y,z] \| "point-N")[] (>=2; >=3 when closed), closed: boolean}` |
| `addThreePointArc` | 3-Pt Arc | — | B-rep only | yes | `{p1, p2, p3: each [x,y,z] \| "point-N" (non-collinear)}` |
| `addSpline` | Spline | — | B-rep only | yes | `{points: ([x,y,z] \| "point-N")[] (>=2; approximating fit, endpoint-exact)}` |
| `addParametricCurve` | f(s) Curve | — | B-rep only | no | `{x: expr, y: expr, z?: expr (default "0") — expressions in the parameter s and the document variables; sMin: n, sMax: n (> sMin), samples: integer 2..2000, as?: "spline"\|"polyline" (default spline; approximating fit, endpoint-exact), closed?: boolean (polyline only, >=3 samples), close?: boolean (>=3 samples, no guide: also draws the straight segment from the last sample back to the first and builds the planar face that loop bounds — a free face that extrude/revolve take directly via its face-N id; supersedes closed), plane?: {origin: [x,y,z], normal: [x,y,z], up: [x,y,z]} (sketch plane: world = origin + x·u + y·v + z·n; default the world XYZ frame)} — evaluated on read into cached samples drawn as addSpline/addPolyline, so a changed variable re-evaluates the curve` |
| `addBezier` | Bezier | — | B-rep only | yes | `{controlPoints: ([x,y,z] \| "point-N")[] (>=2)}` |
| `addEllipseArc` | Ell. Arc | — | B-rep only | yes | `{center: [x,y,z] \| "point-N", normal: [x,y,z], up: [x,y,z], radiusX: n>0, radiusY: n>0, startAngleDeg: n, endAngleDeg: n}` |
| `addHelix` | Helix | — | B-rep only | yes | `{center: [x,y,z] \| "point-N" (base), axis: [x,y,z], radius: n>0, pitch: n>0, turns: n>0}` |
| `addSurfaceFromLines` | Surface | — | B-rep only | yes | `{edges: edgeId[] (a single connected loop, or several disjoint closed loops forming exactly ONE outer boundary plus its holes — e.g. a letter "O"'s outer ring + inner ring build one holed face; a set spanning more than one outer loop is refused)}` |
| `addVolumeFromSurfaces` | Volume | — | B-rep only | yes | `{faces: faceId[] (must sew into a closed shell)}` |
| `addSurfaceFilling` | Fill Surface | — | B-rep only | yes | `{edges: edgeId[] (>=3 boundary edges forming one closed loop; the face is a smooth, generally non-planar patch interpolating them — approximate, not an exact analytic surface)}` |
| `addEdgeSlot` | Edge Slot | — | B-rep only | yes | `{edge: edgeId, width: n>0}` |
| `filletProfile` | Round Corner | — | B-rep only | yes | `{edges: [edgeId, edgeId] (two adjacent straight or circular-arc segments — in one sketch wire, or in two wires sharing only the corner endpoint, e.g. an addLine plus an addArc — they meet at the corner), radius: n>0 (arc fillet) XOR chamfer: n>0 (bevel; distance along edges[0]), chamfer2?: n>0 (distance along edges[1]; chamfer only)}. Trims both segments and inserts the arc/bevel inside the same wire, so an extrude afterwards has the analytic area; apply once per corner. Radius/chamfer must be shorter than the adjacent segments (skipped with a diagnostic otherwise); straight or circular segments only (splines refuse)` |
| `align` | Align | — | B-rep + Mesh | no | `{targets: solidId[], axis: "x"\|"y"\|"z", extent: "min"\|"center"\|"max", to: n}` |
| `patternLinear` | Linear Pattern | `P` | B-rep + Mesh | yes | `{targets: solidId[], direction: [x,y,z], spacing: n!=0, count: int>=2 (total instances, incl. original)}` |
| `patternCircular` | Circular Pattern | — | B-rep + Mesh | yes | `{targets: solidId[], axisPoint?: [x,y,z], axisDir?: [x,y,z], midaxisOf?: [faceId\|edgeId, faceId\|edgeId] (parallel cylinder axes or straight edges — XOR with axisPoint/axisDir), angleDeg: n, count: int>=2 (total instances, incl. original)}` |
| `drill` | Drill | — | B-rep only | yes | `{targets: solidId[], profile: faceId \| profileEdges: edgeId[] (exactly one), pick?: "outer"\|"all"\|region indices (0 = outer boundary, 1..N = inner loops in order — omitted = face as modeled, holes preserved), dir: [x,y,z], length: n XOR upToFace: faceId (planar terminator; length derived by plane distance, single-region profiles only)}` |
<!-- GENERATED:EDIT_OPS:END -->
