/**
 * Drives VS Code's modal UI from inside the integration suite.
 *
 * **Why stubbing `vscode.window.*` works, and why it is the right seam.** The
 * suite is bundled with `external: ["vscode"]`, so at runtime it
 * `require("vscode")` and receives the SAME module singleton the extension
 * itself holds — assigning `vscode.window.showQuickPick` here changes what
 * `provider.ts` calls. This is the standard VS Code extension-testing pattern
 * (normally spelled with sinon) and needs **zero production changes**.
 *
 * The alternative seams were considered and are worse: `provider.ts`'s modal
 * calls are not centralized enough to intercept at the helper level
 * (`promptSaveAndWrite`/`pickExportUnit` cover the destination and unit steps,
 * but ~8 more inline `vscode.window.*` calls make the format/view/import
 * choices, and both helpers are `private`), and no command accepts arguments —
 * `withSession` returns a zero-arg closure, so `executeCommand` cannot smuggle
 * a test value in.
 *
 * **A quick-pick response selects from the REAL offered list by label, never by
 * constructing the item.** Fabricating the item the provider expects would let
 * a test pass even if the picker no longer offers it — the picker's contents
 * are half of what is being tested. `pick("STL")` fails loudly if nothing
 * labelled "STL" was offered.
 *
 * **An exhausted queue fails loudly rather than returning `undefined`.**
 * `undefined` is VS Code's "user cancelled" signal, so a silently-empty queue
 * would turn missing test setup into a *passing* no-op — the exact false-pass
 * class that produced two bogus green assertions in the webview harness.
 */
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

/** One scripted answer to a modal prompt. */
export type ModalAnswer =
  /** Choose the offered quick-pick item (or message-box button) whose label equals (or contains) this. */
  | { kind: "pick"; label: string }
  /** Answer a save dialog with this filesystem path. */
  | { kind: "save"; path: string }
  /** Answer an open dialog with these filesystem paths. */
  | { kind: "open"; paths: string[] }
  /** Answer an input box with this text. */
  | { kind: "input"; value: string }
  /** Simulate Escape / dismissal on whichever modal comes next. */
  | { kind: "cancel" };

export const pick = (label: string): ModalAnswer => ({ kind: "pick", label });
export const save = (path: string): ModalAnswer => ({ kind: "save", path });
export const open = (...paths: string[]): ModalAnswer => ({ kind: "open", paths });
export const input = (value: string): ModalAnswer => ({ kind: "input", value });
/** When set, an information message offering a button with this label is answered by pressing it. */
export let infoButtonAnswer: string | undefined;
export function setInfoButtonAnswer(label: string | undefined): void {
  infoButtonAnswer = label;
}

export const cancel = (): ModalAnswer => ({ kind: "cancel" });

/** What the user was actually shown — assertable, not just the outcome. */
export interface ModalRecord {
  quickPicks: Array<{ placeHolder?: string; labels: string[] }>;
  saveDialogs: Array<{ defaultPath?: string; filters?: Record<string, string[]> }>;
  openDialogs: Array<{ openLabel?: string; filters?: Record<string, string[]> }>;
  inputBoxes: Array<{ title?: string; prompt?: string; placeHolder?: string }>;
  warnings: Array<{ message: string; buttons: string[] }>;
  errors: string[];
  /** `showInformationMessage` text, e.g. batch export's "N ok, M failed" tally.
   *  Not queued — it is an outcome, not a prompt. */
  infos: string[];
  /** Answers still unconsumed when `restore()` ran — a test that over-scripted. */
  leftover: number;
}

export interface ModalSession {
  record: ModalRecord;
  restore: () => void;
}

const labelOf = (item: unknown): string =>
  typeof item === "string" ? item : String((item as { label?: unknown })?.label ?? "");

/**
 * Scripted answers stay written in the English source labels; when the
 * integration run is launched in another locale (`CAD_PREVIEW_TEST_LOCALE=es`
 * passes `--locale=es`), the extension's real quick-pick/warning labels are
 * translated through `vscode.l10n`. Translate the expected label through the
 * same bundle so the stub still selects from the REAL offered list by label
 * (never by constructing an item) without duplicating a catalogue in the test
 * suite. Exact/substring English matches stay first, so an unlocalized label
 * (product names, format ids) is unaffected.
 */
