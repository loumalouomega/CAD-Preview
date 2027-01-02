import * as fs from "fs";
import * as path from "path";
import { createHash } from "node:crypto";
// The gmsh-wasm package's default export is an async emscripten-style factory,
// mirroring opencascade.js's raw factory shape (see occtService.ts) — pass the
// wasm binary explicitly rather than letting it try to fetch() a filesystem path.
//
// IMPORTANT: this package must stay `external` in esbuild.mjs — NEVER bundled
// into dist/extension.js — and must be shipped as real files under
// node_modules/ in the packaged .vsix (see the `!node_modules/...` carve-out
// in .vscodeignore). Two independent reasons, both verified against the live
// WASM build:
//  1. A bundled copy resolves esbuild's static `import` to the package's
//     "import" condition (./dist/gmsh.mjs), whose pthread-worker bootstrap
//     uses a top-level `await import('worker_threads')` that the "cjs" output
//     format this bundle is built with cannot represent (build fails).
//  2. Far worse, if that's dodged some other way (e.g. a literal `require()`
//     forcing the "require" condition so it CAN be bundled): gmsh's Emscripten
//     pthread pool spawns Node `worker_threads.Worker`s *eagerly*, right at
//     `gmsh.initialize()` — confirmed 4 workers spawned immediately, before
//     any mesh generation call. Each worker re-executes whatever file it
//     believes is its own script (`_scriptName`, effectively `__filename` of
//     the bundle gmsh-core.cjs's code ends up in). If that file is the WHOLE
//     bundled dist/extension.js, every worker re-runs the entire VS Code
//     extension from scratch and immediately crashes on `require("vscode")`
//     (that global only exists inside the real extension host process, not a
//     plain worker_thread) — the main thread then blocks forever waiting for
//     a pthread pool that can never come up. This is the actual cause of
//     "Generate never finishes": not a slow/broken mesher, a dead worker pool.
//     Keeping the package external means `_scriptName` resolves to the real,
//     standalone, vscode-free `node_modules/@loumalouomega/gmsh-wasm/dist/
//     gmsh-core.cjs`, so its workers start cleanly.
// A plain external `import` is enough — no `createRequire`/literal-`require`
// trickery needed: esbuild leaves an external import as a real `require()` in
// the "cjs" output, which Node resolves at actual runtime (honoring the
// package's "require" export condition), sidestepping both problems above.
import initialize from "@loumalouomega/gmsh-wasm";
import { boundaryLayerAlgorithmProblem, gmshShapeOptions, SIZE_MAX_SENTINEL, DEFAULT_MESH_OPTIONS, type MeshOptions, type MeshEngine, type OctreeStats, type OctreeMeshStats, type MeshCadStats, type MeshioppStats, type PrismFillStats, type RefinementRegion } from "./meshOptions";
import { measureBoundaryLayerRows, type BoundaryLayerAchieved, type BoundaryLayerWall } from "./boundaryLayerMeasurement";
import { summarizeQuality, type QualitySummary } from "./meshQuality";
import type { Part, MeshElementGroup } from "./protocol";
import { applyPartsToGmshModel, type PartGroupInfo, type PartGroupMaps } from "./gmshPartsMap";
import { planSweptParts } from "./sweptMesh";
import { buildSweptLayers } from "./sweptLayers";
import { unfoldTets } from "./foldedTets";
import type { SweptSolid } from "./sweepLayout";
import { getOcct, readShape } from "./occtService";
import { tessellateByGroup } from "./meshExtract";
import { TESSELLATION_PRESETS } from "./tessellationQuality";
import { getMeshio } from "./meshioService";
import { bboxDiagonal } from "./occtOperations";
import type { Vec3 } from "./editOps";
import { meshExportFormat, type MeshExportFormatId } from "./meshExportFormats";
import {
  buildPartitionInput,
  cellRankFromLabels,
  planPartition,
  partitionReport,
  partitionRefusal,
  writePartitionedMdpa,
  HANGING_PARTITION_REFUSAL,
  MDPA_PARTITION_SEED,
  type PartitionReport,
} from "./mdpaPartition";
import { partitionVolumeCells } from "./mdpaPartitionService";
import { writeMdpa, type MdpaMesh, type MdpaMode, type MdpaNode, type MdpaCell, type MdpaGroup } from "./mdpaWriter";
import { parseToWeldedMesh } from "./meshHeal";
import { boundsOfTriangles, boundsDiagonal, weldedMeshToStlBytes } from "./meshComponents";
import { tetrahedralize, tetsToMsh41 } from "./ftetwildService";
import { octreeMesh, brepSkinStlBytes } from "./octreeService";
import { octreeMeshVolume } from "./octreeMeshService";
import { meshcadSurfaceMesh, type MeshCadLayeredVolume } from "./meshcadService";
import { capToMsh41, coordinateKey, signedSurfaceVolume, signedTetraVolume, surfaceTriangleKeys, wedgesToMsh41, weldFillMesh } from "./prismLayers";
import { meshioppVolume } from "./meshioppService";
import type { MeshParseFormat } from "./fileRouter";
import type { GltfExternalBuffers } from "./gltfParser";
import {
  GMSH_ELEMENT_TYPES,
  MDPA_KIND_INFO,
  surfaceTriangles,
  boundaryTriangles,
  boundaryFaceRings,
  triangulateRing,
  faceRingKey,
  surfaceElementRings,
  surfaceEdges,
  boundaryEdges,
  type GmshElementsResult,
  type RingPredicate,
} from "./gmshElementTypes";
import {
  DEFAULT_MPC_VARIABLES,
  buildMpcLinks,
  findHangingConstraints,
  hangingInterfaceFilter,
  mpcFacts,
  type HangingResult,
  type MpcNode,
} from "./hangingConstraints";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmshApi = any;

let _gmshPromise: Promise<GmshApi> | null = null;
let _modelCounter = 0;

/**
 * Returns the GMSH-wasm module, initializing it lazily on first call and
 * memoizing the resolved promise as a module singleton — same discipline as
 * `getOcct` in occtService.ts. `gmsh.initialize()` (the C API's own init, distinct
 * from the module factory above) is started here too, exactly once per process
 * lifetime; subsequent `generateMesh`/`exportGeoUnrolled` calls reset state via
 * `gmsh.clear()` + `gmsh.model.add(...)` instead of re-initializing.
 *
 * A REJECTED init is deliberately NOT memoized (the `.catch` below un-caches
 * it before rethrowing) — the same fix `getOcct` needed: without it, a single
 * transient init failure would poison every later `getGmsh()` call in this
 * process forever, since `_gmshPromise` would keep resolving to the same
 * rejection.
 */
export function getGmsh(extensionPath: string): Promise<GmshApi> {
  if (!_gmshPromise) {
    const wasmPath = path.join(extensionPath, "dist", "gmsh-core.wasm");
    const wasmBinary = fs.readFileSync(wasmPath);
    // gmsh-wasm 0.2.0's Node default for `print`/`printErr` writes straight to
    // fd 1/2 via `fs.writeSync` (verified against the live build), bypassing
    // console.log/console.error entirely — 0.1.x used console.log, which
    // mcpServer.ts's top-of-file console rebinding could intercept, but this
    // new default writes to stdout directly and corrupts the MCP JSON-RPC
    // stream the instant a model generates. Route both through console.error
    // so mcpServer.ts's rebinding (or, in the extension host, plain stderr)
    // still applies regardless of which stream gmsh's own default would use.
    _gmshPromise = initialize({
      wasmBinary,
      print: (...args: unknown[]) => console.error(...args),
      printErr: (...args: unknown[]) => console.error(...args),
    })
      .then((gmsh) => {
        gmsh.initialize();
        return gmsh;
      })
      .catch((err) => {
        _gmshPromise = null;
        throw err;
      });
  }
  return _gmshPromise;
}

/** Resets the singleton — used by tests and for future hot-reload support. */
export function resetGmsh(): void {
  _gmshPromise = null;
  _modelCounter = 0;
}

/** Runtime mesher version recorded in a simulation handoff manifest. */
export async function getGmshVersion(extensionPath: string): Promise<string> {
  const gmsh = await getGmsh(extensionPath);
  try {
    // gmsh-wasm returns `{ value }` (verified with the probe harness against
    // 0.3.0: {"value":"5.0.0-git-29726e7"}), not a bare string — reading it as
    // a string always fell through to "unavailable". Accept both shapes.
    const raw: unknown = gmsh.option.getString("General.Version");
    const version = typeof raw === "string" ? raw : (raw as { value?: unknown } | null)?.value;
    return typeof version === "string" && version.trim() ? version.trim() : "Gmsh version unavailable";
  } catch {
    return "Gmsh version unavailable";
  }
}

/** Emscripten aborts (out-of-bounds access, unreachable, null function pointer,
 * heap exhaustion) surface as opaque `RuntimeError`s. Recognize them so they can
 * be turned into an actionable message instead of the raw "memory access out of
 * bounds" that reaches the panel today. */
function isWasmAbort(message: string): boolean {
  // A bare all-digit message (a raw exception pointer with no text at all —
  // see `occtService.ts`'s `isOcctWasmAbort` doc comment for the live-caught
  // finding) is a sixth abort signal, updated across all four kernel services
  // together like every earlier vocabulary addition.
  return /out of bounds|abort|RuntimeError|unreachable|null function|table index|function table|funcref table|wasmtable|signature mismatch|maximum call stack/i.test(message) || /^\d+$/.test(message);
}

/**
 * Wraps `gmsh.model.mesh.generate` so an internal gmsh WASM crash becomes an
 * actionable error rather than a bare "memory access out of bounds". Two things
 * matter here: (1) an aborted Emscripten instance is **corrupt** — every later
 * call would keep throwing — so we discard the singleton (`resetGmsh()`) to force
 * a fresh module on the next attempt; (2) the message hints at the most common
 * cause: the 3D Delaunay algorithm's documented boundary-recovery crash on
 * imported CAD geometry in this build (which is why Frontal is the default). We
 * do NOT hard-block the option combination — Delaunay meshes many models fine,
 * and a crash can equally come from too fine a size (heap exhaustion), so there
 * is no reliable static "incompatible" matrix to gate on.
 */
function runMeshGenerate(gmsh: GmshApi, options: MeshOptions, parts: readonly Part[], swept: readonly SweptSolid[], warnings: string[]): void {
  // Only hexahedra beside tetrahedra need pyramids, and only these Parts make them.
  const mixes = options.dimension === 3 && options.elementShape !== "hexDominant" && parts.some((p) => p.meshSwept != null || p.meshStructured != null);
  try {
    if (mixes) generateMixed(gmsh, options, swept, warnings);
    else gmsh.model.mesh.generate(options.dimension);
  } catch (err) {
    const raw = ((err as Error)?.message ?? String(err)).trim();
    // Any failed generate poisons the singleton: after a PLC error (probed
    // 4.21) or "overlapping facets", later generates in the same process
    // silently produce EMPTY meshes instead of meshing. Reset here so the
    // caller's retry (and every later generate) starts clean; the original
    // error still propagates for reporting.
    resetGmsh();
    if (!isWasmAbort(raw)) throw err;
    const hint =
      options.dimension === 3 && options.algorithm3D === 1
        ? " The 3D Delaunay algorithm is known to crash on imported CAD geometry in this build — switch the 3D algorithm to Frontal (4) in Advanced settings."
        : " Try a coarser Size max, a different meshing algorithm, or linear (order 1) elements.";
    throw new Error(`Gmsh crashed while meshing (${raw || "WASM abort"}).${hint}`);
  }
}

/**
 * `generate(3)` for a model with hexahedra beside tetrahedra. Gmsh can leave a
 * few tetrahedra near the transition pyramids folded over their neighbours,
 * and then optimizes, subdivides and raises the order of that mesh. Here those
 * three steps wait until the folds are gone.
 */
function generateMixed(gmsh: GmshApi, options: MeshOptions, swept: readonly SweptSolid[], warnings: string[]): void {
  const mesh = gmsh.model.mesh;
  const shape = gmshShapeOptions(options.elementShape, 3);
  gmsh.option.setNumber("Mesh.SubdivisionAlgorithm", 0);
  gmsh.option.setNumber("Mesh.ElementOrder", 1);
  gmsh.option.setNumber("Mesh.Optimize", 0);
  if (swept.length > 0) buildSweptLayers(gmsh, swept);
  mesh.generate(3);

  const byType = (type: number, size: number): number[][] => {
    const { nodeTags } = mesh.getElementsByType(type) as { nodeTags: number[] };
    return Array.from({ length: nodeTags.length / size }, (_, i) => nodeTags.slice(size * i, size * i + size));
  };
  const pyramids = byType(7, 5);
  if (pyramids.length > 0) {
    const nodesOf = (dim: number): { nodeTags: number[]; coord: number[] } => mesh.getNodes(dim, -1, false, false);
    const { nodeTags, coord } = nodesOf(-1);
    const nodes = new Map(nodeTags.map((n, i): [number, Vec3] => [n, [coord[3 * i], coord[3 * i + 1], coord[3 * i + 2]]]));
    const free = new Set(nodesOf(3).nodeTags);
    for (const n of [...byType(5, 8), ...byType(6, 6)].flat()) free.delete(n);
    const { moved, remaining } = unfoldTets({ nodes, tets: byType(4, 4), pyramids, free });
    for (const [n, p] of moved) mesh.setNode(n, p, []);
    if (remaining > 0) {
      warnings.push(`${remaining} tetrahedron(s) beside the hexahedra are folded over their neighbours, so do not solve on this mesh. Try another size around the hexahedra.`);
    }
  }

  if (options.optimize !== "none") mesh.optimize("");
  if (shape.subdivisionAlgorithm > 0) {
    gmsh.option.setNumber("Mesh.SubdivisionAlgorithm", shape.subdivisionAlgorithm);
    mesh.refine();
    if (pyramids.length > 0) {
      warnings.push(`The ${pyramids.length} transition pyramid(s) between hexahedra and tetrahedra were subdivided into hexahedra with collapsed corners. Use element shape "simplex" if the solver refuses them.`);
    }
  }
  if (options.elementOrder > 1) mesh.setOrder(options.elementOrder);
}

/**
 * Explicit post-generate optimisation pass for `MeshOptions.optimize`'s
 * `"netgen"` / `"highOrder"` modes (roadmap "Mesh optimisation") — the generate-time
 * `Mesh.Optimize` flag above is a different, always-on-unless-`"none"`
 * mechanism. Same abort discipline as `runMeshGenerate`: an aborted
 * Emscripten instance is corrupt, so reset the singleton and rethrow an
 * actionable error rather than a bare "memory access out of bounds".
 *
 * Gating is probe-derived, not guessed: `"netgen"` runs at either order but
 * LINEARIZES a quadratic mesh (verified: tet10 -> tet4, 3394 -> 2385 nodes),
 * so an order-2 run warns rather than silently downgrading; `"highOrder"`
 * runs only at order 2 (9 -> 4 invalid on the probe fixture) and a linear
 * mesh warns and keeps the default instead — `HighOrderElastic` on a linear
 * mesh is unprobed behavior. `"Relocate3D"` is deliberately absent: probed
 * bit-identical worst-element minSICN, i.e. a no-op on what matters.
 */
function runMeshOptimizePostPass(gmsh: GmshApi, options: MeshOptions, warnings: string[]): void {
  const mode = options.optimize;
  if (mode !== "netgen" && mode !== "highOrder") return;
  if (mode === "highOrder" && options.elementOrder !== 2) {
    warnings.push(
      'Optimize "highOrder" needs elementOrder 2 — ran the default generate-time optimizer instead, with no post-pass.'
    );
    return;
  }
  const method = mode === "netgen" ? "Netgen" : "HighOrderElastic";
  try {
    gmsh.model.mesh.optimize(method);
  } catch (err) {
    const raw = ((err as Error)?.message ?? String(err)).trim();
    if (!isWasmAbort(raw)) throw err;
    resetGmsh();
    throw new Error(`Gmsh crashed while running the "${method}" mesh optimizer (${raw || "WASM abort"}). Try optimize "default" instead, or a coarser Size max.`);
  }
  if (mode === "netgen" && options.elementOrder === 2) {
    warnings.push(
      'Netgen linearized the quadratic mesh to linear tet4 (verified behavior of this Gmsh build) — the quality summary and node count below describe the linearized result.'
    );
  }
}

export type MeshGenerationInput =
  | { kind: "brep"; stepBytes: Uint8Array }
  | { kind: "stl"; stlBytes: Uint8Array };

