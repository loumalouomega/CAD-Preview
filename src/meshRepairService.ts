// Surface mesh diagnosis and repair on meshio++ 22's `diagnose` / `repairLadder`
// (roadmap: "Repair meshes" as a first-class feature). Runs inside the kernel
// worker, like every other meshio++ call; the panel and the MCP tools reach it
// only through the `Pipeline` interface.
//
// The source is parsed host-side (`parseToWeldedMesh`), staged as STL into
// meshio++'s MEMFS and read back as a meshio++ `Mesh`, so every host-parseable
// mesh format takes the same path. Nothing here writes to the user's disk: the
// repaired surface comes back as bytes and the caller owns the save.

import { getMeshio, wrapMeshioFault } from "./meshioService";
import { parseToWeldedMesh } from "./meshParse";
import { weldedMeshToStlBytes } from "./meshComponents";
import type { MeshParseFormat } from "./fileRouter";
import type { GltfExternalBuffers } from "./gltfParser";
import type { MeshRepairOptions } from "./meshRepairOptions";

export type { MeshRepairOptions } from "./meshRepairOptions";

/** The defects a surface can have, by the name the panel shows. */
export type DefectKind =
  | "holes"
  | "nonManifoldEdges"
  | "nonManifoldVertices"
  | "inconsistentEdges"
  | "degenerateFaces"
  | "duplicateFaces"
  | "selfIntersections"
  | "insideOutComponents";

export interface MeshDefectRow {
  kind: DefectKind;
  count: number;
  /** Where some of them are: flat xyz triples (edge midpoints or face centroids), at most `MAX_MARKERS` of them. */
  markers: number[];
}

export interface MeshDiagnosis {
  verdict: "clean" | "repairable" | "defective";
  numTriangles: number;
  numComponents: number;
  watertight: boolean;
  defects: MeshDefectRow[];
  /** Triangle shape summary; null when it was not computed. */
  minAngleDeg: number | null;
  /** The checks meshio++ did not run, and why. */
  skipped: { what: string; reason: string }[];
  warnings: string[];
}


export interface MeshRepairStepSummary {
  round: number;
  step: string;
  /** One line of what the step did, from its own counters. */
  detail: string;
  defectsRemain: boolean;
}

export interface MeshRepairResult {
  stlBytes: Uint8Array;
  before: MeshDiagnosis;
  after: MeshDiagnosis;
  steps: MeshRepairStepSummary[];
  rounds: number;
  fullyRepaired: boolean;
  warnings: string[];
}

/** Marker points kept per defect kind: enough to see where, small enough to post. */
export const MAX_MARKERS = 200;

type Mesh = any;

function numOf(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function pointAt(points: ArrayLike<number>, dim: number, i: number): [number, number, number] {
  return [Number(points[i * dim]), Number(points[i * dim + 1]), dim > 2 ? Number(points[i * dim + 2]) : 0];
}

/** First triangle block's connectivity as plain numbers (meshio++ may hand back `BigInt64Array`). */
function triangles(mesh: Mesh): number[] {
  const out: number[] = [];
  for (const b of mesh.cells as Array<{ type: string; data: ArrayLike<number | bigint> }>) {
    if (b.type !== "triangle") continue;
    for (let i = 0; i < b.data.length; i++) out.push(Number(b.data[i]));
  }
  return out;
}

function markersFor(mesh: Mesh, ids: unknown, kind: "edge" | "cell"): number[] {
  if (!Array.isArray(ids)) return [];
  const dim = mesh.dim || 3;
  const pts = mesh.points as ArrayLike<number>;
  const tris = kind === "cell" ? triangles(mesh) : [];
  const out: number[] = [];
  for (const entry of ids.slice(0, MAX_MARKERS)) {
    if (kind === "edge" && Array.isArray(entry) && entry.length === 2) {
      const a = pointAt(pts, dim, Number(entry[0]));
      const b = pointAt(pts, dim, Number(entry[1]));
      out.push((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    } else if (kind === "cell" && typeof entry === "number" && tris.length >= entry * 3 + 3) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) {
        const p = pointAt(pts, dim, tris[entry * 3 + k]);
        x += p[0]; y += p[1]; z += p[2];
      }
      out.push(x / 3, y / 3, z / 3);
    } else if (kind === "cell" && Array.isArray(entry) && entry.length >= 1) {
      // A pair of intersecting cells: mark the first.
      out.push(...markersFor(mesh, [Number(entry[0])], "cell"));
    }
  }
  return out;
}

/** Turns meshio++'s `diagnose` JSON into the panel's defect rows. Exported for tests. */
export function summarizeDiagnosis(mesh: Mesh, report: any): MeshDiagnosis {
  const s = report?.surface ?? {};
  const ex = report?.examples ?? {};
  const row = (kind: DefectKind, count: unknown, markers: number[]): MeshDefectRow => ({ kind, count: numOf(count), markers });
  const all: MeshDefectRow[] = [
    row("holes", s.num_boundary_loops, markersFor(mesh, ex.boundary_edges, "edge")),
    row("nonManifoldEdges", s.num_non_manifold_edges, markersFor(mesh, ex.non_manifold_edges, "edge")),
    row("nonManifoldVertices", s.num_non_manifold_vertices, []),
    row("inconsistentEdges", s.num_inconsistent_edges, markersFor(mesh, ex.inconsistent_edges, "edge")),
    row(
      "degenerateFaces",
      numOf(s.num_degenerate_cells) + numOf(s.num_zero_area_cells) + numOf(s.num_needles) + numOf(s.num_caps),
      markersFor(mesh, [...(ex.degenerate_cells ?? []), ...(ex.zero_area_cells ?? []), ...(ex.needles ?? []), ...(ex.caps ?? [])], "cell")
    ),
    row("duplicateFaces", s.num_duplicate_cells, markersFor(mesh, ex.duplicate_cells, "cell")),
    row("selfIntersections", s.num_self_intersecting_pairs, markersFor(mesh, ex.self_intersecting_pairs, "cell")),
    row("insideOutComponents", s.num_inside_out_components, []),
  ];
  const minAngle = report?.quality?.metrics?.["quality:min_angle"]?.min;
  return {
    verdict: report?.verdict === "clean" || report?.verdict === "repairable" ? report.verdict : "defective",
    numTriangles: numOf(s.num_cells),
    numComponents: numOf(s.num_components),
    watertight: s.is_watertight === true,
    defects: all.filter((d) => d.count > 0),
    minAngleDeg: typeof minAngle === "number" && Number.isFinite(minAngle) ? minAngle : null,
    skipped: Array.isArray(report?.skipped) ? report.skipped.map((k: any) => ({ what: String(k.what), reason: String(k.reason) })) : [],
    warnings: Array.isArray(report?.warnings) ? report.warnings.map(String) : [],
  };
}

function stepDetail(report: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(report)) {
    if (typeof v !== "number" || v === 0) continue;
    if (/_before$|_after$|^rounds$|^iterations$|^num_(points|faces|components)$/.test(k)) continue;
    parts.push(`${k.replace(/^num_/, "").replace(/_/g, " ")} ${v}`);
  }
  return parts.length > 0 ? parts.join(", ") : "nothing to do";
}

