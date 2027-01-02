/**
 * Live sketches for the tools. Every reading of a model's edits passes through
 * {@link followed}, so an export, a mesh, a configuration or a step of a sweep
 * sees each sketch as the variables and the model edges want it now.
 */
import { AsyncLocalStorage } from "async_hooks";
import * as fs from "fs/promises";
import * as path from "path";
import type { EditOp } from "./editOps";
import { routeFile } from "./fileRouter";
import type { BRepFormat } from "./massProperties";
import { readOcctSource, type ToolContext } from "./mcpTools";
import { describeLost, followSketches, mayNeedFollowing, rememberLocated, type SketchFollowDeps, type SketchFollowResult, type SketchState } from "./sketchFollow";

/** What to do to an op list before the kernel sees it: suppression, and the ops that are already in the file. */
type Replayed = (ops: EditOp[]) => EditOp[];
type Follower = (modelPath: string, state: SketchState, replayed: Replayed) => Promise<SketchFollowResult>;

let follower: Follower | undefined;

/** Set once by the server. Without it sketches stay as they are stored. */
export const setSketchFollower = (f: Follower | undefined): void => void (follower = f);

/** What the sketches of each model had to report during one tool call. */
const notes = new AsyncLocalStorage<Map<string, string[]>>();

/** Runs a tool and returns, beside its result, what the sketches that it read had to report. */
export async function withSketchNotes<T>(run: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const found = new Map<string, string[]>(), result = await notes.run(found, run), all = [...new Set([...found.values()].flat())];
  return { result, warnings: all.length > 6 ? [...all.slice(0, 6), `${all.length - 6} more messages about sketches.`] : all };
}

/** The state with its sketches up to date. `strict` throws where a sketch cannot follow, for results that would be wrong then. */
export async function followed(modelPath: string, state: SketchState, replayed: Replayed, strict: boolean): Promise<SketchState & { changed: boolean }> {
  if (!follower || !mayNeedFollowing(state)) {
    notes.getStore()?.delete(modelPath);
    return { ...state, changed: false };
  }
  const r = await follower(modelPath, state, replayed);
  if (strict && r.issues.length > 0) throw new Error(r.issues.join(" "));
  notes.getStore()?.set(modelPath, [...r.issues, ...describeLost(r.lost)]);
  return { ...state, ops: r.ops, constraints: r.constraints, changed: r.changed };
}

/** The follower of the server. The last readings are kept, for one call reads the same model several times. */
export function createSketchFollower(ctx: ToolContext): Follower {
  const recent = new Map<string, Promise<SketchFollowResult>>();
  const follow = async (modelPath: string, state: SketchState, replayed: Replayed): Promise<SketchFollowResult> => {
    const solve: SketchFollowDeps["solve"] = async (input) => {
      const solved = await ctx.pipeline.solveSketch?.(input);
      if (!solved) throw new Error("Sketch solving is unavailable in this pipeline.");
      return solved;
    };
    const located = rememberLocated(async (ops) => {
      const route = routeFile(modelPath);
      if (route?.strategy !== "occt") throw new Error("only a model with exact surfaces has edges that a sketch can follow");
      const src = await readOcctSource(ctx, modelPath, route, []);
      if (!src.ok) throw new Error(src.reason);
      return ctx.pipeline.locateEdgeReferences(ctx.extensionPath, src.bytes, src.format as BRepFormat, ops);
    }, async () => "");
    return followSketches(state, {
      solve,
      locate: async (ops) => (await located(replayed(ops))).map((f) => ({ ...f, index: f.index + state.bakedThrough })),
    });
  };
  return async (modelPath, state, replayed) => {
    const file = await fs.stat(modelPath).catch(() => undefined);
    const key = JSON.stringify([path.resolve(modelPath), file?.mtimeMs, file?.size, state, replayed(state.ops).map((o) => o.suppressed === true)]);
    const known = recent.get(key), run = known ?? follow(modelPath, state, replayed);
    recent.delete(key);
    recent.set(key, run);
    if (recent.size > 24) recent.delete(recent.keys().next().value!);
    run.catch(() => recent.delete(key));
    return run;
  };
}
