/**
 * The distribution of edge lengths, face areas or solid volumes on a
 * logarithmic scale. Pure: the kernel supplies the measured values. Every
 * entity lands in exactly one bin or in `unmeasured`, so the counts add up.
 */

export const DEFAULT_BINS_PER_DECADE = 20;

export interface SizeFact {
  id: string;
  size: number;
}

export interface SizeBin {
  /** Lower bound, included. */
  from: number;
  /** Upper bound, excluded. */
  to: number;
  count: number;
  /** The smallest and largest value actually in the bin. */
  min: number;
  max: number;
  ids: string[];
}

export interface SizeHistogram {
  total: number;
  /** Non-empty bins only, smallest first. */
  bins: SizeBin[];
  /** Entities with no measurable size; never put in the lowest bin. */
  unmeasured: string[];
}

export function sizeHistogram(facts: SizeFact[], binsPerDecade = DEFAULT_BINS_PER_DECADE): SizeHistogram {
  if (!Number.isInteger(binsPerDecade) || binsPerDecade < 1 || binsPerDecade > 100) {
    throw new Error("binsPerDecade must be a whole number from 1 to 100.");
  }
  const byIndex = new Map<number, SizeBin>();
  const unmeasured: string[] = [];
  for (const { id, size } of facts) {
    if (!(size > 0) || !Number.isFinite(size)) {
      unmeasured.push(id);
      continue;
    }
    // The tolerance keeps a value sitting on a boundary (10, 100 …) out of the bin below.
    const index = Math.floor(Math.log10(size) * binsPerDecade + 1e-9);
    let bin = byIndex.get(index);
    if (!bin) {
      bin = { from: 10 ** (index / binsPerDecade), to: 10 ** ((index + 1) / binsPerDecade), count: 0, min: size, max: size, ids: [] };
      byIndex.set(index, bin);
    }
    bin.count++;
    bin.min = Math.min(bin.min, size);
    bin.max = Math.max(bin.max, size);
    bin.ids.push(id);
  }
  return { total: facts.length, bins: [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, bin]) => bin), unmeasured };
}
