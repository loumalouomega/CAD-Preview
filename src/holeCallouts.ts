/**
 * Hole callouts for drawing sheets (roadmap "Hole callouts and centre lines
 * on drawing sheets") — the pure half. The OCCT-touching part only reads each
 * cylindrical/conical face's analytic radius/axis (`faceSurfaceInfo`);
 * everything positional is derived here from the SAME welded tessellation the
 * views are drawn from, so a mark can never disagree with the outline beside it.
 *
 * Facts, not verdicts: `through` means the hole's axial extent spans the
 * model's extent along that axis (within a tolerance), a blind hole reports
 * its depth, and the nearest standard designation is `holeTable.ts`'s
 * measured-vs-table fact, never a tolerance class. Coaxial stepped cylinders
 * are reported as a counterbore and a coaxial cylinder-plus-cone opening as a
 * countersink; the two features are recognised from the same analytic face
 * facts (concave cylinders/cones and their shared axis line), never guessed
 * from shading.
 */

import type { Vec3 } from "./editOps";
import { nearestHoleDesignation, HOLE_RADIUS_REL_TOL, HOLE_AXIS_PARALLEL_DEG } from "./holeTable";

/** One cylindrical face's analytic facts (`faceSurfaceInfo`'s cylinder branch). */
export interface CylinderFace {
  /** Global `face-N` id — matches `triangleFaceId`. */
  faceId: string;
  radius: number;
  axisLocation: Vec3;
  axisDirection: Vec3;
}

/** One conical face's analytic facts (`faceSurfaceInfo`'s cone branch), used for countersink openings. */
export interface ConeFace {
  /** Global `face-N` id — matches `triangleFaceId`. */
  faceId: string;
  axisLocation: Vec3;
  axisDirection: Vec3;
  /** OCCT cone semi-angle in degrees (included countersink angle = 2 × |semiAngle|). */
  semiAngleDeg: number;
}

export interface CounterboreInfo {
  /** Wider mouth diameter. */
  diameter: number;
  /** Wider mouth's axial depth. */
  depth: number;
}

export interface CountersinkInfo {
  /** Outer (opening) diameter. */
  diameter: number;
  /** Included cone angle, degrees (`2 × |semiAngle|`). */
  angleDeg: number;
  /** Cone feature's axial depth. */
  depth: number;
}

export interface DrawnHole {
  /** Centre of the hole on its axis, mid-extent. */
  centre: Vec3;
  /** Unit axis, sign-canonicalised. */
  axis: Vec3;
  /** Main bore radius (the smaller/stem bore for a counterbore, the cylinder radius for a countersink). */
  radius: number;
  /** Axial extent as parameters along `axis` measured from `centre`'s origin plane. */
  tMin: number;
  tMax: number;
  /** Total axial extent along the axis. */
  depth: number;
  through: boolean;
  faceIds: string[];
  /** Present when a wider coaxial cylinder forms a counterbored mouth. */
  counterbore?: CounterboreInfo;
  /** Present when a coaxial cone forms a countersunk mouth. */
  countersink?: CountersinkInfo;
  /** Stem bore's own axial extent when it differs from the compound total (compound holes only). */
  boreDepth?: number;
}

