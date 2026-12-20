import { describe, it, expect, afterEach } from "vitest";
import { getWebviewLocale, setWebviewLocale, translateText } from "./webviewI18n";
import es from "./webviewStrings.es.json";

const ES = es as Record<string, string>;

afterEach(() => {
  setWebviewLocale("en-US");
});

describe("webview localisation helpers", () => {
  it("defaults to English and leaves source strings byte-identical there", () => {
    setWebviewLocale("en-US");
    expect(getWebviewLocale()).toBe("en");
    for (const key of ["Solve", "Sketch", "Trim", "Reference image…"]) {
      expect(translateText(key)).toBe(key);
    }
  });

  it("selects Spanish for es locales and keeps exact source keys as the catalogue lookup", () => {
    expect(setWebviewLocale("es-ES")).toBe("es-ES");
    expect(getWebviewLocale()).toBe("es");
    // Every exact source string resolves to its catalogue translation (or itself when technical).
    const sample = ["Solve", "Sketch", "Trim", "Extend", "Reference image…"].filter((k) => k in ES);
    expect(sample.length).toBeGreaterThan(0);
    for (const key of sample) expect(translateText(key)).toBe(ES[key]);
    expect(translateText("some string not in any catalogue")).toBe("some string not in any catalogue");
  });

  it("matches template entries by anchored patterns and substitutes {n} placeholders", () => {
    setWebviewLocale("es");
    const templateKey = Object.keys(ES).find((k) => /^\{"\{0\}" is not a number\}$/.test(k) || k === '"{0}" is not a number');
    expect(templateKey, "catalogue includes the interpolated status templates").toBeTruthy();
    const translated = translateText('"abc" is not a number');
    expect(translated).toBe(ES[templateKey!].replace("{0}", "abc"));
    expect(translated).not.toBe('"abc" is not a number');
  });

  it("resolves every interpolated catalogue entry with its own placeholders substituted", () => {
    setWebviewLocale("es");
    const templates = Object.entries(ES).filter(([key]) => /\{\d+\}/.test(key));
    expect(templates.length).toBeGreaterThan(100);
    const failures: string[] = [];
    for (const [key, expected] of templates) {
      const values = new Map<number, string>();
      const sample = key.replace(/\{(\d+)\}/g, (_whole, n: string) => {
        const id = Number(n);
        if (!values.has(id)) values.set(id, `V${id}X`);
        return values.get(id)!;
      });
      const want = expected.replace(/\{(\d+)\}/g, (whole, n: string) => values.get(Number(n)) ?? whole);
      const got = translateText(sample);
      if (got !== want) failures.push(`${key.slice(0, 70)} => ${got.slice(0, 80)} (want ${want.slice(0, 80)})`);
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });

  it("falls back to English for locales without a catalogue", () => {
    setWebviewLocale("fr-FR");
    expect(getWebviewLocale()).toBe("en");
    expect(translateText("Solve")).toBe("Solve");
  });
});
