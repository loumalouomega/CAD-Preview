/**
 * The shared, kernel-agnostic mesh-generation options model. Pure and
 * vscode-free so it unit-tests headless and is imported by both the host
 * (GMSH) and any panel wiring. Mirrors the shape of `editOps.ts`, but unlike
 * `EditOp` this is a single flat options bag rather than a discriminated
 * union, so {@link validateMeshOptions} clamps/defaults individually invalid
 * fields rather than rejecting the whole object — the object itself is only
 * rejected outright when `raw` isn't an object at all.
 */

import type { Part } from "./protocol";
import { DEFAULT_MPC_VARIABLES, type MpcFacts } from "./hangingConstraints";

/**
 * The element *geometry* to generate. `"simplex"` is Gmsh's native
 * triangles/tetrahedra; `"subdivided"` recombines into all-quadrilateral (2D)
 * / all-hexahedral (3D) cells. `"hexDominant"` (3D only) is the RTree
 * hex-tet hybrid recombiner (`Mesh.Algorithm3D = 9` + `Mesh.Recombine3DAll =
 * 1`) — non-functional in the gmsh-wasm build this codebase used to bundle
 * (every variant probed produced pure tetrahedra or threw), but confirmed
 * working after the 0.3.0 upgrade (see the "Meshing (GMSH-JS)" section of
 * AGENTS.md for the wasm32-stack-overflow root cause that fix addressed, and
 * "Hex-dominant FE meshing" for this option's own verification trail — a
 * mesh in this mode always contains a third gmsh element type, 140
 * ("trihedron", a tet/hex transition connector), whose node geometry cannot
 * be verified against this WASM build (`getElementProperties(140)` throws) —
 * every consumer of raw element types treats it as an unmapped type and
 * skips it gracefully, EXCEPT Kratos MDPA export, which has no geometry to
 * represent it at all and rejects a hex-dominant mesh outright with an
 * actionable error). See `doc/gmsh-integration.md`'s "Element shapes".
 */
export type MeshElementShape = "simplex" | "subdivided" | "hexDominant";

/**
 * Which volume mesher `generateMesh`/`exportMeshFormat`/`exportMdpa` use for
 * a mesh-format ("skin mesh") source. `"gmsh"` (the default) is the existing
 * `classifySurfaces`/`createGeometry`/`addSurfaceLoop`/`addVolume` path —
 * fast, but needs a watertight/manifold/well-oriented boundary. `"ftetwild"`
 * is `src/ftetwildService.ts`'s fTetWild tetrahedralizer — built specifically
 * to survive the dirty triangle soups (holes, self-intersections,
 * non-manifold edges) that make the Gmsh path throw "STL classification
 * produced no surfaces" or worse. Meaningless for a B-rep source (Gmsh
 * already has exact geometry there — nothing to be robust against) or for
 * `dimension !== 3` (fTetWild is a volume mesher only); both degrade to
 * `"gmsh"` with a warning rather than erroring — see `populateMeshedModel`'s
 * doc comment in `gmshService.ts`. `"octree"` is `src/octreeService.ts`'s
 * meshio++ octree: a conforming hex-dominant volume (hexahedra, pyramids and
 * tetrahedra) built from the tessellated skin of EITHER source kind. It has
 * no face correlation, so Parts and physical groups are not preserved, and
 * Gmsh-only options are refused by name — see `gmshService.ts`'s
 * `octreeUnsupportedOptions`. `"meshiopp"` is the full meshio++ volume chain:
 * an exact B-rep surface (or a mesh-format skin), octree tets, then
 * `adaptVolume` grading and quality improvement under a boundary bound. It is
 * B-rep-only for the exact-surface route but accepts any 3D mesh source; only
 * `dimension !== 3` falls back to `"gmsh"`. Parts are never preserved.
 */
export type MeshEngine = "gmsh" | "ftetwild" | "octree" | "octreemesh" | "meshcad" | "meshiopp";

/** Facts an `engine: "meshcad"` generate reports — the subset of meshio++'s
 * `meshCadSurface` report that says how good the surface is. Parts are never
 * preserved; quality bounds are facts, never promises. */
export interface MeshCadStats {
  /** Resolved target edge length (mm) — `sizeMax`, or bbox diagonal / 20 when unset. */
  targetSize: number;
  /** 1 linear, 2 `triangle6`, 3 `triangle10`. */
  order: 1 | 2 | 3;
  numFaces: number;
  numFailed: number;
  numTriangles: number;
  numPoints: number;
  /** 0/0/0 = a watertight, consistently wound surface. */
  numOpenEdges: number;
  numNonManifoldEdges: number;
  numMisorientedEdges: number;
  minAngleDeg: number;
  maxAngleDeg: number;
  minEdge: number;
  maxEdge: number;
  numRefinementPoints: number;
  /** Faces whose `minAngle` bound a sharp corner made unreachable. */
  numFacesBelowBound: number;
  numSmoothed: number;
  numCurvedStraightened: number;
  /** Present when `MeshOptions.prismLayers` ran: the layer facts (the counts above describe the SURFACE the layers grew from). */
  prismLayers?: PrismLayersStats;
  /** Present when the interior behind the inward layer cap was filled (always, in this build). */
  prismFill?: PrismFillStats;
  /** meshio++'s own warnings plus this engine's, verbatim. */
  warnings: string[];
}

/**
 * Prism (wedge) layers over the `meshcad` surface (meshio++ 17.23 3-D
 * `boundaryLayer`). NOT {@link MeshBoundaryLayer}, the Gmsh 2-D Part field.
 * Under the FE-mesh engine the layers grow INWARD and the interior behind the
 * cap is filled with tetrahedra, giving a full volume mesh; the standalone
 * `grow_prism_layers` route keeps its own `reverse` choice and returns the
 * shell. Lengths are in the model's native mm (scaled for an export unit by
 * {@link scaleMeshOptionsForUnit}; `growth` never).
 */
export interface MeshPrismLayers {
  /** First layer thickness (mm, > 0). */
  firstHeight: number;
  /** Layers, 1–{@link PRISM_LAYERS_LIMIT}. */
  numLayers: number;
  /** Each layer's thickness over the one before, 1–10. */
  growth: number;
  /** Grow against the faces' normals. Under engine `meshcad` this is forced on (the volume behind the cap needs inward growth); the standalone `grow_prism_layers` route honours it as given. Omitted when false. */
  reverse?: boolean;
  /** How a folding point gives way; omitted for the default `"points"`. */
  collapse?: "points" | "layers";
}

export const PRISM_LAYERS_LIMIT = 1000;
export const DEFAULT_PRISM_LAYERS: MeshPrismLayers = { firstHeight: 0.1, numLayers: 3, growth: 1.2 };

/** Achieved-vs-planned facts of a prism-layer run (`MeshCadStats.prismLayers`). */
export interface PrismLayersStats {
  numCells: number;
  numWedges: number;
  numPyramids: number;
  numTetrahedra: number;
  numShrunk: number;
  numCollapsed: number;
  numFewerLayers: number;
  numFrontCrossings: number;
  minScaledJacobian: number;
  minThickness: number;
  maxThickness: number;
  /** `firstHeight·(growth^n − 1)/(growth − 1)`. */
  plannedThickness: number;
  capClosed: boolean;
  warnings: string[];
}

/** Facts about the tetrahedral fill inside the inward prism cap. The fill's
 * tetrahedra are welded to the cap nodes by exact coordinate (the cap itself
 * is never remeshed); `relativeVolumeDrift` compares the fill's own signed
 * volume with the volume the cap encloses. */
export interface PrismFillStats {
  numInteriorTetrahedra: number;
  /** Nodes Gmsh added inside the cap; the cap's own nodes are reused exactly. */
  numInteriorNodes: number;
  numCapTriangles: number;
  /** Cap triangles Gmsh kept unchanged; must equal `numCapTriangles`. */
  numCapTrianglesPreserved: number;
  /** Volume enclosed by the inward cap (positive, |divergence theorem|). */
  enclosedVolume: number;
  /** Signed volume of the fill tetrahedra. */
  fillVolume: number;
  /** (fill − enclosed) / enclosed; machine-precision noise on a correct fill. */
  relativeVolumeDrift: number;
}

/**
 * Tolerant parse of a stored/incoming prism-layer request: an out-of-range or
 * non-object value is dropped (`undefined` = off), never a crash. Optional
 * fields are omitted when default so a sidecar stays byte-stable.
 */
/** The height of a whole stack of prism layers. */
export function prismTotalHeight(layers: MeshPrismLayers): number {
  const { firstHeight, numLayers, growth } = layers;
  return growth === 1 ? firstHeight * numLayers : (firstHeight * (growth ** numLayers - 1)) / (growth - 1);
}

