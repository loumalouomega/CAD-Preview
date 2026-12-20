/**
 * DXF import — the "SVG/DXF import → profile ops" feature, DXF half. Pure, vscode/DOM-free
 * (no `DOMParser` — this project's vitest config has no jsdom, same reasoning
 * as `svgImport.ts`'s regex-based `<path d>` extraction). DXF is plain ASCII
 * group-code/value text, so a line-pair scan is sufficient and keeps the
 * module unit-testable headless.
 *
 * Genuinely no new kernel surface: the output is a list of `EditOp` objects
 * fed into the EXISTING `addLine`/`addPolyline`/`addCircleProfile`/`addArc`/
 * `addSpline` ops (`editOps.ts`) by the webview wiring (`main.ts`), exactly
 * as `svgImport.ts` does for `<path>` — this module never touches OCCT or
 * the mesh engine.
 *
 * **Scope, stated plainly, not a silent gap**: model-space `ENTITIES` and
 * `BLOCKS` definitions (AutoCAD R12/2000 ASCII DXF, group-code/value pairs)
 * are read. `INSERT` references expand with their insertion point, block base
 * point, X/Y scale and rotation (nested blocks compose the transforms,
 * recursive depth capped at 16 and cycles refused); MINSERT arrays
 * (columns/rows > 1) are skipped with a warning. `LINE`, `LWPOLYLINE` (with
 * bulge arcs), `POLYLINE`/`VERTEX`/`SEQEND`, `CIRCLE`, `ARC`, `ELLIPSE`
 * (as `addEllipseArc`; non-XY extrusion normals are skipped), and `SPLINE`
 * (control points) are handled; everything else (TEXT/MTEXT, DIMENSION,
 * HATCH, ATTRIB/ATTDEF, 3D solids, paper space, ...) is skipped. Circular
 * and elliptical geometry (CIRCLE/ARC/ELLIPSE/bulged polylines) needs a
 * similarity transform — a non-uniformly scaled INSERT skips it with a
 * warning rather than turning it into a wrong curve, while LINE/SPLINE/straight
 * polylines accept any affine transform. The header's `$INSUNITS` conversion
 * scales every coordinate to millimetres when declared (unitless/absent keeps
 * the 1 DXF unit = 1 mm default), so all geometry arrives in the cascade unit;
 * it is placed flat in the XY plane at z=0, **Y-up native** (no Y-negation —
 * DXF is already Y-up, unlike SVG's Y-down), matching this codebase's cascade
 * unit. A poorly-scaled source
 * is fixed afterward with the EXISTING `scale`/`translate`/`rotate` ops, same
 * as any other placement tweak.
 */

import type { EditOp } from "./editOps";
import type { Vec3 } from "./editOps";

type Point2 = [number, number];

export interface DxfParseResult {
  /** EditOps ready to push (already valid per `validateEditOp` where applicable). */
  ops: EditOp[];
  /** Human-readable warnings (e.g. skipped entities). */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Low-level group-code/value pair extraction

interface RawEntity {
  type: string;
  pairs: Array<[number, string]>;
}

function extractPairs(text: string): Array<[number, string]> {
  // Split on any newline, keep empty trailing lines harmless — DXF is
  // code-line / value-line pairs, so an odd trailing line is ignored.
  const lines = text.split(/\r?\n/);
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const codeStr = lines[i].trim();
    if (codeStr === "") continue;
    const code = parseInt(codeStr, 10);
    if (Number.isNaN(code)) continue;
    const value = lines[i + 1].trim();
    // Value may legitimately be "" for some codes, but DXF pairs with an
    // empty value are still meaningful (don't skip).
    pairs.push([code, value]);
  }
  return pairs;
}

function findEntitiesRange(pairs: Array<[number, string]>): { start: number; end: number } | null {
  let startIdx: number | null = null;
  // Find "SECTION" -> "ENTITIES" start
  for (let i = 0; i < pairs.length - 1; i++) {
    const [code, value] = pairs[i];
    if (code === 0 && value === "SECTION") {
      const next = pairs[i + 1];
      if (next && next[0] === 2 && next[1].trim() === "ENTITIES") {
        startIdx = i + 2;
        break;
      }
    }
  }
  if (startIdx === null) {
    // No ENTITIES section header — some minimal DXF files omit SECTION/HEADER
    // entirely and just emit entities. Fall back to scanning all pairs for
    // entity starts, but still avoid false positives in a HEADER TABLE section.
    // We treat the whole file as the entities range so tests with bare entities
    // still work.
    let hasSection = false;
    for (const [c, v] of pairs) if (c === 0 && v === "SECTION") { hasSection = true; break; }
    if (!hasSection) return { start: 0, end: pairs.length };
    return null;
  }
  let endIdx = pairs.length;
  for (let i = startIdx; i < pairs.length; i++) {
    const [code, value] = pairs[i];
    if (code === 0 && value === "ENDSEC") { endIdx = i; break; }
    if (code === 0 && value === "EOF") { endIdx = i; break; }
  }
  return { start: startIdx, end: endIdx };
}

