/**
 * Small-features panel (roadmap "Small-feature detection feeding defeature")
 * — the interactive half of `find_small_features`. Plain DOM, facts-only:
 * rows rank small holes/cylinders, torus fillets, small faces and short edges
 * against a requested mesh size; hovering highlights their faces/edges and
 * nothing is removed or written.
 */
import type { SmallFeatureCandidate, SmallFeatureReport } from "../smallFeatures";

export interface SmallFeaturesPanelCallbacks {
  onFind: (sizeMax: number | undefined) => void;
  onHighlight: (entities: Array<{ entityType: "surface" | "line"; entityId: string }> | null) => void;
}

const fmt = (n: number): string => String(Number(n.toPrecision(4)));

export function parseSmallFeatureSizeInput(text: string): number | undefined | null {
  const t = text.trim().replace(",", ".");
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function kindLabel(kind: SmallFeatureCandidate["kind"]): string {
  switch (kind) {
    case "hole":
      return "Hole / cylinder";
    case "fillet":
      return "Torus fillet";
    case "smallFace":
      return "Small face";
    case "shortEdge":
      return "Short edges";
  }
}

function entitiesFor(candidate: SmallFeatureCandidate): Array<{ entityType: "surface" | "line"; entityId: string }> {
  return [
    ...candidate.faceIds.map((entityId) => ({ entityType: "surface" as const, entityId })),
    ...candidate.edgeIds.map((entityId) => ({ entityType: "line" as const, entityId })),
  ];
}

export class SmallFeaturesPanel {
  private readonly body: HTMLElement;
  private readonly checkButton: HTMLButtonElement | null;
  private readonly sizeInput: HTMLInputElement | null;

  constructor(private readonly panel: HTMLElement, private readonly cb: SmallFeaturesPanelCallbacks) {
    this.body = panel.querySelector("#small-features-body")!;
    this.checkButton = panel.querySelector("#small-features-check");
    this.sizeInput = panel.querySelector("#small-features-size");
    this.checkButton?.addEventListener("click", () => {
      const sizeMax = parseSmallFeatureSizeInput(this.sizeInput?.value ?? "");
      if (sizeMax === null) {
        this.renderMessage("Requested size must be a positive number, or empty for auto (bbox diagonal / 20).", true);
        return;
      }
      cb.onFind(sizeMax);
    });
  }

  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.setBusy(false);
    if (eligible) this.renderMessage("Click Find to rank small faces, holes/cylinders, torus fillets and short edges.");
  }

  setBusy(busy: boolean): void {
    if (this.checkButton) this.checkButton.disabled = busy;
  }

  renderMessage(text: string, isError = false): void {
    this.body.innerHTML = "";
    const p = document.createElement("div");
    p.className = isError ? "mesh-health-message mesh-health-message-error" : "mesh-health-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  render(report: SmallFeatureReport): void {
    this.body.innerHTML = "";
    const head = document.createElement("div");
    head.className = "mesh-health-message";
    const mode = report.requestedSizeMode === "explicit" ? "requested" : "bbox diagonal / 20";
    head.textContent =
      `${report.candidates.length} candidate(s) at size ${fmt(report.requestedSize)} (${mode})` +
      ` · holes ${report.counts.hole} · fillets ${report.counts.fillet} · small faces ${report.counts.smallFace} · short edges ${report.counts.shortEdge}` +
      (report.truncatedCandidates > 0 ? ` · ${report.truncatedCandidates} more omitted` : "");
    this.body.appendChild(head);
    if (report.candidates.length === 0) return;
    for (const candidate of report.candidates) {
      const row = document.createElement("div");
      row.className = "small-feature-row";
      row.dataset.kind = candidate.kind;
      const title = document.createElement("div");
      title.className = "small-feature-title";
      const ids =
        candidate.kind === "shortEdge"
          ? `${candidate.count} edge(s)${candidate.edgeIds.length < candidate.count ? ` (first ${candidate.edgeIds.length} listed)` : ""}`
          : `${candidate.faceIds.join(", ")}${candidate.count > candidate.faceIds.length ? ` (+${candidate.count - candidate.faceIds.length})` : ""}`;
      title.textContent = `${kindLabel(candidate.kind)}${candidate.count > 1 ? ` ×${candidate.count}` : ""} · ${ids}`;
      row.appendChild(title);
      const facts = document.createElement("div");
      facts.className = "small-feature-facts";
      const parts = [
        `size ${fmt(candidate.characteristicSize)}`,
        `ratio ${fmt(candidate.sizeRatio)}× requested`,
        `proxy ${candidate.estimatedElements} element(s)`,
      ];
      if (candidate.nearest) parts.push(`nearest ${candidate.nearest.designation} (${candidate.nearest.standard}, Δ ${fmt(candidate.nearest.delta)})`);
      facts.textContent = parts.join(" · ");
      row.appendChild(facts);
      const entities = entitiesFor(candidate);
      row.addEventListener("pointerenter", () => this.cb.onHighlight(entities));
      row.addEventListener("pointerleave", () => this.cb.onHighlight(null));
      this.body.appendChild(row);
    }
  }
}
