/** Physics-calibrated size presets: curvature sizing (Mesh.MeshSizeFromCurvature) on
 * bull.stp and graded transfinite divisions on block.stp.
 * Run: npm run probe -- scripts/probe/examples/physics-size-412b.ts --run */
import * as fs from "fs";
import { generateMesh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS, type MeshOptions } from "../../../src/meshOptions";
import type { Part } from "../../../src/protocol";

console.log = console.error.bind(console);
const ext = process.cwd();
const bull = new Uint8Array(fs.readFileSync("examples/STP/bull.stp"));
const block = new Uint8Array(fs.readFileSync("examples/STP/block.stp"));

async function main(): Promise<void> {
  const base = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 20, sizeMin: 0 };
  const uniform = await generateMesh(ext, { kind: "brep", stepBytes: bull }, base, []);
  const curved = await generateMesh(ext, { kind: "brep", stepBytes: bull }, { ...base, curvatureElements: 21 } as MeshOptions, []);
  console.error("curvature", JSON.stringify({ uniform: uniform.elementCount, curved: curved.elementCount, uniformMin: uniform.quality?.min, curvedMin: curved.quality?.min }));

  const part = (structured?: { divisions: number; grading?: number }): Part => ({
    name: "Block", color: "#888888", volumes: ["solid-0"], surfaces: [], lines: [], points: [],
    ...(structured ? { meshStructured: structured } : {}),
  });
  const flat = await generateMesh(ext, { kind: "brep", stepBytes: block }, { ...base, sizeMax: 5 }, [part({ divisions: 6 })]);
  const graded = await generateMesh(ext, { kind: "brep", stepBytes: block }, { ...base, sizeMax: 5 }, [part({ divisions: 6, grading: 1.5 })]);
  console.error("structured", JSON.stringify({ flatEls: flat.elementCount, gradedEls: graded.elementCount, flatNodes: flat.nodeCount, gradedNodes: graded.nodeCount, flatMin: flat.quality?.min, gradedMin: graded.quality?.min }));
  // Compare node coordinate spreads along an axis: uniform vs graded should differ.
  const xs = (r: typeof flat) => [...new Set(Array.from(r.positions).map((v, i) => (i % 3 === 0 ? Number(v.toFixed(4)) : NaN)).filter(Number.isFinite).map((v) => Number(v.toFixed(4))))].sort((a, b) => a - b);
  const g = xs(graded);
  console.error("graded-x-sample", JSON.stringify({ count: g.length, minGap: g.length > 1 ? Math.min(...g.slice(1).map((v, i) => v - g[i])) : null, maxGap: g.length > 1 ? Math.max(...g.slice(1).map((v, i) => v - g[i])) : null }));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.stack ?? e); process.exit(1); });
