/**
 * NACA four-digit airfoil sections (roadmap "NACA four-digit sections and
 * lofted wings", 2.4) — the pure, shared emission both the webview dialog
 * and the MCP `naca_section` tool feed, so the two can never disagree.
 *
 * Pure and vscode/DOM/three-free (like `svgImport.ts`): the output is plain
 * `EditOp` objects (`addSpline` × 2, plus an `addLine` for a blunt trailing
 * edge) that replay, undo and export like any hand-authored sketch op. This
 * module never touches OCCT or the mesh engine.
 *
 * Frame: chord along +X (leading edge at the origin), thickness along +Z,
 * span along +Y. A standalone section lies in the XZ plane at
 * `y = position[1]`.
 *
 * Math: the published four-digit thickness distribution with closed trailing
 * edge (`-0.1036` coefficient) and the two-piece camber line, evaluated at
 * cosine-spaced stations including both endpoints, offset NORMAL to the
 * camber line (via the camber slope) — not vertically. A blunt trailing
 * edge adds a linear opening `(gap/2)·(x/c)` at the requested gap fraction
 * of chord while the leading edge and the thickness distribution stay put
 * (this project's convention, documented here so a later reader does not
 * "fix" it into a re-scaled thickness).
 *
 * `addSpline` is an approximating `GeomAPI_PointsToBSpline_2` fit
 * (endpoint-exact), never an exact interpolant — the acceptance tolerance
 * is the MEASURED fit error, recorded in AGENTS.md: at 60 points and 1 m
 * chord, NACA 0012 area −0.004 %, max thickness +0.07 %, crest at
 * x/c = 0.306 (analytic 0.30); NACA 2412 area +0.09 %. The roadmap
 * tolerance is 1 % on area/thickness and 0.30 ± 0.02 on the symmetric
 * crest position — the fit sits two orders of magnitude inside it.
 */
import type { EditOp, Vec3 } from "./editOps";

/** Four-digit code split into its published meanings (fractions of chord). */
export interface NacaCode {
  /** Maximum camber, fraction of chord (first digit / 100). */
  m: number;
  /** Position of maximum camber, fraction of chord (second digit / 10). */
  p: number;
  /** Maximum thickness, fraction of chord (last two digits / 100). */
  t: number;
}

/**
 * Parses a four-digit code ("0012" — the leading zero is significant, so the
 * code is a STRING, never a number). Returns null when the code is not a
 * buildable four-digit section: not four digits, zero thickness, camber
 * without a position (`m > 0` needs `p > 0` — the fore camber piece divides
 * by `p²`), or a position without camber.
 */
export function parseNacaCode(code: string): NacaCode | null {
  if (typeof code !== "string" || !/^\d{4}$/.test(code)) return null;
  const m = parseInt(code[0], 10) / 100;
  const p = parseInt(code[1], 10) / 10;
  const t = parseInt(code.slice(2), 10) / 100;
  if (!(t > 0)) return null;
  if (m > 0) {
    // The fore camber piece divides by p² — camber needs a position.
    // (The aft piece divides by (1−p)²; p = 0.9 is fine, so digit 9 stays
    // valid. Only p = 0 is refused here.)
    if (!(p > 0)) return null;
  } else if (p !== 0) {
    return null;
  }
  return { m, p, t };
}

/** Parameters for one standalone NACA section. */
export interface NacaSectionParams {
  /** Four-digit code, e.g. "0012" (leading zeros significant). */
  code: string;
  /** Chord length in mm (> 0). */
  chord: number;
  /** Number of cosine-spaced stations per surface, 10–500. */
  points: number;
  /** Trailing-edge opening as a fraction of chord (0 = closed, ≤ 0.05). */
  teGap?: number;
  /** Twist about the quarter-chord point in degrees (+ = leading edge up). */
  twistDeg?: number;
  /** Where the section sits (leading edge at `position`, chord along +X). */
  position?: Vec3;
}

export interface NacaSectionPoints {
  /** Upper surface, leading edge → trailing edge. */
  upper: Vec3[];
  /** Lower surface, leading edge → trailing edge. */
  lower: Vec3[];
  code: NacaCode;
}

/** Failure reason when section parameters are refused (never throws). */
export type NacaSectionError =
  | "code must be a four-digit NACA section with nonzero thickness (e.g. \"0012\")"
  | "chord must be a positive number"
  | "points must be an integer in [10, 500]"
  | "teGap must be in [0, 0.05]"
  | "twistDeg must be a finite number";

/**
 * Evaluates the section: cosine-spaced stations (endpoints included), normal
 * offset through the camber-line slope, twist about the quarter chord, then
 * translation to `position`. Pure — the unit-testable half; op emission is
 * {@link nacaSectionOps}.
 */
