/** Synthetic ~1M-triangle inputs for the WASM probes (the Rust/WASM core). */

/** Closed, manifold torus soup: `2 * n * m` triangles, 9 floats each, file order. */
export function torusSoup(n: number, m: number, R = 10, r = 3, jitter = 0): Float32Array {
  const pt = (i: number, j: number): [number, number, number] => {
    const u = ((i % n) / n) * Math.PI * 2;
    const v = ((j % m) / m) * Math.PI * 2;
    const rr = r + jitter * Math.sin(7 * u + 3 * v);
    return [(R + rr * Math.cos(v)) * Math.cos(u), (R + rr * Math.cos(v)) * Math.sin(u), rr * Math.sin(v)];
  };
  const out = new Float32Array(n * m * 2 * 9);
  let o = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
      for (const tri of [[a, b, c], [a, c, d]]) for (const p of tri) { out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2]; }
    }
  return out;
}

export function binaryStl(soup: Float32Array): Uint8Array {
  const count = soup.length / 9;
  const buf = new Uint8Array(84 + count * 50);
  const view = new DataView(buf.buffer);
  view.setUint32(80, count, true);
  let off = 84;
  for (let t = 0; t < count; t++) {
    off += 12;
    for (let k = 0; k < 9; k++) { view.setFloat32(off, soup[t * 9 + k], true); off += 4; }
    off += 2;
  }
  return buf;
}

export function asciiStl(soup: Float32Array): Uint8Array {
  const parts: string[] = ["solid bench"];
  for (let t = 0; t < soup.length / 9; t++) {
    parts.push("facet normal 0 0 1", "outer loop");
    for (let k = 0; k < 3; k++) parts.push(`vertex ${soup[t * 9 + k * 3]} ${soup[t * 9 + k * 3 + 1]} ${soup[t * 9 + k * 3 + 2]}`);
    parts.push("endloop", "endfacet");
  }
  parts.push("endsolid bench");
  return Buffer.from(parts.join("\n"), "latin1");
}

export function objText(positions: Float32Array, indices: Uint32Array): Uint8Array {
  const parts: string[] = [];
  for (let i = 0; i < positions.length; i += 3) parts.push(`v ${positions[i]} ${positions[i + 1]} ${positions[i + 2]}`);
  for (let i = 0; i < indices.length; i += 3) parts.push(`f ${indices[i] + 1} ${indices[i + 1] + 1} ${indices[i + 2] + 1}`);
  return Buffer.from(parts.join("\n"), "utf8");
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Median wall time of `runs` calls (gc between), in ms. */
export function time<T>(label: string, fn: () => T, runs = 3): { ms: number; value: T } {
  const g = (globalThis as { gc?: () => void }).gc;
  const xs: number[] = [];
  let value!: T;
  for (let i = 0; i < runs; i++) {
    g?.();
    const t0 = performance.now();
    value = fn();
    xs.push(performance.now() - t0);
  }
  const ms = median(xs);
  console.log(`${label.padEnd(44)} ${ms.toFixed(0).padStart(7)} ms`);
  return { ms, value };
}

export function ratio(label: string, ts: number, wasm: number): void {
  console.log(`  -> ${label}: ${(ts / wasm).toFixed(2)}x`);
}

/** ASCII PLY: header + vertex rows (+ extra `nx ny nz` props, as exporters write) + triangle faces. */
export function plyAscii(positions: Float32Array, indices: Uint32Array): Uint8Array {
  const nv = positions.length / 3, nf = indices.length / 3;
  const parts: string[] = ["ply", "format ascii 1.0", `element vertex ${nv}`, "property float x", "property float y", "property float z", "property float nx", "property float ny", "property float nz", `element face ${nf}`, "property list uchar int vertex_indices", "end_header"];
  for (let i = 0; i < nv; i++) parts.push(`${positions[i * 3]} ${positions[i * 3 + 1]} ${positions[i * 3 + 2]} 0 0 1`);
  for (let t = 0; t < nf; t++) parts.push(`3 ${indices[t * 3]} ${indices[t * 3 + 1]} ${indices[t * 3 + 2]}`);
  return Buffer.from(parts.join("\n") + "\n", "utf8");
}

export function plyBinary(positions: Float32Array, indices: Uint32Array): Uint8Array {
  const nv = positions.length / 3, nf = indices.length / 3;
  const head = Buffer.from(["ply", "format binary_little_endian 1.0", `element vertex ${nv}`, "property float x", "property float y", "property float z", `element face ${nf}`, "property list uchar int vertex_indices", "end_header", ""].join("\n"), "utf8");
  const body = new Uint8Array(nv * 12 + nf * 13);
  const view = new DataView(body.buffer);
  let o = 0;
  for (let i = 0; i < nv * 3; i++) { view.setFloat32(o, positions[i], true); o += 4; }
  for (let t = 0; t < nf; t++) { view.setUint8(o++, 3); for (let k = 0; k < 3; k++) { view.setInt32(o, indices[t * 3 + k], true); o += 4; } }
  return Buffer.concat([head, body]);
}

/** Minimal uncompressed binary glTF: one POSITION accessor (float32 VEC3) + one uint32 index accessor. */
export function glb(positions: Float32Array, indices: Uint32Array): Uint8Array {
  const posBytes = positions.byteLength, idxBytes = indices.byteLength;
  const bin = new Uint8Array(posBytes + idxBytes);
  bin.set(new Uint8Array(positions.buffer, positions.byteOffset, posBytes), 0);
  bin.set(new Uint8Array(indices.buffer, indices.byteOffset, idxBytes), posBytes);
  const doc = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes }, { buffer: 0, byteOffset: posBytes, byteLength: idxBytes }],
    accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: "VEC3" }, { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" }],
  };
  let json = Buffer.from(JSON.stringify(doc), "utf8");
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, total, true);
  v.setUint32(12, json.length, true); v.setUint32(16, 0x4e4f534a, true); out.set(json, 20);
  const at = 20 + json.length;
  v.setUint32(at, bin.length, true); v.setUint32(at + 4, 0x004e4942, true); out.set(bin, at + 8);
  return out;
}
