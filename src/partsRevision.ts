/**
 * Carrying Parts to a new revision of a model file. Pure; the kernel half that
 * measures both files is `partsRevisionHost.ts`.
 *
 * The ids in a Part are positions in one file, so they mean nothing in the next
 * revision. Each entity is looked for by where it is and what it is:
 *
 * - `same`: one entity of the new file has the same place, size and surface.
 * - `changed`: it lies on the same surface and is the only one there, but its
 *   outline differs (a plate face after a hole moved).
 * - `review`: there are candidates, and a person has to choose. A hole that moved
 *   is here even with a single candidate.
 * - `lost`: nothing fits.
 *
 * Only the first two are carried without asking. Before any of this the two
 * files are brought into one frame, because a revision is sometimes exported in
 * other units or with another axis up.
 */
import type { SurfaceParams } from "./entityFacts";
import type { RebindKind, Vec3 } from "./entityRebind";
import type { Part } from "./protocol";

export interface RevisionEntity {
  id: string;
  kind: RebindKind;
  /** Centre and size of the bounding box. */
  centre: Vec3;
  size: Vec3;
  /** Volume, area or length; 0 for a point. */
  measure: number;
  /** Surface or curve type. */
  type?: string;
  /** A plane's normal points out of the material. */
  surface?: SurfaceParams;
  /** Direction of a straight edge. */
  direction?: Vec3;
  /** The solid a face or edge belongs to. */
  solid?: string;
}

export interface RevisionFrame {
  kind: "same" | "converted" | "unknown";
  /** New position = scale * rotation * old position + translation. */
  scale: number;
  rotation: number[];
  translation: Vec3;
  /** In words; absent when the files already share a frame. */
  text?: string;
}

export interface RevisionOption {
  ids: string[];
  /** What distinguishes this candidate. */
  text: string;
}
export interface RevisionEntityMatch {
  id: string;
  status: "same" | "changed" | "review" | "lost";
  /** Carried ids when `same` or `changed`. */
  newIds: string[];
  text?: string;
  /** Candidates, best first, when `review`. */
  options?: RevisionOption[];
}
export type PartRevisionStatus = "kept" | "partly" | "review" | "lost";
export interface PartRevision {
  name: string;
  status: PartRevisionStatus;
  entities: RevisionEntityMatch[];
}
export interface PartsRevision {
  frame: RevisionFrame;
  parts: PartRevision[];
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): number => Math.hypot(...a);
const turn = (r: readonly number[], v: Vec3): Vec3 => [0, 3, 6].map((i) => r[i]! * v[0] + r[i + 1]! * v[1] + r[i + 2]! * v[2]) as Vec3;
const relative = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12);
const length = (n: number): string => `${Number(n.toPrecision(4))}`;

/** The 24 rotations that take axes to axes, identity first. */
const ROTATIONS: number[][] = (() => {
  const out: number[][] = [];
  for (const [a, b, c] of [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [1, 0, 2], [2, 1, 0]]) {
    const odd = (a === 0 && b === 2) || (a === 1 && b === 0) || (a === 2 && b === 1);
    for (let s = 0; s < 8; s++) {
      const signs = [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1];
      if (signs[0]! * signs[1]! * signs[2]! * (odd ? -1 : 1) < 0) continue;
      const m = new Array<number>(9).fill(0);
      m[a!] = signs[0]!; m[3 + b!] = signs[1]!; m[6 + c!] = signs[2]!;
      out.push(m);
    }
  }
  return out;
})();

const SCALES: [number, string][] = [
  [1, ""], [25.4, "the old file read inches as millimetres"], [1 / 25.4, "the new file reads inches as millimetres"],
  [10, "the units differ by a factor of 10"], [0.1, "the units differ by a factor of 10"],
  [1000, "the units differ by a factor of 1000"], [0.001, "the units differ by a factor of 1000"],
  [304.8, "the old file read feet as millimetres"], [1 / 304.8, "the new file reads feet as millimetres"],
];

