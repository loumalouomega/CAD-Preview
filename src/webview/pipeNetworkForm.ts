/**
 * The table of a pipe network in the Edits panel: a text box, a file to fill it
 * from, and under it either what is wrong on which line or what the network
 * comes to. DOM only; the table itself is read by `pipeTable.ts`.
 */
import type { PipeNetworkOp } from "../editOps";
import { describePipeNetwork, planPipeNetwork } from "../pipeNetwork";
import { pipeTableErrorText, readPipeTable } from "../pipeTable";

export type PipeSizes = Pick<PipeNetworkOp, "diameter" | "thickness" | "create">;

const SHOWN = 5;

/** What the form says about a table, one line each. */
export function pipeTableReport(text: string, sizes: PipeSizes, values: Record<string, number>): { ok: boolean; lines: string[] } {
  const read = readPipeTable(text, sizes, values);
  if ("errors" in read) {
    const more = read.errors.length - SHOWN;
    return { ok: false, lines: [...read.errors.slice(0, SHOWN).map(pipeTableErrorText), ...(more > 0 ? [`${more} more.`] : [])] };
  }
  const plan = planPipeNetwork(read.op);
  if (Array.isArray(plan)) return { ok: false, lines: plan.map((p) => p.message) };
  const show = (n: number): string => String(Number(n.toPrecision(6)));
  return {
    ok: true,
    lines: [
      describePipeNetwork(read.op),
      ...plan.totals.map((t) => `Pipe ⌀${show(t.diameter)} × ${show(t.thickness)}, length ${show(t.length)}`),
      plan.ends.length > 0 ? `Open ends: ${plan.ends.slice(0, 12).map((e) => e.node).join(", ")}${plan.ends.length > 12 ? ", …" : ""}` : "No open ends",
      ...(plan.groups > 1 ? [`${plan.groups} separate networks`] : []),
      ...plan.notes,
    ],
  };
}

/** The text box with its file button and report. `sizes` reads the other fields of the form. */
export function pipeTableField(text: string, sizes: () => PipeSizes, values: () => Record<string, number>): { element: HTMLElement; text: () => string; refresh: () => void } {
  const element = document.createElement("div");
  element.className = "pipe-table";
  const label = document.createElement("label");
  label.className = "ui-field ui-field-block";
  const name = document.createElement("span");
  name.className = "compose-label";
  name.textContent = "Table";
  const box = document.createElement("textarea");
  box.className = "pipe-table-text";
  box.dataset.name = "pipeTable";
  box.rows = 9;
  box.spellcheck = false;
  box.value = text;
  box.title = "One node or run on each line. A node can start from another node, and its bend radius is measured on the axis.";
  label.append(name, box);
  const report = document.createElement("div");
  report.className = "pipe-table-report";
  report.setAttribute("role", "status");
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".csv,.txt";
  file.hidden = true;
  const load = document.createElement("button");
  load.type = "button";
  load.className = "pipe-table-load";
  load.textContent = "Load file…";
  load.title = "Fill the table from a CSV file or a SHAPER pipe network file";
  load.addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (chosen) void chosen.text().then((t) => { box.value = t; box.dispatchEvent(new Event("input", { bubbles: true })); });
  });
  const refresh = (): void => {
    const { ok, lines } = pipeTableReport(box.value, sizes(), values());
    report.classList.toggle("pipe-table-wrong", !ok);
    report.replaceChildren(...lines.map((l) => { const row = document.createElement("div"); row.textContent = l; return row; }));
  };
  element.append(label, load, file, report);
  return { element, text: () => box.value, refresh };
}
