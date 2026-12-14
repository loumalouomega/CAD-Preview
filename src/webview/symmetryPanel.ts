/**
 * Symmetry panel (roadmap "Symmetry detection and cut") — the interactive
 * half of `find_symmetry`. Plain DOM like every sidebar panel; everything
 * shown is a host fact (per-plane common-volume ratio) and the Cut button
 * appears only on planes whose ratio is exact (≥ 0.999), applying the
 * shipped `splitByPlane` op on all volumes.
 */

export interface SymmetryPlaneFact {
  normal: [number, number, number];
  point: [number, number, number];
  commonRatio: number;
}

export interface SymmetryPanelCallbacks {
  onCheck: () => void;
  onClear: () => void;
  onCutHalf: (point: [number, number, number], normal: [number, number, number]) => void;
}

const fmt = (n: number) => String(Number(n.toPrecision(4)));

/** A plane counts as an exact symmetry for the Cut offer at this ratio (facts from below are still shown). */
export const SYMMETRY_CUT_RATIO = 0.999;

export class SymmetryPanel {
  private readonly body: HTMLElement;
  private readonly checkButton: HTMLButtonElement | null;

  constructor(private readonly panel: HTMLElement, private readonly cb: SymmetryPanelCallbacks) {
    this.body = panel.querySelector("#symmetry-body")!;
    this.checkButton = panel.querySelector("#symmetry-check");
    this.checkButton?.addEventListener("click", () => cb.onCheck());
    panel.querySelector("#symmetry-clear")?.addEventListener("click", () => cb.onClear());
  }

  /** B-rep sources only — mesh sources use the mesh-side find_symmetry_plane tool. */
  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.setBusy(false);
    if (eligible) this.renderMessage("Click Check to test the three principal planes through the centre of mass.");
  }

  setBusy(busy: boolean): void {
    if (this.checkButton) this.checkButton.disabled = busy;
  }

  renderMessage(text: string, isError = false): void {
    this.body.innerHTML = "";
    const p = document.createElement("div");
    p.className = isError ? "printability-message printability-message-error" : "printability-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  render(planes: SymmetryPlaneFact[], volumeMm3: number): void {
    this.body.innerHTML = "";
    const head = document.createElement("div");
    head.className = "printability-message";
    const exact = planes.filter((p) => p.commonRatio >= SYMMETRY_CUT_RATIO).length;
    head.textContent =
      `${planes.length} principal planes · volume ${fmt(volumeMm3)} mm³ · ${exact} exact ` +
      `(ratio 1 = the reflection reproduces the solid). Facts — the verdict is yours.`;
    this.body.appendChild(head);
    planes.forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "printability-row";
      const t = document.createElement("div");
      t.className = "printability-title";
      t.textContent = `Plane ${i + 1}: n (${p.normal.map(fmt).join(", ")})`;
      const f = document.createElement("div");
      f.className = "printability-facts";
      f.textContent = `common-volume ratio ${fmt(p.commonRatio)}${p.commonRatio >= SYMMETRY_CUT_RATIO ? " — exact symmetry" : ""}`;
      row.append(t, f);
      if (p.commonRatio >= SYMMETRY_CUT_RATIO) {
        const cut = document.createElement("button");
        cut.className = "compose-apply symmetry-cut";
        cut.textContent = "Cut to half";
        cut.title = "Split the model on this plane and keep the positive side (the other half is the mirror)";
        cut.addEventListener("click", () => this.cb.onCutHalf(p.point, p.normal));
        row.appendChild(cut);
      }
      this.body.appendChild(row);
    });
  }
}
