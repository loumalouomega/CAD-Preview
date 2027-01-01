import { DOMParser } from "@xmldom/xmldom";
import type { Part } from "./protocol";

/**
 * XAO, the exchange file of SALOME's geometry modules: one XML file holding a
 * B-rep and named groups of its points, edges, faces or solids. Pure; the
 * kernel half is `xaoModel.ts`.
 */

export const XAO_KINDS = ["vertex", "edge", "face", "solid"] as const;
export type XaoKind = (typeof XAO_KINDS)[number];

/** `elements` are positions in the shape's own list of that kind: explorer order, each once, from 0. */
export interface XaoGroup { name: string; kind: XaoKind; elements: number[] }
export interface XaoDocument {
  brep: Uint8Array;
  groups: XaoGroup[];
  /** How many of each kind the writer counted. A different count here means the numbers cannot be trusted. */
  counts: Partial<Record<XaoKind, number>>;
  /** Names of the value tables stored on the geometry. */
  fields: string[];
}

const PLURAL: Record<XaoKind, string> = { vertex: "vertices", edge: "edges", face: "faces", solid: "solids" };

export function isXao(bytes: Uint8Array): boolean {
  return /<XAO[\s>]/.test(new TextDecoder().decode(bytes.subarray(0, 2000)));
}

const unescape = (s: string): string => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[e]!);

export function readXao(bytes: Uint8Array): XaoDocument {
  if (!isXao(bytes)) throw new Error("This is not an XAO file: it has no <XAO> element.");
  const text = new TextDecoder().decode(bytes);
  // The shape is cut out first: it is nearly all of the file, and no XML parser needs to see it.
  const shape = /<shape\b([^>]*?)(\/>|>([\s\S]*?)<\/shape>)/.exec(text);
  if (!shape) throw new Error("This XAO file holds no shape.");
  const attribute = (name: string): string | undefined => { const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(shape[1]!); return m ? unescape(m[2] ?? m[3]!) : undefined; };
  const format = attribute("format"), file = attribute("file");
  if (format !== undefined && format !== "BREP") throw new Error(`This XAO file stores its shape as ${format}; only BREP can be read.`);
  if (file) throw new Error(`The shape of this XAO file is in a separate file, "${file}". Export it from SALOME again with the shape inside, or open that file.`);
  const body = (shape[3] ?? "").trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(body);
  const brep = (cdata ? cdata[1]! : unescape(body)).replace(/^\s+/, "");
  if (!brep) throw new Error("This XAO file holds no shape.");

  const doc = new DOMParser({ onError: (level: string, msg: string) => { if (level !== "warning") throw new Error(`This XAO file is damaged: ${msg}`); } })
    .parseFromString(text.slice(0, shape.index) + text.slice(shape.index + shape[0].length), "text/xml");
  const all = (from: { getElementsByTagName(n: string): unknown }, name: string): Element[] => Array.from(from.getElementsByTagName(name) as ArrayLike<Element>);
  const counts: XaoDocument["counts"] = {};
  const topology = all(doc, "topology")[0];
  if (topology) for (const kind of XAO_KINDS) {
    const list = all(topology, PLURAL[kind])[0];
    if (list) counts[kind] = all(list, kind).length;
  }
  const groups: XaoGroup[] = [];
  for (const g of all(doc, "group")) {
    const kind = g.getAttribute("dimension") as XaoKind;
    if (!XAO_KINDS.includes(kind)) continue;
    const elements = all(g, "element").map((e) => Number(e.getAttribute("index"))).filter((i) => Number.isInteger(i) && i >= 0);
    groups.push({ name: g.getAttribute("name")?.trim() || `Group ${groups.length + 1}`, kind, elements });
  }
  return { brep: new TextEncoder().encode(brep), groups, counts, fields: all(doc, "field").map((f) => f.getAttribute("name") || "unnamed") };
}

const PART_KINDS: ReadonlyArray<readonly [XaoKind, "volumes" | "surfaces" | "lines" | "points", string]> = [
  ["solid", "volumes", "solids"], ["face", "surfaces", "faces"], ["edge", "lines", "edges"], ["vertex", "points", "points"],
];

/**
 * One group per Part, or one per kind when a Part mixes them, since a group has
 * only one. `find` turns an id into its position, undefined when it is gone.
 */
export function partsAsXaoGroups(parts: readonly Part[], find: (kind: XaoKind, id: string) => number | undefined): XaoGroup[] {
  return parts.flatMap((p) => {
    const kinds = PART_KINDS.map(([kind, key, word]) => ({ kind, word, elements: [...new Set((p[key] ?? []).flatMap((id) => find(kind, id) ?? []))].sort((a, b) => a - b) })).filter((k) => k.elements.length > 0);
    return kinds.map(({ kind, word, elements }) => ({ name: kinds.length > 1 ? `${p.name} (${word})` : p.name, kind, elements }));
  });
}

const escape = (s: string): string => s.replace(/[&<>"\n\r\t]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? " ");

/** `references[kind][i]` is the number of element `i` among ALL subshapes, from 1, as `TopExp::MapShapes` counts them. */
export function writeXao(brep: string, references: Record<XaoKind, number[]>, groups: readonly XaoGroup[]): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<XAO version="1.0" author="CAD Preview">', '  <geometry name="">', `    <shape format="BREP"><![CDATA[${brep.replace(/^\s+/, "\n")}]]></shape>`, "    <topology>"];
  for (const kind of XAO_KINDS) {
    lines.push(`      <${PLURAL[kind]} count="${references[kind].length}">`);
    references[kind].forEach((r, i) => lines.push(`        <${kind} index="${i}" name="" reference="${r}"/>`));
    lines.push(`      </${PLURAL[kind]}>`);
  }
  lines.push("    </topology>", "  </geometry>", `  <groups count="${groups.length}">`);
  for (const g of groups) {
    lines.push(`    <group name="${escape(g.name)}" dimension="${g.kind}" count="${g.elements.length}">`);
    for (const e of g.elements) lines.push(`      <element index="${e}"/>`);
    lines.push("    </group>");
  }
  lines.push("  </groups>", '  <fields count="0"/>', "</XAO>", "");
  return lines.join("\n");
}
