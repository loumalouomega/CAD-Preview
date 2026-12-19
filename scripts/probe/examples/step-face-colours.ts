/**
 * Roadmap 2.4 increment 1 — end-to-end check of `readStepFaceColoursForBytes`.
 *  1. Authored: a 10x20x30 box coloured red as a whole, written through the shipped XCAF writer path
 *     (Perform_2) -> every one of its 6 faces must come back 0xff0000.
 *  2. NIST AP242 CTC-01 via the PMI_FILE env var (e.g. examples/STP/nist-ctc-01-ap242.stp): faces get the surface colour; the
 *     matched/unmatched split is reported, never asserted beyond "some matched".
 * Run: npm run probe -- scripts/probe/examples/step-face-colours.ts --run   (JSON on stderr)
 */
import * as fs from "fs";
import { collectSolids } from "../../../src/occtOperations";
import { getOcct } from "../../../src/occtService";
import { readStepFaceColoursForBytes } from "../../../src/xcafColours";
import { buildXcafDocumentForExport, writeXcafStep } from "../../../src/xcafWrite";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));

async function main(): Promise<void> {
  const oc: any = await getOcct(process.cwd());
  const cleanup: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const app = keep(new oc.TDocStd_Application());
  const dh = keep(new oc.Handle_TDocStd_Document_1());
  app.NewDocument(keep(new oc.TCollection_ExtendedString_2("XmlXCAF", true)), dh);
  const main = dh.get().Main();
  const st = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main));
  const box = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Pnt_3(10, 20, 30)))).Shape());
  const label = keep(st.get().AddShape(box, false, true));
  keep(oc.XCAFDoc_DocumentTool.ColorTool(main)).get().SetColor_2(label, keep(new oc.Quantity_Color_3(1, 0, 0, oc.Quantity_TypeOfColor.Quantity_TOC_RGB)), oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
  const w = keep(new oc.STEPCAFControl_Writer_1());
  w.SetColorMode(true);
  if (!w.Perform_2(dh, "/ac.stp")) throw new Error("write failed");
  const bytes = new Uint8Array(oc.FS.readFile("/ac.stp"));
  oc.FS.unlink("/ac.stp");
  for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* ignore */ } }

  const t0 = Date.now();
  const r = await readStepFaceColoursForBytes(process.cwd(), bytes);
  out({ authoredBox: r && { colours: r.colours, colouredLabels: r.colouredLabels, unmatched: r.unmatched }, ms: Date.now() - t0 });
  const ok = !!r && r.colours.length === 6 && r.colours.every((c) => c.rgb === 0xff0000);
  out({ authoredAllSixRed: ok });
  if (!ok) process.exitCode = 1;

  // 1b. Shipped write path: buildXcafDocumentForExport + writeXcafStep with a
  // two-solid compound, Parts coloured red and blue -> each solid's 6 faces
  // round-trip through readStepFaceColoursForBytes with its Part colour.
  {
    const c2: Array<{ delete(): void }> = [];
    const k2 = <T extends { delete(): void }>(h: T): T => { c2.push(h); return h; };
    const doc2 = k2(new oc.TDocStd_Application());
    const dh2 = k2(new oc.Handle_TDocStd_Document_1());
    doc2.NewDocument(k2(new oc.TCollection_ExtendedString_2("XmlXCAF", true)), dh2);
    const box1 = k2(k2(new oc.BRepPrimAPI_MakeBox_3(k2(new oc.gp_Pnt_3(0, 0, 0)), k2(new oc.gp_Pnt_3(10, 10, 10)))).Shape());
    const box2 = k2(k2(new oc.BRepPrimAPI_MakeBox_3(k2(new oc.gp_Pnt_3(20, 0, 0)), k2(new oc.gp_Pnt_3(25, 5, 5)))).Shape());
    const builder = k2(new oc.BRep_Builder());
    const compound = k2(new oc.TopoDS_Compound());
    builder.MakeCompound(compound);
    builder.Add(compound, box1);
    builder.Add(compound, box2);
    const partA = { name: "RedBox", color: "#ff0000", volumes: ["solid-0"], surfaces: [], lines: [], points: [] };
    const partB = { name: "BlueBox", color: "#0000ff", volumes: ["solid-1"], surfaces: [], lines: [], points: [] };
    const exported = buildXcafDocumentForExport(oc, compound, [partA, partB], c2);
    if (!exported) throw new Error("buildXcafDocumentForExport returned null");
    writeXcafStep(oc, exported, "/wc.stp", c2);
    const written = new Uint8Array(oc.FS.readFile("/wc.stp"));
    const rr = await readStepFaceColoursForBytes(process.cwd(), written);
    const red = (rr?.colours ?? []).filter((c) => c.rgb === 0xff0000).length;
    const blue = (rr?.colours ?? []).filter((c) => c.rgb === 0x0000ff).length;
    const okWrite = red === 6 && blue === 6 && rr?.unmatched === 0;
    out({ authoredPartColours: { red, blue, unmatched: rr?.unmatched, colouredLabels: rr?.colouredLabels, solids: collectSolids(oc, compound, c2).length } });
    out({ authoredPartColoursOk: okWrite });
    if (!okWrite) process.exitCode = 1;
    oc.FS.unlink("/wc.stp");
    for (let i = c2.length - 1; i >= 0; i--) { try { c2[i].delete(); } catch { /* ignore */ } }
  }

  if (process.env.PMI_FILE) {
    const t1 = Date.now();
    const n = await readStepFaceColoursForBytes(process.cwd(), new Uint8Array(fs.readFileSync(process.env.PMI_FILE)));
    const distinct = new Map<number, number>();
    for (const c of n?.colours ?? []) distinct.set(c.rgb, (distinct.get(c.rgb) ?? 0) + 1);
    out({ nist: n && { coloured: n.colours.length, colouredLabels: n.colouredLabels, unmatched: n.unmatched, distinct: [...distinct.entries()].map(([k, v]) => [k.toString(16), v]) }, ms: Date.now() - t1 });
  }
}
main().then(() => process.exit(process.exitCode ?? 0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
