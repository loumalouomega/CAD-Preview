import { validatePartOrigins } from "./partOrigins";
import { PART_ROLES, type Part, type PartMaterial, type PartRole } from "./protocol";
import { validateStated } from "./statedCondition";
import { validateSelectorQuery } from "./selectorQuery";
import { validateDensity } from "./materialDensity";
import { validateMeshBoundaryLayer, validateMeshGrading, validateMeshStructured, validateMeshSwept } from "./meshOptions";
import { validateNamedPoses, type NamedPose } from "./poseTransforms";
import { validateJoints, type Joint } from "./joints";
import { validateRules, type DesignRule } from "./designRules";
import { validateExplodedViews, type ExplodedView } from "./explodedViews";

/** Pure (vscode-free) parse/serialize for the parts sidecar — unit-testable. */

export const SIDECAR_VERSION = 1;

interface SidecarFile {
  version: number;
  source: string;
  parts: Part[];
  /** Additive named-pose list (roadmap "Kinematic mates, named poses and pose-swept clearance"); omitted when empty so old sidecars stay byte-identical. */
  poses?: NamedPose[];
  /** Additive checking-only kinematic joint list (roadmap 6.2); omitted when empty. */
  joints?: Joint[];
  /** Limits on mass, volume, distance or gap; omitted when empty. */
  rules?: DesignRule[];
  /** Steps that pull the assembly apart on screen and on drawings; omitted when empty. */
  explodedViews?: ExplodedView[];
}

/** What a parts sidecar holds. */
export interface PartsFile {
  parts: Part[];
  poses: NamedPose[];
  joints: Joint[];
  rules: DesignRule[];
  explodedViews: ExplodedView[];
}

export const emptyPartsFile = (): PartsFile => ({ parts: [], poses: [], joints: [], rules: [], explodedViews: [] });

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
}

function validatePartRole(value: unknown): PartRole | undefined {
  return typeof value === "string" && (PART_ROLES as readonly string[]).includes(value)
    ? (value as PartRole)
    : undefined;
}

function validatePartMaterial(value: unknown): PartMaterial | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { projectId?: unknown; name?: unknown; density?: unknown; card?: unknown };
  if (typeof raw.name !== "string" || !raw.name.trim()) return undefined;
  const density = validateDensity(raw.density);
  const card = Object.entries(raw.card && typeof raw.card === "object" ? raw.card : {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length <= 1000).slice(0, 100);
  return { name: raw.name.trim(), ...(typeof raw.projectId === "string" && raw.projectId ? { projectId: raw.projectId } : {}), ...(density !== undefined ? { density } : {}), ...(card.length ? { card: Object.fromEntries(card) } : {}) };
}

/**
 * Parses + validates sidecar JSON into a clean `Part[]`. Tolerant: unknown or
 * malformed entries are dropped rather than throwing, so a hand-edited or
 * partially-corrupt sidecar never blocks opening the model.
 */
