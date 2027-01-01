"""Writes examples/FreeCAD/fem-setup.FCStd: a plate and pin with supports, loads,
a contact, two materials, a load switched off and a support on a hidden operand.

  OUT=/tmp/fem-setup xvfb-run -a FreeCAD scripts/freecad-fixtures/fem_setup.py

Run with FreeCAD 26.3 (conda-forge). FreeCAD must stay open until it exits by itself.
"""
import FreeCAD as App, ObjectsFem, os, traceback
from FreeCAD import Vector as V
try:
    d=App.newDocument("setup"); O=lambda t,n:d.addObject(t,n)
    box=O("Part::Box","Block"); box.Length=40; box.Width=30; box.Height=10
    hole=O("Part::Cylinder","Hole"); hole.Radius=5; hole.Height=10; hole.Placement.Base=V(20,15,0)
    cut=O("Part::Cut","Plate"); cut.Base=box; cut.Tool=hole
    pin=O("Part::Cylinder","Pin"); pin.Radius=5; pin.Height=30
    h=O("App::Part","Holder"); h.addObject(pin); h.Placement.Base=V(20,15,0); d.recompute()
    for o in (box,hole): o.Visibility=False
    a=ObjectsFem.makeAnalysis(d,"Analysis")
    def add(o,refs,**k):
        a.addObject(o)
        if refs: o.References=refs
        for x,y in k.items(): setattr(o,x,y)
        d.recompute(); return o
    face=lambda o,f:next("Face%d"%(i+1) for i,q in enumerate(o.Shape.Faces) if f(q))
    top=face(pin,lambda q:abs(q.CenterOfMass.z-30)<1e-6); side=lambda o:face(o,lambda q:"Cylinder" in str(q.Surface))
    add(ObjectsFem.makeConstraintFixed(d,"Clamped edge face"),[(cut,face(cut,lambda q:abs(q.CenterOfMass.x)<1e-6))])
    add(ObjectsFem.makeConstraintForce(d,"Pull"),[(pin,top)],Force="250 N")
    add(ObjectsFem.makeConstraintPressure(d,"Cover pressure"),[(cut,face(cut,lambda q:abs(q.CenterOfMass.z-10)<1e-6))],Pressure="0.2 MPa")
    add(ObjectsFem.makeConstraintContact(d,"Pin in hole"),[(pin,side(pin)),(cut,side(cut))],Friction=True,FrictionCoefficient=0.15)
    add(ObjectsFem.makeConstraintDisplacement(d,"No lift"),[(box,face(box,lambda q:abs(q.CenterOfMass.x-40)<1e-6))],zFree=False)
    add(ObjectsFem.makeConstraintFixed(d,"On the removed top"),[(hole,face(hole,lambda q:abs(q.CenterOfMass.z-10)<1e-6))])
    add(ObjectsFem.makeConstraintSelfWeight(d,"Gravity"),None)
    add(ObjectsFem.makeConstraintForce(d,"Not used"),[(cut,"Face1")],Force="1 N",Suppressed=True)
    m=add(ObjectsFem.makeMaterialSolid(d,"Steel"),[(cut,"Solid1")]); m.Material={"Name":"Steel S235","Density":"7850 kg/m^3","YoungsModulus":"210000 MPa","PoissonRatio":"0.30"}
    m=add(ObjectsFem.makeMaterialSolid(d,"Rest"),None); m.Material={"Name":"Aluminium 6061","Density":"2.7 g/cm^3","YoungsModulus":"68900 MPa","PoissonRatio":"0.33"}
    d.recompute(); d.saveAs(os.environ["OUT"]+".FCStd"); open(os.environ["OUT"]+".log","w").write("ok")
except Exception: open(os.environ["OUT"]+".log","w").write(traceback.format_exc())
os._exit(0)