export interface MeshResult {
  positions: Float32Array;
  indices: Uint32Array;
  /** True element-edge line segments (index pairs) for the wireframe — quad
   * perimeters for hexes, triangle edges for tets — so the overlay shows the
   * actual element shape, not the triangulated fill's diagonals. */
  edges: Uint32Array;
  elementGroups: MeshElementGroup[];
  nodeCount: number;
  elementCount: number;
  mshText: string;
  /** Per-element quality summary (min/mean/histogram) over the mesh's
   * top-dimension elements (tets/hexes for a 3D generate, tris/quads for 2D) —
   * `undefined` if quality couldn't be computed (e.g. a 1D mesh, or the one
   * anomalous-empty-result case observed while verifying `getElementQualities`
   * against the live WASM; see `computeQualityAndWorstElements`'s doc comment). */
  quality?: QualitySummary;
  /** A highlight overlay of the worst-quality elements' own boundary — see
   * `WorstElementsOverlay`. Only ever set for a 3D generate; `undefined` when
   * nothing scored below the quality threshold (a good mesh) or quality
   * couldn't be computed at all. */
  worstElements?: WorstElementsOverlay;
  /** Tet4 connectivity (node indices into `positions`, 4 per tet) + per-tet
   * minSICN qualities aligned with it — present only for a linear 3-D tetmesh
   * with at most 2M tets; drives the crinkle cut (roadmap "Looking inside a
   * volume mesh"). Absent for hex/other engines and order-2 meshes. */
  tetIndices?: Uint32Array;
  tetQualities?: Float32Array;
  /** Which volume mesher actually ran — see `MeshOptions.engine`/
   * `effectiveEngine`. May differ from what was REQUESTED: `"ftetwild"` is
   * only honored for a 3D mesh-format source, so a B-rep source or a
   * non-3D `dimension` silently (but visibly, via `warnings` below) falls
   * back to `"gmsh"`. */
  engineUsed: MeshEngine;
  /** Non-fatal, worth-surfacing notes — currently only an engine-fallback
   * explanation (see `engineUsed` above); empty when nothing was downgraded. */
  warnings: string[];
  /** True when `options.conformal` actually fragmented 2+ volumes this run.
   * False for single-solid (no-op), mesh sources, and when the option is off.
   * Recorded in the handoff manifest via `meshOptions` + `HandoffFacts`. */
  conformalApplied: boolean;
  /** Achieved boundary-layer rows per wall Part — 2-D B-rep generates only
   * (see `boundaryLayerMeasurement.ts`). Absent on a 3-D or mesh-source
   * generate, where the layer is not measured. */
  boundaryLayers?: BoundaryLayerAchieved[];
  /** Slave→master segments of the hanging-node constraints, as index pairs
   * into `positions` — only set for `octreeTransition: "hanging"` (see
   * `hangingConstraints.ts`). Capped at `MAX_MPC_LINKS`; the facts in
   * `octree.constraints` always carry the true counts. */
  constraintLinks?: Uint32Array;
  /** Octree facts (level, snap counts, hex/pyramid/tet mix) — only set when
   * `engineUsed === "octree"`. Parts are never preserved by that engine. */
  octree?: OctreeStats;
  /** Octree-mesh facts — only set when `engineUsed === "octreemesh"`. */
  octreeMesh?: OctreeMeshStats;
  /** Mesh-CAD surface facts — only set when `engineUsed === "meshcad"`. */
  meshcad?: MeshCadStats;
  /** meshio++ volume-chain facts — only set when `engineUsed === "meshiopp"`. */
  meshiopp?: MeshioppStats;
}

/** A highlight overlay of the worst-quality elements, closing the
 * roadmap gap where bad tets are frequently *interior* and invisible in the
 * boundary-only FE overlay — see `computeQualityAndWorstElements`. */
export interface WorstElementsOverlay {
  /** Triangle indices into the SAME `positions` buffer as `MeshResult.indices`
   * — the worst-quality elements' own full boundary (every face of the
   * selected elements, not deduped against the rest of the mesh — only faces
   * shared between two selected elements dedup away). */
  indices: Uint32Array;
  /** The `minSICN` quality cutoff used to select "worst" elements. */
  threshold: number;
  /** Elements actually included in `indices` — capped at `MAX_WORST_ELEMENTS`,
   * prioritizing the lowest-quality elements first. */
  shownCount: number;
  /** Total elements below `threshold` found — may exceed `shownCount` if the
   * cap was hit (never a silent truncation; the caller can report both). */
  belowThresholdCount: number;
}

/**
 * `highestDimOnly=false` (2-D, to keep free faces) also imports the loose
 * curves and points of the shape — e.g. the construction wires a planar face
 * was built from. Gmsh meshes those on their own nodes, duplicating the face
 * boundary, so drop them as the default import would: free wireframe is
 * recreated by gmshEmbed.ts. A shape with no surfaces is left alone.
 */
export function removeLooseWireframe(gmsh: any): void {
  const surfaces = gmsh.model.getEntities(2).dimTags as number[];
  if (surfaces.length === 0) return;
  for (const dim of [1, 0]) {
    const tags = gmsh.model.getEntities(dim).dimTags as number[];
    const loose: number[] = [];
    for (let n = 1; n < tags.length; n += 2) {
      if (gmsh.model.getAdjacencies(dim, tags[n]).upward.length === 0) loose.push(dim, tags[n]);
    }
    if (loose.length > 0) {
      gmsh.model.occ.remove(loose);
      gmsh.model.occ.synchronize();
    }
  }
}

/**
 * Resets model state (`clear()` + fresh `model.add(...)`, never a second
 * `gmsh.initialize()`), writes `input`'s bytes to MEMFS, and builds the GMSH
 * geometry + applies `options` — shared by `generateMesh` and
 * `exportGeoUnrolled`, which then diverge (mesh+read-back vs. write .geo_unrolled).
 * The caller owns unlinking the MEMFS temp file it's given back, in its own
 * try/finally.
 *
 * `parts` (B-rep input only — ignored for STL, see `applyPartsToGmshModel`'s
 * doc comment for why) are turned into Gmsh physical groups + an optional
 * per-part background sizing field right after `occ.synchronize()`, so both
 * `.msh`/`.geo_unrolled` output and `mesh.generate()` itself see them.
 */
async function loadGeometryAndApplyOptions(
  extensionPath: string,
  gmsh: GmshApi,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[]
): Promise<{ tmpPath: string; groupMaps: PartGroupMaps | null; warnings: string[]; conformalApplied: boolean; viewTag: number | null; swept: SweptSolid[] }> {
  // A boundary layer is refused up front on an algorithm that cannot carry it (some
  // abort the WASM module, some silently drop the layer) — see
  // `boundaryLayerAlgorithmProblem`. 2-D B-rep generates only: elsewhere the layer is
  // ignored with a warning in `applyPartsToGmshModel`.
  if (input.kind === "brep" && options.dimension === 2 && parts.some((p) => p.meshBoundaryLayer != null)) {
    const problem = boundaryLayerAlgorithmProblem(options.algorithm2D, gmshShapeOptions(options.elementShape, 2).recombineAll === 1);
    if (problem) throw new Error(`Boundary layer: ${problem}`);
  }

  gmsh.clear();
  gmsh.model.add(`model-${++_modelCounter}`);

  const tmpPath = input.kind === "brep" ? "/model.step" : "/model.stl";
  gmsh.FS.writeFile(tmpPath, input.kind === "brep" ? input.stepBytes : input.stlBytes);

  // Facts the user should see but that must not fail the generate — currently
  // one case: a Part's curved free edge, which cannot be forced onto the mesh
  // (see `gmshEmbed.ts`). Collected here and merged into `MeshResult.warnings`.
  const warnings: string[] = [];
  let conformalApplied = false;

  let groupMaps: PartGroupMaps | null = null;
  let viewTag: number | null = null;
  let swept: SweptSolid[] = [];
  if (input.kind === "brep") {
    // 2-D: highestDimOnly=false imports free faces beside solids (a midSurface
    // sheet appended to its thin-walled solid, or a free sketch face), which
    // the default true silently drops from the 2-D mesh and from Part
    // correlation (the highest dimension in the STEP is the solid's 3).
    // 3-D keeps highestDimOnly=true so those free faces stay out of volume
    // meshing; free wireframe curves/points are created by gmshEmbed.ts.
    gmsh.model.occ.importShapes(tmpPath, options.dimension === 2 ? false : true);
    gmsh.model.occ.synchronize();
    if (options.dimension === 2) removeLooseWireframe(gmsh);
    // Conformal multi-body meshing: fragment the imported bodies against each
    // other so touching bodies share interface nodes. Probed live (gmsh-wasm
    // 0.3.0): two touching boxes go from 44 duplicate interface nodes to 0
    // with an unchanged element count, tags preserved as [3,1,3,2]; three
    // boxes and `fragment(all, [])` behave identically; single-solid output is
    // byte-identical with and without (block.stp 381 / 1282 either way), so
    // default-on is safe. Parts MUST resolve after this renumbering — hence
    // applyPartsToGmshModel runs after, never before.
    //
    // Planar models have no solids, so their surfaces are the meshed bodies:
    // the STEP importer gives every face its OWN boundary curves even when the
    // CAD shape shares one edge (measured on the two-face fsi_mok channel:
    // pre-fragment curve-to-surface map lists disjoint curve sets, 0 shared),
    // and fragmenting the faces merges the coincident boundaries into shared
    // curves. Without it the two sides mesh their common edge independently
    // (0 shared nodes), and a Part over that edge matches two coincident
    // candidates — under `matchNearest`'s ambiguity rule neither, so its
    // conditions land on duplicate free-geometry lines and Kratos rejects the
    // mesh as having conditions with no elements.
    if (options.conformal) {
      try {
        const vols = (gmsh.model.getEntities(3).dimTags as number[]) ?? [];
        if (vols.length >= 4) {
          gmsh.model.occ.fragment([...vols], []);
          gmsh.model.occ.synchronize();
          conformalApplied = true;
        } else if (vols.length === 0) {
          const surfaces = (gmsh.model.getEntities(2).dimTags as number[]) ?? [];
          if (surfaces.length >= 4) {
            gmsh.model.occ.fragment([...surfaces], []);
            gmsh.model.occ.synchronize();
            conformalApplied = true;
          }
        }
      } catch (err) {
        // A failed OCC fragment may already have changed Gmsh's current model.
        // Continuing would certify neither the requested conformal mesh nor a
        // clean non-conformal fallback. Refuse instead; the next call clears
        // the model. An Emscripten abort also poisons this singleton.
        const reason = (err as Error)?.message ?? String(err);
        if (isWasmAbort(reason)) resetGmsh();
        try { gmsh.FS.unlink(tmpPath); } catch { /* model may have aborted */ }
        throw new Error(`Conformal fragment failed (${reason}) — no mesh was produced. Retry with conformal: false to mesh the unfragmented solids.`);
      }
    }
    // Swept Parts are laid out here and filled just before the last generate,
    // once every size and option is in place. Their edges are divided by the
    // layers, so a structured division on the same Part is left out.
    swept = await planSweptParts(extensionPath, gmsh, input.stepBytes, parts, options, warnings);
    const partsForCorrelation = parts.map((p) => (p.meshSwept != null ? { ...p, meshStructured: undefined } : p));
    const wholeSize = (() => {
      if (options.sizeMax !== SIZE_MAX_SENTINEL && options.sizeMax > 0) return options.sizeMax;
      const num = (v: unknown): number => (typeof v === "number" ? v : (v as { value: number }).value);
      const bb = gmsh.model.getBoundingBox(-1, -1) as { xmin: unknown; ymin: unknown; zmin: unknown; xmax: unknown; ymax: unknown; zmax: unknown };
      return Math.hypot(num(bb.xmax) - num(bb.xmin), num(bb.ymax) - num(bb.ymin), num(bb.zmax) - num(bb.zmin)) / 20;
    })();
    const growthParam = (() => {
      if (!(options.growthRate && options.growthRate > 1)) return null;
      const cap = wholeSize;
      const h0 = options.sizeMin > 0 ? Math.min(options.sizeMin, cap) : cap / 4;
      return { rate: options.growthRate, h0, cap };
    })();
    const applied = await applyPartsToGmshModel(extensionPath, gmsh, input.stepBytes, partsForCorrelation, warnings, options.periodic, options.dimension, options.sizeField ?? [], options.refinementRegions ?? [], growthParam, options.narrowRegionCells ?? null, wholeSize);
    groupMaps = applied.maps;
    viewTag = applied.viewTag;
  } else {
    if ((options.sizeField?.length ?? 0) > 0) {
      warnings.push("sizeField was ignored — view-driven sizing applies to B-rep sources only (this is a mesh source with no entity correlation).");
    }
    if (options.growthRate && options.growthRate > 1) {
      warnings.push("growthRate was ignored — the growth field applies to B-rep sources only (this is a mesh source with no entity correlation).");
    }
    if (options.narrowRegionCells !== undefined) {
      warnings.push("narrowRegionCells was ignored — passage sizing fields apply to B-rep sources only (this is a mesh source with no exact faces to measure passages).");
    }
    if ((options.refinementRegions?.length ?? 0) > 0) {
      warnings.push("refinementRegions was ignored — refinement regions apply to B-rep sources only (this is a mesh source with no entity correlation).");
    }
    gmsh.merge(tmpPath);
    gmsh.model.mesh.classifySurfaces((options.stlAngle ?? 40) * (Math.PI / 180));
    gmsh.model.mesh.createGeometry();
    const surfaces = gmsh.model.getEntities(2).dimTags as number[];
    const surfaceTags: number[] = [];
    for (let i = 0; i < surfaces.length; i += 2) surfaceTags.push(surfaces[i + 1]);
    if (surfaceTags.length === 0) {
      throw new Error("STL classification produced no surfaces — the mesh may not be a valid closed solid");
    }
    const loopTag = gmsh.model.geo.addSurfaceLoop(surfaceTags);
    gmsh.model.geo.addVolume([loopTag]);
    gmsh.model.geo.synchronize();
  }

  // Queue resource contract: bound native Gmsh work to one CPU. fTetWild
  // already loads its serial WASM build. Worker-pool capacity is not usage.
  for (const key of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) {
    gmsh.option.setNumber(key, 1);
    const raw: unknown = gmsh.option.getNumber(key);
    const actual = typeof raw === "number" ? raw : (raw as { value?: unknown } | null)?.value;
    if (actual !== 1) throw new Error(`Could not enforce ${key}=1`);
  }
  gmsh.option.setNumber("Mesh.MeshSizeMin", options.sizeMin);
  gmsh.option.setNumber("Mesh.MeshSizeMax", options.sizeMax);
  gmsh.option.setNumber("Mesh.Algorithm", options.algorithm2D);
  // Element geometry (simplex vs. quad/hex subdivision vs. hex-dominant RTree).
  // All option values are set every time — the gmsh singleton persists options
  // across `clear()`, so a prior run's shape must be overwritten, not left
  // implicit. See `gmshShapeOptions` for the dimension-dependent, WASM-verified
  // recipe. `algorithm3DOverride` (hex-dominant's RTree, id 9) wins over the
  // user's own `algorithm3D` selection when set — RTree is a requirement of
  // that mode, not a suggestion.
  const shape = gmshShapeOptions(options.elementShape, options.dimension);
  gmsh.option.setNumber("Mesh.Algorithm3D", shape.algorithm3DOverride ?? options.algorithm3D);
  gmsh.option.setNumber("Mesh.ElementOrder", options.elementOrder);
  gmsh.option.setNumber("Mesh.RecombineAll", shape.recombineAll);
  gmsh.option.setNumber("Mesh.SubdivisionAlgorithm", shape.subdivisionAlgorithm);
  gmsh.option.setNumber("Mesh.Recombine3DAll", shape.recombine3DAll);
  gmsh.option.setNumber("Mesh.Optimize", options.optimize === "none" ? 0 : 1);
  // Gmsh's default (0) writes only elements belonging to a physical group once
  // ANY physical group exists in the model — i.e. the instant one part has a
  // resolved entity, `gmsh.write()` would silently drop every other
  // entity's elements from .msh/.geo_unrolled output. Physical groups here are
  // purely an additional tag on top of the full mesh, never a filter, so this
  // must always be 1 regardless of whether `parts` is empty.
  gmsh.option.setNumber("Mesh.SaveAll", 1);
  // View steering needs point/boundary seeding off (the probe's steering
  // result holds with these at 0). Set explicitly on EVERY run — the Gmsh
  // singleton persists options across clear(), so a refined run must not
  // poison the next uniform one (or vice versa). Non-view values are Gmsh's
  // own defaults (1, 1, 0), verified live, so uniform output is unchanged.
  gmsh.option.setNumber("Mesh.MeshSizeFromPoints", viewTag !== null ? 0 : 1);
  gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", viewTag !== null ? 0 : 1);
  gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", options.curvatureElements ? Math.round(options.curvatureElements) : 0);
  gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 0);

  return { tmpPath, groupMaps, warnings, conformalApplied, viewTag, swept };
}

/**
 * Resolves `options.engine` down to what will ACTUALLY run, downgrading to
 * `"gmsh"` (with an explanatory warning, never silently) for the two cases
 * fTetWild can't meaningfully help with: a B-rep source (already exact
 * geometry — nothing to be robust against) and a non-3D `dimension`
 * (fTetWild is a volume mesher only). `"gmsh"` itself is never downgraded —
 * it's always valid.
 */
