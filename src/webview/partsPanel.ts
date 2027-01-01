import { PART_ROLES, type Part, type PartRole } from "../protocol";
import { conditionText } from "../statedCondition";
import { UI_GLYPHS } from "../uiGlyphs";
import type { VisibilityState } from "./visibilityState";
import { MATERIALS, materialLabel } from "../materialDensity";
import { describeRule, type RuleKind } from "../ruleFromSelection";

export interface PartsPanelCallbacks {
  onCreate: () => void;
  onAssign: (index: number) => void;
  onRemovePart: (index: number) => void;
  onRename: (index: number, name: string) => void;
  onRecolor: (index: number, color: string) => void;
  /** Sets (a positive g/cm³ number) or clears (`undefined`) the part's material density. */
  onSetDensity: (index: number, density: number | undefined) => void;
  /** Picks a named material: stores its density + simulation-intent snapshot and offers its suggested colour. */
  onPickMaterial: (index: number, density: number, color?: string, name?: string, projectId?: string) => void;
  /** Sets or clears the part's simulation role. */
  onSetRole: (index: number, role: PartRole | undefined) => void;
  /** Sets or clears the part's local coordinate system name. */
  onSetAxes: (index: number, axes: string | undefined) => void;
  onRemoveEntity: (index: number, entityType: "volume" | "surface" | "line" | "point", entityId: string) => void;
  /** Defines the part's rule from the current face selection, or clears it (`"clear"`). */
  onDefineRule: (index: number, kind: RuleKind | "clear") => void;
  onSelectPart: (index: number | null) => void;
  /** Toggles whether this part's entities are hidden (display-only, never persisted). */
  onToggleVisible: (index: number) => void;
  /** Toggles isolating this part (show only it); called with the currently selected part. */
  onToggleIsolate: (index: number) => void;
  /** Copies the bill of materials (one TSV row per part, via a bomRequest host round trip). */
  onCopyBom: () => void;
  /** Copies the hole table (one TSV row per diameter + axis group, via a holeTableRequest host round trip). */
  /** Look for the Parts of the file's previous revision. */
  onCarry(): void;
  onCopyHoleTable: () => void;
}

/**
 * Renders the editable Parts list: per-part colour swatch, inline-editable name,
 * a compact `volumes · surfaces · lines` count and a visibility eye; the "assign
 * current selection" and delete actions appear on hover/focus only (they stay in
 * the DOM and keyboard-reachable), and the expandable list of assigned entities
 * starts collapsed. A part's target mesh size is edited in the FE Mesh panel's
 * "Part sizes" section, not here. VS Code webviews block `prompt()`, so renaming uses
 * an inline `<input>` rather than a dialog. Selecting a part row highlights its
 * entities via {@link PartsPanelCallbacks.onSelectPart}. `visibility` is read-only
 * here — it's owned by `main.ts`, this panel only queries it to paint the eye
 * icon / Isolate button state; `render()` must be re-called after any visibility
 * change for the panel to reflect it (visibility mutations don't themselves fire
 * `PartsModel.onChange`, since hide/isolate state isn't part of the persisted `Part`).
 */
export class PartsPanel {
  projectMaterials: import("../protocol").ProjectMaterial[] = [];
  private readonly body: HTMLElement;
  private readonly newBtn: HTMLElement;
  private readonly isolateBtn: HTMLButtonElement;
  private readonly copyBomBtn: HTMLButtonElement;
  private readonly copyHolesBtn: HTMLButtonElement;
  private readonly carryBtn: HTMLButtonElement;
  private selectedIndex: number | null = null;

  constructor(
    private readonly panel: HTMLElement,
    private readonly cb: PartsPanelCallbacks,
    private readonly visibility: VisibilityState
  ) {
    this.body = panel.querySelector("#parts-body")!;
    this.newBtn = panel.querySelector("#parts-new")!;
    this.newBtn.addEventListener("click", () => this.cb.onCreate());
    this.isolateBtn = panel.querySelector("#parts-isolate")!;
    this.isolateBtn.addEventListener("click", () => {
      if (this.selectedIndex !== null) this.cb.onToggleIsolate(this.selectedIndex);
    });
    this.copyBomBtn = panel.querySelector("#parts-copy-bom")!;
    this.copyBomBtn.addEventListener("click", () => {
      if (!this.copyBomBtn.disabled) this.cb.onCopyBom();
    });
    this.carryBtn = panel.querySelector("#parts-carry")!;
    this.carryBtn.addEventListener("click", () => this.cb.onCarry());
    this.copyHolesBtn = panel.querySelector("#parts-copy-holes")!;
    this.copyHolesBtn.addEventListener("click", () => {
      if (!this.copyHolesBtn.disabled) this.cb.onCopyHoleTable();
    });
  }