const extent = (list: readonly RevisionEntity[]): number => {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const e of list) for (let k = 0; k < 3; k++) {
    low[k] = Math.min(low[k]!, e.centre[k]! - e.size[k]! / 2);
    high[k] = Math.max(high[k]!, e.centre[k]! + e.size[k]! / 2);
  }
  return list.length ? Math.hypot(high[0]! - low[0]!, high[1]! - low[1]!, high[2]! - low[2]!) : 0;
};

/** Finds entities near a point. */
class Grid {
  private readonly cells = new Map<string, RevisionEntity[]>();
  constructor(list: readonly RevisionEntity[], private readonly step: number) {
    for (const e of list) {
      const key = this.key(e.centre, 0, 0, 0);
      (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push(e);
    }
  }
  private key(p: Vec3, i: number, j: number, k: number): string {
    return `${Math.floor(p[0] / this.step) + i},${Math.floor(p[1] / this.step) + j},${Math.floor(p[2] / this.step) + k}`;
  }
  near(p: Vec3): RevisionEntity[] {
    const out: RevisionEntity[] = [];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      for (const e of this.cells.get(this.key(p, i, j, k)) ?? []) if (norm(sub(e.centre, p)) <= this.step) out.push(e);
    }
    return out;
  }
}

const MEASURE_TOLERANCE = 1e-3;
const sameSize = (a: RevisionEntity, b: RevisionEntity, tolerance: number): boolean =>
  a.kind === b.kind && (a.type ?? "") === (b.type ?? "") && relative(a.measure, b.measure) <= MEASURE_TOLERANCE && a.size.every((s, k) => Math.abs(s - b.size[k]!) <= 4 * tolerance);

function moved(e: RevisionEntity, f: RevisionFrame): RevisionEntity {
  if (f.kind !== "converted") return e;
  const point = (p: Vec3): Vec3 => turn(f.rotation, p).map((v, k) => f.scale * v + f.translation[k]!) as Vec3;
  const dir = (d: Vec3): Vec3 => turn(f.rotation, d);
  const s = e.surface;
  const surface: SurfaceParams | undefined =
    !s ? undefined
    : s.kind === "plane" ? { ...s, origin: point(s.origin), normal: dir(s.normal) }
    : s.kind === "sphere" ? { ...s, center: point(s.center), radius: s.radius * f.scale }
    : s.kind === "cylinder" ? { ...s, axisLocation: point(s.axisLocation), axisDirection: dir(s.axisDirection), radius: s.radius * f.scale }
    : s.kind === "torus" ? { ...s, axisLocation: point(s.axisLocation), axisDirection: dir(s.axisDirection), majorRadius: s.majorRadius * f.scale, minorRadius: s.minorRadius * f.scale }
    : { ...s, axisLocation: point(s.axisLocation), axisDirection: dir(s.axisDirection), apex: point(s.apex), refRadius: s.refRadius * f.scale };
  return {
    ...e,
    centre: point(e.centre),
    size: turn(f.rotation.map(Math.abs), e.size).map((v) => v * f.scale) as Vec3,
    measure: e.measure * f.scale ** ({ solid: 3, face: 2, edge: 1, point: 0 } as const)[e.kind],
    ...(surface ? { surface } : {}),
    ...(e.direction ? { direction: dir(e.direction) } : {}),
  };
}

