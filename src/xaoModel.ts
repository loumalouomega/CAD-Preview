import { readableBrep } from "./brepText";
import type { CsgColorGroup } from "./csgColorParts";
import { indexed, lookup } from "./fcstdModel";
import { collectEdges, collectFaces, collectSolids, collectVertices } from "./occtOperations";
import type { Part } from "./protocol";
import { PALETTE } from "./webview/partsModel";
import { partsAsXaoGroups, readXao, writeXao, XAO_KINDS, type XaoKind } from "./xao";

/** The kernel half of `xao.ts`: the stored shape with its groups on this model's ids, and back. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Cleanup = Array<{ delete(): void }>;

const PREFIX: Record<XaoKind, string> = { vertex: "point", edge: "edge", face: "face", solid: "solid" };

function kindsOf(oc: any, shape: any, cleanup: Cleanup): Record<XaoKind, { type: any; visible(): any[] }> {
  const E = oc.TopAbs_ShapeEnum;
  return {
    vertex: { type: E.TopAbs_VERTEX, visible: () => collectVertices(oc, shape, cleanup) },
    edge: { type: E.TopAbs_EDGE, visible: () => collectEdges(oc, shape, cleanup) },
    face: { type: E.TopAbs_FACE, visible: () => collectFaces(oc, shape, cleanup) },
    solid: { type: E.TopAbs_SOLID, visible: () => collectSolids(oc, shape, cleanup).map((s) => s.solid) },
  };
}

export function buildXaoShape(oc: any, bytes: Uint8Array, cleanup: Cleanup): { shape: any; groups: CsgColorGroup[]; warnings: string[] } {
  const doc = readXao(bytes);
  const shape = readBrepShape(oc, doc.brep, cleanup);
  const kinds = kindsOf(oc, shape, cleanup);
  const warnings: string[] = [], groups: CsgColorGroup[] = [];
  const empty: string[] = [], missing: string[] = [], untrusted = new Set<XaoKind>();
  const taken = new Set<string>();
  const known = new Map<XaoKind, { items: any[]; find(s: any): number[] }>();
  for (const g of doc.groups) {
    if (!known.has(g.kind)) {
      const items = indexed(oc, shape, kinds[g.kind].type, cleanup).items;
      if (doc.counts[g.kind] !== undefined && doc.counts[g.kind] !== items.length) untrusted.add(g.kind);
      known.set(g.kind, { items, find: lookup(kinds[g.kind].visible()).find });
    }
    if (untrusted.has(g.kind)) continue;
    const { items, find } = known.get(g.kind)!;
    const ids = new Set<string>();
    let gone = 0;
    for (const e of g.elements) {
      const found = items[e] ? find(items[e]) : [];
      if (found.length === 0) gone++;
      for (const i of found) ids.add(`${PREFIX[g.kind]}-${i}`);
    }
    if (gone) missing.push(`"${g.name}" (${gone} of ${g.elements.length})`);
    if (ids.size === 0) { if (!gone) empty.push(`"${g.name}"`); continue; }
    let name = g.name;
    for (let n = 2; taken.has(name); n++) name = `${g.name} (${n})`;
    taken.add(name);
    const on = (k: XaoKind): string[] => (g.kind === k ? [...ids] : []);
    groups.push({ name, source: "xao", color: PALETTE[groups.length % PALETTE.length]!, solidIds: on("solid"), surfaces: on("face"), lines: on("edge"), points: on("vertex") });
  }
  const list = (items: string[]): string => items.slice(0, 8).join(", ") + (items.length > 8 ? ` and ${items.length - 8} more` : "");
  if (missing.length) warnings.push(`Some groups name entities the shape does not have: ${list(missing)}.`);
  if (empty.length) warnings.push(`These groups are empty and became no Part: ${list(empty)}.`);
  for (const k of untrusted) warnings.push(`The groups of ${k === "vertex" ? "points" : `${k}s`} were left out: the file counts ${doc.counts[k]}, but its shape has ${known.get(k)!.items.length}.`);
  if (doc.fields.length) warnings.push(`Values stored on the geometry were not read: ${list(doc.fields.map((f) => `"${f}"`))}.`);
  return { shape, groups, warnings };
}

/** Reads stored B-rep text of any version this app knows. Throws when there is no shape in it. */
export function readBrepShape(oc: any, bytes: Uint8Array, cleanup: Cleanup): any {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const text = readableBrep(bytes);
  const shape = keep(new oc.TopoDS_Shape());
  oc.FS.writeFile("/rd.brep", text);
  try {
    // Not `Message_ProgressRange_1`: this build has no such constructor, and the
    // 4th parameter is a `Handle_Message_ProgressIndicator`.
    oc.BRepTools.Read_2(shape, "/rd.brep", keep(new oc.BRep_Builder()), keep(new oc.Handle_Message_ProgressIndicator_1()));
  } finally {
    try { oc.FS.unlink("/rd.brep"); } catch { /* ignore */ }
  }
  if (shape.IsNull()) throw new Error("This file holds no B-rep shape that can be read.");
  return shape;
}

/** `brep` is `shape` as just written by the kernel. The ids in `parts` are those of `shape`. */
export function xaoText(oc: any, shape: any, brep: Uint8Array, parts: readonly Part[], cleanup: Cleanup): string {
  const kinds = kindsOf(oc, shape, cleanup);
  const unique = Object.fromEntries(XAO_KINDS.map((k) => [k, indexed(oc, shape, kinds[k].type, cleanup)])) as Record<XaoKind, { items: any[]; find(s: any): number[] }>;
  const visible = new Map<XaoKind, any[]>();
  const numbers = numberAll(oc, shape, cleanup);
  const references = Object.fromEntries(XAO_KINDS.map((k) => [k, unique[k].items.map((s) => numbers(s))])) as Record<XaoKind, number[]>;
  const groups = partsAsXaoGroups(parts, (kind, id) => {
    if (!visible.has(kind)) visible.set(kind, kinds[kind].visible());
    const s = visible.get(kind)![Number(id.slice(id.lastIndexOf("-") + 1))];
    return s ? unique[kind].find(s)[0] : undefined;
  });
  return writeXao(new TextDecoder().decode(brep), references, groups);
}

/** `TopExp::MapShapes` over every kind, which this build cannot call: a shape, then its children, each numbered once from 1. */
function numberAll(oc: any, shape: any, cleanup: Cleanup): (s: any) => number {
  const items: any[] = [];
  const seen = lookup(items);
  const walk = (s: any): void => {
    if (seen.find(s).length) return;
    items.push(s); seen.add(s);
    const it = new oc.TopoDS_Iterator_2(s, true, true);
    cleanup.push(it);
    for (; it.More(); it.Next()) { const child = it.Value(); cleanup.push(child); walk(child); }
  };
  walk(shape);
  return (s) => seen.find(s)[0]! + 1;
}
