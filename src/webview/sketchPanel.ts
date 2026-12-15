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

  constructor(private readonly panel: HTMLElement, private readonly cb: SketchPanelCallbacks) {
    this.body = panel.querySelector("#sketch-body")!;
    this.solveButton = panel.querySelector("#sketch-solve");
    this.solveButton?.addEventListener("click", () => cb.onSolve());
  }

  setBusy(busy: boolean): void {
    if (this.solveButton) this.solveButton.disabled = busy;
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

  /** Host state: empty list hides the panel; otherwise list + last report. */
  setState(
    constraints: Array<{ index: number; description: string }>,
    report: SketchSolveReportView | null,
    skipped: Array<{ index: number; reason: string }>,
    message?: string
  ): void {
    this.panel.hidden = constraints.length === 0;
    this.setBusy(false);
    this.body.innerHTML = "";
    if (constraints.length === 0) return;
    if (message) {
      this.message(message, true);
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