export function validateMeshPrismLayers(raw: unknown): MeshPrismLayers | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (!(isFiniteNumber(o.firstHeight) && o.firstHeight > 0)) return undefined;
  const numLayers = isFiniteNumber(o.numLayers) ? Math.round(o.numLayers) : DEFAULT_PRISM_LAYERS.numLayers;
  if (numLayers < 1 || numLayers > PRISM_LAYERS_LIMIT) return undefined;
  const growth = isFiniteNumber(o.growth) ? o.growth : DEFAULT_PRISM_LAYERS.growth;
  if (growth < 1 || growth > 10) return undefined;
  const out: MeshPrismLayers = { firstHeight: o.firstHeight, numLayers, growth };
  if (o.reverse === true) out.reverse = true;
  if (o.collapse === "layers") out.collapse = "layers";
  return out;
}

/** One-line readout of a meshcad generate for the panel status line. */
export function meshcadSummary(stats: MeshCadStats): string {
  const closed = stats.numOpenEdges + stats.numNonManifoldEdges + stats.numMisorientedEdges === 0 ? "closed" : `${stats.numOpenEdges} open edges`;
  const below = stats.numFacesBelowBound > 0 ? ` · ${stats.numFacesBelowBound} face(s) below the angle bound` : "";
  const failed = stats.numFailed > 0 ? ` · ${stats.numFailed} face(s) failed` : "";
  if (stats.prismLayers) {
    const p = stats.prismLayers;
    const short = p.numShrunk + p.numCollapsed + p.numFewerLayers > 0 ? " · thinner than planned in places" : "";
    const interior = stats.prismFill ? `${stats.prismFill.numInteriorTetrahedra} interior tets` : "interior not meshed";
    return `Mesh-CAD prism layers: ${p.numWedges} wedges · ${interior} · thickness ${p.minThickness.toPrecision(3)}–${p.maxThickness.toPrecision(3)} of ${p.plannedThickness.toPrecision(3)} planned · min scaled Jacobian ${p.minScaledJacobian.toFixed(2)}${short} · Parts not preserved`;
  }
  return `Mesh-CAD surface: ${stats.numTriangles} tri · min angle ${stats.minAngleDeg.toFixed(1)}° · ${closed}${below}${failed} · Parts not preserved`;
}

/** Outputs of meshio++ 17.13's `octreeMesh` (`engine: "octreemesh"`). The
 * castellated output has hanging nodes and surrogate boundary faces, which no
 * downstream reader here accepts as a conforming mesh, so it is NOT offered. */
export type OctreeMeshOutput = "tet" | "hex";
export const OCTREE_MESH_OUTPUTS: readonly OctreeMeshOutput[] = ["tet", "hex"];
/** Hexahedral octree-mesh grading (meshio++ 17.23): one grid at the skin's size, or the octree's own grading through dual transition schemes. */
export type OctreeMeshHexGrading = "uniform" | "graded";
export const OCTREE_MESH_HEX_GRADINGS: readonly OctreeMeshHexGrading[] = ["uniform", "graded"];
/** Graded hexahedral octree 2:1 balance (meshio++ 23.0.0): across faces/edges/corners (`"strong"`, default) or faces only (`"weak"`). */
export type OctreeMeshHexBalance = "strong" | "weak";
export const OCTREE_MESH_HEX_BALANCES: readonly OctreeMeshHexBalance[] = ["strong", "weak"];

/** Most `meshcadSmoothIterations` offered. */
export const MESHCAD_SMOOTH_LIMIT = 100;

/** Deepest `octreeMeshLevels` offered (leaf edge = maxSize / 2^levels). */
export const OCTREE_MESH_LEVELS_LIMIT = 4;

/** Deepest `octreeMaxLevel` offered. Cell count grows roughly 4x per level on a
 * surface, so level 6 is already a very large mesh; meshio++'s own `maxCells`
 * guard ends anything past it with a plain error. */
export const OCTREE_MAX_LEVEL_LIMIT = 6;

/** What `engine: "octree"` emits where a fine leaf meets a coarse one.
 * `"templates"` = a conforming hex/pyramid/tet transition; `"hanging"` = all
 * hexahedra, with the hanging nodes left in place and tied to their parent
 * corners by multi-point constraints (MDPA/Kratos only — see
 * `hangingConstraints.ts`). `"polyhedra"` is never offered: the MDPA writer
 * refuses `polyhedron` blocks. */
export type OctreeTransition = "templates" | "hanging";
export const OCTREE_TRANSITIONS: readonly OctreeTransition[] = ["templates", "hanging"];

/** Most variables one hanging-node constraint set can tie. */
export const MPC_VARIABLES_LIMIT = 8;

/** Kratos variable names: an identifier. */
const MPC_VARIABLE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Cleans a caller's variable list: trimmed identifiers, de-duplicated in order,
 * at most {@link MPC_VARIABLES_LIMIT}; `undefined` when nothing usable remains. */
export function validateMpcVariables(raw: unknown): string[] | undefined {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,;]+/) : [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (MPC_VARIABLE_RE.test(name) && !out.includes(name)) out.push(name);
    if (out.length >= MPC_VARIABLES_LIMIT) break;
  }
  return out.length > 0 ? out : undefined;
}

/** Facts an octree generate reports (the type is here, not in `octreeService.ts`,
 * because the webview and the handoff manifest import it and that module
 * pulls in WASM services). Parts are never preserved by this engine. */
export interface OctreeStats {
  maxLevel: number;
  /** The snap actually applied: `false` under `transition: "hanging"`, whose
   * constraints are exact only for unmoved nodes. */
  snap: boolean;
  /** Which transition ran. */
  transition: OctreeTransition;
  numLeaves: number;
  numHanging: number;
  finestLevel: number;
  numSnapped: number;
  numRefused: number;
  elementMix: { hexahedra: number; pyramids: number; tetrahedra: number };
  /** Hanging-node constraints recovered from the leaf grid — set only for
   * `transition: "hanging"`. Mesh data, not Parts: never persisted or rebound. */
  constraints?: MpcFacts;
}

/** Facts an `engine: "octreemesh"` generate reports — the subset of meshio++'s
 * `OctreeMeshResult` that says how good the mesh is. Parts are never preserved. */
export interface OctreeMeshStats {
  output: OctreeMeshOutput;
  /** Resolved leaf-edge bounds, in the skin's own units (mm). */
  maxSize: number;
  minSize: number;
  numLeaves: number;
  numTetrahedra: number;
  numHexahedra: number;
  numInverted: number;
  /** Degrees; 0 for an all-hex output. */
  minDihedral: number;
  maxDihedral: number;
  minScaledJacobian: number;
  /** Two-sided distance between the output boundary and the skin. */
  hausdorffToSkin: number;
  numFeatureChains: number;
  numFeatureChainsMissed: number;
  numWarpRefused: number;
  /** meshio++ 23.0.0: how many alternate grids were tried when a hex had scaled Jacobian under 0.2. */
  numHexRetries?: number;
  /** meshio++ 19.0 volume-fix counters (tet output); absent from older results. */
  volumeFix?: OctreeMeshVolumeFix;
  /** meshio++'s own warnings, verbatim. */
  warnings: string[];
}

/** What meshio++ 19.0's tetrahedral volume fix did, as it reports it. */
export interface OctreeMeshVolumeFix {
  numGapsFilled: number;
  numGapsSkipped: number;
  numCollapsed: number;
  numReordered: number;
  numOverlaps: number;
  numCapsRemoved: number;
  numSplit: number;
  numSlivers: number;
  numUntangled: number;
}

/** Facts an `engine: "meshiopp"` generate reports. The surface is meshed first
 * (B-rep exact faces through `meshCadSurface`, or a mesh-format source's own
 * skin), an octree turns it into tets, and `adaptVolume` remeshes those to a
 * graded size field. Parts are never preserved. */
export interface MeshioppStats {
  /** Resolved target (finest) edge length in mm — `sizeMax`, or bbox diagonal / 20 when unset. */
  targetSize: number;
  /** Coarsest interior size after adaptation: `targetSize × 2^octreeMeshLevels`. */
  coarseSize: number;
  /** The resolved `octreeMeshLevels` used for {@link coarseSize}. */
  levels: number;
  /** What the surface stage produced, and whether it closed. */
  surface: MeshioppSurfaceStats;
  /** Tets the octree produced before adaptation. */
  numTetrahedraBefore: number;
  numTetrahedraAfter: number;
  numPointsBefore: number;
  numPointsAfter: number;
  minDihedralBefore: number;
  minDihedralAfter: number;
  maxDihedralAfter: number;
  meanQualityBefore: number;
  meanQualityAfter: number;
  /** Symmetric Hausdorff distance between the adapted boundary and the octree's own. */
  maxBoundaryDeviation: number;
  /** The bound `adaptVolume` resolved for that deviation (mm). */
  hausdorff: number;
  numCollapsed: number;
  numSplit: number;
  numSwapped: number;
  numSmoothed: number;
  /** Every edit class's refusal count, summed. */
  numRejected: number;
  iterations: number;
  /** meshio++'s own warnings plus this engine's, verbatim. */
  warnings: string[];
}

/** The surface stage's facts. For a B-rep source every field is present; a
 * mesh-format source carries no B-rep face report, so `numFaces`/`numFailed`
 * and the angle bounds are absent. */
