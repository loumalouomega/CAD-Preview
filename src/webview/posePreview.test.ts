import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { applyPosePreview, capturePosePreview, poseAffine, resetPosePreview } from "./posePreview";
import type { Part } from "../protocol";

function part(name: string, volumes: string[]): Part {
  return { name, color: "#888888", volumes, surfaces: [], lines: [], points: [] };
}

function rootWithSolids(ids: string[]): { root: THREE.Group; groups: THREE.Group[] } {
  const root = new THREE.Group();
  const groups = ids.map((id) => {
    const g = new THREE.Group();
    g.userData.groupId = id;
    root.add(g);
    return g;
  });
  return { root, groups };
}

describe("posePreview", () => {
  it("builds rotate-then-translate affines about the axis point", () => {
    const { quaternion, translation } = poseAffine({
      rotate: { axisPoint: [1, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 },
      translate: [0, 2, 0],
    });
    // (2,0,0) rotates about (1,0,0) to (1,1,0), then translates to (1,3,0).
    const moved = new THREE.Vector3(2, 0, 0).applyQuaternion(quaternion).add(translation);
    expect(moved.x).toBeCloseTo(1, 12);
    expect(moved.y).toBeCloseTo(3, 12);
    expect(moved.z).toBeCloseTo(0, 12);
  });

  it("moves only the named Part's solid groups, rotates their orientation, and resets exactly", () => {
    const { root, groups } = rootWithSolids(["solid-0", "solid-1"]);
    groups[1].position.set(3, 0, 0);
    const bases = capturePosePreview(root);
    expect(bases.map((b) => b.solidId)).toEqual(["solid-0", "solid-1"]);
    const result = applyPosePreview(bases, [part("Beam", ["solid-1"])], {
      Beam: { rotate: { axisPoint: [0, 0, 0], axisDir: [0, 0, 1], angleDeg: 90 }, translate: [10, 0, 0] },
    });
    expect(result.movedParts).toEqual(["Beam"]);
    expect(result.movedSolids).toEqual(["solid-1"]);
    expect(result.warnings).toEqual([]);
    expect(groups[0].position.toArray()).toEqual([0, 0, 0]);
    expect(groups[1].position.x).toBeCloseTo(10, 12);
    expect(groups[1].position.y).toBeCloseTo(3, 12);
    resetPosePreview(bases);
    expect(groups[1].position.toArray()).toEqual([3, 0, 0]);
    expect(groups[1].quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });

  it("applies successive poses from the pristine base and restores non-moved solids", () => {
    const { root, groups } = rootWithSolids(["solid-0"]);
    groups[0].quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    groups[0].position.set(1, 2, 3);
    const bases = capturePosePreview(root);
    applyPosePreview(bases, [part("A", ["solid-0"])], { A: { translate: [5, 0, 0] } });
    applyPosePreview(bases, [part("A", ["solid-0"])], { A: { translate: [0, -4, 0] } });
    expect(groups[0].position.x).toBeCloseTo(1, 12);
    expect(groups[0].position.y).toBeCloseTo(-2, 12);
    expect(groups[0].position.z).toBeCloseTo(3, 12);
    resetPosePreview(bases);
    expect(groups[0].position.toArray()).toEqual([1, 2, 3]);
    expect(groups[0].quaternion.x).toBeCloseTo(0, 12);
    expect(groups[0].quaternion.w).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it("warns and skips unknown Parts, volume-less Parts and Parts whose solids are absent", () => {
    const { root } = rootWithSolids(["solid-0"]);
    const bases = capturePosePreview(root);
    const result = applyPosePreview(
      bases,
      [part("NoVolumes", []), part("Elsewhere", ["solid-99"])],
      { Missing: { translate: [1, 0, 0] }, NoVolumes: { translate: [1, 0, 0] }, Elsewhere: { translate: [1, 0, 0] }, Ok: { translate: [1, 0, 0] } }
    );
    expect(result.movedParts).toEqual([]);
    expect(result.warnings).toHaveLength(4);
    expect(result.warnings.join("\n")).toMatch(/not found/);
    expect(result.warnings.join("\n")).toMatch(/no assigned solids/);
    expect(result.warnings.join("\n")).toMatch(/matched no displayed solid/);
  });

  it("ignores non-solid top-level children and treats a zero axis as identity", () => {
    const root = new THREE.Group();
    const edges = new THREE.Group();
    edges.name = "edges";
    root.add(edges);
    const solid = new THREE.Group();
    solid.userData.groupId = "solid-0";
    root.add(solid);
    const bases = capturePosePreview(root);
    expect(bases).toHaveLength(1);
    const q = poseAffine({ rotate: { axisPoint: [1, 2, 3], axisDir: [0, 0, 0], angleDeg: 90 } }).quaternion;
    expect(q.toArray()).toEqual([0, 0, 0, 1]);
  });
});
