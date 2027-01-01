import type { Part } from "../protocol";
import { carriedParts, openReviews, type PartsRevision, type RevisionChoices, type RevisionEntityMatch } from "../partsRevision";

const STATUS: Record<PartsRevision["parts"][number]["status"], string> = { kept: "Kept", partly: "Partly kept", review: "Needs review", lost: "Not found" };

/**
 * Lists how each Part of the previous revision fares in this file and applies
 * the result once everything under review has an answer.
 */
export class PartsRevisionPanel {
  private choices: RevisionChoices = {};

  constructor(
    private readonly root: HTMLElement,
    private readonly cb: { onShow(ids: string[]): void; onApply(parts: Part[], left: string[]): void; names(): string[] }
  ) {}

  close(): void {
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  message(text: string, isError = false): void {
    this.root.hidden = false;
    const line = this.line(text, isError ? "parts-revision-note error" : "parts-revision-note");
    this.root.replaceChildren(line, ...(isError ? [this.button("Close", () => this.close())] : []));
  }

  show(previousName: string, parts: Part[], revision: PartsRevision, warnings: string[]): void {
    this.choices = {};
    this.root.hidden = false;
    const apply = this.button("Carry Parts", () => {
      const { parts: carried, left } = carriedParts(parts, revision, this.choices);
      this.close();
      this.cb.onApply(carried, left);
    });
    apply.classList.add("panel-primary-btn");
    const open = this.line("", "parts-revision-note");
    const refresh = (): void => {
      const n = openReviews(revision, this.choices).length;
      const nothing = !carriedParts(parts, revision, this.choices).parts.length;
      apply.disabled = n > 0 || nothing;
      open.textContent = n ? `${n} to decide` : nothing ? "Nothing to carry" : "";
    };
    const existing = new Set(this.cb.names());
    const replaced = parts.filter((p) => existing.has(p.name)).map((p) => p.name);
    const list = document.createElement("ul");
    for (const p of revision.parts) {
      const item = document.createElement("li");
      const head = document.createElement("div");
      head.className = "parts-revision-head";
      const status = this.line(STATUS[p.status], "parts-revision-status");
      status.classList.add(p.status);
      head.append(this.line(p.name, "parts-revision-name"), status);
      item.append(head, ...p.entities.filter((m) => m.status !== "same").map((m) => this.entity(m, refresh)));
      list.append(item);
    }
    const actions = document.createElement("div");
    actions.className = "parts-revision-actions";
    actions.append(apply, this.button("Cancel", () => this.close()), open);
    this.root.replaceChildren(
      this.line(`Parts of ${previousName}`, "parts-revision-title"),
      ...(revision.frame.text ? [this.line(`Note: ${revision.frame.text}.`, "parts-revision-note")] : []),
      ...warnings.map((w) => this.line(w, "parts-revision-note")),
      ...(replaced.length ? [this.line(`Replaces the Parts of the same name here: ${replaced.join(", ")}.`, "parts-revision-note")] : []),
      list,
      actions
    );
    refresh();
  }

  private entity(m: RevisionEntityMatch, refresh: () => void): HTMLElement {
    const row = document.createElement("div");
    row.className = "parts-revision-entity";
    if (m.status !== "review") {
      row.append(this.line([m.id, m.text].filter(Boolean).join(": "), "parts-revision-note"));
      if (m.newIds.length) row.append(this.button("Show", () => this.cb.onShow(m.newIds)));
      return row;
    }
    const select = document.createElement("select");
    select.setAttribute("aria-label", `New entity for ${m.id}`);
    select.add(new Option("Choose…", ""));
    m.options!.forEach((o, i) => select.add(new Option(`${o.ids.join(" + ")} (${o.text})`, String(i))));
    select.add(new Option("Leave it out", "none"));
    select.addEventListener("change", () => {
      const option = select.value === "" || select.value === "none" ? undefined : m.options![Number(select.value)]!;
      if (select.value === "") delete this.choices[m.id];
      else this.choices[m.id] = option?.ids ?? [];
      // The choice is easier to judge in the view than by its number.
      if (option) this.cb.onShow(option.ids);
      refresh();
    });
    row.classList.add("question");
    row.append(this.line(`${m.id}: ${m.text}`, "parts-revision-note"), select);
    return row;
  }

  private line(text: string, className: string): HTMLElement {
    const e = document.createElement("span");
    e.className = className;
    e.textContent = text;
    return e;
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }
}
