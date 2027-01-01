import { child, children, documentObjects, fcstdEntries, labelOf, links, valueOf, type FcObject } from "./fcstd";
import type { PartRole, StatedQuantity } from "./protocol";

/**
 * Reads the simulation set-ups (`Fem::FemAnalysis`) of a FreeCAD document:
 * supports, loads, contacts and materials, and the faces each was put on. Pure.
 * `fcstdModel.ts` turns the references into this model's ids.
 *
 * Values are stated, never applied: what a load means to a solver is decided
 * by whoever reads them (the Mesh extension, KKSS).
 */

/** `element` is e.g. "Face3", or "" for the whole object. */
export interface FcstdReference { object: string; element: string }

export interface FcstdCondition {
  /** The label its author gave it. */
  name: string;
  /** What it is, in plain words: "fixed support", "force", "contact"… */
  kind: string;
  role?: PartRole;
  references: FcstdReference[];
  values: StatedQuantity[];
  /** Points FreeCAD saved on the referenced faces, in final position. An independent check of the references. */
  points: [number, number, number][];
  /** Set by the author to be ignored when solving. */
  suppressed?: true;
}

export interface FcstdMaterial {
  name: string;
  /** g/cm³ */
  density?: number;
  /** Empty means every solid no other material names. */
  references: FcstdReference[];
  /** Every value on the card, as written. */
  properties: Record<string, string>;
}

export interface FcstdAnalysis { name: string; conditions: FcstdCondition[]; materials: FcstdMaterial[] }

/** Each known property: plain name, unit to report, and factor from FreeCAD's stored mm-kg-s-K units. */
type Fact = readonly [prop: string, name: string, unit: string, factor: number];
interface Kind { kind: string; role?: PartRole; facts: readonly Fact[] }

const N = 1e-3, MPA = 1e-3;
const KINDS: Readonly<Record<string, Kind>> = {
  ConstraintFixed: { kind: "fixed support", role: "fixed", facts: [] },
  ConstraintDisplacement: { kind: "displacement", facts: [] },
  ConstraintForce: { kind: "force", role: "loaded", facts: [["Force", "total force", "N", N]] },
  ConstraintPressure: { kind: "pressure", role: "loaded", facts: [["Pressure", "pressure", "MPa", MPA]] },
  ConstraintContact: { kind: "contact", facts: [] },
  ConstraintTie: { kind: "tie", facts: [["Tolerance", "tolerance", "mm", 1]] },
  ConstraintTemperature: { kind: "temperature", facts: [] },
  ConstraintInitialTemperature: { kind: "initial temperature", facts: [["InitialTemperature", "initial temperature", "K", 1]] },
  ConstraintHeatflux: { kind: "heat exchange", facts: [] },
  ConstraintSelfWeight: { kind: "gravity", facts: [["GravityAcceleration", "acceleration", "m/s²", 1e-3], ["GravityDirection", "direction", "", 1]] },
  ConstraintCentrif: { kind: "rotation", facts: [["RotationFrequency", "rotation frequency", "Hz", 1]] },
  ConstraintSpring: { kind: "spring", facts: [] },
  ConstraintTransform: { kind: "local axes", facts: [] },
  ConstraintPlaneRotation: { kind: "face kept flat", facts: [] },
  ConstraintRigidBody: { kind: "rigid body", facts: [] },
  ConstraintBodyHeatSource: { kind: "heat source", facts: [] },
  ConstraintFlowVelocity: { kind: "flow velocity", facts: [["VelocityX", "velocity x", "m/s", 1e-3], ["VelocityY", "velocity y", "m/s", 1e-3], ["VelocityZ", "velocity z", "m/s", 1e-3]] },
  ConstraintInitialFlowVelocity: { kind: "initial flow velocity", facts: [["VelocityX", "velocity x", "m/s", 1e-3], ["VelocityY", "velocity y", "m/s", 1e-3], ["VelocityZ", "velocity z", "m/s", 1e-3]] },
  ConstraintInitialPressure: { kind: "initial pressure", facts: [["Pressure", "pressure", "MPa", MPA]] },
  ElementGeometry1D: { kind: "beam section", facts: [] },
  ElementFluid1D: { kind: "flow section", facts: [] },
  ElementGeometry2D: { kind: "shell thickness", facts: [["Thickness", "thickness", "mm", 1]] },
};
/** Part of an analysis, but not of the engineering set-up. */
const NOT_A_CONDITION = /^(Fem::(FemSolver|FemMesh|FemPost|FemResult|FemAnalysis)|App::(TextDocument|DocumentObjectGroup|Annotation))/;
const NOT_A_CONDITION_CLASS = /^(Mesh|Solver|Result|PostVisualization|ConstraintSectionPrint)/;

