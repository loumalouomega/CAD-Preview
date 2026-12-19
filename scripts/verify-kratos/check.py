"""
Real-Kratos validation of the MDPA decks CAD-Preview writes (roadmap 1.1,
verification increment 12). Run through `scripts/verify-kratos/run.mjs`, which
generates the decks with the real MCP server first.

Reads every deck through Kratos' own `ModelPartIO` (KratosMultiphysics core,
10.4.x) and checks the claims an independent text parser cannot make:

  * octree-hanging.mdpa: 2163 nodes, 1450 all-hexahedra elements, 1134
    LinearMasterSlaveConstraint rows survive import, and the HangingNodes
    SubModelPart carries all 1134 constraints.
  * meshcad-prism.mdpa: 520 nodes, 756 wedges + 367 tets, all positive volume
    with total 60 (the 3x4x5 block).
  * part-kahip_{0..3}.mdpa: every rank file imports, its counts match the
    manifest, shared node ids agree on coordinates across ranks,
    InterfaceNodes equals the manifest neighbour union, the 1282 element ids
    are unique and the four rank volumes sum to 60.
"""
import json
import os
import sys

import KratosMultiphysics as KM
from KratosMultiphysics import Model, ModelPartIO


def load(base, name):
    mp = Model().CreateModelPart("Main")
    mp.AddNodalSolutionStepVariable(KM.DISPLACEMENT)
    ModelPartIO(os.path.join(base, name)).ReadModelPart(mp)
    return mp


def smp_by_name(mp, name):
    for sub in mp.SubModelParts:
        if sub.Name == name:
            return sub
    return None


def pos(node):
    return (round(node.X, 12), round(node.Y, 12), round(node.Z, 12))


def main(base):
    facts = {}

    hanging = load(base, "octree-hanging")
    h_elems = list(hanging.Elements)
    h_vols = [e.GetGeometry().Volume() for e in h_elems]
    h_smp = smp_by_name(hanging, "HangingNodes")
    assert hanging.NumberOfNodes() == 2163 and hanging.NumberOfElements() == 1450
    assert all(len(e.GetGeometry()) == 8 for e in h_elems)
    assert hanging.NumberOfMasterSlaveConstraints() == 1134
    assert h_smp is not None and h_smp.NumberOfMasterSlaveConstraints() == 1134
    assert all(v > 0 for v in h_vols)
    facts["hanging"] = {
        "nodes": hanging.NumberOfNodes(),
        "elements": hanging.NumberOfElements(),
        "constraints": hanging.NumberOfMasterSlaveConstraints(),
        "hangingNodesSmpNodes": h_smp.NumberOfNodes(),
        "totalVolume": round(sum(h_vols), 12),
        "minVolume": min(h_vols),
    }

    prism = load(base, "meshcad-prism")
    p_elems = list(prism.Elements)
    p_tets = [e for e in p_elems if len(e.GetGeometry()) == 4]
    p_wedges = [e for e in p_elems if len(e.GetGeometry()) == 6]
    p_vols = [e.GetGeometry().Volume() for e in p_elems]
    assert prism.NumberOfNodes() == 520 and prism.NumberOfElements() == 1123
    assert len(p_tets) == 367 and len(p_wedges) == 756
    assert abs(sum(p_vols) - 60.0) < 1e-9
    assert all(v > 0 for v in p_vols)
    facts["prism"] = {
        "nodes": prism.NumberOfNodes(),
        "elements": prism.NumberOfElements(),
        "wedges": len(p_wedges),
        "tets": len(p_tets),
        "totalVolume": sum(p_vols),
        "minVolume": min(p_vols),
    }

    with open(os.path.join(base, "part-kahip.partition.json"), "r", encoding="utf-8") as fh:
        man = json.load(fh)
    all_elem_ids = []
    node_coords = {}
    vol_total = 0.0
    per_rank = []
    for r in range(man["ranks"]):
        rank_meta = man["perRank"][r]
        mp = load(base, os.path.splitext(rank_meta["file"])[0])
        assert mp.NumberOfNodes() == rank_meta["nodes"]
        assert mp.NumberOfElements() == rank_meta["volumeCells"]
        ids = [e.Id for e in mp.Elements]
        all_elem_ids.extend(ids)
        vol = sum(e.GetGeometry().Volume() for e in mp.Elements)
        assert vol > 0
        vol_total += vol
        rank_nodes = {}
        for node in mp.Nodes:
            xy = pos(node)
            rank_nodes[node.Id] = xy
            if node.Id in node_coords:
                assert node_coords[node.Id] == xy
            else:
                node_coords[node.Id] = xy
        smp = smp_by_name(mp, "InterfaceNodes")
        assert smp is not None
        assert smp.NumberOfNodes() == rank_meta["interfaceNodes"]
        shared = sorted({nid for nb in rank_meta["neighbours"] for nid in nb["sharedNodeIds"]})
        assert sorted(n.Id for n in smp.Nodes) == shared
        for nb in rank_meta["neighbours"]:
            for nid in nb["sharedNodeIds"]:
                assert rank_nodes[nid] == node_coords[nid]
        per_rank.append({
            "rank": r,
            "nodes": mp.NumberOfNodes(),
            "elements": mp.NumberOfElements(),
            "interfaceNodes": smp.NumberOfNodes(),
            "volume": round(vol, 12),
        })
    assert len(all_elem_ids) == len(set(all_elem_ids)) == man["volumeCells"] == 1282
    assert abs(vol_total - 60.0) < 1e-9
    assert man["methodUsed"] == "kahip" and man["emptyRanks"] == [] and man["orphanSurfaceCells"] == 0
    facts["partitioned"] = {
        "ranks": man["ranks"],
        "method": man["methodUsed"],
        "uniqueElements": len(set(all_elem_ids)),
        "unionNodes": len(node_coords),
        "totalVolume": vol_total,
        "interfaceNodes": sum(r["interfaceNodes"] for r in per_rank),
        "perRank": per_rank,
    }
    print("KRATOS_VERIFY_RESULT:" + json.dumps(facts, sort_keys=True))


if __name__ == "__main__":
    main(sys.argv[1])
