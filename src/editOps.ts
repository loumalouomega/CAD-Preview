/**
 * The shared, kernel-agnostic edit-operation model. Pure and vscode-free so it
 * unit-tests headless and is imported by both the host (OCCT) and webview
 * (Three.js) engines. Operands are referenced by the same stable entity ids the
 * read pipeline assigns (`solid-N`, `face-N`, `edge-N`, `node-N/…`); numeric
 * params are plain tuples so an op serializes losslessly to the edits sidecar.
 *
 * Ops form an ordered, replayable list: the displayed model is the base shape
 * with every op folded over it in order. {@link validateEditOp} is the single
 * tolerant gate — both the sidecar parser and any incoming message run through
 * it, so a malformed op is dropped rather than corrupting the list.
 *
 * Parametric fields: an op may carry an optional `exprs` annotation mapping a
 * numeric field path (`length`, `size[1]`, `points[2][0]`) to an expression
 * string over the document's named variables. The numeric field itself always
 * holds the last-good evaluated number (a cache), so every consumer of ops —
 * validation invariants, both engines, export — keeps operating on plain
 * numbers; only `resolveEditOps` (src/editVariables.ts) reads `exprs`.
 */

import { asDivision, type Division } from "./dividedDisk";
import { validateEdgeReference, type EdgeReference } from "./edgeReference";
import { parseFieldPath, getNumericField, parseExprSyntax } from "./paramExpr";
import { frameDimensions, validateFrameProfile } from "./frameMembers";
import { isPipeNodeName, MAX_PIPE_NODES, MAX_PIPES } from "./pipeLimits";
import { validateSelectorQuery, type SelectorQuery } from "./selectorQuery";

export type Vec3 = [number, number, number];

/** Field path → expression string, e.g. `{ "length": "L*2", "size[0]": "W" }`. */
export type ExprMap = Record<string, string>;

/** Translate the target entities along `vec`. */
export interface TranslateOp { op: "translate"; targets: string[]; vec: Vec3; }
/** Rotate the targets `angleDeg` about the axis through `axisPoint` along `axisDir`. */
export interface RotateOp { op: "rotate"; targets: string[]; axisPoint: Vec3; axisDir: Vec3; angleDeg: number; }
/** Scale the targets about `center`; uniform scale is `[s, s, s]`. */
export interface ScaleOp { op: "scale"; targets: string[]; center: Vec3; factors: Vec3; }
/** Mirror the targets across the plane (`planePoint`, `planeNormal`), the saved construction plane `planeId` (`plane-N`), or the midplane of two planar `midplaneFaces` (planar, parallel — three forms, mutually exclusive; `planePoint`/`planeNormal` may ride alongside `planeId` as the resolved cache, overwritten at read time). */
export interface MirrorOp { op: "mirror"; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string]; }
/** Combine solid sets `a` and `b` (union/subtract/intersect). */
export interface BooleanOp { op: "boolean"; kind: "union" | "subtract" | "intersect"; a: string[]; b: string[]; }
/** Round the selected edges with radius `radius`. With `radius2` the radius varies from `radius` (start) to `radius2` (end): along one edge directly, along a chain of edges (ordered end-to-start by shared vertices) linearly by cumulative edge length. */
export interface FilletOp { op: "fillet"; edges: string[]; radius: number; radius2?: number; }
/** Bevel the selected edges: symmetric `distance`, asymmetric `distance`/`distance2` on two sides of a reference `face`, or distance-angle `distance` at `angleDeg` to `face`. `face` is required when `distance2` or `angleDeg` is set — it chooses which side gets `distance`. */
export interface ChamferOp { op: "chamfer"; edges: string[]; distance: number; distance2?: number; angleDeg?: number; face?: string; }
/**
 * `thin` turns a feature into a thin-walled one: the profile's outline is
 * offset into a band, and the (otherwise unchanged) builder is handed that
 * band instead of the filled profile — so an extrude yields a tube, a revolve
 * a hollow of revolution, and so on.
 *
 * `thin` is the total wall thickness (always positive). `thinOuter` says how
 * much of that wall lies OUTSIDE the profile boundary, in `[0, thin]`:
 * `thinOuter` omitted or `0` grows the wall entirely inward from the boundary
 * (the usual case), `thinOuter === thin` grows it entirely outward, and
 * anything between is the dual-offset band the roadmap names. So the two
 * offsets applied to the profile wire are `+thinOuter` and `-(thin - thinOuter)`.
 *
 * A positive-only thickness plus a split is preferred over one SIGNED number
 * because a dual-offset band needs two values regardless, and unlike
 * {@link ShellOp.thickness} — where the sign genuinely encodes which way an
 * existing solid's walls grow — a feature profile is essentially always
 * thickened inward.
 *
 * Deliberately two FLAT fields rather than one nested `{outer, inner}` object:
 * `paramExpr.ts`'s `parseFieldPath` accepts an identifier plus numeric indices
 * only — it has no dotted-path form — so a nested object would make these the
 * only numeric op fields in the codebase a parametric variable cannot drive.
 *
 * **Open profiles are symmetric, and `thinOuter` is refused for them.** An
 * open wire (see {@link ExtrudeOp.profileEdges}) has no inside or outside, so
 * "how much of the wall sits outside the boundary" names nothing — and the
 * kernel only offers a band centred on the spine anyway (probed: an open
 * wire's offset is symmetric of half-width `thin / 2`, with semicircular end
 * caps). A `thinOuter` that isn't exactly `thin / 2` is therefore skipped at
 * replay with a diagnostic rather than silently ignored.
 */
export interface ThinSpec { thin?: number; thinOuter?: number; }
/**
 * The profile a sweep-family op consumes, in one of two mutually exclusive
 * forms — exactly one must be present, mirroring {@link MirrorOp}'s own
 * three-form XOR:
 *
 * - `profile` — a `face-N`, the original form. A sketch face, or any face of
 *   the model. Its inner wires (holes) are preserved for a plain feature.
 * - `profileEdges` — a set of `edge-N` ids assembled into one wire, so an
 *   OPEN sketch (an `addPolyline` with `closed: false`, whose segments each
 *   get their own `edge-N`) can finally be consumed. The edges may be given
 *   in any order — OCCT's wire builder joins them by shared vertices — and a
 *   genuinely disconnected set is skipped with a diagnostic.
 *
 * A CLOSED edge set behaves exactly like the equivalent face. An OPEN one
 * encloses no area: `extrude`/`revolve` without {@link ThinSpec.thin} sweep it
 * into a **surface** (a sheet of faces with no caps and no volume), while
 * `sweep`/`loft` and any thin build **require** `thin` — the wall is what
 * gives them a cross-section. See AGENTS.md's "Open-profile (wire) operand".
 *
 * `pick` optionally narrows WHICH enclosed regions of a multi-region profile
 * are consumed (roadmap "pick + drill", closed): a face's wires enumerate to
 * regions — region 0 is the outer boundary, regions 1..N are its inner loops
 * in explorer order — and an edge profile exposes a single region. `"outer"`
 * (the default) consumes the face as modeled, holes preserved; `"all"`
 * consumes the outer boundary with every hole filled; an index list consumes
 * exactly those regions (inner loops picked without 0 build as standalone
 * island bodies, fused into one). A whole-op rejection for a malformed pick;
 * an out-of-range index skips at replay like any unresolvable id.
 */
export interface ProfileOperand extends PickSpec { profile?: string; profileEdges?: string[]; }
/**
 * Region selector for a sweep-family profile operand (see
 * {@link ProfileOperand}): `"outer"` (default — the face as modeled),
 * `"all"` (outer boundary, holes filled), or region indices (`0` = outer
 * boundary, `1..N` = inner loops in explorer order).
 */
export type RegionPick = "outer" | "all" | number[];
export interface PickSpec { pick?: RegionPick; }
/**
 * Extrude a selected planar face, or a wire of selected edges, along `dir` —
 * either by an explicit `length` or up to the terminator face `upToFace`
 * (exactly one of the two, mirroring {@link ProfileOperand}'s own XOR).
 * `upToFace` terminates at the terminator's PLANE (planar faces only): the
 * extrusion runs from the profile plane to the terminator plane along `dir`,
 * so a miss (terminator behind the profile) or a parallel direction skips
 * gracefully rather than building a wrong solid.
 */
export interface ExtrudeOp extends ThinSpec, ProfileOperand { op: "extrude"; dir: Vec3; length?: number; upToFace?: string;
  /** A second length the opposite way from `dir` (with `length` only). */
  length2?: number;
  /** `length` is the total, centred on the profile (excludes `length2`). */
  symmetric?: boolean;
  /** Wall angle away from the profile; positive narrows, negative widens. */
  taperDeg?: number; }
/** Revolve a selected profile `angleDeg` about the axis (`axisPoint`, `axisDir`). */
export interface RevolveOp extends ThinSpec, ProfileOperand { op: "revolve"; axisPoint: Vec3; axisDir: Vec3; angleDeg: number; }
/** Sweep a selected profile along a selected path edge. */
/** `path` is one edge; `pathMore` the further edges of a smooth connected route. */
export interface SweepOp extends ThinSpec, ProfileOperand { op: "sweep"; path: string; pathMore?: string[]; }
/**
 * Loft through 2+ selected profile sections. `profiles` (face ids) and
 * `profileEdgeSets` (one `edge-N` set per section) are mutually exclusive —
 * the same XOR {@link ProfileOperand} applies to the single-profile ops, with
 * a distinct field name because the arity differs. Every section must agree
 * on closedness; a mixed list is skipped with a diagnostic.
 */
export interface LoftOp extends ThinSpec {
  op: "loft"; profiles?: string[]; profileEdgeSets?: string[][];
  /**
   * Guide rail steering the loft (Phase 1: exactly one rail wire, closed
   * sections only, exactly 2 sections, no `thin`). The rail's lateral
   * deviation from its own endpoint chord offsets each resampled
   * intermediate section rigidly, so the surface passes through the rail —
   * a resampling fallback, not the kernel's (unreachable in this build)
   * `MakePipeShell` rail wiring. Never consumed: rail edges stay in the
   * model like sweep's `path`.
   */
  guides?: string[];
  /**
   * Surface smoothing across sections (`ThruSections.SetSmoothing`) — the
   * only loft quality knob with a measured effect in this OCCT build
   * (probed: -0.711% volume on a 4-section twisted fixture; continuity,
   * parametrization, max-degree and criterium weights are accepted but
   * change nothing, so they are deliberately not exposed). Omitted/false =
   * today's behavior, byte-identical.
   */
  smoothing?: boolean;
  /**
   * Approximate takeoff steering (probed `occt-loft-takeoff.ts`): `startDeg`/
   * `endDeg` are the desired rim angles (degrees to the section plane, in
   * (0, 90)) at the first/last section, reached by ONE extra resampled
   * station near that end displaced along the section normal — never an
   * exact tangent/curvature constraint, and the kernel conditions API stays
   * dead. Closed sections only, no `thin`, XOR `guides`.
   */
  takeoff?: { startDeg?: number; endDeg?: number };
}
/** Spread every solid radially from the model centre by `factor`. */
export interface ExplodeOp { op: "explode"; factor: number; }
/** Align face `faceA` onto face `faceB` (basic single-constraint mate). */
export interface MateOp { op: "mate"; faceA: string; faceB: string; }
/**
 * Build a rib from an open spine sketch: a thin wall around the spine wire
 * (`spineEdges`, assembled like an open `profileEdges` wire), extruded along
 * `dir` until it meets the terminator face `upTo` (planar only — the same
 * plane semantics as {@link ExtrudeOp}'s `upToFace`, plus one wall-thickness
 * of embed so the wall robustly intersects for fusing), fused into the
 * existing model (unlike every feature op's append), with the wall↔body
 * junction blended at `blendRadius` (`0` or omitted = fuse only, no blend).
 * `thin` is required (a rib without thickness encloses nothing) and symmetric
 * (an open wire has no inside/outside, so `thinOuter` must be absent or
 * exactly `thin / 2` — the open-profile rule).
 */
export interface RibOp { op: "rib"; spineEdges: string[]; dir: Vec3; thin: number; thinOuter?: number; upTo: string; blendRadius?: number; }
/**
 * Develop a flat sketch profile onto a cylinder or cone (length-preserving,
 * not projection), thicken it to a closed shell via two one-sided offsets
 * + a `ThruSections` skirt (the sew-two-offsets construction — never ask
 * the offsetter for a solid, per the red whole-solid finding), then combine
 * it with the model. `profile` is a single flat sketch `face-N` (face-only:
 * an open wire has no interior to develop, so unlike extrude there is no
 * `profileEdges` form; holed profiles are refused like thin features).
 * The development surface is analytic: `axisPoint`/`axisDir` define the
 * axis, `radius` is the cylinder radius (or cone radius at the `axisPoint`
 * station), `halfAngleDeg` the cone half-angle in (0, 90) exclusive.
 * `thickness` is the total wall, symmetric about the developed mid-surface.
 * `variant` selects the combination: `"standalone"` appends the shell as a
 * new body (no `targets`); `"emboss"` fuses it into `targets`;
 * `"engrave"` cuts it out of `targets`.
 */
export interface WrapOp {
  op: "wrap"; profile: string;
  target: "cylinder" | "cone"; axisPoint: Vec3; axisDir: Vec3;
  radius: number; halfAngleDeg?: number;
  thickness: number; variant: "emboss" | "engrave" | "standalone";
  targets?: string[];
}
/** Profile dimensions snapshotted into a `frameMembers` op (resolved from a named starter/caller profile at build time, so replay never depends on the table). */
export type FrameProfileSpec = ReturnType<typeof frameDimensions>;
/**
 * Weldment-style frame: sweep a standard profile along each selected
 * straight skeleton edge and trim the joints (mitre bisector planes or
 * butt terminations, planned by `frameMembers.ts`). B-rep only.
 */
