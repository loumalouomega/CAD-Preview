import { describe, expect, it } from "vitest";
import { MESHIO_OP_IDS, MESHIO_OP_LABELS, validateMeshioOpSpec } from "./meshioOps";

describe("meshioOps", () => {
  it("covers the forty-five transform_mesh operations", () => {
    expect([...MESHIO_OP_IDS].sort()).toEqual(
      ["adapt", "adaptSurface", "adaptVolume", "agglomerate", "clean", "convertCells", "convertCoordinates", "convexHull", "decimate", "delaunay2d", "delaunay3d", "discretizeLevelset", "estimateNormals", "geodesicDistance", "laplacianEigenmodes", "morph", "optimizeVolume", "parameterize", "polyToTet", "prepareMetric", "reconstructSurface", "refine", "smooth", "subdivide", "tetToPoly", "untangle", "flipNormals", "removeIslands", "offsetSurface", "thicken", "hollow", "clip", "autoAlign", "silhouette", "thickness", "colorize", "exaggerate", "filterPoints", "subsamplePoints", "denoiseSurface", "repair", "smoothField", "extractSkeleton", "deformFfd", "deformRbf"].sort()
    );
    for (const id of MESHIO_OP_IDS) expect(MESHIO_OP_LABELS[id].length).toBeGreaterThan(0);
  });

  it("validates meshio++ 23.0.0 adaptSurface, delaunay2d and delaunay3d options", () => {
    expect(validateMeshioOpSpec({ op: "adaptSurface", hmin: 1, hmax: 5, hgrad: 1.5, sizing: "geometry", minAngle: 20, hausd: 0.1 })).toEqual({
      op: "adaptSurface",
      hmin: 1,
      hmax: 5,
      hgrad: 1.5,
      sizing: "geometry",
      minAngle: 20,
      hausd: 0.1,
    });
    expect(validateMeshioOpSpec({ op: "delaunay2d", maxSize: 4, minAngle: 20, alpha: 10, constraints: true, maxPoints: 500.9 })).toEqual({
      op: "delaunay2d",
      maxSize: 4,
      minAngle: 20,
      alpha: 10,
      constraints: true,
      maxPoints: 500,
    });
    expect(validateMeshioOpSpec({ op: "delaunay3d", alpha: 25 })).toEqual({ op: "delaunay3d", alpha: 25 });
  });

  it("accepts a bare op with no params", () => {
    expect(validateMeshioOpSpec({ op: "clean" })).toEqual({ op: "clean" });
  });

  it("rejects an unknown op id", () => {
    expect(validateMeshioOpSpec({ op: "extrude" })).toBeNull();
    expect(validateMeshioOpSpec(null)).toBeNull();
    expect(validateMeshioOpSpec("clean")).toBeNull();
  });

  it("rejects an out-of-range decimate ratio", () => {
    expect(validateMeshioOpSpec({ op: "decimate", ratio: 0 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "decimate", ratio: 1.5 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "decimate", ratio: 0.25 })).toEqual({ op: "decimate", ratio: 0.25 });
  });

  it("carries valid optional params and drops invalid ones", () => {
    expect(validateMeshioOpSpec({ op: "smooth", method: "laplacian", iterations: 3 })).toEqual({
      op: "smooth",
      method: "laplacian",
      iterations: 3,
    });
    // Unknown method string is dropped, not fatal — the kernel defaults it.
    expect(validateMeshioOpSpec({ op: "smooth", method: "nope" })).toEqual({ op: "smooth" });
    expect(validateMeshioOpSpec({ op: "convertCells", mode: "simplexify" })).toEqual({
      op: "convertCells",
      mode: "simplexify",
    });
  });
  it("validates the 18.0 op parameters", () => {
    expect(validateMeshioOpSpec({ op: "optimizeVolume", iterations: 3, objective: "energy", maxRingSize: 9 })).toEqual({ op: "optimizeVolume", iterations: 3, objective: "energy", maxRingSize: 9 });
    expect(validateMeshioOpSpec({ op: "optimizeVolume", objective: "bogus" })).toEqual({ op: "optimizeVolume" });
    expect(validateMeshioOpSpec({ op: "adapt", hsiz: 2, hausd: 0.1 })).toEqual({ op: "adapt", hsiz: 2, hausd: 0.1 });
    expect(validateMeshioOpSpec({ op: "adapt", hsiz: 0 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "adapt", hausd: -1 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "discretizeLevelset", levelSet: "phi", isovalue: 0.5 })).toEqual({ op: "discretizeLevelset", levelSet: "phi", isovalue: 0.5 });
    expect(validateMeshioOpSpec({ op: "discretizeLevelset" })).toBeNull();
  });

  it("validates the 18.1 op parameters", () => {
    expect(validateMeshioOpSpec({ op: "untangle", iterations: 20, fixBoundary: false })).toEqual({ op: "untangle", iterations: 20, fixBoundary: false });
    expect(validateMeshioOpSpec({ op: "prepareMetric", arrays: ["m1", "m2"], targetVertices: 500.7, hmin: 0.1, hmax: 5, gradation: 1.5 }))
      .toEqual({ op: "prepareMetric", arrays: ["m1", "m2"], targetVertices: 500, hmin: 0.1, hmax: 5, gradation: 1.5 });
    // a metric op without arrays, a morph without its displacement, a geodesic without a source: refused up front
    expect(validateMeshioOpSpec({ op: "prepareMetric" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "prepareMetric", arrays: [] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "prepareMetric", arrays: ["ok", 3] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "morph" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "morph", array: "d", steps: 3.9, stiffening: 0, allowInverted: true })).toEqual({ op: "morph", array: "d", steps: 3, stiffening: 0, allowInverted: true });
    expect(validateMeshioOpSpec({ op: "geodesicDistance" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "geodesicDistance", sources: [0, 1.5] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "geodesicDistance", sources: [-1] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "geodesicDistance", sources: [0, 7] })).toEqual({ op: "geodesicDistance", sources: [0, 7] });
    expect(validateMeshioOpSpec({ op: "geodesicDistance", sourceRegion: "inlet" })).toEqual({ op: "geodesicDistance", sourceRegion: "inlet" });
  });

  it("keeps only well-formed 18.1 optional values", () => {
    expect(validateMeshioOpSpec({ op: "convexHull", dimension: 2 })).toEqual({ op: "convexHull", dimension: 2 });
    expect(validateMeshioOpSpec({ op: "convexHull", dimension: 4 })).toEqual({ op: "convexHull" });
    expect(validateMeshioOpSpec({ op: "convertCoordinates", system: "spherical", axis: [0, 0, 1], origin: [1, 2, 3], inverse: true, arrays: ["u"] }))
      .toEqual({ op: "convertCoordinates", system: "spherical", axis: [0, 0, 1], origin: [1, 2, 3], inverse: true, arrays: ["u"] });
    // a zero axis, a wrong-length vector and an unknown system are dropped, not fatal
    expect(validateMeshioOpSpec({ op: "convertCoordinates", system: "polar", axis: [0, 0, 0], origin: [1, 2] })).toEqual({ op: "convertCoordinates" });
    expect(validateMeshioOpSpec({ op: "estimateNormals", neighbours: 1 })).toEqual({ op: "estimateNormals" });
    expect(validateMeshioOpSpec({ op: "estimateNormals", neighbours: 12, orientation: "viewpoint" })).toEqual({ op: "estimateNormals", neighbours: 12, orientation: "viewpoint" });
    expect(validateMeshioOpSpec({ op: "reconstructSurface", k: 1, cellSize: 0, maxDistance: 2.5 })).toEqual({ op: "reconstructSurface", k: 1, cellSize: 0, maxDistance: 2.5 });
    expect(validateMeshioOpSpec({ op: "reconstructSurface", cellSize: -1 })).toEqual({ op: "reconstructSurface" });
    expect(validateMeshioOpSpec({ op: "parameterize", padding: 0.01, maxDepth: 3, maxStretch: 0 })).toEqual({ op: "parameterize", padding: 0.01, maxDepth: 3 });
    expect(validateMeshioOpSpec({ op: "laplacianEigenmodes", numModes: 8 })).toEqual({ op: "laplacianEigenmodes", numModes: 8 });
    expect(validateMeshioOpSpec({ op: "delaunay2d" })).toEqual({ op: "delaunay2d" });
  });

  it("validates the 20.0 op parameters", () => {
    expect(validateMeshioOpSpec({ op: "offsetSurface" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "offsetSurface", distance: -1.5, smoothIterations: 2.9 })).toEqual({ op: "offsetSurface", distance: -1.5, smoothIterations: 2 });
    expect(validateMeshioOpSpec({ op: "thicken", distance: 1, side: "both" })).toEqual({ op: "thicken", distance: 1, side: "both" });
    expect(validateMeshioOpSpec({ op: "thicken", distance: 1, side: "up" })).toEqual({ op: "thicken", distance: 1 });
    // a clip needs both halves of its plane; a zero normal is no normal
    expect(validateMeshioOpSpec({ op: "clip", origin: [0, 0, 5] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "clip", origin: [0, 0, 5], normal: [0, 0, 0] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "clip", origin: [0, 0, 5], normal: [0, 0, 1], keepBelow: false, cap: true })).toEqual({ op: "clip", origin: [0, 0, 5], normal: [0, 0, 1], keepBelow: false, cap: true });
    expect(validateMeshioOpSpec({ op: "colorize" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "colorize", field: "deviation:distance", cmap: "viridis" })).toEqual({ op: "colorize", field: "deviation:distance", cmap: "viridis" });
    expect(validateMeshioOpSpec({ op: "removeIslands", connectivity: "point", minCells: 3.7, dryRun: true })).toEqual({ op: "removeIslands", connectivity: "point", minCells: 3, dryRun: true });
    expect(validateMeshioOpSpec({ op: "thickness", probe: "cone", coneAngle: 20, twoSided: true, maxDistance: 5 })).toEqual({ op: "thickness", probe: "cone", coneAngle: 20, twoSided: true, maxDistance: 5 });
    expect(validateMeshioOpSpec({ op: "thickness", probe: "laser" })).toEqual({ op: "thickness" });
    expect(validateMeshioOpSpec({ op: "flipNormals", region: "top" })).toEqual({ op: "flipNormals", region: "top" });
  });

  it("validates the 20.1 adaptVolume parameters", () => {
    expect(validateMeshioOpSpec({ op: "adaptVolume" })).toEqual({ op: "adaptVolume" });
    expect(validateMeshioOpSpec({
      op: "adaptVolume", hmin: 0.1, hmax: 2, hausd: 0.05, hausdRelative: true, boundarySizing: "geometry",
      qualityMetric: "amips", qualityMin: 0.2, maxIterations: 30.9, targetMinDihedral: 15,
      sizeArray: "size", curvatureSizing: true, featureAngle: 45, cornerAngle: 60, maxNormalDeviation: 20,
      preserveBoundary: false, preserveFeatures: true, collapse: false, split: true, swap: true, smooth: true,
    })).toEqual({
      op: "adaptVolume", hmin: 0.1, hmax: 2, hausd: 0.05, hausdRelative: true, boundarySizing: "geometry",
      qualityMetric: "amips", qualityMin: 0.2, maxIterations: 30, targetMinDihedral: 15,
      sizeArray: "size", curvatureSizing: true, featureAngle: 45, cornerAngle: 60, maxNormalDeviation: 20,
      preserveBoundary: false, preserveFeatures: true, collapse: false, split: true, swap: true, smooth: true,
    });
    // A zero Hausdorff bound is no bound: refused, like adapt.
    expect(validateMeshioOpSpec({ op: "adaptVolume", hausd: 0 })).toBeNull();
    // Size bounds, angles and enum strings are dropped when malformed, never fatal.
    expect(validateMeshioOpSpec({
      op: "adaptVolume", hmin: 0, hmax: -2, qualityMetric: "max_dihedral", boundarySizing: "auto",
      hausdRelative: "yes", targetMinDihedral: 95, featureAngle: 200, cornerAngle: -1, maxNormalDeviation: 91,
    })).toEqual({ op: "adaptVolume" });
  });

  it("validates the 21 scan-cleanup ops", () => {
    // filterPoints needs at least one enabled step; each option round-trips with range checks.
    expect(validateMeshioOpSpec({ op: "filterPoints" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "filterPoints", stdRatio: 2 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "filterPoints", statisticalK: 7.9, stdRatio: 2.5, radius: 0.4, minNeighbors: 3.2, voxelSize: 1.5, minDistance: 0.8, voxelMode: "average" }))
      .toEqual({ op: "filterPoints", statisticalK: 7, stdRatio: 2.5, radius: 0.4, minNeighbors: 3, voxelSize: 1.5, minDistance: 0.8, voxelMode: "average" });
    expect(validateMeshioOpSpec({ op: "filterPoints", statisticalK: 4, radius: -1, voxelSize: 0, minDistance: -2, voxelMode: "median" }))
      .toEqual({ op: "filterPoints", statisticalK: 4 });
    // subsamplePoints requires a positive count and only accepts its own method names.
    expect(validateMeshioOpSpec({ op: "subsamplePoints" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "subsamplePoints", count: 0 })).toBeNull();
    expect(validateMeshioOpSpec({ op: "subsamplePoints", count: 12.8, method: "grid", seed: 3.7, start: 2.4, bounds: [0, 10, 0, 10, 0, 10], maxCells: 64.9, recordIds: true }))
      .toEqual({ op: "subsamplePoints", count: 12, method: "grid", seed: 3, start: 2, bounds: [0, 10, 0, 10, 0, 10], maxCells: 64, recordIds: true });
    expect(validateMeshioOpSpec({ op: "subsamplePoints", count: 5, method: "taubin", bounds: [1, 2], seed: "x" }))
      .toEqual({ op: "subsamplePoints", count: 5 });
    // denoiseSurface accepts its two methods and drops unknown/negative parameters.
    expect(validateMeshioOpSpec({ op: "denoiseSurface", method: "guided", normalIterations: 2.9, vertexIterations: 3.2, sigmaSpatial: 0, sigmaNormal: 1.5, fixBoundary: false, guardFoldover: true, region: "skin" }))
      .toEqual({ op: "denoiseSurface", method: "guided", normalIterations: 2, vertexIterations: 3, sigmaSpatial: 0, sigmaNormal: 1.5, fixBoundary: false, guardFoldover: true, region: "skin" });
    expect(validateMeshioOpSpec({ op: "denoiseSurface", method: "taubin" })).toEqual({ op: "denoiseSurface" });
    // smooth still rejects subsample/denoise methods.
    expect(validateMeshioOpSpec({ op: "smooth", method: "bilateral" })).toEqual({ op: "smooth" });
  });

  it("validates the repair op parameters", () => {
    expect(validateMeshioOpSpec({ op: "repair" })).toEqual({ op: "repair" });
    expect(validateMeshioOpSpec({
      op: "repair", fixOrientation: false, orientOutward: true, fillHoles: false, splitNonManifold: true,
      maxHoleEdges: 12.7, weldTolerance: 1e-4, recordProvenance: true, fillStyle: "flat",
    })).toEqual({
      op: "repair", fixOrientation: false, orientOutward: true, fillHoles: false, splitNonManifold: true,
      maxHoleEdges: 12, weldTolerance: 1e-4, recordProvenance: true, fillStyle: "flat",
    });
    expect(validateMeshioOpSpec({ op: "repair", fixOrientation: "yes", maxHoleEdges: -2, weldTolerance: -1, fillStyle: "sphere" }))
      .toEqual({ op: "repair" });
  });

  it("validates the field/skeleton/deformation ops", () => {
    expect(validateMeshioOpSpec({ op: "smoothField" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "smoothField", array: "temp", output: "smooth", length: 1.5, tolerance: 1e-4, maxIterations: 8.7 }))
      .toEqual({ op: "smoothField", array: "temp", output: "smooth", length: 1.5, tolerance: 1e-4, maxIterations: 8 });
    expect(validateMeshioOpSpec({ op: "extractSkeleton", maxIterations: 5.9, contractionWeight: 2, attractionWeight: 1, volumeTolerance: 0, mergeTolerance: 0.1, recenter: true }))
      .toEqual({ op: "extractSkeleton", maxIterations: 5, contractionWeight: 2, attractionWeight: 1, volumeTolerance: 0, mergeTolerance: 0.1, recenter: true });
    expect(validateMeshioOpSpec({ op: "deformFfd", gridDims: [2, 2, 2], degrees: [2, 2, 2], displacements: [0, 0, 1, 0, 0, 1], region: "skin" }))
      .toEqual({ op: "deformFfd", gridDims: [2, 2, 2], degrees: [2, 2, 2], displacements: [0, 0, 1, 0, 0, 1], region: "skin" });
    expect(validateMeshioOpSpec({ op: "deformFfd" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "deformFfd", gridDims: [2, 2], displacements: [0, 0, 1] })).toBeNull();
    expect(validateMeshioOpSpec({ op: "deformRbf", controlPoints: [0, 0, 0, 1, 0, 0], displacements: [0, 0, 1, 0, 0, 1], kernel: "thin_plate_spline", polynomial: true, radius: 2, regularization: 1e-6 }))
      .toEqual({ op: "deformRbf", controlPoints: [0, 0, 0, 1, 0, 0], displacements: [0, 0, 1, 0, 0, 1], kernel: "thin_plate_spline", polynomial: true, radius: 2, regularization: 1e-6 });
    expect(validateMeshioOpSpec({ op: "deformRbf" })).toBeNull();
    expect(validateMeshioOpSpec({ op: "deformRbf", controlPoints: [0, 0, 0], displacements: [0, 0, 1] }))
      .toEqual({ op: "deformRbf", controlPoints: [0, 0, 0], displacements: [0, 0, 1] });
  });
});
