/** MCP handler for pipe networks: a table in, one op out, or what is wrong on which line and nothing saved. */
import * as fs from "fs";
import * as path from "path";
import { divisionOf } from "./dividedDisk";
import type { PipeNetworkOp } from "./editOps";
import { currentRevision } from "./mcpRevision";
import { applyEditOps, documentValuesOf, readEditsResolved, replaceEditOp, requireRoute, type ToolContext } from "./mcpTools";
import { evalExpr } from "./paramExpr";
import { describePipeNetwork, planPipeNetwork } from "./pipeNetwork";
import { readPipeTable } from "./pipeTable";

const MAX_TABLE_BYTES = 1_000_000;

type Size = number | string;

export async function addPipeNetwork(ctx: ToolContext, params: { path: string; table?: string; fromPath?: string; diameter: Size; thickness: Size; create?: PipeNetworkOp["create"]; divided?: "square"; core?: number; replace?: number; dryRun?: boolean }) {
  const modelPath = path.resolve(params.path), route = requireRoute(modelPath);
  if (route.strategy !== "occt") return { supported: false as const, applied: false, warnings: [`Pipe networks need a model with exact surfaces (got ${route.format}).`] };
  if ((params.table === undefined) === (params.fromPath === undefined)) throw new Error("Give either table (the text) or fromPath (a file with it).");
  const current = await readEditsResolved(modelPath), values = documentValuesOf(current), exprs: Record<string, string> = {};
  const replaced = params.replace === undefined ? undefined : current.fullOps[params.replace];
  if (params.replace !== undefined && replaced?.op !== "pipeNetwork") throw new Error(replaced ? `Op ${params.replace} is ${replaced.op}, not a pipe network.` : `Index ${params.replace} out of range — the op stack has ${current.fullOps.length} entries (0-based).`);
  const size = (name: "diameter" | "thickness"): number => {
    const given = params[name];
    if (typeof given === "number") return given;
    const r = evalExpr(given, values);
    if (!r.ok) throw new Error(`${name}: ${r.error}`);
    if (!Number.isFinite(Number(given))) exprs[name] = given;
    return r.value;
  };
  let text = params.table ?? "";
  if (params.fromPath !== undefined) {
    const file = path.resolve(path.dirname(modelPath), params.fromPath);
    if (fs.statSync(file).size > MAX_TABLE_BYTES) throw new Error(`${path.basename(file)} is larger than 1 MB, which is no pipe table.`);
    text = await fs.promises.readFile(file, "utf8");
  }
  const read = readPipeTable(text, { diameter: size("diameter"), thickness: size("thickness"), create: params.create ?? "pipe", ...divisionOf(params) }, values);
  const failed = (errors: { line: number; message: string }[]) => ({ supported: true as const, applied: false, errors, warnings: ["Nothing was added."] });
  if ("errors" in read) return failed(read.errors);
  const op = { ...read.op, ...(read.op.exprs || Object.keys(exprs).length > 0 ? { exprs: { ...read.op.exprs, ...exprs } } : {}) }, plan = planPipeNetwork(op);
  if (Array.isArray(plan)) return failed(plan.map((p) => ({ line: 0, message: p.message })));
  const report = {
    supported: true as const,
    summary: describePipeNetwork(op),
    /** Along the axes, bends included. */
    lengths: plan.totals,
    openEnds: plan.ends.map((e) => ({ node: e.node, point: e.point, outward: e.direction, diameter: 2 * e.radius, bore: 2 * e.bore })),
    ...(plan.blocks ? { blocks: plan.blocks.count } : {}),
    ...(plan.groups > 1 ? { separateNetworks: plan.groups } : {}),
  };
  if (params.dryRun) return { ...report, applied: false, op, warnings: [...plan.notes, "dryRun: nothing was saved."] };
  const opIndex = params.replace ?? current.fullOps.length;
  if (params.replace !== undefined) {
    const { warnings, ...done } = await replaceEditOp(ctx, modelPath, params.replace, op);
    return { ...report, ...done, opIndex, warnings: [...plan.notes, ...warnings], revision: await currentRevision(modelPath, "edits") };
  }
  const done = await applyEditOps(ctx, { path: modelPath, ops: [op] }), entry = done.report[0];
  return { ...report, applied: done.applied === 1, diagnostic: entry?.diagnostic ?? entry?.reason, hint: entry?.hint, model: done.model, opIndex, warnings: [...plan.notes, ...done.warnings], revision: await currentRevision(modelPath, "edits") };
}