export interface FrameMembersOp {
  op: "frameMembers";
  edgeIds: string[];
  profile: FrameProfileSpec;
  /** Profile rotation about each member axis, degrees (default 0). */
  angleDeg?: number;
  /** Prefer edgeIds[0] at butt joints incident to it. */
  throughFirst?: boolean;
  /** Joint style (default "mitre"). */
  corner?: "mitre" | "butt";
  /** Cut butted members along the faces they meet instead of square. Butt joints only. */
  fitEnds?: boolean;
  /** Joints (`point-N`) where the members that end there turn freely on the one that runs through. Used by the beam export. */
  hinges?: string[];
  /** Local bending axis the hinges free: 2 is the section's height, 3 its width. Both when absent. */
  hingeAxis?: 2 | 3;
}
/** Add a box centred at `center` with full extents `size`. A cube is a box with equal `size` components. */
export interface AddBoxOp { op: "addBox"; center: Vec3; size: Vec3; }
/** Add a sphere of `radius` centred at `center`. */
export interface AddSphereOp { op: "addSphere"; center: Vec3; radius: number; }
/** Add a cylinder of `radius`/`height` with its base centred at `center`, extruded along `axis`. */
export interface AddCylinderOp extends Division { op: "addCylinder"; center: Vec3; axis: Vec3; radius: number; height: number; }
/** Add a cone/frustum (`radius1` base, `radius2` top — 0 for a sharp apex) with base at `center` along `axis`. */
export interface AddConeOp { op: "addCone"; center: Vec3; axis: Vec3; radius1: number; radius2: number; height: number; }
/** Add a torus of `majorRadius`/`minorRadius` centred at `center`, ring normal `axis`. */
/** A hollow pipe tee placed by the three end points: the run from `start` to
 *  `end`, the branch from the run's axis to `branchEnd`. Radii are outer. The
 *  junction of the outer walls is sharp, chamfered or filleted. B-rep only. */
export interface AddPipeTeeOp {
  op: "addPipeTee"; start: Vec3; end: Vec3; branchEnd: Vec3;
  radius: number; thickness: number; branchRadius: number; branchThickness: number;
  junction: "sharp" | "chamfer" | "fillet"; junctionSize?: number;
  /** Thinner walls for butt welding: the outer wall tapers over `endLength` to this thickness. */
  endThickness?: number; branchEndThickness?: number; endLength?: number;
}
/**
 * Pipes between named nodes, with a bend or a sharp joint at each. The lists
 * run side by side: `positions[i]`, `from[i]` and `bends[i]` belong to
 * `names[i]`, `diameters[r]` and `thicknesses[r]` to `runs[r]`. B-rep only.
 */
