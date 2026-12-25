import { describe, expect, it } from "vitest";
import { MAX_MARKERS, summarizeDiagnosis } from "./meshRepairService";

// A unit square as two triangles; point ids 0..3.
const mesh = {
  dim: 3,
  points: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  cells: [{ type: "triangle", data: [0, 1, 2, 0, 2, 3] }],
};

describe("summarizeDiagnosis", () => {
  it("maps meshio++'s snake_case report onto the panel's defect rows with marker positions", () => {
    const d = summarizeDiagnosis(mesh, {
      verdict: "repairable",
      surface: { num_cells: 2, num_components: 1, is_watertight: false, num_boundary_loops: 1, num_non_manifold_edges: 0, num_needles: 1, num_caps: 0 },
      examples: { boundary_edges: [[0, 1], [1, 2]], needles: [1] },
      quality: { metrics: { "quality:min_angle": { min: 45 } } },
      skipped: [{ what: "self_intersections", reason: "turned off by the caller" }],
      warnings: [],
    });
    expect(d.verdict).toBe("repairable");
    expect(d.watertight).toBe(false);
    expect(d.numTriangles).toBe(2);
    expect(d.minAngleDeg).toBe(45);
    expect(d.defects.map((x) => x.kind)).toEqual(["holes", "degenerateFaces"]);
    // Edge midpoints of (0,1) and (1,2), then the centroid of triangle 1.
    expect(d.defects[0].markers).toEqual([0.5, 0, 0, 1, 0.5, 0]);
    expect(d.defects[1].markers[0]).toBeCloseTo(1 / 3);
    expect(d.skipped).toEqual([{ what: "self_intersections", reason: "turned off by the caller" }]);
  });

  it("reports a clean mesh with no rows and treats an unknown verdict as defective", () => {
    expect(summarizeDiagnosis(mesh, { verdict: "clean", surface: { is_watertight: true } }).defects).toEqual([]);
    expect(summarizeDiagnosis(mesh, { verdict: "???", surface: {} }).verdict).toBe("defective");
    expect(summarizeDiagnosis(mesh, undefined).defects).toEqual([]);
  });

  it("caps the marker list", () => {
    const edges = Array.from({ length: MAX_MARKERS + 50 }, () => [0, 1]);
    const d = summarizeDiagnosis(mesh, { verdict: "repairable", surface: { num_boundary_loops: 1 }, examples: { boundary_edges: edges } });
    expect(d.defects[0].markers.length).toBe(MAX_MARKERS * 3);
  });
});
