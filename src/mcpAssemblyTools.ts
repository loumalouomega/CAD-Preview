/** MCP handlers for "can these parts come apart?" and the exploded views. */
import * as path from "path";
import type { PlanReport, RemovalOptions, UnitSpec } from "./disassemblyHost";
import { describeStep, describeView, MAX_EXPLODED_VIEWS, stepFromPlan, unitNamed, unitsOf, viewFromDraft, type StepDraft } from "./explodedViews";
import type { EditOp } from "./editOps";
import type { BRepFormat } from "./massProperties";
import { currentRevision } from "./mcpRevision";
import { readPartsFile, writeParts } from "./mcpSidecars";
import { readEditsResolved, readOcctSource, requireRoute, type ToolContext } from "./mcpTools";
import type { Part } from "./protocol";

/** Said whenever a part has no straight way out. The panel says the same. */
const NO_STRAIGHT_WAY = "No straight way out does not mean that assembly is impossible: a part can also be tilted, turned or bent.";

interface Asked { path: string; allowance?: number; maxChecks?: number }

async function open(ctx: ToolContext, params: Asked): Promise<{ parts: Part[]; units: UnitSpec[]; options: RemovalOptions; source: [string, Uint8Array, BRepFormat, EditOp[]]; warnings: string[] } | string> {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath), warnings: string[] = [];
  if (route.strategy !== "occt") return `Only a model of solids can be taken apart (got ${route.format}).`;
  if (params.allowance !== undefined && !(params.allowance >= 0)) throw new Error("allowance must be 0 or more, in mm.");
  const [{ parts }, { ops }, src] = [await readPartsFile(modelPath), await readEditsResolved(modelPath), await readOcctSource(ctx, modelPath, route, warnings)];
  if (!src.ok) throw new Error(src.reason);
  return {
    parts, units: unitsOf(parts), warnings,
    options: { ...(params.allowance === undefined ? {} : { allowance: params.allowance }), ...(params.maxChecks === undefined ? {} : { maxChecks: params.maxChecks }) },
    source: [ctx.extensionPath, src.bytes, src.format as BRepFormat, ops],
  };
}

const round = (v: number): number => Number(v.toPrecision(6));
const tidy = (s: StepDraft): StepDraft => ({ ...s, direction: (s.direction as number[]).map((x) => Number(x.toFixed(6))), distance: round(s.distance) });
/** How sure the answer is, and what was compared. */
const basis = (r: Pick<PlanReport, "confirmed" | "exactChecks" | "threshold" | "units" | "warnings">, warnings: string[]) => ({
  confirmed: r.confirmed,
  exactChecks: r.exactChecks,
  ignoredBelow: round(r.threshold),
  parts: r.units.map((u) => u.name),
  warnings: [...warnings, ...r.warnings, ...(r.confirmed ? [] : ["Some ways out were checked on triangles only, because maxChecks was reached or the exact comparison gave no answer."])],
});
const names = (units: readonly UnitSpec[]) => (id: string): string => units.find((u) => u.id === id)?.name ?? id;

export async function checkPartRemoval(ctx: ToolContext, params: Asked & { part: string }) {
  const at = await open(ctx, params);
  if (typeof at === "string") return { supported: false, warnings: [at] };
  const r = await ctx.pipeline.checkPartRemoval(...at.source, at.units, unitNamed(params.part, at.parts), at.options), name = names(r.units);
  const met = (by: Array<{ id: string; width: number; free: number }>) => by.map((b) => ({ part: name(b.id), width: round(b.width), after: round(b.free) }));
  return {
    supported: true,
    part: params.part,
    removable: r.ways.length > 0,
    ways: r.ways.map((w) => ({ direction: w.label, vector: w.direction, travel: round(w.travel), ...(w.ignored.length ? { ignored: met(w.ignored) } : {}) })),
    blocked: r.blocked.map((b) => ({ direction: b.label, by: met(b.by) })),
    ...(r.overlapping.length ? { overlapsInPlace: r.overlapping.map((o) => ({ part: name(o.id), depth: round(o.depth) })) } : {}),
    ...(r.after ? { after: r.after.before.map((s) => tidy(describeStep(stepFromPlan(s, at.parts), at.parts))), ...(r.after.then ? { then: tidy(describeStep(stepFromPlan(r.after.then, at.parts), at.parts)) } : { note: NO_STRAIGHT_WAY }) } : {}),
    ...basis(r, at.warnings),
  };
}

export async function planDisassembly(ctx: ToolContext, params: Asked & { base?: string }) {
  const at = await open(ctx, params);
  if (typeof at === "string") return { supported: false, warnings: [at] };
  const r = await ctx.pipeline.planAssemblySteps(...at.source, at.units, { ...at.options, ...(params.base === undefined ? {} : { base: unitNamed(params.base, at.parts) }) }), name = names(r.units);
  return {
    supported: true,
    steps: r.steps.map((s) => ({ ...tidy(describeStep(stepFromPlan(s, at.parts), at.parts)), clearAfter: round(s.travel), ...(s.together ? { together: true } : {}) })),
    stays: name(r.base),
    ...(r.stuck.length ? { stuck: r.stuck.map((s) => ({ part: name(s.id), heldBy: s.by.map(name) })), note: NO_STRAIGHT_WAY } : {}),
    ...(r.overlapping.length ? { overlapsInPlace: r.overlapping.map((o) => ({ parts: [name(o.a), name(o.b)], depth: round(o.depth) })) } : {}),
    ...basis(r, at.warnings),
  };
}

export async function setExplodedView(params: { path: string; name: string; steps: StepDraft[] }) {
  const modelPath = path.resolve(params.path);
  requireRoute(modelPath);
  const { parts, poses, joints, rules, explodedViews } = await readPartsFile(modelPath);
  const view = viewFromDraft(params.name, params.steps, parts), at = explodedViews.findIndex((v) => v.name === view.name);
  if (at < 0 && explodedViews.length >= MAX_EXPLODED_VIEWS) throw new Error(`A model holds at most ${MAX_EXPLODED_VIEWS} exploded views.`);
  const updated = at < 0 ? [...explodedViews, view] : explodedViews.map((v, i) => (i === at ? view : v));
  await writeParts(modelPath, parts, poses, joints, rules, updated);
  const { missing, ...stored } = describeView(view, parts);
  return { view: stored, created: at < 0, explodedViews: updated.map((v) => v.name), revision: await currentRevision(modelPath, "parts"), warnings: missing };
}

export async function deleteExplodedView(params: { path: string; name: string }) {
  const modelPath = path.resolve(params.path);
  requireRoute(modelPath);
  const { parts, poses, joints, rules, explodedViews } = await readPartsFile(modelPath);
  const updated = explodedViews.filter((v) => v.name !== params.name.trim()), deleted = updated.length < explodedViews.length;
  if (deleted) await writeParts(modelPath, parts, poses, joints, rules, updated);
  return { deleted, explodedViews: updated.map((v) => v.name), revision: await currentRevision(modelPath, "parts"), warnings: deleted ? [] : [`There is no exploded view "${params.name}".`] };
}
