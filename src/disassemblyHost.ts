/**
 * Reads the parts of an assembly off the model and answers "can this part come
 * out?" and "in what order does it come apart?". `disassembly.ts` decides on
 * triangles; every clear way is then tried with the exact shapes at a few
 * places along it, and a way that fails there is taken back and planned anew.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, bboxExtent, collectFaces, collectSolids, combineSolids, faceSurfaceInfo } from "./occtOperations";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "./brepGProp";
import { tessellateByGroup } from "./meshExtract";
import { checkRemoval, planDisassembly, RemovalCheck, candidateAxes, stepsBefore, type DisassemblyPlan, type PlanUnit, type RemovalAnswer } from "./disassembly";
import { cross, dot, solidOf, unit } from "./partRemoval";
import type { BRepFormat } from "./massProperties";
import type { EditOp, OpOutcome, Vec3 } from "./editOps";

/** What moves as one: a Part with its solids, or one solid. */
export interface UnitSpec {
  id: string;
  name: string;
  solids: string[];
}

export interface RemovalOptions {
  /** Overlaps up to this wide are ignored: threads and press fits, mm. */
  allowance?: number;
  /** Comparisons of exact shapes at the most. 0 leaves the answer to the triangles. */
  maxChecks?: number;
}

interface Checked {
  /** Every clear way was tried with the exact shapes. */
  confirmed: boolean;
  exactChecks: number;
  /** Two parts count as meeting when their collision is wider than this, mm: the allowance and the rounding of the triangles. */
  threshold: number;
  /** Units that are in the model, in order, the solids without a Part included. */
  units: UnitSpec[];
  warnings: string[];
}

export type RemovalReport = RemovalAnswer & Checked;
export type PlanReport = DisassemblyPlan & Checked;

export const DEFAULT_MAX_CHECKS = 300;
/** More parts than this take minutes to compare with each other. */
export const MAX_UNITS = 200;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Cleanup = Array<{ delete(): void }>;

interface Assembly {
  specs: UnitSpec[];
  units: PlanUnit[];
  slack: number;
  warnings: string[];
  /** Exact overlap of two units with the first one moved: its volume and how thick it is. `null` when the kernel gives no answer. */
  overlap(a: number, b: number, move: Vec3): { volume: number; thickness: number } | null;
}

function readAssembly(oc: any, shape: any, wanted: readonly UnitSpec[], cleanup: Cleanup): Assembly {
  const warnings: string[] = [], solids = collectSolids(oc, shape, cleanup), handles = new Map(solids.map((s) => [s.id, s.solid]));
  const owner = new Map<string, string>(), specs: UnitSpec[] = [];
  for (const u of wanted) {
    const own = u.solids.filter((id) => handles.has(id) && !owner.has(id));
    const shared = u.solids.filter((id) => owner.has(id));
    if (shared.length) warnings.push(`${shared.join(", ")} is in "${owner.get(shared[0]!)}" and in "${u.name}". It moves with the first one.`);
    for (const id of own) owner.set(id, u.name);
    if (own.length) specs.push({ ...u, solids: own });
  }
  for (const { id } of solids) if (!owner.has(id)) specs.push({ id, name: id, solids: [id] });
  if (specs.length < 2) throw new Error(solids.length < 2 ? "The model has only one solid, so nothing can be taken apart." : "All solids are in one Part, so nothing can be taken apart. Give the parts of the assembly a Part each.");
  if (specs.length > MAX_UNITS) throw new Error(`The model has ${specs.length} parts that could move. At most ${MAX_UNITS} can be compared: group solids that belong together into one Part.`);

  const box = bboxExtent(oc, shape, cleanup), size = Math.hypot(...box.max.map((x, k) => x - box.min[k]!));
  // Fine on small things, and not finer than it helps on large ones.
  const linear = Math.min(size / 2000, Math.max(0.05, size / 8000));
  const groups = new Map(tessellateByGroup(oc, shape, { linearDeflection: linear, angularDeflectionRad: 0.3 }).map((g) => [g.id, g]));
  const faces = collectFaces(oc, shape, cleanup);
  const units = specs.map((spec): PlanUnit => {
    const positions: number[] = [], indices: number[] = [], seen: Array<{ axis: Vec3; area: number }> = [];
    for (const id of spec.solids) for (const face of groups.get(id)?.faces ?? []) {
      const { positions: p, indices: tri } = face.buffers, first = positions.length / 3;
      for (const x of p) positions.push(x);
      for (const i of tri) indices.push(first + i);
      const info = faceSurfaceInfo(oc, faces[Number(face.faceId.slice(5))], cleanup), area = areaOf(p, tri);
      const axis = info.params?.kind === "cylinder" || info.params?.kind === "cone" ? info.params.axisDirection : info.type === "plane" ? normalOf(p, tri) : undefined;
      if (!axis) continue;
      const same = seen.find((s) => Math.abs(dot(s.axis, axis)) > 0.99996);
      if (same) same.area += area;
      else seen.push({ axis, area });
    }
    const made: PlanUnit = { id: spec.id, name: spec.name, positions: new Float32Array(positions), indices: new Uint32Array(indices), hints: seen.sort((a, b) => b.area - a.area).map((s) => s.axis) };
    if (!indices.length || solidOf(made).volume <= 0) warnings.push(`"${spec.name}" has no readable surface, so it is not in anyone's way here.`);
    return made;
  });

  const shapes = specs.map((s) => combineSolids(oc, s.solids.map((id) => handles.get(id)), cleanup));
  const boxes = shapes.map((s) => bboxExtent(oc, s, cleanup));
  const overlap: Assembly["overlap"] = (a, b, move) => {
    if (boxes[a]!.min.some((x, k) => x + move[k]! >= boxes[b]!.max[k]!) || boxes[a]!.max.some((x, k) => x + move[k]! <= boxes[b]!.min[k]!)) return { volume: 0, thickness: 0 };
    const local: Cleanup = [], held = <T>(h: T): T => { local.push(h as any); return h; };
    try {
      const shift = held(new oc.gp_Trsf_1()) as any;
      shift.SetTranslation_1(held(new oc.gp_Vec_4(...move)));
      const common = held(new oc.BRepAlgoAPI_Common_3(held(shapes[a].Moved(held(new oc.TopLoc_Location_2(shift)))), shapes[b])) as any;
      if (!common.IsDone()) return null;
      const met = held(common.Shape()), v = held(new oc.GProp_GProps_1()) as any, s = held(new oc.GProp_GProps_1()) as any;
      volumePropertiesAdaptive(oc, met, v);
      const volume = Math.abs(v.Mass());
      if (volume <= 1e-9) return { volume: 0, thickness: 0 };
      surfacePropertiesAdaptive(oc, met, s);
      return { volume, thickness: (2 * volume) / Math.max(s.Mass(), 1e-12) };
    } catch { return null; } finally { for (const h of local.reverse()) { try { h.delete(); } catch { /* freed already */ } } }
  };
  return { specs, units, warnings, slack: 2.4 * linear, overlap };
}

