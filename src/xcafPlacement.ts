/**
 * Shared XCAF placement-aware traversal — walks a STEP document's shape labels
 * from the free roots and accumulates ancestor `TopLoc_Location`s so placed
 * assembly components correlate at their real positions.
 *
 * Verified against this build's `XCAFDoc_ShapeTool` (same call shapes as
 * `xcafTree.ts`): `GetShape_2(label)` on a component/reference label returns
 * a shape that ALREADY carries that component's own placement in its
 * `.Location_1()`; `.Moved(outerLoc)` composes only the ancestor-accumulated
 * transform onto it (`.Moved(loc)` composes with the shape's own location),
 * while `outerLoc.Multiplied(ownLoc)` is what gets passed DOWN to the children
 * of a referenced assembly label (resolved through `GetReferredShape`).
 * Non-free template shape labels stay out of the root walk and are visited
 * through the component reference that names them, so a colour/layer/material
 * stored on the shared template applies at every placed occurrence.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface XcafPlacementVisit {
  /** The label currently being walked (component occurrence label inside an assembly, or a free shape label). */
  label: Any;
  /** Referred template shape label when this label is a component reference; `null` otherwise. */
  referred: Any | null;
  /** The label describing the shape itself (`referred` when present, else `label`). */
  target: Any;
  /** `GetShape_2(label)` — own placement baked in. */
  shape: Any;
  /** `shape.Moved(outerLoc)` — world-positioned shape (the same handle as `shape` when `shape` is null). */
  positioned: Any;
  /** True when `target` is an XCAF assembly label. */
  isAssembly: boolean;
  depth: number;
}

/** Walks every free root label and its component/assembly children. Handles created along the way are pushed onto `cleanup`. */
export function walkXcafPlacement(
  oc: Any,
  cleanup: Array<{ delete(): void }>,
  shapesLabel: Any,
  visit: (entry: XcafPlacementVisit) => void,
  maxLabels = 20000
): void {
  const identityLoc = new oc.TopLoc_Location_1();
  cleanup.push(identityLoc);
  let walked = 0;
  const walkLabel = (label: Any, outerLoc: Any, depth: number): void => {
    if (++walked > maxLabels || depth > 32) return;
    const shape = oc.XCAFDoc_ShapeTool.GetShape_2(label);
    cleanup.push(shape);
    const shapeIsNull = typeof shape.IsNull === "function" && shape.IsNull();
    const ownLoc = shapeIsNull ? identityLoc : shape.Location_1();
    if (!shapeIsNull) cleanup.push(ownLoc);
    const combinedLoc = outerLoc.Multiplied(ownLoc);
    cleanup.push(combinedLoc);

    const referredLabel = new oc.TDF_Label();
    cleanup.push(referredLabel);
    const hasReferred = oc.XCAFDoc_ShapeTool.GetReferredShape(label, referredLabel);
    const target = hasReferred ? referredLabel : label;
    const isAssembly = oc.XCAFDoc_ShapeTool.IsAssembly(target);
    let positioned = shape;
    if (!shapeIsNull) {
      positioned = shape.Moved(outerLoc);
      cleanup.push(positioned);
    }
    visit({ label, referred: hasReferred ? referredLabel : null, target, shape, positioned, isAssembly, depth });

    if (depth >= 32 || !isAssembly) return;
    const it = new oc.TDF_ChildIterator_2(target, false);
    cleanup.push(it);
    for (; it.More(); it.Next()) {
      const child = it.Value();
      cleanup.push(child);
      walkLabel(child, combinedLoc, depth + 1);
    }
  };
  const rootIt = new oc.TDF_ChildIterator_2(shapesLabel, false);
  cleanup.push(rootIt);
  for (; rootIt.More(); rootIt.Next()) {
    const label = rootIt.Value();
    cleanup.push(label);
    if (oc.XCAFDoc_ShapeTool.IsFree(label)) walkLabel(label, identityLoc, 0);
  }
}