/** The change of units, axes and position that makes most of the old faces coincide with new ones. */
export function revisionFrame(before: readonly RevisionEntity[], after: readonly RevisionEntity[]): RevisionFrame {
  const same: RevisionFrame = { kind: "same", scale: 1, rotation: IDENTITY, translation: [0, 0, 0] };
  const kind = before.some((e) => e.kind === "face") && after.some((e) => e.kind === "face") ? "face" : "edge";
  const a = before.filter((e) => e.kind === kind), b = after.filter((e) => e.kind === kind);
  if (!a.length || !b.length) return { ...same, kind: "unknown" };
  const tolerance = Math.max(extent(b) * 1e-4, 1e-6);
  const grid = new Grid(b, tolerance);
  const count = (f: RevisionFrame): number => a.filter((e) => { const m = moved(e, f); return grid.near(m.centre).some((n) => sameSize(m, n, tolerance)); }).length;
  const stay = count(same);
  // A mostly coincident model needs no search, and a symmetric one must not be turned.
  if (stay >= a.length / 2) return same;

  const byMeasure = [...b].sort((x, y) => x.measure - y.measure);
  const withMeasure = (m: number): RevisionEntity[] => {
    let low = 0, high = byMeasure.length;
    while (low < high) { const mid = (low + high) >> 1; if (byMeasure[mid]!.measure < m * (1 - MEASURE_TOLERANCE)) low = mid + 1; else high = mid; }
    const out: RevisionEntity[] = [];
    for (let i = low; i < byMeasure.length && byMeasure[i]!.measure <= m * (1 + MEASURE_TOLERANCE); i++) out.push(byMeasure[i]!);
    return out;
  };
  // The rarest sizes say the most about a shift; a thousand equal holes say little and cost a lot.
  let best = same, votesOfBest = stay;
  for (const [scale, unitText] of SCALES) {
    const pairs = a.map((e) => ({ e, like: withMeasure(e.measure * (kind === "face" ? scale * scale : scale)).filter((n) => n.type === e.type) }))
      .filter((p) => p.like.length > 0 && p.like.length <= 40).sort((x, y) => x.like.length - y.like.length).slice(0, 200);
    if (pairs.length <= votesOfBest * 0.2) continue;
    for (const rotation of ROTATIONS) {
      const votes = new Map<string, { n: number; t: Vec3 }>();
      for (const { e, like } of pairs) {
        const c = turn(rotation, e.centre).map((v) => v * scale) as Vec3;
        for (const n of like) {
          const t = sub(n.centre, c);
          const key = t.map((v) => Math.round(v / (4 * tolerance))).join();
          const vote = votes.get(key);
          if (vote) vote.n++; else votes.set(key, { n: 1, t });
        }
      }
      let top: { n: number; t: Vec3 } | undefined;
      for (const v of votes.values()) if (!top || v.n > top.n) top = v;
      if (!top) continue;
      const shifted = norm(top.t) > 10 * tolerance;
      const turned = rotation !== ROTATIONS[0];
      const texts = [unitText, turned ? "the axes are turned" : "", shifted ? `the model is moved by ${top.t.map(length).join(", ")}` : ""].filter(Boolean);
      const frame: RevisionFrame = { kind: "converted", scale, rotation, translation: top.t, text: texts.join("; ") };
      const found = count(frame);
      // Clearly better, not merely different: identity comes first, then no rotation.
      if (found > votesOfBest * 1.2 && found >= Math.max(3, a.length / 4)) { best = frame; votesOfBest = found; }
    }
  }
  return best === same && stay === 0 ? { ...same, kind: "unknown", text: "no face of the old file is the same in the new one" } : best;
}

/** Whether two faces or edges lie on the same surface or line, wherever their outlines are. */
function sameCarrier(a: RevisionEntity, b: RevisionEntity, tolerance: number): boolean {
  const parallel = (u: Vec3, v: Vec3): boolean => Math.abs(dot(u, v)) > 1 - 1e-8;
  const offAxis = (p: Vec3, q: Vec3, d: Vec3): number => { const w = sub(p, q); return norm(sub(w, d.map((v) => v * dot(w, d)) as Vec3)); };
  const near = (x: number, y: number): boolean => Math.abs(x - y) <= tolerance;
  if (a.kind === "edge") return !!a.direction && !!b.direction && parallel(a.direction, b.direction) && offAxis(b.centre, a.centre, a.direction) <= tolerance;
  const s = a.surface, t = b.surface;
  if (!s || !t) return false;
  if (s.kind === "plane" && t.kind === "plane") return dot(s.normal, t.normal) > 1 - 1e-8 && Math.abs(dot(sub(b.centre, a.centre), s.normal)) <= tolerance;
  if (s.kind === "sphere" && t.kind === "sphere") return near(s.radius, t.radius) && norm(sub(s.center, t.center)) <= tolerance;
  if (s.kind === "cylinder" && t.kind === "cylinder") return near(s.radius, t.radius) && parallel(s.axisDirection, t.axisDirection) && offAxis(t.axisLocation, s.axisLocation, s.axisDirection) <= tolerance;
  if (s.kind === "cone" && t.kind === "cone") return Math.abs(Math.abs(s.semiAngleDeg) - Math.abs(t.semiAngleDeg)) < 1e-3 && parallel(s.axisDirection, t.axisDirection) && norm(sub(s.apex, t.apex)) <= tolerance;
  if (s.kind === "torus" && t.kind === "torus") return near(s.majorRadius, t.majorRadius) && near(s.minorRadius, t.minorRadius) && parallel(s.axisDirection, t.axisDirection) && norm(sub(s.axisLocation, t.axisLocation)) <= tolerance;
  return false;
}

