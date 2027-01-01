/**
 * Small-feature report (roadmap "Small-feature detection feeding defeature")
 * — the OCCT-touching half. Reads face classification, area, owner solids and
 * edge lengths from the EDITED B-rep, then hands the facts to the pure
 * `buildSmallFeatureReport` (the same split `computeHoleTable` / `holeTable`
 * uses so `mcpTools.ts` never imports WASM).
 */
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import {
  applyEditsBRep,
  collectEdges,
  collectFaces,
  collectSolids,
  faceSurfaceInfo,
} from "./occtOperations";
import { surfacePropertiesAdaptive, volumePropertiesAdaptive } from "./brepGProp";
import {
  buildSmallFeatureReport,
  type BuildSmallFeatureReportOptions,
  type SmallFeatureEdgeFact,
  type SmallFeatureFaceFact,
  type SmallFeatureReport,
} from "./smallFeatures";
import type { EditOp, Vec3 } from "./editOps";

export interface FindSmallFeaturesResult {
  report: SmallFeatureReport;
  warnings: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;

/** Edge lengths, face areas or solid volumes of the edited B-rep, by entity id. */
export async function measureEntitySizes(
  extensionPath: string,
  bytes: Uint8Array,
  format: "step" | "iges" | "brep" | "csg",
  ops: EditOp[],
  entity: "edge" | "face" | "solid"
): Promise<Array<{ id: string; size: number }>> {
  const oc: Oc = await getOcct(extensionPath);
  const tmpName = `/fs.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const shape = applyEditsBRep(oc, readShape(oc, tmpName, format, cleanup), ops, cleanup);
    const measure = (run: (props: any) => void): number => {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      run(props);
      return Number(props.Mass());
    };
    if (entity === "edge") {
      return collectEdges(oc, shape, cleanup).map((e, i) => ({ id: `edge-${i}`, size: measure((p) => oc.BRepGProp.LinearProperties(e, p, false, false)) }));
    }
    if (entity === "face") {
      return collectFaces(oc, shape, cleanup).map((f, i) => ({ id: `face-${i}`, size: measure((p) => surfacePropertiesAdaptive(oc, f, p)) }));
    }
    return collectSolids(oc, shape, cleanup).map((s) => ({
      id: s.id,
      size: Math.abs(measure((p) => volumePropertiesAdaptive(oc, s.solid, p))),
    }));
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

function bboxDiagonalOf(oc: Oc, handle: unknown, cleanup: Array<{ delete(): void }>): number {
  const box = new oc.Bnd_Box_1();
  cleanup.push(box);
  oc.BRepBndLib.Add(handle, box, false);
  const mn = box.CornerMin();
  cleanup.push(mn);
  const mx = box.CornerMax();
  cleanup.push(mx);
  return Math.hypot(mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z());
}

export async function findSmallFeatures(
  extensionPath: string,
  bytes: Uint8Array,
  format: "step" | "iges" | "brep" | "csg",
  ops: EditOp[],
  // `undefined` crosses kernel IPC as `null`, so tolerate both (defaults only apply to undefined).
  options?: BuildSmallFeatureReportOptions | null
): Promise<FindSmallFeaturesResult> {
  const oc: Oc = await getOcct(extensionPath);
  const tmpName = `/sf.${format}`;
  oc.FS.writeFile(tmpName, bytes);
  const cleanup: Array<{ delete(): void }> = [];
  try {
    const baseShape = readShape(oc, tmpName, format, cleanup);
    const shape = applyEditsBRep(oc, baseShape, ops, cleanup);
    const solids = collectSolids(oc, shape, cleanup);
    const faces = collectFaces(oc, shape, cleanup);
    const edges = collectEdges(oc, shape, cleanup);

    // Same owner-solid walk as computeHoleTable: global face order comes only
    // from collectFaces, solids are matched back by IsSame.
    const owners: string[][] = faces.map(() => []);
    for (const s of solids) {
      const exp = new oc.TopExp_Explorer_2(
        s.solid,
        oc.TopAbs_ShapeEnum.TopAbs_FACE,
        oc.TopAbs_ShapeEnum.TopAbs_SHAPE
      );
      cleanup.push(exp);
      for (; exp.More(); exp.Next()) {
        const owned = oc.TopoDS.Face_1(exp.Current());
        cleanup.push(owned);
        for (let i = 0; i < faces.length; i++) {
          if (faces[i].IsSame(owned) && !owners[i].includes(s.id)) owners[i].push(s.id);
        }
      }
    }

    const faceFacts: SmallFeatureFaceFact[] = [];
    for (let i = 0; i < faces.length; i++) {
      const info = faceSurfaceInfo(oc, faces[i], cleanup);
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      surfacePropertiesAdaptive(oc, faces[i], props);
      const area = Number(props.Mass());
      let radius: number | undefined;
      let axisDirection: Vec3 | undefined;
      if (info.params?.kind === "cylinder") {
        radius = info.params.radius;
        axisDirection = info.params.axisDirection;
      } else if (info.params?.kind === "torus") {
        radius = info.params.minorRadius;
      }
      faceFacts.push({
        id: `face-${i}`,
        solidIds: owners[i],
        kind: info.type,
        ...(radius !== undefined ? { radius } : {}),
        ...(axisDirection !== undefined ? { axisDirection } : {}),
        area,
        bboxDiagonal: bboxDiagonalOf(oc, faces[i], cleanup),
      });
    }

    const edgeFacts: SmallFeatureEdgeFact[] = [];
    for (let i = 0; i < edges.length; i++) {
      const props = new oc.GProp_GProps_1();
      cleanup.push(props);
      oc.BRepGProp.LinearProperties(edges[i], props, false, false);
      edgeFacts.push({ id: `edge-${i}`, length: Number(props.Mass()) });
    }

    const diagonal = bboxDiagonalOf(oc, shape, cleanup);
    const report = buildSmallFeatureReport(faceFacts, edgeFacts, diagonal, options ?? {});
    return { report, warnings: [] };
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
