import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { planPipeNetwork } from "./pipeNetwork";
import { PIPE_TABLE_EXAMPLE, PIPE_TABLE_HEAD, pipeTableErrorText, pipeTableText, readPipeTable } from "./pipeTable";

const SIZES = { diameter: 20, thickness: 2, create: "pipe" } as const;
const read = (text: string, values = {}): ReturnType<typeof readPipeTable> => readPipeTable(text, SIZES, values);
const good = (text: string, values = {}) => { const r = read(text, values); if ("errors" in r) throw new Error(r.errors.map(pipeTableErrorText).join(" ")); return r.op; };
const bad = (text: string, values = {}): string[] => { const r = read(text, values); return "errors" in r ? r.errors.map(pipeTableErrorText) : []; };

describe("pipe table, CSV", () => {
  it("reads nodes, relative nodes, bends and runs", () => {
    expect(good("kind,name,from,x,y,z,bend\nnode,A,,0,0,0\nnode,B,A,100,0,0,30\n\n# a comment\nnode,C,B,0,80,0\nrun,,,A,B,C\n")).toEqual({
      op: "pipeNetwork", names: ["A", "B", "C"], positions: [[0, 0, 0], [100, 0, 0], [0, 80, 0]], from: ["", "A", "B"], bends: [0, 30, 0], runs: [["A", "B", "C"]], ...SIZES,
    });
  });

  it("reads semicolons with decimal commas, and a file saved by Excel", () => {
    const op = good("\uFEFFnode;A;;0;0;0\r\nnode;B;;100,5;0;0\r\nrun;21,3;2,6;A;B\r\n");
    expect([op.positions[1], op.diameters, op.thicknesses]).toEqual([[100.5, 0, 0], [21.3], [2.6]]);
  });

  it("keeps expressions, and reads them again with other values", () => {
    const text = "node,A,,0,0,0\nnode,B,A,L,0,0,R\nnode,C,B,0,L/2,0\nrun,D,,A,B,C", op = good(text, { L: 100, R: 20, D: 12 });
    expect(op).toMatchObject({ positions: [[0, 0, 0], [100, 0, 0], [0, 50, 0]], bends: [0, 20, 0], diameters: [12], exprs: { "positions[1][0]": "L", "positions[2][1]": "L/2", "bends[1]": "R", "diameters[0]": "D" } });
    expect(good(pipeTableText(op), { L: 100, R: 20, D: 12 })).toEqual(op);
    expect(pipeTableText(op)).toContain("node,B,A,L,0,0,R\n");
  });

  it("names the line of a joint that cannot be divided into blocks", () => {
    const tee = "node,A,,-50,0,0\nnode,O,,0,0,0\nnode,B,,50,0,0\nnode,T,,0,60,0\nrun,,,A,O,B\nrun,12,1,O,T", sizes = { ...SIZES, divided: "square" } as const, r = readPipeTable(tee, sizes);
    expect("errors" in r && r.errors.map(pipeTableErrorText)).toEqual(["Line 2: the pipes at O differ in size, and blocks for hexahedra need equal ones there."]);
    expect(readPipeTable(tee.replace("run,12,1", "run,,"), sizes)).toMatchObject({ op: { divided: "square", names: ["A", "O", "B", "T"] } });
  });

  it("names the line of every fault and returns no network", () => {
    expect(bad("node,A,,0,0,0\nnode,B,Q,100,0,0\nnode,A,,1,1,1\nrun,,,A,Z\npipe,A,B\nnode,C,,1,x y,0")).toEqual([
      "Line 2: node B starts from Q, which is not in the table.", "Line 3: node A is in the table already, on line 1.", "Line 4: there is no node Z.",
      'Line 5: a line starts with node or run, not "pipe".', expect.stringMatching(/^Line 6: /),
    ]);
  });

  it("names the line of a loop of start nodes and of a bend too tight for its leg", () => {
    expect(bad("node,A,,0,0,0\nnode,B,C,1,0,0\nnode,C,B,1,0,0\nrun,,,A,B,C")).toEqual(["Line 2: the position of B depends on C depends on B.", "Line 3: the position of C depends on B depends on C."]);
    expect(bad("node,A,,0,0,0\nnode,B,,25,0,0,30\nnode,C,,25,80,0\nrun,,,A,B,C")).toEqual(["Line 2: the pipe A–B is 25 long, but its bend needs 30 at B."]);
  });

  it("says what is missing from an empty table", () => {
    expect(bad("")).toEqual(["The table is empty."]);
    expect(bad("node,A,,0,0,0")).toEqual(["The table has nodes but no run that joins them."]);
  });

  it("has an example that can be built", () => {
    const sizes = { diameter: 48.3, thickness: 2.6, create: "pipe" } as const, first = readPipeTable(PIPE_TABLE_EXAMPLE, sizes);
    expect(first).toMatchObject({ op: { op: "pipeNetwork" } });
    if ("op" in first) expect(readPipeTable(pipeTableText(first.op), sizes)).toEqual(first);
  });
});