function splitRawEntities(pairs: Array<[number, string]>, range: { start: number; end: number }): RawEntity[] {
  const entities: RawEntity[] = [];
  let current: RawEntity | null = null;
  for (let i = range.start; i < range.end; i++) {
    const [code, value] = pairs[i];
    if (code === 0) {
      if (current) entities.push(current);
      current = { type: value.trim(), pairs: [] };
    } else {
      if (!current) continue; // stray pairs before first 0/type
      current.pairs.push([code, value]);
    }
  }
  if (current) entities.push(current);
  return entities;
}

// ---------------------------------------------------------------------------
// 2D transforms for INSERT/block expansion

/** Affine 2D transform: x' = a*x + b*y + tx, y' = c*x + d*y + ty. */
export interface DxfTransform {
  a: number;
  b: number;
  tx: number;
  c: number;
  d: number;
  ty: number;
}

const IDENTITY_XFORM: DxfTransform = { a: 1, b: 0, tx: 0, c: 0, d: 1, ty: 0 };

function applyXform(t: DxfTransform, x: number, y: number): [number, number] {
  return [t.a * x + t.b * y + t.tx, t.c * x + t.d * y + t.ty];
}

function composeXform(outer: DxfTransform, inner: DxfTransform): DxfTransform {
  return {
    a: outer.a * inner.a + outer.b * inner.c,
    b: outer.a * inner.b + outer.b * inner.d,
    tx: outer.a * inner.tx + outer.b * inner.ty + outer.tx,
    c: outer.c * inner.a + outer.d * inner.c,
    d: outer.c * inner.b + outer.d * inner.d,
    ty: outer.c * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

function translationXform(tx: number, ty: number): DxfTransform {
  return { a: 1, b: 0, tx, c: 0, d: 1, ty };
}

function rotationXform(deg: number): DxfTransform {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { a: c, b: -s, tx: 0, c: s, d: c, ty: 0 };
}

function scalingXform(sx: number, sy: number): DxfTransform {
  return { a: sx, b: 0, tx: 0, c: 0, d: sy, ty: 0 };
}

/** Similarity (uniform scale + rotation, possibly reflected) scale/reflection, or null when the linear part shears (e.g. rotated non-uniform scale). */
function similarityOf(t: DxfTransform): { scale: number; reflection: boolean } | null {
  const sx = Math.hypot(t.a, t.c);
  const sy = Math.hypot(t.b, t.d);
  const tol = 1e-9 * Math.max(1, sx, sy);
  if (!(sx > 0) || !(sy > 0) || Math.abs(sx - sy) > tol) return null;
  if (Math.abs(t.a * t.b + t.c * t.d) > tol) return null;
  const det = t.a * t.d - t.b * t.c;
  return { scale: sx, reflection: det < 0 };
}

/** True when the linear part is s*I with s>0 (pure translation / uniform positive scale): stored angles stay exact. */
function preservesAngles(t: DxfTransform): boolean {
  const s = t.a;
  if (!(s > 0)) return false;
  const tol = 1e-12 * Math.max(1, s);
  return Math.abs(t.b) <= tol && Math.abs(t.c) <= tol && Math.abs(t.d - s) <= tol;
}

function mapAngle(t: DxfTransform, deg: number): number {
  const rad = (deg * Math.PI) / 180;
  const x = Math.cos(rad);
  const y = Math.sin(rad);
  return (Math.atan2(t.c * x + t.d * y, t.a * x + t.b * y) * 180) / Math.PI;
}

export interface DxfBlock {
  name: string;
  base: [number, number];
  entities: RawEntity[];
}

function findSectionRange(pairs: Array<[number, string]>, sectionName: string): { start: number; end: number } | null {
  for (let i = 0; i < pairs.length - 1; i++) {
    const [code, value] = pairs[i];
    if (code === 0 && value === "SECTION") {
      const next = pairs[i + 1];
      if (next && next[0] === 2 && next[1].trim().toUpperCase() === sectionName.toUpperCase()) {
        let endIdx = pairs.length;
        for (let j = i + 2; j < pairs.length; j++) {
          const [c, v] = pairs[j];
          if (c === 0 && (v === "ENDSEC" || v === "EOF")) { endIdx = j; break; }
        }
        return { start: i + 2, end: endIdx };
      }
    }
  }
  return null;
}

/** DXF $INSUNITS codes -> millimetres per drawing unit. 0 = unitless. */
const INSUNITS_TO_MM: Record<number, { name: string; mm: number }> = {
  1: { name: "inches", mm: 25.4 },
  2: { name: "feet", mm: 304.8 },
  3: { name: "miles", mm: 1609344 },
  4: { name: "millimeters", mm: 1 },
  5: { name: "centimeters", mm: 10 },
  6: { name: "meters", mm: 1000 },
  7: { name: "kilometers", mm: 1_000_000 },
  8: { name: "microinches", mm: 0.0000254 },
  9: { name: "mils", mm: 0.0254 },
  10: { name: "yards", mm: 914.4 },
  11: { name: "angstroms", mm: 1e-7 },
  12: { name: "nanometers", mm: 1e-6 },
  13: { name: "microns", mm: 0.001 },
  14: { name: "decimeters", mm: 100 },
  15: { name: "decameters", mm: 10_000 },
  16: { name: "hectometers", mm: 100_000 },
  17: { name: "gigameters", mm: 1e12 },
  18: { name: "astronomical units", mm: 149_597_870_700_000 },
  19: { name: "light years", mm: 9_460_730_472_580_800_000 },
  20: { name: "parsecs", mm: 30_856_775_814_914_000_000 },
  21: { name: "US survey feet", mm: 304.8006096012192 },
  22: { name: "US survey inches", mm: 25.4000508001016 },
  23: { name: "US survey yards", mm: 914.4018288036576 },
  24: { name: "US survey miles", mm: 1_609_347.2186944 },
};

/** Reads HEADER $INSUNITS (code 9 followed by code 70) and returns the mm scale, warning on unknown nonzero codes. */
function readInsUnitsScale(pairs: Array<[number, string]>, warnings: string[]): number {
  let code: number | null = null;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 9 && v.trim().toUpperCase() === "$INSUNITS") {
      for (let j = i + 1; j < Math.min(pairs.length, i + 4); j++) {
        if (pairs[j][0] === 70) { code = parseIntCode(pairs[j][1], 0); break; }
        if (pairs[j][0] === 9 || (pairs[j][0] === 0 && pairs[j][1] === "ENDSEC")) break;
      }
      break;
    }
  }
  if (code === null || code === 0) return 1;
  const known = INSUNITS_TO_MM[code];
  if (!known) {
    warnings.push(`Unrecognized $INSUNITS code ${code} — importing at the default 1 DXF unit = 1 mm.`);
    return 1;
  }
  if (known.mm !== 1) warnings.push(`DXF $INSUNITS=${code} (${known.name}) converted to millimetres (×${known.mm}).`);
  return known.mm;
}

