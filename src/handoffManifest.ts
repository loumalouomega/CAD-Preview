/**
 * Simulation handoff manifest (roadmap "Simulation handoff manifest and
 * boundary coverage") — a receipt written beside an exported mesh as
 * `<output>.handoff.json`, recording what produced it and how the model's
 * Parts landed in the mesh. Pure: facts in, JSON out. It is NOT a document
 * sidecar (nothing reads it back on open); `check_handoff_manifest` re-derives
 * the source and replay fingerprints to say whether it still describes the
 * current model.
 *
 * Coverage is reported, never judged: an empty Part, a Part whose ids resolved
 * to nothing, a boundary surface in no surface group, or an entity in two
 * groups are all listed as facts — whether they matter is the solver setup's
 * call, not this file's.
 */
import { sha256Hex } from "./hash";
import type { BoundaryLayerAchieved } from "./boundaryLayerMeasurement";
import type { HandoffFacts } from "./gmshService";
import type { KernelVersions } from "./kernelVersions";
import type { MeshOptions, OctreeStats, OctreeMeshStats, MeshCadStats, MeshioppStats } from "./meshOptions";
import type { ConstructionPlane, CoordSystemType, Part, PartMaterial, PartOrigin, PartRole, StatedCondition } from "./protocol";
import { coordSystemAxes } from "./planeFrame";
import { frameSectionTableFromOps, type FrameSectionTableRow } from "./frameMembers";

export const HANDOFF_MANIFEST_VERSION = 1;
export const HANDOFF_MANIFEST_SUFFIX = ".handoff.json";

export interface ManifestPart {
  /** Stable Part id (roadmap 5.4) when the part carries one — successive
   * manifests diff renames by id, not by name. */
  id?: string;
  name: string;
  requested: { volumes: number; surfaces: number; lines: number; points: number };
  /** "empty": no ids at all; "unresolved": ids that landed in no physical group; "resolved": at least one group. */
  status: "resolved" | "unresolved" | "empty";
  groups: Array<{ dim: number; physicalTag: number; entityCount: number; elementCount: number }>;
  subModelPart?: { nodeCount: number; volumeCellCount: number; surfaceCellCount: number };
  /** The Part's stored re-executable selector (a rule such as "planar faces on x = -50"), beside the ids it resolved to —
   * so a downstream reader can say why a SubModelPart changed size. Absent for a plain id bag (additive field, no version bump). */
  rule?: unknown;
  material?: PartMaterial;
  /** Who made it and under what licence, as stated by its sources; absent means unknown. */
  origins?: PartOrigin[];
  role?: PartRole;
  axes?: string;
  /** Shell/surface thickness in model mm (auto-created mid-surface Parts). */
  thicknessMm?: number;
  /** Fraction of the full mirror-symmetric model retained after Cut-to-half. */
  symmetryFraction?: number;
  /** What the source file states about this Part (a FreeCAD load and its values). A fact, never an applied load. */
  stated?: StatedCondition;
}

export interface ManifestCoordinateSystem {
  id: string;
  name: string;
  type: CoordSystemType;
  /** Origin in export units (scaled by `scaleFactor`). */
  origin: [number, number, number];
  xAxis: [number, number, number];
  yAxis: [number, number, number];
  zAxis: [number, number, number];
}

