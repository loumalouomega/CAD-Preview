/**
 * Export Drawing Sheet settings form (roadmap "Drawing-sheet settings and
 * reusable templates") — a small standalone webview panel replacing the two
 * quick-picks: template, views, projection, paper, scale (auto / standard /
 * custom ratio), title and title-block fields, and format. It only COLLECTS
 * settings; `provider.ts` resolves them through the same `resolveSheetSettings`
 * the `export_drawing_sheet` MCP tool uses, so the two paths cannot drift.
 *
 * Resolves to the chosen settings, or `undefined` on Cancel / close. "Save as
 * template…" is delegated to the caller (it owns the name prompt and the
 * library file) and re-renders the template list.
 *
 * The panel HTML/client script lives in the vscode-free
 * `drawingSheetFormHtml.ts` so `test:webview` can drive the real form DOM and
 * script through the fixture generator instead of only the integration seam.
 */
import * as vscode from "vscode";
import { getNonce } from "./nonce";
import { drawingSheetFormHtml, type DrawingSheetFormHtmlOptions } from "./drawingSheetFormHtml";
import { canonicalViewNames, type SheetSettingsInput } from "./sheetSettings";
import type { SheetTemplate } from "./sheetTemplates";

export interface SheetFormOptions extends DrawingSheetFormHtmlOptions {
  templates: () => Promise<Array<SheetTemplate & { readOnly: boolean }>>;
  /** Lets the user choose a `.pat` file and reads the names of its patterns. */
  pickHatchFile: () => Promise<{ file: string; names: string[]; skipped: string[] } | undefined>;
  /** Persist a template from the current form values; returns its saved name or undefined. */
  saveTemplate: (settings: SheetSettingsInput) => Promise<string | undefined>;
}

/** Test-only: when set, the form is not shown and this answer is returned. */
export let testSheetFormAnswer: ((opts: SheetFormOptions) => Promise<SheetSettingsInput | undefined>) | undefined;
export function setTestSheetFormAnswer(fn: typeof testSheetFormAnswer): void {
  testSheetFormAnswer = fn;
}

export async function showDrawingSheetForm(opts: SheetFormOptions): Promise<SheetSettingsInput | undefined> {
  if (testSheetFormAnswer) return testSheetFormAnswer(opts);
  const panel = vscode.window.createWebviewPanel("cadPreviewDrawingSheet", "Export Drawing Sheet", vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [],
  });
  panel.webview.html = drawingSheetFormHtml(opts, getNonce());

  return new Promise<SheetSettingsInput | undefined>((resolve) => {
    let done = false;
    const finish = (v: SheetSettingsInput | undefined) => {
      if (done) return;
      done = true;
      resolve(v);
      panel.dispose();
    };
    const sendTemplates = async () => void panel.webview.postMessage({
      type: "templates", templates: (await opts.templates()).map((t) => (t.views ? { ...t, views: canonicalViewNames(t.views) } : t)),
    });
    panel.onDidDispose(() => finish(undefined));
    panel.webview.onDidReceiveMessage(async (msg: { type: string; settings?: SheetSettingsInput }) => {
      if (msg.type === "ready") await sendTemplates();
      else if (msg.type === "export") finish(msg.settings);
      else if (msg.type === "cancel") finish(undefined);
      else if (msg.type === "pickHatchFile") {
        const picked = await opts.pickHatchFile().catch((err: unknown) => ({ problem: err instanceof Error ? err.message : String(err) }));
        if (picked) void panel.webview.postMessage({ type: "hatchFile", ...picked });
      } else if (msg.type === "saveTemplate" && msg.settings) {
        const name = await opts.saveTemplate(msg.settings);
        if (name) {
          await sendTemplates();
          void vscode.window.showInformationMessage(vscode.l10n.t("Saved drawing-sheet template \"{0}\".", name));
        }
      }
    });
  });
}
