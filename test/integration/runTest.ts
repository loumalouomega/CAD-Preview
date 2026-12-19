/**
 * Launches a real VS Code with this extension loaded and runs
 * `suite/index.ts` inside it (`@vscode/test-electron`).
 *
 * Requires a display server. On a headless Linux CI box that means
 * `xvfb-run -a npm run test:integration`; the workflow does this.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runTests } from "@vscode/test-electron";

/**
 * Language packs installed under `.vscode-test/extensions` are discovered by
 * VS Code into `<user-data-dir>/languagepacks.json` *during* the first launch,
 * after the main process has already resolved NLS for that window — so a fresh
 * per-run user-data-dir would always start in English even with `--locale=es`
 * and the pack installed. Pre-seed the same file VS Code writes (identical
 * schema, md5(id + version) hash) from the installed pack so the single test
 * launch resolves the requested locale. The heading comment in
 * `test/integration/suite/index.ts` explains the local/CI setup.
 */
function seedLanguagePack(userDataDir: string, locale: string, repoRoot: string): boolean {
  const extensionsRoot = path.join(repoRoot, ".vscode-test", "extensions");
  let entries: string[];
  try {
    entries = fs.readdirSync(extensionsRoot);
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const dir = path.join(extensionsRoot, entry);
    let manifest: {
      name?: string;
      publisher?: string;
      version?: string;
      contributes?: { localizations?: Array<{ languageId?: string; languageName?: string; localizedLanguageName?: string; translations?: Array<{ id?: string; path?: string }> }> };
    };
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const localizations = manifest.contributes?.localizations;
    if (!Array.isArray(localizations) || typeof manifest.name !== "string" || typeof manifest.publisher !== "string" || typeof manifest.version !== "string") continue;
    for (const loc of localizations) {
      if (loc?.languageId !== locale || !Array.isArray(loc.translations) || loc.translations.length === 0) continue;
      if (!loc.translations.every((tr) => typeof tr?.id === "string" && typeof tr?.path === "string")) continue;
      const id = `${manifest.publisher}.${manifest.name}`.toLowerCase();
      const translations: Record<string, string> = {};
      for (const tr of loc.translations) translations[tr.id as string] = path.join(dir, tr.path as string);
      const hash = crypto.createHash("md5").update(id).update(manifest.version).digest("hex");
      const data = {
        [locale]: {
          hash,
          extensions: [{ extensionIdentifier: { id }, version: manifest.version }],
          translations,
          label: loc.localizedLanguageName ?? loc.languageName ?? locale,
        },
      };
      fs.writeFileSync(path.join(userDataDir, "languagepacks.json"), JSON.stringify(data), "utf8");
      return true;
    }
  }
  return false;
}

async function main(): Promise<void> {
  // This file is bundled to `test/integration/.build/`, so the repo root is
  // three levels up — the same cwd-independent anchoring `fixtures-entry.ts`
  // documents for its own bundled output.
  const extensionDevelopmentPath = path.resolve(__dirname, "..", "..", "..");
  const extensionTestsPath = path.resolve(__dirname, "suite.js");

  // A fresh user-data dir per run. `@vscode/test-electron` otherwise reuses
  // `.vscode-test/user-data`, whose persisted workspace state survives across
  // runs on the same machine: deleted `/tmp/cad-preview-integration-*` dirs
  // linger as dead workspace roots (visible as "Ignoring the error while
  // validating workspace folder ... ENOENT" noise), and the Models-view case
  // would inherit whatever folders a previous run left behind instead of the
  // workspace it assumes.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cad-preview-vscode-user-data-"));
  // Multilingual UI probe step 2: `CAD_PREVIEW_TEST_LOCALE=es` launches the
  // window in that locale with `--locale`. The language pack must be installed
  // under `.vscode-test/extensions` (e.g. `code --extensions-dir .vscode-test/extensions
  // --install-extension ms-ceintl.vscode-language-pack-es`); seed the
  // `languagepacks.json` VS Code would write so the fresh per-run user-data dir
  // resolves the locale on its first launch.
  if (process.env.CAD_PREVIEW_TEST_LOCALE) {
    fs.mkdirSync(path.join(userDataDir, "User"), { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, "User", "settings.json"),
      JSON.stringify({ "workbench.displayLanguage": process.env.CAD_PREVIEW_TEST_LOCALE })
    );
    const seeded = seedLanguagePack(userDataDir, process.env.CAD_PREVIEW_TEST_LOCALE, extensionDevelopmentPath);
    if (!seeded) {
      console.warn(
        `test/integration: no ${process.env.CAD_PREVIEW_TEST_LOCALE} language pack found under .vscode-test/extensions — the l10n locale assertions will fail until it is installed.`
      );
    }
  }
  // The window opens WITH a workspace folder (an empty staging root, deleted
  // with everything else afterwards). A window that starts with NO workspace
  // at all never delivers `updateWorkspaceFolders` to the extension host —
  // the call returns true and the main side even records the folder, but no
  // `onDidChangeWorkspaceFolders` event ever fires and
  // `vscode.workspace.workspaceFolders` stays empty indefinitely (probed:
  // every deleteCount shape, 60s+ of polling, zero events — while the same
  // calls propagate fine in a window that started non-empty). Starting
  // non-empty keeps the Models-view case's add/remove flow on the working
  // path.
  const launchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cad-preview-integration-launch-"));
  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      // NOTE: the first launchArg is a positional folder path (per the
      // `launchArgs` docs, the launched instance opens it). It must stay
      // first — everything after it is flags.
      //
      // `--enable-unsafe-swiftshader`: the webview's three.js renderer needs
      // WebGL2, which CI's xvfb box has no hardware for (its GPU process logs
      // "WebGL2 blocklisted"). Without software GL the webview module dies in
      // `new THREE.WebGLRenderer(...)` before ever posting `ready`, so the
      // host never loads the model and NO host→webview message is ever
      // posted — which reads as an empty assertion log (`saw []`), not an
      // error, and every check that doesn't need a live webview still passes,
      // hiding the outage. Verified by running the suite locally with
      // `--disable-gpu`: the blank-model geometry assertion fails with
      // exactly CI's `saw []`; adding this flag back restores software WebGL
      // and the assertion passes. A no-op on machines with working GL.
      //
      // If a launch ever fails here with `bad option: --extensionTestsPath=…`,
      // the cause is `ELECTRON_RUN_AS_NODE` leaking in from a VS Code integrated
      // terminal, NOT the arguments — see `run.mjs`, which strips it.
      launchArgs: [
        launchRoot,
        `--user-data-dir=${userDataDir}`,
        "--enable-unsafe-swiftshader",
        // Multilingual UI probe step 2: CAD_PREVIEW_TEST_LOCALE=es launches the
        // test VS Code in Spanish so the l10n case can assert resolution.
        ...(process.env.CAD_PREVIEW_TEST_LOCALE ? [`--locale=${process.env.CAD_PREVIEW_TEST_LOCALE}`] : []),
      ],
    });
  } finally {
    for (const dir of [userDataDir, launchRoot]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best effort: the OS reaps tmp either way, and CI runners are ephemeral */
      }
    }
  }
}

main().catch((err) => {
  console.error("Integration tests failed:", err);
  process.exit(1);
});