export interface MeshioppSurfaceStats {
  source: "brep" | "mesh";
  /** Resolved target edge length (mm). */
  targetSize: number;
  numTriangles: number;
  numPoints: number;
  numFaces?: number;
  numFailed?: number;
  /** 0/0/0 = a watertight, consistently wound surface. B-rep only. */
  numOpenEdges?: number;
  numNonManifoldEdges?: number;
  numMisorientedEdges?: number;
  minAngleDeg?: number;
  maxAngleDeg?: number;
  warnings: string[];
}

/** One-line readout of a meshiopp generate for the panel status line. */
export function meshioppSummary(stats: MeshioppStats): string {
  const surface = stats.surface.source === "brep" ? `${stats.surface.numTriangles} tri surface` : `${stats.surface.numTriangles} tri skin`;
  const closed =
    stats.surface.numOpenEdges === undefined
      ? ""
      : stats.surface.numOpenEdges + (stats.surface.numNonManifoldEdges ?? 0) + (stats.surface.numMisorientedEdges ?? 0) === 0
        ? " closed"
        : ` · ${stats.surface.numOpenEdges} open edges`;
  return (
    `Meshio++: ${surface}${closed} · tets ${stats.numTetrahedraBefore} → ${stats.numTetrahedraAfter}` +
    ` · dihedral ${stats.minDihedralBefore.toFixed(1)}° → ${stats.minDihedralAfter.toFixed(1)}°` +
    ` · boundary moved ≤ ${stats.maxBoundaryDeviation.toPrecision(3)} (bound ${stats.hausdorff.toPrecision(3)})` +
    ` · ${stats.iterations} iteration(s) · Parts not preserved`
  );
}

/** One-line readout of an octreemesh generate for the panel status line. */
export function octreeMeshSummary(stats: OctreeMeshStats): string {
  const cells = stats.output === "tet" ? `${stats.numTetrahedra} tet` : `${stats.numHexahedra} hex`;
  const dihedral = stats.output === "tet" ? ` · dihedral ${stats.minDihedral.toFixed(1)}°–${stats.maxDihedral.toFixed(1)}°` : "";
  const features = stats.numFeatureChains > 0 ? ` · features ${stats.numFeatureChains - stats.numFeatureChainsMissed}/${stats.numFeatureChains}` : "";
  const fix = stats.volumeFix;
  const repaired = fix ? fix.numGapsFilled + fix.numCollapsed + fix.numReordered + fix.numCapsRemoved + fix.numSplit + fix.numSlivers + fix.numUntangled : 0;
  const repairs = repaired > 0 ? ` · volume fix ${repaired}` : "";
  const overlaps = fix && fix.numOverlaps > 0 ? ` · ${fix.numOverlaps} overlapping` : "";
  return `Octree-mesh ${stats.output}: ${cells} · min Jacobian ${stats.minScaledJacobian.toFixed(2)}${dihedral}${features}${repairs}${overlaps} · ${stats.numInverted} inverted · Parts not preserved`;
}

/** One-line readout of an octree generate for the panel status line. */
export function octreeSummary(stats: OctreeStats): string {
  const { hexahedra, pyramids, tetrahedra } = stats.elementMix;
  if (stats.transition === "hanging") {
    const c = stats.constraints;
    const ties = c ? `${c.hangingNodes} hanging node${c.hangingNodes === 1 ? "" : "s"} tied by ${c.constraints} MPC${c.constraints === 1 ? "" : "s"}` : "constraints not computed";
    return `Octree L${stats.maxLevel} hanging: ${hexahedra} hex · ${ties} · Parts not preserved`;
  }
  const snaps = stats.snap
    ? `snapped ${stats.numSnapped}${stats.numRefused > 0 ? `, refused ${stats.numRefused}` : ""}`
    : "snap off";
  return `Octree L${stats.maxLevel}: ${hexahedra} hex · ${pyramids} pyramid · ${tetrahedra} tet · ${snaps} · Parts not preserved`;
}

/** Post-generate optimisation pass — see `MeshOptions.optimize`. */
export type MeshOptimizeMode = "none" | "default" | "netgen" | "highOrder";