export interface HoleCalloutGroup {
  radius: number;
  diameter: number;
  axis: Vec3;
  through: boolean;
  /** Depth of a blind group (the first hole's total axial extent); `null` when through. */
  depth: number | null;
  holes: DrawnHole[];
  counterbore?: CounterboreInfo;
  countersink?: CountersinkInfo;
  /** Stem bore's own axial extent for a blind compound group. */
  boreDepth?: number;
  /** `4× Ø6.8 THRU` / `2× Ø5 ↧12` (+ counterbore/countersink symbol forms) plus the nearest designation when close. */
  text: string;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Sign-canonical axis: first significant component positive. */
function canonicalAxis(a: Vec3): Vec3 {
  const n = norm(a);
  for (const c of n) {
    if (Math.abs(c) > 1e-9) return c < 0 ? [-n[0], -n[1], -n[2]] : n;
  }
  return n;
}

/** Shortest text for a length: `6.8`, `5`, `12.25`. */
export function trimLength(v: number): string {
  return String(Number(v.toFixed(3)));
}

interface SegBase {
  axis: Vec3;
  origin: Vec3;
  /** World axial coordinates along the canonical axis: s = dot(point, axis). */
  sMin: number;
  sMax: number;
  faceIds: string[];
}
interface CylSeg extends SegBase {
  radius: number;
}
interface ConeSeg extends SegBase {
  rAtMin: number;
  rAtMax: number;
  semiAngleDeg: number;
}

function axisPerpDistance(originA: Vec3, axisA: Vec3, originB: Vec3): number {
  const d = sub(originB, originA);
  const along = dot(d, axisA);
  const rx = d[0] - axisA[0] * along;
  const ry = d[1] - axisA[1] * along;
  const rz = d[2] - axisA[2] * along;
  return Math.hypot(rx, ry, rz);
}

function pointOnAxis(origin: Vec3, axis: Vec3, s: number): Vec3 {
  const t = s - dot(origin, axis);
  return [origin[0] + axis[0] * t, origin[1] + axis[1] * t, origin[2] + axis[2] * t];
}

/**
 * Extracts the concave (hole) cylinders and cones from a welded, outward-wound
 * mesh, merging coaxial cylinder faces and recognising counterbore and
 * countersink openings. `triangleFaceId[t]` names triangle `t`'s `face-N`.
 *
 * Cylinder faces sharing a radius and an axis LINE are one hole (a drilled
 * hole is often two half-cylinders). A face whose triangle normals point away
 * from its axis is a boss/shaft and is skipped. Coaxial concave cylinders of
 * different radii meeting end-to-end become one counterbored hole; a coaxial
 * concave cone whose small end meets a cylinder end becomes one countersunk
 * hole. `cones` is optional so existing callers/tests keep working.
 */
export function extractHoles(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  triangleFaceId: ReadonlyArray<string>,
  cylinders: ReadonlyArray<CylinderFace>,
  cones: ReadonlyArray<ConeFace> = []
): DrawnHole[] {
  if (cylinders.length === 0) return [];
  const byFace = new Map(cylinders.map((c) => [c.faceId, c]));
  interface Acc {
    cyl: CylinderFace;
    axis: Vec3;
    tMin: number;
    tMax: number;
    inward: number;
    outward: number;
  }
  const acc = new Map<string, Acc>();
  const coneByFace = new Map(cones.map((c) => [c.faceId, c]));
  interface ConeAcc {
    cone: ConeFace;
    axis: Vec3;
    inward: number;
    outward: number;
    points: Vec3[];
  }
  const coneAcc = new Map<string, ConeAcc>();
  const triCount = Math.floor(indices.length / 3);
  const pt = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const triNormal = (p0: Vec3, p1: Vec3, p2: Vec3): Vec3 => {
    const e1 = sub(p1, p0);
    const e2 = sub(p2, p0);
    return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  };
  for (let t = 0; t < triCount; t++) {
    const faceId = triangleFaceId[t];
    const cyl = faceId !== undefined ? byFace.get(faceId) : undefined;
    const cone = faceId !== undefined ? coneByFace.get(faceId) : undefined;
    if (!cyl && !cone) continue;
    const p0 = pt(indices[t * 3]);
    const p1 = pt(indices[t * 3 + 1]);
    const p2 = pt(indices[t * 3 + 2]);
    const n = triNormal(p0, p1, p2);
    const c: Vec3 = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
    if (cyl) {
      let a = acc.get(cyl.faceId);
      if (!a) {
        a = { cyl, axis: norm(cyl.axisDirection), tMin: Infinity, tMax: -Infinity, inward: 0, outward: 0 };
        acc.set(cyl.faceId, a);
      }
      for (const p of [p0, p1, p2]) {
        const tt = dot(sub(p, cyl.axisLocation), a.axis);
        if (tt < a.tMin) a.tMin = tt;
        if (tt > a.tMax) a.tMax = tt;
      }
      // Face normal from winding vs the radial direction at the centroid.
      const rel = sub(c, cyl.axisLocation);
      const along = dot(rel, a.axis);
      const radial: Vec3 = [rel[0] - a.axis[0] * along, rel[1] - a.axis[1] * along, rel[2] - a.axis[2] * along];
      if (dot(n, radial) < 0) a.inward++;
      else a.outward++;
    } else if (cone) {
      let a = coneAcc.get(cone.faceId);
      if (!a) {
        a = { cone, axis: norm(cone.axisDirection), inward: 0, outward: 0, points: [] };
        coneAcc.set(cone.faceId, a);
      }
      a.points.push(p0, p1, p2);
      const rel = sub(c, cone.axisLocation);
      const along = dot(rel, a.axis);
      const radial: Vec3 = [rel[0] - a.axis[0] * along, rel[1] - a.axis[1] * along, rel[2] - a.axis[2] * along];
      if (dot(n, radial) < 0) a.inward++;
      else a.outward++;
    }
  }

  // Concave cylinder faces only.
  const concave = [...acc.values()].filter((a) => a.inward > a.outward && Number.isFinite(a.tMin));
  if (concave.length === 0) return [];

  // Model extent along each candidate axis, for the THRU decision.
  const modelExtent = (axis: Vec3): { lo: number; hi: number } => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const v = positions[i] * axis[0] + positions[i + 1] * axis[1] + positions[i + 2] * axis[2];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  };

