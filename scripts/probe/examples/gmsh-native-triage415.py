"""4.18 triage: the five gmsh-wasm gates on NATIVE Gmsh 4.15.2 (Python API).

Run: ~/src/meshioplusplus/.venv/bin/python scripts/probe/examples/gmsh-native-triage415.py
Prints one JSON object per gate. Row 5 (setCompound) is approximated with a
single whole-model compound because the smooth-group harness was never
committed — flagged in its result.
"""
import json
import math
import os
import statistics
import sys

import gmsh

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
OUT = {}


def num(v):
    return v["value"] if isinstance(v, dict) else v


def load(path):
    gmsh.clear()
    gmsh.model.add("m")
    gmsh.model.occ.importShapes(os.path.join(ROOT, path))
    gmsh.model.occ.synchronize()


def counts():
    return {
        "faces": len(gmsh.model.getEntities(2)),
        "volumes": len(gmsh.model.getEntities(3)),
    }


def tet_stats():
    types, tags, _ = gmsh.model.mesh.getElements(3)
    tet_tags = []
    for ty, tg in zip(types, tags):
        if ty == 4:
            tet_tags.extend(tg)
    if not tet_tags:
        return {"tets": 0, "minSICN": None, "meanSICN": None}
    q = gmsh.model.mesh.getElementQualities(tet_tags, "minSICN")
    return {"tets": len(tet_tags), "minSICN": min(q), "meanSICN": statistics.fmean(q)}


def bbox_diag():
    bb = gmsh.model.getBoundingBox(-1, -1)
    return math.dist(bb[:3], bb[3:])


def main():
    gmsh.initialize()
    gmsh.option.setNumber("General.NumThreads", 1)
    gmsh.option.setNumber("Mesh.MaxNumThreads3D", 1)

    # Gate 3: healShapes must not delete the volume.
    for label, path in [("block", "examples/STP/block.stp"), ("daratech", "examples/STP/daratech.stp")]:
        try:
            load(path)
            before = counts()
            gmsh.model.occ.removeAllDuplicates()
            gmsh.model.occ.synchronize()
            gmsh.model.occ.healShapes()
            gmsh.model.occ.synchronize()
            OUT[f"healShapes-{label}"] = {"before": before, "after": counts()}
        except Exception as e:  # noqa: BLE001
            OUT[f"healShapes-{label}"] = {"error": str(e)[:200]}

    # Gate 2: getElementProperties(140).
    try:
        props = gmsh.model.mesh.getElementProperties(140)
        OUT["type140"] = {
            "name": props.get("name"),
            "dim": props.get("dim"),
            "numNodes": props.get("numNodes"),
        }
    except Exception as e:  # noqa: BLE001
        OUT["type140"] = {"error": str(e)[:200]}

    # Gate 4: Relocate3D must move minSICN on bull.stp.
    try:
        load("examples/STP/bull.stp")
        gmsh.option.setNumber("Mesh.MeshSizeMax", bbox_diag() / 15)
        gmsh.option.setNumber("Mesh.MeshSizeMin", 0)
        gmsh.option.setNumber("Mesh.Algorithm3D", 1)
        gmsh.model.mesh.generate(3)
        before_s = tet_stats()
        has_opt = hasattr(gmsh.model.mesh, "optimize")
        opt_error = None
        if has_opt:
            try:
                gmsh.model.mesh.optimize("Relocate3D")
            except Exception as e:  # noqa: BLE001
                opt_error = str(e)[:200]
        after_s = tet_stats()
        OUT["relocate3d"] = {"hasOptimize": has_opt, "optError": opt_error, "before": before_s, "after": after_s}
    except Exception as e:  # noqa: BLE001
        OUT["relocate3d"] = {"error": str(e)[:200]}

    # Gate 1: geo.extrudeBoundaryLayer on an OCC-imported face.
    try:
        load("examples/STP/block.stp")
        face_tag = None
        for dim, tag in gmsh.model.getEntities(2):
            bb = gmsh.model.getBoundingBox(dim, tag)
            if abs(bb[2] + 2.5) < 1e-5 and abs(bb[5] + 2.5) < 1e-5:
                face_tag = tag
                break
        extrude_error = None
        out_tags = []
        try:
            out_tags = gmsh.model.geo.extrudeBoundaryLayer([(2, face_tag)], [3], [0.2, 0.5, 1.0], True)
        except Exception as e:  # noqa: BLE001
            extrude_error = str(e)[:200]
        gmsh.model.mesh.generate(3)
        types, tags, _ = gmsh.model.mesh.getElements(3)
        type_counts = {}
        for ty, tg in zip(types, tags):
            type_counts[int(ty)] = type_counts.get(int(ty), 0) + len(tg)
        OUT["boundaryLayer-occ"] = {
            "faceTag": face_tag,
            "extrudeError": extrude_error,
            "outTags": out_tags,
            "elementTypes": type_counts,
            "entities3d": len(gmsh.model.getEntities(3)),
        }
    except Exception as e:  # noqa: BLE001
        OUT["boundaryLayer-occ"] = {"error": str(e)[:200]}

    # Gate 5 (approximate): setCompound on all bull faces as one compound.
    try:
        load("examples/STP/bull.stp")
        gmsh.option.setNumber("Mesh.MeshSizeMax", bbox_diag() / 15)
        gmsh.option.setNumber("Mesh.MeshSizeMin", 0)
        gmsh.option.setNumber("Mesh.Algorithm3D", 1)
        faces = [t for _, t in gmsh.model.getEntities(2)]
        gmsh.model.mesh.setCompound(2, faces)
        gmsh.model.mesh.generate(3)
        OUT["setCompound-allfaces"] = {"faces": len(faces), "note": "whole-model single compound; not the smooth-group harness", **tet_stats()}
    except Exception as e:  # noqa: BLE001
        OUT["setCompound-allfaces"] = {"error": str(e)[:200]}

    print(json.dumps(OUT, indent=1, default=str))
    gmsh.finalize()


if __name__ == "__main__":
    main()
