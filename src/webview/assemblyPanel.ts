import { directionLabel } from "../disassembly";
import { describeTarget, parseTarget } from "../designRules";
import { parseDirection, type ExplodedStep, type ExplodedView } from "../explodedViews";
import type { HostToWebview, Part } from "../protocol";
import { parseLimit, shortNumber } from "./rulesPanel";

const NO_STRAIGHT_WAY = "No straight way out does not mean that assembly is impossible: a part can also be tilted, turned or bent.";

type Removal = Extract<HostToWebview, { type: "removalResult" }>;
type Plan = Extract<HostToWebview, { type: "disassemblyResult" }>;

export interface AssemblyPanelCallbacks {
  onRemoval: (part: string, allowance: number | undefined) => void;
  onPlan: (allowance: number | undefined, base: string | undefined) => void;
  /** The full list after a view was saved or deleted. */
  onChange: (views: ExplodedView[]) => void;
  /** Shows the steps in the view with `played` of them done. 0 puts everything back. */
  onPreview: (steps: ExplodedStep[], played: number) => void;
  /** The Part or solid of what is selected in the view. */
  picked: () => string | undefined;
  /** How far a step that is added by hand moves at first, mm. */
  reach: () => number;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
const list = (names: readonly string[], most = 4): string => (names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", "));
const mm = (v: number): string => `${shortNumber(v)} mm`;

/** Assembly Steps section: what stands in a part's way, in what order the assembly comes apart, and the views saved of it. */
export class AssemblyPanel {
  private views: ExplodedView[] = [];
  private parts: Part[] = [];
  private steps: ExplodedStep[] = [];
  private played = 0;
  /** The saved view that the steps come from, until they are changed. */
  private shown: string | undefined;
  private readonly get: (id: string) => HTMLElement;

  constructor(private readonly panel: HTMLElement, private readonly cb: AssemblyPanelCallbacks) {
    this.get = (id) => panel.querySelector<HTMLElement>(`#assembly-${id}`)!;
    this.get("pick").addEventListener("click", () => {
      const picked = cb.picked();
      if (picked) this.field("part").value = picked;
      else this.say("Select a part in the view first.", true);
    });
    this.get("check").addEventListener("click", () => this.askRemoval());
    this.get("plan").addEventListener("click", () => this.askPlan());
    this.get("add").addEventListener("click", () => this.add());
    this.get("save").addEventListener("click", () => this.save());
    this.field("slider").addEventListener("input", () => this.play(Number(this.field("slider").value)));
    this.renderSteps();
  }

  setEligible(eligible: boolean): void { this.panel.hidden = !eligible; }

  renderParts(parts: Part[]): void {
    this.parts = parts;
    this.get("parts").replaceChildren(...parts.filter((p) => p.volumes.length).map((p) => { const o = document.createElement("option"); o.value = p.name; return o; }));
    this.renderSteps();
  }

  load(views: ExplodedView[]): void {
    this.views = views;
    const now = views.find((v) => v.name === this.shown);
    if (now) this.steps = now.steps;
    else this.shown = undefined;
    this.renderSteps();
    this.renderViews();
  }

  /** The model in the view was replaced, or something else moves its parts now. */
  reset(rebuilt: boolean): void {
    if (rebuilt) {
      this.say("");
      this.get("answer").replaceChildren();
      // Solids may have other numbers now. A saved view comes back from the host with the right ones.
      if (!this.shown && this.steps.some((s) => s.move.some((t) => t.id))) this.steps = [];
    }
    this.played = 0;
    this.renderSteps();
  }

  say(text: string, isError = false): void {
    const state = this.get("state");
    state.textContent = text;
    state.className = isError ? "mass-message mass-message-error" : "mass-message";
    state.hidden = text === "";
  }

  private field(name: string): HTMLInputElement { return this.get(name) as HTMLInputElement; }

  private allowance(): number | undefined | null {
    const v = parseLimit(this.field("allowance").value);
    if (v === null || (v !== undefined && v < 0)) { this.say("The overlap to ignore must be 0 or more.", true); return null; }
    return v;
  }

  private askRemoval(): void {
    const part = this.field("part").value.trim(), allowance = this.allowance();
    if (allowance === null) return;
    if (!part) return this.say("Choose the part to take out.", true);
    this.wait();
    this.cb.onRemoval(part, allowance);
  }

  private askPlan(): void {
    const allowance = this.allowance();
    if (allowance === null) return;
    this.wait();
    this.cb.onPlan(allowance, this.field("base").value.trim() || undefined);
  }

