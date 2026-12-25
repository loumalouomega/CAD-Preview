/**
 * Places for a pattern along a path. Pure: the kernel samples each path edge
 * into a dense polyline. The edges are chained into one open or closed path,
 * copies are spaced by arc length, and a turning copy is rotated with the
 * path's tangent (carried point to point, so a 3D curve adds no extra twist).
 */

type Vec3 = [number, number, number];

export interface PathEdge {
  id: string;
  /** Samples along the edge, from one end to the other. */
  points: Vec3[];
}

export interface PathPlace {
  /** Point on the path. */
  point: Vec3;
  /** Rotation from the start tangent to the tangent here. */
  axis: Vec3;
  angle: number;
}

export interface PathPlan {
  start: Vec3;
  /** One entry per copy (the original stays at `start`). */
  places: PathPlace[];
  length: number;
  spacing: number;
  closed: boolean;
}

export interface PathRequest {
  count?: number;
  spacing?: number;
  align: boolean;
  /** The end (or point of a closed path) nearest this is the start. */
  near: Vec3;
}

/** A tangent jump above this is a sharp corner. */
const CORNER_DEG = 5;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

type Quat = [number, number, number, number];

/** The shortest rotation taking unit vector `a` to unit vector `b`. */
function between(a: Vec3, b: Vec3): Quat {
  let w = 1 + dot(a, b);
  let v = cross(a, b);
  if (w < 1e-12) {
    v = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    w = 0;
  }
  const n = Math.hypot(w, ...v);
  return [w / n, v[0] / n, v[1] / n, v[2] / n];
}

function multiply(p: Quat, q: Quat): Quat {
  return [
    p[0] * q[0] - p[1] * q[1] - p[2] * q[2] - p[3] * q[3],
    p[0] * q[1] + p[1] * q[0] + p[2] * q[3] - p[3] * q[2],
    p[0] * q[2] - p[1] * q[3] + p[2] * q[0] + p[3] * q[1],
    p[0] * q[3] + p[1] * q[2] - p[2] * q[1] + p[3] * q[0],
  ];
}

/** Joins the edges end to end; a string says why they are not one path. */
export function chainPath(edges: PathEdge[], tol: number, near: Vec3): { runs: Vec3[][]; order: number[]; closed: boolean } | string {
  const rest = edges.map((e) => e.points);
  let path = [rest.shift()!];
  const order = [0];
  const source = (p: Vec3[]) => edges.findIndex((e) => e.points === p);
  const head = () => path[0][0];
  const tail = () => path[path.length - 1][path[path.length - 1].length - 1];
  while (rest.length) {
    const i = rest.findIndex((p) => [p[0], p[p.length - 1]].some((q) => dist(q, head()) <= tol || dist(q, tail()) <= tol));
    if (i < 0) return "the path edges are not connected end to end";
    const [p] = rest.splice(i, 1);
    const [a, b] = [p[0], p[p.length - 1]];
    const index = source(p);
    if (dist(a, tail()) <= tol) (path.push(p), order.push(index));
    else if (dist(b, tail()) <= tol) (path.push([...p].reverse()), order.push(index));
    else if (dist(b, head()) <= tol) (path.unshift(p), order.unshift(index));
    else (path.unshift([...p].reverse()), order.unshift(index));
  }
  const joints = path.flatMap((p) => [p[0], p[p.length - 1]]);
  if (joints.some((j) => joints.filter((k) => dist(j, k) <= tol).length > 2)) return "the path branches: more than two edge ends meet at one point";
  const closed = dist(head(), tail()) <= tol;
  if (closed) {
    const flat = path.flatMap((p, i) => (i ? p.slice(1) : p)).slice(0, -1);
    let at = 0;
    flat.forEach((q, i) => {
      if (dist(q, near) < dist(flat[at], near)) at = i;
    });
    return { runs: [[...flat.slice(at), ...flat.slice(0, at), flat[at]]], order, closed };
  }
  if (dist(tail(), near) < dist(head(), near)) {
    path = path.reverse().map((p) => [...p].reverse());
    order.reverse();
  }
  return { runs: path, order, closed };
}