export function parsePartsFile(text: string): PartsFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return emptyPartsFile();
  }
  const file = data as Partial<SidecarFile> | null;
  const poses = validateNamedPoses(file?.poses);
  const joints = validateJoints(file?.joints);
  const rules = validateRules(file?.rules);
  const explodedViews = validateExplodedViews(file?.explodedViews);
  const rawParts = file?.parts;
  if (!Array.isArray(rawParts)) return { parts: [], poses, joints, rules, explodedViews };

  const parts: Part[] = [];
  for (const raw of rawParts) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Partial<Part>;
    if (typeof p.name !== "string" || typeof p.color !== "string") continue;
    // A malformed selector is dropped while the part survives on its raw ids
    // (tolerant-parse discipline); the op-kind tag rides alongside or not at
    // all — a dangling kind with no query is meaningless, so both validate
    // together.
    const selector = validateSelectorQuery((p as { selector?: unknown }).selector);
    const selectorOpKind = typeof p.selectorOpKind === "string" && p.selectorOpKind.length > 0 ? p.selectorOpKind : undefined;
    const material = validatePartMaterial((p as { material?: unknown }).material);
    const origins = validatePartOrigins((p as { origins?: unknown }).origins);
    const role = validatePartRole((p as { role?: unknown }).role);
    const axes = typeof p.axes === "string" && p.axes.trim().length > 0 ? p.axes.trim() : undefined;
    const thicknessRaw = (p as { thicknessMm?: unknown }).thicknessMm;
    const thicknessMm = typeof thicknessRaw === "number" && Number.isFinite(thicknessRaw) && thicknessRaw > 0 ? thicknessRaw : undefined;
    const fracRaw = (p as { symmetryFraction?: unknown }).symmetryFraction;
    const symmetryFraction = typeof fracRaw === "number" && Number.isFinite(fracRaw) && fracRaw > 0 && fracRaw <= 1 ? fracRaw : undefined;
    const stated = validateStated((p as { stated?: unknown }).stated);
    const id = typeof (p as { id?: unknown }).id === "string" && (p as { id?: string }).id ? (p as { id: string }).id : undefined;
    parts.push({
      ...(id ? { id } : {}),
      name: p.name,
      color: p.color,
      volumes: asStringArray(p.volumes),
      surfaces: asStringArray(p.surfaces),
      lines: asStringArray(p.lines),
      points: asStringArray(p.points), // [] for sidecars written before points existed
      meshSize:
        typeof p.meshSize === "number" && Number.isFinite(p.meshSize) && p.meshSize > 0
          ? p.meshSize
          : undefined,
      density: validateDensity((p as { density?: unknown }).density),
      meshGrading: validateMeshGrading((p as { meshGrading?: unknown }).meshGrading),
      meshStructured: validateMeshStructured((p as { meshStructured?: unknown }).meshStructured),
      meshBoundaryLayer: validateMeshBoundaryLayer((p as { meshBoundaryLayer?: unknown }).meshBoundaryLayer),
      meshSwept: validateMeshSwept((p as { meshSwept?: unknown }).meshSwept),
      ...(selector && selectorOpKind ? { selector, selectorOpKind } : {}),
      ...(material ? { material } : {}),
      ...(origins ? { origins } : {}),
      ...(role ? { role } : {}),
      ...(axes ? { axes } : {}),
      ...(thicknessMm !== undefined ? { thicknessMm } : {}),
      ...(symmetryFraction !== undefined ? { symmetryFraction } : {}),
      ...(stated ? { stated } : {}),
    });
  }
  return { parts, poses, joints, rules, explodedViews };
}

/** Parses + validates the parts sidecar's Part list (kept for callers that do not need named poses). */
export function parsePartsJson(text: string): Part[] {
  return parsePartsFile(text).parts;
}

/** Serializes parts (and optional named poses, joints, design rules and exploded views) to the sidecar JSON text (pretty-printed, trailing newline). */
export function serializePartsFile(
  sourceName: string,
  parts: Part[],
  poses: readonly NamedPose[] = [],
  joints: readonly Joint[] = [],
  rules: readonly DesignRule[] = [],
  explodedViews: readonly ExplodedView[] = []
): string {
  const file: SidecarFile = {
    version: SIDECAR_VERSION,
    source: sourceName,
    parts,
    ...(poses.length > 0 ? { poses: [...poses] } : {}),
    ...(joints.length > 0 ? { joints: [...joints] } : {}),
    ...(rules.length > 0 ? { rules: [...rules] } : {}),
    ...(explodedViews.length > 0 ? { explodedViews: [...explodedViews] } : {}),
  };
  return JSON.stringify(file, null, 2) + "\n";
}

/** Serializes a parts-only parts sidecar; byte-compatible with a file that never stored named poses. */
export function serializePartsJson(sourceName: string, parts: Part[]): string {
  return serializePartsFile(sourceName, parts, [], []);
}
