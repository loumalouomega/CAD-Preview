import * as vscode from "vscode";
import type { Part } from "./protocol";
import { parsePartsFile, serializePartsFile } from "./partsSidecar";
import type { NamedPose } from "./poseTransforms";
import { assertNotDirty } from "./dirtyGuard";

/** The sidecar URI for a model: `<model>.parts.json` beside the source file. */
export function sidecarUri(modelUri: vscode.Uri): vscode.Uri {
  return modelUri.with({ path: `${modelUri.path}.parts.json` });
}

/** Reads + validates the sidecar (parts plus additive named poses); empty when missing/unreadable. */
export async function readPartsFile(modelUri: vscode.Uri): Promise<{ parts: Part[]; poses: NamedPose[] }> {
  try {
    const bytes = await vscode.workspace.fs.readFile(sidecarUri(modelUri));
    return parsePartsFile(Buffer.from(bytes).toString("utf8"));
  } catch {
    return { parts: [], poses: [] };
  }
}

/** Reads + validates the Part list; returns `[]` when it is missing or unreadable. */
export async function readParts(modelUri: vscode.Uri): Promise<Part[]> {
  return (await readPartsFile(modelUri)).parts;
}

/**
 * Writes the sidecar beside the model. The model file itself is never touched.
 * When `poses` is omitted the named poses already on disk are preserved, so a
 * panel/Part write never silently drops the MCP-authored pose list.
 */
export async function writeParts(modelUri: vscode.Uri, parts: Part[], poses?: readonly NamedPose[]): Promise<void> {
  assertNotDirty(sidecarUri(modelUri));
  const finalPoses = poses ?? (await readPartsFile(modelUri)).poses;
  const sourceName = modelUri.path.slice(modelUri.path.lastIndexOf("/") + 1);
  const text = serializePartsFile(sourceName, parts, finalPoses);
  await vscode.workspace.fs.writeFile(sidecarUri(modelUri), Buffer.from(text, "utf8"));
}
