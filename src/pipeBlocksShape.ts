/**
 * The blocks of a divided pipe network, from the plan of `pipeBlocks.ts`.
 *
 * One section of four-sided faces is extruded along each straight length and
 * turned around each bend. Every length starts from the last faces of the one
 * before, so the blocks along a pipe share their faces. Half spaces cut them at
 * the joints, and one fuse makes the pipes share the faces of a joint.
 */
import type { PipeNetworkOp, Vec3 } from "./editOps";
import { bendAngle, type BlockChain, type BlockJoint, type PipeBlocks } from "./pipeBlocks";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Cleanup = Array<{ delete(): void }>;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const from = (a: Vec3, b: Vec3): Vec3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];

/** `halfSpace` gives everything behind a plane, as far as `reach`. Throws when the kernel fails. */
export function pipeBlockSolids(oc: any, blocks: PipeBlocks, create: PipeNetworkOp["create"], halfSpace: (point: Vec3, normal: Vec3, reach: number) => any, cleanup: Cleanup): any[] {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const point = (v: Vec3): any => keep(new oc.gp_Pnt_3(...v)), direction = (v: Vec3): any => keep(new oc.gp_Dir_4(...v)), kinds = oc.TopAbs_ShapeEnum;
  const solidsOf = (shape: any): any[] => {
    const out: any[] = [], seek = keep(new oc.TopExp_Explorer_2(shape, kinds.TopAbs_SOLID, kinds.TopAbs_SHAPE));
    for (; seek.More(); seek.Next()) out.push(keep(oc.TopoDS.Solid_1(seek.Current())));
    return out;
  };
  const together = (shapes: any[]): any => {
    const all = keep(new oc.TopoDS_Compound()), builder = keep(new oc.BRep_Builder());
    builder.MakeCompound(all);
    for (const s of shapes) builder.Add(all, s);
    return all;
  };

  const section = (chain: BlockChain): any => {
    const { a, b } = chain.path[0], first = chain.path[0], chord = from(a, b), { u, radii } = chain;
    const along = first.kind === "line" ? chord : cross(first.axis, from(first.center, a)), length = Math.hypot(...along), d: Vec3 = [along[0] / length, along[1] / length, along[2] / length], v = cross(d, u);
    const at = (r: number, angle: number): Vec3 => { const x = r * Math.cos((angle * Math.PI) / 180), y = r * Math.sin((angle * Math.PI) / 180); return [a[0] + x * u[0] + y * v[0], a[1] + x * u[1] + y * v[1], a[2] + x * u[2] + y * v[2]]; };
    const angles = [45, 135, 225, 315, ...(chain.lines.along ? [0, 180] : []), ...(chain.lines.across ? [90, 270] : [])].sort((x, y) => x - y);
    const made = new Map<string, any>(), once = (key: string, make: () => any): any => { if (!made.has(key)) made.set(key, make()); return made.get(key); };
    // Ring 0 is the core's outline, 1 the bore and 2 the outside of the wall.
    const corner = (ring: number, angle: number): any => once(`p${ring},${angle}`, () => keep(keep(new oc.BRepBuilderAPI_MakeVertex(point(
      ring < 0 ? a : at(ring === 0 ? radii[0] * blocks.core * (angle % 90 === 0 ? Math.SQRT1_2 : 1) : radii[ring - 1], angle)))).Vertex()));
    const line = (r: number, p: number, s: number, q: number): any => {
      const key = [`${r},${p}`, `${s},${q}`].sort().join(" ");
      return once(key, () => keep(keep(new oc.BRepBuilderAPI_MakeEdge_2(corner(r, p), corner(s, q))).Edge()));
    };
    const arc = (ring: number, p: number, q: number): any => once(`a${ring},${p}`, () => {
      const circle = keep(new oc.gp_Circ_2(keep(new oc.gp_Ax2_2(point(a), direction(d), direction(u))), radii[ring - 1]));
      return keep(keep(new oc.BRepBuilderAPI_MakeEdge_11(circle, corner(ring, p), corner(ring, q))).Edge());
    });
    const faces: any[] = [], face = (...edges: any[]): void => {
      const wire = keep(new oc.BRepBuilderAPI_MakeWire_1());
      for (const e of edges) wire.Add_1(e);
      faces.push(keep(keep(new oc.BRepBuilderAPI_MakeFace_15(keep(wire.Wire()), true)).Face()));
    };
    if (create !== "pipe") {
      const middle = (...p: number[]): void => face(...p.map((angle, i) => { const next = p[(i + 1) % p.length]; return line(angle < 0 ? -1 : 0, Math.max(angle, 0), next < 0 ? -1 : 0, Math.max(next, 0)); }));
      if (chain.lines.along && chain.lines.across) for (const q of [0, 90, 180, 270]) middle(-1, q, q + 45, (q + 90) % 360);
      else if (chain.lines.along) { middle(0, 45, 135, 180); middle(180, 225, 315, 0); }
      else if (chain.lines.across) { middle(90, 135, 225, 270); middle(270, 315, 45, 90); }
      else middle(45, 135, 225, 315);
    }
    angles.forEach((p, i) => {
      const q = angles[(i + 1) % angles.length];
      if (create !== "pipe") face(line(0, p, 0, q), line(0, q, 1, q), arc(1, p, q), line(1, p, 0, p));
      if (create !== "fluid") face(arc(1, p, q), line(1, q, 2, q), arc(2, p, q), line(2, p, 1, p));
    });
    return together(faces);
  };

  const cut = (solids: any[], { point: p, side, normals }: BlockJoint, reach: number): any[] => {
    const before = (s: any): boolean => {
      const facts = keep(new oc.GProp_GProps_1());
      oc.BRepGProp.VolumeProperties_1(s, facts, false, false, false);
      const c = keep(facts.CentreOfMass());
      return (c.X() - p[0]) * side![0] + (c.Y() - p[1]) * side![1] + (c.Z() - p[2]) * side![2] > 0;
    };
    const halves = side ? [solids.filter(before), solids.filter((s) => !before(s))] : [solids];
    return halves.flatMap((half, i) => {
      const made = keep(new oc.BRepAlgoAPI_Cut_3(together(half), halfSpace(p, normals[i]!, reach)));
      if (!made.IsDone()) throw new Error("the blocks could not be cut at a joint");
      return solidsOf(keep(made.Shape()));
    });
  };

  const meeting: any[] = [], between: any[] = [];
  for (const chain of blocks.chains) {
    let face = section(chain);
    chain.path.forEach((leg, i) => {
      const body = keep(leg.kind === "line"
        ? new oc.BRepPrimAPI_MakePrism_1(face, keep(new oc.gp_Vec_4(...from(leg.a, leg.b))), false, true)
        : new oc.BRepPrimAPI_MakeRevol_1(face, keep(new oc.gp_Ax1_2(point(leg.center), direction(leg.axis))), bendAngle(leg), false));
      let solids = solidsOf(keep(body.Shape()));
      face = keep(body.LastShape_1());
      const head = i === 0 ? chain.head : undefined, tail = i === chain.path.length - 1 ? chain.tail : undefined, reach = 2 * (Math.hypot(...from(leg.a, leg.b)) + chain.radii[1]);
      for (const joint of [head, tail]) if (joint) solids = cut(solids, joint, reach);
      const last = i === chain.path.length - 1;
      (head || tail || (chain.closed && (i === 0 || last)) ? meeting : between).push(...solids);
    });
  }
  // The blocks between share their faces already, and bends are slow to fuse.
  if (meeting.length === 0) return between;
  const fuse = keep(new oc.BRepAlgoAPI_BuilderAlgo_1()), list = keep(new oc.TopTools_ListOfShape_1());
  for (const s of meeting) list.Append_1(s);
  fuse.SetArguments(list);
  fuse.Build();
  if (!fuse.IsDone()) throw new Error("the blocks could not be joined");
  return [...solidsOf(keep(fuse.Shape())), ...between];
}
