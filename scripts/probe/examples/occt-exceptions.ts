/**
 * What `src/occtExceptions.ts` buys: OCCT calls that used to end the kernel with
 * "___cxa_can_catch is not defined". After each one a box is meshed and measured
 * on the same kernel, which is what failed before.
 *
 *   npm run probe -- scripts/probe/examples/occt-exceptions.ts          # with the two functions supplied
 *   npm run probe -- scripts/probe/examples/occt-exceptions.ts before   # without them
 */
import { getOcct } from "../../../src/occtService";
import { isOcctException } from "../../../src/occtExceptions";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function main(): Promise<void> {
  const oc: any = await getOcct(process.cwd());
  const glue = globalThis as any;
  if (process.argv[2] === "before") { delete glue.___cxa_can_catch; delete glue.___cxa_is_pointer_type; }
  const volume = (s: any): number => { const p = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(s, p, false, false, false); return +p.Mass().toFixed(4); };
  const cylinder = (r: number, h: number): any => new oc.BRepPrimAPI_MakeCylinder_1(r, h).Shape();
  const line = (): any => new oc.BRepBuilderAPI_MakeWire_2(new oc.BRepBuilderAPI_MakeEdge_3(new oc.gp_Pnt_3(0, 0, 0), new oc.gp_Pnt_3(10, 0, 0)).Edge()).Wire();
  const cases: [string, () => unknown][] = [
    ["fillet of radius 8 on a cylinder of radius 6", () => {
      const body = cylinder(6, 20), mk = new oc.BRepFilletAPI_MakeFillet(body, oc.ChFi3d_FilletShape.ChFi3d_Rational);
      mk.Add_2(8, oc.TopoDS.Edge_1(new oc.TopExp_Explorer_2(body, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE).Current()));
      return volume(mk.Shape());
    }],
    ["offset of a single straight edge", () => {
      const mk = new oc.BRepOffsetAPI_MakeOffset_3(line(), oc.GeomAbs_JoinType.GeomAbs_Arc, false);
      mk.Perform(1, 0);
      return `null shape: ${mk.Shape().IsNull()}`;
    }],
    ["box split by a cylinder face", () => {
      const box = new oc.BRepPrimAPI_MakeBox_1(20, 20, 10).Shape(), exp = new oc.TopExp_Explorer_2(cylinder(8, 30), oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
      const args = new oc.TopTools_ListOfShape_1(), tools = new oc.TopTools_ListOfShape_1();
      args.Append_1(box); tools.Append_1(exp.Current());
      const split = new oc.BRepAlgoAPI_Splitter_1();
      split.SetArguments(args); split.SetTools(tools); split.Build();
      const parts: number[] = [];
      for (const e = new oc.TopExp_Explorer_2(split.Shape(), oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); e.More(); e.Next()) parts.push(volume(e.Current()));
      return { parts, sum: parts.reduce((a, b) => a + b, 0) };
    }],
    ["direction of length zero", () => new oc.gp_Dir_4(0, 0, 0).X()],
  ];
  for (const [name, run] of cases) {
    let result: unknown;
    try { result = run(); } catch (err) { result = isOcctException(err) ? "refused by OCCT" : `KERNEL: ${String(err).slice(0, 90)}`; }
    let after: unknown;
    try { const box = new oc.BRepPrimAPI_MakeBox_1(2, 3, 4).Shape(); new oc.BRepMesh_IncrementalMesh_2(box, 0.1, false, 0.5, false); after = volume(box); } catch (err) { after = `KERNEL: ${String(err).slice(0, 90)}`; }
    console.error(JSON.stringify({ case: name, result, boxAfterwards: after }));
  }
  process.exit(0);
}
void main();
