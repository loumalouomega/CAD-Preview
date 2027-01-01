/**
 * Frame members along wireframe edges (roadmap "Frame members along
 * wireframe edges", probe 3.20): the pure profile table + joint planner
 * shared by the panel form, the headless op consumer and the kernel op.
 * The kernel (`occtOperations.ts`'s `frameMembers` case) executes the plan
 * this module computes — spine endpoints, per-end cut planes and cut
 * lengths — so panel, tool and replay cannot disagree.
 *
 * Joint rules (probe-verified): a vertex of degree ≥3 has no planar mitre
 * and requires a butt joint. Degree-2 joints are mitred (bisector plane,
 * incoming/outgoing keep opposite sides) or butted (the straighter
 * continuation — on a tie, the longer member — runs through, the other
 * terminates at its face). Free ends are cut square at the endpoint.
 *
 * A butted member is cut square by default, so one that arrives at an angle
 * still enters the member it meets. `fitEnds` cuts it along that member's face
 * instead, and members that would meet beside it along the plane between them.
 */

export type V3 = [number, number, number];

export type FrameSectionKind = "tube" | "bar" | "angle" | "i" | "u" | "round-tube";

export interface FrameProfile {
  name: string;
  section: FrameSectionKind;
  /** Profile width (e1 extent) in mm. */
  widthMm: number;
  /** Profile height (e2 extent) in mm. */
  heightMm: number;
  /** Wall thickness in mm (tube/angle); 0 for bar. */
  wallMm: number;
  /** Flange thickness for I and U sections. wallMm is the web thickness. */
  flangeMm?: number;
  /** Root radius of I and U sections. Beam export counts it; the solids keep sharp corners. */
  radiusMm?: number;
  description?: string;
}

/** The bundled starter table — compiled in so panel, host and kernel agree without file plumbing. */
export const STARTER_FRAME_PROFILES: FrameProfile[] = [
  { name: "tube-20x20x2", section: "tube", widthMm: 20, heightMm: 20, wallMm: 2, description: "Square tube 20×20, 2 mm wall" },
  { name: "tube-40x40x3", section: "tube", widthMm: 40, heightMm: 40, wallMm: 3, description: "Square tube 40×40, 3 mm wall" },
  { name: "tube-30x20x2", section: "tube", widthMm: 30, heightMm: 20, wallMm: 2, description: "Rectangular tube 30×20, 2 mm wall" },
  { name: "bar-20x20", section: "bar", widthMm: 20, heightMm: 20, wallMm: 0, description: "Solid square bar 20×20" },
  { name: "angle-20x20x2", section: "angle", widthMm: 20, heightMm: 20, wallMm: 2, description: "Angle iron 20×20 legs, 2 mm thick" },
  { name: "IPE100", section: "i", widthMm: 55, heightMm: 100, wallMm: 4.1, flangeMm: 5.7, radiusMm: 7, description: "IPE 100, drawn without root fillets" },
  { name: "HEA100", section: "i", widthMm: 100, heightMm: 96, wallMm: 5, flangeMm: 8, radiusMm: 12, description: "HEA 100, drawn without root fillets" },
  { name: "UPN100", section: "u", widthMm: 50, heightMm: 100, wallMm: 6, flangeMm: 8.5, description: "UPN 100 with parallel flanges and sharp corners" },
  { name: "CHS48.3x3.2", section: "round-tube", widthMm: 48.3, heightMm: 48.3, wallMm: 3.2 },
];

export function frameDimensions({ section, widthMm, heightMm, wallMm, flangeMm, radiusMm }: FrameProfile) {
  return { section, widthMm, heightMm, wallMm, ...(flangeMm === undefined ? {} : { flangeMm }), ...(radiusMm === undefined ? {} : { radiusMm }) };
}

export function validateFrameProfile(raw: unknown): FrameProfile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const section = r.section;
  const w = r.widthMm, h = r.heightMm, t = r.wallMm;
  if (!name || name.length > 120) return null;
  if (section !== "tube" && section !== "bar" && section !== "angle" && section !== "i" && section !== "u" && section !== "round-tube") return null;
  if (typeof w !== "number" || !Number.isFinite(w) || w <= 0) return null;
  if (typeof h !== "number" || !Number.isFinite(h) || h <= 0) return null;
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0) return null;
  const f = r.flangeMm;
  if (section === "i" || section === "u") {
    if (typeof f !== "number" || !(f > 0 && 2 * f < h && t > 0 && t < w)) return null;
  } else if (f !== undefined) return null;
  const radius = r.radiusMm;
  if (radius !== undefined) {
    if (typeof radius !== "number" || !(radius >= 0) || typeof f !== "number") return null;
    if (2 * (f + radius) >= h || t + (section === "i" ? 2 : 1) * radius >= w) return null;
  }
  if (section === "round-tube" && w !== h) return null;
  if ((section === "tube" || section === "round-tube") && !(t > 0 && 2 * t < Math.min(w, h))) return null;
  if (section === "angle" && !(t > 0 && t < Math.min(w, h))) return null;
  if (section === "bar" && t !== 0) return null;
  return {
    name, section, widthMm: w, heightMm: h, wallMm: t,
    ...(typeof f === "number" ? { flangeMm: f } : {}),
    ...(typeof radius === "number" && radius > 0 ? { radiusMm: radius } : {}),
    ...(typeof r.description === "string" && r.description ? { description: r.description } : {}),
  };
}

