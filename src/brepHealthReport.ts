/**
 * Pure half of the B-rep validity report (no OCCT, no vscode, no DOM) — the
 * report shape plus the small bookkeeping the kernel half needs, kept here so
 * it unit-tests headless and the webview can import the types without pulling
 * in the kernel's module graph.
 *
 * Every field is a FACT from OCCT's own checkers, never a pass/fail verdict of
 * ours (`verdictConventions`): `BRepCheck_Analyzer` for validity and named
 * statuses, `ShapeAnalysis_ShapeContents` for counters, `ShapeAnalysis_Shell`
 * for open-boundary edges, `ShapeAnalysis_FreeBounds` for their grouping into
 * wires, `BRepGProp` for each solid's signed volume — plus the sampled
 * self-intersection fact (the sampled self-intersection roadmap item), which meshio++'s exact
 * triangle-triangle tests supply because `BRepExtrema_SelfIntersection` is
 * unbound in this build.
 */

/** One subshape the analyzer judged invalid, or that carries a non-NoError
 * status. `id` is `solid-N`/`face-N`/`edge-N` (the same positional ids every
 * other tool uses) or a report-local `shell-N` — shells have no entity id
 * anywhere else in this codebase, so `shell-N` is NOT an operand id. */
export interface BrepSubshapeIssue {
  id: string;
  /** `BRepCheck_Status` member names without the `BRepCheck_` prefix
   * (`"UnorientableShape"`, `"NotClosed"`, …). Can be empty: OCCT sometimes
   * marks a parent invalid only because a child is, with no status of its own. */
  statuses: string[];
  /** `BRepCheck_Analyzer.IsValid(sub)`. */
  valid: boolean;
}

export interface BrepSolidHealth {
  solidId: string;
  /** `IsValid(solid)` — covers the solid's whole subshape tree. */
  valid: boolean;
  shellCount: number;
  /** Shells of this solid carrying the `NotClosed` status. */
  openShellCount: number;
  /** Edges bounding exactly one face of this solid's shells
   * (`ShapeAnalysis_Shell.FreeEdges`) — 0 for a closed solid. */
  openBoundaryEdgeCount: number | null;
  /** Signed volume in mm³ (`BRepGProp`, adaptive). Negative means the solid's
   * shell is oriented inward — a reversed solid can pass the topology checks —
   * and 0 means a degenerate or open one. `null` if uncomputable. */
  signedVolume: number | null;
}

/** One wire of `ShapeAnalysis_FreeBounds`: the open-boundary edges chained end
 * to end. A closed wire is a hole's rim; an open one is a gap that does not
 * close on itself. */
export interface BrepFreeBoundary {
  closed: boolean;
  edgeCount: number;
  /** Summed edge length in mm (`BRepGProp.LinearProperties`). */
  length: number;
}

export interface BrepHealthCounters {
  solids: number;
  shells: number;
  faces: number;
  edges: number;
  /** `NbFreeEdges`: edges belonging to no face at all (wireframe debris) —
   * NOT open-boundary edges, which `openBoundaryEdgeCount` reports. */
  looseEdges: number;
  /** `NbFreeFaces`: faces belonging to no shell. */
  looseFaces: number;
  looseWires: number;
  solidsWithVoids: number;
}

