"""Roadmap 6.4 probe step 2: FreeCAD PlaneGCS solving via installed FreeCAD Python.
Cases: rectangle with two dimensions (fully constrained), slot with tangent
arcs, over-constrained rectangle (conflicting dimensions).
Run: freecadcmd /tmp/opencode/sketch64.py  (adapt path when committed)
"""
import json
import time

import FreeCAD as App
import Part
import Sketcher

out = {}


def newSketch(name):
    doc = App.newDocument(name)
    sk = doc.addObject("Sketcher::SketchObject", "Sketch")
    return doc, sk


def report(sk, label):
    r = {"label": label}
    try:
        r["solveReturn"] = sk.solve()
    except Exception as e:
        r["solveError"] = str(e)[:200]
    for prop in ("FullyConstrained", "ConflictingConstraints", "RedundantConstraints", "MalformedConstraints"):
        try:
            r[prop] = getattr(sk, prop)
        except Exception:
            pass
    for meth in ("getLastDoF", "getLastConflicting", "getLastRedundant", "getLastHasConflicting", "getLastHasRedundant"):
        if hasattr(sk, meth):
            try:
                r[meth] = getattr(sk, meth)()
            except Exception as e:
                r[meth] = f"err:{e}"
    # geometry after solve: first line endpoints
    try:
        g = sk.Geometry
        r["geo0"] = [g[0].StartPoint.x, g[0].StartPoint.y, g[0].EndPoint.x, g[0].EndPoint.y]
    except Exception:
        pass
    return r


# --- Case 1: rectangle, fully constrained by width/height + horiz/vert + coincidence + fix one corner
doc, sk = newSketch("Rect")
V = App.Vector
sk.Geometry = [
    Part.LineSegment(V(0, 0, 0), V(10, 0, 0)),
    Part.LineSegment(V(10, 0, 0), V(10, 6, 0)),
    Part.LineSegment(V(10, 6, 0), V(0, 6, 0)),
    Part.LineSegment(V(0, 6, 0), V(0, 0, 0)),
]
C = Sketcher.Constraint
sk.Constraints = [
    C("Coincident", 0, 2, 1, 1), C("Coincident", 1, 2, 2, 1), C("Coincident", 2, 2, 3, 1), C("Coincident", 3, 2, 0, 1),
    C("Horizontal", 0), C("Horizontal", 2), C("Vertical", 1), C("Vertical", 3),
    C("DistanceX", 0, 1, 0, 2, 10.0),
    C("DistanceY", 1, 1, 1, 2, 6.0),
    C("Coincident", 0, 1, -1, 1),  # fix first point to origin
]
t0 = time.perf_counter()
doc.recompute()
r1 = report(sk, "rectangle-2dims")
r1["recomputeMs"] = round((time.perf_counter() - t0) * 1000, 2)
# drag-step timing: move geo[0] start slightly, resolve 20x
times = []
import copy
orig = [(g.StartPoint.x, g.StartPoint.y, g.EndPoint.x, g.EndPoint.y) for g in sk.Geometry]
try:
    for i in range(20):
        t = time.perf_counter()
        geo = list(sk.Geometry)
        geo[0] = Part.LineSegment(V(0.01 * i, 0, 0), geo[0].EndPoint)
        sk.Geometry = geo
        sk.solve()
        times.append(round((time.perf_counter() - t) * 1000, 2))
except Exception as e:
    r1["dragError"] = str(e)[:200]
r1["dragSolveMedianMs"] = sorted(times)[len(times) // 2]
r1["dragSolveMaxMs"] = max(times)
out["rectangle"] = r1
App.closeDocument(doc.Name)

# --- Case 2: slot (two lines + two semicircular arcs, tangent)
doc, sk = newSketch("Slot")
# slot along X from -5..5, radius 2: lines top/bottom y=+-2, arcs at ends
sk.Geometry = [
    Part.LineSegment(V(-5, 2, 0), V(5, 2, 0)),      # 0 top
    Part.LineSegment(V(5, -2, 0), V(-5, -2, 0)),    # 1 bottom
    Part.ArcOfCircle(Part.Circle(V(5, 0, 0), V(0, 0, 1), 2), -1.5708, 1.5708),   # 2 right arc (approx)
    Part.ArcOfCircle(Part.Circle(V(-5, 0, 0), V(0, 0, 1), 2), 1.5708, 4.7124),   # 3 left arc
]
sk.Constraints = [
    # Endpoint tangency (includes coincidence): right arc (2) start=bottom, end=top.
    C("Tangent", 0, 2, 2, 2), C("Tangent", 2, 1, 1, 1),
    C("Tangent", 1, 2, 3, 2), C("Tangent", 3, 1, 0, 1),
    C("Horizontal", 0), C("Horizontal", 1),
    C("Radius", 2, 2.0),
    C("DistanceX", 0, 1, 0, 2, 10.0),
    # (centre-fix dropped in iteration 2 — see probe log)
]
t0 = time.perf_counter()
doc.recompute()
r2 = report(sk, "slot")
r2["recomputeMs"] = round((time.perf_counter() - t0) * 1000, 2)
out["slot"] = r2
App.closeDocument(doc.Name)

# --- Case 3: over-constrained rectangle (width 10 AND 12)
doc, sk = newSketch("Over")
sk.Geometry = [
    Part.LineSegment(V(0, 0, 0), V(10, 0, 0)),
    Part.LineSegment(V(10, 0, 0), V(10, 6, 0)),
    Part.LineSegment(V(10, 6, 0), V(0, 6, 0)),
    Part.LineSegment(V(0, 6, 0), V(0, 0, 0)),
]
sk.Constraints = [
    C("Coincident", 0, 2, 1, 1), C("Coincident", 1, 2, 2, 1), C("Coincident", 2, 2, 3, 1), C("Coincident", 3, 2, 0, 1),
    C("Horizontal", 0), C("Vertical", 1),
    C("DistanceX", 0, 1, 0, 2, 10.0),
    C("DistanceX", 0, 1, 0, 2, 12.0),
]
doc.recompute()
out["overconstrained"] = report(sk, "overconstrained")
App.closeDocument(doc.Name)

print("PROBEJSON " + json.dumps(out, default=str))
