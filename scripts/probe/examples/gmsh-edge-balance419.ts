/** Roadmap 4.19 structured edge-count balancer probe.
 * Run: npm run probe -- scripts/probe/examples/gmsh-edge-balance419.ts --run
 * Fixture: two touching boxes (compounded, divisions 4 vs 6 on the shared
 * face loop). Equalities: opposite edges of every quad face. Solve with
 * union-find+median and compare against lp_solve (min sum |x-req|).
 */
import * as fs from "fs";
import { execFileSync } from "child_process";
import { getOcct, readShape } from "../../../src/occtService";
import { collectSolids, collectFaces } from "../../../src/occtOperations";
import { getGmsh } from "../../../src/gmshService";

console.log = console.error.bind(console);
type Keep = { delete(): void };

function orderedFaceEdges(oc: any, face: any, cleanup: Keep[]): any[] {
  const edges: any[] = [];
  const seen = new Set<string>();
  const wireExp = new oc.TopExp_Explorer_2(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_WIRE);
  cleanup.push(wireExp);
  let firstWire = true;
  while (wireExp.More()) {
    const wire = keepC(wireExp.Current(), cleanup);
    const edgeExp = new oc.TopExp_Explorer_2(wire, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_EDGE);
    cleanup.push(edgeExp);
    if (firstWire) {
      while (edgeExp.More()) { edges.push(keepC(edgeExp.Current(), cleanup)); edgeExp.Next(); }
      firstWire = false;
    }
    wireExp.Next();
  }
  void seen;
  return edges;
}
function keepC<T extends Keep>(h: T, cleanup: Keep[]): T { cleanup.push(h); return h; }

