/**
 * CAD-to-mesh deviation map — the PURE core (roadmap "CAD-to-mesh deviation
 * map"). Element quality says nothing about whether a well-shaped mesh
 * flattened a fillet, bridged a gap or dropped a small face; this measures
 * GEOMETRIC fidelity between a reference surface and a mesh boundary, in both
 * directions:
 *   - FORWARD, reference → mesh: a missing or flattened region shows up here;
 *   - REVERSE, mesh → reference: an extraneous surface shows up here.
 *
 * What it is, stated plainly: SAMPLED, not a certified maximum. Samples are
 * area-weighted and deterministic (cumulative-area stratification + an R2
 * low-discrepancy sequence inside each triangle), distances are exact
 * point-to-triangle distances (`triangleDistance.ts`), and the reference is
 * whatever triangulation the caller passes — the B-rep host uses the CAD's
 * own fine tessellation, an explicitly approximate stand-in for the exact
 * surface. Raw statistics are always reported; the "filtered" set only drops
 * Tukey outliers and says how many — a missing region is never hidden,
 * because per-face failures and coverage are computed from the RAW samples.
 *
 * Independent check (roadmap "meshio++ hausdorff_distance as a cross-check",
 * `scripts/probe/examples/deviation-vs-hausdorff.ts`, run against meshio++
 * 16.42.0): `hausdorffDistance` is a different implementation of the same class
 * of quantity (vertices + sub-triangle centroids rather than interior R2
 * samples). On cube-vs-itself, cube-vs-offset-cube (exactly 0.3), concentric
 * spheres (0.1) and offset spheres (0.25) the two agree to within the sampling
 * resolution, and neither exceeds the analytic value. The one measured
 * disagreement is by construction: a thin spike whose apex lies 10 units from
 * the reference is reported as 10 by meshio++ (the apex is a vertex) but 9.657
 * here (3.4 % low at 200 000 samples) — interior-point sampling can only
 * UNDER-report a worst point that sits at a vertex of a small feature. That is
 * the "sampled, not certified" caveat with a measured size, not a defect.
 * Adding the surface's own vertices to the sample set would close it.
 */
import { buildTriangleGrid3D, nearestOnGrid, type TriangleGrid, type Vec3 } from "./triangleDistance";
import { cadCoreFor, freeQuietly, isCadCoreFault, retireCadCore, wasmOrFallback, type CadCoreModule, type WasmHandle } from "./cadCoreWasm";

export interface DeviationSurface {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** Optional per-triangle region id (e.g. the CAD face-N each reference triangle came from). */
  triangleRegion?: ArrayLike<number>;
  regionNames?: readonly string[];
}

export interface DeviationStats {
  max: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  samples: number;
}

export interface DeviationReport {
  tolerance: number;
  forward: DeviationStats & { withinTolerance: number; coverage: number };
  reverse: DeviationStats & { withinTolerance: number };
  /** Forward stats with Tukey outliers (> Q3 + 3·IQR) excluded, and how many were. */
  filtered: DeviationStats & { excluded: number };
  /** Reference regions whose forward samples exceed the tolerance (worst first). */
  regionFailures: Array<{ region: string; maxDeviation: number; fractionOver: number; samples: number }>;
  /** Reverse samples beyond tolerance, as a fraction — extraneous mesh surface. */
  extraneousFraction: number;
}

export interface DeviationOptions {
  tolerance: number;
  /** Target sample count per direction (default 20 000, capped at 200 000). */
  samples?: number;
  /** Return per-corner distances for the mesh triangles (the overlay). */
  perCorner?: boolean;
}

export interface DeviationResult {
  report: DeviationReport;
  /** Per mesh-triangle corner (3 per triangle): distance to the reference. */
  cornerDistances?: Float32Array;
}

const G = 1.32471795724474602596; // plastic number (R2 sequence)
const A1 = 1 / G, A2 = 1 / (G * G);

