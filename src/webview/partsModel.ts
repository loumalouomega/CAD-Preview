import type { Part } from "../protocol";
import type { MeshBoundaryLayer, MeshGrading, MeshStructured, MeshSwept } from "../meshOptions";
import type { SelectedEntity } from "./selection";
import type { EntityColorMap } from "./viewer";

/** Distinct, high-contrast colours cycled as new parts are created. Exported
 * so `meshioRegionParts.ts`'s host-side auto-created Parts use the same
 * palette a manually-created part would. */
export const PALETTE = [
  "#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4",
  "#42d4f4", "#f032e6", "#bfef45", "#fabed4", "#469990",
];

/**
 * In-webview store of user-defined parts and the entities assigned to them.
 * Pure data + operations (no DOM). Every mutation fires `onChange`, which the
 * wiring uses to re-render the panel, recolour the model, and persist the
 * sidecar. {@link load} replaces the data WITHOUT firing — it is the initial
 * load from disk and must not echo straight back as a write.
 */
export class PartsModel {
  private parts: Part[] = [];

  constructor(private readonly onChange: () => void) {}

  /** Replaces all parts from a freshly-loaded sidecar (does not fire onChange). */
  load(parts: Part[]): void {
    this.parts = parts.map(clone);
  }

  /** Replaces all parts as one change. */
  replaceAll(parts: Part[]): void {
    this.load(parts);
    for (const part of this.parts) part.id ??= crypto.randomUUID();
    this.onChange();
  }

  list(): Part[] {
    return this.parts.map(clone);
  }

  /** Upgrade legacy sidecars only on an explicit simulation save. */
  ensureIds(): void {
    if (this.parts.every(part => part.id)) return;
    for (const part of this.parts) part.id ??= crypto.randomUUID();
    this.onChange();
  }

  get size(): number {
    return this.parts.length;
  }

  create(name?: string): void {
    const color = PALETTE[this.parts.length % PALETTE.length];
    this.parts.push({
      id: crypto.randomUUID(),
      name: name?.trim() || `Part ${this.parts.length + 1}`,
      color,
      volumes: [],
      surfaces: [],
      lines: [],
      points: [],
    });
    this.onChange();
  }

  /**
   * Creates many Parts as ONE change (one `onChange` → one sidecar write):
   * the batch-insert path for flows like a lofted wing (Root/Tip/skins in
   * one go), where N `create`+`assign` calls would cost N sidecar writes.
   * Colours default to the palette in order; empty input is a no-op.
   */
  createMany(entries: Array<{ name: string; color?: string; surfaces?: string[]; volumes?: string[]; lines?: string[]; points?: string[]; role?: import("../protocol").PartRole; thicknessMm?: number; symmetryFraction?: number }>): boolean {
    if (entries.length === 0) return false;
    for (const e of entries) {
      const trimmed = e.name.trim();
      if (!trimmed) continue;
      this.parts.push({
        id: crypto.randomUUID(),
        name: trimmed,
        color: e.color ?? PALETTE[this.parts.length % PALETTE.length],
        volumes: [...(e.volumes ?? [])],
        surfaces: [...(e.surfaces ?? [])],
        lines: [...(e.lines ?? [])],
        points: [...(e.points ?? [])],
        ...(e.role ? { role: e.role } : {}),
        ...(typeof e.thicknessMm === "number" && Number.isFinite(e.thicknessMm) && e.thicknessMm > 0 ? { thicknessMm: e.thicknessMm } : {}),
        ...(typeof e.symmetryFraction === "number" && Number.isFinite(e.symmetryFraction) && e.symmetryFraction > 0 && e.symmetryFraction <= 1 ? { symmetryFraction: e.symmetryFraction } : {}),
      });
    }
    this.onChange();
    return true;
  }

  rename(index: number, name: string): void {
    const p = this.parts[index];
    if (!p) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    p.name = trimmed;
    this.onChange();
  }

  recolor(index: number, color: string): void {
    const p = this.parts[index];
    if (!p) return;
    p.color = color;
    this.onChange();
  }

  /**
   * Defines (or, with `undefined`, clears) the Part's scene rule. The faces
   * the rule matched right now become the cached membership; the host
   * re-evaluates the rule after every replay.
   */
  setRule(index: number, rule: { query: Part["selector"]; surfaces: string[] } | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    if (rule && rule.query) {
      p.selector = rule.query;
      p.selectorOpKind = "scene";
      p.surfaces = [...rule.surfaces];
    } else {
      delete p.selector;
      delete p.selectorOpKind;
    }
    this.onChange();
  }

  setMeshSize(index: number, size: number | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.meshSize = size;
    this.onChange();
  }

  setDensity(index: number, density: number | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.density = density;
    if (density === undefined || p.material?.density !== density) {
      delete p.material;
    }
    this.onChange();
  }

  /**
   * Picks a named material: stores its density (for BOM/mass) and records the
   * `{ name, density }` simulation-intent snapshot when `name` is supplied.
   * `suggestedColor` replaces the Part's colour only while it is still the
   * auto-assigned palette colour.
   */
  setMaterial(index: number, density: number, suggestedColor?: string, name?: string, projectId?: string): void {
    const p = this.parts[index];
    if (!p) return;
    p.density = density;
    if (name) p.material = { name, density, ...(projectId ? { projectId } : {}) };
    if (suggestedColor && PALETTE.includes(p.color)) p.color = suggestedColor;
    this.onChange();
  }

