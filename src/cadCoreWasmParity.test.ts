/**
 * Parity between the `cad-core` Rust/WASM kernels and their TypeScript twins
 * (the Rust/WASM core). The TS functions are the oracle: every WASM result must be
 * identical, not merely close. The `*Wasm` entry points are called directly
 * with the module, so the size threshold in `cadCoreFor` does not hide them.
 * Skipped when `src/wasm/cad-core/` is absent (it is committed, so CI runs it).
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { loadCadCore, cadCoreFor, CAD_CORE_MIN_WORK, wasmOrFallback, isCadCoreFault } from "./cadCoreWasm";
import { parseStl, parseStlTs } from "./stlParser";
import {
  weldTriangleSoup,
  weldTriangleSoupTs,
  weldTriangleSoupWasm,
  connectedComponents,
  connectedComponentsTs,
  connectedComponentsWasm,
} from "./meshComponents";
import { analyzeMeshTopologyTs, analyzeMeshTopologyWasm } from "./meshTopology";
import { measureDeviation, measureDeviationTs, measureDeviationWasm, type DeviationSurface } from "./meshDeviation";
import { silhouetteEdgesTs, silhouetteEdgesWasm } from "./silhouetteEdges";
import { parseObj } from "./objParser";
import { parsePly } from "./plyParser";

const mod = loadCadCore();
const root = path.resolve(__dirname, "..");

/** Deterministic PRNG (mulberry32) so a failing fuzz case reproduces. */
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

/** Re-emits a soup as ASCII STL text with the numbers spelled by `fmt`. */
function asciiStl(soup: Float32Array, fmt: (v: number) => string = String): Uint8Array {
  const lines = ["solid t"];
  for (let t = 0; t < soup.length / 9; t++) {
    lines.push(" facet normal 0 0 0", "  outer loop");
    for (let k = 0; k < 3; k++) lines.push(`   vertex ${fmt(soup[t * 9 + k * 3])} ${fmt(soup[t * 9 + k * 3 + 1])} ${fmt(soup[t * 9 + k * 3 + 2])}`);
    lines.push("  endloop", " endfacet");
  }
  lines.push("endsolid t");
  return Buffer.from(lines.join("\n"), "latin1");
}

const stlFixtures = fixtures("examples", ".stl");
const meshFixtures = (): Array<{ name: string; positions: Float32Array; indices: Uint32Array }> => [
  ...stlFixtures.map((f) => ({ name: path.basename(f), ...weldTriangleSoupTs(parseStlTs(fs.readFileSync(f))) })),
  ...fixtures("examples", ".obj").map((f) => ({ name: path.basename(f), ...parseObj(fs.readFileSync(f)) })),
  ...fixtures("examples", ".ply").map((f) => ({ name: path.basename(f), ...parsePly(fs.readFileSync(f)) })),
];

