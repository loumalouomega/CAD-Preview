/**
 * The solids of a pipe network. `pipeNetwork.ts` has decided every joint; this
 * sweeps each piece, cuts it at its joints and joins the pieces.
 *
 * `BRepOffsetAPI_MakePipe` along lines and arcs gives true cylinders and tori.
 * The joined faces are deliberately not merged: `ShapeUpgrade_UnifySameDomain`
 * damages a tee of three equal pipes that was valid before, or throws.
 */
import type { OutcomeFail, PipeNetworkOp, Vec3 } from "./editOps";
import { pipeBlockSolids } from "./pipeBlocksShape";
import { planPipeNetwork, type PipeCut, type PipePath, type PipePiece } from "./pipeNetwork";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function pipeNetworkSolids(oc: any, op: PipeNetworkOp, cleanup: Array<{ delete(): void }>, fail?: OutcomeFail): any[] | null {
  const keep = <T extends { delete(): void }>(h: T): T => { cleanup.push(h); return h; };
  const plan = planPipeNetwork(op);
  if (Array.isArray(plan)) {
    const more = plan.length > 3 ? `; and ${plan.length - 3} more` : "";
    fail?.(plan.slice(0, 3).map((p) => p.message).join("; ") + more, "change the nodes, runs or sizes of the network");
    return null;
  }
  const point = (v: Vec3): any => keep(new oc.gp_Pnt_3(...v)), direction = (v: Vec3): any => keep(new oc.gp_Dir_4(...v));
  const wire = (edges: any[]): any => {
    const made = keep(new oc.BRepBuilderAPI_MakeWire_1());
    for (const e of edges) made.Add_1(e);
    return keep(made.Wire());
  };
  const edge = (p: PipePath): any => {
    if (p.kind === "line") return keep(keep(new oc.BRepBuilderAPI_MakeEdge_3(point(p.a), point(p.b))).Edge());
    const arc = keep(new oc.GC_MakeArcOfCircle_4(point(p.a), point(p.mid), point(p.b)));
    return keep(keep(new oc.BRepBuilderAPI_MakeEdge_24(keep(new oc.Handle_Geom_Curve_2(keep(arc.Value()).get())))).Edge());
  };
  /** Everything behind the plane of a cut. `reach` has to be wider than the pipe, since only this much of the plane cuts. */
  const behind = ([x, y, z]: Vec3, [a, b, c]: Vec3, reach: number): any => {
    const face = keep(keep(new oc.BRepBuilderAPI_MakeFace_9(keep(new oc.gp_Pln_3(point([x, y, z]), direction([a, b, c]))), -reach, reach, -reach, reach)).Face());
    return keep(keep(new oc.BRepPrimAPI_MakeHalfSpace_1(face, point([x - a * reach, y - b * reach, z - c * reach]))).Solid());
  };
  const piece = (p: PipePiece): any => {
    const first = p.path[0], { a } = first;
    const to: Vec3 = first.kind === "line" ? [first.b[0] - a[0], first.b[1] - a[1], first.b[2] - a[2]] : cross(first.axis, [a[0] - first.center[0], a[1] - first.center[1], a[2] - first.center[2]]);
    const circle = keep(new oc.gp_Circ_2(keep(new oc.gp_Ax2_3(point(a), direction(to))), p.radius));
    const disc = keep(keep(new oc.BRepBuilderAPI_MakeFace_15(wire([keep(keep(new oc.BRepBuilderAPI_MakeEdge_8(circle)).Edge())]), true)).Face());
    let body = keep(keep(new oc.BRepOffsetAPI_MakePipe_1(wire(p.path.map(edge)), disc)).Shape());
    const long = Math.hypot(first.b[0] - a[0], first.b[1] - a[1], first.b[2] - a[2]) + p.radius;
    for (const c of p.cuts) body = done(new oc.BRepAlgoAPI_Cut_3(body, behind(c.point, c.normal, 2 * long)), "a joint could not be cut");
    return body;
  };
  const done = (made: any, why: string): any => {
    keep(made);
    if (!made.IsDone()) throw new Error(why);
    return keep(made.Shape());
  };
  const join = (pieces: PipePiece[]): any => {
    const [first, ...rest] = pieces.map(piece);
    if (rest.length === 0) return first;
    const list = (shapes: any[]): any => { const l = keep(new oc.TopTools_ListOfShape_1()); for (const s of shapes) l.Append_1(s); return l; };
    const fuse = new oc.BRepAlgoAPI_Fuse_1();
    fuse.SetArguments(list([first]));
    fuse.SetTools(list(rest));
    fuse.Build();
    return done(fuse, "the pipes could not be joined");
  };
  const solidsOf = (shape: any): any[] => {
    const out: any[] = [], seek = keep(new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    for (; seek.More(); seek.Next()) out.push(keep(oc.TopoDS.Solid_1(seek.Current())));
    return out;
  };
  try {
    if (plan.blocks) {
      const blocks = pipeBlockSolids(oc, plan.blocks, op.create, behind, cleanup);
      if (blocks.length === plan.blocks.count && blocks.every((s) => keep(new oc.BRepCheck_Analyzer(s, true)).IsValid_2())) return blocks;
      fail?.("the pipes could not be divided into sound blocks", "move a node or change a diameter slightly, or leave Divided off");
      return null;
    }
    const shapes: any[] = [];
    if (op.create !== "fluid") shapes.push(done(new oc.BRepAlgoAPI_Cut_3(join(plan.outer), join(plan.through)), "the bore could not be cut"));
    if (op.create !== "pipe") shapes.push(join(plan.bore));
    const solids = shapes.map(solidsOf);
    const sound = shapes.every((s) => keep(new oc.BRepCheck_Analyzer(s, true)).IsValid_2());
    // Pipes that touch without a node join networks that the table keeps apart.
    if (!sound || solids.some((s) => s.length === 0 || (plan.notes.length === 0 && s.length !== plan.groups))) {
      fail?.("the pipes do not form a sound solid", "two pipes may almost touch, or a joint may be too tight: move a node or change a diameter slightly");
      return null;
    }
    if (plan.notes.length > 0) fail?.note?.(plan.notes.join(" "));
    return solids.flat();
  } catch (err) {
    fail?.(`the pipe network could not be built (${err instanceof Error ? err.message : String(err)})`.slice(0, 200), "move a node or change a diameter slightly");
    return null;
  }
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
