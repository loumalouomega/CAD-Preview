/**
 * NACA Section / Wing-from-sections dialogs (roadmap "NACA four-digit
 * sections and lofted wings", 2.4): modal forms opened from File-menu items
 * (and the ribbon's Sketch group, which clicks those same menu items).
 * DOM-only, built in JS like `ShortcutSheet`; all geometry math lives in
 * the pure `../nacaSection` / `../wingFromSections` modules this dialog
 * shares with the MCP tools, so the two surfaces cannot disagree.
 *
 * Numeric fields accept the Edits panel's expressions (a bare number parses
 * directly, anything else evaluates against the document variables) and bake
 * literal numbers at insert time — stored points are numbers, never
 * expressions (`paramExpr` has no `atan`, and a section is a baked snapshot,
 * not a live recipe).
 */
import type { EditOp, Vec3 } from "../editOps";
import { evalExpr } from "../paramExpr";
import { normalizeDecimalComma } from "../localeNumber";
import { nacaSectionOps } from "../nacaSection";
import { wingFromSectionsBatch, type WingStation } from "../wingFromSections";

export interface NacaDialogHost {
  /** Current document variable values for expression fields. */
  variableValues(): Record<string, number>;
  /** False on a mesh source (NACA ops are B-rep-only sketches). */
  isBrepSource(): boolean;
  /** Current edge count — the batch's predicted `edge-N` ids start here. */
  currentEdgeCount(): number;
  /** Push the section batch (one replay) and arm the select-on-arrival hook. */
  submitSectionOps(ops: EditOp[], edgeIds: string[], code: string): void;
  /** Push the wing batch and arm the Parts-on-arrival hook. */
  submitWingBatch(ops: EditOp[], edgeSets: string[][], blunt: boolean): void;
  setStatus(text: string, isError?: boolean): void;
}

type NumResult = { value: number } | { error: string };

function parseNumber(raw: string, values: Record<string, number>): NumResult {
  const trimmed = raw.trim();
  if (trimmed === "") return { error: "required" };
  const comma = normalizeDecimalComma(trimmed);
  if (!comma.ok) return { error: comma.error };
  const n = Number(comma.text);
  if (Number.isFinite(n)) return { value: n };
  const r = evalExpr(comma.text, values);
  if (r.ok) return { value: r.value };
  return { error: r.error };
}

function field(name: string, label: string, value: string, title?: string): { wrap: HTMLElement; input: HTMLInputElement } {
  const wrap = document.createElement("label");
  wrap.className = "naca-field";
  const span = document.createElement("span");
  span.textContent = label;
  const input = document.createElement("input");
  input.className = "compose-num";
  input.name = name;
  input.value = value;
  input.spellcheck = false;
  if (title) input.title = title;
  wrap.append(span, input);
  return { wrap, input };
}

export class NacaDialog {
  private overlay: HTMLElement | null = null;
  private form: HTMLElement | null = null;
  private mode: "section" | "wing" = "section";
  private stationRows: HTMLElement | null = null;
  private returnFocus: HTMLElement | null = null;

  constructor(private readonly host: NacaDialogHost) {}

  isOpen(): boolean {
    return !!this.overlay && !this.overlay.hidden;
  }

  openSection(): void {
    this.mode = "section";
    this.ensure();
    this.render();
    this.show();
  }

  openWing(): void {
    this.mode = "wing";
    this.ensure();
    this.render();
    this.show();
  }