export interface MeshOptions {
  dimension: 1 | 2 | 3;
  sizeMin: number;
  sizeMax: number;
  algorithm2D: number; // Mesh.Algorithm
  algorithm3D: number; // Mesh.Algorithm3D
  elementOrder: 1 | 2;
  elementShape: MeshElementShape;
  /**
   * Post-generate mesh optimisation (probed live against
   * gmsh-wasm 0.3.0 on bull.stp — see `doc/gmsh-integration.md`): `"none"`
   * skips even the generate-time `Mesh.Optimize` flag; `"default"` is today's
   * behavior (generate-time flag only); `"netgen"` additionally runs
   * `model.mesh.optimize("Netgen")` (repeatable min/mean gain, but it refines
   * — +42% elements on the probe fixture — and it LINEARIZES a quadratic mesh
   * to tet4, warned about, never silent); `"highOrder"` runs
   * `optimize("HighOrderElastic")`, order-2 only (9 -> 4 invalid on the probe
   * fixture — an improvement, not a guarantee — and unprobed on linear
   * meshes, so a linear mesh warns and runs the default instead).
   * `"Relocate3D"` was probed and is deliberately NOT a mode: worst-element
   * minSICN came back bit-identical, i.e. a no-op on what matters.
   */
  optimize: MeshOptimizeMode;
  stlAngle: number; // classifySurfaces angle, degrees
  engine: MeshEngine;
  /** fTetWild's envelope size, as a fraction of the input's bounding-box
   * diagonal — smaller means more faithful to the input surface, and
   * slower. Only meaningful when `engine === "ftetwild"`. Gmsh's own
   * `idealEdgeLengthRel` equivalent is derived from `sizeMax` at call time
   * (see `populateMeshedModel`), not stored separately here, so the
   * existing size slider/presets keep working under either engine with no
   * new sizing UI. */
  ftetwildEpsRel: number;
  /** fTetWild: force the output boundary manifold. Only meaningful when
   * `engine === "ftetwild"`. */
  ftetwildManifoldSurface: boolean;
  /** fTetWild: coarsen the output after optimization (fewer, larger tets).
   * Only meaningful when `engine === "ftetwild"`. */
  ftetwildCoarsen: boolean;
  /** fTetWild: skip interior/exterior filtering and return the raw
   * tetrahedralization (convex-hull fill, not the part interior). Only
   * meaningful when `engine === "ftetwild"` — and almost never what a
   * meshing or repair caller wants; exposed strictly opt-in for inspection.
   * `numThreads` is deliberately NOT exposed: this repo always loads the
   * serial build, where it has no effect. */
  ftetwildDisableFiltering: boolean;
  /** Octree: deepest refinement level (1..{@link OCTREE_MAX_LEVEL_LIMIT}); the
   * root grid is split this many times near the skin. Only meaningful when
   * `engine === "octree"`. */
  octreeMaxLevel: number;
  /** Octree: move leaf nodes onto the skin (default on). Refused snaps are
   * counted and reported, never forced. Only meaningful when
   * `engine === "octree"`. */
  octreeSnap: boolean;
  /** Octree: what is emitted where a fine leaf meets a coarse one. `"hanging"`
   * gives an all-hexahedra mesh whose hanging nodes are tied by multi-point
   * constraints in MDPA; it forces `octreeSnap` off (a snapped hanging node
   * leaves its parent edge, so its constraint stops being exact). Only
   * meaningful when `engine === "octree"`. */
  octreeTransition: OctreeTransition;
  /** Kratos variables the hanging-node constraints tie (one block per variable
   * in the MDPA). Only used when `octreeTransition === "hanging"`. */
  mpcVariables: string[];
  /** Octree-mesh: `"tet"` = conforming graded tetrahedra fitted to the skin
   * (stuffing), `"hex"` = all-hexahedra by the octree dual. Only meaningful
   * when `engine === "octreemesh"`. */
  octreeMeshOutput: OctreeMeshOutput;
  /** Octree-mesh hexahedral output: `"graded"` keeps the octree's own grading
   * (fewer cells); absent means `"uniform"`. Optional and omitted when uniform
   * so a sidecar stays byte-stable. */
  octreeMeshHexGrading?: OctreeMeshHexGrading;
  /** Graded hexahedral octree 2:1 balance (meshio++ 23.0.0); absent means `"strong"`. */
  octreeMeshHexBalance?: OctreeMeshHexBalance;
  /** Hexahedral output (meshio++ 23.0.0): other grids tried when a hex has scaled Jacobian < 0.2 (upstream default 4). */
  octreeMeshHexRetries?: number;
  /** Octree-mesh: largest leaf edge in mm; `0` = automatic (one eighth of the
   * skin's bounding-box diagonal). meshio++'s own default is far finer (a
   * 10 mm cube becomes 516k tets), so the engine never passes "unset". Only
   * meaningful when `engine === "octreemesh"`. */
  octreeMeshMaxSize: number;
  /** Octree-mesh: refinement levels below `maxSize` (smallest leaf edge =
   * maxSize / 2^levels), 1..{@link OCTREE_MESH_LEVELS_LIMIT}. Under `"meshiopp"`
   * it is the grading control: adaptation grows the interior size up to
   * sizeMax × 2^levels. Only meaningful when `engine === "octreemesh"` or
   * `"meshiopp"`. */
  octreeMeshLevels: number;
  /** Mesh-CAD: refine until every triangle's smallest angle is at least this
   * (degrees, 0 ≤ x < 60); `0` keeps the unrefined mesh. Only meaningful when
   * `engine === "meshcad"` or `"meshiopp"` (its surface stage). */
  meshcadMinAngle: number;
  /** Mesh-CAD: passes of guarded smoothing (integer ≥ 0). Only meaningful when
   * `engine === "meshcad"` or `"meshiopp"`. */
  meshcadSmoothIterations: number;
  /** Mesh-CAD: size each region so a chord sits at most this far (mm) from the
   * surface; `0` is off. Only meaningful when `engine === "meshcad"` or
   * `"meshiopp"`. */
  meshcadCurvatureDeviation: number;
  /** Mesh-CAD: size each region so at least this many elements span its local
   * feature size; `0` is off. Only meaningful when `engine === "meshcad"` or
   * `"meshiopp"`. */
  meshcadCellsAcrossGaps: number;
  /** Mesh-CAD: largest size growth, `|grad h| ≤ grading − 1`; `0` is upstream's
   * 1.5. Acts only with curvature deviation or cells-across-gaps. Only
   * meaningful when `engine === "meshcad"`; under `"meshiopp"` a value above 1
   * is also adaptation's `hgrad`. */
  meshcadGrading: number;
  /**
   * Conformal multi-body meshing: call
   * `gmsh.model.occ.fragment` over every imported solid before meshing, so
   * touching solids share interface nodes. Parts are resolved AFTER the
   * renumbering via the existing bbox-centre match, so physical groups survive.
   * Defaults on: single-solid output is identical with and without it (probe:
   * block.stp 381 nodes / 1282 elements either way), multi-solid goes from
   * duplicate interface nodes (44 dups on two touching boxes) to zero. Only
   * meaningful for a B-rep source with 2+ volumes; mesh sources ignore it.
   */
  conformal: boolean;
  /**
   * Periodic node matching (roadmap "Periodic meshing"; representative-volume-
   * element studies): each entry makes the `slave` Part's face mesh a copy of
   * the `master` Part's, offset by `translation` (master position − slave
   * position, native mm). Each Part must resolve to exactly one surface, B-rep
   * sources only. Probed on block.stp: every node on the slave face has a
   * partner at exactly the translation, for Delaunay, HXT and Frontal.
   */
  periodic?: PeriodicPair[];
  /**
   * View-driven sizing (roadmap "View-driven mesh sizing"): per-point target
   * sizes steering the background mesh through a list-based `SP` view +
   * `PostView` field, joined into the shared `Min` background. B-rep sources
   * only; mesh sources and the fTetWild engine ignore it with a warning.
   * Optional: absent means no view (byte-stable sidecar when unused).
   */
  sizeField?: SizeFieldSample[];
  /**
   * Geometry-free box / sphere / cylinder size regions (roadmap "Refinement
   * regions"), joined into the shared `Min` background field. B-rep sources
   * and the Gmsh engine only; the octree, meshcad and fTetWild engines and mesh
   * sources refuse or warn by name. Optional: absent means none (byte-stable).
   */
  refinementRegions?: RefinementRegion[];
  /** Prism (wedge) layers over the `meshcad` surface — optional, omitted when off so a sidecar stays byte-stable. Only the `meshcad` engine honours it. */
  prismLayers?: MeshPrismLayers;
  /**
   * Advisory element budget (roadmap "Mesh size and memory budget preview"):
   * when the pre-generation estimate exceeds it the panel/tool WARNS — it
   * never blocks a generate. Optional: absent means no budget.
   */
  budgetElements?: number;
  /**
   * Growth-rate limit for volume sizing (roadmap "Physics-calibrated size
   * presets", probe step 2): element size grows from the wall as
   * `h(d) = h0 + (growthRate - 1) * d` (d = distance from the nearest wall
   * surface), capped at the effective sizeMax — a Gmsh `Distance` +
   * `MathEval` field joined into the shared `Min` background. `h0` is
   * `sizeMin` when set, else `sizeMax/4`. Only honoured by the gmsh engine
   * at dimension 3 (a 2-D generate sizes ON the walls, distance 0); other
   * engines refuse it by name. Optional: absent or <= 1 means no growth
   * field (byte-stable sidecar), dimensionless (never unit-scaled).
   */
  growthRate?: number;
  /**
   * Curvature-based sizing (roadmap "Physics-calibrated size presets"): the
   * Gmsh `Mesh.MeshSizeFromCurvature` element count per full 2π (a positive
   * integer, e.g. 21 ≈ COMSOL's 0.3 curvature factor via
   * `curvatureElementsForFactor`). Gmsh engine only; other engines refuse it
   * by name / warn, and it is ignored on sources with no curvature. Optional:
   * absent or 0 keeps the old forced 0 (byte-stable sidecar).
   */
  curvatureElements?: number;
  /**
   * Narrow-region element count (roadmap "Physics-calibrated size presets"): for every
   * annular or facing-plane passage `analyze_passages` finds on a B-rep, request at
   * least this many elements across it (Gmsh Constant fields of width / count on both
   * faces, composed into the shared Min background). Positive integer, Gmsh engine
   * only; other engines refuse it by name or warn. Optional: absent = off, byte-stable
   * sidecar.
   */
  narrowRegionCells?: number;
  /**
   * Partitioned Kratos MDPA export (roadmap "KaHIP partitioning"): the number
   * of MPI ranks to split the domain cells over, one `<stem>_<rank>.mdpa` per
   * rank plus a `<stem>.partition.json` manifest. Only the two MDPA export
   * formats read it. Optional and kept only when ≥ 2 (absent = one serial file,
   * byte-stable sidecar), at most {@link MAX_MDPA_RANKS}.
   */
  mdpaRanks?: number;
  /** Partitioner for {@link MeshOptions.mdpaRanks}; absent means `"auto"` (KaHIP when linked, else SFC). */
  mdpaPartitionMethod?: MdpaPartitionMethod;
}

/** Most MPI ranks one partitioned MDPA export may ask for. */
export const MAX_MDPA_RANKS = 64;

export type MdpaPartitionMethod = "auto" | "kahip" | "sfc";
export const MDPA_PARTITION_METHODS: readonly MdpaPartitionMethod[] = ["auto", "kahip", "sfc"];

/** One periodic face pair, by Part name; see {@link MeshOptions.periodic}. */
export interface PeriodicPair {
  slave: string;
  master: string;
  translation: [number, number, number];
}

/** One view-driven sizing sample (roadmap "View-driven mesh sizing"): a target
 * element size at a model-space point. The mesher interpolates between samples
 * through a Gmsh list-based `SP` view + `PostView` background field, so a
 * caller can refine where `measure_mesh_deviation` reported the worst error
 * without touching Parts. Lengths are in the model's own unit (scaled by
 * {@link scaleMeshOptionsForUnit} for unit-converted exports, like every other
 * mesh length); `size` is a target edge length, not a certified bound. */
export interface SizeFieldSample {
  point: [number, number, number];
  size: number;
}

/** Maximum samples kept per generate — bounds the list-view payload
 * (`SP` carries 4 doubles per sample). Pure truncation (first N win) keeps
 * `validateMeshOptions` total: callers building a dense per-vertex field
 * should downsample first. */
export const MAX_SIZE_FIELD_SAMPLES = 20000;

/** Tolerant parse: non-objects and malformed entries are dropped, never the
 * whole list; an empty result is `undefined` (absent, byte-stable sidecar). */
export function validateSizeField(raw: unknown): SizeFieldSample[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SizeFieldSample[] = [];
  for (const e of raw) {
    if (out.length >= MAX_SIZE_FIELD_SAMPLES) break;
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    const r = e as Record<string, unknown>;
    const p = r.point;
    const s = r.size;
    if (!Array.isArray(p) || p.length !== 3 || !p.every(isFiniteNumber)) continue;
    if (!isFiniteNumber(s) || s <= 0) continue;
    out.push({ point: [p[0], p[1], p[2]], size: s });
  }
  return out.length > 0 ? out : undefined;
}

type Vec3 = [number, number, number];

/**
 * Refinement regions (roadmap "Refinement regions"): a geometry-free box,
 * sphere or cylinder in model space inside which the mesh is requested at
 * `sizeIn`, joined into the shared `Min` background field. Lengths are in the
 * model's own unit (scaled by {@link scaleMeshOptionsForUnit} like every other
 * mesh length). Measured on gmsh-wasm 0.4.0 (`scripts/probe/examples/gmsh-refinement-regions.ts`):
 * the achieved mean tetrahedron edge is about 1.4× `sizeIn` (Gmsh's size
 * convention, the same as a Part's `meshSize`), and a region only a couple of
 * element sizes across barely refines. `thickness` is the distance over which
 * the size grows back to the global one; Gmsh's `Cylinder` field has no
 * transition, so a cylinder carries none.
 */
