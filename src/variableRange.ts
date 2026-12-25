/**
 * How far one variable can move before the model stops being the same kind of
 * model. Pure: the caller supplies `probe`, which rebuilds at a value and says
 * what broke. Only the first failure in each direction is found, so values
 * beyond it are not claimed to fail as well.
 */

export const DEFAULT_RANGE_REBUILDS = 24;
export const MAX_RANGE_REBUILDS = 60;

export interface RangeEnd {
  /** The furthest value that was seen to work. */
  lastWorking: number;
  /** The nearest value beyond it seen to fail; absent when none was found. */
  failsAt?: number;
  reason?: string;
}

export interface VariableRange {
  lower: RangeEnd;
  upper: RangeEnd;
  rebuilds: number;
}

/** `probe` resolves to `null` when the model holds, or to the reason it does not. */
export async function searchVariableRange(
  current: number,
  probe: (value: number) => Promise<string | null>,
  maxRebuilds = DEFAULT_RANGE_REBUILDS
): Promise<VariableRange> {
  let rebuilds = 0;
  const resolution = Math.max(0.001, Math.abs(current) * 0.001);
  const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

  const search = async (direction: 1 | -1, budget: number): Promise<RangeEnd> => {
    let used = 0;
    const run = async (value: number) => {
      used++;
      rebuilds++;
      return probe(value);
    };
    let good = current;
    let bad: number | undefined;
    let reason: string | undefined;
    for (let step = Math.max(1, Math.abs(current) * 0.25); used < budget; step *= 2) {
      const value = round(current + direction * step);
      const why = await run(value);
      if (why !== null) {
        bad = value;
        reason = why;
        break;
      }
      good = value;
    }
    while (bad !== undefined && used < budget && Math.abs(bad - good) > resolution) {
      const middle = round((good + bad) / 2);
      const why = await run(middle);
      if (why === null) good = middle;
      else {
        bad = middle;
        reason = why;
      }
    }
    return bad === undefined ? { lastWorking: good } : { lastWorking: good, failsAt: bad, reason };
  };

  const total = Math.min(MAX_RANGE_REBUILDS, Math.max(2, Math.floor(maxRebuilds)));
  const upper = await search(1, Math.ceil(total / 2));
  const lower = await search(-1, total - rebuilds);
  return { lower, upper, rebuilds };
}

/** What a rebuild produced, as far as a range search cares. */
export interface ProbedModel {
  skipped: string[];
  solids: number;
  ids: Set<string>;
}

/** Reads {@link ProbedModel} off a B-rep load; `issues` are the expression errors at this value. */
export function probedModel(
  result: {
    opOutcomes: Array<{ index: number; kind: string; applied: boolean; suppressed?: boolean; diagnostic?: string }>;
    groups: Array<{ id: string; faces: Array<{ faceId: string }> }>;
    edges: Array<{ edgeId: string }>;
    points: Array<{ pointId: string }>;
  },
  issues: string[]
): ProbedModel {
  return {
    skipped: [
      ...result.opOutcomes.filter((o) => !o.applied && !o.suppressed).map((o) => `#${o.index} (${o.kind}) — ${o.diagnostic ?? "did not apply"}`),
      ...issues.filter((i) => i.includes("invalid")),
    ],
    solids: result.groups.length,
    ids: new Set<string>([
      ...result.groups.flatMap((g) => [g.id, ...g.faces.map((f) => f.faceId)]),
      ...result.edges.map((e) => e.edgeId),
      ...result.points.map((p) => p.pointId),
    ]),
  };
}

export interface RangePart {
  name: string;
  volumes: string[];
  surfaces: string[];
  lines: string[];
  points: string[];
}

/**
 * The range of one variable, judged against the model at its current value: a
 * value fails when an operation is skipped, the number of solids changes, or a
 * Part loses every entity. `probe` rebuilds the model and writes nothing.
 */
export async function variableRangeOf(
  current: number,
  parts: RangePart[],
  probe: (value: number) => Promise<ProbedModel>,
  maxRebuilds?: number
): Promise<VariableRange> {
  const base = await probe(current);
  if (base.skipped.length) throw new Error(`The model does not rebuild cleanly at the current value ${current}: ${base.skipped.join("; ")}`);
  const kept = parts
    .map((p) => ({ name: p.name, ids: [...p.volumes, ...p.surfaces, ...p.lines, ...p.points] }))
    .filter((p) => p.ids.some((id) => base.ids.has(id)));
  return searchVariableRange(
    current,
    async (value) => {
      try {
        const model = await probe(value);
        if (model.skipped.length) return model.skipped.join("; ");
        if (model.solids !== base.solids) return `the number of solids changes from ${base.solids} to ${model.solids}`;
        const lost = kept.filter((p) => !p.ids.some((id) => model.ids.has(id))).map((p) => p.name);
        return lost.length ? `Part(s) lose every entity: ${lost.join(", ")}` : null;
      } catch (err) {
        if (err instanceof RangeSearchCancelled) throw err;
        return err instanceof Error ? err.message : String(err);
      }
    },
    maxRebuilds
  );
}

/** Thrown by a `probe` to abandon the search. */
export class RangeSearchCancelled extends Error {}