function effectiveEngine(input: MeshGenerationInput, options: MeshOptions): { engine: MeshEngine; warnings: string[] } {
  if (options.engine === "octree") {
    // Unlike fTetWild, octree works on a B-rep too: it meshes the tessellated
    // skin of either source kind (the B-rep path tessellates on host OCCT).
    if (options.dimension !== 3) {
      return {
        engine: "gmsh",
        warnings: [
          `Engine "octree" was requested but dimension is ${options.dimension} — octree only produces 3D hex-dominant volume meshes, so Gmsh was used instead.`,
        ],
      };
    }
    return { engine: "octree", warnings: [] };
  }
  if (options.engine === "meshcad") {
    // Meshes the B-rep's exact faces — a mesh-format source has none.
    if (input.kind !== "brep") {
      return {
        engine: "gmsh",
        warnings: ['Engine "meshcad" was requested but this is a mesh-format source with no B-rep faces — meshio++ triangulates exact CAD faces only, so Gmsh was used instead.'],
      };
    }
    // Prism layers turn the surface into a wedge shell (a volume mesh), so they lift the 2-D-only gate.
    if (options.dimension !== 2 && !options.prismLayers) {
      return {
        engine: "gmsh",
        warnings: [
          `Engine "meshcad" was requested but dimension is ${options.dimension} — mesh-cad only produces 2D surface meshes (set dimension 2, or use an octree/fTetWild/Gmsh engine for volumes), so Gmsh was used instead.`,
        ],
      };
    }
    return { engine: "meshcad", warnings: [] };
  }
  if (options.engine === "octreemesh") {
    // Like octree, works on a B-rep through its tessellated skin.
    if (options.dimension !== 3) {
      return {
        engine: "gmsh",
        warnings: [
          `Engine "octreemesh" was requested but dimension is ${options.dimension} — octree-mesh only produces 3D volume meshes, so Gmsh was used instead.`,
        ],
      };
    }
    return { engine: "octreemesh", warnings: [] };
  }
  if (options.engine === "meshiopp") {
    // The B-rep route meshes exact faces; the mesh route uses the source skin.
    // Both feed the octree, so any 3D source is valid.
    if (options.dimension !== 3) {
      return {
        engine: "gmsh",
        warnings: [
          `Engine "meshiopp" was requested but dimension is ${options.dimension} — the meshio++ volume chain only produces 3D tetrahedral meshes, so Gmsh was used instead.`,
        ],
      };
    }
    return { engine: "meshiopp", warnings: [] };
  }
  if (options.engine !== "ftetwild") return { engine: "gmsh", warnings: [] };
  if (input.kind === "brep") {
    return {
      engine: "gmsh",
      warnings: [
        'Engine "ftetwild" was requested but this is a B-rep source with exact geometry — fTetWild only helps with dirty triangle meshes, so Gmsh was used instead.',
      ],
    };
  }
  if (options.dimension !== 3) {
    return {
      engine: "gmsh",
      warnings: [
        `Engine "ftetwild" was requested but dimension is ${options.dimension} — fTetWild only produces 3D tetrahedral volume meshes, so Gmsh was used instead.`,
      ],
    };
  }
  return { engine: "ftetwild", warnings: [] };
}

/**
 * What `engine: "octree"` cannot honor, named so nothing is silently ignored.
 * `refuse` lists requests the engine can never satisfy — generating anyway
 * would hand back a mesh that quietly differs from what was asked for
 * (quadratic or all-hex output, periodic faces, view-driven sizing) — and the
 * caller throws. `ignored` lists settings that only lose their effect (a
 * Gmsh optimizer pass, Part sizing and physical groups) and become warnings.
 * Defaults carry values for most Gmsh fields (`conformal: true`, the
 * algorithms), so only a value that differs from the default counts.
 */
export function octreeUnsupportedOptions(options: MeshOptions, parts: readonly Part[]): { refuse: string[]; ignored: string[] } {
  const refuse: string[] = [];
  const ignored: string[] = [];
  // Both octree engines share this gate; only the wording of the size knob and
  // of the element-mix remark differs.
  const family = options.engine === "octreemesh" ? "octree-mesh" : "octree";
  const sizing = options.engine === "octreemesh" ? "octreeMeshMaxSize/octreeMeshLevels" : "octreeMaxLevel";
  const mix = options.engine === "octreemesh" ? "decides its own tet or hex output via octreeMeshOutput" : "decides its own hex/pyramid/tet mix";
  if (options.elementOrder !== DEFAULT_MESH_OPTIONS.elementOrder) refuse.push(`elementOrder ${options.elementOrder} (${family} is linear only)`);
  if (options.elementShape !== DEFAULT_MESH_OPTIONS.elementShape) refuse.push(`elementShape "${options.elementShape}" (${family} ${mix})`);
  if ((options.periodic?.length ?? 0) > 0) refuse.push(`periodic (${family} has no face correlation)`);
  if ((options.sizeField?.length ?? 0) > 0) refuse.push(`sizeField (${family} refines by ${sizing} only)`);
  if (options.growthRate && options.growthRate > 1) refuse.push(`growthRate (${family} has no Gmsh Distance/MathEval growth field)`);
  if (options.curvatureElements !== undefined) refuse.push(`curvatureElements ${options.curvatureElements} (${family} has no Gmsh curvature sizing)`);
  if (options.narrowRegionCells !== undefined) refuse.push(`narrowRegionCells ${options.narrowRegionCells} (${family} has no passage-based Gmsh sizing fields)`);
  if ((options.refinementRegions?.length ?? 0) > 0) refuse.push(`refinementRegions (${family} refines by ${sizing} only)`);
  if (options.optimize !== DEFAULT_MESH_OPTIONS.optimize && options.optimize !== "none") ignored.push(`optimize "${options.optimize}"`);
  if (parts.length > 0) {
    ignored.push(`${parts.length} Part(s) — names, sizes, grading, structured divisions, boundary layers and physical groups are not preserved`);
  }
  return { refuse, ignored };
}

/**
 * What `engine: "meshcad"` cannot honor — same contract as
 * {@link octreeUnsupportedOptions}. Refused: requests that would hand back a
 * mesh that quietly differs from what was asked for (quad/recombined output,
 * periodic faces, view-driven sizing). Ignored with a warning: settings that
 * only lose their effect (Gmsh's optimizer, Part sizing and physical groups —
 * the surface mesh has no face correlation to Parts, and `sizeMin` has no
 * meshio++ counterpart).
 */
export function meshcadUnsupportedOptions(options: MeshOptions, parts: readonly Part[]): { refuse: string[]; ignored: string[] } {
  const refuse: string[] = [];
  const ignored: string[] = [];
  if (options.elementShape !== DEFAULT_MESH_OPTIONS.elementShape) refuse.push(`elementShape "${options.elementShape}" (mesh-cad makes triangles only)`);
  if (options.prismLayers && options.elementOrder !== 1) refuse.push("prismLayers with elementOrder 2 (layers grow over linear triangles)");
  if ((options.periodic?.length ?? 0) > 0) refuse.push("periodic (mesh-cad has no face correlation)");
  if ((options.sizeField?.length ?? 0) > 0) refuse.push("sizeField (mesh-cad sizes by Max size, curvature deviation and cells-across-gaps)");
  if (options.growthRate && options.growthRate > 1) refuse.push("growthRate (mesh-cad sizes by Max size, curvature deviation and cells-across-gaps)");
  if (options.curvatureElements !== undefined) refuse.push("curvatureElements (mesh-cad uses meshcadCurvatureDeviation instead)");
  if (options.narrowRegionCells !== undefined) refuse.push("narrowRegionCells (mesh-cad uses meshcadCellsAcrossGaps instead)");
  if ((options.refinementRegions?.length ?? 0) > 0) refuse.push("refinementRegions (mesh-cad sizes by Max size, curvature deviation and cells-across-gaps)");
  if (options.sizeMin !== DEFAULT_MESH_OPTIONS.sizeMin) ignored.push(`sizeMin ${options.sizeMin}`);
  if (options.optimize !== DEFAULT_MESH_OPTIONS.optimize && options.optimize !== "none") ignored.push(`optimize "${options.optimize}"`);
  if (parts.length > 0) {
    ignored.push(`${parts.length} Part(s) — names, sizes, grading, structured divisions, boundary layers and physical groups are not preserved`);
  }
  return { refuse, ignored };
}

/**
 * What `engine: "meshiopp"` cannot honor — same contract as
 * {@link octreeUnsupportedOptions}. Refused: requests that would hand back a
 * mesh that quietly differs from what was asked for (quadratic or recombined
 * output, periodic faces, view-driven sizing/refinement). Ignored with a
 * warning: settings that only lose their effect (Gmsh's optimizer, `sizeMin`,
 * the other octree engine's sizing knobs and Part settings). `sizeMax` and
 * `octreeMeshLevels` ARE meaningful: they are the adapt chain's finest and
 * coarsest sizes.
 */
export function meshioppUnsupportedOptions(options: MeshOptions, parts: readonly Part[]): { refuse: string[]; ignored: string[] } {
  const refuse: string[] = [];
  const ignored: string[] = [];
  if (options.elementOrder !== DEFAULT_MESH_OPTIONS.elementOrder) refuse.push(`elementOrder ${options.elementOrder} (meshiopp adapts linear tetrahedra only)`);
  if (options.elementShape !== DEFAULT_MESH_OPTIONS.elementShape) refuse.push(`elementShape "${options.elementShape}" (meshiopp always emits tetrahedra)`);
  if ((options.periodic?.length ?? 0) > 0) refuse.push("periodic (meshiopp has no face correlation)");
  if ((options.sizeField?.length ?? 0) > 0) refuse.push("sizeField (meshiopp sizes by sizeMax + octreeMeshLevels only)");
  if (options.growthRate && options.growthRate > 1) refuse.push("growthRate (meshiopp sizes by sizeMax + octreeMeshLevels only)");
  if (options.curvatureElements !== undefined) refuse.push("curvatureElements (meshiopp sizes by sizeMax + octreeMeshLevels only)");
  if (options.narrowRegionCells !== undefined) refuse.push("narrowRegionCells (meshiopp sizes by sizeMax + octreeMeshLevels only)");
  if ((options.refinementRegions?.length ?? 0) > 0) refuse.push("refinementRegions (meshiopp sizes by sizeMax + octreeMeshLevels only)");
  if (options.sizeMin !== DEFAULT_MESH_OPTIONS.sizeMin) ignored.push(`sizeMin ${options.sizeMin}`);
  if (options.optimize !== DEFAULT_MESH_OPTIONS.optimize && options.optimize !== "none") ignored.push(`optimize "${options.optimize}"`);
  if (options.octreeMeshMaxSize !== DEFAULT_MESH_OPTIONS.octreeMeshMaxSize) ignored.push(`octreeMeshMaxSize ${options.octreeMeshMaxSize} (sizeMax is the target)`);
  if (options.octreeMeshOutput !== DEFAULT_MESH_OPTIONS.octreeMeshOutput) ignored.push(`octreeMeshOutput "${options.octreeMeshOutput}" (meshiopp emits tetrahedra)`);
  if (options.octreeMeshHexGrading === "graded") ignored.push('octreeMeshHexGrading "graded" (meshiopp emits tetrahedra)');
  if (parts.length > 0) {
    ignored.push(`${parts.length} Part(s) — names, sizes, grading, structured divisions, boundary layers and physical groups are not preserved`);
  }
  return { refuse, ignored };
}

/** The hanging-node constraints of an octree run, recovered from the merged
 * Gmsh model (so they share its node tags with every downstream reader) plus
 * the variables they are tied on. */
export interface OctreeMpc {
  result: HangingResult;
  variables: string[];
}

function isDefaultMpcVariables(variables: readonly string[]): boolean {
  return variables.length === DEFAULT_MPC_VARIABLES.length && variables.every((v, i) => v === DEFAULT_MPC_VARIABLES[i]);
}

/** Reads the merged octree model's nodes and hexahedra and recovers the MPCs. */
function deriveOctreeMpc(gmsh: GmshApi, variables: string[]): OctreeMpc {
  const raw = gmsh.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
  const nodes: MpcNode[] = raw.nodeTags.map((tag, i) => ({ tag, x: raw.coord[i * 3], y: raw.coord[i * 3 + 1], z: raw.coord[i * 3 + 2] }));
  const els = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
  const hexes: number[][] = [];
  els.elementTypes.forEach((type, t) => {
    if (type !== 5) return; // hexahedron (Gmsh type 5): the only class the hanging transition emits
    const tags = els.nodeTags[t];
    for (let i = 0; i + 8 <= tags.length; i += 8) hexes.push(tags.slice(i, i + 8));
  });
  return { result: findHangingConstraints(nodes, hexes), variables: [...variables] };
}

/**
 * Fills the volume enclosed by the inward prism cap with Gmsh tetrahedra.
 *
 * `meshcadService` grows the wedge layers inward (meshio++ `boundaryLayer` with
 * `reverse: true`) and hands back the cap as the one closed triangle block that
 * is not the original skin. The cap is written as its own discrete surface MSH
 * (dim 2, tag 1 — a dim-2 and a dim-3 block in ONE MSH do not merge, probe
 * `prism-merge.ts`), Gmsh fills the volume behind it with `addSurfaceLoop` +
 * `addVolume` + `generate(3)` WITHOUT remeshing it (verified on `block.stp` and
 * `bull.stp`: every cap triangle survives node-for-node), and the tetrahedra
 * are welded back into the layer mesh by exact coordinate. The cap-preservation
 * check is a hard refusal: a remeshed cap would leave hanging nodes where the
 * fill meets the wedges.
 *
 * Sizing is the surface's own target (`sizeMax`, 0.2× as the minimum) and the
 * 3-D algorithm is fixed to Delaunay, the route the probe verified. Threads are
 * pinned to 1 and read back like every other Gmsh path.
 */
function fillPrismVolume(gmsh: GmshApi, layered: MeshCadLayeredVolume, targetSize: number): { points: number[]; tetra: number[]; stats: PrismFillStats } {
  const capMsh = capToMsh41(layered.points, layered.cap);
  const capKeys = surfaceTriangleKeys(layered.points, [layered.cap]);
  if (capKeys.size === 0) throw new Error("prism fill: the cap has no triangles — nothing to fill.");
  const enclosed = Math.abs(signedSurfaceVolume(layered.points, [layered.cap]));
  const capPath = "/pv.msh";
  gmsh.clear();
  gmsh.model.add(`prism-fill-${++_modelCounter}`);
  // Gmsh's singleton keeps OPTIONS across clear(), so every option this route
  // depends on is set explicitly (same rule as loadGeometryAndApplyOptions).
  for (const k of ["General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"]) {
    gmsh.option.setNumber(k, 1);
    const raw: unknown = gmsh.option.getNumber(k);
    const actual = typeof raw === "number" ? raw : (raw as { value?: number })?.value;
    if (actual !== 1) throw new Error(`prism fill: could not enforce ${k}=1 (got ${String(actual)}).`);
  }
  gmsh.option.setNumber("Mesh.ElementOrder", 1);
  gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 0);
  gmsh.option.setNumber("Mesh.Algorithm3D", 1);
  gmsh.option.setNumber("Mesh.MeshSizeMin", targetSize * 0.2);
  gmsh.option.setNumber("Mesh.MeshSizeMax", targetSize);
  gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 1);
  gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1);
  gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0);
  try {
    gmsh.FS.writeFile(capPath, capMsh);
    gmsh.merge(capPath);
    const tags = ((gmsh.model.getEntities(2).dimTags as number[]) ?? []).filter((_: number, i: number) => i % 2 === 1);
    if (tags.length === 0) throw new Error("prism fill: the cap surface did not survive the merge (no dim-2 entities).");
    const loop = gmsh.model.geo.addSurfaceLoop(tags);
    gmsh.model.geo.addVolume([loop]);
    gmsh.model.geo.synchronize();
    try {
      gmsh.model.mesh.generate(3);
    } catch (err) {
      const raw = ((err as Error)?.message ?? String(err)).trim();
      if (!isWasmAbort(raw)) throw err;
      resetGmsh();
      throw new Error(`Gmsh crashed while filling the volume behind the prism layers (${raw || "WASM abort"}). Try a larger Prism first height, fewer layers, or a coarser Size max.`);
    }
  } finally {
    try {
      gmsh.FS.unlink(capPath);
    } catch {
      /* ignore */
    }
  }
  const nodes = gmsh.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
  const e3 = gmsh.model.mesh.getElements(3) as { elementTypes: number[]; nodeTags: number[][] };
  const unexpected = e3.elementTypes.filter((t) => t !== 4);
  if (unexpected.length > 0) throw new Error(`prism fill produced element type(s) ${unexpected.join(", ")}; only tetrahedra were expected — refusing the mesh.`);
  const tetNodes: number[] = [];
  for (let t = 0; t < e3.elementTypes.length; t++) {
    if (e3.elementTypes[t] !== 4) continue;
    for (const id of e3.nodeTags[t]) tetNodes.push(Number(id));
  }
  if (tetNodes.length === 0) throw new Error("prism fill produced no tetrahedra — the cap encloses no volume (the layers may consume the whole solid).");
  // Cap preservation: every triangle Gmsh reports on the surface must be one of
  // the input cap's own, and none may be missing.
  const tagKey = new Map<number, string>();
  for (let i = 0; i < nodes.nodeTags.length; i++) tagKey.set(Number(nodes.nodeTags[i]), coordinateKey(nodes.coord[i * 3], nodes.coord[i * 3 + 1], nodes.coord[i * 3 + 2]));
  const e2 = gmsh.model.mesh.getElements(2) as { elementTypes: number[]; nodeTags: number[][] };
  const triIndex = e2.elementTypes.indexOf(2);
  const outTris = triIndex >= 0 ? e2.nodeTags[triIndex] : [];
  let kept = 0;
  for (let i = 0; i + 2 < outTris.length; i += 3) {
    const key = [0, 1, 2].map((j) => tagKey.get(Number(outTris[i + j])) ?? "?").sort().join(" ");
    if (capKeys.has(key)) kept++;
  }
  if (outTris.length / 3 !== capKeys.size || kept !== capKeys.size) {
    throw new Error(
      `prism fill remeshed the cap (${kept} of ${capKeys.size} cap triangles kept, ${outTris.length / 3} output) — the tetrahedra would not weld to the wedge layers, so the mesh was refused.`
    );
  }
  const welded = weldFillMesh(layered.points, { points: nodes.coord, nodeTags: nodes.nodeTags, tetNodes });
  const fillVolume = signedTetraVolume(welded.points, welded.tetra);
  return {
    points: welded.points,
    tetra: welded.tetra,
    stats: {
      numInteriorTetrahedra: Math.floor(welded.tetra.length / 4),
      numInteriorNodes: welded.appended,
      numCapTriangles: capKeys.size,
      numCapTrianglesPreserved: kept,
      enclosedVolume: enclosed,
      fillVolume,
      relativeVolumeDrift: enclosed > 0 ? (fillVolume - enclosed) / enclosed : 0,
    },
  };
}

