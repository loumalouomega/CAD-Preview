import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { applyEditsBRep, bboxExtent, collectSolids, collectFaces, collectEdges, faceSurfaceInfo } from "./occtOperations";
import { volumePropertiesAdaptive, surfacePropertiesAdaptive } from "./brepGProp";
import { sectionPropertiesFromInertia } from "./sectionProperties";
import { symmetryPlaneCandidates, symmetryPlaneName, type SymmetryPlaneCandidate } from "./symmetry";
import type { CadFormat } from "./fileRouter";
import type { EditOp, OpOutcome } from "./editOps";
import type { Part } from "./protocol";
import type { BomRow } from "./bomExport";
import { massGrams } from "./materialDensity";
import { groupCylindricalFaces, type CylindricalFaceFacts, type HoleTableRow } from "./holeTable";
import type { FramePlanRecord } from "./frameMembers";

export type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;

export interface MomentsOfInertia {
  ixx: number;
  iyy: number;
  izz: number;
  ixy: number;
  ixz: number;
  iyz: number;
}

export interface MassProperties {
  /** Only set for the whole model or a `solid-N` (guaranteed closed by
   * `collectSolids`'s `TopAbs_SOLID` explorer) — `BRepGProp.VolumeProperties`
   * returns a plausible-looking but WRONG number for an open shell/face, so
   * volume is never attempted for `face-N`/`edge-N` (see `occtOperations.ts`'s
   * sewing-verification comment for the same trap). */
  volume: number | null;
  /** Set for the whole model, a `solid-N` (boundary area), or a `face-N`. */
  area: number | null;
  /** Set only for a single `edge-N`. */
  length: number | null;
  centerOfMass: [number, number, number] | null;
  /** About the center of mass (verified against the live WASM on a known box —
   * NOT about the origin, despite `GProp_GProps` taking no explicit reference
   * point). */
  momentsOfInertia: MomentsOfInertia | null;
  /** Whole-model call only: the axis-aligned bounding box (mm). Absent for an
   * entity call or an empty shape. Used by the mesh-budget estimate. */
  bbox?: { min: [number, number, number]; max: [number, number, number] };
  /** Single planar face only (roadmap "Section properties"): principal
   * second moments + axis angle from the same centroidal tensor. Absent
   * otherwise (non-planar faces have no section). */
  section?: import("./sectionProperties").SectionProperties | null;
}

/**
 * Volume/area/length + center-of-mass + moments-of-inertia for the whole
 * model or one entity (`solid-N` / `face-N` / `edge-N`), via OCCT `BRepGProp`.
 * Re-parses `bytes` and replays `ops` fresh on every call, exactly like every
 * other B-rep read path in this codebase (`loadBRep`, `exportBRep`) — there is
 * no shape/session cache anywhere in this extension.
 *
 * **OCCT `BRepGProp` API, verified against the live WASM** (brute-force
 * overload/arg-count probing, same convention as every other OCCT call in
 * this codebase — see AGENTS.md): `new oc.GProp_GProps_1()` (the *only*
 * accessible constructor — the unsuffixed `GProp_GProps` has none) →
 * volume/surface integration goes through `src/brepGProp.ts`'s ADAPTIVE
 * (`eps`-driven) wrappers — `VolumeProperties2(shape, props, eps,
 * onlyClosed, skipShared)` / `SurfaceProperties2(shape, props, eps,
 * skipShared)`, the embind-renamed variants stock opencascade.js exposes
 * because the plain-overload names collide on `Standard_Real Eps` — NOT the
 * fixed-order `_1` forms, which under-integrate B-spline-trimmed faces (see
 * `brepGProp.ts`'s doc comment for the measured numbers). The 2×3×4 box
 * still integrates to exactly 24 either way. →
 * `oc.BRepGProp.LinearProperties(shape, props, skipShared, ?)`
 * (**unsuffixed**, but still needs exactly 4 args in this binding; verified
 * against a single edge, NOT the whole shape — `LinearProperties` over an
 * entire B-rep shape double-counts every edge shared by two faces, so it must
 * only ever be called on a single already-resolved `TopoDS_Edge`, matching
 * how `collectEdges` is used here). `props.Mass()` is volume/area/length
 * depending which `*Properties` call populated it; `props.CentreOfMass()`
 * returns a `gp_Pnt`-like handle (`.X()/.Y()/.Z()`, needs `.delete()`);
 * `props.MatrixOfInertia()` returns a `gp_Mat`-like handle (`.Value(r, c)`,
 * 1-based, needs `.delete()`) — verified numerically equal to the standard
 * box inertia formula computed about the CENTROID (e.g. `Ixx = 50` for the
 * same 2×3×4 box, matching `(1/12)·24·(3²+4²)`), not about the origin.
 */
