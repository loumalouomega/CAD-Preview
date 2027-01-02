/**
 * Sketch constraints panel (roadmap "Constrained 2D sketches", Phase 1) —
 * the interactive half of `solve_sketch`. Plain DOM like every sidebar
 * panel; everything shown is a host fact (the sidecar constraint list by
 * description, the last PlaneGCS report: status, degrees of freedom, and
 * the conflicting/redundant indices named). The Solve button posts
 * `sketchSolveRequest`; the host solves in the kernel worker and, on a
 * clean solve, writes the numbers back into the ops and replays. Rows
 * reuse the printability panel's row/message classes.
 */

export interface SketchSolveReportView {
  status: number;
  dof: number | null;
  fullyConstrained: boolean;
  conflicts: number[];
  redundant: number[];
  partiallyRedundant: number[];
  solveMs: number;
}

export type SketchDrawTool = "none" | "drag" | "point" | "line" | "circle" | "rectangle" | "threePointArc" | "arc" | "spline";

export interface SketchPanelCallbacks {
  onSolve: () => void;
  onTrim: (end: "start" | "end") => void;
  onExtend: (end: "start" | "end") => void;
  /** Dimension tool: value/expression plus optional variable name from the panel fields. */
  onDimension: (value: string, variable: string) => void;
  /** Corner fillet/chamfer button: mode and raw size string from the panel fields. */
  onCorner?: (mode: "fillet" | "chamfer", sizeRaw: string) => void;
  /** From face button: redraw the selected flat face as a sketch. */
  onFromFace?: (dimensions: boolean) => void;
  /** Use edge button: draw the selected model edges into the sketch, where they follow the model. */
  onUseEdge?: (planeId: string) => void;
  /** Click-to-place/drag tool or plane selection changed. */
  onDrawChange?: (tool: SketchDrawTool, planeId: string) => void;
  /** Reference-image underlay actions. */
  onUnderlayLoad?: () => void;
  onUnderlayClear?: () => void;
  onUnderlayChange?: () => void;
}

const STATUS_TEXT: Record<number, string> = {
  0: "solved",
  1: "converged",
  2: "failed to converge",
  3: "invalid",
};

export class SketchPanel {
  private readonly body: HTMLElement;
  private readonly solveButton: HTMLButtonElement | null;
  private readonly trimButton: HTMLButtonElement | null;
  private readonly extendButton: HTMLButtonElement | null;
  private readonly dimensionButton: HTMLButtonElement | null;
  private readonly dimensionValue: HTMLInputElement | null;
  private readonly dimensionVariable: HTMLInputElement | null;
  private readonly endSelect: HTMLSelectElement | null;
  private readonly drawToolSelect: HTMLSelectElement | null;
  private readonly planeSelect: HTMLSelectElement | null;
  private readonly drawRow: HTMLElement | null;
  private readonly faceRow: HTMLElement | null;
  private readonly faceButton: HTMLButtonElement | null;
  private readonly edgeButton: HTMLButtonElement | null;
  private readonly underlayRow: HTMLElement | null;
  private readonly underlayLoad: HTMLButtonElement | null;
  private readonly underlayClear: HTMLButtonElement | null;
  private readonly underlayWidth: HTMLInputElement | null;
  private readonly underlayU: HTMLInputElement | null;
  private readonly underlayV: HTMLInputElement | null;
  private readonly underlayOpacity: HTMLInputElement | null;
  private readonly underlayStatus: HTMLElement | null;
  private readonly dimRow: HTMLElement | null;
  private readonly cornerMode: HTMLSelectElement | null;
  private readonly cornerSize: HTMLInputElement | null;
  private readonly cornerButton: HTMLButtonElement | null;
  private busy = false;
  private hasConstraints = false;
  private hasCurves = false;
  private canDraw = false;
  private underlayLoaded = false;

