/**
 * The host half of the Parts panel's "Carry Parts from the previous revision".
 * Free of vscode and Electron: both hosts supply the dialog and the kernel.
 */
import * as path from "path";
import { routeFile, type CadFormat } from "./fileRouter";
import { readEdits, readParts, readPlanes } from "./mcpSidecars";
import { applySuppression, findConfiguration } from "./configurations";
import { replayTail } from "./editsSidecar";
import { resolvePlaneRefs } from "./planeRefs";
import type { EditOp } from "./editOps";
import type { HostToWebview, Part } from "./protocol";
import type { PartsRevision } from "./partsRevision";
import type { RevisionSource } from "./partsRevisionHost";

/** File types a previous revision can have. */
export const REVISION_EXTENSIONS = ["step", "stp", "iges", "igs", "brep", "FCStd", "fcstd", "xao", "csg", "scad"];

export interface CarryPartsHost {
  modelPath: string;
  pick(): Promise<string | undefined>;
  readSource(modelPath: string, format: CadFormat, warnings: string[]): Promise<{ bytes: Uint8Array; format: CadFormat }>;
  /** Edits of the open document that its file does not hold yet. */
  currentOps(): EditOp[];
  compare(before: RevisionSource, after: RevisionSource, parts: Part[]): Promise<PartsRevision>;
  post(message: HostToWebview): void;
}

/** The edits stored beside a file that the file itself does not hold yet. */
async function storedOps(modelPath: string): Promise<EditOp[]> {
  const { ops, bakedThrough, configurations = [], activeConfiguration = null } = await readEdits(modelPath);
  const effective = applySuppression(ops, findConfiguration({ configurations, activeConfiguration }, activeConfiguration));
  return replayTail(resolvePlaneRefs(effective, await readPlanes(modelPath)).ops, bakedThrough);
}

export async function runCarryParts(host: CarryPartsHost, requestId: string): Promise<void> {
  try {
    const previous = await host.pick();
    if (!previous) return host.post({ type: "carryPartsError", requestId });
    if (path.resolve(previous) === path.resolve(host.modelPath)) throw new Error("This is the open file. Choose its previous revision.");
    const parts = await readParts(previous);
    const name = path.basename(previous);
    if (!parts.length) throw new Error(`There are no Parts for ${name}. They are read from ${name}.parts.json beside it.`);
    const warnings: string[] = [];
    const source = async (file: string, ops: EditOp[]): Promise<RevisionSource> => {
      const route = routeFile(file);
      if (route?.strategy !== "occt") throw new Error(`${path.basename(file)} has no faces or edges to compare. Parts can be carried between STEP, IGES, BREP, FreeCAD and OpenSCAD files.`);
      const src = await host.readSource(file, route.format, warnings);
      return { bytes: src.bytes, format: src.format as RevisionSource["format"], ops };
    };
    const before = await source(previous, await storedOps(previous));
    const revision = await host.compare(before, await source(host.modelPath, host.currentOps()), parts);
    host.post({ type: "carryPartsResult", requestId, previousName: name, parts, revision, warnings });
  } catch (err) {
    host.post({ type: "carryPartsError", requestId, message: (err as Error).message });
  }
}
