/**
 * Computed selection groups for the right-click context menu — "select everything
 * like this one".
 *
 * This is the closed query-filter feature given a discoverable entry point, and
 * the reuse is exact: the predicates are `selectFilters.ts`'s own
 * (`applyFaceFilter`/`applyLineFilter`), and **the right-clicked entity supplies
 * the argument** the filter form otherwise makes you type. "Larger than this" is
 * literally `areaGte` with the clicked face's own area — no second predicate
 * vocabulary, as the roadmap requires.
 *
 * Pure (THREE yes, DOM no) and unit-testable, matching `selectFilters.ts`'s own
 * split; `main.ts` owns the menu element.
 */

import * as THREE from "three";
import type { Object3D } from "three";
import type { EntityType } from "../protocol";
import type { SelectedEntity } from "./selection";
import {
  DEFAULT_DIRECTION_TOLERANCE_DEG,
  applyFaceFilter,
  applyLineFilter,
  edgeDirection,
  edgeLength,
  faceArea,
  faceNormal,
} from "./selectFilters";
import { growFaceIds, type FaceAdjacencyNeighbor } from "../faceSimilarity";

/** One menu row: a label with its member count, and the selection it would make. */
export interface SelectionGroup {
  id: string;
  label: string;
  entities: SelectedEntity[];
}

const entityOf = (obj: Object3D): SelectedEntity | null => {
  const ud = obj.userData as { entityType?: string; entityId?: string };
  return ud.entityType && ud.entityId
    ? { entityType: ud.entityType as EntityType, entityId: ud.entityId }
    : null;
};

/** The object carrying `entityId`, or null. */
function findByEntityId(targets: Object3D[], entityId: string): Object3D | null {
  for (const obj of targets) {
    if ((obj.userData as { entityId?: string }).entityId === entityId) return obj;
  }
  return null;
}

/**
 * Faces whose normal points the same way as `reference`, within `toleranceDeg`.
 *
 * Composed from `selectFilters.ts`'s own exported `faceNormal` plus its
 * `DEFAULT_DIRECTION_TOLERANCE_DEG`, rather than added to `FACE_FILTERS`:
 * "same as the one under the cursor" takes a REFERENCE ENTITY, which the
 * registry's `argKind: "none" | "value" | "count"` cannot express. Direction
 * is sign-SENSITIVE here (unlike the registry's sign-insensitive axis filters)
 * — the opposite face of a box points the other way and is not "the same".
 */
export function facesWithNormalLike(
  targets: Object3D[],
  reference: THREE.Vector3,
  toleranceDeg = DEFAULT_DIRECTION_TOLERANCE_DEG
): SelectedEntity[] {
  const cosTol = Math.cos((toleranceDeg * Math.PI) / 180);
  const out: SelectedEntity[] = [];
  for (const obj of targets) {
    if (!(obj instanceof THREE.Mesh)) continue;
    const ent = entityOf(obj);
    if (!ent || ent.entityType !== "surface") continue;
    const n = faceNormal(obj);
    if (n && n.dot(reference) >= cosTol) out.push(ent);
  }
  return out;
}

/**
 * Edges whose chord direction is parallel to `reference`, within
 * `toleranceDeg`. Sign-INSENSITIVE — an edge drawn end-to-start is the same
 * direction, matching the registry's own `alongX/Y/Z` convention.
 */
export function edgesParallelTo(
  targets: Object3D[],
  reference: THREE.Vector3,
  toleranceDeg = DEFAULT_DIRECTION_TOLERANCE_DEG
): SelectedEntity[] {
  const cosTol = Math.cos((toleranceDeg * Math.PI) / 180);
  const out: SelectedEntity[] = [];
  for (const obj of targets) {
    if (!(obj instanceof THREE.Line)) continue;
    const ent = entityOf(obj);
    if (!ent || ent.entityType !== "line") continue;
    const d = edgeDirection(obj);
    if (d && Math.abs(d.dot(reference)) >= cosTol) out.push(ent);
  }
  return out;
}

/**
 * The groups offered for the entity under the cursor.
 *
 * Returns `[]` for volume and point modes — the filter form now HAS a
 * vocabulary for them (`VOLUME_FILTERS`/`POINT_FILTERS`), but the menu's
 * rows are reference-driven ("like the one under the cursor") and neither
 * mode has reference-shaped rows yet. An empty result is rendered as an
 * explanatory row rather than an empty menu.
 *
 * A group that would match nothing beyond the clicked entity itself is dropped:
 * a row reading "(1)" offers nothing a click has not already done.
 */