function parseBlocks(pairs: Array<[number, string]>, warnings: string[]): Map<string, DxfBlock> {
  const blocks = new Map<string, DxfBlock>();
  const range = findSectionRange(pairs, "BLOCKS");
  if (!range) return blocks;
  const raw = splitRawEntities(pairs, range);
  let current: DxfBlock | null = null;
  for (const e of raw) {
    const t = e.type.toUpperCase();
    if (t === "BLOCK") {
      if (current && current.name) {
        blocks.set(current.name.toUpperCase(), current);
        warnings.push(`Block "${current.name}" had no ENDBLK — definition ended at the next BLOCK.`);
      }
      const name = (firstValue(e, 2) ?? firstValue(e, 3) ?? "").trim();
      const base: [number, number] = [parseDouble(firstValue(e, 10), 0), parseDouble(firstValue(e, 20), 0)];
      current = { name, base, entities: [] };
    } else if (t === "ENDBLK") {
      if (current) {
        if (current.name) blocks.set(current.name.toUpperCase(), current);
        current = null;
      }
    } else if (current) {
      current.entities.push(e);
    }
  }
  if (current && current.name) {
    blocks.set(current.name.toUpperCase(), current);
    warnings.push(`Block "${current.name}" had no ENDBLK — definition ran to the end of the BLOCKS section.`);
  }
  return blocks;
}

// Helpers to read typed values from a RawEntity's pairs
function firstValue(entity: RawEntity, code: number): string | undefined {
  for (const [c, v] of entity.pairs) if (c === code) return v;
  return undefined;
}

function allValues(entity: RawEntity, code: number): string[] {
  const out: string[] = [];
  for (const [c, v] of entity.pairs) if (c === code) out.push(v);
  return out;
}