  setCarryEnabled(enabled: boolean, reason: string): void {
    this.carryBtn.disabled = !enabled;
    this.carryBtn.title = reason;
  }

  /** Enables/disables the Copy hole table button — B-rep sources only (the
   * host reads analytic cylinder faces via OCCT). Needs no Parts. */
  setHoleTableEnabled(enabled: boolean, reason: string): void {
    this.copyHolesBtn.disabled = !enabled;
    this.copyHolesBtn.title = reason;
  }

  /**
   * Enables/disables the Copy BOM button — enabled only for a B-rep source
   * with ≥1 part (the host computes rows via OCCT; a mesh source has no
   * per-part rows, and zero parts would copy a header-only TSV). Called by
   * the wiring on every model load and parts change, alongside `render()`.
   */
  setBomEnabled(enabled: boolean, reason: string): void {
    this.copyBomBtn.disabled = !enabled;
    this.copyBomBtn.title = reason;
  }

  render(parts: Part[]): void {
    this.body.innerHTML = "";
    if (this.selectedIndex !== null && this.selectedIndex >= parts.length) {
      this.selectedIndex = null;
    }
    parts.forEach((part, index) => this.body.appendChild(this.buildPart(part, index)));
    this.isolateBtn.disabled = this.selectedIndex === null;
    this.isolateBtn.classList.toggle(
      "active",
      this.selectedIndex !== null && this.visibility.isPartIsolated(this.selectedIndex)
    );
  }

  /** Session-only presentation of the picked material name, by part index. */
  private readonly shownMaterial = new Map<number, { name: string; density: number }>();
  private availableAxes: string[] = [];
  /** Whether the document is a 1D case (FE Mesh Dimension = 1D); only then do Parts expose a local-axes picker. */
  private oneDimensional = false;

  setAvailableAxes(axesNames: string[]): void {
    this.availableAxes = [...axesNames];
  }

  setOneDimensional(on: boolean): void {
    this.oneDimensional = on;
  }