/** Tolerant parse of a caller profile library JSON (`{version, profiles: {name: profile}}` or an array). */
export function parseFrameProfilesJson(text: string): FrameProfile[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return []; }
  const entries: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === "object" && (data as { profiles?: unknown }).profiles && typeof (data as { profiles: unknown }).profiles === "object"
      ? Object.entries((data as { profiles: Record<string, unknown> }).profiles).map(([name, v]) =>
          v && typeof v === "object" ? { name, ...(v as object) } : null)
      : [];
  const out: FrameProfile[] = [];
  for (const e of entries) {
    const p = validateFrameProfile(e);
    if (p && !out.some((x) => x.name === p.name)) out.push(p);
  }
  return out;
}

/** FreeCAD BIM profiles.csv uses unquoted, millimetre-valued rows. */
function parseFrameCsv(path: string, text: string, warnings: string[]): FrameProfile[] {
  const profiles = new Map<string, FrameProfile>();
  const skipped = new Map<string, number[]>();
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const [, name, kind, ...fields] = line.split(",").map((v) => v.trim());
    const [a, b, t, f] = fields.map(Number);
    let section: FrameSectionKind | undefined;
    let dimensions: number;
    switch (kind) {
      case "H": section = "i"; dimensions = 4; break;
      case "U": section = "u"; dimensions = fields.length === 3 ? 3 : 4; break;
      case "C": section = "round-tube"; dimensions = 2; break;
      case "R": section = "bar"; dimensions = 2; break;
      case "RH": section = "tube"; dimensions = 3; break;
      case "L": section = "angle"; dimensions = 3; break;
      default: dimensions = 0;
    }
    // U rows give the web span first. Orient the web vertically, opening right.
    const profile = fields.length === dimensions && validateFrameProfile({
      name, section,
      widthMm: kind === "U" ? b : a,
      heightMm: kind === "U" || kind === "C" ? a : b,
      wallMm: kind === "C" ? b : kind === "R" ? 0 : t,
      flangeMm: kind === "U" ? f ?? t : f,
    });
    if (profile && !profiles.has(name)) {
      profiles.set(name, profile);
      return;
    }
    const reason = !section ? "unsupported class " + kind : profile ? "duplicate name" : "invalid dimensions or name";
    const lines = skipped.get(reason) ?? [];
    lines.push(index + 1);
    skipped.set(reason, lines);
  });
  for (const [reason, lines] of skipped) warnings.push(`Frame profile library "${path}" skipped rows ${lines.join(", ")} (${reason}).`);
  return [...profiles.values()];
}

/** Caller profiles win name collisions over the bundled starter table. */
export function mergeFrameProfiles(caller: FrameProfile[]): FrameProfile[] {
  const byName = new Map(STARTER_FRAME_PROFILES.map((p) => [p.name, p]));
  for (const p of caller) byName.set(p.name, p);
  return [...byName.values()];
}

/** One caller profile-library file already read by its consumer (`null` = unreadable/missing). */
export interface FrameProfileLibrarySource {
  path: string;
  text: string | null;
}

/**
 * Merges caller frame-profile libraries in order on top of the bundled starter
 * table. Later files win same-name collisions (a file can override an earlier
 * file or a starter); unreadable or empty files warn and are skipped, never
 * failing the whole list — the shared rule for the VS Code setting and the
 * headless `list_frame_profiles` tool.
 */
export function mergeFrameProfileLibraries(sources: readonly FrameProfileLibrarySource[]): {
  profiles: FrameProfile[];
  warnings: string[];
} {
  const caller = new Map<string, FrameProfile>();
  const warnings: string[] = [];
  for (const source of sources) {
    if (source.text === null) {
      warnings.push(`Frame profile library "${source.path}" could not be read — skipped.`);
      continue;
    }
    const parsed = /\.csv$/i.test(source.path) ? parseFrameCsv(source.path, source.text, warnings) : parseFrameProfilesJson(source.text);
    if (parsed.length === 0) {
      warnings.push(`Frame profile library "${source.path}" contains no valid profiles — skipped.`);
      continue;
    }
    for (const p of parsed) caller.set(p.name, p);
  }
  return { profiles: mergeFrameProfiles([...caller.values()]), warnings };
}

/** Section cross-area (mm²): sharp-corner sections and exact annuli. */
export function frameProfileSectionArea(p: FrameProfile): number {
  if (p.section === "bar") return p.widthMm * p.heightMm;
  if (p.section === "round-tube") return Math.PI * p.wallMm * (p.widthMm - p.wallMm);
  if (p.section === "i" || p.section === "u") return 2 * p.widthMm * p.flangeMm! + (p.heightMm - 2 * p.flangeMm!) * p.wallMm;
  if (p.section === "tube") return p.widthMm * p.heightMm - (p.widthMm - 2 * p.wallMm) * (p.heightMm - 2 * p.wallMm);
  return p.wallMm * p.widthMm + (p.heightMm - p.wallMm) * p.wallMm;
}

