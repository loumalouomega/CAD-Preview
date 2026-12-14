/**
 * Sheet-metal panel (roadmap "Sheet-metal flat pattern of an imported
 * part") — the interactive half of `unfold_sheet_metal`. Plain DOM like
 * every sidebar panel; everything shown is a host fact (detected bends,
 * the flat length *for the chosen K* — never presented as a detected
 * truth) plus an inline SVG of the developed outline with bend lines.
 * Rows reuse the printability panel's row/message classes.
 */

export interface SheetFactSet {
  thicknessMm: number;
  bends: Array<{ innerRadiusMm: number; outerRadiusMm: number; angleDeg: number }>;
  flangeCount: number;
  flatLengthMm: number;
  flatWidthMm: number;
}

export interface SheetPanelCallbacks {
  onCheck: (kFactor: number) => void;
  onClear: () => void;
}

const fmt = (n: number) => String(Number(n.toPrecision(4)));

export class SheetMetalPanel {
  private readonly body: HTMLElement;
  private readonly checkButton: HTMLButtonElement | null;
  private readonly kInput: HTMLInputElement | null;

  constructor(private readonly panel: HTMLElement, private readonly cb: SheetPanelCallbacks) {
    this.body = panel.querySelector("#sheet-body")!;
    this.checkButton = panel.querySelector("#sheet-check");
    this.kInput = panel.querySelector("#sheet-k");
    this.checkButton?.addEventListener("click", () => {
      const k = this.parsedK();
      if (k === null) {
        this.renderMessage("K must be a number between 0 and 1 (the bend-allowance factor).", true);
        return;
      }
      cb.onCheck(k);
    });
    panel.querySelector("#sheet-clear")?.addEventListener("click", () => cb.onClear());
  }

  /** The KFactor field as a number in [0, 1], or null when malformed. */
  parsedK(): number | null {
    const raw = this.kInput?.value.trim() ?? "";
    const k = Number(raw);
    return raw !== "" && Number.isFinite(k) && k >= 0 && k <= 1 ? k : null;
  }

  get kFactor(): number {
    return this.parsedK() ?? 0.5;
  }

  /** B-rep sources only — mesh sources have no analytic bends. */
  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.setBusy(false);
    if (eligible) this.renderMessage("Click Check to detect the bends and develop the flat pattern at your K-factor.");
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

  render(facts: SheetFactSet, kFactor: number, outline: Array<[number, number]>, bendLines: Array<[[number, number], [number, number]]>): void {
    this.body.innerHTML = "";
    const head = document.createElement("div");
    head.className = "printability-message";
    head.textContent =
      `${facts.flangeCount} flanges · ${facts.bends.length} bend${facts.bends.length === 1 ? "" : "s"} · wall ${fmt(facts.thicknessMm)} mm` +
      ` — flat ${fmt(facts.flatLengthMm)} × ${fmt(facts.flatWidthMm)} mm at K=${fmt(kFactor)} (the length is exact for this K).`;
    this.body.appendChild(head);
    facts.bends.forEach((b, i) => {
      const row = document.createElement("div");
      row.className = "printability-row";
      const t = document.createElement("div");
      t.className = "printability-title";
      t.textContent = `Bend ${i + 1}`;
      const f = document.createElement("div");
      f.className = "printability-facts";
      f.textContent = `inner r${fmt(b.innerRadiusMm)} · outer r${fmt(b.outerRadiusMm)} · ${fmt(b.angleDeg)}°`;
      row.append(t, f);
      this.body.appendChild(row);
    });
    if (outline.length >= 3) {
      const w = facts.flatLengthMm;
      const h = facts.flatWidthMm;
      const pts = outline.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(" ");
      const lines = bendLines
        .map(([a, b]) => `<line x1="${fmt(a[0])}" y1="${fmt(a[1])}" x2="${fmt(b[0])}" y2="${fmt(b[1])}" stroke="currentColor" stroke-width="${fmt(Math.max(w, h) * 0.004)}" stroke-dasharray="${fmt(Math.max(w, h) * 0.02)} ${fmt(Math.max(w, h) * 0.012)}"/>`)
        .join("");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${fmt(w)} ${fmt(h)}`);
      svg.setAttribute("class", "sheet-outline-svg");
      svg.innerHTML =
        `<polygon points="${pts}" fill="none" stroke="currentColor" stroke-width="${fmt(Math.max(w, h) * 0.004)}"/>${lines}`;
      this.body.appendChild(svg);
    }
  }
}
