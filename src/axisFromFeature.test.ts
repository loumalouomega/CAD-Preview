import { describe, it, expect } from "vitest";
import {
  axisFromEntityFacts,
  axisFromMeshRegionFit,
  planeFromAxis,
  alignAxisRotation,
} from "./axisFromFeature";
import type { EntityFacts } from "./entityFacts";
import type { MeshRegionFit } from "./fitMapping";
import type { Vec3 } from "./editOps";

/** Rodrigues' rotation formula for a direction vector (independent oracle). */
function rotateDir(v: Vec3, axis: Vec3, angleDeg: number): Vec3 {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const k = axis;
  const dotKV = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const crossKV: Vec3 = [
    k[1] * v[2] - k[2] * v[1],
    k[2] * v[0] - k[0] * v[2],
    k[0] * v[1] - k[1] * v[0],
  ];
  return [
    v[0] * c + crossKV[0] * s + k[0] * dotKV * (1 - c),
    v[1] * c + crossKV[1] * s + k[1] * dotKV * (1 - c),
    v[2] * c + crossKV[2] * s + k[2] * dotKV * (1 - c),
  ];
}

function baseFacts(overrides: Partial<EntityFacts>): EntityFacts {
  return {
    entityId: "face-0",
    kind: "face",
    bbox: null,
    center: [0, 0, 0],
    area: 10,
    length: null,
    normal: null,
    planeOrigin: null,
    surfaceType: null,
    surfaceParams: null,
    curveType: null,
    curveParams: null,
    ...overrides,
  };
}

describe("axisFromEntityFacts", () => {
  it("extracts exact axis from cylindrical, conical, and toroidal faces", () => {
    const cyl = axisFromEntityFacts(baseFacts({
      surfaceType: "cylinder",
      surfaceParams: { kind: "cylinder", radius: 5, axisLocation: [1, 2, 3], axisDirection: [0, 0, 2] },
    }));
    expect(cyl).toEqual({
      point: [1, 2, 3],
      direction: [0, 0, 1],
      radius: 5,
      sourceLabel: "Cylindrical face",
      fitted: false,
    });

    const cone = axisFromEntityFacts(baseFacts({
      surfaceType: "cone",
      surfaceParams: { kind: "cone", axisLocation: [0, 0, 0], axisDirection: [0, 1, 0], refRadius: 3, apex: [0, 10, 0], semiAngleDeg: 15 },
    }));
    expect(cone?.radius).toBe(3);
    expect(cone?.sourceLabel).toBe("Conical face");

    const torus = axisFromEntityFacts(baseFacts({
      surfaceType: "torus",
      surfaceParams: { kind: "torus", axisLocation: [0, 0, 0], axisDirection: [1, 0, 0], majorRadius: 10, minorRadius: 2 },
    }));
    expect(torus?.radius).toBe(10);
    expect(torus?.sourceLabel).toBe("Toroidal face");
  });

  it("extracts exact axis from circular edges", () => {
    const edge = axisFromEntityFacts(baseFacts({
      entityId: "edge-3",
      kind: "edge",
      area: null,
      length: 31.4159,
      curveType: "circle",
      curveParams: { kind: "circle", center: [4, 5, 6], axisDirection: [0, 1, 0], radius: 5 },
    }));
    expect(edge).toEqual({
      point: [4, 5, 6],
      direction: [0, 1, 0],
      radius: 5,
      sourceLabel: "Circular edge",
      fitted: false,
    });
  });

  it("returns null for planar, spherical, or freeform faces", () => {
    expect(axisFromEntityFacts(baseFacts({
      surfaceType: "plane",
      surfaceParams: { kind: "plane", origin: [0, 0, 0], normal: [0, 0, 1] },
    }))).toBeNull();
    expect(axisFromEntityFacts(baseFacts({
      surfaceType: "sphere",
      surfaceParams: { kind: "sphere", center: [0, 0, 0], radius: 5 },
    }))).toBeNull();
  });
});

