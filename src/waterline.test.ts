import { describe, expect, it } from "vitest";
import type { WeldedMesh } from "./meshComponents";
import { findWaterline, shellVolumes, volumeBelow } from "./waterline";

/** Outward-wound box from (0,0,0) to (x,y,z), optionally offset and inverted. */
function box(x: number, y: number, z: number, offset = [0, 0, 0], inward = false): WeldedMesh {
  const positions: number[] = [];
  for (let i = 0; i < 8; i++) positions.push(offset[0] + (i & 1 ? x : 0), offset[1] + (i & 2 ? y : 0), offset[2] + (i & 4 ? z : 0));
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const indices = quads.flatMap(([a, b, c, d]) => (inward ? [a, c, b, a, d, c] : [a, b, c, a, c, d]));
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** A closed cylinder of radius r and length len along x, centred on the x axis. */
function cylinder(r: number, len: number, n = 720): WeldedMesh {
  const positions: number[] = [0, 0, 0, len, 0, 0];
  for (const x of [0, len]) for (let i = 0; i < n; i++) positions.push(x, r * Math.sin((2 * Math.PI * i) / n), r * Math.cos((2 * Math.PI * i) / n));
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [2 + i, 2 + ((i + 1) % n), 2 + n + i, 2 + n + ((i + 1) % n)];
    indices.push(a, c, b, b, c, d, 0, a, b, 1, d, c);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

describe("waterline", () => {
  it("floats a half-density box at half its height", () => {
    const mesh = box(10, 20, 30, [5, -3, 100]);
    const r = findWaterline(mesh, "z", 3000);
    expect(r.floats).toBe(true);
    expect(r.draught).toBeCloseTo(15, 5);
    expect(r.displacedVolume).toBeCloseTo(3000, 3);
    expect(r.centreOfBuoyancy![0]).toBeCloseTo(10, 4);
    expect(r.centreOfBuoyancy![2]).toBeCloseTo(107.5, 4);
    expect(findWaterline(mesh, "y", 1500).draught).toBeCloseTo(5, 5);
  });

  it("floats a half-density horizontal cylinder at its axis", () => {
    const mesh = cylinder(5, 40);
    const r = findWaterline(mesh, "z", volumeBelow(mesh, "z", 5).volume / 2);
    expect(r.waterlineHeight).toBeCloseTo(0, 3);
    expect(r.draught).toBeCloseTo(5, 3);
    expect(r.centreOfBuoyancy![2]).toBeCloseTo((-4 * 5) / (3 * Math.PI), 2);
  });

  it("reports a body that sinks, with the missing volume", () => {
    const r = findWaterline(box(1, 1, 1), "z", 4);
    expect(r).toMatchObject({ floats: false });
    expect(r.missingVolume).toBeCloseTo(3, 6);
    expect(() => findWaterline(box(1, 1, 1), "z", 0)).toThrow("positive");
  });

  it("tells an inner void from a second body", () => {
    const join = (a: WeldedMesh, b: WeldedMesh): WeldedMesh => ({
      positions: new Float32Array([...a.positions, ...b.positions]),
      indices: new Uint32Array([...a.indices, ...[...b.indices].map((i) => i + a.positions.length / 3)]),
    });
    expect(shellVolumes(join(box(4, 4, 4), box(1, 1, 1, [1, 1, 1], true))).some((v) => v < 0)).toBe(true);
    expect(shellVolumes(join(box(1, 1, 1), box(1, 1, 1, [5, 0, 0]))).every((v) => v > 0)).toBe(true);
  });
});
