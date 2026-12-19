/**
 * Roadmap 2.4 increment 1 — end-to-end check of `readStepFaceColoursForBytes`.
 *  1. Authored: a 10x20x30 box coloured red as a whole, written through the shipped XCAF writer path
 *     (Perform_2) -> every one of its 6 faces must come back 0xff0000.
 *  2. NIST AP242 CTC-01 via the PMI_FILE env var (e.g. examples/STP/nist-ctc-01-ap242.stp): faces get the surface colour; the
 *     matched/unmatched split is reported, never asserted beyond "some matched".
 * Run: npm run probe -- scripts/probe/examples/step-face-colours.ts --run   (JSON on stderr)
 */
import * as fs from "fs";
import { getOcct } from "../../../src/occtService";
import { readStepFaceColoursForBytes } from "../../../src/xcafColours";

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

  if (process.env.PMI_FILE) {
    const t1 = Date.now();
    const n = await readStepFaceColoursForBytes(process.cwd(), new Uint8Array(fs.readFileSync(process.env.PMI_FILE)));
    const distinct = new Map<number, number>();
    for (const c of n?.colours ?? []) distinct.set(c.rgb, (distinct.get(c.rgb) ?? 0) + 1);
    out({ nist: n && { coloured: n.colours.length, colouredLabels: n.colouredLabels, unmatched: n.unmatched, distinct: [...distinct.entries()].map(([k, v]) => [k.toString(16), v]) }, ms: Date.now() - t1 });
  }
}
main().then(() => process.exit(process.exitCode ?? 0), (e) => { console.error("fatal", e?.message ?? e); process.exit(1); });
