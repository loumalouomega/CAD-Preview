/** MCP handlers for sketches taken from the model: a flat face redrawn, and model edges to draw against. */
import * as path from "path";
import { planeOfSketch } from "./edgeReference";
import type { EditOp, Vec3 } from "./editOps";
import type { BRepFormat } from "./massProperties";
import { currentRevision } from "./mcpRevision";
import { readPlanes, writeEdits } from "./mcpSidecars";
import { readEditsResolved, readOcctSource, requireRoute, type ToolContext } from "./mcpTools";
import { describeSketchConstraint } from "./sketchConstraints";
import { addReferences, describeFaceSketch, planFaceSketch } from "./sketchFromFace";

export async function sketchFromFace(ctx: ToolContext, params: { path: string; face: string; dimensions?: boolean; dryRun?: boolean }) {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath), warnings: string[] = [];
  if (route.strategy !== "occt") return { supported: false as const, applied: false, warnings: [`Only a model with exact surfaces has faces to sketch from (got ${route.format}).`] };
  const current = await readEditsResolved(modelPath), src = await readOcctSource(ctx, modelPath, route, warnings);
  if (!src.ok) throw new Error(src.reason);
  const outline = await ctx.pipeline.faceOutline(ctx.extensionPath, src.bytes, src.format as BRepFormat, current.ops, params.face);
  const doc = { ops: current.fullOps, constraints: current.sketchConstraints, variables: current.variables };
  const plan = await planFaceSketch(doc, outline, { dimensions: params.dimensions !== false }, async (input) => {
    const solved = await ctx.pipeline.solveSketch?.(input);
    if (!solved) throw new Error("Sketch solving is unavailable in this pipeline.");
    return solved;
  });
  const made = plan.variables.slice(current.variables.length), first = current.fullOps.length - current.ops.length;
  const drawn = await ctx.pipeline.sketchCurveIds(ctx.extensionPath, src.bytes, src.format as BRepFormat, [...current.ops, ...plan.ops.slice(current.fullOps.length)]);
  const added = plan.constraints.slice(current.sketchConstraints.length), edgesOf = (op: number): string[] => drawn.find((d) => d.op + first === op)?.edgeIds ?? [];
  if (!params.dryRun) await writeEdits(modelPath, plan.ops, plan.variables, current.bakedThrough, undefined, plan.constraints);
  else warnings.push("dryRun: nothing was saved.");
  return {
    supported: true as const,
    applied: !params.dryRun,
    face: params.face,
    summary: describeFaceSketch(plan),
    plane: { origin: outline.origin, normal: outline.normal },
    /** One per loop: the outline first, then the holes. All `edges` together are the profileEdges of an extrude. */
    profiles: plan.loops.map((l) => ({ ops: l.ops, edges: l.ops.flatMap(edgesOf), role: l.outer ? ("outline" as const) : ("hole" as const), closed: l.closed })),
    addedOps: plan.ops.length - current.fullOps.length,
    dimensions: made.map((v) => ({ variable: v.name, value: v.value })),
    constraints: added.map((c, i) => ({ index: current.sketchConstraints.length + i, description: describeSketchConstraint(c) })),
    freedom: plan.freedom,
    ...(plan.left.length ? { leftOut: plan.left } : {}),
    warnings: [...warnings, ...plan.dropped.map((d) => `Left out because it contradicts the rest: ${d}`)],
    ...(params.dryRun ? {} : { revision: await currentRevision(modelPath, "edits") }),
  };
}

export async function sketchUseEdge(ctx: ToolContext, params: { path: string; edges: string[]; face?: string; planeId?: string; origin?: Vec3; normal?: Vec3; dryRun?: boolean }) {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath), warnings: string[] = [];
  if (route.strategy !== "occt") return { supported: false as const, applied: false, warnings: [`Only a model with exact edges has edges to draw against (got ${route.format}).`] };
  const current = await readEditsResolved(modelPath), src = await readOcctSource(ctx, modelPath, route, warnings);
  if (!src.ok) throw new Error(src.reason);
  const source = [ctx.extensionPath, src.bytes, src.format as BRepFormat] as const;
  const drawn = params.origin || params.normal ? undefined : planeOfSketch(current.ops);
  let plane = { origin: params.origin ?? drawn?.origin ?? ([0, 0, 0] as Vec3), normal: params.normal ?? drawn?.normal ?? ([0, 0, 1] as Vec3) };
  if (params.face) plane = await ctx.pipeline.faceOutline(...source, current.ops, params.face);
  else if (params.planeId) {
    const planes = await readPlanes(modelPath), stored = planes.find((p) => p.id === params.planeId);
    if (!stored) throw new Error(`Unknown plane "${params.planeId}"${planes.length ? `; the planes of this model are ${planes.map((p) => p.id).join(", ")}` : "; this model has no stored planes"}.`);
    plane = { origin: stored.point, normal: stored.normal };
  }
  if (!(Math.hypot(...plane.normal) > 1e-9)) throw new Error("normal must not be a zero vector.");
  const found = await ctx.pipeline.edgesForReference(...source, current.ops, params.edges), plan = addReferences(current.fullOps, found.curves, plane, found.of);
  if (!params.dryRun && plan.added > 0) await writeEdits(modelPath, plan.ops, current.variables, current.bakedThrough);
  if (params.dryRun) warnings.push("dryRun: nothing was saved.");
  return {
    supported: true as const,
    applied: !params.dryRun && plan.added > 0,
    plane: { origin: plane.origin, normal: plane.normal },
    /** One per edge that could be used, with the op that a constraint names. */
    references: plan.references.map(({ edge, op }) => ({ edge, op, kind: (plan.ops[op] as EditOp).op, known: op < current.fullOps.length })),
    ...(plan.refused.length ? { refused: plan.refused } : {}),
    warnings,
    ...(params.dryRun ? {} : { revision: await currentRevision(modelPath, "edits") }),
  };
}