  const cosTol = Math.cos((HOLE_AXIS_PARALLEL_DEG * Math.PI) / 180);
  // Merge faces on the same axis line + radius into one cylinder segment.
  interface Group {
    radius: number;
    axis: Vec3; // canonical
    origin: Vec3; // a point on the axis line
    faces: Acc[];
  }
  const groups: Group[] = [];
  for (const a of concave) {
    const axis = canonicalAxis(a.cyl.axisDirection);
    const found = groups.find((g) => {
      if (Math.abs(dot(g.axis, axis)) < cosTol) return false;
      if (Math.abs(g.radius - a.cyl.radius) > HOLE_RADIUS_REL_TOL * Math.max(g.radius, a.cyl.radius)) return false;
      const d = sub(a.cyl.axisLocation, g.origin);
      const along = dot(d, g.axis);
      const perp = Math.hypot(d[0] - g.axis[0] * along, d[1] - g.axis[1] * along, d[2] - g.axis[2] * along);
      return perp <= 1e-4 * Math.max(1, g.radius);
    });
    if (found) found.faces.push(a);
    else groups.push({ radius: a.cyl.radius, axis, origin: a.cyl.axisLocation, faces: [a] });
  }

  const cylSegs: CylSeg[] = groups.map((g) => {
    let sMin = Infinity;
    let sMax = -Infinity;
    for (const f of g.faces) {
      const sign = dot(norm(f.cyl.axisDirection), g.axis) >= 0 ? 1 : -1;
      const base = dot(f.cyl.axisLocation, g.axis);
      const lo = sign > 0 ? base + f.tMin : base - f.tMax;
      const hi = sign > 0 ? base + f.tMax : base - f.tMin;
      sMin = Math.min(sMin, lo);
      sMax = Math.max(sMax, hi);
    }
    return {
      radius: g.radius,
      axis: g.axis,
      origin: g.origin,
      sMin,
      sMax,
      faceIds: g.faces.map((f) => f.cyl.faceId).sort(),
    };
  });

