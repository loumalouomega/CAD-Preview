/**
 * Overlaps between the built members of a frame.
 *
 * A member is its section swept along the spine and cut by its end planes, so
 * it is a few convex pieces (the walls of a tube, the web and flanges of an I).
 * Two members collide where two such pieces share a volume. Faces that only
 * touch share none.
 *
 * Pure module (no vscode/DOM/kernel).
 */
import { frameProfileBasis, frameVertexKey, type FrameMemberPlan, type FramePlanRecord, type FrameProfile, type V3 } from "./frameMembers";

type P2 = [number, number];
interface Plane { normal: V3; offset: number }
interface Piece { faces: V3[][]; planes: Plane[]; min: V3; max: V3 }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A round section stands for the polygon of this many sides inside it, so nothing is reported that is not there. */
const ROUND_SIDES = 24;

const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** The section as convex polygons, in the member's e1/e2 axes and mm. */
export function sectionPieces(p: FrameProfile): P2[][] {
  const [t, f] = [p.wallMm, p.flangeMm ?? 0];
  const [x1, y1] = [p.widthMm / 2, p.heightMm / 2], [x0, y0] = [-x1, -y1];
  switch (p.section) {
    case "bar": return [rect(x0, y0, x1, y1)];
    case "tube": return [rect(x0, y0, x1, y0 + t), rect(x0, y1 - t, x1, y1), rect(x0, y0 + t, x0 + t, y1 - t), rect(x1 - t, y0 + t, x1, y1 - t)];
    case "angle": return [rect(x0, y0, x1, y0 + t), rect(x0, y0 + t, x0 + t, y1)];
    case "i": return [rect(x0, y0, x1, y0 + f), rect(x0, y1 - f, x1, y1), rect(-t / 2, y0 + f, t / 2, y1 - f)];
    case "u": return [rect(x0, y0, x1, y0 + f), rect(x0, y1 - f, x1, y1), rect(x0, y0 + f, x0 + t, y1 - f)];
    case "round-tube": {
      const point = (r: number, i: number): P2 => [r * Math.cos(2 * Math.PI * i / ROUND_SIDES), r * Math.sin(2 * Math.PI * i / ROUND_SIDES)];
      const [ro, ri] = [x1, x1 - t];
      return Array.from({ length: ROUND_SIDES }, (_, i) => [point(ri, i), point(ro, i), point(ro, i + 1), point(ri, i + 1)]);
    }
  }
}

/** Cuts a convex solid, given as its outward faces, to `normal · p >= offset`. */
function clip(faces: V3[][], { normal, offset }: Plane, tolerance: number): V3[][] {
  const kept: V3[][] = [];
  const rim: V3[] = [];
  let cut = false;
  for (const face of faces) {
    const side = face.map((p) => dot(normal, p) - offset);
    if (side.every((d) => d >= -tolerance)) { kept.push(face); continue; }
    cut = true;
    const out: V3[] = [];
    face.forEach((p, i) => {
      const j = (i + 1) % face.length;
      const [d, e] = [side[i], side[j]];
      if (d >= -tolerance) out.push(p);
      if (Math.abs(d) <= tolerance) rim.push(p);
      if ((d > tolerance && e < -tolerance) || (d < -tolerance && e > tolerance)) {
        const s = d / (d - e), q = face[j];
        const at: V3 = [p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1]), p[2] + s * (q[2] - p[2])];
        out.push(at);
        rim.push(at);
      }
    });
    if (out.length >= 3) kept.push(out);
  }
  if (!cut || kept.length === 0) return kept;
  // The new face: the rim points in order around the plane, facing away from the kept side.
  const centre = mean(rim);
  const u = unit(cross(Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], normal)), v = cross(normal, u);
  const cap = rim
    .map((p) => ({ p, angle: Math.atan2(dot(v, sub(p, centre)), dot(u, sub(p, centre))) }))
    .sort((a, b) => b.angle - a.angle)
    .map(({ p }) => p);
  if (cap.length >= 3) kept.push(cap);
  return kept;
}

const mean = (points: V3[]): V3 => {
  const sum: V3 = [0, 0, 0];
  for (const p of points) for (let k = 0; k < 3; k++) sum[k] += p[k] / points.length;
  return sum;
};

/** Volume of a convex solid and its centre. */
function measure(faces: V3[][]): { volume: number; centre: V3 } {
  const origin = faces[0]?.[0] ?? [0, 0, 0];
  let volume = 0;
  const moment: V3 = [0, 0, 0];
  for (const face of faces) {
    for (let i = 1; i + 1 < face.length; i++) {
      const [a, b, c] = [sub(face[0], origin), sub(face[i], origin), sub(face[i + 1], origin)];
      const v = dot(a, cross(b, c)) / 6;
      volume += v;
      for (let k = 0; k < 3; k++) moment[k] += v * (a[k] + b[k] + c[k]) / 4;
    }
  }
  return { volume, centre: volume > 0 ? moment.map((m, k) => origin[k] + m / volume) as V3 : origin };
}

