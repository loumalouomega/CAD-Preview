/**
 * Roadmap 3.8 probe — small-detail edge suppression evidence. PARTIAL
 * (2026-12-14, opencascade.js 1.1.1; stays probe-gated, narrowed).
 *
 * Hypothesis: a per-edge `detail` flag (both adjacent faces small relative
 * to the model) hides fillet-band clutter without hiding drilled-hole rims
 * or thin features. Measured on bull.stp / 4pinplug.stp / gear.stp /
 * as1_pe.stp over every 2-face edge: min adjacent area / bboxDiagonal^2
 * at tau in {1e-4, 1e-3, 1e-2}, three variants — pure area; extent-guarded
 * (both face bbox diagonals <= 10% of model); guarded + straight-edge only.
 *
 * Verdict: the area-only criterion FAILS the gate — it hides circular
 * hole rims (4pinplug 13, as1_pe 84, gear 32 at tau=1e-2) and edges of
 * large-extent faces (bull 53/53 at 1e-2, all spline faces). Extent
 * guarding alone does not fix the rims (rim faces are small). The
 * guarded+straight variant is safe BY CONSTRUCTION (0 circular, 0
 * large-extent on every fixture) and removes real seam classes where they
 * exist: 4pinplug cylinder|plane straight seams 12/20 at tau=1e-2, as1_pe
 * cylinder|cylinder straight seams 44/58 (plus 24 plane|plane). It removes
 * nothing on bull.stp (every face and curve is a spline — guarded hides 0)
 * or gear.stp (no small straight seams). So: narrowed to uncurved edges
 * only, and worth shipping only as clutter cleanup for analytic bodies.
 *
 * Method notes: adjacency via buildEdgeFaceAdjacency, but pattern-copied
 * geometry (gear teeth share TShapes at different Locations) defeats its
 * IsSame matching — edges are correlated here by centre+extent signature
 * grouping instead. Fillet-seam counts use straight edges adjacent to a
 * cylinder/torus face as the denominator class.
 *
 * Facts are JSON on stderr. Run:
 *   npm run probe -- scripts/probe/examples/occt-detail-edges.ts --run
 */
import { getOcct, readShape, wrapOcctFault } from "../../../src/occtService";
import { buildEdgeFaceAdjacency, enumerateEdges } from "../../../src/edgeEnumeration";
import { collectFaces, faceSurfaceInfo, bboxCenter } from "../../../src/occtOperations";
import { surfacePropertiesAdaptive } from "../../../src/brepGProp";
import { matchSigIndices, type XcafSig } from "../../../src/xcafLayerParts";
import { kernelVersions } from "../../../src/kernelVersions";
import * as fs from "fs";

console.log = console.error.bind(console);
const out = (o: unknown): void => console.error(JSON.stringify(o));
const trunc = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
type Cleanup = Array<{ delete(): void }>;

const FIXTURES = ["bull.stp", "4pinplug.stp", "gear.stp", "as1_pe.stp"];
const TAUS = [1e-4, 1e-3, 1e-2];

