import { readableBrep } from "./brepText";
import type { CsgColorGroup } from "./csgColorParts";
import { fcstdEntries, HISTORY_NOTE, isIdentityPlacement, readFcstd, storedEntries, type FcstdInstance, type Placement } from "./fcstd";
import { readFcstdAnalyses, type FcstdCondition, type FcstdReference } from "./fcstdFem";
import type { EntityIds, FcstdSetup } from "./fcstdSetupParts";
import type { TreeNode } from "./protocol";
import { volumeOf, type XcafAssemblyInfo, type XcafLeafSignature } from "./xcafTree";
import { bboxCenter, collectEdges, collectFaces, collectSolids, collectVertices } from "./occtOperations";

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
  try { bytes = readableBrep(bytes); } catch { return shape; }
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
  /** The same with each placed shape, for {@link fcstdSetups}. */
  placed: { instance: FcstdInstance; ids: string[]; shape: any }[];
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
  const placed: FcstdShape["placed"] = [];
  const origin = keep(new oc.TopLoc_Location_1());
  let next = 0;
  for (const instance of model.instances) {
    const { entry } = instance;
    if (!stored.has(entry)) {
      // Not caught: a throw here means the kernel is ruined, and the caller resets it.
      let shape: any | string = readStored(oc, files[entry]!, cleanup);
      if (shape.IsNull()) shape = "unreadable";
      else if (!hasFace(oc, shape, cleanup)) shape = "lines";
      stored.set(entry, shape);
    }
    let shape = stored.get(entry);
    if (typeof shape === "string") { (shape === "lines" ? lines : unreadable).add(instance.label); continue; }
    if (!instance.keepOwn) shape = keep(shape.Located(origin));
    if (!isIdentityPlacement(instance.placement)) shape = keep(shape.Moved(locationOf(oc, instance.placement, cleanup)));
    builder.Add(compound, shape);
    const count = collectSolids(oc, shape, cleanup).length;
    placed.push({ instance, shape, ids: Array.from({ length: count }, () => `solid-${next++}`) });
  }
  const list = (items: Set<string>): string => { const a = [...items].map((l) => `"${l}"`); return a.slice(0, 5).join(", ") + (a.length > 5 ? ` and ${a.length - 5} more` : ""); };
  warnings.push(...model.warnings);
  if (unreadable.size) warnings.push(`Left out, because the stored shape could not be read: ${list(unreadable)}.`);
  if (lines.size) warnings.push(`Left out, because it holds lines only: ${list(lines)}.`);
  if (placed.length === 0) throw new Error(["This FreeCAD document has no surfaces or solids to show.", ...warnings.filter((w) => w !== HISTORY_NOTE)].join(" "));
  return { shape: compound, named: namedGroups(placed), solids: placed.map(({ instance, ids }) => ({ instance, ids })), placed };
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

const HASH = 2147483647;

