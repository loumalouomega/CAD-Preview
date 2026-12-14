/**
 * Curvature panel (roadmap "Curvature, minimum radius and isocurve
 * overlays") — the interactive half of `check_curvature`. Plain DOM like
 * every sidebar panel; everything shown is a host fact (per-face minimum
 * radius over defined samples; undefined samples are counted, and signs
 * follow each surface's own orientation — no verdicts). Rows reuse the
 * printability panel's row/message classes.
 */

export type CurvatureField = "gaussian" | "mean" | "max" | "min";

export interface CurvatureFaceFact {
  faceId: string;
  minRadiusMm: number | null;
  samples: number;
  undefinedSamples: number;
}

export interface CurvaturePanelCallbacks {
  onCheck: () => void;
  onClear: () => void;
  onFieldChange: (field: CurvatureField) => void;
  onIsoToggle: (on: boolean) => void;
  /** Hover a listed face to highlight it (null = restore). */
  onHighlight: (faceId: string | null) => void;
}

const fmt = (n: number) => String(Number(n.toPrecision(3)));

export class CurvaturePanel {
  private readonly body: HTMLElement;
  private readonly checkButton: HTMLButtonElement | null;
  private readonly fieldSelect: HTMLSelectElement | null;
  private readonly isoBox: HTMLInputElement | null;

  constructor(private readonly panel: HTMLElement, private readonly cb: CurvaturePanelCallbacks) {
    this.body = panel.querySelector("#curvature-body")!;
    this.checkButton = panel.querySelector("#curvature-check");
    this.fieldSelect = panel.querySelector("#curvature-field");
    this.isoBox = panel.querySelector("#curvature-iso");
    this.checkButton?.addEventListener("click", () => cb.onCheck());
    panel.querySelector("#curvature-clear")?.addEventListener("click", () => cb.onClear());
    this.fieldSelect?.addEventListener("change", () => {
      cb.onFieldChange((this.fieldSelect?.value as CurvatureField | undefined) ?? "gaussian");
    });
    this.isoBox?.addEventListener("change", () => cb.onIsoToggle(this.isoBox?.checked === true));
  }

  get field(): CurvatureField {
    return (this.fieldSelect?.value as CurvatureField | undefined) ?? "gaussian";
  }

  get isoOn(): boolean {
    return this.isoBox?.checked === true;
  }

  /** B-rep sources only — mesh sources have no analytic surfaces. */
  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.setBusy(false);
    if (eligible) this.renderMessage("Click Check for per-face curvature facts and the colour overlay. Signs follow each surface's own orientation.");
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

  private row(title: string, facts: string, faceId?: string): void {
    const row = document.createElement("div");
    row.className = "printability-row";
    const t = document.createElement("div");
    t.className = "printability-title";
    t.textContent = title;
    const f = document.createElement("div");
    f.className = "printability-facts";
    f.textContent = facts;
    row.append(t, f);
    if (faceId && /^face-\d+$/.test(faceId)) {
      row.addEventListener("mouseenter", () => this.cb.onHighlight(faceId));
      row.addEventListener("mouseleave", () => this.cb.onHighlight(null));
    }
    this.body.appendChild(row);
  }

  render(faces: CurvatureFaceFact[]): void {
    this.body.innerHTML = "";
    if (faces.length === 0) {
      this.renderMessage("No faces to measure.");
      return;
    }
    const defined = faces.filter((f) => f.minRadiusMm !== null);
    const undefinedTotal = faces.reduce((a, f) => a + f.undefinedSamples, 0);
    const head = document.createElement("div");
    head.className = "printability-message";
    head.textContent =
      `${faces.length} faces · ${defined.length} with a defined minimum radius` +
      (undefinedTotal > 0 ? ` · ${undefinedTotal} undefined sample(s) (poles/seams, shown uncoloured)` : "") +
      " — facts; radius is the smallest |1/κ| over defined samples.";
    this.body.appendChild(head);
    const sorted = [...faces].sort((a, b) => {
      if (a.minRadiusMm === null && b.minRadiusMm === null) return 0;
      if (a.minRadiusMm === null) return 1;
      if (b.minRadiusMm === null) return -1;
      return a.minRadiusMm - b.minRadiusMm;
    });
    for (const f of sorted) {
      const radius = f.minRadiusMm !== null ? `${fmt(f.minRadiusMm)} mm` : "— (planar)";
      const undef = f.undefinedSamples > 0 ? ` · ${f.undefinedSamples} undefined` : "";
      this.row(f.faceId, `min radius ${radius} · ${f.samples} samples${undef}`, f.faceId);
    }
  }
}
