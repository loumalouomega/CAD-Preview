/**
 * Placed-assembly XCAF read/write probe (2026-12-19) — authoring route for
 * `examples/STP/placed-assembly.stp` and live verification that the readers
 * accumulate ancestor placements.
 *
 * Authors a nested assembly: template A (10x20x30 box, red, layer "Structure",
 * Steel 7.85) sits inside a subassembly at component x=30, the subassembly is
 * placed at z=100 inside the top assembly, and template B (5x5x5 box, green,
 * layer "Panels", Aluminium 2.7) sits at the origin at the top level. Writing
 * through single-file `STEPCAFControl_Writer_1.Perform_2` and reading back:
 * - `readStepFaceColoursForBytes`: faces 0-5 red (box A world 30..40, 0..20,
 *   100..130), faces 6-11 green (box B at origin), 0 unmatched;
 * - `readStepLayerFactsForBytes`: solid-0 Structure/Steel 7.85, solid-1
 *   Panels/Aluminium 2.7, 0 unmatched shapes.
 * Both would have reported unmatched/blank for box A before placement-aware
 * traversal (`src/xcafPlacement.ts`).
 *
 * Run: npm run probe -- scripts/probe/examples/occt-placed-assembly.ts --run
 * Writes scripts/probe/scratch/placed-assembly.stp (the committed fixture was
 * copied from an earlier run of this probe).
 */
import * as fs from "node:fs";
import { getOcct } from "../../../src/occtService";
import { readStepFaceColoursForBytes } from "../../../src/xcafColours";
import { readStepLayerFactsForBytes } from "../../../src/xcafLayerRead";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));

async function main() {
  const oc: any = await getOcct(process.cwd());
  const cleanup: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const app = keep(new oc.TDocStd_Application());
  const dh = keep(new oc.Handle_TDocStd_Document_1());
  app.NewDocument(keep(new oc.TCollection_ExtendedString_2("XmlXCAF", true)), dh);
  const main = dh.get().Main();
  const stH = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main));
  const st = stH.get ? stH.get() : stH;
  const boxA = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Pnt_3(10, 20, 30)))).Shape());
  const boxB = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Pnt_3(5, 5, 5)))).Shape());
  const la = keep(st.AddShape(boxA, false, true));
  const lb = keep(st.AddShape(boxB, false, true));
  const trA = keep(new oc.gp_Trsf_1());
  trA.SetTranslation_1(keep(new oc.gp_Vec_4(30, 0, 0)));
  const locA = keep(new oc.TopLoc_Location_2(trA));
  const trTop = keep(new oc.gp_Trsf_1());
  trTop.SetTranslation_1(keep(new oc.gp_Vec_4(0, 0, 100)));
  const locTop = keep(new oc.TopLoc_Location_2(trTop));
  const idLoc = keep(new oc.TopLoc_Location_1());
  const subAsm = keep(st.NewShape());
  keep(st.AddComponent_1(subAsm, la, locA));
  const topAsm = keep(st.NewShape());
  keep(st.AddComponent_1(topAsm, subAsm, locTop));
  keep(st.AddComponent_1(topAsm, lb, idLoc));
  st.UpdateAssemblies();

  const ct = keep(oc.XCAFDoc_DocumentTool.ColorTool(main)).get();
  const red = keep(new oc.Quantity_Color_3(1, 0, 0, oc.Quantity_TypeOfColor.Quantity_TOC_RGB));
  const green = keep(new oc.Quantity_Color_3(0, 1, 0, oc.Quantity_TypeOfColor.Quantity_TOC_RGB));
  ct.SetColor_2(la, red, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
  ct.SetColor_2(lb, green, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
  const lt = keep(oc.XCAFDoc_DocumentTool.LayerTool(main)).get();
  const layA = keep(lt.AddLayer(keep(new oc.TCollection_ExtendedString_2("Structure", true))));
  const layB = keep(lt.AddLayer(keep(new oc.TCollection_ExtendedString_2("Panels", true))));
  lt.SetLayer_1(la, layA, true);
  lt.SetLayer_1(lb, layB, true);
  const mt = keep(oc.XCAFDoc_DocumentTool.MaterialTool(main)).get();
  const h = (s: string) => keep(new oc.Handle_TCollection_HAsciiString_2(keep(new oc.TCollection_HAsciiString_2(s))));
  const steel = keep(mt.AddMaterial(h("Steel"), h("steel"), 7.85, h("g/cm3"), h("DENSITY")));
  const alu = keep(mt.AddMaterial(h("Aluminium"), h("alu"), 2.7, h("g/cm3"), h("DENSITY")));
  mt.SetMaterial_1(la, steel);
  mt.SetMaterial_1(lb, alu);

  const w = keep(new oc.STEPCAFControl_Writer_1());
  w.SetColorMode(true);
  w.SetNameMode(true);
  w.SetLayerMode(true);
  w.SetPropsMode(true);
  w.SetMaterialMode(true);
  const wrote = w.Perform_2(dh, "/ap.stp");
  out({ wrote });
  if (!wrote) throw new Error("STEP XCAF write failed");
  const bytes = new Uint8Array(oc.FS.readFile("/ap.stp"));
  fs.mkdirSync("scripts/probe/scratch", { recursive: true });
  fs.writeFileSync("scripts/probe/scratch/placed-assembly.stp", Buffer.from(bytes));
  for (let i = cleanup.length - 1; i >= 0; i--) try { cleanup[i].delete(); } catch { /* ignore */ }

  const cols = await readStepFaceColoursForBytes(process.cwd(), bytes);
  out({ colours: cols });
  const facts = await readStepLayerFactsForBytes(process.cwd(), bytes);
  out({ facts });
  const redFaces = (cols?.colours ?? []).filter((c) => c.rgb === 0xff0000).map((c) => c.faceId);
  const greenFaces = (cols?.colours ?? []).filter((c) => c.rgb === 0x00ff00).map((c) => c.faceId);
  const okColours =
    redFaces.join(",") === "face-0,face-1,face-2,face-3,face-4,face-5" &&
    greenFaces.join(",") === "face-6,face-7,face-8,face-9,face-10,face-11" &&
    cols?.unmatched === 0;
  const solids = facts?.solids ?? [];
  const okFacts =
    solids.length === 2 &&
    solids.some((s) => s.solidId === "solid-0" && s.layers.join(",") === "Structure" && Math.abs((s.densityGcm3 ?? 0) - 7.85) < 1e-9) &&
    solids.some((s) => s.solidId === "solid-1" && s.layers.join(",") === "Panels" && Math.abs((s.densityGcm3 ?? 0) -2.7) < 1e-9) &&
    facts?.unmatchedShapes === 0;
  out({ okColours, okFacts });
  if (!okColours || !okFacts) process.exitCode = 1;
  process.exit(process.exitCode ?? 0);
}
main().catch((e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