  // Concave cone faces (countersink openings) from their triangles.
  const coneSegs: ConeSeg[] = [];
  for (const raw of coneAcc.values()) {
    if (!(raw.inward > raw.outward) || raw.points.length === 0) continue;
    const axis = canonicalAxis(raw.cone.axisDirection);
    let sMin = Infinity;
    let sMax = -Infinity;
    for (const p of raw.points) {
      const s = dot(p, axis);
      if (s < sMin) sMin = s;
      if (s > sMax) sMax = s;
    }
    if (!(sMax > sMin)) continue;
    const span = sMax - sMin;
    const endTol = 1e-4 * Math.max(1, span);
    const radiiAt = (near: number): number => {
      let sum = 0;
      let count = 0;
      for (const p of raw.points) {
        if (Math.abs(dot(p, axis) - near) > endTol) continue;
        const rel = sub(p, raw.cone.axisLocation);
        const along = dot(rel, axis);
        const rx = rel[0] - axis[0] * along;
        const ry = rel[1] - axis[1] * along;
        const rz = rel[2] - axis[2] * along;
        sum += Math.hypot(rx, ry, rz);
        count++;
      }
      return count > 0 ? sum / count : 0;
    };
    const rAtMin = radiiAt(sMin);
    const rAtMax = radiiAt(sMax);
    if (!(rAtMin > 0) || !(rAtMax > 0)) continue;
    // Merge split cone faces that cover the same axial span with the same angle/radii.
    const existing = coneSegs.find(
      (c) =>
        Math.abs(dot(c.axis, axis)) >= cosTol &&
        Math.abs(c.rAtMin - rAtMin) <= HOLE_RADIUS_REL_TOL * Math.max(1, c.rAtMin, rAtMin) &&
        Math.abs(c.rAtMax - rAtMax) <= HOLE_RADIUS_REL_TOL * Math.max(1, c.rAtMax, rAtMax) &&
        Math.abs(c.semiAngleDeg - Math.abs(raw.cone.semiAngleDeg)) <= 1 &&
        Math.abs(c.sMin - sMin) <= endTol &&
        Math.abs(c.sMax - sMax) <= endTol &&
        axisPerpDistance(c.origin, c.axis, raw.cone.axisLocation) <= 1e-4 * Math.max(1, rAtMin, rAtMax)
    );
    if (existing) {
      if (!existing.faceIds.includes(raw.cone.faceId)) existing.faceIds.push(raw.cone.faceId);
    } else {
      coneSegs.push({
        axis,
        origin: raw.cone.axisLocation,
        sMin,
        sMax,
        rAtMin,
        rAtMax,
        semiAngleDeg: Math.abs(raw.cone.semiAngleDeg),
        faceIds: [raw.cone.faceId],
      });
    }
  }

  // Cluster all concave segments by common axis line.
  interface Cluster {
    axis: Vec3;
    origin: Vec3;
    cyls: CylSeg[];
    cones: ConeSeg[];
  }
  const clusters: Cluster[] = [];
  const clusterOf = (axis: Vec3, origin: Vec3, radiusForTol: number): Cluster => {
    const existing = clusters.find((c) => {
      if (Math.abs(dot(c.axis, axis)) < cosTol) return false;
      return axisPerpDistance(c.origin, c.axis, origin) <= 1e-4 * Math.max(1, radiusForTol);
    });
    if (existing) return existing;
    const c: Cluster = { axis, origin, cyls: [], cones: [] };
    clusters.push(c);
    return c;
  };
  for (const s of cylSegs) clusterOf(s.axis, s.origin, s.radius).cyls.push(s);
  for (const s of coneSegs) clusterOf(s.axis, s.origin, Math.max(s.rAtMin, s.rAtMax)).cones.push(s);

