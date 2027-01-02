/**
 * The table of a pipe network, read and written. Pure. Two layouts are read:
 *
 *     node, name, from, x, y, z, bend radius
 *     run, outer diameter, wall, node, node, …
 *
 * as CSV (commas, semicolons or tabs), and the text file of SHAPER's pipe
 * network macro with its sections for nodes, connectivity and fillets. Every
 * problem comes with the number of its line, and then there is no network.
 */
import { validateEditOp, type EditOp, type Vec3 } from "./editOps";
import { evalExpr } from "./paramExpr";
import { isPipeNodeName, MAX_PIPE_NODES } from "./pipeLimits";
import { planPipeNetwork, type PipeProblem } from "./pipeNetwork";

export interface PipeTableError { line: number; message: string }

export const PIPE_TABLE_HEAD = "# node, name, from, x, y, z, bend radius\n# run, diameter, wall, nodes\n";

export const PIPE_TABLE_EXAMPLE = `${PIPE_TABLE_HEAD}node,A,,0,0,0
node,B,A,300,0,0
node,C,B,200,0,0,60
node,D,C,0,0,150
node,T,B,0,120,0
run,,,A,B,C,D
run,26.9,2.3,B,T
`;

type PipeNetworkOp = Extract<EditOp, { op: "pipeNetwork" }>;
/** What a form gives beside the table. */
export type PipeSizes = Pick<PipeNetworkOp, "diameter" | "thickness" | "create" | "divided" | "core">;
type Row = { name: string; from: string; at: Vec3; bend: number; line: number; bendLine: number };
type Run = { nodes: string[]; diameter: number; thickness: number; line: number };

/** The cells of one line. Quotes keep a comma inside a cell, as in "max(a,b)". */
function cells(line: string, separator: string): string[] {
  const out: string[] = [];
  let cell = "", quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === separator && !quoted) { out.push(cell.trim()); cell = ""; } else cell += c;
  }
  out.push(cell.trim());
  while (out.length > 1 && out[out.length - 1] === "") out.pop();
  return out;
}

class Reader {
  readonly rows: Row[] = [];
  readonly runs: Run[] = [];
  readonly errors: PipeTableError[] = [];
  readonly exprs: Record<string, string> = {};

  constructor(private readonly values: Record<string, number>, private readonly decimalComma: boolean) {}

  fail(line: number, message: string): void { this.errors.push({ line, message }); }

  /** A number, or an expression over the variables of the model, which is kept under `path`. */
  number(cell: string, line: number, what: string, path: string): number {
    const text = this.decimalComma && /^[+-]?\d*,\d+$/.test(cell) ? cell.replace(",", ".") : cell;
    if (text !== "" && Number.isFinite(Number(text))) return Number(text);
    const r = text === "" ? undefined : evalExpr(text, this.values);
    if (r?.ok) { this.exprs[path] = text; return r.value; }
    this.fail(line, text === "" ? `${what} is missing` : `${what} "${cell}" is not a number${r && /^[A-Za-z]/.test(text) ? ` (${r.error})` : ""}`);
    return NaN;
  }

  node(line: number, name: string, from: string, xyz: string[], bend: string): void {
    if (!isPipeNodeName(name)) return this.fail(line, name === "" ? "the node has no name" : `"${name}" cannot be a node name; leave out spaces, commas and quotes`);
    const first = this.rows.find((r) => r.name === name), i = this.rows.length;
    if (first) return this.fail(line, `node ${name} is in the table already, on line ${first.line}`);
    const at = ["x", "y", "z"].map((axis, k) => this.number(xyz[k] ?? "", line, `${axis} of node ${name}`, `positions[${i}][${k}]`)) as unknown as Vec3;
    this.rows.push({ name, from: from === "-" ? "" : from, at, bend: bend === "" ? 0 : this.positive(bend, line, `the bend radius at ${name}`, `bends[${i}]`), line, bendLine: line });
  }

  run(line: number, diameter: string, thickness: string, nodes: string[]): void {
    const r = this.runs.length;
    if (nodes.length < 2) return this.fail(line, "a run needs two nodes or more");
    this.runs.push({
      nodes, line, diameter: diameter === "" ? 0 : this.positive(diameter, line, "the diameter", `diameters[${r}]`),
      thickness: thickness === "" ? 0 : this.positive(thickness, line, "the wall", `thicknesses[${r}]`),
    });
  }

  positive(cell: string, line: number, what: string, path: string): number {
    const n = this.number(cell, line, what, path);
    if (n < 0) this.fail(line, `${what} is negative`);
    return n;
  }
}

const KEYWORDS = /^(nodes|connectivity|fillets)\s+section\s*$/i;

function readShaper(lines: string[], read: Reader): void {
  let section = "", pairs = false;
  lines.forEach((text, i) => {
    const line = i + 1, words = text.trim().split(/\s+/);
    if (text.trim() === "" || words[0].startsWith("#")) return;
    const keyword = KEYWORDS.exec(text.trim());
    if (keyword) { section = keyword[1].toLowerCase(); return; }
    if (section === "") read.fail(line, `expected "nodes section" before "${text.trim()}"`);
    else if (section === "nodes") {
      if (words.length !== 5) read.fail(line, "a node is its name, the node that it starts from or -, and three coordinates");
      else read.node(line, words[0], words[1], words.slice(2), "");
    } else if (section === "connectivity") {
      const method = /^method=(.*)$/i.exec(words.join(""));
      if (method) {
        if (!/^(par_ligne|2par2)$/i.test(method[1])) read.fail(line, `the method is par_ligne or 2par2, not "${method[1]}"`);
        pairs = /^2par2$/i.test(method[1]);
      } else if (!pairs) read.run(line, "", "", words);
      else if (words.length !== 2) read.fail(line, "with method=2par2 a line has two nodes");
      else {
        // As SHAPER does: a pair goes on with the line that ends where it starts.
        const before = read.runs.find((r) => r.nodes[r.nodes.length - 1] === words[0]);
        if (before) before.nodes.push(words[1]); else read.run(line, "", "", words);
      }
    } else {
      const row = read.rows.find((r) => r.name === words[0]), radius = /^radius=(.+)$/i.exec(words[1] ?? "");
      if (words.length !== 2 || (!radius && !/^angular_connection$/i.test(words[1]))) read.fail(line, "a fillet is a node and then radius=… or angular_connection");
      else if (!row) read.fail(line, `there is no node ${words[0]}`);
      else { row.bendLine = line; row.bend = radius ? read.positive(radius[1], line, `the bend radius at ${row.name}`, `bends[${read.rows.indexOf(row)}]`) : 0; }
    }
  });
}

