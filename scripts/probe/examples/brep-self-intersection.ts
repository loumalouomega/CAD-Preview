/**
 * Roadmap 3.14 probe — sampled B-rep self-intersection without `BRepExtrema_SelfIntersection`.
 *
 * Hypothesis: a self-intersecting B-rep is detectable, and locatable to its
 * faces, from a fine tessellation, without the dead exact API. Route:
 * `tessellateByGroup` (per-face `face-N` provenance) -> one meshio++ triangle
 * mesh -> `findIntersections` (exact triangle-triangle tests, returns global
 * cell-id pairs) -> map pairs back to face/solid ids -> drop mesh neighbours
 * (triangles sharing a welded vertex), cross-solid pairs (assembly
 * interference, the clash domain) and coplanar pairs (contacts). The fact
 * keeps transverse, non-neighbour, same-solid pairs, including same-face
 * transverse (a face crossing itself). `checkConformity` on the welded skin
 * rides alongside as the cheap first gate.
 *
 * Run: npm run probe -- scripts/probe/examples/brep-self-intersection.ts --run
 * Facts are JSON on stderr. Exit 0 means the probe completed, not that it passed.
 */
import * as fs from "fs";
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { tessellateByGroup } from "../../../src/meshExtract";
import { buildEdgeFaceAdjacency } from "../../../src/edgeEnumeration";
import { weldTriangleSoup } from "../../../src/meshComponents";
import { getMeshio } from "../../../src/meshioService";
import { kernelVersions } from "../../../src/kernelVersions";

console.log = console.error.bind(console);
const out = (o: unknown): void => {
  console.error(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
};
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 300);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;

const LINEAR_FULL = 0.1;
const LINEAR_QUARTER = 0.025;
const ANGULAR = 0.5;

interface Tessellated {
  points: Float64Array;
  data: Int32Array;
  faceOfTri: number[];
  solidOfFace: number[];
  triVerts: number[][];
  faceIds: string[];
  triCount: number;
  faceCount: number;
  solidCount: number;
  ms: number;
}

function tessellateShape(oc: Oc, shape: Oc, linear: number): Tessellated {
  const t0 = Date.now();
  const groups = tessellateByGroup(oc, shape, {
    linearDeflection: linear,
    angularDeflectionRad: ANGULAR,
  });
  const faceIds: string[] = [];
  const solidOfFace: number[] = [];
  const positions: number[] = [];
  const data: number[] = [];
  const faceOfTri: number[] = [];
  const triVerts: number[][] = [];
  let triCount = 0;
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
        triCount++;
      }
    }
  });
  return {
    points: new Float64Array(positions),
    data: new Int32Array(data),
    faceOfTri,
    solidOfFace,
    triVerts,
    faceIds,
    triCount,
    faceCount: faceIds.length,
    solidCount: groups.length,
    ms: Date.now() - t0,
  };
}

/** Angle-based coplanarity: two triangles count as coplanar when their unit
 *  normals are parallel within ~2.5 degrees (|dot| > 0.999). */
