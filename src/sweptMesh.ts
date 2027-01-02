import type { Vec3 } from "./editOps";
import type { Part } from "./protocol";
import type { MeshOptions } from "./meshOptions";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { bboxCenter, bboxDiagonal, collectFaces, collectSolids, faceSurfaceInfo } from "./occtOperations";
import { matchVolumes } from "./gmshPartsMap";
import { surfacePropertiesAdaptive } from "./brepGProp";
import { planSweeps, type SweepFaceFact } from "./sweptPlan";
import { layoutSweeps, type LayoutProblem, type ModelTopology, type SolidTopology, type SweptSolid } from "./sweepLayout";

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

/** Points, edges and faces around each volume, as Gmsh holds them after the conformal fragment. */
function readTopology(gmsh: GmshApi, volumes: number[]): { faces: Map<number, Array<{ tag: number; curves: number[] }>>; model: ModelTopology } {
  const tagsBelow = (dim: number, tag: number): number[] => {
    const { outDimTags } = gmsh.model.getBoundary([dim, tag], false, false, false) as { outDimTags: number[] };
    return [...new Set(outDimTags.filter((_, i) => i % 2 === 1))];
  };
  const curves = new Map<number, number[]>();
  const points = new Map<number, Vec3>();
  const faces = new Map(volumes.map((v) => [v, tagsBelow(3, v).map((tag) => ({ tag, curves: tagsBelow(2, tag) }))]));
  for (const c of new Set([...faces.values()].flatMap((fs) => fs.flatMap((f) => f.curves)))) {
    curves.set(c, tagsBelow(1, c));
    for (const p of curves.get(c)!) {
      if (!points.has(p)) points.set(p, (gmsh.model.getValue(0, p, []) as { coord: Vec3 }).coord);
    }
  }
  return { faces, model: { curves, points } };
}

/**
 * Lays out the solids of every `meshSwept` Part for `buildSweptLayers`, which
 * fills them with hexahedral layers just before the last generate.
 *
 * It runs after the conformal fragment, so solids that touch share faces.
 * Refusals throw by name, because the user explicitly asked for a sweep of
 * this Part.
 */