export type RefinementRegion =
  | { kind: "sphere"; center: Vec3; radius: number; sizeIn: number; thickness: number; name?: string }
  | { kind: "box"; min: Vec3; max: Vec3; sizeIn: number; thickness: number; name?: string }
  | { kind: "cylinder"; center: Vec3; axis: Vec3; radius: number; sizeIn: number; name?: string };

export const REFINEMENT_REGION_KINDS: readonly RefinementRegion["kind"][] = ["sphere", "box", "cylinder"];

/** Most regions kept per generate — each is a Gmsh field evaluated per sample point. */
export const MAX_REFINEMENT_REGIONS = 64;

const vec3Of = (v: unknown): Vec3 | null => (Array.isArray(v) && v.length === 3 && v.every(isFiniteNumber) ? [v[0], v[1], v[2]] : null);

/** Tolerant parse: a malformed region is dropped, never the whole list; an empty
 * result is `undefined` (absent, byte-stable sidecar). */
export function validateRefinementRegions(raw: unknown): RefinementRegion[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RefinementRegion[] = [];
  for (const e of raw) {
    if (out.length >= MAX_REFINEMENT_REGIONS) break;
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    const r = e as Record<string, unknown>;
    if (!isFiniteNumber(r.sizeIn) || r.sizeIn <= 0) continue;
    const thickness = isFiniteNumber(r.thickness) && r.thickness >= 0 ? r.thickness : 0;
    const name = typeof r.name === "string" && r.name.trim() !== "" ? r.name.trim().slice(0, 64) : undefined;
    const named = name !== undefined ? { name } : {};
    if (r.kind === "sphere") {
      const center = vec3Of(r.center);
      if (!center || !isFiniteNumber(r.radius) || r.radius <= 0) continue;
      out.push({ kind: "sphere", center, radius: r.radius, sizeIn: r.sizeIn, thickness, ...named });
    } else if (r.kind === "box") {
      const min = vec3Of(r.min);
      const max = vec3Of(r.max);
      if (!min || !max) continue;
      // Corners may arrive in either order; a flat (zero-extent) box is not a region.
      const lo: Vec3 = [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])];
      const hi: Vec3 = [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])];
      if (hi[0] <= lo[0] || hi[1] <= lo[1] || hi[2] <= lo[2]) continue;
      out.push({ kind: "box", min: lo, max: hi, sizeIn: r.sizeIn, thickness, ...named });
    } else if (r.kind === "cylinder") {
      const center = vec3Of(r.center);
      const axis = vec3Of(r.axis);
      if (!center || !axis || (axis[0] === 0 && axis[1] === 0 && axis[2] === 0)) continue;
      if (!isFiniteNumber(r.radius) || r.radius <= 0) continue;
      out.push({ kind: "cylinder", center, axis, radius: r.radius, sizeIn: r.sizeIn, ...named });
    }
  }
  return out.length > 0 ? out : undefined;
}

/** Multiplies every length of a region by `factor` (unit conversion). */
export function scaleRefinementRegion(r: RefinementRegion, factor: number): RefinementRegion {
  const s = (v: Vec3): Vec3 => [v[0] * factor, v[1] * factor, v[2] * factor];
  switch (r.kind) {
    case "sphere":
      return { ...r, center: s(r.center), radius: r.radius * factor, sizeIn: r.sizeIn * factor, thickness: r.thickness * factor };
    case "box":
      return { ...r, min: s(r.min), max: s(r.max), sizeIn: r.sizeIn * factor, thickness: r.thickness * factor };
    case "cylinder":
      return { ...r, center: s(r.center), axis: s(r.axis), radius: r.radius * factor, sizeIn: r.sizeIn * factor };
  }
}

/** True when a region lies wholly outside the axis-aligned box `[min, max]`
 * (the model's bounding box, the same unit as the region). A cylinder is
 * bounded by its end discs' enclosing box, which is conservative: it never
 * reports a region that touches the model as outside. */
export function regionOutsideBounds(r: RefinementRegion, min: Vec3, max: Vec3): boolean {
  let lo: Vec3;
  let hi: Vec3;
  if (r.kind === "box") {
    lo = r.min;
    hi = r.max;
  } else if (r.kind === "sphere") {
    lo = [r.center[0] - r.radius, r.center[1] - r.radius, r.center[2] - r.radius];
    hi = [r.center[0] + r.radius, r.center[1] + r.radius, r.center[2] + r.radius];
  } else {
    // Enclosing box of the capped cylinder: |axis| ends, radius in every direction.
    const e = [r.axis[0], r.axis[1], r.axis[2]].map((a) => Math.abs(a) + r.radius);
    lo = [r.center[0] - e[0], r.center[1] - e[1], r.center[2] - e[2]];
    hi = [r.center[0] + e[0], r.center[1] + e[1], r.center[2] + e[2]];
  }
  const t = r.kind === "cylinder" ? 0 : r.thickness;
  for (let i = 0; i < 3; i++) if (hi[i] + t < min[i] || lo[i] - t > max[i]) return true;
  return false;
}

/** Tolerant parse: bad entries are dropped, never the whole list. */
export function validatePeriodicPairs(raw: unknown): PeriodicPair[] {
  if (!Array.isArray(raw)) return [];
  const out: PeriodicPair[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    const t = r.translation;
    if (typeof r.slave !== "string" || !r.slave || typeof r.master !== "string" || !r.master || r.slave === r.master) continue;
    if (!Array.isArray(t) || t.length !== 3 || !t.every(isFiniteNumber)) continue;
    if (t[0] === 0 && t[1] === 0 && t[2] === 0) continue;
    out.push({ slave: r.slave, master: r.master, translation: [t[0], t[1], t[2]] });
  }
  return out;
}

/**
 * Structured (transfinite) meshing divisions for one `Part` (roadmap "Structured meshing per Part"):
 * every meshed edge of the part's entities gets exactly this many nodes, so
 * a regular region meshes as an exact mapped grid instead of unstructured
 * tets. A count, not a length — unit conversion never touches it.
 */
export interface MeshStructured {
  divisions: number; // nodes per edge (>= 2; 2 degenerates to one element per edge)
  /**
   * Optional non-uniform edge grading: Gmsh's `"Progression"` coefficient on
   * every transfinite curve (`> 0`, not 1; 1 is the same as absent). Omitted
   * means uniform divisions, so existing sidecars stay byte-identical.
   */
  grading?: number;
  /**
   * Divide each edge by the mesh size of the Part (or of the whole mesh), and
   * use `divisions` as the least. Opposite edges of a block still agree, so a
   * group of them follows its middle length.
   */
  bySize?: true;
}

/**
 * Validates one raw value into a clean {@link MeshStructured}, or `undefined`
 * — all-or-nothing like {@link validateMeshGrading} (a fractional or sub-2
 * count has no sensible reading), same tolerant-parse convention: a `Part`
 * with an invalid value keeps everything except the structuring. A malformed
 * `grading` drops the whole struct (never half-applies a uniform fallback).
 */
export function validateMeshStructured(raw: unknown): MeshStructured | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const divisions = o.divisions;
  if (typeof divisions !== "number" || !Number.isInteger(divisions) || divisions < 2) return undefined;
  const bySize = o.bySize === true ? { bySize: true as const } : {};
  if (o.grading === undefined) return { divisions, ...bySize };
  if (typeof o.grading !== "number" || !Number.isFinite(o.grading) || o.grading <= 0 || Math.abs(o.grading - 1) < 1e-12) return undefined;
  return { divisions, grading: o.grading, ...bySize };
}

/**
 * Swept hexahedral meshing of a Part's prismatic solids: one end face is
 * meshed with quadrilaterals and carried along in `layers` hexahedral layers
 * per solid, through every swept solid stacked on it (`sweepLayout.ts`). A
 * solid that cannot be swept is refused by name at generate. B-rep sources,
 * dimension 3, gmsh engine only.
 */
export interface MeshSwept {
  layers: number; // hexahedral layers along the sweep (>= 1)
}

/** Validates one raw value into a clean {@link MeshSwept}, or `undefined` (all-or-nothing, like {@link validateMeshStructured}). */
export function validateMeshSwept(raw: unknown): MeshSwept | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const layers = (raw as Record<string, unknown>).layers;
  if (typeof layers !== "number" || !Number.isInteger(layers) || layers < 1) return undefined;
  return { layers };
}

/**
 * Anisotropic boundary layer hugging a `Part`'s wall curves on a **2-D** mesh
 * (roadmap "Anisotropic boundary layers"): a Gmsh `BoundaryLayer` field — rows
 * of thin elements whose height grows geometrically from `wallSize` by
 * `growthRatio` until `thickness` is spent. All three lengths are in the
 * model's own unit (see {@link scalePartsMeshSizeForUnit}); `growthRatio` is
 * dimensionless. `quads` (default on) recombines the layer rows into
 * quadrilaterals, the usual wall treatment.
 */
