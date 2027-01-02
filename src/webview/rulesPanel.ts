import { describeTarget, measurementFromDraft, ruleFromDraft, RULE_UNITS, type DesignRule, type RuleDraft, type RuleQuantity, type RuleResult, type RuleTarget } from "../designRules";
import type { Part } from "../protocol";
import type { ToleranceReport } from "../toleranceAnalysis";

export interface RulesPanelCallbacks {
  /** The full list after an addition, change or deletion. */
  onChange: (rules: DesignRule[]) => void;
  onCheck: () => void;
  onAnalyse: (rule: DesignRule, limited: boolean) => void;
  /** Ids of the entities selected in the view. */
  selection: () => string[];
  /** Shows what a rule measures in the view. */
  onShow: (ids: string[]) => void;
}

const LABELS: Record<RuleQuantity, string> = { gap: "Gap", distance: "Distance", mass: "Mass", volume: "Volume" };

/** Empty ⇒ `undefined`; not a number ⇒ `null`, so the form can say so. */
export function parseLimit(text: string): number | undefined | null {
  const t = text.trim().replace(/^−/, "-").replace(",", ".");
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export const shortNumber = (v: number): string => String(Number(v.toPrecision(Math.abs(v) >= 1000 ? 7 : 4)));

/** "≥ 0.1 mm", "≤ 50 g" or "0.1 … 0.5 mm". */
export function limitText(r: Pick<DesignRule, "min" | "max" | "quantity">): string {
  const unit = RULE_UNITS[r.quantity];
  if (r.min !== undefined && r.max !== undefined) return `${shortNumber(r.min)} … ${shortNumber(r.max)} ${unit}`;
  return r.min !== undefined ? `≥ ${shortNumber(r.min)} ${unit}` : `≤ ${shortNumber(r.max!)} ${unit}`;
}

/** Positions in percent on a scale that holds the worst case and the limits. */
export function rangeScale(report: Pick<ToleranceReport, "worst" | "likely" | "nominal">, limits: { min?: number; max?: number }): (v: number) => number {
  const all = [report.worst.min, report.worst.max, report.nominal, ...(limits.min === undefined ? [] : [limits.min]), ...(limits.max === undefined ? [] : [limits.max])];
  const low = Math.min(...all), pad = (Math.max(...all) - low) * 0.05 || 1;
  const span = Math.max(...all) - low + 2 * pad;
  return (v) => ((v - low + pad) / span) * 100;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Design Rules section: limits on measurements of the model, and how the tolerances of the variables add up. */
export class RulesPanel {
  private rules: DesignRule[] = [];
  private results = new Map<string, RuleResult>();
  private parts: Part[] = [];
  private limits: { min?: number; max?: number } = {};
  private readonly get: (id: string) => HTMLElement;

  constructor(private readonly panel: HTMLElement, private readonly cb: RulesPanelCallbacks) {
    this.get = (id) => panel.querySelector<HTMLElement>(`#rules-${id}`)!;
    this.get("check").addEventListener("click", () => cb.onCheck());
    this.get("quantity").addEventListener("change", () => this.reflectQuantity());
    this.get("pick").addEventListener("click", () => this.pick());
    this.get("save").addEventListener("click", () => this.save());
    this.get("analyse").addEventListener("click", () => this.analyse());
    this.reflectQuantity();
  }

  setEligible(eligible: boolean): void { this.panel.hidden = !eligible; }

  renderParts(parts: Part[]): void {
    this.parts = parts;
    this.get("parts").replaceChildren(...parts.map((p) => { const o = document.createElement("option"); o.value = p.name; return o; }));
    this.renderList();
  }

  load(rules: DesignRule[]): void {
    this.rules = rules;
    const names = new Set(rules.map((r) => r.name));
    for (const name of this.results.keys()) if (!names.has(name)) this.results.delete(name);
    if (!rules.length) this.say("");
    this.renderList();
  }

  outdated(checking: boolean): void {
    this.panel.classList.add("rules-outdated");
    this.say(checking ? "Checking…" : "Out of date: the model has changed. Press Check.");
  }

  /** Shows the results. Returns the rules that were met before and are broken now. */
  setResults(results: RuleResult[], skipped: string[]): RuleResult[] {
    const newly = results.filter((r) => r.status === "broken" && this.results.get(r.name)?.status === "met");
    this.results = new Map(results.map((r) => [r.name, r]));
    this.panel.classList.remove("rules-outdated");
    this.say(skipped.length ? `Measured without this edit: ${skipped[0]}` : "", skipped.length > 0);
    this.renderList();
    return newly;
  }

  fail(message: string): void {
    this.panel.classList.add("rules-outdated");
    this.say(message, true);
  }

  private say(text: string, isError = false): void {
    const state = this.get("state");
    state.textContent = text;
    state.className = isError ? "mass-message mass-message-error" : "mass-message";
    state.hidden = text === "";
  }

  private field(name: string): HTMLInputElement { return this.get(name) as HTMLInputElement; }

  private reflectQuantity(): void {
    const q = this.field("quantity").value;
    this.get("b-row").hidden = q === "mass" || q === "volume";
  }

  private pick(): void {
    const ids = this.cb.selection();
    if (!ids.length) return this.message("Select one or two faces, edges, points or solids in the view first.", true);
    this.field("a").value = ids[0]!;
    if (!this.get("b-row").hidden && ids[1]) this.field("b").value = ids[1];
  }

  /** The form as a draft. Says what is wrong and returns undefined when a limit is not a number. */
  private draft(): RuleDraft | undefined {
    const min = parseLimit(this.field("min").value), max = parseLimit(this.field("max").value);
    if (min === null || max === null) { this.message("A limit must be a number.", true); return undefined; }
    const a = this.field("a").value.trim(), b = this.get("b-row").hidden ? "" : this.field("b").value.trim();
    return { quantity: this.field("quantity").value, ...(a ? { a } : {}), ...(b ? { b } : {}), ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
  }

  private save(): void {
    const draft = this.draft();
    if (!draft) return;
    const auto = [LABELS[draft.quantity as RuleQuantity], [draft.a, draft.b].filter(Boolean).join(" – ")].filter(Boolean).join(" ");
    try {
      const rule = ruleFromDraft(this.field("name").value.trim() || auto, draft, this.parts);
      const at = this.rules.findIndex((r) => r.name === rule.name);
      this.cb.onChange(at < 0 ? [...this.rules, rule] : this.rules.map((r, i) => (i === at ? rule : r)));
      this.message("");
      for (const f of ["a", "b", "min", "max", "name"]) this.field(f).value = "";
    } catch (e) { this.message((e as Error).message, true); }
  }

  private analyse(): void {
    const draft = this.draft();
    if (!draft) return;
    try {
      const { rule, limits } = measurementFromDraft(draft, this.parts);
      this.startAnalysis(rule, limits);
    } catch (e) { this.message((e as Error).message, true); }
  }

  private startAnalysis(rule: DesignRule, limits: { min?: number; max?: number }): void {
    this.limits = limits;
    this.message("Rebuilding the model at its tolerances…");
    this.cb.onAnalyse(rule, limits.min !== undefined || limits.max !== undefined);
  }

  /** One line in place of the analysis. */
  message(text: string, isError = false): void {
    this.get("analysis").replaceChildren(...(text ? [el("div", isError ? "mass-message mass-message-error" : "mass-message", text)] : []));
  }

  private renderList(): void {
    this.get("list").replaceChildren(...this.rules.map((r) => this.row(r)));
    (this.get("check") as HTMLButtonElement).disabled = !this.rules.length;
  }

  private idsOf(t: RuleTarget | undefined): string[] {
    if (!t) return [];
    if (t.id) return [t.id];
    const p = this.parts.find((q) => (t.partId ? q.id === t.partId : q.name === t.part));
    return p ? [...p.volumes, ...p.surfaces, ...p.lines, ...p.points] : [];
  }

  private row(rule: DesignRule): HTMLElement {
    const result = this.results.get(rule.name), status = result?.status ?? "unknown";
    const row = el("div", "rule-row");
    row.dataset.rule = rule.name;
    row.dataset.status = status;
    const mark = el("span", "rule-mark", { met: "✓", broken: "✗", unchecked: "?", unknown: "·" }[status]);
    mark.title = { met: "Met", broken: "Broken", unchecked: "Cannot be checked", unknown: "Not checked yet" }[status];
    mark.setAttribute("aria-label", mark.title);

    const show = el("button", "rule-name") as HTMLButtonElement;
    show.textContent = rule.name;
    show.title = "Show what this rule measures";
    show.addEventListener("click", () => this.cb.onShow([...this.idsOf(rule.a), ...this.idsOf(rule.b)]));
    const value = el("span", "rule-value", result?.value === undefined ? "—" : `${shortNumber(result.value)} ${RULE_UNITS[rule.quantity]}`);
    if (result?.note) value.title = result.note;

    const what = el("div", "rule-what");
    what.append(el("span", "rule-quantity", LABELS[rule.quantity]));
    const targets = [rule.a, rule.b].filter((t): t is RuleTarget => t !== undefined).map((t) => describeTarget(t, this.parts)).join(" ↔ ");
    if (targets) what.append(el("span", "rule-targets", targets));
    what.append(el("span", "rule-limit", limitText(rule)));

    const tools = el("span", "rule-tools");
    const tool = (text: string, title: string, run: () => void): void => {
      const b = el("button", "rule-tool", text) as HTMLButtonElement;
      b.title = title;
      b.addEventListener("click", run);
      tools.append(b);
    };
    tool("±", "Analyse how the tolerances of the variables change this measurement", () => this.startAnalysis(rule, { ...(rule.min === undefined ? {} : { min: rule.min }), ...(rule.max === undefined ? {} : { max: rule.max }) }));
    tool("✎", "Load this rule into the form below", () => this.edit(rule));
    tool("✕", "Delete this rule", () => this.cb.onChange(this.rules.filter((r) => r.name !== rule.name)));

    row.append(mark, show, value, tools, what);
    if (result?.reason) row.append(el("div", "rule-reason", result.reason));
    return row;
  }

  private edit(rule: DesignRule): void {
    const text = (t: RuleTarget | undefined): string => (t && !t.lost ? describeTarget(t, this.parts) : "");
    this.field("quantity").value = rule.quantity;
    this.reflectQuantity();
    this.field("a").value = text(rule.a);
    this.field("b").value = text(rule.b);
    this.field("min").value = rule.min === undefined ? "" : String(rule.min);
    this.field("max").value = rule.max === undefined ? "" : String(rule.max);
    this.field("name").value = rule.name;
    this.field("name").focus();
  }

  renderAnalysis(quantity: RuleQuantity, report: ToleranceReport): void {
    const unit = RULE_UNITS[quantity], out = this.get("analysis"), at = rangeScale(report, this.limits);
    const fact = (label: string, value: string): HTMLElement => {
      const row = el("div", "mass-row");
      row.append(el("span", "mass-label", label), el("span", "mass-value", value));
      return row;
    };
    const between = (r: { min: number; max: number }): string => `${shortNumber(r.min)} … ${shortNumber(r.max)} ${unit}`;

    const range = el("div", "fit-range");
    const mark = (className: string, from: number, to: number | undefined, title: string): void => {
      const m = el("span", className);
      m.style.left = `${at(from)}%`;
      if (to !== undefined) m.style.width = `${at(to) - at(from)}%`;
      m.title = title;
      range.append(m);
    };
    mark("fit-worst", report.worst.min, report.worst.max, between(report.worst));
    mark("fit-likely", report.likely.min, report.likely.max, between(report.likely));
    mark("fit-nominal", report.nominal, undefined, `${shortNumber(report.nominal)} ${unit}`);
    for (const limit of [this.limits.min, this.limits.max]) if (limit !== undefined) mark("fit-limit", limit, undefined, `${shortNumber(limit)} ${unit}`);

    const shares = el("div", "fit-shares");
    const byShare = [...report.shares].sort((a, b) => b.share - a.share);
    for (const s of byShare) {
      const d = report.dimensions.find((x) => x.name === s.name)!, percent = `${Number((100 * s.share).toFixed(1))}%`;
      const row = el("div", "fit-share"), bar = el("span", "fit-bar"), fill = el("span", "fit-fill");
      fill.style.width = `${100 * s.share}%`;
      bar.append(fill);
      row.title = `${s.name} ${shortNumber(d.nominal)} ${d.tolerance}: ${signed(s.atLower)} / ${signed(s.atUpper)} ${unit}`;
      row.append(el("span", "fit-name", s.name), el("span", "fit-tol", d.tolerance), bar, el("span", "fit-percent", percent));
      shares.append(row);
    }
    out.replaceChildren(
      fact("Nominal", `${shortNumber(report.nominal)} ${unit}`),
      fact("Worst case", between(report.worst)),
      fact("Likely range", between(report.likely)),
      ...(report.outside === undefined ? [] : [fact("Expected outside the limits", share(report.outside))]),
      range,
      el("div", "fit-heading", "Share of each dimension"),
      shares,
      ...(report.coupled === undefined ? [] : [el("div", "mass-message", `The dimensions act on each other. Their single effects add up to a result that is off by ${shortNumber(report.coupled)} ${unit}.`)])
    );
  }
}

const signed = (v: number): string => (v > 0 ? "+" : "") + shortNumber(Math.abs(v) < 1e-9 ? 0 : v);
/** A share as a person reads it. Small ones are not rounded to none. */
export const share = (v: number): string => (v <= 0 ? "0%" : v < 1e-6 ? "< 0.0001%" : `${Number((100 * v).toPrecision(2))}%`);
