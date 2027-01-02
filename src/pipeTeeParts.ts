/**
 * Names a new pipe tee's faces for boundary conditions: the wall, the two run
 * ends, the branch end and the bore. Pure; every test is against the tee's own plan, so faces of
 * other solids in the model are left alone.
 */
import type { EditOp } from "./editOps";
import type { MeshStructured } from "./meshOptions";
import { planPipeTee } from "./pipeTee";

type Vec3 = [number, number, number];
type TeeOp = Extract<EditOp, { op: "addPipeTee" }>;

export interface TeeFace {
  faceId: string;
  buffers: { positions: Float32Array };
}

export interface TeePartSpec {
  name: string;
  surfaces: string[];
  /** The blocks of a divided network, ready for structured hexahedra. */
  volumes?: string[];
  meshStructured?: MeshStructured;
}

export const TEE_PART_NAMES = ["Tee wall", "Tee end 1", "Tee end 2", "Tee branch end", "Tee bore"] as const;

function points(xyz: Float32Array): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i + 2 < xyz.length; i += 3) out.push([xyz[i], xyz[i + 1], xyz[i + 2]]);
  return out;
}

/** Axial position and radial distance of `p` from the axis through `base` along unit `u`. */
function axial(p: Vec3, base: Vec3, u: Vec3): { s: number; r: number } {
  const d: Vec3 = [p[0] - base[0], p[1] - base[1], p[2] - base[2]];
  const s = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
  return { s, r: Math.hypot(d[0] - s * u[0], d[1] - s * u[1], d[2] - s * u[2]) };
}

export function pipeTeeParts(op: TeeOp, faces: readonly TeeFace[]): TeePartSpec[] {
  const plan = planPipeTee(op);
  if (typeof plan === "string") return [];
  const { u, v, foot, runLength, branchLength } = plan;
  // Tessellated vertices lie on the surfaces, rounded to single precision.
  const tol = 1e-4 * Math.max(op.radius, op.branchRadius);
  const bore = op.radius - op.thickness;
  const branchBore = op.branchRadius - op.branchThickness;
  const specs: TeePartSpec[] = TEE_PART_NAMES.map((name) => ({ name, surfaces: [] }));
  for (const face of faces) {
    const verts = points(face.buffers.positions);
    if (verts.length === 0) continue;
    const run = verts.map((p) => axial(p, op.start, u));
    const branch = verts.map((p) => axial(p, foot, v));
    // Inside the tee: within the run's or the branch's cylinder (a blend bulges by at most its size).
    const slack = op.junction === "sharp" ? tol : (op.junctionSize ?? 0) + tol;
    const inside = verts.every(
      (_, i) =>
        (run[i].s >= -tol && run[i].s <= runLength + tol && run[i].r <= op.radius + slack) ||
        (branch[i].s >= -tol && branch[i].s <= branchLength + tol && branch[i].r <= op.branchRadius + slack)
    );
    if (!inside) continue;
    let index = 0;
    if (run.every((q) => Math.abs(q.s) <= tol && q.r <= op.radius + tol)) index = 1;
    else if (run.every((q) => Math.abs(q.s - runLength) <= tol && q.r <= op.radius + tol)) index = 2;
    else if (branch.every((q) => Math.abs(q.s - branchLength) <= tol && q.r <= op.branchRadius + tol)) index = 3;
    else if (verts.every((_, i) => Math.abs(run[i].r - bore) <= tol || (Math.abs(branch[i].r - branchBore) <= tol && branch[i].s >= -tol))) index = 4;
    specs[index].surfaces.push(face.faceId);
  }
  return specs.filter((s) => s.surfaces.length > 0);
}

export function pipeTeePartsNote(count: number): string {
  return `Created ${count} Parts for the pipe tee's wall, ends and bore.`;
}