async function main(): Promise<void> {
  const oc: Oc = await getOcct(process.cwd());
  out({ versions: kernelVersions() });
  const t0 = Date.now();
  for (const fixture of FIXTURES) {
    const cleanup: Cleanup = [];
    const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
    try {
      const tmp = "/d.stp";
      oc.FS.writeFile(tmp, fs.readFileSync(`examples/STP/${fixture}`));
      const shape = keep(readShape(oc, tmp, "step", cleanup));
      const bboxOf = (s: any) => {
        const box = keep(new oc.Bnd_Box_1());
        oc.BRepBndLib.Add(s, box, false);
        const mn = keep(box.CornerMin());
        const mx = keep(box.CornerMax());
        return { min: [mn.X(), mn.Y(), mn.Z()] as [number, number, number], max: [mx.X(), mx.Y(), mx.Z()] as [number, number, number] };
      };
      const whole = bboxOf(shape);
      const diag = Math.hypot(whole.max[0] - whole.min[0], whole.max[1] - whole.min[1], whole.max[2] - whole.min[2]);

      const faces = collectFaces(oc, shape, cleanup);
      const sigOf = (f: any): XcafSig => {
        const props = keep(new oc.GProp_GProps_1());
        surfacePropertiesAdaptive(oc, f, props);
        return { centre: bboxCenter(oc, f, cleanup), area: props.Mass() };
      };
      const faceSigs = faces.map((f) => sigOf(f));
      const faceTypes = faces.map((f) => faceSurfaceInfo(oc, f, cleanup).type);
      const faceDiags = faces.map((f) => {
        const b = bboxOf(f);
        return Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      });

      const { faces: adjFaces, edgeFaces } = buildEdgeFaceAdjacency(oc, shape, cleanup);
      const adjSigs = adjFaces.map((f) => sigOf(f));
      const adjToFace = matchSigIndices(faceSigs, adjSigs, diag);

      const enumerated = enumerateEdges(oc, shape, cleanup);
      const CIRCLE = oc.GeomAbs_CurveType.GeomAbs_Circle.value;
      const LINE = oc.GeomAbs_CurveType.GeomAbs_Line.value;
      const HASH = 1 << 30;

      interface Row {
        edge: number;
        ratio: number;
        guarded: boolean;
        circular: boolean;
        straight: boolean;
        filletSeam: boolean;
        largeExtent: boolean;
        typePair?: string;
        smallStraight?: boolean;
      }
      const rows: Row[] = [];
      let nonTwoFace = 0;
      const adjEntries = [...edgeFaces.values()].flat();
      const sigKeyOf = (e: any): string => {
        const c = bboxCenter(oc, e, cleanup);
        const b = bboxOf(e);
        const d = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
        const g = Math.max(diag * 1e-3, 1e-9);
        return `${Math.round(c[0] / g)},${Math.round(c[1] / g)},${Math.round(c[2] / g)}|${Math.round(d / (0.01 * Math.max(d, 1e-9)))}`;
      };
      const groupsBySig = new Map<string, { faceIdxs: number[] }>();
      for (const a of adjEntries) {
        const k = sigKeyOf(a.edge);
        const g = groupsBySig.get(k);
        if (g) g.faceIdxs.push(...a.faceIdxs);
        else groupsBySig.set(k, { faceIdxs: [...a.faceIdxs] });
      }
      enumerated.forEach((entry, edgeIdx) => {
        const adj = groupsBySig.get(sigKeyOf(entry.edge));
        if (!adj || adj.faceIdxs.length !== 2) {
          nonTwoFace++;
          return;
        }
        const [fa, fb] = adj.faceIdxs.map((ai) => adjToFace[ai]);
        if (fa < 0 || fb < 0) return;
        const ratio = Math.min(faceSigs[fa].area, faceSigs[fb].area) / (diag * diag);
        const guarded = faceDiags[fa] <= 0.1 * diag && faceDiags[fb] <= 0.1 * diag;
        let circular = false;
        let straight = false;
        try {
          const curve = keep(new oc.BRepAdaptor_Curve_2(entry.edge));
          const ct = curve.GetType().value;
          circular = ct === CIRCLE;
          straight = ct === LINE;
        } catch { /* curve type unreadable: neither */ }
        const types = [faceTypes[fa], faceTypes[fb]];
        const filletSeam =
          straight &&
          ((types[0] === "cylinder" || types[0] === "torus") && types[1] === "plane" ||
            (types[1] === "cylinder" || types[1] === "torus") && types[0] === "plane") &&
          Math.min(faceSigs[fa].area, faceSigs[fb].area) < 0.05 * Math.max(faceSigs[fa].area, faceSigs[fb].area);
        const typePair = [faceTypes[fa], faceTypes[fb]].sort().join("|");
        rows.push({ edge: edgeIdx, ratio, guarded, circular, straight, filletSeam, largeExtent: faceDiags[fa] > 0.1 * diag || faceDiags[fb] > 0.1 * diag, typePair, smallStraight: straight && ratio < 1e-3 });
      });

      const totalFillet = rows.filter((r) => r.filletSeam).length;
      const perTau: Record<string, unknown> = {};
      for (const tau of TAUS) {
        for (const variant of ["area", "guarded", "guardedStraight"] as const) {
          const marked = rows.filter((r) => r.ratio < tau && (variant === "area" || r.guarded) && (variant !== "guardedStraight" || r.straight));
          perTau[`${variant}@${tau}`] = {
            hidden: marked.length,
            pctOf2Face: rows.length ? Number((marked.length / rows.length).toPrecision(3)) : 0,
            circularHidden: marked.filter((r) => r.circular).length,
            largeExtentHidden: marked.filter((r) => r.largeExtent).length,
            filletHidden: marked.filter((r) => r.filletSeam).length,
          };
        }
      }
      const pairHistFull: Record<string, number> = {};
      for (const r of rows) pairHistFull[`${r.typePair ?? "?"}:${r.straight ? "line" : r.circular ? "circle" : "other"}`] = (pairHistFull[`${r.typePair ?? "?"}:${r.straight ? "line" : r.circular ? "circle" : "other"}`] ?? 0) + 1;
      const topPairs = Object.entries(pairHistFull).sort((a, b) => b[1] - a[1]).slice(0, 8);
      out({
        fixture,
        diag: Number(diag.toPrecision(4)),
        faces: faces.length,
        edgesEnumerated: enumerated.length,
        edges2Face: rows.length,
        nonTwoFace,
        filletSeamsTotal: totalFillet,
        straightSmallSeams: rows.filter((r) => r.smallStraight).length,
        topPairs,
        perTau,
      });
      const gsBreak: Record<string, number> = {};
      for (const r of rows.filter((r) => r.ratio < 1e-2 && r.guarded && r.straight)) gsBreak[r.typePair ?? "?"] = (gsBreak[r.typePair ?? "?"] ?? 0) + 1;
      out({ guardedStraightBreakdown: fixture, breakdown: gsBreak });
    } catch (e) {
      out({ fixture, error: typeof e === "number" ? `raw ${e}` : trunc(e) });
    } finally {
      for (let i = cleanup.length - 1; i >= 0; i--) { try { cleanup[i].delete(); } catch { /* owned */ } }
      try { oc.FS.unlink("/d.stp"); } catch { /* not written */ }
    }
  }
  out({ done: true, ms: Date.now() - t0 });
}
main().then(() => process.exit(0), (e) => { console.error("fatal", (e as Error)?.message ?? e); process.exit(1); });
