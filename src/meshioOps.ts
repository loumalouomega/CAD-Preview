// Declarative meshio++ mesh-operation specs for the interactive Mesh Ops
// panel (roadmap Tier 1 "Mesh-operations panel for meshio sources").
//
// Pure, vscode/WASM/DOM-free — shared by the webview panel (which builds a
// spec from its form) and `provider.ts` (which validates before calling the
// kernel). The kernel itself (`meshioService.ts`'s `runMeshioOps`) stays the
// single executor; this module is only the vocabulary + validation gate, the
// same split `opCatalog.ts` provides for edit ops. Deliberately NOT imported
// from `meshioService.ts` as a value (that module pulls in the WASM graph);
// `meshioService.ts` keeps its own `MeshioOpSpec` interface and this file
// mirrors it structurally — kept in lockstep by the test below.

/** The operations `transform_mesh` (and the panel) support. */
export const MESHIO_OP_IDS = [
  "clean",
  "decimate",
  "smooth",
  "subdivide",
  "refine",
  "agglomerate",
  "convertCells",
  "tetToPoly",
  "polyToTet",
  "optimizeVolume",
  "adaptVolume",
  "adapt",
  "discretizeLevelset",
  // meshio++ 18.1
  "untangle",
  "prepareMetric",
  "morph",
  "convexHull",
  "delaunay2d",
  "convertCoordinates",
  "estimateNormals",
  "reconstructSurface",
  "geodesicDistance",
  "parameterize",
  "laplacianEigenmodes",
  // meshio++ 20 (scan / surface editing)
  "flipNormals",
  "removeIslands",
  "offsetSurface",
  "thicken",
  "hollow",
  "clip",
  "autoAlign",
  "silhouette",
  "thickness",
  "colorize",
  "exaggerate",
  // meshio++ 21 scan cleanup
  "filterPoints",
  "subsamplePoints",
  "denoiseSurface",
  // meshio++ surface repair
  "repair",
  // meshio++ 21 field/deformation/skeleton ops
  "smoothField",
  "extractSkeleton",
  "deformFfd",
  "deformRbf",
  // meshio++ 23 surface adaptation & 3D Delaunay
  "adaptSurface",
  "delaunay3d",
] as const;

export type MeshioOpId = (typeof MESHIO_OP_IDS)[number];