/** Where the direction jumps along a polyline, or null when it is smooth. */
export function sharpCorner(points: Vec3[], closed: boolean): Vec3 | null {
  const loop = closed ? [...points, points[1]] : points;
  for (let i = 1; i + 1 < loop.length; i++) {
    const a = unit(sub(loop[i], loop[i - 1])), b = unit(sub(loop[i + 1], loop[i]));
    if (Math.acos(Math.min(1, Math.max(-1, dot(a, b)))) > (CORNER_DEG * Math.PI) / 180) {
      return loop[i].map((v) => Math.round(v * 1000) / 1000) as Vec3;
    }
  }
  return null;
}

export function planPathPattern(edges: PathEdge[], request: PathRequest, tol: number): PathPlan | string {
  if (!edges.length || edges.some((e) => e.points.length < 2)) return "the path has no edge to follow";
  const chained = chainPath(edges, tol, request.near);
  if (typeof chained === "string") return chained;
  const { closed } = chained;
  const points = chained.runs.flatMap((p, i) => (i ? p.slice(1) : p));
  const dirs: Vec3[] = [];
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    dirs.push(unit(sub(points[i], points[i - 1])));
    at.push(at[i - 1] + dist(points[i], points[i - 1]));
  }
  const length = at[at.length - 1];
  if (!(length > tol)) return "the path has no length";

  if (request.align) {
    const corner = sharpCorner(points, false);
    if (corner) return `the path has a sharp corner at (${corner.join(", ")}); turning copies need a smooth path`;
  }

  let spacing: number;
  let count: number;
  if (request.spacing !== undefined) {
    spacing = request.spacing;
    if (spacing > length + tol) return `spacing ${spacing} is longer than the path (${Math.round(length * 1000) / 1000})`;
    count = closed ? Math.floor((length + tol) / spacing) : Math.floor((length + tol) / spacing) + 1;
  } else {
    count = request.count!;
    spacing = length / (closed ? count : count - 1);
  }
  if (count < 2) return "the spacing leaves room for the original only";

  // Tangent at each sample: the mean of its two segments, one-sided at open ends.
  const tangents: Vec3[] = points.map((_, i) => {
    const before = dirs[i - 1] ?? (closed ? dirs[dirs.length - 1] : undefined);
    const after = dirs[i] ?? (closed ? dirs[0] : undefined);
    if (before && after) return unit([before[0] + after[0], before[1] + after[1], before[2] + after[2]]);
    const [a, b] = i === 0 ? [dirs[0], dirs[1] ?? dirs[0]] : [dirs[i - 1], dirs[i - 2] ?? dirs[i - 1]];
    return unit([1.5 * a[0] - 0.5 * b[0], 1.5 * a[1] - 0.5 * b[1], 1.5 * a[2] - 0.5 * b[2]]);
  });

  const places: PathPlace[] = [];
  let turn: Quat = [1, 0, 0, 0];
  let tangent = tangents[0];
  let seg = 0;
  const carry = (to: Vec3) => {
    turn = multiply(between(tangent, to), turn);
    tangent = to;
  };
  for (let k = 1; k < count; k++) {
    const s = Math.min(k * spacing, length);
    while (seg < dirs.length - 1 && at[seg + 1] < s) carry(tangents[++seg]);
    const t = (s - at[seg]) / (at[seg + 1] - at[seg] || 1);
    const mix = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const here = multiply(between(tangent, unit(mix(tangents[seg], tangents[seg + 1]))), turn);
    const sin = Math.hypot(here[1], here[2], here[3]);
    const turning = request.align && sin > 1e-12;
    places.push({
      point: mix(points[seg], points[seg + 1]),
      axis: turning ? [here[1] / sin, here[2] / sin, here[3] / sin] : [0, 0, 1],
      angle: turning ? 2 * Math.atan2(sin, here[0]) : 0,
    });
  }
  return { start: points[0], places, length, spacing, closed };
}