export interface HandoffManifest {
  version: number;
  kind: "cad-preview-handoff";
  /** Absent in a `deterministic` manifest (an export time would make two otherwise identical manifests differ). */
  createdAt?: string;
  /** Present (`true`) when written with the `deterministic` flag: no `createdAt`, and the portable `exportId` is derived from the output hashes. */
  deterministic?: true;
  source: { path: string; format: string; sha256: string };
  replay: { opCount: number; bakedThrough: number; fingerprint: string; editsBaked: boolean };
  /** Stated once: `meshOptions` sizes are native mm; geometry AND sizes were scaled by `scaleFactor` into `unit` at export. */
  unit: { unit: string; scaleFactor: number };
  meshOptions: MeshOptions | { dimension: 1; divisions: number };
  engineUsed: string;
  kernels: KernelVersions;
  outputs: Array<{ path: string; format: string; sha256: string }>;
  mesh: { nodeCount: number; elementCount: number };
  /** Achieved boundary-layer rows per wall Part, for a 2-D generate that
   * requested one. Absent when no layer was measured, so older manifests and
   * non-layer exports keep their shape. */
  boundaryLayers?: BoundaryLayerAchieved[];
  /** Octree facts (level, snap counts, element mix) — present only for an
   * `engineUsed: "octree"` export, which has no Parts or physical groups: the
   * mesh is a single unnamed region. */
  octree?: OctreeStats;
  /** Octree-mesh facts — present only for an `engineUsed: "octreemesh"` export (no Parts or physical groups). */
  octreeMesh?: OctreeMeshStats;
  /** Mesh-CAD surface facts — present only for an `engineUsed: "meshcad"` export (no Parts or physical groups). */
  meshcad?: MeshCadStats;
  /** meshio++ volume-chain facts — present only for an `engineUsed: "meshiopp"` export (no Parts or physical groups). */
  meshiopp?: MeshioppStats;
  /** The sample count + sha256 of the sample list this run steered by (roadmap
   * "Size field from a previous solution") — present only when a sizeField ran. */
  sizeField?: { samples: number; hash: string };
  /** PLC local-refinement retry facts (roadmap 4.21) — present only when a
   * retry happened. */
  retry?: { centres: number };
  parts: ManifestPart[];
  /** Distinct frame-member profiles in the edit history, with exact analytic
   * section properties (area, centroid, principal second moments, angle) for
   * beam-section hand-off. Absent when the model has no `frameMembers` ops. */
  sections?: FrameSectionTableRow[];
  /** Fraction of the full mirror-symmetric model retained after Cut-to-half
   * (0.5 for one cut, 0.25 for two) so integrated results can be scaled back.
   * Derived from symmetry-role Parts' `symmetryFraction`; absent when none exist. */
  symmetryFraction?: number;
  /** Named local coordinate systems (from `<model>.planes.json`), with origins scaled to export units. */
  coordinateSystems?: ManifestCoordinateSystem[];
  coverage: {
    emptyParts: string[];
    unresolvedParts: string[];
    unassignedSurfaceCount: number;
    unassignedSurfaceTags: number[];
    overlaps: Array<{ dim: number; entityTag: number; groups: string[] }>;
  };
  notes: string[];
}

/** Stable fingerprint of the op list a replay would apply (order- and value-sensitive). */
export function replayFingerprint(ops: readonly unknown[], bakedThrough: number): string {
  return sha256Hex(new TextEncoder().encode(JSON.stringify({ ops, bakedThrough })));
}

export interface ManifestInput {
  /** Omit for a `deterministic` manifest. */
  createdAt?: string;
  deterministic?: boolean;
  source: { path: string; format: string; bytes: Uint8Array };
  ops: readonly unknown[];
  bakedThrough: number;
  editsBaked: boolean;
  unit: string;
  scaleFactor: number;
  meshOptions: MeshOptions;
  kernels: KernelVersions;
  outputs: Array<{ path: string; format: string; bytes: Uint8Array }>;
  parts: readonly Part[];
  planes?: readonly ConstructionPlane[];
  facts: HandoffFacts;
  notes?: string[];
}