function parseDouble(s: string | undefined, fallback: number): number {
  if (s === undefined) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function parseIntCode(s: string | undefined, fallback: number): number {
  if (s === undefined) return fallback;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Bulge -> arc conversion
// DXF LWPOLYLINE / POLYLINE VERTEX bulge = tan(theta/4), where theta is the
// included angle. Positive bulge => arc bulges to the left of the segment
// direction. We compute the arc centre/radius/angles for an XY-plane arc
// (normal [0,0,1]) and map to addArc's CCW-about-normal convention.

function bulgeToArc(p0: Point2, p1: Point2, bulge: number): { center: Point2; radius: number; startAngleDeg: number; endAngleDeg: number } | null {
  if (bulge === 0) return null;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const chordLen = Math.hypot(dx, dy);
  if (chordLen < 1e-9) return null;
  const bAbs = Math.abs(bulge);
  // Included angle magnitude
  // Use derived formulas via radius/centre without explicitly computing theta
  // to avoid atan small-angle loss: radius = chord * (1+b^2)/(4|b|)
  const radius = chordLen * (1 + bAbs * bAbs) / (4 * bAbs);
  if (!Number.isFinite(radius) || radius <= 0) return null;
  const mid: Point2 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
  const half = chordLen / 2;
  const distCenterToMid = Math.sqrt(Math.max(0, radius * radius - half * half));
  // Unit left normal of chord direction
  const ux = -dy / chordLen;
  const uy = dx / chordLen;
  // Positive bulge => arc left of direction => centre right of chord (south for east chord)
  const sign = Math.sign(bulge);
  const cx = mid[0] - ux * distCenterToMid * sign;
  const cy = mid[1] - uy * distCenterToMid * sign;
  const a0 = (Math.atan2(p0[1] - cy, p0[0] - cx) * 180) / Math.PI;
  const a1 = (Math.atan2(p1[1] - cy, p1[0] - cx) * 180) / Math.PI;
  // Normalize to [0,360) for comparison, but keep signed for addArc which
  // allows any degree and wraps CCW.
  // The bulge arc's minor side is the bulge side; the CCW direction from a0
  // to a1 depends on which side the centre is. For positive bulge (centre
  // south of east chord), the minor north arc is CLOCKWISE (a0 135° -> 45°
  // CCW is 270° major, CW is 90° minor). addArc's convention is CCW, so
  // we must ensure the CCW sweep equals the minor angle when bulge>0.
  // Detect by computing both sweeps: ccw = (a1 - a0) normalized to (0,360),
  // cw = 360 - ccw. The bulge's included angle magnitude is 4*atan(|b|).
  const thetaDeg = (4 * Math.atan(bAbs) * 180) / Math.PI; // 0..360, but for |b|<=1, 0..180; for |b|>1, 180..360
  // Determine which sweep matches theta (minor vs major depends on |b|<=1 vs >1).
  // For |b| <=1, theta <=180 and we expect minor arc = theta. For |b|>1, theta>180
  // and the minor bulge still corresponds to theta, which is >180, so the arc
  // itself is major (>180) — still the bulge side is theta CCW or CW?
  // Simpler: decide desired CCW sweep: if bulge>0, the minor/major on the left
  // side corresponds to a CW sweep when centre south (above gives). So desired
  // CCW is 360 - theta. For bulge<0, CCW is theta.
  // Check: b=0.5 positive theta~106°, centre south, cw 106° is bulge north, ccw 254° major. So desired CCW for positive bulge is 360-theta.
  // For b=-0.5 negative theta~106°, centre north, cw 254° not bulge, ccw 106° is bulge south? Wait b negative bulges right (south for east chord), south bulge with centre north gives ccw? Let's see centre north case a0 -135°(225°) a1 -45°(315°), ccw 225->315 is 90°? Actually 225 to 315 ccw 90° (south side minor). That's bulge south minor CW? Hmm we need empirical.
  // Instead of reasoning, determine ccw sweep for our computed a0,a1 and compare
  // which of ccw/cw equals theta (within tolerance) — that tells which direction
  // is the bulge side.
  let ccw = a1 - a0;
  while (ccw < 0) ccw += 360;
  while (ccw >= 360) ccw -= 360;
  if (ccw === 0) ccw = 360;
  const cw = 360 - ccw;
  // theta is the included angle on bulge side (0..360)
  // If bulge positive and our centre south gave ccw=254°, cw=106°=theta, then
  // the bulge side is cw, not ccw. So to express as a CCW addArc, we must swap
  // start/end so CCW becomes the bulge side.
  const eps = 1e-6;
  const matchesCcw = Math.abs(ccw - thetaDeg) < 1e-4 || Math.abs(ccw - (360 - thetaDeg)) < 1e-4; // tolerate?
  // Actually ccw should be either theta or 360-theta. We want ccw == theta when bulge side is CCW.
  // Our computed ccw is directly from geometry. If abs(ccw - theta) < eps, bulge is CCW as is.
  // If abs(cw - theta) < eps (i.e. abs(ccw - (360-theta))<eps), bulge is CW, need swap.
  if (Math.abs(ccw - thetaDeg) < 1e-3) {
    // CCW already matches theta — keep a0->a1
    return { center: [cx, cy], radius, startAngleDeg: a0, endAngleDeg: a1 };
  } else if (Math.abs(cw - thetaDeg) < 1e-3) {
    // CW matches theta — swap to make CCW the bulge side
    return { center: [cx, cy], radius, startAngleDeg: a1, endAngleDeg: a0 };
  } else {
    // Fallback: choose the direction matching theta more closely
    if (Math.abs(ccw - thetaDeg) < Math.abs(cw - thetaDeg)) {
      return { center: [cx, cy], radius, startAngleDeg: a0, endAngleDeg: a1 };
    } else {
      return { center: [cx, cy], radius, startAngleDeg: a1, endAngleDeg: a0 };
    }
  }
}

function pointsEqual(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function hasRepeatedConsecutive(points: Vec3[]): boolean {
  for (let i = 1; i < points.length; i++) if (pointsEqual(points[i], points[i - 1])) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Entity handlers

function handleLine(entity: RawEntity, ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM): void {
  const x1 = parseDouble(firstValue(entity, 10), NaN);
  const y1 = parseDouble(firstValue(entity, 20), NaN);
  const x2 = parseDouble(firstValue(entity, 11), NaN);
  const y2 = parseDouble(firstValue(entity, 21), NaN);
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
  const [tx1, ty1] = applyXform(xform, x1, y1);
  const [tx2, ty2] = applyXform(xform, x2, y2);
  const start: Vec3 = [tx1, ty1, 0];
  const end: Vec3 = [tx2, ty2, 0];
  if (pointsEqual(start, end)) return;
  ops.push({ op: "addLine", start, end });
}

function handleCircle(entity: RawEntity, ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM, warnings: string[] = [], where = ""): void {
  const cx = parseDouble(firstValue(entity, 10), NaN);
  const cy = parseDouble(firstValue(entity, 20), NaN);
  const r = parseDouble(firstValue(entity, 40), NaN);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) return;
  const sim = similarityOf(xform);
  if (!sim) {
    warnings.push(`Skipped CIRCLE at (${cx}, ${cy})${where}: a non-uniformly scaled INSERT would turn it into an ellipse.`);
    return;
  }
  const [tx, ty] = applyXform(xform, cx, cy);
  ops.push({ op: "addCircleProfile", center: [tx, ty, 0], normal: [0, 0, 1], radius: r * sim.scale });
}

function handleArc(entity: RawEntity, ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM, warnings: string[] = [], where = ""): void {
  const cx = parseDouble(firstValue(entity, 10), NaN);
  const cy = parseDouble(firstValue(entity, 20), NaN);
  const r = parseDouble(firstValue(entity, 40), NaN);
  const a0 = parseDouble(firstValue(entity, 50), NaN);
  const a1 = parseDouble(firstValue(entity, 51), NaN);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0 || !Number.isFinite(a0) || !Number.isFinite(a1)) return;
  if (a0 === a1) return;
  const sim = similarityOf(xform);
  if (!sim) {
    warnings.push(`Skipped ARC at (${cx}, ${cy})${where}: a non-uniformly scaled INSERT would turn it into an ellipse.`);
    return;
  }
  const [tx, ty] = applyXform(xform, cx, cy);
  let startAngleDeg = a0;
  let endAngleDeg = a1;
  if (!preservesAngles(xform)) {
    const sa = mapAngle(xform, a0);
    const ea = mapAngle(xform, a1);
    // A reflection reverses the sweep direction; swap so addArc's CCW convention draws the same arc.
    if (sim.reflection) {
      startAngleDeg = ea;
      endAngleDeg = sa;
    } else {
      startAngleDeg = sa;
      endAngleDeg = ea;
    }
  }
  if (startAngleDeg === endAngleDeg) return;
  ops.push({
    op: "addArc",
    center: [tx, ty, 0],
    normal: [0, 0, 1],
    radius: r * sim.scale,
    startAngleDeg,
    endAngleDeg,
  });
}

function handleEllipse(
  entity: RawEntity,
  ops: EditOp[],
  xform: DxfTransform = IDENTITY_XFORM,
  warnings: string[] = [],
  where = ""
): void {
  const cx = parseDouble(firstValue(entity, 10), NaN);
  const cy = parseDouble(firstValue(entity, 20), NaN);
  const mx = parseDouble(firstValue(entity, 11), NaN);
  const my = parseDouble(firstValue(entity, 21), NaN);
  const ratio = parseDouble(firstValue(entity, 40), NaN);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(ratio) || !(ratio > 0) || ratio > 1) {
    return;
  }
  const majorLen = Math.hypot(mx, my);
  if (!(majorLen > 1e-12)) return;
  const nx = parseDouble(firstValue(entity, 210), 0);
  const ny = parseDouble(firstValue(entity, 220), 0);
  const nz = parseDouble(firstValue(entity, 230), 1);
  if (!(Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9 && nz > 0)) {
    warnings.push(`Skipped ELLIPSE at (${cx}, ${cy})${where}: only a +Z extrusion normal is imported into the XY plane.`);
    return;
  }
  const rawStart = firstValue(entity, 41);
  const rawEnd = firstValue(entity, 42);
  const a0 = rawStart === undefined ? 0 : parseDouble(rawStart, NaN);
  const a1 = rawEnd === undefined ? 2 * Math.PI : parseDouble(rawEnd, NaN);
  if (!Number.isFinite(a0) || !Number.isFinite(a1) || a0 === a1) return;
  const sim = similarityOf(xform);
  if (!sim) {
    warnings.push(`Skipped ELLIPSE at (${cx}, ${cy})${where}: a non-uniformly scaled INSERT would turn it into a skewed ellipse.`);
    return;
  }
  const [tx, ty] = applyXform(xform, cx, cy);
  const txMajor = xform.a * mx + xform.b * my;
  const tyMajor = xform.c * mx + xform.d * my;
  const newMajorLen = Math.hypot(txMajor, tyMajor);
  if (!(newMajorLen > 1e-12)) return;
  const up: Vec3 = [txMajor / newMajorLen, tyMajor / newMajorLen, 0];
  const toDeg = (rad: number): number => (rad * 180) / Math.PI;
  const startDeg = sim.reflection ? -toDeg(a1) : toDeg(a0);
  const endDeg = sim.reflection ? -toDeg(a0) : toDeg(a1);
  if (startDeg === endDeg) return;
  ops.push({
    op: "addEllipseArc",
    center: [tx, ty, 0],
    normal: [0, 0, 1],
    up,
    radiusX: majorLen * sim.scale,
    radiusY: majorLen * sim.scale * ratio,
    startAngleDeg: startDeg,
    endAngleDeg: endDeg,
  });
}

function handleSpline(entity: RawEntity, ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM): void {
  // Collect control points: repeated 10/20/30 groups
  const xs = allValues(entity, 10).map(Number);
  const ys = allValues(entity, 20).map(Number);
  const zs = allValues(entity, 30).map(Number);
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return;
  const points: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i], z = zs[i] ?? 0;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const [tx, ty] = applyXform(xform, x, y);
    points.push([tx, ty, z]);
  }
  if (points.length < 2) return;
  if (hasRepeatedConsecutive(points)) return;
  ops.push({ op: "addSpline", points });
}

