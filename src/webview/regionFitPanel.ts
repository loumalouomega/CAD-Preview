import type { MeshRegionFit } from "../fitMapping";
import { axisFromMeshRegionFit, type FeatureAxis, type PrincipalAxis } from "../axisFromFeature";

export interface RegionFitPanelCallbacks {
  onPickSeed: () => void;
  onSavePlane: () => void;
  onAddCylinder: () => void;
  onAddSphere: () => void;
  onAxisPlane?: (axis: FeatureAxis, mode: "normal" | "through") => void;
  onAxisUseRotate?: (axis: FeatureAxis) => void;
  onAxisAlign?: (axis: FeatureAxis, target: PrincipalAxis) => void;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return Math.abs(n) < 1e-4 || Math.abs(n) >= 1e6 ? n.toExponential(3) : n.toFixed(4).replace(/\.?0+$/, "");
}

export class RegionFitPanel {
  private readonly panel: HTMLElement;
  private readonly body: HTMLElement;
  private readonly pickButton: HTMLButtonElement | null;
  private readonly savePlaneButton: HTMLButtonElement | null;
  private readonly addCylinderButton: HTMLButtonElement | null;
  private readonly addSphereButton: HTMLButtonElement | null;
  private readonly cb: RegionFitPanelCallbacks;

  constructor(panel: HTMLElement, cb: RegionFitPanelCallbacks) {
    this.panel = panel;
    this.cb = cb;
    this.body = panel.querySelector("#region-fit-body")!;
    this.pickButton = panel.querySelector("#region-fit-pick");
    this.savePlaneButton = panel.querySelector("#region-fit-save-plane");
    this.addCylinderButton = panel.querySelector("#region-fit-add-cylinder");
    this.addSphereButton = panel.querySelector("#region-fit-add-sphere");
    this.pickButton?.addEventListener("click", () => cb.onPickSeed());
    this.savePlaneButton?.addEventListener("click", () => cb.onSavePlane());
    this.addCylinderButton?.addEventListener("click", () => cb.onAddCylinder());
    this.addSphereButton?.addEventListener("click", () => cb.onAddSphere());
  }

  setEligible(eligible: boolean): void {
    this.panel.hidden = !eligible;
    if (!eligible) return;
    if (this.pickButton) this.pickButton.disabled = false;
    this.renderMessage("Click Pick seed, then click a surface to fit a region.");
  }

  setPickArmed(armed: boolean): void {
    if (this.pickButton) this.pickButton.disabled = armed;
    if (armed) this.renderMessage("Click a surface to pick the fit seed…");
  }

  renderMessage(text: string, isError = false): void {
    this.body.innerHTML = "";
    if (this.savePlaneButton) this.savePlaneButton.disabled = true;
    if (this.addCylinderButton) this.addCylinderButton.disabled = true;
    if (this.addSphereButton) this.addSphereButton.disabled = true;
    const p = document.createElement("div");
    p.className = isError ? "region-fit-message region-fit-message-error" : "region-fit-message";
    p.textContent = text;
    this.body.appendChild(p);
  }

  render(fit: MeshRegionFit): void {
    this.body.innerHTML = "";
    const hasPlane = fit.candidates.some((c) => c.kind === "plane");
    const hasCyl = fit.candidates.some((c) => c.kind === "cylinder");
    const hasSph = fit.candidates.some((c) => c.kind === "sphere");
    if (this.savePlaneButton) this.savePlaneButton.disabled = !hasPlane;
    if (this.addCylinderButton) this.addCylinderButton.disabled = !hasCyl;
    if (this.addSphereButton) this.addSphereButton.disabled = !hasSph;

    if (fit.triangleCount === 0) {
      this.renderMessage(fit.warnings[0] ?? "No region.");
      return;
    }

    const header = document.createElement("div");
    header.className = "region-fit-header";
    header.textContent = `${fit.triangleCount} triangles${fit.capped ? " (capped)" : ""} · simplest: ${fit.simplest ?? "none"}`;
    this.body.appendChild(header);

    for (const w of fit.warnings) {
      const p = document.createElement("div");
      p.className = "region-fit-warning";
      p.textContent = w;
      this.body.appendChild(p);
    }

    for (const c of fit.candidates) {
      const row = document.createElement("div");
      row.className = "region-fit-candidate";
      const label = document.createElement("span");
      label.className = "region-fit-label";
      label.textContent = c.kind;
      const vals: string[] = [];
      if (c.primitive.kind === "plane") vals.push(`n=[${c.primitive.normal.map(fmt).join(", ")}]`);
      else if (c.primitive.kind === "cylinder") vals.push(`r=${fmt(c.primitive.radius)} h=${fmt(c.primitive.height)}`);
      else if (c.primitive.kind === "sphere") vals.push(`r=${fmt(c.primitive.radius)}`);
      vals.push(`residual ${c.residual !== null ? fmt(c.residual) : "—"} (${c.residualFrac !== null ? c.residualFrac.toExponential(2) : "—"})`);
      const v = document.createElement("span");
      v.className = "region-fit-value";
      v.textContent = vals.join(" · ");
      row.appendChild(label);
      row.appendChild(v);
      this.body.appendChild(row);
    }

    // Roadmap 2.57: fitted cylinder axis + actions (labelled as fitted with residual).
    const axis = axisFromMeshRegionFit(fit);
    if (axis && (this.cb.onAxisPlane || this.cb.onAxisUseRotate || this.cb.onAxisAlign)) {
      const block = document.createElement("div");
      block.className = "region-fit-axis-actions";
      const info = document.createElement("div");
      info.className = "region-fit-axis-summary";
      const resTxt = axis.residual !== null && axis.residual !== undefined ? `residual ${fmt(axis.residual)} mm` : "residual —";
      info.textContent = `Fitted axis: pt [${axis.point.map(fmt).join(", ")}] · dir [${axis.direction.map(fmt).join(", ")}] · r=${fmt(axis.radius)} (${resTxt})`;
      block.appendChild(info);

      const btnRow = document.createElement("div");
      btnRow.className = "region-fit-axis-btns";
      const mk = (text: string, title: string, onClick: () => void) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = text;
        b.title = title;
        b.addEventListener("click", onClick);
        btnRow.appendChild(b);
      };
      if (this.cb.onAxisPlane) {
        mk("Plane ⊥", "Create a construction plane normal to this fitted axis", () => this.cb.onAxisPlane!(axis, "normal"));
        mk("Plane ∥", "Create a construction plane containing this fitted axis", () => this.cb.onAxisPlane!(axis, "through"));
      }
      if (this.cb.onAxisUseRotate) {
        mk("Rotate axis", "Open the Rotate form prefilled with this fitted axis", () => this.cb.onAxisUseRotate!(axis));
      }
      if (this.cb.onAxisAlign) {
        for (const t of ["X", "Y", "Z"] as const) {
          mk(`Align ${t}`, `Rotate the model to align this fitted axis to ${t}`, () => this.cb.onAxisAlign!(axis, t));
        }
      }
      block.appendChild(btnRow);
      this.body.appendChild(block);
    }
  }
}