function triNormal(pts: Float64Array, v: number[]): [number, number, number] {
  const ux = pts[v[1] * 3] - pts[v[0] * 3];
  const uy = pts[v[1] * 3 + 1] - pts[v[0] * 3 + 1];
  const uz = pts[v[1] * 3 + 2] - pts[v[0] * 3 + 2];
  const wx = pts[v[2] * 3] - pts[v[0] * 3];
  const wy = pts[v[2] * 3 + 1] - pts[v[0] * 3 + 1];
  const wz = pts[v[2] * 3 + 2] - pts[v[0] * 3 + 2];
  const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Pairs of tessellation face indexes sharing at least one B-rep edge. */
function sharedEdgePairs(oc: Oc, shape: Oc, cleanup: Array<{ delete(): void }>): { set: Set<string>; faces: number } {
  const { faces, edgeFaces } = buildEdgeFaceAdjacency(oc, shape, cleanup);
  const set = new Set<string>();
  for (const bucket of edgeFaces.values()) {
    for (const entry of bucket) {
      const idx = entry.faceIdxs as number[];
      for (let a = 0; a < idx.length; a++) {
        for (let b = a + 1; b < idx.length; b++) {
          const lo = Math.min(idx[a], idx[b]);
          const hi = Math.max(idx[a], idx[b]);
          set.add(`${lo}:${hi}`);
        }
      }
    }
  }
  return { set, faces: faces.length };
}

interface FixtureResult {
  fixture: string;
  linear: number;
  triCount: number;
  faceCount: number;
  solidCount: number;
  tessMs: number;
  adjacencyFaces: number | null;
  countsMatch: boolean | null;
  conformity: Record<string, unknown> | { error: string };
  find: Record<string, unknown> | { error: string };
  rawPairs: number | null;
  breakdown: Record<string, number> | null;
  /** The 3.14 fact: transverse, non-shared-edge, same-solid-or-same-face pairs. */
  selfPairs: number | null;
  selfSample: string[];
  findMs: number | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function runOne(m: any, oc: Oc, shape: Oc, fixture: string, linear: number): Promise<FixtureResult> {
  const t = tessellateShape(oc, shape, linear);
  // Adjacency over the same shape; faces should match the tessellation count
  // for a single-solid shape (both walk TopExp_Explorer face order). A mismatch
  // means the index spaces differ and the sharing filter cannot be trusted.
  const adjCleanup: Array<{ delete(): void }> = [];
  let adjacencyFaces: number | null = null;
  let countsMatch: boolean | null = null;
  let shared = new Set<string>();
  try {
    const r = sharedEdgePairs(oc, shape, adjCleanup);
    adjacencyFaces = r.faces;
    shared = r.set;
    countsMatch = adjacencyFaces === t.faceCount;
  } catch (e) {
    out({ fixture, linear, adjacencyError: trunc(e) });
  } finally {
    for (let i = adjCleanup.length - 1; i >= 0; i--) {
      try { adjCleanup[i].delete(); } catch { /* ignore */ }
    }
  }

  const mesh = { points: t.points, dim: 3, cells: [{ type: "triangle", nodesPerCell: 3, data: t.data }] };
  let conformity: FixtureResult["conformity"];
  // Welded triangle index (triangle order is preserved by weldTriangleSoup),
  // used both for the conformity input and the vertex-sharing filter below.
  let weldedTris: Uint32Array | null = null;
  try {
    // Conformity runs on a WELDED skin: the per-face soup above duplicates
    // every shared vertex, which would read as unwelded facets. Weld at the
    // same 1e-5 the pipeline's STL boundary uses, then re-index per face.
    const soup = new Float32Array(t.triCount * 9);
    for (let i = 0; i < t.triCount; i++) {
      for (let k = 0; k < 3; k++) {
        const vi = t.triVerts[i][k];
        soup[i * 9 + k * 3] = t.points[vi * 3];
        soup[i * 9 + k * 3 + 1] = t.points[vi * 3 + 1];
        soup[i * 9 + k * 3 + 2] = t.points[vi * 3 + 2];
      }
    }
    const welded = weldTriangleSoup(soup);
    weldedTris = welded.indices;
    const wmesh = {
      points: new Float64Array(welded.positions),
      dim: 3,
      cells: [{ type: "triangle", nodesPerCell: 3, data: welded.indices }],
    };
    const c = m.checkConformity(wmesh, { attachFlags: false }) as Record<string, unknown>;
    conformity = {
      dimension: Number(c.dimension ?? 0),
      partialOverlaps: Number(c.numPartialOverlaps ?? 0),
      unweldedFacets: Number(c.numUnweldedFacets ?? 0),
      boundaryFacets: Number(c.numBoundaryFacets ?? 0),
      nonManifoldFacets: Number(c.numNonManifoldFacets ?? 0),
      conforming: c.conforming === true,
    };
  } catch (e) {
    conformity = { error: trunc(e) };
  }

  const t1 = Date.now();
  let find: FixtureResult["find"];
  let rawPairs: number | null = null;
  let breakdown: Record<string, number> | null = null;
  let selfPairs: number | null = null;
  const selfSample: string[] = [];
  try {
    const r = m.findIntersections(mesh, { segments: false }) as {
      numPairs: unknown; numTrianglePairs: unknown; numCoplanar: unknown;
      clean: unknown; truncated: unknown; pairs: ArrayLike<number>; warnings: unknown;
    };
    rawPairs = Number(r.numPairs ?? 0);
    // Pair taxonomy (see the header): mesh neighbours (triangles sharing a
    // welded vertex — the same face's adjacent triangles, or two faces
    // meeting at their shared edge) are dropped; cross-solid pairs are
    // assembly interference (the clash domain), not self-intersection;
    // coplanar pairs are contacts. The 3.14 fact keeps transverse,
    // non-neighbour, same-solid pairs — including same-face transverse
    // (a face crossing itself, e.g. the R3/r5 torus tube).
    const bd = { sameFace: 0, sharedEdge: 0, crossSolid: 0, coplanarIntra: 0, transverseIntra: 0, meshNeighbours: 0 };
    const seen = new Set<string>();
    const sharesVertex = (a: number, b: number): boolean => {
      if (!weldedTris) return false;
      const aa = [weldedTris[a * 3], weldedTris[a * 3 + 1], weldedTris[a * 3 + 2]];
      const bb = [weldedTris[b * 3], weldedTris[b * 3 + 1], weldedTris[b * 3 + 2]];
      return aa.some((v) => bb.includes(v));
    };
    const pairs = r.pairs ?? [];
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const ca = Number(pairs[i]);
      const cb = Number(pairs[i + 1]);
      const fa = t.faceOfTri[ca];
      const fb = t.faceOfTri[cb];
      if (fa === undefined || fb === undefined) continue;
      if (sharesVertex(ca, cb)) { bd.meshNeighbours++; continue; }
      const sameFace = fa === fb;
      const lo = Math.min(fa, fb);
      const hi = Math.max(fa, fb);
      const sharedEdge = !sameFace && shared.has(`${lo}:${hi}`);
      if (sameFace) bd.sameFace++;
      else if (sharedEdge) bd.sharedEdge++;
      else if (t.solidOfFace[fa] !== t.solidOfFace[fb]) bd.crossSolid++;
      else {
        const n1 = triNormal(t.points, t.triVerts[ca]);
        const n2 = triNormal(t.points, t.triVerts[cb]);
        const dot = Math.abs(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]);
        if (dot > 0.999) {
          bd.coplanarIntra++;
          continue;
        }
        bd.transverseIntra++;
        seen.add(`${t.faceIds[fa]}<->${t.faceIds[fb]}`);
      }
      if (sameFace) {
        // Same-face pairs need the same transverse gate: tessellation
        // neighbours are already dropped above; coplanar same-face
        // duplicates (dirty tessellations) must not count either.
        const n1 = triNormal(t.points, t.triVerts[ca]);
        const n2 = triNormal(t.points, t.triVerts[cb]);
        const dot = Math.abs(n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]);
        if (dot <= 0.999) {
          seen.add(`${t.faceIds[fa]}<->${t.faceIds[fb]}(same-face)`);
        }
      }
    }
    // Reconcile: same-face transverse pairs are the single-face signal.
    // Count distinct face pairs that carry at least one transverse meeting.
    breakdown = { ...bd };
    selfPairs = seen.size;
    for (const k of seen) {
      if (selfSample.length >= 10) break;
      selfSample.push(k);
    }
    find = {
      numPairs: Number(r.numPairs ?? 0),
      numTrianglePairs: Number(r.numTrianglePairs ?? 0),
      numCoplanar: Number(r.numCoplanar ?? 0),
      clean: r.clean === true,
      truncated: r.truncated === true,
      warnings: Array.isArray(r.warnings) ? (r.warnings as unknown[]).map(String) : [],
    };
  } catch (e) {
    find = { error: trunc(e) };
  }
  return {
    fixture, linear, triCount: t.triCount, faceCount: t.faceCount, solidCount: t.solidCount, tessMs: t.ms,
    adjacencyFaces, countsMatch, conformity, find, rawPairs, breakdown, selfPairs, selfSample,
    findMs: Date.now() - t1,
  };
}