interface PolyVertex {
  x: number;
  y: number;
  bulge: number;
}

/** Transforms a polyline vertex list; returns null (warning pushed) when an arc bulge meets a non-similarity transform. */
function transformVertices(
  vertices: PolyVertex[],
  xform: DxfTransform,
  warnings: string[],
  kind: string,
  where: string
): PolyVertex[] | null {
  const hasBulge = vertices.some((v) => v.bulge !== 0);
  const sim = hasBulge ? similarityOf(xform) : null;
  if (hasBulge && !sim) {
    warnings.push(`Skipped ${kind}${where}: a non-uniformly scaled INSERT would turn its bulge arcs into ellipses.`);
    return null;
  }
  return vertices.map((v) => {
    const [tx, ty] = applyXform(xform, v.x, v.y);
    return { x: tx, y: ty, bulge: sim?.reflection ? -v.bulge : v.bulge };
  });
}

function emitPolylineSegments(verts: PolyVertex[], closed: boolean, ops: EditOp[]): void {
  const hasBulge = verts.some((v) => v.bulge !== 0);
  if (!hasBulge) {
    // Single polyline op for the whole outline
    const points: Vec3[] = verts.map((v) => [v.x, v.y, 0] as Vec3);
    if (closed) {
      if (points.length < 3) return;
      if (pointsEqual(points[0], points[points.length - 1])) return;
    } else {
      if (points.length < 2) return;
    }
    if (hasRepeatedConsecutive(points)) return;
    ops.push({ op: "addPolyline", points, closed });
    return;
  }

  // Mixed straight/bulge: emit per-segment ops
  const segCount = closed ? verts.length : verts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    if (a.x === b.x && a.y === b.y) continue;
    if (a.bulge !== 0) {
      const arc = bulgeToArc([a.x, a.y], [b.x, b.y], a.bulge);
      if (!arc) {
        // Degenerate bulge -> fallback to straight line
        const start: Vec3 = [a.x, a.y, 0];
        const end: Vec3 = [b.x, b.y, 0];
        if (!pointsEqual(start, end)) ops.push({ op: "addLine", start, end });
        continue;
      }
      // Skip degenerate radius
      if (arc.radius <= 0) continue;
      if (arc.startAngleDeg === arc.endAngleDeg) continue;
      ops.push({ op: "addArc", center: [arc.center[0], arc.center[1], 0], normal: [0, 0, 1], radius: arc.radius, startAngleDeg: arc.startAngleDeg, endAngleDeg: arc.endAngleDeg });
    } else {
      const start: Vec3 = [a.x, a.y, 0];
      const end: Vec3 = [b.x, b.y, 0];
      if (pointsEqual(start, end)) continue;
      ops.push({ op: "addLine", start, end });
    }
  }
}

