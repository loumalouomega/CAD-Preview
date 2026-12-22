import { describe, it, expect } from "vitest";
import { Vec3Interner } from "./vec3Interner";

describe("Vec3Interner", () => {
  it("numbers triples exactly as a string-keyed Map does, across growth", () => {
    // A small pool of awkward values collides often; the random tail forces the table to grow.
    const pool = [0, -0, NaN, Infinity, -Infinity, 1, -1, 0.1, 0.1 + Number.EPSILON, 1e-300, 1e300, 2 ** 40, 3];
    let s = 5;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const pick = () => (r() < 0.8 ? pool[Math.floor(r() * pool.length)] : Math.round(r() * 1000) / 8);
    for (const expected of [0, 5000]) {
      const interner = new Vec3Interner(expected);
      const map = new Map<string, number>();
      for (let i = 0; i < 20_000; i++) {
        const [x, y, z] = [pick(), pick(), pick()];
        const key = `${x},${y},${z}`;
        if (!map.has(key)) map.set(key, map.size);
        expect(interner.id(x, y, z)).toBe(map.get(key));
      }
      expect(interner.size).toBe(map.size);
      expect(map.size).toBeGreaterThan(3000);
    }
  });

  it("keeps a regular lattice fast (no probe clustering on rounded coordinates)", () => {
    const interner = new Vec3Interner();
    const n = 60;
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) interner.id(i * 1024, j * 1024, k * 1024);
    expect(interner.size).toBe(n ** 3);
  });
});
