import { bboxCenter, collectFaces, collectSolids } from "./occtOperations";
import { surfacePropertiesAdaptive } from "./brepGProp";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { walkXcafPlacement } from "./xcafPlacement";
import {
  matchSigIndices,
  densityToGcm3,
  type XcafFaceFact,
  type XcafLayerFactsReport,
  type XcafSig,
  type XcafSolidFact,
} from "./xcafLayerParts";

/**
 * Kernel reader for STEP layers/materials → Parts facts (roadmap "Read PMI,
 * layers, materials and colours from STEP", layers/materials increment).
 *
 * A SECOND XCAF parse beside `xcafColours.ts`'s — only reached on an unedited
 * STEP document whose parts sidecar is still empty (the auto-create rule), so
 * the extra parse cost lands once per document, not per open. Verified call
 * shapes (probe `occt-step-layers*.ts`, 2026-12-14, authored two-solid file):
 *
 * - Layer names: `LayersLabel` children, name via `TDataStd_Name` →
 *   `TCollection_AsciiString_13(ext, 63)` character loop.
 * - Shape → layer association: `XCAFDoc_LayerTool.IsSet_2(shapeLabel,
 *   layerLabel)` — exact both ways on the authored fixture. The sequence
 *   getters are dead here: `GetLayers_3` returns an unbound
 *   `Handle_TColStd_HSequenceOfExtendedString`, `GetShapesOfLayer` an unbound
 *   label sequence.
 * - Material density per shape: static
 *   `XCAFDoc_MaterialTool.GetDensityForShape(label)` returns **g/mm³**
 *   (authored 7.85 g/cm³ reads back 0.00785) — converted ×1000 to the
 *   g/cm³ `Part.density` stores. The 6-arg `GetMaterial` is dead (its
 *   ref-double out-param will not marshal), so a shape's material *name* is
 *   resolved host-side by density match against the materials table.
 * - Materials table: `MaterialsLabel` children; name via `TDataStd_Name`,
 *   raw density + declared unit via the `XCAFDoc_Material` attribute's
 *   `GetDensity()` / `GetDensName()`.
 * - Correlation to the plain read's `solid-N`/`face-N` is geometric (bbox
 *   centre + area/volume sigs), never sub-shape order — the assembly-tree /
 *   face-colours precedent. The walk is placement-aware (`walkXcafPlacement`):
 *   ancestor assembly placements are accumulated onto each component's
 *   positioned shape, and layers/density stored on a shared template label
 *   apply at every placed occurrence (occurrence density overrides template).
 */

type Cleanup = Array<{ delete(): void }>;

const MAX_WALKED_LABELS = 20000;

function faceSig(oc: any, face: any, cleanup: Cleanup): XcafSig {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  surfacePropertiesAdaptive(oc, face, props);
  return { centre: bboxCenter(oc, face, cleanup), area: props.Mass() };
}

function facesOf(oc: any, shape: any, cleanup: Cleanup): XcafSig[] {
  const out: any[] = [];
  const ex = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  cleanup.push(ex);
  for (; ex.More(); ex.Next()) {
    const f = oc.TopoDS.Face_1(ex.Current());
    cleanup.push(f);
    out.push(faceSig(oc, f, cleanup));
  }
  return out;
}

/**
 * Reads STEP layer/material facts correlated onto the plain read's ids.
 * `tmpName` must be a ≤10-char MEMFS path the caller owns. Best effort:
 * returns `null` when the XCAF document cannot be opened.
 */