function preparePolylineVerts(
  vertices: PolyVertex[],
  closed: boolean,
  xform: DxfTransform,
  warnings: string[],
  kind: string,
  where: string
): PolyVertex[] | null {
  if (vertices.length < 2) return null;
  // Filter degenerate consecutive duplicate positions before processing
  const filtered: PolyVertex[] = [];
  for (const v of vertices) {
    if (filtered.length > 0 && filtered[filtered.length - 1].x === v.x && filtered[filtered.length - 1].y === v.y) continue;
    filtered.push(v);
  }
  if (filtered.length < 2) return null;
  // If closed, ensure we don't have duplicate closing vertex that equals first
  let verts = filtered;
  if (closed && verts.length >= 2 && verts[0].x === verts[verts.length - 1].x && verts[0].y === verts[verts.length - 1].y) {
    // DXF may duplicate first vertex at end when closed — remove last to avoid zero-length closing segment
    verts = verts.slice(0, -1);
    if (verts.length < 2) return null;
  }
  return transformVertices(verts, xform, warnings, kind, where);
}

function handleLwPolyline(entity: RawEntity, ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM, warnings: string[] = [], where = ""): void {
  // 70 closed flag bit 0
  const flags = parseIntCode(firstValue(entity, 70), 0);
  const closed = (flags & 1) !== 0;
  // Collect vertices: each 10 starts a new vertex, with paired 20 and following 42 (bulge for segment starting at this vertex)
  const vertices: PolyVertex[] = [];
  let cur: { x?: number; y?: number; bulge: number } | null = null;
  for (const [code, val] of entity.pairs) {
    if (code === 10) {
      if (cur && cur.x !== undefined && cur.y !== undefined) vertices.push({ x: cur.x, y: cur.y, bulge: cur.bulge });
      cur = { bulge: 0 };
      const n = Number(val);
      if (Number.isFinite(n)) cur.x = n;
    } else if (code === 20) {
      if (cur) {
        const n = Number(val);
        if (Number.isFinite(n)) cur.y = n;
      }
    } else if (code === 42) {
      if (cur) {
        const n = Number(val);
        if (Number.isFinite(n)) cur.bulge = n;
      }
    }
  }
  if (cur && cur.x !== undefined && cur.y !== undefined) vertices.push({ x: cur.x, y: cur.y, bulge: cur.bulge });
  const verts = preparePolylineVerts(vertices, closed, xform, warnings, "LWPOLYLINE", where);
  if (!verts) return;
  emitPolylineSegments(verts, closed, ops);
}

