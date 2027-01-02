import { frameProfileBasis, frameProfileSectionProperties, frameVertexKey, type FramePlanRecord, type FrameProfile, type V3 } from "./frameMembers";
import { looseHinges, MAX_STABILITY_JOINTS } from "./frameStability";
import type { ManifestPart } from "./handoffManifest";

// Kratos uses local axis 2 for height and local axis 3 for width.
// Handoff material dimensions are in metres, independent of the CAD unit.
function sectionFields(p: FrameProfile) {
  const width = p.widthMm / 1000, height = p.heightMm / 1000, wall = p.wallMm / 1000;
  switch (p.section) {
    case "bar": return { shape: "rectangle", width, height };
    case "tube": return { shape: "box", width, height, wall };
    case "round-tube": return { shape: "pipe", diameter: width, wall };
    case "angle": throw new Error("Angle sections require a principal-axis rotation. Export stopped.");
    case "i":
    case "u": {
      const props = frameProfileSectionProperties(p);
      const flange = p.flangeMm! / 1000;
      // The symmetry axis makes the centroidal axes principal, even for
      // a channel. Do not assume the taller direction is always stronger.
      const majorAlongWidth = Math.abs(props.principalAngleDeg) < 45;
      const i22 = majorAlongWidth ? props.principalMinMm4 : props.principalMaxMm4;
      const i33 = majorAlongWidth ? props.principalMaxMm4 : props.principalMinMm4;
      const torsionalInertia = (2 * width * flange ** 3 + (height - 2 * flange) * wall ** 3) / 3;
      return {
        shape: p.section, width, height, wall, flange, ...(p.radiusMm ? { radius: p.radiusMm / 1000 } : {}),
        // Sharp-corner constants for readers that do not know these shapes.
        area: props.areaMm2 / 1e6, i22: i22 / 1e12, i33: i33 / 1e12, torsionalInertia,
      };
    }
  }
}

export interface BeamPart extends ManifestPart {
  section: ReturnType<typeof sectionFields>;
  member: { opIndex: number; edgeId: string; nodeIds: number[]; elementIds: number[];
    releases?: Pick<FrameRelease, "end" | "axis">[] };
}

export interface FrameRelease {
  opIndex: number;
  edgeId: string;
  end: "start" | "end";
  axis: 2 | 3;
}

/** CrLinearBeamElement3D2N uses zero-based local DOFs. Each joint keeps a member end
 * without releases, or its rotation would be free. */
function releaseData(parts: BeamPart[], releases: FrameRelease[]): string[] {
  if (!releases.length) return [];
  const byMember = new Map(parts.map(p => [p.member.opIndex + ":" + p.member.edgeId, p.member]));
  const incident = new Map<number, number>();
  for (const { member: { nodeIds } } of parts) {
    for (const id of [nodeIds[0], nodeIds[nodeIds.length - 1]]) incident.set(id, (incident.get(id) ?? 0) + 1);
  }
  const condensed = new Map<number, number[]>();
  for (const { opIndex, edgeId, end, axis } of releases) {
    const member = byMember.get(opIndex + ":" + edgeId);
    if (!member || (end !== "start" && end !== "end") || (axis !== 2 && axis !== 3)) {
      throw new Error(`Invalid release at operation ${opIndex}, ${edgeId}, ${end}, local axis ${axis}.`);
    }
    const { nodeIds, elementIds } = member;
    const node = end === "start" ? nodeIds[0] : nodeIds[nodeIds.length - 1];
    const element = end === "start" ? elementIds[0] : elementIds[elementIds.length - 1];
    const dof = (end === "start" ? 0 : 6) + axis + 2;
    const list = condensed.get(element) ?? [];
    if (list.includes(dof)) throw new Error(`Duplicate release on element ${element}, DOF ${dof}.`);
    const entries = member.releases ??= [];
    if (!entries.some(r => r.end === end)) {
      const remaining = incident.get(node)! - 1;
      if (!remaining) throw new Error(`Node ${node} needs at least one member end without releases. Check for a free rotation.`);
      incident.set(node, remaining);
    }
    entries.push({ end, axis });
    condensed.set(element, [...list, dof]);
  }
  // Mesh stores rectangular fields. Separate widths so a shorter vector
  // cannot be padded with zero (a real translational DOF in Kratos).
  const blocks = new Map<number, string[]>();
  for (const [element, list] of condensed) {
    const rows = blocks.get(list.length) ?? [];
    rows.push(`${element} [${list.length}](${list.sort((a, b) => a - b).join(", ")})`);
    blocks.set(list.length, rows);
  }
  return [...blocks.values()].flatMap(rows => ["Begin ElementalData CONDENSED_DOF_LIST", ...rows, "End ElementalData"]);
}

/** Releases for the hinges stored in the frame operations. */
export function hingeReleases(records: readonly FramePlanRecord[]): FrameRelease[] {
  return records.flatMap(({ opIndex, hingeAxis, plan }) => !plan.ok ? [] : plan.members.flatMap((m) =>
    (m.hinges ?? []).flatMap((end) => (hingeAxis ? [hingeAxis] : [2, 3] as const).map((axis) => ({ opIndex, edgeId: m.edgeId, end, axis })))));
}

