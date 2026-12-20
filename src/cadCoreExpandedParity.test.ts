/**
 * Parity for the expanded `cad-core` Rust/WASM kernels (the second expansion):
 * the full topology census (edge counts + degenerate faces), triangle mass
 * properties (soup and indexed), indexed bounds/area, `crossedTetFaces` and
 * `clipTrianglesToPlane`. The TypeScript twins are the oracle; every WASM
 * result must be identical, not merely close. The `*Wasm` entry points are
 * called directly with the module, so the size threshold in `cadCoreFor` does
 * not hide them. Skipped when `src/wasm/cad-core/` is absent (it is committed,
 * so CI runs it).
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { loadCadCore, cadCoreFor, CAD_CORE_MIN_WORK } from "./cadCoreWasm";
import { parseStlTs } from "./stlParser";
import { parseObj } from "./objParser";
import { parsePly } from "./plyParser";
import {
  weldTriangleSoupTs,
  connectedComponentsTs,
  boundsOfTriangles,
  boundsOfTrianglesTs,
  boundsOfTrianglesWasm,
  areaOfTriangles,
  areaOfTrianglesTs,
  areaOfTrianglesWasm,
  type WeldedMesh,
} from "./meshComponents";
import { analyzeMeshTopology, analyzeMeshTopologyTs, analyzeMeshTopologyWasm } from "./meshTopology";
import {
  triangleMassProperties,
  triangleMassPropertiesTs,
  triangleMassPropertiesWasm,
  indexedTriangleMassProperties,
  indexedTriangleMassPropertiesTs,
  indexedTriangleMassPropertiesWasm,
  type MeshMassProperties,
} from "./triangleMassProperties";
import { crossedTetFaces, crossedTetFacesTs, crossedTetFacesWasm, type CrinkleSoup } from "./crinkleCut";
import {
  clipTrianglesToPlane,
  clipTrianglesToPlaneTs,
  clipTrianglesToPlaneWasm,
  type ClippedSectionMesh,
  type SectionPlane,
} from "./drawingSection";
import type { Vec3 } from "./svgSilhouette";

const mod = loadCadCore();
const root = path.resolve(__dirname, "..");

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

function fixtures(dir: string, ext: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.toLowerCase().endsWith(ext)) out.push(p);
    }
  };
  walk(path.join(root, dir));
  return out.sort();
}

type Mesh = { name: string; positions: Float32Array; indices: Uint32Array };
const smallMeshes = (): Mesh[] => [
  ...fixtures("examples", ".stl")
    .filter((f) => !f.endsWith("large-sphere-100k.stl") && !f.endsWith("large-torus.stl"))
    .map((f) => ({ name: path.basename(f), ...weldTriangleSoupTs(parseStlTs(fs.readFileSync(f))) })),
  ...fixtures("examples", ".obj").map((f) => ({ name: path.basename(f), ...parseObj(fs.readFileSync(f)) })),
  ...fixtures("examples", ".ply").map((f) => ({ name: path.basename(f), ...parsePly(fs.readFileSync(f)) })),
];

function fuzzMesh(r: () => number, vertices = 3 + Math.floor(r() * 30), tris = 1 + Math.floor(r() * 120)): Mesh {
  const positions = new Float32Array(vertices * 3).map(() => Math.floor(r() * 5) * 0.25);
  const indices = new Uint32Array(tris * 3).map(() => Math.floor(r() * vertices));
  return { name: "fuzz", positions, indices };
}

const allTriangles = (indices: Uint32Array): number[] => Array.from({ length: Math.floor(indices.length / 3) }, (_, i) => i);

describe.skipIf(!mod)("cad-core parity: expanded topology census", { timeout: 180_000 }, () => {
  it("matches on fixtures, fuzz, degenerate triangles and out-of-range vertex ids", () => {
    const r = rng(31);
    const cases: Mesh[] = [
      ...smallMeshes(),
      ...Array.from({ length: 80 }, () => fuzzMesh(r)),
      { name: "degenerate", positions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 1]), indices: new Uint32Array([0, 1, 2, 0, 0, 0, 1, 2, 3, 1, 2, 3]) },
      { name: "out-of-range", positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2, 0, 1, 99]) },
      { name: "nan", positions: new Float32Array([0, 0, 0, NaN, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) },
    ];
    for (const m of cases) {
      const tris = allTriangles(m.indices);
      expect(analyzeMeshTopologyWasm(mod!, m.positions, m.indices, tris), m.name).toEqual(analyzeMeshTopologyTs(m.positions, m.indices, tris));
      expect(analyzeMeshTopologyWasm(mod!, m.positions, m.indices, []), m.name).toEqual(analyzeMeshTopologyTs(m.positions, m.indices, []));
      const subset = tris.filter(() => r() < 0.4);
      expect(analyzeMeshTopologyWasm(mod!, m.positions, m.indices, subset), m.name).toEqual(analyzeMeshTopologyTs(m.positions, m.indices, subset));
    }
  });
});

describe.skipIf(!mod)("cad-core parity: triangle mass properties", { timeout: 180_000 }, () => {
  it("matches on committed soups (Float32Array, Float64Array, number[]) and trailing partial coordinates", () => {
    for (const f of fixtures("examples", ".stl").filter((x) => !x.endsWith("large-sphere-100k.stl") && !x.endsWith("large-torus.stl"))) {
      const soup = parseStlTs(fs.readFileSync(f));
      const ts = triangleMassPropertiesTs(soup);
      expect(triangleMassPropertiesWasm(mod!, soup), path.basename(f)).toEqual(ts);
      expect(triangleMassPropertiesWasm(mod!, Float64Array.from(soup)), path.basename(f)).toEqual(ts);
      expect(triangleMassPropertiesWasm(mod!, Array.from(soup)), path.basename(f)).toEqual(ts);
      expect(triangleMassPropertiesWasm(mod!, soup.subarray(0, Math.max(0, soup.length - 4))), path.basename(f)).toEqual(
        triangleMassPropertiesTs(soup.subarray(0, Math.max(0, soup.length - 4)))
      );
    }
  });

  it("matches on fuzzed soups, empty geometry and rejects non-finite coordinates on both sides", () => {
    const r = rng(32);
    for (let n = 0; n < 120; n++) {
      const count = Math.floor(r() * 80);
      const soup = new Float32Array(count * 9 + (n % 9)).map(() => Math.floor(r() * 7) * 0.5);
      const f64 = Float64Array.from(soup).map((v, i) => v + ((i * 13 + n) % 11) * 1e-9);
      expect(triangleMassPropertiesWasm(mod!, soup), `case ${n}`).toEqual(triangleMassPropertiesTs(soup));
      expect(triangleMassPropertiesWasm(mod!, f64), `case ${n}`).toEqual(triangleMassPropertiesTs(f64));
      expect(triangleMassPropertiesWasm(mod!, Array.from(f64)), `case ${n}`).toEqual(triangleMassPropertiesTs(f64));
    }
    expect(() => triangleMassPropertiesWasm(mod!, [0, 0, 0, 1, 0, 0, NaN, 1, 0])).toThrow(/non-finite/i);
    expect(() => triangleMassPropertiesTs([0, 0, 0, 1, 0, 0, NaN, 1, 0])).toThrow(/non-finite/i);
    expect(() => triangleMassPropertiesWasm(mod!, [0, 0, 0, 1, 0, 0, Infinity, 1, 0])).toThrow(/non-finite/i);
  });

  it("matches on every indexed fixture state (whole mesh, components and arbitrary subsets)", () => {
    for (const m of smallMeshes()) {
      const tsAll = indexedTriangleMassPropertiesTs(m.positions, m.indices, undefined);
      expect(indexedTriangleMassPropertiesWasm(mod!, m.positions, m.indices, undefined), m.name).toEqual(tsAll);
      expect(indexedTriangleMassPropertiesTs(m.positions, m.indices, []), m.name).toEqual(indexedTriangleMassPropertiesWasm(mod!, m.positions, m.indices, []));
      const comps = connectedComponentsTs(m.indices);
      for (const comp of comps) {
        expect(indexedTriangleMassPropertiesWasm(mod!, m.positions, m.indices, comp), m.name).toEqual(indexedTriangleMassPropertiesTs(m.positions, m.indices, comp));
      }
      const reversed = allTriangles(m.indices).reverse();
      expect(indexedTriangleMassPropertiesWasm(mod!, m.positions, m.indices, reversed), m.name).toEqual(
        indexedTriangleMassPropertiesTs(m.positions, m.indices, reversed)
      );
    }
  });

  it("matches on fuzzed indexed subsets and degrades malformed/non-finite inputs to the TS error", () => {
    const r = rng(33);
    for (let n = 0; n < 60; n++) {
      const mesh = fuzzMesh(r);
      const tris = allTriangles(mesh.indices);
      const subset = tris.filter(() => r() < 0.6);
      expect(indexedTriangleMassPropertiesWasm(mod!, mesh.positions, mesh.indices, subset), `case ${n}`).toEqual(
        indexedTriangleMassPropertiesTs(mesh.positions, mesh.indices, subset)
      );
    }
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, NaN, 0, 0]);
    const indices = new Uint32Array([0, 1, 3]);
    expect(() => indexedTriangleMassPropertiesWasm(mod!, positions, indices, undefined)).toThrow(/non-finite/i);
    expect(() => indexedTriangleMassPropertiesWasm(mod!, positions, indices, [3])).toThrow(/non-finite/i);
    expect(() => indexedTriangleMassPropertiesTs(positions, indices, undefined)).toThrow(/non-finite/i);
  });
});

describe.skipIf(!mod)("cad-core parity: indexed bounds and area", { timeout: 180_000 }, () => {
  it("matches on fixtures, fuzz, subsets, duplicates and out-of-range vertex ids", () => {
    const r = rng(34);
    const cases: Mesh[] = [
      ...smallMeshes(),
      ...Array.from({ length: 80 }, () => fuzzMesh(r)),
      { name: "out-of-range", positions: new Float32Array([0, 0, 0, 1, 0, 0]), indices: new Uint32Array([0, 1, 99, 0, 1, 2]) },
    ];
    for (const m of cases) {
      const tris = allTriangles(m.indices);
      expect(boundsOfTrianglesWasm(mod!, m.positions, m.indices, tris), m.name).toEqual(boundsOfTrianglesTs(m.positions, m.indices, tris));
      expect(areaOfTrianglesWasm(mod!, m.positions, m.indices, tris), m.name).toEqual(areaOfTrianglesTs(m.positions, m.indices, tris));
      const subset = tris.filter(() => r() < 0.5);
      expect(boundsOfTrianglesWasm(mod!, m.positions, m.indices, subset), m.name).toEqual(boundsOfTrianglesTs(m.positions, m.indices, subset));
      expect(areaOfTrianglesWasm(mod!, m.positions, m.indices, subset), m.name).toEqual(areaOfTrianglesTs(m.positions, m.indices, subset));
    }
    const emptyPositions = new Float32Array([0, 0, 0]);
    const emptyIndices = new Uint32Array([0, 0, 0]);
    expect(boundsOfTrianglesWasm(mod!, emptyPositions, emptyIndices, [])).toBeUndefined();
    expect(boundsOfTrianglesTs(emptyPositions, emptyIndices, [])).toBeUndefined();
    expect(areaOfTrianglesWasm(mod!, emptyPositions, emptyIndices, [])).toBe(0);
    expect(areaOfTrianglesTs(emptyPositions, emptyIndices, [])).toBe(0);
  });
});

describe.skipIf(!mod)("cad-core parity: crossedTetFaces", { timeout: 120_000 }, () => {
  function gridTets(n: number): { positions: Float32Array; tets: Uint32Array; qualities: Float32Array } {
    const positions = new Float32Array((n + 1) * (n + 1) * (n + 1) * 3);
    let o = 0;
    for (let k = 0; k <= n; k++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      positions[o++] = i * 0.1; positions[o++] = j * 0.1; positions[o++] = k * 0.1;
    }
    const id = (i: number, j: number, k: number) => i + (n + 1) * (j + (n + 1) * k);
    const tets = new Uint32Array(n * n * n * 6 * 4);
    let t = 0;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const c = [id(i,j,k), id(i+1,j,k), id(i+1,j+1,k), id(i,j+1,k), id(i,j,k+1), id(i+1,j,k+1), id(i+1,j+1,k+1), id(i,j+1,k+1)];
      for (const tet of [[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]]) for (const v of tet) tets[t++] = c[v];
    }
    const qualities = new Float32Array(tets.length / 4).map((_, i) => (i % 97) / 97);
    return { positions, tets, qualities };
  }

  it("matches on grid tets, fixture tets, planes through vertices, missing/partial qualities and misses", () => {
    const { positions, tets, qualities } = gridTets(8);
    const planes: Array<[[number, number, number], [number, number, number]]> = [
      [[2, 2, 0.2], [0.001, 0.001, 1]],
      [[0.4, 0.4, 0.4], [1, 0, 0]],
      [[0, 0, -5], [0, 0, 1]],
      [[0, 0, 0.8], [0, 0, 0]],
    ];
    for (const [p, n] of planes) {
      for (const q of [qualities, undefined, new Float32Array(0), qualities.subarray(0, 10)]) {
        expect(crossedTetFacesWasm(mod!, positions, tets, q, p, n), JSON.stringify([p, n])).toEqual(
          crossedTetFacesTs(positions, tets, q, p, n)
        );
      }
    }
  });

  it("matches on fuzzed tets and falls back to TypeScript for an out-of-range vertex id", () => {
    const r = rng(35);
    for (let n = 0; n < 50; n++) {
      const vertices = 4 + Math.floor(r() * 20);
      const positions = new Float32Array(vertices * 3).map(() => r() * 4 - 2);
      const tets = new Uint32Array((1 + Math.floor(r() * 40)) * 4).map(() => Math.floor(r() * vertices));
      const q = r() < 0.5 ? undefined : new Float32Array(tets.length / 4).map(() => r());
      const p: [number, number, number] = [r() * 4 - 2, r() * 4 - 2, r() * 4 - 2];
      const dir: [number, number, number] = [r() - 0.5, r() - 0.5, r() - 0.5];
      expect(crossedTetFacesWasm(mod!, positions, tets, q, p, dir), `case ${n}`).toEqual(crossedTetFacesTs(positions, tets, q, p, dir));
    }
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const badTets = new Uint32Array([0, 1, 2, 99]);
    expect(mod!.crossedTetFaces!(positions, badTets, new Float32Array(0), false, 0, 0, 0, 0, 0, 1)).toBeUndefined();
    expect(crossedTetFacesWasm(mod!, positions, badTets, undefined, [0, 0, 0], [0, 0, 1])).toEqual(
      crossedTetFacesTs(positions, badTets, undefined, [0, 0, 0], [0, 0, 1])
    );
  });
});

describe.skipIf(!mod)("cad-core parity: clipTrianglesToPlane", { timeout: 180_000 }, () => {
  const CUBE_POS = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
  const CUBE_IDX = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);

  it("matches on the cube with default/flipped planes, triangle face ids and zero-normal refusal", () => {
    const faces = Uint32Array.from({ length: 12 }, (_, i) => i);
    for (const face of [undefined, faces, new Uint32Array(0), faces.subarray(0, 4)] as const) {
      for (const plane of [
        { origin: [0, 0.5, 0], normal: [0, 1, 0] },
        { origin: [0, 0.5, 0], normal: [0, 1, 0], flip: true },
        { origin: [0.3, 0.3, 0.3], normal: [1, 2, 3] },
        { origin: [5, 0, 0], normal: [1, 0, 0] },
      ] as SectionPlane[]) {
        const ts = clipTrianglesToPlaneTs(CUBE_POS, CUBE_IDX, face, plane);
        const wasm = clipTrianglesToPlaneWasm(mod!, CUBE_POS, CUBE_IDX, face, plane);
        expect(wasm).toEqual(ts);
      }
    }
    expect(() => clipTrianglesToPlaneWasm(mod!, CUBE_POS, CUBE_IDX, undefined, { origin: [0, 0, 0], normal: [0, 0, 0] })).toThrow(/non-zero normal/i);
  });

  it("matches on fuzzed meshes and planes, including coplanar, miss and flipped cuts", () => {
    const r = rng(36);
    for (let n = 0; n < 80; n++) {
      const mesh = fuzzMesh(r);
      const faces = r() < 0.5 ? undefined : new Uint32Array(Math.floor(mesh.indices.length / 3)).map(() => Math.floor(r() * 1e6));
      const origin: Vec3 = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
      let normal: Vec3 = [r() - 0.5, r() - 0.5, r() - 0.5];
      if (n % 17 === 0) normal = [0, 0, 0];
      if (Math.hypot(...normal) < 1e-9) normal = [0, 0, 1];
      const plane: SectionPlane = { origin, normal, flip: n % 3 === 0 };
      const ts = clipTrianglesToPlaneTs(mesh.positions, mesh.indices, faces, plane);
      const wasm = clipTrianglesToPlaneWasm(mod!, mesh.positions, mesh.indices, faces, plane);
      expect(wasm, `case ${n}`).toEqual(ts);
    }
  });
});

describe.skipIf(!mod)("cad-core dispatch: expanded kernels on large inputs", { timeout: 180_000 }, () => {
  it("public entry points dispatch to WASM above the threshold with identical results", () => {
    expect(cadCoreFor(CAD_CORE_MIN_WORK)).toBe(mod);
    const bytes = fs.readFileSync(path.join(root, "examples/STL/large-sphere-100k.stl"));
    const soup = parseStlTs(bytes);
    const mesh: WeldedMesh = weldTriangleSoupTs(soup);
    const all = allTriangles(mesh.indices);
    expect(all.length).toBeGreaterThanOrEqual(CAD_CORE_MIN_WORK);

    expect(analyzeMeshTopology(mesh.positions, mesh.indices, all)).toEqual(analyzeMeshTopologyTs(mesh.positions, mesh.indices, all));
    expect(boundsOfTriangles(mesh.positions, mesh.indices, all)).toEqual(boundsOfTrianglesTs(mesh.positions, mesh.indices, all));
    expect(areaOfTriangles(mesh.positions, mesh.indices, all)).toEqual(areaOfTrianglesTs(mesh.positions, mesh.indices, all));
    expect(triangleMassProperties(soup)).toEqual(triangleMassPropertiesTs(soup));
    expect(indexedTriangleMassProperties(mesh.positions, mesh.indices, undefined)).toEqual(indexedTriangleMassPropertiesTs(mesh.positions, mesh.indices, undefined));

    const plane: SectionPlane = { origin: [0, 0, 0], normal: [0.2, 0.3, 1] };
    expect(clipTrianglesToPlane(mesh.positions, mesh.indices, undefined, plane)).toEqual(clipTrianglesToPlaneTs(mesh.positions, mesh.indices, undefined, plane));

    const n = 20;
    const positions = new Float32Array((n + 1) * (n + 1) * (n + 1) * 3);
    let o = 0;
    for (let k = 0; k <= n; k++) for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      positions[o++] = i * 0.1; positions[o++] = j * 0.1; positions[o++] = k * 0.1;
    }
    const id = (i: number, j: number, k: number) => i + (n + 1) * (j + (n + 1) * k);
    const tets = new Uint32Array(n * n * n * 6 * 4);
    let t = 0;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const c = [id(i,j,k), id(i+1,j,k), id(i+1,j+1,k), id(i,j+1,k), id(i,j,k+1), id(i+1,j,k+1), id(i+1,j+1,k+1), id(i,j+1,k+1)];
      for (const tet of [[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]]) for (const v of tet) tets[t++] = c[v];
    }
    const q = new Float32Array(tets.length / 4).map((_, i) => (i % 97) / 97);
    expect(tets.length / 4).toBeGreaterThanOrEqual(CAD_CORE_MIN_WORK);
    const crinkle: CrinkleSoup = crossedTetFaces(positions, tets, q, [2, 2, 0.2], [0.001, 0.001, 1]);
    expect(crinkle).toEqual(crossedTetFacesTs(positions, tets, q, [2, 2, 0.2], [0.001, 0.001, 1]));
  });
});
