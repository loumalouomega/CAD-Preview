import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import * as path from "node:path";

/**
 * Structural gate for the webview English-source catalogue (roadmap
 * "Multilingual user interface", Phase 1), in the style of the documentation
 * coverage gate: every user-facing webview string literal (static markup in
 * `src/viewerDom.ts` plus the panel/viewer sources under `src/webview/`) must
 * be present in `src/webviewStrings.en.json`, and every Spanish translation in
 * `src/webviewStrings.es.json` must be present, non-empty and placeholder-safe.
 *
 * The extractor is deliberately lexical and mirrors how the runtime localiser
 * treats English source keys: HTML text/attribute fragments from
 * `viewerDom.ts`, plain string literals, and template literals with `{n}`
 * placeholders. Technical code fragments (`NON_UI_STRINGS`) are excluded.
 */

const ROOT = path.resolve(__dirname, "..");
const NON_UI_STRINGS = new Set(['" stroke-dasharray="', "0.1*sin(360*s)", ";base64,"]);

interface Literal {
  raw: string;
  templ: boolean;
}

function extractLiterals(s: string): Literal[] {
  const out: Literal[] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "/") {
      const j = s.indexOf("\n", i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      const j = s.indexOf("*/", i + 2);
      i = j < 0 ? n : j + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      let j = i + 1;
      let buf = "";
      const templ = c === "`";
      while (j < n) {
        const ch = s[j];
        if (ch === "\\") {
          if (j + 1 < n) {
            const esc = s[j + 1];
            if (esc === "n") buf += "\n";
            else if (esc === "r") buf += "\r";
            else if (esc === "t") buf += "\t";
            else if (esc === "b") buf += "\b";
            else if (esc === "f") buf += "\f";
            else if (esc === "v") buf += "\v";
            else if (esc === "0") buf += "\0";
            else if (esc === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(j + 2, j + 6))) {
              buf += String.fromCharCode(parseInt(s.slice(j + 2, j + 6), 16));
              j += 6;
              continue;
            } else if (esc === "x" && /^[0-9a-fA-F]{2}$/.test(s.slice(j + 2, j + 4))) {
              buf += String.fromCharCode(parseInt(s.slice(j + 2, j + 4), 16));
              j += 4;
              continue;
            } else buf += esc;
            j += 2;
            continue;
          }
        }
        if (templ && ch === "$" && s[j + 1] === "{") {
          buf += "${";
          j += 2;
          let depth = 1;
          while (j < n && depth > 0) {
            const c2 = s[j];
            if (c2 === '"' || c2 === "'" || c2 === "`") {
              const q2 = c2;
              j++;
              while (j < n) {
                if (s[j] === "\\") {
                  j += 2;
                  continue;
                }
                if (s[j] === q2) {
                  j++;
                  break;
                }
                j++;
              }
              continue;
            }
            if (c2 === "{") depth++;
            else if (c2 === "}") depth--;
            if (depth > 0) j++;
          }
          if (j < n && s[j] === "}") j++;
          buf += "}";
          continue;
        }
        if (ch === q) {
          j++;
          break;
        }
        if (ch === "\n" && !templ) break;
        buf += ch;
        j++;
      }
      out.push({ raw: buf, templ });
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

function looksProse(s: string): boolean {
  if (!(s.length >= 2 && s.length <= 500)) return false;
  if (!/[A-Za-z]{2}/.test(s)) return false;
  if ((s.match(/\n/g) ?? []).length > 8) return false;
  if (/^kkss-common\/\w+$/.test(s)) return false; // an import
  if (/^(https?:|data:|blob:|\/|\.|#|var\(|rgba?\(|hsla?\(|matrix\(|translate|scale\(|rotate\(|Mozilla|webkit|--|@media|@keyframes)/i.test(s)) return false;
  if (/(=>|===|!==|&&|\|\||\bconst\b|\bfunction\b|\breturn\b|\bcase\b|document\.|window\.|querySelector|addEventListener|classList|setAttribute|\.style\.|\.push\(|\.map\(|\.filter\(|new THREE|import |export )/.test(s)) return false;
  if (/^[\w.-]+$/.test(s) && !/^[A-Z][a-z]{2,}$/.test(s)) return false;
  if (/^[a-z0-9-]+(?:\s+[a-z0-9-]+)+$/.test(s)) return false;
  if (/^[\s\d+\-*/^%().,;:!?=<>|&[\]{}#]+$/.test(s)) return false;
  if (/^[a-z0-9_-]+$/.test(s)) return false;
  if (s.includes("<") || s.includes(">")) return false;
  if (/\b\d+px\b|font-family|ui-monospace|prefers-reduced-motion|!important|var\(--|:\s*[a-z-]+;/.test(s)) return false;
  if (/^:\w|^\.|^#/.test(s)) return false;
  if (/viewBox|xmlns|stroke-width|fill=|d="M|path d=/.test(s)) return false;
  return /[ .:—–…!?()/,'\-]/.test(s) || /^[A-Z][a-z]/.test(s);
}

function unescapeHtml(t: string): string {
  return t
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

const exact = new Map<string, number>();
const templates = new Map<string, number>();
function add(map: Map<string, number>, keyRaw: string): void {
  const key = keyRaw.replace(/\s+/g, " ").trim();
  if (key) map.set(key, (map.get(key) ?? 0) + 1);
}

function addHtmlFragments(raw: string): void {
  if (!raw.includes("<") || !raw.includes(">")) return;
  for (const m of raw.matchAll(/>([^<>]+)</g)) {
    let t = unescapeHtml(m[1]).replace(/\s+/g, " ").trim();
    t = t.replace(/\$\{[^}]*\}/g, "").trim();
    if (looksProse(t) && !/^[+×÷=<>/|\-–—·.,:;()[\]{}0-9 %°]+$/.test(t)) add(exact, t);
  }
  for (const m of raw.matchAll(/\b(?:title|placeholder|aria-label|alt|label)="([^"]+)"/g)) {
    let t = unescapeHtml(m[1]).replace(/\s+/g, " ").trim();
    t = t.replace(/\$\{[^}]*\}/g, "").trim();
    if (looksProse(t)) add(exact, t);
  }
}

function webviewSourceFiles(): string[] {
  const files = [path.join(ROOT, "src/viewerDom.ts")];
  for (const name of readdirSync(path.join(ROOT, "src/webview")).sort()) {
    if (name.endsWith(".ts") && !name.endsWith(".test.ts")) files.push(path.join(ROOT, "src/webview", name));
  }
  // The webview's share of KKSS-Common has interface text too.
  for (const name of ["menuFolds", "navigationCube", "panelNavigation", "ribbonTools"]) {
    files.push(path.join(ROOT, "node_modules/kkss-common/lib", name + ".js"));
  }
  return files;
}

function extractWebviewStrings(): { exact: string[]; templates: string[] } {
  exact.clear();
  templates.clear();
  for (const file of webviewSourceFiles()) {
    const s = readFileSync(file, "utf8");
    for (const { raw, templ } of extractLiterals(s)) {
      if (templ) {
        if (raw.includes("<") && raw.includes(">") && /<[a-z][\s>/]/.test(raw)) {
          for (const chunk of raw.split(/\$\{[^}]*\}/)) {
            addHtmlFragments(chunk);
            if (!chunk.includes("<") && !chunk.includes(">") && looksProse(chunk)) add(exact, chunk);
          }
        } else {
          const quasis = raw.split(/\$\{[^}]*\}/);
          const staticLetters = quasis.join("").replace(/[^A-Za-z]/g, "");
          let out = "";
          let last = 0;
          let idx = 0;
          for (const m of raw.matchAll(/\$\{[^}]*\}/g)) {
            out += raw.slice(last, m.index) + "{" + idx + "}";
            idx++;
            last = (m.index ?? 0) + m[0].length;
          }
          out += raw.slice(last);
          const probe = out.replace(/\{\d+\}/g, "X");
          if (staticLetters.length >= 3 && looksProse(probe)) add(templates, out);
          else {
            for (const chunk of quasis) if (looksProse(chunk) && chunk.trim().length >= 3) add(exact, chunk);
          }
        }
      } else if (raw.includes("<") && raw.includes(">") && /<[a-z][\s>/]/.test(raw)) {
        addHtmlFragments(raw);
      } else if (looksProse(raw)) {
        add(exact, raw);
      }
    }
  }
  addHtmlFragments(readFileSync(path.join(ROOT, "src/viewerDom.ts"), "utf8"));
  return { exact: [...exact.keys()].sort(), templates: [...templates.keys()].sort() };
}

const readJson = (rel: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(ROOT, rel), "utf8")) as Record<string, string>;

describe("webview string catalogue", () => {
  const extracted = extractWebviewStrings();
  const usedKeys = [...new Set([...extracted.exact, ...extracted.templates])]
    .filter((k) => !NON_UI_STRINGS.has(k))
    .sort();
  const en = readJson("src/webviewStrings.en.json");
  const es = readJson("src/webviewStrings.es.json");

  it("covers every webview source string in the English-source catalogue", () => {
    const missing = usedKeys.filter((k) => !Object.prototype.hasOwnProperty.call(en, k));
    expect(missing, `missing from src/webviewStrings.en.json: ${missing.slice(0, 10).join(" | ")}`).toEqual([]);
    expect(usedKeys.length).toBeGreaterThan(1000);
  });

  it("keeps English as the source key and every Spanish translation non-empty with placeholders preserved", () => {
    expect(Object.keys(en).sort()).toEqual(usedKeys);
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const key of usedKeys) {
      expect(en[key], `English catalogue value for ${JSON.stringify(key)}`).toBe(key);
      const tr = es[key];
      expect(typeof tr, `Spanish catalogue missing ${JSON.stringify(key)}`).toBe("string");
      expect(tr.length, `Spanish catalogue empty for ${JSON.stringify(key)}`).toBeGreaterThan(0);
      const srcPlaceholders = [...key.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
      const dstPlaceholders = [...tr.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
      expect(dstPlaceholders, `placeholders in ${JSON.stringify(key)}`).toEqual(srcPlaceholders);
    }
  });
});