describe.skipIf(!mod)("cad-core parity: parseStl (ASCII)", { timeout: 180_000 }, () => {
  it("matches on every committed STL fixture, re-emitted as ASCII where it is binary", () => {
    expect(stlFixtures.length).toBeGreaterThan(0);
    for (const f of stlFixtures) {
      const bytes = fs.readFileSync(f);
      const soup = parseStlTs(bytes);
      for (const ascii of [bytes, asciiStl(soup), asciiStl(soup, (v) => v.toExponential()), asciiStl(soup, (v) => v.toFixed(9))]) {
        if (ascii[0] !== 0x73 /* s */ && ascii === bytes) continue; // binary original: covered by the re-emits
        expect(mod!.parseStlAscii!(ascii), f).toEqual(parseStlTs(ascii));
      }
    }
  });

  it("reproduces Number(), latin1 \\s and the regex's resumption on edge tokens", () => {
    const nbsp = " ";
    const cases = [
      "vertex 1. .5 1.e5",
      "vertex +.5 -0 -.0",
      "vertex 1e 2 3 vertex 4 5 6",
      "vertex +-1 -- . vertex 7 8 9",
      "vertex 1e400 -1e400 1e-400",
      "vertex 3.4028235677973366e38 3.4028236e38 1.401298464324817e-45",
      `vertex${nbsp}1${nbsp}2${nbsp}3`,
      "vertex\v1\f2\r3",
      "vertex\u00851 2 3 vertex 1\u00852 3",
      "vertexvertex 1 2 3",
      "vertex 1 2",
      "vertex 1 2 3x vertex 4 5 6",
      "VERTEX 1 2 3 Vertex 4 5 6 vertex 7 8 9",
      "myvertex 1 2 3",
      "vertex 00012 0.000000000000000000000000000001 123456789012345678901234567890",
      "vertex 1E5 1e+5 1E-5",
      "vertex 1.5.5 2e3e3 ++1",
      "vertex ÿ1 2 3 vertex 1 2 3ÿ",
      "vertex 1 2 3",
      "verte",
      "",
    ];
    for (const c of cases) {
      const bytes = Buffer.from(c, "latin1");
      expect(mod!.parseStlAscii!(bytes), JSON.stringify(c)).toEqual(parseStlTs(bytes));
    }
  });

  it("matches on fuzzed text over the regex's alphabet", () => {
    const alphabet = ["vertex", "vertex ", " ", "\t", "\n", " ", "\u0085", "1", "9", "0", "-", "+", ".", "e", "E", "x", "v", "ÿ"];
    const r = rng(65);
    for (let n = 0; n < 2000; n++) {
      let s = "";
      const len = 1 + Math.floor(r() * 40);
      for (let i = 0; i < len; i++) s += alphabet[Math.floor(r() * alphabet.length)];
      const bytes = Buffer.from(s, "latin1");
      expect(mod!.parseStlAscii!(bytes), JSON.stringify(s)).toEqual(parseStlTs(bytes));
    }
  });
});

describe.skipIf(!mod)("cad-core parity: weldTriangleSoup", { timeout: 180_000 }, () => {
  it("matches on every committed STL fixture at several epsilons", () => {
    for (const f of stlFixtures) {
      const soup = parseStlTs(fs.readFileSync(f));
      for (const eps of [1e-5, 1e-3, 0.37, 1, 10]) expect(weldTriangleSoupWasm(mod!, soup, eps), `${f} @ ${eps}`).toEqual(weldTriangleSoupTs(soup, eps));
    }
  });

  it("keys -0 with 0, every NaN together, infinities apart, and rounds ties toward +infinity", () => {
    const values = [0, -0, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 0.49999997, -0.49999997, NaN, Infinity, -Infinity, 1e30, -1e30, 3e38, 1e-45, -1e-45];
    const soup = new Float32Array(values.length * values.length * 9);
    let o = 0;
    for (const a of values) for (const b of values) for (let k = 0; k < 3; k++) { soup[o++] = a; soup[o++] = b; soup[o++] = k === 1 ? -a : a; }
    for (const eps of [1, 1e-5, 2, 0.1, 1e-30]) expect(weldTriangleSoupWasm(mod!, soup, eps), `eps ${eps}`).toEqual(weldTriangleSoupTs(soup, eps));
  });

  it("matches on fuzzed, heavily colliding soups (including a trailing partial triangle)", () => {
    const r = rng(9);
    for (let n = 0; n < 200; n++) {
      const tris = 1 + Math.floor(r() * 300);
      const soup = new Float32Array(tris * 9 + (n % 9));
      const grid = 1 + Math.floor(r() * 6);
      for (let i = 0; i < soup.length; i++) soup[i] = (Math.floor(r() * grid) - grid / 2) * 1e-5 * (r() < 0.5 ? 1 : 1.5) + (r() < 0.05 ? 0.5e-5 : 0);
      expect(weldTriangleSoupWasm(mod!, soup), `case ${n}`).toEqual(weldTriangleSoupTs(soup));
    }
  });
});

