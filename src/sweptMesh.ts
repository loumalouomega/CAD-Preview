import type { Vec3 } from "./editOps";
import type { Part } from "./protocol";
import { SIZE_MAX_SENTINEL, gmshShapeOptions, type MeshOptions } from "./meshOptions";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { collectFaces, collectSolids, bboxCenter, bboxDiagonal, faceSurfaceInfo } from "./occtOperations";
import { surfacePropertiesAdaptive } from "./brepGProp";
import { planSweep, type SweepFaceFact } from "./sweptPlan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmshApi = any;

/** Fixed short MEMFS path — same ≤10-char rule as every other STEP write here. */
const SWEEP_TMP_PATH = "/sw.step";

const HASH_UPPER = 1_000_000;

/** Id lookup by shape identity, bucketed by hash. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function idOf(shapes: any[], prefix: string): (shape: any) => string {
  const buckets = new Map<number, Array<[unknown, number]>>();
  shapes.forEach((s, i) => {
    const hash = s.HashCode(HASH_UPPER);
    buckets.set(hash, [...(buckets.get(hash) ?? []), [s, i]]);
  });
  return (shape) => {
    const found = buckets.get(shape.HashCode(HASH_UPPER))?.find(([s]) => shape.IsSame(s));
    return found ? `${prefix}-${found[1]}` : `${prefix}-?`;
  };
}

/**
 * Classifies every face of one solid into planner facts (area from the
 * adaptive surface integral). `faceId` names a face in refusal messages.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function sweepFactsForSolid(oc: any, solid: any, cleanup: Array<{ delete(): void }>, faceId: (face: any) => string): SweepFaceFact[] {
  const faces = collectFaces(oc, solid, cleanup);
  return faces.map((face) => {
    const info = faceSurfaceInfo(oc, face, cleanup);
    const props = new oc.GProp_GProps_1();
    cleanup.push(props);
    surfacePropertiesAdaptive(oc, face, props);
    const fact: SweepFaceFact = {
      id: faceId(face),
      type: info.type,
      area: props.Mass(),
      centre: bboxCenter(oc, face, cleanup),
    };
    if (info.params?.kind === "plane") fact.plane = { origin: info.params.origin, normal: info.params.normal };
    if (info.params?.kind === "cylinder") fact.cylinderAxis = info.params.axisDirection;
    return fact;
  });
}

function gmshCandidates(gmsh: GmshApi, dim: number): Array<{ tag: number; centre: Vec3 }> {
  const dt = (gmsh.model.getEntities(dim).dimTags as number[]) ?? [];
  const out: Array<{ tag: number; centre: Vec3 }> = [];
  for (let i = 0; i + 1 < dt.length; i += 2) {
    const bb = gmsh.model.getBoundingBox(dim, dt[i + 1]) as { xmin: number; ymin: number; zmin: number; xmax: number; ymax: number; zmax: number };
    const num = (v: unknown): number => (typeof v === "number" ? v : (v as { value: number }).value);
    out.push({
      tag: dt[i + 1],
      centre: [(num(bb.xmin) + num(bb.xmax)) / 2, (num(bb.ymin) + num(bb.ymax)) / 2, (num(bb.zmin) + num(bb.zmax)) / 2],
    });
  }
  return out;
}

function matchNearest(center: Vec3, candidates: Array<{ tag: number; centre: Vec3 }>, tol: number): number | null {
  let bestTag: number | null = null;
  let bestDist = Infinity;
  let secondDist = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(center[0] - c.centre[0], center[1] - c.centre[1], center[2] - c.centre[2]);
    if (d < bestDist) { secondDist = bestDist; bestDist = d; bestTag = c.tag; }
    else if (d < secondDist) secondDist = d;
  }
  if (bestTag === null || bestDist >= tol) return null;
  if (secondDist < Infinity && bestDist >= 0.5 * secondDist) return null;
  return bestTag;
}

/**
 * Sweeps every `meshSwept` Part's solid into hexahedral layers inside the
 * Gmsh model (probe 4.13, OCC route): mesh the model in 2D with recombination
 * (Frontal-Delaunay for Quads), remove the solid's volume entity, extrude its
 * source face with mesh layers, and leave the normal `generate(3)` to mesh
 * everything else — the extruded volume's hexes survive it (probed).
 *
 * Runs after the conformal fragment and geometrically correlates entities the
 * same way `gmshPartsMap` does, so `applyPartsToGmshModel` afterwards still
 * resolves the swept solid's faces by bounding box (the extruded side faces
 * coincide with the originals). The swept Part's own `meshSize`/
 * `meshGrading`/`meshStructured` are ignored with a warning: its surface is
 * meshed before any sizing field exists. Refusals throw by name — the user
 * explicitly asked for a sweep of this Part.
 */
