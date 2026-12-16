/**
 * Parity for the `cad-core` OBJ and PLY readers (the Rust/WASM core, phase 2): the
 * TypeScript parsers are the oracle, `undefined` from the kernel means "run the
 * TypeScript" and is itself checked (the fallback must be taken, not guessed).
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { loadCadCore } from "./cadCoreWasm";
import { parseObj, parseObjTs } from "./objParser";
import { parsePly, parsePlyTs, parsePlyWasmBody } from "./plyParser";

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

/** The kernel's own answer (or undefined) for OBJ bytes. */
function objWasm(bytes: Uint8Array) {
  const h = mod!.parseObjBytes!(bytes);
  if (!h) return undefined;
  const out = { positions: h.positions(), indices: h.indices() };
  h.free();
  return out;
}
const plyWasm = (bytes: Uint8Array) => parsePlyWasmBody(mod!.parsePlyBody!, bytes);

const text = (s: string) => Buffer.from(s, "utf8");

describe.skipIf(!mod)("cad-core parity: parseObj", { timeout: 120_000 }, () => {
  it("matches on every committed OBJ fixture", () => {
    const fixtures = files("examples", ".obj");
    expect(fixtures.length).toBeGreaterThan(0);
    for (const f of fixtures) {
      const bytes = fs.readFileSync(f);
      const w = objWasm(bytes);
      if (w) expect(w, f).toEqual(parseObjTs(bytes));
    }
  });

  it("reproduces trim(), the first-space tag rule, Number(), parseInt, negative and out-of-range indices", () => {
    const cases = [
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
      "v 0 0 0\r\nv 1 0 0\r\nv 0 1 0\r\nf 1 2 3",
      "v 0 0 0\rv 1 0 0\rv 0 1 0\rf 1 2 3",
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nf 1 2 3 4\nf -1 -2 -3\nf -4 -3 -2 -1",
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1/1/1 2//2 3/3\nf 1 2 4\nf 0 1 2\nf -4 1 2",
      "v\t0 0 0\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3",
      "  v 1e0 .5 5.  \n\tv -0 +1 1E1\nv 1 2\nv 1 2 3 4\nv 1 2 x\nv Infinity 0 0\nv 1e999 0 0\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3",
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1.5 2.9 3\nf 1e1 2 3\nf +1 +2 +3\nf a b c\nf 1 2\nf 1 2 3 4 5",
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3 # comment\nvt 1 1\nvn 0 0 1\ng grp\nf 3 2 1",
      "v 0 0 0\nf 1 1 1\nf",
      "",
      "\n\n\n",
      "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 99999999999999999999 1 2\nf -99999999999999999999 1 2\nf 1 2 3",
    ];
    for (const c of cases) {
      const bytes = text(c);
      const w = objWasm(bytes);
      expect(w, JSON.stringify(c)).toBeDefined();
      expect(w, JSON.stringify(c)).toEqual(parseObjTs(bytes));
    }
  });

  it("sends non-ASCII input and 0x/0b/0o numbers to the TypeScript parser (undefined)", () => {
    for (const c of ["# naïve\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3", "v 0x10 0 0\nv 1 0 0\nv 0 1 0", "v 0b1 0 0", "v 0o7 0 0", "v 0 0 0 \nf 1 1 1"]) {
      expect(objWasm(text(c)), JSON.stringify(c)).toBeUndefined();
    }
  });

  it("matches on fuzzed text over the OBJ alphabet", () => {
    const alphabet = ["v ", "f ", "v", "f", " ", "  ", "\t", "\n", "\r\n", "\r", "1", "2", "3", "0", "-", "+", ".", "e", "/", "//", "5", "1e1", "x"];
    const r = rng(11);
    let defined = 0;
    for (let n = 0; n < 3000; n++) {
      let s = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\n";
      const len = 1 + Math.floor(r() * 40);
      for (let i = 0; i < len; i++) s += alphabet[Math.floor(r() * alphabet.length)];
      const bytes = text(s);
      const w = objWasm(bytes);
      if (!w) continue;
      defined++;
      expect(w, JSON.stringify(s)).toEqual(parseObjTs(bytes));
    }
    expect(defined).toBeGreaterThan(2000);
  });
});

function plyAscii(verts: number[][], faces: number[][], extra = "", props = ["x", "y", "z"]): Uint8Array {
  const head = ["ply", "format ascii 1.0", extra, `element vertex ${verts.length}`, ...props.map((p) => `property float ${p}`), `element face ${faces.length}`, "property list uchar int vertex_indices", "end_header"].filter(Boolean);
  return text(head.join("\n") + "\n" + verts.map((v) => v.join(" ")).join("\n") + "\n" + faces.map((f) => `${f.length} ${f.join(" ")}`).join("\n") + "\n");
}

