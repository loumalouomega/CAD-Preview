/**
 * Motions of a hinged frame that nothing in the frame resists.
 *
 * Every member gives up to six conditions on the movement of its two joints:
 * no stretch, no twist, and no bending about its two axes at each end. A hinge
 * removes one of the bending conditions. Movements that meet all conditions and
 * are not the frame moving as one rigid body are mechanisms: only supports can
 * hold them. Section sizes and materials do not matter.
 *
 * Pure module (no vscode/DOM/kernel).
 */
import type { V3 } from "./frameMembers";

export interface StabilityMember {
  /** Joint numbers, from 0. */
  start: number;
  end: number;
  /** From the first joint to the second. */
  span: V3;
  /** Unit vector along local axis 2, across the span. */
  axis2: V3;
  releases: { end: "start" | "end"; axis: 2 | 3 }[];
}

/** Above this many joints the check takes too long. */
export const MAX_STABILITY_JOINTS = 250;

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The hinges that turn in some mechanism, as member and end; empty when there is none, `null` when the frame is too large. */
export function looseHinges(members: readonly StabilityMember[], joints: number): { member: number; end: "start" | "end" }[] | null {
  if (joints > MAX_STABILITY_JOINTS) return null;
  // One joint of each connected piece stays still, which takes out the rigid movements.
  const root = Array.from({ length: joints }, (_, i) => i);
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (const m of members) root[find(m.end)] = find(m.start);
  const column = new Map<number, number>();
  for (let i = 0; i < joints; i++) if (find(i) !== i) column.set(i, column.size * 6);
  const width = column.size * 6;
  const lengths = members.map((m) => Math.hypot(...m.span));
  const scale = lengths.reduce((s, l) => s + l, 0) / (lengths.length || 1);

  const rows: Float64Array[] = [];
  const hinges: { member: number; end: "start" | "end"; row: Float64Array }[] = [];
  members.forEach((m, index) => {
    const length = lengths[index];
    const along = m.span.map((x) => x / length) as V3;
    const row = (): Float64Array => new Float64Array(width);
    const put = (r: Float64Array, joint: number, offset: 0 | 3, v: V3, factor: number): void => {
      const at = column.get(joint);
      if (at !== undefined) for (let k = 0; k < 3; k++) r[at + offset + k] += v[k] * factor;
    };
    const between = (offset: 0 | 3): Float64Array => { const r = row(); put(r, m.start, offset, along, -1); put(r, m.end, offset, along, 1); return r; };
    rows.push(between(0), between(3));
    for (const axis of [2, 3] as const) {
      const about = axis === 2 ? m.axis2 : cross(along, m.axis2);
      // The line between the joints turns by about · (along × Δu) / length.
      const lever = cross(about, along);
      for (const end of ["start", "end"] as const) {
        const r = row();
        put(r, m[end], 3, about, 1);
        put(r, m.start, 0, lever, scale / length);
        put(r, m.end, 0, lever, -scale / length);
        if (m.releases.some((x) => x.end === end && x.axis === axis)) hinges.push({ member: index, end, row: r });
        else rows.push(r);
      }
    }
  });
  if (hinges.length === 0) return [];

  // A hinge turns in a mechanism when its own condition does not follow from the others.
  return unimplied(rows, hinges, width);
}

/** Gaussian elimination with row pivoting; returns the hinges whose condition the rows do not imply. */
function unimplied(rows: Float64Array[], hinges: { member: number; end: "start" | "end"; row: Float64Array }[], width: number): { member: number; end: "start" | "end" }[] {
  let next = 0;
  for (let c = 0; c < width && next < rows.length; c++) {
    let best = next;
    for (let i = next + 1; i < rows.length; i++) if (Math.abs(rows[i][c]) > Math.abs(rows[best][c])) best = i;
    if (Math.abs(rows[best][c]) < 1e-9) continue;
    [rows[next], rows[best]] = [rows[best], rows[next]];
    const pivot = rows[next];
    const clear = (r: Float64Array): void => {
      const f = r[c] / pivot[c];
      if (f !== 0) { for (let k = c; k < width; k++) r[k] -= f * pivot[k]; r[c] = 0; }
    };
    for (let i = next + 1; i < rows.length; i++) clear(rows[i]);
    for (const h of hinges) clear(h.row);
    next++;
  }
  const loose = new Map<string, { member: number; end: "start" | "end" }>();
  for (const { member, end, row } of hinges) if (row.some((x) => Math.abs(x) > 1e-7)) loose.set(`${member}:${end}`, { member, end });
  return [...loose.values()];
}