export async function applySweptParts(
  extensionPath: string,
  gmsh: GmshApi,
  stepBytes: Uint8Array,
  parts: readonly Part[],
  options: MeshOptions,
  warnings: string[]
): Promise<boolean> {
  const swept = parts.filter((p) => p.meshSwept != null);
  if (swept.length === 0) return false;
  if (options.dimension !== 3) {
    for (const p of swept) warnings.push(`Part "${p.name}": meshSwept ignored — swept hexahedral layers need a 3-D generate (dimension is ${options.dimension}).`);
    return false;
  }
  if (options.elementOrder === 2) {
    throw new Error(`Part "${swept[0].name}": meshSwept needs elementOrder 1 — quadratic swept meshes are not supported.`);
  }
  if (options.elementShape === "hexDominant") {
    throw new Error(`Part "${swept[0].name}": meshSwept cannot combine with elementShape "hexDominant" (the RTree state aborts the sweep extrude — probed); use "simplex" or "subdivided".`);
  }

  const oc = await getOcct(extensionPath);
  oc.FS.writeFile(SWEEP_TMP_PATH, stepBytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const shape = readShape(oc, SWEEP_TMP_PATH, "step", cleanup);
    const solids = collectSolids(oc, shape, cleanup);
    const faceId = idOf(collectFaces(oc, shape, cleanup), "face");
    const tol = Math.max(bboxDiagonal(oc, shape, cleanup) * 1e-3, 1e-6);
    const volCandidates = gmshCandidates(gmsh, 3);
    const faceCandidates = gmshCandidates(gmsh, 2);

    for (const part of swept) {
      const layers = part.meshSwept!.layers;
      if (part.volumes.length !== 1) {
        throw new Error(`Part "${part.name}": meshSwept needs exactly one solid-N volume (got ${part.volumes.length}).`);
      }
      const m = /^solid-(\d+)$/.exec(part.volumes[0]);
      const entry = m ? solids[Number(m[1])] : undefined;
      if (!entry) throw new Error(`Part "${part.name}": volume ${part.volumes[0]} did not resolve to a solid.`);
      const facts = sweepFactsForSolid(oc, entry.solid, cleanup, faceId);
      const plan = planSweep(facts);
      if (!plan.ok) throw new Error(`Part "${part.name}" cannot be swept: ${plan.reason}.`);
      const endFace = collectFaces(oc, entry.solid, cleanup)[plan.endFaceIndex];
      const volTag = matchNearest(bboxCenter(oc, entry.solid, cleanup), volCandidates, tol);
      const faceTag = endFace ? matchNearest(bboxCenter(oc, endFace, cleanup), faceCandidates, tol) : null;
      if (volTag === null || faceTag === null) {
        throw new Error(`Part "${part.name}": could not correlate its solid or source face in the Gmsh model — meshSwept skipped.`);
      }
      gmsh.option.setNumber("Mesh.MeshSizeMin", options.sizeMin);
      if (options.sizeMax !== SIZE_MAX_SENTINEL) gmsh.option.setNumber("Mesh.MeshSizeMax", options.sizeMax);
      gmsh.option.setNumber("Mesh.RecombineAll", 1);
      gmsh.option.setNumber("Mesh.Algorithm", 8);
      // The sweep runs before the caller's options application, so the
      // singleton may still carry a previous run's shape options — a
      // hex-dominant run's Algorithm3D=9/Recombine3DAll=1 aborts the extrude
      // (probed 4.13). Restate this run's values for the shape options the
      // sweep itself does not set.
      const shape = gmshShapeOptions(options.elementShape, 3);
      gmsh.option.setNumber("Mesh.Algorithm3D", shape.algorithm3DOverride ?? options.algorithm3D);
      gmsh.option.setNumber("Mesh.ElementOrder", options.elementOrder);
      gmsh.option.setNumber("Mesh.SubdivisionAlgorithm", shape.subdivisionAlgorithm);
      gmsh.option.setNumber("Mesh.Recombine3DAll", shape.recombine3DAll);
      gmsh.model.mesh.generate(2);
      gmsh.model.occ.remove([3, volTag], false);
      gmsh.model.occ.synchronize();
      const d: Vec3 = [plan.dir[0] * plan.length, plan.dir[1] * plan.length, plan.dir[2] * plan.length];
      gmsh.model.occ.extrude([2, faceTag], d[0], d[1], d[2], [layers], [1], true);
      gmsh.model.occ.synchronize();
      const ignored = [
        part.meshSize != null ? "meshSize" : null,
        part.meshGrading != null ? "meshGrading" : null,
        part.meshStructured != null ? "meshStructured" : null,
      ].filter((x): x is string => x !== null);
      if (ignored.length > 0) {
        warnings.push(`Part "${part.name}": meshSwept ignores ${ignored.join(", ")} — the swept surface is meshed at the global size before sizing fields apply.`);
      }
      warnings.push(`Part "${part.name}": swept ${layers} hexahedral layer(s) from its source face.`);
    }
    return true;
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
    try { oc.FS.unlink(SWEEP_TMP_PATH); } catch { /* ignore */ }
  }
}