export interface FrameSectionProperties {
  areaMm2: number;
  /** Centroid in profile-local (width, height) mm coordinates. */
  centroid: [number, number];
  /** Smaller / larger centroidal principal second moments (mm⁴). */
  principalMinMm4: number;
  principalMaxMm4: number;
  /** Direction of the max principal axis from profile width +X, degrees in (−90°, 90°]. */
  principalAngleDeg: number;
  /** Thin-walled torsion estimate is not computed for a swept profile snapshot; null, matching a bare face. */
  torsionEstimateMm4: null;
}

interface PolyMoment {
  area: number;
  cx: number;
  cy: number;
  ixx: number;
  iyy: number;
  ixy: number;
}

/** Raw polygon moments (about the origin) with a positive signed winding. */
function polygonMoment(points: Array<[number, number]>): PolyMoment {
  let a2 = 0, sx = 0, sy = 0, ixx = 0, iyy = 0, ixy = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    const cross = x0 * y1 - x1 * y0;
    a2 += cross;
    sx += (x0 + x1) * cross;
    sy += (y0 + y1) * cross;
    ixx += (y0 * y0 + y0 * y1 + y1 * y1) * cross;
    iyy += (x0 * x0 + x0 * x1 + x1 * x1) * cross;
    ixy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * cross;
  }
  const area = a2 / 2;
  return { area, cx: sx / (6 * area), cy: sy / (6 * area), ixx: ixx / 12, iyy: iyy / 12, ixy: ixy / 24 };
}

/**
 * Exact centroidal principal section properties of a frame profile, from its
 * outer/inner polygons or circular annulus — the
 * same convention as `get_mass_properties`' planar-face `section` block:
 * profile width is +X (Iyy = ∫x²), height is +Y (Ixx = ∫y²), and the
 * principal angle is the MAX-axis direction from +X in (−90°, 90°].
 */
export function frameProfileSectionProperties(p: FrameProfile): FrameSectionProperties {
  if (p.section === "round-tube") {
    const d = p.widthMm, bore = d - 2 * p.wallMm;
    const areaMm2 = frameProfileSectionArea(p);
    const moment = areaMm2 * (d * d + bore * bore) / 16;
    return { areaMm2, centroid: [0, 0], principalMinMm4: moment, principalMaxMm4: moment, principalAngleDeg: 0, torsionEstimateMm4: null };
  }
  const { outer, inner } = frameSectionPolygons(p);
  const o = polygonMoment(outer);
  const i = inner ? polygonMoment(inner) : null;
  const area = o.area - (i?.area ?? 0);
  const sx = o.area * o.cx - (i?.area ?? 0) * (i?.cx ?? 0);
  const sy = o.area * o.cy - (i?.area ?? 0) * (i?.cy ?? 0);
  const cx = sx / area, cy = sy / area;
  const rawIxx = o.ixx - (i?.ixx ?? 0);
  const rawIyy = o.iyy - (i?.iyy ?? 0);
  const rawIxy = o.ixy - (i?.ixy ?? 0);
  // Parallel-axis shift to the combined centroid; tensor off-diagonal is -∫xy.
  const ixx = rawIxx - area * cy * cy;
  const iyy = rawIyy - area * cx * cx;
  const ixyCentroid = rawIxy - area * cx * cy;
  const ixy = ixyCentroid === 0 ? 0 : -ixyCentroid;
  const mean = (ixx + iyy) / 2;
  const radius = Math.hypot((ixx - iyy) / 2, ixy);
  const principalAngleDeg = (0.5 * Math.atan2(2 * ixy, ixx - iyy) * 180) / Math.PI;
  return {
    areaMm2: area,
    centroid: [cx, cy],
    principalMinMm4: mean - radius,
    principalMaxMm4: mean + radius,
    principalAngleDeg,
    torsionEstimateMm4: null,
  };
}

/**
 * Section polygons in profile-local (e1, e2) coordinates, CCW around the
 * member axis (e1 × e2 = dir). `inner` is the tube void (null for solid
 * sections). Angle: legs along −e1 bottom and −e2 side, centred on the
 * section bbox.
 */
