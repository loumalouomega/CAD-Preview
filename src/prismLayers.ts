// Prism (wedge) layers over a closed triangle surface — meshio++ 17.23
// `boundaryLayer` (3-D). NOT the Gmsh 2-D `Part.meshBoundaryLayer` field.
//
// Two callers share this module:
//  * the `grow_prism_layers` tool / Surface-tools panel row: a CAD file or a
//    closed surface mesh in, a NEW layered mesh file out (`growPrismLayersModel`);
//  * the `meshcad` FE-mesh engine's `MeshOptions.prismLayers` post-pass
//    (`meshcadService.ts` calls `buildPrismCall` / `summarizePrismLayers` and
//    serializes the wedges with `wedgesToMsh41`).
//
// Verified live (probe `scripts/probe/examples/meshio-prism-project.ts`,
// meshio++ 17.23.0): the result holds one `wedge` block plus TWO triangle
// blocks (the base skin and the outer cap); wedges are positively oriented in
// Gmsh's prism node order (no permutation); the total thickness is the
// geometric series `firstHeight·(growth^n − 1)/(growth − 1)`.

import { getMeshio, wrapMeshioFault } from "./meshioService";
import { buildMeshCadCall, readCadInfo, type RawMeshCadResult } from "./meshCadSurface";
import { clean } from "./untrustedText";
import type { MeshPrismLayers, PrismLayersStats } from "./meshOptions";

export type PrismCollapse = "points" | "layers";

/** MeshOptions-level request: the subset the FE-mesh route exposes. */
export type PrismLayersSpec = MeshPrismLayers;

/** Full tool-level options. */
export interface PrismLayersOptions extends Partial<PrismLayersSpec> {
  collisionFraction?: number;
  smoothIterations?: number;
  maxShrink?: number;
  normalSmoothIterations?: number;
  frontCheck?: boolean;
}

export const PRISM_MAX_LAYERS = 1000; // = PRISM_LAYERS_LIMIT in meshOptions.ts
export const PRISM_DEFAULT_LAYERS = 3;
export const PRISM_DEFAULT_GROWTH = 1.2;

export interface PrismLayersReport extends PrismLayersStats {
  numHexahedra: number;
  numNotVisible: number;
}

/** Planned total thickness of a layer stack (pure). */
export function plannedPrismThickness(firstHeight: number, numLayers: number, growth: number): number {
  if (growth === 1) return firstHeight * numLayers;
  return (firstHeight * (Math.pow(growth, numLayers) - 1)) / (growth - 1);
}

function finiteIn(name: string, v: unknown, lo: number, hi: number, loExclusive = false): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v > hi || (loExclusive ? v <= lo : v < lo)) {
    throw new Error(`${name} must be a number ${loExclusive ? ">" : "≥"} ${lo} and ≤ ${hi} (got ${String(v)})`);
  }
  return v;
}

