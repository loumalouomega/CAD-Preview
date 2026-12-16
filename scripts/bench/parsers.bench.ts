/** TS vs Rust/WASM for the PLY and OBJ readers (the Rust/WASM core). */
import { torusSoup, plyAscii, plyBinary, objText, time } from "./fixtures";
import { weldTriangleSoup } from "../../src/meshComponents";
import { parsePlyTs, parsePly } from "../../src/plyParser";
import { parseObjTs, parseObj } from "../../src/objParser";

const w = weldTriangleSoup(torusSoup(1000, 500));
console.log(`triangles: ${w.indices.length / 3}`);
const pa = plyAscii(w.positions, w.indices), pb = plyBinary(w.positions, w.indices), ob = objText(w.positions, w.indices);
time("parsePly ascii  TS", () => parsePlyTs(pa), 3);
time("parsePly ascii  WASM", () => parsePly(pa), 3);
time("parsePly binary TS", () => parsePlyTs(pb), 3);
time("parsePly binary WASM", () => parsePly(pb), 3);
time("parseObj TS", () => parseObjTs(ob), 3);
time("parseObj WASM", () => parseObj(ob), 3);