/**
 * Populates `gmsh`'s CURRENT model with a finished volume mesh, dispatching
 * on `options.engine` (as resolved by {@link effectiveEngine}) — the single
 * seam every meshing/export entry point below (`generateMesh`,
 * `exportMeshFormat`, `exportMdpa`) shares, so the fTetWild alternative
 * reuses every existing downstream read-back path (`buildIndices`/
 * `buildEdges`/`gmsh.write()`/`extractMdpaMesh`/
 * `computeQualityAndWorstElements`) completely unchanged — see AGENTS.md's
 * fTetWild section for the full design.
 *
 * `"gmsh"` is byte-for-byte the original `loadGeometryAndApplyOptions` +
 * `runMeshGenerate` sequence this function replaces at each call site.
 *
 * `"ftetwild"` (mesh-format 3D sources only, per `effectiveEngine`'s gate)
 * instead: parses the raw STL bytes into a welded triangle soup
 * (`parseToWeldedMesh`, entirely host-side, no WASM — the exact input shape
 * `check_mesh_health`/`promote_mesh_to_brep` already use for the identical
 * four dirty-mesh formats), tetrahedralizes it (`ftetwildService.ts`'s
 * `tetrahedralize`, which survives the holes/self-intersections/
 * non-manifold edges that make Gmsh's own `classifySurfaces` throw
 * "STL classification produced no surfaces"), serializes the raw result to
 * MSH 4.1 text (`tetsToMsh41`), and `gmsh.merge()`s it into the SAME gmsh
 * model `generateMesh` would otherwise have used directly — verified live:
 * this creates a genuine queryable 3D discrete-volume entity (`getEntities
 * (3)`), not a dead end; `getElements`/`getNodes`/`getElementQualities`/
 * `gmsh.write()` all resolve correctly against it.
 *
 * `idealEdgeLengthRel` (fTetWild's own target-edge-length knob, a FRACTION
 * of the input's own bbox diagonal) is derived from `options.sizeMax` (an
 * ABSOLUTE size) rather than stored as its own field, so the existing size
 * slider/Coarse-Medium-Fine presets keep working unchanged under either
 * engine — `SIZE_MAX_SENTINEL` (no explicit size chosen yet) falls back to
 * fTetWild's own default (`0.05`), which not coincidentally equals what
 * `syncMeshSizeSeed`'s own `diagonal/20` bbox-derived seed already produces.
 *
 * `parts` are silently unused under `"ftetwild"`, same as Gmsh's own STL
 * path already does (`groupMaps` stays `null` either way) — Gmsh's STL
 * reclassification has no part correlation to begin with (see
 * `gmshPartsMap.ts`'s doc comment), and an externally-tetrahedralized mesh
 * has none for the identical reason.
 */
const PLC_ERROR_RE = /PLC Error|segment and a facet intersect/i;

/**
 * Crossing localisation for the PLC retry (roadmap "Retry a failed mesh by
 * refining around self-intersections"): tessellates the B-rep host-side and
 * runs meshio++ `findIntersections` over the unwelded soup (the
 * `brepHealth` sampled-check pattern), clusters pair midpoints on a
 * `size0` grid (largest clusters first, cap 8). Returns [] when nothing is
 * found or the tessellation exceeds the 50k-triangle ceiling at both
 * presets — the caller then rethrows the original PLC error. Never throws.
 */
async function detectCrossingCentres(
  extensionPath: string,
  stepBytes: Uint8Array,
  size0: number
): Promise<Vec3[]> {
  try {
    const oc = await getOcct(extensionPath);
    oc.FS.writeFile("/rt.step", stepBytes);
    const cleanup: Array<{ delete(): void }> = [];
    try {
      const shape = readShape(oc, "/rt.step", "step", cleanup);
      for (const preset of ["standard", "draft"] as const) {
        const groups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS[preset]);
        const positions: number[] = [];
        const data: number[] = [];
        const triVerts: number[][] = [];
        for (const g of groups) {
          for (const f of g.faces) {
            const p = f.buffers.positions;
            const ix = f.buffers.indices;
            const base = positions.length / 3;
            for (let i = 0; i < p.length; i++) positions.push(p[i]);
            for (let t = 0; t < ix.length; t += 3) {
              const vv = [base + ix[t], base + ix[t + 1], base + ix[t + 2]];
              data.push(...vv);
              triVerts.push(vv);
            }
          }
        }
        if (triVerts.length === 0 || triVerts.length > 50000) continue;
        const m = await getMeshio();
        const mesh = {
          points: Float64Array.from(positions),
          dim: 3,
          cells: [{ type: "triangle", nodesPerCell: 3, data: Int32Array.from(data) }],
        };
        const res = m.findIntersections(mesh, { segments: false }) as unknown as { pairs?: ArrayLike<number> };
        const pairs = res.pairs ?? [];
        const buckets = new Map<string, Vec3[]>();
        for (let i = 0; i + 1 < pairs.length; i += 2) {
          const mid: Vec3 = [0, 0, 0];
          for (const t of [Number(pairs[i]), Number(pairs[i + 1])]) {
            for (const vi of triVerts[t]) {
              mid[0] += positions[vi * 3] / 6;
              mid[1] += positions[vi * 3 + 1] / 6;
              mid[2] += positions[vi * 3 + 2] / 6;
            }
          }
          const k = `${Math.floor(mid[0] / size0)},${Math.floor(mid[1] / size0)},${Math.floor(mid[2] / size0)}`;
          const arr = buckets.get(k);
          if (arr) arr.push(mid);
          else buckets.set(k, [mid]);
        }
        if (buckets.size === 0) return [];
        return [...buckets.values()]
          .sort((a, b) => b.length - a.length)
          .slice(0, 8)
          .map((arr) => arr.reduce<Vec3>((s, p) => [s[0] + p[0] / arr.length, s[1] + p[1] / arr.length, s[2] + p[2] / arr.length], [0, 0, 0]));
      }
      return [];
    } finally {
      for (let i = cleanup.length - 1; i >= 0; i--) {
        try { cleanup[i].delete(); } catch { /* ignore */ }
      }
      try { oc.FS.unlink("/rt.step"); } catch { /* ignore */ }
    }
  } catch {
    return [];
  }
}

async function populateMeshedModel(
  extensionPath: string,
  gmsh: GmshApi,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[]
): Promise<{ tmpPath: string | null; groupMaps: PartGroupMaps | null; engineUsed: MeshEngine; warnings: string[]; conformalApplied: boolean; octree?: OctreeStats; octreeMpc?: OctreeMpc; octreeMesh?: OctreeMeshStats; meshcad?: MeshCadStats; meshiopp?: MeshioppStats; gmsh?: GmshApi; retryCentres?: number }> {
  const { engine, warnings } = effectiveEngine(input, options);
  if (options.prismLayers && engine !== "meshcad") {
    warnings.push(`Ignored: prismLayers only apply under engine "meshcad" with a B-rep source (this run used "${engine}").`);
  }

  if (engine === "meshiopp") {
    const unsupported = meshioppUnsupportedOptions(options, parts);
    if (unsupported.refuse.length > 0) {
      throw new Error(
        `engine "meshiopp" cannot honor: ${unsupported.refuse.join("; ")}. Remove them or switch the engine to "gmsh".`
      );
    }
    for (const note of unsupported.ignored) warnings.push(`Ignored under engine "meshiopp": ${note}.`);
    const { mshText, stats } = await meshioppVolume(
      input.kind === "brep" ? { kind: "brep", stepBytes: input.stepBytes } : { kind: "mesh", stlBytes: input.stlBytes },
      {
        sizeMax: options.sizeMax,
        levels: options.octreeMeshLevels,
        minAngle: options.meshcadMinAngle,
        smoothIterations: options.meshcadSmoothIterations,
        curvatureDeviation: options.meshcadCurvatureDeviation,
        cellsAcrossGaps: options.meshcadCellsAcrossGaps,
        grading: options.meshcadGrading,
      }
    );
    gmsh.clear();
    gmsh.model.add(`model-${++_modelCounter}`);
    const tmpPath = "/i.msh";
    gmsh.FS.writeFile(tmpPath, mshText);
    gmsh.merge(tmpPath);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    for (const w of stats.warnings) warnings.push(/^meshio\+\+:/i.test(w) ? w : `Meshio++: ${w}`);
    return { tmpPath, groupMaps: null, engineUsed: "meshiopp", warnings, conformalApplied: false, meshiopp: stats };
  }

  if (engine === "meshcad") {
    const unsupported = meshcadUnsupportedOptions(options, parts);
    if (unsupported.refuse.length > 0) {
      throw new Error(`engine "meshcad" cannot honor: ${unsupported.refuse.join("; ")}. Remove them or switch the engine to "gmsh".`);
    }
    for (const note of unsupported.ignored) warnings.push(`Ignored under engine "meshcad": ${note}.`);
    // effectiveEngine only returns "meshcad" for a B-rep source.
    const brepInput = input as Extract<MeshGenerationInput, { kind: "brep" }>;
    const { mshText, stats, layeredVolume } = await meshcadSurfaceMesh(brepInput.stepBytes, {
      sizeMax: options.sizeMax,
      order: options.elementOrder,
      minAngle: options.meshcadMinAngle,
      smoothIterations: options.meshcadSmoothIterations,
      curvatureDeviation: options.meshcadCurvatureDeviation,
      cellsAcrossGaps: options.meshcadCellsAcrossGaps,
      grading: options.meshcadGrading,
      prismLayers: options.prismLayers,
    });
    gmsh.clear();
    gmsh.model.add(`model-${++_modelCounter}`);
    let finalMsh = mshText;
    if (layeredVolume) {
      // The prism layers enclose the remaining interior; Gmsh fills it and the
      // combined mesh (wedges + pyramids + tetrahedra) is merged volume-only.
      const fill = fillPrismVolume(gmsh, layeredVolume, stats.targetSize);
      stats.prismFill = fill.stats;
      finalMsh = wedgesToMsh41(fill.points, [...layeredVolume.cells, { type: "tetra", data: fill.tetra }]);
      gmsh.clear();
      gmsh.model.add(`model-${++_modelCounter}`);
    }
    const tmpPath = "/i.msh";
    gmsh.FS.writeFile(tmpPath, finalMsh);
    gmsh.merge(tmpPath);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    for (const w of stats.warnings) warnings.push(`Mesh-CAD: ${w}`);
    return { tmpPath, groupMaps: null, engineUsed: "meshcad", warnings, conformalApplied: false, meshcad: stats };
  }

  if (engine === "octreemesh") {
    const unsupported = octreeUnsupportedOptions(options, parts);
    if (unsupported.refuse.length > 0) {
      throw new Error(
        `engine "octreemesh" cannot honor: ${unsupported.refuse.join("; ")}. Remove them or switch the engine to "gmsh".`
      );
    }
    for (const note of unsupported.ignored) warnings.push(`Ignored under engine "octreemesh": ${note}.`);
    const stlBytes = input.kind === "stl" ? input.stlBytes : await brepSkinStlBytes(extensionPath, input.stepBytes);
    const { mshText, stats } = await octreeMeshVolume(stlBytes, {
      output: options.octreeMeshOutput,
      hexGrading: options.octreeMeshHexGrading,
      hexBalance: options.octreeMeshHexBalance,
      hexRetries: options.octreeMeshHexRetries,
      maxSize: options.octreeMeshMaxSize,
      levels: options.octreeMeshLevels,
    });
    gmsh.clear();
    gmsh.model.add(`model-${++_modelCounter}`);
    const tmpPath = "/i.msh";
    gmsh.FS.writeFile(tmpPath, mshText);
    gmsh.merge(tmpPath);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    for (const w of stats.warnings) warnings.push(`Octree-mesh: ${w}`);
    return { tmpPath, groupMaps: null, engineUsed: "octreemesh", warnings, conformalApplied: false, octreeMesh: stats };
  }

  if (engine === "octree") {
    const unsupported = octreeUnsupportedOptions(options, parts);
    if (unsupported.refuse.length > 0) {
      throw new Error(
        `engine "octree" cannot honor: ${unsupported.refuse.join("; ")}. Remove them or switch the engine to "gmsh".`
      );
    }
    for (const note of unsupported.ignored) warnings.push(`Ignored under engine "octree": ${note}.`);
    const stlBytes = input.kind === "stl" ? input.stlBytes : await brepSkinStlBytes(extensionPath, input.stepBytes);
    const { mshText, stats } = await octreeMesh(stlBytes, {
      maxLevel: options.octreeMaxLevel,
      snap: options.octreeSnap,
      transition: options.octreeTransition,
    });
    gmsh.clear();
    gmsh.model.add(`model-${++_modelCounter}`);
    const tmpPath = "/i.msh";
    gmsh.FS.writeFile(tmpPath, mshText);
    gmsh.merge(tmpPath);
    gmsh.option.setNumber("Mesh.SaveAll", 1);
    if (stats.numRefused > 0) {
      warnings.push(`Octree refused ${stats.numRefused} of ${stats.numSnapped + stats.numRefused} node snaps (left unsnapped, never forced).`);
    }
    let octreeMpc: OctreeMpc | undefined;
    if (stats.transition === "hanging") {
      if (options.octreeSnap) {
        warnings.push('Octree "hanging" transition ignores octreeSnap: a snapped hanging node leaves its parent edge, so its constraint would no longer be exact.');
      }
      octreeMpc = deriveOctreeMpc(gmsh, options.mpcVariables);
      stats.constraints = mpcFacts(octreeMpc.result, octreeMpc.variables);
      if (octreeMpc.result.constraints.length !== stats.numHanging) {
        warnings.push(
          `Octree reported ${stats.numHanging} hanging nodes but ${octreeMpc.result.constraints.length} were recovered from the leaf grid — the constraint set is incomplete; do not trust the MPCs.`
        );
      }
    } else if (!isDefaultMpcVariables(options.mpcVariables)) {
      warnings.push('Ignored: mpcVariables only apply to octreeTransition "hanging".');
    }
    return { tmpPath, groupMaps: null, engineUsed: "octree", warnings, conformalApplied: false, octree: stats, ...(octreeMpc ? { octreeMpc } : {}) };
  }

  if (engine === "gmsh") {
    let loaded = await loadGeometryAndApplyOptions(extensionPath, gmsh, input, options, parts);
    let activeGmsh = gmsh;
    let retryCentres: number | undefined;
    try {
      try {
        runMeshGenerate(gmsh, options, parts, loaded.swept, warnings);
      } catch (err) {
        // PLC retry (roadmap 4.21): a segment/facet intersection failure is
        // retried ONCE with Ball refinement at self-intersection clusters
        // detected host-side. `runMeshGenerate` already reset the poisoned
        // singleton, so the retry re-fetches a fresh handle (the caller's
        // handle is dead from here on — returned as `gmsh` below).
        const raw = (err as Error)?.message ?? String(err);
        if (!PLC_ERROR_RE.test(raw) || input.kind !== "brep" || options.dimension !== 3) throw err;
        const size0 = options.sizeMax !== SIZE_MAX_SENTINEL && options.sizeMax > 0 ? options.sizeMax : 0;
        const oc = await getOcct(extensionPath);
        const cleanup: Array<{ delete(): void }> = [];
        let diag = size0;
        try {
          oc.FS.writeFile("/rt.step", input.stepBytes);
          const shape = readShape(oc, "/rt.step", "step", cleanup);
          diag = diag || bboxDiagonal(oc, shape, cleanup) / 20;
        } catch {
          diag = diag || 1;
        } finally {
          for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* ignore */ } }
          try { oc.FS.unlink("/rt.step"); } catch { /* ignore */ }
        }
        const centres = await detectCrossingCentres(extensionPath, input.stepBytes, diag);
        if (centres.length === 0) throw err;
        warnings.push(
          `Mesh generate failed with a PLC segment/facet intersection; retrying once with local refinement (Ball regions at ${centres.length} crossing cluster(s), size ${diag.toPrecision(3)}).`
        );
        const fresh = await getGmsh(extensionPath);
        const retryOptions: MeshOptions = {
          ...options,
          refinementRegions: [
            ...(options.refinementRegions ?? []),
            ...centres.map((c, i) => ({ kind: "sphere" as const, name: `retry-${i + 1}`, center: c, radius: diag * 3, sizeIn: diag / 2, thickness: diag })),
          ],
        };
        loaded = await loadGeometryAndApplyOptions(extensionPath, fresh, input, retryOptions, parts);
        activeGmsh = fresh;
        retryCentres = centres.length;
        try {
          runMeshGenerate(fresh, retryOptions, parts, loaded.swept, warnings);
        } catch (retryErr) {
          throw new Error(`${raw} (the local-refinement retry also failed: ${(retryErr as Error)?.message ?? String(retryErr)})`);
        }
      }
      runMeshOptimizePostPass(activeGmsh, options, warnings);
    } finally {
      // The view steered the background mesh; it must not survive the generate
      // (roadmap "no view is left behind"). Removal after generate keeps the
      // read-back below view-free, and a WASM abort already reset the
      // singleton — so a failing remove is swallowed, never rethrown.
      if (loaded.viewTag !== null) {
        try {
          activeGmsh.view.remove(loaded.viewTag);
        } catch {
          /* already reset or already removed */
        }
      }
    }
    return {
      tmpPath: loaded.tmpPath,
      groupMaps: loaded.groupMaps,
      engineUsed: "gmsh",
      warnings: [...warnings, ...loaded.warnings],
      conformalApplied: loaded.conformalApplied,
      gmsh: activeGmsh,
      ...(retryCentres !== undefined ? { retryCentres } : {}),
    };
  }

  if ((options.sizeField?.length ?? 0) > 0) {
    warnings.push('sizeField was ignored — engine "ftetwild" never runs Gmsh\'s field pipeline (mesh-format 3D only); switch to engine "gmsh" for view-driven sizing.');
    if (options.growthRate && options.growthRate > 1) {
      warnings.push('growthRate was ignored — engine "ftetwild" never runs Gmsh\'s field pipeline (mesh-format 3D only); switch to engine "gmsh" for growth sizing.');
    }
  }
  if ((options.refinementRegions?.length ?? 0) > 0) {
    warnings.push('refinementRegions was ignored — engine "ftetwild" never runs Gmsh\'s field pipeline (mesh-format 3D only); switch to engine "gmsh" for refinement regions.');
  }
  if (options.curvatureElements !== undefined) {
    warnings.push('curvatureElements was ignored — engine "ftetwild" never runs Gmsh\'s curvature sizing (mesh-format 3D only); switch to engine "gmsh" for it.');
  }
  if (options.narrowRegionCells !== undefined) {
    warnings.push('narrowRegionCells was ignored — engine "ftetwild" never runs Gmsh\'s passage sizing fields (mesh-format 3D only); switch to engine "gmsh" for it.');
  }

  // engine === "ftetwild" — effectiveEngine only returns this for input.kind
  // === "stl" (mesh-format) at dimension 3.
  const stlInput = input as Extract<MeshGenerationInput, { kind: "stl" }>;
  gmsh.clear();
  gmsh.model.add(`model-${++_modelCounter}`);

  const welded = parseToWeldedMesh(stlInput.stlBytes, "stl");
  const allTriangles = Array.from({ length: Math.floor(welded.indices.length / 3) }, (_, i) => i);
  const bounds = boundsOfTriangles(welded.positions, welded.indices, allTriangles);
  const diagonal = bounds ? boundsDiagonal(bounds) : 0;
  const idealEdgeLengthRel =
    options.sizeMax === SIZE_MAX_SENTINEL || !(diagonal > 0) ? 0.05 : Math.min(1, options.sizeMax / diagonal);

  const { vertices, tets } = await tetrahedralize(welded, {
    epsRel: options.ftetwildEpsRel,
    idealEdgeLengthRel,
    manifoldSurface: options.ftetwildManifoldSurface,
    coarsen: options.ftetwildCoarsen,
    disableFiltering: options.ftetwildDisableFiltering,
  });
  const mshText = tetsToMsh41(vertices, tets);

  // Short MEMFS path — this build's OCCT module has a documented undocumented
  // path-length cliff (see meshHeal.ts's writeShape callers); unconfirmed but
  // untested for this gmsh-wasm build, so kept short defensively.
  const tmpPath = "/i.msh";
  gmsh.FS.writeFile(tmpPath, mshText);
  gmsh.merge(tmpPath);
  // Same reasoning as loadGeometryAndApplyOptions's own Mesh.SaveAll — moot
  // today since `groupMaps` is always null here (no physical groups can
  // exist), but set for consistency/future-proofing at negligible cost.
  gmsh.option.setNumber("Mesh.SaveAll", 1);

  return { tmpPath, groupMaps: null, engineUsed: "ftetwild", warnings, conformalApplied: false };
}