/** Plain-JSON operation spec — crosses the host↔webview protocol untouched. */
export interface MeshioOpSpec {
  op: MeshioOpId;
  ratio?: number;
  iterations?: number;
  levels?: number;
  method?: string;
  mode?: string;
  targetGroupSize?: number;
  /** `optimizeVolume`: `"worst"` (default) or `"energy"`. */
  objective?: string;
  maxRingSize?: number;
  /** `adapt`: constant target edge size; `hausd` Hausdorff bound (both source units). */
  hsiz?: number;
  hausd?: number;
  /** `adaptVolume` (meshio++ 20.1): graded size bounds (`hmin`/`hmax` are shared with `prepareMetric`), `hausd` and whether it is relative, and how the boundary is sized. */
  hausdRelative?: boolean;
  boundarySizing?: "input" | "geometry";
  /** `adaptVolume`: quality floor and iteration cap. `hmin`/`hmax` above are its size bounds. */
  qualityMetric?: "min_dihedral" | "mean_ratio" | "amips";
  qualityMin?: number;
  maxIterations?: number;
  targetMinDihedral?: number;
  /** `adaptVolume`: optional point-data size field and curvature/feature sizing. */
  sizeArray?: string;
  curvatureSizing?: boolean;
  featureAngle?: number;
  cornerAngle?: number;
  maxNormalDeviation?: number;
  /** `adaptVolume`: hold this boundary/these features; enable or disable each edit class. */
  preserveBoundary?: boolean;
  preserveFeatures?: boolean;
  collapse?: boolean;
  split?: boolean;
  swap?: boolean;
  smooth?: boolean;
  /** `discretizeLevelset`: the point-data array and its isovalue. */
  levelSet?: string;
  isovalue?: number;
  /** `prepareMetric` / `convertCoordinates`: the point-data arrays to read; `morph`: `array` is the displacement. */
  arrays?: string[];
  array?: string;
  /** `prepareMetric`: the output array name, target vertex count, size bounds and gradation (source units). */
  output?: string;
  targetVertices?: number;
  hmin?: number;
  hmax?: number;
  gradation?: number;
  /** `untangle`/`morph`: keep boundary points fixed (default true). `morph`: load steps, stiffening, tolerate inverted cells. */
  fixBoundary?: boolean;
  steps?: number;
  stiffening?: number;
  allowInverted?: boolean;
  /** `convexHull`: 2, 3, or 0 to decide from the points. */
  dimension?: number;
  /** `convertCoordinates`: system, axis/origin (3 numbers each), and the inverse direction. */
  system?: string;
  axis?: number[];
  origin?: number[];
  inverse?: boolean;
  /** `estimateNormals`: neighbourhood size and orientation rule. */
  neighbours?: number;
  orientation?: string;
  /** `reconstructSurface`: Hoppe `k`, lattice `cellSize` and `maxDistance` (0/omitted = automatic). */
  k?: number;
  cellSize?: number;
  maxDistance?: number;
  /** `geodesicDistance`: 0-based source point ids and/or a named point region. */
  sources?: number[];
  sourceRegion?: string;
  /** `parameterize`: chart padding, split depth, stretch limit. */
  padding?: number;
  maxDepth?: number;
  maxStretch?: number;
  /** `laplacianEigenmodes`: how many lowest modes. */
  numModes?: number;
  /** meshio++ 20. `offsetSurface`/`thicken`: signed distance / wall thickness (source units); `hollow`: `distance` is the wall. */
  distance?: number;
  /** `thicken`: which side of the wall the shell grows on. */
  side?: "inward" | "outward" | "both";
  /** `offsetSurface`/`thicken`/`hollow`: smoothing passes of the offset direction. */
  smoothIterations?: number;
  /** `clip`: the plane is `origin` + `normal`; `keepBelow` false keeps the other side, `cap` false leaves it open. */
  normal?: number[];
  keepBelow?: boolean;
  cap?: boolean;
  /** `flipNormals`/`removeIslands`/`silhouette`/`autoAlign`: restrict to this named cell region. */
  region?: string;
  /** `removeIslands`: `edge`|`point` connectivity, the thresholds (relative to the whole mesh unless `relative` is false) and `dryRun`. */
  connectivity?: "edge" | "point";
  minDiagonal?: number;
  minArea?: number;
  minCells?: number;
  relative?: boolean;
  dryRun?: boolean;
  /** `silhouette`: outline offset (> 0 grows it), arc rounding and `extrude` for the prism surface. */
  clearance?: number;
  roundAngle?: number;
  extrude?: boolean;
  /** `autoAlign`: how close (degrees) a facet normal must be to count as flat. */
  angleTolerance?: number;
  /** `thickness`: the probe, cone half-angle and two-sided casting. `maxDistance` and `direction` are shared. */
  probe?: "ray" | "sphere" | "cone";
  coneAngle?: number;
  twoSided?: boolean;
  direction?: "auto" | "inward" | "outward";
  /** `colorize`/`exaggerate`: the point/cell data to read (`field`), the colormap and a scale. */
  field?: string;
  cmap?: string;
  scale?: number;
  clamp?: number;
  /** meshio++ 21 point-cloud / surface cleanup. */
  /** `filterPoints`: statistical outlier step (`statisticalK` neighbours, `stdRatio` std above the mean). */
  statisticalK?: number;
  stdRatio?: number;
  /** `filterPoints`: radius outlier step (`radius`, `minNeighbors`). */
  radius?: number;
  minNeighbors?: number;
  /** `filterPoints`: voxel thinning cell size (`voxelMode` nearest|average). */
  voxelSize?: number;
  voxelMode?: "nearest" | "average";
  /** `filterPoints`: Poisson-disk thinning minimum distance; also shared as a spacing name. */
  minDistance?: number;
  /** `subsamplePoints`: count kept, sampling rule, seed, optional start index / bounds / max lattice cells, record original ids. */
  count?: number;
  seed?: number;
  start?: number;
  bounds?: number[];
  maxCells?: number;
  recordIds?: boolean;
  /** `denoiseSurface`: method name, normal/vertex iteration counts, sigmas, boundary/fold-over guards. */
  normalIterations?: number;
  vertexIterations?: number;
  sigmaSpatial?: number;
  sigmaNormal?: number;
  guardFoldover?: boolean;
  /** `repair` (meshio++ surface repair): orientation, outward, hole-fill and bowtie-split switches, hole edge limit, weld tolerance, provenance and fill style. */
  fixOrientation?: boolean;
  orientOutward?: boolean;
  fillHoles?: boolean;
  splitNonManifold?: boolean;
  maxHoleEdges?: number;
  weldTolerance?: number;
  recordProvenance?: boolean;
  fillStyle?: "fan" | "flat" | "curved";
  /** `smoothField`: scalar-field smoothing length, tolerance and iteration cap. */
  length?: number;
  tolerance?: number;
  /** `extractSkeleton`: contraction/attraction weights, volume/merge tolerances and recentering. */
  contractionWeight?: number;
  attractionWeight?: number;
  volumeTolerance?: number;
  mergeTolerance?: number;
  recenter?: boolean;
  /** `deformFfd`: control-grid dimensions and optional polynomial degrees. */
  gridDims?: number[];
  degrees?: number[];
  /** `deformFfd` / `deformRbf`: flat per-control-point xyz displacement list (see `controlPoints` for their positions). */
  displacements?: number[];
  /** `deformRbf`: flat control-point xyz positions, kernel name, polynomial term and regularization; `radius` is shared with `filterPoints`. */
  controlPoints?: number[];
  kernel?: string;
  polynomial?: boolean;
  regularization?: number;
  /** `adaptSurface` (meshio++ 23): gradation ratio and sizing mode (`"geometry"` or `"input"`). */
  hgrad?: number;
  sizing?: "geometry" | "input";
  /** `adaptSurface` / `delaunay2d` (meshio++ 23): minimum triangle angle in degrees. */
  minAngle?: number;
  /** `delaunay2d` / `delaunay3d` (meshio++ 23): circumradius cutoff (`alpha`), refinement size (`maxSize`), keep `line` edges (`constraints`), and point cap (`maxPoints`). */
  maxSize?: number;
  alpha?: number;
  constraints?: boolean;
  maxPoints?: number;
}

