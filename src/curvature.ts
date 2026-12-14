import { getOcct, wrapOcctFault, readShape } from "./occtService";
import { applyEditsBRep, collectFaces } from "./occtOperations";
import { extractFaceGeometry } from "./meshExtract";
import { tessellationParamsFor, type TessellationQuality } from "./tessellationQuality";
import type { EditOp, OpOutcome } from "./editOps";
import type { CadFormat } from "./fileRouter";

type BRepFormat = Extract<CadFormat, "step" | "iges" | "brep" | "csg">;
type Cleanup = Array<{ delete(): void }>;

export interface CurvatureFaceFact {
  faceId: string;
  /** Smallest |1/κ| over defined samples (mm), or `null` when no sample defines a radius (planes). */
  minRadiusMm: number | null;
  /** Vertices with defined curvature. */
  samples: number;
  /** Vertices where curvature is undefined (poles/seams) or UVs are absent. */
  undefinedSamples: number;
}

export interface CurvatureResult {
  faces: CurvatureFaceFact[];
  /** Per-corner soup aligned with `positions` (overlay only, when requested). Undefined curvature is NaN. */
  overlay?: {
    positions: Float32Array;
    gaussian: Float32Array;
    mean: Float32Array;
    max: Float32Array;
    min: Float32Array;
  };
  /** Iso-U/iso-V polylines as segment soup (xyz pairs), when requested. */
  isoLines?: Float32Array;
  warnings: string[];
}

/**
 * Per-vertex principal-curvature evaluation for a B-rep source (roadmap
 * "Curvature, minimum radius and isocurve overlays", admitted on probe
 * `occt-curvature.ts`): replays `ops`, tessellates at the requested
 * preset, then evaluates `GeomLProp_SLProps_1` at each triangulation
 * vertex's `UVNode` UV. Signs follow each surface's own orientation (as
 * read, never normalized). The overlay arrays are soup-expanded per corner
 * so they align 1:1 with `positions` for the colour-field overlay.
 */