const corner = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
const twice = (p: ArrayLike<number>, tri: ArrayLike<number>, t: number): Vec3 => {
  const [a, b, c] = [corner(p, tri[t]!), corner(p, tri[t + 1]!), corner(p, tri[t + 2]!)];
  return cross(b.map((x, k) => x - a[k]!) as Vec3, c.map((x, k) => x - a[k]!) as Vec3);
};
function areaOf(p: ArrayLike<number>, tri: ArrayLike<number>): number {
  let sum = 0;
  for (let t = 0; t + 2 < tri.length; t += 3) sum += Math.hypot(...twice(p, tri, t)) / 2;
  return sum;
}
function normalOf(p: ArrayLike<number>, tri: ArrayLike<number>): Vec3 | undefined {
  const sum: Vec3 = [0, 0, 0];
  for (let t = 0; t + 2 < tri.length; t += 3) twice(p, tri, t).forEach((x, k) => (sum[k]! += x));
  return Math.hypot(...sum) > 1e-12 ? unit(sum) : undefined;
}

/** Tries clear ways with the exact shapes and remembers the answers. */
class ExactCheck {
  count = 0;
  skipped = false;
  private readonly still = new Map<string, { volume: number; thickness: number } | null>();
  private readonly done = new Map<string, boolean>();

  constructor(private readonly assembly: Assembly, private readonly check: RemovalCheck, private readonly most: number) {}

  private measure(a: number, b: number, move: Vec3): { volume: number; thickness: number } | null {
    this.count++;
    return this.assembly.overlap(a, b, move);
  }

  /** False when the exact shapes meet on the way. The way is then closed in `check`. */
  clear(moving: number, other: number, d: number): boolean {
    const key = `${moving}/${other}/${d}`, known = this.done.get(key);
    if (known !== undefined) return known;
    const { check } = this, direction = check.directions[d]!;
    const own = check.bounds(moving, d), travel = Math.min(check.travel(moving, [other], d), check.bounds(other, d).max[2] - own.min[2]);
    // So close together that whatever stands in between is met at least twice.
    const steps = travel > 0 ? Math.min(6, Math.max(2, Math.ceil(travel / (0.5 * Math.max(own.max[2] - own.min[2], 1e-6))))) : 0;
    for (let k = 0; k < steps; k++) {
      if (this.count >= this.most) { this.skipped = true; return true; }
      const at = (travel * (k + 0.5)) / steps, met = this.measure(moving, other, direction.map((x) => x * at) as Vec3);
      if (!met) { this.skipped = true; continue; }
      if (met.thickness <= check.allowance) continue;
      const pair = `${moving}/${other}`;
      if (!this.still.has(pair)) this.still.set(pair, this.measure(moving, other, [0, 0, 0]));
      // Parts that overlap where they stand may go on doing so, but not by more.
      if (met.volume <= (this.still.get(pair)?.volume ?? 0) * 1.001 + 1e-6) continue;
      check.close(moving, other, d, { width: met.thickness, free: (travel * k) / steps });
      this.done.set(key, false);
      return false;
    }
    this.done.set(key, true);
    return true;
  }
}