/**
 * Samples a wall curve as a short polyline. Gmsh exposes a curve's parametric
 * bounds and values directly, so this works for arcs/splines as well as lines;
 * the boundary-endpoint fallback keeps a curve measurable if those calls fail
 * on an unusual entity.
 */
function sampleWallCurve(gmsh: GmshApi, tag: number): Array<[number, number, number]> {
  try {
    const bounds = gmsh.model.getParametrizationBounds(1, tag) as { min: number[]; max: number[] };
    const u0 = bounds.min?.[0] ?? 0;
    const u1 = bounds.max?.[0] ?? 1;
    if (!(u1 > u0)) return [];
    const samples: number[] = [];
    for (let i = 0; i <= 16; i++) samples.push(u0 + ((u1 - u0) * i) / 16);
    const value = gmsh.model.getValue(1, tag, samples) as { coord: number[] };
    const points: Array<[number, number, number]> = [];
    for (let i = 0; i + 2 < value.coord.length; i += 3) {
      points.push([value.coord[i], value.coord[i + 1], value.coord[i + 2]]);
    }
    if (points.length >= 2) return points;
  } catch {
    /* fall through to the endpoint fallback */
  }
  try {
    const boundary = gmsh.model.getBoundary([1, tag], false, false, false) as { outDimTags: number[] };
    const points: Array<[number, number, number]> = [];
    for (let i = 0; i + 1 < boundary.outDimTags.length; i += 2) {
      if (boundary.outDimTags[i] !== 0) continue;
      const value = gmsh.model.getValue(0, boundary.outDimTags[i + 1], []) as { coord: number[] };
      if (value.coord.length >= 3) points.push([value.coord[0], value.coord[1], value.coord[2]]);
    }
    return points.length >= 2 ? [points[0], points[points.length - 1]] : [];
  } catch {
    const box = gmsh.model.getBoundingBox(1, tag) as number[];
    return box.length >= 6 ? [[box[0], box[1], box[2]], [box[3], box[4], box[5]]] : [];
  }
}

/**
 * Reads the generated nodes back against every wall Part's requested layer.
 * Only 2-D B-rep generates carry a layer (`applyPartsToGmshModel` warns and
 * ignores it elsewhere), so other generates return `[]` and leave their
 * existing behaviour untouched.
 */
function measureBoundaryLayersFromModel(
  gmsh: GmshApi,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: readonly Part[],
  groupMaps: PartGroupMaps | null,
  coords: ArrayLike<number>
): { results: BoundaryLayerAchieved[]; warnings: string[] } {
  if (input.kind !== "brep" || options.dimension !== 2) return { results: [], warnings: [] };
  const layerParts = parts.filter((p) => p.meshBoundaryLayer != null);
  if (layerParts.length === 0) return { results: [], warnings: [] };
  const curveTagsByPart = new Map<string, number[]>();
  for (const [tag, info] of groupMaps?.curveTagToPart ?? []) {
    const list = curveTagsByPart.get(info.name) ?? [];
    list.push(tag);
    curveTagsByPart.set(info.name, list);
  }
  const walls: BoundaryLayerWall[] = layerParts.map((part) => ({
    part: part.name,
    layer: part.meshBoundaryLayer!,
    polylines: (curveTagsByPart.get(part.name) ?? []).map((tag) => sampleWallCurve(gmsh, tag)).filter((p) => p.length >= 2),
  }));
  let results: BoundaryLayerAchieved[];
  try {
    results = measureBoundaryLayerRows(walls, coords);
  } catch (err) {
    return {
      results: [],
      warnings: [`Boundary layer rows could not be measured (${(err as Error).message}) — the mesh itself is unchanged.`],
    };
  }
  const warnings: string[] = [];
  for (const result of results) {
    if (result.plannedRows > 0 && result.achievedMin < result.plannedRows) {
      warnings.push(
        `Part "${result.part}": boundary layer achieved ${result.achievedMin} of ${result.plannedRows} planned rows at the worst sampled station ` +
          `(median ${result.achievedMedian}, ${Math.round(result.coverage * 100)}% of the sampled wall covered) — check the wall edges and layer thickness.`
      );
    }
  }
  return { results, warnings };
}

/**
 * Generates a mesh from `input` per `options` and returns node/element counts
 * plus a display-ready boundary triangulation (`positions`/`indices`) alongside
 * the raw `.msh` text. For `dimension === 3` the boundary triangles are derived
 * from the tetrahedra (faces appearing in exactly one tet); for `dimension ===
 * 2` the generated triangles are used directly; for `dimension === 1` there is
 * no triangle to display, so `positions`/`indices` are returned empty.
 */
/** Crinkle-cut tet data (roadmap "Looking inside a volume mesh"): tet4 node
 * indices (into the `positions` index space) + per-tet minSICN qualities.
 * Capped at 2M tets — beyond that the transfer to the webview costs more
 * than the inspection is worth, and the field is simply absent. Best-effort:
 * any failure returns `undefined`, never failing the generate. */
function extractTetData(
  gmsh: GmshApi,
  tagToIndex: Map<number, number>
): { indices: Uint32Array; qualities: Float32Array } | undefined {
  try {
    const els = gmsh.model.mesh.getElements(3, -1) as { elementTypes: number[]; elementTags: number[][]; nodeTags: number[][] };
    const tetTagBlocks: number[][] = [];
    const tetNodeBlocks: number[][] = [];
    let tetCount = 0;
    els.elementTypes.forEach((ty, k) => {
      if (ty !== 4) return;
      tetTagBlocks.push(els.elementTags[k]);
      tetNodeBlocks.push(els.nodeTags[k]);
      tetCount += els.elementTags[k].length;
    });
    if (tetCount === 0 || tetCount > 2_000_000) return undefined;
    const indices = new Uint32Array(tetCount * 4);
    const tags: number[] = [];
    let w = 0;
    for (let b = 0; b < tetNodeBlocks.length; b++) {
      const flat = tetNodeBlocks[b];
      tags.push(...tetTagBlocks[b]);
      for (let i = 0; i + 4 <= flat.length; i += 4) {
        for (let j = 0; j < 4; j++) indices[w++] = tagToIndex.get(flat[i + j]) ?? 0;
      }
    }
    const q = gmsh.model.mesh.getElementQualities(tags, "minSICN") as { elementsQuality: number[] };
    if (!Array.isArray(q.elementsQuality) || q.elementsQuality.length !== tetCount) return undefined;
    return { indices, qualities: Float32Array.from(q.elementsQuality) };
  } catch {
    return undefined;
  }
}

