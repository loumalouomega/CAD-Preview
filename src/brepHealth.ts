/**
 * B-rep validity report — the kernel half (the read-only sibling of
 * `meshHeal.ts`'s `checkMeshHealth` for exact geometry). Facts only: OCCT's
 * own checkers decide validity, this module just enumerates and names what
 * they say. No repair — `ShapeFix_*` is mostly dead in this build and this
 * report is read-only by design.
 *
 * Call shapes, verified against the live WASM (opencascade.js 1.1.1) by the
 * probe recorded in AGENTS.md's "B-rep validity report" section:
 * - `new oc.BRepCheck_Analyzer(shape, true)` — exactly 2 args (the 4-arg
 *   parallel/exact form is not bound); geometric controls on.
 * - `IsValid_2()` is the WHOLE-shape overload, `IsValid_1(sub)` the
 *   per-subshape one (the suffix order is the reverse of the header's).
 * - `Result(sub)` → `Handle_BRepCheck_Result`; `.get().Status()` for the
 *   subshape's own statuses, `InitContextIterator`/`MoreShapeInContext`/
 *   `StatusOnShape_2`/`NextShapeInContext` for statuses judged in a parent's
 *   context (daratech.stp's `UnorientableShape` faces surface there).
 * - `BRepCheck_ListOfStatus_3(list)` is the copy ctor (`_2` takes an
 *   allocator); a copy is drained with `First_1`/`RemoveFirst` so the
 *   analyzer's own list is never mutated.
 * - `ShapeAnalysis_ShapeContents` (unsuffixed) `.Perform(shape)` + `Nb*`.
 * - `ShapeAnalysis_Shell` (unsuffixed) `.LoadShells(s)` +
 *   `CheckOrientedShells(s, true, false)` + `.FreeEdges()` (a compound).
 * - `ShapeAnalysis_FreeBounds_2(shape, tol, shared=true, splitClosed=false)` →
 *   `GetClosedWires()` / `GetOpenWires()` (compounds of wires; probe
 *   `scripts/probe/examples/occt-brep-health-facts.ts`: piston.stp's 48 open
 *   edges → 14 closed wires over exactly 48 edges, 19 ms; turbine.stp 115 ms).
 * - Signed volume = `volumePropertiesAdaptive(...)` + `Mass()` on the solid
 *   (block.stp 60, `.Reversed()` -60).
 * - `BRepExtrema_SelfIntersection` is NOT usable: every constructor needs the
 *   unbound `BRepExtrema_ElementFilter` ("Cannot construct … due to unbound
 *   types"), so exact self-intersection is out — the opt-in sampled fact
 *   below (`sampleSelfIntersection`, the sampled self-intersection roadmap item) routes around it with
 *   meshio++ `findIntersections` over the viewer-tolerance tessellation.
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { volumePropertiesAdaptive } from "./brepGProp";
import { applyEditsBRep, collectEdges, collectFaces, collectSolids } from "./occtOperations";
import type { EditOp } from "./editOps";
import type { BRepFormat } from "./massProperties";
import { tessellateByGroup } from "./meshExtract";
import { TESSELLATION_PRESETS } from "./tessellationQuality";
import { buildEdgeFaceAdjacency } from "./edgeEnumeration";
import { weldTriangleSoup } from "./meshComponents";
import { getMeshio, wrapMeshioFault } from "./meshioService";
import {
  capFreeBoundaries,
  capIssues,
  classifySelfIntersectionPairs,
  statusNameTable,
  statusNames,
  type BrepFreeBoundary,
  type BrepHealthCounters,
  type BrepHealthReport,
  type BrepSolidHealth,
  type BrepSubshapeIssue,
  type SampledSelfIntersection,
} from "./brepHealthReport";

type Cleanup = Array<{ delete(): void }>;

/** Drains a COPY of a `BRepCheck_ListOfStatus` into raw values. */
function statusValues(oc: any, list: any): number[] {
  const out: number[] = [];
  const copy = new oc.BRepCheck_ListOfStatus_3(list);
  try {
    // A status list is a handful of entries; the guard only protects against
    // a binding that never shrinks the list.
    for (let guard = 0; copy.Size() > 0 && guard < 256; guard++) {
      out.push(copy.First_1().value);
      copy.RemoveFirst();
    }
  } finally {
    copy.delete();
  }
  return out;
}

/** Own + contextual status values of one subshape (empty if no result). */
function subshapeStatusValues(oc: any, analyzer: any, sub: any): number[] {
  const handle = analyzer.Result(sub);
  if (!handle || handle.IsNull()) return [];
  const result = handle.get();
  const values = statusValues(oc, result.Status());
  result.InitContextIterator();
  for (let guard = 0; result.MoreShapeInContext() && guard < 1024; guard++) {
    values.push(...statusValues(oc, result.StatusOnShape_2()));
    result.NextShapeInContext();
  }
  return values;
}

