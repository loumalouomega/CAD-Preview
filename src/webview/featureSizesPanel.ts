/**
 * Feature sizes panel — the interactive half of `feature_sizes`: how large the
 * edges, faces or solids are, on a logarithmic scale, with the current mesh
 * size marked. Clicking a bar highlights its entities and offers to save them
 * as a Part. Plain DOM, changes nothing on its own.
 */
import { DEFAULT_BINS_PER_DECADE, type SizeBin, type SizeHistogram } from "../featureSizes";
import type { SelectedEntity } from "./selection";

type EntityType = SelectedEntity["entityType"];

export type SizeEntity = "edge" | "face" | "solid";

export interface FeatureSizesEntity {
  entityType: EntityType;
  entityId: string;
}

export interface FeatureSizesPanelCallbacks {
  onShow: (entity: SizeEntity) => void;
  onHighlight: (entities: FeatureSizesEntity[] | null) => void;
  onSavePart: (name: string, entities: FeatureSizesEntity[]) => void;
  /** The current mesh size, or undefined while it is unbounded. */
  meshSize: () => number | undefined;
}

const UNIT: Record<SizeEntity, string> = { edge: "mm", face: "mm²", solid: "mm³" };
const NOUN: Record<SizeEntity, string> = { edge: "Edges", face: "Faces", solid: "Solids" };
const ENTITY_TYPE: Record<SizeEntity, EntityType> = { edge: "line", face: "surface", solid: "volume" };
/** The area or volume one element of the mesh size covers, to place the mark. */
const POWER: Record<SizeEntity, number> = { edge: 1, face: 2, solid: 3 };

const fmt = (n: number): string => String(Number(n.toPrecision(3)));

export const binIndex = (value: number): number => Math.floor(Math.log10(value) * DEFAULT_BINS_PER_DECADE + 1e-9);

/** Every bin from the smallest to the largest, the empty ones included, so the axis stays logarithmic. */
export function fullAxis(bins: SizeBin[]): Array<SizeBin | null> {
  if (bins.length === 0) return [];
  const first = binIndex(bins[0].min);
  const out: Array<SizeBin | null> = new Array(binIndex(bins[bins.length - 1].min) - first + 1).fill(null);
  for (const bin of bins) out[binIndex(bin.min) - first] = bin;
  return out;
}

export class FeatureSizesPanel {
  private readonly body: HTMLElement;
  private readonly showButton: HTMLButtonElement | null;
  private readonly entitySelect: HTMLSelectElement | null;

  constructor(private readonly panel: HTMLElement, private readonly cb: FeatureSizesPanelCallbacks) {
    this.body = panel.querySelector("#feature-sizes-body")!;
    this.showButton = panel.querySelector("#feature-sizes-show");
    this.entitySelect = panel.querySelector("#feature-sizes-entity");
    this.showButton?.addEventListener("click", () => cb.onShow((this.entitySelect?.value ?? "edge") as SizeEntity));
  }

  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    this.setBusy(false);
    if (eligible) this.renderMessage("Click Show to chart how large the edges, faces or solids are.");
  }

  setBusy(busy: boolean): void {
    if (this.showButton) this.showButton.disabled = busy;
  }

  renderMessage(text: string, isError = false): void {
    this.body.textContent = "";
    const p = document.createElement("div");
    p.className = isError ? "mesh-health-message mesh-health-message-error" : "mesh-health-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  render(entity: SizeEntity, histogram: SizeHistogram): void {
    const unit = UNIT[entity];
    const none = histogram.unmeasured.length;
    this.renderMessage(
      `${histogram.total} ${NOUN[entity].toLowerCase()}` + (none ? ` · ${none} with no measurable size` : "")
    );
    const axis = fullAxis(histogram.bins);
    if (axis.length === 0) return;
    const peak = Math.max(...histogram.bins.map((b) => b.count));
    const chart = document.createElement("div");
    chart.className = "feature-sizes-chart";
    const detail = document.createElement("div");
    detail.className = "feature-sizes-detail";
    for (const bin of axis) {
      if (!bin) {
        chart.appendChild(document.createElement("div"));
        continue;
      }
      const range = bin.min === bin.max ? `${fmt(bin.min)} ${unit}` : `${fmt(bin.min)}–${fmt(bin.max)} ${unit}`;
      const bar = document.createElement("button");
      bar.type = "button";
      bar.className = "feature-sizes-bar";
      bar.title = `${bin.count} at ${range}`;
      bar.setAttribute("aria-label", bar.title);
      const fill = document.createElement("span");
      fill.style.height = `${Math.max(4, (bin.count / peak) * 100)}%`;
      bar.appendChild(fill);
      bar.addEventListener("click", () => this.select(entity, bin, range, bar, detail));
      chart.appendChild(bar);
    }
    const size = this.cb.meshSize();
    let mark: HTMLElement | null = null;
    if (size !== undefined && size > 0) {
      // Position on the log axis, from the lower edge of the first bin.
      const at = (Math.log10(size ** POWER[entity]) * DEFAULT_BINS_PER_DECADE - binIndex(histogram.bins[0].min)) / axis.length;
      if (at >= 0 && at <= 1) {
        mark = document.createElement("div");
        mark.className = "feature-sizes-mark";
        mark.style.left = `${at * 100}%`;
        mark.title = `Mesh size ${fmt(size)} mm`;
        chart.appendChild(mark);
      }
    }
    this.body.appendChild(chart);
    const ends = document.createElement("div");
    ends.className = "feature-sizes-axis";
    for (const value of [histogram.bins[0].min, histogram.bins[histogram.bins.length - 1].max]) {
      const label = document.createElement("span");
      label.textContent = `${fmt(value)} ${unit}`;
      ends.appendChild(label);
    }
    this.body.appendChild(ends);
    if (size !== undefined && !mark) {
      const note = document.createElement("div");
      note.className = "mesh-health-message";
      note.textContent = `Mesh size ${fmt(size)} mm is outside this range.`;
      this.body.appendChild(note);
    }
    this.body.appendChild(detail);
  }

  private select(entity: SizeEntity, bin: SizeBin, range: string, bar: HTMLElement, detail: HTMLElement): void {
    for (const other of this.body.querySelectorAll(".feature-sizes-bar")) other.classList.toggle("selected", other === bar);
    const entities = bin.ids.map((entityId) => ({ entityType: ENTITY_TYPE[entity], entityId }));
    this.cb.onHighlight(entities);
    detail.textContent = "";
    const text = document.createElement("span");
    text.textContent = `${bin.count} at ${range}`;
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Save as Part";
    save.addEventListener("click", () => this.cb.onSavePart(`${NOUN[entity]} ${range}`, entities));
    detail.append(text, save);
  }
}
