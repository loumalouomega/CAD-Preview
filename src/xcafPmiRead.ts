import { getOcct, wrapOcctFault } from "./occtService";
import type { PmiDimensionFact, XcafPmiReport } from "./xcafPmi";

/**
 * Kernel reader for STEP PMI facts (roadmap "Read PMI, layers, materials and
 * colours from STEP", PMI increment) — see `xcafPmi.ts` for the pure half and
 * the verified read shapes. `STEPCAFControl_Reader` with DimTol mode on, then
 * a recursive `DGTsLabel` walk (`TDF_LabelSequence` is unbound, so every
 * `Get*Labels(seq)` getter is dead): per label, dimension attribute →
 * DimensionObject getters, datum attribute → datum-object name, and
 * `DimTolTool.IsGeomTolerance(label)` for the geometric-tolerance count whose
 * values this binding cannot read at all.
 */

type Cleanup = Array<{ delete(): void }>;

/** Hard cap on DGT labels walked in one document (survey sanity bound). */
const MAX_WALKED_LABELS = 20000;

/**
 * Reads PMI facts from the XCAF document at `tmpName` (a ≤10-char MEMFS path
 * the caller owns). Best effort: returns `null` when the XCAF document cannot
 * be opened; a document with no DGT labels returns an empty report.
 */
export function readStepPmiFacts(oc: any, tmpName: string): XcafPmiReport | null {
  const cleanup: Cleanup = [];
  try {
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
    reader.SetPropsMode(true);
    try { reader.SetDimTolMode?.(true); } catch { /* guarded like the probe; facts read either way when present */ }
    if (reader.ReadFile(tmpName).value !== oc.IFSelect_ReturnStatus.IFSelect_RetDone.value) return null;
    if (!reader.Transfer_1(docHandle)) return null;
    const rmain = doc.Main();
    if (!rmain) return null;

    const dimTolToolH = oc.XCAFDoc_DocumentTool.DimTolTool(rmain);
    cleanup.push(dimTolToolH);
    const dimTolTool = dimTolToolH.get ? dimTolToolH.get() : dimTolToolH;

    // Reverse enum map (value -> member name) for dimension type labels.
    const typeNames = new Map<number, string>();
    try {
      const enumObj = oc.XCAFDimTolObjects_DimensionType;
      if (enumObj) {
        for (const key of Object.keys(enumObj)) {
          if (!/^XCAFDimTolObjects_DimensionType_/.test(key)) continue;
          try {
            const v = enumObj[key]?.value;
            if (typeof v === "number") typeNames.set(v, key.slice("XCAFDimTolObjects_DimensionType_".length));
          } catch { /* one bad member must not lose the rest */ }
        }
      }
    } catch { /* type names are decoration; values still report raw */ }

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
    const hasciStr = (handle: any): string | undefined => {
      try {
        const hs = handle?.get ? handle.get() : handle;
        if (!hs || typeof hs.Length !== "function") return undefined;
        if (typeof hs.IsNull === "function" && hs.IsNull()) return undefined;
        let s = "";
        for (let i = 1; i <= hs.Length(); i++) s += String.fromCharCode(hs.Value(i));
        return s;
      } catch {
        return undefined;
      }
    };
    const findAttr = (label: any, cls: any): any | null => {
      try {
        const a = new oc.Handle_TDF_Attribute_1();
        cleanup.push(a);
        return label.FindAttribute_1(cls.GetID(), a) ? a.get() : null;
      } catch {
        return null;
      }
    };

    const dimensions: PmiDimensionFact[] = [];
    const datums: string[] = [];
    let datumCount = 0;
    let geometricToleranceCount = 0;
    let labelsWalked = 0;

    const walk = (label: any, depth: number): void => {
      if (++labelsWalked > MAX_WALKED_LABELS) return;
      try {
        if (dimTolTool.IsGeomTolerance?.(label)) geometricToleranceCount++;
      } catch { /* classification is best-effort per label */ }

      const dimAttr = findAttr(label, oc.XCAFDoc_Dimension);
      if (dimAttr) {
        try {
          const objH = dimAttr.GetObject();
          cleanup.push(objH);
          const g = objH.get();
          const fact: PmiDimensionFact = {
            value: g.GetValue(),
            typeValue: g.GetType().value,
            plusMinus: false,
          };
          const typeName = typeNames.get(fact.typeValue);
          if (typeName !== undefined) fact.typeName = typeName;
          try { fact.upperTol = g.GetUpperTolValue(); } catch { /* optional */ }
          try { fact.lowerTol = g.GetLowerTolValue(); } catch { /* optional */ }
          try { fact.plusMinus = !!g.IsDimWithPlusMinusTolerance(); } catch { /* optional */ }
          if (Number.isFinite(fact.value) && Number.isFinite(fact.typeValue)) dimensions.push(fact);
        } catch { /* a malformed dimension contributes nothing, never throws */ }
      }

      const datumAttr = findAttr(label, oc.XCAFDoc_Datum);
      if (datumAttr) {
        datumCount++;
        try {
          const objH = datumAttr.GetObject();
          cleanup.push(objH);
          const g = objH.get();
          // Names come only through the datum OBJECT (probe 2026-12-12): the
          // attribute's own GetName/GetIdentification handles are null.
          const name = hasciStr(g.GetName?.());
          if (name) datums.push(name);
        } catch { /* unnamed datum: counted above, listed nowhere */ }
      }

      if (depth >= 8) return;
      for (const child of childrenOf(label)) walk(child, depth + 1);
    };
    const dgtRoot = oc.XCAFDoc_DocumentTool.DGTsLabel(rmain);
    cleanup.push(dgtRoot);
    if (dgtRoot) walk(dgtRoot, 0);

    return { dimensions, datums, datumCount, geometricToleranceCount, labelsWalked };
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
 * Kernel entry point (`Pipeline.readStepPmiFacts`): stages the STEP bytes on a
 * ≤10-char MEMFS path, reads, and always unlinks. `null` when the file has no
 * usable XCAF document; an OCCT abort resets the singleton.
 */
export async function readStepPmiFactsForBytes(extensionPath: string, bytes: Uint8Array): Promise<XcafPmiReport | null> {
  const oc = await getOcct(extensionPath);
  const tmp = "/xp.step";
  oc.FS.writeFile(tmp, bytes.slice());
  try {
    return readStepPmiFacts(oc, tmp);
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