function handlePolylineWithVertices(polyline: RawEntity, vertexEntities: RawEntity[], ops: EditOp[], xform: DxfTransform = IDENTITY_XFORM, warnings: string[] = [], where = ""): void {
  const flags = parseIntCode(firstValue(polyline, 70), 0);
  const closed = (flags & 1) !== 0;
  const vertices: PolyVertex[] = [];
  for (const v of vertexEntities) {
    const x = parseDouble(firstValue(v, 10), NaN);
    const y = parseDouble(firstValue(v, 20), NaN);
    const bulge = parseDouble(firstValue(v, 42), 0);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    vertices.push({ x, y, bulge });
  }
  const verts = preparePolylineVerts(vertices, closed, xform, warnings, "POLYLINE", where);
  if (!verts) return;
  emitPolylineSegments(verts, closed, ops);
}

function handleInsert(
  entity: RawEntity,
  ops: EditOp[],
  xform: DxfTransform,
  blocks: Map<string, DxfBlock>,
  warnings: string[],
  where: string,
  depth: number,
  stack: Set<string>
): void {
  const name = (firstValue(entity, 2) ?? "").trim();
  if (!name) return;
  const cols = parseIntCode(firstValue(entity, 70), 1);
  const rows = parseIntCode(firstValue(entity, 71), 1);
  if (cols > 1 || rows > 1) {
    warnings.push(`Skipped INSERT "${name}"${where}: MINSERT arrays (${cols} columns × ${rows} rows) are not expanded.`);
    return;
  }
  if (depth >= 16) {
    warnings.push(`Skipped INSERT "${name}"${where}: block nesting exceeds 16 levels.`);
    return;
  }
  const key = name.toUpperCase();
  const block = blocks.get(key);
  if (!block) {
    warnings.push(`Skipped INSERT "${name}"${where}: block definition not found.`);
    return;
  }
  if (stack.has(key)) {
    warnings.push(`Skipped INSERT "${name}"${where}: cyclic block reference.`);
    return;
  }
  const ix = parseDouble(firstValue(entity, 10), 0);
  const iy = parseDouble(firstValue(entity, 20), 0);
  const sx = parseDouble(firstValue(entity, 41), 1);
  const sy = parseDouble(firstValue(entity, 42), 1);
  const rot = parseDouble(firstValue(entity, 50), 0);
  if (![ix, iy, sx, sy, rot].every(Number.isFinite) || sx === 0 || sy === 0) {
    warnings.push(`Skipped INSERT "${name}"${where}: non-finite insertion/scale/rotation or zero scale.`);
    return;
  }
  const local = composeXform(
    translationXform(ix, iy),
    composeXform(rotationXform(rot), composeXform(scalingXform(sx, sy), translationXform(-block.base[0], -block.base[1])))
  );
  const combined = composeXform(xform, local);
  const nextStack = new Set(stack);
  nextStack.add(key);
  const childWhere = where ? `${where} > "${block.name}"` : ` inside block "${block.name}"`;
  processEntityList(block.entities, ops, blocks, combined, warnings, childWhere, depth + 1, nextStack);
}