let labelAliasCache: { locale: string; pairs: Array<[string, string]> } | null = null;
function translatedLabelAliases(want: string): string[] {
  const locale = String(vscode.env.language ?? "en").toLowerCase().split("-")[0];
  if (locale === "en") return [];
  try {
    if (!labelAliasCache || labelAliasCache.locale !== locale) {
      const ext = vscode.extensions.getExtension("kratos-multiphysics.cad-preview");
      const root = ext?.extensionPath ?? path.resolve(__dirname, "..", "..", "..");
      const raw = JSON.parse(fs.readFileSync(path.join(root, "l10n", `bundle.l10n.${locale}.json`), "utf8")) as Record<string, unknown>;
      const pairs: Array<[string, string]> = [];
      for (const [en, tr] of Object.entries(raw)) if (typeof tr === "string" && tr.length > 0) pairs.push([en, tr]);
      labelAliasCache = { locale, pairs };
    }
    const aliases = new Set<string>();
    for (const [en, tr] of labelAliasCache.pairs) {
      if (en === want || en.includes(want) || en.toLowerCase().includes(want.toLowerCase())) aliases.add(tr);
    }
    return [...aliases];
  } catch {
    return [];
  }
}

/** True when a recorded label list contains the English source label or its active-locale translation. */
export function labelOffered(labels: readonly string[], want: string): boolean {
  if (labels.some((l) => l === want || l.includes(want))) return true;
  const aliases = translatedLabelAliases(want);
  return labels.some((l) => aliases.some((alias) => l === alias || l.includes(alias)));
}

/** True when a recorded message contains the English source fragment or its translation in the active locale. */
export function messageIncludes(text: string, want: string): boolean {
  if (text.includes(want)) return true;
  const aliases = translatedLabelAliases(want);
  return aliases.some((alias) => !alias.includes("{") && text.includes(alias));
}