  private wait(): void {
    this.say("Comparing the parts… A large assembly takes a minute or two.");
    this.get("answer").replaceChildren();
  }

  private nameOf(units: Plan["report"]["units"]): (id: string) => string {
    return (id) => units.find((u) => u.id === id)?.name ?? id;
  }

  private note(report: { confirmed: boolean; warnings: string[] }): HTMLElement[] {
    return [...report.warnings, ...(report.confirmed ? [] : ["Some ways were compared with triangles only, not with the exact shapes."])].map((w) => el("div", "assembly-note", w));
  }

  showRemoval({ part, report }: Removal): void {
    this.say("");
    const name = this.nameOf(report.units), out: HTMLElement[] = [], [first, ...others] = report.ways;
    const show = (title: string, steps: ExplodedStep[]): HTMLElement => {
      const b = el("button", "assembly-show", title) as HTMLButtonElement;
      b.type = "button";
      b.addEventListener("click", () => this.take(steps));
      return b;
    };
    if (first) {
      out.push(el("div", "assembly-verdict", `${part} comes out along ${first.label}. It is clear after ${mm(first.travel)}.`));
      if (others.length) out.push(el("div", "assembly-note", `Also free: ${list(others.map((w) => w.label), 6)}.`));
      if (first.ignored.length) out.push(el("div", "assembly-note", `It brushes past ${list(first.ignored.map((b) => `${name(b.id)} (${mm(b.width)})`))}.`));
      out.push(show("Show it", [{ move: [parseTarget(part, this.parts)], direction: first.direction, distance: Math.max(first.travel * 1.2, this.cb.reach() / 5) }]));
    } else if (report.after?.then) {
      const { before, then } = report.after, blocking = before.flatMap((s) => s.move.map((t) => describeTarget(t, this.parts)));
      out.push(el("div", "assembly-verdict", `${part} comes out along ${directionLabel(then.direction)}, after: ${list(blocking)}.`));
      out.push(show("Show the steps", [...before, then]));
    } else {
      out.push(el("div", "assembly-verdict", `${part} has no straight way out.`), el("div", "assembly-note", NO_STRAIGHT_WAY));
    }
    if (!first) {
      const rows = el("div", "assembly-blocked");
      for (const b of report.blocked) rows.append(el("span", "assembly-way", b.label), el("span", "", list(b.by.map((o) => (o.free < 0.01 ? name(o.id) : `${name(o.id)} (${mm(o.free)})`)), 2)));
      const more = el("details", "assembly-note");
      more.append(el("summary", "", "What is in the way, and how far off"), rows);
      out.push(more);
    }
    if (report.overlapping.length) out.push(el("div", "assembly-note", `It overlaps where it stands: ${list(report.overlapping.map((o) => `${name(o.id)} (${mm(o.depth)})`))}.`));
    this.get("answer").replaceChildren(...out, ...this.note(report));
  }

  showPlan({ steps, report }: Plan): void {
    this.say("");
    const name = this.nameOf(report.units), out: HTMLElement[] = [];
    out.push(el("div", "assembly-verdict", steps.length ? `Steps: ${steps.length}. ${name(report.base)} stays in place.` : "No part has a straight way out."));
    if (report.stuck.length) {
      out.push(el("div", "assembly-note", `No straight way out: ${list(report.stuck.map((s) => `${name(s.id)} (held by ${list(s.by.map(name), 2)})`))}.`), el("div", "assembly-note", NO_STRAIGHT_WAY));
    }
    if (report.overlapping.length) out.push(el("div", "assembly-note", `Overlapping where they stand: ${list(report.overlapping.map((o) => `${name(o.a)} and ${name(o.b)} (${mm(o.depth)})`), 3)}.`));
    this.get("answer").replaceChildren(...out, ...this.note(report));
    if (steps.length) this.take(steps);
  }

  /** Puts steps into the list and shows all of them done. */
  private take(steps: ExplodedStep[], name?: string): void {
    this.steps = steps;
    this.shown = name;
    this.field("name").value = name ?? "";
    this.play(steps.length);
    this.renderSteps();
  }

  private play(played: number): void {
    this.played = played;
    this.cb.onPreview(this.steps, played);
    this.reflect();
  }

  /** A change by hand: the steps are no longer those of the saved view. */
  private edit(steps: ExplodedStep[]): void {
    this.steps = steps;
    this.shown = undefined;
    this.play(Math.min(this.played, steps.length));
    this.renderSteps();
  }