describe("axisFromMeshRegionFit", () => {
  it("extracts fitted cylinder axis with residual", () => {
    const fit: MeshRegionFit = {
      seedTriangle: 0,
      triangleCount: 48,
      capped: false,
      regionArea: 100,
      regionDiagonal: 20,
      freeEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      candidates: [
        {
          kind: "cylinder",
          primitive: { kind: "cylinder", base: [1, 2, 3], axis: [0, 0, 1], radius: 6, height: 15 },
          residual: 0.002,
          residualFrac: 1e-4,
        },
      ],
      simplest: "cylinder",
      simplestRule: "test",
      warnings: [],
    };
    const ax = axisFromMeshRegionFit(fit);
    expect(ax).toEqual({
      point: [1, 2, 3],
      direction: [0, 0, 1],
      radius: 6,
      sourceLabel: "Fitted cylinder",
      fitted: true,
      residual: 0.002,
      residualFrac: 1e-4,
    });
  });
});

describe("planeFromAxis", () => {
  it("builds planes normal to and containing the axis", () => {
    const axis = {
      point: [1, 2, 3] as Vec3,
      direction: [0, Math.sin(0.3), Math.cos(0.3)] as Vec3,
      radius: 4,
      sourceLabel: "Cylindrical face",
      fitted: false,
    };
    const normalPlane = planeFromAxis(axis, "normal", "P-normal");
    expect(normalPlane.point).toEqual([1, 2, 3]);
    expect(normalPlane.normal[1]).toBeCloseTo(axis.direction[1], 10);
    expect(normalPlane.normal[2]).toBeCloseTo(axis.direction[2], 10);

    const throughPlane = planeFromAxis(axis, "through", "P-through");
    const d = throughPlane.normal[0] * axis.direction[0] + throughPlane.normal[1] * axis.direction[1] + throughPlane.normal[2] * axis.direction[2];
    expect(Math.abs(d)).toBeLessThan(1e-12);
    expect(Math.hypot(...throughPlane.normal)).toBeCloseTo(1, 10);
  });
});

describe("alignAxisRotation", () => {
  it("aligns a 7-degree tilted bore axis to Z within 1e-12", () => {
    const rad = (7 * Math.PI) / 180;
    const tilted: Vec3 = [Math.sin(rad) * 0.6, Math.sin(rad) * 0.8, Math.cos(rad)];
    const res = alignAxisRotation(
      { point: [5, -3, 2], direction: tilted, radius: 3, sourceLabel: "Cylindrical face", fitted: false },
      "Z",
      ["solid-0"]
    );
    expect(res.alreadyAligned).toBe(false);
    if (!res.alreadyAligned) {
      expect(res.angleDeg).toBeCloseTo(7, 8);
      expect(res.op.targets).toEqual(["solid-0"]);
      expect(res.op.axisPoint).toEqual([5, -3, 2]);
      const rotated = rotateDir(tilted, res.op.axisDir, res.op.angleDeg);
      expect(rotated[0]).toBeCloseTo(0, 12);
      expect(rotated[1]).toBeCloseTo(0, 12);
      expect(rotated[2]).toBeCloseTo(1, 12);
    }
  });

  it("takes the minimal angle when the axis points near -Z", () => {
    const rad = (7 * Math.PI) / 180;
    const tiltedNeg: Vec3 = [Math.sin(rad), 0, -Math.cos(rad)];
    const res = alignAxisRotation(
      { point: [0, 0, 0], direction: tiltedNeg, radius: 3, sourceLabel: "Cylindrical face", fitted: false },
      "Z",
      ["solid-0"]
    );
    expect(res.alreadyAligned).toBe(false);
    if (!res.alreadyAligned) {
      expect(res.angleDeg).toBeCloseTo(7, 8);
      const rotated = rotateDir(tiltedNeg, res.op.axisDir, res.op.angleDeg);
      expect(rotated[2]).toBeCloseTo(-1, 12);
    }
  });

  it("reports alreadyAligned when within tolerance of target axis", () => {
    const res = alignAxisRotation(
      { point: [0, 0, 0], direction: [0, 0, -1], radius: 3, sourceLabel: "Cylindrical face", fitted: false },
      "Z",
      ["solid-0"]
    );
    expect(res).toEqual({ alreadyAligned: true });
  });
});
