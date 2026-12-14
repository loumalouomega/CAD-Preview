/** The subset of `MassProperties`/mesh-computed results the panel can display. */
export interface MassPropertiesDisplay {
  volume: number | null;
  area: number | null;
  length: number | null;
  centerOfMass: [number, number, number] | null;
  /** Only the diagonal terms are shown — the off-diagonal products of
   * inertia are near-zero for most axis-aligned bodies and not worth the
   * panel real estate. `null` for mesh sources (not computed client-side). */
  momentsOfInertia: { ixx: number; iyy: number; izz: number } | null;
  /** Planar-face section properties (roadmap "Section properties") —
   * principal second moments + axis angle; absent for non-planar faces
   * and mesh sources. Values stay in mm/mm⁴ like momentsOfInertia. */
  section?: import("../sectionProperties").SectionProperties | null;
  /** `false` when the mesh-source triangle set has free/boundary edges — volume
   * is a signed-tetrahedra sum over an open surface and may not be physically
   * meaningful. `null`/omitted for B-rep sources (always closed) and for a
   * single-facet ("surface") pick where volume is suppressed anyway. */
  watertight?: boolean | null;
}

export interface MassPropertiesPanelCallbacks {
  onRefresh: () => void;
  /** "Show in view" toggled; the caller owns the marker and re-applies it after each result. */
  onToggleMarker?: (on: boolean) => void;
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e6)) return n.toExponential(3);
  return String(Number(n.toPrecision(6)));
}

/**
 * Renders whole-model or single-entity mass properties (volume/area/length,
 * center of mass, moments of inertia) as a small label/value list — the same
 * lightweight status-readout style `MeshingPanel`'s stats line uses, just
 * with more than one line. Display-only: nothing here is persisted.
 */
export class MassPropertiesPanel {
  private readonly body: HTMLElement;
  private readonly cb: MassPropertiesPanelCallbacks;
  private markerOn = false;

  constructor(panel: HTMLElement, cb: MassPropertiesPanelCallbacks) {
    this.cb = cb;
    this.body = panel.querySelector("#mass-body")!;
    panel.querySelector("#mass-refresh")?.addEventListener("click", () => cb.onRefresh());
  }

  /** Whether the "Show in view" box is ticked. */
  isMarkerOn(): boolean {
    return this.markerOn;
  }

  /** Shows a plain status line — "Computing…", a guidance message, or an error. */
  renderMessage(text: string, isError = false): void {
    this.body.innerHTML = "";
    const p = document.createElement("div");
    p.className = isError ? "mass-message mass-message-error" : "mass-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  /**
   * Renders a computed result. Each field is independently optional/null.
   * `unitLabel` (e.g. `"mm"`, `"in"`) is purely a label suffix — the caller
   * (`main.ts`) is responsible for actually rescaling `props` to that unit
   * via `src/webview/units.ts` before calling this; moments of inertia never
   * get a unit suffix (left unconverted — see `units.ts`'s doc comment).
   */
  render(props: MassPropertiesDisplay, unitLabel?: string): void {
    this.body.innerHTML = "";
    const rows: Array<[string, string]> = [];
    if (props.volume != null) rows.push([`Volume${unitLabel ? ` (${unitLabel}³)` : ""}`, formatNum(props.volume)]);
    if (props.area != null) rows.push([`Area${unitLabel ? ` (${unitLabel}²)` : ""}`, formatNum(props.area)]);
    if (props.length != null) rows.push([`Length${unitLabel ? ` (${unitLabel})` : ""}`, formatNum(props.length)]);
    if (props.centerOfMass) {
      rows.push([`Center of mass${unitLabel ? ` (${unitLabel})` : ""}`, `(${props.centerOfMass.map(formatNum).join(", ")})`]);
    }
    if (props.centerOfMass && this.cb.onToggleMarker) {
      const row = document.createElement("label");
      row.className = "mass-row mass-marker-toggle";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.id = "mass-show-com";
      box.checked = this.markerOn;
      box.addEventListener("change", () => {
        this.markerOn = box.checked;
        this.cb.onToggleMarker?.(this.markerOn);
      });
      row.appendChild(box);
      row.appendChild(document.createTextNode(" Show centre of mass in view"));
      this.body.appendChild(row);
    }
    if (props.momentsOfInertia) {
      const m = props.momentsOfInertia;
      rows.push(["Ixx, Iyy, Izz", `${formatNum(m.ixx)}, ${formatNum(m.iyy)}, ${formatNum(m.izz)}`]);
    }
    if (props.section) {
      const s = props.section;
      rows.push(["Section Imin/Imax (mm⁴)", `${formatNum(s.principalMinMm4)}, ${formatNum(s.principalMaxMm4)}`]);
      rows.push(["Section principal angle°", formatNum(s.principalAngleDeg)]);
    }
    if (rows.length === 0) {
      this.renderMessage("Nothing to show.");
      return;
    }
    for (const [label, value] of rows) {
      const row = document.createElement("div");
      row.className = "mass-row";
      const l = document.createElement("span");
      l.className = "mass-label";
      l.textContent = label;
      const v = document.createElement("span");
      v.className = "mass-value";
      v.textContent = value;
      row.appendChild(l);
      row.appendChild(v);
      this.body.appendChild(row);
    }
    if (props.watertight === false) {
      const warn = document.createElement("div");
      warn.className = "mass-message mass-message-warning";
      warn.textContent = "⚠ Not watertight — volume may not be meaningful.";
      this.body.appendChild(warn);
    }
  }
}