export interface MeshBoundaryLayer {
  wallSize: number;
  growthRatio: number;
  thickness: number;
  quads: boolean;
}

/**
 * Validates one raw value into a clean {@link MeshBoundaryLayer}, or
 * `undefined` — all-or-nothing like {@link validateMeshGrading}. A
 * `thickness` below `wallSize` would leave zero layers, and a `growthRatio`
 * below 1 would shrink them, so neither has a sensible reading.
 */
export function validateMeshBoundaryLayer(raw: unknown): MeshBoundaryLayer | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const { wallSize, growthRatio, thickness } = o;
  if (
    !isFiniteNumber(wallSize) ||
    !isFiniteNumber(growthRatio) ||
    !isFiniteNumber(thickness) ||
    wallSize <= 0 ||
    growthRatio < 1 ||
    thickness < wallSize
  ) {
    return undefined;
  }
  return { wallSize, growthRatio, thickness, quads: o.quads !== false };
}

/**
 * Why a 2-D algorithm cannot carry a boundary layer, or `null` when it can.
 * Measured on gmsh-wasm 0.3.0 and 0.4.0 (`scripts/probe/examples/gmsh-boundary-layer.ts`'s
 * algorithm matrix): Automatic (2), Delaunay (5), Frontal-Delaunay (6) and
 * Frontal-Delaunay for Quads (8) grade the wall with or without recombination, and MeshAdapt (1)
 * does without it; but MeshAdapt **with** `Mesh.RecombineAll` aborts the WASM module ("table
 * index is out of bounds"), Packing of Parallelograms (9) aborts it on every run, BAMG (7) throws,
 * and "Initial mesh only" (3) / Quasi-structured quad (11) silently ignore the layer. So the
 * generate is refused up front rather than produced without the requested layer or left to abort.
 */
export function boundaryLayerAlgorithmProblem(algorithm2D: number, recombineAll: boolean): string | null {
  if (algorithm2D === 2 || algorithm2D === 5 || algorithm2D === 6 || algorithm2D === 8) return null;
  if (algorithm2D === 1) {
    return recombineAll
      ? "MeshAdapt (1) with quadrilateral recombination aborts the mesher when a boundary layer is present — pick Frontal-Delaunay (6), Delaunay (5), Automatic (2) or Frontal-Delaunay for Quads (8)."
      : null;
  }
  return `Mesh algorithm ${algorithm2D} cannot carry a boundary layer (BAMG fails, Packing of Parallelograms aborts, and Initial-mesh / Quasi-structured ignore it) — pick Frontal-Delaunay (6), Delaunay (5), Automatic (2) or Frontal-Delaunay for Quads (8).`;
}

/**
 * The geometric-series plan of a boundary layer: how many rows fit in
 * `thickness`, the height of the last row and the thickness they actually add
 * up to. Row k (from 0) is `wallSize * growthRatio^k` high, so n rows total
 * `wallSize * (r^n - 1) / (r - 1)` (or `n * wallSize` when `r === 1`). Pure
 * and analytic — the preflight number a caller sees before meshing, and the
 * figure a generate's achieved row count is compared against.
 */
export function boundaryLayerPlan(bl: MeshBoundaryLayer): { layers: number; lastHeight: number; totalThickness: number } {
  const { wallSize: h, growthRatio: r, thickness: t } = bl;
  // The tiny epsilon keeps an exact fit (e.g. 0.05 * (1.2^3 - 1) / 0.2 = 0.182) from
  // dropping a row to floating-point noise.
  const layers =
    r === 1 ? Math.floor(t / h + 1e-9) : Math.floor(Math.log(1 + (t * (r - 1)) / h) / Math.log(r) + 1e-9);
  const total = r === 1 ? layers * h : (h * (Math.pow(r, layers) - 1)) / (r - 1);
  return { layers, lastHeight: h * Math.pow(r, Math.max(0, layers - 1)), totalThickness: total };
}

/**
 * Distance-graded sizing anchored on a `Part` (roadmap "Boundary-layer and
 * distance-threshold mesh sizing", Phase 1) — a Gmsh `Distance` + `Threshold`
 * field pair (`gmshSizingFields.ts`'s `addDistanceThresholdField`): elements
 * stay at `sizeAtWall` within `distNear` of the part's own entities, grow
 * linearly out to `sizeFar` at `distFar`, and stay at `sizeFar` beyond that.
 * All four fields are in the model's own length unit (mm for a native
 * document); see `scalePartsMeshSizeForUnit` for unit-converted exports.
 */
export interface MeshGrading {
  sizeAtWall: number;
  sizeFar: number;
  distNear: number;
  distFar: number;
}

/**
 * Validates one raw value into a clean {@link MeshGrading}, or `undefined` if
 * `raw` isn't a well-formed band — all-or-nothing (unlike {@link
 * validateMeshOptions}'s per-field clamping), since a partially-valid grading
 * band has no sensible "fall back to the default" reading the way a single
 * numeric option does. The tolerant-parse convention this codebase uses
 * elsewhere for a malformed *annotation* (a bad `tolerance` on an
 * `Annotation`, a bad `selector` on a `Part`): drop the annotation, keep the
 * entity it's attached to — so a `Part` with an invalid `meshGrading` still
 * parses, just without grading.
 */
export function validateMeshGrading(raw: unknown): MeshGrading | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const { sizeAtWall, sizeFar, distNear, distFar } = o;
  if (
    !isFiniteNumber(sizeAtWall) ||
    !isFiniteNumber(sizeFar) ||
    !isFiniteNumber(distNear) ||
    !isFiniteNumber(distFar) ||
    sizeAtWall <= 0 ||
    sizeFar < sizeAtWall ||
    distNear < 0 ||
    distFar <= distNear
  ) {
    return undefined;
  }
  return { sizeAtWall, sizeFar, distNear, distFar };
}

/**
 * Gmsh's "unbounded" sentinel for `Mesh.MeshSizeMax`. A `sizeMax` equal to
 * this means "no explicit target size yet" — the webview seeds a real,
 * bbox-derived default in its place once the model's extents are known (see
 * `syncMeshSizeSeed` in `src/webview/main.ts`), and the panel must never
 * display the raw `1e+22`.
 */
export const SIZE_MAX_SENTINEL = 1e22;

export const DEFAULT_MESH_OPTIONS: MeshOptions = {
  dimension: 3,
  sizeMin: 0,
  sizeMax: SIZE_MAX_SENTINEL,
  algorithm2D: 6 /* Frontal-Delaunay */,
  algorithm3D: 1 /* Delaunay — Gmsh's own default; see the "Meshing (GMSH-JS)" section of AGENTS.md for why this was Frontal (4) before gmsh-wasm 0.3.0 */,
  elementOrder: 1,
  elementShape: "simplex",
  optimize: "default",
  stlAngle: 40,
  engine: "gmsh",
  ftetwildEpsRel: 1e-3, // fTetWild's own default
  ftetwildManifoldSurface: false,
  ftetwildCoarsen: false,
  ftetwildDisableFiltering: false,
  octreeMaxLevel: 4, // block.stp at level 4: 3522 cells, exactly its volume (probe)
  octreeSnap: true,
  octreeTransition: "templates",
  mpcVariables: [...DEFAULT_MPC_VARIABLES],
  octreeMeshOutput: "tet",
  octreeMeshMaxSize: 0,
  octreeMeshLevels: 2, // cube.stl at maxSize 2, levels 2: 44 832 tets, min dihedral 35° (probe)
  meshcadMinAngle: 0,
  meshcadSmoothIterations: 0,
  meshcadCurvatureDeviation: 0,
  meshcadCellsAcrossGaps: 0,
  meshcadGrading: 0,
  conformal: true,
};

/**
 * Fields whose introduction CHANGED behaviour, each with the value that
 * reproduces the behaviour from before the field existed. `serializeMeshJson`
 * writes every field, so a key that is ABSENT from an existing sidecar's
 * `options` object can only mean the file predates it; `parseMeshJsonWithNotes`
 * then applies this value (not today's default) and reports `note`. A new
 * sidecar keeps today's defaults. Every key of {@link DEFAULT_MESH_OPTIONS}
 * must appear here or in {@link NO_BEHAVIOUR_CHANGE_FIELDS}
 * (`meshOptions.test.ts` fails otherwise).
 */
export const LEGACY_MESH_DEFAULTS: {
  readonly [K in keyof MeshOptions]?: { value: MeshOptions[K]; note: string };
} = {
  conformal: {
    value: false,
    note:
      "this sidecar predates conformal meshing; it keeps non-conformal meshing (touching solids mesh independently) — tick Conformal to change",
  },
};

