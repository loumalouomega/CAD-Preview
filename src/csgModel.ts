/**
 * Kernel-side `.csg` geometry builder — walks `csgImport.ts`'s AST with LIVE
 * OCCT handles and returns one `TopoDS_Shape` (a compound, possibly empty).
 * Called from `loadBRep`/`exportBRep`'s `"csg"` branches; the `.csg` document's
 * base shape is OPAQUE (like a STEP import — user edits layer on top via the
 * sidecar, the parsed structure is not itself an edit history). See
 * `csgImport.ts` for why lowering to `EditOp`s was rejected (index
 * simulation fragility, shear, `addPolyhedron`-needs-an-icon).
 *
 * Every OCCT call shape below was probed live before writing (see the
 * session's throwaway `csg-probe*.cjs` scripts, not committed):
 * - empty compound + `applyEditsBRep`-free direct build: `TopoDS_Compound` +
 *   `BRep_Builder.MakeCompound` + per-node solids, union volume exact.
 * - primitives: `BRepPrimAPI_MakeBox_3(pnt, pnt)` (same overload booleans
 *   use), `MakeSphere_5`, `MakeCylinder_3(ax2, r, h)`, `MakeCone_3`,
 *   `MakeTorus_5` — the exact suffixes `occtOperations.ts` uses.
 * - booleans: `BRepAlgoAPI_{Fuse,Cut,Common}_3(a, b).Shape()` + `IsDone()`
 *   gate; operands compounded first (the `booleanSolids` skeleton).
 * - transforms: EVERYTHING (rigid, scale, mirror, shear) through ONE path —
 *   `gp_GTrsf_1` + `SetValue(r, c, v)` (1-based 3×4) +
 *   `BRepBuilderAPI_GTransform_2(shape, g, true)` — verified for
 *   near-identity (float noise `2.22045e-16`), scale-×2 (volume doubles
 *   exactly), and mirror (volume stays positive). No rigid/non-rigid split,
 *   no Euler decomposition into op-shaped pieces.
 * - polyhedron: per-face `MakeWire_1` + `MakeEdge_3` + `MakeFace_15(wire,
 *   true)`, then `BRepBuilderAPI_Sewing(1e-6, true, true, true, false)` +
 *   `Perform(Handle_Message_ProgressIndicator_1)` + `NbFreeEdges() == 0`
 *   gate (the promotion pipeline's own closure check) + `MakeSolid_3` +
 *   orientation fix (below). Verified: square pyramid sews to 0 free edges.
 * - N-gon prism (faceted cylinders): wire + face + `MakePrism_1`, volume
 *   exact vs analytic `(N/2)r²sin(2π/N)h` — the `addPrism` recipe.
 *
 * Memory discipline: every created handle is pushed into `cleanup` (the
 * `meshExtract.ts`/`occtOperations.ts` convention); the RETURNED shape is
 * also in `cleanup` — its lifetime belongs to the caller, exactly like
 * `applyEditsBRep`'s contract.
 */

import { rethrowKernelFault } from "./occtExceptions";
import { signedArea2d } from "./loopAreas";
import type { CsgNode } from "./csgImport";
import { resolveSegments } from "./csgImport";
import { buildFlatFace } from "./occtOperations";
import { parseCsgColor, type CsgColorGroup } from "./csgColorParts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oc = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shape = any;
type Cleanup = Array<{ delete(): void }>;

const SEW_TOL = 1e-6;
/** Last row a `gp_GTrsf` can represent — anything else is projective. */
const AFFINE_LAST_ROW: [number, number, number, number] = [0, 0, 0, 1];