/** `TopExp::MapShapes`, FreeCAD's numbering: explorer order, each shape once. `find` gives the position of `IsSame`. */
export function indexed(oc: any, shape: any, type: any, cleanup: Cleanup): { items: any[]; find(s: any): number[] } {
  const exp = new oc.TopExp_Explorer_2(shape, type, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  cleanup.push(exp);
  const items: any[] = [];
  const list = lookup(items);
  for (; exp.More(); exp.Next()) {
    const s = exp.Current();
    cleanup.push(s);
    if (list.find(s).length === 0) { items.push(s); list.add(s); }
  }
  return { items, find: list.find };
}

export function lookup(items: any[]): { find(s: any): number[]; add(s: any): void } {
  const buckets = new Map<number, number[]>();
  const put = (s: any, i: number): void => { const h = s.HashCode(HASH); const b = buckets.get(h); if (b) b.push(i); else buckets.set(h, [i]); };
  items.forEach(put);
  let n = items.length;
  return { find: (s) => (buckets.get(s.HashCode(HASH)) ?? []).filter((i) => items[i].IsSame(s)), add: (s) => put(s, n++) };
}

const NO_IDS = (): EntityIds => ({ volumes: [], surfaces: [], lines: [], points: [] });

/**
 * The document's simulation set-ups on the ids of the BASE shape `built`.
 *
 * FreeCAD counts the elements of the OBJECT a condition was put on, each once,
 * in explorer order. A face two solids share has two ids here, so one reference
 * may give two. When the object itself is not part of the visible model (it was
 * fused into another), its face is looked for among the visible ones by position
 * and size.
 *
 * FreeCAD also saves points on the referenced faces. If one of them is not on
 * the faces found, the condition gets none and says why.
 */
export function fcstdSetups(oc: any, bytes: Uint8Array, built: FcstdShape, cleanup: Cleanup): FcstdSetup[] {
  const analyses = readFcstdAnalyses(bytes);
  if (analyses.length === 0) return [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const E = oc.TopAbs_ShapeEnum;
  const KINDS = {
    Solid: { type: E.TopAbs_SOLID, into: "volumes", prefix: "solid", all: () => collectSolids(oc, built.shape, cleanup).map((s) => s.solid) },
    Face: { type: E.TopAbs_FACE, into: "surfaces", prefix: "face", all: () => collectFaces(oc, built.shape, cleanup) },
    Edge: { type: E.TopAbs_EDGE, into: "lines", prefix: "edge", all: () => collectEdges(oc, built.shape, cleanup) },
    Vertex: { type: E.TopAbs_VERTEX, into: "points", prefix: "point", all: () => collectVertices(oc, built.shape, cleanup) },
  } as const;
  type KindName = keyof typeof KINDS;
  const visible = new Map<KindName, { items: any[]; find(s: any): number[] }>();
  const visibleOf = (k: KindName) => {
    let v = visible.get(k);
    if (!v) { const items = KINDS[k].all(); visible.set(k, (v = { items, find: lookup(items).find })); }
    return v;
  };
  const numbered = new Map<any, Map<KindName, any[]>>();
  const nth = (shape: any, k: KindName, n: number): any | undefined => {
    let m = numbered.get(shape);
    if (!m) numbered.set(shape, (m = new Map()));
    let items = m.get(k);
    if (!items) m.set(k, (items = indexed(oc, shape, KINDS[k].type, cleanup).items));
    return items[n - 1];
  };

  const boxOf = (s: any): number[] => {
    const box = keep(new oc.Bnd_Box_1());
    oc.BRepBndLib.AddOptimal(s, box, false, false);
    if (box.IsVoid()) return [];
    const a = keep(box.CornerMin()), b = keep(box.CornerMax());
    return [a.X(), a.Y(), a.Z(), b.X(), b.Y(), b.Z()];
  };
  const boxes = new Map<KindName, number[][]>();
  const samePlace = (target: any, k: KindName): number[] => {
    let all = boxes.get(k);
    if (!all) boxes.set(k, (all = visibleOf(k).items.map(boxOf)));
    const want = boxOf(target);
    if (want.length === 0) return [];
    const tol = 1e-6 + 1e-5 * Math.hypot(want[3]! - want[0]!, want[4]! - want[1]!, want[5]! - want[2]!);
    return all.flatMap((b, i) => (b.length && b.every((v, j) => Math.abs(v - want[j]!) <= tol) ? [i] : []));
  };

  let entries: Map<string, string> | undefined;
  const stored = new Map<string, any | null>();
  const hidden = (object: string): any | null => {
    if (!stored.has(object)) {
      const entry = (entries ??= storedEntries(bytes)).get(object);
      const data = entry ? fcstdEntries(bytes, (n) => n === entry)[entry] : undefined;
      const shape = data ? readStored(oc, data, cleanup) : null;
      stored.set(object, shape && !shape.IsNull() ? shape : null);
    }
    return stored.get(object) ?? null;
  };

  const resolve = ({ object, element }: FcstdReference): EntityIds | string => {
    const own = built.placed.filter((p) => p.instance.objects.includes(object));
    const ids = NO_IDS();
    if (!element) {
      ids.volumes = own.flatMap((p) => p.ids);
      if (ids.volumes.length) return ids;
      return `"${object}" is not part of the visible model`;
    }
    const m = /^(Solid|Face|Edge|Vertex)(\d+)$/.exec(element);
    if (!m) return `"${element}" of "${object}" is not a face, edge, point or solid`;
    const k = m[1] as KindName, n = Number(m[2]);
    let found: number[] = [];
    if (own.length === 1) {
      const target = nth(own[0]!.shape, k, n);
      if (target) found = visibleOf(k).find(target);
    }
    if (found.length === 0) {
      const shape = own.length === 0 ? hidden(object) : null;
      const target = shape ? nth(shape, k, n) : undefined;
      if (target) found = samePlace(target, k);
    }
    if (found.length === 0) return `${element} of "${object}" was not found in the visible model`;
    ids[KINDS[k].into] = found.map((i) => `${KINDS[k].prefix}-${i}`);
    return ids;
  };

  /** A saved point that is on none of the entities found, if any. */
  const strayPoint = (points: FcstdCondition["points"], on: EntityIds[]): number[] | undefined => {
    if (points.length === 0) return undefined;
    const builder = keep(new oc.BRep_Builder()), group = keep(new oc.TopoDS_Compound());
    builder.MakeCompound(group);
    for (const ids of on) for (const k of Object.keys(KINDS) as KindName[]) for (const id of ids[KINDS[k].into]) builder.Add(group, visibleOf(k).items[Number(id.split("-")[1])]);
    const b = boxOf(group);
    const tol = 1e-4 + 1e-3 * Math.hypot(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!);
    // A few spread over the list are enough: a wrong face misses nearly all.
    const step = Math.max(1, Math.floor(points.length / 8));
    return points.filter((_, i) => i % step === 0).find((p) => {
      const at = keep(new oc.gp_Pnt_3(...p));
      const vertex = keep(keep(new oc.BRepBuilderAPI_MakeVertex(at)).Vertex());
      const dist = keep(new oc.BRepExtrema_DistShapeShape_1());
      dist.LoadS1(vertex); dist.LoadS2(group); dist.Perform();
      return !dist.IsDone() || dist.Value() > tol;
    });
  };

  const place = (references: FcstdReference[], points: FcstdCondition["points"]): { on: EntityIds[]; unplaced?: string } => {
    const on: EntityIds[] = [];
    for (const r of references) {
      const ids = resolve(r);
      if (typeof ids === "string") return { on: [], unplaced: ids };
      on.push(ids);
    }
    if (on.length && strayPoint(points, on)) return { on: [], unplaced: "the faces found are not where FreeCAD put this condition" };
    return { on };
  };

  return analyses.map((a) => ({
    name: a.name,
    conditions: a.conditions.map(({ references, points, ...rest }) => ({ ...rest, ...place(references, points) })),
    materials: a.materials.map(({ references, ...rest }) => ({ ...rest, ...place(references, []) })),
  }));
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
        const id = `fcstd-leaf-${sigs.length}`;
        sigs.push({ id, centre: bboxCenter(oc, solid, cleanup), volume: volumeOf(oc, solid, cleanup) });
        into.children!.push({ id, label: ids.length > 1 ? `${instance.label} ${i + 1}` : instance.label });
      });
    }
    return { tree: root, sigs, named: true };
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) try { cleanup[i]!.delete(); } catch { /* ignore */ }
  }
}