  const holes: DrawnHole[] = [];
  for (const cluster of clusters) {
    const ext = modelExtent(cluster.axis);
    const tol = Math.max(1e-6, 1e-4 * Math.max(1, ext.hi - ext.lo));
    const rTol = (a: number, b: number): number => 1e-4 * Math.max(1, a, b);
    const usedCyl = new Set<CylSeg>();
    const usedCone = new Set<ConeSeg>();

    const buildHole = (
      main: CylSeg,
      segmentMin: number,
      segmentMax: number,
      allFaceIds: string[],
      extra: Partial<DrawnHole> & { boreDepth?: number }
    ): DrawnHole => {
      const spanMin = Math.min(segmentMin, main.sMin);
      const spanMax = Math.max(segmentMax, main.sMax);
      const mid = (spanMin + spanMax) / 2;
      const throughTol = 1e-3 * Math.max(1, ext.hi - ext.lo);
      const through = spanMin <= ext.lo + throughTol && spanMax >= ext.hi - throughTol;
      const originS = dot(cluster.origin, cluster.axis);
      return {
        centre: pointOnAxis(cluster.origin, cluster.axis, mid),
        axis: cluster.axis,
        radius: main.radius,
        tMin: spanMin - originS,
        tMax: spanMax - originS,
        depth: spanMax - spanMin,
        through,
        faceIds: [...new Set(allFaceIds)].sort(),
        ...extra,
      };
    };

    // Counterbores: a wider coaxial cylinder meeting a narrower one end-to-end.
    const cylsByRadius = [...cluster.cyls].sort((a, b) => b.radius - a.radius || a.sMin - b.sMin);
    for (const large of cylsByRadius) {
      if (usedCyl.has(large)) continue;
      const small = cylsByRadius.find(
        (c) =>
          c !== large &&
          !usedCyl.has(c) &&
          c.radius < large.radius - rTol(large.radius, c.radius) &&
          (Math.abs(large.sMin - c.sMax) <= tol || Math.abs(large.sMax - c.sMin) <= tol)
      );
      if (!small) continue;
      usedCyl.add(large);
      usedCyl.add(small);
      const minS = Math.min(large.sMin, small.sMin);
      const maxS = Math.max(large.sMax, small.sMax);
      holes.push(
        buildHole(small, minS, maxS, [...large.faceIds, ...small.faceIds], {
          counterbore: { diameter: 2 * large.radius, depth: large.sMax - large.sMin },
          boreDepth: small.sMax - small.sMin,
        })
      );
    }

    // Countersinks: a remaining cylinder joined at one end to a coaxial cone's small end.
    for (const cyl of cluster.cyls) {
      if (usedCyl.has(cyl)) continue;
      const match = cluster.cones.find((cone) => {
        if (usedCone.has(cone)) return false;
        const smallAtMin = cone.rAtMin <= cone.rAtMax;
        const smallS = smallAtMin ? cone.sMin : cone.sMax;
        const smallR = smallAtMin ? cone.rAtMin : cone.rAtMax;
        const bigR = smallAtMin ? cone.rAtMax : cone.rAtMin;
        if (Math.abs(smallR - cyl.radius) > rTol(smallR, cyl.radius)) return false;
        if (!(bigR > smallR * (1 + 1e-6))) return false;
        const joins = smallAtMin ? Math.abs(cone.sMin - cyl.sMax) <= tol : Math.abs(cone.sMax - cyl.sMin) <= tol;
        return joins;
      });
      if (!match) continue;
      usedCyl.add(cyl);
      usedCone.add(match);
      const minS = Math.min(cyl.sMin, match.sMin);
      const maxS = Math.max(cyl.sMax, match.sMax);
      const outerRadius = Math.max(match.rAtMin, match.rAtMax);
      holes.push(
        buildHole(cyl, minS, maxS, [...cyl.faceIds, ...match.faceIds], {
          countersink: {
            diameter: 2 * outerRadius,
            angleDeg: 2 * match.semiAngleDeg,
            depth: match.sMax - match.sMin,
          },
          boreDepth: cyl.sMax - cyl.sMin,
        })
      );
    }

    // Remaining cylinders are plain holes (unchanged semantics).
    for (const cyl of cluster.cyls) {
      if (usedCyl.has(cyl)) continue;
      usedCyl.add(cyl);
      holes.push(buildHole(cyl, cyl.sMin, cyl.sMax, cyl.faceIds, {}));
    }
  }
  return holes;
}