  private add(): void {
    const part = this.field("part").value.trim();
    if (!part) return this.say("Choose the part that the new step moves.", true);
    try {
      const target = parseTarget(part, this.parts);
      if (target.id && !target.id.startsWith("solid-")) throw new Error("Only parts and solids can move.");
      this.played = this.steps.length + 1;
      this.edit([...this.steps, { move: [target], direction: this.steps[this.steps.length - 1]?.direction ?? [0, 0, 1], distance: Number(shortNumber(this.cb.reach())) }]);
      this.say("");
    } catch (e) { this.say((e as Error).message, true); }
  }

  private save(): void {
    const name = this.field("name").value.trim();
    if (!name) { this.say("Give the view a name.", true); this.field("name").focus(); return; }
    const view: ExplodedView = { name, steps: this.steps }, at = this.views.findIndex((v) => v.name === name);
    this.shown = name;
    this.say("");
    this.cb.onChange(at < 0 ? [...this.views, view] : this.views.map((v, i) => (i === at ? view : v)));
  }

  private reflect(): void {
    const n = this.steps.length, slider = this.field("slider");
    slider.max = String(n);
    slider.value = String(this.played);
    this.get("progress").textContent = this.played <= 0 ? "Assembled" : `Step ${Math.ceil(this.played)} of ${n}`;
    [...this.get("steps").children].forEach((row, i) => row.classList.toggle("assembly-current", i === Math.ceil(this.played) - 1));
  }

  private renderSteps(): void {
    this.get("player").hidden = this.steps.length === 0;
    this.get("steps").replaceChildren(...this.steps.map((s, i) => this.row(s, i)));
    this.reflect();
  }

  private row(step: ExplodedStep, i: number): HTMLElement {
    const row = el("div", "assembly-step"), names = step.move.map((t) => describeTarget(t, this.parts));
    const change = (next: ExplodedStep): void => this.edit(this.steps.map((s, k) => (k === i ? next : s)));
    const what = el("button", "assembly-name", list(names, 3)) as HTMLButtonElement;
    what.type = "button";
    what.title = names.join(", ");
    what.addEventListener("click", () => this.play(i + 1));
    const input = (value: string, title: string, read: (text: string) => void): HTMLInputElement => {
      const f = el("input", "assembly-input") as HTMLInputElement;
      f.value = value;
      f.title = title;
      f.setAttribute("aria-label", title);
      f.addEventListener("change", () => {
        try { read(f.value); this.say(""); } catch (e) { f.value = value; this.say((e as Error).message, true); }
      });
      return f;
    };
    const along = input(directionLabel(step.direction), "Direction: +Z, −X, or three numbers", (text) => {
      const d = parseDirection(text), size = Math.hypot(...d);
      change({ ...step, direction: [d[0] / size, d[1] / size, d[2] / size] });
    });
    const far = input(shortNumber(step.distance), "Distance in mm", (text) => {
      const v = parseLimit(text);
      if (!v || v < 0) throw new Error("The distance must be a number above 0.");
      change({ ...step, distance: v });
    });
    const tools = el("span", "rule-tools");
    const tool = (text: string, title: string, disabled: boolean, run: () => void): void => {
      const b = el("button", "rule-tool", text) as HTMLButtonElement;
      b.type = "button";
      b.title = title;
      b.disabled = disabled;
      b.addEventListener("click", run);
      tools.append(b);
    };
    tool("↑", "Move this step up", i === 0, () => { const next = [...this.steps]; next.splice(i - 1, 0, ...next.splice(i, 1)); this.edit(next); });
    tool("✕", "Delete this step", false, () => this.edit(this.steps.filter((_, k) => k !== i)));
    row.append(el("span", "assembly-number", String(i + 1)), what, along, far, tools);
    return row;
  }

  private renderViews(): void {
    this.get("views").replaceChildren(...(this.views.length ? [el("div", "fit-heading", "Saved exploded views")] : []), ...this.views.map((v) => {
      const row = el("div", "assembly-view"), show = el("button", "rule-name", v.name) as HTMLButtonElement, del = el("button", "rule-tool", "✕") as HTMLButtonElement;
      row.dataset.view = v.name;
      show.type = del.type = "button";
      show.title = "Show this exploded view";
      show.addEventListener("click", () => this.take(v.steps, v.name));
      del.title = "Delete this exploded view";
      del.addEventListener("click", () => this.cb.onChange(this.views.filter((x) => x.name !== v.name)));
      row.append(show, el("span", "rule-value", `Steps: ${v.steps.length}`), del);
      return row;
    }));
  }
}
