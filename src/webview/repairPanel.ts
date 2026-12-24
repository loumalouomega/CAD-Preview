/**
 * The Repair Mesh panel: the first thing a mesh source shows in the sidebar.
 *
 * It diagnoses the open mesh on its own (meshio++ 22 `diagnose`), shows the
 * verdict and the defects with counts, lets a click on a defect row mark where
 * those defects are in the 3D view, and offers one primary action — **Repair
 * automatically…** — that runs meshio++'s repair ladder and saves a NEW STL
 * (the open file is never touched). The less common choices sit behind
 * "Options"; the fTetWild rebuild stays in Mesh Health as the last resort.
 *
 * Plain DOM, no `three`, nothing at module scope (this project's vitest has no
 * jsdom): the host round trip and the 3D markers belong to `main.ts`.
 */
import type { MeshDiagnosis, MeshDefectRow, MeshRepairResult } from "../meshRepairService";
import type { MeshRepairOptions } from "../meshRepairOptions";

type RepairSummary = Omit<MeshRepairResult, "stlBytes"> & { savedTo: string };

export interface RepairPanelCallbacks {
  onDiagnose: () => void;
  onRepair: (options: MeshRepairOptions) => void;
  /** Mark where these defects are (flat xyz triples), or clear with `null`. */
  onHighlight: (markers: number[] | null) => void;
}

/** What a defect row says, and what it means. Short, plain words. */
export const DEFECT_LABELS: Record<MeshDefectRow["kind"], { label: string; hint: string }> = {
  holes: { label: "Holes", hint: "Open boundary loops: the surface is not closed there" },
  nonManifoldEdges: { label: "Non-manifold edges", hint: "Edges shared by more than two faces" },
  nonManifoldVertices: { label: "Non-manifold vertices", hint: "Points where several surface fans meet" },
  inconsistentEdges: { label: "Flipped faces", hint: "Neighbouring faces wound in opposite directions" },
  degenerateFaces: { label: "Degenerate faces", hint: "Zero-area, needle and cap triangles" },
  duplicateFaces: { label: "Duplicate faces", hint: "The same triangle present more than once" },
  selfIntersections: { label: "Self-intersections", hint: "Pairs of faces that cut through each other" },
  insideOutComponents: { label: "Inside-out pieces", hint: "Closed pieces whose normals point inward" },
};