function intIn(name: string, v: unknown, lo: number, hi: number): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${name} must be an integer from ${lo} to ${hi} (got ${String(v)})`);
  return v;
}

/**
 * Pure: validates the options and builds the `boundaryLayer` call, forwarding
 * only the keys that were given (a default call stays minimal and reproducible).
 * `firstHeight` is required; everything out of range throws a plain message.
 */
export function buildPrismCall(options: PrismLayersOptions): { call: Record<string, unknown>; firstHeight: number; numLayers: number; growth: number } {
  const firstHeight = finiteIn("firstHeight", options.firstHeight, 0, Number.MAX_VALUE, true);
  if (firstHeight === undefined) throw new Error("firstHeight is required (the first layer's thickness, a positive length in model units).");
  const numLayers = intIn("numLayers", options.numLayers, 1, PRISM_MAX_LAYERS);
  const growth = finiteIn("growth", options.growth, 1, 10);
  const collisionFraction = finiteIn("collisionFraction", options.collisionFraction, 0, 1, true);
  const smoothIterations = intIn("smoothIterations", options.smoothIterations, 0, 1000);
  const maxShrink = intIn("maxShrink", options.maxShrink, 0, 64);
  const normalSmoothIterations = intIn("normalSmoothIterations", options.normalSmoothIterations, 0, 1000);
  if (options.collapse !== undefined && options.collapse !== "points" && options.collapse !== "layers") {
    throw new Error(`collapse must be "points" or "layers" (got ${String(options.collapse)})`);
  }
  const call: Record<string, unknown> = { firstHeight };
  const set = (k: string, v: unknown): void => {
    if (v !== undefined) call[k] = v;
  };
  set("numLayers", numLayers);
  set("growth", growth);
  set("reverse", options.reverse);
  set("collisionFraction", collisionFraction);
  set("smoothIterations", smoothIterations);
  set("maxShrink", maxShrink);
  set("collapse", options.collapse);
  set("normalSmoothIterations", normalSmoothIterations);
  set("frontCheck", options.frontCheck);
  return { call, firstHeight, numLayers: numLayers ?? PRISM_DEFAULT_LAYERS, growth: growth ?? PRISM_DEFAULT_GROWTH };
}

/** Pure: the facts of a `boundaryLayer` result, with shortfall warnings. */
export function summarizePrismLayers(r: Record<string, unknown>, planned: { firstHeight: number; numLayers: number; growth: number }): PrismLayersReport {
  const n = (k: string): number => Number(r[k] ?? 0);
  const warnings: string[] = (Array.isArray(r.warnings) ? (r.warnings as unknown[]) : []).map((w) => clean(String(w)));
  const report: PrismLayersReport = {
    numCells: n("numCells"),
    numWedges: n("numWedges"),
    numHexahedra: n("numHexahedra"),
    numPyramids: n("numPyramids"),
    numTetrahedra: n("numTetrahedra"),
    numShrunk: n("numShrunk"),
    numCollapsed: n("numCollapsed"),
    numNotVisible: n("numNotVisible"),
    numFewerLayers: n("numFewerLayers"),
    numFrontCrossings: n("numFrontCrossings"),
    minScaledJacobian: n("minScaledJacobian"),
    minThickness: n("minThickness"),
    maxThickness: n("maxThickness"),
    plannedThickness: plannedPrismThickness(planned.firstHeight, planned.numLayers, planned.growth),
    capClosed: r.capClosed === true,
    warnings,
  };
  const short: string[] = [];
  if (report.numShrunk > 0) short.push(`${report.numShrunk} point(s) grew a thinner stack than planned`);
  if (report.numCollapsed > 0) short.push(`${report.numCollapsed} point(s) collapsed to the surface`);
  if (report.numFewerLayers > 0) short.push(`${report.numFewerLayers} point(s) grew fewer layers`);
  if (report.numFrontCrossings > 0) short.push(`${report.numFrontCrossings} last-layer face pair(s) cross or touch`);
  if (short.length > 0) {
    warnings.push(`Prism layers fell short of the plan (${report.plannedThickness.toPrecision(4)} total): ${short.join("; ")}. The reported thickness range is ${report.minThickness.toPrecision(4)}–${report.maxThickness.toPrecision(4)}.`);
  }
  if (report.numWedges > 0 && report.minScaledJacobian <= 0) {
    warnings.push(`The least scaled Jacobian of a layer cell is ${report.minScaledJacobian.toPrecision(3)} (not positive) — the mesh has inverted or degenerate cells.`);
  }
  if (!report.capClosed) warnings.push("The outer cap is not a closed surface.");
  return report;
}

export interface PrismBlock {
  type: string;
  data: ArrayLike<number | bigint>;
}

type Block = PrismBlock;

/** Exact-coordinate node key — the layer shell reuses the skin's points
 * verbatim and Gmsh round-trips MSH coordinates as the same float64 (probe
 * `prism-merge.ts`: `Math.PI/7`, `1e22` and `0.30000000000000004` all come
 * back bit-identical), so string equality is exact here. */
export function coordinateKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function nodeKey(points: ArrayLike<number>, i: number): string {
  return coordinateKey(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
}

/** Order-independent triangle key, from three node indices. */
function triKey(points: ArrayLike<number>, ids: readonly number[]): string {
  return ids.map((i) => nodeKey(points, i)).sort().join(" ");
}

/** Every triangle of `blocks`, keyed by sorted corner coordinates. */
export function surfaceTriangleKeys(points: ArrayLike<number>, blocks: readonly Block[]): Set<string> {
  const keys = new Set<string>();
  for (const b of blocks) {
    if (b.type !== "triangle") continue;
    for (let i = 0; i + 2 < b.data.length; i += 3) {
      keys.add(triKey(points, [Number(b.data[i]), Number(b.data[i + 1]), Number(b.data[i + 2])]));
    }
  }
  return keys;
}

/**
 * Pure: the inner cap of a `boundaryLayer` result — the triangle block whose
 * triangles are NOT the input skin's own. The shipped result holds exactly one
 * base block (the skin, reused node-for-node) and one cap block, so a block
 * whose every triangle matches the skin is the base and the one that does not
 * is the cap. `undefined` when zero or several blocks are distinct from the
 * skin — the callers refuse rather than guess.
 */
export function findPrismCapBlock(
  skinPoints: ArrayLike<number>,
  skinBlocks: readonly Block[],
  layerPoints: ArrayLike<number>,
  layerBlocks: readonly Block[]
): Block | undefined {
  const skinKeys = surfaceTriangleKeys(skinPoints, skinBlocks);
  if (skinKeys.size === 0) return undefined;
  const distinct = layerBlocks.filter((b) => {
    if (b.type !== "triangle") return false;
    const keys = surfaceTriangleKeys(layerPoints, [b]);
    if (keys.size === 0 || keys.size !== skinKeys.size) return true;
    for (const k of keys) if (!skinKeys.has(k)) return true;
    return false;
  });
  return distinct.length === 1 ? distinct[0] : undefined;
}

/** Pure: signed enclosed volume of a closed triangle surface (divergence
 * theorem). Sign follows the winding; callers take the magnitude. */
export function signedSurfaceVolume(points: ArrayLike<number>, blocks: readonly Block[]): number {
  let volume = 0;
  for (const b of blocks) {
    if (b.type !== "triangle") continue;
    for (let i = 0; i + 2 < b.data.length; i += 3) {
      const a = Number(b.data[i]) * 3;
      const c = Number(b.data[i + 1]) * 3;
      const d = Number(b.data[i + 2]) * 3;
      const ax = points[a], ay = points[a + 1], az = points[a + 2];
      const bx = points[c], by = points[c + 1], bz = points[c + 2];
      const cx = points[d], cy = points[d + 1], cz = points[d + 2];
      volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
  }
  return volume;
}

/** Pure: a sub-mesh holding only the nodes `block` references, remapped — the
 * MSH writer has no node compaction of its own. */
export function compactSubMesh(points: ArrayLike<number>, block: Block): { points: number[]; block: Block } {
  const remap = new Map<number, number>();
  const out: number[] = [];
  const data: number[] = [];
  for (let i = 0; i < block.data.length; i++) {
    const old = Number(block.data[i]);
    let at = remap.get(old);
    if (at === undefined) {
      at = out.length / 3;
      remap.set(old, at);
      out.push(points[old * 3], points[old * 3 + 1], points[old * 3 + 2]);
    }
    data.push(at);
  }
  return { points: out, block: { type: block.type, data } };
}

export interface GmshFillMesh {
  /** Gmsh's own node coordinates (x, y, z per node). */
  points: ArrayLike<number>;
  /** Gmsh node tags, one per coordinate triple. */
  nodeTags: ArrayLike<number | bigint>;
  /** Tetrahedra as Gmsh node tags, 4 per cell. */
  tetNodes: ArrayLike<number | bigint>;
}

/**
 * Pure: weld Gmsh's tetrahedra (node TAGS) into the layer mesh's point array by
 * exact coordinate, appending only nodes the layer mesh does not already have.
 * Returns the combined point array and tetrahedra as indices into it. Throws on
 * a tet that names an unknown node tag — dropping it would leave a hole.
 */
export function weldFillMesh(layerPoints: ArrayLike<number>, fill: GmshFillMesh): { points: number[]; tetra: number[]; appended: number } {
  if (fill.tetNodes.length % 4 !== 0) throw new Error(`fill mesh carries ${fill.tetNodes.length} node tags, not a multiple of 4 — refusing to guess at its tetrahedra.`);
  const points = Array.from(layerPoints as ArrayLike<number>);
  const index = new Map<string, number>();
  for (let i = 0; i < points.length / 3; i++) index.set(nodeKey(points, i), i);
  const tagToIndex = new Map<number, number>();
  let appended = 0;
  for (let i = 0; i < fill.nodeTags.length; i++) {
    const tag = Number(fill.nodeTags[i]);
    const key = `${fill.points[i * 3]},${fill.points[i * 3 + 1]},${fill.points[i * 3 + 2]}`;
    let at = index.get(key);
    if (at === undefined) {
      at = points.length / 3;
      points.push(fill.points[i * 3], fill.points[i * 3 + 1], fill.points[i * 3 + 2]);
      index.set(key, at);
      appended++;
    }
    tagToIndex.set(tag, at);
  }
  const tetra: number[] = [];
  for (let i = 0; i < fill.tetNodes.length; i++) {
    const at = tagToIndex.get(Number(fill.tetNodes[i]));
    if (at === undefined) throw new Error(`fill tetrahedron names node tag ${String(fill.tetNodes[i])}, which the fill mesh does not carry — refusing to drop a cell.`);
    tetra.push(at);
  }
  return { points, tetra, appended };
}

/**
 * Serializes the VOLUME cells of a `boundaryLayer` result — alone (the shell)
 * or with the tetrahedra that fill the cap — to ASCII MSH 4.1 on the one volume
 * entity (dim 3, tag 1). Pure, WASM-free. Same shape as `octreeToMsh41` (an MSH
 * with no `$Entities` only lets `gmsh.merge` create entity 1). Triangle blocks
 * are dropped on purpose: boundary faces are derived from the volume cells
 * downstream. Pyramids/tetrahedra (points that could not grow) are kept with
 * their own Gmsh types, and a block type this writer does not know throws
 * rather than vanishing. A dim-2 and a dim-3 block in ONE MSH do not merge
 * (probe `prism-merge.ts`: "Unknown entity 1 of dimension 2"), which is why the
 * full mesh stays volume-only.
 */
const PRISM_CELLS: Record<string, { gmshType: number; nodes: number }> = {
  wedge: { gmshType: 6, nodes: 6 },
  pyramid: { gmshType: 7, nodes: 5 },
  tetra: { gmshType: 4, nodes: 4 },
  hexahedron: { gmshType: 5, nodes: 8 },
};

export function wedgesToMsh41(points: ArrayLike<number>, blocks: readonly Block[]): string {
  const nodeCount = Math.floor(points.length / 3);
  const used = blocks.filter((b) => {
    if (b.type === "triangle") return false;
    if (!PRISM_CELLS[b.type]) throw new Error(`prism layers produced a "${b.type}" block, which has no Gmsh cell type — refusing to drop it silently.`);
    return b.data.length > 0;
  });
  const lines: string[] = ["$MeshFormat", "4.1 0 8", "$EndMeshFormat", "$Nodes"];
  if (nodeCount > 0) {
    lines.push(`1 ${nodeCount} 1 ${nodeCount}`, `3 1 0 ${nodeCount}`);
    for (let i = 1; i <= nodeCount; i++) lines.push(String(i));
    for (let i = 0; i < nodeCount; i++) lines.push(`${points[i * 3]} ${points[i * 3 + 1]} ${points[i * 3 + 2]}`);
  } else {
    lines.push("0 0 0 0");
  }
  lines.push("$EndNodes", "$Elements");
  const per = used.map((b) => Math.floor(b.data.length / PRISM_CELLS[b.type].nodes));
  const total = per.reduce((a, c) => a + c, 0);
  if (total > 0) {
    lines.push(`${used.length} ${total} 1 ${total}`);
    let next = 1;
    used.forEach((b, k) => {
      const { gmshType, nodes } = PRISM_CELLS[b.type];
      lines.push(`3 1 ${gmshType} ${per[k]}`);
      for (let c = 0; c < per[k]; c++) {
        const row: number[] = [next++];
        for (let j = 0; j < nodes; j++) row.push(Number(b.data[c * nodes + j]) + 1); // BigInt64Array-safe
        lines.push(row.join(" "));
      }
    });
  } else {
    lines.push("0 0 0 0");
  }
  lines.push("$EndElements", "");
  return lines.join("\n");
}

/** Pure: signed volume of tetrahedra given as four point indices per cell
 * (positive when Gmsh's orientation is positive). */
export function signedTetraVolume(points: ArrayLike<number>, tetra: ArrayLike<number>): number {
  let volume = 0;
  for (let i = 0; i + 3 < tetra.length; i += 4) {
    const a = Number(tetra[i]) * 3;
    const b = Number(tetra[i + 1]) * 3;
    const c = Number(tetra[i + 2]) * 3;
    const d = Number(tetra[i + 3]) * 3;
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const wx = points[d] - points[a], wy = points[d + 1] - points[a + 1], wz = points[d + 2] - points[a + 2];
    volume += (ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
  }
  return volume;
}

/**
 * Serializes ONE closed triangle block as its own surface MSH (dim 2, tag 1),
 * node-compacted — the cap Gmsh fills the volume behind. The coordinates
 * round-trip bit-exactly (see {@link coordinateKey}), so the fill's tetrahedra
 * weld back to the layer mesh by coordinate. Throws when the block is not a
 * triangle block or references a node the point array does not hold.
 */
export function capToMsh41(points: ArrayLike<number>, cap: Block): string {
  if (cap.type !== "triangle") throw new Error(`the prism cap is a "${cap.type}" block, not triangles — refusing to build a surface from it.`);
  const { points: compact, block } = compactSubMesh(points, cap);
  const nodeCount = Math.floor(compact.length / 3);
  const count = Math.floor(block.data.length / 3);
  if (nodeCount < 3 || count === 0) throw new Error("the prism cap is empty — nothing to fill.");
  const lines: string[] = ["$MeshFormat", "4.1 0 8", "$EndMeshFormat", "$Nodes"];
  lines.push(`1 ${nodeCount} 1 ${nodeCount}`, `2 1 0 ${nodeCount}`);
  for (let i = 1; i <= nodeCount; i++) lines.push(String(i));
  for (let i = 0; i < nodeCount; i++) lines.push(`${compact[i * 3]} ${compact[i * 3 + 1]} ${compact[i * 3 + 2]}`);
  lines.push("$EndNodes", "$Elements", `1 ${count} 1 ${count}`, `2 1 2 ${count}`);
  for (let c = 0; c < count; c++) {
    lines.push(`${c + 1} ${Number(block.data[c * 3]) + 1} ${Number(block.data[c * 3 + 1]) + 1} ${Number(block.data[c * 3 + 2]) + 1}`);
  }
  lines.push("$EndElements", "");
  return lines.join("\n");
}

/** Writable layered-mesh formats (they hold wedge cells): extension → meshio++ format. */
export const PRISM_LAYER_FORMATS: Readonly<Record<string, string>> = {
  ".vtk": "vtk",
  ".vtu": "vtu",
  ".msh": "gmsh",
};

export type PrismSurfaceSource =
  | { kind: "cad"; bytes: Uint8Array; meshioFormat: string; targetSize: number }
  | { kind: "mesh"; bytes: Uint8Array; meshioFormat: string };

export interface PrismLayersResult {
  outputBytes: Uint8Array;
  report: PrismLayersReport;
  /** Triangles of the source surface that was layered. */
  numSurfaceTriangles: number;
}

const IN_PATH = "/pl-in.dat";
const OUT_PATH = "/pl-out.dat";

/**
 * Grows prism layers over a CAD file's exact surface (meshCadSurface at
 * `targetSize`, in one worker call so no mesh crosses IPC) or over a closed
 * triangle mesh file, and returns the whole layered mesh (wedges + base + cap)
 * in `outputExtension`'s format. A source that is not a closed triangle skin
 * fails with meshio++'s own message.
 */
export async function growPrismLayersModel(source: PrismSurfaceSource, outputExtension: string, options: PrismLayersOptions): Promise<PrismLayersResult> {
  const writerFormat = PRISM_LAYER_FORMATS[outputExtension.toLowerCase()];
  if (!writerFormat) throw new Error(`Unsupported output extension "${outputExtension}" — layered meshes hold wedges, so use ${Object.keys(PRISM_LAYER_FORMATS).join(", ")}.`);
  const { call, firstHeight, numLayers, growth } = buildPrismCall(options);
  const m = await getMeshio();
  try {
    m.FS.writeFile(IN_PATH, source.bytes);
    let skin: unknown;
    if (source.kind === "cad") {
      const info = readCadInfo(m, IN_PATH, source.meshioFormat);
      const { call: surfaceCall } = buildMeshCadCall({ targetSize: source.targetSize, edges: false }, null);
      skin = (m.meshCadSurface(info as never, surfaceCall as never) as unknown as RawMeshCadResult).mesh;
    } else {
      skin = m.readMesh(IN_PATH, source.meshioFormat);
    }
    const tris = ((skin as { cells: Block[] }).cells.find((b) => b.type === "triangle")?.data.length ?? 0) / 3;
    if (!(tris > 0)) throw new Error("The surface has no triangle cells to grow layers from.");
    const r = (m as unknown as { boundaryLayer(mesh: unknown, o: unknown): Record<string, unknown> & { mesh: unknown } }).boundaryLayer(skin, call);
    m.writeMesh(OUT_PATH, r.mesh as never, writerFormat);
    return {
      outputBytes: new Uint8Array(m.FS.readFile(OUT_PATH)),
      report: summarizePrismLayers(r, { firstHeight, numLayers, growth }),
      numSurfaceTriangles: tris,
    };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    for (const p of [IN_PATH, OUT_PATH]) {
      try {
        m.FS.unlink(p);
      } catch {
        /* ignore */
      }
    }
  }
}