  close(): void {
    if (!this.overlay || this.overlay.hidden) return;
    this.overlay.hidden = true;
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back && back.isConnected) back.focus();
  }

  private ensure(): void {
    if (this.overlay) return;
    const overlay = document.createElement("div");
    overlay.id = "naca-sheet";
    overlay.hidden = true;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "NACA airfoil");
    const box = document.createElement("div");
    box.className = "naca-box";
    box.tabIndex = -1;
    const title = document.createElement("div");
    title.className = "naca-title";
    const body = document.createElement("div");
    body.className = "naca-body";
    const err = document.createElement("div");
    err.className = "naca-error";
    err.setAttribute("role", "alert");
    err.hidden = true;
    const foot = document.createElement("div");
    foot.className = "naca-foot";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "naca-secondary";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => this.close());
    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "compose-apply";
    submit.textContent = "Insert";
    submit.addEventListener("click", () => this.submit());
    foot.append(cancel, submit);
    box.append(title, body, err, foot);
    overlay.appendChild(box);
    overlay.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "Enter" && (e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        this.submit();
      }
    });
    overlay.addEventListener("pointerdown", (e) => {
      if (box.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.form = body;
  }

  private show(): void {
    const active = document.activeElement;
    this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    this.overlay!.hidden = false;
    this.overlay!.querySelector<HTMLElement>(".naca-box")!.focus();
  }

  private fail(msg: string): void {
    const err = this.overlay!.querySelector<HTMLElement>(".naca-error")!;
    err.textContent = msg;
    err.hidden = false;
  }

  private render(): void {
    const title = this.overlay!.querySelector<HTMLElement>(".naca-title")!;
    const body = this.form!;
    body.textContent = "";
    this.overlay!.querySelector<HTMLElement>(".naca-error")!.hidden = true;
    const submit = this.overlay!.querySelector<HTMLElement>(".naca-foot .compose-apply")!;
    if (this.mode === "section") {
      title.textContent = "NACA Section";
      this.overlay!.setAttribute("aria-label", "NACA airfoil section");
      (submit as HTMLButtonElement).textContent = "Insert Section";
      const f = {
        code: field("code", "Code", "2412", "Four-digit NACA code, e.g. 0012 or 2412"),
        chord: field("chord", "Chord (mm)", "1000"),
        points: field("points", "Points", "60", "Cosine-spaced stations per surface, 10–500"),
        teGap: field("teGap", "TE gap", "0", "Trailing-edge opening as a fraction of chord (0 = closed)"),
        twist: field("twist", "Twist (°)", "0", "Twist about the quarter chord, + = leading edge up"),
        px: field("px", "X", "0"),
        py: field("py", "Y", "0"),
        pz: field("pz", "Z", "0"),
      };
      const grid = document.createElement("div");
      grid.className = "naca-grid";
      grid.append(f.code.wrap, f.chord.wrap, f.points.wrap, f.teGap.wrap, f.twist.wrap);
      const pos = document.createElement("div");
      pos.className = "naca-pos";
      const lab = document.createElement("span");
      lab.textContent = "Position (LE)";
      lab.className = "naca-rowlabel";
      pos.append(lab, f.px.wrap, f.py.wrap, f.pz.wrap);
      body.append(grid, pos);
      body.dataset.fields = "section";
    } else {
      title.textContent = "Wing from Sections";
      this.overlay!.setAttribute("aria-label", "Wing from NACA sections");
      (submit as HTMLButtonElement).textContent = "Insert Wing";
      const opts = document.createElement("div");
      opts.className = "naca-grid";
      const f = {
        points: field("points", "Points", "30", "Stations per surface per section, 10–30 (denser wires lose their loft end caps)"),
        teGap: field("teGap", "TE gap", "0"),
      };
      const smoothWrap = document.createElement("label");
      smoothWrap.className = "naca-field naca-check";
      const smooth = document.createElement("input");
      smooth.type = "checkbox";
      smooth.name = "smoothing";
      smooth.checked = true;
      const sspan = document.createElement("span");
      sspan.textContent = "Smoothing";
      smoothWrap.append(sspan, smooth);
      opts.append(f.points.wrap, f.teGap.wrap, smoothWrap);
      const rows = document.createElement("div");
      rows.className = "naca-stations";
      this.stationRows = rows;
      this.addStationRow({ span: "0", chord: "1000", twist: "0", dihedral: "0", code: "2412" });
      this.addStationRow({ span: "500", chord: "700", twist: "-2", dihedral: "50", code: "2412" });
      this.addStationRow({ span: "1000", chord: "400", twist: "-4", dihedral: "120", code: "0012" });
      const add = document.createElement("button");
      add.type = "button";
      add.className = "naca-secondary";
      add.textContent = "+ Add station";
      add.addEventListener("click", () => {
        const last = rows.querySelector<HTMLElement>(".naca-station:last-child");
        const vals = last ? readRow(last) : { span: "0", chord: "1000", twist: "0", dihedral: "0", code: "2412" };
        this.addStationRow({ ...vals, span: String(Number(vals.span || "0") + 500) });
      });
      body.append(opts, rows, add);
      body.dataset.fields = "wing";
    }
  }

  private addStationRow(v: { span: string; chord: string; twist: string; dihedral: string; code: string }): void {
    const row = document.createElement("div");
    row.className = "naca-station";
    const f = {
      span: field("span", "Span", v.span),
      chord: field("chord", "Chord", v.chord),
      twist: field("twist", "Twist", v.twist),
      dihedral: field("dihedral", "Dihedral", v.dihedral),
      code: field("code", "Code", v.code),
    };
    const del = document.createElement("button");
    del.type = "button";
    del.className = "naca-secondary naca-del";
    del.dataset.variant = "secondary";
    del.textContent = "✕";
    del.title = "Remove this station";
    del.setAttribute("aria-label", "Remove this station");
    del.addEventListener("click", () => row.remove());
    row.append(f.span.wrap, f.chord.wrap, f.twist.wrap, f.dihedral.wrap, f.code.wrap, del);
    this.stationRows!.appendChild(row);
  }

  private num(input: HTMLInputElement | null, values: Record<string, number>): NumResult {
    if (!input) return { error: "missing field" };
    return parseNumber(input.value, values);
  }

  private submit(): void {
    if (!this.host.isBrepSource()) {
      this.fail("NACA sections are B-rep-only sketches — open a STEP/IGES/BREP source first.");
      return;
    }
    const values = this.host.variableValues();
    const body = this.form!;
    if (this.mode === "section") {
      const get = (n: string): HTMLInputElement | null => body.querySelector(`input[name="${n}"]`);
      const code = (get("code")?.value ?? "").trim();
      const chord = this.num(get("chord"), values);
      const points = this.num(get("points"), values);
      const teGap = this.num(get("teGap"), values);
      const twist = this.num(get("twist"), values);
      const px = this.num(get("px"), values);
      const py = this.num(get("py"), values);
      const pz = this.num(get("pz"), values);
      for (const [label, r] of [["chord", chord], ["points", points], ["TE gap", teGap], ["twist", twist], ["X", px], ["Y", py], ["Z", pz]] as const) {
        if ("error" in r) {
          this.fail(`${label}: ${r.error}.`);
          return;
        }
      }
      const params = {
        code,
        chord: (chord as { value: number }).value,
        points: Math.round((points as { value: number }).value),
        teGap: (teGap as { value: number }).value,
        twistDeg: (twist as { value: number }).value,
        position: [(px as { value: number }).value, (py as { value: number }).value, (pz as { value: number }).value] as Vec3,
      };
      const built = nacaSectionOps(params);
      if ("error" in built) {
        this.fail(built.error + ".");
        return;
      }
      const start = this.host.currentEdgeCount();
      const edgeIds = built.ops.map((_, i) => `edge-${start + i}`);
      this.close();
      this.host.submitSectionOps(built.ops, edgeIds, code);
    } else {
      const get = (n: string): HTMLInputElement | null => body.querySelector(`.naca-grid input[name="${n}"]`);
      const points = this.num(get("points"), values);
      const teGap = this.num(get("teGap"), values);
      if ("error" in points) {
        this.fail(`points: ${points.error}.`);
        return;
      }
      if ("error" in teGap) {
        this.fail(`TE gap: ${teGap.error}.`);
        return;
      }
      const smooth = body.querySelector<HTMLInputElement>(`input[name="smoothing"]`)?.checked ?? true;
      const rows = [...body.querySelectorAll<HTMLElement>(".naca-station")];
      if (rows.length < 2) {
        this.fail("A wing needs at least 2 stations.");
        return;
      }
      const stations: WingStation[] = [];
      for (let i = 0; i < rows.length; i++) {
        const q = (n: string): HTMLInputElement | null => rows[i].querySelector(`input[name="${n}"]`);
        const span = this.num(q("span"), values);
        const chord = this.num(q("chord"), values);
        const twist = this.num(q("twist"), values);
        const dihedral = this.num(q("dihedral"), values);
        const code = (q("code")?.value ?? "").trim();
        for (const [label, r] of [["span", span], ["chord", chord], ["twist", twist], ["dihedral", dihedral]] as const) {
          if ("error" in r) {
            this.fail(`Station ${i + 1} ${label}: ${r.error}.`);
            return;
          }
        }
        stations.push({
          span: (span as { value: number }).value,
          chord: (chord as { value: number }).value,
          twist: (twist as { value: number }).value,
          dihedral: (dihedral as { value: number }).value,
          code,
        });
      }
      const built = wingFromSectionsBatch(
        stations,
        { points: Math.round((points as { value: number }).value), teGap: (teGap as { value: number }).value, smoothing: smooth },
        this.host.currentEdgeCount()
      );
      if ("error" in built) {
        this.fail(built.error + ".");
        return;
      }
      this.close();
      this.host.submitWingBatch(built.batch.ops, built.batch.edgeSets, ((teGap as { value: number }).value) > 0);
    }
  }
}

function readRow(row: HTMLElement): { span: string; chord: string; twist: string; dihedral: string; code: string } {
  const q = (n: string): string => row.querySelector<HTMLInputElement>(`input[name="${n}"]`)?.value ?? "";
  return { span: q("span"), chord: q("chord"), twist: q("twist"), dihedral: q("dihedral"), code: q("code") };
}
