/**
 * Numbers distinct coordinate triples 0, 1, 2, … in first-seen order: what a
 * `Map<string, number>` keyed by `` `${x},${y},${z}` `` gives, without
 * formatting three doubles per lookup. Equality matches those strings: -0 is 0,
 * every NaN is the same, and anything else must be the same double.
 *
 * Pure: no vscode, no DOM, no THREE.
 */
export class Vec3Interner {
  private readonly f64 = new Float64Array(3);
  private readonly u32 = new Uint32Array(this.f64.buffer);
  /** Open addressing, power-of-two sized; 0 is empty, otherwise id + 1. */
  private table: Uint32Array;
  private coords: Float64Array;
  private count = 0;

  constructor(expected = 0) {
    let capacity = 16;
    while (capacity < expected * 2) capacity *= 2;
    this.table = new Uint32Array(capacity);
    this.coords = new Float64Array((capacity / 2) * 3);
  }

  /** Distinct triples so far. */
  get size(): number {
    return this.count;
  }

  id(x: number, y: number, z: number): number {
    const slot = this.find(x, y, z);
    const found = this.table[slot];
    if (found !== 0) return found - 1;
    const id = this.count++;
    this.coords[id * 3] = x;
    this.coords[id * 3 + 1] = y;
    this.coords[id * 3 + 2] = z;
    this.table[slot] = id + 1;
    if (this.count * 2 >= this.table.length) this.grow();
    return id;
  }

  /** The slot holding the triple, or the empty slot where it belongs. */
  private find(x: number, y: number, z: number): number {
    const { coords, table } = this;
    const mask = table.length - 1;
    let slot = this.hash(x, y, z) & mask;
    for (;;) {
      const entry = table[slot];
      if (entry === 0) return slot;
      const at = (entry - 1) * 3;
      if (same(coords[at], x) && same(coords[at + 1], y) && same(coords[at + 2], z)) return slot;
      slot = (slot + 1) & mask;
    }
  }

  private hash(x: number, y: number, z: number): number {
    const { f64, u32 } = this;
    // `+ 0` turns -0 into 0; NaN payloads must not reach the hash.
    f64[0] = x === x ? x + 0 : 0;
    f64[1] = y === y ? y + 0 : 0;
    f64[2] = z === z ? z + 0 : 0;
    let h = 0;
    for (let i = 0; i < 6; i++) {
      h = Math.imul(h ^ u32[i], 0x9e3779b1);
      h ^= h >>> 15;
    }
    h = Math.imul(h, 0x85ebca6b);
    return (h ^ (h >>> 13)) >>> 0;
  }

  private grow(): void {
    const { coords, count } = this;
    this.table = new Uint32Array(this.table.length * 2);
    this.coords = new Float64Array((this.table.length / 2) * 3);
    this.coords.set(coords);
    for (let id = 0; id < count; id++) {
      this.table[this.find(coords[id * 3], coords[id * 3 + 1], coords[id * 3 + 2])] = id + 1;
    }
  }
}

function same(a: number, b: number): boolean {
  return a === b || (a !== a && b !== b);
}