const overlap = (a: RevisionEntity, b: RevisionEntity, tolerance: number): boolean =>
  a.centre.every((c, k) => Math.abs(c - b.centre[k]!) <= (a.size[k]! + b.size[k]!) / 2 + tolerance);

const radiusOf = (e: RevisionEntity): number | undefined => (e.surface && "radius" in e.surface ? e.surface.radius : undefined);

/** What is different about a candidate, for the person choosing. */
function difference(a: RevisionEntity, b: RevisionEntity, tolerance: number): string {
  const out: string[] = [];
  const shift = sub(b.centre, a.centre);
  if (norm(shift) > tolerance) out.push(`moved by ${shift.map((v) => length(Math.abs(v) < tolerance ? 0 : v)).join(", ")}`);
  const [r, q] = [radiusOf(a), radiusOf(b)];
  if (r !== undefined && q !== undefined && Math.abs(r - q) > tolerance) out.push(`radius ${length(r)} → ${length(q)}`);
  else if (relative(a.measure, b.measure) > MEASURE_TOLERANCE) out.push(`${{ solid: "volume", face: "area", edge: "length", point: "" }[a.kind]} ${length(a.measure)} → ${length(b.measure)}`);
  return out.join("; ") || "same place and size";
}

const MAX_OPTIONS = 5;

