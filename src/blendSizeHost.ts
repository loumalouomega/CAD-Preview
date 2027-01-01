/** Tries smaller sizes of a fillet or chamfer that did not build. Nothing is written. */
import { blendSizeOf, isBlendOp, searchBlendSize, type BlendOp, type BlendSize } from "./blendSize";
import type { EditOp, OpOutcome } from "./editOps";
import { applyEditsBRep } from "./occtOperations";
import { getOcct, isOcctWasmAbort, readShape, resolvedOperands, wrapOcctFault } from "./occtService";
import type { CadFormat } from "./fileRouter";

/** How long the search may take; a trial that has begun is finished. */
export const BLEND_SIZE_BUDGET_MS = 4000;

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function findBlendSize(
  extensionPath: string,
  bytes: Uint8Array,
  format: Extract<CadFormat, "step" | "iges" | "brep" | "csg">,
  ops: EditOp[],
  index: number,
  budgetMs: number = BLEND_SIZE_BUDGET_MS
): Promise<BlendSize> {
  if (!isBlendOp(ops[index])) throw new Error(`Operation ${index} is not a fillet or chamfer.`);
  const path = `/b.${format}`;
  let model: { oc: any; shape: any; op: BlendOp; cleanup: Array<{ delete(): void }> } | null = null;
  const release = (cleanup: Array<{ delete(): void }>): void => {
    for (const h of cleanup.reverse()) { try { h.delete(); } catch { /* already gone */ } }
  };
  /** The model as the operation finds it. Read again after a trial that crashed the kernel. */
  const open = async (): Promise<NonNullable<typeof model>> => {
    if (model) return model;
    const oc = await getOcct(extensionPath), cleanup: Array<{ delete(): void }> = [];
    oc.FS.writeFile(path, bytes);
    const base = readShape(oc, path, format, cleanup);
    const resolved = resolvedOperands(oc, base, ops.slice(0, index + 1), cleanup);
    return (model = { oc, shape: applyEditsBRep(oc, base, resolved.slice(0, index), cleanup), op: resolved[index] as BlendOp, cleanup });
  };
  const works = async (trial: BlendOp, again = false): Promise<boolean> => {
    const { oc, shape } = await open();
    const cleanup: Array<{ delete(): void }> = [], outcomes: OpOutcome[] = [];
    try {
      applyEditsBRep(oc, shape, [trial], cleanup, outcomes);
      return outcomes[0]!.applied && !outcomes[0]!.sizeFault;
    } catch (err) {
      if (!isOcctWasmAbort((err as Error)?.message ?? String(err))) return false;
      wrapOcctFault(err); // a fresh kernel from here on
      model = null;
      cleanup.length = 0;
      // Earlier work can have damaged the kernel's memory, so one crash does not condemn the size.
      return again ? false : works(trial, true);
    } finally {
      release(cleanup);
    }
  };
  try {
    const { op } = await open();
    if (!(blendSizeOf(op) > 0)) return { failingEdges: [], trials: 0 };
    const until = Date.now() + budgetMs;
    return await searchBlendSize(op, (trial) => works(trial), () => Date.now() < until);
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    const left = model as { oc: any; cleanup: Array<{ delete(): void }> } | null;
    if (left) {
      release(left.cleanup);
      try { left.oc.FS.unlink(path); } catch { /* not written */ }
    }
  }
}
