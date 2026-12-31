import type { CsgColorGroup } from "./csgColorParts";
import { fcstdEntries, HISTORY_NOTE, isIdentityPlacement, readFcstd, type FcstdInstance, type Placement } from "./fcstd";
import type { TreeNode } from "./protocol";
import type { XcafAssemblyInfo, XcafLeafSignature } from "./xcafTree";
import { bboxCenter, collectSolids } from "./occtOperations";
import { volumePropertiesAdaptive } from "./brepGProp";

/**
 * Builds the visible model of a FreeCAD document with OCCT. `fcstd.ts` decides
 * which stored shapes to take and where they go.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Cleanup = Array<{ delete(): void }>;

/** Colour given to a Part whose object has none, or one per face. */
const NO_COLOR = "#cccccc";

function locationOf(oc: any, placement: Placement, cleanup: Cleanup): any {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  if (isIdentityPlacement(placement)) return keep(new oc.TopLoc_Location_1());
  const t = keep(new oc.gp_Trsf_1());
  t.SetValues(...placement);
  return keep(new oc.TopLoc_Location_2(t));
}

function readStored(oc: any, bytes: Uint8Array, cleanup: Cleanup): any {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const shape = keep(new oc.TopoDS_Shape());
  oc.FS.writeFile("/fc.brep", bytes);
  try {
    oc.BRepTools.Read_2(shape, "/fc.brep", keep(new oc.BRep_Builder()), keep(new oc.Handle_Message_ProgressIndicator_1()));
  } finally {
    oc.FS.unlink("/fc.brep");
  }
  return shape;
}

function hasFace(oc: any, shape: any, cleanup: Cleanup): boolean {
  const exp = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  cleanup.push(exp);
  return exp.More();
}

export interface FcstdShape {
  shape: any;
  /** One per object that holds solids: its name, colour and base `solid-N` ids. */
  named: CsgColorGroup[];
  /** `instances[i]` holds these base solids. */
  solids: { instance: FcstdInstance; ids: string[] }[];
}

/** All visible shapes, placed, in one compound. Appends to `warnings`. */
export function buildFcstdShape(oc: any, bytes: Uint8Array, cleanup: Cleanup, warnings: string[]): FcstdShape {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const model = readFcstd(bytes);
  const wanted = new Set(model.instances.map((i) => i.entry));
  const files = fcstdEntries(bytes, (n) => wanted.has(n));
  const builder = keep(new oc.BRep_Builder());
  const compound = keep(new oc.TopoDS_Compound());
  builder.MakeCompound(compound);
  const stored = new Map<string, any | string>();
  const unreadable = new Set<string>(), lines = new Set<string>();
  const solids: FcstdShape["solids"] = [];
  const origin = keep(new oc.TopLoc_Location_1());
  let next = 0;
  for (const instance of model.instances) {
    const { entry } = instance;
    if (!stored.has(entry)) {
      let shape: any | string;
      try {
        shape = readStored(oc, files[entry]!, cleanup);
        if (shape.IsNull()) shape = "unreadable";
        else if (!hasFace(oc, shape, cleanup)) shape = "lines";
      } catch {
        shape = "unreadable";
      }
      stored.set(entry, shape);
    }
    let shape = stored.get(entry);
    if (typeof shape === "string") { (shape === "lines" ? lines : unreadable).add(instance.label); continue; }
    if (!instance.keepOwn) shape = keep(shape.Located(origin));
    if (!isIdentityPlacement(instance.placement)) shape = keep(shape.Moved(locationOf(oc, instance.placement, cleanup)));
    builder.Add(compound, shape);
    const count = collectSolids(oc, shape, cleanup).length;
    solids.push({ instance, ids: Array.from({ length: count }, () => `solid-${next++}`) });
  }
  const list = (items: Set<string>): string => { const a = [...items].map((l) => `"${l}"`); return a.slice(0, 5).join(", ") + (a.length > 5 ? ` and ${a.length - 5} more` : ""); };
  warnings.push(...model.warnings);
  if (unreadable.size) warnings.push(`Left out, because the stored shape could not be read: ${list(unreadable)}.`);
  if (lines.size) warnings.push(`Left out, because it holds lines only: ${list(lines)}.`);
  if (solids.length === 0) throw new Error(["This FreeCAD document has no surfaces or solids to show.", ...warnings.filter((w) => w !== HISTORY_NOTE)].join(" "));
  return { shape: compound, named: namedGroups(solids), solids };
}

/** Above this many objects a list of Parts is no help, so there is one per colour instead. */
const MAX_NAMED = 150;

function namedGroups(solids: FcstdShape["solids"]): CsgColorGroup[] {
  if (solids.length > MAX_NAMED) {
    const byColor = new Map<string, string[]>();
    for (const { instance, ids } of solids) if (instance.color) byColor.set(instance.color, [...(byColor.get(instance.color) ?? []), ...ids]);
    return [...byColor].map(([color, solidIds]) => ({ color, solidIds }));
  }
  const taken = new Map<string, number>();
  return solids.filter((s) => s.ids.length > 0).map(({ instance, ids }) => {
    const seen = (taken.get(instance.label) ?? 0) + 1;
    taken.set(instance.label, seen);
    return { name: seen === 1 ? instance.label : `${instance.label} (${seen})`, color: instance.color ?? NO_COLOR, solidIds: ids };
  });
}

/** The document's tree, with a leaf for each solid, in the form `xcafTree.ts` matches to the current solids. */
export function fcstdTree(oc: any, bytes: Uint8Array): XcafAssemblyInfo | null {
  const cleanup: Cleanup = [];
  try {
    const { shape, solids } = buildFcstdShape(oc, bytes, cleanup, []);
    const all = collectSolids(oc, shape, cleanup);
    if (all.length === 0) return null;
    const sigs: XcafLeafSignature[] = [];
    const root: TreeNode = { id: "fcstd-root", label: "FCSTD", children: [] };
    const groups = new Map<string, TreeNode>();
    let n = 0, g = 0;
    const holder = (path: readonly string[]): TreeNode => {
      if (path.length === 0) return root;
      const key = JSON.stringify(path);
      let node = groups.get(key);
      if (!node) {
        node = { id: `fcstd-group-${g++}`, label: path[path.length - 1]!, children: [] };
        groups.set(key, node);
        holder(path.slice(0, -1)).children!.push(node);
      }
      return node;
    };
    for (const { instance, ids } of solids) {
      // An object with several solids gets a row of its own above them.
      const into = ids.length > 1 ? holder([...instance.path, instance.label]) : holder(instance.path);
      ids.forEach((_, i) => {
        const { solid } = all[n++]!;
        const props = new oc.GProp_GProps_1();
        cleanup.push(props);
        volumePropertiesAdaptive(oc, solid, props);
        const id = `fcstd-leaf-${sigs.length}`;
        sigs.push({ id, centre: bboxCenter(oc, solid, cleanup), volume: props.Mass() });
        into.children!.push({ id, label: ids.length > 1 ? `${instance.label} ${i + 1}` : instance.label });
      });
    }
    return { tree: root, sigs, named: true };
  } catch {
    return null;
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) try { cleanup[i]!.delete(); } catch { /* ignore */ }
  }
}
