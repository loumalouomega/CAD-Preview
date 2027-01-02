/** Reads design rules off the model: one parse and one replay for all of them. */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, collectEdges, collectFaces, collectSolids, collectVertices, faceSurfaceInfo } from "./occtOperations";
import { volumePropertiesAdaptive } from "./brepGProp";
import { axisDistance } from "./axisDistance";
import { massGrams } from "./materialDensity";
import { describeTarget, targetPart, type DesignRule, type RuleMeasurement, type RuleTarget } from "./designRules";
import type { BRepFormat } from "./massProperties";
import type { EditOp, OpOutcome, Vec3 } from "./editOps";
import type { Part } from "./protocol";

export interface RuleReadings {
  /** One per rule, in order. */
  readings: RuleMeasurement[];
  /** Operations that did not apply, so the model measured is not the one described. */
  skipped: string[];
  /** Tells two rebuilds of the same model apart when their ids no longer mean the same. */
  counts: { solids: number; faces: number; edges: number };
  /** Time the kernel spent on it. */
  ms: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Cleanup = Array<{ delete(): void }>;
type Face = { kind: "plane"; point: Vec3; out: Vec3 } | { kind: "cylinder"; point: Vec3; axis: Vec3; radius: number; hole: boolean } | null;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** Two directions count as parallel within 1e-6 of their cosine, as in `measureExact`. */
const PARALLEL = 1 - 1e-6;
const mm = (v: number): string => String(Number(v.toFixed(4)));

export async function measureRules(extensionPath: string, bytes: Uint8Array, format: BRepFormat, ops: EditOp[], rules: DesignRule[], parts: Part[]): Promise<RuleReadings> {
  const oc: any = await getOcct(extensionPath), started = performance.now();
  const tmpName = `/dr.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Cleanup = [];
  const keep = <T>(h: T): T => { cleanup.push(h as any); return h; };
  try {
    const outcomes: OpOutcome[] = [];
    const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup, outcomes);
    const solids = collectSolids(oc, shape, cleanup), faces = collectFaces(oc, shape, cleanup), edges = collectEdges(oc, shape, cleanup);
    let vertices: any[] | undefined;
    const handle = (id: string): any => {
      const [kind, n] = id.split("-");
      const list = kind === "solid" ? solids.map((s) => s.solid) : kind === "face" ? faces : kind === "edge" ? edges : (vertices ??= collectVertices(oc, shape, cleanup));
      const found = list[Number(n)];
      if (!found) throw new Error(`${id} is no longer in the model.`);
      return found;
    };

    const volumes = new Map<string, number>();
    const volumeOf = (id: string): number => {
      let v = volumes.get(id);
      if (v === undefined) {
        const props = keep(new oc.GProp_GProps_1()) as any;
        volumePropertiesAdaptive(oc, handle(id), props);
        volumes.set(id, (v = props.Mass() as number));
      }
      return v;
    };

    const partOf = (t: RuleTarget): Part => {
      const part = targetPart(t, parts);
      if (!part) throw new Error(`The part "${t.part}" is gone.`);
      return part;
    };
    const idsOf = (t: RuleTarget): string[] => {
      if (t.lost) throw new Error(`${t.lost} was removed by an edit. Choose what the rule measures again.`);
      if (t.id) return [t.id];
      const p = partOf(t), ids = p.volumes.length ? p.volumes : p.surfaces.length ? p.surfaces : p.lines.length ? p.lines : p.points;
      if (!ids.length) throw new Error(`The part "${p.name}" has nothing assigned to it.`);
      return ids;
    };

    const amount = (rule: DesignRule): RuleMeasurement => {
      const ids = rule.a ? idsOf(rule.a) : solids.map((s) => s.id);
      if (!ids.length) throw new Error("The model has no solids.");
      const other = ids.find((id) => !id.startsWith("solid-"));
      if (other) throw new Error(`${describeTarget(rule.a!, parts)} has no solids, only surfaces or edges.`);
      if (rule.quantity === "volume") return { value: ids.reduce((s, id) => s + volumeOf(id), 0) };
      const densityOf = (id: string): number => {
        const given = rule.a && !rule.a.id ? [partOf(rule.a)] : parts.filter((p) => p.volumes.includes(id));
        const densities = [...new Set(given.map((p) => p.density).filter((d): d is number => d !== undefined))];
        if (densities.length === 1) return densities[0]!;
        throw new Error(densities.length ? `${id} is in parts with different densities.` : `${rule.a && !rule.a.id ? `The part "${given[0]!.name}"` : id} has no density. Give its part a material.`);
      };
      return { value: ids.reduce((s, id) => s + massGrams(volumeOf(id), densityOf(id)), 0) };
    };

    const surface = (id: string): Face => {
      const face = handle(id), { params } = faceSurfaceInfo(oc, face, cleanup);
      if (params?.kind !== "plane" && params?.kind !== "cylinder") return null;
      const adaptor = keep(new oc.BRepAdaptor_Surface_2(face, true)) as any;
      const reversed = face.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value;
      // A mirrored surface keeps its axis and turns the side its normal is on.
      const outward = (keep(params.kind === "plane" ? adaptor.Plane() : adaptor.Cylinder()) as any).Direct() !== reversed;
      return params.kind === "plane"
        ? { kind: "plane", point: params.origin, out: (outward ? params.normal : params.normal.map((c) => 0 - c)) as Vec3 }
        : { kind: "cylinder", point: params.axisLocation, axis: params.axisDirection, radius: params.radius, hole: !outward };
    };

    const closest = (a: string[], b: string[]): number => {
      let best = Infinity;
      for (const x of a) for (const y of b) {
        if (x === y) throw new Error(`Both sides include ${x}.`);
        const d = keep(new oc.BRepExtrema_DistShapeShape_1()) as any;
        d.LoadS1(handle(x));
        d.LoadS2(handle(y));
        d.Perform();
        if (!d.IsDone()) throw new Error(`The distance between ${x} and ${y} could not be found.`);
        best = Math.min(best, d.Value());
      }
      return best;
    };

    const between = (rule: DesignRule): RuleMeasurement => {
      const a = idsOf(rule.a!), b = idsOf(rule.b!);
      if (a.length === 1 && b.length === 1 && a[0]!.startsWith("face-") && b[0]!.startsWith("face-") && a[0] !== b[0]) {
        const s = surface(a[0]!), t = surface(b[0]!);
        if (s?.kind === "plane" && t?.kind === "plane" && Math.abs(dot(s.out, t.out)) >= PARALLEL) {
          const along = dot(sub(t.point, s.point), s.out);
          if (rule.quantity === "distance") return { value: Math.abs(along), note: "between parallel planes" };
          // Facing each other, both count the same. Looking the same way, it is how far the second stands out.
          return { value: along, note: dot(s.out, t.out) < 0 ? `between facing planes${along < 0 ? ", which overlap" : ""}` : "how far the second face stands out from the first" };
        }
        if (rule.quantity === "gap" && s?.kind === "cylinder" && t?.kind === "cylinder" && s.hole !== t.hole && Math.abs(dot(s.axis, t.axis)) >= PARALLEL) {
          const [hole, shaft] = s.hole ? [s, t] : [t, s], off = axisDistance(s.point, s.axis, t.point, t.axis), eccentric = off > 1e-6;
          // Cylinders beside each other are not a fit.
          if (off < hole.radius) return { value: 2 * (hole.radius - shaft.radius - (eccentric ? off : 0)), note: `hole Ø${mm(2 * hole.radius)}, shaft Ø${mm(2 * shaft.radius)}, on the diameter${eccentric ? `, axes ${mm(off)} mm apart` : ""}` };
        }
      }
      const value = closest(a, b);
      return rule.quantity === "gap" && value <= 1e-7 ? { value: 0, closed: true } : { value, note: "shortest distance" };
    };

    const readings = rules.map((rule): RuleMeasurement => {
      try {
        const m = rule.quantity === "mass" || rule.quantity === "volume" ? amount(rule) : between(rule);
        return Number.isFinite(m.value) ? m : { reason: "The measurement gave no number." };
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err) };
      }
    });
    return {
      readings,
      ms: performance.now() - started,
      skipped: outcomes.filter((o) => !o.applied && !o.suppressed).map((o) => `#${o.index} (${o.kind}): ${o.diagnostic ?? "did not apply"}`),
      counts: { solids: solids.length, faces: faces.length, edges: edges.length },
    };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i]!.delete(); } catch { /* already gone */ }
    }
    try { oc.FS.unlink(tmpName); } catch { /* ignore */ }
  }
}