export interface BrepHealthReport {
  /** `BRepCheck_Analyzer.IsValid()` over the whole (edited) shape. */
  valid: boolean;
  counters: BrepHealthCounters | null;
  /** Open-boundary edges over every shell in the shape. */
  openBoundaryEdgeCount: number | null;
  /** The open-boundary edges grouped into wires (`ShapeAnalysis_FreeBounds`),
   * at most `MAX_REPORTED_FREE_BOUNDARIES`, closed wires first. `null` if
   * uncomputable. */
  freeBoundaries: BrepFreeBoundary[] | null;
  /** Total wires found, before capping (`null` with `freeBoundaries`). */
  freeBoundaryCount: number | null;
  solids: BrepSolidHealth[];
  /** At most `MAX_REPORTED_ISSUES`, in solid → shell → face → edge order. */
  issues: BrepSubshapeIssue[];
  /** Total issues found, before capping. */
  issueCount: number;
  /** Subshapes checked (solids + shells + faces + edges). */
  analyzedSubshapes: number;
  /** Sampled self-intersection fact (roadmap "Sampled B-rep self-intersection", opt-in). `null` when the
   * check was not requested — and when it was requested but could not run
   * (see `selfIntersectionNote`, which the caller reports). */
  selfIntersection: SampledSelfIntersection | null;
  /** Why a requested sampled check did not run (absent when it ran or was
   * never requested). The BRepCheck facts above are unaffected either way. */
  selfIntersectionNote?: string;
  elapsedMs: number;
}

/** Cap on `SampledSelfIntersection.facePairs`; `facePairCount` is the true total. */
export const MAX_REPORTED_SELF_PAIRS = 50;

/** Two triangles count as coplanar while their unit normals are parallel
 * within ~2.5 degrees — the same tolerance the 3.14 probe verified against
 * the self-crossing torus (2 coplanar of 2 998 pairs) and the dirty
 * tessellations (daratech's 14–19 pairs all coplanar). */
export const SELF_INTERSECTION_COPLANAR_DOT = 0.999;

/** One sampled self-intersection fact over the tessellated B-rep. */
export interface SampledSelfIntersection {
  /** Always true: marks the fact as sampled, never "proven free of
   * self-intersection". */
  sampled: true;
  /** Linear deflection (mm) of the tessellation that was checked — the
   * viewer's `standard` preset, so the fact describes the displayed mesh. */
  linearDeflection: number;
  /** Triangles examined. */
  checkedTriangles: number;
  /** `findIntersections` triangle pairs before classification. */
  rawPairs: number;
  counts: {
    /** Pairs sharing a welded vertex: adjacent triangles and dirty-tessellation
     * duplicates (daratech's 14–19 pairs are all these). */
    meshNeighbours: number;
    /** Pairs on one face that are not neighbours (kept only when transverse). */
    sameFace: number;
    /** Pairs on different faces joined by a B-rep edge. */
    sharedEdge: number;
    /** Pairs in different solids: assembly interference (the clash domain),
     * never self-intersection (the overlapping-boxes compound's 52 and
     * as1_pe.stp's ~44k–119k pairs are all these). */
    crossSolid: number;
    /** Same-solid, non-neighbour, coplanar pairs: contacts, not crossings. */
    coplanarIntra: number;
    /** Same-solid, non-neighbour, transverse pairs: the crossings. */
    transverseIntra: number;
  };
  /** Distinct `face-A<->face-B` crossings, at most `MAX_REPORTED_SELF_PAIRS`. */
  facePairs: string[];
  /** Distinct crossings before capping. */
  facePairCount: number;
  /** `checkConformity` over the welded skin: the cheap first gate. */
  conformity: {
    conforming: boolean;
    numPartialOverlaps: number;
    numUnweldedFacets: number;
    numBoundaryFacets: number;
    numNonManifoldFacets: number;
  };
}

/** Input to `classifySelfIntersectionPairs` — plain arrays the kernel half
 * builds from `tessellateByGroup` + `weldTriangleSoup` + `findIntersections`. */
export interface SelfIntersectionInput {
  /** Concatenated per-face positions (the `findIntersections` input mesh). */
  points: Float64Array;
  /** Per-triangle vertex indices into `points`, in `findIntersections` cell order. */
  triVerts: number[][];
  /** Tessellation face index per triangle. */
  faceOfTri: number[];
  /** Solid-group index per tessellation face. */
  solidOfFace: number[];
  /** Stable `face-N` ids per tessellation face. */
  faceIds: string[];
  /** Welded vertex per (triangle, corner) — `weldTriangleSoup` preserves
   * triangle order, so index `t * 3 + k` is triangle `t`'s corner `k`. */
  weldedTris: Uint32Array;
  /** `"lo:hi"` tessellation-face-index pairs sharing a B-rep edge. */
  sharedEdgeKeys: Set<string>;
  /** `findIntersections` global cell ids, two per pair. */
  pairs: ArrayLike<number>;
}

