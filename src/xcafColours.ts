import type { Vec3 } from "./editOps";
import { bboxCenter, collectFaces } from "./occtOperations";
import { surfacePropertiesAdaptive } from "./brepGProp";
import { getOcct, readShape, wrapOcctFault } from "./occtService";
import { walkXcafPlacement } from "./xcafPlacement";

/**
 * STEP per-face colours (roadmap "Read PMI, layers, materials and colours from STEP", colours increment) — display-only.
 *
 * `XCAFDoc_ColorTool.GetColor_4(label, XCAFDoc_ColorSurf, Quantity_Color)`
 * reads a colour off any XCAF label (probe `occt-step-pmi.ts`; see AGENTS.md's
 * XCAF read facts). Coloured labels are sub-shape faces and/or whole
 * solids/components, in an XCAF document that is a SEPARATE parse from the one
 * that assigns `face-N` ids. Like the assembly tree, the two are therefore
 * correlated geometrically (bbox centre + area), never by sub-shape order:
 * order equality was not assumed, because an unmatched face is honest and a
 * mis-coloured one is not.
 *
 * Priority: a face's own colour beats its solid's. Faces without a matched
 * colour are left alone (the viewer's default / Part colour shows). Colours
 * are applied ONLY to an unedited document — a topology-changing op renumbers
 * `face-N`, so the host posts an empty list as soon as ops are replayed.
 */

export interface FaceSig {
  centre: Vec3;
  area: number;
}

export interface ColouredShapeSig extends FaceSig {
  /** `0xRRGGBB`. */
  rgb: number;
}

export interface FaceColour {
  faceId: string;
  /** `0xRRGGBB`. */
  rgb: number;
}

export interface FaceColourReport {
  colours: FaceColour[];
  /** XCAF labels that carried a surface/generic colour. */
  colouredLabels: number;
  /** Coloured faces that matched no real face (reported, never guessed). */
  unmatched: number;
}

/** Hard cap on faces coloured in one document (a message-size / sanity bound). */
export const MAX_FACE_COLOURS = 50000;

/**
 * Pure matcher. `faces` are the real faces in `face-N` order; `faceLevel` are
 * colours read off FACE-typed labels, `bodyLevel` off larger shapes with the
 * faces they contain. A face colour wins over a body colour; a face that no
 * face-level colour matches inherits from the body that contains it.
 *
 * Tolerance: centre within `1e-3 × diagonal`, area within 0.1 % (+ a tiny
 * absolute floor so a sliver face is not rejected by float noise).
 */
export function matchFaceColours(
  faces: FaceSig[],
  faceLevel: ColouredShapeSig[],
  bodyLevel: Array<{ rgb: number; faces: FaceSig[] }>,
  diagonal: number
): { colours: FaceColour[]; unmatched: number } {
  const tol = Math.max(1e-9, 1e-3 * diagonal);
  const find = (s: FaceSig): number => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      const d = Math.hypot(f.centre[0] - s.centre[0], f.centre[1] - s.centre[1], f.centre[2] - s.centre[2]);
      if (d > tol) continue;
      if (Math.abs(f.area - s.area) > 1e-3 * Math.max(f.area, s.area) + 1e-9) continue;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };
  const rgbOf = new Map<number, number>();
  let unmatched = 0;
  // Body-level first (lower priority), then face-level overwrites.
  for (const b of bodyLevel) {
    for (const f of b.faces) {
      const i = find(f);
      if (i >= 0) rgbOf.set(i, b.rgb);
    }
  }
  for (const f of faceLevel) {
    const i = find(f);
    if (i >= 0) rgbOf.set(i, f.rgb);
    else unmatched++;
  }
  const colours = [...rgbOf.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, MAX_FACE_COLOURS)
    .map(([i, rgb]) => ({ faceId: `face-${i}`, rgb }));
  return { colours, unmatched };
}

type Cleanup = Array<{ delete(): void }>;

function faceSig(oc: any, face: any, cleanup: Cleanup): FaceSig {
  const props = new oc.GProp_GProps_1();
  cleanup.push(props);
  surfacePropertiesAdaptive(oc, face, props);
  return { centre: bboxCenter(oc, face, cleanup), area: props.Mass() };
}

function facesOf(oc: any, shape: any, cleanup: Cleanup): any[] {
  const out: any[] = [];
  const ex = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  cleanup.push(ex);
  for (; ex.More(); ex.Next()) {
    const f = oc.TopoDS.Face_1(ex.Current());
    cleanup.push(f);
    out.push(f);
  }
  return out;
}

const toHex = (r: number, g: number, b: number): number =>
  (Math.round(Math.min(1, Math.max(0, r)) * 255) << 16) |
  (Math.round(Math.min(1, Math.max(0, g)) * 255) << 8) |
  Math.round(Math.min(1, Math.max(0, b)) * 255);