function readCsv(lines: string[], separator: string, read: Reader): void {
  lines.forEach((text, i) => {
    const line = i + 1, row = cells(text, separator), kind = row[0].toLowerCase();
    if (row.every((c) => c === "") || row[0].startsWith("#") || (i === 0 && /^(kind|type)$/.test(kind))) return;
    if (kind === "node") {
      if (row.length > 7) read.fail(line, "a node has a name, a start node, x, y, z and a bend radius, and no more");
      else read.node(line, row[1] ?? "", row[2] ?? "", row.slice(3, 6), row[6] ?? "");
    } else if (kind === "run") read.run(line, row[1] ?? "", row[2] ?? "", row.slice(3));
    else read.fail(line, `a line starts with node or run, not "${row[0]}"`);
  });
}

/** The network that `text` describes, or what is wrong on which line. Line 0 stands for the network as a whole. */
export function readPipeTable(text: string, sizes: PipeSizes, values: Record<string, number> = {}): { op: PipeNetworkOp } | { errors: PipeTableError[] } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/), useful = lines.filter((l) => !l.trim().startsWith("#"));
  const separator = [";", "\t"].find((s) => useful.some((l) => l.includes(s))) ?? ",";
  const shaper = useful.some((l) => KEYWORDS.test(l.trim())), read = new Reader(values, separator !== ",");
  if (shaper) readShaper(lines, read); else readCsv(lines, separator, read);
  const { rows, runs, errors } = read, known = new Map(rows.map((r) => [r.name, r]));
  for (const r of rows) if (r.from !== "" && !known.has(r.from)) errors.push({ line: r.line, message: `node ${r.name} starts from ${r.from}, which is not in the table` });
  for (const r of runs) for (const n of new Set(r.nodes)) if (!known.has(n)) errors.push({ line: r.line, message: n === "" ? "there is an empty cell between the nodes" : `there is no node ${n}` });
  if (rows.length > MAX_PIPE_NODES) errors.push({ line: rows[MAX_PIPE_NODES].line, message: `a network has ${MAX_PIPE_NODES} nodes at most` });
  if (errors.length === 0 && runs.length === 0) errors.push({ line: 0, message: rows.length > 0 ? "the table has nodes but no run that joins them" : "the table is empty" });
  if (errors.length > 0) return { errors: errors.sort((a, b) => a.line - b.line) };
  const some = (list: number[]): boolean => list.some((n) => n !== 0);
  const bends = rows.map((r) => r.bend), diameters = runs.map((r) => r.diameter), thicknesses = runs.map((r) => r.thickness);
  const op = validateEditOp({
    op: "pipeNetwork", names: rows.map((r) => r.name), positions: rows.map((r) => r.at), ...(rows.some((r) => r.from !== "") ? { from: rows.map((r) => r.from) } : {}),
    ...(some(bends) ? { bends } : {}), runs: runs.map((r) => r.nodes), ...sizes, ...(some(diameters) ? { diameters } : {}), ...(some(thicknesses) ? { thicknesses } : {}),
    ...(Object.keys(read.exprs).length > 0 ? { exprs: read.exprs } : {}),
  }) as PipeNetworkOp | null;
  if (!op) return { errors: [{ line: 0, message: "the outer diameter and the wall must be positive" }] };
  const plan = planPipeNetwork(op);
  if (!Array.isArray(plan)) return { op };
  const lineOf = (p: PipeProblem): number => (p.run !== undefined ? runs[p.run].line : p.node !== undefined ? known.get(p.node)![p.bend ? "bendLine" : "line"] : 0);
  return { errors: plan.map((p) => ({ line: lineOf(p), message: p.message })).sort((a, b) => a.line - b.line) };
}

export const pipeTableErrorText = (e: PipeTableError): string => (e.line > 0 ? `Line ${e.line}: ${e.message}.` : `${e.message[0].toUpperCase()}${e.message.slice(1)}.`);

/** The network as a table that reads back to the same one. */
export function pipeTableText(op: PipeNetworkOp): string {
  const cell = (path: string, value: number | undefined): string => {
    const expr = op.exprs?.[path];
    if (expr !== undefined) return /[,;\t]/.test(expr) ? `"${expr}"` : expr;
    return value ? String(value) : "";
  };
  const line = (row: string[]): string => row.join(",").replace(/,+$/, "");
  return PIPE_TABLE_HEAD + [
    ...op.names.map((name, i) => line(["node", name, op.from?.[i] ?? "", ...[0, 1, 2].map((k) => cell(`positions[${i}][${k}]`, op.positions[i][k]) || "0"), cell(`bends[${i}]`, op.bends?.[i])])),
    ...op.runs.map((run, r) => line(["run", cell(`diameters[${r}]`, op.diameters?.[r]), cell(`thicknesses[${r}]`, op.thicknesses?.[r]), ...run])),
  ].join("\n") + "\n";
}