export function frameSectionPolygons(p: FrameProfile): { outer: Array<[number, number]>; inner: Array<[number, number]> | null } {
  const hw = p.widthMm / 2, hh = p.heightMm / 2;
  if (p.section === "round-tube") throw new Error("Circular sections require an analytic cylinder");
  if (p.section === "i" || p.section === "u") {
    const y = hh - p.flangeMm!;
    const left = p.section === "i" ? -p.wallMm / 2 : -hw;
    const right = left + p.wallMm;
    const outer: Array<[number, number]> = [[-hw, -hh], [hw, -hh], [hw, -y], [right, -y],
      [right, y], [hw, y], [hw, hh], [-hw, hh]];
    if (p.section === "i") outer.push([-hw, y], [left, y], [left, -y], [-hw, -y]);
    return { outer, inner: null };
  }
  if (p.section === "angle") {
    const t = p.wallMm;
    return {
      outer: [[-hw, -hh], [hw, -hh], [hw, -hh + t], [-hw + t, -hh + t], [-hw + t, hh], [-hw, hh]],
      inner: null,
    };
  }
  const rect = (a: number, b: number): Array<[number, number]> => [[-a, -b], [a, -b], [a, b], [-a, b]];
  return {
    outer: rect(hw, hh),
    inner: p.section === "tube" ? rect(hw - p.wallMm, hh - p.wallMm) : null,
  };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/**
 * Profile basis for a member along `dir`: e1 from the global-Z projection
 * (global-X fallback for near-vertical members), e2 = dir × e1 so
 * e1 × e2 = dir, both rotated about `dir` by `angleDeg`. The kernel op
 * builds profile faces in exactly this basis.
 */
export function frameProfileBasis(dir: V3, angleDeg: number): { e1: V3; e2: V3 } {
  const d = norm(dir);
  let e1 = norm(cross(d, [0, 0, 1]));
  if (vlen(e1) < 1e-9) e1 = norm(cross(d, [1, 0, 0]));
  let e2 = norm(cross(d, e1));
  const th = (angleDeg * Math.PI) / 180;
  if (th !== 0) {
    const cos = Math.cos(th), sin = Math.sin(th);
    const rot = (v: V3): V3 => {
      const term1 = mul(v, cos);
      const term2 = mul(cross(d, v), sin);
      const term3 = mul(d, dot(d, v) * (1 - cos));
      return norm(add(add(term1, term2), term3));
    };
    const r1 = rot(e1), r2 = rot(e2);
    e1 = r1; e2 = r2;
  }
  return { e1, e2 };
}

/** Farthest profile-corner offset along `dir` (mm) — how far a section reaches that way from its centreline. */
export function frameProfileExtent(p: FrameProfile, basis: { e1: V3; e2: V3 }, dir: V3): number {
  if (p.section === "round-tube") return p.widthMm / 2 * Math.hypot(dot(basis.e1, dir), dot(basis.e2, dir));
  const { outer } = frameSectionPolygons(p);
  let mx = -Infinity;
  for (const [a, b] of outer) {
    const corner = add(mul(basis.e1, a), mul(basis.e2, b));
    mx = Math.max(mx, dot(corner, dir));
  }
  return mx;
}

export interface FrameEdgeInput { id: string; start: V3; end: V3 }

export interface FrameEndCut {
  /** A point on the cut plane (the skeleton vertex, or the abutting offset point). */
  point: V3;
  /** Plane normal; the kept side is `keepSign * dot(p - point, normal) >= 0`. */
  normal: V3;
  keepSign: 1 | -1;
}

export interface FrameMemberPlan {
  edgeId: string;
  /** Final spine endpoints of the built member (after butt extensions/insets). */
  from: V3;
  to: V3;
  /** Manufactured centreline length (mm) — the cut-list figure. */
  cutLengthMm: number;
  endCuts: FrameEndCut[];
  /** Ends that turn freely on the joint (see `hinges`). */
  hinges?: ("start" | "end")[];
}

export type FramePlan =
  | { ok: true; members: FrameMemberPlan[] }
  | { ok: false; reason: string };

/** One resolved `frameMembers` op's full plan, keyed to its replay op index. */
export interface FramePlanRecord {
  opIndex: number;
  edgeIds: string[];
  profile: FrameProfile;
  angleDeg: number;
  corner: "mitre" | "butt";
  fitEnds?: boolean;
  /** Bending axis the hinges release; both when absent. */
  hingeAxis?: 2 | 3;
  skeleton?: FrameEdgeInput[];
  plan: FramePlan;
}

export interface FrameCutEndAnnotation {
  end: "start" | "end";
  type: "mitre" | "butt";
  /** Bevel angle relative to a square cut (0° = square butt, 45° = 45° mitre). */
  angleDeg: number;
}

export interface FrameCutRow {
  opIndex: number;
  edgeId: string;
  from: V3;
  to: V3;
  cutLengthMm: number;
  sectionAreaMm2: number;
  volumeMm3: number;
  endCutCount: number;
  endCuts: FrameCutEndAnnotation[];
}

export interface FrameCutList {
  rows: FrameCutRow[];
  totalLengthMm: number;
  totalVolumeMm3: number;
  tsv: string;
}

const cNum = (n: number): string => String(Number(n.toFixed(4)));

function formatEndCuts(cuts: readonly FrameCutEndAnnotation[]): string {
  if (cuts.length === 0) return "square";
  return cuts.map((c) => `${c.end}:${c.type} ${cNum(c.angleDeg)}deg`).join("; ");
}

/** Per-member cut list (length, centreline endpoints, end-cut annotations, area, volume) over every successful frame op plan. */
export function frameCutList(records: readonly FramePlanRecord[]): FrameCutList {
  const rows: FrameCutRow[] = [];
  for (const rec of records) {
    if (!rec.plan.ok) continue;
    const area = frameProfileSectionArea(rec.profile);
    for (const m of rec.plan.members) {
      const axis = norm(sub(m.to, m.from));
      const endCuts: FrameCutEndAnnotation[] = m.endCuts.map((c) => {
        const dStart = vlen(sub(c.point, m.from));
        const dEnd = vlen(sub(c.point, m.to));
        const end: "start" | "end" = dStart <= dEnd ? "start" : "end";
        const cn = norm(c.normal);
        const absDot = Math.min(1, Math.abs(dot(axis, cn)));
        const angleDeg = Number(((Math.acos(absDot) * 180) / Math.PI).toFixed(2));
        return { end, type: rec.corner, angleDeg };
      });
      rows.push({
        opIndex: rec.opIndex,
        edgeId: m.edgeId,
        from: [...m.from] as V3,
        to: [...m.to] as V3,
        cutLengthMm: m.cutLengthMm,
        sectionAreaMm2: area,
        volumeMm3: m.cutLengthMm * area,
        endCutCount: endCuts.length,
        endCuts,
      });
    }
  }
  const totalLengthMm = rows.reduce((s, r) => s + r.cutLengthMm, 0);
  const totalVolumeMm3 = rows.reduce((s, r) => s + r.volumeMm3, 0);
  const header = ["Op", "Member", "CutLength_mm", "FromX", "FromY", "FromZ", "ToX", "ToY", "ToZ", "SectionArea_mm2", "Volume_mm3", "EndCuts"];
  const lines = rows.map((r) =>
    [
      String(r.opIndex),
      r.edgeId,
      cNum(r.cutLengthMm),
      cNum(r.from[0]), cNum(r.from[1]), cNum(r.from[2]),
      cNum(r.to[0]), cNum(r.to[1]), cNum(r.to[2]),
      cNum(r.sectionAreaMm2), cNum(r.volumeMm3),
      formatEndCuts(r.endCuts),
    ].join("\t")
  );
  return {
    rows,
    totalLengthMm,
    totalVolumeMm3,
    tsv: [header.join("\t"), ...lines].join("\n"),
  };
}

/**
 * 3-D centrelines DXF: one line per planned member from its final spine `from`
 * to `to` on a custom `CENTERLINE` layer, world coordinates unprojected
 * (true 3-D, unlike the 2-D drawing exports). Pure text writer so the MCP
 * tool can write it without touching the kernel.
 */
export function frameCentrelineDxf(records: readonly FramePlanRecord[], title = "CAD Preview frame centrelines"): string {
  const f = (n: number): string => {
    if (!Number.isFinite(n)) return "0";
    return String(Number(n.toFixed(6))).replace(/\.0+$/, "").replace(/\.$/, "") || "0";
  };
  const out: string[] = [];
  const p = (code: number, value: string | number) => out.push(String(code), String(value));
  p(0, "SECTION"); p(2, "HEADER"); p(9, "$ACADVER"); p(1, "AC1015");
  p(9, "$COMMENTS"); p(1, title); p(0, "ENDSEC");
  p(0, "SECTION"); p(2, "TABLES"); p(0, "TABLE"); p(2, "LAYER"); p(70, 1);
  p(0, "LAYER"); p(2, "CENTERLINE"); p(70, 0); p(62, 3); p(6, "Continuous");
  p(0, "ENDTAB"); p(0, "ENDSEC");
  p(0, "SECTION"); p(2, "ENTITIES");
  for (const rec of records) {
    if (!rec.plan.ok) continue;
    for (const m of rec.plan.members) {
      p(0, "LINE"); p(8, "CENTERLINE");
      p(10, f(m.from[0])); p(20, f(m.from[1])); p(30, f(m.from[2]));
      p(11, f(m.to[0])); p(21, f(m.to[1])); p(31, f(m.to[2]));
    }
  }
  p(0, "ENDSEC"); p(0, "EOF");
  return out.join("\n") + "\n";
}

/** Distinct frame-profile section table (sorted by section + dimensions) for the handoff manifest. */
export interface FrameSectionTableRow extends FrameSectionProperties {
  section: FrameSectionKind;
  widthMm: number;
  heightMm: number;
  wallMm: number;
  /** Flange thickness for I and U sections. wallMm is the web thickness. */
  flangeMm?: number;
  opIndices: number[];
  memberCount: number;
}

export function frameSectionTableFromOps(ops: readonly unknown[]): FrameSectionTableRow[] {
  const byKey = new Map<string, FrameSectionTableRow>();
  ops.forEach((raw, index) => {
    if (!raw || typeof raw !== "object") return;
    const op = raw as { op?: string };
    if (op.op !== "frameMembers") return;
    const f = raw as { edgeIds?: string[]; profile?: Partial<FrameProfile> };
    const p = validateFrameProfile({ ...f.profile, name: "op" });
    if (!p) return;
    const key = `${p.section}:${p.widthMm}:${p.heightMm}:${p.wallMm}:${p.flangeMm ?? 0}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.opIndices.push(index);
      existing.memberCount += f.edgeIds?.length ?? 0;
    } else {
      const props = frameProfileSectionProperties(p);
      byKey.set(key, {
        ...frameDimensions(p),
        ...props,
        opIndices: [index],
        memberCount: f.edgeIds?.length ?? 0,
      });
    }
  });
  return [...byKey.values()].sort((a, b) =>
    a.section.localeCompare(b.section) || a.widthMm - b.widthMm || a.heightMm - b.heightMm || a.wallMm - b.wallMm || (a.flangeMm ?? 0) - (b.flangeMm ?? 0)
  );
}

export const frameVertexKey = (p: V3): string => `${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`;

/** How many unconnected frames the edges draw. */
export function frameGroupCount(edges: readonly FrameEdgeInput[]): number {
  const group = new Map<string, string>();
  const find = (key: string): string => { let k = key; while (group.has(k) && group.get(k) !== k) k = group.get(k)!; return k; };
  for (const { start, end } of edges) {
    const [a, b] = [find(frameVertexKey(start)), find(frameVertexKey(end))];
    group.set(a, a);
    group.set(b, a);
  }
  return [...group].filter(([key, parent]) => key === parent).length;
}

/** Members that meet at less than this angle have no useful joint. */
const MIN_JOINT_ANGLE_DEG = 10;

export interface FramePlanOptions {
  angleDeg?: number;
  corner?: "mitre" | "butt";
  throughFirst?: boolean;
  /** Cut butted members along the faces they meet instead of square. */
  fitEnds?: boolean;
  /** Joints where the members that end there turn freely on the one that runs through. */
  hinges?: { id: string; point: V3 }[];
}

const at = (p: V3): string => `(${p.map((v) => +v.toFixed(3)).join(", ")})`;

/**
 * Plan frame members over skeleton edges: classify joints by endpoint
 * degree, choose through/abutting at butt joints, and compute final spine
 * endpoints + end cut planes per member. Pure — endpoints in, plan out.
 */
export function planFrameMembers(
  edges: FrameEdgeInput[],
  profile: FrameProfile,
  opts: FramePlanOptions = {}
): FramePlan {
  const angleDeg = opts.angleDeg ?? 0;
  const corner = opts.corner ?? "mitre";
  if (opts.throughFirst && corner !== "butt") return { ok: false, reason: "throughFirst requires butt joints." };
  if (opts.fitEnds && corner !== "butt") return { ok: false, reason: "fitEnds requires butt joints." };
  if (edges.length === 0) return { ok: false, reason: "frameMembers needs at least one skeleton edge." };
  const seen = new Set<string>();
  for (const e of edges) {
    if (seen.has(e.id)) return { ok: false, reason: `duplicate skeleton edge id ${e.id}.` };
    seen.add(e.id);
    if (vlen(sub(e.end, e.start)) < 1e-9) return { ok: false, reason: `skeleton edge ${e.id} has zero length.` };
    if (frameVertexKey(e.start) === frameVertexKey(e.end)) return { ok: false, reason: `skeleton edge ${e.id} is a closed loop — a frame member needs two distinct ends.` };
  }

  interface EndRef { edgeIdx: number; atStart: boolean; point: V3 }
  const byVertex = new Map<string, EndRef[]>();
  edges.forEach((e, edgeIdx) => {
    for (const [atStart, point] of [[true, e.start], [false, e.end]] as Array<[boolean, V3]>) {
      const k = frameVertexKey(point);
      const list = byVertex.get(k) ?? [];
      list.push({ edgeIdx, atStart, point });
      byVertex.set(k, list);
    }
  });
  for (const [k, list] of byVertex) {
    if (list.length > 2 && corner === "mitre") {
      const [x, y, z] = k.split(",").map(Number);
      return { ok: false, reason: `vertex (${x}, ${y}, ${z}) joins ${list.length} members — three-member joints have no planar mitre and are refused (use corner: "butt").` };
    }
  }

  const dirOf = (e: FrameEdgeInput): V3 => norm(sub(e.end, e.start));
  interface MemberState {
    edge: FrameEdgeInput;
    from: V3;
    to: V3;
    endCuts: FrameEndCut[];
    /** Explicit manufactured length when it differs from the final spine span (mitred and fitted ends). */
    cutLengthMm?: number;
    hinges: ("start" | "end")[];
  }
  const members: MemberState[] = edges.map((e) => ({ edge: e, from: [...e.start] as V3, to: [...e.end] as V3, endCuts: [], hinges: [] }));

  const extentAlong = (e: FrameEdgeInput, dir: V3): number =>
    frameProfileExtent(profile, frameProfileBasis(dirOf(e), angleDeg), dir);

  const outDir = (r: EndRef): V3 => (r.atStart ? dirOf(edges[r.edgeIdx]) : mul(dirOf(edges[r.edgeIdx]), -1));
  const moveEnd = (r: EndRef, point: V3): void => { if (r.atStart) members[r.edgeIdx].from = point; else members[r.edgeIdx].to = point; };
  /** Shortens (or, when negative, extends) the centreline length at one end. */
  const trim = (r: EndRef, mm: number): void => {
    const m = members[r.edgeIdx];
    m.cutLengthMm = (m.cutLengthMm ?? vlen(sub(m.edge.end, m.edge.start))) - mm;
  };

  /** Ends `branches` on the face of the member that runs through `V`, and against each other. Returns why it cannot. */
  const fitJoint = (V: V3, through: EndRef[], branches: EndRef[]): string | null => {
    const axis = outDir(through[0]);
    const minSin = Math.sin((MIN_JOINT_ANGLE_DEG * Math.PI) / 180) - 1e-12;
    const ends = [];
    for (const ref of branches) {
      const d = outDir(ref);
      const normal = norm(sub(d, mul(axis, dot(d, axis))));
      const sin = dot(d, normal);
      if (!(sin >= minSin)) return `Members ${edges[through[0].edgeIdx].id} and ${edges[ref.edgeIdx].id} meet at ${at(V)} at less than ${MIN_JOINT_ANGLE_DEG} degrees, so their ends cannot be fitted.`;
      const reach = Math.max(...through.map((r) => extentAlong(edges[r.edgeIdx], normal)));
      ends.push({ ref, d, normal, sin, reach });
    }
    for (const { ref, d, normal, sin, reach } of ends) {
      // The centreline meets the face at reach/sin. The corners of the section get there earlier or later.
      const m = members[ref.edgeIdx];
      m.endCuts.push({ point: add(V, mul(normal, reach)), normal, keepSign: 1 });
      trim(ref, reach / sin);
      const spread = extentAlong(edges[ref.edgeIdx], normal);
      const first = (reach - spread) / sin;
      moveEnd(ref, add(V, mul(d, spread > 1e-9 * reach ? first - 1 : first)));
    }
    if (through.length === 1) {
      // One member runs on past the joint until it covers every end that sits on it.
      const travel = mul(axis, -1);
      let past = 0;
      for (const { ref, d, normal, sin, reach } of ends) {
        const slope = dot(d, travel) / sin;
        past = Math.max(past, reach * slope + extentAlong(edges[ref.edgeIdx], sub(travel, mul(normal, slope))));
      }
      moveEnd(through[0], add(V, mul(travel, past)));
      trim(through[0], -past);
    }
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        const between = sub(ends[i].d, ends[j].d);
        if (vlen(between) < 2 * Math.sin((MIN_JOINT_ANGLE_DEG * Math.PI) / 360) - 1e-12) {
          return `Members ${edges[ends[i].ref.edgeIdx].id} and ${edges[ends[j].ref.edgeIdx].id} meet at ${at(V)} at less than ${MIN_JOINT_ANGLE_DEG} degrees, so their ends cannot be fitted.`;
        }
        const plane = norm(between);
        for (const [end, side] of [[ends[i], plane], [ends[j], mul(plane, -1)]] as const) {
          const slope = dot(side, end.d) / end.sin;
          const nearest = end.reach * slope - extentAlong(edges[end.ref.edgeIdx], sub(mul(end.normal, slope), side));
          if (nearest < -1e-6 * end.reach) members[end.ref.edgeIdx].endCuts.push({ point: [...V] as V3, normal: side, keepSign: 1 });
        }
      }
    }
    return null;
  };

  const hinged = new Map((opts.hinges ?? []).map((h) => [frameVertexKey(h.point), h]));
  for (const [key, h] of hinged) {
    const ends = byVertex.get(key)?.length ?? 0;
    if (ends < 2) return { ok: false, reason: `${h.id} at ${at(h.point)} ${ends ? "is the free end of one member" : "is not a joint of this frame"}, so it cannot be a hinge.` };
  }
  const hinge = (key: string, ends: EndRef[]): void => {
    if (hinged.has(key)) for (const r of ends) members[r.edgeIdx].hinges.push(r.atStart ? "start" : "end");
  };

  for (const [key, list] of byVertex) {
    // At either end of the preferred edge, keep its collinear continuation
    // when present. At unrelated vertices the normal ranking still applies.
    const preferred = opts.throughFirst ? list.find(r => r.edgeIdx === 0) : undefined;
    if (list.length > 2) {
      // Multi-way butt junction (roadmap "Multi-way frame junctions"):
      // pick a collinear through-pair first (longest combined length), else
      // the single longest member as through-member. Every branch terminates
      // at the through-member's outer side face plane.
      const V = list[0].point;
      const outDirOf = (r: EndRef): V3 => (r.atStart ? dirOf(edges[r.edgeIdx]) : mul(dirOf(edges[r.edgeIdx]), -1));
      const lenOf = (r: EndRef): number => vlen(sub(edges[r.edgeIdx].end, edges[r.edgeIdx].start));

      let throughRefs: EndRef[] | null = null;
      let bestPairLen = -1;
      for (let i = 0; i < list.length; i++) {
        const di = outDirOf(list[i]);
        for (let j = i + 1; j < list.length; j++) {
          if (preferred && preferred !== list[i] && preferred !== list[j]) continue;
          const dj = outDirOf(list[j]);
          if (dot(di, dj) < -1 + 1e-6) {
            const sum = lenOf(list[i]) + lenOf(list[j]);
            if (sum > bestPairLen) {
              bestPairLen = sum;
              throughRefs = [list[i], list[j]];
            }
          }
        }
      }
      if (!throughRefs) {
        let best = list[0];
        let bestLen = lenOf(best);
        for (let i = 1; i < list.length; i++) {
          const l = lenOf(list[i]);
          if (l > bestLen) { best = list[i]; bestLen = l; }
        }
        throughRefs = [preferred ?? best];
      }
      const throughSet = new Set(throughRefs.map((r) => r.edgeIdx));
      const throughRef = throughRefs[0];
      const throughEdge = edges[throughRef.edgeIdx];
      const branches = list.filter((r) => !throughSet.has(r.edgeIdx));
      hinge(key, branches);
      if (opts.fitEnds) {
        const refused = fitJoint(V, throughRefs, branches);
        if (refused) return { ok: false, reason: refused };
        continue;
      }

      // Single through-member (e.g. 3D orthogonal corner): extend past V to
      // cover the widest branch profile along its travel direction.
      if (throughRefs.length === 1 && branches.length > 0) {
        const throughTravel = mul(outDirOf(throughRef), -1);
        let maxExt = 0;
        for (const br of branches) {
          maxExt = Math.max(maxExt, extentAlong(edges[br.edgeIdx], throughTravel));
        }
        const tm = members[throughRef.edgeIdx];
        if (throughRef.atStart) tm.from = sub(tm.from, mul(dirOf(throughEdge), maxExt));
        else tm.to = add(tm.to, mul(dirOf(throughEdge), maxExt));
      }

      for (const br of branches) {
        const abutOutDir = outDirOf(br);
        const inset = extentAlong(throughEdge, abutOutDir);
        const cutPoint = add(V, mul(abutOutDir, inset));
        members[br.edgeIdx].endCuts.push({ point: cutPoint, normal: [...abutOutDir] as V3, keepSign: 1 });
        const am = members[br.edgeIdx];
        if (br.atStart) am.from = cutPoint; else am.to = cutPoint;
      }
      continue;
    }
    if (list.length !== 2) continue;
    const [ra, rb] = list;
    const V = ra.point;
    // Incoming = the member whose spine END is at V; outgoing = the one whose
    // spine START is at V.
    const inRef = ra.atStart ? rb : ra;
    const outRef = ra.atStart ? ra : rb;
    const inEdge = edges[inRef.edgeIdx], outEdge = edges[outRef.edgeIdx];
    const din = dirOf(inEdge); // travel into V
    const dout = dirOf(outEdge); // travel out of V
    const straightness = dot(din, dout); // 1 = straight through, 0 = right angle

    if (straightness > 1 - 1e-9) {
      // Colinear continuation: both members end flush at V; nothing to cut.
      hinge(key, [outRef]);
      continue;
    }
    if (straightness < -1 + 1e-9) {
      return { ok: false, reason: `vertex (${V.map((v) => +v.toFixed(3)).join(", ")}) folds back on itself (180°) — cannot be jointed.` };
    }

    if (corner === "mitre") {
      hinge(key, [outRef]);
      const n = norm(add(din, dout));
      // Incoming keeps dot<0, outgoing keeps dot>0 (probe-verified).
      members[inRef.edgeIdx].endCuts.push({ point: [...V] as V3, normal: n, keepSign: -1 });
      members[outRef.edgeIdx].endCuts.push({ point: [...V] as V3, normal: n, keepSign: 1 });
      // Extend both spines past V so the plane slices a full profile.
      const ext = Math.hypot(profile.widthMm, profile.heightMm) / 2 + 2;
      const mi = members[inRef.edgeIdx];
      if (inRef.atStart) mi.from = sub(mi.from, mul(din, ext)); else mi.to = add(mi.to, mul(din, ext));
      const mo = members[outRef.edgeIdx];
      if (outRef.atStart) mo.from = sub(mo.from, mul(dout, ext)); else mo.to = add(mo.to, mul(dout, ext));
      // Mitred cut length is the centreline length (the mitre plane passes
      // through the skeleton vertex on the centreline), not the extended spine.
      members[inRef.edgeIdx].cutLengthMm = vlen(sub(inEdge.end, inEdge.start));
      members[outRef.edgeIdx].cutLengthMm = vlen(sub(outEdge.end, outEdge.start));
      continue;
    }

    // Butt: the longer member runs through (deterministic on ties, which is
    // every right-angle corner); the other terminates at its side face.
    const lenIn = vlen(sub(inEdge.end, inEdge.start));
    const lenOut = vlen(sub(outEdge.end, outEdge.start));
    const throughRef = preferred ?? (lenIn >= lenOut ? inRef : outRef);
    const throughEdge = edges[throughRef.edgeIdx];
    const abutRef = throughRef === inRef ? outRef : inRef;
    hinge(key, [abutRef]);
    if (opts.fitEnds) {
      const refused = fitJoint(V, [throughRef], [abutRef]);
      if (refused) return { ok: false, reason: refused };
      continue;
    }
    const abutEdge = edges[abutRef.edgeIdx];
    // Direction from V into the abutting member:
    const abutOutDir = abutRef.atStart ? dirOf(abutEdge) : mul(dirOf(abutEdge), -1);
    // Through member extends beyond V by the abutting profile's reach along through travel.
    const throughTravel = throughRef === inRef ? din : mul(dout, -1);
    const ext = extentAlong(abutEdge, throughTravel);
    const tm = members[throughRef.edgeIdx];
    if (throughRef.atStart) tm.from = sub(tm.from, mul(dirOf(throughEdge), ext));
    else tm.to = add(tm.to, mul(dirOf(throughEdge), ext));
    // Abutting member terminates at the through member's side plane:
    // point offset from V by the through profile's reach toward the abutter.
    const inset = extentAlong(throughEdge, abutOutDir);
    const cutPoint = add(V, mul(abutOutDir, inset));
    members[abutRef.edgeIdx].endCuts.push({ point: cutPoint, normal: [...abutOutDir] as V3, keepSign: 1 });
    const am = members[abutRef.edgeIdx];
    if (abutRef.atStart) am.from = cutPoint; else am.to = cutPoint;
  }

  // Absolute distance would turn a reversed spine into a positive cut length.
  for (const m of members) {
    if (dot(sub(m.to, m.from), dirOf(m.edge)) <= 1e-9 || (m.cutLengthMm ?? 1) <= 1e-9) {
      const joints = m.endCuts.map(c => c.point.join(", ")).join(" / ");
      return { ok: false, reason: `Member ${m.edge.id} has no length left after cuts at (${joints}).` };
    }
  }

  return {
    ok: true,
    members: members.map((m) => ({
      edgeId: m.edge.id,
      from: m.from,
      to: m.to,
      cutLengthMm: m.cutLengthMm ?? vlen(sub(m.to, m.from)),
      endCuts: m.endCuts,
      ...(m.hinges.length ? { hinges: m.hinges } : {}),
    })),
  };
}