export function selectionGroupsFor(
  targets: Object3D[],
  mode: EntityType,
  entityId: string,
  toleranceDeg = DEFAULT_DIRECTION_TOLERANCE_DEG
): SelectionGroup[] {
  const clicked = findByEntityId(targets, entityId);
  if (!clicked) return [];
  const groups: SelectionGroup[] = [];

  if (mode === "surface" && clicked instanceof THREE.Mesh) {
    const normal = faceNormal(clicked);
    if (normal) {
      groups.push({
        id: "sameNormal",
        label: "Same facing",
        entities: facesWithNormalLike(targets, normal, toleranceDeg),
      });
    }
    groups.push({ id: "planar", label: "Planar faces", entities: applyFaceFilter(targets, "planar", 0, toleranceDeg) });

    // The clicked face's own area IS the threshold — this is the query form's
    // `areaGte`/`areaLte` with the number filled in for you.
    const area = faceArea(clicked);
    if (area > 0) {
      groups.push({ id: "areaGte", label: "Area ≥ this", entities: applyFaceFilter(targets, "areaGte", area, toleranceDeg) });
      groups.push({ id: "areaLte", label: "Area ≤ this", entities: applyFaceFilter(targets, "areaLte", area, toleranceDeg) });
    }
  }

  if (mode === "line" && clicked instanceof THREE.Line) {
    const dir = edgeDirection(clicked);
    if (dir) {
      groups.push({ id: "parallel", label: "Parallel to this", entities: edgesParallelTo(targets, dir, toleranceDeg) });
    }
    const len = edgeLength(clicked);
    if (len > 0) {
      groups.push({ id: "lengthGte", label: "Length ≥ this", entities: applyLineFilter(targets, "lengthGte", len, false, toleranceDeg) });
      groups.push({ id: "lengthLte", label: "Length ≤ this", entities: applyLineFilter(targets, "lengthLte", len, false, toleranceDeg) });
    }
  }

  return groups.filter((g) => g.entities.length > 1);
}

/**
 * Grow a surface selection across edge-adjacent mesh facets whose dihedral
 * angle (angle between face normals) is `<= maxAngleDeg`. Used for mesh
 * sources where no B-rep topology exists; B-rep sources ask the host for
 * exact OCCT pcurve normals via `selectEntitiesRequest`.
 */
export function growSurfaceFacets(
  targets: Object3D[],
  seedEntityId: string,
  maxAngleDeg: number
): SelectedEntity[] {
  const faceMap = new Map<string, THREE.Mesh>();
  const normals = new Map<string, THREE.Vector3>();
  for (const obj of targets) {
    if (!(obj instanceof THREE.Mesh)) continue;
    const ent = entityOf(obj);
    if (!ent || ent.entityType !== "surface") continue;
    faceMap.set(ent.entityId, obj);
    const n = faceNormal(obj);
    if (n) normals.set(ent.entityId, n);
  }
  const seedMesh = faceMap.get(seedEntityId);
  if (!seedMesh) return [];
  const seedEnt = entityOf(seedMesh);
  if (!seedEnt) return [];
  if (!Number.isFinite(maxAngleDeg) || maxAngleDeg <= 0) return [seedEnt];

  const qKey = (pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, idx: number): string => {
    const x = Math.round(pos.getX(idx) * 1e4) + 0;
    const y = Math.round(pos.getY(idx) * 1e4) + 0;
    const z = Math.round(pos.getZ(idx) * 1e4) + 0;
    return `${x},${y},${z}`;
  };

  const edgeToFaces = new Map<string, Set<string>>();
  for (const [id, mesh] of faceMap) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    if (!pos) continue;
    const idx = geo.getIndex();
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const k0 = qKey(pos, i0);
      const k1 = qKey(pos, i1);
      const k2 = qKey(pos, i2);
      const pairs: Array<[string, string]> = [
        [k0, k1],
        [k1, k2],
        [k2, k0],
      ];
      for (const [a, b] of pairs) {
        if (a === b) continue;
        const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
        let set = edgeToFaces.get(ek);
        if (!set) {
          set = new Set();
          edgeToFaces.set(ek, set);
        }
        set.add(id);
      }
    }
  }

  const adj = new Map<string, FaceAdjacencyNeighbor[]>();
  for (const id of faceMap.keys()) adj.set(id, []);
  const seenPairs = new Set<string>();
  const RAD_TO_DEG = 180 / Math.PI;

  for (const faces of edgeToFaces.values()) {
    if (faces.size < 2) continue;
    const list = Array.from(faces);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const na = normals.get(a);
      if (!na) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const nb = normals.get(b);
        if (!nb) continue;
        const pk = a < b ? `${a}\0${b}` : `${b}\0${a}`;
        if (seenPairs.has(pk)) continue;
        seenPairs.add(pk);
        const dot = Math.max(-1, Math.min(1, na.dot(nb)));
        const angleDeg = Math.acos(dot) * RAD_TO_DEG;
        adj.get(a)!.push({ neighbor: b, angleDeg });
        adj.get(b)!.push({ neighbor: a, angleDeg });
      }
    }
  }

  const grownIds = growFaceIds(adj, seedEntityId, maxAngleDeg);
  const out: SelectedEntity[] = [];
  for (const id of grownIds) {
    const m = faceMap.get(id);
    const e = m ? entityOf(m) : null;
    if (e) out.push(e);
  }
  return out;
}