  constructor(private readonly panel: HTMLElement, private readonly cb: SketchPanelCallbacks) {
    this.body = panel.querySelector("#sketch-body")!;
    this.solveButton = panel.querySelector("#sketch-solve");
    this.trimButton = panel.querySelector("#sketch-trim");
    this.extendButton = panel.querySelector("#sketch-extend");
    this.dimensionButton = panel.querySelector("#sketch-dimension");
    this.dimensionValue = panel.querySelector("#sketch-dim-value");
    this.dimensionVariable = panel.querySelector("#sketch-dim-variable");
    this.endSelect = panel.querySelector("#sketch-end");
    this.drawToolSelect = panel.querySelector("#sketch-draw-tool");
    this.planeSelect = panel.querySelector("#sketch-plane");
    this.drawRow = panel.querySelector("#sketch-draw-row");
    this.faceRow = panel.querySelector("#sketch-face-row");
    this.faceButton = panel.querySelector("#sketch-face");
    this.edgeButton = panel.querySelector("#sketch-edge");
    this.underlayRow = panel.querySelector("#sketch-underlay-row");
    this.underlayLoad = panel.querySelector("#sketch-underlay-load");
    this.underlayClear = panel.querySelector("#sketch-underlay-clear");
    this.underlayWidth = panel.querySelector("#sketch-underlay-width");
    this.underlayU = panel.querySelector("#sketch-underlay-u");
    this.underlayV = panel.querySelector("#sketch-underlay-v");
    this.underlayOpacity = panel.querySelector("#sketch-underlay-opacity");
    this.underlayStatus = panel.querySelector("#sketch-underlay-status");
    this.dimRow = panel.querySelector("#sketch-dim-row");
    this.cornerMode = panel.querySelector("#sketch-corner-mode");
    this.cornerSize = panel.querySelector("#sketch-corner-size");
    this.cornerButton = panel.querySelector("#sketch-corner-apply");
    this.solveButton?.addEventListener("click", () => cb.onSolve());
    this.faceButton?.addEventListener("click", () => cb.onFromFace?.(panel.querySelector<HTMLInputElement>("#sketch-face-dims")?.checked !== false));
    this.edgeButton?.addEventListener("click", () => cb.onUseEdge?.(this.planeId()));
    this.drawToolSelect?.addEventListener("change", () => cb.onDrawChange?.(this.drawTool(), this.planeId()));
    this.planeSelect?.addEventListener("change", () => cb.onDrawChange?.(this.drawTool(), this.planeId()));
    this.underlayLoad?.addEventListener("click", () => cb.onUnderlayLoad?.());
    this.underlayClear?.addEventListener("click", () => cb.onUnderlayClear?.());
    for (const input of [this.underlayWidth, this.underlayU, this.underlayV, this.underlayOpacity]) {
      input?.addEventListener("change", () => cb.onUnderlayChange?.());
      input?.addEventListener("input", () => cb.onUnderlayChange?.());
      input?.addEventListener("keydown", (e) => e.stopPropagation());
    }
    const chosenEnd = (): "start" | "end" => (this.endSelect?.value === "end" ? "end" : "start");
    this.trimButton?.addEventListener("click", () => cb.onTrim(chosenEnd()));
    this.extendButton?.addEventListener("click", () => cb.onExtend(chosenEnd()));
    this.dimensionButton?.addEventListener("click", () => {
      cb.onDimension(this.dimensionValue?.value.trim() ?? "", this.dimensionVariable?.value.trim() ?? "");
    });
    for (const input of [this.dimensionValue, this.dimensionVariable]) {
      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.dimensionButton?.click();
        e.stopPropagation();
      });
    }
    this.cornerButton?.addEventListener("click", () => {
      const mode: "fillet" | "chamfer" = this.cornerMode?.value === "chamfer" ? "chamfer" : "fillet";
      cb.onCorner?.(mode, this.cornerSize?.value.trim() ?? "");
    });
    this.cornerSize?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.cornerButton?.click();
      e.stopPropagation();
    });
    this.syncButtons();
  }

  private syncButtons(): void {
    if (this.solveButton) this.solveButton.disabled = this.busy || !this.hasConstraints;
    if (this.faceButton) this.faceButton.disabled = this.busy;
    if (this.edgeButton) this.edgeButton.disabled = this.busy;
    if (this.trimButton) this.trimButton.disabled = this.busy || !this.hasCurves;
    if (this.extendButton) this.extendButton.disabled = this.busy || !this.hasCurves;
    if (this.dimensionButton) this.dimensionButton.disabled = this.busy || !this.hasCurves;
    if (this.endSelect) this.endSelect.disabled = this.busy || !this.hasCurves;
    if (this.cornerMode) this.cornerMode.disabled = this.busy || !this.hasCurves;
    if (this.cornerSize) this.cornerSize.disabled = this.busy || !this.hasCurves;
    if (this.cornerButton) this.cornerButton.disabled = this.busy || !this.hasCurves;
    if (this.underlayClear) this.underlayClear.disabled = this.busy || !this.underlayLoaded;
  }

  drawTool(): SketchDrawTool {
    const v = this.drawToolSelect?.value;
    return v === "drag" || v === "point" || v === "line" || v === "circle" || v === "rectangle" || v === "threePointArc" || v === "arc" || v === "spline" ? v : "none";
  }

  planeId(): string {
    return this.planeSelect?.value || "xy";
  }

  setPlanes(planes: ReadonlyArray<{ id: string; name: string }>): void {
    const sel = this.planeSelect;
    if (!sel) return;
    const current = sel.value || "xy";
    sel.innerHTML = "";
    const world = document.createElement("option");
    world.value = "xy";
    world.textContent = "World XY";
    sel.appendChild(world);
    for (const p of planes) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.name;
      sel.appendChild(o);
    }
    sel.value = [...sel.options].some((o) => o.value === current) ? current : "xy";
  }

  /** Called by main when it cancels a click-to-place/drag gesture (Escape or tool switch). */
  setDrawTool(tool: SketchDrawTool): void {
    if (this.drawToolSelect) this.drawToolSelect.value = tool;
  }

  readUnderlaySettings(): { width: number; offsetU: number; offsetV: number; opacity: number } {
    const num = (el: HTMLInputElement | null, fallback: number): number => {
      if (!el) return fallback;
      const raw = el.value.trim().replace(",", ".");
      const n = Number(raw);
      return Number.isFinite(n) ? n : fallback;
    };
    const width = num(this.underlayWidth, 100);
    const offsetU = num(this.underlayU, 0);
    const offsetV = num(this.underlayV, 0);
    const opacityRaw = num(this.underlayOpacity, 0.5);
    return { width: width > 0 ? width : 100, offsetU, offsetV, opacity: Math.max(0.05, Math.min(1, opacityRaw)) };
  }

  setUnderlayState(state: { loaded: boolean; name?: string; width?: number; loading?: boolean; message?: string; error?: boolean }): void {
    this.underlayLoaded = state.loaded;
    if (state.width !== undefined && this.underlayWidth) this.underlayWidth.value = String(state.width);
    this.syncButtons();
    if (!this.underlayStatus) return;
    if (state.message) {
      this.underlayStatus.textContent = state.message;
      this.underlayStatus.style.color = state.error ? "var(--vscode-errorForeground)" : "";
    } else if (state.loading) {
      this.underlayStatus.textContent = "Choose a reference image…";
      this.underlayStatus.style.color = "";
    } else if (state.loaded) {
      this.underlayStatus.textContent = `Reference: ${state.name ?? "image"} (display-only, session-only)`;
      this.underlayStatus.style.color = "";
    } else {
      this.underlayStatus.textContent = "";
      this.underlayStatus.style.color = "";
    }
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.syncButtons();
  }

  private message(text: string, isError = false): void {
    const p = document.createElement("div");
    p.className = isError ? "printability-message printability-message-error" : "printability-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  private row(title: string, facts: string): void {
    const row = document.createElement("div");
    row.className = "printability-row";
    const t = document.createElement("div");
    t.className = "printability-title";
    t.textContent = title;
    const f = document.createElement("div");
    f.className = "printability-facts";
    f.textContent = facts;
    row.append(t, f);
    this.body.appendChild(row);
  }

  /** Host state: hides when there are neither constraints nor trim/extend-eligible
   * sketch curves; otherwise lists the last solve report (if any), a short
   * trim/extend hint, and every constraint row. */
  setState(
    constraints: Array<{ index: number; description: string }>,
    report: SketchSolveReportView | null,
    skipped: Array<{ index: number; reason: string }>,
    message?: string,
    curves: Array<{ op: number; kind: string }> = [],
    canDraw = false
  ): void {
    this.hasConstraints = constraints.length > 0;
    this.hasCurves = curves.length > 0;
    this.canDraw = canDraw;
    this.panel.hidden = !canDraw && !this.hasConstraints && !this.hasCurves;
    if (this.drawRow) this.drawRow.hidden = !canDraw;
    if (this.faceRow) this.faceRow.hidden = !canDraw;
    if (this.underlayRow) this.underlayRow.hidden = !canDraw;
    if (this.underlayStatus) this.underlayStatus.hidden = !canDraw;
    if (this.dimRow) this.dimRow.hidden = !this.hasCurves;
    this.setBusy(false);
    this.body.innerHTML = "";
    if (this.panel.hidden) return;
    if (message) {
      this.message(message, true);
    } else if (!this.hasConstraints) {
      this.message(`${curves.length} sketch curve(s) — select the target curve first and one or more cutter curves (Line mode), choose Start or End, then Trim or Extend. A clean edit updates the target op's numbers; nothing else changes.`);
    } else if (!report) {
      this.message(`${constraints.length} constraint(s). They are solved again when a variable or an edge they use changes. Solve checks them all now.`);
    } else {
      const dofText = report.dof === null ? "DOF unknown" : report.fullyConstrained ? "fully constrained (DOF 0)" : `DOF ${report.dof}`;
      const conflictText = report.conflicts.length > 0 ? ` · ${report.conflicts.length} conflicting` : "";
      const redundantText = report.redundant.length > 0 ? ` · ${report.redundant.length} redundant` : "";
      this.message(
        `${STATUS_TEXT[report.status] ?? `status ${report.status}`} · ${dofText}${conflictText}${redundantText} · ${report.solveMs} ms — facts; the verdict is yours.`
      );
    }
    if (this.hasCurves) {
      this.message(
        `Trim/Extend: select the target sketch curve first, then 1+ cutter curves (Line mode) and choose Start or End (${curves.length} curve op(s) available). ` +
          "Dimension: select one sketch line (length) / arc or circle (radius), two lines (angle), or a line and an arc or circle (distance), enter a value or expression and optional variable name, then Dimension — it creates/updates that document variable and solves."
      );
    }
    const skippedByIndex = new Map(skipped.map((s) => [s.index, s.reason]));
    for (const c of constraints) {
      let state = "ok";
      if (report?.conflicts.includes(c.index)) state = "CONFLICT";
      else if (report?.redundant.includes(c.index)) state = "redundant";
      else if (report?.partiallyRedundant.includes(c.index)) state = "partially redundant";
      else if (skippedByIndex.has(c.index)) state = "skipped";
      const facts = skippedByIndex.has(c.index) ? `skipped — ${skippedByIndex.get(c.index)}` : state;
      this.row(`${c.index}: ${c.description}`, facts);
    }
  }
}