export function buildHandoffManifest(input: ManifestInput): HandoffManifest {
  const { facts } = input;
  const parts: ManifestPart[] = input.parts.map((p) => {
    const requested = { volumes: p.volumes.length, surfaces: p.surfaces.length, lines: p.lines.length, points: p.points.length };
    const total = requested.volumes + requested.surfaces + requested.lines + requested.points;
    const groups = facts.groups
      .filter((g) => g.name === p.name)
      .map((g) => ({ dim: g.dim, physicalTag: g.physicalTag, entityCount: g.entityTags.length, elementCount: g.elementCount }));
    const smp = facts.subModelParts?.find((s) => s.name === p.name);
    return {
      ...(p.id ? { id: p.id } : {}),
      name: p.name,
      requested,
      status: total === 0 ? "empty" : groups.length === 0 ? "unresolved" : "resolved",
      groups,
      ...(p.selector ? { rule: p.selector } : {}),
      ...(p.material ? { material: p.material } : {}),
      ...(p.origins ? { origins: p.origins } : {}),
      ...(p.role ? { role: p.role } : {}),
      ...(p.axes ? { axes: p.axes } : {}),
      ...(typeof p.thicknessMm === "number" && Number.isFinite(p.thicknessMm) && p.thicknessMm > 0 ? { thicknessMm: p.thicknessMm } : {}),
      ...(typeof p.symmetryFraction === "number" && Number.isFinite(p.symmetryFraction) && p.symmetryFraction > 0 && p.symmetryFraction <= 1 ? { symmetryFraction: p.symmetryFraction } : {}),
      ...(p.stated ? { stated: p.stated } : {}),
      ...(smp ? { subModelPart: { nodeCount: smp.nodeCount, volumeCellCount: smp.volumeCellCount, surfaceCellCount: smp.surfaceCellCount } } : {}),
    };
  });
  const notes = [...(input.notes ?? []), ...facts.warnings];
  if (facts.conformalApplied) {
    notes.push("Conformal fragment applied — touching solids share interface nodes (gmsh.model.occ.fragment over all volumes, Parts resolved after).");
  }
  if (facts.octree) {
    notes.push("Octree mesh — a single unnamed region: Parts, physical groups and SubModelParts are not preserved.");
  }
  if (facts.octree?.constraints) {
    const c = facts.octree.constraints;
    notes.push(
      `Hanging-node octree — ${c.hangingNodes} hanging node(s) tied by ${c.constraints} multi-point constraint(s) on ${c.variables.join(", ")}` +
        `${c.chained > 0 ? ` (${c.chained} resolved through another hanging node)` : ""}; present only in Kratos MDPA, absent from every other format.`
    );
  }
  if (facts.octreeMesh) {
    notes.push("Octree-mesh — a single unnamed region: Parts, physical groups and SubModelParts are not preserved.");
  }
  if (facts.meshcad) {
    notes.push("Mesh-CAD surface — a single unnamed region: Parts, physical groups and SubModelParts are not preserved.");
  }
  if (facts.meshiopp) {
    notes.push(
      `meshio++ volume chain — a single unnamed region: Parts, physical groups and SubModelParts are not preserved. ${facts.meshiopp.numTetrahedraBefore} octree tetrahedra adapted to ${facts.meshiopp.numTetrahedraAfter} (target ${facts.meshiopp.targetSize}, coarse ${facts.meshiopp.coarseSize} mm, boundary moved at most ${facts.meshiopp.maxBoundaryDeviation}).`
    );
  }
  if (input.scaleFactor !== 1) {
    notes.push(`Geometry and mesh sizes were scaled by ${input.scaleFactor} (mm → ${input.unit}) at export; meshOptions are recorded in native mm.`);
  }
  const sections = frameSectionTableFromOps(input.ops);
  const symmetryFractions = input.parts
    .filter((p) => p.role === "symmetry" && typeof p.symmetryFraction === "number" && Number.isFinite(p.symmetryFraction) && p.symmetryFraction > 0 && p.symmetryFraction <= 1)
    .map((p) => p.symmetryFraction as number);
  const symmetryFraction = symmetryFractions.length > 0 ? Math.min(...symmetryFractions) : undefined;
  const coordinateSystems: ManifestCoordinateSystem[] = [];
  for (const pl of input.planes ?? []) {
    const axes = coordSystemAxes(pl);
    if (!axes) continue;
    coordinateSystems.push({
      id: pl.id,
      name: pl.name,
      type: pl.coordType ?? "cartesian",
      origin: [
        axes.origin[0] * input.scaleFactor,
        axes.origin[1] * input.scaleFactor,
        axes.origin[2] * input.scaleFactor,
      ],
      xAxis: axes.xAxis,
      yAxis: axes.yAxis,
      zAxis: axes.zAxis,
    });
  }
  return {
    version: HANDOFF_MANIFEST_VERSION,
    kind: "cad-preview-handoff",
    ...(input.deterministic ? { deterministic: true as const } : { createdAt: input.createdAt }),
    source: { path: input.source.path, format: input.source.format, sha256: sha256Hex(input.source.bytes) },
    replay: {
      opCount: input.ops.length,
      bakedThrough: input.bakedThrough,
      fingerprint: replayFingerprint(input.ops, input.bakedThrough),
      editsBaked: input.editsBaked,
    },
    unit: { unit: input.unit, scaleFactor: input.scaleFactor },
    meshOptions: input.meshOptions,
    engineUsed: facts.engineUsed,
    kernels: input.kernels,
    outputs: input.outputs.map((o) => ({ path: o.path, format: o.format, sha256: sha256Hex(o.bytes) })),
    mesh: { nodeCount: facts.nodeCount, elementCount: facts.elementCount },
    ...(facts.boundaryLayers && facts.boundaryLayers.length > 0 ? { boundaryLayers: facts.boundaryLayers } : {}),
    ...(facts.octree ? { octree: facts.octree } : {}),
    ...(facts.octreeMesh ? { octreeMesh: facts.octreeMesh } : {}),
    ...(facts.meshcad ? { meshcad: facts.meshcad } : {}),
    ...(facts.meshiopp ? { meshiopp: facts.meshiopp } : {}),
    ...(facts.sizeField ? { sizeField: facts.sizeField } : {}),
    ...(facts.retry ? { retry: facts.retry } : {}),
    parts,
    ...(sections.length > 0 ? { sections } : {}),
    ...(symmetryFraction !== undefined ? { symmetryFraction } : {}),
    ...(coordinateSystems.length > 0 ? { coordinateSystems } : {}),
    coverage: {
      emptyParts: parts.filter((p) => p.status === "empty").map((p) => p.name),
      unresolvedParts: parts.filter((p) => p.status === "unresolved").map((p) => p.name),
      unassignedSurfaceCount: facts.unassignedSurfaceTags.length,
      unassignedSurfaceTags: facts.unassignedSurfaceTags,
      overlaps: facts.overlaps,
    },
    notes,
  };
}

