/** Profile target for the edge-walk candidates (draft, region grow, facet merge). */
import { torusSoup, time } from "./fixtures";
import { weldTriangleSoup } from "../../src/meshComponents";
import { analyzeDraft } from "../../src/draftAnalysis";
import { growRegion } from "../../src/meshRegionGrow";
import { planFacetMerge } from "../../src/meshFacetMerge";

const welded = weldTriangleSoup(torusSoup(1000, 500));
const all = Array.from({ length: welded.indices.length / 3 }, (_, i) => i);
const which = process.argv[2] ?? "all";
if (which === "draft" || which === "all") time("analyzeDraft", () => analyzeDraft(welded), 2);
if (which === "grow" || which === "all") time("growRegion", () => growRegion(welded.positions, welded.indices, 0, { angleDeg: 89, maxTriangles: 2_000_000 }), 2);
if (which === "merge" || which === "all") time("planFacetMerge", () => planFacetMerge(welded, all, 5, 0.01), 1);
