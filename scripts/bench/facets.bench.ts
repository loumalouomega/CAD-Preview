/** TS vs Rust/WASM for the webview's `segmentCoplanarFacets` (the Rust/WASM core). */
import * as THREE from "three";
import { torusSoup, time } from "./fixtures";
import { weldTriangleSoup } from "../../src/meshComponents";
import { loadCadCore } from "../../src/cadCoreWasm";
import { segmentCoplanarFacetsTs, segmentCoplanarFacetsWasm } from "../../src/webview/meshFacets";

const w = weldTriangleSoup(torusSoup(400, 200)); // 160k triangles
const g = new THREE.BufferGeometry();
g.setAttribute("position", new THREE.BufferAttribute(w.positions, 3));
g.setIndex(Array.from(w.indices));
console.log(`triangles: ${w.indices.length / 3}`);
const a = time("segmentCoplanarFacets TS", () => segmentCoplanarFacetsTs(g), 1);
const mod = loadCadCore()!;
const b = time("segmentCoplanarFacets WASM", () => segmentCoplanarFacetsWasm(mod, g), 3);
console.log(JSON.stringify(a.value) === JSON.stringify(b.value) ? "identical" : "DIFFERENT");
console.log(`ratio ${(a.ms / b.ms).toFixed(2)}x`);
