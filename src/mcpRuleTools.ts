/** MCP handlers for design rules and the tolerance analysis ("Will it still fit?"). */
import * as path from "path";
import { effectiveVariables } from "./configurations";
import { describeRule, judgeRule, MAX_RULES, measurementFromDraft, RULE_UNITS, ruleFromDraft, ruleLimits, type DesignRule, type RuleDraft } from "./designRules";
import { runInLanes } from "./laneRunner";
import type { BRepFormat } from "./massProperties";
import { currentRevision } from "./mcpRevision";
import { readEdits, readPartsFile, writeParts } from "./mcpSidecars";
import { configurationScope, readEditsResolved, readOcctSource, requireRoute, variableOverridesScope, type ToolContext } from "./mcpTools";
import type { Part } from "./protocol";
import { analyseTolerances, pointOf, type TolerancePoint } from "./toleranceAnalysis";

export async function setDesignRule(params: { path: string; name: string } & RuleDraft) {
  const modelPath = path.resolve(params.path);
  requireRoute(modelPath);
  const { parts, poses, joints, rules } = await readPartsFile(modelPath);
  const rule = ruleFromDraft(params.name, params, parts), at = rules.findIndex((r) => r.name === rule.name);
  if (at < 0 && rules.length >= MAX_RULES) throw new Error(`A model holds at most ${MAX_RULES} design rules.`);
  const updated = at < 0 ? [...rules, rule] : rules.map((r, i) => (i === at ? rule : r));
  await writeParts(modelPath, parts, poses, joints, updated);
  return { rule, created: at < 0, means: describeRule(rule, parts), rules: updated.map((r) => r.name), revision: await currentRevision(modelPath, "parts") };
}

export async function deleteDesignRule(params: { path: string; name: string }) {
  const modelPath = path.resolve(params.path);
  requireRoute(modelPath);
  const { parts, poses, joints, rules } = await readPartsFile(modelPath);
  const updated = rules.filter((r) => r.name !== params.name.trim()), deleted = updated.length < rules.length;
  if (deleted) await writeParts(modelPath, parts, poses, joints, updated);
  return { deleted, rules: updated.map((r) => r.name), revision: await currentRevision(modelPath, "parts"), warnings: deleted ? [] : [`There is no design rule "${params.name}".`] };
}

async function measure(ctx: ToolContext, modelPath: string, rules: DesignRule[], parts: Part[], warnings: string[]) {
  const route = requireRoute(modelPath);
  const { ops } = await readEditsResolved(modelPath);
  const src = await readOcctSource(ctx, modelPath, route, warnings);
  if (!src.ok) throw new Error(src.reason);
  return ctx.pipeline.measureRules(ctx.extensionPath, src.bytes, src.format as BRepFormat, ops, rules, parts);
}

const needsSolid = (format: string): string => `Design rules need a model of exact surfaces (got ${format}). A mesh has no faces to measure between.`;

export async function checkDesignRules(ctx: ToolContext, params: { path: string }) {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath), warnings: string[] = [];
  if (route.strategy !== "occt") return { supported: false, results: [], warnings: [needsSolid(route.format)] };
  const { parts, rules } = await readPartsFile(modelPath);
  if (!rules.length) return { supported: true, results: [], warnings: ["This model has no design rules. Add one with set_design_rule."] };
  const { readings, skipped } = await measure(ctx, modelPath, rules, parts, warnings);
  const results = rules.map((r, i) => ({ ...judgeRule(r, readings[i]!), means: describeRule(r, parts), unit: RULE_UNITS[r.quantity] }));
  const count = (s: string): number => results.filter((r) => r.status === s).length;
  warnings.push(...skipped.map((s) => `Edit ${s}. The rules were measured without it.`));
  return { supported: true, results, met: count("met"), broken: count("broken"), unchecked: count("unchecked"), warnings };
}

export async function analyzeTolerances(ctx: ToolContext, params: { path: string; rule?: string } & RuleDraft) {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath), warnings: string[] = [];
  if (route.strategy !== "occt") return { supported: false, warnings: [needsSolid(route.format)] };
  const { rules, parts } = await readPartsFile(modelPath);
  const stored = params.rule === undefined ? undefined : rules.find((r) => r.name === params.rule!.trim());
  if (params.rule !== undefined && !stored) throw new Error(`There is no design rule "${params.rule}".`);
  const { rule, limits } = stored ? { rule: stored, limits: ruleLimits(stored) } : measurementFromDraft(params, parts);
  const raw = await readEdits(modelPath), wanted = configurationScope.getStore()?.configuration;
  const { variables } = effectiveVariables(raw.variables, { configurations: raw.configurations ?? [], activeConfiguration: raw.activeConfiguration ?? null }, wanted);
  const report = await analyseTolerances(variables, async (values) => {
    const points: TolerancePoint[] = [];
    await runInLanes(values.length, ctx.pipeline, ctx.lanes, async (i, pipeline) => {
      points[i] = await variableOverridesScope.run({ overrides: values[i]! }, async () =>
        pointOf(await measure({ ...ctx, pipeline }, modelPath, [rule], parts, i ? [] : warnings)));
    });
    return points;
  }, limits);
  return { supported: true, unit: RULE_UNITS[rule.quantity], ...report, warnings };
}