export function readStepLayerFacts(oc: any, tmpName: string): XcafLayerFactsReport | null {
  const cleanup: Cleanup = [];
  try {
    const plain = readShape(oc, tmpName, "step", cleanup);
    const realFaces = collectFaces(oc, plain, cleanup);
    const realSolids = collectSolids(oc, plain, cleanup);
    if (realFaces.length === 0) return null;
    const realSigs = realFaces.map((f: any) => faceSig(oc, f, cleanup));
    const box = new oc.Bnd_Box_1();
    cleanup.push(box);
    oc.BRepBndLib.Add(plain, box, false);
    const mn = box.CornerMin();
    cleanup.push(mn);
    const mx = box.CornerMax();
    cleanup.push(mx);
    const diagonal = Math.max(Math.hypot(mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z()), 1e-6);

    // Real face index -> owning solid index, by per-solid face correlation
    // (first solid listing a face wins; shared faces keep their first owner).
    const faceSolid: number[] = realSigs.map(() => -1);
    realSolids.forEach((s: { solid: any }, sIdx: number) => {
      const sigs = collectFaces(oc, s.solid, cleanup).map((f: any) => faceSig(oc, f, cleanup));
      matchSigIndices(realSigs, sigs, diagonal).forEach((ri) => {
        if (ri >= 0 && faceSolid[ri] === -1) faceSolid[ri] = sIdx;
      });
    });

    const app = new oc.TDocStd_Application();
    cleanup.push(app);
    const docHandle = new oc.Handle_TDocStd_Document_1();
    cleanup.push(docHandle);
    app.NewDocument(new oc.TCollection_ExtendedString_2("XmlXCAF", true), docHandle);
    const doc = docHandle.get();
    if (!doc) return null;
    const reader = new oc.STEPCAFControl_Reader_1();
    cleanup.push(reader);
    reader.SetNameMode(true);
    reader.SetLayerMode(true);
    reader.SetPropsMode(true);
    try { reader.SetMaterialMode?.(true); } catch { /* older spelling below */ }
    try { reader.SetMatMode?.(true); } catch { /* materials already read in the probe without a mode call */ }
    if (reader.ReadFile(tmpName).value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone.value) return null;
    if (!reader.Transfer_1(docHandle)) return null;
    const rmain = doc.Main();

    const childrenOf = (label: any): any[] => {
      const out2: any[] = [];
      const it = new oc.TDF_ChildIterator_2(label, false);
      cleanup.push(it);
      for (; it.More(); it.Next()) {
        const c = it.Value();
        cleanup.push(c);
        out2.push(c);
      }
      return out2;
    };
    const asciiOf = (ext: any): string => {
      const asc = new oc.TCollection_AsciiString_13(ext, 63);
      cleanup.push(asc);
      let s = "";
      const n = asc.Length();
      for (let i = 1; i <= n; i++) s += String.fromCharCode(asc.Value(i));
      return s;
    };
    const nameOfLabel = (label: any): string | undefined => {
      try {
        const a = new oc.Handle_TDF_Attribute_1();
        cleanup.push(a);
        if (!label.FindAttribute_1(oc.TDataStd_Name.GetID(), a)) return undefined;
        const ext = a.get().Get();
        cleanup.push(ext);
        return asciiOf(ext);
      } catch {
        return undefined;
      }
    };

    // Layers table.
    const layerToolH = oc.XCAFDoc_DocumentTool.LayerTool(rmain);
    cleanup.push(layerToolH);
    const layerTool = layerToolH.get ? layerToolH.get() : layerToolH;
    const layersRoot = oc.XCAFDoc_DocumentTool.LayersLabel(rmain);
    cleanup.push(layersRoot);
    const layerKids: Array<{ label: any; name: string }> = [];
    for (const kid of childrenOf(layersRoot)) {
      const name = nameOfLabel(kid);
      if (name) layerKids.push({ label: kid, name });
    }

    // Materials table (name + density in the file's declared unit, converted).
    const matsRoot = oc.XCAFDoc_DocumentTool.MaterialsLabel(rmain);
    cleanup.push(matsRoot);
    const materials: XcafLayerFactsReport["materials"] = [];
    for (const kid of childrenOf(matsRoot)) {
      let name = nameOfLabel(kid);
      let rawDensity: number | undefined;
      let densName: string | undefined;
      try {
        const a = new oc.Handle_TDF_Attribute_1();
        cleanup.push(a);
        if (kid.FindAttribute_1(oc.XCAFDoc_Material.GetID(), a)) {
          const m = a.get();
          try { rawDensity = m.GetDensity(); } catch { /* optional */ }
          try {
            const hd = m.GetDensName?.();
            const hs = hd?.get ? hd.get() : hd;
            if (hs && typeof hs.Length === "function") {
              let s = "";
              for (let i = 1; i <= hs.Length(); i++) s += String.fromCharCode(hs.Value(i));
              densName = s;
            }
          } catch { /* optional */ }
          if (!name) {
            try {
              const hn = m.GetName?.();
              const hs = hn?.get ? hn.get() : hn;
              if (hs && typeof hs.Length === "function") {
                let s = "";
                for (let i = 1; i <= hs.Length(); i++) s += String.fromCharCode(hs.Value(i));
                name = s;
              }
            } catch { /* optional */ }
          }
        }
      } catch { /* a malformed material label contributes nothing */ }
      if (name) {
        const densityGcm3 = rawDensity !== undefined ? densityToGcm3(rawDensity, densName) : undefined;
        materials.push({ name, ...(densityGcm3 !== undefined ? { densityGcm3 } : {}) });
      }
    }

    const densityGcm3Of = (label: any): number | undefined => {
      try {
        const v = oc.XCAFDoc_MaterialTool.GetDensityForShape(label);
        return typeof v === "number" && Number.isFinite(v) && v > 0 ? v * 1000 : undefined;
      } catch {
        return undefined;
      }
    };
    const layersOf = (label: any): string[] => {
      const names: string[] = [];
      for (const kid of layerKids) {
        try {
          if (layerTool.IsSet_2(label, kid.label)) names.push(kid.name);
        } catch { /* a dead association call reads as "not in layer" */ }
      }
      return names;
    };

    const solids: XcafSolidFact[] = [];
    const faceLayers = new Map<string, Set<string>>();
    let unmatchedShapes = 0;
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE.value;

    const shapesRoot = oc.XCAFDoc_DocumentTool.ShapesLabel(rmain);
    cleanup.push(shapesRoot);
    walkXcafPlacement(oc, cleanup, shapesRoot, ({ label, referred, positioned }) => {
      const layers = layersOf(label);
      if (referred) {
        for (const l of layersOf(referred)) if (!layers.includes(l)) layers.push(l);
      }
      const densityGcm3 = densityGcm3Of(label) ?? (referred ? densityGcm3Of(referred) : undefined);
      if (layers.length === 0 && densityGcm3 === undefined) return;
      try {
        if (positioned.IsNull()) return;
        if (positioned.ShapeType().value === FACE) {
          const face = oc.TopoDS.Face_1(positioned);
          cleanup.push(face);
          const sig = faceSig(oc, face, cleanup);
          const [ri] = matchSigIndices(realSigs, [sig], diagonal);
          if (ri >= 0 && layers.length > 0) {
            const faceId = `face-${ri}`;
            let set = faceLayers.get(faceId);
            if (!set) { set = new Set(); faceLayers.set(faceId, set); }
            for (const l of layers) set.add(l);
          } else if (ri < 0) {
            unmatchedShapes++;
          }
        } else {
          const sigs = facesOf(oc, positioned, cleanup);
          const matched = matchSigIndices(realSigs, sigs, diagonal);
          const covering = new Set<number>();
          for (const ri of matched) if (ri >= 0 && faceSolid[ri] >= 0) covering.add(faceSolid[ri]);
          if (covering.size === 0) {
            unmatchedShapes++;
          } else {
            // One fact per covering solid per source label: the builder
            // merges duplicates and detects density disagreement itself.
            for (const sIdx of covering) {
              solids.push({
                solidId: realSolids[sIdx].id,
                layers: [...layers],
                ...(densityGcm3 !== undefined ? { densityGcm3 } : {}),
              });
            }
          }
        }
      } catch { /* a label with no usable shape contributes nothing */ }
    }, MAX_WALKED_LABELS);

    const faces: XcafFaceFact[] = [...faceLayers.entries()].map(([faceId, set]) => ({ faceId, layers: [...set] }));
    return {
      solids,
      faces,
      layerNames: layerKids.map((k) => k.name),
      materials,
      unmatchedShapes,
    };
  } catch {
    return null;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try {
        cleanup[i].delete();
      } catch {
        /* already freed with its owner */
      }
    }
  }
}

/**
 * Kernel entry point (`Pipeline.readStepLayerFacts`): stages the STEP bytes on
 * a ≤10-char MEMFS path, reads, and always unlinks. `null` when the file has no
 * usable XCAF document; an OCCT abort resets the singleton.
 */
export async function readStepLayerFactsForBytes(extensionPath: string, bytes: Uint8Array): Promise<XcafLayerFactsReport | null> {
  const oc = await getOcct(extensionPath);
  const tmp = "/xl.step";
  oc.FS.writeFile(tmp, bytes.slice());
  try {
    return readStepLayerFacts(oc, tmp);
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    try {
      oc.FS.unlink(tmp);
    } catch {
      /* not written */
    }
  }
}
