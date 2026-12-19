/**
 * Roadmap 3.6 probe — read PMI, layers, materials and colours from STEP via XCAF.
 *
 * The committed fixture is `examples/STP/nist-ctc-01-ap242.stp` (also usable
 * via `PMI_FILE`); this probe still AUTHORS a minimal PMI document through the
 * same XCAF writer path `xcafWrite.ts` ships (single-file `Perform_2`), then
 * reads it back with `STEPCAFControl_Reader` — the write side proves what the
 * file holds, the read side is the question. Every feature is isolated in try/catch so a
 * dead binding in one family cannot hide a working one.
 *
 * Run: npm run probe -- scripts/probe/examples/occt-step-pmi.ts --run
 * Facts are JSON on stderr. Exit 0 means the probe completed, not that it passed.
 */
import { getOcct, wrapOcctFault } from "../../../src/occtService";
import { kernelVersions } from "../../../src/kernelVersions";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;

function attempt<T>(label: string, f: () => T): T | undefined {
  try {
    const r = f();
    out({ step: label, ok: true });
    return r;
  } catch (e) {
    out({ step: label, ok: false, error: typeof e === "number" ? `raw OCCT exception ${e}` : trunc(e) });
    return undefined;
  }
}

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  out({ versions: kernelVersions() });
  const cleanup: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const path = "/pmi.stp";
  try {
    // ---------------------------------------------------------------- author
    const app = keep(new oc.TDocStd_Application());
    const docHandle = keep(new oc.Handle_TDocStd_Document_1());
    app.NewDocument(keep(new oc.TCollection_ExtendedString_2("XmlXCAF", true)), docHandle);
    const doc = docHandle.get();
    const main = doc.Main();
    const shapeTool = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main).get ? oc.XCAFDoc_DocumentTool.ShapeTool(main) : oc.XCAFDoc_DocumentTool.ShapeTool(main));
    const box = keep(keep(new oc.BRepPrimAPI_MakeBox_3(keep(new oc.gp_Pnt_3(0, 0, 0)), keep(new oc.gp_Pnt_3(10, 20, 30)))).Shape());
    const shapeLabel = keep(shapeTool.get().AddShape(box, false, true));

    // colour (Quantity_Color RGB, surface kind) — the previously "dead" family
    attempt("author:colour", () => {
      const ct = keep(oc.XCAFDoc_DocumentTool.ColorTool(main));
      const col = keep(new oc.Quantity_Color_3(1, 0, 0, oc.Quantity_TypeOfColor.Quantity_TOC_RGB));
      ct.get().SetColor_2(shapeLabel, col, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
    });
    // layer: AddLayer(name) -> label, then attach the layer label to the shape label
    attempt("author:layer", () => {
      const lt = keep(oc.XCAFDoc_DocumentTool.LayerTool(main));
      const layerLabel = keep(lt.get().AddLayer(keep(new oc.TCollection_ExtendedString_2("LAYER_A", true))));
      const tries: Array<[string, () => unknown]> = [
        ["SetLayer_1(shape,layer,true)", () => lt.get().SetLayer_1(shapeLabel, layerLabel, true)],
        ["SetLayer_2(shape,layer,true)", () => lt.get().SetLayer_2(shapeLabel, layerLabel, true)],
      ];
      for (const [l, f] of tries) { try { f(); out({ layerAttach: l, ok: true }); return; } catch (e) { out({ layerAttach: l, ok: false, error: trunc(e) }); } }
      throw new Error("no layer attach overload worked");
    });
    // material
    attempt("author:material", () => {
      const mt = keep(oc.XCAFDoc_DocumentTool.MaterialTool(main));
      const h = (s: string) => keep(new oc.Handle_TCollection_HAsciiString_2(keep(new oc.TCollection_HAsciiString_2(s))));
      const lbl = keep(mt.get().AddMaterial(h("Steel"), h("structural"), 7.85, h("g/cm3"), h("DENSITY")));
      mt.get().SetMaterial_1(shapeLabel, lbl);
    });
    // dimension (PMI): Set(label) -> handle; SetObject(handle<DimensionObject>)
    attempt("author:dimension", () => {
      const dt = keep(oc.XCAFDoc_DocumentTool.DimTolTool(main));
      const dimLabel = keep(dt.get().AddDimension());
      const dimH = keep(oc.XCAFDoc_Dimension.Set(dimLabel));
      const obj = keep(new oc.XCAFDimTolObjects_DimensionObject_1());
      obj.SetValue(12.5);
      obj.SetType(oc.XCAFDimTolObjects_DimensionType.XCAFDimTolObjects_DimensionType_Location_LinearDistance);
      const objH = keep(new oc.Handle_XCAFDimTolObjects_DimensionObject_2(obj));
      dimH.get().SetObject(objH);
      const dtries: Array<[string, () => unknown]> = [
        ["SetDimension_3(first,dim)", () => dt.get().SetDimension_3(shapeLabel, dimLabel)],
        ["SetDimension_2(first,second,dim)", () => dt.get().SetDimension_2(shapeLabel, shapeLabel, dimLabel)],
      ];
      for (const [l, f] of dtries) { try { f(); out({ dimAttach: l, ok: true }); break; } catch (e) { out({ dimAttach: l, ok: false, error: trunc(e) }); } }
    });

    // AP242 schema so PMI entities are emitted (AP214 has no DIMENSIONAL_SIZE)
    attempt("author:ap242", () => {
      try { oc.STEPControl_Controller?.Init?.(); out({ controllerInit: true }); } catch (e) { out({ controllerInit: trunc(e) }); }
      try { oc.STEPCAFControl_Controller?.Init?.(); out({ cafControllerInit: true }); } catch (e) { out({ cafControllerInit: trunc(e) }); }
      for (const [label, f] of [
        ["SetCVal AP242DIS", () => oc.Interface_Static.SetCVal("write.step.schema", "AP242DIS")],
        ["SetCVal AP242", () => oc.Interface_Static.SetCVal("write.step.schema", "AP242")],
        ["SetIVal 5", () => oc.Interface_Static.SetIVal("write.step.schema", 5)],
        ["IsPresent", () => oc.Interface_Static.IsPresent("write.step.schema")],
        ["IVal", () => oc.Interface_Static.IVal("write.step.schema")],
      ] as Array<[string, () => unknown]>) {
        try { out({ schemaTry: label, result: f() }); } catch (e) { out({ schemaTry: label, error: trunc(e) }); }
      }
    });
    // write: single-file Perform_2 (multi-file mode writes no geometry)
    const wrote = attempt("write", () => {
      const w = keep(new oc.STEPCAFControl_Writer_1());
      w.SetColorMode(true); w.SetNameMode(true); w.SetLayerMode(true);
      w.SetPropsMode(true); w.SetDimTolMode(true); w.SetMaterialMode(true);
      return w.Perform_2(docHandle, path) as boolean;
    });
    const ext = process.env.PMI_FILE;
    if (ext) {
      const fsx = await import("fs");
      oc.FS.writeFile(path, new Uint8Array(fsx.readFileSync(ext)));
      out({ externalFile: ext });
    }
    const text: string = (wrote || ext) ? Buffer.from(oc.FS.readFile(path)).toString("latin1") : "";
    const count = (re: RegExp): number => (text.match(re) ?? []).length;
    out({
      fileEntities: {
        bytes: text.length,
        COLOUR_RGB: count(/COLOUR_RGB/g),
        STYLED_ITEM: count(/STYLED_ITEM/g),
        PRESENTATION_LAYER_ASSIGNMENT: count(/PRESENTATION_LAYER_ASSIGNMENT/g),
        MATERIAL: count(/MATERIAL_DESIGNATION|PROPERTY_DEFINITION\('material/g),
        DIMENSION: count(/DIMENSIONAL_SIZE|DIMENSIONAL_LOCATION/g),
        GEOMETRIC_TOLERANCE: count(/GEOMETRIC_TOLERANCE/g),
        schema: (text.match(/FILE_SCHEMA\(\('([^']*)'/) ?? [])[1] ?? null,
      },
    });

    // ------------------------------------------------------------------ read
    const rdoc = keep(new oc.Handle_TDocStd_Document_1());
    app.NewDocument(keep(new oc.TCollection_ExtendedString_2("XmlXCAF", true)), rdoc);
    const reader = keep(new oc.STEPCAFControl_Reader_1());
    reader.SetColorMode(true); reader.SetNameMode(true); reader.SetLayerMode(true);
    reader.SetPropsMode(true); reader.SetDimTolMode?.(true); reader.SetMatMode?.(true);
    const rr = reader.ReadFile(path);
    out({ readFile: rr.value });
    attempt("read:transfer", () => reader.Transfer_1(rdoc));
    const rmain = rdoc.get().Main();

    // TDF_LabelSequence is unbound: walk each tool's label tree with TDF_ChildIterator.
    const children = (lbl: Oc): Oc[] => {
      const out2: Oc[] = [];
      const it = keep(new oc.TDF_ChildIterator_2(lbl, false));
      for (; it.More(); it.Next()) out2.push(keep(it.Value()));
      return out2;
    };
    attempt("read:dimensions", () => {
      const root = keep(oc.XCAFDoc_DocumentTool.DGTsLabel(rmain));
      const kids = children(root);
      out({ dgtChildren: kids.length });
      for (const k of kids) {
        const dimAttr = keep(new oc.Handle_TDF_Attribute_1());
        const found = k.FindAttribute_1(oc.XCAFDoc_Dimension.GetID(), dimAttr);
        if (!found) { out({ dgtChild: "not-a-dimension" }); continue; }
        const dimObj = dimAttr.get();
        out({ downcastType: dimObj?.constructor?.name, hasGetObject: typeof dimObj?.GetObject });
        const o = keep(dimObj.GetObject());
        out({ dimension: true, value: o.get().GetValue(), type: o.get().GetType().value });
      }
    });
    const extToString = (ext: Oc): string => {
      let r = "";
      const n: number = ext.Length();
      for (let i = 1; i <= n; i++) r += String.fromCharCode(ext.Value(i));
      return r;
    };
    attempt("read:layers", () => {
      const root = keep(oc.XCAFDoc_DocumentTool.LayersLabel(rmain));
      const kids = children(root);
      out({ layerChildren: kids.length });
      for (const k of kids) {
        const nameAttr = keep(new oc.Handle_TDF_Attribute_1());
        const has = k.FindAttribute_1(oc.TDataStd_Name.GetID(), nameAttr);
        if (!has) { out({ layerName: "no TDataStd_Name" }); continue; }
        const nm = nameAttr.get();
        out({ nameType: nm?.constructor?.name, hasGet: typeof nm?.Get });
        const ext = keep(nm.Get());
        const conv: Array<[string, () => string]> = [
          ...Array.from({ length: 14 }, (_, n): [string, () => string] => [`AsciiString_${n + 1}(ext)`, () => { const a = keep(new (oc as Oc)[`TCollection_AsciiString_${n + 1}`](ext)); let r = ""; for (let i = 1; i <= a.Length(); i++) r += String.fromCharCode(a.Value(i)); return r; }]),
          ...Array.from({ length: 14 }, (_, n): [string, () => string] => [`AsciiString_${n + 1}(ext,63)`, () => { const a = keep(new (oc as Oc)[`TCollection_AsciiString_${n + 1}`](ext, 63)); let r = ""; for (let i = 1; i <= a.Length(); i++) r += String.fromCharCode(a.Value(i)); return r; }]),
          ["HExtendedString->HAscii", () => { const h = keep(new oc.TCollection_HExtendedString_4(ext)); const a = keep(h.String?.() ?? h); return typeof a.Length === "function" ? String(a.Length()) : "no Length"; }],
        ];
        for (const [l, f] of conv) { try { out({ layerNameVia: l, value: f() }); } catch (e) { out({ layerNameVia: l, error: trunc(e) }); } }
      }
    });
    attempt("read:materials", () => {
      const root = keep(oc.XCAFDoc_DocumentTool.MaterialsLabel(rmain));
      const kids = children(root);
      out({ materialChildren: kids.length });
      const mt = keep(oc.XCAFDoc_DocumentTool.MaterialTool(rmain));
      void mt;
      for (const k of kids) {
        const mat = keep(new oc.Handle_TDF_Attribute_1());
        const found = k.FindAttribute_1(oc.XCAFDoc_Material.GetID(), mat);
        out({ materialAttr: found });
        if (found) {
          const m = mat.get();
          out({ downcastType: m?.constructor?.name, hasGetDensity: typeof m?.GetDensity });
          const r: Record<string, unknown> = {};
          for (const f of ["GetDensity", "GetName", "GetDescription", "GetDensName", "GetDensValType"]) {
            try {
              const v = m[f]();
              r[f] = typeof v === "number" ? v : (v?.get?.()?.ToCString?.() ?? v?.ToCString?.() ?? typeof v);
            } catch (e) { r[f] = `ERR ${trunc(e)}`; }
          }
          try {
            const hn = m.GetName();
            const g = hn.get();
            let nm = "";
            for (let i = 1; i <= g.Length(); i++) nm += String.fromCharCode(g.Value(i));
            r["GetName(loop)"] = nm;
          } catch (e) { r["GetName(loop)"] = `ERR ${trunc(e)}`; }
          out({ material: r });
        }
      }
      // numeric density of the shape's material through the static helper
      const root2 = keep(oc.XCAFDoc_DocumentTool.ShapesLabel(rmain));
      for (const sk of children(root2)) {
        try { out({ densityForShape: oc.XCAFDoc_MaterialTool.GetDensityForShape(sk) }); } catch (e) { out({ densityForShape: `ERR ${trunc(e)}` }); }
      }
    });

    // Recursive DGT survey: classify every label under DGTsLabel by attribute (Dimension / Datum / Name).
    attempt("read:dgtSurvey", () => {
      const t0 = Date.now();
      const root = keep(oc.XCAFDoc_DocumentTool.DGTsLabel(rmain));
      const tally: Record<string, number> = { labels: 0, dimension: 0, datum: 0, named: 0 };
      const dims: Array<Record<string, unknown>> = [];
      const datums: string[] = [];
      let continue_ = false; void continue_;
      const walk = (lbl: Oc, depth: number): void => {
        tally.labels++;
        const da = keep(new oc.Handle_TDF_Attribute_1());
        if (lbl.FindAttribute_1(oc.XCAFDoc_Dimension.GetID(), da)) {
          tally.dimension++;
          try {
            const o = keep(da.get().GetObject());
            const g = o.get();
            const d: Record<string, unknown> = { value: g.GetValue(), type: g.GetType().value };
            try { d.upper = g.GetUpperTolValue(); d.lower = g.GetLowerTolValue(); } catch { /* optional */ }
            try { d.hasPlusMinus = g.IsDimWithPlusMinusTolerance(); } catch { /* optional */ }
            dims.push(d);
          } catch (e) { dims.push({ error: trunc(e) }); }
        }
        const dat = keep(new oc.Handle_TDF_Attribute_1());
        if (lbl.FindAttribute_1(oc.XCAFDoc_Datum.GetID(), dat)) {
          tally.datum++;
          try {
            const dd = dat.get();
            const asStr = (h: Oc): string => { const g = h.get(); let r = ""; for (let i = 1; i <= g.Length(); i++) r += String.fromCharCode(g.Value(i)); return r; };
            try {
              const dob = keep(dd.GetObject());
              const og = dob.get();
              const nm = og.GetName?.();
              datums.push(`object:${typeof og.GetName}|name=${nm?.get ? asStr(nm) : String(nm?.constructor?.name)}`);
              continue_ = true;
            } catch (e2) { datums.push(`objectERR ${trunc(e2)}`); }
            datums.push(`name=${dd.GetName().IsNull() ? "<null>" : asStr(dd.GetName())}|id=${dd.GetIdentification().IsNull() ? "<null>" : asStr(dd.GetIdentification())}`);
          } catch (e) { datums.push(`ERR ${trunc(e)}`); }
        }
        try {
          const dtool = keep(oc.XCAFDoc_DocumentTool.DimTolTool(rmain)).get();
          if (dtool.IsGeomTolerance(lbl)) tally.geomToleranceLabels = (tally.geomToleranceLabels ?? 0) + 1;
          if (dtool.IsDimension(lbl)) tally.isDimension = (tally.isDimension ?? 0) + 1;
          if (dtool.IsDatum(lbl)) tally.isDatum = (tally.isDatum ?? 0) + 1;
        } catch (e) { tally.predicateError = 1; void e; }
        if (depth < 5) for (const c of children(lbl)) walk(c, depth + 1);
      };
      walk(root, 0);
      out({ dgtTally: tally, dims, datums, ms: Date.now() - t0 });
    });
    // Colour sweep over every shape label (components, sub-shapes)
    attempt("read:colourSweep", () => {
      const t0 = Date.now();
      const ct = keep(oc.XCAFDoc_DocumentTool.ColorTool(rmain));
      const root = keep(oc.XCAFDoc_DocumentTool.ShapesLabel(rmain));
      let labels = 0, hits = 0;
      const seen = new Map<string, number>();
      const walk = (lbl: Oc, depth: number): void => {
        labels++;
        for (const kind of [oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf, oc.XCAFDoc_ColorType.XCAFDoc_ColorGen, oc.XCAFDoc_ColorType.XCAFDoc_ColorCurv]) {
          const col = keep(new oc.Quantity_Color_1());
          if (ct.get().GetColor_4(lbl, kind, col)) {
            hits++;
            const key = [col.Red(), col.Green(), col.Blue()].map((v: number) => v.toFixed(3)).join(",") + `@${kind.value}`;
            seen.set(key, (seen.get(key) ?? 0) + 1);
          }
        }
        if (depth < 8) for (const c of children(lbl)) walk(c, depth + 1);
      };
      walk(root, 0);
      out({ colourSweep: { labels, hits, distinct: [...seen.entries()].slice(0, 12) }, ms: Date.now() - t0 });
    });
    // style colour through the document explorer
    attempt("read:explorerColour", () => {
      const tries: Array<[string, () => Oc]> = [
        ["ctor_2(doc,0)", () => new oc.XCAFPrs_DocumentExplorer_2(rdoc, 0)],
        ["ctor_2(doc,0,style)", () => new oc.XCAFPrs_DocumentExplorer_2(rdoc, 0, keep(new oc.XCAFPrs_Style()))],
        ["ctor_3(doc,root,0,style)", () => new oc.XCAFPrs_DocumentExplorer_3(rdoc, keep(oc.XCAFDoc_DocumentTool.ShapesLabel(rmain)), 0, keep(new oc.XCAFPrs_Style()))],
      ];
      let ex: Oc;
      for (const [label, make] of tries) {
        try { ex = keep(make()); out({ explorerCtor: label, ok: true }); break; } catch (e) { out({ explorerCtor: label, ok: false, error: trunc(e) }); }
      }
      if (!ex) throw new Error("no explorer constructor worked");
      let n = 0;
      for (; ex.More(); ex.Next()) {
        n++;
        const node = ex.Current_1();
        const st = node.Style;
        const has = st?.IsSetColorSurf?.() ?? null;
        let rgb: number[] | null = null;
        if (has) { const c = st.GetColorSurfRGBA(); const q = c.GetRGB(); rgb = [q.Red(), q.Green(), q.Blue()]; }
        out({ node: n, depth: ex.CurrentDepth(), hasColour: has, rgb });
        if (n > 20) break;
      }
      out({ explorerNodes: n });
    });
    // ColorTool getter (the recorded-dead route) for comparison
    attempt("read:colorToolGetter", () => {
      const ct = keep(oc.XCAFDoc_DocumentTool.ColorTool(rmain));
      const root = keep(oc.XCAFDoc_DocumentTool.ShapesLabel(rmain));
      const kids = children(root);
      for (const k of kids) {
        const col = keep(new oc.Quantity_Color_1());
        const ok = ct.get().GetColor_4(k, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf, col);
        out({ getterOk: ok, rgb: ok ? [col.Red(), col.Green(), col.Blue()] : null });
      }
    });
    out({ done: true });
  } catch (e) {
    throw wrapOcctFault(e);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* ignore */ } }
    try { oc.FS.unlink(path); } catch { /* ignore */ }
  }
}

main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
