import { DOMParser } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";

/**
 * Reads a FreeCAD document (`.FCStd`): a zip holding `Document.xml`,
 * `GuiDocument.xml` and one `.brp` file per stored shape. Pure — it says WHICH
 * stored shapes make up the visible model and WHERE each goes; `fcstdModel.ts`
 * builds them with OCCT.
 *
 * Every modelling step stores its own shape, so only what the author left
 * visible is taken, and of a Body only its final shape. FreeCAD's rules, as
 * read from real files and its sources:
 * - A stored shape already carries its object's own `Placement`.
 * - Children of an App::Part, Body or Assembly are placed relative to it; those
 *   of a plain group are not.
 * - A building floor holds its contents AND stores a copy of them as its shape.
 * - A link replaces the placement of its target, unless `LinkTransform` is set.
 *
 * The modelling history itself is never read: nothing here can recompute it.
 */

/** Row-major 3x4 rigid transform. */
export type Placement = readonly number[];

export interface FcstdInstance {
  /** Label of the object, e.g. "Bucket". Labels are not unique. */
  label: string;
  /** Labels of the assemblies, Parts and groups around it, outermost first. */
  path: string[];
  /** Internal names of the links and assemblies around the object, then its own. References use these, not labels. */
  objects: string[];
  /** Name of the `.brp` entry in the zip. */
  entry: string;
  /** Applied after `keepOwn` decides about the placement stored in the shape. */
  placement: Placement;
  /** False for a link that replaces its target's placement. */
  keepOwn: boolean;
  /** `#rrggbb`, when the author gave the object one colour. */
  color?: string;
}

export interface FcstdModel {
  /** FreeCAD version that wrote the file, e.g. "1.0R39109 (Git)". */
  program: string;
  instances: FcstdInstance[];
  warnings: string[];
}

export const HISTORY_NOTE = "FreeCAD's modelling history is not imported: these are the shapes as last saved, and their sketches and features cannot be edited here.";

/** Zip-bomb limits, as in `preprocessArchive.ts`. */
const MAX_ENTRY_BYTES = 200 * 1024 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_RATIO = 1000;
const MAX_INSTANCES = 20_000;
const MAX_DEPTH = 64;

/** Zip local-file magic: how a B-rep source that is really a FreeCAD document is recognised. */
export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
}

/** Unzips the entries `wanted` accepts, within the limits. */
export function fcstdEntries(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        if (!wanted(file.name)) return false;
        total += file.originalSize;
        if (file.originalSize > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES || (file.size > 0 && file.originalSize / file.size > MAX_RATIO)) {
          throw new Error(`"${file.name}" unpacks to more than this reader accepts`);
        }
        return true;
      },
    });
  } catch (err) {
    throw new Error(`This FreeCAD document could not be unpacked: ${(err as Error).message}.`);
  }
}

/** Unpacked size of every entry. */
function fcstdSizes(bytes: Uint8Array): Map<string, number> {
  const sizes = new Map<string, number>();
  unzipSync(bytes, { filter: (file) => { sizes.set(file.name, file.originalSize); return false; } });
  return sizes;
}

export interface XmlNode { nodeType: number; nodeName: string; childNodes: ArrayLike<XmlNode>; getAttribute(name: string): string | null }

export const children = (node: XmlNode | undefined, name?: string): XmlNode[] =>
  node ? Array.from(node.childNodes).filter((c) => c.nodeType === 1 && (!name || c.nodeName === name)) : [];
export const child = (node: XmlNode | undefined, name?: string): XmlNode | undefined => children(node, name)[0];

function parseXml(bytes: Uint8Array | undefined, name: string): XmlNode | undefined {
  if (!bytes) return undefined;
  try {
    const doc = new DOMParser({ onError: (level: string, msg: string) => { if (level !== "warning") throw new Error(msg); } }).parseFromString(strFromU8(bytes), "text/xml");
    return doc.documentElement as unknown as XmlNode;
  } catch (err) {
    throw new Error(`${name} in this FreeCAD document is not valid XML: ${(err as Error).message.split("\n")[0]}`);
  }
}