  private buildPart(part: Part, index: number): HTMLElement {
    const item = document.createElement("div");
    item.className = "part-item";
    if (index === this.selectedIndex) item.classList.add("selected");

    const row = document.createElement("div");
    row.className = "part-row";

    const chevron = document.createElement("span");
    chevron.className = "part-chevron";
    const total = part.volumes.length + part.surfaces.length + part.lines.length + part.points.length;
    // Entity lists start COLLAPSED — a part with a dozen faces would otherwise
    // push every other part off the screen. The glyph is rotated by CSS from the
    // `collapsed` class, so toggling never rewrites text.
    chevron.innerHTML = total > 0 ? UI_GLYPHS.chevronDown : "";
    chevron.classList.add("collapsed");
    row.appendChild(chevron);

    const swatch = document.createElement("input");
    swatch.type = "color";
    swatch.className = "part-swatch";
    swatch.value = part.color;
    swatch.title = "Part colour";
    swatch.addEventListener("input", () => this.cb.onRecolor(index, swatch.value));
    swatch.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(swatch);

    const name = document.createElement("input");
    name.type = "text";
    name.className = "part-name";
    name.setAttribute("aria-label", `Part name (${part.name})`);
    name.value = part.name;
    if (part.stated) name.title = conditionText(part.stated);
    name.addEventListener("change", () => this.cb.onRename(index, name.value));
    // Keyboard audit (roadmap "Sidebar layout and keyboard usability"):
    // Enter commits (blur fires `change`), Escape CANCELS — restoring the value
    // before blur means `change` never fires (it only fires when the value
    // differs from the value at focus), so no half-typed rename can land via
    // blur. The input IS the rename's own trigger, so focus stays on it.
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.stopPropagation();
        name.blur();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        name.value = part.name;
        name.blur();
      }
    });
    name.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(name);

    const density = document.createElement("input");
    density.type = "number";
    density.className = "part-density";
    density.min = "0";
    density.step = "any";
    density.placeholder = "g/cm³";
    density.title = "Material density in g/cm³ (e.g. steel 7.85, aluminium 2.7) — drives BOM mass; empty = unset";
    density.setAttribute("aria-label", "Density in grams per cubic centimetre");
    if (part.density !== undefined) density.value = String(part.density);
    // Commit on change (Enter/blur); an empty or non-positive entry clears it,
    // and Escape restores before blur so no half-typed value lands.
    density.addEventListener("change", () => {
      const n = Number(density.value);
      this.cb.onSetDensity(index, density.value.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined);
    });
    density.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.stopPropagation();
        density.blur();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        density.value = part.density !== undefined ? String(part.density) : "";
        density.blur();
      }
    });
    density.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(density);

    // Prefer the saved material snapshot. Legacy density-only rows may
    // still have a session label until the density changes.
    const shown = this.shownMaterial.get(index);
    const shownName = part.material?.name ?? (shown && part.density === shown.density ? shown.name : "");
    const material = document.createElement("select");
    material.className = "part-material";
    material.title = "Named material — sets the density (and a suggested colour) and records material intent";
    material.setAttribute("aria-label", "Material");
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "Material…";
    material.appendChild(none);
    const builtins = document.createElement("optgroup");
    builtins.label = "Built-in";
    material.appendChild(builtins);
    for (const m of MATERIALS) {
      const o = document.createElement("option");
      o.value = m.name;
      o.textContent = `${materialLabel(m.name)} (${m.density})`;
      builtins.appendChild(o);
    }
    const saved = part.material;
    const project = document.createElement("optgroup");
    project.label = "Project · g/cm³";
    const seen = new Set<string>();
    for (const row of this.projectMaterials) {
      const o = document.createElement("option");
      o.value = "project:" + row.id;
      o.disabled = row.density === undefined;
      o.textContent = row.name + " [" + row.id + "] · " + (row.density ?? row.disabledReason ?? "No density");
      project.appendChild(o);
      if (row.density === saved?.density && row.name === saved?.name) seen.add(row.id);
    }
    if (project.children.length) material.appendChild(project);
    if (saved?.projectId && !seen.has(saved.projectId)) {
      const snapshot = new Option(saved.name + " · saved " + saved.density + " g/cm³", "saved");
      snapshot.disabled = true;
      material.appendChild(snapshot);
      material.value = "saved";
    } else material.value = saved?.projectId ? "project:" + saved.projectId : shownName;
    material.classList.toggle("has-material", shownName !== "");
    material.addEventListener("change", () => {
      const row = this.projectMaterials.find(p => "project:" + p.id === material.value);
      if (row?.density !== undefined) {
        this.cb.onPickMaterial(index, row.density, undefined, row.name, row.id);
        return;
      }
      const m = MATERIALS.find((x) => x.name === material.value);
      if (!m) return;
      this.shownMaterial.set(index, { name: m.name, density: m.density });
      this.cb.onPickMaterial(index, m.density, m.color, m.name);
    });
    material.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(material);

    const role = document.createElement("select");
    role.className = "part-role";
    role.title = "Simulation role (boundary/domain intent for case builders)";
    role.setAttribute("aria-label", "Role");
    role.classList.toggle("has-role", Boolean(part.role));
    const noRole = document.createElement("option");
    noRole.value = "";
    noRole.textContent = "Role…";
    role.appendChild(noRole);
    for (const r of PART_ROLES) {
      const o = document.createElement("option");
      o.value = r;
      o.textContent = r;
      // Recorded only: Mesh does not yet read these two.
      if (r === "keep-solid" || r === "keep-empty") o.title = "For topology optimisation; recorded in the handoff file, no effect in Mesh yet";
      role.appendChild(o);
    }
    role.value = part.role ?? "";
    role.addEventListener("change", () => {
      this.cb.onSetRole(index, role.value ? (role.value as PartRole) : undefined);
    });
    role.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(role);

    // Local coordinate systems orient 1D beam/truss Parts; 2D/3D cases have no use for this picker, so it is only
    // rendered when the FE Mesh dimension is 1D (and, like Role/Material/Rule, stays hidden until hovered unless set).
    if (this.oneDimensional) {
      const axes = document.createElement("select");
      axes.className = "part-axes";
      axes.title = "Local coordinate system for this part";
      axes.setAttribute("aria-label", "Axes");
      axes.classList.toggle("has-axes", Boolean(part.axes));
      const noAxes = document.createElement("option");
      noAxes.value = "";
      noAxes.textContent = "Axes…";
      axes.appendChild(noAxes);
      const axisNames = new Set(this.availableAxes);
      if (part.axes) axisNames.add(part.axes);
      for (const nameOpt of axisNames) {
        const o = document.createElement("option");
        o.value = nameOpt;
        o.textContent = nameOpt;
        axes.appendChild(o);
      }
      axes.value = part.axes ?? "";
      axes.addEventListener("change", () => {
        this.cb.onSetAxes(index, axes.value || undefined);
      });
      axes.addEventListener("click", (e) => e.stopPropagation());
      row.appendChild(axes);
    }

    const rule = document.createElement("select");
    rule.className = "part-rule";
    rule.title = "Define this part by a rule taken from the selected faces (kept as the model changes)";
    rule.setAttribute("aria-label", "Define part by rule");
    const current = describeRule(part.selector);
    rule.classList.toggle("has-rule", current !== null);
    for (const [value, label] of [
      ["", current ? `Rule: ${current}` : "Rule…"],
      ["plane", "On the selected plane"],
      ["box", "Inside the selection's box"],
      ["type", "Same surface type and radius"],
      ...(current ? [["clear", "Clear rule"]] : []),
    ]) {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = label;
      rule.appendChild(o);
    }
    rule.addEventListener("change", () => {
      const v = rule.value;
      rule.value = "";
      if (v) this.cb.onDefineRule(index, v as RuleKind | "clear");
    });
    rule.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(rule);

    const badge = document.createElement("span");
    badge.className = "part-badge";
    // "1 · 0 · 0" — points only when there are any, since almost no part has them.
    const counts = [part.volumes.length, part.surfaces.length, part.lines.length];
    if (part.points.length > 0) counts.push(part.points.length);
    badge.textContent = counts.join(" · ");
    badge.title = part.points.length > 0 ? "volumes · surfaces · lines · points" : "volumes · surfaces · lines";
    row.appendChild(badge);

    const hidden = this.visibility.isPartHidden(index);
    const eye = document.createElement("button");
    eye.className = "part-btn part-eye";
    eye.classList.toggle("hidden-off", hidden);
    eye.innerHTML = hidden ? UI_GLYPHS.eyeOff : UI_GLYPHS.eye;
    eye.title = hidden ? "Show this part" : "Hide this part";
    eye.addEventListener("click", (e) => { e.stopPropagation(); this.cb.onToggleVisible(index); });
    row.appendChild(eye);

    const assign = document.createElement("button");
    assign.className = "part-btn";
    assign.innerHTML = UI_GLYPHS.plus;
    assign.title = "Assign current selection to this part";
    assign.addEventListener("click", (e) => { e.stopPropagation(); this.cb.onAssign(index); });
    row.appendChild(assign);

    const del = document.createElement("button");
    del.className = "part-btn";
    del.innerHTML = UI_GLYPHS.trash;
    del.title = "Delete part";
    del.addEventListener("click", (e) => { e.stopPropagation(); this.cb.onRemovePart(index); });
    row.appendChild(del);

    item.appendChild(row);

    const sub = this.buildEntities(part, index);
    if (sub) {
      sub.classList.add("collapsed");
      item.appendChild(sub);
      chevron.addEventListener("click", (e) => {
        e.stopPropagation();
        const collapsed = sub.classList.toggle("collapsed");
        chevron.classList.toggle("collapsed", collapsed);
      });
    }

    row.addEventListener("click", () => {
      this.selectedIndex = this.selectedIndex === index ? null : index;
      this.cb.onSelectPart(this.selectedIndex);
      this.markSelection();
      this.isolateBtn.disabled = this.selectedIndex === null;
      this.isolateBtn.classList.toggle(
        "active",
        this.selectedIndex !== null && this.visibility.isPartIsolated(this.selectedIndex)
      );
    });

    return item;
  }

  private buildEntities(part: Part, index: number): HTMLElement | null {
    const rows: Array<["volume" | "surface" | "line" | "point", string]> = [
      ...part.volumes.map((id) => ["volume", id] as ["volume", string]),
      ...part.surfaces.map((id) => ["surface", id] as ["surface", string]),
      ...part.lines.map((id) => ["line", id] as ["line", string]),
      ...part.points.map((id) => ["point", id] as ["point", string]),
    ];
    if (rows.length === 0) return null;

    const ul = document.createElement("ul");
    ul.className = "part-entities";
    for (const [type, id] of rows) {
      const li = document.createElement("li");
      li.className = "entity-row";

      const label = document.createElement("span");
      label.className = "entity-label";
      label.textContent = `${type} · ${id}`;
      li.appendChild(label);

      const rm = document.createElement("button");
      rm.className = "entity-remove";
      rm.innerHTML = UI_GLYPHS.trash;
      rm.title = "Remove from part";
      rm.addEventListener("click", (e) => { e.stopPropagation(); this.cb.onRemoveEntity(index, type, id); });
      li.appendChild(rm);

      ul.appendChild(li);
    }
    return ul;
  }

  private markSelection(): void {
    this.body.querySelectorAll<HTMLElement>(".part-item").forEach((el, i) => {
      el.classList.toggle("selected", i === this.selectedIndex);
    });
  }
}