function keep<T extends { delete(): void }>(cleanup: Cleanup, h: T): T {
  cleanup.push(h);
  return h;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asVec3(v: unknown): [number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const [a, b, c] = v as unknown[];
  if (typeof a !== "number" || typeof b !== "number" || typeof c !== "number") return null;
  if (![a, b, c].every(Number.isFinite)) return null;
  return [a, b, c];
}

function pnt(oc: Oc, p: [number, number, number], cleanup: Cleanup): unknown {
  return keep(cleanup, new oc.gp_Pnt_3(p[0], p[1], p[2]));
}

/** Canonical "positive" orientation — the same rule `occtOperations.ts`'s
 * (private) `orientPositiveVolume` enforces for thin features: a reversed
 * solid reports NEGATIVE volume into every consumer, so flip it. Probed:
 * a CCW-wound pyramid sews to volume −266.67 without this. */
function orientPositive(oc: Oc, solid: Shape, cleanup: Cleanup): Shape | null {
  const props = keep(cleanup, new oc.GProp_GProps_1());
  oc.BRepGProp.VolumeProperties2(solid, props, 1e-3, false, false);
  const v = props.Mass() as number;
  if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return null;
  return v < 0 ? keep(cleanup, solid.Reversed()) : solid;
}

function compoundOf(oc: Oc, shapes: Shape[], cleanup: Cleanup): Shape {
  const comp = keep(cleanup, new oc.TopoDS_Compound());
  const builder = keep(cleanup, new oc.BRep_Builder());
  builder.MakeCompound(comp);
  for (const s of shapes) {
    if (s == null) continue;
    if (typeof s.IsNull === "function" && s.IsNull()) continue;
    builder.Add(comp, s);
  }
  return comp;
}

function emptyCompound(oc: Oc, cleanup: Cleanup): Shape {
  const comp = keep(cleanup, new oc.TopoDS_Compound());
  keep(cleanup, new oc.BRep_Builder()).MakeCompound(comp);
  return comp;
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

function buildBox(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void): Shape | null {
  const s = node.params["size"] ?? node.params["#0"];
  let size: [number, number, number] | null = null;
  if (typeof s === "number") size = [s, s, s];
  else if (Array.isArray(s) && s.length === 3) size = asVec3(s as unknown);
  if (!size || size.some((x) => !(x > 0))) { warn(`cube with non-positive/unparseable size — skipping`); return null; }
  const center = node.params["center"] === true;
  const c: [number, number, number] = center ? [0, 0, 0] : [size[0] / 2, size[1] / 2, size[2] / 2];
  const mk = keep(cleanup, new oc.BRepPrimAPI_MakeBox_3(
    pnt(oc, [c[0] - size[0] / 2, c[1] - size[1] / 2, c[2] - size[2] / 2], cleanup),
    pnt(oc, [c[0] + size[0] / 2, c[1] + size[1] / 2, c[2] + size[2] / 2], cleanup),
  ));
  return mk.Shape();
}

function buildSphere(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void, useMaxFN: number): Shape | null {
  const p = node.params;
  let r = num(p["r"]) ?? (num(p["d"]) !== undefined ? (num(p["d"]) as number) / 2 : undefined);
  if (!(r !== undefined && r > 0)) { warn(`sphere with unparseable radius — skipping`); return null; }
  const n = resolveSegments(r, num(p["$fn"]), num(p["$fa"]), num(p["$fs"]));
  if (n <= useMaxFN) {
    warn(`sphere(r=${r}, $fn=${num(p["$fn"]) ?? 0}) is a ${n}-segment faceted solid in OpenSCAD — importing analytic (chord error ${(r * (1 - Math.cos(Math.PI / n))).toPrecision(3)}mm)`);
  }
  const mk = keep(cleanup, new oc.BRepPrimAPI_MakeSphere_5(pnt(oc, [0, 0, 0], cleanup), r));
  return mk.Shape();
}

function buildCylinder(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void, useMaxFN: number): Shape | null {
  const p = node.params;
  const h = num(p["h"]) ?? num(p["height"]);
  if (!(h !== undefined && h > 0)) { warn(`cylinder with unparseable height — skipping`); return null; }
  let r1 = num(p["r1"]) ?? (num(p["d1"]) !== undefined ? (num(p["d1"]) as number) / 2 : undefined);
  let r2 = num(p["r2"]) ?? (num(p["d2"]) !== undefined ? (num(p["d2"]) as number) / 2 : undefined);
  const r = num(p["r"]) ?? (num(p["d"]) !== undefined ? (num(p["d"]) as number) / 2 : undefined);
  if (r !== undefined) { r1 = r; r2 = r; }
  if (!(r1 !== undefined && r2 !== undefined && r1 >= 0 && r2 >= 0 && (r1 > 0 || r2 > 0))) {
    warn(`cylinder with unparseable radii — skipping`);
    return null;
  }
  const center = p["center"] === true;
  const base: [number, number, number] = center ? [0, 0, -h / 2] : [0, 0, 0];
  const ax2 = keep(cleanup, new oc.gp_Ax2_3(pnt(oc, base, cleanup), keep(cleanup, new oc.gp_Dir_4(0, 0, 1))));
  const rMax = Math.max(r1, r2);
  const n = resolveSegments(rMax, num(p["$fn"]), num(p["$fa"]), num(p["$fs"]));
  if (r1 === r2 && n <= useMaxFN) {
    // Faithful N-gon prism. OpenSCAD starts its first polygon vertex at +X;
    // so does this loop — orientation matches by construction.
    return buildNgonPrism(oc, base, r1, n, h, cleanup);
  }
  if (r1 === r2) {
    warn(`cylinder(r=${r1}, $fn=${num(p["$fn"]) ?? 0} → ${n} segments) above useMaxFN=${useMaxFN} — importing analytic (chord error ${(r1 * (1 - Math.cos(Math.PI / n))).toPrecision(3)}mm)`);
    return keep(cleanup, new oc.BRepPrimAPI_MakeCylinder_3(ax2, r1, h)).Shape();
  }
  if (n <= useMaxFN) warn(`tapered cylinder(r1=${r1}, r2=${r2}, ${n} segments) is faceted in OpenSCAD — importing analytic frustum`);
  return keep(cleanup, new oc.BRepPrimAPI_MakeCone_3(ax2, r1, r2, h)).Shape();
}

/** Regular N-gon prism, base at `base`, axis +Z — the `addPrism` recipe
 * (`occtOperations.ts`), restricted to the axis OpenSCAD cylinders use. */
function buildNgonPrism(
  oc: Oc, base: [number, number, number], radius: number, sides: number, height: number, cleanup: Cleanup,
): Shape | null {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    pts.push([base[0] + radius * Math.cos(a), base[1] + radius * Math.sin(a), base[2]]);
  }
  const wireMk = keep(cleanup, new oc.BRepBuilderAPI_MakeWire_1());
  for (let i = 0; i < pts.length; i++) {
    const e = keep(cleanup, new oc.BRepBuilderAPI_MakeEdge_3(pnt(oc, pts[i], cleanup), pnt(oc, pts[(i + 1) % pts.length], cleanup)));
    wireMk.Add_1(e.Edge());
  }
  if (!wireMk.IsDone()) return null;
  const faceMk = keep(cleanup, new oc.BRepBuilderAPI_MakeFace_15(wireMk.Wire(), true));
  const face = faceMk.Face();
  const vec = keep(cleanup, new oc.gp_Vec_4(0, 0, height));
  return keep(cleanup, new oc.BRepPrimAPI_MakePrism_1(face, vec, false, true)).Shape();
}

// ---------------------------------------------------------------------------
// 2D profiles — linear_extrude / rotate_extrude children (the node-coverage
// extension of the OpenSCAD support feature). A 2D node is only ever built through here, never as a
// standalone solid: 2D has no volume, so a bare square/circle/polygon under
// a union (or at top level) stays skipped, same as before.
// ---------------------------------------------------------------------------

type Point2 = [number, number];
type Vec3 = [number, number, number];

interface ProfileLoops2D {
  outer: Point2[];
  holes: Point2[][];
}

function normalizeLoop(loop: Point2[]): Point2[] {
  return signedArea2d(loop) < 0 ? [...loop].reverse() : loop;
}

/** 2D profile loops for a polygon/square/circle node: outer boundary plus any
 * `polygon(paths=...)` holes, or null (warning already issued). The first
 * path is the outline and the rest are holes, the OpenSCAD convention. */
function profileLoops2D(node: CsgNode, warn: (m: string) => void, useMaxFN: number): ProfileLoops2D | null {
  const p = node.params;
  if (node.name === "polygon") {
    const raw = p["points"];
    if (!Array.isArray(raw) || raw.length < 6 || raw.length % 2 !== 0) {
      warn(`polygon() with <3 points — skipping`);
      return null;
    }
    if (raw.some((x) => typeof x !== "number" || !Number.isFinite(x))) {
      warn(`polygon() with non-numeric points — skipping`);
      return null;
    }
    const points: Point2[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) points.push([raw[i] as number, raw[i + 1] as number]);
    if (node.paths !== undefined) {
      if (node.paths.length === 0) { warn(`polygon() with empty paths= — skipping`); return null; }
      const loops: Point2[][] = [];
      for (let pi = 0; pi < node.paths.length; pi++) {
        const path = node.paths[pi];
        if (!Array.isArray(path) || path.length < 3) {
          warn(`polygon() paths[${pi}] has <3 indices — skipping`);
          return null;
        }
        const loop: Point2[] = [];
        for (const idx of path) {
          if (!Number.isInteger(idx) || idx < 0 || idx >= points.length) {
            warn(`polygon() paths[${pi}] index ${String(idx)} is out of range — skipping`);
            return null;
          }
          loop.push(points[idx]);
        }
        loops.push(normalizeLoop(loop));
      }
      return { outer: loops[0], holes: loops.slice(1) };
    }
    if ("paths" in p) { warn(`polygon() paths= could not be parsed — skipping`); return null; }
    return { outer: normalizeLoop(points), holes: [] };
  }
  if (node.name === "square") {
    const s = p["size"];
    let w: number | undefined;
    let h: number | undefined;
    if (typeof s === "number") { w = s; h = s; }
    else if (Array.isArray(s) && s.length === 2) { w = num(s[0]); h = num(s[1]); }
    if (!(w !== undefined && h !== undefined && w > 0 && h > 0)) {
      warn(`square() with non-positive/unparseable size — skipping`);
      return null;
    }
    const centered = p["center"] === true;
    const x0 = centered ? -w / 2 : 0;
    const y0 = centered ? -h / 2 : 0;
    return { outer: normalizeLoop([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]), holes: [] };
  }
  if (node.name === "circle") {
    const r = num(p["r"]) ?? (num(p["d"]) !== undefined ? (num(p["d"]) as number) / 2 : undefined);
    if (!(r !== undefined && r > 0)) { warn(`circle() with non-positive/unparseable radius — skipping`); return null; }
    // Always the N-gon OpenSCAD actually draws (never an analytic face whose
    // wall would deviate from the authored outline everywhere): first vertex
    // at +X, the `buildCylinder` convention above.
    const n = resolveSegments(r, num(p["$fn"]), num(p["$fa"]), num(p["$fs"]));
    warn(`circle(r=${r}, $fn=${num(p["$fn"]) ?? 0} → ${n} segments) is faceted in OpenSCAD — importing N-gon (chord error ${(r * (1 - Math.cos(Math.PI / n))).toPrecision(3)}mm)`);
    const pts: Point2[] = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return { outer: normalizeLoop(pts), holes: [] };
  }
  return null;
}

/** The single 2D child of an extrude: transparent containers (`group`,
 * `color` — the same transparency `evalShapes` gives them) unwrap one level;
 * anything else (a 2D boolean union, `offset`, a second profile) is a v1
 * refusal — fusing 2D faces would need an unprobed face-boolean. */
function extrudeChild(node: CsgNode, op: string, warn: (m: string) => void): CsgNode | null {
  if (node.children.length !== 1) {
    warn(`${op}() with ${node.children.length} children (exactly one 2D profile in v1) — skipping`);
    return null;
  }
  let child = node.children[0];
  while (child.name === "group" || child.name === "color") {
    if (child.children.length !== 1) break;
    child = child.children[0];
  }
  if (child.name !== "polygon" && child.name !== "square" && child.name !== "circle") {
    warn(`${op}() of ${child.name}() (only polygon/square/circle profiles in v1) — skipping`);
    return null;
  }
  return child;
}

function prismLoop(oc: Oc, loop: Point2[], height: number, cleanup: Cleanup): Shape | null {
  const face = buildFlatFace(oc, loop.map(([x, y]): [number, number, number] => [x, y, 0]), cleanup);
  if (!face || face.IsNull()) return null;
  const vec = keep(cleanup, new oc.gp_Vec_4(0, 0, height));
  try {
    const solid = keep(cleanup, keep(cleanup, new oc.BRepPrimAPI_MakePrism_1(face, vec, false, true)).Shape());
    if (typeof solid.IsNull === "function" && solid.IsNull()) return null;
    return orientPositive(oc, solid, cleanup);
  } catch (e) {
    rethrowKernelFault(e);
    return null;
  }
}

/** Closed triangulated loft through `slices + 1` transformed copies of one
 * closed CCW loop, replicating OpenSCAD's `linear_extrude` twist/scale
 * semantics: each cross-section applies the linear scale and rotate-then-
 * scale twist (negative about +Z), and consecutive sections are joined by
 * triangulated side quads (diagonal lower-i -> upper-i+1, matching OpenSCAD's
 * `PolySet` triangulation so volumes agree rather than merely converging).
 * Caps stay single planar faces; the quilt is sewn and solidified. */
function loftLoop(
  oc: Oc, loop: Point2[], height: number, twistDeg: number, sx: number, sy: number, slices: number, cleanup: Cleanup
): Shape | null {
  const n = loop.length;
  if (n < 3) return null;
  const points: Array<[number, number, number]> = [];
  for (let k = 0; k <= slices; k++) {
    const t = k / slices;
    const a = (-twistDeg * t * Math.PI) / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const sxt = 1 + (sx - 1) * t;
    const syt = 1 + (sy - 1) * t;
    for (const [x, y] of loop) {
      points.push([
        sxt * (x * ca - y * sa),
        syt * (x * sa + y * ca),
        height * t,
      ]);
    }
  }
  const idx = (k: number, i: number): number => k * n + i;
  try {
    const gpPts = points.map((q) => pnt(oc, q, cleanup));
    const faces: Shape[] = [];
    const addFace = (ids: number[]): boolean => {
      const wireMk = keep(cleanup, new oc.BRepBuilderAPI_MakeWire_1());
      for (let p = 0; p < ids.length; p++) {
        const a = ids[p], b = ids[(p + 1) % ids.length];
        const e = keep(cleanup, new oc.BRepBuilderAPI_MakeEdge_3(gpPts[a], gpPts[b]));
        wireMk.Add_1(e.Edge());
      }
      if (!wireMk.IsDone()) return false;
      const face = keep(cleanup, new oc.BRepBuilderAPI_MakeFace_15(wireMk.Wire(), true)).Face();
      if (typeof face.IsNull === "function" && face.IsNull()) return false;
      faces.push(face);
      return true;
    };
    // Caps: bottom reversed (outward -Z), top forward (outward +Z).
    const bottom: number[] = [];
    const top: number[] = [];
    for (let i = n - 1; i >= 0; i--) bottom.push(idx(0, i));
    for (let i = 0; i < n; i++) top.push(idx(slices, i));
    if (!addFace(bottom) || !addFace(top)) return null;
    for (let k = 0; k < slices; k++) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const A = idx(k, i), B = idx(k, j), A2 = idx(k + 1, i), B2 = idx(k + 1, j);
        if (!addFace([A, B, B2]) || !addFace([A, B2, A2])) return null;
      }
    }
    const sew = keep(cleanup, new oc.BRepBuilderAPI_Sewing(SEW_TOL, true, true, true, false));
    for (const f of faces) sew.Add(f);
    sew.Perform(keep(cleanup, new oc.Handle_Message_ProgressIndicator_1()));
    if (sew.NbFreeEdges() > 0) return null;
    const exp = keep(cleanup, new oc.TopExp_Explorer_2(sew.SewedShape(), oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    if (!exp.More()) return null;
    const solid = keep(cleanup, new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(exp.Current())).Solid());
    if (typeof solid.IsNull === "function" && solid.IsNull()) return null;
    return orientPositive(oc, solid, cleanup);
  } catch (e) {
    rethrowKernelFault(e);
    return null;
  }
}

