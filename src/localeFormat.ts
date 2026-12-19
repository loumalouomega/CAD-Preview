/**
 * Locale-aware display number formatting (roadmap "Multilingual user
 * interface", Phase 2 slice). Pure, DOM-free and vscode-free so both host and
 * webview can share one implementation and unit tests can switch locales
 * deterministically.
 *
 * Scope decisions for the five `en-US` pins the probe found:
 *   - `tessellationExport.ts` — agent-facing error text (a contract): KEEP the
 *     fixed `en-US` folder; MCP/error prose stays English.
 *   - `threeMf.ts` — the 3MF XML `xml:lang` attribute (a format contract):
 *     KEEP `en-US`.
 *   - `provider.ts`, `dockStats.ts`, `entityExplain.ts`, `meshingPanel.ts` —
 *     user-visible display formatting: route through this module with the
 *     active locale (host: `vscode.env.language` in the `viewerDefaults`
 *     `uiLocale` field; webview: that field; default `en-US` when absent, so
 *     existing tests/screenshots are byte-identical).
 *
 * The one deliberate display exception is `dockStats.formatCursor`, whose
 * two-decimal coordinates stay dot-decimal with a plain hyphen-minus: a cursor
 * coordinate is meant to paste into other tools and parse there, so it is a
 * copyable value rather than locale prose (documented next to the function).
 *
 * Machine-readable files (sidecars, MCP outputs, expression grammar, mesh
 * format writers) never use this module.
 */

export const DEFAULT_DISPLAY_LOCALE = "en-US";

let activeLocale = DEFAULT_DISPLAY_LOCALE;

/** Canonical BCP 47 tag when valid, else `en-US`; never throws. */
export function normalizeDisplayLocale(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_DISPLAY_LOCALE;
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(trimmed)) return DEFAULT_DISPLAY_LOCALE;
  try {
    const canonical = Intl.getCanonicalLocales(trimmed.replace(/_/g, "-"));
    if (canonical.length > 0) {
      // Constructing a formatter is the final validity check (some structurally
      // valid tags lack data in a stripped environment).
      void new Intl.NumberFormat(canonical[0]);
      return canonical[0];
    }
  } catch {
    /* fall through */
  }
  return DEFAULT_DISPLAY_LOCALE;
}

/** Sets the webview-wide display locale (called from the `viewerDefaults` message). */
export function setDisplayLocale(raw: unknown): string {
  activeLocale = normalizeDisplayLocale(raw);
  return activeLocale;
}

export function getDisplayLocale(): string {
  return activeLocale;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

/** Formats a display number with `Intl.NumberFormat` in `locale` (default: active display locale). */
export function formatDisplayNumber(
  value: number,
  locale: string = activeLocale,
  options?: Intl.NumberFormatOptions
): string {
  const tag = normalizeDisplayLocale(locale);
  const key = `${tag}|${JSON.stringify(options ?? null)}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(tag, options);
    formatterCache.set(key, formatter);
  }
  return formatter.format(value);
}

/** Grouped integer/count display in the active locale ("51,200" en, "51.200" es). */
export function formatGroupedNumber(value: number, locale: string = activeLocale): string {
  return formatDisplayNumber(value, locale);
}

/** Fixed-digit display number in the active locale ("0.412" en, "0,412" es). */
export function formatFixedNumber(value: number, digits: number, locale: string = activeLocale): string {
  return formatDisplayNumber(value, locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();

/** CLDR plural category for a count in `locale` (default: active display locale), `en-US` fallback. */
export function pluralCategory(count: number, locale: string = activeLocale): Intl.LDMLPluralRule {
  const tag = normalizeDisplayLocale(locale);
  let rules = pluralRulesCache.get(tag);
  if (!rules) {
    rules = new Intl.PluralRules(tag);
    pluralRulesCache.set(tag, rules);
  }
  return rules.select(count);
}

/**
 * Picks the localized plural form for `count` through `Intl.PluralRules`
 * (roadmap "Multilingual user interface" Phase 2 plural polish). A caller
 * supplies at least `one` and `other`; languages that use `zero`/`two`/`few`/
 * `many` may add those keys, and anything not present falls back to `other`.
 * The count itself stays in the caller's string (format it with
 * `formatDisplayNumber` when it is user-visible).
 */
export function selectPlural<T>(
  count: number,
  forms: Partial<Record<Intl.LDMLPluralRule, T>> & { other: T },
  locale: string = activeLocale
): T {
  return forms[pluralCategory(count, locale)] ?? forms.other;
}