export async function computeMassProperties(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  entityId: string | null
): Promise<MassProperties> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/mp.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);

    if (entityId === null) {
      const whole: MassProperties = solidProperties(oc, shape, cleanup);
      try {
        const ext = bboxExtent(oc, shape, cleanup);
        if ([...ext.min, ...ext.max].every(Number.isFinite)) whole.bbox = { min: ext.min, max: ext.max };
      } catch {
        /* an empty shape has no box — the field stays absent */
      }
      return whole;
    }

    const solidMatch = /^solid-(\d+)$/.exec(entityId);
    if (solidMatch) {
      const solids = collectSolids(oc, shape, cleanup);
      const s = solids[Number(solidMatch[1])];
      if (!s) throw new Error(`Unknown entity id: ${entityId}`);
      return solidProperties(oc, s.solid, cleanup);
    }

    const faceMatch = /^face-(\d+)$/.exec(entityId);
    if (faceMatch) {
      const faces = collectFaces(oc, shape, cleanup);
      const f = faces[Number(faceMatch[1])];
      if (!f) throw new Error(`Unknown entity id: ${entityId}`);
      return surfaceProperties(oc, f, cleanup);
    }

    const edgeMatch = /^edge-(\d+)$/.exec(entityId);
    if (edgeMatch) {
      const edges = collectEdges(oc, shape, cleanup);
      const e = edges[Number(edgeMatch[1])];
      if (!e) throw new Error(`Unknown entity id: ${entityId}`);
      return linearPropertiesOf(oc, e, cleanup);
    }

    if (/^point-\d+$/.test(entityId)) {
      throw new Error("Points have no mass properties.");
    }
    throw new Error(`Unsupported entity id for mass properties: ${entityId}`);
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* ignore */
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }
}

/** Reads `CentreOfMass()`/`MatrixOfInertia()` off an already-computed `GProp_GProps`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readCenterAndInertia(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  props: any,
  cleanup: Array<{ delete(): void }>
): { centerOfMass: [number, number, number]; momentsOfInertia: MomentsOfInertia } {
  const com = props.CentreOfMass();
  cleanup.push(com);
  const centerOfMass: [number, number, number] = [com.X(), com.Y(), com.Z()];

  const mat = props.MatrixOfInertia();
  cleanup.push(mat);
  const momentsOfInertia: MomentsOfInertia = {
    ixx: mat.Value(1, 1),
    iyy: mat.Value(2, 2),
    izz: mat.Value(3, 3),
    ixy: mat.Value(1, 2),
    ixz: mat.Value(1, 3),
    iyz: mat.Value(2, 3),
  };
  return { centerOfMass, momentsOfInertia };
}

/** Volume + boundary area (a solid always has both) + mass-based CoG/inertia. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function solidProperties(oc: any, shape: any, cleanup: Array<{ delete(): void }>): MassProperties {
  const vprops = new oc.GProp_GProps_1();
  cleanup.push(vprops);
  volumePropertiesAdaptive(oc, shape, vprops);
  const volume = vprops.Mass();
  const { centerOfMass, momentsOfInertia } = readCenterAndInertia(vprops, cleanup);

  const sprops = new oc.GProp_GProps_1();
  cleanup.push(sprops);
  surfacePropertiesAdaptive(oc, shape, sprops);
  const area = sprops.Mass();

  return { volume, area, length: null, centerOfMass, momentsOfInertia };
}

export interface SymmetryPlaneFact {
  /** Deterministic plane name (`Symmetry X/Y/Z` for axis-aligned normals, else `Symmetry plane N`) — also the cut Part's name. */
  name: string;
  normal: [number, number, number];
  point: [number, number, number];
  eigenvalueMm5: number;
  /** |volume(common(shape, mirrored))| / volume(shape) ∈ [0, 1]; 1 = exact symmetry about this plane. */
  commonRatio: number;
}