function processEntityList(
  rawEntities: RawEntity[],
  ops: EditOp[],
  blocks: Map<string, DxfBlock>,
  xform: DxfTransform,
  warnings: string[],
  where: string,
  depth = 0,
  stack: Set<string> = new Set()
): void {
  // Walk raw entities, grouping POLYLINE + VERTEX chains
  for (let i = 0; i < rawEntities.length; i++) {
    const e = rawEntities[i];
    const t = e.type.toUpperCase();
    try {
      switch (t) {
        case "LINE":
          handleLine(e, ops, xform);
          break;
        case "CIRCLE":
          handleCircle(e, ops, xform, warnings, where);
          break;
        case "ARC":
          handleArc(e, ops, xform, warnings, where);
          break;
        case "ELLIPSE":
          handleEllipse(e, ops, xform, warnings, where);
          break;
        case "SPLINE":
          handleSpline(e, ops, xform);
          break;
        case "LWPOLYLINE":
          handleLwPolyline(e, ops, xform, warnings, where);
          break;
        case "POLYLINE": {
          const verts: RawEntity[] = [];
          let j = i + 1;
          while (j < rawEntities.length) {
            const nxt = rawEntities[j];
            if (nxt.type.toUpperCase() === "VERTEX") { verts.push(nxt); j++; }
            else if (nxt.type.toUpperCase() === "SEQEND") { j++; break; }
            else break;
          }
          handlePolylineWithVertices(e, verts, ops, xform, warnings, where);
          // Advance i to last consumed
          i = j - 1;
          break;
        }
        case "INSERT":
          handleInsert(e, ops, xform, blocks, warnings, where, depth, stack);
          break;
        case "VERTEX":
        case "SEQEND":
          // Handled as part of POLYLINE above; standalone VERTEX outside a
          // POLYLINE chain is not meaningful — skip.
          break;
        default:
          // Unsupported entity (TEXT, MTEXT, DIMENSION, HATCH, ATTRIB, ...)
          break;
      }
    } catch {
      warnings.push(`Skipped malformed ${t} entity.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Public API

/**
 * Parses DXF text (ASCII R12/2000) and returns EditOps for the supported
 * entities found in the ENTITIES section. Flat XY at z=0, scaled to mm from
 * the header's $INSUNITS (1 unit = 1 mm when absent/unitless), Y-up native.
 * Degenerate/unknown entities are silently skipped, same
 * graceful-degradation rule as every other import path in this codebase.
 */
export function parseDxf(text: string): DxfParseResult {
  const ops: EditOp[] = [];
  const warnings: string[] = [];
  const pairs = extractPairs(text);
  const range = findEntitiesRange(pairs);
  if (!range) {
    return { ops, warnings: ["No ENTITIES section found — nothing to import."] };
  }
  const rawEntities = splitRawEntities(pairs, range);
  const blocks = parseBlocks(pairs, warnings);
  const unitScale = readInsUnitsScale(pairs, warnings);
  const rootXform = unitScale === 1 ? IDENTITY_XFORM : scalingXform(unitScale, unitScale);
  processEntityList(rawEntities, ops, blocks, rootXform, warnings, "");
  return { ops, warnings };
}

/**
 * Convenience: extract raw entities for testing low-level parsing without
 * going through the op-mapping layer.
 */
export function parseDxfRawEntities(text: string): RawEntity[] {
  const pairs = extractPairs(text);
  const range = findEntitiesRange(pairs);
  if (!range) return [];
  return splitRawEntities(pairs, range);
}

// Re-export for tests that need bulge math directly
export const _test = { bulgeToArc, extractPairs, findEntitiesRange, splitRawEntities };