export interface PipeNetworkOp {
  op: "pipeNetwork";
  names: string[];
  /** Where each node is, or the step to it from the node that `from` names. */
  positions: Vec3[];
  /** "" for a node with a position of its own. */
  from?: string[];
  /** Bend radius on the axis, 0 for a sharp joint. */
  bends?: number[];
  /** Each run lists its nodes in order. */
  runs: string[][];
  /** Outer diameter and wall of every run without its own. */
  diameter: number; thickness: number;
  /** One per run, 0 for `diameter` and `thickness`. */
  diameters?: number[]; thicknesses?: number[];
  /** The hollow pipe, what flows inside, or both as touching solids. */
  create: "pipe" | "fluid" | "both";
  /** Six-sided blocks that share their faces, for structured hexahedra. Only "square", and only where equal pipes meet in one plane. */
  divided?: Division["divided"]; core?: number;
}
export interface AddTorusOp { op: "addTorus"; center: Vec3; axis: Vec3; majorRadius: number; minorRadius: number; }
/** Add a regular `sides`-gon prism of circumradius `radius`/`height` with base at `center` along `axis`. When `circumscribed` is true, `radius` is the apothem (distance to each flat side). */
export interface AddPrismOp { op: "addPrism"; center: Vec3; axis: Vec3; radius: number; sides: number; height: number; circumscribed?: boolean; }
/** Add a right-angular wedge (OCCT `MakeWedge` semantics): base rectangle `dx`×`dy` centred at `center` in the plane ⟂ `axis`, extruded `dz` along `axis`; the far edge (at local y=dy) narrows to `ltx` along local x. `up` orients local x in the base plane. B-rep only. */
export interface AddWedgeOp { op: "addWedge"; center: Vec3; axis: Vec3; up: Vec3; dx: number; dy: number; dz: number; ltx: number; }
/** Cut a cylindrical hole into the target solids: mouth at `position`, drilled `depth` along `axis` (which points INTO the material), radius `radius`. */
export interface AddHoleOp { op: "addHole"; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number; }
/** Cut a counterbored hole: the plain hole plus a coaxial wider bore (`cbRadius` > radius) of depth `cbDepth` (< depth) at the mouth. */
export interface AddCounterboreHoleOp { op: "addCounterboreHole"; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number; cbRadius: number; cbDepth: number; }
/** Cut a countersunk hole: the plain hole plus a conical mouth from `csRadius` (> radius) tapering at included angle `csAngleDeg` (0 < angle < 180) down to `radius`. */
export interface AddCountersinkHoleOp { op: "addCountersinkHole"; targets: string[]; position: Vec3; axis: Vec3; radius: number; depth: number; csRadius: number; csAngleDeg: number; }
/** Add a standalone flat circular profile face (no thickness), for later use as an extrude/revolve/sweep/loft profile. With `planeId`, `center`/`normal` ride as resolved cache (overwritten at every read, omittable when authoring — a cache-less op replays only once its plane resolves) and `offsetU`/`offsetV` shift the center along the plane's deterministic frame. */
export interface AddCircleProfileOp extends Division { op: "addCircleProfile"; center?: Vec3; normal?: Vec3; radius: number; planeId?: string; offsetU?: number; offsetV?: number; guide?: boolean; }
/** Add a standalone flat rectangular profile face. `up` (with `normal`) fixes its in-plane orientation. With `planeId`, `center`/`normal`/`up` ride as resolved cache: `up` is the plane frame rotated by `rotationDeg` (0 = the frame itself). */
export interface AddRectangleProfileOp { op: "addRectangleProfile"; center?: Vec3; normal?: Vec3; up?: Vec3; width: number; height: number; planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number; guide?: boolean; }
/** Add a standalone flat regular `sides`-gon profile face of circumradius `radius`. When `circumscribed` is true, `radius` is the apothem. Plane placement like `addRectangleProfile`. */
export interface AddPolygonProfileOp { op: "addPolygonProfile"; center?: Vec3; normal?: Vec3; up?: Vec3; radius: number; sides: number; circumscribed?: boolean; planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number; guide?: boolean; }
/** Add a standalone flat elliptical profile face: `radiusX` along the in-plane `up` axis, `radiusY` perpendicular to it. */
export interface AddEllipseProfileOp { op: "addEllipseProfile"; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number; guide?: boolean; }
/** Add a standalone flat rectangle profile face with all four corners rounded to `cornerRadius` (0 < 2·cornerRadius < min(width, height) — the stadium limit case is what `addSlotProfile` is for). */
export interface AddRoundedRectangleProfileOp { op: "addRoundedRectangleProfile"; center: Vec3; normal: Vec3; up: Vec3; width: number; height: number; cornerRadius: number; guide?: boolean; }
/** Add a standalone flat stadium/slot profile face: overall `length` (including the semicircular end caps) along the in-plane `up` axis, `width` across (length > width > 0). */
export interface AddSlotProfileOp { op: "addSlotProfile"; center: Vec3; normal: Vec3; up: Vec3; length: number; width: number; guide?: boolean; }
/** Add a standalone flat isosceles-trapezoid profile face: `bottomWidth` along the in-plane `up` axis at the bottom, `topWidth` at the top, `height` between them. */
export interface AddTrapezoidProfileOp { op: "addTrapezoidProfile"; center: Vec3; normal: Vec3; up: Vec3; bottomWidth: number; topWidth: number; height: number; guide?: boolean; }
/** Add a standalone point (vertex) at `position`. Never resolved as an operand by any other op — display-only. */
export interface AddPointOp {
  op: "addPoint"; position: Vec3; guide?: boolean;
  /** What to do when `position` coincides (within the model tolerance) with an existing `point-N`: `"reuse"` adds no entity (the op stays in the list, applied with a note naming the point); `"independent"`/unset adds a second point there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/** Add a standalone straight-line edge from `start` to `end`. */
export interface AddLineOp {
  op: "addLine"; start: Vec3; end: Vec3; guide?: boolean;
  /** What to do when a raw (non-`point-N`) endpoint coincides with an existing `point-N` within the model tolerance: `"reuse"` snaps it to that point and shares its vertex (no new `point-N`); `"independent"`/unset builds its own vertex there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/** Add a standalone circular-arc edge: the circle at (`center`,`normal`,`radius`), trimmed from `startAngleDeg` to `endAngleDeg` (sweeping counterclockwise about `normal`, wrapping through 0° if `endAngleDeg < startAngleDeg`). */
export interface AddArcOp { op: "addArc"; center: Vec3; normal: Vec3; radius: number; startAngleDeg: number; endAngleDeg: number; guide?: boolean; }
/** Add a standalone polyline: straight edges through `points` in order (≥ 2; ≥ 3 when `closed`, which adds the last→first edge). */
export interface AddPolylineOp {
  op: "addPolyline"; points: Vec3[]; closed: boolean; guide?: boolean;
  /** What to do when a raw (non-`point-N`) endpoint coincides with an existing `point-N` within the model tolerance: `"reuse"` snaps it to that point and shares its vertex (no new `point-N`); `"independent"`/unset builds its own vertex there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/**
 * A curve given as functions of a parameter `s` over [`sMin`, `sMax`], sampled at `samples` points. `x`/`y`/`z` (default `"0"`) are expressions in `s` and the document variables. Expanded on read into an `addSpline` (or an `addPolyline`, which may be `closed`) — see `parametricCurve.ts` — so the kernel never sees this kind and a changed variable re-evaluates the curve.
 */
export interface AddParametricCurveOp {
  op: "addParametricCurve"; x: string; y: string; z?: string;
  sMin: number; sMax: number; samples: number;
  as?: "spline" | "polyline"; closed?: boolean; guide?: boolean;
  /** Also close the curve with a straight segment from its last sample back to its first and build the planar face that wire bounds (the `addSurfaceFromLines` recipe), so the result feeds `extrude`/`revolve` directly. The curve and the closing segment become ordinary `edge-N`s and the face a free face. Needs ≥ 3 samples, no `guide`; supersedes `closed`. */
  close?: boolean;
  /** Sketch plane: sample (x, y, z) map to `origin + x·u + y·v + z·n`, with n = `normal`, u = `up` made perpendicular to n, v = n × u. Absent = the world XYZ frame. */
  plane?: { origin: Vec3; normal: Vec3; up: Vec3 };
  /** Last-good sampled points (annotation + cache, like a numeric field next to its `exprs`): refreshed by `resolveEditOps` against the document variables, read by the kernel. Absent until the op has been resolved once. */
  points?: Vec3[];
}
/** Add a standalone circular-arc edge through three points (must not be collinear — a collinear triple is skipped by the engine). */
export interface AddThreePointArcOp {
  op: "addThreePointArc"; p1: Vec3; p2: Vec3; p3: Vec3; guide?: boolean;
  /** What to do when a raw (non-`point-N`) endpoint coincides with an existing `point-N` within the model tolerance: `"reuse"` snaps it to that point and shares its vertex (no new `point-N`); `"independent"`/unset builds its own vertex there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/** Add a standalone smooth B-spline curve through `points` (approximating fit, endpoint-exact — this OCCT build has no exact interpolator bound). */
export interface AddSplineOp {
  op: "addSpline"; points: Vec3[]; guide?: boolean;
  /** What to do when a raw (non-`point-N`) endpoint coincides with an existing `point-N` within the model tolerance: `"reuse"` snaps it to that point and shares its vertex (no new `point-N`); `"independent"`/unset builds its own vertex there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/** Add a standalone Bézier curve with the given control points (curve passes through the first and last only). */
export interface AddBezierOp {
  op: "addBezier"; controlPoints: Vec3[]; guide?: boolean;
  /** What to do when a raw (non-`point-N`) endpoint coincides with an existing `point-N` within the model tolerance: `"reuse"` snaps it to that point and shares its vertex (no new `point-N`); `"independent"`/unset builds its own vertex there, as before, and notes the coincidence. Recorded on the op so replay is deterministic. */
  coincident?: "reuse" | "independent";
}
/** Add a standalone elliptical-arc edge: `radiusX` along the in-plane `up` axis, `radiusY` perpendicular, trimmed from `startAngleDeg` to `endAngleDeg` (counterclockwise about `normal`). 0→360 is the full ellipse. */
export interface AddEllipseArcOp { op: "addEllipseArc"; center: Vec3; normal: Vec3; up: Vec3; radiusX: number; radiusY: number; startAngleDeg: number; endAngleDeg: number; guide?: boolean; }
/** Add a standalone helical edge: `turns` revolutions of `pitch` height each around the `axis` through `center` (the helix starts at the base), on a cylinder of `radius`. */
export interface AddHelixOp { op: "addHelix"; center: Vec3; axis: Vec3; radius: number; pitch: number; turns: number; guide?: boolean; }
/** Hollow out the solid(s) owning `openingFaces`, removing those faces and leaving walls of `|thickness|` (negative = walls grow inward — the usual hollow; positive = outward). `join` chooses the corner style — arc (default, rounded), intersection (sharp), or tangent. At least one opening face is required: this OCCT build's ThickSolid with an empty closing list yields a plain offset solid, not a hollow (verified). */
export interface ShellOp { op: "shell"; thickness: number; openingFaces: string[]; join?: "arc" | "intersection" | "tangent"; }
/** Taper the selected faces by `angleDeg` around a neutral plane through `planePoint` with direction `planeNormal` (neutral plane = point+normal, pull = normal) or the saved construction plane `planeId` (`plane-N`); `planePoint`/`planeNormal` may ride alongside `planeId` as the resolved cache. Omitted = each face's own plane. */
export interface DraftOp { op: "draft"; faces: string[]; angleDeg: number; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; }
/** Remove the selected faces as recognized features (fillets, chamfers, small protrusions) via `BRepAlgoAPI_Defeaturing`, healing the solid behind them. Faces that bound no removable feature are left in place by the kernel. */
export interface DefeatureOp { op: "defeature"; faces: string[]; }
/** Merge adjacent faces and edges that lie on the same underlying surface/curve (the seam a boolean union leaves between coplanar faces), via `ShapeUpgrade_UnifySameDomain`. Acts on the whole model; a model with nothing to merge is left unchanged. Explicit only — never run automatically. */
export interface UnifySameDomainOp { op: "unifySameDomain"; }
/**
 * Mid-surface extraction (roadmap "Mid-surface extraction"): appends a
 * sewn mid-surface sheet (one face per detected wall pair) beside the
 * solids. Parameter-free and whole-model, like `unifySameDomain`.
 */
export interface MidSurfaceOp { op: "midSurface"; }
/** Stadium slot around an existing edge: width across, length = edge length + width. */
export interface AddEdgeSlotOp { op: "addEdgeSlot"; edge: string; width: number; }
/** Split the target solids by the plane (`planePoint`, `planeNormal`), the saved construction plane `planeId` (`plane-N`), or the midplane of two planar `midplaneFaces`, keeping the half on the normal side ("positive"), the other half ("negative"), or both pieces. `planePoint`/`planeNormal` may ride alongside `planeId` as the resolved cache. */
export interface SplitByPlaneOp { op: "splitByPlane"; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string]; extendFace?: string; extrudeEdges?: { edgeIds: string[]; dir: Vec3 }; keep: "both" | "positive" | "negative"; }
/**
 * Split one face into two regions along a splitting edge that lies on it —
 * the boundary-condition primitive (a Part can then target one half). Either
 * `edgeIds` (one or more connected `edge-N` ids on the face) or a straight
 * segment through `points` (`[p1, p2]`), exactly one of the two. B-rep only,
 * topology-changing: `face-N`/`edge-N` ids are renumbered and Parts/annotations
 * rebind through the existing path (a Part on a split half is dropped with a
 * warning when its centroid no longer matches, never repointed).
 */
export interface SplitFaceOp { op: "splitFace"; face: string; edgeIds?: string[]; points?: [Vec3, Vec3]; /** Project the splitting edge(s) onto the face along this direction first (BRepProj_Projection), so they need not lie on it. */ projectDir?: Vec3; }
/**
 * Draw a load area on a flat face: a circle, rectangle or polygon inside it
 * becomes a face of its own, and the solid keeps its shape. `center` and
 * `points` are model coordinates, moved onto the face at right angles.
 * `direction` turns the rectangle's width along it.
 */
export interface AddFaceAreaOp { op: "addFaceArea"; face: string; shape: "circle" | "rectangle" | "polygon"; center?: Vec3; radius?: number; width?: number; height?: number; direction?: Vec3; points?: Vec3[]; }
/** Append the planar cross-section of the target solids with the plane (`planePoint`, `planeNormal`), the saved construction plane `planeId` (`plane-N`), or the midplane of `midplaneFaces` as a standalone face (under "Sketches"), leaving the solids untouched. `planePoint`/`planeNormal` may ride alongside `planeId` as the resolved cache. */
export interface SectionOp { op: "section"; targets: string[]; planePoint?: Vec3; planeNormal?: Vec3; planeId?: string; midplaneFaces?: [string, string]; }
/**
 * Round or bevel ONE corner of a sketch wire (an `addPolyline`): `edges` names
 * the two adjacent straight segments that meet at the corner, and exactly one
 * of `radius` (arc fillet) or `chamfer` (bevel; `chamfer` is the distance along
 * `edges[0]`, `chamfer2` the distance along `edges[1]`, default equal) is given.
 * The two segments are trimmed and a new edge joins them inside the same wire,
 * so the profile stays closed and a later `extrude` keeps an analytic area.
 * Straight segments only; apply it once per corner.
 */
export interface AddSurfaceFillingOp { op: "addSurfaceFilling"; edges: string[]; }
export interface FilletProfileOp { op: "filletProfile"; edges: [string, string]; radius?: number; chamfer?: number; chamfer2?: number; }
/** Build a standalone flat face from the wire formed by the selected edges — they must connect into a closed loop. */
export interface AddSurfaceFromLinesOp { op: "addSurfaceFromLines"; edges: string[]; }
/** Take the solids in `targets` out of the model. Everything else stays, sketches included. */
export interface DeleteSolidsOp { op: "deleteSolids"; targets: string[]; }
/**
 * Cut the picked regions of a profile (a `face-N`, or a closed `edge-N` wire)
 * through the target solids — a region prism subtracted per region, fused
 * into one tool when several are picked. `pick` narrows which enclosed
 * regions are cut (see {@link ProfileOperand}); `dir`/`length` shape the
 * prism exactly like {@link ExtrudeOp}'s explicit-length form, or
 * `upToFace` (probe 3.27 L5) derives the length to a planar terminator
 * plane by the same plane-distance math as extrude — exactly one of
 * `length`/`upToFace`. B-rep only.
 */
export interface DrillOp extends PickSpec { op: "drill"; targets: string[]; profile?: string; profileEdges?: string[]; dir: Vec3; length?: number; upToFace?: string; }
/** Build a new solid by sewing the selected faces into a closed shell. */
export interface AddVolumeFromSurfacesOp { op: "addVolumeFromSurfaces"; faces: string[]; }
/** Translate the targets along `axis` so their bbox `extent` (min/center/max) lands at the absolute coordinate `to`. A no-op for a target already there. */
export interface AlignOp { op: "align"; targets: string[]; axis: "x" | "y" | "z"; extent: "min" | "center" | "max"; to: number; }
/** Linear array: `count` total instances of the targets (the original plus `count - 1` new copies), each `spacing` apart along `direction`. */
export interface PatternLinearOp { op: "patternLinear"; targets: string[]; direction: Vec3; spacing: number; count: number; }
/** Circular array: `count` total instances of the targets (the original plus `count - 1` new copies), `angleDeg` apart about the axis through `axisPoint` along `axisDir`, or the mid-axis of `midaxisOf` (two cylindrical faces or two parallel line edges — both required, mutually exclusive with the inline pair). */
/** A point: coordinates, or the id of an existing `point-N`, read at replay so the copy follows it. */
export type PatternPoint = Vec3 | string;
export interface PatternPointsOp { op: "patternPoints"; targets: string[]; base: PatternPoint; points: PatternPoint[]; }
export const MAX_PATTERN_POINTS = 1000;
/** Array along connected edges: `count` instances in total (the original plus copies), or copies `spacing` apart by arc length; `align` turns each copy with the path. */
export interface PatternPathOp { op: "patternPath"; targets: string[]; pathEdges: string[]; count?: number; spacing?: number; align?: boolean; }
export const MAX_PATTERN_PATH_COUNT = 1000;
export interface PatternCircularOp { op: "patternCircular"; targets: string[]; axisPoint?: Vec3; axisDir?: Vec3; midaxisOf?: [string, string]; angleDeg: number; count: number; }

export type EditOp = (
  | TranslateOp | RotateOp | ScaleOp | MirrorOp
  | BooleanOp | FilletOp | ChamferOp
  | ExtrudeOp | RevolveOp | SweepOp | LoftOp
  | ExplodeOp | MateOp
   | ShellOp | DraftOp | DefeatureOp | UnifySameDomainOp | DeleteSolidsOp | MidSurfaceOp | SplitByPlaneOp | SplitFaceOp | AddFaceAreaOp | SectionOp | RibOp | WrapOp | FrameMembersOp
  | AddBoxOp | AddSphereOp | AddCylinderOp | AddConeOp | AddPipeTeeOp | PipeNetworkOp
  | AddTorusOp | AddPrismOp
  | AddWedgeOp | AddHoleOp | AddCounterboreHoleOp | AddCountersinkHoleOp
  | AddCircleProfileOp | AddRectangleProfileOp | AddPolygonProfileOp
  | AddEllipseProfileOp | AddRoundedRectangleProfileOp | AddSlotProfileOp | AddTrapezoidProfileOp
  | AddPointOp | AddLineOp | AddArcOp
  | AddPolylineOp | AddThreePointArcOp | AddSplineOp | AddBezierOp | AddEllipseArcOp | AddHelixOp | AddParametricCurveOp
  | AddEdgeSlotOp
  | AddSurfaceFromLinesOp | AddSurfaceFillingOp |  AddVolumeFromSurfacesOp | FilletProfileOp
  | AlignOp | PatternLinearOp | PatternCircularOp | PatternPointsOp | PatternPathOp | DrillOp
 ) & {
  exprs?: ExprMap;
  /** History "suppress": replay skips the op (outcome `suppressed`), the stored op is untouched. Persisted only when `true`. */
  suppressed?: boolean;
  /** History "rename": shown instead of the generated description. Display only. */
  label?: string;
  /**
   * History "folder": consecutive ops carrying the same name show as one
   * collapsible group in the Edits list. Display only — replay, outcomes and ids
   * never read it.
   */
  folder?: string;
  /**
   * Optional per-operand-field stored queries (roadmap "Selector synthesis",
   * op-operand persistence) — e.g. `{ a: {...}, b: {...} }` on a boolean —
   * resolved host-side against the current op list with the plain id arrays
   * kept as the last-good cache (annotation+cache, the `exprs`/`planeId`
   * precedent). `targetQueryKinds` carries one producing-op-kind tag per
   * field (the Phase-A `selectorOpKind` guard, per field): a stored index
   * that now addresses a different op kind freezes instead of repointing.
   */
  targetQueries?: Record<string, SelectorQuery>;
  /**
   * One producing-op-kind tag per BUCKET query field (scene queries carry no
   * tag — they have no producer). The stale-index guard: a bucket query's
   * stored `op` is positional, so the tag must equal the current op's kind
   * at resolve time or the field freezes instead of repointing.
   */
  targetQueryKinds?: Record<string, string>;
  /**
   * Optional `point-N` references standing in for coordinate slots of the
   * curve-creation ops (roadmap "Define lines, arcs and curves from
   * preexisting points"): keys are slot paths (`start`, `p2`, `points[1]`),
   * each `{id, at?}`. The slot's own `Vec3` holds the authored position `at`
   * (or `[0,0,0]` when none is known yet) and is only a CACHE — replay resolves
   * `id` against the shape the op sees ({@link PointRef}). Only the kinds in
   * {@link POINT_REF_KINDS} may carry it.
   */
  pointRefs?: PointRefs;
  /**
   * The op stands for an edge of the model, seen on a sketch plane (`addLine`,
   * `addArc` and `addCircleProfile`, always with `guide`). Its own numbers are
   * the last known position; `sketchFollow.ts` keeps them up to date.
   */
  edgeRef?: EdgeReference;
};

export type EditOpKind = EditOp["op"];

/** One `point-N` reference standing in for a coordinate slot. `at` is the position the author saw — the rebind anchor (strict policy: replay re-anchors by position or skips, it never silently repoints). Absent until a bare headless id has been resolved once. */
export interface PointRef { id: string; at?: Vec3; }
export type PointRefs = Record<string, PointRef>;

const POINT_ID_RE = /^point-\d+$/;

/** Which `Vec3` slots of each curve kind accept a point reference: named scalar slots, or one Vec3 list. Directions (`normal`/`up`/`axis`) are never point-addressable. */
const POINT_REF_SLOTS: Partial<Record<EditOpKind, { scalars?: readonly string[]; list?: string }>> = {
  addLine: { scalars: ["start", "end"] },
  addArc: { scalars: ["center"] },
  addThreePointArc: { scalars: ["p1", "p2", "p3"] },
  addEllipseArc: { scalars: ["center"] },
  addHelix: { scalars: ["center"] },
  addPolyline: { list: "points" },
  addSpline: { list: "points" },
  addBezier: { list: "controlPoints" },
};

/** The point-addressable `Vec3` slots of a curve kind: its named scalar slots in order, or the name of its Vec3 list. `null` for kinds that take no point references. */
export function pointRefSpec(kind: EditOpKind): { scalars: readonly string[]; list?: string } | null {
  const spec = POINT_REF_SLOTS[kind];
  return spec ? { scalars: spec.scalars ?? [], list: spec.list } : null;
}

/** The curve kinds that accept {@link PointRefs}. */
export const POINT_REF_KINDS: ReadonlySet<EditOpKind> = new Set(Object.keys(POINT_REF_SLOTS) as EditOpKind[]);

/** Every slot path of `op` that could hold a point reference (`start`, `end` / `points[0]`, `points[1]`, …). Empty for other kinds. */
export function pointRefSlotsOf(op: EditOp): string[] {
  const spec = POINT_REF_SLOTS[op.op];
  if (!spec) return [];
  const out: string[] = [...(spec.scalars ?? [])];
  if (spec.list) {
    const arr = (op as unknown as Record<string, unknown>)[spec.list];
    if (Array.isArray(arr)) for (let i = 0; i < arr.length; i++) out.push(`${spec.list}[${i}]`);
  }
  return out;
}

function parseSlotPath(slot: string): { name: string; index?: number } | null {
  const m = /^([A-Za-z0-9]+)(?:\[(\d+)\])?$/.exec(slot);
  return m ? { name: m[1], index: m[2] === undefined ? undefined : Number(m[2]) } : null;
}

/** Reads the `Vec3` currently held in `slot` of `op` (the cache), or `null`. */
export function getVec3Slot(op: EditOp, slot: string): Vec3 | null {
  const p = parseSlotPath(slot);
  if (!p) return null;
  const v = (op as unknown as Record<string, unknown>)[p.name];
  return asVec3(p.index === undefined ? v : Array.isArray(v) ? v[p.index] : null);
}

/** The curve kinds whose raw endpoints take a {@link AddLineOp.coincident} choice. */
export const COINCIDENT_CURVE_KINDS: ReadonlySet<EditOpKind> = new Set<EditOpKind>(["addLine", "addThreePointArc", "addPolyline", "addSpline", "addBezier"]);

/** The slot paths of a coincident-capable curve's two endpoints (`start`/`end`, `p1`/`p3`, or the first and last entry of its point list). Empty for other kinds. */
export function curveEndpointSlots(op: EditOp): string[] {
  switch (op.op) {
    case "addLine": return ["start", "end"];
    case "addThreePointArc": return ["p1", "p3"];
    case "addPolyline": return [`points[0]`, `points[${op.points.length - 1}]`];
    case "addSpline": return [`points[0]`, `points[${op.points.length - 1}]`];
    case "addBezier": return [`controlPoints[0]`, `controlPoints[${op.controlPoints.length - 1}]`];
    default: return [];
  }
}

/** Writes `value` into `slot` of `op` in place (used by the cache write-back and the kernel's resolve step on a CLONE). A slot that does not exist is ignored. */
export function setVec3Slot(op: EditOp, slot: string, value: Vec3): void {
  const p = parseSlotPath(slot);
  if (!p) return;
  const rec = op as unknown as Record<string, unknown>;
  if (p.index === undefined) { rec[p.name] = [value[0], value[1], value[2]]; return; }
  const arr = rec[p.name];
  if (Array.isArray(arr) && p.index < arr.length) arr[p.index] = [value[0], value[1], value[2]];
}

/**
 * Operand fields addressable by a stored query, per op kind — the same field
 * list `referencedEntities` (`src/webview/opCatalog.ts`) enumerates, kept as
 * the single source of truth so the two cannot drift (that function can't be
 * imported here: it lives in the webview tree — this table mirrors it
 * deliberately, and `editOps.test.ts` locks the two together).
 */
export const QUERYABLE_OPERAND_FIELDS: Record<EditOpKind, readonly string[]> = {
  translate: ["targets"], rotate: ["targets"], scale: ["targets"], mirror: ["targets"],
  boolean: ["a", "b"], fillet: ["edges"], chamfer: ["edges", "face"],
  extrude: ["profile", "profileEdges", "upToFace"], revolve: ["profile", "profileEdges"],
  sweep: ["profile", "profileEdges", "path"], loft: ["profiles", "profileEdgeSets", "guides"],
  explode: [], mate: ["faceA", "faceB"],
  shell: ["openingFaces"], draft: ["faces"], defeature: ["faces"], unifySameDomain: [], deleteSolids: ["targets"], midSurface: [], splitByPlane: ["targets"], splitFace: ["face", "edgeIds"], addFaceArea: ["face"], section: ["targets"],
  rib: ["spineEdges", "upTo"],
  wrap: ["profile", "targets"],
  frameMembers: ["edgeIds"],
  addBox: [], addSphere: [], addCylinder: [], addCone: [], addTorus: [], addPrism: [],
  addWedge: [], addPipeTee: [], pipeNetwork: [], addHole: ["targets"], addCounterboreHole: ["targets"], addCountersinkHole: ["targets"],
  addCircleProfile: [], addRectangleProfile: [], addPolygonProfile: [],
  addEllipseProfile: [], addRoundedRectangleProfile: [], addSlotProfile: [], addTrapezoidProfile: [],
  addPoint: [], addLine: [], addArc: [],
  addPolyline: [], addThreePointArc: [], addSpline: [], addBezier: [], addEllipseArc: [], addHelix: [], addParametricCurve: [],
  addEdgeSlot: ["edge"],
  addSurfaceFromLines: ["edges"], addVolumeFromSurfaces: ["faces"], filletProfile: ["edges"], addSurfaceFilling: ["edges"],
  align: ["targets"], patternLinear: ["targets"], patternCircular: ["targets"], patternPoints: ["targets"], patternPath: ["targets", "pathEdges"],
  drill: ["targets", "profile", "profileEdges"],
};

/**
 * Operand fields holding a SINGLE id (not an array) — a stored query on one
 * of these resolves only to exactly one id, never "the first of many" (an
 * implicit choice would be a silent decision). Array fields take the full
 * resolved set.
 */
export const SCALAR_OPERAND_FIELDS: ReadonlySet<string> = new Set([
  "profile", "face", "path", "edge", "faceA", "faceB", "upToFace", "upTo",
]);

/** True when any op in the list carries stored operand queries — the cheap
 * gate every replay path checks so query-free documents pay nothing. */
export function hasTargetQueries(ops: EditOp[]): boolean {
  return ops.some((op) => op.targetQueries !== undefined);
}

/**
 * Per-op replay outcome, reported by BOTH engines (roadmap "A failed edit op
 * is indistinguishable from one that did nothing", closed): the graceful-skip
 * rule stays — a sidecar authored against a different build must never hard-
 * fail a replay — but a skipped op is no longer silent. `applied: false` with
 * a `diagnostic` (what happened) and an optional `hint` (what to try) is what
 * turns "the model just didn't change" into an actionable report, both in the
 * MCP tools' responses and as per-row markers in the webview's Edits history.
 *
 * Pure data — plain JSON all the way down, so it crosses kernel-worker IPC
 * (`kernelIpc.ts`'s generic marshalling) and postMessage untouched.
 */
export interface OpOutcome {
  /** Position of the op in the list being applied (0-based). */
  index: number;
  kind: EditOpKind;
  applied: boolean;
  /** Set when `applied` is false — what went wrong, in one sentence. */
  diagnostic?: string;
  /** Optional actionable suggestion accompanying `diagnostic`. */
  hint?: string;
  /** Informational, only on an op that DID apply (e.g. a new point coincides with an existing one, or was collapsed into it). Never makes `applied` false. */
  note?: string;
  /** True when the op was skipped because it is suppressed — not a failure: warnings and ⚠ rows ignore it. */
  suppressed?: boolean;
  /** True when a fillet or chamfer failed, or gave a faulty solid, because of its size: a smaller one may work (`blendSizeHost.ts`). */
  sizeFault?: boolean;
}

/** Called by an op helper at each of its skip sites, immediately before
 * returning the unmodified shape/model — first call wins for that op. */
export type OutcomeFail = ((diagnostic: string, hint?: string) => void) & {
  /** Records an informational `OpOutcome.note` for this op (the op still counts as applied). */
  note?: (text: string) => void;
  /** Marks the outcome as `OpOutcome.sizeFault`. */
  sizeFault?: () => void;
};

/** Ops that change topology and therefore reassign `face-N`/`edge-N` ids on reload. */
export const TOPOLOGY_CHANGING_OPS: ReadonlySet<EditOpKind> = new Set([
  "boolean", "fillet", "chamfer", "extrude", "revolve", "sweep", "loft",
  "shell", "draft", "defeature", "unifySameDomain", "deleteSolids", "midSurface", "splitByPlane", "splitFace", "addFaceArea", "section", "rib", "wrap", "frameMembers",
  "addBox", "addSphere", "addCylinder", "addCone", "addTorus", "addPrism",
  "addWedge", "addPipeTee", "pipeNetwork", "addHole", "addCounterboreHole", "addCountersinkHole",
  "addCircleProfile", "addRectangleProfile", "addPolygonProfile",
  "addEllipseProfile", "addRoundedRectangleProfile", "addSlotProfile", "addTrapezoidProfile",
  "addPoint", "addLine", "addArc",
  "addPolyline", "addThreePointArc", "addSpline", "addBezier", "addEllipseArc", "addHelix",
  "addSurfaceFromLines", "addSurfaceFilling", "addVolumeFromSurfaces", "addEdgeSlot", "filletProfile",
  "patternLinear", "patternCircular", "patternPoints", "patternPath", "drill",
]);

/** Ops only available for B-rep sources (meshes have no sketch/exact topology).
 * The hole family is deliberately NOT here — the mesh engine cuts holes via CSG. */
export const BREP_ONLY_OPS: ReadonlySet<EditOpKind> = new Set([
  "fillet", "chamfer", "extrude", "revolve", "sweep", "loft", "mate", "patternPath",
  "shell", "draft", "defeature", "unifySameDomain", "deleteSolids", "midSurface", "splitByPlane", "splitFace", "addFaceArea", "section", "rib", "wrap", "frameMembers",
  "addWedge", "addPipeTee", "pipeNetwork",
  "addCircleProfile", "addRectangleProfile", "addPolygonProfile",
  "addEllipseProfile", "addRoundedRectangleProfile", "addSlotProfile", "addTrapezoidProfile",
  "addPoint", "addLine", "addArc",
  "addPolyline", "addThreePointArc", "addSpline", "addBezier", "addEllipseArc", "addHelix", "addParametricCurve",
  "addSurfaceFromLines", "addSurfaceFilling", "addVolumeFromSurfaces", "addEdgeSlot", "filletProfile", "drill",
]);

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function asVec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  if (!v.every(isFiniteNumber)) return null;
  return [v[0], v[1], v[2]];
}

function asIdArray(v: unknown, min = 1): string[] | null {
  if (!Array.isArray(v)) return null;
  const ids = v.filter((x): x is string => typeof x === "string");
  return ids.length >= min ? ids : null;
}

function isPositive(v: unknown): v is number {
  return isFiniteNumber(v) && v > 0;
}

/** An integer count of at least `min` — for pattern instance counts, where a fractional or sub-`min` value is meaningless (`min` is 2: "1 instance" isn't a pattern). */
function isCountAtLeast(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min;
}

/** A `Vec3` with non-zero length (for axis directions, which can't collapse to a point). */
function asNonZeroVec3(v: unknown): Vec3 | null {
  const vec = asVec3(v);
  if (!vec) return null;
  const [x, y, z] = vec;
  return x * x + y * y + z * z > 0 ? vec : null;
}

/** True when `a` and `b` are exactly equal component-wise (for rejecting degenerate zero-length lines). */
function vecEqual(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** An array of ≥ `min` Vec3s; consecutive duplicates rejected when `distinctConsecutive`
 * (a zero-length polyline/spline segment is degenerate; Bézier control points may repeat). */
function asVec3Array(v: unknown, min: number, distinctConsecutive = true): Vec3[] | null {
  if (!Array.isArray(v) || v.length < min) return null;
  const out: Vec3[] = [];
  for (const item of v) {
    const p = asVec3(item);
    if (!p) return null;
    if (distinctConsecutive && out.length > 0 && vecEqual(out[out.length - 1], p)) return null;
    out.push(p);
  }
  return out;
}

/** True when `a` and `b` are not (anti-)parallel — i.e. their cross product is non-zero. */
function notParallel(a: Vec3, b: Vec3): boolean {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return cx * cx + cy * cy + cz * cz > 0;
}

export const GUIDE_KINDS: ReadonlySet<EditOpKind> = new Set([
  "addCircleProfile","addRectangleProfile","addPolygonProfile","addEllipseProfile","addRoundedRectangleProfile","addSlotProfile","addTrapezoidProfile",
  "addPoint","addLine","addArc","addPolyline","addThreePointArc","addSpline","addBezier","addEllipseArc","addHelix",
]);

/** A single `face-N` id — refused up front (like {@link asEdgeIdArray}, not
 * the lenient {@link asIdArray}) so a smuggled id form is a validation
 * rejection rather than a silently-wrong operand at replay. */
function asFaceId(v: unknown): string | null {
  return typeof v === "string" && /^face-\d+$/.test(v) ? v : null;
}

function asFaceIdPair(v: unknown): [string, string] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  if (typeof v[0] !== "string" || typeof v[1] !== "string") return null;
  if (!/^face-\d+$/.test(v[0]) || !/^face-\d+$/.test(v[1])) return null;
  return [v[0], v[1]];
}

/** Both ids must name the SAME kind — two cylindrical faces, or two parallel
 * line edges. A mixed `["face-0", "edge-1"]` pair has no coherent mid-axis
 * (`resolveMidaxis` reads a face via its cylinder axis and an edge via
 * its chord), so it is refused here rather than skipped at replay. */
function asMidaxisPair(v: unknown): [string, string] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  if (typeof v[0] !== "string" || typeof v[1] !== "string") return null;
  const a = /^(face|edge)-\d+$/.exec(v[0]);
  const b = /^(face|edge)-\d+$/.exec(v[1]);
  if (!a || !b || a[1] !== b[1]) return null;
  return [v[0], v[1]];
}

/**
 * A non-empty array of `edge-N` ids for a {@link ProfileOperand}'s wire form.
 *
 * Unlike {@link asIdArray} — which only checks "array of strings", so an
 * unresolvable id is a replay-time skip — the id SHAPE is what distinguishes
 * this operand form from the face form, so a `face-N` smuggled in here would
 * be a silently-wrong operand rather than a miss. Refused up front, matching
 * {@link asMidaxisPair}'s reasoning.
 */
function asEdgeIdArray(v: unknown, min = 1): string[] | null {
  if (!Array.isArray(v) || v.length < min) return null;
  if (!v.every((x) => typeof x === "string" && /^edge-\d+$/.test(x))) return null;
  return v as string[];
}

/** `loft`'s per-section form: ≥ `min` non-empty {@link asEdgeIdArray}s. */
function asEdgeIdArrayList(v: unknown, min = 2): string[][] | null {
  if (!Array.isArray(v) || v.length < min) return null;
  const out: string[][] = [];
  for (const item of v) {
    const ids = asEdgeIdArray(item);
    if (!ids) return null;
    out.push(ids);
  }
  return out;
}

/**
 * Resolves a single-profile op's mutually exclusive {@link ProfileOperand}:
 * exactly one of `profile` / `profileEdges`, never both and never neither.
 */
function asProfileOperand(o: Record<string, unknown>): ProfileOperand | null {
  const hasFace = o.profile !== undefined;
  const hasEdges = o.profileEdges !== undefined;
  if (hasFace === hasEdges) return null; // neither form, or both at once
  if (hasFace) return typeof o.profile === "string" ? { profile: o.profile } : null;
  const edges = asEdgeIdArray(o.profileEdges);
  return edges ? { profileEdges: edges } : null;
}

function asPlaneId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (!/^plane-\d+$/.test(v)) return null;
  return v;
}

/**
 * Validates the optional plane-placement annotation shared by the three
 * plane-authorable profile kinds (`addCircleProfile`/`addRectangleProfile`/
 * `addPolygonProfile`), returning the fields to attach (possibly just `{}`,
 * meaning world mode) or `null` to reject the whole op. Mirrors `asThinSpec`'s
 * optional-numeric shape: presence checks, then structural checks, then range
 * checks.
 *
 * Offsets/rotation without a plane are meaningless (rejected, not ignored —
 * silently dropping them would place the profile somewhere the author did
 * not ask for). With a plane they default to 0 and must be finite when
 * present. `rotationDeg` is accepted on the circle too (validated, unused —
 * a circle has no orientation to rotate).
 */
function asProfilePlaneRef(o: Record<string, unknown>, wantRotation: boolean): {
  planeId?: string; offsetU?: number; offsetV?: number; rotationDeg?: number;
} | null {
  if (o.planeId === undefined) {
    if (o.offsetU !== undefined || o.offsetV !== undefined || o.rotationDeg !== undefined) return null;
    return {};
  }
  const planeId = asPlaneId(o.planeId);
  if (!planeId) return null;
  // A circle has no orientation to rotate — accepting the field would store
  // a value nothing reads, so it is rejected rather than carried.
  if (!wantRotation && o.rotationDeg !== undefined) return null;
  const offsetU = o.offsetU === undefined ? 0 : o.offsetU;
  const offsetV = o.offsetV === undefined ? 0 : o.offsetV;
  const rotationDeg = !wantRotation || o.rotationDeg === undefined ? 0 : o.rotationDeg;
  if (!isFiniteNumber(offsetU) || !isFiniteNumber(offsetV) || !isFiniteNumber(rotationDeg)) return null;
  const out: { planeId: string; offsetU: number; offsetV: number; rotationDeg?: number } = { planeId, offsetU, offsetV };
  if (wantRotation) out.rotationDeg = rotationDeg as number;
  return out;
}

/**
 * Validates an optional resolved-placement cache (`center`/`normal`, plus
 * `up` for rectangle/polygon): absent is fine (a cache-less `planeId` op
 * replays once its plane resolves), present must be COMPLETE and
 * structurally valid (the all-or-nothing rule `mirror` applies to its own
 * `planePoint`/`planeNormal` pair — a half cache can never replay, so it
 * is rejected rather than stored). Returns the cache fields to attach, or
 * `null` to reject the whole op.
 */
function asProfilePlacementCache(
  o: Record<string, unknown>, wantUp: boolean
): { center?: Vec3; normal?: Vec3; up?: Vec3 } | null {
  if (!wantUp && o.up !== undefined) return null;
  const hasAny = o.center !== undefined || o.normal !== undefined || o.up !== undefined;
  if (!hasAny) return {};
  const center = asVec3(o.center);
  const normal = asNonZeroVec3(o.normal);
  if (!center || !normal) return null;
  if (!wantUp) return { center, normal };
  const up = asNonZeroVec3(o.up);
  if (!up || !notParallel(normal, up)) return null;
  return { center, normal, up };
}

/**
 * Validates the optional {@link ThinSpec} annotation shared by the four
 * sweep-family ops, returning the fields to attach (possibly empty) or `null`
 * to reject the whole op. Mirrors `chamfer`'s optional-numeric shape: presence
 * checks, then structural checks, then range checks.
 *
 * Rejects a non-positive `thin` (a zero- or negative-thickness wall is not a
 * wall), `thinOuter` without `thin` (a split of nothing), and a `thinOuter`
 * outside `[0, thin]` (more wall outside the boundary than there is wall).
 */
function asThinSpec(o: Record<string, unknown>): ThinSpec | null {
  const hasThin = o.thin !== undefined;
  const hasOuter = o.thinOuter !== undefined;
  if (!hasThin && !hasOuter) return {};
  if (hasOuter && !hasThin) return null;
  if (!isPositive(o.thin)) return null;
  const out: ThinSpec = { thin: o.thin };
  if (hasOuter) {
    if (!isFiniteNumber(o.thinOuter) || o.thinOuter < 0 || o.thinOuter > o.thin) return null;
    out.thinOuter = o.thinOuter;
  }
  return out;
}

/**
 * Validates the optional {@link PickSpec} region selector shared by the
 * single-profile sweep-family ops and {@link DrillOp}, returning the field to
 * attach (possibly empty) or `null` to reject the whole op — the same
 * whole-op-rejection shape {@link asThinSpec} uses for a malformed thin spec.
 * `"outer"`/`"all"` are literal; otherwise a non-empty list of region indices
 * (`0` = outer boundary, `1..N` = inner loops in explorer order). Duplicates
 * are deduped, not rejected — harmless, and the kernel would treat them as
 * one region anyway.
 */
function asPick(o: Record<string, unknown>): PickSpec | null {
  if (o.pick === undefined) return {};
  if (o.pick === "outer" || o.pick === "all") return { pick: o.pick };
  if (!Array.isArray(o.pick) || o.pick.length === 0) return null;
  if (!o.pick.every((x) => Number.isInteger(x) && (x as number) >= 0)) return null;
  return { pick: [...new Set(o.pick as number[])] };
}

/** Cap on `exprs` entries per op / expression length — a hand-edited sidecar can't balloon memory. */
const MAX_EXPRS_PER_OP = 64;
const MAX_EXPR_LENGTH = 256;

/**
 * Sanitize a raw `exprs` annotation against the already-validated op: keep only
 * entries whose key addresses a finite numeric slot of `clean` (this rejects
 * structural fields like `targets[0]` and out-of-range point indices — so an
 * expr for a removed point row self-heals on the next validate) and whose value
 * is a syntactically valid expression (unknown identifiers allowed — the
 * variable may be defined later). Bad entries are dropped silently, same
 * tolerance-gate style as the op fields themselves.
 */
function sanitizeExprs(raw: unknown, clean: EditOp): ExprMap | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: ExprMap = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_EXPRS_PER_OP) break;
    const path = parseFieldPath(key);
    if (!path || getNumericField(clean, path) === null) continue;
    // A point-referenced slot's coordinates are resolved from the shape at
    // replay — an expression on them could never win, so it is not carried.
    // Nor does one on a curve that follows a model edge.
    if (clean.edgeRef || (clean.pointRefs && clean.pointRefs[exprKeySlot(key)])) continue;
    if (typeof value !== "string" || value.length > MAX_EXPR_LENGTH || !parseExprSyntax(value)) continue;
    out[key] = value;
    count++;
  }
  return count > 0 ? out : null;
}

