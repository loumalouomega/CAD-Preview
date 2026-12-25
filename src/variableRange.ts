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