describe.skipIf(!mod)("cad-core parity: connectedComponents and the topology census", { timeout: 180_000 }, () => {
  it("matches on every committed mesh fixture", () => {
    for (const m of meshFixtures()) {
      const comps = connectedComponentsTs(m.indices);
      expect(connectedComponentsWasm(mod!, m.indices), m.name).toEqual(comps);
      for (const tris of [...comps, comps.flat()])
        expect(analyzeMeshTopologyWasm(mod!, m.positions, m.indices, tris), m.name).toEqual(analyzeMeshTopologyTs(m.positions, m.indices, tris));
    }
  });

  it("matches on fuzzed index buffers with degenerate, repeated and non-manifold triangles", () => {
    const r = rng(42);
    for (let n = 0; n < 300; n++) {
      const vertices = 1 + Math.floor(r() * 40);
      const tris = Math.floor(r() * 200);
      const indices = new Uint32Array(tris * 3 + (n % 3));
      for (let i = 0; i < indices.length; i++) indices[i] = Math.floor(r() * vertices);
      const positions = new Float32Array(vertices * 3).map(() => Math.floor(r() * 4) * 0.25);
      const comps = connectedComponentsTs(indices);
      expect(connectedComponentsWasm(mod!, indices), `case ${n}`).toEqual(comps);
      const subset = Array.from({ length: Math.floor(r() * tris * 1.5) }, () => Math.floor(r() * tris));
      for (const t of [subset, comps.flat()])
        expect(analyzeMeshTopologyWasm(mod!, positions, indices, t), `case ${n}`).toEqual(analyzeMeshTopologyTs(positions, indices, t));
    }
  });

  it("matches across the switch from per-vertex edge chains to the hash map (high-valence hubs)", () => {
    const r = rng(77);
    // The chain limit is 32; the hub sits at the low, middle and high end of the id range.
    for (const spokes of [30, 31, 32, 33, 34, 65, 400])
      for (const hub of [0, spokes >> 1, spokes]) {
        const rim = Array.from({ length: spokes + 1 }, (_, i) => i).filter((v) => v !== hub);
        const tris: number[][] = rim.map((v, i) => [hub, v, rim[(i + 1) % spokes]]);
        // Repeats, reversals and a second fan on the same hub edges: hits after the switch, non-manifold edges.
        for (let k = 0; k < spokes; k++) {
          const t = tris[Math.floor(r() * spokes)];
          tris.push(r() < 0.5 ? [t[1], t[0], t[2]] : [hub, t[1], rim[Math.floor(r() * spokes)]]);
        }
        tris.sort(() => r() - 0.5);
        const indices = new Uint32Array(tris.flat());
        const positions = new Float32Array((spokes + 1) * 3).map(() => r());
        const comps = connectedComponentsTs(indices);
        const label = `${spokes} spokes, hub ${hub}`;
        expect(connectedComponentsWasm(mod!, indices), label).toEqual(comps);
        expect(analyzeMeshTopologyWasm(mod!, positions, indices, comps.flat()), label).toEqual(analyzeMeshTopologyTs(positions, indices, comps.flat()));
        expect(silhouetteEdgesWasm(mod!, positions, indices, [0.2, 0.3, 0.9]), label).toEqual(silhouetteEdgesTs(positions, indices, [0.2, 0.3, 0.9]));
      }
  });

  it("keeps vertex ids past the packed-key range distinct (string-key fallback)", () => {
    const big = 2 ** 26;
    // Triangles 1 and 2 share the edge (big, big+1), both ids past 2^26.
    const indices = new Uint32Array([0, 1, big, 1, big, big + 1, big + 1, big, 7, 5, 6, 7]);
    expect(connectedComponentsTs(indices)).toEqual([[0, 1, 2], [3]]);
    expect(connectedComponentsWasm(mod!, indices)).toEqual(connectedComponentsTs(indices));
  });
});