async function main(): Promise<void> {
  const extensionPath = process.cwd();
  const t0 = Date.now();
  const oc: Oc = await getOcct(extensionPath);
  const ocInitMs = Date.now() - t0;
  const m0 = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m: any = await getMeshio();
  const meshioInitMs = Date.now() - m0;
  out({ versions: kernelVersions(), ocInitMs, meshioInitMs });

  const cleanup: Array<{ delete(): void }> = [];
  try {
    // Positive 1: two overlapping 10 mm boxes in one compound (5 mm overlap).
    const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
    const b1 = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Pnt_3(10, 10, 10)))).Shape());
    const b2 = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(5, 0, 0)), keep(new oc.gp_Pnt_3(15, 10, 10)))).Shape());
    const comp = keep(new oc.TopoDS_Compound());
    keep(new oc.BRep_Builder()).MakeCompound(comp);
    // builder.Add does not transfer ownership; the boxes stay in cleanup.
    const builder = keep(new oc.BRep_Builder());
    builder.Add(comp, b1);
    builder.Add(comp, b2);

    // Positive 2 (attempt): a self-intersecting torus as ONE solid
    // (tube radius > ring radius). If the builder refuses, that is recorded
    // and the compound above remains the positive fixture.
    let torusOk = false;
    let torus: Oc = null;
    try {
      const ax = keep(new oc.gp_Ax2_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Dir_4(0, 0, 1))));
      torus = keep(keep(new oc.BRepPrimAPI_MakeTorus_5(ax, 3, 5)).Shape());
      torusOk = true;
    } catch (e) {
      out({ positiveTorus: "builder refused", error: trunc(e) });
    }

    const files: Array<{ name: string; path: string }> = [
      { name: "compound-2-boxes", path: "" },
      ...(torusOk ? [{ name: "self-torus-R3-r5", path: "" }] : []),
      { name: "block.stp", path: "examples/STP/block.stp" },
      { name: "bull.stp", path: "examples/STP/bull.stp" },
      { name: "daratech.stp", path: "examples/STP/daratech.stp" },
      { name: "as1_pe.stp", path: "examples/STP/as1_pe.stp" },
    ];

    for (const f of files) {
      let shape: Oc;
      if (f.name === "compound-2-boxes") shape = comp;
      else if (f.name === "self-torus-R3-r5") shape = torus;
      else {
        const mem = "/p.step";
        oc.FS.writeFile(mem, fs.readFileSync(f.path));
        try {
          shape = readShape(oc, mem, "step", cleanup);
        } finally {
          try { oc.FS.unlink(mem); } catch { /* ignore */ }
        }
      }
      for (const linear of [LINEAR_FULL, LINEAR_QUARTER]) {
        try {
          out(await runOne(m, oc, shape, f.name, linear));
        } catch (e) {
          out({ fixture: f.name, linear, fatal: trunc(e) });
        }
      }
    }
    out({ done: true });
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* already freed */ }
    }
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