function plyBinary(verts: number[][], faces: number[][], little: boolean, vtype = "float", itype = "int", ctype = "uchar"): Uint8Array {
  const sizes: Record<string, number> = { char: 1, uchar: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8 };
  const head = Buffer.from(["ply", `format binary_${little ? "little" : "big"}_endian 1.0`, `element vertex ${verts.length}`, `property ${vtype} x`, `property ${vtype} y`, `property ${vtype} z`, `element face ${faces.length}`, `property list ${ctype} ${itype} vertex_indices`, "end_header", ""].join("\n"), "utf8");
  const body = new Uint8Array(verts.length * 3 * sizes[vtype] + faces.reduce((s, f) => s + sizes[ctype] + f.length * sizes[itype], 0));
  const v = new DataView(body.buffer);
  const put = (t: string, o: number, x: number) => {
    switch (t) {
      case "char": v.setInt8(o, x); break;
      case "uchar": v.setUint8(o, x); break;
      case "short": v.setInt16(o, x, little); break;
      case "ushort": v.setUint16(o, x, little); break;
      case "int": v.setInt32(o, x, little); break;
      case "uint": v.setUint32(o, x, little); break;
      case "float": v.setFloat32(o, x, little); break;
      default: v.setFloat64(o, x, little);
    }
  };
  let o = 0;
  for (const p of verts) for (const c of p) { put(vtype, o, c); o += sizes[vtype]; }
  for (const f of faces) { put(ctype, o, f.length); o += sizes[ctype]; for (const i of f) { put(itype, o, i); o += sizes[itype]; } }
  return Buffer.concat([head, body]);
}

describe.skipIf(!mod)("cad-core parity: parsePly", { timeout: 120_000 }, () => {
  const verts = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0.5], [-0, 2.5, 1e-3]];
  const faces = [[0, 1, 2], [1, 3, 2], [0, 1, 2, 3], [2, 3, 4]];

  it("matches on every committed PLY fixture", () => {
    const fixtures = files("examples", ".ply");
    expect(fixtures.length).toBeGreaterThan(0);
    for (const f of fixtures) {
      const bytes = fs.readFileSync(f);
      const w = plyWasm(bytes);
      if (w) expect(w, f).toEqual(parsePlyTs(bytes));
    }
  });

  it("matches ASCII and both binary endiannesses across scalar types", () => {
    const cases: Array<[string, Uint8Array]> = [["ascii", plyAscii(verts, faces)], ["ascii extra props", plyAscii(verts.map((v) => [...v, 1, 2, 3]), faces, "comment hi", ["x", "y", "z", "nx", "ny", "nz"])]];
    for (const little of [true, false])
      for (const [vt, it, ct] of [["float", "int", "uchar"], ["double", "uint", "uchar"], ["float", "ushort", "ushort"], ["float", "short", "char"], ["double", "int", "uint"]] as const)
        cases.push([`binary ${little ? "le" : "be"} ${vt}/${it}/${ct}`, plyBinary(verts, faces, little, vt, it, ct)]);
    for (const [name, bytes] of cases) {
      const w = plyWasm(bytes);
      expect(w, name).toBeDefined();
      expect(w, name).toEqual(parsePlyTs(bytes));
    }
  });

  it("reproduces out-of-range faces, truncation, NaN coordinates and degenerate faces", () => {
    const bad = [[0, 1, 2], [0, 1, 99], [0, 1, 5], [-0, 4, 3], [1, 2], [0, 1, 2, 3, 4, 0]];
    const full = plyBinary(verts, bad, true);
    const cases: Array<[string, Uint8Array]> = [["out of range", plyAscii(verts, bad)], ["binary out of range", full]];
    for (const cut of [1, 5, 13, 29, 41, 60, 77]) cases.push([`binary cut ${cut}`, full.subarray(0, full.length - cut)]);
    cases.push(["nan x", plyAscii([[NaN, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]])]);
    cases.push(["ascii cut at element boundary", plyAscii(verts, faces).subarray(0, plyAscii(verts, faces).length - 12)]);
    for (const [name, bytes] of cases) {
      const w = plyWasm(bytes);
      if (w) expect(w, name).toEqual(parsePlyTs(bytes));
    }
    // A binary cut must be handled by the kernel itself, not only by falling back.
    expect(plyWasm(full.subarray(0, full.length - 13))).toBeDefined();
  });

  it("sends layouts and tokens outside the proven shape to the TypeScript parser", () => {
    expect(plyWasm(text("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nend_header\n1 2\n"))).toBeUndefined(); // no z
    expect(plyWasm(text("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3 4\n"))).toBeUndefined(); // duplicate x
    expect(plyWasm(plyAscii([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]]).subarray(0, 0))).toBeUndefined(); // empty
    expect(plyWasm(text("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0x10 0 0\n"))).toBeUndefined(); // 0x number
    expect(plyWasm(text("ply\nformat ascii 1.0\ncomment naïve\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n"))).toBeUndefined(); // non-ASCII
    expect(plyWasm(plyBinary(verts, faces, true, "float", "int", "uchar").subarray(0, 40))).toBeUndefined(); // header cut
  });

  it("dispatches through parsePly for large files with the same result", () => {
    const n = 25_000;
    const vs = Array.from({ length: n }, (_, i) => [i * 0.5, (i % 7) * 0.25, Math.sin(i)]);
    const fs3 = Array.from({ length: n - 2 }, (_, i) => [i, i + 1, i + 2]);
    for (const bytes of [plyAscii(vs, fs3), plyBinary(vs, fs3, true)]) expect(parsePly(bytes)).toEqual(parsePlyTs(bytes));
    const obj = text(vs.map((v) => `v ${v.join(" ")}`).join("\n") + "\n" + fs3.map((f) => `f ${f.map((i) => i + 1).join(" ")}`).join("\n") + "\n");
    expect(parseObj(obj)).toEqual(parseObjTs(obj));
  });
});
