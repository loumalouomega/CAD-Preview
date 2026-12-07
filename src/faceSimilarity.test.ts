import { describe, it, expect } from "vitest";
import { findSimilarFaces, growFaceIds } from "./faceSimilarity";
import type { EntityFacts } from "./entityFacts";

describe("growFaceIds", () => {
  const adj = new Map([
    ["face-0", [{ neighbor: "face-1", angleDeg: 5 }, { neighbor: "face-3", angleDeg: 90 }]],
    ["face-1", [{ neighbor: "face-0", angleDeg: 5 }, { neighbor: "face-2", angleDeg: 15 }]],
    ["face-2", [{ neighbor: "face-1", angleDeg: 15 }, { neighbor: "face-4", angleDeg: 25 }]],
    ["face-3", [{ neighbor: "face-0", angleDeg: 90 }]],
    ["face-4", [{ neighbor: "face-2", angleDeg: 25 }]],
  ]);

  it("0 degrees selects only the seed", () => {
    expect(growFaceIds(adj, "face-0", 0)).toEqual(["face-0"]);
  });

  it("walks connected faces within maxAngleDeg and stops at sharp edges", () => {
    expect(growFaceIds(adj, "face-0", 20)).toEqual(["face-0", "face-1", "face-2"]);
    expect(growFaceIds(adj, "face-0", 10)).toEqual(["face-0", "face-1"]);
    expect(growFaceIds(adj, "face-0", 30)).toEqual(["face-0", "face-1", "face-2", "face-4"]);
  });

  it("returns empty for unknown seed", () => {
    expect(growFaceIds(adj, "face-99", 20)).toEqual([]);
  });
});

describe("findSimilarFaces", () => {
  const mk = (id: string, surfaceParams: EntityFacts["surfaceParams"]): { id: string; surfaceParams: EntityFacts["surfaceParams"] } => ({
    id,
    surfaceParams,
  });

  it("matches cylinders of the same radius and excludes different radii", () => {
    const faces = [
      mk("face-0", { kind: "cylinder", radius: 5, axisLocation: [0, 0, 0], axisDirection: [0, 0, 1] }),
      mk("face-1", { kind: "cylinder", radius: 5.0005, axisLocation: [20, 0, 0], axisDirection: [0, 0, 1] }),
      mk("face-2", { kind: "cylinder", radius: 8, axisLocation: [40, 0, 0], axisDirection: [0, 0, 1] }),
      mk("face-3", { kind: "plane", origin: [0, 0, 0], normal: [0, 0, 1] }),
    ];
    expect(findSimilarFaces(faces, "face-0")).toEqual(["face-0", "face-1"]);
  });

  it("matches coplanar planes by normal and offset and excludes parallel offset planes", () => {
    const faces = [
      mk("face-0", { kind: "plane", origin: [0, 0, 10], normal: [0, 0, 1] }),
      mk("face-1", { kind: "plane", origin: [50, -10, 10], normal: [0, 0, 1] }),
      mk("face-2", { kind: "plane", origin: [0, 0, 20], normal: [0, 0, 1] }),
      mk("face-3", { kind: "plane", origin: [0, 0, 10], normal: [0, 0, -1] }),
    ];
    expect(findSimilarFaces(faces, "face-0")).toEqual(["face-0", "face-1"]);
  });

  it("matches cones, spheres, and tori by their analytic parameters", () => {
    const faces = [
      mk("face-0", { kind: "sphere", center: [0, 0, 0], radius: 3 }),
      mk("face-1", { kind: "sphere", center: [10, 0, 0], radius: 3 }),
      mk("face-2", { kind: "cone", axisLocation: [0, 0, 0], apex: [0, 0, 0], axisDirection: [0, 0, 1], semiAngleDeg: 15, refRadius: 4 }),
      mk("face-3", { kind: "cone", axisLocation: [5, 0, 0], apex: [5, 0, 0], axisDirection: [0, 0, 1], semiAngleDeg: 15, refRadius: 4 }),
      mk("face-4", { kind: "torus", axisLocation: [0, 0, 0], axisDirection: [0, 0, 1], majorRadius: 10, minorRadius: 2 }),
      mk("face-5", { kind: "torus", axisLocation: [0, 5, 0], axisDirection: [0, 0, 1], majorRadius: 10, minorRadius: 2 }),
    ];
    expect(findSimilarFaces(faces, "face-0")).toEqual(["face-0", "face-1"]);
    expect(findSimilarFaces(faces, "face-2")).toEqual(["face-2", "face-3"]);
    expect(findSimilarFaces(faces, "face-4")).toEqual(["face-4", "face-5"]);
  });
});