/** Short human-readable label per operation, for the panel `<select>`. */
export const MESHIO_OP_LABELS: Record<MeshioOpId, string> = {
  clean: "Clean (weld + drop degenerate/duplicate)",
  decimate: "Decimate (quadric edge-collapse)",
  smooth: "Smooth (Taubin/Laplacian)",
  subdivide: "Subdivide once",
  refine: "Refine (levels)",
  agglomerate: "Agglomerate (coarsen)",
  convertCells: "Convert cells (linearize/simplexify/elevate)",
  tetToPoly: "Tets → polyhedral dual (one cell per vertex)",
  polyToTet: "Polyhedra → tets",
  optimizeVolume: "Optimize tets (raise the worst dihedral angle)",
  adaptVolume: "Adapt tets (graded remesh with a boundary bound)",
  adapt: "MMG adapt (remesh to a target size)",
  discretizeLevelset: "MMG level set (insert an isovalue interface)",
  untangle: "Untangle (fix inverted tets/hexes)",
  prepareMetric: "Prepare metric (intersect, normalise, grade)",
  morph: "Morph (displace the boundary, relax the interior)",
  convexHull: "Convex hull of the points",
  delaunay2d: "Delaunay triangulation in the x-y plane",
  convertCoordinates: "Cylindrical / spherical components",
  estimateNormals: "Estimate point-cloud normals",
  reconstructSurface: "Reconstruct a surface from an oriented point cloud",
  geodesicDistance: "Geodesic distance from source points",
  parameterize: "UV parameterization (atlas)",
  laplacianEigenmodes: "Laplace-Beltrami eigenmodes",
  flipNormals: "Flip normals (reverse the winding)",
  removeIslands: "Remove islands (scan crumbs)",
  offsetSurface: "Offset the surface along its normals",
  thicken: "Thicken a surface into a closed shell",
  hollow: "Hollow a closed surface (inner wall)",
  clip: "Clip by a plane (and cap the cut)",
  autoAlign: "Auto-align on the largest flat face / axis",
  silhouette: "Silhouette outline along a direction",
  thickness: "Wall thickness (ray / sphere / cone)",
  colorize: "Colorize a field (red, green, blue data)",
  exaggerate: "Exaggerate a deviation field",
  filterPoints: "Filter points (statistical / radius / voxel / Poisson)",
  subsamplePoints: "Subsample points (farthest / grid / random)",
  denoiseSurface: "Denoise surface (bilateral / guided)",
  repair: "Repair surface (orient, split bowties, fill holes)",
  smoothField: "Smooth a point-data field",
  extractSkeleton: "Extract a curve skeleton",
  deformFfd: "Free-form deformation (FFD)",
  deformRbf: "Radial-basis deformation (RBF)",
  adaptSurface: "Adapt surface (graded remesh keeping features)",
  delaunay3d: "Delaunay tetrahedralization (3D points)",
};