/**
 * Validates one raw object into a clean {@link EditOp}, or `null` if it is
 * malformed. This is the single tolerance gate for the whole feature — keep all
 * structural checks here so callers never have to re-validate. A valid `exprs`
 * annotation (see {@link sanitizeExprs}) is carried onto the clean op.
 */
/**
 * Sanitize a raw `targetQueries` annotation against the already-validated op:
 * keep only entries whose key names a real operand field of THIS op kind
 * (`QUERYABLE_OPERAND_FIELDS` — a query on a non-operand field is meaningless)
 * and whose value passes `validateSelectorQuery`, each paired with a
 * non-empty string kind tag (a dangling tag or tagless query is dropped, the
 * Phase-A sidecar rule). Bad entries are dropped per-entry, never whole-op
 * rejection — same tolerance-gate style as `sanitizeExprs`.
 */
function sanitizeTargetQueries(
  rawOp: unknown,
  clean: EditOp
): { queries: Record<string, SelectorQuery>; kinds: Record<string, string> } | null {
  if (!rawOp || typeof rawOp !== "object" || Array.isArray(rawOp)) return null;
  const rawQueries = (rawOp as Record<string, unknown>).targetQueries;
  if (!rawQueries || typeof rawQueries !== "object" || Array.isArray(rawQueries)) return null;
  const fields = QUERYABLE_OPERAND_FIELDS[clean.op as EditOpKind] ?? [];
  // NOTE: kind tags live on the RAW op beside `targetQueries`, not inside it
  // — and never on `clean` (they are validated here, not in the per-kind
  // core cases).
  const rawKinds = (rawOp as Record<string, unknown>).targetQueryKinds;
  const tags: Record<string, unknown> =
    rawKinds && typeof rawKinds === "object" && !Array.isArray(rawKinds)
      ? (rawKinds as Record<string, unknown>)
      : {};
  const queries: Record<string, SelectorQuery> = {};
  const kinds: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawQueries as Record<string, unknown>)) {
    if (!(fields as readonly string[]).includes(key)) continue;
    const parsed = validateSelectorQuery(value);
    if (!parsed) continue;
    // Scene queries have no producing op, so there is no kind to tag with —
    // the tag rule below applies to bucket queries only.
    if (parsed.source.kind === "scene") {
      queries[key] = parsed;
      continue;
    }
    const tag = tags[key];
    if (typeof tag !== "string" || tag.length === 0) continue;
    queries[key] = parsed;
    kinds[key] = tag;
  }
  return Object.keys(queries).length > 0 ? { queries, kinds } : null;
}

