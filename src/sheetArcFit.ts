/**
 * Arc fitting of a drawing sheet's DXF on the compute pool. Separate from
 * `dxfSilhouette.ts`, which stays pure and Node-free.
 */
import { runComputeJobs } from "./computePool";
import type { ArcChain } from "./dxfArcFit";
import type { SheetLayout } from "./drawingSheet";
import { splitChains, type FittedSegments } from "./dxfSilhouette";

/** Chain vertices on a sheet from which fitting arcs on the compute pool pays for itself. */
const PARALLEL_MIN_CHAIN_POINTS = 5_000;
/** More slices than threads, so one list of long chains does not hold up the rest. */
const ARC_SLICES = 16;

/**
 * Fits the arcs of a sheet's view geometry on the compute pool, for
 * `sheetDxf`'s `fitted`. Chains are independent, so each list is dealt out in
 * slices; `sheetDxf` alone computes the same thing in place.
 */
export async function fitSheetArcs(layout: SheetLayout): Promise<FittedSegments> {
  const lists = layout.views.flatMap((v) =>
    v.layerGroups && v.layerGroups.length > 0 ? v.layerGroups.flatMap((g) => [g.visible, g.hidden]) : [v.visible, v.hidden]
  );
  const split = lists.map((segments) => splitChains(segments, 0));
  const all = split.flatMap((s) => s.polyChains);
  const points = all.reduce((n, c) => n + c.points.length, 0);
  const slices: ArcChain[][] = [];
  let size = Infinity;
  for (const chain of all) {
    if (size >= points / ARC_SLICES) {
      slices.push([]);
      size = 0;
    }
    slices[slices.length - 1].push(chain);
    size += chain.points.length;
  }
  const fitted = (await runComputeJobs(slices.map((chains) => ({ kind: "fitArcs" as const, chains })), points >= PARALLEL_MIN_CHAIN_POINTS)).flat();
  let at = 0;
  return new Map(
    split.map((s, i) => [lists[i], { polyChains: fitted.slice(at, (at += s.polyChains.length)), singleLines: s.singleLines }])
  );
}
