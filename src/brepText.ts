/**
 * Stored B-rep text (`.brep`, and the shapes inside `.FCStd` and `.xao`) in a
 * version this repository's kernel reads. Pure.
 *
 * OCCT 7.6 and newer write "CASCADE Topology V3" by default. OCCT 7.4 knows V1
 * and V2 only, prints a line nobody sees and hands back a null shape, so such a
 * file opened as an empty model. V3 is V1, not V2 (which alone
 * repeats the end points of each curve on a surface), with one addition: each
 * triangulation states whether it carries normals, and lists them at its end.
 */

const HEADER = /CASCADE Topology V(\d+),[^\r\n]*/;
const V1 = "CASCADE Topology V1, (c) Matra-Datavision";

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
}

/** The number in the version line, or undefined when there is none near the start. */
export function brepVersion(bytes: Uint8Array): number | undefined {
  const m = HEADER.exec(latin1(bytes.subarray(0, 400)));
  return m ? Number(m[1]) : undefined;
}

/** `bytes` itself when the kernel reads it as it is, otherwise the same shape written as V1. */
export function readableBrep(bytes: Uint8Array): Uint8Array {
  const version = brepVersion(bytes);
  if (version === undefined) {
    if (/Open CASCADE Topology V\d/.test(latin1(bytes.subarray(0, 400)))) throw new Error("This is a binary B-rep file. Save it as text (.brep) in the program that wrote it.");
    return bytes;
  }
  if (version <= 2) return bytes;
  if (version > 3) throw new Error(`This B-rep file uses topology version ${version}; versions 1 to 3 can be read.`);
  const text = latin1(bytes);
  const start = /^Triangulations (\d+)[ \t]*\r?\n/m.exec(text);
  if (!start) throw new Error("This B-rep file is incomplete: it has no triangulation section.");
  const from = start.index + start[0].length;
  return Buffer.from(text.slice(0, from).replace(HEADER, V1) + withoutNormals(text, from, Number(start[1])), "latin1");
}

function withoutNormals(text: string, from: number, count: number): string {
  if (count === 0) return text.slice(from);
  const token = /\S+/g;
  token.lastIndex = from;
  const next = (): string => {
    const m = token.exec(text);
    if (!m) throw new Error("This B-rep file is incomplete: it ends inside its triangulation section.");
    return m[0];
  };
  const skip = (n: number): void => { for (let i = 0; i < n; i++) next(); };
  const out: string[] = [];
  for (let t = 0; t < count; t++) {
    const nodes = Number(next()), triangles = Number(next()), uv = next(), normals = next(), deflection = next();
    if (!Number.isInteger(nodes) || !Number.isInteger(triangles) || !/^[01]$/.test(uv) || !/^[01]$/.test(normals)) throw new Error("This B-rep file has a triangulation that cannot be read.");
    const begin = token.lastIndex;
    skip(nodes * (uv === "1" ? 5 : 3) + triangles * 3);
    out.push(`${nodes} ${triangles} ${uv} ${deflection}`, text.slice(begin, token.lastIndex), "\n");
    if (normals === "1") skip(nodes * 3);
  }
  return out.join("") + text.slice(token.lastIndex);
}