const IDENTITY: Placement = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** `a` after `b`: the placement of something at `b` inside a container at `a`. */
export function composePlacement(a: Placement, b: Placement): Placement {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      out.push(a[4 * r]! * b[c]! + a[4 * r + 1]! * b[4 + c]! + a[4 * r + 2]! * b[8 + c]! + (c === 3 ? a[4 * r + 3]! : 0));
    }
  }
  return out;
}

/** From a position and a quaternion (x, y, z, w), as FreeCAD stores a placement. */
export function placementOf([px, py, pz]: number[], [x, y, z, w]: number[]): Placement {
  const n = Math.hypot(x!, y!, z!, w!) || 1;
  const [a, b, c, d] = [x! / n, y! / n, z! / n, n === 1 && !x && !y && !z && !w ? 1 : w! / n];
  return [
    1 - 2 * (b * b + c * c), 2 * (a * b - c * d), 2 * (a * c + b * d), px!,
    2 * (a * b + c * d), 1 - 2 * (a * a + c * c), 2 * (b * c - a * d), py!,
    2 * (a * c - b * d), 2 * (b * c + a * d), 1 - 2 * (a * a + b * b), pz!,
  ];
}

const isIdentity = (p: Placement): boolean => p.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-15);

export interface FcObject {
  name: string;
  type: string;
  props: Map<string, XmlNode>;
  extensions: string[];
}

export const valueOf = (o: FcObject, prop: string): string | undefined => child(o.props.get(prop))?.getAttribute("value") ?? undefined;
export const links = (o: FcObject, prop: string): string[] =>
  children(child(o.props.get(prop))).map((l) => l.getAttribute("value") ?? l.getAttribute("name") ?? "").filter(Boolean);
export const labelOf = (o: FcObject): string => valueOf(o, "Label") || o.name;

function readPlacement(o: FcObject, prop: string): Placement {
  const p = child(o.props.get(prop));
  if (!p) return IDENTITY;
  const n = (k: string): number => Number(p.getAttribute(k)) || 0;
  return placementOf([n("Px"), n("Py"), n("Pz")], [n("Q0"), n("Q1"), n("Q2"), n("Q3")]);
}