function stage(m: any, stlBytes: Uint8Array, path: string): Mesh {
  m.FS.writeFile(path, stlBytes.slice());
  return m.readMesh(path, "stl");
}

function ladderOptions(options: MeshRepairOptions): Record<string, unknown> {
  const o: Record<string, unknown> = { checkIntersections: options.resolveSelfIntersections === true };
  if (options.closeLargeHoles) { o.maxHoleSize = 0; o.maxHoleEdges = 0; }
  if (options.resolveSelfIntersections) { o.resolveSelfIntersections = true; o.checkIntersections = true; }
  if (options.removeIslands) o.removeIslands = true;
  if (options.fillStyle) o.fillStyle = options.fillStyle;
  if (options.fallback && options.fallback !== "none") o.fallback = options.fallback;
  if (options.weldTolerance !== undefined) o.weldTolerance = options.weldTolerance;
  return o;
}

function unlinkQuiet(m: any, paths: string[]): void {
  for (const p of paths) {
    try { m.FS.unlink(p); } catch { /* never written */ }
  }
}

/** Read-only: how defective is this surface, and where. */
export async function diagnoseMeshSurface(
  _extensionPath: string,
  bytes: Uint8Array,
  format: MeshParseFormat,
  external?: GltfExternalBuffers,
  options?: { checkIntersections?: boolean }
): Promise<MeshDiagnosis> {
  const welded = parseToWeldedMesh(bytes, format, external);
  const stl = weldedMeshToStlBytes(welded);
  const m: any = await getMeshio();
  try {
    const mesh = stage(m, stl, "/diag.stl");
    const report = m.diagnose(mesh, { checkIntersections: options?.checkIntersections !== false });
    return summarizeDiagnosis(mesh, report);
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unlinkQuiet(m, ["/diag.stl"]);
  }
}

/** Repairs the surface with meshio++'s ladder and returns a NEW STL; nothing is written to disk. */
export async function repairMeshSurface(
  _extensionPath: string,
  bytes: Uint8Array,
  format: MeshParseFormat,
  external?: GltfExternalBuffers,
  options?: MeshRepairOptions
): Promise<MeshRepairResult> {
  const welded = parseToWeldedMesh(bytes, format, external);
  const stl = weldedMeshToStlBytes(welded);
  const m: any = await getMeshio();
  try {
    const mesh = stage(m, stl, "/rep.stl");
    const r = m.repairLadder(mesh, ladderOptions(options ?? {}));
    m.writeMesh("/rep-out.stl", r.mesh);
    const out: Uint8Array = m.FS.readFile("/rep-out.stl");
    const warnings: string[] = [];
    const steps: MeshRepairStepSummary[] = (r.report.steps as any[]).map((s) => {
      for (const w of s.report?.warnings ?? []) warnings.push(`${s.step}: ${String(w)}`);
      return { round: numOf(s.round), step: String(s.step), detail: stepDetail(s.report ?? {}), defectsRemain: s.report?.defects_remain === true };
    });
    return {
      stlBytes: out.slice(),
      before: summarizeDiagnosis(mesh, r.report.before),
      after: summarizeDiagnosis(r.mesh, r.report.after),
      steps,
      rounds: numOf(r.report.rounds),
      fullyRepaired: r.report.fully_repaired === true,
      warnings,
    };
  } catch (err) {
    throw wrapMeshioFault(err);
  } finally {
    unlinkQuiet(m, ["/rep.stl", "/rep-out.stl"]);
  }
}
