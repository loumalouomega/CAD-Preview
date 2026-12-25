/**
 * What a sketch is missing: ends that nearly meet, lines nearly on an axis,
 * nearly equal lengths and radii, and zero-length curves, each with the
 * constraint that would fix it where one can name the entity. Pure; nothing is
 * applied. "Nearly" means within `tolerance` but not already exact.
 */
import type { EditOp, Vec3 } from "./editOps";
import type { SketchConstraint, SketchPointRef } from "./sketchConstraints";
import { derivePlaneFrame, gpAx2Basis } from "./sketchSolver";

export interface SketchFinding {
  kind: "gap" | "nearHorizontal" | "nearVertical" | "equalLength" | "equalRadius" | "degenerate";
  /** Indices into the full op list. */
  ops: number[];
  /** How far from exact, in mm. */
  deviation: number;
  detail: string;
  /** Pass to solve_sketch with the existing constraints; null when none can express it. */
  suggestion: SketchConstraint | null;
}

export interface SketchCheck {
  findings: SketchFinding[];
  /** Sketch entities examined. */
  entities: number;
  warnings: string[];
}

export const MAX_SKETCH_FINDINGS = 200;

interface End {
  op: number;
  at: Vec3;
  /** Null for a polyline end, which constraints cannot name. */
  ref: SketchPointRef | null;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mm = (v: number): string => `${Number(v.toPrecision(3))} mm`;

export function checkSketch(ops: readonly EditOp[], constraints: readonly SketchConstraint[], tolerance: number): SketchCheck {
  const ends: End[] = [];
  const lines: Array<{ op: number; a: Vec3; b: Vec3 }> = [];
  const radii: Array<{ op: number; radius: number }> = [];
  const normals: Vec3[] = [];
  const points: Vec3[] = [];
  const findings: SketchFinding[] = [];
  const warnings: string[] = [];
  let entities = 0;

  ops.forEach((op, index) => {
    if (op.suppressed) return;
    if (op.op === "addLine") {
      entities++;
      lines.push({ op: index, a: op.start, b: op.end });
      ends.push({ op: index, at: op.start, ref: { op: index, at: "start" } }, { op: index, at: op.end, ref: { op: index, at: "end" } });
      points.push(op.start, op.end);
    } else if (op.op === "addArc") {
      entities++;
      const { xAxis, yAxis, normal } = gpAx2Basis(op.normal);
      const on = (deg: number): Vec3 => {
        const t = (deg * Math.PI) / 180;
        return [0, 1, 2].map((i) => op.center[i] + op.radius * (Math.cos(t) * xAxis[i] + Math.sin(t) * yAxis[i])) as Vec3;
      };
      const a = on(op.startAngleDeg), b = on(op.endAngleDeg);
      const sweep = ((((op.endAngleDeg - op.startAngleDeg) % 360) + 360) % 360) || 360;
      normals.push(normal);
      points.push(a, b);
      if ((op.radius * sweep * Math.PI) / 180 <= tolerance) {
        findings.push({ kind: "degenerate", ops: [index], deviation: (op.radius * sweep * Math.PI) / 180, detail: `arc #${index + 1} is shorter than the tolerance`, suggestion: null });
        return;
      }
      radii.push({ op: index, radius: op.radius });
      if (sweep < 360) ends.push({ op: index, at: a, ref: { op: index, at: "start" } }, { op: index, at: b, ref: { op: index, at: "end" } });
    } else if (op.op === "addCircleProfile" && op.center && op.normal) {
      entities++;
      normals.push(gpAx2Basis(op.normal).normal);
      points.push(op.center);
      radii.push({ op: index, radius: op.radius });
    } else if (op.op === "addPolyline") {
      entities++;
      points.push(...op.points);
      if (!op.closed) ends.push({ op: index, at: op.points[0], ref: null }, { op: index, at: op.points[op.points.length - 1], ref: null });
    }
  });

  const scale = points.reduce((m, p) => Math.max(m, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])), 1);
  const exact = 1e-9 * scale;

  for (const l of lines) {
    const length = dist(l.a, l.b);
    if (length <= tolerance) findings.push({ kind: "degenerate", ops: [l.op], deviation: length, detail: `line #${l.op + 1} is shorter than the tolerance`, suggestion: null });
  }
  const real = lines.filter((l) => dist(l.a, l.b) > tolerance);
  const flat = new Set(findings.map((f) => f.ops[0]));
  const usable = ends.filter((e) => !flat.has(e.op));

  const joined = (a: SketchPointRef, b: SketchPointRef) =>
    constraints.some(
      (c) => c.kind === "coincident" && ((c.a.op === a.op && c.a.at === a.at && c.b.op === b.op && c.b.at === b.at) || (c.b.op === a.op && c.b.at === a.at && c.a.op === b.op && c.a.at === b.at))
    );
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length && findings.length < MAX_SKETCH_FINDINGS; j++) {
      const a = usable[i], b = usable[j];
      const d = dist(a.at, b.at);
      if (a.op === b.op || d <= exact || d > tolerance) continue;
      if (a.ref && b.ref && joined(a.ref, b.ref)) continue;
      const suggestion: SketchConstraint | null = a.ref && b.ref ? { kind: "coincident", a: a.ref, b: b.ref } : null;
      findings.push({ kind: "gap", ops: [a.op, b.op], deviation: d, detail: `ends of #${a.op + 1} and #${b.op + 1} are ${mm(d)} apart`, suggestion });
    }
  }

  const frame = points.length ? derivePlaneFrame(points.map(([x, y, z]) => ({ x, y, z })), normals) : null;
  if (frame && "error" in frame) warnings.push(`Axis checks skipped: ${frame.error}.`);
  else if (frame) {
    const has = (kind: "horizontal" | "vertical", op: number) => constraints.some((c) => c.kind === kind && c.line.op === op);
    for (const l of real) {
      const d = sub(l.b, l.a);
      for (const [kind, name, axis] of [["horizontal", "nearHorizontal", frame.frame.v], ["vertical", "nearVertical", frame.frame.u]] as const) {
        const off = Math.abs(dot(d, axis));
        if (off > exact && off <= tolerance && !has(kind, l.op) && findings.length < MAX_SKETCH_FINDINGS) {
          findings.push({ kind: name, ops: [l.op], deviation: off, detail: `line #${l.op + 1} is ${mm(off)} from ${kind}`, suggestion: { kind, line: { op: l.op } } });
        }
      }
    }
  }

  const pairs = <T extends { op: number }>(items: T[], size: (t: T) => number, kind: "equalLength" | "equalRadius") => {
    const sorted = [...items].sort((a, b) => size(a) - size(b));
    for (let i = 1; i < sorted.length && findings.length < MAX_SKETCH_FINDINGS; i++) {
      const a = sorted[i - 1], b = sorted[i];
      const d = size(b) - size(a);
      if (d <= exact || d > tolerance) continue;
      if (constraints.some((c) => c.kind === kind && [c.a.op, c.b.op].includes(a.op) && [c.a.op, c.b.op].includes(b.op))) continue;
      const suggestion: SketchConstraint = kind === "equalLength" ? { kind, a: { op: a.op }, b: { op: b.op } } : { kind, a: { op: a.op }, b: { op: b.op } };
      findings.push({ kind, ops: [a.op, b.op], deviation: d, detail: `${kind === "equalLength" ? "lengths" : "radii"} of #${a.op + 1} and #${b.op + 1} differ by ${mm(d)}`, suggestion });
    }
  };
  pairs(real, (l) => dist(l.a, l.b), "equalLength");
  pairs(radii, (r) => r.radius, "equalRadius");

  if (findings.length >= MAX_SKETCH_FINDINGS) warnings.push(`Only the first ${MAX_SKETCH_FINDINGS} findings are listed.`);
  return { findings, entities, warnings };
}
