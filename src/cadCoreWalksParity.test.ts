/**
 * Parity for the `cad-core` edge-walk kernels (the Rust/WASM core, phase 2): the
 * flood fills behind `coplanarFacets`, `growRegion`, `segmentFacets` and
 * `silhouetteEdges`. The TypeScript twins are the oracle; every WASM result
 * must be identical. Skipped when `src/wasm/cad-core/` is absent.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { loadCadCore } from "./cadCoreWasm";
import { weldTriangleSoupTs } from "./meshComponents";
import { parseStlTs } from "./stlParser";
import { parseObj } from "./objParser";
import { parsePly } from "./plyParser";
import { coplanarFacetsTs, coplanarFacetsWasm, type FacetNormals } from "./draftAnalysis";
import { growRegionTs, growRegionWasm } from "./meshRegionGrow";
import { segmentFacetsTs, segmentFacetsWasm, triangleNormals } from "./meshFacetMerge";
import { silhouetteEdgesTs, silhouetteEdgesWasm } from "./silhouetteEdges";
import { triangleNormals as f32Normals } from "./silhouetteEdges";
import { hiddenLineDrawing, hiddenLineDrawingTs, hiddenLineDrawingWasm, type HiddenLineOptions, type ScreenBasis } from "./hiddenLineRemoval";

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

function files(dir: string, ext: string): string[] {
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
const fixtureMeshes = (): Mesh[] => [
  ...files("examples", ".stl").map((f) => ({ name: path.basename(f), ...weldTriangleSoupTs(parseStlTs(fs.readFileSync(f))) })),
  ...files("examples", ".obj").map((f) => ({ name: path.basename(f), ...parseObj(fs.readFileSync(f)) })),
  ...files("examples", ".ply").map((f) => ({ name: path.basename(f), ...parsePly(fs.readFileSync(f)) })),
];

/** Random small meshes on a coarse lattice: shared edges, repeated and degenerate triangles, non-manifold fans. */
function fuzzMesh(r: () => number): Mesh {
  const vertices = 3 + Math.floor(r() * 30);
  const tris = 1 + Math.floor(r() * 120);
  const positions = new Float32Array(vertices * 3).map(() => Math.floor(r() * 4) * 0.5);
  const indices = new Uint32Array(tris * 3).map(() => Math.floor(r() * vertices));
  return { name: "fuzz", positions, indices };
}

