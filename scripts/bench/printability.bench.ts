/** Where `analyzePrintability` spends its time on 1M triangles (Rust/WASM core probe). */
import { torusSoup, time } from "./fixtures";
import { weldTriangleSoup } from "../../src/meshComponents";
import { analyzePrintability } from "../../src/printability";
import { buildTriangleGrid, castRay } from "../../src/triangleRay";

const welded = weldTriangleSoup(torusSoup(1000, 500));
time("analyzePrintability", () => analyzePrintability(welded), 3);
const { value: grid } = time("buildTriangleGrid (triangleRay)", () => buildTriangleGrid(welded.positions, welded.indices), 3);
time("castRay x 20k", () => { for (let i = 0; i < 20000; i++) castRay(grid, [10 + Math.cos(i), Math.sin(i), 0], [1, 0, 0]); }, 3);
