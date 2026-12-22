import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const readJson = (rel: string): Record<string, string> => JSON.parse(readFileSync(path.join(ROOT, rel), "utf8")) as Record<string, string>;

function wildcardKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    for (const m of value.matchAll(/%([A-Za-z0-9_.-]+)%/g)) out.add(m[1]);
  } else if (Array.isArray(value)) {
    for (const v of value) wildcardKeys(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) wildcardKeys(v, out);
  }
  return out;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

function l10nKeys(): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const re = /vscode\.l10n\.t\(\s*("(?:[^"\\]|\\.)*")/g;
  for (const file of sourceFiles(path.join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(re)) {
      const key = JSON.parse(m[1]) as string;
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys;
}

describe("localisation catalogues", () => {
  it("package.nls.json and translated catalogues cover every %wildcard% in package.json", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as unknown;
    const refs = wildcardKeys(pkg);
    const en = readJson("package.nls.json");
    expect(refs.size).toBeGreaterThan(10);
    for (const key of refs) {
      expect(typeof en[key], `package.nls.json missing ${key}`).toBe("string");
      expect(en[key].length, `package.nls.json empty ${key}`).toBeGreaterThan(0);
    }
    for (const lang of ["es", "fr", "de"]) {
      const tr = readJson(`package.nls.${lang}.json`);
      for (const key of refs) {
        expect(typeof tr[key], `package.nls.${lang}.json missing ${key}`).toBe("string");
        expect(tr[key].length, `package.nls.${lang}.json empty ${key}`).toBeGreaterThan(0);
      }
      expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    }
  });

  it("bundle.l10n{,.es,.fr,.de}.json cover every vscode.l10n.t() literal and English stays the source key", () => {
    const keys = l10nKeys();
    const en = readJson("l10n/bundle.l10n.json");
    expect(keys.length).toBeGreaterThan(30);
    for (const key of keys) {
      expect(en[key], `bundle.l10n.json missing ${key}`).toBe(key);
    }
    expect(Object.keys(en).sort()).toEqual([...keys].sort());
    for (const lang of ["es", "fr", "de"]) {
      const tr = readJson(`l10n/bundle.l10n.${lang}.json`);
      for (const key of keys) {
        expect(typeof tr[key], `bundle.l10n.${lang}.json missing ${key}`).toBe("string");
        expect(tr[key].length, `bundle.l10n.${lang}.json empty ${key}`).toBeGreaterThan(0);
      }
      expect(Object.keys(tr).sort()).toEqual([...keys].sort());
      // Placeholders are preserved by every translation (translator safety).
      for (const key of keys) {
        const placeholders = [...key.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
        const translated = [...tr[key].matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
        expect(translated, `[${lang}] placeholders in ${key}`).toEqual(placeholders);
      }
    }
  });
});