/** A fuzz mesh whose normals mostly agree, so angle gates actually pass and fail. */
function planarish(r: () => number): Mesh {
  const n = 2 + Math.floor(r() * 9);
  const positions: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(i, j, r() < 0.2 ? Math.floor(r() * 3) * 0.25 : 0);
  const indices: number[] = [];
  const id = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      indices.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
    }
  return { name: "planarish", positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** One normal per triangle as columns; null is a degenerate triangle. */
function columns(normals: Array<[number, number, number] | null>): FacetNormals {
  const out = { valid: new Uint8Array(normals.length), n: new Float64Array(normals.length * 3) };
  normals.forEach((v, t) => {
    if (!v) return;
    out.valid[t] = 1;
    out.n.set(v, t * 3);
  });
  return out;
}

describe.skipIf(!mod)("cad-core parity: edge walks", { timeout: 180_000 }, () => {
  it("coplanarFacets matches on fixtures and fuzz, with null normals and NaN normals", () => {
    const r = rng(1);
    const cases = [...fixtureMeshes(), ...Array.from({ length: 150 }, () => (r() < 0.5 ? fuzzMesh(r) : planarish(r)))];
    for (const m of cases) {
      const nTri = m.indices.length / 3;
      const normals = columns(Array.from({ length: nTri }, (): [number, number, number] | null => {
        const x = r();
        if (x < 0.1) return null;
        if (x < 0.13) return [NaN, 0, 1];
        const a = Math.floor(r() * 4) * 0.1;
        const v: [number, number, number] = [Math.sin(a), 0, Math.cos(a)];
        return v;
      }));
      expect(coplanarFacetsWasm(mod!, m, normals), m.name).toEqual(coplanarFacetsTs(m, normals));
    }
  });

  it("coplanarFacets honours the >= gate on an exact tie (dot equal to cos of the tolerance)", () => {
    const RAD = Math.PI / 180;
    // Two triangles sharing edge 0-2; normal 1 is tilted by exactly the tolerance, so dot === cosTol.
    const mesh = { positions: new Float32Array(12), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) };
    for (const deg of [0.5, 1, 2, 3]) {
      const a = deg * RAD;
      const normals = columns([[0, 0, 1], [Math.sin(a), 0, Math.cos(a)]]);
      expect(coplanarFacetsWasm(mod!, mesh, normals), `${deg} deg`).toEqual(coplanarFacetsTs(mesh, normals));
    }
    const tie = columns([[0, 0, 1], [Math.sin(RAD), 0, Math.cos(RAD)]]);
    expect(coplanarFacetsTs(mesh, tie)).toEqual(["facet-0", "facet-0"]); // pins that this input really is a tie that passes
  });

  it("segmentFacets honours the < gate on an exact tie, and on the angles one ulp either side", () => {
    // Triangle 0: normal +z. Triangle 1 hinged on the x edge with apex (0,3,4): unit normal (0,-0.8,0.6), dot with +z = 0.6.
    const mesh = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 3, 4]), indices: new Uint32Array([0, 1, 2, 0, 1, 3]) };
    const triangles = [0, 1];
    const normals = triangleNormals(mesh, triangles);
    const tieCos = 0.6;
    // Find angleDeg whose cos((deg*PI)/180) is bit-identical to 0.6 by walking ulps from acos(0.6).
    const buf = new Float64Array(1), bits = new BigInt64Array(buf.buffer);
    buf[0] = (Math.acos(tieCos) * 180) / Math.PI;
    const base = bits[0];
    const found: number[] = [];
    for (let k = -200n; k <= 200n; k++) {
      bits[0] = base + k;
      if (Math.cos((buf[0] * Math.PI) / 180) === tieCos) found.push(buf[0]);
    }
    expect(found.length).toBeGreaterThan(0);
    for (const deg of found) {
      bits[0] = BigInt.asIntN(64, new BigInt64Array(new Float64Array([deg]).buffer)[0]);
      for (const d of [deg, Math.fround(deg), deg * (1 + 1e-15), deg * (1 - 1e-15)]) {
        const ts = segmentFacetsTs(mesh, triangles, normals, d);
        expect(segmentFacetsWasm(mod!, mesh, triangles, d), `${d} deg`).toEqual(ts);
      }
      // On the tie the TS merges (dot < cosTol is false), so both triangles are one facet.
      expect(segmentFacetsTs(mesh, triangles, normals, deg)).toEqual([[0, 1]]);
    }
  });

  it("growRegion matches for every seed, angle and cap, including NaN-normal (degenerate) neighbours", () => {
    const r = rng(2);
    const cases = [...fixtureMeshes(), ...Array.from({ length: 150 }, () => (r() < 0.5 ? fuzzMesh(r) : planarish(r)))];
    for (const m of cases) {
      const nTri = m.indices.length / 3;
      const normals = f32Normals(m.positions, m.indices);
      void normals;
      for (let k = 0; k < 4; k++) {
        const seed = Math.floor(r() * nTri);
        const cosTol = Math.cos((Math.floor(r() * 90) * Math.PI) / 180);
        const max = [0, 1, 3, 1000, Infinity][Math.floor(r() * 5)];
        expect(growRegionWasm(mod!, m.positions, m.indices, seed, cosTol, max), `${m.name} seed ${seed}`).toEqual(growRegionTs(m.positions, m.indices, seed, cosTol, max));
      }
    }
  });

  it("segmentFacets matches on subsets with duplicates and degenerate triangles", () => {
    const r = rng(3);
    const cases = [...fixtureMeshes(), ...Array.from({ length: 150 }, () => (r() < 0.5 ? fuzzMesh(r) : planarish(r)))];
    for (const m of cases) {
      const nTri = m.indices.length / 3;
      const picks = [Array.from({ length: nTri }, (_, t) => t), Array.from({ length: Math.floor(r() * nTri * 1.5) }, () => Math.floor(r() * nTri))];
      for (const triangles of picks) {
        const angle = [1, 5, 30, 89][Math.floor(r() * 4)];
        const normals = triangleNormals(m, triangles);
        expect(segmentFacetsWasm(mod!, m, triangles, angle), m.name).toEqual(segmentFacetsTs(m, triangles, normals, angle));
      }
    }
  });

  it("silhouetteEdges matches on fixtures and fuzz for several view directions", () => {
    const r = rng(4);
    const cases = [...fixtureMeshes(), ...Array.from({ length: 200 }, () => (r() < 0.5 ? fuzzMesh(r) : planarish(r)))];
    for (const m of cases) {
      for (const d of [[0, 0, 1], [0, 0, -1], [0.3, 0.5, 0.8], [1, 0, 0], [r() - 0.5, r() - 0.5, r() - 0.5]] as const)
        expect(silhouetteEdgesWasm(mod!, m.positions, m.indices, d), m.name).toEqual(silhouetteEdgesTs(m.positions, m.indices, d));
    }
  });
});

