/**
 * Replicate the shipped swept generate end-to-end via gmshService.generateMesh
 * and inspect counts + element types from the returned MSH text.
 * Run: npm run probe -- scripts/probe/examples/gmsh-swept-shipped.ts --run
 */
import * as fs from "fs";
import { generateMesh, getGmsh, resetGmsh } from "../../../src/gmshService";
import { DEFAULT_MESH_OPTIONS } from "../../../src/meshOptions";

console.log = console.error.bind(console);

async function main(): Promise<void> {
  const gmsh: any = await getGmsh(process.cwd());
  const stepBytes = fs.readFileSync("examples/STP/block.stp");
  const options = { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, sizeMax: 2, sizeMin: 0 };
  const parts = [{
    name: "Block", color: "#ff8800", volumes: ["solid-0"], surfaces: [], lines: [], points: [],
    meshSwept: { layers: 3 },
  }] as any;
  // Preceding run like the smoke's hex-dominant block, same singleton.
  const pre: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any,
    { ...DEFAULT_MESH_OPTIONS, dimension: 3 as const, elementShape: "hexDominant" } as any, []);
  console.error(JSON.stringify({ preNodes: pre.nodeCount }));
  gmsh.option.setNumber("Mesh.Algorithm3D", 1);
  gmsh.option.setNumber("Mesh.Recombine3DAll", 0);
  const res: any = await generateMesh(process.cwd(), { kind: "brep", stepBytes, format: "step" } as any, options as any, parts);
  const elSection = (res.mshText as string).split("$Elements")[1]?.split("$EndElements")[0] ?? "";
  const lines = elSection.split("\n").filter((l) => l.trim() !== "");
  const blockCounts: Record<string, number> = {};
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].trim().split(/\s+/).map(Number);
    if (p.length === 4 && (p[0] === 2 || p[0] === 3)) blockCounts[p[2]] = (blockCounts[p[2]] ?? 0) + p[3];
  }
  const liveNodes = gmsh.model.mesh.getNodes(-1, -1, false, false) as { nodeTags: number[] };
  const liveEls = gmsh.model.mesh.getElements(-1, -1) as { elementTypes: number[]; nodeTags: number[][] };
  const liveTypes = liveEls.elementTypes.map((ty, k) => `${ty}:${liveEls.nodeTags[k].length}`);
  console.error(JSON.stringify({
    nodeCount: res.nodeCount, elementCount: res.elementCount, warnings: res.warnings,
    mshBlocks: blockCounts, liveNodes: liveNodes.nodeTags.length, liveTypes,
    entities3d: gmsh.model.getEntities(3).dimTags, entities2dCount: (gmsh.model.getEntities(2).dimTags as number[]).length / 2,
  }, null, 1));
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error).stack ?? (e as Error).message ?? e); process.exit(1); });
