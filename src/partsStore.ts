import * as vscode from "vscode";
import type { Part } from "./protocol";
import { emptyPartsFile, parsePartsFile, serializePartsFile, type PartsFile } from "./partsSidecar";
import type { NamedPose } from "./poseTransforms";
import type { Joint } from "./joints";
import type { DesignRule } from "./designRules";
import type { ExplodedView } from "./explodedViews";
import { assertNotDirty } from "./dirtyGuard";

/** The sidecar URI for a model: `<model>.parts.json` beside the source file. */
export function sidecarUri(modelUri: vscode.Uri): vscode.Uri {
  return modelUri.with({ path: `${modelUri.path}.parts.json` });
}

/** Reads + validates the sidecar (parts plus additive named poses and joints); empty when missing/unreadable. */
export async function readPartsFile(modelUri: vscode.Uri): Promise<PartsFile> {
  try {
    const bytes = await vscode.workspace.fs.readFile(sidecarUri(modelUri));
    return parsePartsFile(Buffer.from(bytes).toString("utf8"));
  } catch {
    return emptyPartsFile();
  }
}

/** Reads + validates the Part list; returns `[]` when it is missing or unreadable. */
export async function readParts(modelUri: vscode.Uri): Promise<Part[]> {
  return (await readPartsFile(modelUri)).parts;
}

/**
 * Writes the sidecar beside the model. The model file itself is never touched.
 * Omitted poses, joints, design rules and exploded views are kept as they are on disk, so a
 * panel/Part write never silently drops them.
 */
export async function writeParts(
  modelUri: vscode.Uri,
  parts: Part[],
  poses?: readonly NamedPose[],
  joints?: readonly Joint[],
  rules?: readonly DesignRule[],
  explodedViews?: readonly ExplodedView[]
): Promise<void> {
  assertNotDirty(sidecarUri(modelUri));
  const existing = poses === undefined || joints === undefined || rules === undefined || explodedViews === undefined ? await readPartsFile(modelUri) : undefined;
  const finalPoses = poses ?? existing!.poses;
  const finalJoints = joints ?? existing!.joints;
  const sourceName = modelUri.path.slice(modelUri.path.lastIndexOf("/") + 1);
  const text = serializePartsFile(sourceName, parts, finalPoses, finalJoints, rules ?? existing!.rules, explodedViews ?? existing!.explodedViews);
  await vscode.workspace.fs.writeFile(sidecarUri(modelUri), Buffer.from(text, "utf8"));
}