it("reads the example of the guide", () => {
  const guide = readFileSync("doc/getting-started.md", "utf8"), text = /```csv\n(# node, name, from[\s\S]*?)```/.exec(guide)![1];
  expect(text.startsWith(PIPE_TABLE_HEAD)).toBe(true);
  expect(readPipeTable(text, { diameter: 48.3, thickness: 2.6, create: "pipe" })).toMatchObject({ op: { names: ["A", "B", "C", "D", "E"] } });
});

/** The network of SHAPER's own example, in the two ways its text files can give the runs. */
const SHAPER_NODES = `nodes section
N1 - 0. 0. 0.
N2 - 10. -10. 0.
N3 - 15. -15. 0.
N4 - 20. -20. 0.
N5 - 21. -21. 10.
N6 - 30. -21. 10.
N7 - 30. -10. 10.
N8 - 30. -5. 10.
N9 - 30. 0. 10.
NA N2 -5. -5. 10.
NB NA 0. 5. 10.
NC - 30. -10. 20.
ND NC 5. 5. 5.
NE ND 5. 5. 5.
#
fillets section
N2 angular_connection
N4 radius=1.
N5 angular_connection
N6 radius=2.
`;

describe("pipe table, SHAPER text", () => {
  const byLine = `${SHAPER_NODES}#\nconnectivity section\nmethod=par_ligne\nN1 N2 N3 N4 N5 N6 N7 N8 N9\nNB NA N2\nN7 NC ND NE\n`;
  const byPair = `${SHAPER_NODES}connectivity section\nmethod=2par2\n${["N1 N2", "N2 N3", "N3 N4", "N4 N5", "N5 N6", "N6 N7", "N7 N8", "N8 N9", "NB NA", "NA N2", "N7 NC", "NC ND", "ND NE"].join("\n")}\n`;
  const small = { diameter: 1, thickness: 0.1, create: "fluid" } as const;

  it("reads both kinds of run as the same pipes", () => {
    const plans = [byLine, byPair].map((t) => { const r = readPipeTable(t, small); if ("errors" in r) throw new Error(r.errors.map(pipeTableErrorText).join(" ")); return planPipeNetwork(r.op); });
    for (const p of plans) {
      if (Array.isArray(p)) throw new Error("not built");
      expect(p.ends.map((e) => e.node)).toEqual(["N1", "N9", "NB", "NE"]);
      expect([p.bends, p.groups]).toEqual([2, 1]);
      // Straight lengths between the nodes, less the corners that the two bends cut.
      expect(p.totals[0].length).toBeCloseTo(117.9669, 3);
    }
  });

  it("names the line of a fillet on an unknown node", () => {
    const r = readPipeTable(byLine.replace("N6 radius=2.", "N66 radius=2."), small);
    expect("errors" in r && r.errors.map(pipeTableErrorText)).toEqual(["Line 21: there is no node N66."]);
  });
});
