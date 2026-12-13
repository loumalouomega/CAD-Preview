/** Synthetic ~1M-triangle inputs for the WASM probes (roadmap 6.5). */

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
