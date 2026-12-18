import type { InterfaceKind } from "../interfaces";

export interface ClashPanelCallbacks {
  /** `minClearance` is in mm (the panel's field is labelled so) or `undefined`
   * when the field is empty. */
  onCheck: (partA: string, partB: string, minClearance: number | undefined) => void;
  onCheckAll: (minClearance: number | undefined) => void;
  onFindInterfaces: (tolerance: number) => void;
  onCreateInterfaceParts: (pair: InterfacePairDisplay) => void;
}

/** Parses the clearance field. Empty ⇒ `undefined` (overlap-only, exactly the
 * pre-clearance behaviour); anything that is not a finite number ≥ 0 ⇒ `null`
 * so the caller can refuse with guidance instead of silently dropping it. */
export function parseClearanceInput(text: string): number | undefined | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** One pair result with volumes already converted to the display unit (main.ts
 * rescales via `units.ts`, the same split `MassPropertiesPanel` uses — this
 * class never converts, it only labels). */
export interface ClashPairDisplay {
  partA: string;
  partB: string;
  hasOverlap: boolean;
  /** Converted overlap volume; `null` (rendered as "—") when no overlap. */
  overlapVolume: number | null;
  /** True when the AABB pre-filter decided without paying for a boolean. */
  screenedByBbox?: boolean;
  /** True when the pair was left unevaluated by a work budget — explicitly
   * NOT clash-free. Rendered as "not checked", never as "no overlap". */
  unchecked?: boolean;
  /** Near-miss facts (converted to the display unit), present only when a
   * clearance threshold was asked for and the pair does not overlap. */
  clearance?: number;
  /** `clearance <= the threshold`; `false` without a `clearance` means the
   * pre-filter proved the pair is farther apart than the threshold. */
  withinClearance?: boolean;
  unresolvedA: string[];
  unresolvedB: string[];
}

export type ClashAllDisplay = ClashPairDisplay[];

/** One classified contact/interface pair, lengths/areas already converted to
 * the display unit by main.ts (same split as ClashPairDisplay). */
export interface InterfacePairDisplay {
  partA: string;
  partB: string;
  faceA: string;
  faceB: string;
  gap: number;
  kind: InterfaceKind;
  contactArea: number | null;
  normalDot: number | null;
}

export function parseInterfaceToleranceInput(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e6)) return n.toExponential(3);
  return String(Number(n.toPrecision(6)));
}

/**
 * Clash (interference) sidebar section — the interactive counterpart of the
 * MCP-only `check_interference` / `check_interference_all` tools (roadmap
 * Tier 1 "Clash panel"). Two Part dropdowns for a pairwise check plus a
 * Check-all button over every Part with volumes; results render as text rows
 * (overlap Y/N, volume, AABB-screened badge, unresolved-id notes). B-rep
 * sources only — like `meshHealthPanel`, the section hides itself otherwise.
 * Display-only, session-only: nothing here is persisted, and results clear on
 * every model rebuild (ids may have been renumbered).
 */
export class ClashPanel {
  private readonly panel: HTMLElement;
  private readonly results: HTMLElement;
  private readonly interfaces: HTMLElement;
  private readonly selectA: HTMLSelectElement;
  private readonly selectB: HTMLSelectElement;
  private readonly checkBtn: HTMLButtonElement;
  private readonly checkAllBtn: HTMLButtonElement;
  private readonly clearanceInput: HTMLInputElement;
  private readonly interfaceToleranceInput: HTMLInputElement | null;
  private readonly findInterfacesBtn: HTMLButtonElement | null;
  private readonly onCreateInterfaceParts: (pair: InterfacePairDisplay) => void;