/** Mesh design lines, never the extended or inset manufacturing spines. */
export function frameBeamMesh(records: FramePlanRecord[], divisions = 1, extraReleases: FrameRelease[] = []) {
  const same = (a: FrameRelease) => (b: FrameRelease): boolean => a.opIndex === b.opIndex && a.edgeId === b.edgeId && a.end === b.end && a.axis === b.axis;
  const releases = [...hingeReleases(records).filter((h) => !extraReleases.some(same(h))), ...extraReleases];
  if (!Number.isInteger(divisions) || divisions < 1 || divisions > 1000) throw new Error("divisions must be an integer from 1 to 1000.");
  const nodes: V3[] = [];
  const endpoints = new Map<string, number>();
  const spans = new Set<string>();
  const elements: string[] = [], axes: string[] = [], groups: string[] = [];
  const parts: BeamPart[] = [];
  const spanOf: { start: number; end: number; span: V3; axis2: V3 }[] = [];
  const notes = new Set(["Skeleton endpoints only. Check free ends, supports, material values and member releases before solving."]);
  function endpoint(p: V3) {
    const key = frameVertexKey(p);
    let id = endpoints.get(key);
    if (id !== undefined) {
      const existing = nodes[id - 1];
      if (p.some((x, i) => x !== existing[i])) {
        throw new Error(`Distinct endpoints share the CAD joint key ${key}. Align or separate them before export.`);
      }
    } else {
      id = nodes.push(p);
      endpoints.set(key, id);
    }
    return id;
  }
  for (const { opIndex, profile, angleDeg, plan, skeleton } of records) {
    if (!plan.ok || !skeleton?.length || skeleton.length !== plan.members.length) {
      throw new Error(`Incomplete frame skeleton at operation ${opIndex}.`);
    }
    const section = sectionFields(profile);
    if ((section.shape === "i" || section.shape === "u") && !profile.radiusMm) notes.add("I and U sections without a root radius are weaker than rolled ones. Give the profile its radiusMm to count the fillets.");
    if (profile.section === "u") notes.add("Channel centrelines follow the skeleton. Centroid and shear-centre offsets are omitted.");
    for (const edge of skeleton) {
      if (elements.length + divisions > 100000) throw new Error("Frame exceeds 100000 elements. Reduce divisions.");
      const start = endpoint(edge.start), end = endpoint(edge.end);
      const span = [Math.min(start, end), Math.max(start, end)].join("-");
      if (start === end || spans.has(span)) throw new Error(`Duplicate or collapsed span at operation ${opIndex}, ${edge.id}.`);
      spans.add(span);
      const a = nodes[start - 1], b = nodes[end - 1];
      const delta: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const { e2 } = frameProfileBasis(delta, angleDeg);
      spanOf.push({ start, end, span: delta, axis2: e2 });
      const tag = parts.length + 1;
      const name = `Member_${opIndex}_${edge.id.replace(/-/g, "_")}`;
      const nodeIds = [start], elementIds: number[] = [];
      for (let i = 1; i <= divisions; i++) {
        // Interior subdivision nodes are private. Crossing members need
        // explicit skeleton vertices to form a joint.
        const next = i === divisions ? end : nodes.push(a.map((x, k) => x + delta[k] * i / divisions) as V3);
        const id = elements.length + 1;
        elements.push(`${id} ${tag} ${nodeIds[i - 1]} ${next}`);
        axes.push(`${id} [3](${e2.join(", ")})`);
        nodeIds.push(next);
        elementIds.push(id);
      }
      parts.push({
        name, status: "resolved", requested: { volumes: 0, surfaces: 0, lines: 1, points: 0 },
        groups: [{ dim: 1, physicalTag: tag, entityCount: 1, elementCount: divisions }],
        section, member: { opIndex, edgeId: edge.id, nodeIds, elementIds },
      });
      groups.push(`Begin SubModelPart ${name}
  Begin SubModelPartNodes
    ${nodeIds.join("\n    ")}
  End SubModelPartNodes
  Begin SubModelPartElements
    ${elementIds.join("\n    ")}
  End SubModelPartElements
End SubModelPart`);
    }
  }
  if (!parts.length) throw new Error("No replayable frame members to export.");
  const releaseBlock = releaseData(parts, releases);
  if (releaseBlock.length) notes.add("Bending releases require CrLinearBeamElement3D2N and CONDENSED_DOF_LIST. Preserve ElementalData.");
  if (releaseBlock.length) {
    // Subdivision nodes keep every condition between them, so the design joints decide.
    const joints = [...new Set(spanOf.flatMap((s) => [s.start, s.end]))];
    const number = new Map(joints.map((id, i) => [id, i]));
    const loose = looseHinges(spanOf.map((s, i) => ({ ...s, start: number.get(s.start)!, end: number.get(s.end)!, releases: parts[i].member.releases ?? [] })), joints.length);
    if (loose === null) notes.add(`The hinges were not checked for free motion, because the frame has more than ${MAX_STABILITY_JOINTS} joints.`);
    else if (loose.length) {
      const names = loose.slice(0, 5).map(({ member, end }) => `${parts[member].member.edgeId} ${end}`).join(", ");
      notes.add(`Hinges that turn without resistance from the frame: ${names}${loose.length > 5 ? ` and ${loose.length - 5} more` : ""}. Supports must hold that motion, or the solve fails. Free only one bending axis, or remove a hinge, if they do not.`);
    }
  }
  const mdpa = [
    "Begin ModelPartData", "End ModelPartData",
    ...parts.map((_, i) => `Begin Properties ${i + 1}\nEnd Properties`),
    "Begin Nodes", ...nodes.map((p, i) => `${i + 1} ${p.map(x => x / 1000).join(" ")}`), "End Nodes",
    "Begin Elements CrLinearBeamElement3D2N", ...elements, "End Elements",
    "Begin ElementalData LOCAL_AXIS_2", ...axes, "End ElementalData", ...releaseBlock, ...groups, "",
  ].join("\n");
  return { mdpa, parts, notes: [...notes], mesh: { nodeCount: nodes.length, elementCount: elements.length } };
}