/** Ops whose result is a derived mesh or a data array rather than an edit of the source's cells. */
export const MESHIO_DATA_OPS: readonly MeshioOpId[] = [
  "prepareMetric", "convertCoordinates", "estimateNormals", "geodesicDistance", "parameterize", "laplacianEigenmodes",
  "thickness", "colorize",
];

/**
 * Validates an untrusted op spec (panel draft or protocol payload). Returns
 * the clean spec, or `null` when the op id is unknown. Numeric params are
 * range-checked only where `runMeshioOps` would otherwise throw unconditionally
 * (the `(0,1]` rule for decimate's `ratio`); everything else degrades
 * gracefully kernel-side per that function's own per-step report, so this
 * stays a shape gate, not a second executor.
 */
export function validateMeshioOpSpec(raw: unknown): MeshioOpSpec | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.op !== "string") return null;
  if (!(MESHIO_OP_IDS as readonly string[]).includes(r.op)) return null;
  const op = r.op as MeshioOpId;
  const spec: MeshioOpSpec = { op };
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const ratio = num(r.ratio);
  if (ratio !== undefined) {
    if (!(ratio > 0 && ratio <= 1)) return null;
    spec.ratio = ratio;
  }
  const iterations = num(r.iterations);
  if (iterations !== undefined) spec.iterations = Math.max(1, Math.floor(iterations));
  const levels = num(r.levels);
  if (levels !== undefined) spec.levels = Math.max(1, Math.floor(levels));
  if (typeof r.method === "string") {
    if (op === "smooth" && (r.method === "taubin" || r.method === "laplacian")) spec.method = r.method;
    else if (op === "subsamplePoints" && (r.method === "farthest" || r.method === "grid" || r.method === "random")) spec.method = r.method;
    else if (op === "denoiseSurface" && (r.method === "bilateral" || r.method === "guided")) spec.method = r.method;
  }
  if (typeof r.mode === "string" && (r.mode === "linearize" || r.mode === "simplexify" || r.mode === "elevate")) {
    spec.mode = r.mode;
  }
  const targetGroupSize = num(r.targetGroupSize);
  if (targetGroupSize !== undefined) spec.targetGroupSize = Math.max(1, Math.floor(targetGroupSize));
  if (typeof r.objective === "string" && (r.objective === "worst" || r.objective === "energy")) spec.objective = r.objective;
  const maxRingSize = num(r.maxRingSize);
  if (maxRingSize !== undefined) spec.maxRingSize = Math.max(3, Math.floor(maxRingSize));
  const hsiz = num(r.hsiz);
  if (hsiz !== undefined) {
    if (!(hsiz > 0)) return null;
    spec.hsiz = hsiz;
  }
  const hausd = num(r.hausd);
  if (hausd !== undefined) {
    if (!(hausd > 0)) return null;
    spec.hausd = hausd;
  }
  if (typeof r.levelSet === "string" && r.levelSet.length > 0 && r.levelSet.length <= 256) spec.levelSet = r.levelSet;
  const isovalue = num(r.isovalue);
  if (isovalue !== undefined) spec.isovalue = isovalue;
  if (op === "discretizeLevelset" && spec.levelSet === undefined) return null;

  // meshio++ 18.1 parameters. Shape gate only: the kernel throws (and the step is reported) on
  // anything it cannot honour, so a bad value is dropped rather than failing the whole request.
  const name = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= 256 ? v : undefined);
  const names = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out = v.map(name).filter((x): x is string => x !== undefined);
    return out.length > 0 && out.length === v.length ? out : undefined;
  };
  const vec3 = (v: unknown): number[] | undefined =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as number[]) : undefined;
  const positive = (v: unknown): number | undefined => {
    const x = num(v);
    return x !== undefined && x > 0 ? x : undefined;
  };
  const nonNegative = (v: unknown): number | undefined => {
    const x = num(v);
    return x !== undefined && x >= 0 ? x : undefined;
  };
  const arrays = names(r.arrays);
  if (arrays) spec.arrays = arrays;
  const array = name(r.array);
  if (array) spec.array = array;
  const output = name(r.output);
  if (output) spec.output = output;
  const targetVertices = positive(r.targetVertices);
  if (targetVertices !== undefined) spec.targetVertices = Math.floor(targetVertices);
  const hmin = positive(r.hmin);
  if (hmin !== undefined) spec.hmin = hmin;
  const hmax = positive(r.hmax);
  if (hmax !== undefined) spec.hmax = hmax;
  const gradation = num(r.gradation);
  if (gradation !== undefined && gradation >= 1) spec.gradation = gradation;
  if (typeof r.fixBoundary === "boolean") spec.fixBoundary = r.fixBoundary;
  const steps = positive(r.steps);
  if (steps !== undefined) spec.steps = Math.floor(steps);
  const stiffening = nonNegative(r.stiffening);
  if (stiffening !== undefined) spec.stiffening = stiffening;
  if (typeof r.allowInverted === "boolean") spec.allowInverted = r.allowInverted;
  if (r.dimension === 0 || r.dimension === 2 || r.dimension === 3) spec.dimension = r.dimension;
  if (r.system === "cylindrical" || r.system === "spherical") spec.system = r.system;
  const axis = vec3(r.axis);
  if (axis && axis.some((x) => x !== 0)) spec.axis = axis;
  const origin = vec3(r.origin);
  if (origin) spec.origin = origin;
  if (typeof r.inverse === "boolean") spec.inverse = r.inverse;
  const neighbours = num(r.neighbours);
  if (neighbours !== undefined && neighbours >= 2) spec.neighbours = Math.floor(neighbours);
  if (r.orientation === "consistent" || r.orientation === "viewpoint" || r.orientation === "none") spec.orientation = r.orientation;
  const k = positive(r.k);
  if (k !== undefined) spec.k = Math.floor(k);
  const cellSize = nonNegative(r.cellSize);
  if (cellSize !== undefined) spec.cellSize = cellSize;
  const maxDistance = nonNegative(r.maxDistance);
  if (maxDistance !== undefined) spec.maxDistance = maxDistance;
  if (Array.isArray(r.sources)) {
    const ids = r.sources.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0);
    if (ids.length > 0 && ids.length === r.sources.length) spec.sources = ids;
  }
  const sourceRegion = name(r.sourceRegion);
  if (sourceRegion) spec.sourceRegion = sourceRegion;
  const padding = nonNegative(r.padding);
  if (padding !== undefined) spec.padding = padding;
  const maxDepth = nonNegative(r.maxDepth);
  if (maxDepth !== undefined) spec.maxDepth = Math.floor(maxDepth);
  const maxStretch = positive(r.maxStretch);
  if (maxStretch !== undefined) spec.maxStretch = maxStretch;
  const numModes = positive(r.numModes);
  if (numModes !== undefined) spec.numModes = Math.floor(numModes);
  // meshio++ 20.1 adaptVolume. hmin/hmax/hausd arrive through the shared numeric fields above
  // (positive when present); everything else is a shape gate, the kernel reports what it cannot honour.
  if (typeof r.hausdRelative === "boolean") spec.hausdRelative = r.hausdRelative;
  if (r.boundarySizing === "input" || r.boundarySizing === "geometry") spec.boundarySizing = r.boundarySizing;
  if (r.qualityMetric === "min_dihedral" || r.qualityMetric === "mean_ratio" || r.qualityMetric === "amips") {
    spec.qualityMetric = r.qualityMetric;
  }
  const qualityMin = num(r.qualityMin);
  if (qualityMin !== undefined) spec.qualityMin = qualityMin;
  const maxIterations = positive(r.maxIterations);
  if (maxIterations !== undefined) spec.maxIterations = Math.floor(maxIterations);
  const targetMinDihedral = num(r.targetMinDihedral);
  if (targetMinDihedral !== undefined && targetMinDihedral >= 0 && targetMinDihedral < 90) spec.targetMinDihedral = targetMinDihedral;
  const sizeArray = name(r.sizeArray);
  if (sizeArray) spec.sizeArray = sizeArray;
  if (typeof r.curvatureSizing === "boolean") spec.curvatureSizing = r.curvatureSizing;
  const featureAngle = num(r.featureAngle);
  if (featureAngle !== undefined && featureAngle >= 0 && featureAngle <= 180) spec.featureAngle = featureAngle;
  const cornerAngle = num(r.cornerAngle);
  if (cornerAngle !== undefined && cornerAngle >= 0 && cornerAngle <= 180) spec.cornerAngle = cornerAngle;
  const maxNormalDeviation = num(r.maxNormalDeviation);
  if (maxNormalDeviation !== undefined && maxNormalDeviation >= 0 && maxNormalDeviation <= 90) spec.maxNormalDeviation = maxNormalDeviation;
  for (const key of ["preserveBoundary", "preserveFeatures", "collapse", "split", "swap", "smooth"] as const) {
    if (typeof r[key] === "boolean") spec[key] = r[key];
  }
  // meshio++ 20 parameters (same rule: a bad value is dropped, the kernel reports what it cannot honour).
  const distance = num(r.distance);
  if (distance !== undefined) spec.distance = distance;
  if (r.side === "inward" || r.side === "outward" || r.side === "both") spec.side = r.side;
  const smoothIterations = nonNegative(r.smoothIterations);
  if (smoothIterations !== undefined) spec.smoothIterations = Math.floor(smoothIterations);
  const normal = vec3(r.normal);
  if (normal && normal.some((x) => x !== 0)) spec.normal = normal;
  if (typeof r.keepBelow === "boolean") spec.keepBelow = r.keepBelow;
  if (typeof r.cap === "boolean") spec.cap = r.cap;
  const region = name(r.region);
  if (region) spec.region = region;
  if (r.connectivity === "edge" || r.connectivity === "point") spec.connectivity = r.connectivity;
  const minDiagonal = nonNegative(r.minDiagonal);
  if (minDiagonal !== undefined) spec.minDiagonal = minDiagonal;
  const minArea = nonNegative(r.minArea);
  if (minArea !== undefined) spec.minArea = minArea;
  const minCells = nonNegative(r.minCells);
  if (minCells !== undefined) spec.minCells = Math.floor(minCells);
  if (typeof r.relative === "boolean") spec.relative = r.relative;
  if (typeof r.dryRun === "boolean") spec.dryRun = r.dryRun;
  const clearance = num(r.clearance);
  if (clearance !== undefined) spec.clearance = clearance;
  const roundAngle = positive(r.roundAngle);
  if (roundAngle !== undefined) spec.roundAngle = roundAngle;
  if (typeof r.extrude === "boolean") spec.extrude = r.extrude;
  const angleTolerance = nonNegative(r.angleTolerance);
  if (angleTolerance !== undefined) spec.angleTolerance = angleTolerance;
  if (r.probe === "ray" || r.probe === "sphere" || r.probe === "cone") spec.probe = r.probe;
  const coneAngle = positive(r.coneAngle);
  if (coneAngle !== undefined) spec.coneAngle = coneAngle;
  if (typeof r.twoSided === "boolean") spec.twoSided = r.twoSided;
  if (r.direction === "auto" || r.direction === "inward" || r.direction === "outward") spec.direction = r.direction;
  const field = name(r.field);
  if (field) spec.field = field;
  const cmap = name(r.cmap);
  if (cmap) spec.cmap = cmap;
  const scale = num(r.scale);
  if (scale !== undefined) spec.scale = scale;
  const clamp = nonNegative(r.clamp);
  if (clamp !== undefined) spec.clamp = clamp;
  // meshio++ 21 point-cloud / surface cleanup (shape gate only; kernel reports what it cannot honour).
  const statisticalK = positive(r.statisticalK);
  if (statisticalK !== undefined) spec.statisticalK = Math.floor(statisticalK);
  const stdRatio = positive(r.stdRatio);
  if (stdRatio !== undefined) spec.stdRatio = stdRatio;
  const radius = positive(r.radius);
  if (radius !== undefined) spec.radius = radius;
  const minNeighbors = nonNegative(r.minNeighbors);
  if (minNeighbors !== undefined) spec.minNeighbors = Math.floor(minNeighbors);
  const voxelSize = positive(r.voxelSize);
  if (voxelSize !== undefined) spec.voxelSize = voxelSize;
  if (r.voxelMode === "nearest" || r.voxelMode === "average") spec.voxelMode = r.voxelMode;
  const minDistance = positive(r.minDistance);
  if (minDistance !== undefined) spec.minDistance = minDistance;
  const count = positive(r.count);
  if (count !== undefined) spec.count = Math.floor(count);
  const seed = num(r.seed);
  if (seed !== undefined) spec.seed = Math.floor(seed);
  const start = nonNegative(r.start);
  if (start !== undefined) spec.start = Math.floor(start);
  const bounds = r.bounds;
  if (Array.isArray(bounds) && bounds.length === 6 && bounds.every((x) => typeof x === "number" && Number.isFinite(x))) {
    spec.bounds = bounds as number[];
  }
  const maxCells = positive(r.maxCells);
  if (maxCells !== undefined) spec.maxCells = Math.floor(maxCells);
  if (typeof r.recordIds === "boolean") spec.recordIds = r.recordIds;
  const normalIterations = nonNegative(r.normalIterations);
  if (normalIterations !== undefined) spec.normalIterations = Math.floor(normalIterations);
  const vertexIterations = nonNegative(r.vertexIterations);
  if (vertexIterations !== undefined) spec.vertexIterations = Math.floor(vertexIterations);
  const sigmaSpatial = nonNegative(r.sigmaSpatial);
  if (sigmaSpatial !== undefined) spec.sigmaSpatial = sigmaSpatial;
  const sigmaNormal = nonNegative(r.sigmaNormal);
  if (sigmaNormal !== undefined) spec.sigmaNormal = sigmaNormal;
  if (typeof r.guardFoldover === "boolean") spec.guardFoldover = r.guardFoldover;
  // meshio++ surface repair
  for (const k of ["fixOrientation", "orientOutward", "fillHoles", "splitNonManifold", "recordProvenance"] as const) {
    if (typeof r[k] === "boolean") spec[k] = r[k] as boolean;
  }
  const maxHoleEdges = nonNegative(r.maxHoleEdges);
  if (maxHoleEdges !== undefined) spec.maxHoleEdges = Math.floor(maxHoleEdges);
  const weldTolerance = nonNegative(r.weldTolerance);
  if (weldTolerance !== undefined) spec.weldTolerance = weldTolerance;
  if (r.fillStyle === "fan" || r.fillStyle === "flat" || r.fillStyle === "curved") spec.fillStyle = r.fillStyle;
  // meshio++ 21 field smoothing / skeleton / deformation
  const length = positive(r.length);
  if (length !== undefined) spec.length = length;
  const tolerance = positive(r.tolerance);
  if (tolerance !== undefined) spec.tolerance = tolerance;
  const contractionWeight = nonNegative(r.contractionWeight);
  if (contractionWeight !== undefined) spec.contractionWeight = contractionWeight;
  const attractionWeight = nonNegative(r.attractionWeight);
  if (attractionWeight !== undefined) spec.attractionWeight = attractionWeight;
  const volumeTolerance = nonNegative(r.volumeTolerance);
  if (volumeTolerance !== undefined) spec.volumeTolerance = volumeTolerance;
  const mergeTolerance = nonNegative(r.mergeTolerance);
  if (mergeTolerance !== undefined) spec.mergeTolerance = mergeTolerance;
  if (typeof r.recenter === "boolean") spec.recenter = r.recenter;
  const intVec3 = (v: unknown): number[] | undefined =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x) && Number.isInteger(x) && x >= 0)
      ? (v as number[])
      : undefined;
  const gridDims = intVec3(r.gridDims);
  if (gridDims && gridDims.every((x) => x >= 1)) spec.gridDims = gridDims;
  const degrees = intVec3(r.degrees);
  if (degrees) spec.degrees = degrees;
  const finiteVecList = (v: unknown, multipleOf: number): number[] | undefined =>
    Array.isArray(v) && v.length > 0 && v.length % multipleOf === 0 && v.every((x) => typeof x === "number" && Number.isFinite(x))
      ? (v as number[])
      : undefined;
  const displacements = finiteVecList(r.displacements, 3);
  if (displacements) spec.displacements = displacements;
  const controlPoints = finiteVecList(r.controlPoints, 3);
  if (controlPoints) spec.controlPoints = controlPoints;
  const kernel = name(r.kernel);
  if (kernel) spec.kernel = kernel;
  if (typeof r.polynomial === "boolean") spec.polynomial = r.polynomial;
  const regularization = nonNegative(r.regularization);
  if (regularization !== undefined) spec.regularization = regularization;
  // meshio++ 23 adaptSurface / delaunay2d / delaunay3d
  const hgrad = positive(r.hgrad);
  if (hgrad !== undefined) spec.hgrad = hgrad;
  if (r.sizing === "geometry" || r.sizing === "input") spec.sizing = r.sizing;
  const minAngle = nonNegative(r.minAngle);
  if (minAngle !== undefined) spec.minAngle = minAngle;
  const maxSize = positive(r.maxSize);
  if (maxSize !== undefined) spec.maxSize = maxSize;
  const alpha = positive(r.alpha);
  if (alpha !== undefined) spec.alpha = alpha;
  if (typeof r.constraints === "boolean") spec.constraints = r.constraints;
  const maxPoints = nonNegative(r.maxPoints);
  if (maxPoints !== undefined) spec.maxPoints = Math.floor(maxPoints);
  // Ops that cannot run without one specific argument are refused up front, like discretizeLevelset.
  if ((op === "offsetSurface" || op === "thicken" || op === "hollow") && spec.distance === undefined) return null;
  if (op === "clip" && (spec.normal === undefined || spec.origin === undefined)) return null;
  if (op === "colorize" && spec.field === undefined) return null;
  if (op === "prepareMetric" && spec.arrays === undefined) return null;
  if (op === "morph" && spec.array === undefined) return null;
  if (op === "geodesicDistance" && spec.sources === undefined && spec.sourceRegion === undefined) return null;
  if (op === "filterPoints" && spec.statisticalK === undefined && spec.radius === undefined && spec.voxelSize === undefined && spec.minDistance === undefined) return null;
  if (op === "subsamplePoints" && spec.count === undefined) return null;
  if (op === "smoothField" && spec.array === undefined) return null;
  if (op === "deformFfd" && (spec.gridDims === undefined || spec.displacements === undefined)) return null;
  if (op === "deformRbf" && (spec.controlPoints === undefined || spec.displacements === undefined)) return null;
  return spec;
}