/** Fields added with a default that reproduces the old behaviour (or that only matter once opted in). */
export const NO_BEHAVIOUR_CHANGE_FIELDS: readonly (keyof MeshOptions)[] = [
  "dimension", "sizeMin", "sizeMax", "algorithm2D", "algorithm3D", "elementOrder", "elementShape", "optimize",
  "stlAngle", "engine", "ftetwildEpsRel", "ftetwildManifoldSurface", "ftetwildCoarsen", "ftetwildDisableFiltering",
  "octreeMaxLevel", "octreeSnap", "octreeTransition", "mpcVariables", "octreeMeshOutput", "octreeMeshMaxSize",
  "octreeMeshLevels", "meshcadMinAngle", "meshcadSmoothIterations", "meshcadCurvatureDeviation",
  "meshcadCellsAcrossGaps", "meshcadGrading", "growthRate", "curvatureElements", "narrowRegionCells",
];

/**
 * Maps an {@link MeshElementShape} to the Gmsh recombination/subdivision/
 * algorithm option values, given the mesh `dimension`. Shared by
 * `gmshService.ts`'s `loadGeometryAndApplyOptions` (live meshing) and
 * `meshOptionsSidecar.ts`'s `generateGeoScript` (the emitted `.geo`), so the
 * two can never drift.
 *
 * The recipe is **dimension-dependent and verified against the live gmsh-wasm
 * build** (see `doc/gmsh-integration.md`): 2D quads come out cleanest from
 * Blossom recombination (`RecombineAll`), while 3D hexes require the
 * subdivision algorithm (`SubdivisionAlgorithm = 2`) — the 3D `RecombineAll`
 * path throws "Cannot use frontal 3D algorithm with quadrangles on boundary".
 * `"hexDominant"` is 3D-only and mutually exclusive with the other two
 * fields' mechanism entirely — it sets `recombine3DAll` instead, and
 * `algorithm3DOverride` (RTree, id 9) takes priority over whatever
 * `MeshOptions.algorithm3D` the user separately selected, since RTree is a
 * requirement of this mode, not a suggestion (a 2D request or any other
 * shape leaves `algorithm3DOverride: null`, letting the caller's own
 * `algorithm3D` field apply unchanged). All fields are always returned
 * (never left implicit) because the gmsh singleton persists options across
 * `clear()`, so a prior run's values must be overwritten every time.
 */
export function gmshShapeOptions(
  shape: MeshElementShape,
  dimension: 1 | 2 | 3
): { recombineAll: number; subdivisionAlgorithm: number; recombine3DAll: number; algorithm3DOverride: number | null } {
  if (shape === "hexDominant" && dimension === 3) {
    return { recombineAll: 0, subdivisionAlgorithm: 0, recombine3DAll: 1, algorithm3DOverride: 9 };
  }
  if (shape === "subdivided") {
    if (dimension === 3) return { recombineAll: 0, subdivisionAlgorithm: 2, recombine3DAll: 0, algorithm3DOverride: null };
    if (dimension === 2) return { recombineAll: 1, subdivisionAlgorithm: 0, recombine3DAll: 0, algorithm3DOverride: null };
  }
  return { recombineAll: 0, subdivisionAlgorithm: 0, recombine3DAll: 0, algorithm3DOverride: null };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Validates one raw object into a clean {@link MeshOptions}, or `null` if
 * `raw` isn't an object at all. This is the single tolerance gate for mesh
 * options: individually invalid fields fall back to the matching
 * {@link DEFAULT_MESH_OPTIONS} field rather than rejecting the whole object,
 * so a hand-edited or partially-corrupt sidecar degrades gracefully instead
 * of blocking meshing.
 */
export function validateMeshOptions(raw: unknown): MeshOptions | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;

  let dimension: MeshOptions["dimension"] =
    o.dimension === 1 || o.dimension === 2 || o.dimension === 3 ? o.dimension : DEFAULT_MESH_OPTIONS.dimension;
  // Prism layers under the meshcad engine yield a wedge (volume) shell, so every downstream reader must see
  // dimension 3 — normalised here, the one seam sidecar parse, the panel and the MCP tools all pass through.
  if (o.engine === "meshcad" && validateMeshPrismLayers(o.prismLayers) !== undefined) dimension = 3;

  const elementOrder: MeshOptions["elementOrder"] =
    o.elementOrder === 1 || o.elementOrder === 2 ? o.elementOrder : DEFAULT_MESH_OPTIONS.elementOrder;

  const elementShape: MeshOptions["elementShape"] =
    o.elementShape === "simplex" || o.elementShape === "subdivided" || o.elementShape === "hexDominant"
      ? o.elementShape
      : DEFAULT_MESH_OPTIONS.elementShape;

  const sizeMinRaw = isFiniteNumber(o.sizeMin) && o.sizeMin >= 0 ? o.sizeMin : DEFAULT_MESH_OPTIONS.sizeMin;
  const sizeMaxRaw = isFiniteNumber(o.sizeMax) && o.sizeMax >= 0 ? o.sizeMax : DEFAULT_MESH_OPTIONS.sizeMax;
  // The pair must be internally consistent; if not, fall back to the default pair.
  const sizeValid = sizeMinRaw <= sizeMaxRaw;
  const sizeMin = sizeValid ? sizeMinRaw : DEFAULT_MESH_OPTIONS.sizeMin;
  const sizeMax = sizeValid ? sizeMaxRaw : DEFAULT_MESH_OPTIONS.sizeMax;

  const algorithm2D = isFiniteNumber(o.algorithm2D) ? o.algorithm2D : DEFAULT_MESH_OPTIONS.algorithm2D;
  const algorithm3D = isFiniteNumber(o.algorithm3D) ? o.algorithm3D : DEFAULT_MESH_OPTIONS.algorithm3D;

  // Backward-compatible: the pre-enum boolean parses as default/none, so
  // every existing sidecar, preset and MCP caller keeps working unchanged.
  const optimize: MeshOptions["optimize"] =
    o.optimize === true
      ? "default"
      : o.optimize === false
        ? "none"
        : o.optimize === "none" || o.optimize === "default" || o.optimize === "netgen" || o.optimize === "highOrder"
          ? o.optimize
          : DEFAULT_MESH_OPTIONS.optimize;

  const stlAngle =
    isFiniteNumber(o.stlAngle) && o.stlAngle > 0 && o.stlAngle < 180 ? o.stlAngle : DEFAULT_MESH_OPTIONS.stlAngle;

  const engine: MeshOptions["engine"] = o.engine === "gmsh" || o.engine === "ftetwild" || o.engine === "octree" || o.engine === "octreemesh" || o.engine === "meshcad" || o.engine === "meshiopp" ? o.engine : DEFAULT_MESH_OPTIONS.engine;

  const ftetwildEpsRel =
    isFiniteNumber(o.ftetwildEpsRel) && o.ftetwildEpsRel > 0
      ? o.ftetwildEpsRel
      : DEFAULT_MESH_OPTIONS.ftetwildEpsRel;

  const ftetwildManifoldSurface =
    typeof o.ftetwildManifoldSurface === "boolean" ? o.ftetwildManifoldSurface : DEFAULT_MESH_OPTIONS.ftetwildManifoldSurface;
  const ftetwildCoarsen =
    typeof o.ftetwildCoarsen === "boolean" ? o.ftetwildCoarsen : DEFAULT_MESH_OPTIONS.ftetwildCoarsen;
  const ftetwildDisableFiltering =
    typeof o.ftetwildDisableFiltering === "boolean" ? o.ftetwildDisableFiltering : DEFAULT_MESH_OPTIONS.ftetwildDisableFiltering;

  const octreeMaxLevel =
    isFiniteNumber(o.octreeMaxLevel) && o.octreeMaxLevel >= 1
      ? Math.min(OCTREE_MAX_LEVEL_LIMIT, Math.round(o.octreeMaxLevel))
      : DEFAULT_MESH_OPTIONS.octreeMaxLevel;
  const octreeSnap = typeof o.octreeSnap === "boolean" ? o.octreeSnap : DEFAULT_MESH_OPTIONS.octreeSnap;
  const octreeTransition: OctreeTransition = OCTREE_TRANSITIONS.includes(o.octreeTransition as OctreeTransition)
    ? (o.octreeTransition as OctreeTransition)
    : DEFAULT_MESH_OPTIONS.octreeTransition;
  const mpcVariables = validateMpcVariables(o.mpcVariables) ?? [...DEFAULT_MPC_VARIABLES];

  const octreeMeshOutput: OctreeMeshOutput = OCTREE_MESH_OUTPUTS.includes(o.octreeMeshOutput as OctreeMeshOutput)
    ? (o.octreeMeshOutput as OctreeMeshOutput)
    : DEFAULT_MESH_OPTIONS.octreeMeshOutput;
  const octreeMeshMaxSize =
    isFiniteNumber(o.octreeMeshMaxSize) && o.octreeMeshMaxSize > 0 ? o.octreeMeshMaxSize : DEFAULT_MESH_OPTIONS.octreeMeshMaxSize;
  const octreeMeshLevels =
    isFiniteNumber(o.octreeMeshLevels) && o.octreeMeshLevels >= 1
      ? Math.min(OCTREE_MESH_LEVELS_LIMIT, Math.round(o.octreeMeshLevels))
      : DEFAULT_MESH_OPTIONS.octreeMeshLevels;

  const nonNegative = (v: unknown, fallback: number): number => (isFiniteNumber(v) && v >= 0 ? v : fallback);
  const meshcadMinAngle = isFiniteNumber(o.meshcadMinAngle) && o.meshcadMinAngle >= 0 && o.meshcadMinAngle < 60 ? o.meshcadMinAngle : DEFAULT_MESH_OPTIONS.meshcadMinAngle;
  const meshcadSmoothIterations =
    isFiniteNumber(o.meshcadSmoothIterations) && o.meshcadSmoothIterations >= 0
      ? Math.min(MESHCAD_SMOOTH_LIMIT, Math.round(o.meshcadSmoothIterations))
      : DEFAULT_MESH_OPTIONS.meshcadSmoothIterations;
  const meshcadCurvatureDeviation = nonNegative(o.meshcadCurvatureDeviation, DEFAULT_MESH_OPTIONS.meshcadCurvatureDeviation);
  const meshcadCellsAcrossGaps = nonNegative(o.meshcadCellsAcrossGaps, DEFAULT_MESH_OPTIONS.meshcadCellsAcrossGaps);
  // 0 (upstream default) or above 1: |grad h| <= grading - 1 makes anything in (0, 1] meaningless.
  const meshcadGrading = isFiniteNumber(o.meshcadGrading) && (o.meshcadGrading === 0 || o.meshcadGrading > 1) ? o.meshcadGrading : DEFAULT_MESH_OPTIONS.meshcadGrading;

  const conformal = typeof o.conformal === "boolean" ? o.conformal : DEFAULT_MESH_OPTIONS.conformal;

  const out: MeshOptions = {
    dimension,
    sizeMin,
    sizeMax,
    algorithm2D,
    algorithm3D,
    elementOrder,
    elementShape,
    optimize,
    stlAngle,
    engine,
    ftetwildEpsRel,
    ftetwildManifoldSurface,
    ftetwildCoarsen,
    ftetwildDisableFiltering,
    octreeMaxLevel,
    octreeSnap,
    octreeTransition,
    mpcVariables,
    octreeMeshOutput,
    octreeMeshMaxSize,
    octreeMeshLevels,
    meshcadMinAngle,
    meshcadSmoothIterations,
    meshcadCurvatureDeviation,
    meshcadCellsAcrossGaps,
    meshcadGrading,
    conformal,
  };
  // Optional and omitted when absent, so an untouched sidecar stays byte-stable.
  if (isFiniteNumber(o.budgetElements) && o.budgetElements >= 1) out.budgetElements = Math.round(o.budgetElements);
  if (isFiniteNumber(o.growthRate) && o.growthRate > 1) out.growthRate = o.growthRate;
  if (isFiniteNumber(o.curvatureElements) && o.curvatureElements >= 1 && o.curvatureElements <= 10000) {
    out.curvatureElements = Math.round(o.curvatureElements);
  }
  if (isFiniteNumber(o.narrowRegionCells) && o.narrowRegionCells >= 1 && o.narrowRegionCells <= 100) {
    out.narrowRegionCells = Math.round(o.narrowRegionCells);
  }
  const periodic = validatePeriodicPairs(o.periodic);
  if (periodic.length > 0) out.periodic = periodic;
  const sizeField = validateSizeField(o.sizeField);
  if (sizeField !== undefined) out.sizeField = sizeField;
  const refinementRegions = validateRefinementRegions(o.refinementRegions);
  if (refinementRegions !== undefined) out.refinementRegions = refinementRegions;
  const prismLayers = validateMeshPrismLayers(o.prismLayers);
  if (prismLayers !== undefined) out.prismLayers = prismLayers;
  if (o.octreeMeshHexGrading === "graded") out.octreeMeshHexGrading = "graded";
  if (o.octreeMeshHexBalance === "weak") out.octreeMeshHexBalance = "weak";
  if (isFiniteNumber(o.octreeMeshHexRetries) && o.octreeMeshHexRetries >= 0) out.octreeMeshHexRetries = Math.floor(o.octreeMeshHexRetries);
  if (isFiniteNumber(o.mdpaRanks) && o.mdpaRanks >= 2) out.mdpaRanks = Math.min(MAX_MDPA_RANKS, Math.round(o.mdpaRanks));
  if (MDPA_PARTITION_METHODS.includes(o.mdpaPartitionMethod as MdpaPartitionMethod) && o.mdpaPartitionMethod !== "auto") {
    out.mdpaPartitionMethod = o.mdpaPartitionMethod as MdpaPartitionMethod;
  }
  return out;
}