  constructor(panel: HTMLElement, cb: ClashPanelCallbacks) {
    this.panel = panel;
    this.onCreateInterfaceParts = cb.onCreateInterfaceParts;
    this.results = panel.querySelector("#clash-results")!;
    this.interfaces = panel.querySelector("#clash-interfaces")!;
    this.selectA = panel.querySelector("#clash-a")!;
    this.selectB = panel.querySelector("#clash-b")!;
    this.checkBtn = panel.querySelector("#clash-check")!;
    this.checkAllBtn = panel.querySelector("#clash-check-all")!;
    this.clearanceInput = panel.querySelector("#clash-clearance")!;
    this.interfaceToleranceInput = panel.querySelector("#clash-interface-tolerance");
    this.findInterfacesBtn = panel.querySelector("#clash-find-interfaces");
    this.findInterfacesBtn?.addEventListener("click", () => {
      const tolerance = parseInterfaceToleranceInput(this.interfaceToleranceInput?.value ?? "");
      if (tolerance === null) {
        this.renderInterfacesMessage("Interface tolerance must be a number ≥ 0 (mm).", true);
        return;
      }
      cb.onFindInterfaces(tolerance);
    });
    // A bad clearance is refused with guidance, never sent and never ignored
    // (ignoring it would silently turn a near-miss check into an overlap-only one).
    const clearance = (): number | undefined | null => {
      const parsed = parseClearanceInput(this.clearanceInput.value);
      if (parsed === null) this.renderMessage("Clearance must be a number ≥ 0 (mm), or empty for overlap only.", true);
      return parsed;
    };
    this.checkBtn.addEventListener("click", () => {
      if (!this.selectA.value || !this.selectB.value) return;
      const c = clearance();
      if (c !== null) cb.onCheck(this.selectA.value, this.selectB.value, c);
    });
    this.checkAllBtn.addEventListener("click", () => {
      const c = clearance();
      if (c !== null) cb.onCheckAll(c);
    });
    for (const sel of [this.selectA, this.selectB]) {
      sel.addEventListener("change", () => this.reflectCheckEnabled());
    }
  }