function subtractHoleSolids(
  oc: Oc, base: Shape, holeSolids: Shape[], cleanup: Cleanup, warn: (m: string) => void, opName: string
): Shape | null {
  let acc = base;
  for (const hole of holeSolids) {
    const r = booleanOf(oc, "subtract", acc, hole, cleanup);
    if (!r) {
      warn(`${opName}() cut-hole boolean did not complete — skipping`);
      return null;
    }
    acc = r;
  }
  return acc;
}

function parseExtrudeScale(v: unknown, warn: (m: string) => void): [number, number] | null {
  if (v === undefined || v === null) return [1, 1];
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) { warn(`linear_extrude() with non-positive/unparseable scale=${String(v)} — skipping`); return null; }
    return [v, v];
  }
  if (Array.isArray(v) && v.length === 2) {
    const sx = num(v[0]), sy = num(v[1]);
    if (sx === undefined || sy === undefined || sx <= 0 || sy <= 0) {
      warn(`linear_extrude() with non-positive/unparseable scale=[${String(v[0])}, ${String(v[1])}] — skipping`);
      return null;
    }
    return [sx, sy];
  }
  warn(`linear_extrude() with unparseable scale — skipping`);
  return null;
}

function buildLinearExtrude(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void, useMaxFN: number): Shape | null {
  const p = node.params;
  const child = extrudeChild(node, "linear_extrude", warn);
  if (!child) return null;
  const h = num(p["height"]) ?? num(p["h"]);
  if (!(h !== undefined && h > 0)) { warn(`linear_extrude() with non-positive/unparseable height — skipping`); return null; }
  const loops = profileLoops2D(child, warn, useMaxFN);
  if (!loops) return null;
  const twist = num(p["twist"]) ?? 0;
  const scale = parseExtrudeScale(p["scale"], warn);
  if (!scale) return null;
  const slicesRaw = num(p["slices"]) ?? 1;
  const slices = Number.isFinite(slicesRaw) ? Math.max(1, Math.min(128, Math.floor(slicesRaw))) : 1;
  const twisted = Math.abs(twist) > 1e-12;
  const scaled = Math.abs(scale[0] - 1) > 1e-12 || Math.abs(scale[1] - 1) > 1e-12;
  let solid: Shape | null;
  if (!twisted && !scaled) {
    const outer = prismLoop(oc, loops.outer, h, cleanup);
    if (!outer) { warn(`linear_extrude() profile failed to build — skipping`); return null; }
    const holeSolids = loops.holes.map((hole) => prismLoop(oc, hole, h, cleanup));
    if (holeSolids.some((x) => x === null)) { warn(`linear_extrude() hole profile failed to build — skipping`); return null; }
    solid = subtractHoleSolids(oc, outer, holeSolids as Shape[], cleanup, warn, "linear_extrude");
  } else {
    const outer = loftLoop(oc, loops.outer, h, twist, scale[0], scale[1], slices, cleanup);
    if (!outer) { warn(`linear_extrude() twisted/scaled loft failed to build — skipping`); return null; }
    const holeSolids = loops.holes.map((hole) => loftLoop(oc, hole, h, twist, scale[0], scale[1], slices, cleanup));
    if (holeSolids.some((x) => x === null)) { warn(`linear_extrude() hole loft failed to build — skipping`); return null; }
    solid = subtractHoleSolids(oc, outer, holeSolids as Shape[], cleanup, warn, "linear_extrude");
  }
  if (!solid) return null;
  if (p["center"] === true) {
    const moved = applyMatrix(oc, [solid], translateMatrix([0, 0, -h / 2]), cleanup, warn);
    if (!moved) return null;
    solid = moved[0];
  }
  const oriented = orientPositive(oc, solid, cleanup);
  if (!oriented) { warn(`linear_extrude() collapsed to zero volume — skipping`); return null; }
  return oriented;
}