function explore(oc: any, shape: any, kind: any, cleanup: Cleanup): any[] {
  const out: any[] = [];
  const ex = new oc.TopExp_Explorer_2(shape, kind, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  cleanup.push(ex);
  for (; ex.More(); ex.Next()) {
    const s = ex.Current();
    cleanup.push(s);
    out.push(s);
  }
  return out;
}

/** Open-boundary edges of every shell in `shape` (`null` if uncomputable). */
function openBoundaryEdges(oc: any, shape: any, cleanup: Cleanup): number | null {
  try {
    const sas = new oc.ShapeAnalysis_Shell();
    cleanup.push(sas);
    sas.LoadShells(shape);
    sas.CheckOrientedShells(shape, true, false);
    if (!sas.HasFreeEdges()) return 0;
    const free = sas.FreeEdges();
    cleanup.push(free);
    return explore(oc, free, oc.TopAbs_ShapeEnum.TopAbs_EDGE, cleanup).length;
  } catch {
    return null;
  }
}

/** Free-bound tolerance: sewing-ladder floor — edges closer than this share an end. */
const FREE_BOUND_TOLERANCE = 1e-4;

/** Open-boundary edges chained into wires (`null` if uncomputable). */
function freeBoundaries(oc: any, shape: any, cleanup: Cleanup): BrepFreeBoundary[] | null {
  try {
    const fb = new oc.ShapeAnalysis_FreeBounds_2(shape, FREE_BOUND_TOLERANCE, true, false);
    cleanup.push(fb);
    const out: BrepFreeBoundary[] = [];
    for (const closed of [true, false]) {
      const compound = closed ? fb.GetClosedWires() : fb.GetOpenWires();
      cleanup.push(compound);
      for (const wire of explore(oc, compound, oc.TopAbs_ShapeEnum.TopAbs_WIRE, cleanup)) {
        const wireEdges = explore(oc, wire, oc.TopAbs_ShapeEnum.TopAbs_EDGE, cleanup);
        let length = 0;
        for (const e of wireEdges) {
          const props = new oc.GProp_GProps_1();
          cleanup.push(props);
          oc.BRepGProp.LinearProperties(e, props, false, false);
          length += props.Mass();
        }
        out.push({ closed, edgeCount: wireEdges.length, length });
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Signed volume of one solid (`null` if uncomputable). */
function solidSignedVolume(oc: any, solid: any, cleanup: Cleanup): number | null {
  try {
    const props = new oc.GProp_GProps_1();
    cleanup.push(props);
    volumePropertiesAdaptive(oc, solid, props);
    const v: number = props.Mass();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

function contentCounters(oc: any, shape: any, cleanup: Cleanup): BrepHealthCounters | null {
  try {
    const sc = new oc.ShapeAnalysis_ShapeContents();
    cleanup.push(sc);
    sc.Perform(shape);
    return {
      solids: sc.NbSolids(),
      shells: sc.NbShells(),
      faces: sc.NbFaces(),
      edges: sc.NbEdges(),
      looseEdges: sc.NbFreeEdges(),
      looseFaces: sc.NbFreeFaces(),
      looseWires: sc.NbFreeWires(),
      solidsWithVoids: sc.NbSolidsWithVoids(),
    };
  } catch {
    return null;
  }
}

/** Options for `checkBrepHealth`. `undefined` crosses `kernelIpc` as `null`,
 * so every field is null-tolerant — a default parameter would not catch it
 * (the `checkMeshConformity` trap). */
export interface BrepHealthOptions {
  /** Run the sampled self-intersection check (the sampled self-intersection roadmap item). Off by default:
   * it pays a second tessellation plus a lazy meshio++ load on every check. */
  selfIntersection?: boolean | null;
}

/**
 * Sampled self-intersection over the viewer-tolerance tessellation (roadmap
 * 2.4, probe `scripts/probe/examples/brep-self-intersection.ts`): per-face
 * `face-N` triangle ranges from `tessellateByGroup` at the `standard` preset
 * → one meshio++ triangle mesh → `findIntersections` (exact triangle-triangle
 * tests, global cell ids) → `classifySelfIntersectionPairs`.
 *
 * Returns `{ fact: null, note }` (never throws) when there is nothing to
 * check, the tessellation exceeds the triangle ceiling, or meshio++ cannot
 * initialise — the caller reports the note, and the BRepCheck facts above
 * are unaffected. A meshio++ abort mid-check resets the singleton through
 * the house primitive before degrading, so later calls are unaffected.
 * `findIntersections` does not need MEMFS staging: the mesh crosses to the
 * singleton in memory.
 */
/** Above this many tessellated triangles the sampled check degrades instead
 * of running: `findIntersections` pair memory is unbounded in the crossing
 * count (a 122k-triangle dense self-crossing tessellation aborts the WASM
 * module even with `maxPairs` set — probed), while 27k triangles costs ~1.4 s.
 * 50 000 is the repo's standard mesh budget number, not a measured cliff. */
export const SELF_INTERSECTION_MAX_TRIANGLES = 50000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sampleSelfIntersection(
  oc: any,
  shape: any
): Promise<{ fact: SampledSelfIntersection | null; note: string | null }> {
  try {
    const groups = tessellateByGroup(oc, shape, TESSELLATION_PRESETS.standard);
    const linearDeflection = TESSELLATION_PRESETS.standard.linearDeflection;
    const faceIds: string[] = [];
    const solidOfFace: number[] = [];
    const positions: number[] = [];
    const data: number[] = [];
    const faceOfTri: number[] = [];
    const triVerts: number[][] = [];
    groups.forEach((g, gi) => {
      for (const f of g.faces) {
        const fi = faceIds.length;
        faceIds.push(f.faceId);
        solidOfFace.push(gi);
        const p = f.buffers.positions;
        const ix = f.buffers.indices;
        const base = positions.length / 3;
        for (let i = 0; i < p.length; i++) positions.push(p[i]);
        for (let t = 0; t < ix.length; t += 3) {
          const vv = [base + ix[t], base + ix[t + 1], base + ix[t + 2]];
          data.push(...vv);
          triVerts.push(vv);
          faceOfTri.push(fi);
        }
      }
    });
    const triCount = faceOfTri.length;
    if (triCount === 0) return { fact: null, note: "the model tessellated to no triangles" };
    if (triCount > SELF_INTERSECTION_MAX_TRIANGLES) {
      return {
        fact: null,
        note: `the viewer-tolerance tessellation has ${triCount} triangles, above the ${SELF_INTERSECTION_MAX_TRIANGLES}-triangle sampled-check ceiling`,
      };
    }
    // Weld for the neighbour test AND the conformity gate: the per-face soup
    // duplicates every shared vertex, which would read as unwelded facets.
    // `weldTriangleSoup` preserves triangle order, so output triangle `t` is
    // input triangle `t`.
    const soup = new Float32Array(triCount * 9);
    const points = new Float64Array(positions);
    for (let i = 0; i < triCount; i++) {
      for (let k = 0; k < 3; k++) {
        const vi = triVerts[i][k];
        soup[i * 9 + k * 3] = points[vi * 3];
        soup[i * 9 + k * 3 + 1] = points[vi * 3 + 1];
        soup[i * 9 + k * 3 + 2] = points[vi * 3 + 2];
      }
    }
    const welded = weldTriangleSoup(soup);
    let m: Awaited<ReturnType<typeof getMeshio>>;
    try {
      m = await getMeshio();
    } catch {
      // No reset: `analyzeMeshioSurfaces` degrades the same way — `getMeshio`
      // throws when the module cannot load, not on a live-instance abort.
      return { fact: null, note: "meshio++ could not initialise" };
    }
    const num = (v: unknown): number => {
      const x = Number(v);
      return Number.isFinite(x) ? x : 0;
    };
    const wmesh = {
      points: new Float64Array(welded.positions),
      dim: 3,
      cells: [{ type: "triangle", nodesPerCell: 3, data: welded.indices }],
    };
    const c = m.checkConformity(wmesh, { attachFlags: false }) as unknown as Record<string, unknown>;
    const mesh = {
      points,
      dim: 3,
      cells: [{ type: "triangle", nodesPerCell: 3, data: new Int32Array(data) }],
    };
    const r = m.findIntersections(mesh, { segments: false }) as unknown as {
      pairs: ArrayLike<number>;
    };
    const adjCleanup: Cleanup = [];
    let sharedEdgeKeys = new Set<string>();
    try {
      const { edgeFaces } = buildEdgeFaceAdjacency(oc, shape, adjCleanup);
      for (const bucket of edgeFaces.values()) {
        for (const entry of bucket) {
          const idx = (entry as { faceIdxs: number[] }).faceIdxs;
          for (let a = 0; a < idx.length; a++) {
            for (let b = a + 1; b < idx.length; b++) {
              sharedEdgeKeys.add(`${Math.min(idx[a], idx[b])}:${Math.max(idx[a], idx[b])}`);
            }
          }
        }
      }
    } finally {
      for (let i = adjCleanup.length - 1; i >= 0; i--) {
        try { adjCleanup[i].delete(); } catch { /* already freed */ }
      }
    }
    const classified = classifySelfIntersectionPairs({
      points,
      triVerts,
      faceOfTri,
      solidOfFace,
      faceIds,
      weldedTris: welded.indices,
      sharedEdgeKeys,
      pairs: r.pairs ?? [],
    });
    return {
      fact: {
        sampled: true,
        linearDeflection,
        checkedTriangles: triCount,
        rawPairs: classified.rawPairs,
        counts: classified.counts,
        facePairs: classified.facePairs,
        facePairCount: classified.facePairCount,
        conformity: {
          conforming: c.conforming === true,
          numPartialOverlaps: num(c.numPartialOverlaps),
          numUnweldedFacets: num(c.numUnweldedFacets),
          numBoundaryFacets: num(c.numBoundaryFacets),
          numNonManifoldFacets: num(c.numNonManifoldFacets),
        },
      },
      note: null,
    };
  } catch (err) {
    // A WASM abort mid-check corrupts the meshio++ singleton, so reset it
    // through the house primitive before degrading — otherwise every later
    // meshio++ call in this worker fails the same way with no visible cause.
    // (`wrapMeshioFault` returns the error for rethrow paths; here the
    // returned error is discarded because the contract is degrade-to-null.)
    wrapMeshioFault(err);
    return { fact: null, note: "the sampled check failed inside meshio++" };
  }
}

export async function checkBrepHealth(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  options?: BrepHealthOptions | null
): Promise<BrepHealthReport> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/bh.${format}`; // ≤10 chars — the MEMFS path-length cliff
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Cleanup = [];
  const t0 = Date.now();
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    const table = statusNameTable(oc.BRepCheck_Status);

    const analyzer = new oc.BRepCheck_Analyzer(shape, true);
    cleanup.push(analyzer);
    const valid: boolean = analyzer.IsValid_2();

    const shellKind = oc.TopAbs_ShapeEnum.TopAbs_SHELL;
    const solids = collectSolids(oc, shape, cleanup);
    const groups: Array<[string, any[]]> = [
      ["solid", solids.map((s) => s.solid)],
      ["shell", explore(oc, shape, shellKind, cleanup)],
      ["face", collectFaces(oc, shape, cleanup)],
      ["edge", collectEdges(oc, shape, cleanup)],
    ];

    const issues: BrepSubshapeIssue[] = [];
    let analyzed = 0;
    for (const [kind, subs] of groups) {
      subs.forEach((sub, i) => {
        analyzed++;
        const subValid: boolean = analyzer.IsValid_1(sub);
        const names = statusNames(subshapeStatusValues(oc, analyzer, sub), table);
        if (!subValid || names.length > 0) issues.push({ id: `${kind}-${i}`, statuses: names, valid: subValid });
      });
    }

    const solidReports: BrepSolidHealth[] = solids.map((s) => {
      const shells = explore(oc, s.solid, shellKind, cleanup);
      const openShellCount = shells.filter((sh) =>
        statusNames(subshapeStatusValues(oc, analyzer, sh), table).includes("NotClosed")
      ).length;
      return {
        solidId: s.id,
        valid: analyzer.IsValid_1(s.solid),
        shellCount: shells.length,
        openShellCount,
        openBoundaryEdgeCount: openBoundaryEdges(oc, s.solid, cleanup),
        signedVolume: solidSignedVolume(oc, s.solid, cleanup),
      };
    });

    const openBoundaryEdgeCount = openBoundaryEdges(oc, shape, cleanup);
    // Nothing open → no wires to group; skip the extra pass on a closed model.
    const wires = openBoundaryEdgeCount === 0 ? [] : freeBoundaries(oc, shape, cleanup);
    // The sampled check runs AFTER the BRepCheck passes (it re-tessellates the
    // same edited shape), and never throws: a `null` fact means "not run",
    // with the reason in `selfIntersectionNote`. `undefined` arrives as `null`
    // over kernelIpc, so the flag is read null-tolerantly.
    const sampled =
      options?.selfIntersection === true ? await sampleSelfIntersection(oc, shape) : { fact: null, note: null };
    return {
      valid,
      counters: contentCounters(oc, shape, cleanup),
      openBoundaryEdgeCount,
      freeBoundaries: wires ? capFreeBoundaries(wires) : null,
      freeBoundaryCount: wires ? wires.length : null,
      solids: solidReports,
      issues: capIssues(issues),
      issueCount: issues.length,
      analyzedSubshapes: analyzed,
      selfIntersection: sampled.fact,
      ...(sampled.note !== null ? { selfIntersectionNote: `Sampled self-intersection did not run: ${sampled.note}.` } : {}),
      elapsedMs: Date.now() - t0,
    };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* already freed with its owner */
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* not written */
    }
  }
}