function findLabelled<T>(items: readonly T[], want: string): T | undefined {
  const direct = items.find((i) => labelOf(i) === want) ?? items.find((i) => labelOf(i).includes(want));
  if (direct !== undefined) return direct;
  const aliases = translatedLabelAliases(want);
  for (const alias of aliases) {
    const hit = items.find((i) => labelOf(i) === alias) ?? items.find((i) => labelOf(i).includes(alias));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * Installs stubs for the duration of one test case. ALWAYS call `restore()` in a
 * `finally` — these are process-global mutations on a shared singleton, so a
 * leaked stub would corrupt every later case.
 */
export function installModalStubs(answers: ModalAnswer[]): ModalSession {
  const queue = [...answers];
  const record: ModalRecord = { quickPicks: [], saveDialogs: [], openDialogs: [], inputBoxes: [], warnings: [], errors: [], infos: [], leftover: 0 };

  const win = vscode.window as unknown as Record<string, unknown>;
  const original = {
    showQuickPick: win.showQuickPick,
    showSaveDialog: win.showSaveDialog,
    showOpenDialog: win.showOpenDialog,
    showInputBox: win.showInputBox,
    showWarningMessage: win.showWarningMessage,
    showErrorMessage: win.showErrorMessage,
    showInformationMessage: win.showInformationMessage,
  };

  const next = (expected: ModalAnswer["kind"], context: string): ModalAnswer => {
    const answer = queue.shift();
    if (!answer) {
      throw new Error(
        `Modal stub: the extension opened a ${expected} (${context}) but no answer was scripted. ` +
          `Add one to installModalStubs(...) — returning undefined here would silently look like a user cancellation.`
      );
    }
    if (answer.kind !== expected && answer.kind !== "cancel") {
      throw new Error(`Modal stub: expected to answer a ${expected} (${context}) but the next scripted answer is "${answer.kind}".`);
    }
    return answer;
  };

  // The real signatures are heavily overloaded; a cast is unavoidable here and
  // is contained to these four assignments.
  win.showQuickPick = async (items: unknown, options?: { placeHolder?: string }) => {
    const resolved = (await items) as unknown[];
    const labels = resolved.map(labelOf);
    record.quickPicks.push({ placeHolder: options?.placeHolder, labels });
    const answer = next("pick", options?.placeHolder ?? "no placeholder");
    if (answer.kind === "cancel") return undefined;
    const hit = findLabelled(resolved, answer.label);
    if (!hit) {
      throw new Error(
        `Modal stub: nothing labelled "${answer.label}" was offered by the quick-pick ` +
          `(${options?.placeHolder ?? "no placeholder"}). Offered: ${JSON.stringify(labels)}`
      );
    }
    return hit;
  };

  win.showSaveDialog = async (options?: { defaultUri?: vscode.Uri; filters?: Record<string, string[]> }) => {
    record.saveDialogs.push({ defaultPath: options?.defaultUri?.fsPath, filters: options?.filters });
    const answer = next("save", options?.defaultUri?.fsPath ?? "no default");
    return answer.kind === "cancel" ? undefined : vscode.Uri.file(answer.path);
  };

  win.showOpenDialog = async (options?: { openLabel?: string; filters?: Record<string, string[]> }) => {
    record.openDialogs.push({ openLabel: options?.openLabel, filters: options?.filters });
    const answer = next("open", options?.openLabel ?? "no label");
    return answer.kind === "cancel" ? undefined : answer.paths.map((p) => vscode.Uri.file(p));
  };

  /**
   * An input box is a PROMPT with a free-text answer, so it gets its own
   * answer kind rather than reusing the quick-pick's label match — the text is
   * the thing under test (a macro name, a preset name, a template name).
   *
   * The provider's own `validateInput` is honoured: a scripted value the
   * provider would refuse throws HERE rather than being handed over, because
   * the provider treats a rejected input as "the user dismissed the box" and
   * the flow would then quietly do nothing — a test that passes without
   * exercising the write it was written for.
   */
  win.showInputBox = async (options?: {
    title?: string;
    prompt?: string;
    placeHolder?: string;
    value?: string;
    validateInput?: (v: string) => string | undefined | null;
  }) => {
    record.inputBoxes.push({ title: options?.title, prompt: options?.prompt, placeHolder: options?.placeHolder });
    const answer = next("input", options?.prompt ?? options?.title ?? "no prompt");
    if (answer.kind === "cancel") return undefined;
    const rejection = options?.validateInput?.(answer.value);
    if (typeof rejection === "string") {
      throw new Error(`Modal stub: the input box rejected "${answer.value}" — ${rejection}`);
    }
    return answer.value;
  };

  // Not queued: error messages are fire-and-forget (`void showErrorMessage(...)`)
  // and are an OUTCOME to assert on, not a prompt to answer.
  win.showErrorMessage = async (message: string) => {
    record.errors.push(message);
    return undefined;
  };

  // Also an outcome, not a prompt. Swallowed so a command's success tally
  // cannot itself pop a modal that would stall a headless run — and recorded,
  // because "N ok, M failed" is the cheapest possible diagnosis of a batch run
  // that produced fewer files than expected.
  //
  // Deliberately NOT extending this to `createWebviewPanel`: wrapping that
  // core API to capture a report panel's HTML broke the three webview-driven
  // mesh-save recovery cases, which post through a real panel. The tally alone
  // distinguishes "the good file failed" from "the good file was skipped".
  win.showInformationMessage = async (message: string, ...items: unknown[]) => {
    record.infos.push(String(message));
    // A button is only pressed when the test asked for it (`infoButtonAnswer`); otherwise it is dismissed.
    const want = infoButtonAnswer;
    return want === undefined ? undefined : findLabelled(items, want);
  };

  // Queued like a quick-pick: the in-place-save confirmation is a modal
  // warning with action buttons, answered by button label the same way a
  // quick-pick answer selects by item label.
  win.showWarningMessage = async (message: string, _options?: unknown, ...items: unknown[]) => {
    const buttons = items.map(labelOf);
    record.warnings.push({ message, buttons });
    const answer = next("pick", "warning message");
    if (answer.kind === "cancel") return undefined;
    const hit = findLabelled(items, answer.label);
    if (!hit) {
      throw new Error(
        `Modal stub: no warning button labelled "${answer.label}" was offered. Offered: ${JSON.stringify(buttons)}`
      );
    }
    return hit;
  };

  return {
    record,
    restore: () => {
      record.leftover = queue.length;
      Object.assign(win, original);
    },
  };
}

/** Waits until `predicate()` holds or `timeoutMs` elapses; returns whether it held. */
export async function waitFor(predicate: () => boolean, timeoutMs = 20000, stepMs = 100): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return predicate();
}

/** Waits for a file to exist and be non-empty (writes are async and debounced). */
export const waitForFile = (p: string, timeoutMs = 20000): Promise<boolean> =>
  waitFor(() => fs.existsSync(p) && fs.statSync(p).size > 0, timeoutMs);