describe.skipIf(!mod)("cad-core parity: measureDeviation", { timeout: 180_000 }, () => {
  // The 100k-triangle sphere is covered by the dispatch test; pairing it here only slows the TS oracle.
  const surfaces = (): DeviationSurface[] => meshFixtures().filter((m) => m.indices.length >= 3 && m.indices.length < 30_000);

  it("matches bit for bit on every pair of committed mesh fixtures, per corner included", () => {
    const s = surfaces();
    expect(s.length).toBeGreaterThan(3);
    for (let i = 0; i < s.length; i++)
      for (const j of [i, (i + 1) % s.length, (i + 3) % s.length]) {
        const opts = { tolerance: 0.01, samples: 500, perCorner: true };
        expect(measureDeviationWasm(mod!, s[i], s[j], opts), `${i} vs ${j}`).toEqual(measureDeviationTs(s[i], s[j], opts));
      }
  });

  it("matches when the surfaces are far apart, so the search walks many grid shells", () => {
    const m = meshFixtures().find((f) => f.name.includes("sphere") && f.indices.length < 30_000) ?? surfaces()[0];
    const base: DeviationSurface = { positions: m.positions, indices: m.indices };
    for (const [scale, shift] of [[0.2, 0], [0.5, 1], [1, 4]] as const) {
      const other: DeviationSurface = { positions: Float32Array.from(m.positions, (v, i) => v * scale + (i % 3 === 1 ? shift : 0)), indices: m.indices };
      const opts = { tolerance: 0.01, samples: 400, perCorner: true };
      expect(measureDeviationWasm(mod!, base, other, opts), `${scale}/${shift}`).toEqual(measureDeviationTs(base, other, opts));
    }
  });

  it("matches on jittered surfaces with regions, number[] positions and degenerate triangles", () => {
    const r = rng(7);
    for (let n = 0; n < 40; n++) {
      const make = (count: number, jitter: number): DeviationSurface => {
        const positions: number[] = [];
        const indices: number[] = [];
        for (let t = 0; t < count; t++) {
          const base = [r() * 10, r() * 10, r() * (n % 4 === 0 ? 0 : 10)];
          for (let k = 0; k < 3; k++) positions.push(base[0] + (k === 1 ? 1 : 0) + r() * jitter, base[1] + (k === 2 ? 1 : 0) + r() * jitter, base[2]);
          if (t % 17 === 0) positions.splice(positions.length - 3, 3, base[0], base[1], base[2]); // degenerate
          indices.push(t * 3, t * 3 + 1, t * 3 + 2);
        }
        return { positions, indices, triangleRegion: indices.filter((_, i) => i % 3 === 0).map((_, t) => t % 5), regionNames: ["a", "b", "c", "d", "e"] };
      };
      const a = make(1 + Math.floor(r() * 300), 0.2), b = make(1 + Math.floor(r() * 300), 0.2);
      const opts = { tolerance: 0.05 + r(), samples: 200 + Math.floor(r() * 800), perCorner: n % 2 === 0 };
      expect(measureDeviationWasm(mod!, a, b, opts), `case ${n}`).toEqual(measureDeviationTs(a, b, opts));
    }
  });
});

describe.skipIf(!mod)("cad-core dispatch", { timeout: 180_000 }, () => {
  it("leaves small inputs on TypeScript and dispatches large ones with the same result", () => {
    expect(cadCoreFor(CAD_CORE_MIN_WORK - 1)).toBeNull();
    expect(cadCoreFor(CAD_CORE_MIN_WORK)).toBe(mod);
    const big = fs.readFileSync(path.join(root, "examples/STL/large-sphere-100k.stl"));
    const soup = parseStl(big);
    expect(soup).toEqual(parseStlTs(big));
    const ascii = asciiStl(soup);
    expect(parseStl(ascii)).toEqual(parseStlTs(ascii));
    const welded = weldTriangleSoup(soup);
    expect(welded).toEqual(weldTriangleSoupTs(soup));
    expect(connectedComponents(welded.indices)).toEqual(connectedComponentsTs(welded.indices));
    const opts = { tolerance: 0.01, samples: 2000, perCorner: true };
    expect(measureDeviation(welded, welded, opts)).toEqual(measureDeviationTs(welded, welded, opts));
  });

  it("treats a trap as a fault and an ordinary error as an error", () => {
    const RuntimeError = (globalThis as unknown as { WebAssembly: { RuntimeError: new (m: string) => Error } }).WebAssembly.RuntimeError;
    expect(isCadCoreFault(new RuntimeError("unreachable"))).toBe(true);
    expect(isCadCoreFault(new Error("recursive use of an object detected which would lead to unsafe aliasing in rust"))).toBe(true);
    expect(isCadCoreFault(new Error("tolerance must be a positive number"))).toBe(false);
    expect(() => wasmOrFallback(() => { throw new Error("ordinary"); }, () => 1)).toThrow("ordinary");
  });
});