  /** Shows the section only for B-rep sources (same `hidden`-attribute gate
   * `meshHealthPanel` uses — needs the `#clash-panel[hidden]` CSS override). */
  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
  }

  /** Repopulates both operand dropdowns, preserving each selection while it
   * still names a Part. Mirrors `meshingPanel.renderParts`. */
  renderParts(names: string[]): void {
    for (const [sel, keep] of [
      [this.selectA, this.selectA.value],
      [this.selectB, this.selectB.value],
    ] as const) {
      sel.innerHTML = "";
      for (const name of names) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      }
      if (names.includes(keep)) sel.value = keep;
    }
    // Default to the first two distinct Parts so Check works immediately.
    if (names.length >= 2 && this.selectA.value === this.selectB.value) {
      this.selectB.value = names.find((n) => n !== this.selectA.value) ?? names[1];
    }
    this.reflectCheckEnabled();
  }

  private reflectCheckEnabled(): void {
    const ok = this.selectA.options.length >= 2 && this.selectB.value !== "";
    this.checkBtn.disabled = !ok;
  }

  /** Disables both buttons while a host round trip is in flight. */
  setBusy(busy: boolean): void {
    this.checkBtn.disabled = busy || this.selectA.options.length < 2;
    this.checkAllBtn.disabled = busy;
    if (this.findInterfacesBtn) this.findInterfacesBtn.disabled = busy;
  }

  /** Shows a plain status line — "Checking…", guidance, or an error. */
  renderMessage(text: string, isError = false): void {
    this.results.innerHTML = "";
    if (text === "") return;
    const p = document.createElement("div");
    p.className = isError ? "mass-message mass-message-error" : "mass-message";
    p.textContent = text;
    this.results.appendChild(p);
  }

  /** Clears results without a message (model rebuild — ids may be stale). */
  clear(): void {
    this.results.innerHTML = "";
    this.interfaces.innerHTML = "";
  }

  renderInterfacesMessage(text: string, isError = false): void {
    this.interfaces.innerHTML = "";
    if (text === "") return;
    const p = document.createElement("div");
    p.className = isError ? "mass-message mass-message-error" : "mass-message";
    p.textContent = text;
    this.interfaces.appendChild(p);
  }

  /** Renders the classified Interfaces table below the clash results.
   * `counts`/`summary` are facts; each row has a "Create Parts" action. */
  renderInterfaces(
    pairs: InterfacePairDisplay[],
    summary: {
      tolerance: number;
      counts: Record<InterfaceKind, number>;
      ignoredNonOpposing: number;
      testedFacePairs: number;
      truncated: boolean;
    },
    unitLabel?: string
  ): void {
    this.interfaces.innerHTML = "";
    const lengthSuffix = unitLabel ? ` ${unitLabel}` : "";
    const areaSuffix = unitLabel ? ` ${unitLabel}²` : "";
    const head = document.createElement("div");
    head.className = "mass-message clash-interface-summary";
    head.textContent =
      `Interfaces ≤ ${formatNum(summary.tolerance)}${lengthSuffix}: ` +
      `${summary.counts["coincident-area"]} area · ${summary.counts.line} line · ` +
      `${summary.counts["point-graze"]} point graze · ${summary.counts.near} near` +
      ` (${summary.testedFacePairs} face pair(s) tested, ${summary.ignoredNonOpposing} non-opposing ignored${summary.truncated ? ", PARTIAL" : ""})`;
    this.interfaces.appendChild(head);
    if (pairs.length === 0) {
      this.renderInterfacesMessage("No interfaces within tolerance.");
      this.interfaces.insertBefore(head, this.interfaces.firstChild);
      return;
    }
    for (const pair of pairs) {
      const row = document.createElement("div");
      row.className = "mass-row clash-interface-row";
      row.dataset.kind = pair.kind;
      row.dataset.partA = pair.partA;
      row.dataset.partB = pair.partB;
      const label = document.createElement("span");
      label.className = "mass-label";
      label.textContent = `${pair.partA} × ${pair.partB} · ${pair.faceA} ↔ ${pair.faceB}`;
      const value = document.createElement("span");
      value.className = "mass-value";
      value.textContent =
        `${pair.kind} · gap ${formatNum(pair.gap)}${lengthSuffix}` +
        (pair.kind === "coincident-area" && pair.contactArea != null ? ` · area ${formatNum(pair.contactArea)}${areaSuffix}` : "");
      const create = document.createElement("button");
      create.className = "clash-interface-create";
      create.textContent = "Create Parts";
      create.title = `Create contact-primary/contact-secondary Parts on ${pair.faceA} and ${pair.faceB}`;
      create.addEventListener("click", () => {
        create.disabled = true;
        create.textContent = "Parts created";
        this.onCreateInterfaceParts(pair);
      });
      row.append(label, value, create);
      this.interfaces.appendChild(row);
    }
  }

  renderPair(pair: ClashPairDisplay, unitLabel?: string): void {
    this.results.innerHTML = "";
    this.results.appendChild(this.pairRow(pair, unitLabel));
  }

  renderAll(pairs: ClashPairDisplay[], unitLabel?: string, partial?: { totalPairs: number; checkedPairs: number }): void {
    this.results.innerHTML = "";
    if (pairs.length === 0) {
      this.renderMessage("No pairs to show.");
      return;
    }
    if (partial && partial.checkedPairs < partial.totalPairs) {
      const banner = document.createElement("div");
      banner.className = "mass-message mass-message-error";
      banner.textContent = `Partial result: ${partial.checkedPairs} of ${partial.totalPairs} pairs checked — unchecked pairs are NOT clash-free.`;
      this.results.appendChild(banner);
    }
    for (const pair of pairs) this.results.appendChild(this.pairRow(pair, unitLabel));
  }

  private pairRow(pair: ClashPairDisplay, unitLabel?: string): HTMLElement {
    const row = document.createElement("div");
    row.className = "mass-row";
    const label = document.createElement("span");
    label.className = "mass-label";
    label.textContent = `${pair.partA} × ${pair.partB}`;
    const value = document.createElement("span");
    value.className = "mass-value";
    const volume = pair.overlapVolume;
    const suffix = unitLabel ? ` ${unitLabel}³` : "";
    const lengthSuffix = unitLabel ? ` ${unitLabel}` : "";
    // A near-miss is its own row state: "no overlap" alone would read the same
    // for a 0.05 mm gap and a 50 mm one, which is exactly what clearance fixes.
    const noOverlapText =
      pair.clearance != null
        ? `no overlap · clearance ${formatNum(pair.clearance)}${lengthSuffix}${pair.withinClearance ? " · within limit" : ""}`
        : pair.withinClearance === false
          ? "no overlap · beyond clearance limit"
          : "no overlap";
    value.textContent = pair.unchecked === true
      ? "not checked — not clash-free"
      : pair.hasOverlap ? `overlap${volume != null ? ` ${formatNum(volume)}${suffix}` : ""}` : noOverlapText;
    if (!pair.hasOverlap && pair.clearance != null && pair.withinClearance) row.classList.add("clash-near");
    row.appendChild(label);
    row.appendChild(value);
    const notes: string[] = [];
    if (pair.unchecked === true) notes.push("unchecked (over budget)");
    else if (pair.screenedByBbox) notes.push("AABB-screened");
    if (pair.unresolvedA.length > 0) notes.push(`A unresolved: ${pair.unresolvedA.join(", ")}`);
    if (pair.unresolvedB.length > 0) notes.push(`B unresolved: ${pair.unresolvedB.join(", ")}`);
    if (notes.length > 0) {
      const note = document.createElement("div");
      note.className = "mass-message";
      note.textContent = notes.join(" · ");
      const wrap = document.createElement("div");
      wrap.appendChild(row);
      wrap.appendChild(note);
      return wrap;
    }
    return row;
  }
}