export type SymmetryResult =
  | {
      supported: true;
      volumeMm3: number;
      centreOfMass: [number, number, number];
      planes: SymmetryPlaneFact[];
      warnings: string[];
    }
  | { supported: false; reason: string; warnings: string[] };

/**
 * Symmetry detection (roadmap "Symmetry detection and cut", probe 3.26):
 * candidate planes are the principal planes through the centre of mass;
 * each is tested by reflecting the whole shape and measuring the common
 * volume ratio. Facts only — whether a ratio counts as "symmetric" is
 * the caller's call. B-rep sources only (the mesh sibling is
 * `find_symmetry_plane`).
 */
export async function computeSymmetry(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[]
): Promise<SymmetryResult> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/sy.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const outcomes: OpOutcome[] = [];
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup, outcomes);
    const warnings: string[] = [];
    for (const o of outcomes) {
      if (!o.applied && !o.suppressed) warnings.push(`op ${o.index} (${(ops[o.index] as { op?: string })?.op}) did not apply: ${o.diagnostic ?? "no reason"}`);
    }
    const solids = collectSolids(oc, shape, cleanup);
    if (solids.length === 0) {
      return { supported: false, reason: "the model has no solids — symmetry detection needs a volumetric body (wireframe/surface-only shapes have no volume to compare).", warnings };
    }
    const props = keep(new oc.GProp_GProps_1());
    volumePropertiesAdaptive(oc, shape, props);
    const volume = props.Mass() as number;
    if (!(volume > 0)) {
      return { supported: false, reason: "the model has no volume to test for symmetry.", warnings };
    }
    const { centerOfMass, momentsOfInertia } = readCenterAndInertia(props, cleanup);
    if (!centerOfMass || !momentsOfInertia) {
      return { supported: false, reason: "could not read centre of mass / inertia for the symmetry test.", warnings };
    }
    const tensor: [[number, number, number], [number, number, number], [number, number, number]] = [
      [momentsOfInertia.ixx, momentsOfInertia.ixy, momentsOfInertia.ixz],
      [momentsOfInertia.ixy, momentsOfInertia.iyy, momentsOfInertia.iyz],
      [momentsOfInertia.ixz, momentsOfInertia.iyz, momentsOfInertia.izz],
    ];
    const candidates: SymmetryPlaneCandidate[] = symmetryPlaneCandidates(centerOfMass, tensor);
    const planes: SymmetryPlaneFact[] = [];
    const usedNames = new Set<string>();
    for (const cand of candidates) {
      const ax2 = keep(new oc.gp_Ax2_3(
        keep(new oc.gp_Pnt_3(cand.point[0], cand.point[1], cand.point[2])),
        keep(new oc.gp_Dir_4(cand.normal[0], cand.normal[1], cand.normal[2]))
      ));
      const t = keep(new oc.gp_Trsf_1());
      t.SetMirror_3(ax2);
      const mirrored = keep(keep(new oc.BRepBuilderAPI_Transform_2(shape, t, true)).Shape());
      const common = keep(new oc.BRepAlgoAPI_Common_3(shape, mirrored));
      let ratio = 0;
      if (common.IsDone()) {
        const cprops = keep(new oc.GProp_GProps_1());
        volumePropertiesAdaptive(oc, keep(common.Shape()), cprops);
        ratio = Math.min(1, Math.abs(cprops.Mass() as number) / volume);
      }
      planes.push({ name: symmetryPlaneName(cand.normal, planes.length + 1, usedNames), normal: cand.normal, point: cand.point, eigenvalueMm5: cand.eigenvalue, commonRatio: ratio });
    }
    return { supported: true, volumeMm3: volume, centreOfMass: centerOfMass, planes, warnings };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* ignore */ }
    }
    try { oc.FS.unlink(tmpName); } catch { /* not written */ }
  }
}