export function nacaSectionPoints(params: NacaSectionParams): { points: NacaSectionPoints } | { error: NacaSectionError } {
  const code = parseNacaCode(params.code);
  if (!code) return { error: "code must be a four-digit NACA section with nonzero thickness (e.g. \"0012\")" };
  const { m, p, t } = code;
  if (!(params.chord > 0) || !Number.isFinite(params.chord)) return { error: "chord must be a positive number" };
  if (!Number.isInteger(params.points) || params.points < 10 || params.points > 500) {
    return { error: "points must be an integer in [10, 500]" };
  }
  const teGap = params.teGap ?? 0;
  if (!(teGap >= 0) || teGap > 0.05 || !Number.isFinite(teGap)) return { error: "teGap must be in [0, 0.05]" };
  const twistDeg = params.twistDeg ?? 0;
  if (!Number.isFinite(twistDeg)) return { error: "twistDeg must be a finite number" };
  const position = params.position ?? [0, 0, 0];
  const n = params.points;
  const chord = params.chord;
  const upper: Vec3[] = [];
  const lower: Vec3[] = [];
  const rad = (twistDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const qx = 0.25 * chord;
  for (let i = 0; i < n; i++) {
    const beta = (Math.PI * i) / (n - 1);
    const xc = (1 - Math.cos(beta)) / 2;
    const x = xc * chord;
    const yt =
      5 * t * chord *
      (0.2969 * Math.sqrt(xc) -
        0.126 * xc -
        0.3516 * xc * xc +
        0.2843 * xc * xc * xc -
        0.1036 * xc * xc * xc * xc);
    let yc = 0;
    let dyc = 0;
    if (m > 0) {
      if (xc < p) {
        yc = (m / (p * p)) * (2 * p * xc - xc * xc) * chord;
        dyc = ((2 * m) / (p * p)) * (p - xc);
      } else {
        yc = (m / ((1 - p) * (1 - p))) * ((1 - 2 * p) + 2 * p * xc - xc * xc) * chord;
        dyc = ((2 * m) / ((1 - p) * (1 - p))) * (p - xc);
      }
    }
    const theta = Math.atan(dyc);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    // Blunt opening grows linearly from the leading edge so the LE and the
    // thickness distribution are untouched (see the module doc comment).
    const open = (teGap * chord * xc) / 2;
    const xu = x - yt * sinT;
    const zu = yc + yt * cosT + open;
    const xl = x + yt * sinT;
    const zl = yc - yt * cosT - open;
    // Twist about the quarter chord, then translate to position.
    const rux = qx + (xu - qx) * cos + zu * sin;
    const ruz = -(xu - qx) * sin + zu * cos;
    const rlx = qx + (xl - qx) * cos + zl * sin;
    const rlz = -(xl - qx) * sin + zl * cos;
    upper.push([rux + position[0], position[1], ruz + position[2]]);
    lower.push([rlx + position[0], position[1], rlz + position[2]]);
  }
  return { points: { upper, lower, code } };
}

/**
 * Emits the section as existing ops: upper `addSpline` trailing edge →
 * leading edge, lower `addSpline` leading edge → trailing edge with
 * `coincident: "reuse"` (both endpoints shared — verified live: a two-edge
 * closed wire), and for a blunt edge the closing `addLine`, also reusing.
 * The upper spline keeps independent endpoints so exactly one op owns each
 * new vertex. Returns `{ ops }` or `{ error }` — never throws.
 */
export function nacaSectionOps(params: NacaSectionParams): { ops: EditOp[] } | { error: NacaSectionError } {
  const parsed = nacaSectionPoints(params);
  if ("error" in parsed) return parsed;
  const { upper, lower } = parsed.points;
  const teGap = params.teGap ?? 0;
  const upRev = [...upper].reverse();
  const ops: EditOp[] = [
    { op: "addSpline", points: upRev },
    { op: "addSpline", points: lower, coincident: "reuse" },
  ];
  if (teGap > 0) {
    ops.push({ op: "addLine", start: upRev[0], end: lower[lower.length - 1], coincident: "reuse" });
  }
  return { ops };
}

/**
 * Analytic section area: the integral of the thickness distribution over the
 * chord (the camber line cancels — upper minus lower is `2·yt` to first
 * order; the normal offset's `cos θ` factor is below the stated tolerance
 * and is NOT corrected for here, so this stays the closed-form reference
 * rather than a second numerical model). Dense midpoint sampling of the
 * closed-form `yt`, not a second spline fit.
 */
export function analyticNacaArea(code: string, chord: number): number | null {
  const parsed = parseNacaCode(code);
  if (!parsed || !(chord > 0)) return null;
  const { t } = parsed;
  const N = 20001;
  const yt = (x: number): number =>
    5 * t * (0.2969 * Math.sqrt(Math.max(x, 0)) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
  let sum = 0;
  for (let i = 0; i < N - 1; i++) {
    const x0 = i / (N - 1);
    const x1 = (i + 1) / (N - 1);
    sum += ((yt(x0) + yt(x1)) / 2) * (x1 - x0);
  }
  return 2 * sum * chord * chord;
}
