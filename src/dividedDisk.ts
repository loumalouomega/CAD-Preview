/**
 * How a disk, or the cylinder over it, is divided into four-sided blocks so
 * that it takes structured hexahedra. Pure: the kernel builds the faces.
 *
 * - **square**: a square core and four blocks around it. Five blocks.
 * - **hexagonal**: a hexagonal core of three rhombi and six blocks around it.
 *   Nine blocks, whose corners stay closer to right angles.
 */
export type DividedPattern = "square" | "hexagonal";
export const DIVIDED_PATTERNS: readonly DividedPattern[] = ["square", "hexagonal"];

/** The option as it rides on `addCylinder` and `addCircleProfile`. */
export type Division = {
  divided?: DividedPattern;
  /** Distance of the core's corners from the axis, as a share of the radius. */
  core?: number;
};

/** Reads the option from raw input; null when it is malformed. The range of `core` is the kernel's to refuse, with its limits. */
export function asDivision(o: Record<string, unknown>): Division | null {
  if (o.divided === undefined) return o.core === undefined ? {} : null;
  if (!DIVIDED_PATTERNS.includes(o.divided as DividedPattern)) return null;
  const divided = o.divided as DividedPattern;
  if (o.core === undefined) return { divided };
  return typeof o.core === "number" && Number.isFinite(o.core) ? { divided, core: o.core } : null;
}

/** Close to the best worst-element quality for both patterns when the elements are about as high as they are wide. */
export const CORE_DEFAULT = 0.45;
export const CORE_MIN = 0.2;
export const CORE_MAX = 0.8;

/** The option alone, out of a larger draft or operation. */
export function divisionOf({ divided, core }: Division): Division {
  return divided ? { divided, ...(core === undefined ? {} : { core }) } : {};
}

/** Why a core cannot be used, with the allowed range. */
export function coreProblem({ core }: Division): string | null {
  return core === undefined || (core >= CORE_MIN && core <= CORE_MAX) ? null : `A core of ${core} leaves blocks too thin to mesh. Use ${CORE_MIN} to ${CORE_MAX}.`;
}

export interface DividedDisk {
  /** Points of the unit disk. */
  points: Array<[number, number]>;
  /** Four corners each, counter-clockwise. */
  blocks: Array<[number, number, number, number]>;
  /** The first point on the rim; an edge between two rim points is an arc. */
  rim: number;
}

export function divideDisk(pattern: DividedPattern, core = CORE_DEFAULT): DividedDisk {
  const n = pattern === "square" ? 4 : 6;
  const ring = (radius: number): Array<[number, number]> =>
    Array.from({ length: n }, (_, k) => {
      const a = ((k + 0.5) * 2 * Math.PI) / n;
      return [radius * Math.cos(a), radius * Math.sin(a)];
    });
  const first = pattern === "square" ? 0 : 1;
  const points = [...(pattern === "square" ? [] : [[0, 0] as [number, number]]), ...ring(core), ...ring(1)];
  const c = (k: number): number => first + (k % n);
  const r = (k: number): number => first + n + (k % n);
  const inside: DividedDisk["blocks"] = pattern === "square" ? [[c(0), c(1), c(2), c(3)]] : [0, 2, 4].map((k) => [0, c(k), c(k + 1), c(k + 2)]);
  const around = Array.from({ length: n }, (_, k): [number, number, number, number] => [c(k), r(k), r(k + 1), c(k + 1)]);
  return { points, blocks: [...inside, ...around], rim: first + n };
}