/** Area + area-based CoG/inertia for a single face. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function surfaceProperties(oc: any, face: any, cleanup: Array<{ delete(): void }>): MassProperties {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  surfacePropertiesAdaptive(oc, face, props);
  const area = props.Mass();
  const { centerOfMass, momentsOfInertia } = readCenterAndInertia(props, cleanup);
  // Section properties (roadmap "Section properties", probe 3.25): planar
  // faces only, decomposed from the same centroidal tensor (no shift —
  // MatrixOfInertia is centroidal in this build).
  let section: MassProperties["section"] = null;
  if (momentsOfInertia && centerOfMass) {
    const info = faceSurfaceInfo(oc, face, cleanup);
    if (info.type === "plane" && info.params?.kind === "plane") {
      section = sectionPropertiesFromInertia(area, centerOfMass, momentsOfInertia, info.params.normal);
    }
  }
  return { volume: null, area, length: null, centerOfMass, momentsOfInertia, section };
}

/** Length + line-based CoG/inertia for a single edge. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function linearPropertiesOf(oc: any, edge: any, cleanup: Array<{ delete(): void }>): MassProperties {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  oc.BRepGProp.LinearProperties(edge, props, false, false);
  const length = props.Mass();
  const { centerOfMass, momentsOfInertia } = readCenterAndInertia(props, cleanup);
  return { volume: null, area: null, length, centerOfMass, momentsOfInertia };
}

// ---------------------------------------------------------------------------
// BOM export (roadmap item, closed) — the OCCT-touching half; the pure
// `BomRow` shape + `bomTsv` serializer live in `bomExport.ts` so mcpTools.ts
// can import them without dragging this file's WASM graph into vitest.

/**
 * One row per Part over a single parse/replay (roadmap item, closed) — the
 * loop-and-tabulate sibling of {@link computeMassProperties}, reusing its
 * exact already-verified `BRepGProp` call shapes (adaptive volume + surface
 * wrappers) with zero new kernel surface. A Part whose ids don't resolve is
 * reported in its row (`unresolvedIds`) and warned, never thrown; a Part
 * resolving to zero solids gets `volume`/`area` `null`. Parts are passed in
 * whole (the caller reads them from the sidecar); this function stays
 * ignorant of where they came from, like every other entity-resolution path.
 */