function edgeKey(oc: any, e: any, cleanup: Keep[]): string {
  const p1 = keepC(new oc.BRep_Tool.Pnt(oc.TopoDS.Vertex_1(new oc.TopExp_Explorer_2(e, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_VERTEX).Current())), cleanup);
  void p1;
  // Use bbox centre + diagonal as identity (shared edges coincide geometrically).
  const box = keepC(new oc.Bnd_Box_1(), cleanup);
  oc.BRepBndLib.Add(e, box, false);
  const mn = box.CornerMin(); cleanup.push(mn);
  const mx = box.CornerMax(); cleanup.push(mx);
  const r = (v: number) => v.toFixed(6);
  return `${r(Math.min(mn.X(), mx.X()))},${r(Math.min(mn.Y(), mx.Y()))},${r(Math.min(mn.Z(), mx.Z()))}|${r(Math.max(mn.X(), mx.X()))},${r(Math.max(mn.Y(), mx.Y()))},${r(Math.max(mn.Z(), mx.Z()))}`;
}

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  gmsh.clear(); gmsh.model.add("m");
  gmsh.model.occ.addBox(0, 0, 0, 2, 2, 2);
  gmsh.model.occ.addBox(2, 0, 0, 2, 2, 2);
  gmsh.model.occ.synchronize();
  gmsh.write("/twobox.step");
  const stepBytes = gmsh.FS.readFile("/twobox.step") as Uint8Array;
  fs.writeFileSync("/tmp/opencode/twobox.step", stepBytes);

  const oc: any = await getOcct(process.cwd());
  oc.FS.writeFile("/tb.step", stepBytes);
  const cleanup: Keep[] = [];
  const shape = readShape(oc, "/tb.step", "step", cleanup);
  const solids = collectSolids(oc, shape, cleanup);
  const divisions = [4, 6];

  const requests = new Map<string, number>();
  const equalities: Array<[string, string]> = [];
  const faceInfo: Array<{ solid: number; edges: number }> = [];
  solids.forEach((s, si) => {
    const faces = collectFaces(oc, s.solid, cleanup);
    for (const f of faces) {
      const edges = orderedFaceEdges(oc, f, cleanup);
      faceInfo.push({ solid: si, edges: edges.length });
      const keys = edges.map((e) => edgeKey(oc, e, cleanup));
      // Order by chaining endpoints (explorer order is not loop order).
      const endpoints = edges.map((e) => {
        const vs: string[] = [];
        const vexp = new oc.TopExp_Explorer_2(e, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_VERTEX);
        cleanup.push(vexp);
        while (vexp.More()) {
          const v = keepC(vexp.Current(), cleanup);
          const p = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex_1(v));
          vs.push(`${p.X().toFixed(6)},${p.Y().toFixed(6)},${p.Z().toFixed(6)}`);
          vexp.Next();
        }
        return vs;
      });
      const ordered: number[] = [];
      const used = new Set<number>();
      ordered.push(0); used.add(0);
      while (ordered.length < edges.length) {
        const tailEnds = endpoints[ordered[ordered.length - 1]];
        const tail = tailEnds[tailEnds.length - 1];
        let found = -1;
        for (let i = 0; i < edges.length; i++) {
          if (used.has(i)) continue;
          if (endpoints[i].includes(tail)) { found = i; break; }
        }
        if (found < 0) break;
        if (endpoints[found][0] !== tail) endpoints[found].reverse();
        ordered.push(found); used.add(found);
      }
      const loopKeys = ordered.map((i) => keys[i]);
      void loopKeys;
      for (const k of keys) if (!requests.has(k)) requests.set(k, divisions[si]);
      if (loopKeys.length === 4) {
        equalities.push([loopKeys[0], loopKeys[2]]);
        equalities.push([loopKeys[1], loopKeys[3]]);
        const dirOf = (k: string): string => {
          const [a, b] = k.split("|").map((s) => s.split(",").map(Number));
          const d = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
          const ax = d.indexOf(Math.max(...d.map((v) => Math.abs(v))));
          return "XYZ"[ax];
        };
        console.error(JSON.stringify({ face: { solid: si, loop: loopKeys.map(dirOf), explorer: keys.map(dirOf) } }));
      }
    }
  });

  // Union-find + median per component.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    if (parent.get(x) !== x) { /* path halving below */ }
    let y = x;
    while (parent.get(y) !== r) { const n = parent.get(y)!; parent.set(y, r); y = n; }
    void x;
    return r;
  };
  for (const k of requests.keys()) parent.set(k, k);
  for (const [a, b] of equalities) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const comps = new Map<string, string[]>();
  for (const k of requests.keys()) {
    const r = find(k);
    const arr = comps.get(r) ?? [];
    arr.push(k);
    comps.set(r, arr);
  }
  const solved = new Map<string, number>();
  const changed: Array<{ edge: string; from: number; to: number }> = [];
  for (const members of comps.values()) {
    const reqs = members.map((m) => requests.get(m)!).sort((x, y) => x - y);
    const median = reqs[Math.floor((reqs.length - 1) / 2)];
    for (const m of members) {
      solved.set(m, median);
      if (requests.get(m) !== median) changed.push({ edge: m, from: requests.get(m)!, to: median });
    }
  }

  // lp_solve: min sum t_i s.t. x_i - req_i <= t_i, req_i - x_i <= t_i,
  // equalities collapsed per component (one var per component), 2<=x<=64 int.
  const compList = [...comps.values()];
  const compIndex = new Map<string, number>();
  compList.forEach((ms, i) => ms.forEach((m) => compIndex.set(m, i)));
  const objTerms = compList.map((ms, ci) => ms.map((m) => `${requests.get(m)!} xc${ci}`).join(" + "));
  // objective: sum over edges |x_c - req| expanded per edge with signed vars is
  // messy in LP text; instead use per-component cost via auxiliary per edge.
  const lines: string[] = [];
  lines.push("min: " + [...requests.keys()].map((k) => `t_${compIndex.get(k)}_${[...requests.keys()].indexOf(k)}`).join(" + ") + ";");
  // Simpler equivalent: one aux per edge.
  lines.length = 0;
  const edgeList = [...requests.keys()];
  lines.push("min: " + edgeList.map((_, i) => `t${i}`).join(" + ") + ";");
  edgeList.forEach((k, i) => {
    const c = compIndex.get(k)!;
    const req = requests.get(k)!;
    lines.push(`t${i} - xc${c} >= -${req};`);
    lines.push(`t${i} + xc${c} >= ${req};`);
  });
  compList.forEach((_, ci) => { lines.push(`2 <= xc${ci} <= 64;`); });
  lines.push("int " + compList.map((_, ci) => `xc${ci}`).join(", ") + ";");
  fs.writeFileSync("/tmp/opencode/balance.lp", lines.join("\n"));
  let lpOut = "";
  try {
    lpOut = execFileSync("lp_solve", ["/tmp/opencode/balance.lp"], { encoding: "utf8", timeout: 60000 });
  } catch (e) { lpOut = `lp_solve failed: ${(e as Error).message}`; }
  const lpVals: Record<string, number> = {};
  for (const m of lpOut.matchAll(/xc(\d+) = ([0-9.]+)/g)) lpVals[m[1]] = Number(m[2]);

  console.error(JSON.stringify({
    solids: solids.length,
    faces: faceInfo,
    distinctEdges: requests.size,
    equalityPairs: equalities.length,
    components: compList.length,
    componentSizes: compList.map((c) => c.length).sort((a, b) => b - a),
    changedByUnionFind: changed.length,
    unionFindValues: [...new Set(solved.values())].sort(),
    lpValues: Object.values(lpVals).sort((a, b) => a - b),
    lpObjectiveLine: lpOut.split("\n").find((l) => l.startsWith("Objective")),
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? e); process.exit(1); });