function buildRotateExtrude(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void, useMaxFN: number): Shape | null {
  const p = node.params;
  const child = extrudeChild(node, "rotate_extrude", warn);
  if (!child) return null;
  const angleDeg = num(p["angle"]) ?? 360;
  if (!Number.isFinite(angleDeg) || angleDeg === 0) {
    warn(`rotate_extrude() with non-finite/zero angle — skipping`);
    return null;
  }
  const loops = profileLoops2D(child, warn, useMaxFN);
  if (!loops) return null;
  // OpenSCAD reads profile (x, y) as (radius, height): the profile plane must
  // CONTAIN the revolve axis, so (x, y) maps to (x, 0, y) revolved about Z —
  // revolving the raw XY face about Z would spin it in place (volume 0,
  // verified live). Partial angles sweep CCW from +X, matching OpenSCAD.
  const revolveLoop = (loop: Point2[]): Shape | null => {
    const face = buildFlatFace(oc, loop.map(([x, y]): [number, number, number] => [x, 0, y]), cleanup);
    if (!face || face.IsNull()) return null;
    const ax = keep(cleanup, new oc.gp_Ax1_2(pnt(oc, [0, 0, 0], cleanup), keep(cleanup, new oc.gp_Dir_4(0, 0, 1))));
    try {
      const solid = keep(cleanup, keep(cleanup, new oc.BRepPrimAPI_MakeRevol_1(face, ax, (angleDeg * Math.PI) / 180, false)).Shape());
      if (typeof solid.IsNull === "function" && solid.IsNull()) return null;
      return orientPositive(oc, solid, cleanup);
    } catch (e) {
      rethrowKernelFault(e);
      return null;
    }
  };
  const outer = revolveLoop(loops.outer);
  if (!outer) { warn(`rotate_extrude() profile failed to build — skipping`); return null; }
  const holeSolids = loops.holes.map(revolveLoop);
  if (holeSolids.some((x) => x === null)) { warn(`rotate_extrude() hole profile failed to build — skipping`); return null; }
  let solid = subtractHoleSolids(oc, outer, holeSolids as Shape[], cleanup, warn, "rotate_extrude");
  if (!solid) return null;
  const oriented = orientPositive(oc, solid, cleanup);
  if (!oriented) { warn(`rotate_extrude() collapsed to zero volume — skipping`); return null; }
  return oriented;
}

