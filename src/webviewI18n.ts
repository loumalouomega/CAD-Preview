import rawEs from "./webviewStrings.es.json";
import { normalizeDisplayLocale } from "./localeFormat";

/**
 * Webview localisation (roadmap "Multilingual user interface", Phase 1):
 * the English source string is the catalogue key (same convention as
 * `vscode.l10n.t` on the host). `webviewStrings.en.json` is the English-source
 * catalogue, `webviewStrings.es.json` its Spanish translation, and a structural
 * gate in `npm test` keeps the catalogue in sync with the strings used by the
 * webview sources.
 *
 * The English build is unchanged: source strings render verbatim, and the DOM
 * localiser stores each node's English source so switching `viewerDefaults`
 * locale translates existing UI immediately and switching back restores it.
 * Exact strings are looked up directly; template literals extracted with `{n}`
 * placeholders are matched by anchored patterns so interpolated status lines
 * and panel rows translate too without editing each call site.
 */

const ES: Record<string, string> = rawEs as Record<string, string>;
let activeLanguage: "en" | "es" = "en";

interface TemplateEntry {
  re: RegExp;
  out: string;
  placeholderIds: number[];
  literalChars: number;
  prefix: string;
  suffix: string;
  hasPrefix: boolean;
  hasSuffix: boolean;
}

let templateEntries: TemplateEntry[] | null = null;
const translationCache = new Map<string, string>();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTemplateEntries(): TemplateEntry[] {
  const entries: TemplateEntry[] = [];
  for (const key of Object.keys(ES)) {
    if (!/\{\d+\}/.test(key)) continue;
    const parts = key.split(/(\{\d+\})/g).filter((p) => p !== "");
    let regex = "";
    const ids: number[] = [];
    let literalChars = 0;
    for (const part of parts) {
      const m = /^\{(\d+)\}$/.exec(part);
      if (m) {
        ids.push(Number(m[1]));
        regex += "([\\s\\S]*?)";
      } else {
        regex += escapeRegex(part);
        literalChars += part.replace(/[^A-Za-z]/g, "").length;
      }
    }
    const isPh = (p: string): boolean => /^\{\d+\}$/.test(p);
    const firstPlaceholder = parts.findIndex(isPh);
    const lastPlaceholder = parts.map(isPh).lastIndexOf(true);
    const prefix = firstPlaceholder === 0 ? "" : parts[0];
    const suffix = lastPlaceholder === parts.length - 1 ? "" : parts[parts.length - 1];
    entries.push({
      re: new RegExp(`^${regex}$`),
      out: key,
      placeholderIds: ids,
      literalChars,
      prefix,
      suffix,
      hasPrefix: firstPlaceholder !== 0,
      hasSuffix: lastPlaceholder !== parts.length - 1,
    });
  }
  // Longest literal text first: specific templates beat generic ones.
  entries.sort((a, b) => b.literalChars - a.literalChars);
  return entries;
}

/** Sets the active webview UI language from `vscode.env.language` (only `es` ships a catalogue; others fall back to English). */
export function setWebviewLocale(raw: unknown): string {
  const normalized = normalizeDisplayLocale(raw);
  activeLanguage = normalized.toLowerCase().split("-")[0] === "es" ? "es" : "en";
  translationCache.clear();
  return normalized;
}

export function getWebviewLocale(): "en" | "es" {
  return activeLanguage;
}

function translateCollapsed(text: string): string {
  if (activeLanguage !== "es" || text === "") return text;
  const cached = translationCache.get(text);
  if (cached !== undefined) return cached;
  if (Object.prototype.hasOwnProperty.call(ES, text)) {
    const exact = ES[text];
    const out = typeof exact === "string" && exact.length > 0 ? exact : text;
    translationCache.set(text, out);
    return out;
  }
  if (!templateEntries) templateEntries = buildTemplateEntries();
  for (const entry of templateEntries) {
    if (entry.hasPrefix && !text.startsWith(entry.prefix)) continue;
    if (entry.hasSuffix && !text.endsWith(entry.suffix)) continue;
    const m = entry.re.exec(text);
    if (!m) continue;
    const values = new Map<number, string>();
    entry.placeholderIds.forEach((id, i) => values.set(id, m[i + 1] ?? ""));
    const template = ES[entry.out] ?? entry.out;
    const translated = template.replace(/\{(\d+)\}/g, (whole, n) => values.get(Number(n)) ?? whole);
    if (template === entry.out) {
      // Identity template (technical string): the English source stays.
      translationCache.set(text, text);
      return text;
    }
    translationCache.set(text, translated);
    return translated;
  }
  translationCache.set(text, text);
  return text;
}

/** Translates one English source string into the active locale (exact key or `{n}` template pattern). */
export function translateText(text: string): string {
  if (activeLanguage !== "es" || text === "") return text;
  return translateCollapsed(text);
}

