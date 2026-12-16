/** Parity: the Rust `canon_facets` kernel vs the TypeScript `segmentCoplanarFacets` (the Rust/WASM core). */
import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { loadCadCore } from "../cadCoreWasm";
import { segmentCoplanarFacetsTs, segmentCoplanarFacetsWasm, segmentCoplanarFacets } from "./meshFacets";

const mod = loadCadCore();

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function check(name: string, g: THREE.BufferGeometry, angle: number, region?: ArrayLike<number>) {
  expect(segmentCoplanarFacetsWasm(mod!, g, angle, region), name).toEqual(segmentCoplanarFacetsTs(g, angle, region));
}

describe.skipIf(!mod)("cad-core parity: segmentCoplanarFacets", { timeout: 120_000 }, () => {
  it("matches on primitives, indexed and non-indexed, over several tolerances", () => {
    const geos: Array<[string, THREE.BufferGeometry]> = [
      ["box", new THREE.BoxGeometry(1, 2, 3)],
      ["box segs", new THREE.BoxGeometry(1, 1, 1, 3, 3, 3)],
      ["sphere", new THREE.SphereGeometry(1, 24, 16)],
      ["torus", new THREE.TorusGeometry(2, 0.5, 12, 24)],
      ["cylinder", new THREE.CylinderGeometry(1, 1, 2, 16)],
      ["sphere soup", new THREE.SphereGeometry(1, 12, 8).toNonIndexed()],
      ["box soup", new THREE.BoxGeometry(1, 1, 1, 2, 2, 2).toNonIndexed()],
    ];
    for (const [name, g] of geos) for (const angle of [0, 1, 15, 45, 90]) check(`${name} @${angle}`, g, angle);
  });

  it("matches with a triangleRegion gate (including NaN values and coincident vertices)", () => {
    const g = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4).toNonIndexed();
    const n = g.getAttribute("position").count / 3;
    const r = rng(5);
    check("region halves", g, 15, Int32Array.from({ length: n }, (_, t) => (t < n / 2 ? 0 : 1)));
    check("region random", g, 15, Int32Array.from({ length: n }, () => Math.floor(r() * 3)));
    check("region nan", g, 15, Float64Array.from({ length: n }, (_, t) => (t % 7 === 0 ? NaN : t % 2)));
  });

  it("matches on fuzzed soups with degenerate triangles, -0 and shared vertices", () => {
    const r = rng(9);
    for (let n = 0; n < 60; n++) {
      const tris = 5 + Math.floor(r() * 80);
      const pts: number[] = [];
      const pool = Array.from({ length: 12 }, () => [Math.round(r() * 4) / 2 - 1, Math.round(r() * 4) / 2 - 1, r() < 0.3 ? -0 : Math.round(r() * 2) / 2]);
      for (let t = 0; t < tris * 3; t++) pts.push(...pool[Math.floor(r() * pool.length)]);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
      check(`fuzz ${n}`, g, [0, 5, 30, 89][n % 4]);
    }
  });

  it("falls back to TypeScript for an index past the vertex count", () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    g.setIndex([0, 1, 2, 0, 1, 7]);
    expect(segmentCoplanarFacetsWasm(mod!, g)).toEqual(segmentCoplanarFacetsTs(g));
  });

  it("dispatches above the work threshold with the same ids", () => {
    const g = new THREE.SphereGeometry(1, 160, 100); // ~32k triangles
    expect(segmentCoplanarFacets(g)).toEqual(segmentCoplanarFacetsTs(g));
  });
});
