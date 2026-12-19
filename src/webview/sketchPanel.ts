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

export interface SketchPanelCallbacks {
  onSolve: () => void;
  onTrim: (end: "start" | "end") => void;
  onExtend: (end: "start" | "end") => void;
  /** Dimension tool: value/expression plus optional variable name from the panel fields. */
  onDimension: (value: string, variable: string) => void;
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
  private busy = false;
  private hasConstraints = false;
  private hasCurves = false;

  constructor(private readonly panel: HTMLElement, private readonly cb: SketchPanelCallbacks) {
    this.body = panel.querySelector("#sketch-body")!;
    this.solveButton = panel.querySelector("#sketch-solve");
    this.trimButton = panel.querySelector("#sketch-trim");
    this.extendButton = panel.querySelector("#sketch-extend");
    this.dimensionButton = panel.querySelector("#sketch-dimension");
    this.dimensionValue = panel.querySelector("#sketch-dim-value");
    this.dimensionVariable = panel.querySelector("#sketch-dim-variable");
    this.endSelect = panel.querySelector("#sketch-end");
    this.solveButton?.addEventListener("click", () => cb.onSolve());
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
    this.syncButtons();
  }

  private syncButtons(): void {
    if (this.solveButton) this.solveButton.disabled = this.busy || !this.hasConstraints;
    if (this.trimButton) this.trimButton.disabled = this.busy || !this.hasCurves;
    if (this.extendButton) this.extendButton.disabled = this.busy || !this.hasCurves;
    if (this.dimensionButton) this.dimensionButton.disabled = this.busy || !this.hasCurves;
    if (this.endSelect) this.endSelect.disabled = this.busy || !this.hasCurves;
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
    curves: Array<{ op: number; kind: string }> = []
  ): void {
    this.hasConstraints = constraints.length > 0;
    this.hasCurves = curves.length > 0;
    this.panel.hidden = !this.hasConstraints && !this.hasCurves;
    this.setBusy(false);
    this.body.innerHTML = "";
    if (this.panel.hidden) return;
    if (message) {
      this.message(message, true);
    } else if (!this.hasConstraints) {
      this.message(`${curves.length} sketch curve(s) — select the target curve first and one or more cutter curves (Line mode), choose Start or End, then Trim or Extend. A clean edit updates the target op's numbers; nothing else changes.`);
    } else if (!report) {
      this.message(`${constraints.length} constraint(s) — click Solve to run PlaneGCS. A clean solve writes the numbers back into the ops.`);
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
          "Dimension: select one sketch line (length) / arc or circle (radius), or two sketch lines (angle), enter a value or expression and optional variable name, then Dimension — it creates/updates that document variable and solves."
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
