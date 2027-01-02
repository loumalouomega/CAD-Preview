/**
 * Consistent edge counts across structured Parts (roadmap "Consistent edge
 * counts across structured Parts"): when several Parts ask for structured
 * (transfinite) meshes, edges shared between them — or bound by mapped-face
 * opposite-edge equalities — must agree on ONE node count, or Gmsh fails (or
 * silently meshes the shared edge twice). This planner collapses the
 * equalities into components (union-find) and picks each component's count:
 * a pinned value when edges are pinned, else the lower median of the
 * component's requests — which is the exact optimum of the L1 objective
 * the lp_solve comparison in the probe used (objective 8 on the two-box
 * fixture, matching the ILP).
 *
 * Requests are soft (a balancer may change them, and reports every change);
 * pins are hard — two different pins in one component is infeasible and is
 * reported naming the component's edges.
 */
export interface BalanceInput {
  /** Per-edge requested counts (one entry per structured Part claiming the edge). */
  requests: ReadonlyMap<string, readonly number[]>;
  /** Counts that only follow a mesh size. They decide where nobody asked for a count, and giving way is not reported. */
  sized?: ReadonlyMap<string, readonly number[]>;
  /** Equality pairs (opposite edges of a mapped quad face). */
  equalities: ReadonlyArray<readonly [string, string]>;
  /** Hard per-edge counts (must all agree within a component). */
  pinned?: ReadonlyMap<string, number>;
}

export interface BalanceChange {
  edge: string;
  /** The counts the edge was requested at. */
  from: readonly number[];
  to: number;
}

export type BalanceOutcome =
  | {
      ok: true;
      counts: Map<string, number>;
      changed: BalanceChange[];
      /** Component id (root edge key) per edge — for diagnostics. */
      componentOf: Map<string, string>;
    }
  | { ok: false; reason: string; edges: string[] };

export function balanceEdgeCounts(input: BalanceInput): BalanceOutcome {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let y = x;
    while (parent.get(y) !== root) {
      const next = parent.get(y)!;
      parent.set(y, root);
      y = next;
    }
    return root;
  };
  for (const k of [...input.requests.keys(), ...(input.sized?.keys() ?? [])]) parent.set(k, k);
  for (const [a, b] of input.equalities) {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const componentOf = new Map<string, string>();
  const comps = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    componentOf.set(k, r);
    const arr = comps.get(r);
    if (arr) arr.push(k);
    else comps.set(r, [k]);
  }

  const pinned = input.pinned ?? new Map<string, number>();
  const counts = new Map<string, number>();
  const changed: BalanceChange[] = [];
  for (const members of comps.values()) {
    const pins = [...new Set(members.map((m) => pinned.get(m)).filter((v): v is number => v !== undefined))];
    if (pins.length > 1) {
      return {
        ok: false,
        reason: `edges pinned to different counts (${pins.sort((a, b) => a - b).join(" vs ")}) are forced equal by mapped-face opposites`,
        edges: [...members].sort(),
      };
    }
    let chosen: number;
    if (pins.length === 1) {
      chosen = pins[0];
    } else {
      const reqs = members.flatMap((m) => input.requests.get(m) ?? []);
      if (reqs.length === 0) reqs.push(...members.flatMap((m) => input.sized?.get(m) ?? []));
      reqs.sort((a, b) => a - b);
      chosen = reqs.length > 0 ? reqs[Math.floor((reqs.length - 1) / 2)] : 2;
    }
    if (chosen < 2) chosen = 2;
    for (const m of members) {
      counts.set(m, chosen);
      const from = input.requests.get(m) ?? [];
      if (from.length > 0 && !from.includes(chosen)) changed.push({ edge: m, from: [...from], to: chosen });
    }
  }
  changed.sort((a, b) => (a.edge < b.edge ? -1 : a.edge > b.edge ? 1 : 0));
  return { ok: true, counts, changed, componentOf };
}