/** `classifySelfIntersectionPairs` output: pair counts plus the capped crossing list. */
export interface ClassifiedSelfPairs {
  rawPairs: number;
  counts: SampledSelfIntersection["counts"];
  facePairs: string[];
  facePairCount: number;
}

function selfTriNormal(pts: Float64Array, v: readonly number[]): [number, number, number] {
  const ux = pts[v[1] * 3] - pts[v[0] * 3];
  const uy = pts[v[1] * 3 + 1] - pts[v[0] * 3 + 1];
  const uz = pts[v[1] * 3 + 2] - pts[v[0] * 3 + 2];
  const wx = pts[v[2] * 3] - pts[v[0] * 3];
  const wy = pts[v[2] * 3 + 1] - pts[v[0] * 3 + 1];
  const wz = pts[v[2] * 3 + 2] - pts[v[0] * 3 + 2];
  const nx = uy * wz - uz * wy;
  const ny = uz * wx - ux * wz;
  const nz = ux * wy - uy * wx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/**
 * Classifies `findIntersections` pairs into the `SampledSelfIntersection`
 * taxonomy (roadmap "Sampled B-rep self-intersection", probe-verified): mesh neighbours first (a shared
 * welded vertex is an adjacent triangle or a dirty-tessellation duplicate,
 * never a crossing), then B-rep-shared edges, then cross-solid assembly
 * interference, then coplanar contacts — what remains, same-solid and
 * transverse (plus same-face transverse, a face crossing itself), is the
 * crossing set. Pure so it unit-tests headless with synthetic meshes.
 */
export function classifySelfIntersectionPairs(input: SelfIntersectionInput): ClassifiedSelfPairs {
  const { points, triVerts, faceOfTri, solidOfFace, faceIds, weldedTris, sharedEdgeKeys, pairs } = input;
  const counts = { meshNeighbours: 0, sameFace: 0, sharedEdge: 0, crossSolid: 0, coplanarIntra: 0, transverseIntra: 0 };
  const seen = new Set<string>();
  const sharesVertex = (a: number, b: number): boolean => {
    const aa = [weldedTris[a * 3], weldedTris[a * 3 + 1], weldedTris[a * 3 + 2]];
    const bb = [weldedTris[b * 3], weldedTris[b * 3 + 1], weldedTris[b * 3 + 2]];
    return aa.some((v) => bb.includes(v));
  };
  const transverse = (a: number, b: number): boolean => {
    const n1 = selfTriNormal(points, triVerts[a]);
    const n2 = selfTriNormal(points, triVerts[b]);
    return Math.abs(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]) <= SELF_INTERSECTION_COPLANAR_DOT;
  };
  let rawPairs = 0;
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const ca = Number(pairs[i]);
    const cb = Number(pairs[i + 1]);
    const fa = faceOfTri[ca];
    const fb = faceOfTri[cb];
    if (fa === undefined || fb === undefined) continue;
    rawPairs++;
    if (sharesVertex(ca, cb)) { counts.meshNeighbours++; continue; }
    const sameFace = fa === fb;
    if (sameFace) counts.sameFace++;
    else if (sharedEdgeKeys.has(`${Math.min(fa, fb)}:${Math.max(fa, fb)}`)) { counts.sharedEdge++; continue; }
    else if (solidOfFace[fa] !== solidOfFace[fb]) { counts.crossSolid++; continue; }
    else if (!transverse(ca, cb)) { counts.coplanarIntra++; continue; }
    else counts.transverseIntra++;
    // Same-face pairs reach here only when transverse (the gate above drops
    // coplanar same-face duplicates); the label records the self-crossing.
    if (sameFace) {
      if (transverse(ca, cb)) seen.add(`${faceIds[fa]}<->${faceIds[fb]}(same-face)`);
    } else {
      seen.add(`${faceIds[fa]}<->${faceIds[fb]}`);
    }
  }
  const ordered = [...seen].sort();
  return {
    rawPairs,
    counts,
    facePairs: ordered.slice(0, MAX_REPORTED_SELF_PAIRS),
    facePairCount: ordered.length,
  };
}

