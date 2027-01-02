# Host ↔ Webview Protocol

The extension host and the webview communicate through VS Code's `postMessage` / `onDidReceiveMessage` bridge. Messages are plain JavaScript objects — no `Transferable`s, no `SharedArrayBuffer`.

All types are defined in `src/protocol.ts`.

---

## Shared Types

### `TreeNode`

```typescript
interface TreeNode {
  id: string
  label: string
  faceCount?: number      // only on solid nodes (B-rep)
  children?: TreeNode[]
}
```

Represents one node in the component hierarchy. `id` matches the `groupId` in `EncodedMesh` (for B-rep) or `userData.groupId` on a `THREE.Mesh` (for mesh formats).

### `EncodedMesh`

```typescript
interface EncodedMesh {
  positions: string   // base64-encoded Float32Array (XYZ vertex positions)
  indices: string     // base64-encoded Uint32Array (triangle indices, 0-based)
  groupId: string     // parent solid id this face belongs to
  faceId: string      // stable per-face entity id (e.g. "face-3")
}
```

One encoded mesh per **face** (B-rep). Geometry is base64-encoded for safe `postMessage` transport. `groupId` links the face to its solid's `TreeNode.id`; `faceId` is the stable per-face entity id used by part assignments and picking.

### `EncodedEdge`

```typescript
interface EncodedEdge {
  positions: string   // base64-encoded Float32Array — consecutive points form a polyline
  edgeId: string      // stable per-edge entity id (e.g. "edge-12")
  smooth: boolean      // tangent patch-seam continuation, not a real feature edge
  detail: boolean      // straight edge between two small faces (display-only classification)
}
```