/**
 * Parses a point-reference value: a bare `"point-N"` string or `{id, at?}`.
 * Returns `undefined` when `v` is not reference-shaped at all (a plain Vec3
 * array, a number, …), `null` when it is reference-shaped but malformed.
 */
function parsePointRef(v: unknown): PointRef | null | undefined {
  if (typeof v === "string") return POINT_ID_RE.test(v) ? { id: v } : null;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (typeof o.id !== "string" || !POINT_ID_RE.test(o.id)) return null;
    if (o.at === undefined) return { id: o.id };
    const at = asVec3(o.at);
    return at ? { id: o.id, at } : null;
  }
  return undefined;
}

/**
 * Lifts point references out of a raw curve op so the per-kind core cases can
 * validate it as an ordinary all-coordinates op. Every referenced slot is
 * replaced in a shallow clone by a DISTINCT sentinel Vec3 (so the degeneracy
 * checks — coincident endpoints, repeated consecutive points — neither fire
 * spuriously nor hide a real one between typed slots; whether two referenced
 * points coincide is unknowable until replay). References arrive two ways: inline
 * (`{start: "point-3"}` / `{points: [[…], "point-7"]}`) or as an already-clean
 * op's `pointRefs` annotation; inline wins on a conflict.
 *
 * `undefined` = nothing to lift; `null` = malformed (reject the whole op, like a
 * malformed `planeId`).
 */
function liftPointRefs(raw: unknown): { raw: Record<string, unknown>; refs: PointRefs } | null | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const spec = POINT_REF_SLOTS[o.op as EditOpKind];
  if (!spec) return o.pointRefs === undefined ? undefined : null;
  const clone: Record<string, unknown> = { ...o };
  const refs: PointRefs = {};
  let n = 0;
  const sentinel = (): Vec3 => [-1e12 - n++, 0, 0];
  for (const name of spec.scalars ?? []) {
    const ref = parsePointRef(o[name]);
    if (ref === null) return null;
    if (ref) { refs[name] = ref; clone[name] = sentinel(); }
  }
  let list: unknown[] | null = null;
  if (spec.list) {
    const arr = o[spec.list];
    if (Array.isArray(arr)) {
      list = arr.slice();
      for (let i = 0; i < list.length; i++) {
        const ref = parsePointRef(list[i]);
        if (ref === null) return null;
        if (ref) { refs[`${spec.list}[${i}]`] = ref; list[i] = sentinel(); }
      }
      clone[spec.list] = list;
    }
  }
  const declared = o.pointRefs;
  if (declared !== undefined) {
    if (!declared || typeof declared !== "object" || Array.isArray(declared)) return null;
    for (const [slot, entry] of Object.entries(declared as Record<string, unknown>)) {
      const p = parseSlotPath(slot);
      if (!p) return null;
      if (p.index === undefined) {
        if (!(spec.scalars ?? []).includes(p.name)) return null;
      } else if (!spec.list || p.name !== spec.list || !list || p.index >= list.length) return null;
      const ref = parsePointRef(entry);
      if (!ref) return null;
      if (refs[slot]) continue; // an inline reference wins
      refs[slot] = ref;
      if (p.index === undefined) clone[p.name] = sentinel();
      else list![p.index] = sentinel();
    }
  }
  return Object.keys(refs).length > 0 ? { raw: clone, refs } : undefined;
}

/** `start[0]` → `start`, `points[1][2]` → `points[1]`: the Vec3 slot an `exprs` key addresses a component of. */
function exprKeySlot(key: string): string {
  return key.replace(/\[\d+\]$/, "");
}

/** Longest accepted history label. */
export const MAX_OP_LABEL = 80;

export function validateEditOp(raw: unknown): EditOp | null {
  const lifted = liftPointRefs(raw);
  if (lifted === null) return null;
  const clean = validateEditOpCore(lifted ? lifted.raw : raw);
  if (!clean) return null;
  if (lifted) {
    // The slot holds the authored position as a cache (`[0,0,0]` until a bare
    // headless id has been resolved once); replay resolves the id itself.
    for (const [slot, ref] of Object.entries(lifted.refs)) setVec3Slot(clean, slot, ref.at ?? [0, 0, 0]);
    clean.pointRefs = lifted.refs;
  }
  const rawEdge = (raw as Record<string, unknown>).edgeRef;
  if (rawEdge !== undefined) {
    const edgeRef = lifted ? null : validateEdgeReference(rawEdge, clean.op);
    if (!edgeRef || (raw as Record<string, unknown>).guide !== true) return null;
    clean.edgeRef = edgeRef;
  }
  const rawGuide = (raw as Record<string, unknown>).guide;
  if (rawGuide !== undefined) {
    if (typeof rawGuide !== "boolean") return null;
    if (!GUIDE_KINDS.has(clean.op as EditOpKind)) return null;
    (clean as unknown as Record<string, unknown>).guide = rawGuide;
  }
  const rawCoincident = (raw as Record<string, unknown>).coincident;
  if ((rawCoincident === "reuse" || rawCoincident === "independent") && COINCIDENT_CURVE_KINDS.has(clean.op as EditOpKind)) {
    (clean as unknown as Record<string, unknown>).coincident = rawCoincident;
  }
  if ((raw as Record<string, unknown>).suppressed === true) clean.suppressed = true;
  const rawLabel = (raw as Record<string, unknown>).label;
  if (typeof rawLabel === "string") {
    const label = rawLabel.trim().slice(0, MAX_OP_LABEL);
    if (label) clean.label = label;
  }
  const rawFolder = (raw as Record<string, unknown>).folder;
  if (typeof rawFolder === "string") {
    const folder = rawFolder.trim().slice(0, MAX_OP_LABEL);
    if (folder) clean.folder = folder;
  }
  const exprs = sanitizeExprs((raw as Record<string, unknown>).exprs, clean);
  if (exprs) clean.exprs = exprs;
  const targetQueries = sanitizeTargetQueries(raw, clean);
  if (targetQueries) {
    clean.targetQueries = targetQueries.queries;
    if (Object.keys(targetQueries.kinds).length > 0) clean.targetQueryKinds = targetQueries.kinds;
  }
  return clean;
}