export async function generateMesh(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[] = []
): Promise<MeshResult> {
  const gmsh = await getGmsh(extensionPath);

  const outPath = "/out.msh";
  let tmpPath: string | null = null;
  let liveGmsh = gmsh;
  try {
    const loaded = await populateMeshedModel(extensionPath, gmsh, input, options, parts);
    liveGmsh = loaded.gmsh ?? gmsh;
    tmpPath = loaded.tmpPath;

    const nodes = liveGmsh.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
    const { positions, tagToIndex } = buildPositions(nodes);

    // Hanging-node interfaces are no boundary: a coarse face and its fine
    // neighbours never share a corner key, so the dedup would draw all of them.
    const skipRing = loaded.octreeMpc ? hangingInterfaceFilter(loaded.octreeMpc.result) : undefined;
    const { indices, elementGroups } = buildIndices(liveGmsh, options.dimension, tagToIndex, loaded.groupMaps, skipRing);
    const edges = buildEdges(liveGmsh, options.dimension, tagToIndex, skipRing);
    const links = loaded.octreeMpc ? buildMpcLinks(loaded.octreeMpc.result.constraints, tagToIndex) : undefined;
    const warnings = [...loaded.warnings];
    if (links && links.truncated > 0) warnings.push(`Constraint links truncated: ${links.truncated} slave→master segment(s) are not drawn (the counts in octree.constraints are complete).`);

    liveGmsh.write(outPath);
    const mshText = liveGmsh.FS.readFile(outPath, { encoding: "utf8" }) as string;

    const { quality, worstElements } = computeQualityAndWorstElements(liveGmsh, options.dimension, tagToIndex, options.elementOrder);
    const tetData = options.dimension === 3 && options.elementOrder === 1
      ? extractTetData(liveGmsh, tagToIndex)
      : undefined;
    const measured = measureBoundaryLayersFromModel(liveGmsh, input, options, parts, loaded.groupMaps, nodes.coord);

    return {
      positions,
      indices,
      edges,
      elementGroups,
      nodeCount: nodes.nodeTags.length,
      elementCount: countElements(liveGmsh, options.dimension),
      mshText,
      quality,
      worstElements,
      ...(tetData ? { tetIndices: tetData.indices, tetQualities: tetData.qualities } : {}),
      engineUsed: loaded.engineUsed,
      warnings: [...warnings, ...measured.warnings],
      conformalApplied: loaded.conformalApplied,
      boundaryLayers: measured.results.length > 0 ? measured.results : undefined,
      ...(links ? { constraintLinks: links.indices } : {}),
      ...(loaded.octree ? { octree: loaded.octree } : {}),
      ...(loaded.octreeMesh ? { octreeMesh: loaded.octreeMesh } : {}),
      ...(loaded.meshcad ? { meshcad: loaded.meshcad } : {}),
      ...(loaded.meshiopp ? { meshiopp: loaded.meshiopp } : {}),
    };
  } finally {
    if (tmpPath) {
      try { liveGmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
    try { liveGmsh.FS.unlink(outPath); } catch { /* ignore */ }
  }
}

export interface RepairMeshResult {
  /** ASCII STL bytes of the repaired (watertight, manifold) surface. */
  stlBytes: Uint8Array;
  nodeCount: number;
  elementCount: number;
}

/**
 * Repairs a dirty triangle mesh (holes, self-intersections, non-manifold
 * edges — exactly what `check_mesh_health` already diagnoses and
 * `promote_mesh_to_brep` then fails to close) into a watertight surface, by
 * tetrahedralizing it with fTetWild and taking the resulting volume mesh's
 * own boundary. A tet mesh's boundary is watertight and manifold BY
 * CONSTRUCTION regardless of how broken the input was — holes close,
 * self-intersections resolve, and fTetWild's own winding-number-based
 * interior classification handles the rest (see `ftetwildService.ts`). This
 * closes roadmap item "Robust volumetric meshing from a skin mesh"'s own
 * Phase 1 shape ("repair, then reuse the existing mesher") without either of
 * its originally-scoped blockers (an unmerged meshio++ SDF branch, or a
 * nonexistent WASM build of MMG).
 *
 * Deliberately reuses `generateMesh` wholesale rather than re-implementing
 * boundary extraction: a 3D `engine: "ftetwild"` generate's own
 * `positions`/`indices` output already IS the tet mesh's boundary
 * triangulation (`buildIndices`'s existing `extractBoundaryFaces` →
 * `boundaryTriangles` path, completely unchanged) — there is nothing else
 * to build. The repaired result is handed back as ASCII STL bytes (via
 * `weldedMeshToStlBytes`), the same shape `check_mesh_health`/
 * `promote_mesh_to_brep` already accept, so a caller's natural next step —
 * re-running either of those on the repaired bytes — needs no new plumbing.
 *
 * No triangle-count ceiling is imposed here — unlike `meshHeal.ts`'s
 * `MAX_HEALABLE_TRIANGLES` (a property of the per-triangle OCCT sewing
 * pipeline specifically, one face per triangle), fTetWild's own cost profile
 * is different and unmeasured at scale; the kernel-worker's existing 5-minute
 * watchdog (`kernelClient.ts`) is the backstop for now.
 */
export async function repairMesh(
  extensionPath: string,
  bytes: Uint8Array,
  format: MeshParseFormat,
  external?: GltfExternalBuffers,
  options?: MeshOptions
): Promise<RepairMeshResult> {
  const welded = parseToWeldedMesh(bytes, format, external);
  const stlBytes = weldedMeshToStlBytes(welded);
  // Repair follows the caller's stored mesh options (envelope, ideal edge
  // length via sizeMax, and the fTetWild flags) — `engine`/`dimension` stay
  // forced: repair IS an fTetWild 3D tetrahedralize-then-extract-boundary.
  const result = await generateMesh(
    extensionPath,
    { kind: "stl", stlBytes },
    { ...DEFAULT_MESH_OPTIONS, ...options, engine: "ftetwild", dimension: 3 },
    []
  );
  const repairedStlBytes = weldedMeshToStlBytes({ positions: result.positions, indices: result.indices });
  return { stlBytes: repairedStlBytes, nodeCount: result.nodeCount, elementCount: result.elementCount };
}

export interface GeoExportResult {
  text: string;
  /**
   * The companion XAO file Gmsh writes alongside `.geo_unrolled` output for
   * OCC-imported (B-rep) geometry — `null` for a pure GEO-kernel model (the
   * STL path), which unrolls fully inline with no companion needed.
   */
  xao: Uint8Array | null;
}

/**
 * Same geometry-import + options setup as `generateMesh`, but writes the
 * model's unrolled `.geo` script instead of meshing — lets Export offer a
 * `.geo_unrolled` target without a second host round trip.
 *
 * OCC B-rep geometry (the STEP re-export every B-rep source goes through) has
 * no native textual GEO representation, so for that path `gmsh.write()` emits
 * a single `Merge "<xao>";` stub referencing a companion XAO file (Gmsh's own
 * OCC-preserving exchange format — it round-trips the shapes, physical
 * groups, and mesh-size fields) that it writes alongside `outPath` in MEMFS.
 * That XAO file is the actual content; `text` alone is a dangling reference
 * to a MEMFS-only path the caller must resolve — see `xao` above. The STL
 * path (GEO-kernel `addSurfaceLoop`/`addVolume`) has no such companion since
 * it unrolls to real Point/Curve/Surface/Volume commands inline.
 *
 * Deliberately does NOT go through `populateMeshedModel` — `engine:
 * "ftetwild"` throws here rather than silently falling back to Gmsh's own
 * geometry import: a `.geo_unrolled` script represents GEOMETRY (Gmsh's own
 * import/classification of it), not a mesh, and fTetWild never runs a Gmsh
 * geometry step at all — there is nothing meaningful to unroll for the mesh
 * it would have produced. `effectiveEngine`'s own B-rep/non-3D downgrades
 * still apply first, so this only actually throws for a genuine
 * 3D-mesh-format request, the one case `.geo_unrolled` export doesn't even
 * make sense to offer for an fTetWild-meshed document.
 */
export async function exportGeoUnrolled(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[] = []
): Promise<GeoExportResult> {
  const { engine } = effectiveEngine(input, options);
  if (engine === "ftetwild") {
    throw new Error(
      '.geo_unrolled export is not available under engine "ftetwild" — it represents Gmsh\'s own geometry import, and fTetWild never runs one. Export a mesh format (e.g. .msh) instead, or switch the engine to "gmsh".'
    );
  }
  if (engine === "meshcad") {
    throw new Error(
      '.geo_unrolled export is not available under engine "meshcad" — it represents Gmsh\'s own geometry import, and mesh-cad never runs one. Export a mesh format (e.g. .msh) instead, or switch the engine to "gmsh".'
    );
  }
  if (engine === "octreemesh") {
    throw new Error(
      '.geo_unrolled export is not available under engine "octreemesh" — it represents Gmsh\'s own geometry import, and the octree-mesh never runs one. Export a mesh format (e.g. .msh) instead, or switch the engine to "gmsh".'
    );
  }
  if (engine === "octree") {
    throw new Error(
      '.geo_unrolled export is not available under engine "octree" — it represents Gmsh\'s own geometry import, and the octree never runs one. Export a mesh format (e.g. .msh) instead, or switch the engine to "gmsh".'
    );
  }
  if (engine === "meshiopp") {
    throw new Error(
      '.geo_unrolled export is not available under engine "meshiopp" — it represents Gmsh\'s own geometry import, and the meshio++ volume chain never runs one. Export a mesh format (e.g. .msh) instead, or switch the engine to "gmsh".'
    );
  }

  const gmsh = await getGmsh(extensionPath);

  const outPath = "/out.geo_unrolled";
  const xaoPath = `${outPath}.xao`;
  let tmpPath: string | null = null;
  try {
    const loaded = await loadGeometryAndApplyOptions(extensionPath, gmsh, input, options, parts);
    tmpPath = loaded.tmpPath;

    gmsh.write(outPath);
    const text = gmsh.FS.readFile(outPath, { encoding: "utf8" }) as string;

    if (loaded.viewTag !== null) {
      try {
        gmsh.view.remove(loaded.viewTag);
      } catch {
        /* already reset or already removed */
      }
    }

    let xao: Uint8Array | null = null;
    try {
      xao = gmsh.FS.readFile(xaoPath) as Uint8Array;
    } catch {
      // no companion — a GEO-kernel-only model unrolled fully inline.
    }

    return { text, xao };
  } finally {
    if (tmpPath) {
      try { gmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
    try { gmsh.FS.unlink(outPath); } catch { /* ignore */ }
    try { gmsh.FS.unlink(xaoPath); } catch { /* ignore */ }
  }
}

/**
 * Meshes `input` per `options`/`parts` (same geometry+options setup as
 * `generateMesh`) and writes the result in any of the other mesh formats
 * Gmsh's `gmsh.write()` supports besides `.msh`/`.geo_unrolled` — see
 * `meshExportFormats.ts` for the registry and which formats were actually
 * confirmed working against this WASM build. `gmsh.write()` dispatches purely
 * by the output path's extension, so this is a thin, format-agnostic
 * generate-then-write, unlike `.geo_unrolled`'s bespoke XAO-companion
 * handling above (none of these formats have an equivalent companion file).
 * `formatId` must not be `"msh"`/`"geoUnrolled"`/`"mdpaElements"`/
 * `"mdpaGeometries"` — those have their own dedicated functions and are never
 * routed through this one (MDPA in particular isn't a Gmsh writer format at
 * all — see `exportMdpa` below).
 */
export async function exportMeshFormat(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[],
  formatId: Exclude<MeshExportFormatId, "msh" | "geoUnrolled" | "mdpaElements" | "mdpaGeometries">
): Promise<string> {
  const format = meshExportFormat(formatId);
  if (!format) throw new Error(`Unknown mesh export format: ${formatId}`);

  const gmsh = await getGmsh(extensionPath);
  const outPath = `/out.${format.extension}`;
  let tmpPath: string | null = null;
  let liveGmsh = gmsh;
  try {
    const loaded = await populateMeshedModel(extensionPath, gmsh, input, options, parts);
    liveGmsh = loaded.gmsh ?? gmsh;
    tmpPath = loaded.tmpPath;

    liveGmsh.write(outPath);
    return liveGmsh.FS.readFile(outPath, { encoding: "utf8" }) as string;
  } finally {
    if (tmpPath) {
      try { liveGmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
    try { liveGmsh.FS.unlink(outPath); } catch { /* ignore */ }
  }
}

/**
 * Meshes `input` per `options`/`parts` and hand-serializes the result as
 * Kratos MDPA text via `mdpaWriter.ts`'s pure `writeMdpa()`. Unlike every
 * other export format in this file, MDPA has no `liveGmsh.write()` support at
 * all — there is no MEMFS write/read-back round trip here; `extractMdpaMesh`
 * reads nodes/elements directly off the live model instead.
 *
 * Supports linear and quadratic simplex/hex/prism/pyramid/quad cells (see
 * `gmshElementTypes.ts`). In `"elements"` mode, some Kratos `Element`/
 * `Condition` names for the newer kinds are not yet confirmed — a pre-flight
 * throws with an actionable message (use `"geometries"` mode, whose names are
 * certain) if the generated mesh contains such a kind.
 */
export async function exportMdpa(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[],
  mode: MdpaMode
): Promise<string> {
  const gmsh = await getGmsh(extensionPath);
  let tmpPath: string | null = null;
  let liveGmsh = gmsh;
  try {
    const loaded = await populateMeshedModel(extensionPath, gmsh, input, options, parts);
    liveGmsh = loaded.gmsh ?? gmsh;
    tmpPath = loaded.tmpPath;

    const mesh = extractMdpaMesh(liveGmsh, loaded.groupMaps, options.dimension);
    if (loaded.octreeMpc) {
      mesh.constraints = loaded.octreeMpc.result.constraints;
      mesh.constraintVariables = loaded.octreeMpc.variables;
    }

    assertMdpaModeSupported(mesh, mode);

    return writeMdpa(mesh, mode, (msg) => console.warn(`[CAD-Preview MDPA] ${msg}`));
  } finally {
    if (tmpPath) {
      try { liveGmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
  }
}

/** Elements mode needs a confirmed Kratos name for every kind; geometries mode's names are certain. */
function assertMdpaModeSupported(mesh: MdpaMesh, mode: MdpaMode): void {
  if (mode !== "elements") return;
  for (const cell of mesh.volumeCells) {
    if (mesh.dimension !== 2 && MDPA_KIND_INFO[cell.kind].elementName === null) {
      throw new Error(
        `Kratos MDPA "Elements" mode has no confirmed Element name for a ${cell.kind} cell. ` +
          'Export in "Geometries" mode instead (its geometry names are certain).'
      );
    }
  }
  for (const cell of mesh.surfaceCells) {
    if (MDPA_KIND_INFO[cell.kind].conditionName === null) {
      throw new Error(
        `Kratos MDPA "Elements" mode has no confirmed Condition name for a ${cell.kind} cell. ` +
          'Export in "Geometries" mode instead (its geometry names are certain).'
      );
    }
  }
}

/**
 * Like {@link exportMdpa}, but splits the domain cells over `options.mdpaRanks`
 * MPI ranks and returns one MDPA text per rank plus the partition facts. Node
 * and cell ids are global (see `mdpaPartition.ts`); the caller writes
 * `<stem>_<rank>.mdpa` beside a `<stem>.partition.json` manifest.
 *
 * Only the domain cells reach the partitioner. A request that can never be
 * honoured (hanging-node constraints, more ranks than cells) throws by name.
 */
export async function exportMdpaPartitioned(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[],
  mode: MdpaMode,
  stem: string
): Promise<PartitionedMdpa> {
  const ranks = options.mdpaRanks ?? 1;
  if (ranks < 2) throw new Error("exportMdpaPartitioned needs mdpaRanks of at least 2 — use exportMdpa for a single file.");
  // Refuse before paying for the mesh when the options already decide it.
  if (options.engine === "octree" && options.octreeTransition === "hanging") throw new Error(HANGING_PARTITION_REFUSAL);
  const gmsh = await getGmsh(extensionPath);
  let tmpPath: string | null = null;
  let liveGmsh = gmsh;
  try {
    const loaded = await populateMeshedModel(extensionPath, gmsh, input, options, parts);
    liveGmsh = loaded.gmsh ?? gmsh;
    tmpPath = loaded.tmpPath;
    const mesh = extractMdpaMesh(liveGmsh, loaded.groupMaps, options.dimension);
    if (loaded.octreeMpc) {
      mesh.constraints = loaded.octreeMpc.result.constraints;
      mesh.constraintVariables = loaded.octreeMpc.variables;
    }
    const refusal = partitionRefusal(mesh, ranks);
    if (refusal) throw new Error(refusal);
    assertMdpaModeSupported(mesh, mode);

    const method = options.mdpaPartitionMethod ?? "auto";
    const partInput = buildPartitionInput(mesh);
    const { labels, methodUsed } = await partitionVolumeCells(partInput, ranks, method);
    const plan = planPartition(mesh, cellRankFromLabels(partInput, labels, mesh.volumeCells.length, ranks), ranks);
    const report = partitionReport(mesh, plan, { method, methodUsed, seed: MDPA_PARTITION_SEED, stem });
    const texts = writePartitionedMdpa(mesh, mode, plan, (msg) => console.warn(`[CAD-Preview MDPA] ${msg}`));
    return { files: texts.map((text, rank) => ({ rank, text })), report };
  } finally {
    if (tmpPath) {
      try { liveGmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
  }
}

/** One partitioned export: a text per rank and the facts about the split. */
export interface PartitionedMdpa {
  files: Array<{ rank: number; text: string }>;
  report: PartitionReport;
}

/** One Gmsh physical group as it exists in the generated model. */
export interface PhysicalGroupFact {
  dim: number;
  physicalTag: number;
  name: string;
  entityTags: number[];
  /** Elements of this group's own dimension (0 for a point group without a mesh node element). */
  elementCount: number;
}

/** Facts a simulation handoff manifest records (roadmap "Simulation handoff
 * manifest and boundary coverage") — read straight off the generated model,
 * never judged: an unassigned surface or an overlap is a fact to report. */
export interface HandoffFacts {
  engineUsed: MeshEngine;
  nodeCount: number;
  elementCount: number;
  groups: PhysicalGroupFact[];
  /** Surface (dim-2) entity tags in no surface physical group. */
  unassignedSurfaceTags: number[];
  /** Entities that sit in more than one physical group of their dimension. */
  overlaps: Array<{ dim: number; entityTag: number; groups: string[] }>;
  /** Kratos SubModelPart sizes exactly as `writeMdpa` would write them — set
   * only when the mesh is representable in MDPA (hex-dominant is not). */
  subModelParts?: Array<{ name: string; nodeCount: number; volumeCellCount: number; surfaceCellCount: number }>;
  warnings: string[];
  /** True when `options.conformal` fragmented 2+ volumes this run — recorded
   * in the handoff manifest alongside `meshOptions.conformal`. */
  conformalApplied: boolean;
  /** Achieved boundary-layer rows per wall Part for a 2-D B-rep generate —
   * the same read-back `generateMesh` reports, recorded in the handoff
   * manifest so an exported layer carries its achieved count with it. */
  boundaryLayers?: BoundaryLayerAchieved[];
  /** Octree facts — only set when `engineUsed === "octree"`. */
  octree?: OctreeStats;
  /** Octree-mesh facts — only set when `engineUsed === "octreemesh"`. */
  octreeMesh?: OctreeMeshStats;
  /** Mesh-CAD surface facts — only set when `engineUsed === "meshcad"`. */
  meshcad?: MeshCadStats;
  /** meshio++ volume-chain facts — only set when `engineUsed === "meshiopp"`. */
  meshiopp?: MeshioppStats;
  /** The size field this run steered by (sample count + sha256 of the sample
   * list) — recorded so the manifest shows which solution a mesh was adapted
   * to (roadmap "Size field from a previous solution"). */
  sizeField?: { samples: number; hash: string };
  /** PLC local-refinement retry (roadmap 4.21): crossing clusters refined
   * after a segment/facet-intersection failure. */
  retry?: { centres: number };
}

/**
 * Meshes exactly like `generateMesh` (same options, parts and engine) and
 * reports the physical-group layout and boundary coverage the export will
 * carry. Gmsh meshing is deterministic for identical input + options, so these
 * facts describe the file an export of the same request writes.
 */
export async function computeHandoffFacts(
  extensionPath: string,
  input: MeshGenerationInput,
  options: MeshOptions,
  parts: Part[] = []
): Promise<HandoffFacts> {
  const gmsh = await getGmsh(extensionPath);
  let tmpPath: string | null = null;
  let liveGmsh = gmsh;
  try {
    const loaded = await populateMeshedModel(extensionPath, gmsh, input, options, parts);
    liveGmsh = loaded.gmsh ?? gmsh;
    tmpPath = loaded.tmpPath;
    const warnings = [...loaded.warnings];
    const nodes = liveGmsh.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
    const measured = measureBoundaryLayersFromModel(liveGmsh, input, options, parts, loaded.groupMaps, nodes.coord);
    warnings.push(...measured.warnings);

    const groups: PhysicalGroupFact[] = [];
    const pg = (liveGmsh.model.getPhysicalGroups().dimTags as number[]) ?? [];
    for (let i = 0; i < pg.length; i += 2) {
      const dim = pg[i];
      const physicalTag = pg[i + 1];
      const name = (liveGmsh.model.getPhysicalName(dim, physicalTag) as { name: string }).name ?? "";
      const entityTags = [...((liveGmsh.model.getEntitiesForPhysicalGroup(dim, physicalTag) as { tags: number[] }).tags ?? [])];
      let elementCount = 0;
      for (const tag of entityTags) {
        const els = liveGmsh.model.mesh.getElements(dim, tag) as { elementTags: number[][] };
        for (const t of els.elementTags) elementCount += t.length;
      }
      groups.push({ dim, physicalTag, name, entityTags, elementCount });
    }

    const surfaces = (liveGmsh.model.getEntities(2).dimTags as number[]) ?? [];
    const inSurfaceGroup = new Set(groups.filter((g) => g.dim === 2).flatMap((g) => g.entityTags));
    const unassignedSurfaceTags: number[] = [];
    for (let i = 0; i < surfaces.length; i += 2) if (!inSurfaceGroup.has(surfaces[i + 1])) unassignedSurfaceTags.push(surfaces[i + 1]);

    const owners = new Map<string, string[]>();
    for (const g of groups) {
      for (const tag of g.entityTags) {
        const key = `${g.dim}:${tag}`;
        owners.set(key, [...(owners.get(key) ?? []), g.name]);
      }
    }
    const overlaps = [...owners.entries()]
      .filter(([, names]) => names.length > 1)
      .map(([key, names]) => ({ dim: Number(key.split(":")[0]), entityTag: Number(key.split(":")[1]), groups: names }));

    let subModelParts: HandoffFacts["subModelParts"];
    try {
      const mesh = extractMdpaMesh(liveGmsh, loaded.groupMaps, options.dimension);
      subModelParts = mesh.groups.map((g) => {
        const nodeSet = new Set<number>(g.extraNodeTags);
        for (const i of g.volumeCellIndices) for (const t of mesh.volumeCells[i].nodeTags) nodeSet.add(t);
        for (const i of g.surfaceCellIndices) for (const t of mesh.surfaceCells[i].nodeTags) nodeSet.add(t);
        return { name: g.name, nodeCount: nodeSet.size, volumeCellCount: g.volumeCellIndices.length, surfaceCellCount: g.surfaceCellIndices.length };
      });
    } catch (err) {
      warnings.push(`SubModelPart sizes unavailable — ${(err as Error).message.split(".")[0]}.`);
    }

    return {
      engineUsed: loaded.engineUsed,
      nodeCount: nodes.nodeTags.length,
      elementCount: countElements(liveGmsh, options.dimension),
      groups,
      unassignedSurfaceTags,
      overlaps,
      subModelParts,
      warnings,
      conformalApplied: loaded.conformalApplied,
      boundaryLayers: measured.results.length > 0 ? measured.results : undefined,
      ...(loaded.octree ? { octree: loaded.octree } : {}),
      ...(loaded.octreeMesh ? { octreeMesh: loaded.octreeMesh } : {}),
      ...(loaded.meshcad ? { meshcad: loaded.meshcad } : {}),
      ...(loaded.meshiopp ? { meshiopp: loaded.meshiopp } : {}),
      ...(options.sizeField && options.sizeField.length > 0
        ? { sizeField: { samples: options.sizeField.length, hash: createHash("sha256").update(JSON.stringify(options.sizeField)).digest("hex") } }
        : {}),
      ...(loaded.retryCentres !== undefined ? { retry: { centres: loaded.retryCentres } } : {}),
    };
  } finally {
    if (tmpPath) {
      try { liveGmsh.FS.unlink(tmpPath); } catch { /* ignore */ }
    }
  }
}

/**
 * Pulls the live gmsh model's mesh, plus `groupMaps`' part groupings, into the
 * plain gmsh-free `MdpaMesh` shape `writeMdpa` consumes. Must run after
 * `mesh.generate()`. Loops per-entity-tag (like `extractBoundaryFaces`/
 * `appendTriangles2D` above) rather than one whole-model `getElements(dim)`
 * call, since each cell's owning volume/surface tag is needed to resolve which
 * part it belongs to. Every element type is resolved through the shared
 * `gmshElementTypes.ts` table — its `permutation` reorders each cell's nodes
 * into Kratos order (and truncates complete order-2 prisms/pyramids to Kratos's
 * shorter geometry). A genuinely unmapped element type throws an actionable
 * error (graceful defensive backstop).
 */
function extractMdpaMesh(gmsh: GmshApi, groupMaps: PartGroupMaps | null, dimension: 1 | 2 | 3 = 3): MdpaMesh {
  if (dimension === 1) throw new Error("Kratos MDPA export requires a 2D or 3D mesh.");
  const nodesRaw = gmsh.model.mesh.getNodes() as { nodeTags: number[]; coord: number[] };
  const nodes: MdpaNode[] = nodesRaw.nodeTags.map((tag, i) => ({
    tag,
    x: nodesRaw.coord[i * 3],
    y: nodesRaw.coord[i * 3 + 1],
    z: nodesRaw.coord[i * 3 + 2],
  }));

  const volumeCells: MdpaCell[] = [];
  const cellVolumeTag: number[] = [];
  collectCells(gmsh, dimension, volumeCells, cellVolumeTag);

  const surfaceCells: MdpaCell[] = [];
  const cellSurfaceTag: number[] = [];
  collectCells(gmsh, dimension === 2 ? 1 : 2, surfaceCells, cellSurfaceTag);

  // A Part that names edges of a solid keeps them as line cells: a load along
  // an edge needs its length, which its nodes alone do not give.
  const cellCurveTag: number[] = [];
  const firstLine = surfaceCells.length;
  if (dimension === 3 && groupMaps && groupMaps.curveTagToPart.size > 0) collectCells(gmsh, 1, surfaceCells, cellCurveTag, (tag) => groupMaps.curveTagToPart.has(tag));

  const groups: MdpaGroup[] = [];
  if (groupMaps) {
    for (const bucket of groupPartsAcrossDims(groupMaps)) {
      const volumeTagSet = new Set(dimension === 2 ? bucket.surfaceTags : bucket.volumeTags);
      const surfaceTagSet = new Set(dimension === 2 ? bucket.curveTags : bucket.surfaceTags);
      const volumeCellIndices: number[] = [];
      cellVolumeTag.forEach((vTag, idx) => {
        if (volumeTagSet.has(vTag)) volumeCellIndices.push(idx);
      });
      const surfaceCellIndices: number[] = [];
      cellSurfaceTag.forEach((sTag, idx) => {
        if (surfaceTagSet.has(sTag)) surfaceCellIndices.push(idx);
      });
      cellCurveTag.forEach((cTag, idx) => {
        if (bucket.curveTags.includes(cTag)) surfaceCellIndices.push(firstLine + idx);
      });

      const extraNodeTags: number[] = [];
      for (const pointTag of bucket.pointTags) {
        const pn = gmsh.model.mesh.getNodes(0, pointTag) as { nodeTags: number[] };
        extraNodeTags.push(...pn.nodeTags);
      }
      for (const curveTag of bucket.curveTags) {
        const cn = gmsh.model.mesh.getNodes(1, curveTag, true) as { nodeTags: number[] };
        extraNodeTags.push(...cn.nodeTags);
      }

      groups.push({ name: bucket.info.name, volumeCellIndices, surfaceCellIndices, extraNodeTags });
    }
  }

  return { dimension, nodes, volumeCells, surfaceCells, groups };
}

/** Walks every `dim`-D entity, resolving each element through the shared
 * `gmshElementTypes.ts` table into a Kratos-ordered {@link MdpaCell}, and
 * records each cell's owning entity tag in the parallel `ownerTags` array. */
function collectCells(gmsh: GmshApi, dim: 1 | 2 | 3, out: MdpaCell[], ownerTags: number[], only?: (tag: number) => boolean): void {
  const entities = (gmsh.model.getEntities(dim).dimTags as number[]) ?? [];
  for (let i = 0; i < entities.length; i += 2) {
    const tag = entities[i + 1];
    if (only && !only(tag)) continue;
    const els = gmsh.model.mesh.getElements(dim, tag) as { elementTypes: number[]; nodeTags: number[][] };
    for (let t = 0; t < els.elementTypes.length; t++) {
      const type = els.elementTypes[t];
      const info = GMSH_ELEMENT_TYPES.get(type);
      if (!info || info.dim !== dim) {
        // Type 140 ("trihedron") is the tet/hex transition connector a
        // hexDominant (RTree) mesh always contains alongside plain tets/hexes
        // — its node geometry can't be verified against this WASM build
        // (`getElementProperties(140)` throws), so it has no `MdpaCellKind`
        // at all and can never be represented in Kratos MDPA output. Give
        // this specific, expected case an actionable message instead of the
        // generic "unsupported type" one below.
        if (type === 140) {
          throw new Error(
            "Kratos MDPA export does not support hex-dominant meshes: gmsh element type 140 " +
              "(the tet/hex transition connector RTree recombination always produces) has no " +
              "Kratos geometry equivalent. Export a different format (e.g. .msh or .vtk), or " +
              "regenerate with a non-hex-dominant element shape."
          );
        }
        throw new Error(
          `Kratos MDPA export: unsupported ${dim}D gmsh element type (${type}) in entity ${tag}. ` +
            "Adjust the mesh options and try again."
        );
      }
      const tagsForType = els.nodeTags[t];
      for (let n = 0; n + info.numNodes <= tagsForType.length; n += info.numNodes) {
        out.push({ kind: info.mdpa.kind, nodeTags: info.mdpa.permutation.map((p) => tagsForType[n + p]) });
        ownerTags.push(tag);
      }
    }
  }
}

/** 4-map generalization of {@link groupTagsByPart} below — buckets a part's
 * volume/surface/curve/point tags together by `PartGroupInfo` object
 * identity (the same `info` object `applyPartsToGmshModel` reuses across all
 * four of `groupMaps`' maps for one part — see its doc comment), preserving
 * first-encountered order. */
function groupPartsAcrossDims(maps: PartGroupMaps): Array<{
  info: PartGroupInfo;
  volumeTags: number[];
  surfaceTags: number[];
  curveTags: number[];
  pointTags: number[];
}> {
  const order: PartGroupInfo[] = [];
  const byInfo = new Map<
    PartGroupInfo,
    { volumeTags: number[]; surfaceTags: number[]; curveTags: number[]; pointTags: number[] }
  >();
  const ensure = (info: PartGroupInfo) => {
    let bucket = byInfo.get(info);
    if (!bucket) {
      bucket = { volumeTags: [], surfaceTags: [], curveTags: [], pointTags: [] };
      byInfo.set(info, bucket);
      order.push(info);
    }
    return bucket;
  };
  for (const [tag, info] of maps.volumeTagToPart) ensure(info).volumeTags.push(tag);
  for (const [tag, info] of maps.surfaceTagToPart) ensure(info).surfaceTags.push(tag);
  for (const [tag, info] of maps.curveTagToPart) ensure(info).curveTags.push(tag);
  for (const [tag, info] of maps.pointTagToPart) ensure(info).pointTags.push(tag);
  return order.map((info) => ({ info, ...byInfo.get(info)! }));
}

/**
 * Compacts GMSH's (1-based, possibly non-contiguous) node tags into a dense
 * `positions` Float32Array plus a tag→array-index map, so downstream index
 * buffers can be plain 0-based indices into `positions` rather than raw tags.
 */
function buildPositions(nodes: { nodeTags: number[]; coord: number[] }): {
  positions: Float32Array;
  tagToIndex: Map<number, number>;
} {
  const { nodeTags, coord } = nodes;
  const positions = new Float32Array(nodeTags.length * 3);
  const tagToIndex = new Map<number, number>();
  for (let i = 0; i < nodeTags.length; i++) {
    tagToIndex.set(nodeTags[i], i);
    positions[i * 3] = coord[i * 3];
    positions[i * 3 + 1] = coord[i * 3 + 1];
    positions[i * 3 + 2] = coord[i * 3 + 2];
  }
  return { positions, tagToIndex };
}

/**
 * Builds the overlay's **wireframe** line-index buffer: the true element edges
 * (quad perimeters for hexes/quads, triangle edges for tets/tris), NOT the
 * triangulated fill's diagonals. Ungrouped (a single-colour wireframe), so it
 * uses one whole-model `getElements(dim)` call rather than the per-part loops
 * `buildIndices` needs. Empty for `dimension === 1`.
 */
function buildEdges(
  gmsh: GmshApi,
  dimension: MeshOptions["dimension"],
  tagToIndex: Map<number, number>,
  skipRing?: RingPredicate
): Uint32Array {
  if (dimension === 1) return new Uint32Array(0);
  const els = gmsh.model.mesh.getElements(dimension) as GmshElementsResult;
  const edges = dimension === 3 ? boundaryEdges(els, tagToIndex, skipRing) : surfaceEdges(els, tagToIndex);
  return new Uint32Array(edges);
}

/**
 * Builds the display triangulation's index buffer for the given mesh
 * `dimension`, plus `elementGroups`: a contiguous, gap-free partition of the
 * returned `indices` into per-part ranges (when `groupMaps` resolved any
 * part's entities) followed by one trailing ungrouped range (`name`/`color`
 * both `null`) for anything not claimed by a part. With `groupMaps === null`
 * (no parts, or an STL source) this degrades to the original single-range,
 * single-global-`getElements`-call behavior.
 *
 * - `1`: no triangle exists for a line mesh; return an empty buffer.
 * - `2`: the generated surface elements (triangles AND recombined quads, linear
 *   or quadratic) are already the surface — their corner triangulation is
 *   remapped to compacted indices directly, per surface entity when grouping
 *   (see `gmshElementTypes.ts`'s {@link surfaceTriangles}).
 * - `3`: derive the boundary surface from the volume mesh by enumerating each
 *   3D cell's boundary faces (tetrahedra, hexahedra, prisms, pyramids), keying
 *   each face by its *corner* node tags *sorted* (an order-independent identity,
 *   with mid-side nodes excluded so order-1/order-2 faces dedup identically),
 *   and keeping only faces that occur in exactly one cell — a face shared by two
 *   cells is interior and both copies drop. Quad faces triangulate into two
 *   triangles. When grouping, this runs per-volume (`getElements(3, tag)` scoped
 *   to one volume) — correct even for two touching part-volumes, since Gmsh tags
 *   each cell by its single owning volume, so a shared face is independently
 *   each volume's own boundary. See {@link boundaryTriangles}. A face that also
 *   matches a **surface**-scoped part's own 2D boundary mesh (by the same
 *   sorted-corner-tag key) routes to that part's group instead of its owning
 *   volume's — see `buildIndices3D`'s `surfaceFaceKeyToPart` for the
 *   correlation this needs, since a tet-boundary face on its own carries no
 *   link back to the B-rep surface it came from.
 *
 * Exported (only, same as `computeQualityAndWorstElements` below) so
 * `gmshService.test.ts` can unit-test the grouping logic against a fake,
 * minimal `GmshApi` object — every other function here needs the real WASM
 * module and is exercised only via `npm run mcp:smoke`.
 */
export function buildIndices(
  gmsh: GmshApi,
  dimension: MeshOptions["dimension"],
  tagToIndex: Map<number, number>,
  groupMaps: PartGroupMaps | null,
  skipRing?: RingPredicate
): { indices: Uint32Array; elementGroups: MeshElementGroup[] } {
  if (dimension === 1) {
    return { indices: new Uint32Array(0), elementGroups: [] };
  }
  if (dimension === 2) {
    return buildIndices2D(gmsh, tagToIndex, groupMaps);
  }
  return buildIndices3D(gmsh, tagToIndex, groupMaps, skipRing);
}

function buildIndices2D(
  gmsh: GmshApi,
  tagToIndex: Map<number, number>,
  groupMaps: PartGroupMaps | null
): { indices: Uint32Array; elementGroups: MeshElementGroup[] } {
  if (!groupMaps || groupMaps.surfaceTagToPart.size === 0) {
    const out: number[] = [];
    appendTriangles2D(gmsh, undefined, tagToIndex, out);
    return {
      indices: new Uint32Array(out),
      elementGroups: out.length > 0 ? [{ name: null, color: null, indexStart: 0, indexCount: out.length }] : [],
    };
  }

  const out: number[] = [];
  const elementGroups: MeshElementGroup[] = [];
  const claimedTags = new Set<number>();
  for (const { info, tags } of groupTagsByPart(groupMaps.surfaceTagToPart)) {
    const start = out.length;
    for (const tag of tags) {
      claimedTags.add(tag);
      appendTriangles2D(gmsh, tag, tagToIndex, out);
    }
    if (out.length > start) {
      elementGroups.push({ name: info.name, color: info.color, indexStart: start, indexCount: out.length - start });
    }
  }

  const allSurfaces = (gmsh.model.getEntities(2).dimTags as number[]) ?? [];
  const start = out.length;
  for (let i = 0; i < allSurfaces.length; i += 2) {
    const tag = allSurfaces[i + 1];
    if (claimedTags.has(tag)) continue;
    appendTriangles2D(gmsh, tag, tagToIndex, out);
  }
  if (out.length > start) {
    elementGroups.push({ name: null, color: null, indexStart: start, indexCount: out.length - start });
  }

  return { indices: new Uint32Array(out), elementGroups };
}

/** Appends one surface entity's (or, with `tag === undefined`, every surface
 * entity's) corner triangulation, remapped via `tagToIndex`, onto `out`. Handles
 * every 2D element kind (triangles AND recombined quadrilaterals, linear or
 * quadratic) via the shared `gmshElementTypes.ts` table — see
 * {@link surfaceTriangles}. */
function appendTriangles2D(gmsh: GmshApi, tag: number | undefined, tagToIndex: Map<number, number>, out: number[]): void {
  const els = gmsh.model.mesh.getElements(2, tag) as GmshElementsResult;
  out.push(...surfaceTriangles(els, tagToIndex));
}

function buildIndices3D(
  gmsh: GmshApi,
  tagToIndex: Map<number, number>,
  groupMaps: PartGroupMaps | null,
  skipRing?: RingPredicate
): { indices: Uint32Array; elementGroups: MeshElementGroup[] } {
  if (!groupMaps || (groupMaps.volumeTagToPart.size === 0 && groupMaps.surfaceTagToPart.size === 0)) {
    const boundaryTris = extractBoundaryFaces(gmsh, undefined, tagToIndex, skipRing);
    return {
      indices: new Uint32Array(boundaryTris),
      elementGroups:
        boundaryTris.length > 0 ? [{ name: null, color: null, indexStart: 0, indexCount: boundaryTris.length }] : [],
    };
  }

  // A tet-boundary face carries only its owning *volume*'s tag, with no link
  // back to the B-rep surface it came from — so a surface-scoped part (as
  // opposed to a volume-scoped one) would otherwise never get its own overlay
  // colour range for a 3D generate. Resolved here via the 2D surface mesh Gmsh
  // generates as part of building the volume mesh (still live in the model
  // after `mesh.generate(3)`, same node tags as the volume boundary it seeded):
  // each surface-scoped part's boundary faces are identified by their sorted
  // corner-tag key, the same key `boundaryFaceRings` already uses to dedup
  // interior tet/hex faces.
  const surfaceFaceKeyToPart = new Map<string, PartGroupInfo>();
  for (const [tag, info] of groupMaps.surfaceTagToPart) {
    const els = gmsh.model.mesh.getElements(2, tag) as GmshElementsResult;
    for (const ring of surfaceElementRings(els)) surfaceFaceKeyToPart.set(faceRingKey(ring), info);
  }

  // Group precedence, in a stable id-independent order: existing volume-scoped
  // parts first (unchanged from before this fix), then any surface-scoped part
  // not already reachable through one (the new case) — a face resolves to its
  // surface-scoped part even when its owning volume also belongs to a
  // (different) volume-scoped part, since the surface assignment is the more
  // specific one.
  const groupOrder: PartGroupInfo[] = groupTagsByPart(groupMaps.volumeTagToPart).map((g) => g.info);
  for (const { info } of groupTagsByPart(groupMaps.surfaceTagToPart)) {
    if (!groupOrder.includes(info)) groupOrder.push(info);
  }
  const buckets = new Map<PartGroupInfo, number[]>(groupOrder.map((info) => [info, []]));
  const ungrouped: number[] = [];

  const allVolumes = (gmsh.model.getEntities(3).dimTags as number[]) ?? [];
  for (let i = 0; i < allVolumes.length; i += 2) {
    const tag = allVolumes[i + 1];
    const volumePart = groupMaps.volumeTagToPart.get(tag) ?? null;
    const els = gmsh.model.mesh.getElements(3, tag) as GmshElementsResult;
    for (const ring of boundaryFaceRings(els)) {
      const target = surfaceFaceKeyToPart.get(faceRingKey(ring)) ?? volumePart;
      const dest = target ? buckets.get(target)! : ungrouped;
      for (const tri of triangulateRing(ring, tagToIndex)) dest.push(...tri);
    }
  }

  const out: number[] = [];
  const elementGroups: MeshElementGroup[] = [];
  for (const info of groupOrder) {
    const tris = buckets.get(info)!;
    if (tris.length === 0) continue;
    const start = out.length;
    out.push(...tris);
    elementGroups.push({ name: info.name, color: info.color, indexStart: start, indexCount: out.length - start });
  }
  if (ungrouped.length > 0) {
    const start = out.length;
    out.push(...ungrouped);
    elementGroups.push({ name: null, color: null, indexStart: start, indexCount: out.length - start });
  }

  return { indices: new Uint32Array(out), elementGroups };
}

/** The boundary triangles of one volume's (or, with `tag === undefined`, every
 * volume's) own 3D cells — handles tetrahedra AND recombined hexahedra (plus
 * prisms/pyramids and any quadratic variant) via the shared `gmshElementTypes.ts`
 * table's per-cell boundary-face decomposition and corner-key shared-face dedup.
 * See {@link boundaryTriangles}. */
function extractBoundaryFaces(gmsh: GmshApi, tag: number | undefined, tagToIndex: Map<number, number>, skipRing?: RingPredicate): number[] {
  const els = gmsh.model.mesh.getElements(3, tag) as GmshElementsResult;
  return boundaryTriangles(els, tagToIndex, skipRing);
}

/** Groups a tag->part map into per-part tag buckets, ordered by each part's
 * first-encountered tag (stable regardless of the source map's key order). */
function groupTagsByPart(map: Map<number, PartGroupInfo>): Array<{ info: PartGroupInfo; tags: number[] }> {
  const order: PartGroupInfo[] = [];
  const buckets = new Map<PartGroupInfo, number[]>();
  for (const [tag, info] of map) {
    let bucket = buckets.get(info);
    if (!bucket) {
      bucket = [];
      buckets.set(info, bucket);
      order.push(info);
    }
    bucket.push(tag);
  }
  return order.map((info) => ({ info, tags: buckets.get(info)! }));
}

/** Total element count across all element types for `getElements(dim)`. */
function countElements(gmsh: GmshApi, dimension: MeshOptions["dimension"]): number {
  const dim = dimension === 1 ? 1 : dimension;
  const els = gmsh.model.mesh.getElements(dim) as { elementTags: number[][] };
  let total = 0;
  for (const tags of els.elementTags) total += tags.length;
  return total;
}

/** The `minSICN` quality cutoff below which an element counts as "worst" for
 * `computeQualityAndWorstElements`'s highlight overlay — the boundary between
 * the two lowest histogram buckets (`summarizeQuality`'s `[0, 0.2)` range),
 * matching the "needs improvement" range Gmsh's own optimizer log output
 * flags in practice (see `npm run mcp:smoke`'s console output, which reports
 * separate `0.00 < quality < 0.10`/`0.10 < quality < 0.20` buckets). */
export const WORST_ELEMENT_QUALITY_THRESHOLD = 0.2;

/** Hard cap on how many worst-quality elements' geometry gets built into the
 * highlight overlay, prioritizing the lowest-quality elements first — bounds
 * the postMessage payload for a large, uniformly poor-quality mesh. Never a
 * silent truncation: `WorstElementsOverlay.belowThresholdCount` reports the
 * true total regardless of whether it exceeds `shownCount`. */
export const MAX_WORST_ELEMENTS = 2000;

/**
 * Per-element quality summary over the mesh's top-dimension elements, via
 * Gmsh's own `getElementQualities` — no host-side geometry math needed —
 * PLUS, for a 3D generate only, a highlight overlay of the worst-quality
 * elements' own boundary (`WorstElementsOverlay`). Computed together, not as
 * two separate `getElements`/`getElementQualities` passes, since both need
 * the same per-element type/nodeTags/quality correlation.
 *
 * **Verified against the live WASM** (brute-force probing, the usual
 * convention — see AGENTS.md): `gmsh.model.mesh.getElements(dim, -1)` (dim,
 * ALL entities) returns a plain OBJECT `{elementTypes, elementTags,
 * nodeTags}` — NOT the tuple/array shape some Gmsh JS API docs imply —
 * where `elementTags`/`nodeTags` are one array PER element type, so callers
 * must flatten across types (same pattern `countElements` above already
 * uses) to correlate against `getElementQualities`'s flat result.
 * `gmsh.model.mesh.getElementQualities(tags: number[], qualityType: string)`
 * accepts a plain JS number array (also confirmed accepting a typed array,
 * but a plain array is simplest) and returns `{elementsQuality: number[]}`,
 * one value per input tag IN THE SAME ORDER as the flattened `elementTags` —
 * confirmed with `"minSICN"` (Signed Inverse Condition Number, ~[-1, 1], 1 =
 * perfect, <= 0 = degenerate/inverted) on a synthetic box mesh; `"minSJ"`/
 * `"gamma"`/`"minSIGE"`/`"volume"` are also accepted quality-type strings, an
 * invalid string throws `"Unknown quality name '...'"`. One anomalous run
 * during verification returned an EMPTY `elementsQuality` array for a
 * full-size, otherwise-valid call (never reproduced across 5+ follow-up runs
 * with identical inputs) — defensively treated as "quality unavailable"
 * (`return {}`) rather than trusted blindly, matching this codebase's
 * graceful-skip convention for every other WASM-call edge case.
 *
 * Worst-element selection (`dimension === 3` only — a 2D mesh's elements ARE
 * the displayed surface already, so there's no "interior, invisible" problem
 * to solve there): every element scoring below `WORST_ELEMENT_QUALITY_THRESHOLD`,
 * sorted worst-first and capped at `MAX_WORST_ELEMENTS`. Each kept element's
 * own complete face set is triangulated via the SAME `boundaryTriangles()`
 * the main overlay's boundary uses — but fed ONLY the worst elements as
 * input, so a face shared between two adjacent bad elements dedups away (an
 * interior seam within the highlighted cluster, exactly like an interior
 * tet-tet face dedups away for the whole-mesh boundary) while a face
 * adjacent to a good (unselected) neighbor stays — the cluster's true outer
 * surface. This sidesteps the tet→boundary-face correlation problem the
 * roadmap flagged as the hard part: rather than trying to project bad
 * *interior* elements onto the mesh's outer boundary, the highlight is the
 * bad elements' own real geometry, rendered through the model via a
 * depth-test-disabled "ghost" material in the webview (`geometryBuilder.ts`'s
 * `buildWorstElementsHighlight`, mirroring `viewer.ts`'s existing Hidden
 * Lines ghost-line technique) — so it stays visible no matter how deeply
 * buried, with no clip plane or cutaway needed.
 */
/**
 * Reference-tetrahedron nodes of a tet10 (4 corners + 6 edge midpoints) for
 * `getJacobians` sampling (roadmap "Jacobian validity for high-order meshes"). The Jacobian mapping of a quadratic
 * element is itself quadratic, so corner-only sampling can miss an interior
 * inversion — the full 10-node set is the element's own interpolation nodes.
 */
const TET10_SAMPLE_POINTS: number[] = [
  0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1,
  0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5, 0.5, 0.5, 0, 0.5, 0, 0.5, 0, 0.5, 0.5,
];

export function computeQualityAndWorstElements(
  gmsh: GmshApi,
  dimension: MeshOptions["dimension"],
  tagToIndex: Map<number, number>,
  elementOrder: MeshOptions["elementOrder"] = 1
): { quality?: QualitySummary; worstElements?: WorstElementsOverlay } {
  const dim = dimension === 1 ? 1 : dimension;
  try {
    const els = gmsh.model.mesh.getElements(dim, -1) as GmshElementsResult & { elementTags: number[][] };
    const tags: number[] = ([] as number[]).concat(...els.elementTags);
    if (tags.length === 0) return {};
    const result = gmsh.model.mesh.getElementQualities(tags, "minSICN") as { elementsQuality: number[] };
    const values = result.elementsQuality;
    if (!Array.isArray(values) || values.length !== tags.length) return {};
    const quality = summarizeQuality(values);
    // Jacobian-based invalid count for order-2 volume meshes (roadmap "Jacobian validity for high-order meshes"):
    // a supplementary count, not a second quality metric — probed live to
    // coincide exactly with minSICN<=0 on bull.stp and 4pinplug.stp (9/9 and
    // 20/20, plus the 4/4 remaining after HighOrderElastic), so its value is
    // independent certification from an analytic determinant rather than
    // broader detection. tet10 blocks only (the simplex order-2 volume cell);
    // other quadratic types are out of scope, stated not silent. A count
    // needs no per-element pairing, so whole-model tag=-1 ordering is
    // irrelevant. Any failure (or length mismatch) omits the field rather
    // than failing the generate — the minSICN summary is unaffected.
    if ((dimension === 2 || dimension === 3) && elementOrder === 2) {
      let invalid = 0;
      let checkedAny = false;
      for (let t = 0; t < els.elementTypes.length; t++) {
        const elType = els.elementTypes[t];
        const info = GMSH_ELEMENT_TYPES.get(elType);
        if (!info || info.dim !== dim || info.order !== 2) continue;
        const tagsForType = els.elementTags[t];
        if (!tagsForType || tagsForType.length === 0) continue;
        try {
          let pts: number[] | null = null;
          let perPoint = 0;
          if (typeof gmsh.model.mesh.getElementProperties === "function") {
            const props = gmsh.model.mesh.getElementProperties(elType) as { numNodes: number; localNodeCoord: number[] };
            const lc = props?.localNodeCoord;
            if (Array.isArray(lc) && props.numNodes > 0) {
              const stride = Math.floor(lc.length / props.numNodes);
              if (stride >= 2) {
                pts = [];
                for (let n = 0; n < props.numNodes; n++) {
                  pts.push(lc[n * stride], lc[n * stride + 1], stride >= 3 ? lc[n * stride + 2] : 0);
                }
                perPoint = props.numNodes;
              }
            }
          } else if (elType === 11) {
            pts = TET10_SAMPLE_POINTS;
            perPoint = TET10_SAMPLE_POINTS.length / 3;
          }
          if (!pts || perPoint <= 0) continue;
          const jac = gmsh.model.mesh.getJacobians(elType, pts, -1) as { determinants: number[] };
          if (Array.isArray(jac.determinants) && jac.determinants.length === tagsForType.length * perPoint) {
            checkedAny = true;
            for (let e = 0; e < tagsForType.length; e++) {
              for (let p = 0; p < perPoint; p++) {
                if (jac.determinants[e * perPoint + p] <= 0) {
                  invalid++;
                  break;
                }
              }
            }
          }
        } catch {
          /* Jacobian unavailable for this element type — continue with remaining types */
        }
      }
      if (checkedAny) quality.invalidElements = invalid;
    }
    if (dimension !== 3) return { quality };

    const worst: Array<{ type: number; nodeTags: number[]; quality: number }> = [];
    let cursor = 0;
    for (let t = 0; t < els.elementTypes.length; t++) {
      const info = GMSH_ELEMENT_TYPES.get(els.elementTypes[t]);
      const count = els.elementTags[t].length;
      if (info) {
        const nodeTagsForType = els.nodeTags[t];
        for (let i = 0; i < count; i++) {
          const q = values[cursor + i];
          if (q < WORST_ELEMENT_QUALITY_THRESHOLD) {
            worst.push({
              type: els.elementTypes[t],
              nodeTags: nodeTagsForType.slice(i * info.numNodes, (i + 1) * info.numNodes),
              quality: q,
            });
          }
        }
      }
      cursor += count;
    }
    if (worst.length === 0) return { quality };

    worst.sort((a, b) => a.quality - b.quality);
    const belowThresholdCount = worst.length;
    const kept = worst.slice(0, MAX_WORST_ELEMENTS);

    // Re-bucket the kept elements back into `boundaryTriangles`'s per-type
    // input shape (one flat nodeTags run per type) so its existing
    // interior-face dedup applies across the whole kept subset, not just
    // within a single type.
    const byType = new Map<number, number[]>();
    for (const el of kept) byType.set(el.type, [...(byType.get(el.type) ?? []), ...el.nodeTags]);
    const bucketed: GmshElementsResult = { elementTypes: [...byType.keys()], nodeTags: [...byType.values()] };
    const indices = new Uint32Array(boundaryTriangles(bucketed, tagToIndex));

    return {
      quality,
      worstElements: {
        indices,
        threshold: WORST_ELEMENT_QUALITY_THRESHOLD,
        shownCount: kept.length,
        belowThresholdCount,
      },
    };
  } catch {
    return {};
  }
}