/** The one-line verdict, never colour alone: an icon-like prefix and words. */
export function verdictText(d: Pick<MeshDiagnosis, "verdict" | "watertight">): { text: string; tone: "ok" | "warn" | "bad" } {
  if (d.verdict === "clean") return { text: d.watertight ? "✓ Clean — watertight, nothing to repair" : "✓ Clean — no defects found", tone: "ok" };
  if (d.verdict === "repairable") return { text: "⚠ Needs repair — the automatic repair can fix this", tone: "warn" };
  return { text: "✕ Defective — automatic repair may leave some defects", tone: "bad" };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class RepairPanel {
  private readonly panel: HTMLElement;
  private readonly body: HTMLElement;
  private readonly recheck: HTMLButtonElement | null;
  private diagnosis: MeshDiagnosis | null = null;
  private busy = false;
  private activeKind: MeshDefectRow["kind"] | null = null;
  private lastRepair: RepairSummary | null = null;
  private status: { text: string; error: boolean } | null = null;
  // Options live in the panel, not in the DOM it re-renders, so a re-render keeps them.
  private options: MeshRepairOptions = {};

  constructor(panel: HTMLElement, private readonly cb: RepairPanelCallbacks) {
    this.panel = panel;
    this.body = panel.querySelector("#repair-body")!;
    this.recheck = panel.querySelector("#repair-recheck");
    this.recheck?.addEventListener("click", () => this.cb.onDiagnose());
  }

  /** Shown only for a source the host can read triangles from. */
  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.diagnosis = null;
    this.lastRepair = null;
    this.status = null;
    this.busy = false;
    this.activeKind = null;
    this.cb.onHighlight(null);
    if (eligible) this.renderMessage("Checking the mesh…");
  }

  get visible(): boolean {
    return !this.panel.hidden;
  }

  renderMessage(text: string, isError = false): void {
    this.diagnosis = null;
    this.body.replaceChildren(el("div", isError ? "mesh-health-message mesh-health-message-error" : "mesh-health-message", text));
    if (this.recheck) this.recheck.disabled = false;
  }

  renderDiagnosis(d: MeshDiagnosis): void {
    this.diagnosis = d;
    this.activeKind = null;
    this.cb.onHighlight(null);
    this.render();
  }

  setBusy(busy: boolean, text?: string): void {
    this.busy = busy;
    if (text) this.status = { text, error: false };
    this.render();
  }

  renderRepairResult(r: RepairSummary): void {
    this.busy = false;
    this.lastRepair = r;
    this.diagnosis = r.before;
    this.status = null;
    this.activeKind = null;
    this.cb.onHighlight(null);
    this.render();
  }

  renderRepairFailure(message: string): void {
    this.busy = false;
    this.status = { text: message, error: true };
    this.render();
  }

  /** A dismissed save dialog: back to where we were, no message. */
  renderRepairCancelled(): void {
    this.busy = false;
    this.status = null;
    this.render();
  }

  private render(): void {
    const d = this.diagnosis;
    if (!d) return;
    if (this.recheck) this.recheck.disabled = this.busy;
    const root = document.createDocumentFragment();

    const verdict = verdictText(d);
    const chip = el("div", "repair-verdict", verdict.text);
    chip.classList.add("repair-verdict-" + verdict.tone);
    chip.setAttribute("role", "status");
    root.appendChild(chip);

    root.appendChild(el("div", "mesh-health-message", `${d.numTriangles.toLocaleString()} triangles · ${d.numComponents} pieces`));

    if (d.defects.length > 0) {
      const list = el("div", "repair-defects");
      list.setAttribute("role", "list");
      for (const row of d.defects) list.appendChild(this.defectRow(row));
      root.appendChild(list);
      if (d.defects.some((x) => x.markers.length > 0)) {
        root.appendChild(el("div", "repair-hint", "Select a row to mark where it is in the 3D view."));
      }
    }

    const repair = el("button", "panel-primary-btn repair-main");
    repair.id = "repair-run";
    repair.type = "button";
    repair.textContent = this.busy ? "Repairing…" : "Repair automatically…";
    repair.disabled = this.busy || d.verdict === "clean";
    repair.title =
      d.verdict === "clean"
        ? "Nothing to repair: this mesh has no defects"
        : "Fix the defects above with meshio++'s repair ladder and save the result as a NEW STL. The mesh you have open is not changed";
    repair.addEventListener("click", () => this.cb.onRepair({ ...this.options }));
    root.appendChild(repair);

    root.appendChild(this.optionsFold());

    if (this.status) {
      const s = el("div", this.status.error ? "mesh-health-message mesh-health-message-error" : "mesh-health-message", this.status.text);
      s.setAttribute("role", this.status.error ? "alert" : "status");
      root.appendChild(s);
    }
    if (this.lastRepair) root.appendChild(this.resultBlock(this.lastRepair));
    this.body.replaceChildren(root);
  }

  private defectRow(row: MeshDefectRow): HTMLElement {
    const info = DEFECT_LABELS[row.kind];
    const canMark = row.markers.length > 0;
    const b = el("button", "repair-defect");
    b.type = "button";
    b.setAttribute("role", "listitem");
    b.title = info.hint;
    b.setAttribute("aria-pressed", this.activeKind === row.kind ? "true" : "false");
    b.disabled = !canMark;
    b.append(el("span", "mesh-health-label", info.label), el("span", "mesh-health-value", row.count.toLocaleString()));
    b.addEventListener("click", () => {
      this.activeKind = this.activeKind === row.kind ? null : row.kind;
      this.cb.onHighlight(this.activeKind ? row.markers : null);
      this.render();
    });
    return b;
  }

  private optionsFold(): HTMLElement {
    const fold = el("details", "repair-options");
    fold.append(el("summary", undefined, "Options"));
    const check = (key: "closeLargeHoles" | "resolveSelfIntersections" | "removeIslands", label: string, hint: string): HTMLElement => {
      const l = el("label", "repair-option");
      l.title = hint;
      const i = el("input");
      i.type = "checkbox";
      i.checked = this.options[key] === true;
      i.addEventListener("change", () => { this.options[key] = i.checked; });
      l.append(i, document.createTextNode(` ${label}`));
      return l;
    };
    const select = <T extends string>(key: "fillStyle" | "fallback", label: string, hint: string, choices: [T, string][], def: T): HTMLElement => {
      const l = el("label", "repair-option");
      l.title = hint;
      const s = el("select");
      for (const [v, t] of choices) {
        const o = el("option", undefined, t);
        o.value = v;
        s.appendChild(o);
      }
      s.value = (this.options[key] as T | undefined) ?? def;
      s.addEventListener("change", () => { (this.options as Record<string, string>)[key] = s.value; });
      l.append(document.createTextNode(`${label} `), s);
      return l;
    };
    fold.append(
      check("closeLargeHoles", "Close large holes", "Also close holes wider than a tenth of the model size (default: those stay open)"),
      check("resolveSelfIntersections", "Split self-intersections", "Cut faces that pass through each other (slower)"),
      check("removeIslands", "Remove small floating pieces", "Drop tiny disconnected pieces"),
      select("fillStyle", "Fill holes", "Shape of the patch that closes a hole", [["curved", "curved"], ["flat", "flat"], ["fan", "fan"]], "curved"),
      select(
        "fallback",
        "If defects remain",
        "Wrapping rebuilds the bad places (or the whole surface) on a lattice, which can change the geometry",
        [["none", "leave them"], ["local", "wrap the bad places"], ["full", "wrap the whole surface"]],
        "none"
      )
    );
    return fold;
  }

  private resultBlock(r: RepairSummary): HTMLElement {
    const box = el("div", "repair-result");
    const after = verdictText(r.after);
    const head = el("div", "repair-verdict");
    head.classList.add("repair-verdict-" + (r.fullyRepaired ? "ok" : after.tone === "ok" ? "warn" : after.tone));
    head.textContent = r.fullyRepaired ? "✓ Repaired — the saved mesh checks clean" : `⚠ Saved, but ${r.after.defects.reduce((n, x) => n + x.count, 0)} defect(s) remain`;
    head.setAttribute("role", "status");
    box.appendChild(head);
    box.appendChild(el("div", "mesh-health-message", `Saved to ${r.savedTo}`));
    for (const dd of r.after.defects) {
      const row = el("div", "mesh-health-row");
      row.append(el("span", "mesh-health-label", "Remaining: " + DEFECT_LABELS[dd.kind].label), el("span", "mesh-health-value", dd.count.toLocaleString()));
      box.appendChild(row);
    }
    const done = r.steps.filter((s) => s.detail !== "nothing to do");
    const fold = el("details", "repair-options");
    fold.append(el("summary", undefined, "What it did"));
    for (const s of done) fold.appendChild(el("div", "mesh-health-message", `${s.step.replace(/_/g, " ")}: ${s.detail}`));
    for (const w of r.warnings) fold.appendChild(el("div", "mesh-health-message mesh-health-message-error", w));
    box.appendChild(fold);
    return box;
  }
}