describe.skipIf(!mod)("cad-core parity: hiddenLineDrawing", { timeout: 180_000 }, () => {
  /** An orthonormal screen basis looking along `f`. */
  const view = (f: number[]): ScreenBasis => {
    const unit = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l) as [number, number, number]; };
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const forward = unit(f);
    const right = unit(cross(Math.abs(forward[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], forward));
    return { right, up: unit(cross(forward, right)), forward };
  };
  const axes = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, -1, 0]].map(view);
  const check = (m: Mesh, triangleFace: Uint32Array | undefined, basis: ScreenBasis, options: HiddenLineOptions, label: string) => {
    const mesh = { positions: m.positions, indices: m.indices, triangleFace };
    const ts = hiddenLineDrawingTs(mesh, basis, options);
    expect(hiddenLineDrawingWasm(mod!, mesh, basis, options), label).toEqual(ts);
    const slice = { ...options, slice: { part: 1, parts: 3 } };
    expect(hiddenLineDrawingWasm(mod!, mesh, basis, slice), `${label}, slice`).toEqual(hiddenLineDrawingTs(mesh, basis, slice));
    return ts;
  };

  it("matches on fixtures for axis, isometric and random views, with and without face ids", () => {
    const r = rng(60);
    let hidden = 0;
    for (const m of fixtureMeshes().filter((f) => f.indices.length < 60_000)) {
      const faces = new Uint32Array(m.indices.length / 3).map((_, t) => Math.floor(t / 7) % 5);
      for (const basis of [...axes, view([1, 1, 1]), view([r() - 0.5, r() - 0.5, r() - 0.5])]) {
        hidden += check(m, undefined, basis, {}, m.name).hidden.length;
        check(m, faces, basis, { tangentAngleDeg: r() * 20 }, `${m.name} faces`);
      }
    }
    expect(hidden).toBeGreaterThan(0);
  });

  it("matches on fuzz: crossing sheets, degenerate and non-manifold triangles, NaN vertices, explicit epsilons", () => {
    const r = rng(61);
    let split = 0, warned = 0;
    for (let n = 0; n < 400; n++) {
      const m = n % 2 ? fuzzMesh(r) : planarish(r);
      if (n % 3 === 0) for (let i = 0; i < m.positions.length; i++) m.positions[i] += r();
      if (n % 5 === 0) m.positions[Math.floor(r() * m.positions.length)] = r() < 0.5 ? NaN : Infinity;
      const options: HiddenLineOptions = { creaseAngleDeg: n % 4 === 0 ? 0 : r() * 90, depthEpsilon: [undefined, 0, 1e-3][n % 3] };
      const basis = n % 7 < 4 ? axes[n % 7] : view([r() - 0.5, r() - 0.5, r() - 0.5]);
      const ts = check(m, n % 6 === 0 ? new Uint32Array(m.indices.length / 3).map(() => Math.floor(r() * 3)) : undefined, basis, options, `case ${n}`);
      if (ts.visible.length && ts.hidden.length) split++;
      warned += ts.warnings.length;
    }
    expect(split).toBeGreaterThan(50);
    expect(warned).toBeGreaterThan(20);
  });

  it("matches when huge triangles go to the oversized list and long edges cross many grid cells", () => {
    const r = rng(62);
    for (let n = 0; n < 10; n++) {
      const positions: number[] = [], indices: number[] = [];
      const add = (...p: number[]) => { indices.push(positions.length / 3, positions.length / 3 + 1, positions.length / 3 + 2); positions.push(...p); };
      for (let t = 0; t < 1500; t++) {
        const [x, y, z] = [r() * 100, r() * 100, r() * 10];
        add(x, y, z, x + r() * 3, y, z + r(), x, y + r() * 3, z);
      }
      for (let k = 0; k < 4; k++) add(0, 0, r() * 10, 100, r() * 20, r() * 10, r() * 20, 100, r() * 10);
      const m = { name: "slabs", positions: new Float32Array(positions), indices: new Uint32Array(indices) };
      expect(check(m, undefined, n % 2 ? axes[0] : view([0.1, 0.2, 1]), {}, `slabs ${n}`).hidden.length).toBeGreaterThan(0);
    }
  });

  it("agrees with the TypeScript when float32 normals overflow", () => {
    const r = rng(63);
    for (let n = 0; n < 60; n++) {
      const m = fuzzMesh(r);
      for (let i = 0; i < m.positions.length; i++) m.positions[i] = (r() - 0.5) * 10 ** (19 + (n % 19));
      check(m, undefined, view([r(), r(), 1]), {}, `overflow ${n}`);
    }
  });

  it("dispatches from 5,000 triangles and leaves out-of-range indices to the TypeScript", () => {
    const n = 60;
    const positions: number[] = [], indices: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(i, j, Math.sin(i * 0.9) * Math.cos(j * 0.7) * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
    const mesh = { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
    const basis = view([1, 0.4, 0.3]);
    expect(hiddenLineDrawing(mesh, basis)).toEqual(hiddenLineDrawingTs(mesh, basis));
    mesh.indices[5] = 1e6;
    expect(hiddenLineDrawing(mesh, basis)).toEqual(hiddenLineDrawingTs(mesh, basis));
  });
});