export async function computeBom(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  parts: Part[]
): Promise<{ rows: BomRow[]; warnings: string[]; framePlans: FramePlanRecord[] }> {
  const oc = await getOcct(extensionPath);
  const tmpName = `/bom.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  const warnings: string[] = [];
  const framePlans: FramePlanRecord[] = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup, undefined, undefined, undefined, undefined, undefined, framePlans);
    const solids = collectSolids(oc, shape, cleanup);
    // NOTE: byId maps id → the RAW solid handle (s.solid), exactly like
    // entityFacts.ts's checkInterference — `solid` here IS the TopoDS_Shape.
    const byId = new Map(solids.map((s) => [s.id, s.solid]));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const volumeOfSolid = (solid: any): number => {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      volumePropertiesAdaptive(oc, solid, props);
      return props.Mass();
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const areaOfSolid = (solid: any): number => {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      surfacePropertiesAdaptive(oc, solid, props);
      return props.Mass();
    };

    const rows: BomRow[] = parts.map((part) => {
      const unresolvedIds: string[] = [];
      let volume = 0;
      let area = 0;
      let resolvedCount = 0;
      for (const id of part.volumes) {
        const solid = byId.get(id);
        if (solid === undefined) {
          unresolvedIds.push(id);
          continue;
        }
        resolvedCount++;
        volume += volumeOfSolid(solid);
        area += areaOfSolid(solid);
      }
      if (unresolvedIds.length > 0) {
        warnings.push(`Part "${part.name}": unresolved id(s) ${unresolvedIds.join(", ")}.`);
      }
      if (resolvedCount === 0 && part.volumes.length > 0) {
        warnings.push(`Part "${part.name}" resolved to no solids.`);
      }
      return {
        name: part.name,
        color: part.color,
        solidCount: part.volumes.length,
        surfaceCount: part.surfaces.length,
        lineCount: part.lines.length,
        pointCount: part.points.length,
        volume: resolvedCount > 0 ? volume : null,
        area: resolvedCount > 0 ? area : null,
        density: part.density ?? null,
        mass: resolvedCount > 0 && part.density !== undefined ? massGrams(volume, part.density) : null,
        unresolvedIds,
      };
    });

    return { rows, warnings, framePlans };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* ignore */
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Hole table (roadmap Tier 1 "Hole table", closed) — the OCCT-touching half;
// the pure row shape + grouping + nearest-designation + TSV live in
// `holeTable.ts` so mcpTools.ts can import them without dragging this file's
// WASM graph into vitest (the same split `computeBom`/`bomExport.ts` uses).

/**
 * One schedule row per (radius, axis-direction) group of cylindrical faces
 * over a single parse/replay — the loop-and-tabulate sibling of
 * {@link computeBom}, reusing its exact call shapes with zero new kernel
 * surface (`collectFaces` + `faceSurfaceInfo`'s already-verified cylinder
 * branch). Position is deliberately ignored (schedule convention); every
 * row's `faceIds` say where. A face whose parameters fail to read, or whose
 * numbers aren't real, is dropped and named — never fabricated.
 */
export async function computeHoleTable(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[]
): Promise<{ rows: HoleTableRow[]; warnings: string[] }> {
  const oc = await getOcct(extensionPath);
  // Short MEMFS path ON PURPOSE: this OCCT WASM build silently corrupts
  // writes/reads at 11+ character paths (the same cliff `exportBRep`'s
  // `/o.<format>` and `buildPrimitivesFile`'s `/p.<format>` work around) —
  // `/holes.step` (11 chars) fails here with "STEP ReadFile failed (code 2)".
  const tmpName = `/h.${format}`;
  oc.FS.writeFile(tmpName, bytes);

  const cleanup: Array<{ delete(): void }> = [];
  const warnings: string[] = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    // Global face order (position === the real `face-N`) comes ONLY from
    // `collectFaces`; owning solids come from per-solid walks matched back by
    // `IsSame` (the `collectGuideIds` precedent in `occtOperations.ts`) — the
    // two walks never disturb each other's order this way.
    const solids = collectSolids(oc, shape, cleanup);
    const faces = collectFaces(oc, shape, cleanup);
    const owners: string[][] = faces.map(() => []);
    for (const s of solids) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const exp = new oc.TopExp_Explorer_2(s.solid, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
      cleanup.push(exp);
      for (; exp.More(); exp.Next()) {
        // Cast + cleanup, the `collectSolids`/`addFacesOf` convention — every
        // created handle is freed in `finally`, never left for the heap.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const owned = oc.TopoDS.Face_1(exp.Current());
        cleanup.push(owned);
        for (let i = 0; i < faces.length; i++) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if ((faces[i] as any).IsSame(owned) && !owners[i].includes(s.id)) owners[i].push(s.id);
        }
      }
    }

    const facts: CylindricalFaceFacts[] = [];
    let nonCylindrical = 0;
    for (let i = 0; i < faces.length; i++) {
      const info = faceSurfaceInfo(oc, faces[i], cleanup);
      if (info.type !== "cylinder" || !info.params || info.params.kind !== "cylinder") {
        nonCylindrical++;
        continue;
      }
      facts.push({ id: `face-${i}`, solidIds: owners[i], radius: info.params.radius, axisDirection: info.params.axisDirection });
    }

    const { rows, dropped } = groupCylindricalFaces(facts);
    if (faces.length === 0) {
      warnings.push("The model has no faces — nothing to tabulate.");
    } else if (rows.length === 0) {
      warnings.push(`No cylindrical faces found among ${faces.length} face(s) — nothing to tabulate.`);
    } else {
      warnings.push(
        `${facts.length} of ${faces.length} face(s) are cylindrical, in ${rows.length} size row(s) (${nonCylindrical} non-cylindrical face(s) ignored).`
      );
    }
    for (const id of dropped) warnings.push(`${id} has non-physical cylinder parameters and was excluded.`);

    return { rows, warnings };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* ignore */
      }
    }
    try {
      oc.FS.unlink(tmpName);
    } catch {
      /* ignore */
    }
  }
}