function sameCompound(a: DrawnHole, b: DrawnHole): boolean {
  if (!!a.counterbore !== !!b.counterbore || !!a.countersink !== !!b.countersink) return false;
  if (a.counterbore && b.counterbore) {
    if (Math.abs(a.counterbore.diameter - b.counterbore.diameter) > HOLE_RADIUS_REL_TOL * Math.max(1, a.counterbore.diameter, b.counterbore.diameter)) return false;
    if (Math.abs(a.counterbore.depth - b.counterbore.depth) > 1e-3 * Math.max(1, a.counterbore.depth, b.counterbore.depth)) return false;
  }
  if (a.countersink && b.countersink) {
    if (Math.abs(a.countersink.diameter - b.countersink.diameter) > HOLE_RADIUS_REL_TOL * Math.max(1, a.countersink.diameter, b.countersink.diameter)) return false;
    if (Math.abs(a.countersink.angleDeg - b.countersink.angleDeg) > 0.5) return false;
    if (Math.abs(a.countersink.depth - b.countersink.depth) > 1e-3 * Math.max(1, a.countersink.depth, b.countersink.depth)) return false;
  }
  const boreA = a.boreDepth ?? a.depth;
  const boreB = b.boreDepth ?? b.depth;
  if (Math.abs(boreA - boreB) > 1e-3 * Math.max(1, boreA, boreB)) return false;
  return true;
}

/** Groups holes of the same size, axis, through/blind class and compound geometry into callouts. */
export function groupHoleCallouts(holes: ReadonlyArray<DrawnHole>): HoleCalloutGroup[] {
  const cosTol = Math.cos((HOLE_AXIS_PARALLEL_DEG * Math.PI) / 180);
  const out: HoleCalloutGroup[] = [];
  for (const h of holes) {
    const g = out.find(
      (x) =>
        Math.abs(dot(x.axis, h.axis)) >= cosTol &&
        Math.abs(x.radius - h.radius) <= HOLE_RADIUS_REL_TOL * Math.max(x.radius, h.radius) &&
        x.through === h.through &&
        (h.through || Math.abs((x.depth ?? 0) - h.depth) <= 1e-3 * Math.max(1, h.depth)) &&
        sameCompound(x.holes[0], h)
    );
    if (g) g.holes.push(h);
    else
      out.push({
        radius: h.radius,
        diameter: 2 * h.radius,
        axis: h.axis,
        through: h.through,
        depth: h.through ? null : h.depth,
        holes: [h],
        ...(h.counterbore ? { counterbore: h.counterbore } : {}),
        ...(h.countersink ? { countersink: h.countersink } : {}),
        ...(h.boreDepth !== undefined ? { boreDepth: h.boreDepth } : {}),
        text: "",
      });
  }
  for (const g of out) {
    const near = nearestHoleDesignation(g.diameter);
    const desig =
      near && Math.abs(near.delta) <= 0.05 * Math.max(g.diameter, 1)
        ? ` (${near.designation} ${near.column === "tapDrill" ? "TAP DRILL" : "CLEARANCE"})`
        : "";
    const stemTail = g.through ? "THRU" : `↧${trimLength(g.boreDepth ?? g.depth ?? 0)}`;
    if (g.counterbore) {
      g.text = `${g.holes.length}× ⌴ Ø${trimLength(g.counterbore.diameter)} ↧${trimLength(g.counterbore.depth)}, Ø${trimLength(g.diameter)} ${stemTail}${desig}`;
    } else if (g.countersink) {
      g.text = `${g.holes.length}× ⌵ Ø${trimLength(g.countersink.diameter)} × ${trimLength(g.countersink.angleDeg)}° ↧${trimLength(g.countersink.depth)}, Ø${trimLength(g.diameter)} ${stemTail}${desig}`;
    } else {
      const tail = g.through ? "THRU" : `↧${trimLength(g.depth ?? 0)}`;
      g.text = `${g.holes.length}× Ø${trimLength(g.diameter)} ${tail}${desig}`;
    }
  }
  return out.sort((a, b) => a.diameter - b.diameter || b.holes.length - a.holes.length);
}
