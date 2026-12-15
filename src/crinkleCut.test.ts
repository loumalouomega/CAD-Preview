import { describe, expect, it } from "vitest";
import { crossedTetFaces } from "./crinkleCut";

/** Two tets sharing the face (0,1,2): apexes 3 (below z=0) and 4 (above). */
function fixture() {
  const positions = new Float32Array([
    0, 0, 0, // 0
    1, 0, 0, // 1
    0, 1, 0, // 2
    0, 0, -1, // 3 below
    0, 0, 1, // 4 above
    5, 5, 5, // 5 far away (tet 2 below, entirely above any z=0-ish plane near origin... used for the miss case)
    6, 5, 5,
    5, 6, 5,
    5, 5, 6,
  ]);
  const tetIndices = new Uint32Array([
    0, 1, 2, 3,
    0, 1, 2, 4,
    5, 6, 7, 8,
  ]);
  return { positions, tetIndices };
}

describe("crossedTetFaces", () => {
  it("selects both tets straddling z=0, dedupes the shared face, carries qualities", () => {
    const { positions, tetIndices } = fixture();
    const qualities = new Float32Array([0.3, 0.7, 0.9]);
    const out = crossedTetFaces(positions, tetIndices, qualities, [0, 0, 0], [0, 0, 1]);
    expect(out.crossed).toBe(2);
    // 4 + 4 faces minus the shared (0,1,2) = 7 faces = 21 corners.
    expect(out.soup.length).toBe(7 * 9);
    expect(out.values.length).toBe(7 * 3);
    // The shared face appears once, with the FIRST tet's quality (0.3).
    const sharedIdx: number[] = [];
    for (let f = 0; f < 7; f++) {
      const face = [0, 1, 2].map((k) => out.soup[f * 9 + k * 3 + 2]);
      if (face.every((z) => z === 0)) sharedIdx.push(f);
    }
    expect(sharedIdx).toHaveLength(1);
    expect(out.values[sharedIdx[0] * 3]).toBeCloseTo(0.3, 6);
  });

  it("selects nothing when the plane misses every tet", () => {
    const { positions, tetIndices } = fixture();
    const out = crossedTetFaces(positions, tetIndices, undefined, [0, 0, -5], [0, 0, 1]);
    expect(out.crossed).toBe(0);
    expect(out.soup.length).toBe(0);
  });

  it("a plane through vertices counts as crossed (min<=0<=max)", () => {
    const { positions, tetIndices } = fixture();
    // Plane z=-1 touches tet0 exactly at its apex; tet1 (z>=0) misses.
    const out = crossedTetFaces(positions, tetIndices, undefined, [0, 0, -1], [0, 0, 1]);
    expect(out.crossed).toBe(1);
  });

  it("values default to 0 without qualities", () => {
    const { positions, tetIndices } = fixture();
    const out = crossedTetFaces(positions, tetIndices, undefined, [0, 0, 0], [0, 0, 1]);
    expect(out.values.every((v) => v === 0)).toBe(true);
  });
});