/** The convex pieces of a built member. */
function memberPieces(member: FrameMemberPlan, sections: P2[][], angleDeg: number, tolerance: number): Piece[] {
  const axis = sub(member.to, member.from);
  const { e1, e2 } = frameProfileBasis(axis, angleDeg);
  const at = (base: V3, [x, y]: P2): V3 => [base[0] + e1[0] * x + e2[0] * y, base[1] + e1[1] * x + e2[1] * y, base[2] + e1[2] * x + e2[2] * y];
  return sections.flatMap((section) => {
    const near = section.map((q) => at(member.from, q)), far = section.map((q) => at(member.to, q));
    let faces: V3[][] = [[...near].reverse(), far, ...section.map((_, i) => { const j = (i + 1) % section.length; return [near[i], near[j], far[j], far[i]]; })];
    for (const { point, normal, keepSign } of member.endCuts) {
      const inward = normal.map((x) => x * keepSign) as V3;
      faces = clip(faces, { normal: inward, offset: dot(inward, point) }, tolerance);
    }
    if (faces.length < 4) return [];
    const planes = faces.map((face) => {
      let normal: V3 = [0, 0, 0];
      for (let i = 1; i + 1 < face.length; i++) { const n = cross(sub(face[i], face[0]), sub(face[i + 1], face[0])); normal = [normal[0] - n[0], normal[1] - n[1], normal[2] - n[2]]; }
      normal = unit(normal);
      return { normal, offset: dot(normal, face[0]) };
    });
    const points = faces.flat();
    const bound = (pick: (...v: number[]) => number): V3 => [0, 1, 2].map((k) => points.reduce((m, p) => pick(m, p[k]), points[0][k])) as V3;
    return [{ faces, planes, min: bound(Math.min), max: bound(Math.max) }];
  });
}

export interface FrameCollision {
  a: { opIndex: number; edgeId: string };
  b: { opIndex: number; edgeId: string };
  volumeMm3: number;
  centre: V3;
  /** The design joint both members share, if any. */
  joint: V3 | null;
}

/** The pairs of built members that share a volume, largest first. */
export function frameCollisions(records: readonly FramePlanRecord[]): FrameCollision[] {
  const built = records.flatMap(({ opIndex, profile, angleDeg, skeleton, plan }) => {
    if (!plan.ok) return [];
    const size = Math.max(profile.widthMm, profile.heightMm), sections = sectionPieces(profile);
    return plan.members.map((member) => ({
      opIndex, edgeId: member.edgeId, size, edge: skeleton?.find((e) => e.id === member.edgeId),
      pieces: memberPieces(member, sections, angleDeg, size * 1e-7),
    }));
  });
  const apart = (p: Piece, q: Piece, tolerance: number): boolean =>
    [0, 1, 2].some((k) => p.min[k] >= q.max[k] - tolerance || q.min[k] >= p.max[k] - tolerance);
  const found: FrameCollision[] = [];
  for (let i = 0; i < built.length; i++) {
    for (let j = i + 1; j < built.length; j++) {
      const [m, n] = [built[i], built[j]];
      const size = Math.min(m.size, n.size), tolerance = size * 1e-7;
      let volumeMm3 = 0;
      const moment: V3 = [0, 0, 0];
      for (const p of m.pieces) {
        for (const q of n.pieces) {
          if (apart(p, q, tolerance)) continue;
          let common = p.faces;
          for (const plane of q.planes) { common = clip(common, plane, tolerance); if (common.length < 4) break; }
          if (common.length < 4) continue;
          const { volume, centre } = measure(common);
          if (volume <= 0) continue;
          volumeMm3 += volume;
          for (let k = 0; k < 3; k++) moment[k] += volume * centre[k];
        }
      }
      // Rounding leaves slivers where faces touch.
      if (volumeMm3 <= size ** 3 * 1e-6) continue;
      const ends = (e: typeof m.edge): V3[] => (e ? [e.start, e.end] : []);
      const joint = ends(m.edge).find((p) => ends(n.edge).some((q) => frameVertexKey(p) === frameVertexKey(q))) ?? null;
      found.push({
        a: { opIndex: m.opIndex, edgeId: m.edgeId }, b: { opIndex: n.opIndex, edgeId: n.edgeId },
        volumeMm3, centre: moment.map((x) => x / volumeMm3) as V3, joint,
      });
    }
  }
  return found.sort((x, y) => y.volumeMm3 - x.volumeMm3);
}

/** "edge-0 and edge-2 share 5.69 cm³ at the joint (0, 0, 0)", for the worst few. */
export function describeCollisions(found: readonly FrameCollision[], fitted: boolean, limit = 3): string | null {
  if (found.length === 0) return null;
  const list = found.slice(0, limit).map(({ a, b, volumeMm3, joint, centre }) =>
    `${a.edgeId} and ${b.edgeId} share ${Number((volumeMm3 / 1000).toPrecision(3))} cm³ ${joint ? "at the joint" : "near"} (${(joint ?? centre).map((x) => +x.toFixed(1)).join(", ")})`);
  const more = found.length > limit ? `, and ${found.length - limit} more pair(s) overlap` : "";
  const fix = fitted || found.every((c) => !c.joint) ? "Split the skeleton where they cross, or move one of them." : "Turn on Fit ends (fitEnds) with butt joints to cut them along each other.";
  return `Members overlap: ${list.join("; ")}${more}. The cut list counts that material twice. ${fix}`;
}