/**
 * STL/mesh-format sources can't get true part-preserving physical groups (see
 * `gmshPartsMap.ts`'s doc comment — Gmsh's STL reclassification pipeline
 * produces brand-new surface/volume tags with zero correlation to any
 * original id), but a narrow sizing-only degrade is still useful: if exactly
 * one part has `meshSize` set, apply it as a one-off `sizeMin`/`sizeMax`
 * override for this generate/export call only (never persisted — the caller
 * must not write the result back to the `.mesh.json` sidecar). Zero or more
 * than one part with `meshSize` set is ambiguous (which part's size should
 * win for a single merged STL volume?) — silently falls back to `options`
 * unchanged.
 */
export function applyStlPartSizeOverride(options: MeshOptions, parts: Part[]): MeshOptions {
  const withSize = parts.filter((p) => p.meshSize != null);
  if (withSize.length !== 1) return options;
  const size = withSize[0].meshSize as number;
  return { ...options, sizeMin: size, sizeMax: size };
}

/**
 * Rescales `sizeMin`/`sizeMax` by `factor` for a unit-converted Gmsh-format
 * export (the FE Mesh panel's Export flow only — interactive **Generate**
 * always stays native mm, since its overlay is display-only and has no
 * exported file whose numbers need to mean anything to an external tool; see
 * AGENTS.md's meshing-unit-conversion section). `factor` is
 * `unitScaleFactor(unit)` from `lengthUnits.ts` (mm → target-unit); it must
 * be the SAME factor used to scale the geometry the caller feeds Gmsh
 * (`exportBRep`'s `unit` param for B-rep sources, `scaleStlBytes` for
 * STL ones) — a size target left in raw mm while the geometry is now
 * inch-scaled would apply as a wildly wrong relative density (the exact bug
 * this feature closes). Never persisted — the caller must not write the
 * result back to the `.mesh.json` sidecar. `SIZE_MAX_SENTINEL` is left
 * untouched: it's a "no explicit size yet" flag, not a real mm value, and
 * stays effectively unbounded at any scale anyway.
 */
export function scaleMeshOptionsForUnit(options: MeshOptions, factor: number): MeshOptions {
  if (factor === 1) return options;
  return {
    ...options,
    sizeMin: options.sizeMin * factor,
    sizeMax: options.sizeMax === SIZE_MAX_SENTINEL ? SIZE_MAX_SENTINEL : options.sizeMax * factor,
    ...(options.periodic
      ? {
          periodic: options.periodic.map((p) => ({
            ...p,
            translation: p.translation.map((v) => v * factor) as PeriodicPair["translation"],
          })),
        }
      : {}),
    ...(options.prismLayers ? { prismLayers: { ...options.prismLayers, firstHeight: options.prismLayers.firstHeight * factor } } : {}),
    ...(options.sizeField
      ? {
          sizeField: options.sizeField.map((s) => ({
            point: s.point.map((v) => v * factor) as SizeFieldSample["point"],
            size: s.size * factor,
          })),
        }
      : {}),
    ...(options.refinementRegions ? { refinementRegions: options.refinementRegions.map((r) => scaleRefinementRegion(r, factor)) } : {}),
  };
}

/**
 * The `Part[]`-side sibling of {@link scaleMeshOptionsForUnit} — rescales
 * every part's own `meshSize` (mm), every length in its `meshGrading`
 * band (all four fields are lengths in the same unit) and the `wallSize` /
 * `thickness` of its `meshBoundaryLayer` (the growth ratio is dimensionless)
 * by the same `factor`,
 * for the same unit-converted-export-only, never-persisted reason. A part
 * with neither set is left untouched.
 */
export function scalePartsMeshSizeForUnit(parts: Part[], factor: number): Part[] {
  if (factor === 1) return parts;
  return parts.map((p) => {
    if (p.meshSize == null && p.meshGrading == null && p.meshBoundaryLayer == null) return p;
    return {
      ...p,
      meshSize: p.meshSize != null ? p.meshSize * factor : p.meshSize,
      meshBoundaryLayer:
        p.meshBoundaryLayer != null
          ? { ...p.meshBoundaryLayer, wallSize: p.meshBoundaryLayer.wallSize * factor, thickness: p.meshBoundaryLayer.thickness * factor }
          : p.meshBoundaryLayer,
      meshGrading:
        p.meshGrading != null
          ? {
              sizeAtWall: p.meshGrading.sizeAtWall * factor,
              sizeFar: p.meshGrading.sizeFar * factor,
              distNear: p.meshGrading.distNear * factor,
              distFar: p.meshGrading.distFar * factor,
            }
          : p.meshGrading,
    };
  });
}