/**
 * Reads STEP colours and maps them onto the real `face-N` ids. `tmpName` must
 * be a ≤10-char MEMFS path the caller owns. Best effort: returns `null` when
 * the XCAF document cannot be opened (never throws for "no colours").
 *
 * Placement note: the walk is placement-aware (`walkXcafPlacement`), so
 * components positioned by ancestor assembly placements correlate at their
 * world positions; a component's occurrence colour overrides its referred
 * template label's colour, and a template colour is applied at every placed
 * occurrence. Template labels are reached through their component references,
 * never as independent root shapes.
 */
export function readStepFaceColours(oc: any, tmpName: string): FaceColourReport | null {
  const cleanup: Cleanup = [];
  try {
    const plain = readShape(oc, tmpName, "step", cleanup);
    const realFaces = collectFaces(oc, plain, cleanup);
    if (realFaces.length === 0) return null;
    const faces = realFaces.map((f: any) => faceSig(oc, f, cleanup));
    const box = new oc.Bnd_Box_1();
    cleanup.push(box);
    oc.BRepBndLib.Add(plain, box, false);
    const mn = box.CornerMin();
    cleanup.push(mn);
    const mx = box.CornerMax();
    cleanup.push(mx);
    const diagonal = Math.max(Math.hypot(mx.X() - mn.X(), mx.Y() - mn.Y(), mx.Z() - mn.Z()), 1e-6);

    const app = new oc.TDocStd_Application();
    cleanup.push(app);
    const docHandle = new oc.Handle_TDocStd_Document_1();
    cleanup.push(docHandle);
    app.NewDocument(new oc.TCollection_ExtendedString_2("XmlXCAF", true), docHandle);
    const doc = docHandle.get();
    if (!doc) return null;
    const reader = new oc.STEPCAFControl_Reader_1();
    cleanup.push(reader);
    reader.SetColorMode(true);
    if (reader.ReadFile(tmpName).value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone.value) return null;
    if (!reader.Transfer_1(docHandle)) return null;

    const colorTool = oc.XCAFDoc_DocumentTool.ColorTool(doc.Main());
    cleanup.push(colorTool);
    const root = oc.XCAFDoc_DocumentTool.ShapesLabel(doc.Main());
    cleanup.push(root);

    const faceLevel: ColouredShapeSig[] = [];
    const bodyLevel: Array<{ rgb: number; faces: FaceSig[] }> = [];
    let colouredLabels = 0;
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE.value;

    const colourOf = (label: any): number | null => {
      for (const kind of [oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf, oc.XCAFDoc_ColorType.XCAFDoc_ColorGen]) {
        const col = new oc.Quantity_Color_1();
        cleanup.push(col);
        if (colorTool.get().GetColor_4(label, kind, col)) return toHex(col.Red(), col.Green(), col.Blue());
      }
      return null;
    };

    walkXcafPlacement(oc, cleanup, root, ({ label, referred, positioned }) => {
      // An occurrence's own colour overrides its referred template label's.
      let rgb = colourOf(label);
      let templateRgb: number | null = null;
      if (referred) templateRgb = colourOf(referred);
      if (rgb !== null) colouredLabels++;
      else if (templateRgb !== null) { rgb = templateRgb; colouredLabels++; }
      if (rgb === null) return;
      try {
        if (!positioned.IsNull()) {
          if (positioned.ShapeType().value === FACE) {
            const face = oc.TopoDS.Face_1(positioned);
            cleanup.push(face);
            faceLevel.push({ ...faceSig(oc, face, cleanup), rgb });
          } else {
            bodyLevel.push({ rgb, faces: facesOf(oc, positioned, cleanup).map((f) => faceSig(oc, f, cleanup)) });
          }
        }
      } catch {
        /* a label with no shape: its colour has nothing to apply to */
      }
    });

    const { colours, unmatched } = matchFaceColours(faces, faceLevel, bodyLevel, diagonal);
    return { colours, colouredLabels, unmatched };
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
 * Kernel entry point (`DocumentPipeline.readStepFaceColours`): stages the STEP
 * bytes on a ≤10-char MEMFS path, reads, and always unlinks. `null` when the
 * file has no usable XCAF document; an OCCT abort resets the singleton.
 */
export async function readStepFaceColoursForBytes(extensionPath: string, bytes: Uint8Array): Promise<FaceColourReport | null> {
  const oc = await getOcct(extensionPath);
  const tmp = "/xc.step";
  oc.FS.writeFile(tmp, bytes.slice());
  try {
    return readStepFaceColours(oc, tmp);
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