/**
 * The portable `exportId` of a `deterministic` manifest: a pure function of what
 * was exported (the output hashes, in order, plus the edit-history fingerprint
 * and format), so re-exporting the same model yields the same id. UUID-shaped so
 * a consumer validating the field's format is unaffected.
 */
export function deterministicExportId(manifest: Pick<HandoffManifest, "outputs" | "replay">, formatId: string): string {
  const h = sha256Hex(
    new TextEncoder().encode(JSON.stringify({ outputs: manifest.outputs.map((o) => o.sha256), replay: manifest.replay.fingerprint, format: formatId }))
  );
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function serializeHandoffManifest(m: HandoffManifest): string {
  return JSON.stringify(m, null, 2) + "\n";
}

/** Tolerant read: returns null for anything that is not a v1 handoff manifest. */
export function parseHandoffManifest(text: string): HandoffManifest | null {
  try {
    const raw = JSON.parse(text) as Partial<HandoffManifest>;
    if (raw?.kind !== "cad-preview-handoff" || typeof raw.version !== "number") return null;
    if (!raw.source || typeof raw.source.sha256 !== "string" || !raw.replay || typeof raw.replay.fingerprint !== "string") return null;
    return raw as HandoffManifest;
  } catch {
    return null;
  }
}

export interface ManifestCheck {
  current: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

/** Compares a manifest against freshly re-derived fingerprints; `null` means "could not be read". */
export function checkHandoffManifest(
  m: HandoffManifest,
  now: { sourceSha256: string | null; replayFingerprint: string | null; outputs: Array<{ path: string; sha256: string | null }> }
): ManifestCheck {
  const checks: ManifestCheck["checks"] = [];
  checks.push(
    now.sourceSha256 === null
      ? { name: "source", ok: false, detail: `source ${m.source.path} could not be read` }
      : now.sourceSha256 === m.source.sha256
        ? { name: "source", ok: true, detail: "source bytes unchanged" }
        : { name: "source", ok: false, detail: "source bytes changed since export" }
  );
  checks.push(
    now.replayFingerprint === null
      ? { name: "edits", ok: false, detail: "edits sidecar could not be read" }
      : now.replayFingerprint === m.replay.fingerprint
        ? { name: "edits", ok: true, detail: "edit history unchanged" }
        : { name: "edits", ok: false, detail: "edit history changed since export (ops added, removed, edited, or baked)" }
  );
  for (const o of m.outputs) {
    const cur = now.outputs.find((x) => x.path === o.path);
    const sha = cur?.sha256 ?? null;
    checks.push(
      sha === null
        ? { name: `output ${o.path}`, ok: false, detail: "output missing or unreadable" }
        : sha === o.sha256
          ? { name: `output ${o.path}`, ok: true, detail: "output unchanged" }
          : { name: `output ${o.path}`, ok: false, detail: "output modified after export" }
    );
  }
  return { current: checks.every((c) => c.ok), checks };
}