const className = (o: FcObject): string => child(o.props.get("Proxy"))?.getAttribute("class") || o.type.replace(/^.*::/, "");
const round = (v: number): number => Number(v.toPrecision(12));

function vectorOf(o: FcObject, prop: string): [number, number, number] | undefined {
  const node = child(o.props.get(prop));
  const v = ["valueX", "valueY", "valueZ"].map((k) => Number(node?.getAttribute(k) ?? NaN));
  // + 0 turns -0 into 0.
  return v.every(Number.isFinite) ? (v.map((x) => round(x) + 0) as [number, number, number]) : undefined;
}

function referencesOf(o: FcObject): FcstdReference[] {
  const node = child(o.props.get("References"));
  const out: FcstdReference[] = [];
  const add = (object: string, sub: string): void => {
    if (!object) return;
    // "Pad.Face3" names the face through objects inside the first one.
    const steps = sub.split(".");
    const element = steps.pop() ?? "";
    out.push({ object: steps.filter(Boolean).pop() ?? object, element: element.replace(/^\?/, "") });
  };
  for (const l of children(node)) {
    // Newer files list a pair per <Link>; some keep the sub-elements as children.
    const object = l.getAttribute("obj") ?? l.getAttribute("name") ?? l.getAttribute("value") ?? "";
    const subs = children(l, "Sub").map((s) => s.getAttribute("value") ?? "");
    if (subs.length) subs.forEach((s) => add(object, s));
    else add(object, l.getAttribute("sub") ?? "");
  }
  return out;
}