One per **unique edge** (B-rep), discretized to a polyline. In a model with several solids `solid` names the one it outlines, and a point carries the same field, so that a preview that moves a solid moves them too. Shared edges are de-duplicated host-side; `edgeId` is stable across reopen of an unchanged file. `smooth` (roadmap "Display-edge classification, as a flag", closed) flags a tangent continuation between two faces — e.g. a NURBS-patch seam on what's conceptually one curved surface — via a dihedral-angle test between the two adjacent faces' surface normals at the shared edge (`src/edgeEnumeration.ts`'s `classifyEdgeSmoothness`); it is pure display metadata, never a filter — dropping an edge server-side would renumber every later `edge-N` id. The webview's "Hide smooth edges" toggle (View ▾ menu) is the only consumer. `detail` is the matching opt-in classification for straight edges between two small faces (both adjacent face bbox diagonals ≤ 10 % of the model diagonal and `min(area) / modelDiag² < cadPreview.detailEdgeAreaRatio`, default 0.01; `src/detailEdges.ts` / `meshExtract.ts`'s `classifyEdgeDetails`) — also pure display metadata, never a filter; the webview's "Hide detail edges" toggle consumes it.

### `EncodedPoint`

```typescript
interface EncodedPoint {
  position: string   // base64-encoded Float32Array, length 3 (XYZ)
  pointId: string     // stable per-vertex entity id (e.g. "point-5")
}
```

One per **unique vertex** (B-rep) — every vertex in the shape, including the model's own corners as well as any user-added standalone points. Points are resolved as operands only by the eight curve-creation ops, whose coordinate slots may name a `point-N` (see `pointRefs` under `EditOp`); no other op takes a point id.

### `EntityType` and `Part`

```typescript
type EntityType = 'volume' | 'surface' | 'line' | 'point'

interface Part {
  name: string
  color: string       // CSS hex, e.g. "#ff8800"
  volumes: string[]   // solid ids
  surfaces: string[]  // face ids (last-good cache when selector is set)
  lines: string[]     // edge ids
  points: string[]    // point ids
  meshSize?: number   // optional Gmsh target element size for local refinement
  density?: number    // optional material density, g/cm³ (BOM mass, get_mass_properties mass)
  meshGrading?: MeshGrading   // optional distance-graded sizing around the part (B-rep only)
  meshStructured?: MeshStructured   // optional transfinite divisions per meshed edge + optional grading (B-rep only)
  meshBoundaryLayer?: MeshBoundaryLayer   // optional anisotropic boundary layer along the part's edges (2-D meshes, B-rep only)
  selector?: SelectorQuery   // re-executable query naming surfaces; host re-resolves it (annotation+cache)
  selectorOpKind?: string    // producing op's kind at synthesis time (stale-index guard)
  thicknessMm?: number       // optional shell/surface thickness in model mm (mid-surface Parts, set_part)
  symmetryFraction?: number  // optional symmetry-role cut-face Part fraction (0 < f <= 1; 0.5 per half cut)
}
```

A `Part` is a user-defined named group (FEM sub-model-part). Entity ids are the stable topological ids above (`solid-*`, `face-*`, `edge-*`, `point-*`), or, for mesh formats, stable per-object ids (`node-*`) for volumes/surfaces (mesh formats have no assignable lines or points). Parts are persisted in the JSON sidecar — see [File Formats](./file-formats.md). When `selector` is set, the host re-resolves it against the current op list on open and after every op-list change and overwrites `surfaces` only on an oracle-clean result; otherwise the cache freezes with a warning (including when the stored op index now addresses a different op kind — checked via `selectorOpKind`).

### `Annotation`

```typescript
type MeasureTool = 'distance' | 'edgeLength' | 'angle' | 'radius'

interface AnnotationTolerance {
  nominal: number    // target value, same unit as the measurement (mm / degrees)
  plus: number       // allowed deviation above nominal (>= 0)
  minus: number      // allowed deviation below nominal (>= 0); symmetric ± when equal to plus
  measured: number   // raw numeric measurement frozen at pin time
}

interface Annotation {
  id: string
  tool: MeasureTool | "note"               // "note" = free-text note: no linePoints, no tolerance
      | "weld" | "finish"                   // drawing symbol on one edge or face, see `symbol`
  label?: string
  text: string                              // frozen readout, e.g. "12.5 mm"
  anchorPoint: [number, number, number]     // frozen world-space label position
  linePoints: [number, number, number][]    // frozen world-space overlay line points (0 or 2)
  volumes: string[]
  surfaces: string[]
  lines: string[]
  points: string[]
  tolerance?: AnnotationTolerance           // optional tolerance band, recorded at pin time
  symbol?: DrawingSymbol                    // only with "weld" or "finish"
}

interface DrawingSymbol {
  type: "fillet" | "square" | "v"           // weld
      | "basic" | "machined" | "as-is"      // finish
  side?: "arrow" | "other" | "both"         // the rest belongs to welds only
  length?: string                           // e.g. "3x50(100)"
  allAround?: boolean
  tail?: string                             // e.g. the process number "135"
}
```

A persisted, topology-anchored measurement (roadmap "Persisted, topology-anchored annotations", closed) — a "pinned" result from the interactive Measure tool (or headlessly via the MCP `pin_annotation` tool) that survives closing the file, unlike the tool's own session-only overlay. Structurally shaped like `Part` (same four `EntityType`-keyed id buckets) so it can be rebound across topology-changing edits with the identical machinery `Part` already uses — see `src/entityRebind.ts`'s `remapPartEntityIds`. `text`/`anchorPoint`/`linePoints` are a frozen snapshot of the result at pin time, never recomputed on redisplay; only "detached" (none of its anchor ids currently resolve in the loaded model) is computed live, in the webview. Persisted in `<model>.annotations.json` — see [File Formats](./file-formats.md).

`tool: "note"` (roadmap Tier 1 "Parity gaps") is a free-text note rather than a measurement: `text` IS the note (cleaned to one line, capped at 500 characters when pinned via `pin_annotation`), `linePoints` is always empty and there is no tolerance band — the sidecar parser forces both, and drops an empty note. It is pinned interactively from the viewer's right-click menu (**Pin note…**, anchored to the clicked entity at the clicked world point) or headlessly via `pin_annotation`, lists in the Measure ▾ Saved list as `Note: <text>`, and bakes into SVG/DXF drawings as a bare label at its anchor. An older build drops note entries when it reads the sidecar.

`tool: "weld"` and `tool: "finish"` are symbols for drawings (`src/drawingSymbols.ts`). `text` is the weld's size or the finish's requirement and may be empty; `linePoints` is always empty and there is no band. An entry without a known `symbol.type` is dropped. A symbol stands for exactly one edge or face, and `anchorPoint` is any point near the place to mark: drawings move it onto the edge or face. Across edits it follows only an edge or face that stayed exactly in place (`remapAnnotationEntityIds` in `src/entityRebind.ts`), because the looser match of other annotations could put it on a neighbour. Once detached, it is left off drawings with a warning.

The optional `tolerance` field (roadmap "Tolerance-band fact checks on exact measurements") records a nominal-plus-band intent captured from the Measure panel's inline fields at pin time. `measured` is the raw numeric value frozen alongside the band, so the webview can re-derive the in/out-of-band label colour on every redisplay without parsing the formatted `text` back into a number. Facts only: nothing stores a pass/fail verdict — `src/toleranceBand.ts`'s shared `evaluateToleranceBand` computes it at render time (the same pure module the MCP `check_tolerance` tool uses, so headless and interactive math cannot drift). A malformed band is dropped tolerantly by the sidecar parser (band only — the annotation survives). A toleranced pin renders as `"<text> [nominal ±tol]"`, with an out-of-band pin's label frame and Saved-list row coloured by the derived tone; its dimension glyph in SVG/DXF silhouette exports carries the same decorated label.

### `ConstructionPlane`

```typescript
interface ConstructionPlane {
  id: string                                // "plane-N" — stable, never reused
  name: string                              // user-editable
  point: [number, number, number]           // a point ON the plane
  normal: [number, number, number]          // unit
  derivedFrom?: string                      // display-only provenance
}
```

A named datum plane (roadmap "A named, persisted construction-plane entity", Phase 3 closed), persisted in `<model>.planes.json` — see [File Formats](./file-formats.md).

**It stores resolved vectors, never a live face reference.** A plane derived from `face-12` keeps that face's plane, not a pointer to it, matching the convention `align`'s `to` coordinate already set. This is what keeps planes entirely out of `src/entityRebind.ts`: unlike `face-N`, a plane is never renumbered by replay, so a topology-changing op leaves it byte-identical while `parts`/`annotations` are rebound around it. `derivedFrom` (`"face-12"`, `"clip plane"`, `"entered"`) is recorded for display only and is deliberately never resolved back to geometry.

Ids are never reused — the next is the highest existing N plus one — so deleting a plane and adding another cannot resurrect the old id under a new meaning. The sidecar parser normalizes `normal` on read (a hand-edited `[0, 0, 10]` still yields a unit vector) and drops a plane whose normal is zero-length, since that describes no plane at all.

### `ViewState`

```typescript
type DisplayMode = 'shaded' | 'wireframe' | 'xray' | 'hiddenLines' | 'flat' | 'geometry'
type ClipAxis = 'x' | 'y' | 'z'

interface ClipPlaneState {
  axis: ClipAxis                             // preset; ALWAYS present, even beside `normal`
  offsetFrac: number                         // -1..1 across the bbox extent ALONG the active normal
  normal?: [number, number, number]          // optional explicit unit normal; WINS over `axis`
}
type PaneLayoutId = '1x1' | '1x2' | '2x1' | '2x2'

interface PaneViewState {
  viewDirection: [number, number, number]   // target → camera, normalized — per pane
  cameraUp: [number, number, number]        // per pane
  orthographic: boolean                      // per pane — projection is per-pane like direction
}

interface ViewState {
  viewDirection: [number, number, number]   // focused/single-pane direction (target → camera, normalized)
  cameraUp: [number, number, number]        // focused/single-pane up
  orthographic: boolean                      // focused/single-pane projection
  displayMode: DisplayMode                   // global — one value for the whole document
  zebra?: { count: number; axis: "x"|"y"|"z" } // additive; omitted at the default (8, "y")
  browserOpen?: boolean                      // additive; written only when the Browser section is shown
  clip: ClipPlaneState | null                // global — null = clipping off
  layout?: PaneLayoutId                      // split-view layout; absent/"1x1" = single pane (Phase 2)
  panes?: PaneViewState[]                    // one per pane of `layout`, row-major; absent = single pane
  collapsedPanels?: string[]                 // sidebar sections collapsed to their header, by panel id
  sidebarWidth?: number                      // resizable sidebar width in px; absent = 220 default
  bookmarks?: ViewBookmark[]                 // named saved viewpoints (View ▾ menu); session-persisted per document
  ribbonTab?: string                         // ribbon command strip's active tab; absent = "model"
  ribbonCompact?: boolean                    // ribbon labels hidden; written only when true
  ribbonHidden?: boolean                     // whole ribbon strip hidden (menubar Ribbon button); written only when true
  editsGridOpen?: boolean                    // Edits panel's op button grid expanded; written only when true
  formsDocked?: boolean                      // Edits operation form docked over the viewport (top right); written only when true
}
```

Persisted camera orientation, display mode, ortho/perspective, and clip plane (roadmap "View-state persistence", closed) — see [File Formats](./file-formats.md) for the `<model>.view.json` sidecar. Deliberately does **not** include explode-preview state (session-only by design) or raw camera position/target/distance: `Viewer.frame(direction)` auto-derives both from the model's current bounding box, so a normalized direction + up vector is enough and survives edits that change the model's extents.

Phase 2 (roadmap "Split view", Phase 2) adds `layout` + per-pane camera states. `layout` defaults to `"1x1"` when absent (an older sidecar or a session that never entered split view); `panes` holds one `PaneViewState` per pane of that layout, row-major, and is only meaningful when `layout !== "1x1"`. `view` (the focused direction/up/ortho) stays the single-pane/focused-pane state, so an older build reading a new sidecar still restores sensibly, and vice versa — see [File Formats](./file-formats.md). Display mode and clip stay global; only camera state (direction/up/ortho) is per-pane.

`collapsedPanels` lists the sidebar sections currently collapsed to just their header, by panel id (`"parts-panel"`, `"meshing-panel"`, …). The only source of valid ids is `COLLAPSIBLE_PANELS` in `src/webview/collapsiblePanels.ts`, and `sanitizeCollapsedPanels` filters a hand-edited or newer-build sidecar against it on read, so an unknown id is dropped rather than reaching some other element. Absent or empty means every section is expanded, so an older sidecar restores exactly as before and an untouched one stays byte-stable. Purely a display preference, like `displayMode` — it never affects geometry, and there is deliberately no MCP surface for it. Like `layout`/`panes`, it is a top-level sibling of `view` in the file, added with **no** `VIEW_STATE_SIDECAR_VERSION` bump.

`sidebarWidth` (roadmap "Sidebar layout and keyboard usability") is the resizable sidebar's width in px, clamped through `clampSidebarWidth` in `src/webview/sidebarResizer.ts` (`176..420`) on read — a hand-edited or out-of-range value falls back to the clamp bounds, never the raw number. Absent, or exactly `220` (the pre-resizer fixed width), means "the default" and is **omitted on write** in both cases, so an unresized document's sidecar stays byte-stable. Same sibling-of-`view` shape, same no-version-bump rule, same no-MCP-surface scoping as `collapsedPanels`.

The ribbon command strip (roadmap "Ribbon command strip") adds three more display-only fields. `ribbonTab` is the active tab id (`"view" | "model" | "inspect" | "mesh" | "export"`, from `src/webview/ribbonTabs.ts`'s `RIBBON_TABS`); it is omitted at the default `"model"`, and an id this build does not know restores the default rather than invalidating the record. `ribbonCompact` (labels hidden, icons only) and `editsGridOpen` (the Edits panel's op button grid, which collapses behind a toggle because the strip covers it) are written only when `true`, so a document whose ribbon was never touched writes a `.view.json` byte-identical to the pre-ribbon shape. All three ride the same `viewChanged` post as everything else here, and a `viewState` restore applies them silently (no echo back). They have no MCP surface. `ribbonHidden` (the whole strip hidden by the menubar's **Ribbon** button) follows the same rules. `formsDocked` (the Edits panel's operation form docked at the viewport's top right, toggled from the Edits header) follows the same rules: written only when `true`, restored silently, no MCP surface.

`clip` carries an optional explicit `normal` (roadmap "Arbitrary and reusable construction planes", Phases 1+2) that wins over the `axis` preset when present. `axis` is written **regardless**, set to the custom normal's dominant axis — so an older build, which only knows the axis form, restores a sensible neighbouring clip rather than failing its axis check and silently switching clipping off entirely. `offsetFrac` is measured along whichever normal is active.

### `EditOp`

```typescript
type Vec3 = [number, number, number]

type EditOp =
  | { op: 'translate'; targets: string[]; vec: Vec3 }
  | { op: 'rotate'; targets: string[]; axisPoint: Vec3; axisDir: Vec3; angleDeg: number }
  | { op: 'scale'; targets: string[]; center: Vec3; factors: Vec3 }   // uniform = [s,s,s]
  | { op: 'mirror'; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string] }  // XOR: inline pair or planeId or two planar parallel faces
  | { op: 'boolean'; kind: 'union' | 'subtract' | 'intersect'; a: string[]; b: string[] }
  | { op: 'fillet'; edges: string[]; radius: number }
  | { op: 'chamfer'; edges: string[]; distance: number; distance2?: number; angleDeg?: number; face?: string }
  // The four sweep-family ops share an optional thin-wall annotation:
  //   thin?: number       total wall thickness (> 0); omit for a filled solid
  //   thinOuter?: number  how much of that wall sits OUTSIDE the profile
  //                       boundary, in [0, thin] (0 = all inward, the default)
  // Their profile comes in two mutually exclusive forms — exactly one:
  //   profile / profiles            a face-N (a sketch, or any face)
  //   profileEdges / profileEdgeSets  edge-N ids assembled into one wire,
  //                       which is how an OPEN sketch is consumed. An open
  //                       wire encloses no area: extrude/revolve without `thin` build a
  //                       SURFACE (sheet, no caps, no volume); sweep/loft and any
  //                       `thin` build REQUIRE `thin` and refuse `thinOuter`
  //                       (it has no inside or outside).
  // The single-profile three (not loft) also take an optional region pick:
  //   pick?: 'outer' | 'all' | number[]   which enclosed regions of a
  //                       multi-region profile to consume (0 = outer boundary,
  //                       1..N = inner loops in order; omit = face as modeled).
  //                       An explicit pick refuses `thin` (thin builds from the
  //                       outer boundary alone).
  | { op: 'extrude'; profile?: string; profileEdges?: string[]; dir: Vec3; length?: number; upToFace?: string; thin?: number; thinOuter?: number; pick?: 'outer' | 'all' | number[] }  // length XOR upToFace (planar-face plane)
  | { op: 'revolve'; profile?: string; profileEdges?: string[]; axisPoint: Vec3; axisDir: Vec3; angleDeg: number; thin?: number; thinOuter?: number; pick?: 'outer' | 'all' | number[] }
  | { op: 'sweep'; profile?: string; profileEdges?: string[]; path: string; thin?: number; thinOuter?: number; pick?: 'outer' | 'all' | number[] }
  | { op: 'loft'; profiles?: string[]; profileEdgeSets?: string[][]; thin?: number; thinOuter?: number; guides?: string[]; smoothing?: boolean }
  | { op: 'rib'; spineEdges: string[]; dir: Vec3; thin: number; thinOuter?: number; upTo: string; blendRadius?: number }  // thin required, symmetric; fused into the model, not appended
  | { op: 'wrap'; profile: string; target: 'cylinder' | 'cone'; axisPoint: Vec3; axisDir: Vec3; radius: number; halfAngleDeg?: number; thickness: number; variant: 'emboss' | 'engrave' | 'standalone'; targets?: string[] }
  | { op: 'explode'; factor: number }
  | { op: 'mate'; faceA: string; faceB: string }
  | { op: 'shell'; thickness: number; openingFaces: string[]; join?: 'arc'|'intersection'|'tangent' }        // >= 1 face id; negative = walls inward
  | { op: 'draft'; faces: string[]; angleDeg: number; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string }  // 0<angle<90; omit the plane = each face's own plane
  | { op: 'defeature'; faces: string[] }   // removes faces as recognized features; solid heals behind them
  | { op: 'unifySameDomain' }   // parameter-free, whole model: merges same-surface faces/edges
  | { op: 'deleteSolids'; targets: string[] }   // takes the solids out of the model; sketches and the rest stay
  | { op: 'addEdgeSlot'; edge: string; width: number }               // stadium slot face around an existing edge
  | { op: 'addSurfaceFilling'; edges: string[] }                      // smooth, generally non-planar face filling a closed edge loop
  | { op: 'filletProfile'; edges: [string, string]; radius?: number; chamfer?: number; chamfer2?: number }
                                                                  // round (radius) or bevel (chamfer, optional chamfer2) one corner of a sketch polyline; exactly one of radius/chamfer
  | { op: 'splitByPlane'; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string]; keep: 'both' | 'positive' | 'negative' }
  | { op: 'splitFace'; face: string; edgeIds?: string[]; points?: [Vec3, Vec3] }   // exactly one of edgeIds/points: splits one face into two regions along a splitting edge on it (boundary-condition regions); an edge that misses the face or stops short is skipped with a diagnostic
  | { op: 'addFaceArea'; face: string; shape: 'circle' | 'rectangle' | 'polygon'; center?: Vec3; radius?: number; width?: number; height?: number; direction?: Vec3; points?: Vec3[] }   // the outline inside a flat face becomes a face of its own (an area for a load or support); the new face is the op's `area` bucket
  | { op: 'section'; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string] }
  | { op: 'drill'; targets: string[]; profile?: string; profileEdges?: string[]; pick?: 'outer' | 'all' | number[]; dir: Vec3; length: number }  // region prism(s) cut from the targets; explicit length only
  | { op: 'addBox'; center: Vec3; size: Vec3 }
  | { op: 'addSphere'; center: Vec3; radius: number }
  | { op: 'addCylinder'; center: Vec3; axis: Vec3; radius: number; height: number }
  | { op: 'addCone'; center: Vec3; axis: Vec3; radius1: number; radius2: number; height: number }
  | { op: 'addTorus'; center: Vec3; axis: Vec3; majorRadius: number; minorRadius: number }
  | { op: 'addPrism'; center: Vec3; axis: Vec3; radius: number; sides: number; height: number; circumscribed?: boolean }
  | { op: 'addWedge'; center: Vec3; axis: Vec3; up: Vec3; dx: number; dy: number; dz: number; ltx: number }
  | { op: 'addHole'; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number }
  | { op: 'addCounterboreHole'; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number; cbRadius: number; cbDepth: number }
  | { op: 'addCountersinkHole'; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number; csRadius: number; csAngleDeg: number }
  | { op: 'addCircleProfile'; center: Vec3; normal: Vec3; radius: number; guide?: boolean }
  | { op: 'addRectangleProfile'; center: Vec3; normal: Vec3; up: Vec3; width: number; height: number; guide?: boolean }
  | { op: 'addPolygonProfile'; center: Vec3; normal: Vec3; up: Vec3; radius: number; sides: number; circumscribed?: boolean; guide?: boolean }
  | { op: 'addEllipseProfile'; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number; guide?: boolean }
  | { op: 'addRoundedRectangleProfile'; center: Vec3; normal: Vec3; up: Vec3; width: number; height: number; cornerRadius: number; guide?: boolean }
  | { op: 'addSlotProfile'; center: Vec3; normal: Vec3; up: Vec3; length: number; width: number; guide?: boolean }
  | { op: 'addTrapezoidProfile'; center: Vec3; normal: Vec3; up: Vec3; bottomWidth: number; topWidth: number; height: number; guide?: boolean }
  | { op: 'addPoint'; position: Vec3; guide?: boolean; coincident?: 'reuse' | 'independent' }
  | { op: 'addLine'; start: Vec3; end: Vec3; guide?: boolean; coincident?: 'reuse' | 'independent' }                        // any Vec3 slot of the curve ops may be a `point-N` — see pointRefs below
  | { op: 'addArc'; center: Vec3; normal: Vec3; radius: number; startAngleDeg: number; endAngleDeg: number; guide?: boolean }
  | { op: 'addPolyline'; points: Vec3[]; closed: boolean; guide?: boolean; coincident?: 'reuse' | 'independent' }            // >= 2 points (>= 3 when closed)
  | { op: 'addThreePointArc'; p1: Vec3; p2: Vec3; p3: Vec3; guide?: boolean; coincident?: 'reuse' | 'independent' }
  | { op: 'addSpline'; points: Vec3[]; guide?: boolean; coincident?: 'reuse' | 'independent' }                               // approximating, endpoint-exact fit
  | { op: 'addBezier'; controlPoints: Vec3[]; guide?: boolean; coincident?: 'reuse' | 'independent' }  // `coincident` on the five curves above: what a RAW first/last position landing on an existing point does — see getting-started
  | { op: 'addEllipseArc'; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number; startAngleDeg: number; endAngleDeg: number; guide?: boolean }
  | { op: 'addHelix'; center: Vec3; axis: Vec3; radius: number; pitch: number; turns: number; guide?: boolean }
  | { op: 'addParametricCurve'; x: string; y: string; z?: string; sMin: number; sMax: number; samples: number; as?: 'spline' | 'polyline'; closed?: boolean; close?: boolean; plane?: { origin: Vec3; normal: Vec3; up: Vec3 }; points?: Vec3[]; guide?: boolean }  // expressions in `s` + document variables; evaluated on read into cached `points`, drawn as addSpline/addPolyline; `close` adds the closing segment and the planar face it bounds (Edits ▸ f(s) Curve)
  | { op: 'addSurfaceFromLines'; edges: string[] }   // >= 3 edge ids, must close into a loop
  | { op: 'addVolumeFromSurfaces'; faces: string[] } // >= 4 face ids, must sew into a closed shell
  | { op: 'align'; targets: string[]; axis: 'x'|'y'|'z'; extent: 'min'|'center'|'max'; to: number }
  | { op: 'patternLinear'; targets: string[]; direction: Vec3; spacing: number; count: number }  // count INCLUDES the original
  | { op: 'patternCircular'; targets: string[]; axisPoint?: Vec3; axisDir?: Vec3; midaxisOf?: [string, string]; angleDeg: number; count: number }  // XOR: inline axis or two cylinder axes / parallel edges
```

An `EditOp` is one entry in the ordered, replayable edit op-list. Operands are the same stable entity ids as parts. `validateEditOp` (`src/editOps.ts`) is the single tolerance gate — malformed ops are dropped, never thrown. The list is persisted in the `<model>.edits.json` sidecar — see [File Formats](./file-formats.md).

**Construction geometry** (`guide?: boolean`, the "Cheap thin-wrapper ops" construction-geometry feature): any 2D profile/curve creation op may mark its entity reference-only. Guide entities render dimmed, stay pickable/measurable, and are refused as operands by the profile-resolution ops (`extrude`/`revolve`/`sweep`/`loft`/`drill`/`addSurfaceFromLines`/`addVolumeFromSurfaces`) — enforced host-side (a guide operand fails that op with a diagnostic) and mirrored in the webview. The `geometry` message's `guideIds` field carries the current guide entity ids.

**Midplane/midaxis references**: `mirror`/`splitByPlane`/`section` accept `midplaneFaces: [faceId, faceId]` (two planar, parallel faces — the op acts on the plane halfway between them) and `patternCircular` accepts `midaxisOf: [faceId|edgeId, faceId|edgeId]` (two cylindrical faces or two parallel straight edges). Exactly one of the reference or the inline vectors must be present; unresolvable/non-parallel references fail that op gracefully with a diagnostic. B-rep sources only — the mesh engine refuses the reference fields (it has no analytic faces; pass inline vectors instead).

**History state** (`suppressed?: true`, `label?: string`): any op may be *suppressed* — it stays in the list and the sidecar, replay skips it, and its `OpOutcome` reads `{applied: false, suppressed: true, note: "suppressed"}` (not a failure: no ⚠ row, no "did NOT apply" warning). `label` (trimmed, ≤ 80 chars) replaces the generated description in the history row and `get_state`; it never changes the op. `suppressed` is persisted only when `true`, so older sidecars are byte-identical. Both are refused inside the baked prefix. Suppressing is a topology change, so Parts, annotations and layers rebind exactly as for a removal.

Every op may additionally carry an optional **parametric annotation** `exprs?: Record<string, string>` mapping a numeric field path (`length`, `size[1]`, `points[2][0]`) to an expression over the document's named variables (`ParamVariable`, below). The addressed numeric fields always hold the last-good evaluated numbers — a cache — so every consumer that ignores `exprs` still sees a fully-resolved op; only `resolveEditOps` (`src/editVariables.ts`) reads it. `validateEditOp` sanitizes `exprs` (bad paths / non-numeric slots / syntax errors dropped per entry).

The eight curve-creation ops (`addLine`, `addArc`, `addPolyline`, `addThreePointArc`, `addSpline`, `addBezier`, `addEllipseArc`, `addHelix`) may additionally carry **point references** — `pointRefs?: Record<slot, { id: 'point-N'; at?: Vec3 }>`, slot keys like `start`, `p2`, `points[1]`, `controlPoints[0]`, `center`. A referenced slot's own `Vec3` holds the authored position as a cache; replay resolves `id` against the shape the op sees (everything before it). Authoring also accepts a bare id in the slot (`"start": "point-3"`) or `{id, at}`. Strict policy: a ref whose point is no longer within tolerance of `at` is re-anchored to the point now there (a warning) or, with none, the op is skipped with a diagnostic — never silently repointed. A bare ref (no `at` yet) is trusted by id and its resolved position is written back as `at` by the headless tools. Directions (`normal`/`up`/`axis`) are never point-addressable; mesh sources never carry these ops.

Every op may also carry **stored operand queries** — `targetQueries?: Record<field, SelectorQuery>` plus per-bucket `targetQueryKinds?: Record<field, string>` — naming id-bearing operand fields (`targets`, `a`/`b`, `edges`, `profile`, …; plane references excluded by design). The id arrays remain the last-good cache: resolution is **host-side and replay-only** (`src/opQueryResolve.ts`, fused into a sequential fold so op N resolves against `shape(ops[0..N-1])` with earlier queries already resolved) — a bucket query re-derives its producing op's recorded faces and re-matches them geometrically; a scene query filters/ranks the whole current model. Scalar slots (`profile`, `faceA`, …) need exactly one resolved id. Every freeze (forward reference, kind-tag mismatch, pattern producer, unresolved/empty resolution) keeps the cached ids and surfaces a named warning via `load_model`'s `warnings` / the viewer's status line; the sidecar keeps queries + caches untouched. Mesh sources never resolve queries — they replay on cached ids. Queries are refused inside `repeat` bodies (indices are baked).

```typescript
interface ParamVariable {
  name: string    // identifier ([A-Za-z_][A-Za-z0-9_]*, not a function/constant name)
  expr: string    // defining expression; may reference variables defined ABOVE it only
  value: number   // cached last-good evaluation (kept when re-evaluation fails)
  comment?: string   // note shown in the Parameters table; absent when empty
  favourite?: true   // pinned to the top of the table view only; absent when false
}
```

All op kinds are implemented: transforms, booleans, fillet/chamfer, feature modeling (extrude/revolve/sweep/loft), modify ops (shell/split-by-plane/section, B-rep only), assembly (explode/mate), primitive creation (box/sphere/cylinder/cone/ torus/prism/wedge), subtractive holes (plain/counterbore/countersink — cut into the target volumes on both pipelines), 2D profile sketches (circle/rectangle/ polygon/ellipse/rounded-rectangle/slot/trapezoid, B-rep only, for use as a later feature-modeling `profile`), curves (polyline/three-point arc/spline/bezier/ ellipse arc/helix, B-rep only), and bottom-up wireframe modeling (addPoint/addLine/addArc/addSurfaceFromLines/addVolumeFromSurfaces, B-rep only).

### `MeshOptions`

```typescript
interface MeshOptions {
  dimension: 1 | 2 | 3
  sizeMin: number
  sizeMax: number
  algorithm2D: number   // Mesh.Algorithm
  algorithm3D: number   // Mesh.Algorithm3D
  elementOrder: 1 | 2
  elementShape: 'simplex' | 'subdivided'  // triangles/tets vs quads/hexes
  optimize: boolean
  stlAngle: number       // classifySurfaces angle, degrees
  budgetElements?: number // advisory element budget — warns, never blocks; omitted when unset
  curvatureElements?: number // Gmsh Mesh.MeshSizeFromCurvature: elements per 2π on curved faces; omitted = off
  refinementRegions?: RefinementRegion[] // box/sphere/cylinder size regions (Gmsh engine, B-rep); omitted when none
  mdpaRanks?: number      // partitioned Kratos MDPA export: MPI ranks (2–64); omitted for one file
  mdpaPartitionMethod?: 'kahip' | 'sfc' // omitted = auto (KaHIP when linked)
}
```

The flat options bag for GMSH FE-mesh generation (see [GMSH Integration](./gmsh-integration.md)). `validateMeshOptions` (`src/meshOptions.ts`) is the single tolerance gate — an individually invalid field falls back to `DEFAULT_MESH_OPTIONS` for that field alone, so a hand-edited or partially-corrupt `<model>.mesh.json` sidecar degrades gracefully rather than blocking meshing. Sent host → webview in `meshingOptions` (hydration) and webview → host in `meshingChanged`/`meshingGenerate`/`meshingExport`. `meshingExport` also carries an optional `manifest: true` when the FE Mesh panel's **Handoff manifest** box is ticked — the host then writes `<output>.handoff.json` beside the saved mesh and posts a `status` summarizing the Part coverage.

`RefinementRegion` (`src/meshOptions.ts`) is `{kind:'sphere', center, radius, sizeIn, thickness, name?}`, `{kind:'box', min, max, sizeIn, thickness, name?}` or `{kind:'cylinder', center, axis, radius, sizeIn, name?}` (vectors are `[x,y,z]` in mm; a cylinder's `axis` is the half-length vector and it has no `thickness`). The field is additive and omitted when empty, so older sidecars are unchanged; see [Refinement regions](./gmsh-integration.md#refinement-regions).

### `ViewerDefaults` and `MassProperties`

```typescript
interface ViewerDefaults {
  background: string                              // CSS hex color
  meshSizePreset: 'coarse' | 'medium' | 'fine'
  showGridAndAxes: boolean
  upAxis: 'y' | 'z'
}

interface MassProperties {
  volume: number | null            // whole model or a solid-N only (never face-N/edge-N)
  area: number | null              // whole model, a solid-N (boundary area), or a face-N
  length: number | null            // a single edge-N only
  centerOfMass: [number, number, number] | null
  momentsOfInertia: { ixx: number; iyy: number; izz: number; ixy: number; ixz: number; iyz: number } | null  // about the centroid
}

interface QualitySummary {
  min: number
  mean: number
  histogram: number[]   // bucket i covers [i/N, (i+1)/N) of the quality range; see meshingResult below
  invalidElements?: number  // Jacobian-negative elements (order-2 only; absent otherwise) — see meshingResult below
}

type DisplayUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft'   // src/lengthUnits.ts — shared by the webview's display-unit selector AND unit-conversion-on-export

interface WorstElementsMsg {
  indices: string        // base64 Uint32Array — triangle indices into meshingResult.positions
  threshold: number       // the minSICN cutoff used to select "worst" elements
  shownCount: number       // elements actually included in `indices` (capped)
  belowThresholdCount: number  // total elements below `threshold` found (>= shownCount if capped)
}

type ExactMeasureKind = 'distance' | 'edgeLength' | 'radius'   // src/entityFacts.ts — no "angle" (BRepExtrema_DistShapeShape has no such analogue)

interface ExactMeasureResult {
  kind: ExactMeasureKind
  value: number
  fromPoint?: [number, number, number]   // kind: "distance" only — the actual nearest points OCCT found
  toPoint?: [number, number, number]
}

interface ComponentHealthReport {   // src/meshHeal.ts — one per connected component
  index: number
  triangleCount: number
  freeEdgeCount: number
  nonManifoldEdgeCount: number
  degenerateFaceCount: number
  rawArea: number
  rawVolume: number
  requiredTolerance: number | null   // the sewing-tolerance-ladder rung that closed it; null if it never closed
  healedArea: number | null          // null unless requiredTolerance is set
  healedVolume: number | null
  areaDeltaPct: number | null
  volumeDeltaPct: number | null
  inconsistentPairCount: number | null   // meshio++ oriented signal (null when unanalyzable)
  inconsistentEdges: Array<[number, number]>   // welded-vertex pairs, capped at 200
  inconsistentEdgePoints: Array<[number, number, number]>   // midpoints, same order
  inconsistentEdgesTruncated: boolean
  inconsistentDisagreement?: string   // only when meshio++'s two counts differ
  invertedCellCount: number | null
  quality: QualitySummary | null   // normalized min-angle summary; null when all-NaN
}

interface MeshHealthReport {
  componentCount: number
  components: ComponentHealthReport[]
  decimated?: {                      // only over an auto-coarsened mesh
    fromTriangles: number; toTriangles: number; ratio: number
    method: "mmgs"; hausd: number      // Hausdorff bound mmgs ran with, source units
    hausdFraction: number              // hausd / bounding-box diagonal
    volumeDeltaPct: number | null      // signed volume change vs the raw mesh
  }
}

interface MeshRegionFit {              // src/fitMapping.ts
  seedTriangle: number
  triangleCount: number
  capped: boolean
  regionArea: number
  regionDiagonal: number
  freeEdgeCount: number
  nonManifoldEdgeCount: number
  candidates: Array<{ kind: 'plane'|'cylinder'|'sphere'; primitive: Primitive; residual: number|null; residualFrac: number|null }>
  simplest: 'plane'|'cylinder'|'sphere'|null
  simplestRule: string
  warnings: string[]
}

interface MeshioOpSpec {              // src/meshioOps.ts — one panel Run = one entry (transform_mesh takes a list)
  op: 'clean' | 'decimate' | 'smooth' | 'subdivide' | 'refine' | 'agglomerate' | 'convertCells' | 'tetToPoly' | 'polyToTet' | 'optimizeVolume' | 'adapt' | 'discretizeLevelset'
         | 'untangle' | 'prepareMetric' | 'morph' | 'convexHull' | 'delaunay2d' | 'convertCoordinates'
         | 'estimateNormals' | 'reconstructSurface' | 'geodesicDistance' | 'parameterize' | 'laplacianEigenmodes'
         | 'flipNormals' | 'removeIslands' | 'offsetSurface' | 'thicken' | 'hollow' | 'clip' | 'autoAlign' | 'silhouette'
         | 'thickness' | 'colorize' | 'exaggerate'
         | 'filterPoints' | 'subsamplePoints' | 'denoiseSurface'
         | 'repair' | 'smoothField' | 'extractSkeleton' | 'deformFfd' | 'deformRbf'
  ratio?: number; iterations?: number; levels?: number; method?: string; mode?: string; targetGroupSize?: number
  // meshio++ 18.1 (all optional; `validateMeshioOpSpec` drops malformed values and refuses a prepareMetric without `arrays`,
  // a morph without `array` and a geodesicDistance with neither `sources` nor `sourceRegion`)
  arrays?: string[]; array?: string; output?: string; targetVertices?: number; hmin?: number; hmax?: number; gradation?: number
  fixBoundary?: boolean; steps?: number; stiffening?: number; allowInverted?: boolean; dimension?: 0 | 2 | 3
  system?: 'cylindrical' | 'spherical'; axis?: number[]; origin?: number[]; inverse?: boolean
  neighbours?: number; orientation?: 'consistent' | 'viewpoint' | 'none'; k?: number; cellSize?: number; maxDistance?: number
  sources?: number[]; sourceRegion?: string; padding?: number; maxDepth?: number; maxStretch?: number; numModes?: number
  // meshio++ 20 (`validateMeshioOpSpec` refuses an offsetSurface/thicken/hollow without `distance`, a clip without `origin` + `normal`, a colorize without `field`)
  distance?: number; side?: 'inward' | 'outward' | 'both'; smoothIterations?: number; normal?: number[]; keepBelow?: boolean; cap?: boolean
  region?: string; connectivity?: 'edge' | 'point'; minDiagonal?: number; minArea?: number; minCells?: number; relative?: boolean; dryRun?: boolean
  clearance?: number; roundAngle?: number; extrude?: boolean; angleTolerance?: number
  probe?: 'ray' | 'sphere' | 'cone'; coneAngle?: number; twoSided?: boolean; direction?: 'auto' | 'inward' | 'outward'
  field?: string; cmap?: string; scale?: number; clamp?: number
  // meshio++ 21 (validateMeshioOpSpec refuses a filterPoints with no enabled step and a subsamplePoints without `count`)
  statisticalK?: number; stdRatio?: number; radius?: number; minNeighbors?: number; voxelSize?: number; voxelMode?: 'nearest' | 'average'
  minDistance?: number; count?: number; seed?: number; start?: number; bounds?: number[]; maxCells?: number; recordIds?: boolean
  normalIterations?: number; vertexIterations?: number; sigmaSpatial?: number; sigmaNormal?: number; guardFoldover?: boolean
  // meshio++ surface repair / field smoothing / skeleton / deformation
  fixOrientation?: boolean; orientOutward?: boolean; fillHoles?: boolean; splitNonManifold?: boolean; maxHoleEdges?: number; weldTolerance?: number
  recordProvenance?: boolean; fillStyle?: 'fan' | 'flat' | 'curved'; length?: number; tolerance?: number
  contractionWeight?: number; attractionWeight?: number; volumeTolerance?: number; mergeTolerance?: number; recenter?: boolean
  gridDims?: number[]; degrees?: number[]; displacements?: number[]; controlPoints?: number[]; kernel?: string; polynomial?: boolean; regularization?: number
}
```

`ViewerDefaults` mirrors the `cadPreview.*` VS Code settings (`src/viewerDefaults.ts`) — cross-document defaults only; a per-document sidecar value or a runtime toggle (the toolbar Grid button) always wins once set. `MassProperties` is computed via OCCT `BRepGProp` for B-rep sources (`src/massProperties.ts`); mesh sources compute the equivalent client-side and never send it over this protocol at all (no host round trip) — see [Extension Host API](./extension-host-api.md) and [Webview API](./webview-api.md).

---

## Host → Webview Messages (`HostToWebview`)

```typescript
type HostToWebview =
  | { type: 'geometry'; meshes: EncodedMesh[]; edges: EncodedEdge[]; points: EncodedPoint[]; opOutcomes?: OpOutcome[]; guideIds?: string[]; opBuckets?: OpBucket[]; sketchEntities?: SketchOpEntities[]; midSurfaceFacts?: MidSurfaceOpFact[]; autoFit?: boolean }
  | { type: 'tree';     root: TreeNode; sourceUnit?: string; upgrade?: boolean }
  | { type: 'faceColours'; colours: Array<{ faceId: string; rgb: number }> }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'planes'; planes: ConstructionPlane[] }
  | { type: 'documentInfo'; name: string; path: string; format: string; dirty: boolean; unsavedEdits: number }
  | { type: 'kernelStatus'; state: KernelState }
  | { type: 'loadUrl';  url: string; format: CadFormat }
  | {
      type: 'loadMeshBytes'; sourceFormat: CadFormat; dataBase64: string
      meshioMetadata?: {
        regions: Array<{ name: string; kind: string; numEntries: number }>
        pointDataNames: string[]; cellDataNames: string[]; fieldDataNames: string[]
        arrays?: Array<{ name: string; location: string; components: number; min: number; max: number; nanCount: number }>
      }
      regionAssignment?: { regionNames: string[]; triangleRegionIndex: string }
    }
  | { type: 'parts';    parts: Part[] }
  | { type: 'namedPoses'; poses: NamedPose[] }
  | { type: 'joints';   joints: Joint[] }
  | { type: 'explodedViews'; views: ExplodedView[] }
  | { type: 'removalResult'; requestId: string; part: string; report: RemovalReport }
  | { type: 'disassemblyResult'; requestId: string; steps: ExplodedStep[]; report: PlanReport }
  | { type: 'assemblyError'; requestId: string; message: string }
  | { type: 'designRules'; rules: DesignRule[] }
  | { type: 'designRulesOutdated'; checking: boolean }
  | { type: 'designRulesResult'; results: RuleResult[]; skipped: string[] }
  | { type: 'designRulesError'; message: string }
  | { type: 'toleranceResult'; requestId: string; quantity: RuleQuantity; report: ToleranceReport }
  | { type: 'toleranceError'; requestId: string; message: string }
  | { type: 'layers';   layers: Layer[]; nextId: number }
  | { type: 'annotations'; annotations: Annotation[] }
  | { type: 'edits';    ops: EditOp[]; variables: ParamVariable[]; bakedThrough?: number; externalFrom?: number; followed?: number }
  | { type: 'status';   text: string }
  | { type: 'error';    message: string }
  | { type: 'editError'; message: string }
  | { type: 'exportMesh'; requestId: string; format: CadFormat; unit?: DisplayUnit }
  | { type: 'meshingOptions'; options: MeshOptions }
  | {
      type: 'sizeMapFileResult';
      requestId: string;
      ok: true;
      path: string;
      field: string;
      samples: number;
      totalPoints: number;
      sha256: string;
      sizeField: { point: [number, number, number]; size: number }[];
      warnings: string[];
    }
  | { type: 'sizeMapFileResult'; requestId: string; ok: false; cancelled?: boolean; message: string }
  | { type: 'recommendedSizeResult'; requestId: string; ok: true; path: string; value: number; rawValue: number; rule: string; source?: string; unit?: string; scaleFactor?: number }
  | { type: 'recommendedSizeResult'; requestId: string; ok: false; cancelled?: boolean; message: string }
  | { type: 'meshingPresets'; presets: MeshPresetSummary[] }
  | { type: 'scadParams'; params: ScadParameter[] }
  | { type: 'scadOverrides'; overrides: Record<string, ScadValue> }
  | { type: 'viewState'; view: ViewState | null }
  | { type: 'meshingResult'; requestId: string; positions: string; indices: string; edges: string; nodeCount: number; elementCount: number;
      elementGroups: MeshElementGroup[]; elapsedMs: number; quality?: QualitySummary; worstElements?: WorstElementsMsg }
  | { type: 'meshingError'; requestId: string; message: string }
  | { type: 'meshSweepResult'; requestId: string; runs: MeshSweepRun[]; cancelled: boolean; warnings: string[]; note: string; outputDir: string | null }
  | { type: 'meshSweepError'; requestId: string; message: string }
  | { type: 'meshingJobSettled'; requestId: string }
  | ({ type: 'viewerDefaults'; uiLocale?: string } & ViewerDefaults)
  | { type: 'frameProfiles'; profiles: FrameProfile[]; warnings?: string[] }
  | { type: 'screenshotRequest'; requestId: string }
  | { type: 'standardPartsSearchResult'; requestId: string; items: StandardPart[]; page: number; totalPages: number; total: number }
  | { type: 'standardPartsSearchError'; requestId: string; message: string }
  | { type: 'standardPartsThumbsResult'; searchId: string; thumbs: Array<{ id: string; dataUrl: string }> }
  | { type: 'standardPartsInsertResult'; requestId: string; path: string | null }
  | { type: 'standardPartsInsertError'; requestId: string; message: string }
  | { type: 'importSvgResult'; text: string }
  | { type: 'importSvgError'; message: string }
  | { type: 'importDxfResult'; text: string }
  | { type: 'importDxfError'; message: string }
  | { type: 'massPropertiesResult'; requestId: string; properties: MassProperties }
  | { type: 'massPropertiesError'; requestId: string; message: string }
  | { type: 'clashCheckResult'; requestId: string; result: InterferenceResult }
  | { type: 'clashCheckError'; requestId: string; message: string }
  | { type: 'clashCheckAllResult'; requestId: string; pairs: Array<InterferencePairResult & { partA: string; partB: string }>; warnings: string[]; totalPairs: number; checkedPairs: number; screenedPairs: number; partial: boolean }
  | { type: 'clashCheckAllError'; requestId: string; message: string }
  | { type: 'interfacesResult'; requestId: string; report: InterfaceReport; parts: string[] }
  | { type: 'interfacesError'; requestId: string; message: string }
  | { type: 'macros'; macros: MacroSummary[] }
  | { type: 'macroApplyOps'; ops: EditOp[] }
  | { type: 'entityFactsResult'; requestId: string; facts: EntityFacts }
  | { type: 'entityFactsError'; requestId: string; message: string }
  | { type: 'resolveSelectorResult'; requestId: string; entityIds: string[] }
  | { type: 'resolveSelectorError'; requestId: string; message: string }
  | { type: 'selectEntitiesReply'; requestId: string; entityIds: string[]; warnings?: string[]; error?: string }
  | { type: 'selectorSynthesizeResult'; requestId: string; results: SelectorSynthesizeResultEntry[] }
  | { type: 'selectorSynthesizeError'; requestId: string; message: string }
  | { type: 'measureExactResult'; requestId: string; result: ExactMeasureResult }
  | { type: 'measureExactError'; requestId: string; message: string }
  | { type: 'meshHealResult'; requestId: string; report: MeshHealthReport }
  | { type: 'meshHealError'; requestId: string; message: string }
  | { type: 'surfaceToolResult'; requestId: string; tool: 'projectToCad' | 'prismLayers'; rows: Array<[string, string]>; written: string; warnings: string[] }
  | { type: 'surfaceToolError'; requestId: string; tool: 'projectToCad' | 'prismLayers'; message: string; cancelled?: boolean }
  | { type: 'brepHealthResult'; requestId: string; report: BrepHealthReport }
  | { type: 'brepHealthError'; requestId: string; message: string }
  | { type: 'meshioOpsResult'; requestId: string; steps: Array<{ op: string; applied: boolean; detail: string }>; warnings: string[] }
  | { type: 'meshioOpsError'; requestId: string; message: string }
  | { type: 'remeshResult'; requestId: string; report?: object; written?: string; warnings: string[]; cancelled?: boolean }
  | { type: 'remeshError'; requestId: string; message: string }
  | { type: 'bomResult'; requestId: string; rows: BomRow[]; warnings: string[] }
  | { type: 'bomError'; requestId: string; message: string }
  | { type: 'holeTableResult'; requestId: string; rows: HoleTableRow[]; warnings: string[] }
  | { type: 'holeTableError'; requestId: string; message: string }
  | { type: 'fitRegionResult'; requestId: string; fit: MeshRegionFit }
  | { type: 'fitRegionError'; requestId: string; message: string }
  | { type: 'primitiveRecognizeResult'; requestId: string; report: PrimitiveReport }
  | { type: 'passagesResult'; requestId: string; report: PassageReport; sizeMax: number | null }
  | { type: 'smallFeaturesResult'; requestId: string; report: SmallFeatureReport }
  | { type: 'smallFeaturesError'; requestId: string; message: string }
  | { type: 'featureSizesResult'; requestId: string; entity: 'edge' | 'face' | 'solid'; histogram: SizeHistogram }
  | { type: 'featureSizesError'; requestId: string; message: string }
  | { type: 'hexReadinessResult'; requestId: string; report: HexReadiness }
  | { type: 'hexReadinessError'; requestId: string; message: string }
  | { type: 'printabilityResult'; requestId: string; report: PrintabilityReport; up: Axis; positions: string; values: string }
  | { type: 'printabilityError'; requestId: string; message: string }
  | { type: 'wallFitResult'; requestId: string; fit?: WallLayerFit; error?: string; positions?: string; values?: string }
  | { type: 'passagesError'; requestId: string; message: string }
  | { type: 'meshDeviationResult'; requestId: string; report: DeviationReport; positions: string; distances: string; max: number }
  | { type: 'meshDeviationError'; requestId: string; message: string }
  | { type: 'primitiveRecognizeError'; requestId: string; message: string }
  | { type: 'spacemouse'; motion: { tx: number; ty: number; tz: number; rx: number; ry: number; rz: number }; buttons?: number }
  | { type: 'zoomToSelection' }
  | { type: 'opPreviewResult'; requestId: string; meshes: EncodedMesh[]; edges: EncodedEdge[]; points: EncodedPoint[]; opOutcomes?: OpOutcome[]; opBuckets?: OpBucket[] }
  | { type: 'opPreviewError'; requestId: string; message: string }
  | { type: 'colorFieldResult'; requestId: string; values: string; min: number; max: number }
  | { type: 'colorFieldError'; requestId: string; message: string }
  | { type: 'linkedCamera'; camera: LinkedCameraState }
  | { type: 'camerasLinked'; enabled: boolean }
  | { type: 'renderViewRequest'; requestId: string; direction: [number, number, number]; up?: [number, number, number]; label: string; focus?: Array<{ entityType: EntityType; entityId: string }>; hide?: Array<{ entityType: EntityType; entityId: string }>; wireframe?: boolean; displayMode?: DisplayMode; heatmap?: 'draft' | 'thickness'; clip?: ClipPlaneState; frameBox?: { min: [number, number, number]; max: [number, number, number] } }
```

### `geometry`

Sent after B-rep tessellation. Contains every face as an encoded mesh, every unique edge as a polyline, and every vertex as a point. The webview calls `buildGroupFromEncoded(msg.meshes, msg.edges, msg.points)` (one `THREE.Mesh` per face, one `THREE.Line` per edge, one `THREE.Sprite` per point, parented under per-solid groups / a top-level `"points"` group) and then `viewer.setModel(group)`.

The optional `opOutcomes` array (roadmap "A failed edit op is indistinguishable from one that did nothing", closed) carries one entry per replayed op — `{index, kind, applied, diagnostic?, hint?}` in list order. An op that gracefully skipped during the host's B-rep replay (unresolved operands after id drift, a builder throw, `IsDone() === false`) reports `applied: false` with a human-readable `diagnostic` and an actionable `hint`, which the webview renders as a ⚠ marker on that op's row in the Edits history instead of silently showing an unchanged model. After a same-format save-in-place (Tier 0 Phase 1), indices address the FULL history: baked rows pad as applied (they are in the file) and tail outcomes rebase onto their rows. Absent for mesh sources — their replay is client-side (`rebuildMeshModel()` → `applyEditsMesh(root, ops, outcomes)`), which reports outcomes directly without a protocol round trip.

The optional `autoFit` flag (roadmap "Render on demand, not every frame") controls whether `Viewer.setModel()` may skip its auto-reframe: `false` forces a full reframe (a genuine file load / file swap), absent or `true` is containment-eligible (an edit-driven rebuild — `Viewer` skips framing when the new bounds already fit inside the last padded fit sphere so the camera stops twitching on every small edit).

The optional `guideIds` array (the "Cheap thin-wrapper ops" construction-geometry feature) lists the `face-N`/`edge-N`/`point-N` ids whose creating op carried `guide: true` — construction geometry. The webview dims them (a 0.35 opacity multiplicand) and refuses them as operands for the six profile-resolution ops; absent/empty when no guide ops exist.

The optional `midSurfaceFacts` array carries per-op mid-surface thickness groups for a document with a `midSurface` op — `{op, groups: [{thicknessMm, faces}], faceThickness}` with face ids valid at that op's step; it lets the host auto-create one `thicknessMm` Part per distinct wall thickness into an empty parts sidecar when the op is the last replayed tail op (the host creates them after any Parts rebind, so they are never dropped by the old→new id matcher).

The optional `opBuckets` array (roadmap "Selector synthesis" Phase 1) carries one bucket per topology-changing op that produced faces — `{op, kind, roles}` where `roles` maps role names to `face-N` id arrays. `extrude` gets the canonical three-way split (`startCap` via `MakePrism`'s `Copy=false` identity reuse, `endCap` farthest along the extrusion direction, `side` the rest); every other kind names its whole produced set from `PRODUCED_ROLE` (`band`/`inner`/`wall`/`cutFace`/`sectionFace`/`copies`/`body`), or the generic `produced` when the table has no entry. **Recorded ids are valid against the model state at their own op's step** — later ops may renumber them; the Edits-history chip tooltip says so. A gracefully-skipped op produces no bucket. See `src/opBuckets.ts`.

```json
{
  "type": "geometry",
  "meshes": [
    { "positions": "AAAA...", "indices": "AAAA...", "groupId": "solid-0", "faceId": "face-0" },
    { "positions": "BBBB...", "indices": "BBBB...", "groupId": "solid-0", "faceId": "face-1" }
  ],
  "edges": [
    { "positions": "CCCC...", "edgeId": "edge-0", "smooth": false, "detail": false }
  ],
  "points": [
    { "position": "DDDD...", "pointId": "point-0" }
  ],
  "guideIds": ["edge-110"],
  "opBuckets": [
    { "op": 0, "kind": "addBox", "roles": { "body": ["face-36", "face-37", "face-38", "face-39", "face-40", "face-41"] } },
    { "op": 1, "kind": "extrude", "roles": { "startCap": ["face-42"], "endCap": ["face-44"], "side": ["face-43"] } }
  ],
  "opOutcomes": [
    { "index": 0, "kind": "addBox", "applied": true },
    { "index": 1, "kind": "fillet", "applied": false,
      "diagnostic": "the fillet build threw — the radius 1000000 is likely too large for the geometry",
      "hint": "try a smaller value, or fewer edges at once" }
  ]
}
```

### `faceColours`

Roadmap 2.4. Sent after `geometry` for a STEP document, carrying the per-face colours the file itself holds (`rgb` is `0xRRGGBB`, `faceId` a real `face-N`). Display-only: the viewer keeps them in a layer **below** Part colours (a Part colour on the face or its solid wins) and never persists them. The host sends it only for an unedited document; once any op is replayed it sends an empty `colours` list, which clears them, because a topology-changing op renumbers faces. It is also sent empty when `cadPreview.showStepColors` is `false`. A reply for a superseded load is dropped host-side.

```json
{ "type": "faceColours", "colours": [{ "faceId": "face-0", "rgb": 12626425 }] }
```

### `tree`

Sent alongside (or shortly after) `geometry` for B-rep files. Also sent for Three.js mesh files after the model is loaded and the Object3D hierarchy is walked.

`sourceUnit` is the source file's declared length unit (e.g. `"INCH"`, `"MILLIMETRE"`), detected by a plain-text scan: `src/stepUnits.ts`'s `detectStepLengthUnit` for a STEP file's `DATA` section, `src/igesUnits.ts`'s `detectIgesLengthUnit` for an IGES file's fixed-width Global-section unit flag (both return the same canonical name vocabulary) — `undefined` for BREP (no unit metadata in the format at all) or a STEP/IGES file with no unit declaration, or one whose value isn't among the five units this UI offers. It is purely informational: OCCT's STEP/IGES readers already auto-convert every shape to one internal cascade unit (millimetres) regardless of this value, so geometry numbers are always already consistent. The webview uses it only to seed the view-controls "Units" display-unit selector (`src/webview/units.ts`) — switching that selector never changes any stored value, only how Mass Properties/Measurement numbers are formatted.

**A STEP load sends `tree` twice** (roadmap "Post geometry before the XCAF assembly tree"). The kernel defers the second, full-file XCAF assembly read so geometry is not held up by it: `geometry` goes out with a **flat** per-solid `tree`, then — once `resolveAssemblyTreeForDocument` finishes in the kernel child — a second `tree` with `"upgrade": true` replaces it with the nested assembly hierarchy. No second message is sent when the file has no usable assembly structure, when an edit has since changed the solid list so it no longer correlates, or when the work was cancelled; the flat tree then simply stays. An `upgrade` tree is the *same load*, so the webview keeps the tree selection and filter and does not reset the display unit the user may have changed meanwhile; a `tree` without `upgrade` is a fresh document and resets all three. IGES, BREP and `.csg` sources never send the second message.

```json
{
  "type": "tree",
  "sourceUnit": "INCH",
  "root": {
    "id": "root",
    "label": "STEP Assembly",
    "children": [
      { "id": "solid-0", "label": "Solid 1", "faceCount": 12 },
      { "id": "solid-1", "label": "Solid 2", "faceCount": 8 }
    ]
  }
}
```

### `loadUrl`

Sent for mesh-format files (STL/OBJ/PLY/glTF/3MF/Collada/AMF/USD/VRML/FBX). The `url` is a `vscode-webview://` URI produced by `webview.asWebviewUri(uri)`. The webview calls `loadMeshFromUrl(url, format)`.

```json
{
  "type": "loadUrl",
  "url": "vscode-webview://.../.../examples/STL/cube.stl",
  "format": "stl"
}
```

### `loadMeshBytes`

Sent for meshio++-only source files (VTK/VTU/MED/CGNS/Exodus/XDMF/MDPA/Gmsh Mesh/Abaqus/I-DEAS Universal/SU2/INRIA Medit — see [File Formats](./file-formats.md#meshio-bridge-formats-vtk-med-cgns-exodus-xdmf-kratos-mdpa-and-more)). Unlike `loadUrl`, the webview has no native loader for these formats at all, so the host converts the file host-side first (`src/meshioService.ts`'s `convertToStlBoundary()`, via meshio++'s `convertSurface`) and sends the resulting **STL bytes** directly over postMessage as base64 — the same transport pattern `geometry` already uses for large buffers, deliberately not a `data:` URL (sidesteps any webview CSP/size-limit uncertainty around those). `sourceFormat` is the document's *actual* source format (e.g. `"vtk"`), used only for the Components tree root's label — the bytes themselves are always `"stl"` and are fed through the exact same `loadMeshFromUrl(url, "stl")` call `loadUrl` uses, via a `blob:` object URL (`URL.createObjectURL`) instead of a `vscode-webview://` fetch. From this point on, a meshio-imported document is indistinguishable from a native `.stl` open to every other feature.

An optional `meshioMetadata` carries **read-only visibility** into named regions (gmsh physical groups, Abaqus NSET/ELSET/SURFACE, Exodus blocks/sets, MED families, Kratos SubModelParts) and point/cell/field data array names the source file declares — from `meshioService.ts`'s `readMeshioMetadata()` (a cheap `readMetadata()` call, best-effort and never throwing). Omitted entirely (not an empty object) when the file declares nothing. Point/cell/field *data arrays* are always informational only — none of their values are converted into anything. Region *names*, though, may now be more than informational: see `regionAssignment` below.

An optional `regionAssignment` (`regionNames: string[]` + a base64 `Int32Array` `triangleRegionIndex`, one entry per triangle in `dataBase64`) is present whenever `src/meshioService.ts`'s `convertToStlBoundaryWithRegions()` could correlate the source's `kind: "cell"` regions to the STL boundary triangles above (currently: pure-triangle boundaries only, e.g. a tetrahedral volume mesh — see AGENTS.md's "meshio++ integration" section for the full gate and mechanism). Sent on **every** open where correlation succeeds, not only the one that first creates Parts from it: the webview's `splitMeshesIntoFacets` needs it every time to reproduce the identical region-aware facet split those `node-0/face-K` ids were computed against (`triangleRegionIndex[t]` is an index into `regionNames`, or `-1` for a triangle not covered by any region), or a reopen's Parts would stop resolving to real facets. `provider.ts`'s `handleMeshio()` also owns the whole `parts` round trip for this route (see the `parts` message below) — when the parts sidecar is still empty on a fresh import, it auto-creates one Part per correlated region (`src/meshioRegionParts.ts`'s `buildPartsFromMeshioRegions`) and persists it immediately, before ever posting anything to the webview.

```json
{
  "type": "loadMeshBytes",
  "sourceFormat": "vtk",
  "dataBase64": "c29saWQgeA0K...",
  "meshioMetadata": {
    "regions": [{ "name": "MaterialA", "kind": "cell", "numEntries": 1 }],
    "pointDataNames": ["Temperature"],
    "cellDataNames": [],
    "fieldDataNames": []
  },
  "regionAssignment": {
    "regionNames": ["MaterialA", "MaterialB"],
    "triangleRegionIndex": "AAAAAA=="
  }
}
```

An optional `meshConstraints` is present only for an `.mdpa` whose text has a `Begin Constraints` block (`src/mdpaConstraints.ts`; meshio++ cannot read such a block, so the host strips it from the bytes meshio++ sees and reads it back from the original): `{points, indices, constraintCount, slaveCount, variables, truncated, summary}` — `points` a base64 `Float32Array` xyz of the nodes the links touch (file coordinates, only those nodes), `indices` a base64 `Uint32Array` of slave→master pairs into it (one per distinct pair, capped at 200 000 with the rest counted in `truncated`), `summary` one status line (`15 constraints on 5 slave nodes (DISPLACEMENT_X, …)` plus skipped rows and display caveats). It rides THIS message rather than a following one because `setModel` clears overlays. The webview draws it with `buildFileConstraintLinks()` following the model's up-axis transform. When the file has hanging-node interfaces, the host also removes the coarse/fine interface facets from `dataBase64` (and the same triangles from `regionAssignment`). Mesh data: never persisted or rebound.

### `parts`

Sent after geometry, once the host has read the parts sidecar (`<model>.parts.json`). Carries the saved part definitions (empty array when no sidecar exists). The webview loads them into `PartsModel`, recolours the model, and renders the Parts panel.

Also sent **unprompted, mid-session** (not just during the `ready` handshake) whenever a purely-appended, topology-changing edit triggers a successful entity-id rebind (`provider.ts`'s `rebindPartsOnAppend()` — see AGENTS.md's "Entity-id drift" section) — the webview's handling is identical either way, since `PartsModel.load()` is a silent full replace with no `onChange` echo.

For a meshio route specifically, `handleMeshio()` sends this message itself (right after `loadMeshBytes`, same synchronous function, so ordering relative to it is guaranteed) instead of the generic sidecar-read path every other route uses — because it may first need to auto-create Parts from `regionAssignment`'s correlation (see `loadMeshBytes` above) before there's anything to send.

```json
{
  "type": "parts",
  "parts": [
    { "name": "Inlet", "color": "#e6194b", "volumes": ["solid-0"], "surfaces": ["face-3"], "lines": [], "points": [] }
  ]
}
```

### `namedPoses` / `joints`

Host → webview hydration for the Parts panel's two display-only motion previews, posted with the parts hydration (`sendParts`) and whenever `<model>.parts.json` changes externally (including the parts-sidecar watcher's pose-only / joint-only change branches). `namedPoses` carries the sidecar's additive `poses` list (`NamedPose[]`); `joints` carries its additive `joints` list (`Joint[]`: `{name, type, part, partId?, axisPoint, axisDir, min, max, axisFace?}`). The webview rebuilds each picker from the array; selecting a pose or scrubbing a joint applies an ordinary rotate/translate affine to the named Part's top-level solid groups for inspection only — no op is committed and no sidecar is written. Both pickers share one pristine-base snapshot and are mutually exclusive: choosing Assembled in either restores the original view. A joint resolves its Part by stable `Part.id` first (renames survive; a deleted mapped id reports an error and shows no moved part), and the range input adopts the joint's `[min, max]` limits (degrees for revolute, model units for slider). A model rebuild or a `parts` message clears the active preview; the host also clears the stored lists on a missing/empty sidecar.

```json
{ "type": "namedPoses", "poses": [ { "name": "Lifted", "pose": { "Body": { "translate": [120, 0, 0] } } } ] }
{ "type": "joints", "joints": [ { "name": "Hinge", "type": "revolute", "part": "Lid", "partId": "p-2", "axisPoint": [0, 0, 0], "axisDir": [0, 0, 1], "min": 0, "max": 90 } ] }
```

### `designRules` / `designRulesResult` / `toleranceResult`

The Design Rules panel. `designRules` is the full list, posted on hydration, after an edit moved the ids a rule names, after the panel changed it, and when `<model>.parts.json` changes externally. `designRulesResult` holds one `RuleResult` per rule in the same order, and in `skipped` the edits that did not apply. The host checks by itself after an edit while the last check took at most `QUICK_CHECK_MS` (1.5 s). It posts `designRulesOutdated` first, with `checking: false` on a slower model, which waits for `designRulesCheck`. A result for an older model or list is never posted.

`toleranceRequest` carries the measurement as a rule; `limited` is false when it has no limits and its `max` only fills the field. The answer is `toleranceResult` or `toleranceError` with the same `requestId`, and the panel ignores any other.

### `explodedViews` / `removalResult` / `disassemblyResult`

The Assembly Steps panel. `explodedViews` is the full list, posted when `designRules` is, and also taken over by the drawing-sheet form. `removalRequest` names a Part or a solid and is answered by `removalResult`; `disassemblyRequest` is answered by `disassemblyResult`. Both carry their steps in the stored form of an exploded view, so the panel can play and save them as they are. A failure is `assemblyError` with the same `requestId`. `explodedViewsChanged` saves the whole list. Playing the steps happens in the webview alone: the edges and points of the `geometry` message name their `solid`, so they move with it.

### `annotations`

Sent after geometry, once the host has read the annotations sidecar (`<model>.annotations.json`) — same timing/role as `parts` (roadmap "Persisted, topology-anchored annotations", closed). Carries the saved pinned measurements (empty array when no sidecar exists). The webview loads them into `AnnotationsModel` (silent `load()`, no `onChange` echo) and renders the "Saved" list in the Measure ▾ panel.

Also sent **unprompted, mid-session** whenever a topology-changing edit triggers a successful entity-id rebind of an existing annotation — the same `rebindPartsOnChange()` that resends `parts` for this reason now resends `annotations` too, reusing the identical shape-diff pass (`src/entityFacts.ts`'s `rebindPartsAcrossOps`).

```json
{
  "type": "annotations",
  "annotations": [
    {
      "id": "ann-1234567890-1",
      "tool": "distance",
      "text": "12.5 mm",
      "anchorPoint": [5, 0, 0],
      "linePoints": [[0, 0, 0], [10, 0, 0]],
      "volumes": [], "surfaces": ["face-1", "face-4"], "lines": [], "points": []
    }
  ]
}
```

### `edits`

Sent after geometry, once the host has read the edits sidecar (`<model>.edits.json`). Carries the saved, ordered edit op-list plus the named parametric variables (both empty arrays when no sidecar exists), plus the `bakedThrough` watermark (leading ops already saved into the source file itself — rows at or below it render locked and refuse undo/remove/jump). The webview hydrates `EditsModel` + `VariablesModel` and renders the Edits panel. For B-rep the geometry already arrives with these ops applied (the host folds them in before tessellating); for mesh formats the webview replays them locally.

An op may carry an optional `exprs` annotation (field path → expression string, e.g. `{ "length": "L*2" }`); its numeric fields always hold the last-good evaluated numbers, so consumers that ignore `exprs` still see a fully-resolved op. See [File Formats](./file-formats.md#edits-sidecar-modeleditsjson).

```json
{
  "type": "edits",
  "ops": [
    { "op": "translate", "targets": ["solid-0"], "vec": [10, 0, 0], "exprs": { "vec[0]": "L/2" } }
  ],
  "variables": [
    { "name": "L", "expr": "20", "value": 20 }
  ]
}
```

`configurations` and `activeConfiguration` (both optional) carry the design table, see [`editsChanged`](#editschanged). `bakedThrough` (optional) is the save-point watermark. `externalFrom` (optional) is sent only when the host's edits watcher reconciled a **pure append** made by another writer — an agent, a script: the index of the first appended op. The history marks rows from that index as external (a transient badge, webview memory only) until the next local edit; any other external change (a removal, a reorder, an edited prefix) is adopted without it. `followed` (optional) marks a post in which only numbers of sketch ops changed, because the sketch followed a variable or a model edge: the redo buffer stays, and so does a variable that is being typed. It counts the `editsChanged` messages that the host has seen from this webview; when another one is on its way the post is ignored, and the host solves again from that one.

### `editError`

Shown in the status overlay when applying an op fails (e.g. an OCCT operation throws). Distinct from `error` only by intent; both render the same way.

```json
{ "type": "editError", "message": "Boolean failed: …" }
```

### `status`

Progress text shown in the status overlay (`#status-text`). Sent at key points during B-rep loading:

- `"Loading kernel…"` — before WASM initialization
- `"Tessellating…"` — after kernel is ready, before tessellation completes

```json
{ "type": "status", "text": "Tessellating…" }
```

### `error`

Shown in the error overlay (`#error-overlay`). Sent if tessellation throws or if the file cannot be read.

```json
{ "type": "error", "message": "Failed to parse STEP file: …" }
```

### `exportMesh`

Sent when the user picks a mesh-format export target (STL/OBJ/PLY/glTF/3MF) in the host's quick-pick. Only mesh targets round-trip through the webview — B-rep targets (STEP/IGES/BREP) are written entirely in the host via OCCT, with no webview involvement. The webview serializes the currently displayed `THREE.Object3D` with the matching exporter from `three/examples/jsm/exporters/` and replies with `exportResult`/`exportError`. `unit` (optional, `DisplayUnit = 'mm'|'cm'|'m'|'in'|'ft'` from `src/lengthUnits.ts`, `undefined`/`'mm'` = no-op) is the export-unit quick-pick's answer — a REAL geometric scale (`meshExporters.ts`'s `exportModel` clones the model root, scales it, and force-updates its world matrix before serializing), distinct from the display-unit selector (`src/webview/units.ts`), which only ever rescales what a number looks like and never reaches this message at all.

```json
{ "type": "exportMesh", "requestId": "1234-0.56", "format": "stl", "unit": "in" }
```

### `meshingOptions`

Sent once, right after `parts`, once the host has read the mesh-options sidecar (`<model>.mesh.json`). Carries the saved `MeshOptions` (`DEFAULT_MESH_OPTIONS` when no sidecar exists). The webview calls `MeshingModel.load()` (hydration only — does not echo back as a `meshingChanged` write) and renders the FE Mesh panel form.

```json
{
  "type": "meshingOptions",
  "options": { "dimension": 3, "sizeMin": 0, "sizeMax": 1e22, "algorithm2D": 6, "algorithm3D": 1, "elementOrder": 1, "elementShape": "simplex", "optimize": true, "stlAngle": 40 }
}
```

### `recommendedSizeRequest` / `recommendedSizeResult`

Sent by the FE Mesh panel's **Recommended ▸ Manifest…** button. The webview posts `{ type: "recommendedSizeRequest", requestId }`; the host opens a JSON file, parses `recommendedElementSize` + `recommendedSizeRule` (or nested `recommendedSize {value, rule, source}`) through `src/physicsSizeLadder.ts` and answers `recommendedSizeResult`. On `ok: true`, `value` is already converted to native millimetres using the manifest's `unit.scaleFactor` when present, while `rawValue`, `rule`, `source?`, `unit?`, `scaleFactor?` and `path` are display facts; the panel's **Use size** then sets Size max only (never generates). A stale `requestId` is ignored; `ok: false, cancelled: true` is a dismissed dialog (no error), other failures show inline. The read-only MCP `recommended_mesh_size` tool returns the same conversion without writing anything.

### `sizeMapFileRequest` / `sizeMapFileResult`

Sent by the FE Mesh panel's **Size map file ▸ Choose size map…** button (roadmap "Size field from a previous solution"). The request carries the current `sizeMin`/`sizeMax`; the host opens a size-map mesh file (a meshio++-readable mesh carrying one scalar `point_data` array), resolves it through the shared `resolveSizeFieldFile` path (`src/sizeFieldFile.ts`, same logic as MCP `sizeFieldFile`), clamps sizes to those bounds and replies `sizeMapFileResult`. On `ok: true`, `sizeField` is the resolved sample list ready for `MeshOptions.sizeField` — the webview stores it via `meshingChanged` (so `.mesh.json` persists the samples and the handoff manifest's `{samples, hash}` describes them), while `path`/`field`/`sha256`/`warnings` are display-only provenance. A stale `requestId` is ignored; `ok: false, cancelled: true` is a dismissed dialog (no status error), any other failure posts a message shown under the row.

### `viewState`

Sent once during the `ready` handshake, right after `meshingOptions`, once the host has read the view-state sidecar (`<model>.view.json`) — `view` is `null` when no sidecar exists yet for this document (a genuinely new document, or one never manually reoriented). Also re-sent by the external-change watcher on `.view.json` when another process (an MCP agent, a second tab on the same file) writes it. The webview applies it once BOTH this message and the model geometry (`geometry`/mesh load) have arrived — no deterministic order between the two, same non-deterministic-arrival-order discipline as `viewerDefaults`/`meshingOptions` vs. `geometry` — via `main.ts`'s `applyInitialViewIfNeeded()`, which mirrors `syncMeshSizeSeed()`'s "whichever lands last performs the actual application" idiom. `view: null` applies the default hardcoded isometric (`Viewer.resetView()`) instead. Applied only ONCE per document session: every subsequent model reload (an edit re-tessellating a B-rep source, a mesh edit rebuilding the displayed model) preserves the CURRENT camera direction (`Viewer.fitView()`) rather than re-snapping to the persisted state — camera position used to unconditionally reset on every one of those too, a bigger, more-repeated friction than "resets on reopen" alone.

```json
{ "type": "viewState", "view": { "viewDirection": [1, 0.8, 1], "cameraUp": [0, 1, 0], "orthographic": false, "displayMode": "shaded", "clip": null, "layout": "1x2", "panes": [{ "viewDirection": [1, 0, 0], "cameraUp": [0, 1, 0], "orthographic": false }, { "viewDirection": [0, 1, 0], "cameraUp": [0, 0, 1], "orthographic": true }] } }
```

In Phase 2 (roadmap "Split view", Phase 2) `view` carries optional `layout` + per-pane `panes` alongside the existing focused/single-pane fields — the message shape is unchanged, only the payload is wider. `layout` defaults to `"1x1"` when absent (an older sidecar or a session that never entered split view); `panes` is row-major, one `PaneViewState` per pane. `view` (the focused direction/up/ortho) stays the single-pane/focused-pane state, so an older build reading a new sidecar still restores sensibly, and vice versa — tolerant-parse. The headless harness (`renderService.ts`, which posts no layout message) and `capture.mjs`'s `populate()` (which posts `{view: null}`) keep getting single-pane.

`view` also carries optional `bookmarks` (roadmap "Saved view bookmarks") — the document's named viewpoint collection, a top-level `bookmarks` sibling of `view` in `<model>.view.json`, omitted when empty. The webview is the single writer of the list (save/rename/replace/delete in the View ▾ menu mutate it in place); every `viewChanged` post carries the current list, and hydration/external reconciliation only re-render the menu rows, never apply one as a camera. Restoring a bookmark reframes the focused pane from the current bbox (split layout untouched) and then posts one deliberate `viewChanged`, so the bookmark view becomes the persisted latest view — the synchronous `controls.update()` echo mid-restore is suppressed by an `applyingBookmark` flag, the `applyingLinkedCamera` precedent.

```json
{ "type": "viewState", "view": { "viewDirection": [1, 0.8, 1], "cameraUp": [0, 1, 0], "orthographic": false, "displayMode": "shaded", "clip": null, "bookmarks": [{ "name": "Top inspection", "viewDirection": [0, -1, 0], "cameraUp": [0, 0, -1], "orthographic": true, "displayMode": "xray", "clip": null }] } }
```

### `meshingResult`

Every response echoes the webview's `requestId`; the webview ignores replies that do not match its current FE-mesh operation. `meshingJobSettled` is sent when the host operation finishes, including exports that do not return mesh geometry.

Sent in reply to `meshingGenerate` (and internally by `meshingExport` when the target is `"msh"`) on a successful GMSH run. `positions`/`indices`/`edges` are the base64 `Float32Array`/`Uint32Array` boundary triangulation + true element-edge line buffer, encoded exactly like `EncodedMesh`'s buffers — for a 3D mesh `indices` is the tetrahedra's boundary faces derived host-side, not the tetrahedra themselves. `nodeCount`/`elementCount` are the full node/element counts (not just the displayed boundary triangle count), and `elapsedMs` is the wall-clock duration of the generate call. `elementGroups` partitions `indices` into contiguous per-part runs (`{name, color, indexStart, indexCount}`, with a trailing `name`/`color` = `null` run for triangles not claimed by any part) so the overlay can be built multi-material with per-part colours. The webview calls `viewer.setMeshOverlay(buildFEMesh(msg.positions, msg.indices, msg.edges, msg.elementGroups))` and renders the stats (counts + time) in the panel's status line. `quality` (optional — omitted if it couldn't be computed, e.g. a 1D mesh) is a `{min, mean, histogram}` summary over the mesh's top-dimension elements' `minSICN` quality (via Gmsh's own `getElementQualities` — see `src/gmshService.ts`'s `computeQualityAndWorstElements` for the verified call shape), rendered as a small min/mean line + bar histogram below the FE Mesh panel's status line. For order-2 meshes it also carries `invalidElements` (elements with a negative Jacobian determinant at any tet10 node, via `getJacobians` — an independent analytic certifier that coincides exactly with `minSICN <= 0` on every measured fixture; rendered as an "N invalid" line, and already covered by the worst-elements overlay through the shared 0.2 threshold).

`octree` (optional — only present when the octree engine ran) carries `{maxLevel, snap, transition, numLeaves, numHanging, finestLevel, numSnapped, numRefused, elementMix: {hexahedra, pyramids, tetrahedra}, constraints?}`; the panel's status line renders it, and says Parts are not preserved. `transition` is `"templates"` or `"hanging"`; for `"hanging"` (all hexahedra, `snap` is always `false`) `constraints` is `{hangingNodes, constraints, chained, variables}` — the hanging nodes recovered from the leaf grid, the constraint rows an MDPA export writes (`hangingNodes × variables.length`), how many were tied through another hanging node, and the tied Kratos variables. The `meshingOptions` payload gains the additive fields `octreeTransition` (`"templates"` | `"hanging"`) and `mpcVariables` (a list of identifiers, default `DISPLACEMENT_X/Y/Z`).

`constraintLinks` (optional — only present for the `"hanging"` transition) is a base64 `Uint32Array` of slave→master index PAIRS into the same `positions` buffer, one per (hanging node, master); capped at 200 000 segments, while `octree.constraints` always carries the true counts. The webview draws it with `geometryBuilder.buildConstraintLinks()` as a hidden-until-toggled amber line overlay. The coarse/fine interface faces of such a mesh are already absent from `indices` and `edges`.

`tetIndices`/`tetQualities` (optional — only for a linear 3-D tetmesh within the 2M-tet cap) are base64 `Uint32Array` (4 node indices per tet into `positions`) and aligned base64 `Float32Array` per-tet minSICN qualities. They drive the FE Mesh panel's **Crinkle cut** toggle: the webview draws the whole cells the clip plane crosses (`src/crinkleCut.ts`), coloured by quality, recomputed on every clip-plane change.

`octreeMesh` (optional — only present when the `octreemesh` engine ran) carries `{output, maxSize, minSize, numLeaves, numTetrahedra, numHexahedra, numInverted, minDihedral, maxDihedral, minScaledJacobian, hausdorffToSkin, numFeatureChains, numFeatureChainsMissed, numWarpRefused, warnings}`; the panel's status line renders it. The `meshingOptions` payload gains the additive fields `octreeMeshOutput` (`"tet"` | `"hex"`), `octreeMeshMaxSize` (mm, `0` = automatic) and `octreeMeshLevels` (1–4), and `engine` may now be `"octreemesh"`.

`meshcad` (optional — only present when the `meshcad` engine ran) carries `{targetSize, order, numFaces, numFailed, numTriangles, numPoints, numOpenEdges, numNonManifoldEdges, numMisorientedEdges, minAngleDeg, maxAngleDeg, minEdge, maxEdge, numRefinementPoints, numFacesBelowBound, numSmoothed, numCurvedStraightened, warnings}`; the panel's status line renders it. The `meshingOptions` payload gains the additive fields `meshcadMinAngle` (degrees, 0 ≤ x < 60), `meshcadSmoothIterations` (0–100), `meshcadCurvatureDeviation` (mm), `meshcadCellsAcrossGaps` and `meshcadGrading` (`0` or above 1), all `0` = off, and `engine` may now be `"meshcad"`.

`meshiopp` (optional — only present when the `meshiopp` engine ran) carries `{targetSize, coarseSize, levels, surface: {source, targetSize, numTriangles, numPoints, numFaces?, numFailed?, numOpenEdges?, numNonManifoldEdges?, numMisorientedEdges?, minAngleDeg?, maxAngleDeg?, warnings}, numTetrahedraBefore, numTetrahedraAfter, numPointsBefore, numPointsAfter, minDihedralBefore, minDihedralAfter, maxDihedralAfter, meanQualityBefore, meanQualityAfter, maxBoundaryDeviation, hausdorff, numCollapsed, numSplit, numSwapped, numSmoothed, numRejected, iterations, warnings}`; the panel's status line renders it. The chain (`src/meshioppService.ts`) reuses `sizeMax` as the finest size, `octreeMeshLevels` as the grading level (coarse = `sizeMax × 2^levels`), and the `meshcad*` sizing fields for the surface stage (`meshcadGrading` > 1 is adaptation's `hgrad`), so the `meshingOptions` payload only gains `engine: "meshiopp"` — no new field. A B-rep's surface facts carry `numFaces`/`numFailed` and the closure/angle counts; a mesh source's skin carries the welded-vertex closure counts only.

`worstElements` (optional — only ever present for a **3D** generate with at least one element below `threshold`) is a highlight overlay of the mesh's worst-quality elements: `indices` is those elements' own full boundary, ready to index into the SAME `positions` buffer `meshingResult.indices` uses. The webview calls `viewer.setWorstElementsOverlay(buildWorstElementsHighlight(msg.positions, msg.worstElements.indices))`, rendered with a depth-test-disabled "ghost" material (mirroring the Hidden Lines display mode's ghost-line technique) so it stays visible through occluding geometry regardless of true 3D depth — closing the roadmap gap where bad tets are frequently interior and invisible in the boundary-only overlay above. `shownCount`/`belowThresholdCount` differ only when the highlight was capped (`MAX_WORST_ELEMENTS`, prioritizing the lowest-quality elements first); the panel reports both, e.g. "showing worst 2000 of 5300".

```json
{
  "type": "meshingResult", "requestId": "mesh-request-1", "positions": "AAAA...", "indices": "BBBB...", "edges": "CCCC...",
  "nodeCount": 421, "elementCount": 1893,
  "elementGroups": [
    { "name": "inlet", "color": "#ff0000", "indexStart": 0, "indexCount": 264 },
    { "name": null, "color": null, "indexStart": 264, "indexCount": 5412 }
  ],
  "elapsedMs": 3217,
  "quality": { "min": 0.043, "mean": 0.71, "histogram": [1, 3, 8, 20, 45, 90, 210, 340, 180, 62] },
  "worstElements": { "indices": "DDDD...", "threshold": 0.2, "shownCount": 42, "belowThresholdCount": 42 }
}
```

### `meshSweepResult` / `meshSweepError`

Sent in reply to `meshSweepRequest` (webview → host, below) — the FE Mesh panel's **Refinement sweep**, the interactive half of `compare_mesh_refinement` (roadmap Tier 1 "Parity gaps"). `runs` is one `MeshSweepRun` per **completed** size, in order, produced by the SAME `runMeshSweep` loop (`src/meshSweep.ts`) the MCP tool runs, so the two cannot disagree: each run is a uniform mesh (`sizeMin = sizeMax = size`) over one resolved geometry and the request's other options; a failed run is a row with `status: "error"`, never a failed sweep. `note` is the tool's "trends are not convergence" disclaimer, shown under the table. `outputDir` is where the per-run `<stem>-size-<size>.msh` files were written, or `null`.

`cancelled` is `true` when the sweep section's **Cancel** stopped the loop (roadmap "Cancel a mesh refinement sweep mid-run", closed). A cancelled sweep is a **result, not an error** — the completed rows come back rather than being discarded, and `runs` is then legitimately shorter than the requested sizes. An interrupted run contributes **no row at all** (it produced no result, and a half-written row would read as a completed one); `cancelled` is what explains the short list, and the panel states it in the status line rather than rendering a short table bare. `meshSweepError` is for the failures that settle nothing — invalid sizes, a declined output-folder dialog, a genuinely failed request. The document's mesh options are never written either way.

```json
{ "type": "meshSweepResult", "requestId": "1234-0.56", "runs": [{ "size": 4, "status": "ok", "nodeCount": 381, "elementCount": 1282, "elapsedMs": 88, "engineUsed": "gmsh", "quality": { "min": 0.412, "mean": 0.73, "histogram": [] }, "outputPaths": [], "error": null }], "cancelled": false, "warnings": [], "note": "Mesh-density/quality trends across swept sizes do NOT establish FE-solution convergence …", "outputDir": null }
```

### `meshingError`

`requestId` identifies the operation that failed, so a late error cannot replace the status of a newer request.

Sent in reply to `meshingGenerate`/`meshingExport` when GMSH throws or the document has no mesh geometry available yet (e.g. a mesh-format document before the webview has produced an STL snapshot). Rendered as an error string in the FE Mesh panel's status line — it does not use the general `#error-overlay` `error` message.

```json
{ "type": "meshingError", "requestId": "mesh-request-1", "message": "No mesh geometry available: missing STL data." }
```

### `undo` / `redo`

Undo or redo the last op on the webview's edit stack — exactly what Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y and the Edits panel buttons do, for an embedding host that has its own Undo menu. Both carry no payload. An undo at or inside the save point is refused with the usual status message (the ops live in the saved file); an empty stack is a silent no-op. The webview answers with [`historyState`](#historystate) when the result changes the flags or labels.

**Who owns the undo keys.** The webview owns the undo stack. The custom editor provider raises content-*change* events (not `CustomDocumentEditEvent`s), so VS Code's own Edit ▸ Undo/Redo has no stack for this editor and never fires alongside the webview's keys — there is nothing to arbitrate. Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y act in the viewport and panels but never inside a text field, which keeps its own undo.

### `viewerDefaults`

Sent once, alongside `parts`/`meshingOptions` in the `ready` handshake, reading `workspace.getConfiguration("cadPreview")` (`src/viewerDefaults.ts`'s `normalizeViewerDefaults` is the tolerance gate — same clamp-per-field style as `validateMeshOptions`). Arrives in no deterministic order relative to `geometry`/`loadUrl` (B-rep tessellation is async), so the webview's handler must tolerate either order — `background`/`showGridAndAxes` apply immediately (scene-level), `upAxis` is stored and applied at the next `Viewer.setModel()` call, and `meshSizePreset` feeds the same bbox-derived seed `syncMeshSizeSeed()` already computes. `navigationPreset` (`"default"`, `"fusion"` or `"touchpad"`; anything else falls back to `"default"`) maps the mouse buttons on every pane's `OrbitControls` through the one table in `src/navigationPresets. `touchpad` also gives the table a `wheel: "pan"` field: `Viewer.onTouchpadWheel` (capture, non-passive, before OrbitControls) pans the pane under the pointer by `wheelPanOffset` for a plain wheel event and leaves a Ctrl-wheel pinch to OrbitControls' zoom.ts`. `singleKeyCommands` mirrors `cadPreview.singleKeyCommands` (default `false`; anything but a real boolean falls back to it) and gates the webview's single-letter command keys and Shift+R; Ctrl+K / `/` command search is always on. `keymap` mirrors `cadPreview.keymap` (default `{}`; non-object or non-string entries are dropped) as command-id to single-key overrides (or `""` to unbind), validated in the webview with any unknown ids or duplicate keys shown in the `?` shortcuts sheet. `ribbon` mirrors `cadPreview.ribbon` (default `false`) and sets the ribbon's *initial* hidden state; a `ribbonHidden` boolean restored from the sidecar (written only when it differs from this default) wins, in either arrival order. `ribbonCommands` mirrors `cadPreview.ribbonCommands` (`"essential"`, the default and the fallback for anything else, or `"full"`) and sets which commands the bar shows; the choice made in the Customize window lives in the webview's `localStorage` and wins. `tessellationQuality` mirrors `cadPreview.tessellationQuality` (`"draft"`, `"standard"`, or `"fine"`) so the Browser's Document group can display it. `uiLocale` is the additive host display locale (`vscode.env.language`, e.g. `"es"`); the webview seeds `setDisplayLocale` from it so decimal/group formatting follows the VS Code UI language (absent = `en-US`, keeping the harness/English output byte-identical). These are cross-document **defaults only** — a persisted per-document `.mesh.json` value or the toolbar Grid toggle always wins once set.

```json
{ "type": "viewerDefaults", "background": "#1e1e1e", "meshSizePreset": "medium", "showGridAndAxes": true, "upAxis": "y", "singleKeyCommands": false, "ribbon": true, "ribbonCommands": "essential", "tessellationQuality": "standard", "keymap": {}, "uiLocale": "en-US" }
```

### `frameProfiles`

Host → webview. The merged frame-profile table for the Edits panel's Frame form (**Profile** select), sent during the `ready` handshake: bundled `STARTER_FRAME_PROFILES` with caller files from `cadPreview.frameProfileLibraryPaths` merged on top (relative paths resolve beside the model, later files win same-name collisions, unreadable/empty files are skipped and reported in `warnings`, which the host also posts as status lines). An empty `profiles` list falls back to the starters in the webview. The `frameMembers` op still snapshots the chosen profile's dimensions at apply time.

```json
{ "type": "frameProfiles", "profiles": [{ "name": "custom-bar", "section": "bar", "widthMm": 12, "heightMm": 8, "wallMm": 0 }], "warnings": [] }
```

### `documentInfo`

Host → webview. What the menu bar's **document chip** shows: `{ type: "documentInfo", name, path, relativePath?, format, dirty, unsavedEdits }` — the file's base name, its full path (the chip's hover title), `relativePath` (the path relative to the containing workspace folder, or the full path outside every folder — what **Copy reference** quotes; optional for an older host), its `CadFormat` (or `null` for a route with no format), whether the document has **unsaved edits**, and how many (`unsavedEdits`: the ops not yet baked into the source, `currentEdits.length - currentBakedThrough`, and `0` whenever `dirty` is false so the two can never disagree — a format that cannot bake counts none). The chip renders the count as `3 unsaved edits`; a payload without the field (an older host) renders no count.

`dirty` is computed by `provider.ts`'s `isDocumentDirty()` — the same predicate that fires VS Code's own dirty event: an unbaked op tail (`currentEdits.length > currentBakedThrough`) on a source that can bake one (STEP/IGES/BREP, and STL/OBJ/PLY for mesh save-in-place). It is sent once in the `ready` handshake and again whenever the op list or the save watermark changes, **deduplicated** so an unchanged value is never re-posted. It can differ from the editor tab's dot in two intended ways — see [Getting Started](./getting-started.md#the-document-chip-and-status-line). The webview only displays it; there is no reply.

```json
{ "type": "documentInfo", "name": "bracket.step", "path": "/work/bracket.step", "format": "step", "dirty": true, "unsavedEdits": 3 }
```

### `kernelStatus`

Host → webview. The status bar's kernel readiness: `{ type: "kernelStatus", state }`, where `state` maps each of `occt` / `gmsh` / `meshio` / `ftetwild` to `"idle"`, `"loading"` or `"ready"`. Sent in the `ready` handshake and again on every change; the webview only displays it (`OCCT ready · Gmsh loading…`, or `Kernels idle` when nothing has been used).

The state is **inferred from calls**, not read from a flag — the kernels load lazily inside one forked worker, so nothing else can say. A kernel becomes `loading` when a call that needs it starts, `ready` when such a call *succeeds*, back to `idle` if the only call loading it failed, and every kernel goes `idle` when the worker is killed (cancel, watchdog, crash) since they die with it. The set of kernels each pipeline function touches is `KERNELS_BY_FUNCTION` in `src/kernelActivity.ts` — typed over the real pipeline, so a new function is a compile error until it is classified — and lists only the kernels a function *definitely* uses, so a kernel can read `idle` after a call that also touched it (fTetWild under a `generateMesh`, say), but never `ready` without having loaded.

```json
{ "type": "kernelStatus", "state": { "occt": "ready", "gmsh": "loading", "meshio": "idle", "ftetwild": "idle" } }
```

### `screenshotRequest`

Sent in reply to `screenshotButtonClicked` or the `cad-preview.screenshot` command, mirroring `exportMesh`'s request/response shape exactly (same `pending` map, same `requestId` correlation) — just with the format fixed to PNG, so there's no `format` field. The webview force-renders a fresh frame (`Viewer.render()`, avoiding a persistent `preserveDrawingBuffer`) then reads `renderer.domElement.toDataURL("image/png")`, replying with `screenshotResult`/`screenshotError`.

```json
{ "type": "screenshotRequest", "requestId": "1234-0.56" }
```

### `spacemouse`

SpaceMouse 6DOF motion event (closed roadmap item), pushed by the host at HID report rate — raw device units (signed 16-bit per axis, full deflection ≈ ±350), never camera deltas. The webview deadzones + normalizes (`motionToVelocity`) and applies per-second speeds scaled by clamped inter-event dt, so feel is independent of report rate and tuning lives in one place. Applied through the standard `rotateView`/`panView`/`zoomView` entry points, so view-state autosave and render-on-demand invalidation compose for free. No `requestId`: motion is a continuous stream, not a request/response pair. `buttons` is the opaque report-3 bitmask (bit 0 = Fit, bit 1 = Reset by convention — model-dependent).

```json
{ "type": "spacemouse", "motion": { "tx": 120, "ty": 0, "tz": -40, "rx": 0, "ry": 60, "rz": 0 } }
```

**Producer-agnostic contract.** The message is public: this extension's `node-hid` reader (`src/spaceMouse.ts`) is one producer, and an embedder may post the same message from any other transport (for example WebHID in its own renderer) and get identical camera behaviour, because the dead-zone (raw 8), full deflection (±350), per-second speeds and the delta-time clamp all live in the webview (`spaceMouseReports.ts`, `webview/spaceMouseDispatch.ts`). Axes: `tx` pans right, `ty` pans up, `tz` zooms in (positive pushes into the scene), `ry` orbits right, `rx` tilts up; `rz` (twist) is accepted and ignored. A missing or non-finite axis reads as rest, a payload without a `motion` object is dropped, and `buttons` counts only as a non-negative integer (`sanitizeSpaceMouseMessage`) — a foreign producer can never throw in the handler or move the camera by NaN. A message whose axes are all inside the dead-zone changes nothing and renders no frame. `test:webview` posts synthetic motion to the real bundle to pin all of this.

### `zoomToSelection`

Sent by the host when the `cad-preview.zoomToSelection` focused-editor command runs — the same choke point as the Select menu's **Zoom to selection** button (`main.ts`'s `zoomToSelection()`), so both surfaces stay in lockstep. Fire-and-forget, no `requestId`: the webview frames its transient selection in the focused pane via `Viewer.frameSelection` (orientation-preserving, both projections), with guidance on the status line for an empty or hidden/stale selection.

```json
{ "type": "zoomToSelection" }
```

### `massPropertiesResult` / `massPropertiesError`

Sent in reply to `massPropertiesRequest` — **B-rep sources only**; mesh sources compute `MassProperties` entirely client-side and never send this request at all (no host round trip, since there's no OCCT shape to query). `properties.volume` is only ever non-`null` for the whole model or a `solid-N`; a `face-N` gets `area` only, an `edge-N` gets `length` only. See [Extension Host API](./extension-host-api.md#src-massproperties-ts)'s verified `BRepGProp` call sequence.

```json
{ "type": "massPropertiesResult", "requestId": "1234-0.56", "properties": { "volume": 24, "area": 52, "length": null, "centerOfMass": [1, 1.5, 2], "momentsOfInertia": { "ixx": 50, "iyy": 40, "izz": 26, "ixy": 0, "ixz": 0, "iyz": 0 } } }
```

```json
{ "type": "massPropertiesError", "requestId": "1234-0.56", "message": "Unknown entity id: solid-9" }
```

### `bomResult` / `bomError`

Sent in reply to `bomRequest` (webview → host, below) — roadmap Tier 1 "BOM Copy button". `rows` is one `BomRow` per Part over a single host parse/replay (`computeBom`, the same function the `generate_bom` MCP tool drives headless); `warnings` carries per-row degradations (unresolved ids) and scad-conversion chatter. **B-rep sources only**, same gate as `massPropertiesResult` — a mesh source has no per-part rows to compute. The webview renders `bomTsv(rows)` itself (`src/bomExport.ts`, zero-import pure) and copies it to the clipboard; an empty parts sidecar returns zero rows with a warning rather than an error (the button stays disabled in that case, so this is a backstop).

```json
{ "type": "bomResult", "requestId": "1234-0.56", "rows": [{ "name": "Bracket", "color": "#ff8800", "solidCount": 1, "surfaceCount": 0, "lineCount": 0, "pointCount": 0, "volume": 1000, "area": 600, "unresolvedIds": [] }], "warnings": [] }
```

```json
{ "type": "bomError", "requestId": "1234-0.56", "message": "BOM rows are computed for B-rep sources on the host; mesh sources have no per-part rows to compute." }
```

### `clashCheckResult` / `clashCheckError` / `clashCheckAllResult` / `clashCheckAllError`

Sent in reply to `clashCheckRequest` / `clashCheckAllRequest` — **B-rep sources only** (a mesh has no exact B-rep boolean geometry to intersect; the Clash section hides itself for mesh sources and never sends either request). Carries `InterferenceResult` / named `InterferencePairResult`s verbatim from the existing `checkInterference` / `checkInterferenceAll` pipeline functions — the Clash panel is a new protocol pair over existing kernel surface, not new geometry work; the same functions back the `check_interference` / `check_interference_all` MCP tools. `clashCheckAllRequest` takes no operands (every Part with volumes) plus optional `maxPairs`/`maxBooleans` work-budget caps; each returned pair is named `partA`/`partB` in the kernel's `i<j` enumeration order. Bounded results carry `partial: true` with `unchecked: true` rows that are explicitly NOT clash-free — the panel renders a partial banner plus per-row "not checked" notes, and `checkedPairs`/`totalPairs` describe the budget outcome.

```json
{ "type": "clashCheckRequest", "requestId": "1234-0.56", "partA": "Housing", "partB": "Shaft" }
```

### `macros` / `macroApplyOps`

The saved-macro library for the document's folder (`cad-preview-macros.json` — the same file the MCP tools take as `libraryPath`), unioned with the bundled starter library (`spring`, `bolt-circle-flange`, `hex-bolt`, `king-post-truss` — a caller-owned entry shadows a bundled one of the same name). `macros` is sent unprompted on `ready` and after every save/delete, so the panel never has to ask for it. A bundled row carries `readOnly: true` (absent means false) and shows no Delete button; the host refuses `macroDelete` for it as a backstop.

`macroApplyOps` carries a macro's **compiled** ops for the webview to push onto its own op stack — deliberately not a host-side append, so a macro is undoable, visible in the history and removable op-by-op exactly like a hand-applied edit, with no special "macro" state for undo/redo to reason about.

```json
{ "type": "macros", "macros": [{ "name": "bolt-circle", "description": "A ring of N holes", "parameters": [{ "name": "R", "expr": "20" }] }] }
```

`macroRun` sends the values currently typed into a macro's parameter fields; an override naming no declared parameter is reported in the resulting `status` rather than failing. `macroSaveCurrent` records the current op stack (the host prompts for a name — "record" is a selection over edits already applied, not a live capture session).

### `entityFactsResult` / `entityFactsError`

Sent in reply to `entityFactsRequest` — **B-rep sources only** (a triangle mesh has no analytic surface type; a fine-faceted prism and a cylinder are identical in triangles), same gate as `massPropertiesResult`. Carries `EntityFacts` verbatim from the existing `getEntityFacts` pipeline function — the interactive geometry inspector card is a new protocol pair over existing kernel surface, not new geometry work; the same function backs the `inspect` MCP tool.

**Two consumers share this round trip**, each latched on its own request id: the inspector card, and the view-controls **Clip ▸ Face** button, which reads the reply's `normal` + `planeOrigin` to derive an arbitrary clip plane. The clip path issues its own request rather than reusing the card's last result — group/query selection never triggers a card fetch, so that cache can be empty or stale for a face selected that way.

Driven by **selection, not hover**: `getEntityFacts` has no shape cache, so every call re-reads the source bytes and replays the whole op list. The hover tooltip is deliberately pure-webview for the same reason.

```json
{ "type": "entityFactsResult", "requestId": "1234-0.56", "facts": { "entityId": "face-3", "kind": "face", "bbox": { "min": [0, 0, 0], "max": [10, 10, 0], "diagonal": 14.142 }, "center": [5, 5, 0], "area": 100, "length": null, "normal": [0, 0, 1], "planeOrigin": [0, 0, 0], "surfaceType": "plane", "curveType": null } }
```

```json
{ "type": "entityFactsError", "requestId": "1234-0.56", "message": "Geometry classification requires a B-rep source; a mesh has no analytic surface type." }
```

### `resolveSelectorResult` / `resolveSelectorError`

Sent in reply to `resolveSelectorRequest` — used by **Select by id list** when a pasted Copy-reference block carries a stored `SelectorQuery` whose positional id no longer matches the current edit stack (B-rep sources only). Re-resolves the query through `resolveBucketSelector` (rebasing `bucket.op` against `currentBakedThrough`) and returns the current `entityIds`.

```json
{ "type": "resolveSelectorRequest", "requestId": "selq-1", "query": { "version": 1, "source": { "kind": "bucket", "op": 2, "role": "endCap" } } }
```

```json
{ "type": "resolveSelectorResult", "requestId": "selq-1", "entityIds": ["face-9"] }
```

### `selectEntitiesRequest` / `selectEntitiesReply`

Sent from the face right-click context menu (**Smooth surface ≤ N°** and **Same type and radius**) on B-rep sources. The host runs `selectEntitiesBRep` against the current model + edit tail and returns the matching `face-N` ids (plus any non-fatal warnings, or `error` on failure).

```json
{ "type": "selectEntitiesRequest", "requestId": "1234-0.56", "entityId": "face-3", "mode": "grow", "maxAngleDeg": 20 }
```

```json
{ "type": "selectEntitiesReply", "requestId": "1234-0.56", "entityIds": ["face-3", "face-7", "face-8"] }
```

### `selectorSynthesizeResult` / `selectorSynthesizeError`

Sent in reply to `selectorSynthesizeRequest` — the Edits panel's **Pin query** row (Extrude/Revolve/Shell/Draft forms), the interactive half of op-operand query persistence. The host loops the existing `synthesizeSelector` pipeline function once per requested id — one prefix+full replay each, capped at 25 ids per request — and stamps each result's `kind` from the producing op itself, so the stored `targetQueryKinds` tag is server-derived, never caller-supplied. A `null` query is an honest refusal (`reason` names why: not among the bucket's resolved faces, pattern producer, no exact query), never a guess; a malformed id degrades to a per-id reason rather than failing the whole batch. Only the B-rep gate fails the request as a whole (`selectorSynthesizeError`), same as `entityFactsRequest`.

```json
{ "type": "selectorSynthesizeRequest", "requestId": "1234-0.56", "op": 2, "role": "endCap", "entityIds": ["face-6"] }
```

```json
{ "type": "selectorSynthesizeResult", "requestId": "1234-0.56", "results": [{ "entityId": "face-6", "query": { "version": 1, "source": { "kind": "bucket", "op": 2, "role": "endCap" } }, "kind": "extrude" }] }
```

`curveType` is the edge-side counterpart of `surfaceType`, which had no analogue before this: `"line" | "circle" | "ellipse" | "hyperbola" | "parabola" | "bezier" | "bspline" | "other"`, set only for an edge. When `curveType === "circle"`, `curveParams` carries `{ kind: "circle", center, axisDirection, radius }` (read from `BRepAdaptor_Curve_2(edge).Circle()`), feeding the inspector card's **Axis from selection** actions.

### `measureExactResult` / `measureExactError`

Sent in reply to `measureExactRequest` — **B-rep sources only**, same gate as `massPropertiesResult`. A genuine host round trip via live OCCT geometry (`BRepExtrema_DistShapeShape` for `kind: "distance"`, `BRepGProp` for `"edgeLength"`, the edge's own curve for `"radius"`), distinct from both the interactive Measure tool's default instant triangulated-approximation result and `measure`'s bbox-centre-to-bbox-centre convention. See [Extension Host API](./extension-host-api.md#src-entityfacts-ts)'s verified call sequence for each `kind`.

```json
{ "type": "measureExactResult", "requestId": "1234-0.56", "result": { "kind": "distance", "value": 83.305, "fromPoint": [0.5, 0.5, 0.5], "toPoint": [47.88, 47.88, 50] } }
```

```json
{ "type": "measureExactError", "requestId": "1234-0.56", "message": "This edge is not a circular arc — radius is only defined for circular edges" }
```

### `brepHealthResult` / `brepHealthError`

Sent in reply to `brepHealthRequest` (webview → host, below) — roadmap "B-rep validity report". `report` is a `BrepHealthReport` (`src/brepHealthReport.ts`): the whole-shape `valid` verdict from OCCT's `BRepCheck_Analyzer`, `counters` (`ShapeAnalysis_ShapeContents`), `openBoundaryEdgeCount`, `freeBoundaries` (open-boundary edges chained into wires by `ShapeAnalysis_FreeBounds`: `{closed, edgeCount, length}`, closed first, at most 100; `freeBoundaryCount` the true total), one `BrepSolidHealth` per solid (with `signedVolume`, mm³, negative for a reversed solid), and up to 200 `issues` (`{id, statuses, valid}`, ids `solid-N`/`face-N`/`edge-N` or report-local `shell-N`) with `issueCount` the true total. When the request opts in, `selfIntersection` carries the sampled fact (the sampled self-intersection roadmap item: `{sampled: true, linearDeflection, checkedTriangles, rawPairs, counts, facePairs, facePairCount, conformity}`) or `null` with the reason in `selfIntersectionNote`. Facts only; nothing is repaired. `brepHealthError` is sent for a non-B-rep source or a kernel failure.

```json
{ "type": "brepHealthResult", "requestId": "1234-0.56", "report": { "valid": false, "counters": { "solids": 1, "shells": 1, "faces": 175, "edges": 990, "looseEdges": 0, "looseFaces": 0, "looseWires": 0, "solidsWithVoids": 0 }, "openBoundaryEdgeCount": 0, "freeBoundaries": [], "freeBoundaryCount": 0, "solids": [{ "solidId": "solid-0", "valid": false, "shellCount": 1, "openShellCount": 0, "openBoundaryEdgeCount": 0, "signedVolume": 178448.05 }], "issues": [{ "id": "face-13", "statuses": ["UnorientableShape"], "valid": false }], "issueCount": 7, "analyzedSubshapes": 673, "elapsedMs": 1926 } }
```

```json
{ "type": "brepHealthError", "requestId": "1234-0.56", "message": "B-rep Health needs a B-rep source; use Mesh Health for a mesh." }
```

### `meshHealResult` / `meshHealError`

Sent in reply to `meshHealRequest` (webview → host, below) — roadmap "Mesh → B-rep promotion, diagnostic-first", Phase 1 (read-only report, no promotion). `report` is a `MeshHealthReport` (`src/meshHeal.ts`): one `ComponentHealthReport` per connected component, each carrying free/non-manifold edge counts, degenerate face count, the sewing-tolerance-ladder rung actually required to close (`null` if it never closed), and the healed area/volume delta if it did. **Host-parseable mesh sources only** (STL/OBJ/PLY/glTF and host-parsed Collada/AMF/USD/VRML/FBX) — a B-rep source has nothing to heal and a 3MF or meshio-converted document has no matching host-side triangle-soup parser; the panel hides itself rather than ever sending this request in either case (see `src/webview/meshHealthPanel.ts`). A mesh above 50,000 triangles is refused with an actionable error (the pipeline builds one OCCT face per triangle) — most likely to come up for glTF. The request carries the panel's session-only `autoDecimate` flag; when set and the ceiling refuses, the host coarsens first (mmgs surface remeshing with a bisected Hausdorff bound, target ~1000 triangles) and the report carries a `decimated: {fromTriangles, toTriangles, ratio, method, hausd, hausdFraction, volumeDeltaPct}` field plus the resampling stated in the panel — never silently.

```json
{ "type": "meshHealResult", "requestId": "1234-0.56", "report": { "componentCount": 1, "components": [{ "index": 0, "triangleCount": 12, "freeEdgeCount": 0, "nonManifoldEdgeCount": 0, "degenerateFaceCount": 0, "rawArea": 600, "rawVolume": 1000, "requiredTolerance": 0.000001, "healedArea": 600, "healedVolume": 1000, "areaDeltaPct": 0, "volumeDeltaPct": 0 }] } }
```

```json
{ "type": "meshHealError", "requestId": "1234-0.56", "message": "Mesh healability check requires an STL/OBJ/PLY source." }
```

### `remeshRequest` / `remeshResult` / `remeshError`

The FE panel posts `{type: "remeshRequest", requestId, source: "file" | "generated",
options: MmgOptions, meshOptions: MeshOptions, stl?: string}`. `options` admits
only `hausd`, `hausdRelative`, `hmin`, `hmax`, `hgrad` through the shared strict
validator. File mode reads the original meshio FE file and companions; generated
mode uses the existing edited-geometry Generate path (`stl` is needed for mesh
sources). The host asks for an unused `.med` path and writes the mesh plus rebound
Parts. No overlay replacement occurs.

`remeshResult` echoes `requestId` with `written`, `warnings` and `report`:
`{module: "mmg3d" | "mmgs", inputNodes, outputNodes, inputCells, outputCells,
hausd, memoryMb, wasmBytes, elapsedMs, lowFailure}`. Counts refer to top-dimension
cells. `hausd` is the effective absolute parameter; `memoryMb: 128` is MMG's
allocation target, **not** an OS/RSS limit. A dismissed save dialog instead posts
`{type: "remeshResult", requestId, cancelled: true, warnings: []}`. Failure posts
`{type: "remeshError", requestId, message}`. All branches settle the owned job
through `meshingJobSettled`; the existing `meshingCancel` can interrupt it. The
webview ignores stale ids and renders the counts/path/warnings inline.

### `meshioOpsResult` / `meshioOpsError`

Sent in reply to `meshioOpsRequest` (webview → host, below) — roadmap Tier 1 "Mesh-operations panel for meshio sources". `steps`/`warnings` are `runMeshioOps`'s own per-step report verbatim (one entry per requested op, including the ones that did nothing — a step that cannot run is reported with `applied: false` and its reason, never silent). **meshio++-imported sources only** (every `loadMeshBytes` source except OpenFOAM, whose case-staged reader has no `readMesh` path); the FE Mesh panel's Mesh-ops section hides itself otherwise, so the host gate is a backstop, not the primary UX. The result file itself is written through the shared save flow (`promptSaveAndWrite`, same shape as Repair) — success/failure of the write surface through the generic `status`/`error` messages; this pair only carries the report back to the panel.

```json
{ "type": "meshioOpsResult", "requestId": "1234-0.56", "steps": [{ "op": "<op id>", "applied": true, "detail": "welded 4, dropped 0 degenerate / 0 duplicate" }], "warnings": [] }
```

```json
{ "type": "meshioOpsError", "requestId": "1234-0.56", "message": "Mesh operations require a meshio++-imported source (VTK/MED/CGNS/Exodus/XDMF/MDPA/Gmsh/Abaqus/UNV/SU2/Medit/GiD)." }
```

### `opPreviewResult` / `opPreviewError`

Sent in reply to `opPreviewRequest` (webview → host, below) — roadmap "Live operation preview", closed. The payload is the SAME encoded shape the `"geometry"` message carries (`meshes`/`edges`/`points`), computed from a speculative replay of `[...currentOps, draftOp]` against the document's cached base shape — so the webview builds the preview group with the exact same `buildGroupFromEncoded()` path it uses for real geometry, and preview can never render something Apply would not produce. **B-rep sources only** — mesh sources never send the request (their preview is entirely client-side via `applyEditsMesh`). The host persists nothing: the replay runs under a separate cache key (`<documentKey>::oppreview`) so it never evicts the real document's cache, no sidecar is touched, and the CAD file stays read-only as ever.

`opOutcomes` carries the per-op replay outcomes; when the draft op itself gracefully skipped (an unresolvable operand id after id drift, a builder throw), the webview degrades to no overlay and surfaces the diagnostic in its status line instead — never a silently-wrong preview. `opBuckets` carries the draft op's own produced-face bucket (replay-tail-relative, like `opOutcomes`) for per-band colouring — the webview tints band faces at full intent strength while retained context recedes to grey, with a status-line legend (`Preview op N — green: …; grey: retained`).

Stale responses (a result arriving after a newer keystroke, a form switch, or a model rebuild) are discarded by the webview's generation guard — same discipline as `measureExactRequest`.

```json
{ "type": "opPreviewResult", "requestId": "1234-0.56", "meshes": [], "edges": [], "points": [] }
```

```json
{ "type": "opPreviewError", "requestId": "1234-0.56", "message": "…" }
```

### `renderViewRequest`

Posted by `src/renderService.ts` to its **disposable headless page** (never a live interactive session) once per view of a `render_snapshot` / `screenshot_shape` packet; answered by `renderViewResult { requestId, data }` (a base64 PNG with `label` burned in) or `renderViewError { requestId, message }` (webview → host). It is deliberately a separate pair from `screenshotRequest`: it carries camera, visibility and display fields the interactive Screenshot has no use for. `displayMode` (`shaded` / `wireframe` / `xray` / `hiddenLines` / `flat` / `zebra`) is applied through the same `applyDisplayMode` the Display group uses, after the legacy `wireframe` flag, so it wins when both are present. `clip` is the persisted `ClipPlaneState` (`{axis, offsetFrac, normal?}`, `offsetFrac` in [-1, 1] along the plane normal) applied through the clip controls' own `applyState`, solid cap included; it is sticky for the page, so every later request in the same packet keeps the section. The kept half is the one the normal points into, so a view that looks along `-normal` shows the cut face.

```json
{ "type": "renderViewRequest", "requestId": "rv-0", "direction": [0, 0, -1], "up": [0, 1, 0], "label": "SECTION", "displayMode": "xray", "clip": { "axis": "z", "offsetFrac": 0 } }
```

### `colorFieldResult` / `colorFieldError`

Sent in reply to `colorFieldRequest` (webview → host, below) — **meshio++-imported sources only** (`src/meshioService.ts`'s `readMeshioFieldValues`, called from `provider.ts`'s new `colorFieldRequest` handler). `values` is a base64 `Float32Array`, one entry per triangle CORNER in the SAME order as the currently-loaded model's own triangle soup (i.e. `pristineMesh`'s position attribute) — the webview builds a vertex-coloured overlay directly from it with no further reordering (`src/webview/geometryBuilder.ts`'s `buildColorFieldOverlay`). `min`/`max` seed the legend's gradient bar and are NOT length-dimensioned (no unit conversion/suffix — unlike `measureExactResult`, a scalar field like temperature or stress has no length unit to convert).

```json
{ "type": "colorFieldResult", "requestId": "1234-0.56", "values": "AACAPwAAAEA...", "min": 1, "max": 5 }
```

```json
{ "type": "colorFieldError", "requestId": "1234-0.56", "message": "Field \"Pressure\" not found, not a plain scalar, or the boundary isn't pure triangles." }
```

### `standardPartsSearchResult` / `standardPartsSearchError`

Sent in reply to `standardPartsSearchRequest` (webview → host, below). `items` is the raw `StandardPart[]` page returned by the hosted [step.parts](https://www.step.parts) REST API (`src/stepPartsService.ts`'s `searchStandardParts` — this extension's only external network dependency); `page`/`totalPages`/`total` mirror the API's own pagination fields. A network/API failure (unreachable host, non-2xx response, timeout) is reported through `standardPartsSearchError`, never a thrown exception — the same `{available: false, reason}` semantics `search_standard_parts`'s MCP tool already uses, just routed through postMessage instead of a JSON-RPC response.

```json
{ "type": "standardPartsSearchResult", "requestId": "1234-0.56", "items": [{ "id": "iso-4762-m6x20", "name": "ISO 4762 Hex Socket Head Cap Screw M6x20", "description": "...", "category": "Fasteners", "standard": { "body": "ISO", "number": "4762", "designation": "ISO 4762" }, "stepUrl": "https://media.githubusercontent.com/...", "sha256": "..." }], "page": 1, "totalPages": 3, "total": 27 }
```

```json
{ "type": "standardPartsSearchError", "requestId": "1234-0.56", "message": "step.parts is unreachable (timed out after 10s)." }
```

### `standardPartsThumbsResult`

Thumbnails for one rendered search page (roadmap Tier 1 "Standard-parts thumbnails", closed) — `data:` URLs only, fetched host-side from each item's `pngUrl` (the webview's CSP has no remote-image allowance and must never get one). Only successfully fetched images are listed; a missing entry renders as the existing text row. `searchId` is the originating search's `requestId`, so rows from a newer search ignore late thumbnails; a thumbnail naming no listed row is dropped. The request side (`standardPartsThumbsRequest`, webview → host) is fire-and-forget — failures surface as absent thumbnails, never an error.

```json
{ "type": "standardPartsThumbsResult", "searchId": "1234-0.56", "thumbs": [{ "id": "iso-4762-m6x20", "dataUrl": "data:image/png;base64,iVBOR…" }] }
```

### `standardPartsInsertResult` / `standardPartsInsertError`

Sent in reply to `standardPartsInsertRequest` (webview → host, below), after `provider.ts` downloads the chosen part's STEP file (`downloadStandardPart`, verifying its checksum when the catalog records one), shows a Save dialog defaulting to `<part-id>.step`/`.stp` next to the currently open document, writes the bytes, and opens the result as a new tab via `vscode.openWith`. `path: null` means the user dismissed the Save dialog — a quiet no-op the webview treats as "re-enable the Insert button", not an error (this case never goes through `standardPartsInsertError`).

```json
{ "type": "standardPartsInsertResult", "requestId": "1234-0.56", "path": "/home/user/project/iso-4762-m6x20.step" }
```

```json
{ "type": "standardPartsInsertError", "requestId": "1234-0.56", "message": "Download failed: checksum mismatch — the downloaded bytes do NOT match the catalog's recorded sha256." }
```

### `importSvgResult` / `importSvgError`

Sent in reply to `importSvgRequest` (webview → host, below) — no `requestId`, unlike every other request/response pair on this page: `vscode.window.showOpenDialog` is modal, so at most one import can plausibly be in flight, leaving nothing to disambiguate. `text` is the picked `.svg` file's raw UTF-8 contents, read host-side with no parsing — parsing (`src/svgImport.ts`'s `parseSvgPaths`) happens in the webview, since the resulting `addPolyline` ops need to be pushed onto `EditsModel` there anyway. A dismissed file-picker dialog is a quiet no-op (posts neither message), mirroring every other file-picker cancellation in this codebase.

```json
{ "type": "importSvgResult", "text": "<svg><path d=\"M0 0 L10 0 L10 10 Z\"/></svg>" }
```

```json
{ "type": "importSvgError", "message": "Could not read the selected file." }
```

### `importDxfResult` / `importDxfError`

Sent in reply to `importDxfRequest` (webview → host, below) — the DXF sibling of `importSvgResult`/`importSvgError`, with the identical no-`requestId` modal-dialog rationale. `text` is the picked `.dxf` file's raw ASCII contents, read host-side with no parsing — parsing (`src/dxfImport.ts`, model-space `ENTITIES` only) happens in the webview, where the resulting `addLine`/`addPolyline`/`addCircleProfile`/`addArc`/`addSpline` ops are pushed onto `EditsModel`. A dismissed dialog is a quiet no-op.

```json
{ "type": "importDxfResult", "text": "0\nSECTION\n2\nENTITIES\n..." }
```

```json
{ "type": "importDxfError", "message": "Could not read the selected file." }
```

### `linkedCamera` / `camerasLinked`

`linkedCamera` is the host relay for split-view Phase 3 (roadmap "Split view", Phase 3): when `camerasLinked` is true, every `viewChanged` fans out a minimal `LinkedCameraState` triple `{viewDirection, cameraUp, orthographic}` to every OTHER open session (`document.uri.toString()`-keyed registry in `provider.ts`; originator skipped). Receiver applies via `setCameraUp`/`applyOrtho`/`frameFromDirection` and reframes from its own bbox — direction + up + ortho only, never distance, so different extents still fill their frame. Loop-suppressed via `applyingLinkedCamera` + `viewSaveTimer` clear and gated on `hasAppliedInitialView`; never routes through `applyViewState`.

`camerasLinked` broadcasts the provider-level flag to every session (including the originator) so all View ▾ checkboxes stay truthful; a newly-opened tab gets it when `camerasLinked` is already true. Both are session-only, never persisted to `.view.json`.

```json
{ "type": "linkedCamera", "camera": { "viewDirection": [1, 0, 0], "cameraUp": [0, 1, 0], "orthographic": false } }
```

```json
{ "type": "camerasLinked", "enabled": true }
```

---

## Webview → Host Messages (`WebviewToHost`)

```typescript
type LinkedCameraState = { viewDirection: [number, number, number]; cameraUp: [number, number, number]; orthographic: boolean }

type WebviewToHost =
  | { type: 'ready' }
  | { type: 'log'; message: string }
  | { type: 'partsChanged'; parts: Part[] }
  | { type: 'designRulesChanged'; rules: DesignRule[] }
  | { type: 'explodedViewsChanged'; views: ExplodedView[] }
  | { type: 'removalRequest'; requestId: string; part: string; allowance?: number }
  | { type: 'disassemblyRequest'; requestId: string; allowance?: number; base?: string }
  | { type: 'designRulesCheck' }
  | { type: 'toleranceRequest'; requestId: string; rule: DesignRule; limited: boolean }
  | { type: 'layersChanged'; layers: Layer[]; nextId: number }
  | { type: 'annotationsChanged'; annotations: Annotation[] }
  | { type: 'planesChanged'; planes: ConstructionPlane[] }
  | { type: 'newBlank' }
  | { type: 'savePreprocessRequest' }
  | { type: 'exportFrameBeams' }
  | { type: 'loadPreprocessRequest' }
  | { type: 'scadApplyOverrides'; overrides: Record<string, unknown> }
  | { type: 'editsChanged'; ops: EditOp[]; variables: ParamVariable[]; configurations?: Configuration[]; activeConfiguration?: string | null; indexMap?: number[] }
  | { type: 'historyState'; canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string }
  | { type: 'exportVariables'; format: 'csv' | 'json'; text: string }
  | { type: 'viewChanged'; view: ViewState }
  | { type: 'setCamerasLinked'; enabled: boolean }
  | { type: 'openFile' }
  | { type: 'openPath'; path: string }
  | { type: 'saveSidecars' }
  | { type: 'exportRequest' }
  | { type: 'exportSvgRequest' }
  | { type: 'reportIssueRequest'; opIndex?: number; error?: string }
  | { type: 'exportResult'; requestId: string; data: string; binary: boolean }
  | { type: 'exportError'; requestId: string; message: string }
  | { type: 'meshingChanged'; options: MeshOptions }
  | { type: 'sizeMapFileRequest'; requestId: string; sizeMin: number; sizeMax: number }
  | { type: 'recommendedSizeRequest'; requestId: string }
  | { type: 'meshingGenerate'; requestId: string; options: MeshOptions; stl?: string }
  | { type: 'meshSweepRequest'; requestId: string; sizes: number[]; options: MeshOptions; stl?: string; writeOutputs?: boolean }
  | { type: 'meshingExport'; requestId: string; target: MeshExportFormatId; options: MeshOptions; stl?: string; unit?: DisplayUnit; manifest?: boolean }
  | { type: 'meshingCancel'; requestId: string }
  | { type: 'meshPresetApply'; name: string }
  | { type: 'meshPresetSaveCurrent' }
  | { type: 'meshPresetDelete'; name: string }
  | { type: 'screenshotButtonClicked' }
  | { type: 'recordTurntable'; dataB64: string; mime: string; kind?: 'turntable' | 'explode' | 'configuration-sweep' }
  | { type: 'promoteToBrepButtonClicked'; mergeFacets?: boolean }
  | { type: 'repairMeshButtonClicked' }
  | { type: 'screenshotResult'; requestId: string; data: string }
  | { type: 'screenshotError'; requestId: string; message: string }
  | { type: 'renderViewResult'; requestId: string; data: string }
  | { type: 'renderViewError'; requestId: string; message: string }
  | { type: 'massPropertiesRequest'; requestId: string; entityId: string | null }
  | { type: 'clashCheckRequest'; requestId: string; partA: string; partB: string; minClearance?: number }
  | { type: 'clashCheckAllRequest'; requestId: string; maxPairs?: number; maxBooleans?: number; minClearance?: number }
  | { type: 'interfacesRequest'; requestId: string; tolerance: number; maxFacePairs?: number }
  | { type: 'macroRun'; name: string; parameters: Record<string, string> }
  | { type: 'macroSaveCurrent' }
  | { type: 'macroDelete'; name: string }
  | { type: 'entityFactsRequest'; requestId: string; entityId: string }
  | { type: 'resolveSelectorRequest'; requestId: string; query: SelectorQuery }
  | { type: 'selectEntitiesRequest'; requestId: string; entityId: string; mode: 'grow' | 'similar'; maxAngleDeg?: number }
  | { type: 'selectorSynthesizeRequest'; requestId: string; op: number; role: string; entityIds: string[] }
  | { type: 'measureExactRequest'; requestId: string; kind: ExactMeasureKind; entityIdA: string; entityIdB?: string }
  | { type: 'meshHealRequest'; requestId: string; autoDecimate?: boolean }
  | { type: 'brepHealthRequest'; requestId: string; selfIntersection: boolean }
  | { type: 'rebuildBrepButtonClicked' }
  | ({ type: 'surfaceToolRequest'; requestId: string }
      & ({ tool: 'projectToCad'; maxDistance: number }
       | { tool: 'prismLayers'; targetSize: number; firstHeight: number; numLayers: number; growth: number; reverse: boolean }))
  | { type: 'bomRequest'; requestId: string }
  | { type: 'holeTableRequest'; requestId: string }
  | { type: 'blendSizeRequest'; requestId: string; index: number }   // find a size at which the failed fillet or chamfer builds; `index` is in the full history
  | { type: 'fitRegionRequest'; requestId: string; point: [number, number, number] }
  | { type: 'primitiveRecognizeRequest'; requestId: string }
  | { type: 'passagesRequest'; requestId: string; targetCells: number }
  | { type: 'smallFeaturesRequest'; requestId: string; sizeMax?: number }
  | { type: 'featureSizesRequest'; requestId: string; entity: 'edge' | 'face' | 'solid' }
  | { type: 'hexReadinessRequest'; requestId: string }
  | { type: 'printabilityRequest'; requestId: string; process?: string; plate?: string; up: Axis; overhangLimitDeg?: number; stl?: string }
  | { type: 'wallFitRequest'; requestId: string; totalHeight: number; stl?: string }
  | { type: 'meshDeviationRequest'; requestId: string; tolerance: number; options: MeshOptions; stl?: string }
  | { type: 'decomposeExportClicked' }
  | { type: 'decomposeSaveMacroClicked' }
  | { type: 'colorFieldRequest'; requestId: string; field: string; kind: 'point' | 'cell' }
  | { type: 'standardPartsSearchRequest'; requestId: string; q: string; page?: number }
  | { type: 'standardPartsInsertRequest'; requestId: string; id: string; suggestedName: string }
  | { type: 'standardPartsThumbsRequest'; searchId: string; ids: string[] }
  | { type: 'importSvgRequest' }
  | { type: 'importDxfRequest' }
  | { type: 'exportDxfRequest' }
  | { type: 'exportDrawingRequest' }
  | { type: 'exportSheetRequest' }
  | { type: 'meshioOpsRequest'; requestId: string; ops: MeshioOpSpec[] }
  | { type: 'remeshRequest'; requestId: string; source: 'file' | 'generated'; options: object; meshOptions: MeshOptions; stl?: string }
  | { type: 'opPreviewRequest'; requestId: string; op: EditOp }
  | { type: 'sketchFromFaceRequest'; face: string; dimensions: boolean }
  | { type: 'sketchUseEdgeRequest'; edges: string[]; planeId?: string }
  | { type: 'sketchTrimExtendRequest'; action: 'trim' | 'extend'; targetOp: number; cutterOps: number[]; end: 'start' | 'end' }
  | { type: 'sketchDimensionRequest'; request: SketchDimensionRequest }
```
### `partsChanged`

Sent whenever the user mutates parts (create / rename / recolour / delete / assign / remove entity). The host debounces these (~500 ms) and writes the full part list to the `<model>.parts.json` sidecar via `writeParts()`. The CAD file itself is never written — only the sidecar.

```json
{ "type": "partsChanged", "parts": [ { "name": "Inlet", "color": "#e6194b", "volumes": ["solid-0"], "surfaces": [], "lines": [], "points": [] } ] }
```

### `layers`

(Host → webview detail documented in this section for historical reasons — see the `HostToWebview` union above.) Sent after geometry, once the host has read the layers sidecar (`<model>.layers.json`) — same timing/role as `parts`/`annotations`. Carries the saved layers (empty array when no sidecar exists — the default layer is implicit until the first real layer is created). The webview loads them into `LayersModel` (silent `load()`, no `onChange` echo — hydrating from disk must not post straight back as a write) and renders the Layers panel. `nextId` is the allocation counter the sidecar persists, adopted by the webview so a created layer never recycles a deleted id.

Also sent when `<model>.layers.json` changes externally, via the same content-compared watcher every other sidecar uses — and resent by a rebind after a topology-changing edit, since layer membership (an `EntityIdBag` like Parts) is rematched geometrically on the same pass.

```json
{ "type": "layers", "layers": [ { "id": "layer-0", "name": "Default", "color": "#b8b8b8", "visible": true, "locked": false, "volumes": [], "surfaces": ["face-3"], "lines": [], "points": [] } ], "nextId": 1 }
```

### `layersChanged`

Sent whenever the user mutates layers (create / rename / recolour / visibility / lock / assign / remove entity / delete). Same debounce (~500 ms, its own timer) and same never-writes-the-CAD-file rule as `partsChanged` — the host writes the full layer list to `<model>.layers.json` via `writeLayers()`.

```json
{ "type": "layersChanged", "layers": [ { "id": "layer-1", "name": "Dims", "color": "#ff0000", "visible": false, "locked": true, "volumes": [], "surfaces": [], "lines": [], "points": [] } ], "nextId": 2 }
```

### `planes`

(Host → webview detail documented in this section for historical reasons — see the `HostToWebview` union above.) Sent after geometry, once the host has read the construction-planes sidecar (`<model>.planes.json`) — same timing/role as `parts`/`annotations` (roadmap "A named, persisted construction-plane entity", Phase 3 closed). Carries the saved planes (empty array when no sidecar exists). The webview loads them into `PlanesModel` (silent `load()`, no `onChange` echo — hydrating from disk must not post straight back as a write) and renders the Planes group in the view-controls panel.

Also sent when `<model>.planes.json` changes externally, via the same content-compared watcher every other sidecar uses. Unlike `parts`/`annotations` it is **never** resent by a rebind: a `ConstructionPlane` stores resolved vectors, not entity ids, so a topology-changing op leaves it untouched by design.

```json
{ "type": "planes", "planes": [ { "id": "plane-0", "name": "Top datum", "point": [0, 0, 10], "normal": [0, 0, 1], "derivedFrom": "face-12" } ] }
```

### `annotationsChanged`

Sent whenever the user pins a new measurement (📌) or deletes/renames one from the "Saved" list. Same debounce (~500 ms, its own timer) and same never-writes-the-CAD-file rule as `partsChanged` — the host writes the full annotation list to `<model>.annotations.json` via `writeAnnotations()`.

```json
{ "type": "annotationsChanged", "annotations": [ { "id": "ann-1234567890-1", "tool": "radius", "text": "R = 4 mm", "anchorPoint": [4, 0, 0], "linePoints": [], "volumes": [], "surfaces": [], "lines": ["edge-3"], "points": [] } ] }
```

### `planesChanged`

Sent whenever the user saves the current clip plane, enters one numerically, or renames/deletes one from the Planes list. Same debounce (~500 ms, its own timer) and same never-writes-the-CAD-file rule as `partsChanged` — the host writes the full list to `<model>.planes.json` via `writePlanes()`.

```json
{ "type": "planesChanged", "planes": [ { "id": "plane-0", "name": "Top datum", "point": [0, 0, 10], "normal": [0, 0, 1] } ] }
```

### `scadParams` / `scadOverrides` / `scadApplyOverrides`

OpenSCAD Customizer (roadmap "OpenSCAD Customizer panel in the viewer"), `.scad` sources only. `scadParams` / `scadOverrides` are host → webview hydration (documented here beside their `scadApplyOverrides` counterpart — see the `HostToWebview` union above); `scadParams` carries the host-parsed Customizer parameters (the same `parseScadParameters` `list_scad_parameters` uses — name, type, default, group, description, range/options, line), sent on `ready` and whenever the source file changes externally. `scadOverrides` carries the persisted overrides from `<model>.scad-params.json` (empty when no sidecar exists), sent on `ready` and whenever that sidecar changes externally — silent hydration, never echoed back. `scadApplyOverrides` goes the other way: the panel's current field values on **Apply** (or `{}` on **Reset**). The host validates with `validateScadOverrides` (unknown names and wrong types dropped with a warning, out-of-range applied with a note — the `convert_scad` rule), persists the validated set, and reloads the geometry with the values as `-D` overrides. The source file is never written.

```json
{ "type": "scadParams", "params": [{ "name": "width", "kind": "number", "default": 40, "group": "Dimensions", "hidden": false, "line": 3, "min": 10, "max": 100 }] }
{ "type": "scadOverrides", "overrides": { "width": 60 } }
{ "type": "scadApplyOverrides", "overrides": { "width": 60 } }
```

### `historyState`

Whether undo and redo are possible and which op each would affect, so an embedder can enable and label its own Undo / Redo. `undoLabel` is the last applied op's label (or description) and is absent when `canUndo` is false; `redoLabel` is the next op a redo would re-apply and is absent when `canRedo` is false. `canUndo` is false when every applied op is inside the save point. Sent after the Edits UI renders, and only when one of the four values changed.

```json
{ "type": "historyState", "canUndo": true, "canRedo": false, "undoLabel": "Fillet 2 edges" }
```

### `editsChanged`

Sent whenever the user mutates the edit op-stack (apply / undo / redo / clear) **or the parametric variables** (add / rename / change expression / delete — which re-resolves every op's `exprs` and so changes the displayed geometry). Carries the full ordered op-list plus the full variables list. The ops arrive **already resolved** against the variables (the webview resolves on read — see `src/editVariables.ts` `resolveEditOps`), so the host never evaluates expressions at runtime; the numeric fields are the current values and `exprs` rides along for persistence. The host debounces these (~500 ms, on a separate timer from `partsChanged`) and writes both to the `<model>.edits.json` sidecar via `writeEdits()`. For B-rep sources the host also re-tessellates immediately with the new ops and pushes a fresh `geometry` + `tree`; for mesh sources the webview has already replayed the ops locally, so the host only persists. The CAD file is never written — only the sidecar. See [`EditOp`](#editop) for op shapes.

```json
{
  "type": "editsChanged",
  "ops": [ { "op": "translate", "targets": ["solid-0"], "vec": [10, 0, 0], "exprs": { "vec[0]": "L/2" } } ],
  "variables": [ { "name": "L", "expr": "20", "value": 20 } ]
}
```

`indexMap` (optional) comes with a change that moved ops or abandoned undone ones: `indexMap[old]` is an op's new index, or -1 when it is gone, and an index past its end is gone too. The host's sketch constraints follow it. Undo, redo and a plain append send none.

`configurations` (optional) and `activeConfiguration` carry the [design table](./file-formats.md#configurations-design-table): named sparse variable overrides and the applied one (`null` = the plain variables). The `ops` are resolved against the **active configuration's overlay** (webview `evaluateEffective`), while `variables` stay the base list, so picking a Config Table row posts a new `editsChanged` and the stored `exprs` never change. The host keeps both in memory and writes them with the ops; a host `edits` message carries them back the same way, and a message that omits them leaves the host's current set alone.

### `exportVariables`

Webview → host. Parameters table ▸ **CSV… / JSON…**: the webview serialises the current variables (`serializeVariablesCsv` / `serializeVariablesJson`, `src/editVariables.ts`) and the host only prompts for a path and writes the text (capped at 1 MB). Import is webview-only: the file is read in the page and parsed by the same module, so it needs no message.

```json
{ "type": "exportVariables", "format": "csv", "text": "Name,Expression,Comment\nL,20,length\n" }
```

### `viewChanged`

Sent whenever the user changes the view — camera orbit/pan/zoom/dolly (drag or the stepped toolbar buttons), Fit/Reset, the orientation gizmo, the Ortho/Persp toggle, a Display mode button, the clip axis/offset/toggle, **or the split-view layout picker / any per-pane camera move** (Phase 2). Carries the full current `ViewState`, gathered fresh at save time (`viewer.getViewDirection()`/`getCameraUp()`/`isOrthographic()`/`getDisplayMode()` plus the clip controls' closure, **and `getPaneLayout()`/`getPaneViewStates()` when the layout isn't `"1x1"`**). The host debounces these (~500 ms, on its own timer separate from parts/edits/mesh) and writes `<model>.view.json` via `writeViewState()` — Phase 2's `layout`+`panes` ride as top-level siblings of `view` in the file, see [File Formats](./file-formats.md). **Not** sent merely from opening a document, including the initial default-isometric framing or a persisted-state restoration — `main.ts` gates on its own `hasAppliedInitialView` flag, becoming true only after that one-time initial application completes, mirroring `syncMeshSizeSeed()`'s `load()`-not-`update()` "opening ≠ a user change" convention for mesh options. The CAD file is never written — only the sidecar. See [`ViewState`](#viewstate).

```json
{ "type": "viewChanged", "view": { "viewDirection": [0, 0, 1], "cameraUp": [0, 1, 0], "orthographic": true, "displayMode": "xray", "clip": { "axis": "z", "offsetFrac": -0.1 }, "layout": "1x2", "panes": [{ "viewDirection": [1, 0, 0], "cameraUp": [0, 1, 0], "orthographic": false }, { "viewDirection": [0, 1, 0], "cameraUp": [0, 0, 1], "orthographic": true }] } }
```

### `setCamerasLinked`

Toggles the provider-level linked-cameras flag (roadmap "Split view", Phase 3). Clicking the View ▾ "Link cameras across tabs" checkbox (`#link-cameras`, `role="menuitemcheckbox"`) flips optimistically then posts this; authoritative state comes back via `camerasLinked` (last host write wins).

```json
{ "type": "setCamerasLinked", "enabled": true }
```

### `meshingChanged`

Sent whenever the user changes a mesh-options form control in the FE Mesh panel. Carries the full current `MeshOptions`. The host debounces these (~500 ms, on its own timer separate from parts/edits) and writes **two** files on the same tick: `<model>.mesh.json` via `writeMeshOptions()` and the regenerated `<model>.geo` script via `writeGeoScript()`. Neither generating nor changing options re-runs GMSH by itself — that only happens on `meshingGenerate`/`meshingExport`. See [GMSH Integration](./gmsh-integration.md).

```json
{ "type": "meshingChanged", "options": { "dimension": 3, "sizeMin": 0, "sizeMax": 1e22, "algorithm2D": 6, "algorithm3D": 1, "elementOrder": 1, "optimize": true, "stlAngle": 40 } }
```

### `meshSweepRequest`

Sent by the FE Mesh panel's **Refinement sweep ▸ Run sweep**. `sizes` (mm, at most 8, each finite and positive) are parsed and validated in the webview with the same `parseSweepSizes`/`validateSweepSizes` the host re-checks. `options` is the panel's current `MeshOptions` (its own `sizeMin`/`sizeMax` are ignored — each run sets both). `stl` carries the displayed mesh for a mesh-format document, as `meshingGenerate` does. `writeOutputs: true` makes the host ask for a folder and write one `.msh` per run. Runs under the document's meshing job, so the sweep section's own **Cancel** stops it (see `meshingCancel`). The host replies with `meshSweepResult` or `meshSweepError`.

```json
{ "type": "meshSweepRequest", "requestId": "1234-0.56", "sizes": [4, 2, 1], "options": { "dimension": 3, "sizeMin": 0, "sizeMax": 4 } }
```

### `meshingGenerate`

The webview includes a new `requestId` for each Generate or Export action. While the request is active, the panel offers Cancel; the host cancels only the active or queued work owned by that document and request. `meshingCancel` carries that same identity.

A refinement sweep carries its own `requestId` too, and the sweep section's **Cancel** button posts the same `meshingCancel` message with that id — the sweep reuses this existing round trip rather than a second cancellation channel. Because the loop is multi-run, one `meshingCancel` stops it *between* runs as well as during one; the host replies with `meshSweepResult` carrying `cancelled: true` and the rows that completed, not with `meshSweepError`.

Sent when the user clicks **▶ Generate** in the FE Mesh panel. Carries the current `MeshOptions` and, for a mesh-format document only, a base64 `stl` field — a fresh snapshot of the currently displayed `THREE.Object3D`, serialized in the webview via the same `exportModel(..., "stl")` helper Export already uses (the host has no B-rep to re-export for a mesh-sourced document, so it has no other way to obtain triangulated geometry for GMSH). B-rep documents omit `stl`; the host re-exports the live OCCT shape to STEP itself. The host replies with `meshingResult` or `meshingError`.

```json
{ "type": "meshingGenerate", "requestId": "mesh-request-1", "options": { "dimension": 3, "sizeMin": 0, "sizeMax": 1e22, "algorithm2D": 6, "algorithm3D": 1, "elementOrder": 1, "optimize": true, "stlAngle": 40 } }
```

### `meshingExport`

Sent when the user picks a format in the FE Mesh panel's export `<select>` and clicks **📤 Export**. `target` is a `MeshExportFormatId` (see `src/meshExportFormats.ts`'s `MESH_EXPORT_FORMATS` registry, the single source of truth shared by the host and the webview's `<select>` — `"mdpaElements"` is listed first and is therefore the default-selected format) selecting which output to write: `"msh"` runs `generateMesh` and saves the raw `.msh` text; `"geoUnrolled"` calls `exportGeoUnrolled` and saves the `.geo_unrolled` text (handling its XAO companion, see below); `"mdpaElements"`/`"mdpaGeometries"` run `exportMdpa`, a hand-written Kratos MDPA serializer with no `gmsh.write()` involved at all (see `doc/gmsh-integration.md`'s "Kratos MDPA" section); every other id (`"msh2"`, `"vtk"`, `"unv"`, `"inp"`, `"bdf"`, `"su2"`, `"mesh"`, `"stl"`, `"diff"`, `"off"`) runs `exportMeshFormat`, a generic mesh-then-`gmsh.write()` for whatever other Gmsh output formats this WASM build actually supports (confirmed by probing every format Gmsh's writer table recognizes — see `doc/gmsh-integration.md`). Same `options`/optional `stl` payload as `meshingGenerate`, plus an optional `unit` (`DisplayUnit`, default `"mm"`) from the panel's `#meshing-export-unit` `<select>` — a REAL geometric scale applied to the geometry before Gmsh ever sees it (B-rep sources via `exportBRep`'s `scaleFactor`, mesh-format sources via the new `scaleStlBytes`), with `MeshOptions.sizeMin`/`sizeMax` and any per-part `meshSize` proportionally rescaled to match (`scaleMeshOptionsForUnit`/ `scalePartsMeshSizeForUnit`, `src/meshOptions.ts`) — see AGENTS.md's Meshing section for the full write-up. `unit` is scoped to this message only: `meshingGenerate` always meshes at native mm, since its overlay is display-only with no exported file whose numbers need to mean anything externally. The host prompts a save dialog (reusing the same `promptSaveAndWrite` helper Export uses) and writes the result directly — there is no `meshingResult` reply for this message; failures post the general `error` message instead of `meshingError`. With `options.mdpaRanks` ≥ 2 an MDPA target asks for one save-dialog stem and writes `<stem>_<rank>.mdpa` per rank plus `<stem>.partition.json` beside it (existing siblings are confirmed first); the message shape is unchanged. See [Partitioned MDPA](./gmsh-integration.md#partitioned-mdpa).

```json
{ "type": "meshingExport", "requestId": "mesh-request-2", "target": "geoUnrolled", "options": { "dimension": 3, "sizeMin": 0, "sizeMax": 1e22, "algorithm2D": 6, "algorithm3D": 1, "elementOrder": 1, "optimize": true, "stlAngle": 40 }, "unit": "in" }
```

### `meshingPresets` / `meshPresetApply` / `meshPresetSaveCurrent` / `meshPresetDelete`

Reusable meshing presets (roadmap Tier 1 "Reusable meshing presets") — named, shareable `MeshOptions` bundles with explicit authored units and a pinned engine, covering global options only (Part sizing/entity assignments stay in the document). `meshingPresets` is sent unprompted on `ready` and after every preset save/delete (the `macros` message precedent), listing the merged user + bundled-starter library as `MeshPresetSummary[]` (`{name, description, unit, engine, readOnly?}` — bundled starters are `readOnly`, appliable but not deletable). The panel renders them into its "Saved presets" picker via `renderPresets()`. `meshPresetApply` names one; the host resolves the merged library itself (caller file first, then bundled), converts sizes into mm via `effectivePresetOptions` (`src/meshPresets.ts`), writes `.mesh.json` (+ regenerated `.geo`), and re-posts `meshingOptions` so the panel re-renders — settings only, never a generate. `meshPresetSaveCurrent` records the current mm-native options (the host prompts for a name; a dismissed prompt is a quiet no-op). Success/failure surface through the generic `status`/`error` messages — no requestId round trip is needed since the host owns each flow end to end (the `promoteToBrepButtonClicked` precedent).

```json
{ "type": "meshingPresets", "presets": [{ "name": "balanced", "description": null, "unit": "mm", "engine": "gmsh" }] }
{ "type": "meshPresetApply", "name": "balanced" }
```

### `ready`

Sent by the webview when its JavaScript has fully initialized (at the end of `main.ts`). The host waits for this before sending any geometry or URL. This handshake ensures the message listener is registered before messages arrive.

```json
{ "type": "ready" }
```

### `log`

Sent by the webview for diagnostic messages. The host writes them to the VS Code output channel (if one is wired up).

```json
{ "type": "log", "message": "Model loaded: 3 solids, 47,000 triangles" }
```

### `openFile`

Sent when the user picks **File ▸ Open…** in the top menu bar. The host shows an open dialog (filtered to the supported CAD/mesh extensions) and hands the chosen file to this custom editor via `vscode.openWith`. The same action backs the `cad-preview.open` command (Ctrl+O). Nothing is sent back to the webview.

```json
{ "type": "openFile" }
```

### `openPath`

Sent when a file is dropped onto the viewer canvas AND the browser `File` object exposed a real filesystem path (`file.path` — a legacy Electron extension to the standard `File` object, not guaranteed present in every VS Code/Electron version). The host opens it the same way `openFile` does (`vscode.openWith`), just from an already-known path instead of a fresh dialog. **Fallback**: when no path is exposed on drop, the webview posts the plain `openFile` message instead (opens the normal dialog) — drag-and-drop degrades to "just opens a dialog" rather than silently failing.

```json
{ "type": "openPath", "path": "/home/user/models/bull.stp" }
```

### `saveSidecars`

Sent when the user picks **File ▸ Save** in the top menu bar. This forces an immediate flush of the `<model>.parts.json` / `<model>.annotations.json` / `<model>.edits.json` / `<model>.mesh.json` (+ `.geo`) sidecars, bypassing the ~500 ms autosave debounce, and replies with a `status` message (`"Saved"`) on success or `error` on failure — sidecars only, never the CAD source itself. The same action backs the `cad-preview.save` command (palette only, unbound — Ctrl+S is the platform save, which bakes the op tail via `saveCustomDocument`).

```json
{ "type": "saveSidecars" }
```

### `exportRequest`

Sent when the user picks **File ▸ Save As… / Export…** in the top menu bar (or triggers the `cad-preview.saveAs` / `cad-preview.export` command / Ctrl+Shift+S / Ctrl+E). The host computes the compatible target formats for the open document (`exportTargetsFor()` in `src/exportTargets.ts`), shows a quick-pick and a save dialog, then either writes the file itself (B-rep targets) or follows up with `exportMesh` (mesh targets).

```json
{ "type": "exportRequest" }
```

### `exportSvgRequest`

Sent when the user picks **File ▸ Export Silhouette SVG…** in the top menu bar (or triggers the `cad-preview.exportSvg` command — no keybinding). **No `requestId`, and no result message**, like `promoteToBrepButtonClicked` and unlike `exportRequest`: the host owns the entire flow from here — a view quick-pick (**Current view**, taken from the `viewChanged`-tracked `ViewState` the host already holds for the `.view.json` sidecar, then FRONT/BACK/TOP/BOTTOM/LEFT/RIGHT/ISO), the existing export-unit quick-pick, a save dialog, and finally `exportSvgSilhouette` in the kernel worker — so there is nothing to correlate and nothing for the webview to compute. Success, failure, and any per-export warnings all come back through the plain, already-existing generic `status` / `error` messages.

Escape on the *view* pick cancels the export outright (it's the primary choice); Escape on the *unit* pick still exports at native mm, matching `exportRequest`'s own convention. A source that is neither B-rep nor STL/OBJ/PLY/glTF (i.e. a meshio-only format) is rejected with an `error` message before any dialog appears.

Deliberately **not** folded into `exportRequest`: an `"svg"` member of `CadFormat` would ripple through `EXPORT_EXTENSION`/`EXPORT_LABEL`/`exportTargetsFor()`/`fileRouter.ts` and, worst, into `package.json`'s `customEditors.selector` — which would make VS Code try to open `.svg` files in the 3D viewer, colliding head-on with **Import SVG…**.

```json
{ "type": "exportSvgRequest" }
```

### `reportIssueRequest`

Sent by **File ▸ Report Issue…** (`#menu-report-issue`), by the **Report…** button beside a ⚠ history row, and by the **Report issue…** button that appears next to a kernel-crash / watchdog-timeout error in the status line. No `requestId` and no result message: the host opens the redacted draft in an untitled tab and, only on **Open on GitHub**, hands the prefilled URL to the browser (the same flow as the `cad-preview.reportIssue` command).

- `opIndex?` — full-history index of the op the draft is about (the ⚠ row's own index). Omitted = the first op that did not apply.
- `error?` — a message to include (the kernel-crash text); redacted by `buildIssueDraft` like every other field.

```json
{ "type": "reportIssueRequest", "opIndex": 3 }
```

### `exportDxfRequest`

The DXF sibling of `exportSvgRequest`, sent by **File ▸ Export Silhouette DXF…** (`#menu-export-dxf`) or the `cad-preview.exportDxf` command: the identical host-owned flow (view pick → unit pick → save dialog → kernel-worker `exportSvgSilhouette` call), differing only in the serializer used and the save-dialog filter/default extension (`.dxf`). Same no-`requestId`/no-result-message shape, same generic `status`/`error` feedback.

```json
{ "type": "exportDxfRequest" }
```

### `exportDrawingRequest`

The hidden-line-removal sibling of `exportSvgRequest`/`exportDxfRequest`, sent by **File ▸ Export Technical Drawing…** (`#menu-export-drawing`) or the `cad-preview.exportDrawing` command. Identical host-owned flow and message shape, differing only in `hiddenLines: true` on the `exportSvgSilhouette` call (SVG output; occluded edges dashed).

```json
{ "type": "exportDrawingRequest" }
```

### `exportSheetRequest`

Sent by **File ▸ Export Drawing Sheet…** (`#menu-export-sheet`) or the `cad-preview.exportSheet` command — the multi-view counterpart of the three single-view drawing exports above (roadmap "Multi-view sheet layout"). Same **no `requestId`, no result message** shape: the host owns a *format* quick-pick (SVG/DXF), a *paper size* quick-pick (Fit / A4 / A3 / A2 / A1 / A0 — Escape on either cancels), a save dialog, and finally the kernel-worker `exportDrawingSheet` call with the default four views (front/top/right/iso) at first-angle projection. **Deliberately no unit quick-pick, unlike the other three drawing exports** — a sheet's scale ratio is a real drawn-to-actual relationship in millimetres, and a coordinate-unit conversion would make it lie. Success, per-view counts, and warnings all come back through the plain `status`/`error` messages.

```json
{ "type": "exportSheetRequest" }
```

### `exportResult` / `exportError`

Sent in reply to `exportMesh`. `data` is base64 when `binary` is `true`, plain text otherwise — the same convention as `EncodedMesh`'s buffers, just generalized to a whole file. The host correlates the reply to its pending request via `requestId` and writes the decoded bytes to the path chosen in the save dialog.

```json
{ "type": "exportResult", "requestId": "1234-0.56", "data": "AAAA...", "binary": true }
```

```json
{ "type": "exportError", "requestId": "1234-0.56", "message": "No model loaded" }
```

### `screenshotButtonClicked`

Sent when the toolbar's **📷 Screenshot** button is clicked — the webview-initiated trigger for the same `handleScreenshot` flow the `cad-preview.screenshot` command drives, so there is exactly one code path regardless of trigger surface. The host prompts a save dialog and follows up with `screenshotRequest`.

```json
{ "type": "screenshotButtonClicked" }
```

### `recordTurntable`

Sent by the View ▾ presentation-recording menu items (**Record turntable…**, **Record explode…**, **Record configuration sweep…**) — roadmap "Presentation captures". The webview captures the WebGL canvas via `canvas.captureStream(30)` + `MediaRecorder` (VP9 WebM, MP4 fallback), base64-encodes the movie and posts it with `kind` (optional; defaults to `"turntable"`). The host only opens a Save dialog (default `<model>-turntable.webm` / `<model>-explode.webm` / `<model>-config-sweep.webm`), refuses to overwrite the source and writes the bytes; success/failure come back through the generic `status` message. Explode recordings animate the existing preview and reset it afterwards (no edit op); configuration sweeps step through Base + each named configuration (waiting for the host's `geometry` after each `editsChanged`) and restore the originally active configuration when finished or stopped early.

### `screenshotResult` / `screenshotError`

Sent in reply to `screenshotRequest`. `data` is always base64 PNG bytes (no `binary` field — unlike `exportResult`, the format is never anything else). Correlated to the pending save via `requestId`, same as `exportResult`.

### `promoteToBrepButtonClicked`

`mergeFacets` mirrors the panel's **Merge facets** checkbox (absent = false): promote with one planar face per near-coplanar facet (`meshFacetMerge.ts`) instead of one per triangle.

Sent when the Mesh Health panel's **Promote to B-rep…** button is clicked ("Mesh → B-rep promotion" Phase 2) — only reachable once a report shows at least one component that closed. Unlike `screenshotButtonClicked`, there is no follow-up request message: the host runs the ENTIRE flow itself (a format quick-pick over STEP/IGES/BREP, the existing export-unit quick-pick, a save dialog, then `promoteMeshToBrep`) and reports success/failure through the plain, already-existing generic `"status"`/`"error"` messages — no new result type was needed.

```json
{ "type": "promoteToBrepButtonClicked", "mergeFacets": false }
```

```json
{ "type": "screenshotResult", "requestId": "1234-0.56", "data": "iVBORw0KGgo..." }
```

```json
{ "type": "screenshotError", "requestId": "1234-0.56", "message": "No model loaded" }
```

### `repairMeshButtonClicked`

Sent when the Mesh Health panel's **Repair (robust)…** button is clicked (roadmap "Robust volumetric meshing from a skin mesh", Phase 3) — only reachable once a report shows at least one component that did NOT close (the opposite gate from `promoteToBrepButtonClicked` above — a mesh that already closes has nothing to repair). Same shape as `promoteToBrepButtonClicked`: the host runs the entire flow itself (a save dialog defaulting to `.stl`, then `repairMesh` — tetrahedralize with fTetWild, keep the resulting volume mesh's own boundary) and reports success/failure through the generic `"status"`/`"error"` messages. No format/unit quick-picks — the repaired output is always STL, at the source's native scale.

```json
{ "type": "repairMeshButtonClicked" }
```

### `fitMeshToCadButtonClicked`

Sent when the Mesh Health panel's **Fit to CAD…** button is clicked (meshio++ 17.2.0's `fitCad`) — reachable under the SAME gate as `promoteToBrepButtonClicked` (a report showing at least one component that closed), and the analytic counterpart of it: instead of sewing the triangles, it segments the surface, fits a primitive per patch and replaces them with exact faces (plus fillets/blends/chamfers/threads and freeform B-splines), sewn and checked by the OpenCASCADE linked into the full WASM artifact. Same shape as its siblings: the host runs the entire flow itself (a save dialog defaulting to `.step` — always STEP, since `fitCad` writes AP214 and takes the mesh's own coordinates, so there is no format/unit quick-pick — then `fitMeshToCad`) and reports through the generic `"status"`/`"error"` messages; the success status carries the fit's own facts (`N faces (… planes/cylinders/…), volume ratio, max deviation`), and an `valid: false` solid is reported as an ERROR while still having been written. Requires a closed, consistently wound skin — the fit's own refusal names the open edges.

```json
{ "type": "fitMeshToCadButtonClicked" }
```

### `massPropertiesRequest`

Sent when the Mass Properties panel's **Compute** button is clicked, for a B-rep source only (mesh sources never send this — see `massPropertiesResult` above). `entityId` is `null` for the whole model, or the current selection's single entity id (`solid-N` / `face-N` / `edge-N`) — the panel refuses to guess when 2+ entities are selected, showing a guidance message instead of sending a request.

```json
{ "type": "massPropertiesRequest", "requestId": "1234-0.56", "entityId": "solid-0" }
```

### `holeTableResult` / `holeTableError`

Sent in reply to `holeTableRequest` (below) — the Parts header's **Copy hole table** button, the interactive half of `generate_hole_table` (roadmap Tier 1 "Parity gaps"). `rows` is one `HoleTableRow` per (diameter, axis) group of cylindrical faces over a single host parse/replay of the current (tail) ops (`computeHoleTable`, the same pipeline function the tool drives). The webview renders `holeTableTsv(rows)` (`src/holeTable.ts`) and copies it, so the clipboard text equals the tool's `table`. **B-rep sources only**; the host answers `holeTableError` otherwise. No Parts are needed.

```json
{ "type": "holeTableResult", "requestId": "1234-0.56", "rows": [{ "radius": 2.5, "diameter": 5, "axis": [0, 0, 1], "count": 1, "faceIds": ["face-40"], "solidIds": ["solid-0"], "nearest": { "designation": "M6", "standard": "iso-metric-coarse", "column": "tapDrill", "delta": 0 } }], "warnings": [] }
```

### `blendSizeRequest` and `blendSizeResult`

When an outcome carries `sizeFault` (a fillet or chamfer that failed, or left a faulty solid, because of its size), the webview asks once for a size that works. The host tries smaller sizes on a copy for up to four seconds and answers with `found`: `size` (the largest that built, absent when none did), `size2` when the operation has a second size, `failingEdges`, `trials`, and `stopped` when the time ran out first. `found` is absent when the search itself failed. Nothing is changed; the history row offers the size.

```json
{ "type": "blendSizeRequest", "requestId": "bs-1", "index": 3 }
{ "type": "blendSizeResult", "requestId": "bs-1", "found": { "size": 9.96, "failingEdges": ["edge-12"], "trials": 10 } }
```

### `holeTableRequest`

Sent when the Parts header's **Copy hole table** button is clicked — enabled for any B-rep source (disabled with a tooltip on mesh sources). No parameters beyond `requestId`.

```json
{ "type": "holeTableRequest", "requestId": "1234-0.56" }
```

### `bomRequest`

Sent when the Parts section's **Copy BOM** button is clicked — only enabled for a B-rep source with ≥1 part (mesh sources and empty part lists keep the button disabled with an explanatory tooltip, mirroring `generate_bom`'s own MCP-tool gate; see `bomResult`/`bomError` above). No parameters beyond `requestId` — the host reads the sidecar Parts and replays the current (tail) ops itself.

```json
{ "type": "bomRequest", "requestId": "1234-0.56" }
```

### `clashCheckRequest` / `clashCheckAllRequest`

Sent when the Clash panel's **Check** / **Check all** button is clicked, for a B-rep source only (mesh sources never send these — the section is hidden). `clashCheckRequest` names two Parts (`partA`/`partB` — the panel refuses identical picks with a guidance message instead of sending); `clashCheckAllRequest` names none (every Part with volumes) plus optional `maxPairs`/`maxBooleans` work-budget caps. Both take an optional `minClearance` (mm, finite and ≥ 0; the panel's Clearance field, omitted when empty): non-overlapping pairs then come back with `clearance`, `witnessA`/`witnessB` and `withinClearance`, which the panel renders as a near-miss row (gap in the display unit; "within limit" when `withinClearance`). A pair the pre-filter proved farther than the limit carries `withinClearance: false` and no `clearance`.


### `interfacesRequest` / `interfacesResult` / `interfacesError`

Sent by the Clash panel's **Find interfaces** button for a B-rep source: `interfacesRequest` carries `tolerance` (face-to-face gap in mm, finite and ≥ 0) and optional `maxFacePairs`. The host reads every Part with assigned solids and runs `findInterfaces`; `interfacesResult` carries the `InterfaceReport` (classified `coincident-area`/`line`/`point-graze`/`near` pairs with `faceA`/`faceB`/`gap`/`contactArea`/witnesses/`normalDot`, per-kind counts, face-pair budget facts and warnings) plus `parts`, the group names indexed by each pair's `groupA`/`groupB`. A stale `requestId` reply is ignored. Row **Create Parts** is webview-side: it adds two Parts through `PartsModel.createMany` with `contact-primary`/`contact-secondary` roles on the two faces and posts `partsChanged`.
### `measureExactRequest`

Sent when the Measure panel's **⟳ Exact** button is clicked, for a B-rep source only (mesh sources never send this — the button never appears; see `measureExactResult` above). `kind` mirrors the current measurement tool (`"distance"`/`"edgeLength"`/`"radius"` — never `"angle"`, which has no button at all); `entityIdA`/`entityIdB` are the completed measurement's picked entity ids (`entityIdB` only for `kind: "distance"`).

```json
{ "type": "measureExactRequest", "requestId": "1234-0.56", "kind": "distance", "entityIdA": "solid-0", "entityIdB": "solid-1" }
```

### `meshHealRequest`

Sent when the Mesh Health panel's **Check Healability** button is clicked — only reachable for a native `.stl`/`.obj`/`.ply`/`.gltf`/`.glb` file on disk (a meshio-converted document hides the panel entirely, mirroring `check_mesh_health`'s own MCP-tool gate; see `meshHealResult`/`meshHealError` above). No parameters beyond `requestId` — the host re-reads the currently-open document's own bytes.

### `opPreviewRequest`

Sent whenever a field in the open Edits-panel op form changes (and once when the form opens, from its default values) — roadmap "Live operation preview", closed. Debounced ~250 ms webview-side; only the latest draft ever runs. `op` is the **fully-built** draft edit op, produced by the exact same builder function the form's Apply button uses — so preview and commit share one mapping and can never disagree. The host replays `[...currentOps, op]` speculatively (see `opPreviewResult` above). Never posted for mesh sources (client-side preview), for the Explode form (which keeps its own dedicated slider preview), or while any expression field currently fails to evaluate (the preview skips silently rather than flashing the Apply-time inline error).

```json
{ "type": "opPreviewRequest", "requestId": "1234-0.56", "op": { "op": "addBox", "center": [0, 0, 0], "size": [10, 10, 10] } }
```

```json
{ "type": "meshHealRequest", "requestId": "1234-0.56" }
```

### `meshDiagnoseRequest` / `meshRepairRequest`

Sent by the **Repair Mesh** panel (`src/webview/repairPanel.ts`, the first sidebar section for a host-parseable mesh source — STL/OBJ/PLY/glTF/Collada/AMF/USD/VRML/FBX). `meshDiagnoseRequest` runs automatically when a mesh opens and on **Check the mesh again**; the host replies with `meshDiagnoseResult` (a `MeshDiagnosis` with verdict `clean | repairable | defective`, triangle/component counts, watertight flag, and defect rows each carrying up to 200 marker xyz triples) or `meshDiagnoseError`. `meshRepairRequest` carries optional `MeshRepairOptions` (`closeLargeHoles`, `resolveSelfIntersections`, `removeIslands`, `fillStyle`, `fallback`, `weldTolerance`). The host opens a save dialog first (a dismissed dialog replies with `meshRepairCancelled` and runs nothing), runs meshio++ 22's `repairLadder`, writes a **new** STL (never overwriting the source), and replies with `meshRepairResult` (before/after diagnoses, step summaries, `fullyRepaired`, `savedTo`, warnings) or `meshRepairError`.

```json
{ "type": "meshDiagnoseRequest", "requestId": "1234-0.56" }
{ "type": "meshRepairRequest", "requestId": "1234-0.57", "options": { "fallback": "none" } }
```

### `meshioOpsRequest`

Sent when the FE Mesh panel's Mesh-ops **Run op…** button is clicked — only reachable for a meshio++-imported source (the section hides itself for B-rep and native-mesh documents, mirroring `transform_mesh`'s own MCP-tool gate; OpenFOAM case markers are additionally refused host-side). `ops` is a one-element array of `MeshioOpSpec` (`src/meshioOps.ts`: `MeshioOpSpec`, one operation per Run, not the multi-op lists `transform_mesh` accepts. The host validates each entry, runs `runMeshioOps` against the currently-open document's own bytes (+ companions), and writes the result to a NEW file via the shared save flow — the source is never modified. Replies with `meshioOpsResult`/`meshioOpsError`, correlated via `requestId` like every other request/response pair in this file.

```json
{ "type": "meshioOpsRequest", "requestId": "1234-0.56", "ops": [{ "op": "<one of clean|decimate|smooth|subdivide|refine|agglomerate|convertCells|tetToPoly|polyToTet|optimizeVolume|adaptVolume|adapt|discretizeLevelset|untangle|prepareMetric|morph|convexHull|delaunay2d|convertCoordinates|estimateNormals|reconstructSurface|geodesicDistance|parameterize|laplacianEigenmodes|flipNormals|removeIslands|offsetSurface|thicken|hollow|clip|autoAlign|silhouette|thickness|colorize|exaggerate|filterPoints|subsamplePoints|denoiseSurface|repair|smoothField|extractSkeleton|deformFfd|deformRbf|adaptSurface|delaunay3d>" }] }
```

### `fitRegionRequest`

Sent when the Region fit panel's **Pick seed** button is armed and the user clicks a surface (the `fit_mesh_region` feature's interactive half). Like `meshHealRequest`, only reachable for a native `.stl`/`.obj`/`.ply`/`.gltf`/`.glb` file (the panel hides itself otherwise, mirroring `fit_mesh_region`'s own MCP-tool gate). `point` is the world-space hit point of that click. The host re-reads the currently-open document's own bytes and runs `fitMeshRegion` against them — see `MeshRegionFit` in [Shared Types](#shared-types) (the report also travels as the MCP `fit_mesh_region` tool's response). Replies with `fitRegionResult`/`fitRegionError`, correlated via `requestId` like every other request/response pair in this file. The pick itself is a one-shot capture via `Viewer.setFitSeedPickHandler` (`src/webview/viewer.ts`), which takes priority over `measureMode`/`selectionMode` for that single click.

```json
{ "type": "fitRegionRequest", "requestId": "1234-0.56", "point": [5, 5, 0] }
```

### `meshDeviationRequest` / `meshDeviationResult` / `meshDeviationError`

FE Mesh ▸ Deviation (roadmap "CAD-to-mesh deviation map"). `meshDeviationRequest` carries the absolute `tolerance` (mm), the current `options`, and — for a mesh source — the same `stl` payload `meshingGenerate` sends. The host generates the mesh exactly as Generate would, builds the reference (the CAD's fine tessellation for a B-rep, the raw source triangles otherwise), and runs `measureMeshDeviation`. `meshDeviationResult` carries the `DeviationReport` (forward/reverse/filtered stats, coverage, `regionFailures`, `extraneousFraction`), the boundary as per-corner `positions` (base64 Float32, 9 per triangle) with per-corner `distances` (base64 Float32 — each boundary vertex's distance to the reference), and the colour-ramp top `max`. The webview shows it through the colour-field overlay slot; a stale `requestId` is ignored.

### `passagesRequest` / `passagesResult` / `passagesError`

Sent from the Passages panel (roadmap "Narrow-gap and passage resolution preflight") — the interactive half of `analyze_passages`. B-rep sources only (the panel hides itself for mesh sources). `passagesRequest` carries `targetCells` (cells wanted across a passage); the host reads the source, the unbaked op tail, the current Parts and the stored mesh options itself and runs `analyzePassages`. `passagesResult` carries the `PassageReport` (findings narrowest first — `kind` `annular`/`slot`, `faceA`/`faceB`, exact `width`, `overlap`, `requestedSize`/`sizeSource`, estimated `cellsAcross`, `suggestedSize`, `underResolved` — plus `rejected` coaxial pairs with no axial overlap) and the `sizeMax` it compared against (`null` = unbounded). Correlated by `requestId`; a stale reply is ignored. "Apply local size" is webview-side: it creates/updates a Part named `Passage face-A/face-B` through `PartsModel`, which posts the ordinary `partsChanged`.

```json
{ "type": "passagesRequest", "requestId": "1234-0.56", "targetCells": 3 }
```

### `featureSizesRequest` / `featureSizesResult` / `featureSizesError`

Sent from the Advanced ▸ **Feature sizes** panel (the interactive half of `feature_sizes`), B-rep sources only. The host measures edge lengths, face areas or solid volumes of the edited model and answers with the `SizeHistogram` at the tool default of 20 bins per decade. Correlated by `requestId`; a stale reply is ignored. Saving a bar as a Part is a normal Parts edit.

```json
{ "type": "featureSizesRequest", "requestId": "1234-0.56", "entity": "edge" }
```

### `hexReadinessRequest` / `hexReadinessResult` / `hexReadinessError`

Sent by **Check** in a Part's Struct row (FE Mesh ▸ Part sizes), the interactive half of `check_hex_readiness`, B-rep sources only. The host checks the edited model and answers with the `HexReadiness` report: per solid `block`, `reasons`, `faultFaces`, `neighbours` and `sweep`, plus the model's `edgeGroups`. The webview keeps the Part's own solids (all of them when the Part lists none) and selects their `faultFaces`. Correlated by `requestId`; a stale reply is ignored, and an edit clears the verdict.

```json
{ "type": "hexReadinessRequest", "requestId": "1234-0.56" }
```

### `smallFeaturesRequest` / `smallFeaturesResult` / `smallFeaturesError`

Sent from the Advanced ▸ **Small features** panel (the interactive half of `find_small_features`) — B-rep sources only. `smallFeaturesRequest` carries optional `sizeMax` (omitted = bbox diagonal / 20). `smallFeaturesResult` carries the `SmallFeatureReport`: ranked `candidates` (hole/cylinder rows grouped like the hole table, torus fillets, small faces and one aggregate short-edge group) with `faceIds`/`edgeIds`/`solidIds`/`count`/`characteristicSize`/`sizeRatio`/`estimatedElements` proxy, `counts`, a `shortEdges` summary with capped edge ids, closing `thresholds`, candidate truncation counts and warnings. `smallFeaturesError` carries the message for a non-B-rep source, invalid size or kernel failure. Correlated by `requestId`; a stale reply is ignored. Hovering a row highlights its faces/edges through `renderSelection`; nothing is repaired or written.

```json
{ "type": "smallFeaturesRequest", "requestId": "1234-0.56", "sizeMax": 5 }
```

### `wallFitRequest` / `wallFitResult`

Sent by the FE Mesh panel's **Check the layers fit**. `totalHeight` is the prism layers' total height; `stl` is as for `printabilityRequest`. The reply carries either `fit` (the figures `estimate_mesh_budget` reports) or `error`. When some surface is too thin it also carries `positions` (per-corner xyz) and `values` (1 where the layers do not fit, 0 elsewhere) for the overlay.

### `printabilityRequest` / `printabilityResult` / `printabilityError`

Sent from the Printability panel (roadmap "Printability facts report") — the interactive half of `check_printability`. `printabilityRequest` carries the build direction `up` (`+X`…`-Z`, the direction the overlay shows), optional `overhangLimitDeg`, and optional bundled `process` / `plate` names (the host resolves them against `dist/process-limits/starter-limits.json`; an unknown name is a `printabilityError`). For a B-rep the host reads the source and unbaked op tail itself; for a mesh source `stl` is the webview-serialised displayed (edited) mesh, exactly as for `meshingGenerate`; the remaining display-only format (3MF) is refused by name. `printabilityResult` carries the full `PrintabilityReport` (bodies with sampled wall stats, the six orientations, `notChecked` rules, warnings) plus the overhang overlay for `up`: `positions` (base64 Float32, 9 per triangle) and `values` (base64 Float32, 3 per triangle, 1 = needs support), drawn through the colour-field overlay slot. Correlated by `requestId`; a stale reply is ignored.

```json
{ "type": "printabilityRequest", "requestId": "1234-0.56", "up": "+Z", "process": "fdm", "plate": "prusa-mk4" }
```

### `draftRequest` / `draftResult` / `draftError`

Sent from the Draft panel (roadmap "Draft and undercut analysis") — the interactive half of `check_draft`. `draftRequest` carries the pull direction `pull` (an axis name, `+X`…`-Z`), optional `minDraftDeg` and `twoSided`, and `stl` for a mesh source as for `printabilityRequest`. `draftResult` returns the `DraftReport` plus the per-corner draft angle in degrees (`positions`, 9 floats per triangle, and `values`, 3 per triangle, both base64 Float32) that the view shows through the colour-field overlay; `draftError` carries the message. A reply whose `requestId` is no longer current is ignored.

```json
{ "type": "draftRequest", "requestId": "1234-0.56", "pull": "+Z", "minDraftDeg": 2, "twoSided": false }
```

### `sketchState` / `sketchSolveRequest` / `sketchCreateRequest` / `sketchFromFaceRequest` / `sketchUseEdgeRequest` / `sketchUnderlayRequest` / `sketchTrimExtendRequest` / `sketchDimensionRequest`

The Sketch panel (roadmap "Constrained 2D sketches", Phase 1 + Phase 2 slices) — the interactive half of `solve_sketch` and `trim_extend_sketch`. `sketchState` is host → webview, posted with every edits post, after an edit-op change and after a solve: `constraints` is the edits sidecar's constraint list described by name (`{index, description}`), `report` the last PlaneGCS solve (`status`, `dof`, `fullyConstrained`, `planeMode` (`"xy"` for shared-Z sketches or `"plane"` for a derived plane-local frame on a tilted coplanar sketch), `conflicts`/`redundant`/`partiallyRedundant` constraint indices, `solveMs`; `null` until a solve runs — and cleared host-side when the ops change), `skipped` the constraints whose op/slot is unsupported (e.g. non-coplanar or collinear referenced points), `curves` the `{op, kind}` sketch curve ops (`addLine`/`addArc`/`addCircleProfile`) eligible for trim/extend, `canDraw` true for B-rep sources (reveals the **Tool**/**Plane** click-to-place and drag rows plus the reference-image underlay row), and optional `message` an error line. The panel is hidden only when `canDraw` is false and both `constraints` and `curves` are empty; with curves but no constraints it shows the trim/extend hint and disables Solve, and with constraints it lists rows plus **Solve**.

`sketchSolveRequest` (webview → host) asks the host to solve the current ops + constraints in the kernel worker; the optional `drag: {at: {op, at}, target: [x,y,z]}` is the viewer-level drag commit — it temporarily fixes that point at the target projected onto the sketch plane for this solve only and is refused for fixed/expression-bound points. A clean solve writes the numbers back into the ops (on a tilted plane along the derived frame: u = world +X projected onto the plane, v = n × u with the normal sign chosen so v points toward +Z where possible), persists the sidecar and replays (B-rep) — a conflicted solve changes nothing and names the conflicting constraints in `report.conflicts` (also posted as a status line).

`sketchCreateRequest` (webview → host) carries `{request: {tool: "point"|"line"|"circle"|"rectangle", points: [x,y,z][], plane: {origin, normal}, tolerance?}}` from the click-to-place tool. The host validates it, runs the pure `createSketchEntities` (`src/sketchCreate.ts`) to append the ops and inferred constraints (`coincident`, `horizontal`/`vertical`, `pointOnLine`, `pointOnCircle`), solves the updated constraint list, persists the edits sidecar and replays; refusals return through `sketchState.message` + status. Neither the tool nor this message is a headless MCP tool: the same document state is reachable headlessly with `apply_edit_ops` + `solve_sketch`.

`sketchFromFaceRequest` (webview → host) asks for a flat face to be redrawn. The host reads its edges in the kernel worker (`faceOutline`), plans the curves, constraints and, with `dimensions`, the variables (`src/sketchFromFace.ts`), saves the three together and replays. `sketchFromFaceResult {ops}` comes before the new `geometry`, and names the new ops so that the webview can select their edges once they are there. A refusal (a face that is not flat, or has no straight or round edge) comes back through `sketchState.message` and the status line, and nothing is saved.

`sketchUseEdgeRequest` (webview → host) carries the selected `edges` and, unless the **Plane** picker is on World XY, the `planeId`. Without it the plane is that of the sketch at the end of the list, else world XY. The host reads the edges in the kernel worker (`edgesForReference`), appends a guide curve with an `edgeRef` for each one that the sketch does not have yet, saves and replays; `sketchFromFaceResult {ops}` names the curves so that they are selected. Edges that cannot be drawn in the plane are named in the status line.

The host solves the sketches again (`LiveSketches` in `src/sketchHost.ts`) before each load when a variable or a model edge that they use has changed. New numbers go out as an `edits` post with `followed`. What could not follow is in `sketchState.message` until it can. Requests that ask about the model wait for it.

`sketchUnderlayRequest` (webview → host) carries `{requestId}`: the host opens an image picker (PNG/JPEG/WebP/SVG, 10 MB cap) and replies `sketchUnderlayResult {requestId, name, mime, dataBase64}` or `sketchUnderlayError {requestId, message}` (cancellation included). The webview decodes it into a scene-sibling, display-only underlay quad on the selected sketch plane; it is session-only and never persisted, so it has no headless counterpart.

`sketchTrimExtendRequest` (webview → host) carries `action` (`"trim"`/`"extend"`), `targetOp`, `cutterOps` and `end` (`"start"`/`"end"`): the webview maps the first-selected Line-mode sketch curve edge to `targetOp` (via `sketchEntities`) and the remaining selected curve edges to the distinct `cutterOps`; the host runs the pure intersection maths (`src/sketchTrimExtend.ts`), updates only the target op's numeric fields on success, persists the edits sidecar (keeping constraints/configurations) and replays, posting the result message as a status line, or reports the refusal through `sketchState.message`.

`sketchDimensionRequest` (webview → host) carries a `SketchDimensionRequest` (`src/sketchDimension.ts`): `kind` (`distance`/`distanceX`/`distanceY`/`radius`/`angle`), the operand refs (one sketch line → `distance` start/end, arc/circle → `radius` entity, two lines → `angle` `lineA`/`lineB`, a line and an arc/circle → `pointLineDistance` from its centre), `value` (number or expression string) and optional `variable`. The host creates/updates the document variable, adds the `expr`-bound driving constraint and solves with the resolved variable values; a clean solve persists variable, constraint and solved op numbers together and replays, while refusals/conflicts write nothing and report through `sketchState.message` + status. All sidecar-writing requests stay sidecar-only — the CAD source is never written.

```json
{ "type": "sketchSolveRequest", "drag": { "at": { "op": 0, "at": "start" }, "target": [10, 2, 0] } }
{ "type": "sketchCreateRequest", "request": { "tool": "rectangle", "points": [[0,0,0], [10,5,0]], "plane": { "origin": [0,0,0], "normal": [0,0,1] }, "tolerance": 0.2 } }
{ "type": "sketchFromFaceRequest", "face": "face-4", "dimensions": true }
{ "type": "sketchUseEdgeRequest", "edges": ["edge-5"] }
{ "type": "sketchUnderlayRequest", "requestId": "1234-0.56" }
{ "type": "sketchTrimExtendRequest", "action": "trim", "targetOp": 0, "cutterOps": [1], "end": "start" }
{ "type": "sketchDimensionRequest", "request": { "kind": "distance", "a": { "op": 0, "at": "start" }, "b": { "op": 0, "at": "end" }, "value": "2*L", "variable": "Len" } }
```

### `symmetryRequest` / `symmetryResult` / `symmetryError`

Sent by the Symmetry panel's **Check** button (B-rep sources only): `symmetryRequest` is `{requestId}`; the host runs `computeSymmetry` and replies `symmetryResult` with `{requestId, supported, reason?, volumeMm3?, centreOfMass?, planes?: [{name?, normal, point, commonRatio}]}` where each plane now carries a deterministic `name` (`Symmetry X`/`Y`/`Z` for axis-aligned normals, else `Symmetry plane N`) and `commonRatio = |common volume| / volume` facts. A failure or non-B-rep route answers `symmetryError {requestId, message}`. A stale `requestId` reply is ignored. The panel's **Cut to half** action (only offered for a plane whose ratio is ≥ 0.999) posts an ordinary `editsChanged` appending `splitByPlane keep:"positive"` and, when the next `geometry` message carries that op's bucket, creates the symmetry-role Part over the bucket's `cutFace` faces with the cumulative `symmetryFraction` (posted through `partsChanged`).

### `qualityGateRequest` / `qualityGateResult` / `qualityGateError`

Sent from the FE Mesh panel's **Quality gate** row (roadmap "meshio++ check_quality as a caller-supplied quality gate") — the interactive half of `check_mesh_quality`. The row is rendered only while a generated mesh is displayed. `qualityGateRequest` carries the caller's threshold text `require` (e.g. `scaled_jacobian >= 0.2; aspect_ratio <= 5 @ 1%`); the host keeps the MSH text of the **last mesh that panel generated** (reset at the start of each generate) and runs meshio++'s `checkQuality` over it. It replies `qualityGateError` when nothing has been generated or the text is malformed (meshio++'s own message names the unknown metric). `qualityGateResult` carries a `QualityGateResult` (`src/meshQualityGate.ts`): `passed`, `numCells`, `numInverted`, `numDegenerate`, `checks[]` (`name`, `metric`, `min`/`max`, `maxFraction`, `evaluated`, `violations`, `fraction`, `worst`, `worstCell`, `passed`, `vacuous`) and `vacuousChecks`. Facts only — the panel words `passed` as "Within / Outside your thresholds". Correlated by `requestId`; a stale reply is ignored.

```json
{ "type": "qualityGateRequest", "requestId": "1234-0.56", "require": "scaled_jacobian >= 0.2" }
```

### `brepHealthRequest`

Sent when the B-rep Health panel's **Check** button is clicked — only reachable for a STEP/IGES/BREP/CSG/SCAD source (the panel hides itself otherwise). Besides `requestId`: `selfIntersection` (boolean, always present — the panel's session-only **Self-intersection** checkbox, default off), which opts into the sampled self-intersection fact (the sampled self-intersection roadmap item). The host reads the source bytes and the unbaked tail ops itself, so the report describes the live, edited model. Answered with `brepHealthResult` / `brepHealthError`; a reply whose `requestId` is not the latest is ignored.

```json
{ "type": "brepHealthRequest", "requestId": "1234-0.56", "selfIntersection": true }
```

### `rebuildBrepButtonClicked`

Sent by the B-rep Health panel's **Rebuild valid solid…** button (B-rep sources only; the panel hides itself otherwise). The host owns the save dialog (a new `<name>-rebuilt.step`, refusing the source path) and the whole `rebuildBrepFromSurface` pipeline call — source read + edits replay, fine OCCT skin, fTetWild heal, meshio++ `fitCad` — then posts `status` with the fit facts (`faces`, faceted count, volume ratio, maximum deviation, rebuilt validity) or `error` when the rebuilt solid fails BRepCheck / the fit throws. No follow-up reply message: the written STEP is a separate document the user opens when they want it, and the source is never modified.

### `surfaceToolRequest`

Sent by the **Surface Tools** panel (Advanced ▸ Analysis; STEP/IGES sources only — the panel hides itself otherwise) — the interactive counterparts of the `project_to_cad` and `grow_prism_layers` MCP tools (meshio++ 17.23). `tool` selects the action:

- `projectToCad` (`maxDistance`, `0` = no limit): the host opens a file dialog for the surface mesh to snap (`.msh`/`.vtk`/`.vtu` carrying the `cad:face` cell data `mesh_cad_surface` writes), then a save dialog, and snaps the mesh onto the open document's exact faces.
- `prismLayers` (`targetSize`, `firstHeight`, `numLayers`, `growth`, `reverse`): the host opens a save dialog (`.vtu`/`.vtk`/`.msh`), meshes the document's exact surface at `targetSize`, grows the wedge layers and writes the layered shell (layers + base skin + cap; the interior is not meshed).

Both read the file as saved (pending edits are **not** baked — the panel says so), run in the kernel worker, and never write the CAD source or the picked mesh. Answered with `surfaceToolResult` / `surfaceToolError`; a reply whose `requestId` is not the latest is ignored.

```json
{ "type": "surfaceToolRequest", "requestId": "1234-0.56", "tool": "prismLayers", "targetSize": 1, "firstHeight": 0.05, "numLayers": 3, "growth": 1.2, "reverse": false }
```

### `surfaceToolResult` / `surfaceToolError`

Sent in reply to `surfaceToolRequest`. `rows` are label/value facts the host already formatted (projection: projected / on-edge / too-far+failed / outside-trim counts and the largest move; layers: wedge count over the surface triangles, shrunk and collapsed points, achieved against planned thickness, least scaled Jacobian, cap closed), `written` is the new file's path and `warnings` are meshio++'s own plus the shortfall notes, verbatim. Facts only — no pass/fail. `surfaceToolError` carries `cancelled: true` when the user dismissed a dialog (the panel clears its message instead of showing an error).

```json
{ "type": "surfaceToolResult", "requestId": "1234-0.56", "tool": "prismLayers", "rows": [["Wedges", "756 over 252 surface triangles"], ["Thickness", "0.182–0.182 mm of 0.182 planned"]], "written": "/models/block-layers.vtu", "warnings": [] }
```

```json
{ "type": "surfaceToolError", "requestId": "1234-0.56", "tool": "projectToCad", "message": "meshio++: project_to_cad: the mesh has no cell data 'cad:face' naming each cell's CAD face (mesh_cad_surface writes it)" }
```

### `primitiveRecognizeRequest` / `decomposeExportClicked` / `decomposeSaveMacroClicked`

Sent from the Primitives panel (Tier 1 "Primitive-recognition panel", closed) — the interactive B-rep half of `recognize_primitives` / `decompose_to_primitives`. Only reachable for a STEP/IGES/BREP source (the panel hides itself for mesh sources, mirroring `recognize_primitives`' own MCP-tool gate, inverted from Mesh Health's). `primitiveRecognizeRequest` carries no parameters beyond `requestId` — the host re-reads the currently-open document's own bytes plus the unbaked op tail and runs `recognizePrimitives` against them; replies with `primitiveRecognizeResult` (a `PrimitiveReport`: one entry per solid with face inventory, candidate + fit residual, `candidate: null` + reason when nothing matches exactly — never a guess) / `primitiveRecognizeError`, correlated via `requestId` like every other request/response pair in this file. `decomposeExportClicked` / `decomposeSaveMacroClicked` are parameter-free (the `promoteToBrepButtonClicked` shape — the host recomputes the emission itself via `emitPrimitiveOps`, owns the format/unit quick-picks + save dialog or the macro-name prompt + library write, and reports through the generic `status`/`error` messages).

```json
{ "type": "primitiveRecognizeRequest", "requestId": "1234-0.56" }
```

### `colorFieldRequest`

Sent when the view-controls "Colour by field" `<select>` changes to a non-"None" value, for a meshio++-imported source only (the group stays hidden for every other source — see `webview-api.md`). `field` is the raw array name the source file declares; `kind` is `"point"` or `"cell"` depending on which of `meshioMetadata`'s `pointDataNames`/`cellDataNames` it came from (encoded together as `"point:<name>"`/`"cell:<name>"` in the `<option>` value, split back apart client-side by a fixed-length prefix — not "split on the first colon", since a field name could itself contain one).

```json
{ "type": "colorFieldRequest", "requestId": "1234-0.56", "field": "Temperature", "kind": "point" }
```

### `standardPartsSearchRequest`

Sent when the Standard Parts panel's **Search** button is clicked (or Enter is pressed in the query field). `q` is the raw search text; `page` is omitted for a fresh search (page 1).

```json
{ "type": "standardPartsSearchRequest", "requestId": "1234-0.56", "q": "M6 hex bolt" }
```

### `standardPartsInsertRequest`

Sent when a search result's **Insert…** button is clicked. `id` is the part's catalog id (used to re-fetch its detail/`stepUrl` and download the STEP bytes host-side); `suggestedName` seeds the Save dialog's default filename.

```json
{ "type": "standardPartsInsertRequest", "requestId": "1234-0.56", "id": "iso-4762-m6x20", "suggestedName": "iso-4762-m6x20.step" }
```

### `importSvgRequest`

Sent when **File ▾ → Import SVG…** is clicked. No parameters — the host shows its own `showOpenDialog` filtered to `.svg`; see `importSvgResult`/`importSvgError` above.

```json
{ "type": "importSvgRequest" }
```

### `importDxfRequest`

Sent when **File ▾ → Import DXF…** is clicked. No parameters — the host shows its own `showOpenDialog` filtered to `.dxf`; see `importDxfResult`/`importDxfError` above. Same B-rep-only gate as SVG import: on a mesh-format source the webview shows an explanatory status instead of parsing.

```json
{ "type": "importDxfRequest" }
```

---

## Timing Diagram

### B-rep File (STEP/IGES/BREP)

```
Host                                    Webview
 │                                         │
 │  sets webview.html                      │
 │  ────────────────────────────────────▶  │  (JS evaluates, Viewer/TreePanel init)
 │                                         │
 │  ◀── { type: "ready" } ────────────────  │
 │                                         │
 │  post { type: "status", "Loading…" }    │
 │  ────────────────────────────────────▶  │  (show spinner)
 │                                         │
 │  [WASM init + file parse + tessellate]  │
 │                                         │
 │  post { type: "status", "Tessellating…"}│
 │  ────────────────────────────────────▶  │
 │                                         │
 │  post { type: "geometry", meshes: […] } │
 │  ────────────────────────────────────▶  │  buildGroupFromEncoded() → setModel()
 │                                         │
 │  post { type: "tree", root: {…} }       │
 │  ────────────────────────────────────▶  │  TreePanel.render()
```

### Mesh File (STL/OBJ/PLY/glTF)

```
Host                                    Webview
 │                                         │
 │  sets webview.html                      │
 │  ────────────────────────────────────▶  │
 │                                         │
 │  ◀── { type: "ready" } ────────────────  │
 │                                         │
 │  post { type: "loadUrl", url, format }  │
 │  ────────────────────────────────────▶  │  loadMeshFromUrl() → setModel()
 │                                         │  extractObjectTree() → TreePanel.render()
```

### Export (mesh target, e.g. STL/OBJ/PLY/glTF)

```
Host                                    Webview
 │                                         │
 │  ◀── { type: "exportRequest" } ────────  │  (File ▸ Export / Save As chosen)
 │                                         │
 │  [showQuickPick + showSaveDialog]       │
 │                                         │
 │  post { type: "exportMesh", … }         │
 │  ────────────────────────────────────▶  │  exportModel() via Three.js exporter
 │                                         │
 │  ◀── { type: "exportResult", … } ──────  │
 │                                         │
 │  [decode + workspace.fs.writeFile]      │
```

B-rep targets (STEP/IGES/BREP) skip the `exportMesh` round-trip entirely — the host re-reads the source file and writes the target format directly via `exportBRep()` in `src/occtService.ts`.

---

## Buffer Encoding

### Host side (`src/protocol.ts`)

```typescript
export function encodeBuffer(arr: Float32Array | Uint32Array | Int32Array): string {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64')
}
```

Uses Node.js `Buffer` (not available in the webview). The byte-offset/length slice matters: Node `Buffer`s are pooled, so encoding `arr.buffer` whole would leak unrelated pool bytes.

### Webview side (`src/webview/geometryBuilder.ts`)

```typescript
function decodeF32(b64: string): Float32Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Float32Array(bytes.buffer)
}

function decodeU32(b64: string): Uint32Array {
  // same pattern, Uint32Array view
}
```

Uses browser `atob` (not available in Node.js).

## Embedder Contracts

Additive messages for embedders hosting the viewer alongside other panels:

- `requestCommandCatalogue { requestId? }` → `commandCatalogue { requestId?, commands: CommandCatalogueEntry[] }` (every command in the Ctrl+K palette with `id`, `title`, `category`, `shortcut?`, `available`, `reason?`).
- `runCommand { id, requestId? }` → `runCommandResult { requestId?, id, ok, reason? }`.
- `selectionChanged { counts, parts, sample }` (debounced 80 ms): entity counts by `EntityType`, owning Part names, and up to 16 `{ entityType, entityId }` entries.
- `panelFocused { panelId }`: emitted when an expanded sidebar `.side-section` receives focus or a click (stable ids listed in `doc/webview-api.md`).
- `setColorField { requestId?, field, kind? }` → `colorFieldSelection { requestId?, ok, field?, kind?, available, reason? }`: colours a meshio++ source by a scalar point or cell field, as the **Colour by field** picker does; an empty `field` clears it. `available` lists the fields that can be picked, so an unknown name is answered with the choices.
- `cameraChanged { camera }` (debounced 100 ms) and `setCamera { camera }` (`{ position, target, up, orthographic }` in model units).

## Parametric Variable Sweep

Messages backing the Variables panel's read-only **Sweep** runner (never mutates sidecars):

- Webview → Host: `variableSweepRequest { requestId, axisName, points }` and `variableSweepCancel { requestId }`.
- Host → Webview: `variableSweepResult { requestId, axisName, cancelled, rows }` and `variableSweepError { requestId, message }`.

