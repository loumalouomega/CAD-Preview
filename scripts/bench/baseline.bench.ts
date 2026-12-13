/** TS-only baselines for every 6.5 candidate (decides what to probe in Rust). */
import { torusSoup, binaryStl, asciiStl, objText, time } from "./fixtures";
import { parseStl } from "../../src/stlParser";
import { parseObj } from "../../src/objParser";
import { weldTriangleSoup, connectedComponents } from "../../src/meshComponents";
import { analyzeMeshTopology } from "../../src/meshTopology";
import { measureDeviation } from "../../src/meshDeviation";
import { analyzePrintability } from "../../src/printability";

const soup = torusSoup(1000, 500); // 1,000,000 triangles
console.log(`triangles: ${soup.length / 9}`);
const bin = binaryStl(soup);
const asc = asciiStl(soup);
time("parseStl binary", () => parseStl(bin));
time("parseStl ascii", () => parseStl(asc), 1);
const { value: welded } = time("weldTriangleSoup", () => weldTriangleSoup(soup));
console.log(`  vertices: ${welded.positions.length / 3}`);
const { value: comps } = time("connectedComponents", () => connectedComponents(welded.indices));
time("analyzeMeshTopology", () => analyzeMeshTopology(welded.positions, welded.indices, comps[0]));
const obj = objText(welded.positions, welded.indices);
time("parseObj", () => parseObj(obj), 1);
const other = weldTriangleSoup(torusSoup(500, 250, 10, 3, 0.01));
time("measureDeviation 20k samples", () => measureDeviation(welded, other, { tolerance: 0.01 }), 1);
time("measureDeviation perCorner", () => measureDeviation(welded, other, { tolerance: 0.01, perCorner: true }), 1);
time("analyzePrintability", () => analyzePrintability(welded), 1);