function buildPolyhedron(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void): Shape | null {
  const rawPts = node.params["points"];
  if (!Array.isArray(rawPts) || (rawPts as unknown[]).length < 12) {
    warn(`polyhedron with <4 points — skipping`);
    return null;
  }
  const flat = rawPts as unknown[];
  if (flat.some((x) => typeof x !== "number" || !Number.isFinite(x))) {
    warn(`polyhedron with non-numeric points — skipping`);
    return null;
  }
  const points: Array<[number, number, number]> = [];
  for (let i = 0; i + 2 < flat.length; i += 3) points.push([flat[i] as number, flat[i + 1] as number, flat[i + 2] as number]);
  const faces = node.faces;
  if (!faces || faces.length < 4) {
    warn(`polyhedron with <4 faces (or unparseable faces=) — skipping`);
    return null;
  }
  try {
    const gpPts = points.map((q) => pnt(oc, q, cleanup));
    const brepFaces: Shape[] = [];
    for (const f of faces) {
      if (f.length < 3 || f.some((x) => !(Number.isInteger(x) && x >= 0 && x < points.length))) {
        warn(`polyhedron with out-of-range face index — skipping`);
        return null;
      }
      // fan-triangulate N-gons
      for (let i = 1; i + 1 < f.length; i++) {
        const wireMk = keep(cleanup, new oc.BRepBuilderAPI_MakeWire_1());
        for (const [a, b] of [[f[0], f[i]], [f[i], f[i + 1]], [f[i + 1], f[0]]]) {
          const e = keep(cleanup, new oc.BRepBuilderAPI_MakeEdge_3(gpPts[a], gpPts[b]));
          wireMk.Add_1(e.Edge());
        }
        if (!wireMk.IsDone()) { warn(`polyhedron face failed to wire — skipping`); return null; }
        brepFaces.push(keep(cleanup, new oc.BRepBuilderAPI_MakeFace_15(wireMk.Wire(), true)).Face());
      }
    }
    const sew = keep(cleanup, new oc.BRepBuilderAPI_Sewing(SEW_TOL, true, true, true, false));
    for (const f of brepFaces) sew.Add(f);
    sew.Perform(keep(cleanup, new oc.Handle_Message_ProgressIndicator_1()));
    if (sew.NbFreeEdges() > 0) {
      warn(`polyhedron did not close (${sew.NbFreeEdges()} free edges) — skipping`);
      return null;
    }
    const exp = keep(cleanup, new oc.TopExp_Explorer_2(sew.SewedShape(), oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    if (!exp.More()) { warn(`polyhedron produced no shell — skipping`); return null; }
    const solid = keep(cleanup, new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(exp.Current()))).Solid();
    const oriented = orientPositive(oc, solid, cleanup);
    if (!oriented) { warn(`polyhedron collapsed to zero volume — skipping`); return null; }
    return oriented;
  } catch (e) {
    rethrowKernelFault(e);
    warn(`polyhedron build threw (${e instanceof Error ? e.message : String(e)}) — skipping`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Transforms — one uniform gp_GTrsf path for every node kind
// ---------------------------------------------------------------------------

function translateMatrix(v: [number, number, number]): number[] {
  return [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1];
}

function scaleMatrix(v: [number, number, number]): number[] {
  return [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1];
}

function mirrorMatrix(n: [number, number, number]): number[] {
  const l = Math.hypot(n[0], n[1], n[2]);
  const nx = n[0] / l, ny = n[1] / l, nz = n[2] / l;
  return [
    1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * nz, 0,
    -2 * ny * nx, 1 - 2 * ny * ny, -2 * ny * nz, 0,
    -2 * nz * nx, -2 * nz * ny, 1 - 2 * nz * nz, 0,
    0, 0, 0, 1,
  ];
}

/** OpenSCAD `rotate(a=[x,y,z])` is extrinsic X→Y→Z (R = Rz·Ry·Rx); `a=deg,
 * v=` is axis-angle (Rodrigues). Returns row-major 4×4 or null. */
function rotateMatrix(p: Record<string, unknown>): number[] | null {
  const a = p["a"] ?? p["#0"];
  const v = asVec3(p["v"]);
  if (typeof a === "number" && !v) {
    // rotate(deg) — about Z by OpenSCAD convention.
    return rotateMatrix({ a, v: [0, 0, 1] });
  }
  if (typeof a === "number" && v) {
    const l = Math.hypot(v[0], v[1], v[2]);
    if (!(l > 0)) return null;
    const [x, y, z] = [v[0] / l, v[1] / l, v[2] / l];
    const t = (a * Math.PI) / 180;
    const c = Math.cos(t), s = Math.sin(t), C = 1 - c;
    return [
      x * x * C + c, x * y * C - z * s, x * z * C + y * s, 0,
      y * x * C + z * s, y * y * C + c, y * z * C - x * s, 0,
      z * x * C - y * s, z * y * C + x * s, z * z * C + c, 0,
      0, 0, 0, 1,
    ];
  }
  if (Array.isArray(a) && a.length === 3) {
    const av = asVec3(a as unknown);
    if (!av) return null;
    const [ex, ey, ez] = [(av[0] * Math.PI) / 180, (av[1] * Math.PI) / 180, (av[2] * Math.PI) / 180];
    const Rx = [1, 0, 0, 0, 0, Math.cos(ex), -Math.sin(ex), 0, 0, Math.sin(ex), Math.cos(ex), 0, 0, 0, 0, 1];
    const Ry = [Math.cos(ey), 0, Math.sin(ey), 0, 0, 1, 0, 0, -Math.sin(ey), 0, Math.cos(ey), 0, 0, 0, 0, 1];
    const Rz = [Math.cos(ez), -Math.sin(ez), 0, 0, Math.sin(ez), Math.cos(ez), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    return matMul(Rz, matMul(Ry, Rx));
  }
  return null;
}

function matMul(A: number[], B: number[]): number[] {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) out[r * 4 + c] += A[r * 4 + k] * B[k * 4 + c];
  return out;
}

function nodeMatrix(node: CsgNode, warn: (m: string) => void): number[] | null {
  const p = node.params as Record<string, unknown>;
  switch (node.name) {
    case "multmatrix": {
      const m = (p["m"] ?? p["#0"]) as unknown;
      if (!Array.isArray(m) || m.length !== 16 || !(m as unknown[]).every((x) => typeof x === "number" && Number.isFinite(x))) {
        warn(`multmatrix with unparseable m= — dropping children`);
        return null;
      }
      return m as number[];
    }
    case "translate": {
      const v = asVec3(p["v"] ?? p["#0"]);
      if (!v) { warn(`translate with unparseable v — dropping children`); return null; }
      return translateMatrix(v);
    }
    case "scale": {
      const raw = (p["v"] ?? p["#0"]) as unknown;
      const v = typeof raw === "number" ? [raw, raw, raw] as [number, number, number] : asVec3(raw);
      if (!v) { warn(`scale with unparseable v — dropping children`); return null; }
      return scaleMatrix(v);
    }
    case "mirror": {
      const v = asVec3(p["v"] ?? p["#0"] ?? p["vec"]);
      if (!v || Math.hypot(v[0], v[1], v[2]) <= 0) { warn(`mirror with unparseable v — dropping children`); return null; }
      return mirrorMatrix(v);
    }
    case "rotate": {
      const m = rotateMatrix(p);
      if (!m) { warn(`rotate with unparseable params — importing children unrotated`); return null; }
      return m;
    }
    default:
      return null;
  }
}

/** Applies a row-major 4×4 to every shape. The last row must be affine;
 * shear needs NO special path (`gp_GTrsf` is general 3×4 — probed). */
function applyMatrix(oc: Oc, shapes: Shape[], m: number[], cleanup: Cleanup, warn: (m: string) => void): Shape[] | null {
  for (let i = 0; i < 4; i++) {
    if (Math.abs(m[12 + i] - AFFINE_LAST_ROW[i]) > 1e-9) {
      warn(`transform with projective last row — dropping children (affine only)`);
      return null;
    }
  }
  const out: Shape[] = [];
  for (const s of shapes) {
    try {
      const g = keep(cleanup, new oc.gp_GTrsf_1());
      for (let r = 1; r <= 3; r++) for (let c = 1; c <= 4; c++) g.SetValue(r, c, m[(r - 1) * 4 + (c - 1)]);
      out.push(keep(cleanup, new oc.BRepBuilderAPI_GTransform_2(s, g, true)).Shape());
    } catch (e) {
      rethrowKernelFault(e);
      warn(`transform build threw (${e instanceof Error ? e.message : String(e)}) — dropping child`);
      return null;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tree walk — returns live shapes (caller owns nothing; all in cleanup)
// ---------------------------------------------------------------------------

const SKIP_SUBTREE_MSGS: Record<string, string> = {
  hull: "hull() has no OCCT equivalent — skipping",
  minkowski: "minkowski() has no OCCT equivalent — skipping",
  text: "text() carries a font name, not outlines (the reference WASM ships with no font support) — skipping",
  import: "import() references an external file — skipping",
  surface: "surface() references an external heightmap file — skipping",
  square: "standalone 2D square() is not imported — only as a linear_extrude/rotate_extrude child — skipping",
  circle: "standalone 2D circle() is not imported — only as a linear_extrude/rotate_extrude child — skipping",
  polygon: "standalone 2D polygon() is not imported — only as a linear_extrude/rotate_extrude child — skipping",
  offset: "2D offset() is not imported in v1 — skipping",
  projection: "projection() cuts to 2D — skipping",
  resize: "resize() is not imported in v1 — skipping",
};

function booleanOf(oc: Oc, kind: "union" | "subtract" | "intersect", a: Shape, b: Shape, cleanup: Cleanup): Shape | null {
  const Ctor =
    kind === "union" ? oc.BRepAlgoAPI_Fuse_3
    : kind === "subtract" ? oc.BRepAlgoAPI_Cut_3
    : oc.BRepAlgoAPI_Common_3;
  const algo = keep(cleanup, new Ctor(a, b));
  if (!algo.IsDone()) return null;
  const r = algo.Shape();
  cleanup.push(r);
  if (typeof r.IsNull === "function" && r.IsNull()) return null;
  return r;
}

// ---------------------------------------------------------------------------
// Colour tracking (roadmap "OpenSCAD `color()` and top-level objects become
// Parts"). A shape handle is tagged with the `#rrggbb` of its nearest
// enclosing `color()`. Module-level and weakly keyed on purpose: handles are
// created fresh per build, entries die with them, and threading a colour map
// through every recursive `evalShapes` call would touch all of them for a
// bookkeeping side channel.
// ---------------------------------------------------------------------------

const shapeColor = new WeakMap<object, string>();

/** Tags every still-untagged shape — the INNERMOST `color()` wins, as in OpenSCAD. */
function tagUntagged(shapes: Shape[], hex: string): void {
  for (const s of shapes) if (s && typeof s === "object" && !shapeColor.has(s)) shapeColor.set(s, hex);
}

/** `hex` when every shape carries the same colour, else `undefined` (mixed or untagged). */
function commonColor(shapes: Shape[]): string | undefined {
  let hex: string | undefined;
  for (const s of shapes) {
    const c = s && typeof s === "object" ? shapeColor.get(s) : undefined;
    if (c === undefined || (hex !== undefined && c !== hex)) return undefined;
    hex = c;
  }
  return hex;
}

function evalShapes(oc: Oc, node: CsgNode, cleanup: Cleanup, warn: (m: string) => void, useMaxFN: number): Shape[] {
  if (node.modifier === "*") { warn(`disabled (*${node.name}) subtree — skipping`); return []; }
  if (node.modifier === "!") warn(`show-only (!${node.name}) treated as transparent — siblings are NOT hidden on import`);

  const name = node.name;
  if (name === "color") {
    const kids = node.children.flatMap((c) => evalShapes(oc, c, cleanup, warn, useMaxFN));
    const { hex, warning } = parseCsgColor(node.params);
    if (warning) warn(warning);
    if (hex) tagUntagged(kids, hex);
    return kids;
  }
  if (name === "group" || name === "render") {
    // transparent containers (render is a no-op)
    return node.children.flatMap((c) => evalShapes(oc, c, cleanup, warn, useMaxFN));
  }
  if (name === "union" || name === "intersection") {
    // Note: the .csg verb is `intersection`, the boolean kind is `intersect`.
    const kind = name === "union" ? "union" : "intersect";
    const kids = node.children.map((c) => evalShapes(oc, c, cleanup, warn, useMaxFN));
    const all = kids.flat();
    if (all.length === 0) { warn(`${name}() — every child was skipped, nothing to combine`); return []; }
    if (all.length === 1) return all;
    // A fused/intersected result keeps a colour only if every operand shared it
    // (a union of red and blue has no single colour; the enclosing color(), if
    // any, tags it afterwards). Stated in the docs rather than blended.
    const shared = commonColor(all);
    let acc = all[0];
    for (const s of all.slice(1)) {
      const r = booleanOf(oc, kind, acc, s, cleanup);
      if (!r) { warn(`${name}() boolean did not complete (IsDone() false) — keeping operands uncombined`); return all; }
      acc = r;
    }
    if (shared) shapeColor.set(acc, shared);
    else if (all.some((x) => x && typeof x === "object" && shapeColor.has(x))) {
      warn(`${name}() combines differently coloured children into one shape — their colours are not kept (only a colour shared by every child, or an enclosing color(), survives)`);
    }
    return [acc];
  }
  if (name === "difference") {
    if (node.children.length === 0) { warn(`difference() with no children — skipping`); return []; }
    const first = evalShapes(oc, node.children[0], cleanup, warn, useMaxFN);
    const rest = node.children.slice(1).flatMap((c) => evalShapes(oc, c, cleanup, warn, useMaxFN));
    if (first.length === 0) {
      if (rest.length > 0) warn(`difference() — minuend was skipped, dropping ${rest.length} subtrahend solid(s)`);
      return [];
    }
    if (rest.length === 0) return first;
    let acc = first.length === 1 ? first[0] : compoundOf(oc, first, cleanup);
    const tool = rest.length === 1 ? rest[0] : compoundOf(oc, rest, cleanup);
    const r = booleanOf(oc, "subtract", acc, tool, cleanup);
    if (!r) { warn(`difference() boolean did not complete — keeping minuend uncut`); return first; }
    // OpenSCAD's difference() keeps the FIRST child's colour; the tools do not tint it.
    const minuendColor = commonColor(first);
    if (minuendColor) shapeColor.set(r, minuendColor);
    return [r];
  }
  if (name === "multmatrix" || name === "translate" || name === "scale" || name === "mirror" || name === "rotate") {
    const m = nodeMatrix(node, warn);
    const kids = node.children.flatMap((c) => evalShapes(oc, c, cleanup, warn, useMaxFN));
    if (kids.length === 0) return [];
    if (!m) {
      // nodeMatrix already warned. rotate() with bad params keeps children
      // unrotated (documented); every other failure drops them (documented).
      if (name === "rotate") return kids;
      return [];
    }
    const moved = applyMatrix(oc, kids, m, cleanup, warn) ?? [];
    // applyMatrix returns one output per input in order: carry each colour over
    // (the transform builds NEW handles, so the tag would otherwise be lost).
    if (moved.length === kids.length) {
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i] && typeof kids[i] === "object" ? shapeColor.get(kids[i]) : undefined;
        if (c !== undefined && moved[i] !== kids[i]) shapeColor.set(moved[i], c);
      }
    }
    return moved;
  }
  if (name === "cube") return single(oc, buildBox(oc, node, cleanup, warn));
  if (name === "sphere") return single(oc, buildSphere(oc, node, cleanup, warn, useMaxFN));
  if (name === "cylinder") return single(oc, buildCylinder(oc, node, cleanup, warn, useMaxFN));
  if (name === "polyhedron") return single(oc, buildPolyhedron(oc, node, cleanup, warn));
  if (name === "linear_extrude") return single(oc, buildLinearExtrude(oc, node, cleanup, warn, useMaxFN));
  if (name === "rotate_extrude") return single(oc, buildRotateExtrude(oc, node, cleanup, warn, useMaxFN));

  const skip = SKIP_SUBTREE_MSGS[name];
  if (skip) { warn(`${name}(): ${skip}`); return []; }
  warn(`unknown statement ${name}() — skipping`);
  return [];
}

function single(_oc: Oc, s: Shape | null): Shape[] {
  void _oc;
  return s ? [s] : [];
}

/**
 * Groups the base shape's solids by colour. The final shape is a compound of
 * `all` in order (or `all[0]` itself), and `collectSolids` numbers solids by a
 * depth-first explorer walk — which preserves that order — so counting each
 * top-level shape's solids in sequence reproduces the real `solid-N` ids
 * exactly. Solids with no colour advance the counter but join no group.
 */
function topLevelColorGroups(oc: Oc, all: Shape[], cleanup: Cleanup): CsgColorGroup[] {
  const groups = new Map<string, string[]>();
  let next = 0;
  for (const s of all) {
    if (s == null || (typeof s.IsNull === "function" && s.IsNull())) continue;
    const exp = keep(cleanup, new oc.TopExp_Explorer_2(s, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    const hex = typeof s === "object" ? shapeColor.get(s) : undefined;
    for (; exp.More(); exp.Next()) {
      const id = `solid-${next++}`;
      if (hex === undefined) continue;
      const ids = groups.get(hex);
      if (ids) ids.push(id);
      else groups.set(hex, [id]);
    }
  }
  return [...groups].map(([color, solidIds]) => ({ color, solidIds }));
}

/**
 * Builds the `.csg` base shape: one compound of every root's solids (or a
 * single solid, or an empty compound when nothing built — the blank-model
 * empty-shape guard downstream handles that, same as an empty `.brep`).
 * Parser-level warnings pass through; kernel-level ones append. Never
 * throws on bad geometry (only on a dead kernel) — an empty result with
 * warnings beats a failed open.
 */
export function buildCsgShape(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oc: any,
  roots: CsgNode[],
  parserWarnings: string[],
  useMaxFN: number,
  cleanup: Cleanup,
  warnings: string[],
  /** Optional out-param: receives one entry per distinct `color()` colour, listing the base shape's `solid-N` ids. */
  colorGroups?: CsgColorGroup[],
): Shape {
  warnings.push(...parserWarnings);
  const warn = (m: string): void => { warnings.push(m); };
  const all: Shape[] = [];
  for (const r of roots) {
    try {
      all.push(...evalShapes(oc, r, cleanup, warn, useMaxFN));
    } catch (e) {
      rethrowKernelFault(e);
      warn(`${r.name}() subtree threw (${e instanceof Error ? e.message : String(e)}) — skipping`);
    }
  }
  if (colorGroups) {
    try {
      colorGroups.push(...topLevelColorGroups(oc, all, cleanup));
    } catch (e) {
      rethrowKernelFault(e);
      // Colour is supplementary: a failure here must never fail the open.
      warn(`could not attribute colours to solids (${e instanceof Error ? e.message : String(e)}) — no Parts will be created from color()`);
    }
  }
  if (all.length === 0) return emptyCompound(oc, cleanup);
  if (all.length === 1) return all[0];
  return compoundOf(oc, all, cleanup);
}