/** A `VectorList` file: a count, then three doubles (or floats) each. */
export function readVectorList(bytes: Uint8Array | undefined): [number, number, number][] {
  if (!bytes || bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const size = bytes.length === 4 + count * 24 ? 8 : bytes.length === 4 + count * 12 ? 4 : 0;
  if (!size) return [];
  const at = (i: number): number => (size === 8 ? view.getFloat64(4 + 8 * i, true) : view.getFloat32(4 + 4 * i, true));
  return Array.from({ length: count }, (_, k) => [at(3 * k), at(3 * k + 1), at(3 * k + 2)]);
}

/** Density in g/cm³ from a card value such as "7900 kg/m^3". Undefined when the unit is not one of these. */
export function densityOf(text: string | undefined): number | undefined {
  const m = /^\s*([\d.,eE+-]+)\s*(\S*)\s*$/.exec(text ?? "");
  const value = Number(m?.[1]!.replace(",", "."));
  const factor = ({ "kg/m^3": 1e-3, "kg/m³": 1e-3, "g/cm^3": 1, "g/cm³": 1, "kg/mm^3": 1e6, "t/m^3": 1, "t/mm^3": 1e9 } as Record<string, number>)[m?.[2] ?? ""];
  return factor && Number.isFinite(value) && value > 0 ? round(value * factor) : undefined;
}

function valuesOf(o: FcObject, kind: Kind | undefined): StatedQuantity[] {
  const on = (prop: string): boolean => valueOf(o, prop) === "true";
  const choice = Number(valueOf(o, "ConstraintType"));
  // The properties that count depend on what the author picked in the form.
  const chosen: readonly Fact[] =
    kind?.kind === "temperature" ? (choice === 0 ? [["ConcentratedHeatFlux", "heat input", "W", 1e-6]] : [["Temperature", "temperature", "K", 1]])
    : kind?.kind === "heat exchange" ? (choice === 0 ? [["DistributedHeatFlux", "heat flux", "W/m²", 1]]
      : choice === 1 ? [["FilmCoef", "film coefficient", "W/(m²·K)", 1], ["AmbientTemp", "ambient temperature", "K", 1]]
      : [["Emissivity", "radiates with emissivity", "", 1], ["AmbientTemp", "ambient temperature", "K", 1]])
    : kind?.kind === "contact" && on("Friction") ? [["FrictionCoefficient", "friction coefficient", "", 1]]
    : [];
  const out: StatedQuantity[] = [];
  for (const [prop, name, unit, factor] of [...(kind?.facts ?? []), ...chosen]) {
    const vector = prop === "GravityDirection" ? vectorOf(o, prop) : undefined;
    const n = Number(valueOf(o, prop) ?? NaN);
    if (vector) out.push({ name, value: vector });
    else if (on(`${prop}Unspecified`)) continue;
    else if (on(`${prop}HasFormula`)) out.push({ name, value: valueOf(o, `${prop}Formula`) ?? "" });
    else if (Number.isFinite(n)) out.push({ name, value: round(n * factor), ...(unit ? { unit } : {}) });
  }
  switch (kind?.kind) {
    case "force": {
      const d = vectorOf(o, "DirectionVector");
      if (d) out.push({ name: "direction", value: d });
      break;
    }
    case "pressure":
      out.push({ name: "acts", value: on("Reversed") ? "away from the face" : "into the face" });
      break;
    case "displacement":
      for (const a of ["x", "y", "z"]) {
        if (!on(`${a}Free`)) out.push(on(`has${a.toUpperCase()}Formula`)
          ? { name: `displacement ${a}`, value: valueOf(o, `${a}DisplacementFormula`) ?? "" }
          : { name: `displacement ${a}`, value: round(Number(valueOf(o, `${a}Displacement`)) || 0), unit: "mm" });
      }
      for (const a of ["x", "y", "z"]) if (!on(`rot${a}Free`)) out.push({ name: `rotation ${a}`, value: round(Number(valueOf(o, `${a}Rotation`)) || 0), unit: "°" });
      break;
    default:
  }
  if (on("EnableAmplitude")) out.push({ name: "varies in time", value: children(child(o.props.get("AmplitudeValues"))).map((s) => s.getAttribute("value") ?? "").join("; ") });
  return out;
}

export function readFcstdAnalyses(bytes: Uint8Array): FcstdAnalysis[] {
  const objects = documentObjects(bytes);
  const analyses = [...objects.values()].filter((o) => o.type.startsWith("Fem::FemAnalysis"));
  if (analyses.length === 0) return [];
  const files = fcstdEntries(bytes, (n) => /^Points\d*$/.test(n));
  return analyses.map((analysis) => {
    const conditions: FcstdCondition[] = [], materials: FcstdMaterial[] = [];
    const seen = new Set<string>([analysis.name]);
    const visit = (o: FcObject | undefined): void => {
      if (!o || seen.has(o.name)) return;
      seen.add(o.name);
      if (o.type.startsWith("App::DocumentObjectGroup")) { links(o, "Group").forEach((n) => visit(objects.get(n))); return; }
      if (o.type.startsWith("App::MaterialObject")) {
        const properties = Object.fromEntries(children(child(o.props.get("Material")), "Item").map((i) => [i.getAttribute("key") ?? "", i.getAttribute("value") ?? ""]));
        if (Object.keys(properties).length === 0) return;
        const density = densityOf(properties.Density);
        materials.push({ name: properties.Name || properties.CardName || labelOf(o), ...(density ? { density } : {}), references: referencesOf(o), properties });
        return;
      }
      const cls = className(o);
      if (NOT_A_CONDITION.test(o.type) || NOT_A_CONDITION_CLASS.test(cls) || !o.type.startsWith("Fem::")) return;
      const kind = KINDS[cls];
      conditions.push({
        name: labelOf(o),
        // "ConstraintElectricChargeDensity" → "electric charge density"
        kind: kind?.kind ?? cls.replace(/^Constraint/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase(),
        ...(kind?.role ? { role: kind.role } : {}),
        references: referencesOf(o),
        values: valuesOf(o, kind),
        points: readVectorList(files[child(o.props.get("Points"))?.getAttribute("file") ?? ""]),
        ...(valueOf(o, "Suppressed") === "true" ? { suppressed: true as const } : {}),
      });
    };
    links(analysis, analysis.props.has("Group") ? "Group" : "Member").forEach((n) => visit(objects.get(n)));
    return { name: labelOf(analysis), conditions, materials };
  });
}
