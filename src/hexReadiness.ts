/**
 * Which solids can take a structured hexahedral mesh. Pure: the kernel
 * supplies each solid's faces and edges. A block has six faces, each bounded
 * by one loop of four edges, meeting in twelve edges and eight corners.
 * Tangent edges that together form one side are counted separately, so such a
 * solid is reported as not a block. The swept check (`planSweeps`) is reported
 * beside it: a solid that is not a block can still take hexahedral layers.
 */
import { planSweeps, type SweepFaceFact } from "./sweptPlan";

export interface EdgeFact {
  id: string;
  /** Vertex ids at the two ends. */
  ends: [string, string];
}

export interface FaceFact {
  id: string;
  /** Number of boundary loops; a hole adds one. */
  loops: number;
  edges: EdgeFact[];
}

export interface SolidFact {
  id: string;
  faces: FaceFact[];
  sweep?: SweepReadiness;
  /** Faces that a neighbour touches over only part of their area. */
  partialContacts?: Array<{ face: string; by: string }>;
}

export type SweepReadiness =
  | { sweepable: true; from: string; to: string; length: number }
  | { sweepable: false; reason: string };

export interface SolidReadiness {
  id: string;
  block: boolean;
  /** Why it is not a block. */
  reasons: string[];
  /** Faces that are not four-sided, including holed ones. */
  faultFaces: string[];
  /** Other solids that share a whole face with this one. */
  neighbours: string[];
  /** Whether `meshSwept` accepts the solid, and between which faces. */
  sweep?: SweepReadiness;
}

export interface HexReadiness {
  solids: SolidReadiness[];
  /** Edges of the blocks that must carry the same division count. */
  edgeGroups: string[][];
}

/** The four edges of a face in loop order, or why it is not four-sided. */
function quadCycle(face: FaceFact): EdgeFact[] | string {
  if (face.loops !== 1) return `${face.id} has a hole`;
  if (face.edges.length !== 4) return `${face.id} has ${face.edges.length} edges`;
  const rest = face.edges.slice(1);
  const cycle = [face.edges[0]];
  let end = face.edges[0].ends[1];
  while (rest.length) {
    const i = rest.findIndex((e) => e.ends.includes(end));
    if (i < 0) return `${face.id} has edges that do not form one loop`;
    const [next] = rest.splice(i, 1);
    end = next.ends[0] === end ? next.ends[1] : next.ends[0];
    cycle.push(next);
  }
  if (end !== face.edges[0].ends[0]) return `${face.id} has edges that do not form one loop`;
  return cycle;
}

/**
 * The swept mesher's verdict on one solid, naming the two end faces. An end
 * that a neighbour touches over only part of its area cannot be one: a
 * conformal mesh divides it, and the other end does not follow.
 */
export function sweepReadiness(faces: readonly SweepFaceFact[], contacts: NonNullable<SolidFact["partialContacts"]> = []): SweepReadiness {
  const { sweeps, refusal } = planSweeps(faces);
  let blocked: string | null = null;
  for (const { endFaceIndex, farFaceIndex, length } of sweeps) {
    const [from, to] = [faces[endFaceIndex].id, faces[farFaceIndex].id];
    const contact = contacts.find((c) => c.face === from || c.face === to);
    if (!contact) return { sweepable: true, from, to, length };
    blocked ??= `${contact.by} touches only part of ${contact.face}, an end of the sweep`;
  }
  return { sweepable: false, reason: blocked ?? refusal };
}

export function hexReadiness(solids: SolidFact[]): HexReadiness {
  const owners = new Map<string, string[]>();
  for (const s of solids) {
    for (const f of s.faces) owners.set(f.id, [...(owners.get(f.id) ?? []), s.id]);
  }
  const parent = new Map<string, string>();
  const find = (e: string): string => {
    let at = e;
    while (parent.get(at) !== undefined && parent.get(at) !== at) at = parent.get(at)!;
    parent.set(e, at);
    return at;
  };

  const report = solids.map((s): SolidReadiness => {
    const reasons: string[] = [];
    const faultFaces: string[] = [];
    const cycles: EdgeFact[][] = [];
    for (const face of s.faces) {
      const cycle = quadCycle(face);
      if (typeof cycle === "string") {
        reasons.push(cycle);
        faultFaces.push(face.id);
      } else cycles.push(cycle);
    }
    if (s.faces.length !== 6) reasons.unshift(`${s.faces.length} faces, not six`);
    if (!reasons.length) {
      const edges = new Set(s.faces.flatMap((f) => f.edges.map((e) => e.id)));
      const corners = new Set(s.faces.flatMap((f) => f.edges.flatMap((e) => e.ends)));
      if (edges.size !== 12 || corners.size !== 8) reasons.push(`${edges.size} edges and ${corners.size} corners, not twelve and eight`);
    }
    for (const by of new Set(s.partialContacts?.map((c) => c.by))) {
      const faces = s.partialContacts!.filter((c) => c.by === by).map((c) => c.face);
      reasons.push(`${by} touches only part of ${faces.join(", ")}, which a conformal mesh divides`);
      for (const f of faces) if (!faultFaces.includes(f)) faultFaces.push(f);
    }
    const block = reasons.length === 0;
    if (block) {
      for (const c of cycles) {
        for (const [a, b] of [[c[0], c[2]], [c[1], c[3]]]) {
          parent.set(find(a.id), find(b.id));
        }
      }
    }
    const neighbours = [...new Set(s.faces.flatMap((f) => owners.get(f.id)!).filter((id) => id !== s.id))];
    return { id: s.id, block, reasons, faultFaces, neighbours, ...(s.sweep ? { sweep: s.sweep } : {}) };
  });

  const groups = new Map<string, string[]>();
  for (const e of parent.keys()) {
    const root = find(e);
    groups.set(root, [...(groups.get(root) ?? []), e]);
  }
  const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return { solids: report, edgeGroups: [...groups.values()].map((g) => g.sort(byNumber)).sort((a, b) => byNumber(a[0], b[0])) };
}