/** Cap on `issues` — a badly broken import can flag thousands of edges, and a
 * report is for reading. `issueCount` still carries the true total. */
export const MAX_REPORTED_ISSUES = 200;

/** Cap on `freeBoundaries`; `freeBoundaryCount` carries the true total. */
export const MAX_REPORTED_FREE_BOUNDARIES = 100;

/** Keeps the first `MAX_REPORTED_FREE_BOUNDARIES`, closed wires ahead of open ones. */
export function capFreeBoundaries(wires: BrepFreeBoundary[]): BrepFreeBoundary[] {
  const ordered = [...wires.filter((w) => w.closed), ...wires.filter((w) => !w.closed)];
  return ordered.length > MAX_REPORTED_FREE_BOUNDARIES ? ordered.slice(0, MAX_REPORTED_FREE_BOUNDARIES) : ordered;
}

/** Builds the `value → name` table from the bound `BRepCheck_Status` enum
 * object (its members are `{value}` objects keyed `BRepCheck_<Name>`). */
export function statusNameTable(enumObj: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const [key, member] of Object.entries(enumObj)) {
    if (!key.startsWith("BRepCheck_")) continue;
    const v = (member as { value?: unknown })?.value;
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) names[v] = key.slice("BRepCheck_".length);
  }
  return names;
}

/** Maps raw status values to names, dropping `NoError`, de-duplicating, and
 * keeping first-seen order. An unknown value surfaces as `#<n>`, never dropped. */
export function statusNames(values: number[], table: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const name = table[v] ?? `#${v}`;
    if (name === "NoError" || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

/** Keeps the first `MAX_REPORTED_ISSUES`. */
export function capIssues(issues: BrepSubshapeIssue[]): BrepSubshapeIssue[] {
  return issues.length > MAX_REPORTED_ISSUES ? issues.slice(0, MAX_REPORTED_ISSUES) : issues;
}

/** One-line fact summary for status lines and MCP warnings. */
export function summarizeBrepHealth(r: BrepHealthReport): string {
  const parts = [r.valid ? "valid per BRepCheck" : "INVALID per BRepCheck"];
  if (r.issueCount > 0) parts.push(`${r.issueCount} subshape issue(s)`);
  if (r.openBoundaryEdgeCount != null && r.openBoundaryEdgeCount > 0) parts.push(`${r.openBoundaryEdgeCount} open-boundary edge(s)`);
  if (r.selfIntersection && r.selfIntersection.facePairCount > 0) {
    parts.push(`${r.selfIntersection.facePairCount} self-intersecting face pair(s) (sampled)`);
  }
  if (r.freeBoundaryCount != null && r.freeBoundaryCount > 0) {
    const closed = (r.freeBoundaries ?? []).filter((w) => w.closed).length;
    parts.push(`${r.freeBoundaryCount} free boundar${r.freeBoundaryCount === 1 ? "y" : "ies"}${r.freeBoundaryCount <= (r.freeBoundaries?.length ?? 0) ? ` (${closed} closed)` : ""}`);
  }
  const reversed = r.solids.filter((s) => s.signedVolume != null && s.signedVolume < 0).length;
  if (reversed > 0) parts.push(`${reversed} reversed solid(s)`);
  return parts.join(" · ");
}
