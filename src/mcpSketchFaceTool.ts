/** MCP handler for "Sketch from face": a flat face redrawn as an editable sketch. */
import * as path from "path";
import type { BRepFormat } from "./massProperties";
import { currentRevision } from "./mcpRevision";
import { writeEdits } from "./mcpSidecars";
import { readEditsResolved, readOcctSource, requireRoute, type ToolContext } from "./mcpTools";
import { describeSketchConstraint } from "./sketchConstraints";
import { describeFaceSketch, planFaceSketch } from "./sketchFromFace";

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
