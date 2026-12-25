/**
 * Do the requested wall layers fit? Layers grow inward from both sides of a
 * thin region, so their total height must stay under half the thickness
 * measured from each surface triangle. Pure module.
 */

/** An interior angle below this is sharp: the thickness next to it goes to zero whatever the part. */
const SHARP_INTERIOR_DEG = 80;

export interface TriangleSoup {
  /** Nine numbers per triangle. */
  corners: number[];
}

const point = (s: number[], i: number): [number, number, number] => [s[i], s[i + 1], s[i + 2]];
const edgeLength = (s: number[], a: number, b: number) => Math.hypot(s[a] - s[b], s[a + 1] - s[b + 1], s[a + 2] - s[b + 2]);

/** Splits the longest edge of every triangle until none exceeds `maxEdge`, so one sample per triangle covers the face. */
export function refineSoup(soup: ArrayLike<number>, maxEdge: number, maxTriangles: number): number[] {
  const out: number[] = [];
  const stack: number[][] = [];
  for (let t = 0; t < soup.length; t += 9) stack.push(Array.from({ length: 9 }, (_, k) => soup[t + k]));
  while (stack.length > 0) {
    const tri = stack.pop()!;
    const lengths = [edgeLength(tri, 0, 3), edgeLength(tri, 3, 6), edgeLength(tri, 6, 0)];
    const longest = lengths.indexOf(Math.max(...lengths));
    if (!(lengths[longest] > maxEdge) || out.length / 9 + stack.length + 2 > maxTriangles) {
      out.push(...tri);
      continue;
    }
    const a = point(tri, longest * 3), b = point(tri, ((longest + 1) % 3) * 3), c = point(tri, ((longest + 2) % 3) * 3);
    const m = a.map((v, k) => (v + b[k]) / 2);
    stack.push([...a, ...m, ...c], [...m, ...b, ...c]);
  }
  return out;
}

const normal = (s: ArrayLike<number>, t: number): [number, number, number] => {
  const u = [s[t + 3] - s[t], s[t + 4] - s[t + 1], s[t + 5] - s[t + 2]];
  const v = [s[t + 6] - s[t], s[t + 7] - s[t + 1], s[t + 8] - s[t + 2]];
  const n: [number, number, number] = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
};

/** The segments where two faces meet at a sharp interior angle, read from the unrefined surface. */
export function sharpEdges(soup: ArrayLike<number>): Array<[number[], number[]]> {
  const seen = new Map<string, { normal: number[]; ends: [number[], number[]] }>();
  const sharp: Array<[number[], number[]]> = [];
  const limit = Math.cos(((180 - SHARP_INTERIOR_DEG) * Math.PI) / 180);
  const key = (p: number[]) => p.map((v) => v.toFixed(6)).join(",");
  for (let t = 0; t < soup.length; t += 9) {
    const n = normal(soup, t);
    for (let e = 0; e < 3; e++) {
      const a = [0, 1, 2].map((k) => soup[t + e * 3 + k]);
      const b = [0, 1, 2].map((k) => soup[t + ((e + 1) % 3) * 3 + k]);
      const id = [key(a), key(b)].sort().join("|");
      const other = seen.get(id);
      if (!other) seen.set(id, { normal: n, ends: [a, b] });
      else if (n[0] * other.normal[0] + n[1] * other.normal[1] + n[2] * other.normal[2] < limit) sharp.push(other.ends);
    }
  }
  return sharp;
}

function distanceToSegment(p: number[], [a, b]: [number[], number[]]): number {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
  const s = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len2));
  return Math.hypot(p[0] - a[0] - s * d[0], p[1] - a[1] - s * d[1], p[2] - a[2] - s * d[2]);
}

export interface WallLayerFit {
  totalHeight: number;
  /** Share of the measured area that is thinner than twice the total height. */
  tooThinShare: number;
  tooThinArea: number;
  measuredArea: number;
  /** Triangles left out next to sharp edges, and those whose ray found no far wall. */
  excludedNearSharpEdges: number;
  unmeasured: number;
  /** The largest total height that fits everywhere measured; null when nothing was measured. */
  fittingTotalHeight: number | null;
}

export function wallLayerFit(
  soup: ArrayLike<number>,
  thickness: ArrayLike<number>,
  sharp: ReadonlyArray<[number[], number[]]>,
  totalHeight: number,
  /** When given, receives one flag per triangle: 1 where the layers do not fit. */
  thin?: number[]
): WallLayerFit {
  let measuredArea = 0, tooThinArea = 0, excluded = 0, unmeasured = 0;
  let least = Infinity;
  for (let t = 0, i = 0; t < soup.length; t += 9, i++) {
    thin?.push(0);
    const centre = [0, 1, 2].map((k) => (soup[t + k] + soup[t + 3 + k] + soup[t + 6 + k]) / 3);
    if (sharp.some((edge) => distanceToSegment(centre, edge) < 2 * totalHeight)) {
      excluded++;
      continue;
    }
    const d = thickness[i];
    if (!Number.isFinite(d)) {
      unmeasured++;
      continue;
    }
    const u = [soup[t + 3] - soup[t], soup[t + 4] - soup[t + 1], soup[t + 5] - soup[t + 2]];
    const v = [soup[t + 6] - soup[t], soup[t + 7] - soup[t + 1], soup[t + 8] - soup[t + 2]];
    const area = 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    measuredArea += area;
    if (d < 2 * totalHeight * (1 - 1e-6)) {
      tooThinArea += area;
      if (thin) thin[i] = 1;
    }
    least = Math.min(least, d / 2);
  }
  return {
    totalHeight,
    tooThinShare: measuredArea > 0 ? tooThinArea / measuredArea : 0,
    tooThinArea,
    measuredArea,
    excludedNearSharpEdges: excluded,
    unmeasured,
    fittingTotalHeight: Number.isFinite(least) ? least : null,
  };
}