/** A `PlacementList` file: a count, then position and quaternion of each as doubles (floats in very old files). */
export function readPlacementList(bytes: Uint8Array | undefined): Placement[] {
  if (!bytes || bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const size = bytes.length === 4 + count * 56 ? 8 : bytes.length === 4 + count * 28 ? 4 : 0;
  if (!size) return [];
  const at = (i: number): number => (size === 8 ? view.getFloat64(4 + 8 * i, true) : view.getFloat32(4 + 4 * i, true));
  return Array.from({ length: count }, (_, k) => placementOf([0, 1, 2].map((i) => at(7 * k + i)), [3, 4, 5, 6].map((i) => at(7 * k + i))));
}

/** Whether a `ScaleList` file (a count, then three doubles or floats each) scales nothing. */
function allOnes(bytes: Uint8Array | undefined): boolean {
  if (!bytes || bytes.length <= 4) return true;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wide = bytes.length === 4 + view.getUint32(0, true) * 24;
  for (let at = 4; at + (wide ? 8 : 4) <= bytes.length; at += wide ? 8 : 4) if ((wide ? view.getFloat64(at, true) : view.getFloat32(at, true)) !== 1) return false;
  return true;
}

const hex = (rgb: number): string => `#${(rgb >>> 0).toString(16).padStart(6, "0")}`;

/**
 * The one colour of a `ShapeAppearance` file (FreeCAD 1.x: a material per face,
 * diffuse colour second) or a `DiffuseColor` file (0.x: a colour per face).
 * Undefined when the faces differ.
 */
export function uniformColor(bytes: Uint8Array | undefined, kind: "materials" | "colors"): string | undefined {
  if (!bytes || bytes.length < 8) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  if (count === 0) return undefined;
  if (kind === "colors") {
    if (bytes.length !== 4 + 4 * count) return undefined;
    const first = view.getUint32(4, true) >>> 8;
    for (let i = 1; i < count; i++) if (view.getUint32(4 + 4 * i, true) >>> 8 !== first) return undefined;
    return hex(first);
  }
  // Four packed colours, then shininess and transparency.
  const stride = 24;
  if (bytes.length < 4 + stride * count) return undefined;
  const first = view.getUint32(8, true) >>> 8;
  for (let i = 1; i < count; i++) if (view.getUint32(8 + stride * i, true) >>> 8 !== first) return undefined;
  return hex(first);
}

/** Their children are placed relative to them. */
const PLACED_GROUP = /^(App::Part|PartDesign::Body|Assembly::AssemblyObject)$/;
/** Construction geometry: it has a shape but is not part of the model. */
const CONSTRUCTION = /^(App::(Origin|Plane|Line|Point|Datum|FeaturePython)|Part::Datum|PartDesign::(Plane|Line|Point|CoordinateSystem|ShapeBinder|SubShapeBinder)|Sketcher::|TechDraw::|Fem::)/;

/** The document's objects by internal name, in file order. */
function readObjects(root: XmlNode): Map<string, FcObject> {
  const types = new Map(children(child(root, "Objects"), "Object").map((o) => [o.getAttribute("name") ?? "", o.getAttribute("type") ?? ""]));
  const objects = new Map<string, FcObject>();
  for (const data of children(child(root, "ObjectData"), "Object")) {
    const name = data.getAttribute("name") ?? "";
    objects.set(name, {
      name, type: types.get(name) ?? "",
      props: new Map(children(child(data, "Properties"), "Property").map((p) => [p.getAttribute("name") ?? "", p])),
      extensions: children(child(data, "Extensions"), "Extension").map((e) => e.getAttribute("type") ?? ""),
    });
  }
  return objects;
}

/** The zip entry holding each object's shape, visible or not. */
export function storedEntries(bytes: Uint8Array): Map<string, string> {
  return new Map([...documentObjects(bytes).values()].flatMap((o) => {
    const file = child(o.props.get("Shape"), "Part")?.getAttribute("file");
    return file ? [[o.name, file] as const] : [];
  }));
}

export function documentObjects(bytes: Uint8Array): Map<string, FcObject> {
  const root = parseXml(fcstdEntries(bytes, (n) => n === "Document.xml")["Document.xml"], "Document.xml");
  return root ? readObjects(root) : new Map();
}

export function readFcstd(bytes: Uint8Array): FcstdModel {
  if (!isZip(bytes)) throw new Error("This is not a FreeCAD document: the file is not a zip archive.");
  const files = fcstdEntries(bytes, (n) => n === "Document.xml" || n === "GuiDocument.xml" || /^(ShapeAppearance|DiffuseColor|PlacementList|ScaleList)\d*$/.test(n));
  const root = parseXml(files["Document.xml"], "Document.xml");
  if (!root) throw new Error("This is not a FreeCAD document: it has no Document.xml.");
  const sizes = fcstdSizes(bytes);

  const objects = readObjects(root);

  const views = new Map<string, Map<string, XmlNode>>();
  for (const v of children(child(parseXml(files["GuiDocument.xml"], "GuiDocument.xml"), "ViewProviderData"), "ViewProvider")) {
    views.set(v.getAttribute("name") ?? "", new Map(children(child(v, "Properties"), "Property").map((p) => [p.getAttribute("name") ?? "", p])));
  }

  const warnings: string[] = [];
  // Early 0.17 Bodies called their list "Model".
  const members = (o: FcObject): string[] => links(o, o.props.has("Group") ? "Group" : "Model");
  const hasGroup = (o: FcObject): boolean => o.props.has("Group") || (o.type === "PartDesign::Body" && o.props.has("Model"));
  const placesChildren = (o: FcObject): boolean => PLACED_GROUP.test(o.type) || o.extensions.some((e) => /^App::(GeoFeatureGroup|OriginGroup)Extension/.test(e));
  const isFolder = (o: FcObject): boolean => hasGroup(o) && !o.props.has("Shape") && !placesChildren(o);
  const entryOf = (o: FcObject): string | undefined => child(o.props.get("Shape"), "Part")?.getAttribute("file") || undefined;
  // A Draft array of links is a link too: it stores the positions and no shape.
  const isLink = (o: FcObject): boolean => o.type === "App::Link" || o.type === "App::LinkElement"
    || (o.extensions.some((e) => /^App::LinkExtension/.test(e)) && !entryOf(o) && o.props.has("PlacementList"));

  // Objects another shape was built from. Used only when nothing says what is visible.
  const usedBy = new Set<string>();
  for (const o of objects.values()) {
    for (const [prop, node] of o.props) {
      if (prop === "Group" || prop === "ElementList" || isLink(o) || !entryOf(o)) continue;
      const walk = (n: XmlNode): void => {
        if (/^(Link|LinkSub)$/.test(n.nodeName)) usedBy.add(n.getAttribute("value") ?? n.getAttribute("obj") ?? "");
        children(n).forEach(walk);
      };
      walk(node);
    }
  }
  const stated = (o: FcObject): boolean | undefined => {
    const value = child(views.get(o.name)?.get("Visibility"))?.getAttribute("value") ?? valueOf(o, "Visibility");
    return value === undefined ? undefined : value === "true";
  };
  const drawable = [...objects.values()].filter((o) => !CONSTRUCTION.test(o.type) && (entryOf(o) || isLink(o)));
  const says = drawable.some((o) => stated(o) !== undefined);
  // Set when what the document says leaves nothing to show.
  let guess = !says;
  const visible = (o: FcObject): boolean => (guess ? !usedBy.has(o.name) : stated(o) ?? !usedBy.has(o.name));

  const colorOf = (name: string): string | undefined => {
    const view = views.get(name);
    const file = (prop: string): Uint8Array | undefined => files[child(view?.get(prop))?.getAttribute("file") ?? ""];
    const packed = child(view?.get("ShapeColor"))?.getAttribute("value");
    return uniformColor(file("ShapeAppearance"), "materials") ?? uniformColor(file("DiffuseColor"), "colors")
      ?? (packed && !view?.has("DiffuseColor") ? hex(Number(packed) >>> 8) : undefined);
  };

  const instances: FcstdInstance[] = [];
  const empty: string[] = [], external: string[] = [], scaled: string[] = [];
  // Being in a Part or Body is what places an object. A plain group may list it too.
  const placed = new Set([...objects.values()].filter((o) => hasGroup(o) && placesChildren(o)).flatMap(members));
  let followed = 0;
  const add = (instance: FcstdInstance): void => {
    if (instances.length >= MAX_INSTANCES) throw new Error(`This FreeCAD document places more than ${MAX_INSTANCES} shapes.`);
    instances.push(instance);
  };

  /**
   * `at` is the placement of what holds the object. `own` is false when a link
   * above replaces the object's placement; `name` is that link's label.
   */
  const visit = (o: FcObject, at: Placement, path: string[], own: boolean, name: string | undefined, depth: number, outer: string[] = []): void => {
    const chain = [...outer, o.name];
    if (depth > MAX_DEPTH) throw new Error(`The links in this FreeCAD document lead back to themselves at "${labelOf(o)}".`);
    const label = name ?? labelOf(o);
    if (isLink(o)) {
      followed++;
      visitLink(o, at, path, own, label, depth, chain);
      followed--;
      return;
    }
    if (CONSTRUCTION.test(o.type)) return;
    const before = instances.length;
    // A Body holds the steps that led to its own shape.
    if (hasGroup(o) && o.type !== "PartDesign::Body") {
      const inside = placesChildren(o) && own ? composePlacement(at, readPlacement(o, "Placement")) : at;
      for (const member of members(o)) {
        if (isFolder(o) && placed.has(member) && !followed) continue;
        const m = objects.get(member);
        // Hiding a plain group does not hide what is in it.
        if (m && (visible(m) || isFolder(m))) visit(m, inside, [...path, label], true, undefined, depth + 1, chain);
      }
      // A building floor stores a copy of everything in it as its own shape.
      if (instances.length > before) return;
    }
    const entry = entryOf(o);
    if (entry && sizes.get(entry)) {
      const color = colorOf(o.name);
      add({ label, path, objects: chain, entry, placement: at, keepOwn: own, ...(color ? { color } : {}) });
    } else if (o.props.has("Shape") && (!hasGroup(o) || o.type === "PartDesign::Body")) empty.push(labelOf(o));
  };

  const visitLink = (o: FcObject, at: Placement, path: string[], own: boolean, label: string, depth: number, chain: string[]): void => {
    const where = own ? composePlacement(at, readPlacement(o, o.props.has("LinkPlacement") ? "LinkPlacement" : "Placement")) : at;
    const x = child(o.props.get("LinkedObject") ?? o.props.get("Base"));
    const file = x?.getAttribute("file"), target = objects.get(x?.getAttribute("name") ?? x?.getAttribute("value") ?? "");
    if (file) { external.push(`"${label}" (${file})`); return; }
    if (!target) return;
    const scale = ["valueX", "valueY", "valueZ"].map((k) => Number(child(o.props.get("ScaleVector"))?.getAttribute(k) ?? 1));
    const listFile = (prop: string): Uint8Array | undefined => files[child(o.props.get(prop))?.getAttribute("file") ?? ""];
    if (Number(valueOf(o, "Scale") ?? 1) !== 1 || scale.some((s) => s !== 1) || !allOnes(listFile("ScaleList"))) { scaled.push(`"${label}"`); return; }
    const keep = valueOf(o, "LinkTransform") === "true";
    const listed = readPlacementList(listFile("PlacementList"));
    const count = Number(valueOf(o, "ElementCount") ?? listed.length);
    if (!count) return visit(target, where, path, keep, label, depth + 1, chain);
    const elements = links(o, "ElementList").map((n) => objects.get(n)).filter((e): e is FcObject => !!e);
    // The array says which copies are hidden, last copy first. The copies' own flags mean nothing.
    const flags = child(o.props.get("VisibilityList"))?.getAttribute("value") ?? "";
    const spots = (elements.length
      ? elements.map((e) => readPlacement(e, e.props.has("LinkPlacement") ? "LinkPlacement" : "Placement"))
      : Array.from({ length: count }, (_, i) => listed[i] ?? IDENTITY)).filter((_, i) => flags[flags.length - 1 - i] !== "0");
    spots.forEach((spot, i) => visit(target, composePlacement(where, spot), path, keep, `${label} ${i + 1}`, depth + 1, chain));
  };

  const held = new Set<string>();
  for (const o of objects.values()) for (const member of [...members(o), ...(isLink(o) ? links(o, "ElementList") : [])]) held.add(member);
  const walk = (): void => {
    for (const o of objects.values()) if (!held.has(o.name) && (visible(o) || isFolder(o))) visit(o, IDENTITY, [], true, undefined, 0);
  };
  walk();
  if (!guess && instances.length === 0 && external.length + scaled.length + empty.length === 0) {
    guess = true;
    walk();
  }

  const list = (items: string[]): string => items.slice(0, 5).join(", ") + (items.length > 5 ? ` and ${items.length - 5} more` : "");
  const unique = (items: string[]): string[] => [...new Set(items)];
  if (external.length) warnings.push(`Left out, because another FreeCAD file holds it: ${list(unique(external))}. Open that file, or copy the parts into this document.`);
  if (scaled.length) warnings.push(`Left out, because scaled links are not supported: ${list(unique(scaled))}.`);
  if (empty.length) warnings.push(`Visible in FreeCAD but saved without a shape: ${list(unique(empty))}. Recompute and save the document in FreeCAD.`);
  if (guess && instances.length) warnings.push(`${says ? "Every shape in this document is hidden" : "This document does not say what is visible"}, so each shape that no other shape was built from is shown.`);
  if (instances.length === 0) throw new Error(["This FreeCAD document has no shapes to show.", ...warnings].join(" "));
  warnings.push(HISTORY_NOTE);
  return { program: root.getAttribute("ProgramVersion") ?? "", instances, warnings };
}

export { isIdentity as isIdentityPlacement };