async function onAssembly<T extends object>(
  extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], wanted: readonly UnitSpec[], options: RemovalOptions,
  ask: (assembly: Assembly, start: (axes: Vec3[]) => { check: RemovalCheck; exact: ExactCheck }) => T
): Promise<T & Checked> {
  const oc: any = await getOcct(extensionPath), tmpName = `/da.${format}`, cleanup: Cleanup = [];
  oc.FS.writeFile(tmpName, bytes);
  try {
    const outcomes: OpOutcome[] = [];
    const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup, outcomes);
    const assembly = readAssembly(oc, shape, wanted, cleanup);
    const threshold = (options.allowance ?? 0) + assembly.slack, most = options.maxChecks ?? DEFAULT_MAX_CHECKS, used: ExactCheck[] = [];
    const answer = ask(assembly, (axes) => {
      const check = new RemovalCheck(assembly.units, threshold, axes), exact = new ExactCheck(assembly, check, most - used.reduce((n, e) => n + e.count, 0));
      used.push(exact);
      return { check, exact };
    });
    const skipped = outcomes.filter((o) => !o.applied && !o.suppressed).map((o) => `Edit ${o.index + 1} (${o.kind}) did not apply, and the parts were compared without it: ${o.diagnostic ?? "no reason given"}`);
    return { ...answer, confirmed: most > 0 && used.every((e) => !e.skipped), exactChecks: used.reduce((n, e) => n + e.count, 0), threshold, units: assembly.specs, warnings: [...skipped, ...assembly.warnings] };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (const h of cleanup.reverse()) { try { h.delete(); } catch { /* freed already */ } }
    try { oc.FS.unlink(tmpName); } catch { /* never written */ }
  }
}

/** Plans, and plans again as long as the exact shapes take a way back. */
function confirmedPlan(check: RemovalCheck, exact: ExactCheck, base?: string): DisassemblyPlan {
  const index = new Map(check.units.map((u, i) => [u.id, i]));
  for (;;) {
    const plan = planDisassembly(check, base === undefined ? {} : { base }), standing = new Set(check.units.keys());
    const clear = plan.steps.every((s) => {
      const set = s.ids.map((id) => index.get(id)!), d = check.directions.findIndex((x) => x.every((v, k) => v === s.direction[k]));
      for (const i of set) standing.delete(i);
      return set.every((i) => [...standing].every((o) => exact.clear(i, o, d)));
    });
    if (clear) return plan;
  }
}

/** Can the unit `moving` leave the others in a straight line, and what stops it? */
export async function checkPartRemoval(extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], units: UnitSpec[], moving: string, options: RemovalOptions = {}): Promise<RemovalReport> {
  return onAssembly(extensionPath, bytes, format, ops, units, options, ({ units: all }, start) => {
    const i = all.findIndex((u) => u.id === moving);
    if (i < 0) throw new Error(`"${moving}" has no solid in the model.`);
    const { check, exact } = start(candidateAxes([all[i]!]));
    for (;;) {
      const answer = checkRemoval(check, i);
      if (answer.ways.some((w) => !all.every((_, o) => o === i || exact.clear(i, o, check.directions.indexOf(w.direction))))) continue;
      if (answer.ways.length) return answer;
      const whole = start(candidateAxes([all[i]!, ...all]));
      const size = all.map((u) => solidOf(u).volume), rest = all.map((_, k) => k).filter((k) => k !== i);
      const base = rest.reduce((a, b) => (size[b]! > size[a]! ? b : a));
      return { ...answer, after: stepsBefore(whole.check, confirmedPlan(whole.check, whole.exact, all[base]!.id), moving) };
    }
  });
}

/** The order in which the assembly comes apart. */
export async function planAssemblySteps(extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], units: UnitSpec[], options: RemovalOptions & { base?: string } = {}): Promise<PlanReport> {
  return onAssembly(extensionPath, bytes, format, ops, units, options, ({ units: all }, start) => {
    if (options.base !== undefined && !all.some((u) => u.id === options.base)) throw new Error(`"${options.base}" has no solid in the model.`);
    const { check, exact } = start(candidateAxes(all));
    return confirmedPlan(check, exact, options.base);
  });
}
