/** Answers the Edits history's `blendSizeRequest`, for any host. */
import type { BlendSize } from "./blendSize";
import type { EditOp } from "./editOps";
import type { HostToWebview } from "./protocol";

export interface BlendSizeDeps {
  /** The operations that are not baked into the file. */
  tailOps(): EditOp[];
  bakedThrough: number;
  find(ops: EditOp[], index: number): Promise<BlendSize>;
  post(message: HostToWebview): void;
}

export async function answerBlendSize(request: { requestId: string; index: number }, deps: BlendSizeDeps): Promise<void> {
  let found: BlendSize | undefined;
  try {
    found = await deps.find(deps.tailOps(), request.index - deps.bakedThrough);
  } catch {
    // The failed operation already says why; no size is offered.
  }
  deps.post({ type: "blendSizeResult", requestId: request.requestId, ...(found ? { found } : {}) });
}