/** Looks for every entity the Parts name. `before` and `after` hold all entities of each file. */
export function matchPartsRevision(parts: readonly Part[], before: readonly RevisionEntity[], after: readonly RevisionEntity[]): PartsRevision {
  const frame = revisionFrame(before, after);
  const old = before.map((e) => moved(e, frame));
  const byId = new Map(old.map((e) => [e.id, e]));
  const diagonal = extent(after);
  const tolerance = Math.max(diagonal * 1e-4, 1e-6);

  /** Old id to the one new id that is in the same place, and the new ids thereby spoken for. */
  const exact = new Map<string, string>();
  const taken = new Set<string>();
  const ties = new Map<string, RevisionEntity[]>();
  for (const kind of ["solid", "face", "edge", "point"] as const) {
    const grid = new Grid(after.filter((e) => e.kind === kind), tolerance);
    const oldGrid = new Grid(old.filter((e) => e.kind === kind), tolerance);
    for (const e of old) {
      if (e.kind !== kind) continue;
      let found = grid.near(e.centre).filter((n) => sameSize(e, n, tolerance) && (!e.surface || !n.surface || sameCarrier(e, n, 4 * tolerance)));
      // Two parts in contact have coincident faces and edges: take the one on the same solid.
      const home = e.solid && exact.get(e.solid);
      const there = found.filter((n) => n.solid === home);
      found = there.length ? there : home ? found.filter((n) => !n.solid) : found;
      // Doubled points and straight lines are the same geometry, so their order pairs them.
      if (found.length > 1 && (kind === "point" || e.direction)) {
        const twins = oldGrid.near(e.centre).filter((o) => o.solid === e.solid && sameSize(e, o, tolerance));
        if (twins.length === found.length) found = [found[twins.indexOf(e)]!];
      }
      if (found.length === 1) { exact.set(e.id, found[0]!.id); taken.add(found[0]!.id); } else if (found.length > 1) ties.set(e.id, found);
    }
  }
  const newById = new Map(after.map((e) => [e.id, e]));
  const openOld = old.filter((e) => !exact.has(e.id) && !ties.has(e.id));
  const openNew = after.filter((e) => !taken.has(e.id));
  /** False for a face of a solid that is known to be another old solid. */
  const plausible = (e: RevisionEntity, n: RevisionEntity): boolean => !n.solid || !taken.has(n.solid) || (!!e.solid && exact.get(e.solid) === n.solid);

  const solid = (e: RevisionEntity): RevisionEntityMatch => {
    // The solid that now holds its faces, unchanged or with another outline.
    const votes = new Map<string, number>();
    for (const f of old) {
      if (f.solid !== e.id) continue;
      const s = newById.get(exact.get(f.id) ?? match(f.id).newIds[0] ?? "")?.solid;
      if (s) votes.set(s, (votes.get(s) ?? 0) + 1);
    }
    const ranked = [...votes].sort((x, y) => y[1] - x[1]);
    const rivals = (id: string): boolean => old.some((o) => o.kind === "solid" && o.id !== e.id && old.some((f) => f.solid === o.id && exact.has(f.id) && newById.get(exact.get(f.id)!)?.solid === id));
    if (ranked.length === 1 && !rivals(ranked[0]![0])) return { id: e.id, status: "changed", newIds: [ranked[0]![0]], text: difference(e, newById.get(ranked[0]![0])!, tolerance) };
    if (ranked.length) return { id: e.id, status: "review", newIds: [], text: ranked.length > 1 ? "its faces are now on several solids" : "another solid was merged into it", options: ranked.slice(0, MAX_OPTIONS).map(([id, n]) => ({ ids: [id], text: `holds ${n} of its faces` })) };
    return choose(e);
  };
  /** Candidates that are not on the same surface: always a person's decision. */
  const choose = (e: RevisionEntity): RevisionEntityMatch => {
    const score = (n: RevisionEntity): number => norm(sub(n.centre, e.centre)) / diagonal + 0.3 * relative(n.measure, e.measure);
    const parallel = (n: RevisionEntity): boolean => {
      const d = (x: RevisionEntity): Vec3 | undefined => x.direction ?? (x.surface?.kind === "plane" ? x.surface.normal : x.surface && "axisDirection" in x.surface ? x.surface.axisDirection : undefined);
      const [u, v] = [d(e), d(n)];
      return !u || !v || (e.surface?.kind === "plane" ? dot(u, v) : Math.abs(dot(u, v))) > 0.99;
    };
    const limit = e.kind === "point" ? 0.1 : 0.5;
    const found = openNew.filter((n) => n.kind === e.kind && n.type === e.type && parallel(n) && plausible(e, n)).map((n) => ({ n, s: score(n) })).filter((c) => c.s <= limit).sort((x, y) => x.s - y.s).slice(0, MAX_OPTIONS);
    if (!found.length) return { id: e.id, status: "lost", newIds: [], text: "nothing like it in the new file" };
    return { id: e.id, status: "review", newIds: [], text: found.length === 1 ? "only one candidate" : `${found.length} candidates`, options: found.map(({ n }) => ({ ids: [n.id], text: difference(e, n, tolerance) })) };
  };
  const match = (id: string): RevisionEntityMatch => {
    const e = byId.get(id);
    if (!e) return { id, status: "lost", newIds: [], text: "it was not in the old file either" };
    const at = exact.get(id);
    if (at) return { id, status: "same", newIds: [at] };
    const tie = ties.get(id);
    if (tie) return { id, status: "review", newIds: [], text: `${tie.length} in the same place`, options: tie.slice(0, MAX_OPTIONS).map((n) => ({ ids: [n.id], text: n.solid ? `on ${n.solid}` : "same place and size" })) };
    if (e.kind === "solid") return solid(e);
    const here = openNew.filter((n) => n.kind === e.kind && n.type === e.type && plausible(e, n) && sameCarrier(e, n, tolerance) && overlap(e, n, tolerance));
    if (!here.length) return choose(e);
    const neighbours = openOld.filter((o) => o.id !== e.id && o.kind === e.kind && o.type === e.type && here.some((n) => sameCarrier(o, n, tolerance) && overlap(o, n, tolerance)));
    if (here.length === 1 && !neighbours.length) return { id, status: "changed", newIds: [here[0]!.id], text: difference(e, here[0]!, tolerance) };
    here.sort((x, y) => norm(sub(x.centre, e.centre)) - norm(sub(y.centre, e.centre)));
    const options: RevisionOption[] = here.slice(0, MAX_OPTIONS).map((n) => ({ ids: [n.id], text: difference(e, n, tolerance) }));
    // After a split all pieces are the likely answer; separate faces were never one.
    if (here.length > 1) options[neighbours.length ? "push" : "unshift"]({ ids: here.map((n) => n.id), text: `all ${here.length} pieces` });
    return { id, status: "review", newIds: [], text: here.length === 1 ? "merged with a neighbour that was separate" : neighbours.length ? "several pieces on the same surface" : `split into ${here.length} pieces`, options };
  };

  /** Without one face in common, nothing shows that both files are placed alike. */
  const unsure = (m: RevisionEntityMatch): RevisionEntityMatch =>
    frame.kind === "unknown" && m.status === "changed" ? { id: m.id, status: "review", newIds: [], text: "only one candidate", options: [{ ids: m.newIds, text: m.text ?? "same surface" }] } : m;

  return {
    frame,
    parts: parts.map((p) => {
      const entities = [...p.volumes, ...p.surfaces, ...p.lines, ...p.points].map(match).map(unsure);
      const has = (s: RevisionEntityMatch["status"]): boolean => entities.some((m) => m.status === s);
      const carried = has("same") || has("changed");
      return { name: p.name, entities, status: has("review") ? "review" : !has("lost") ? "kept" : carried ? "partly" : "lost" };
    }),
  };
}