export async function planSweptParts(
  extensionPath: string,
  gmsh: GmshApi,
  stepBytes: Uint8Array,
  parts: readonly Part[],
  options: MeshOptions,
  warnings: string[]
): Promise<SweptSolid[]> {
  const swept = parts.filter((p) => p.meshSwept != null);
  if (swept.length === 0) return [];
  if (options.dimension !== 3) {
    for (const p of swept) warnings.push(`Part "${p.name}": meshSwept ignored — swept hexahedral layers need a 3-D generate (dimension is ${options.dimension}).`);
    return [];
  }
  if (options.elementOrder === 2) {
    throw new Error(`Part "${swept[0].name}": meshSwept needs elementOrder 1 — quadratic swept meshes are not supported.`);
  }
  if (options.elementShape === "hexDominant") {
    throw new Error(`Part "${swept[0].name}": meshSwept cannot combine with elementShape "hexDominant"; use "simplex" or "subdivided".`);
  }

  const oc = await getOcct(extensionPath);
  oc.FS.writeFile(SWEEP_TMP_PATH, stepBytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const shape = readShape(oc, SWEEP_TMP_PATH, "step", cleanup);
    const solids = collectSolids(oc, shape, cleanup);
    const faceId = idOf(collectFaces(oc, shape, cleanup), "face");
    const tol = Math.max(bboxDiagonal(oc, shape, cleanup) * 1e-3, 1e-6);
    const volumes = matchVolumes(oc, gmsh, solids.map((s) => s.solid), tol, cleanup);

    const facts = new Map<string, SweepFaceFact[]>();
    const claimed = new Map<string, string>();
    const wanted: Array<Omit<SolidTopology, "faces">> = [];
    for (const part of swept) {
      if (part.volumes.length === 0) throw new Error(`Part "${part.name}": meshSwept needs at least one solid-N volume.`);
      for (const id of part.volumes) {
        const index = solids.findIndex((s) => s.id === id);
        if (index < 0) throw new Error(`Part "${part.name}": volume ${id} did not resolve to a solid.`);
        const other = claimed.get(id);
        if (other !== undefined) throw new Error(`${id} is in two swept Parts, "${other}" and "${part.name}"; keep it in one.`);
        claimed.set(id, part.name);
        const solidFacts = sweepFactsForSolid(oc, solids[index].solid, cleanup, faceId);
        facts.set(id, solidFacts);
        const { sweeps, refusal } = planSweeps(solidFacts);
        if (sweeps.length === 0) throw new Error(`Part "${part.name}" cannot be swept: ${refusal}.`);
        const volume = volumes[index];
        if (volume === null) throw new Error(`Part "${part.name}": could not correlate ${id} in the Gmsh model — meshSwept skipped.`);
        wanted.push({ solid: id, part: part.name, layers: part.meshSwept!.layers, volume, directions: sweeps.map((s) => s.dir) });
      }
    }

    const { faces, model } = readTopology(gmsh, wanted.map((s) => s.volume));
    const layout = layoutSweeps(wanted.map((s) => ({ ...s, faces: faces.get(s.volume)! })), model);
    if (!Array.isArray(layout)) {
      const ownersOf = (face: number): string[] => {
        const upward = (gmsh.model.getAdjacencies(2, face) as { upward: number[] }).upward;
        return solids.filter((_, i) => upward.includes(volumes[i] ?? -1)).map((s) => s.id);
      };
      const centreOf = (face: number): Vec3 => {
        const c = gmsh.model.occ.getCenterOfMass(2, face) as { x: number; y: number; z: number };
        return [c.x, c.y, c.z];
      };
      const nameOf = (id: string, face: number): string | null => {
        const own = facts.get(id) ?? sweepFactsForSolid(oc, solids.find((s) => s.id === id)!.solid, cleanup, faceId);
        return planarFaceAt(own, centreOf(face), tol);
      };
      throw new Error(describeProblem(layout, ownersOf, nameOf));
    }

    for (const part of swept) {
      const layers = part.meshSwept!.layers;
      if (part.meshStructured != null) {
        warnings.push(`Part "${part.name}": meshSwept ignores meshStructured — the layers divide its edges.`);
      }
      const ends = part.volumes.map((id) => {
        const { dir } = layout.find((s) => s.solid === id)!;
        const along = planSweeps(facts.get(id)!).sweeps.find((s) => Math.abs(Math.abs(dot(s.dir, dir)) - 1) < 1e-6)!;
        const names = [along.endFaceIndex, along.farFaceIndex].map((f) => facts.get(id)![f].id);
        return (dot(along.dir, dir) > 0 ? names : names.reverse()).join(" to ");
      });
      warnings.push(
        ends.length === 1
          ? `Part "${part.name}": swept ${layers} hexahedral layer(s) from ${ends[0]}.`
          : `Part "${part.name}": swept ${layers} hexahedral layer(s) through each of ${ends.length} solids (${part.volumes.map((id, i) => `${id}: ${ends[i]}`).join("; ")}).`
      );
    }
    return layout;
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
    try { oc.FS.unlink(SWEEP_TMP_PATH); } catch { /* ignore */ }
  }
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The flat face of a solid that a point lies on, nearest centre first. */
function planarFaceAt(faces: readonly SweepFaceFact[], p: Vec3, tol: number): string | null {
  const off = (a: Vec3): Vec3 => [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const on = faces.filter((f) => f.plane && Math.abs(dot(off(f.plane.origin), f.plane.normal)) <= tol);
  const distance = (f: SweepFaceFact): number => Math.hypot(...off(f.centre));
  return on.sort((a, b) => distance(a) - distance(b))[0]?.id ?? null;
}

/** `ownersOf` names the solids on both sides of a Gmsh face, `nameOf` the face as the editor shows it. */
function describeProblem(p: LayoutProblem, ownersOf: (face: number) => string[], nameOf: (solid: string, face: number) => string | null): string {
  if (p.kind === "divided") {
    for (const face of p.faces) {
      const other = ownersOf(face).find((id) => id !== p.solid);
      if (!other) continue;
      const mine = nameOf(p.solid, face);
      const theirs = nameOf(other, face);
      return mine && theirs
        ? `${p.solid} cannot be swept: ${theirs} of ${other} covers only part of ${mine}, so their nodes cannot match. Split ${mine} along ${theirs}, or turn Conformal off.`
        : `${p.solid} cannot be swept: ${other} touches only part of one of its faces, so their nodes cannot match. Split that face along ${other}, or turn Conformal off.`;
    }
    return `${p.solid} cannot be swept: an edge of one of its faces is divided, so its two ends do not match.`;
  }
  if (p.kind === "layers") {
    return `Parts "${p.a.part}" and "${p.b.part}" share a side wall, so they need the same number of swept layers (got ${p.a.layers} and ${p.b.layers}).`;
  }
  return `${p.solids.join(", ")} touch but cannot be swept along one common direction. Sweep only the solids that line up, and mesh the rest with tetrahedra.`;
}
