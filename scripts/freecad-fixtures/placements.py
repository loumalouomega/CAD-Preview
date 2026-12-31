"""Writes examples/FreeCAD/placements*.FCStd, and beside them FreeCAD's own
volume and centre of mass for every solid, which mcp-smoke and the unit test
compare against.

  OUT=/tmp/placements xvfb-run -a FreeCAD scripts/freecad-fixtures/placements.py

Run with FreeCAD 26.3 and 0.18.4 (conda-forge). 0.18 has no App::Link.
"""
import FreeCAD as App, FreeCADGui as Gui, Part, json, os, sys, traceback
out=os.environ["OUT"]; V=App.Vector; P=App.Placement; R=App.Rotation
def run():
    d=App.newDocument("Fix"); res={}
    old = float(App.Version()[0])<1 and App.Version()[0]=="0"
    # cut with hidden operands, own rotated placement
    b=d.addObject("Part::Box","Box"); b.Length,b.Width,b.Height=20,10,5
    c=d.addObject("Part::Cylinder","Cylinder"); c.Radius,c.Height=2,20; c.Placement=P(V(5,5,-5),R())
    cut=d.addObject("Part::Cut","Cut"); cut.Base,cut.Tool=b,c; cut.Label="Plate"; cut.Placement=P(V(0,0,30),R(V(0,1,0),30))
    # nested App::Part, body inside, duplicate label
    outer=d.addObject("App::Part","Part"); outer.Label="Outer"; outer.Placement=P(V(50,0,0),R(V(0,0,1),40))
    inner=d.addObject("App::Part","Part001"); inner.Label="Inner"; inner.Placement=P(V(0,20,0),R(V(1,0,0),25)); outer.addObject(inner)
    body=d.addObject("PartDesign::Body","Body"); body.Label="Plate"; inner.addObject(body); body.Placement=P(V(3,0,0),R(V(0,0,1),10))
    sk=body.newObject("Sketcher::SketchObject","Sketch")
    pts=[V(0,0,0),V(8,0,0),V(8,6,0),V(0,6,0)]
    for i in range(4): sk.addGeometry(Part.LineSegment(pts[i],pts[(i+1)%4]),False)
    pad=body.newObject("PartDesign::Pad","Pad"); pad.Profile=sk; pad.Length=4
    pad2sk=body.newObject("Sketcher::SketchObject","Sketch001"); pad2sk.Placement=P(V(0,0,4),R()); pad2sk.addGeometry(Part.Circle(V(4,3,0),V(0,0,1),1.5),False)
    pad2=body.newObject("PartDesign::Pad","Pad001"); pad2.Profile=pad2sk; pad2.Length=3
    body.Tip=pad2
    loose=d.addObject("Part::Box","Loose"); loose.Length,loose.Width,loose.Height=3,3,3; loose.Placement=P(V(-6,0,0),R(V(0,0,1),15)); outer.addObject(loose)
    hid=d.addObject("Part::Sphere","Hidden"); hid.Placement=P(V(500,0,0),R())
    # links
    d.recompute()
    links=[]
    if not old:
        l1=d.addObject("App::Link","Link"); l1.LinkedObject=inner; l1.Label="Inner copy"; l1.Placement=P(V(0,-60,10),R(V(0,1,0),70))
        l2=d.addObject("App::Link","Link001"); l2.LinkedObject=cut; l2.Label="Plate copy"; l2.Placement=P(V(0,80,0),R(V(1,0,0),15)); l2.LinkTransform=True
        l3=d.addObject("App::Link","Link002"); l3.LinkedObject=loose; l3.Label="Row"; l3.Placement=P(V(100,0,0),R(V(0,0,1),5)); l3.ElementCount=3
        d.recompute()
        try:
            l3.ShowElement=False
            l3.PlacementList=[P(V(0,0,10*i),R(V(0,0,1),12*i)) for i in range(3)]
        except Exception as e: print("arr",e)
        l4=d.addObject("App::Link","Link003"); l4.LinkedObject=cut; l4.Label="Plate copy 2"; l4.Placement=P(V(0,140,0),R(V(1,0,0),15))
        g=d.addObject("App::DocumentObjectGroup","Group"); g.addObject(l4)
        d.recompute()
        links=[l1,l2,l3,l4]
    vis={"Box":0,"Cylinder":0,"Cut":1,"Hidden":0,"Sketch":0,"Sketch001":0,"Pad":0}
    for k,v in vis.items(): Gui.ActiveDocument.getObject(k).Visibility=bool(v)
    Gui.ActiveDocument.getObject("Cut").ShapeColor=(1.0,0.5,0.0)
    Gui.ActiveDocument.getObject("Body").ShapeColor=(0.0,0.4,0.8)
    tops=[cut,outer]+links
    def info(s):
        s=s.copy(); return [round(s.Volume,6), [round(v,5) for v in s.CenterOfMass] if hasattr(s,"CenterOfMass") else None]
    for o in tops:
        s=Part.getShape(o) if not old else (o.Shape if hasattr(o,'Shape') else Part.makeCompound([body.Shape.transformGeometry((outer.Placement.multiply(inner.Placement)).toMatrix()), loose.Shape.transformGeometry(outer.Placement.toMatrix())]))
        res[o.Name]=[[round(x.Volume,5)]+[round(v,4) for v in x.CenterOfMass] for x in s.Solids]
    d.saveAs(out+".FCStd"); json.dump({"v":App.Version()[:3],"solids":res},open(out+".json","w"))
try: run()
except Exception: traceback.print_exc(file=open(out+".err","w"))
os._exit(0)