/** Chosen new ids for an old id under review; an empty list leaves it out. */
export type RevisionChoices = Record<string, string[]>;

/** Old ids under review that `choices` says nothing valid about. */
export function openReviews(revision: PartsRevision, choices: RevisionChoices): string[] {
  return [...new Set(revision.parts.flatMap((p) => p.entities.filter((m) => {
    if (m.status !== "review") return false;
    const c = choices[m.id];
    return !c || (c.length > 0 && !m.options!.some((o) => o.ids.join() === c.join()));
  }).map((m) => m.id)))];
}

/**
 * The Parts on the new file's ids. Every other property travels, except a rule
 * bound to one of the old file's edits. Parts left without any entity are not
 * carried; `left` names them.
 */
export function carriedParts(parts: readonly Part[], revision: PartsRevision, choices: RevisionChoices = {}): { parts: Part[]; left: string[] } {
  const out: Part[] = [];
  const left: string[] = [];
  parts.forEach((p, i) => {
    const ids = new Map(revision.parts[i]!.entities.map((m) => [m.id, m.status === "review" ? choices[m.id] ?? [] : m.newIds]));
    const field = (list: string[]): string[] => [...new Set(list.flatMap((id) => ids.get(id) ?? []))];
    const { selector, selectorOpKind, ...rest } = p;
    const next: Part = { ...rest, ...(selector && selectorOpKind === "scene" ? { selector, selectorOpKind } : {}), volumes: field(p.volumes), surfaces: field(p.surfaces), lines: field(p.lines), points: field(p.points) };
    const empty = (q: Part): boolean => !q.volumes.length && !q.surfaces.length && !q.lines.length && !q.points.length;
    if (empty(next) && !empty(p)) left.push(p.name);
    else out.push(next);
  });
  return { parts: out, left };
}

/** `carried` joined to the Parts the new file already has; a Part of the same name is replaced. */
export function mergeCarriedParts(existing: readonly Part[], carried: readonly Part[]): { parts: Part[]; replaced: string[] } {
  const names = new Set(carried.map((p) => p.name));
  return { parts: [...existing.filter((p) => !names.has(p.name)), ...carried], replaced: existing.filter((p) => names.has(p.name)).map((p) => p.name) };
}