export async function computeCurvature(
  extensionPath: string,
  bytes: Uint8Array,
  format: BRepFormat,
  ops: EditOp[],
  opts: { overlay?: boolean; iso?: boolean; quality?: TessellationQuality } = {}
): Promise<CurvatureResult> {
  const oc: any = await getOcct(extensionPath);
  const cleanup: Cleanup = [];
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const tmp = `/cu.${format === "step" ? "step" : format}`;
  try {
    oc.FS.writeFile(tmp, bytes.slice());
    const base = keep(readShape(oc, tmp, format, cleanup));
    const outcomes: OpOutcome[] = [];
    const shape = keep(applyEditsBRep(oc, base, ops, cleanup, outcomes));
    const warnings: string[] = [];
    for (const o of outcomes) {
      if (!o.applied && !o.suppressed) warnings.push(`op ${o.index} (${(ops[o.index] as { op?: string })?.op}) did not apply: ${o.diagnostic ?? "no reason"}`);
    }

    const params = tessellationParamsFor(opts.quality ?? "standard");
    keep(new oc.BRepMesh_IncrementalMesh_2(shape, params.linearDeflection, false, params.angularDeflectionRad, true));

    const faces = collectFaces(oc, shape, cleanup);
    const facts: CurvatureFaceFact[] = [];
    const soupPos: number[] = [];
    const soupGauss: number[] = [];
    const soupMean: number[] = [];
    const soupMax: number[] = [];
    const soupMin: number[] = [];
    const isoPts: number[] = [];

    faces.forEach((face, faceIdx) => {
      const faceId = `face-${faceIdx}`;
      const loc = keep(new oc.TopLoc_Location_1());
      const handle = oc.BRep_Tool.Triangulation(face, loc);
      if (!handle || handle.IsNull()) {
        facts.push({ faceId, minRadiusMm: null, samples: 0, undefinedSamples: 0 });
        return;
      }
      const tri = handle.get();
      const isReversed = face.Orientation_1().value === oc.TopAbs_Orientation.TopAbs_REVERSED.value;
      const trsf = loc.IsIdentity() ? null : loc.Transformation();
      if (trsf) cleanup.push(trsf);
      const m = trsf
        ? [
            trsf.Value(1, 1), trsf.Value(1, 2), trsf.Value(1, 3), trsf.Value(1, 4),
            trsf.Value(2, 1), trsf.Value(2, 2), trsf.Value(2, 3), trsf.Value(2, 4),
            trsf.Value(3, 1), trsf.Value(3, 2), trsf.Value(3, 3), trsf.Value(3, 4),
          ]
        : null;
      const trsfAdapter = m
        ? {
            TransformCoord(x: number, y: number, z: number): [number, number, number] {
              return [
                m[0] * x + m[1] * y + m[2] * z + m[3],
                m[4] * x + m[5] * y + m[6] * z + m[7],
                m[8] * x + m[9] * y + m[10] * z + m[11],
              ];
            },
          }
        : null;
      const buffers = extractFaceGeometry(tri, trsfAdapter, isReversed);
      const n = tri.NbNodes();
      const hasUV = typeof tri.HasUVNodes === "function" ? tri.HasUVNodes() : true;
      const surface = oc.BRep_Tool.Surface_2(face);
      cleanup.push(surface);
      const gauss = new Float32Array(n).fill(NaN);
      const mean = new Float32Array(n).fill(NaN);
      const kmax = new Float32Array(n).fill(NaN);
      const kmin = new Float32Array(n).fill(NaN);
      let samples = 0;
      let maxAbsK = 0;
      const surfObj = surface?.get ? surface.get() : surface;
      for (let i = 1; i <= n; i++) {
        if (!hasUV) break;
        let uv: [number, number] | null = null;
        try {
          const p = tri.UVNode(i);
          if (p) { uv = [p.X(), p.Y()]; cleanup.push(p); }
        } catch { /* undefined below */ }
        if (!uv) continue;
        try {
          const pr = keep(new oc.GeomLProp_SLProps_1(surface, uv[0], uv[1], 1, 1e-6));
          if (!pr.IsCurvatureDefined()) continue;
          const mx = pr.MaxCurvature();
          const mn = pr.MinCurvature();
          gauss[i - 1] = pr.GaussianCurvature();
          mean[i - 1] = pr.MeanCurvature();
          kmax[i - 1] = mx;
          kmin[i - 1] = mn;
          samples++;
          maxAbsK = Math.max(maxAbsK, Math.abs(mx), Math.abs(mn));
        } catch { /* undefined at this vertex */ }
      }
      facts.push({
        faceId,
        minRadiusMm: maxAbsK > 0 && Number.isFinite(maxAbsK) ? 1 / maxAbsK : null,
        samples,
        undefinedSamples: n - samples,
      });
      if (opts.overlay) {
        const { positions, indices } = buffers;
        for (let c = 0; c < indices.length; c++) {
          const vi = indices[c];
          soupPos.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
          soupGauss.push(gauss[vi]);
          soupMean.push(mean[vi]);
          soupMax.push(kmax[vi]);
          soupMin.push(kmin[vi]);
        }
      }
      if (opts.iso && surfObj) {
        try {
          const ad = keep(new oc.BRepAdaptor_Surface_2(face, true));
          const u1 = ad.FirstUParameter(), u2 = ad.LastUParameter();
          const v1 = ad.FirstVParameter(), v2 = ad.LastVParameter();
          const addCurve = (curveHandle: any) => {
            const curve = curveHandle?.get ? curveHandle.get() : curveHandle;
            cleanup.push(curveHandle);
            const f = curve.FirstParameter(), l = curve.LastParameter();
            if (!Number.isFinite(f) || !Number.isFinite(l) || l <= f) return;
            let prev: [number, number, number] | null = null;
            for (let k = 0; k <= 24; k++) {
              const p = keep(curve.Value(f + ((l - f) * k) / 24));
              const raw: [number, number, number] = [p.X(), p.Y(), p.Z()];
              const pt: [number, number, number] = trsfAdapter ? trsfAdapter.TransformCoord(raw[0], raw[1], raw[2]) : raw;
              if (prev) isoPts.push(prev[0], prev[1], prev[2], pt[0], pt[1], pt[2]);
              prev = pt;
            }
          };
          for (const fu of [0.15, 0.35, 0.5, 0.65, 0.85]) addCurve(surfObj.UIso(u1 + fu * (u2 - u1)));
          for (const fv of [0.15, 0.35, 0.5, 0.65, 0.85]) addCurve(surfObj.VIso(v1 + fv * (v2 - v1)));
        } catch { /* iso-lines are best-effort per face */ }
      }
    });

    return {
      faces: facts,
      ...(opts.overlay
        ? {
            overlay: {
              positions: Float32Array.from(soupPos),
              gaussian: Float32Array.from(soupGauss),
              mean: Float32Array.from(soupMean),
              max: Float32Array.from(soupMax),
              min: Float32Array.from(soupMin),
            },
          }
        : {}),
      ...(opts.iso ? { isoLines: Float32Array.from(isoPts) } : {}),
      warnings,
    };
  } catch (err) {
    throw wrapOcctFault(err);
  } finally {
    for (let i = cleanup.length - 1; i >= 0; i--) {
      try { cleanup[i].delete(); } catch { /* already freed with its owner */ }
    }
    try { oc.FS.unlink(tmp); } catch { /* not written */ }
  }
}