function triArea(p: ArrayLike<number>, i: number, j: number, k: number): number {
  const ux = p[j * 3] - p[i * 3], uy = p[j * 3 + 1] - p[i * 3 + 1], uz = p[j * 3 + 2] - p[i * 3 + 2];
  const vx = p[k * 3] - p[i * 3], vy = p[k * 3 + 1] - p[i * 3 + 1], vz = p[k * 3 + 2] - p[i * 3 + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/** Deterministic, area-weighted sample points: returns [points, triangle index per point]. */
export function sampleSurface(s: DeviationSurface, count: number): { points: Vec3[]; triangles: number[] } {
  const n = Math.floor(s.indices.length / 3);
  const mod = cadCoreFor(n);
  if (mod?.sampleSurfaceF32 && mod.sampleSurfaceF64 && s.positions instanceof Float32Array && s.indices instanceof Uint32Array) {
    return wasmOrFallback(() => sampleSurfaceWasm(mod, s as DeviationSurface & { positions: Float32Array; indices: Uint32Array }, count), () => sampleSurfaceTs(s, count));
  }
  if (mod?.sampleSurfaceF32 && mod.sampleSurfaceF64 && s.positions instanceof Float64Array && s.indices instanceof Uint32Array) {
    return wasmOrFallback(() => sampleSurfaceWasm(mod, s as DeviationSurface & { positions: Float64Array; indices: Uint32Array }, count), () => sampleSurfaceTs(s, count));
  }
  return sampleSurfaceTs(s, count);
}

type SamplesHandle = WasmHandle & { points(): Float64Array; triangles(): Uint32Array };

/** `sampleSurface` through `cad-core` (roadmap 6.5); identical points and triangle ids. */
export function sampleSurfaceWasm(mod: CadCoreModule, s: DeviationSurface, count: number): { points: Vec3[]; triangles: number[] } {
  const hasF32 = s.positions instanceof Float32Array;
  const handle = hasF32
    ? mod.sampleSurfaceF32!(s.positions as Float32Array, s.indices as Uint32Array, count, A1, A2) as SamplesHandle | undefined
    : mod.sampleSurfaceF64!(s.positions as Float64Array, s.indices as Uint32Array, count, A1, A2) as SamplesHandle | undefined;
  if (!handle) return sampleSurfaceTs(s, count);
  try {
    const flat = handle.points();
    const tris = handle.triangles();
    const points: Vec3[] = new Array(Math.floor(flat.length / 3));
    for (let i = 0, j = 0; i < points.length; i++, j += 3) points[i] = [flat[j], flat[j + 1], flat[j + 2]];
    return { points, triangles: Array.from(tris) };
  } finally {
    freeQuietly(handle);
  }
}

/** The TypeScript sampler: the oracle and the fallback for `sampleSurfaceWasm`. */
export function sampleSurfaceTs(s: DeviationSurface, count: number): { points: Vec3[]; triangles: number[] } {
  const n = Math.floor(s.indices.length / 3);
  if (n === 0 || count <= 0) return { points: [], triangles: [] };
  const cum = new Float64Array(n);
  let total = 0;
  for (let t = 0; t < n; t++) {
    total += triArea(s.positions, s.indices[t * 3], s.indices[t * 3 + 1], s.indices[t * 3 + 2]);
    cum[t] = total;
  }
  if (!(total > 0)) return { points: [], triangles: [] };
  const points: Vec3[] = [];
  const triangles: number[] = [];
  let t = 0;
  for (let k = 0; k < count; k++) {
    const target = ((k + 0.5) / count) * total;
    while (t < n - 1 && cum[t] < target) t++;
    let r1 = (0.5 + A1 * (k + 1)) % 1;
    let r2 = (0.5 + A2 * (k + 1)) % 1;
    if (r1 + r2 > 1) {
      r1 = 1 - r1;
      r2 = 1 - r2;
    }
    const a = s.indices[t * 3] * 3, b = s.indices[t * 3 + 1] * 3, c = s.indices[t * 3 + 2] * 3;
    const w0 = 1 - r1 - r2;
    points.push([
      w0 * s.positions[a] + r1 * s.positions[b] + r2 * s.positions[c],
      w0 * s.positions[a + 1] + r1 * s.positions[b + 1] + r2 * s.positions[c + 1],
      w0 * s.positions[a + 2] + r1 * s.positions[b + 2] + r2 * s.positions[c + 2],
    ]);
    triangles.push(t);
  }
  return { points, triangles };
}

function statsOf(values: number[]): DeviationStats {
  if (values.length === 0) return { max: 0, mean: 0, p50: 0, p95: 0, p99: 0, samples: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  return {
    max: sorted[sorted.length - 1],
    mean: sorted.reduce((s, v) => s + v, 0) / sorted.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    samples: sorted.length,
  };
}

/** Nearest-distance queries against one surface: the TS grid, or the same grid held in `cad-core`. */
interface DistanceIndex {
  readonly triangleCount: number;
  /** Distance from each point (Infinity for an empty surface). */
  distances(points: Vec3[]): number[];
  /** Distance from each `[x,y,z]` vertex of `positions` (0 for an empty surface), indexed by vertex. */
  vertexDistances(positions: ArrayLike<number>, vertexCount: number): Float64Array;
  dispose(): void;
}

function tsIndex(s: DeviationSurface): DistanceIndex {
  const grid: TriangleGrid = buildTriangleGrid3D(s.positions, s.indices);
  return {
    triangleCount: grid.triangleCount,
    distances: (points) => points.map((p) => nearestOnGrid(grid, p)?.distance ?? Infinity),
    vertexDistances: (positions, n) => {
      const out = new Float64Array(n);
      for (let v = 0; v < n; v++) out[v] = nearestOnGrid(grid, [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]])?.distance ?? 0;
      return out;
    },
    dispose: () => {},
  };
}

/** The coordinates as doubles, without the per-element iterator `Float64Array.from` runs on a typed array. */
function asFloat64(values: ArrayLike<number>): Float64Array {
  return values instanceof Float64Array ? values : new Float64Array(values);
}

function wasmIndex(mod: CadCoreModule, s: DeviationSurface): DistanceIndex {
  const grid = new mod.WasmTriangleGrid!(asFloat64(s.positions), s.indices instanceof Uint32Array ? s.indices : Uint32Array.from(s.indices), 2_000_000);
  return {
    triangleCount: grid.triangleCount(),
    distances: (points) => {
      const flat = new Float64Array(points.length * 3);
      points.forEach((p, i) => flat.set(p, i * 3));
      return Array.from(grid.nearestDistances(flat));
    },
    vertexDistances: (positions, n) => {
      const flat = new Float64Array(n * 3);
      for (let i = 0; i < flat.length; i++) flat[i] = positions[i];
      const d = grid.nearestDistances(flat);
      return grid.triangleCount() === 0 ? new Float64Array(n) : d;
    },
    dispose: () => freeQuietly(grid as WasmHandle),
  };
}

/** The wasm grid indexes positions directly, so it takes only finite coordinates and in-range integer indices. */
function wasmEligible(s: DeviationSurface): boolean {
  const n = s.positions.length;
  for (let i = 0; i < n; i++) if (!Number.isFinite(s.positions[i])) return false;
  const vertices = Math.floor(n / 3);
  const m = Math.floor(s.indices.length / 3) * 3;
  for (let i = 0; i < m; i++) {
    const v = s.indices[i];
    if (!(Number.isInteger(v) && v >= 0 && v < vertices)) return false;
  }
  return true;
}

export function measureDeviation(reference: DeviationSurface, mesh: DeviationSurface, options: DeviationOptions): DeviationResult {
  const mod = cadCoreFor(Math.floor(reference.indices.length / 3) + Math.floor(mesh.indices.length / 3));
  if (mod?.WasmTriangleGrid && wasmEligible(reference) && wasmEligible(mesh)) {
    try {
      return measureDeviationWasm(mod, reference, mesh, options);
    } catch (err) {
      if (!isCadCoreFault(err)) throw err;
      retireCadCore(err);
    }
  }
  return measureDeviationTs(reference, mesh, options);
}

/** `measureDeviation` with both grids in `cad-core` (roadmap 6.5); identical report. */
export function measureDeviationWasm(mod: CadCoreModule, reference: DeviationSurface, mesh: DeviationSurface, options: DeviationOptions): DeviationResult {
  return measureWith((s) => wasmIndex(mod, s), reference, mesh, options);
}

/** The TypeScript grids: the oracle and the fallback for `measureDeviationWasm`. */
export function measureDeviationTs(reference: DeviationSurface, mesh: DeviationSurface, options: DeviationOptions): DeviationResult {
  return measureWith(tsIndex, reference, mesh, options);
}

function measureWith(
  index: (s: DeviationSurface) => DistanceIndex,
  reference: DeviationSurface,
  mesh: DeviationSurface,
  options: DeviationOptions
): DeviationResult {
  const tolerance = options.tolerance;
  if (!(Number.isFinite(tolerance) && tolerance > 0)) throw new Error(`tolerance must be a positive number (got ${tolerance})`);
  const count = Math.min(200_000, Math.max(100, Math.floor(options.samples ?? 20_000)));
  const refIndex = index(reference);
  let meshIndex: DistanceIndex | undefined;
  try {
    meshIndex = index(mesh);
    return measureIndexed(refIndex, meshIndex, reference, mesh, options, tolerance, count);
  } finally {
    meshIndex?.dispose();
    refIndex.dispose();
  }
}

function measureIndexed(
  refIndex: DistanceIndex,
  meshIndex: DistanceIndex,
  reference: DeviationSurface,
  mesh: DeviationSurface,
  options: DeviationOptions,
  tolerance: number,
  count: number
): DeviationResult {
  if (refIndex.triangleCount === 0 || meshIndex.triangleCount === 0) {
    throw new Error("Both the reference and the mesh need at least one triangle to compare.");
  }

  const fwd = sampleSurface(reference, count);
  const fwdD = meshIndex.distances(fwd.points);
  const rev = sampleSurface(mesh, count);
  const revD = refIndex.distances(rev.points);

  // Per-region failures from the RAW forward samples.
  const regionFailures: DeviationReport["regionFailures"] = [];
  if (reference.triangleRegion) {
    const agg = new Map<number, { max: number; over: number; n: number }>();
    for (let i = 0; i < fwd.points.length; i++) {
      const region = reference.triangleRegion[fwd.triangles[i]];
      const a = agg.get(region) ?? { max: 0, over: 0, n: 0 };
      a.max = Math.max(a.max, fwdD[i]);
      if (fwdD[i] > tolerance) a.over++;
      a.n++;
      agg.set(region, a);
    }
    for (const [region, a] of agg)
      if (a.max > tolerance)
        regionFailures.push({ region: reference.regionNames?.[region] ?? String(region), maxDeviation: a.max, fractionOver: a.over / a.n, samples: a.n });
    regionFailures.sort((x, y) => y.maxDeviation - x.maxDeviation);
  }

  const sortedF = [...fwdD].sort((a, b) => a - b);
  const q1 = sortedF[Math.floor(sortedF.length * 0.25)] ?? 0;
  const q3 = sortedF[Math.floor(sortedF.length * 0.75)] ?? 0;
  const fence = q3 + 3 * (q3 - q1);
  const kept = fwdD.filter((d) => d <= fence);
  const within = (arr: number[]) => arr.filter((d) => d <= tolerance).length;

  let cornerDistances: Float32Array | undefined;
  if (options.perCorner) {
    const n = Math.floor(mesh.indices.length / 3);
    cornerDistances = new Float32Array(n * 3);
    // One query per referenced vertex (each corner reads its vertex's distance).
    let vertexCount = 0;
    for (let c = 0; c < n * 3; c++) vertexCount = Math.max(vertexCount, mesh.indices[c] + 1);
    const perVertex = refIndex.vertexDistances(mesh.positions, vertexCount);
    for (let c = 0; c < n * 3; c++) cornerDistances[c] = perVertex[mesh.indices[c]];
  }

  return {
    report: {
      tolerance,
      forward: { ...statsOf(fwdD), withinTolerance: within(fwdD), coverage: fwdD.length ? within(fwdD) / fwdD.length : 0 },
      reverse: { ...statsOf(revD), withinTolerance: within(revD) },
      filtered: { ...statsOf(kept), excluded: fwdD.length - kept.length },
      regionFailures,
      extraneousFraction: revD.length ? (revD.length - within(revD)) / revD.length : 0,
    },
    cornerDistances,
  };
}

/** ASCII PLY of the mesh triangles with a per-vertex `distance` property —
 * readable by ParaView/MeshLab (an unknown property is ignored by plain
 * readers, including this repo's own `plyParser.ts`). Vertices are written
 * per corner so each carries its own value. */
export function deviationPly(mesh: DeviationSurface, cornerDistances: Float32Array): string {
  const n = Math.floor(mesh.indices.length / 3);
  const lines: string[] = [
    "ply",
    "format ascii 1.0",
    "comment CAD-Preview mesh deviation (distance to the reference surface, model units)",
    `element vertex ${n * 3}`,
    "property float x",
    "property float y",
    "property float z",
    "property float distance",
    `element face ${n}`,
    "property list uchar int vertex_indices",
    "end_header",
  ];
  for (let c = 0; c < n * 3; c++) {
    const v = mesh.indices[c] * 3;
    lines.push(`${mesh.positions[v]} ${mesh.positions[v + 1]} ${mesh.positions[v + 2]} ${cornerDistances[c]}`);
  }
  for (let t = 0; t < n; t++) lines.push(`3 ${t * 3} ${t * 3 + 1} ${t * 3 + 2}`);
  return lines.join("\n") + "\n";
}