function validateEditOpCore(raw: unknown): EditOp | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;

  switch (o.op) {
    case "translate": {
      const targets = asIdArray(o.targets);
      const vec = asVec3(o.vec);
      return targets && vec ? { op: "translate", targets, vec } : null;
    }
    case "rotate": {
      const targets = asIdArray(o.targets);
      const axisPoint = asVec3(o.axisPoint);
      const axisDir = asVec3(o.axisDir);
      return targets && axisPoint && axisDir && isFiniteNumber(o.angleDeg)
        ? { op: "rotate", targets, axisPoint, axisDir, angleDeg: o.angleDeg }
        : null;
    }
    case "scale": {
      const targets = asIdArray(o.targets);
      const center = asVec3(o.center);
      const factors = asVec3(o.factors);
      return targets && center && factors
        ? { op: "scale", targets, center, factors }
        : null;
    }
    case "mirror": {
      const targets = asIdArray(o.targets);
      if (!targets) return null;
      const hasMidplane = o.midplaneFaces !== undefined;
      const hasPlaneId = o.planeId !== undefined;
      if (hasMidplane && hasPlaneId) return null;
      if (hasMidplane) {
        const midplaneFaces = asFaceIdPair(o.midplaneFaces);
        if (!midplaneFaces) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined || o.planeId !== undefined) return null;
        return { op: "mirror", targets, midplaneFaces } as MirrorOp;
      }
      if (hasPlaneId) {
        const planeId = asPlaneId(o.planeId);
        if (!planeId) return null;
        if (o.midplaneFaces !== undefined) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined) {
          if (o.planePoint === undefined || o.planeNormal === undefined) return null;
          const planePoint = asVec3(o.planePoint);
          const planeNormal = asNonZeroVec3(o.planeNormal);
          if (!planePoint || !planeNormal) return null;
          return { op: "mirror", targets, planeId, planePoint, planeNormal } as MirrorOp;
        }
        return { op: "mirror", targets, planeId } as MirrorOp;
      }
      const planePoint = asVec3(o.planePoint);
      const planeNormal = asNonZeroVec3(o.planeNormal);
      return planePoint && planeNormal ? { op: "mirror", targets, planePoint, planeNormal } : null;
    }
    case "boolean": {
      const a = asIdArray(o.a);
      const b = asIdArray(o.b);
      const kind = o.kind;
      const ok = kind === "union" || kind === "subtract" || kind === "intersect";
      return a && b && ok ? { op: "boolean", kind, a, b } : null;
    }
    case "fillet": {
      const edges = asIdArray(o.edges);
      if (!edges || !isFiniteNumber(o.radius)) return null;
      const out: FilletOp = { op: "fillet", edges, radius: o.radius };
      if (o.radius2 !== undefined && isPositive(o.radius2)) out.radius2 = o.radius2 as number;
      return out;
    }
    case "chamfer": {
      const edges = asIdArray(o.edges);
      if (!edges || !isPositive(o.distance)) return null;
      const hasD2 = o.distance2 !== undefined;
      const hasAngle = o.angleDeg !== undefined;
      const hasFace = o.face !== undefined;
      if (hasD2 && hasAngle) return null;
      if ((hasD2 || hasAngle) && !hasFace) return null;
      if (hasFace && !hasD2 && !hasAngle) return null;
      if (hasFace && (typeof o.face !== "string" || !o.face)) return null;
      if (hasD2 && !isPositive(o.distance2)) return null;
      if (hasAngle && (!isFiniteNumber(o.angleDeg) || o.angleDeg <= 0 || o.angleDeg >= 90)) return null;
      const out: ChamferOp = { op: "chamfer", edges, distance: o.distance as number };
      if (hasD2) out.distance2 = o.distance2 as number;
      if (hasAngle) out.angleDeg = o.angleDeg as number;
      if (hasFace) out.face = o.face as string;
      return out;
    }
    case "extrude": {
      const dir = asVec3(o.dir);
      const thin = asThinSpec(o);
      const profile = asProfileOperand(o);
      const pick = asPick(o);
      // Terminator: exactly one of an explicit length or a face to extrude up
      // to — never both, never neither (the ProfileOperand XOR shape).
      const hasLength = o.length !== undefined;
      const hasUpToFace = o.upToFace !== undefined;
      if (hasLength === hasUpToFace) return null;
      if (!(profile && dir && thin && pick)) return null;
      const symmetric = o.symmetric === true;
      const hasLength2 = o.length2 !== undefined;
      if ((symmetric || hasLength2) && (!hasLength || (symmetric && hasLength2))) return null;
      if (hasLength2 && !(isFiniteNumber(o.length2) && o.length2 > 0)) return null;
      const hasTaper = o.taperDeg !== undefined;
      if (hasTaper && !(hasLength && o.thin === undefined && isFiniteNumber(o.taperDeg) && o.taperDeg !== 0 && Math.abs(o.taperDeg) < 89)) return null;
      if (hasLength) {
        return isFiniteNumber(o.length)
          ? { op: "extrude", ...profile, dir, length: o.length, ...(symmetric ? { symmetric } : {}), ...(hasLength2 ? { length2: o.length2 as number } : {}), ...(hasTaper ? { taperDeg: o.taperDeg as number } : {}), ...thin, ...pick }
          : null;
      }
      const upToFace = asFaceId(o.upToFace);
      return upToFace ? { op: "extrude", ...profile, dir, upToFace, ...thin, ...pick } : null;
    }
    case "revolve": {
      const axisPoint = asVec3(o.axisPoint);
      const axisDir = asVec3(o.axisDir);
      const thin = asThinSpec(o);
      const profile = asProfileOperand(o);
      const pick = asPick(o);
      return profile && axisPoint && axisDir && isFiniteNumber(o.angleDeg) && thin && pick
        ? { op: "revolve", ...profile, axisPoint, axisDir, angleDeg: o.angleDeg, ...thin, ...pick }
        : null;
    }
    case "sweep": {
      const thin = asThinSpec(o);
      const profile = asProfileOperand(o);
      const pick = asPick(o);
      // `path` may be given as a list; it is stored as the first edge plus the rest.
      const edges = Array.isArray(o.path) ? asIdArray(o.path) : typeof o.path === "string" ? [o.path, ...(asIdArray(o.pathMore) ?? [])] : null;
      if (!profile || !edges || !thin || !pick) return null;
      const [path, ...more] = [...new Set(edges)];
      return { op: "sweep", ...profile, path, ...(more.length ? { pathMore: more } : {}), ...thin, ...pick };
    }
    case "loft": {
      const hasFaces = o.profiles !== undefined;
      const hasEdgeSets = o.profileEdgeSets !== undefined;
      if (hasFaces === hasEdgeSets) return null; // neither form, or both at once
      // No `pick`: a per-section region selector needs a parallel array the
      // op model does not have — refuse, never silently ignore (loft sections
      // resolve through the same shared path, so an ignored pick would be a
      // lie about which regions were lofted).
      if (o.pick !== undefined) return null;
      const thin = asThinSpec(o);
      if (!thin) return null;
      // Smoothing is a strict boolean when present — anything else (a truthy
      // string, a number) is a rejection, not a silent default.
      if (o.smoothing !== undefined && typeof o.smoothing !== "boolean") return null;
      const smoothing = o.smoothing === true ? { smoothing: true as const } : {};
      // Guides (Phase 1): one rail wire as an edge-id set, exactly 2
      // sections, closed sections only (checked at replay — validation
      // cannot know closedness), no `thin` (the outer/inner-cut path has no
      // rail form yet). A `face-N` smuggled in here would be a silently-wrong
      // operand, so the id SHAPE is refused up front like `profileEdges`.
      // 3+ sections (probe 3.27 L2, 2026-12-14): BRepOffsetAPI_ThruSections
      // exposes no guide setter in this build (enumerated: only
      // AddWire/Wires), so lifting the 2-section limit needs the resampled
      // route generalized per segment — not done; the limit stands.
      let guides: { guides: string[] } | Record<string, never> = {};
      if (o.guides !== undefined) {
        const g = asEdgeIdArray(o.guides);
        if (!g) return null;
        if (o.thin !== undefined) return null;
        const sectionCount = hasFaces
          ? (Array.isArray(o.profiles) ? o.profiles.length : -1)
          : (Array.isArray(o.profileEdgeSets) ? o.profileEdgeSets.length : -1);
        if (sectionCount !== 2) return null;
        guides = { guides: g };
      }
      // Takeoff (approximate rim-angle steering): finite degrees in the OPEN
      // interval (0, 90) — 0/90 are degenerate (folded-back / infinitely
      // displaced station) — at least one end present, and XOR with guides
      // (both rewrite the wire list) and with thin (band lofts have no single
      // rim to steer). Shape/range only here; closedness is replay-checked.
      let takeoff: { takeoff: { startDeg?: number; endDeg?: number } } | Record<string, never> = {};
      if (o.takeoff !== undefined) {
        if (typeof o.takeoff !== "object" || o.takeoff === null || Array.isArray(o.takeoff)) return null;
        if ((guides as { guides?: string[] }).guides !== undefined || o.thin !== undefined) return null;
        const t = o.takeoff as Record<string, unknown>;
        const deg = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 90 ? v : undefined);
        const startDeg = t.startDeg !== undefined ? deg(t.startDeg) : undefined;
        const endDeg = t.endDeg !== undefined ? deg(t.endDeg) : undefined;
        if ((t.startDeg !== undefined && startDeg === undefined) || (t.endDeg !== undefined && endDeg === undefined)) return null;
        if (startDeg === undefined && endDeg === undefined) return null;
        takeoff = { takeoff: { ...(startDeg !== undefined ? { startDeg } : {}), ...(endDeg !== undefined ? { endDeg } : {}) } };
      }
      if (hasFaces) {
        const profiles = asIdArray(o.profiles, 2);
        return profiles ? { op: "loft", profiles, ...thin, ...smoothing, ...guides, ...takeoff } : null;
      }
      const profileEdgeSets = asEdgeIdArrayList(o.profileEdgeSets, 2);
      return profileEdgeSets ? { op: "loft", profileEdgeSets, ...thin, ...smoothing, ...guides, ...takeoff } : null;
    }
    case "explode": {
      return isFiniteNumber(o.factor) ? { op: "explode", factor: o.factor } : null;
    }
    case "mate": {
      return typeof o.faceA === "string" && typeof o.faceB === "string"
        ? { op: "mate", faceA: o.faceA, faceB: o.faceB }
        : null;
    }
    case "shell": {
      const openingFaces = asIdArray(o.openingFaces);
      if (!openingFaces || !isFiniteNumber(o.thickness) || o.thickness === 0) return null;
      if (o.join !== undefined && o.join !== "arc" && o.join !== "intersection" && o.join !== "tangent") return null;
      const out: ShellOp = { op: "shell", thickness: o.thickness, openingFaces };
      if (o.join !== undefined) out.join = o.join;
      return out;
    }
    case "draft": {
      const faces = asIdArray(o.faces);
      if (!faces || !isFiniteNumber(o.angleDeg) || o.angleDeg <= 0 || o.angleDeg >= 90) return null;
      const hasPlaneId = o.planeId !== undefined;
      if (hasPlaneId) {
        const planeId = asPlaneId(o.planeId);
        if (!planeId) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined) {
          if (o.planePoint === undefined || o.planeNormal === undefined) return null;
          const planePoint = asVec3(o.planePoint);
          const planeNormal = asNonZeroVec3(o.planeNormal);
          if (!planePoint || !planeNormal) return null;
          return { op: "draft", faces, angleDeg: o.angleDeg as number, planeId, planePoint, planeNormal } as DraftOp;
        }
        return { op: "draft", faces, angleDeg: o.angleDeg as number, planeId } as DraftOp;
      }
      if (o.planePoint !== undefined && !asVec3(o.planePoint)) return null;
      if (o.planeNormal !== undefined && !asNonZeroVec3(o.planeNormal)) return null;
      if ((o.planePoint === undefined) !== (o.planeNormal === undefined)) return null;
      const out: DraftOp = { op: "draft", faces, angleDeg: o.angleDeg as number };
      if (o.planePoint) { out.planePoint = asVec3(o.planePoint)!; out.planeNormal = asNonZeroVec3(o.planeNormal!)!; }
      return out;
    }
    case "defeature": {
      const faces = asIdArray(o.faces);
      if (!faces) return null;
      return { op: "defeature", faces };
    }
    case "unifySameDomain":
      return { op: "unifySameDomain" };
    case "deleteSolids": {
      const targets = asIdArray(o.targets);
      return targets ? { op: "deleteSolids", targets } : null;
    }
    case "midSurface":
      return { op: "midSurface" };
    case "filletProfile": {
      const edges = asEdgeIdArray(o.edges, 2);
      if (!edges || edges.length !== 2 || edges[0] === edges[1]) return null;
      const hasR = o.radius !== undefined;
      const hasC = o.chamfer !== undefined;
      if (hasR === hasC) return null; // exactly one of radius / chamfer
      if (hasR && !isPositive(o.radius)) return null;
      if (hasC && !isPositive(o.chamfer)) return null;
      if (o.chamfer2 !== undefined && (!hasC || !isPositive(o.chamfer2))) return null;
      const out: FilletProfileOp = { op: "filletProfile", edges: [edges[0], edges[1]] };
      if (hasR) out.radius = o.radius as number;
      if (hasC) out.chamfer = o.chamfer as number;
      if (o.chamfer2 !== undefined) out.chamfer2 = o.chamfer2 as number;
      return out;
    }
    case "addEdgeSlot": {
      if (typeof o.edge !== "string" || !o.edge || !isPositive(o.width)) return null;
      return { op: "addEdgeSlot", edge: o.edge, width: o.width as number };
    }
    case "splitByPlane": {
      const targets = asIdArray(o.targets);
      if (!targets) return null;
      const keep = o.keep;
      const ok = keep === "both" || keep === "positive" || keep === "negative";
      if (!ok) return null;
      // Extended-face / edge-curtain sources (probe 3.27→3.29): exactly one
      // source overall; these two are exclusive with every plane source.
      const hasExtendFace = o.extendFace !== undefined;
      const hasCurtain = o.extrudeEdges !== undefined;
      if (hasExtendFace || hasCurtain) {
        if (hasExtendFace && hasCurtain) return null;
        if (o.midplaneFaces !== undefined || o.planeId !== undefined || o.planePoint !== undefined || o.planeNormal !== undefined) return null;
        if (hasExtendFace) {
          const extendFace = asFaceId(o.extendFace);
          return extendFace ? { op: "splitByPlane", targets, extendFace, keep } : null;
        }
        const ee = o.extrudeEdges as { edgeIds?: unknown; dir?: unknown } | null;
        if (!ee || typeof ee !== "object") return null;
        const edgeIds = asEdgeIdArray(ee.edgeIds);
        const dir = asNonZeroVec3(ee.dir);
        return edgeIds && dir ? { op: "splitByPlane", targets, extrudeEdges: { edgeIds, dir }, keep } : null;
      }
      const hasMidplane = o.midplaneFaces !== undefined;
      const hasPlaneId = o.planeId !== undefined;
      if (hasMidplane && hasPlaneId) return null;
      if (hasMidplane) {
        const midplaneFaces = asFaceIdPair(o.midplaneFaces);
        if (!midplaneFaces) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined || o.planeId !== undefined) return null;
        return { op: "splitByPlane", targets, midplaneFaces, keep } as SplitByPlaneOp;
      }
      if (hasPlaneId) {
        const planeId = asPlaneId(o.planeId);
        if (!planeId) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined) {
          if (o.planePoint === undefined || o.planeNormal === undefined) return null;
          const planePoint = asVec3(o.planePoint);
          const planeNormal = asNonZeroVec3(o.planeNormal);
          if (!planePoint || !planeNormal) return null;
          return { op: "splitByPlane", targets, planeId, planePoint, planeNormal, keep } as SplitByPlaneOp;
        }
        return { op: "splitByPlane", targets, planeId, keep } as SplitByPlaneOp;
      }
      const planePoint = asVec3(o.planePoint);
      const planeNormal = asNonZeroVec3(o.planeNormal);
      return planePoint && planeNormal ? { op: "splitByPlane", targets, planePoint, planeNormal, keep } : null;
    }
    case "splitFace": {
      const face = asFaceId(o.face);
      if (!face) return null;
      const projectDir = o.projectDir === undefined ? undefined : asNonZeroVec3(o.projectDir);
      if (o.projectDir !== undefined && !projectDir) return null;
      const withDir = <T extends SplitFaceOp>(op: T): T => (projectDir ? { ...op, projectDir } : op);
      const hasEdges = o.edgeIds !== undefined;
      const hasPoints = o.points !== undefined;
      if (hasEdges === hasPoints) return null; // exactly one of the two forms
      if (hasEdges) {
        const edgeIds = asEdgeIdArray(o.edgeIds);
        if (!edgeIds) return null;
        return withDir({ op: "splitFace", face, edgeIds });
      }
      const points = asVec3Array(o.points, 2);
      if (!points || points.length !== 2 || vecEqual(points[0], points[1])) return null;
      return withDir({ op: "splitFace", face, points: [points[0], points[1]] });
    }
    case "addFaceArea": {
      const face = asFaceId(o.face);
      if (!face) return null;
      if (o.shape === "polygon") {
        const points = asVec3Array(o.points, 3);
        return points ? { op: "addFaceArea", face, shape: "polygon", points } : null;
      }
      const center = asVec3(o.center);
      if (!center) return null;
      if (o.shape === "circle") return isPositive(o.radius) ? { op: "addFaceArea", face, shape: "circle", center, radius: o.radius } : null;
      if (o.shape !== "rectangle" || !isPositive(o.width) || !isPositive(o.height)) return null;
      const direction = o.direction === undefined ? undefined : asNonZeroVec3(o.direction);
      if (direction === null) return null;
      return { op: "addFaceArea", face, shape: "rectangle", center, width: o.width, height: o.height, ...(direction ? { direction } : {}) };
    }
    case "section": {
      const targets = asIdArray(o.targets);
      if (!targets) return null;
      const hasMidplane = o.midplaneFaces !== undefined;
      const hasPlaneId = o.planeId !== undefined;
      if (hasMidplane && hasPlaneId) return null;
      if (hasMidplane) {
        const midplaneFaces = asFaceIdPair(o.midplaneFaces);
        if (!midplaneFaces) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined || o.planeId !== undefined) return null;
        return { op: "section", targets, midplaneFaces } as SectionOp;
      }
      if (hasPlaneId) {
        const planeId = asPlaneId(o.planeId);
        if (!planeId) return null;
        if (o.planePoint !== undefined || o.planeNormal !== undefined) {
          if (o.planePoint === undefined || o.planeNormal === undefined) return null;
          const planePoint = asVec3(o.planePoint);
          const planeNormal = asNonZeroVec3(o.planeNormal);
          if (!planePoint || !planeNormal) return null;
          return { op: "section", targets, planeId, planePoint, planeNormal } as SectionOp;
        }
        return { op: "section", targets, planeId } as SectionOp;
      }
      const planePoint = asVec3(o.planePoint);
      const planeNormal = asNonZeroVec3(o.planeNormal);
      return planePoint && planeNormal ? { op: "section", targets, planePoint, planeNormal } : null;
    }
    case "drill": {
      const targets = asIdArray(o.targets);
      const dir = asVec3(o.dir);
      const profile = asProfileOperand(o);
      const pick = asPick(o);
      if (!(targets && dir && profile && pick)) return null;
      // Length XOR upToFace (probe 3.27 L5): the terminator derives the
      // length by the same plane-distance math as extrude upToFace.
      const hasLength = o.length !== undefined;
      const hasTerminator = o.upToFace !== undefined;
      if (hasLength === hasTerminator) return null;
      if (hasTerminator) {
        const upToFace = asFaceId(o.upToFace);
        return upToFace ? { op: "drill", targets, ...profile, dir, upToFace, ...pick } : null;
      }
      return isFiniteNumber(o.length)
        ? { op: "drill", targets, ...profile, dir, length: o.length as number, ...pick }
        : null;
    }
    case "rib": {
      // An open spine has no inside/outside, so thinOuter is meaningless
      // there (the open-profile rule): absent, or exactly half the wall.
      // No `pick` either — same per-section-addressing reason as loft above.
      if (o.pick !== undefined) return null;
      const spineEdges = asEdgeIdArray(o.spineEdges);
      const dir = asVec3(o.dir);
      const upTo = asFaceId(o.upTo);
      if (!spineEdges || !dir || !upTo) return null;
      if (!isFiniteNumber(o.thin) || o.thin <= 0) return null;
      if (o.thinOuter !== undefined && o.thinOuter !== (o.thin as number) / 2) return null;
      if (o.blendRadius !== undefined && (!isFiniteNumber(o.blendRadius) || (o.blendRadius as number) < 0)) return null;
      const out: RibOp = { op: "rib", spineEdges, dir, thin: o.thin as number, upTo };
      if (o.thinOuter !== undefined) out.thinOuter = o.thinOuter as number;
      if (o.blendRadius !== undefined) out.blendRadius = o.blendRadius as number;
      return out;
    }
    case "wrap": {
      // Face-only profile (an open wire has no interior to develop — unlike
      // extrude there is no profileEdges form); holed profiles refused like
      // thin features (a band-from-outer-boundary would silently drop holes).
      const profile = asFaceId(o.profile);
      if (!profile) return null;
      if (o.target !== "cylinder" && o.target !== "cone") return null;
      const axisPoint = asVec3(o.axisPoint);
      const axisDir = asNonZeroVec3(o.axisDir);
      if (!axisPoint || !axisDir) return null;
      if (!isPositive(o.radius)) return null;
      // halfAngle names the cone: required in (0, 90) exclusive for cones,
      // refused outright for cylinders (a smuggled cone parameter on a
      // cylinder would silently change nothing — reject, don't ignore).
      if (o.target === "cone") {
        if (!isFiniteNumber(o.halfAngleDeg) || (o.halfAngleDeg as number) <= 0 || (o.halfAngleDeg as number) >= 90) return null;
      } else if (o.halfAngleDeg !== undefined) {
        return null;
      }
      if (!isPositive(o.thickness)) return null;
      if (o.variant !== "emboss" && o.variant !== "engrave" && o.variant !== "standalone") return null;
      // Variant/targets XOR (the extrude length/upToFace precedent):
      // standalone appends and takes no targets; emboss/engrave need ≥1.
      const targets = o.targets === undefined ? undefined : asIdArray(o.targets);
      if (o.variant === "standalone") {
        if (o.targets !== undefined) return null;
      } else if (!targets) {
        return null;
      }
      const out: WrapOp = {
        op: "wrap", profile, target: o.target, axisPoint, axisDir,
        radius: o.radius as number, thickness: o.thickness as number, variant: o.variant,
      };
      if (o.target === "cone") out.halfAngleDeg = o.halfAngleDeg as number;
      if (targets) out.targets = targets;
      return out;
    }
    case "frameMembers": {
      const edgeIds = asEdgeIdArray(o.edgeIds);
      if (!edgeIds) return null;
      const p = o.profile;
      if (!p || typeof p !== "object" || Array.isArray(p)) return null;
      const profile = validateFrameProfile({ ...p, name: "op" });
      if (!profile) return null;
      if (o.angleDeg !== undefined && !isFiniteNumber(o.angleDeg)) return null;
      if (o.corner !== undefined && o.corner !== "mitre" && o.corner !== "butt") return null;
      if (o.throughFirst !== undefined && (typeof o.throughFirst !== "boolean" || (o.throughFirst && o.corner !== "butt"))) return null;
      if (o.fitEnds !== undefined && (typeof o.fitEnds !== "boolean" || (o.fitEnds && o.corner !== "butt"))) return null;
      const hinges = o.hinges;
      if (hinges !== undefined && !(Array.isArray(hinges) && hinges.length > 0 && hinges.every((h): h is string => typeof h === "string" && POINT_ID_RE.test(h)) && new Set(hinges).size === hinges.length)) return null;
      if (o.hingeAxis !== undefined && (hinges === undefined || (o.hingeAxis !== 2 && o.hingeAxis !== 3))) return null;
      return {
        op: "frameMembers", edgeIds,
        ...(o.throughFirst ? { throughFirst: true } : {}),
        profile: frameDimensions(profile),
        ...(isFiniteNumber(o.angleDeg) ? { angleDeg: o.angleDeg as number } : {}),
        ...(o.corner !== undefined ? { corner: o.corner } : {}),
        ...(o.fitEnds ? { fitEnds: true } : {}),
        ...(hinges !== undefined ? { hinges: [...hinges as string[]] } : {}),
        ...(o.hingeAxis !== undefined ? { hingeAxis: o.hingeAxis as 2 | 3 } : {}),
      };
    }
    case "addBox": {
      const center = asVec3(o.center);
      const size = asVec3(o.size);
      return center && size && size.every((s) => s > 0)
        ? { op: "addBox", center, size }
        : null;
    }
    case "addSphere": {
      const center = asVec3(o.center);
      return center && isPositive(o.radius) ? { op: "addSphere", center, radius: o.radius } : null;
    }
    case "addCylinder": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      const division = asDivision(o);
      return center && axis && isPositive(o.radius) && isPositive(o.height) && division
        ? { op: "addCylinder", center, axis, radius: o.radius, height: o.height, ...division }
        : null;
    }
    case "addCone": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      return center && axis && isFiniteNumber(o.radius1) && o.radius1 >= 0
        && isFiniteNumber(o.radius2) && o.radius2 >= 0 && (o.radius1 > 0 || o.radius2 > 0)
        && isPositive(o.height)
        ? { op: "addCone", center, axis, radius1: o.radius1, radius2: o.radius2, height: o.height }
        : null;
    }
    case "addPipeTee": {
      const start = asVec3(o.start), end = asVec3(o.end), branchEnd = asVec3(o.branchEnd);
      const junction = o.junction === undefined ? "sharp" : o.junction;
      if (junction !== "sharp" && junction !== "chamfer" && junction !== "fillet") return null;
      if (!start || !end || !branchEnd) return null;
      if (!isPositive(o.radius) || !isPositive(o.thickness) || !isPositive(o.branchRadius) || !isPositive(o.branchThickness)) return null;
      if (!(o.thickness < o.radius) || !(o.branchThickness < o.branchRadius)) return null;
      if (junction !== "sharp" && !isPositive(o.junctionSize)) return null;
      const ends = [o.endThickness, o.branchEndThickness, o.endLength];
      if (ends.some((n) => n !== undefined && !isPositive(n))) return null;
      return {
        op: "addPipeTee", start, end, branchEnd, radius: o.radius, thickness: o.thickness,
        branchRadius: o.branchRadius, branchThickness: o.branchThickness, junction,
        ...(junction !== "sharp" ? { junctionSize: o.junctionSize as number } : {}),
        ...(o.endThickness !== undefined ? { endThickness: o.endThickness as number } : {}),
        ...(o.branchEndThickness !== undefined ? { branchEndThickness: o.branchEndThickness as number } : {}),
        ...(o.endLength !== undefined ? { endLength: o.endLength as number } : {}),
      };
    }
    case "pipeNetwork": {
      const create = o.create === undefined ? "pipe" : o.create;
      if (create !== "pipe" && create !== "fluid" && create !== "both") return null;
      if (!isPositive(o.diameter) || !isPositive(o.thickness) || !Array.isArray(o.names) || !Array.isArray(o.positions) || !Array.isArray(o.runs)) return null;
      const names = o.names as unknown[], known = new Set(names), positions = (o.positions as unknown[]).map(asVec3);
      if (names.length < 2 || names.length > MAX_PIPE_NODES || known.size !== names.length || names.some((n) => !isPipeNodeName(n))) return null;
      if (positions.length !== names.length || positions.some((p) => !p)) return null;
      const runs = o.runs as unknown[];
      if (runs.length === 0 || runs.length > MAX_PIPES || !runs.every((r) => Array.isArray(r) && r.length >= 2 && r.every((n) => known.has(n)))) return null;
      const from = o.from as unknown, sizes = (v: unknown, count: number): boolean => v === undefined || (Array.isArray(v) && v.length === count && v.every((n) => isFiniteNumber(n) && n >= 0));
      if (from !== undefined && !(Array.isArray(from) && from.length === names.length && from.every((n) => n === "" || known.has(n)))) return null;
      const division = asDivision(o);
      if (!division || !sizes(o.bends, names.length) || !sizes(o.diameters, runs.length) || !sizes(o.thicknesses, runs.length)) return null;
      return {
        op: "pipeNetwork", names: names as string[], positions: positions as Vec3[], ...(from ? { from: [...(from as string[])] } : {}), ...(o.bends ? { bends: [...(o.bends as number[])] } : {}),
        runs: (runs as string[][]).map((r) => [...r]), diameter: o.diameter, thickness: o.thickness,
        ...(o.diameters ? { diameters: [...(o.diameters as number[])] } : {}), ...(o.thicknesses ? { thicknesses: [...(o.thicknesses as number[])] } : {}), create, ...division,
      };
    }
    case "addTorus": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      return center && axis && isPositive(o.majorRadius) && isPositive(o.minorRadius)
        && o.minorRadius < o.majorRadius
        ? { op: "addTorus", center, axis, majorRadius: o.majorRadius, minorRadius: o.minorRadius }
        : null;
    }
    case "addPrism": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      if (!center || !axis || !isPositive(o.radius) || !isPositive(o.height) || !isFiniteNumber(o.sides) || !Number.isInteger(o.sides) || o.sides < 3) return null;
      if (o.circumscribed !== undefined && typeof o.circumscribed !== "boolean") return null;
      const out: AddPrismOp = { op: "addPrism", center, axis, radius: o.radius, sides: o.sides, height: o.height };
      if (o.circumscribed !== undefined) out.circumscribed = o.circumscribed;
      return out;
    }
    case "addCircleProfile": {
      const planeRef = asProfilePlaneRef(o, false);
      const cache = asProfilePlacementCache(o, false);
      const division = asDivision(o);
      if (!planeRef || !cache || !division || !isPositive(o.radius)) return null;
      if (planeRef.planeId === undefined && (cache.center === undefined || cache.normal === undefined)) return null;
      return { op: "addCircleProfile", radius: o.radius, ...division, ...planeRef, ...cache };
    }
    case "addRectangleProfile": {
      const planeRef = asProfilePlaneRef(o, true);
      const cache = asProfilePlacementCache(o, true);
      if (!planeRef || !cache || !isPositive(o.width) || !isPositive(o.height)) return null;
      if (planeRef.planeId === undefined && (cache.center === undefined || cache.normal === undefined || cache.up === undefined)) return null;
      return { op: "addRectangleProfile", width: o.width, height: o.height, ...planeRef, ...cache };
    }
    case "addPolygonProfile": {
      const planeRef = asProfilePlaneRef(o, true);
      const cache = asProfilePlacementCache(o, true);
      if (!planeRef || !cache || !isPositive(o.radius) || !isFiniteNumber(o.sides) || !Number.isInteger(o.sides) || o.sides < 3) return null;
      if (o.circumscribed !== undefined && typeof o.circumscribed !== "boolean") return null;
      if (planeRef.planeId === undefined && (cache.center === undefined || cache.normal === undefined || cache.up === undefined)) return null;
      const out: AddPolygonProfileOp = { op: "addPolygonProfile", radius: o.radius, sides: o.sides, ...planeRef, ...cache };
      if (o.circumscribed !== undefined) out.circumscribed = o.circumscribed;
      return out;
    }
    case "addWedge": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      const up = asNonZeroVec3(o.up);
      return center && axis && up && notParallel(axis, up)
        && isPositive(o.dx) && isPositive(o.dy) && isPositive(o.dz)
        && isFiniteNumber(o.ltx) && o.ltx >= 0
        ? { op: "addWedge", center, axis, up, dx: o.dx, dy: o.dy, dz: o.dz, ltx: o.ltx }
        : null;
    }
    case "addHole": {
      const targets = asIdArray(o.targets);
      const position = asVec3(o.position);
      const axis = asNonZeroVec3(o.axis);
      return targets && position && axis && isPositive(o.radius) && isPositive(o.depth)
        ? { op: "addHole", targets, position, axis, radius: o.radius, depth: o.depth }
        : null;
    }
    case "addCounterboreHole": {
      const targets = asIdArray(o.targets);
      const position = asVec3(o.position);
      const axis = asNonZeroVec3(o.axis);
      return targets && position && axis && isPositive(o.radius) && isPositive(o.depth)
        && isPositive(o.cbRadius) && o.cbRadius > o.radius
        && isPositive(o.cbDepth) && o.cbDepth < o.depth
        ? { op: "addCounterboreHole", targets, position, axis, radius: o.radius, depth: o.depth, cbRadius: o.cbRadius, cbDepth: o.cbDepth }
        : null;
    }
    case "addCountersinkHole": {
      const targets = asIdArray(o.targets);
      const position = asVec3(o.position);
      const axis = asNonZeroVec3(o.axis);
      return targets && position && axis && isPositive(o.radius) && isPositive(o.depth)
        && isPositive(o.csRadius) && o.csRadius > o.radius
        && isFiniteNumber(o.csAngleDeg) && o.csAngleDeg > 0 && o.csAngleDeg < 180
        ? { op: "addCountersinkHole", targets, position, axis, radius: o.radius, depth: o.depth, csRadius: o.csRadius, csAngleDeg: o.csAngleDeg }
        : null;
    }
    case "addEllipseProfile": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      const up = asNonZeroVec3(o.up);
      return center && normal && up && notParallel(normal, up)
        && isPositive(o.radiusX) && isPositive(o.radiusY)
        ? { op: "addEllipseProfile", center, normal, up, radiusX: o.radiusX, radiusY: o.radiusY }
        : null;
    }
    case "addRoundedRectangleProfile": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      const up = asNonZeroVec3(o.up);
      return center && normal && up && notParallel(normal, up)
        && isPositive(o.width) && isPositive(o.height) && isPositive(o.cornerRadius)
        && 2 * o.cornerRadius < Math.min(o.width, o.height)
        ? { op: "addRoundedRectangleProfile", center, normal, up, width: o.width, height: o.height, cornerRadius: o.cornerRadius }
        : null;
    }
    case "addSlotProfile": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      const up = asNonZeroVec3(o.up);
      return center && normal && up && notParallel(normal, up)
        && isPositive(o.length) && isPositive(o.width) && o.length > o.width
        ? { op: "addSlotProfile", center, normal, up, length: o.length, width: o.width }
        : null;
    }
    case "addTrapezoidProfile": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      const up = asNonZeroVec3(o.up);
      return center && normal && up && notParallel(normal, up)
        && isPositive(o.bottomWidth) && isPositive(o.topWidth) && isPositive(o.height)
        ? { op: "addTrapezoidProfile", center, normal, up, bottomWidth: o.bottomWidth, topWidth: o.topWidth, height: o.height }
        : null;
    }
    case "addPoint": {
      const position = asVec3(o.position);
      if (!position) return null;
      return o.coincident === "reuse" || o.coincident === "independent"
        ? { op: "addPoint", position, coincident: o.coincident }
        : { op: "addPoint", position };
    }
    case "addLine": {
      const start = asVec3(o.start);
      const end = asVec3(o.end);
      return start && end && !vecEqual(start, end) ? { op: "addLine", start, end } : null;
    }
    case "addArc": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      return center && normal && isPositive(o.radius)
        && isFiniteNumber(o.startAngleDeg) && isFiniteNumber(o.endAngleDeg)
        && o.startAngleDeg !== o.endAngleDeg
        ? { op: "addArc", center, normal, radius: o.radius, startAngleDeg: o.startAngleDeg, endAngleDeg: o.endAngleDeg }
        : null;
    }
    case "addPolyline": {
      const closed = o.closed === true;
      const points = asVec3Array(o.points, closed ? 3 : 2);
      // A closed polyline also needs distinct first/last (the closing edge is implicit).
      return points && (!closed || !vecEqual(points[0], points[points.length - 1]))
        ? { op: "addPolyline", points, closed }
        : null;
    }
    case "addThreePointArc": {
      const p1 = asVec3(o.p1);
      const p2 = asVec3(o.p2);
      const p3 = asVec3(o.p3);
      return p1 && p2 && p3 && !vecEqual(p1, p2) && !vecEqual(p2, p3) && !vecEqual(p1, p3)
        ? { op: "addThreePointArc", p1, p2, p3 }
        : null;
    }
    case "addSpline": {
      const points = asVec3Array(o.points, 2);
      return points ? { op: "addSpline", points } : null;
    }
    case "addParametricCurve": {
      const expr = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" && v.length <= 256 ? v : null);
      const x = expr(o.x);
      const y = expr(o.y);
      const z = o.z === undefined ? undefined : expr(o.z);
      const as = o.as === "polyline" ? "polyline" : "spline";
      const closed = o.closed === true;
      if (!x || !y || z === null) return null;
      if (!isFiniteNumber(o.sMin) || !isFiniteNumber(o.sMax) || o.sMax <= o.sMin) return null;
      if (!Number.isInteger(o.samples) || (o.samples as number) < 2 || (o.samples as number) > 2000) return null;
      const close = o.close === true;
      if (closed && (as !== "polyline" || (o.samples as number) < 3)) return null;
      if (close && ((o.samples as number) < 3 || o.guide === true)) return null;
      let plane: AddParametricCurveOp["plane"];
      if (o.plane !== undefined) {
        const pl = o.plane as Record<string, unknown> | null;
        const origin = pl && typeof pl === "object" ? asVec3(pl.origin) : null;
        const normal = pl && typeof pl === "object" ? asNonZeroVec3(pl.normal) : null;
        const up = pl && typeof pl === "object" ? asNonZeroVec3(pl.up) : null;
        if (!origin || !normal || !up || !notParallel(normal, up)) return null;
        plane = { origin, normal, up };
      }
      const cached = o.points === undefined ? null : asVec3Array(o.points, 2);
      return {
        op: "addParametricCurve", x, y, ...(cached ? { points: cached } : {}), ...(z !== undefined ? { z } : {}),
        sMin: o.sMin, sMax: o.sMax, samples: o.samples as number,
        ...(as === "polyline" ? { as } : {}), ...(closed && !close ? { closed } : {}), ...(close ? { close } : {}), ...(plane ? { plane } : {}),
      };
    }
    case "addBezier": {
      const controlPoints = asVec3Array(o.controlPoints, 2, false);
      return controlPoints ? { op: "addBezier", controlPoints } : null;
    }
    case "addEllipseArc": {
      const center = asVec3(o.center);
      const normal = asNonZeroVec3(o.normal);
      const up = asNonZeroVec3(o.up);
      return center && normal && up && notParallel(normal, up)
        && isPositive(o.radiusX) && isPositive(o.radiusY)
        && isFiniteNumber(o.startAngleDeg) && isFiniteNumber(o.endAngleDeg)
        && o.startAngleDeg !== o.endAngleDeg
        ? { op: "addEllipseArc", center, normal, up, radiusX: o.radiusX, radiusY: o.radiusY, startAngleDeg: o.startAngleDeg, endAngleDeg: o.endAngleDeg }
        : null;
    }
    case "addHelix": {
      const center = asVec3(o.center);
      const axis = asNonZeroVec3(o.axis);
      return center && axis && isPositive(o.radius) && isPositive(o.pitch) && isPositive(o.turns)
        ? { op: "addHelix", center, axis, radius: o.radius, pitch: o.pitch, turns: o.turns }
        : null;
    }
    case "addSurfaceFromLines": {
      const edges = asIdArray(o.edges, 3); // a closed loop needs at least 3 edges
      return edges ? { op: "addSurfaceFromLines", edges } : null;
    }
    case "addSurfaceFilling": {
      const edges = asEdgeIdArray(o.edges, 3); // a filled patch needs at least 3 boundary edges
      return edges ? { op: "addSurfaceFilling", edges } : null;
    }
    case "addVolumeFromSurfaces": {
      const faces = asIdArray(o.faces, 4); // a closed volume needs at least 4 faces
      return faces ? { op: "addVolumeFromSurfaces", faces } : null;
    }
    case "align": {
      const targets = asIdArray(o.targets);
      const axis = o.axis;
      const extent = o.extent;
      return targets &&
        (axis === "x" || axis === "y" || axis === "z") &&
        (extent === "min" || extent === "center" || extent === "max") &&
        isFiniteNumber(o.to)
        ? { op: "align", targets, axis, extent, to: o.to }
        : null;
    }
    case "patternLinear": {
      const targets = asIdArray(o.targets);
      const direction = asNonZeroVec3(o.direction);
      return targets && direction && isFiniteNumber(o.spacing) && o.spacing !== 0 && isCountAtLeast(o.count, 2)
        ? { op: "patternLinear", targets, direction, spacing: o.spacing, count: o.count }
        : null;
    }
    case "patternPoints": {
      const targets = asIdArray(o.targets);
      const point = (v: unknown): PatternPoint | null => (typeof v === "string" ? (/^point-\d+$/.test(v) ? v : null) : asVec3(v));
      const base = point(o.base);
      const points = Array.isArray(o.points) && o.points.length > 0 && o.points.length <= MAX_PATTERN_POINTS ? o.points.map(point) : null;
      return targets && base !== null && points && points.every((p) => p !== null)
        ? { op: "patternPoints", targets, base, points: points as PatternPoint[] }
        : null;
    }
    case "patternPath": {
      const targets = asIdArray(o.targets);
      const pathEdges = asIdArray(o.pathEdges);
      if (!targets || !pathEdges || (o.count === undefined) === (o.spacing === undefined)) return null;
      if (o.align !== undefined && typeof o.align !== "boolean") return null;
      const align = o.align === true ? { align: true } : {};
      if (o.count !== undefined) {
        return Number.isInteger(o.count) && (o.count as number) >= 2 && (o.count as number) <= MAX_PATTERN_PATH_COUNT
          ? { op: "patternPath", targets, pathEdges, count: o.count as number, ...align }
          : null;
      }
      return isFiniteNumber(o.spacing) && (o.spacing as number) > 0
        ? { op: "patternPath", targets, pathEdges, spacing: o.spacing as number, ...align }
        : null;
    }
    case "patternCircular": {
      const targets = asIdArray(o.targets);
      if (!targets) return null;
      if (!isFiniteNumber(o.angleDeg) || !isCountAtLeast(o.count, 2)) return null;
      const hasMidaxis = o.midaxisOf !== undefined;
      if (hasMidaxis) {
        const midaxisOf = asMidaxisPair(o.midaxisOf);
        if (!midaxisOf) return null;
        if (o.axisPoint !== undefined || o.axisDir !== undefined) return null;
        return { op: "patternCircular", targets, midaxisOf, angleDeg: o.angleDeg as number, count: o.count as number } as PatternCircularOp;
      }
      const axisPoint = asVec3(o.axisPoint);
      const axisDir = asNonZeroVec3(o.axisDir);
      return axisPoint && axisDir ? { op: "patternCircular", targets, axisPoint, axisDir, angleDeg: o.angleDeg as number, count: o.count as number } : null;
    }
    default:
      return null;
  }
}