/** Convenience helper for call sites that want to translate immediately. */
export function tr(key: string): string {
  return translateText(key);
}

const originalText = new WeakMap<Text, string>();
const appliedText = new WeakMap<Text, string>();
interface AttrState {
  source: string;
  applied: string;
}
const attrState = new WeakMap<Element, Map<string, AttrState>>();
const TRANSLATED_ATTRS = ["title", "placeholder", "aria-label", "alt"] as const;
let observer: MutationObserver | null = null;
let observing = false;

function splitWhitespace(raw: string): { lead: string; core: string; trail: string } {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  if (!m) return { lead: "", core: raw, trail: "" };
  return { lead: m[1], core: m[2], trail: m[3] };
}

function localizeTextNode(node: Text, fromMutation: boolean): void {
  const parent = node.parentElement;
  const tag = parent?.tagName.toUpperCase();
  if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;
  const current = node.nodeValue ?? "";
  const storedSource = originalText.get(node);
  const storedApplied = appliedText.get(node);
  // Ignore the mutation our own previous assignment queued.
  if (fromMutation && storedApplied !== undefined && current === storedApplied) return;
  let source: string;
  if (storedSource === undefined) source = current;
  else if (storedApplied !== undefined && current !== storedApplied) source = current;
  else source = storedSource;
  originalText.set(node, source);
  const { lead, core, trail } = splitWhitespace(source);
  if (!core) {
    const next = activeLanguage === "es" ? source : source;
    appliedText.set(node, next);
    if (node.nodeValue !== next) node.nodeValue = next;
    return;
  }
  const lookupKey = core.replace(/\s+/g, " ");
  const translated = activeLanguage === "es" ? translateText(lookupKey) : core;
  const next = `${lead}${translated}${trail}`;
  appliedText.set(node, next);
  if (node.nodeValue !== next) node.nodeValue = next;
}

function localizeElementAttr(el: Element, attr: string, fromMutation: boolean): void {
  const current = el.getAttribute(attr);
  let storedMap = attrState.get(el);
  if (current === null) {
    storedMap?.delete(attr);
    return;
  }
  const state = storedMap?.get(attr);
  if (fromMutation && state && current === state.applied) return;
  let source: string;
  if (!state) source = current;
  else if (current !== state.applied) source = current;
  else source = state.source;
  const lookupKey = source.replace(/\s+/g, " ").trim();
  const translated = activeLanguage === "es" ? translateText(lookupKey) : source;
  if (!storedMap) {
    storedMap = new Map();
    attrState.set(el, storedMap);
  }
  storedMap.set(attr, { source, applied: translated });
  if (translated !== current) el.setAttribute(attr, translated);
}

function localizeElementAttrs(el: Element, fromMutation: boolean, onlyAttr?: string): void {
  if (!fromMutation) {
    // A fresh element (added node or initial walk): capture every known attr.
    for (const attr of TRANSLATED_ATTRS) {
      if (el.hasAttribute(attr)) localizeElementAttr(el, attr, false);
    }
    return;
  }
  if (onlyAttr && (TRANSLATED_ATTRS as readonly string[]).includes(onlyAttr)) {
    localizeElementAttr(el, onlyAttr, true);
  }
}

/** Walks a DOM subtree, storing English sources and applying the active locale's translation. */
export function localizeWebviewDom(root: Node): void {
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      localizeTextNode(node as Text, false);
      return;
    }
    if (
      node.nodeType !== Node.ELEMENT_NODE &&
      node.nodeType !== Node.DOCUMENT_NODE &&
      node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
    ) {
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) localizeElementAttrs(node as Element, false);
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(root);
}

/** Starts translating dynamic DOM mutations (installs the observer once). */
export function initWebviewLocalization(): void {
  if (observing) return;
  observing = true;
  localizeWebviewDom(document.documentElement);
  if (typeof MutationObserver === "undefined" || !document.body) return;
  observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      if (mut.type === "characterData" && mut.target.nodeType === Node.TEXT_NODE) {
        localizeTextNode(mut.target as Text, true);
      } else if (mut.type === "attributes" && mut.target.nodeType === Node.ELEMENT_NODE) {
        localizeElementAttrs(mut.target as Element, true, mut.attributeName ?? undefined);
      } else if (mut.type === "childList") {
        for (const n of Array.from(mut.addedNodes)) localizeWebviewDom(n);
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATED_ATTRS],
  });
}

/** Test seam for the webview: stop observing and reset active language. */
export function stopWebviewLocalizationForTest(): void {
  observer?.disconnect();
  observer = null;
  observing = false;
  activeLanguage = "en";
  translationCache.clear();
  templateEntries = null;
}