  setRole(index: number, role: import("../protocol").PartRole | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    if (role) p.role = role;
    else delete p.role;
    this.onChange();
  }

  setAxes(index: number, axes: string | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    const trimmed = axes?.trim();
    if (trimmed) p.axes = trimmed;
    else delete p.axes;
    this.onChange();
  }

  setThickness(index: number, thicknessMm: number | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    if (typeof thicknessMm === "number" && Number.isFinite(thicknessMm) && thicknessMm > 0) p.thicknessMm = thicknessMm;
    else delete p.thicknessMm;
    this.onChange();
  }

  setMeshGrading(index: number, grading: MeshGrading | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.meshGrading = grading;
    this.onChange();
  }

  setMeshStructured(index: number, structured: MeshStructured | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.meshStructured = structured;
    this.onChange();
  }

  setMeshSwept(index: number, swept: MeshSwept | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.meshSwept = swept;
    this.onChange();
  }

  setMeshBoundaryLayer(index: number, layer: MeshBoundaryLayer | undefined): void {
    const p = this.parts[index];
    if (!p) return;
    p.meshBoundaryLayer = layer;
    this.onChange();
  }

  remove(index: number): void {
    if (index < 0 || index >= this.parts.length) return;
    this.parts.splice(index, 1);
    this.onChange();
  }

  /** Assigns the given entities to a part, de-duplicating per kind. */
  assign(index: number, entities: SelectedEntity[]): void {
    const p = this.parts[index];
    if (!p || entities.length === 0) return;
    for (const e of entities) {
      const bucket = bucketFor(p, e.entityType);
      if (!bucket.includes(e.entityId)) bucket.push(e.entityId);
    }
    this.onChange();
  }

  /** Removes a single entity id from a part. */
  removeEntity(index: number, entityType: SelectedEntity["entityType"], entityId: string): void {
    const p = this.parts[index];
    if (!p) return;
    const bucket = bucketFor(p, entityType);
    const at = bucket.indexOf(entityId);
    if (at === -1) return;
    bucket.splice(at, 1);
    this.onChange();
  }

  /** Resolves per-part colours for the whole model, last part winning on overlap. */
  colorMap(): EntityColorMap {
    const solids = new Map<string, string>();
    const faces = new Map<string, string>();
    const edges = new Map<string, string>();
    const points = new Map<string, string>();
    for (const p of this.parts) {
      for (const id of p.volumes) solids.set(id, p.color);
      for (const id of p.surfaces) faces.set(id, p.color);
      for (const id of p.lines) edges.set(id, p.color);
      for (const id of p.points) points.set(id, p.color);
    }
    return { solids, faces, edges, points };
  }

  /** The entities of one part as a flat selection list (for highlighting). */
  entitiesOf(index: number): SelectedEntity[] {
    const p = this.parts[index];
    if (!p) return [];
    return [
      ...p.volumes.map((id) => ({ entityType: "volume" as const, entityId: id })),
      ...p.surfaces.map((id) => ({ entityType: "surface" as const, entityId: id })),
      ...p.lines.map((id) => ({ entityType: "line" as const, entityId: id })),
      ...p.points.map((id) => ({ entityType: "point" as const, entityId: id })),
    ];
  }
}

function bucketFor(p: Part, type: SelectedEntity["entityType"]): string[] {
  return type === "volume" ? p.volumes : type === "surface" ? p.surfaces : type === "line" ? p.lines : p.points;
}

function clone(p: Part): Part {
  return {
    name: p.name,
    color: p.color,
    volumes: [...p.volumes],
    surfaces: [...p.surfaces],
    lines: [...p.lines],
    points: [...p.points],
    meshSize: p.meshSize,
    density: p.density,
    // Same immutable-object-reference-is-safe reasoning as `selector` below —
    // `meshGrading`'s four numbers are only ever read, never mutated in
    // place; a shared reference across clones is safe. Must be copied here
    // at all, though — this is the exact "a field added to a clone() must be
    // copied or it silently unpersists" defect class this file's own comment
    // already names for `selector`.
    meshGrading: p.meshGrading,
    meshStructured: p.meshStructured,
    meshBoundaryLayer: p.meshBoundaryLayer,
    meshSwept: p.meshSwept,
    ...(p.id ? { id: p.id } : {}),
    // A stored selector is data, not derived state — dropping it here would
    // silently unpersist the query on the next autosave (the exact
    // `AnnotationsModel.clone`-omitted-`tolerance` defect class). The query
    // object itself is treated as immutable downstream (never mutated in
    // place — resolution returns new arrays), so a shared reference is safe.
    ...(p.selector && p.selectorOpKind ? { selector: p.selector, selectorOpKind: p.selectorOpKind } : {}),
    ...(p.material ? { material: { ...p.material } } : {}),
    ...(p.origins ? { origins: p.origins.map((o) => ({ ...o })) } : {}),
    ...(p.role ? { role: p.role } : {}),
    ...(p.axes ? { axes: p.axes } : {}),
    ...(typeof p.thicknessMm === "number" && Number.isFinite(p.thicknessMm) && p.thicknessMm > 0 ? { thicknessMm: p.thicknessMm } : {}),
    ...(typeof p.symmetryFraction === "number" && Number.isFinite(p.symmetryFraction) && p.symmetryFraction > 0 && p.symmetryFraction <= 1 ? { symmetryFraction: p.symmetryFraction } : {}),
    ...(p.stated ? { stated: p.stated } : {}),
  };
}
